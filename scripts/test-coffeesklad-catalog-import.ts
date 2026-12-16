import test from "node:test"
import assert from "node:assert/strict"
import type { Payload } from "payload"
import { importCoffeeskladCatalog } from "../lib/coffeesklad/catalog-import"

const item = {
  id: 1, name: "Brazil 1 кг", barcode: "4600000000017", price: 2500,
  base_name: "Brazil (базовый)", pack_weight_kg: 1, group_name: "Кофе/Эспрессо",
}

function payloadFixture(products: any[] = []) {
  const types = [{ id: 10, slug: "coffee", name: "Кофе", detailsSchema: "coffee" }]
  const categories = [{ id: 20, slug: "espresso", name: "Эспрессо", productTypeRef: 10 }]
  const writes: Array<{ operation: string; collection: string; data: any }> = []
  const payload = {
    find: async ({ collection }: any) => ({ docs: collection === "products" ? products : collection === "product-types" ? types : categories }),
    create: async ({ collection, data }: any) => {
      writes.push({ operation: "create", collection, data })
      const doc = { id: collection === "products" ? 100 : collection === "categories" ? 200 : 300, ...structuredClone(data) }
      if (collection === "products") products.push(doc)
      if (collection === "categories") categories.push(doc)
      if (collection === "product-types") types.push(doc)
      return doc
    },
    update: async ({ collection, id, data }: any) => {
      writes.push({ operation: "update", collection, data })
      const docs = collection === "products" ? products : collection === "categories" ? categories : types
      const index = docs.findIndex((doc) => doc.id === id)
      docs[index] = { ...docs[index], ...structuredClone(data) }
      return docs[index]
    },
  }
  return { payload: payload as unknown as Payload, products, writes }
}

test("creates every new priced product as a hidden draft", async () => {
  const fixture = payloadFixture()
  const result = await importCoffeeskladCatalog(fixture.payload, [item])
  assert.equal(result.createdProducts, 1)
  assert.equal(fixture.products[0].isVisible, false)
  assert.equal(fixture.products[0].variants[0].price, 2500)
  assert.equal(fixture.products[0].detailsSchema, "coffee")
})

test("links by barcode after a rename and preserves content and visibility", async () => {
  const fixture = payloadFixture([{
    id: 40, name: "Ручное название", slug: "manual-url", isVisible: true,
    description: { root: { type: "root" } }, images: [{ image: 88 }],
    variants: [{ id: "row-1", name: "1 кг", weightGrams: 1000, sku: "4600000000017", price: 2000, grindOptions: ["beans"] }],
  }])
  const result = await importCoffeeskladCatalog(fixture.payload, [item])
  assert.equal(result.createdProducts, 0)
  assert.equal(result.updatedProducts, 0)
  assert.equal(fixture.writes.length, 0)
  assert.equal(fixture.products[0].name, "Ручное название")
  assert.equal(fixture.products[0].slug, "manual-url")
  assert.equal(fixture.products[0].isVisible, true)
})

test("adds a new package without deleting or reidentifying existing rows", async () => {
  const fixture = payloadFixture([{
    id: 40, name: "Brazil", slug: "brazil", isVisible: false,
    variants: [{ id: "keep-id", name: "1 кг", weightGrams: 1000, sku: "4600000000017", price: 2500, moyskladId: "legacy", shippingWeightGrams: 1100 }],
  }])
  const result = await importCoffeeskladCatalog(fixture.payload, [
    item,
    { ...item, id: 2, name: "Brazil 250 г", barcode: "4600000000024", pack_weight_kg: 0.25, price: 800 },
  ])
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
  ])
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
  const result = await importCoffeeskladCatalog(fixture.payload, [item, { ...item, id: 2, barcode: "4600000000024", name: "Brazil 250 г", pack_weight_kg: 0.25 }])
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
  ])
  assert.equal(result.conflicts.length, 1)
  assert.equal(fixture.writes.length, 0)
})

test("creates a new product once and performs no writes on an identical repeat", async () => {
  const fixture = payloadFixture()
  const first = await importCoffeeskladCatalog(fixture.payload, [item])
  const writesAfterFirst = fixture.writes.length
  const second = await importCoffeeskladCatalog(fixture.payload, [item])

  assert.equal(first.createdProducts, 1)
  assert.equal(second.createdProducts, 0)
  assert.equal(second.updatedProducts, 0)
  assert.equal(fixture.products.length, 1)
  assert.equal(fixture.products[0].isVisible, false)
  assert.equal(fixture.writes.length, writesAfterFirst)
})
