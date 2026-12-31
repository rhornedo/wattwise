import { type Result, type Plan, type Scenario, plans, prices, rates, asOf } from './rates.js'

export function report(r: Result, s: Scenario, source: string, current: Plan, details = false) {
  const common = [
    'profile',
    'price_card',
    'current_plan',
    'evening_shift_pct',
    'extra_ev_kwh_day',
    'ev_overnight_pct',
    'month',
  ]
  const columns = details
    ? [
        'day_class',
        'starting_hour_ET',
        'hours',
        'kwh',
        'tou_cent_kwh',
        'ulo_cent_kwh',
        'tou_cad',
        'ulo_cad',
      ]
    : [
        'kwh',
        'tou_cad',
        'tiered_cad',
        'ulo_cad',
        'tier1_kwh',
        'tier2_kwh',
        'tier1_cent_kwh',
        'tier2_cent_kwh',
        'moved_kwh',
        'lowest',
        'gap_to_next_cad',
      ]
  const lines = [common.concat(columns).join(',')]
  // Only the known three-character area key or a fixed label can reach a file.
  const safe = /^[KLMN][0-9][A-Z]$/.test(source) ? source : 'meter'
  for (const row of r.rows) {
    const prefix = [
      safe,
      asOf,
      current,
      Math.round(s.shift * 100),
      s.ev,
      s.ev ? Math.round(100 * s.delayed) : 0,
      row.cal.key,
    ]
    if (details) {
      row.k.forEach((n, slot) => {
        const p = prices(row.cal.key, slot)
        lines.push(
          [
            ...prefix,
            slot < 24 ? 'working_day' : 'weekend_holiday',
            slot % 24,
            row.cal.counts[slot],
            n.toFixed(8),
            p.tou,
            p.ulo,
            ((n * p.tou) / 100).toFixed(8),
            ((n * p.ulo) / 100).toFixed(8),
          ].join(','),
        )
      })
    } else {
      const gap = row.cost[row.order[1]] - row.cost[row.order[0]]
      lines.push(
        [
          ...prefix,
          row.total.toFixed(8),
          ...plans.map((p) => row.cost[p].toFixed(8)),
          Math.min(row.total, row.limit).toFixed(8),
          Math.max(0, row.total - row.limit).toFixed(8),
          rates.tier.low,
          rates.tier.high,
          row.moved.toFixed(8),
          gap < 1e-8 ? 'tie' : row.order[0],
          gap.toFixed(8),
        ].join(','),
      )
    }
  }
  return lines.join('\r\n') + '\r\n'
}
