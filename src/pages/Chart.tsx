import { useMemo, useState } from 'react'
import { outcomes, type Result, type Source } from '../data/contracts'
import { chartPeriods, getChart, type Period } from '../data/overview'
import { Provenance, SelectMenu, outcomeIcon } from '../ui/base'
import { t, labels } from '../ui/messages'

export default function Chart({ items, period, source }: { items: Result[]; period: Period; source: Source }) {
  const [unit, setUnit] = useState<(typeof chartPeriods)[number]>('Daily'),
    [active, setActive] = useState<number>()
  const series = useMemo(() => getChart(items, unit, period), [items, unit, period])
  const max = Math.max(1, ...series.map((b) => b.total)),
    step = max <= 4 ? 1 : Math.ceil(max / 4 / (max > 100 ? 20 : 5)) * (max > 100 ? 20 : 5)
  return (
    <section data-repo="resolve" className="panel chart-card">
      <div className="chart-head">
        <h2>{t('Outcomes Over Time')}</h2>
        <Provenance source={source} />
        <SelectMenu
          items={chartPeriods}
          value={unit}
          onChange={setUnit}
          label={t('Chart interval')}
          className="small"
        />
      </div>
      <div className="chart-wrap" key={period + unit}>
        <div className="y-axis">
          {[4, 3, 2, 1, 0].map((j) => (
            <span key={j}>{j * step}</span>
          ))}
        </div>
        <div className="plot" onMouseLeave={() => setActive(undefined)}>
          <div className="chart-grid">
            {[0, 1, 2, 3, 4].map((n) => (
              <i key={n} />
            ))}
          </div>
          {series.map((d, i) => (
            <button
              key={i}
              className={'bar-slot ' + (active === i ? 'active' : active != null ? 'dim' : '')}
              aria-label={
                `${d.label}, ${d.total} total: ` +
                d.items.map((x) => `${labels[x.status]} ${x.value}`).join(', ')
              }
              onMouseEnter={() => setActive(i)}
              onClick={() => setActive(i)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(undefined)}
            >
              <span
                className="bar-stack"
                style={{
                  height: Math.max(1, (100 * d.total) / (4 * step)) + '%',
                  animationDelay: Math.min(7, i) * 40 + 'ms',
                }}
              >
                {d.items.map(
                  ({ value, status }) =>
                    value > 0 && <span key={status} className={'bar-part ' + status} style={{ flex: value }} />,
                )}
              </span>
              {(series.length < 10 || i % Math.ceil(series.length / 7) === 0) && (
                <span className="axis-label">{d.label}</span>
              )}
              {active === i && (
                <span
                  className={
                    'chart-tip ' +
                    (i < series.length * 0.3 ? 'near-start' : i >= series.length * 0.65 ? 'near-end' : '')
                  }
                >
                  <b>
                    {d.label} · {d.total} {t('total')}
                  </b>
                  {d.items.map((x) => (
                    <span key={x.status}>
                      {labels[x.status]} <b>{x.value}</b>
                    </span>
                  ))}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>
      <div className="chart-key">
        {outcomes.map((s) => {
          const Icon = outcomeIcon[s]
          return (
            <span key={s}>
              <i className={'bar-part ' + s} />
              <Icon size={13} />
              {t(labels[s])}
            </span>
          )
        })}
      </div>
    </section>
  )
}
