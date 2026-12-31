const { test } = require("node:test");
const assert = require("node:assert/strict");
const { demo, bauchi, run, csv } = require("./docs/investment/model");
const scenario = () => structuredClone(demo);
test("Bauchi discounted sensitivity and annual energy", () => {
  const { results, winners } = run(bauchi);
  assert.ok(Math.abs(results[0].breakEven - 0.47113) < 0.00001);
  assert.equal(results[0].energySaved, 195000);
  assert.deepEqual(winners, [1]);
  assert.equal(results[0].discountedPayback, null);
});
test("a project with no avoided energy has no finite threshold", () => {
  const s = scenario();
  s.projects.forEach((p) => (p.saved = 0));
  const r = run(s);
  assert.deepEqual(r.winners, [2]);
  assert.equal(r.results[0].breakEven, null);
});
test("capital is paid before a full year of delay, operating costs start later", () => {
  const r = run(demo).results[1].rows;
  assert.equal(r[0].net, -36500);
  assert.equal(r[1].net, 0);
  assert.equal(r[2].kwh, 26000);
  assert.equal(r[3].kwh, 25805);
});
test("break-even price zeroes net present value", () => {
  const s = scenario();
  s.price = run(s).results[1].breakEven;
  assert.ok(Math.abs(run(s).results[1].npv) < 1e-6);
});
test("reject invalid horizons. keep user-provided names out of CSV", () => {
  const s = scenario();
  s.years = 1;
  assert.throws(() => run(s), RangeError);
  s.years = 20;
  s.projects[0].name = "=unexpected";
  const data = csv(run(s));
  assert.equal(data.trim().split("\r\n").length, 43);
  assert.ok(!data.includes("unexpected"));
});
