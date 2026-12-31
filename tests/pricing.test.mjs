import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { areaProfile, calendar, local } from '../build/calendar.js'
import { compare, prices, threshold, unchanged, bill, sum, plans } from '../build/rates.js'
import { report } from '../build/report.js'

const text = readFileSync(new URL('../docs/areas.js', import.meta.url), 'utf8')
const areas = JSON.parse(text.slice(text.indexOf('=') + 1, text.lastIndexOf(';')))
const months = areaProfile('M5V', areas.M5V).months
const near = (got, expected, tolerance = 1e-7) =>
  assert.ok(Math.abs(got - expected) < tolerance, got + ' vs ' + expected)
test('winter and summer weekday TOU and ULO boundaries', () => {
  const h = [0, 6, 7, 10, 11, 15, 16, 17, 18, 19, 20, 21, 22, 23]
  for (const m of [1, 2, 3, 4, 11, 12]) {
    const key = '2026-' + String(m).padStart(2, '0')
    assert.deepEqual(
      h.map((t) => prices(key, t).tou),
      [9.1, 9.1, 18.9, 18.9, 14.6, 14.6, 14.6, 18.9, 18.9, 9.1, 9.1, 9.1, 9.1, 9.1],
    )
  }
  for (const m of [5, 6, 7, 8, 9, 10]) {
    const key = '2026-' + String(m).padStart(2, '0')
    assert.deepEqual(
      h.map((t) => prices(key, t).tou),
      [9.1, 9.1, 14.6, 14.6, 18.9, 18.9, 18.9, 14.6, 14.6, 9.1, 9.1, 9.1, 9.1, 9.1],
    )
  }
  assert.deepEqual(
    h.map((t) => prices('2026-07', t).ulo),
    [3.7, 3.7, 14.6, 14.6, 14.6, 14.6, 37.7, 37.7, 37.7, 37.7, 37.7, 14.6, 14.6, 3.7],
  )
  for (let h = 0; h < 24; h++) {
    assert.deepEqual(prices('2026-01', 24 + h), { tou: 9.1, ulo: h < 7 || h === 23 ? 3.7 : 9.1 })
  }
})
test('observed Boxing Day and summer holiday apply on the Toronto date', () => {
  for (const day of ['2026-12-28', '2027-12-27', '2027-12-28', '2026-08-03', '2025-10-13']) {
    const holiday = calendar(day.slice(0, 7)).entries.filter((e) => e.day === day)
    assert.equal(holiday.length, 24)
    assert.ok(holiday.every((e) => e.slot >= 24))
  }
  assert.equal(local(Date.parse('2026-07-02T03:59:00Z') / 1000).day, '2026-07-01')
  assert.throws(() => calendar('2028-01'))
})
test('a fresh tier allowance every month, including the April and May change', () => {
  const tier = (key, n) => {
    const kwh = Array(48).fill(0)
    kwh[6] = n
    return bill({ cal: calendar(key), kwh }, unchanged).cost.tier
  }
  near(tier('2026-04', 1000), 112)
  near(tier('2026-04', 1001), 112.132)
  near(tier('2026-05', 600), 67.2)
  near(tier('2026-05', 601), 67.332)
})
test('per-hour values independently recomputed from two raw IESO series', () => {
  for (const [area, energy, tou, tier, ulo, point] of [
    ['M5V', 3921.498903, 462.557271, 439.207877, 561.051468, 54],
    ['M4K', 7460.278692, 883.025205, 840.012673, 1073.598032, 53],
  ]) {
    const m = areaProfile(area, areas[area]).months
    const r = compare(m, unchanged)
    near(r.total, energy, 0.0001)
    for (const p of plans) near(r.cost[p], { tou, tier, ulo }[p], 0.0001)
    assert.equal(threshold(m, unchanged), point)
    assert.equal(r.workdays, 251)
  }
})
test('first selectable charging share, including the practical case of 10 kWh per day', () => {
  const s = { ...unchanged, ev: 10 }
  assert.equal(threshold(months, s, 'delayed'), 90)
  assert.equal(compare(months, { ...s, delayed: 0.85 }).order[0], 'tou')
  assert.equal(compare(months, { ...s, delayed: 0.9 }).order[0], 'ulo')
  assert.equal(threshold(months, s), 0)
  assert.equal(threshold(months, { ...s, delayed: 0 }), null)
})
test('all published areas conserve energy and both break-even controls are minimal', () => {
  assert.equal(Object.keys(areas).length, 342)
  for (const [code, area] of Object.entries(areas)) {
    const m = areaProfile(code, area).months
    assert.ok(area.min > 0 && area.max >= area.min)
    const base = compare(m, unchanged)
    assert.ok(m.every((b) => b.kwh.length === 48 && b.kwh.every((v) => v >= 0)))
    assert.equal(sum(m.map((b) => b.cal.entries.length)), 8760)
    for (const s of [unchanged, { shift: 0.27, ev: 10, delayed: 0.45 }]) {
      const r = compare(m, s)
      near(r.total, base.total + 365 * s.ev)
      near(r.moved, s.shift * r.available)
      const other = compare(m, { ...s, shift: 1, delayed: 0.1 })
      near(r.cost.tier, other.cost.tier)
      for (const lever of ['shift', 'delayed']) {
        const n = threshold(m, s, lever)
        const wins = (percent) => {
          const cost = compare(m, { ...s, [lever]: percent / 100 }).cost
          return cost.ulo < Math.min(cost.tou, cost.tier) - 1e-8
        }
        if (n === null) assert.ok(!wins(100))
        else {
          assert.ok(wins(n))
          if (n > 0) assert.ok(!wins(n - (lever === 'shift' ? 1 : 5)))
        }
      }
    }
  }
})
test('monthly and detailed exports reconcile, contain no meter identifiers and preserve cents', () => {
  const s = { shift: 0.76, delayed: 0.55, ev: 9 }
  const r = compare(months, s)
  const exportRows = (detail) =>
    report(r, s, 'private filename', 'tou', detail)
      .trim()
      .split('\n')
      .slice(1)
      .map((line) => line.split(','))
  const monthly = exportRows(false),
    bins = exportRows(true)
  assert.equal(monthly.length, 12)
  assert.equal(bins.length, 576)
  assert.ok(bins.every((row) => row[0] === 'meter'))
  near(sum(bins.map((row) => +row[13])), r.cost.tou, 0.00001)
  near(sum(bins.map((row) => +row[14])), r.cost.ulo, 0.00001)
  near(
    sum(monthly.map((row) => (row[11] * row[13] + row[12] * row[14]) / 100)),
    r.cost.tier,
    0.00001,
  )
  near(sum(bins.map((row) => +row[10])), r.total, 0.00001)
})
