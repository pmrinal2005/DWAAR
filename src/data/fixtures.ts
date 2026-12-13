import {
  type Anchor,
  type Ast,
  type Draft,
  type Exact,
  type Fuzzy,
  type Gap,
  type Lang,
  type Payloads,
  type Position,
  type Proposal,
  type Reason,
  type Receipt,
  type Result,
  type Trust,
  type Zone,
  reasons,
  outcomes,
  receiptStates,
  schemas,
  validate,
} from './contracts'
import { circle, distance, move, polygon } from './geo'

const now = Date.now()
const day = 86400000
const ago = (seconds: number) => new Date(now - seconds * 1000).toISOString()
const names = ['Ananya Rao', 'Rohan Das', 'Priya Singh', 'Vikram Sahu', 'Neha Patel', 'Aman Sen']
export const samples: { lang: Lang; text: string }[] = [
  { lang: 'hi-Latn', text: 'Hanuman Mandir ke peeche, second lane left, yellow gate' },
  { lang: 'hi', text: 'सेक्टर सात में मंदिर के पीछे, दूसरी गली में पीला गेट' },
  { lang: 'or', text: 'ଇସ୍ପାତ ମାର୍କେଟ ପଛରେ ଦ୍ୱିତୀୟ ଗଳି, ହଳଦିଆ ଗେଟ୍' },
]
export const modelDefaults = { orders: 1000, rate: 8, cost: 55, flagged: 20, capture: 40, review: 3 }
export const demoIdentity = { name: 'Arjun Mehta', role: 'Supervisor' as const, zones: ['Rourkela'] }
const landmarks: [string, number, number, string][] = [
  ['Hanuman Mandir', 84.84525, 22.25563, 'हनुमान मंदिर'],
  ['SBI Market Branch', 84.86608, 22.25851, 'State Bank of India'],
  ['Ispat Market', 84.85479, 22.26307, 'ଇସ୍ପାତ ମାର୍କେଟ'],
  ['Sector 7 Chowk', 84.8402, 22.25, 'Sector Seven'],
  ['Ispat Stadium', 84.86233, 22.24686, 'इस्पात स्टेडियम'],
  ['Nehru Park', 84.86596, 22.26061, 'Ispat Nehru Park'],
  ['Rourkela Junction', 84.86312, 22.22857, 'Railway Station'],
  ['SBI Chhend', 84.8183, 22.246, 'SBI'],
  ['Traffic Park', 84.86899, 22.25479, 'Traffic Garden'],
]
const anchors: Anchor[] = landmarks.map(([name, x, y, alias], i) => ({
  name,
  point: [x, y],
  lang: 'en',
  aliases: [alias],
  status: i === 3 ? 'provisional' : i === 8 ? 'deprecated' : 'canonical',
  last_verified: i === 3 ? null : ago((i + 3) * 86400),
  half_life_days: 30,
}))
const zone: Zone = {
  name: 'Rourkela',
  center: [84.8507, 22.2488],
  crs: 'EPSG:32645',
  precision_m: 1,
  anchors,
  boundary: polygon([
    [84.79, 22.222],
    [84.799, 22.253],
    [84.829, 22.275],
    [84.872, 22.275],
    [84.913, 22.264],
    [84.92, 22.221],
    [84.868, 22.206],
    [84.819, 22.211],
  ]),
  labels: (
    [
      ['Sector 15', 84.8463, 22.2625],
      ['Sector 16', 84.8501, 22.2585],
      ['Sector 18', 84.8567, 22.2612],
      ['Sector 17', 84.8563, 22.2566],
      ['Sector 19', 84.8679, 22.2577],
      ['Sector 5', 84.8618, 22.2513],
      ['Sector 6', 84.8558, 22.2502],
      ['Sector 7', 84.8452, 22.2489],
      ['Sector 4', 84.8695, 22.247],
      ['Sector 20', 84.8754, 22.2518],
      ['Civil Township', 84.819, 22.225],
      ['Udit Nagar', 84.85, 22.2272],
      ['Basanti Colony', 84.841, 22.237],
      ['NIT Rourkela', 84.901, 22.251],
      ['Ring Road', 84.8514, 22.25417],
      ['Ring Road', 84.8631, 22.25395],
      ['Sector 2', 84.886, 22.245],
      ['Panposh', 84.8114, 22.234],
      ['Chhend Colony', 84.8167, 22.246],
    ] as [string, number, number][]
  ).map(([name, x, y]) => ({ name, point: [x, y] })),
}
const graph = {
  graph_revision: 42,
  as_of: ago(1920),
  change: 'Sector 19 entrance evidence updated',
  coverage_zones: [zone],
  user: demoIdentity,
}
const receipts: Receipt[] = receiptStates.map((state, i) => ({
  state,
  route: '/v1/resolve',
  fields:
    i === 0
      ? ({ request_id: 'demo_req_53d9', operation: 'parse_recovery', digest: 'a98c74f689d2' } as Record<
          string,
          string
        >)
      : {},
  signature: i === 0 ? 'demo:2de71395df51fd013786de4ed3a1b61b' : i === 2 ? 'demo:invalid' : null,
}))

function parse(text: string): Ast {
  const spans: Ast['spans'] = []
  const get = (type: Ast['spans'][0]['type'], match: RegExp) => {
    for (const m of text.matchAll(match))
      spans.push({
        type,
        text: m[0],
        start: m.index!,
        end: m.index! + m[0].length,
        ...(type === 'distances' ? { distance: 'spoken' as const } : {}),
      })
  }
  get(
    'place_mentions',
    /Hanuman Mandir|Ispat (?:Market|Stadium)|mandir|SBI|[\w]+ Nagar|[\w]+ (?:Chowk|Pul|Temple|Market|Park)|Sector \d+|मंदिर|सेक्टर सात|ଇସ୍ପାତ ମାର୍କେଟ/gi,
  )
  get('gate_descriptors', /(?:yellow|blue|red|main) gate|पीला गेट|ହଳଦିଆ ଗେଟ୍/gi)
  get('relations', /near|behind|ke peeche|left|right|opposite|पीछे|ପଛରେ/gi)
  get('distances', /\d+ m(?:eters)?|(?:first|second|third|2nd) lane|दूसरी गली|ଦ୍ୱିତୀୟ ଗଳି/gi)
  get('negations', /(?:not |except |nahi)[^,]*/gi)
  if (!spans.length) get('unknown_spans', /.+/g)
  if (!spans.some((s) => s.type === 'distances'))
    spans.push({
      type: 'distances',
      start: text.length,
      end: text.length,
      text: 'nearby',
      distance: 'inferred default',
    })
  const sorted = spans
    .sort((a, b) => a.start - b.start)
    .filter((s, i, a) => !i || s.start >= a[i - 1].end)
    .slice(0, 18)
  return {
    schema: 'patascript_v3',
    spans: sorted,
    waypoints: sorted
      .filter((s) => ['place_mentions', 'distances', 'gate_descriptors'].includes(s.type))
      .map((s) => s.text),
  }
}
const route: Position[] = [
  anchors[0].point,
  [84.84874, 22.25588],
  [84.84867, 22.25425],
  [84.85168, 22.25404],
  [84.8537, 22.254],
  [84.85353, 22.25726],
  [84.85889, 22.25755],
  [84.85874, 22.25824],
  [84.85993, 22.25832],
  [84.86069, 22.259],
  [84.8626, 22.2589],
]
const demoRoads: Position[][] = [
  route,
  [
    [84.8589, 22.25695],
    [84.86446, 22.2571],
    [84.8647, 22.25986],
  ],
  [
    [84.849, 22.2542],
    [84.8537, 22.254],
    [84.85916, 22.25385],
    [84.8645, 22.254],
  ],
  [
    [84.85874, 22.25824],
    [84.85993, 22.25832],
    [84.8627, 22.2608],
  ],
]
const texts: [string, Lang, Reason, number][] = [
  [samples[0].text, 'hi-Latn', 'BOUNDED_AREA_ONLY', 0],
  ['Near SBI, Sector 19', 'en', 'AMBIGUOUS_ANCHOR', 1],
  [samples[2].text, 'or', 'EXACT_GATE_VERIFIED', 2],
  ['Shiv Mandir ke paas, Sector 7', 'hi-Latn', 'MISSING_ANCHOR', 3],
  [samples[1].text, 'hi', 'EXACT_GATE_VERIFIED', 3],
  ['Right of Ispat Stadium, near the main road', 'en', 'AMBIGUOUS_FRAME', 4],
  ['Behind Nehru Park, not near the main road', 'en', 'BOUNDED_AREA_ONLY', 5],
  ['Ispat Market, near bus stand', 'en', 'GATEWAY_OUTAGE', 2],
  ['North and south of Sector 7 Chowk', 'en', 'CONTRADICTORY_CONSTRAINTS', 3],
  ['Near the temple in Ranchi', 'en', 'OUT_OF_COVERAGE', 0],
  ['Rourkela Junction, main gate', 'en', 'EXACT_GATE_VERIFIED', 6],
  ['SBI Chhend ke peeche, blue gate', 'hi-Latn', 'BOUNDED_AREA_ONLY', 7],
  ['Traffic Park, second lane', 'en', 'SOLVER_TIMEOUT', 8],
]
function demoResult(
  text: string,
  lang: Lang,
  reason: Reason,
  index: number,
  id: string,
  revision = 42,
): Result {
  const status = outcomes.find((s) => reasons[s].some((r) => r === reason))!
  const anchor = anchors[index],
    point = anchor.point
  const path: Position[] =
    index === 0
      ? route
      : [point, move(point, 74, 0), move(point, 78, 87), move(point, 181, 89), move(point, 203, 125)]
  const center = path[path.length - 1],
    resolved = status === 'RESOLVED',
    gate = reason === 'EXACT_GATE_VERIFIED',
    excluded = /not near/i.test(text),
    conflict = reason === 'CONTRADICTORY_CONSTRAINTS'
  const r = index === 0 ? 321 : gate ? 31 : 94
  const ast = parse(text)
  const ambiguous = reason === 'AMBIGUOUS_FRAME'
  const choices = ambiguous
    ? ['From the main road', 'Facing the entrance', 'From the east stand'].map((label, i) => ({
        id: 'branch_' + i,
        label,
        point: move(point, [-124, 4, 156][i], [14, 128, -22][i]),
      }))
    : [anchors[1], anchors[7]].map((a, i) => ({ id: 'sbi_' + i, label: a.name, point: a.point }))
  const ringSet = (scale: number) => {
    const ring = circle(center, r * scale)
    if (excluded && scale > 0.5)
      ring.coordinates.push(circle(move(center, -r * 0.57, 0), r * 0.103).coordinates[0].reverse())
    return ring
  }
  const area = (scale: number) =>
    Math.round(Math.PI * r * r * (scale * scale - (excluded && scale > 0.5 ? 0.103 ** 2 : 0)))
  const approach = /right/i.test(text) ? 'Turn right at the lane' : 'Second lane on the left'
  const showAnchor = resolved || ambiguous || conflict
  const result: Result = {
    id,
    operator: names[index % names.length],
    graph_revision: revision,
    as_of: new Date().toISOString(),
    zone: zone.name,
    text,
    lang,
    status,
    reason_code: reason,
    center: resolved ? center : null,
    anchor: showAnchor ? anchor : undefined,
    ast: reason === 'STT_OUTAGE' ? undefined : ast,
    parser: {
      name: 'Deterministic',
      version: 'demo',
      latency_ms: 215,
      repaired: index === 2 ? receipts[0] : undefined,
    },
    route: resolved ? path : conflict ? [point, move(point, 0, 130), move(point, 0, -130)] : [],
    roads: resolved ? (index === 0 ? demoRoads : [path]) : [],
    waypoints: resolved
      ? [
          { point, name: anchor.name },
          { point: path[index === 0 ? 4 : 1], name: 'Ring Road' },
          { point: path[index === 0 ? 6 : 2], name: approach },
        ]
      : [],
    rings: resolved
      ? {
          core: ringSet(0.32),
          broader: ringSet(0.71),
          boundary: ringSet(1),
          areas: [area(0.32), area(0.71), area(1)],
        }
      : undefined,
    proof: showAnchor
      ? [
          { text: anchor.name, evidence: 'public landmark', layer: 'anchor' },
          {
            text: approach,
            evidence: excluded ? 'weak road-normal' : 'directed graph approach',
            layer: 'route',
          },
          {
            text: ast.spans.find((s) => s.type === 'distances')?.text || 'Nearby',
            evidence: 'distance constraint',
            layer: 'broader',
          },
          ...(excluded || conflict
            ? [{ text: 'Exclusion applied', evidence: 'spoken constraint', layer: 'exclusions' }]
            : []),
          ...(resolved
            ? [
                {
                  text: gate ? 'Entrance located' : 'Search Boundary built',
                  evidence: gate ? 'verified entrance' : 'bounded area',
                  layer: 'core',
                },
              ]
            : []),
        ]
      : [],
    resolution_rate: resolved ? 83.4 : undefined,
    exclusions: excluded
      ? [circle(move(center, -r * 0.57, 0), r * 0.103)]
      : conflict
        ? [circle(move(point, 0, 92), 100), circle(move(point, 0, -92), 100)]
        : [],
    branches: ambiguous
      ? choices.map((a, i) => ({ label: 'ABC'[i], region: circle(a.point, 64, 36, 0.8), center: a.point }))
      : [],
  }
  if (status === 'NEEDS_CLARIFICATION')
    result.clarification = {
      token: `token_${id}`,
      question: ambiguous ? 'Which direction are you coming from?' : 'Which SBI branch do you mean?',
      candidates: choices,
      graph_revision: revision,
      candidate_ids: choices.map((a) => a.id),
      expires_at: new Date(Date.now() + 180000).toISOString(),
    }
  if (reason === 'MISSING_ANCHOR') result.missing_anchor = 'Shiv Mandir'
  if (conflict) {
    result.conflicts = ['North of the chowk', 'South of the chowk']
    result.proven_pair = true
  }
  if (resolved) {
    result.entrance = gate
      ? {
          status: 'verified',
          point: center,
          evidence: 'Surveyed public entrance',
          description: 'Yellow entrance, facing the approach lane.',
        }
      : { status: 'unknown', description: 'Entrance not yet verified' }
    result.stop = {
      status: 'reported',
      point: move(center, -Math.round(r * 0.6), -Math.round(r * 0.35)),
      description: 'Stop before the turn. Continue on foot.',
      closure: excluded
        ? { source: 'Local steward', text: 'Seasonal closure', expires_at: ago(-86400) }
        : undefined,
    }
    result.reference = '4FK928T3M6'
    if (gate) result.digipin = '4FK928T3P9'
  }
  return result
}
export function simulateResolve(text: string, lang: Lang, revision: number, answer?: string) {
  const entry = texts.find((t) => t[0] === text)
  let reason: Reason = !text.trim()
    ? 'UNUSABLE_SPEECH'
    : entry?.[2] ||
      (/\bsbi\b/i.test(text)
        ? 'AMBIGUOUS_ANCHOR'
        : /ranchi|delhi|mumbai|kolkata|out of coverage/i.test(text)
          ? 'OUT_OF_COVERAGE'
          : /north and south/i.test(text)
            ? 'CONTRADICTORY_CONSTRAINTS'
            : /missing|shiv mandir/i.test(text)
              ? 'MISSING_ANCHOR'
              : /timeout/i.test(text)
                ? 'SOLVER_TIMEOUT'
                : 'BOUNDED_AREA_ONLY')
  if (answer) reason = 'BOUNDED_AREA_ONLY'
  const i = answer?.startsWith('sbi') ? (answer === 'sbi_1' ? 7 : 1) : (entry?.[3] ?? 0)
  const r = demoResult(text, lang, reason, i, 'pata_' + identifier(), revision)
  r.operator = demoIdentity.name
  return r
}
export function identifier() {
  return crypto.getRandomValues(new Uint32Array(2)).join('').slice(0, 14)
}

function history() {
  const results = validate(
    schemas.resolve,
    texts.map(([text, lang, reason, i], n) => ({
      ...demoResult(text, lang, reason, i, 'pata_' + (0x8f23ad - n * 31997).toString(16).toUpperCase()),
      operator: names[n % 6],
      as_of: ago([18, 130, 305, 530, 802, 1150][n] ?? n * 240),
    })),
  )
  // The historical buckets contain the same result shape as an interactive run.
  const totals = [
    [159, 214, 134, 235, 188, 151, 203],
    [29, 28, 17, 36, 26, 19, 31],
    [7, 5, 4, 9, 6, 4, 7],
    [2, 2, 2, 3, 3, 1, 2],
  ]
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  const records: Result[] = [...results]
  for (let back = 0; back < 14; back++)
    outcomes.forEach((status, k) => {
      const set = results.filter((r) => r.status === status)
      const count = (back < 7 ? totals[k][6 - back] : [163, 29, 8, 3][k]) - (!back ? set.length : 0)
      const latest = back ? start.getTime() - (back - 1) * day : now - 3600000
      const interval = Math.max(0, latest - (start.getTime() - back * day)) / count
      for (let i = 0; i < count; i++)
        records.push({
          ...set[i % set.length],
          id: `pata_${(0x54a640 - records.length * 193).toString(16).toUpperCase()}`,
          as_of: new Date(latest - (i + 0.5) * interval).toISOString(),
        })
    })
  return records.sort((a, b) => b.as_of.localeCompare(a.as_of))
}
export function demoCards(
  r: Result,
  id = 'pata_' + identifier(),
  fuzzyId = 'pata_' + identifier(),
): [Exact, Fuzzy] {
  const base = {
    zone: r.zone,
    lang: r.lang,
    graph_revision: r.graph_revision,
    as_of: r.as_of,
    status: 'RESOLVED' as const,
    expires_at: ago(-187200),
    version: 1,
  }
  const steps =
    r.lang === 'or'
      ? ['ଇସ୍ପାତ ମାର୍କେଟକୁ ଯାଆନ୍ତୁ', 'ଦ୍ୱିତୀୟ ଗଳିରେ ବାମକୁ ଯାଆନ୍ତୁ', 'ହଳଦିଆ ଗେଟ୍ ପାଖରେ ରୁହନ୍ତୁ']
      : r.lang === 'hi'
        ? ['मंदिर से शुरू करें', 'दूसरी गली में बाएँ मुड़ें', 'पीले गेट पर रुकें']
        : [
            `Start at ${r.anchor?.name}`,
            'Take the second left',
            r.digipin ? 'Look for the yellow gate' : 'Check the handoff area',
          ]
  const recipient: [string, string] =
    r.lang === 'or'
      ? ['ବଜାର ପାଖରେ', 'ଦ୍ୱିତୀୟ ଗଳିରେ']
      : r.lang === 'hi'
        ? ['मंदिर के पीछे', 'दूसरी गली में']
        : ['Behind the landmark', 'Beside the second lane']
  const fuzzy: Fuzzy = {
    ...base,
    title: 'Rourkela handoff area',
    id: fuzzyId,
    tier: 'Fuzzy',
    area: 'Rourkela, Odisha',
  }
  const exact: Exact = {
    ...base,
    title: r.anchor?.name || r.zone,
    id,
    fuzzy_id: fuzzy.id,
    tier: 'Exact',
    reason_code: r.digipin ? 'EXACT_GATE_VERIFIED' : 'BOUNDED_AREA_ONLY',
    recipient,
    steps: [{ text: steps[0] }, { text: steps[1] }, { text: steps[2] }],
    center: r.center!,
    anchor: r.anchor,
    entrance: r.entrance,
    stop: r.stop,
    route: r.route,
    roads: r.roads,
    waypoints: r.waypoints,
    exclusions: r.exclusions,
    branches: [],
    rings: r.rings,
    reference: r.reference,
    digipin: r.digipin,
  }
  return [exact, fuzzy]
}
const gapNames: [string, string, string, string, number, number, number][] = [
  ['Shiv Mandir', 'शिव मंदिर', 'Sector 7', 'Temple', 48, 84.8407, 22.25],
  ['Koel Pul', 'କୋଏଲ ପୋଲ', 'Koel Nagar', 'Bridge', 36, 84.8977, 22.265],
  ['Daily Market', 'Daily Bazaar', 'Udit Nagar', 'Market', 29, 84.8497, 22.227],
  ['Pani Tanki', 'पानी टंकी', 'Sector 16', 'Tower', 24, 84.8491, 22.259],
  ['Hanuman Chowk', 'हनुमान चौक', 'Chhend', 'Chowk', 21, 84.824, 22.241],
  ['Sector 5 Nala', 'Canal bridge', 'Sector 5', 'Bridge', 18, 84.863, 22.25],
  ['ବାସନ୍ତୀ ବଜାର', 'Basanti Market', 'Basanti Colony', 'Market', 14, 84.831, 22.24],
  ['Shakti Mandir', 'Shakti Temple', 'Sector 19', 'Temple', 11, 84.869, 22.257],
]
const gaps: Gap[] = gapNames.map(([name, alias, district, category, demand, x, y], i) => ({
  id: `gap_${482 - i}`,
  name,
  aliases: [alias],
  district,
  category,
  demand,
  zone: zone.name,
  lang: i === 6 ? 'or' : 'en',
  status: i === 1 ? 'Drafted' : i === 3 ? 'Under review' : 'Open',
  trend: [2 + i, 4, 3 + i, 7, 5, 9, 8 + i, 12],
  first: ago((3 + i) * 86400),
  last: ago((i + 1) * 862),
  point: i === 7 ? undefined : [x, y],
  duplicate_check: i === 1 || i === 3,
  history: ['Public alias collected', 'Demand updated from aggregate mentions'],
  teammate: { name: names[(i + 2) % 6], channel: '#rourkela-ops' },
}))
export function demoDuplicates(name: string, p: Position) {
  return anchors
    .map((a) => ({
      name: a.name,
      point: a.point,
      distance: Math.round(distance(a.point, p)),
      similarity: name.toLowerCase().includes(a.name.split(' ')[0].toLowerCase()) ? 91 : 65,
    }))
    .filter((a) => a.distance < 1100 || a.similarity > 90)
    .sort((a, b) => b.similarity - a.similarity || a.distance - b.distance)
    .slice(0, 3)
}
export function draftProposal(d: Draft, proposer: string): Proposal {
  const g = gaps.find((x) => x.id === d.gap_id)
  const before = anchors.find((x) => x.name === d.target)
  return {
    id: 'prop_' + identifier().slice(0, 7),
    zone: d.zone,
    district: g?.district || d.zone,
    action: d.action,
    state: 'pending',
    proposer,
    as_of: new Date().toISOString(),
    demand: g?.demand || 0,
    gap_id: d.gap_id,
    before: before ? { ...before, version: 2 } : null,
    after: { name: d.name, point: d.point, aliases: d.aliases, status: 'provisional', version: before ? 3 : 1 },
    base_version: before ? 2 : 0,
    current_version: before ? 2 : 0,
    hash: 'demo_' + identifier(),
    evidence: d.evidence,
    duplicates: demoDuplicates(d.name, d.point),
    attachments: d.file ? [d.file.name] : [],
  }
}
const proposals: Proposal[] = (['pending', 'pending', 'stale', 'consumed'] as const).map((state, i) => {
  const g = gaps[[1, 3, 4, 2][i]],
    point = g.point!
  const d = draftProposal(
    {
      name: g.name,
      point,
      zone: g.zone,
      action: i === 0 ? 'Edit' : 'Create',
      aliases: g.aliases,
      target: i === 0 ? anchors[3].name : undefined,
      gap_id: g.id,
      evidence: 'Public signage and independent landmark mentions checked.',
    },
    i === 1 ? demoIdentity.name : names[2 + i],
  )
  return {
    ...d,
    id: `prop_${217 - i}`,
    state,
    current_version: i === 2 ? 3 : d.current_version,
    hash: `a58c0d27e64fc1ef9eb299ea830abc352532c08abc871049cef30ac2468103f${i}`,
    as_of: ago((i + 1) * 1300),
    teammate: g.teammate,
  }
})
const activity = ['draft_landmark_proposal', 'check_landmark_duplicates', 'get_coverage_gaps'].map(
  (tool, i) => ({ name: names[2], tool, timestamp: ago(1300 + i * 179) }),
)
const integrations: Payloads['sponsors'] = [
  {
    name: 'Adaption AI',
    state: 'Not configured',
    role: 'Parses spoken directions into PataScript.',
    details: {
      'Served model': 'Deterministic (demo)',
      'Run ID': null,
      'Dataset revision': null,
      Checkpoint: null,
      Latency: null,
      'Credit balance': null,
    },
  },
  {
    name: 'Prune Pro',
    state: 'Not configured',
    role: 'Gateway recovery and receipt verification.',
    details: {
      Gateway: 'Not configured',
      'Shield rejections': null,
      'Upstream key / quota / cap': 'Not validated',
    },
    receipt: receipts[3],
  },
  {
    name: 'Teamski Pro MCP',
    state: 'Not configured',
    role: 'Collaborative review of public landmarks.',
    details: { Channel: '#rourkela-ops' },
    tools: activity,
  },
  {
    name: 'STT provider',
    state: 'Not configured',
    role: 'Transcribes a recording after consent.',
    details: { Provider: '(demo) cloud STT' },
  },
  {
    name: 'ElevenLabs TTS',
    state: 'Not configured',
    role: 'Produces spoken route briefs.',
    details: { Voice: 'Browser voice (best effort)' },
  },
  {
    name: 'Backend / DB / Solver',
    state: 'Not configured',
    role: 'Builds the handoff geometry.',
    details: { solver_version: null, metric_srid: 32645, precision_m: 1 },
  },
]
function trust(records: Result[]): Trust {
  const cohorts = ['Surveyed entrances', 'Map-derived POIs', 'Synthetic fixtures']
  const evaluations: Trust['evaluations'] = cohorts.flatMap((cohort, i) =>
    ['Hinglish', 'Hindi', 'Odia'].map((language, j) => {
      const transcript = samples[j].text
      const models = (['Deterministic', 'Stock', 'Adaption'] as const).map((model, k) => {
        const ast = parse(transcript),
          n = i + j
        ast.waypoints = ast.waypoints.slice(0, k + 1)
        return {
          model,
          ast,
          accuracy: [72, 82, 91][k] - n,
          wrong: [4.2, 5.8, 2.1][k] + n * 0.5,
          abstention: [22, 15, 12][k] + n,
          containment: [68, 74, 85][k] - n,
          area: [350, 460, 260][k] + n * 30,
          resolution: [76, 81, 86][k] - n,
          speech: [64, 73, 82][k] - n,
        }
      })
      return {
        cohort,
        language,
        transcript,
        models: [models[0], models[1], models[2]] as Trust['evaluations'][number]['models'],
      }
    }),
  )
  const checks = [
    ['Model', 'Locked split', 'Wrong-confident rate', 'Parser contract guard'],
    ['Geometry & Offline', 'Ring nesting', 'Exclusions enforced', 'Airplane-mode reopen'],
    [
      'Governance & Privacy',
      'Rejects direct SQL writes',
      'Rejects self-approval',
      'Rejects reused approval',
      'Cross-tenant card access fails',
      'Fuzzy zero-leak audit',
    ],
    ['Sponsor Proof', 'Published evaluation', 'Verified gateway receipts', 'Teamski MCP connected'],
  ]
  return {
    date: ago(86400),
    run_id: 'demo_eval_040',
    dataset: 'rkl-v3',
    checkpoint: 'a1b2c38bb0d760ce',
    version: 'Adaption v3 (demo)',
    locked: true,
    promotion: 'Pending',
    evaluations,
    receipts,
    rejections: null,
    replays: [0, 5, 3].map((idx, i) => ({
      result: records[idx],
      origin: 'Synthetic',
      why: [
        'A nearby point is not a verified entrance.',
        'The word right depends on the direction of approach.',
        'A similar name led to the wrong public landmark.',
      ][i],
      baseline: move(records[idx].center ?? zone.center, -180, 80),
    })),
    pair: [
      { phrase: 'Left of the temple', parse: 'relation: left_of' },
      { phrase: 'Right of the temple', parse: 'relation: right_of' },
    ],
    gates: checks.map(([name, ...list], i) => ({
      name,
      checks: list.map((check, j) => ({
        name: check,
        state: i === 3 ? 'Untested' : i === 1 && j === 2 ? 'Fail' : 'Pass',
        evidence: i === 3 ? undefined : `demo_report_${i + 1}.${j + 1}`,
      })),
    })),
    limitations: [
      'Not turn-by-turn navigation.',
      'Triage is advisory, not an enforcement system.',
      'No payments or health domains.',
      'Explicit coverage zones only.',
      'Rings are uncalibrated until validated.',
    ],
  }
}
let demo: Payloads | undefined
export function fixtures() {
  if (demo) return demo
  const records = history()
  const cards = [0, 2, 4, 6].flatMap((i, n) =>
    demoCards(records[i], records[i].id, ['pata_C7A3D8', 'pata_A3DEF4', 'pata_6B4D22', 'pata_721C58'][n]),
  )
  const raw: Payloads = {
    graph,
    resolve: records,
    observations: anchors,
    clarify: records.slice(0, 10).flatMap((r) => (r.clarification ? [r.clarification] : [])),
    cards,
    gaps: {
      items: gaps,
      cells: gaps
        .filter((g) => g.point)
        .map((g) => ({
          region: circle([Math.round(g.point![0] * 100) / 100, Math.round(g.point![1] * 100) / 100], 530, 6),
          demand: g.demand,
          zone: g.zone,
        })),
    },
    proposals: { items: proposals, activity },
    triage: {
      limit: 1000,
      private_rows: [],
      historical: [
        {
          id: 'row_demo',
          masked: 'Sector 7, ***',
          status: 'NEEDS_CLARIFICATION',
          reason_code: 'AMBIGUOUS_FRAME',
          action: 'Confirm approach',
        },
      ],
    },
    trust: trust(records),
    sponsors: integrations,
    speech: { provider: '(demo) cloud STT', configured: false },
    notifications: [
      {
        id: 'nt1',
        type: 'proposal',
        text: 'Koel Pul is awaiting review',
        timestamp: ago(1320),
        href: '/hub/approve/prop_217',
        read: false,
      },
      {
        id: 'nt2',
        type: 'graph',
        text: 'Map updated to revision 42',
        timestamp: graph.as_of,
        href: '/speak',
        read: false,
      },
      {
        id: 'nt3',
        type: 'clarification',
        text: 'An SBI branch needs clarification',
        timestamp: ago(90),
        href: '/speak?id=' + records[1].id,
        read: false,
      },
    ],
  }
  demo = Object.fromEntries(
    Object.keys(raw).map((key) => {
      const k = key as keyof Payloads
      // Each immutable history template has already passed the result contract.
      return [k, k === 'resolve' ? records : validate(schemas[k], raw[k])]
    }),
  ) as Payloads
  return demo
}
