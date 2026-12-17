import test from "node:test"
import assert from "node:assert/strict"
import { resolveCatalogTaxonomy } from "../lib/coffeesklad/catalog-taxonomy"

const groups = [
  { id: 6, name: "Кофе", parent_id: null, path: "Кофе" },
  { id: 14, name: "Эспрессо", parent_id: 6, path: "Кофе/Эспрессо" },
  { id: 90, name: "Бразилия", parent_id: 14, path: "Кофе/Эспрессо/Бразилия" },
]
const item = { id: 1, name: "Brazil 1 кг", barcode: "4600000000017", price: 2500, group_id: 90 }

test("deep item inherits root type and second-level category", () => {
  const result = resolveCatalogTaxonomy([item], groups)
  assert.deepEqual(result.conflicts, [])
  assert.deepEqual(result.warnings, [])
  assert.equal(result.byItemId.get(1)?.typeGroupId, 6)
  assert.equal(result.byItemId.get(1)?.categoryGroupId, 14)
  assert.equal(result.byItemId.get(1)?.typeName, "Кофе")
  assert.equal(result.byItemId.get(1)?.categoryName, "Эспрессо")
})

test("root-only item is warning-only and keeps no target taxonomy", () => {
  const result = resolveCatalogTaxonomy([{ ...item, group_id: 6 }], groups)
  assert.deepEqual(result.conflicts, [])
  assert.equal(result.byItemId.size, 0)
  assert.match(result.warnings[0], /второго уровня/)
})

test("broken parent chain blocks the pass", () => {
  const result = resolveCatalogTaxonomy([{ ...item, group_id: 14 }], [
    { id: 14, name: "Эспрессо", parent_id: 999, path: "Кофе/Эспрессо" },
  ])
  assert.equal(result.byItemId.size, 0)
  assert.match(result.conflicts[0], /не найдена/)
})

test("cycle blocks the pass", () => {
  const result = resolveCatalogTaxonomy([{ ...item, group_id: 6 }], [
    { id: 6, name: "Кофе", parent_id: 14, path: "Кофе" },
    { id: 14, name: "Эспрессо", parent_id: 6, path: "Кофе/Эспрессо" },
  ])
  assert.match(result.conflicts[0], /цикл/i)
})
