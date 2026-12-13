// Deliberately restricted to the synthetic, disposable test graph on localhost.
import { chromium } from 'playwright'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
const api = 'http://127.0.0.1:8001'
const site = 'http://127.0.0.1:4173'
const { TEAMSKI_MCP_SECRET, SUPERVISOR_KEY_1, SUPERVISOR_KEY_2 } = process.env
assert.ok(TEAMSKI_MCP_SECRET && SUPERVISOR_KEY_1 && SUPERVISOR_KEY_2)
const session = (await (await fetch(api + '/v1/session', { method: 'POST' })).json()).token
const headers = { 'X-Pata-Session': session, 'Content-Type': 'application/json' }
const graph = await (await fetch(api + '/v1/graph', { headers })).json()
assert.equal(graph.change, 'Spatial test fixture')
const name = 'Community Library'
const resolve = async () =>
  (
    await fetch(api + '/v1/resolve', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        transcript: 'Near ' + name,
        lang: 'en',
        input_mode: 'typed',
        request_id: crypto.randomUUID(),
      }),
    })
  ).json()
assert.equal((await resolve()).reason_code, 'MISSING_ANCHOR')
const mcp = await fetch(api + '/mcp', {
  method: 'POST',
  headers: { Authorization: `Bearer ${TEAMSKI_MCP_SECRET}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    id: 1,
    jsonrpc: '2.0',
    method: 'tools/call',
    params: {
      name: 'draft_landmark_proposal',
      arguments: {
        zone_slug: 'rourkela',
        name,
        lat: 22.2402,
        lon: 84.837,
        category: 'library',
        evidence_notes: 'Test fixture only',
        proposer_ref: 'sup_rourkela_lead',
      },
    },
  }),
})
const draft = (await mcp.json()).result.structuredContent
const query = new URL(draft.review_url).search
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  args: ['--enable-unsafe-swiftshader'],
})
const p = await browser.newPage({ viewport: { width: 1280, height: 720 } })
await mkdir('test-results', { recursive: true })
const errors = []
p.setDefaultTimeout(10000)
p.on('pageerror', (e) => errors.push(e.message))
await p.route('**/patamesh.json', (r) => r.fulfill({ json: { apiUrl: '/v1', healthUrl: '/v1/health' } }))
await p.route('**/v1/**', async (r) => {
  const u = new URL(r.request().url())
  if (u.pathname.endsWith('/approve')) assert.ok(!('reviewer_id' in r.request().postDataJSON()))
  const response = await r.fetch({ url: api + u.pathname + u.search })
  await r.fulfill({ response })
})
try {
  await p.goto(site + '/hub' + query)
  const drawer = p.locator('.review-drawer')
  const input = drawer.locator('input[type="password"]')
  await input.waitFor()
  await input.scrollIntoViewIfNeeded()
  await p.waitForTimeout(450)
  await p.screenshot({ path: 'test-results/approval.png' })
  const submit = async (key) => {
    await input.fill(key)
    await drawer.getByRole('button', { name: 'Hold to approve' }).press('Enter')
    const response = p.waitForResponse((r) => r.url().endsWith('/approve'))
    await drawer.getByRole('button', { name: 'Confirm approval' }).click()
    return (await response).status()
  }
  assert.equal(await submit(SUPERVISOR_KEY_1), 403)
  await drawer.getByRole('alert').waitFor()
  assert.equal(await input.inputValue(), '')
  assert.equal(await submit(SUPERVISOR_KEY_2), 200)
  await drawer.getByText('Applied. Map is now at revision 2').waitFor()
  const result = await resolve()
  assert.equal(result.status, 'RESOLVED')
  assert.equal(result.anchor.source, 'hub_verified')
  assert.equal(result.graph_revision, 2)
  assert.ok(
    await p.evaluate(
      () =>
        ![...document.querySelectorAll('button,a')].some((el) =>
          /sign in|signup|login/i.test(el.textContent),
        ),
    ),
  )
  await drawer.getByText('Re-run the original query').click()
  await p.getByText('Looks right', { exact: true }).click()
  await p.getByText('Confirm & Resolve', { exact: false }).first().click()
  await p.locator('.result-card.RESOLVED').waitFor()
  await p.waitForTimeout(1400)
  await p.screenshot({ path: 'test-results/healed-synthetic.png' })
  assert.deepEqual(errors, [])
  console.log(
    'Synthetic graph: draft MCP, reject self, approve with distinct key, revision +1 and re-resolve passed.',
  )
} catch (e) {
  console.error(errors.slice(0, 4))
  await p.screenshot({ path: 'test-results/review-error.png' })
  throw e
} finally {
  await browser.close()
}
