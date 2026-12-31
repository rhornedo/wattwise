import type { Month } from './calendar.js'

export const plans = ['tou', 'tier', 'ulo'] as const
export type Plan = (typeof plans)[number]
export const names = { tou: 'Time-of-Use', tier: 'Tiered', ulo: 'Ultra-Low Overnight' }
export const short = { tou: 'TOU', tier: 'Tiered', ulo: 'ULO' }
export const asOf = '2026-11-01'
export const rates = {
  tou: { off: 9.1, mid: 14.6, on: 18.9 },
  ulo: { overnight: 3.7, weekend: 9.1, mid: 14.6, on: 37.7 },
  tier: { low: 11.2, high: 13.2, summer: 600, winter: 1000 },
} as const
export interface Scenario {
  shift: number
  ev: number
  delayed: number
}
export const unchanged: Scenario = { shift: 0, ev: 0, delayed: 1 }
export const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
export const summer = (month: string) => Number(month.slice(5)) >= 5 && Number(month.slice(5)) <= 10
export type Costs = Record<Plan, number>
export const rank = (cost: Costs) => [...plans].sort((a, b) => cost[a] - cost[b])

// Slots 0..23 are working days, 24..47 weekends and OEB holidays. Interval starts.
export function prices(key: string, slot: number) {
  const rest = slot >= 24,
    h = slot % 24
  const tou = rest || h < 7 || h >= 19 ? 'off' : (h >= 11 && h < 17) === summer(key) ? 'on' : 'mid'
  const ulo = h < 7 || h >= 23 ? 'overnight' : rest ? 'weekend' : h >= 16 && h < 21 ? 'on' : 'mid'
  return { tou: rates.tou[tou], ulo: rates.ulo[ulo] }
}
export function bill(month: Month, s: Scenario) {
  if (!(
    s.shift >= 0 &&
    s.shift <= 1 &&
    s.ev >= 0 &&
    s.ev <= 100 &&
    s.delayed >= 0 &&
    s.delayed <= 1
  ))
    throw new Error('Check the energy and schedule values.')
  const { cal, kwh } = month
  const k = kwh.slice()
  let moved = 0
  // Move only recorded energy, before adding any hypothetical new EV load.
  for (let i = 16; i < 21; i++) {
    const amount = k[i] * s.shift
    k[i] -= amount
    moved += amount
  }
  k[23] += moved
  // EV budget per calendar day, spread over the eligible real intervals in each day class.
  for (const base of [0, 24]) {
    const days = base === 0 ? cal.workdays : cal.days - cal.workdays
    const overnight = [0, 1, 2, 3, 4, 5, 6, 23].map((h) => base + h)
    const totalHours = sum(overnight.map((h) => cal.counts[h]))
    for (const h of overnight) k[h] += (days * s.ev * s.delayed * cal.counts[h]) / totalHours
    for (let h = 17; h < 21; h++) k[base + h] += (days * s.ev * (1 - s.delayed)) / 4
  }
  const total = sum(k),
    limit = summer(cal.key) ? rates.tier.summer : rates.tier.winter
  const cost = {
    tou: 0,
    ulo: 0,
    tier:
      (Math.min(total, limit) * rates.tier.low + Math.max(0, total - limit) * rates.tier.high) /
      100,
  }
  for (let i = 0; i < 48; i++) {
    const price = prices(cal.key, i)
    cost.tou += (k[i] * price.tou) / 100
    cost.ulo += (k[i] * price.ulo) / 100
  }
  return { cal, k, cost, total, moved, limit, order: rank(cost) }
}

export function compare(months: Month[], s: Scenario) {
  if (!months.length) throw new Error('At least one complete month is required.')
  const rows = months.map((m) => bill(m, s))
  const cost: Costs = { tou: 0, tier: 0, ulo: 0 }
  for (const plan of plans) cost[plan] = sum(rows.map((r) => r.cost[plan]))
  const order = rank(cost)
  const days = sum(rows.map((r) => r.cal.days)),
    workdays = sum(rows.map((r) => r.cal.workdays))
  const total = sum(rows.map((r) => r.total)),
    moved = sum(rows.map((r) => r.moved))
  const available = sum(months.map((m) => sum(m.kwh.slice(16, 21))))
  return { rows, cost, order, days, workdays, moved, total, available }
}
export type Result = ReturnType<typeof compare>

// With energy held constant, cost differences are affine in both sliders.
// Find the first selectable point where ULO strictly beats both other plans.
type Lever = 'shift' | 'delayed'
export function threshold(months: Month[], s: Scenario, lever: Lever = 'shift') {
  const step = lever === 'shift' ? 1 : 5
  const scoped = (percent: number) => compare(months, { ...s, [lever]: percent / 100 }).cost
  const start = scoped(0),
    end = scoped(100)
  let cutoff = 0
  for (const p of ['tier', 'tou'] as const) {
    const gap = start.ulo - start[p],
      final = end.ulo - end[p]
    if (gap < -1e-8) continue
    if (final >= -1e-8) return null
    cutoff = Math.max(cutoff, Math.floor((100 * gap) / (gap - final) / step) * step)
  }
  while (cutoff <= 100) {
    const c = scoped(cutoff)
    if (c.ulo < Math.min(c.tou, c.tier) - 1e-8) return cutoff
    cutoff += step
  }
  return null
}
