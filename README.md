# RONIN-ISR

**100% Free, Open-Source Global Situational Awareness, Orbital Mechanics, 72h Global DVR & Multi-Domain Geospatial Intelligence Platform.**

All external feeds are **100% free** — Wave 1 & Wave 3 run directly in the browser with **zero API keys**, and Wave 2 adds an optional FastAPI + DuckDB collector/DVR backend using **free-tier optional API keys** (gracefully degrading to zero-key public feeds if left blank).

---

## Wave 1 — Static Zero-Key Tactical Globe & Target Dossier
- **3D WebGL Tactical Globe (`src/engines/globe.js`):** Custom GLSL Day/Night Solar Terminator shader, Fresnel atmospheric limb glow, bundled 110m vector coastlines/borders (`world-atlas`), 4 optical modes (`STD`, `NVG`, `FLIR`, `AMB`), orbit/zoom/fly-to controls, and orbital time-warp scrubber (`-12h` to `+24h`, `1×`/`60×`/`600×`).
- **SGP4 Orbital Mechanics (`src/engines/orbital.js`):** Live CelesTrak TLE fetch + 14 curated fallback TLEs, 3D orbital propagation, past/future ground tracks, live sensor footprint rings, and an **18h Next Overpass Solver** (AOS/TCA/LOS + max elevation).
- **Zero-Key Public Feeds (`src/engines/feeds.js`):** Element 84 Earth Search STAC (**Sentinel-2 L2A 10m**), USGS Earthquakes (24h M2.5+), NASA EONET v3, NOAA SWPC Space Weather (Kp & Solar Wind), OpenSky ADS-B, Open-Meteo Weather/EO Cloud Suitability, OSM Overpass 25 km Critical Infra Scan, Nominatim Geocoding, Submarine Fiber-Optic Cables (`src/data/cables.js`), and clickable KiwiSDR/WebSDR HF nodes (`src/data/kiwisdr.js`).
- **Geodesic, Solar & Plume Physics (`src/engines/geodesic.js`) + Target Dossier (`src/ui/dossier.js`):** Multi-Signal Convergence Score, Sun-Shadow Chronolocation, live 3-tier downwind plume cone, Geodesic A→B arc + Optical/RF 4/3-Earth Radio Horizon calculator, and one-click Markdown SITREP export.

## Wave 2 — FastAPI + DuckDB Collector & 72h Global DVR (`backend/`)
- **Unthrottled ADS-B (`backend/app/collectors/adsb.py`):** Free zero-key `adsb.lol` / `airplanes.live` community feeds (+ optional OpenSky fallback) with **Loiter/Orbiting detection** and **GPS-Jamming/Spoofing zone detection** (`NIC == 0` / `NACp <= 2`).
- **AISStream Maritime & Dark-Vessel Tracking (`backend/app/collectors/ais.py`):** Free `AISSTREAM_API_KEY` WebSocket stream with AIS-gap (`>3h` & `>35 km` jump) and speed-spoofing dark-vessel alerts.
- **NASA FIRMS Thermal Hotspots (`backend/app/collectors/firms.py`):** Free `FIRMS_MAP_KEY` API with automatic fallback to NASA FIRMS open 24h VIIRS public CSV.
- **IODA Internet Outages (`backend/app/collectors/ioda.py`):** Georgia Tech IODA v2 zero-key BGP/Active-Probing outage alerts.
- **72h Global DVR (`backend/app/db.py`):** Rolling 72-hour DuckDB time-series storage with `/api/dvr/snapshot` playback integrated directly into the HUD time scrubber.

## Wave 3 — Spectral/SAR Diffing, 3D DEM Viewsheds & Cross-Domain Entity Graph
- **Sentinel-2 / Sentinel-1 Spectral & SAR Diff (`src/engines/spectral.js`):** Two-epoch STAC **NDVI**, **NDWI**, **NBR**, and **SAR** false-color & temporal change-detection canvas inside the Target Dossier.
- **3D DEM Viewshed (`src/engines/viewshed.js`):** Free zero-key Open-Meteo Copernicus GLO-90 elevation ray-marching with Earth curvature correction, projected directly onto the 3D globe (green visible vs. red occluded terrain rays).
- **Cross-Domain Entity Graph (`src/engines/graph.js`, `src/ui/graphView.js`):** Interactive SVG multi-domain correlation graph linking orbital overpasses, ADS-B anomalies, AIS dark vessels, FIRMS thermal hotspots, USGS seismic, EONET hazards, IODA outages, subsea cables, OSM critical infra, and HF SDR nodes, with JSON export.

---

## Quick Start

### Frontend (Waves 1 & 3 — works standalone)
```bash
npm install
npm run dev
```

### Wave 2 Backend (FastAPI + DuckDB 72h DVR)
```bash
cp backend/.env.example backend/.env
# (Optional) add your 100% free AISSTREAM_API_KEY and/or FIRMS_MAP_KEY
docker compose up --build
```
Or run directly with Python 3.12+:
```bash
cd backend
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```
