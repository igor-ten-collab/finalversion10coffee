/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../components/shop/shop-catalog.tsx"), "utf8");
const detailSource = fs.readFileSync(path.join(__dirname, "../components/shop/shop-product.tsx"), "utf8");
const dashboardCatalogSource = fs.readFileSync(path.join(__dirname, "../components/dashboard/catalog-bento.tsx"), "utf8");
const dashboardCardSource = fs.readFileSync(path.join(__dirname, "../components/dashboard/product-card.tsx"), "utf8");
const dashboardDetailSource = fs.readFileSync(path.join(__dirname, "../components/dashboard/product-detail.tsx"), "utf8");

test("product image background is white except for drip coffee", () => {
  assert.ok(source.includes('const isDrip = getCoffeeGroup(product) === "drip"'));
  assert.ok(source.includes('isDrip ? "bg-[#faead5]" : "bg-white"'));
  assert.ok(!source.includes("block aspect-[4/3] overflow-hidden bg-[#faead5] xl:aspect"));
});

test("product detail gallery background is white except for drip coffee", () => {
  assert.ok(detailSource.includes('import { getCoffeeGroup } from "@/lib/coffee-groups"'));
  assert.ok(detailSource.includes('const isDrip = getCoffeeGroup(product) === "drip"'));
  assert.equal(detailSource.match(/isDrip \? "bg-\[#faead5\]" : "bg-white"/g)?.length, 2);
  assert.ok(!detailSource.includes("rounded-[32px] bg-[#faead5] shadow"));
});

test("wholesale bento product image background is white except for drip coffee", () => {
  assert.ok(dashboardCatalogSource.includes('import { getCoffeeGroup } from "@/lib/coffee-groups"'));
  assert.ok(dashboardCatalogSource.includes('const isDrip = getCoffeeGroup(product) === "drip"'));
  assert.ok(dashboardCatalogSource.includes('isDrip ? "bg-[#faead5]" : "bg-white"'));
  assert.ok(!dashboardCatalogSource.includes("aspect-square bg-gradient-to-br bg-[#faead5]"));
});

test("wholesale product card image background is white except for drip coffee", () => {
  assert.ok(dashboardCardSource.includes('import { getCoffeeGroup } from "@/lib/coffee-groups"'));
  assert.ok(dashboardCardSource.includes('const isDrip = getCoffeeGroup(product) === "drip"'));
  assert.ok(dashboardCardSource.includes('isDrip ? "bg-[#faead5]" : "bg-white"'));
  assert.ok(!dashboardCardSource.includes("aspect-[4/3] bg-gradient-to-br bg-[#faead5]"));
});

test("wholesale product detail gallery background is white except for drip coffee", () => {
  assert.ok(dashboardDetailSource.includes('import { getCoffeeGroup } from "@/lib/coffee-groups"'));
  assert.ok(dashboardDetailSource.includes('const isDrip = getCoffeeGroup(product) === "drip"'));
  assert.equal(dashboardDetailSource.match(/isDrip \? "bg-\[#faead5\]" : "bg-white"/g)?.length, 2);
  assert.ok(!dashboardDetailSource.includes("rounded-[32px] bg-[#faead5] shadow"));
});
