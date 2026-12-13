/* Shell assets and explicitly saved Drop Cards only. Never intercept map data or API reads. */
const SHELL = 'pm-shell-v4'
const CARDS = 'pm-drop-v3'
const meta = (id) => '/__pm/saved/' + id
const fonts = [
  'geist-latin',
  'geist-mono-latin',
  'noto-sans-devanagari-devanagari',
  'noto-sans-oriya-oriya',
].map((name) => '/fonts/' + name + '.woff2')
const shell = [
  '/index.html',
  '/pin.svg',
  '/manifest.webmanifest',
  '/assets/icon192.png',
  '/assets/icon512.png',
  '/vendor/qr.js',
  '/i18n/hi.json',
  '/i18n/or.json',
  ...fonts,
]
self.addEventListener('install', (e) =>
  e.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL)
      await cache.addAll(shell)
      await self.skipWaiting()
    })(),
  ),
)
self.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      const old = (await caches.keys()).filter((k) => k.startsWith('pm-shell-') && k !== SHELL)
      await Promise.all(old.map((k) => caches.delete(k)))
      await self.clients.claim()
    })(),
  ),
)
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return
  const path = url.pathname
  if (e.request.mode === 'navigate' && /^\/(?:c|speak|hub|trust|$)(?:\/|$)/.test(path)) {
    e.respondWith(
      fetch(e.request).catch(async () => {
        const cache = await caches.open(CARDS)
        const stored = /^\/c\/[\w-]+$/.test(path) && (await cache.match(path, { ignoreVary: true }))
        return stored || (await (await caches.open(SHELL)).match('/index.html')) || Response.error()
      }),
    )
  } else if (path.startsWith('/__pm/audio/')) {
    e.respondWith(caches.open(CARDS).then(async (cache) => (await cache.match(path)) || Response.error()))
  } else if (shell.includes(path) || isModule(path)) {
    e.respondWith(
      fetch(e.request).catch(
        async () =>
          (await (await caches.open(SHELL)).match(e.request, { ignoreVary: true, ignoreSearch: true })) ||
          Response.error(),
      ),
    )
  }
})
function isModule(p) {
  return (
    /^(\/src\/|\/@vite\/|\/@react-refresh|\/node_modules\/vite\/dist\/client\/|\/node_modules\/\.vite\/deps\/|\/modules\/)/.test(
      p,
    ) && !/maplibre|\.pbf/.test(p)
  )
}
function json(value) {
  return new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } })
}
async function hash(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')
}
async function save(cache, msg, port) {
  const { card, source, svg, modules } = msg
  if (!/^[\w-]+$/.test(card.id) || !svg.includes('OpenStreetMap contributors'))
    throw Error('Invalid offline card')
  const audio = (card.steps || []).filter((s) => s.audio)
  let progress = 0
  function tick() {
    port.postMessage({ progress: ++progress / (3 + audio.length) })
  }
  const path = '/c/' + card.id
  const page = await fetch(path, { cache: 'no-store' })
  if (!page.ok) throw Error('Card page download failed')
  const common = await caches.open(SHELL)
  const scripts = modules
    .map((a) => new URL(a))
    .filter((a) => a.origin === location.origin && isModule(a.pathname))
  await Promise.all(
    scripts.map(async (a) => {
      if (!(await common.match(a.href))) await common.add(a.href)
    }),
  )
  await cache.put(path, page)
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
            const files = [
              path,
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
