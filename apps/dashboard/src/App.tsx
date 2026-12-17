import { useEffect, useRef, useState, type ReactNode } from 'react'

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
const EMPTY: Record<Tab, string> = {
  open: 'Nothing open here. Comments left with the Review button on a preview page show up in this list.',
  done: 'No resolved comments yet.',
  all: 'No comments yet. On a preview page, press ⌥⇧C and click any element to leave one.',
}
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
// pr-4597.preview.equitylist.co reads best as "pr-4597": the PR is what people know.
const envName = (origin: string) => host(origin).replace(/\.preview\.equitylist\.co$/, '')
const path = (c: Comment) => c.url_key.slice(c.origin.length) || '/'
const fmt = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
function ago(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d`
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}
const hashId = () => location.hash.match(/c=([0-9a-f-]{36})/)?.[1] ?? null
const remembered = (k: string) => localStorage.getItem('vr-inbox:' + k) ?? ''
const remember = (k: string, v: string) => localStorage.setItem('vr-inbox:' + k, v)
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))

const COLORS = ['#5B4FB8', '#2A6FB8', '#127A70', '#A8407D', '#9C531F', '#47702A']
function Avatar({ name, size = 22 }: { name: string; size?: number }) {
  const initials = (name.match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?'
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) | 0
  return (
    <span className="av" style={{ background: COLORS[Math.abs(h) % COLORS.length], width: size, height: size, fontSize: Math.round(size * 0.42) }} aria-hidden>
      {initials}
    </span>
  )
}

const Mark = () => (
  <svg className="mark" viewBox="0 0 20 20" aria-hidden>
    <circle cx="10" cy="8" r="6" />
    <path d="M10 14v5" />
  </svg>
)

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
        <Mark />
        <h1>Tack inbox</h1>
        <p>Open https://tack.equitylist.co/inbox/ and sign in with an account in the tack@equitylist.co group.</p>
        <p className="mute">Server said: {why}</p>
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
  const [showFilters, setShowFilters] = useState(false)
  const [items, setItems] = useState<Comment[]>([])
  const [more, setMore] = useState(false)
  const [openId, setOpenId] = useState<string | null>(hashId())
  const [error, setError] = useState('')
  const listRef = useRef<HTMLUListElement>(null)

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

  // J / K walk the queue, as they walk pins in the overlay. Esc closes the detail.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return
      const k = e.key.toLowerCase()
      if (k === 'escape') return open(null)
      if (k !== 'j' && k !== 'k') return
      const i = items.findIndex((c) => c.id === openId)
      const next = items[k === 'j' ? Math.min(items.length - 1, i + 1) : Math.max(0, i - 1)]
      if (next) {
        open(next.id)
        listRef.current?.querySelector(`[data-id="${next.id}"]`)?.scrollIntoView({ block: 'nearest' })
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [items, openId])

  const filter = (k: keyof typeof filters) => (e: { target: { value: string } }) => setFilters({ ...filters, [k]: e.target.value })
  const extraFilters = [filters.url, filters.author, filters.assignee].filter(Boolean).length
  const allOpen = envs.reduce((n, e) => n + e.open, 0)

  return (
    <div className={`app ${openId ? 'has-detail' : ''}`}>
      <aside className="rail">
        <div className="brand"><Mark /><span>Tack</span></div>
        {projects.length > 1 && (
          <select className="project" value={project} onChange={(e) => setProject(e.target.value)} aria-label="Project">
            <option value="">All projects</option>
            {projects.map((p) => <option key={p.key} value={p.key}>{p.name}{p.paused ? ' (paused)' : ''}</option>)}
          </select>
        )}
        {projects.length === 1 && <div className="project-name">{projects[0]!.name}</div>}
        <h2>Environments</h2>
        <ul className="envs">
          <li>
            <button className={origin === '' ? 'on' : ''} onClick={() => setOrigin('')}>
              <span>All environments</span><span className="count">{allOpen || ''}</span>
            </button>
          </li>
          {envs.map((e) => (
            <li key={e.origin}>
              <button className={origin === e.origin ? 'on' : ''} onClick={() => setOrigin(e.origin)} title={host(e.origin)}>
                <span>{envName(e.origin)}</span><span className="count">{e.open || ''}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="me"><Avatar name={me} size={24} /><span>{me}</span></div>
      </aside>

      <section className="queue">
        <div className="queue-head">
          <div className="tabs" role="tablist">
            {(Object.keys(TABS) as Tab[]).map((k) => (
              <button key={k} role="tab" aria-selected={k === tab} className={k === tab ? 'on' : ''} onClick={() => setTab(k)}>{TABS[k]}</button>
            ))}
          </div>
          <div className="search">
            <input placeholder="Search comments" value={filters.q} onChange={filter('q')} aria-label="Search comments" />
            <button className={`filter-toggle ${showFilters || extraFilters ? 'on' : ''}`} onClick={() => setShowFilters(!showFilters)} aria-expanded={showFilters}>
              Filters{extraFilters ? ` (${extraFilters})` : ''}
            </button>
          </div>
          {showFilters && (
            <div className="more-filters">
              <input placeholder="Page contains" value={filters.url} onChange={filter('url')} aria-label="Page contains" />
              <input placeholder="Author" value={filters.author} onChange={filter('author')} aria-label="Author" />
              <input placeholder="Assignee" value={filters.assignee} onChange={filter('assignee')} aria-label="Assignee" />
            </div>
          )}
        </div>
        {error && <div className="error">{error}</div>}
        <ul className="items" ref={listRef}>
          {items.map((c) => (
            <li key={c.id} data-id={c.id}>
              <button className={`item ${c.id === openId ? 'on' : ''}`} onClick={() => open(c.id)}>
                <span className={`pin ${c.status}`} title={LABEL[c.status]} />
                <span className="item-body">{c.body}</span>
                <span className="item-where"><b>{envName(c.origin)}</b><span>{path(c)}</span></span>
                <span className="item-meta">
                  <Avatar name={c.author_name} size={18} />
                  <span>{c.author_name}</span>
                  {c.status !== 'open' && <span className={`tag ${c.status}`}>{LABEL[c.status]}</span>}
                  {c.assignee_name && <span className="assignee" title={`Assigned to ${c.assignee_name}`}>for {c.assignee_name.split('@')[0]}</span>}
                  <span className="spacer" />
                  {c.reply_count > 0 && <span className="replies">{c.reply_count} {c.reply_count === 1 ? 'reply' : 'replies'}</span>}
                  <time dateTime={c.created_at} title={fmt(c.created_at)}>{ago(c.created_at)}</time>
                </span>
              </button>
            </li>
          ))}
          {!items.length && !error && <li className="empty">{EMPTY[tab]}</li>}
        </ul>
        {more && <button className="load-more" onClick={() => load(items.length)}>Show more</button>}
        <p className="keys"><kbd>J</kbd><kbd>K</kbd> next, previous <kbd>Esc</kbd> close</p>
      </section>

      <section className="detail">
        {openId ? <Detail key={openId} id={openId} me={me} onClose={() => open(null)} onChange={refresh} /> : (
          <div className="detail-empty">
            <Mark />
            <p>Pick a comment to see the element it's pinned to, its replies and its status.</p>
          </div>
        )}
      </section>
    </div>
  )
}

function Detail({ id, me, onClose, onChange }: { id: string; me: string; onClose: () => void; onChange: () => void }) {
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

  let content: ReactNode = <div className="mute pad">{error || 'Loading…'}</div>
  if (c)
    content = (
      <>
        <div className="status-bar">
          <div className="segs" role="radiogroup" aria-label="Status">
            {STATUSES.map((s) => (
              <button key={s} role="radio" aria-checked={c.status === s} className={`seg ${s} ${c.status === s ? 'on' : ''}`}
                onClick={() => c.status !== s && patch({ status: s })}>
                <span className={`pin ${s}`} />{LABEL[s]}
              </button>
            ))}
          </div>
          <button className="close" onClick={onClose} aria-label="Close">×</button>
        </div>

        <div className="thread">
          <header className="author">
            <Avatar name={c.author_name} size={32} />
            <div><b>{c.author_name}</b><time dateTime={c.created_at}>{fmt(c.created_at)}</time></div>
          </header>
          <p className="body">{c.body}</p>

          <figure className="element">
            <span className="element-tag">{`<${c.anchor.tag || 'element'}>`}</span>
            {c.anchor.text ? <blockquote>{c.anchor.text}</blockquote> : <blockquote className="mute">This element has no text</blockquote>}
            <figcaption><code>{c.anchor.css}</code></figcaption>
          </figure>

          <div className="where">
            <span className="url" title={c.full_url}><b>{envName(c.origin)}</b>{path(c)}</span>
            <a className="open-page" href={`${c.full_url}#vr=${c.id}`} target="_blank" rel="noreferrer">Open on page</a>
          </div>

          <dl className="facts">
            <dt>Assignee</dt>
            <dd>
              <input value={assignee} placeholder="Add a name or email" onChange={(e) => setAssignee(e.target.value)}
                onBlur={saveAssignee} onKeyDown={(e) => e.key === 'Enter' && saveAssignee()} aria-label="Assignee" />
            </dd>
            {c.resolved_by && <><dt>Closed by</dt><dd>{c.resolved_by}</dd></>}
          </dl>

          {(c.replies ?? []).length > 0 && (
            <div className="replies-list">
              {(c.replies ?? []).map((r) => (
                <article key={r.id} className="reply">
                  <Avatar name={r.author_name} size={24} />
                  <div>
                    <div className="reply-head"><b>{r.author_name}</b><time dateTime={r.created_at}>{fmt(r.created_at)}</time></div>
                    <p>{r.body}</p>
                  </div>
                </article>
              ))}
            </div>
          )}
          {error && <div className="error">{error}</div>}
        </div>

        <div className="composer">
          <textarea value={reply} placeholder={`Reply as ${me}`} onChange={(e) => setReply(e.target.value)}
            onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && send()} aria-label="Reply" rows={2} />
          <div className="composer-row">
            <span className="mute"><kbd>⌘</kbd><kbd>Enter</kbd> sends</span>
            <button className="send" onClick={send} disabled={!reply.trim()}>Reply</button>
          </div>
        </div>
      </>
    )

  return <div className="detail-inner">{content}</div>
}
