import { unstable_cache } from "next/cache"
import { getPayload } from "payload"
import config from "@payload-config"
import { buildCatalog } from "./catalog"

// Deliberately independent of the current visitor, B2B discounts and the reviews loader.
export const loadFeedCatalog = unstable_cache(async () => {
  const payload = await getPayload({ config })
  const { docs } = await payload.find({
    collection: "products",
    overrideAccess: false,
    where: { isVisible: { equals: true } },
    sort: "id",
    depth: 1,
    pagination: false,
    select: {
      name: true, slug: true, isVisible: true, productTypeRef: true, category: true,
      description: true, images: true,
      variants: {
        id: true, name: true, sku: true, price: true, isAvailable: true,
        weightGrams: true, grindOptions: true, shippingWeightGrams: true,
        shippingLengthCm: true, shippingWidthCm: true, shippingHeightCm: true,
      },
      coffeeDetails: {
        roaster: true, roastLevel: true, region: true, country: true,
        processingMethod: true, tasteDescription: true,
      },
    },
    populate: {
      categories: { name: true },
      "product-types": { name: true },
      media: { url: true, filename: true, sizes: true, mimeType: true },
    },
  })
  return { ...buildCatalog(docs), generatedAt: new Date().toISOString() }
}, ["shop-feed-catalog-v1"], { revalidate: 60, tags: ["shop-catalog"] })
