import React from "react"
import { SHOP_URL } from "@/lib/shop-feeds/catalog"
import { loadFeedCatalog } from "@/lib/shop-feeds/load"
import FeedLinks from "./FeedLinks"
import styles from "./ShopProductFeeds.module.css"

export default async function ShopProductFeeds() {
  // A feed error must not block editing the catalog to fix that error.
  const catalog = await loadFeedCatalog().catch(() => null)
  return (
    <details className={styles.panel}>
      <summary>
        Товарные фиды
        {catalog && <span>Товаров — {new Set(catalog.offers.map(o => o.productId)).size} · Вариантов — {catalog.offers.length}</span>}
      </summary>
      <p>Скопируйте постоянную ссылку для автоматической загрузки или скачайте XML вручную.
        Используются розничные цены доступных вариантов. Данные обновляются по запросу с кешем на минуту.</p>
      {catalog ? (
        <FeedLinks shopUrl={SHOP_URL} total={catalog.offers.length} withImages={catalog.offers.filter(o => o.pictures.length).length} />
      ) : <p role="alert">Каталог временно недоступен. Обновите страницу для повторной проверки.</p>}
      {catalog && catalog.issues.length > 0 && (
        <ul className={styles.warnings}>
          {catalog.issues.map(({ productId, name, reason }, index) => (
            <li key={index}><a href={"/admin/collections/products/" + productId}>{name || "Товар №" + productId}</a> — {reason}</li>
          ))}
        </ul>
      )}
    </details>
  )
}
