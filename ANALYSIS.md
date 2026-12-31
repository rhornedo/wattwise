# Should an EV owner switch to overnight pricing?

Adding 10 kWh a day entirely overnight made **Ultra-Low Overnight** the lowest-cost option for **54 of 342** Ontario area profiles. Time-of-Use cost less for the other 288. The overnight discount competes with a much higher price between 4 and 9 pm on working days. What the rest of the home does at that time can change the answer.

[Open the planner](https://rhornedo.github.io/wattwise/) · [Inspect all 1,710 area and scenario combinations](pipeline/scenarios.csv) · [Repeat the study](scripts/study.mjs)

## Five schedules and three plans

Each row counts area profiles. Every area gets one vote regardless of size. “Close” means the two lowest annual charges differ by less than $12. It overlaps the plan counts.

| Extra use | Tiered | Time-of-Use | Ultra-Low Overnight | Ties | Close |
|---|---:|---:|---:|---:|---:|
| Original usage | 325 | 17 | 0 | 0 | 19 |
| 10 kWh/day, 0% overnight | 230 | 112 | 0 | 0 | 153 |
| 10 kWh/day, 85% overnight | 0 | 341 | 1 | 0 | 4 |
| 10 kWh/day, 90% overnight | 0 | 333 | 9 | 0 | 5 |
| 10 kWh/day, 100% overnight | 0 | 288 | 54 | 0 | 31 |

The extra 3,650 kWh is a hypothetical charging budget at the outlet. Overnight energy is distributed across the available hours from 11 pm to 7 am and the remainder from 5 pm to 9 pm. Existing household usage stays in place. The price card is held at [November 2026 OEB rates](https://www.oeb.ca/rates-and-your-bill/electricity-rates). This exercise estimates energy charges alone. It neither measures EV ownership nor predicts adoption or household savings.

## One example in Toronto

Using the unscaled M5V profile, the baseline is 3,921.50 kWh. Tiered costs $439.21, Time-of-Use $462.56 and Ultra-Low Overnight $561.05. The average profile includes 673.91 kWh on working days from 4 to 9 pm.

Moving a percentage of that evening consumption to 11 pm keeps the monthly energy total fixed. ULO saves 34¢ per shifted kWh. TOU can also get cheaper, depending on the season and original hour. Tiered stays fixed. The planner solves both pairwise cost differences and tests the first available slider setting above the two intersections. With the original load, ULO first wins at **54% shifted**, about **1.45 kWh per working day**.

Charging an EV changes the question. Leave household use in place. With 10 additional kWh per day and 85% charged overnight, TOU wins by $24.29 over ULO. At 90% the order reverses and ULO wins by $16.68. These are the adjacent 5% settings in the app.

## Where the data can mislead

The [source manifest](pipeline/manifest.json) records 19,475,902 input rows across 13 monthly files, including other customer types, other plans and a boundary month. The analysis uses only residential TOU groups for three-character postal prefixes beginning K, L, M or N. Out of 428 candidate areas, 342 had a unique eligible record for every elapsed hour between October 1, 2025 and October 1, 2026 in Toronto. That leaves 2,995,920 area-hours.

1. **Hour ending.** The [report specification](https://www.ieso.ca/-/media/Files/IESO/ReportSite/HelpFiles/Hourly-Electricity-Consumption-Data-Report-Description.pdf) identifies hour-ending data. It leaves the time zone unspecified. Fixed EST is a working assumption based on [the SME repository convention, page 6](https://www.oeb.ca/oeb/_Documents/SMdeployment/SME_TOU_Mandate_Progress_Report_Feb2013.pdf#page=6) and the 24 reported hours on both clock-change dates. The calculation converts interval starts to Toronto civil time. September 30 HE24 supplies the first hour of October. March has 743 hours and November 721.
2. **Changing denominators.** Each group’s kWh is divided by that hour’s premise count before summing. A privacy-method change effective February 2026 can change the group composition. These averages do not follow a fixed set of addresses.
3. **Compression.** Each month retains 24 working-day and 24 weekend/holiday clock-hour sums in integer milliwatt-hours. That is enough for these tariff schedules, both scenarios and calendar-month tiering. It cannot reconstruct individual days, peak demand or a customer’s actual bill cycle.
4. **Selection.** This sample omits areas with missing coverage and people already on other plans. Results describe the composite profiles. The share of households that would save cannot be inferred from the share of profiles.

Copyright © 2004-2026 Independent Electricity System Operator, all rights reserved. This information is subject to the [Terms of Use](https://www.ieso.ca/terms-of-use) set out in the IESO’s website (www.ieso.ca).
