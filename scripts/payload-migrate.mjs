import { spawnSync } from "node:child_process"
import path from "node:path"
import nextEnv from "@next/env"
import { preparePayloadRuntime } from "./payload-runtime.ts"

nextEnv.loadEnvConfig(process.cwd())
preparePayloadRuntime()

const payloadCLI = path.resolve("node_modules/payload/bin.js")
const migrationConfig = path.resolve("payload.migrations.config.ts")
const windowsUserInfoWorkaround = path.resolve("scripts/os-userinfo-workaround.cjs")
const command = process.argv[2] || "migrate"

// Node 22 loads the migration config and migration files with native type
// stripping. Payload must not register tsx: its undici initialization crashes
// with "Illegal constructor" before any database connection is attempted.
const result = spawnSync(process.execPath, [
  "--require",
  windowsUserInfoWorkaround,
  payloadCLI,
  command,
  "--disable-transpile",
], {
  stdio: "inherit",
  env: {
    ...process.env,
    PAYLOAD_CONFIG_PATH: migrationConfig,
  },
})

if (result.error) {
  console.error(result.error)
  process.exitCode = 1
} else {
  process.exitCode = result.status ?? 1
}
