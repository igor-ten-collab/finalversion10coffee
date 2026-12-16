export interface CoffeeskladCatalogItem {
  id: number
  name: string
  barcode: string | null
  price: number | null
  base_name?: string | null
  pack_weight_kg?: number | null
  group_name?: string | null
}

export type GrindOption = "beans" | "ground"

export interface CatalogVariant {
  name: string
  weightGrams?: number
  sku?: string
  skuGround?: string
  price: number
  isAvailable: boolean
  grindOptions: GrindOption[]
}

export interface CatalogProduct {
  name: string
  slug: string
  typeSlug: "coffee" | "tea" | "equipment"
  typeName: string
  detailsSchema: "coffee" | "tea" | "generic"
  categoryName: string
  variants: CatalogVariant[]
}

export interface ExistingVariant {
  id?: string
  name?: string
  weightGrams?: number | null
  sku?: string | null
  skuGround?: string | null
  grindOptions?: GrindOption[] | null
  [key: string]: unknown
}

export interface MergeVariantsResult {
  variants: ExistingVariant[]
  changed: boolean
  added: number
  conflicts: string[]
}

const TRANSLIT: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i",
  й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t",
  у: "u", ф: "f", х: "h", ц: "c", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "",
  э: "e", ю: "yu", я: "ya", "№": "o",
}

const SLUG_OVERRIDES = new Map([
  ["Ассам (TGFOP)", "assam-tgfop-500g"],
  ["Гречишный чай Ку Цяо", "grechishnyy-chay-ku-tsyao-500g"],
  ["Матча Премиум", "matcha-premium-250g"],
  ["Молочный Улун", "molochnyy-ulun-500g"],
  ["Сенча", "sencha-500g"],
  ["Те Гуань Инь", "te-guan-in-500g"],
  ["Чай Конопляный Пуэр", "chay-konoplyanyy-puer-500g"],
  ["Чай Спокойствие", "chay-spokoystvie-500g"],
  ["Чай Травяной", "chay-travyanoy-500g"],
  ["Эрл Грей", "erl-grey-500g"],
  ["кофемашина Appia Life Compact 2Gr V 220V black+economizer+high groups Кофемашина-автомат, 2 группы (выс.), бойлер 7.5л, черная, экономайзер", "kofemashina-appia-life-compact-2gr-v-220v-black-economizer-high-groups-kofemashina-avtomat-2-gruppy-vys-boyler-7-5l-chernaya-ekonomayzer"],
])

const normalizeBarcode = (value: unknown) => String(value || "").trim()
const slugify = (value: string) => value.toLowerCase().split("").map((char) => TRANSLIT[char] ?? char).join("")
  .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "item"
const weightLabel = (kg: number | null | undefined) => kg == null ? "шт" : kg >= 1 && Number.isInteger(kg) ? `${kg} кг` : `${Math.round(kg * 1000)} г`
const capitalize = (value: string) => value ? value[0].toUpperCase() + value.slice(1) : value

export const slugifyCategory = (value: string) => slugify(value)

export function buildCatalogProducts(items: CoffeeskladCatalogItem[]): CatalogProduct[] {
  const barcodeOwners = new Map<string, string>()
  for (const item of items) {
    const barcode = normalizeBarcode(item.barcode)
    if (!barcode) continue
    const previous = barcodeOwners.get(barcode)
    if (previous) throw new Error(`Дубликат штрихкода ${barcode}: ${previous} / ${item.name}`)
    barcodeOwners.set(barcode, item.name)
  }

  const products = new Map<string, CatalogProduct & { variantMap: Map<string, CatalogVariant & { hasGround?: boolean }> }>()
  for (const item of items) {
    const barcode = normalizeBarcode(item.barcode)
    if (!barcode) continue
    const parts = String(item.group_name || "").split("/").map((part) => part.trim()).filter(Boolean)
    const groupType = (parts[0] || "").toLowerCase()
    const typeSlug = groupType === "кофе" ? "coffee" : groupType === "чай" ? "tea" : "equipment"
    const typeName = typeSlug === "coffee" ? "Кофе" : typeSlug === "tea" ? "Чай" : "Оборудование и аксессуары"
    const detailsSchema = typeSlug === "coffee" ? "coffee" : typeSlug === "tea" ? "tea" : "generic"
    const categoryName = capitalize(parts[1] || parts[0] || "Прочее")
    let name: string
    let weightGrams: number | undefined
    let isGround = false
    if (item.base_name) {
      name = item.base_name.replace(/\s*\(базовый\)\s*$/i, "").trim()
      weightGrams = item.pack_weight_kg == null ? undefined : Math.round(item.pack_weight_kg * 1000)
      isGround = /молотый$/i.test(item.name)
    } else {
      const match = item.name.match(/^(.*?)[\s,]*(\d+(?:[.,]\d+)?)\s*(кг|г)\.?$/u)
      name = match && item.pack_weight_kg ? match[1].trim() : item.name
      weightGrams = match && item.pack_weight_kg ? Math.round(item.pack_weight_kg * 1000) : undefined
    }
    const key = `${typeSlug}|${categoryName}|${name}`
    if (!products.has(key)) {
      const baseSlug = SLUG_OVERRIDES.get(name) || slugify(name)
      const slug = [...products.values()].some((product) => product.slug === baseSlug)
        ? `${baseSlug}-${slugifyCategory(categoryName)}`
        : baseSlug
      products.set(key, { name, slug, typeSlug, typeName, detailsSchema, categoryName, variants: [], variantMap: new Map() })
    }
    const product = products.get(key)!
    const variantName = weightGrams == null ? "шт" : weightLabel(item.pack_weight_kg)
    if (!product.variantMap.has(variantName)) {
      product.variantMap.set(variantName, { name: variantName, weightGrams, price: 0, isAvailable: false, grindOptions: typeSlug === "coffee" ? ["beans"] : [] })
    }
    const variant = product.variantMap.get(variantName)!
    if (isGround) {
      variant.skuGround = barcode
      variant.hasGround = true
      if (variant.price === 0 && item.price != null) variant.price = item.price
    } else {
      variant.sku = barcode
      if (item.price != null) variant.price = item.price
    }
    variant.isAvailable = variant.price > 0
    if (typeSlug === "coffee") variant.grindOptions = variant.hasGround ? ["beans", "ground"] : ["beans"]
  }

  return [...products.values()].map(({ variantMap, ...product }) => ({
    ...product,
    variants: [...variantMap.values()].sort((a, b) => (b.weightGrams || 0) - (a.weightGrams || 0)).map(({ hasGround: _hasGround, ...variant }) => variant),
  }))
}

export function mergeCatalogVariants(existing: ExistingVariant[], incoming: CatalogVariant[]): MergeVariantsResult {
  const variants = [...existing]
  const conflicts: string[] = []
  let changed = false
  let added = 0
  for (const next of incoming) {
    const incomingBarcodes = [next.sku, next.skuGround].map(normalizeBarcode).filter(Boolean)
    const barcodeMatches = variants.map((variant, index) => ({ variant, index })).filter(({ variant }) =>
      [variant.sku, variant.skuGround].map(normalizeBarcode).some((barcode) => barcode && incomingBarcodes.includes(barcode)))
    if (barcodeMatches.length > 1) {
      const sameWeight = ({ variant }: { variant: ExistingVariant }) => (variant.weightGrams ?? null) === (next.weightGrams ?? null)
      const beanMatch = barcodeMatches.find(({ variant }) => sameWeight({ variant }) && next.sku && normalizeBarcode(variant.sku) === next.sku)
      const groundMatch = barcodeMatches.find(({ variant }) => sameWeight({ variant }) && next.skuGround && normalizeBarcode(variant.sku) === next.skuGround)
      const isLegacyPair = beanMatch && groundMatch && beanMatch.index !== groundMatch.index
        && barcodeMatches.every(({ index }) => index === beanMatch.index || index === groundMatch.index)
      if (!isLegacyPair) {
        conflicts.push(`${next.name}: штрихкод связан с несколькими фасовками`)
        continue
      }
      for (const match of [beanMatch, groundMatch]) {
        const previous = variants[match.index]
        if (next.skuGround && !normalizeBarcode(previous.skuGround)) {
          variants[match.index] = { ...previous, skuGround: next.skuGround }
          changed = true
        }
      }
      continue
    }
    let targetIndex = barcodeMatches[0]?.index ?? -1
    if (targetIndex < 0) {
      const weightMatches = variants.map((variant, index) => ({ variant, index })).filter(({ variant }) => (variant.weightGrams ?? null) === (next.weightGrams ?? null))
      if (weightMatches.length > 1) {
        conflicts.push(`${next.name}: несколько существующих фасовок с тем же весом`)
        continue
      }
      targetIndex = weightMatches[0]?.index ?? -1
    }
    if (targetIndex < 0) {
      variants.push({ ...next })
      changed = true
      added++
      continue
    }
    const previous = variants[targetIndex]
    const merged: ExistingVariant = { ...previous }
    if (next.sku && !normalizeBarcode(previous.sku)) { merged.sku = next.sku; changed = true }
    if (next.skuGround && !normalizeBarcode(previous.skuGround)) { merged.skuGround = next.skuGround; changed = true }
    variants[targetIndex] = merged
  }
  return { variants: changed ? variants : existing, changed, added, conflicts }
}
