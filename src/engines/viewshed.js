/**
 * RONIN-ISR Wave 3 — 3D DEM Viewshed & Terrain Line-of-Sight Engine
 * Uses 100% free, zero-key Open-Meteo Elevation API (Copernicus GLO-90 DEM)
 * to sample a radial polar DEM grid (16 azimuths x 5 rings = 81 points in 1 call)
 * and perform curvature-corrected radial ray-marching viewshed analysis.
 */

import { destinationPoint, EARTH_RADIUS_KM } from './geodesic.js';

const RAYS = 16;
const RINGS = 5;

/**
 * Compute a radial 3D DEM viewshed around (lat, lon).
 * @param {number} lat - Observer latitude
 * @param {number} lon - Observer longitude
 * @param {number} observerHeightM - Mast/antenna/sensor height AGL in meters
 * @param {number} maxRadiusKm - Maximum analysis radius in km (default 25 km)
 */
export async function computeDemViewshed(lat, lon, observerHeightM = 30, maxRadiusKm = 25) {
  const sampleCoords = [{ lat, lon, rayIdx: -1, ringIdx: -1, distKm: 0 }];

  for (let r = 0; r < RAYS; r++) {
    const bearingDeg = (r / RAYS) * 360;
    for (let k = 1; k <= RINGS; k++) {
      const distKm = (maxRadiusKm * k) / RINGS;
      const pt = destinationPoint(lat, lon, bearingDeg, distKm);
      sampleCoords.push({ lat: pt.lat, lon: pt.lon, rayIdx: r, ringIdx: k, distKm, bearingDeg });
    }
  }

  const lats = sampleCoords.map((p) => p.lat.toFixed(4)).join(',');
  const lons = sampleCoords.map((p) => p.lon.toFixed(4)).join(',');
  const url = `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9500);
  let elevations;
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`DEM HTTP ${res.status}`);
    const data = await res.json();
    elevations = data?.elevation;
    if (!Array.isArray(elevations) || elevations.length !== sampleCoords.length) {
      throw new Error('Malformed DEM response');
    }
  } finally {
    clearTimeout(timer);
  }

  const centerElevM = Number(elevations[0]) || 0;
  const obsAbsHeightM = centerElevM + Math.max(1, Number(observerHeightM) || 30);

  const rays = [];
  let visibleCells = 0;
  let totalCells = 0;
  let maxTerrainM = centerElevM;

  let cursor = 1;
  for (let r = 0; r < RAYS; r++) {
    const bearingDeg = (r / RAYS) * 360;
    let maxSlopeAngle = -Infinity;
    let prevPt = { lat, lon, distKm: 0, elevM: centerElevM };
    const segments = [];

    for (let k = 1; k <= RINGS; k++) {
      const meta = sampleCoords[cursor];
      const elevM = Number(elevations[cursor]) || 0;
      cursor++;

      if (elevM > maxTerrainM) maxTerrainM = elevM;

      // Earth curvature drop in meters: d^2 / (2 * R_e)
      const distM = meta.distKm * 1000;
      const curvatureDropM = (distM * distM) / (2 * EARTH_RADIUS_KM * 1000);
      const effectiveTargetM = elevM - curvatureDropM;
      const slopeAngle = Math.atan2(effectiveTargetM - obsAbsHeightM, distM);

      const visible = slopeAngle >= maxSlopeAngle;
      if (slopeAngle > maxSlopeAngle) {
        maxSlopeAngle = slopeAngle;
      }

      totalCells++;
      if (visible) visibleCells++;

      const curPt = { lat: meta.lat, lon: meta.lon, distKm: meta.distKm, elevM };
      segments.push({
        from: prevPt,
        to: curPt,
        visible,
        elevM
      });
      prevPt = curPt;
    }

    rays.push({ bearingDeg, segments });
  }

  return {
    origin: { lat, lon },
    observerHeightM: Number(observerHeightM) || 30,
    maxRadiusKm,
    centerElevationM: centerElevM,
    maxElevationM: maxTerrainM,
    visiblePct: totalCells > 0 ? Math.round((visibleCells / totalCells) * 100) : 0,
    rays
  };
}
