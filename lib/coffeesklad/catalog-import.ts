import type { Payload } from "payload"
import {
  buildCatalogProducts,
  mergeCatalogVariants,
  slugifyCategory,
  type CatalogProduct,
  type CoffeeskladCatalogItem,
  type ExistingVariant,
} from "./catalog-model"
import { resolveCatalogTaxonomy, type CoffeeskladCatalogGroup } from "./catalog-taxonomy"

type DetailsSchema = "coffee" | "tea" | "generic"
type DocumentId = string | number

interface TaxonomyDoc {
  id: DocumentId
  name: string
  slug: string
  detailsSchema?: DetailsSchema
  coffeeskladGroupId?: number | null
  productTypeRef?: DocumentId | { id: DocumentId } | null
}

interface ProductDoc {
  id: DocumentId
  name: string
  slug: string
  productTypeRef?: DocumentId | { id: DocumentId } | null
  category?: DocumentId | { id: DocumentId } | null
  variants?: ExistingVariant[]
}

interface PlannedType {
  groupId: number
  existingId?: DocumentId
  existing?: TaxonomyDoc
  name: string
  slug: string
  typeSlug: string
  detailsSchema: DetailsSchema
  action: "none" | "create" | "update"
}

interface PlannedCategory {
  groupId: number
  typeGroupId: number
  existingId?: DocumentId
  existing?: TaxonomyDoc
  name: string
  slug: string
  action: "none" | "create" | "update"
}

interface PlannedProduct {
  incoming: CatalogProduct
  existing?: ProductDoc
  variants: ExistingVariant[]
  variantsChanged: boolean
  added: number
  moved: boolean
}

export interface CatalogImportOptions {
  dryRun?: boolean
}

export interface CatalogImportResult {
  createdProducts: number
  updatedProducts: number
  addedVariants: number
  createdTypes: number
  updatedTypes: number
  createdCategories: number
  updatedCategories: number
  movedProducts: number
  conflicts: string[]
  warnings: string[]
  plannedActions: string[]
  dryRun: boolean
}

function relationId(value: DocumentId | { id: DocumentId } | null | undefined): DocumentId | undefined {
  return typeof value === "object" && value !== null ? value.id : value ?? undefined
}

function sameId(left: unknown, right: unknown): boolean {
  return left != null && right != null && String(left) === String(right)
}

function normalizeName(value: string): string {
  return value.trim().toLowerCase().replace(/ё/g, "е")
}

function linkedGroupId(doc: TaxonomyDoc): number | undefined {
  return doc.coffeeskladGroupId == null ? undefined : Number(doc.coffeeskladGroupId)
}

function typeUpdateData(existing: TaxonomyDoc, planned: Pick<PlannedType, "groupId" | "name">) {
  const data: Record<string, unknown> = {}
  if (Number(existing.coffeeskladGroupId) !== planned.groupId) data.coffeeskladGroupId = planned.groupId
  if (existing.name !== planned.name) data.name = planned.name
  return data
}

function categoryUpdateData(
  existing: TaxonomyDoc,
  planned: PlannedCategory,
  typeIdByGroup: ReadonlyMap<number, DocumentId>,
) {
  const data = typeUpdateData(existing, planned)
  const currentType = relationId(existing.productTypeRef)
  const nextType = typeIdByGroup.get(planned.typeGroupId)
  if (nextType == null) throw new Error(`Тип группы ${planned.typeGroupId} не разрешён`)
  if (!sameId(currentType, nextType)) data.productTypeRef = nextType
  return data
}

function emptyResult(dryRun: boolean): CatalogImportResult {
  return {
    createdProducts: 0,
    updatedProducts: 0,
    addedVariants: 0,
    createdTypes: 0,
    updatedTypes: 0,
    createdCategories: 0,
    updatedCategories: 0,
    movedProducts: 0,
    conflicts: [],
    warnings: [],
    plannedActions: [],
    dryRun,
  }
}

export async function importCoffeeskladCatalog(
  payload: Payload,
  items: CoffeeskladCatalogItem[],
  groups: CoffeeskladCatalogGroup[],
  options: CatalogImportOptions = {},
): Promise<CatalogImportResult> {
  const result = emptyResult(options.dryRun === true)
  // catalog-sync включает скрытые позиции для уже существующих связей и цен.
  // Они не должны создавать новые товары, фасовки или элементы таксономии.
  const importItems = items.filter((item) => item.own_site_visible !== false)
  const resolved = resolveCatalogTaxonomy(importItems, groups)
  result.conflicts.push(...resolved.conflicts)
  result.warnings.push(...resolved.warnings)

  let incoming: CatalogProduct[] = []
  try {
    incoming = buildCatalogProducts(importItems, resolved.byItemId)
  } catch (error) {
    result.conflicts.push(error instanceof Error ? error.message : String(error))
  }

  const [typeResult, categoryResult, productResult] = await Promise.all([
    payload.find({ collection: "product-types", limit: 100, depth: 0, overrideAccess: true }),
    payload.find({ collection: "categories", limit: 500, depth: 0, overrideAccess: true }),
    payload.find({ collection: "products", limit: 1000, depth: 0, overrideAccess: true }),
  ])
  const types = typeResult.docs as unknown as TaxonomyDoc[]
  const categories = categoryResult.docs as unknown as TaxonomyDoc[]
  const products = productResult.docs as unknown as ProductDoc[]

  const typeInputs = new Map<number, CatalogProduct>()
  const categoryInputs = new Map<number, CatalogProduct>()
  for (const next of incoming) {
    if (!typeInputs.has(next.typeGroupId)) typeInputs.set(next.typeGroupId, next)
    if (!categoryInputs.has(next.categoryGroupId)) categoryInputs.set(next.categoryGroupId, next)
  }

  for (const groupId of typeInputs.keys()) {
    if (categoryInputs.has(groupId)) result.conflicts.push(`Группа ${groupId}: конфликт роли типа и категории`)
  }
  for (const doc of types) {
    const groupId = linkedGroupId(doc)
    if (groupId != null && categoryInputs.has(groupId)) {
      result.conflicts.push(`Тип ${doc.id}: группа ${groupId} изменила роль на категорию`)
    }
  }
  for (const doc of categories) {
    const groupId = linkedGroupId(doc)
    if (groupId != null && typeInputs.has(groupId)) {
      result.conflicts.push(`Категория ${doc.id}: группа ${groupId} изменила роль на тип`)
    }
  }

  const typePlans = new Map<number, PlannedType>()
  const claimedTypes = new Map<string, number>()
  const reservedTypeSlugs = new Set(types.map((doc) => doc.slug))
  for (const [groupId, next] of typeInputs) {
    const linked = types.filter((doc) => linkedGroupId(doc) === groupId)
    if (linked.length > 1) {
      result.conflicts.push(`Тип группы ${groupId}: несколько записей имеют ту же ID-связь`)
      continue
    }
    let existing = linked[0]
    if (!existing) {
      const candidates = types.filter((doc) => linkedGroupId(doc) == null && (
        normalizeName(doc.name) === normalizeName(next.typeName) || doc.slug === next.typeSlug
      ))
      if (candidates.length > 1) {
        result.conflicts.push(`Тип «${next.typeName}»: неоднозначное совпадение имени или slug`)
        continue
      }
      existing = candidates[0]
    }
    if (existing) {
      const previousGroup = claimedTypes.get(String(existing.id))
      if (previousGroup != null && previousGroup !== groupId) {
        result.conflicts.push(`Тип ${existing.id}: одна запись претендует на группы ${previousGroup} и ${groupId}`)
        continue
      }
      claimedTypes.set(String(existing.id), groupId)
    } else if (reservedTypeSlugs.has(next.typeSlug)) {
      result.conflicts.push(`Тип «${next.typeName}»: slug ${next.typeSlug} занят другой записью`)
      continue
    }

    const updateData = existing ? typeUpdateData(existing, { groupId, name: next.typeName }) : {}
    const action = !existing ? "create" : Object.keys(updateData).length ? "update" : "none"
    const planned: PlannedType = {
      groupId,
      existingId: existing?.id,
      existing,
      name: next.typeName,
      slug: existing?.slug || next.typeSlug,
      typeSlug: next.typeSlug,
      detailsSchema: next.detailsSchema,
      action,
    }
    typePlans.set(groupId, planned)
    if (action === "create") reservedTypeSlugs.add(planned.slug)
    if (action !== "none") {
      result.plannedActions.push(`product-types ${action}: группа ${groupId}, запись ${existing?.id ?? "новая"}, slug ${planned.slug}`)
    }
  }

  const categoryPlans = new Map<number, PlannedCategory>()
  const claimedCategories = new Map<string, number>()
  const reservedCategorySlugs = new Set(categories.map((doc) => doc.slug))
  for (const [groupId, next] of categoryInputs) {
    const typePlan = typePlans.get(next.typeGroupId)
    if (!typePlan) continue
    const linked = categories.filter((doc) => linkedGroupId(doc) === groupId)
    if (linked.length > 1) {
      result.conflicts.push(`Категория группы ${groupId}: несколько записей имеют ту же ID-связь`)
      continue
    }
    let existing = linked[0]
    if (!existing && typePlan.existingId != null) {
      const candidates = categories.filter((doc) => linkedGroupId(doc) == null
        && sameId(relationId(doc.productTypeRef), typePlan.existingId)
        && normalizeName(doc.name) === normalizeName(next.categoryName))
      if (candidates.length > 1) {
        result.conflicts.push(`Категория «${next.categoryName}»: неоднозначное совпадение внутри типа ${typePlan.name}`)
        continue
      }
      existing = candidates[0]
    }
    if (existing) {
      const previousGroup = claimedCategories.get(String(existing.id))
      if (previousGroup != null && previousGroup !== groupId) {
        result.conflicts.push(`Категория ${existing.id}: одна запись претендует на группы ${previousGroup} и ${groupId}`)
        continue
      }
      claimedCategories.set(String(existing.id), groupId)
    }

    let slug = existing?.slug || slugifyCategory(next.categoryName)
    if (!existing && reservedCategorySlugs.has(slug)) {
      slug = `${slug}-${typePlan.typeSlug}`
      if (reservedCategorySlugs.has(slug)) {
        result.conflicts.push(`Категория «${next.categoryName}»: неразрешимый конфликт slug ${slug}`)
        continue
      }
    }

    const updateData = existing ? typeUpdateData(existing, { groupId, name: next.categoryName }) : {}
    const typeChanged = existing != null && (typePlan.existingId == null
      || !sameId(relationId(existing.productTypeRef), typePlan.existingId))
    const action = !existing ? "create" : Object.keys(updateData).length || typeChanged ? "update" : "none"
    const planned: PlannedCategory = {
      groupId,
      typeGroupId: next.typeGroupId,
      existingId: existing?.id,
      existing,
      name: next.categoryName,
      slug,
      action,
    }
    categoryPlans.set(groupId, planned)
    if (action === "create") reservedCategorySlugs.add(slug)
    if (action !== "none") {
      result.plannedActions.push(`categories ${action}: группа ${groupId}, запись ${existing?.id ?? "новая"}, тип ${next.typeGroupId}, slug ${slug}`)
    }
  }

  const bySlug = new Map(products.map((product) => [product.slug, product]))
  const byBarcode = new Map<string, ProductDoc[]>()
  for (const product of products) {
    for (const variant of product.variants || []) {
      for (const barcode of [variant.sku, variant.skuGround].map((value) => String(value || "").trim()).filter(Boolean)) {
        byBarcode.set(barcode, [...(byBarcode.get(barcode) || []), product])
      }
    }
  }

  const productPlans: PlannedProduct[] = []
  for (const next of incoming) {
    const typePlan = typePlans.get(next.typeGroupId)
    const categoryPlan = categoryPlans.get(next.categoryGroupId)
    if (!typePlan || !categoryPlan) continue
    const barcodes = next.variants.flatMap((variant) => [variant.sku, variant.skuGround])
      .map((value) => String(value || "").trim()).filter(Boolean)
    const matchedProducts = [...new Set(barcodes.flatMap((barcode) => byBarcode.get(barcode) || []))]
    if (matchedProducts.length > 1) {
      result.conflicts.push(`${next.name}: штрихкоды связаны с несколькими товарами`)
      continue
    }
    const existing = matchedProducts[0] || bySlug.get(next.slug)
    if (!existing) {
      productPlans.push({
        incoming: next,
        variants: next.variants as unknown as ExistingVariant[],
        variantsChanged: true,
        added: next.variants.length,
        moved: false,
      })
      result.plannedActions.push(`products create: ${next.name}, slug ${next.slug}, тип ${next.typeGroupId}, категория ${next.categoryGroupId}`)
      continue
    }

    const merged = mergeCatalogVariants(existing.variants || [], next.variants)
    result.conflicts.push(...merged.conflicts.map((conflict) => `${next.name}: ${conflict}`))
    if (merged.conflicts.length) continue
    const typeChanged = typePlan.existingId == null || !sameId(relationId(existing.productTypeRef), typePlan.existingId)
    const categoryChanged = categoryPlan.existingId == null || !sameId(relationId(existing.category), categoryPlan.existingId)
    const moved = typeChanged || categoryChanged
    if (!merged.changed && !moved) continue
    productPlans.push({
      incoming: next,
      existing,
      variants: merged.variants,
      variantsChanged: merged.changed,
      added: merged.added,
      moved,
    })
    result.plannedActions.push(`products update: ${next.name}, ID ${existing.id}, перемещение ${moved ? "да" : "нет"}, фасовки ${merged.changed ? "да" : "нет"}`)
  }

  result.createdTypes = [...typePlans.values()].filter((plan) => plan.action === "create").length
  result.updatedTypes = [...typePlans.values()].filter((plan) => plan.action === "update").length
  result.createdCategories = [...categoryPlans.values()].filter((plan) => plan.action === "create").length
  result.updatedCategories = [...categoryPlans.values()].filter((plan) => plan.action === "update").length
  result.createdProducts = productPlans.filter((plan) => !plan.existing).length
  result.updatedProducts = productPlans.filter((plan) => plan.existing).length
  result.movedProducts = productPlans.filter((plan) => plan.existing && plan.moved).length
  result.addedVariants = productPlans.reduce((total, plan) => total + plan.added, 0)

  if (result.dryRun || result.conflicts.length) return result

  const typeIdByGroup = new Map<number, DocumentId>()
  for (const plan of typePlans.values()) {
    if (plan.action === "create") {
      const created = await payload.create({
        collection: "product-types",
        data: {
          name: plan.name,
          slug: plan.slug,
          detailsSchema: plan.detailsSchema,
          coffeeskladGroupId: plan.groupId,
          isVisible: true,
        },
        overrideAccess: true,
      }) as unknown as TaxonomyDoc
      typeIdByGroup.set(plan.groupId, created.id)
    } else {
      if (plan.action === "update" && plan.existing) {
        await payload.update({
          collection: "product-types",
          id: plan.existing.id,
          data: typeUpdateData(plan.existing, plan),
          overrideAccess: true,
        })
      }
      if (plan.existingId != null) typeIdByGroup.set(plan.groupId, plan.existingId)
    }
  }

  const categoryIdByGroup = new Map<number, DocumentId>()
  for (const plan of categoryPlans.values()) {
    const typeId = typeIdByGroup.get(plan.typeGroupId)
    if (typeId == null) throw new Error(`Тип группы ${plan.typeGroupId} не разрешён`)
    if (plan.action === "create") {
      const created = await payload.create({
        collection: "categories",
        data: {
          name: plan.name,
          slug: plan.slug,
          productTypeRef: Number(typeId),
          coffeeskladGroupId: plan.groupId,
          isVisible: true,
        },
        overrideAccess: true,
      }) as unknown as TaxonomyDoc
      categoryIdByGroup.set(plan.groupId, created.id)
    } else {
      if (plan.action === "update" && plan.existing) {
        await payload.update({
          collection: "categories",
          id: plan.existing.id,
          data: categoryUpdateData(plan.existing, plan, typeIdByGroup),
          overrideAccess: true,
        })
      }
      if (plan.existingId != null) categoryIdByGroup.set(plan.groupId, plan.existingId)
    }
  }

  for (const plan of productPlans) {
    const typeId = typeIdByGroup.get(plan.incoming.typeGroupId)
    const categoryId = categoryIdByGroup.get(plan.incoming.categoryGroupId)
    if (typeId == null || categoryId == null) throw new Error(`Таксономия товара ${plan.incoming.name} не разрешена`)
    if (!plan.existing) {
      await payload.create({
        collection: "products",
        data: {
          name: plan.incoming.name,
          slug: plan.incoming.slug,
          productTypeRef: Number(typeId),
          category: Number(categoryId),
          detailsSchema: plan.incoming.detailsSchema,
          variants: plan.incoming.variants,
          isVisible: false,
          sortOrder: 0,
        },
        overrideAccess: true,
      })
      continue
    }

    const data: Record<string, unknown> = {}
    if (plan.variantsChanged) data.variants = plan.variants
    if (!sameId(relationId(plan.existing.productTypeRef), typeId)) data.productTypeRef = typeId
    if (!sameId(relationId(plan.existing.category), categoryId)) data.category = categoryId
    await payload.update({ collection: "products", id: plan.existing.id, data, overrideAccess: true })
  }

  return result
}
