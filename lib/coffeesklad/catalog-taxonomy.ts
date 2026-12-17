import { slugifyCategory, type CoffeeskladCatalogItem } from "./catalog-model"

export interface CoffeeskladCatalogGroup {
  id: number
  name: string
  parent_id: number | null
  path: string
  show_on_site?: number | boolean
}

export interface CatalogTaxonomy {
  typeGroupId: number
  typeName: string
  typeSlug: string
  detailsSchema: "coffee" | "tea" | "generic"
  categoryGroupId: number
  categoryName: string
  categorySlug: string
}

export interface CatalogTaxonomyResolution {
  byItemId: Map<number, CatalogTaxonomy>
  conflicts: string[]
  warnings: string[]
}

function schemaFor(typeName: string): "coffee" | "tea" | "generic" {
  const normalized = typeName.trim().toLowerCase().replace(/ё/g, "е")
  if (normalized === "кофе") return "coffee"
  if (normalized === "чай") return "tea"
  return "generic"
}

export function resolveCatalogTaxonomy(
  items: CoffeeskladCatalogItem[],
  groups: CoffeeskladCatalogGroup[],
): CatalogTaxonomyResolution {
  const byId = new Map(groups.map((group) => [Number(group.id), group]))
  const byItemId = new Map<number, CatalogTaxonomy>()
  const conflicts: string[] = []
  const warnings: string[] = []
  if (byId.size !== groups.length) conflicts.push("Дубли ID групп КофеСклада")

  for (const item of items) {
    if (item.group_id == null) {
      warnings.push(`${item.name}: не задана группа; существующие тип и категория сохранены`)
      continue
    }
    const chain: CoffeeskladCatalogGroup[] = []
    const seen = new Set<number>()
    let current: number | null = Number(item.group_id)
    let error = ""
    while (current != null) {
      if (seen.has(current)) {
        error = `цикл группы ID ${current}`
        break
      }
      seen.add(current)
      const group = byId.get(current)
      if (!group) {
        error = `родительская группа ID ${current} не найдена`
        break
      }
      chain.push(group)
      current = group.parent_id == null ? null : Number(group.parent_id)
    }
    if (error) {
      conflicts.push(`${item.name}: ${error}`)
      continue
    }
    chain.reverse()
    if (chain.length < 2) {
      warnings.push(`${item.name}: нет группы второго уровня; существующие тип и категория сохранены`)
      continue
    }
    const root = chain[0]
    const second = chain[1]
    byItemId.set(item.id, {
      typeGroupId: root.id,
      typeName: root.name,
      typeSlug: slugifyCategory(root.name),
      detailsSchema: schemaFor(root.name),
      categoryGroupId: second.id,
      categoryName: second.name,
      categorySlug: slugifyCategory(second.name),
    })
  }
  return { byItemId, conflicts, warnings }
}
