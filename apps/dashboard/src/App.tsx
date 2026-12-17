import { useEffect, useState, type ReactNode } from 'react'

// The inbox: every comment across projects and preview environments.
// Served by tackserver at /inbox/, behind IAP; the API is /inbox/api/*.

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

const STATUSES: Status[] = ['open', 'in_progress', 'resolved', 'wontfix']
const LABEL: Record<Status, string> = { open: 'Open', in_progress: 'In progress', resolved: 'Resolved', wontfix: "Won't fix" }
const TABS = { open: 'Open', done: 'Resolved', all: 'All' } as const
type Tab = keyof typeof TABS
const PAGE = 50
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
const path = (c: Comment) => c.url_key.slice(c.origin.length) || '/'
const fmt = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const hashId = () => location.hash.match(/c=([0-9a-f-]{36})/)?.[1] ?? null
const remembered = (k: string) => localStorage.getItem('vr-inbox:' + k) ?? ''
const remember = (k: string, v: string) => localStorage.setItem('vr-inbox:' + k, v)

const COLORS = ['#6D5BD0', '#2F7FD6', '#138A7E', '#C2478F', '#B85C1E', '#4F7A28']
function Avatar({ name }: { name: string }) {
  const initials = (name.match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?'
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) | 0
  return <span className="av" style={{ background: COLORS[Math.abs(h) % COLORS.length] }}>{initials}</span>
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
      <div className="signin">
        <h1>Tack inbox</h1>
        <p className="muted">Open this through IAP. ({why})</p>
      </div>
    )
  return <Inbox me={me} />
}

function Inbox({ me }: { me: string }) {
  const [projects, setProjects] = useState<Project[]>([])
  const [project, setProject] = useState(remembered('project'))
  const [envs, setEnvs] = useState<Env[]>([])
  const [origin, setOrigin] = useState('')
  const [tab, setTab] = useState<Tab>('open')
  const [filters, setFilters] = useState({ q: '', url: '', author: '', assignee: '' })
  const [items, setItems] = useState<Comment[]>([])
  const [more, setMore] = useState(false)
  const [openId, setOpenId] = useState<string | null>(hashId())
  const [error, setError] = useState('')

  const query = (offset: number) => {
    const p = new URLSearchParams({ status: tab, limit: String(PAGE), offset: String(offset) })
    if (project) p.set('project', project)
    if (origin) p.set('origin', origin)
    for (const [k, v] of Object.entries(filters)) if (v) p.set(k, v)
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
    const t = setTimeout(refresh, 250) // debounce typing in filters
    return () => clearTimeout(t)
  }, [project, origin, tab, filters])

  const open = (id: string | null) => {
    history.replaceState(null, '', id ? `#c=${id}` : location.pathname)
    setOpenId(id)
  }
  const filter = (k: keyof typeof filters) => (e: { target: { value: string } }) => setFilters({ ...filters, [k]: e.target.value })

  return (
    <div className="app">
      <header>
        <strong>Tack</strong>
        <select value={project} onChange={(e) => setProject(e.target.value)} aria-label="Project">
          <option value="">All projects</option>
          {projects.map((p) => <option key={p.key} value={p.key}>{p.name}{p.paused ? ' (paused)' : ''}</option>)}
        </select>
        <select value={origin} onChange={(e) => setOrigin(e.target.value)} aria-label="Environment">
          <option value="">All environments</option>
          {envs.map((e) => <option key={e.origin} value={e.origin}>{host(e.origin)} · {e.open} open</option>)}
        </select>
        <span className="muted me">{me}</span>
      </header>
      <nav className="tabs">
        {(Object.keys(TABS) as Tab[]).map((k) => (
          <button key={k} className={k === tab ? 'active' : ''} onClick={() => setTab(k)}>{TABS[k]}</button>
        ))}
      </nav>
      <div className="filters">
        <input placeholder="Search comment text" value={filters.q} onChange={filter('q')} />
        <input placeholder="Page contains" value={filters.url} onChange={filter('url')} />
        <input placeholder="Author" value={filters.author} onChange={filter('author')} />
        <input placeholder="Assignee" value={filters.assignee} onChange={filter('assignee')} />
      </div>
      {error && <div className="error">{error}</div>}
      <table>
        <thead>
          <tr><th>Comment</th><th>Environment</th><th>Page</th><th>Author</th><th>Assignee</th><th>Status</th><th>Replies</th><th>Created</th></tr>
        </thead>
        <tbody>
          {items.map((c) => (
            <tr key={c.id} className={c.id === openId ? 'selected' : ''} onClick={() => open(c.id)}>
              <td className="body-cell">{c.body}</td>
              <td className="muted">{host(c.origin)}</td>
              <td className="muted">{path(c)}</td>
              <td><span className="who"><Avatar name={c.author_name} />{c.author_name}</span></td>
              <td>{c.assignee_name ?? <span className="muted">—</span>}</td>
              <td><span className={`badge ${c.status}`}>{LABEL[c.status]}</span></td>
              <td>{c.reply_count || ''}</td>
              <td className="muted">{fmt(c.created_at)}</td>
            </tr>
          ))}
          {!items.length && <tr><td colSpan={8} className="muted empty">No comments match.</td></tr>}
        </tbody>
      </table>
      {more && <button className="btn" onClick={() => load(items.length)}>Load more</button>}
      {openId && <Drawer id={openId} me={me} onClose={() => open(null)} onChange={refresh} />}
    </div>
  )
}

function Drawer({ id, me, onClose, onChange }: { id: string; me: string; onClose: () => void; onChange: () => void }) {
  const [c, setC] = useState<Comment | null>(null)
  const [reply, setReply] = useState('')
  const [assignee, setAssignee] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    setC(null)
    api<Comment>('GET', `/comments/${id}`).then((r) => (setC(r), setAssignee(r.assignee_name ?? '')), (e) => setError(e.message))
  }, [id])

  async function patch(body: Record<string, unknown>) {
    setC(await api('PATCH', `/comments/${id}`, body))
    onChange()
  }
  async function send() {
    if (!reply.trim()) return
    setC(await api('POST', `/comments/${id}/replies`, { body: reply }))
    setReply('')
    onChange()
  }
  const saveAssignee = () => {
    if (c && assignee.trim() !== (c.assignee_name ?? '')) patch({ assignee: assignee.trim() || null })
  }

  let content: ReactNode = <div className="muted">{error || 'Loading…'}</div>
  if (c)
    content = (
      <>
        <div className="who"><Avatar name={c.author_name} /><b>{c.author_name}</b><span className="muted">{fmt(c.created_at)}</span></div>
        <p className="body">{c.body}</p>
        <a className="btn primary" href={`${c.full_url}#vr=${c.id}`} target="_blank" rel="noreferrer">Open on page ↗</a>
        <div className="grid">
          <label>Status</label>
          <select value={c.status} onChange={(e) => patch({ status: e.target.value })}>
            {STATUSES.map((s) => <option key={s} value={s}>{LABEL[s]}</option>)}
          </select>
          <label>Assignee</label>
          <input value={assignee} placeholder="Name or email" onChange={(e) => setAssignee(e.target.value)}
            onBlur={saveAssignee} onKeyDown={(e) => e.key === 'Enter' && saveAssignee()} />
          {c.resolved_by && <><label>Resolved by</label><span>{c.resolved_by}</span></>}
          <label>Environment</label><span className="wrap">{host(c.origin)}</span>
          <label>Page</label><span className="muted wrap">{c.full_url}</span>
          <label>Element</label>
          <span className="wrap"><code>{c.anchor.css}</code>{c.anchor.text && <div className="muted">“{c.anchor.text}”</div>}</span>
        </div>
        <h4>Replies</h4>
        {(c.replies ?? []).map((r) => (
          <div key={r.id} className="reply">
            <div className="who"><Avatar name={r.author_name} /><b>{r.author_name}</b><span className="muted">{fmt(r.created_at)}</span></div>
            <div className="body">{r.body}</div>
          </div>
        ))}
        <textarea value={reply} placeholder={`Reply as ${me} (⌘/Ctrl+Enter)`} onChange={(e) => setReply(e.target.value)}
          onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && send()} />
        <button className="btn primary" onClick={send}>Reply</button>
      </>
    )

  return (
    <aside className="drawer">
      <button className="close" onClick={onClose} aria-label="Close">✕</button>
      {content}
    </aside>
  )
}
