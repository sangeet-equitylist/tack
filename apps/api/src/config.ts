const env = process.env
const isProd = env.NODE_ENV === 'production'

export const config = {
  port: Number(env.PORT ?? 8787),
  publicUrl: (env.PUBLIC_URL ?? 'http://localhost:8787').replace(/\/$/, ''),
  allowedDomain: env.ALLOWED_DOMAIN ?? 'equitylist.co',
  // Origins allowed to call the API with cookies: app pages carrying the script tag.
  // Supports "https://*.equitylist.co" wildcards. Comma separated.
  allowedOrigins: (env.ALLOWED_ORIGINS ?? 'http://localhost:5173,http://localhost:3000')
    .split(',').map((s) => s.trim()).filter(Boolean),
  google: { clientId: env.GOOGLE_CLIENT_ID ?? '', clientSecret: env.GOOGLE_CLIENT_SECRET ?? '' },
  devLogin: !isProd && env.DEV_LOGIN === '1',
}

if (isProd && (!config.google.clientId || !config.google.clientSecret))
  throw new Error('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required in production')

export function originAllowed(origin: string | null): boolean {
  if (!origin) return false
  if (origin === new URL(config.publicUrl).origin) return true
  return config.allowedOrigins.some((o) => {
    if (!o.includes('*')) return o === origin
    const [scheme, rest] = o.split('://*')
    return origin.startsWith(scheme + '://') && origin.endsWith(rest) && !origin.slice(scheme.length + 3, -rest.length).includes('/')
  })
}
