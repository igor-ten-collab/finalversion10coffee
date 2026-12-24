// The cloud uses a 1,200-unit stage. A fixed seed keeps the silhouette and
// individual beans in the same place across a resize or a page restore.
const WIDTH = 1200
const TURN = Math.PI * 2
const CELL = 40
const ANGLES = 32

function cloudPoints() {
  let seed = 4010
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }

  const points = []
  for (const digit of [-1, 0, 1]) {
    const count = digit === 0 ? 5400 : 4500
    for (let i = 0; i < count; ) {
      const x = (random() - .5) * 356
      const y = (random() - .5) * 452
      const z = random() * 2 - 1
      // Round cross sections give each stroke real volume as the camera tilts.
      const radius = 37 * Math.sqrt(1 - .84 * z * z)
      if (digit === 0) {
        const angle = Math.atan2(y * 127, x * 181)
        if (Math.hypot(x - 127 * Math.cos(angle), y - 181 * Math.sin(angle)) > radius) continue
      } else {
        const along = Math.max(0, Math.min(1, ((x + 121) * 172 - (y - 48) * 226) / (172 ** 2 + 226 ** 2)))
        const diagonal = Math.hypot(x + 121 - 172 * along, y - 48 + 226 * along)
        const leg = Math.hypot(x - 63, Math.max(0, Math.abs(y) - 179))
        const crossbar = Math.hypot(Math.max(0, Math.abs(x) - 121), y - 48)
        if (Math.min(diagonal, leg, crossbar) > radius) continue
      }

      const stray = random() ** 12
      const spread = 12 + 142 * stray
      points.push({
        x: x + digit * 359 + (random() - .5) * spread,
        y: y + (random() - .5) * spread,
        z: z * 48 + (random() - .5) * spread,
        size: (5 + 11 * random() ** 2) * (1 - .35 * stray),
        phase: random() * TURN,
        spin: random() - .5,
        roast: Math.floor(random() * 3),
        stray,
        offsetX: 0, offsetY: 0, vx: 0, vy: 0,
      })
      i++
    }
  }
  return points.sort((a, b) => a.z - b.z)
}

type Point = { x: number, y: number }

// Sweep the segment between frames, including fast swipes across an entire digit.
function pointerStroke(from: Point | undefined, to: Point | undefined, dt: number) {
  if (!to || from === to || !dt) return
  const { x, y } = from ?? to
  const dx = to.x - x, dy = to.y - y
  const length = Math.hypot(dx, dy)
  if (from && !length) return
  const speed = Math.min(1, length / (dt * 1250))
  const radius = 125 + 36 * speed
  return {
    x, y, dx, dy,
    inverseLength: length ? 1 / length : 0,
    radiusSquared: radius * radius,
    impulse: from ? Math.min(length, 125) * (31 + 9 * speed) : 2350,
  }
}

type Bean = ReturnType<typeof cloudPoints>[number]

function resetBean(bean: Bean) {
  bean.offsetX = bean.offsetY = bean.vx = bean.vy = 0
}

function scatter(
  bean: Bean,
  px: number,
  py: number,
  stroke: ReturnType<typeof pointerStroke>,
  dt: number,
) {
  if (stroke) {
    // Sample between the resting and current positions so successive swipes
    // scatter the cloud without packing all the beans into a hard rim.
    const x = px + bean.offsetX * .4 - stroke.x
    const y = py + bean.offsetY * .4 - stroke.y
    const { dx, dy, inverseLength } = stroke
    const t = Math.min(1, Math.max(0, (x * dx + y * dy) * inverseLength * inverseLength))
    const rx = x - dx * t, ry = y - dy * t
    const d2 = rx * rx + ry * ry
    if (d2 < stroke.radiusSquared) {
      const force = stroke.impulse * (1 - d2 / stroke.radiusSquared) ** 2 * (.75 + bean.spin * 1.35)
      const outward = .55 / Math.sqrt(d2 + 64)
      bean.vx += force * (rx * outward + .83 * Math.cos(bean.phase) + .24 * dx * inverseLength)
      bean.vy += force * (ry * outward + .83 * Math.sin(bean.phase) + .24 * dy * inverseLength)
    }
  }
  if (!bean.offsetX && !bean.offsetY && !bean.vx && !bean.vy) return 0

  // Exact critically damped spring step. The moving digit remains the target.
  const rate = 7 - 1.5 * bean.spin
  const decay = Math.exp(-rate * dt)
  const stepX = (bean.vx + rate * bean.offsetX) * dt
  const stepY = (bean.vy + rate * bean.offsetY) * dt
  bean.offsetX = (bean.offsetX + stepX) * decay
  bean.offsetY = (bean.offsetY + stepY) * decay
  bean.vx = (bean.vx - rate * stepX) * decay
  bean.vy = (bean.vy - rate * stepY) * decay
  const displacement = bean.offsetX ** 2 + bean.offsetY ** 2
  if (displacement < .01 && bean.vx ** 2 + bean.vy ** 2 < .4) {
    resetBean(bean)
    return 0
  }
  return displacement
}

// Bake the split, rim light and curved lobes once. Each frame only needs one
// drawImage per bean, even while the individual beans spin.
function beanAtlas() {
  const sheet = document.createElement("canvas")
  sheet.width = ANGLES * CELL
  sheet.height = 3 * CELL
  const ctx = sheet.getContext("2d")!
  const outline = new Path2D("M-17 1 C-17-7 -9-12 0-12 C10-13 18-7 17 0 C17 8 9 12 -1 12 C-10 13 -18 8 -17 1Z")
  const seam = new Path2D("M-17 1 C-8-7 5 5 17-2 C6 9 -5-2 -17 1")
  const roasts = [
    ["#ffcf8e", "#d47736", "#7d3519", "#35150e"],
    ["#ffab69", "#bf5428", "#763019", "#29100c"],
    ["#ffc492", "#b86438", "#562314", "#240e09"],
  ]

  roasts.forEach(([shine, middle, shade, edge], row) => {
    for (let i = 0; i < ANGLES; i++) {
      ctx.save()
      ctx.translate((i + .5) * CELL, (row + .5) * CELL)
      const gradient = ctx.createRadialGradient(-5, -9, 0, 0, -4, 21)
      gradient.addColorStop(0, shine)
      gradient.addColorStop(.43, middle)
      gradient.addColorStop(.74, shade)
      gradient.addColorStop(1, edge)
      // Rotate the seam and the outline under a fixed light source.
      const angle = i * TURN / ANGLES
      ctx.rotate(angle)
      ctx.clip(outline)
      ctx.rotate(-angle)
      ctx.fillStyle = gradient
      ctx.fillRect(-20, -20, CELL, CELL)
      ctx.rotate(angle)
      ctx.strokeStyle = shine
      ctx.globalAlpha = .56
      ctx.lineWidth = 1.7
      ctx.stroke(new Path2D("M-14 3 C-5-3 7 11 16-1"))
      ctx.globalAlpha = 1
      ctx.fillStyle = edge
      ctx.fill(seam)
      ctx.restore()
    }
  })
  return sheet
}

// Draw all the beans in a single batch. Keep the 2D canvas as a fallback
// for browsers that disable WebGL or lose their graphics context.
function createBeanLayer(atlas: HTMLCanvasElement, capacity: number) {
  const surface = document.createElement("canvas")
  const gl = surface.getContext("webgl2", { antialias: false, depth: false })
  if (!gl) return

  const program = gl.createProgram()
  if (!program) return
  const shaders = [
    [gl.VERTEX_SHADER, `#version 300 es
      layout(location = 0) in vec4 bean;
      layout(location = 1) in vec2 cell;
      uniform vec2 stage;
      uniform float scale;
      out vec2 tile;
      out float opacity;
      void main() {
        gl_Position = vec4(bean.xy * vec2(2., -2.) / stage, 0., 1.);
        gl_PointSize = bean.z * scale;
        opacity = bean.w;
        tile = cell;
      }`],
    [gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float;
      uniform sampler2D atlas;
      in vec2 tile;
      in float opacity;
      out vec4 color;
      void main() {
        vec2 uv = (tile + gl_PointCoord) / vec2(${ANGLES}., 3.);
        color = texture(atlas, uv) * opacity;
      }`],
  ] as const
  for (const [type, source] of shaders) {
    const shader = gl.createShader(type)
    if (!shader) return
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return
  gl.useProgram(program)
  const stage = gl.getUniformLocation(program, "stage")
  const scale = gl.getUniformLocation(program, "scale")
  // One point per bean: x, y, diameter, opacity, rotation index and roast.
  const stride = 6 * Float32Array.BYTES_PER_ELEMENT
  const vertices = new Float32Array(capacity * 6)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, vertices.byteLength, gl.DYNAMIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, stride, 0)
  gl.enableVertexAttribArray(1)
  gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 4 * Float32Array.BYTES_PER_ELEMENT)

  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)

  return {
    vertices,
    lost: () => gl.isContextLost(),
    draw(ctx: CanvasRenderingContext2D, height: number, count: number) {
      const canvas = ctx.canvas
      if (canvas.width !== surface.width || canvas.height !== surface.height) {
        surface.width = canvas.width
        surface.height = canvas.height
        gl.viewport(0, 0, surface.width, surface.height)
        gl.uniform2f(stage, WIDTH, height)
        gl.uniform1f(scale, surface.width / WIDTH)
      }
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices, 0, count * 6)
      gl.drawArrays(gl.POINTS, 0, count)
      ctx.drawImage(surface, -WIDTH / 2, -height / 2, WIDTH, height)
    },
    dispose: () => gl.getExtension("WEBGL_lose_context")?.loseContext(),
  }
}

export function startCoffeeCloud(canvas: HTMLCanvasElement, toggle: HTMLButtonElement) {
  const ctx = canvas.getContext("2d")
  if (!ctx) return

  const allBeans = cloudPoints()
  // Keep the larger beans on narrow screens so the seam remains visible.
  const compactBeans = allBeans.filter(bean => bean.size >= 7.6)
  let compact = false
  const atlas = beanAtlas()
  let layer = createBeanLayer(atlas, allBeans.length)
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)")
  let paused = false
  let frame = 0
  let last = 0
  let time = 0
  let height = 800
  let scale = 1
  let aimX = 0, aimY = 0, tiltX = 0, tiltY = 0
  let cursor: Point | undefined, previous: Point | undefined
  let pulseX = 0, pulseY = 0, pulseTime = -2

  function paint(dt = 0) {
    if (!ctx) return
    const stroke = pointerStroke(previous, cursor, dt)
    if (dt) previous = cursor
    const beans = compact ? compactBeans : allBeans
    const beanScale = compact ? .8 : .54
    const portrait = height > WIDTH * .9
    const yaw = .22 + .105 * Math.sin(time * .39) + tiltX * .18
    const pitch = -.09 + .095 * Math.sin(time * .53) - tiltY * .25
    const roll = (portrait ? .63 : .27) + .022 * Math.sin(time * .43)
    const cy = Math.cos(yaw), sy = Math.sin(yaw)
    const cx = Math.cos(pitch), sx = Math.sin(pitch)
    const cr = Math.cos(roll), sr = Math.sin(roll)
    const pulse = time - pulseTime
    const lightX = Math.sin(time * .68 - .65) * 365
    const lightY = -95 + Math.sin(time * .92) * 115

    ctx.setTransform(scale, 0, 0, scale, canvas.width / 2, canvas.height / 2)
    ctx.clearRect(-WIDTH / 2, -height / 2, WIDTH, height)
    if (layer?.lost()) layer = undefined
    const vertices = layer?.vertices
    let offset = 0
    for (const bean of beans) {
      const drift = 5 + bean.stray * 20
      const phase = bean.phase + time * (.6 + bean.spin)
      const x = bean.x + drift * Math.sin(phase)
      const y = bean.y + drift * Math.cos(phase)
      const z = bean.z + 13 * Math.sin(phase + bean.x * .014)
      const side = x * cy + z * sy
      const depth = z * cy - x * sy
      const up = y * cx - depth * sx
      const perspective = 2200 / (2200 - depth * cx - y * sx)
      let px = (side * cr - up * sr) * perspective
      let py = (side * sr + up * cr) * perspective

      const displacement = scatter(bean, px, py, stroke, dt)
      // Bound repeated swipes smoothly at 300 stage units.
      const limit = 1 / Math.sqrt(1 + displacement / (300 * 300))
      const touch = Math.min(1, Math.sqrt(displacement) * limit / 155)
      px += bean.offsetX * limit
      py += bean.offsetY * limit
      if (pulse < 1.2) {
        const ax = px - pulseX, ay = py - pulseY
        const distance = Math.sqrt(ax * ax + ay * ay) + 1
        const ring = Math.max(0, 1 - Math.abs(distance - pulse * 510) / 115)
        const wave = ring * ring * (1 - pulse / 1.2) * 60 / distance
        px += ax * wave
        py += ay * wave
      }

      const beam = Math.max(0, 1 - ((x - lightX) ** 2 + (y - lightY) ** 2) / 165000)
      const glow = .5 + .5 * Math.sin(phase * 1.3 + time + x * .01)
      const light = Math.max(.17, Math.min(1, .57 + .42 * beam + z * .004 + glow * .18 - py * .00057 + .5 * touch))
      const edge = Math.min(WIDTH / 2 - Math.abs(px), height / 2 - Math.abs(py))
      const opacity = touch ? light * Math.min(1, Math.max(0, edge / 35)) : light
      const size = bean.size * perspective * beanScale * (.58 + .53 * light + .35 * touch)
      const spin = bean.phase + time * bean.spin * .55 + touch * (2 + bean.spin * 10)
      const index = Math.floor((spin / TURN % 1 + 1) * ANGLES) % ANGLES
      if (vertices) {
        vertices[offset++] = px
        vertices[offset++] = py
        vertices[offset++] = size
        vertices[offset++] = opacity
        vertices[offset++] = index
        vertices[offset++] = bean.roast
      } else {
        ctx.globalAlpha = opacity
        ctx.drawImage(atlas, index * CELL, bean.roast * CELL, CELL, CELL, px - size / 2, py - size / 2, size, size)
      }
    }
    layer?.draw(ctx, height, beans.length)
  }

  function tick(now: number) {
    const dt = last ? Math.min((now - last) / 1000, .05) : 0
    last = now
    time += dt
    const ease = 1 - Math.exp(-dt * 5)
    tiltX += (aimX - tiltX) * ease
    tiltY += (aimY - tiltY) * ease
    aimX *= 1 - ease
    aimY *= 1 - ease
    paint(dt)
    frame = requestAnimationFrame(tick)
  }

  function syncMotion() {
    cancelAnimationFrame(frame)
    leave()
    last = 0
    toggle.hidden = reduce.matches
    toggle.toggleAttribute("data-paused", paused)
    toggle.setAttribute("aria-label", paused ? "Включить анимацию" : "Приостановить анимацию")
    if (reduce.matches) {
      allBeans.forEach(resetBean)
      tiltX = tiltY = 0
      pulseTime = -2
      paint()
    } else if (!paused && !document.hidden) {
      frame = requestAnimationFrame(tick)
    }
  }

  function resize() {
    const { clientWidth, clientHeight } = canvas
    if (!clientWidth || !clientHeight) return
    if (compact !== (clientWidth < 630)) {
      allBeans.forEach(resetBean)
      compact = clientWidth < 630
    }
    canvas.width = Math.min(2400, Math.round(clientWidth * Math.min(2, window.devicePixelRatio || 1)))
    scale = canvas.width / WIDTH
    canvas.height = Math.round(clientHeight * canvas.width / clientWidth)
    height = canvas.height / scale
    paint()
    canvas.dataset.ready = ""
  }

  function point(event: PointerEvent) {
    if (paused || reduce.matches) return
    const rect = canvas.getBoundingClientRect()
    const cursorX = ((event.clientX - rect.left) / rect.width - .5) * WIDTH
    const cursorY = ((event.clientY - rect.top) / rect.height - .5) * height
    aimX = 2 * cursorX / WIDTH
    aimY = 2 * cursorY / height
    cursor = { x: cursorX, y: cursorY }
    if (event.type === "pointerdown") {
      previous = cursor
      pulseX = cursorX
      pulseY = cursorY
      pulseTime = time
    }
  }

  function leave() {
    cursor = previous = undefined
    aimX = aimY = 0
  }

  function toggleMotion() {
    paused = !paused
    syncMotion()
  }

  resize()
  syncMotion()
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  toggle.addEventListener("click", toggleMotion)
  canvas.addEventListener("pointermove", point)
  canvas.addEventListener("pointerdown", point)
  canvas.addEventListener("pointerleave", leave)
  canvas.addEventListener("pointercancel", leave)
  reduce.addEventListener("change", syncMotion)
  document.addEventListener("visibilitychange", syncMotion)

  return () => {
    layer?.dispose()
    observer.disconnect()
    cancelAnimationFrame(frame)
    toggle.removeEventListener("click", toggleMotion)
    canvas.removeEventListener("pointermove", point)
    canvas.removeEventListener("pointerdown", point)
    canvas.removeEventListener("pointerleave", leave)
    canvas.removeEventListener("pointercancel", leave)
    reduce.removeEventListener("change", syncMotion)
    document.removeEventListener("visibilitychange", syncMotion)
  }
}
