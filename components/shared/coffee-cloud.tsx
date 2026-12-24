"use client"

import { useEffect, useRef } from "react"
import { Pause, Play } from "lucide-react"
import styles from "@/app/not-found.module.css"
import { startCoffeeCloud } from "./coffee-particles"

export function CoffeeCloud() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (canvas.current && toggle.current) {
      return startCoffeeCloud(canvas.current, toggle.current)
    }
  }, [])

  return (
    <>
      <canvas className={styles.cloud} ref={canvas} role="img" aria-label="404 из кофейных зёрен" />
      <button className={styles.toggle} type="button" ref={toggle} hidden aria-label="Приостановить анимацию">
        <Pause size={15} strokeWidth={2} fill="currentColor" aria-hidden="true" />
        <Play size={15} strokeWidth={2} fill="currentColor" aria-hidden="true" />
      </button>
    </>
  )
}
