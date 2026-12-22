"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { Loader2, Map, MapPin, Search, X } from "lucide-react"

type CdekMapOffice = {
  code: string
  name: string
  address_full: string
  work_time: string
  type: string
  location?: Record<string, unknown>
  [key: string]: unknown
}

type LeafletMap = {
  setView: (center: [number, number], zoom: number) => LeafletMap
  fitBounds: (bounds: unknown, options?: { padding?: [number, number]; maxZoom?: number }) => LeafletMap
  invalidateSize?: () => void
  remove: () => void
}

type LeafletMarker = {
  addTo: (map: LeafletMap) => LeafletMarker
  bindTooltip: (content: string | HTMLElement) => LeafletMarker
  on: (event: "click", handler: () => void) => LeafletMarker
}

type LeafletLayer = { addTo: (map: LeafletMap) => LeafletLayer }

type LeafletNamespace = {
  map: (element: HTMLElement) => LeafletMap
  tileLayer: (url: string, options: { attribution: string; maxZoom: number }) => LeafletLayer
  latLngBounds: (coordinates: [number, number][]) => unknown
  marker: (coordinates: [number, number], options?: { title?: string }) => LeafletMarker
}

declare global {
  interface Window { L?: LeafletNamespace }
}

let leafletScriptPromise: Promise<LeafletNamespace> | null = null

function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L)
  if (leafletScriptPromise) return leafletScriptPromise

  leafletScriptPromise = new Promise<LeafletNamespace>((resolve, reject) => {
    const loaded = () => {
      if (window.L) resolve(window.L)
      else reject(new Error("Не удалось загрузить карту ПВЗ"))
    }
    const failed = () => reject(new Error("Не удалось загрузить карту ПВЗ"))

    if (!document.querySelector('link[data-cdek-leaflet="1.9.4"]')) {
      const stylesheet = document.createElement("link")
      stylesheet.rel = "stylesheet"
      stylesheet.href = "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css"
      stylesheet.dataset.cdekLeaflet = "1.9.4"
      document.head.appendChild(stylesheet)
    }

    const existing = document.querySelector<HTMLScriptElement>('script[data-cdek-leaflet="1.9.4"]')
    if (existing) {
      existing.addEventListener("load", loaded, { once: true })
      existing.addEventListener("error", failed, { once: true })
      return
    }

    const script = document.createElement("script")
    script.src = "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js"
    script.async = true
    script.dataset.cdekLeaflet = "1.9.4"
    script.onload = loaded
    script.onerror = failed
    document.head.appendChild(script)
  }).catch((error) => {
    leafletScriptPromise = null
    throw error
  })

  return leafletScriptPromise
}

function finiteCoordinate(value: unknown) {
  if ((typeof value !== "number" && typeof value !== "string") || String(value).trim() === "") return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function officeCoordinates(office: CdekMapOffice): [number, number] | null {
  const latitude = finiteCoordinate(office.location?.latitude ?? office.location?.lat)
  const longitude = finiteCoordinate(office.location?.longitude ?? office.location?.lng ?? office.location?.lon)
  if (latitude === null || longitude === null || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null
  return [latitude, longitude]
}

export function CdekPickupMap({
  cityName,
  offices,
  selectedOfficeCode,
  onSelect,
}: {
  cityName: string
  offices: CdekMapOffice[]
  selectedOfficeCode?: string
  tariff: { code: number; name: string; price: number; minDays: number; maxDays: number; mode: number }
  packages: { length: number; width: number; height: number; weight: number }[]
  weightGrams: number
  onSelect: (office: CdekMapOffice) => void
}) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null)
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState("")
  const mappedOffices = useMemo(() => offices.flatMap((office) => {
    const coordinates = officeCoordinates(office)
    return coordinates ? [{ office, coordinates }] : []
  }), [offices])
  const filteredOffices = useMemo(() => {
    const words = query.normalize("NFKC").toLowerCase().replace(/ё/g, "е").split(/\s+/).filter(Boolean)
    if (words.length === 0) return mappedOffices
    return mappedOffices.filter(({ office }) => {
      const searchText = [office.code, office.name, office.address_full, office.work_time]
        .join(" ").normalize("NFKC").toLowerCase().replace(/ё/g, "е")
      return words.every((word) => searchText.includes(word))
    })
  }, [mappedOffices, query])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    let map: LeafletMap | null = null

    void loadLeaflet()
      .then((leaflet) => {
        if (cancelled || !mapContainerRef.current) return
        if (mappedOffices.length === 0) throw new Error("У пунктов выдачи нет координат для карты. Выберите ПВЗ из списка.")

        const instance = leaflet.map(mapContainerRef.current)
        map = instance
        leaflet.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>',
          maxZoom: 19,
        }).addTo(instance)

        const selected = mappedOffices.find(({ office }) => office.code === selectedOfficeCode)
        if (selected) instance.setView(selected.coordinates, 14)
        else instance.fitBounds(leaflet.latLngBounds(mappedOffices.map(({ coordinates }) => coordinates)), { padding: [24, 24], maxZoom: 14 })

        for (const { office, coordinates } of mappedOffices) {
          const tooltip = document.createElement("span")
          tooltip.textContent = office.name
          leaflet.marker(coordinates, { title: office.name })
            .addTo(instance)
            .bindTooltip(tooltip)
            .on("click", () => {
              onSelect(office)
              setOpen(false)
            })
        }
        setLoading(false)
        window.requestAnimationFrame(() => map?.invalidateSize?.())
      })
      .catch((caught) => {
        if (cancelled) return
        setLoading(false)
        setError(caught instanceof Error ? caught.message : "Не удалось открыть карту ПВЗ")
      })

    return () => {
      cancelled = true
      map?.remove()
      map = null
    }
  }, [mappedOffices, onSelect, open, selectedOfficeCode])

  function openMap() {
    setError(null)
    setQuery("")
    setLoading(true)
    setOpen(true)
  }

  return (
    <>
      <button type="button" onClick={openMap} disabled={mappedOffices.length === 0} className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#1d1d1b] px-5 text-sm font-bold text-white transition hover:bg-black disabled:cursor-not-allowed disabled:opacity-50">
        <Map className="h-4 w-4" />
        {selectedOfficeCode ? "Изменить ПВЗ на карте" : "Выбрать ПВЗ на карте"}
      </button>
      {offices.length > 0 && mappedOffices.length === 0 && <p className="text-xs leading-5 text-[#7d736b]">У пунктов выдачи нет координат для карты. Выберите ПВЗ из списка ниже.</p>}

      {open && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm sm:p-6" role="dialog" aria-modal="true" aria-label="Карта пунктов выдачи СДЭК">
          <div className="flex h-[90vh] w-full max-w-6xl flex-col overflow-hidden rounded-[28px] bg-white shadow-2xl">
            <div className="flex items-center gap-3 border-b border-black/10 px-5 py-4 sm:px-6">
              <Map className="h-5 w-5 text-[#5b328a]" />
              <div className="min-w-0 flex-1">
                <p className="font-black">Выберите пункт выдачи СДЭК</p>
                <p className="truncate text-xs text-[#7d736b]">{cityName} · {mappedOffices.length} на карте</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} className="rounded-full p-2 hover:bg-black/5" aria-label="Закрыть карту"><X className="h-5 w-5" /></button>
            </div>
            <div className="flex min-h-0 flex-1 flex-col md:flex-row">
              <div className="relative h-[45vh] min-h-[280px] w-full md:h-auto md:flex-1">
                {loading && <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/90 text-sm text-[#7d736b]"><Loader2 className="mr-2 h-5 w-5 animate-spin" />Загружаем карту и пункты выдачи…</div>}
                {error && <div className="absolute inset-0 z-10 flex items-center justify-center bg-white p-8 text-center text-sm text-red-700">{error}</div>}
                <div ref={mapContainerRef} className="h-full w-full" />
              </div>
              <aside className="min-h-0 w-full overflow-y-auto border-t border-black/10 bg-[#fcfbf9] p-2 md:w-80 md:border-l md:border-t-0" aria-label="Пункты выдачи на карте">
                <div className="sticky top-0 z-10 bg-[#fcfbf9] pb-2">
                  <label className="flex items-center gap-2 rounded-xl border border-black/10 bg-white px-3 text-[#7d736b] focus-within:border-[#5b328a]">
                    <Search className="h-4 w-4 shrink-0" />
                    <input aria-label="Поиск ПВЗ" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Код, название или адрес" className="h-11 min-w-0 flex-1 bg-transparent text-sm text-[#1d1d1b] outline-none placeholder:text-[#9a9189]" />
                  </label>
                  <p className="mt-1 px-2 text-xs text-[#7d736b]">{query.trim() ? `Найдено: ${filteredOffices.length}` : `Всего: ${mappedOffices.length}`}</p>
                </div>
                {filteredOffices.map(({ office }) => (
                  <button key={office.code} type="button" onClick={() => { onSelect(office); setOpen(false) }} className={`mb-1 flex w-full gap-3 rounded-xl p-3 text-left text-sm ${selectedOfficeCode === office.code ? "bg-[#f4edfa] text-[#5b328a]" : "hover:bg-[#f8f5f1]"}`}>
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0" />
                    <span><b className="block">{office.name}</b><span className="mt-1 block text-xs leading-5 text-[#7d736b]">{office.address_full}</span>{office.work_time && <span className="mt-1 block text-xs text-[#7d736b]">{office.work_time}</span>}</span>
                  </button>
                ))}
                {filteredOffices.length === 0 && <p className="p-4 text-center text-sm leading-5 text-[#7d736b]">Ничего не найдено. Измените запрос.</p>}
              </aside>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
