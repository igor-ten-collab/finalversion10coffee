import path from "node:path"
import { writeFile } from "node:fs/promises"
import { preparePayloadRuntime } from "./payload-runtime"
import type { CoffeeskladCatalogItem } from "../lib/coffeesklad/catalog-model"
import type { CoffeeskladCatalogGroup } from "../lib/coffeesklad/catalog-taxonomy"

async function main() {
  const outputArg = process.argv[2]
  if (!outputArg || path.extname(outputArg).toLowerCase() !== ".json") {
    throw new Error("Usage: node --import tsx scripts/coffeesklad-catalog-dry-run.ts OUTPUT.json")
  }
  const output = path.resolve(outputArg)
  process.env.PAYLOAD_DB_PUSH = "false"
  preparePayloadRuntime()
  const [{ getPayload }, configModule, { getCoffeeskladConfig, isCoffeeskladReady }, { importCoffeeskladCatalog }] = await Promise.all([
    import("payload"),
    import("../payload.config"),
    import("../lib/coffeesklad/config"),
    import("../lib/coffeesklad/catalog-import"),
  ])
  const config = getCoffeeskladConfig()
  if (!isCoffeeskladReady(config)) throw new Error("COFFESKLAD не настроен")
  const response = await fetch(`${config.baseUrl}/api/public/catalog-sync`, {
    headers: { "x-api-key": config.apiKey },
    signal: AbortSignal.timeout(20000),
  })
  if (!response.ok) throw new Error(`catalog-sync: HTTP ${response.status}`)
  const { groups, items } = await response.json() as {
    groups: CoffeeskladCatalogGroup[]
    items: CoffeeskladCatalogItem[]
  }
  const payload = await getPayload({ config: configModule.default })
  const result = await importCoffeeskladCatalog(payload, items, groups, { dryRun: true })
  await writeFile(output, JSON.stringify({ generatedAt: new Date().toISOString(), mode: "read-only", result }, null, 2) + "\n", { flag: "wx" })
  console.log(JSON.stringify({ output, ...result }, null, 2))
  process.exitCode = result.conflicts.length ? 1 : 0
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
