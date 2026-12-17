import { useEffect, useState, type ReactNode } from 'react'

// The inbox: every comment across projects and preview environments, read as
// a punch list (preview, then page, then comment). Served by tackserver at
// /inbox/, behind IAP; the API is /inbox/api/*.

type Status = 'open' | 'in_progress' | 'resolved' | 'wontfix'
type Project = { key: string; name: string; origins: string[]; paused: boolean }
type Env = { origin: string; open: number; total: number; latest: string }
type Reply = { id: string; body: string; created_at: string; author_name: string }
type Comment = {
  id: string
  project_key: string
  url_key: string
  full_url: string
  origin: string
  anchor: { css: string; tag: string; text: string }
  body: string
  status: Status
  author_name: string
  assignee_name: string | null
  resolved_by: string | null
  reply_count: number
  created_at: string
  replies?: Reply[]
}

const LABEL: Record<Status, string> = { open: 'Open', in_progress: 'In progress', resolved: 'Resolved', wontfix: "Won't fix" }
const ACTIONS: Record<Status, [Status, string][]> = {
  open: [['in_progress', 'Start'], ['resolved', 'Resolve'], ['wontfix', "Won't fix"]],
  in_progress: [['resolved', 'Resolve'], ['open', 'Back to open'], ['wontfix', "Won't fix"]],
  resolved: [['open', 'Reopen']],
  wontfix: [['open', 'Reopen']],
}
const SHOW = { open: 'open', done: 'resolved', all: 'all' } as const
type Show = keyof typeof SHOW
const PAGE = 100
const API = '/inbox/api'

class Unauthorized extends Error {}
async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(API + path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await r.json().catch(() => null)
  if (r.status === 401) throw new Unauthorized(data?.error?.message ?? 'not signed in')
  if (!r.ok) throw new Error(data?.error?.message ?? r.statusText)
  return data as T
}

const host = (origin: string) => origin.replace(/^https?:\/\//, '')
// pr-4597.preview.equitylist.co reads best as "pr-4597": the PR is what people know.
const envName = (origin: string) => host(origin).replace(/\.preview\.equitylist\.co$/, '')
const path = (c: Comment) => c.url_key.slice(c.origin.length) || '/'
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
function when(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`
  return day(iso)
}
const hashId = () => location.hash.match(/c=([0-9a-f-]{36})/)?.[1] ?? null
const remembered = (k: string) => localStorage.getItem('vr-inbox:' + k) ?? ''
const remember = (k: string, v: string) => localStorage.setItem('vr-inbox:' + k, v)
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`

// preview → page → comments, keeping the API's newest-first order.
function group(items: Comment[]) {
  const envs = new Map<string, Map<string, Comment[]>>()
  for (const c of items) {
    const pages = envs.get(c.origin) ?? envs.set(c.origin, new Map()).get(c.origin)!
    const p = path(c)
    pages.set(p, [...(pages.get(p) ?? []), c])
  }
  return envs
}

export function App() {
  const [me, setMe] = useState<string | null | undefined>(undefined)
  const [why, setWhy] = useState('')
  useEffect(() => {
    api<{ email: string }>('GET', '/me').then((r) => setMe(r.email), (e) => (setWhy(e.message), setMe(null)))
  }, [])
  if (me === undefined) return null
  if (me === null)
    return (
      <main className="page signin">
        <h1>Tack</h1>
        <p>You're not signed in. Open tack.equitylist.co/inbox/ with an account in the tack@equitylist.co group.</p>
        <p className="quiet">{why}</p>
      </main>
    )
  return <Inbox me={me} />
}

function Inbox({ me }: { me: string }) {
  const [projects, setProjects] = useState<Project[]>([])
  const [project, setProject] = useState(remembered('project'))
  const [envs, setEnvs] = useState<Env[]>([])
  const [origin, setOrigin] = useState('')
  const [show, setShow] = useState<Show>('open')
  const [q, setQ] = useState('')
  const [by, setBy] = useState({ author: '', url: '' })
  const [items, setItems] = useState<Comment[]>([])
  const [more, setMore] = useState(false)
  const [openId, setOpenId] = useState<string | null>(hashId())
  const [error, setError] = useState('')

  const query = (offset: number) => {
    const p = new URLSearchParams({ status: show, limit: String(PAGE), offset: String(offset) })
    if (project) p.set('project', project)
    if (origin) p.set('origin', origin)
    if (q) p.set('q', q)
    if (by.author) p.set('author', by.author)
    if (by.url) p.set('url', by.url)
    return p
  }
  async function load(offset = 0) {
    try {
      const r = await api<{ items: Comment[] }>('GET', `/comments?${query(offset)}`)
      setItems((prev) => (offset ? [...prev, ...r.items] : r.items))
      setMore(r.items.length === PAGE)
      setError('')
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const refresh = () => {
    load()
    api<{ items: Env[] }>('GET', `/environments${project ? `?project=${project}` : ''}`).then((r) => setEnvs(r.items), () => {})
  }

  useEffect(() => {
    api<{ items: Project[] }>('GET', '/projects').then((r) => setProjects(r.items), (e) => setError(e.message))
    const onHash = () => setOpenId(hashId())
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [])
  useEffect(() => {
    setOrigin('')
    remember('project', project)
  }, [project])
  useEffect(() => {
    const t = setTimeout(refresh, 250) // debounce typing in the search box
    return () => clearTimeout(t)
  }, [project, origin, show, q, by])

  const toggle = (id: string | null) => {
    const next = id === openId ? null : id
    history.replaceState(null, '', next ? `#c=${next}` : location.pathname)
    setOpenId(next)
  }
  useEffect(() => {
    if (openId) document.getElementById(`c-${openId}`)?.scrollIntoView({ block: 'nearest' })
  }, [openId, items.length])

  // J / K move through comments as they move through pins on the page; Esc closes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return
      const k = e.key.toLowerCase()
      if (k === 'escape' && openId) return toggle(openId)
      if (k !== 'j' && k !== 'k') return
      const flat = [...group(items).values()].flatMap((pages) => [...pages.values()].flat())
      const i = flat.findIndex((c) => c.id === openId)
      const next = flat[k === 'j' ? Math.min(flat.length - 1, i + 1) : Math.max(0, i - 1)]
      if (next && next.id !== openId) toggle(next.id)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [items, openId])

  const openCount = envs.reduce((n, e) => n + e.open, 0)
  const grouped = group(items)

  return (
    <main className="page">
      <header className="top">
        <h1>Tack</h1>
        {projects.length > 1 && (
          <select className="inline" value={project} onChange={(e) => setProject(e.target.value)} aria-label="Project">
            <option value="">all projects</option>
            {projects.map((p) => <option key={p.key} value={p.key}>{p.name}{p.paused ? ' (paused)' : ''}</option>)}
          </select>
        )}
        <span className="who">{me}</span>
      </header>

      <p className="summary">
        {openCount ? `${plural(openCount, 'comment')} waiting across ${plural(envs.filter((e) => e.open).length, 'preview')}.` : 'Nothing waiting.'}
      </p>

      <div className="controls">
        <p className="sentence">
          Showing{' '}
          <select className="inline" value={show} onChange={(e) => setShow(e.target.value as Show)} aria-label="Which comments">
            {(Object.keys(SHOW) as Show[]).map((k) => <option key={k} value={k}>{SHOW[k]}</option>)}
          </select>{' '}
          comments on{' '}
          <select className="inline" value={origin} onChange={(e) => setOrigin(e.target.value)} aria-label="Preview">
            <option value="">every preview</option>
            {envs.map((e) => <option key={e.origin} value={e.origin}>{envName(e.origin)}</option>)}
          </select>
          {by.author && <> by <button className="chip" onClick={() => setBy({ ...by, author: '' })} title="Remove">{by.author} ×</button></>}
          {by.url && <> on <button className="chip" onClick={() => setBy({ ...by, url: '' })} title="Remove">{by.url} ×</button></>}
        </p>
        <input className="search" type="search" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search comments" />
      </div>

      {error && <p className="error">{error}</p>}

      {[...grouped].map(([o, pages]) => (
        <section key={o} className="env">
          <h2>
            <span>{envName(o)}</span>
            <a href={o} target="_blank" rel="noreferrer" className="quiet-link">Open preview</a>
          </h2>
          {[...pages].map(([p, cs]) => (
            <div key={p} className="pagegroup">
              <h3><button className="path" onClick={() => setBy({ ...by, url: p })} title="Only this page">{p}</button></h3>
              <ol className="comments">
                {cs.map((c) => (
                  <Item key={c.id} c={c} me={me} open={c.id === openId} onToggle={() => toggle(c.id)}
                    onAuthor={(a) => setBy({ ...by, author: a })} onChange={refresh} />
                ))}
              </ol>
            </div>
          ))}
        </section>
      ))}

      {!items.length && !error && (
        <p className="empty">
          {show === 'open'
            ? 'No open comments. To leave one, open a preview, press ⌥⇧C and click the element you want to talk about.'
            : 'No comments match.'}
        </p>
      )}
      {more && <button className="more" onClick={() => load(items.length)}>Show older comments</button>}
    </main>
  )
}

function Item({ c, me, open, onToggle, onAuthor, onChange }: {
  c: Comment; me: string; open: boolean; onToggle: () => void; onAuthor: (a: string) => void; onChange: () => void
}) {
  const closed = c.status === 'resolved' || c.status === 'wontfix'
  const meta: ReactNode[] = [
    <button key="a" className="author" onClick={() => onAuthor(c.author_name)} title={`Only ${c.author_name}`}>{c.author_name}</button>,
    <time key="t" dateTime={c.created_at} title={new Date(c.created_at).toLocaleString()}>{when(c.created_at)}</time>,
  ]
  if (c.status !== 'open') meta.push(<span key="s" className={`status ${c.status}`}>{LABEL[c.status]}</span>)
  if (c.assignee_name) meta.push(<span key="as">for {c.assignee_name.split('@')[0]}</span>)
  if (c.reply_count) meta.push(<span key="r">{plural(c.reply_count, 'reply', 'replies')}</span>)

  return (
    <li id={`c-${c.id}`} className={`comment ${closed ? 'closed' : ''} ${open ? 'open' : ''}`}>
      <button className="body" onClick={onToggle} aria-expanded={open}>{c.body}</button>
      <p className="meta">{meta.map((m, i) => <span key={i}>{m}</span>)}</p>
      {open && <Detail id={c.id} me={me} onChange={onChange} />}
    </li>
  )
}

function Detail({ id, me, onChange }: { id: string; me: string; onChange: () => void }) {
  const [c, setC] = useState<Comment | null>(null)
  const [reply, setReply] = useState('')
  const [assignee, setAssignee] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    api<Comment>('GET', `/comments/${id}`).then((r) => (setC(r), setAssignee(r.assignee_name ?? '')), (e) => setError(e.message))
  }, [id])

  async function act(call: () => Promise<Comment>) {
    try {
      setC(await call())
      setError('')
      onChange()
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    }
  }
  const patch = (body: Record<string, unknown>) => act(() => api('PATCH', `/comments/${id}`, body))
  async function send() {
    if (reply.trim() && (await act(() => api('POST', `/comments/${id}/replies`, { body: reply })))) setReply('')
  }
  const saveAssignee = () => {
    if (c && assignee.trim() !== (c.assignee_name ?? '')) patch({ assignee: assignee.trim() || null })
  }

  if (!c) return <div className="detail quiet">{error || 'Loading'}</div>
  return (
    <div className="detail">
      <blockquote className="element">
        <p>{c.anchor.text || <span className="quiet">The element has no text.</span>}</p>
        <code>{c.anchor.css}</code>
      </blockquote>

      <div className="actions">
        <a className="button primary" href={`${c.full_url}#vr=${c.id}`} target="_blank" rel="noreferrer">Show on page</a>
        {ACTIONS[c.status].map(([s, label]) => (
          <button key={s} className="button" onClick={() => patch({ status: s })}>{label}</button>
        ))}
      </div>

      <p className="assign">
        <label htmlFor={`as-${id}`}>Assigned to</label>
        <input id={`as-${id}`} value={assignee} placeholder="nobody" onChange={(e) => setAssignee(e.target.value)}
          onBlur={saveAssignee} onKeyDown={(e) => e.key === 'Enter' && saveAssignee()} />
        {c.resolved_by && <span className="quiet">Closed by {c.resolved_by}.</span>}
      </p>

      {(c.replies ?? []).map((r) => (
        <div key={r.id} className="reply">
          <p className="reply-by"><b>{r.author_name}</b> <time dateTime={r.created_at}>{when(r.created_at)}</time></p>
          <p className="reply-body">{r.body}</p>
        </div>
      ))}

      <textarea value={reply} placeholder={`Reply as ${me}`} rows={2} onChange={(e) => setReply(e.target.value)}
        onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && send()} aria-label="Reply" />
      <button className="button" onClick={send} disabled={!reply.trim()}>Reply</button>
      {error && <p className="error">{error}</p>}
    </div>
  )
}
