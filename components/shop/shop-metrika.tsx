"use client"

import { useEffect } from "react"
import { usePathname } from "next/navigation"
import { trackShopPage } from "@/lib/shop-metrika"

export function ShopMetrika() {
  const pathname = usePathname()
  // Search input, filters and sign-in dialogs replace the query on every edit.
  // Only a new page counts as a view.
  useEffect(trackShopPage, [pathname])
  return null
}
