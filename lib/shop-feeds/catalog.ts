import type { Product } from "@/payload-types"
import { getMediaUrl } from "@/lib/media"
import { GRIND_OPTION_LABELS } from "@/lib/shop-variant-options"

export const SHOP_URL = "https://shop.10coffee.ru"
// The storefront's Product JSON-LD uses this brand. The seller is named in /oferta.
export const SHOP_BRAND = "10coffee"
export const COMPANY = "Общество с ограниченной ответственностью «ПЕЙДЖ КОФЕ»"

type CatalogProduct = Pick<Product, "id" | "slug" | "name" | "isVisible" | "productTypeRef" | "category" |
  "variants" | "description" | "images" | "coffeeDetails">
type Variant = Product["variants"][number]
type Parameter = [string, string]

export interface Offer {
  id: string
  productId: number
  groupTitle: string
  name: string
  url: string
  price: number
  categoryId: number
  category: string
  productType: string
  pictures: string[]
  description: string
  shortDescription: string
  parameters: Parameter[]
  options: Parameter[]
  weight?: number
  shippingWeight?: number
  dimensions?: number[]
}

export interface Catalog {
  offers: Offer[]
  issues: { productId: number; name: string; reason: string }[]
}

export function clip(value: string, limit: number) {
  return Array.from(value).slice(0, limit).join("").trimEnd()
}

// Strip XML 1.0-invalid characters, including isolated UTF-16 surrogates.
export function clean(value?: string | null) {
  return (value || "").replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "")
    .replace(/\s+/g, " ").trim()
}

// Read only visible text from Lexical. Never export attachment fields, links or editor metadata.
function lexicalText(node: unknown): string {
  if (!node || typeof node !== "object") return ""
  const { type, text, children } = node as { type?: string; text?: string; children?: unknown[] }
  if (type === "text" && typeof text === "string") return text
  if (type === "linebreak") return " "
  if (!Array.isArray(children)) return ""
  return children.map(lexicalText).join("") + (type === "link" || type === "autolink" ? "" : " ")
}

function pictureUrl(image: NonNullable<Product["images"]>[number]["image"]) {
  if (typeof image === "object" && image?.mimeType && !image.mimeType.startsWith("image/")) return ""
  const src = getMediaUrl(image, ["full"])
  if (!src) return ""
  try {
    const url = new URL(src, SHOP_URL)
    if (url.protocol !== "https:" || url.username || url.password) return ""
    if (url.hostname === "10coffee.ru" || url.origin === SHOP_URL) {
      // robots.txt excludes /api/. Use the same public optimizer as the storefront instead.
      if (url.pathname.startsWith("/api/media/file/")) {
        const query = new URLSearchParams({ url: url.pathname + url.search, w: "1200", q: "75" })
        return SHOP_URL + "/_next/image?" + query
      }
    }
    return url.href
  } catch {
    return ""
  }
}

function positive(value?: number | null): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
}

function weightLabel(v: Variant) {
  return positive(v.weightGrams) ? v.weightGrams + " г" : ""
}

function grind(v: Variant) {
  const option = v.grindOptions?.[0]
  return option ? GRIND_OPTION_LABELS[option] : ""
}

function variantOptions(variants: Variant[]): Parameter[][] {
  if (variants.length < 2) return variants.map(() => [])
  const dimensions: [string, (v: Variant) => string][] = [["Вес", weightLabel], ["Помол", grind]]
  const varying = dimensions.filter(([, fn]) => variants.every(fn) && new Set(variants.map(fn)).size > 1)
  const options = variants.map(v => varying.map(([key, fn]): Parameter => [key, fn(v)]))
  if (new Set(options.map(values => JSON.stringify(values))).size === variants.length) return options
  return variants.map(v => [["Фасовка", clean(v.name)]])
}

function productTitle(name: string, type: string) {
  if ((type === "Кофе" || type === "Чай") && !name.toLowerCase().includes(type.toLowerCase())) {
    return type + " " + name
  }
  return name
}

function summary(text: string) {
  if (Array.from(text).length <= 250) return text
  const start = clip(text, 249)
  const sentence = start.match(/^.{60,}[.!?](?=\s|$)/u)
  return sentence?.[0] ?? (start.replace(/\s+\S*$/u, "").replace(/[,;:–—-]+$/u, "") + "…")
}

function coffeeParameters(details: Product["coffeeDetails"]): Parameter[] {
  if (!details) return []
  const params: Parameter[] = [
    ["Обжарщик", clean(details.roaster)], ["Степень обжарки", clean(details.roastLevel)],
    ["Страна происхождения зерна", clean(details.country)], ["Регион", clean(details.region)],
    ["Обработка", clean(details.processingMethod)], ["Вкусовой профиль", clean(details.tasteDescription)],
  ]
  return params.filter(([, value]) => value)
}

function offerId(productId: number, v: Variant) {
  const sku = clean(v.sku)
  if (/^[A-Za-z0-9.-]{1,50}$/.test(sku)) return sku
  return productId + "-" + v.id
}

export function buildCatalog(products: CatalogProduct[], defaultVariantsOnly = false): Catalog {
  const offers: Offer[] = []
  const issues: Catalog["issues"] = []
  const ids = new Set<string>()
  for (const product of products) {
    if (product.isVisible !== true) continue
    const available = product.variants.filter(v => v.isAvailable !== false)
    const variants = defaultVariantsOnly ? available.slice(0, 1) : available
    if (!variants.length) continue // The storefront returns 404 for a completely unavailable product.
    const name = clean(product.name).replace(/\s+,/g, ",")
    const report = (reason: string) => issues.push({ productId: product.id, name, reason })
    const category = product.category
    if (!category || typeof category !== "object" || !Number.isSafeInteger(category.id) || category.id <= 0 || !clean(category.name)) {
      report("Не заполнена категория")
      continue
    }
    if (!name || !product.slug || /[/\\?#]/.test(product.slug) || /^\.\.?$/.test(product.slug)) {
      report("Проверьте название и адрес карточки")
      continue
    }
    const type = typeof product.productTypeRef === "object" ? clean(product.productTypeRef?.name) : ""
    const groupTitle = productTitle(name, type)
    const pictures = [...new Set((product.images || []).map(({ image }) => pictureUrl(image)).filter(Boolean))]
    if (!pictures.length) report("Нет фото. Товар доступен только в прайс-листах")
    const details = coffeeParameters(product.coffeeDetails)
    const description = clean(lexicalText(product.description?.root))
    const options = variantOptions(variants)
    for (const [index, v] of variants.entries()) {
      if (!positive(v.price) || Math.round(v.price * 100) <= 0) {
        report("Проверьте цену варианта «" + v.name + "»")
        continue
      }
      if (!v.id) {
        report("Отсутствует ID варианта «" + v.name + "»")
        continue
      }
      let id = offerId(product.id, v)
      if (ids.has(id.toLowerCase())) id = product.id + "-" + v.id
      if (ids.has(id.toLowerCase()) || !/^[A-Za-z0-9.-]{1,50}$/.test(id)) {
        report("Некорректный или повторяющийся ID варианта «" + v.name + "»")
        continue
      }
      const link = new URL("/shop/" + encodeURIComponent(product.slug), SHOP_URL)
      if (!defaultVariantsOnly && product.variants.length > 1) link.searchParams.set("variant", v.id)
      if (link.href.length > 512) {
        report("Ссылка на товар длиннее 512 символов")
        continue
      }
      ids.add(id.toLowerCase())
      const variantName = clean(v.name).replace(/в зернах/gi, "в зёрнах").replace(/Молотый/g, "молотый")
      const suffix = /^1\s*шт\.?$/i.test(variantName) || !variantName ? "" : ", " + clip(variantName, 80)
      const title = clip(groupTitle, 150 - Array.from(suffix).length) + suffix
      const parameters: Parameter[] = []
      if (weightLabel(v)) parameters.push(["Вес", weightLabel(v)])
      if (grind(v)) parameters.push(["Помол", grind(v)])
      parameters.push(...details)
      const measures = [v.shippingLengthCm, v.shippingWidthCm, v.shippingHeightCm]
      // Some descriptions are shared with the whole-bean SKU of a ground coffee.
      const copy = v.grindOptions?.[0] === "ground"
        ? description.replace(/(кофе) в з[её]рнах/giu, "$1")
        : description
      const text = copy || [title, ...parameters.map(([k, val]) => k + " — " + val)].join(". ")
      const taste = clean(product.coffeeDetails?.tasteDescription)
      const brief = taste ? [variantName, taste].filter(Boolean).join(" · ") : text
      offers.push({
        id, productId: product.id, groupTitle: clip(groupTitle, 150), name: title,
        url: link.href, price: Math.round(v.price * 100) / 100, categoryId: category.id,
        category: clean(category.name), productType: [type, clean(category.name)].filter(Boolean).join(" > "),
        pictures, description: clip(text, 5000), shortDescription: summary(brief),
        parameters, options: options[index],
        weight: positive(v.weightGrams) ? v.weightGrams : undefined,
        shippingWeight: positive(v.shippingWeightGrams) ? v.shippingWeightGrams : undefined,
        dimensions: measures.every(positive) ? measures : undefined,
      })
    }
  }
  return { offers, issues }
}
