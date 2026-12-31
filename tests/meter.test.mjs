import test from 'node:test'
import assert from 'node:assert/strict'
import { calendar } from '../build/calendar.js'
import { csv, group, importFile } from '../build/import.js'
import { sum } from '../build/rates.js'
import { DOMParser } from '@xmldom/xmldom'
globalThis.DOMParser = DOMParser

function month(key, duration = 3600) {
  return calendar(key).entries.flatMap(({ start }) =>
    Array.from({ length: 3600 / duration }, (_, n) => ({
      start: start + n * duration,
      duration,
      kwh: duration / 3600,
    })),
  )
}
test('autumn repeat and spring gap both count as complete months', () => {
  for (const [key, expected] of [
    ['2025-11', 721],
    ['2026-03', 743],
    ['2024-02', 696],
  ]) {
    const list = month(key)
    assert.equal(list.length, expected)
    assert.equal(sum(group(list.reverse()).months[0].kwh), expected)
  }
  assert.equal(
    calendar('2025-11').entries.filter((e) => e.day === '2025-11-02' && e.slot === 25).length,
    2,
  )
  assert.equal(
    calendar('2026-03').entries.filter((e) => e.day === '2026-03-08' && e.slot === 26).length,
    0,
  )
})
test('calendar with missing months excludes full gaps and incomplete edges', () => {
  const p = group([...month('2026-01').slice(3), ...month('2026-03')])
  assert.equal(p.months.length, 1)
  assert.equal(p.issues.length, 2)
  assert.match(p.issues[0], /3 incomplete/)
  assert.match(p.issues[1], /672 incomplete/)
})
test('duplicate intervals, partial hours, invalid usage and zero-only files are blocked', () => {
  const data = month('2025-11', 900)
  assert.throws(() => group([data[0], ...data]), /overlapping/)
  assert.throws(() => group(data.slice(1)), /1 incomplete/)
  assert.throws(() => group([{ ...data[0], kwh: -1 }]), /range/)
  assert.throws(() => group(data.map((r) => ({ ...r, kwh: 0 }))), /zero/)
  assert.throws(() => group([{ ...data[0], start: 0 }]), /2024/)
})
test('quoted CSV, offset convention and explicit interval units', () => {
  const rows = month('2026-03', 1800).map(
    (r) => new Date(r.start * 1000).toISOString() + ',30,"0.5"',
  )
  const p = importFile(['"start",minutes,"usage (kWh)"', ...rows].join('\r\n'))
  assert.equal(sum(p.months[0].kwh), 743)
  assert.equal(
    csv('start,kWh\n2026-02-01T00:00-05:00,.251')[0].start,
    Date.UTC(2026, 1, 1, 5) / 1000,
  )
})
test('CSV cannot silently misread local times, blanks, duplicate fields, invalid dates or kW', () => {
  for (const row of [
    '2026-01-01 00:00,1',
    '2026-01-01T00:00Z,',
    '2026-02-31T00:00Z,1',
    '2026-01-01T00:00Z,-1',
    '2026-01-01T00:00Z,1,2',
  ])
    assert.throws(() => csv('start,kWh\n' + row))
  assert.throws(() => csv('start,kWh,kWh\n2026-01-01T00:00Z,1,1'))
  assert.throws(() => csv('start,kW\n2026-01-01T00:00Z,1'))
})
test('a complete XML month agrees with the equivalent set of half hours', () => {
  const records = month('2026-03', 1800)
  const xml =
    '<feed xmlns="http://www.w3.org/2005/Atom"><entry><content><ReadingType xmlns="http://naesb.org/espi"><uom>72</uom><powerOfTenMultiplier>0</powerOfTenMultiplier><intervalLength>1800</intervalLength><accumulationBehaviour>4</accumulationBehaviour><flowDirection>1</flowDirection></ReadingType></content></entry><entry><content><IntervalBlock xmlns="http://naesb.org/espi"><interval><start>' +
    records[0].start +
    '</start><duration>' +
    records.length * 1800 +
    '</duration></interval>' +
    '<IntervalReading><value>500</value></IntervalReading>'.repeat(records.length) +
    '</IntervalBlock></content></entry></feed>'
  const actual = importFile(xml)
  assert.deepEqual(actual.months[0].kwh, group(records).months[0].kwh)
  assert.equal(actual.notes.length, 2)
})
