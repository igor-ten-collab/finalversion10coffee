import assert from "node:assert/strict"
import test from "node:test"
import type { Category, Media, Product, ProductType } from "../payload-types"
import { buildCatalog, clean } from "../lib/shop-feeds/catalog"
import { FEEDS, type FeedFormat } from "../lib/shop-feeds/formats"
import { renderFeed } from "../lib/shop-feeds/xml"

const base = {
  id: 89, name: "Brasil & Test", slug: "brasil-test", isVisible: true,
  productTypeRef: { name: "Кофе" } as ProductType,
  category: { id: 34, name: 'Фильтр <кофе> "А"' } as Category,
  images: [
    { image: { url: "/api/media/file/item.jpg" } as Media },
    { image: { url: "/api/media/file/item2.png" } as Media },
  ],
  description: { root: { type: "root", version: 1, direction: null, format: "", indent: 0, children: [
    { type: "paragraph", version: 1, children: [
      { type: "text", text: "Кофе в зернах & <мёд>\u0000 " },
      { type: "link", url: "https://example.com/private", children: [{ type: "text", text: "и фрукты" }] },
    ] },
  ] } } satisfies Product["description"],
  variants: [
    { id: "v1", sku: "2000000000879", name: "1 кг в зернах", price: 2500, weightGrams: 1000, grindOptions: ["beans"], shippingWeightGrams: 1050 },
    { id: "v2", sku: "2000000000886", name: "Молотый, 250 г", price: 765.5, weightGrams: 250, grindOptions: ["ground"] },
  ] as Product["variants"],
}
const date = new Date("2026-12-24T11:22:33.000Z")
const catalog = buildCatalog([base])
function xml(file: FeedFormat["file"]) {
  return renderFeed(catalog, FEEDS.find(f => f.file === file)!, date)
}

test("single offer per available retail variant, same SKU and landing URL for every format", () => {
  assert.equal(catalog.offers.length, 2)
  assert.equal(catalog.issues.length, 0)
  assert.equal(catalog.offers[1].url, "https://shop.10coffee.ru/shop/brasil-test?variant=v2")
  assert.equal(catalog.offers[1].description, "Кофе & <мёд> и фрукты")
  for (const f of FEEDS) {
    const doc = xml(f.file)
    assert.match(doc, /^<\?xml version="1.0" encoding="UTF-8"\?>/)
    assert.equal(doc.match(/<item>|<offer id=/g)?.length, 2)
    assert.ok(doc.includes("2000000000886") && doc.includes(catalog.offers[1].url))
    assert.ok(doc.includes("Brasil &amp; Test") && doc.includes("&lt;мёд&gt;"))
    assert.ok(doc.includes("&amp;w=1200&amp;q=75"))
    assert.doesNotMatch(doc, /example\.com|moysklad|<мёд>/)
  }
  assert.equal(clean("A\u0001😀\ud800\n B"), "A😀 B")
})

test("the one-per-product export matches the first available variant on the storefront", () => {
  const first = buildCatalog([base], true).offers
  assert.equal(first.length, 1)
  assert.equal(first[0].price, 2500)
  assert.equal(first[0].url, "https://shop.10coffee.ru/shop/brasil-test")
  assert.deepEqual(first[0].options, [])
  const other = buildCatalog([{ ...base, variants: [
    { ...base.variants[0], isAvailable: false }, base.variants[1],
  ] }], true).offers
  assert.equal(other[0].price, 765.5)
})

test("business currency, exact template, YML attributes and RSS namespace", () => {
  const template = xml("price-list.xml")
  assert.match(template, /<yml_catalog>\s*<shop>\s*<categories>/)
  assert.match(template, /<currencyId>RUR<\/currencyId>/)
  assert.equal(template.match(/<picture>/g)?.length, 2)
  assert.equal(template.replaceAll(">RUR<", ">RUB<"), xml("yandex-business.xml"))
  const yandex = xml("yandex.xml")
  assert.match(yandex, /date="2026-12-24T11:22:33\+00:00"/)
  assert.match(yandex, /<currency id="RUR" rate="1"\/>/)
  assert.match(yandex, /available="true" group_id="89"/)
  assert.match(yandex, /<weight>1.05<\/weight>/)
  assert.equal(yandex.match(/<picture>/g)?.length, 4)
  assert.doesNotMatch(yandex, /shortDescription/)
  const google = xml("google.xml")
  assert.match(google, /xmlns:g="http:\/\/base.google.com\/ns\/1.0"/)
  assert.match(google, /<g:price>765.50 RUB<\/g:price>/)
  assert.match(google, /<g:item_group_id>89</)
  assert.match(google, /<g:additional_image_link>/)
  assert.match(google, /<g:variant_option>[\s\S]+?<g:value>Молотый</)
  assert.doesNotMatch(google, /g:gtin|g:mpn/)
})

test("hidden, unavailable and zero-price variants are excluded and missing photos are reported", () => {
  const result = buildCatalog([
    { ...base, isVisible: false },
    { ...base, variants: [{ ...base.variants[0], isAvailable: false }] },
    { ...base, variants: [{ ...base.variants[0], price: 0 }] },
    { ...base, images: [], variants: [base.variants[0]] },
  ])
  assert.equal(result.offers.length, 1)
  assert.equal(result.issues.length, 2)
  assert.equal(result.offers[0].url, "https://shop.10coffee.ru/shop/brasil-test")
  for (const f of FEEDS) {
    if (f.requiresImage) assert.throws(() => renderFeed(result, f), /Нет доступных предложений/)
    else assert.doesNotMatch(renderFeed(result, f), /<picture>/)
    assert.throws(() => renderFeed(buildCatalog([]), f))
  }
})

test("short descriptions, SKU fallback, prices, stable IDs and safe image protocols", () => {
  const mixed = buildCatalog([{ ...base,
    coffeeDetails: { tasteDescription: "ягоды ".repeat(90) },
    variants: base.variants.map(v => ({ ...v, sku: null })),
    images: [{ image: { url: "javascript:alert(1)" } as Media }],
  }])
  assert.deepEqual(mixed.offers.map(o => o.id), ["89-v1", "89-v2"])
  assert.equal(mixed.offers[0].pictures.length, 0)
  assert.ok(mixed.offers.every(o => o.shortDescription.length <= 250))
  assert.equal(buildCatalog([{ ...base, slug: "../bad" }]).offers.length, 0)
})
