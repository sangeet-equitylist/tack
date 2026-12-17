import { test, expect, beforeAll, afterAll } from 'bun:test'
import type { Server } from 'bun'

// Throwaway DB on the local Postgres: createdb visual_review_test
process.env.DATABASE_URL ??= 'postgres://localhost/visual_review_test'
process.env.ALLOWED_ORIGINS = 'https://*.equitylist.co'

const { sql, migrate } = await import('../src/db.ts')
const { startServer } = await import('../src/server.ts')
const { allowedClaims } = await import('../src/auth.ts')

let server: Server<unknown>
let base = ''
let cookie = ''

beforeAll(async () => {
  await sql`drop schema public cascade`
  await sql`create schema public`
  await migrate()
  const [u] = await sql`insert into users (email, name) values ('qa@equitylist.co', 'QA') returning id`
  await sql`insert into sessions (id, user_id, expires_at) values ('test-session', ${u.id}, now() + interval '1 day')`
  cookie = 'vr_session=test-session'
  server = await startServer(0)
  base = server.url.origin
})
afterAll(() => server?.stop(true))

const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, {
    method,
    headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  })

const anchor = {
  css: 'tbody > tr:nth-of-type(2)', xpath: '/html/body/table/tbody/tr[2]', tag: 'tr', classes: [],
  text: 'Alan Kay Terminated', stable: false, rect: { x: 0, y: 100, w: 800, h: 60 }, viewport: { w: 1440, h: 900 },
}

test('comment lifecycle: create, list by page, reply, resolve', async () => {
  const created = await call('POST', '/api/comments', {
    url: 'https://app.equitylist.co/company/x/employees?page=1#top', anchor, body: 'Row misaligned',
  })
  expect(created.status).toBe(201)
  const c = await created.json()
  expect(c.url_key).toBe('https://app.equitylist.co/company/x/employees')
  expect(c.full_url).toBe('https://app.equitylist.co/company/x/employees?page=1')
  expect(c.anchor).toEqual(anchor) // stored as a jsonb object, not a JSON string

  // a different query string is the same page
  const list = await (await call('GET', `/api/comments?page_url=${encodeURIComponent('https://app.equitylist.co/company/x/employees?page=2')}`)).json()
  expect(list.items.map((i: any) => i.id)).toEqual([c.id])

  const replied = await (await call('POST', `/api/comments/${c.id}/replies`, { body: 'Fixed in #123' })).json()
  expect(replied.replies.map((r: any) => r.body)).toEqual(['Fixed in #123'])

  const resolved = await (await call('PATCH', `/api/comments/${c.id}`, { status: 'resolved' })).json()
  expect(resolved.status).toBe('resolved')
  expect(resolved.resolved_at).not.toBeNull()

  const unresolved = await (await call('GET', '/api/comments?status=unresolved')).json()
  expect(unresolved.items).toHaveLength(0)

  const reopened = await (await call('PATCH', `/api/comments/${c.id}`, { status: 'open', assignee_id: resolved.author_id })).json()
  expect(reopened.resolved_at).toBeNull()
  expect(reopened.assignee_name).toBe('QA')
  const mine = await (await call('GET', '/api/comments?assignee=me&status=unresolved')).json()
  expect(mine.items).toHaveLength(1)
})

test('rejects unauthenticated, bad input, and cross-site writes', async () => {
  expect((await call('GET', '/api/comments', undefined, { cookie: '' })).status).toBe(401)
  expect((await call('POST', '/api/comments', { url: 'javascript:alert(1)', anchor, body: 'x' })).status).toBe(400)
  expect((await call('GET', '/api/comments/not-a-uuid')).status).toBe(404)
  const evil = await call('POST', '/api/comments', { url: 'https://a.co/', anchor, body: 'x' }, { origin: 'https://evil.com' })
  expect(evil.status).toBe(403)
  const ok = await call('POST', '/api/comments', { url: 'https://a.co/', anchor, body: 'x' }, { origin: 'https://app.equitylist.co' })
  expect(ok.status).toBe(201)
  expect(ok.headers.get('access-control-allow-origin')).toBe('https://app.equitylist.co')
})

test('Google sign-in limited to verified company accounts', () => {
  const good = { aud: 'cid', email_verified: true, hd: 'equitylist.co', email: 'a@equitylist.co' }
  expect(allowedClaims(good, 'equitylist.co', 'cid')).toBe(true)
  expect(allowedClaims({ ...good, hd: undefined, email: 'a@gmail.com' }, 'equitylist.co', 'cid')).toBe(false)
  expect(allowedClaims({ ...good, email_verified: false }, 'equitylist.co', 'cid')).toBe(false)
  expect(allowedClaims({ ...good, aud: 'other' }, 'equitylist.co', 'cid')).toBe(false)
})

test('serves overlay script and dashboard', async () => {
  const js = await fetch(base + '/overlay.js')
  expect(js.headers.get('content-type')).toContain('javascript')
  expect((await js.text()).length).toBeGreaterThan(1000)
  expect(await (await fetch(base + '/')).text()).toContain('<div id="root">')
})
