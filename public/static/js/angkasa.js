import * as THREE from 'three';

const RAD = Math.PI / 180;
const TEXTURES = 'https://cdn.jsdelivr.net/gh/mrdoob/three.js@r170/examples/textures/planets/';

// Perbandingan jari-jari Bumi dan Bulan sesuai aslinya. Jarak dan ukuran Matahari dipadatkan.
export const EARTH_R = 2.2;
export const MOON_R = EARTH_R * 0.2727;
export const SUN_R = 2.3;
const MOON_D = 6.6;
const SUN_X = 17;

/* Arah titik di permukaan Bumi, dalam kerangka yang ikut berputar bersama Bumi. */
function surface(lat, lon) {
    const c = Math.cos(lat * RAD);
    return new THREE.Vector3(c * Math.cos(lon * RAD), Math.sin(lat * RAD), -c * Math.sin(lon * RAD));
}

/* Arah benda langit dari tinggi dan azimut yang terlihat di suatu tempat. */
function fromHorizon(alt, az, lat, lon) {
    const up = surface(lat, lon);
    const east = new THREE.Vector3(-Math.sin(lon * RAD), 0, -Math.cos(lon * RAD));
    const north = up.clone().cross(east);
    const c = Math.cos(alt * RAD);
    return up.multiplyScalar(Math.sin(alt * RAD))
        .addScaledVector(north, c * Math.cos(az * RAD))
        .addScaledVector(east, c * Math.sin(az * RAD));
}

/* Tempat di Bumi yang tepat berada di bawah Matahari (rumus ringkas, teliti sekitar 0,01 derajat). */
function subsolar(ms) {
    const d = ms / 86400e3 - 10957.5;
    const g = (357.529 + 0.98560028 * d) * RAD;
    const L = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
    const tilt = 23.439 * RAD;
    const ra = Math.atan2(Math.cos(tilt) * Math.sin(L), Math.cos(L)) / RAD;
    const gmst = 280.46061837 + 360.98564736629 * d;
    return surface(Math.asin(Math.sin(tilt) * Math.sin(L)) / RAD, ra - gmst);
}

function pixel(r, g, b, a = 255) {
    const texture = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1);
    texture.needsUpdate = true;
    return texture;
}

function glowTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const c = canvas.getContext('2d');
    const fade = c.createRadialGradient(128, 128, 0, 128, 128, 128);
    [[0, 1], [0.33, 0.6], [0.41, 0.3], [0.6, 0.1], [1, 0]].forEach(([at, a]) => fade.addColorStop(at, `rgba(255,205,130,${a})`));
    c.fillStyle = fade;
    c.fillRect(0, 0, 256, 256);
    return new THREE.CanvasTexture(canvas);
}

function stars() {
    const position = [], color = [];
    for (let i = 0; i < 2200; i++) {
        new THREE.Vector3().randomDirection().multiplyScalar(180).toArray(position, i * 3);
        const light = 0.25 + 0.75 * Math.random() ** 4;
        const warm = Math.random();
        color.push(light, light * (0.9 + 0.08 * warm), light * (0.82 + 0.18 * (1 - warm)));
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
    return new THREE.Points(geometry, new THREE.PointsMaterial({ size: 1.8, sizeAttenuation: false, vertexColors: true, depthWrite: false }));
}

const VERTEX = `varying vec2 vUv; varying vec3 n; varying vec3 toCam;
    void main() {
        vUv = uv;
        vec4 world = modelMatrix * vec4(position, 1.0);
        n = normalize(mat3(modelMatrix) * normal);
        toCam = normalize(cameraPosition - world.xyz);
        gl_Position = projectionMatrix * viewMatrix * world;
    }`;

function earthMaterial() {
    return new THREE.ShaderMaterial({
        uniforms: {
            day: { value: pixel(38, 74, 122) }, night: { value: pixel(4, 8, 18) },
            water: { value: pixel(0, 0, 0) }, clouds: { value: pixel(0, 0, 0, 0) },
        },
        vertexShader: VERTEX,
        // Matahari selalu berada di arah +X.
        fragmentShader: `uniform sampler2D day, night, water, clouds; varying vec2 vUv; varying vec3 n; varying vec3 toCam;
            void main() {
                vec3 N = normalize(n), V = normalize(toCam), S = vec3(1.0, 0.0, 0.0);
                float sun = dot(N, S);
                float lit = smoothstep(-.10, .22, sun);
                float strength = .38 + .75 * pow(max(sun, 0.0), .7);
                float cloud = texture2D(clouds, vUv).a * .85;
                vec3 ground = texture2D(day, vUv).rgb * strength;
                ground += vec3(1.0, .86, .66) * texture2D(water, vUv).r * pow(max(dot(N, normalize(S + V)), 0.0), 40.0) * .55;
                vec3 bright = mix(ground, vec3(.97, .98, 1.0) * strength, cloud);
                vec3 dark = texture2D(night, vUv).rgb * 1.5 * (1.0 - cloud * .6) + vec3(.012, .02, .045);
                vec3 c = mix(dark, bright, lit);
                c += vec3(.95, .42, .16) * .10 * smoothstep(.09, 0.0, abs(sun - .02));
                float rim = pow(1.0 - max(dot(N, V), 0.0), 2.6);
                c += vec3(.32, .58, 1.0) * rim * (.08 + .75 * lit);
                gl_FragColor = vec4(c, 1.0);
            }`,
    });
}

function airMaterial() {
    return new THREE.ShaderMaterial({
        side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        vertexShader: VERTEX,
        fragmentShader: `varying vec3 n; varying vec3 toCam;
            void main() {
                float edge = pow(clamp(-dot(normalize(n), normalize(toCam)) * 2.6, 0.0, 1.0), 2.2);
                gl_FragColor = vec4(vec3(.30, .56, 1.0) * edge * smoothstep(-.35, .35, normalize(n).x), 1.0);
            }`,
    });
}

function sunMaterial() {
    return new THREE.ShaderMaterial({
        vertexShader: `varying vec3 p; ${VERTEX.replace('vUv = uv;', 'vUv = uv; p = normalize(position);')}`,
        fragmentShader: `varying vec3 p; varying vec3 n; varying vec3 toCam;
            float hash(vec3 q) { return fract(sin(dot(q, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
            float noise(vec3 q) {
                vec3 i = floor(q), f = fract(q); f = f * f * (3.0 - 2.0 * f);
                return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
                    mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
            }
            void main() {
                float grain = noise(p * 9.0) * .5 + noise(p * 24.0) * .3 + noise(p * 60.0) * .2;
                float face = pow(max(dot(normalize(n), normalize(toCam)), 0.0), .45);
                vec3 c = mix(vec3(.93, .42, .10), vec3(1.0, .90, .62), face * (.62 + .55 * grain));
                gl_FragColor = vec4(c, 1.0);
            }`,
    });
}

export function buildSpace(Wedge) {
    const group = new THREE.Group();
    const earth = new THREE.Mesh(new THREE.SphereGeometry(EARTH_R, 96, 64), earthMaterial());
    const air = new THREE.Mesh(new THREE.SphereGeometry(EARTH_R * 1.06, 96, 64), airMaterial());
    const moonBall = new THREE.Mesh(new THREE.SphereGeometry(MOON_R, 64, 48), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 }));
    const sunBall = new THREE.Mesh(new THREE.SphereGeometry(SUN_R, 64, 48), sunMaterial());
    sunBall.position.x = SUN_X;
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    glow.position.copy(sunBall.position);
    glow.scale.setScalar(SUN_R * 5.4);
    const light = new THREE.DirectionalLight(0xfff4e2, 3.4);
    light.position.x = SUN_X;

    const ring = [];
    for (let a = 0; a <= 360; a += 3) ring.push(new THREE.Vector3(Math.cos(a * RAD), 0, -Math.sin(a * RAD)).multiplyScalar(MOON_D));
    const orbit = new THREE.Line(new THREE.BufferGeometry().setFromPoints(ring),
        new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.28, depthWrite: false }));

    const pin = new THREE.Mesh(new THREE.SphereGeometry(0.055, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    const wedge = new Wedge(0xb9d0ff);
    group.add(stars(), earth, air, moonBall, glow, sunBall, light, new THREE.AmbientLight(0x8fa6d0, 0.12), orbit, pin, wedge.group);

    let loading = null;
    function load(maxAnisotropy) {
        const loader = new THREE.TextureLoader();
        const get = (file) => loader.loadAsync(TEXTURES + file).then((t) => { t.anisotropy = maxAnisotropy; return t; });
        loading ||= Promise.all([
            get('earth_day_4096.jpg'), get('earth_lights_2048.png'), get('earth_specular_2048.jpg'),
            get('earth_clouds_1024.png'), get('moon_1024.jpg'),
        ]).then(([day, night, water, clouds, moon]) => {
            const { uniforms } = earth.material;
            Object.entries({ day, night, water, clouds }).forEach(([name, t]) => { uniforms[name].value = t; });
            moon.colorSpace = THREE.SRGBColorSpace;
            moonBall.material.map = moon;
            moonBall.material.needsUpdate = true;
        }).catch((err) => { loading = null; throw err; });
        return loading;
    }

    function update(model) {
        // Kerangka adegan: Matahari di +X, kutub utara ke atas.
        const x = subsolar(model.at);
        const y = new THREE.Vector3(0, 1, 0).addScaledVector(x, -x.y).normalize();
        const turn = new THREE.Quaternion()
            .setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, x.clone().cross(y))).invert();
        earth.quaternion.copy(turn);
        pin.position.copy(surface(model.lat, model.lon)).applyQuaternion(turn).multiplyScalar(EARTH_R * 1.01);

        const moon = model.space
            ? new THREE.Vector3(Math.cos(model.angle * RAD), 0, -Math.sin(model.angle * RAD))
            : fromHorizon(model.moonAlt, model.moonAz, model.lat, model.lon).applyQuaternion(turn);
        moonBall.position.copy(moon).multiplyScalar(MOON_D);
        moonBall.rotation.y = Math.atan2(moon.z, -moon.x);
        orbit.visible = model.space;
        wedge.group.visible = model.space || model.elong;
        wedge.set(new THREE.Vector3(MOON_D, 0, 0), moonBall.position);
    }

    return { group, earth, moonBall, sunBall, pin, update, load };
}
