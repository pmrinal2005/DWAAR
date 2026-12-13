import { useEffect, useState, useSyncExternalStore } from 'react'
import type { GenericSchema, InferOutput } from 'valibot'
import {
  type Card,
  type Domain,
  type Draft,
  type Payloads,
  type Position,
  type Proposal,
  type Result,
  type Source,
  type Lang,
  type TriageBatch,
  cardSchema,
  proposalSchema,
  responseSchemas,
  resultSchema,
  schemas,
  validate,
} from './contracts'
import {
  demoCards,
  demoDuplicates,
  draftProposal,
  fixtures,
  identifier,
  samples,
  simulateResolve,
} from './fixtures'
import { errorText, loadScript, wait } from '../utils/browser'

// History, active-token and notification feeds are safe empty compatibility reads.
export const routes: Record<Domain, string> = {
  graph: 'graph',
  resolve: 'resolutions',
  clarify: 'clarifications',
  observations: 'anchors',
  cards: 'cards',
  gaps: 'coverage-gaps',
  proposals: 'proposals',
  triage: 'triage',
  trust: 'trust',
  sponsors: 'sponsor-status',
  notifications: 'notifications',
  speech: 'transcribe/config',
}
export const domains = Object.keys(routes) as Domain[]
export type Query<T> = {
  data?: T
  source: Source
  loading?: boolean
  error?: string
  updated: number
  version: number
}
export type Override = 'auto' | 'live' | 'demo'
type Config = {
  apiUrl?: string
  sources?: Partial<Record<Domain, string>>
  healthUrl?: string
  styleUrl?: string
  attribution?: string
  supabaseUrl?: string
  supabaseKey?: string
  eventsUrl?: string
}
const env = import.meta.env
const defaults: Config = {
  apiUrl: env.VITE_API_URL,
  styleUrl: env.VITE_MAP_STYLE_URL,
  supabaseUrl: env.VITE_SUPABASE_URL,
  supabaseKey: env.VITE_SUPABASE_ANON_KEY,
  sources: {},
  healthUrl: undefined,
  eventsUrl: undefined,
  attribution: undefined,
}
export const config: Config = { ...defaults }
const dev = env.DEV
export const overrides: Partial<Record<Domain, Override>> = {}
const cache = new Map<Domain, Query<unknown>>()
const signatures = new Map<Domain, string>()
const listeners = new Set<() => void>()
const requestIds = new Map<Domain, number>()
let version = 0
let configRead = false
let healthError = ''
const emit = () => {
  version++
  listeners.forEach((cb) => cb())
}
const subscribe = (cb: () => void) => {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}
export function base(k: Domain) {
  return (config.sources?.[k] ?? config.apiUrl ?? '').replace(/\/$/, '')
}
function isDemo(k: Domain) {
  if (base(k)) return false
  // Geometry-bearing domains must change source together. Never mix a
  // live overlay with a simulated graph, gap, resolution or card.
  if (
    ['graph', 'resolve', 'clarify', 'observations', 'gaps', 'proposals', 'cards'].includes(k) &&
    (base('graph') || base('observations') || base('resolve'))
  )
    return false
  return overrides[k] !== 'live'
}
const endpoint = (key: Domain, path: string) => {
  if (base(key) !== '/v1') throw Error('Expected a same-origin /v1 endpoint')
  return `/v1/${path}`
}
function restoreDemo() {
  const f = fixtures()
  // Only simulated actions persist in this tab. No live response enters session storage.
  try {
    const updates = JSON.parse(sessionStorage.getItem('pm-demo-v3') || '{}')
    for (const key of Object.keys(updates) as Domain[]) {
      const patch = updates[key]
      if (key === 'resolve' || key === 'cards') {
        const list = [
          ...validate(schemas[key], patch),
          ...f[key].filter((e) => !patch.some((v: { id: string }) => v.id === e.id)),
        ]
        Object.assign(f, { [key]: list })
      } else if (key in schemas) Object.assign(f, { [key]: validate(schemas[key], patch) })
    }
  } catch {
    /* An expired demo session is disposable. */
  }
}
function persistDemo(key: Domain) {
  try {
    const updates = JSON.parse(sessionStorage.getItem('pm-demo-v3') || '{}')
    const f = fixtures()
    updates[key] =
      key === 'resolve' ? f.resolve.slice(0, 30) : key === 'cards' ? f.cards.slice(0, 40) : f[key]
    sessionStorage.setItem('pm-demo-v3', JSON.stringify(updates))
  } catch {
    /* Private window: keep the demo in memory. */
  }
}
function put(key: Domain, data: unknown, source: Source, error?: string) {
  const old = cache.get(key)
  const signature = source === 'Live' ? JSON.stringify(data) : ''
  if (
    old &&
    !old.loading &&
    old.source === source &&
    old.error === error &&
    (old.data === data || (source === 'Live' && signatures.get(key) === signature))
  ) {
    old.updated = Date.now()
    return
  }
  signatures.set(key, signature)
  cache.set(key, {
    data,
    source,
    error,
    loading: false,
    updated: Date.now(),
    version: (old?.version ?? 0) + 1,
  })
  emit()
  if (source === 'Live' && !old?.loading)
    requestAnimationFrame(() => {
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
      document.querySelectorAll('[data-repo="' + key + '"]').forEach((el) =>
        el.animate([{ boxShadow: '0 0 0 2px var(--primary)' }, { boxShadow: '0 0 0 2px transparent' }], {
          duration: 800,
        }),
      )
    })
}
export function snapshot<K extends Domain>(key: K) {
  return cache.get(key) as Query<Payloads[K]>
}
export function useRepo<K extends Domain>(key: K) {
  return useSyncExternalStore(subscribe, () => snapshot(key))
}
export function useSources() {
  useSyncExternalStore(subscribe, () => version)
  return domains.map((k) => ({ key: k, ...snapshot(k) }))
}
export function setOverride(k: Domain, v: Override) {
  if (!dev || base(k)) return
  overrides[k] = v
  void refresh(k)
}
const sessionKey = 'pm-ephemeral-v1'
let issuing: Promise<string> | undefined
let sessionInUse: string | undefined
function storedSession() {
  try {
    return JSON.parse(localStorage.getItem(sessionKey) || 'null') as {
      token: string
      expires_at: number
    } | null
  } catch {
    return null
  }
}
async function issueSession() {
  const current = storedSession()
  if (current?.token && current.expires_at * 1000 > Date.now() + 30000) return current.token
  const r = await fetch('/v1/session', {
    method: 'POST',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(9000),
  })
  if (!r.ok) throw Error('Session unavailable')
  const data = await r.json()
  if (typeof data?.token !== 'string' || !Number.isFinite(data.expires_at)) throw Error('Invalid session')
  localStorage.setItem(sessionKey, JSON.stringify(data))
  return data.token as string
}
async function session(): Promise<string> {
  const cached = storedSession()
  let token = cached?.token
  if (!token || !cached || cached.expires_at * 1000 <= Date.now() + 30000) {
    if (!issuing)
      issuing = (async () =>
        navigator.locks
          ? await navigator.locks.request(sessionKey, issueSession)
          : await issueSession())().finally(() => {
        issuing = undefined
      })
    token = await issuing
  }
  if (!token) throw Error('Session unavailable')
  if (sessionInUse && sessionInUse !== token) {
    location.reload()
    throw Error('Private session renewed')
  }
  sessionInUse = token
  return token
}
export async function resetSession(demo: boolean) {
  if (!demo) await json('/v1/auth/logout', {}).catch(() => null)
  localStorage.removeItem(sessionKey)
  sessionStorage.removeItem('pm-demo-v3')
  sessionStorage.removeItem('pm-consent')
  if ('caches' in window) await caches.delete('pm-drop-v3')
}
async function json(url: string, body?: unknown, supervisorKey?: string) {
  if (!url.startsWith('/v1/')) throw Error('Expected a first-party endpoint')
  const form = body instanceof FormData
  const token = await session()
  const response = await fetch(url, {
    cache: 'no-store',
    redirect: 'error',
    credentials: 'same-origin',
    method: body === undefined ? 'GET' : 'POST',
    signal: AbortSignal.timeout(body ? 30000 : 9000),
    headers: {
      'X-Pata-Session': token,
      ...(!form && body ? { 'Content-Type': 'application/json' } : {}),
      ...(supervisorKey ? { 'X-Supervisor-Key': supervisorKey } : {}),
    },
    body: form ? body : body === undefined ? undefined : JSON.stringify(body),
  })
  if (response.status === 204) return { ok: true }
  if (response.status === 401 && storedSession()?.token === token) localStorage.removeItem(sessionKey)
  const value = await response.json().catch(() => undefined)
  if (!response.ok)
    throw Error(
      typeof value?.reason === 'string'
        ? value.reason.slice(0, 300)
        : `Request unavailable (${response.status})`,
    )
  if (value === undefined) throw Error('Contract mismatch: expected JSON')
  return value as unknown
}
export async function refresh(key: Domain) {
  const id = (requestIds.get(key) ?? 0) + 1
  requestIds.set(key, id)
  try {
    if (healthError && !configRead) throw Error(healthError)
    if (isDemo(key)) return put(key, fixtures()[key], 'Demo data')
    if (!base(key)) throw Error('No endpoint configured')
    if (healthError) throw Error(healthError)
    const response = await json(endpoint(key, routes[key]))
    if (id !== requestIds.get(key)) return
    // The optional history lane is deferred. A successful empty compatibility
    // read must not erase the current browser's just-issued clarification.
    if (key === 'resolve' && Array.isArray(response) && !response.length && snapshot(key).source === 'Live')
      return
    put(key, validate(schemas[key], response), 'Live')
  } catch (err) {
    if (id === requestIds.get(key)) put(key, undefined, 'Unavailable', errorText(err))
  }
}
let activeStream = ''
let detach = () => {}
const events: Record<string, Domain[]> = {
  resolutions: ['resolve'],
  clarifications: ['clarify', 'resolve'],
  pending_commits: ['proposals', 'notifications'],
  coverage_gap_queue: ['gaps'],
  graph_revision: ['graph', 'observations'],
  sponsor_health: ['sponsors', 'speech'],
  teamski_activity: ['proposals', 'gaps'],
  notifications: ['notifications'],
}
const handleEvent = (name: string) => events[name]?.forEach((k) => void refresh(k))
async function stream() {
  const { eventsUrl, supabaseUrl, supabaseKey } = config
  const signature = [eventsUrl, supabaseUrl, supabaseKey].join(':')
  if (activeStream === signature) return
  detach()
  activeStream = signature
  const close: Array<() => void> = []
  detach = () => close.forEach((fn) => fn())
  if (eventsUrl && new URL(eventsUrl, location.origin).origin === location.origin) {
    const es = new EventSource(eventsUrl, { withCredentials: true })
    for (const name of Object.keys(events)) es.addEventListener(name, () => handleEvent(name))
    es.addEventListener('resolve_stage', (e) => {
      try {
        window.dispatchEvent(new CustomEvent('pm-stage', { detail: JSON.parse(e.data) }))
      } catch {
        /* Invalid events cannot change a result. */
      }
    })
    close.push(() => es.close())
  }
  if (supabaseUrl && supabaseKey && new URL(supabaseUrl, location.origin).origin === location.origin) {
    await loadScript('/vendor/supabase.js')
    const sdk = (window as unknown as { supabase: typeof import('@supabase/supabase-js') }).supabase
    const db = sdk.createClient(supabaseUrl, supabaseKey)
    const channel = db.channel('patamesh-status')
    Object.keys(events).forEach((table) =>
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, () => handleEvent(table)),
    )
    channel.subscribe()
    close.push(() => void db.removeChannel(channel))
  }
}
let checking = false
export async function checkSources() {
  if (checking || !navigator.onLine) return
  checking = true
  try {
    const c = await fetch('/patamesh.json', { cache: 'no-store', signal: AbortSignal.timeout(3500) })
      .then((r) => r.json())
      .catch(() => null)
    if (!c || typeof c !== 'object' || Array.isArray(c)) {
      healthError = 'Configuration unavailable'
      await Promise.all(domains.map((k) => refresh(k)))
      return
    }
    Object.assign(config, defaults, c)
    if (!configRead && domains.some(isDemo)) restoreDemo()
    configRead = true
    healthError = ''
    if (config.healthUrl) {
      try {
        if (config.healthUrl !== '/v1/health') throw Error('Invalid health URL')
        const r = await fetch(config.healthUrl, { cache: 'no-store', signal: AbortSignal.timeout(3500) })
        if (!r.ok) healthError = 'Health check failed'
      } catch {
        healthError = 'Health check unavailable'
      }
    }
    if (!healthError && domains.some((k) => !!base(k))) {
      try {
        await session()
      } catch {
        healthError = 'Session unavailable'
      }
    }
    void stream().catch(() => {
      activeStream = ''
    })
    await Promise.all(domains.map((k) => refresh(k)))
  } finally {
    checking = false
  }
}
export function startData() {
  if (cache.size) return
  domains.forEach((k) => cache.set(k, { source: 'Unavailable', loading: true, updated: 0, version: 0 }))
  void checkSources()
  window.addEventListener('storage', (event) => {
    if (event.key === sessionKey && event.oldValue) location.reload()
  })
  window.addEventListener('online', () => void checkSources())
  setInterval(() => {
    if (document.visibilityState === 'visible') void checkSources()
  }, 20000)
  window.addEventListener('focus', () => {
    if (!configRead || config.apiUrl) void checkSources()
  })
}
export function setDemo<K extends Domain>(key: K, value: Payloads[K]) {
  if (!isDemo(key)) return
  fixtures()[key] = value
  persistDemo(key)
  put(key, value, 'Demo data')
}
function requireSource(k: Domain, expected?: Source) {
  const source = snapshot(k).source
  if (!navigator.onLine || source === 'Unavailable') throw Error('This action needs a connection.')
  if (expected && source !== expected) throw Error('Source changed. Refresh before continuing.')
  return source
}
export async function send<S extends GenericSchema>(
  key: Domain,
  path: string,
  body: unknown,
  schema: S,
  simulate: () => unknown,
  expected?: Source,
  supervisorKey?: string,
): Promise<InferOutput<S>> {
  const source = requireSource(key, expected)
  let raw: unknown
  if (source === 'Live') {
    try {
      raw = await json(endpoint(key, path), body, supervisorKey)
    } catch (error) {
      if (error instanceof TypeError || error instanceof DOMException)
        throw Error('Unavailable. Check your connection and retry.')
      throw error
    }
  } else {
    await wait(480)
    raw = simulate()
  }
  requireSource(key, source)
  return validate(schema, raw)
}
export function useDetail<K extends 'proposals' | 'cards'>(key: K, id?: string, variantCap?: string) {
  type Value = K extends 'proposals' ? Proposal : Card
  const repo = useRepo(key)
  const [item, set] = useState<{ id: string; data?: Value; error?: string; version: number }>()
  const [attempt, retry] = useState(0)
  const list = key === 'cards' ? snapshot('cards').data : snapshot('proposals').data?.items
  const demo = list?.find((c) => c.id === id) as Value | undefined
  const remote = !!id && !!base(key) && !isDemo(key) && !repo.loading && !healthError
  const cap =
    variantCap ||
    (key === 'cards' && location.pathname === '/c/' + id
      ? new URLSearchParams(location.search).get('cap')
      : null)
  useEffect(() => {
    if (!remote || !id || !navigator.onLine) return
    let current = true
    const path =
      endpoint(key, routes[key] + '/' + encodeURIComponent(id)) +
      (cap !== null ? '?cap=' + encodeURIComponent(cap) : '')
    const read = () =>
      json(path)
        .then((value) => {
          const data = validate(key === 'cards' ? cardSchema : proposalSchema, value) as Value
          if (data.id !== id) throw Error('Contract mismatch: wrong resource ID')
          if (current) set({ id, data, version: repo.version })
        })
        .catch((e) => {
          if (current) set({ id, error: errorText(e), version: repo.version })
        })
    void read()
    const timer = setInterval(read, 25000)
    return () => {
      current = false
      clearInterval(timer)
    }
  }, [key, id, remote, repo.version, attempt, cap])
  const match = item?.id === id ? item : undefined
  return {
    data: remote ? match?.data : demo,
    source: (remote ? (match?.data ? 'Live' : 'Unavailable') : repo.source) as Source,
    loading: repo.loading || (remote && !match),
    error: remote ? match?.error : repo.error,
    retry: () => {
      retry((n) => n + 1)
      void refresh(key)
    },
  }
}
function addResult(r: Result) {
  const old = snapshot('resolve').data || []
  const list = [r, ...old.filter((a) => a.id !== r.id)]
  if (isDemo('resolve')) {
    setDemo('resolve', list)
    if (r.clarification) setDemo('clarify', [r.clarification, ...fixtures().clarify])
  } else {
    put('resolve', list.slice(0, 50), 'Live')
    if (r.reason_code === 'MISSING_ANCHOR') void refresh('gaps')
  }
  return r
}
export const api = {
  async resolve(text: string, lang: Lang, request_id: string, source: Source, review_token?: string) {
    return addResult(
      await send(
        'resolve',
        'resolve',
        {
          transcript: text,
          lang,
          request_id,
          input_mode: review_token ? 'voice_reviewed' : 'typed',
          review_token,
        },
        resultSchema,
        () => simulateResolve(text, lang, fixtures().graph.graph_revision),
        source,
      ),
    )
  },
  async clarify(r: Result, id: string) {
    const token = r.clarification!
    if (!token.candidate_ids.includes(id) || Date.parse(token.expires_at) <= Date.now())
      throw Error('This question expired.')
    const source = requireSource('resolve')
    const result = await send(
      'clarify',
      'clarify',
      { token: token.token, candidate_id: id, graph_revision: token.graph_revision },
      resultSchema,
      () => simulateResolve(r.text, r.lang, fixtures().graph.graph_revision, id),
      source,
    )
    if (source === 'Demo data')
      setDemo(
        'clarify',
        fixtures().clarify.filter((t) => t.token !== token.token),
      )
    requireSource('resolve', source)
    return addResult(result)
  },
  async transcribe(blob: Blob, source: Source) {
    const form = new FormData()
    form.append('audio', blob)
    return send(
      'speech',
      'transcribe',
      form,
      responseSchemas.transcribe,
      () => ({ ...samples[0], confidence: 0.92 }),
      source,
    )
  },
  async createCard(r: Result, tier: 'Exact' | 'Fuzzy') {
    const source = requireSource('resolve')
    const existing =
      source === 'Demo data' ? fixtures().cards.find((c) => c.id === r.id && c.tier === 'Exact') : undefined
    const variant =
      existing?.tier === 'Exact' ? fixtures().cards.find((c) => c.id === existing.fuzzy_id) : undefined
    const pair = source === 'Live' ? [] : existing && variant ? [existing, variant] : demoCards(r)
    const card = await send(
      'cards',
      'cards',
      { resolution_id: r.id, tier: tier.toLowerCase() },
      cardSchema,
      () => pair[tier === 'Exact' ? 0 : 1],
      source,
    )
    if (card.tier !== tier) throw Error('Contract mismatch: privacy tier')
    if (source === 'Demo data')
      setDemo('cards', [...pair, ...fixtures().cards.filter((c) => !pair.some((a) => a.id === c.id))])
    else void refresh('cards')
    return card
  },
  duplicates(name: string, point: Position) {
    return send('proposals', 'proposals/duplicates', { name, point }, responseSchemas.duplicates, () =>
      demoDuplicates(name, point),
    )
  },
  async draft(draft: Draft, proposer: string, key?: string) {
    requireSource('graph', requireSource('proposals'))
    const form = new FormData()
    form.append('proposal', JSON.stringify({ ...draft, file: undefined }))
    if (draft.file) form.append('attachment', draft.file)
    const row = await send(
      'proposals',
      'proposals',
      form,
      proposalSchema,
      () => draftProposal(draft, proposer),
      undefined,
      key,
    )
    if (isDemo('proposals')) {
      const f = fixtures()
      setDemo('proposals', { ...f.proposals, items: [row, ...f.proposals.items] })
      if (draft.gap_id)
        setDemo('gaps', {
          ...f.gaps,
          items: f.gaps.items.map((g) =>
            g.id === draft.gap_id ? { ...g, status: 'Drafted', duplicate_check: true } : g,
          ),
        })
    } else void refresh('proposals')
    return row
  },
  async decide(
    p: Proposal,
    action: 'approve' | 'reject' | 'redraft',
    reviewer: string,
    reason: string,
    key?: string,
  ) {
    requireSource('graph', requireSource('proposals'))
    const row = await send(
      'proposals',
      `proposals/${p.id}/${action}`,
      {
        expected_payload_hash: p.hash,
        expected_base_version: p.base_version,
        ...(action === 'reject' ? { reason } : {}),
      },
      proposalSchema,
      () => {
        const f = fixtures(),
          current = f.proposals.items.find((x) => x.id === p.id)
        if (!current || current.state !== p.state || (action !== 'redraft' && current.state !== 'pending'))
          throw Error('This proposal is no longer pending.')
        if (action === 'redraft')
          return {
            ...p,
            id: 'prop_' + identifier(),
            state: 'pending',
            current_version: p.current_version,
            base_version: p.current_version,
            proposer: reviewer,
            as_of: new Date().toISOString(),
          }
        if (action === 'reject') return { ...p, state: 'rejected', rejection: reason }
        if (reviewer === p.proposer || p.current_version !== p.base_version)
          throw Error('Approval not permitted')
        return {
          ...p,
          state: 'consumed',
          audit: {
            reviewer,
            action: p.action,
            before: p.hash,
            after: 'demo_' + identifier(),
            timestamp: new Date().toISOString(),
            graph_revision: f.graph.graph_revision + 1,
          },
        }
      },
      undefined,
      key,
    )
    if (isDemo('proposals')) {
      const f = fixtures()
      setDemo('proposals', {
        ...f.proposals,
        items: [row, ...f.proposals.items.filter((q) => q.id !== row.id)],
      })
      if (row.audit) {
        const place: Payloads['observations'][number] = {
          name: row.after.name,
          point: row.after.point,
          aliases: row.after.aliases,
          lang: 'en',
          status: 'provisional',
          last_verified: null,
          half_life_days: 30,
        }
        setDemo('graph', {
          ...f.graph,
          graph_revision: row.audit.graph_revision,
          as_of: row.audit.timestamp,
          change: `${row.action}: ${row.after.name}`,
          coverage_zones: f.graph.coverage_zones.map((z) => ({
            ...z,
            anchors: [place, ...z.anchors.filter((a) => a.name !== row.before?.name)],
          })),
        })
        setDemo('observations', f.graph.coverage_zones[0].anchors)
        setDemo('gaps', { ...f.gaps, items: f.gaps.items.filter((g) => g.id !== row.gap_id) })
      }
    } else {
      void refresh('proposals')
      void refresh('graph')
      void refresh('observations')
      void refresh('gaps')
    }
    return row
  },
  async triage(addresses: string[]) {
    const batch = await send('triage', 'triage/batch', { addresses }, responseSchemas.triage, () => {
      const rows = addresses.map((text, i) => {
        const r = simulateResolve(text, 'en', fixtures().graph.graph_revision)
        return {
          id: `row_${i + 1}`,
          masked: text.replace(/\S+/g, (s) => s[0].replace(/\d/, '*') + '***').slice(0, 44),
          status: r.status,
          reason_code: r.reason_code,
          action: r.status === 'RESOLVED' ? 'Check handoff area' : 'Request address detail',
        }
      })
      return { rows, reviewer_hours: rows.filter((r) => r.status !== 'RESOLVED').length / 30 }
    })
    if (!isDemo('triage')) void refresh('triage')
    return batch
  },
  async privateReview(rows: TriageBatch['rows']) {
    await send('triage', 'triage/review', { ids: rows.map((r) => r.id) }, responseSchemas.ack, () => ({
      ok: true,
    }))
    if (isDemo('triage')) {
      const t = fixtures().triage
      put('triage', (fixtures().triage = { ...t, private_rows: [...rows, ...t.private_rows] }), 'Demo data')
    } else void refresh('triage')
  },
}
