import assert from 'node:assert/strict'
import test from 'node:test'
import { DOMParser } from '@xmldom/xmldom'
import { parseGreen } from '../build/green.js'

// Production uses the browser parser. Throw for malformed XML as the browser's
// parsererror element would, and never print uploaded text in a diagnostic.
globalThis.DOMParser = class extends DOMParser {
  constructor() {
    super({
      onError: () => {
        throw new Error('Malformed test fixture')
      },
    })
  }
}

const ns = 'http://naesb.org/espi'
const point = 'https://power.example/UsagePoint/1'
const meter = point + '/MeterReading/1'
const typeUrl = 'https://power.example/ReadingType/1'
const start = 1730610000 // Two consecutive UTC hours spanning Toronto's repeated 1 a.m.
const link = (rel, href, type = '') =>
  '<link rel="' + rel + '" href="' + href + '" type="' + type + '"/>'
const entry = (payload, links = '') =>
  '<entry>' + links + '<content>' + payload + '</content></entry>'
const feed = (payload) =>
  '<feed xmlns="http://www.w3.org/2005/Atom" xmlns:e="' + ns + '">' + payload + '</feed>'
const usage = entry(
  '<e:UsagePoint><e:ServiceCategory><e:kind>0</e:kind></e:ServiceCategory></e:UsagePoint>',
  link('self', point),
)
const metering = entry(
  '<e:MeterReading/>',
  link('self', meter) + link('up', point) + link('related', typeUrl, 'espi-entry/ReadingType'),
)
function type(extra = '', id = typeUrl) {
  return entry(
    '<e:ReadingType><e:accumulationBehaviour>4</e:accumulationBehaviour>' +
      '<e:commodity>1</e:commodity><e:flowDirection>1</e:flowDirection>' +
      '<e:intervalLength>3600</e:intervalLength><e:kind>12</e:kind>' +
      '<e:powerOfTenMultiplier>0</e:powerOfTenMultiplier><e:uom>72</e:uom>' +
      extra +
      '</e:ReadingType>',
    link('self', id),
  )
}
const range = (t, d) => '<e:start>' + t + '</e:start><e:duration>' + d + '</e:duration>'
const quality = (code) => '<e:ReadingQuality><e:quality>' + code + '</e:quality></e:ReadingQuality>'
function row(value, t = start, qualities = [], duration = 3600) {
  const when = t === null ? '' : '<e:timePeriod>' + range(t, duration) + '</e:timePeriod>'
  return (
    '<e:IntervalReading><e:cost>3100</e:cost>' +
    qualities.map(quality).join('') +
    when +
    '<e:value>' +
    value +
    '</e:value></e:IntervalReading>'
  )
}
const block = (rows, seconds = 7200, up = meter) =>
  entry(
    '<e:IntervalBlock><e:interval>' +
      range(start, seconds) +
      '</e:interval>' +
      rows +
      '</e:IntervalBlock>',
    link('up', up),
  )
const sample = feed(usage + metering + type() + block(row(725) + row(0, start + 3600)))
const change = (xml, field, from, to) =>
  xml.replaceAll(
    '<e:' + field + '>' + from + '</e:' + field + '>',
    '<e:' + field + '>' + to + '</e:' + field + '>',
  )
const expected = [
  { start, duration: 3600, kwh: 0.725 },
  { start: start + 3600, duration: 3600, kwh: 0 },
]

test('UTC starts, zero consumption and Wh conversion survive a clock change', () => {
  assert.deepEqual(parseGreen(sample), { readings: expected, warnings: [] })
})
test('resolve the linked type rather than position, sort blocks and tolerate default ESPI namespace', () => {
  const unrelated = change(type('', typeUrl + '-other'), 'uom', 72, 38)
  const xml = feed(
    usage + metering + unrelated + block(row(0, start + 3600)) + type() + block(row(725)),
  )
  const defaultNs = xml
    .replace(/<content><e:(\w+)/g, '<content><$1 xmlns="' + ns + '"')
    .replaceAll('e:', '')
  assert.deepEqual(parseGreen('\uFEFF' + defaultNs).readings, expected)
})
test('Atom up links to collections and related links with omitted type labels', () => {
  // Green Button Alliance example structure at https://dev.greenbuttonalliance.org/technology
  const collections = entry(
    '<e:MeterReading/>',
    link('self', meter) +
      link('up', point + '/MeterReading') +
      link('related', meter + '/IntervalBlock') +
      link('related', typeUrl),
  )
  const blocks = block(row(725) + row(0, start + 3600), 7200, meter + '/IntervalBlock').replace(
    '<entry>',
    '<entry>' + link('self', meter + '/IntervalBlock/abc'),
  )
  assert.deepEqual(parseGreen(feed(usage + collections + type() + blocks)).readings, expected)
})
test('scale before reporting kWh, with no division or multiplication by interval duration', () => {
  const xml = change(
    feed(usage + metering + type() + block(row(725000, start, [], 900), 900)),
    'intervalLength',
    3600,
    900,
  )
  assert.deepEqual(parseGreen(change(xml, 'powerOfTenMultiplier', 0, -3)).readings, [
    { start, duration: 900, kwh: 0.725 },
  ])
  assert.equal(parseGreen(change(sample, 'powerOfTenMultiplier', 0, 3)).readings[0].kwh, 725)
})
test('quality override, repeated flags and default quality produce concise warnings', () => {
  const xml = feed(
    usage +
      metering +
      type('<e:defaultQuality>17</e:defaultQuality>') +
      block(row(10, start, [8, 9]) + row(20, start + 3600)),
  )
  const result = parseGreen(xml)
  assert.equal(result.warnings.length, 2)
  assert.match(result.warnings.join(' '), /1 reading was estimated/)
  assert.match(result.warnings.join(' '), /1 reading was validated/)
  const verified = feed(
    usage +
      metering +
      type('<e:defaultQuality>10</e:defaultQuality>') +
      block(row(10, start, [19])),
  )
  assert.deepEqual(parseGreen(verified).warnings, [])
})
test('critical quality flags stop pricing, additional flags stay visible', () => {
  for (const code of [10, 12]) {
    assert.throws(
      () => parseGreen(feed(type() + block(row(100, start, [0, code])))),
      /quality 1[02]/,
    )
  }
  assert.match(parseGreen(feed(type() + block(row(4, start, [999])))).warnings[0], /quality flag/)
})
test('infer only from provably complete, regular blocks', () => {
  const result = parseGreen(feed(type() + block(row(725, null) + row(0, null))))
  assert.deepEqual(result.readings, expected)
  assert.match(result.warnings[0], /Inferred 2/)
  assert.throws(() => parseGreen(feed(type() + block(row(725, null)))), /Missing timestamps/)
  assert.throws(
    () => parseGreen(feed(type() + block(row(725, null) + row(0, start)))),
    /inconsistent/,
  )
})
test('reject cross-meter, cross-service, dangling and ambiguous relationships', () => {
  assert.throws(
    () =>
      parseGreen(
        feed(usage + metering + type() + block(row(1)) + block(row(2), 3600, meter + '9')),
      ),
    /different meters/,
  )
  assert.throws(
    () => parseGreen(feed(usage + usage.replace(point, point + '2') + type() + block(row(1)))),
    /usage points/i,
  )
  assert.throws(
    () =>
      parseGreen(feed(metering + metering.replace(meter, meter + '2') + type() + block(row(1)))),
    /meters/,
  )
  assert.throws(
    () => parseGreen(feed(metering + type('', typeUrl + '9') + block(row(1)))),
    /ReadingType/,
  )
  assert.throws(
    () => parseGreen(feed(type() + type('', typeUrl + '9') + block(row(1)))),
    /ReadingType/,
  )
  assert.throws(() => parseGreen(feed(type() + type() + block(row(1)))), /duplicate resource/i)
})
test('reject gas, cumulative registers, exports, other units and unsupported scales', () => {
  for (const [name, from, to, reason] of [
    ['kind', 0, 1, /electricity service/],
    ['commodity', 1, 7, /electricity/],
    ['accumulationBehaviour', 4, 3, /incremental/],
    ['flowDirection', 1, 19, /imports/],
    ['uom', 72, 38, /watt-hours/],
    ['powerOfTenMultiplier', 0, 999, /powerOfTenMultiplier/],
    ['intervalLength', 3600, 86400, /hourly/],
    ['kind', 12, 37, /energy/],
  ])
    assert.throws(() => parseGreen(change(sample, name, from, to)), reason)
  for (const name of ['uom', 'flowDirection', 'accumulationBehaviour', 'powerOfTenMultiplier']) {
    const missing = sample.replace(new RegExp('<e:' + name + '>.*?</e:' + name + '>'), '')
    assert.throws(() => parseGreen(missing), /Missing/)
  }
})
test('avoid defaulting blank, unsafe, duplicate or missing values to zero', () => {
  for (const invalid of [
    '',
    ' ',
    '2.5',
    '-4',
    'NaN',
    '0x10',
    '7e2',
    '9007199254740992',
    '140737488355328',
    '<e:other>725</e:other>',
  ]) {
    assert.throws(() => parseGreen(change(sample, 'value', 725, invalid)), /Green Button/)
  }
  assert.throws(() => parseGreen(sample.replace('<e:value>725</e:value>', '')), /Missing value/)
  assert.throws(
    () => parseGreen(sample.replace('725', '725</e:value><e:value>1')),
    /Duplicate value/,
  )
})
test('reject incorrect seconds, interval bounds and missing usage data', () => {
  assert.throws(() => parseGreen(feed(type() + block(row(1, start + 7200)))), /outside/)
  assert.throws(() => parseGreen(feed(type() + block(row(1, start, [], 900)))), /duration/)
  assert.throws(() => parseGreen(change(sample, 'start', start, start * 1000)), /UTC epoch/)
  assert.throws(() => parseGreen(change(sample, 'duration', 3600, 0)), /duration/)
  assert.throws(() => parseGreen(feed(usage + metering)), /No interval/)
  assert.throws(() => parseGreen(feed(type() + block(''))), /no consumption/)
})
test('refuse malformed or untrusted envelopes without echoing private input', () => {
  for (const bad of [
    '',
    '<hello/>',
    '<feed>PRIVATE</feed>',
    sample.slice(0, -7),
    '<!DOCTYPE feed>' + sample,
    '<?xml-stylesheet type="text/xsl" href="style.xsl"?>' + sample,
    sample.replace(ns, 'https://unrecognized.example/PRIVATE'),
    sample.replace('<entry>', '<entry><parsererror/>'),
  ]) {
    assert.throws(
      () => parseGreen(bad),
      (error) =>
        error instanceof Error &&
        error.message.startsWith('Green Button:') &&
        !error.message.includes('PRIVATE'),
    )
  }
})
