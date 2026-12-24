'use strict';

const $ = (id) => document.getElementById(id);
const WIB = 'Asia/Jakarta';
const HISTORY_KEY = 'hilalHistory';
const HISTORY_MAX = 20;
const ROWS_SHOWN = 10;
const JSPDF_URL = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';

let data = null;
let nearestId = null;
let range = null; // nomor urut bulan pertama dan terakhir
let today = '';
let map, mapLayer, marker;
let hijri = '';
let showAll = false;
let predictRequest = 0;
let spotRequest = 0;
let toastTimer;
const OFFLINE_TEXT = 'Anda sedang offline.';
let offline = false, connectionCheck = 0;
let tiles = null, tilesFailed = false;

const STEPS = 5;
const DEG_PER_DAY = 12.19;
const MODES = ['2d', '3d', 'angkasa'];
// phase: 'awal', langkah 1 sampai 5, atau 'hasil'. minute dan days digerakkan penggeser waktu.
const view = { phase: 'awal', mode: '2d', minute: 0, days: 0, opened: 0 };
let scene3d = null;
let playing = 0;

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
        btn.onclick = () => { undo(); closeToast(); };
        $('toast').append(btn);
    }
    $('toast').hidden = false;
    toastTimer = setTimeout(closeToast, undo ? 7000 : 4000);
}

/* Selama koneksi putus, pemberitahuannya kembali tampil setelah pesan lain selesai. */
function closeToast() {
    clearTimeout(toastTimer);
    $('toast').hidden = !offline;
    if (offline) $('toast').textContent = OFFLINE_TEXT;
}

function goOffline() {
    connectionCheck++;
    offline = true;
    // Tombol Urungkan dibiarkan sampai waktunya habis.
    if ($('toast').hidden || !$('toast').querySelector('button')) closeToast();
}

/* Browser hanya tahu perangkat tersambung ke jaringan, jadi internetnya dipastikan dulu. */
async function goOnline() {
    const check = ++connectionCheck;
    let wait = 400;
    while (offline && check === connectionCheck) {
        const reached = await fetch('/robots.txt', { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(5000) }).then((res) => res.ok, () => false);
        if (check !== connectionCheck) return;
        if (reached) {
            offline = false;
            const failed = !$('errorBox').hidden;
            toast(failed ? 'Kembali online. Data dimuat ulang.' : 'Kembali online.');
            if (failed) $('retryBtn').click();
            if (tilesFailed) { tilesFailed = false; tiles.redraw(); }
            return;
        }
        await new Promise((done) => setTimeout(done, wait));
        wait = Math.min(wait * 2, 5000);
    }
}

/* ---------- Navigasi & tema ---------- */

const VIEWS = { '/riwayat': 'riwayat', '/tentang': 'tentang' };
const HOME_TITLE = 'Hilal Checker: Cek Hilal dan Awal Bulan Hijriah';
let monthPath = '/';

// Sama dengan halaman.py: nama bulan huruf kecil tanpa tanda petik, lalu tahun.
const pathOf = (d) => `/${d.bulan.replace(/ H$/, '').toLowerCase().replace(/'/g, '').replace(/ /g, '-')}`;

function setTitle() {
    const page = document.body.dataset.page;
    document.title = page === 'tentang' ? 'Tentang Perhitungan Hilal | Hilal Checker'
        : page === 'riwayat' ? 'Riwayat | Hilal Checker'
            : monthPath === '/' || !data ? (data ? HOME_TITLE : document.title)
                : `Kapan 1 ${data.bulan}? ${data.penetapan ? `${longDate(data.penetapan, false)} Menurut Sidang Isbat` : `Perkiraan ${longDate(data.awal_bulan, false)}`} | Hilal Checker`;
}

// Kebalikan pathOf, memakai nama bulan di daftar pilihan.
function idOf(path) {
    const index = [...$('pilihBulan').options].findIndex((o) => path.startsWith(pathOf({ bulan: `${o.text} ` })));
    return index < 0 ? nearestId : `${path.slice(-4)}-${String(index + 1).padStart(2, '0')}`;
}

function go(path) {
    if (path !== location.pathname) history.pushState(null, '', path);
    route();
}

// Alamat mengikuti bulan yang dibuka, supaya tautannya bisa dibagikan.
function setMonthPath(path) {
    monthPath = path;
    document.querySelector('[data-nav="analisis"]').href = path;
    if (document.body.dataset.page === 'analisis') history.replaceState(null, '', path);
    setTitle();
}

function route() {
    // Tautan lama memakai tanda pagar, misalnya /#tentang.
    const old = /^#(analisis|riwayat|tentang)$/.exec(location.hash);
    if (old) history.replaceState(null, '', old[1] === 'analisis' ? '/' : `/${old[1]}`);
    const name = VIEWS[location.pathname] || 'analisis';
    document.querySelectorAll('[data-view]').forEach((el) => { el.hidden = el.dataset.view !== name; });
    document.body.dataset.page = name;
    document.querySelectorAll('[data-nav]').forEach((el) => {
        if (el.dataset.nav === name) el.setAttribute('aria-current', 'page');
        else el.removeAttribute('aria-current');
    });
    if (location.hash !== '#konten') window.scrollTo(0, 0);
    setTitle();
    if (name === 'analisis' && data && location.pathname !== monthPath) {
        monthPath = location.pathname;
        document.querySelector('[data-nav="analisis"]').href = monthPath;
        analyse(idOf(monthPath), false);
    }
    if (name === 'riwayat') renderHistory();
    if (name === 'analisis' && data) {
        drawScene();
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
    today = m.hari_ini.masehi;
    const { awal, akhir } = m.tahun;
    range = { first: awal * 12, last: akhir * 12 + 11 };
    $('pilihBulan').innerHTML = m.bulan.map((name, n) => `<option value="${n}">${esc(name)}</option>`).join('');
    $('pilihTahun').innerHTML = Array.from({ length: akhir - awal + 1 }, (_, n) =>
        `<option value="${awal + n}">${awal + n} H</option>`).join('');
    $('pilihBulan').disabled = $('pilihTahun').disabled = false;
}

async function start() {
    try {
        $('errorBox').hidden = true;
        await loadMonths();
    } catch (err) {
        showError(err.message, start);
        return;
    }
    setMode(MODES.includes(store.get('tampilan')) ? store.get('tampilan') : '2d');
    const asked = document.body.dataset.bulan;
    if (asked) {
        monthPath = location.pathname;
        view.phase = 'hasil';
    }
    document.querySelector('[data-nav="analisis"]').href = monthPath;
    analyse(asked || nearestId, false);
}

function showError(message, retry) {
    $('judul').textContent = 'Data belum tersedia';
    $('ringkasan').textContent = message;
    $('aksi').innerHTML = '';
    $('fakta').hidden = $('kendali').hidden = $('tahap').hidden = true;
    $('errorText').textContent = message;
    $('retryBtn').onclick = retry;
    $('errorBox').hidden = false;
}

async function analyse(target, moved = true) {
    const request = ++predictRequest;
    $('errorBox').hidden = true;
    setBusy(true);
    if (/^\d{4}-\d{2}$/.test(target)) showPicked(target);
    $('pdfBtn').disabled = $('salinBtn').disabled = true;
    try {
        const res = await getJson(`/api/predict?target=${encodeURIComponent(target)}`);
        if (request !== predictRequest) return;
        data = res.data;
        showPicked(data.id);
        render();
        if (moved) setMonthPath(data.id === nearestId ? '/' : pathOf(data));
        else setTitle();
        setBusy(false);
        $('pdfBtn').disabled = $('salinBtn').disabled = false;
    } catch (err) {
        if (request === predictRequest) showError(err.message, () => analyse(target, moved));
    }
}

/* Bulan dihitung sebagai satu nomor urut, sama seperti di engine.py: tahun x 12 + bulan - 1. */
const toIndex = (id) => Number(id.slice(0, 4)) * 12 + Number(id.slice(5)) - 1;
const toId = (index) => `${Math.floor(index / 12)}-${String(index % 12 + 1).padStart(2, '0')}`;
const picked = () => Number($('pilihTahun').value) * 12 + Number($('pilihBulan').value);

function showPicked(id) {
    const index = toIndex(id);
    $('pilihBulan').value = index % 12;
    $('pilihTahun').value = Math.floor(index / 12);
    $('prevBtn').disabled = index <= range.first;
    $('nextBtn').disabled = index >= range.last;
    $('terdekatBtn').hidden = id === nearestId;
}

function step(delta) {
    const next = picked() + delta;
    if (next >= range.first && next <= range.last) analyse(toId(next));
}

function setBusy(busy) {
    ['hasil', 'langit', 'langit3d'].forEach((id) => $(id).setAttribute('aria-busy', busy));
}

function summary() {
    const start = longDate(data.awal_bulan);
    const obs = longDate(data.tanggal_rukyat);
    return data.lolos
        ? `Pada petang ${obs}, ${data.jumlah_lolos} dari ${data.kota.length} lokasi memenuhi kedua syarat. Menurut hisab ini, 1 ${data.bulan} jatuh pada ${start}.`
        : `Pada petang ${obs}, tidak ada lokasi yang memenuhi kedua syarat. Bulan berjalan digenapkan 30 hari, sehingga 1 ${data.bulan} jatuh pada ${start}.`;
}
const headline = () => `Hilal ${data.bulan.replace(/ (?=\d|H$)/g, '\u00a0')} ${data.lolos ? 'memenuhi' : 'belum memenuhi'} kriteria MABIMS`;

/* ---------- Tahapan ---------- */

function setPhase(phase) {
    stopPlay();
    view.phase = phase;
    view.minute = 0;
    view.days = 0;
    render();
    $('judul').focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (phase === 1) play(-2.5, 0);
    if (phase === 2) play(-10, 0);
}

function render() {
    const { phase } = view;
    const done = phase === 'hasil';
    $('pengantar').hidden = phase !== 'awal';
    $('hasil').hidden = !done;
    $('scene').classList.toggle('stage', typeof phase === 'number');
    renderStage();
    renderControls();
    drawScene();
    if (done) {
        renderResult();
        saveHistory();
    }
}

function stageText() {
    const best = data.terbaik;
    const { tinggi, elongasi } = data.kriteria;
    const place = esc(best.nama);
    const sunset = clock(best.maghrib, best.utc_offset);
    const verdict = (ok) => (ok ? 'Terpenuhi' : 'Belum terpenuhi');
    switch (view.phase) {
        case 'awal': return {
            title: `Kapan 1 ${esc(data.bulan)}?`,
            text: 'Cek hilal lewat lima langkah perhitungan, dari posisi Bulan sampai ketemu tanggalnya. Hasilnya perkiraan, dengan kriteria MABIMS yang disepakati Brunei, Indonesia, Malaysia, dan Singapura.',
            actions: [['Mulai perhitungan', 1, 'btn-main'], ['Langsung ke hasil', 'hasil', '']],
        };
        case 1: return {
            title: "Cari saat ijtima'",
            text: "Ijtima' terjadi ketika Bulan dan Matahari berada pada bujur langit yang sama. Sejak saat itu umur Bulan baru mulai dihitung.",
            facts: [["Ijtima'", dateTimeWib(data.ijtima)], ['Sumber data', 'NASA JPL DE421']],
            next: 'Matahari terbenam',
        };
        case 2: return {
            title: 'Tunggu Matahari terbenam',
            text: `Hilal dicari pada petang setelah Matahari terbenam di hari ijtima'. Contoh di sini ${place}, lokasi dengan posisi hilal terbaik dari ${data.kota.length} kota.`,
            facts: [['Tanggal rukyat', longDate(data.tanggal_rukyat)], ['Matahari terbenam', sunset], ['Umur Bulan', age(best.umur)]],
            next: 'Tinggi hilal',
        };
        case 3: return {
            title: 'Ukur tinggi hilal',
            text: best.tinggi < 0
                ? 'Tinggi hilal adalah sudut Bulan dari ufuk. Nilainya negatif, artinya Bulan sudah terbenam lebih dulu daripada Matahari.'
                : 'Tinggi hilal adalah sudut antara ufuk dan Bulan saat Matahari terbenam. Makin tinggi, makin lama Bulan bertahan di langit yang mulai gelap.',
            facts: [['Tinggi hilal', deg(best.tinggi)], ['Syarat minimal', '3°'], ['Status', verdict(best.tinggi >= tinggi)]],
            next: 'Elongasi',
        };
        case 4: return {
            title: 'Ukur elongasi',
            text: 'Elongasi adalah jarak sudut Bulan dari Matahari, dihitung dari pusat Bumi. Kalau terlalu dekat, cahaya senja menutupi hilal yang tipis.',
            facts: [['Elongasi', deg(best.elongasi)], ['Syarat minimal', '6,4°'], ['Status', verdict(best.elongasi >= elongasi)]],
            next: 'Kriteria',
        };
        case 5: return {
            title: 'Bandingkan dengan MABIMS',
            text: data.lolos
                ? 'Perhitungan yang sama diulang untuk semua kota. Kedua syarat terpenuhi di satu lokasi saja sudah cukup, sehingga bulan baru dimulai keesokan harinya.'
                : 'Perhitungan yang sama diulang untuk semua kota. Kedua syarat tidak terpenuhi di lokasi mana pun, sehingga bulan berjalan digenapkan 30 hari.',
            facts: [['Memenuhi kedua syarat', `${data.jumlah_lolos} dari ${data.kota.length} kota`], ['Tinggi', verdict(best.tinggi >= tinggi)], ['Elongasi', verdict(best.elongasi >= elongasi)]],
        };
        default: return {
            title: `1 ${esc(data.bulan)} <span>${longDate(data.awal_bulan)}</span>`,
            text: `${data.lolos
                ? `Pada petang ${longDate(data.tanggal_rukyat)}, hilal memenuhi kriteria MABIMS di ${data.jumlah_lolos} dari ${data.kota.length} kota.`
                : `Pada petang ${longDate(data.tanggal_rukyat)}, hilal belum memenuhi kriteria MABIMS di kota mana pun.`} ${officialNote()}`,
            actions: [['Lihat langkah perhitungan', 1, '']],
        };
    }
}

const oldCriteriaNote = () => 'Kriteria MABIMS 3° dan 6,4° baru dipakai di Indonesia sejak 2022, jadi tanggal resmi saat itu bisa berbeda.';

// Catatan khusus bulan ini, kosong bila tidak ada.
function specialNote() {
    if (data.penetapan) {
        const same = data.penetapan === data.awal_bulan;
        return same
            ? 'Pemerintah menetapkan tanggal yang sama dalam sidang isbat.'
            : `Pemerintah menetapkan ${longDate(data.penetapan)} dalam sidang isbat.`;
    }
    if (data.sebelum_kriteria) return oldCriteriaNote();
    return data.sidang_isbat && data.awal_bulan > today
        ? 'Ini perkiraan hisab. Tanggal resminya menunggu sidang isbat Kementerian Agama.'
        : '';
}
const officialNote = () => specialNote() || 'Ini perkiraan hisab, bukan keputusan resmi.';

function renderStage() {
    const { phase } = view;
    const stage = stageText();
    const numbered = typeof phase === 'number';
    $('tahap').hidden = !numbered;
    if (numbered) $('tahap').textContent = `Langkah ${phase} dari ${STEPS}`;
    $('judul').innerHTML = stage.title;
    $('ringkasan').innerHTML = stage.text;
    $('fakta').hidden = !stage.facts;
    $('fakta').innerHTML = (stage.facts || []).map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('');
    const actions = stage.actions || [
        [stage.next ? `Lanjut: ${stage.next}` : 'Lihat hasil', phase < STEPS ? phase + 1 : 'hasil', 'btn-main'],
        ['Kembali', phase > 1 ? phase - 1 : 'awal', ''],
        ...(phase < STEPS ? [['Langsung ke hasil', 'hasil', 'btn-text']] : []),
    ];
    $('aksi').innerHTML = actions.map(([label, to, cls]) =>
        `<button type="button" class="btn ${cls}" data-to="${to}">${label}</button>`).join('');

    const compare = $('cocok');
    compare.hidden = !data.penetapan && !data.sebelum_kriteria;
    if (data.sebelum_kriteria) compare.querySelector('dd').textContent = oldCriteriaNote();
    if (data.penetapan) {
        compare.querySelector('dd').textContent = `Untuk ${data.bulan}, sidang isbat menetapkan ${longDate(data.penetapan)}. Hasil hitungan di sini ${data.penetapan === data.awal_bulan ? 'sama' : `berbeda, yaitu ${longDate(data.awal_bulan)}`}.`;
    }
}

/* ---------- Penggeser waktu ---------- */

const inSpace = () => view.phase === 1;

function renderControls() {
    $('kendali').hidden = view.phase === 'awal' && view.mode === '2d';
    $('kendali3d').hidden = view.mode === '2d';
    $('petunjuk3d').textContent = view.mode === 'angkasa' || inSpace()
        ? 'Geser gambar untuk memutar. Jarak tidak sesuai skala.' : 'Geser gambar untuk memutar. Posisi sesuai hitungan, ukuran benda diperbesar.';
    const timed = view.phase !== 'awal';
    $('waktu').hidden = !timed;
    document.querySelector('.controls-top').hidden = !timed;
    const slider = $('waktu');
    const menit = data.lintasan.menit;
    [slider.min, slider.max, slider.step] = inSpace() ? [-3, 3, 0.05] : [menit[0], menit[menit.length - 1], 0.25];
    slider.value = inSpace() ? view.days : view.minute;
    showTime();
}

function showTime() {
    let text;
    if (inSpace()) {
        const d = view.days;
        text = Math.abs(d) < 0.03 ? "Saat ijtima'" : `${num(Math.abs(d), 1)} hari ${d < 0 ? 'sebelum' : 'sesudah'} ijtima'`;
    } else {
        const best = data.terbaik;
        text = clock(new Date(best.maghrib).getTime() + view.minute * 60e3, best.utc_offset);
        if (Math.abs(view.minute) < 0.2) text += ', Matahari terbenam';
    }
    $('waktuKet').textContent = text;
    $('waktu').setAttribute('aria-valuetext', text);
}

function setTime(value) {
    if (inSpace()) view.days = value;
    else view.minute = value;
    $('waktu').value = value;
    showTime();
    drawScene();
}

function play(from, to) {
    stopPlay();
    const duration = Math.min(9000, Math.abs(to - from) * (inSpace() ? 1000 : 180));
    let began = 0;
    $('putarBtn').textContent = 'Jeda';
    const frame = (now) => {
        began ||= now;
        const t = Math.min(1, (now - began) / duration);
        setTime(from + (to - from) * t);
        if (t < 1) playing = requestAnimationFrame(frame);
        else stopPlay();
    };
    playing = requestAnimationFrame(frame);
}

function stopPlay() {
    cancelAnimationFrame(playing);
    playing = 0;
    $('putarBtn').textContent = 'Putar';
}

function togglePlay() {
    if (playing) { stopPlay(); return; }
    const min = Number($('waktu').min), max = Number($('waktu').max), now = Number($('waktu').value);
    play(now >= max - 0.1 ? min : now, max);
}

/* ---------- Adegan ---------- */

async function setMode(mode) {
    view.mode = mode;
    view.opened += 1;
    store.set('tampilan', mode);
    document.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.mode === mode));
    if (mode !== '2d' && !scene3d) {
        try {
            const module = await import('./scene3d.js');
            scene3d ||= module.createScene($('langit3d'));
        } catch (err) {
            console.error(err);
            toast('Tampilan 3D tidak bisa dimuat di perangkat ini, jadi dikembalikan ke 2D.');
            if (view.mode !== '2d') setMode('2d');
            return;
        }
    }
    if (view.mode === 'angkasa') {
        scene3d.loadSpace().catch(() => toast('Gambar permukaan Bumi gagal dimuat. Periksa koneksi, lalu pilih Angkasa lagi.'));
    }
    $('langit').hidden = view.mode !== '2d';
    $('langit3d').hidden = view.mode === '2d';
    if (data) {
        renderControls();
        drawScene();
    }
}

/* Posisi benda langit pada menit yang dipilih, diinterpolasi dari lintasan. */
function moment(minute) {
    const t = data.lintasan;
    const at = Math.min(t.menit.length - 1.001, Math.max(0, minute - t.menit[0]));
    const i = Math.floor(at), f = at - i;
    const mix = (a, b) => a + (b - a) * f;
    const pair = (list) => [mix(list[i][0], list[i + 1][0]), mix(list[i][1], list[i + 1][1])];
    const [sunAlt, sunAz] = pair(t.matahari);
    const [moonAlt, moonAz] = pair(t.bulan);
    return { sunAlt, sunAz, moonAlt, moonAz, elong: mix(t.elongasi[i], t.elongasi[i + 1]) };
}

/* Bagian adegan yang tampil di tiap tahap. */
function visible() {
    const n = view.phase === 'hasil' ? 5 : view.phase === 'awal' ? 0 : view.phase;
    return { moon: n === 0 || n >= 3, height: n >= 3, limit: n >= 3, elong: n === 4 || n === 5, names: n > 0 };
}

function layout() {
    const W = $('scene').clientWidth;
    const narrow = W < 900;
    const horizon = Math.round(narrow ? 374 : Math.min(470, Math.max(360, window.innerHeight * 0.52)));
    return { W, narrow, horizon, midX: W * (narrow ? 0.6 : 0.72) };
}

function drawScene() {
    if (!data) return;
    const box = layout();
    if (!box.W) return;
    if (view.mode !== '2d' && scene3d) {
        const now = moment(view.minute);
        const best = data.terbaik;
        const at = inSpace() ? new Date(data.ijtima).getTime() : new Date(best.maghrib).getTime() + view.minute * 60e3;
        $('scene').style.setProperty('--horizon', `${box.horizon + (box.narrow ? 30 : 0)}px`);
        scene3d.update({
            ...box, ...now, ...visible(), elongValue: now.elong,
            space: inSpace(), angle: view.days * DEG_PER_DAY, dusk: dusk(), minLimit: data.kriteria.tinggi, format: deg,
            // Kamera kembali ke posisi awal saat bulan, langkah, atau tampilan berganti.
            key: `${data.id}-${view.phase}-${view.mode}-${view.opened}-${box.W}`,
            peak: best.tinggi, realistic: view.mode === 'angkasa', at, lat: best.lat, lon: best.lon, place: best.nama,
        });
    } else if (inSpace()) {
        drawOrbit(box);
    } else {
        drawSky(box);
    }
}

const dusk = () => Math.max(0, Math.min(1, view.minute / 45));

function drawOrbit({ W, narrow, horizon }) {
    const scene = $('scene');
    scene.style.setProperty('--horizon', `${horizon}px`);
    const H = scene.clientHeight;
    const cy = narrow ? 280 : horizon * 0.62;
    const ex = W * (narrow ? 0.24 : 0.36), sx = W * (narrow ? 1.02 : 0.96);
    const orbit = Math.min((sx - ex) * 0.42, narrow ? 84 : cy - 130);
    const sunR = narrow ? 52 : 110, earthR = narrow ? 17 : 30, moonR = narrow ? 9 : 14;
    const a = view.days * DEG_PER_DAY * Math.PI / 180;
    const mx = ex + orbit * Math.cos(a), my = cy - orbit * Math.sin(a);
    const lit = (x, y, r, body) => {
        const turn = Math.atan2(cy - y, sx - x) * 180 / Math.PI;
        return `<g transform="translate(${x} ${y}) rotate(${turn})"><circle r="${r}" fill="#22314e"/><path d="M0 ${-r}A${r} ${r} 0 0 1 0 ${r}z" fill="${body}"/></g>`;
    };
    $('langit').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" font-size="14" fill="#fff" aria-label="Bulan mengitari Bumi. Saat ijtima', Bulan berada di arah yang sama dengan Matahari.">
        <path d="M${ex} ${cy}H${sx}" stroke="#ffd08a" stroke-opacity=".6" stroke-dasharray="2 6"/>
        <circle cx="${ex}" cy="${cy}" r="${orbit}" fill="none" stroke="#fff" stroke-opacity=".3"/>
        <path d="M${ex} ${cy}L${mx} ${my}" stroke="#fff6dd" stroke-opacity=".8"/>
        <circle cx="${sx}" cy="${cy}" r="${sunR}" fill="#f6bd74"/>
        ${lit(ex, cy, earthR, '#7fa6dc')}${lit(mx, my, moonR, '#fff6dd')}
        <text x="${ex}" y="${cy + earthR + 22}" text-anchor="middle">Bumi</text>
        <text x="${mx + moonR + 8}" y="${my - moonR - 4}" fill="#fff6dd">Bulan</text>
        <text x="${sx - sunR - 10}" y="${cy - 12}" text-anchor="end" fill="#ffd08a">Matahari</text>
        <text x="${W - (narrow ? 20 : 40)}" y="${horizon + 4}" text-anchor="end" fill="#cfd7e4" font-size="13">Ukuran dan jarak tidak sesuai skala</text>
    </svg>`;
}

function renderResult() {
    const best = data.terbaik;
    const { tinggi, elongasi } = data.kriteria;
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
        ...(data.sidang_isbat ? [['Penetapan pemerintah', data.penetapan ? longDate(data.penetapan) : data.awal_bulan > today ? 'Menunggu sidang isbat' : 'Belum dicatat di aplikasi ini']] : []),
    ].map(([k, v, cls = '']) => `<div class="${cls}"><dt>${k}</dt><dd>${v}</dd></div>`).join('');
    showAll = false;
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

/* Pemandangan ufuk 2D: azimut dan tinggi memakai skala derajat yang sama. */
/* Tepi kanan tulisannya sendiri, bukan kotak yang memuatnya. */
function textEnd(el) {
    const range = document.createRange();
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let end = 0;
    while (walk.nextNode()) {
        range.selectNodeContents(walk.currentNode);
        for (const rect of range.getClientRects()) end = Math.max(end, rect.right);
    }
    return end;
}

function drawSky({ W, narrow, horizon, midX }) {
    const p = data.terbaik;
    const show = visible();
    const now = moment(view.minute);
    const scene = $('scene');
    const top = narrow ? 186 : 110;
    // Skala dihitung dari saat Matahari terbenam supaya tidak berubah ketika waktu digeser.
    const wrapAz = (d) => ((d + 540) % 360) - 180;
    // Tempat untuk keterangan di samping Bulan.
    const room = (narrow ? 17 : 24) + 14 + (p.tinggi < 0 ? 150 : 90 + 60 * Math.max(0, Math.min(1, 1 - now.moonAlt)));
    const gap = wrapAz(p.azimut_bulan - p.azimut_matahari);
    const spread = Math.max(1, Math.abs(gap));
    let k = Math.min((horizon - top) / Math.max(6, p.tinggi + 0.8), narrow ? Math.min(34, (W - room - 36) / spread) : 60);
    // Di layar lebar, Bulan yang terbenam di kiri Matahari harus berada di sebelah kanan teks.
    let left = 0, shift = 0;
    if (!narrow) {
        left = Math.max(textEnd($('judul')), textEnd($('ringkasan'))) - scene.getBoundingClientRect().left + 24;
        // Geserannya dimulai sebelum Bulan menyentuh ufuk supaya tidak melompat.
        shift = p.tinggi < 0 ? 1 : Math.max(0, Math.min(1, (3 - now.moonAlt) / 3.3));
        if (gap < 0 && p.tinggi < 0) k = Math.min(k, Math.max(24, (W - 24 - left - room) / (spread + 0.83)));
    }
    const midAz = p.azimut_matahari + gap / 2;
    // Gambarnya digeser secukupnya supaya keterangan di samping Bulan tidak terpotong, juga saat waktunya digeser.
    const offset = wrapAz(now.moonAz - midAz) * k;
    if (now.moonAz >= now.sunAz) midX = Math.min(midX, W - room - offset);
    else {
        midX = Math.max(midX, room - offset);
        midX += Math.max(0, left + room - offset - midX) * shift;
    }
    const depth = show.moon ? Math.max(0, -p.tinggi * k) : 0;
    const textTop = horizon + (narrow ? Math.max(depth, 0.83 * k) - 4 : 0);
    scene.style.setProperty('--horizon', `${textTop}px`);
    const H = scene.clientHeight;

    const x = (az) => midX + wrapAz(az - midAz) * k;
    const y = (alt) => horizon - alt * k;
    const mx = x(now.moonAz), my = y(now.moonAlt);
    const sx = x(now.sunAz), sy = y(now.sunAlt);
    const r = narrow ? 17 : 24, sr = 0.83 * k;
    const tilt = Math.atan2(sy - my, sx - mx) * 180 / Math.PI;
    const side = mx < sx ? -1 : 1;
    const anchor = side < 0 ? 'end' : 'start';
    const edge = W >= 1240 ? (W - 1240) / 2 + 40 : Math.min(40, Math.max(20, W * 0.04));
    const below = now.moonAlt < 0;
    // Benda di bawah ufuk disembunyikan sebelum menabrak teks atau penggeser waktu.
    const fits = (py, size) => py + size < (narrow ? textTop + 44 : H - 130);

    // Keterangan batas pindah ke kanan bila sisi kiri sudah ditempati angka tinggi Bulan.
    const limitRight = narrow && side < 0 && Math.abs(my - y(data.kriteria.tinggi)) < 40;

    let ticks = '';
    const azAt = (px) => midAz + (px - midX) / k;
    for (let az = Math.ceil(azAt(0) / 5) * 5; az <= azAt(W); az += 5) {
        ticks += `<path d="M${x(az)} ${horizon}v7" stroke="#fff" stroke-opacity=".6"/>`;
        if (az === 270 && x(az) > 24 && x(az) < W - 24 && Math.abs(x(az) - sx) > sr + 40 && !(show.moon && p.tinggi < 0 && Math.abs(x(az) - mx) < r + 160)) {
            ticks += `<text x="${x(az)}" y="${horizon + 24}" text-anchor="middle" fill="#cfd7e4">Barat</text>`;
        }
    }
    const sunLabel = k > 40 || sx + sr + 66 > W ? `x="${sx}" text-anchor="middle"` : `x="${sx + sr + 8}"`;
    const sun = `<circle cx="${sx}" cy="${sy}" r="${sr}" fill="#ffdf9e" clip-path="url(#atasUfuk)"/>` + (fits(sy, sr) ? `
        <circle cx="${sx}" cy="${sy}" r="${sr}" fill="none" stroke="#f0b884" stroke-opacity=".7"/>
        ${now.sunAlt < -0.4 ? `<text ${sunLabel} y="${sy + 5}" fill="#f0b884" font-size="13">Matahari</text>` : ''}` : '');
    const moonSide = mx + side * (r + 14);
    const moon = show.moon && fits(my, r) ? `
        ${show.height ? `<path d="M${mx} ${my}V${horizon}" stroke="#fff6dd" stroke-opacity=".75"/>` : ''}
        <g transform="translate(${mx} ${my}) rotate(${tilt})" ${below ? 'opacity=".75"' : ''}>
            <circle r="${r}" fill="${below ? '#1a2740' : '#2a4166'}" stroke="#fff" stroke-opacity=".22"/>
            <path d="M0 ${-r}A${r} ${r} 0 0 1 0 ${r}A${r * 1.1} ${r * 1.1} 0 0 0 0 ${-r}z" fill="#fff6dd"/>
        </g>
        ${show.height ? `<text x="${moonSide}" y="${my - 2}" text-anchor="${anchor}" font-size="${narrow ? 20 : 26}" font-weight="500" fill="#fff">${deg(now.moonAlt)}</text>
        <text x="${moonSide}" y="${my + 17}" text-anchor="${anchor}" fill="#fff">${below ? 'Bulan sudah terbenam' : 'Tinggi Bulan'}</text>` : ''}` : '';
    const rim = Math.min(1, sr / Math.max(1, Math.hypot(mx - sx, my - sy)));
    // Bila keduanya hampir sejajar, keterangan ditaruh di atas garisnya, atau di bawah kalau celahnya sempit.
    const level = Math.abs(sy - my) < (narrow ? 45 : 75);
    const wide = Math.abs(sx - mx) - sr - r > 100;
    const elongSpot = !level ? `x="${(sx + mx) / 2 - side * 14}" y="${(sy + my) / 2 + 5}" text-anchor="${side < 0 ? 'start' : 'end'}"`
        : `x="${(sx + side * sr + mx - side * r) / 2}" y="${wide ? (sy + my) / 2 - 9 : Math.max(sy + sr, my + r) + 17}" text-anchor="middle"`;
    const elong = show.elong && show.moon && fits(my, r) && fits(sy, sr) ? `
        <path d="M${sx + (mx - sx) * rim} ${sy + (my - sy) * rim}L${mx} ${my}" stroke="#b9d0ff" stroke-width="1.5"/>
        <text ${elongSpot} fill="#fff" stroke="#2a3654" stroke-width="3" paint-order="stroke">Elongasi ${deg(now.elong)}</text>` : '';

    $('langit').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" font-size="14" aria-label="Langit barat di ${esc(p.nama)}. ${show.height ? `Bulan ${deg(Math.abs(now.moonAlt))} ${below ? 'di bawah' : 'di atas'} ufuk.` : 'Matahari mendekati ufuk.'}">
        <defs>
            <linearGradient id="udara" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0e1a30"/><stop offset=".45" stop-color="#2a4166"/><stop offset=".76" stop-color="#6d6c86"/><stop offset=".92" stop-color="#b98374"/><stop offset="1" stop-color="#dfa06a"/></linearGradient>
            <radialGradient id="terang"><stop offset="0" stop-color="#ffd08a" stop-opacity=".75"/><stop offset="1" stop-color="#ffd08a" stop-opacity="0"/></radialGradient>
            <linearGradient id="laut" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#28344c"/><stop offset=".35" stop-color="#131e34"/><stop offset="1" stop-color="#0b1424"/></linearGradient>
            <clipPath id="atasUfuk"><rect width="${W}" height="${horizon}"/></clipPath>
        </defs>
        <rect width="${W}" height="${horizon}" fill="url(#udara)"/>
        <ellipse cx="${sx}" cy="${horizon}" rx="${W * 0.42}" ry="${horizon * 0.3}" fill="url(#terang)" clip-path="url(#atasUfuk)"/>
        <rect width="${W}" height="${horizon}" fill="#0b1424" opacity="${dusk() * 0.6}"/>
        <rect y="${horizon}" width="${W}" height="${H - horizon}" fill="url(#laut)"/>
        ${show.limit ? `<path d="M0 ${y(data.kriteria.tinggi)}H${W}" stroke="#fff" stroke-opacity=".55" stroke-dasharray="2 6"/>
        <text x="${limitRight ? W - edge : edge}" y="${y(data.kriteria.tinggi) - 9}" text-anchor="${limitRight ? 'end' : 'start'}" fill="#fff">Batas tinggi 3°</text>` : ''}
        ${ticks}${sun}${elong}${moon}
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
        tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>', maxZoom: 19,
        }).on('tileerror', () => { tilesFailed = true; }).addTo(map);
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
        : '<li class="empty">Belum ada riwayat. Pilih bulan di halaman <a href="/" data-nav-link>Analisis</a> dan hasilnya tersimpan di sini.</li>';
}

function removeHistory(keep, message) {
    const before = readHistory();
    writeHistory(before.filter(keep));
    renderHistory();
    toast(message, () => { writeHistory(before); renderHistory(); });
}

/* ---------- Laporan ---------- */

const SITE = 'hilal-checker.riyandimhmdr.my.id';
const reportText = () => [summary(), specialNote()].filter(Boolean).join(' ');

function reportRows() {
    const b = data.terbaik;
    return [
        ["Ijtima'", dateTimeWib(data.ijtima)],
        ['Tanggal rukyat', longDate(data.tanggal_rukyat)],
        ['Lokasi terbaik', b.nama],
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
        reportText(), '',
        '_Hasil hisab, bukan keputusan resmi. Data: NASA JPL DE421. Kriteria MABIMS: tinggi 3°, elongasi 6,4°._',
        `https://${SITE}`,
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

/* Warna laporan PDF. Bentuknya tetap terbaca bila dicetak hitam putih. */
const INK = [16, 38, 45], MUTED = [75, 98, 106], RULE = [211, 222, 225], NAVY = [14, 26, 48], AMBER = [201, 122, 52];

function pdfPen(doc) {
    return {
        // Font bawaan jsPDF tidak punya tanda minus Unicode.
        write: (text, x, y, opt) => doc.text(typeof text === 'string' ? text.replace(/−/g, '-').replace(/\u00a0/g, ' ') : text, x, y, opt),
        font(size, style = 'normal', color = INK) {
            doc.setFont('helvetica', style);
            doc.setFontSize(size);
            doc.setTextColor(...color);
        },
        stroke(color, width = 0.2, dash = []) {
            doc.setDrawColor(...color);
            doc.setLineWidth(width);
            doc.setLineDashPattern(dash, 0);
        },
    };
}

/* Langit barat di lokasi terbaik saat Matahari terbenam. Azimut dan tinggi memakai skala yang sama. */
function pdfSky(doc, { x, y, w, h }) {
    const { write, font, stroke } = pdfPen(doc);
    const p = data.terbaik;
    const sunAlt = data.lintasan.matahari[data.lintasan.menit.indexOf(0)][0];
    const gap = ((p.azimut_bulan - p.azimut_matahari + 540) % 360) - 180;
    const top = Math.max(data.kriteria.tinggi, p.tinggi) + 1.4;
    const bottom = Math.min(sunAlt - 1.3, p.tinggi - 1.4);
    const k = Math.min(h / (top - bottom), (w - 48) / Math.max(1, Math.abs(gap)));
    const horizon = y + h * top / (top - bottom);
    const mid = x + w / 2;
    const sx = mid - gap / 2 * k, sy = horizon - sunAlt * k;
    const mx = mid + gap / 2 * k, my = horizon - p.tinggi * k;
    const apart = Math.hypot(mx - sx, my - sy);
    const sunR = Math.min(0.83 * k, 4.5), moonR = Math.min(3.4, apart * 0.4);
    const side = gap < 0 ? -1 : 1;
    const limit = horizon - data.kriteria.tinggi * k;

    doc.setFillColor(238, 242, 244);
    doc.rect(x, horizon, w, y + h - horizon, 'F');
    stroke(MUTED, 0.3);
    doc.line(x, horizon, x + w, horizon);
    stroke(MUTED, 0.25, [1.2, 1.2]);
    doc.line(x, limit, x + w, limit);
    font(7.5, 'normal', MUTED);
    // Teks garis ditaruh di sisi Matahari, karena angka tinggi hilal ada di sisi Bulan.
    const edge = side < 0 ? x + w - 1 : x + 1, align = { align: side < 0 ? 'right' : 'left' };
    write('Batas tinggi 3°', edge, limit - 1.2, align);
    write('Ufuk barat', edge, horizon - 1.2, align);

    stroke(INK, 0.25);
    doc.line(mx, my, mx, horizon);
    stroke(AMBER, 0.35);
    doc.line(sx, sy, mx, my);
    doc.setFillColor(250, 214, 160);
    doc.circle(sx, sy, sunR, 'FD');

    stroke(NAVY, 0.2);
    doc.setFillColor(...NAVY);
    doc.circle(mx, my, moonR, 'FD');
    // Sabit menghadap Matahari dan dibuat lebih tebal dari aslinya supaya terlihat.
    const turn = Math.atan2(sy - my, sx - mx);
    const arc = [];
    for (let i = -12; i <= 12; i += 1) arc.push([Math.cos(i * Math.PI / 24), Math.sin(i * Math.PI / 24)]);
    const rim = [...arc, ...arc.slice().reverse().map(([a, b]) => [a * 0.6, b])]
        .map(([a, b]) => [mx + moonR * 0.94 * (a * Math.cos(turn) - b * Math.sin(turn)), my + moonR * 0.94 * (a * Math.sin(turn) + b * Math.cos(turn))]);
    doc.setFillColor(255, 246, 221);
    doc.lines(rim.slice(1).map(([a, b], i) => [a - rim[i][0], b - rim[i][1]]), rim[0][0], rim[0][1], [1, 1], 'F', true);

    const outer = { align: side < 0 ? 'right' : 'left' };
    const label = mx + side * (moonR + 2);
    if (Math.abs(my - limit) < 7) {
        // Garis batas diputus di belakang angka supaya tetap terbaca.
        doc.setFillColor(255, 255, 255);
        doc.rect(side < 0 ? label - 16 : label - 1, my - 4, 17, 8.4, 'F');
    }
    font(11, 'bold');
    write(deg(p.tinggi), label, my, outer);
    font(7.5, 'normal', MUTED);
    write(p.tinggi < 0 ? 'Di bawah ufuk' : 'Tinggi hilal', label, my + 3.6, outer);
    font(7.5, 'normal', INK);
    const inner = { align: side < 0 ? 'left' : 'right' };
    write('Matahari', sx - side * (sunR + 1.5), sy + 1, inner);
    if (Math.abs(sy - my) > 24) {
        // Digeser menjauh dari garis batas supaya angkanya tidak tercoret.
        const half = (sy + my) / 2;
        const ly = Math.abs(half - limit) < 5 ? limit + 5 : half;
        write(`Elongasi ${deg(p.elongasi)}`, sx + (mx - sx) * (sy - ly) / (sy - my) - side * 2.5, ly + (my > sy ? 3 : 0), inner);
    }
}

/* Semua lokasi sebagai titik elongasi dan tinggi, dengan kedua syarat sebagai garis batas. */
function pdfChart(doc, { x, y, w, h }) {
    const { write, font, stroke } = pdfPen(doc);
    const { tinggi, elongasi } = data.kriteria;
    const range = (values, limit) => [Math.floor(Math.min(...values, limit) - 0.6), Math.ceil(Math.max(...values, limit) + 0.6)];
    // Area yang memenuhi syarat selalu diberi ruang, juga saat semua titik jauh di luarnya.
    const [eMin, eMax] = range(data.kota.map((r) => r.elongasi), elongasi);
    const e0 = Math.max(0, eMin);
    const [t0, tMax] = range(data.kota.map((r) => r.tinggi), tinggi);
    const e1 = Math.max(eMax, Math.ceil(elongasi + (elongasi - e0) * 0.6));
    const t1 = Math.max(tMax, Math.ceil(tinggi + (tinggi - t0) * 0.2));
    const left = x + 7, right = x + w - 1.5, top = y + 4, bottom = y + h - 13;
    const px = (e) => left + (e - e0) / (e1 - e0) * (right - left);
    const py = (t) => bottom - (t - t0) / (t1 - t0) * (bottom - top);

    doc.setFillColor(226, 238, 232);
    doc.rect(px(elongasi), top, right - px(elongasi), py(tinggi) - top, 'F');
    font(7.5, 'normal', MUTED);
    write('Tinggi hilal (°)', x, y + 1.5);
    write('Elongasi (°)', right, bottom + 7.5, { align: 'right' });
    stroke(RULE, 0.2);
    for (let t = t0; t <= t1; t += t1 - t0 > 9 ? 2 : 1) {
        doc.line(left, py(t), right, py(t));
        write(String(t), left - 1.5, py(t) + 1, { align: 'right' });
    }
    for (let e = e0; e <= e1; e += e1 - e0 > 9 ? 2 : 1) {
        doc.line(px(e), top, px(e), bottom);
        write(String(e), px(e), bottom + 3.6, { align: 'center' });
    }
    stroke(INK, 0.35, [1.4, 1]);
    doc.line(left, py(tinggi), right, py(tinggi));
    doc.line(px(elongasi), top, px(elongasi), bottom);
    font(7.5, 'bold');
    // Ditaruh di sudut bawah areanya, atau di atas bila ada titik di sana.
    const crowded = data.kota.some((r) => px(r.elongasi) > right - 26 && Math.abs(py(r.tinggi) - py(tinggi) + 3) < 5);
    write('Memenuhi syarat', right - 1.5, crowded ? top + 3.4 : py(tinggi) - 1.8, { align: 'right' });

    const dot = (cx, cy, pass) => {
        stroke(pass ? NAVY : AMBER, 0.3);
        doc.setFillColor(...(pass ? NAVY : [255, 255, 255]));
        doc.circle(cx, cy, 0.85, 'FD');
    };
    data.kota.forEach((r) => dot(px(r.elongasi), py(r.tinggi), r.lolos));
    const key = y + h - 1;
    font(7.5, 'normal', INK);
    dot(left + 1, key - 1, true);
    write(`Memenuhi: ${data.jumlah_lolos}`, left + 3.5, key);
    dot(left + 27, key - 1, false);
    write(`Belum: ${data.kota.length - data.jumlah_lolos}`, left + 29.5, key);
}

function buildPdf(doc) {
    const { write, font, stroke } = pdfPen(doc);
    doc.setFillColor(...NAVY);
    doc.rect(0, 0, 210, 32, 'F');
    font(18, 'bold', [255, 255, 255]);
    write('Hilal Checker', 20, 16);
    font(10, 'normal', [255, 255, 255]);
    write('Laporan hisab visibilitas hilal', 20, 23);
    doc.textWithLink(SITE, 190, 23, { align: 'right', url: `https://${SITE}` });

    font(15, 'bold');
    const title = doc.splitTextToSize(headline().replace(/\u00a0/g, ' '), 170);
    write(title, 20, 47);
    let y = 47 + title.length * 7;
    font(10.5, 'normal', MUTED);
    const lead = doc.splitTextToSize(reportText(), 170);
    write(lead, 20, y);
    y += lead.length * 5 + 7;

    // Kolom kiri berisi angka, kolom kanan gambar dari angka yang sama.
    const heading = (text, x, note) => {
        font(11, 'bold');
        write(text, x, y);
        font(8, 'normal', MUTED);
        write(note, x, y + 4.5);
    };
    const best = data.terbaik;
    heading('Rincian lokasi terbaik', 20, best.nama);
    heading('Posisi hilal', 110, `Saat Matahari terbenam, ${clock(best.maghrib, best.utc_offset)}`);
    y += 8;
    pdfSky(doc, { x: 110, y, w: 80, h: 68 });
    stroke(RULE);
    y += 4;
    reportRows().filter(([k]) => k !== 'Lokasi terbaik').forEach(([k, v]) => {
        font(9.5, 'normal', MUTED);
        write(k, 20, y);
        font(9.5, 'bold');
        write(v, 100, y, { align: 'right' });
        doc.line(20, y + 2.8, 100, y + 2.8);
        y += 8.3;
    });

    y += 8;
    heading('Sepuluh lokasi teratas', 20, 'Menurut kriteria, lalu tinggi hilal');
    heading(`${data.kota.length} lokasi terhadap syarat MABIMS`, 110, 'Satu titik untuk satu lokasi');
    y += 10;
    pdfChart(doc, { x: 110, y: y - 1, w: 80, h: 76 });
    const columns = [20, 47, 56.5, 69.5, 100];
    const line = (cells, style) => {
        font(8, style);
        cells.forEach((c, i) => write(c, columns[i], y, i === 4 ? { align: 'right' } : undefined));
        stroke(RULE);
        doc.line(20, y + 2.2, 100, y + 2.2);
        y += 6.8;
    };
    line(['Lokasi', 'Tinggi', 'Elongasi', 'Maghrib', 'Kriteria'], 'bold');
    data.kota.slice(0, 10).forEach((r) => line(
        [r.nama, deg(r.tinggi), deg(r.elongasi), clock(r.maghrib, r.utc_offset), r.lolos ? 'Memenuhi' : 'Belum'], 'normal'));

    font(8, 'normal', MUTED);
    write('Hasil hisab, bukan keputusan resmi. Data: NASA JPL DE421. Kriteria MABIMS: tinggi 3°, elongasi 6,4°.', 20, 278);
    write('Ukuran Bulan dan Matahari di gambar diperbesar.', 20, 282);
    const printed = new Date().toLocaleString('id-ID', { timeZone: WIB, dateStyle: 'long', timeStyle: 'short' });
    write(`Dicetak ${printed} WIB. © 2026 Riyandi Muhamad Rizki`, 20, 286);
    return doc;
}

/* ---------- Mulai ---------- */

window.addEventListener('hashchange', route);
window.addEventListener('popstate', route);
document.addEventListener('click', (e) => {
    const link = e.target.closest('[data-nav], [data-nav-link]');
    if (!link || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    go(link.pathname);
});
$('themeBtn').addEventListener('click', toggleTheme);
['pilihBulan', 'pilihTahun'].forEach((id) => $(id).addEventListener('change', () => analyse(toId(picked()))));
$('terdekatBtn').addEventListener('click', () => {
    analyse(nearestId);
    $('pilihBulan').focus();
});
$('prevBtn').addEventListener('click', () => step(-1));
$('nextBtn').addEventListener('click', () => step(1));
let resizeTimer;
window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { drawScene(); }, 120);
});
window.addEventListener('offline', goOffline);
window.addEventListener('online', goOnline);
if (!navigator.onLine) goOffline();
$('aksi').addEventListener('click', (e) => {
    const to = e.target.dataset.to;
    if (to) setPhase(Number(to) || to);
});
document.querySelector('.modes').addEventListener('click', (e) => {
    if (e.target.dataset.mode) setMode(e.target.dataset.mode);
});
$('kendali3d').addEventListener('click', (e) => {
    if (e.target.dataset.zoom && scene3d) scene3d.zoom(Number(e.target.dataset.zoom));
    if (e.target.id === 'resetBtn' && scene3d) scene3d.reset();
});
$('waktu').addEventListener('input', (e) => { stopPlay(); setTime(Number(e.target.value)); });
$('putarBtn').addEventListener('click', togglePlay);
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
        view.phase = 'hasil';
        go(monthPath);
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
