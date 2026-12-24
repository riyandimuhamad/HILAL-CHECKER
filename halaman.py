"""Alamat, judul, dan keterangan tiap halaman, untuk mesin pencari dan pratinjau tautan."""
import re
from datetime import date

import engine

SITUS = 'https://hilal-checker.riyandimhmdr.my.id'
JUDUL = 'Hilal Checker: Cek Hilal dan Awal Bulan Hijriah'
HARI = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu']
BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus',
         'September', 'Oktober', 'November', 'Desember']


def slug(name):
    return re.sub(r'[^a-z]+', '-', name.lower().replace("'", ''))


NOMOR = {slug(name): number for number, name in enumerate(engine.BULAN_HIJRIAH, 1)}


def path(index):
    return f'/{slug(engine.BULAN_HIJRIAH[index % 12])}-{index // 12}'


def find(text):
    """Nomor urut bulan dari alamat seperti 'ramadhan-1448', atau None."""
    match = re.fullmatch(r'([a-z-]+)-(\d{4})', text)
    if not match or match[1] not in NOMOR:
        return None
    try:
        return engine.parse_month(f'{match[2]}-{NOMOR[match[1]]:02d}')
    except engine.TargetError:
        return None


def date_text(date, weekday=True):
    text = f'{date.day} {BULAN[date.month - 1]} {date.year}'
    return f'{HARI[date.weekday()]}, {text}' if weekday else text


def upcoming(count=6):
    """Ramadhan, Syawal, dan Zulhijjah terdekat beserta perkiraan tanggalnya."""
    index = engine.next_index(engine.today_wib())
    items = []
    while len(items) < count and index // 12 <= engine.MAX_YEAR:
        if index % 12 + 1 in engine.BULAN_ISBAT:
            items.append({'nama': engine.month_name(index), 'alamat': path(index),
                          'tanggal': date_text(engine.month_start(index), weekday=False)})
        index += 1
    return items


def sitemap_paths():
    recorded = [path(engine.parse_month(target)) for target in engine.PENETAPAN]
    return ['/', '/tentang', *(item['alamat'] for item in upcoming()), *recorded]


def home():
    return {
        'tampilan': 'analisis', 'alamat': '/', 'judul': JUDUL,
        'keterangan': 'Cek hilal dan perkiraan awal bulan Hijriah di Indonesia, termasuk Ramadhan, Syawal, dan '
                      'Zulhijjah. Dihitung di 42 lokasi dengan kriteria MABIMS dan data NASA JPL.',
    }


def about():
    return {
        'tampilan': 'tentang', 'alamat': '/tentang', 'judul': 'Tentang Perhitungan Hilal | Hilal Checker',
        'keterangan': 'Cara Hilal Checker menghitung tinggi dan elongasi hilal: kriteria MABIMS, data NASA JPL '
                      'DE421, 42 lokasi di Indonesia, rentang waktu, dan batasannya.',
    }


def history():
    return {
        'tampilan': 'riwayat', 'alamat': '/riwayat', 'judul': 'Riwayat | Hilal Checker', 'sembunyi': True,
        'keterangan': 'Riwayat perhitungan yang tersimpan di browser ini.',
    }


def month(index):
    data = engine.analyse(index)
    name = data['bulan']
    start, evening = engine.month_start(index), engine.observation_date(index)
    result = (f"hilal memenuhi kriteria MABIMS di {data['jumlah_lolos']} dari {len(data['kota'])} kota"
              if data['lolos'] else 'hilal belum memenuhi kriteria MABIMS di kota mana pun')
    if data['penetapan']:
        official = date.fromisoformat(data['penetapan'])
        answer = f'{date_text(official, weekday=False)} Menurut Sidang Isbat'
        note = ('Pemerintah menetapkan tanggal yang sama dalam sidang isbat.' if official == start
                else f'Pemerintah menetapkan {date_text(official)} dalam sidang isbat.')
    else:
        answer = f'Perkiraan {date_text(start, weekday=False)}'
        note = 'Ini perkiraan hisab, bukan keputusan resmi.'
        if data['sebelum_kriteria']:
            note = ('Kriteria MABIMS 3° dan 6,4° baru dipakai di Indonesia sejak 2022, '
                    'jadi tanggal resmi saat itu bisa berbeda.')
    return {
        'tampilan': 'analisis', 'alamat': path(index), 'bulan': data['id'],
        'judul': f'Kapan 1 {name}? {answer} | Hilal Checker',
        'keterangan': f'Menurut hisab kriteria MABIMS, 1 {name} jatuh pada {date_text(start)}. '
                      f'Lihat tinggi hilal, elongasi, dan hasil di {len(data["kota"])} lokasi Indonesia.',
        'kepala': f'1 {name}', 'tanggal': date_text(start),
        'ringkasan': f'Pada petang {date_text(evening)}, {result}. {note}',
    }
