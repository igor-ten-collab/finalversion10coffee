// Обратная синхронизация КофеСклад → сайт.
// Общая логика для HTTP-роута (ручной запуск) и фонового планировщика.
//
// 1. Цены и наличие: КофеСклад /api/public/catalog → варианты (price, isAvailable)
//    по артикулам sku/skuGround. Видимость товара (isVisible) синхронизация НЕ
//    трогает: главенство — за галочкой «видим в каталоге» в админке сайта.
// 2. Подтверждённая отгрузка даёт право на баллы. Статус доставки
// меняем только при фактической доставке. Оплату подтверждает сайт.

import type { Payload, Where } from "payload"
import { importCoffeeskladCatalog, type CatalogImportOptions, type CatalogImportResult } from "./catalog-import"
import type { CoffeeskladCatalogItem } from "./catalog-model"
import type { CoffeeskladCatalogGroup } from "./catalog-taxonomy"
import { getCoffeeskladConfig, isCoffeeskladReady } from "./config"
import {
  acquireCoffeeskladSyncLock,
  type CoffeeskladSyncLock,
} from "./sync-lock"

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
  total: number
}

const awaitingDelivery: Where = {
  and: [
    { salesChannel: { equals: "retail" } },
    { customerType: { equals: "individual" } },
    { paymentStatus: { equals: "paid" } },
    { coffeeskladSyncStatus: { equals: "synced" } },
    { status: { not_in: ["delivered", "cancelled", "returned"] } },
  ],
}

async function syncRetailDeliveries(payload: Payload, baseUrl: string, headers: Record<string, string>, result: CoffeeskladStatusSyncResult) {
  let afterId = 0
  let remote: Map<string, CoffeeskladOrderStatus | null> | undefined
  const numbers = new Set<string>()
  const duplicates = new Set<string>()
  while (true) {
    const page = await payload.find({
      collection: "orders",
      where: { and: [awaitingDelivery, { id: { greater_than: afterId } }] },
      select: { orderId: true, coffeeskladOrderNumber: true, total: true, client: true },
      sort: "id", limit: 200, depth: 0, overrideAccess: true,
    })
    if (!page.docs.length) return
    if (!remote) {
      const response = await fetch(`${baseUrl}/api/public/orders-status`, { headers, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(20000) })
      if (!response.ok) throw new Error(`orders-status: HTTP ${response.status}`)
      const { orders } = await response.json() as { orders: CoffeeskladOrderStatus[] }
      if (!Array.isArray(orders)) throw new Error("КофеСклад не вернул список статусов")
      remote = new Map()
      for (const order of orders) {
        const id = String(order.external_id || "")
        if (id) remote.set(id, remote.has(id) ? null : order)
        const number = String(order.number || "")
        if (numbers.has(number)) duplicates.add(number)
        numbers.add(number)
      }
    }
    for (const order of page.docs) {
      afterId = order.id
      const linked = remote.get(String(order.id))
      if (linked === null) {
        result.warnings.push(`Заказ ${order.orderId}: несколько связей в КофеСклад`)
        continue
      }
      if (!linked) {
        if (order.client) result.warnings.push(`Заказ ${order.orderId}: нет в ответе КофеСклада, требуется сверка`)
        continue
      }
      if (linked.status !== "delivered" && linked.status !== "shipped") continue
      const expected = order.coffeeskladOrderNumber || order.orderId
      if (!expected || String(linked.number || "") !== expected || duplicates.has(expected)) {
        result.warnings.push(`Заказ ${order.orderId}: номер в КофеСклад не совпадает`)
        continue
      }
      try {
        if (linked.status === "shipped") {
          if (!order.client) continue
          const kopecks = Math.round(Number(order.total) * 100)
          if (!(kopecks > 0) || Math.round(Number(linked.total) * 100) !== kopecks || Math.round(Number(linked.paid) * 100) !== kopecks) {
            result.warnings.push(`Заказ ${order.orderId}: не совпала сумма или оплата отгрузки`)
            continue
          }
          const { reconcilePaidShipment } = await import("../loyalty-reconciliation")
          const credited = await reconcilePaidShipment(payload, order.id, {
            clientId: typeof order.client === "object" ? order.client.id : order.client,
            number: expected, kopecks,
          })
          if (credited) result.shipmentsCredited++
          continue
        }
        // Recheck the local state after the HTTP request. A cancellation or
        // refund in the meantime must not be overwritten by a stale delivery.
        const updated = await payload.update({
          collection: "orders",
          where: { and: [awaitingDelivery, { id: { equals: order.id } }, { orderId: { equals: order.orderId } }] },
          data: { status: "delivered" },
          depth: 0, overrideAccess: true,
        })
        if (updated.errors.length) throw new Error(updated.errors[0].message)
        result.orderStatusesUpdated += updated.docs.length
      } catch (error) {
        result.errors.push(`Заказ ${order.orderId}: ${error instanceof Error ? error.message : "Ошибка сверки с КофеСкладом"}`)
      }
    }
    if (!page.hasNextPage) return
  }
}

export interface CoffeeskladStatusSyncResult {
  ok: boolean
  skipped?: boolean
  reason?: string
  pricesUpdated: number
  availabilityUpdated: number
  visibilityUpdated: number
  orderStatusesUpdated: number
  shipmentsCredited: number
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
    shipmentsCredited: 0,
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

  // A catalog conflict must not block a delivery or its loyalty accrual.
  try {
    await syncRetailDeliveries(payload, config.baseUrl, headers, result)
  } catch (error) {
    result.errors.push(error instanceof Error ? error.message : "Не удалось получить статусы заказов")
  }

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
    result.warnings.push(...imported.warnings)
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

  result.ok = result.errors.length === 0
  return result
}
