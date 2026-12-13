import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const site = 'http://127.0.0.1:4173'
const profile = await mkdtemp(join(tmpdir(), 'pm-offline-'))
const launch = () =>
  chromium.launchPersistentContext(profile, {
    headless: true,
    viewport: { width: 390, height: 844 },
    args: ['--enable-unsafe-swiftshader'],
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
const headers = { 'Content-Type': 'application/json' }
const post = async (path, body) => {
  const response = await fetch(`${site}/v1/${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
  assert.equal(response.status, 200)
  return response.json()
}
let context
try {
  headers['X-Pata-Session'] = (await post('session', {})).token
  const result = await post('resolve', {
    transcript: 'Near Traffic Park',
    input_mode: 'typed',
    lang: 'en',
    request_id: crypto.randomUUID(),
  })
  const card = await post('cards', { resolution_id: result.id, tier: 'exact' })
  context = await launch()
  await context.route('**/patamesh.json', (r) =>
    r.fulfill({ json: { apiUrl: '/v1', healthUrl: '/v1/health' } }),
  )
  const recipient = await context.newPage()
  await recipient.goto(`${site}/c/${card.id}?cap=${card.cap}`)
  await recipient.locator('#save button.btn.primary').first().click({ timeout: 10000 })
  await recipient.getByText('Ready Offline', { exact: true }).first().waitFor({ timeout: 10000 })
  const cached = await recipient.evaluate(async () => {
    const names = await caches.keys()
    const cache = await caches.open('pm-drop-v3')
    const json = await (await cache.match(location.pathname + '/offline.json')).json()
    const keys = (await Promise.all(names.map(async (n) => (await caches.open(n)).keys())))
      .flat()
      .map((r) => r.url)
    return {
      leak: !!json.cap || !!json.fuzzy_cap || keys.some((u) => u.includes('cap=') || u.includes('/v1/')),
      hashed: keys.some((u) => /assets\/DropCard-.+\.js/.test(u)),
    }
  })
  assert.deepEqual(cached, { leak: false, hashed: true })
  await context.close()
  context = await launch()
  await context.setOffline(true)
  const reopened = await context.newPage()
  await reopened.goto(`${site}/c/${card.id}`)
  await reopened.getByText('Ready Offline', { exact: true }).first().waitFor({ timeout: 9000 })
  assert.ok(
    await reopened
      .locator('.drop-map img')
      .evaluate(
        (img) => img.naturalWidth > 0 && decodeURIComponent(img.src).includes('OpenStreetMap contributors'),
      ),
  )
  console.log(
    'New recipient saved Exact; process restart with networking disabled reopened the attributed schematic.',
  )
} finally {
  if (context) await context.close()
  await rm(profile, { recursive: true, force: true })
}
