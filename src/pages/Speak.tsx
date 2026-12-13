import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight,
  CheckCircle2,
  CircleHelp,
  GitBranch,
  History,
  MapPinned,
  Mic,
  Plus,
  RotateCw,
  Share2,
  SlidersHorizontal,
} from 'lucide-react'
import { api, refresh, useRepo } from '../data/client'
import { outcomes, type Source, type Position, type Result } from '../data/contracts'
import { identifier } from '../data/fixtures'
import MapView from '../map/MapView'
import { ZonePill } from '../ui/Shell'
import { Workbench } from '../ui/Workbench'
import {
  AstViewer,
  Composer,
  PipelineStepper,
  TranscriptEditor,
  stages,
  type InputText,
} from '../ui/Transcript'
import { DigipinBlock, EntranceVehiclePair, ProofTree, ResultMeta, verified } from '../ui/Handoff'
import {
  Banner,
  DemoBanner,
  Empty,
  ErrorState,
  JointMetric,
  Link,
  MiniRoute,
  ModalView,
  Outcome,
  Panel,
  Popover,
  Provenance,
  QueryState,
  Ring,
  Segments,
  Spinner,
} from '../ui/base'
import { useApp, go, param } from '../ui/context'
import { explanations, labels, languageNames, shareWarning, t } from '../ui/messages'
import { errorText, formatDate, langOf, rel, shortId, useNow, wait } from '../utils/browser'

function HistoryList({ items, selected, source }: { items: Result[]; selected?: string; source: Source }) {
  const [limit, set] = useState(18)
  return (
    <div className="stack history-list">
      {items.slice(0, limit).map((r) => (
        <Link
          key={r.id}
          className={'tile selectable history-entry ' + (selected === r.id ? 'selected' : '')}
          href={'/speak?id=' + r.id}
        >
          <div className="between">
            <strong className="row mono">
              <History size={16} />#{shortId(r.id)}
            </strong>
            <Provenance source={source} />
          </div>
          <div className="between">
            <Outcome status={r.status} />
            <small title={formatDate(r.as_of, true)}>{rel(r.as_of)}</small>
          </div>
          <p lang={r.lang}>{r.text}</p>
          <div lang={r.lang}>
            <MiniRoute ast={r.ast} />
          </div>
          <div className="row">
            <span className="chip">{languageNames[r.lang]}</span>
            <span className="chip">
              {r.parser.name}
              {source === 'Demo data' ? ' (demo)' : ''}
            </span>
          </div>
        </Link>
      ))}
      {items.length > limit && (
        <button className="btn outline" onClick={() => set(limit + 20)}>
          {t('Show more')}
        </button>
      )}
      {!items.length && (
        <Empty title={t('No resolutions yet')}>
          <Link className="btn primary" href="/speak">
            {t('New resolve')}
          </Link>
        </Empty>
      )}
    </div>
  )
}
function Clarification({
  r,
  source,
  answer,
  highlight,
  preview,
  expire,
  floating = false,
  busy,
}: {
  r: Result
  source: Source
  answer: (id: string) => void
  highlight: (s?: string) => void
  preview: (index: number) => void
  expire?: () => void
  floating?: boolean
  busy: boolean
}) {
  const q = r.clarification!,
    now = useNow(500),
    seconds = Math.max(0, Math.ceil((Date.parse(q.expires_at) - now) / 1000))
  const fired = useRef(false)
  useEffect(() => {
    if (!seconds && !busy && !fired.current && expire) {
      fired.current = true
      expire()
    }
  }, [seconds, busy, expire])
  return (
    <div className={floating ? 'clarify-float glass' : 'clarify'}>
      <div className="row">
        <CircleHelp size={21} />
        <strong className="grow" lang={langOf(q.question)}>
          {seconds ? q.question : 'This question expired. Re-resolving\u2026'}
        </strong>
        <span role="timer" aria-label={`${seconds} seconds remaining`}>
          <Ring progress={seconds / 180} size={48}>
            {seconds}s
          </Ring>
        </span>
      </div>
      {floating && <Provenance source={source} />}
      {seconds > 0 && (
        <div className="options">
          {q.candidates.map((c, i) => (
            <button
              className="btn outline"
              key={c.id}
              onMouseEnter={() => highlight(c.id)}
              onMouseLeave={() => highlight()}
              onFocus={() => highlight(c.id)}
              onBlur={() => highlight()}
              disabled={busy}
              onClick={() => (floating ? preview(i) : answer(c.id))}
            >
              <span>{r.branches[i]?.label || i + 1}</span>
              <span lang={langOf(c.label)}>{c.label}</span>
            </button>
          ))}
        </div>
      )}
      {floating && <small>{t('Preview on the map, then confirm in Session.')}</small>}
    </div>
  )
}
function Resolved({ item: r, focus }: { item: Result; focus: (p: Position) => void }) {
  const [busy, set] = useState(false),
    [error, show] = useState(''),
    [chooser, choose] = useState(false)
  async function create(share: boolean, tier: 'Exact' | 'Fuzzy' = 'Exact') {
    set(true)
    show('')
    try {
      const card = await api.createCard(r, tier)
      go('/c/' + card.id + (share ? '?share=1' : ''))
    } catch (e) {
      show(errorText(e))
      choose(false)
    } finally {
      set(false)
    }
  }
  return (
    <>
      <div className="row">
        <CheckCircle2 className="green" size={20} />
        <h3>{t('Handoff area found')}</h3>
      </div>
      <div>
        <span className={'chip ' + (verified(r) ? 'good' : 'info')}>
          {verified(r) ? 'Exact gate verified' : 'Bounded area only'}
        </span>
      </div>
      {r.rings && <JointMetric area={r.rings.areas} resolution={r.resolution_rate} />}
      <DigipinBlock item={r} />
      <EntranceVehiclePair item={r} focus={focus} />
      <button className="btn primary" disabled={busy} onClick={() => void create(false)}>
        {busy ? <Spinner /> : <MapPinned />}
        {t('Create Drop Card')}
      </button>
      <div className="between text-sm">
        <button className="text-link" onClick={() => choose(true)}>
          <Share2 size={15} />
          {t('Share')}
        </button>
        <a
          className="text-link"
          href={
            r.center
              ? `https://www.openstreetmap.org/?mlat=${r.center[1]}&mlon=${r.center[0]}#map=17/${r.center[1]}/${r.center[0]}`
              : undefined
          }
          target="_blank"
          rel="noreferrer"
          title={t('Not validated navigation')}
        >
          {t('Open in external maps')} <ArrowUpRight size={16} />
        </a>
      </div>
      {chooser && (
        <ModalView title={t('Share a Drop Card')} onClose={() => choose(false)}>
          <div className="stack">
            <Banner>{shareWarning}</Banner>
            <button disabled={busy} className="btn primary" onClick={() => void create(true)}>
              {t('Exact')}
            </button>
            <button disabled={busy} className="btn outline" onClick={() => void create(true, 'Fuzzy')}>
              {t('Fuzzy')}
            </button>
            <small>{t('Fuzzy strips precise geometry, exact DIGIPIN, route text and photo metadata.')}</small>
          </div>
        </ModalView>
      )}
      {error && <ErrorState error={error} retry={() => void create(false)} />}
    </>
  )
}
function Failure({
  r,
  source,
  reset,
  retry,
}: {
  r: Result
  source: Source
  reset: () => void
  retry: () => void
}) {
  const { draft, zone } = useApp(),
    reason = r.reason_code
  return (
    <>
      <Banner kind={r.status === 'UNRESOLVABLE' ? 'warn' : 'neutral'}>
        {reason === 'MISSING_ANCHOR'
          ? `We don't have ${r.missing_anchor || 'this landmark'} on the public map yet`
          : explanations[reason]}
      </Banner>
      {r.conflicts?.map((s, i) => (
        <span key={i} className={r.proven_pair ? 'rose' : ''}>
          {s}
        </span>
      ))}
      {r.partial && (
        <p>
          <strong>{t('Partial, deterministic only')}</strong>
          <br />
          {r.partial}
        </p>
      )}
      {reason === 'OUT_OF_COVERAGE' && (
        <p>
          {t('Coverage is limited to')} {zone?.name}.
        </p>
      )}
      {reason === 'MISSING_ANCHOR' && (
        <button className="btn primary" onClick={() => draft({ name: r.missing_anchor, source })}>
          <Plus />
          {t('Propose this landmark')}
        </button>
      )}
      {r.status === 'TEMPORARILY_UNAVAILABLE' && reason !== 'STT_OUTAGE' ? (
        <button className="btn outline" onClick={retry}>
          {t('Retry')}
        </button>
      ) : (
        <button className="btn outline" onClick={reset}>
          {t('Use typed input')}
        </button>
      )}
    </>
  )
}
export default function Speak() {
  const { params, zone, mobile } = useApp(),
    q = useRepo('resolve'),
    g = useRepo('graph'),
    tokenRepo = useRepo('clarify')
  const id = params.get('id'),
    rerun = params.get('rerun'),
    filter = params.get('status'),
    historyTab = params.get('tab') === 'History'
  const list = useMemo(() => q.data?.filter((x) => x.zone === zone?.name) || [], [q.data, zone?.name])
  const [last, setLast] = useState<Result>(),
    [input, setInput] = useState<InputText>(),
    [stage, setStage] = useState(0),
    [mode, setMode] = useState('Voice'),
    [error, setError] = useState('')
  const [highlight, mark] = useState<string>(),
    [focus, locate] = useState<Position>(),
    [frozen, freeze] = useState<Result>()
  const current = list.find((x) => x.id === id),
    busy = stage === 2 || stage === 3
  const result =
    frozen?.id === id && g.data && frozen.graph_revision !== g.data.graph_revision ? frozen : current
  const r = result || (!input && !id && historyTab ? last : undefined)
  const revision = g.data?.graph_revision
  const req = useRef(''),
    confirmed = useRef(false)
  const token =
    tokenRepo.source === q.source
      ? tokenRepo.data?.find((c) => c.token === r?.clarification?.token)
      : undefined
  const display = token && r ? { ...r, clarification: token } : r
  useEffect(() => {
    const stageChange = (e: Event) => {
      const event = (e as CustomEvent).detail
      if (event?.request_id === req.current && ['Parse', 'Solve'].includes(event.stage))
        setStage(stages.indexOf(event.stage))
    }
    window.addEventListener('pm-stage', stageChange)
    return () => window.removeEventListener('pm-stage', stageChange)
  }, [])
  useEffect(() => {
    if (current) {
      freeze(current)
      setLast(current)
      setInput(undefined)
      setStage(4)
    } else if (!id && !rerun && !historyTab && !params.has('review')) {
      setInput(undefined)
      setStage(0)
    }
    setError('')
    locate(undefined)
    mark(undefined)
  }, [id, q.source, !!current, zone?.name, params.get('new')])
  useEffect(() => {
    const from = list.find((x) => x.id === rerun)
    const text = from?.text ?? (window.history.state?.prefill as string | undefined)
    if (text != null && rerun) {
      setInput({ text, lang: from?.lang || langOf(text), source: q.source })
      setStage(1)
      confirmed.current = false
    }
  }, [rerun, q.source, !!list.find((x) => x.id === rerun)])
  useEffect(() => {
    const a = zone?.anchors.find((a) => a.name === params.get('anchor'))
    if (a) locate(a.point)
  }, [zone, params.get('anchor')])
  function reset(type = 'Voice') {
    req.current = ''
    setMode(type)
    setInput(undefined)
    setStage(0)
    setError('')
    confirmed.current = false
    go('/speak?new=' + Date.now())
  }
  function review(text: InputText) {
    setInput(text)
    setStage(1)
    confirmed.current = false
    setError('')
  }
  async function resolve(text: string, answerId?: string, auto = false) {
    if (busy) return
    if (auto && !confirmed.current && q.source !== 'Demo data' && r) {
      go('/speak?rerun=' + r.id)
      return
    }
    confirmed.current = true
    setError('')
    setStage(answerId ? 3 : 2)
    const run = identifier()
    req.current = run
    try {
      const response =
        answerId && r
          ? api.clarify(r, answerId)
          : api.resolve(text, input?.lang || r?.lang || langOf(text), run, q.source, input?.review_token)
      const timer = setTimeout(() => {
        if (req.current === run) setStage(3)
      }, 235)
      const item = await response.finally(() => clearTimeout(timer))
      if (q.source === 'Demo data') await wait(170)
      if (req.current !== run) return
      setInput(undefined)
      setLast(item)
      setStage(4)
      go('/speak?id=' + item.id)
    } catch (e) {
      setError(errorText(e))
      setStage(r ? 4 : 1)
    }
  }
  function preview(i: number) {
    const c = display?.clarification?.candidates[i]
    if (c) {
      locate([...c.point])
      mark(c.id)
    }
  }
  const clarification =
    display?.clarification && display.status === 'NEEDS_CLARIFICATION'
      ? {
          r: display,
          source: q.source,
          busy,
          preview,
          answer: (choice: string) => void resolve('', choice),
          highlight: mark,
        }
      : null
  const filtered = list.filter((x) => !filter || x.status === filter)
  const tab = (s: string) => {
    if (s === 'History') param({ tab: 'History' })
    else param({ tab: undefined })
  }
  const showHistory = historyTab && !busy
  const header = (
    <>
      <div className="between work-title">
        <h1>{t('Speak & Resolve')}</h1>
        <div className="row">
          <ZonePill />
          <Popover
            label={t('Filter resolution history')}
            buttonClass="icon-btn box"
            trigger={<SlidersHorizontal size={17} />}
          >
            <button className="menu-row" onClick={() => param({ tab: 'History', status: undefined })}>
              {t('All outcomes')}
            </button>
            {outcomes.map((s) => (
              <button key={s} className="menu-row" onClick={() => param({ tab: 'History', status: s })}>
                <Outcome status={s} />
              </button>
            ))}
          </Popover>
        </div>
      </div>
      <div className="between session-tabs">
        <Segments
          label={t('Workbench')}
          items={['Session', 'History']}
          value={showHistory ? 'History' : 'Session'}
          onChange={tab}
        />
        {(r || input || showHistory) && (
          <button className="btn small tint" onClick={() => reset()}>
            <Plus />
            {t('New')}
          </button>
        )}
      </div>
      {!showHistory && <PipelineStepper stage={r && !busy ? 4 : stage} result={r} />}
    </>
  )
  const map = (
    <MapView
      mode="work"
      source={q.source}
      result={busy ? undefined : r}
      highlight={highlight}
      focus={focus}
      onCandidate={preview}
    >
      {r && !busy && !mobile && <ProofTree item={r} source={q.source} floating highlight={mark} />}
      {clarification && !busy && !mobile && <Clarification {...clarification} floating />}
    </MapView>
  )
  return (
    <Workbench
      className="speak-work"
      header={header}
      selection={showHistory ? 'history' : id || String(stage)}
      detail={!!r && !showHistory}
      peek={
        r ? (
          <button className="between w-full">
            <Outcome status={r.status} />
            {t('View result')}
          </button>
        ) : (
          <div className="between">
            <button className="btn primary" onClick={() => setMode('Voice')}>
              <Mic />
              {t('Speak')}
            </button>
            <button className="text-link" onClick={() => setMode('Type')}>
              {t('Type instead')}
            </button>
          </div>
        )
      }
      map={map}
    >
      <div className="stack">
        <DemoBanner />
        <QueryState query={q} retry={() => void refresh('resolve')} />
        {showHistory ? (
          <HistoryList items={filtered} source={q.source} selected={id || last?.id} />
        ) : (
          <div data-repo="resolve" className="stack session-result">
            <div className="sr-only" aria-live="polite" aria-atomic="true">
              {r && !busy
                ? [t(labels[r.status]), r.clarification?.question || explanations[r.reason_code]].join('. ')
                : t(stages[stage])}
            </div>
            {error && (
              <ErrorState
                error={error}
                retry={() => {
                  setError('')
                  if (input) review(input)
                  else reset('Type')
                }}
              />
            )}
            {busy && (
              <Banner icon={RotateCw}>
                <strong>{stages[stage]}</strong> {t('· Resolving your address...')}
              </Banner>
            )}
            {id && !r && !q.loading ? (
              <Empty
                title={q.data?.some((x) => x.id === id) ? 'OUT_OF_COVERAGE' : 'Resolution unavailable'}
                text={`Coverage is limited to ${zone?.name || 'configured zones'}.`}
              >
                <button className="btn primary" onClick={() => reset()}>
                  {t('New resolve')}
                </button>
              </Empty>
            ) : r ? (
              <>
                {revision && revision !== r.graph_revision && (
                  <Banner icon={GitBranch} kind="warn">
                    {t('Map updated to revision')} {revision}
                    {t('. Re-resolve?')}{' '}
                    <button onClick={() => go('/speak?rerun=' + r.id)}>{t('Re-run')}</button>
                  </Banner>
                )}
                <Panel key={r.id} title={t('Result')} source={q.source} className={'result-card ' + r.status}>
                  <div className="stack !gap-3">
                    <div lang={r.lang} className="result-text">
                      {r.text}
                    </div>
                    <ResultMeta item={r} />
                    {r.status === 'RESOLVED' ? (
                      <Resolved item={r} focus={(p) => locate([...p])} />
                    ) : clarification ? (
                      <Clarification
                        {...clarification}
                        key={r.id}
                        expire={() => void resolve(r.text, undefined, true)}
                      />
                    ) : (
                      <Failure
                        r={r}
                        source={q.source}
                        reset={() => reset('Type')}
                        retry={() => go('/speak?rerun=' + r.id)}
                      />
                    )}
                  </div>
                </Panel>
                <AstViewer item={r} source={q.source} />
                <ProofTree item={r} source={q.source} highlight={mark} />
                <button className="btn outline" onClick={() => go('/speak?rerun=' + r.id)}>
                  <RotateCw />
                  {t('Review & re-run')}
                </button>
              </>
            ) : input ? (
              <TranscriptEditor
                key={rerun || 'input'}
                input={input}
                onEdit={setInput}
                reset={() => reset(mode)}
                source={q.source}
                busy={busy}
                onSubmit={(s) => void resolve(s)}
              />
            ) : (
              !q.loading && <Composer onReview={review} source={q.source} mode={mode} setMode={setMode} />
            )}
          </div>
        )}
      </div>
    </Workbench>
  )
}
