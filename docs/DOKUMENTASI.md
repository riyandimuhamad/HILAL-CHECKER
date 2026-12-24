# Dokumentasi Hilal Checker

Dokumen ini menjelaskan aplikasi dari latar belakang, perhitungan, tampilan, sampai cara memasangnya di server. Ringkasan singkatnya ada di [README](../README.md), dan aplikasinya bisa dibuka di [hilal-checker.riyandimhmdr.my.id](https://hilal-checker.riyandimhmdr.my.id).

Isi:

1. [Latar belakang](#1-latar-belakang)
2. [Data dan metode](#2-data-dan-metode)
3. [Langkah perhitungan](#3-langkah-perhitungan)
4. [Status hasil dan penetapan pemerintah](#4-status-hasil-dan-penetapan-pemerintah)
5. [Tampilan dan fitur](#5-tampilan-dan-fitur)
6. [Struktur project](#6-struktur-project)
7. [Menjalankan di komputer sendiri](#7-menjalankan-di-komputer-sendiri)
8. [API](#8-api)
9. [Pengujian](#9-pengujian)
10. [Deploy](#10-deploy)
11. [Perawatan](#11-perawatan)
12. [Riwayat perkembangan](#12-riwayat-perkembangan)
13. [Batasan](#13-batasan)
14. [Sumber data dan pustaka](#14-sumber-data-dan-pustaka)

## 1. Latar belakang

Awal bulan hijriah ditentukan oleh terlihat atau tidaknya hilal, yaitu sabit Bulan pertama setelah ijtima'. Hilal Checker menghitung posisi hilal di Indonesia, membandingkannya dengan kriteria MABIMS, lalu menampilkan perkiraan tanggal 1 bulan hijriah beserta langkah hitungnya.

Tujuannya:

- memperlihatkan dari mana sebuah tanggal berasal, bukan hanya hasil akhirnya;
- menyediakan perhitungan untuk 42 kota dan titik mana pun di Indonesia;
- membedakan dengan jelas perkiraan hisab dan keputusan resmi pemerintah.

## 2. Data dan metode

| Bagian | Yang dipakai |
| --- | --- |
| Posisi Matahari, Bulan, Bumi | Efemeris NASA JPL DE421 (`de421.bsp`) |
| Pustaka astronomi | Skyfield |
| Kriteria | MABIMS, kesepakatan Menteri Agama Brunei Darussalam, Indonesia, Malaysia, dan Singapura: tinggi hilal minimal 3° dan elongasi minimal 6,4° |
| Lokasi | 42 kota dan titik pengamatan, ditambah grid 0,5° untuk garis di peta |

Ketentuan yang dipakai:

- **Tinggi hilal** bersifat toposentris, yaitu dilihat dari permukaan Bumi, tanpa koreksi refraksi, dengan ketinggian tempat 0 meter.
- **Elongasi** bersifat geosentris, yaitu dilihat dari pusat Bumi.
- **Hari rukyat** adalah tanggal terjadinya ijtima' menurut WIB.
- **Kriteria MABIMS** disepakati bersama oleh empat negara, tetapi tiap negara menetapkan awal bulannya sendiri. Aplikasi ini hanya menghitung lokasi di Indonesia.
- **Kedua syarat** harus terpenuhi di lokasi yang sama. Satu lokasi sudah cukup.

### Rentang waktu

| Bagian | Rentang |
| --- | --- |
| Data DE421 di `de421.bsp` | 28 Juli 1899 sampai 8 Oktober 2053 |
| Bulan yang bisa dipilih | Muharram 1420 sampai Zulhijjah 1470 H (April 1999 sampai September 2048) |

Rentang aplikasi diatur oleh `MIN_YEAR` dan `MAX_YEAR` di `engine.py`, dan pilihan tahun di halaman mengikutinya.

Kriteria 3° dan 6,4° [baru dipakai di Indonesia mulai 2022](https://www.cnnindonesia.com/nasional/20220223192803-20-763150/kriteria-baru-kemenag-untuk-awal-bulan-hijriah-tinggi-hilal-3-derajat). Untuk bulan sebelum itu, aplikasi tetap memakai kriteria baru dan menampilkan catatan bahwa tanggal resmi saat itu bisa berbeda.

### Asal data 42 lokasi

Daftarnya ada di `KOTA` dalam `engine.py` dan disusun untuk aplikasi ini. Ini bukan daftar resmi titik rukyat Kementerian Agama.

- **Pilihan lokasi:** 36 ibu kota provinsi, ditambah Ternate, Sabang, Tuapejat (Mentawai), Pelabuhan Ratu, Bosscha (Lembang), dan Garut. Jawa Barat diwakili Bosscha, Pelabuhan Ratu, dan Garut, sedangkan Maluku Utara diwakili Ternate.
- **Lokasi terbaik:** adegan dan rincian hasil memakai satu lokasi yang dipilih otomatis untuk tiap bulan. Lokasi yang memenuhi kriteria didahulukan, lalu diambil yang hilalnya paling tinggi saat Matahari terbenam. Cuaca tidak ikut dihitung. Tempatnya bisa berganti tiap bulan. Contohnya, dari Sya'ban 1447 sampai Sya'ban 1449 H lokasinya Sabang (11 bulan), Pelabuhan Ratu (8), dan Tuapejat (6).
- **Pemeriksaan koordinat:** dicocokkan dengan [GeoNames](https://www.geonames.org) lewat API geocoding Open-Meteo pada Desember 2026. Selisihnya paling jauh sekitar 7,5 km. Bosscha tidak tercatat di sana, jadi dibandingkan dengan Lembang (1,4 km).
- **Pengaruh selisih:** pada uji di Padang dan Palembang untuk Sya'ban 1448 H, menggeser titik sejauh 7,5 km mengubah tinggi dan elongasi paling banyak 0,01°.

## 3. Langkah perhitungan

Aplikasi menampilkan lima langkah berikut dengan angka asli dari bulan yang dipilih. Contoh di bawah memakai Sya'ban 1448 H.

| Langkah | Yang dihitung | Contoh |
| --- | --- | --- |
| 1. Ijtima' | Saat Bulan dan Matahari berada di bujur langit yang sama | 8 Januari 2027, 03.24 WIB |
| 2. Matahari terbenam | Waktu Maghrib di tiap kota pada hari rukyat | 18.35 WIB di Tuapejat, Mentawai |
| 3. Tinggi hilal | Sudut Bulan dari ufuk saat Matahari terbenam | 5,40° (syarat 3°) |
| 4. Elongasi | Jarak sudut Bulan dan Matahari | 7,20° (syarat 6,4°) |
| 5. Kriteria | Langkah 2 sampai 4 diulang untuk semua kota | 36 dari 42 kota memenuhi |

Kesimpulannya:

- Ada kota yang memenuhi kedua syarat: tanggal 1 jatuh pada hari sesudah hari rukyat.
- Tidak ada yang memenuhi: bulan berjalan digenapkan 30 hari (istikmal), sehingga tanggal 1 jatuh dua hari sesudah hari rukyat.

Untuk contoh ini, 1 Sya'ban 1448 H jatuh pada Sabtu, 9 Januari 2027.

## 4. Status hasil dan penetapan pemerintah

Semua tanggal di aplikasi ini adalah perkiraan hisab. Tanggal resmi Ramadhan, Syawal, dan Zulhijjah diputuskan dalam sidang isbat Kementerian Agama setelah laporan rukyat diterima.

Untuk ketiga bulan itu, halaman hasil menampilkan baris "Penetapan pemerintah". Isinya tanggal resmi bila sudah dicatat, "Menunggu sidang isbat" untuk bulan yang akan datang, atau "Belum dicatat di aplikasi ini" untuk bulan yang sudah lewat. Tanggal yang sudah dicatat:

| Bulan | Hasil aplikasi | Sidang isbat | Sumber |
| --- | --- | --- | --- |
| Ramadhan 1447 H | 19 Februari 2026 | 19 Februari 2026 | [CNA Indonesia](https://www.cna.id/indonesia/hasil-sidang-isbat-ramadhan-2026-44431) |
| Syawal 1447 H | 21 Maret 2026 | 21 Maret 2026 | [Kementerian Sekretariat Negara](https://setneg.go.id/baca/index/pemerintah_tetapkan_1_syawal_1447_h_jatuh_pada_21_maret_2026) |
| Zulhijjah 1447 H | 18 Mei 2026 | 18 Mei 2026 | [Antara](https://www.antaranews.com/berita/5570663/pemerintah-tetapkan-idul-adha-1447-hijriah-jatuh-pada-rabu-27-mei-2026) |

## 5. Tampilan dan fitur

### Alur halaman

1. **Pembuka** menjelaskan data, metode, kriteria, dan status hasil.
2. **Lima langkah** perhitungan. Tombol "Langsung ke hasil" tersedia bagi yang ingin melewatinya.
3. **Hasil** berisi tanggal, rincian lokasi terbaik, peta, dan tabel kota.

![Halaman pembuka](img/pembuka.jpg)

### Tiga pilihan adegan

**2D** menampilkan ufuk barat. Azimut dan tinggi memakai skala derajat yang sama.

![Langkah elongasi dalam 2D](img/langkah-2d.jpg)

**3D** menampilkan langit barat dari belakang pengamat. Tinggi hilal dan elongasi digambar sebagai bidang sudut dari pengamat ke Bulan dan Matahari. Posisi keduanya sesuai hitungan dan skalanya sama dengan 2D, sedangkan ukuran bendanya diperbesar supaya terlihat.

![Langkah elongasi dalam 3D](img/langkah-3d.jpg)

**Angkasa** menampilkan Bumi, Bulan, dan Matahari dari luar angkasa. Putaran Bumi mengikuti waktu yang dipilih, sehingga lokasi pengamat tepat berada di garis senja saat Matahari terbenam. Perbandingan ukuran Bumi dan Bulan sesuai aslinya, sedangkan jarak dan ukuran Matahari dipadatkan. Awan dan bintang hanya ilustrasi.

![Langkah elongasi dari luar angkasa](img/langkah-angkasa.jpg)

Kendali adegan:

- Penggeser waktu memindahkan waktu dari 10 menit sebelum sampai 45 menit sesudah Matahari terbenam. Pada langkah 1, rentangnya 3 hari sebelum dan sesudah ijtima'.
- Tombol "Putar" menjalankan waktu secara otomatis satu kali.
- Di 3D dan Angkasa, geser gambar atau pakai tombol panah untuk memutar, dan tombol + dan − untuk zoom. Tombol "Reset sudut" mengembalikan pandangan ke posisi awal.
- Bila perangkat tidak mendukung WebGL, tampilan kembali ke 2D.

### Alamat halaman

| Alamat | Isi |
| --- | --- |
| `/` | Bulan terdekat |
| `/ramadhan-1448` | Hasil satu bulan. Berlaku untuk semua bulan dari 1420 sampai 1470 H |
| `/tentang` | Penjelasan perhitungan |
| `/riwayat` | Riwayat di browser ini, tidak ikut diindeks mesin pencari |

Alamat di browser ikut berubah saat bulan diganti, jadi tautannya bisa langsung dibagikan. Tautan lama seperti `/#tentang` tetap berfungsi.

### Fitur lain

- Pilihan bulan dan tahun dari Muharram 1420 sampai Zulhijjah 1470 H. Halaman dibuka pada bulan terdekat, dan tombol "Bulan terdekat" membawa pengguna kembali ke sana.
- Peta garis tinggi hilal, pencarian tempat, dan perhitungan di titik yang diklik.
- Tabel 42 kota.
- Laporan PDF satu halaman dan salinan teks untuk WhatsApp. PDF memuat dua gambar dari angka yang sama dengan tabelnya: posisi hilal di lokasi terbaik saat Matahari terbenam, dan 42 lokasi terhadap syarat tinggi 3° dan elongasi 6,4°.
- Riwayat di browser pengguna, tidak dikirim ke server.
- Tema terang dan gelap, tampilan ponsel, serta dukungan keyboard dan pengaturan "kurangi gerakan".

<img src="img/laporan.jpg" alt="Contoh laporan PDF" width="420">

<img src="img/ponsel.jpg" alt="Tampilan Angkasa di ponsel" width="280">

## 6. Struktur project

```text
app.py                      Rute Flask dan pengaturan cache
engine.py                   Semua perhitungan astronomi
halaman.py                  Alamat, judul, dan keterangan tiap halaman
de421.bsp                   Efemeris NASA JPL
templates/index.html        Satu halaman untuk semua tampilan
templates/404.html          Halaman untuk alamat yang salah
public/static/css/style.css
public/static/img/pratinjau.jpg Gambar pratinjau tautan
public/static/js/app.js     Alur halaman, adegan 2D, peta, tabel, riwayat, laporan
public/static/js/scene3d.js Adegan 3D dan kendali kameranya
public/static/js/angkasa.js Adegan luar angkasa
tests/test_engine.py        Tes perhitungan dan halaman
vercel.json                 Konfigurasi Vercel
```

Alur datanya: browser meminta `/api/predict`, `engine.py` menghitung semua kota sekaligus dengan NumPy, lalu `app.js` menggambar hasil yang sama untuk ketiga adegan, peta, dan tabel.

`scene3d.js`, `angkasa.js`, dan pustaka Three.js baru diunduh ketika pengguna memilih 3D atau Angkasa. Gambar permukaan Bumi dan Bulan, sekitar 2 MB, hanya diunduh untuk Angkasa.

## 7. Menjalankan di komputer sendiri

Butuh Python 3.10 sampai 3.13.

```bash
git clone https://github.com/riyandimuhamad/HILAL-CHECKER.git
cd HILAL-CHECKER
python -m venv venv
venv\Scripts\activate        # Linux/macOS: source venv/bin/activate
pip install -r requirements.txt
python app.py
```

Buka http://localhost:5000. Untuk port lain, isi variabel lingkungan `PORT`. Setelah mengubah `index.html` atau berkas Python, jalankan ulang `python app.py`.

## 8. API

Semua jawaban berbentuk JSON: `{"status": "success", "data": ...}`. Permintaan yang salah dijawab dengan kode 400 dan `{"status": "error", "error": "..."}`.

### `GET /api/months`

Tanggal hari ini, id bulan terdekat (`terdekat`), nama bulan (`bulan`), dan batas tahun (`tahun`).

### `GET /api/predict?target=1448-08`

Hasil nasional untuk satu bulan. `target` berisi `tahun-bulan` hijriah, atau `auto` untuk bulan terdekat.

| Kolom | Isi |
| --- | --- |
| `ijtima` | Waktu ijtima' (UTC) |
| `tanggal_rukyat`, `awal_bulan` | Tanggal masehi |
| `lolos`, `jumlah_lolos` | Kesimpulan dan jumlah kota yang memenuhi |
| `terbaik` | Rincian lokasi dengan posisi hilal terbaik |
| `kota` | Hasil 42 kota |
| `grid` | Tinggi dan elongasi per 0,5° untuk peta |
| `lintasan` | Posisi Matahari dan Bulan per menit untuk animasi |
| `sidang_isbat` | `true` untuk Ramadhan, Syawal, dan Zulhijjah |
| `sebelum_kriteria` | `true` bila hari rukyatnya sebelum 2022 |
| `penetapan` | Tanggal resmi, atau `null` bila belum dicatat |

### `GET /api/location?lat=-6.82&lon=107.62&target=1448-08`

Hasil untuk satu titik: tinggi, elongasi, waktu Maghrib, umur Bulan, mukuts, dan status kriteria.

## 9. Pengujian

```bash
python -m unittest discover tests
```

Lima belas tes memeriksa, antara lain:

- hasil mesin hitung sama dengan perhitungan langsung lewat Skyfield;
- tanggal awal bulan sama dengan ketetapan pemerintah tahun 1445 sampai 1447 H;
- data animasi cocok dengan angka di halaman hasil;
- semua bulan punya alamat, dan setiap alamat di `sitemap.xml` bisa dibuka;
- kedua ujung rentang bulan bisa dihitung, dan bulan di luarnya ditolak;
- masukan API yang salah ditolak.

## 10. Deploy

### Vercel

1. Push repositori ke GitHub.
2. Buka [vercel.com/new](https://vercel.com/new), masuk dengan GitHub, lalu impor repositorinya.
3. Biarkan pengaturan bawaan (framework: Flask) dan pilih **Deploy**.

Setelah itu, setiap perubahan di branch `main` dipasang otomatis. Aplikasi berjalan di region Singapura (`sin1`) dengan Python 3.12. Hasil perhitungan disimpan di CDN: 24 jam untuk bulan tertentu, 10 menit untuk daftar bulan dan `target=auto`.

### Domain sendiri

1. Di Vercel, buka **Settings**, **Domains**, lalu tambahkan subdomain, misalnya `hilal-checker.domainanda.id`.
2. Di pengelola DNS domain, buat data CNAME dengan nama `hilal-checker` dan nilai yang ditampilkan Vercel.
3. Tunggu sampai Vercel menyatakan domainnya valid. Sertifikat HTTPS dibuat otomatis.

### Mesin pencari

- `SITUS` di `halaman.py` adalah alamat utama. Semua halaman menunjuk ke alamat itu lewat tag `canonical`, termasuk saat dibuka dari `vercel.app`. Kalau domainnya berganti, ubah `SITUS` di `halaman.py` dan `SITE` di `app.js`.
- `robots.txt` dan `sitemap.xml` dibuat otomatis. Isi sitemap: halaman utama, Tentang, enam bulan Ramadhan, Syawal, dan Zulhijjah terdekat, serta bulan yang penetapannya sudah dicatat.
- Judul dan keterangan tiap halaman dibuat di server, sehingga terbaca tanpa menjalankan JavaScript.
- Setelah dipasang, daftarkan domainnya di [Google Search Console](https://search.google.com/search-console) lalu kirim `sitemap.xml`.

### Cloudflare dan penyimpanan browser

- Subdomain `hilal-checker` dilewatkan Cloudflare (**Proxied**), jadi file CSS dan JavaScript bisa disimpan browser sampai 4 jam.
- Karena itu setiap file di `public/static` dipanggil dengan penanda versi, misalnya `app.js?v=…`. Di komputer sendiri penandanya mengikuti isi file, di Vercel mengikuti kode commit. Jadi setiap pembaruan langsung terlihat. Modul 3D mendapat penanda lewat `importmap` di `templates/index.html`.

### Server lain

Aplikasi ini juga bisa dijalankan di server WSGI biasa, misalnya `gunicorn app:app`.

## 11. Perawatan

**Mencatat hasil sidang isbat.** Tambahkan satu baris ke `PENETAPAN` di `engine.py`, lalu jalankan tes:

```python
PENETAPAN = {
    '1447-12': '2026-05-18',
    # 'tahun-bulan hijriah': 'tanggal 1 menurut sidang isbat'
}
```

Tes `test_official_dates_match` akan gagal bila hasil hisab berbeda dari penetapan. Halaman hasil tetap menampilkan keduanya, jadi periksa dulu datanya sebelum menyesuaikan tes.

**Menambah kota.** Tambahkan nama, lintang, bujur, dan selisih UTC ke `KOTA` di `engine.py`.

**Mengubah kriteria.** Batas tinggi dan elongasi didefinisikan di `engine.py`. Angka 3° dan 6,4° di teks `index.html` dan `app.js` perlu ikut diubah.

## 12. Riwayat perkembangan

| Waktu | Perubahan |
| --- | --- |
| Februari 2026 | Versi pertama: hisab dengan DE421, peta, pencarian lokasi, dan laporan PDF |
| Maret 2026 | Riwayat, salinan WhatsApp, mode gelap, dan hosting di PythonAnywhere |
| Juli 2026 | Tampilan diubah menjadi dashboard analisis |
| Desember 2026 | Perbaikan hisab, tampilan baru, tes otomatis, dan Vercel |
| Desember 2026 | Pembuka, lima langkah perhitungan, adegan 3D dan Angkasa, serta dokumentasi ini |
| Desember 2026 | Pilihan bulan dari 1420 sampai 1470 H, catatan untuk bulan sebelum 2022, tombol "Reset sudut", perbaikan label serta ukuran Bulan di 3D, dan gambar di laporan PDF |
| Desember 2026 | Alamat untuk tiap bulan dan Tentang, `sitemap.xml`, `robots.txt`, dan gambar pratinjau tautan |

Kesalahan versi lama yang sudah diperbaiki:

- Tanggal ijtima' dibaca dalam UTC, bukan WIB, sehingga hari rukyat bisa meleset satu hari.
- Cuaca acak ikut menentukan lolos atau tidaknya sebuah lokasi. Sekarang tutupan awan hanya informasi.
- Elongasi dihitung toposentris, padahal kriterianya geosentris.
- Kesimpulan bisa berasal dari titik di tengah laut. Sekarang memakai 42 kota.
- Laporan mencantumkan tanggal hari ini, bukan tanggal rukyat.
- Peta tidak muncul karena penyedianya mulai mewajibkan kunci API. Sekarang memakai OpenStreetMap.

## 13. Batasan

- Adegan 2D dan 3D menggambar posisi yang terlihat dari permukaan Bumi, sedangkan angka elongasi dihitung dari pusat Bumi. Karena itu jarak di gambar bisa berbeda sekitar 1° dari angkanya.
- Hasilnya tidak menggantikan sidang isbat atau laporan rukyat di lapangan.
- Ketinggian tempat, refraksi, dan halangan di ufuk tidak diperhitungkan.
- Pada langkah 1, orbit Bulan di gambar disederhanakan menjadi lingkaran. Waktu ijtima' tetap berasal dari DE421.
- Peta, pencarian tempat, tutupan awan, dan adegan 3D membutuhkan koneksi internet. Saat koneksi putus muncul "Anda sedang offline.", dan setelah tersambung muncul "Kembali online." Data yang tadinya gagal dimuat akan dicoba lagi sendiri.
- Prakiraan awan hanya tersedia untuk beberapa hari ke depan.

## 14. Sumber data dan pustaka

| Kebutuhan | Sumber |
| --- | --- |
| Efemeris | NASA JPL DE421: [laporan ilmiah](https://ipnpr.jpl.nasa.gov/progress_report/42-178/178C.pdf), [berkas data](https://ssd.jpl.nasa.gov/ftp/eph/planets/bsp/) |
| Perhitungan | [Skyfield](https://rhodesmill.org/skyfield/), NumPy |
| Server | Flask, Gunicorn |
| Peta | Leaflet, OpenStreetMap |
| Pencarian tempat | Nominatim |
| Tutupan awan | Open-Meteo |
| Pembanding koordinat | GeoNames |
| Adegan 3D | [Three.js](https://threejs.org) |
| Gambar Bumi dan Bulan | [Contoh Three.js](https://github.com/mrdoob/three.js/tree/r170/examples/textures/planets) |
| Laporan PDF | jsPDF |

Dibuat oleh Riyandi Muhamad Rizki, Sistem Informasi.
