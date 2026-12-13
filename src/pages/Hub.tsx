import { lazy, useEffect, useState } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  Circle,
  Ellipsis,
  ExternalLink,
  Flame,
  GitPullRequest,
  MessageCircle,
  Plus,
  Radar,
  SearchCheck,
  SlidersHorizontal,
  Users,
  X,
} from 'lucide-react'
import { api, refresh, useRepo } from '../data/client'
import type { Duplicate, Gap, Position, Proposal, Source } from '../data/contracts'
import { useApp, param } from '../ui/context'
import { t } from '../ui/messages'
import {
  Avatar,
  Banner,
  DemoBanner,
  Empty,
  ErrorState,
  IconButton,
  Link,
  Panel,
  Popover,
  Provenance,
  QueryState,
  Segments,
  Sparkline,
  Spinner,
  StatusChip,
} from '../ui/base'
import { Workbench } from '../ui/Workbench'
import MapView from '../map/MapView'
import { errorText, formatDate, langOf, rel } from '../utils/browser'
import { GapArt } from './Overview'

const Triage = lazy(() => import('./Triage'))
type Filter = { sort: string; district: string; category: string }
const defaults: Filter = { sort: 'Demand', district: 'All', category: 'All' }
const shortDate = (s: string) => new Date(s).toLocaleDateString('en-GB', { month: 'short', day: 'numeric' })
export function DuplicateList({ items, locate }: { items: Duplicate[]; locate?: (p: Position) => void }) {
  return (
    <div className="duplicates stack !gap-2">
      <h4>{t('Duplicate check')}</h4>
      {items.map((d, i) => (
        <button
          key={i}
          className="between"
          onClick={() => locate?.(d.point)}
          disabled={!locate}
          type="button"
        >
          <span lang={langOf(d.name)}>{d.name}</span>
          <span className="row">
            <small>{d.distance} m</small>
            <span className="chip info">
              {d.similarity}
              {t('% similar')}
            </span>
          </span>
        </button>
      ))}
      {!items.length && <small>{t('None found')}</small>}
    </div>
  )
}
function Collaborator({ row }: { row: NonNullable<Gap['teammate']> }) {
  const { open } = useApp()
  const launch = (url?: string) => (url ? window.open(url, '_blank', 'noopener,noreferrer') : open('status'))
  return (
    <div className="collab-row">
      <Avatar name={row.name} index={2} />
      <div className="grow">
        <strong>{row.name}</strong>
        <small>
          {t('Teamski ·')} {row.channel}
        </small>
      </div>
      <IconButton
        label={t('Chat')}
        title={row.chat ? 'Chat' : 'Teamski not configured. View System Status.'}
        icon={MessageCircle}
        onClick={() => launch(row.chat)}
      />
      <IconButton
        label={t('Open in Teamski')}
        title={row.url ? 'Open in Teamski' : 'Teamski not configured. View System Status.'}
        icon={ExternalLink}
        onClick={() => launch(row.url)}
      />
    </div>
  )
}
function GapRow({
  gap: g,
  source,
  selected,
  toggle,
  locate,
}: {
  gap: Gap
  source: Source
  selected: boolean
  toggle: () => void
  locate: (p: Position) => void
}) {
  const { draft } = useApp(),
    [dupes, setDupes] = useState<Duplicate[]>(),
    [busy, set] = useState(false),
    [error, fail] = useState('')
  const steps = [
    ['Duplicate check', g.duplicate_check || !!dupes],
    ['Location', !!g.point],
    ['Aliases', g.aliases.length > 0],
  ] as const
  async function check() {
    if (!g.point) return draft({ gap: g, source })
    set(true)
    fail('')
    try {
      setDupes(await api.duplicates(g.name, g.point))
    } catch (e) {
      fail(errorText(e))
    } finally {
      set(false)
    }
  }
  return (
    <article data-repo="gaps" className={'tile gap-row ' + (selected ? 'selected' : '')}>
      <button aria-expanded={selected} className="gap-heading" onClick={toggle}>
        <GapArt category={g.category} />
        <span className="gap-info">
          <span className="gap-name">
            <b lang={g.lang}>{g.name}</b>
            <ArrowRight size={14} />
            {g.district}
          </span>
          <span className="wrap-row">
            <StatusChip value={g.status} />
            {g.aliases.slice(0, 2).map((x) => (
              <small key={x} lang={langOf(x)}>
                {x}
              </small>
            ))}
          </span>
        </span>
        <span className="demand-column">
          <b>
            <Flame size={15} />
            {g.demand}
          </b>
          <Sparkline values={g.trend} />
        </span>
      </button>
      <div className={'row-expander ' + (selected ? 'show' : '')} inert={!selected}>
        <div>
          <div className="row-details stack">
            <div>
              <div className="between">
                <h4>{t('Evidence readiness')}</h4>
                <Provenance source={source} />
              </div>
              <progress
                max={3}
                value={steps.filter((s) => s[1]).length}
                aria-label={t('Evidence readiness')}
              />
              <div className="between">
                {steps.map(([label, done]) => {
                  const Icon = done ? CheckCircle2 : Circle
                  return (
                    <small className={done ? 'green' : ''} key={label}>
                      <Icon size={13} aria-label={done ? 'Complete' : 'Needed'} />
                      {label}
                    </small>
                  )
                })}
              </div>
            </div>
            <dl className="gap-meta">
              {[
                ['Mentions', g.demand],
                ['First seen', shortDate(g.first)],
                ['Last seen', rel(g.last)],
                ['Zone', g.district],
              ].map(([name, value]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            {g.teammate && <Collaborator row={g.teammate} />}
            <details>
              <summary>{t('Evidence & history')}</summary>
              {g.history.map((s) => (
                <p className="small-text" key={s}>
                  {s}
                </p>
              ))}
            </details>
            <small>{t('Aggregated public mentions only. No customer addresses are shown.')}</small>
            {dupes && <DuplicateList items={dupes} locate={locate} />}
            {error && <ErrorState error={error} retry={check} />}
            <div className="row">
              <button disabled={busy} className="btn outline grow small" onClick={check}>
                {busy ? <Spinner /> : <SearchCheck />}
                {t('Check duplicates')}
              </button>
              <button className="btn black grow small" onClick={() => draft({ gap: g, source })}>
                {t('Draft proposal')}
              </button>
            </div>
          </div>
        </div>
      </div>
    </article>
  )
}
const reviewUrl = (p: Proposal, source: Source) =>
  source === 'Live' ? `/hub?proposal=${p.id}&hash=${encodeURIComponent(p.hash)}` : '/hub/approve/' + p.id

function ProposalRow({
  p,
  source,
  selected,
  toggle,
}: {
  p: Proposal
  source: Source
  selected: boolean
  toggle: () => void
}) {
  return (
    <article data-repo="proposals" className={'tile proposal-row ' + (selected ? 'selected' : '')}>
      <button className="stack w-full" onClick={toggle} aria-pressed={selected}>
        <span className="between">
          <code>{p.id}</code>
          <StatusChip value={p.state} />
          <Provenance source={source} />
        </span>
        <span className="row">
          <GitPullRequest size={19} />
          <b>{p.action}</b>
          <ArrowRight size={14} />
          <b lang={langOf(p.after.name)}>{p.after.name}</b>
        </span>
        <span className="row">
          <Avatar name={p.proposer} />
          <small>{p.proposer}</small>
          <small className="ml-auto">
            {t('Base v')}
            {p.base_version} · <code>{p.hash.slice(0, 7)}</code>
          </small>
        </span>
      </button>
      <Link className={'btn small w-full ' + (selected ? 'black' : 'outline')} href={reviewUrl(p, source)}>
        {source === 'Live' ? 'Review proposal' : t('Open approval page')}
        <ArrowUpRight />
      </Link>
    </article>
  )
}
function ActivityFeed() {
  const q = useRepo('proposals')
  return (
    <Panel title={t('Teamski activity')} icon={Users} source={q.source} className="stack">
      <Banner>{t('Teamski can draft but cannot approve. Approval happens on the first-party page.')}</Banner>
      {q.data?.activity.map((e, i) => (
        <div className="row event-row" key={e.timestamp}>
          <Avatar name={e.name} index={i} />
          <div>
            <code>{e.tool}</code>
            <small className="block">
              {e.name} · {formatDate(e.timestamp, true)}
            </small>
          </div>
        </div>
      ))}
      {!q.data?.activity.length && <small>{t('No recent tool calls.')}</small>}
    </Panel>
  )
}
function InfoBar({
  gap,
  proposal,
  source,
  close,
}: {
  gap?: Gap
  proposal?: Proposal
  source: Source
  close: () => void
}) {
  const { draft } = useApp(),
    entry = gap || proposal
  if (!entry) return null
  const fields = [
    ['Name', gap?.name || proposal?.after.name],
    ['Zone', entry.district],
    ['Demand', entry.demand],
    ['Base version', proposal ? 'v' + proposal.base_version : '\u2014'],
    ['Last activity', rel(gap?.last || proposal!.as_of)],
  ]
  return (
    <section className="panel hub-info" key={entry.id}>
      <div className="between">
        <div className="row">
          <code>{entry.id}</code>
          <StatusChip value={gap?.status || proposal!.state} />
          <Provenance source={source} />
        </div>
        <IconButton icon={X} label={t('Deselect')} className="tiny" onClick={close} />
      </div>
      <div className="info-content">
        <dl>
          {fields.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd lang={langOf(String(v))}>{v}</dd>
            </div>
          ))}
        </dl>
        {proposal ? (
          <Link className="btn black" href={reviewUrl(proposal, source)}>
            {source === 'Live' ? 'Review proposal' : t('Open approval page')} <ArrowUpRight />
          </Link>
        ) : (
          <button className="btn black" onClick={() => draft({ gap, source })}>
            <Plus />
            {t('Draft proposal')}
          </button>
        )}
      </div>
    </section>
  )
}
function GapFilters({ gaps, filter, change }: { gaps: Gap[]; filter: Filter; change: (f: Filter) => void }) {
  return (
    <Popover
      label={t('Sort and filter gaps')}
      stay
      buttonClass="btn small outline"
      className="gap-filters"
      trigger={
        <>
          <SlidersHorizontal />
          {filter.sort}
          <ChevronDown />
        </>
      }
    >
      <div className="stack p-2">
        {(['sort', 'district', 'category'] as const).map((k) => (
          <label key={k} className="field">
            {k === 'sort' ? 'Sort by' : k === 'district' ? 'Zone' : 'Category'}
            <select value={filter[k]} onChange={(e) => change({ ...filter, [k]: e.target.value })}>
              {(k === 'sort' ? ['Demand', 'Most recent'] : ['All', ...new Set(gaps.map((g) => g[k]))]).map(
                (s) => (
                  <option key={s}>{s}</option>
                ),
              )}
            </select>
          </label>
        ))}
        <button className="text-link" onClick={() => change(defaults)}>
          {t('Reset')}
        </button>
      </div>
    </Popover>
  )
}
export default function Hub() {
  const { params, zone, mobile, draft, open } = useApp(),
    gaps = useRepo('gaps'),
    proposals = useRepo('proposals')
  const tab = params.get('tab') || 'Gaps',
    queue = tab === 'Gaps',
    isTriage = tab === 'Triage',
    query = queue ? gaps : proposals
  const id = params.get('id'),
    [filter, change] = useState(defaults),
    [focus, locate] = useState<Position>()
  const all = gaps.data?.items.filter((g) => g.zone === zone?.name) || []
  const filtered = all
    .filter(
      (g) =>
        (filter.district === 'All' || g.district === filter.district) &&
        (filter.category === 'All' || g.category === filter.category),
    )
    .sort((a, b) => (filter.sort === 'Demand' ? b.demand - a.demand : b.last.localeCompare(a.last)))
  const list =
    proposals.data?.items.filter(
      (p) => p.zone === zone?.name && (!params.get('state') || params.get('state') === p.state),
    ) || []
  const selection = id ?? (queue ? filtered[0]?.id : list[0]?.id)
  const gap = queue ? filtered.find((g) => g.id === selection) : undefined,
    proposal = tab === 'Proposals' ? list.find((p) => p.id === selection) : undefined
  const toggle = (value: string) => param({ id: selection === value ? 'none' : value })
  useEffect(() => {
    locate(undefined)
  }, [selection, tab])
  const segments = (
    <Segments
      label={t('Hub views')}
      items={['Gaps', 'Proposals', 'Triage']}
      value={tab}
      onChange={(s) => param({ tab: s, id: undefined, state: undefined })}
    />
  )
  const options = (
    <Popover buttonClass="icon-btn box" label={t('Hub actions')} trigger={<Ellipsis size={19} />}>
      <button className="menu-row" onClick={() => draft()}>
        <Plus />
        {t('Draft proposal')}
      </button>
      <button className="menu-row" onClick={() => open('status')}>
        {t('System Status')}
      </button>
    </Popover>
  )
  if (isTriage)
    return (
      <div className="page triage-page">
        <div className="page-head">
          <h1>{t('Hub')}</h1>
          {segments}
          {options}
        </div>
        <Triage />
      </div>
    )
  const header = (
    <>
      <div className="between work-title">
        <h1>{t('Hub')}</h1>
        <div className="row">
          <Provenance source={query.source} updated={query.updated} />
          {options}
        </div>
      </div>
      {segments}
    </>
  )
  const map = (
    <MapView
      mode="hub"
      source={query.source}
      gap={gap}
      proposal={proposal}
      cells={queue ? gaps.data?.cells : undefined}
      marker={focus}
      focus={focus}
    >
      {queue && (
        <div className="heat-key">
          <span>{t('Lower')}</span>
          <i />
          <span>{t('Higher demand')}</span>
        </div>
      )}
      {!mobile && (
        <InfoBar gap={gap} proposal={proposal} source={query.source} close={() => param({ id: 'none' })} />
      )}
    </MapView>
  )
  return (
    <Workbench
      className={'hub-work ' + (gap || proposal ? 'has-entry' : '')}
      map={map}
      header={header}
      selection={tab}
      peek={
        <button className="row">
          <Radar />
          {gap?.name || proposal?.after.name || tab}
        </button>
      }
    >
      <div className="stack">
        <QueryState query={query} retry={() => void refresh(queue ? 'gaps' : 'proposals')} />
        {queue ? (
          <>
            <div className="between queue-heading">
              <h2>{t('Coverage Gap Queue')}</h2>
              <GapFilters
                gaps={all}
                filter={filter}
                change={(f) => {
                  change(f)
                  param({ id: undefined }, true)
                }}
              />
            </div>
            {gaps.data && (
              <div className="gap-summary">
                <span>
                  <b>{all.filter((g) => g.status === 'Open').length}</b> {t('open gaps')}
                </span>
                <span>
                  <b>{all.reduce((s, g) => s + g.demand, 0)}</b> {t('demand')}
                </span>
                <span className="green">
                  +{all.filter((g) => Date.parse(g.first) > Date.now() - 604800000).length} {t('this week')}
                </span>
              </div>
            )}
            {filtered.map((g) => (
              <GapRow
                key={g.id}
                gap={g}
                selected={g.id === selection}
                toggle={() => toggle(g.id)}
                source={gaps.source}
                locate={(p) => locate([...p])}
              />
            ))}
            {!filtered.length && gaps.data && (
              <Empty
                title={!all.length ? "No missing landmarks right now. That's good news" : 'No matching gaps'}
              >
                <button className="text-link" onClick={() => change(defaults)}>
                  {t('Reset filters')}
                </button>
              </Empty>
            )}
          </>
        ) : (
          <>
            <div className="between">
              <h2>{t('Proposals')}</h2>
              <button className="btn small tint" onClick={() => draft({ source: query.source })}>
                <Plus />
                {t('Draft proposal')}
              </button>
            </div>
            {params.get('state') && (
              <button className="text-link text-sm" onClick={() => param({ state: undefined })}>
                {t('Show all states')} <X size={14} />
              </button>
            )}
            {list.map((p) => (
              <ProposalRow
                p={p}
                key={p.id}
                source={proposals.source}
                selected={p.id === selection}
                toggle={() => toggle(p.id)}
              />
            ))}
            {!list.length && proposals.data && <Empty title={t('Nothing awaiting review')} />}
            <ActivityFeed />
          </>
        )}
        <DemoBanner />
      </div>
    </Workbench>
  )
}
