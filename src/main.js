/**
 * RONIN-ISR — Waves 1, 2 & 3 Main Application Orchestrator
 * Includes MI6 Red Topographic theme, Settings persistence, and Close-Up Satellite/Topo Map.
 */

import './styles/main.css';
import { TacticalGlobe } from './engines/globe.js';
import { CloseUpMap } from './engines/closeupMap.js';
import { loadSatelliteCatalog, propagateSatellite, computeGroundTrack } from './engines/orbital.js';
import {
  fetchUsgsEarthquakes,
  fetchNasaEonetEvents,
  fetchNoaaSpaceWeather,
  fetchOpenSkyAircraft,
  searchNominatim
} from './engines/feeds.js';
import {
  checkBackendHealth,
  fetchWave2Adsb,
  fetchWave2Ais,
  fetchWave2Firms,
  fetchWave2Ioda,
  fetchDvrSnapshot,
  getBackendUrl,
  setBackendUrl
} from './engines/backend.js';
import { formatCoord } from './engines/geodesic.js';
import { SUBMARINE_CABLES } from './data/cables.js';
import { KIWISDR_NODES } from './data/kiwisdr.js';
import { TargetDossier } from './ui/dossier.js';
import { openEntityGraphModal } from './ui/graphView.js';
import { UavHud } from './ui/uavHud.js';
import {
  fetchLiveIodaOutages,
  generateBlackoutDrillOutages,
  evaluateDigitalBackbone
} from './engines/cyber.js';

const SETTINGS_KEY = 'ronin_isr_ui_settings_v1';

function loadUiSettings() {
  const defaults = { theme: 'mi6', topo: true, anim: true, tile: 'SAT' };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return raw ? { ...defaults, ...JSON.parse(raw) } : defaults;
  } catch {
    return defaults;
  }
}

function saveUiSettings(prefs) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore
  }
}

const uiPrefs = loadUiSettings();

const state = {
  satellites: [],
  selectedSatId: null,
  earthquakes: [],
  eonet: [],
  aircraft: [],
  gpsJamZones: [],
  vessels: [],
  firms: [],
  ioda: [],
  liveIoda: [],
  blackoutDrill: false,
  spaceWeather: null,
  backendOnline: false,
  dvrMode: false,
  closeupActive: false,
  uavActive: false,
  uavTarget: null,
  prevOpticalMode: 'MI6',
  lastTarget: null,
  playing: true,
  warpFactor: 1,
  offsetMinutes: 0,
  simDate: new Date(),
  lastTickMs: performance.now(),
  lastTrackUpdateMs: 0,
  lastDvrFetchMs: 0
};

// DOM References
const globeContainer = document.getElementById('globe-container');
const closeupContainer = document.getElementById('closeup-map-container');
const closeupToolbar = document.getElementById('closeup-toolbar');
const uavHudEl = document.getElementById('uav-hud');
const uavModeBtn = document.getElementById('btn-uav-mode');
const viewModeBtn = document.getElementById('btn-view-mode');
const dossierPanel = document.getElementById('dossier-panel');
const graphModalEl = document.getElementById('graph-modal');
const settingsModalEl = document.getElementById('settings-modal');
const entityToast = document.getElementById('entity-toast');
const simClockEl = document.getElementById('sim-clock');
const cursorCoordsEl = document.getElementById('cursor-coords');
const satSelectorEl = document.getElementById('sat-selector');
const satTelemetryEl = document.getElementById('sat-telemetry');
const tleSourceEl = document.getElementById('tle-source');
const scrubberEl = document.getElementById('time-scrubber');
const warpOffsetLabelEl = document.getElementById('warp-offset-label');
const searchInputEl = document.getElementById('nominatim-search');
const searchResultsEl = document.getElementById('search-results');
const backendStatusTextEl = document.getElementById('backend-status-text');
const dvrModeBtn = document.getElementById('btn-dvr-mode');

// Initialize Target Dossier
const dossier = new TargetDossier(dossierPanel, {
  onUpdatePlume: (plume) => {
    globe.setPlumeCone(plume);
    closeupMap.setPlumeCone(plume);
  },
  onUpdateGeodesicArc: (ptA, ptB) => {
    globe.setGeodesicArc(ptA, ptB);
    closeupMap.setGeodesicArc(ptA, ptB);
  },
  onUpdateViewshed: (vs) => {
    globe.setDemViewshed(vs);
    closeupMap.setDemViewshed(vs);
  },
  onOpenEntityGraph: (graph) => openEntityGraphModal(graphModalEl, graph),
  onOpenCloseUp: (lat, lon) => enterCloseUpMap(lat, lon, 13),
  onLaunchUav: (lat, lon) => enterUavMode(lat, lon, 'CLOSEUP'),
  onSelectSatelliteId: (satId) => selectSatellite(satId, true)
});

// Initialize 3D WebGL Tactical Globe
const globe = new TacticalGlobe(globeContainer, {
  onHoverCoord: ({ lat, lon }) => {
    cursorCoordsEl.textContent = formatCoord(lat, lon, 3);
  },
  onClickGlobe: ({ lat, lon }) => {
    hideEntityToast();
    openTargetDossier(lat, lon);
  },
  onSelectEntity: (entity) => handleEntitySelection(entity)
});

// Initialize Close-Up High-Res Satellite & Topographic Map
const closeupMap = new CloseUpMap(closeupContainer, {
  onHoverCoord: ({ lat, lon }) => {
    cursorCoordsEl.textContent = formatCoord(lat, lon, 4);
  },
  onClickMap: ({ lat, lon }) => {
    hideEntityToast();
    openTargetDossier(lat, lon);
  },
  onSelectEntity: (entity) => handleEntitySelection(entity)
});

// Apply Persisted UI Theme / Topo / Animation Settings
function applyUiSettings() {
  document.body.dataset.theme = uiPrefs.theme;
  document.body.dataset.topo = uiPrefs.topo ? 'on' : 'off';
  document.body.dataset.anim = uiPrefs.anim ? 'on' : 'off';

  const defaultOptical = uiPrefs.theme === 'mi6' ? 'MI6' : 'STD';
  setOpticalMode(defaultOptical);
  globe.setTopoContours(uiPrefs.topo);
  closeupMap.setBaseStyle(uiPrefs.tile);

  // Sync Settings Modal buttons
  document.querySelectorAll('.btn-set-theme').forEach((b) => {
    b.classList.toggle('active', b.dataset.theme === uiPrefs.theme);
  });
  const topoBtn = document.getElementById('btn-toggle-topo');
  if (topoBtn) {
    topoBtn.textContent = uiPrefs.topo ? 'ON' : 'OFF';
    topoBtn.classList.toggle('active', uiPrefs.topo);
  }
  const animBtn = document.getElementById('btn-toggle-anim');
  if (animBtn) {
    animBtn.textContent = uiPrefs.anim ? 'ON' : 'OFF';
    animBtn.classList.toggle('active', uiPrefs.anim);
  }
  syncTileButtons(uiPrefs.tile);
}

function setOpticalMode(mode) {
  document.body.dataset.mode = mode;
  globe.setOpticalMode(mode);
  document.querySelectorAll('.mode-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.mode === mode);
  });
}

function syncTileButtons(tileKey) {
  document.querySelectorAll('.btn-tile-style, .btn-set-tile').forEach((b) => {
    b.classList.toggle('active', b.dataset.tile === tileKey);
  });
}

function syncCloseUpLayers() {
  if (!state.closeupActive) return;
  closeupMap.syncData({
    aircraft: state.aircraft,
    vessels: state.vessels,
    earthquakes: state.earthquakes,
    eonet: state.eonet,
    firms: state.firms,
    kiwisdr: KIWISDR_NODES
  });
  if (state.lastTarget) {
    closeupMap.setTargetMarker(state.lastTarget.lat, state.lastTarget.lon);
  }
}

function enterCloseUpMap(lat, lon, zoom = 12) {
  state.closeupActive = true;
  closeupMap.show(lat, lon, zoom);
  closeupMap.setBaseStyle(uiPrefs.tile);
  closeupToolbar.classList.add('visible');
  viewModeBtn.textContent = '3D ORBIT';
  setTimeout(syncCloseUpLayers, 80);
}

function exitCloseUpMap() {
  if (!state.closeupActive) return;
  closeupMap.stopUavOrbit();
  const center = closeupMap.getCenter();
  state.closeupActive = false;
  closeupMap.hide();
  closeupToolbar.classList.remove('visible');
  viewModeBtn.textContent = 'CLOSE-UP MAP';
  if (!state.uavActive) globe.flyTo(center.lat, center.lon, 2.05);
}

// Initialize Predator MQ-9 Thermal ISR HUD
const uavHud = new UavHud(uavHudEl, {
  onPolarityChange: (pol) => {
    document.body.dataset.uav = pol;
  },
  onOrbitStateChange: ({ paused, dir }) => {
    globe.setUavOrbitState({ paused, dir });
    closeupMap.setUavOrbitState({ paused, dir });
  },
  onSwitchView: (mode) => {
    if (!state.uavTarget) return;
    enterUavMode(state.uavTarget.lat, state.uavTarget.lon, mode);
  },
  onExit: () => exitUavMode()
});

function enterUavMode(lat, lon, viewMode = 'CLOSEUP') {
  if (!state.uavActive) {
    state.prevOpticalMode = document.body.dataset.mode || 'MI6';
  }
  state.uavActive = true;
  state.uavTarget = { lat, lon };
  state.lastTarget = { lat, lon };
  uavModeBtn.classList.add('active');
  uavModeBtn.textContent = 'EXIT MQ-9';

  // Switch to White-Hot Thermal ISR (WHOT)
  document.body.dataset.uav = uavHud.polarity || 'WHOT';
  setOpticalMode('FLIR');
  dossier.close();

  const onTelemetry = (t) => uavHud.updateTelemetry(t);

  if (viewMode === 'CLOSEUP') {
    globe.stopUavOrbit();
    state.closeupActive = true;
    closeupMap.show(lat, lon, 15);
    closeupMap.setBaseStyle('SAT');
    closeupToolbar.classList.remove('visible');
    viewModeBtn.textContent = '3D ORBIT';
    setTimeout(() => {
      syncCloseUpLayers();
      closeupMap.startUavOrbit(lat, lon, {
        dir: uavHud.dir,
        paused: uavHud.paused,
        onTelemetry
      });
    }, 120);
  } else {
    closeupMap.stopUavOrbit();
    if (state.closeupActive) {
      state.closeupActive = false;
      closeupMap.hide();
      closeupToolbar.classList.remove('visible');
      viewModeBtn.textContent = 'CLOSE-UP MAP';
    }
    globe.setTargetMarker(lat, lon);
    globe.startUavOrbit(lat, lon, {
      dir: uavHud.dir,
      paused: uavHud.paused,
      onTelemetry
    });
  }

  uavHud.show({ lat, lon, viewMode });
}

function exitUavMode() {
  if (!state.uavActive) return;
  state.uavActive = false;
  delete document.body.dataset.uav;
  uavHud.hide();
  globe.stopUavOrbit();
  closeupMap.stopUavOrbit();
  uavModeBtn.classList.remove('active');
  uavModeBtn.textContent = 'MQ-9 UAV';
  if (state.closeupActive) {
    closeupToolbar.classList.add('visible');
  }
  setOpticalMode(state.prevOpticalMode || (uiPrefs.theme === 'mi6' ? 'MI6' : 'STD'));
}

uavModeBtn.addEventListener('click', () => {
  if (state.uavActive) {
    exitUavMode();
  } else {
    const t = state.lastTarget || (state.closeupActive ? closeupMap.getCenter() : globe.getCameraCenterLatLon());
    enterUavMode(t.lat, t.lon, 'CLOSEUP');
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.uavActive) {
    exitUavMode();
  }
});

// Render static curated datasets immediately
globe.setSubmarineCables(SUBMARINE_CABLES);
globe.setKiwiSdrNodes(KIWISDR_NODES);
document.getElementById('count-cables').textContent = String(SUBMARINE_CABLES.length);
document.getElementById('count-kiwisdr').textContent = String(KIWISDR_NODES.length);

function openTargetDossier(lat, lon) {
  state.lastTarget = { lat, lon };
  globe.setTargetMarker(lat, lon);
  closeupMap.setTargetMarker(lat, lon);
  dossier.open(lat, lon, {
    simDate: state.simDate,
    satellites: state.satellites,
    earthquakes: state.earthquakes,
    eonet: state.eonet,
    aircraft: state.aircraft,
    vessels: state.vessels,
    firms: state.firms,
    ioda: state.ioda,
    spaceWeather: state.spaceWeather
  });
}

function showEntityToast(title, subtitle, detailsHtml, actionHtml = '') {
  entityToast.innerHTML = `
    <div class="entity-toast-head">
      <div>
        <div class="dossier-eyebrow">${subtitle}</div>
        <strong>${title}</strong>
      </div>
      <button id="btn-close-toast" class="btn-icon" aria-label="Close">✕</button>
    </div>
    <div class="mono" style="font-size:11px; color: var(--text-secondary); margin-bottom: 8px;">${detailsHtml}</div>
    <div style="display:flex; gap:6px; flex-wrap:wrap;">${actionHtml}</div>
  `;
  entityToast.classList.add('visible');
  entityToast.querySelector('#btn-close-toast')?.addEventListener('click', hideEntityToast);
}

function hideEntityToast() {
  entityToast.classList.remove('visible');
}

function handleEntitySelection(entity) {
  if (entity.pickType === 'satellite' && entity.sat) {
    selectSatellite(entity.sat.id, false);
    const p = entity.propagated;
    if (p) {
      showEntityToast(
        entity.sat.name,
        `SGP4 ORBITAL ASSET · NORAD ${entity.sat.noradId}`,
        `ALT: ${p.altKm.toFixed(1)} km · VEL: ${p.velocityKms.toFixed(2)} km/s<br/>SUB-PT: ${formatCoord(p.lat, p.lon, 2)} · SWATH R: ${Math.round(p.sensorRadiusKm)} km`,
        `<button id="toast-dossier-btn" class="btn-chip">DOSSIER AT NADIR</button>`
      );
      entityToast.querySelector('#toast-dossier-btn')?.addEventListener('click', () => openTargetDossier(p.lat, p.lon));
    }
    return;
  }

  if (entity.pickType === 'kiwisdr' && entity.data) {
    const k = entity.data;
    showEntityToast(
      k.name,
      `HF SIGINT RECEIVER · ${k.type}`,
      `${k.location} · ${k.band}<br/>${formatCoord(k.lat, k.lon, 3)}`,
      `<a class="btn-chip btn-accent" href="${k.url}" target="_blank" rel="noopener noreferrer">OPEN LIVE SDR ↗</a>
       <button id="toast-dossier-btn" class="btn-chip">SECTOR DOSSIER</button>`
    );
    entityToast.querySelector('#toast-dossier-btn')?.addEventListener('click', () => openTargetDossier(k.lat, k.lon));
    return;
  }

  if (entity.pickType === 'earthquake' && entity.data) {
    const q = entity.data;
    showEntityToast(
      `M${q.mag.toFixed(1)} — ${q.place}`,
      `USGS SEISMIC EVENT${q.tsunami ? ' · TSUNAMI FLAG' : ''}`,
      `DEPTH: ${q.depthKm.toFixed(1)} km · ${q.time.toISOString().slice(11, 19)}Z<br/>${formatCoord(q.lat, q.lon, 3)}`,
      `<button id="toast-dossier-btn" class="btn-chip btn-accent">OPEN DOSSIER</button>
       <button id="toast-closeup-btn" class="btn-chip">CLOSE-UP</button>`
    );
    entityToast.querySelector('#toast-dossier-btn')?.addEventListener('click', () => openTargetDossier(q.lat, q.lon));
    entityToast.querySelector('#toast-closeup-btn')?.addEventListener('click', () => enterCloseUpMap(q.lat, q.lon, 11));
    return;
  }

  if (entity.pickType === 'eonet' && entity.data) {
    const ev = entity.data;
    showEntityToast(
      ev.title,
      `NASA EONET · ${ev.category.toUpperCase()}`,
      `UPDATED: ${ev.date.toISOString().slice(0, 10)}<br/>${formatCoord(ev.lat, ev.lon, 3)}`,
      `<button id="toast-dossier-btn" class="btn-chip btn-accent">OPEN DOSSIER</button>
       <button id="toast-closeup-btn" class="btn-chip">CLOSE-UP</button>`
    );
    entityToast.querySelector('#toast-dossier-btn')?.addEventListener('click', () => openTargetDossier(ev.lat, ev.lon));
    entityToast.querySelector('#toast-closeup-btn')?.addEventListener('click', () => enterCloseUpMap(ev.lat, ev.lon, 11));
    return;
  }

  if (entity.pickType === 'aircraft' && entity.data) {
    const ac = entity.data;
    showEntityToast(
      `${ac.callsign} (${ac.icao24.toUpperCase()})`,
      `ADS-B CONTACT · ${ac.originCountry || 'LIVE'}`,
      `ALT: ${ac.altFt.toLocaleString()} ft · SPD: ${ac.speedKts} kts · SQUAWK: ${ac.squawk || 'N/A'}<br/>${(ac.anomalies || []).join(' · ') || 'NOMINAL TRACK'}`,
      `<button id="toast-dossier-btn" class="btn-chip btn-accent">SECTOR DOSSIER</button>
       <button id="toast-closeup-btn" class="btn-chip">CLOSE-UP</button>`
    );
    entityToast.querySelector('#toast-dossier-btn')?.addEventListener('click', () => openTargetDossier(ac.lat, ac.lon));
    entityToast.querySelector('#toast-closeup-btn')?.addEventListener('click', () => enterCloseUpMap(ac.lat, ac.lon, 12));
    return;
  }

  if (entity.pickType === 'vessel' && entity.data) {
    const v = entity.data;
    showEntityToast(
      `${v.name} (MMSI ${v.mmsi})`,
      v.isDarkVessel ? 'WAVE 2 // AIS DARK-VESSEL ALERT' : 'AIS MARITIME VESSEL',
      `SOG: ${v.sog.toFixed(1)} kts · COG: ${Math.round(v.cog)}°<br/>${v.darkReason || formatCoord(v.lat, v.lon, 3)}`,
      `<button id="toast-dossier-btn" class="btn-chip btn-accent">SECTOR DOSSIER</button>
       <button id="toast-closeup-btn" class="btn-chip">CLOSE-UP</button>`
    );
    entityToast.querySelector('#toast-dossier-btn')?.addEventListener('click', () => openTargetDossier(v.lat, v.lon));
    entityToast.querySelector('#toast-closeup-btn')?.addEventListener('click', () => enterCloseUpMap(v.lat, v.lon, 12));
    return;
  }

  if (entity.pickType === 'firms' && entity.data) {
    const f = entity.data;
    showEntityToast(
      `Thermal Hotspot — ${Math.round(f.frp)} MW FRP`,
      `NASA FIRMS · ${f.satellite}`,
      `BRIGHTNESS: ${Math.round(f.brightness)} K · ${f.acqDatetime}<br/>${formatCoord(f.lat, f.lon, 3)}`,
      `<button id="toast-dossier-btn" class="btn-chip btn-accent">OPEN DOSSIER</button>
       <button id="toast-closeup-btn" class="btn-chip">CLOSE-UP</button>`
    );
    entityToast.querySelector('#toast-dossier-btn')?.addEventListener('click', () => openTargetDossier(f.lat, f.lon));
    entityToast.querySelector('#toast-closeup-btn')?.addEventListener('click', () => enterCloseUpMap(f.lat, f.lon, 13));
    return;
  }

  if (entity.pickType === 'ioda' && entity.data) {
    const o = entity.data;
    showEntityToast(
      `${o.entityName} (${o.entityCode})`,
      `IODA INTERNET OUTAGE · ${o.datasource.toUpperCase()}`,
      `SEVERITY: ${o.level.toUpperCase()} · SCORE: ${o.score.toFixed(1)}<br/>${formatCoord(o.lat, o.lon, 2)}`,
      `<button id="toast-dossier-btn" class="btn-chip btn-accent">SECTOR DOSSIER</button>
       <button id="toast-closeup-btn" class="btn-chip">CLOSE-UP</button>`
    );
    entityToast.querySelector('#toast-dossier-btn')?.addEventListener('click', () => openTargetDossier(o.lat, o.lon));
    entityToast.querySelector('#toast-closeup-btn')?.addEventListener('click', () => enterCloseUpMap(o.lat, o.lon, 9));
    return;
  }

  if (entity.pickType === 'ixp' && entity.data) {
    const n = entity.data;
    showEntityToast(
      n.name,
      `GLOBAL IXP BACKBONE · ${n.status}`,
      `COUNTRY: ${n.cc} · ${formatCoord(n.lat, n.lon, 2)}${n.outage ? `<br/>ALERT: ${n.outage.entityName}` : '<br/>BGP PEERING NOMINAL'}`,
      `<button id="toast-dossier-btn" class="btn-chip btn-accent">SECTOR DOSSIER</button>`
    );
    entityToast.querySelector('#toast-dossier-btn')?.addEventListener('click', () => openTargetDossier(n.lat, n.lon));
  }
}

function selectSatellite(satId, flyToSat = false) {
  state.selectedSatId = satId || null;
  if (satSelectorEl.value !== satId) satSelectorEl.value = satId || '';
  const sat = state.satellites.find((s) => s.id === satId);
  if (!sat) {
    globe.setSelectedSatelliteOverlay(null, null);
    return;
  }
  const prop = propagateSatellite(sat, state.simDate);
  if (prop) {
    const track = computeGroundTrack(sat, state.simDate, 45, 75, 2);
    globe.setSelectedSatelliteOverlay(prop, track);
    updateSatTelemetryBox(prop);
    if (flyToSat) {
      if (state.closeupActive) exitCloseUpMap();
      globe.flyTo(prop.lat, prop.lon, 2.25);
    }
  }
}

function updateSatTelemetryBox(prop) {
  if (!prop) return;
  satTelemetryEl.innerHTML = `
    <div class="telemetry-row"><span>ASSET</span><strong>${prop.sat.name.slice(0, 18)}</strong></div>
    <div class="telemetry-row"><span>CATEGORY</span><span>${prop.sat.category} · #${prop.sat.noradId}</span></div>
    <div class="telemetry-row"><span>SUB-POINT</span><span>${formatCoord(prop.lat, prop.lon, 2)}</span></div>
    <div class="telemetry-row"><span>ALT / VEL</span><span>${prop.altKm.toFixed(0)} km · ${prop.velocityKms.toFixed(2)} km/s</span></div>
    <div class="telemetry-row"><span>SENSOR R</span><span>${Math.round(prop.sensorRadiusKm)} km</span></div>
  `;
}

async function initOrbitalCatalog(forceRefresh = false) {
  tleSourceEl.textContent = 'FETCHING...';
  const { satellites, source } = await loadSatelliteCatalog({ forceRefresh });
  state.satellites = satellites;
  tleSourceEl.textContent = source.includes('LIVE') ? 'CELESTRAK' : 'FALLBACK';
  tleSourceEl.title = source;
  document.getElementById('count-satellites').textContent = String(satellites.length);

  satSelectorEl.innerHTML = satellites
    .map((s) => `<option value="${s.id}">[${s.category}] ${s.name}</option>`)
    .join('');

  const iss = satellites.find((s) => s.name.toUpperCase().includes('ISS')) || satellites[0];
  if (iss) selectSatellite(iss.id, false);
}

async function syncAllFeeds() {
  const refreshBtn = document.getElementById('btn-refresh-feeds');
  refreshBtn.textContent = '...';

  const health = await checkBackendHealth();
  state.backendOnline = Boolean(health && health.status === 'ok');
  backendStatusTextEl.textContent = state.backendOnline ? 'W2 LIVE' : 'STATIC';
  backendStatusTextEl.style.color = state.backendOnline ? 'var(--ok)' : 'var(--text-muted)';

  const [quakesRes, eonetRes, swpcRes] = await Promise.allSettled([
    fetchUsgsEarthquakes(),
    fetchNasaEonetEvents(65),
    fetchNoaaSpaceWeather()
  ]);

  if (quakesRes.status === 'fulfilled') {
    state.earthquakes = quakesRes.value;
    globe.setEarthquakes(state.earthquakes);
    document.getElementById('count-earthquakes').textContent = String(state.earthquakes.length);
  }

  if (eonetRes.status === 'fulfilled') {
    state.eonet = eonetRes.value;
    globe.setEonetEvents(state.eonet);
    document.getElementById('count-eonet').textContent = String(state.eonet.length);
  }

  if (swpcRes.status === 'fulfilled') {
    state.spaceWeather = swpcRes.value;
    const sw = swpcRes.value;
    document.getElementById('swpc-kp').textContent = sw.kp !== null ? `Kp ${sw.kp.toFixed(1)}` : 'Kp --';
    document.getElementById('swpc-wind').textContent = sw.windSpeedKms !== null ? `${Math.round(sw.windSpeedKms)} km/s` : '-- km/s';
    document.getElementById('stat-swpc-scale').textContent = sw.stormScale;
  }

  if (state.backendOnline) {
    const [adsbW2, aisW2, firmsW2, iodaW2] = await Promise.all([
      fetchWave2Adsb(),
      fetchWave2Ais(),
      fetchWave2Firms(),
      fetchWave2Ioda()
    ]);

    if (adsbW2) {
      state.aircraft = adsbW2.aircraft || [];
      state.gpsJamZones = adsbW2.gpsJamZones || [];
      globe.setAircraft(state.aircraft);
      globe.setGpsJamZones(state.gpsJamZones);
      document.getElementById('count-aircraft').textContent = String(state.aircraft.length);
      document.getElementById('count-gpsjam').textContent = String(state.gpsJamZones.length);
      document.getElementById('stat-adsb-anom').textContent = `${adsbW2.anomalyCount || 0} (${adsbW2.loiterCount || 0} LTR)`;
    }

    if (aisW2) {
      state.vessels = aisW2.vessels || [];
      globe.setVessels(state.vessels);
      document.getElementById('count-vessels').textContent =
        aisW2.status === 'AWAITING_FREE_KEY' ? 'KEY' : String(state.vessels.length);
      document.getElementById('stat-dark-ships').textContent = String(aisW2.darkVesselCount || 0);
    }

    if (firmsW2) {
      state.firms = firmsW2.hotspots || [];
      globe.setFirmsHotspots(state.firms);
      document.getElementById('count-firms').textContent = String(state.firms.length);
    }

    if (iodaW2 && Array.isArray(iodaW2.outages) && iodaW2.outages.length > 0) {
      state.liveIoda = iodaW2.outages;
    }
  } else {
    try {
      const adsb = await fetchOpenSkyAircraft({ maxAircraft: 420 });
      state.aircraft = adsb.aircraft;
      globe.setAircraft(state.aircraft);
      document.getElementById('count-aircraft').textContent = String(state.aircraft.length);
      document.getElementById('stat-adsb-anom').textContent = `${adsb.anomalyCount} FLAG`;
    } catch {
      document.getElementById('count-aircraft').textContent = 'LIMIT';
    }
    document.getElementById('count-vessels').textContent = 'W2';
    document.getElementById('count-firms').textContent = 'W2';
    document.getElementById('count-gpsjam').textContent = 'W2';
  }

  // Always fetch live zero-key Georgia Tech IODA v2 outages directly if not already loaded from Wave 2
  if (!state.backendOnline || state.liveIoda.length === 0) {
    try {
      state.liveIoda = await fetchLiveIodaOutages(12);
    } catch {
      // keep existing liveIoda
    }
  }

  applyCyberNetworkState();
  syncCloseUpLayers();
  refreshBtn.textContent = 'SYNC';
}

function applyCyberNetworkState() {
  const combined = state.blackoutDrill
    ? [...generateBlackoutDrillOutages(), ...state.liveIoda]
    : [...state.liveIoda];
  state.ioda = combined;

  const backbone = evaluateDigitalBackbone(combined);
  globe.setIodaOutages(combined);
  globe.setDigitalBackbone(backbone);

  document.getElementById('count-ioda').textContent = String(combined.length);
  document.getElementById('count-digitalnet').textContent = String(backbone.links.length);
  const sevEl = document.getElementById('stat-severed-links');
  if (sevEl) {
    sevEl.textContent = `${backbone.severedCount} CUT · ${backbone.degradedCount} DEG`;
    sevEl.style.color = backbone.severedCount > 0 ? '#ff2a42' : 'var(--ok)';
  }

  const feedEl = document.getElementById('cyber-outage-feed');
  if (!feedEl) return;

  if (combined.length === 0) {
    feedEl.innerHTML = '<div class="muted-note">GLOBAL BGP NOMINAL · CLICK DRILL TO SIMULATE CUT</div>';
    return;
  }

  feedEl.innerHTML = combined
    .slice(0, 8)
    .map((o) => {
      const isCrit = o.level === 'critical';
      return `
        <div class="outage-item ${isCrit ? 'crit' : ''}" data-lat="${o.lat}" data-lon="${o.lon}">
          <span class="outage-name">${o.entityName}</span>
          <span class="outage-badge ${isCrit ? '' : 'warn'}">${isCrit ? 'CUT' : 'DEG'}</span>
        </div>`;
    })
    .join('');

  feedEl.querySelectorAll('.outage-item').forEach((row) => {
    row.addEventListener('click', () => {
      const lat = parseFloat(row.dataset.lat);
      const lon = parseFloat(row.dataset.lon);
      if (state.closeupActive) closeupMap.flyTo(lat, lon, 11);
      else globe.flyTo(lat, lon, 1.9);
      openTargetDossier(lat, lon);
    });
  });
}

document.getElementById('btn-blackout-drill')?.addEventListener('click', (e) => {
  state.blackoutDrill = !state.blackoutDrill;
  e.currentTarget.classList.toggle('active', state.blackoutDrill);
  e.currentTarget.textContent = state.blackoutDrill ? 'STOP DRILL' : 'DRILL';
  applyCyberNetworkState();
  if (state.blackoutDrill && !state.closeupActive) {
    globe.flyTo(30.04, 31.24, 2.25);
  }
});

async function syncDvrSnapshotIfNeeded() {
  if (!state.dvrMode || !state.backendOnline) return;
  const now = performance.now();
  if (now - state.lastDvrFetchMs < 700) return;
  state.lastDvrFetchMs = now;

  const snap = await fetchDvrSnapshot(state.simDate.toISOString(), 12);
  if (!snap) return;
  state.aircraft = snap.aircraft || [];
  state.vessels = snap.vessels || [];
  state.firms = snap.firms || [];
  state.ioda = snap.ioda || [];
  globe.setAircraft(state.aircraft);
  globe.setVessels(state.vessels);
  globe.setFirmsHotspots(state.firms);
  globe.setIodaOutages(state.ioda);
  syncCloseUpLayers();
}

function updateWarpLabel() {
  const mins = Math.round(state.offsetMinutes);
  const sign = mins >= 0 ? '+' : '-';
  const abs = Math.abs(mins);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  const modeTag = state.dvrMode ? '72H DVR' : Math.abs(mins) < 1 && state.warpFactor === 1 ? 'LIVE' : `${state.warpFactor}× WARP`;
  warpOffsetLabelEl.textContent = `OFFSET: ${sign}${hh}:${mm} (${modeTag})`;
}

function simulationTick() {
  const nowPerf = performance.now();
  const dtSec = (nowPerf - state.lastTickMs) / 1000;
  state.lastTickMs = nowPerf;

  if (state.playing && state.warpFactor > 1) {
    state.offsetMinutes += (dtSec * (state.warpFactor - 1)) / 60;
    const minVal = state.dvrMode ? -4320 : -720;
    const maxVal = state.dvrMode ? 0 : 1440;
    if (state.offsetMinutes > maxVal) state.offsetMinutes = minVal;
    scrubberEl.value = String(Math.round(state.offsetMinutes));
  }

  state.simDate = new Date(Date.now() + state.offsetMinutes * 60000);
  simClockEl.textContent = state.simDate.toISOString().replace('T', ' ').slice(0, 19) + 'Z';
  updateWarpLabel();

  globe.setSimDate(state.simDate);

  if (state.satellites.length > 0) {
    const propagated = [];
    let selectedProp = null;
    for (const sat of state.satellites) {
      const p = propagateSatellite(sat, state.simDate);
      if (p) {
        propagated.push(p);
        if (sat.id === state.selectedSatId) selectedProp = p;
      }
    }
    globe.updateSatellites(propagated, state.selectedSatId);

    if (selectedProp && nowPerf - state.lastTrackUpdateMs > 1200) {
      state.lastTrackUpdateMs = nowPerf;
      const track = computeGroundTrack(selectedProp.sat, state.simDate, 45, 75, 2);
      globe.setSelectedSatelliteOverlay(selectedProp, track);
      updateSatTelemetryBox(selectedProp);
    }
  }

  if (state.dvrMode) syncDvrSnapshotIfNeeded();
}

setInterval(simulationTick, 450);

// ============================================================================
// UI Event Bindings
// ============================================================================

// Close-Up Map <-> 3D Orbit View Toggle
viewModeBtn.addEventListener('click', () => {
  if (state.closeupActive) {
    exitCloseUpMap();
  } else {
    const target = state.lastTarget || globe.getCameraCenterLatLon();
    enterCloseUpMap(target.lat, target.lon, state.lastTarget ? 13 : 6);
  }
});

document.getElementById('btn-return-orbit').addEventListener('click', exitCloseUpMap);

document.querySelectorAll('.btn-tile-style, .btn-set-tile').forEach((btn) => {
  btn.addEventListener('click', () => {
    uiPrefs.tile = btn.dataset.tile;
    saveUiSettings(uiPrefs);
    closeupMap.setBaseStyle(uiPrefs.tile);
    syncTileButtons(uiPrefs.tile);
  });
});

// Settings Modal Controls
document.getElementById('btn-open-settings').addEventListener('click', () => {
  document.getElementById('input-backend-url').value = getBackendUrl();
  settingsModalEl.classList.add('visible');
});

document.getElementById('btn-close-settings').addEventListener('click', () => {
  settingsModalEl.classList.remove('visible');
});

settingsModalEl.addEventListener('click', (e) => {
  if (e.target === settingsModalEl) settingsModalEl.classList.remove('visible');
});

document.querySelectorAll('.btn-set-theme').forEach((btn) => {
  btn.addEventListener('click', () => {
    uiPrefs.theme = btn.dataset.theme;
    saveUiSettings(uiPrefs);
    applyUiSettings();
  });
});

document.getElementById('btn-toggle-topo').addEventListener('click', () => {
  uiPrefs.topo = !uiPrefs.topo;
  saveUiSettings(uiPrefs);
  applyUiSettings();
});

document.getElementById('btn-toggle-anim').addEventListener('click', () => {
  uiPrefs.anim = !uiPrefs.anim;
  saveUiSettings(uiPrefs);
  applyUiSettings();
});

document.getElementById('btn-save-backend').addEventListener('click', () => {
  const val = document.getElementById('input-backend-url').value;
  setBackendUrl(val);
  settingsModalEl.classList.remove('visible');
  syncAllFeeds();
});

// Optical HUD Modes
document.querySelectorAll('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => setOpticalMode(btn.dataset.mode));
});

// Layer Visibility Toggles (synced to both 3D Globe & Close-Up Map)
document.querySelectorAll('input[data-layer]').forEach((checkbox) => {
  checkbox.addEventListener('change', () => {
    globe.setLayerVisibility(checkbox.dataset.layer, checkbox.checked);
    closeupMap.setLayerVisibility(checkbox.dataset.layer, checkbox.checked);
  });
});

// Satellite Dropdown Lock
satSelectorEl.addEventListener('change', (e) => selectSatellite(e.target.value, true));

// Strategic Chokepoint Quick-Jumps
document.querySelectorAll('.btn-jump').forEach((btn) => {
  btn.addEventListener('click', () => {
    const lat = parseFloat(btn.dataset.lat);
    const lon = parseFloat(btn.dataset.lon);
    if (state.closeupActive) closeupMap.flyTo(lat, lon, 11);
    else globe.flyTo(lat, lon, 1.95);
    openTargetDossier(lat, lon);
  });
});

// 72h Global DVR Toggle
dvrModeBtn.addEventListener('click', () => {
  if (!state.backendOnline && !state.dvrMode) {
    window.alert('Start the Wave 2 FastAPI + DuckDB backend (docker compose up) to unlock 72h Global DVR playback.');
    return;
  }
  state.dvrMode = !state.dvrMode;
  dvrModeBtn.textContent = state.dvrMode ? '72H DVR' : 'ORBITAL';
  dvrModeBtn.classList.toggle('active', state.dvrMode);
  scrubberEl.min = state.dvrMode ? '-4320' : '-720';
  scrubberEl.max = state.dvrMode ? '0' : '1440';
  document.getElementById('scrubber-min-label').textContent = state.dvrMode ? '-72H' : '-12H';
  document.getElementById('scrubber-max-label').textContent = state.dvrMode ? 'NOW' : '+24H';
  state.offsetMinutes = 0;
  scrubberEl.value = '0';
  updateWarpLabel();
  if (!state.dvrMode) syncAllFeeds();
});

// Orbital Time-Warp Controls
const playPauseBtn = document.getElementById('btn-play-pause');
playPauseBtn.addEventListener('click', () => {
  state.playing = !state.playing;
  playPauseBtn.textContent = state.playing ? 'PAUSE' : 'PLAY';
  playPauseBtn.classList.toggle('active', state.playing);
});

document.querySelectorAll('.btn-warp').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.warpFactor = Number(btn.dataset.warp) || 1;
    document.querySelectorAll('.btn-warp').forEach((b) => b.classList.toggle('active', b === btn));
    updateWarpLabel();
  });
});

document.getElementById('btn-time-now').addEventListener('click', () => {
  state.offsetMinutes = 0;
  state.warpFactor = 1;
  state.playing = true;
  scrubberEl.value = '0';
  playPauseBtn.textContent = 'PAUSE';
  playPauseBtn.classList.add('active');
  document.querySelectorAll('.btn-warp').forEach((b) => b.classList.toggle('active', b.dataset.warp === '1'));
  simulationTick();
  dossier.updateSimDate(state.simDate);
});

scrubberEl.addEventListener('input', () => {
  state.offsetMinutes = Number(scrubberEl.value) || 0;
  state.lastTrackUpdateMs = 0;
  simulationTick();
  dossier.updateSimDate(state.simDate);
});

document.getElementById('btn-refresh-feeds').addEventListener('click', () => {
  syncAllFeeds();
  initOrbitalCatalog(true);
});

// Nominatim Geocoding Search + Coordinate Direct Jump
let searchTimer = null;
searchInputEl.addEventListener('input', () => {
  clearTimeout(searchTimer);
  const q = searchInputEl.value.trim();
  if (!q) {
    searchResultsEl.classList.remove('visible');
    searchResultsEl.innerHTML = '';
    return;
  }

  const coordMatch = q.match(/^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/);
  if (coordMatch) {
    const lat = parseFloat(coordMatch[1]);
    const lon = parseFloat(coordMatch[2]);
    if (lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
      searchResultsEl.innerHTML = `
        <div class="search-item" data-lat="${lat}" data-lon="${lon}">
          <span>Direct Coordinate Lock</span>
          <span class="mono">${formatCoord(lat, lon, 3)}</span>
        </div>`;
      searchResultsEl.classList.add('visible');
      bindSearchClicks();
      return;
    }
  }

  searchTimer = setTimeout(async () => {
    try {
      const results = await searchNominatim(q);
      searchResultsEl.innerHTML =
        results.length === 0
          ? '<div class="search-item"><span class="muted-note">No matches found</span></div>'
          : results
              .map(
                (r) => `
                <div class="search-item" data-lat="${r.lat}" data-lon="${r.lon}">
                  <span>${r.shortName}</span>
                  <span class="mono muted-note">${formatCoord(r.lat, r.lon, 2)}</span>
                </div>`
              )
              .join('');
      searchResultsEl.classList.add('visible');
      bindSearchClicks();
    } catch {
      searchResultsEl.classList.remove('visible');
    }
  }, 380);
});

function bindSearchClicks() {
  searchResultsEl.querySelectorAll('.search-item[data-lat]').forEach((item) => {
    item.addEventListener('click', () => {
      const lat = parseFloat(item.dataset.lat);
      const lon = parseFloat(item.dataset.lon);
      searchResultsEl.classList.remove('visible');
      searchInputEl.value = '';
      if (state.closeupActive) closeupMap.flyTo(lat, lon, 13);
      else globe.flyTo(lat, lon, 1.9);
      openTargetDossier(lat, lon);
    });
  });
}

document.addEventListener('click', (e) => {
  if (!e.target.closest('.search-wrap')) searchResultsEl.classList.remove('visible');
});

graphModalEl.addEventListener('click', (e) => {
  if (e.target === graphModalEl) graphModalEl.classList.remove('visible');
});

// Boot Sequence
applyUiSettings();
applyCyberNetworkState();
initOrbitalCatalog();
syncAllFeeds();
simulationTick();
setInterval(() => {
  if (!state.dvrMode) syncAllFeeds();
}, 3 * 60 * 1000);
