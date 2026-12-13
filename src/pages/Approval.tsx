import { t } from '../ui/messages'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  CheckCircle2,
  CircleAlert,
  FileCheck2,
  Fingerprint,
  Globe,
  Info,
  KeyRound,
  Lock,
  RotateCcw,
  ShieldCheck,
  UserRoundX,
  XCircle,
} from 'lucide-react'
import { api, useDetail, useRepo } from '../data/client'
import type { Identity, Position, Proposal, Source } from '../data/contracts'
import MapView from '../map/MapView'
import {
  Avatar,
  Banner,
  Copy,
  DemoBanner,
  Empty,
  ErrorState,
  Link,
  ModalView,
  Panel,
  Provenance,
  Ring,
  Skeleton,
  Spinner,
  StatusChip,
} from '../ui/base'
import { go, useApp } from '../ui/context'
import { errorText, formatDate, langOf } from '../utils/browser'
import { DuplicateList } from './Hub'

export function blockedReason(p: Proposal, user: Identity, live = false) {
  if (p.state === 'consumed') return { text: 'This approval was already used.', icon: Lock }
  if (p.state === 'rejected') return { text: 'This proposal was rejected.', icon: XCircle }
  if (p.state === 'stale' || p.current_version !== p.base_version)
    return { text: 'Stale proposal: the map changed since this was drafted', icon: CircleAlert, stale: true }
  if (p.proposer === user.name) return { text: "You can't approve your own proposal", icon: UserRoundX }
  if (!live && (!['Supervisor', 'Ops lead'].includes(user.role) || !user.zones.includes(p.zone)))
    return { text: "Your role doesn't cover this zone.", icon: Globe }
}
function HoldToConfirm({
  disabled,
  pending,
  confirm,
}: {
  disabled: boolean
  pending: boolean
  confirm: () => void
}) {
  const [progress, update] = useState(0),
    timer = useRef(0),
    start = useRef(0),
    [keyboard, set] = useState(false)
  const reset = () => {
    cancelAnimationFrame(timer.current)
    start.current = 0
    update(0)
  }
  useEffect(() => () => cancelAnimationFrame(timer.current), [])
  useEffect(() => {
    if (disabled || pending) reset()
  }, [disabled, pending])
  function begin() {
    if (disabled || pending || start.current) return
    start.current = performance.now()
    const frame = (time: number) => {
      if (!start.current) return
      const p = (time - start.current) / 1050
      update(p)
      if (p >= 1) {
        reset()
        confirm()
      } else timer.current = requestAnimationFrame(frame)
    }
    timer.current = requestAnimationFrame(frame)
  }
  return (
    <>
      <button
        className="btn primary hold"
        aria-label={t('Hold to approve')}
        disabled={disabled || pending}
        onPointerDown={(e) => {
          if (e.button === 0) {
            e.currentTarget.setPointerCapture(e.pointerId)
            begin()
          }
        }}
        onPointerCancel={reset}
        onPointerUp={reset}
        onBlur={reset}
        onContextMenu={(e) => e.preventDefault()}
        onClick={(e) => {
          if (e.detail === 0) set(true)
        }}
      >
        {pending ? (
          <Spinner />
        ) : (
          <Ring size={32} progress={progress}>
            <Fingerprint size={16} />
          </Ring>
        )}
        {pending ? 'Applying...' : progress > 0 ? 'Keep holding...' : 'Hold to approve'}
      </button>
      {keyboard && (
        <ModalView title={t('Confirm approval')} onClose={() => set(false)}>
          <p className="mb-4">{t('Apply this proposal to the current map revision?')}</p>
          <button
            className="btn primary"
            onClick={() => {
              set(false)
              confirm()
            }}
          >
            {t('Confirm approval')}
          </button>
        </ModalView>
      )}
    </>
  )
}
function DiffViewer({ p, focus, source }: { p: Proposal; focus?: Position; source: Source }) {
  return (
    <Panel title={t('Proposed changes')} source={source}>
      <div className="diff-grid">
        {[p.before, p.after].map((entity, i) => (
          <div key={i} className={'diff-entry ' + (i ? 'added' : 'removed')}>
            <h3>{i ? 'After' : 'Before'}</h3>
            {entity ? (
              <dl>
                {(['name', 'aliases', 'status', 'version', 'point'] as const).map((k) => {
                  const changed = JSON.stringify(p.before?.[k]) !== JSON.stringify(p.after[k]),
                    value = Array.isArray(entity[k]) ? entity[k].join(', ') : String(entity[k])
                  return (
                    <div key={k} className={changed ? 'changed' : ''}>
                      <dt>{k === 'point' ? 'Location' : k}</dt>
                      <dd lang={langOf(value)}>
                        {changed ? (i ? '+ ' : '- ') : ''}
                        {value || 'None'}
                      </dd>
                    </div>
                  )
                })}
              </dl>
            ) : (
              <div className="small-text mt-3">{t('No existing entity')}</div>
            )}
          </div>
        ))}
      </div>
      <div className="diff-map">
        <MapView mode="diff" proposal={p} focus={focus} />
      </div>
    </Panel>
  )
}
function IntegrityStrip({ p, source }: { p: Proposal; source: Source }) {
  return (
    <Panel title={t('Integrity')} icon={Fingerprint} source={source} className="integrity">
      <small>{t('Payload hash')}</small>
      <div className="between mt-1">
        <code>{p.hash}</code>
        <Copy label={t('Copy payload hash')} value={p.hash} />
      </div>
      <div className="between mt-4">
        <span>
          {t('Base')} <b>v{p.base_version}</b>
        </span>
        <span>
          {t('Current')} <b>v{p.current_version}</b>
        </span>
      </div>
    </Panel>
  )
}
export default function Approval() {
  const { path, params, user, online } = useApp(),
    q = useDetail('proposals', path.split('/')[3] || params.get('proposal') || undefined),
    graph = useRepo('graph')
  const [focus, locate] = useState<Position>(),
    [action, setAction] = useState(''),
    [error, fail] = useState(''),
    [reject, setReject] = useState(false),
    [reason, set] = useState(''),
    [key, setKey] = useState(''),
    [applied, store] = useState<Proposal>()
  const p = applied || q.data,
    source = q.source
  if (!online || q.loading || graph.loading)
    return (
      <div className="page">
        <Skeleton height={380} />
      </div>
    )
  if (!user || (graph.source !== source && !q.error))
    return (
      <div className="page review-gate">
        <Panel title={t('Proposal review')} source={graph.source}>
          <Empty title="Session unavailable" icon={KeyRound} text="Reconnect to review this proposal." />
        </Panel>
      </div>
    )
  if (q.error || !p)
    return (
      <div className="page">
        <Link className="text-link" href="/hub?tab=Proposals">
          {t('Return to Hub')}
        </Link>
        <ErrorState error={q.error || 'Proposal not found'} retry={q.retry} />
      </div>
    )
  const live = source === 'Live'
  const blocked =
      params.has('hash') && params.get('hash') !== p.hash
        ? { text: 'This link does not match the proposal hash.', icon: Lock, stale: false }
        : blockedReason(p, user, live),
    locked = live && !key,
    busy = !!action
  async function decide(what: 'approve' | 'reject' | 'redraft') {
    if (
      !p ||
      !user ||
      locked ||
      busy ||
      (blocked && !(blocked.stale && what === 'redraft')) ||
      (what === 'reject' && !reason.trim())
    )
      return
    setAction(what)
    fail('')
    try {
      const next = await api.decide(p, what, user.name, reason, live ? key : undefined)
      if (what === 'redraft') {
        go('/hub?tab=Proposals&id=' + next.id)
        return
      }
      if (what === 'approve' && (!next.audit || next.state !== 'consumed'))
        throw Error('Contract mismatch: missing approval audit')
      store(next)
      setReject(false)
    } catch (e) {
      fail(errorText(e))
      setReject(false)
    } finally {
      setKey('')
      setAction('')
    }
  }
  const success = applied?.state === 'consumed' ? applied.audit : undefined
  return (
    <div className="page approval">
      <div className="page-head">
        <div>
          <Link className="text-link text-sm mb-3" href={'/hub?tab=Proposals&id=' + p.id}>
            <ArrowLeft size={15} />
            {t('Back to proposals')}
          </Link>
          <div className="wrap-row">
            {path !== '/hub' && <h1>{t('Proposal review')}</h1>}
            <code>{p.id}</code>
            <StatusChip value={p.state} />
            <StatusChip value={p.action} />
          </div>
          <DemoBanner />
        </div>
        <Provenance source={source} />
      </div>
      <div className="identity-strip">
        <div className="row">
          <Avatar name={user.name} index={1} />
          <div>
            <small>{live ? 'Current session' : t('You are approving as')}</small>
            <strong>
              {user.name} · {user.role} · {user.zones.join(', ')}
            </strong>
          </div>
        </div>
        <div className="row">
          <Avatar name={p.proposer} />
          <div>
            <small>{t('Proposed by')}</small>
            <strong>{p.proposer}</strong>
          </div>
        </div>
      </div>
      {success ? (
        <Panel
          title={'Applied. Map is now at revision ' + success.graph_revision}
          icon={CheckCircle2}
          source={source}
          className="applied"
        >
          <code>
            {success.reviewer} · {success.action} · {success.before.slice(0, 9)} &rarr;{' '}
            {success.after.slice(0, 9)} · {formatDate(success.timestamp, true)}
          </code>
          <button
            className="btn primary"
            onClick={() => go('/speak?rerun=proposal', { prefill: p.original || p.after.name })}
          >
            <RotateCcw />
            {t('Re-run the original query')}
          </button>
        </Panel>
      ) : (
        blocked && (
          <Banner kind="warn" icon={blocked.icon}>
            <b>{blocked.text}</b> {p.rejection}
            {blocked.stale && !live && (
              <button className="ml-3" disabled={busy} onClick={() => void decide('redraft')}>
                {t('Request redraft')}
              </button>
            )}
          </Banner>
        )
      )}
      <div className="approval-grid">
        <DiffViewer p={p} source={source} focus={focus} />
        <div className="stack">
          <Panel title={t('Evidence')} icon={FileCheck2} source={source}>
            <div className="stack">
              <p>{p.evidence}</p>
              <strong>
                {p.demand} {t('public mentions')}
              </strong>
              <DuplicateList items={p.duplicates} locate={locate} />
              {p.evidence_url ? (
                <a className="text-link" href={p.evidence_url} target="_blank" rel="noreferrer">
                  {t('Teamski evidence brief')}
                </a>
              ) : (
                <small>{t('Teamski evidence brief: Not configured')}</small>
              )}
              <small>
                {t('Attachments:')} {p.attachments.join(', ') || 'None'}
              </small>
            </div>
          </Panel>
          <IntegrityStrip p={p} source={source} />
          {!success && (
            <Panel title={t('Decision')} icon={ShieldCheck} source={source}>
              <div className="stack">
                {live && !blocked && (
                  <label>
                    Supervisor Authorization Key
                    <input
                      type="password"
                      value={key}
                      autoComplete="off"
                      disabled={busy}
                      onChange={(event) => setKey(event.target.value)}
                    />
                    <small>
                      The server checks your zone and identity. You cannot approve your own proposal.
                    </small>
                  </label>
                )}
                <Banner icon={Info}>
                  {p.action} {p.after.name} {t('from version')} {p.base_version} {t('to version')}{' '}
                  {p.after.version}
                  {t('. Hold for one second to apply.')}
                </Banner>
                <div className="wrap-row">
                  <HoldToConfirm
                    disabled={!!blocked || busy || locked}
                    pending={action === 'approve'}
                    confirm={() => void decide('approve')}
                  />
                  <button
                    className="btn danger"
                    disabled={busy || !!blocked || locked}
                    onClick={() => setReject(true)}
                  >
                    {t('Reject')}
                  </button>
                </div>
                {error && (
                  <div role="alert" className="error-state">
                    {error}
                  </div>
                )}
              </div>
            </Panel>
          )}
        </div>
      </div>
      {reject && (
        <ModalView title={t('Reject proposal')} source={source} onClose={() => setReject(false)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              void decide('reject')
            }}
          >
            <label>
              {t('Reason for rejection')}
              <textarea required value={reason} onChange={(e) => set(e.target.value)} />
            </label>
            <button className="btn danger" disabled={!reason.trim() || busy}>
              {busy && <Spinner />}
              {t('Confirm rejection')}
            </button>
          </form>
        </ModalView>
      )}
    </div>
  )
}
