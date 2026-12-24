import { SHOP_HOST } from "./request-hostname"

export const SITE_COUNTER = 62318476
export const SHOP_COUNTER = 115535609

type Metrika = ((id: number, method: string, ...args: unknown[]) => void) & {
  a?: IArguments[]
  l?: number
}

type MetrikaWindow = Window & {
  ym?: Metrika
  dataLayer?: unknown[]
  lastShopMetrikaUrl?: string
}

function createQueue(): Metrika {
  const queue: Metrika = function () {
    // Yandex's async loader drains the original arguments objects from ym.a.
    queue.a ??= []
    // eslint-disable-next-line prefer-rest-params
    queue.a.push(arguments)
  }
  queue.l = Date.now()
  return queue
}

function loadTag() {
  const src = `https://mc.yandex.ru/metrika/tag.js?id=${SHOP_COUNTER}`
  if (Array.from(document.scripts).some((script) => script.src === src)) return
  const script = document.createElement("script")
  script.async = true
  script.src = src
  document.head.appendChild(script)
}

function pageUrl(href: string) {
  if (!href) return ""
  const url = new URL(href)
  // Keep campaign parameters, but exclude the payment return ID and auth state.
  for (const key of ["orderId", "auth", "token", "code", "email", "phone"]) {
    if (url.searchParams.has(key)) url.searchParams.delete(key)
  }
  url.hash = ""
  return url.href
}

export function trackShopPage() {
  if (window.location.hostname !== SHOP_HOST) return

  const browser = window as MetrikaWindow
  const url = pageUrl(window.location.href)
  const previous = browser.lastShopMetrikaUrl
  if (url === previous) return

  const referer = previous ?? pageUrl(document.referrer)
  const ym = (browser.ym ??= createQueue())
  if (!previous) {
    browser.dataLayer ??= []
    loadTag()
    ym(SHOP_COUNTER, "init", {
      ssr: true,
      webvisor: true,
      clickmap: true,
      ecommerce: "dataLayer",
      accurateTrackBounce: true,
      trackLinks: true,
      defer: true,
      referrer: referer,
      url,
    })
  }

  // The shop counter uses explicit hits, including the first page, for App Router navigation.
  ym(SHOP_COUNTER, "hit", url, { referer, title: document.title })
  browser.lastShopMetrikaUrl = url
}
