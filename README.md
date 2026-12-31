# Wattwise Ontario

[Compare electricity plans](https://rhornedo.github.io/wattwise/) · [Analysis of 342 postal areas](ANALYSIS.md) · [Monthly data sources](pipeline/manifest.json)

Is the overnight discount enough to offset the cost of cooking dinner at 6 pm?

Start with the first three characters of your postal code, enter an average monthly kWh figure from your bill, or load a single electricity meter. Compare Time-of-Use, Tiered and Ultra-Low Overnight using the same consumption. The planner shows which plan costs least, how often it wins across months, and what change in your schedule would put overnight pricing ahead.

For a quick check, leave M5V selected and switch on **Add EV charging**. With 10 extra kWh per day, change the overnight share from 85% to 90%. The least expensive plan changes even though the car uses the same amount of energy.

## What the comparison covers

- Residential Regulated Price Plan customers in Ontario’s Eastern time zone. The [OEB price card](https://www.oeb.ca/rates-and-your-bill/electricity-rates) effective November 1, 2026 is held constant across the selected dates. Monthly allowances reset on the first day of each calendar month. The [holiday calendar](https://www.oeb.ca/consumer-information-and-protection/electricity-rates/holiday-schedule-time-use-and-ultra-low) includes observed days.
- The estimate covers the electricity charge in Canadian dollars. Delivery, losses, taxes, rebates and regulatory fees are excluded. Utilities may use different billing cycles or prorate thresholds. Check plan eligibility and prices with your utility. Retail contracts and net metering are outside scope.
- Area mode uses per-premise averages of residential TOU customers only. The same measured load shape is replayed on each plan. Variation between homes is lost in the average, especially around tier thresholds. For a personal decision, prefer a complete year of your own consumption.

## Your meter file

[Download from Toronto Hydro](https://www.torontohydro.com/for-home/green-button) or use your local utility’s Green Button download. Select one forward electricity meter. The [ESPI reader](src/green.ts) checks Atom links, direction, unit, decimal scale and interval metadata. It reports estimated readings and rejects incompatible channels. This is a supported subset of [Green Button usage data](https://www.greenbuttonalliance.org/usage-data). It has been tested with synthetic feeds, without a customer’s private utility export.

CSV imports use interval starts, an explicit UTC offset and energy consumed during the interval. Include the minutes column for 15- or 30-minute data. Omit it for hourly data. The import dialog offers a full example month.

```csv
start,kWh,minutes
2026-11-01T01:00:00-04:00,0.526,60
2026-11-01T01:00:00-05:00,0.402,60
```

Those are different hours. The [calendar](src/calendar.ts) uses Toronto local boundaries. [Validation](src/import.ts) rejects duplicate or overlapping timestamps, unaligned intervals, blank energy values, negative loads and readings above 100 kWh per hour equivalent. An incomplete month is excluded with the first affected time. The supported period is 2024–2027, up to 24 MB and 150,000 intervals per file.

Files are parsed in memory on the device. The hosted app serves the same area data to everyone. It has no analytics, uploads, remote fonts, login or saved meter state. Clear your file when finished. Exported reports contain usage summaries and deserve the same care as your bill.

## Reproduce the calculations

Node 24 and pnpm 11. The [TypeScript model](src/rates.ts) is shared by the app, the analysis and the tests. [The CSV exporter](src/report.ts) emits unrounded-to-cents values for checking monthly and time-band totals. The published app uses basic HTML, CSS and a locally bundled script.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
node scripts/study.mjs
pnpm preview
```

Open [localhost](http://127.0.0.1:4322/). The published version lives in `docs/`. The supplied area profiles are ready for use. To rebuild them, use Python 3.11 or later with IANA time-zone data and about 200 MB of public downloads plus working space.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r pipeline/requirements.txt
.venv/bin/python -m unittest discover -s pipeline
.venv/bin/python pipeline/build.py
pnpm test
node scripts/study.mjs
```

The [Python pipeline](pipeline/build.py) checks each input against its pinned SHA-256. [DuckDB](pipeline/profiles.sql) filters and aggregates the hourly rows. The study script regenerates the [scenario CSV](pipeline/scenarios.csv) and prints the table in the [analysis](ANALYSIS.md). The tests cover DST, meter units, holidays, tier resets, conservation of energy, both schedule thresholds and two independent raw-data calculations.

## Sources

The [IESO public reports](https://reports-public.ieso.ca/public/HourlyConsumptionByFSA/) are the basis for the derived area profiles. No IESO endorsement is implied. Copyright © 2004-2026 Independent Electricity System Operator, all rights reserved. This information is subject to the [Terms of Use](https://www.ieso.ca/terms-of-use) set out in the IESO’s website (www.ieso.ca).

The earlier [solar cooling investment calculator](https://rhornedo.github.io/wattwise/investment/) and [Bauchi study](STUDY.md) remain available separately.
