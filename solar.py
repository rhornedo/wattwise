"""Revisit three solar-collector settings and price a hypothetical cooling module.

Run python3 solar.py to write a self-contained JSON report to standard output.
All electricity prices and cash flows refer to one module and constant GBP.
"""

import json
import math
from dataclasses import dataclass


# These are reported design selections at three levels of direct normal
# irradiance (DNI). The source does not establish intermediate operating points.
FLOW_M3_S = {"low": 0.00025, "average": 0.00036, "high": 0.00050}
FLOW_LPS = {case: round(flow * 1_000, 2) for case, flow in FLOW_M3_S.items()}
CHARGE_THRESHOLD_K = 396


def compare_setting(dni: str, litres_per_second: float) -> str:
    """Compare only the three published settings, without generating a curve."""
    if dni not in FLOW_LPS:
        raise ValueError("Select low, average or high irradiance.")
    if litres_per_second not in FLOW_LPS.values():
        raise ValueError("Choose one of the three reported flow settings.")
    if litres_per_second == FLOW_LPS[dni]:
        return "selected"
    if litres_per_second > FLOW_LPS[dni]:
        return "above_limit"
    return "below_limit"


@dataclass(frozen=True)
class Module:
    """Rounded inputs from the design used in a new constant-output scenario."""

    capex: float = 45_000
    annual_opex: float = 135
    annual_kwh: float = 6_500
    years: int = 30

    def __post_init__(self) -> None:
        if type(self.years) is not int or self.years < 1:
            raise ValueError("Use a positive whole number of years.")
        if any(not math.isfinite(x) or x < 0 for x in
               (self.capex, self.annual_opex, self.annual_kwh)):
            raise ValueError("Costs and energy must be finite and nonnegative.")
        if self.annual_kwh == 0:
            raise ValueError("A break-even price requires positive electricity savings.")

    def annuity_factor(self, rate: float) -> float:
        """Present value of £1 at each year-end, including the zero-rate case."""
        if not math.isfinite(rate) or rate < 0:
            raise ValueError("Use a finite, nonnegative discount rate as a fraction.")
        return math.fsum((1 + rate) ** -year for year in range(1, self.years + 1))

    def npv(self, rate: float, price: float) -> float:
        """Capital outlay today, plus discounted annual savings less annual cost."""
        if not math.isfinite(price) or price < 0:
            raise ValueError("Use a finite, nonnegative avoided price in GBP/kWh.")
        annual_net = self.annual_kwh * price - self.annual_opex
        return -self.capex + annual_net * self.annuity_factor(rate)

    def break_even(self, rate: float) -> float:
        """Solve NPV = 0 for the constant avoided electricity price in GBP/kWh."""
        annual_capital_cost = self.capex / self.annuity_factor(rate)
        return (annual_capital_cost + self.annual_opex) / self.annual_kwh


def report() -> dict:
    module = Module()
    settings = list(FLOW_LPS.values())
    prices = [pence / 100 for pence in range(10, 91, 5)]
    scenarios = []
    for percent in range(11):
        rate = percent / 100
        scenarios.append({
            "ratePct": percent,
            "breakEvenGBPPerKWh": round(module.break_even(rate), 8),
            "annuityFactor": round(module.annuity_factor(rate), 10),
            "npvGBP": [round(module.npv(rate, price), 2) for price in prices],
        })
    return {
        "source": "R. J. Hornedo Aldeco, Cranfield University MSc thesis, 2020. "
                  "Solar field performance, Evaluation of the Design and Discussion.",
        "thresholdK": CHARGE_THRESHOLD_K,
        "flows": [
            {"dni": dni, "limitLps": limit,
             "comparison": [compare_setting(dni, chosen) for chosen in settings]}
            for dni, limit in FLOW_LPS.items()
        ],
        "original": {"npvGBP": -32_835, "irrPct": -5, "co2TonnesPerYear": 2.8},
        "assumptions": {
            "capexGBP": module.capex, "opexGBP": module.annual_opex,
            "kWhPerYear": module.annual_kwh, "years": module.years,
        },
        "scope": "New illustrative sensitivity with flat real cash flows, "
                 "independent of flow setting. Prices are hypothetical.",
        "prices": prices,
        "scenarios": scenarios,
    }


if __name__ == "__main__":
    print(json.dumps(report(), indent=2, allow_nan=False))
