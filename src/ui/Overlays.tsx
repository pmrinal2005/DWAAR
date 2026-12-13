import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Activity,
  ArrowUpRight,
  Check,
  ChevronRight,
  CornerDownLeft,
  FlaskConical,
  GitPullRequest,
  Info,
  KeyRound,
  Landmark,
  Link2,
  LockKeyhole,
  LogIn,
  MapPinned,
  Mic,
  Moon,
  PanelLeft,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  UserRound,
  Users,
  Volume2,
  type LucideIcon,
} from 'lucide-react'
import {
  config,
  checkSources,
  overrides,
  refresh,
  setOverride,
  useRepo,
  useSources,
  type Override,
} from '../data/client'
import type { Payloads } from '../data/contracts'
import { langOf, rel, shortId } from '../utils/browser'
import {
  Avatar,
  Banner,
  Copy,
  Empty,
  Link,
  ModalView,
  Panel,
  Provenance,
  QueryState,
  ReceiptBadge,
  Segments,
  Spinner,
  Tip,
} from './base'
import { go, useApp, type Locale } from './context'
import { t } from './messages'
import { AccountList, AlertButton, Alerts, pages, SetupItems, ThemeButton, ZoneList } from './Shell'

type Option = {
  title: string
  detail?: string
  go: () => void
  icon: LucideIcon
  group: string
  search?: string
}
function score(query: string, text: string) {
  const haystack = text.toLocaleLowerCase()
  if (!query || haystack.includes(query)) return 2
  let idx = -1
  return Array.from(query).every((c) => (idx = haystack.indexOf(c, idx + 1)) !== -1) ? 1 : 0
}
function Palette({ anchorsOnly = false }: { anchorsOnly?: boolean }) {
  const a = useApp(),
    { zone, theme } = a
  const history = useRepo('resolve'),
    cards = useRepo('cards'),
    proposals = useRepo('proposals'),
    observations = useRepo('observations')
  const [query, set] = useState(''),
    [index, select] = useState(0),
    box = useRef<HTMLInputElement>(null)
  useEffect(() => {
    box.current?.focus()
  }, [])
  useEffect(() => {
    document.getElementById('option-' + index)?.scrollIntoView({ block: 'nearest' })
  }, [index])
  const options = useMemo(() => {
    const results: Option[] = []
    const add = (
      group: string,
      title: string,
      icon: LucideIcon,
      fn: string | (() => void),
      detail?: string,
      search?: string,
    ) => results.push({ group, title, icon, go: typeof fn === 'string' ? () => go(fn) : fn, detail, search })
    if (!anchorsOnly) {
      pages.forEach((p) => add('Navigate', t(p.label), p.icon, p.path))
      const seen = new Set<string>()
      for (const r of history.data || []) {
        if (
          r.zone !== zone?.name ||
          (!query && seen.size > 3) ||
          (seen.has(r.text) &&
            (!query || !r.id.toLowerCase().includes(query.trim().toLowerCase().replace(/^#/, ''))))
        )
          continue
        seen.add(r.text)
        add('Recent resolutions', r.text, Mic, '/speak?id=' + r.id, shortId(r.id), r.id)
      }
      cards.data
        ?.filter((c) => c.zone === zone?.name)
        .forEach((c) => add('Cards', c.title, MapPinned, '/c/' + c.id, c.tier + ' · ' + shortId(c.id), c.id))
      proposals.data?.items
        .filter((p) => p.zone === zone?.name)
        .forEach((p) => add('Proposals', p.after.name, GitPullRequest, '/hub?tab=Proposals&id=' + p.id, p.id))
      add('Actions', 'New resolve', Mic, '/speak?new=1')
      add('Actions', 'Toggle theme', theme === 'dark' ? Sun : Moon, a.toggleTheme)
      if (a.demo) add('Actions', 'Toggle demo overlay', FlaskConical, a.toggleDemo)
      add('Actions', 'Copy current permalink', Link2, () => void a.copy(location.href))
      add('Actions', 'System Status', Activity, () => a.open('status'))
      add('Actions', 'Settings', Settings, () => a.open('settings'))
    }
    const anchors = observations.source === 'Live' ? observations.data : zone?.anchors
    anchors?.forEach((p) =>
      add(
        'Anchors',
        p.name,
        Landmark,
        () => {
          if (anchorsOnly) window.dispatchEvent(new CustomEvent('pm-anchor', { detail: p }))
          else go('/speak?anchor=' + encodeURIComponent(p.name))
        },
        p.status,
        p.aliases.join(' '),
      ),
    )
    const q = query.trim().toLocaleLowerCase().replace(/^#/, '')
    return results
      .map((row) => ({ row, score: score(q, [row.title, row.detail, row.search].join(' ')) }))
      .filter((r) => r.score)
      .sort((a, b) => b.score - a.score)
      .map((r) => r.row)
      .slice(0, 45)
  }, [query, zone, theme, anchorsOnly, history, cards, proposals, observations, a])
  const choose = (opt?: Option) => {
    if (opt) {
      a.open()
      opt.go()
    }
  }
  return (
    <ModalView
      title={anchorsOnly ? 'Search public landmarks' : 'Search PataMesh'}
      className="command"
      onClose={() => a.open()}
    >
      <div className="command-input">
        <Search size={20} />
        <input
          ref={box}
          aria-label={t('Search')}
          aria-controls="command-list"
          role="combobox"
          aria-expanded="true"
          aria-activedescendant={options.length ? 'option-' + index : undefined}
          value={query}
          placeholder={anchorsOnly ? 'Name or alias' : 'Search resolutions, cards, landmarks, proposals...'}
          onChange={(e) => {
            set(e.target.value)
            select(0)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              select((index + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % (options.length || 1))
            }
            if (e.key === 'Enter') choose(options[index])
          }}
        />
        <kbd>{t('Esc')}</kbd>
      </div>
      <div className="command-results" role="listbox" id="command-list" aria-label={t('Results')}>
        {options.map((o, i) => (
          <div key={o.group + i} role="presentation">
            {options[i - 1]?.group !== o.group && <div className="micro">{o.group}</div>}
            <button
              role="option"
              id={'option-' + i}
              aria-selected={i === index}
              tabIndex={-1}
              className={'menu-row ' + (i === index ? 'selected' : '')}
              onMouseMove={() => select(i)}
              onClick={() => choose(o)}
            >
              <o.icon />
              <span className="grow" lang={langOf(o.title)}>
                {o.title}
              </span>
              {o.detail && <small className="mono">{o.detail}</small>}
              {i === index && <CornerDownLeft size={16} />}
            </button>
          </div>
        ))}
        {!options.length && <Empty title={t('No matches')} text="Try an ID or a different landmark name." />}
      </div>
      <div className="between px-1 py-2">
        <small>{t('Arrow keys to navigate · Enter to select')}</small>
        <Provenance source={anchorsOnly ? observations.source : history.source} />
      </div>
    </ModalView>
  )
}
function Integration({ item }: { item: Payloads['sponsors'][number] }) {
  const repo = useRepo('sponsors'),
    speech = useRepo('speech')
  const isDemo = repo.source === 'Demo data',
    isPrune = item.name.startsWith('Prune'),
    isTeamski = item.name.startsWith('Teamski')
  const Icon = isTeamski
    ? Users
    : isPrune
      ? ShieldCheck
      : item.name.includes('TTS')
        ? Volume2
        : item.name.includes('STT')
          ? Mic
          : Activity
  const source =
    item.state === 'Recorded Replay'
      ? 'Recorded Replay'
      : isDemo
        ? 'Demo data'
        : item.state === 'Live'
          ? 'Live'
          : 'Unavailable'
  return (
    <Panel title={item.name} icon={Icon} source={source} className="stack !gap-2">
      <div className="between">
        <span className="chip">{item.state}</span>
        {item.receipt && <ReceiptBadge state={item.receipt.state} />}
      </div>
      <p className="small-text">{item.role}</p>
      <dl className="status-details">
        {Object.entries(item.details).map(([key, value]) => (
          <div className="contents" key={key}>
            <dt>{key}</dt>
            <dd>
              {(isDemo && /credit|quota|balance|cap|cost/i.test(key) && typeof value === 'number'
                ? null
                : value) ?? '\u2014'}
            </dd>
          </div>
        ))}
        {item.hash && (
          <>
            <dt>{t('Checkpoint hash')}</dt>
            <dd className="row">
              <code>{item.hash.slice(0, 8)}</code>
              <Copy value={item.hash} />
            </dd>
          </>
        )}
      </dl>
      {isPrune && (
        <div className="between">
          <span>{t('Semantic cache')}</span>
          <Tip text="Nearby phrases may reverse a direction. Semantic caching is disabled to keep requests independent.">
            <span className="chip">
              <LockKeyhole /> {t('OFF (by design)')}
            </span>
          </Tip>
        </div>
      )}
      {item.tools?.slice(0, 3).map((event) => (
        <div key={event.timestamp} className="between text-xs">
          <code>{event.tool}</code>
          <span>{rel(event.timestamp)}</span>
        </div>
      ))}
      {isTeamski && item.state !== 'Live' && (
        <Link href="/hub" className="text-link">
          {t('Fallback: investigating in /hub')}
          <ArrowUpRight size={15} />
        </Link>
      )}
      {item.name.includes('STT') && speech.data && (
        <Banner>
          {t('Audio is sent to')} {speech.data.provider}{' '}
          {t('to produce a transcript. Prefer not to? Use typed input.')}
        </Banner>
      )}
    </Panel>
  )
}
function SourceList({ testing = false }: { testing?: boolean }) {
  const sources = useSources()
  const [, force] = useState(0)
  return (
    <div className="text-sm">
      {sources.map((q) => (
        <div key={q.key} className="setting-row">
          <span className="capitalize">{q.key}</span>
          <Provenance source={q.source} updated={q.updated} />
          {testing && import.meta.env.DEV && (
            <select
              aria-label={'Source for ' + q.key}
              value={overrides[q.key] || 'auto'}
              onChange={(e) => {
                setOverride(q.key, e.target.value as Override)
                force((v) => v + 1)
              }}
            >
              <option value="auto">{t('Auto')}</option>
              <option value="demo">{t('Demo')}</option>
              <option value="live">{t('Live')}</option>
            </select>
          )}
        </div>
      ))}
    </div>
  )
}
function SystemDrawer() {
  const { open, rollup } = useApp(),
    q = useRepo('sponsors'),
    [busy, set] = useState(false)
  return (
    <ModalView drawer className="system-drawer" title={t('System Status')} onClose={() => open()}>
      <div className="stack">
        <div className="between">
          <strong>{rollup}</strong>
          <button
            className="btn small outline"
            disabled={busy}
            onClick={async () => {
              set(true)
              await checkSources()
              set(false)
            }}
          >
            {busy ? <Spinner /> : <Activity />}
            {t('Check sources')}
          </button>
        </div>
        <details>
          <summary>{t('Data sources')}</summary>
          <p className="small-text">
            {t('Connect backend URLs in patamesh.json. Healthy endpoints replace demo data automatically.')}
          </p>
          <SourceList />
        </details>
        <QueryState query={q} retry={() => void refresh('sponsors')} />
        {q.data?.map((s) => (
          <Integration key={s.name} item={s} />
        ))}
        <button className="btn outline" onClick={() => open('settings')}>
          <Settings />
          {t('Settings')}
        </button>
      </div>
    </ModalView>
  )
}
export function Overlays({ draft }: { draft: ReactNode }) {
  const a = useApp(),
    { modal, open, locale, setLocale, user, theme, layout } = a
  const close = () => open()
  if (modal === 'palette' || modal === 'anchors') return <Palette anchorsOnly={modal === 'anchors'} />
  if (modal === 'status') return <SystemDrawer />
  if (modal === 'draft') return <>{draft}</>
  if (modal === 'settings')
    return (
      <ModalView title={t('Settings')} onClose={close}>
        <div className="stack !gap-2">
          <div className="setting-row">
            <span>{t('Theme')}</span>
            <Segments
              label={t('Theme')}
              items={['Light', 'Dark']}
              icons={[Sun, Moon]}
              value={theme === 'dark' ? 'Dark' : 'Light'}
              onChange={(v) => {
                if (v.toLowerCase() !== theme) a.toggleTheme()
              }}
            />
          </div>
          <label className="setting-row">
            <span>{t('Language')}</span>
            <select
              aria-label={t('Language')}
              value={locale}
              onChange={(e) => setLocale(e.target.value as Locale)}
            >
              <option value="en">{t('English')}</option>
              <option lang="hi" value="hi">
                हिन्दी
              </option>
              <option lang="or" value="or">
                ଓଡ଼ିଆ
              </option>
            </select>
          </label>
          <div className="setting-row">
            <span>{t('Layout')}</span>
            <Segments
              label={t('Layout')}
              items={['Sidebar', 'Top pills']}
              value={layout}
              onChange={a.setLayout}
            />
          </div>
          <small>{t('Top pills are available on screens 1536 px and wider.')}</small>
          <details>
            <summary>{t('Data sources')}</summary>
            <SourceList testing />
          </details>
          <button className="menu-row" onClick={() => open('account')}>
            <UserRound />
            {t('Account')}
            <ChevronRight className="ml-auto" />
          </button>
          <button className="menu-row" onClick={() => open('help')}>
            <Info />
            {t('Keyboard shortcuts')}
            <kbd className="ml-auto">?</kbd>
          </button>
          <button className="btn primary" onClick={close}>
            {t('Save settings')}
          </button>
        </div>
      </ModalView>
    )
  if (modal === 'account')
    return (
      <ModalView title={t('Account')} onClose={close}>
        <AccountList />
      </ModalView>
    )
  if (modal === 'more')
    return (
      <ModalView title={t('More')} onClose={close}>
        <div className="between mb-3">
          <button className="row" onClick={() => open('account')}>
            {user ? (
              <>
                <Avatar name={user.name} index={1} />
                <strong>{user.name}</strong>
              </>
            ) : (
              <>
                <LogIn />
                {t('Sign in')}
              </>
            )}
          </button>
          <div className="row">
            <ThemeButton />
            <AlertButton />
          </div>
        </div>
        <Link className="menu-row" href="/">
          <PanelLeft />
          {t('Overview')}
        </Link>
        <SetupItems />
      </ModalView>
    )
  if (modal === 'alerts')
    return (
      <ModalView title={t('Activity')} onClose={close}>
        <Alerts />
      </ModalView>
    )
  if (modal === 'zone')
    return (
      <ModalView title={t('Coverage Zone')} onClose={close}>
        <ZoneList />
      </ModalView>
    )
  if (modal === 'help')
    return (
      <ModalView title={t('Keyboard shortcuts')} onClose={close}>
        {[
          ['Search and navigate', 'Ctrl / Cmd + K'],
          ['Confirm & Resolve', 'Ctrl / Cmd + Enter'],
          ['Move between tabs', 'Left / Right'],
          ['Close dialog', 'Esc'],
          ['Keyboard shortcuts', '?'],
        ].map(([key, code]) => (
          <div className="setting-row" key={key}>
            {key}
            <kbd>{code}</kbd>
          </div>
        ))}
      </ModalView>
    )
  if (modal === 'logout')
    return (
      <ModalView title={t('Log out')} onClose={close}>
        <div className="stack">
          <p>
            {t('Log out of PataMesh')}
            {user ? ' as ' + user.name : ''}?
          </p>
          <div className="row justify-end">
            <button className="btn outline" onClick={close}>
              {t('Cancel')}
            </button>
            <button className="btn danger" onClick={a.signOut}>
              {t('Log out')}
            </button>
          </div>
        </div>
      </ModalView>
    )
  if (modal === 'signIn')
    return (
      <ModalView title={t('Sign in to PataMesh')} onClose={close}>
        <div className="stack">
          <Banner icon={KeyRound}>{t('First-party sign-in is required for approval.')}</Banner>
          {a.demo ? (
            <button className="btn primary" onClick={a.signIn}>
              <Check />
              {t('Sign in (demo)')}
            </button>
          ) : config.signInUrl ? (
            <button className="btn primary" onClick={a.signIn}>
              {t('Continue to sign in')}
            </button>
          ) : (
            <span>{t('Sign-in is not configured.')}</span>
          )}
        </div>
      </ModalView>
    )
  return null
}
