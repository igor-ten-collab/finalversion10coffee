import test from "node:test"
import assert from "node:assert/strict"
import type { Payload } from "payload"
import { coffeeskladOrderSkipReason, retryCoffeeskladOrders } from "../lib/coffeesklad/order-retry"

const base = {
  orderId: "10C-TEST",
  salesChannel: "wholesale",
  paymentStatus: "pending",
  status: "new",
  coffeeskladSyncStatus: "error",
}

function payloadWith(docs: Record<string, unknown>[]) {
  const queries: unknown[] = []
  const payload = {
    find: async (args: unknown) => {
      queries.push(args)
      return { docs, totalPages: 1 }
    },
  } as unknown as Payload
  return { payload, queries }
}

test("eligibility rejects cancelled, synced and unpaid retail orders", () => {
  assert.match(coffeeskladOrderSkipReason({ ...base, id: 1, status: "cancelled" }), /отменён/)
  assert.match(coffeeskladOrderSkipReason({ ...base, id: 2, coffeeskladSyncStatus: "synced" }), /уже выгружен/)
  assert.match(coffeeskladOrderSkipReason({ ...base, id: 3, salesChannel: "retail" }), /после оплаты/)
  assert.equal(coffeeskladOrderSkipReason({ ...base, id: 4, salesChannel: "retail", paymentStatus: "paid" }), "")
  assert.equal(coffeeskladOrderSkipReason({ ...base, id: 5 }), "")
})

test("batch exports only eligible orders and reports skipped selections", async () => {
  const docs = [
    { ...base, id: 1, orderId: "VALID" },
    { ...base, id: 2, orderId: "SYNCED", coffeeskladSyncStatus: "synced" },
    { ...base, id: 3, orderId: "CANCELLED", status: "cancelled" },
    { ...base, id: 4, orderId: "UNPAID", salesChannel: "retail" },
  ]
  const { payload, queries } = payloadWith(docs)
  const sent: (string | number)[] = []
  const result = await retryCoffeeskladOrders(payload, {
    orderIds: [1, 2, 3, 4],
    syncOrder: async (_payload, id) => {
      sent.push(id)
      return { success: true, duplicate: true, orderNumber: "VALID" }
    },
  })
  assert.deepEqual(sent, [1])
  assert.equal(result.checked, 4)
  assert.equal(result.candidates, 1)
  assert.equal(result.succeeded, 1)
  assert.equal(result.duplicates, 1)
  assert.equal(result.skipped, 3)
  assert.equal(result.failed, 0)
  assert.equal(result.retried.length, 4)
  assert.equal((queries[0] as { where: unknown }).where !== undefined, true)
})

test("one export error does not stop the remaining orders", async () => {
  const docs = [
    { ...base, id: 1, orderId: "FAIL" },
    { ...base, id: 2, orderId: "OK", salesChannel: "retail", paymentStatus: "paid" },
  ]
  const { payload } = payloadWith(docs)
  const sent: (string | number)[] = []
  const result = await retryCoffeeskladOrders(payload, {
    syncOrder: async (_payload, id) => {
      sent.push(id)
      return id === 1 ? { error: "temporary failure" } : { success: true, orderNumber: "OK" }
    },
  })
  assert.deepEqual(sent, [1, 2])
  assert.equal(result.succeeded, 1)
  assert.equal(result.failed, 1)
  assert.equal(result.retried[0].error, "temporary failure")
  assert.equal(result.retried[1].success, true)
})
