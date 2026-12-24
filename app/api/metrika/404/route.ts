import { getRequestHostname, SHOP_HOST } from "@/lib/request-hostname"
import { SHOP_COUNTER } from "@/lib/shop-metrika"

// Only noscript visitors reach this route. Reading headers in the global
// not-found component would disable static rendering for the entire site.
export function GET(request: Request) {
  if (getRequestHostname(request.headers) !== SHOP_HOST) {
    return new Response(null, { status: 204 })
  }
  return Response.redirect(`https://mc.yandex.ru/watch/${SHOP_COUNTER}`, 307)
}
