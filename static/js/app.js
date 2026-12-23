'use strict';

const $ = (id) => document.getElementById(id);
const WIB = 'Asia/Jakarta';
const HISTORY_KEY = 'hilalHistory';
const HISTORY_MAX = 20;
const ROWS_SHOWN = 10;
const JSPDF_URL = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';

let data = null;
let nearestId = null;
let map, overlay, cityLayer, marker;
let showAll = false;
let predictRequest = 0;
let spotRequest = 0;
let toastTimer;

/* ---------- Format ---------- */

const esc = (value) => String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (value, digits = 2) =>
    value.toLocaleString('id-ID', { minimumFractionDigits: digits, maximumFractionDigits: digits }).replace('-', '−');
const deg = (value) => `${num(value)}°`;

// Tanggal tanpa jam diformat sebagai UTC agar tidak bergeser di zona waktu mana pun.
const longDate = (iso, weekday = true) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('id-ID', {
    timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric', ...(weekday && { weekday: 'long' }),
});
const dateTimeWib = (iso) => {
    const d = new Date(iso);
    const date = d.toLocaleDateString('id-ID', { timeZone: WIB, day: 'numeric', month: 'long', year: 'numeric' });
    return `${date}, ${clock(d, 7)}`;
};
const ZONES = { 7: 'WIB', 8: 'WITA', 9: 'WIT' };
const clock = (value, offset) => {
    const local = new Date(new Date(value).getTime() + offset * 3600e3);
    return `${local.toISOString().slice(11, 16).replace(':', '.')} ${ZONES[offset]}`;
};
const age = (hours) => (hours < 0 ? "Belum ijtima'" : `${num(hours, 1)} jam`);
const lag = (row) => (row.mukuts > 0 ? `${row.mukuts} menit` : 'Terbenam lebih dulu');

/* ---------- Penyimpanan ---------- */

const store = {
    get(key) { try { return localStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { localStorage.setItem(key, value); } catch { /* penyimpanan diblokir */ } },
};
function readHistory() {
    try {
        const list = JSON.parse(store.get(HISTORY_KEY));
        return Array.isArray(list) ? list.filter((x) => x && x.id) : [];
    } catch { return []; }
}
const writeHistory = (list) => store.set(HISTORY_KEY, JSON.stringify(list));

/* ---------- Jaringan ---------- */

async function getJson(url) {
    let res;
    try {
        res = await fetch(url);
    } catch {
        throw new Error('Tidak dapat terhubung. Periksa koneksi internet Anda.');
    }
    const body = await res.json().catch(() => null);
    if (!res.ok || !body) throw new Error((body && body.error) || 'Layanan sedang bermasalah. Coba lagi sebentar.');
    return body;
}

function loadScript(src) {
    return new Promise((resolve, reject) => {
        const el = document.createElement('script');
        el.src = src;
        el.onload = resolve;
        el.onerror = () => { el.remove(); reject(new Error('Pembuat PDF gagal dimuat. Periksa koneksi internet Anda.')); };
        document.head.append(el);
    });
}

function toast(message, undo) {
    clearTimeout(toastTimer);
    $('toast').textContent = message;
    if (undo) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = 'Urungkan';
        btn.onclick = () => { undo(); $('toast').hidden = true; };
        $('toast').append(btn);
    }
    $('toast').hidden = false;
    toastTimer = setTimeout(() => { $('toast').hidden = true; }, undo ? 7000 : 4000);
}

/* ---------- Navigasi & tema ---------- */

function route() {
    const name = ['riwayat', 'tentang'].find((v) => location.hash === `#${v}`) || 'analisis';
    document.querySelectorAll('[data-view]').forEach((el) => { el.hidden = el.dataset.view !== name; });
    document.querySelectorAll('[data-nav]').forEach((el) => {
        if (el.dataset.nav === name) el.setAttribute('aria-current', 'page');
        else el.removeAttribute('aria-current');
    });
    if (location.hash !== '#konten') window.scrollTo(0, 0);
    if (name === 'riwayat') renderHistory();
    if (name === 'analisis' && map) map.invalidateSize();
}

const isDark = () => document.documentElement.dataset.theme === 'dark';
function toggleTheme() {
    document.documentElement.dataset.theme = isDark() ? 'light' : 'dark';
    store.set('theme', isDark() ? 'dark' : 'light');
    if (data && map) renderMap();
}

function tick() {
    const now = new Date();
    $('liveClock').textContent = `${now.toLocaleTimeString('id-ID', { timeZone: WIB })} WIB`;
    $('tglMasehi').textContent = now.toLocaleDateString('id-ID', {
        timeZone: WIB, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    });
}

/* ---------- Analisis ---------- */

async function loadMonths() {
    const { data: m } = await getJson('/api/months');
    const h = m.hari_ini.hijriah;
    $('tglHijriah').textContent = `${h.hari} ${h.bulan} ${h.tahun} H`;
    nearestId = m.terdekat;
    const option = (x) =>
        `<option value="${x.id}">${esc(x.nama)}${x.id === nearestId ? ' (terdekat)' : ''}</option>`;
    $('targetBulan').innerHTML =
        `<optgroup label="Mendatang">${m.mendatang.map(option).join('')}</optgroup>` +
        `<optgroup label="Sudah lewat">${m.lampau.map(option).join('')}</optgroup>`;
    $('targetBulan').value = nearestId;
    $('targetBulan').disabled = false;
}

async function start() {
    try {
        $('errorBox').hidden = true;
        await loadMonths();
    } catch (err) {
        showError(err.message, start);
        return;
    }
    analyse(nearestId, false);
}

function showError(message, retry) {
    $('judul').textContent = 'Hasil belum tersedia';
    $('ringkasan').textContent = '';
    $('errorText').textContent = message;
    $('retryBtn').onclick = retry;
    $('errorBox').hidden = false;
}

async function analyse(target, remember = true) {
    const request = ++predictRequest;
    $('errorBox').hidden = true;
    $('hasil').setAttribute('aria-busy', 'true');
    $('pdfBtn').disabled = $('salinBtn').disabled = true;
    try {
        const res = await getJson(`/api/predict?target=${encodeURIComponent(target)}`);
        if (request !== predictRequest) return;
        data = res.data;
        ensureOption(data);
        render();
        if (remember) saveHistory();
        $('hasil').setAttribute('aria-busy', 'false');
        $('pdfBtn').disabled = $('salinBtn').disabled = false;
    } catch (err) {
        if (request === predictRequest) showError(err.message, () => analyse(target, remember));
    }
}

// Riwayat lama bisa menunjuk bulan yang sudah tidak ada di daftar pilihan.
function ensureOption(d) {
    const select = $('targetBulan');
    if (![...select.options].some((o) => o.value === d.id)) select.add(new Option(d.bulan, d.id));
    select.value = d.id;
}

function summary() {
    const start = longDate(data.awal_bulan);
    const obs = longDate(data.tanggal_rukyat);
    return data.lolos
        ? `Pada petang ${obs}, ${data.jumlah_lolos} dari ${data.kota.length} lokasi memenuhi kedua syarat. Menurut hisab ini, 1 ${data.bulan} jatuh pada ${start}.`
        : `Pada petang ${obs}, tidak ada lokasi yang memenuhi kedua syarat. Bulan berjalan digenapkan 30 hari, sehingga 1 ${data.bulan} jatuh pada ${start}.`;
}
const headline = () => `Hilal ${data.bulan.replace(/ (?=\d|H$)/g, '\u00a0')} ${data.lolos ? 'memenuhi' : 'belum memenuhi'} kriteria MABIMS`;

function gauge(label, value, min) {
    const max = Math.max(min * 2, value * 1.1);
    const ok = value >= min;
    return `<div>
        <div class="gauge-top"><span>${label}</span><span><strong class="${ok ? 'ok' : 'no'}">${deg(value)}</strong> <small>minimal ${num(min, min % 1 ? 1 : 0)}°</small></span></div>
        <div class="bar" style="--c:var(${ok ? '--pass' : '--fail'})"><b style="width:${Math.max(0, value / max * 100)}%"></b><i style="left:${min / max * 100}%"></i></div>
    </div>`;
}

function render() {
    const best = data.terbaik;
    $('judul').textContent = headline();
    $('ringkasan').textContent = summary();
    $('ukuran').innerHTML =
        gauge(`Tinggi hilal di ${esc(best.nama)}`, best.tinggi, data.kriteria.tinggi) +
        gauge(`Elongasi di ${esc(best.nama)}`, best.elongasi, data.kriteria.elongasi);
    $('langit').innerHTML = skySvg(best);
    $('langitKet').textContent =
        `Langit barat di ${best.nama} saat Matahari terbenam, ${clock(best.maghrib, best.utc_offset)}. Ukuran Bulan diperbesar, sudutnya sesuai skala.`;
    $('metrik').innerHTML = [
        ["Ijtima'", dateTimeWib(data.ijtima)],
        ['Tanggal rukyat', longDate(data.tanggal_rukyat)],
        ['Umur hilal', age(best.umur)],
        ['Iluminasi', `${num(best.iluminasi)}%`],
        ['Mukuts', lag(best)],
    ].map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('');
    showAll = false;
    renderTable();
    renderMap();
    showSpot(best, best.nama);
}

/* Diagram ufuk: azimut dan tinggi memakai skala derajat yang sama. */
function skySvg(p) {
    const narrow = $('langit').clientWidth < 460;
    const W = narrow ? 360 : 560, H = narrow ? 290 : 380;
    const diff = ((p.azimut_bulan - p.azimut_matahari + 540) % 360) - 180;
    const top = Math.max(7, p.tinggi + 2.5);
    const bottom = Math.min(-2.5, p.tinggi - 2);
    const k = Math.min(H / (top - bottom), W / (Math.abs(diff) + 7));
    const midAz = p.azimut_matahari + diff / 2;
    const horizon = H + bottom * k;
    const x = (az) => W / 2 + (((az - midAz + 540) % 360) - 180) * k;
    const y = (alt) => horizon - alt * k;
    const sx = x(p.azimut_matahari), sy = y(-0.83), mx = x(p.azimut_bulan), my = y(p.tinggi);
    const r = 13;
    const tilt = Math.atan2(sy - my, sx - mx) * 180 / Math.PI;
    const labelLeft = mx < sx ? mx > 130 : mx > W - 130;

    let ticks = '';
    const half = W / 2 / k;
    for (let az = Math.ceil((midAz - half) / 5) * 5; az <= midAz + half; az += 5) {
        const px = x(az);
        if (px < 24 || px > W - 24) continue;
        ticks += `<path d="M${px} ${horizon}v6" stroke="#dbe6ea"/>` +
            `<text x="${px}" y="${H - 9}" text-anchor="middle">${az === 270 ? 'Barat 270' : az}°</text>`;
    }
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Bulan berada ${deg(Math.abs(p.tinggi))} ${p.tinggi < 0 ? 'di bawah' : 'di atas'} ufuk, elongasi ${deg(p.elongasi)} dari Matahari" font-family="inherit" font-size="13" fill="#e9f1f3">
        <defs>
            <linearGradient id="senja" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#132c3d"/><stop offset=".6" stop-color="#2c5265"/><stop offset="1" stop-color="#8a5a45"/></linearGradient>
        </defs>
        <rect width="${W}" height="${horizon}" fill="url(#senja)"/>
        <rect y="${horizon}" width="${W}" height="${H - horizon}" fill="#0c1b22"/>
        <circle cx="${sx}" cy="${sy}" r="${0.83 * k}" fill="#f3b45f" fill-opacity=".25" stroke="#f3b45f"/>
        <text x="${sx + 0.83 * k + 8}" y="${sy + 5}" fill="#f3b45f">Matahari</text>
        <path d="M0 ${y(3)}H${W}" stroke="#e9f1f3" stroke-dasharray="6 6" opacity=".75"/>
        <text x="14" y="${y(3) - 8}">Batas tinggi 3°</text>
        <path d="M0 ${horizon}H${W}" stroke="#dbe6ea"/>
        <text x="14" y="${horizon - 8}">Ufuk</text>
        <path d="M${mx} ${my}V${horizon}" stroke="#f6dfa4" stroke-width="1.5" opacity=".8"/>
        <g transform="translate(${mx} ${my}) rotate(${tilt})">
            <circle r="${r}" fill="#1b3442" stroke="#f6dfa4" stroke-opacity=".35"/>
            <path d="M0 ${-r}A${r} ${r} 0 0 1 0 ${r}A${r * 1.35} ${r * 1.35} 0 0 0 0 ${-r}z" fill="#f6dfa4"/>
        </g>
        <text x="${mx + (labelLeft ? -22 : 22)}" y="${my + 5}" text-anchor="${labelLeft ? 'end' : 'start'}" font-size="16" font-weight="700" fill="#f6dfa4" stroke="#17303f" stroke-width="4" paint-order="stroke">Bulan ${deg(p.tinggi)}</text>
        ${ticks}
    </svg>`;
}

function renderTable() {
    const rows = showAll ? data.kota : data.kota.slice(0, ROWS_SHOWN);
    $('kota').innerHTML = rows.map((r) => `<tr>
        <td><button type="button" class="city" data-i="${data.kota.indexOf(r)}">${esc(r.nama)}</button></td>
        <td>${deg(r.tinggi)}</td><td>${deg(r.elongasi)}</td><td>${clock(r.maghrib, r.utc_offset)}</td>
        <td class="opt">${age(r.umur)}</td><td class="opt">${r.mukuts > 0 ? `${r.mukuts} menit` : '0 menit'}</td>
        <td class="${r.lolos ? 'ok' : 'no'}">${r.lolos ? 'Memenuhi' : 'Belum'}</td></tr>`).join('');
    $('semuaBtn').hidden = false;
    $('semuaBtn').textContent = showAll ? 'Ringkas daftar' : `Tampilkan semua ${data.kota.length} lokasi`;
}

/* ---------- Peta ---------- */

function renderMap() {
    if (!window.L) {
        $('map').className = 'map-fallback';
        $('map').textContent = 'Peta gagal dimuat karena tidak ada koneksi. Hasil per kota di bawah tetap bisa dipakai.';
        return;
    }
    if (!map) {
        map = L.map('map', { minZoom: 3, zoomSnap: 0.25, scrollWheelZoom: false });
        map.fitBounds([[-11, 95], [6, 141]]);
        map.attributionControl.setPrefix('Leaflet');
        map.on('click', (e) => locate(e.latlng.lat, e.latlng.wrap().lng, 'Titik pilihan'));
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>', maxZoom: 19,
        }).addTo(map);
    }
    if (overlay) overlay.remove();
    if (cityLayer) cityLayer.remove();

    const g = data.grid;
    overlay = L.imageOverlay(gridImage(g), [
        [g.lat0, g.lon0],
        [g.lat0 + (g.baris - 1) * g.step, g.lon0 + (g.kolom - 1) * g.step],
    ], { opacity: 0.55 }).addTo(map);

    cityLayer = L.layerGroup(data.kota.map((r) => L.circleMarker([r.lat, r.lon], {
        radius: 5, weight: 1.5, color: '#ffffff', fillColor: r.lolos ? '#17693f' : '#9a3a26', fillOpacity: 1,
        bubblingMouseEvents: false,
    }).bindTooltip(`${esc(r.nama)}: ${deg(r.tinggi)}`).on('click', () => showSpot(r, r.nama)))).addTo(map);
}

function gridImage(g) {
    const zoom = 6;
    const canvas = document.createElement('canvas');
    canvas.width = (g.kolom - 1) * zoom;
    canvas.height = (g.baris - 1) * zoom;
    const ctx = canvas.getContext('2d');
    const image = ctx.createImageData(canvas.width, canvas.height);
    const css = getComputedStyle(document.documentElement);
    const rgb = (name) => css.getPropertyValue(name).trim().match(/[0-9a-f]{2}/gi).map((h) => parseInt(h, 16));
    const colors = { pass: rgb('--map-pass'), near: rgb('--map-near'), low: rgb('--map-low'), below: rgb('--map-below') };
    const sample = (values, row, col) => {
        const r = Math.floor(row), c = Math.floor(col), fr = row - r, fc = col - c, i = r * g.kolom + c;
        return (values[i] * (1 - fc) + values[i + 1] * fc) * (1 - fr) +
            (values[i + g.kolom] * (1 - fc) + values[i + g.kolom + 1] * fc) * fr;
    };
    for (let py = 0; py < canvas.height; py++) {
        const row = (canvas.height - py - 0.5) / zoom;
        for (let px = 0; px < canvas.width; px++) {
            const col = (px + 0.5) / zoom;
            const alt = sample(g.tinggi, row, col), elong = sample(g.elongasi, row, col);
            const c = alt < 0 ? colors.below
                : alt < data.kriteria.tinggi ? colors.low
                : elong < data.kriteria.elongasi ? colors.near : colors.pass;
            image.data.set([c[0], c[1], c[2], 255], (py * canvas.width + px) * 4);
        }
    }
    ctx.putImageData(image, 0, 0);
    return canvas.toDataURL();
}

/* ---------- Lokasi ---------- */

function spotMessage(text) {
    $('lokasi').innerHTML = `<p class="note" style="margin:0">${esc(text)}</p>`;
}

async function locate(lat, lon, name, request = ++spotRequest) {
    spotMessage('Menghitung posisi hilal…');
    try {
        const res = await getJson(`/api/location?lat=${lat}&lon=${lon}&target=${data.id}`);
        if (request === spotRequest) showSpot(res.data, name);
    } catch (err) {
        if (request === spotRequest) spotMessage(err.message);
    }
}

function showSpot(row, name) {
    const request = ++spotRequest;
    $('lokasi').innerHTML = `
        <h3>${esc(name)}</h3>
        <p class="status ${row.lolos ? 'ok' : 'no'}">${row.lolos ? 'Memenuhi kriteria' : 'Belum memenuhi kriteria'}</p>
        <dl>${[
            ['Tinggi hilal', deg(row.tinggi)], ['Elongasi', deg(row.elongasi)],
            ['Maghrib', clock(row.maghrib, row.utc_offset)], ['Umur', age(row.umur)],
            ['Mukuts', lag(row)], ['Koordinat', `${num(row.lat)}, ${num(row.lon)}`],
        ].map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}
        <div><dt>Tutupan awan</dt><dd id="awan">Memuat…</dd></div></dl>`;
    if (map) {
        if (marker) marker.remove();
        marker = L.circleMarker([row.lat, row.lon], {
            radius: 11, weight: 3, className: 'spot-ring', fill: false, interactive: false,
        }).addTo(map);
        if (!map.getBounds().contains([row.lat, row.lon])) map.panTo([row.lat, row.lon]);
    }
    cloudCover(row).then((text) => { if (request === spotRequest) $('awan').textContent = text; });
}

// Open-Meteo hanya menyediakan prakiraan sampai 15 hari ke depan dan arsip sekitar 90 hari.
async function cloudCover(row) {
    const at = new Date(row.maghrib);
    const days = (at - Date.now()) / 86400e3;
    if (days > 15) return 'Belum ada prakiraan';
    if (days < -90) return 'Tidak tersedia';
    const day = at.toISOString().slice(0, 10);
    try {
        const res = await getJson(`https://api.open-meteo.com/v1/forecast?latitude=${row.lat}&longitude=${row.lon}&hourly=cloud_cover&start_date=${day}&end_date=${day}&timezone=UTC`);
        const value = res.hourly.cloud_cover[Math.min(23, Math.round(at.getUTCHours() + at.getUTCMinutes() / 60))];
        return value == null ? 'Tidak tersedia' : `${value}%`;
    } catch {
        return 'Gagal dimuat';
    }
}

async function search(event) {
    event.preventDefault();
    const q = $('inputLokasi').value.trim();
    if (!q || !data) return;
    const request = ++spotRequest;
    $('cariBtn').disabled = true;
    spotMessage('Mencari lokasi…');
    try {
        const found = await getJson(`https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=id&countrycodes=id&q=${encodeURIComponent(q)}`);
        if (request !== spotRequest) return;
        if (!found.length) {
            spotMessage(`"${q}" tidak ditemukan di Indonesia. Coba tambahkan nama kota atau kabupaten.`);
            return;
        }
        const lat = Number(found[0].lat), lon = Number(found[0].lon);
        if (map) map.setView([lat, lon], 8);
        await locate(lat, lon, found[0].display_name.split(',')[0], request);
    } catch (err) {
        if (request === spotRequest) spotMessage(err.message);
    } finally {
        $('cariBtn').disabled = false;
    }
}

/* ---------- Riwayat ---------- */

function saveHistory() {
    const list = readHistory().filter((x) => x.target !== data.id);
    list.unshift({
        id: Date.now(), target: data.id, title: data.bulan, lolos: data.lolos,
        date: new Date().toLocaleString('id-ID', { timeZone: WIB, dateStyle: 'long', timeStyle: 'short' }) + ' WIB',
    });
    writeHistory(list.slice(0, HISTORY_MAX));
}

function renderHistory() {
    const list = readHistory();
    $('bersihkanBtn').hidden = !list.length;
    $('riwayat').innerHTML = list.length ? list.map((x) => `<li>
        <div><strong>${esc(x.title)}</strong><span>${x.target ? (x.lolos ? 'Memenuhi kriteria. ' : 'Belum memenuhi kriteria. ') : ''}Dihitung ${esc(x.date)}${x.time ? `, ${esc(x.time)}` : ''}</span></div>
        ${x.target ? `<button type="button" class="btn" data-open="${esc(x.target)}">Buka</button>` : ''}
        <button type="button" class="btn" data-del="${esc(x.id)}" aria-label="Hapus ${esc(x.title)}">Hapus</button></li>`).join('')
        : '<li class="empty">Belum ada riwayat. Pilih bulan di halaman <a href="#analisis">Analisis</a> dan hasilnya tersimpan di sini.</li>';
}

function removeHistory(keep, message) {
    const before = readHistory();
    writeHistory(before.filter(keep));
    renderHistory();
    toast(message, () => { writeHistory(before); renderHistory(); });
}

/* ---------- Laporan ---------- */

function reportRows() {
    const b = data.terbaik;
    return [
        ["Ijtima'", dateTimeWib(data.ijtima)],
        ['Tanggal rukyat', longDate(data.tanggal_rukyat)],
        ['Lokasi acuan', b.nama],
        ['Matahari terbenam', clock(b.maghrib, b.utc_offset)],
        ['Tinggi hilal', deg(b.tinggi)],
        ['Elongasi', deg(b.elongasi)],
        ['Umur hilal', age(b.umur)],
        ['Iluminasi', `${num(b.iluminasi)}%`],
        ['Mukuts', lag(b)],
    ];
}

async function copyReport() {
    const text = [
        '*HILAL CHECKER*', `*${headline()}*`, '',
        ...reportRows().map(([k, v]) => `${k}: ${v}`), '',
        summary(), '', '_Hasil hisab, bukan keputusan resmi. Data: NASA JPL DE421_',
    ].join('\n');
    try {
        await navigator.clipboard.writeText(text);
    } catch {
        // Clipboard API hanya ada di HTTPS/localhost.
        const area = document.createElement('textarea');
        area.value = text;
        area.style.cssText = 'position:fixed;opacity:0';
        document.body.append(area);
        area.select();
        const ok = document.execCommand('copy');
        area.remove();
        if (!ok) { toast('Gagal menyalin. Izinkan akses clipboard di browser.'); return; }
    }
    toast('Laporan disalin. Tempel di WhatsApp atau aplikasi lain.');
}

async function downloadPdf() {
    const btn = $('pdfBtn');
    btn.disabled = true;
    btn.textContent = 'Menyiapkan PDF…';
    try {
        if (!window.jspdf) await loadScript(JSPDF_URL);
        buildPdf(new window.jspdf.jsPDF('p', 'mm', 'a4')).save(`Laporan-Hilal-${data.id}.pdf`);
    } catch (err) {
        toast(err.message);
    } finally {
        btn.disabled = false;
        btn.textContent = 'Unduh PDF';
    }
}

function buildPdf(doc) {
    // Font bawaan jsPDF tidak punya tanda minus Unicode.
    const write = (text, x, y, opt) => doc.text(typeof text === 'string' ? text.replace(/−/g, '-').replace(/\u00a0/g, ' ') : text, x, y, opt);
    const font = (size, style = 'normal', color = [16, 38, 45]) => {
        doc.setFont('helvetica', style);
        doc.setFontSize(size);
        doc.setTextColor(...color);
    };
    doc.setFillColor(15, 79, 92);
    doc.rect(0, 0, 210, 32, 'F');
    font(18, 'bold', [255, 255, 255]);
    write('Hilal Checker', 20, 16);
    font(10, 'normal', [255, 255, 255]);
    write('Laporan hisab visibilitas hilal, Dibalik Data', 20, 23);

    font(15, 'bold');
    const title = doc.splitTextToSize(headline().replace(/\u00a0/g, ' '), 170);
    write(title, 20, 47);
    let y = 47 + title.length * 7;
    font(10.5, 'normal', [75, 98, 106]);
    const lead = doc.splitTextToSize(summary(), 170);
    write(lead, 20, y);
    y += lead.length * 5 + 8;

    doc.setDrawColor(211, 222, 225);
    reportRows().forEach(([k, v]) => {
        font(10.5, 'normal', [75, 98, 106]);
        write(k, 20, y);
        font(10.5, 'bold');
        write(v, 80, y);
        doc.line(20, y + 2.5, 190, y + 2.5);
        y += 8;
    });

    y += 8;
    font(12, 'bold');
    write('Sepuluh lokasi teratas', 20, y);
    y += 7;
    const columns = [20, 85, 115, 145, 190];
    const line = (cells, style) => {
        font(9.5, style);
        cells.forEach((c, i) => write(c, columns[i], y, i === 4 ? { align: 'right' } : undefined));
        doc.line(20, y + 2, 190, y + 2);
        y += 6.5;
    };
    line(['Lokasi', 'Tinggi', 'Elongasi', 'Maghrib', 'Kriteria'], 'bold');
    data.kota.slice(0, 10).forEach((r) => line(
        [r.nama, deg(r.tinggi), deg(r.elongasi), clock(r.maghrib, r.utc_offset), r.lolos ? 'Memenuhi' : 'Belum'], 'normal'));

    font(8.5, 'normal', [75, 98, 106]);
    write('Hasil hisab, bukan keputusan resmi. Data: NASA JPL DE421. Kriteria MABIMS: tinggi 3°, elongasi 6,4°.', 20, 278);
    const printed = new Date().toLocaleString('id-ID', { timeZone: WIB, dateStyle: 'long', timeStyle: 'short' });
    write(`Dicetak ${printed} WIB. © 2026 Riyandi Muhamad Rizki`, 20, 283);
    return doc;
}

/* ---------- Mulai ---------- */

window.addEventListener('hashchange', route);
$('themeBtn').addEventListener('click', toggleTheme);
$('targetBulan').addEventListener('change', (e) => analyse(e.target.value));
$('cariForm').addEventListener('submit', search);
$('pdfBtn').addEventListener('click', downloadPdf);
$('salinBtn').addEventListener('click', copyReport);
$('semuaBtn').addEventListener('click', () => { showAll = !showAll; renderTable(); });
$('kota').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-i]');
    if (!btn) return;
    const row = data.kota[btn.dataset.i];
    showSpot(row, row.nama);
    document.querySelector('.map-block').scrollIntoView({
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
});
$('riwayat').addEventListener('click', (e) => {
    const { open, del } = e.target.dataset;
    if (open) {
        location.hash = '#analisis';
        analyse(open);
    } else if (del) {
        removeHistory((x) => String(x.id) !== del, 'Riwayat dihapus.');
    }
});
$('bersihkanBtn').addEventListener('click', () => removeHistory(() => false, 'Semua riwayat dihapus.'));

tick();
setInterval(tick, 1000);
route();
start();
