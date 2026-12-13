/**
 * RONIN-ISR — Zero-Key Public Intelligence Feeds Engine
 * 100% free, zero-API-key public OSINT / GEOINT endpoints:
 *   - Element 84 Earth Search STAC API (Sentinel-2 L2A 10m captures + thumbnails)
 *   - USGS Earthquakes (24h M2.5+)
 *   - NASA EONET v3 Natural Events
 *   - NOAA SWPC Space Weather (Kp index & Solar Wind)
 *   - OpenSky Network ADS-B Aircraft (with 7700/7600/7500 & >43k ft anomaly tagging)
 *   - Open-Meteo Weather / Wind / Cloud Optical Suitability
 *   - OSM Overpass Critical Infrastructure Scan (25 km radius)
 *   - Nominatim Forward & Reverse Geocoding
 */

import { haversineDistanceKm } from './geodesic.js';

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 1. USGS Earthquakes — Past 24 Hours, Magnitude 2.5+
 */
export async function fetchUsgsEarthquakes() {
  const url = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson';
  const data = await fetchJsonWithTimeout(url, {}, 9000);
  const features = Array.isArray(data?.features) ? data.features : [];
  return features
    .map((f) => {
      const [lon, lat, depthKm] = f.geometry?.coordinates || [];
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
      const p = f.properties || {};
      return {
        id: f.id,
        type: 'earthquake',
        mag: Number(p.mag) || 0,
        place: p.place || 'Unknown seismic zone',
        time: p.time ? new Date(p.time) : new Date(),
        depthKm: Number(depthKm) || 0,
        tsunami: Boolean(p.tsunami),
        url: p.url || '',
        lat,
        lon
      };
    })
    .filter(Boolean);
}

/**
 * 2. NASA EONET v3 — Open Natural Events (Wildfires, Storms, Volcanoes, Floods, Ice)
 */
export async function fetchNasaEonetEvents(limit = 65) {
  const url = `https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=${limit}`;
  const data = await fetchJsonWithTimeout(url, {}, 10000);
  const events = Array.isArray(data?.events) ? data.events : [];
  return events
    .map((ev) => {
      const geoms = Array.isArray(ev.geometry) ? ev.geometry : [];
      const latest = geoms[geoms.length - 1];
      if (!latest || !latest.coordinates) return null;
      let lon;
      let lat;
      if (latest.type === 'Point') {
        [lon, lat] = latest.coordinates;
      } else if (latest.type === 'Polygon' && Array.isArray(latest.coordinates[0]?.[0])) {
        [lon, lat] = latest.coordinates[0][0];
      }
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
      const cat = ev.categories?.[0] || { id: 'other', title: 'Natural Event' };
      return {
        id: ev.id,
        type: 'eonet',
        title: ev.title || 'EONET Event',
        categoryId: cat.id,
        category: cat.title,
        date: latest.date ? new Date(latest.date) : new Date(),
        sourceUrl: ev.sources?.[0]?.url || ev.link || '',
        lat,
        lon
      };
    })
    .filter(Boolean);
}

/**
 * 3. NOAA SWPC Space Weather — Planetary Kp Index + Solar Wind Plasma
 */
export async function fetchNoaaSpaceWeather() {
  const [kpRes, windRes] = await Promise.allSettled([
    fetchJsonWithTimeout('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json', {}, 8000),
    fetchJsonWithTimeout('https://services.swpc.noaa.gov/products/solar-wind/plasma-2-hour.json', {}, 8000)
  ]);

  let kp = null;
  let kpTime = null;
  if (kpRes.status === 'fulfilled' && Array.isArray(kpRes.value) && kpRes.value.length > 1) {
    const last = kpRes.value[kpRes.value.length - 1];
    kpTime = last[0];
    kp = parseFloat(last[1]);
  }

  let windSpeedKms = null;
  let windDensity = null;
  if (windRes.status === 'fulfilled' && Array.isArray(windRes.value) && windRes.value.length > 1) {
    for (let i = windRes.value.length - 1; i >= 1; i--) {
      const row = windRes.value[i];
      const spd = parseFloat(row[2]);
      const dens = parseFloat(row[1]);
      if (Number.isFinite(spd)) {
        windSpeedKms = spd;
        windDensity = Number.isFinite(dens) ? dens : null;
        break;
      }
    }
  }

  let stormScale = 'G0 QUIET';
  let hfImpact = 'NOMINAL HF / GNSS';
  if (kp >= 9) {
    stormScale = 'G5 EXTREME';
    hfImpact = 'SEVERE HF BLACKOUT / GNSS DEGRADATION';
  } else if (kp >= 8) {
    stormScale = 'G4 SEVERE';
    hfImpact = 'HIGH-LAT HF BLACKOUT / GNSS SCINTILLATION';
  } else if (kp >= 7) {
    stormScale = 'G3 STRONG';
    hfImpact = 'INTERMITTENT HF / LEO DRAG ELEVATED';
  } else if (kp >= 6) {
    stormScale = 'G2 MODERATE';
    hfImpact = 'HIGH-LAT HF FADING';
  } else if (kp >= 5) {
    stormScale = 'G1 MINOR';
    hfImpact = 'MINOR POLAR HF / AURORAL';
  }

  return {
    kp: Number.isFinite(kp) ? kp : null,
    kpTime,
    windSpeedKms,
    windDensity,
    stormScale,
    hfImpact
  };
}

/**
 * 4. OpenSky Network ADS-B Aircraft Feed
 * Tags emergency squawks (7700 / 7600 / 7500) and high-altitude (>43,000 ft) anomalies.
 */
const EMERGENCY_SQUAWKS = {
  '7700': 'GENERAL EMERGENCY (7700)',
  '7600': 'RADIO FAILURE (7600)',
  '7500': 'HIJACK / UNLAWFUL INTERFERENCE (7500)'
};

export async function fetchOpenSkyAircraft({ bbox = null, maxAircraft = 420 } = {}) {
  let url = 'https://opensky-network.org/api/states/all';
  if (bbox) {
    url += `?lamin=${bbox.minLat.toFixed(2)}&lomin=${bbox.minLon.toFixed(2)}&lamax=${bbox.maxLat.toFixed(2)}&lomax=${bbox.maxLon.toFixed(2)}`;
  }

  const data = await fetchJsonWithTimeout(url, {}, 10000);
  const states = Array.isArray(data?.states) ? data.states : [];

  const parsed = [];
  for (const s of states) {
    const lon = s[5];
    const lat = s[6];
    const onGround = Boolean(s[8]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || onGround) continue;

    const baroAltM = Number.isFinite(s[7]) ? s[7] : (Number.isFinite(s[13]) ? s[13] : 0);
    const altFt = Math.round(baroAltM * 3.28084);
    const velocityMs = Number.isFinite(s[9]) ? s[9] : 0;
    const speedKts = Math.round(velocityMs * 1.94384);
    const headingDeg = Number.isFinite(s[10]) ? s[10] : 0;
    const squawk = s[14] ? String(s[14]).trim() : '';
    const callsign = (s[1] || s[0] || 'UNKNOWN').trim();

    const anomalies = [];
    if (EMERGENCY_SQUAWKS[squawk]) {
      anomalies.push(EMERGENCY_SQUAWKS[squawk]);
    }
    if (altFt > 43000) {
      anomalies.push(`HIGH-ALT >43k FT (${altFt.toLocaleString()} ft)`);
    }

    parsed.push({
      id: s[0],
      icao24: s[0],
      callsign,
      originCountry: s[2] || 'Unknown',
      lat,
      lon,
      altFt,
      speedKts,
      headingDeg,
      squawk,
      anomalies,
      isEmergency: Boolean(EMERGENCY_SQUAWKS[squawk]),
      isHighAlt: altFt > 43000,
      isAnomaly: anomalies.length > 0
    });
  }

  // Always preserve all anomalies first, then evenly sample remaining aircraft up to maxAircraft
  const anomalies = parsed.filter((a) => a.isAnomaly);
  const normal = parsed.filter((a) => !a.isAnomaly);
  const remainingSlots = Math.max(0, maxAircraft - anomalies.length);
  const step = normal.length > remainingSlots && remainingSlots > 0 ? Math.ceil(normal.length / remainingSlots) : 1;
  const sampled = [];
  for (let i = 0; i < normal.length && sampled.length < remainingSlots; i += step) {
    sampled.push(normal[i]);
  }

  return {
    aircraft: [...anomalies, ...sampled],
    totalInFeed: parsed.length,
    anomalyCount: anomalies.length,
    timestamp: data?.time ? new Date(data.time * 1000) : new Date()
  };
}

/**
 * 5. Element 84 Earth Search STAC API — Latest Sentinel-2 L2A 10m Captures
 */
export async function fetchSentinel2Captures(lat, lon, limit = 4) {
  const delta = 0.08;
  const bbox = [
    Math.max(-180, lon - delta),
    Math.max(-85, lat - delta),
    Math.min(180, lon + delta),
    Math.min(85, lat + delta)
  ];

  const body = {
    collections: ['sentinel-2-l2a'],
    bbox,
    limit,
    sortby: [{ field: 'properties.datetime', direction: 'desc' }]
  };

  const data = await fetchJsonWithTimeout(
    'https://earth-search.aws.element84.com/v1/search',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    },
    11000
  );

  const features = Array.isArray(data?.features) ? data.features : [];
  return features.map((f) => {
    const props = f.properties || {};
    const assets = f.assets || {};
    const thumbnail = assets.thumbnail?.href || assets.rendered_preview?.href || null;
    const visual = assets.visual?.href || null;
    const stacLink = f.links?.find((l) => l.rel === 'self')?.href || null;
    return {
      id: f.id,
      datetime: props.datetime ? new Date(props.datetime) : null,
      cloudCover: Number.isFinite(props['eo:cloud_cover']) ? props['eo:cloud_cover'] : null,
      platform: (props.platform || 'sentinel-2').toUpperCase(),
      gsdMeters: props.gsd || 10,
      mgrsTile: props['grid:code'] || props['s2:mgrs_tile'] || '',
      sunElevation: props['view:sun_elevation'] ?? null,
      thumbnail,
      visual,
      stacLink
    };
  });
}

/**
 * 6. Open-Meteo Weather, Wind & Optical EO Cloud Suitability
 */
export async function fetchOpenMeteoWeather(lat, lon) {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
    `&current=temperature_2m,relative_humidity_2m,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m,pressure_msl,precipitation` +
    `&wind_speed_unit=kmh&timezone=UTC`;

  const data = await fetchJsonWithTimeout(url, {}, 8500);
  const c = data?.current || {};
  const cloudCover = Number.isFinite(c.cloud_cover) ? c.cloud_cover : null;

  let eoSuitability = 'UNKNOWN';
  if (cloudCover !== null) {
    if (cloudCover <= 15) eoSuitability = 'OPTIMAL (CLEAR EO)';
    else if (cloudCover <= 45) eoSuitability = 'MARGINAL (PARTIAL CLOUD)';
    else eoSuitability = 'OBSCURED (USE SAR)';
  }

  return {
    temperatureC: c.temperature_2m ?? null,
    humidityPct: c.relative_humidity_2m ?? null,
    cloudCoverPct: cloudCover,
    windSpeedKmh: c.wind_speed_10m ?? 15,
    windDirectionDeg: c.wind_direction_10m ?? 270,
    windGustsKmh: c.wind_gusts_10m ?? null,
    pressureHpa: c.pressure_msl ?? null,
    precipitationMm: c.precipitation ?? 0,
    eoSuitability,
    time: c.time || null
  };
}

/**
 * 7. OSM Overpass API — 25 km Critical Infrastructure Scan
 */
export async function fetchOsmCriticalInfra(lat, lon, radiusMeters = 25000) {
  const query = `
[out:json][timeout:12];
(
  nwr["power"~"plant|generator|substation"](around:${radiusMeters},${lat.toFixed(4)},${lon.toFixed(4)});
  nwr["aeroway"~"aerodrome|heliport"](around:${radiusMeters},${lat.toFixed(4)},${lon.toFixed(4)});
  nwr["harbour"="yes"](around:${radiusMeters},${lat.toFixed(4)},${lon.toFixed(4)});
  nwr["industrial"~"port|oil|refinery"](around:${radiusMeters},${lat.toFixed(4)},${lon.toFixed(4)});
  nwr["military"](around:${radiusMeters},${lat.toFixed(4)},${lon.toFixed(4)});
  nwr["man_made"~"communications_tower|mast|radar|petroleum_well"](around:${radiusMeters},${lat.toFixed(4)},${lon.toFixed(4)});
);
out center 120;
`.trim();

  const data = await fetchJsonWithTimeout(
    'https://overpass-api.de/api/interpreter',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: `data=${encodeURIComponent(query)}`
    },
    14000
  );

  const elements = Array.isArray(data?.elements) ? data.elements : [];
  const counts = {
    power: 0,
    aviation: 0,
    maritime: 0,
    military: 0,
    comms: 0
  };
  const highlights = [];

  for (const el of elements) {
    const tags = el.tags || {};
    const elLat = el.lat ?? el.center?.lat;
    const elLon = el.lon ?? el.center?.lon;
    let category = 'comms';

    if (tags.military) {
      counts.military++;
      category = 'MILITARY';
    } else if (tags.aeroway) {
      counts.aviation++;
      category = 'AVIATION';
    } else if (tags.power) {
      counts.power++;
      category = 'POWER';
    } else if (tags.harbour || tags.industrial === 'port') {
      counts.maritime++;
      category = 'MARITIME';
    } else {
      counts.comms++;
      category = 'COMMS/IND';
    }

    if (tags.name && Number.isFinite(elLat) && Number.isFinite(elLon)) {
      highlights.push({
        name: tags.name,
        category,
        subtype: tags.military || tags.aeroway || tags.power || tags.industrial || tags.man_made || '',
        distanceKm: haversineDistanceKm(lat, lon, elLat, elLon),
        lat: elLat,
        lon: elLon
      });
    }
  }

  highlights.sort((a, b) => a.distanceKm - b.distanceKm);
  // Deduplicate by name
  const seen = new Set();
  const uniqueHighlights = [];
  for (const h of highlights) {
    const key = h.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueHighlights.push(h);
    if (uniqueHighlights.length >= 10) break;
  }

  return {
    totalCount: elements.length,
    counts,
    highlights: uniqueHighlights
  };
}

/**
 * 8. Nominatim Forward Geocoding (Search / Fly-To) & Reverse Geocoding
 */
export async function searchNominatim(query) {
  const q = String(query || '').trim();
  if (!q) return [];
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q)}`;
  const data = await fetchJsonWithTimeout(url, { headers: { Accept: 'application/json' } }, 7000);
  if (!Array.isArray(data)) return [];
  return data.map((item) => ({
    name: item.display_name,
    shortName: item.display_name.split(',').slice(0, 2).join(','),
    lat: parseFloat(item.lat),
    lon: parseFloat(item.lon),
    type: item.type || item.class || 'place'
  }));
}

export async function reverseGeocodeNominatim(lat, lon) {
  const url = `https://nominatim.openstreetmap.org/reverse?format=json&zoom=8&lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`;
  try {
    const data = await fetchJsonWithTimeout(url, { headers: { Accept: 'application/json' } }, 6500);
    if (data?.error) return 'Open Ocean / Uncharted Sector';
    const addr = data?.address || {};
    const parts = [addr.city || addr.town || addr.state || addr.county, addr.country].filter(Boolean);
    return parts.length > 0 ? parts.join(', ') : (data?.display_name?.split(',').slice(0, 2).join(',') || 'Remote Sector');
  } catch {
    return 'Coordinate Sector';
  }
}
