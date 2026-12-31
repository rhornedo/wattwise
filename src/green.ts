/**
 * Local import of one ESPI interval-consumption stream. No links are fetched.
 * Schema and unit codes: https://www.greenbuttonalliance.org/usage-data
 * Scaling: https://www.greenbuttonalliance.org/poweroftenmultiplier
 */
type Reading = { start: number; duration: number; kwh: number }
type Imported = { readings: Reading[]; warnings: string[] }
type Link = { rel: string; href: string; type: string }
type Entry = { data: Element; self?: string; links: Link[] }

const ATOM = 'http://www.w3.org/2005/Atom'
const ESPI = 'http://naesb.org/espi'
const EXPONENTS = new Set([-12, -9, -6, -3, -1, 0, 1, 2, 3, 6, 9, 12])
const MAX_XML = 24 * 1024 * 1024
const MAX_SECONDS = 253402300799 // End of year 9999. A millisecond timestamp isn't a valid start.

function fail(detail: string): never {
  throw new Error('Green Button: ' + detail)
}

function documentRoot(input: string): Element {
  if (typeof input !== 'string' || !input.trim())
    fail('Choose an XML usage file. This file is empty.')
  if (input.length > MAX_XML) fail('The XML file is too large. Download a shorter usage period.')
  // Refuse DTDs before parsing. Atom URLs are identifiers, never resource requests.
  if (/<!\s*(?:DOCTYPE|ENTITY)\b|<\?xml-stylesheet\b/i.test(input)) {
    fail(
      'Use an unmodified XML download without a document type, entity declarations or a stylesheet.',
    )
  }
  // Bound element-dense input as well as file length before allocating a DOM.
  for (let at = input.indexOf('<'), count = 0; at !== -1; at = input.indexOf('<', at + 1)) {
    if (++count > 1_600_000) fail('Too many elements. Download a shorter usage period.')
  }
  let doc: Document
  try {
    doc = new DOMParser().parseFromString(input.replace(/^\uFEFF/, ''), 'application/xml')
  } catch {
    return fail('The XML could not be read. Export a fresh usage file.')
  }
  const root = doc.documentElement
  if (!root || doc.doctype || doc.getElementsByTagNameNS('*', 'parsererror').length) {
    fail('The XML is malformed. Export a fresh usage file.')
  }
  if (root.localName !== 'feed' || root.namespaceURI !== ATOM) {
    fail('Choose a Green Button Download My Data XML usage feed.')
  }
  return root
}

// Match immediate children only, independently of the prefix chosen by the exporter.
function children(node: Element, name: string, ns = ESPI): Element[] {
  const result: Element[] = []
  for (let p = node.firstChild; p; p = p.nextSibling) {
    if (p.nodeType !== 1) continue
    const e = p as Element
    if (e.localName === name && e.namespaceURI === ns) result.push(e)
  }
  return result
}

function one(node: Element, name: string, ns = ESPI): Element | undefined {
  const list = children(node, name, ns)
  if (list.length > 1) fail('Duplicate ' + name + ' fields make this file ambiguous.')
  return list[0]
}

function integer(node: Element, name: string, optional: true): number | undefined
function integer(node: Element, name: string, optional?: false): number
function integer(node: Element, name: string, optional = false): number | undefined {
  const field = one(node, name)
  if (!field && optional) return undefined
  if (!field) fail('Missing ' + name + ' in ' + node.localName + '. Choose interval usage data.')
  const raw = field.textContent?.trim() ?? ''
  if (
    raw.length > 20 ||
    !/^[+-]?\d+$/.test(raw) ||
    !Number.isSafeInteger(Number(raw)) ||
    field.getElementsByTagName('*').length
  ) {
    fail('Invalid ' + name + ' in ' + node.localName + '. Expected a whole number.')
  }
  return Number(raw)
}

function entries(root: Element): Entry[] {
  const result: Entry[] = []
  const seen = new Set<string>()
  for (const entry of children(root, 'entry', ATOM)) {
    const content = one(entry, 'content', ATOM)
    if (!content) continue
    let data: Element | undefined
    for (let p = content.firstChild; p; p = p.nextSibling) {
      if (p.nodeType !== 1 || (p as Element).namespaceURI !== ESPI) continue
      if (data) fail('An entry contains multiple ESPI resources. Export a fresh usage file.')
      data = p as Element
    }
    if (!data) continue
    const links = children(entry, 'link', ATOM).map((link) => ({
      rel: link.getAttribute('rel') ?? '',
      href: (link.getAttribute('href') ?? '').trim().replace(/\/$/, ''),
      type: link.getAttribute('type') ?? '',
    }))
    const selves = links.filter((link) => link.rel === 'self')
    const self = selves[0]?.href
    if (selves.length > 1 || (selves.length && (!self || seen.has(self)))) {
      fail('Missing or duplicate resource identifiers. Export one meter and one period.')
    }
    if (self) seen.add(self)
    result.push({ data, self, links })
  }
  return result
}

function selectStream(all: Entry[]): { type: Element; blocks: Element[] } {
  const group = (name: string) => all.filter((entry) => entry.data.localName === name)
  const points = group('UsagePoint'),
    meters = group('MeterReading')
  const blocks = group('IntervalBlock'),
    types = group('ReadingType')
  if (points.length > 1)
    fail('Multiple usage points. Download one electricity service address at a time.')
  if (meters.length > 1)
    fail('Multiple meters or channels. Export only one forward consumption meter.')
  if (!blocks.length)
    fail('No interval blocks found. Download electricity usage, not bills or customer details.')
  if (!types.length)
    fail('Missing ReadingType. Choose a usage download with its measurement units.')
  const category = points.length ? one(points[0].data, 'ServiceCategory') : undefined
  if (category && integer(category, 'kind') !== 0)
    fail('Select electricity service, not gas or water.')

  // Some feeds omit standalone parent entries. Preserve parent identity from link paths.
  const meterIds = new Set<string>(),
    pointIds = new Set<string>()
  const typeLinks = new Set<string>()
  if (meters[0]?.self) meterIds.add(meters[0].self)
  if (points[0]?.self) pointIds.add(points[0].self)
  for (const entry of [...points, ...meters, ...blocks]) {
    for (const { rel, href, type } of entry.links) {
      if (!href || !['self', 'up', 'related'].includes(rel)) continue
      const pointPath = href.match(/^(.*?\/UsagePoint\/[^/?#]+)(?:\/|$)/)?.[1]
      const meterPath = href.match(/^(.*?\/MeterReading\/[^/?#]+)(?:\/|$)/)?.[1]
      if (pointPath) pointIds.add(pointPath)
      if (meterPath) meterIds.add(meterPath)
      // Atom 'up' normally identifies the collection (/.../MeterReading/7/IntervalBlock),
      // but some exports identify the parent entry (/.../MeterReading/7) directly.
      if (entry.data.localName === 'IntervalBlock' && rel === 'up')
        meterIds.add(href.replace(/\/IntervalBlock$/, ''))
      if (entry.data.localName === 'MeterReading' && rel === 'up')
        pointIds.add(href.replace(/\/MeterReading$/, ''))
      if (
        rel === 'related' &&
        (type === 'espi-entry/ReadingType' || /\/ReadingType\/[^/]+$/.test(href))
      ) {
        typeLinks.add(href)
      }
    }
  }
  if (pointIds.size > 1)
    fail('The XML references multiple usage points. Export a single service address.')
  if (meterIds.size > 1)
    fail('Intervals reference different meters. Use one electricity meter per file.')
  const matches = typeLinks.size ? types.filter((t) => t.self && typeLinks.has(t.self)) : types
  if (typeLinks.size > 1 || matches.length !== 1) {
    fail(
      'Cannot match the intervals to one ReadingType. Export one consumption channel with its units.',
    )
  }
  return { type: matches[0].data, blocks: blocks.map((b) => b.data) }
}

function measurement(type: Element) {
  if (integer(type, 'uom') !== 72)
    fail('Expected watt-hours (unit 72). Power or demand is not interval energy.')
  const kind = integer(type, 'kind', true)
  if (kind !== undefined && kind !== 12)
    fail('Choose energy readings, not demand or another measurement.')
  const commodity = integer(type, 'commodity', true)
  if (commodity !== undefined && ![0, 1, 2].includes(commodity))
    fail('Only metered electricity is supported.')
  const qualifier = integer(type, 'dataQualifier', true)
  if (qualifier !== undefined && ![0, 12].includes(qualifier))
    fail('Choose normal usage, not summary statistics.')
  if (integer(type, 'accumulationBehaviour') !== 4)
    fail('Choose incremental usage instead of cumulative meter totals.')
  if (integer(type, 'flowDirection') !== 1)
    fail('Only forward electricity imports are supported. Exclude exports and net readings.')
  const exponent = integer(type, 'powerOfTenMultiplier')
  if (!EXPONENTS.has(exponent)) fail('Unsupported powerOfTenMultiplier. Check the energy scale.')
  const step = integer(type, 'intervalLength', true)
  if (step !== undefined && (step <= 0 || step > 3600))
    fail('Choose hourly or shorter usage intervals.')
  return { exponent, step, fallback: integer(type, 'defaultQuality', true) }
}

function period(node: Element) {
  const start = integer(node, 'start'),
    duration = integer(node, 'duration')
  if (
    start < 0 ||
    start > MAX_SECONDS ||
    duration <= 0 ||
    duration > 4294967295 ||
    start + duration > MAX_SECONDS
  ) {
    fail('Invalid interval. Start must be UTC epoch seconds and duration must be positive seconds.')
  }
  return { start, duration }
}

function checkQuality(row: Element, fallback: number | undefined, flags: Map<string, number>) {
  const tags = children(row, 'ReadingQuality')
  const codes = tags.length ? tags.map((tag) => integer(tag, 'quality')) : [fallback]
  const messages = new Set<string>()
  for (const code of codes) {
    if (code === undefined || code === 0 || code === 19) continue
    if (code < 0 || code > 65535) fail('Invalid reading quality code.')
    if (code === 10) fail('A reading failed validation (quality 10). Request corrected data.')
    if (code === 12) fail('Forecast readings (quality 12) cannot be used as past usage.')
    if (code === 8 || code === 9) messages.add('estimated or interpolated')
    else if (code === 17) messages.add('validated with possible edits or estimates')
    else if (code === 14) messages.add('unvalidated')
    else messages.add('marked with an additional quality flag')
  }
  for (const message of messages) flags.set(message, (flags.get(message) ?? 0) + 1)
}

/** Returns UTC epoch seconds and energy for each interval, without applying local time or pricing. */
export function parseGreen(xml: string): Imported {
  const { type, blocks } = selectStream(entries(documentRoot(xml)))
  const { exponent, step, fallback } = measurement(type)
  const readings: Reading[] = []
  const flags = new Map<string, number>()
  let inferred = 0
  for (const block of blocks) {
    const span = one(block, 'interval')
    const bounds = span ? period(span) : undefined
    const rows = children(block, 'IntervalReading')
    if (!rows.length) fail('An interval block contains no consumption readings.')
    const periods = rows.map((row) => one(row, 'timePeriod'))
    const infer = periods.some((time) => !time)
    if (infer && (!bounds || !step || bounds.duration !== rows.length * step)) {
      fail(
        'Missing timestamps. Cannot establish a continuous block from its start, interval length and row count.',
      )
    }
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i],
        time = periods[i]
      const expected = (bounds?.start ?? 0) + i * (step ?? 0)
      const interval = time ? period(time) : { start: expected, duration: step! }
      if (!time) inferred++
      if (infer && interval.start !== expected)
        fail('Missing timestamps are mixed with inconsistent interval starts.')
      if (interval.duration > 3600 || (step !== undefined && step !== interval.duration)) {
        fail('Interval duration conflicts with the meter interval length or exceeds one hour.')
      }
      if (
        bounds &&
        (interval.start < bounds.start ||
          interval.start + interval.duration > bounds.start + bounds.duration)
      ) {
        fail('A reading falls outside the time range of its interval block.')
      }
      const value = integer(row, 'value')
      if (value < 0)
        fail('Negative usage may represent exports. Choose a forward consumption meter.')
      if (value >= 2 ** 47) fail('The reading exceeds the ESPI integer range.')
      checkQuality(row, fallback, flags)
      // Convert the ESPI decimal scale directly to kWh. Interval values are already energy.
      const kwh = Number(String(value) + 'e' + (exponent - 3))
      readings.push({ ...interval, kwh })
    }
  }
  const warnings = Array.from(
    flags,
    ([message, n]) => n + (n === 1 ? ' reading was ' : ' readings were ') + message + '.',
  )
  if (inferred)
    warnings.push(
      'Inferred ' + inferred + ' interval start times from complete fixed-length blocks.',
    )
  readings.sort((a, b) => a.start - b.start)
  return { readings, warnings }
}
