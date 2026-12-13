/* Only shell assets are precached. No API responses, map tiles or capability URLs. */
import { cleanupOutdatedCaches, matchPrecache, precacheAndRoute } from 'workbox-precaching'

const CARDS = 'pm-drop-v3'
const meta = (id) => '/__pm/saved/' + id
precacheAndRoute(self.__WB_MANIFEST)
cleanupOutdatedCaches()
self.addEventListener('install', (e) => e.waitUntil(self.skipWaiting()))
self.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key.startsWith('pm-shell-')) await caches.delete(key)
      await self.clients.claim()
    })(),
  ),
)
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return
  if (e.request.mode === 'navigate' && /^\/(?:c|speak|hub|trust)(?:\/|$)/.test(url.pathname)) {
    e.respondWith(
      fetch(e.request).catch(async () => (await matchPrecache('/index.html')) || Response.error()),
    )
  } else if (url.pathname.startsWith('/__pm/audio/')) {
    e.respondWith(
      caches.open(CARDS).then(async (cache) => (await cache.match(url.pathname)) || Response.error()),
    )
  }
})
function json(value) {
  return new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } })
}
async function hash(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')
}
async function save(cache, msg, port) {
  const { card, source, svg } = msg
  if (card.tier !== 'Exact' || (source === 'Live' && card.svg !== svg))
    throw Error('Only complete Exact cards can be saved')
  delete card.cap
  delete card.fuzzy_cap
  if (!/^[\w-]+$/.test(card.id) || !svg.includes('OpenStreetMap contributors'))
    throw Error('Invalid offline card')
  const audio = (card.steps || []).filter((s) => s.audio)
  let progress = 0
  function tick() {
    port.postMessage({ progress: ++progress / (3 + audio.length) })
  }
  const path = '/c/' + card.id
  if (!(await matchPrecache('/index.html'))) throw Error('Offline app not ready')
  await cache.delete(meta(card.id))
  tick()
  await cache.put(path + '/offline.json', json(card))
  tick()
  await cache.put(path + '/offline.svg', new Response(svg, { headers: { 'Content-Type': 'image/svg+xml' } }))
  tick()
  for (const step of audio) {
    const a = step.audio
    const key = '/__pm/audio/' + (await hash(JSON.stringify([step.text, card.lang, a.voice, a.version])))
    const response = await fetch(a.url, { cache: 'no-store' })
    if (response.status !== 200 || response.headers.get('Content-Range')) throw Error('Audio download failed')
    const bytes = await response.arrayBuffer()
    if (!bytes.byteLength || !response.headers.get('content-type')?.startsWith('audio/'))
      throw Error('Audio incomplete')
    await cache.put(
      key,
      new Response(bytes, { headers: { 'Content-Type': response.headers.get('content-type') } }),
    )
    a.url = key
    tick()
  }
  const stored = await cache.match(path + '/offline.json')
  const drawing = await cache.match(path + '/offline.svg')
  if (!stored || !drawing || (await stored.json()).id !== card.id || (await drawing.text()) !== svg)
    throw Error('Offline copy incomplete')
  const saved = { card, source, savedAt: new Date().toISOString() }
  // This commit is the only marker that the card can be reopened.
  await cache.put(meta(card.id), json(saved))
  return saved
}
self.addEventListener('message', (e) => {
  const port = e.ports[0]
  if (!port) return
  e.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(CARDS)
        if (e.data.type === 'save') port.postMessage({ saved: await save(cache, e.data, port) })
        if (e.data.type === 'list') {
          const keys = (await cache.keys()).filter((r) => new URL(r.url).pathname.startsWith('/__pm/saved/'))
          const list = []
          for (const key of keys) {
            const entry = await (await cache.match(key)).json()
            const path = '/c/' + entry.card.id
            if (entry.card.tier !== 'Exact' || Date.parse(entry.card.expires_at) <= Date.now()) {
              await Promise.all([
                cache.delete(key),
                cache.delete(path + '/offline.json'),
                cache.delete(path + '/offline.svg'),
              ])
              continue
            }
            const files = [
              path + '/offline.json',
              path + '/offline.svg',
              ...(entry.card.steps || []).filter((s) => s.audio).map((s) => s.audio.url),
            ]
            if ((await Promise.all(files.map((k) => cache.match(k)))).every(Boolean)) list.push(entry)
          }
          port.postMessage({ list })
        }
      } catch (error) {
        port.postMessage({
          error:
            error.name === 'QuotaExceededError'
              ? 'Not enough storage to save this card.'
              : error.message || 'Storage blocked',
        })
      }
    })(),
  )
})
