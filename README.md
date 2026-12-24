# Hilal Checker

Aplikasi web untuk menghitung visibilitas hilal di Indonesia menurut kriteria MABIMS, kesepakatan Brunei Darussalam, Indonesia, Malaysia, dan Singapura (tinggi minimal 3°, elongasi minimal 6,4°), memakai efemeris [NASA JPL DE421](https://ipnpr.jpl.nasa.gov/progress_report/42-178/178C.pdf).

Demo: [hilal-checker.riyandimhmdr.my.id](https://hilal-checker.riyandimhmdr.my.id)

Dokumentasi lengkap: [docs/DOKUMENTASI.md](docs/DOKUMENTASI.md)

![Halaman hasil](docs/img/hasil.jpg)

## Fitur
- Lima langkah perhitungan dengan angka asli bulan yang dipilih, dari ijtima' sampai kriteria MABIMS.
- Tiga pilihan adegan interaktif: 2D, 3D, dan Angkasa, dengan penggeser waktu.
- Keterangan penetapan pemerintah untuk Ramadhan, Syawal, dan Zulhijjah.
- Perkiraan awal bulan untuk semua bulan hijriah dari 1420 sampai 1470 H (1999 sampai 2048).
- Peta sebaran, tabel 42 lokasi, dan perhitungan untuk titik mana pun di Indonesia.
- Alamat tersendiri untuk tiap bulan, misalnya [/ramadhan-1448](https://hilal-checker.riyandimhmdr.my.id/ramadhan-1448).
- Laporan PDF bergambar, salinan teks untuk WhatsApp, dan riwayat yang tersimpan di browser.
- Tema terang dan gelap, tampilan menyesuaikan layar ponsel.

## Menjalankan secara lokal
Butuh Python 3.10 sampai 3.13.

```bash
git clone https://github.com/riyandimuhamad/HILAL-CHECKER.git
cd HILAL-CHECKER
python -m venv venv
venv\Scripts\activate        # Linux/macOS: source venv/bin/activate
pip install -r requirements.txt
python app.py
```

Buka http://localhost:5000. Port dapat diubah lewat variabel lingkungan `PORT`.

## Deploy ke Vercel
1. Push repositori ini ke GitHub.
2. Buka [vercel.com/new](https://vercel.com/new), masuk dengan GitHub, lalu impor repositori ini.
3. Biarkan semua pengaturan bawaan (framework: Flask) dan pilih **Deploy**.

Konfigurasinya ada di `vercel.json`, versi Python di `.python-version`. Berkas di `public/` dilayani CDN Vercel.

## Pengujian
```bash
python -m unittest discover tests
```

Tes membandingkan mesin hitung dengan Skyfield secara langsung dan dengan tanggal awal bulan ketetapan pemerintah tahun 1445 sampai 1447 H.

## Metode
- Rukyat dihitung pada petang tanggal terjadinya ijtima' menurut WIB.
- Tinggi hilal toposentris tanpa refraksi, elongasi geosentris, ketinggian tempat 0 meter.
- Bila tidak ada lokasi yang memenuhi kedua syarat, bulan berjalan digenapkan 30 hari.

Hasil aplikasi ini adalah hisab, bukan keputusan resmi. Penetapan resmi mengikuti sidang isbat Kementerian Agama.

## API
| Endpoint | Parameter | Isi |
| --- | --- | --- |
| `/api/months` | | Tanggal hari ini, bulan terdekat, nama bulan, dan batas tahun |
| `/api/predict` | `target` (`auto` atau `1448-09`) | Hasil nasional, tabel kota, grid peta, lintasan animasi |
| `/api/location` | `lat`, `lon`, `target` | Hasil untuk satu titik |

## Teknologi
Flask, Skyfield, NumPy, Three.js, Leaflet, OpenStreetMap, jsPDF. Tutupan awan dari Open-Meteo.
