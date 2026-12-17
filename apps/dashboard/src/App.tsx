import { useEffect, useState, type ReactNode } from 'react'

type User = { id: string; name: string; email: string; avatar_url: string | null }
type Status = 'open' | 'in_progress' | 'resolved' | 'wontfix'
type Comment = {
  id: string
  url_key: string
  full_url: string
  anchor: { css: string; tag: string; text: string }
  body: string
  status: Status
  created_at: string
  author_id: string
  author_name: string
  assignee_id: string | null
  assignee_name: string | null
  reply_count: number
}
type Reply = { id: string; body: string; created_at: string; author_name: string }

const STATUSES: Status[] = ['open', 'in_progress', 'resolved', 'wontfix']
const TABS = {
  open: { label: 'Open', params: { status: 'unresolved' } },
  mine: { label: 'Assigned to me', params: { status: 'unresolved', assignee: 'me' } },
  authored: { label: 'Created by me', params: { author: 'me' } },
  resolved: { label: 'Resolved', params: { status: 'resolved,wontfix' } },
  all: { label: 'All', params: {} },
} as const
type Tab = keyof typeof TABS
const PAGE = 50

class Unauthorized extends Error {}
async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  })
  if (r.status === 401) throw new Unauthorized()
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? r.statusText)
  return r.json()
}

const fmt = (iso: string) => new Date(iso).toLocaleString()
const path = (urlKey: string) => {
  try {
    const u = new URL(urlKey)
    return u.host + u.pathname
  } catch {
    return urlKey
  }
}
const label = (s: string) => s.replace('_', ' ')
const deepLink = (c: Comment) => `${c.full_url}#vr=${c.id}`
const hashId = () => location.hash.match(/c=([0-9a-f-]{36})/)?.[1] ?? null

export function App() {
  const [me, setMe] = useState<User | null | undefined>(undefined)
  useEffect(() => {
    api<User>('GET', '/api/auth/me').then(setMe, () => setMe(null))
  }, [])
  if (me === undefined) return null
  if (me === null) return <SignIn />
  return <Inbox me={me} />
}

function SignIn() {
  return (
    <div className="signin">
      <h1>Visual Review</h1>
      <a className="btn primary" href="/api/auth/google">Sign in with Google</a>
      {location.hostname === 'localhost' && <a className="muted" href="/api/auth/dev">dev login</a>}
    </div>
  )
}

function Inbox({ me }: { me: User }) {
  const [tab, setTab] = useState<Tab>('open')
  const [q, setQ] = useState('')
  const [url, setUrl] = useState('')
  const [assignee, setAssignee] = useState('')
  const [items, setItems] = useState<Comment[]>([])
  const [more, setMore] = useState(false)
  const [users, setUsers] = useState<User[]>([])
  const [openId, setOpenId] = useState<string | null>(hashId())
  const [error, setError] = useState('')

  async function load(offset = 0) {
    const p = new URLSearchParams({ ...TABS[tab].params, order: 'desc', limit: String(PAGE), offset: String(offset) })
    if (q) p.set('q', q)
    if (url) p.set('url_contains', url)
    if (assignee && !p.has('assignee')) p.set('assignee', assignee)
    try {
      const r = await api<{ items: Comment[] }>('GET', `/api/comments?${p}`)
      setItems((prev) => (offset ? [...prev, ...r.items] : r.items))
      setMore(r.items.length === PAGE)
      setError('')
    } catch (e) {
      setError(String((e as Error).message))
    }
  }

  useEffect(() => {
    const t = setTimeout(() => load(), 250) // debounce typing in filters
    return () => clearTimeout(t)
  }, [tab, q, url, assignee])
  useEffect(() => {
    api<User[]>('GET', '/api/users').then(setUsers, () => {})
    const onHash = () => setOpenId(hashId())
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [])

  const open = (id: string | null) => {
    history.replaceState(null, '', id ? `#c=${id}` : location.pathname)
    setOpenId(id)
  }

  return (
    <div className="app">
      <header>
        <strong>Visual Review</strong>
        <span className="muted">{me.name}</span>
        <button className="link" onClick={() => api('POST', '/api/auth/logout').then(() => location.reload())}>Sign out</button>
      </header>
      <nav className="tabs">
        {(Object.keys(TABS) as Tab[]).map((k) => (
          <button key={k} className={k === tab ? 'active' : ''} onClick={() => setTab(k)}>{TABS[k].label}</button>
        ))}
      </nav>
      <div className="filters">
        <input placeholder="Search comment text" value={q} onChange={(e) => setQ(e.target.value)} />
        <input placeholder="Page URL contains" value={url} onChange={(e) => setUrl(e.target.value)} />
        {tab !== 'mine' && (
          <select value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            <option value="">Any assignee</option>
            <option value="none">Unassigned</option>
            {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        )}
      </div>
      {error && <div className="error">{error}</div>}
      <table>
        <thead>
          <tr><th>Comment</th><th>Page</th><th>Author</th><th>Assignee</th><th>Status</th><th>Replies</th><th>Created</th></tr>
        </thead>
        <tbody>
          {items.map((c) => (
            <tr key={c.id} className={c.id === openId ? 'selected' : ''} onClick={() => open(c.id)}>
              <td className="body-cell">{c.body}</td>
              <td className="muted">{path(c.url_key)}</td>
              <td>{c.author_name}</td>
              <td>{c.assignee_name ?? <span className="muted">—</span>}</td>
              <td><span className={`badge ${c.status}`}>{label(c.status)}</span></td>
              <td>{c.reply_count || ''}</td>
              <td className="muted">{fmt(c.created_at)}</td>
            </tr>
          ))}
          {!items.length && <tr><td colSpan={7} className="muted empty">No comments</td></tr>}
        </tbody>
      </table>
      {more && <button className="btn" onClick={() => load(items.length)}>Load more</button>}
      {openId && <Drawer id={openId} users={users} onClose={() => open(null)} onChange={() => load()} />}
    </div>
  )
}

function Drawer({ id, users, onClose, onChange }: { id: string; users: User[]; onClose: () => void; onChange: () => void }) {
  const [c, setC] = useState<(Comment & { replies: Reply[] }) | null>(null)
  const [reply, setReply] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    setC(null)
    api<Comment & { replies: Reply[] }>('GET', `/api/comments/${id}`).then(setC, (e) => setError(e.message))
  }, [id])

  async function patch(body: Record<string, unknown>) {
    setC(await api('PATCH', `/api/comments/${id}`, body))
    onChange()
  }
  async function send() {
    if (!reply.trim()) return
    setC(await api('POST', `/api/comments/${id}/replies`, { body: reply }))
    setReply('')
    onChange()
  }

  let content: ReactNode = <div className="muted">{error || 'Loading…'}</div>
  if (c)
    content = (
      <>
        <div className="muted">{c.author_name} · {fmt(c.created_at)}</div>
        <p className="body">{c.body}</p>
        <a className="btn primary" href={deepLink(c)} target="_blank" rel="noreferrer">Open on page ↗</a>
        <div className="grid">
          <label>Status</label>
          <select value={c.status} onChange={(e) => patch({ status: e.target.value })}>
            {STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}
          </select>
          <label>Assignee</label>
          <select value={c.assignee_id ?? ''} onChange={(e) => patch({ assignee_id: e.target.value || null })}>
            <option value="">Unassigned</option>
            {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
          <label>Page</label>
          <span className="muted wrap">{c.full_url}</span>
          <label>Element</label>
          <span className="wrap"><code>{c.anchor.css}</code>{c.anchor.text && <div className="muted">“{c.anchor.text}”</div>}</span>
        </div>
        <h4>Replies</h4>
        {c.replies.map((r) => (
          <div key={r.id} className="reply">
            <div className="muted">{r.author_name} · {fmt(r.created_at)}</div>
            <div className="body">{r.body}</div>
          </div>
        ))}
        <textarea
          value={reply}
          placeholder="Reply… (⌘/Ctrl+Enter)"
          onChange={(e) => setReply(e.target.value)}
          onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && send()}
        />
        <button className="btn primary" onClick={send}>Reply</button>
      </>
    )

  return (
    <aside className="drawer">
      <button className="close" onClick={onClose}>✕</button>
      {content}
    </aside>
  )
}
