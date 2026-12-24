import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { buildCatalog, SHOP_URL } from "../lib/shop-feeds/catalog"
import { FEEDS } from "../lib/shop-feeds/formats"
import { renderFeed } from "../lib/shop-feeds/xml"
import type { Product } from "../payload-types"

async function readStorefront() {
  const products: Product[] = []
  const ids = new Set<number>()
  for (let page = 1; ; page++) {
    const url = new URL("/api/products", SHOP_URL)
    url.search = new URLSearchParams({
      "where[isVisible][equals]": "true", sort: "id", depth: "1", limit: "100", page: String(page),
    }).toString()
    const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30000) })
    if (!res.ok) throw new Error("Каталог магазина вернул HTTP " + res.status)
    const data = await res.json() as { docs: Product[]; totalDocs: number; hasNextPage: boolean }
    for (const product of data.docs) {
      if (ids.has(product.id)) throw new Error("Повтор товара при чтении страниц каталога")
      products.push(product)
      ids.add(product.id)
    }
    if (!data.hasNextPage) {
      if (data.totalDocs !== products.length) throw new Error("Каталог изменился во время выгрузки. Повторите запуск")
      return products
    }
    if (!data.docs.length) throw new Error("Получена пустая страница каталога")
  }
}

async function main() {
  const products = await readStorefront()
  const exportedAt = new Date()
  await writeFeeds(products, exportedAt, false)
  await writeFeeds(products, exportedAt, true)
}

async function writeFeeds(products: Product[], exportedAt: Date, defaultVariantsOnly: boolean) {
  const directory = path.resolve("recovery-data/shop-feeds", defaultVariantsOnly ? "default-variants" : ".")
  const catalog = buildCatalog(products, defaultVariantsOnly)
  const files = FEEDS.map(format => [format.file, renderFeed(catalog, format, exportedAt)] as const)
  await mkdir(directory, { recursive: true })
  for (const [file, contents] of files) {
    await writeFile(path.join(directory, file), contents, "utf8")
  }
  console.log(directory, exportedAt.toISOString())
  console.log({
    products: new Set(catalog.offers.map(o => o.productId)).size,
    categories: new Set(catalog.offers.map(o => o.categoryId)).size,
    offers: catalog.offers.length, withImages: catalog.offers.filter(o => o.pictures.length).length,
    issues: catalog.issues,
  })
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
