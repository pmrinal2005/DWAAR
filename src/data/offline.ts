import { useEffect, useState } from 'react'
import { cardSchema, type Card, type Source, validate } from './contracts'

export type Saved = { card: Card; source: Source; savedAt: string }
interface InstallEvent extends Event {
  prompt: () => Promise<void>
}
let install: InstallEvent | undefined
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  install = e as InstallEvent
  window.dispatchEvent(new Event('pm-install'))
})
export function useInstall() {
  const [event, set] = useState(install)
  useEffect(() => {
    const sync = () => set(install)
    window.addEventListener('pm-install', sync)
    return () => window.removeEventListener('pm-install', sync)
  }, [])
  return event
    ? async (accept: boolean) => {
        if (accept) await event.prompt()
        install = undefined
        set(undefined)
      }
    : undefined
}
const support = 'serviceWorker' in navigator && window.isSecureContext
const ready = support
  ? navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then(() => navigator.serviceWorker.ready)
      .catch(() => null)
  : Promise.resolve(null)

type WorkerResponse = { list?: Saved[]; saved?: Saved; progress?: number; error?: string }
async function message(request: object, onProgress?: (p: number) => void) {
  const registration = await Promise.race([
    ready,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000)),
  ])
  const worker = registration?.active
  if (!worker) throw Error('Storage blocked or Service Worker unavailable. Use HTTPS and allow site storage.')
  return new Promise<WorkerResponse>((resolve, reject) => {
    const channel = new MessageChannel()
    const timer = setTimeout(() => {
      channel.port1.close()
      reject(Error('Offline storage did not respond.'))
    }, 60000)
    channel.port1.onmessage = ({ data }: { data: WorkerResponse }) => {
      if (data.progress !== undefined) {
        onProgress?.(data.progress)
        return
      }
      clearTimeout(timer)
      channel.port1.close()
      if (data.error) reject(Error(data.error))
      else resolve(data)
    }
    const modules = performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .filter(
        (url) =>
          url.startsWith(location.origin + '/') &&
          /^\/(src\/|@vite\/|@react-refresh|node_modules\/vite\/dist\/client\/|node_modules\/\.vite\/deps\/|modules\/)/.test(
            new URL(url).pathname,
          ),
      )
    worker.postMessage({ ...request, modules }, [channel.port2])
  })
}
export async function saveOffline(
  card: Card,
  source: Source,
  svg: string,
  onProgress: (value: number) => void,
) {
  const response = await message({ type: 'save', card, source, svg }, onProgress)
  if (response.saved?.card.id !== card.id) throw Error('Service Worker could not verify the saved copy.')
  window.dispatchEvent(new Event('saved-cards'))
  return response.saved
}
export function useSaved() {
  const [data, set] = useState<Saved[]>()
  useEffect(() => {
    let mounted = true
    function read() {
      void message({ type: 'list' })
        .then(({ list }) => {
          if (mounted) set((list || []).map((s) => ({ ...s, card: validate(cardSchema, s.card) })))
        })
        .catch(() => {
          if (mounted) set([])
        })
    }
    read()
    window.addEventListener('saved-cards', read)
    return () => {
      mounted = false
      window.removeEventListener('saved-cards', read)
    }
  }, [])
  return data
}
