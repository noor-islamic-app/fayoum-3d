import * as THREE from 'three';
import { mPerDegLon, M_PER_DEG_LAT, hash01 } from './geom.mjs';
import { ROAD_WIDTH } from './features.mjs';

export const DUSK = {
  skyTop: 0x2f5f96,
  skyHorizon: 0xf3c49a,
  sun: 0xffd2a1,
  fog: 0xe3b48f,
  ground: 0x8f8676,
  asphalt: 0x5c5c63,
  pavement: 0xa9a196,
  water: 0x4f7a63,
};

export function makeProjector(origin) {
  const kx = mPerDegLon(origin.lat);
  const ky = M_PER_DEG_LAT;
  return {
    kx, ky,
    x: (lon) => (lon - origin.lon) * kx,
    z: (lat) => -(lat - origin.lat) * ky,
    lon: (x) => x / kx + origin.lon,
    lat: (z) => -z / ky + origin.lat,
  };
}

// ---------- geometry accumulator ----------
class Builder {
  constructor() { this.p = []; this.n = []; this.u = []; this.c = []; }
  get empty() { return this.p.length === 0; }
  tri(a, b, c, n, ua, ub, uc, col) {
    this.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    for (let i = 0; i < 3; i++) this.n.push(n[0], n[1], n[2]);
    this.u.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
    for (let i = 0; i < 3; i++) this.c.push(col[0], col[1], col[2]);
  }
  quad(a, b, c, d, n, ua, ub, uc, ud, col) {
    this.tri(a, b, c, n, ua, ub, uc, col);
    this.tri(a, c, d, n, ua, uc, ud, col);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.computeBoundingSphere();
    return g;
  }
}

const UP = [0, 1, 0];
const col = (hex, mul = 1) => {
  const c = new THREE.Color(hex);
  return [c.r * mul, c.g * mul, c.b * mul];
};

// ---------- shared materials ----------
export function makeMaterials() {
  const winTex = makeWindowTexture();
  return {
    wall: new THREE.MeshLambertMaterial({ map: winTex, vertexColors: true }),
    roof: new THREE.MeshLambertMaterial({ vertexColors: true }),
    flat: new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -1 }),
    prop: new THREE.MeshLambertMaterial({ vertexColors: true }),
    glow: new THREE.MeshBasicMaterial({ vertexColors: true }),
    water: makeWaterMaterial(),
  };
}

function makeWindowTexture() {
  const s = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const g = cv.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, s, s);
  // faint plaster mottling
  for (let i = 0; i < 220; i++) {
    g.fillStyle = `rgba(0,0,0,${0.02 + Math.random() * 0.03})`;
    g.fillRect(Math.random() * s, Math.random() * s, 2, 2);
  }
  // one window per texture tile, sitting in the upper part of the floor band
  const wx = 0.26 * s, wy = 0.16 * s, ww = 0.48 * s, wh = 0.40 * s;
  g.fillStyle = '#2b2f38';
  g.fillRect(wx, wy, ww, wh);
  g.fillStyle = 'rgba(255,206,138,0.92)';
  g.fillRect(wx + 2, wy + 2, ww / 2 - 3, wh - 4);
  g.fillStyle = '#6b5a45';
  g.fillRect(wx - 2, wy + wh, ww + 4, 3);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeWaterMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(DUSK.water) }, uSky: { value: new THREE.Color(0xcfe3ef) } },
    vertexShader: `varying vec3 vW; void main(){ vW = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      uniform float uTime; uniform vec3 uColor; uniform vec3 uSky; varying vec3 vW;
      void main(){
        float w = sin(vW.x*0.35 + uTime*1.3) * cos(vW.z*0.42 - uTime*0.9);
        float w2 = sin((vW.x+vW.z)*0.11 + uTime*0.5);
        vec3 c = mix(uColor, uSky, 0.22 + 0.18*w + 0.1*w2);
        float spec = pow(max(0.0, w*0.5+0.5), 8.0);
        c += vec3(0.35,0.28,0.16) * spec * 0.6;
        gl_FragColor = vec4(c, 0.94);
      }`,
  });
}

// ---------- sky ----------
export function makeSky(sunDir) {
  const geo = new THREE.SphereGeometry(7000, 32, 20);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      top: { value: new THREE.Color(DUSK.skyTop) },
      horizon: { value: new THREE.Color(DUSK.skyHorizon) },
      sunDir: { value: sunDir.clone().normalize() },
    },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      uniform vec3 top; uniform vec3 horizon; uniform vec3 sunDir; varying vec3 vDir;
      void main(){
        float h = clamp(vDir.y*1.15, -0.2, 1.0);
        vec3 c = mix(horizon, top, pow(clamp(h,0.0,1.0), 0.55));
        float d = max(0.0, dot(normalize(vDir), normalize(sunDir)));
        c += vec3(1.0,0.72,0.42) * pow(d, 12.0) * 0.9;
        c += vec3(1.0,0.55,0.28) * pow(d, 3.0) * 0.18;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const m = new THREE.Mesh(geo, mat);
  m.frustumCulled = false;
  m.renderOrder = -1;
  return m;
}

// ---------- ground ----------
export function makeGround(projector, size = 9000) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const g = cv.getContext('2d');
  g.fillStyle = '#8f8676';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 6000; i++) {
    const v = 150 + Math.random() * 70;
    g.fillStyle = `rgba(${v},${v - 10},${v - 25},0.35)`;
    g.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(size / 9, size / 9);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    new THREE.MeshLambertMaterial({ map: tex }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(0, -0.05, 0);
  mesh.receiveShadow = true;
  return mesh;
}

// ---------- flat ribbons, polygons ----------
function ribbon(b, pts, width, y, color) {
  const hw = width / 2;
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const x0 = pts[i], z0 = pts[i + 1], x1 = pts[i + 2], z1 = pts[i + 3];
    let dx = x1 - x0, dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 0.01) continue;
    dx /= len; dz /= len;
    const px = -dz * hw, pz = dx * hw;
    const ex = dx * Math.min(hw, 0.6), ez = dz * Math.min(hw, 0.6);
    const a = [x0 - px - ex, y, z0 - pz - ez];
    const bb = [x0 + px - ex, y, z0 + pz - ez];
    const c = [x1 + px + ex, y, z1 + pz + ez];
    const d = [x1 - px + ex, y, z1 - pz + ez];
    b.quad(a, bb, c, d, UP, [0, 0], [0, 0], [0, 0], [0, 0], color);
  }
}

function fillPolygon(b, pts, y, color) {
  const contour = [];
  for (let i = 0; i < pts.length; i += 2) contour.push(new THREE.Vector2(pts[i], pts[i + 1]));
  // drop a repeated closing vertex
  if (contour.length > 2 && contour[0].distanceTo(contour[contour.length - 1]) < 0.01) contour.pop();
  if (contour.length < 3) return;
  let faces;
  try { faces = THREE.ShapeUtils.triangulateShape(contour, []); } catch (e) { return; }
  for (const f of faces) {
    const a = contour[f[0]], c = contour[f[1]], d = contour[f[2]];
    b.tri([a.x, y, a.y], [c.x, y, c.y], [d.x, y, d.y], UP, [0, 0], [0, 0], [0, 0], color);
  }
}

const AREA_COLORS = {
  park: 0x5f7442, farmland: 0x77854c, residential: 0x9c9182,
  industrial: 0x8b8478, retail: 0xa3937d, cemetery: 0x7c8470,
};

// ---------- buildings ----------
const FACADE_COLORS = [0xd9c3a0, 0xc9a97f, 0xe0d2b8, 0xbfa27e, 0xd7cbb4, 0xcaa98a, 0xe4d8c0, 0xb99b78];
const ROOF_COLORS = [0x8a8074, 0x7d7468, 0x94897a, 0x6f665c];

function addBuilding(walls, roofs, props, pts, h, kind, seed, proj) {
  const contour = [];
  for (let i = 0; i < pts.length; i += 2) contour.push(new THREE.Vector2(pts[i], pts[i + 1]));
  if (contour.length > 2 && contour[0].distanceTo(contour[contour.length - 1]) < 0.05) contour.pop();
  if (contour.length < 3) return null;

  let area = 0;
  for (let i = 0; i < contour.length; i++) {
    const a = contour[i], b = contour[(i + 1) % contour.length];
    area += a.x * b.y - b.x * a.y;
  }
  if (area < 0) contour.reverse();

  const r = hash01(seed);
  const facade = col(FACADE_COLORS[Math.floor(r * FACADE_COLORS.length)], 0.92 + hash01(seed + 'b') * 0.16);
  const roofC = col(ROOF_COLORS[Math.floor(hash01(seed + 'r') * ROOF_COLORS.length)]);

  // walls
  for (let i = 0; i < contour.length; i++) {
    const a = contour[i], b = contour[(i + 1) % contour.length];
    const dx = b.x - a.x, dz = b.y - a.y;
    const len = Math.hypot(dx, dz);
    if (len < 0.4) continue;
    const nx = dz / len, nz = -dx / len;
    const u1 = len / 3.6;
    walls.quad(
      [a.x, 0, a.y], [b.x, 0, b.y], [b.x, h, b.y], [a.x, h, a.y],
      [nx, 0, nz],
      [0, 0], [u1, 0], [u1, h / 3.4], [0, h / 3.4], facade,
    );
  }
  // roof
  let faces = [];
  try { faces = THREE.ShapeUtils.triangulateShape(contour, []); } catch (e) { faces = []; }
  for (const f of faces) {
    const a = contour[f[0]], b = contour[f[1]], c = contour[f[2]];
    roofs.tri([a.x, h, a.y], [c.x, h, c.y], [b.x, h, b.y], UP, [0, 0], [0, 0], [0, 0], roofC);
  }
  // parapet lip
  for (let i = 0; i < contour.length; i++) {
    const a = contour[i], b = contour[(i + 1) % contour.length];
    const dx = b.x - a.x, dz = b.y - a.y;
    const len = Math.hypot(dx, dz);
    if (len < 0.4) continue;
    const nx = dz / len, nz = -dx / len;
    roofs.quad([a.x, h, a.y], [b.x, h, b.y], [b.x, h + 0.45, b.y], [a.x, h + 0.45, a.y], [nx, 0, nz], [0, 0], [0, 0], [0, 0], [0, 0], col(0x9d9384));
  }
  // minaret for mosques
  if (kind === 'mosque' && h < 30) {
    const cx = contour.reduce((s, v) => s + v.x, 0) / contour.length;
    const cz = contour.reduce((s, v) => s + v.y, 0) / contour.length;
    const mh = h + 12;
    props.quad([cx - 1.1, h, cz - 1.1], [cx + 1.1, h, cz - 1.1], [cx + 1.1, mh, cz - 1.1], [cx - 1.1, mh, cz - 1.1], [0, 0, -1], [0, 0], [0, 0], [0, 0], [0, 0], col(0xe6dcc6));
    props.quad([cx + 1.1, h, cz - 1.1], [cx + 1.1, h, cz + 1.1], [cx + 1.1, mh, cz + 1.1], [cx + 1.1, mh, cz - 1.1], [1, 0, 0], [0, 0], [0, 0], [0, 0], [0, 0], col(0xded3bc));
    props.quad([cx + 1.1, h, cz + 1.1], [cx - 1.1, h, cz + 1.1], [cx - 1.1, mh, cz + 1.1], [cx + 1.1, mh, cz + 1.1], [0, 0, 1], [0, 0], [0, 0], [0, 0], [0, 0], col(0xe6dcc6));
    props.quad([cx - 1.1, h, cz + 1.1], [cx - 1.1, h, cz - 1.1], [cx - 1.1, mh, cz - 1.1], [cx - 1.1, mh, cz + 1.1], [-1, 0, 0], [0, 0], [0, 0], [0, 0], [0, 0], col(0xded3bc));
  }
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of contour) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.y); maxZ = Math.max(maxZ, p.y);
  }
  return { cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, r: Math.hypot(maxX - minX, maxZ - minZ) * 0.42, h };
}

// ---------- props ----------
function addBox(b, cx, cz, half, y0, h, color) {
  const x0 = cx - half, x1 = cx + half, z0 = cz - half, z1 = cz + half, y1 = y0 + h;
  b.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], [0, 0], [0, 0], [0, 0], [0, 0], color);
  b.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], [0, 0], [0, 0], [0, 0], [0, 0], color);
  b.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], [0, 0], [0, 0], [0, 0], [0, 0], color);
  b.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], [0, 0], [0, 0], [0, 0], [0, 0], color);
}

function addCone(b, cx, y0, cz, r, h, sides, color) {
  const y1 = y0 + h;
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2, a1 = ((i + 1) / sides) * Math.PI * 2;
    const p0 = [cx + Math.cos(a0) * r, y0, cz + Math.sin(a0) * r];
    const p1 = [cx + Math.cos(a1) * r, y0, cz + Math.sin(a1) * r];
    const n = [Math.cos((a0 + a1) / 2), 0.35, Math.sin((a0 + a1) / 2)];
    b.tri(p0, p1, [cx, y1, cz], n, [0, 0], [0, 0], [0, 0], color);
  }
}

function addTree(props, x, z, scale, seed) {
  const r = hash01(seed);
  const th = (1.6 + r * 0.7) * scale;
  addBox(props, x, z, 0.13 * scale, 0, th, col(0x584631));
  const g1 = col(0x4e6b31, 0.85 + r * 0.35);
  const g2 = col(0x5d7c3a, 0.85 + hash01(seed + 'x') * 0.3);
  addCone(props, x, th * 0.75, z, 1.5 * scale, 2.6 * scale, 6, g1);
  addCone(props, x, th * 0.75 + 1.4 * scale, z, 1.05 * scale, 2.2 * scale, 6, g2);
}

function addLamp(props, glow, x, z, rot) {
  addBox(props, x, z, 0.09, 0, 6.2, col(0x4a4a4a));
  const ax = Math.cos(rot) * 0.85, az = Math.sin(rot) * 0.85;
  props.quad(
    [x + ax - 0.06, 6.1, z + az - 0.06], [x + ax + 0.06, 6.1, z + az + 0.06],
    [x + ax + 0.06, 6.24, z + az + 0.06], [x + ax - 0.06, 6.24, z + az - 0.06],
    UP, [0, 0], [0, 0], [0, 0], [0, 0], col(0x555555),
  );
  const hx = x + ax * 1.2, hz = z + az * 1.2;
  glow.quad([hx - 0.22, 6.05, hz - 0.22], [hx + 0.22, 6.05, hz - 0.22], [hx + 0.22, 6.05, hz + 0.22], [hx - 0.22, 6.05, hz + 0.22], [0, -1, 0], [0, 0], [0, 0], [0, 0], [0, 0], col(0xffd9a0));
}

function addObelisk(props, x, z) {
  const stone = col(0xcdb894);
  addBox(props, x, z, 1.7, 0, 1.1, col(0xb2a488));
  const seg = [[1.05, 1.1, 4.4], [0.85, 5.5, 3.6], [0.62, 9.1, 3.0]];
  for (const [half, y0, h] of seg) {
    addBox(props, x, z, half, y0, h, stone);
  }
  addCone(props, x, 12.1, z, 0.62, 1.5, 4, col(0xd8c7a6));
}

function pointInPoly(x, z, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
    const xi = pts[i], zi = pts[i + 1], xj = pts[j], zj = pts[j + 1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

// ---------- one tile -> meshes ----------
export function buildTile(tile, proj, mats, opts = {}) {
  const flat = new Builder(), walls = new Builder(), roofs = new Builder();
  const props = new Builder(), glow = new Builder(), water = new Builder();
  const colliders = [], routes = [];
  const P = (lon, lat) => [proj.x(lon), proj.z(lat)];

  const excl = [];
  for (const [id, kind, ptsLonLat] of tile.areas || []) {
    const pts = [];
    for (let i = 0; i < ptsLonLat.length; i += 2) {
      const [x, z] = P(ptsLonLat[i], ptsLonLat[i + 1]);
      pts.push(x, z);
    }
    if (kind === 'water') {
      fillPolygon(water, pts, 0.03, col(0xdfe8ea));
      excl.push(pts);
      continue;
    }
    fillPolygon(flat, pts, 0.02, col(AREA_COLORS[kind] || 0x9c9182));
    if (kind === 'park' || kind === 'farmland' || kind === 'industrial') excl.push(pts);
    if (kind === 'park' && opts.trees !== false) {
      let n = 0;
      for (let i = 0; i < pts.length && n < 40; i += 2) {
        for (let k = 0; k < 3 && n < 40; k++) {
          const jx = (hash01(id + 'tx' + i + k) - 0.5) * 9;
          const jz = (hash01(id + 'tz' + i + k) - 0.5) * 9;
          const x = pts[i] + jx, z = pts[i + 1] + jz;
          if (pointInPoly(x, z, pts)) { addTree(props, x, z, 0.85 + hash01(id + 's' + i + k) * 0.5, id + i + k); n++; }
        }
      }
    }
  }

  for (const [id, cls, ptsLonLat] of tile.roads || []) {
    const pts = [];
    for (let i = 0; i < ptsLonLat.length; i += 2) {
      const [x, z] = P(ptsLonLat[i], ptsLonLat[i + 1]);
      pts.push(x, z);
    }
    if (pts.length < 4) continue;
    if (cls === 'canal') {
      ribbon(water, pts, 15, 0.05, col(0xdfe8ea));
      continue;
    }
    const w = ROAD_WIDTH[cls] || 6;
    const drivable = !['footway', 'path', 'steps', 'cycleway', 'pedestrian'].includes(cls);
    if (drivable) {
      ribbon(flat, pts, w + 4.6, 0.1, col(DUSK.pavement));
      ribbon(flat, pts, w, 0.13, col(DUSK.asphalt, 0.9 + hash01(id) * 0.2));
      if (w >= 9) {
        // dashed centre line
        for (let i = 0; i + 3 < pts.length; i += 2) {
          const x0 = pts[i], z0 = pts[i + 1], x1 = pts[i + 2], z1 = pts[i + 3];
          const len = Math.hypot(x1 - x0, z1 - z0);
          if (len < 1) continue;
          const dx = (x1 - x0) / len, dz = (z1 - z0) / len;
          for (let s = 0; s < len; s += 6) {
            const a = [x0 + dx * s, 0.145, z0 + dz * s];
            const b = [x0 + dx * (s + 2.6), 0.145, z0 + dz * (s + 2.6)];
            const nx = -dz * 0.09, nz = dx * 0.09;
            flat.quad([a[0] - nx, a[1], a[2] - nz], [a[0] + nx, a[1], a[2] + nz],
              [b[0] + nx, b[1], b[2] + nz], [b[0] - nx, b[1], b[2] - nz],
              UP, [0, 0], [0, 0], [0, 0], [0, 0], col(0xe8e2d2));
          }
        }
      }
      // trees + lamps along the street
      if (opts.props !== false) {
        const spacing = w >= 11 ? 26 : 34;
        let side = 1, k = 0;
        for (let i = 0; i + 3 < pts.length; i += 2) {
          const x0 = pts[i], z0 = pts[i + 1], x1 = pts[i + 2], z1 = pts[i + 3];
          const len = Math.hypot(x1 - x0, z1 - z0);
          if (len < 1) continue;
          const dx = (x1 - x0) / len, dz = (z1 - z0) / len;
          for (let s = 0; s < len; s += spacing) {
            const px = x0 + dx * s, pz = z0 + dz * s;
            const off = w / 2 + 3.0;
            const tx = px + -dz * off * side, tz = pz + dx * off * side;
            if (k % 3 === 0 && w >= 9) addLamp(props, glow, tx, tz, Math.atan2(-dz * side, dx * side) + Math.PI / 2);
            else addTree(props, tx, tz, 0.8 + hash01(id + k) * 0.45, id + '' + k);
            side = -side; k++;
          }
        }
      }
      if (w >= 9 && cls !== 'service') {
        const wpts = [];
        for (let i = 0; i < pts.length; i += 2) wpts.push([pts[i], pts[i + 1]]);
        if (wpts.length >= 2) routes.push({ pts: wpts, cls });
      }
    } else {
      ribbon(flat, pts, w, 0.11, col(0xb0a795));
    }
  }

  for (const [id, ptsLonLat, h, kind] of tile.buildings || []) {
    const pts = [];
    for (let i = 0; i < ptsLonLat.length; i += 2) {
      const [x, z] = P(ptsLonLat[i], ptsLonLat[i + 1]);
      pts.push(x, z);
    }
    const c = addBuilding(walls, roofs, props, pts, h, kind, String(id), proj);
    if (c) colliders.push(c);
  }


  // ---- street-side infill ----
  // OSM has footprints for only a fraction of Fayoum's buildings, which leaves
  // long empty blocks. These are clearly-labelled procedural fillers: simple
  // rectangular blocks set back from a road, skipped wherever OSM already has a
  // building, a park, water or a monument. Turn off with ?infill=0.
  if (opts.infill !== false) {
    const monumental = (tile.points || []).filter((p) => p[2] === 'monument').map((p) => P(p[0], p[1]));
    const near = (x, z, r) => colliders.some((c) => Math.hypot(c.cx - x, c.cz - z) < c.r + r);
    let placed = 0;
    for (const [id, cls, ptsLonLat] of tile.roads || []) {
      if (!['primary', 'secondary', 'tertiary', 'residential', 'unclassified'].includes(cls)) continue;
      const pts = [];
      for (let i = 0; i < ptsLonLat.length; i += 2) { const [x, z] = P(ptsLonLat[i], ptsLonLat[i + 1]); pts.push(x, z); }
      const w = ROAD_WIDTH[cls] || 7;
      for (let i = 0; i + 3 < pts.length; i += 2) {
        const x0 = pts[i], z0 = pts[i + 1], x1 = pts[i + 2], z1 = pts[i + 3];
        const len = Math.hypot(x1 - x0, z1 - z0);
        if (len < 4) continue;
        const dx = (x1 - x0) / len, dz = (z1 - z0) / len;
        for (let s = 8; s < len; s += 21) {
          for (const side of [-1, 1]) {
            const seed = `${id}:${Math.round(s)}:${side}`;
            if (hash01(seed) < 0.42) continue;
            const off = w / 2 + 10.5 + hash01(seed + 'o') * 5;
            const px = x0 + dx * s - dz * off * side;
            const pz = z0 + dz * s + dx * off * side;
            if (near(px, pz, 9)) continue;
            let skip = false;
            for (const poly of excl) if (pointInPoly(px, pz, poly)) { skip = true; break; }
            if (skip) continue;
            for (const m of monumental) if (Math.hypot(m[0] - px, m[1] - pz) < 65) { skip = true; break; }
            if (skip) continue;
            const bw = 8 + hash01(seed + 'w') * 6;
            const bd = 10 + hash01(seed + 'd') * 8;
            const rot = Math.atan2(dx, dz);
            const cs = Math.cos(rot), sn = Math.sin(rot);
            const corners = [[-bw / 2, -bd / 2], [bw / 2, -bd / 2], [bw / 2, bd / 2], [-bw / 2, bd / 2]];
            const ring = [];
            for (const [u, v] of corners) {
              ring.push(px + u * cs + v * sn, pz - u * sn + v * cs);
            }
            const floors = 2 + Math.floor(hash01(seed + 'f') * 4);
            const c = addBuilding(walls, roofs, props, ring, floors * 3.1 + 0.5, 'yes', 'inf' + seed, proj);
            if (c) { colliders.push(c); placed++; }
            if (placed >= 22) break;
          }
          if (placed >= 22) break;
        }
        if (placed >= 22) break;
      }
      if (placed >= 22) break;
    }
  }

  for (const [lon, lat, kind, name] of tile.points || []) {
    const [x, z] = P(lon, lat);
    if (kind === 'monument') addObelisk(props, x, z);
    else if (kind === 'tree') addTree(props, x, z, 1, String(lon) + lat);
  }

  const group = new THREE.Group();
  const add = (b, mat, cast, receive) => {
    if (b.empty) return;
    const m = new THREE.Mesh(b.geometry(), mat);
    m.castShadow = !!cast && opts.shadows;
    m.receiveShadow = !!receive && opts.shadows;
    m.matrixAutoUpdate = false;
    group.add(m);
  };
  add(flat, mats.flat, false, true);
  add(walls, mats.wall, true, true);
  add(roofs, mats.roof, true, false);
  add(props, mats.prop, true, false);
  add(glow, mats.glow, false, false);
  add(water, mats.water, false, false);

  return { group, colliders, routes };
}
