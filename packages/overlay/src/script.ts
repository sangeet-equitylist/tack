// Embeddable entry:
//   <script src="overlay.js" defer></script>                        -> no backend: localStorage + console.log
//   <script src="overlay.js" data-api="https://review.host" defer>  -> real API (apps/api)
import { mount, AuthError, type Transport } from './overlay.ts'
import { localTransport } from './local.ts'

const script = document.currentScript as HTMLScriptElement | null
const base = (script?.dataset.api ?? '').replace(/\/$/, '')

const apiTransport: Transport = {
  base,
  async request(method, path, body) {
    const r = await fetch(base + path, {
      method,
      credentials: 'include',
      headers: body ? { 'content-type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    })
    if (r.status === 401) throw new AuthError()
    if (!r.ok) throw new Error(`${r.status} ${await r.text()}`)
    return r.json()
  },
  signIn() {
    window.open(`${base}/api/auth/google?popup=1`, 'vr-signin', 'width=500,height=650')
  },
}

const start = () => mount(base ? apiTransport : localTransport)
document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', start) : start()
