import { sql } from './db.ts'
import { config } from './config.ts'

export type User = { id: string; email: string; name: string; avatar_url: string | null }

const SESSION_COOKIE = 'vr_session'
const STATE_COOKIE = 'vr_oauth_state'
const SESSION_DAYS = 30

const cookieAttrs = () => `Path=/; HttpOnly; Secure; SameSite=None`

export async function currentUser(req: Request): Promise<User | null> {
  const sid = new Bun.CookieMap(req.headers.get('cookie') ?? '').get(SESSION_COOKIE)
  if (!sid) return null
  const [u] = await sql`
    select u.id, u.email, u.name, u.avatar_url from sessions s join users u on u.id = s.user_id
    where s.id = ${sid} and s.expires_at > now()`
  return (u as User) ?? null
}

export async function createSession(userId: string) {
  const sid = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex')
  await sql`insert into sessions (id, user_id, expires_at) values (${sid}, ${userId}, now() + ${`${SESSION_DAYS} days`}::interval)`
  return `${SESSION_COOKIE}=${sid}; ${cookieAttrs()}; Max-Age=${SESSION_DAYS * 86400}`
}

export async function upsertUser(email: string, name: string, avatar: string | null): Promise<User> {
  const [u] = await sql`
    insert into users (email, name, avatar_url) values (${email.toLowerCase()}, ${name}, ${avatar})
    on conflict (email) do update set name = excluded.name, avatar_url = excluded.avatar_url
    returning id, email, name, avatar_url`
  return u as User
}

// Only verified accounts of the company Google Workspace domain may sign in.
export function allowedClaims(c: any, domain: string, clientId: string): boolean {
  return (
    c?.aud === clientId &&
    c?.email_verified === true &&
    c?.hd === domain &&
    typeof c?.email === 'string' &&
    c.email.toLowerCase().endsWith('@' + domain)
  )
}

const redirectUri = () => `${config.publicUrl}/api/auth/callback`

// After login: popup (opened by overlay) closes itself; otherwise go to the dashboard.
const done = (cookie: string, popup: boolean) =>
  new Response(
    `<!doctype html><meta charset="utf-8"><p>Signed in.</p><script>${popup ? 'window.close()' : 'location.replace("/")'}</script>`,
    { headers: { 'content-type': 'text/html', 'set-cookie': cookie } },
  )

export function googleStart(req: Request) {
  const popup = new URL(req.url).searchParams.get('popup') === '1'
  const state = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('hex') + (popup ? '.p' : '')
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  url.search = new URLSearchParams({
    client_id: config.google.clientId,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: 'openid email profile',
    hd: config.allowedDomain,
    state,
    prompt: 'select_account',
  }).toString()
  return new Response(null, {
    status: 302,
    headers: { location: url.toString(), 'set-cookie': `${STATE_COOKIE}=${state}; Path=/api/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=600` },
  })
}

export async function googleCallback(req: Request) {
  const q = new URL(req.url).searchParams
  const state = q.get('state') ?? ''
  const expected = new Bun.CookieMap(req.headers.get('cookie') ?? '').get(STATE_COOKIE)
  if (!q.get('code') || !expected || state !== expected) return new Response('Invalid OAuth state', { status: 400 })

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      code: q.get('code')!,
      client_id: config.google.clientId,
      client_secret: config.google.clientSecret,
      redirect_uri: redirectUri(),
      grant_type: 'authorization_code',
    }),
  })
  if (!tokenRes.ok) return new Response('Google token exchange failed', { status: 502 })
  const { id_token } = (await tokenRes.json()) as { id_token: string }
  // id_token came straight from Google's token endpoint over TLS with our client secret,
  // so per Google's OIDC docs its signature need not be re-verified.
  const claims = JSON.parse(Buffer.from(id_token.split('.')[1], 'base64url').toString())
  if (!allowedClaims(claims, config.allowedDomain, config.google.clientId))
    return new Response(`Only @${config.allowedDomain} accounts can sign in`, { status: 403 })

  const user = await upsertUser(claims.email, claims.name ?? claims.email, claims.picture ?? null)
  return done(await createSession(user.id), state.endsWith('.p'))
}

// Local development only: sign in as any company email without Google.
export async function devLogin(req: Request) {
  if (!config.devLogin) return new Response('Not found', { status: 404 })
  const q = new URL(req.url).searchParams
  const email = (q.get('email') ?? `dev@${config.allowedDomain}`).toLowerCase()
  if (!email.endsWith('@' + config.allowedDomain)) return new Response('Wrong domain', { status: 403 })
  const user = await upsertUser(email, email.split('@')[0], null)
  return done(await createSession(user.id), q.get('popup') === '1')
}

export async function logout(req: Request) {
  const sid = new Bun.CookieMap(req.headers.get('cookie') ?? '').get(SESSION_COOKIE)
  if (sid) await sql`delete from sessions where id = ${sid}`
  return Response.json({ ok: true }, { headers: { 'set-cookie': `${SESSION_COOKIE}=; ${cookieAttrs()}; Max-Age=0` } })
}
