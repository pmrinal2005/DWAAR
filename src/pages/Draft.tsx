import { t } from '../ui/messages'
import { useState } from 'react'
import { CheckCircle2, Crosshair, Paperclip, Plus, SearchCheck, X } from 'lucide-react'
import { api, useRepo } from '../data/client'
import { actions, type Duplicate, type Position, type Proposal } from '../data/contracts'
import { distance, inside } from '../data/geo'
import MapView from '../map/MapView'
import { Banner, Empty, ErrorState, Link, ModalView, Spinner, StatusChip } from '../ui/base'
import { useApp, type DraftStart } from '../ui/context'
import { errorText, langOf } from '../utils/browser'
import { DuplicateList } from './Hub'

export default function Draft({ start }: { start: DraftStart }) {
  const { zone, open, user } = useApp(),
    q = useRepo('proposals'),
    g = start.gap,
    anchor = start.anchor
  const [name, setName] = useState(start.name || g?.name || anchor?.name || ''),
    [action, setAction] = useState<Proposal['action']>(anchor ? 'Edit' : 'Create')
  const [aliases, setAliases] = useState(g?.aliases || anchor?.aliases || []),
    [alias, write] = useState(''),
    [point, position] = useState(g?.point || anchor?.point || start.point),
    [target, setTarget] = useState(anchor?.name || '')
  const [notes, setNotes] = useState(''),
    [key, setKey] = useState(''),
    [file, attach] = useState<File>(),
    [dupes, check] = useState<Duplicate[]>(),
    [focus, locate] = useState<Position>(),
    [error, fail] = useState(''),
    [busy, set] = useState(false),
    [result, show] = useState<Proposal>()
  const close = () => open()
  const ready =
    !!name.trim() && !!point && !!zone && inside(point, zone.boundary) && (action === 'Create' || !!target)
  const blocked = !!start.source && start.source !== q.source
  async function submit() {
    if (!ready || !user || blocked) return
    set(true)
    fail('')
    try {
      if (!dupes) {
        check(await api.duplicates(name, point))
        return
      }
      show(
        await api.draft(
          {
            action,
            name: name.trim(),
            aliases: [...new Set([...aliases, alias.trim()].filter(Boolean))],
            point,
            zone: zone.name,
            target: target || undefined,
            evidence: notes,
            file,
            gap_id: g?.id,
          },
          user.name,
          q.source === 'Live' ? key : undefined,
        ),
      )
    } catch (e) {
      fail(errorText(e))
    } finally {
      if (dupes) setKey('')
      set(false)
    }
  }
  const add = () => {
    if (alias.trim()) setAliases([...new Set([...aliases, alias.trim()])])
    write('')
  }
  return (
    <ModalView drawer title={t('Draft proposal')} onClose={close} source={q.source}>
      {result ? (
        <Empty
          title={t('Proposal submitted')}
          icon={CheckCircle2}
          text="A different supervisor must approve this."
        >
          <code>{result.id}</code>
          <StatusChip value={result.state} />
          <Link className="btn primary" href={'/hub?tab=Proposals&id=' + result.id}>
            {t('View proposal')}
          </Link>
        </Empty>
      ) : !user ? (
        <Empty title="Session unavailable" text="Reconnect to draft a proposal." />
      ) : (
        <form
          className="draft-form stack"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <label>
            {t('Action type')}
            <select
              value={action}
              onChange={(e) => {
                setAction(e.target.value as Proposal['action'])
                check(undefined)
              }}
            >
              {actions.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </label>
          {action !== 'Create' && (
            <label>
              {t('Target entity')}
              <input
                list="targets"
                placeholder={t('Search public landmarks...')}
                value={target}
                onChange={(e) => {
                  setTarget(e.target.value)
                  check(undefined)
                  const a = zone?.anchors.find((x) => x.name === e.target.value)
                  if (a) {
                    setName(a.name)
                    setAliases(a.aliases)
                    position(a.point)
                  }
                }}
              />
              <datalist id="targets">
                {zone?.anchors.map((a) => (
                  <option key={a.name} value={a.name} />
                ))}
              </datalist>
            </label>
          )}
          <label>
            {t('Public landmark name')}
            <input
              required
              lang={langOf(name)}
              placeholder={t('Landmark name only')}
              value={name}
              onChange={(e) => {
                setName(e.target.value)
                check(undefined)
              }}
            />
          </label>
          <label>
            {t('Aliases')}
            <span className="row">
              <input
                className="grow"
                lang={langOf(alias)}
                value={alias}
                onChange={(e) => write(e.target.value)}
                placeholder={t('Add an alias')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    add()
                  }
                }}
              />
              <button className="btn outline" type="button" onClick={add}>
                <Plus />
                {t('Add')}
              </button>
            </span>
          </label>
          {!!aliases.length && (
            <div className="wrap-row">
              {aliases.map((x) => (
                <button
                  type="button"
                  className="chip info"
                  lang={langOf(x)}
                  key={x}
                  onClick={() => setAliases(aliases.filter((n) => n !== x))}
                >
                  {x} · {langOf(x)} <X size={12} />
                </button>
              ))}
            </div>
          )}
          {q.source === 'Live' && (
            <label>
              Supervisor Authorization Key (optional)
              <input
                type="password"
                autoComplete="off"
                value={key}
                onChange={(e) => setKey(e.target.value)}
              />
            </label>
          )}
          <h3 className="row">
            <Crosshair size={17} />
            {t('Location')}
          </h3>
          <small>{t('Pick a point on the map. Snaps to public landmarks within 12 m.')}</small>
          <div className="draft-map">
            <MapView
              mode="pick"
              marker={point}
              focus={focus}
              onPick={(p) => {
                position(zone?.anchors.find((x) => distance(x.point, p) < 12)?.point || p)
                check(undefined)
                locate(undefined)
              }}
            />
          </div>
          <div className="row coord-fields">
            {[0, 1].map((i) => (
              <label key={i}>
                {i ? 'Latitude' : 'Longitude'}
                <input
                  type="number"
                  step="any"
                  value={point?.[i] ?? ''}
                  onChange={(e) => {
                    if (!zone) return
                    const p: Position = [...(point || zone.center)]
                    p[i] = Number(e.target.value)
                    position(p)
                    check(undefined)
                  }}
                />
              </label>
            ))}
          </div>
          {point && zone && !inside(point, zone.boundary) && (
            <Banner kind="warn">
              {t('OUT_OF_COVERAGE · Coverage is limited to')} {zone.name}.
            </Banner>
          )}
          <label>
            {t('Evidence notes')}
            <textarea
              rows={3}
              required={!!dupes}
              placeholder={t('Public evidence for this change')}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </label>
          <label>
            <span className="row">
              <Paperclip size={15} />
              {t('Attachment (optional)')}
            </span>
            <input
              type="file"
              accept="image/jpeg,image/png,application/pdf"
              onChange={(e) => attach(e.target.files?.[0])}
            />
          </label>
          <Banner>
            {t('Attachments and evidence should not contain personal data or customer addresses.')}
          </Banner>
          {dupes && <DuplicateList items={dupes} locate={(p) => locate([...p])} />}
          {blocked && (
            <Banner kind="warn">
              {t('Source mismatch. Fixture data cannot be sent to a live repository.')}
            </Banner>
          )}
          {error && <ErrorState error={error} retry={submit} />}
          <button className="btn primary" disabled={!ready || busy || blocked || q.source === 'Unavailable'}>
            {busy ? <Spinner /> : <SearchCheck />}
            {dupes ? 'Submit proposal' : 'Check duplicates'}
          </button>
        </form>
      )}
    </ModalView>
  )
}
