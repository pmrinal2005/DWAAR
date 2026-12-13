// Resource creation is intentional: run against a preview origin, not the production project.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  validate,
  schemas,
  resultSchema,
  cardSchema,
  responseSchemas,
  astSchema,
  proposalSchema,
  type Domain,
} from '../src/data/contracts'

const origin = process.env.PATA_TEST_ORIGIN || 'http://127.0.0.1:4173'
const paths: Record<Domain, string> = {
  graph: 'graph',
  observations: 'anchors',
  speech: 'transcribe/config',
  resolve: 'resolutions',
  clarify: 'clarifications',
  cards: 'cards',
  gaps: 'coverage-gaps',
  proposals: 'proposals',
  sponsors: 'sponsor-status',
  trust: 'trust',
  triage: 'triage',
  notifications: 'notifications',
}
let token = ''
async function api(path: string, body?: unknown, headers: Record<string, string> = {}) {
  const form = body instanceof FormData
  const res = await fetch(`${origin}/v1/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    body: form ? body : JSON.stringify(body),
    headers: { 'X-Pata-Session': token, ...(form ? {} : { 'Content-Type': 'application/json' }), ...headers },
    signal: AbortSignal.timeout(body === undefined ? 9000 : 30000),
  })
  assert.ok(res.ok, `${path.split('?')[0]} returned ${res.status}`)
  return res.status === 204 ? null : res.json()
}
async function main() {
  const time = performance.now()
  assert.ok((await api('health')).ok)
  assert.ok(performance.now() - time < 3500)
  token = (await api('session', {})).token
  assert.ok(token)
  for (const key of Object.keys(paths) as Domain[]) {
    validate(schemas[key], await api(paths[key]))
  }
  const anchors = validate(schemas.observations, await api('anchors'))
  const resolve = async (transcript: string) =>
    validate(
      resultSchema,
      await api('resolve', { request_id: randomUUID(), transcript, lang: 'en', input_mode: 'typed' }),
    )
  const places = [
    'ESIC Hospital',
    'Traffic Park',
    'Delhi Public School',
    'Indian Overseas Bank',
    'Shiva Temple',
  ]
  for (const name of places) {
    const anchor = anchors.find((a) => a.name === name)
    assert.ok(anchor && anchor.source === 'osm' && anchor.osm_id)
    const r = await resolve('Near ' + name)
    assert.equal(r.status, 'RESOLVED', name)
    assert.deepEqual(r.anchor_point, anchor.point)
    assert.ok(r.bbox && r.center && r.rings && r.route.length >= 2 && r.proof_hash)
    assert.deepEqual(r.route, r.route_polyline)
    assert.deepEqual(r.rings.boundary, r.rings.search)
    assert.deepEqual(r.exclusions, r.hard_exclusions)
    assert.ok(!r.digipin)
    if (name === 'ESIC Hospital') assert.ok(r.exclusions.length)
  }
  const question = (await resolve('Near SBI')).clarification!
  assert.ok(question && question.candidates.length > 1)
  const selected = validate(
    resultSchema,
    await api('clarify', {
      candidate_id: question.candidate_ids[0],
      token: question.token,
      graph_revision: question.graph_revision,
    }),
  )
  assert.equal(selected.status, 'RESOLVED')
  const no = await resolve('Near Traffic Park not near Traffic Park')
  assert.equal(no.center, null)
  assert.equal(no.geometry, null)
  assert.equal(no.rings, undefined)
  for (const tier of ['exact', 'fuzzy']) {
    const card = validate(cardSchema, await api('cards', { resolution_id: selected.id, tier }))
    assert.equal(card.tier.toLowerCase(), tier)
    assert.ok(card.cap && card.svg?.includes('OpenStreetMap contributors'))
    const url = 'cards/' + card.id
    const cap = '?cap=' + encodeURIComponent(card.cap)
    assert.deepEqual(validate(cardSchema, await api(url + cap)), card)
    validate(
      responseSchemas.ack,
      await api(url + '/recipient-feedback' + cap, {
        choice: 'text',
        correction: 'Integration test',
        report: true,
      }),
    )
    if (card.tier === 'Exact')
      validate(
        responseSchemas.ack,
        await api('observations' + cap, { card_id: card.id, gnss_accuracy_m: 12, provenance: 'manual' }),
      )
  }
  const triage = validate(
    responseSchemas.triage,
    await api('triage/batch', { addresses: ['Near Traffic Park', 'Near SBI'] }),
  )
  assert.equal(triage.rows.length, 2)
  validate(schemas.triage, await api('triage'))
  const report = validate(schemas.trust, await api('trust'))
  assert.ok(report?.locked)
  validate(
    astSchema,
    await api('trust/parse', {
      example_id: report.evaluations[0].example_id,
      run_id: report.run_id,
      model: 'Deterministic',
    }),
  )
  const place = anchors.find((a) => a.name === 'Traffic Park')!
  const check = { point: place.point, name: place.name }
  validate(responseSchemas.duplicates, await api('proposals/duplicates', check))
  if (
    process.env.SUPERVISOR_KEY_1 &&
    process.env.SUPERVISOR_KEY_2 &&
    new URL(origin).hostname === '127.0.0.1'
  ) {
    const form = new FormData()
    form.set(
      'proposal',
      JSON.stringify({
        ...check,
        action: 'Edit',
        target: place.name,
        aliases: place.aliases,
        zone: 'Rourkela',
        evidence: 'Validation draft, reject only',
      }),
    )
    const draft = validate(
      proposalSchema,
      await api('proposals', form, { 'X-Supervisor-Key': process.env.SUPERVISOR_KEY_1 }),
    )
    assert.deepEqual(validate(proposalSchema, await api('proposals/' + draft.id)), draft)
    const rejected = validate(
      proposalSchema,
      await api(
        'proposals/' + draft.id + '/reject',
        {
          expected_payload_hash: draft.hash,
          expected_base_version: draft.base_version,
          reason: 'Contract validation',
        },
        { 'X-Supervisor-Key': process.env.SUPERVISOR_KEY_2 },
      ),
    )
    assert.equal(rejected.state, 'rejected')
  }
  await api('auth/logout', {})
  console.log(
    'Valibot: all read domains, 5 OSM sites, clarification, cards, feedback, observation, triage and locked replay passed.',
  )
}
main().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
