import { t } from '../ui/messages'
import { useState, type DragEvent } from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  FileSpreadsheet,
  Inbox,
  Info,
  LockKeyhole,
  UploadCloud,
} from 'lucide-react'
import { api, refresh, useRepo } from '../data/client'
import { outcomes, type Source, type TriageBatch } from '../data/contracts'
import { modelDefaults } from '../data/fixtures'
import {
  AnimatedNumber,
  Banner,
  DemoBanner,
  Empty,
  ErrorState,
  Outcome,
  Panel,
  Provenance,
  QueryState,
  ReasonChip,
  Spinner,
} from '../ui/base'
import { useApp } from '../ui/context'
import { labels } from '../ui/messages'
import { errorText, loadScript } from '../utils/browser'

type Row = TriageBatch['rows'][number]
const modelFields = [
  ['orders', 'Orders', 10000],
  ['rate', 'Address-failure rate', 100],
  ['cost', 'Cost per failed attempt', 500],
  ['flagged', 'Flagged share of orders', 100],
  ['capture', 'Flag Capture Rate', 100],
  ['review', 'Review cost per address', 100],
] as const
function SensitivityModel() {
  const [model, change] = useState(modelDefaults)
  const spend = ((model.orders * model.flagged) / 100) * model.review
  const gross = ((((model.orders * model.rate) / 100) * model.capture) / 100) * model.cost
  const outputs = [
    ['Gross savings', gross],
    ['Net savings', gross - spend],
    ['Implied multiple', spend ? gross / spend : null],
  ] as const
  return (
    <Panel title={t('Sensitivity model')} source="Demo data" className="sensitivity">
      <Banner kind="warn" icon={Info}>
        {t('Hypothetical model: not measured results.')}
      </Banner>
      <p className="small-text my-3">
        {t(
          'Example values in INR. Flag Capture Rate is the fraction of preventable failures inside the flagged cohort.',
        )}
      </p>
      <div className="model-fields">
        {modelFields.map(([key, label, max]) => {
          const update = (n: string) => change({ ...model, [key]: Math.max(0, Math.min(Number(n), max)) })
          return (
            <div key={key}>
              <div className="between">
                <label htmlFor={'field-' + key}>
                  {label}
                  {['rate', 'flagged', 'capture'].includes(key) ? ' (%)' : ''}
                </label>
                <input
                  id={'field-' + key}
                  type="number"
                  value={model[key]}
                  min={0}
                  max={max}
                  onChange={(e) => update(e.target.value)}
                />
              </div>
              <input
                type="range"
                aria-label={label + ' slider'}
                value={model[key]}
                min={0}
                max={max}
                onChange={(e) => update(e.target.value)}
              />
            </div>
          )
        })}
      </div>
      <dl className="model-outputs">
        {outputs.map(([name, value], i) => (
          <div key={name}>
            <dt>
              {name} {t('· illustrative')}
            </dt>
            <dd>
              {value == null ? (
                '\u2014'
              ) : (
                <>
                  {i < 2 ? 'INR ' : ''}
                  <AnimatedNumber value={value} decimals={i === 2 ? 2 : 0} />
                  {i === 2 ? 'x' : ''}
                </>
              )}
            </dd>
          </div>
        ))}
      </dl>
      <p className="small-text">
        {t(
          'What real proof looks like: a prospective trial measuring first-attempt delivery rate, address-related failures, rider call counts, and total intervention cost.',
        )}
      </p>
    </Panel>
  )
}
function Results({
  rows,
  source,
  selected,
  toggle,
}: {
  rows: Row[]
  source: Source
  selected?: string[]
  toggle?: (id: string) => void
}) {
  const { mobile } = useApp(),
    [top, move] = useState(0),
    height = mobile ? 175 : 76,
    first = Math.max(0, Math.floor(top / height) - 3),
    windowed = rows.slice(first, first + 18)
  return (
    <div
      className="triage-table"
      role="table"
      aria-label={`Address results · ${source}`}
      aria-rowcount={rows.length + 1}
    >
      {!mobile && (
        <div className="triage-row table-head" role="row">
          {[
            'Row #',
            'Masked address',
            'Outcome',
            'Reason code',
            'Suggested human action',
            ...(toggle ? ['Send to private review'] : []),
          ].map((k) => (
            <div role="columnheader" key={k}>
              {k}
            </div>
          ))}
        </div>
      )}
      <div className="table-scroll" role="rowgroup" onScroll={(e) => move(e.currentTarget.scrollTop)}>
        <div style={{ height: first * height }} />
        {windowed.map((r, i) => (
          <div role="row" className="triage-row" key={r.id} aria-rowindex={first + i + 2} style={{ height }}>
            <div role="cell">#{first + i + 1}</div>
            <div role="cell">{r.masked}</div>
            <div role="cell">
              <Outcome status={r.status} />
            </div>
            <div role="cell">
              <ReasonChip reason={r.reason_code} />
            </div>
            <div role="cell">{r.action}</div>
            {toggle && (
              <label role="cell" className="check">
                <input
                  type="checkbox"
                  checked={selected?.includes(r.id) || false}
                  onChange={() => toggle(r.id)}
                  aria-label={'Send row ' + (first + i + 1) + ' to private review'}
                />
                {mobile ? 'Private review' : ''}
              </label>
            )}
          </div>
        ))}
        <div style={{ height: Math.max(0, (rows.length - first - windowed.length) * height) }} />
      </div>
    </div>
  )
}
function BatchResults({ batch, source }: { batch: TriageBatch; source: Source }) {
  const [selected, choose] = useState<string[]>([]),
    [busy, set] = useState(false),
    [error, fail] = useState('')
  const { notify } = useApp()
  const reasons = new Map<string, number>()
  for (const r of batch.rows) reasons.set(r.reason_code, (reasons.get(r.reason_code) || 0) + 1)
  async function submit() {
    set(true)
    fail('')
    try {
      await api.privateReview(batch.rows.filter((r) => selected.includes(r.id)))
      choose([])
      notify('Sent to private review')
    } catch (e) {
      fail(errorText(e))
    } finally {
      set(false)
    }
  }
  return (
    <Panel title={t('Batch results')} source={source} className="stack">
      <div className="batch-stats">
        <div>
          {t('Rows processed')}
          <b>{batch.rows.length}</b>
        </div>
        {outcomes.map((s) => (
          <div key={s}>
            {labels[s]}
            <b>{batch.rows.filter((r) => r.status === s).length}</b>
          </div>
        ))}
        <div>
          {t('Estimated reviewer load')}
          <b>{batch.reviewer_hours.toFixed(2)} h</b>
        </div>
      </div>
      <details>
        <summary>{t('Reason-code distribution')}</summary>
        {[...reasons].map(([reason, count]) => (
          <div className="reason-distribution" key={reason}>
            <code>{reason}</code>
            <progress max={batch.rows.length} value={count} />
            <b>{count}</b>
          </div>
        ))}
      </details>
      <Results
        rows={batch.rows}
        source={source}
        selected={selected}
        toggle={
          source === 'Live'
            ? undefined
            : (id) => choose((v) => (v.includes(id) ? v.filter((k) => k !== id) : [...v, id]))
        }
      />
      {source === 'Live' ? (
        <small>Saved to this private session. Estimate: 2 minutes per row needing review.</small>
      ) : (
        <div className="wrap-row">
          <button
            className="text-link text-sm"
            onClick={() => choose(selected.length ? [] : batch.rows.map((r) => r.id))}
          >
            {selected.length ? 'Clear selection' : 'Select all'}
          </button>
          <button disabled={busy || !selected.length} className="btn primary ml-auto" onClick={submit}>
            {busy ? <Spinner /> : <Inbox />}
            {t('Send to private review (')}
            {selected.length})
          </button>
        </div>
      )}
      {error && <ErrorState error={error} retry={submit} />}
    </Panel>
  )
}
export default function Triage() {
  const q = useRepo('triage'),
    [drag, dragging] = useState(false),
    [csv, store] = useState<string[][]>(),
    [column, select] = useState(0),
    [error, fail] = useState(''),
    [busy, set] = useState(false)
  const [batch, show] = useState<TriageBatch>(),
    [filename, name] = useState('')
  function reset() {
    store(undefined)
    fail('')
    show(undefined)
    select(0)
  }
  async function upload(file?: File) {
    if (!file || !q.data) return
    reset()
    set(true)
    try {
      if (!/\.csv$/i.test(file.name) || file.size > 5 * 1024 * 1024)
        throw Error('Choose a CSV file up to 5 MB.')
      await loadScript('/vendor/papaparse.min.js')
      const parser = (window as unknown as { Papa: typeof import('papaparse') }).Papa
      const parsed = parser.parse<string[]>(await file.text(), {
        skipEmptyLines: 'greedy',
        preview: q.data.limit + 2,
        delimiter: ',',
      })
      if (parsed.errors.length || parsed.data.length < 2 || parsed.data[0].some((h) => !h.trim()))
        throw Error('Include a header row and at least one address. Check quotes and delimiters.')
      if (parsed.data.length > q.data.limit + 1) throw Error('Too many rows. Split the CSV before uploading.')
      select(
        Math.max(
          0,
          parsed.data[0].findIndex((h) => /address/i.test(h)),
        ),
      )
      store(parsed.data)
      name(file.name)
    } catch (e) {
      fail(errorText(e))
    } finally {
      set(false)
    }
  }
  async function process() {
    if (!csv) return
    set(true)
    fail('')
    try {
      show(await api.triage(csv.slice(1).map((r) => r[column] || '')))
      store(undefined)
    } catch (e) {
      fail(errorText(e))
    } finally {
      set(false)
    }
  }
  function drop(e: DragEvent) {
    e.preventDefault()
    dragging(false)
    void upload(e.dataTransfer.files[0])
  }
  return (
    <>
      <div className="between">
        <h2>{t('Address Triage')}</h2>
        <Provenance source={q.source} />
      </div>
      <p>
        {t(
          'Triage helps your team decide which addresses need a human look before dispatch. It never blocks orders or judges customers.',
        )}
      </p>
      <DemoBanner />
      <QueryState query={q} retry={() => void refresh('triage')} />
      {q.data && (
        <>
          {batch ? (
            <>
              <button className="text-link self-start" onClick={reset}>
                <ArrowLeft size={16} />
                {t('New batch')}
              </button>
              <BatchResults batch={batch} source={q.source} />
            </>
          ) : (
            <Panel title={t('Private workspace')} source={q.source} icon={LockKeyhole}>
              {csv ? (
                <div className="stack">
                  <div className="row">
                    <FileSpreadsheet />
                    <b>{filename}</b> · {csv.length - 1} {t('rows')}
                  </div>
                  <label className="field">
                    {t('Address column')}
                    <select value={column} onChange={(e) => select(Number(e.target.value))}>
                      {csv[0].map((f, i) => (
                        <option value={i} key={i}>
                          {f}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="row">
                    <button className="btn outline" onClick={reset}>
                      {t('Cancel')}
                    </button>
                    <button className="btn primary" disabled={busy} onClick={process}>
                      {busy ? <Spinner /> : <ArrowUpRight />}
                      {t('Run triage')}
                    </button>
                  </div>
                </div>
              ) : (
                <label
                  className={'dropzone ' + (drag ? 'drag' : '')}
                  onDrop={drop}
                  onDragOver={(e) => {
                    e.preventDefault()
                    dragging(true)
                  }}
                  onDragLeave={() => dragging(false)}
                >
                  <input
                    type="file"
                    className="sr-only"
                    aria-label={t('Upload CSV')}
                    accept=".csv"
                    disabled={busy}
                    onChange={(e) => {
                      void upload(e.target.files?.[0])
                      e.target.value = ''
                    }}
                  />
                  {busy ? <Spinner /> : <UploadCloud size={34} />}
                  <strong>{t('Drop a CSV to preview address triage')}</strong>
                  <span className="btn tint small">{t('Choose CSV')}</span>
                  <small>
                    {t('Up to')} {q.data.limit} {t('rows · 5 MB')}
                  </small>
                </label>
              )}
              <p className="small-text mt-3">
                {t("Data stays in the merchant's private workspace.")}{' '}
                {q.source === 'Demo data' && 'Demo runs locally in this tab.'}
              </p>
              {error && <ErrorState error={error} retry={csv ? process : reset} />}
            </Panel>
          )}
          <Panel title={t('Private review')} source={q.source} icon={Inbox}>
            {q.data.private_rows.length ? (
              <Results rows={q.data.private_rows} source={q.source} />
            ) : (
              <Empty title={t('No rows in private review')} icon={Check} />
            )}
            <details className="mt-3">
              <summary>{t('Unverified candidates · Historical delivered rows')}</summary>
              <Results rows={q.data.historical} source={q.source} />
            </details>
          </Panel>
        </>
      )}
      <SensitivityModel />
    </>
  )
}
