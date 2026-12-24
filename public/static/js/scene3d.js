import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildSpace as buildReal, EARTH_R, MOON_R, SUN_R } from './angkasa.js';

const RAD = Math.PI / 180;
const R = 30; // jari-jari kubah langit; pengamat di titik pusat
const ARC = 28;
const MOON_SCALE = 0.85;
const MOON_DISC = MOON_SCALE * 110 / 256; // jari-jari piringan Bulan di dalam teksturnya
const BACK = 20; // jarak kamera di belakang pengamat

const COLOR = { moon: 0xfff6dd, sun: 0xffc77d, elong: 0xb9d0ff, line: 0xffffff };

/* X = timur, Y = atas, Z = selatan. */
function direction(alt, az, radius = R) {
    const c = Math.cos(alt * RAD);
    return new THREE.Vector3(Math.sin(az * RAD) * c, Math.sin(alt * RAD), -Math.cos(az * RAD) * c).multiplyScalar(radius);
}

function crescentTexture() {
    const size = 256, r = 110;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const c = canvas.getContext('2d');
    c.translate(size / 2, size / 2);
    c.beginPath();
    c.arc(0, 0, r, 0, Math.PI * 2);
    c.fillStyle = '#2a4166';
    c.fill();
    c.strokeStyle = 'rgba(255,255,255,.35)';
    c.lineWidth = 2;
    c.stroke();
    // Sisi terang menghadap +x; sprite lalu diputar ke arah Matahari.
    c.beginPath();
    c.arc(0, 0, r, -Math.PI / 2, Math.PI / 2);
    c.ellipse(0, 0, r * 0.62, r, 0, Math.PI / 2, -Math.PI / 2, true);
    c.fillStyle = '#fff6dd';
    c.fill();
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
}

function lineMaterial(color, opacity) {
    return new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
}

function circle(points, material) {
    return new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), material);
}

/* Juring dari pengamat ke dua arah, supaya sudutnya terlihat sebagai bidang. */
class Wedge {
    constructor(color) {
        this.group = new THREE.Group();
        this.positions = new Float32Array((ARC + 2) * 3);
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
        const index = [];
        for (let i = 1; i <= ARC; i++) index.push(0, i, i + 1);
        geometry.setIndex(index);
        this.fill = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
            color, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false,
        }));
        this.edge = new THREE.LineLoop(geometry.clone(), lineMaterial(color, 0.9));
        this.edge.geometry.setIndex(null);
        this.edge.geometry.setAttribute('position', geometry.getAttribute('position'));
        this.fill.frustumCulled = this.edge.frustumCulled = false;
        this.group.add(this.fill, this.edge);
    }

    set(from, to) {
        const a = from.clone().normalize();
        const turn = new THREE.Quaternion().setFromUnitVectors(a, to.clone().normalize());
        const step = new THREE.Quaternion();
        for (let i = 0; i <= ARC; i++) {
            step.identity().slerp(turn, i / ARC);
            a.copy(from).applyQuaternion(step).toArray(this.positions, (i + 1) * 3);
        }
        this.fill.geometry.getAttribute('position').needsUpdate = true;
    }
}

function skyDome() {
    const material = new THREE.ShaderMaterial({
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
        uniforms: { sunDir: { value: new THREE.Vector3(-1, 0, 0) }, dusk: { value: 0 } },
        vertexShader: `varying vec3 dir;
            void main() { dir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `varying vec3 dir; uniform vec3 sunDir; uniform float dusk;
            void main() {
                float up = asin(clamp(dir.y, 0.0, 1.0)) / 1.5708;
                // Warna dipadatkan ke beberapa derajat di atas ufuk, seperti adegan 2D.
                float h = min(up * 4.5, 1.0);
                vec3 top = vec3(.055, .102, .188), mid = vec3(.165, .255, .40), low = vec3(.43, .42, .53), rim = vec3(.87, .63, .42);
                vec3 c = mix(rim, low, smoothstep(0.0, .10, h));
                c = mix(c, mid, smoothstep(.06, .28, h));
                c = mix(c, top, smoothstep(.22, .75, h));
                float west = max(0.0, dot(normalize(dir.xz + 1e-4), normalize(sunDir.xz)));
                c = mix(mix(mid, top, smoothstep(0.0, .6, h)), c, .25 + .75 * pow(west, 1.5));
                c += vec3(1.0, .72, .38) * .16 * pow(west, 14.0) * (1.0 - smoothstep(0.0, .16, h));
                c = mix(c, vec3(.043, .078, .141), dusk * .6);
                gl_FragColor = vec4(c, 1.0 - smoothstep(.45, .85, up));
            }`,
    });
    return new THREE.Mesh(new THREE.SphereGeometry(R * 1.02, 64, 32, 0, Math.PI * 2, 0, Math.PI / 2), material);
}

function buildHorizon() {
    const group = new THREE.Group();
    const dome = skyDome();
    dome.renderOrder = -2;

    const sea = new THREE.Mesh(
        new THREE.CircleGeometry(R, 96).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: 0x16223a, transparent: true, opacity: 0.74, side: THREE.DoubleSide, depthWrite: false }));
    sea.renderOrder = -1;

    const ring = [], ticks = [];
    for (let az = 0; az <= 360; az += 2) ring.push(direction(0, az));
    for (let az = 0; az < 360; az += 10) ticks.push(direction(0, az), direction(0, az, R * (az % 90 ? 0.97 : 0.93)));
    const tickLines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(ticks), lineMaterial(COLOR.line, 0.55));

    const observer = new THREE.Mesh(new THREE.SphereGeometry(0.085, 24, 16), new THREE.MeshBasicMaterial({ color: COLOR.line }));

    const limit = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({
        color: COLOR.line, transparent: true, opacity: 0.7, dashSize: 0.3, gapSize: 0.4,
    }));
    const sunBall = new THREE.Mesh(new THREE.SphereGeometry(R * 0.83 * RAD, 32, 24), new THREE.MeshBasicMaterial({ color: COLOR.sun }));
    const moonBall = new THREE.Sprite(new THREE.SpriteMaterial({ map: crescentTexture(), depthTest: false }));
    moonBall.scale.setScalar(MOON_SCALE);
    moonBall.renderOrder = 3;

    const height = new Wedge(COLOR.moon);
    const elong = new Wedge(COLOR.elong);
    group.add(dome, sea, circle(ring, lineMaterial(COLOR.line, 0.7)), tickLines, observer, limit, sunBall, moonBall, height.group, elong.group);
    return { group, dome, limit, observer, sunBall, moonBall, height, elong };
}

const ORBIT = 7;
const SUN_X = 17;

function buildSpace() {
    const group = new THREE.Group();
    const light = new THREE.DirectionalLight(0xffffff, 3.2);
    light.position.set(SUN_X, 0, 0);
    group.add(light, new THREE.AmbientLight(0x8fa6d0, 0.35));

    const earth = new THREE.Mesh(new THREE.SphereGeometry(1.7, 48, 32), new THREE.MeshStandardMaterial({ color: 0x5d8bd0, roughness: 0.9 }));
    const grid = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.SphereGeometry(1.71, 18, 12), 1), lineMaterial(COLOR.line, 0.16));
    const moonBall = new THREE.Mesh(new THREE.SphereGeometry(0.55, 32, 24), new THREE.MeshStandardMaterial({ color: COLOR.moon, roughness: 1 }));
    const sunBall = new THREE.Mesh(new THREE.SphereGeometry(2.2, 48, 32), new THREE.MeshBasicMaterial({ color: COLOR.sun }));
    sunBall.position.x = SUN_X;

    const orbit = [];
    for (let a = 0; a <= 360; a += 3) orbit.push(new THREE.Vector3(Math.cos(a * RAD) * ORBIT, 0, -Math.sin(a * RAD) * ORBIT));
    const axis = circle([new THREE.Vector3(), new THREE.Vector3(SUN_X, 0, 0)], lineMaterial(COLOR.sun, 0.7));
    const wedge = new Wedge(COLOR.moon);
    group.add(earth, grid, moonBall, sunBall, circle(orbit, lineMaterial(COLOR.line, 0.45)), axis, wedge.group);
    return { group, earth, moonBall, sunBall, wedge };
}

export function createScene(host) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    const canvas = renderer.domElement;
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'img');
    host.append(canvas);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 400);
    const horizon = buildHorizon();
    const space = buildSpace();
    const real = buildReal(Wedge);
    const night = new THREE.Color(0x04060c);
    scene.add(horizon.group, space.group, real.group);

    const controls = new OrbitControls(camera, canvas);
    controls.enableZoom = false;
    controls.enablePan = false;
    controls.addEventListener('change', render);
    // Geseran vertikal di layar sentuh tetap menggulir halaman.
    canvas.style.touchAction = 'pan-y';

    const tags = {};
    let model = null;
    let key = '';
    let width = 0, height = 0;
    let userZoom = 1;

    const boxes = [];

    /* Menaruh label di titik layar. Label dengan shy = true mengalah bila tempatnya sudah terisi. */
    function put(name, x, y, html, side = 1, gap = 26, shy = false) {
        const el = tags[name] ||= Object.assign(document.createElement('div'), { className: 'tag' });
        if (!el.parentNode) host.append(el);
        el.style.display = '';
        if (el.innerHTML !== html) el.innerHTML = html;
        const w = el.offsetWidth, h = el.offsetHeight;
        const wanted = side === 0 ? x - w / 2 : side < 0 ? x - w - gap : x + gap;
        // Label ditahan supaya tidak terpotong tepi layar.
        const left = Math.max(8, Math.min(width - w - 8, wanted));
        const box = [left, y - h / 2, left + w, y + h / 2];
        if (shy && boxes.some((b) => box[0] < b[2] + 6 && box[2] > b[0] - 6 && box[1] < b[3] && box[3] > b[1])) return;
        boxes.push(box);
        el.style.textAlign = side < 0 ? 'right' : '';
        el.style.transform = `translate(${left}px, ${y}px) translateY(-50%)`;
        used.add(name);
    }

    function toScreen(position) {
        const p = position.clone().project(camera);
        return { x: (p.x + 1) / 2 * width, y: (1 - p.y) / 2 * height, front: p.z < 1 };
    }

    function tag(name, position, html, side = 1, dy = 0, gap = 26, shy = false) {
        const { x, y, front } = toScreen(position);
        if (front && x > 4 && x < width - 4 && y + dy > 70 && y + dy < height - 4) put(name, x, y + dy, html, side, gap, shy);
    }

    /* Nama tempat ditaruh di luar bola Bumi, dihubungkan garis ke titiknya. */
    function tagPlace(html) {
        const pin = toScreen(real.pin.position), earth = toScreen(real.earth.position);
        const edge = screenRadius(real.earth, EARTH_R) * 1.08 + 8;
        const right = earth.x + edge;
        const beside = right + 165 < width;
        const top = earth.y - edge - 20;
        if (beside) put('pengamat', right, pin.y, html, 1, 8);
        else put('pengamat', pin.x, top, html, 0);
        const line = tags.garis ||= Object.assign(document.createElement('div'), { className: 'leader' });
        if (!line.parentNode) host.append(line);
        line.style.display = '';
        line.style.width = beside ? `${Math.max(0, right - pin.x)}px` : '1px';
        line.style.height = beside ? '1px' : `${Math.max(0, pin.y - top - 20)}px`;
        line.style.transform = `translate(${pin.x}px, ${beside ? pin.y : top + 20}px)`;
        used.add('garis');
    }
    let used = new Set();

    function screenRadius(body, radius) {
        const distance = camera.position.distanceTo(body.position);
        return radius / (distance * Math.tan(camera.fov * RAD / 2)) * height / 2 * camera.zoom;
    }

    const centerY = () => (model.narrow ? 320 : model.horizon * 0.78);

    /* Piksel per satuan di Angkasa: Matahari, Bumi, dan nama tempat harus muat berjajar. */
    const spaceScale = () => Math.min(host.clientHeight / 15.3, (host.clientWidth - 185) / 21);

    /* Skala adegan ufuk: seperti versi 2D, hilal selalu muat di atas ufuk. */
    function pixelsPerRadian() {
        const room = centerY() - (model.narrow ? 200 : 130);
        return room / (Math.max(6, model.peak + 0.8, model.narrow ? -model.peak * 1.55 : 0) * RAD * R / (R + BACK));
    }

    function resetCamera() {
        userZoom = 1;
        controls.rotateSpeed = 1;
        controls.minAzimuthAngle = -Infinity;
        controls.maxAzimuthAngle = Infinity;
        if (model.realistic) {
            // Dilihat dari sisi senja, supaya tempat pengamat menghadap kamera.
            // Di layar sempit kamera mundur sampai Matahari dan Bumi sama-sama muat.
            controls.target.set(model.narrow ? 8.2 : 6, 0, 0);
            const far = 25 / (2 * Math.tan(camera.fov * RAD / 2) * host.clientWidth / host.clientHeight);
            const wide = host.clientHeight / (2 * Math.tan(camera.fov * RAD / 2) * spaceScale());
            camera.position.set(model.narrow ? 7 : 1.5, model.narrow ? far * 0.12 : wide * 0.16, model.narrow ? -far : -wide);
            controls.minPolarAngle = 0.15;
            controls.maxPolarAngle = Math.PI - 0.15;
        } else if (model.space) {
            controls.target.set(6, 0, 0);
            camera.position.set(6, model.narrow ? 40 : 16, model.narrow ? 108 : 36);
            controls.minPolarAngle = 0.15;
            controls.maxPolarAngle = Math.PI - 0.15;
        } else {
            // Kamera di belakang pengamat, menghadap titik ufuk di antara Matahari dan Bulan.
            const az = (model.sunAz + model.moonAz) / 2;
            const drop = (model.narrow ? 75 : 205) / pixelsPerRadian();
            controls.target.copy(direction(0, az));
            camera.position.copy(direction(0, az + 180, BACK)).setY(drop / (1 / BACK - 1 / (R + BACK)));
            // Sudut hilal hanya beberapa derajat, jadi putaran dibatasi supaya tetap terbaca.
            const swing = (model.narrow ? 6 : 10) * RAD;
            controls.rotateSpeed = 0.12;
            controls.minPolarAngle = Math.PI / 2 - (model.narrow ? 3 : 4) * RAD;
            controls.maxPolarAngle = Math.PI / 2 - 0.004;
            const facing = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target)).theta;
            controls.minAzimuthAngle = facing - swing;
            controls.maxAzimuthAngle = facing + swing;
        }
        controls.update();
    }

    function resize() {
        const w = host.clientWidth, h = host.clientHeight;
        if (!w || !h) return;
        if (w !== width || h !== height) {
            width = w;
            height = h;
            renderer.setSize(w, h, false);
            camera.aspect = w / h;
        }
        // Pusat pandangan digeser ke bagian langit, menjauh dari teks.
        const orbiting = model.space || model.realistic;
        camera.fov = orbiting ? 34 : 2 * Math.atan(h / 2 / pixelsPerRadian()) / RAD;
        const cx = model.realistic && !model.narrow ? Math.min(w * 0.55, w - 175 - 8.5 * spaceScale()) : orbiting ? w * (model.narrow ? 0.5 : 0.55) : model.narrow ? w / 2 : w * 0.68;
        const cy = !orbiting ? centerY() : model.narrow ? 270 : model.horizon * 0.62;
        camera.setViewOffset(w, h, w / 2 - cx, h / 2 - cy, w, h);
        camera.updateProjectionMatrix();
    }

    /* Saat adegan ufuk diputar, pandangan melebar supaya pengamat tidak keluar layar. */
    function fitObserver() {
        if (model.space || model.realistic) return 1;
        const p = new THREE.Vector3().applyMatrix4(camera.matrixWorldInverse);
        const scale = pixelsPerRadian() / Math.max(0.1, -p.z);
        // Di layar lebar, sisi kiri berisi teks.
        const sideRoom = model.narrow ? width / 2 - 50 : p.x > 0 ? width * 0.32 - 90 : Math.max(120, width * 0.68 - 780);
        const downRoom = model.narrow ? 76 : 207;
        return Math.min(1, sideRoom / Math.abs(p.x * scale), downRoom / Math.abs(p.y * scale));
    }

    /* Saat pandangan melebar, Bulan dan Matahari tidak ikut mengecil sampai sabitnya hilang.
       Keduanya juga tidak boleh sampai bersentuhan, jadi dibatasi oleh jaraknya di layar. */
    function keepReadable(distance) {
        const size = 2 * screenRadius(horizon.moonBall, MOON_DISC);
        const target = Math.max(18, Math.min(model.narrow ? 26 : 40, distance * 0.45));
        const grow = Math.max(1, target / size);
        horizon.moonBall.scale.setScalar(MOON_SCALE * grow);
        horizon.sunBall.scale.setScalar(grow);
    }

    function render() {
        if (!model || !width) return;
        used = new Set();
        boxes.length = 0;
        camera.updateMatrixWorld();
        camera.zoom = userZoom * fitObserver();
        camera.updateProjectionMatrix();
        if (model.realistic) {
            const height = model.height ? `, tinggi ${model.format(model.moonAlt)}` : '';
            tag('surya', real.sunBall.position, 'Matahari', 0, screenRadius(real.sunBall, SUN_R) * 1.05 + 16);
            tag('bulan', real.moonBall.position, `Bulan${height}`, 0, -screenRadius(real.moonBall, MOON_R) - 18);
            tag('bumi', real.earth.position, 'Bumi', 0, screenRadius(real.earth, EARTH_R) * 1.08 + 16);
            const pin = real.pin.position;
            // Label tempat hanya tampil kalau sisinya menghadap kamera.
            if (pin.dot(camera.position.clone().sub(pin)) > 0) tagPlace(`${model.place}<br>Hilal terbaik bulan ini`);
            if (model.elong && !model.space) tag('elong', real.moonBall.position, `Elongasi ${model.format(model.elongValue)}`, 0, screenRadius(real.moonBall, MOON_R) + 18);
        } else if (model.space) {
            tag('bumi', space.earth.position, 'Bumi', 0, screenRadius(space.earth, 1.7) + 14);
            tag('bulan', space.moonBall.position, 'Bulan', 0, -screenRadius(space.moonBall, 0.55) - 14);
            tag('surya', space.sunBall.position, 'Matahari', 0, screenRadius(space.sunBall, 2.2) + 14);
        } else {
            const sun = horizon.sunBall.position, moon = horizon.moonBall.position;
            const a = sun.clone().project(camera), b = moon.clone().project(camera);
            horizon.moonBall.material.rotation = Math.atan2(a.y - b.y, (a.x - b.x) * camera.aspect);
            const side = b.x < a.x ? -1 : 1;
            keepReadable(Math.hypot((a.x - b.x) * width, (a.y - b.y) * height) / 2);
            const sunGap = screenRadius(horizon.sunBall, R * 0.83 * RAD) * horizon.sunBall.scale.x + 10;
            const moonGap = screenRadius(horizon.moonBall, MOON_DISC) * horizon.sunBall.scale.x + 10;
            if (horizon.sunBall.visible) tag('surya', sun, 'Matahari', -side, 4, sunGap);
            if (model.moon && !model.height) tag('bulan', moon, 'Bulan', side, 0, moonGap);
            if (model.height && horizon.moonBall.visible) {
                tag('bulan', moon, `<b>${model.format(model.moonAlt)}</b>${model.moonAlt < 0 ? 'Bulan sudah terbenam' : 'Tinggi Bulan'}`, side, -6, moonGap);
            }
            if (model.elong && horizon.elong.group.visible) {
                // Di tengah garis bila cukup longgar, selain itu di bawah label Matahari.
                const roomy = Math.abs(a.y - b.y) / 2 * height > 90;
                tag('elong', roomy ? sun.clone().add(moon).multiplyScalar(0.5) : sun, `Elongasi ${model.format(model.elongValue)}`, -side, roomy ? 0 : 40);
            }
            if (model.limit) tag('batas', direction(model.minLimit, model.sunAz - side * (model.narrow ? 6 : 8)), 'Batas tinggi 3°', 0, -20, 0, true);
            tag('pengamat', horizon.observer.position, 'Pengamat', 0, screenRadius(horizon.observer, 0.085) + 16, 0, true);
            [['Barat', 270], ['Utara', 0], ['Timur', 90], ['Selatan', 180]].forEach(([name, az]) => {
                tag(name, direction(0, az, R * 0.88), name, 0, 10, 0, true);
            });
        }
        Object.entries(tags).forEach(([name, el]) => { if (!used.has(name)) el.style.display = 'none'; });
        renderer.render(scene, camera);
    }

    function update(next) {
        model = next;
        horizon.group.visible = !model.space && !model.realistic;
        space.group.visible = model.space && !model.realistic;
        real.group.visible = model.realistic;
        scene.background = model.realistic ? night : null;
        host.classList.toggle('space', model.realistic);
        if (model.realistic) {
            real.update(model);
            canvas.setAttribute('aria-label', `Bumi, Bulan, dan Matahari dilihat dari luar angkasa. ${model.place} ditandai titik putih.`);
        } else if (model.space) {
            const moon = new THREE.Vector3(Math.cos(model.angle * RAD), 0, -Math.sin(model.angle * RAD)).multiplyScalar(ORBIT);
            space.moonBall.position.copy(moon);
            space.wedge.set(new THREE.Vector3(ORBIT, 0, 0), moon);
            canvas.setAttribute('aria-label', 'Model tiga dimensi Bumi, Bulan, dan Matahari.');
        } else {
            const sun = direction(model.sunAlt, model.sunAz), moon = direction(model.moonAlt, model.moonAz);
            horizon.sunBall.position.copy(sun);
            horizon.moonBall.position.copy(moon);
            // Benda yang sudah jauh di bawah ufuk disembunyikan sebelum menabrak teks dan tombol.
            const lowest = -(model.narrow ? 85 : 200) / (pixelsPerRadian() * R / (R + BACK)) / RAD;
            horizon.sunBall.visible = model.sunAlt > lowest;
            horizon.moonBall.visible = model.moon && model.moonAlt > lowest;
            horizon.dome.material.uniforms.sunDir.value.copy(sun).normalize();
            horizon.dome.material.uniforms.dusk.value = model.dusk;
            horizon.height.group.visible = model.height && horizon.moonBall.visible;
            horizon.height.set(direction(0, model.moonAz), moon);
            horizon.elong.group.visible = model.elong && horizon.moonBall.visible && horizon.sunBall.visible;
            horizon.elong.set(sun, moon);
            horizon.limit.visible = model.limit;
            canvas.setAttribute('aria-label', 'Model tiga dimensi langit dengan pengamat di tengah.');
        }
        if (key !== model.key) {
            key = model.key;
            const points = [];
            for (let az = -60; az <= 60; az += 2) points.push(direction(model.minLimit, model.sunAz + az));
            horizon.limit.geometry.setFromPoints(points);
            horizon.limit.computeLineDistances();
            resetCamera();
        }
        resize();
        render();
    }

    function zoom(factor) {
        userZoom = THREE.MathUtils.clamp(userZoom / factor, model.space || model.realistic ? 0.4 : 0.7, 4);
        render();
    }

    canvas.addEventListener('keydown', (e) => {
        const turn = { ArrowLeft: [-6, 0], ArrowRight: [6, 0], ArrowUp: [0, -5], ArrowDown: [0, 5] }[e.key];
        if (!turn) return;
        e.preventDefault();
        const s = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
        if (!model.space && !model.realistic) turn.forEach((v, i) => { turn[i] = v / 4; });
        s.theta = THREE.MathUtils.clamp(s.theta + turn[0] * RAD, controls.minAzimuthAngle, controls.maxAzimuthAngle);
        s.phi = THREE.MathUtils.clamp(s.phi + turn[1] * RAD, controls.minPolarAngle, controls.maxPolarAngle);
        camera.position.setFromSpherical(s).add(controls.target);
        controls.update();
        render();
    });

    const loadSpace = () => real.load(Math.min(8, renderer.capabilities.getMaxAnisotropy())).then(render);

    function reset() {
        resetCamera();
        resize();
        render();
    }

    return { update, zoom, reset, loadSpace };
}
