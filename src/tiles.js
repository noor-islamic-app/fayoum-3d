import * as THREE from 'three';
import { tileBounds, lonToTileX, latToTileY } from './geom.mjs';
import { parseElements, overpassQuery, toTilePayload, OVERPASS_ENDPOINTS } from './features.mjs';
import { buildTile } from './render.js';

const DETAIL_MARGIN_M = 230;   // start prefetching the next cell this close to its edge
const COARSE_RADIUS_M = 2600;  // how far the low-detail ring reaches
const MAX_PARALLEL = 4;

export class TileManager {
  constructor({ base, proj, mats, scene, opts, onStatus }) {
    this.base = base;
    this.proj = proj;
    this.mats = mats;
    this.scene = scene;
    this.opts = opts;
    this.onStatus = onStatus || (() => {});
    this.cells = new Map();      // "cx,cy" -> cell state
    this.tiles = new Map();      // "z/x/y" -> { state, data, group, refs }
    this.mem = new Map();        // parsed payload cache, survives unload
    this.queue = [];
    this.active = 0;
    this.liveBudget = opts.live === false ? 0 : 8;
    this.liveUsed = 0;
    this.staleTried = new Set();
    this.manifest = null;
    this.detailSet = new Set();
    this.coarseSet = new Set();
    this.routes = [];
  }

  async init() {
    const res = await fetch(`${this.base}tiles/manifest.json`, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`manifest ${res.status}`);
    this.manifest = await res.json();
    const dz = this.manifest.detailZ, cz = this.manifest.coarseZ;
    for (const [x, y] of this.manifest.tiles[dz] || []) this.detailSet.add(`${x},${y}`);
    for (const [x, y] of this.manifest.tiles[cz] || []) this.coarseSet.add(`${x},${y}`);
    this.dz = dz; this.cz = cz;
    this.ratio = Math.pow(2, dz - cz);
    this.ttlMs = (this.manifest.ttlDays || 14) * 864e5;
    this.areaGroup = new THREE.Group();
    this.scene.add(this.areaGroup);
    return this.manifest;
  }

  childrenOf(cx, cy) {
    const out = [];
    for (let dx = 0; dx < this.ratio; dx++) for (let dy = 0; dy < this.ratio; dy++) {
      const x = cx * this.ratio + dx, y = cy * this.ratio + dy;
      if (this.detailSet.has(`${x},${y}`)) out.push([x, y]);
    }
    return out;
  }

  update(camPos) {
    if (!this.manifest) return;
    const lon = this.proj.lon(camPos.x), lat = this.proj.lat(camPos.z);
    const cx = lonToTileX(lon, this.cz), cy = latToTileY(lat, this.cz);

    // coarse tiles near the camera
    const wanted = new Set();
    for (let dx = -3; dx <= 3; dx++) {
      for (let dy = -3; dy <= 3; dy++) {
        const x = cx + dx, y = cy + dy;
        if (!this.coarseSet.has(`${x},${y}`)) continue;
        const b = tileBounds(x, y, this.cz);
        const [px, pz] = [this.proj.x((b[1] + b[3]) / 2), this.proj.z((b[0] + b[2]) / 2)];
        if (Math.hypot(px - camPos.x, pz - camPos.z) < COARSE_RADIUS_M) wanted.add(`${x},${y}`);
      }
    }
    for (const key of wanted) this.ensureCoarse(key);
    for (const [key, cell] of this.cells) {
      if (!wanted.has(key) && !cell.detailWanted) this.unloadCell(key);
    }

    // detail cells: the one we are in, plus a neighbour when we get close to its edge
    const cells = new Set([`${cx},${cy}`]);
    const b = tileBounds(cx, cy, this.cz);
    const west = this.proj.x(b[1]), east = this.proj.x(b[3]), north = this.proj.z(b[2]), south = this.proj.z(b[0]);
    const nearW = camPos.x - west < DETAIL_MARGIN_M, nearE = east - camPos.x < DETAIL_MARGIN_M;
    const nearN = camPos.z - north < DETAIL_MARGIN_M, nearS = south - camPos.z < DETAIL_MARGIN_M;
    if (nearW) cells.add(`${cx - 1},${cy}`);
    if (nearE) cells.add(`${cx + 1},${cy}`);
    if (nearN) cells.add(`${cx},${cy - 1}`);
    if (nearS) cells.add(`${cx},${cy + 1}`);
    if (nearW && nearN) cells.add(`${cx - 1},${cy - 1}`);
    if (nearE && nearN) cells.add(`${cx + 1},${cy - 1}`);
    if (nearW && nearS) cells.add(`${cx - 1},${cy + 1}`);
    if (nearE && nearS) cells.add(`${cx + 1},${cy + 1}`);

    for (const [key, cell] of this.cells) {
      if (!cells.has(key) && cell.detailWanted) {
        cell.detailWanted = false;
        if (cell.detailGroup) cell.detailGroup.visible = false;
        if (cell.coarseGroup) cell.coarseGroup.visible = true;
        for (const t of cell.children) this.releaseTile(`${this.dz}/${t[0]}/${t[1]}`);
        cell.loaded.clear();
      }
    }
    for (const key of cells) this.ensureDetail(key);
    this.onStatus(this.stats());
  }

  stats() {
    let loaded = 0;
    for (const t of this.tiles.values()) if (t.state === 'ready') loaded++;
    return { tiles: loaded, live: this.liveUsed, budget: this.liveBudget };
  }

  cell(key) {
    let c = this.cells.get(key);
    if (!c) {
      c = { key, coarseGroup: null, detailGroup: null, children: [], loaded: new Set(), detailWanted: false, avail: 0 };
      this.cells.set(key, c);
    }
    return c;
  }

  ensureCoarse(key) {
    const cell = this.cell(key);
    if (cell.coarseGroup || cell.coarseLoading) return;
    const [x, y] = key.split(',').map(Number);
    cell.coarseLoading = true;
    this.enqueue(`${this.cz}/${x}/${y}`, (tile) => {
      cell.coarseLoading = false;
      if (!tile) return;
      const built = buildTile(tile, this.proj, this.mats, { shadows: this.opts.shadows, props: false, massing: true, monument: this.manifest.monument });
      cell.coarseGroup = built.group;
      this.areaGroup.add(built.group);
      this.tiles.get(`${this.cz}/${x}/${y}`).group = built.group;
      if (cell.detailGroup && cell.loaded.size === cell.avail && cell.avail > 0) built.group.visible = false;
    });
  }

  ensureDetail(key) {
    const cell = this.cell(key);
    if (cell.detailWanted) return;
    const [cx, cy] = key.split(',').map(Number);
    const kids = this.childrenOf(cx, cy);
    if (!kids.length) return;
    cell.detailWanted = true;
    cell.children = kids;
    cell.avail = kids.length;
    if (!cell.detailGroup) {
      cell.detailGroup = new THREE.Group();
      this.areaGroup.add(cell.detailGroup);
      cell.detailGroup.visible = false;
    }
    for (const [x, y] of kids) {
      const k = `${this.dz}/${x}/${y}`;
      this.retainTile(k, (tile) => {
        if (!tile || !cell.detailWanted) return;
        if (cell.loaded.has(k)) return;
        const built = buildTile(tile, this.proj, this.mats, { shadows: this.opts.shadows, props: true, monument: this.manifest.monument });
        built.group.userData.tileKey = k;
        cell.detailGroup.add(built.group);
        cell.loaded.add(k);
        const t = this.tiles.get(k);
        if (t) { t.group = built.group; t.colliders = built.colliders; }
        this.routes.push(...built.routes);
        this.onStatus(this.stats());
        if (cell.loaded.size >= cell.avail) {
          cell.detailGroup.visible = true;
          if (cell.coarseGroup) cell.coarseGroup.visible = false;
        }
      });
    }
  }

  unloadCell(key) {
    const cell = this.cells.get(key);
    if (!cell) return;
    if (cell.coarseGroup) { this.areaGroup.remove(cell.coarseGroup); disposeGroup(cell.coarseGroup); cell.coarseGroup = null; }
    if (cell.detailGroup) { this.areaGroup.remove(cell.detailGroup); disposeGroup(cell.detailGroup); cell.detailGroup = null; }
    for (const t of cell.children) this.releaseTile(`${this.dz}/${t[0]}/${t[1]}`);
    this.cells.delete(key);
  }

  collidersNear(x, z, r) {
    const out = [];
    for (const t of this.tiles.values()) {
      if (!t.colliders) continue;
      for (const c of t.colliders) {
        if (Math.abs(c.cx - x) < r + c.r && Math.abs(c.cz - z) < r + c.r) out.push(c);
      }
    }
    return out;
  }

  // ---- tile fetch + cache ----
  enqueue(key, cb) {
    this.queue.push({ key, cb });
    this.pump();
  }

  retainTile(key, cb) {
    const t = this.tiles.get(key);
    if (t && t.state === 'ready') { cb(t.data); return; }
    if (t && t.state === 'loading') { t.waiters.push(cb); return; }
    this.tiles.set(key, { state: 'loading', data: null, waiters: [cb], group: null });
    this.enqueue(key, null, true);
  }

  releaseTile(key) {
    const t = this.tiles.get(key);
    if (!t) return;
    if (t.group) { t.group.parent?.remove(t.group); disposeGroup(t.group); }
    this.tiles.delete(key);
  }

  async pump() {
    while (this.active < MAX_PARALLEL && this.queue.length) {
      const job = this.queue.shift();
      this.active++;
      this.load(job.key)
        .then((data) => {
          const t = this.tiles.get(job.key);
          if (t) { t.state = 'ready'; t.data = data; }
          if (job.cb) job.cb(data);
          if (t && t.waiters) { const w = t.waiters; t.waiters = []; for (const fn of w) fn(data); }
          this.onStatus(this.stats());
        })
        .catch(() => {
          const t = this.tiles.get(job.key);
          if (t) { t.state = 'error'; const w = t.waiters || []; t.waiters = []; for (const fn of w) fn(null); }
        })
        .finally(() => { this.active--; this.pump(); });
    }
  }

  async load(key) {
    const [z, x, y] = key.split('/').map(Number);
    if (this.mem.has(key)) {
      const cached = this.mem.get(key);
      if (Date.now() - Date.parse(cached.built) < this.ttlMs) return cached;
      if (this.staleTried.has(key)) return cached;
    }
    let data = null;
    try {
      const res = await fetch(`${this.base}tiles/${z}/${x}/${y}.json`, { cache: 'default' });
      if (res.ok) data = await res.json();
    } catch (e) { /* fall through to live */ }
    const stale = data ? Date.now() - Date.parse(data.built) > this.ttlMs : false;
    if ((!data || stale) && this.liveBudget > 0 && this.opts.live !== false) {
      this.staleTried.add(key);
      const live = await this.fetchLive(z, x, y);
      if (live) { this.liveBudget--; this.liveUsed++; data = live; }
    }
    if (data) this.mem.set(key, data);
    return data;
  }

  async fetchLive(z, x, y) {
    const bbox = tileBounds(x, y, z);
    const q = overpassQuery(bbox);
    for (const ep of OVERPASS_ENDPOINTS) {
      try {
        const res = await fetch(ep, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ data: q }),
        });
        if (!res.ok) continue;
        const json = await res.json();
        const feats = parseElements(json.elements || []);
        return toTilePayload(feats, z, x, y, new Date().toISOString());
      } catch (e) { /* try next endpoint */ }
    }
    return null;
  }
}

function disposeGroup(g) {
  g.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
  });
}
