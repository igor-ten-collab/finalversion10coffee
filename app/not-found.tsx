import Image from "next/image"
import { ArrowUpRight, MoveLeft } from "lucide-react"
import { googleSans } from "@/components/shared/fonts"
import { ShopMetrika } from "@/components/shop/shop-metrika"
import { MetrikaPixel } from "@/components/shared/metrika-pixel"
import styles from "./not-found.module.css"

export { notFoundMetadata as metadata } from "@/lib/not-found-metadata"

function Four() {
  return (
    <svg viewBox="0 0 310 400" fill="currentColor" aria-hidden="true">
      {/* Google Sans Medium's 4 is 0.716 em tall. Match the cup's height. */}
      <text x="155" y="400" textAnchor="middle" fontSize="558">4</text>
    </svg>
  )
}

export default function NotFound() {
  return (
    <html lang="ru" className={googleSans.className}>
      <body className={styles.page}>
        <header className={styles.header}>
          <a className={styles.brand} href="https://10coffee.ru/" aria-label="10coffee — на главную">
            <Image src="/logo.svg" alt="10coffee" width={138} height={66} loading="eager" />
          </a>
          <a className={styles.shop} href="https://shop.10coffee.ru/">
            В магазин
            <ArrowUpRight size={20} strokeWidth={1.5} aria-hidden="true" />
          </a>
        </header>
        <main className={styles.main}>
          <div className={styles.frame} role="img" aria-label="Ошибка 404">
            <div className={styles.scene}>
              <picture>
                <source media="(max-aspect-ratio: 3/2)" srcSet="/404-espresso-portrait.webp" />
                <Image
                  src="/404-espresso.webp"
                  alt=""
                  width={1536}
                  height={1024}
                  unoptimized
                  loading="eager"
                  fetchPriority="high"
                />
              </picture>
              <div className={styles.digits}>
                <Four />
                <Four />
              </div>
            </div>
          </div>
          <div className={styles.caption}>
            <h1>Страница не найдена</h1>
            <a className={styles.home} href="https://10coffee.ru/">
              <MoveLeft size={24} strokeWidth={1.5} aria-hidden="true" />
              На главную
            </a>
          </div>
        </main>
        <MetrikaPixel src="/api/metrika/404" />
        <ShopMetrika />
      </body>
    </html>
  )
}
