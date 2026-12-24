export const SHOP_HOST = "shop.10coffee.ru"

export function getRequestHostname(headers: Pick<Headers, "get">) {
  const forwardedHost = headers.get("x-forwarded-host")?.split(",")[0]
  return (forwardedHost || headers.get("host") || "")
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, "")
}

export function isShopDomain(headers: Pick<Headers, "get">) {
  return getRequestHostname(headers) === SHOP_HOST || headers.get("x-10coffee-shop-home") === "1"
}
