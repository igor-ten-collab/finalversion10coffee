import "next/dist/server/node-environment-baseline"
import assert from "node:assert/strict"
import test from "node:test"
import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server"
import { resolveRobots } from "next/dist/build/webpack/loaders/metadata/resolve-route-data"
import { imageConfigDefault } from "next/dist/shared/lib/image-config"
import imageLoader from "next/dist/shared/lib/image-loader"
import robots from "../app/robots"
import nextConfig from "../next.config"

const text = resolveRobots(robots())
const prefixes = Array.from(text.matchAll(/^Disallow: (.+)$/gm), (match) => match[1])
const blocked = (path: string) => prefixes.some((prefix) => path.startsWith(prefix))
const optimized = (src: string) => imageLoader({ config: imageConfigDefault, src, width: 1200, quality: 75 })

async function robotsTag(path: string) {
  const response = await unstable_getResponseFromNextConfig({ url: "https://10coffee.ru" + path, nextConfig })
  return response.headers.get("X-Robots-Tag")
}

const images = [
  "/Ассортимент/1.webp",
  "/Ассортимент/6 (1).webp",
  "/Этапы производства/1.png",
  "/media/18.1 Кол Оз.jpg",
  "/landing/production/production-1.png",
  "/team/IMG_20260507_221614_883.png",
  "/icons/max.svg",
  "/brands/cdek.svg",
  "/uploads/avatars/example.jpg",
]

test("robots.txt закрывает папки с изображениями, включая пути с кириллицей и пробелами", () => {
  assert.match(text, /^User-Agent: \*$/m)
  for (const prefix of prefixes) assert.match(prefix, /^[!-~]+$/)
  for (const src of images) {
    const url = new URL(src, "https://10coffee.ru")
    assert.ok(blocked(url.pathname), src)
  }
})

test("правила для копий Next.js учитывают обычные и уже закодированные пути", () => {
  for (const src of images) {
    assert.ok(blocked(optimized(src)), src)
    assert.ok(blocked(optimized(encodeURI(src))), encodeURI(src))
  }
})

test("логотип и фавикон открыты для индексации по прямым адресам и через Next.js", async () => {
  for (const file of ["/logo.svg", "/favicon.svg"]) {
    for (const path of [file, file + "?v=2", optimized(file)]) {
      assert.equal(blocked(path), false, path)
      assert.equal(await robotsTag(path), null, path)
    }
  }
})

test("роботы могут прочитать noindex у остальных изображений, видео и PDF в корне", async () => {
  for (const path of [
    "/404-beans.webp", "/hero-burner-v2.jpg?v=2", "/10coffee-hero.mp4", "/logo_text.svg", "/ozon-icon-logo.svg",
    "/" + encodeURIComponent("10coffee - ТЗ#5.pdf"), "/" + encodeURIComponent("Политика конфиденциальности.pdf"),
    optimized("/hero-burner-v2.webp"), optimized("/logo_text.svg"),
  ]) {
    assert.equal(blocked(path), false, path)
    assert.equal(await robotsTag(path), "noindex", path)
  }
})

test("правило для корневых файлов не добавляет noindex страницам, картам сайта и фотографиям товаров", async () => {
  for (const path of [
    "/", "/kofe", "/shop/brasil", "/sitemap.xml", "/shop/sitemap.xml", "/robots.txt",
    "/api/media/file/coffee.jpg", optimized("/api/media/file/coffee.jpg"), "/blog/post.pdf",
  ]) {
    assert.equal(await robotsTag(path), null, path)
  }
})

test("каталог, фиды и карты сайта доступны для обхода, служебные разделы закрыты", () => {
  for (const path of [
    "/", "/kofe", "/shop/brasil", "/blog/post", "/news/article", "/feeds/google.xml",
    optimized("/api/media/file/coffee.jpg"), "/_next/static/main.js",
    "/sitemap.xml", "/shop/sitemap.xml",
  ]) {
    assert.equal(blocked(path), false, path)
  }
  for (const path of ["/admin/", "/api/media/file/coffee.jpg", "/dashboard/"]) {
    assert.ok(blocked(path), path)
  }
})
