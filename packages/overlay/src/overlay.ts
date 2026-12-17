import { getAnchor, findAnchor, normText, type Anchor } from './anchor.ts'
import { capture } from './shot.ts'

export interface Transport {
  base: string // API/dashboard origin, used for "open in dashboard" links ('' = no backend)
  request<T = any>(method: string, path: string, body?: unknown): Promise<T>
  // Present only with a review server: local mode has nowhere to keep images.
  upload?(path: string, file: Blob): Promise<void>
}
// The review server refused this page (unknown project, origin not allowed, paused).
// The message is the server's, shown in the dock as-is.
export class AccessError extends Error {}

export type Mode = 'commenter' | 'reviewer'
type Status = 'open' | 'in_progress' | 'resolved' | 'wontfix'
type Comment = {
  id: string
  body: string
  status: Status
  anchor: Anchor
  author_name: string
  reply_count: number
  created_at: string
}
type Reply = { id: string; body: string; author_name: string; created_at: string }

const STATUSES: Status[] = ['open', 'in_progress', 'resolved', 'wontfix']
const STATUS_LABEL: Record<Status, string> = { open: 'Open', in_progress: 'In progress', resolved: 'Resolved', wontfix: "Won't fix" }
const isDone = (s: Status) => s === 'resolved' || s === 'wontfix'
const MODE_KEY = 'vr:mode'
const NAME_KEY = 'vr:name' // alias shown on comments; no accounts
const SHOT_KEY = 'vr:shot' // '1' when this person has screenshots turned on (off by default)

// Redline: review marks are crimson so they never read as part of the (indigo) app.
const STYLE = `
:host { all: initial }
* { box-sizing: border-box; margin: 0; font-family: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  font-size: 13px; line-height: 1.45; -webkit-font-smoothing: antialiased; }
[hidden] { display: none !important }
button { all: unset; box-sizing: border-box; cursor: pointer; font: inherit; display: inline-flex; align-items: center; gap: 6px; }
button:focus-visible, select:focus-visible, a:focus-visible { outline: 2px solid #D6293E; outline-offset: 2px; }
button[disabled] { opacity: .5; cursor: default }
a.b { display: inline-flex; align-items: center; gap: 6px; text-decoration: none; box-sizing: border-box }
.ic { display: inline-flex; width: 14px; height: 14px; flex: none }
.ic svg { width: 100%; height: 100% }

/* ---- hover marking ---- */
.hl { position: fixed; left: 0; top: 0; pointer-events: none; display: none; border-radius: 3px }
.hl.m { border: 1px dashed rgba(214,41,62,.55); background: rgba(214,41,62,.04) }
.hl.c { border: 1.5px solid #D6293E; background: rgba(214,41,62,.09) }
.tip { position: fixed; display: none; pointer-events: none; background: #D6293E; color: #fff; border-radius: 6px;
  padding: 3px 8px; font-size: 11.5px; white-space: nowrap; box-shadow: 0 4px 12px -4px rgba(214,41,62,.6) }
.tip b { font-weight: 600 } .tip span { opacity: .82; margin-left: 6px; font-variant-numeric: tabular-nums }
.sel { position: fixed; pointer-events: none; border: 2px solid #D6293E; border-radius: 5px; background: rgba(214,41,62,.05);
  box-shadow: 0 0 0 4px rgba(214,41,62,.12) }

/* ---- margin-note leader line ---- */
.leader { position: fixed; inset: 0; width: 100vw; height: 100vh; pointer-events: none; overflow: visible }
.leader path { fill: none; stroke: #D6293E; stroke-width: 1.5; stroke-dasharray: 4 3 }
.leader circle { fill: #D6293E }

/* ---- pins ---- */
.pin { position: fixed; left: 0; top: 0; width: 22px; height: 22px; border-radius: 50%; justify-content: center;
  background: #D6293E; color: #fff; font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums;
  box-shadow: 0 0 0 2px #fff, 0 3px 8px rgba(30,28,36,.35); transition: box-shadow .15s }
.pin:hover { box-shadow: 0 0 0 2px #fff, 0 0 0 5px rgba(214,41,62,.25), 0 3px 8px rgba(30,28,36,.35) }
.pin.progress { background: #C27100 }
.pin.done { background: #1F8456 }
.pin.detached { background: #8E8A97 }
.pin.active { box-shadow: 0 0 0 2px #fff, 0 0 0 6px rgba(214,41,62,.3), 0 3px 8px rgba(30,28,36,.35) }
.pin.new .n { animation: drop .35s cubic-bezier(.2,1.6,.4,1) }
@keyframes drop { from { transform: scale(.3) } to { transform: scale(1) } }

/* ---- dock ---- */
.dock { position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%); display: flex; align-items: center; gap: 4px;
  background: #24212C; color: #E8E6ED; padding: 5px; border-radius: 14px; white-space: nowrap;
  box-shadow: 0 1px 0 rgba(255,255,255,.06) inset, 0 12px 32px -10px rgba(20,18,26,.55), 0 2px 6px rgba(20,18,26,.25) }
.dock .b { height: 32px; padding: 0 10px; border-radius: 9px; color: #E8E6ED; font-weight: 500 }
.dock .b:hover { background: #35313F }
.dock .b.icon { width: 32px; padding: 0; justify-content: center; color: #A8A3B3 }
.dock .b.icon:hover { color: #fff }
.dock .b.red { background: #D6293E; color: #fff } .dock .b.red:hover { background: #C11F33 }
.dock .b.on { background: #F4F3F7; color: #24212C }
.dock .sep { width: 1px; height: 18px; background: #3E3A49; margin: 0 4px }
.dock .q { color: #A8A3B3; padding: 0 6px 0 8px }
.dock .err { color: #FF9AA6; padding: 0 8px; font-size: 12px }
.dock input { all: unset; box-sizing: border-box; height: 32px; width: 200px; padding: 0 11px; border-radius: 9px; background: #35313F;
  color: #fff; font-size: 13px; transition: box-shadow .12s }
.dock input::placeholder { color: #8E899A }
.dock input:focus { box-shadow: 0 0 0 2px #D6293E }
.dock .me { padding: 0 4px; height: 32px; border-radius: 9px } .dock .me:hover { background: #35313F }
.dock .me .av { width: 24px; height: 24px; font-size: 10px; box-shadow: 0 0 0 2px #24212C }
.launch { height: 34px; padding: 0 12px 0 11px; border-radius: 11px; color: #fff; font-weight: 600 }
.launch .dot { width: 8px; height: 8px; border-radius: 50%; background: #D6293E; box-shadow: 0 0 0 3px rgba(214,41,62,.25) }
.seg { display: flex; background: #35313F; border-radius: 10px; padding: 2px }
.seg button { height: 28px; padding: 0 11px; border-radius: 8px; color: #B9B4C4; font-weight: 500 }
.seg button:hover { color: #fff }
.seg button.on { background: #F4F3F7; color: #24212C }
.count { min-width: 18px; height: 18px; padding: 0 5px; border-radius: 9px; background: #D6293E; color: #fff;
  font-size: 11px; font-weight: 600; display: inline-flex; align-items: center; justify-content: center; font-variant-numeric: tabular-nums }
.count.zero { background: #46414F; color: #B9B4C4 }

/* keycaps */
.k { display: inline-flex; align-items: center; justify-content: center; min-width: 18px; height: 18px; padding: 0 5px;
  border-radius: 5px; font-size: 10.5px; font-weight: 600; line-height: 1; background: rgba(255,255,255,.1); color: #CFCAD8 }
.b.on .k, .b.red .k { background: rgba(255,255,255,.22); color: inherit }
.seg .k { display: none }
.card .k { background: #F2F1F5; color: #5E5A68; box-shadow: inset 0 -1px 0 #DCD9E3 }

/* hint strip + confirmations */
.hints { position: fixed; left: 50%; bottom: 66px; transform: translateX(-50%); display: flex; gap: 14px; align-items: center;
  background: rgba(36,33,44,.9); backdrop-filter: blur(6px); color: #CFCAD8; padding: 6px 12px; border-radius: 10px; font-size: 12px; white-space: nowrap }
.hints .k { margin-right: 5px }
.hints.toast { color: #fff; font-weight: 500 }
.hints.toast .ic { color: #6EE7A8 }

/* ---- cards ---- */
.card { position: fixed; width: 340px; background: #fff; color: #1E1C24; border-radius: 12px; border: 1px solid #E8E6ED;
  box-shadow: 0 1px 2px rgba(30,28,36,.06), 0 18px 40px -14px rgba(30,28,36,.32); animation: pop .14s ease-out }
@keyframes pop { from { opacity: 0; transform: translateY(4px) scale(.985) } }
.panel { right: 18px; top: 18px; max-height: calc(100vh - 120px); display: flex; flex-direction: column; overflow: hidden }
.scroll { overflow: auto; padding: 0 16px 14px }
.head { display: flex; align-items: center; gap: 8px; padding: 12px 12px 10px 16px }
.head .title { font-size: 14px; font-weight: 600; margin-right: auto }
.head .muted { color: #76727F; font-weight: 450 }
.card .b { height: 30px; padding: 0 11px; border-radius: 8px; font-weight: 500; color: #1E1C24 }
.card .b:hover { background: #F2F1F5 }
.card .b.icon { width: 28px; height: 28px; padding: 0; justify-content: center; color: #76727F }
.card .b.icon:hover { color: #1E1C24 }
.card .b.red { background: #D6293E; color: #fff } .card .b.red:hover { background: #C11F33 }
.card .b.line { box-shadow: inset 0 0 0 1px #E1DEE7 }
.card .b.line:hover { background: #F7F6F9 }
textarea { display: block; width: 100%; min-height: 64px; max-height: 220px; resize: none; border: 1px solid #E1DEE7; border-radius: 9px;
  padding: 9px 11px; font-size: 13.5px; color: #1E1C24; background: #fff; outline: none; transition: border-color .12s, box-shadow .12s }
textarea:focus { border-color: #D6293E; box-shadow: 0 0 0 3px rgba(214,41,62,.12) }
textarea::placeholder { color: #A29EAB }
.foot { display: flex; align-items: center; gap: 6px; padding: 10px 12px 12px 16px }
.foot .hint { color: #8E8A97; font-size: 12px; margin-right: auto; display: flex; gap: 4px; align-items: center }

/* composer */
.pop .ctx { display: flex; align-items: center; gap: 8px; padding: 12px 16px 10px; color: #76727F; font-size: 12px }
.pop .ctx b { color: #D6293E; font-weight: 600 }
.pop .ctx span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.pop textarea { margin: 0 16px; width: calc(100% - 32px) }

/* composer: screenshot */
.shotrow { display: flex; align-items: center; gap: 10px; margin: 10px 16px 0; font-size: 12px; color: #76727F }
.shotrow label { display: inline-flex; align-items: center; gap: 6px; cursor: pointer }
.shotrow input { accent-color: #D6293E; margin: 0 }
.thumb { position: relative; display: inline-block; line-height: 0 }
.thumb img { width: 96px; height: 60px; object-fit: cover; object-position: top left; border: 1px solid #E8E6ED; border-radius: 6px }
.card .thumb .b, .thumb .b { position: absolute; height: 18px; border-radius: 50%; top: -7px; right: -7px; width: 18px; height: 18px; border-radius: 50%; background: #1E1C24; color: #fff;
  font-size: 11px; line-height: 18px; justify-content: center; padding: 0 }
.card .thumb .b:hover { background: #D6293E }

/* thread */
.num { width: 22px; height: 22px; border-radius: 50%; background: #D6293E; color: #fff; font-size: 11px; font-weight: 600;
  display: inline-flex; align-items: center; justify-content: center; flex: none; font-variant-numeric: tabular-nums }
.num.progress { background: #C27100 } .num.done { background: #1F8456 } .num.detached { background: #8E8A97 }
.pill { display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 9px; border-radius: 12px; background: #F2F1F5; font-size: 12px; font-weight: 500 }
.pill i, .opt i { width: 7px; height: 7px; border-radius: 50%; background: #D6293E; display: inline-block }
.st-in_progress i { background: #C27100 } .st-resolved i { background: #1F8456 } .st-wontfix i { background: #8E8A97 }
select.pill { appearance: none; border: 0; padding-right: 22px; cursor: pointer; color: #1E1C24;
  background: #F2F1F5 url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 16 16'%3E%3Cpath d='M4 6l4 4 4-4' fill='none' stroke='%2376727F' stroke-width='2'/%3E%3C/svg%3E") no-repeat right 8px center }
.msg { display: grid; grid-template-columns: 28px 1fr; gap: 10px; padding: 12px 0 }
.msg + .msg { border-top: 1px solid #F0EEF3 }
.av { width: 28px; height: 28px; border-radius: 50%; color: #fff; font-size: 11px; font-weight: 600; display: flex; align-items: center; justify-content: center }
.who { display: flex; align-items: baseline; gap: 8px }
.who b { font-weight: 600 }
.who time { color: #8E8A97; font-size: 12px }
.text { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 13.5px; margin-top: 2px }
.warn { display: flex; gap: 8px; align-items: flex-start; background: #FFF6E5; color: #8A5200; border-radius: 8px; padding: 8px 10px; font-size: 12px; margin-top: 4px }
.replybox { padding: 0 16px }
.replybox textarea { min-height: 44px }

/* list */
.filters { display: flex; gap: 2px; background: #F2F1F5; border-radius: 9px; padding: 2px; margin: 0 16px 8px }
.filters button { flex: 1; justify-content: center; height: 26px; border-radius: 7px; color: #76727F; font-weight: 500; font-size: 12px }
.filters button.on { background: #fff; color: #1E1C24; box-shadow: 0 1px 2px rgba(30,28,36,.12) }
.item { display: grid; grid-template-columns: 22px 1fr; gap: 10px; width: 100%; padding: 10px 8px; border-radius: 9px; align-items: start }
.item:hover { background: #F7F6F9 }
.item .text { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; margin: 0 }
.item .sub { display: flex; gap: 10px; color: #8E8A97; font-size: 12px; margin-top: 3px }
.item .sub .miss { color: #8A5200 }
.empty { color: #76727F; padding: 18px 8px 12px; text-align: center }
.empty .k { margin: 0 2px }

/* shortcuts */
.group { padding: 4px 0 8px }
.group h4 { font-size: 12px; font-weight: 600; color: #76727F; margin: 6px 0 4px }
.sc { display: flex; justify-content: space-between; align-items: center; padding: 5px 0; gap: 12px }
.sc .keys { display: flex; gap: 3px }

@media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important } }
`

const ICONS: Record<string, string> = {
  x: '<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>',
  plus: '<path d="M8 3.5v9M3.5 8h9"/>',
  up: '<path d="M4.5 10l3.5-3.5L11.5 10"/>',
  down: '<path d="M4.5 6l3.5 3.5L11.5 6"/>',
  link: '<path d="M7 9.2a2.6 2.6 0 0 0 3.7 0l2-2a2.6 2.6 0 0 0-3.7-3.7l-.6.6M9 6.8a2.6 2.6 0 0 0-3.7 0l-2 2a2.6 2.6 0 0 0 3.7 3.7l.6-.6"/>',
  check: '<path d="M3.5 8.5l3 3 6-7"/>',
  undo: '<path d="M5.5 4L3 6.5 5.5 9M3 6.5h6.5a3.5 3.5 0 0 1 0 7H7"/>',
  alert: '<path d="M8 5v3.5M8 11v.01"/><circle cx="8" cy="8" r="6"/>',
  ext: '<path d="M9.5 3H13v3.5M13 3L7.5 8.5M11 9.5V13H3V5h3.5"/>',
}
function icon(name: string) {
  const s = document.createElement('span')
  s.className = 'ic'
  s.innerHTML = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`
  return s
}

function h(tag: string, props: Record<string, any> = {}, ...kids: (Node | string | null | false | undefined)[]) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (v === false || v == null) continue
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k === 'value') (el as HTMLInputElement).value = v
    else el.setAttribute(k, v === true ? '' : v)
  }
  for (const k of kids) if (k) el.append(k)
  return el
}

const fill = (el: Element, ...kids: (Node | string | null | false | undefined)[]) =>
  el.replaceChildren(...(kids.filter(Boolean) as (Node | string)[]))

const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
const MOD = MAC ? '⌘' : 'Ctrl'
const ALT = MAC ? '⌥' : 'Alt'
const SHIFT = MAC ? '⇧' : 'Shift'
const key = (k: string) => h('kbd', { class: 'k' }, k)
const keys = (...ks: string[]) => h('span', { class: 'keys' }, ...ks.map(key))

function ago(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 45) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)}m ago`
  if (s < 86400) return `${Math.round(s / 3600)}h ago`
  if (s < 7 * 86400) return `${Math.round(s / 86400)}d ago`
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

const AVATAR_COLORS = ['#6D5BD0', '#2F7FD6', '#138A7E', '#C2478F', '#B85C1E', '#4F7A28']
function avatar(name: string) {
  const initials = (name.match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?'
  let hash = 0
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) | 0
  return h('div', { class: 'av', style: `background:${AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length]}` }, initials)
}

// Human name for what's being commented on: "Row", "Button", … plus its text.
const KIND: Record<string, string> = {
  tr: 'Row', td: 'Cell', th: 'Column header', table: 'Table', button: 'Button', a: 'Link', img: 'Image', svg: 'Icon',
  input: 'Field', textarea: 'Field', select: 'Dropdown', label: 'Label', p: 'Text', li: 'List item', ul: 'List', ol: 'List',
  h1: 'Heading', h2: 'Heading', h3: 'Heading', h4: 'Heading', h5: 'Heading', h6: 'Heading', nav: 'Navigation', form: 'Form',
}
const kindOf = (tag: string) => KIND[tag] ?? `<${tag}>`

const stClass = (c: Comment, detached: boolean) =>
  detached ? 'detached' : c.status === 'in_progress' ? 'progress' : isDone(c.status) ? 'done' : ''

export function mount(t: Transport) {
  // script tag included twice: mount once per page
  if (document.querySelector('tack-root')) return null

  const host = document.createElement('tack-root')
  // Own top-level stacking context: stays above the app's z-indexed headers/modals, takes no layout space.
  host.style.cssText = 'all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;display:block'
  document.documentElement.appendChild(host)
  const root = host.attachShadow({ mode: 'closed' })
  root.innerHTML = `<style>${STYLE}</style>
    <div class="hl m"></div><div class="hl c"></div><div class="tip"></div>
    <div class="sel" hidden></div>
    <svg class="leader" hidden><path></path><circle r="3"></circle></svg>
    <div class="pins"></div>
    <div class="card pop" role="dialog" aria-label="New comment" hidden></div>
    <div class="card panel" role="dialog" hidden></div>
    <div class="hints" aria-live="polite" hidden></div>
    <div class="dock" role="toolbar" aria-label="Tack"></div>`
  const $ = <T extends Element = HTMLElement>(s: string) => root.querySelector(s) as unknown as T
  const [hlM, hlC, tip, selBox, pinsEl, pop, panel, hints, dock] =
    ['.hl.m', '.hl.c', '.tip', '.sel', '.pins', '.pop', '.panel', '.hints', '.dock'].map((s) => $(s))
  const leader = $<SVGSVGElement>('.leader')
  const leaderPath = leader.querySelector('path')!
  const leaderDot = leader.querySelector('circle')!

  let active = false
  let mode: Mode | null = (localStorage.getItem(MODE_KEY) as Mode) || null
  let picking = false
  let hovered: Element | null = null
  let comments: Comment[] = []
  const found = new Map<string, Element | null>()
  let openId: string | null = null
  let pendingScroll: string | null = null
  let error = ''
  let showList = false
  let showHelp = false
  let listFilter: 'open' | 'done' | 'all' = 'open'
  let justCreated: string | null = null
  let myName = localStorage.getItem(NAME_KEY) ?? ''
  let askingName = false

  const pageKey = () => location.origin + location.pathname + location.search
  const isOurs = (e: Event) => e.composedPath().includes(host)
  const numberOf = (id: string) => comments.findIndex((c) => c.id === id) + 1

  // ---------- dock ----------
  function renderDock() {
    if (!active) {
      fill(dock, h('button', { class: 'launch', title: 'Start reviewing this page', onclick: () => setActive(true) },
        h('span', { class: 'dot' }), 'Review', key(`${ALT}${SHIFT}C`)))
      return
    }
    const off = h('button', { class: 'b icon', title: 'Turn off (Esc)', 'aria-label': 'Turn off review', onclick: () => setActive(false) }, icon('x'))
    if (!myName || askingName) {
      const input = h('input', { value: myName, placeholder: 'e.g. Priya (QA)', maxlength: '40', 'aria-label': 'Your name' }) as HTMLInputElement
      const save = () => {
        const v = input.value.trim()
        if (!v) return input.focus()
        myName = v
        localStorage.setItem(NAME_KEY, v)
        askingName = false
        renderDock()
      }
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') save()
        else if (e.key === 'Escape' && myName) ((askingName = false), renderDock())
        e.stopPropagation()
      })
      fill(dock, off, h('span', { class: 'sep' }),
        h('span', { class: 'q' }, myName ? 'Change your name' : 'What should we call you?'),
        input,
        h('button', { class: 'b red', onclick: save }, myName ? 'Save' : 'Continue'))
      setTimeout(() => input.focus())
      return
    }
    if (!mode) {
      fill(dock, off, h('span', { class: 'sep' }), h('span', { class: 'q' }, 'How are you reviewing?'),
        h('button', { class: 'b red', onclick: () => setMode('commenter') }, 'Leave comments'),
        h('button', { class: 'b', onclick: () => setMode('reviewer') }, 'Triage comments'))
      return
    }
    const open = comments.filter((c) => !isDone(c.status)).length
    fill(dock,
      off,
      h('button', { class: 'b me', title: `Commenting as ${myName}. Click to change.`, 'aria-label': `Commenting as ${myName}, change name`,
        onclick: () => ((askingName = true), stopPick(), renderDock()) }, avatar(myName)),
      h('span', { class: 'sep' }),
      h('div', { class: 'seg', role: 'radiogroup', title: 'Switch with M' },
        h('button', { class: mode === 'commenter' ? 'on' : '', role: 'radio', 'aria-checked': String(mode === 'commenter'), onclick: () => setMode('commenter') }, 'Commenter'),
        h('button', { class: mode === 'reviewer' ? 'on' : '', role: 'radio', 'aria-checked': String(mode === 'reviewer'), onclick: () => setMode('reviewer') }, 'Reviewer')),
      mode === 'commenter' && (picking
        ? h('button', { class: 'b on', onclick: stopPick }, 'Cancel', key('Esc'))
        : h('button', { class: 'b red', onclick: startPick }, icon('plus'), 'Comment', key('C'))),
      h('button', { class: 'b' + (showList ? ' on' : ''), onclick: toggleList, 'aria-label': `${open} open comments` },
        h('span', { class: 'count' + (open ? '' : ' zero') }, String(open)), open === 1 ? 'comment' : 'comments', key('L')),
      h('button', { class: 'b icon' + (showHelp ? ' on' : ''), title: 'Keyboard shortcuts (?)', 'aria-label': 'Keyboard shortcuts', onclick: toggleHelp }, '?'),
      error && h('span', { class: 'err' }, error),
    )
  }

  function setMode(m: Mode) {
    mode = m
    localStorage.setItem(MODE_KEY, m)
    if (m === 'reviewer') stopPick()
    renderDock()
    if (openId) openThread(openId)
  }

  function setActive(on: boolean) {
    active = on
    if (on) document.addEventListener('keydown', onShortcut, true)
    else document.removeEventListener('keydown', onShortcut, true)
    if (on) {
      load()
      requestAnimationFrame(tick)
      observer.observe(document.body, { childList: true, subtree: true, characterData: true })
    } else {
      stopPick()
      closePanel()
      observer.disconnect()
      comments = []
      renderPins()
    }
    renderDock()
  }

  // ---------- data ----------
  async function load() {
    try {
      const r = await t.request<{ items: Comment[] }>('GET', `/api/comments?page_url=${encodeURIComponent(location.href)}&limit=500`)
      comments = r.items
      error = ''
    } catch (e) {
      comments = []
      error = e instanceof AccessError ? e.message : "Couldn't load comments"
    }
    resolveAll()
    renderPins()
    renderDock()
    if (showList) renderList()
    openFromHash()
  }

  function resolveAll(onlyMissing = false) {
    for (const c of comments) {
      const cur = found.get(c.id)
      if (onlyMissing && cur && cur.isConnected) continue
      found.set(c.id, findAnchor(document, c.anchor))
    }
  }

  // SPA content often renders after load: retry anchors on DOM changes (throttled)
  let mutTimer = 0
  const observer = new MutationObserver(() => {
    if (mutTimer) return
    mutTimer = window.setTimeout(() => {
      mutTimer = 0
      resolveAll(true)
      renderPins()
      if (pendingScroll) scrollToComment(pendingScroll)
    }, 400)
  })

  // URL changes (SPA navigation): polling catches pushState/replaceState without patching history.
  let lastPage = pageKey()
  setInterval(() => {
    if (pageKey() !== lastPage) {
      lastPage = pageKey()
      closePanel()
      if (active) load()
    }
  }, 700)
  window.addEventListener('hashchange', openFromHash)

  // ---------- pins ----------
  const visible = () => (active ? comments.filter((c) => !isDone(c.status) || c.id === openId) : [])

  function renderPins() {
    pinsEl.replaceChildren(
      ...visible().map((c) => {
        const cls = ['pin', stClass(c, !found.get(c.id)), c.id === openId ? 'active' : '', c.id === justCreated ? 'new' : '']
        return h('button', {
          class: cls.join(' '), 'data-id': c.id, title: `${c.author_name}: ${c.body.slice(0, 80)}`,
          'aria-label': `Comment ${numberOf(c.id)} by ${c.author_name}`, onclick: () => openThread(c.id),
        }, h('span', { class: 'n' }, String(numberOf(c.id))))
      }),
    )
    justCreated = null
  }

  // ---------- hint strip (context keys, or a short confirmation) ----------
  let hintKey = ''
  let toastMsg = ''
  let toastTimer = 0
  function toast(msg: string) {
    toastMsg = msg
    hintKey = ''
    clearTimeout(toastTimer)
    toastTimer = window.setTimeout(() => ((toastMsg = ''), (hintKey = '')), 1800)
  }

  function renderHints() {
    const typingReply = !!openId && (root as ShadowRoot).activeElement?.tagName === 'TEXTAREA'
    const state = toastMsg ? 'toast:' + toastMsg : !active || !mode ? '' :
      picking && !pop.hidden ? 'compose' :
      picking ? 'pick' :
      typingReply ? 'reply' :
      openId ? 'thread' : showList ? 'list' : showHelp ? 'help' : mode
    if (state === hintKey) return
    hintKey = state
    hints.classList.toggle('toast', !!toastMsg)
    if (toastMsg) {
      fill(hints, icon('check'), toastMsg)
      hints.hidden = false
      return
    }
    const H: Record<string, [string, string][]> = {
      compose: [[`${MOD}↵`, 'Save'], ['Esc', 'Cancel']],
      pick: [['↑', 'Bigger'], ['↓', 'Smaller'], ['← →', 'Neighbour'], ['Enter', 'Select'], ['Esc', 'Cancel']],
      reply: [[`${MOD}↵`, 'Send reply'], ['Esc', 'Leave box']],
      thread: [['J', 'Next'], ['K', 'Previous'], ['R', 'Reply'], ['Esc', 'Close']],
      list: [['J', 'Open first'], ['Esc', 'Close']],
      help: [['Esc', 'Close']],
      commenter: [['C', 'Comment on something'], ['J', 'Browse comments'], ['?', 'All shortcuts']],
      reviewer: [['J', 'Browse comments'], ['L', 'List'], ['M', 'Switch to commenting'], ['?', 'All shortcuts']],
    }
    const items = H[state] ?? []
    fill(hints, ...items.map(([k, d]) => h('span', {}, key(k), d)))
    hints.hidden = !items.length
  }

  // ---------- frame loop: pins, selection, leader line ----------
  function tick() {
    renderHints()
    if (!active) {
      leader.setAttribute('hidden', '')
      return
    }
    for (const pin of Array.from(pinsEl.children) as HTMLElement[]) {
      const c = comments.find((x) => x.id === pin.dataset.id)
      if (!c) continue
      const el = found.get(c.id)
      let x: number, y: number
      if (el && el.isConnected) {
        const r = el.getBoundingClientRect()
        pin.hidden = r.width === 0 && r.height === 0 // display:none / collapsed
        x = r.right
        y = r.top + Math.min(r.height / 2, 16)
      } else {
        x = c.anchor.rect.x + c.anchor.rect.w - scrollX
        y = c.anchor.rect.y - scrollY
      }
      x = Math.min(Math.max(x - 11, 4), innerWidth - 26)
      y = Math.min(Math.max(y - 11, 4), innerHeight - 26)
      pin.style.transform = `translate(${x}px, ${y}px)`
    }

    const sel = openId ? found.get(openId) : null
    const selShown = !!sel && sel.isConnected && !picking
    if (selShown) {
      const r = sel!.getBoundingClientRect()
      Object.assign(selBox.style, { left: r.left - 3 + 'px', top: r.top - 3 + 'px', width: r.width + 6 + 'px', height: r.height + 6 + 'px' })
    }
    selBox.hidden = !selShown

    // Margin note: dashed crimson curve from the element to its open thread.
    let drawn = false
    if (selShown && !panel.hidden) {
      const r = sel!.getBoundingClientRect()
      const p = panel.getBoundingClientRect()
      // start on the element, just left of the panel (wide rows run underneath it)
      const x1 = Math.max(r.left + 8, Math.min(r.right - 6, p.left - 56))
      const y1 = r.top + Math.min(r.height / 2, 18)
      let d = ''
      if (y1 > p.bottom + 16) {
        // element below the panel: rise to the panel's bottom edge
        const x2 = p.left + 28, y2 = p.bottom + 1
        d = `M${x1} ${y1} C${x1} ${y1 - (y1 - y2) * 0.6} ${x2} ${y2 + (y1 - y2) * 0.5} ${x2} ${y2}`
      } else if (p.left - x1 > 24) {
        const x2 = p.left - 1, y2 = Math.min(Math.max(y1, p.top + 24), p.bottom - 24)
        const mid = x1 + (x2 - x1) * 0.55
        d = `M${x1} ${y1} C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`
      }
      if (d && y1 > 0 && y1 < innerHeight) {
        leaderPath.setAttribute('d', d)
        leaderDot.setAttribute('cx', String(x1))
        leaderDot.setAttribute('cy', String(y1))
        drawn = true
      }
    }
    drawn ? leader.removeAttribute('hidden') : leader.setAttribute('hidden', '')
    requestAnimationFrame(tick)
  }

  // ---------- picking ----------
  const BLOCK = ['mousedown', 'mouseup', 'pointerdown', 'pointerup']
  const block = (e: Event) => {
    if (isOurs(e)) return
    e.preventDefault()
    e.stopPropagation()
  }

  function startPick() {
    closePanel()
    picking = true
    depth = 0
    pointEl = null
    document.addEventListener('mousemove', onMove, true)
    document.addEventListener('click', onClick, true)
    document.addEventListener('keydown', onKey, true)
    BLOCK.forEach((ev) => document.addEventListener(ev, block, true))
    document.documentElement.style.cursor = 'crosshair'
    renderDock()
  }

  function stopPick() {
    picking = false
    hovered = null
    document.removeEventListener('mousemove', onMove, true)
    document.removeEventListener('click', onClick, true)
    document.removeEventListener('keydown', onKey, true)
    BLOCK.forEach((ev) => document.removeEventListener(ev, block, true))
    document.documentElement.style.cursor = ''
    hideBoxes()
    pop.hidden = true
    renderDock()
  }

  // Hover picks the deepest element; `depth` = how many levels ↑ the user went. It sticks, so after
  // ↑ from a <td> to its <tr>, hovering other rows highlights whole rows.
  let pointEl: Element | null = null
  let depth = 0
  let keyLock: { x: number; y: number } | null = null // after an arrow key, ignore small mouse jitter
  let mouse = { x: 0, y: 0 }
  const usable = (el: Element | null) =>
    el && el !== host && el !== document.documentElement && el !== document.head && el !== document.body ? el : null
  const ancestor = (el: Element, n: number) => {
    let cur = el
    for (let i = 0; i < n; i++) {
      const p = usable(cur.parentElement)
      if (!p) break
      cur = p
    }
    return cur
  }

  function onMove(e: MouseEvent) {
    mouse = { x: e.clientX, y: e.clientY }
    if (isOurs(e) || !pop.hidden) return
    if (keyLock && Math.hypot(e.clientX - keyLock.x, e.clientY - keyLock.y) < 12) return
    keyLock = null
    const el = usable(document.elementFromPoint(e.clientX, e.clientY))
    if (!el || el === pointEl) return
    pointEl = el
    hovered = ancestor(el, depth)
    drawBox(hovered)
  }

  function onClick(e: MouseEvent) {
    if (isOurs(e)) return
    e.preventDefault()
    e.stopPropagation()
    if (hovered && pop.hidden) openComposer(hovered)
  }

  // ↑ parent, ↓ back down (or first child), ←/→ siblings, Enter select, Esc cancel
  function onKey(e: KeyboardEvent) {
    const done = () => (e.preventDefault(), e.stopImmediatePropagation())
    if (e.key === 'Escape') {
      done()
      return pop.hidden ? stopPick() : ((pop.hidden = true), undefined)
    }
    if (isOurs(e) || !pop.hidden || !hovered) return
    let next: Element | null = null
    if (e.key === 'ArrowUp') {
      next = usable(hovered.parentElement)
      if (next) depth++
    } else if (e.key === 'ArrowDown') {
      if (depth > 0 && pointEl) next = ancestor(pointEl, --depth)
      else next = usable(hovered.firstElementChild)
    } else if (e.key === 'ArrowLeft') next = usable(hovered.previousElementSibling)
    else if (e.key === 'ArrowRight') next = usable(hovered.nextElementSibling)
    else if (e.key === 'Enter') {
      done()
      return openComposer(hovered)
    } else return
    done()
    if (!next) return
    keyLock = { ...mouse }
    hovered = next
    drawBox(next)
    next.scrollIntoView({ block: 'nearest' })
  }

  function drawBox(el: Element) {
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    const n = (k: string) => parseFloat(cs.getPropertyValue(k)) || 0
    const place = (s: HTMLElement, l: number, tp: number, w: number, ht: number) =>
      Object.assign(s.style, { left: l + 'px', top: tp + 'px', width: Math.max(w, 0) + 'px', height: Math.max(ht, 0) + 'px', display: 'block' })
    const ml = n('margin-left'), mt = n('margin-top'), mr = n('margin-right'), mb = n('margin-bottom')
    place(hlM, r.left - ml, r.top - mt, r.width + ml + mr, r.height + mt + mb)
    hlM.style.display = ml || mt || mr || mb ? 'block' : 'none'
    place(hlC, r.left, r.top, r.width, r.height)
    const tag = el.tagName.toLowerCase()
    fill(tip, h('b', {}, kindOf(tag)), h('span', {}, `${Math.round(r.width)} × ${Math.round(r.height)}`))
    const above = r.top - 28 > 4
    Object.assign(tip.style, { left: Math.min(Math.max(r.left, 4), innerWidth - 160) + 'px', top: (above ? r.top - 28 : r.bottom + 6) + 'px', display: 'block' })
  }

  function hideBoxes() {
    for (const s of [hlM, hlC, tip]) s.style.display = 'none'
  }

  function positionNear(card: HTMLElement, el: Element) {
    const r = el.getBoundingClientRect()
    const height = card.offsetHeight || 190
    const top = r.bottom + 10 + height > innerHeight - 90 ? Math.max(r.top - height - 10, 10) : r.bottom + 10
    Object.assign(card.style, { left: Math.min(Math.max(r.left, 10), innerWidth - 352) + 'px', top: top + 'px' })
  }

  const autoGrow = (ta: HTMLTextAreaElement) => ta.addEventListener('input', () => {
    ta.style.height = 'auto'
    ta.style.height = ta.scrollHeight + 2 + 'px'
  })

  function openComposer(el: Element) {
    const tag = el.tagName.toLowerCase()
    // innerText keeps the rendered spacing between cells ("Merideth Kuhn DDS Terminated"), textContent doesn't
    const snippet = ((el as HTMLElement).innerText ?? normText(el)).replace(/\s+/g, ' ').trim().slice(0, 120)
    const ta = h('textarea', { placeholder: "What's wrong here?", 'aria-label': 'Comment' }) as HTMLTextAreaElement
    autoGrow(ta)
    const save = async () => {
      const body = ta.value.trim()
      if (!body) return ta.focus()
      saveBtn.setAttribute('disabled', '')
      try {
        const c = await t.request<Comment>('POST', '/api/comments', { url: location.href, anchor: getAnchor(el), body, author_name: myName })
        let note = 'Comment added'
        if (shot && t.upload) {
          try {
            await t.upload(`/api/comments/${c.id}/screenshot`, shot)
            note = 'Comment added with screenshot'
          } catch {
            note = "Comment added, but the screenshot didn't upload"
          }
        }
        stopPick()
        justCreated = c.id
        await load()
        openThread(c.id)
        toast(note)
      } catch (e) {
        saveBtn.removeAttribute('disabled')
        error = e instanceof AccessError ? e.message : "Couldn't save. Try again."
        renderDock()
      }
    }
    ta.addEventListener('keydown', (e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && save())
    const saveBtn = h('button', { class: 'b red', onclick: save }, 'Comment')

    // Screenshot: off unless this person turned it on. Taken now, while the
    // page still shows what they are commenting on; shown before it is sent.
    let shot: Blob | null = null
    const shotRow = h('div', { class: 'shotrow' })
    const renderShot = (state: 'off' | 'taking' | 'ready' | 'failed') => {
      const box = h('input', { type: 'checkbox', checked: state !== 'off' }) as HTMLInputElement
      box.addEventListener('change', () => {
        localStorage.setItem(SHOT_KEY, box.checked ? '1' : '0')
        box.checked ? take() : ((shot = null), renderShot('off'))
      })
      const extra = state === 'taking' ? h('span', {}, 'Taking screenshot…')
        : state === 'failed' ? h('span', {}, "Couldn't take a screenshot")
        : state === 'ready' && shot ? h('span', { class: 'thumb' },
            h('img', { src: URL.createObjectURL(shot), alt: 'Screenshot to attach' }),
            h('button', { class: 'b', title: 'Remove screenshot', 'aria-label': 'Remove screenshot',
              onclick: () => ((shot = null), renderShot('off')) }, '×'))
        : null
      fill(shotRow, h('label', {}, box, 'Screenshot'), extra)
    }
    const take = async () => {
      renderShot('taking')
      try {
        shot = await capture(t.base, el)
        renderShot('ready')
      } catch {
        shot = null
        renderShot('failed')
      }
    }
    if (t.upload) localStorage.getItem(SHOT_KEY) === '1' ? take() : renderShot('off')

    fill(pop,
      h('div', { class: 'ctx' }, h('b', {}, kindOf(tag)), snippet && h('span', {}, snippet)),
      ta,
      t.upload && shotRow,
      h('div', { class: 'foot' },
        h('span', { class: 'hint' }, key(`${MOD}↵`), 'to save'),
        h('button', { class: 'b', onclick: () => ((pop.hidden = true), undefined) }, 'Cancel'),
        saveBtn))
    pop.hidden = false
    positionNear(pop, el)
    ta.focus()
  }

  // ---------- panel: thread / list / shortcuts ----------
  function closePanel() {
    openId = null
    showList = false
    showHelp = false
    panel.hidden = true
    renderPins()
    renderDock()
  }

  function head(title: Node | string, ...extra: (Node | false | null)[]) {
    return h('div', { class: 'head' }, typeof title === 'string' ? h('span', { class: 'title' }, title) : title, ...extra,
      h('button', { class: 'b icon', title: 'Close (Esc)', 'aria-label': 'Close', onclick: closePanel }, icon('x')))
  }

  function toggleList() {
    if (showList) return closePanel()
    openId = null
    showList = true
    showHelp = false
    renderList()
    renderPins()
    renderDock()
  }

  function renderList() {
    const counts = { open: comments.filter((c) => !isDone(c.status)).length, done: comments.filter((c) => isDone(c.status)).length, all: comments.length }
    const list = comments.filter((c) => listFilter === 'all' || (listFilter === 'done') === isDone(c.status))
    const tab = (f: typeof listFilter, label: string) =>
      h('button', { class: listFilter === f ? 'on' : '', onclick: () => ((listFilter = f), renderList()) }, `${label} ${counts[f]}`)
    const empty =
      listFilter === 'open' && mode === 'commenter' ? h('div', { class: 'empty' }, 'Nothing open on this page. Press ', key('C'), ' to comment on something.') :
      listFilter === 'open' ? h('div', { class: 'empty' }, 'Nothing open on this page.') :
      listFilter === 'done' ? h('div', { class: 'empty' }, 'No resolved comments yet.') :
      h('div', { class: 'empty' }, 'No comments on this page yet.')
    fill(panel,
      head(h('span', { class: 'title' }, 'This page')),
      h('div', { class: 'filters', role: 'tablist' }, tab('open', 'Open'), tab('done', 'Resolved'), tab('all', 'All')),
      h('div', { class: 'scroll' },
        ...list.map((c) => {
          const detached = !found.get(c.id)
          return h('button', { class: 'item', onclick: () => openThread(c.id, true) },
            h('span', { class: 'num ' + stClass(c, detached) }, String(numberOf(c.id))),
            h('span', {},
              h('span', { class: 'text' }, c.body),
              h('span', { class: 'sub' },
                h('span', {}, c.author_name), h('span', {}, ago(c.created_at)),
                c.reply_count ? h('span', {}, c.reply_count === 1 ? '1 reply' : `${c.reply_count} replies`) : null,
                detached ? h('span', { class: 'miss' }, 'Element missing') : null)))
        }),
        list.length ? null : empty))
    panel.setAttribute('aria-label', 'Comments on this page')
    panel.hidden = false
  }

  async function openThread(id: string, scroll = false) {
    openId = id
    showList = false
    showHelp = false
    renderPins()
    renderDock()
    if (scroll) scrollToComment(id)
    let data: Comment & { replies: Reply[] }
    try {
      data = await t.request('GET', `/api/comments/${id}`)
    } catch {
      error = "Couldn't open that comment"
      return renderDock()
    }
    if (openId !== id) return
    const idx = comments.findIndex((c) => c.id === id)
    if (idx >= 0) comments[idx] = { ...comments[idx], ...data }
    const detached = !found.get(id)

    const setStatus = async (status: Status, msg: string) => {
      await t.request('PATCH', `/api/comments/${id}`, { status, author_name: myName })
      await load()
      openThread(id)
      toast(msg)
    }

    const ta = h('textarea', { placeholder: 'Reply…', 'aria-label': 'Reply' }) as HTMLTextAreaElement
    autoGrow(ta)
    const reply = async () => {
      const body = ta.value.trim()
      if (!body) return ta.focus()
      await t.request('POST', `/api/comments/${id}/replies`, { body, author_name: myName })
      await openThread(id)
      toast('Reply sent')
    }
    ta.addEventListener('keydown', (e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && reply())

    let status: Node
    if (mode === 'reviewer') {
      const s = h('select', { class: 'pill', 'aria-label': 'Status', onchange: (e: Event) => {
        const v = (e.target as HTMLSelectElement).value as Status
        setStatus(v, `Marked ${STATUS_LABEL[v].toLowerCase()}`)
      } }) as HTMLSelectElement
      for (const st of STATUSES) s.append(h('option', { value: st, selected: st === data.status }, STATUS_LABEL[st]))
      s.value = data.status
      status = s
    } else status = h('span', { class: 'pill st-' + data.status }, h('i'), STATUS_LABEL[data.status])

    const copy = h('button', { class: 'b', title: 'Copy a link that opens this comment' }, icon('link'), 'Copy link')
    copy.addEventListener('click', async () => {
      await navigator.clipboard.writeText(`${location.href.split('#')[0]}#vr=${id}`)
      fill(copy, icon('check'), 'Copied')
      toast('Link copied')
      setTimeout(() => fill(copy, icon('link'), 'Copy link'), 1500)
    })

    const resolve = mode === 'reviewer' && (isDone(data.status)
      ? h('button', { class: 'b line', onclick: () => setStatus('open', 'Reopened') }, icon('undo'), 'Reopen')
      : h('button', { class: 'b line', onclick: () => setStatus('resolved', 'Resolved') }, icon('check'), 'Resolve'))

    const msg = (name: string, time: string, text: string) =>
      h('div', { class: 'msg' }, avatar(name),
        h('div', {}, h('div', { class: 'who' }, h('b', {}, name), h('time', { datetime: time, title: new Date(time).toLocaleString() }, ago(time))),
          h('div', { class: 'text' }, text)))

    fill(panel,
      head(h('span', { class: 'num ' + stClass(data, detached) }, String(idx + 1)),
        h('span', { style: 'margin-right:auto' }, status),
        comments.length > 1 && h('button', { class: 'b icon', title: 'Previous (K)', 'aria-label': 'Previous comment', onclick: () => step(-1) }, icon('up')),
        comments.length > 1 && h('button', { class: 'b icon', title: 'Next (J)', 'aria-label': 'Next comment', onclick: () => step(1) }, icon('down'))),
      h('div', { class: 'scroll' },
        detached && h('div', { class: 'warn' }, icon('alert'), "This element isn't on the page any more. The comment is pinned where it used to be."),
        msg(data.author_name, data.created_at, data.body),
        ...(data.replies ?? []).map((r) => msg(r.author_name, r.created_at, r.body))),
      h('div', { class: 'replybox' }, ta),
      h('div', { class: 'foot' },
        copy,
        t.base && h('a', { class: 'b', href: `${t.base}/inbox/#c=${id}`, target: '_blank', rel: 'noreferrer' }, icon('ext'), 'Inbox'),
        h('span', { style: 'margin-left:auto' }),
        resolve,
        h('button', { class: 'b red', title: `${MOD}+Enter`, onclick: reply }, 'Reply')))
    panel.setAttribute('aria-label', `Comment ${idx + 1}`)
    panel.hidden = false
  }

  function scrollToComment(id: string) {
    const el = found.get(id)
    if (el && el.isConnected) {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' })
      pendingScroll = null
    } else pendingScroll = id
  }

  // deep link: page#vr=<commentId> (from dashboard / "Copy link")
  function openFromHash() {
    const m = location.hash.match(/vr=([0-9a-f-]{36})/)
    if (!m || openId === m[1]) return
    if (!active) {
      if (!mode) mode = 'reviewer'
      return setActive(true) // load() calls back into openFromHash
    }
    if (comments.some((c) => c.id === m[1])) openThread(m[1], true)
  }

  const FIELD = /^(INPUT|TEXTAREA|SELECT)$/
  // Our fields live in a *closed* shadow root: from document-level listeners composedPath() stops at the
  // host, so ask the shadow root what's focused instead.
  const ourField = () => {
    const a = (root as ShadowRoot).activeElement as HTMLElement | null
    return a && FIELD.test(a.tagName) ? a : null
  }
  const typing = (e: Event) => {
    if (isOurs(e)) return !!ourField()
    const el = e.composedPath()[0]
    return el instanceof HTMLElement && (el.isContentEditable || FIELD.test(el.tagName))
  }

  function step(dir: 1 | -1) {
    if (!comments.length) return
    const i = comments.findIndex((c) => c.id === openId)
    const next = comments[(i < 0 ? (dir === 1 ? 0 : comments.length - 1) : (i + dir + comments.length) % comments.length)]
    openThread(next.id, true)
  }

  // While off, the only key listened for is ⌥⇧C, and every other key returns at
  // once. The full shortcut set is attached on activation and removed on
  // deactivation. Keystrokes are never sent anywhere. (A key listener plus
  // network calls is what antivirus heuristics flag; see llm/README.md.)
  // Capture phase so a handled key doesn't also trigger the app's own shortcuts.
  document.addEventListener('keydown', (e) => {
    if (!(e.altKey && e.shiftKey && e.code === 'KeyC')) return
    e.preventDefault()
    e.stopImmediatePropagation()
    if (!active) setActive(true)
    else if (mode === 'commenter') picking ? stopPick() : startPick()
    else setActive(false)
  }, true)

  function onShortcut(e: KeyboardEvent) {
    const done = () => (e.preventDefault(), e.stopImmediatePropagation())
    if (!active || picking || e.metaKey || e.ctrlKey || e.altKey) return
    if (typing(e)) {
      // Esc in our own text box: leave the box
      if (e.key === 'Escape' && isOurs(e) && !askingName) ourField()?.blur()
      return
    }
    if (e.key === 'Escape') {
      done()
      if (!panel.hidden) closePanel()
      else setActive(false)
      return
    }
    if (!mode) return
    switch (e.key.toLowerCase()) {
      case 'c': if (mode === 'commenter') startPick(); else return; break
      case 'l': toggleList(); break
      case 'm': setMode(mode === 'commenter' ? 'reviewer' : 'commenter'); break
      case 'j': step(1); break
      case 'k': step(-1); break
      case 'r': if (openId) (panel.querySelector('textarea') as HTMLTextAreaElement | null)?.focus(); else return; break
      case '?': toggleHelp(); break
      default: return
    }
    done()
  }

  const SHORTCUTS: [string, [string[], string][]][] = [
    ['Anywhere', [[[ALT, SHIFT, 'C'], 'Turn on, or start commenting'], [['C'], 'Comment on something'], [['J'], 'Next comment'], [['K'], 'Previous comment'],
      [['L'], 'List comments on this page'], [['M'], 'Switch commenter / reviewer'], [['Esc'], 'Close, or turn off'], [['?'], 'This list']]],
    ['While picking', [[['↑'], 'Select the bigger container'], [['↓'], 'Go back to a smaller part'], [['←', '→'], 'Neighbouring element'], [['Enter'], 'Comment on it']]],
    ['In a comment', [[[MOD, '↵'], 'Save comment or send reply'], [['R'], 'Jump to the reply box']]],
  ]
  function toggleHelp() {
    if (showHelp) return closePanel()
    openId = null
    showList = false
    showHelp = true
    fill(panel,
      head('Keyboard shortcuts'),
      h('div', { class: 'scroll' },
        ...SHORTCUTS.map(([group, rows]) => h('div', { class: 'group' }, h('h4', {}, group),
          ...rows.map(([ks, d]) => h('div', { class: 'sc' }, h('span', {}, d), keys(...ks)))))))
    panel.setAttribute('aria-label', 'Keyboard shortcuts')
    panel.hidden = false
    renderPins()
    renderDock()
  }

  renderDock()
  if (location.hash.includes('vr=')) openFromHash()
  return { toggle: () => setActive(!active), setMode }
}
