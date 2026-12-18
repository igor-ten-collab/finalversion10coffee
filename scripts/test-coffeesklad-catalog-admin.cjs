/* eslint-disable @typescript-eslint/no-require-imports -- Node test runner */
const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")

const root = path.resolve(__dirname, "..")
const products = fs.readFileSync(path.join(root, "payload/collections/Products.ts"), "utf8")
const componentPath = path.join(root, "payload/components/CoffeeskladCatalogSyncButton.tsx")
const component = fs.existsSync(componentPath)
  ? fs.readFileSync(componentPath, "utf8")
  : ""
const importMap = fs.readFileSync(path.join(root, "app/(payload)/admin/importMap.js"), "utf8")
const route = fs.readFileSync(path.join(root, "app/api/coffeesklad/status-sync/route.ts"), "utf8")

test("product list uses Coffeesklad catalog panel and existing authorized route", () => {
  assert.match(products, /beforeList: \["\/payload\/components\/CoffeeskladCatalogSyncButton"\]/)
  assert.doesNotMatch(products, /importMoyskladCatalog|moysklad\/import/)
  assert.match(component, /КофеСклад: каталог/)
  assert.match(component, /каждые 15 минут/)
  assert.match(component, /Новые товары создаются скрытыми/)
  assert.match(component, /\/api\/coffeesklad\/status-sync/)
  assert.match(component, /method: "GET"/)
  assert.match(component, /credentials: "include"/)
  assert.match(component, /Синхронизация уже выполняется/)
  assert.match(component, /createdProducts/)
  assert.match(component, /updatedProducts/)
  assert.match(component, /addedVariants/)
  assert.match(component, /pricesUpdated/)
  assert.match(component, /availabilityUpdated/)
  assert.match(component, /errors\?\.map/)
  assert.doesNotMatch(component, /МойСклад|moysklad/i)
  assert.match(importMap, /payload\/components\/CoffeeskladCatalogSyncButton/)
  assert.doesNotMatch(importMap, /MoyskladCatalogSyncButton/)
  assert.equal(fs.existsSync(path.join(root, "payload/components/MoyskladCatalogSyncButton.tsx")), false)
  assert.match(route, /user\.collection === "admins"/)
  assert.match(route, /Bearer \$\{secret\}/)
})

test("taxonomy collections have stable Coffeesklad links and an explicit migration", () => {
  for (const collection of ["ProductTypes", "Categories"]) {
    const source = fs.readFileSync(path.join(root, `payload/collections/${collection}.ts`), "utf8")
    assert.match(source, /name: "coffeeskladGroupId"/)
    assert.match(source, /type: "number"/)
    assert.match(source, /unique: true/)
    assert.match(source, /readOnly: true/)
  }
  const migration = fs.readFileSync(path.join(root, "migrations/20261217_120000_coffeesklad_taxonomy.ts"), "utf8")
  assert.match(migration, /product_types[\s\S]*coffeesklad_group_id/)
  assert.match(migration, /categories[\s\S]*coffeesklad_group_id/)
  assert.match(migration, /UNIQUE/i)
})

test("catalog dry-run CLI is read-only and never overwrites reports", () => {
  const script = fs.readFileSync(path.join(root, "scripts/coffeesklad-catalog-dry-run.ts"), "utf8")
  assert.match(script, /PAYLOAD_DB_PUSH = "false"/)
  assert.match(script, /\/api\/public\/catalog-sync/)
  assert.match(script, /dryRun: true/)
  assert.match(script, /flag: "wx"/)
  const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"))
  assert.match(packageJson.scripts["coffeesklad:catalog:dry-run"], /coffeesklad-catalog-dry-run\.ts/)
})

test("catalog panel shows taxonomy counters and non-blocking warnings", () => {
  for (const field of ["createdTypes", "updatedTypes", "createdCategories", "updatedCategories", "movedProducts", "warnings"]) {
    assert.match(component, new RegExp(field))
  }
  assert.match(component, /Предупреждения/)
  assert.match(component, /warnings\?\.map/)
})

test("payload migration CLI prepares the runtime before spawning Payload", () => {
  const script = fs.readFileSync(path.join(root, "scripts/payload-migrate.mjs"), "utf8")
  assert.match(script, /import \{ preparePayloadRuntime \} from "\.\/payload-runtime\.ts"/)
  const prepareAt = script.indexOf("preparePayloadRuntime()")
  const spawnAt = script.indexOf("spawnSync(")
  assert.ok(prepareAt >= 0, "migration CLI must prepare the Payload runtime")
  assert.ok(spawnAt > prepareAt, "runtime preparation must happen before Payload starts")
})

test("payload migration CLI uses Node native TypeScript without tsx", () => {
  const script = fs.readFileSync(path.join(root, "scripts/payload-migrate.mjs"), "utf8")
  const config = fs.readFileSync(path.join(root, "payload.migrations.config.ts"), "utf8")

  assert.match(script, /spawnSync\(process\.execPath,/)
  assert.doesNotMatch(script, /["']--import["']\s*,\s*["']tsx["']/)
  assert.match(script, /["']--disable-transpile["']/)
  assert.match(script, /PAYLOAD_CONFIG_PATH:\s*migrationConfig/)
  assert.match(script, /process\.exitCode = result\.status \?\? 1/)
  assert.match(config, /typescript:\s*\{\s*autoGenerate:\s*false,?\s*\}/)
})
