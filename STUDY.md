# Solar cooling investment study

Open [the investment calculator](https://rhornedo.github.io/wattwise/investment/) to compare two investments with a zero-cost alternative. Change the annual price, degradation and delay, save and reopen scenarios as JSON, or export the yearly figures as CSV. The extra lower-cost Bauchi option is hypothetical. Run `node --test model.test.cjs` to verify the browser calculations.

## When greater collector efficiency leaves the water too cool

A solar absorption cooling design for Bauchi, Nigeria, needs heat at a particular temperature to charge its thermal store. Faster flow raises collector efficiency but can leave the outlet too cool. A second question follows even if the equipment works as designed. What price would each avoided kilowatt-hour have to earn to pay back the module?

This small, reproducible study separates the original engineering choices from a new economic sensitivity. Both refer to a proposed module. There are no field measurements or live tariffs here.

## Try the analysis

Python 3.9 or later is sufficient. From this folder, run the following commands.

```sh
python3 -B -m unittest -v
python3 -B solar.py > report.json
python3 -B -c "from solar import Module; print(Module().break_even(0.05))"
```

The last command gives about £0.4711/kWh. The tests check the committed report against the calculations. Regenerate the JSON after a deliberate input change.

## Which flow setting would you choose?

The design used a minimum outlet temperature of 396 K (122.85 °C). For each level of direct normal irradiance (DNI), the study chose the highest flow that still met that target.

| Irradiance | Study flow in m³/s | Setting in L/s |
| --- | ---: | ---: |
| Low | 0.00025 | 0.25 |
| Average | 0.00036 | 0.36 |
| High | 0.00050 | 0.50 |

The high-sun setting is twice the low-sun setting. Leaving it fixed as sunlight falls could therefore miss the charging threshold. The comparison deliberately accepts only these three known settings. A lower setting indicates less flow than the study selected. A higher setting exceeds the reported limit. Neither comparison predicts a new outlet temperature, an exact efficiency or a daily cooling yield.

## How much would the saved electricity need to be worth?

The original thesis estimated 6.5 MWh and 2.8 tonnes of CO₂ avoided per year, a 30-year net present value (NPV) of −£32,835 and an internal rate of return of −5%. The original discount rate and avoided tariff have not been established for this exercise. Those figures are historical context.

For a fresh sensitivity, assume one module costs £45,000 up front. Each year for 30 years it avoids 6,500 kWh of grid electricity and costs £135 to operate. These are rounded design assumptions. Use constant real prices and a real discount rate, with every annual cash flow at year-end.

```text
A(r) = sum of (1 + r)^(-t) for t = 1 through 30
NPV  = -45000 + (6500 × price - 135) × A(r)
Break-even price = (45000 / A(r) + 135) / 6500
```

| Real discount rate | Break-even GBP/kWh | NPV at £0.35/kWh | NPV at £0.50/kWh |
| --- | ---: | ---: | ---: |
| 0% | 0.2515 | £19,200 | £48,450 |
| 5% | 0.4711 | −£12,103 | £2,885 |
| 10% | 0.7552 | −£24,826 | −£15,635 |

At 5%, moving from an illustrative 35p to 50p per kWh changes the investment decision. Establishing which electricity source the chiller would displace, and what that electricity actually costs, would be a priority before recommending an investment.

The grid spans 0% to 10% in one percentage point steps and £0.10 to £0.90 per kWh in five-pence steps. The prices are hypothetical. Changing the selected flow does not change annual savings in this scenario. An hourly performance model would be required to couple the two calculations. The simple sensitivity omits equipment replacement, degradation, residual value, taxes, carbon credits and any avoided network extension costs.

## Data for the website

The generated `report.json` carries the inputs and separates the historical values in `original` from the new `scenarios`. Select a row by `ratePct`. Its `npvGBP` values correspond in order to the top-level `prices` list. The annual cost in pounds is `assumptions.opexGBP`. Within each irradiance row, `comparison` follows the low-to-high order of the settings in `flows`. The Python functions take discount rates as fractions, so 5% is 0.05.

## Source

Ricardo Joaquin Hornedo Aldeco, *Concentrating Solar Power Design with Phase-Change Material Storage for Absorption Chilling in Bauchi, Nigeria*, MSc thesis, Cranfield University, 2020. See the solar field performance analysis, Evaluation of the Design and Discussion. Only the stated numerical inputs and design choices enter this review.
