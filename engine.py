"""Mesin hisab visibilitas hilal untuk wilayah Indonesia (Skyfield + NASA JPL DE421)."""
import os
import re
from datetime import datetime, timedelta, timezone
from functools import lru_cache

import numpy as np
from skyfield import almanac
from skyfield.api import load, load_file, wgs84

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ts = load.timescale()
eph = load_file(os.path.join(BASE_DIR, 'de421.bsp'))
sun, moon, earth = eph['sun'], eph['moon'], eph['earth']

WIB = timezone(timedelta(hours=7))

# Kriteria MABIMS: tinggi toposentris, elongasi geosentris.
MIN_ALT = 3.0
MIN_ELONG = 6.4

# Tinggi titik pusat Matahari/Bulan saat terbenam (refraksi + semidiameter).
HORIZON = -0.8333

BULAN_HIJRIAH = [
    'Muharram', 'Safar', 'Rabiul Awal', 'Rabiul Akhir', 'Jumadil Awal', 'Jumadil Akhir',
    'Rajab', "Sya'ban", 'Ramadhan', 'Syawal', "Dzulqa'dah", 'Zulhijjah',
]

# Acuan penomoran lunasi: ijtima 17 Februari 2026 12:01 UTC = awal Ramadhan 1447 H.
SYNODIC = 29.530588
ANCHOR_TT = ts.utc(2026, 2, 17, 12, 1).tt
ANCHOR_INDEX = 1447 * 12 + 8
MIN_YEAR, MAX_YEAR = 1420, 1470

LAT_RANGE = (-11.5, 6.5)
LON_RANGE = (94.0, 142.0)
GRID_STEP = 0.5

# nama, lintang, bujur, selisih jam dari UTC
# Dipilih untuk aplikasi ini (bukan daftar resmi), koordinat dicocokkan dengan GeoNames.
KOTA = [
    ('Sabang', 5.894, 95.319, 7), ('Banda Aceh', 5.548, 95.324, 7), ('Medan', 3.595, 98.672, 7),
    ('Tuapejat, Mentawai', -2.036, 99.588, 7), ('Padang', -0.947, 100.417, 7),
    ('Pekanbaru', 0.507, 101.448, 7), ('Tanjungpinang', 0.918, 104.466, 7),
    ('Jambi', -1.610, 103.613, 7), ('Bengkulu', -3.793, 102.261, 7),
    ('Palembang', -2.977, 104.776, 7), ('Pangkalpinang', -2.129, 106.114, 7),
    ('Bandar Lampung', -5.397, 105.267, 7), ('Serang', -6.120, 106.150, 7),
    ('Jakarta', -6.175, 106.827, 7), ('Pelabuhan Ratu', -7.029, 106.558, 7),
    ('Bosscha, Lembang', -6.824, 107.616, 7), ('Garut', -7.217, 107.900, 7),
    ('Semarang', -6.967, 110.417, 7), ('Yogyakarta', -7.795, 110.369, 7),
    ('Surabaya', -7.257, 112.752, 7), ('Pontianak', -0.026, 109.343, 7),
    ('Palangka Raya', -2.209, 113.917, 7), ('Banjarmasin', -3.319, 114.591, 8),
    ('Samarinda', -0.502, 117.154, 8), ('Tanjung Selor', 2.838, 117.367, 8),
    ('Denpasar', -8.670, 115.213, 8), ('Mataram', -8.583, 116.117, 8),
    ('Kupang', -10.178, 123.607, 8), ('Makassar', -5.148, 119.432, 8),
    ('Mamuju', -2.674, 118.889, 8), ('Palu', -0.900, 119.870, 8),
    ('Kendari', -3.999, 122.513, 8), ('Gorontalo', 0.544, 123.057, 8),
    ('Manado', 1.475, 124.842, 8), ('Ternate', 0.791, 127.384, 9),
    ('Ambon', -3.695, 128.181, 9), ('Sorong', -0.876, 131.256, 9),
    ('Manokwari', -0.861, 134.062, 9), ('Nabire', -3.367, 135.496, 9),
    ('Wamena', -4.097, 138.951, 9), ('Jayapura', -2.533, 140.718, 9),
    ('Merauke', -8.499, 140.404, 9),
]


# Tanggal 1 hasil sidang isbat Kementerian Agama, untuk dibandingkan dengan hisab.
PENETAPAN = {
    '1447-09': '2026-02-19',
    '1447-10': '2026-03-21',
    '1447-12': '2026-05-18',
}
BULAN_ISBAT = (9, 10, 12)

# Rentang animasi petang di lokasi terbaik, dalam menit dari Matahari terbenam.
LINTASAN_MENIT = range(-10, 46)


class TargetError(ValueError):
    """Target bulan tidak dikenal atau di luar jangkauan."""


def today_wib():
    return datetime.now(WIB).date()


def month_id(index):
    return f'{index // 12}-{index % 12 + 1:02d}'


def month_name(index):
    return f'{BULAN_HIJRIAH[index % 12]} {index // 12} H'


def parse_month(target):
    legacy = {'ramadhan_1447': '1447-09', 'syawal_1447': '1447-10', 'zulhijjah_1447': '1447-12'}
    match = re.fullmatch(r'(\d{4})-(\d{2})', legacy.get(target, target))
    if not match:
        raise TargetError('Target bulan tidak dikenal.')
    year, month = int(match[1]), int(match[2])
    if not (MIN_YEAR <= year <= MAX_YEAR and 1 <= month <= 12):
        raise TargetError(f'Bulan harus berada di antara tahun {MIN_YEAR} dan {MAX_YEAR} H.')
    return year * 12 + month - 1


@lru_cache(maxsize=256)
def new_moon(index):
    """Waktu ijtima yang mengawali bulan hijriah tersebut."""
    guess = ANCHOR_TT + (index - ANCHOR_INDEX) * SYNODIC
    times, phases = almanac.find_discrete(
        ts.tt_jd(guess - 2), ts.tt_jd(guess + 2), almanac.moon_phases(eph))
    for t, phase in zip(times, phases):
        if phase == 0:
            return t
    raise TargetError("Ijtima' tidak ditemukan untuk bulan ini.")


def observation_date(index):
    """Tanggal rukyat memakai kalender WIB; ijtima dini hari WIB masih 'kemarin' dalam UTC."""
    return new_moon(index).utc_datetime().astimezone(WIB).date()


class Sky:
    """Posisi tampak Matahari dan Bulan untuk satu petang, diinterpolasi per 5 menit.

    Efemeris cukup dihitung sekali; konversi ke tiap lokasi memakai aljabar numpy.
    Waktu dinyatakan dalam jam sejak 00:00 UTC tanggal rukyat.
    """

    def __init__(self, date):
        self.date = date
        self.hours = np.arange(5.0, 30.0, 1 / 12)
        t = ts.utc(date.year, date.month, date.day, self.hours)
        self.tt = t.tt
        self.gast = np.unwrap(t.gast, period=24.0) * 15.0
        self.bodies = {}
        vectors = {}
        for name, body in (('sun', sun), ('moon', moon)):
            apparent = earth.at(t).observe(body).apparent()
            ra, dec, dist = apparent.radec('date')
            self.bodies[name] = (np.unwrap(ra.radians), dec.radians, dist.km)
            vectors[name] = apparent
        self.elong = vectors['moon'].separation_from(vectors['sun']).degrees

    def interp(self, h, values):
        return np.interp(h, self.hours, values)

    def altaz(self, name, h, lat, lon):
        ra, dec, dist = (self.interp(h, v) for v in self.bodies[name])
        lst = np.radians(self.interp(h, self.gast) + lon)
        phi = np.radians(lat)
        a, f = 6378.137, 1 / 298.257223563
        e2 = f * (2 - f)
        n = a / np.sqrt(1 - e2 * np.sin(phi) ** 2)
        # Kerangka: x ke meridian lokal, y ke timur, z ke kutub.
        ha = lst - ra
        x = dist * np.cos(dec) * np.cos(ha) - n * np.cos(phi)
        y = -dist * np.cos(dec) * np.sin(ha)
        z = dist * np.sin(dec) - n * (1 - e2) * np.sin(phi)
        up = x * np.cos(phi) + z * np.sin(phi)
        north = -x * np.sin(phi) + z * np.cos(phi)
        alt = np.degrees(np.arctan2(up, np.hypot(north, y)))
        az = np.degrees(np.arctan2(y, north)) % 360
        return alt, az

    def setting(self, name, start, end, lat, lon):
        """Bagi dua sampai benda melewati ufuk; start harus di atas ufuk, end di bawahnya."""
        lo, hi = np.array(start, dtype=float), np.array(end, dtype=float)
        for _ in range(32):
            mid = (lo + hi) / 2
            above = self.altaz(name, mid, lat, lon)[0] > HORIZON
            lo, hi = np.where(above, mid, lo), np.where(above, hi, mid)
        return (lo + hi) / 2

    def evening(self, lat, lon):
        lat, lon = np.broadcast_arrays(np.asarray(lat, float), np.asarray(lon, float))
        noon = 12.0 - lon / 15.0
        sunset = self.setting('sun', noon, noon + 11, lat, lon)
        alt, az = self.altaz('moon', sunset, lat, lon)
        moonset = self.setting('moon', sunset, sunset + 11, lat, lon)
        return {
            'sunset': sunset,
            'alt': alt,
            'az': az,
            'sun_az': self.altaz('sun', sunset, lat, lon)[1],
            'elong': self.interp(sunset, self.elong),
            'lag': np.where(alt > HORIZON, (moonset - sunset) * 60, 0.0),
        }


@lru_cache(maxsize=32)
def sky_for(date):
    return Sky(date)


def passes(alt, elong):
    return (alt >= MIN_ALT) & (elong >= MIN_ELONG)


def _points(index, names, lats, lons, offsets):
    date = observation_date(index)
    sky = sky_for(date)
    ev = sky.evening(lats, lons)
    ages = (sky.interp(ev['sunset'], sky.tt) - new_moon(index).tt) * 24
    ok = passes(ev['alt'], ev['elong'])
    midnight = datetime(date.year, date.month, date.day, tzinfo=timezone.utc)
    rows = []
    for i, name in enumerate(names):
        maghrib = midnight + timedelta(hours=float(ev['sunset'][i]))
        elong = float(ev['elong'][i])
        rows.append({
            'nama': name,
            'lat': float(lats[i]),
            'lon': float(lons[i]),
            'utc_offset': offsets[i],
            'maghrib': maghrib.isoformat(timespec='seconds'),
            'tinggi': round(float(ev['alt'][i]), 2),
            'elongasi': round(elong, 2),
            'azimut_bulan': round(float(ev['az'][i]), 2),
            'azimut_matahari': round(float(ev['sun_az'][i]), 2),
            'umur': round(float(ages[i]), 1),
            'iluminasi': round(float((1 - np.cos(np.radians(elong))) * 50), 2),
            'mukuts': round(float(ev['lag'][i])),
            'lolos': bool(ok[i]),
        })
    return rows


@lru_cache(maxsize=256)
def city_rows(index):
    names, lats, lons, offsets = zip(*KOTA)
    return _points(index, names, np.array(lats), np.array(lons), offsets)


def month_start(index):
    """Tanggal 1 menurut hisab MABIMS: lusa bila hilal belum memenuhi kriteria."""
    seen = any(row['lolos'] for row in city_rows(index))
    return observation_date(index) + timedelta(days=1 if seen else 2)


def _index_near(date):
    tt = ts.utc(date.year, date.month, date.day).tt
    return ANCHOR_INDEX + round((tt - ANCHOR_TT) / SYNODIC)


def hijri_date(date):
    for index in range(_index_near(date) + 1, _index_near(date) - 3, -1):
        start = month_start(index)
        if start <= date:
            return {'hari': (date - start).days + 1, 'bulan': BULAN_HIJRIAH[index % 12],
                    'tahun': index // 12}
    raise TargetError('Tanggal hijriah tidak dapat dihitung.')


def next_index(date):
    index = _index_near(date) - 1
    while observation_date(index) < date:
        index += 1
    return index


def resolve(target):
    return next_index(today_wib()) if target == 'auto' else parse_month(target)


def list_months():
    today = today_wib()
    upcoming = next_index(today)

    def item(index):
        return {'id': month_id(index), 'nama': month_name(index),
                'tanggal': observation_date(index).isoformat()}

    return {
        'hari_ini': {'masehi': today.isoformat(), 'hijriah': hijri_date(today)},
        'terdekat': month_id(upcoming),
        'mendatang': [item(i) for i in range(upcoming, upcoming + 13)],
        'lampau': [item(i) for i in range(upcoming - 1, upcoming - 13, -1)],
    }


def evening_track(index, row):
    """Posisi Matahari dan Bulan menit demi menit, untuk animasi."""
    sky = sky_for(observation_date(index))
    sunset = float(sky.evening(row['lat'], row['lon'])['sunset'])
    hours = sunset + np.array(LINTASAN_MENIT) / 60

    def path(name):
        alt, az = sky.altaz(name, hours, row['lat'], row['lon'])
        return np.round(np.column_stack([alt, az]), 3).tolist()

    return {
        'menit': list(LINTASAN_MENIT),
        'matahari': path('sun'),
        'bulan': path('moon'),
        'elongasi': np.round(sky.interp(hours, sky.elong), 3).tolist(),
    }


@lru_cache(maxsize=48)
def analyse(index):
    date = observation_date(index)
    rows = sorted(city_rows(index), key=lambda r: (r['lolos'], r['tinggi']), reverse=True)

    lats = np.arange(LAT_RANGE[0], LAT_RANGE[1] + GRID_STEP / 2, GRID_STEP)
    lons = np.arange(LON_RANGE[0], LON_RANGE[1] + GRID_STEP / 2, GRID_STEP)
    ev = sky_for(date).evening(lats[:, None], lons[None, :])

    return {
        'id': month_id(index),
        'bulan': month_name(index),
        'ijtima': new_moon(index).utc_datetime().isoformat(timespec='seconds'),
        'tanggal_rukyat': date.isoformat(),
        'awal_bulan': month_start(index).isoformat(),
        'kriteria': {'tinggi': MIN_ALT, 'elongasi': MIN_ELONG},
        'lolos': rows[0]['lolos'],
        'jumlah_lolos': sum(r['lolos'] for r in rows),
        'terbaik': rows[0],
        'lintasan': evening_track(index, rows[0]),
        'sidang_isbat': index % 12 + 1 in BULAN_ISBAT,
        'penetapan': PENETAPAN.get(month_id(index)),
        'kota': rows,
        'grid': {
            'lat0': float(lats[0]), 'lon0': float(lons[0]), 'step': GRID_STEP,
            'baris': len(lats), 'kolom': len(lons),
            'tinggi': np.round(ev['alt'], 3).ravel().tolist(),
            'elongasi': np.round(ev['elong'], 4).ravel().tolist(),
        },
    }


def analyse_location(lat, lon, target='auto'):
    if not (LAT_RANGE[0] <= lat <= LAT_RANGE[1] and LON_RANGE[0] <= lon <= LON_RANGE[1]):
        raise TargetError('Lokasi berada di luar wilayah Indonesia.')
    nearest = min(KOTA, key=lambda k: (k[1] - lat) ** 2 + (k[2] - lon) ** 2)
    return _points(resolve(target), [None], np.array([lat]), np.array([lon]), [nearest[3]])[0]
