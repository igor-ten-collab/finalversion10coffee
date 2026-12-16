/* eslint-disable @typescript-eslint/no-require-imports -- Node test runner */
const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")

const root = path.resolve(__dirname, "..")
const orders = fs.readFileSync(path.join(root, "payload/collections/Orders.ts"), "utf8")
const componentPath = path.join(root, "payload/components/CoffeeskladOrderSyncButton.tsx")
const component = fs.readFileSync(componentPath, "utf8")
const importMap = fs.readFileSync(path.join(root, "app/(payload)/admin/importMap.js"), "utf8")

test("order list uses Coffeesklad panel and endpoint", () => {
  assert.match(orders, /beforeList: \["\/payload\/components\/CoffeeskladOrderSyncButton"\]/)
  assert.match(orders, /path: "\/coffeesklad\/sync"/)
  assert.match(component, /КофеСклад: заказы/)
  assert.match(component, /\/api\/orders\/coffeesklad\/sync/)
  assert.doesNotMatch(component, /МойСклад|moysklad/i)
  assert.match(component, /Выгрузить выбранные/)
  assert.match(component, /Выгрузить невыгруженные/)
  assert.match(importMap, /payload\/components\/CoffeeskladOrderSyncButton/)
  assert.doesNotMatch(importMap, /MoyskladOrderRetryButton/)
})
