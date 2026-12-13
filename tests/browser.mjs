import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { mkdir, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'

const origin = process.env.PATA_TEST_ORIGIN || 'http://127.0.0.1:4173'
const local = new URL(origin).hostname === '127.0.0.1'
const cfg = JSON.parse(await readFile('deployment/patamesh.json', 'utf8'))
const executablePath =
  process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)
const browser = await chromium.launch({
  executablePath,
  args: ['--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
})
const errors = []
await mkdir('test-results', { recursive: true })
const context = await browser.newContext({ viewport: { width: 1280, height: 720 } })
// Substitute only the static activation file for the local preview. All API calls hit real FastAPI.
if (local) await context.route('**/patamesh.json', (r) => r.fulfill({ json: cfg }))
context.on('page', (page) => {
  page.setDefaultTimeout(12000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('Failed to load resource'))
      errors.push(m.text().slice(0, 120))
  })
})
let p = await context.newPage()
const snap = async (name) => p.screenshot({ path: `test-results/${name}.png` })
async function solve(text) {
  await p.goto(origin + '/speak')
  await p.locator('.composer .segments').or(p.locator('[aria-label="Input mode"]')).first().waitFor()
  await p.getByText('Type', { exact: true }).first().click()
  await p.getByLabel('Address', { exact: true }).fill(text)
  await p.getByText('Review transcript', { exact: true }).click()
  await p.getByText('Looks right', { exact: true }).click()
  await p.waitForFunction(
    () => window.maplibregl?.Map && document.querySelector('.map-work .maplibregl-canvas'),
  )
  await p.evaluate(() => {
    const proto = window.maplibregl.Map.prototype
    const fit = proto.fitBounds
    proto.fitBounds = function (bounds, options, ...rest) {
      window.mapCheck = { map: this, bounds, options }
      return fit.call(this, bounds, options, ...rest)
    }
  })
  const response = p.waitForResponse((r) => new URL(r.url()).pathname === '/v1/resolve')
  await p.getByText('Confirm & Resolve', { exact: false }).first().click()
  const result = await (await response).json()
  assert.equal(result.status, 'RESOLVED', result.reason_code)
  await p.locator('.result-card.RESOLVED').waitFor()
  await p.waitForTimeout(1700)
  assert.ok(await p.locator('.map-work canvas').count())
  await p.waitForFunction(
    () => window.mapCheck?.map.getSource('pm-anchors') && !window.mapCheck.map.isMoving(),
  )
  const geometry = await p.evaluate(async (r) => {
    const { map, options, bounds } = window.mapCheck
    const layer = await map.getSource('pm-anchors').getData()
    const anchor = layer.features.find((f) => f.properties.active)
    const anchorPixel = map.project(r.anchor_point)
    const actual = map.unproject(anchorPixel)
    const box = map.getContainer().getBoundingClientRect()
    const hud = document.querySelector('.proof-floating')?.getBoundingClientRect()
    const visible = (point) => {
      const { x, y } = map.project(point)
      return (
        x >= 0 &&
        x <= box.width &&
        y >= 0 &&
        y <= box.height &&
        (!hud || x + box.left > hud.right || y + box.top > hud.bottom || y + box.top < hud.top)
      )
    }
    const shape = r.rings.core.type === 'Polygon' ? [r.rings.core.coordinates] : r.rings.core.coordinates
    const street = r.route_polyline.some((pt) => {
      const { x, y } = map.project(pt)
      return map
        .queryRenderedFeatures([
          [x - 3, y - 3],
          [x + 3, y + 3],
        ])
        .some((f) => f.source === 'osm' && f.sourceLayer === 'transportation')
    })
    return {
      padding: options.padding,
      maxZoom: options.maxZoom,
      bounds,
      sourcePoint: anchor.geometry.coordinates,
      errorM: Math.hypot(actual.lng - r.anchor_point[0], actual.lat - r.anchor_point[1]) * 111320,
      visible: visible(r.anchor_point) && shape.every((p) => p[0].every(visible)),
      street,
    }
  }, result)
  assert.ok(geometry.visible && geometry.errorM < 0.1, 'Anchor projection or HUD clearance failed')
  assert.ok(geometry.street, 'No OSM street rendered by the directed segment: ' + text)
  assert.deepEqual(geometry.sourcePoint, result.anchor_point)
  assert.deepEqual(geometry.bounds, result.bbox)
  assert.equal(geometry.maxZoom, 17)
  if (p.viewportSize().width >= 768)
    assert.deepEqual(geometry.padding, { top: 80, left: 360, bottom: 110, right: 80 })
  const metric = await p.locator('.result-card .joint-metric').boundingBox()
  const dock = await p
    .locator('.mobile-tabs')
    .boundingBox({ timeout: 500 })
    .catch(() => null)
  if (metric && dock) {
    await p.locator('.result-card .joint-metric').evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const box = await p.locator('.result-card .joint-metric').boundingBox()
    const header = await p.locator('.work-header').boundingBox()
    assert.ok(box.y + box.height < dock.y && box.y >= header.y + header.height, 'HUD overlaps metrics')
  }
  return result
}
try {
  for (const place of [
    'Traffic Park',
    'ESIC Hospital',
    'Delhi Public School',
    'Indian Overseas Bank',
    'Shiva Temple',
  ]) {
    const result = await solve('Near ' + place)
    assert.equal(result.anchor.name, place)
    await snap('desktop-' + place.replaceAll(' ', '-'))
  }
  await p.setViewportSize({ width: 390, height: 844 })
  await solve('Near ESIC Hospital')
  await snap('mobile-result')
  const created = p.waitForResponse(
    (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/v1/cards',
  )
  await p.getByText('Create Drop Card', { exact: true }).first().click()
  const exact = await (await created).json()
  await p.waitForURL('**/c/pata_*')
  await p.locator('#save button.btn.primary').first().click()
  await p.getByText('Ready Offline', { exact: true }).first().waitFor()
  const url = p.url()
  await snap('saved')
  await p.close()
  await context.setOffline(true)
  p = await context.newPage()
  await p.setViewportSize({ width: 390, height: 844 })
  await p.goto(url)
  await p.getByText('Ready Offline', { exact: true }).first().waitFor()
  const image = p.locator('.drop-map img')
  await image.waitFor()
  assert.ok(
    await image.evaluate(
      (img) =>
        img.complete &&
        img.naturalWidth > 0 &&
        decodeURIComponent(img.src).includes('OpenStreetMap contributors'),
    ),
  )
  await p.waitForTimeout(600)
  await snap('offline')
  await context.setOffline(false)
  await p.goto(`${origin}/c/${exact.fuzzy_id}?cap=${exact.fuzzy_cap}`)
  await p.getByText('Fuzzy area only.', { exact: false }).first().waitFor()
  assert.ok(await p.locator('#save button.btn.primary').first().isDisabled())
  await p.setViewportSize({ width: 1280, height: 720 })
  await p.goto(origin + '/trust')
  await p.locator('.model-col').first().waitFor()
  await p.waitForTimeout(650)
  await snap('trust')
  assert.deepEqual(errors, [])
  console.log('Chromium: 5 OSM sites, mobile HUD, exact card save, offline reopen and locked trust passed.')
} catch (e) {
  if (!p.isClosed()) await snap('browser-error')
  console.error(errors.slice(0, 4))
  throw e
} finally {
  await browser.close()
}
