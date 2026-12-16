import type { Payload } from "payload"
import { buildCatalogProducts, mergeCatalogVariants, slugifyCategory, type CoffeeskladCatalogItem, type ExistingVariant } from "./catalog-model"

interface ProductDoc {
  id: string | number
  name: string
  slug: string
  variants?: ExistingVariant[]
}

export interface CatalogImportResult {
  createdProducts: number
  updatedProducts: number
  addedVariants: number
  conflicts: string[]
}

export async function importCoffeeskladCatalog(payload: Payload, items: CoffeeskladCatalogItem[]): Promise<CatalogImportResult> {
  const incoming = buildCatalogProducts(items)
  const [typeResult, categoryResult, productResult] = await Promise.all([
    payload.find({ collection: "product-types", limit: 100, depth: 0, overrideAccess: true }),
    payload.find({ collection: "categories", limit: 500, depth: 0, overrideAccess: true }),
    payload.find({ collection: "products", limit: 1000, depth: 0, overrideAccess: true }),
  ])
  const types = new Map(typeResult.docs.map((doc) => [doc.slug, doc]))
  const categories = new Map(categoryResult.docs.map((doc) => [doc.slug, doc]))
  const products = productResult.docs as unknown as ProductDoc[]
  const bySlug = new Map(products.map((product) => [product.slug, product]))
  const byBarcode = new Map<string, ProductDoc[]>()
  for (const product of products) {
    for (const variant of product.variants || []) {
      for (const barcode of [variant.sku, variant.skuGround].map((value) => String(value || "").trim()).filter(Boolean)) {
        byBarcode.set(barcode, [...(byBarcode.get(barcode) || []), product])
      }
    }
  }

  const result: CatalogImportResult = { createdProducts: 0, updatedProducts: 0, addedVariants: 0, conflicts: [] }
  const actions: Array<() => Promise<void>> = []
  for (const next of incoming) {
    const barcodes = next.variants.flatMap((variant) => [variant.sku, variant.skuGround]).filter((value): value is string => Boolean(value))
    const matchedProducts = [...new Set(barcodes.flatMap((barcode) => byBarcode.get(barcode) || []))]
    if (matchedProducts.length > 1) {
      result.conflicts.push(`${next.name}: штрихкоды связаны с несколькими товарами`)
      continue
    }
    const existing = matchedProducts[0] || bySlug.get(next.slug)
    if (existing) {
      const merged = mergeCatalogVariants(existing.variants || [], next.variants)
      result.conflicts.push(...merged.conflicts.map((conflict) => `${next.name}: ${conflict}`))
      if (merged.conflicts.length || !merged.changed) continue
      actions.push(async () => {
        await payload.update({ collection: "products", id: existing.id, data: { variants: merged.variants }, overrideAccess: true })
        existing.variants = merged.variants
        result.updatedProducts++
        result.addedVariants += merged.added
      })
      continue
    }

    actions.push(async () => {
      let type = types.get(next.typeSlug)
      if (!type) {
        type = await payload.create({ collection: "product-types", data: { name: next.typeName, slug: next.typeSlug, detailsSchema: next.detailsSchema, isVisible: true }, overrideAccess: true })
        types.set(next.typeSlug, type)
      }
      const categorySlug = slugifyCategory(next.categoryName)
      let category = categories.get(categorySlug)
      if (!category) {
        category = await payload.create({ collection: "categories", data: { name: next.categoryName, slug: categorySlug, productTypeRef: type.id, isVisible: true }, overrideAccess: true })
        categories.set(categorySlug, category)
      }
      const created = await payload.create({
        collection: "products",
        data: {
          name: next.name, slug: next.slug, productTypeRef: type.id, category: category.id,
          detailsSchema: next.detailsSchema, variants: next.variants, isVisible: false, sortOrder: 0,
        },
        overrideAccess: true,
      }) as unknown as ProductDoc
      bySlug.set(created.slug, created)
      for (const variant of created.variants || []) {
        for (const barcode of [variant.sku, variant.skuGround].filter((value): value is string => Boolean(value))) byBarcode.set(barcode, [created])
      }
      result.createdProducts++
      result.addedVariants += next.variants.length
    })
  }
  if (result.conflicts.length) return result
  for (const action of actions) await action()
  return result
}
