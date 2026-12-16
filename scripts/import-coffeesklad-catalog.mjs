import { runCoffeeskladStatusProcess } from './coffeesklad-status-process.mjs'

// Сохраняется прежняя команда: node scripts/import-coffeesklad-catalog.mjs
// Worker сам загружает tsx/Payload и печатает JSON-результат.
const result = await runCoffeeskladStatusProcess()
process.exit(result.ok ? 0 : 1)
