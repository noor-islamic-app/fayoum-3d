// Shared geometry + Web Mercator helpers.
// Used by the offline tile builder (Node) and by the browser's live tile fallback.

export const M_PER_DEG_LAT = 111320;

export function mPerDegLon(lat) {
  return M_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180);
}

// Web Mercator slippy-tile math (standard z/x/y, same grid OSM uses).
export function lonToTileX(lon, z) {
  return Math.floor(((lon + 180) / 360) * Math.pow(2, z));
}
export function latToTileY(lat, z) {
  const r = (lat * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * Math.pow(2, z);
  return Math.floor(y);
}
export function tileXToLon(x, z) {
  return (x / Math.pow(2, z)) * 360 - 180;
}
export function tileYToLat(y, z) {
  const n = Math.PI - (2 * Math.PI * y) / Math.pow(2, z);
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}
// [south, west, north, east]
export function tileBounds(x, y, z) {
  return [tileYToLat(y + 1, z), tileXToLon(x, z), tileYToLat(y, z), tileXToLon(x + 1, z)];
}
export function tilesForBBox(bbox, z) {
  const [s, w, n, e] = bbox;
  const out = [];
  const x0 = lonToTileX(w, z), x1 = lonToTileX(e - 1e-9, z);
  const y0 = latToTileY(n - 1e-9, z), y1 = latToTileY(s, z);
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push({ z, x, y });
  return out;
}

// Flat [lon,lat,...] helpers
export function ringBBox(flat) {
  let s = Infinity, w = Infinity, n = -Infinity, e = -Infinity;
  for (let i = 0; i < flat.length; i += 2) {
    const lon = flat[i], lat = flat[i + 1];
    if (lat < s) s = lat;
    if (lat > n) n = lat;
    if (lon < w) w = lon;
    if (lon > e) e = lon;
  }
  return [s, w, n, e];
}
export function ringCentroid(flat) {
  const b = ringBBox(flat);
  return [(b[1] + b[3]) / 2, (b[0] + b[2]) / 2];
}
export function ringAreaM2(flat) {
  // shoelace on a local equirectangular projection
  if (flat.length < 6) return 0;
  const lat0 = flat[1];
  const kx = mPerDegLon(lat0), ky = M_PER_DEG_LAT;
  let a = 0;
  const n = flat.length / 2;
  for (let i = 0; i < n; i++) {
    const x1 = flat[i * 2] * kx, y1 = flat[i * 2 + 1] * ky;
    const j = (i + 1) % n;
    const x2 = flat[j * 2] * kx, y2 = flat[j * 2 + 1] * ky;
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

// Ramer-Douglas-Peucker on a flat [lon,lat,...] line
export function simplifyFlat(flat, tolDeg) {
  if (flat.length <= 4) return flat.slice();
  const pts = [];
  for (let i = 0; i < flat.length; i += 2) pts.push([flat[i], flat[i + 1]]);
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const tol2 = tolDeg * tolDeg;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let best = -1, bestD = tol2;
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = pts[i];
      let d;
      if (len2 === 0) d = (px - ax) ** 2 + (py - ay) ** 2;
      else {
        let t = ((px - ax) * dx + (py - ay) * dy) / len2;
        t = Math.max(0, Math.min(1, t));
        d = (px - (ax + t * dx)) ** 2 + (py - (ay + t * dy)) ** 2;
      }
      if (d > bestD) { bestD = d; best = i; }
    }
    if (best > 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  const out = [];
  for (let i = 0; i < pts.length; i++) if (keep[i]) out.push(pts[i][0], pts[i][1]);
  return out;
}

// deterministic 0..1 hash from an id string
export function hash01(id) {
  let h = 2166136261 >>> 0;
  const s = String(id);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h / 4294967295;
}
