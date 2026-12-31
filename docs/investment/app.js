const E = EnergyCompare;
const common = {
  years: "Study period (years)",
  rate: "Discount rate (%)",
  price: "Year 1 price / kWh",
  growth: "Yearly price change (%)",
};
const project = {
  name: "Project name",
  cost: "Upfront cost",
  saved: "kWh saved / year",
  opex: "Annual running cost",
  decline: "Yearly decline (%)",
  delay: "Delay (years)",
};
function entry(el, prefix, fields) {
  for (const [k, label] of Object.entries(fields)) {
    let l = cell("label", label, "sp"),
      n = cell("input", "");
    n.id = prefix + k;
    n.type = k === "name" ? "text" : "number";
    n.step = ["years", "delay"].includes(k) ? 1 : "any";
    n.maxLength = 40;
    n.oninput = update;
    l.append(n);
    el.append(l);
  }
}
choices(
  "currency",
  E.currencies.map((x) => [x, x]),
);
$("currency").oninput = update;
entry($("common"), "", common);
for (const c of ["A", "B"]) {
  let col = cell("div", "");
  col.append(cell("span", c, "legend " + (c === "B" ? "orange" : "")));
  entry(col, c, project);
  $("options").append(col);
}
let result;
function read(prefix, keys) {
  return Object.fromEntries(
    Object.keys(keys).map((k) => [
      k,
      k === "name" ? val(prefix + k) : $(prefix + k).valueAsNumber,
    ]),
  );
}
function loadCase(src, title) {
  let s = E.validate(src);
  $("currency").value = s.currency;
  for (let k in common) $(k).value = s[k];
  s.projects.forEach((p, i) => {
    for (let k in project) $("AB"[i] + k).value = p[k];
  });
  show("example", title);
  update();
}
const money = (n) =>
  n.toLocaleString("en-CA", {
    style: "currency",
    currency: val("currency"),
    maximumFractionDigits: 0,
    minimumFractionDigits: 0,
  });
function update() {
  try {
    result = E.run({
      currency: val("currency"),
      ...read("", common),
      projects: ["A", "B"].map((c) => read(c, project)),
    });
  } catch (e) {
    result = null;
    show("error", e.message);
  }
  $("error").hidden = !!result;
  $("ledger").hidden = $("results").hidden = $("download").disabled = !result;
  if (!result) return;
  const { scenario: s, results: rr, winners, best } = result;
  const names = s.projects.map((p) => p.name).concat("Do nothing");
  show("verdict", winners.map((i) => names[i]).join(" / "));
  show(
    "difference",
    winners.length > 1
      ? "Tied within rounding."
      : winners[0] === 2
        ? "Neither investment covers its costs under these assumptions."
        : money(best) + " ahead of doing nothing over " + s.years + " years.",
  );
  show(
    "subtitle",
    "Cumulative value in " + s.currency + " · years 0–" + s.years,
  );
  $("summary").replaceChildren();
  $("threshold").replaceChildren();
  rr.forEach((r, i) => {
    let d = cell("div", "", "pre");
    d.append(
      cell("span", "AB"[i], "legend " + (i ? "orange" : "")),
      cell("h3", names[i], "sp"),
      cell("p", money(r.npv), "bigger sp"),
      cell("p", "Net present value", "muted"),
      cell(
        "p",
        r.discountedPayback === null
          ? "No discounted payback in period"
          : "Discounted payback in year " + r.discountedPayback,
        "sp",
      ),
    );
    $("summary").append(d);
    $("threshold").append(
      cell(
        "p",
        "AB"[i] +
          "   ·   " +
          (r.breakEven === null
            ? "No avoided energy"
            : r.breakEven.toLocaleString("en-CA", {
                maximumFractionDigits: 5,
              }) +
              " " +
              s.currency +
              " / kWh"),
        "sp",
      ),
    );
  });
  const i = val("which");
  choices(
    "which",
    s.projects.map((p, j) => [j, "AB"[j] + " · " + p.name]),
  );
  $("which").value = i || 0;
  draw(rr, s.years);
  ledger();
}
function draw(rr, n) {
  const total = rr.flatMap((r) => r.rows.map((v) => v.discounted));
  const min = Math.min(0, ...total),
    max = Math.max(min === 0 ? 1 : 0, ...total);
  const x = (t) => 76 + (t / n) * 335,
    y = (v) => 16 + (173 * (max - v)) / (max - min);
  const compact = new Intl.NumberFormat("en", {
    notation: "compact",
    maximumFractionDigits: 1,
  });
  let html = "";
  for (let i = 0; i <= 4; i++) {
    let v = min + ((max - min) * i) / 4;
    html +=
      '<path stroke="#d6e2df" d="M76 ' +
      y(v) +
      'h335"/><text x="67" y="' +
      (y(v) + 5) +
      '" text-anchor="end">' +
      compact.format(v) +
      "</text>";
  }
  for (let t of new Set([0, Math.round(n / 2), n]))
    html +=
      '<text x="' + x(t) + '" y="215" text-anchor="middle">' + t + "</text>";
  html +=
    '<path stroke="#193736" stroke-dasharray="5 3" d="M76 ' + y(0) + 'h335"/>';
  rr.forEach((r, i) => {
    const color = i ? "#c7441f" : "#00786a";
    html +=
      '<polyline points="' +
      r.rows.map((v) => x(v.year) + "," + y(v.discounted)).join(" ") +
      '" stroke="' +
      color +
      '" stroke-width="3.7" fill="none" ' +
      (i ? 'stroke-dasharray="9 4"' : "") +
      '/><circle cx="411" cy="' +
      y(r.npv) +
      '" r="5" fill="' +
      color +
      '"/>';
  });
  $("chart").innerHTML = html;
}
function ledger() {
  if (result)
    table(
      "rows",
      result.results[+val("which")].rows.map((r) => [
        r.year,
        Math.round(r.kwh),
        r.tariff?.toFixed(4) ?? "—",
        ...["gross", "capital", "opex", "net", "pv", "discounted"].map((k) =>
          r[k].toFixed(2),
        ),
      ]),
    );
}
$("which").onchange = ledger;
$("toggle").onclick = () => {
  $("flows").hidden = !$("flows").hidden;
  show("toggle", $("flows").hidden ? "Show cash flows" : "Hide cash flows");
};
$("demo").onclick = () =>
  loadCase(
    E.demo,
    "Illustrative inputs. Replace them with your own quotes and consumption estimates.",
  );
$("bauchi").onclick = () =>
  loadCase(
    E.bauchi,
    "A starts from a proposed solar cooling module in Bauchi, Nigeria. B asks what happens if its upfront cost falls to £30,000. Both use assumed savings.",
  );
$("download").onclick = () =>
  save(
    "wattwise.json",
    JSON.stringify(result.scenario, null, 2),
    "application/json",
  );
$("csv").onclick = () => save("cash-flows.csv", E.csv(result), "text/csv");
$("load").onclick = () => $("file").click();
$("file").onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    if (f.size > 50000) throw Error();
    loadCase(JSON.parse(await f.text()), "Loaded locally from " + f.name);
  } catch {
    show(
      "example",
      "Could not load that file. Use JSON exported by Wattwise. Your current inputs were kept.",
    );
  }
  e.target.value = "";
};
$("demo").click();
