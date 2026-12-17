import { z } from 'zod'
import { join } from 'node:path'
import dashboard from '../../dashboard/index.html'
import { sql } from './db.ts'
import { config, originAllowed } from './config.ts'
import { currentUser, devLogin, googleCallback, googleStart, logout, type User } from './auth.ts'
import {
  CreateSchema, PatchSchema, ReplySchema, Forbidden,
  addReply, createComment, getComment, listComments, patchComment,
} from './comments.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function cors(req: Request, res: Response) {
  const origin = req.headers.get('origin')
  if (originAllowed(origin)) {
    res.headers.set('access-control-allow-origin', origin!)
    res.headers.set('access-control-allow-credentials', 'true')
  }
  res.headers.append('vary', 'Origin')
  return res
}

type Handler = (req: Request & { params: Record<string, string> }, me: User) => Promise<Response>

// Auth + CSRF guard + CORS + error mapping for every JSON API route.
function api(handler: Handler) {
  return async (req: Request & { params: Record<string, string> }) => {
    try {
      const origin = req.headers.get('origin')
      // Cookies are SameSite=None, so reject cross-site writes from origins we don't know.
      if (req.method !== 'GET' && origin && !originAllowed(origin))
        return cors(req, Response.json({ error: 'origin not allowed' }, { status: 403 }))
      if (req.params?.id && !UUID.test(req.params.id)) return cors(req, Response.json({ error: 'not found' }, { status: 404 }))
      const me = await currentUser(req)
      if (!me) return cors(req, Response.json({ error: 'unauthorized' }, { status: 401 }))
      return cors(req, await handler(req, me))
    } catch (e) {
      if (e instanceof z.ZodError) return cors(req, Response.json({ error: 'invalid input', issues: e.issues }, { status: 400 }))
      if (e instanceof Forbidden) return cors(req, Response.json({ error: e.message }, { status: 403 }))
      if (e instanceof SyntaxError) return cors(req, Response.json({ error: 'invalid json' }, { status: 400 }))
      console.error(e)
      return cors(req, Response.json({ error: 'internal error' }, { status: 500 }))
    }
  }
}

const notFound = () => Response.json({ error: 'not found' }, { status: 404 })
const orNotFound = (v: unknown) => (v ? Response.json(v) : notFound())

async function buildOverlay() {
  const out = await Bun.build({
    entrypoints: [join(import.meta.dir, '../../../packages/overlay/src/script.ts')],
    format: 'iife',
    target: 'browser',
    minify: true,
  })
  if (!out.success) throw new AggregateError(out.logs, 'overlay build failed')
  return out.outputs[0].text()
}

export async function startServer(port = config.port) {
  const overlayJs = await buildOverlay()

  return Bun.serve({
    port,
    development: process.env.NODE_ENV !== 'production',
    routes: {
      '/': dashboard,
      '/overlay.js': () =>
        new Response(overlayJs, { headers: { 'content-type': 'application/javascript', 'cache-control': 'no-cache' } }),

      '/api/auth/google': (req) => googleStart(req),
      '/api/auth/callback': (req) => googleCallback(req),
      '/api/auth/dev': (req) => devLogin(req),
      '/api/auth/logout': { POST: (req) => logout(req).then((r) => cors(req, r)) },
      '/api/auth/me': api(async (_req, me) => Response.json(me)),

      '/api/users': api(async () => Response.json(await sql`select id, name, email, avatar_url from users order by name`)),

      '/api/comments': {
        GET: api(async (req, me) => Response.json({ items: await listComments(new URL(req.url).searchParams, me) })),
        POST: api(async (req, me) =>
          Response.json(await createComment(CreateSchema.parse(await req.json()), me, req.headers.get('user-agent')), { status: 201 })),
      },
      '/api/comments/:id': {
        GET: api(async (req) => orNotFound(await getComment(req.params.id))),
        PATCH: api(async (req, me) => orNotFound(await patchComment(req.params.id, PatchSchema.parse(await req.json()), me))),
      },
      '/api/comments/:id/replies': {
        POST: api(async (req, me) => orNotFound(await addReply(req.params.id, ReplySchema.parse(await req.json()).body, me))),
      },
    },
    // Unmatched methods/paths land here: answer CORS preflight, 404 the rest.
    fetch(req) {
      if (req.method === 'OPTIONS') {
        const res = new Response(null, { status: 204 })
        if (originAllowed(req.headers.get('origin'))) {
          res.headers.set('access-control-allow-methods', 'GET, POST, PATCH')
          res.headers.set('access-control-allow-headers', 'content-type')
          res.headers.set('access-control-max-age', '600')
        }
        return cors(req, res)
      }
      return notFound()
    },
  })
}
