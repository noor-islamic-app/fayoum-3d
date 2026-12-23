# عيّنة 3D من الخرايط المفتوحة — الفيوم

A small walkable/rideable 3D street sample built from OpenStreetMap data with three.js.
Area shipped: **ميدان المسلة (Obelisk Square), Fayoum** — the roundabout with the Senusret I
obelisk in the middle, plus the streets and blocks around it (~2.1 km × 2.1 km of data).

Open `index.html` (or the hosted link). Controls: drag to look, WASD / arrows to move on a
keyboard, the left side of the screen is a thumb-stick on a phone. The button switches
مشي / عجلة / عربية (walk / bike / car).

## How the data pipeline works

An **area is a parameter**. Everything below takes a bounding box and produces the scene.

```
node build/build-area.mjs --name <area-id> --label "<display name>" \
  --bbox "south,west,north,east" --out tiles --context-rings 1 --ttl 14 \
  --spawn "<lat>,<lon>" --heading <deg>
```

* `src/features.mjs` — the single Overpass query for a bbox and the parsing rules that turn
  raw OSM tags into roads, building footprints + heights, areas, water and points. **The same
  module runs in the browser**, so a tile fetched live and a tile baked offline come out
  identical.
* `build/build-area.mjs` — snaps the requested bbox to whole `z15` cells, fetches that, splits
  the features into `z17` tiles (detail) and `z15` tiles (coarse, simplified outlines, no
  street furniture).
* `src/tiles.js` — streams tiles around the camera. Detail is loaded per `z15` cell (all 16 of
  its `z17` children); the coarse tile of that cell stays visible until all 16 are in, then
  swaps out, so nothing is drawn twice. Coarse tiles load within ~2.6 km for the horizon.
* `src/render.js` — geometry: road ribbons, pavements, lane dashes, extruded footprints with a
  window texture, trees, lamp posts, the obelisk, water.

### Refreshing the data

Each tile carries a `built` timestamp and the manifest carries `ttlDays` (14 here).
When a tile is older than the TTL, the browser re-fetches **that tile's bbox from Overpass**
and renders the fresh copy; the same path is used when a tile is missing entirely, which is how
an area that was never baked still works (`index.html?lat=..&lon=..`). Live fetches are capped
at 8 per session and cached in memory, and the static tiles are served from the HTTP cache.

## What is from the map and what is approximated

From OSM: road network and classes, building footprints (1064 buildings in the fetched area),
park/garden/water polygons, the canal centreline, the obelisk position, mosques/schools/hospitals.

Approximated:
* **Heights** — only 1 building in the area has a `height`/`building:levels` tag, so heights come
  from footprint size and building type (2–7 floors). This is the biggest approximation.
* **Street-side buildings** — OSM maps only a fraction of Fayoum's buildings, so empty frontage
  along roads is filled with procedural blocks (deterministic, skipped near real buildings,
  parks, water and the obelisk). Turn it off with `?infill=0`.
* Trees, lamp posts, cars, facade colours, window pattern, water animation, sky and lighting.
* Pavement widths, lane markings.

## Reusing it for another governorate

Same command with a different bbox. Nothing in the code is Fayoum-specific except the shipped
tiles and the manifest. Cost of a second area ≈ one Overpass query + the bake (a few minutes),
plus its tile files (~0.5 MB for 2×2 z15 cells at this density).

Full-country coverage is a different problem: it needs a vector-tile source (PMTiles/MVT) and a
tile server rather than static JSON, and it should not be baked as files. See the note in the
delivery report.

Data © OpenStreetMap contributors, ODbL.
