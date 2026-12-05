import { useEffect, useRef, useState } from 'react'
import blinkMap from './mini-rig/blink.png?inline'
import smileMap from './mini-rig/smile.png?inline'
import tiltMap from './mini-rig/tilt.png?inline'
import waveMap from './mini-rig/wave.png?inline'
import './mini-mascot.css'

export type MiniMascotState = 'idle' | 'listening' | 'thinking' | 'replying'
type Pose = MiniMascotState | 'greeting'
type Movement = readonly [seconds: number, values: string, times?: string]
type Rig = { tilt: Movement; wave: Movement; blink: Movement; smile: Movement }
const maps = { blink: blinkMap, smile: smileMap, tilt: tiltMap, wave: waveMap }

// The same portrait supplies every pose. The maps move its own eyelids, lips,
// raised paw and helmet together with their surrounding skin or glass.
const blink: Movement = [5.9, '0;0;64;64;0;0', '0;.55;.57;.58;.606;1']
const motions: Record<Pose, Rig> = {
  idle: { tilt: [4.8, '0;5;0'], wave: [4.8, '0;3;0'], blink, smile: [4.8, '0;4;0'] },
  greeting: {
    tilt: [2.8, '0;-28;-18;-24;0', '0;.17;.43;.65;1'],
    wave: [2.8, '0;62;6;60;8;32;0;0', '0;.15;.28;.41;.54;.65;.80;1'],
    blink: [2.8, '2;5;5;45;3;2', '0;.15;.59;.65;.73;1'], smile: [2.8, '0;-20;-18;0'],
  },
  listening: {
    tilt: [3.8, '52;72;58;62;52'], wave: [3.8, '6;15;6'],
    blink: [4.5, '2;2;55;2;2', '0;.74;.77;.80;1'], smile: [3.8, '24;30;24'],
  },
  thinking: {
    tilt: [4.4, '-43;-67;-67;-43', '0;.30;.68;1'], wave: [4.4, '1;6;1'],
    blink: [4.4, '6;12;14;58;6;6', '0;.27;.69;.72;.76;1'], smile: [4.4, '36;50;36'],
  },
  replying: {
    tilt: [1.7, '-18;8;-5;4;-18'], wave: [2.3, '5;23;7;17;5'], blink,
    smile: [1.4, '8;51;-12;32;5;48;8', '0;.13;.29;.43;.57;.76;1'],
  },
}

const width = 530, height = 505
const fields = ['wave', 'tilt', 'smile', 'blink'] as const
const bounds = [[44, 111, 208, 269], [102, 0, 447, 273], [207, 126, 287, 184], [172, 65, 350, 154]]
type Raster = { portrait: HTMLImageElement; fields: Uint8ClampedArray[] }
const rigs = new Map<string, Promise<Raster>>()

function loadRig(portraitUrl: string) {
  const cached = rigs.get(portraitUrl)
  if (cached) return cached
  async function load(url: string) {
    const image = new Image()
    image.src = url
    await image.decode()
    return image
  }
  const rig = Promise.all([portraitUrl, ...fields.map(name => maps[name])].map(load)).then(([portrait, ...images]) => {
    const scratch = document.createElement('canvas')
    scratch.width = width; scratch.height = height
    const ctx = scratch.getContext('2d', { willReadFrequently: true })!
    return { portrait, fields: images.map(image => {
      ctx.drawImage(image, 0, 0)
      return ctx.getImageData(0, 0, width, height).data
    }) }
  })
  rigs.set(portraitUrl, rig)
  void rig.catch(() => rigs.delete(portraitUrl))
  return rig
}

function tracks(pose: Pose) {
  return fields.map(name => {
    const [period, steps, times] = motions[pose][name]
    const values = steps.split(';').map(Number)
    const keys = times?.split(';').map(Number) ?? values.map((_, i) => i / (values.length - 1))
    return (elapsed: number) => {
      const t = (elapsed % period) / period
      const i = Math.max(0, keys.findIndex(k => k > t) - 1)
      const f = (t - keys[i]) / (keys[i + 1] - keys[i])
      const eased = f * f * (3 - 2 * f)
      return values[i] + (values[i + 1] - values[i]) * eased
    }
  })
}

// Interpolate the four displacement fields first, then sample the original only
// once. At launcher size this retains the helmet's fine contour and eye highlights.
function painter(canvas: HTMLCanvasElement, source: Raster) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const w = canvas.width, h = canvas.height
  ctx.drawImage(source.portrait, 0, 0, w, h)
  const pixels = ctx.getImageData(0, 0, w, h).data
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3] / 255
    if (alpha < 1) for (let c = 0; c < 3; c++) pixels[i + c] *= alpha
  }
  const rows = Math.min(h, Math.ceil(278 * h / height))
  const output = ctx.createImageData(w, rows), buffer = output.data
  const sx = width / w, sy = height / h
  return (weights: number[]) => {
    for (let y = 0; y < rows; y++) for (let x = 0; x < w; x++) {
      let px = (x + .5) * sx - .5, py = (y + .5) * sy - .5
      for (let k = 0; k < fields.length; k++) {
        const [l, t, r, b] = bounds[k], weight = weights[k] / 255
        if (Math.abs(weight) < .001 || px <= l || py <= t || px >= r || py >= b) continue
        const ix = Math.floor(px), iy = Math.floor(py), i = (iy * width + ix) * 4, j = i + width * 4
        const fx = px - ix, fy = py - iy, a = (1-fx)*(1-fy), b1 = fx*(1-fy), c = (1-fx)*fy, d = fx*fy
        const m = source.fields[k]
        px += (a*m[i] + b1*m[i+4] + c*m[j] + d*m[j+4] - 128) * weight
        py += (a*m[i+1] + b1*m[i+5] + c*m[j+1] + d*m[j+5] - 128) * weight
      }
      px = Math.min(w-1.001, Math.max(0,(px+.5)/sx-.5)); py = Math.min(h-1.001, Math.max(0,(py+.5)/sy-.5))
      const ix = Math.floor(px), iy = Math.floor(py), i = (iy*w+ix)*4, j = i+w*4, o = (y*w+x)*4
      const fx = px-ix, fy = py-iy, a = (1-fx)*(1-fy), b1 = fx*(1-fy), c = (1-fx)*fy, d = fx*fy
      const alpha = a*pixels[i+3] + b1*pixels[i+7] + c*pixels[j+3] + d*pixels[j+7]
      buffer[o+3] = alpha
      if (alpha < 1) continue
      for (let channel = 0; channel < 3; channel++) {
        const top = i+channel, bot = j+channel
        buffer[o+channel] = (a*pixels[top]+b1*pixels[top+4]+c*pixels[bot]+d*pixels[bot+4])*255/alpha
      }
    }
    ctx.putImageData(output,0,0)
  }
}

export function MiniMascot({ state = 'idle', src = '/mascot/nailoong-astronaut.png' }: { state?: MiniMascotState; src?: string }) {
  const host = useRef<HTMLSpanElement>(null)
  const portrait = useRef<HTMLCanvasElement>(null)
  const [ready, setReady] = useState(false)
  const [greeting, setGreeting] = useState(false)
  const [still, setStill] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const pose = state === 'idle' && greeting ? 'greeting' : state
  useEffect(() => {
    const canvas = portrait.current
    if (!canvas) return
    const curves = tracks(pose), start = performance.now()
    let stopped = false, frame = 0, onScreen = true, last = -100
    let draw: ReturnType<typeof painter> | undefined
    const animate = (now: number) => {
      if (!draw || stopped || document.hidden || !onScreen) return
      if (now - last >= 1000 / 24 || still) {
        const seconds = still ? (pose === 'greeting' ? .42 : 0) : Math.max(0, (now-start)/1000)
        draw(curves.map(curve => curve(seconds)))
        last = now; setReady(true)
      }
      if (!still) frame = requestAnimationFrame(animate)
    }
    const schedule = () => { cancelAnimationFrame(frame); animate(performance.now()) }
    const observer = new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; schedule() })
    observer.observe(canvas)
    let resize: ResizeObserver | undefined
    void loadRig(src).then(source => {
      if (stopped) return
      function configure() {
        if (!canvas) return
        const pixelRatio = Math.min(2, devicePixelRatio || 1)
        canvas.width = Math.max(1, Math.min(440, Math.round(canvas.clientWidth * pixelRatio)))
        canvas.height = Math.round(canvas.width * height / width)
        draw = painter(canvas,source); last = -100; schedule()
      }
      configure(); resize = new ResizeObserver(configure); resize.observe(canvas)
    }).catch(() => { if (!stopped) setReady(false) })
    document.addEventListener('visibilitychange', schedule)
    return () => { stopped = true; cancelAnimationFrame(frame); observer.disconnect(); resize?.disconnect(); document.removeEventListener('visibilitychange', schedule) }
  }, [pose, still, src])

  useEffect(() => {
    const control = host.current?.closest('button') ?? host.current
    if (!control) return
    const hover = (event: PointerEvent) => { if (event.pointerType !== 'touch') setGreeting(true) }
    const focus = () => setGreeting(control.matches(':focus-visible'))
    const leave = () => setGreeting(control.matches(':focus-visible'))
    const blur = () => setGreeting(control.matches(':hover') && matchMedia('(hover: hover)').matches)
    control.addEventListener('pointerenter', hover)
    control.addEventListener('pointerleave', leave)
    control.addEventListener('focus', focus)
    control.addEventListener('blur', blur)
    const preference = matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setStill(preference.matches)
    preference.addEventListener('change', update)
    return () => {
      control.removeEventListener('pointerenter', hover); control.removeEventListener('pointerleave', leave)
      control.removeEventListener('focus', focus); control.removeEventListener('blur', blur)
      preference.removeEventListener('change', update)
    }
  }, [])

  return <span ref={host} className="mini-mascot" data-mascot-pose={pose} aria-hidden="true">
    <span className="mini-mascot-portrait">
      <img src={src} alt="" draggable={false} style={{ visibility: ready ? 'hidden' : undefined }} />
      <canvas ref={portrait} style={{ opacity: ready ? 1 : 0 }} />
    </span>
    {pose === 'thinking' && <span className="mini-mascot-console-light" />}
  </span>
}
