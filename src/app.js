import * as THREE from 'three';
import { makeProjector, makeSky, makeGround, makeMaterials, DUSK } from './render.js';
import { TileManager } from './tiles.js';

const params = new URLSearchParams(location.search);
const isTouch = matchMedia('(pointer: coarse)').matches;
const wantShadows = params.get('shadows') !== '0';

const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !isTouch, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, isTouch ? 2 : 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.22;
if (wantShadows) {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
}

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(DUSK.fog, 0.00085);

const camera = new THREE.PerspectiveCamera(68, 1, 0.4, 9000);

const sunDir = new THREE.Vector3(-0.62, 0.30, 0.72).normalize();
const sun = new THREE.DirectionalLight(0xffd2a6, 3.1);
sun.position.copy(sunDir).multiplyScalar(320);
sun.castShadow = wantShadows;
if (wantShadows) {
  sun.shadow.mapSize.set(isTouch ? 1024 : 2048, isTouch ? 1024 : 2048);
  const d = isTouch ? 110 : 150;
  sun.shadow.camera.left = -d; sun.shadow.camera.right = d;
  sun.shadow.camera.top = d; sun.shadow.camera.bottom = -d;
  sun.shadow.camera.near = 1; sun.shadow.camera.far = 900;
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.35;
}
scene.add(sun);
scene.add(sun.target);
scene.add(new THREE.HemisphereLight(0xa8c0de, 0xc09a6c, 1.15));
scene.add(new THREE.AmbientLight(0xffd9b0, 0.3));
scene.add(makeSky(sunDir));

// ---------- state ----------
const state = {
  x: 0, z: 0, yaw: 0, pitch: 0.07,
  mode: 1, // 0 walk, 1 bike, 2 car
  keys: new Set(),
  joy: { active: false, id: null, ox: 0, oy: 0, dx: 0, dy: 0 },
  look: { active: false, id: null, lx: 0, ly: 0 },
};
const SPEEDS = [1.6, 6.5, 15];
const HEIGHTS = [2.1, 2.2, 1.9];

const hud = {
  loading: document.getElementById('loading'),
  status: document.getElementById('status'),
  bar: document.getElementById('bar'),
};

let tiles, mats, proj, manifest;
const cars = [];
let clock = new THREE.Clock();
let lastUpdate = 0;

async function boot() {
  mats = makeMaterials();
  const probe = await fetch('tiles/manifest.json', { cache: 'no-cache' }).then((r) => r.json());
  manifest = probe;
  const origin = { lat: manifest.spawn.lat, lon: manifest.spawn.lon };
  proj = makeProjector(origin);
  proj.originLon = origin.lon; proj.originLat = origin.lat;

  if (params.has('lat') && params.has('lon')) {
    state.x = proj.x(parseFloat(params.get('lon')));
    state.z = proj.z(parseFloat(params.get('lat')));
  }
  state.yaw = ((manifest.spawn.heading || 0) * Math.PI) / 180;
  if (params.has('x')) state.x = parseFloat(params.get('x'));
  if (params.has('z')) state.z = parseFloat(params.get('z'));
  if (params.has('yaw')) state.yaw = (parseFloat(params.get('yaw')) * Math.PI) / 180;
  if (params.has('pitch')) state.pitch = (parseFloat(params.get('pitch')) * Math.PI) / 180;
  if (params.get('ui') === '0') {
    for (const id of ['top', 'bottom', 'hint', 'credit', 'loading']) {
      const el = document.getElementById(id); if (el) el.style.display = 'none';
    }
  }
  if (params.has('top')) {
    state.top = parseFloat(params.get('top'));
  }

  scene.add(makeGround(proj, 9000));

  if (manifest.monument) {
    const mx = proj.x(manifest.monument.lon), mz = proj.z(manifest.monument.lat);
    const lamp = new THREE.PointLight(0xffc98f, 34, 42, 2);
    lamp.position.set(mx, 6.5, mz);
    scene.add(lamp);
    const fill = new THREE.PointLight(0xffb877, 14, 26, 2);
    fill.position.set(mx, 1.2, mz);
    scene.add(fill);
  }

  tiles = new TileManager({
    base: './', proj, mats, scene,
    opts: { shadows: wantShadows, live: params.get('live') !== '0' },
    onStatus: (s) => {
      hud.status.textContent = `${s.tiles} مربع محمّل`;
      if (s.tiles > 0) hud.loading.classList.add('gone');
    },
  });
  await tiles.init();
  document.getElementById('area-name').textContent = manifest.name || '';
  updateCamera(0);
  resize();
  requestAnimationFrame(loop);
}

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  // portrait phones get a taller, tighter frame; landscape a wider one
  camera.fov = camera.aspect < 0.85 ? 60 : 62;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);

// ---------- input ----------
const joyEl = document.getElementById('joy');
const knobEl = document.getElementById('knob');

canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  const leftZone = e.clientX < innerWidth * 0.45;
  if (leftZone && e.pointerType !== 'mouse') {
    state.joy.active = true; state.joy.id = e.pointerId;
    state.joy.ox = e.clientX; state.joy.oy = e.clientY;
    state.joy.dx = 0; state.joy.dy = 0;
    joyEl.style.display = 'block';
    joyEl.style.left = `${e.clientX - 60}px`;
    joyEl.style.top = `${e.clientY - 60}px`;
    knobEl.style.transform = 'translate(0,0)';
  } else {
    state.look.active = true; state.look.id = e.pointerId;
    state.look.lx = e.clientX; state.look.ly = e.clientY;
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (state.joy.active && e.pointerId === state.joy.id) {
    const dx = e.clientX - state.joy.ox, dy = e.clientY - state.joy.oy;
    const len = Math.hypot(dx, dy);
    const max = 52;
    const k = len > max ? max / len : 1;
    state.joy.dx = (dx * k) / max;
    state.joy.dy = (dy * k) / max;
    knobEl.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
  } else if (state.look.active && e.pointerId === state.look.id) {
    const dx = e.clientX - state.look.lx, dy = e.clientY - state.look.ly;
    state.look.lx = e.clientX; state.look.ly = e.clientY;
    state.yaw -= dx * 0.0032;
    state.pitch = clamp(state.pitch - dy * 0.0032, -1.2, 0.9);
  }
});

function endPointer(e) {
  if (e.pointerId === state.joy.id) {
    state.joy.active = false; state.joy.dx = 0; state.joy.dy = 0;
    joyEl.style.display = 'none';
  }
  if (e.pointerId === state.look.id) state.look.active = false;
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);

addEventListener('keydown', (e) => {
  state.keys.add(e.key.toLowerCase());
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(e.key.toLowerCase())) e.preventDefault();
});
addEventListener('keyup', (e) => state.keys.delete(e.key.toLowerCase()));

document.getElementById('speed').addEventListener('click', () => {
  state.mode = (state.mode + 1) % 3;
  document.getElementById('speed').textContent = ['مشي', 'عجلة', 'عربية'][state.mode];
});
document.getElementById('reset').addEventListener('click', () => {
  state.x = 0; state.z = 0; state.yaw = 0; state.pitch = -0.02;
});

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------- cars ----------
function spawnCars() {
  const routes = tiles.routes.filter((r) => r.pts.length >= 2);
  const palette = [0xc0392b, 0x2c3e50, 0xecf0f1, 0x7f8c8d, 0x2980b9, 0xd4ac0d];
  for (let i = 0; i < Math.min(10, routes.length); i++) {
    const route = routes[(i * 7) % routes.length];
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.85, 1.05, 4.2), new THREE.MeshLambertMaterial({ color: palette[i % palette.length] }));
    body.position.y = 0.75;
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.72, 2.0), new THREE.MeshLambertMaterial({ color: 0x1b2430 }));
    cabin.position.set(0, 1.5, -0.15);
    g.add(body, cabin);
    const light = new THREE.Mesh(new THREE.PlaneGeometry(0.35, 0.18), new THREE.MeshBasicMaterial({ color: 0xfff2c4 }));
    light.position.set(0.55, 0.8, 2.11);
    const light2 = light.clone();
    light2.position.x = -0.55;
    g.add(light, light2);
    scene.add(g);
    cars.push({ g, route, s: Math.random() * 200, v: 6 + Math.random() * 7, dir: Math.random() > 0.5 ? 1 : -1 });
  }
}

function updateCars(dt) {
  for (const c of cars) {
    const pts = c.route.pts;
    let total = 0;
    const segs = [];
    for (let i = 0; i + 1 < pts.length; i++) {
      const d = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
      segs.push(d); total += d;
    }
    if (total < 5) continue;
    c.s = (c.s + c.v * dt) % total;
    let acc = 0, idx = 0;
    while (idx < segs.length && acc + segs[idx] < c.s) { acc += segs[idx]; idx++; }
    if (idx >= segs.length) idx = segs.length - 1;
    const a = pts[idx], b = pts[idx + 1] || pts[idx];
    const t = segs[idx] ? (c.s - acc) / segs[idx] : 0;
    const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
    c.g.position.set(x, 0, z);
    c.g.rotation.y = Math.atan2(b[0] - a[0], b[1] - a[1]);
  }
}

// ---------- movement ----------
function move(dt) {
  const k = state.keys;
  let f = 0, s = 0;
  if (k.has('w') || k.has('arrowup')) f += 1;
  if (k.has('s') || k.has('arrowdown')) f -= 1;
  if (k.has('a') || k.has('arrowleft')) s -= 1;
  if (k.has('d') || k.has('arrowright')) s += 1;
  if (state.joy.active) { f -= state.joy.dy; s += state.joy.dx; }
  const len = Math.hypot(f, s);
  if (len < 0.02) return;
  f /= Math.max(1, len); s /= Math.max(1, len);
  const speed = SPEEDS[state.mode] * (k.has('shift') ? 1.8 : 1);
  const sinY = Math.sin(state.yaw), cosY = Math.cos(state.yaw);
  const dx = (-sinY * f + cosY * s) * speed * dt;
  const dz = (-cosY * f - sinY * s) * speed * dt;
  tryMove(dx, dz);
}

function tryMove(dx, dz) {
  const nx = state.x + dx, nz = state.z + dz;
  if (!blocked(nx, nz)) { state.x = nx; state.z = nz; return; }
  if (!blocked(state.x + dx, state.z)) { state.x += dx; return; }
  if (!blocked(state.x, state.z + dz)) { state.z += dz; }
}

function blocked(x, z) {
  if (!tiles) return false;
  const near = tiles.collidersNear(x, z, 1.2);
  for (const c of near) {
    if (Math.hypot(c.cx - x, c.cz - z) < c.r + 0.6) return true;
  }
  return false;
}

function updateCamera(dt) {
  if (state.top) {
    camera.position.set(state.x, state.top, state.z + 1);
    camera.rotation.order = 'YXZ';
    camera.rotation.y = 0; camera.rotation.x = -Math.PI / 2;
    sun.position.set(state.x + sunDir.x * 260, sunDir.y * 260, state.z + sunDir.z * 260);
    sun.target.position.set(state.x, 0, state.z);
    return;
  }
  camera.position.set(state.x, HEIGHTS[state.mode], state.z);
  camera.rotation.order = 'YXZ';
  camera.rotation.y = state.yaw;
  camera.rotation.x = state.pitch;
  sun.position.set(state.x + sunDir.x * 260, sunDir.y * 260, state.z + sunDir.z * 260);
  sun.target.position.set(state.x, 0, state.z);
}

function loop() {
  const dt = Math.min(clock.getDelta(), 0.05);
  move(dt);
  updateCamera(dt);
  if (mats) mats.water.uniforms.uTime.value += dt;
  if (tiles) {
    tiles.update(camera.position);
    if (cars.length === 0 && tiles.routes.length > 4) spawnCars();
    updateCars(dt);
  }
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}

boot().catch((e) => {
  hud.loading.textContent = 'خطأ في التحميل: ' + e.message;
  console.error(e);
});
