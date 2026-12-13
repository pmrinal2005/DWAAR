import assert from 'node:assert/strict'
import { cardSchema, resultSchema, validate, outcomes, receiptStates, roles } from '../src/data/contracts'
import { demoCards, fixtures, simulateResolve } from '../src/data/fixtures'
import { inside } from '../src/data/geo'
import { makeScene } from '../src/map/scene'

const f = fixtures(),
  zone = f.graph.coverage_zones[0]
const scenes = f.resolve
  .slice(0, 13)
  .map((result) => makeScene({ result, mode: 'work' }, zone, new Set(), false))
const first = f.resolve[0],
  exact = f.resolve.find((r) => r.digipin)!
const [bounded, fuzzy] = demoCards(first)
const render = (reason: string) => scenes[f.resolve.findIndex((r) => r.reason_code === reason)]
const ringKeys = ['boundary', 'broader', 'core']
assert.equal(roles.length, 4)
assert.deepEqual(new Set(f.resolve.map((x) => x.status)), new Set(outcomes))
assert.deepEqual(new Set(f.trust?.receipts.map((x) => x.state)), new Set(receiptStates))
assert.equal(first.reason_code, 'BOUNDED_AREA_ONLY')
assert.ok(!bounded.digipin)
assert.throws(() => validate(cardSchema, { ...bounded, digipin: exact.digipin }), /Contract mismatch/)
assert.throws(() => validate(cardSchema, { ...fuzzy, route: first.route }), /Contract mismatch/)
for (const length of [1, 2, 3]) validate(cardSchema, { ...bounded, steps: bounded.steps.slice(0, length) })
assert.throws(() => validate(cardSchema, { ...bounded, steps: [] }), /Contract mismatch/)
assert.throws(
  () => validate(cardSchema, { ...bounded, steps: [...bounded.steps, bounded.steps[0]] }),
  /Contract mismatch/,
)
assert.throws(() => validate(resultSchema, { ...first, center: null, geometry: null }), /Contract mismatch/)
assert.throws(
  () => validate(resultSchema, { ...exact, entrance: { status: 'reported', description: 'Unverified' } }),
  /Contract mismatch/,
)
assert.throws(
  () => validate(resultSchema, { ...first, ast: { ...first.ast, coordinates: [0, 0] } }),
  /Parse rejected/,
)
assert.throws(() => validate(resultSchema, { ...first, status: 'SUCCESS' }), /Contract mismatch/)
assert.equal(simulateResolve('Near SBI', 'en', 42).status, 'NEEDS_CLARIFICATION')
assert.equal(simulateResolve('', 'hi', 42).reason_code, 'UNUSABLE_SPEECH')
assert.equal(render('CONTRADICTORY_CONSTRAINTS').shapes.filter((s) => ringKeys.includes(s.key)).length, 0)
assert.equal(render('GATEWAY_OUTAGE').pins.length, 0)
for (const r of f.resolve.slice(0, 13)) {
  if (r.status === 'UNRESOLVABLE' || r.status === 'TEMPORARILY_UNAVAILABLE') {
    const view = makeScene({ result: r, mode: 'work' }, zone, new Set(), false)
    assert.equal(view.pins.length + view.shapes.length, 0)
    assert.equal(r.center, null)
  }
}
assert.ok(render('AMBIGUOUS_FRAME').pins.some((p) => p.type === 'branch' && p.text === 'B'))
assert.ok(
  scenes.some(
    (s) =>
      s.shapes.findIndex((g) => g.key === 'exclusions') > s.shapes.findIndex((g) => g.key === 'core') &&
      s.shapes.some((g) => g.key === 'core'),
  ),
)
for (const r of f.resolve.slice(0, 13)) {
  if (!r.rings) continue
  const { core, broader, boundary } = r.rings
  assert.ok(core.coordinates[0].every((p) => inside(p, broader)))
  assert.ok(broader.coordinates[0].every((p) => inside(p, boundary)))
}
console.log('PataMesh fixture contracts, privacy guards, outcomes and geometry checks passed.')
