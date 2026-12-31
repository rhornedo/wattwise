import { calendar, local, type Profile, type Month } from './calendar.js'
import { parseGreen } from './green.js'
import { sum } from './rates.js'

type Reading = { start: number; duration: number; kwh: number }
function csvRow(line: string, row: number) {
  const columns: string[] = []
  // Deliberately exclude multiline fields. Only numeric energy and time fields are accepted.
  let pos = 0
  while (pos <= line.length) {
    const part = /^(?:"((?:[^"]|"")*)"|([^",]*))(,|$)/.exec(line.slice(pos))
    if (!part) throw new Error('Check the quotes on CSV line ' + row + '.')
    columns.push((part[1] ?? part[2]).trim())
    if (columns.length > 64)
      throw new Error('Too many columns. Download the two-column sample CSV.')
    pos += part[0].length
    if (!part[3]) break
  }
  return columns
}
export function csv(input: string): Reading[] {
  const lines = input
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r\n?|\n/)
  if (lines.length > 150001) throw new Error('Limit the file to 150,000 readings.')
  const head = csvRow(lines[0], 1).map((x) => x.toLowerCase().replace(/[\s_()\-]/g, ''))
  const index = (choices: string[]) => {
    const found = head.flatMap((h, i) => (choices.includes(h) ? [i] : []))
    if (found.length !== 1)
      throw new Error(
        'Use one start column and one kWh column. Download the sample to check the layout.',
      )
    return found[0]
  }
  const t = index(['start', 'timestamp', 'intervalstart', 'starttime', 'datetime', 'startdatetime'])
  const k = index(['kwh', 'usagekwh', 'consumptionkwh', 'energykwh', 'electricitykwh'])
  const d = head.indexOf('minutes')
  if (head.lastIndexOf('minutes') !== d) throw new Error('Use one minutes column.')
  return lines.slice(1).map((line, i) => {
    const n = i + 2,
      values = csvRow(line, n)
    if (values.length !== head.length)
      throw new Error('CSV line ' + n + ' has the wrong number of fields.')
    const time = values[t].replace(' ', 'T')
    const match =
      /^(\d{4}-\d\d-\d\d)T([01]\d|2[0-3]):([0-5]\d)(?::00(?:\.0{1,3})?)?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(
        time,
      )
    const stamp = Date.parse(time) / 1000
    if (
      !match ||
      !Number.isFinite(stamp) ||
      new Date(match[1] + 'T00:00Z').toISOString().slice(0, 10) !== match[1]
    )
      throw new Error(
        'Line ' +
          n +
          ' needs a valid interval start with an offset, like 2026-01-01T00:00:00-05:00 or 2026-01-01T05:00:00Z.',
      )
    if (!/^(?:\d+\.?\d*|\.\d+)$/.test(values[k]))
      throw new Error(
        'Line ' +
          n +
          ' needs a non-negative kWh value. Blank readings and net exports are unsupported.',
      )
    if (d !== -1 && !/^(15|30|60)$/.test(values[d]))
      throw new Error('Line ' + n + ' needs 15, 30 or 60 in the minutes column.')
    return {
      start: stamp,
      duration: d === -1 ? 3600 : Number(values[d]) * 60,
      kwh: Number(values[k]),
    }
  })
}

export function group(readings: Reading[], warnings: string[] = []): Profile {
  if (!readings.length) throw new Error('The file contains no interval readings.')
  if (readings.length > 150000)
    throw new Error('Export a shorter date range, up to 150,000 readings.')
  const ordered = readings.slice().sort((a, b) => a.start - b.start)
  const hours = new Map<number, { used: number; kwh: number }>()
  let last = -1
  for (const r of ordered) {
    if (
      !Number.isSafeInteger(r.start) ||
      ![900, 1800, 3600].includes(r.duration) ||
      r.start % r.duration
    )
      throw new Error(
        'Use quarter-hour, half-hour or hourly readings aligned to the clock. CSV defaults to one hour unless you specify minutes.',
      )
    if (!Number.isFinite(r.kwh) || r.kwh < 0 || r.kwh > (100 * r.duration) / 3600)
      throw new Error(
        'A reading falls outside the supported residential range of 0–100 kWh per hour. Check units, interval lengths and export channels.',
      )
    if (r.start < last)
      throw new Error(
        'Duplicate or overlapping readings near ' +
          new Date(r.start * 1000).toISOString() +
          '. Export just one meter with unique start times.',
      )
    last = r.start + r.duration
    const h = Math.floor(r.start / 3600) * 3600
    const entry = hours.get(h) ?? { used: 0, kwh: 0 }
    entry.used += r.duration
    entry.kwh += r.kwh
    hours.set(h, entry)
  }
  const first = local(ordered[0].start).day.slice(0, 7),
    end = local(last - 1).day.slice(0, 7)
  calendar(first)
  calendar(end)
  const months: Month[] = [],
    issues: string[] = []
  for (
    let m = first;
    m <= end;
    m = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 1)).toISOString().slice(0, 7)
  ) {
    const cal = calendar(m)
    const bins = Array(48).fill(0)
    let bad = 0,
      example = ''
    for (const { start, day, slot } of cal.entries) {
      const power = hours.get(start)
      if (!power || power.used !== 3600) {
        if (!bad) example = day + ' at ' + String(slot % 24).padStart(2, '0') + ':00'
        bad++
      } else bins[slot] += power.kwh
    }
    if (bad)
      issues.push(
        m +
          ' excluded. ' +
          bad +
          ' incomplete or missing hour' +
          (bad === 1 ? '' : 's') +
          ', starting ' +
          example +
          ' Toronto time.',
      )
    else months.push({ cal, kwh: bins })
  }
  if (!months.length)
    throw new Error(
      'No complete calendar month. ' + issues[0] + ' Try downloading an extra day at both ends.',
    )
  if (sum(months.map((m) => sum(m.kwh))) === 0)
    throw new Error('All complete months contain zero usage. Check the meter channel and units.')
  return {
    name: 'My meter',
    source: 'file',
    rows: ordered.length,
    months,
    issues,
    notes: [
      'Meter interval starts converted to Toronto time. Complete calendar months only. No missing hour is filled in. Meter accuracy has not been verified.',
      ...warnings,
    ],
  }
}

export function importFile(text: string) {
  if (text.length > 24 * 1024 * 1024) throw new Error('Choose a file smaller than 24 MB.')
  const { readings, warnings } = text.trimStart().startsWith('<')
    ? parseGreen(text)
    : { readings: csv(text), warnings: [] }
  return group(readings, warnings)
}
