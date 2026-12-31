-- input: one row per postal area, rate class, plan and hour ending.
-- A separate Python calendar has exactly one row per elapsed hour.
CREATE TABLE eligible AS
SELECT fsa, utc_start, month, slot, n, total / n AS kwh
FROM readings JOIN calendar USING (utc_start)
WHERE regexp_full_match(fsa, '[KLMN][0-9][A-Z]')
  AND n > 0 AND total >= 0 AND isfinite(total);

-- Require every expected instant exactly once. No filling suppressed cohorts.
CREATE TABLE complete AS
SELECT fsa, min(n) AS min_n, max(n) AS max_n
FROM eligible GROUP BY fsa
HAVING count(*) = (SELECT count(*) FROM calendar)
   AND count(DISTINCT utc_start) = (SELECT count(*) FROM calendar);

-- Integer milliwatt-hours per month × day class × clock hour across all included dates.
-- Sum in timestamp order to keep rounding reproducible across parallel runs.
-- Dividing EACH hour first matters when premise counts change during a month.
COPY (
  SELECT fsa, month, slot, round(sum(kwh ORDER BY utc_start)*1000000)::BIGINT AS mwh, min_n, max_n
  FROM eligible JOIN complete USING (fsa)
  GROUP BY ALL ORDER BY fsa, month, slot
) TO 'bins.csv' (HEADER, FORMAT CSV);
