import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  CheckCircle,
  CircleX,
  CloudDownload,
  Copy as CopyIcon,
  DoorOpen,
  Download,
  Headphones,
  Info,
  Landmark,
  MapPin,
  Navigation,
  Play,
  QrCode,
  Share2,
  Square,
  Volume2,
} from 'lucide-react'
import { responseSchemas, type Card, type Exact, type Fuzzy, type Source } from '../data/contracts'
import { send, useRepo } from '../data/client'
import { saveOffline, type Saved } from '../data/offline'
import { errorText, formatDate, loadScript } from '../utils/browser'
import { Banner, ErrorState, IconButton, ModalView, Panel, Ring, Segments, Spinner, Tip } from './base'
import { useApp } from './context'
import { languageNames, shareWarning, t } from './messages'
import { downloadCard, minimalCard, schematic } from './Schematic'

function QRCode({ content }: { content: string }) {
  const [path, set] = useState(''),
    [error, fail] = useState('')
  const [size, width] = useState(0)
  useEffect(() => {
    let mounted = true
    void loadScript('/vendor/qr.js')
      .then(() => {
        if (!mounted) return
        const qr = (window as unknown as { qrcode: typeof import('qrcode-generator') }).qrcode(0, 'L')
        qr.addData(content, 'Byte')
        qr.make()
        const side = qr.getModuleCount()
        let data = ''
        for (let r = 0; r < side; r++)
          for (let c = 0; c < side; c++) if (qr.isDark(r, c)) data += `M${c + 4} ${r + 4}h1v1h-1z`
        width(side + 8)
        set(data)
      })
      .catch(() => fail('QR generation failed. Download the card instead.'))
    return () => {
      mounted = false
    }
  }, [content])
  return error ? (
    <ErrorState error={error} />
  ) : !path ? (
    <Spinner />
  ) : (
    <svg
      role="img"
      aria-label={t('Drop Card QR code')}
      width="238"
      height="238"
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
    >
      <path d={path} />
    </svg>
  )
}

export function auditFuzzy(card: Fuzzy) {
  const raw = JSON.stringify(card)
  return [
    [
      'precise geometry',
      /"(?:coordinates|center|point|rings|lat|lon|lng|geometry|polygon)"\s*:|-?\d{1,3}\.\d{4,}\s*,\s*-?\d{1,3}\.\d{4,}/i.test(
        raw,
      ),
    ],
    [
      'exact DIGIPIN',
      /digipin|"reference"/i.test(raw) ||
        /\b[23456789CFJKLMPT]{3}[ -]?[23456789CFJKLMPT]{3}[ -]?[23456789CFJKLMPT]{4}\b/.test(raw),
    ],
    ['route text', /"(?:steps|directions|route|waypoints|instruction|transcript|route_text)"\s*:/i.test(raw)],
    ['photo metadata', /exif|gpslatitude|gpslongitude|image\/jpeg|"photo"/i.test(raw)],
  ] as [string, boolean][]
}
export function LeakAudit({ card, source }: { card: Fuzzy; source: Source }) {
  return (
    <Panel title={t('Leak Audit')} source={source} className="audit">
      <h3>{t('Fuzzy payload contains:')}</h3>
      {auditFuzzy(card).map(([label, leaked]) => (
        <div key={label} className="between">
          <span>{label === 'photo metadata' ? 'EXIF' : t(label)}</span>
          <span className={'chip ' + (leaked ? 'bad' : 'good')}>
            {leaked ? (
              <>
                <CircleX />
                {t('Found · Fail')}
              </>
            ) : (
              <>
                <Check />
                {t('Absent · Pass')}
              </>
            )}
          </span>
        </div>
      ))}
    </Panel>
  )
}
export function ShareSheet({
  card,
  fuzzy,
  source,
  close,
  offlineQR = false,
}: {
  card: Card
  fuzzy?: Fuzzy
  source: Source
  close: () => void
  offlineQR?: boolean
}) {
  const { copy, notify } = useApp(),
    [tier, choose] = useState(card.tier),
    [qr, setQR] = useState(false)
  const selected = tier === 'Exact' ? card : fuzzy
  const [copied, setCopied] = useState('')
  const url = selected
    ? location.origin + '/c/' + selected.id + (selected.cap ? '?cap=' + encodeURIComponent(selected.cap) : '')
    : ''
  const content = offlineQR ? minimalCard(card) : url
  const safe = selected && (selected.tier === 'Exact' || !auditFuzzy(selected).some(([, bad]) => bad))
  async function share() {
    try {
      if (navigator.share) await navigator.share({ url, title: 'PataMesh Drop Card' })
      else await copy(url)
    } catch (e) {
      if ((e as Error).name !== 'AbortError') notify({ text: errorText(e), type: 'error' })
    }
  }
  return (
    <ModalView title={offlineQR ? 'Minimal offline QR' : 'Share'} source={source} onClose={close}>
      <div className="stack share-panel">
        {!offlineQR && card.tier === 'Exact' && (
          <Segments
            label={t('Privacy tier')}
            items={['Exact', 'Fuzzy']}
            value={tier}
            onChange={(v) => {
              choose(v)
              setQR(false)
            }}
          />
        )}
        {offlineQR ? (
          <p>{t('Scan for the text brief without internet. The content is embedded in the code.')}</p>
        ) : tier === 'Fuzzy' ? (
          <div>
            <strong>{t('Removed from the fuzzy link')}</strong>
            <div className="wrap-row mt-2">
              {['precise geometry', 'exact DIGIPIN', 'route text', 'photo metadata'].map((field) => (
                <s key={field} className="chip">
                  {t(field)}
                </s>
              ))}
            </div>
          </div>
        ) : (
          <small>{t('This link includes the complete handoff geometry and approved route.')}</small>
        )}
        <Banner kind="warn">{t(shareWarning)}</Banner>
        {source === 'Demo data' && (
          <small>{t('Demo links open fixture cards. Newly created demo cards stay in this tab.')}</small>
        )}
        {!offlineQR && safe && (
          <>
            <code className="share-url">{url}</code>
            <div className="wrap-row">
              <button
                className="btn primary grow"
                onClick={async () => {
                  await copy(url)
                  setCopied(url)
                }}
              >
                {copied === url ? <Check /> : <CopyIcon />}
                {t(copied === url ? 'Copied' : 'Copy link')}
              </button>
              <button className="btn outline grow" onClick={() => void share()}>
                <Share2 />
                {t('Share')}
              </button>
              <button className="btn outline" onClick={() => setQR(!qr)}>
                <QrCode />
                QR
              </button>
            </div>
          </>
        )}
        {!safe && (
          <Banner kind="warn">
            {t('A validated fuzzy payload is unavailable. No fuzzy link can be shared.')}
          </Banner>
        )}
        {(qr || offlineQR) &&
          safe &&
          (new TextEncoder().encode(content).length > 2600 ? (
            <Banner kind="warn">{t('This payload is too large for a QR. Download the card instead.')}</Banner>
          ) : (
            <div className="qr-frame">
              <QRCode content={content} />
            </div>
          ))}
        {selected && safe && (
          <button className="btn outline" onClick={() => downloadCard(selected, source)}>
            <Download />
            {t('Download self-contained card')}
          </button>
        )}
      </div>
    </ModalView>
  )
}
export function SaveButton({
  card,
  source,
  saved,
  offlineQR,
  disabled = false,
}: {
  card: Card
  source: Source
  saved?: Saved
  offlineQR: () => void
  disabled?: boolean
}) {
  const { online } = useApp(),
    [progress, setProgress] = useState(0),
    [busy, set] = useState(false),
    [error, fail] = useState(''),
    [confirmed, confirm] = useState<Saved>()
  const copy = confirmed || saved,
    ready = copy?.card.version === card.version
  async function save() {
    set(true)
    fail('')
    setProgress(0)
    try {
      confirm(await saveOffline(card, source, schematic(card), setProgress))
    } catch (e) {
      fail(errorText(e))
    } finally {
      set(false)
    }
  }
  if (import.meta.env.DEV)
    return (
      <Banner>
        Offline saving requires the production build. Use the HTTPS site or local production preview.
      </Banner>
    )
  return (
    <Panel
      id="save"
      title={t('Save for Offline')}
      source={source}
      className="glass offline-module"
      tools={
        <Tip text="Open this card once online and save it. A phone that hasn't loaded it can't fetch it in airplane mode.">
          <Info size={16} />
        </Tip>
      }
    >
      {ready ? (
        <div className="offline-ready" role="status">
          <CheckCircle size={23} />
          <div>
            <strong>{t('Ready Offline')}</strong>
            <small>
              {t('Saved')} {formatDate(copy.savedAt, true)}
            </small>
          </div>
        </div>
      ) : (
        <>
          <button
            className="btn primary w-full"
            disabled={busy || !online || disabled || card.tier === 'Fuzzy'}
            onClick={() => void save()}
          >
            {busy ? (
              <>
                <Ring progress={progress} size={32}>
                  <CloudDownload />
                </Ring>
                {t('Saving...')} {Math.round(progress * 100)}%
              </>
            ) : (
              <>
                <CloudDownload />
                {t('Save for Offline')}
              </>
            )}
          </button>
          <small className="block mt-2">
            {card.tier === 'Fuzzy'
              ? 'Offline storage is available for Exact cards only.'
              : disabled
                ? 'Finish generating audio before saving.'
                : !busy && t('Not saved')}
          </small>
        </>
      )}
      {error && <ErrorState error={error} retry={() => void save()} />}
      <button className="offline-option" onClick={() => downloadCard(card, source)}>
        <Download />
        <span>
          <b>{t('Download card')}</b>
          <small>{t('Self-contained HTML with route and schematic.')}</small>
        </span>
        <ArrowRight />
      </button>
      <button className="offline-option" onClick={offlineQR}>
        <QrCode />
        <span>
          <b>{t('Minimal offline QR')}</b>
          <small>{t('Carry a text brief inside a QR code.')}</small>
        </span>
        <ArrowRight />
      </button>
    </Panel>
  )
}
export function AudioStepPlayer({
  card,
  active,
  activate,
  source,
  onAudio,
  busy,
  setBusy,
  cached,
}: {
  card: Exact
  active: number
  activate: (i: number) => void
  source: Source
  onAudio: (steps: Exact['steps']) => void
  busy: boolean
  setBusy: (b: boolean) => void
  cached?: boolean
}) {
  const sponsor = useRepo('sponsors'),
    tts = sponsor.data?.find((x) => x.name.includes('TTS'))
  const ready = card.steps.every((s) => !!s.audio),
    enabled = source === 'Live' && tts?.state === 'Live'
  const [playing, set] = useState(false),
    [speed, rate] = useState(1),
    [progress, update] = useState(0),
    [error, fail] = useState('')
  const player = useRef<HTMLAudioElement | null>(null),
    token = useRef(0),
    running = useRef(0)
  const stop = () => {
    token.current++
    window.speechSynthesis?.cancel()
    player.current?.pause()
    set(false)
    clearInterval(running.current)
  }
  useEffect(
    () => () => {
      token.current++
      player.current?.pause()
      window.speechSynthesis?.cancel()
      clearInterval(running.current)
    },
    [],
  )
  async function generate() {
    fail('')
    setBusy(true)
    try {
      const audio = await send(
        'cards',
        `cards/${card.id}/audio`,
        { version: card.version },
        responseSchemas.audio,
        () => null,
        source,
      )
      if (audio.length !== card.steps.length) throw Error('Incomplete audio descriptors')
      onAudio(card.steps.map((s, i) => ({ ...s, audio: audio[i] })))
    } catch (e) {
      fail(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  function play(i: number, all = false) {
    stop()
    activate(i)
    fail('')
    update(i / card.steps.length)
    set(true)
    const id = token.current,
      step = card.steps[i]
    const next = () => {
      if (id !== token.current) return
      update((i + 1) / card.steps.length)
      if (all && i + 1 < card.steps.length) play(i + 1, true)
      else stop()
    }
    const failed = () => {
      if (id !== token.current) return
      stop()
      fail('Audio unavailable. Read the written route brief or retry.')
    }
    if (step.audio) {
      const el = new Audio(step.audio.url)
      player.current = el
      el.playbackRate = speed
      el.ontimeupdate = () => {
        if (id === token.current && el.duration)
          update((i + el.currentTime / el.duration) / card.steps.length)
      }
      el.onended = next
      el.onerror = failed
      void el.play().catch(failed)
    } else if ('speechSynthesis' in window) {
      const voice = new SpeechSynthesisUtterance(step.text)
      voice.lang = card.lang === 'hi-Latn' || card.lang === 'en' ? 'en-IN' : card.lang + '-IN'
      voice.rate = speed
      voice.onend = next
      voice.onerror = failed
      voice.onboundary = (e) => update((i + e.charIndex / step.text.length) / card.steps.length)
      window.speechSynthesis.speak(voice)
      running.current = window.setTimeout(failed, 30000)
    } else failed()
  }
  return (
    <Panel id="route" title={t('Route brief')} className="glass route-brief" source={source}>
      <div className="route-nodes" data-count={card.steps.length}>
        {card.steps.map((s, i) => {
          const Icon = [Landmark, Navigation, MapPin][i]
          return (
            <div key={i} className={active === i ? 'active' : ''}>
              <button
                className="step-choice"
                onClick={() => {
                  stop()
                  activate(i)
                }}
                aria-current={active === i ? 'step' : undefined}
              >
                <i>
                  <Icon size={21} />
                </i>
                <span lang={card.lang}>
                  {i + 1}. {s.text}
                </span>
              </button>
              <div className="row">
                <IconButton
                  label={`Play step ${i + 1}`}
                  icon={playing && i === active ? Square : Volume2}
                  onClick={() => (playing && i === active ? stop() : play(i))}
                  size={17}
                />
                {s.audio && <small>{s.audio.duration}s</small>}
              </div>
            </div>
          )
        })}
      </div>
      <div id="audio" className="stack !gap-3">
        <div className="wrap-row">
          <span className="chip">
            <Headphones />
            {ready ? card.steps[0].audio?.voice : t('Browser voice (best effort)')}
          </span>
          <span className="chip info">{languageNames[card.lang]}</span>
        </div>
        <progress max={1} value={progress} aria-label={t('Audio progress')} />
        <div className="between">
          <button className="btn primary small pill" onClick={() => (playing ? stop() : play(0, true))}>
            {playing ? <Square /> : <Play />}
            {t(playing ? 'Stop' : 'Play all')}
          </button>
          <small aria-live="polite">
            {t(
              busy ? 'Generating' : error ? 'Error' : ready ? (cached ? 'Cached' : 'Ready') : 'Not generated',
            )}
          </small>
          <button
            className="btn small outline"
            aria-label={t('Playback speed')}
            onClick={() => {
              stop()
              rate(speed >= 1.5 ? 0.75 : speed + 0.25)
            }}
          >
            {speed}x
          </button>
        </div>
        {!ready && enabled && (
          <button disabled={busy} className="btn outline" onClick={() => void generate()}>
            {t('Generate audio')}
          </button>
        )}
        {error && <ErrorState error={error} retry={() => play(active)} />}
      </div>
    </Panel>
  )
}
export function Correction({
  card,
  source,
  report = false,
}: {
  card: Card
  source: Source
  report?: boolean
}) {
  const { online } = useApp(),
    [active, setActive] = useState(''),
    [text, set] = useState(''),
    [state, change] = useState(''),
    [error, fail] = useState('')
  async function submit(choice: string) {
    change('sending')
    fail('')
    try {
      await send(
        'cards',
        `cards/${card.id}/recipient-feedback` + (card.cap ? '?cap=' + encodeURIComponent(card.cap) : ''),
        { choice, correction: text, report },
        responseSchemas.ack,
        () => ({ ok: true }),
        source,
      )
      change('sent')
      set('')
    } catch (e) {
      change('')
      fail(errorText(e))
    }
  }
  if (state === 'sent')
    return (
      <Banner kind="success" icon={CheckCircle}>
        {t('Thank you')}. {t('Your correction stays private.')}
      </Banner>
    )
  const recipient = card.tier === 'Exact' ? card.recipient : undefined
  if (!recipient && !report) return null
  return (
    <Panel
      title={report ? 'Report an issue' : 'Which describes your place best?'}
      className="glass feedback"
      source={source}
    >
      <form
        className="stack !gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          void submit(active || 'text')
        }}
      >
        {!report && (
          <div className="correction-options">
            {recipient?.map((x, i) => {
              const Icon = i ? DoorOpen : Landmark,
                option = i ? 'B' : 'A'
              return (
                <button
                  type="button"
                  aria-pressed={active === option}
                  onClick={() => setActive(option)}
                  key={x}
                >
                  <Icon size={23} />
                  <b>
                    {t('Option')} {option}
                  </b>
                  <span lang={card.lang}>{x}</span>
                </button>
              )
            })}
          </div>
        )}
        <label>
          {t('Type a correction')}
          <textarea lang={card.lang} rows={2} value={text} onChange={(e) => set(e.target.value)} />
        </label>
        <div className="row">
          {!report && (
            <button
              className="btn outline"
              type="button"
              disabled={!online || !!state}
              onClick={() => void submit('neither')}
            >
              {t('Neither')}
            </button>
          )}
          <button disabled={!online || !!state || (!active && !text.trim())} className="btn primary grow">
            {state === 'sending' && <Spinner />}
            {t('Submit correction')}
          </button>
        </div>
        {!online && <small>{t('Connect to submit private feedback.')}</small>}
        {error && <ErrorState error={error} />}
      </form>
    </Panel>
  )
}
