import { type NextRequest, NextResponse } from "next/server"
import { getRequestHostname, SHOP_HOST } from "@/lib/request-hostname"
import { updateSession } from "@/lib/supabase/middleware"

function normalizeIp(value: string | null) {
  return value?.trim().replace(/^::ffff:/, "") || ""
}

function getClientIp(request: NextRequest) {
  const forwardedFor = request.headers.get("x-forwarded-for")?.split(",")[0] || null
  return normalizeIp(
    request.headers.get("cf-connecting-ip") ||
      request.headers.get("x-real-ip") ||
      forwardedFor
  )
}

function isShopPreviewAllowed(request: NextRequest) {
  // Closing the shop from search engines (robots/noindex) must not make it
  // unavailable to real visitors. Access restriction is therefore opt-in and
  // only enabled by an explicit operational flag.
  if (process.env.SHOP_RESTRICT_ACCESS !== "true") return true
  if (process.env.NODE_ENV !== "production") return true

  const allowedIps = (process.env.SHOP_ALLOWED_IPS || "")
    .split(",")
    .map(normalizeIp)
    .filter(Boolean)

  return allowedIps.includes(getClientIp(request))
}

const MAIN_SITE_CONTENT_PATHS = [
  "/news",
  "/blog",
  "/contacts",
  "/delivery",
  "/return",
  "/faq",
  "/oferta",
  "/loyalty",
  "/o-nas",
  "/kontakty",
  "/obuchenie",
  "/b2b-servis",
  "/vakansii",
]

function isMainSiteContentPath(pathname: string) {
  return MAIN_SITE_CONTENT_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`))
}

// Shop catalog pages have one canonical host: shop.10coffee.ru. The same app
// also answers on 10coffee.ru, so without this redirect every product and
// category exists twice for search engines.
const SHOP_CATALOG_PATHS = ["/shop", "/kofe", "/chay", "/aksessuary", "/khimiya", "/himiya"]

function isShopCatalogPath(pathname: string) {
  return SHOP_CATALOG_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`))
}

export async function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname
  const hostname = getRequestHostname(request.headers)
  const isShopHost = hostname === SHOP_HOST || hostname.startsWith("shop.localhost")
  const isShopPath = pathname === "/shop" || pathname.startsWith("/shop/") || pathname === "/main" || pathname.startsWith("/main/") || pathname === "/checkout" || pathname.startsWith("/order/")
  const isPaymentWebhook = pathname === "/api/shop/payments/yookassa/webhook"

  // Public editorial and reference pages have one canonical host. Keeping
  // this at the host-routing layer prevents duplicate shop.* URLs regardless
  // of which header, footer or external link the visitor used.
  if (hostname === SHOP_HOST && isMainSiteContentPath(pathname)) {
    const url = request.nextUrl.clone()
    url.protocol = "https:"
    url.hostname = "10coffee.ru"
    url.port = ""
    return NextResponse.redirect(url, 308)
  }

  // Mirror of the rule above: catalog URLs on the main domain are duplicates.
  if ((hostname === "10coffee.ru" || hostname === "www.10coffee.ru") && isShopCatalogPath(pathname)) {
    const url = request.nextUrl.clone()
    url.protocol = "https:"
    url.hostname = "shop.10coffee.ru"
    url.port = ""
    return NextResponse.redirect(url, 308)
  }

  if ((isShopHost || isShopPath) && !isPaymentWebhook && !isShopPreviewAllowed(request)) {
    return new NextResponse("Страница временно недоступна", {
      status: 404,
      headers: { "Cache-Control": "private, no-store" },
    })
  }

  if (isShopHost && pathname === "/") {
    const url = request.nextUrl.clone()
    url.pathname = "/shop"
    // An internal proxy hop can replace X-Forwarded-Host with its own address.
    // Keep the original storefront choice for the server-rendered counter.
    if (hostname === SHOP_HOST) {
      const requestHeaders = new Headers(request.headers)
      requestHeaders.set("x-10coffee-shop-home", "1")
      return NextResponse.rewrite(url, { request: { headers: requestHeaders } })
    }
    return NextResponse.rewrite(url)
  }

  // Skip Payload admin and API routes — Payload handles its own auth
  if (pathname.startsWith("/admin") || pathname.startsWith("/api")) {
    return NextResponse.next()
  }

  return await updateSession(request)
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
}
