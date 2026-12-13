import { useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronUp,
  Crosshair,
  DoorOpen,
  GitBranch,
  Info,
  LocateFixed,
  MapPinCheck,
  Network,
  Truck,
} from 'lucide-react'
import type { Exact, Position, Result, Source } from '../data/contracts'
import { formatDate, langOf, ttl, useNow } from '../utils/browser'
import { Copy, IconButton, Outcome, Panel, Provenance, ReasonChip, StatusChip, Tip } from './base'
import { t } from './messages'

type Handoff = Exact | Result
export const verified = (r: Handoff) =>
  !!(
    r.reason_code === 'EXACT_GATE_VERIFIED' &&
    r.digipin &&
    r.entrance?.status === 'verified' &&
    r.entrance.evidence &&
    r.entrance.point
  )
export const codeLabel = (r: Handoff) =>
  verified(r) ? 'Verified Gate Pin' : 'Area Reference (not a verified gate pin)'
export function DigipinBlock({ item: r }: { item: Handoff }) {
  const gate = verified(r),
    Icon = gate ? MapPinCheck : Crosshair,
    value = gate ? r.digipin : r.reference
  return (
    <div className="digipin">
      <div className="row">
        <Icon size={18} />
        <strong>{t(codeLabel(r))}</strong>
        {!gate && (
          <Tip text="An interior reference point, not a gate">
            <Info size={15} />
          </Tip>
        )}
      </div>
      <div className="between">
        <code>{value?.replace(/^(.{3})(.{3})(.+)$/, '$1 $2 $3') || '\u2014'}</code>
        {value && <Copy label={t('Copy code')} value={value} />}
      </div>
    </div>
  )
}
function Closure({ item }: { item: NonNullable<NonNullable<Result['stop']>['closure']> }) {
  const now = useNow()
  return (
    <small className="closure">
      {item.text} · {item.source} · {ttl(item.expires_at, now)}
    </small>
  )
}
export function EntranceVehiclePair({ item, focus }: { item: Handoff; focus: (p: Position) => void }) {
  return (
    <div className="access-pair">
      {(['entrance', 'stop'] as const).map((k, i) => {
        const d = item[k],
          Icon = i ? Truck : DoorOpen,
          label = i ? 'Vehicle Stop' : 'Delivery Entrance'
        return (
          <div className="access-item" key={k}>
            <div className="row">
              <Icon size={19} />
              <strong className="grow">{t(label)}</strong>
              <StatusChip value={d?.status || 'unknown'} />
              {d?.point && (
                <IconButton
                  className="tiny"
                  label={'Locate ' + label}
                  icon={LocateFixed}
                  size={16}
                  onClick={() => focus(d.point!)}
                />
              )}
            </div>
            <small lang={langOf(d?.description || '')}>
              {t(!i && !d?.evidence ? 'Entrance not yet verified' : d?.description || 'No reported stop')}
            </small>
            {d?.closure && <Closure item={d.closure} />}
          </div>
        )
      })}
    </div>
  )
}
export function ResultMeta({ item }: { item: Result }) {
  return (
    <div className="stack !gap-2">
      <div className="wrap-row">
        <Outcome status={item.status} />
        <ReasonChip reason={item.reason_code} />
      </div>
      <div className="row muted text-xs">
        <GitBranch size={14} />
        {t('rev')} {item.graph_revision} {t('· As of')} {formatDate(item.as_of, true)}
      </div>
    </div>
  )
}
export function ProofTree({
  item,
  highlight,
  source,
  floating = false,
}: {
  item: Result
  source: Source
  highlight: (value?: string) => void
  floating?: boolean
}) {
  const [collapsed, set] = useState(floating && window.innerWidth < 1280)
  if (!item.proof.length) return null
  const list = (
    <ol className="proof-tree" lang={item.lang}>
      {item.proof.map((node, i) => (
        <li key={i}>
          <button
            onMouseEnter={() => highlight(node.layer)}
            onMouseLeave={() => highlight()}
            onFocus={() => highlight(node.layer)}
            onBlur={() => highlight()}
          >
            <span>
              <Check size={13} />
            </span>
            <div>
              <strong lang={langOf(node.text)}>{node.text}</strong>
              <div>{node.evidence}</div>
            </div>
          </button>
          {node.evidence.includes('road-normal') && (
            <Tip text="Weak road-normal evidence widens the angular tolerance.">
              <span className="chip amber">{t('weak evidence')}</span>
            </Tip>
          )}
        </li>
      ))}
    </ol>
  )
  return floating ? (
    <div className={'proof-floating glass ' + (collapsed ? 'closed' : '')}>
      <div className="between">
        <Network size={19} />
        <h3 className="grow">{t('Proof Tree')}</h3>
        <Provenance source={source} />
        <IconButton
          className="tiny"
          label={collapsed ? 'Show proof tree' : 'Hide proof tree'}
          icon={collapsed ? ChevronDown : ChevronUp}
          onClick={() => set(!collapsed)}
        />
      </div>
      {!collapsed && list}
    </div>
  ) : (
    <Panel title={t('Proof Tree')} source={source}>
      {list}
    </Panel>
  )
}
