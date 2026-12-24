"""Jalankan dengan: python -m unittest discover tests"""
import os
import sys
import unittest
from datetime import date
from xml.etree import ElementTree

import numpy as np
from skyfield import almanac
from skyfield.api import wgs84

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import engine
import halaman
from app import app


class EngineTest(unittest.TestCase):
    def test_matches_skyfield(self):
        """Jalur cepat numpy harus sama dengan perhitungan langsung Skyfield."""
        for target in ('1447-09', '1447-10', '1447-12', '1448-09'):
            index = engine.parse_month(target)
            d = engine.observation_date(index)
            for lat, lon in ((5.894, 95.319), (-6.824, 107.616), (-8.499, 140.404)):
                got = engine.analyse_location(lat, lon, target)
                topos = wgs84.latlon(lat, lon)
                t0, t1 = engine.ts.utc(d.year, d.month, d.day, 5), engine.ts.utc(d.year, d.month, d.day, 15)
                times, ups = almanac.find_discrete(t0, t1, almanac.sunrise_sunset(engine.eph, topos))
                sunset = [t for t, up in zip(times, ups) if up == 0][0]
                alt, az, _ = (engine.earth + topos).at(sunset).observe(engine.moon).apparent().altaz()
                self.assertAlmostEqual(got['tinggi'], alt.degrees, delta=0.02)
                self.assertAlmostEqual(got['azimut_bulan'], az.degrees, delta=0.02)
                sets, ups = almanac.find_discrete(
                    sunset, engine.ts.tt_jd(sunset.tt + 0.4),
                    almanac.risings_and_settings(engine.eph, engine.moon, topos, radius_degrees=0.2667))
                lag = [(t.tt - sunset.tt) * 1440 for t, up in zip(sets, ups) if up == 0]
                self.assertAlmostEqual(got['mukuts'], lag[0] if lag else 0, delta=1.1)

    def test_month_starts(self):
        """Tanggal 1 yang ditetapkan pemerintah Indonesia."""
        for target, expected in (
            ('1446-09', date(2025, 3, 1)), ('1446-10', date(2025, 3, 31)),
            ('1446-12', date(2025, 5, 28)), ('1447-09', date(2026, 2, 19)),
            ('1447-10', date(2026, 3, 21)), ('1445-09', date(2024, 3, 12)),
            ('1445-10', date(2024, 4, 10)),
        ):
            self.assertEqual(engine.month_start(engine.parse_month(target)), expected, target)

    def test_official_dates_match(self):
        for target, official in engine.PENETAPAN.items():
            data = engine.analyse(engine.parse_month(target))
            self.assertEqual(data['awal_bulan'], official, target)
            self.assertTrue(data['sidang_isbat'])

    def test_track_agrees_with_sunset_values(self):
        data = engine.analyse(engine.parse_month('1448-08'))
        track, best = data['lintasan'], data['terbaik']
        zero = track['menit'].index(0)
        self.assertAlmostEqual(track['matahari'][zero][0], engine.HORIZON, delta=0.01)
        self.assertAlmostEqual(track['bulan'][zero][0], best['tinggi'], delta=0.01)
        self.assertAlmostEqual(track['elongasi'][zero], best['elongasi'], delta=0.01)

    def test_range_limits(self):
        for target in ('1420-01', '1470-12'):
            data = engine.analyse(engine.parse_month(target))
            self.assertEqual(data['id'], target)
            self.assertEqual(len(data['kota']), 42)
        for target in ('1419-12', '1471-01'):
            with self.assertRaises(engine.TargetError):
                engine.parse_month(target)
        months = engine.list_months()
        self.assertEqual(months['tahun'], {'awal': 1420, 'akhir': 1470})
        self.assertEqual(len(months['bulan']), 12)

    def test_old_criteria_flag(self):
        for target, old in (('1443-05', True), ('1443-06', False), ('1447-10', False)):
            self.assertEqual(engine.analyse(engine.parse_month(target))['sebelum_kriteria'], old, target)

    def test_early_morning_conjunction_uses_wib_date(self):
        data = engine.analyse(engine.parse_month('1447-12'))
        self.assertEqual(data['tanggal_rukyat'], '2026-05-17')
        self.assertGreater(data['terbaik']['tinggi'], 3)

    def test_hijri_days_are_continuous(self):
        for offset in range(0, 400):
            d = date.fromordinal(date(2026, 1, 1).toordinal() + offset)
            self.assertIn(engine.hijri_date(d)['hari'], range(1, 31))


class ApiTest(unittest.TestCase):
    def setUp(self):
        self.client = app.test_client()

    def test_ok(self):
        for url in ('/', '/api/months', '/api/predict', '/api/predict?target=ramadhan_1447',
                    '/api/location?lat=-6.8&lon=107.6'):
            self.assertEqual(self.client.get(url).status_code, 200, url)

    def test_pages(self):
        for url, title in (('/', 'Cek Hilal'), ('/tentang', 'Tentang'), ('/ramadhan-1448', '8 Februari 2027'),
                           ('/syaban-1420', "Sya&#39;ban"), ('/zulhijjah-1470', '10 September 2048')):
            res = self.client.get(url)
            self.assertEqual(res.status_code, 200, url)
            head = res.text.split('</head>')[0]
            self.assertIn(title, head.split('</title>')[0], url)
            self.assertIn(f'<link rel="canonical" href="{halaman.SITUS}{url}">', head)
        for url in ('/ramadhan-1471', '/ramadhan', '/ngawur-1448', '/tentang-1448'):
            self.assertEqual(self.client.get(url).status_code, 404, url)
        self.assertIn('noindex', self.client.get('/riwayat').text)

    def test_every_month_has_address(self):
        for index in range(engine.MIN_YEAR * 12, (engine.MAX_YEAR + 1) * 12):
            self.assertEqual(halaman.find(halaman.path(index)[1:]), index)

    def test_sitemap(self):
        self.assertIn(f'Sitemap: {halaman.SITUS}/sitemap.xml', self.client.get('/robots.txt').text)
        locs = [el.text for el in ElementTree.fromstring(self.client.get('/sitemap.xml').data).iter() if el.tag.endswith('loc')]
        self.assertGreaterEqual(len(locs), 8)
        for loc in locs:
            self.assertEqual(self.client.get(loc.removeprefix(halaman.SITUS)).status_code, 200, loc)

    def test_static_and_cache(self):
        for name in ('css/style.css', 'js/app.js', 'favicon.svg'):
            with self.client.get(f'/static/{name}') as res:
                self.assertEqual(res.status_code, 200, name)
        html = self.client.get('/').get_data(as_text=True)
        for name in ('css/style.css', 'js/app.js', 'js/scene3d.js', 'js/angkasa.js'):
            self.assertRegex(html, rf'/static/{name}\?v=[0-9a-f]{{10}}"', name)
        self.assertIn('s-maxage=86400', self.client.get('/api/predict?target=1447-10').headers['Cache-Control'])
        self.assertIn('s-maxage=600', self.client.get('/api/months').headers['Cache-Control'])
        self.assertNotIn('s-maxage', self.client.get('/api/predict?target=x').headers.get('Cache-Control', ''))

    def test_repeatable(self):
        url = '/api/location?lat=5.9&lon=95.3&target=1447-10'
        self.assertEqual(self.client.get(url).json, self.client.get(url).json)

    def test_bad_input(self):
        for url in ('/api/predict?target=x', '/api/predict?target=9999-01', '/api/predict?target=1447-13',
                    '/api/location', '/api/location?lat=nan&lon=100', '/api/location?lat=50&lon=0'):
            res = self.client.get(url)
            self.assertEqual(res.status_code, 400, url)
            self.assertIn('error', res.json)


if __name__ == '__main__':
    unittest.main()
