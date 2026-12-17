// Embeddable entry:
//   <script src="overlay.js" defer></script>
//       no backend: comments in localStorage, every action logged to the console
//   <script src="https://review.host/overlay.js" data-project="TACK-EQL-PREVIEWS" defer></script>
//       shared comments via tackserver; data-api defaults to the host the script came from
//   <script src="/vendored/overlay.js" data-api="https://review.host" data-project="…" defer></script>
//       vendored script, remote API
import { mount, AccessError, type Transport } from './overlay.ts'
import { localTransport } from './local.ts'

const script = document.currentScript as HTMLScriptElement | null
const project = script?.dataset.project ?? ''
const scriptOrigin = script?.src ? new URL(script.src, location.href).origin : ''
const base = (script?.dataset.api || (project ? scriptOrigin : '')).replace(/\/$/, '')

// No cookies, no credentials: the project key is a public name and the
// server checks this page's Origin against the project's allowlist.
const apiTransport: Transport = {
  base,
  async request(method, path, body) {
    const r = await fetch(base + path, {
      method,
      credentials: 'omit',
      headers: { 'x-tack-project': project, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
    if (r.status === 401 || r.status === 403 || r.status === 503) {
      const msg = (await r.json().catch(() => null))?.error?.message
      throw new AccessError(msg || `review server answered ${r.status}`)
    }
    if (!r.ok) throw new Error(`${r.status} ${await r.text()}`)
    return r.json()
  },
  async upload(path, file) {
    const r = await fetch(base + path, {
      method: 'PUT', credentials: 'omit', body: file,
      headers: { 'x-tack-project': project, 'content-type': file.type || 'application/octet-stream' },
    })
    if (!r.ok) throw new Error(`${r.status} ${await r.text()}`)
  },
}

const start = () => mount(base && project ? apiTransport : localTransport)
document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', start) : start()
