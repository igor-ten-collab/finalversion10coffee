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

test("status worker imports hidden drafts before existing price synchronization", async (t) => {
  useCoffeeskladFixture(t)
  let imported: unknown
  const payload = { find: async () => ({ docs: [] }) } as unknown as Payload

  const result = await runCoffeeskladStatusSync(payload, {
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
