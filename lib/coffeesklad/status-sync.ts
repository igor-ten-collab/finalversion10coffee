// Обратная синхронизация КофеСклад → сайт.
// Общая логика для HTTP-роута (ручной запуск) и фонового планировщика.
//
// 1. Цены и наличие: КофеСклад /api/public/catalog → варианты (price, isAvailable)
//    по артикулам sku/skuGround. Видимость товара (isVisible) синхронизация НЕ
//    трогает: главенство — за галочкой «видим в каталоге» в админке сайта.
// 2. Статусы заказов: КофеСклад /api/public/orders-status → orders.status по
//    external_id. Временно отключено (SYNC_ORDER_STATUSES = false): до полной
//    настройки КофеСклад статусы заказов на сайте задаёт МойСклад.

import type { Payload } from "payload"
import { importCoffeeskladCatalog, type CatalogImportOptions, type CatalogImportResult } from "./catalog-import"
import type { CoffeeskladCatalogItem } from "./catalog-model"
import type { CoffeeskladCatalogGroup } from "./catalog-taxonomy"
import { getCoffeeskladConfig, isCoffeeskladReady } from "./config"
import {
  acquireCoffeeskladSyncLock,
  type CoffeeskladSyncLock,
} from "./sync-lock"

// Статус заказа в КофеСклад → статус заказа на сайте
const ORDER_STATUS_MAP: Record<string, string> = {
  new: "new",
  confirmed: "confirmed",
  assembled: "ready",
  shipped: "shipped",
  delivered: "delivered",
  paid: "paid",
  cancelled: "cancelled",
}

type CatalogItem = CoffeeskladCatalogItem & { stock: number }

interface CoffeeskladStatusSyncDependencies {
  importCatalog?: (
    payload: Payload,
    items: CoffeeskladCatalogItem[],
    groups: CoffeeskladCatalogGroup[],
    options?: CatalogImportOptions,
  ) => Promise<CatalogImportResult>
  acquireLock?: () => Promise<CoffeeskladSyncLock | null>
}

interface CoffeeskladOrderStatus {
  id: number
  number: string
  external_id: string
  status: string
  paid: number
}

export interface CoffeeskladStatusSyncResult {
  ok: boolean
  skipped?: boolean
  reason?: string
  pricesUpdated: number
  availabilityUpdated: number
  visibilityUpdated: number
  orderStatusesUpdated: number
  createdProducts: number
  updatedProducts: number
  addedVariants: number
  createdTypes: number
  updatedTypes: number
  createdCategories: number
  updatedCategories: number
  movedProducts: number
  warnings: string[]
  errors: string[]
}

function emptyCoffeeskladStatusSyncResult(): CoffeeskladStatusSyncResult {
  return {
    ok: true,
    pricesUpdated: 0,
    availabilityUpdated: 0,
    visibilityUpdated: 0,
    orderStatusesUpdated: 0,
    createdProducts: 0,
    updatedProducts: 0,
    addedVariants: 0,
    createdTypes: 0,
    updatedTypes: 0,
    createdCategories: 0,
    updatedCategories: 0,
    movedProducts: 0,
    warnings: [],
    errors: [],
  }
}

export async function runCoffeeskladStatusSync(
  payload: Payload,
  dependencies: CoffeeskladStatusSyncDependencies = {},
): Promise<CoffeeskladStatusSyncResult> {
  const acquireLock = dependencies.acquireLock || acquireCoffeeskladSyncLock
  const lock = await acquireLock()
  if (!lock) {
    return {
      ...emptyCoffeeskladStatusSyncResult(),
      skipped: true,
      reason: "Синхронизация уже выполняется",
    }
  }

  try {
    return await runCoffeeskladStatusSyncLocked(payload, dependencies)
  } finally {
    await lock.release()
  }
}

async function runCoffeeskladStatusSyncLocked(
  payload: Payload,
  dependencies: CoffeeskladStatusSyncDependencies,
): Promise<CoffeeskladStatusSyncResult> {
  const importCatalog = dependencies.importCatalog || importCoffeeskladCatalog
  const config = getCoffeeskladConfig()
  const result = emptyCoffeeskladStatusSyncResult()

  if (!isCoffeeskladReady(config)) {
    return { ...result, skipped: true, reason: "COFFESKLAD не настроен" }
  }

  const headers = { "x-api-key": config.apiKey }

  // ---------- 1. таксономия, скрытые товары, фасовки, цены и наличие ----------
  try {
    const res = await fetch(`${config.baseUrl}/api/public/catalog-sync`, {
      headers,
      signal: AbortSignal.timeout(20000),
    })
    if (!res.ok) throw new Error(`catalog-sync: HTTP ${res.status}`)
    const { groups, items } = await res.json() as {
      groups: CoffeeskladCatalogGroup[]
      items: CatalogItem[]
    }
    const imported = await importCatalog(payload, items, groups)
    result.createdProducts = imported.createdProducts
    result.updatedProducts = imported.updatedProducts
    result.addedVariants = imported.addedVariants
    result.createdTypes = imported.createdTypes
    result.updatedTypes = imported.updatedTypes
    result.createdCategories = imported.createdCategories
    result.updatedCategories = imported.updatedCategories
    result.movedProducts = imported.movedProducts
    result.warnings = imported.warnings
    if (imported.conflicts.length) {
      result.errors.push(...imported.conflicts)
      return { ...result, ok: false }
    }
    const byBarcode = new Map(items.filter((i) => i.barcode).map((i) => [i.barcode!, i]))

    // Перечитываем товары после импорта, чтобы обновить цены новых черновиков
    // в том же проходе и не смешивать два алгоритма при конфликтных связях.
    const products = await payload.find({
      collection: "products",
      limit: 1000,
      depth: 0,
      overrideAccess: true,
    })

    for (const product of products.docs) {
      let changed = false
      const variants = (product.variants || []) as {
        id?: string
        name?: string
        sku?: string | null
        skuGround?: string | null
        price?: number
        isAvailable?: boolean
      }[]

      const nextVariants = variants.map((variant) => {
        // цена и остаток берём по зерновому артикулу (молотый — та же фасовка)
        const linked = (variant.sku && byBarcode.get(variant.sku))
          || (variant.skuGround && byBarcode.get(variant.skuGround))
        if (!linked) return variant
        const next = { ...variant }
        const nextPrice = linked.price ?? 0
        // Наличие определяется ценой: кофе жарится под заказ, складской остаток
        // ГП в КофеСклад не ограничивает продажу на витрине.
        const nextAvailable = nextPrice > 0
        if (next.price !== nextPrice) { next.price = nextPrice; changed = true; result.pricesUpdated++ }
        if (Boolean(next.isAvailable) !== nextAvailable) {
          next.isAvailable = nextAvailable
          changed = true
          result.availabilityUpdated++
        }
        return next
      })

      // product.isVisible намеренно не изменяем — видимостью управляет админка сайта.
      if (changed) {
        await payload.update({
          collection: "products",
          id: product.id,
          data: { variants: nextVariants } as Record<string, unknown>,
          overrideAccess: true,
        })
      }
    }
  } catch (error) {
    result.errors.push(error instanceof Error ? error.message : "Не удалось синхронизировать каталог")
  }

  // ---------- 2. статусы заказов ----------
  // Отключено до полной настройки КофеСклад: статусы заказов на сайте задаёт
  // МойСклад (moysklad status scheduler). Вернуть SYNC_ORDER_STATUSES = true,
  // когда главенство над статусами перейдёт КофеСкладу.
  const SYNC_ORDER_STATUSES: boolean = false
  if (SYNC_ORDER_STATUSES) try {
    const res = await fetch(`${config.baseUrl}/api/public/orders-status`, { headers, signal: AbortSignal.timeout(20000) })
    if (!res.ok) throw new Error(`orders-status: HTTP ${res.status}`)
    const { orders } = await res.json() as { orders: CoffeeskladOrderStatus[] }
    const byExternalId = new Map(orders.filter((o) => o.external_id).map((o) => [o.external_id, o]))

    const siteOrders = await payload.find({
      collection: "orders",
      where: { status: { not_in: ["delivered", "cancelled", "returned"] } },
      limit: 500,
      depth: 0,
      overrideAccess: true,
    })

    for (const siteOrder of siteOrders.docs) {
      const linked = byExternalId.get(String(siteOrder.id))
      if (!linked) continue
      const nextStatus = ORDER_STATUS_MAP[linked.status]
      if (!nextStatus || nextStatus === siteOrder.status) continue
      await payload.update({
        collection: "orders",
        id: siteOrder.id,
        data: { status: nextStatus } as Record<string, unknown>,
        overrideAccess: true,
      })
      result.orderStatusesUpdated++
    }
  } catch (error) {
    result.errors.push(error instanceof Error ? error.message : "Не удалось синхронизировать статусы заказов")
  }

  result.ok = result.errors.length === 0
  return result
}
