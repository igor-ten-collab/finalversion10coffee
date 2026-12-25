import test from "node:test"
import assert from "node:assert/strict"
import type { Payload } from "payload"
import type { CatalogImportResult } from "../lib/coffeesklad/catalog-import"
import { runCoffeeskladStatusSync } from "../lib/coffeesklad/status-sync"

const groups = [
  { id: 6, name: "Кофе", parent_id: null, path: "Кофе" },
  { id: 14, name: "Эспрессо", parent_id: 6, path: "Кофе/Эспрессо" },
]
const items = [{ id: 1, name: "Brazil 1 кг", barcode: "4600000000017", price: 2500, stock: 0, group_id: 14 }]

function importResult(overrides: Partial<CatalogImportResult> = {}): CatalogImportResult {
  return {
    createdProducts: 0,
    updatedProducts: 0,
    addedVariants: 0,
    createdTypes: 0,
    updatedTypes: 0,
    createdCategories: 0,
    updatedCategories: 0,
    movedProducts: 0,
    conflicts: [],
    warnings: [],
    plannedActions: [],
    dryRun: false,
    ...overrides,
  }
}

function useCoffeeskladFixture(t: test.TestContext) {
  const originalEnv = {
    COFFESKLAD_ENABLED: process.env.COFFESKLAD_ENABLED,
    COFFESKLAD_URL: process.env.COFFESKLAD_URL,
    COFFESKLAD_API_KEY: process.env.COFFESKLAD_API_KEY,
  }
  const originalFetch = globalThis.fetch
  process.env.COFFESKLAD_ENABLED = "true"
  process.env.COFFESKLAD_URL = "http://coffeesklad.test"
  process.env.COFFESKLAD_API_KEY = "test-key"
  globalThis.fetch = async (input) => {
    assert.match(String(input), /\/api\/public\/catalog-sync$/)
    return new Response(JSON.stringify({ groups, items }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })
  }
  t.after(() => {
    globalThis.fetch = originalFetch
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
}

const acquiredLock = () => ({ release: async () => undefined })

test("status worker reads catalog-sync and passes stable groups to import", async (t) => {
  useCoffeeskladFixture(t)
  let receivedGroups: unknown
  let receivedItems: unknown
  const payload = { find: async () => ({ docs: [] }) } as unknown as Payload
  const result = await runCoffeeskladStatusSync(payload, {
    acquireLock: async () => acquiredLock(),
    importCatalog: async (_payload, _items, received) => {
      receivedGroups = received
      receivedItems = _items
      return importResult({ createdProducts: 1, addedVariants: 1, createdTypes: 1, createdCategories: 2, movedProducts: 3 })
    },
  })
  assert.deepEqual(receivedGroups, groups)
  assert.deepEqual(receivedItems, items)
  assert.equal(result.createdProducts, 1)
  assert.equal(result.createdTypes, 1)
  assert.equal(result.createdCategories, 2)
  assert.equal(result.movedProducts, 3)
  assert.equal(result.ok, true)
})

test("catalog conflicts stop price reads and release the lock", async (t) => {
  useCoffeeskladFixture(t)
  let productReads = 0
  let releases = 0
  const payload = {
    find: async ({ collection }: { collection: string }) => {
      if (collection === "products") productReads++
      return { docs: [] }
    },
    update: async () => assert.fail("conflicting catalog must not be patched"),
  } as unknown as Payload
  const result = await runCoffeeskladStatusSync(payload, {
    acquireLock: async () => ({ release: async () => { releases++ } }),
    importCatalog: async () => importResult({
      conflicts: ["Brazil: штрихкоды связаны с несколькими товарами"],
      warnings: ["Service: нет группы второго уровня"],
    }),
  })
  assert.equal(result.ok, false)
  assert.equal(productReads, 0)
  assert.equal(releases, 1)
  assert.deepEqual(result.errors, ["Brazil: штрихкоды связаны с несколькими товарами"])
  assert.deepEqual(result.warnings, ["Service: нет группы второго уровня"])
})

test("delivery requires a unique link and matching number, even when the catalog fails", async (t) => {
  useCoffeeskladFixture(t)
  const rows = [
    { external_id: "1", number: "A", status: "shipped" },
    { external_id: "2", number: "B", status: "delivered" },
    { external_id: "2", number: "B", status: "cancelled" },
    { external_id: "3", number: "other", status: "delivered" },
    { external_id: "4", number: "D", status: "delivered" },
  ]
  let requests = 0
  globalThis.fetch = async (input) => {
    if (String(input).endsWith("/orders-status")) {
      requests++
      return Response.json({ orders: rows })
    }
    return new Response(null, { status: 503 })
  }
  const updates: unknown[] = []
  let page = 0
  const payload = {
    find: async () => ++page === 1
      ? { docs: [{ id: 1, orderId: "A" }, { id: 2, orderId: "B" }], hasNextPage: true }
      : { docs: [{ id: 3, orderId: "C" }, { id: 4, orderId: "D" }], hasNextPage: false },
    update: async (args: unknown) => {
      updates.push(args)
      return { docs: [{ id: 4 }], errors: [] }
    },
  } as unknown as Payload
  const result = await runCoffeeskladStatusSync(payload, { acquireLock: async () => acquiredLock() })
  assert.equal(requests, 1)
  assert.equal(result.orderStatusesUpdated, 1)
  assert.equal(result.warnings.length, 2)
  assert.equal(updates.length, 1)
  assert.deepEqual((updates[0] as { data: unknown }).data, { status: "delivered" })
  assert.match(JSON.stringify(updates), /"id":\{"equals":4\}/)
  assert.match(JSON.stringify(updates), /"paymentStatus":\{"equals":"paid"\}/)
  assert.deepEqual(result.errors, ["catalog-sync: HTTP 503"])
})

test("paid shipments require a unique warehouse number and a matching full payment", async (t) => {
  useCoffeeskladFixture(t)
  const catalog = globalThis.fetch
  const shipped = { status: "shipped", total: 1300, paid: 1300 }
  globalThis.fetch = async (input, init) => String(input).endsWith("/orders-status")
    ? Response.json({ orders: [
      { ...shipped, external_id: "1", number: "A" },
      { ...shipped, external_id: "99", number: "A" },
      { ...shipped, external_id: "2", number: "B", paid: 1299.99 },
      { ...shipped, external_id: "3", number: "C", total: 1300.01 },
    ] })
    : catalog(input, init)
  const payload = {
    find: async ({ collection }: { collection: string }) => ({
      docs: collection === "orders"
        ? ["A", "B", "C", "D"].map((orderId, i) => ({ id: i + 1, orderId, client: 11, total: 1300 }))
        : [],
    }),
    update: async () => assert.fail("shipment must not mark the order delivered"),
  } as unknown as Payload
  const result = await runCoffeeskladStatusSync(payload, {
    acquireLock: async () => acquiredLock(),
    importCatalog: async () => importResult(),
  })
  assert.deepEqual(result.errors, [])
  assert.equal(result.shipmentsCredited, 0)
  assert.equal(result.orderStatusesUpdated, 0)
  assert.equal(result.warnings.length, 4)
  assert.match(result.warnings[0], /номер/)
  assert.match(result.warnings[1], /оплата/)
  assert.match(result.warnings[2], /сумма/)
  assert.match(result.warnings[3], /нет в ответе/)
})

test("status worker skips import when another sync holds the lock", async (t) => {
  useCoffeeskladFixture(t)
  let imports = 0
  const payload = { find: async () => ({ docs: [] }) } as unknown as Payload
  const result = await runCoffeeskladStatusSync(payload, {
    acquireLock: async () => null,
    importCatalog: async () => {
      imports++
      return importResult()
    },
  })
  assert.equal(result.ok, true)
  assert.equal(result.skipped, true)
  assert.equal(result.reason, "Синхронизация уже выполняется")
  assert.equal(imports, 0)
})

test("status worker releases the lock after a successful pass", async (t) => {
  useCoffeeskladFixture(t)
  let releases = 0
  const payload = { find: async () => ({ docs: [] }) } as unknown as Payload
  const result = await runCoffeeskladStatusSync(payload, {
    acquireLock: async () => ({ release: async () => { releases++ } }),
    importCatalog: async () => importResult(),
  })
  assert.equal(result.ok, true)
  assert.equal(releases, 1)
})

test("status worker releases the lock when catalog import fails", async (t) => {
  useCoffeeskladFixture(t)
  let releases = 0
  const payload = { find: async () => ({ docs: [] }) } as unknown as Payload
  const result = await runCoffeeskladStatusSync(payload, {
    acquireLock: async () => ({ release: async () => { releases++ } }),
    importCatalog: async () => { throw new Error("import failed") },
  })
  assert.equal(result.ok, false)
  assert.deepEqual(result.errors, ["import failed"])
  assert.equal(releases, 1)
})
