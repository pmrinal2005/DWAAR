import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsLeftRight,
  CircleHelp,
  ClipboardCheck,
  Crown,
  Film,
  Fingerprint,
  Info,
  Lock,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react'
import { refresh, send, useRepo } from '../data/client'
import { astSchema, type Ast, type Source, type Trust as Report } from '../data/contracts'
import MapView from '../map/MapView'
import {
  Banner,
  Copy,
  DemoBanner,
  Empty,
  ErrorState,
  IconButton,
  JointMetric,
  Outcome,
  Panel,
  Provenance,
  QueryState,
  ReceiptBadge,
  Ring,
  Segments,
  Spinner,
  StatusChip,
  Tip,
} from '../ui/base'
import { useApp } from '../ui/context'
import { receiptInfo, t } from '../ui/messages'
import { errorText, formatDate, langOf, reduced } from '../utils/browser'

type Props = { report: Report; source: Source }
type Evaluation = Report['evaluations'][number]
type Model = Evaluation['models'][number]
const metrics = [
  ['accuracy', 'Semantic AST accuracy', true],
  ['wrong', 'Wrong-confident-resolve rate', false],
  ['abstention', 'Abstention rate', false],
  ['speech', 'Speech-to-card rate', true],
] as const
function ModelGate({ report, source }: Props) {
  const [lang, change] = useState(report.evaluations[0]?.language),
    [cohort, filter] = useState(report.evaluations[0]?.cohort),
    [active, set] = useState(report.promotion === 'Promoted' ? 'Adaption' : 'Deterministic')
  const [busy, start] = useState(false),
    [error, fail] = useState(''),
    [response, show] = useState<Ast>()
  const data = report.evaluations.find((e) => e.language === lang && e.cohort === cohort)
  const cohorts = [...new Set(report.evaluations.map((e) => e.cohort))],
    languages = [...new Set(report.evaluations.map((e) => e.language))]
  useEffect(() => {
    request.current++
    show(undefined)
    fail('')
    start(false)
  }, [data, source])
  const request = useRef(0)
  async function parse(model: string, d: Evaluation) {
    set(model)
    fail('')
    show(undefined)
    if (source !== 'Live') return
    const current = ++request.current
    start(true)
    try {
      const ast = await send(
        'trust',
        'trust/parse',
        { run_id: report.run_id, example_id: d.example_id, model },
        astSchema,
        () => null,
        source,
      )
      if (request.current === current) show(ast)
    } catch (e) {
      fail(errorText(e))
    } finally {
      if (request.current === current) start(false)
    }
  }
  const astFor = (m: Model) => (active === m.model && response ? response : m.ast)
  return (
    <Panel
      title={t('Model Gate')}
      icon={ShieldCheck}
      source={source}
      className="model-gate"
      tools={<StatusChip value={report.promotion} />}
    >
      <div className="gate-toolbar">
        <Segments
          label={t('Evidence source')}
          items={cohorts}
          value={cohort}
          onChange={(s) => filter(s)}
          className="light"
        />
        <Segments
          label={t('Evaluation language')}
          items={languages}
          value={lang}
          onChange={(l) => change(l)}
        />
      </div>
      {!data ? (
        <Empty title={t('No evaluation published yet')} />
      ) : (
        <>
          <div className="locked-line">
            <span className="chip">
              <Lock />
              {t('Locked transcript')}
            </span>
            <span lang={langOf(data.transcript)}>{data.transcript}</span>
            {busy && <Spinner />}
          </div>
          <Segments
            label={t('Parser')}
            items={data.models.map((m) => m.model)}
            value={active}
            onChange={(v) => void parse(v, data)}
            className="parser-tabs blue"
          />
          {error && <ErrorState error={error} retry={() => void parse(active, data)} />}
          <div className="comparison-grid" key={lang + cohort}>
            {data.models.map((m) => (
              <section key={m.model} className={'model-col ' + (active === m.model ? 'chosen' : '')}>
                <div className="between">
                  <h3>{m.model}</h3>
                  <Provenance source={m.accuracy === null ? 'Unavailable' : source} />
                </div>
                <div className="model-ast">
                  <code>{t('patascript_v3')}</code>
                  <div className="ast-steps" lang={langOf(data.transcript)}>
                    {astFor(m)?.waypoints.map((v, i) => (
                      <span
                        key={i}
                        className={data.models.every((n) => astFor(n)?.waypoints[i] === v) ? '' : 'diff-span'}
                      >
                        {i + 1}. {v}
                      </span>
                    ))}
                  </div>
                  {!astFor(m) && <small>Not measured</small>}
                  {astFor(m) && (
                    <details>
                      <summary>{t('View AST')}</summary>
                      <pre>{JSON.stringify(astFor(m), null, 2)}</pre>
                    </details>
                  )}
                </div>
                {metrics.map(([key, name, higher]) => {
                  const scores = data.models.map((x) => x[key]).filter((s) => s !== null),
                    score = m[key],
                    best =
                      scores.length === 3 && score === (higher ? Math.max(...scores) : Math.min(...scores)),
                    safety = key === 'wrong'
                  if (score === null)
                    return (
                      <div className="metric-line between" key={key}>
                        {name}
                        <small>Not measured</small>
                      </div>
                    )
                  return (
                    <div className={'metric-line ' + (safety ? 'safety' : '')} key={key}>
                      <div className="between">
                        <span>
                          {name}{' '}
                          {safety && (
                            <Tip text="An incorrect result returned with unwarranted certainty. Lower is better.">
                              <CircleHelp size={13} />
                            </Tip>
                          )}
                        </span>
                        <strong>
                          {best ? (
                            <Crown aria-label={t('Best')} size={14} className="green" />
                          ) : safety ? (
                            <AlertTriangle aria-label={t('Worse on safety')} size={14} />
                          ) : null}
                          {Number(score.toFixed(2))}%
                        </strong>
                      </div>
                      <div className="meter">
                        <i style={{ width: Math.min(100, score) + '%' }} />
                      </div>
                    </div>
                  )
                })}
                {m.area !== null && m.containment !== null && m.resolution !== null ? (
                  <JointMetric area={m.area} containment={m.containment} resolution={m.resolution} />
                ) : (
                  <small>Containment and area not measured</small>
                )}
              </section>
            ))}
          </div>
        </>
      )}
      <div className="run-meta">
        <span>
          <small>{t('Run ID')}</small>
          <code>{report.run_id}</code>
        </span>
        <span>
          <small>{t('Dataset revision')}</small>
          {report.dataset}
        </span>
        <span>
          <small>{t('Checkpoint hash')}</small>
          <code>
            {report.checkpoint.slice(0, 12)} <Copy value={report.checkpoint} />
          </code>
        </span>
        <span>
          <small>{t('Served model version')}</small>
          {report.version}
        </span>
        <span className="chip">
          <Lock />
          {report.locked ? 'Locked split' : 'Unlocked'}
        </span>
      </div>
    </Panel>
  )
}
function CompareSlider({ item }: { item: Report['replays'][number] }) {
  const [split, set] = useState(49),
    [show, load] = useState(false),
    root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const observer = new IntersectionObserver((entries) => load(entries[0].isIntersecting), {
      rootMargin: '125px',
    })
    observer.observe(root.current!)
    return () => observer.disconnect()
  }, [])
  return (
    <div ref={root} className="compare-slider">
      {show && (
        <>
          <MapView mode="compare" result={item.result} baseline={item.baseline} />
          <div className="compare-before" style={{ clipPath: `inset(0 ${100 - split}% 17px 0)` }}>
            <MapView mode="compare" result={item.result} baseline={item.baseline} showBaseline />
          </div>
        </>
      )}
      <div className="compare-label">
        <span>{t('Baseline')}</span>
        <span>PataMesh</span>
      </div>
      <div className="compare-divider" style={{ left: split + '%' }}>
        <span>
          <ChevronsLeftRight size={20} />
        </span>
      </div>
      <input
        type="range"
        min={5}
        max={95}
        value={split}
        onChange={(e) => set(Number(e.target.value))}
        aria-label={t('Compare baseline with PataMesh')}
        aria-valuetext={split + ' percent baseline, ' + (100 - split) + ' percent PataMesh'}
      />
    </div>
  )
}
function ReplayGallery({ report, source }: Props) {
  const rail = useRef<HTMLDivElement>(null)
  const slide = (d: number) =>
    rail.current?.scrollBy({
      left: d * ((rail.current.children[0] as HTMLElement)?.offsetWidth + 16),
      behavior: reduced() ? 'instant' : 'smooth',
    })
  return (
    <Panel
      title={t('Wrong-but-Confident Replay Gallery')}
      icon={Film}
      source={source}
      tools={
        <div className="row">
          <IconButton label={t('Previous replay')} icon={ChevronLeft} onClick={() => slide(-1)} />
          <IconButton label={t('Next replay')} icon={ChevronRight} onClick={() => slide(1)} />
        </div>
      }
    >
      <div className="replays" ref={rail}>
        {report.replays.map((item) => (
          <article className="replay-example watermark" key={item.result.id}>
            <div className="between">
              <span className="chip">{item.origin}</span>
              <Provenance source="Recorded Replay" />
            </div>
            <h3 lang={item.result.lang}>{item.result.text}</h3>
            <CompareSlider item={item} />
            <Outcome status={item.result.status} />
            <p>{item.why}</p>
          </article>
        ))}
      </div>
      {!report.replays.length && <Empty title={t('No published replays')} />}
    </Panel>
  )
}
function Receipts({ report, source }: Props) {
  const [i, choose] = useState(0),
    r = report.receipts[i]
  return (
    <div className="trust-pair">
      <Panel title={t('Prune Receipt')} source={source} icon={Fingerprint}>
        {!!report.receipts.length && (
          <div className="wrap-row receipt-tabs">
            {report.receipts.map((entry, j) => (
              <button key={j} aria-pressed={j === i} onClick={() => choose(j)}>
                <ReceiptBadge state={entry.state} />
              </button>
            ))}
          </div>
        )}
        {r ? (
          <div className="stack text-sm">
            <code>{r.route}</code>
            {r.state === 'verified' ? (
              <dl className="signed-fields">
                {Object.entries(r.fields).map(([k, v]) => (
                  <div className="between" key={k}>
                    <dt>{k}</dt>
                    <dd>
                      <code>{v}</code>
                    </dd>
                  </div>
                ))}
              </dl>
            ) : (
              <small>{t('No authenticated fields.')}</small>
            )}
            <div className="row">
              <small>{t('Signature')}</small>
              <code>{r.signature?.slice(0, 16) || '\u2014'}</code>
              {r.signature && <Copy value={r.signature} />}
            </div>
            <Banner>{receiptInfo}</Banner>
            <details>
              <summary>{t('How we verify')}</summary>
              <small>
                {t(
                  'The backend verifier checks the signature over the listed gateway metadata. Missing signatures are unsigned. Unverifiable signatures are never marked verified.',
                )}
              </small>
            </details>
          </div>
        ) : (
          <Empty title={t('No published receipts')} />
        )}
        <p className="small-text mt-3">{t('Private receipts are not shown.')}</p>
      </Panel>
      <div className="stack">
        <Panel title={t('Close-pair proof')} source={source}>
          <div className="close-pair">
            {report.pair.map((x) => (
              <div key={x.phrase}>
                <b lang={langOf(x.phrase)}>{x.phrase}</b>
                <code>{x.parse}</code>
              </div>
            ))}
          </div>
          {report.pair.length === 2 && report.pair[0].parse !== report.pair[1].parse && (
            <span className="chip good mt-4">
              <Check />
              {t('No cross-contamination')}
            </span>
          )}
          <p className="small-text mt-2">{t('Semantic caching is off for these calls.')}</p>
        </Panel>
        <Panel title={t('Shield')} icon={ShieldAlert} source={source}>
          <strong>
            {t('Policy rejections:')} {report.rejections ?? '\u2014'}
          </strong>
          <p className="small-text mt-2">{t('Rejections are terminal.')}</p>
        </Panel>
      </div>
    </div>
  )
}
function Gates({ report, source }: Props) {
  const gates = report.gates.map((g) => ({
    ...g,
    state: g.checks.some((c) => c.state === 'Fail')
      ? 'Fail'
      : g.checks.length && g.checks.every((c) => c.state === 'Pass' && !!c.evidence)
        ? 'Pass'
        : 'Untested',
  }))
  const passing = gates.filter((g) => g.state === 'Pass').length
  return (
    <Panel
      title={t('Four-Gate readiness')}
      icon={ClipboardCheck}
      source={source}
      tools={
        <div className="row small-text">
          <Ring progress={passing / 4} size={41}>
            {passing}/4
          </Ring>
          {passing} {t('of 4 gates passing')}
        </div>
      }
    >
      <div className="trust-grid">
        {gates.map((g) => (
          <details key={g.name}>
            <summary>
              {g.name}
              <span className="block mt-3">
                <StatusChip value={g.state} />
              </span>
            </summary>
            {g.checks.map((c) => (
              <div className="gate-check" key={c.name}>
                <StatusChip value={c.evidence ? c.state : 'Untested'} />
                <div>
                  {c.name}
                  <small className="block">{c.evidence}</small>
                </div>
              </div>
            ))}
          </details>
        ))}
      </div>
    </Panel>
  )
}
function Sponsors() {
  const { open } = useApp(),
    q = useRepo('sponsors')
  return (
    <div className="sponsor-proof stack">
      <div className="between">
        <h2>{t('Sponsor Proof')}</h2>
        <button className="text-link text-sm" onClick={() => open('status')}>
          {t('System Status')} <ArrowRight size={16} />
        </button>
      </div>
      <QueryState query={q} retry={() => void refresh('sponsors')} />
      <div className="trust-grid">
        {q.data
          ?.filter((s) => /Adaption|Prune|Teamski/.test(s.name))
          .map((s) => (
            <Panel
              key={s.name}
              title={s.name}
              source={s.state === 'Recorded Replay' ? 'Recorded Replay' : q.source}
            >
              <StatusChip value={s.state} />
              <p className="small-text mt-2">{s.role}</p>
            </Panel>
          ))}
      </div>
    </div>
  )
}
export default function TrustPage() {
  const q = useRepo('trust'),
    report = q.data,
    source = q.source
  return (
    <div className="page trust-page">
      <div className="page-head">
        <div>
          <h1>{t('Proof & Trust')}</h1>
          <p>{t('Every number here comes from a locked evaluation. Demo values are labeled.')}</p>
          <DemoBanner />
        </div>
        <div className="row">
          <small>{report && formatDate(report.date)}</small>
          <Provenance source={source} updated={q.updated} />
        </div>
      </div>
      <QueryState query={q} retry={() => void refresh('trust')} />
      {report ? (
        <>
          <ModelGate report={report} source={source} />
          <ReplayGallery report={report} source={source} />
          <Receipts report={report} source={source} />
          <Gates report={report} source={source} />
          <Sponsors />
          <Panel title={t('Transparent limitations')} icon={Info} source={source}>
            <ul className="list-disc pl-5 small-text">
              {report.limitations.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </Panel>
        </>
      ) : (
        !q.loading &&
        !q.error && (
          <Empty title={t('No evaluation published yet')}>
            <button className="btn outline" onClick={() => void refresh('trust')}>
              {t('Check again')}
            </button>
          </Empty>
        )
      )}
    </div>
  )
}
