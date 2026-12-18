/* eslint-disable @typescript-eslint/no-require-imports -- Node test runner */
const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")

const root = path.resolve(__dirname, "..")
const migrationName = "20261218_010000_payload_3_97_update"

test("Payload 3.97 migration adds only its three additive fields and is reversible", () => {
  const migrationPath = path.join(root, "migrations", `${migrationName}.ts`)
  assert.equal(fs.existsSync(migrationPath), true, "Payload 3.97 migration must exist")
  const migration = fs.readFileSync(migrationPath, "utf8")
  const up = migration.slice(migration.indexOf("export async function up"), migration.indexOf("export async function down"))
  const down = migration.slice(migration.indexOf("export async function down"))

  for (const [table, column, type] of [
    ["admins", "reset_password_requested_at", "timestamp(3) with time zone"],
    ["media", "_object_key", "varchar"],
    ["job_application_files", "_object_key", "varchar"],
  ]) {
    assert.ok(
      up.includes(`ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "${column}" ${type}`),
      `Missing additive column: ${table}.${column}`,
    )
    assert.ok(
      down.includes(`ALTER TABLE "${table}" DROP COLUMN IF EXISTS "${column}"`),
      `Missing rollback: ${table}.${column}`,
    )
  }

  assert.doesNotMatch(up, /CREATE TABLE|DROP TABLE|RENAME|contact_requests/i)
  const index = fs.readFileSync(path.join(root, "migrations/index.ts"), "utf8")
  assert.ok(index.includes(`import * as migration_${migrationName} from './${migrationName}.ts'`))
  assert.ok(index.includes(`name: '${migrationName}'`))
})
