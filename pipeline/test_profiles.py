import csv
import os
import unittest
import tempfile
from pathlib import Path
import duckdb

HERE=Path(__file__).parent.resolve()

class CoverageTests(unittest.TestCase):
    def setUp(self):
        self.old=os.getcwd()
        self.tmp=tempfile.TemporaryDirectory()
        os.chdir(self.tmp.name)
        self.db=duckdb.connect(':memory:')
        self.db.execute("CREATE TABLE readings(fsa VARCHAR,utc_start BIGINT,total DOUBLE,n INTEGER)")
        self.db.execute("CREATE TABLE calendar AS SELECT 1 AS utc_start,'2026-01' AS month,0 AS slot UNION ALL SELECT 2,'2026-01',0")

    def tearDown(self):
        self.db.close()
        os.chdir(self.old)
        self.tmp.cleanup()

    def apply(self, rows):
        self.db.executemany('INSERT INTO readings VALUES (?,?,?,?)',rows)
        self.db.execute((HERE/'profiles.sql').read_text())
        with open('bins.csv') as f:
            return list(csv.DictReader(f))

    def test_each_hour_has_its_own_denominator(self):
        result=self.apply([('M4K',1,100,100),('M4K',2,100,200)])
        self.assertEqual(int(result[0]['mwh']),1500000)
        self.assertEqual(result[0]['min_n'],'100')
        self.assertEqual(result[0]['max_n'],'200')

    def test_gaps_duplicates_and_invalid_rows_are_not_complete(self):
        result=self.apply([('M4K',1,100,100),('M4K',1,100,100),
            ('M5V',1,100,100),('K1A',1,100,100),('K1A',2,100,0),
            ('L1A',1,100,100),('L1A',2,-1,100),('M5',1,100,100),('M5',2,100,100)])
        self.assertEqual(result,[])

    def test_prior_months_do_not_leak(self):
        result=self.apply([('M4K',0,1000,100),('M4K',1,100,100),('M4K',2,100,100)])
        self.assertEqual(int(result[0]['mwh']),2000000)
