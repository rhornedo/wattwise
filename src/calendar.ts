import dates from './holidays.json' with { type: 'json' }

const holidays = new Set(dates)
const formatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Toronto',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
})
const cache = new Map<string, Calendar>()
export interface Calendar {
  key: string
  days: number
  workdays: number
  entries: { start: number; day: string; slot: number }[]
  counts: number[]
  holidays: string[]
}
export interface Month {
  cal: Calendar
  kwh: number[]
}
export interface Area {
  min: number
  max: number
  mwh: number[]
}
export interface Profile {
  name: string
  months: Month[]
  notes: string[]
  issues: string[]
  source: 'file' | 'area'
  rows: number
}

export function local(utcSeconds: number) {
  // Seconds since the Unix epoch, explicitly independent of the user's computer zone.
  const parts = formatter.formatToParts(utcSeconds * 1000)
  const get = (field: string) => parts.find((p) => p.type === field)!.value
  return { day: get('year') + '-' + get('month') + '-' + get('day'), hour: Number(get('hour')) }
}

export function calendar(key: string): Calendar {
  const found = cache.get(key)
  if (found) return found
  if (!/^202[4-7]-(0[1-9]|1[012])$/.test(key))
    throw new Error(
      'Use meter data from 2024 through 2027. Other holiday calendars are not supported.',
    )
  const [year, month] = key.split('-').map(Number)
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const cal: Calendar = {
    key,
    days,
    workdays: 0,
    entries: [],
    counts: Array(48).fill(0),
    holidays: [],
  }
  const begin = Date.UTC(year, month - 1, 1) / 1000
  for (let t = begin + 4 * 3600; t < begin + days * 86400 + 5 * 3600; t += 3600) {
    const { day, hour } = local(t)
    if (day.slice(0, 7) !== key) continue
    const dow = new Date(day + 'T00:00:00Z').getUTCDay()
    const rest = dow === 0 || dow === 6 || holidays.has(day)
    if (hour === 0 && !rest) cal.workdays++
    if (hour === 0 && holidays.has(day)) cal.holidays.push(day)
    const slot = hour + (rest ? 24 : 0)
    cal.counts[slot]++
    cal.entries.push({ start: t, day, slot })
  }
  cache.set(key, cal)
  return cal
}

export function areaProfile(code: string, area: Area): Profile {
  if (!area || area.mwh.length !== 576 || area.mwh.some((w) => !Number.isFinite(w) || w < 0))
    throw new Error(
      'This area does not have a complete year. Try another prefix or import your meter data.',
    )
  const months = Array.from({ length: 12 }, (_, i) => ({
    cal: calendar(new Date(Date.UTC(2025, 9 + i, 1)).toISOString().slice(0, 7)),
    kwh: area.mwh.slice(48 * i, 48 * i + 48).map((v) => v / 1_000_000),
  }))
  return {
    name: code,
    months,
    rows: 8760,
    source: 'area',
    issues: [],
    notes: [
      'IESO residential Time-of-Use customers in ' +
        code +
        '. Between ' +
        area.min.toLocaleString('en-CA') +
        ' and ' +
        area.max.toLocaleString('en-CA') +
        ' premises contributed per hour.',
      'One average usage profile. Your appliances, heating and charging schedule can change the result. Pricing the average profile does not give the average customer’s bill.',
      'Hourly totals divided by the matching premise count. Hour-ending data treated as fixed EST and converted to Toronto time. IESO privacy aggregation changed in February 2026.',
    ],
  }
}
