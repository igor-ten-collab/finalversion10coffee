import type { Payload, Where } from "payload"
import { syncOrderToCoffeeskladById } from "./sync"

interface RetryOrder {
  id: string | number
  orderId?: string
  salesChannel?: string | null
  paymentStatus?: string | null
  status?: string | null
  coffeeskladSyncStatus?: string | null
}

export interface CoffeeskladRetryProgressEvent {
  type: "status" | "order_start" | "order_done" | "done"
  orderId?: string
  message: string
  current?: number
  total?: number
}

export interface CoffeeskladRetryOrderResult {
  id: string | number
  orderId?: string
  success: boolean
  skipped?: boolean
  duplicate?: boolean
  error?: string
}

interface RetryOptions {
  orderIds?: (string | number)[]
  onProgress?: (event: CoffeeskladRetryProgressEvent) => void
  syncOrder?: typeof syncOrderToCoffeeskladById
}

export function coffeeskladOrderSkipReason(order: RetryOrder) {
  if (order.status === "cancelled") return "заказ отменён"
  if (order.coffeeskladSyncStatus === "synced") return "заказ уже выгружен в КофеСклад"
  const wholesale = order.salesChannel === "wholesale"
  const paidRetail = order.salesChannel === "retail" && order.paymentStatus === "paid"
  if (!wholesale && !paidRetail) return "розничные заказы выгружаются только после оплаты"
  return ""
}

export async function retryCoffeeskladOrders(payload: Payload, options: RetryOptions = {}) {
  const orderIds = options.orderIds?.length
    ? [...new Set(options.orderIds.map(String).map((id) => id.trim()).filter(Boolean))]
    : null
  const where: Where = orderIds
    ? { id: { in: orderIds } }
    : {
        and: [
          { status: { not_equals: "cancelled" } },
          { coffeeskladSyncStatus: { not_equals: "synced" } },
          {
            or: [
              { salesChannel: { equals: "wholesale" } },
              {
                and: [
                  { salesChannel: { equals: "retail" } },
                  { paymentStatus: { equals: "paid" } },
                ],
              },
            ],
          },
        ],
      }

  // Загружаем все заказы до первой выгрузки: смена статуса при успешной
  // синхронизации иначе сдвинет страницы полного незавершённого списка.
  const orders: RetryOrder[] = []
  let page = 1
  let totalPages = 1
  do {
    const result = await payload.find({
      collection: "orders",
      where,
      sort: "createdAt",
      limit: 100,
      page,
      depth: 0,
      overrideAccess: true,
    })
    orders.push(...(result.docs as RetryOrder[]))
    totalPages = Number(result.totalPages) || 1
    page += 1
  } while (page <= totalPages)

  const emit = options.onProgress || (() => {})
  const syncOrder = options.syncOrder || syncOrderToCoffeeskladById
  const candidates = orders.filter((order) => !coffeeskladOrderSkipReason(order))
  const retried: CoffeeskladRetryOrderResult[] = []

  emit({
    type: "status",
    message: orderIds
      ? `Выборочная выгрузка: найдено ${orders.length} из ${orderIds.length} выбранных заказов.`
      : `Найдено подходящих невыгруженных заказов: ${candidates.length}.`,
    current: 0,
    total: candidates.length,
  })

  for (const order of orders) {
    const reason = coffeeskladOrderSkipReason(order)
    if (!reason) continue
    retried.push({ id: order.id, orderId: order.orderId, success: false, skipped: true, error: reason })
    emit({
      type: "order_done",
      orderId: order.orderId,
      message: `${order.orderId || order.id}: пропущен — ${reason}.`,
    })
  }

  for (let index = 0; index < candidates.length; index += 1) {
    const order = candidates[index]
    const progress = { current: index + 1, total: candidates.length }
    emit({ type: "order_start", orderId: order.orderId, message: `Выгружаю заказ ${order.orderId || order.id}...`, ...progress })
    try {
      const sync = await syncOrder(payload, order.id)
      if (sync.error) {
        retried.push({ id: order.id, orderId: order.orderId, success: false, error: sync.error })
        emit({ type: "order_done", orderId: order.orderId, message: `${order.orderId || order.id}: ошибка — ${sync.error}`, ...progress })
      } else if (sync.skipped) {
        const reason = "выгрузка пропущена КофеСкладом"
        retried.push({ id: order.id, orderId: order.orderId, success: false, skipped: true, error: reason })
        emit({ type: "order_done", orderId: order.orderId, message: `${order.orderId || order.id}: ${reason}`, ...progress })
      } else {
        retried.push({ id: order.id, orderId: order.orderId, success: true, duplicate: Boolean(sync.duplicate) })
        const suffix = sync.duplicate ? "уже существовал, дубль не создан" : `выгружен (${sync.orderNumber || "номер не получен"})`
        const unmatched = sync.unmatchedItems?.length ? `; не распознаны: ${sync.unmatchedItems.join(", ")}` : ""
        emit({ type: "order_done", orderId: order.orderId, message: `${order.orderId || order.id}: ${suffix}${unmatched}`, ...progress })
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Не удалось выгрузить заказ в КофеСклад"
      retried.push({ id: order.id, orderId: order.orderId, success: false, error: message })
      emit({ type: "order_done", orderId: order.orderId, message: `${order.orderId || order.id}: ошибка — ${message}`, ...progress })
    }
  }

  const succeeded = retried.filter((item) => item.success).length
  const failed = retried.filter((item) => !item.success && !item.skipped).length
  const skipped = retried.filter((item) => item.skipped).length
  const duplicates = retried.filter((item) => item.duplicate).length
  emit({ type: "done", message: `Готово: отправлено ${succeeded}, пропущено ${skipped}, ошибок ${failed}.` })

  return {
    checked: orders.length,
    candidates: candidates.length,
    attempted: candidates.length,
    succeeded,
    duplicates,
    skipped,
    failed,
    retried,
  }
}

export type CoffeeskladRetryResult = Awaited<ReturnType<typeof retryCoffeeskladOrders>>
