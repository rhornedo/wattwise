/* Same calculation engine in a browser and in the zero-dependency Node tests. */
(function (root) {
  "use strict";
  const currencies = ["CAD", "USD", "GBP", "EUR", "MXN", "NGN", "CLP", "AUD", "INR"];
  const demo = {
    currency: "CAD", years: 20, rate: 5, price: 0.18, growth: 1,
    projects: [
      {name: "Lighting retrofit", cost: 18000, saved: 16000, opex: 250, decline: 0.5, delay: 0},
      {name: "Rooftop solar", cost: 36500, saved: 26000, opex: 350, decline: 0.75, delay: 1}
    ]
  };
  const bauchi = {
    currency: "GBP", years: 30, rate: 5, price: 0.35, growth: 0,
    projects: [
      {name: "Bauchi design", cost: 45000, saved: 6500, opex: 135, decline: 0, delay: 0},
      {name: "Lower cost case", cost: 30000, saved: 6500, opex: 135, decline: 0, delay: 0}
    ]
  };

  function number(n, label, low, high, integer = false) {
    if (!Number.isFinite(n) || n < low || n > high || (integer && !Number.isInteger(n))) {
      throw new RangeError(label + " must be " + (integer ? "a whole number " : "") + "between " + low + " and " + high + ".");
    }
    return n;
  }

  function validate(s) {
    if (!s || !currencies.includes(s.currency) || !Array.isArray(s.projects) || s.projects.length !== 2) {
      throw new TypeError("Choose an Energy Compare file with two options and a supported currency.");
    }
    const years = number(s.years, "Study period", 1, 60, true);
    return {
      currency: s.currency, years,
      rate: number(s.rate, "Discount rate", 0, 50),
      price: number(s.price, "Energy price", 0, 1000000),
      growth: number(s.growth, "Annual price change", -20, 20),
      projects: s.projects.map((p, i) => {
        const letter = i ? "B" : "A";
        if (!p || typeof p.name !== "string" || !p.name.trim() || p.name.length > 40) {
          throw new TypeError("Give option " + letter + " a name of 1 to 40 characters.");
        }
        return {
          name: p.name.trim(),
          cost: number(p.cost, letter + " capital cost", 0, 1e12),
          saved: number(p.saved, letter + " electricity saved", 0, 1e12),
          opex: number(p.opex, letter + " operating cost", 0, 1e12),
          decline: number(p.decline, letter + " degradation", 0, 100),
          delay: number(p.delay, letter + " full years of delay", 0, years - 1, true)
        };
      })
    };
  }

  // Use the final recovery crossing in case falling production makes a
  // project dip back below zero. Cash is posted at each year-end.
  function payback(rows, key) {
    const lastNegative = rows.reduce((last, row) => row[key] < -1e-7 ? row.year : last, -1);
    return lastNegative === rows.length - 1 ? null : lastNegative + 1;
  }

  function calculate(s, p) {
    let cumulative = -p.cost, discounted = -p.cost;
    let pvCosts = p.cost, weightedEnergy = 0, energySaved = 0;
    const rows = [{year: 0, kwh: 0, tariff: null, gross: 0, capital: p.cost, opex: 0,
      net: -p.cost, pv: -p.cost, cumulative, discounted}];
    for (let year = 1; year <= s.years; year++) {
      const age = year - p.delay - 1;
      const kwh = age < 0 ? 0 : p.saved * (1 - p.decline / 100) ** age;
      const priceFactor = (1 + s.growth / 100) ** (year - 1);
      const tariff = s.price * priceFactor;
      const gross = kwh * tariff;
      const opex = age < 0 ? 0 : p.opex;
      const net = gross - opex;
      const discount = (1 + s.rate / 100) ** -year;
      const pv = net * discount;
      cumulative += net;
      discounted += pv;
      pvCosts += opex * discount;
      energySaved += kwh;
      weightedEnergy += kwh * priceFactor * discount;
      rows.push({year, kwh, tariff, gross, capital: 0, opex, net, pv, cumulative, discounted});
    }
    return {
      rows, npv: discounted, energySaved, pvCosts, weightedEnergy,
      payback: payback(rows, "cumulative"), discountedPayback: payback(rows, "discounted"),
      breakEven: weightedEnergy > 0 ? pvCosts / weightedEnergy : null
    };
  }

  function run(input) {
    const s = validate(input);
    const results = s.projects.map(p => calculate(s, p));
    const ranking = [...results.map(r => r.npv), 0];
    const best = Math.max(...ranking);
    const winners = [0, 1, 2].filter(i => best - ranking[i] < 0.005);
    return {scenario: s, results, best, winners};
  }

  function csv(report) {
    const keys = ["year", "capital", "kwh", "tariff", "gross", "opex", "net", "pv", "cumulative", "discounted"];
    const rows = [["option", "currency", ...keys, "discount_rate_pct", "price_change_pct", "degradation_pct", "delay_years"]];
    const s = report.scenario;
    // Only controlled identifiers go into the spreadsheet, never editable names.
    report.results.forEach((r, i) => r.rows.forEach(row => {
      const p = s.projects[i];
      rows.push([i ? "B" : "A", s.currency, ...keys.map(k => row[k] == null ? "" : +row[k].toFixed(8)),
                 s.rate, s.growth, p.decline, p.delay]);
    }));
    return rows.map(row => row.join(",")).join("\r\n") + "\r\n";
  }

  const api = {currencies, demo, bauchi, validate, run, csv};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.EnergyCompare = api;
})(globalThis);
