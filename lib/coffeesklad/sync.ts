// Синхронизация заказов сайта в КофеСклад (учёт обжарочного производства).
// Работает по сохранённому в Payload заказу: позиции, скидки и контакты уже
// зафиксированы в документе, поэтому выгрузка идемпотентна и безопасна при
// повторах (КофеСклад дедуплицирует по external_id).
//
// Сопоставление позиций: артикул варианта (sku / skuGround) — это штрихкод
// EAN-13 фасовки в КофеСклад. Молотый кофе выгружается артикулом skuGround.

import type { Payload, PayloadRequest } from "payload"
import { getCoffeeskladConfig, isCoffeeskladReady } from "./config"
import { cancelOrderInCoffeesklad } from "./cancel"
import { DELIVERY_METHOD_LABELS } from "@/lib/utils/constants"
import type { DeliveryMethod } from "@/types"

interface StoredOrderItem {
  productId?: string | number
  productName?: string
  variantName?: string
  grindOption?: string | null
  quantity?: number | string
  unitPrice?: number | string
  totalPrice?: number | string
  discountPercent?: number | string | null
  discountAmount?: number | string | null
}

interface StoredOrder {
  id: string | number
  orderId?: string
  salesChannel?: string | null
  customerType?: string | null
  customerFullName?: string | null
  customerEmail?: string | null
  customerPhone?: string | null
  companyName?: string | null
  companyInn?: string | null
  deliveryMethod?: DeliveryMethod | null
  deliveryAddress?: string | null
  deliveryCost?: number | string | null
  total?: number | string | null
  comment?: string | null
  status?: string | null
  paymentStatus?: string | null
  coffeeskladSyncStatus?: string | null
  coffeeskladOrderNumber?: string | null
  createdAt?: string | null
  items?: StoredOrderItem[]
}

interface VariantDoc {
  id?: string | number
  name?: string
  sku?: string | null
  skuGround?: string | null
}

interface ProductDoc {
  id?: string | number
  name?: string
  variants?: VariantDoc[]
}

export interface CoffeeskladSyncResult {
  success?: boolean
  skipped?: boolean
  duplicate?: boolean
  error?: string
  orderNumber?: string
  unmatchedItems?: string[]
}

function numberValue(value: unknown) {
  return Number(value) || 0
}

function round2(value: number) {
  return Math.round(value * 100) / 100
}

function round6(value: number) {
  return Math.round(value * 1_000_000) / 1_000_000
}

function normalizeText(value?: string | null) {
  return (value || "").trim().toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ")
}

function normalizeGrind(value?: string | null) {
  const normalized = normalizeText(value)
  if (!normalized) return ""
  if (normalized === "beans" || normalized.includes("зерн")) return "beans"
  if (normalized === "ground" || normalized.includes("молот")) return "ground"
  return normalized
}

function lineDiscountedUnitPrice(item: StoredOrderItem) {
  const qty = numberValue(item.quantity) || 1
  const unitPrice = numberValue(item.unitPrice)
  const totalPrice = numberValue(item.totalPrice) || unitPrice * qty
  const discountAmount = numberValue(item.discountAmount)
  // Сохраняем дробную цену с точностью до 6 знаков: итог строки после
  // умножения на количество должен округлиться до той же копейки, что на сайте.
  if (discountAmount > 0) return round6(Math.max(0, totalPrice - discountAmount) / qty)
  const discountPercent = Math.max(0, Math.min(100, numberValue(item.discountPercent)))
  if (discountPercent > 0) return round6(unitPrice * (1 - discountPercent / 100))
  return round2(unitPrice)
}

async function loadProductsByIds(payload: Payload, ids: string[]) {
  const result = new Map<string, ProductDoc>()
  if (ids.length === 0) return result
  const found = await payload.find({
    collection: "products",
    where: { id: { in: ids } },
    limit: 100,
    depth: 0,
    overrideAccess: true,
  })
  for (const doc of found.docs as ProductDoc[]) {
    if (doc.id != null) result.set(String(doc.id), doc)
  }
  return result
}

function resolveVariant(product: ProductDoc | undefined, item: StoredOrderItem): VariantDoc | undefined {
  const variants = product?.variants || []
  if (variants.length === 0) return undefined
  // У товара единственная фасовка — выбираем её независимо от названия,
  // сохранённого в заказе (в старых заказах вариант мог называться «1 шт»).
  if (variants.length === 1) return variants[0]
  const target = normalizeText(item.variantName)
  const exact = variants.find((v) => normalizeText(v.name) === target)
  if (exact) return exact
  return variants.find((v) => {
    const name = normalizeText(v.name)
    return name && target && (name.includes(target) || target.includes(name))
  })
}

async function resolveVatRate(payload: Payload) {
  try {
    const siteSettings = await payload.findGlobal({ slug: "site-settings", overrideAccess: true })
    const vat = Number((siteSettings as { vatPercent?: number | string }).vatPercent)
    if (Number.isFinite(vat) && vat >= 0) return vat
  } catch {
    // нет настройки — используем ставку по умолчанию
  }
  return 22
}

/**
 * Выгружает сохранённый заказ в КофеСклад. Никогда не бросает исключение:
 * ошибка фиксируется в полях заказа и возвращается в результате.
 */
export async function syncOrderToCoffeeskladById(
  payload: Payload,
  orderId: string | number,
  req?: PayloadRequest,
): Promise<CoffeeskladSyncResult> {
  const config = getCoffeeskladConfig()
  if (!isCoffeeskladReady(config)) return { skipped: true }

  // During Orders.afterChange the new order is visible only in its transaction.
  const transaction = req?.transactionID ? { transactionID: req.transactionID } : undefined
  let order: StoredOrder
  try {
    order = await payload.findByID({
      collection: "orders",
      req: transaction,
      id: orderId,
      depth: 0,
      overrideAccess: true,
    }) as StoredOrder
  } catch {
    return { error: "Заказ не найден" }
  }

  if (order.status === "cancelled" || order.status === "returned" || order.paymentStatus === "refunded") return { skipped: true }
  const items = order.items || []
  if (items.length === 0) return { error: "В заказе нет позиций" }

  const updateOrder = async (data: Record<string, unknown>) => {
    await payload.update({
      collection: "orders",
      req: transaction,
      context: { coffeeskladExportSync: true },
      id: orderId,
      data,
      overrideAccess: true,
    }).catch(() => {})
  }

  try {
    await updateOrder({ coffeeskladSyncStatus: "pending", coffeeskladSyncError: "" })

    const productIds = [...new Set(items.map((item) => String(item.productId || "")).filter(Boolean))]
    const products = await loadProductsByIds(payload, productIds)
    const vatRate = await resolveVatRate(payload)

    // Скидка заказа (оптовая/промо) хранится на уровне заказа и не распределена
    // по строкам. Распределяем пропорционально: коэффициент = (total − доставка) /
    // сумма строк после построчных скидок. Без скидки коэффициент равен 1.
    const rawLines = items.map((item) => ({
      item,
      price: lineDiscountedUnitPrice(item),
      qty: numberValue(item.quantity),
    }))
    const linesSum = rawLines.reduce((s, l) => s + l.price * l.qty, 0)
    const goodsTarget = numberValue(order.total) - numberValue(order.deliveryCost)
    const orderFactor = linesSum > 0 && goodsTarget > 0
      ? Math.min(1, goodsTarget / linesSum)
      : 1

    const webhookItems = rawLines.map(({ item, price, qty }) => {
      const product = products.get(String(item.productId || ""))
      const variant = resolveVariant(product, item)
      const grind = normalizeGrind(item.grindOption)
      const sku = grind === "ground"
        ? (variant?.skuGround || variant?.sku || "")
        : (variant?.sku || "")
      const productName = item.productName || product?.name || "Товар"
      const variantName = item.variantName || variant?.name || ""
      const grindLabel = grind === "ground" ? ", молотый" : ""
      const siteBase = round2(numberValue(item.unitPrice))
      const declaredDiscount = Math.max(0, Math.min(100, numberValue(item.discountPercent)))
      const itemFactor = declaredDiscount > 0
        ? 1 - declaredDiscount / 100
        : siteBase > 0
          ? Math.max(0, Math.min(1, price / siteBase))
          : 1
      const effectiveDiscount = round2(
        Math.max(0, Math.min(100, (1 - itemFactor * orderFactor) * 100)),
      )
      return {
        code: String(sku || "").trim(),
        name: `${productName} ${variantName}${grindLabel}`.trim(),
        qty,
        price: round6(price * orderFactor),
        base_price: siteBase,
        discount_pct: effectiveDiscount,
        vat_rate: vatRate,
      }
    })

    const deliveryLabel = order.deliveryMethod
      ? DELIVERY_METHOD_LABELS[order.deliveryMethod] || order.deliveryMethod
      : ""
    const deliveryCost = numberValue(order.deliveryCost)
    // 27.11.2026: копеечная поправка. Построчные скидки сайта округляются до
    // целых рублей, поэтому сумма строк может разойтись с итогом заказа
    // (пример: 10C-00598 — построчно 388 ₽ против 387 ₽ скидки заказа, Δ1 ₽).
    // orderFactor ограничен сверху 1 и не может увеличить строки, поэтому
    // остаток доначисляем на последнюю товарную строку (цена с 6 знаками).
    const goodsLinesSum = round2(webhookItems.reduce((s, l) => s + l.price * l.qty, 0))
    const residual = round2(goodsTarget - goodsLinesSum)
    if (Math.abs(residual) >= 0.005 && webhookItems.length > 0) {
      const last = webhookItems[webhookItems.length - 1]
      last.price = round6(last.price + residual / (last.qty || 1))
    }
    // 12.11.2026: платная доставка уходит в КофеСклад отдельной строкой-услугой,
    // чтобы сумма заказа совпадала с сайтом и МойСклад (там доставка — позиция-услуга).
    // Строки товаров уже уменьшены на orderFactor (total − доставка), поэтому
    // итог заказа в КофеСклад сойдётся с сайтом до копейки.
    if (deliveryCost > 0) {
      webhookItems.push({
        code: "",
        name: "[Служебная] Доставка сайта 10coffee",
        qty: 1,
        price: deliveryCost,
        base_price: deliveryCost,
        discount_pct: 0,
        vat_rate: vatRate,
      })
    }
    const delivery = [
      deliveryLabel,
      deliveryCost > 0 ? `${deliveryCost} ₽` : "",
      order.deliveryAddress || "",
    ].filter(Boolean).join(", ")

    const isBusiness = order.customerType === "business" || Boolean(order.companyName)
    const body = {
      external_id: String(order.id),
      // Канал продаж: КофеСклад показывает в колонке «Источник» — Опт или Магазин.
      channel: order.salesChannel === "wholesale" ? ("wholesale" as const) : ("retail" as const),
      // Номер заказа сайта (10C-…): КофеСклад сохраняет его как номер заказа,
      // чтобы нумерация на сайте и в учёте совпадала.
      number: order.orderId ? String(order.orderId) : undefined,
      // Момент создания заказа: КофеСклад хранит дату и время документа.
      order_created: order.createdAt ? String(order.createdAt) : undefined,
      customer: {
        name: (isBusiness ? order.companyName : order.customerFullName) || order.customerFullName || "Покупатель 10coffee",
        inn: isBusiness ? (order.companyInn || "") : "",
        phone: order.customerPhone || "",
        email: order.customerEmail || "",
        address: order.deliveryAddress || "",
      },
      delivery,
      comment: [
        `Заказ сайта ${order.orderId || order.id}`,
        isBusiness ? "" : "Розничный заказ (интернет-магазин)",
        order.comment ? `Комментарий покупателя: ${order.comment}` : "",
      ].filter(Boolean).join("\n"),
      items: webhookItems,
    }

    const response = await fetch(`${config.baseUrl}/api/public/order`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "x-api-key": config.apiKey,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    })
    const result = await response.json().catch(() => null) as {
      id?: number
      number?: string
      duplicate?: boolean
      unmatched_items?: string[]
      error?: string
    } | null

    if (!response.ok) {
      throw new Error(result?.error || `КофеСклад ответил HTTP ${response.status}`)
    }

    await updateOrder({
      coffeeskladSyncStatus: "synced",
      coffeeskladOrderNumber: result?.number || "",
      coffeeskladSyncedAt: new Date().toISOString(),
      coffeeskladSyncError: "",
    })

    // Гонка: пока шла выгрузка, заказ могли отменить на сайте (в статусе
    // pending перехват отмены в хуках не срабатывает). Перечитываем заказ
    // и, если он уже отменён, догоняем отмену в КофеСклад.
    try {
      const fresh = await payload.findByID({
        collection: "orders",
        req: transaction,
        id: orderId,
        depth: 0,
        overrideAccess: true,
      }) as StoredOrder
      if (fresh.status === "cancelled") {
        await cancelOrderInCoffeesklad(payload, fresh, "cancel", req)
      }
    } catch (raceError) {
      console.error(
        `[Coffeesklad] Заказ ${order.orderId || order.id}: не удалось проверить отмену после выгрузки —`,
        raceError instanceof Error ? raceError.message : raceError,
      )
    }

    if (result?.unmatched_items?.length) {
      console.warn(
        `[Coffeesklad] Заказ ${order.orderId || order.id} выгружен (${result.number}), ` +
        `но позиции не распознаны: ${result.unmatched_items.join(", ")}`,
      )
    }

    return {
      success: true,
      duplicate: Boolean(result?.duplicate),
      orderNumber: result?.number,
      unmatchedItems: result?.unmatched_items,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось выгрузить заказ в КофеСклад"
    await updateOrder({ coffeeskladSyncStatus: "error", coffeeskladSyncError: message })
    console.error(`[Coffeesklad] Заказ ${order.orderId || order.id}: ошибка выгрузки — ${message}`)
    return { error: message }
  }
}
