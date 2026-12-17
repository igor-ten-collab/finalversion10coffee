"use client"

import React, { useState } from "react"

interface SyncResponse {
  ok?: boolean
  skipped?: boolean
  reason?: string
  error?: string
  createdProducts?: number
  updatedProducts?: number
  addedVariants?: number
  pricesUpdated?: number
  availabilityUpdated?: number
  createdTypes?: number
  updatedTypes?: number
  createdCategories?: number
  updatedCategories?: number
  movedProducts?: number
  warnings?: string[]
  errors?: string[]
}

export default function CoffeeskladCatalogSyncButton() {
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<SyncResponse | null>(null)

  async function runSync() {
    setLoading(true)
    setResult(null)
    try {
      const response = await fetch("/api/coffeesklad/status-sync", {
        method: "GET",
        credentials: "include",
      })
      const json = await response.json() as SyncResponse
      if (!response.ok && !json.error) json.error = `HTTP ${response.status}`
      setResult(json)
    } catch (error) {
      setResult({
        ok: false,
        error: error instanceof Error ? error.message : "Не удалось запустить синхронизацию",
      })
    } finally {
      setLoading(false)
    }
  }

  const busy = result?.reason === "Синхронизация уже выполняется"
  const succeeded = result?.ok === true && !result.error && (result.errors?.length || 0) === 0

  return (
    <div style={{
      margin: "30px 60px",
      padding: "20px",
      border: "1px solid #e5e5e5",
      borderRadius: "12px",
      background: "#fff",
    }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "16px", alignItems: "center" }}>
        <div>
          <h2 style={{ margin: "0 0 6px", fontSize: "18px" }}>КофеСклад: каталог</h2>
          <p style={{ margin: 0, color: "#666", fontSize: "13px" }}>
            Автоматическая синхронизация выполняется каждые 15 минут. Кнопка запускает обновление сразу.
            Новые товары создаются скрытыми.
          </p>
        </div>
        <button
          type="button"
          onClick={runSync}
          disabled={loading}
          style={{
            padding: "10px 16px",
            borderRadius: "999px",
            border: "1px solid #5b328a",
            background: loading ? "#ede9f3" : "#5b328a",
            color: loading ? "#5b328a" : "#fff",
            cursor: loading ? "wait" : "pointer",
            fontWeight: 600,
            whiteSpace: "nowrap",
          }}
        >
          {loading ? "Синхронизация..." : "Синхронизировать каталог"}
        </button>
      </div>

      {result && (
        <div style={{
          marginTop: "14px",
          padding: "12px 14px",
          borderRadius: "10px",
          background: busy ? "#fffbeb" : succeeded ? "#f0fdf4" : "#fef2f2",
          color: busy ? "#92400e" : succeeded ? "#166534" : "#991b1b",
          fontSize: "13px",
        }}>
          {result.error ? (
            <div>{result.error}</div>
          ) : result.skipped ? (
            <div>{busy ? "Синхронизация уже выполняется" : result.reason || "Синхронизация пропущена"}</div>
          ) : (
            <div>
              <div>
                {succeeded ? "Готово" : "Синхронизация завершилась с ошибками"}:
                {" "}создано товаров {result.createdProducts || 0},
                {" "}обновлено товаров {result.updatedProducts || 0},
                {" "}добавлено фасовок {result.addedVariants || 0},
                {" "}обновлено цен {result.pricesUpdated || 0},
                {" "}обновлено доступностей {result.availabilityUpdated || 0}.
              </div>
              <div style={{ marginTop: "6px" }}>
                типы: создано {result.createdTypes || 0}, обновлено {result.updatedTypes || 0};
                категории: создано {result.createdCategories || 0}, обновлено {result.updatedCategories || 0};
                перемещено товаров {result.movedProducts || 0}.
              </div>
            </div>
          )}
          {(result.errors?.length || 0) > 0 && (
            <ul style={{ margin: "8px 0 0", paddingLeft: "20px" }}>
              {result.errors?.map((error, index) => <li key={`${index}-${error}`}>{error}</li>)}
            </ul>
          )}
          {(result.warnings?.length || 0) > 0 && (
            <div style={{ marginTop: "10px", color: "#92400e" }}>
              <strong>Предупреждения</strong>
              <ul style={{ margin: "6px 0 0", paddingLeft: "20px" }}>
                {result.warnings?.map((warning, index) => <li key={`${index}-${warning}`}>{warning}</li>)}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
