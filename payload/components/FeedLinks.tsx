"use client"

import React, { useState } from "react"
import { FEEDS } from "@/lib/shop-feeds/formats"
import styles from "./ShopProductFeeds.module.css"

export default function FeedLinks({ shopUrl, total, withImages }: { shopUrl: string; total: number; withImages: number }) {
  const [notice, setNotice] = useState("")
  async function copy(title: string, url: string) {
    try {
      await navigator.clipboard.writeText(url)
      setNotice("Ссылка скопирована — " + title)
    } catch {
      setNotice("Скопируйте ссылку вручную — " + url)
    }
  }

  return (
    <div>
      {FEEDS.map(format => {
        const path = "/feeds/" + format.file
        const url = shopUrl + path
        const count = format.requiresImage ? withImages : total
        return (
          <div className={styles.row} key={format.file}>
            <div className={styles.name}>
              <strong>{format.title}</strong>
              <span>{format.detail} · Предложений — {count}</span>
            </div>
            {count > 0 ? (
              <>
                <a className={styles.url} href={url} target="_blank" rel="noopener noreferrer">{url}</a>
                <button type="button" onClick={() => copy(format.title, url)} aria-label={"Скопировать ссылку — " + format.title}>Копировать ссылку</button>
                <a className={styles.download} href={path + "?download=1"} download={format.file} aria-label={"Скачать XML — " + format.title}>Скачать XML</a>
              </>
            ) : <span>Нет подходящих товаров</span>}
          </div>
        )
      })}
      <div role="status">{notice}</div>
    </div>
  )
}
