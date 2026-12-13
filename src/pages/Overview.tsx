import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDownRight,
  ArrowUpRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Flame,
  Maximize2,
  Mic,
  Plus,
  RotateCcw,
  Search,
  X,
} from 'lucide-react'
import { refresh, useRepo, type Query } from '../data/client'
import type { Gap, Result, Source, Status } from '../data/contracts'
import { getMetrics, periods, rangeStart, type Period } from '../data/overview'
import {
  AnimatedNumber,
  Avatar,
  DemoBanner,
  Empty,
  IconButton,
  Link,
  Outcome,
  Provenance,
  QueryState,
  SelectMenu,
  Skeleton,
  Sparkline,
} from '../ui/base'
import { go, param, useApp } from '../ui/context'
import { labels, t } from '../ui/messages'
import { langOf as langOfText, rel, shortId, useNow } from '../utils/browser'

const Chart = lazy(() => import('./Chart'))
const MapView = lazy(() => import('../map/MapView'))

function StatTile({
  item,
  repo,
  selected,
  onClick,
}: {
  item: ReturnType<typeof getMetrics>[number]
  repo: Query<unknown>
  selected: boolean
  onClick: () => void
}) {
  const { key, idx, value, delta, series, positive } = item
  const label = t(key === 'proposals' ? 'Proposals awaiting review' : labels[key])
  const Arrow = delta != null && delta < 0 ? ArrowDownRight : ArrowUpRight
  return (
    <button
      data-repo={key === 'proposals' ? 'proposals' : 'resolve'}
      disabled={repo.source === 'Unavailable'}
      className={`tile stat-tile selectable metric-${idx} ${selected ? 'selected' : ''}`}
      aria-pressed={key === 'proposals' ? undefined : selected}
      onClick={onClick}
    >
      <span className="stat-head">
        <span>{label}</span>
        <Provenance source={repo.source} updated={repo.updated} />
      </span>
      <strong className="stat-count">
        {repo.data ? <AnimatedNumber value={value} /> : <span>&mdash;</span>}
      </strong>
      {!!repo.data && (
        <div className="stat-bottom">
          {delta == null ? (
            <span className="neg" title={t('Change since previous period')}>
              {value > 0 ? (
                <>
                  <ArrowUpRight size={16} />+{value} {t('new')}
                </>
              ) : (
                'No change'
              )}
            </span>
          ) : (
            <span title={t('Compared to the previous period')} className={positive ? 'pos' : 'neg'}>
              <Arrow size={16} />
              {delta > 0 ? '+' : ''}
              {Number(delta.toFixed(1))}%
            </span>
          )}
          <Sparkline values={series} />
        </div>
      )}
      <img className="stat-image" alt="" width={105} height={105} src={`/assets/metric${idx}.webp`} />
    </button>
  )
}
function LastResolve({ at }: { at: string }) {
  const now = useNow(10000)
  return (
    <div className="map-last">
      <Clock3 size={14} />
      {t('Last resolve')} {rel(at, now)}
    </div>
  )
}
function LiveMap({ items, repo }: { items: Result[]; repo: Query<Result[]> }) {
  const { params } = useApp(),
    id = params.get('resolution'),
    idx = Math.max(
      0,
      items.findIndex((i) => i.id === id),
    ),
    item = items[idx]
  const [full, setFull] = useState(false)
  useEffect(() => {
    if (!full) return
    const exit = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFull(false)
    }
    window.addEventListener('keydown', exit)
    return () => window.removeEventListener('keydown', exit)
  }, [full])
  function next(d: number) {
    param({ resolution: items[(idx + d + items.length) % items.length].id }, true)
  }
  return (
    <section className={'panel resolution-panel ' + (full ? 'map-enlarged' : '')}>
      <div className="map-head">
        <span className="map-beacon" />
        <h2>{t('Live Resolution Map')}</h2>
        <Provenance source={repo.source} updated={repo.updated} />
        <div className="grow" />
        <div className="step-controls">
          <IconButton
            size={16}
            label={t('Previous resolution')}
            disabled={items.length < 2}
            icon={ChevronLeft}
            onClick={() => next(-1)}
          />
          <IconButton
            label={t('Next resolution')}
            disabled={items.length < 2}
            icon={ChevronRight}
            size={16}
            onClick={() => next(1)}
          />
        </div>
        <IconButton
          className="box expand-map"
          onClick={() => setFull(!full)}
          label={full ? 'Close fullscreen' : 'Expand resolution map'}
          icon={full ? X : Maximize2}
          size={16}
        />
      </div>
      {repo.error ? (
        <QueryState query={repo} retry={() => void refresh('resolve')} />
      ) : item ? (
        <div data-repo="resolve" className="resolution-map">
          <MapView mode="overview" result={item}>
            <LastResolve at={item.as_of} />
            <Link className="open-speak" href={'/speak?id=' + item.id}>
              {t('Open in Speak')}
              <ArrowUpRight size={16} />
            </Link>
          </MapView>
        </div>
      ) : repo.source === 'Live' ? (
        <div data-repo="observations" className="resolution-map">
          <MapView mode="overview">
            <Link className="open-speak" href="/speak">
              {t('New resolve')} <ArrowUpRight size={16} />
            </Link>
          </MapView>
        </div>
      ) : (
        <Empty title={t('No resolutions yet')}>
          <Link className="btn primary" href="/speak">
            {t('New resolve')}
          </Link>
        </Empty>
      )}
    </section>
  )
}
const categories = ['Temple', 'Bridge', 'Market', 'Tower']
export function GapArt({ category }: { category: string }) {
  const idx = Math.max(0, categories.indexOf(category))
  return (
    <span className={'gap-art art-' + idx}>
      <img alt="" width={148} height={130} loading="lazy" src={`/assets/gap${idx}.webp`} />
    </span>
  )
}
function Gaps() {
  const { draft, zone } = useApp(),
    q = useRepo('gaps'),
    [search, setSearch] = useState(''),
    [showSearch, toggle] = useState(false)
  const all = (q.data?.items || []).filter((g) => g.zone === zone?.name).sort((a, b) => b.demand - a.demand)
  const list = all.filter((g) =>
    [g.name, g.district, ...g.aliases].join(' ').toLowerCase().includes(search.toLowerCase()),
  )
  const stamp = (g: Gap) => new Date(g.first).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  return (
    <section data-repo="gaps" className="panel top-gaps">
      <div className="gaps-head">
        <h2>{t('Top Coverage Gaps')}</h2>
        <Provenance source={q.source} updated={q.updated} />
        <div className="grow" />
        <label className="gap-search">
          <Search size={16} />
          <input
            aria-label={t('Search missing landmarks')}
            placeholder={t('Search missing landmarks...')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <IconButton
          icon={showSearch ? X : Search}
          label={t('Search missing landmarks')}
          className="box toggle-search"
          size={17}
          onClick={() => {
            toggle(!showSearch)
            setSearch('')
          }}
        />
        <button className="coral btn small pill" onClick={() => draft({ source: q.source })}>
          <Plus />
          {t('Draft proposal')}
        </button>
      </div>
      {showSearch && (
        <input
          className="w-full mb-3"
          autoFocus
          placeholder={t('Search missing landmarks...')}
          aria-label={t('Search missing landmarks')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      )}
      <QueryState query={q} retry={() => void refresh('gaps')} />
      <div className="gap-grid stagger">
        {list.slice(0, 4).map((g) => (
          <article key={g.id} className="gap-product selectable">
            <Link href={'/hub?tab=Gaps&id=' + g.id} className="gap-product-link" title={t('Open gap in Hub')}>
              <GapArt category={g.category} />
              <span className="demand-tag" title={t('Public mentions')}>
                <Flame size={13} />
                {g.demand}
              </span>
              <h3 lang={g.lang}>{g.name}</h3>
              <small>{g.district}</small>
              <div className="first-seen">
                {t('First seen')} {stamp(g)}
              </div>
            </Link>
            <div className="gap-footer">
              <Provenance source={q.source} />
              <button className="btn small pill tint" onClick={() => draft({ gap: g, source: q.source })}>
                <Plus />
                {t('Draft')}
              </button>
            </div>
          </article>
        ))}
      </div>
      {!list.length && q.data && (
        <Empty title={search ? 'No matching landmarks' : "No missing landmarks right now. That's good news"}>
          {search && (
            <button className="text-link" onClick={() => setSearch('')}>
              {t('Clear search')}
            </button>
          )}
        </Empty>
      )}
      {list.length > 4 && (
        <Link className="text-link view-gaps" href="/hub">
          {t('View all gaps')}
          <ArrowUpRight size={15} />
        </Link>
      )}
    </section>
  )
}
function Recent({ items, source, filter }: { items: Result[]; source: Source; filter?: Status }) {
  const now = useNow(15000)
  return (
    <section data-repo="resolve" id="recent" className="panel recent">
      <div className="panel-title">
        <h2>{t('Recent Resolutions')}</h2>
        <Provenance source={source} />
        <div className="grow" />
        <Link className="text-link" href={'/speak?tab=History' + (filter ? '&status=' + filter : '')}>
          {t('View all')} <ArrowUpRight size={15} />
        </Link>
      </div>
      {filter && (
        <button className="btn small tint mb-2" onClick={() => param({ status: undefined })}>
          {labels[filter]} <X size={14} />
        </button>
      )}
      <div className="recent-scroll">
        {items.slice(0, 16).map((r, i) => (
          <article className="recent-row" key={r.id}>
            <Link href={'/speak?id=' + r.id} className="recent-top">
              <Avatar name={r.operator} index={i} />
              <div className="recent-main">
                <div className="between">
                  <h3 lang={r.lang}>{r.text}</h3>
                  <small>{rel(r.as_of, now)}</small>
                </div>
                <div className="wrap-row">
                  <span className="chip id">#{shortId(r.id)}</span>
                  <Outcome status={r.status} />
                </div>
              </div>
            </Link>
            <div className="recent-bottom">
              <div>
                {r.proof.length ? (
                  r.proof.slice(0, 2).map((p) => (
                    <span key={p.text} lang={langOfText(p.text)}>
                      {p.text}
                    </span>
                  ))
                ) : (
                  <span lang={r.lang}>{r.clarification?.question || r.missing_anchor || r.parser.name}</span>
                )}
              </div>
              <button className="btn coral small pill" onClick={() => go('/speak?rerun=' + r.id)}>
                <RotateCcw />
                {t('Re-run')}
              </button>
            </div>
          </article>
        ))}
        {!items.length && (
          <Empty title={t('No resolutions yet')}>
            <Link href="/speak" className="btn primary">
              {t('New resolve')}
            </Link>
          </Empty>
        )}
      </div>
    </section>
  )
}
function ZonePreview() {
  const { zone } = useApp(),
    g = useRepo('graph')
  const box = useRef<HTMLElement>(null),
    [visible, setVisible] = useState(false)
  useEffect(() => {
    const observer = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting) {
        setVisible(true)
        observer.disconnect()
      }
    })
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [])
  return (
    <section className="panel mini-zone" ref={box}>
      <div className="panel-title">
        <h2>
          {zone?.name} {t('landmarks')}
        </h2>
        <div className="grow" />
        <Provenance source={g.source} />
      </div>
      <div className="mini-shell">{visible && <MapView mode="mini" />}</div>
    </section>
  )
}
export default function Overview() {
  const { zone, params, notify } = useApp(),
    history = useRepo('resolve'),
    proposals = useRepo('proposals'),
    g = useRepo('graph')
  const [period, setPeriod] = useState<Period>(periods[0])
  const rawFilter = params.get('status') as Status | null
  const filter = rawFilter && rawFilter in labels ? rawFilter : undefined
  const resolutions = useMemo(
    () => history.data?.filter((r) => r.zone === zone?.name) || [],
    [history.data, zone?.name],
  )
  const metrics = useMemo(
    () => getMetrics(resolutions, proposals.data?.items.filter((p) => p.zone === zone?.name) || [], period),
    [period, resolutions, proposals.data, zone?.name],
  )
  const filtered = resolutions.filter(
    (r) => (!filter || r.status === filter) && Date.parse(r.as_of) >= rangeStart(period),
  )
  const select = (key: (typeof metrics)[number]['key']) => {
    if (key === 'proposals') return go('/hub?tab=Proposals&state=pending')
    param({ status: key === filter ? undefined : key, resolution: undefined })
    if (key !== filter)
      notify({
        text: labels[key] + ' resolutions',
        action: 'View history',
        run: () => go('/speak?tab=History&status=' + key),
        type: 'info',
      })
  }
  return (
    <div className="page overview">
      <div className="page-head">
        <div className="overview-heading">
          <h1>{t('Overview')}</h1>
          <DemoBanner />
        </div>
        <div className="row overview-actions">
          <SelectMenu
            label={t('Reporting period')}
            items={periods}
            value={period}
            onChange={(value) => setPeriod(value)}
            icon={CalendarDays}
          />
          <Link href="/speak" className="btn coral">
            <Mic size={18} />
            {t('New resolve')}
          </Link>
        </div>
      </div>
      {g.error && <QueryState query={g} retry={() => void refresh('graph')} />}
      <div className="metric-grid stagger">
        {metrics.map((item) =>
          history.loading ? (
            <Skeleton height={140} key={item.key} />
          ) : (
            <StatTile
              key={item.key}
              item={item}
              repo={item.key === 'proposals' ? proposals : history}
              selected={item.key === filter}
              onClick={() => select(item.key)}
            />
          ),
        )}
      </div>
      <Suspense fallback={<Skeleton height={355} />}>
        <div className="overview-grid stagger">
          {history.loading ? <Skeleton height={350} /> : <LiveMap items={filtered} repo={history} />}
          {history.loading ? (
            <Skeleton height={350} />
          ) : history.error ? (
            <QueryState query={history} retry={() => void refresh('resolve')} />
          ) : (
            <Chart items={resolutions} period={period} source={history.source} />
          )}
          <Gaps />
          <Recent items={filtered} source={history.source} filter={filter} />
          <ZonePreview />
        </div>
      </Suspense>
    </div>
  )
}
