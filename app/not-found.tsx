import Link from "next/link"
import { CoffeeCloud } from "@/components/shared/coffee-cloud"
import { googleSans } from "@/components/shared/fonts"
import { MetrikaPixel } from "@/components/shared/metrika-pixel"
import { ShopMetrika } from "@/components/shop/shop-metrika"
import styles from "./not-found.module.css"

export { notFoundMetadata as metadata } from "@/lib/not-found-metadata"

export default function NotFound() {
  return (
    <html lang="ru" className={googleSans.className}>
      <body className={styles.page}>
        <main className={styles.main}>
          <CoffeeCloud />
          <div className={styles.copy}>
            <h1>Страница не найдена</h1>
            <p>Возможно, её перенесли или удалили.</p>
            <Link className={styles.home} href="/" prefetch={false}>На главную</Link>
          </div>
        </main>
        <MetrikaPixel src="/api/metrika/404" />
        <ShopMetrika />
      </body>
    </html>
  )
}
