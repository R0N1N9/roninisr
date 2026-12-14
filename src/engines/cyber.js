/**
 * RONIN-ISR — Real-Time Digital Connections & Internet Blackout Engine
 * Direct zero-key Georgia Tech IODA v2 outage ingestion + Global IXP/Subsea
 * digital backbone graph + real-time outage-to-link severing correlation +
 * optional cascading cable-cut / BGP blackout drill mode.
 */

import { haversineDistanceKm } from './geodesic.js';

export const GLOBAL_IXP_NODES = [
  { id: 'ixp-ash', name: 'Ashburn (Equinix DC)', cc: 'US', lat: 39.04, lon: -77.49 },
  { id: 'ixp-nyc', name: 'New York (NYIIX)', cc: 'US', lat: 40.71, lon: -74.01 },
  { id: 'ixp-sjc', name: 'Silicon Valley (SV1)', cc: 'US', lat: 37.39, lon: -121.97 },
  { id: 'ixp-lon', name: 'London (LINX)', cc: 'GB', lat: 51.51, lon: -0.12 },
  { id: 'ixp-fra', name: 'Frankfurt (DE-CIX)', cc: 'DE', lat: 50.11, lon: 8.68 },
  { id: 'ixp-ams', name: 'Amsterdam (AMS-IX)', cc: 'NL', lat: 52.37, lon: 4.90 },
  { id: 'ixp-mrs', name: 'Marseille (MRS-IX)', cc: 'FR', lat: 43.30, lon: 5.37 },
  { id: 'ixp-kyv', name: 'Kyiv (UA-IX)', cc: 'UA', lat: 50.45, lon: 30.52 },
  { id: 'ixp-ist', name: 'Istanbul (DE-CIX IST)', cc: 'TR', lat: 41.01, lon: 28.98 },
  { id: 'ixp-cai', name: 'Cairo / Suez Gateway', cc: 'EG', lat: 30.04, lon: 31.24 },
  { id: 'ixp-dxb', name: 'Dubai (UAE-IX)', cc: 'AE', lat: 25.20, lon: 55.27 },
  { id: 'ixp-bom', name: 'Mumbai (DE-CIX IN)', cc: 'IN', lat: 19.08, lon: 72.88 },
  { id: 'ixp-sin', name: 'Singapore (SGIX)', cc: 'SG', lat: 1.35, lon: 103.82 },
  { id: 'ixp-hkg', name: 'Hong Kong (HKIX)', cc: 'HK', lat: 22.32, lon: 114.17 },
  { id: 'ixp-tpe', name: 'Taipei (TPIX)', cc: 'TW', lat: 25.03, lon: 121.56 },
  { id: 'ixp-tyo', name: 'Tokyo (JPIX)', cc: 'JP', lat: 35.68, lon: 139.65 },
  { id: 'ixp-syd', name: 'Sydney (IX-AU)', cc: 'AU', lat: -33.87, lon: 151.21 },
  { id: 'ixp-gru', name: 'São Paulo (IX.br)', cc: 'BR', lat: -23.55, lon: -46.63 },
  { id: 'ixp-jnb', name: 'Johannesburg (NAPAfrica)', cc: 'ZA', lat: -26.20, lon: 28.05 },
  { id: 'ixp-los', name: 'Lagos (IXPN)', cc: 'NG', lat: 6.52, lon: 3.38 }
];

// Primary global digital backbone interconnects between IXPs
export const DIGITAL_BACKBONE_LINKS = [
  ['ixp-nyc', 'ixp-lon'],
  ['ixp-ash', 'ixp-fra'],
  ['ixp-ash', 'ixp-gru'],
  ['ixp-sjc', 'ixp-tyo'],
  ['ixp-sjc', 'ixp-syd'],
  ['ixp-sjc', 'ixp-ash'],
  ['ixp-lon', 'ixp-ams'],
  ['ixp-lon', 'ixp-mrs'],
  ['ixp-lon', 'ixp-los'],
  ['ixp-ams', 'ixp-fra'],
  ['ixp-fra', 'ixp-kyv'],
  ['ixp-fra', 'ixp-ist'],
  ['ixp-mrs', 'ixp-cai'],
  ['ixp-ist', 'ixp-cai'],
  ['ixp-cai', 'ixp-dxb'],
  ['ixp-cai', 'ixp-jnb'],
  ['ixp-los', 'ixp-jnb'],
  ['ixp-dxb', 'ixp-bom'],
  ['ixp-bom', 'ixp-sin'],
  ['ixp-sin', 'ixp-hkg'],
  ['ixp-sin', 'ixp-syd'],
  ['ixp-hkg', 'ixp-tpe'],
  ['ixp-tpe', 'ixp-tyo'],
  ['ixp-hkg', 'ixp-tyo'],
  ['ixp-gru', 'ixp-jnb']
];

const COUNTRY_CENTROIDS = {
  US: [39.8, -98.6], GB: [54.0, -2.5], DE: [51.2, 10.4], FR: [46.2, 2.2],
  NL: [52.1, 5.3], UA: [48.4, 31.2], RU: [61.5, 105.3], CN: [35.9, 104.2],
  TW: [23.7, 121.0], JP: [36.2, 138.3], KR: [35.9, 127.8], IN: [20.6, 78.9],
  PK: [30.4, 69.3], IR: [32.4, 53.7], IQ: [33.2, 43.7], SY: [34.8, 39.0],
  YE: [15.6, 48.5], IL: [31.0, 34.9], EG: [26.8, 30.8], SD: [12.9, 30.2],
  ET: [9.1, 40.5], NG: [9.1, 8.7], ZA: [-30.6, 22.9], BR: [-14.2, -51.9],
  AR: [-38.4, -63.6], VE: [6.4, -66.6], MX: [23.6, -102.6], CA: [56.1, -106.3],
  AU: [-25.3, 133.8], ID: [-0.8, 113.9], PH: [12.9, 121.8], MM: [21.9, 95.9],
  TR: [38.9, 35.2], PL: [51.9, 19.1], NO: [60.5, 8.5], SE: [60.1, 18.6],
  FI: [61.9, 25.7], SA: [23.9, 45.1], AE: [23.4, 53.8], CU: [21.5, -77.8],
  KP: [40.3, 127.5], SG: [1.35, 103.8], HK: [22.3, 114.2], LB: [33.9, 35.9],
  PS: [31.9, 35.2], AF: [33.9, 67.7], LY: [26.3, 17.2], KE: [-0.02, 37.9]
};

/**
 * Fetch real-time internet outage alerts directly from Georgia Tech IODA v2 (100% free, zero-key).
 */
export async function fetchLiveIodaOutages(hoursBack = 12) {
  const nowSec = Math.floor(Date.now() / 1000);
  const fromSec = nowSec - hoursBack * 3600;
  const url = `https://api.ioda.inetintel.cc.gatech.edu/v2/outages/alerts?from=${fromSec}&until=${nowSec}&limit=60`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9500);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`IODA HTTP ${res.status}`);
    const payload = await res.json();
    const rows = Array.isArray(payload?.data) ? payload.data : [];

    const byCode = new Map();
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const entity = row.entity || {};
      const code = String(entity.code || '').toUpperCase().slice(0, 2);
      const centroid = COUNTRY_CENTROIDS[code];
      if (!centroid) continue;

      const level = String(row.level || 'warning').toLowerCase();
      const score = Number(row.value) || 0;
      const existing = byCode.get(code);
      if (!existing || (level === 'critical' && existing.level !== 'critical')) {
        byCode.set(code, {
          id: `ioda-${code}-${row.time || i}`,
          entityType: entity.type || 'country',
          entityCode: code,
          entityName: entity.name || code,
          datasource: String(row.datasource || 'bgp').toUpperCase(),
          level,
          score,
          time: row.time ? new Date(row.time * 1000) : new Date(),
          lat: centroid[0],
          lon: centroid[1],
          isDrill: false
        });
      }
    }

    return Array.from(byCode.values()).sort((a, b) => {
      if (a.level !== b.level) return a.level === 'critical' ? -1 : 1;
      return b.time.getTime() - a.time.getTime();
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Generate a realistic cascading Subsea Cable Cut & BGP Blackout Drill
 * so operators can visualize live digital connection severing on demand.
 */
export function generateBlackoutDrillOutages() {
  const now = new Date();
  return [
    {
      id: 'drill-redsea-eg',
      entityType: 'chokepoint',
      entityCode: 'EG',
      entityName: 'Suez / Red Sea Subsea Cut [DRILL]',
      datasource: 'BGP + ACTIVE PROBING',
      level: 'critical',
      score: 94.2,
      time: now,
      lat: 30.04,
      lon: 31.24,
      isDrill: true
    },
    {
      id: 'drill-tw-strait',
      entityType: 'chokepoint',
      entityCode: 'TW',
      entityName: 'Taiwan Strait Fiber Sever [DRILL]',
      datasource: 'BGP ROUTE WITHDRAWAL',
      level: 'critical',
      score: 88.5,
      time: now,
      lat: 25.03,
      lon: 121.56,
      isDrill: true
    },
    {
      id: 'drill-ua-grid',
      entityType: 'country',
      entityCode: 'UA',
      entityName: 'Kyiv Regional BGP Drop [DRILL]',
      datasource: 'PING-SLASH24',
      level: 'warning',
      score: 64.0,
      time: now,
      lat: 50.45,
      lon: 30.52,
      isDrill: true
    }
  ];
}

/**
 * Correlate active outages against the global IXP digital backbone topology.
 * Marks each link as 'HEALTHY', 'DEGRADED', or 'SEVERED'.
 */
export function evaluateDigitalBackbone(outages = []) {
  const nodeMap = new Map(GLOBAL_IXP_NODES.map((n) => [n.id, { ...n, status: 'HEALTHY', outage: null }]));

  for (const o of outages) {
    for (const node of nodeMap.values()) {
      const distKm = haversineDistanceKm(node.lat, node.lon, o.lat, o.lon);
      if (node.cc === o.entityCode || distKm <= 950) {
        const nextStatus = o.level === 'critical' ? 'SEVERED' : 'DEGRADED';
        if (node.status !== 'SEVERED') {
          node.status = nextStatus;
          node.outage = o;
        }
      }
    }
  }

  const links = DIGITAL_BACKBONE_LINKS.map(([idA, idB], idx) => {
    const a = nodeMap.get(idA);
    const b = nodeMap.get(idB);
    let status = 'HEALTHY';
    if (a.status === 'SEVERED' || b.status === 'SEVERED') status = 'SEVERED';
    else if (a.status === 'DEGRADED' || b.status === 'DEGRADED') status = 'DEGRADED';
    return {
      id: `link-${idx}-${idA}-${idB}`,
      from: a,
      to: b,
      status
    };
  });

  return {
    nodes: Array.from(nodeMap.values()),
    links,
    severedCount: links.filter((l) => l.status === 'SEVERED').length,
    degradedCount: links.filter((l) => l.status === 'DEGRADED').length
  };
}
