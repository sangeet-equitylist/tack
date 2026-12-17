import { z } from 'zod'
import { sql } from './db.ts'
import type { User } from './auth.ts'

const STATUSES = ['open', 'in_progress', 'resolved', 'wontfix'] as const

// Group comments per page: origin + pathname, query and hash dropped (?page=1 shouldn't split a page).
export function urlKey(raw: string) {
  const u = new URL(raw)
  const path = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, '') : u.pathname
  return u.origin + path
}

const num = z.number().finite()
const AnchorSchema = z.object({
  css: z.string().max(2000),
  xpath: z.string().max(2000),
  tag: z.string().max(50),
  classes: z.array(z.string().max(200)).max(50),
  text: z.string().max(200),
  stable: z.boolean(),
  rect: z.object({ x: num, y: num, w: num, h: num }),
  viewport: z.object({ w: num, h: num }),
})

export const CreateSchema = z.object({
  url: z.string().url().max(4000).refine((u) => /^https?:/.test(u), 'http(s) only'),
  anchor: AnchorSchema,
  body: z.string().trim().min(1).max(5000),
})

export const PatchSchema = z.object({
  status: z.enum(STATUSES).optional(),
  assignee_id: z.string().uuid().nullable().optional(),
  body: z.string().trim().min(1).max(5000).optional(),
})

export const ReplySchema = z.object({ body: z.string().trim().min(1).max(5000) })

const SELECT = sql`
  select c.id, c.url_key, c.full_url, c.anchor, c.body, c.status, c.created_at, c.updated_at, c.resolved_at,
         c.author_id, a.name as author_name, a.email as author_email, a.avatar_url as author_avatar,
         c.assignee_id, s.name as assignee_name,
         (select count(*)::int from replies r where r.comment_id = c.id) as reply_count
  from comments c
  join users a on a.id = c.author_id
  left join users s on s.id = c.assignee_id`

export async function listComments(q: URLSearchParams, me: User) {
  const pageUrl = q.get('page_url')
  const status = q.get('status')
  const statuses = status === 'unresolved' ? ['open', 'in_progress'] : status ? status.split(',') : null
  const assignee = q.get('assignee')
  const author = q.get('author')
  const urlContains = q.get('url_contains')
  const text = q.get('q')
  const limit = Math.min(Number(q.get('limit') ?? 50) || 50, 500)
  const offset = Math.max(Number(q.get('offset') ?? 0) || 0, 0)
  const desc = q.get('order') === 'desc'
  const id = (v: string) => (v === 'me' ? me.id : v)
  const like = (s: string) => `%${s.replace(/[\\%_]/g, (c) => '\\' + c)}%`

  let pageKey: string | null = null
  if (pageUrl) {
    try {
      pageKey = urlKey(pageUrl)
    } catch {
      throw new z.ZodError([{ code: 'custom', message: 'bad page_url', path: ['page_url'], input: pageUrl }])
    }
  }

  return sql`
    ${SELECT}
    where true
      ${pageKey ? sql`and c.url_key = ${pageKey}` : sql``}
      ${statuses ? sql`and c.status in ${sql(statuses)}` : sql``}
      ${assignee === 'none' ? sql`and c.assignee_id is null` : assignee ? sql`and c.assignee_id = ${id(assignee)}` : sql``}
      ${author ? sql`and c.author_id = ${id(author)}` : sql``}
      ${urlContains ? sql`and c.url_key ilike ${like(urlContains)}` : sql``}
      ${text ? sql`and c.body ilike ${like(text)}` : sql``}
    order by c.created_at ${desc ? sql`desc` : sql`asc`}
    limit ${limit} offset ${offset}`
}

export async function getComment(id: string) {
  const [c] = await sql`${SELECT} where c.id = ${id}`
  if (!c) return null
  const replies = await sql`
    select r.id, r.body, r.created_at, r.author_id, u.name as author_name, u.avatar_url as author_avatar
    from replies r join users u on u.id = r.author_id
    where r.comment_id = ${id} order by r.created_at`
  return { ...c, replies }
}

export async function createComment(input: z.infer<typeof CreateSchema>, me: User, userAgent: string | null) {
  const [c] = await sql`
    insert into comments (url_key, full_url, anchor, body, author_id, user_agent)
    values (${urlKey(input.url)}, ${input.url.split('#')[0]}, ${input.anchor}::jsonb, ${input.body}, ${me.id}, ${userAgent})
    returning id`
  return getComment(c.id)
}

export async function patchComment(id: string, p: z.infer<typeof PatchSchema>, me: User) {
  const [cur] = await sql`select author_id from comments where id = ${id}`
  if (!cur) return null
  if (p.body !== undefined && cur.author_id !== me.id) throw new Forbidden('Only the author can edit the comment text')
  await sql`
    update comments set
      status = coalesce(${p.status ?? null}, status),
      assignee_id = ${p.assignee_id === undefined ? sql`assignee_id` : sql`${p.assignee_id}`},
      body = coalesce(${p.body ?? null}, body),
      resolved_at = case
        when coalesce(${p.status ?? null}, status) in ('resolved', 'wontfix') then coalesce(resolved_at, now())
        else null end,
      updated_at = now()
    where id = ${id}`
  return getComment(id)
}

export async function addReply(id: string, body: string, me: User) {
  const [exists] = await sql`select 1 from comments where id = ${id}`
  if (!exists) return null
  await sql`insert into replies (comment_id, author_id, body) values (${id}, ${me.id}, ${body})`
  await sql`update comments set updated_at = now() where id = ${id}`
  return getComment(id)
}

export class Forbidden extends Error {}
