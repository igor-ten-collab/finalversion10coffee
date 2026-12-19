import test from "node:test"
import assert from "node:assert/strict"
import type { Payload } from "payload"
import { importCoffeeskladCatalog } from "../lib/coffeesklad/catalog-import"

const groups = [
  { id: 6, name: "Кофе", parent_id: null, path: "Кофе" },
  { id: 14, name: "Эспрессо", parent_id: 6, path: "Кофе/Эспрессо" },
]

const item = {
  id: 1, name: "Brazil 1 кг", barcode: "4600000000017", price: 2500,
  base_name: "Brazil (базовый)", pack_weight_kg: 1, group_id: 14, group_name: "Кофе/Эспрессо",
}

interface FixtureVariant {
  id?: string
  name?: string
  weightGrams?: number | null
  sku?: string
  skuGround?: string
  price?: number
  [key: string]: unknown
}

interface FixtureProduct {
  id: number
  name: string
  slug: string
  productTypeRef?: number
  category?: number
  isVisible?: boolean
  detailsSchema?: string
  variants: FixtureVariant[]
  [key: string]: unknown
}

interface FixtureTaxonomy {
  id: number
  slug: string
  name: string
  detailsSchema?: string
  coffeeskladGroupId?: number | null
  productTypeRef?: number
  [key: string]: unknown
}

interface FixtureWrite {
  operation: string
  collection: string
  data: Record<string, unknown>
}

interface FixtureWrites extends Array<FixtureWrite> {
  find(predicate: (value: FixtureWrite, index: number, obj: FixtureWrite[]) => unknown): FixtureWrite
}

function payloadFixture(inputProducts: FixtureProduct[] = []) {
  const products: FixtureProduct[] = inputProducts.map((product) => ({ productTypeRef: 10, category: 20, ...product }))
  const types: FixtureTaxonomy[] = [{ id: 10, slug: "coffee", name: "Кофе", detailsSchema: "coffee", coffeeskladGroupId: 6 }]
  const categories: FixtureTaxonomy[] = [{ id: 20, slug: "espresso", name: "Эспрессо", productTypeRef: 10, coffeeskladGroupId: 14 }]
  const writes = [] as unknown as FixtureWrites
  let nextId = 100
  const payload = {
    find: async ({ collection }: { collection: string }) => ({ docs: collection === "products" ? products : collection === "product-types" ? types : categories }),
    create: async ({ collection, data }: { collection: string; data: Record<string, unknown> }) => {
      writes.push({ operation: "create", collection, data })
      const doc = { id: nextId++, ...structuredClone(data) } as unknown as FixtureProduct & FixtureTaxonomy
      if (collection === "products") products.push(doc)
      if (collection === "categories") categories.push(doc)
      if (collection === "product-types") types.push(doc)
      return doc
    },
    update: async ({ collection, id, data }: { collection: string; id: number; data: Record<string, unknown> }) => {
      writes.push({ operation: "update", collection, data })
      const docs: Array<FixtureProduct | FixtureTaxonomy> = collection === "products" ? products : collection === "categories" ? categories : types
      const index = docs.findIndex((doc) => doc.id === id)
      Object.assign(docs[index], structuredClone(data))
      return docs[index]
    },
  }
  return { payload: payload as unknown as Payload, products, types, categories, writes }
}

test("creates every new priced product as a hidden draft", async () => {
  const fixture = payloadFixture()
  const result = await importCoffeeskladCatalog(fixture.payload, [item], groups)
  assert.equal(result.createdProducts, 1)
  assert.equal(fixture.products[0].isVisible, false)
  assert.equal(fixture.products[0].variants[0].price, 2500)
  assert.equal(fixture.products[0].detailsSchema, "coffee")
})

test("dry-run plans stable links and performs no writes", async () => {
  const fixture = payloadFixture()
  fixture.types[0].coffeeskladGroupId = null
  fixture.categories[0].coffeeskladGroupId = null
  const result = await importCoffeeskladCatalog(fixture.payload, [item], groups, { dryRun: true })
  assert.equal(result.dryRun, true)
  assert.equal(result.conflicts.length, 0)
  assert.equal(fixture.writes.length, 0)
  assert.ok(result.plannedActions.some((action) => action.includes("product-types")))
  assert.ok(result.plannedActions.some((action) => action.includes("categories")))
  assert.equal(result.createdProducts, 1)
  assert.equal(result.updatedTypes, 1)
  assert.equal(result.updatedCategories, 1)
})

test("links by barcode after a rename and preserves content and visibility", async () => {
  const fixture = payloadFixture([{
    id: 40, name: "Ручное название", slug: "manual-url", isVisible: true,
    description: { root: { type: "root" } }, images: [{ image: 88 }],
    variants: [{ id: "row-1", name: "1 кг", weightGrams: 1000, sku: "4600000000017", price: 2000, grindOptions: ["beans"] }],
  }])
  const result = await importCoffeeskladCatalog(fixture.payload, [item], groups)
  assert.equal(result.createdProducts, 0)
  assert.equal(result.updatedProducts, 0)
  assert.equal(fixture.writes.length, 0)
  assert.equal(fixture.products[0].name, "Ручное название")
  assert.equal(fixture.products[0].slug, "manual-url")
  assert.equal(fixture.products[0].isVisible, true)
})

test("existing product follows a changed group without changing content or visibility", async () => {
  const fixture = payloadFixture([{
    id: 40, name: "Ручное название", slug: "manual-url", isVisible: true,
    productTypeRef: 999, category: 999, description: { root: { type: "root" } },
    variants: [{ id: "keep", name: "1 кг", weightGrams: 1000, sku: "4600000000017", price: 2000 }],
  }])
  const result = await importCoffeeskladCatalog(fixture.payload, [item], groups)
  assert.equal(result.movedProducts, 1)
  const write = fixture.writes.find((entry) => entry.collection === "products")
  assert.equal(write.data.productTypeRef, 10)
  assert.equal(write.data.category, 20)
  assert.equal(write.data.variants, undefined)
  assert.equal(fixture.products[0].variants[0].id, "keep")
  assert.equal(fixture.products[0].name, "Ручное название")
  assert.equal(fixture.products[0].slug, "manual-url")
  assert.equal(fixture.products[0].isVisible, true)
  assert.equal(write.data.name, undefined)
  assert.equal(write.data.description, undefined)
  assert.equal(write.data.isVisible, undefined)
})

test("adds a new package without deleting or reidentifying existing rows", async () => {
  const fixture = payloadFixture([{
    id: 40, name: "Brazil", slug: "brazil", isVisible: false,
    variants: [{ id: "keep-id", name: "1 кг", weightGrams: 1000, sku: "4600000000017", price: 2500, moyskladId: "legacy", shippingWeightGrams: 1100 }],
  }])
  const result = await importCoffeeskladCatalog(fixture.payload, [
    item,
    { ...item, id: 2, name: "Brazil 250 г", barcode: "4600000000024", pack_weight_kg: 0.25, price: 800 },
  ], groups)
  assert.equal(result.addedVariants, 1)
  const variants = fixture.products[0].variants
  assert.equal(variants[0].id, "keep-id")
  assert.equal(variants[0].moyskladId, "legacy")
  assert.equal(variants[0].shippingWeightGrams, 1100)
  assert.equal(variants[1].weightGrams, 250)
  assert.equal(fixture.products[0].isVisible, false)
})

test("preserves legacy bean and ground row IDs through the full import", async () => {
  const fixture = payloadFixture([{
    id: 40, name: "Brazil", slug: "brazil", isVisible: true,
    variants: [
      { id: "bean-row", name: "В зернах, 1 кг", weightGrams: 1000, sku: "4600000000017", skuGround: "4600000000024", moyskladId: "legacy-bean", grindOptions: ["beans"] },
      { id: "ground-row", name: "Молотый, 1 кг", weightGrams: 1000, sku: "4600000000024", skuGround: "4600000000024", moyskladId: "legacy-ground", grindOptions: ["ground"] },
    ],
  }])
  const result = await importCoffeeskladCatalog(fixture.payload, [
    item,
    { ...item, id: 2, name: "Brazil 1 кг молотый", barcode: "4600000000024" },
  ], groups)
  assert.deepEqual(result.conflicts, [])
  assert.equal(result.updatedProducts, 0)
  assert.equal(fixture.writes.length, 0)
  assert.equal(fixture.products[0].variants[0].id, "bean-row")
  assert.equal(fixture.products[0].variants[0].moyskladId, "legacy-bean")
  assert.equal(fixture.products[0].variants[1].id, "ground-row")
  assert.equal(fixture.products[0].variants[1].moyskladId, "legacy-ground")
})

test("skips a product whose incoming barcodes belong to two cards", async () => {
  const fixture = payloadFixture([
    { id: 1, name: "A", slug: "a", variants: [{ name: "1 кг", sku: "4600000000017" }] },
    { id: 2, name: "B", slug: "b", variants: [{ name: "250 г", sku: "4600000000024" }] },
  ])
  const result = await importCoffeeskladCatalog(fixture.payload, [item, { ...item, id: 2, barcode: "4600000000024", name: "Brazil 250 г", pack_weight_kg: 0.25 }], groups)
  assert.equal(result.conflicts.length, 1)
  assert.equal(fixture.writes.length, 0)
  assert.match(result.conflicts[0], /несколькими товарами/)
})

test("does not write earlier products when a later product has a conflict", async () => {
  const fixture = payloadFixture([
    { id: 1, name: "Brazil", slug: "brazil", variants: [{ id: "bean", name: "1 кг", weightGrams: 1000, sku: "4600000000017", grindOptions: ["beans"] }] },
    { id: 2, name: "A", slug: "a", variants: [{ name: "1 кг", sku: "4600000000109" }] },
    { id: 3, name: "B", slug: "b", variants: [{ name: "250 г", sku: "4600000000116" }] },
  ])
  const result = await importCoffeeskladCatalog(fixture.payload, [
    item,
    { ...item, id: 2, name: "Brazil 1 кг молотый", barcode: "4600000000024" },
    { ...item, id: 3, name: "Other 1 кг", base_name: "Other (базовый)", barcode: "4600000000109" },
    { ...item, id: 4, name: "Other 250 г", base_name: "Other (базовый)", barcode: "4600000000116", pack_weight_kg: 0.25 },
  ], groups)
  assert.equal(result.conflicts.length, 1)
  assert.equal(fixture.writes.length, 0)
})

test("a later ambiguity cancels every taxonomy and product write", async () => {
  const fixture = payloadFixture()
  const result = await importCoffeeskladCatalog(fixture.payload, [item], [
    { id: 6, name: "Кофе", parent_id: 999, path: "Кофе" },
  ])
  assert.ok(result.conflicts.length > 0)
  assert.equal(fixture.writes.length, 0)
})

test("ambiguous initial type matching blocks the complete pass", async () => {
  const fixture = payloadFixture()
  fixture.types[0].coffeeskladGroupId = null
  fixture.types.push({ id: 11, slug: "kofe", name: "Кофе", detailsSchema: "coffee", coffeeskladGroupId: null })
  const result = await importCoffeeskladCatalog(fixture.payload, [item], groups, { dryRun: true })
  assert.ok(result.conflicts.some((conflict) => conflict.includes("Тип")))
  assert.equal(fixture.writes.length, 0)
})

test("a group cannot change between type and category roles automatically", async () => {
  const fixture = payloadFixture()
  fixture.categories[0].coffeeskladGroupId = 6
  const result = await importCoffeeskladCatalog(fixture.payload, [item], groups)
  assert.ok(result.conflicts.some((conflict) => conflict.includes("роль")))
  assert.equal(fixture.writes.length, 0)
})

test("root-only service produces warning without replacing existing taxonomy", async () => {
  const fixture = payloadFixture([{
    id: 40, name: "Service", slug: "service", productTypeRef: 999, category: 999,
    variants: [{ id: "keep", name: "шт", sku: "4600000000017" }],
  }])
  const result = await importCoffeeskladCatalog(fixture.payload, [
    { ...item, group_id: 6 },
  ], [{ id: 6, name: "Кофе", parent_id: null, path: "Кофе" }])
  assert.equal(result.conflicts.length, 0)
  assert.equal(result.warnings.length, 1)
  assert.equal(fixture.writes.length, 0)
  assert.equal(fixture.products[0].productTypeRef, 999)
  assert.equal(fixture.products[0].category, 999)
})

test("renames linked taxonomy records without changing their slugs", async () => {
  const fixture = payloadFixture()
  fixture.types[0].name = "Старое название"
  fixture.categories[0].name = "Старая категория"
  await importCoffeeskladCatalog(fixture.payload, [item], groups)
  const typeWrite = fixture.writes.find((entry) => entry.collection === "product-types")
  const categoryWrite = fixture.writes.find((entry) => entry.collection === "categories")
  assert.equal(typeWrite.data.name, "Кофе")
  assert.equal(typeWrite.data.slug, undefined)
  assert.equal(categoryWrite.data.name, "Эспрессо")
  assert.equal(categoryWrite.data.slug, undefined)
})

test("moving a linked category updates its product type reference", async () => {
  const fixture = payloadFixture()
  fixture.types.push({ id: 30, slug: "khimiya", name: "Химия", detailsSchema: "generic", coffeeskladGroupId: 47 })
  fixture.categories[0] = {
    id: 20, slug: "espresso", name: "Эспрессо", productTypeRef: 10, coffeeskladGroupId: 48,
  }
  await importCoffeeskladCatalog(fixture.payload, [{ ...item, group_id: 48 }], [
    ...groups,
    { id: 47, name: "Химия", parent_id: null, path: "Химия" },
    { id: 48, name: "Эспрессо", parent_id: 47, path: "Химия/Эспрессо" },
  ])
  const categoryWrite = fixture.writes.find((entry) => entry.collection === "categories")
  assert.equal(categoryWrite.data.productTypeRef, 30)
  assert.equal(categoryWrite.data.slug, undefined)
})

test("new category slug gets a deterministic type suffix without overwriting its owner", async () => {
  const fixture = payloadFixture()
  await importCoffeeskladCatalog(fixture.payload, [{ ...item, group_id: 48 }], [
    ...groups,
    { id: 47, name: "Химия", parent_id: null, path: "Химия" },
    { id: 48, name: "Эспрессо", parent_id: 47, path: "Химия/Эспрессо" },
  ])
  const categoryCreate = fixture.writes.find((entry) => entry.operation === "create" && entry.collection === "categories")
  assert.equal(categoryCreate.data.slug, "espresso-khimiya")
  assert.equal(fixture.categories[0].slug, "espresso")
})

test("deep items inherit the second-level category through the full import", async () => {
  const fixture = payloadFixture()
  await importCoffeeskladCatalog(fixture.payload, [{ ...item, group_id: 90 }], [
    ...groups,
    { id: 90, name: "Бразилия", parent_id: 14, path: "Кофе/Эспрессо/Бразилия" },
  ])
  assert.equal(fixture.products[0].productTypeRef, 10)
  assert.equal(fixture.products[0].category, 20)
})

test("creates a new product once and performs no writes on an identical repeat", async () => {
  const fixture = payloadFixture()
  const first = await importCoffeeskladCatalog(fixture.payload, [item], groups)
  const writesAfterFirst = fixture.writes.length
  const second = await importCoffeeskladCatalog(fixture.payload, [item], groups)

  assert.equal(first.createdProducts, 1)
  assert.equal(second.createdProducts, 0)
  assert.equal(second.updatedProducts, 0)
  assert.equal(second.movedProducts, 0)
  assert.equal(fixture.products.length, 1)
  assert.equal(fixture.products[0].isVisible, false)
  assert.equal(fixture.writes.length, writesAfterFirst)
})

test("does not import a hidden item as a new product", async () => {
  const fixture = payloadFixture()
  const result = await importCoffeeskladCatalog(fixture.payload, [{
    ...item,
    id: 168,
    name: "Brazil дрип-кофе (1 шт.)",
    barcode: "2000000011684",
    pack_weight_kg: 0.015,
    price: null,
    own_site_visible: false,
    site_visible: false,
  }], groups)

  assert.equal(result.createdProducts, 0)
  assert.equal(result.createdTypes, 0)
  assert.equal(result.createdCategories, 0)
  assert.deepEqual(result.plannedActions, [])
  assert.equal(fixture.writes.length, 0)
})

test("does not add a hidden package to an existing product", async () => {
  const fixture = payloadFixture([{
    id: 40,
    name: "Brazil",
    slug: "brazil",
    isVisible: true,
    variants: [{ id: "box-row", name: "120 г", weightGrams: 120, sku: item.barcode, price: 2500 }],
  }])
  const result = await importCoffeeskladCatalog(fixture.payload, [
    { ...item, pack_weight_kg: 0.12 },
    {
      ...item,
      id: 168,
      name: "Brazil дрип-кофе (1 шт.)",
      barcode: "2000000011684",
      pack_weight_kg: 0.015,
      price: null,
      own_site_visible: false,
      site_visible: false,
    },
  ], groups)

  assert.equal(result.addedVariants, 0)
  assert.equal(result.updatedProducts, 0)
  assert.equal(fixture.writes.length, 0)
  assert.deepEqual(fixture.products[0].variants, [{
    id: "box-row", name: "120 г", weightGrams: 120, sku: item.barcode, price: 2500,
  }])
})

test("preserves an existing hidden variant without importing it again", async () => {
  const fixture = payloadFixture([{
    id: 40,
    name: "Brazil",
    slug: "brazil",
    isVisible: true,
    variants: [{ id: "legacy-hidden", name: "15 г", weightGrams: 15, sku: "2000000011684", price: 100 }],
  }])
  const result = await importCoffeeskladCatalog(fixture.payload, [{
    ...item,
    id: 168,
    name: "Brazil дрип-кофе (1 шт.)",
    barcode: "2000000011684",
    pack_weight_kg: 0.015,
    price: 100,
    own_site_visible: false,
    site_visible: false,
  }], groups)

  assert.equal(result.updatedProducts, 0)
  assert.equal(fixture.writes.length, 0)
  assert.deepEqual(fixture.products[0].variants, [{
    id: "legacy-hidden", name: "15 г", weightGrams: 15, sku: "2000000011684", price: 100,
  }])
})
