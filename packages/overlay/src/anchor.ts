// Element anchoring: store several locators so a comment can find its element again
// after the DOM changes between deploys.

export type Anchor = {
  css: string
  xpath: string
  tag: string
  classes: string[]
  text: string
  stable: boolean // element itself had a unique id / test attribute; trust css even if text changed
  rect: { x: number; y: number; w: number; h: number } // page coords at creation (fallback position)
  viewport: { w: number; h: number }
}

const TEST_ATTRS = ['data-testid', 'data-test', 'data-qa', 'data-cy']

const esc = (s: string) =>
  (globalThis as any).CSS?.escape ? CSS.escape(s) : s.replace(/[^\w-]/g, (c) => '\\' + c)

export const normText = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 120)

// ids that look generated (React useId ":r1:", long digit runs) change between renders: skip them
const usableId = (id: string) => id && !/[:]|\d{4,}/.test(id)

function uniqueToken(el: Element): string | null {
  const doc = el.ownerDocument
  const unique = (sel: string) => {
    try {
      return doc.querySelectorAll(sel).length === 1 ? sel : null
    } catch {
      return null
    }
  }
  if (usableId(el.id)) {
    const s = unique(`#${esc(el.id)}`)
    if (s) return s
  }
  for (const a of TEST_ATTRS) {
    const v = el.getAttribute(a)
    if (v) {
      const s = unique(`[${a}="${v.replace(/"/g, '\\"')}"]`)
      if (s) return s
    }
  }
  return null
}

export function cssSelector(el: Element): string {
  const parts: string[] = []
  let cur: Element | null = el
  while (cur && cur !== el.ownerDocument.documentElement) {
    const token = uniqueToken(cur)
    if (token) {
      parts.unshift(token)
      break
    }
    const tag = cur.tagName.toLowerCase()
    const parent: Element | null = cur.parentElement
    if (!parent || tag === 'body') {
      parts.unshift(tag)
      break
    }
    const same = Array.from(parent.children).filter((c) => c.tagName === cur!.tagName)
    parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(cur) + 1})` : tag)
    cur = parent
  }
  return parts.join(' > ')
}

export function xpath(el: Element): string {
  const parts: string[] = []
  for (let cur: Element | null = el; cur; cur = cur.parentElement) {
    const tag = cur.tagName.toLowerCase()
    const same = cur.parentElement
      ? Array.from(cur.parentElement.children).filter((c) => c.tagName === cur!.tagName)
      : [cur]
    parts.unshift(same.length > 1 ? `${tag}[${same.indexOf(cur) + 1}]` : tag)
  }
  return '/' + parts.join('/')
}

export function getAnchor(el: Element): Anchor {
  const win = el.ownerDocument.defaultView!
  const r = el.getBoundingClientRect()
  return {
    css: cssSelector(el),
    xpath: xpath(el),
    tag: el.tagName.toLowerCase(),
    classes: Array.from(el.classList),
    text: normText(el),
    stable: uniqueToken(el) !== null,
    rect: { x: r.left + win.scrollX, y: r.top + win.scrollY, w: r.width, h: r.height },
    viewport: { w: win.innerWidth, h: win.innerHeight },
  }
}

// Re-find order: css (+text check) -> xpath (+text check) -> text search within same tag.
// Returns null when nothing matches: caller shows the comment as "detached".
export function findAnchor(doc: Document, a: Anchor): Element | null {
  const matches = (el: Element | null): el is Element =>
    !!el && el.tagName.toLowerCase() === a.tag && (!a.text || normText(el) === a.text)

  let byCss: Element | null = null
  try {
    byCss = doc.querySelector(a.css)
  } catch {}
  if (byCss && a.stable && byCss.tagName.toLowerCase() === a.tag) return byCss
  if (matches(byCss)) return byCss

  let byXpath: Element | null = null
  try {
    byXpath = doc.evaluate(a.xpath, doc, null, 9 /* FIRST_ORDERED_NODE_TYPE */, null)
      .singleNodeValue as Element | null
  } catch {}
  if (matches(byXpath)) return byXpath

  // ponytail: linear scan over same-tag elements, fine for app pages; index by text if pages get huge
  if (a.text) {
    const hits = Array.from(doc.querySelectorAll(a.tag)).filter(matches)
    if (hits.length === 1) return hits[0]
    if (hits.length > 1) {
      // several identical-text candidates: prefer one carrying the same classes
      return hits.find((h) => a.classes.every((c) => h.classList.contains(c))) ?? hits[0]
    }
  }
  return null
}
