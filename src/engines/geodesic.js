/**
 * RONIN-ISR — Geodesic, Solar Chronolocation, Horizon & Plume Physics Engine
 * Pure ES module, zero external dependencies.
 */

export const EARTH_RADIUS_KM = 6371.0088;
export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

export function normalizeLon(lon) {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

export function normalizeDeg(deg) {
  return ((deg % 360) + 360) % 360;
}

/**
 * Convert geodetic (lat, lon) + radius into Three.js right-handed sphere coordinates.
 * Matches standard equirectangular / world-atlas convention where:
 *   lat=0, lon=0  -> (+R, 0, 0)
 *   lat=0, lon=90E -> (0, 0, -R)
 *   lat=90N       -> (0, +R, 0)
 */
export function latLonToVec3(lat, lon, radius = 1) {
  const phi = (90 - lat) * DEG2RAD;
  const theta = (lon + 180) * DEG2RAD;
  const x = -radius * Math.sin(phi) * Math.cos(theta);
  const y = radius * Math.cos(phi);
  const z = radius * Math.sin(phi) * Math.sin(theta);
  return { x, y, z };
}

/**
 * Inverse of latLonToVec3: convert 3D point on sphere to { lat, lon }.
 */
export function vec3ToLatLon(x, y, z) {
  const r = Math.hypot(x, y, z) || 1;
  const lat = 90 - Math.acos(Math.max(-1, Math.min(1, y / r))) * RAD2DEG;
  const theta = Math.atan2(z, -x);
  const lon = normalizeLon(theta * RAD2DEG - 180);
  return { lat, lon };
}

/**
 * Great-circle Haversine distance in kilometers.
 */
export function haversineDistanceKm(lat1, lon1, lat2, lon2) {
  const dLat = (lat2 - lat1) * DEG2RAD;
  const dLon = (lon2 - lon1) * DEG2RAD;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * DEG2RAD) * Math.cos(lat2 * DEG2RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

/**
 * Initial forward azimuth (bearing) from point 1 to point 2 in degrees [0, 360).
 */
export function initialBearingDeg(lat1, lon1, lat2, lon2) {
  const phi1 = lat1 * DEG2RAD;
  const phi2 = lat2 * DEG2RAD;
  const dLambda = (lon2 - lon1) * DEG2RAD;
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return normalizeDeg(Math.atan2(y, x) * RAD2DEG);
}

/**
 * Final arrival bearing at point 2 in degrees [0, 360).
 */
export function finalBearingDeg(lat1, lon1, lat2, lon2) {
  return normalizeDeg(initialBearingDeg(lat2, lon2, lat1, lon1) + 180);
}

/**
 * Destination point given start (lat, lon), initial bearing (deg), and distance (km).
 */
export function destinationPoint(lat, lon, bearingDeg, distanceKm) {
  const delta = distanceKm / EARTH_RADIUS_KM;
  const theta = bearingDeg * DEG2RAD;
  const phi1 = lat * DEG2RAD;
  const lambda1 = lon * DEG2RAD;

  const sinPhi2 =
    Math.sin(phi1) * Math.cos(delta) +
    Math.cos(phi1) * Math.sin(delta) * Math.cos(theta);
  const phi2 = Math.asin(Math.max(-1, Math.min(1, sinPhi2)));

  const y = Math.sin(theta) * Math.sin(delta) * Math.cos(phi1);
  const x = Math.cos(delta) - Math.sin(phi1) * Math.sin(phi2);
  const lambda2 = lambda1 + Math.atan2(y, x);

  return {
    lat: phi2 * RAD2DEG,
    lon: normalizeLon(lambda2 * RAD2DEG)
  };
}

/**
 * Generate interpolated great-circle path between two coordinates.
 */
export function greatCirclePath(lat1, lon1, lat2, lon2, segments = 64) {
  const a = latLonToVec3(lat1, lon1, 1);
  const b = latLonToVec3(lat2, lon2, 1);
  const dot = Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z));
  const omega = Math.acos(dot);

  const pts = [];
  if (omega < 1e-5) {
    return [{ lat: lat1, lon: lon1 }, { lat: lat2, lon: lon2 }];
  }

  const sinOmega = Math.sin(omega);
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const s0 = Math.sin((1 - t) * omega) / sinOmega;
    const s1 = Math.sin(t * omega) / sinOmega;
    const x = s0 * a.x + s1 * b.x;
    const y = s0 * a.y + s1 * b.y;
    const z = s0 * a.z + s1 * b.z;
    pts.push(vec3ToLatLon(x, y, z));
  }
  return pts;
}

/**
 * Optical & RF Radio Line-of-Sight Horizon calculator.
 * - Optical geometric horizon: d_km ≈ 3.57 * sqrt(h_m)
 * - RF 4/3 effective Earth radius horizon: d_km ≈ 4.124 * sqrt(h_m)
 */
export function computeOpticalAndRadioHorizon(heightAMeters = 30, heightBMeters = 0) {
  const hA = Math.max(0, Number(heightAMeters) || 0);
  const hB = Math.max(0, Number(heightBMeters) || 0);

  const opticalAKm = 3.57 * Math.sqrt(hA);
  const opticalBKm = 3.57 * Math.sqrt(hB);
  const rfAKm = 4.124 * Math.sqrt(hA);
  const rfBKm = 4.124 * Math.sqrt(hB);

  return {
    heightAMeters: hA,
    heightBMeters: hB,
    opticalHorizonKm: opticalAKm + opticalBKm,
    rfHorizonKm: rfAKm + rfBKm,
    opticalHorizonNm: (opticalAKm + opticalBKm) * 0.539957,
    rfHorizonNm: (rfAKm + rfBKm) * 0.539957
  };
}

/**
 * Compute subsolar point (lat, lon) and unit direction vector for a given UTC Date.
 * Uses NOAA low-precision astronomical almanac equations (~0.01° accuracy).
 */
export function getSubsolarPoint(date = new Date()) {
  const jd = date.getTime() / 86400000 + 2440587.5;
  const n = jd - 2451545.0; // Days since J2000.0

  // Mean longitude & mean anomaly (deg)
  const L = normalizeDeg(280.460 + 0.9856474 * n);
  const g = normalizeDeg(357.528 + 0.9856003 * n) * DEG2RAD;

  // Ecliptic longitude (deg)
  const lambda = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * DEG2RAD;
  const epsilon = (23.439 - 0.0000004 * n) * DEG2RAD;

  // Solar declination
  const sinDec = Math.sin(epsilon) * Math.sin(lambda);
  const decRad = Math.asin(Math.max(-1, Math.min(1, sinDec)));

  // Right ascension
  const raRad = Math.atan2(Math.cos(epsilon) * Math.sin(lambda), Math.cos(lambda));

  // Greenwich Mean Sidereal Time (deg)
  const gmstDeg = normalizeDeg(280.46061837 + 360.98564736629 * n);
  const subsolarLon = normalizeLon(raRad * RAD2DEG - gmstDeg);
  const subsolarLat = decRad * RAD2DEG;
  const vec3 = latLonToVec3(subsolarLat, subsolarLon, 1);

  return {
    lat: subsolarLat,
    lon: subsolarLon,
    declinationDeg: subsolarLat,
    vec3
  };
}

/**
 * Compute local solar elevation, azimuth, lighting phase, and 1m Sun-Shadow Chronolocation.
 */
export function computeSolarPosition(date = new Date(), lat = 0, lon = 0) {
  const sub = getSubsolarPoint(date);
  const phi = lat * DEG2RAD;
  const dec = sub.lat * DEG2RAD;
  const hourAngle = normalizeLon(lon - sub.lon) * DEG2RAD;

  const sinEl =
    Math.sin(phi) * Math.sin(dec) +
    Math.cos(phi) * Math.cos(dec) * Math.cos(hourAngle);
  const elRad = Math.asin(Math.max(-1, Math.min(1, sinEl)));
  const elevationDeg = elRad * RAD2DEG;

  const cosAz =
    (Math.sin(dec) - Math.sin(phi) * sinEl) /
    (Math.max(1e-6, Math.cos(phi) * Math.cos(elRad)));
  let azDeg = Math.acos(Math.max(-1, Math.min(1, cosAz))) * RAD2DEG;
  if (Math.sin(hourAngle) > 0) {
    azDeg = 360 - azDeg;
  }
  const azimuthDeg = normalizeDeg(azDeg);

  let shadowRatio = null;
  let shadowBearingDeg = null;
  if (elevationDeg > 0.5) {
    shadowRatio = 1 / Math.tan(elRad);
    shadowBearingDeg = normalizeDeg(azimuthDeg + 180);
  }

  let lightingPhase = 'NIGHT';
  if (elevationDeg >= 6) lightingPhase = 'DAYLIGHT';
  else if (elevationDeg >= 0) lightingPhase = 'GOLDEN HOUR';
  else if (elevationDeg >= -6) lightingPhase = 'CIVIL TWILIGHT';
  else if (elevationDeg >= -12) lightingPhase = 'NAUTICAL TWILIGHT';
  else if (elevationDeg >= -18) lightingPhase = 'ASTRO TWILIGHT';

  return {
    elevationDeg,
    azimuthDeg,
    zenithDeg: 90 - elevationDeg,
    shadowRatio, // meters of shadow per 1m vertical object
    shadowBearingDeg,
    lightingPhase,
    isDaylight: elevationDeg > 0,
    subsolarLat: sub.lat,
    subsolarLon: sub.lon
  };
}

/**
 * Generate a 3-tier downwind dispersion / plume drift cone polygon from a target point.
 * @param {number} lat - Origin latitude
 * @param {number} lon - Origin longitude
 * @param {number} windFromDeg - Meteorological wind direction (blowing FROM, degrees)
 * @param {number} windSpeedKmh - Surface wind speed in km/h
 * @param {number} hours - Projection horizon in hours (default 3h)
 * @param {number} halfAngleDeg - Dispersion half-angle (default 18 deg)
 */
export function computeDownwindPlumeCone(
  lat,
  lon,
  windFromDeg = 270,
  windSpeedKmh = 20,
  hours = 3,
  halfAngleDeg = 18
) {
  const downwindBearing = normalizeDeg((Number(windFromDeg) || 0) + 180);
  const speed = Math.max(2, Number(windSpeedKmh) || 10);
  const maxDistKm = Math.max(15, Math.min(320, speed * hours));

  const buildWedge = (distFactor, angleFactor) => {
    const dist = maxDistKm * distFactor;
    const half = halfAngleDeg * angleFactor;
    const pts = [{ lat, lon }];
    const arcSteps = 12;
    for (let i = 0; i <= arcSteps; i++) {
      const b = normalizeDeg(downwindBearing - half + (2 * half * i) / arcSteps);
      pts.push(destinationPoint(lat, lon, b, dist));
    }
    pts.push({ lat, lon });
    return pts;
  };

  return {
    origin: { lat, lon },
    windFromDeg: normalizeDeg(Number(windFromDeg) || 0),
    downwindBearingDeg: downwindBearing,
    windSpeedKmh: speed,
    hours,
    maxDistanceKm: maxDistKm,
    tiers: [
      { label: 'HIGH-CONC CORE', factor: 0.35, points: buildWedge(0.35, 0.72) },
      { label: 'MID-DISPERSION', factor: 0.68, points: buildWedge(0.68, 0.88) },
      { label: 'OUTER ENVELOPE', factor: 1.0, points: buildWedge(1.0, 1.0) }
    ]
  };
}

/**
 * Format decimal degrees as concise tactical coordinates.
 */
export function formatCoord(lat, lon, decimals = 4) {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(decimals)}°${ns} ${Math.abs(lon).toFixed(decimals)}°${ew}`;
}

export function compassCardinal(deg) {
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return dirs[Math.round(normalizeDeg(deg) / 22.5) % 16];
}
