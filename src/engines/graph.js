/**
 * RONIN-ISR Wave 3 — Cross-Domain Entity Graph Correlation Engine
 * Synthesizes orbital, aviation (ADS-B), maritime (AIS), thermal (FIRMS),
 * seismic (USGS), natural hazard (EONET), cyber/network (IODA), subsea fiber,
 * critical infrastructure (OSM), and HF SIGINT (KiwiSDR) into a typed graph.
 */

import { haversineDistanceKm } from './geodesic.js';

export const DOMAIN_META = {
  TARGET: { color: '#f43f5e', label: 'TARGET' },
  ORBITAL: { color: '#38bdf8', label: 'ORBITAL' },
  AVIATION: { color: '#f59e0b', label: 'ADS-B' },
  MARITIME: { color: '#06b6d4', label: 'AIS' },
  THERMAL: { color: '#f97316', label: 'FIRMS' },
  SEISMIC: { color: '#eab308', label: 'SEISMIC' },
  HAZARD: { color: '#fb7185', label: 'EONET' },
  CYBER: { color: '#e879f9', label: 'IODA' },
  INFRA: { color: '#34d399', label: 'INFRA' },
  SUBSEA: { color: '#0ea5e9', label: 'SUBSEA' },
  SIGINT: { color: '#2dd4bf', label: 'HF SDR' }
};

export function buildCrossDomainGraph(target, context = {}) {
  const nodes = [];
  const edges = [];

  const targetId = 'target-root';
  nodes.push({
    id: targetId,
    domain: 'TARGET',
    label: target.placeName || 'Target Lock',
    detail: `${target.lat.toFixed(3)}, ${target.lon.toFixed(3)}`,
    weight: 10
  });

  const addNodeAndEdge = (id, domain, label, detail, rel, weight = 1) => {
    if (nodes.some((n) => n.id === id)) return;
    nodes.push({ id, domain, label, detail, weight });
    edges.push({ source: targetId, target: id, relation: rel });
  };

  // 1. Orbital Overpasses (top 3 upcoming)
  (context.overpasses || []).slice(0, 3).forEach((p) => {
    addNodeAndEdge(
      `sat-${p.noradId}`,
      'ORBITAL',
      p.satName.slice(0, 16),
      `Max El ${p.maxElevationDeg.toFixed(0)}° · ${p.category}`,
      'OVERPASS_18H',
      2
    );
  });

  // 2. Nearby ADS-B Aircraft (prioritize anomalies within 350 km)
  const nearAc = (context.aircraft || [])
    .map((a) => ({ ...a, dist: haversineDistanceKm(target.lat, target.lon, a.lat, a.lon) }))
    .filter((a) => a.dist <= 350)
    .sort((a, b) => (a.isAnomaly === b.isAnomaly ? a.dist - b.dist : a.isAnomaly ? -1 : 1))
    .slice(0, 4);

  nearAc.forEach((a) => {
    const rel = a.isGpsJammed
      ? 'GPS_JAMMED'
      : a.isLoitering
        ? 'LOITER_ORBIT'
        : a.isEmergency
          ? 'EMERGENCY_SQK'
          : 'AIRSPACE_350KM';
    addNodeAndEdge(
      `ac-${a.icao24}`,
      'AVIATION',
      a.callsign || a.icao24,
      `${Math.round(a.dist)}km · ${a.altFt.toLocaleString()}ft`,
      rel,
      a.isAnomaly ? 4 : 2
    );
  });

  // 3. Nearby AIS Vessels (Wave 2, prioritize dark vessels within 350 km)
  const nearVessels = (context.vessels || [])
    .map((v) => ({ ...v, dist: haversineDistanceKm(target.lat, target.lon, v.lat, v.lon) }))
    .filter((v) => v.dist <= 350)
    .sort((a, b) => (a.isDarkVessel === b.isDarkVessel ? a.dist - b.dist : a.isDarkVessel ? -1 : 1))
    .slice(0, 3);

  nearVessels.forEach((v) => {
    addNodeAndEdge(
      `ais-${v.mmsi}`,
      'MARITIME',
      (v.name || v.mmsi).slice(0, 16),
      `${Math.round(v.dist)}km · ${v.isDarkVessel ? v.darkReason : `${v.sog.toFixed(1)} kts`}`,
      v.isDarkVessel ? 'DARK_VESSEL' : 'MARITIME_350KM',
      v.isDarkVessel ? 4 : 2
    );
  });

  // 4. Nearby NASA FIRMS Thermal Hotspots (within 250 km)
  const nearFirms = (context.firms || [])
    .map((f) => ({ ...f, dist: haversineDistanceKm(target.lat, target.lon, f.lat, f.lon) }))
    .filter((f) => f.dist <= 250)
    .sort((a, b) => b.frp - a.frp)
    .slice(0, 3);

  nearFirms.forEach((f) => {
    addNodeAndEdge(
      `firms-${f.id}`,
      'THERMAL',
      `FIRMS ${Math.round(f.frp)} MW`,
      `${Math.round(f.dist)}km · ${f.satellite}`,
      'THERMAL_HOTSPOT',
      3
    );
  });

  // 5. Nearby USGS Earthquakes (within 350 km)
  (context.earthquakes || [])
    .map((q) => ({ ...q, dist: haversineDistanceKm(target.lat, target.lon, q.lat, q.lon) }))
    .filter((q) => q.dist <= 350)
    .sort((a, b) => b.mag - a.mag)
    .slice(0, 2)
    .forEach((q) => {
      addNodeAndEdge(
        `eq-${q.id}`,
        'SEISMIC',
        `M${q.mag.toFixed(1)} Quake`,
        `${Math.round(q.dist)}km · ${q.depthKm.toFixed(0)}km depth`,
        'SEISMIC_350KM',
        3
      );
    });

  // 6. Nearby NASA EONET Natural Events (within 400 km)
  const nearEonet = (context.eonet || [])
    .map((e) => ({ ...e, dist: haversineDistanceKm(target.lat, target.lon, e.lat, e.lon) }))
    .filter((e) => e.dist <= 400)
    .slice(0, 2);

  nearEonet.forEach((e) => {
    addNodeAndEdge(
      `eonet-${e.id}`,
      'HAZARD',
      e.category,
      `${Math.round(e.dist)}km · ${e.title.slice(0, 22)}`,
      'EONET_HAZARD',
      3
    );
  });

  // 7. Nearby IODA Internet Outages (within 800 km)
  (context.ioda || [])
    .map((o) => ({ ...o, dist: haversineDistanceKm(target.lat, target.lon, o.lat, o.lon) }))
    .filter((o) => o.dist <= 800)
    .slice(0, 2)
    .forEach((o) => {
      addNodeAndEdge(
        `ioda-${o.id}`,
        'CYBER',
        `IODA ${o.entityCode}`,
        `${o.entityName} (${o.datasource})`,
        'NET_OUTAGE',
        3
      );
    });

  // 8. Nearest Submarine Fiber Cable (within 450 km)
  const cables = context.cables || [];
  let bestCable = null;
  for (const c of cables) {
    for (const [clat, clon] of c.coords) {
      const d = haversineDistanceKm(target.lat, target.lon, clat, clon);
      if (d <= 450 && (!bestCable || d < bestCable.dist)) {
        bestCable = { cable: c, dist: d };
      }
    }
  }
  if (bestCable) {
    addNodeAndEdge(
      `cable-${bestCable.cable.id}`,
      'SUBSEA',
      bestCable.cable.name,
      `${Math.round(bestCable.dist)}km · ${bestCable.cable.capacityTbps} Tbps`,
      'SUBSEA_CORRIDOR',
      2
    );
  }

  // 9. OSM 25 km Critical Infrastructure (top 3 named)
  (context.infra?.highlights || []).slice(0, 3).forEach((h, i) => {
    addNodeAndEdge(
      `infra-${i}`,
      'INFRA',
      h.name.slice(0, 16),
      `${h.category} · ${h.distanceKm.toFixed(1)}km`,
      'CRITICAL_25KM',
      2
    );
  });

  // 10. Nearest KiwiSDR HF Receiver
  if (context.nearestKiwi) {
    addNodeAndEdge(
      `kiwi-${context.nearestKiwi.id}`,
      'SIGINT',
      context.nearestKiwi.name.slice(0, 16),
      `${Math.round(context.nearestKiwi.distKm)}km · ${context.nearestKiwi.band}`,
      'HF_MONITOR',
      2
    );
  }

  // Secondary cross-domain correlation edges
  const thermalNodes = nodes.filter((n) => n.domain === 'THERMAL');
  const hazardNodes = nodes.filter((n) => n.domain === 'HAZARD');
  if (thermalNodes.length && hazardNodes.length) {
    edges.push({ source: thermalNodes[0].id, target: hazardNodes[0].id, relation: 'THERMAL_MATCH' });
  }

  const jammedAc = nodes.filter((n) => n.domain === 'AVIATION');
  const cyberNodes = nodes.filter((n) => n.domain === 'CYBER');
  if (jammedAc.length && cyberNodes.length) {
    edges.push({ source: jammedAc[0].id, target: cyberNodes[0].id, relation: 'EW_CYBER_LINK' });
  }

  const domainCount = new Set(nodes.map((n) => n.domain)).size;
  return {
    nodes,
    edges,
    summary: {
      nodeCount: nodes.length,
      edgeCount: edges.length,
      domainCount
    }
  };
}
