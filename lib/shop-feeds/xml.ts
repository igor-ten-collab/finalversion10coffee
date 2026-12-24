import { clean, clip, COMPANY, SHOP_BRAND, SHOP_URL, type Catalog, type Offer } from "./catalog"
import type { FeedFormat } from "./formats"

const XML = '<?xml version="1.0" encoding="UTF-8"?>'

function escapeXml(value: string | number) {
  return clean(String(value)).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&apos;")
}

function tag(key: string, value: string | number) {
  return "<" + key + ">" + escapeXml(value) + "</" + key + ">"
}

function block(name: string, lines: string[], attrs = "") {
  const content = lines.filter(Boolean).join("\n").replace(/^/gm, "  ")
  return "<" + name + attrs + ">\n" + content + "\n</" + name + ">"
}

function renderYml(offers: Offer[], file: FeedFormat["file"], date: Date) {
  const full = file === "yandex.xml"
  const currency = file === "yandex-business.xml" ? "RUB" : "RUR"
  const categories = new Map(offers.map(o => [o.categoryId, o.category]))
  const categoryXml = [...categories].sort(([a], [b]) => a - b).map(([id, name]) =>
    '<category id="' + id + '">' + escapeXml(clip(name, 250)) + '</category>')
  const offerXml = offers.map(o => {
    let attributes = ' id="' + escapeXml(o.id) + '"'
    if (full) {
      attributes += ' available="true"'
      if (o.options.length) attributes += ' group_id="' + o.productId + '"'
    }
    const fields = [
      tag("name", o.name), tag("vendor", SHOP_BRAND), tag("price", o.price),
      tag("currencyId", currency), tag("categoryId", o.categoryId),
      ...o.pictures.slice(0, full ? 10 : 1).map(url => tag("picture", url)),
      tag("description", clip(o.description, 3000)),
      !full ? tag("shortDescription", o.shortDescription) : "",
      tag("url", o.url),
    ]
    if (full) {
      if (o.shippingWeight) fields.push(tag("weight", Math.round(o.shippingWeight) / 1000))
      if (o.dimensions) fields.push(tag("dimensions", o.dimensions.join("/")))
      for (const [key, val] of o.parameters) {
        fields.push('<param name="' + escapeXml(key) + '">' + escapeXml(val) + '</param>')
      }
    }
    return block("offer", fields, attributes)
  })
  const info = full ? [
    tag("name", SHOP_BRAND), tag("company", COMPANY), tag("url", SHOP_URL + "/"),
    block("currencies", ['<currency id="RUR" rate="1"/>']),
  ] : []
  const shop = block("shop", [...info, block("categories", categoryXml), block("offers", offerXml)])
  const timestamp = date.toISOString().slice(0, 19) + "+00:00"
  return block("yml_catalog", [shop], full ? ' date="' + timestamp + '"' : "")
}

function googleItem(o: Offer) {
  const fields = [
    tag("g:id", o.id), tag("g:title", o.name), tag("g:description", o.description),
    tag("g:link", o.url), tag("g:image_link", o.pictures[0]),
    ...o.pictures.slice(1, 11).map(url => tag("g:additional_image_link", url)),
    tag("g:availability", "in_stock"), tag("g:condition", "new"),
    tag("g:price", o.price.toFixed(2) + " RUB"), tag("g:brand", SHOP_BRAND),
    tag("g:product_type", o.productType),
  ]
  // SKUs identify offers, not manufacturer part numbers or unrestricted GS1 barcodes.
  if (o.options.length) {
    fields.push(tag("g:item_group_id", o.productId), tag("g:item_group_title", o.groupTitle))
    for (const [key, value] of o.options) {
      fields.push(block("g:variant_option", [tag("g:name", key), tag("g:value", value)]))
      if (key === "Вес") fields.push(tag("g:size", value))
    }
  }
  if (o.weight) fields.push(tag("g:product_weight", o.weight + " g"))
  if (o.shippingWeight) fields.push(tag("g:shipping_weight", o.shippingWeight + " g"))
  if (o.dimensions) {
    const [length, width, height] = o.dimensions
    fields.push(tag("g:shipping_length", length + " cm"), tag("g:shipping_width", width + " cm"), tag("g:shipping_height", height + " cm"))
  }
  for (const [key, val] of o.parameters) {
    fields.push(block("g:product_detail", [tag("g:attribute_name", key), tag("g:attribute_value", clip(val, 1000))]))
  }
  return block("item", fields)
}

function renderGoogle(offers: Offer[]) {
  const channel = block("channel", [
    tag("title", SHOP_BRAND), tag("link", SHOP_URL + "/"),
    tag("description", "Розничный каталог интернет-магазина 10coffee"),
    ...offers.map(googleItem),
  ])
  return block("rss", [channel], ' version="2.0" xmlns:g="http://base.google.com/ns/1.0"')
}

export function renderFeed(catalog: Catalog, format: FeedFormat, date = new Date()) {
  const offers = format.requiresImage ? catalog.offers.filter(o => o.pictures.length) : catalog.offers
  if (!offers.length) throw new Error("Нет доступных предложений для " + format.file)
  const xml = format.file === "google.xml" ? renderGoogle(offers) : renderYml(offers, format.file, date)
  return XML + "\n" + xml + "\n"
}
