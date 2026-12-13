import { lazy, Suspense, useEffect, useState } from 'react'
import { WifiOff } from 'lucide-react'
import { checkSources, config, send, startData, useRepo, useSources } from './data/client'
import { responseSchemas, type Identity } from './data/contracts'
import {
  ShellContext,
  go,
  useLocation,
  useShortcut,
  type DraftStart,
  type Locale,
  type Modal,
  type Notice,
  type ShellState,
} from './ui/context'
import { applyLanguage } from './ui/messages'
import AppShell, { Toast } from './ui/Shell'
import { Overlays } from './ui/Overlays'
import { Empty, Link, Skeleton } from './ui/base'
import { errorText, useMedia, useOnline, usePreference } from './utils/browser'

const Overview = lazy(() => import('./pages/Overview'))
const Speak = lazy(() => import('./pages/Speak'))
const Hub = lazy(() => import('./pages/Hub'))
const Approval = lazy(() => import('./pages/Approval'))
const Cards = lazy(() => import('./pages/Cards'))
const DropCard = lazy(() => import('./pages/DropCard'))
const Trust = lazy(() => import('./pages/Trust'))
const Draft = lazy(() => import('./pages/Draft'))
startData()

function Route({ path, online }: Pick<ShellState, 'path' | 'online'>) {
  if (!online && !/^\/c(\/|$)/.test(path))
    return (
      <Empty icon={WifiOff} title="This dashboard needs a connection" text="Reconnect to see current results.">
        <Link href="/c" className="btn primary">
          Open saved cards
        </Link>
      </Empty>
    )
  if (path === '/') return <Overview />
  if (path === '/speak') return <Speak />
  if (path === '/c') return <Cards />
  if (path.startsWith('/c/')) return <DropCard key={path} />
  if (path === '/hub') return <Hub />
  if (path.startsWith('/hub/approve/')) return <Approval key={path} />
  if (path === '/trust') return <Trust />
  return (
    <Empty title="Page not found">
      <Link className="btn primary" href="/">
        Overview
      </Link>
    </Empty>
  )
}
export default function App() {
  const { path, params } = useLocation(),
    online = useOnline(),
    mobile = useMedia('(max-width:767px)')
  const [theme, setTheme] = usePreference<'light' | 'dark'>('theme', 'light')
  const [locale, setLocale] = usePreference<Locale>('locale', 'en'),
    [layout, setLayout] = usePreference('layout', 'Sidebar')
  const [zoneName, setZone] = usePreference('zone', ''),
    [role, setRole] = usePreference<Identity['role'] | null>('role', null)
  const [logout, setLogout] = usePreference('logout', false)
  const [showDemo, setShowDemo] = useState(true),
    [modal, open] = useState<Modal>(),
    [start, setStart] = useState<DraftStart>({})
  const [notice, setNotice] = useState<Notice>()
  const graph = useRepo('graph'),
    sources = useSources()
  const zones = graph.data?.coverage_zones,
    zone = zones?.find((z) => z.name === zoneName) || zones?.[0]
  const demo = graph.source === 'Demo data',
    rollup = `${sources.filter((q) => q.source === 'Live').length}/${sources.length} live`
  const user =
    graph.data?.user && !(demo && logout)
      ? { ...graph.data.user, role: demo && role ? role : graph.data.user.role }
      : undefined
  document.documentElement.dataset.theme = theme
  const [, rerender] = useState(0)
  useEffect(() => {
    void applyLanguage(locale)
      .then(() => rerender((n) => n + 1))
      .catch(() => setNotice({ text: 'Language catalog unavailable', type: 'error' }))
  }, [locale])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(undefined), 4500)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    const close = () => open(undefined)
    window.addEventListener('popstate', close)
    return () => window.removeEventListener('popstate', close)
  }, [])
  useShortcut('k', () => open(modal === 'palette' ? undefined : 'palette'), true)
  useShortcut('?', () => open('help'))
  const notify = (n: Notice | string) => setNotice(typeof n === 'string' ? { text: n } : n)
  const value: ShellState = {
    path,
    params,
    modal,
    open,
    notify,
    theme,
    layout,
    setLayout,
    locale,
    setLocale,
    zone,
    user,
    online,
    mobile,
    demo,
    showDemo: showDemo && sources.some((s) => s.source === 'Demo data'),
    rollup,
    selectZone: (name) => {
      if (zone?.name !== name) {
        setZone(name)
        go(path.startsWith('/hub/') ? '/hub' : path.startsWith('/c/') ? '/c' : path)
      }
      open(undefined)
    },
    toggleDemo: () => setShowDemo((v) => !v),
    toggleTheme: () => setTheme(theme === 'dark' ? 'light' : 'dark'),
    draft: (d = {}) => {
      setStart(d)
      open('draft')
    },
    switchRole: (r) => {
      setRole(r)
      open(undefined)
      notify('Demo role: ' + r)
    },
    signIn: () => {
      if (demo) {
        setLogout(false)
        open(undefined)
      } else if (config.signInUrl) {
        const url = new URL(config.signInUrl, location.origin)
        url.searchParams.set('return_to', location.pathname + location.search)
        location.assign(url)
      }
    },
    signOut: async () => {
      try {
        if (demo) setLogout(true)
        else {
          await send('graph', 'auth/logout', {}, responseSchemas.ack, () => null)
          await checkSources()
        }
        sessionStorage.removeItem('pm-consent')
        open(undefined)
        notify('Logged out')
      } catch (e) {
        notify({ text: errorText(e), type: 'error' })
      }
    },
    copy: async (text) => {
      try {
        await navigator.clipboard.writeText(text)
        notify('Copied to clipboard')
      } catch {
        window.prompt('Copy this value', text)
      }
    },
  }
  // Reset source-specific forms and selections on a source change, not on every cache update.
  const scope = path.startsWith('/hub')
    ? ['triage', 'proposals', 'gaps']
    : path === '/speak'
      ? ['resolve', 'speech']
      : path === '/trust'
        ? ['trust']
        : []
  const binding = sources
    .filter((s) => scope.includes(s.key))
    .map((s) => s.source)
    .join(':')
  return (
    <ShellContext.Provider value={value}>
      <AppShell>
        <Suspense
          fallback={
            <div className="page">
              <Skeleton height={136} />
              <Skeleton height={360} />
            </div>
          }
        >
          <Route key={binding} path={path} online={online} />
        </Suspense>
      </AppShell>
      <Suspense fallback={null}>
        <Overlays key={modal} draft={modal === 'draft' ? <Draft start={start} /> : null} />
      </Suspense>
      {notice && <Toast key={notice.text} notice={notice} onClose={() => setNotice(undefined)} />}
    </ShellContext.Provider>
  )
}
