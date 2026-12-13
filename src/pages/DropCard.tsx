import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import {
  Check,
  ChevronLeft,
  CloudDownload,
  Download,
  Ellipsis,
  Flag,
  Info,
  Languages,
  MapPinned,
  Route,
  Share2,
  Volume2,
  WifiOff,
  X,
} from 'lucide-react'
import { send, useDetail, useRepo } from '../data/client'
import {
  type Card,
  type Exact,
  type Fuzzy,
  type Position,
  type Source,
  validate,
  fuzzySchema,
  responseSchemas,
} from '../data/contracts'
import { useInstall, useSaved, type Saved } from '../data/offline'
import { DigipinBlock, EntranceVehiclePair } from '../ui/Handoff'
import {
  Banner,
  Copy,
  Empty,
  ErrorState,
  IconButton,
  Link,
  ModalView,
  Outcome,
  Panel,
  Popover,
  Provenance,
  Segments,
  Skeleton,
  StatusChip,
} from '../ui/base'
import { AudioStepPlayer, Correction, LeakAudit, SaveButton, ShareSheet } from '../ui/CardActions'
import { Schematic, downloadCard } from '../ui/Schematic'
import { go, param, useApp } from '../ui/context'
import { t } from '../ui/messages'
import { errorText, formatDate, reduced, ttl, useNow } from '../utils/browser'

function RiderConfirmation({ card }: { card: Exact }) {
  const [status, change] = useState<'idle' | 'sending' | 'saved'>('idle')
  const [error, fail] = useState('')
  async function confirm() {
    change('sending')
    fail('')
    try {
      if (!navigator.geolocation) throw Error('Location is unavailable on this device.')
      const { coords } = await new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(
          resolve,
          () => reject(Error('Location permission or a position is required.')),
          { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
        ),
      )
      const path = 'observations' + (card.cap ? '?cap=' + encodeURIComponent(card.cap) : '')
      await send(
        'observations',
        path,
        {
          card_id: card.id,
          point: [coords.longitude, coords.latitude],
          gnss_accuracy_m: coords.accuracy,
          provenance: 'rider_gnss',
        },
        responseSchemas.ack,
        () => null,
        'Live',
      )
      change('saved')
    } catch (e) {
      change('idle')
      fail(errorText(e))
    }
  }
  return (
    <div className="stack !gap-2">
      <small>
        {status === 'saved'
          ? 'Rider confirmation saved privately.'
          : 'Optional: share your current location and accuracy privately. This does not edit the public map.'}
      </small>
      {status !== 'saved' && (
        <button className="btn outline" disabled={status === 'sending'} onClick={confirm}>
          <MapPinned size={16} />{' '}
          {status === 'sending' ? 'Confirming location...' : 'Confirm handoff location'}
        </button>
      )}
      {error && <small role="alert">{error}</small>}
    </div>
  )
}

const LiveMap = lazy(() => import('../map/MapView'))
const toSection = (section: string) =>
  document
    .getElementById(section)
    ?.scrollIntoView({ behavior: reduced() ? 'instant' : 'smooth', block: 'start' })
function Preview({
  card,
  fuzzy,
  saved,
  source,
}: {
  card: Card
  fuzzy?: Fuzzy
  saved?: Saved
  source: Source
}) {
  const devices = [
    { label: 'Exact', item: card.tier === 'Exact' ? card : undefined },
    { label: 'Fuzzy', item: fuzzy },
    { label: 'Offline (saved copy)', item: saved?.card },
  ]
  return (
    <div className="studio-side stack">
      <Panel title={t('Device Preview')} source={source} className="glass devices">
        <div className="device-shelf">
          {devices.map(({ label, item }) => (
            <div key={label} className="device">
              <div className="mock-phone">
                <div className="notch" />
                <b>PataMesh</b>
                {item ? (
                  <>
                    <code>{item.id}</code>
                    <Schematic card={item} />
                    <StatusChip value={item.tier} />
                    {item.tier === 'Exact' ? (
                      <div className="preview-steps" lang={item.lang}>
                        {item.steps.map((step, i) => (
                          <span key={i}>
                            {i + 1}. {step.text}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <small>{item.area}</small>
                    )}
                  </>
                ) : (
                  <div className="preview-unavailable">
                    <CloudDownload />
                    {label.startsWith('Offline') ? t('Not saved') : 'Unavailable'}
                  </div>
                )}
              </div>
              <strong>{t(label)}</strong>
            </div>
          ))}
        </div>
      </Panel>
      {fuzzy ? (
        <LeakAudit card={fuzzy} source={source} />
      ) : (
        <Banner>{t('A sanitized fuzzy variant has not been provided.')}</Banner>
      )}
    </div>
  )
}
function Countdown({ expires }: { expires: string }) {
  const now = useNow()
  return (
    <span className="chip" role="timer">
      {t('Expires in')} {ttl(expires, now)}
    </span>
  )
}
function Studio({
  initial,
  source,
  saved,
  newer,
  update,
}: {
  initial: Card
  source: Source
  saved?: Saved
  newer?: Card
  update: () => void
}) {
  const a = useApp(),
    { online, mobile, params } = a,
    install = useInstall()
  const variants = useDetail(
    'cards',
    initial.tier === 'Exact' ? initial.fuzzy_id : undefined,
    initial.tier === 'Exact' ? initial.fuzzy_cap : undefined,
  )
  const [steps, setSteps] = useState<Exact['steps']>(),
    [generating, setBusy] = useState(false)
  const card: Card = initial.tier === 'Exact' && steps && online ? { ...initial, steps } : initial
  const fuzzy =
    card.tier === 'Fuzzy'
      ? card
      : online && variants.source === source && variants.data?.tier === 'Fuzzy'
        ? validate(fuzzySchema, variants.data)
        : undefined
  const [mapView, setMap] = useState('Schematic'),
    [active, activate] = useState(0),
    [focus, locate] = useState<Position>(),
    [tab, select] = useState('Card'),
    [panel, open] = useState<string | undefined>(params.has('share') ? 'share' : undefined)
  const live = online && card.tier === 'Exact' && mapView === 'Live map'
  function close() {
    open(undefined)
    if (params.has('share')) param({ share: undefined }, true)
  }
  const clickTab = (label: string) => {
    if (label === 'Share') return open('share')
    select(label)
    toSection(label.toLowerCase())
  }
  const share = () => open('share')
  const key = card.id
  return (
    <div className="page studio">
      <div className="studio-bar">
        <IconButton className="box" icon={ChevronLeft} label={t('Back')} onClick={() => go('/c')} />
        <h1>{t('Drop Card')}</h1>
        <div className="row">
          <IconButton
            className="box"
            label={t('Save for Offline')}
            disabled={card.tier !== 'Exact'}
            icon={saved ? Check : CloudDownload}
            onClick={() => toSection('save')}
          />
          <Popover label={t('Drop Card menu')} buttonClass="icon-btn box" trigger={<Ellipsis size={20} />}>
            <button
              className="menu-row"
              disabled={!online}
              title={online ? '' : 'Sharing needs a connection'}
              onClick={share}
            >
              <Share2 />
              {t('Share')}
            </button>
            <button className="menu-row" onClick={() => downloadCard(card, source)}>
              <Download />
              {t('Download card')}
            </button>
            <button className="menu-row" disabled={!online} onClick={() => open('report')}>
              <Flag />
              {t('Report an issue')}
            </button>
            <button className="menu-row" onClick={() => a.open('settings')}>
              <Languages />
              {t('Language')}
            </button>
          </Popover>
        </div>
      </div>
      {!online && (
        <Banner kind="warn" icon={WifiOff}>
          {t("You're viewing a saved copy.")} {saved && formatDate(saved.savedAt, true)}
        </Banner>
      )}
      {install && online && (
        <div className="install-row">
          <button className="text-link" onClick={() => void install(true)}>
            {t('Install PataMesh')}
          </button>
          <IconButton
            label={t('Dismiss install prompt')}
            icon={X}
            className="tiny"
            onClick={() => void install(false)}
          />
        </div>
      )}
      {newer && (
        <Banner>
          {t('A newer version of this card is available.')}{' '}
          <button onClick={update}>{t('View latest version')}</button>
        </Banner>
      )}
      <div className="studio-grid">
        <div className="phone-frame stack">
          <section className="panel glass card-hero" id="card">
            <div className="between">
              <span className="row">
                <code>{key}</code>
                <Copy label={t('Copy Drop Card ID')} value={key} />
              </span>
              <Provenance source={source} />
            </div>
            <div className="card-state wrap-row">
              <StatusChip value={card.tier} />
              <Outcome status={card.status} />
              <Countdown expires={card.expires_at} />
            </div>
            <h2 lang={card.lang}>{card.title}</h2>
            {card.tier === 'Exact' && online && (
              <Segments
                items={['Schematic', 'Live map']}
                label={t('Map view')}
                className="light"
                value={mapView}
                onChange={setMap}
              />
            )}
            <div className="drop-map">
              {live && card.tier === 'Exact' ? (
                <Suspense fallback={<Skeleton height={235} />}>
                  <LiveMap mode="card" result={card} focus={focus} />
                </Suspense>
              ) : (
                <Schematic card={card} active={active} focus={focus} />
              )}
            </div>
            {card.tier === 'Fuzzy' && (
              <Banner icon={Info}>
                {t("Fuzzy area only. Precise geometry and route instructions aren't included.")}
              </Banner>
            )}
          </section>
          {card.tier === 'Exact' && (
            <>
              <AudioStepPlayer
                active={active}
                activate={(i) => {
                  activate(i)
                  locate(card.waypoints[i]?.point)
                }}
                card={card}
                source={source}
                onAudio={setSteps}
                busy={generating}
                setBusy={setBusy}
                cached={!online}
              />
              <Panel className="glass" title={t('Handoff details')} source={source}>
                <div className="stack">
                  <EntranceVehiclePair
                    item={card}
                    focus={(pos) => {
                      locate([...pos])
                      toSection('card')
                    }}
                  />
                  <DigipinBlock item={card} />
                  {online && source === 'Live' && <RiderConfirmation card={card} />}
                </div>
              </Panel>
            </>
          )}
          <SaveButton
            card={card}
            source={source}
            saved={saved}
            disabled={generating}
            offlineQR={() => open('qr')}
          />
          <Correction card={card} source={source} />
          <button
            className="btn coral"
            disabled={!online}
            title={!online ? 'Sharing needs a connection' : ''}
            onClick={share}
          >
            <Share2 />
            {t('Share')}
          </button>
        </div>
        {!mobile && <Preview card={card} fuzzy={fuzzy} saved={saved} source={source} />}
      </div>
      {variants.error && card.tier === 'Exact' && (
        <ErrorState error={variants.error} retry={variants.retry} />
      )}
      {((panel === 'share' && online) || panel === 'qr') && (
        <ShareSheet card={card} fuzzy={fuzzy} source={source} close={close} offlineQR={panel === 'qr'} />
      )}
      {panel === 'report' && (
        <ModalView title={t('Report an issue')} onClose={close}>
          <Correction report card={card} source={source} />
        </ModalView>
      )}
      {mobile && (
        <nav className="mobile-tabs glass card-nav" aria-label={t('Drop Card sections')}>
          {['Card', 'Route', 'Audio', 'Share'].map((name, i) => {
            const Icon = [MapPinned, Route, Volume2, Share2][i]
            return (
              <button
                key={name}
                aria-current={name === tab ? 'page' : undefined}
                disabled={i === 3 ? !online : i > 0 && card.tier === 'Fuzzy'}
                title={i === 3 && !online ? 'Sharing needs a connection' : ''}
                onClick={() => clickTab(name)}
              >
                <Icon />
                {t(name)}
              </button>
            )
          })}
        </nav>
      )}
    </div>
  )
}
export default function DropCard() {
  const { online, path } = useApp(),
    id = path.split('/')[2],
    q = useDetail('cards', id),
    all = useSaved(),
    saved = all?.find((x) => x.card.id === id),
    list = useRepo('cards')
  const [pinned, pin] = useState<Card>(),
    offlineViewed = useRef(!online),
    now = useNow(10000)
  useEffect(() => {
    if (!online) {
      offlineViewed.current = true
      if (saved) pin(saved.card)
    }
  }, [online, saved])
  let card = online ? q.data : saved?.card
  const newer =
    online && pinned && card && pinned.version < card.version && offlineViewed.current ? card : undefined
  if (newer) card = pinned
  const source =
    !online || newer ? (saved?.source === 'Live' ? 'Saved copy' : saved?.source || 'Unavailable') : q.source
  if (online ? q.loading : !all)
    return (
      <div className="page">
        <Skeleton height={440} />
      </div>
    )
  if (online && q.error)
    return (
      <div className="page">
        <ErrorState error={q.error} retry={q.retry} />
      </div>
    )
  if (!card)
    return (
      <Empty
        title={online ? 'Drop Card unavailable' : 'This card was not saved'}
        text={
          online
            ? 'Check the link or open your cards.'
            : "A phone that hasn't loaded this card can't fetch it in airplane mode."
        }
      >
        <Link className="btn primary" href="/c">
          {t('Drop Cards')}
        </Link>
      </Empty>
    )
  if (Date.parse(card.expires_at) <= now)
    return (
      <Empty
        title={'This card expired on ' + formatDate(card.expires_at) + '.'}
        text="Saved copies may be outdated."
      >
        <Link href="/c" className="btn primary">
          {t('Drop Cards')}
        </Link>
      </Empty>
    )
  return (
    <Studio
      initial={card}
      key={card.id + card.version + source + list.source}
      source={source}
      saved={saved}
      newer={newer}
      update={() => {
        pin(undefined)
        offlineViewed.current = false
      }}
    />
  )
}
