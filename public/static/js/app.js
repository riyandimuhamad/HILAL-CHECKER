'use strict';

const $ = (id) => document.getElementById(id);
const WIB = 'Asia/Jakarta';
const HISTORY_KEY = 'hilalHistory';
const HISTORY_MAX = 20;
const ROWS_SHOWN = 10;
const JSPDF_URL = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';

let data = null;
let nearestId = null;
let map, mapLayer, marker;
let hijri = '';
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
    document.body.dataset.page = name;
    document.querySelectorAll('[data-nav]').forEach((el) => {
        if (el.dataset.nav === name) el.setAttribute('aria-current', 'page');
        else el.removeAttribute('aria-current');
    });
    if (location.hash !== '#konten') window.scrollTo(0, 0);
    if (name === 'riwayat') renderHistory();
    if (name === 'analisis' && data) {
        drawSky();
        if (map) map.invalidateSize();
    }
}

const isDark = () => document.documentElement.dataset.theme === 'dark';
function toggleTheme() {
    document.documentElement.dataset.theme = isDark() ? 'light' : 'dark';
    store.set('theme', isDark() ? 'dark' : 'light');
}

function tick() {
    const now = new Date();
    const date = now.toLocaleDateString('id-ID', {
        timeZone: WIB, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    });
    $('hariIni').textContent = `${date}${hijri && ` / ${hijri}`}, ${clock(now, 7)}`;
}

/* ---------- Analisis ---------- */

async function loadMonths() {
    const { data: m } = await getJson('/api/months');
    const h = m.hari_ini.hijriah;
    hijri = `${h.hari} ${h.bulan} ${h.tahun} H`;
    tick();
    nearestId = m.terdekat;
    const option = (x) =>
        `<option value="${x.id}">${esc(x.nama)}</option>`;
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
    setBusy(true);
    $('pdfBtn').disabled = $('salinBtn').disabled = true;
    try {
        const res = await getJson(`/api/predict?target=${encodeURIComponent(target)}`);
        if (request !== predictRequest) return;
        data = res.data;
        ensureOption(data);
        render();
        if (remember) saveHistory();
        setBusy(false);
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
    const ids = monthIds();
    $('prevBtn').disabled = ids.indexOf(d.id) <= 0;
    $('nextBtn').disabled = ids.indexOf(d.id) === ids.length - 1;
}

const monthIds = () => [...$('targetBulan').options].map((o) => o.value).sort();
function step(delta) {
    const ids = monthIds();
    const next = ids[ids.indexOf($('targetBulan').value) + delta];
    if (next) analyse(next);
}

function setBusy(busy) {
    ['hasil', 'langit'].forEach((id) => $(id).setAttribute('aria-busy', busy));
}

function summary() {
    const start = longDate(data.awal_bulan);
    const obs = longDate(data.tanggal_rukyat);
    return data.lolos
        ? `Pada petang ${obs}, ${data.jumlah_lolos} dari ${data.kota.length} lokasi memenuhi kedua syarat. Menurut hisab ini, 1 ${data.bulan} jatuh pada ${start}.`
        : `Pada petang ${obs}, tidak ada lokasi yang memenuhi kedua syarat. Bulan berjalan digenapkan 30 hari, sehingga 1 ${data.bulan} jatuh pada ${start}.`;
}
const headline = () => `Hilal ${data.bulan.replace(/ (?=\d|H$)/g, '\u00a0')} ${data.lolos ? 'memenuhi' : 'belum memenuhi'} kriteria MABIMS`;

function render() {
    const best = data.terbaik;
    const { tinggi, elongasi } = data.kriteria;
    $('judul').innerHTML = `1 ${esc(data.bulan)} <span>${longDate(data.awal_bulan)}</span>`;
    $('ringkasan').textContent = data.lolos
        ? `Pada petang ${longDate(data.tanggal_rukyat)}, hilal memenuhi kriteria MABIMS di ${data.jumlah_lolos} dari ${data.kota.length} lokasi.`
        : `Pada petang ${longDate(data.tanggal_rukyat)}, hilal belum memenuhi kriteria MABIMS di lokasi mana pun.`;
    $('judulDetail').textContent = data.lolos ? 'Hilal mungkin terlihat' : 'Hilal belum mungkin terlihat';
    $('alasan').textContent = reason(best);
    const limit = (value) => `<small>minimal ${num(value, value % 1 ? 1 : 0)}°</small>`;
    $('metrik').innerHTML = [
        ['Tinggi hilal', deg(best.tinggi) + limit(tinggi), 'big'],
        ['Elongasi', deg(best.elongasi) + limit(elongasi), 'big'],
        ["Ijtima'", dateTimeWib(data.ijtima)],
        ['Matahari terbenam', clock(best.maghrib, best.utc_offset)],
        ['Umur hilal', age(best.umur)],
        ['Mukuts', lag(best)],
        ['Iluminasi', `${num(best.iluminasi)}%`],
    ].map(([k, v, cls = '']) => `<div class="${cls}"><dt>${k}</dt><dd>${v}</dd></div>`).join('');
    showAll = false;
    drawSky();
    renderTable();
    renderMap();
    showSpot(best, best.nama);
}

function reason(best) {
    const intro = `Angka di sini untuk ${best.nama}, lokasi dengan posisi hilal terbaik.`;
    if (data.lolos) return `${intro} Tinggi dan elongasinya sama-sama melewati batas, jadi bulan baru dimulai keesokan harinya.`;
    const low = best.tinggi < data.kriteria.tinggi;
    const near = best.elongasi < data.kriteria.elongasi;
    const what = low && near ? 'Tinggi dan elongasinya masih' : low ? 'Tingginya masih' : 'Elongasinya masih';
    return `${intro} ${what} di bawah batas, jadi bulan berjalan digenapkan 30 hari.`;
}

/* Pemandangan ufuk: azimut dan tinggi memakai skala derajat yang sama. */
function drawSky() {
    const p = data.terbaik;
    const scene = $('scene');
    const W = scene.clientWidth;
    if (!W) return;
    const narrow = W < 760;
    const horizon = narrow ? 330 : Math.min(470, Math.max(360, window.innerHeight * 0.52));
    const top = narrow ? 140 : 110;
    const k = Math.min((horizon - top) / Math.max(6, p.tinggi + 0.8), narrow ? 34 : 60);
    const diff = ((p.azimut_bulan - p.azimut_matahari + 540) % 360) - 180;
    const depth = Math.max(0, -p.tinggi * k);
    scene.style.setProperty('--horizon', `${horizon + (narrow ? Math.max(depth, 0.83 * k) - 4 : 0)}px`);
    const H = scene.clientHeight;

    const midX = W * (narrow ? 0.6 : 0.72);
    const azAt = (px) => p.azimut_matahari + diff / 2 + (px - midX) / k;
    const x = (az) => midX + (az - p.azimut_matahari - diff / 2) * k;
    const mx = x(p.azimut_matahari + diff), my = horizon - p.tinggi * k;
    const sx = x(p.azimut_matahari), sy = horizon + 0.83 * k;
    const r = narrow ? 17 : 24;
    const tilt = Math.atan2(sy - my, sx - mx) * 180 / Math.PI;
    const limit = horizon - data.kriteria.tinggi * k;
    const side = diff < 0 ? -1 : 1;
    const anchor = side < 0 ? 'end' : 'start';
    const edge = W >= 1240 ? (W - 1240) / 2 + 40 : Math.min(40, Math.max(20, W * 0.04));
    const below = p.tinggi < 0;

    let ticks = '';
    for (let az = Math.ceil(azAt(0) / 5) * 5; az <= azAt(W); az += 5) {
        ticks += `<path d="M${x(az)} ${horizon}v7" stroke="#fff" stroke-opacity=".6"/>`;
        if (az === 270 && Math.abs(x(az) - sx) > 0.83 * k + 40) {
            ticks += `<text x="${x(az)}" y="${horizon + 24}" text-anchor="middle" fill="#cfd7e4">Barat</text>`;
        }
    }
    $('langit').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" font-size="14" aria-label="Langit barat di ${esc(p.nama)} saat Matahari terbenam. Bulan ${deg(Math.abs(p.tinggi))} ${below ? 'di bawah' : 'di atas'} ufuk.">
        <defs>
            <linearGradient id="udara" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0e1a30"/><stop offset=".45" stop-color="#2a4166"/><stop offset=".76" stop-color="#6d6c86"/><stop offset=".92" stop-color="#b98374"/><stop offset="1" stop-color="#dfa06a"/></linearGradient>
            <radialGradient id="terang"><stop offset="0" stop-color="#ffd08a" stop-opacity=".75"/><stop offset="1" stop-color="#ffd08a" stop-opacity="0"/></radialGradient>
            <linearGradient id="laut" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#28344c"/><stop offset=".35" stop-color="#131e34"/><stop offset="1" stop-color="#0b1424"/></linearGradient>
        </defs>
        <rect width="${W}" height="${horizon}" fill="url(#udara)"/>
        <ellipse cx="${sx}" cy="${horizon}" rx="${W * 0.42}" ry="${horizon * 0.3}" fill="url(#terang)"/>
        <rect y="${horizon}" width="${W}" height="${H - horizon}" fill="url(#laut)"/>
        <path d="M0 ${limit}H${W}" stroke="#fff" stroke-opacity=".55" stroke-dasharray="2 6"/>
        <text x="${edge}" y="${limit - 9}" fill="#fff">Batas tinggi 3°</text>
        <circle cx="${sx}" cy="${sy}" r="${0.83 * k}" fill="none" stroke="#f0b884" stroke-opacity=".7"/>
        <text x="${k > 40 ? sx : sx + 0.83 * k + 8}" y="${sy + 5}" text-anchor="${k > 40 ? 'middle' : 'start'}" fill="#f0b884" font-size="13">Matahari</text>
        ${ticks}
        <g transform="translate(${mx} ${my}) rotate(${tilt})" ${below ? 'opacity=".75"' : ''}>
            <circle r="${r}" fill="#fff" fill-opacity=".07" stroke="#fff" stroke-opacity=".22"/>
            <path d="M0 ${-r}A${r} ${r} 0 0 1 0 ${r}A${r * 1.1} ${r * 1.1} 0 0 0 0 ${-r}z" fill="#fff6dd"/>
        </g>
        <text x="${mx + side * (r + 14)}" y="${my - 2}" text-anchor="${anchor}" font-size="${narrow ? 20 : 26}" font-weight="500" fill="#fff">${deg(p.tinggi)}</text>
        <text x="${mx + side * (r + 14)}" y="${my + 17}" text-anchor="${anchor}" fill="#fff">${below ? 'Bulan sudah terbenam' : 'Tinggi Bulan'}</text>
    </svg>`;
}

function renderTable() {
    const rows = showAll ? data.kota : data.kota.slice(0, ROWS_SHOWN);
    $('kota').innerHTML = rows.map((r) => `<tr>
        <td><button type="button" class="city" data-i="${data.kota.indexOf(r)}">${esc(r.nama)}</button></td>
        <td>${deg(r.tinggi)}</td><td>${deg(r.elongasi)}</td><td>${clock(r.maghrib, r.utc_offset)}</td>
        <td class="opt">${age(r.umur)}</td><td class="opt">${r.mukuts > 0 ? `${r.mukuts} menit` : '0 menit'}</td>
        <td class="${r.lolos ? 'yes' : 'not'}">${r.lolos ? 'Memenuhi' : 'Belum'}</td></tr>`).join('');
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
    if (mapLayer) mapLayer.remove();
    mapLayer = L.layerGroup().addTo(map);
    const g = data.grid;
    const { tinggi, elongasi } = data.kriteria;

    const low = Math.ceil(Math.min(...g.tinggi)), high = Math.floor(Math.max(...g.tinggi));
    for (let level = low; level <= high; level++) isoline(g, g.tinggi, level, 'iso', 1, `${num(level, 0)}°`);
    if (data.lolos) isoline(g, g.elongasi, elongasi, 'iso-limit', 2.5, 'Elongasi 6,4°');
    if (data.lolos) isoline(g, g.tinggi, tinggi, 'iso-limit', 2.5);

    data.kota.forEach((r) => L.circleMarker([r.lat, r.lon], {
        radius: 5, weight: 1.5, fillOpacity: 1, className: r.lolos ? 'dot-pass' : 'dot', bubblingMouseEvents: false,
    }).bindTooltip(`${esc(r.nama)}: ${deg(r.tinggi)}`).on('click', () => showSpot(r, r.nama)).addTo(mapLayer));

    $('petaKet').textContent = 'Garis menghubungkan tempat dengan tinggi hilal yang sama. ' + (data.lolos
        ? 'Titik biru memenuhi kriteria, titik kosong belum. Garis biru adalah batas kriteria.'
        : 'Titik menandai kota yang dihitung.');
}

/* Marching squares pada grid; tiap sel menyumbang paling banyak dua ruas garis. */
function isoline(g, values, level, className, weight, label) {
    const at = (r, c) => values[r * g.kolom + c];
    const point = (r, c) => [g.lat0 + r * g.step, g.lon0 + c * g.step];
    const segments = [];
    for (let r = 0; r < g.baris - 1; r++) {
        for (let c = 0; c < g.kolom - 1; c++) {
            const corners = [[r, c], [r, c + 1], [r + 1, c + 1], [r + 1, c]];
            const cross = [];
            corners.forEach(([r1, c1], i) => {
                const [r2, c2] = corners[(i + 1) % 4];
                const a = at(r1, c1) - level, b = at(r2, c2) - level;
                if ((a < 0) !== (b < 0)) {
                    const t = a / (a - b);
                    cross.push(point(r1 + (r2 - r1) * t, c1 + (c2 - c1) * t));
                }
            });
            for (let i = 0; i + 1 < cross.length; i += 2) segments.push([cross[i], cross[i + 1]]);
        }
    }
    // Potongan pendek di sudut grid hanya mengotori peta.
    if (segments.length < 6) return;
    L.polyline(segments, { className, weight, opacity: 0.8, interactive: false }).addTo(mapLayer);
    if (!label) return;
    const goal = className === 'iso' ? 2.6 : -9.5;
    const spot = segments.reduce((a, b) => (Math.abs(b[0][0] - goal) < Math.abs(a[0][0] - goal) ? b : a))[0];
    L.marker(spot, {
        icon: L.divIcon({ className: 'iso-label', html: label, iconSize: [className === 'iso' ? 34 : 100, 20] }),
        interactive: false, keyboard: false,
    }).addTo(mapLayer);
}

/* ---------- Lokasi ---------- */

function spotMessage(text) {
    $('lokasi').innerHTML = `<p class="note">${esc(text)}</p>`;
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
        <div class="spot-head"><h3>${esc(name)}</h3>
        <p>${row.lolos ? 'Memenuhi kriteria' : 'Belum memenuhi kriteria'}</p></div>
        <dl>${[
            ['Tinggi hilal', deg(row.tinggi)], ['Elongasi', deg(row.elongasi)],
            ['Maghrib', clock(row.maghrib, row.utc_offset)], ['Umur', age(row.umur)], ['Mukuts', lag(row)],
        ].map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}
        <div><dt>Tutupan awan</dt><dd id="awan">Memuat</dd></div></dl>`;
    if (map) {
        if (marker) marker.remove();
        marker = L.circleMarker([row.lat, row.lon], {
            radius: 11, weight: 3, className: 'ring', fill: false, interactive: false,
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
    doc.setFillColor(14, 26, 48);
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
$('prevBtn').addEventListener('click', () => step(-1));
$('nextBtn').addEventListener('click', () => step(1));
let resizeTimer;
window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (data) drawSky(); }, 120);
});
$('cariForm').addEventListener('submit', search);
$('pdfBtn').addEventListener('click', downloadPdf);
$('salinBtn').addEventListener('click', copyReport);
$('semuaBtn').addEventListener('click', () => { showAll = !showAll; renderTable(); });
$('kota').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-i]');
    if (!btn) return;
    const row = data.kota[btn.dataset.i];
    showSpot(row, row.nama);
    $('map').scrollIntoView({
        block: 'center',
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
setInterval(tick, 15000);
route();
start();
