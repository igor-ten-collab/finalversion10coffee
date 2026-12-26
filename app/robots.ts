import type { MetadataRoute } from "next"

const imageFolders = [
  "/media/",
  "/Ассортимент/",
  "/Этапы производства/",
  "/landing/",
  "/team/",
  "/brands/",
  "/icons/",
  "/uploads/avatars/",
]

// Через /_next/image загружаются и фото из товарных фидов, поэтому ограничиваем только указанные папки.
// Next.js кодирует путь повторно, если имя папки в src уже закодировано.
const imageRules = imageFolders.flatMap((folder) => {
  const path = encodeURI(folder)
  const rules = [path, `/_next/image?url=${encodeURIComponent(folder)}`]
  if (path !== folder) rules.push(`/_next/image?url=${encodeURIComponent(path)}`)
  return rules
})

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/admin/", "/api/", "/dashboard/", ...imageRules],
      },
    ],
    sitemap: [
      "https://10coffee.ru/sitemap.xml",
      "https://shop.10coffee.ru/shop/sitemap.xml",
    ],
  }
}
