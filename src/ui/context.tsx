import { createContext, useContext, useEffect, useSyncExternalStore } from 'react'
import type { Anchor, Gap, Identity, Position, Source, Zone } from '../data/contracts'

export type Modal =
  | 'status'
  | 'settings'
  | 'palette'
  | 'help'
  | 'more'
  | 'draft'
  | 'anchors'
  | 'account'
  | 'logout'
  | 'signIn'
  | 'alerts'
  | 'zone'
export type DraftStart = { gap?: Gap; name?: string; anchor?: Anchor; point?: Position; source?: Source }
export type Notice = { text: string; type?: 'success' | 'error' | 'info'; action?: string; run?: () => void }
export type Locale = 'en' | 'hi' | 'or'
export type ShellState = {
  path: string
  params: URLSearchParams
  modal?: Modal
  open: (modal?: Modal) => void
  draft: (start?: DraftStart) => void
  notify: (notice: Notice | string) => void
  theme: 'light' | 'dark'
  toggleTheme: () => void
  locale: Locale
  setLocale: (lang: Locale) => void
  layout: string
  setLayout: (layout: string) => void
  zone?: Zone
  selectZone: (z: string) => void
  user?: Identity
  signOut: () => void
  signIn: () => void
  switchRole: (role: Identity['role']) => void
  mobile: boolean
  online: boolean
  demo: boolean
  showDemo: boolean
  toggleDemo: () => void
  rollup: string
  copy: (text: string) => Promise<void>
}
export const ShellContext = createContext<ShellState>(null!)
export const useApp = () => useContext(ShellContext)

const locationSnapshot = () => location.pathname + location.search
const subscribe = (fn: () => void) => {
  window.addEventListener('popstate', fn)
  return () => window.removeEventListener('popstate', fn)
}
export function useLocation() {
  const url = useSyncExternalStore(subscribe, locationSnapshot)
  const [path, q] = url.split('?')
  return { path: path.replace(/\/$/, '') || '/', params: new URLSearchParams(q) }
}
export function go(url: string, state: Record<string, unknown> = {}, replace = false) {
  if (!/^\/(?!\/)/.test(url)) return
  history[replace ? 'replaceState' : 'pushState']({ ...state, fromApp: true }, '', url)
  window.dispatchEvent(new PopStateEvent('popstate'))
}
export function param(changes: Record<string, string | undefined>, replace = false) {
  const params = new URLSearchParams(location.search)
  for (const [key, val] of Object.entries(changes)) {
    if (val) params.set(key, val)
    else params.delete(key)
  }
  go(location.pathname + (params.size ? '?' + params : ''), {}, replace)
}
export function useShortcut(key: string, fn: () => void, withMod = false) {
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (!withMod && (e.target as Element)?.closest?.('input,textarea,select,[contenteditable]')) return
      if (e.key.toLowerCase() === key && (!withMod || e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        fn()
      }
    }
    window.addEventListener('keydown', handle)
    return () => window.removeEventListener('keydown', handle)
  }, [key, fn, withMod])
}
