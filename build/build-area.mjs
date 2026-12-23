#!/usr/bin/env node
// Build a static tile set for one area from OpenStreetMap.
//
//   node build/build-area.mjs --name "fayoum-obelisk" --label "الفيوم — ميدان المسلة" \
//        --bbox "29.3118,30.8470,29.3212,30.8582" --out tiles --context-rings 1
//
// Any area works: pass a different bbox and the same code produces its tiles.
// The browser can also run the same query live for a tile that is missing or
// past its TTL, using src/features.mjs (identical parsing rules).

import fs from 'node:fs';
import path from 'node:path';
import {
  tilesForBBox, tileBounds, lonToTileX, latToTileY, simplifyFlat, ringCentroid, ringAreaM2, ringBBox,
} from '../src/geom.mjs';
import { parseElements, overpassQuery, OVERPASS_ENDPOINTS, DRIVABLE } from '../src/features.mjs';

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) args[a.slice(2)] = process.argv[i + 1]?.startsWith('--') ? true : process.argv[++i];
}
const bbox = (args.bbox || '').split(',').map(Number);
if (bbox.length !== 4 || bbox.some((v) => !isFinite(v))) {
  console.error('need --bbox south,west,north,east');
  process.exit(1);
}
const name = args.name || 'area';
const label = args.label || name;
const outDir = path.resolve(args.out || 'tiles');
const detailZ = Number(args.detail || 17);
const coarseZ = Number(args.coarse || 15);
const rings = Number(args['context-rings'] ?? 1);
const ttlDays = Number(args.ttl || 14);
const spawn = args.spawn ? args.spawn.split(',').map(Number) : [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2];
const heading = Number(args.heading ?? 0);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchOverpass(query, tries = 5) {
  let wait = 4000;
  for (let i = 0; i < tries; i++) {
    for (const ep of OVERPASS_ENDPOINTS) {
      try {
        const res = await fetch(ep, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'fayoum3d-tile-builder/1.0' },
          body: new URLSearchParams({ data: query }),
        });
        const text = await res.text();
        if (res.ok && text.trim().startsWith('{')) return JSON.parse(text);
        console.error(`  ${ep} -> ${res.status} ${text.slice(0, 90).replace(/\s+/g, ' ')}`);
      } catch (e) {
        console.error(`  ${ep} -> ${e.message}`);
      }
      await sleep(1500);
    }
    console.error(`retrying in ${wait}ms`);
    await sleep(wait);
    wait *= 2;
  }
  throw new Error('overpass failed');
}

function tileOf(lon, lat, z) {
  return { x: lonToTileX(lon, z), y: latToTileY(lat, z) };
}

// --- 1. which tiles to bake: snap the area to whole coarse cells so every
// level-of-detail swap has all 16 fine children present.
const coarseCells = new Set();
for (const t of tilesForBBox(bbox, coarseZ)) coarseCells.add(`${t.x},${t.y}`);
const detailTiles = [];
for (const key of coarseCells) {
  const [x, y] = key.split(',').map(Number);
  const ratio = Math.pow(2, detailZ - coarseZ);
  for (let dx = 0; dx < ratio; dx++) for (let dy = 0; dy < ratio; dy++) {
    detailTiles.push({ z: detailZ, x: x * ratio + dx, y: y * ratio + dy });
  }
}
// coarse ring around the detailed cells, so the horizon is not empty
const contextCells = new Set(coarseCells);
for (let r = 1; r <= rings; r++) {
  for (const key of [...contextCells]) {
    const [x, y] = key.split(',').map(Number);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) contextCells.add(`${x + dx},${y + dy}`);
  }
}
const cellBox = (k) => tileBounds(+k.split(',')[0], +k.split(',')[1], coarseZ);
const fetchBox = [
  Math.min(...[...contextCells].map((k) => cellBox(k)[0])),
  Math.min(...[...contextCells].map((k) => cellBox(k)[1])),
  Math.max(...[...contextCells].map((k) => cellBox(k)[2])),
  Math.max(...[...contextCells].map((k) => cellBox(k)[3])),
];

// --- 2. fetch
console.error(`fetching OSM for ${fetchBox.map((v) => v.toFixed(5)).join(',')}`);
const raw = await fetchOverpass(overpassQuery(fetchBox));
const feats = parseElements(raw.elements || []);
console.error(`parsed: ${feats.roads.length} roads, ${feats.buildings.length} buildings, ${feats.areas.length} areas, ${feats.points.length} points`);

const detailKeys = new Set(detailTiles.map((t) => `${t.x},${t.y}`));
const buckets = new Map();
function bucket(z, x, y) {
  const k = `${z}/${x}/${y}`;
  let b = buckets.get(k);
  if (!b) { b = { z, x, y, roads: [], buildings: [], areas: [], points: [] }; buckets.set(k, b); }
  return b;
}
for (const t of detailTiles) bucket(detailZ, t.x, t.y);
for (const key of contextCells) {
  const [x, y] = key.split(',').map(Number);
  bucket(coarseZ, x, y);
}

const r5 = (v) => Math.round(v * 1e5) / 1e5;

// --- 3. roads: split each polyline at tile boundaries (segment midpoint decides)
let roadSegs = 0;
for (const r of feats.roads) {
  let cur = null, curKey = '';
  for (let i = 0; i + 3 < r.pts.length; i += 2) {
    const lon = (r.pts[i] + r.pts[i + 2]) / 2, lat = (r.pts[i + 1] + r.pts[i + 3]) / 2;
    const t = tileOf(lon, lat, detailZ);
    const key = `${t.x},${t.y}`;
    if (key !== curKey) {
      if (cur && cur.length >= 4) pushRoad(r, cur, curKey);
      cur = [r.pts[i], r.pts[i + 1]];
      curKey = key;
    }
    cur.push(r.pts[i + 2], r.pts[i + 3]);
  }
  if (cur && cur.length >= 4) pushRoad(r, cur, curKey);
}
function pushRoad(r, pts, key) {
  const [x, y] = key.split(',').map(Number);
  if (!detailKeys.has(key)) return;
  const b = buckets.get(`${detailZ}/${x}/${y}`);
  if (!b) return;
  roadSegs++;
  b.roads.push([r.id, r.cls, pts.map(r5), r.name || '']);
}

// --- 4. buildings and areas: centroid decides the tile
function addDetail(list, item, key) {
  const [x, y] = key.split(',').map(Number);
  if (!detailKeys.has(key)) return;
  buckets.get(`${detailZ}/${x}/${y}`)?.[list].push(item);
}
function addCoarse(list, item, lon, lat) {
  const cb = buckets.get(`${coarseZ}/${lonToTileX(lon, coarseZ)}/${latToTileY(lat, coarseZ)}`);
  if (cb) cb[list].push(item);
}

const buildingStats = { total: 0, kept: 0 };
for (const b of feats.buildings) {
  buildingStats.total++;
  const c = ringCentroid(b.pts);
  const t = tileOf(c[0], c[1], detailZ);
  addDetail('buildings', [b.id, b.pts.map(r5), b.h, b.kind], `${t.x},${t.y}`);
  if (b.area > 90) {
    buildingStats.kept++;
    addCoarse('buildings', [b.id, simplifyFlat(b.pts, 0.00005).map(r5), b.h, b.kind], c[0], c[1]);
  }
}
for (const a of feats.areas) {
  const c = ringCentroid(a.pts);
  const t = tileOf(c[0], c[1], detailZ);
  addDetail('areas', [a.id, a.kind, a.pts.map(r5)], `${t.x},${t.y}`);
  addCoarse('areas', [a.id, a.kind, simplifyFlat(a.pts, 0.00007).map(r5)], c[0], c[1]);
}
for (const p of feats.points) {
  const t = tileOf(p[0], p[1], detailZ);
  const key = `${t.x},${t.y}`;
  if (detailKeys.has(key)) buckets.get(`${detailZ}/${t.x}/${t.y}`)?.points.push(p);
  if (['monument', 'mosque', 'market', 'school'].includes(p[2])) {
    const cx = lonToTileX(p[0], coarseZ), cy = latToTileY(p[1], coarseZ);
    const cb = buckets.get(`${coarseZ}/${cx}/${cy}`);
    if (cb) cb.points.push(p);
  }
}

// --- 5. write
const built = new Date().toISOString();
let bytes = 0, files = 0;
const index = { [detailZ]: [], [coarseZ]: [] };
for (const b of buckets.values()) {
  const bnd = tileBounds(b.x, b.y, b.z);
  const payload = {
    z: b.z, x: b.x, y: b.y, built,
    n: bnd.map((v) => Math.round(v * 1e6) / 1e6),
    roads: b.roads, buildings: b.buildings, areas: b.areas, points: b.points,
  };
  const dir = path.join(outDir, String(b.z), String(b.x));
  fs.mkdirSync(dir, { recursive: true });
  const txt = JSON.stringify(payload);
  fs.writeFileSync(path.join(dir, `${b.y}.json`), txt);
  bytes += txt.length;
  files++;
  (index[b.z] ||= []).push([b.x, b.y]);
}

const manifest = {
  areaId: name,
  name: label,
  bbox: fetchBox,
  detailZ,
  coarseZ,
  spawn: { lat: spawn[0], lon: spawn[1], heading },
  ttlDays,
  built,
  source: 'OpenStreetMap contributors (ODbL)',
  tiles: index,
  endpoints: OVERPASS_ENDPOINTS,
};
fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 1));

console.log(JSON.stringify({
  area: name, files, kb: Math.round(bytes / 1024),
  detailTiles: index[detailZ].length, coarseTiles: (index[coarseZ] || []).length,
  roads: feats.roads.length, roadSegs,
  buildings: buildingStats,
  areas: feats.areas.length, points: feats.points.length,
}, null, 1));
