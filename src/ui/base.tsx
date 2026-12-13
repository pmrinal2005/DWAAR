import {
  type ReactNode,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type AnchorHTMLAttributes,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import {
  FlaskConical,
  CloudOff,
  Film,
  CircleCheck,
  CircleHelp,
  CircleSlash,
  Check,
  AlertTriangle,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Shield,
  Copy as CopyIcon,
  LoaderCircle,
  ChevronDown,
  X,
  SearchX,
  RotateCw,
  Info,
  AudioLines,
  type LucideIcon,
} from 'lucide-react'
import type { Reason, Status, Receipt, Source, Ast } from '../data/contracts'
import type { Query } from '../data/client'
import { initials, reduced, rel } from '../utils/browser'
import { go, useApp } from './context'
import { t, explanations, labels, receiptInfo } from './messages'

export type Children = { children: ReactNode }
export function Link({ href = '/', onClick, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) {
  const { open } = useApp()
  return (
    <a
      href={href}
      onClick={(e) => {
        onClick?.(e)
        if (
          !e.defaultPrevented &&
          !e.metaKey &&
          !e.ctrlKey &&
          !e.shiftKey &&
          !e.altKey &&
          href.startsWith('/') &&
          !props.target
        ) {
          e.preventDefault()
          open()
          go(href)
        }
      }}
      {...props}
    />
  )
}
export function IconButton({
  label,
  icon: Icon,
  size = 19,
  className = '',
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; icon?: LucideIcon; size?: number }) {
  return (
    <button
      type="button"
      className={'icon-btn ' + className}
      title={t(label)}
      aria-label={t(label)}
      {...props}
    >
      {Icon && <Icon size={size} />}
      {children}
    </button>
  )
}
export function Tip({ text, children, className = '' }: { text: string; className?: string } & Children) {
  const id = useId(),
    ref = useRef<HTMLSpanElement>(null)
  const [pos, set] = useState<CSSProperties>()
  const show = () => {
    const r = ref.current!.getBoundingClientRect()
    set({
      left: Math.max(130, Math.min(innerWidth - 130, r.left + r.width / 2)),
      ...(r.top > 130 ? { bottom: innerHeight - r.top + 8 } : { top: r.bottom + 8 }),
    })
  }
  return (
    <span
      ref={ref}
      tabIndex={0}
      className={'tip ' + className}
      aria-describedby={id}
      onMouseEnter={show}
      onMouseLeave={() => set(undefined)}
      onFocus={show}
      onBlur={() => set(undefined)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') set(undefined)
      }}
    >
      {children}
      {pos &&
        createPortal(
          <span role="tooltip" id={id} className="tip-box" style={pos}>
            {text}
          </span>,
          ref.current?.closest('dialog') || document.body,
        )}
    </span>
  )
}
export function Provenance({ source, updated }: { source: Source; updated?: number }) {
  const Icon =
    source === 'Saved copy'
      ? CircleCheck
      : source === 'Recorded Replay'
        ? Film
        : source === 'Unavailable'
          ? CloudOff
          : FlaskConical
  return (
    <span
      className={
        'provenance ' +
        {
          'Demo data': 'demo',
          'Recorded Replay': 'replay',
          'Saved copy': 'live',
          Live: 'live',
          Unavailable: 'down',
        }[source]
      }
      title={
        source === 'Live'
          ? `Live, updated ${rel(updated || Date.now())}`
          : source === 'Demo data'
            ? 'Fixture-backed placeholder'
            : source
      }
    >
      {source === 'Live' ? <i className="dot" /> : <Icon size={13} />}
      <span>{t(source)}</span>
    </span>
  )
}
export const outcomeIcon: Record<Status, LucideIcon> = {
  RESOLVED: CircleCheck,
  NEEDS_CLARIFICATION: CircleHelp,
  UNRESOLVABLE: CircleSlash,
  TEMPORARILY_UNAVAILABLE: CloudOff,
}
export function Outcome({ status }: { status: Status }) {
  const Icon = outcomeIcon[status]
  return (
    <span className={'chip ' + status}>
      <Icon />
      {t(labels[status])}
    </span>
  )
}
export function ReasonChip({ reason }: { reason: Reason }) {
  return (
    <Tip text={explanations[reason]}>
      <code className="reason">{reason}</code>
    </Tip>
  )
}
export function ReceiptBadge({ state }: { state: Receipt['state'] }) {
  const Icon = { verified: ShieldCheck, invalid: ShieldAlert, unsigned: Shield, unavailable: ShieldOff }[
    state
  ]
  return (
    <Tip text={receiptInfo}>
      <span className={'chip ' + state}>
        <Icon />
        {state}
      </span>
    </Tip>
  )
}
export const StatusChip = ({ value }: { value: string }) => (
  <span className={'chip ' + value.toLowerCase().replace(/ /g, '-')}>{t(value)}</span>
)
export function Avatar({ name, index = 0 }: { name: string; index?: number }) {
  return (
    <span aria-label={name} title={name} className={'avatar av' + (index % 6)}>
      {initials(name)}
    </span>
  )
}
export const Spinner = () => <LoaderCircle className="spin" aria-label={t('Loading')} size={18} />
export function Copy({ value, label = 'Copy' }: { value: string; label?: string }) {
  const { copy } = useApp(),
    [copied, set] = useState(false)
  return (
    <IconButton
      label={label}
      icon={copied ? Check : CopyIcon}
      size={16}
      className="tiny"
      onClick={async () => {
        await copy(value)
        set(true)
        setTimeout(() => set(false), 1500)
      }}
    />
  )
}
export function Empty({
  title,
  text,
  icon: Icon = SearchX,
  children,
}: {
  title: string
  text?: string
  icon?: LucideIcon
  children?: ReactNode
}) {
  return (
    <div className="empty">
      <span className="empty-art">
        <Icon size={27} />
      </span>
      <h3>{t(title)}</h3>
      {text && <p>{t(text)}</p>}
      {children}
    </div>
  )
}
export function ErrorState({ error, retry }: { error: string; retry?: () => void }) {
  return (
    <div role="alert" className="error-state">
      <div className="row">
        <AlertTriangle size={18} />
        <strong>
          {error.startsWith('Parse rejected')
            ? error.split(' (')[0]
            : error.startsWith('Contract mismatch')
              ? 'Contract mismatch'
              : 'Unable to complete this request'}
        </strong>
      </div>
      <details>
        <summary>{t('Technical details')}</summary>
        <p>{error}</p>
      </details>
      {retry && (
        <button className="btn outline small" onClick={retry}>
          <RotateCw />
          {t('Retry')}
        </button>
      )}
    </div>
  )
}
export function Skeleton({ height = 112 }: { height?: number }) {
  return <div className="skeleton" role="status" aria-label={t('Loading')} style={{ minHeight: height }} />
}
export function QueryState({ query, retry }: { query: Query<unknown>; retry?: () => void }) {
  return query.loading ? <Skeleton /> : query.error ? <ErrorState error={query.error} retry={retry} /> : null
}
export function Panel({
  title,
  source,
  updated,
  icon: Icon,
  tools,
  children,
  className = '',
  id,
  subtitle,
}: {
  title?: string
  source?: Source
  updated?: number
  icon?: LucideIcon
  tools?: ReactNode
  children: ReactNode
  className?: string
  id?: string
  subtitle?: ReactNode
}) {
  return (
    <section id={id} className={'panel ' + className + (source === 'Recorded Replay' ? ' watermark' : '')}>
      {(title || source || tools) && (
        <div className="panel-title">
          {Icon && <Icon size={20} />}
          <div className="grow min-w-0">
            {title && <h2>{t(title)}</h2>}
            {subtitle}
          </div>
          {tools}
          {source && <Provenance source={source} updated={updated} />}
        </div>
      )}
      {children}
    </section>
  )
}
export function Segments<T extends string>({
  items,
  value,
  onChange,
  label = 'Select view',
  className = '',
  icons,
}: {
  items: readonly T[]
  value: T
  onChange: (value: T) => void
  label?: string
  className?: string
  icons?: LucideIcon[]
}) {
  const index = items.indexOf(value)
  return (
    <div
      className={'segments ' + className}
      role="tablist"
      aria-label={label}
      style={{ '--count': items.length, '--index': index } as CSSProperties}
      onKeyDown={(e) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
        e.preventDefault()
        const n =
          e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? items.length - 1
              : (index + (e.key === 'ArrowLeft' ? -1 : 1) + items.length) % items.length
        onChange(items[n])
        e.currentTarget.querySelectorAll('button')[n].focus()
      }}
    >
      {items.map((x, i) => {
        const Icon = icons?.[i]
        return (
          <button
            type="button"
            role="tab"
            aria-selected={x === value}
            tabIndex={x === value ? 0 : -1}
            key={x}
            onClick={() => onChange(x)}
          >
            {Icon && <Icon size={17} />}
            {t(x)}
          </button>
        )
      })}
    </div>
  )
}
export function Popover({
  trigger,
  children,
  label,
  className = '',
  align = 'right',
  stay = false,
  buttonClass = '',
}: Children & {
  trigger: ReactNode
  label: string
  className?: string
  align?: 'left' | 'right'
  stay?: boolean
  buttonClass?: string
}) {
  const [visible, set] = useState(false),
    ref = useRef<HTMLDivElement>(null),
    id = useId()
  useEffect(() => {
    if (!visible) return
    const outside = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) set(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [visible])
  return (
    <div
      ref={ref}
      className={'popover ' + className}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          set(false)
          ref.current?.querySelector('button')?.focus()
        }
      }}
    >
      <button
        type="button"
        className={'pop-trigger ' + buttonClass}
        title={t(label)}
        aria-label={/zone-pill|revision-pill|btn outline/.test(buttonClass) ? undefined : t(label)}
        aria-expanded={visible}
        aria-controls={visible ? id : undefined}
        onClick={() => set(!visible)}
      >
        {trigger}
      </button>
      {visible && (
        <div
          id={id}
          className={'pop-body ' + align}
          onClick={(e) => {
            if (!stay && (e.target as Element).closest('button,a')) set(false)
          }}
        >
          {children}
        </div>
      )}
    </div>
  )
}
export function SelectMenu<T extends string>({
  items,
  value,
  onChange,
  label,
  icon: Icon,
  className = '',
}: {
  items: readonly T[]
  value: T
  onChange: (x: T) => void
  label: string
  icon?: LucideIcon
  className?: string
}) {
  return (
    <Popover
      label={label}
      buttonClass={'btn outline ' + className}
      trigger={
        <>
          {Icon && <Icon />}
          {t(value)}
          <ChevronDown size={15} />
        </>
      }
    >
      {items.map((x) => (
        <button key={x} className={'menu-row ' + (x === value ? 'selected' : '')} onClick={() => onChange(x)}>
          {t(x)}
          {x === value && <Check size={15} />}
        </button>
      ))}
    </Popover>
  )
}
export function ModalView({
  title,
  onClose,
  children,
  className = '',
  drawer = false,
  source,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  className?: string
  drawer?: boolean
  source?: Source
}) {
  const ref = useRef<HTMLDialogElement>(null),
    id = useId()
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      className={'modal ' + (drawer ? 'drawer ' : '') + className}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose()
      }}
    >
      <div className="modal-wrap">
        <header>
          <h2 id={id}>{t(title)}</h2>
          {source && <Provenance source={source} />}
          <IconButton label={t('Close')} icon={X} onClick={onClose} />
        </header>
        {children}
      </div>
    </dialog>
  )
}
export function Banner({
  children,
  kind = '',
  icon: Icon = Info,
}: Children & { kind?: string; icon?: LucideIcon }) {
  return (
    <div className={'banner ' + kind}>
      <Icon size={17} />
      <div>{children}</div>
    </div>
  )
}
export function DemoBanner() {
  const { showDemo, open } = useApp()
  return showDemo ? (
    <div className="demo-notice">
      <FlaskConical size={15} />
      <span>
        {t('Showing demo data. Connect live sources in')}{' '}
        <button className="text-link" onClick={() => open('status')}>
          {t('System Status.')}
        </button>
      </span>
    </div>
  ) : null
}
export function AnimatedNumber({ value, decimals = 0 }: { value: number; decimals?: number }) {
  const el = useRef<HTMLSpanElement>(null),
    last = useRef(0)
  const display = (n: number) =>
    n.toLocaleString('en-US', { maximumFractionDigits: decimals, minimumFractionDigits: decimals })
  useEffect(() => {
    if (reduced() || value === last.current) {
      last.current = value
      return
    }
    let frame = 0
    const initial = last.current,
      start = performance.now()
    function step(ts: number) {
      const t = Math.min(1, Math.max(0, (ts - start) / 650))
      last.current = initial + (value - initial) * (1 - Math.pow(1 - t, 4))
      if (el.current) el.current.textContent = display(last.current)
      if (t < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [value, decimals])
  return (
    <span ref={el} aria-label={display(value)}>
      {display(value)}
    </span>
  )
}
export function Sparkline({ values }: { values: number[] }) {
  const id = useId().replace(/:/g, ''),
    min = Math.min(...values),
    max = Math.max(...values)
  const points = values.map((v, i) => [
    2 + (88 * i) / (values.length - 1 || 1),
    24 - (20 * (v - min)) / (max - min || 1),
  ])
  const d = points.reduce((a, p, i) => {
    if (!i) return `M${p}`
    const before = points[i - 1],
      mid = (before[0] + p[0]) / 2
    return a + `C${mid},${before[1]} ${mid},${p[1]} ${p}`
  }, '')
  return (
    <svg className="spark" viewBox="0 0 92 32" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".22" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={d + 'L90 32H2Z'} fill={'url(#' + id + ')'} />
      <path d={d} stroke="currentColor" strokeWidth="2.2" fill="none" strokeLinecap="round" />
    </svg>
  )
}
export function Ring({
  progress,
  size = 44,
  children,
}: {
  progress: number
  size?: number
  children?: ReactNode
}) {
  return (
    <span className="progress-ring" style={{ width: size, height: size }}>
      <svg viewBox="0 0 44 44" aria-hidden="true">
        <circle cx="22" cy="22" r="19" pathLength="100" />
        <circle
          cx="22"
          cy="22"
          r="19"
          pathLength="100"
          strokeDasharray="100"
          strokeDashoffset={100 - 100 * Math.max(0, Math.min(1, progress))}
        />
      </svg>
      {children}
    </span>
  )
}
export function JointMetric({
  area,
  resolution,
  containment,
}: {
  area: number | [number, number, number]
  resolution?: number
  containment?: number
}) {
  const areas = Array.isArray(area) ? area : [area]
  const rows = areas.map((n, i) => [
    areas.length === 3 ? ['Core', 'Broader', 'Search Boundary'][i] : 'Polygon area',
    n.toLocaleString() + ' m\u00b2',
  ])
  if (resolution != null) {
    rows.push(['Resolution rate', resolution + '%'])
    if (containment != null) rows.unshift(['Containment', containment + '%'])
  }
  return (
    <dl className="joint-metric">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  )
}
export function MiniRoute({ ast }: { ast?: Ast }) {
  return (
    <div className="mini-route">
      {ast?.waypoints.slice(0, 3).map((w, i) => (
        <span key={i}>
          <i />
          {w}
        </span>
      ))}
      {!ast?.waypoints.length && <AudioLines size={17} />}
    </div>
  )
}
