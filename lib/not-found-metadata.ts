import type { Metadata } from "next"

// Keep the initial error response and the routed page's hydrated head in sync.
export const notFoundMetadata: Metadata = {
  title: { absolute: "404 — Страница не найдена | 10coffee" },
  robots: { index: false, follow: true },
}
