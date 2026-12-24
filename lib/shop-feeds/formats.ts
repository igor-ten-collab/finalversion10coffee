export const FEEDS = [
  { file: "price-list.xml", title: "Прайс-лист по шаблону", detail: "YML · RUR", requiresImage: false },
  { file: "yandex-business.xml", title: "Яндекс Бизнес", detail: "YML · RUB", requiresImage: false },
  { file: "yandex.xml", title: "Яндекс Товары", detail: "YML · RUR", requiresImage: true },
  { file: "google.xml", title: "Google Merchant Center", detail: "RSS 2.0 · RUB", requiresImage: true },
] as const

export type FeedFormat = typeof FEEDS[number]
