import test from "node:test"
import assert from "node:assert/strict"
import type { Payload } from "payload"
import { runCoffeeskladStatusSync } from "../lib/coffeesklad/status-sync"

const items = [{ id: 1, name: "Brazil 1 кг", barcode: "4600000000017", price: 2500, stock: 0 }]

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
  globalThis.fetch = async () => new Response(JSON.stringify({ items }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  })
  t.after(() => {
    globalThis.fetch = originalFetch
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
}

const acquiredLock = () => ({ release: async () => undefined })

test("status worker imports hidden drafts before existing price synchronization", async (t) => {
  useCoffeeskladFixture(t)
  let imported: unknown
  const payload = { find: async () => ({ docs: [] }) } as unknown as Payload

  const result = await runCoffeeskladStatusSync(payload, {
    acquireLock: async () => acquiredLock(),
    importCatalog: async (_payload, receivedItems) => {
      imported = receivedItems
      return { createdProducts: 1, updatedProducts: 0, addedVariants: 1, conflicts: [] }
    },
  })

  assert.deepEqual(imported, items)
  assert.equal(result.createdProducts, 1)
  assert.equal(result.updatedProducts, 0)
  assert.equal(result.addedVariants, 1)
  assert.equal(result.ok, true)
})

test("status worker stops before price reads and writes when catalog links conflict", async (t) => {
  useCoffeeskladFixture(t)
  let productReads = 0
  const payload = {
    find: async () => {
      productReads++
      return { docs: [] }
    },
    update: async () => assert.fail("conflicting catalog must not be patched"),
  } as unknown as Payload

  const result = await runCoffeeskladStatusSync(payload, {
    acquireLock: async () => acquiredLock(),
    importCatalog: async () => ({
      createdProducts: 0,
      updatedProducts: 0,
      addedVariants: 0,
      conflicts: ["Brazil: штрихкоды связаны с несколькими товарами"],
    }),
  })

  assert.equal(result.ok, false)
  assert.deepEqual(result.errors, ["Brazil: штрихкоды связаны с несколькими товарами"])
  assert.equal(productReads, 0)
})

test("status worker skips import when another sync holds the lock", async (t) => {
  useCoffeeskladFixture(t)
  let imports = 0
  const payload = { find: async () => ({ docs: [] }) } as unknown as Payload
  const result = await runCoffeeskladStatusSync(payload, {
    acquireLock: async () => null,
    importCatalog: async () => {
      imports++
      return { createdProducts: 0, updatedProducts: 0, addedVariants: 0, conflicts: [] }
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
    importCatalog: async () => ({ createdProducts: 0, updatedProducts: 0, addedVariants: 0, conflicts: [] }),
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
