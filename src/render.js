import * as THREE from 'three';
import { mPerDegLon, M_PER_DEG_LAT, hash01 } from './geom.mjs';
import { ROAD_WIDTH } from './features.mjs';

export const DUSK = {
  skyTop: 0x2f5f96,
  skyHorizon: 0xf3c49a,
  sun: 0xffd2a1,
  fog: 0xe3b48f,
  ground: 0x6e6a61,
  asphalt: 0x3b3d44,
  pavement: 0x9c9484,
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

// ---------- facade textures ----------
function facadeTexture(kind) {
  const s = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const g = cv.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 200; i++) {
    g.fillStyle = `rgba(0,0,0,${0.015 + Math.random() * 0.03})`;
    g.fillRect(Math.random() * s, Math.random() * s, 2, 2);
  }
  const lit = (x, y, w, h) => {
    const on = Math.random() < 0.45;
    g.fillStyle = on ? '#e8bd85' : '#232a33';
    g.fillRect(x, y, w, h);
    if (on) {
      g.fillStyle = 'rgba(255,235,200,0.55)';
      g.fillRect(x + 1, y + 1, w - 2, Math.max(1, h * 0.35));
    }
  };
  if (kind === 0) {
    // plain punched windows, two per floor band
    for (const fx of [0.14, 0.60]) {
      g.fillStyle = '#00000018';
      g.fillRect(fx * s - 3, 0.20 * s - 3, 0.24 * s + 6, 0.34 * s + 6);
      lit(fx * s, 0.20 * s, 0.24 * s, 0.34 * s);
    }
  } else if (kind === 1) {
    // wide shop-style glazing with a sill band
    lit(0.12 * s, 0.16 * s, 0.76 * s, 0.34 * s);
    g.fillStyle = '#7a6a52';
    g.fillRect(0, 0.52 * s, s, 0.06 * s);
    g.fillStyle = '#00000018';
    g.fillRect(0, 0.58 * s, s, 0.42 * s);
  } else if (kind === 2) {
    // balcony bands
    for (const fy of [0.10, 0.56]) {
      lit(0.10 * s, fy * s, 0.34 * s, 0.26 * s);
      lit(0.56 * s, fy * s, 0.34 * s, 0.26 * s);
      g.fillStyle = '#ffffff';
      g.fillRect(0, (fy + 0.28) * s, s, 0.06 * s);
      g.fillStyle = '#00000030';
      g.fillRect(0, (fy + 0.34) * s, s, 0.02 * s);
    }
  } else {
    // narrow vertical slots (older Egyptian blocks)
    for (let i = 0; i < 3; i++) {
      const fx = 0.1 + i * 0.29;
      lit(fx * s, 0.16 * s, 0.16 * s, 0.52 * s);
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function lightPoolTexture() {
  const s = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const g = cv.getContext('2d');
  const grd = g.createRadialGradient(s / 2, s / 2, 2, s / 2, s / 2, s / 2);
  grd.addColorStop(0, 'rgba(255,214,150,0.95)');
  grd.addColorStop(0.45, 'rgba(255,190,120,0.35)');
  grd.addColorStop(1, 'rgba(255,180,110,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, s, s);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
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

export function makeMaterials() {
  return {
    walls: [0, 1, 2, 3].map((k) => new THREE.MeshLambertMaterial({ map: facadeTexture(k), vertexColors: true })),
    roof: new THREE.MeshLambertMaterial({ vertexColors: true }),
    flat: (() => {
      const m = new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -1 });
      m.onBeforeCompile = (sh) => {
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(position, 1.0)).xyz;');
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', `#include <common>
            varying vec3 vWPos;
            float fh(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
            float fnoise(vec2 p){
              vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
              return mix(mix(fh(i), fh(i+vec2(1,0)), f.x), mix(fh(i+vec2(0,1)), fh(i+vec2(1,1)), f.x), f.y);
            }`)
          .replace('#include <color_fragment>', `#include <color_fragment>
            float patch = fnoise(vWPos.xz * 0.09) * 0.6 + fnoise(vWPos.xz * 0.42) * 0.4;
            float grain = fnoise(vWPos.xz * 11.0) - 0.5;
            float speck = step(0.93, fh(floor(vWPos.xz * 26.0))) * 0.09;
            diffuseColor.rgb *= 0.86 + patch * 0.26 + grain * 0.075 + speck;`);
      };
      return m;
    })(),
    prop: new THREE.MeshLambertMaterial({ vertexColors: true }),
    glow: new THREE.MeshBasicMaterial({ vertexColors: true }),
    pool: new THREE.MeshBasicMaterial({ map: lightPoolTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    water: makeWaterMaterial(),
  };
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
      float h31(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,37.719)))*43758.5453); }
      float noise3(vec3 p){
        vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
        return mix(mix(mix(h31(i), h31(i+vec3(1,0,0)), f.x), mix(h31(i+vec3(0,1,0)), h31(i+vec3(1,1,0)), f.x), f.y),
                   mix(mix(h31(i+vec3(0,0,1)), h31(i+vec3(1,0,1)), f.x), mix(h31(i+vec3(0,1,1)), h31(i+vec3(1,1,1)), f.x), f.y), f.z);
      }
      float fbm(vec3 p){ return noise3(p)*0.55 + noise3(p*2.1)*0.28 + noise3(p*4.3)*0.17; }
      void main(){
        vec3 d3 = normalize(vDir);
        float h = clamp(d3.y, -0.1, 1.0);
        vec3 c = mix(horizon, top, pow(clamp(h,0.0,1.0), 0.42));
        // warm haze hugging the horizon
        c = mix(c, vec3(0.99,0.79,0.63), smoothstep(0.20, -0.02, h) * 0.55);
        // cloud sheet: perspective-stretched fbm above the horizon
        vec2 cuv = d3.xz / max(0.10, h + 0.16);
        float cl = fbm(vec3(cuv * 1.5, 0.7));
        float cover = smoothstep(0.46, 0.86, cl) * smoothstep(-0.02, 0.14, h) * (1.0 - smoothstep(0.35, 0.85, h));
        vec3 lit = mix(vec3(1.00,0.72,0.50), vec3(0.62,0.55,0.62), smoothstep(0.05, 0.6, h));
        c = mix(c, lit, cover * 0.72);
        // sun: broad glow, tight corona and a disc
        vec3 sd = normalize(sunDir);
        float d = max(0.0, dot(d3, sd));
        c += vec3(1.0,0.74,0.44) * pow(d, 10.0) * 0.55;
        c += vec3(1.0,0.58,0.30) * pow(d, 2.5) * 0.13;
        c += vec3(1.0,0.92,0.78) * smoothstep(0.9990, 0.9997, d) * 2.2;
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
  g.fillStyle = '#6e6a61';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 7000; i++) {
    const v = 90 + Math.random() * 70;
    g.fillStyle = `rgba(${v},${v - 4},${v - 14},0.30)`;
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
    b.quad(
      [x0 - px - ex, y, z0 - pz - ez], [x0 + px - ex, y, z0 + pz - ez],
      [x1 + px + ex, y, z1 + pz + ez], [x1 - px + ex, y, z1 - pz + ez],
      UP, [0, 0], [0, 0], [0, 0], [0, 0], color,
    );
  }
}

function fillPolygon(b, pts, y, color) {
  const contour = [];
  for (let i = 0; i < pts.length; i += 2) contour.push(new THREE.Vector2(pts[i], pts[i + 1]));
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
  park: 0x54683c, farmland: 0x6b7a45, residential: 0x6f6a62,
  industrial: 0x6a655c, retail: 0x736b60, cemetery: 0x666d5e,
};

// ---------- buildings ----------
const FACADE_COLORS = [0xd9c3a0, 0xc9a97f, 0xe0d2b8, 0xbfa27e, 0xd7cbb4, 0xcaa98a, 0xe4d8c0, 0xb99b78];
const ROOF_COLORS = [0x8a8074, 0x7d7468, 0x94897a, 0x6f665c];

function addBuilding(ctx, pts, h, kind, seed, opts = {}) {
  const { wallsArr, roofs, props, glow } = ctx;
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
  const facade = col(FACADE_COLORS[Math.floor(r * FACADE_COLORS.length)], 0.9 + hash01(seed + 'b') * 0.18);
  const roofC = col(ROOF_COLORS[Math.floor(hash01(seed + 'r') * ROOF_COLORS.length)]);
  const wallB = wallsArr[Math.floor(hash01(seed + 'f') * wallsArr.length)];
  const base = [facade[0] * 0.5, facade[1] * 0.5, facade[2] * 0.52];
  const shop = opts.shop ? col(0xffe6bf) : null;
  // every building gets its own window rhythm and storey height
  const bayW = 2.6 + hash01(seed + 'bw') * 2.4;
  const floorH = 2.9 + hash01(seed + 'fh') * 0.8;

  for (let i = 0; i < contour.length; i++) {
    const a = contour[i], b = contour[(i + 1) % contour.length];
    const dx = b.x - a.x, dz = b.y - a.y;
    const len = Math.hypot(dx, dz);
    if (len < 0.4) continue;
    const nx = dz / len, nz = -dx / len;
    const u1 = len / bayW;
    wallB.quad(
      [a.x, 0, a.y], [b.x, 0, b.y], [b.x, h, b.y], [a.x, h, a.y],
      [nx, 0, nz], [0, 0], [u1, 0], [u1, h / floorH], [0, h / floorH], facade,
    );
    // grime at the base so the block sits in the street
    const hb = Math.min(2.2, h);
    wallB.tri([a.x, 0, a.y], [b.x, 0, b.y], [b.x, hb, b.y], [nx, 0, nz], [0, 0], [u1, 0], [u1, 0.6], base);
    wallB.tri([a.x, 0, a.y], [b.x, hb, b.y], [a.x, hb, a.y], [nx, 0, nz], [0, 0], [u1, 0.6], [0, 0.6], base);
    if (shop && h > 4) {
      const sh = 3.15;
      const bays = Math.max(1, Math.floor(len / 4.2));
      for (let b2 = 0; b2 < bays; b2++) {
        const t0 = (b2 + 0.18) / bays, t1 = (b2 + 0.82) / bays;
        const p = (t, y) => [a.x + (b.x - a.x) * t + nx * 0.06, y, a.y + (b.y - a.y) * t + nz * 0.06];
        glow.quad(p(t0, 0.95), p(t1, 0.95), p(t1, 2.55), p(t0, 2.55), [nx, 0, nz],
          [0, 0], [0, 0], [0, 0], [0, 0], col(0xffcf8c, 0.85 + hash01(seed + b2) * 0.3));
      }
      // awning
      props.quad([a.x + nx * 0.1, sh, a.y + nz * 0.1], [b.x + nx * 0.1, sh, b.y + nz * 0.1],
        [b.x + nx * 0.9, sh + 0.12, b.y + nz * 0.9], [a.x + nx * 0.9, sh + 0.12, a.y + nz * 0.9],
        [0, 1, 0], [0, 0], [0, 0], [0, 0], [0, 0], col(0x8a4b3a));
    }
  }

  let faces = [];
  try { faces = THREE.ShapeUtils.triangulateShape(contour, []); } catch (e) { faces = []; }
  for (const f of faces) {
    const a = contour[f[0]], b = contour[f[1]], c = contour[f[2]];
    roofs.tri([a.x, h, a.y], [c.x, h, c.y], [b.x, h, b.y], UP, [0, 0], [0, 0], [0, 0], roofC);
  }
  for (let i = 0; i < contour.length; i++) {
    const a = contour[i], b = contour[(i + 1) % contour.length];
    const dx = b.x - a.x, dz = b.y - a.y;
    const len = Math.hypot(dx, dz);
    if (len < 0.4) continue;
    const nx = dz / len, nz = -dx / len;
    roofs.quad([a.x, h, a.y], [b.x, h, b.y], [b.x, h + 0.5, b.y], [a.x, h + 0.5, a.y], [nx, 0, nz], [0, 0], [0, 0], [0, 0], [0, 0], col(0x9d9384));
  }

  if (kind === 'mosque' && h < 30) {
    const cx = contour.reduce((s, v) => s + v.x, 0) / contour.length;
    const cz = contour.reduce((s, v) => s + v.y, 0) / contour.length;
    const mh = h + 12;
    for (const [ddx, ddz, nn] of [[-1.1, -1.1, [0, 0, -1]], [1.1, -1.1, [1, 0, 0]], [1.1, 1.1, [0, 0, 1]], [-1.1, 1.1, [-1, 0, 0]]]) {
      props.quad([cx + ddx, h, cz + ddz], [cx + ddx, h, cz + ddz], [cx + ddx, mh, cz + ddz], [cx + ddx, mh, cz + ddz],
        nn, [0, 0], [0, 0], [0, 0], [0, 0], col(0xe6dcc6));
    }
    addBox(props, cx, cz, 1.15, h, mh - h, col(0xe2d7c0));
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
    b.tri([cx + Math.cos(a0) * r, y0, cz + Math.sin(a0) * r], [cx + Math.cos(a1) * r, y0, cz + Math.sin(a1) * r],
      [cx, y1, cz], [Math.cos((a0 + a1) / 2), 0.35, Math.sin((a0 + a1) / 2)], [0, 0], [0, 0], [0, 0], color);
  }
}

function addTree(props, x, z, scale, seed) {
  const r = hash01(seed);
  const th = (1.5 + r * 0.6) * scale;
  addBox(props, x, z, 0.12 * scale, 0, th, col(0x4f3f2c));
  addCone(props, x, th * 0.8, z, 1.25 * scale, 2.1 * scale, 6, col(0x46612c, 0.85 + r * 0.3));
  addCone(props, x, th * 0.8 + 1.1 * scale, z, 0.9 * scale, 1.8 * scale, 6, col(0x547034, 0.85 + hash01(seed + 'x') * 0.3));
}

function addLamp(props, glow, pool, x, z, rot) {
  addBox(props, x, z, 0.08, 0, 6.4, col(0x3f4042));
  const ax = Math.cos(rot) * 0.9, az = Math.sin(rot) * 0.9;
  addBox(props, x + ax, z + az, 0.07, 6.2, 0.12, col(0x3f4042));
  const hx = x + ax * 1.5, hz = z + az * 1.5;
  glow.quad([hx - 0.26, 6.06, hz - 0.26], [hx + 0.26, 6.06, hz - 0.26], [hx + 0.26, 6.06, hz + 0.26], [hx - 0.26, 6.06, hz + 0.26], [0, -1, 0], [0, 0], [0, 0], [0, 0], [0, 0], col(0xffd9a0));
  if (pool) {
    const R = 7.5;
    pool.quad([hx - R, 0.16, hz - R], [hx + R, 0.16, hz - R], [hx + R, 0.16, hz + R], [hx - R, 0.16, hz + R],
      UP, [0, 0], [1, 0], [1, 1], [0, 1], [1, 1, 1]);
  }
}

function addQuadBox(b, p0, p1, p2, p3, h, color) {
  const up = (p) => [p[0], p[1] + h, p[2]];
  b.quad(p0, p1, up(p1), up(p0), [0, 0, 0], [0, 0], [0, 0], [0, 0], [0, 0], color);
  b.quad(p1, p2, up(p2), up(p1), [0, 0, 0], [0, 0], [0, 0], [0, 0], [0, 0], color);
  b.quad(p2, p3, up(p3), up(p2), [0, 0, 0], [0, 0], [0, 0], [0, 0], [0, 0], color);
  b.quad(p3, p0, up(p0), up(p3), [0, 0, 0], [0, 0], [0, 0], [0, 0], [0, 0], color);
  b.quad(up(p0), up(p1), up(p2), up(p3), UP, [0, 0], [0, 0], [0, 0], [0, 0], color);
}

function addParkedCar(props, glow, x, z, ang, seed) {
  const palette = [0x8f2f28, 0x2b3947, 0xd8d5cc, 0x5c636b, 0x27506f, 0x8a7a3f, 0x3c3f45];
  const body = col(palette[Math.floor(hash01(seed) * palette.length)]);
  const dx = Math.cos(ang), dz = Math.sin(ang);
  const px = -dz, pz = dx;
  const L = 4.1, W = 1.8;
  const pt = (u, v, y) => [x + dx * u + px * v, y, z + dz * u + pz * v];
  props.quad(pt(-L / 2, -W / 2, 0.35), pt(L / 2, -W / 2, 0.35), pt(L / 2, -W / 2, 1.05), pt(-L / 2, -W / 2, 1.05), [px, 0, pz], [0, 0], [0, 0], [0, 0], [0, 0], body);
  props.quad(pt(L / 2, W / 2, 0.35), pt(-L / 2, W / 2, 0.35), pt(-L / 2, W / 2, 1.05), pt(L / 2, W / 2, 1.05), [-px, 0, -pz], [0, 0], [0, 0], [0, 0], [0, 0], body);
  props.quad(pt(-L / 2, -W / 2, 1.05), pt(L / 2, -W / 2, 1.05), pt(L / 2, W / 2, 1.05), pt(-L / 2, W / 2, 1.05), UP, [0, 0], [0, 0], [0, 0], [0, 0], body);
  props.quad(pt(-L / 2, W / 2, 0.35), pt(-L / 2, -W / 2, 0.35), pt(-L / 2, -W / 2, 1.05), pt(-L / 2, W / 2, 1.05), [-dx, 0, -dz], [0, 0], [0, 0], [0, 0], [0, 0], body);
  props.quad(pt(L / 2, -W / 2, 0.35), pt(L / 2, W / 2, 0.35), pt(L / 2, W / 2, 1.05), pt(L / 2, -W / 2, 1.05), [dx, 0, dz], [0, 0], [0, 0], [0, 0], [0, 0], body);
  addQuadBox(props, pt(-0.75, -0.72, 1.05), pt(0.95, -0.72, 1.05), pt(0.95, 0.72, 1.05), pt(-0.75, 0.72, 1.05), 0.62, col(0x1b2430));
  glow.quad(pt(-L / 2 - 0.02, -0.7, 0.7), pt(-L / 2 - 0.02, -0.4, 0.7), pt(-L / 2 - 0.02, -0.4, 0.9), pt(-L / 2 - 0.02, -0.7, 0.9), [-dx, 0, -dz], [0, 0], [0, 0], [0, 0], [0, 0], col(0xff6a4a));
  glow.quad(pt(-L / 2 - 0.02, 0.4, 0.7), pt(-L / 2 - 0.02, 0.7, 0.7), pt(-L / 2 - 0.02, 0.7, 0.9), pt(-L / 2 - 0.02, 0.4, 0.9), [-dx, 0, -dz], [0, 0], [0, 0], [0, 0], [0, 0], col(0xff6a4a));
}

function addObelisk(props, glow, x, z) {
  const stone = col(0xc0a877);
  const stoneDark = col(0x9e8a5f);
  const stoneLit = col(0xd0bb8c);
  // stepped footing
  addBox(props, x, z, 2.05, 0, 0.30, stoneDark);
  addBox(props, x, z, 1.60, 0.30, 0.34, stone);
  addBox(props, x, z, 1.15, 0.64, 0.30, stoneLit);
  // tapering shaft in five stages, each inset from the one below
  const stages = [[0.95, 0.94, 3.4], [0.86, 4.34, 3.2], [0.77, 7.54, 2.9], [0.68, 10.44, 2.3], [0.59, 12.74, 0.9]];
  stages.forEach(([half, y0, h], i) => addBox(props, x, z, half, y0, h, i % 2 ? stone : stoneLit));
  // pyramidion
  addCone(props, x, 13.64, z, 0.60, 1.45, 4, col(0xd9b268));
  // carved bands, drawn on all four faces with correct outward winding
  for (const [y0, hh, half] of [[3.9, 0.30, 0.955], [5.6, 0.22, 0.90], [8.8, 0.26, 0.80], [11.4, 0.20, 0.70]]) {
    for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ux = nz, uz = nx; // tangential direction
      const cx = x + nx * (half + 0.02), cz = z + nz * (half + 0.02);
      props.quad(
        [cx - ux * half, y0, cz - uz * half],
        [cx - ux * half, y0 + hh, cz - uz * half],
        [cx + ux * half, y0 + hh, cz + uz * half],
        [cx + ux * half, y0, cz + uz * half],
        [nx, 0, nz], [0, 0], [0, 0], [0, 0], [0, 0], col(0x8a774f));
    }
  }
  // railing ring around the footing
  const R = 6.4;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const px = x + Math.cos(a) * R, pz = z + Math.sin(a) * R;
    addBox(props, px, pz, 0.07, 0, 0.95, col(0x3d3a35));
    const a2 = ((i + 1) / 12) * Math.PI * 2;
    const qx = x + Math.cos(a2) * R, qz = z + Math.sin(a2) * R;
    const mx = (px + qx) / 2, mz = (pz + qz) / 2;
    const len = Math.hypot(qx - px, qz - pz);
    const ang = Math.atan2(qz - pz, qx - px);
    for (const [yy, th] of [[0.86, 0.05], [0.5, 0.04]]) {
      const dx = Math.cos(ang) * len / 2, dz = Math.sin(ang) * len / 2;
      const nx2 = -Math.sin(ang) * th, nz2 = Math.cos(ang) * th;
      props.quad([mx - dx - nx2, yy, mz - dz - nz2], [mx + dx - nx2, yy, mz + dz - nz2],
        [mx + dx + nx2, yy + th * 2, mz + dz + nz2], [mx - dx + nx2, yy + th * 2, mz - dz + nz2],
        [Math.sin(ang), 0, -Math.cos(ang)], [0, 0], [0, 0], [0, 0], [0, 0], col(0x3d3a35));
    }
  }
  // floodlit ground pool at the foot of the monument
  for (const [dx, dz] of [[3.4, 3.4], [-3.4, 3.4], [3.4, -3.4], [-3.4, -3.4]]) {
    glow.quad([x + dx - 0.3, 0.07, z + dz - 0.3], [x + dx + 0.3, 0.07, z + dz - 0.3],
      [x + dx + 0.3, 0.07, z + dz + 0.3], [x + dx - 0.3, 0.07, z + dz + 0.3],
      UP, [0, 0], [0, 0], [0, 0], [0, 0], col(0xffd9a0));
  }
}

function addPlaza(flat, props, glow, x, z, radius) {
  const ring = [], inner = [];
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    ring.push(x + Math.cos(a) * radius, z + Math.sin(a) * radius);
    inner.push(x + Math.cos(a) * (radius - 1.6), z + Math.sin(a) * (radius - 1.6));
  }
  fillPolygon(flat, ring, 0.04, col(0x8d8578));
  fillPolygon(flat, inner, 0.05, col(0x7a7368));
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.4;
    addLamp(props, glow, null, x + Math.cos(a) * (radius - 3), z + Math.sin(a) * (radius - 3), a + Math.PI);
  }
  // bollards ringing the square and a few benches facing it
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    addBox(props, x + Math.cos(a) * (radius - 0.8), z + Math.sin(a) * (radius - 0.8), 0.11, 0, 0.62, col(0x4a4640));
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.75;
    const bx = x + Math.cos(a) * (radius - 5.5), bz = z + Math.sin(a) * (radius - 5.5);
    const tx = -Math.sin(a) * 0.9, tz = Math.cos(a) * 0.9;
    addBox(props, bx, bz, 0.32, 0.42, 0.10, col(0x6b4a33));
    addBox(props, bx + tx, bz + tz, 0.09, 0, 0.42, col(0x3f3b36));
    addBox(props, bx - tx, bz - tz, 0.09, 0, 0.42, col(0x3f3b36));
  }
}

function pointInPoly(x, z, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
    const xi = pts[i], zi = pts[i + 1], xj = pts[j], zj = pts[j + 1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

// ---------- road index (nearest street for a point) ----------
function makeRoadIndex(segs) {
  const CELL = 40;
  const grid = new Map();
  const key = (cx, cz) => cx + ',' + cz;
  segs.forEach((s, i) => {
    const x0 = Math.min(s.x0, s.x1) - CELL, x1 = Math.max(s.x0, s.x1) + CELL;
    const z0 = Math.min(s.z0, s.z1) - CELL, z1 = Math.max(s.z0, s.z1) + CELL;
    for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) {
      for (let cz = Math.floor(z0 / CELL); cz <= Math.floor(z1 / CELL); cz++) {
        const k = key(cx, cz);
        let a = grid.get(k);
        if (!a) { a = []; grid.set(k, a); }
        a.push(i);
      }
    }
  });
  return {
    segs,
    nearest(x, z, maxR = 90) {
      let best = null, bd = Infinity;
      const r = Math.ceil(maxR / CELL);
      const cx0 = Math.floor(x / CELL), cz0 = Math.floor(z / CELL);
      for (let cx = cx0 - r; cx <= cx0 + r; cx++) {
        for (let cz = cz0 - r; cz <= cz0 + r; cz++) {
          const a = grid.get(key(cx, cz));
          if (!a) continue;
          for (const i of a) {
            const s = segs[i];
            const dx = s.x1 - s.x0, dz = s.z1 - s.z0;
            const L2 = dx * dx + dz * dz;
            if (L2 < 1e-6) continue;
            let t = ((x - s.x0) * dx + (z - s.z0) * dz) / L2;
            t = Math.max(0, Math.min(1, t));
            const d = Math.hypot(x - (s.x0 + t * dx), z - (s.z0 + t * dz));
            if (d < bd) { bd = d; best = s; }
          }
        }
      }
      return best ? { d: bd, seg: best, w: best.w } : null;
    },
  };
}

const FLOORS_BY_CLASS = { primary: [4, 7], secondary: [3, 6], tertiary: [3, 5], residential: [2, 4], unclassified: [2, 4], living_street: [2, 3], service: [1, 2] };

// ---------- city generation from the street network ----------
function buildCity(ctx, roadSegs, excl, opts = {}) {
  const { wallsArr, roofs, props, glow, colliders } = ctx;
  const idx = makeRoadIndex(roadSegs);
  const near = (x, z, r) => colliders.some((c) => Math.hypot(c.cx - x, c.cz - z) < c.r + r);
  const blocked = (x, z) => ctx.inPlaza(x, z) || excl.some((p) => pointInPoly(x, z, p));
  const max = opts.maxBuildings ?? 170;
  let placed = 0;

  const put = (cx, cz, ux, uz, width, depth, floors, seed, shop) => {
    const corners = [[-width / 2, -depth / 2], [width / 2, -depth / 2], [width / 2, depth / 2], [-width / 2, depth / 2]];
    const ring = [];
    for (const [u, v] of corners) ring.push(cx + ux * u - uz * v, cz + uz * u + ux * v);
    const h = floors * 3.1 + 0.6;
    const c = addBuilding(ctx, ring, h, 'yes', seed, { shop });
    if (c) { colliders.push(c); placed++; }
    return c;
  };

  // pass 1: street walls along every drivable road
  for (const s of roadSegs) {
    if (!FLOORS_BY_CLASS[s.cls]) continue;
    const dx = s.x1 - s.x0, dz = s.z1 - s.z0;
    const len = Math.hypot(dx, dz);
    if (len < 6) continue;
    const ux = dx / len, uz = dz / len;
    const [fMin, fMax] = FLOORS_BY_CLASS[s.cls];
    const shopStreet = s.cls === 'primary' || s.cls === 'secondary' || s.cls === 'tertiary';
    let t = 2 + hash01(s.id + 'a') * 8;
    while (t < len - 2) {
      const width = 8 + hash01(s.id + t + 'w') * 7;
      const depth = 9 + hash01(s.id + t + 'd') * 7;
      const step = width + 0.4 + hash01(s.id + t + 'g') * 1.6;
      for (const side of [-1, 1]) {
        const seed = s.id + ':' + Math.round(t) + ':' + side;
        if (hash01(seed) < 0.07) continue;
        const setback = 1.2 + hash01(seed + 'sb') * 2.6;
        const off = s.w / 2 + 1.8 + setback + depth / 2;
        const cx = s.x0 + ux * t - uz * off * side;
        const cz = s.z0 + uz * t + ux * off * side;
        if (near(cx, cz, 1.5)) continue;
        if (blocked(cx, cz)) continue;
        const nn = idx.nearest(cx, cz);
        if (nn && nn.d < nn.w / 2 + 1.2) continue;
        const floors = fMin + Math.floor(hash01(seed + 'f') * (fMax - fMin + 1));
        put(cx, cz, ux, uz, width, depth, floors, seed, shopStreet && hash01(seed + 's') > 0.35);
        if (placed >= max) break;
      }
      t += step;
      if (placed >= max) break;
    }
    if (placed >= max) break;
  }

  // pass 2: fill the inside of the blocks so nothing reads as an empty lot
  if (opts.massing !== true) {
    const bb = ctx.tileBBox;
    const G = 17;
    for (let x = bb[0]; x < bb[2] && placed < max; x += G) {
      for (let z = bb[1]; z < bb[3] && placed < max; z += G) {
        const jx = x + (hash01('gx' + x + z) - 0.5) * 9;
        const jz = z + (hash01('gz' + x + z) - 0.5) * 9;
        const seed = 'fill' + Math.round(jx) + ':' + Math.round(jz);
        if (hash01(seed) < 0.35) continue;
        const nn = idx.nearest(jx, jz);
        if (!nn || nn.d < 11 || nn.d > 62) continue;
        if (near(jx, jz, 4)) continue;
        if (blocked(jx, jz)) continue;
        const ang = Math.atan2(nn.seg.z1 - nn.seg.z0, nn.seg.x1 - nn.seg.x0) + Math.PI / 2;
        const width = 9 + hash01(seed + 'w') * 6;
        const depth = 10 + hash01(seed + 'd') * 6;
        const floors = 2 + Math.floor(hash01(seed + 'f') * 3);
        put(jx, jz, Math.cos(ang), Math.sin(ang), width, depth, floors, seed, false);
      }
    }
  }
  return placed;
}

// ---------- one tile -> meshes ----------
export function buildTile(tile, proj, mats, opts = {}) {
  const wallsArr = mats.walls.map(() => new Builder());
  const flat = new Builder(), roofs = new Builder(), props = new Builder();
  const glow = new Builder(), pool = new Builder(), water = new Builder();
  const colliders = [], routes = [];
  const P = (lon, lat) => [proj.x(lon), proj.z(lat)];
  const monPts = (tile.points || []).filter((p) => p[2] === 'monument').map((p) => P(p[0], p[1]));
  if (opts.monument && !monPts.length) monPts.push(P(opts.monument.lon, opts.monument.lat));
  const inPlaza = (x, z) => monPts.some((m) => Math.hypot(m[0] - x, m[1] - z) < 26);
  const ctx = { wallsArr, roofs, props, glow, colliders, inPlaza };

  const bnd = tile.n || [0, 0, 0, 0];
  const bb = [proj.x(bnd[1]), proj.z(bnd[2]), proj.x(bnd[3]), proj.z(bnd[0])];
  ctx.tileBBox = [Math.min(bb[0], bb[2]), Math.min(bb[1], bb[3]), Math.max(bb[0], bb[2]), Math.max(bb[1], bb[3])];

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
    fillPolygon(flat, pts, 0.02, col(AREA_COLORS[kind] || 0x6f6a62));
    if (kind === 'park' || kind === 'farmland' || kind === 'industrial') excl.push(pts);
    if (kind === 'park' && opts.props !== false) {
      let n = 0;
      for (let i = 0; i < pts.length && n < 40; i += 2) {
        for (let k = 0; k < 3 && n < 40; k++) {
          const jx = (hash01(id + 'tx' + i + k) - 0.5) * 9;
          const jz = (hash01(id + 'tz' + i + k) - 0.5) * 9;
          const x = pts[i] + jx, z = pts[i + 1] + jz;
          if (pointInPoly(x, z, pts) && !inPlaza(x, z)) {
            addTree(props, x, z, 0.85 + hash01(id + 's' + i + k) * 0.5, id + i + k);
            n++;
          }
        }
      }
    }
  }

  const roadSegs = [];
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
    if (!drivable) {
      ribbon(flat, pts, w, 0.11, col(0x8e8778));
      continue;
    }
    ribbon(flat, pts, w + 4.4, 0.1, col(DUSK.pavement));
    ribbon(flat, pts, w, 0.13, col(DUSK.asphalt, 0.9 + hash01(id) * 0.2));
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const x0 = pts[i], z0 = pts[i + 1], x1 = pts[i + 2], z1 = pts[i + 3];
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 1) continue;
      const dx = (x1 - x0) / len, dz = (z1 - z0) / len;
      roadSegs.push({ x0, z0, x1, z1, w, cls, id });
      // kerbs
      for (const side of [-1, 1]) {
        const ox = -dz * (w / 2 + 0.16) * side, oz = dx * (w / 2 + 0.16) * side;
        flat.quad(
          [x0 + ox - dx * 0.2, 0.21, z0 + oz - dz * 0.2], [x1 + ox + dx * 0.2, 0.21, z1 + oz + dz * 0.2],
          [x1 + ox + dx * 0.2 + ox * 0.1, 0.21, z1 + oz + dz * 0.2 + oz * 0.1], [x0 + ox - dx * 0.2 + ox * 0.1, 0.21, z0 + oz - dz * 0.2 + oz * 0.1],
          UP, [0, 0], [0, 0], [0, 0], [0, 0], col(0xb3ab9d));
      }
      // painted edge lines along both kerbs
      for (const side of [-1, 1]) {
        const ex = -dz * (w / 2 - 0.42) * side, ez = dx * (w / 2 - 0.42) * side;
        const tx = dx * 0.07, tz = dz * 0.07;
        flat.quad(
          [x0 + ex - tx, 0.147, z0 + ez - tz], [x1 + ex - tx, 0.147, z1 + ez - tz],
          [x1 + ex + tx, 0.147, z1 + ez + tz], [x0 + ex + tx, 0.147, z0 + ez + tz],
          UP, [0, 0], [0, 0], [0, 0], [0, 0], col(0xdcd6c4, 0.85));
      }
      // zebra crossing where a wide street meets the square
      if (w >= 9 && (cls === 'primary' || cls === 'secondary') && monPts.length) {
        const md = Math.min(...monPts.map((m) => Math.hypot((x0 + x1) / 2 - m[0], (z0 + z1) / 2 - m[1])));
        if (md < 95 && md > 12) {
          const nx = -dz, nz = dx;
          const half = w / 2 - 0.6;
          for (let b = -3; b <= 3; b++) {
            const cx0 = (x0 + x1) / 2 + dx * b * 1.15, cz0 = (z0 + z1) / 2 + dz * b * 1.15;
            const tx = 0.34;
            flat.quad(
              [cx0 - nx * half - dx * tx, 0.148, cz0 - nz * half - dz * tx],
              [cx0 + nx * half - dx * tx, 0.148, cz0 + nz * half - dz * tx],
              [cx0 + nx * half + dx * tx, 0.148, cz0 + nz * half + dz * tx],
              [cx0 - nx * half + dx * tx, 0.148, cz0 - nz * half + dz * tx],
              UP, [0, 0], [0, 0], [0, 0], [0, 0], col(0xe9e3d4));
          }
        }
      }
      if (w >= 9) {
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
    if (opts.props !== false) {
      const spacing = w >= 11 ? 24 : 30;
      let side = 1, k = 0;
      for (let i = 0; i + 3 < pts.length; i += 2) {
        const x0 = pts[i], z0 = pts[i + 1], x1 = pts[i + 2], z1 = pts[i + 3];
        const len = Math.hypot(x1 - x0, z1 - z0);
        if (len < 1) continue;
        const dx = (x1 - x0) / len, dz = (z1 - z0) / len;
        for (let s = 0; s < len; s += spacing) {
          const px = x0 + dx * s, pz = z0 + dz * s;
          const off = w / 2 + 1.1;
          const tx = px - dz * off * side, tz = pz + dx * off * side;
          side = -side; k++;
          if (inPlaza(tx, tz)) continue;
          if (k % 2 === 0) addLamp(props, glow, pool, tx, tz, Math.atan2(-dz * side, dx * side) + Math.PI / 2);
          else addTree(props, tx, tz, 0.75 + hash01(id + k) * 0.35, id + '' + k);
        }
      }
      // parked cars along the frontage of the wider streets
      if (w >= 9) {
        let k = 0;
        for (let i = 0; i + 3 < pts.length; i += 2) {
          const x0 = pts[i], z0 = pts[i + 1], x1 = pts[i + 2], z1 = pts[i + 3];
          const len = Math.hypot(x1 - x0, z1 - z0);
          if (len < 1) continue;
          const dx = (x1 - x0) / len, dz = (z1 - z0) / len;
          for (let s = 5; s < len; s += 10) {
            k++;
            if (hash01(id + 'p' + k) < 0.28) continue;
            const side = hash01(id + 'q' + k) > 0.5 ? 1 : -1;
            const off = w / 2 - 1.3;
            const cx = x0 + dx * s - dz * off * side, cz = z0 + dz * s + dx * off * side;
            if (inPlaza(cx, cz)) continue;
            addParkedCar(props, glow, cx, cz, Math.atan2(dz, dx), id + 'car' + k);
          }
        }
      }
    }
    if (w >= 9 && cls !== 'service') {
      const wpts = [];
      for (let i = 0; i < pts.length; i += 2) wpts.push([pts[i], pts[i + 1]]);
      if (wpts.length >= 2) routes.push({ pts: wpts, cls });
    }
  }

  for (const [id, ptsLonLat, h, kind] of tile.buildings || []) {
    const pts = [];
    for (let i = 0; i < ptsLonLat.length; i += 2) {
      const [x, z] = P(ptsLonLat[i], ptsLonLat[i + 1]);
      pts.push(x, z);
    }
    const shopStreet = roadSegs.some((s) => (s.cls === 'primary' || s.cls === 'secondary') &&
      Math.hypot((s.x0 + s.x1) / 2 - pts[0], (s.z0 + s.z1) / 2 - pts[1]) < 22);
    const c = addBuilding(ctx, pts, h, kind, String(id), { shop: shopStreet });
    if (c) colliders.push(c);
  }

  if (opts.city !== false) {
    buildCity(ctx, roadSegs, excl, {
      maxBuildings: opts.massing ? 60 : 280,
      massing: opts.massing,
    });
  }

  for (const [lon, lat, kind, name] of tile.points || []) {
    const [x, z] = P(lon, lat);
    if (kind === 'monument') { addPlaza(flat, props, glow, x, z, 30); addObelisk(props, glow, x, z); }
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
  wallsArr.forEach((b) => add(b, mats.walls[wallsArr.indexOf(b)], true, true));
  add(roofs, mats.roof, true, false);
  add(props, mats.prop, true, false);
  add(glow, mats.glow, false, false);
  add(pool, mats.pool, false, false);
  add(water, mats.water, false, false);

  return { group, colliders, routes };
}
