import * as v from 'valibot'

const { object, array, optional, picklist, literal, tuple, nullable } = v
const str = v.string(),
  num = v.number(),
  bool = v.boolean()
const id = v.pipe(str, v.regex(/^[a-zA-Z0-9_-]{1,96}$/))
const date = v.pipe(
  str,
  v.check((s) => Number.isFinite(Date.parse(s)), 'Invalid timestamp'),
)
const url = v.pipe(str, v.regex(/^(https:\/\/|\/(?!\/))/))
const lang = picklist(['en', 'hi', 'or', 'hi-Latn'])
const statuses = ['RESOLVED', 'NEEDS_CLARIFICATION', 'UNRESOLVABLE', 'TEMPORARILY_UNAVAILABLE'] as const
export const reasons = {
  RESOLVED: ['EXACT_GATE_VERIFIED', 'BOUNDED_AREA_ONLY'],
  NEEDS_CLARIFICATION: ['AMBIGUOUS_ANCHOR', 'AMBIGUOUS_FRAME', 'UNDERSPECIFIED'],
  UNRESOLVABLE: ['MISSING_ANCHOR', 'CONTRADICTORY_CONSTRAINTS', 'OUT_OF_COVERAGE', 'UNUSABLE_SPEECH'],
  TEMPORARILY_UNAVAILABLE: ['STT_OUTAGE', 'GATEWAY_OUTAGE', 'SOLVER_TIMEOUT'],
} as const
export const outcomes = [...statuses]
const outcome = { status: picklist(statuses), reason_code: picklist(Object.values(reasons).flat()) }
const xy = tuple([
  v.pipe(num, v.minValue(-180), v.maxValue(180)),
  v.pipe(num, v.minValue(-90), v.maxValue(90)),
])
const line = array(xy)
const loop = v.pipe(
  line,
  v.minLength(4),
  v.check((s) => String(s[0]) === String(s[s.length - 1]), 'Open polygon'),
)
const polygon = object({ type: literal('Polygon'), coordinates: v.pipe(array(loop), v.minLength(1)) })
const region = v.union([
  polygon,
  object({
    type: literal('MultiPolygon'),
    coordinates: v.pipe(array(v.pipe(array(loop), v.minLength(1))), v.minLength(1)),
  }),
])
const bbox = tuple([num, num, num, num])
const place = object({
  id: optional(id),
  source: optional(picklist(['osm', 'hub_verified'])),
  osm_id: optional(nullable(num)),
  version: optional(num),
  graph_revision: optional(num),
  name: str,
  lang,
  aliases: array(str),
  point: xy,
  status: picklist(['canonical', 'provisional', 'deprecated']),
  last_verified: nullable(date),
  half_life_days: num,
})
const access = object({
  point: optional(xy),
  description: str,
  status: picklist(['verified', 'reported', 'unknown']),
  evidence: optional(str),
  closure: optional(object({ source: str, expires_at: date, text: str })),
})
const rings = object({
  core: region,
  broader: region,
  boundary: region,
  search: optional(region),
  areas: tuple([num, num, num]),
})
const geometry = {
  center: xy,
  bbox: optional(bbox),
  route_polyline: optional(line),
  hard_exclusions: optional(array(polygon)),
  anchor_point: optional(xy),
  entrance_point: optional(nullable(xy)),
  vehicle_stop_point: optional(nullable(xy)),
  anchor: optional(place),
  route: line,
  waypoints: array(object({ name: str, point: xy })),
  roads: array(line),
  rings: optional(rings),
  exclusions: array(polygon),
  branches: array(object({ label: str, region: polygon, center: xy })),
  entrance: optional(access),
  stop: optional(access),
  reference: optional(str),
  digipin: optional(v.pipe(str, v.regex(/^[A-Z0-9]{10}$/))),
}
const strict = v.strictObject
const span = strict({
  start: num,
  end: num,
  text: str,
  type: picklist([
    'place_mentions',
    'relations',
    'distances',
    'negations',
    'gate_descriptors',
    'unknown_spans',
  ]),
  distance: optional(picklist(['spoken', 'inferred default'])),
})
export const astSchema = strict({
  schema: literal('patascript_v3'),
  spans: v.pipe(array(span), v.maxLength(20)),
  waypoints: v.pipe(array(str), v.maxLength(20)),
})
export const receiptStates = ['verified', 'unsigned', 'invalid', 'unavailable'] as const
export const receiptSchema = object({
  state: picklist(receiptStates),
  route: str,
  fields: v.record(str, str),
  signature: nullable(str),
})
const token = object({
  token: v.pipe(str, v.nonEmpty()),
  question: str,
  graph_revision: num,
  expires_at: date,
  candidate_ids: array(id),
  candidates: v.pipe(array(object({ id, label: str, point: xy })), v.minLength(1)),
})
export const clarificationSchema = v.pipe(
  token,
  v.check((t) => t.candidates.every((c) => t.candidate_ids.includes(c.id)), 'Invalid candidate ID'),
)
const parser = object({
  name: picklist(['Deterministic', 'Stock', 'Adaption']),
  version: str,
  run_id: optional(str),
  checkpoint: optional(str),
  latency_ms: optional(num),
  repaired: optional(receiptSchema),
})
const base = { id, zone: str, as_of: date, graph_revision: num, lang }
const proof = object({ text: str, evidence: str, layer: str })
const rawResult = object({
  ...base,
  ...geometry,
  center: nullable(xy),
  geometry: optional(nullable(region)),
  proof_hash: optional(str),
  ...outcome,
  text: str,
  operator: str,
  parser,
  ast: optional(astSchema),
  proof: array(proof),
  resolution_rate: optional(num),
  clarification: optional(clarificationSchema),
  missing_anchor: optional(str),
  conflicts: optional(array(str)),
  proven_pair: optional(bool),
  partial: optional(str),
})
const safePin = (r: Pick<v.InferOutput<typeof rawResult>, 'digipin' | 'entrance' | 'reason_code'>) =>
  r.reason_code === 'EXACT_GATE_VERIFIED'
    ? !!r.digipin && r.entrance?.status === 'verified' && !!r.entrance.evidence && !!r.entrance.point
    : !r.digipin
export const resultSchema = v.pipe(
  rawResult,
  v.check((r) => reasons[r.status].some((x) => x === r.reason_code), 'Invalid outcome / reason combination'),
  v.check(
    (r) =>
      r.status === 'RESOLVED'
        ? !!r.center && r.geometry !== null && !!r.rings && !!(r.digipin || r.reference)
        : !r.rings && r.geometry == null && r.center === null,
    'Missing handoff geometry',
  ),
  v.check((r) => r.status !== 'NEEDS_CLARIFICATION' || !!r.clarification, 'Missing clarification token'),
  v.check(
    (r) => !r.clarification || r.clarification.graph_revision === r.graph_revision,
    'Token revision does not match the result',
  ),
  v.check((r) => safePin(r), 'Gate evidence missing'),
)
const cardBase = {
  ...base,
  cap: optional(v.pipe(str, v.regex(/^[\w-]{43}$/))),
  svg: optional(v.pipe(str, v.includes('OpenStreetMap contributors'), v.maxLength(500000))),
  version: num,
  expires_at: date,
  title: str,
  status: literal('RESOLVED'),
}
const audio = object({ url, voice: str, version: str, duration: num })
const step = object({ text: str, audio: optional(audio) })
export const exactSchema = v.pipe(
  object({
    ...cardBase,
    ...geometry,
    tier: literal('Exact'),
    fuzzy_id: optional(id),
    fuzzy_cap: optional(str),
    recipient: optional(tuple([str, str])),
    feedback: optional(str),
    reason_code: picklist(reasons.RESOLVED),
    steps: v.pipe(array(step), v.minLength(1), v.maxLength(3)),
  }),
  v.check((r) => safePin(r), 'Gate evidence missing'),
)
// A fuzzy link is its own payload. Never derive one by hiding fields of an exact card.
export const fuzzySchema = strict({ ...cardBase, tier: literal('Fuzzy'), area: str })
export const cardSchema = v.union([exactSchema, fuzzySchema])
const duplicate = object({ name: str, distance: num, similarity: num, point: xy })
const collaborator = object({ name: str, channel: str, url: optional(url), chat: optional(url) })
export const gapSchema = object({
  id,
  name: str,
  zone: str,
  district: str,
  aliases: array(str),
  lang,
  category: str,
  status: picklist(['Open', 'Drafted', 'Under review']),
  demand: num,
  trend: array(num),
  first: date,
  last: date,
  point: optional(xy),
  duplicate_check: bool,
  history: array(str),
  teammate: optional(collaborator),
})
export const actions = ['Create', 'Edit', 'Alias', 'Merge', 'Rollback', 'Deprecate'] as const
const entity = object({ name: str, aliases: array(str), point: xy, status: str, version: num })
const audit = object({
  reviewer: str,
  action: str,
  before: str,
  after: str,
  timestamp: date,
  graph_revision: num,
})
export const proposalSchema = object({
  id,
  zone: str,
  district: str,
  action: picklist(actions),
  state: picklist(['pending', 'consumed', 'rejected', 'stale']),
  before: nullable(entity),
  after: entity,
  base_version: num,
  current_version: num,
  hash: str,
  proposer: str,
  as_of: date,
  demand: num,
  duplicates: array(duplicate),
  evidence: str,
  attachments: array(str),
  evidence_url: optional(url),
  original: optional(str),
  audit: optional(audit),
  rejection: optional(str),
  gap_id: optional(id),
  teammate: optional(collaborator),
})
const activity = object({ name: str, tool: str, timestamp: date })
const triageRow = object({ id, ...outcome, masked: str, action: str })
const triage = object({ rows: array(triageRow), reviewer_hours: num })
export const roles = ['Rider', 'Supervisor', 'Ops lead', 'Judge-guest'] as const
const identity = object({ name: str, role: picklist(roles), zones: array(str) })
const zone = object({
  name: str,
  crs: str,
  precision_m: num,
  center: xy,
  boundary: polygon,
  anchors: array(place),
  labels: array(object({ name: str, point: xy })),
})
const graph = object({
  bbox: optional(bbox),
  metric_srid: optional(literal(32645)),
  graph_revision: num,
  as_of: date,
  change: str,
  coverage_zones: v.pipe(array(zone), v.minLength(1)),
  user: nullable(identity),
})
export const integrationSchema = object({
  name: str,
  state: picklist(['Live', 'Fallback', 'Recorded Replay', 'Not configured', 'Unavailable']),
  role: str,
  details: v.record(str, nullable(v.union([str, num]))),
  receipt: optional(receiptSchema),
  tools: optional(array(activity)),
  hash: optional(str),
})
const speech = object({ provider: str, configured: bool })
const metric = object({
  model: parser.entries.name,
  accuracy: nullable(num),
  wrong: nullable(num),
  abstention: nullable(num),
  containment: nullable(num),
  area: nullable(num),
  resolution: nullable(num),
  speech: nullable(num),
  ast: nullable(astSchema),
})
const evaluation = object({
  example_id: optional(id),
  cohort: str,
  language: str,
  transcript: str,
  models: tuple([metric, metric, metric]),
})
const report = object({
  name: str,
  checks: array(
    object({ name: str, state: picklist(['Pass', 'Fail', 'Untested']), evidence: optional(str) }),
  ),
})
const replay = object({
  result: resultSchema,
  why: str,
  origin: picklist(['Synthetic', 'Consented']),
  baseline: xy,
})
export const trustSchema = object({
  date,
  run_id: str,
  dataset: str,
  checkpoint: str,
  version: str,
  locked: bool,
  promotion: picklist(['Promoted', 'Not promoted', 'Pending']),
  evaluations: array(evaluation),
  replays: array(replay),
  receipts: array(receiptSchema),
  pair: array(object({ phrase: str, parse: str })),
  rejections: nullable(num),
  gates: array(report),
  limitations: array(str),
})
const notice = object({
  id,
  type: picklist(['proposal', 'graph', 'card', 'integration', 'clarification']),
  text: str,
  timestamp: date,
  href: v.pipe(str, v.regex(/^\/(?!\/)/)),
  read: bool,
})
const cell = object({ region: polygon, demand: num, zone: str })
export const schemas = {
  resolve: array(resultSchema),
  clarify: array(clarificationSchema),
  cards: array(cardSchema),
  observations: array(place),
  gaps: object({ items: array(gapSchema), cells: array(cell) }),
  proposals: object({ items: array(proposalSchema), activity: array(activity) }),
  triage: object({ limit: num, private_rows: array(triageRow), historical: array(triageRow) }),
  trust: nullable(trustSchema),
  sponsors: array(integrationSchema),
  notifications: array(notice),
  graph,
  speech,
}
export const responseSchemas = {
  duplicates: array(duplicate),
  transcribe: object({ text: str, lang, confidence: optional(nullable(num)), review_token: optional(str) }),
  triage,
  ack: v.union([object({ ok: literal(true) }), object({ accepted: literal(true) })]),
  audio: v.pipe(array(audio), v.minLength(1), v.maxLength(3)),
}
export type Domain = keyof typeof schemas
export type Payloads = { [K in Domain]: v.InferOutput<(typeof schemas)[K]> }
export type Source = 'Demo data' | 'Live' | 'Recorded Replay' | 'Saved copy' | 'Unavailable'
export type Result = v.InferOutput<typeof resultSchema>
export type Status = Result['status']
export type Reason = Result['reason_code']
export type Lang = Result['lang']
export type Position = v.InferOutput<typeof xy>
export type Polygon = v.InferOutput<typeof polygon>
export type Region = v.InferOutput<typeof region>
export function polygons(area: Region): Polygon[] {
  return area.type === 'Polygon'
    ? [area]
    : area.coordinates.map((coordinates) => ({ type: 'Polygon', coordinates }))
}
export type Anchor = v.InferOutput<typeof place>
export type Receipt = v.InferOutput<typeof receiptSchema>
export type Ast = v.InferOutput<typeof astSchema>
export type Card = v.InferOutput<typeof cardSchema>
export type Exact = v.InferOutput<typeof exactSchema>
export type Fuzzy = v.InferOutput<typeof fuzzySchema>
export type Gap = v.InferOutput<typeof gapSchema>
export type Proposal = v.InferOutput<typeof proposalSchema>
export type Duplicate = Proposal['duplicates'][number]
export type TriageBatch = v.InferOutput<typeof triage>
export type Identity = v.InferOutput<typeof identity>
export type Zone = v.InferOutput<typeof zone>
export type Trust = v.InferOutput<typeof trustSchema>
export type Draft = {
  name: string
  aliases: string[]
  action: Proposal['action']
  point: Position
  zone: string
  target?: string
  evidence: string
  file?: File
  gap_id?: string
}

export function validate<S extends v.GenericSchema>(schema: S, input: unknown): v.InferOutput<S> {
  const parsed = v.safeParse(schema, input)
  if (parsed.success) return parsed.output
  const issue = parsed.issues[0]
  const path = issue.path?.map((p) => String(p.key)).join('.') || 'payload'
  const msg =
    path.includes('ast.') && issue.type === 'strict_object'
      ? 'Parse rejected: contained disallowed field'
      : 'Contract mismatch'
  throw Error(`${msg}: ${path} (${issue.type})`)
}
