"""Build published area profiles from the IESO public archive. Python 3.11+."""
from datetime import datetime, timezone, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo
import csv
import hashlib
import json
import os
import shutil
import sys
import tempfile
import urllib.request
import zipfile
import duckdb

ROOT = Path(__file__).resolve().parents[1]
BASE = "https://reports-public.ieso.ca/public/HourlyConsumptionByFSA/"
ZONE = ZoneInfo("America/Toronto")
MONTHS = [f"{year}{month:02}" for year in (2025, 2026) for month in range(1, 13)
          if (2025, 9) <= (year, month) <= (2026, 9)]
HOLIDAYS = set(json.loads((ROOT / "src/holidays.json").read_text()))


def calendar():
    # The first Toronto hour draws on HE24 in the preceding EST report.
    now = datetime(2025, 10, 1, tzinfo=ZONE).astimezone(timezone.utc)
    until = datetime(2026, 10, 1, tzinfo=ZONE).astimezone(timezone.utc)
    while now < until:
        local = now.astimezone(ZONE)
        rest = local.weekday() >= 5 or local.date().isoformat() in HOLIDAYS
        yield (int(now.timestamp()), local.strftime("%Y-%m"), local.hour + 24 * rest)
        now += timedelta(hours=1)


def extract(db, folder, ym, pinned):
    file = f"PUB_HourlyConsumptionByFSA_{ym}_v1"
    url = BASE + file + ".zip"
    source = folder / (ym + ".zip")
    if not source.exists():
        part = source.with_suffix(".part")
        with urllib.request.urlopen(url, timeout=90) as response, part.open("wb") as output:
            shutil.copyfileobj(response, output)
        part.replace(source)
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    if pinned and pinned[ym]["sha256"] != digest:
        raise ValueError(f"{ym} input changed. Inspect the new release before re-pinning.")
    with zipfile.ZipFile(source) as z:
        # Since April 2026 each CSV sits inside a directory of the same name.
        member, = [s for s in z.namelist() if Path(s).name == file + ".csv"]
        with z.open(member) as incoming, open("month.csv", "wb") as out:
            shutil.copyfileobj(incoming, out)
    db.execute("""CREATE OR REPLACE TEMP TABLE batch AS
        SELECT * FROM read_csv('month.csv', skip=3, header=true,
         columns={'fsa':'VARCHAR','day':'DATE','he':'INTEGER','segment':'VARCHAR',
                  'plan':'VARCHAR','total':'DOUBLE','n':'INTEGER'})""")
    rows, bad = db.execute("""SELECT count(*), count(*) FILTER
       (WHERE he IS NULL OR he NOT BETWEEN 1 AND 24 OR day IS NULL OR strftime(day,'%Y%m') != ?)
       FROM batch""", [ym]).fetchone()
    if bad or not rows:
        raise ValueError(f"Unexpected hours in {ym}")
    # HE1 starts at 00:00 fixed EST, which is 05:00 UTC.
    db.execute("""INSERT INTO readings SELECT fsa,
        epoch(day)::BIGINT + (he - 1 + 5) * 3600, total, n
        FROM batch WHERE segment='Residential' AND plan='TOU'""")
    print(ym, rows, flush=True)
    return dict(url=url, sha256=digest, rows=rows)


def build(folder):
    db = duckdb.connect(config={"threads": 3, "memory_limit": "1GB"})
    db.execute("CREATE TABLE readings (fsa VARCHAR, utc_start BIGINT, total DOUBLE, n INTEGER)")
    db.execute("CREATE TABLE calendar (utc_start BIGINT PRIMARY KEY, month VARCHAR, slot INTEGER)")
    hours = list(calendar())
    assert len(hours) == 8760
    db.executemany("INSERT INTO calendar VALUES (?,?,?)", hours)
    log = ROOT / "pipeline/manifest.json"
    pinned = json.loads(log.read_text())["reports"] if log.exists() else {}
    records = {ym: extract(db, folder, ym, pinned) for ym in MONTHS}
    db.execute((ROOT / "pipeline/profiles.sql").read_text())
    data = {}
    with open("bins.csv") as f:
        for area, month, slot, mwh, lo, hi in list(csv.reader(f))[1:]:
            group = data.setdefault(area, {"min": int(lo), "max": int(hi), "mwh": []})
            assert len(group["mwh"]) % 48 == int(slot)
            group["mwh"].append(int(mwh))
    assert "M5V" in data and all(len(d["mwh"]) == 12 * 48 for d in data.values())
    valid, potential = db.execute("SELECT count(*), count(distinct fsa) FROM eligible").fetchone()
    selected = len(data) * len(hours)
    manifest = dict(reports=records, sourceRows=sum(v['rows'] for v in records.values()),
                    eligibleHours=valid, candidateAreas=potential, publishedAreas=len(data),
                    includedHours=selected, firstMonth="2025-10", lastMonth="2026-09")
    print({k:v for k,v in manifest.items() if k!='reports'})
    log.write_text(json.dumps(manifest, indent=2)+"\n")
    (ROOT / "docs/areas.js").write_text("window.WATTWISE_AREAS=" + json.dumps(data,separators=(',',':')) + ";\n")
    db.close()


if __name__ == "__main__":
    cache = Path(sys.argv[1] if len(sys.argv) > 1 else "raw-data").resolve()
    cache.mkdir(exist_ok=True, parents=True)
    old = os.getcwd()
    with tempfile.TemporaryDirectory() as tmp:
        try:
            os.chdir(tmp)
            build(cache)
        finally:
            os.chdir(old)
