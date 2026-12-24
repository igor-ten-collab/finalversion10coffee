"use client"

import { notFound } from "next/navigation"

// Each group already renders <html> and <body>. Let the outer boundary replace
// the whole document, including the shop popup. Only throw when this fallback
// is actually mounted, not while the server prepares it for a valid page.
export default function RootNotFound() {
  notFound()
}
