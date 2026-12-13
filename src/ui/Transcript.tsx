import { t } from './messages'
import { useState, type ReactNode } from 'react'
import {
  Check,
  ChevronRight,
  Clipboard,
  FileText,
  ListTree,
  Mic,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react'
import type { Ast, Lang, Result, Source } from '../data/contracts'
import { samples } from '../data/fixtures'
import { useRepo } from '../data/client'
import { useShortcut } from './context'
import { languageNames } from './messages'
import { langOf } from '../utils/browser'
import { Banner, Copy, Panel, ReceiptBadge, Segments, Spinner, Tip } from './base'
import Voice from './Voice'

export type InputText = {
  text: string
  lang: Lang
  source: Source
  confidence?: number
  review_token?: string
}
export const stages = ['Input', 'Review', 'Parse', 'Solve', 'Result']
export function PipelineStepper({ stage, result }: { stage: number; result?: Result }) {
  return (
    <ol
      aria-label={t('Resolution stages')}
      className={'pipeline ' + (stage === 2 || stage === 3 ? 'scanning' : '')}
    >
      {stages.map((s, i) => {
        const failure = i === 4 && result && result.status !== 'RESOLVED'
        return (
          <li
            key={s}
            aria-current={i === stage ? 'step' : undefined}
            className={(i < stage ? 'done ' : i === stage ? 'active ' : '') + (failure ? 'problem' : '')}
          >
            <Tip
              text={
                failure
                  ? result.reason_code
                  : i === 2 && result
                    ? `Parse: ${result.parser.name} ${result.parser.checkpoint?.slice(0, 6) || ''} ${result.parser.latency_ms ?? '-'} ms`
                    : s + ': ' + (i < stage ? 'Complete' : stage === i ? 'Current' : 'Upcoming')
              }
            >
              <i>{i < stage ? <Check /> : failure ? <X /> : i + 1}</i>
              {s}
            </Tip>
          </li>
        )
      })}
    </ol>
  )
}
export function Composer({
  onReview,
  mode,
  setMode,
  source,
}: {
  onReview: (d: InputText) => void
  mode: string
  setMode: (m: string) => void
  source: Source
}) {
  const [value, set] = useState(''),
    [pasteError, error] = useState(false)
  const anchors = useRepo('observations')
  const site = anchors.source === 'Live' ? anchors.data?.find((a) => a.name.length < 24)?.name : undefined
  const examples: typeof samples =
    source === 'Demo data'
      ? samples
      : site
        ? [
            { lang: 'en', text: `Near ${site}` },
            { lang: 'hi', text: `${site} \u0915\u0947 \u092a\u093e\u0938` },
            { lang: 'or', text: `${site} \u0b2a\u0b3e\u0b16\u0b30\u0b47` },
          ]
        : []
  function review(
    text: string,
    lang = langOf(text),
    origin = source,
    confidence?: number,
    review_token?: string,
  ) {
    onReview({ text, lang, source: origin, confidence, review_token })
  }
  const type = () => setMode('Type')
  return (
    <Panel className="composer">
      <Segments
        items={['Voice', 'Type']}
        icons={[Mic, FileText]}
        label={t('Input mode')}
        value={mode}
        onChange={setMode}
      />
      <h3>{t('Say or type an address to begin')}</h3>
      {mode === 'Voice' ? (
        <Voice onText={review} type={type} />
      ) : (
        <div className="stack !gap-3">
          <textarea
            rows={5}
            value={value}
            lang={langOf(value)}
            aria-label={t('Address')}
            onChange={(e) => set(e.target.value)}
            placeholder={
              source === 'Live'
                ? examples[0]?.text || 'Describe a public landmark'
                : t('e.g., behind Hanuman Mandir, 2nd lane left, yellow gate')
            }
          />
          <div className="between small-text">
            <button
              className="text-link"
              onClick={async () => {
                try {
                  set(await navigator.clipboard.readText())
                  error(false)
                } catch {
                  error(true)
                }
              }}
            >
              <Clipboard size={15} />
              {t('Paste forwarded message')}
            </button>
            <span>
              {value.length} {t('characters')}
            </span>
          </div>
          {pasteError && (
            <small role="status">{t('Clipboard unavailable. Paste directly into the text field.')}</small>
          )}
          <small>{t('Typed input sends no audio.')}</small>
          <button className="btn primary" onClick={() => review(value)}>
            {t('Review transcript')} <ChevronRight />
          </button>
        </div>
      )}
      <div className="try-samples" hidden={!examples.length}>
        <div className="between">
          <span className="small-text">{t('Try an example')}</span>
          <span className="micro">{source === 'Live' ? 'Public landmark' : t('Demo data')}</span>
        </div>
        <div className="row">
          {examples.map((x) => (
            <button
              className="btn small tint pill"
              key={x.lang}
              onClick={() => {
                type()
                set(x.text)
              }}
            >
              {languageNames[x.lang]}
            </button>
          ))}
        </div>
      </div>
    </Panel>
  )
}
// Replacements are enumerated afresh for each reviewed request. Only this string is posted.
export function redact(text: string, detected: string[] = []) {
  const counts = { PHONE: 0, NAME: 0 }
  const protectedText = text.replace(
    /(?:\+?\d[\s().-]*){8,14}\d|\b(?:Mr\.?|Mrs\.?|Ms\.?|Shri|Dr\.?|name is|name:|contact:)\s+[A-Za-z]+(?:\s+[A-Z][a-z]+)?|\b(?:Rahul|Amit|Priya|Rohan|Arjun|Ananya|Ravi|Sita|Neha|Vikram)\b(?:\s+(?:Singh|Kumar|Mehta|Das|Sharma|Rao|Patel))?/gi,
    (m) => {
      detected.push(m)
      const key = /\d/.test(m) ? 'PHONE' : 'NAME'
      return `[${key}_${++counts[key]}]`
    },
  )
  return protectedText
}
export function TranscriptEditor({
  input,
  onEdit,
  onSubmit,
  reset,
  busy,
  source,
}: {
  input: InputText
  onEdit: (v: InputText) => void
  onSubmit: (value: string) => void
  reset: () => void
  busy: boolean
  source: Source
}) {
  const [confirmed, confirm] = useState(false),
    [preview, toggle] = useState(false),
    [fromSpeech] = useState(!!input.review_token)
  const sensitive: string[] = []
  const masked = redact(input.text, sensitive)
  function submit() {
    if (confirmed && !busy) onSubmit(masked)
  }
  useShortcut('enter', submit, true)
  return (
    <Panel title={t('Transcript Review')} source={input.source} className="review">
      <div className="stack !gap-3">
        <textarea
          lang={input.lang}
          aria-describedby="edit-hint"
          aria-label={t('Editable transcript')}
          rows={4}
          disabled={busy}
          value={input.text}
          onChange={(e) => {
            onEdit({
              ...input,
              text: e.target.value,
              lang: langOf(e.target.value),
              review_token: undefined,
              confidence: undefined,
            })
            confirm(false)
          }}
        />
        <div className="between">
          <label className="small-text">
            {t('Language')}{' '}
            <select
              aria-label={t('Transcript language')}
              disabled={busy}
              value={input.lang}
              onChange={(e) => {
                onEdit({
                  ...input,
                  lang: e.target.value as Lang,
                  review_token: undefined,
                  confidence: undefined,
                })
                confirm(false)
              }}
            >
              {Object.entries(languageNames).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <small>
            {input.confidence == null
              ? 'Script detected'
              : `${Math.round(input.confidence * 100)}% confidence`}
          </small>
        </div>
        <button className="between text-sm" aria-expanded={preview} onClick={() => toggle(!preview)}>
          <span className="row">
            <ShieldCheck size={17} />
            {t('Egress preview')}
          </span>
          <span className={'switch ' + (preview ? 'on' : '')} />
        </button>
        {(preview || masked !== input.text) && (
          <div className="masked" lang={input.lang}>
            {masked
              .split(/(\[(?:PHONE|NAME)_\d+\])/g)
              .map((part, i) =>
                i % 2 ? <mark key={i}>{preview ? part : sensitive[(i - 1) / 2] || part}</mark> : part,
              )}
          </div>
        )}
        <small id="edit-hint">
          {t("Automatic detection can miss names. Edit anything you'd rather not send.")}
          {fromSpeech && !input.review_token && ' Your correction will be reviewed and sent as typed input.'}
        </small>
        <label className="check">
          <input
            disabled={busy}
            type="checkbox"
            checked={confirmed}
            onChange={(e) => confirm(e.target.checked)}
          />
          {t('Looks right')}
        </label>
        {source !== input.source && (
          <Banner kind="warn">
            {t('Resolution source:')} {source}
          </Banner>
        )}
        <button
          className="btn primary"
          disabled={!confirmed || busy || source === 'Unavailable'}
          onClick={submit}
        >
          {busy ? <Spinner /> : <Sparkles />}
          {t('Confirm & Resolve')} <span className="hint">{t('Ctrl + Enter')}</span>
        </button>
        <button className="text-link text-sm" disabled={busy} onClick={reset}>
          <RotateCcw size={15} />
          {t('Re-record or retype')}
        </button>
      </div>
    </Panel>
  )
}
function HighlightedSpans({ ast, text }: { ast: Ast; text: string }) {
  let offset = 0
  const codepoints = [...text]
  const parts: ReactNode[] = []
  ast.spans.forEach((s, i) => {
    parts.push(codepoints.slice(offset, s.start).join(''))
    parts.push(
      <Tip key={i} text={`${s.type}: ${s.start} to ${s.end}`}>
        <span className={'span-text ' + s.type}>
          {s.type === 'negations' ? '[' : ''}
          {s.text}
          {s.type === 'negations' ? ']' : ''}
          {s.distance && <small>{s.distance}</small>}
        </span>
      </Tip>,
    )
    offset = s.end
  })
  return (
    <div className="spans">
      {parts}
      {codepoints.slice(offset).join('')}
    </div>
  )
}
export function AstViewer({ item, source }: { item: Result; source: Source }) {
  const [tab, set] = useState('Spans'),
    { parser, ast } = item
  if (!ast) return null
  const json = JSON.stringify(ast, null, 2)
  return (
    <Panel title={t('PataScript AST')} source={source} className="ast">
      <div className="stack !gap-3">
        <div className="wrap-row">
          <Tip text={`Run: ${parser.run_id || 'unavailable'} · ${parser.version}`}>
            <span className="chip info">
              {parser.name}
              {source === 'Demo data'
                ? ' (demo)'
                : parser.checkpoint
                  ? ' · ckpt ' + parser.checkpoint.slice(0, 6)
                  : ' · ' + parser.version}
            </span>
          </Tip>
          {parser.repaired && (
            <>
              <span className="chip">{t('Repaired via Prune')}</span>
              <ReceiptBadge state={parser.repaired.state} />
            </>
          )}
        </div>
        <Segments
          className="light"
          items={['Spans', 'Tree', 'JSON']}
          value={tab}
          onChange={set}
          label={t('AST view')}
        />
        {tab === 'Spans' ? (
          <div lang={item.lang}>
            <HighlightedSpans ast={ast} text={item.text} />
          </div>
        ) : tab === 'Tree' ? (
          <details open>
            <summary>
              <ListTree size={17} className="inline" /> {t('patascript_v3')}
            </summary>
            <div className="ast-tree" lang={item.lang}>
              {ast.waypoints.map((w, i) => (
                <div key={i} className="row">
                  <span className="chip info">{i + 1}</span>
                  {w}
                </div>
              ))}
              {ast.spans.map((s, i) => (
                <details key={i}>
                  <summary>{s.type}</summary>
                  {s.text} · {s.start}:{s.end}
                </details>
              ))}
            </div>
          </details>
        ) : (
          <>
            <div className="between">
              <span className="chip good">{t('no coordinates · no graph IDs')}</span>
              <Copy label={t('Copy AST')} value={json} />
            </div>
            <pre>{json}</pre>
          </>
        )}
      </div>
    </Panel>
  )
}
