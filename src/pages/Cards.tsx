import { useState } from 'react'
import { ArrowUpRight, CheckCircle2, Clock, MapPinned, Mic, QrCode } from 'lucide-react'
import { refresh, useRepo } from '../data/client'
import { useSaved } from '../data/offline'
import {
  DemoBanner,
  Empty,
  Link,
  Outcome,
  Provenance,
  QueryState,
  Segments,
  Skeleton,
  StatusChip,
} from '../ui/base'
import { Schematic } from '../ui/Schematic'
import { useApp } from '../ui/context'
import { t } from '../ui/messages'
import { ttl, useNow } from '../utils/browser'

export default function Cards() {
  const { online, zone } = useApp(),
    q = useRepo('cards'),
    saved = useSaved(),
    [filter, set] = useState('All'),
    now = useNow(5000)
  const cards = online ? q.data?.filter((c) => c.zone === zone?.name) : saved?.map((s) => s.card)
  const list = cards?.filter(
    (c) =>
      filter === 'All' || filter === c.tier || (filter === 'Saved' && saved?.some((s) => s.card.id === c.id)),
  )
  return (
    <div className="page cards-page">
      <div className="page-head">
        <div>
          <h1>{t('Drop Cards')}</h1>
          {online && <DemoBanner />}
        </div>
        {online && (
          <Link href="/speak" className="btn coral">
            <Mic />
            {t('New resolve')}
          </Link>
        )}
      </div>
      <div className="card-tabs">
        <Segments
          items={['All', 'Exact', 'Fuzzy', 'Saved']}
          label={t('Filter cards')}
          value={filter}
          onChange={set}
        />
      </div>
      {online ? <QueryState query={q} retry={() => void refresh('cards')} /> : !saved && <Skeleton />}
      <div className="card-index stagger">
        {list?.map((c) => {
          const copy = saved?.find((x) => x.card.id === c.id)
          return (
            <Link className="tile selectable card-entry" href={'/c/' + c.id} key={c.id}>
              <div className="between">
                <span className="row">
                  <QrCode size={18} />
                  <code>{c.id}</code>
                </span>
                <Provenance
                  source={online ? q.source : copy?.source === 'Live' ? 'Saved copy' : copy!.source}
                />
              </div>
              <Schematic card={c} />
              <div className="between">
                <h2 lang={c.lang}>{c.title}</h2>
                <ArrowUpRight size={18} />
              </div>
              <div className="wrap-row">
                <Outcome status={c.status} />
                <StatusChip value={c.tier} />
                {copy && (
                  <span className="chip good">
                    <CheckCircle2 />
                    {t('Ready Offline')}
                  </span>
                )}
              </div>
              <small className="row">
                <Clock size={15} />
                {Date.parse(c.expires_at) > now ? t('Expires in') : ''} {ttl(c.expires_at, now)}
              </small>
            </Link>
          )
        })}
      </div>
      {list?.length === 0 && (
        <Empty
          title={
            filter === 'Saved' || !online
              ? 'No saved cards'
              : 'Create your first Drop Card from a resolved address'
          }
          icon={MapPinned}
        >
          {online && (
            <Link className="btn primary" href="/speak">
              {t('Speak & Resolve')}
            </Link>
          )}
        </Empty>
      )}
    </div>
  )
}
