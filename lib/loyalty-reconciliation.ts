import { createLocalReq, type Payload, type PayloadRequest } from "payload"
import { sql, type PostgresAdapter } from "@payloadcms/db-postgres"
import { getPool } from "./db"
import { accrueLoyaltyForOrder, finalizeLoyaltyForPaidOrder, notifyOrderAccrual, releaseLoyaltyReservation, reverseLoyaltyForReturnedOrder } from "./loyalty"

interface PaidShipment {
  clientId: number
  number: string
  kopecks: number
}

export async function reconcilePaidShipment(payload: Payload, id: number, shipment: PaidShipment) {
  // Avoid locking every previously credited order on every warehouse poll.
  const previous = await getPool().query(
    "select client_id from loyalty_operations where order_id=$1 and type='accrual'", [id],
  )
  if (previous.rows.length) {
    if (previous.rows.length !== 1 || previous.rows[0].client_id !== shipment.clientId) {
      throw new Error("Проверьте владельца и количество начислений")
    }
    return false
  }
  const amount = await reconcileOrder(payload, id, shipment)
  // Keep the order and client locks out of external notification requests.
  if (amount) await notifyOrderAccrual(payload, shipment.clientId, String(id), shipment.number, amount)
  return Boolean(amount)
}

// Find gaps without updating the order or replaying payment, shipping and email hooks.
// Each candidate is locked and checked again before changing its journal.
export async function reconcileMissingLoyaltyOperations(payload: Payload) {
  const { rows } = await getPool().query<{ id: number }>(`
    SELECT o.id
    FROM orders o
    LEFT JOIN LATERAL (
      SELECT bool_or(type = 'reservation' AND status = 'pending') AS reserved,
             bool_or(type = 'redemption' AND status = 'active') AS spent,
             bool_or(type = 'refund') AS refunded,
             bool_or(type = 'accrual') AS credited,
             bool_or(type = 'accrual' AND amount > 0 AND status = 'active') AS active_credit,
             bool_or(type = 'reversal') AS reversed
      FROM loyalty_operations WHERE order_id = o.id AND client_id = o.client_id
    ) l ON true
    WHERE o.sales_channel = 'retail' AND o.customer_type = 'individual' AND o.client_id IS NOT NULL
      AND (
        (o.payment_status = 'paid' AND o.status NOT IN ('cancelled', 'returned') AND (
          (o.loyalty_points_redeemed > 0 AND (l.reserved OR l.spent IS NOT TRUE))
          OR (o.status = 'delivered' AND l.credited IS NOT TRUE
            AND o.subtotal > coalesce(o.discount_amount, 0)
            AND EXISTS (SELECT 1 FROM loyalty_settings WHERE enabled))
        ))
        OR (o.payment_status IN ('failed', 'cancelled') AND l.reserved)
        OR ((o.payment_status = 'refunded' OR o.status IN ('cancelled', 'returned')) AND (
          l.reserved OR (l.spent AND l.refunded IS NOT TRUE) OR (l.active_credit AND l.reversed IS NOT TRUE)
        ))
      )
    ORDER BY o.id
  `)
  const errors: string[] = []
  for (const { id } of rows) {
    try {
      await reconcileOrder(payload, id)
    } catch (error) {
      errors.push(`Заказ ID ${id}: ${error instanceof Error ? error.message : "Ошибка сверки баллов"}`)
    }
  }
  return { checked: rows.length, errors }
}

async function reconcileOrder(payload: Payload, id: number, shipment?: PaidShipment) {
  const transactionID = await payload.db.beginTransaction()
  if (!transactionID) throw new Error("Не удалось открыть транзакцию сверки")
  try {
    const req = await createLocalReq({ req: { transactionID } }, payload)
    const db = payload.db.sessions?.[transactionID]?.db as PostgresAdapter["sessions"][string]["db"] | undefined
    if (!db) throw new Error("Нет подключения к транзакции сверки")
    await payload.db.execute({ db, sql: sql`SELECT id FROM orders WHERE id = ${id} FOR UPDATE` })
    const credited = await reconcileLockedOrder(payload, id, req, shipment)
    await payload.db.commitTransaction(transactionID)
    return credited
  } catch (error) {
    if (payload.db.sessions?.[transactionID]) await payload.db.rollbackTransaction(transactionID)
    throw error
  }
}

async function reconcileLockedOrder(payload: Payload, id: number, req: PayloadRequest, shipment?: PaidShipment) {
  const order = await payload.findByID({ collection: "orders", id, req, depth: 0, overrideAccess: true })
  if (order.salesChannel !== "retail" || order.customerType !== "individual" || !order.client) return
  const doc = { ...order }
  const closed = order.status === "cancelled" || order.status === "returned" || order.paymentStatus === "refunded"
  if (shipment) {
    if (closed || order.paymentStatus !== "paid") return
    if (order.client !== shipment.clientId || order.coffeeskladSyncStatus !== "synced"
      || (order.coffeeskladOrderNumber || order.orderId) !== shipment.number
      || Math.round(Number(order.total) * 100) !== shipment.kopecks) {
      throw new Error("Заказ изменился после получения отгрузки")
    }
  }
  if (closed || order.paymentStatus === "failed" || order.paymentStatus === "cancelled") {
    await releaseLoyaltyReservation(payload, id, req)
    if (closed) await reverseLoyaltyForReturnedOrder(payload, doc, req)
  } else if (order.paymentStatus === "paid") {
    await finalizeLoyaltyForPaidOrder(payload, doc, req)
    return accrueLoyaltyForOrder(payload, doc, req, { notify: false, confirmedShipment: !!shipment })
  }
}
