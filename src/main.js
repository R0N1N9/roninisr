/**
 * RONIN-ISR — Wave 1 Main Application Orchestrator
 */

import './styles/main.css';
import { TacticalGlobe } from './engines/globe.js';
import { loadSatelliteCatalog, propagateSatellite, computeGroundTrack } from './engines/orbital.js';
import {
  fetchUsgsEarthquakes,
  fetchNasaEonetEvents,
  fetchNoaaSpaceWeather,
  fetchOpenSkyAircraft,
  searchNominatim
} from './engines/feeds.js';
import { formatCoord } from './engines/geodesic.js';
import { SUBMARINE_CABLES } from './data/cables.js';
import { KIWISDR_NODES } from './data/kiwisdr.js';
import { TargetDossier } from './ui/dossier.js';

const state = {
  satellites: [],
  selectedSatId: null,
  earthquakes: [],
  eonet: [],
  aircraft: [],
  spaceWeather: null,
  playing: true,
  warpFactor: 1,       // 1x, 60x, 600x
  offsetMinutes: 0,    // -720 (-12h) to +1440 (+24h)
  simDate: new Date(),
  lastTickMs: performance.now(),
  lastTrackUpdateMs: 0
};

// DOM References
const globeContainer = document.getElementById('globe-container');
const dossierPanel = document.getElementById('dossier-panel');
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

// Initialize Target Dossier
const dossier = new TargetDossier(dossierPanel, {
  onUpdatePlume: (plume) => globe.setPlumeCone(plume),
  onUpdateGeodesicArc: (ptA, ptB) => globe.setGeodesicArc(ptA, ptB),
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
  onSelectEntity: (entity) => {
    handleEntitySelection(entity);
  }
});

// Render static curated datasets immediately
globe.setSubmarineCables(SUBMARINE_CABLES);
globe.setKiwiSdrNodes(KIWISDR_NODES);
document.getElementById('count-cables').textContent = String(SUBMARINE_CABLES.length);
document.getElementById('count-kiwisdr').textContent = String(KIWISDR_NODES.length);

function openTargetDossier(lat, lon) {
  globe.setTargetMarker(lat, lon);
  dossier.open(lat, lon, {
    simDate: state.simDate,
    satellites: state.satellites,
    earthquakes: state.earthquakes,
    eonet: state.eonet,
    aircraft: state.aircraft,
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
      entityToast.querySelector('#toast-dossier-btn')?.addEventListener('click', () => {
        openTargetDossier(p.lat, p.lon);
      });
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
    entityToast.querySelector('#toast-dossier-btn')?.addEventListener('click', () => {
      openTargetDossier(k.lat, k.lon);
    });
    return;
  }

  if (entity.pickType === 'earthquake' && entity.data) {
    const q = entity.data;
    showEntityToast(
      `M${q.mag.toFixed(1)} — ${q.place}`,
      `USGS SEISMIC EVENT${q.tsunami ? ' · TSUNAMI FLAG' : ''}`,
      `DEPTH: ${q.depthKm.toFixed(1)} km · ${q.time.toISOString().slice(11, 19)}Z<br/>${formatCoord(q.lat, q.lon, 3)}`,
      `<button id="toast-dossier-btn" class="btn-chip btn-accent">OPEN TARGET DOSSIER</button>`
    );
    entityToast.querySelector('#toast-dossier-btn')?.addEventListener('click', () => {
      openTargetDossier(q.lat, q.lon);
    });
    return;
  }

  if (entity.pickType === 'eonet' && entity.data) {
    const ev = entity.data;
    showEntityToast(
      ev.title,
      `NASA EONET · ${ev.category.toUpperCase()}`,
      `UPDATED: ${ev.date.toISOString().slice(0, 10)}<br/>${formatCoord(ev.lat, ev.lon, 3)}`,
      `<button id="toast-dossier-btn" class="btn-chip btn-accent">OPEN TARGET DOSSIER</button>`
    );
    entityToast.querySelector('#toast-dossier-btn')?.addEventListener('click', () => {
      openTargetDossier(ev.lat, ev.lon);
    });
    return;
  }

  if (entity.pickType === 'aircraft' && entity.data) {
    const ac = entity.data;
    showEntityToast(
      `${ac.callsign} (${ac.icao24.toUpperCase()})`,
      `ADS-B ANOMALY · ${ac.originCountry}`,
      `ALT: ${ac.altFt.toLocaleString()} ft · SPD: ${ac.speedKts} kts · SQUAWK: ${ac.squawk || 'N/A'}<br/>${ac.anomalies.join(' · ')}`,
      `<button id="toast-dossier-btn" class="btn-chip btn-accent">SECTOR DOSSIER</button>`
    );
    entityToast.querySelector('#toast-dossier-btn')?.addEventListener('click', () => {
      openTargetDossier(ac.lat, ac.lon);
    });
  }
}

function selectSatellite(satId, flyToSat = false) {
  state.selectedSatId = satId || null;
  if (satSelectorEl.value !== satId) {
    satSelectorEl.value = satId || '';
  }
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

// Load SGP4 Satellite Catalog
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

  // Auto-lock ISS by default
  const iss = satellites.find((s) => s.name.toUpperCase().includes('ISS')) || satellites[0];
  if (iss) {
    selectSatellite(iss.id, false);
  }
}

// Load All Zero-Key Public Feeds
async function syncPublicFeeds() {
  const refreshBtn = document.getElementById('btn-refresh-feeds');
  refreshBtn.textContent = '...';

  const [quakesRes, eonetRes, swpcRes, adsbRes] = await Promise.allSettled([
    fetchUsgsEarthquakes(),
    fetchNasaEonetEvents(65),
    fetchNoaaSpaceWeather(),
    fetchOpenSkyAircraft({ maxAircraft: 420 })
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
    document.getElementById('stat-swpc-hf').textContent = sw.hfImpact.slice(0, 18);
  }

  if (adsbRes.status === 'fulfilled') {
    state.aircraft = adsbRes.value.aircraft;
    globe.setAircraft(state.aircraft);
    document.getElementById('count-aircraft').textContent = String(state.aircraft.length);
    document.getElementById('stat-adsb-anom').textContent = `${adsbRes.value.anomalyCount} FLAG`;
  } else {
    document.getElementById('count-aircraft').textContent = 'LIMIT';
    document.getElementById('stat-adsb-anom').textContent = 'RATE-LIM';
  }

  refreshBtn.textContent = 'SYNC';
}

// Orbital & Solar Time-Warp Simulation Loop
function updateWarpLabel() {
  const mins = Math.round(state.offsetMinutes);
  const sign = mins >= 0 ? '+' : '-';
  const abs = Math.abs(mins);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  const tag = Math.abs(mins) < 1 && state.warpFactor === 1 ? 'LIVE' : `${state.warpFactor}× WARP`;
  warpOffsetLabelEl.textContent = `OFFSET: ${sign}${hh}:${mm} (${tag})`;
}

function simulationTick() {
  const nowPerf = performance.now();
  const dtSec = (nowPerf - state.lastTickMs) / 1000;
  state.lastTickMs = nowPerf;

  if (state.playing && state.warpFactor > 1) {
    state.offsetMinutes += (dtSec * (state.warpFactor - 1)) / 60;
    if (state.offsetMinutes > 1440) state.offsetMinutes = -720;
    scrubberEl.value = String(Math.round(state.offsetMinutes));
  }

  state.simDate = new Date(Date.now() + state.offsetMinutes * 60000);
  simClockEl.textContent = state.simDate.toISOString().replace('T', ' ').slice(0, 19) + 'Z';
  updateWarpLabel();

  // Update GLSL solar terminator
  globe.setSimDate(state.simDate);

  // Propagate SGP4 satellites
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

    // Refresh ground track & sensor footprint ring smoothly
    if (selectedProp && nowPerf - state.lastTrackUpdateMs > 1200) {
      state.lastTrackUpdateMs = nowPerf;
      const track = computeGroundTrack(selectedProp.sat, state.simDate, 45, 75, 2);
      globe.setSelectedSatelliteOverlay(selectedProp, track);
      updateSatTelemetryBox(selectedProp);
    }
  }
}

setInterval(simulationTick, 450);

// Bind UI Controls

// 1. Optical HUD Modes (STD, NVG, FLIR, AMB)
document.querySelectorAll('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.mode;
    document.body.dataset.mode = mode;
    globe.setOpticalMode(mode);
    document.querySelectorAll('.mode-btn').forEach((b) => b.classList.toggle('active', b === btn));
  });
});

// 2. Layer Visibility Toggles
document.querySelectorAll('input[data-layer]').forEach((checkbox) => {
  checkbox.addEventListener('change', () => {
    globe.setLayerVisibility(checkbox.dataset.layer, checkbox.checked);
  });
});

// 3. Satellite Dropdown Lock
satSelectorEl.addEventListener('change', (e) => {
  selectSatellite(e.target.value, true);
});

// 4. Strategic Chokepoint Quick-Jumps
document.querySelectorAll('.btn-jump').forEach((btn) => {
  btn.addEventListener('click', () => {
    const lat = parseFloat(btn.dataset.lat);
    const lon = parseFloat(btn.dataset.lon);
    globe.flyTo(lat, lon, 1.95);
    openTargetDossier(lat, lon);
  });
});

// 5. Orbital Time-Warp Controls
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

// 6. Refresh Feeds Button
document.getElementById('btn-refresh-feeds').addEventListener('click', () => {
  syncPublicFeeds();
  initOrbitalCatalog(true);
});

// 7. Nominatim Geocoding Search + Coordinate Direct Jump
let searchTimer = null;
searchInputEl.addEventListener('input', () => {
  clearTimeout(searchTimer);
  const q = searchInputEl.value.trim();
  if (!q) {
    searchResultsEl.classList.remove('visible');
    searchResultsEl.innerHTML = '';
    return;
  }

  // Direct lat, lon entry support (e.g. "35.68, 139.69")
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
      if (results.length === 0) {
        searchResultsEl.innerHTML = '<div class="search-item"><span class="muted-note">No matches found</span></div>';
      } else {
        searchResultsEl.innerHTML = results
          .map(
            (r) => `
            <div class="search-item" data-lat="${r.lat}" data-lon="${r.lon}">
              <span>${r.shortName}</span>
              <span class="mono muted-note">${formatCoord(r.lat, r.lon, 2)}</span>
            </div>`
          )
          .join('');
      }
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
      globe.flyTo(lat, lon, 1.9);
      openTargetDossier(lat, lon);
    });
  });
}

document.addEventListener('click', (e) => {
  if (!e.target.closest('.search-wrap')) {
    searchResultsEl.classList.remove('visible');
  }
});

// Boot Sequence
initOrbitalCatalog();
syncPublicFeeds();
simulationTick();

// Periodic background feed sync (every 5 minutes)
setInterval(syncPublicFeeds, 5 * 60 * 1000);
