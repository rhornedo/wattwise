import { areaProfile, calendar, type Area, type Profile, type Month } from './calendar.js'
import {
  compare,
  threshold,
  short,
  plans,
  names,
  sum,
  rates,
  unchanged,
  type Plan,
  type Scenario,
  type Result,
} from './rates.js'
import { importFile } from './import.js'
import { report } from './report.js'

declare global {
  interface Window {
    WATTWISE_AREAS: Record<string, Area>
  }
}
const areas = window.WATTWISE_AREAS ?? {}
const $ = (id: string) => document.getElementById(id)!
const input = (id: string) => $(id) as HTMLInputElement
const dialog = (id: string) => $(id) as HTMLDialogElement
const detail = (id: string) => $(id) as HTMLDetailsElement
const text = (id: string, value: string | number) => {
  $(id).textContent = String(value)
}
const num = (v: number, d = 1) =>
  v.toLocaleString('en-CA', { maximumFractionDigits: d, minimumFractionDigits: d })
const money = (v: number) => '$' + num(v, 2)
const monthName = (m: string) =>
  new Date(m + '-01T00:00Z').toLocaleDateString('en-CA', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
const stamp = (h: number) => (h % 12 || 12) + (h < 12 ? ' am' : ' pm')
const jump = (id: string) => $(id).scrollIntoView({ block: 'start' })
const today = () => input('current').value as Plan

let area = 'M5V',
  profile: Profile,
  months: Month[],
  baseline: Result,
  result: Result,
  scenario: Scenario
let day = 0,
  focusHour = 18,
  average = false,
  flip: number | null = null
let byHour: number[] = [],
  countDays = 0
let fileVersion = 0,
  evPoint: number | null = null
function duration(rows: Month[]) {
  const start = monthName(rows[0].cal.key)
  return rows.length === 1 ? start : start + ' – ' + monthName(rows[rows.length - 1].cal.key)
}
function notice(id: string, content = '') {
  if (id === 'err') {
    for (const el of ['export', 'csv']) ($(el) as HTMLButtonElement).disabled = !!content
  }
  $(id).hidden = !content
  text(id, content)
}
function errorMessage(e: unknown) {
  return e instanceof Error ? e.message : 'This file could not be read. Check its format.'
}
function refreshBase() {
  months = profile.months
  const ref = sum(months.map((m) => sum(m.kwh))) / months.length
  const target = input('scale').valueAsNumber
  input('scale').placeholder = ref.toFixed(1)
  if (profile.source === 'area' && input('scale').value && Number.isFinite(target)) {
    const ratio = target / ref
    months = months.map((m) => ({ cal: m.cal, kwh: m.kwh.map((n) => n * ratio) }))
  }
  baseline = compare(months, unchanged)
  const totalHours = sum(months.map((m) => m.cal.entries.length))
  const source =
    profile.source === 'file'
      ? 'My meter'
      : profile.name + (input('scale').value ? ' · Scaled estimate' : ' · Area estimate')
  text(
    'source',
    source +
      '  ·  ' +
      duration(months) +
      '  ·  ' +
      num(totalHours, 0) +
      ' hours  ·  ' +
      num(baseline.total, 0) +
      ' kWh before changes',
  )
  const flags = profile.issues.slice()
  if (profile.source === 'file') {
    flags.push(...profile.notes.slice(1))
    if (months.length < 12)
      flags.push(
        'Only ' +
          months.length +
          ' complete month' +
          (months.length === 1 ? '' : 's') +
          ' included. Other seasons can change the result.',
      )
  }
  notice(
    'warning',
    flags.length
      ? flags[0] + (flags.length > 1 ? ' See Data checks for ' + (flags.length - 1) + ' more.' : '')
      : '',
  )
  const notes = [
    ...profile.notes,
    ...profile.issues,
    num(profile.rows, 0) +
      (profile.source === 'file' ? ' intervals read. ' : ' area hours. ') +
      num(totalHours, 0) +
      ' hours used across ' +
      months.length +
      ' complete months. No overlapping intervals.',
    'Observed holidays included in weekend pricing. ' +
      (months.flatMap((m) => m.cal.holidays).join(', ') || 'None in this period.'),
  ]
  const list = document.createElement('ul')
  for (const m of months) {
    const li = document.createElement('li')
    li.textContent =
      monthName(m.cal.key) +
      ' · ' +
      m.cal.entries.length +
      ' hours · ' +
      m.cal.workdays +
      ' working days · ' +
      num(sum(m.kwh), 2) +
      ' kWh before changes'
    list.append(li)
  }
  $('checks').replaceChildren(
    ...notes.map((note) => {
      const p = document.createElement('p')
      p.textContent = note
      return p
    }),
    list,
  )
  render()
}
function displayResults(ready: boolean) {
  for (const el of document.querySelectorAll<HTMLElement>(
    '.sourceLine,#compare,.switch,#months,#audit-section',
  )) {
    el.hidden = !ready
  }
  input('current').disabled = !ready
  input('compareNow').disabled = !ready
}
function load(p: Profile) {
  displayResults(true)
  text('exportText', '')
  const retainUsage =
    p.source === 'area' && profile?.source === 'area' && input('scale').validity.valid
  profile = p
  notice('err')
  const file = p.source === 'file'
  $('area-form').hidden = file
  $('scale-field').hidden = file
  $('meter-field').hidden = !file
  document.querySelector('.controls')!.classList.toggle('fileLoaded', file)
  if (!retainUsage) input('scale').value = ''
  input('area').value = area
  input('meter').value = ''
  reset(false)
  refreshBase()
}
function reset(renderNow = true) {
  input('shift').value = '0'
  input('evOn').checked = false
  input('ev').value = '10'
  input('delay').value = '100'
  day = 0
  focusHour = 18
  if (renderNow) render()
}
function capText(r: Result) {
  return average
    ? 'monthly average'
    : r.rows.length === 1
      ? 'one month'
      : 'over ' + r.rows.length + ' months'
}

function render() {
  const evOn = input('evOn').checked
  $('evTools').hidden = !evOn
  scenario = {
    shift: +input('shift').value / 100,
    ev: evOn ? +input('ev').value : 0,
    delayed: +input('delay').value / 100,
  }
  const { shift, ev, delayed } = scenario
  const c = today()
  const r = (result = compare(months, scenario))
  const { cost, order, rows, available } = r
  const divisor = average ? rows.length : 1
  const [first, second] = order
  const lead = cost[second] - cost[first]
  const near = lead / divisor < 0.005
  const same = r.cost[c] - r.cost[first] < 0.005 * divisor
  const save = (cost[c] - cost[first]) / divisor
  text('bestLabel', (near ? 'Effectively tied' : 'Lowest energy charge') + ' · ' + capText(r))
  text(
    'winner',
    near
      ? order
          .filter((p) => cost[p] - cost[first] < 0.005 * divisor)
          .map((p) => short[p])
          .join(' / ')
      : names[first],
  )
  text(
    'saving',
    same
      ? near
        ? 'No material difference at this precision.'
        : 'Your selected plan costs ' + money(lead / divisor) + ' less than ' + names[second] + '.'
      : money(save) + ' less than ' + names[c] + ' for the same usage.',
  )
  $('ranks').innerHTML = order
    .map(
      (p) =>
        '<div class="rank ' +
        (cost[p] - cost[first] < 0.005 * divisor ? 'leader' : '') +
        '"><div class="rankTitle"><span>' +
        names[p] +
        (p === c ? ' <small>Current</small>' : '') +
        '</span><strong>' +
        money(cost[p] / divisor) +
        '</strong></div><div class="track"><i style="width:' +
        (100 * cost[p]) / Math.max(0.01, cost[order[2]]) +
        '%"></i></div></div>',
    )
    .join('')
  const diff = (cost[first] - baseline.cost[c]) / divisor
  const effect =
    shift > 0 || evOn
      ? Math.abs(diff) < 0.005
        ? 'No change from your original ' + short[c] + ' estimate. '
        : 'With these changes, ' +
          money(Math.abs(diff)) +
          (diff > 0 ? ' more' : ' less') +
          ' than your original ' +
          short[c] +
          ' estimate. '
      : ''
  text(
    'costBasis',
    (lead / rows.length < 1
      ? 'Close call. The two lowest plans differ by under $1 a month on average. '
      : '') +
      effect +
      'Energy only · Nov 2026 rates. Excludes delivery, tax, rebates and other charges.',
  )
  text('shiftLabel', Math.round(shift * 100) + '%')
  text(
    'moveHint',
    num(r.moved / r.workdays, 2) +
      ' of ' +
      num(available / r.workdays, 2) +
      ' kWh per working day moved from 4–9 pm. Total use stays the same.',
  )
  text('evLabel', ev + ' kWh')
  text('delayLabel', Math.round(delayed * 100) + '%')
  if (evOn) {
    const alt = compare(months, { ...scenario, delayed: 0 })
    evPoint = threshold(months, scenario, 'delayed')
    text(
      'evThreshold',
      evPoint === null
        ? 'Even charging entirely overnight would not make Ultra-Low Overnight strictly cheapest with this household load.'
        : evPoint === 0
          ? 'Ultra-Low Overnight costs least even if all added EV charging happens in the evening.'
          : 'With this household schedule, Ultra-Low Overnight first wins at ' +
            evPoint +
            '% overnight charging (' +
            num((ev * evPoint) / 100, 2) +
            ' kWh/day), in 5% steps.',
    )
    $('tryEV').hidden = evPoint === null || evPoint === 0 || evPoint === Math.round(delayed * 100)
    text('tryEV', 'Try ' + evPoint + '% overnight →')
    text(
      'evHint',
      num(ev * delayed, 2) +
        ' kWh overnight and ' +
        num(ev * (1 - delayed), 2) +
        ' kWh from 5–9 pm. On ' +
        short[first] +
        ', delaying this charge saves ' +
        money(Math.max(0, alt.cost[first] - cost[first]) / divisor) +
        ' vs charging entirely in the evening (' +
        capText(r) +
        ').',
    )
  }
  flip = threshold(months, scenario)
  text(
    'flipHead',
    flip === null
      ? 'No outright win for overnight pricing'
      : flip === 0
        ? 'Overnight pricing already wins'
        : 'When would overnight pricing win?',
  )
  text(
    'flip',
    flip === null
      ? 'Even moving all eligible evening use to 11 pm would not put Ultra-Low Overnight ahead of both other plans.'
      : flip === 0
        ? 'With this charging schedule, Ultra-Low Overnight is the lowest-cost plan before shifting any household use.'
        : 'Move ' +
          flip +
          '% of 4–9 pm weekday use to 11 pm, about ' +
          num((available * flip) / 100 / r.workdays, 2) +
          ' kWh per working day. That’s the first whole percent where Ultra-Low Overnight beats both alternatives.',
  )
  const partial = compare(months, { ...scenario, shift: Math.floor((flip ?? 100) / 2) / 100 })
  const half = Math.floor((flip ?? 100) / 2)
  text(
    'sensitivity',
    flip === 0
      ? 'Confirm your overnight schedule is realistic before switching.'
      : 'At ' +
          half +
          '% shifted, ' +
          names[partial.order[0]] +
          ' costs least. Only count appliances you can actually reschedule.',
  )
  $('try').hidden = flip === null || flip === 0
  text('try', flip === Math.round(shift * 100) ? 'Reset shift' : 'Try ' + flip + '% →')
  const wins = rows.filter((m) => m.cost[first] - m.cost[m.order[0]] < 0.005).length
  text(
    'robust',
    names[first] +
      ' is lowest or tied in ' +
      wins +
      ' of ' +
      rows.length +
      ' months. ' +
      num(r.total, 1) +
      ' kWh in this scenario.' +
      (evOn ? ' Includes ' + num(ev * r.days, 0) + ' kWh of new charging.' : ''),
  )
  function cells(label: string, total: number, costs: Result['cost'], sorted: Plan[]) {
    const tied = sorted.filter((p) => costs[p] - costs[sorted[0]] < 0.005)
    return (
      '<tr><td>' +
      label +
      '</td><td>' +
      num(total) +
      '</td>' +
      plans
        .map(
          (p) => '<td class="' + (tied.includes(p) ? 'low' : '') + '">' + money(costs[p]) + '</td>',
        )
        .join('') +
      '<td>' +
      tied.map((p) => short[p]).join(' / ') +
      '</td></tr>'
    )
  }
  $('monthly').innerHTML = rows
    .map((m) => cells(monthName(m.cal.key), m.total, m.cost, m.order))
    .join('')
  $('totals').innerHTML = cells('Total', r.total, r.cost, r.order)
  draw()
}
function inspect(hour: number) {
  focusHour = hour
  const bars = $('chart').querySelectorAll('button')
  bars.forEach((el, i) => {
    el.tabIndex = i === hour ? 0 : -1
    el.setAttribute('aria-pressed', String(i === hour))
  })
  text(
    'hourRead',
    stamp(hour) +
      ' – ' +
      stamp((hour + 1) % 24) +
      '  ·  ' +
      num(byHour[hour], 3) +
      ' kWh on an average ' +
      (day ? 'weekend or holiday' : 'working day'),
  )
}
function draw() {
  document
    .querySelectorAll<HTMLButtonElement>('[data-day]')
    .forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.day) === day)))
  countDays = day === 0 ? result.workdays : result.days - result.workdays
  byHour = Array.from(
    { length: 24 },
    (_, i) => sum(result.rows.map((r) => r.k[i + day])) / countDays,
  )
  text('daily', num(sum(byHour)) + ' kWh / day')
  const peak = Math.max(...byHour, 0.001)
  $('chart')
    .querySelectorAll('button')
    .forEach((button, i) => {
      button.setAttribute('aria-label', stamp(i) + ', ' + num(byHour[i], 3) + ' kWh')
      button.querySelector('i')!.style.height = (byHour[i] / peak) * 96 + '%'
    })
  inspect(focusHour)
}
for (let h = 0; h < 24; h++) {
  const b = document.createElement('button')
  b.className = 'bar ' + (h < 7 || h === 23 ? 'overnight' : h >= 16 && h < 21 ? 'evening' : '')
  b.append(document.createElement('i'))
  b.onpointerenter = b.onclick = b.onfocus = () => inspect(h)
  b.onkeydown = (e) => {
    if (['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) {
      e.preventDefault()
      const next =
        e.key === 'Home' ? 0 : e.key === 'End' ? 23 : (h + (e.key === 'ArrowRight' ? 1 : 23)) % 24
      ;($('chart').children[next] as HTMLButtonElement).focus()
    }
  }
  $('chart').append(b)
}
function selectArea() {
  const code = input('area').value.toUpperCase().trim()
  if (!Object.hasOwn(areas, code)) {
    notice(
      'err',
      'No complete year for that prefix. Results still show ' +
        area +
        '. Choose one of the listed prefixes or import your meter file.',
    )
    return
  }
  if (!input('scale').validity.valid) {
    notice('err', 'Enter 1 to 20,000 kWh or clear the field, then compare plans.')
    return
  }
  if (code !== area) {
    area = code
    load(areaProfile(code, areas[code]))
  } else scale()
}
input('area').oninput = () => {
  if (input('area').value.length === 3) selectArea()
  else notice('err', 'Showing ' + area + ' until you enter a complete prefix.')
}
$('area-form').onsubmit = (event) => {
  event.preventDefault()
  compareNow()
}
function compareNow() {
  if (profile.source === 'area') selectArea()
  if (!$('err').hidden) {
    input(input('scale').validity.valid ? 'area' : 'scale').focus()
    return
  }
  $('compare').focus({ preventScroll: true })
  jump('compare')
}
$('compareNow').onclick = compareNow
function scale() {
  if (!input('scale').validity.valid) {
    notice(
      'err',
      'Enter 1 to 20,000 kWh or clear the field. The previous calculation is still shown.',
    )
    return
  }
  if (input('area').value.toUpperCase() === area) notice('err')
  refreshBase()
}
input('scale').oninput = scale
$('unscale').onclick = () => {
  input('scale').value = ''
  scale()
}
$('current').onchange = render
for (const id of ['evOn', 'ev', 'shift', 'delay']) input(id).oninput = render
$('reset').onclick = () => reset()
$('tryEV').onclick = () => {
  if (evPoint === null) return
  input('delay').value = String(evPoint)
  day = 0
  focusHour = 23
  render()
  jump('compare')
}
$('try').onclick = () => {
  input('shift').value = String(Math.round(scenario.shift * 100) === flip ? 0 : flip)
  day = 0
  focusHour = 23
  render()
  jump('compare')
}
document.querySelectorAll<HTMLButtonElement>('[data-day]').forEach(
  (b) =>
    (b.onclick = () => {
      day = Number(b.dataset.day)
      draw()
    }),
)
document.querySelectorAll<HTMLButtonElement>('[data-period]').forEach(
  (b) =>
    (b.onclick = () => {
      average = b.dataset.period === 'monthly'
      document
        .querySelectorAll('[data-period]')
        .forEach((el) => el.setAttribute('aria-pressed', String(el === b)))
      render()
    }),
)
$('auditBtn').onclick = () => {
  detail('audit').open = true
  jump('audit-section')
}
$('help').onclick = () => {
  detail('methodBody').open = true
}
if (location.hash === '#method') detail('methodBody').open = true
$('import').onclick = () => {
  text('fileStatus', '')
  dialog('importModal').showModal()
}
$('forget').onclick = () => {
  fileVersion++
  if (!areas[area]) {
    // Meter imports work even when the area asset is missing. Discard the page in that case.
    displayResults(false)
    input('meter').value = ''
    location.reload()
    return
  }
  load(areaProfile(area, areas[area]))
}
async function read(file?: File) {
  if (!file) return
  const version = ++fileVersion
  input('meter').value = ''
  text('fileStatus', 'Checking readings…')
  try {
    if (/\.zip$/i.test(file.name))
      throw new Error('Unzip the download first. Choose one XML or CSV file inside it.')
    if (file.size > 24 * 1024 * 1024)
      throw new Error('File is larger than 24 MB. Export a shorter date range.')
    const raw = await file.text()
    if (version !== fileVersion || !dialog('importModal').open) return
    const p = importFile(raw)
    load(p)
    dialog('importModal').close()
    jump('source')
  } catch (e) {
    if (version === fileVersion) text('fileStatus', errorMessage(e))
  }
}
input('meter').onchange = () => read(input('meter').files?.[0])
const drop = $('drop')
drop.ondragover = (e) => {
  e.preventDefault()
  drop.classList.add('over')
}
drop.ondragleave = () => drop.classList.remove('over')
drop.ondrop = (e) => {
  e.preventDefault()
  drop.classList.remove('over')
  if (e.dataTransfer?.files.length !== 1) {
    text('fileStatus', 'Choose one file at a time.')
    return
  }
  read(e.dataTransfer.files[0])
}
dialog('importModal').onclose = () => {
  fileVersion++
  input('meter').value = ''
  text('fileStatus', '')
}
document
  .querySelectorAll<HTMLButtonElement>('dialog .close')
  .forEach((b) => (b.onclick = () => b.closest('dialog')!.close()))
function download(content: string, name: string) {
  const a = document.createElement('a')
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }))
  a.href = url
  a.download = 'wattwise-' + name + '.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 3000)
}
$('template').onclick = () => {
  const data = calendar('2026-01').entries.map(
    ({ start, slot }) =>
      new Date(start * 1000).toISOString() +
      ',' +
      (slot % 24 >= 16 && slot % 24 < 21 ? '0.92' : '0.42') +
      ',60',
  )
  download(['start,kWh,minutes', ...data].join('\r\n'), 'synthetic-example')
}
$('export').onclick = () => {
  text(
    'exportText',
    profile.name +
      ' · ' +
      duration(months) +
      ' · ' +
      num(result.total, 1) +
      ' kWh · ' +
      Math.round(scenario.shift * 100) +
      '% shifted · ' +
      scenario.ev +
      ' extra kWh/day',
  )
  dialog('exportModal').showModal()
}
$('print').onclick = () => {
  dialog('exportModal').close()
  window.print()
}
$('save').onclick = $('csv').onclick = () =>
  download(report(result, scenario, profile.name, today()), 'monthly')
$('hours').onclick = () =>
  download(report(result, scenario, profile.name, today(), true), 'calculation')
const { tou, ulo, tier } = rates
$('rateCard').innerHTML =
  '<p><b>Time-of-Use</b> · ' +
  tou.off +
  '¢/kWh off-peak, ' +
  tou.mid +
  '¢ mid-peak, ' +
  tou.on +
  '¢ on-peak. On weekdays, 7 pm–7 am is off-peak. Summer peak is 11 am–5 pm. Winter peaks are 7–11 am and 5–7 pm. Remaining weekday hours are mid-peak.</p><p><b>Ultra-Low Overnight</b> · ' +
  ulo.overnight +
  '¢/kWh every night from 11 pm–7 am. Weekdays 4–9 pm cost ' +
  ulo.on +
  '¢. Other daytime hours cost ' +
  ulo.mid +
  '¢ on weekdays and ' +
  ulo.weekend +
  '¢ on weekends and holidays.</p><p><b>Tiered</b> · ' +
  tier.low +
  '¢/kWh for the first ' +
  tier.summer +
  ' kWh per summer month or ' +
  tier.winter +
  ' kWh per winter month. Additional kWh cost ' +
  tier.high +
  '¢.</p>'
if (areas && areas[area]) {
  for (const code of Object.keys(areas)) {
    const option = document.createElement('option')
    option.value = code
    $('areas').append(option)
  }
  load(areaProfile(area, areas[area]))
} else {
  displayResults(false)
  $('area-form').hidden = true
  $('scale-field').hidden = true
  notice('err', 'Area data could not load. Reload the planner or import a meter file.')
}
