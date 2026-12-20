/* eslint-disable @typescript-eslint/no-require-imports -- Node test runner */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const root = path.resolve(__dirname, '..')

test('CDEK pickup map works without a Yandex key and selects every mapped office', async () => {
  const { Window } = await import('happy-dom')
  const window = new Window({ url: 'http://localhost/checkout' })
  for (const key of ['document', 'navigator', 'HTMLElement', 'HTMLButtonElement', 'Element', 'Node', 'CustomEvent', 'Event', 'MouseEvent']) {
    Object.defineProperty(globalThis, key, { configurable: true, value: window[key] })
  }
  globalThis.window = window
  globalThis.getComputedStyle = window.getComputedStyle.bind(window)
  globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window)
  globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window)
  globalThis.IS_REACT_ACT_ENVIRONMENT = true

  const maps = []
  const markers = []
  const tileLayers = []
  window.L = {
    map(element) {
      const map = {
        element,
        removed: false,
        setView(center, zoom) { map.center = center; map.zoom = zoom; return map },
        fitBounds(bounds, options) { map.bounds = bounds; map.fitOptions = options; return map },
        remove() { map.removed = true },
      }
      maps.push(map)
      return map
    },
    tileLayer(url, options) {
      const layer = { url, options, addTo(map) { layer.map = map; return layer } }
      tileLayers.push(layer)
      return layer
    },
    latLngBounds(coordinates) { return { coordinates } },
    marker(coordinates, options) {
      const marker = {
        coordinates,
        options,
        handlers: {},
        addTo(map) { marker.map = map; return marker },
        on(event, handler) { marker.handlers[event] = handler; return marker },
        bindTooltip() { return marker },
      }
      markers.push(marker)
      return marker
    },
  }

  const React = require('react')
  const { createRoot } = require('react-dom/client')
  const { act } = React
  const h = React.createElement
  const modules = new Map()
  function load(file) {
    if (modules.has(file)) return modules.get(file).exports
    const mod = { exports: {} }
    modules.set(file, mod)
    const source = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename: file })(require, mod, mod.exports)
    return mod.exports
  }

  const { CdekPickupMap } = load('components/shop/cdek-pickup-map.tsx')
  const offices = [
    { code: 'SOCHI1', name: 'ПВЗ Первый', address_full: 'Сочи, Первая улица, 1', work_time: 'Пн-Пт 09:00-18:00', type: 'PVZ', location: { latitude: 43.5855, longitude: 39.7231 } },
    { code: 'SOCHI2', name: 'ПВЗ Второй', address_full: 'Сочи, Вторая улица, 2', work_time: 'Пн-Вс 10:00-20:00', type: 'PVZ', location: { latitude: 43.6, longitude: 39.74 } },
  ]
  const selected = []
  const container = document.createElement('div')
  document.body.append(container)
  const reactRoot = createRoot(container)
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

  try {
    await act(async () => {
      reactRoot.render(h(CdekPickupMap, {
        cityName: 'Сочи',
        offices,
        tariff: { code: 1, name: 'Склад-склад', price: 300, minDays: 1, maxDays: 2, mode: 1 },
        packages: [],
        weightGrams: 1000,
        onSelect: office => selected.push(office),
      }))
      await pause(10)
    })
    const openButton = Array.from(container.querySelectorAll('button')).find(button => button.textContent.includes('Выбрать ПВЗ на карте'))
    assert.ok(openButton, 'map must be available without NEXT_PUBLIC_CDEK_MAP_API_KEY')
    assert.equal(openButton.disabled, false)

    await act(async () => { openButton.click(); await pause(20) })
    assert.ok(document.querySelector('[role="dialog"]'), 'map dialog must open')
    assert.equal(markers.length, 2, 'every office with coordinates must be placed on the map')
    assert.match(tileLayers[0].url, /tile\.openstreetmap\.org/, 'map must not depend on Yandex JS API v3')
    assert.match(tileLayers[0].options.attribution, /OpenStreetMap/, 'map attribution must be preserved')

    await act(async () => { markers[1].handlers.click(); await pause(10) })
    assert.deepEqual(selected.map(office => office.code), ['SOCHI2'])
    assert.ok(!document.querySelector('[role="dialog"]'), 'selection closes the map dialog')
  } finally {
    await act(async () => { reactRoot.unmount() })
    container.remove()
    await window.happyDOM.close()
  }
})
