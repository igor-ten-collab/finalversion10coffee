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
    find: async () => {
      productReads++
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
