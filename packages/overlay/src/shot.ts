// Screenshots, taken only when the reporter has turned them on and opened the
// composer. Nothing here runs otherwise, and nothing is sent until they save.
//
// The page is redrawn into a canvas (html2canvas-pro, loaded on first use from
// the review server). That misses what the browser draws itself, above all its
// form-validation bubbles, so those messages are drawn onto the image here
// from each invalid field's validationMessage.

type H2C = (el: HTMLElement, opts: Record<string, unknown>) => Promise<HTMLCanvasElement>
declare global {
  interface Window { tackHtml2canvas?: H2C }
}

const CRIMSON = '#D6293E'
// Hidden from screenshots: passwords always, plus anything the app marks.
export const EXCLUDE = 'input[type=password], .tack-exclude, [data-tack-exclude]'

let loading: Promise<H2C> | null = null
function lib(base: string): Promise<H2C> {
  if (window.tackHtml2canvas) return Promise.resolve(window.tackHtml2canvas)
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script')
    s.src = base + '/api/shot.js'
    s.async = true
    s.onload = () => (window.tackHtml2canvas ? resolve(window.tackHtml2canvas) : reject(new Error('shot.js loaded without a renderer')))
    s.onerror = () => ((loading = null), reject(new Error("couldn't load the screenshot library")))
    document.head.append(s)
  })
  return loading
}

type Rect = { x: number; y: number; w: number; h: number }
const visible = (r: DOMRect) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth
const rectOf = (el: Element): Rect | null => {
  const r = el.getBoundingClientRect()
  return visible(r) ? { x: r.left, y: r.top, w: r.width, h: r.height } : null
}

// Fields the browser currently considers invalid, with the message it would show.
export function fieldErrors(root: ParentNode = document): { el: Element; message: string }[] {
  return [...root.querySelectorAll('input, select, textarea')]
    .filter((el): el is HTMLInputElement => 'validity' in el && (el as HTMLInputElement).willValidate && !(el as HTMLInputElement).validity.valid)
    .map((el) => ({ el, message: el.validationMessage }))
    .filter((e) => e.message)
}

function label(ctx: CanvasRenderingContext2D, field: Rect, text: string) {
  ctx.font = '600 12px Inter, ui-sans-serif, system-ui, sans-serif'
  const pad = 6, h = 22
  const w = Math.min(ctx.measureText(text).width + pad * 2, innerWidth - 8)
  const x = Math.max(4, Math.min(field.x, innerWidth - w - 4))
  const below = field.y + field.h + 4
  const y = below + h < innerHeight ? below : Math.max(4, field.y - h - 4)
  ctx.fillStyle = CRIMSON
  ctx.fillRect(x, y, w, h)
  ctx.fillStyle = '#fff'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, x + pad, y + h / 2, w - pad * 2)
}

// capture returns the visible screen with the selected element outlined,
// excluded elements greyed out and browser validation messages drawn in.
export async function capture(base: string, selected: Element): Promise<Blob> {
  const h2c = await lib(base)
  const canvas = await h2c(document.body, {
    x: scrollX, y: scrollY, width: innerWidth, height: innerHeight, scale: 1,
    logging: false, useCORS: true,
    ignoreElements: (n: Element) => n.tagName === 'TACK-ROOT',
  })
  const ctx = canvas.getContext('2d')!
  for (const el of document.querySelectorAll(EXCLUDE)) {
    const r = rectOf(el)
    if (r) ((ctx.fillStyle = '#8E8A97'), ctx.fillRect(r.x, r.y, r.w, r.h))
  }
  for (const { el, message } of fieldErrors()) {
    const r = rectOf(el)
    if (!r) continue
    ctx.strokeStyle = CRIMSON
    ctx.lineWidth = 2
    ctx.strokeRect(r.x - 1, r.y - 1, r.w + 2, r.h + 2)
    label(ctx, r, message)
  }
  const sel = rectOf(selected)
  if (sel) {
    ctx.strokeStyle = CRIMSON
    ctx.lineWidth = 2
    ctx.setLineDash([6, 4])
    ctx.strokeRect(sel.x - 3, sel.y - 3, sel.w + 6, sel.h + 6)
  }
  return new Promise((resolve, reject) =>
    // WebP where the browser can encode it; Safari falls back to PNG on its own.
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('screenshot failed'))), 'image/webp', 0.8))
}
