// Turn raw Overpass JSON into the small feature set the scene renders.
// Shared by the tile builder (Node) and by the browser live-refresh path,
// so a live-fetched tile and a baked tile are produced by the same rules.

import { ringAreaM2, ringBBox, hash01 } from './geom.mjs';

export const ROAD_WIDTH = {
  motorway: 16, trunk: 15, primary: 14, primary_link: 7,
  secondary: 11, secondary_link: 6, tertiary: 9, tertiary_link: 5,
  residential: 7, living_street: 6, unclassified: 6, service: 4.5,
  pedestrian: 9, footway: 2.5, path: 2, steps: 2, cycleway: 2.5, track: 3,
};
const DRIVABLE = new Set(['motorway', 'trunk', 'primary', 'primary_link', 'secondary', 'secondary_link',
  'tertiary', 'tertiary_link', 'residential', 'living_street', 'unclassified', 'service']);

export function roadClass(t) {
  const hw = t.highway;
  if (!hw || !(hw in ROAD_WIDTH)) return null;
  return hw;
}

// Rough floor-height model. OSM in Fayoum has almost no height/levels tags,
// so this is the documented approximation (see README).
function buildingHeight(tags, areaM2) {
  if (tags.height) {
    const h = parseFloat(String(tags.height).replace(',', '.'));
    if (isFinite(h) && h > 1 && h < 200) return h;
  }
  if (tags['building:levels']) {
    const l = parseFloat(tags['building:levels']);
    if (isFinite(l) && l > 0 && l < 60) return l * 3.1 + 0.6;
  }
  const kind = tags.building || 'yes';
  const r = hash01(tags._id || Math.random());
  const floor = 3.1;
  if (kind === 'garage' || kind === 'garages' || kind === 'shed' || kind === 'roof' || kind === 'hut') return 3;
  if (kind === 'mosque' || kind === 'church') return 3 * 4 + r * 2;
  if (kind === 'school' || kind === 'hospital' || kind === 'university') return 3 * 3 + r * 2;
  if (kind === 'industrial' || kind === 'warehouse' || kind === 'factory') return 4 * 2 + r * 2;
  if (kind === 'apartments' || kind === 'hotel') return floor * (4 + Math.floor(r * 3)) + 0.6;
  if (kind === 'retail' || kind === 'commercial' || kind === 'office') return floor * (3 + Math.floor(r * 3)) + 0.6;
  // generic building=yes: bigger footprint -> more floors, capped at 7
  const sizeBonus = areaM2 > 900 ? 2 : areaM2 > 400 ? 1 : 0;
  return floor * (2 + sizeBonus + Math.floor(r * 3)) + 0.6;
}

function areaKind(tags) {
  if (tags.natural === 'water' || tags.waterway || tags.water) return 'water';
  if (tags.landuse === 'reservoir' || tags.landuse === 'basin') return 'water';
  const l = tags.leisure;
  if (l === 'park' || l === 'garden' || l === 'common' || l === 'pitch' || l === 'playground' || l === 'garden:botanical') return 'park';
  if (tags.landuse === 'residential') return 'residential';
  if (tags.landuse === 'farmland' || tags.landuse === 'orchard' || tags.landuse === 'meadow') return 'farmland';
  if (tags.landuse === 'industrial' || tags.landuse === 'brownfield' || tags.landuse === 'construction') return 'industrial';
  if (tags.landuse === 'retail' || tags.landuse === 'commercial' || tags.amenity === 'marketplace') return 'retail';
  if (tags.landuse === 'cemetery') return 'cemetery';
  return null;
}

function pointKind(tags) {
  if (tags.historic === 'monument' || tags.historic === 'memorial' || tags.man_made === 'obelisk') return 'monument';
  if (tags.tourism === 'attraction' || tags.tourism === 'artwork') return 'monument';
  if (tags.highway === 'street_lamp') return 'lamp';
  if (tags.natural === 'tree') return 'tree';
  if (tags.amenity === 'place_of_worship') return 'mosque';
  if (tags.amenity === 'school' || tags.amenity === 'university' || tags.amenity === 'kindergarten') return 'school';
  if (tags.amenity === 'hospital' || tags.amenity === 'clinic') return 'hospital';
  if (tags.amenity === 'fuel') return 'fuel';
  if (tags.amenity === 'marketplace') return 'market';
  if (tags.amenity === 'bank') return 'bank';
  if (tags.amenity === 'cafe' || tags.amenity === 'restaurant' || tags.amenity === 'fast_food') return 'cafe';
  if (tags.amenity === 'pharmacy') return 'pharmacy';
  if (tags.amenity === 'bus_station' || tags.highway === 'bus_stop') return 'bus';
  if (tags.amenity === 'bench' || tags.amenity === 'fountain') return 'furniture';
  return null;
}

function flatFromGeometry(geometry) {
  if (!geometry || geometry.length < 2) return null;
  const out = new Array(geometry.length * 2);
  for (let i = 0; i < geometry.length; i++) {
    out[i * 2] = geometry[i].lon;
    out[i * 2 + 1] = geometry[i].lat;
  }
  return out;
}

// stitch multipolygon outer members into rings
function relationRings(rel) {
  const segs = [];
  for (const m of rel.members || []) {
    if (m.type !== 'way' || (m.role !== 'outer' && m.role !== '')) continue;
    const g = m.geometry;
    if (!g || g.length < 2) continue;
    segs.push(g.map((p) => [p.lon, p.lat]));
  }
  const rings = [];
  while (segs.length) {
    let ring = segs.shift();
    let grew = true;
    while (grew && segs.length) {
      grew = false;
      const head = ring[0], tail = ring[ring.length - 1];
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        const s0 = s[0], s1 = s[s.length - 1];
        const eq = (a, b) => Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7;
        if (eq(tail, s0)) { ring = ring.concat(s.slice(1)); segs.splice(i, 1); grew = true; break; }
        if (eq(tail, s1)) { ring = ring.concat(s.slice(1).reverse()); segs.splice(i, 1); grew = true; break; }
        if (eq(head, s1)) { ring = s.slice(0, -1).concat(ring); segs.splice(i, 1); grew = true; break; }
        if (eq(head, s0)) { ring = s.slice(1).reverse().concat(ring); segs.splice(i, 1); grew = true; break; }
      }
    }
    if (ring.length >= 4) rings.push(ring);
  }
  return rings;
}

const r6 = (v) => Math.round(v * 1e6) / 1e6;

export function parseElements(elements) {
  const roads = [], buildings = [], areas = [], points = [];

  for (const el of elements) {
    const t = el.tags || {};
    if (!t || Object.keys(t).length === 0) continue;

    if (el.type === 'node') {
      const kind = pointKind(t);
      if (kind) points.push([r6(el.lon), r6(el.lat), kind, (t.name || '').slice(0, 40)]);
      continue;
    }

    let rings = [];
    if (el.type === 'way') {
      const g = el.geometry;
      if (g && g.length >= 2) rings = [g.map((p) => [p.lon, p.lat])];
    } else if (el.type === 'relation') {
      rings = relationRings(el);
    }
    if (!rings.length) continue;

    for (const ringArr of rings) {
      const flat = [];
      for (const p of ringArr) flat.push(r6(p[0]), r6(p[1]));
      if (flat.length < 4) continue;
      const bbox = ringBBox(flat);

      if (t.building || t['building:part']) {
        const a = ringAreaM2(flat);
        if (a < 8) continue;
        const h = buildingHeight({ ...t, _id: el.id }, a);
        buildings.push({ id: el.id, pts: flat, h: Math.round(h * 10) / 10, kind: t.building || 'yes', bbox, area: a });
        continue;
      }

      if (t.highway && el.type === 'way' && roadClass(t)) {
        roads.push({ id: el.id, cls: t.highway, pts: flat, name: (t.name || '').slice(0, 48), bbox });
        continue;
      }
      if (t.highway === 'footway' || t.highway === 'path' || t.highway === 'pedestrian' || t.highway === 'steps' || t.highway === 'cycleway') {
        roads.push({ id: el.id, cls: t.highway, pts: flat, name: (t.name || '').slice(0, 48), bbox, foot: true });
        continue;
      }
      if (t.waterway && el.type === 'way') {
        roads.push({ id: el.id, cls: 'canal', pts: flat, name: (t.name || '').slice(0, 48), bbox });
        continue;
      }

      const ak = areaKind(t);
      if (ak) {
        const a = ringAreaM2(flat);
        if (a < 40) continue;
        areas.push({ id: el.id, kind: ak, pts: flat, bbox, area: a });
      }
    }
  }
  return { roads, buildings, areas, points };
}

export { DRIVABLE, buildingHeight, areaKind };

// The one Overpass query both the builder and the browser use for a bbox.
export function overpassQuery(bbox) {
  const b = bbox.map((v) => v.toFixed(6)).join(',');
  return `[out:json][timeout:120];
(
  way["building"](${b});
  way["building:part"](${b});
  way["highway"](${b});
  way["waterway"](${b});
  way["natural"="water"](${b});
  relation["natural"="water"](${b});
  way["leisure"](${b});
  relation["leisure"](${b});
  way["landuse"](${b});
  relation["landuse"](${b});
  node["natural"="tree"](${b});
  node["highway"~"street_lamp|bus_stop" ](${b});
  way["barrier"](${b});
  node["historic"](${b});
  way["historic"](${b});
  node["man_made"="obelisk"](${b});
  node["tourism"~"attraction|artwork"](${b});
  node["amenity"](${b});
  way["amenity"](${b});
);
out geom;`;
}

export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

// Normalise parsed features into the compact per-tile payload the scene renders.
// Used by the browser when a tile is missing or past its TTL and is fetched live.
export function toTilePayload(feats, z, x, y, built) {
  const r5 = (v) => Math.round(v * 1e5) / 1e5;
  return {
    z, x, y, built,
    roads: feats.roads.map((r) => [r.id, r.cls, r.pts.map(r5), r.name || '']),
    buildings: feats.buildings.map((b) => [b.id, b.pts.map(r5), b.h, b.kind]),
    areas: feats.areas.map((a) => [a.id, a.kind, a.pts.map(r5)]),
    points: feats.points,
  };
}
