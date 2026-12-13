import { useEffect, useState, useSyncExternalStore } from 'react'
import type { Lang } from '../data/contracts'

export function langOf(text: string): Lang {
  return /[\u0b00-\u0b7f]/.test(text)
    ? 'or'
    : /[\u0900-\u097f]/.test(text)
      ? 'hi'
      : /\b(ke|paas|peeche|mandir|se|gali|nahi|samne)\b/i.test(text)
        ? 'hi-Latn'
        : 'en'
}
export function rel(date: string | number, now = Date.now()) {
  const s = Math.max(0, Math.floor((now - new Date(date).getTime()) / 1000))
  return (
    (s < 60
      ? s + 's'
      : s < 3600
        ? Math.floor(s / 60) + 'm'
        : s < 86400
          ? Math.floor(s / 3600) + 'h'
          : Math.floor(s / 86400) + 'd') + ' ago'
  )
}
export const formatDate = (s: string, time = false) =>
  new Date(s).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(time ? { hour: '2-digit', minute: '2-digit' } : {}),
  })
export function ttl(s: string, now = Date.now()) {
  const sec = Math.max(0, Math.floor((Date.parse(s) - now) / 1000))
  if (sec >= 86400) return `${Math.floor(sec / 86400)} d ${Math.floor((sec % 86400) / 3600)} h`
  if (sec >= 3600) return `${Math.floor(sec / 3600)} h ${Math.floor((sec % 3600) / 60)} m`
  return sec ? `${Math.floor(sec / 60)} m ${sec % 60} s` : 'Expired'
}
export const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
export const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong')
export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches
export function useMedia(query: string) {
  return useSyncExternalStore(
    (cb) => {
      const m = matchMedia(query)
      m.addEventListener('change', cb)
      return () => m.removeEventListener('change', cb)
    },
    () => matchMedia(query).matches,
  )
}
export function useNow(ms = 1000) {
  const [now, set] = useState(Date.now)
  useEffect(() => {
    const t = setInterval(() => set(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}
export function usePreference<T>(key: string, initial: T) {
  const [value, set] = useState<T>(() => {
    try {
      return JSON.parse(localStorage.getItem('pm-' + key) ?? 'null') ?? initial
    } catch {
      return initial
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem('pm-' + key, JSON.stringify(value))
    } catch {
      /* Session-only when storage is blocked. */
    }
  }, [key, value])
  return [value, set] as const
}
export function useOnline() {
  return useSyncExternalStore(
    (cb) => {
      window.addEventListener('online', cb)
      window.addEventListener('offline', cb)
      return () => {
        window.removeEventListener('online', cb)
        window.removeEventListener('offline', cb)
      }
    },
    () => navigator.onLine,
  )
}
const libraries = new Map<string, Promise<void>>()
export function loadScript(src: string) {
  if (!libraries.has(src))
    libraries.set(
      src,
      new Promise<void>((ok, fail) => {
        const script = document.createElement('script')
        script.src = src
        script.onload = () => ok()
        script.onerror = () => {
          libraries.delete(src)
          fail(Error('Could not load ' + src))
        }
        document.head.append(script)
      }),
    )
  return libraries.get(src)!
}
export const shortId = (id: string) => (id.length > 13 ? id.slice(0, 11) : id)
export const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase()
export function download(name: string, data: Blob) {
  const url = URL.createObjectURL(data),
    link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
