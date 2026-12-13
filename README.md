# RONIN-ISR

**100% Free, Zero-API-Key, Open-Source Global Situational Awareness, Orbital Mechanics & Multi-Domain Geospatial Intelligence Platform.**

## Wave 1 Capabilities

- **3D WebGL Tactical Globe (`src/engines/globe.js`):**
  - Custom GLSL real-time Day/Night Solar Terminator shader + Fresnel atmospheric limb glow + bundled 110m vector coastlines & country borders (`world-atlas` + `topojson-client`).
  - 4 optical HUD modes (`STD`, `NVG`, `FLIR`, `AMB`), orbit/zoom/fly-to controls, and orbital time-warp scrubber (`-12h` to `+24h`, `1×` / `60×` / `600×`).
- **SGP4 Orbital Mechanics (`src/engines/orbital.js`):**
  - Live CelesTrak TLE ingestion (Space Stations, Earth Observation, Weather, GNSS) with curated fallback TLEs (ISS, Tiangong, Sentinel-2A/2B, Sentinel-1A, Landsat 8/9, NOAA-20/21, Terra, Aqua, GPS).
  - 3D orbital propagation, past/future ground tracks, live sensor footprint rings, and an **18h Next Overpass Solver** (AOS / TCA / LOS + max elevation) for any clicked coordinate.
- **Zero-Key Public Intelligence Feeds (`src/engines/feeds.js`):**
  - **Element 84 Earth Search STAC API** — Latest **Sentinel-2 L2A 10m** optical captures, cloud cover %, and preview thumbnails.
  - **USGS Earthquakes** (24h M2.5+), **NASA EONET v3** open natural events, **NOAA SWPC** space weather (Kp index & solar wind), **OpenSky ADS-B** aircraft (with `7700`/`7600`/`7500` emergency squawk & `>43k ft` anomaly tagging), **Open-Meteo** weather/wind/cloud EO suitability, **OSM Overpass** 25 km critical infrastructure scan, and **Nominatim** geocoding.
  - Curated **Submarine Fiber-Optic Backbone Corridors** (`src/data/cables.js`) and clickable **KiwiSDR / WebSDR** public HF radio receiver nodes (`src/data/kiwisdr.js`).
- **Geodesic, Solar & Plume Physics (`src/engines/geodesic.js`) + Target Dossier (`src/ui/dossier.js`):**
  - Click-anywhere Target Dossier with Multi-Signal Convergence Score, Sun-Shadow Chronolocation (solar elevation/azimuth + 1m shadow ratio), live 3-tier downwind plume/drift cone projection, Geodesic A→B distance/bearing + Optical/RF Radio Horizon calculator, and one-click Markdown SITREP export.

## Local Development

```bash
npm install
npm run dev
```

## Production Build

```bash
npm run build
npm run preview
```
