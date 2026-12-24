import { FEEDS } from "@/lib/shop-feeds/formats"
import { loadFeedCatalog } from "@/lib/shop-feeds/load"
import { renderFeed } from "@/lib/shop-feeds/xml"

export const dynamic = "force-dynamic"

export async function GET(request: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params
  const format = FEEDS.find(feed => feed.file === file)
  if (!format) return new Response(null, { status: 404 })
  const download = new URL(request.url).searchParams.get("download") === "1"
  try {
    const catalog = await loadFeedCatalog()
    const xml = renderFeed(catalog, format, new Date(catalog.generatedAt))
    return new Response(xml, {
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Content-Disposition": (download ? "attachment" : "inline") + '; filename="' + format.file + '"',
        "Cache-Control": "public, max-age=0, must-revalidate",
        "X-Robots-Tag": "noindex",
        "X-Content-Type-Options": "nosniff",
      },
    })
  } catch (error) {
    // An empty document can be interpreted by a marketplace as deletion of all listings.
    const cause = error instanceof Error ? error.cause : undefined
    const code = cause && typeof cause === "object" && "code" in cause ? cause.code : undefined
    console.error("Shop feed generation failed", file, error instanceof Error ? error.name : "UnknownError", code)
    return new Response("Выгрузка временно недоступна", {
      status: 503,
      headers: { "Retry-After": "60", "Cache-Control": "no-store" },
    })
  }
}
