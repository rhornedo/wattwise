"use strict";
(() => {
  // src/holidays.json
  var holidays_default = [
    "2024-01-01",
    "2024-02-19",
    "2024-03-29",
    "2024-05-20",
    "2024-07-01",
    "2024-08-05",
    "2024-09-02",
    "2024-10-14",
    "2024-12-25",
    "2024-12-26",
    "2025-01-01",
    "2025-02-17",
    "2025-04-18",
    "2025-05-19",
    "2025-07-01",
    "2025-08-04",
    "2025-09-01",
    "2025-10-13",
    "2025-12-25",
    "2025-12-26",
    "2026-01-01",
    "2026-02-16",
    "2026-04-03",
    "2026-05-18",
    "2026-07-01",
    "2026-08-03",
    "2026-09-07",
    "2026-10-12",
    "2026-12-25",
    "2026-12-28",
    "2027-01-01",
    "2027-02-15",
    "2027-03-26",
    "2027-05-24",
    "2027-07-01",
    "2027-08-02",
    "2027-09-06",
    "2027-10-11",
    "2027-12-27",
    "2027-12-28"
  ];

  // src/calendar.ts
  var holidays = new Set(holidays_default);
  var formatter = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Toronto",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23"
  });
  var cache = /* @__PURE__ */ new Map();
  function local(utcSeconds) {
    const parts = formatter.formatToParts(utcSeconds * 1e3);
    const get = (field) => parts.find((p) => p.type === field).value;
    return { day: get("year") + "-" + get("month") + "-" + get("day"), hour: Number(get("hour")) };
  }
  function calendar(key) {
    const found = cache.get(key);
    if (found) return found;
    if (!/^202[4-7]-(0[1-9]|1[012])$/.test(key))
      throw new Error(
        "Use meter data from 2024 through 2027. Other holiday calendars are not supported."
      );
    const [year, month] = key.split("-").map(Number);
    const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const cal = {
      key,
      days,
      workdays: 0,
      entries: [],
      counts: Array(48).fill(0),
      holidays: []
    };
    const begin = Date.UTC(year, month - 1, 1) / 1e3;
    for (let t = begin + 4 * 3600; t < begin + days * 86400 + 5 * 3600; t += 3600) {
      const { day: day2, hour } = local(t);
      if (day2.slice(0, 7) !== key) continue;
      const dow = (/* @__PURE__ */ new Date(day2 + "T00:00:00Z")).getUTCDay();
      const rest = dow === 0 || dow === 6 || holidays.has(day2);
      if (hour === 0 && !rest) cal.workdays++;
      if (hour === 0 && holidays.has(day2)) cal.holidays.push(day2);
      const slot = hour + (rest ? 24 : 0);
      cal.counts[slot]++;
      cal.entries.push({ start: t, day: day2, slot });
    }
    cache.set(key, cal);
    return cal;
  }
  function areaProfile(code, area2) {
    if (!area2 || area2.mwh.length !== 576 || area2.mwh.some((w) => !Number.isFinite(w) || w < 0))
      throw new Error(
        "This area does not have a complete year. Try another prefix or import your meter data."
      );
    const months2 = Array.from({ length: 12 }, (_, i) => ({
      cal: calendar(new Date(Date.UTC(2025, 9 + i, 1)).toISOString().slice(0, 7)),
      kwh: area2.mwh.slice(48 * i, 48 * i + 48).map((v) => v / 1e6)
    }));
    return {
      name: code,
      months: months2,
      rows: 8760,
      source: "area",
      issues: [],
      notes: [
        "IESO residential Time-of-Use customers in " + code + ". Between " + area2.min.toLocaleString("en-CA") + " and " + area2.max.toLocaleString("en-CA") + " premises contributed per hour.",
        "One average usage profile. Your appliances, heating and charging schedule can change the result. Pricing the average profile does not give the average customer\u2019s bill.",
        "Hourly totals divided by the matching premise count. Hour-ending data treated as fixed EST and converted to Toronto time. IESO privacy aggregation changed in February 2026."
      ]
    };
  }

  // src/rates.ts
  var plans = ["tou", "tier", "ulo"];
  var names = { tou: "Time-of-Use", tier: "Tiered", ulo: "Ultra-Low Overnight" };
  var short = { tou: "TOU", tier: "Tiered", ulo: "ULO" };
  var asOf = "2026-11-01";
  var rates = {
    tou: { off: 9.1, mid: 14.6, on: 18.9 },
    ulo: { overnight: 3.7, weekend: 9.1, mid: 14.6, on: 37.7 },
    tier: { low: 11.2, high: 13.2, summer: 600, winter: 1e3 }
  };
  var unchanged = { shift: 0, ev: 0, delayed: 1 };
  var sum = (values) => values.reduce((a, b) => a + b, 0);
  var summer = (month) => Number(month.slice(5)) >= 5 && Number(month.slice(5)) <= 10;
  var rank = (cost) => [...plans].sort((a, b) => cost[a] - cost[b]);
  function prices(key, slot) {
    const rest = slot >= 24, h = slot % 24;
    const tou2 = rest || h < 7 || h >= 19 ? "off" : (h >= 11 && h < 17) === summer(key) ? "on" : "mid";
    const ulo2 = h < 7 || h >= 23 ? "overnight" : rest ? "weekend" : h >= 16 && h < 21 ? "on" : "mid";
    return { tou: rates.tou[tou2], ulo: rates.ulo[ulo2] };
  }
  function bill(month, s) {
    if (!(s.shift >= 0 && s.shift <= 1 && s.ev >= 0 && s.ev <= 100 && s.delayed >= 0 && s.delayed <= 1))
      throw new Error("Check the energy and schedule values.");
    const { cal, kwh } = month;
    const k = kwh.slice();
    let moved = 0;
    for (let i = 16; i < 21; i++) {
      const amount = k[i] * s.shift;
      k[i] -= amount;
      moved += amount;
    }
    k[23] += moved;
    for (const base of [0, 24]) {
      const days = base === 0 ? cal.workdays : cal.days - cal.workdays;
      const overnight = [0, 1, 2, 3, 4, 5, 6, 23].map((h) => base + h);
      const totalHours = sum(overnight.map((h) => cal.counts[h]));
      for (const h of overnight) k[h] += days * s.ev * s.delayed * cal.counts[h] / totalHours;
      for (let h = 17; h < 21; h++) k[base + h] += days * s.ev * (1 - s.delayed) / 4;
    }
    const total = sum(k), limit = summer(cal.key) ? rates.tier.summer : rates.tier.winter;
    const cost = {
      tou: 0,
      ulo: 0,
      tier: (Math.min(total, limit) * rates.tier.low + Math.max(0, total - limit) * rates.tier.high) / 100
    };
    for (let i = 0; i < 48; i++) {
      const price = prices(cal.key, i);
      cost.tou += k[i] * price.tou / 100;
      cost.ulo += k[i] * price.ulo / 100;
    }
    return { cal, k, cost, total, moved, limit, order: rank(cost) };
  }
  function compare(months2, s) {
    if (!months2.length) throw new Error("At least one complete month is required.");
    const rows = months2.map((m) => bill(m, s));
    const cost = { tou: 0, tier: 0, ulo: 0 };
    for (const plan of plans) cost[plan] = sum(rows.map((r) => r.cost[plan]));
    const order = rank(cost);
    const days = sum(rows.map((r) => r.cal.days)), workdays = sum(rows.map((r) => r.cal.workdays));
    const total = sum(rows.map((r) => r.total)), moved = sum(rows.map((r) => r.moved));
    const available = sum(months2.map((m) => sum(m.kwh.slice(16, 21))));
    return { rows, cost, order, days, workdays, moved, total, available };
  }
  function threshold(months2, s, lever = "shift") {
    const step = lever === "shift" ? 1 : 5;
    const scoped = (percent) => compare(months2, { ...s, [lever]: percent / 100 }).cost;
    const start = scoped(0), end = scoped(100);
    let cutoff = 0;
    for (const p of ["tier", "tou"]) {
      const gap = start.ulo - start[p], final = end.ulo - end[p];
      if (gap < -1e-8) continue;
      if (final >= -1e-8) return null;
      cutoff = Math.max(cutoff, Math.floor(100 * gap / (gap - final) / step) * step);
    }
    while (cutoff <= 100) {
      const c = scoped(cutoff);
      if (c.ulo < Math.min(c.tou, c.tier) - 1e-8) return cutoff;
      cutoff += step;
    }
    return null;
  }

  // src/green.ts
  var ATOM = "http://www.w3.org/2005/Atom";
  var ESPI = "http://naesb.org/espi";
  var EXPONENTS = /* @__PURE__ */ new Set([-12, -9, -6, -3, -1, 0, 1, 2, 3, 6, 9, 12]);
  var MAX_XML = 24 * 1024 * 1024;
  var MAX_SECONDS = 253402300799;
  function fail(detail2) {
    throw new Error("Green Button: " + detail2);
  }
  function documentRoot(input2) {
    if (typeof input2 !== "string" || !input2.trim())
      fail("Choose an XML usage file. This file is empty.");
    if (input2.length > MAX_XML) fail("The XML file is too large. Download a shorter usage period.");
    if (/<!\s*(?:DOCTYPE|ENTITY)\b|<\?xml-stylesheet\b/i.test(input2)) {
      fail(
        "Use an unmodified XML download without a document type, entity declarations or a stylesheet."
      );
    }
    for (let at = input2.indexOf("<"), count = 0; at !== -1; at = input2.indexOf("<", at + 1)) {
      if (++count > 16e5) fail("Too many elements. Download a shorter usage period.");
    }
    let doc;
    try {
      doc = new DOMParser().parseFromString(input2.replace(/^\uFEFF/, ""), "application/xml");
    } catch {
      return fail("The XML could not be read. Export a fresh usage file.");
    }
    const root = doc.documentElement;
    if (!root || doc.doctype || doc.getElementsByTagNameNS("*", "parsererror").length) {
      fail("The XML is malformed. Export a fresh usage file.");
    }
    if (root.localName !== "feed" || root.namespaceURI !== ATOM) {
      fail("Choose a Green Button Download My Data XML usage feed.");
    }
    return root;
  }
  function children(node, name, ns = ESPI) {
    const result2 = [];
    for (let p = node.firstChild; p; p = p.nextSibling) {
      if (p.nodeType !== 1) continue;
      const e = p;
      if (e.localName === name && e.namespaceURI === ns) result2.push(e);
    }
    return result2;
  }
  function one(node, name, ns = ESPI) {
    const list = children(node, name, ns);
    if (list.length > 1) fail("Duplicate " + name + " fields make this file ambiguous.");
    return list[0];
  }
  function integer(node, name, optional = false) {
    const field = one(node, name);
    if (!field && optional) return void 0;
    if (!field) fail("Missing " + name + " in " + node.localName + ". Choose interval usage data.");
    const raw = field.textContent?.trim() ?? "";
    if (raw.length > 20 || !/^[+-]?\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || field.getElementsByTagName("*").length) {
      fail("Invalid " + name + " in " + node.localName + ". Expected a whole number.");
    }
    return Number(raw);
  }
  function entries(root) {
    const result2 = [];
    const seen = /* @__PURE__ */ new Set();
    for (const entry of children(root, "entry", ATOM)) {
      const content = one(entry, "content", ATOM);
      if (!content) continue;
      let data;
      for (let p = content.firstChild; p; p = p.nextSibling) {
        if (p.nodeType !== 1 || p.namespaceURI !== ESPI) continue;
        if (data) fail("An entry contains multiple ESPI resources. Export a fresh usage file.");
        data = p;
      }
      if (!data) continue;
      const links = children(entry, "link", ATOM).map((link) => ({
        rel: link.getAttribute("rel") ?? "",
        href: (link.getAttribute("href") ?? "").trim().replace(/\/$/, ""),
        type: link.getAttribute("type") ?? ""
      }));
      const selves = links.filter((link) => link.rel === "self");
      const self = selves[0]?.href;
      if (selves.length > 1 || selves.length && (!self || seen.has(self))) {
        fail("Missing or duplicate resource identifiers. Export one meter and one period.");
      }
      if (self) seen.add(self);
      result2.push({ data, self, links });
    }
    return result2;
  }
  function selectStream(all) {
    const group2 = (name) => all.filter((entry) => entry.data.localName === name);
    const points = group2("UsagePoint"), meters = group2("MeterReading");
    const blocks = group2("IntervalBlock"), types = group2("ReadingType");
    if (points.length > 1)
      fail("Multiple usage points. Download one electricity service address at a time.");
    if (meters.length > 1)
      fail("Multiple meters or channels. Export only one forward consumption meter.");
    if (!blocks.length)
      fail("No interval blocks found. Download electricity usage, not bills or customer details.");
    if (!types.length)
      fail("Missing ReadingType. Choose a usage download with its measurement units.");
    const category = points.length ? one(points[0].data, "ServiceCategory") : void 0;
    if (category && integer(category, "kind") !== 0)
      fail("Select electricity service, not gas or water.");
    const meterIds = /* @__PURE__ */ new Set(), pointIds = /* @__PURE__ */ new Set();
    const typeLinks = /* @__PURE__ */ new Set();
    if (meters[0]?.self) meterIds.add(meters[0].self);
    if (points[0]?.self) pointIds.add(points[0].self);
    for (const entry of [...points, ...meters, ...blocks]) {
      for (const { rel, href, type } of entry.links) {
        if (!href || !["self", "up", "related"].includes(rel)) continue;
        const pointPath = href.match(/^(.*?\/UsagePoint\/[^/?#]+)(?:\/|$)/)?.[1];
        const meterPath = href.match(/^(.*?\/MeterReading\/[^/?#]+)(?:\/|$)/)?.[1];
        if (pointPath) pointIds.add(pointPath);
        if (meterPath) meterIds.add(meterPath);
        if (entry.data.localName === "IntervalBlock" && rel === "up")
          meterIds.add(href.replace(/\/IntervalBlock$/, ""));
        if (entry.data.localName === "MeterReading" && rel === "up")
          pointIds.add(href.replace(/\/MeterReading$/, ""));
        if (rel === "related" && (type === "espi-entry/ReadingType" || /\/ReadingType\/[^/]+$/.test(href))) {
          typeLinks.add(href);
        }
      }
    }
    if (pointIds.size > 1)
      fail("The XML references multiple usage points. Export a single service address.");
    if (meterIds.size > 1)
      fail("Intervals reference different meters. Use one electricity meter per file.");
    const matches = typeLinks.size ? types.filter((t) => t.self && typeLinks.has(t.self)) : types;
    if (typeLinks.size > 1 || matches.length !== 1) {
      fail(
        "Cannot match the intervals to one ReadingType. Export one consumption channel with its units."
      );
    }
    return { type: matches[0].data, blocks: blocks.map((b) => b.data) };
  }
  function measurement(type) {
    if (integer(type, "uom") !== 72)
      fail("Expected watt-hours (unit 72). Power or demand is not interval energy.");
    const kind = integer(type, "kind", true);
    if (kind !== void 0 && kind !== 12)
      fail("Choose energy readings, not demand or another measurement.");
    const commodity = integer(type, "commodity", true);
    if (commodity !== void 0 && ![0, 1, 2].includes(commodity))
      fail("Only metered electricity is supported.");
    const qualifier = integer(type, "dataQualifier", true);
    if (qualifier !== void 0 && ![0, 12].includes(qualifier))
      fail("Choose normal usage, not summary statistics.");
    if (integer(type, "accumulationBehaviour") !== 4)
      fail("Choose incremental usage instead of cumulative meter totals.");
    if (integer(type, "flowDirection") !== 1)
      fail("Only forward electricity imports are supported. Exclude exports and net readings.");
    const exponent = integer(type, "powerOfTenMultiplier");
    if (!EXPONENTS.has(exponent)) fail("Unsupported powerOfTenMultiplier. Check the energy scale.");
    const step = integer(type, "intervalLength", true);
    if (step !== void 0 && (step <= 0 || step > 3600))
      fail("Choose hourly or shorter usage intervals.");
    return { exponent, step, fallback: integer(type, "defaultQuality", true) };
  }
  function period(node) {
    const start = integer(node, "start"), duration2 = integer(node, "duration");
    if (start < 0 || start > MAX_SECONDS || duration2 <= 0 || duration2 > 4294967295 || start + duration2 > MAX_SECONDS) {
      fail("Invalid interval. Start must be UTC epoch seconds and duration must be positive seconds.");
    }
    return { start, duration: duration2 };
  }
  function checkQuality(row, fallback, flags) {
    const tags = children(row, "ReadingQuality");
    const codes = tags.length ? tags.map((tag) => integer(tag, "quality")) : [fallback];
    const messages = /* @__PURE__ */ new Set();
    for (const code of codes) {
      if (code === void 0 || code === 0 || code === 19) continue;
      if (code < 0 || code > 65535) fail("Invalid reading quality code.");
      if (code === 10) fail("A reading failed validation (quality 10). Request corrected data.");
      if (code === 12) fail("Forecast readings (quality 12) cannot be used as past usage.");
      if (code === 8 || code === 9) messages.add("estimated or interpolated");
      else if (code === 17) messages.add("validated with possible edits or estimates");
      else if (code === 14) messages.add("unvalidated");
      else messages.add("marked with an additional quality flag");
    }
    for (const message of messages) flags.set(message, (flags.get(message) ?? 0) + 1);
  }
  function parseGreen(xml) {
    const { type, blocks } = selectStream(entries(documentRoot(xml)));
    const { exponent, step, fallback } = measurement(type);
    const readings = [];
    const flags = /* @__PURE__ */ new Map();
    let inferred = 0;
    for (const block of blocks) {
      const span = one(block, "interval");
      const bounds = span ? period(span) : void 0;
      const rows = children(block, "IntervalReading");
      if (!rows.length) fail("An interval block contains no consumption readings.");
      const periods = rows.map((row) => one(row, "timePeriod"));
      const infer = periods.some((time) => !time);
      if (infer && (!bounds || !step || bounds.duration !== rows.length * step)) {
        fail(
          "Missing timestamps. Cannot establish a continuous block from its start, interval length and row count."
        );
      }
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i], time = periods[i];
        const expected = (bounds?.start ?? 0) + i * (step ?? 0);
        const interval = time ? period(time) : { start: expected, duration: step };
        if (!time) inferred++;
        if (infer && interval.start !== expected)
          fail("Missing timestamps are mixed with inconsistent interval starts.");
        if (interval.duration > 3600 || step !== void 0 && step !== interval.duration) {
          fail("Interval duration conflicts with the meter interval length or exceeds one hour.");
        }
        if (bounds && (interval.start < bounds.start || interval.start + interval.duration > bounds.start + bounds.duration)) {
          fail("A reading falls outside the time range of its interval block.");
        }
        const value = integer(row, "value");
        if (value < 0)
          fail("Negative usage may represent exports. Choose a forward consumption meter.");
        if (value >= 2 ** 47) fail("The reading exceeds the ESPI integer range.");
        checkQuality(row, fallback, flags);
        const kwh = Number(String(value) + "e" + (exponent - 3));
        readings.push({ ...interval, kwh });
      }
    }
    const warnings = Array.from(
      flags,
      ([message, n]) => n + (n === 1 ? " reading was " : " readings were ") + message + "."
    );
    if (inferred)
      warnings.push(
        "Inferred " + inferred + " interval start times from complete fixed-length blocks."
      );
    readings.sort((a, b) => a.start - b.start);
    return { readings, warnings };
  }

  // src/import.ts
  function csvRow(line, row) {
    const columns = [];
    let pos = 0;
    while (pos <= line.length) {
      const part = /^(?:"((?:[^"]|"")*)"|([^",]*))(,|$)/.exec(line.slice(pos));
      if (!part) throw new Error("Check the quotes on CSV line " + row + ".");
      columns.push((part[1] ?? part[2]).trim());
      if (columns.length > 64)
        throw new Error("Too many columns. Download the two-column sample CSV.");
      pos += part[0].length;
      if (!part[3]) break;
    }
    return columns;
  }
  function csv(input2) {
    const lines = input2.replace(/^\uFEFF/, "").trim().split(/\r\n?|\n/);
    if (lines.length > 150001) throw new Error("Limit the file to 150,000 readings.");
    const head = csvRow(lines[0], 1).map((x) => x.toLowerCase().replace(/[\s_()\-]/g, ""));
    const index = (choices) => {
      const found = head.flatMap((h, i) => choices.includes(h) ? [i] : []);
      if (found.length !== 1)
        throw new Error(
          "Use one start column and one kWh column. Download the sample to check the layout."
        );
      return found[0];
    };
    const t = index(["start", "timestamp", "intervalstart", "starttime", "datetime", "startdatetime"]);
    const k = index(["kwh", "usagekwh", "consumptionkwh", "energykwh", "electricitykwh"]);
    const d = head.indexOf("minutes");
    if (head.lastIndexOf("minutes") !== d) throw new Error("Use one minutes column.");
    return lines.slice(1).map((line, i) => {
      const n = i + 2, values = csvRow(line, n);
      if (values.length !== head.length)
        throw new Error("CSV line " + n + " has the wrong number of fields.");
      const time = values[t].replace(" ", "T");
      const match = /^(\d{4}-\d\d-\d\d)T([01]\d|2[0-3]):([0-5]\d)(?::00(?:\.0{1,3})?)?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(
        time
      );
      const stamp2 = Date.parse(time) / 1e3;
      if (!match || !Number.isFinite(stamp2) || (/* @__PURE__ */ new Date(match[1] + "T00:00Z")).toISOString().slice(0, 10) !== match[1])
        throw new Error(
          "Line " + n + " needs a valid interval start with an offset, like 2026-01-01T00:00:00-05:00 or 2026-01-01T05:00:00Z."
        );
      if (!/^(?:\d+\.?\d*|\.\d+)$/.test(values[k]))
        throw new Error(
          "Line " + n + " needs a non-negative kWh value. Blank readings and net exports are unsupported."
        );
      if (d !== -1 && !/^(15|30|60)$/.test(values[d]))
        throw new Error("Line " + n + " needs 15, 30 or 60 in the minutes column.");
      return {
        start: stamp2,
        duration: d === -1 ? 3600 : Number(values[d]) * 60,
        kwh: Number(values[k])
      };
    });
  }
  function group(readings, warnings = []) {
    if (!readings.length) throw new Error("The file contains no interval readings.");
    if (readings.length > 15e4)
      throw new Error("Export a shorter date range, up to 150,000 readings.");
    const ordered = readings.slice().sort((a, b) => a.start - b.start);
    const hours = /* @__PURE__ */ new Map();
    let last = -1;
    for (const r of ordered) {
      if (!Number.isSafeInteger(r.start) || ![900, 1800, 3600].includes(r.duration) || r.start % r.duration)
        throw new Error(
          "Use quarter-hour, half-hour or hourly readings aligned to the clock. CSV defaults to one hour unless you specify minutes."
        );
      if (!Number.isFinite(r.kwh) || r.kwh < 0 || r.kwh > 100 * r.duration / 3600)
        throw new Error(
          "A reading falls outside the supported residential range of 0\u2013100 kWh per hour. Check units, interval lengths and export channels."
        );
      if (r.start < last)
        throw new Error(
          "Duplicate or overlapping readings near " + new Date(r.start * 1e3).toISOString() + ". Export just one meter with unique start times."
        );
      last = r.start + r.duration;
      const h = Math.floor(r.start / 3600) * 3600;
      const entry = hours.get(h) ?? { used: 0, kwh: 0 };
      entry.used += r.duration;
      entry.kwh += r.kwh;
      hours.set(h, entry);
    }
    const first = local(ordered[0].start).day.slice(0, 7), end = local(last - 1).day.slice(0, 7);
    calendar(first);
    calendar(end);
    const months2 = [], issues = [];
    for (let m = first; m <= end; m = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 1)).toISOString().slice(0, 7)) {
      const cal = calendar(m);
      const bins = Array(48).fill(0);
      let bad = 0, example = "";
      for (const { start, day: day2, slot } of cal.entries) {
        const power = hours.get(start);
        if (!power || power.used !== 3600) {
          if (!bad) example = day2 + " at " + String(slot % 24).padStart(2, "0") + ":00";
          bad++;
        } else bins[slot] += power.kwh;
      }
      if (bad)
        issues.push(
          m + " excluded. " + bad + " incomplete or missing hour" + (bad === 1 ? "" : "s") + ", starting " + example + " Toronto time."
        );
      else months2.push({ cal, kwh: bins });
    }
    if (!months2.length)
      throw new Error(
        "No complete calendar month. " + issues[0] + " Try downloading an extra day at both ends."
      );
    if (sum(months2.map((m) => sum(m.kwh))) === 0)
      throw new Error("All complete months contain zero usage. Check the meter channel and units.");
    return {
      name: "My meter",
      source: "file",
      rows: ordered.length,
      months: months2,
      issues,
      notes: [
        "Meter interval starts converted to Toronto time. Complete calendar months only. No missing hour is filled in. Meter accuracy has not been verified.",
        ...warnings
      ]
    };
  }
  function importFile(text2) {
    if (text2.length > 24 * 1024 * 1024) throw new Error("Choose a file smaller than 24 MB.");
    const { readings, warnings } = text2.trimStart().startsWith("<") ? parseGreen(text2) : { readings: csv(text2), warnings: [] };
    return group(readings, warnings);
  }

  // src/report.ts
  function report(r, s, source, current, details = false) {
    const common = [
      "profile",
      "price_card",
      "current_plan",
      "evening_shift_pct",
      "extra_ev_kwh_day",
      "ev_overnight_pct",
      "month"
    ];
    const columns = details ? [
      "day_class",
      "starting_hour_ET",
      "hours",
      "kwh",
      "tou_cent_kwh",
      "ulo_cent_kwh",
      "tou_cad",
      "ulo_cad"
    ] : [
      "kwh",
      "tou_cad",
      "tiered_cad",
      "ulo_cad",
      "tier1_kwh",
      "tier2_kwh",
      "tier1_cent_kwh",
      "tier2_cent_kwh",
      "moved_kwh",
      "lowest",
      "gap_to_next_cad"
    ];
    const lines = [common.concat(columns).join(",")];
    const safe = /^[KLMN][0-9][A-Z]$/.test(source) ? source : "meter";
    for (const row of r.rows) {
      const prefix = [
        safe,
        asOf,
        current,
        Math.round(s.shift * 100),
        s.ev,
        s.ev ? Math.round(100 * s.delayed) : 0,
        row.cal.key
      ];
      if (details) {
        row.k.forEach((n, slot) => {
          const p = prices(row.cal.key, slot);
          lines.push(
            [
              ...prefix,
              slot < 24 ? "working_day" : "weekend_holiday",
              slot % 24,
              row.cal.counts[slot],
              n.toFixed(8),
              p.tou,
              p.ulo,
              (n * p.tou / 100).toFixed(8),
              (n * p.ulo / 100).toFixed(8)
            ].join(",")
          );
        });
      } else {
        const gap = row.cost[row.order[1]] - row.cost[row.order[0]];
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
            gap < 1e-8 ? "tie" : row.order[0],
            gap.toFixed(8)
          ].join(",")
        );
      }
    }
    return lines.join("\r\n") + "\r\n";
  }

  // src/main.ts
  var areas = window.WATTWISE_AREAS ?? {};
  var $ = (id) => document.getElementById(id);
  var input = (id) => $(id);
  var dialog = (id) => $(id);
  var detail = (id) => $(id);
  var text = (id, value) => {
    $(id).textContent = String(value);
  };
  var num = (v, d = 1) => v.toLocaleString("en-CA", { maximumFractionDigits: d, minimumFractionDigits: d });
  var money = (v) => "$" + num(v, 2);
  var monthName = (m) => (/* @__PURE__ */ new Date(m + "-01T00:00Z")).toLocaleDateString("en-CA", {
    month: "short",
    year: "numeric",
    timeZone: "UTC"
  });
  var stamp = (h) => (h % 12 || 12) + (h < 12 ? " am" : " pm");
  var jump = (id) => $(id).scrollIntoView({ block: "start" });
  var today = () => input("current").value;
  var area = "M5V";
  var profile;
  var months;
  var baseline;
  var result;
  var scenario;
  var day = 0;
  var focusHour = 18;
  var average = false;
  var flip = null;
  var byHour = [];
  var countDays = 0;
  var fileVersion = 0;
  var evPoint = null;
  function duration(rows) {
    const start = monthName(rows[0].cal.key);
    return rows.length === 1 ? start : start + " \u2013 " + monthName(rows[rows.length - 1].cal.key);
  }
  function notice(id, content = "") {
    if (id === "err") {
      for (const el of ["export", "csv"]) $(el).disabled = !!content;
    }
    $(id).hidden = !content;
    text(id, content);
  }
  function errorMessage(e) {
    return e instanceof Error ? e.message : "This file could not be read. Check its format.";
  }
  function refreshBase() {
    months = profile.months;
    const ref = sum(months.map((m) => sum(m.kwh))) / months.length;
    const target = input("scale").valueAsNumber;
    input("scale").placeholder = ref.toFixed(1);
    if (profile.source === "area" && input("scale").value && Number.isFinite(target)) {
      const ratio = target / ref;
      months = months.map((m) => ({ cal: m.cal, kwh: m.kwh.map((n) => n * ratio) }));
    }
    baseline = compare(months, unchanged);
    const totalHours = sum(months.map((m) => m.cal.entries.length));
    const source = profile.source === "file" ? "My meter" : profile.name + (input("scale").value ? " \xB7 Scaled estimate" : " \xB7 Area estimate");
    text(
      "source",
      source + "  \xB7  " + duration(months) + "  \xB7  " + num(totalHours, 0) + " hours  \xB7  " + num(baseline.total, 0) + " kWh before changes"
    );
    const flags = profile.issues.slice();
    if (profile.source === "file") {
      flags.push(...profile.notes.slice(1));
      if (months.length < 12)
        flags.push(
          "Only " + months.length + " complete month" + (months.length === 1 ? "" : "s") + " included. Other seasons can change the result."
        );
    }
    notice(
      "warning",
      flags.length ? flags[0] + (flags.length > 1 ? " See Data checks for " + (flags.length - 1) + " more." : "") : ""
    );
    const notes = [
      ...profile.notes,
      ...profile.issues,
      num(profile.rows, 0) + (profile.source === "file" ? " intervals read. " : " area hours. ") + num(totalHours, 0) + " hours used across " + months.length + " complete months. No overlapping intervals.",
      "Observed holidays included in weekend pricing. " + (months.flatMap((m) => m.cal.holidays).join(", ") || "None in this period.")
    ];
    const list = document.createElement("ul");
    for (const m of months) {
      const li = document.createElement("li");
      li.textContent = monthName(m.cal.key) + " \xB7 " + m.cal.entries.length + " hours \xB7 " + m.cal.workdays + " working days \xB7 " + num(sum(m.kwh), 2) + " kWh before changes";
      list.append(li);
    }
    $("checks").replaceChildren(
      ...notes.map((note) => {
        const p = document.createElement("p");
        p.textContent = note;
        return p;
      }),
      list
    );
    render();
  }
  function displayResults(ready) {
    for (const el of document.querySelectorAll(
      ".sourceLine,#compare,.switch,#months,#audit-section"
    )) {
      el.hidden = !ready;
    }
    input("current").disabled = !ready;
    input("compareNow").disabled = !ready;
  }
  function load(p) {
    displayResults(true);
    text("exportText", "");
    const retainUsage = p.source === "area" && profile?.source === "area" && input("scale").validity.valid;
    profile = p;
    notice("err");
    const file = p.source === "file";
    $("area-form").hidden = file;
    $("scale-field").hidden = file;
    $("meter-field").hidden = !file;
    document.querySelector(".controls").classList.toggle("fileLoaded", file);
    if (!retainUsage) input("scale").value = "";
    input("area").value = area;
    input("meter").value = "";
    reset(false);
    refreshBase();
  }
  function reset(renderNow = true) {
    input("shift").value = "0";
    input("evOn").checked = false;
    input("ev").value = "10";
    input("delay").value = "100";
    day = 0;
    focusHour = 18;
    if (renderNow) render();
  }
  function capText(r) {
    return average ? "monthly average" : r.rows.length === 1 ? "one month" : "over " + r.rows.length + " months";
  }
  function render() {
    const evOn = input("evOn").checked;
    $("evTools").hidden = !evOn;
    scenario = {
      shift: +input("shift").value / 100,
      ev: evOn ? +input("ev").value : 0,
      delayed: +input("delay").value / 100
    };
    const { shift, ev, delayed } = scenario;
    const c = today();
    const r = result = compare(months, scenario);
    const { cost, order, rows, available } = r;
    const divisor = average ? rows.length : 1;
    const [first, second] = order;
    const lead = cost[second] - cost[first];
    const near = lead / divisor < 5e-3;
    const same = r.cost[c] - r.cost[first] < 5e-3 * divisor;
    const save = (cost[c] - cost[first]) / divisor;
    text("bestLabel", (near ? "Effectively tied" : "Lowest energy charge") + " \xB7 " + capText(r));
    text(
      "winner",
      near ? order.filter((p) => cost[p] - cost[first] < 5e-3 * divisor).map((p) => short[p]).join(" / ") : names[first]
    );
    text(
      "saving",
      same ? near ? "No material difference at this precision." : "Your selected plan costs " + money(lead / divisor) + " less than " + names[second] + "." : money(save) + " less than " + names[c] + " for the same usage."
    );
    $("ranks").innerHTML = order.map(
      (p) => '<div class="rank ' + (cost[p] - cost[first] < 5e-3 * divisor ? "leader" : "") + '"><div class="rankTitle"><span>' + names[p] + (p === c ? " <small>Current</small>" : "") + "</span><strong>" + money(cost[p] / divisor) + '</strong></div><div class="track"><i style="width:' + 100 * cost[p] / Math.max(0.01, cost[order[2]]) + '%"></i></div></div>'
    ).join("");
    const diff = (cost[first] - baseline.cost[c]) / divisor;
    const effect = shift > 0 || evOn ? Math.abs(diff) < 5e-3 ? "No change from your original " + short[c] + " estimate. " : "With these changes, " + money(Math.abs(diff)) + (diff > 0 ? " more" : " less") + " than your original " + short[c] + " estimate. " : "";
    text(
      "costBasis",
      (lead / rows.length < 1 ? "Close call. The two lowest plans differ by under $1 a month on average. " : "") + effect + "Energy only \xB7 Nov 2026 rates. Excludes delivery, tax, rebates and other charges."
    );
    text("shiftLabel", Math.round(shift * 100) + "%");
    text(
      "moveHint",
      num(r.moved / r.workdays, 2) + " of " + num(available / r.workdays, 2) + " kWh per working day moved from 4\u20139 pm. Total use stays the same."
    );
    text("evLabel", ev + " kWh");
    text("delayLabel", Math.round(delayed * 100) + "%");
    if (evOn) {
      const alt = compare(months, { ...scenario, delayed: 0 });
      evPoint = threshold(months, scenario, "delayed");
      text(
        "evThreshold",
        evPoint === null ? "Even charging entirely overnight would not make Ultra-Low Overnight strictly cheapest with this household load." : evPoint === 0 ? "Ultra-Low Overnight costs least even if all added EV charging happens in the evening." : "With this household schedule, Ultra-Low Overnight first wins at " + evPoint + "% overnight charging (" + num(ev * evPoint / 100, 2) + " kWh/day), in 5% steps."
      );
      $("tryEV").hidden = evPoint === null || evPoint === 0 || evPoint === Math.round(delayed * 100);
      text("tryEV", "Try " + evPoint + "% overnight \u2192");
      text(
        "evHint",
        num(ev * delayed, 2) + " kWh overnight and " + num(ev * (1 - delayed), 2) + " kWh from 5\u20139 pm. On " + short[first] + ", delaying this charge saves " + money(Math.max(0, alt.cost[first] - cost[first]) / divisor) + " vs charging entirely in the evening (" + capText(r) + ")."
      );
    }
    flip = threshold(months, scenario);
    text(
      "flipHead",
      flip === null ? "No outright win for overnight pricing" : flip === 0 ? "Overnight pricing already wins" : "When would overnight pricing win?"
    );
    text(
      "flip",
      flip === null ? "Even moving all eligible evening use to 11 pm would not put Ultra-Low Overnight ahead of both other plans." : flip === 0 ? "With this charging schedule, Ultra-Low Overnight is the lowest-cost plan before shifting any household use." : "Move " + flip + "% of 4\u20139 pm weekday use to 11 pm, about " + num(available * flip / 100 / r.workdays, 2) + " kWh per working day. That\u2019s the first whole percent where Ultra-Low Overnight beats both alternatives."
    );
    const partial = compare(months, { ...scenario, shift: Math.floor((flip ?? 100) / 2) / 100 });
    const half = Math.floor((flip ?? 100) / 2);
    text(
      "sensitivity",
      flip === 0 ? "Confirm your overnight schedule is realistic before switching." : "At " + half + "% shifted, " + names[partial.order[0]] + " costs least. Only count appliances you can actually reschedule."
    );
    $("try").hidden = flip === null || flip === 0;
    text("try", flip === Math.round(shift * 100) ? "Reset shift" : "Try " + flip + "% \u2192");
    const wins = rows.filter((m) => m.cost[first] - m.cost[m.order[0]] < 5e-3).length;
    text(
      "robust",
      names[first] + " is lowest or tied in " + wins + " of " + rows.length + " months. " + num(r.total, 1) + " kWh in this scenario." + (evOn ? " Includes " + num(ev * r.days, 0) + " kWh of new charging." : "")
    );
    function cells(label, total, costs, sorted) {
      const tied = sorted.filter((p) => costs[p] - costs[sorted[0]] < 5e-3);
      return "<tr><td>" + label + "</td><td>" + num(total) + "</td>" + plans.map(
        (p) => '<td class="' + (tied.includes(p) ? "low" : "") + '">' + money(costs[p]) + "</td>"
      ).join("") + "<td>" + tied.map((p) => short[p]).join(" / ") + "</td></tr>";
    }
    $("monthly").innerHTML = rows.map((m) => cells(monthName(m.cal.key), m.total, m.cost, m.order)).join("");
    $("totals").innerHTML = cells("Total", r.total, r.cost, r.order);
    draw();
  }
  function inspect(hour) {
    focusHour = hour;
    const bars = $("chart").querySelectorAll("button");
    bars.forEach((el, i) => {
      el.tabIndex = i === hour ? 0 : -1;
      el.setAttribute("aria-pressed", String(i === hour));
    });
    text(
      "hourRead",
      stamp(hour) + " \u2013 " + stamp((hour + 1) % 24) + "  \xB7  " + num(byHour[hour], 3) + " kWh on an average " + (day ? "weekend or holiday" : "working day")
    );
  }
  function draw() {
    document.querySelectorAll("[data-day]").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.day) === day)));
    countDays = day === 0 ? result.workdays : result.days - result.workdays;
    byHour = Array.from(
      { length: 24 },
      (_, i) => sum(result.rows.map((r) => r.k[i + day])) / countDays
    );
    text("daily", num(sum(byHour)) + " kWh / day");
    const peak = Math.max(...byHour, 1e-3);
    $("chart").querySelectorAll("button").forEach((button, i) => {
      button.setAttribute("aria-label", stamp(i) + ", " + num(byHour[i], 3) + " kWh");
      button.querySelector("i").style.height = byHour[i] / peak * 96 + "%";
    });
    inspect(focusHour);
  }
  for (let h = 0; h < 24; h++) {
    const b = document.createElement("button");
    b.className = "bar " + (h < 7 || h === 23 ? "overnight" : h >= 16 && h < 21 ? "evening" : "");
    b.append(document.createElement("i"));
    b.onpointerenter = b.onclick = b.onfocus = () => inspect(h);
    b.onkeydown = (e) => {
      if (["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) {
        e.preventDefault();
        const next = e.key === "Home" ? 0 : e.key === "End" ? 23 : (h + (e.key === "ArrowRight" ? 1 : 23)) % 24;
        $("chart").children[next].focus();
      }
    };
    $("chart").append(b);
  }
  function selectArea() {
    const code = input("area").value.toUpperCase().trim();
    if (!Object.hasOwn(areas, code)) {
      notice(
        "err",
        "No complete year for that prefix. Results still show " + area + ". Choose one of the listed prefixes or import your meter file."
      );
      return;
    }
    if (!input("scale").validity.valid) {
      notice("err", "Enter 1 to 20,000 kWh or clear the field, then compare plans.");
      return;
    }
    if (code !== area) {
      area = code;
      load(areaProfile(code, areas[code]));
    } else scale();
  }
  input("area").oninput = () => {
    if (input("area").value.length === 3) selectArea();
    else notice("err", "Showing " + area + " until you enter a complete prefix.");
  };
  $("area-form").onsubmit = (event) => {
    event.preventDefault();
    compareNow();
  };
  function compareNow() {
    if (profile.source === "area") selectArea();
    if (!$("err").hidden) {
      input(input("scale").validity.valid ? "area" : "scale").focus();
      return;
    }
    $("compare").focus({ preventScroll: true });
    jump("compare");
  }
  $("compareNow").onclick = compareNow;
  function scale() {
    if (!input("scale").validity.valid) {
      notice(
        "err",
        "Enter 1 to 20,000 kWh or clear the field. The previous calculation is still shown."
      );
      return;
    }
    if (input("area").value.toUpperCase() === area) notice("err");
    refreshBase();
  }
  input("scale").oninput = scale;
  $("unscale").onclick = () => {
    input("scale").value = "";
    scale();
  };
  $("current").onchange = render;
  for (const id of ["evOn", "ev", "shift", "delay"]) input(id).oninput = render;
  $("reset").onclick = () => reset();
  $("tryEV").onclick = () => {
    if (evPoint === null) return;
    input("delay").value = String(evPoint);
    day = 0;
    focusHour = 23;
    render();
    jump("compare");
  };
  $("try").onclick = () => {
    input("shift").value = String(Math.round(scenario.shift * 100) === flip ? 0 : flip);
    day = 0;
    focusHour = 23;
    render();
    jump("compare");
  };
  document.querySelectorAll("[data-day]").forEach(
    (b) => b.onclick = () => {
      day = Number(b.dataset.day);
      draw();
    }
  );
  document.querySelectorAll("[data-period]").forEach(
    (b) => b.onclick = () => {
      average = b.dataset.period === "monthly";
      document.querySelectorAll("[data-period]").forEach((el) => el.setAttribute("aria-pressed", String(el === b)));
      render();
    }
  );
  $("auditBtn").onclick = () => {
    detail("audit").open = true;
    jump("audit-section");
  };
  $("help").onclick = () => {
    detail("methodBody").open = true;
  };
  if (location.hash === "#method") detail("methodBody").open = true;
  $("import").onclick = () => {
    text("fileStatus", "");
    dialog("importModal").showModal();
  };
  $("forget").onclick = () => {
    fileVersion++;
    if (!areas[area]) {
      displayResults(false);
      input("meter").value = "";
      location.reload();
      return;
    }
    load(areaProfile(area, areas[area]));
  };
  async function read(file) {
    if (!file) return;
    const version = ++fileVersion;
    input("meter").value = "";
    text("fileStatus", "Checking readings\u2026");
    try {
      if (/\.zip$/i.test(file.name))
        throw new Error("Unzip the download first. Choose one XML or CSV file inside it.");
      if (file.size > 24 * 1024 * 1024)
        throw new Error("File is larger than 24 MB. Export a shorter date range.");
      const raw = await file.text();
      if (version !== fileVersion || !dialog("importModal").open) return;
      const p = importFile(raw);
      load(p);
      dialog("importModal").close();
      jump("source");
    } catch (e) {
      if (version === fileVersion) text("fileStatus", errorMessage(e));
    }
  }
  input("meter").onchange = () => read(input("meter").files?.[0]);
  var drop = $("drop");
  drop.ondragover = (e) => {
    e.preventDefault();
    drop.classList.add("over");
  };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = (e) => {
    e.preventDefault();
    drop.classList.remove("over");
    if (e.dataTransfer?.files.length !== 1) {
      text("fileStatus", "Choose one file at a time.");
      return;
    }
    read(e.dataTransfer.files[0]);
  };
  dialog("importModal").onclose = () => {
    fileVersion++;
    input("meter").value = "";
    text("fileStatus", "");
  };
  document.querySelectorAll("dialog .close").forEach((b) => b.onclick = () => b.closest("dialog").close());
  function download(content, name) {
    const a = document.createElement("a");
    const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
    a.href = url;
    a.download = "wattwise-" + name + ".csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3e3);
  }
  $("template").onclick = () => {
    const data = calendar("2026-01").entries.map(
      ({ start, slot }) => new Date(start * 1e3).toISOString() + "," + (slot % 24 >= 16 && slot % 24 < 21 ? "0.92" : "0.42") + ",60"
    );
    download(["start,kWh,minutes", ...data].join("\r\n"), "synthetic-example");
  };
  $("export").onclick = () => {
    text(
      "exportText",
      profile.name + " \xB7 " + duration(months) + " \xB7 " + num(result.total, 1) + " kWh \xB7 " + Math.round(scenario.shift * 100) + "% shifted \xB7 " + scenario.ev + " extra kWh/day"
    );
    dialog("exportModal").showModal();
  };
  $("print").onclick = () => {
    dialog("exportModal").close();
    window.print();
  };
  $("save").onclick = $("csv").onclick = () => download(report(result, scenario, profile.name, today()), "monthly");
  $("hours").onclick = () => download(report(result, scenario, profile.name, today(), true), "calculation");
  var { tou, ulo, tier } = rates;
  $("rateCard").innerHTML = "<p><b>Time-of-Use</b> \xB7 " + tou.off + "\xA2/kWh off-peak, " + tou.mid + "\xA2 mid-peak, " + tou.on + "\xA2 on-peak. On weekdays, 7 pm\u20137 am is off-peak. Summer peak is 11 am\u20135 pm. Winter peaks are 7\u201311 am and 5\u20137 pm. Remaining weekday hours are mid-peak.</p><p><b>Ultra-Low Overnight</b> \xB7 " + ulo.overnight + "\xA2/kWh every night from 11 pm\u20137 am. Weekdays 4\u20139 pm cost " + ulo.on + "\xA2. Other daytime hours cost " + ulo.mid + "\xA2 on weekdays and " + ulo.weekend + "\xA2 on weekends and holidays.</p><p><b>Tiered</b> \xB7 " + tier.low + "\xA2/kWh for the first " + tier.summer + " kWh per summer month or " + tier.winter + " kWh per winter month. Additional kWh cost " + tier.high + "\xA2.</p>";
  if (areas && areas[area]) {
    for (const code of Object.keys(areas)) {
      const option = document.createElement("option");
      option.value = code;
      $("areas").append(option);
    }
    load(areaProfile(area, areas[area]));
  } else {
    displayResults(false);
    $("area-form").hidden = true;
    $("scale-field").hidden = true;
    notice("err", "Area data could not load. Reload the planner or import a meter file.");
  }
})();
