import json
import math
import unittest
from pathlib import Path

from solar import Module, compare_setting, report


class TestCollector(unittest.TestCase):
    def test_limit_and_comparisons(self):
        data = report()
        self.assertEqual(data["thresholdK"], 396)
        rows = data["flows"]
        self.assertEqual([row["limitLps"] for row in rows], [0.25, 0.36, 0.5])
        self.assertEqual([row["comparison"] for row in rows], [
            ["selected", "above_limit", "above_limit"],
            ["below_limit", "selected", "above_limit"],
            ["below_limit", "below_limit", "selected"],
        ])

    def test_unknown_scenarios_are_rejected(self):
        for case, flow in [("fog", 0.5), ("low", 0.42), ("average", 0.00036)]:
            with self.subTest(case=case, flow=flow), self.assertRaises(ValueError):
                compare_setting(case, flow)


class TestEconomics(unittest.TestCase):
    def test_zero_discount_matches_undiscounted_total(self):
        module = Module()
        self.assertEqual(module.annuity_factor(0), 30)
        self.assertEqual(module.npv(0, 0.35), 19_200)
        self.assertAlmostEqual(module.break_even(0), 49_050 / 195_000)

    def test_investment_is_paid_up_front(self):
        module = Module(capex=100, annual_opex=10, annual_kwh=120, years=1)
        self.assertAlmostEqual(module.npv(0.1, 1), 0)
        self.assertAlmostEqual(module.break_even(0.1), 1)

    def test_discounted_cash_flows_match_closed_form(self):
        module = Module()
        for pct in range(1, 11):
            r = pct / 100
            with self.subTest(rate=r):
                self.assertAlmostEqual(module.annuity_factor(r), (1 - (1 + r)**-30) / r)

    def test_break_even_root_and_price_direction(self):
        module = Module()
        last_price = 0
        for pct in range(11):
            r = pct / 100
            price = module.break_even(r)
            with self.subTest(rate=r):
                self.assertGreater(price, last_price)
                self.assertAlmostEqual(module.npv(r, price), 0)
                self.assertLess(module.npv(r, price - 0.01), 0)
                self.assertGreater(module.npv(r, price + 0.01), 0)
                last_price = price

    def test_invalid_inputs(self):
        for args in ({"years": 0}, {"years": 1.5}, {"annual_kwh": 0},
                     {"capex": -1}, {"annual_opex": math.nan}):
            with self.subTest(args=args), self.assertRaises(ValueError):
                Module(**args)
        for rate, price in [(-0.1, 0.5), (math.inf, 1), (0.01, math.nan), (0.1, -2)]:
            with self.subTest(rate=rate, price=price), self.assertRaises(ValueError):
                Module().npv(rate, price)


class TestReport(unittest.TestCase):
    def test_json_is_current_and_price_order_is_preserved(self):
        data = json.loads(Path(__file__).with_name("report.json").read_text())
        self.assertEqual(report(), data)
        self.assertEqual(data["prices"], [p / 100 for p in range(10, 91, 5)])
        self.assertEqual([row["ratePct"] for row in data["scenarios"]], list(range(11)))
        for row in data["scenarios"]:
            self.assertEqual(len(row["npvGBP"]), 17)
            self.assertEqual(sorted(row["npvGBP"]), row["npvGBP"])
        self.assertEqual(data["scenarios"][5]["npvGBP"][data["prices"].index(0.35)], -12102.95)


if __name__ == "__main__":
    unittest.main()
