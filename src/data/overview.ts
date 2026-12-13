import { outcomes, type Result, type Proposal, type Status } from './contracts'

export const periods = ['Last 7 days', 'Last 14 days', 'Last 30 days'] as const
export type Period = (typeof periods)[number]
export const chartPeriods = ['Daily', 'Weekly', 'Monthly'] as const
type Unit = (typeof chartPeriods)[number]
const day = 86400000
function midnight() {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d
}
export function rangeStart(p: Period) {
  return midnight().getTime() - (Number(p.split(' ')[1]) - 1) * day
}
export const metricKeys = [...outcomes.slice(0, 3), 'proposals'] as const
export type Metric = Status | 'proposals'
export function getMetrics(list: Result[], proposals: Proposal[], period: Period) {
  const start = rangeStart(period),
    days = Number(period.split(' ')[1])
  return metricKeys.map((key, i) => {
    const rows =
      key === 'proposals'
        ? proposals.filter((x) => x.state === 'pending')
        : list.filter((x) => x.status === key)
    const times = rows.map((r) => Date.parse(r.as_of)),
      value = times.filter((t) => t >= start).length
    const previous = times.filter((t) => t < start && t >= start - days * day).length
    let delta = previous ? ((value - previous) * 100) / previous : null
    const series = Array.from({ length: 12 }, (_, n) => {
      const a = start + (n * day * days) / 12,
        b = a + (day * days) / 12
      return times.filter((t) => t >= a && t < b).length
    })
    if (key === 'proposals') {
      const history = proposals.map((p) => Date.parse(p.as_of))
      if (!previous) delta = null
      for (let j = 0; j < 12; j++) series[j] = history.filter((t) => t <= Date.now() - (11 - j) * 510000).length
    }
    return { key, value, delta, series, idx: i, positive: delta == null || (i === 0) === delta >= 0 }
  })
}
export function getChart(list: Result[], unit: Unit, period: Period) {
  const count = unit === 'Daily' ? Number(period.split(' ')[1]) : unit === 'Weekly' ? 6 : 5
  const current = midnight()
  function date(n: number) {
    const d = new Date(current)
    if (unit === 'Monthly') {
      d.setDate(1)
      d.setMonth(d.getMonth() + n)
    } else if (unit === 'Weekly') d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + 7 * n)
    else d.setDate(d.getDate() + n)
    return d
  }
  return Array.from({ length: count }, (_, i) => {
    const start = date(i + 1 - count),
      end = date(i + 2 - count)
    const matches = list.filter((r) => {
      const t = Date.parse(r.as_of)
      return t >= start.getTime() && t < end.getTime()
    })
    const label = start.toLocaleDateString(
      'en-GB',
      unit === 'Monthly'
        ? { month: 'short' }
        : unit === 'Daily' && count < 8
          ? { weekday: 'short' }
          : { day: 'numeric', month: 'short' },
    )
    return {
      label,
      date: start,
      total: matches.length,
      items: outcomes.map((status) => ({ status, value: matches.filter((m) => m.status === status).length })),
    }
  })
}
