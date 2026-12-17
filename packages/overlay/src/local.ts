// Backend-less transport: comments live in localStorage and every action is logged to the console.
// Same routes as apps/api, so switching to the real backend is just adding data-api to the script tag.
import type { Transport } from './overlay.ts'

const KEY = 'vr:comments'
const log = (msg: string, data: unknown) => console.log(`%c[tack] ${msg}`, 'color:#4f46e5;font-weight:600', data)

type Stored = Record<string, any>
const load = (): Stored[] => JSON.parse(localStorage.getItem(KEY) ?? '[]')
const save = (all: Stored[]) => localStorage.setItem(KEY, JSON.stringify(all))

export function urlKey(raw: string) {
  const u = new URL(raw)
  return u.origin + (u.pathname.length > 1 ? u.pathname.replace(/\/+$/, '') : u.pathname)
}

const withCount = (c: Stored) => ({ ...c, reply_count: c.replies.length })

export const localTransport: Transport = {
  base: '',
  async request(method, path, body?: any): Promise<any> {
    const url = new URL(path, location.origin)
    const all = load()
    const [, , , id, sub] = url.pathname.split('/') // /api/comments/:id/replies
    const find = () => {
      const c = all.find((x) => x.id === id)
      if (!c) throw new Error('comment not found')
      return c
    }

    if (method === 'GET' && !id) {
      const key = urlKey(url.searchParams.get('page_url') ?? location.href)
      return { items: all.filter((c) => c.url_key === key).map(withCount) }
    }
    if (method === 'GET') return withCount(find())

    if (method === 'POST' && !id) {
      const c = {
        id: crypto.randomUUID(),
        url_key: urlKey(body.url),
        full_url: body.url.split('#')[0],
        anchor: body.anchor,
        body: body.body,
        status: 'open',
        author_name: body.author_name || 'Anonymous',
        assignee_name: null,
        created_at: new Date().toISOString(),
        replies: [],
      }
      save([...all, c])
      log('comment created', { ...c, link: `${c.full_url}#vr=${c.id}`, element: document.querySelector(c.anchor.css) })
      return withCount(c)
    }
    if (method === 'POST' && sub === 'replies') {
      const c = find()
      const r = { id: crypto.randomUUID(), body: body.body, author_name: body.author_name || 'Anonymous', created_at: new Date().toISOString() }
      c.replies.push(r)
      save(all)
      log('reply added', { comment_id: c.id, ...r })
      return withCount(c)
    }
    if (method === 'PATCH') {
      const c = find()
      const { author_name: actor, ...changes } = body
      Object.assign(c, changes)
      if (changes.status === 'resolved' || changes.status === 'wontfix') c.resolved_by = actor || null
      save(all)
      log('comment updated', { comment_id: c.id, ...body })
      return withCount(c)
    }
    throw new Error(`unsupported ${method} ${path}`)
  },
}
