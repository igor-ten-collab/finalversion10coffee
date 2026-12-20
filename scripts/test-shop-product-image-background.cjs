/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../components/shop/shop-catalog.tsx"), "utf8");

test("product image background is white except for drip coffee", () => {
  assert.ok(source.includes('const isDrip = getCoffeeGroup(product) === "drip"'));
  assert.ok(source.includes('isDrip ? "bg-[#faead5]" : "bg-white"'));
  assert.ok(!source.includes("block aspect-[4/3] overflow-hidden bg-[#faead5] xl:aspect"));
});
