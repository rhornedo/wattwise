// Re-run each scenario against the exact same cohort as the browser.
import { readFileSync, writeFileSync } from 'node:fs'
import { areaProfile } from '../build/calendar.js'
import { compare, threshold, unchanged, plans } from '../build/rates.js'
const raw = readFileSync(new URL('../docs/areas.js', import.meta.url), 'utf8')
const areas = JSON.parse(raw.slice(raw.indexOf('=') + 1, raw.lastIndexOf(';')))
const cases = [
  unchanged,
  ...[0, 0.85, 0.9, 1].map((delayed) => ({ ...unchanged, ev: 10, delayed })),
]
const table = [
  'prefix,new_ev_kwh_day,overnight_ev_pct,before_ev_kwh,tou_cad,tiered_cad,ulo_cad,lowest,gap_cad,minimum_evening_shift_pct_for_ulo',
]
const summary = []
for (const s of cases) {
  const count = { tier: 0, tou: 0, ulo: 0, tie: 0 }
  let close = 0
  for (const [code, area] of Object.entries(areas)) {
    const months = areaProfile(code, area).months
    const { total, days, cost, order } = compare(months, s)
    const gap = cost[order[1]] - cost[order[0]]
    const first = gap < 0.005 ? 'tie' : order[0]
    count[first]++
    if (gap < 12) close++
    table.push(
      [
        code,
        s.ev,
        s.ev ? Math.round(s.delayed * 100) : '',
        (total - s.ev * days).toFixed(4),
        ...plans.map((p) => cost[p].toFixed(4)),
        first,
        gap.toFixed(4),
        threshold(months, s) ?? 'unreachable',
      ].join(','),
    )
  }
  const title = s.ev
    ? '10 kWh/day, ' + Math.round(s.delayed * 100) + '% overnight'
    : 'Original usage'
  summary.push(
    '| ' + [title, count.tier, count.tou, count.ulo, count.tie, close].join(' | ') + ' |',
  )
}
const path = new URL('../pipeline/scenarios.csv', import.meta.url)
const data = table.join('\n') + '\n'
if (process.argv.includes('--check')) {
  if (readFileSync(path, 'utf8') !== data)
    throw new Error('Regenerate pipeline/scenarios.csv with node scripts/study.mjs')
  const study = readFileSync(new URL('../ANALYSIS.md', import.meta.url), 'utf8')
  if (!study.includes(summary.join('\n')))
    throw new Error('Study table disagrees with the scenario calculations')
} else writeFileSync(path, data)
console.log(summary.join('\n'))
