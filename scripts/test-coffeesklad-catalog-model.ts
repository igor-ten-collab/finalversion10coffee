import test from "node:test"
import assert from "node:assert/strict"
import { buildCatalogProducts, mergeCatalogVariants } from "../lib/coffeesklad/catalog-model"
import { resolveCatalogTaxonomy } from "../lib/coffeesklad/catalog-taxonomy"

const modelGroups = [
  { id: 6, name: "Кофе", parent_id: null, path: "Кофе" },
  { id: 14, name: "Эспрессо", parent_id: 6, path: "Кофе/Эспрессо" },
  { id: 7, name: "Кофе для Фильтра", parent_id: 6, path: "Кофе/Кофе для Фильтра" },
  { id: 84, name: "Дрип Кофе", parent_id: 6, path: "Кофе/Дрип Кофе" },
  { id: 47, name: "Химия", parent_id: null, path: "Химия" },
  { id: 48, name: "для кофемашины", parent_id: 47, path: "Химия/для кофемашины" },
  { id: 49, name: "Эспрессо", parent_id: 47, path: "Химия/Эспрессо" },
]

function buildFromModelItems(items: Parameters<typeof resolveCatalogTaxonomy>[0]) {
  const resolved = resolveCatalogTaxonomy(items, modelGroups)
  assert.deepEqual(resolved.conflicts, [])
  return buildCatalogProducts(items, resolved.byItemId)
}

const coffee = (overrides = {}) => ({
  id: 1,
  name: "Brazil 1 кг",
  barcode: "4600000000017",
  price: 2500,
  base_name: "Brazil (базовый)",
  pack_weight_kg: 1,
  group_id: 14,
  group_name: "Кофе/Эспрессо",
  ...overrides,
})

test("groups bean and ground barcodes into one site variant", () => {
  const result = buildFromModelItems([
    coffee(),
    coffee({ id: 2, name: "Brazil 1 кг молотый", barcode: "4600000000024" }),
  ])
  assert.equal(result.length, 1)
  assert.equal(result[0].slug, "brazil")
  assert.deepEqual(result[0].variants, [{
    name: "1 кг",
    weightGrams: 1000,
    sku: "4600000000017",
    skuGround: "4600000000024",
    price: 2500,
    isAvailable: true,
    grindOptions: ["beans", "ground"],
  }])
})

test("keeps filter coffee and drip coffee with the same base name in separate products", () => {
  const result = buildFromModelItems([
    coffee({ id: 1, name: "Kenya Moigitu 250 г", base_name: "Kenya Moigitu (базовый)", pack_weight_kg: 0.25, barcode: "FILTER-250", group_id: 7, group_name: "Кофе/Кофе для Фильтра" }),
    coffee({ id: 2, name: "Kenya Moigitu дрип-кофе (пачка 8шт)", base_name: "Kenya Moigitu (базовый)", pack_weight_kg: 0.12, barcode: "DRIP-8", group_id: 84, group_name: "Кофе/Дрип Кофе" }),
  ])
  assert.equal(result.length, 2)
  assert.deepEqual(result.map((product) => product.categoryName), ["Кофе для Фильтра", "Дрип Кофе"])
  assert.deepEqual(result.map((product) => product.slug), ["kenya-moigitu", "kenya-moigitu-drip-kofe"])
  assert.equal(result[0].variants[0].sku, "FILTER-250")
  assert.equal(result[1].variants[0].sku, "DRIP-8")
})

test("keeps identical names and categories under different roots separate", () => {
  const result = buildFromModelItems([
    coffee(),
    coffee({ id: 2, barcode: "4600000000093", group_id: 49, group_name: "Химия/Эспрессо" }),
  ])
  assert.equal(result.length, 2)
  assert.deepEqual(result.map((product) => product.typeGroupId), [6, 47])
  assert.deepEqual(result.map((product) => product.detailsSchema), ["coffee", "generic"])
  assert.ok(result.every((product) => product.typeSlug !== "equipment"))
})

test("uses stable group IDs instead of the denormalized path", () => {
  const result = buildFromModelItems([coffee({ group_name: "Устаревший/Путь" })])
  assert.equal(result[0].typeGroupId, 6)
  assert.equal(result[0].categoryGroupId, 14)
  assert.equal(result[0].typeName, "Кофе")
  assert.equal(result[0].categoryName, "Эспрессо")
})

test("rejects duplicate incoming barcodes before any write", () => {
  assert.throws(
    () => buildFromModelItems([coffee(), coffee({ id: 2, name: "Other 1 кг" })]),
    /Дубликат штрихкода 4600000000017/,
  )
})

test("adds a genuinely new weight and never falls back to the first variant", () => {
  const existing = [{ id: "row-1", name: "1 кг", weightGrams: 1000, sku: "OLD-1KG", price: 10, shippingWeightGrams: 1100 }]
  const incoming = buildFromModelItems([
    coffee({ pack_weight_kg: 0.25, name: "Brazil 250 г" }),
  ])[0].variants
  const result = mergeCatalogVariants(existing, incoming)
  assert.equal(result.conflicts.length, 0)
  assert.equal(result.changed, true)
  assert.equal(result.added, 1)
  assert.equal(result.variants[0].sku, "OLD-1KG")
  assert.equal(result.variants[0].shippingWeightGrams, 1100)
  assert.equal(result.variants[1].sku, "4600000000017")
  assert.equal(result.variants[1].weightGrams, 250)
})

test("reports ambiguous existing barcode links without changing variants", () => {
  const incoming = buildFromModelItems([coffee()])[0].variants
  const existing = [
    { id: "a", name: "1 кг", weightGrams: 1000, sku: "4600000000017" },
    { id: "b", name: "250 г", weightGrams: 250, skuGround: "4600000000017" },
  ]
  const result = mergeCatalogVariants(existing, incoming)
  assert.equal(result.changed, false)
  assert.equal(result.variants, existing)
  assert.match(result.conflicts[0], /несколькими фасовками/)
})

test("accepts legacy bean and ground rows of one package without reidentifying either row", () => {
  const incoming = buildFromModelItems([
    coffee(),
    coffee({ id: 2, name: "Brazil 1 кг молотый", barcode: "4600000000024" }),
  ])[0].variants
  const existing = [
    { id: "bean-row", name: "В зернах, 1 кг", weightGrams: 1000, sku: "4600000000017", skuGround: "4600000000024", moyskladId: "legacy-bean", grindOptions: ["beans" as const] },
    { id: "ground-row", name: "Молотый, 1 кг", weightGrams: 1000, sku: "4600000000024", skuGround: "4600000000024", moyskladId: "legacy-ground", grindOptions: ["ground" as const] },
  ]
  const result = mergeCatalogVariants(existing, incoming)
  assert.deepEqual(result.conflicts, [])
  assert.equal(result.changed, false)
  assert.equal(result.variants, existing)
  assert.equal(result.variants[0].id, "bean-row")
  assert.equal(result.variants[0].moyskladId, "legacy-bean")
  assert.equal(result.variants[1].id, "ground-row")
  assert.equal(result.variants[1].moyskladId, "legacy-ground")
})

test("fills only a missing ground barcode on the legacy bean row", () => {
  const incoming = buildFromModelItems([
    coffee(),
    coffee({ id: 2, name: "Brazil 1 кг молотый", barcode: "4600000000024" }),
  ])[0].variants
  const existing = [
    { id: "bean-row", name: "В зернах, 1 кг", weightGrams: 1000, sku: "4600000000017", skuGround: null, grindOptions: ["beans" as const] },
    { id: "ground-row", name: "Молотый, 1 кг", weightGrams: 1000, sku: "4600000000024", skuGround: "4600000000024", grindOptions: ["ground" as const] },
  ]
  const result = mergeCatalogVariants(existing, incoming)
  assert.deepEqual(result.conflicts, [])
  assert.equal(result.changed, true)
  assert.equal(result.variants[0].sku, "4600000000017")
  assert.equal(result.variants[0].skuGround, "4600000000024")
  assert.deepEqual(result.variants[0].grindOptions, ["beans"])
  assert.deepEqual(result.variants[1], existing[1])
})

test("does not erase an existing weight when the incoming item has no weight", () => {
  const incoming = buildFromModelItems([{
    id: 1, name: "COFFEE WASHER 1кг.", barcode: "4600000000017", price: 2500,
    pack_weight_kg: null, group_id: 48, group_name: "Оборудование/Химия",
  }])[0].variants
  const existing = [{ id: "row-1", name: "1 шт", weightGrams: 1000, sku: "4600000000017", grindOptions: [] }]
  const result = mergeCatalogVariants(existing, incoming)
  assert.deepEqual(result.conflicts, [])
  assert.equal(result.changed, false)
  assert.equal(result.variants[0].weightGrams, 1000)
})

test("does not change existing weight or grind options as a synchronization side effect", () => {
  const incoming = buildFromModelItems([coffee({
    name: "Colombia Popayan дрип-кофе (пачка 8шт)", pack_weight_kg: 0.12, group_id: 84,
  })])[0].variants
  const existing = [{ id: "drip-row", name: "1 шт", weightGrams: null, sku: "4600000000017", grindOptions: [] }]
  const result = mergeCatalogVariants(existing, incoming)
  assert.deepEqual(result.conflicts, [])
  assert.equal(result.changed, false)
  assert.equal(result.variants[0].weightGrams, null)
  assert.deepEqual(result.variants[0].grindOptions, [])
})
