import { t } from './messages'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, PanelLeftOpen } from 'lucide-react'
import { useMedia } from '../utils/browser'
import { IconButton } from './base'
import { useApp } from './context'

type Snap = 'peek' | 'half' | 'full'
export function Workbench({
  header,
  children,
  map,
  peek,
  selection,
  detail = false,
  className = '',
}: {
  header: ReactNode
  children: ReactNode
  map: ReactNode
  peek?: ReactNode
  selection?: string
  detail?: boolean
  className?: string
}) {
  const { mobile } = useApp(),
    overlay = useMedia(
      '(min-width:768px) and (max-width:1023px), (max-height:490px) and (orientation:landscape)',
    )
  const [snap, set] = useState<Snap>(detail ? 'full' : 'half'),
    [close, collapse] = useState(false)
  const body = useRef<HTMLDivElement>(null),
    start = useRef(0),
    drag = useRef(false)
  const sheet = mobile && !overlay
  useEffect(() => {
    set(detail && !className.includes('speak-work') ? 'full' : 'half')
    collapse(false)
    body.current?.scrollTo(0, 0)
  }, [selection, detail, className])
  function slide(direction: number) {
    const values: Snap[] = ['peek', 'half', 'full']
    set(values[Math.max(0, Math.min(2, values.indexOf(snap) + direction))])
  }
  return (
    <div className={'workbench ' + className + ' snap-' + snap + (close ? ' panel-closed' : '')}>
      {overlay && close && (
        <IconButton
          icon={PanelLeftOpen}
          className="show-panel box"
          label={t('Show panel')}
          onClick={() => collapse(false)}
        />
      )}
      <aside className={'work-panel ' + (sheet ? 'glass' : '')}>
        {overlay && (
          <IconButton
            className="hide-panel box"
            label={t('Hide panel')}
            icon={ChevronLeft}
            onClick={() => collapse(true)}
          />
        )}
        {sheet && (
          <button
            aria-label={`Panel ${snap}. Drag or tap to resize`}
            className="sheet-handle"
            aria-expanded={snap !== 'peek'}
            onKeyDown={(e) => {
              if (e.key.startsWith('Arrow')) {
                e.preventDefault()
                slide(e.key === 'ArrowUp' ? 1 : -1)
              }
            }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              start.current = e.clientY
              drag.current = false
            }}
            onPointerUp={(e) => {
              const delta = start.current - e.clientY
              if (Math.abs(delta) > 22) {
                slide(Math.sign(delta))
                drag.current = true
              }
            }}
            onClick={() => {
              if (!drag.current) set(snap === 'full' ? 'peek' : snap === 'half' ? 'full' : 'half')
              drag.current = false
            }}
          >
            <span />
          </button>
        )}
        {sheet && snap === 'peek' && (
          <div className="peek" onClick={() => set('half')}>
            {peek || <button className="btn outline w-full">{t('Show details')}</button>}
          </div>
        )}
        <header className="work-header" hidden={sheet && snap === 'peek'}>
          {header}
        </header>
        <div
          className="work-body"
          hidden={sheet && snap === 'peek'}
          ref={body}
          onFocus={(e) => {
            if (sheet && e.target.matches('input,textarea,select')) set('full')
          }}
        >
          {children}
        </div>
      </aside>
      <div className="work-map" style={sheet && snap === 'full' ? { visibility: 'hidden' } : undefined}>
        {map}
      </div>
    </div>
  )
}
