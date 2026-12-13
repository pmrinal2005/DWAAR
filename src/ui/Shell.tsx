import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Activity,
  Bell,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  FlaskConical,
  GitBranch,
  LayoutDashboard,
  LogIn,
  LogOut,
  MapPin,
  MapPinned,
  Mic,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Radar,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  UserRound,
  WifiOff,
  X,
  type LucideIcon,
} from 'lucide-react'
import { useRepo, setDemo, send, refresh } from '../data/client'
import { responseSchemas, roles } from '../data/contracts'
import { Avatar, Banner, Empty, IconButton, Link, Popover, Provenance, QueryState } from './base'
import { useApp, go, type Notice } from './context'
import { t } from './messages'
import { errorText, formatDate, rel, useMedia, usePreference } from '../utils/browser'

export const pages = [
  { path: '/', label: 'Overview', icon: LayoutDashboard, short: 'Overview' },
  { path: '/speak', label: 'Speak & Resolve', icon: Mic, short: 'Speak' },
  { path: '/c', label: 'Drop Cards', icon: MapPinned, short: 'Cards' },
  { path: '/hub', label: 'Hub & Triage', icon: Radar, short: 'Hub' },
  { path: '/trust', label: 'Proof & Trust', icon: ShieldCheck, short: 'Trust' },
]
const pageIndex = (path: string) =>
  Math.max(
    0,
    pages.findIndex((p) => p.path === path || path.startsWith(p.path + '/')),
  )
export function pageName(path: string) {
  return path.startsWith('/c/')
    ? 'Drop Card'
    : path.startsWith('/hub/approve/')
      ? 'Proposal review'
      : pages[pageIndex(path)].label
}
function usePending() {
  const q = useRepo('proposals'),
    { zone } = useApp()
  return q.data?.items.filter((p) => p.state === 'pending' && p.zone === zone?.name).length
}
function Count({ count }: { count?: number }) {
  return count ? <span className="red-count">{count}</span> : null
}
function Brand() {
  return (
    <Link href="/" className="brand" aria-label={t('PataMesh overview')}>
      <img src="/pin.svg" width="35" height="38" alt="" />
      <span>PataMesh</span>
    </Link>
  )
}
function PageNav({ pills = false }: { pills?: boolean }) {
  const { path } = useApp(),
    pending = usePending(),
    index = pageIndex(path)
  return (
    <nav className={pills ? 'pills-nav' : 'page-nav'} aria-label={t('Main navigation')}>
      {!pills && <span className="nav-highlight" style={{ transform: `translateY(${index * 52}px)` }} />}
      {pages.map(({ icon: Icon, label, path: to }, i) => (
        <Link
          key={to}
          href={to}
          className="nav-item"
          aria-current={index === i ? 'page' : undefined}
          title={t(label)}
          aria-label={t(label)}
        >
          <Icon />
          <span>{t(label)}</span>
          {i === 3 && <Count count={pending} />}
        </Link>
      ))}
    </nav>
  )
}
export function SetupItems() {
  const { open, user } = useApp(),
    sponsor = useRepo('sponsors')
  const live = sponsor.source === 'Live' && sponsor.data?.every((s) => s.state === 'Live')
  return (
    <div className="setup-items">
      <button
        className="nav-item"
        title={t('System Status')}
        aria-label={t('System Status')}
        onClick={() => open('status')}
      >
        <Activity />
        <span>{t('System Status')}</span>
        <i
          title={live ? 'Live' : 'Not all integrations are live'}
          className={'health-dot ' + (live ? 'healthy' : '')}
        />
      </button>
      <button
        className="nav-item"
        title={t('Settings')}
        aria-label={t('Settings')}
        onClick={() => open('settings')}
      >
        <Settings />
        <span>{t('Settings')}</span>
      </button>
      <button
        className="nav-item"
        title={user ? 'Log out' : 'Sign in'}
        aria-label={user ? 'Log out' : 'Sign in'}
        onClick={() => open(user ? 'logout' : 'signIn')}
      >
        {user ? <LogOut /> : <LogIn />}
        <span>{t(user ? 'Log out' : 'Sign in')}</span>
      </button>
    </div>
  )
}
function Sidebar({ collapsed, toggle }: { collapsed: boolean; toggle: () => void }) {
  const g = useRepo('graph'),
    { zone, open } = useApp(),
    rail = useMedia('(max-width:1279px)')
  const [expanded, setExpanded] = useState(false)
  const [hover, setHover] = useState(false)
  useEffect(() => {
    setExpanded(false)
    setHover(false)
  }, [collapsed, rail])
  return (
    <div className="sidebar-space">
      <aside
        className={'sidebar ' + ((rail || collapsed) && !(hover || expanded) ? 'narrow' : '')}
        onMouseEnter={() => {
          if ((rail || collapsed) && matchMedia('(hover:hover)').matches) setHover(true)
        }}
        onMouseLeave={() => setHover(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setExpanded(false)
            setHover(false)
          }
        }}
      >
        <div className="brand-row">
          <Brand />
          <IconButton
            label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            size={18}
            icon={collapsed ? PanelLeftOpen : PanelLeftClose}
            className="tiny"
            onClick={
              rail
                ? () => {
                    setExpanded(false)
                    setHover(false)
                  }
                : toggle
            }
          />
        </div>
        <div className="side-content">
          <div>
            <div className="micro side-label">{t('Menu')}</div>
            <PageNav />
          </div>
          <div className="setup-group">
            <div className="micro side-label">{t('Set up')}</div>
            <SetupItems />
            <button className="zone-summary" onClick={() => open('zone')} title={zone?.crs}>
              <div className="between">
                <strong>
                  <MapPin size={16} />
                  {zone?.name || 'Coverage zone'}
                </strong>
                <ChevronRight size={15} />
              </div>
              {g.data ? (
                <>
                  <div className="zone-revision">
                    <GitBranch size={14} />
                    {t('Graph rev')} {g.data.graph_revision}
                  </div>
                  <div className="zone-time">{formatDate(g.data.as_of, true)}</div>
                </>
              ) : (
                <span>{t('Unavailable')}</span>
              )}
              <img src="/assets/zone.webp" alt="" width={220} height={94} />
              <span className="sr-only">{g.source}</span>
            </button>
          </div>
        </div>
        {(collapsed || rail) && (
          <IconButton
            label={t('Expand sidebar')}
            icon={ChevronRight}
            className="rail-expand"
            onClick={rail ? () => setExpanded(!expanded) : toggle}
          />
        )}
      </aside>
      {expanded && (
        <button className="rail-curtain" aria-label={t('Close sidebar')} onClick={() => setExpanded(false)} />
      )}
    </div>
  )
}
export function ZoneList() {
  const { zone, selectZone } = useApp(),
    q = useRepo('graph')
  return (
    <div className="zone-list">
      <div className="between p-2">
        <h4>{t('Coverage Zone')}</h4>
        <Provenance source={q.source} />
      </div>
      <QueryState query={q} retry={() => void refresh('graph')} />
      {q.data?.coverage_zones.map((z) => (
        <button
          key={z.name}
          onClick={() => selectZone(z.name)}
          className={'menu-row ' + (zone?.name === z.name ? 'selected' : '')}
        >
          <MapPin />
          <span className="grow">
            {z.name}
            <small className="block">
              {z.crs} · {z.precision_m} {t('m precision')}
            </small>
          </span>
          {zone?.name === z.name && <Check />}
        </button>
      ))}
    </div>
  )
}
export function ZonePill() {
  const { zone } = useApp()
  return (
    <Popover
      className="zone-pick"
      buttonClass="zone-pill"
      label={t('Choose coverage zone')}
      align="left"
      trigger={
        <>
          <MapPin size={17} />
          <span title={zone && `${zone.crs} · ${zone.precision_m} m precision`}>
            {zone?.name || 'Coverage zone'}
          </span>
          <ChevronDown size={14} />
        </>
      }
    >
      <ZoneList />
    </Popover>
  )
}
function HeaderChips() {
  const { rollup, open, mobile } = useApp(),
    q = useRepo('graph')
  return (
    <div className="header-chips">
      <ZonePill />
      <Popover
        key={q.data?.graph_revision}
        buttonClass={'revision-pill ' + (q.version > 1 ? 'flash' : '')}
        label={t('Graph revision')}
        align={mobile ? 'left' : 'right'}
        trigger={
          <>
            <GitBranch size={16} />
            {t('rev')} {q.data?.graph_revision ?? '\u2014'}
          </>
        }
      >
        <div className="stack p-2.5 text-sm max-w-60">
          <div className="between">
            <strong>{t('Graph revision')}</strong>
            <Provenance source={q.source} />
          </div>
          {q.data && (
            <>
              <span>{q.data.change}</span>
              <small>
                {t('As of')} {formatDate(q.data.as_of, true)}
              </small>
            </>
          )}
        </div>
      </Popover>
      <button
        className="rollup"
        onClick={() => open('status')}
        title={t('Source health')}
        aria-label={rollup + ', open System Status'}
      >
        <i className={'dot ' + (!rollup.startsWith('0/') ? 'green' : '')} />
        {rollup}
      </button>
    </div>
  )
}
export function ThemeButton() {
  const { theme, toggleTheme } = useApp()
  return (
    <IconButton
      label={'Switch to ' + (theme === 'dark' ? 'light' : 'dark') + ' theme'}
      onClick={toggleTheme}
      className="theme-btn"
      size={20}
      icon={theme === 'dark' ? Sun : Moon}
    />
  )
}
export function AccountList() {
  const { user, open, demo, switchRole } = useApp(),
    g = useRepo('graph')
  return (
    <div className="account-list">
      {user && (
        <div className="row p-2.5">
          <Avatar name={user.name} index={1} />
          <div className="grow">
            <strong>{user.name}</strong>
            <div className="small-text">{user.role}</div>
          </div>
          <Provenance source={g.source} />
        </div>
      )}
      {demo && user && (
        <>
          <div className="micro p-2">{t('Switch role (demo)')}</div>
          {roles.map((role) => (
            <button
              key={role}
              className={'menu-row ' + (role === user.role ? 'selected' : '')}
              onClick={() => switchRole(role)}
            >
              <UserRound />
              {role}
              {role === user.role && <Check className="ml-auto" />}
            </button>
          ))}
        </>
      )}
      <div className="hairline" />
      <button className="menu-row" onClick={() => open('settings')}>
        <Settings />
        {t('Settings')}
      </button>
      <button className="menu-row" onClick={() => open(user ? 'logout' : 'signIn')}>
        {user ? <LogOut /> : <LogIn />}
        {t(user ? 'Log out' : 'Sign in')}
      </button>
    </div>
  )
}
const alertIcons: Record<string, LucideIcon> = {
  proposal: Radar,
  graph: GitBranch,
  card: MapPinned,
  integration: Activity,
  clarification: Mic,
}
export function Alerts() {
  const q = useRepo('notifications'),
    { notify } = useApp()
  const read = async (id?: string) => {
    if (!q.data) return
    try {
      if (q.source === 'Demo data')
        setDemo(
          'notifications',
          q.data.map((n) => (!id || n.id === id ? { ...n, read: true } : n)),
        )
      else {
        await send('notifications', 'notifications/read', { id }, responseSchemas.ack, () => null)
        void refresh('notifications')
      }
    } catch (e) {
      notify({ text: errorText(e), type: 'error' })
    }
  }
  return (
    <div data-repo="notifications" className="alerts">
      <div className="between p-2">
        <h3>{t('Notifications')}</h3>
        <Provenance source={q.source} />
      </div>
      <QueryState query={q} retry={() => void refresh('notifications')} />
      {Object.entries(alertIcons).map(([type, Icon]) => {
        const rows = q.data?.filter((x) => x.type === type)
        return rows?.length ? (
          <div key={type}>
            <div className="micro px-2 pt-2">{type}</div>
            {rows.map((x) => (
              <Link key={x.id} href={x.href} className="menu-row" onClick={() => void read(x.id)}>
                <Icon />
                <span className="grow">
                  {x.text}
                  <small className="block">{rel(x.timestamp)}</small>
                </span>
                {!x.read && <i className="dot blue" />}
              </Link>
            ))}
          </div>
        ) : null
      })}
      {q.data?.length === 0 && <Empty title={t('No notifications')} icon={Bell} />}
      {q.data?.some((n) => !n.read) && (
        <button className="text-link text-sm m-2" onClick={() => void read()}>
          {t('Mark all as read')}
        </button>
      )}
    </div>
  )
}
export function AlertButton() {
  const q = useRepo('notifications'),
    n = q.data?.filter((x) => !x.read).length || 0,
    { mobile, open } = useApp()
  const trigger = (
    <>
      <Bell size={21} />
      <Count count={n} />
    </>
  )
  return mobile ? (
    <IconButton label={t('Notifications')} onClick={() => open('alerts')}>
      {trigger}
    </IconButton>
  ) : (
    <Popover label={`Notifications, ${n} unread`} buttonClass="icon-btn bell" trigger={trigger}>
      <Alerts />
    </Popover>
  )
}
function TopBar({ pills }: { pills: boolean }) {
  const { mobile, path, user, open } = useApp(),
    tablet = useMedia('(max-width:1279px)')
  const search = () => open('palette')
  if (mobile)
    return (
      <header className="phone-bar">
        <div className="between">
          {path === '/' ? (
            <img src="/pin.svg" width={32} alt="PataMesh" />
          ) : (
            <IconButton
              label={t('Back')}
              icon={ChevronLeft}
              className="box"
              onClick={() =>
                history.state?.fromApp ? history.back() : go(path.startsWith('/hub/') ? '/hub' : '/')
              }
            />
          )}
          <h1>{t(pageName(path))}</h1>
          <IconButton label={t('Search')} className="box" icon={Search} onClick={search} />
        </div>
        <HeaderChips />
      </header>
    )
  return (
    <header className="top-bar">
      {pills && (
        <>
          <Brand />
          <PageNav pills />
        </>
      )}
      {tablet || pills ? (
        <IconButton className="box" label={t('Search')} icon={Search} onClick={search} />
      ) : (
        <button
          className="search-global"
          aria-label={t('Global search')}
          onClick={search}
          onFocus={(e) => {
            if (e.currentTarget.matches(':focus-visible')) search()
          }}
        >
          <Search size={19} />
          <span>{t('Search anything...')}</span>
          <kbd>
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M5 5H3a2 2 0 1 1 2-2v10a2 2 0 1 1-2-2h10a2 2 0 1 1-2 2V3a2 2 0 1 1 2 2Z" />
            </svg>
            K
          </kbd>
        </button>
      )}
      <div className="grow" />
      <HeaderChips />
      <span className="bar-divider" />
      <div className="row bar-actions">
        <ThemeButton />
        <AlertButton />
      </div>
      <span className="bar-divider" />
      <Popover
        className="user-pop"
        buttonClass="user-trigger"
        trigger={
          <>
            {user ? <Avatar name={user.name} index={1} /> : <UserRound />}
            <span className="user-name">
              {user?.name || 'Sign in'}
              {user && <small>{user.role}</small>}
            </span>
            <ChevronDown size={15} />
          </>
        }
        label={t('User menu')}
      >
        <AccountList />
      </Popover>
    </header>
  )
}
export function MobileTabs({ hidden = false }: { hidden?: boolean }) {
  const { open, path, modal } = useApp()
  return (
    <nav className={'mobile-tabs glass ' + (hidden ? 'hidden-nav' : '')} aria-label={t('Main navigation')}>
      {pages.slice(1).map(({ path: to, icon: Icon, short }) => (
        <Link href={to} key={to} aria-current={path.startsWith(to) ? 'page' : undefined}>
          <Icon />
          {t(short)}
        </Link>
      ))}
      <button aria-current={path === '/' || modal === 'more' ? 'page' : undefined} onClick={() => open('more')}>
        <Ellipsis />
        {t('More')}
      </button>
    </nav>
  )
}
export function Toast({ notice, onClose }: { notice: Notice; onClose: () => void }) {
  const Icon = notice.type === 'error' ? X : notice.type === 'info' ? FlaskConical : Check
  return (
    <div className="toast" role="status">
      <Icon size={19} />
      <span>{notice.text}</span>
      {notice.action && <button onClick={notice.run}>{notice.action}</button>}
      <IconButton label={t('Dismiss')} icon={X} className="tiny" onClick={onClose} />
    </div>
  )
}
export default function AppShell({ children }: { children: ReactNode }) {
  const { mobile, layout, path, online } = useApp(),
    desktop = useMedia('(min-width:1280px)'),
    wide = useMedia('(min-width:1536px)')
  const [collapsed, setCollapsed] = usePreference('collapsed', false),
    [hidden, setHidden] = useState(false),
    scroll = useRef(0),
    main = useRef<HTMLElement>(null)
  const pills = layout === 'Top pills' && wide,
    card = path.startsWith('/c/') && mobile
  useEffect(() => {
    setHidden(false)
    main.current?.scrollTo(0, 0)
    scroll.current = 0
    document.title = `${pageName(path)} | PataMesh`
  }, [path])
  return (
    <div
      className={
        'app-shell ' +
        (desktop && collapsed ? 'collapsed ' : '') +
        (pills ? 'top-layout ' : '') +
        (card ? 'phone-card' : '')
      }
    >
      <a className="skip" href="#main">
        {t('Skip to content')}
      </a>
      {!mobile && !pills && <Sidebar collapsed={collapsed} toggle={() => setCollapsed(!collapsed)} />}
      <div className="workspace">
        {!card && <TopBar pills={pills} />}
        {!online && !path.startsWith('/c/') && (
          <Banner kind="warn" icon={WifiOff}>
            {t("You're offline. Showing saved cards only.")} <Link href="/c">{t('Open Drop Cards')}</Link>
          </Banner>
        )}
        <main
          id="main"
          ref={main}
          tabIndex={-1}
          onScroll={(e) => {
            const y = e.currentTarget.scrollTop
            if (mobile && Math.abs(y - scroll.current) > 8) {
              setHidden(y > 78 && y > scroll.current)
              scroll.current = y
            }
          }}
        >
          {children}
        </main>
      </div>
      {mobile && !card && <MobileTabs hidden={hidden} />}
    </div>
  )
}
