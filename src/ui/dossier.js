/**
 * RONIN-ISR — Target Dossier UI Controller
 * Renders click-anywhere multi-domain intelligence:
 *   - Multi-Signal Convergence Score (0–100)
 *   - Sun-Shadow Chronolocation (elevation, azimuth, 1m shadow ratio)
 *   - Sentinel-2 L2A 10m STAC captures & preview thumbnails
 *   - 18h Next Overpass Solver (AOS / TCA / LOS + Max El)
 *   - Open-Meteo weather / cloud EO suitability + live Downwind Plume Cone
 *   - OSM Overpass 25 km Critical Infrastructure scan
 *   - Geodesic A->B Distance/Bearing + Optical/RF Radio Horizon tool
 *   - One-click Markdown SITREP export
 */

import {
  computeSolarPosition,
  computeDownwindPlumeCone,
  computeOpticalAndRadioHorizon,
  haversineDistanceKm,
  initialBearingDeg,
  finalBearingDeg,
  formatCoord,
  compassCardinal
} from '../engines/geodesic.js';
import { solveNextOverpasses } from '../engines/orbital.js';
import {
  fetchSentinel2Captures,
  fetchOpenMeteoWeather,
  fetchOsmCriticalInfra,
  reverseGeocodeNominatim
} from '../engines/feeds.js';
import { KIWISDR_NODES } from '../data/kiwisdr.js';
import { SUBMARINE_CABLES } from '../data/cables.js';
import { fetchSpectralPairs, renderSpectralDiffCanvas } from '../engines/spectral.js';
import { computeDemViewshed } from '../engines/viewshed.js';
import { buildCrossDomainGraph } from '../engines/graph.js';

function fmtUtcTime(date) {
  if (!date) return '--:--:--Z';
  return date.toISOString().slice(11, 19) + 'Z';
}

function fmtUtcDateTime(date) {
  if (!date) return 'N/A';
  return date.toISOString().replace('T', ' ').slice(0, 16) + 'Z';
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class TargetDossier {
  constructor(panelEl, callbacks = {}) {
    this.panelEl = panelEl;
    this.callbacks = callbacks;
    this.requestSeq = 0;
    this.lastContext = {};
    this.state = {
      target: null, // { lat, lon, placeName }
      simDate: new Date(),
      solar: null,
      weather: null,
      stac: null,
      infra: null,
      overpasses: [],
      convergence: null,
      nearestKiwi: null,
      plumeEnabled: false,
      plumeHours: 3,
      pointA: null,
      pointB: null,
      heightAM: 30,
      heightBM: 10,
      spectralPairs: null,
      spectralMode: 'NDVI',
      spectralStats: null,
      viewshed: null,
      viewshedLoading: false,
      loading: { weather: false, stac: false, infra: false }
    };
  }

  open(lat, lon, context = {}) {
    const seq = ++this.requestSeq;
    const simDate = context.simDate || new Date();
    this.lastContext = context;

    this.state.target = { lat, lon, placeName: 'Resolving sector...' };
    this.state.simDate = simDate;
    this.state.solar = computeSolarPosition(simDate, lat, lon);
    this.state.weather = null;
    this.state.stac = null;
    this.state.infra = null;
    this.state.plumeEnabled = false;
    this.state.spectralPairs = null;
    this.state.spectralStats = null;
    this.state.viewshed = null;
    this.state.viewshedLoading = false;
    this.state.loading = { weather: true, stac: true, infra: true };

    // Instant local calculations (Overpasses, Nearest KiwiSDR, Convergence baseline)
    this.state.overpasses = solveNextOverpasses(context.satellites || [], lat, lon, simDate, 18, 10, 10);
    this.state.nearestKiwi = this._findNearestKiwi(lat, lon);
    this.state.convergence = this._computeConvergence(lat, lon, context, null);

    // Clear previous plume & viewshed on globe
    this.callbacks.onUpdatePlume?.(null);
    this.callbacks.onUpdateViewshed?.(null);

    this.panelEl.classList.add('open');
    this.render();

    // Parallel zero-key live enrichment
    reverseGeocodeNominatim(lat, lon).then((name) => {
      if (seq !== this.requestSeq) return;
      this.state.target.placeName = name;
      this.render();
    });

    fetchOpenMeteoWeather(lat, lon)
      .then((weather) => {
        if (seq !== this.requestSeq) return;
        this.state.weather = weather;
        this.state.loading.weather = false;
        this.state.convergence = this._computeConvergence(lat, lon, context, this.state.infra, weather);
        this.render();
      })
      .catch(() => {
        if (seq !== this.requestSeq) return;
        this.state.loading.weather = false;
        this.render();
      });

    fetchSentinel2Captures(lat, lon, 4)
      .then((captures) => {
        if (seq !== this.requestSeq) return;
        this.state.stac = captures;
        this.state.loading.stac = false;
        this.render();
      })
      .catch(() => {
        if (seq !== this.requestSeq) return;
        this.state.stac = [];
        this.state.loading.stac = false;
        this.render();
      });

    fetchOsmCriticalInfra(lat, lon, 25000)
      .then((infra) => {
        if (seq !== this.requestSeq) return;
        this.state.infra = infra;
        this.state.loading.infra = false;
        this.state.convergence = this._computeConvergence(lat, lon, context, infra, this.state.weather);
        this.render();
      })
      .catch(() => {
        if (seq !== this.requestSeq) return;
        this.state.infra = { error: true, totalCount: 0, counts: {}, highlights: [] };
        this.state.loading.infra = false;
        this.render();
      });
  }

  close() {
    this.panelEl.classList.remove('open');
  }

  updateSimDate(simDate) {
    if (!this.state.target) return;
    this.state.simDate = simDate;
    this.state.solar = computeSolarPosition(simDate, this.state.target.lat, this.state.target.lon);
    if (this.panelEl.classList.contains('open')) {
      this.render();
    }
  }

  _findNearestKiwi(lat, lon) {
    let best = null;
    for (const node of KIWISDR_NODES) {
      const distKm = haversineDistanceKm(lat, lon, node.lat, node.lon);
      if (!best || distKm < best.distKm) {
        best = { ...node, distKm };
      }
    }
    return best;
  }

  _computeConvergence(lat, lon, context, infra, weather = null) {
    const factors = [];
    let score = 12; // Baseline geolocation lock

    // Nearby Earthquakes (within 300 km)
    const quakes = (context.earthquakes || []).filter(
      (q) => haversineDistanceKm(lat, lon, q.lat, q.lon) <= 300
    );
    if (quakes.length > 0) {
      const maxMag = Math.max(...quakes.map((q) => q.mag));
      const pts = Math.min(28, Math.round(maxMag * 4.5));
      score += pts;
      factors.push({ label: `Seismic (${quakes.length} ≤300km, M${maxMag.toFixed(1)})`, pts });
    }

    // Nearby NASA EONET Natural Hazards (within 350 km)
    const eonets = (context.eonet || []).filter(
      (e) => haversineDistanceKm(lat, lon, e.lat, e.lon) <= 350
    );
    if (eonets.length > 0) {
      const pts = Math.min(24, eonets.length * 14);
      score += pts;
      factors.push({ label: `NASA EONET (${eonets[0].category})`, pts });
    }

    // Nearby ADS-B Anomalies (within 300 km)
    const anomAc = (context.aircraft || []).filter(
      (a) => a.isAnomaly && haversineDistanceKm(lat, lon, a.lat, a.lon) <= 300
    );
    if (anomAc.length > 0) {
      const pts = anomAc.some((a) => a.isEmergency) ? 28 : 16;
      score += pts;
      factors.push({ label: `ADS-B Anomaly (${anomAc.length} nearby)`, pts });
    }

    // Critical Infrastructure Density (25 km OSM)
    if (infra && !infra.error && infra.totalCount > 0) {
      const milBonus = (infra.counts.military || 0) > 0 ? 12 : 0;
      const pts = Math.min(22, Math.round(Math.log2(infra.totalCount + 1) * 3.5) + milBonus);
      score += pts;
      factors.push({ label: `Critical Infra (${infra.totalCount} nodes / 25km)`, pts });
    }

    // Space Weather Elevated Kp
    const kp = context.spaceWeather?.kp;
    if (Number.isFinite(kp) && kp >= 4) {
      const pts = Math.min(14, Math.round((kp - 3) * 3));
      score += pts;
      factors.push({ label: `Geomagnetic Kp ${kp.toFixed(1)}`, pts });
    }

    // Wave 2: Nearby AIS Dark Vessels (within 350 km)
    const darkVessels = (context.vessels || []).filter(
      (v) => v.isDarkVessel && haversineDistanceKm(lat, lon, v.lat, v.lon) <= 350
    );
    if (darkVessels.length > 0) {
      const pts = Math.min(26, darkVessels.length * 16);
      score += pts;
      factors.push({ label: `AIS Dark Vessel (${darkVessels.length})`, pts });
    }

    // Wave 2: Nearby NASA FIRMS Thermal Hotspots (within 200 km)
    const firmsNear = (context.firms || []).filter(
      (f) => haversineDistanceKm(lat, lon, f.lat, f.lon) <= 200
    );
    if (firmsNear.length > 0) {
      const pts = Math.min(22, 10 + firmsNear.length * 3);
      score += pts;
      factors.push({ label: `FIRMS Thermal (${firmsNear.length} ≤200km)`, pts });
    }

    // Wave 2: Nearby IODA Internet Outages (within 800 km)
    const iodaNear = (context.ioda || []).filter(
      (o) => Number.isFinite(o.lat) && haversineDistanceKm(lat, lon, o.lat, o.lon) <= 800
    );
    if (iodaNear.length > 0) {
      score += 14;
      factors.push({ label: `IODA Outage (${iodaNear[0].entityCode})`, pts: 14 });
    }

    // Clear Optical EO Window bonus
    if (weather && weather.cloudCoverPct !== null && weather.cloudCoverPct <= 20) {
      score += 6;
      factors.push({ label: `Clear EO Window (${weather.cloudCoverPct}% cloud)`, pts: 6 });
    }

    score = Math.min(100, score);
    const level = score >= 70 ? 'HIGH' : score >= 40 ? 'ELEVATED' : 'ROUTINE';
    return { score, level, factors };
  }

  async _runSpectralDiff(mode = null) {
    if (!this.state.target) return;
    if (mode) this.state.spectralMode = mode;
    const seq = this.requestSeq;
    if (!this.state.spectralPairs) {
      this.state.spectralStats = { loading: true };
      this.render();
      try {
        this.state.spectralPairs = await fetchSpectralPairs(this.state.target.lat, this.state.target.lon);
      } catch {
        this.state.spectralPairs = {};
      }
      if (seq !== this.requestSeq) return;
    }
    this.state.spectralStats = { loading: false };
    this.render();
    const canvas = this.panelEl.querySelector('#spectral-canvas');
    if (canvas) {
      const stats = await renderSpectralDiffCanvas(canvas, this.state.spectralPairs, this.state.spectralMode);
      if (seq !== this.requestSeq) return;
      this.state.spectralStats = stats;
      const metaEl = this.panelEl.querySelector('#spectral-stats-line');
      if (metaEl && stats.ok) {
        metaEl.textContent = `${stats.mode} MEAN: ${stats.meanIndex.toFixed(2)}${stats.changePct !== null ? ` · ΔCHANGE: ${stats.changePct.toFixed(1)}%` : ' · SINGLE EPOCH'}`;
      }
    }
  }

  async _toggleViewshed() {
    if (!this.state.target) return;
    if (this.state.viewshed) {
      this.state.viewshed = null;
      this.callbacks.onUpdateViewshed?.(null);
      this.render();
      return;
    }
    const seq = this.requestSeq;
    this.state.viewshedLoading = true;
    this.render();
    try {
      const vs = await computeDemViewshed(this.state.target.lat, this.state.target.lon, this.state.heightAM, 25);
      if (seq !== this.requestSeq) return;
      this.state.viewshed = vs;
      this.callbacks.onUpdateViewshed?.(vs);
    } catch {
      this.state.viewshed = { error: true };
    } finally {
      if (seq === this.requestSeq) {
        this.state.viewshedLoading = false;
        this.render();
      }
    }
  }

  _openEntityGraph() {
    if (!this.state.target) return;
    const graph = buildCrossDomainGraph(this.state.target, {
      ...this.lastContext,
      overpasses: this.state.overpasses,
      infra: this.state.infra,
      nearestKiwi: this.state.nearestKiwi,
      cables: SUBMARINE_CABLES
    });
    this.callbacks.onOpenEntityGraph?.(graph);
  }

  _togglePlume() {
    if (!this.state.target) return;
    this.state.plumeEnabled = !this.state.plumeEnabled;
    if (this.state.plumeEnabled) {
      const windFrom = this.state.weather?.windDirectionDeg ?? 270;
      const windSpeed = this.state.weather?.windSpeedKmh ?? 18;
      const plume = computeDownwindPlumeCone(
        this.state.target.lat,
        this.state.target.lon,
        windFrom,
        windSpeed,
        this.state.plumeHours
      );
      this.callbacks.onUpdatePlume?.(plume);
    } else {
      this.callbacks.onUpdatePlume?.(null);
    }
    this.render();
  }

  _setPlumeHours(hours) {
    this.state.plumeHours = hours;
    if (this.state.plumeEnabled && this.state.target) {
      const windFrom = this.state.weather?.windDirectionDeg ?? 270;
      const windSpeed = this.state.weather?.windSpeedKmh ?? 18;
      const plume = computeDownwindPlumeCone(
        this.state.target.lat,
        this.state.target.lon,
        windFrom,
        windSpeed,
        hours
      );
      this.callbacks.onUpdatePlume?.(plume);
    }
    this.render();
  }

  _setGeodesicPoint(which) {
    if (!this.state.target) return;
    const pt = {
      lat: this.state.target.lat,
      lon: this.state.target.lon,
      name: this.state.target.placeName
    };
    if (which === 'A') this.state.pointA = pt;
    else this.state.pointB = pt;

    if (this.state.pointA && this.state.pointB) {
      this.callbacks.onUpdateGeodesicArc?.(this.state.pointA, this.state.pointB);
    }
    this.render();
  }

  _clearGeodesic() {
    this.state.pointA = null;
    this.state.pointB = null;
    this.callbacks.onUpdateGeodesicArc?.(null, null);
    this.render();
  }

  _buildSitrepMarkdown() {
    const { target, simDate, solar, weather, stac, infra, overpasses, convergence, pointA, pointB } = this.state;
    if (!target) return '';

    const lines = [
      `# RONIN-ISR SITREP — ${target.placeName}`,
      '',
      `- **Generated (UTC):** ${fmtUtcDateTime(new Date())}`,
      `- **Simulation Epoch (UTC):** ${fmtUtcDateTime(simDate)}`,
      `- **Target Coordinates:** \`${formatCoord(target.lat, target.lon)}\` (\`${target.lat.toFixed(5)}, ${target.lon.toFixed(5)}\`)`,
      `- **Multi-Signal Convergence Score:** **${convergence?.score ?? 0}/100 (${convergence?.level ?? 'ROUTINE'})**`,
      ''
    ];

    if (convergence?.factors?.length) {
      lines.push('## Convergence Factors');
      convergence.factors.forEach((f) => lines.push(`- ${f.label} (+${f.pts})`));
      lines.push('');
    }

    if (solar) {
      lines.push('## Sun-Shadow Chronolocation');
      lines.push(`- **Lighting Phase:** ${solar.lightingPhase}`);
      lines.push(`- **Solar Elevation / Azimuth:** ${solar.elevationDeg.toFixed(2)}° / ${solar.azimuthDeg.toFixed(1)}° (${compassCardinal(solar.azimuthDeg)})`);
      lines.push(
        solar.shadowRatio !== null
          ? `- **1m Vertical Shadow:** ${solar.shadowRatio.toFixed(2)} m cast toward ${solar.shadowBearingDeg.toFixed(1)}° (${compassCardinal(solar.shadowBearingDeg)})`
          : '- **1m Vertical Shadow:** N/A (Sun below horizon)'
      );
      lines.push('');
    }

    if (weather) {
      lines.push('## Surface Weather & EO Optical Suitability');
      lines.push(`- **EO Suitability:** ${weather.eoSuitability} (Cloud cover: ${weather.cloudCoverPct ?? 'N/A'}%)`);
      lines.push(`- **Temperature / Humidity:** ${weather.temperatureC ?? 'N/A'}°C / ${weather.humidityPct ?? 'N/A'}%`);
      lines.push(`- **Wind:** ${weather.windSpeedKmh ?? 'N/A'} km/h from ${weather.windDirectionDeg ?? 'N/A'}° (${compassCardinal(weather.windDirectionDeg ?? 0)})`);
      lines.push('');
    }

    if (Array.isArray(stac) && stac.length > 0) {
      lines.push('## Latest Sentinel-2 L2A (10m) Captures');
      stac.forEach((item) => {
        lines.push(`- **${item.platform}** | ${fmtUtcDateTime(item.datetime)} | Cloud: ${item.cloudCover !== null ? item.cloudCover.toFixed(1) + '%' : 'N/A'} | Tile: ${item.mgrsTile || 'N/A'}`);
      });
      lines.push('');
    }

    if (overpasses.length > 0) {
      lines.push('## Next 18h Satellite Overpasses (≥10° El)');
      lines.push('| Asset | Category | AOS (UTC) | TCA (UTC) | LOS (UTC) | Max El |');
      lines.push('| :--- | :--- | :--- | :--- | :--- | ---: |');
      overpasses.slice(0, 8).forEach((p) => {
        lines.push(`| ${p.satName} | ${p.category} | ${fmtUtcTime(p.aos)} | ${fmtUtcTime(p.tca)} | ${fmtUtcTime(p.los)} | ${p.maxElevationDeg.toFixed(1)}° |`);
      });
      lines.push('');
    }

    if (infra && !infra.error) {
      lines.push('## OSM 25 km Critical Infrastructure');
      lines.push(`- **Total Nodes:** ${infra.totalCount} (Power: ${infra.counts.power || 0}, Aviation: ${infra.counts.aviation || 0}, Maritime: ${infra.counts.maritime || 0}, Military: ${infra.counts.military || 0}, Comms/Ind: ${infra.counts.comms || 0})`);
      infra.highlights.slice(0, 6).forEach((h) => {
        lines.push(`  - [${h.category}] ${h.name} (${h.distanceKm.toFixed(1)} km)`);
      });
      lines.push('');
    }

    if (pointA && pointB) {
      const distKm = haversineDistanceKm(pointA.lat, pointA.lon, pointB.lat, pointB.lon);
      const fwd = initialBearingDeg(pointA.lat, pointA.lon, pointB.lat, pointB.lon);
      const rev = finalBearingDeg(pointA.lat, pointA.lon, pointB.lat, pointB.lon);
      const hor = computeOpticalAndRadioHorizon(this.state.heightAM, this.state.heightBM);
      lines.push('## Geodesic A→B & Horizon Analysis');
      lines.push(`- **Point A:** ${formatCoord(pointA.lat, pointA.lon)} (${pointA.name})`);
      lines.push(`- **Point B:** ${formatCoord(pointB.lat, pointB.lon)} (${pointB.name})`);
      lines.push(`- **Great-Circle Distance:** ${distKm.toFixed(2)} km (${(distKm * 0.539957).toFixed(2)} NM)`);
      lines.push(`- **Forward / Final Bearing:** ${fwd.toFixed(1)}° / ${rev.toFixed(1)}°`);
      lines.push(`- **Optical LOS Horizon (${hor.heightAMeters}m ↔ ${hor.heightBMeters}m):** ${hor.opticalHorizonKm.toFixed(1)} km`);
      lines.push(`- **RF 4/3 Radio Horizon:** ${hor.rfHorizonKm.toFixed(1)} km`);
      lines.push('');
    }

    lines.push('---');
    lines.push('*Generated locally by RONIN-ISR (Wave 1) — Zero-API-Key Open-Source GEOINT Platform.*');
    return lines.join('\n');
  }

  _exportSitrep() {
    const md = this._buildSitrepMarkdown();
    if (!md) return;
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    a.href = url;
    a.download = `RONIN-ISR-SITREP-${stamp}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  render() {
    const {
      target,
      solar,
      weather,
      stac,
      infra,
      overpasses,
      convergence,
      nearestKiwi,
      plumeEnabled,
      plumeHours,
      pointA,
      pointB,
      heightAM,
      heightBM,
      loading
    } = this.state;

    if (!target) {
      this.panelEl.innerHTML = '';
      return;
    }

    const hor = computeOpticalAndRadioHorizon(heightAM, heightBM);
    let abBlock = '';
    if (pointA && pointB) {
      const distKm = haversineDistanceKm(pointA.lat, pointA.lon, pointB.lat, pointB.lon);
      const fwd = initialBearingDeg(pointA.lat, pointA.lon, pointB.lat, pointB.lon);
      const rev = finalBearingDeg(pointA.lat, pointA.lon, pointB.lat, pointB.lon);
      abBlock = `
        <div class="metric-grid cols-2">
          <div class="metric-cell">
            <span class="metric-label">GREAT-CIRCLE DIST</span>
            <span class="metric-val">${distKm.toFixed(1)} km <small>(${(distKm * 0.539957).toFixed(0)} NM)</small></span>
          </div>
          <div class="metric-cell">
            <span class="metric-label">FWD / ARR BEARING</span>
            <span class="metric-val">${fwd.toFixed(1)}° / ${rev.toFixed(1)}°</span>
          </div>
        </div>
      `;
    }

    const scoreClass =
      convergence?.level === 'HIGH' ? 'level-high' : convergence?.level === 'ELEVATED' ? 'level-med' : 'level-low';

    this.panelEl.innerHTML = `
      <div class="dossier-header">
        <div>
          <div class="dossier-eyebrow">TARGET DOSSIER // GEOINT LOCK</div>
          <h2 class="dossier-title">${escapeHtml(target.placeName)}</h2>
          <div class="dossier-coords mono">${formatCoord(target.lat, target.lon)}</div>
        </div>
        <div class="dossier-header-actions">
          <button id="btn-launch-uav" class="btn-chip" title="Launch Predator MQ-9 White-Hot Thermal Orbit over Target">MQ-9</button>
          <button id="btn-zoom-closeup" class="btn-chip" title="Open Close-Up Satellite/Topo Map at Target">CLOSE-UP</button>
          <button id="btn-export-sitrep" class="btn-chip btn-accent" title="Export Markdown SITREP">SITREP .MD</button>
          <button id="btn-close-dossier" class="btn-icon" aria-label="Close dossier">✕</button>
        </div>
      </div>

      <div class="dossier-body">
        <!-- 1. Multi-Signal Convergence Score -->
        <section class="dossier-section">
          <div class="section-head">
            <span>CONVERGENCE SCORE</span>
            <span class="badge ${scoreClass}">${convergence?.score ?? 0}/100 · ${convergence?.level ?? 'ROUTINE'}</span>
          </div>
          <div class="score-bar-track">
            <div class="score-bar-fill ${scoreClass}" style="width: ${convergence?.score ?? 0}%"></div>
          </div>
          <div class="factor-list">
            ${
              convergence?.factors?.length
                ? convergence.factors
                    .map((f) => `<span class="factor-tag">${escapeHtml(f.label)} <b>+${f.pts}</b></span>`)
                    .join('')
                : '<span class="muted-note">No high-severity anomalies within local sector radius.</span>'
            }
          </div>
        </section>

        <!-- 2. Sun-Shadow Chronolocation -->
        <section class="dossier-section">
          <div class="section-head">
            <span>SUN-SHADOW CHRONOLOCATION</span>
            <span class="badge">${solar?.lightingPhase || 'N/A'}</span>
          </div>
          <div class="metric-grid cols-3">
            <div class="metric-cell">
              <span class="metric-label">SOLAR EL</span>
              <span class="metric-val mono">${solar ? solar.elevationDeg.toFixed(1) + '°' : '--'}</span>
            </div>
            <div class="metric-cell">
              <span class="metric-label">SOLAR AZ</span>
              <span class="metric-val mono">${solar ? solar.azimuthDeg.toFixed(1) + '° ' + compassCardinal(solar.azimuthDeg) : '--'}</span>
            </div>
            <div class="metric-cell">
              <span class="metric-label">1M SHADOW</span>
              <span class="metric-val mono">${
                solar && solar.shadowRatio !== null
                  ? `${solar.shadowRatio.toFixed(2)}m → ${Math.round(solar.shadowBearingDeg)}°`
                  : 'NO SHADOW'
              }</span>
            </div>
          </div>
        </section>

        <!-- 3. Element 84 Sentinel-2 L2A 10m STAC Imagery -->
        <section class="dossier-section">
          <div class="section-head">
            <span>SENTINEL-2 L2A (10M STAC)</span>
            <span class="muted-note">${loading.stac ? 'Querying Earth Search...' : `${stac?.length || 0} scenes`}</span>
          </div>
          ${
            loading.stac
              ? '<div class="loading-row">Fetching Element 84 Earth Search STAC catalog...</div>'
              : stac && stac.length > 0
                ? `<div class="stac-grid">
                    ${stac
                      .map(
                        (s) => `
                        <a class="stac-card" href="${escapeHtml(s.visual || s.stacLink || '#')}" target="_blank" rel="noopener noreferrer">
                          ${
                            s.thumbnail
                              ? `<img src="${escapeHtml(s.thumbnail)}" alt="Sentinel-2 preview" loading="lazy" />`
                              : '<div class="stac-no-img">NO PREVIEW</div>'
                          }
                          <div class="stac-meta">
                            <div class="mono">${fmtUtcDateTime(s.datetime).slice(0, 10)}</div>
                            <div>${escapeHtml(s.platform)} · <b>${s.cloudCover !== null ? s.cloudCover.toFixed(0) + '% CLD' : '--'}</b></div>
                          </div>
                        </a>`
                      )
                      .join('')}
                  </div>`
                : '<div class="muted-note">No Sentinel-2 L2A scenes returned for this ocean/polar coordinate.</div>'
          }
        </section>

        <!-- 4. Weather, EO Suitability & Downwind Plume Cone -->
        <section class="dossier-section">
          <div class="section-head">
            <span>METEO &amp; DOWNWIND PLUME</span>
            <span class="badge">${weather?.eoSuitability || (loading.weather ? 'LOADING' : 'N/A')}</span>
          </div>
          ${
            weather
              ? `<div class="metric-grid cols-3">
                  <div class="metric-cell">
                    <span class="metric-label">CLOUD COVER</span>
                    <span class="metric-val mono">${weather.cloudCoverPct ?? '--'}%</span>
                  </div>
                  <div class="metric-cell">
                    <span class="metric-label">WIND VECTOR</span>
                    <span class="metric-val mono">${Math.round(weather.windSpeedKmh)} km/h @ ${Math.round(weather.windDirectionDeg)}°</span>
                  </div>
                  <div class="metric-cell">
                    <span class="metric-label">TEMP / PRESS</span>
                    <span class="metric-val mono">${weather.temperatureC ?? '--'}°C · ${weather.pressureHpa ? Math.round(weather.pressureHpa) : '--'}hPa</span>
                  </div>
                </div>`
              : `<div class="muted-note">${loading.weather ? 'Fetching Open-Meteo surface telemetry...' : 'Weather telemetry unavailable.'}</div>`
          }
          <div class="control-row">
            <button id="btn-toggle-plume" class="btn-chip ${plumeEnabled ? 'active' : ''}">
              ${plumeEnabled ? 'HIDE PLUME CONE' : 'PROJECT PLUME CONE'}
            </button>
            <div class="btn-group">
              ${[1, 3, 6]
                .map(
                  (h) =>
                    `<button class="btn-mini btn-plume-hrs ${plumeHours === h ? 'active' : ''}" data-hrs="${h}">${h}h</button>`
                )
                .join('')}
            </div>
          </div>
        </section>

        <!-- 5. 18h Next Overpass Solver -->
        <section class="dossier-section">
          <div class="section-head">
            <span>18H OVERPASS SOLVER (≥10° EL)</span>
            <span class="muted-note">${overpasses.length} passes</span>
          </div>
          ${
            overpasses.length > 0
              ? `<table class="tactical-table mono">
                  <thead>
                    <tr>
                      <th>ASSET</th>
                      <th>AOS</th>
                      <th>TCA</th>
                      <th>MAX EL</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${overpasses
                      .slice(0, 7)
                      .map(
                        (p) => `
                        <tr class="clickable-row" data-sat-id="${escapeHtml(p.satId)}">
                          <td><span class="dot" style="background:${p.color}"></span>${escapeHtml(p.satName.slice(0, 15))}</td>
                          <td>${fmtUtcTime(p.aos).slice(0, 5)}Z</td>
                          <td>${fmtUtcTime(p.tca).slice(0, 5)}Z</td>
                          <td><b>${p.maxElevationDeg.toFixed(0)}°</b></td>
                        </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>`
              : '<div class="muted-note">No LEO overpasses above 10° elevation in the next 18 hours.</div>'
          }
        </section>

        <!-- 6. OSM 25 km Critical Infrastructure -->
        <section class="dossier-section">
          <div class="section-head">
            <span>OSM CRITICAL INFRA (25 KM)</span>
            <span class="muted-note">${loading.infra ? 'Scanning Overpass...' : `${infra?.totalCount || 0} nodes`}</span>
          </div>
          ${
            loading.infra
              ? '<div class="loading-row">Querying OSM Overpass 25 km radius...</div>'
              : infra && !infra.error
                ? `
                  <div class="infra-counts mono">
                    <span>PWR <b>${infra.counts.power || 0}</b></span>
                    <span>AIR <b>${infra.counts.aviation || 0}</b></span>
                    <span>SEA <b>${infra.counts.maritime || 0}</b></span>
                    <span>MIL <b>${infra.counts.military || 0}</b></span>
                    <span>COM <b>${infra.counts.comms || 0}</b></span>
                  </div>
                  <div class="infra-list">
                    ${
                      infra.highlights.length > 0
                        ? infra.highlights
                            .slice(0, 6)
                            .map(
                              (h) => `
                              <div class="infra-item">
                                <span class="infra-cat">${escapeHtml(h.category)}</span>
                                <span class="infra-name">${escapeHtml(h.name)}</span>
                                <span class="mono muted-note">${h.distanceKm.toFixed(1)}km</span>
                              </div>`
                            )
                            .join('')
                        : '<div class="muted-note">No named critical facilities in 25 km radius.</div>'
                    }
                  </div>`
                : '<div class="muted-note">Overpass API busy or ocean sector (0 nodes).</div>'
          }
        </section>

        <!-- 7. Geodesic A->B & Optical/RF Radio Horizon -->
        <section class="dossier-section">
          <div class="section-head">
            <span>GEODESIC A→B &amp; RF HORIZON</span>
            ${pointA || pointB ? '<button id="btn-clear-ab" class="btn-mini">CLEAR</button>' : ''}
          </div>
          <div class="control-row">
            <button id="btn-set-a" class="btn-chip ${pointA ? 'active' : ''}">SET POINT A</button>
            <button id="btn-set-b" class="btn-chip ${pointB ? 'active' : ''}">SET POINT B</button>
          </div>
          ${abBlock}
          <div class="horizon-inputs">
            <label>
              <span>OBS A (m)</span>
              <input id="input-ha" type="number" min="0" max="50000" value="${heightAM}" />
            </label>
            <label>
              <span>TGT B (m)</span>
              <input id="input-hb" type="number" min="0" max="50000" value="${heightBM}" />
            </label>
          </div>
          <div class="metric-grid cols-2">
            <div class="metric-cell">
              <span class="metric-label">OPTICAL LOS</span>
              <span class="metric-val mono">${hor.opticalHorizonKm.toFixed(1)} km</span>
            </div>
            <div class="metric-cell">
              <span class="metric-label">RF RADIO (4/3 Rₑ)</span>
              <span class="metric-val mono">${hor.rfHorizonKm.toFixed(1)} km</span>
            </div>
          </div>
        </section>

        <!-- 8. Wave 3: Spectral/SAR Diff, 3D DEM Viewshed & Cross-Domain Graph -->
        <section class="dossier-section">
          <div class="section-head">
            <span>WAVE 3 // SPECTRAL · DEM · GRAPH</span>
            <button id="btn-open-graph" class="btn-mini active">ENTITY GRAPH</button>
          </div>
          <div class="control-row" style="margin-top:0; margin-bottom:8px;">
            <div class="btn-group">
              ${['NDVI', 'NDWI', 'NBR', 'SAR']
                .map(
                  (m) =>
                    `<button class="btn-mini btn-spectral-mode ${this.state.spectralMode === m && this.state.spectralPairs ? 'active' : ''}" data-spec="${m}">${m}</button>`
                )
                .join('')}
            </div>
            <button id="btn-toggle-viewshed" class="btn-mini ${this.state.viewshed && !this.state.viewshed.error ? 'active' : ''}">
              ${this.state.viewshedLoading ? 'DEM...' : this.state.viewshed && !this.state.viewshed.error ? 'HIDE 3D DEM' : '3D VIEWSHED'}
            </button>
          </div>
          ${
            this.state.viewshed && !this.state.viewshed.error
              ? `<div class="metric-grid cols-3" style="margin-bottom:8px;">
                  <div class="metric-cell">
                    <span class="metric-label">TERRAIN ELEV</span>
                    <span class="metric-val mono">${Math.round(this.state.viewshed.centerElevationM)} m</span>
                  </div>
                  <div class="metric-cell">
                    <span class="metric-label">PEAK (25KM)</span>
                    <span class="metric-val mono">${Math.round(this.state.viewshed.maxElevationM)} m</span>
                  </div>
                  <div class="metric-cell">
                    <span class="metric-label">LOS COVERAGE</span>
                    <span class="metric-val mono">${this.state.viewshed.visiblePct}%</span>
                  </div>
                </div>`
              : this.state.viewshed?.error
                ? '<div class="muted-note" style="margin-bottom:6px;">DEM elevation fetch unavailable for this sector.</div>'
                : ''
          }
          ${
            this.state.spectralStats?.loading
              ? '<div class="loading-row">Fetching Sentinel-2/1 two-epoch STAC pair...</div>'
              : this.state.spectralPairs
                ? `<div class="spectral-wrap">
                    <canvas id="spectral-canvas" width="320" height="120"></canvas>
                    <div id="spectral-stats-line" class="mono muted-note" style="margin-top:4px;">
                      ${
                        this.state.spectralStats?.ok
                          ? `${this.state.spectralStats.mode} MEAN: ${this.state.spectralStats.meanIndex.toFixed(2)}${this.state.spectralStats.changePct !== null ? ` · ΔCHANGE: ${this.state.spectralStats.changePct.toFixed(1)}%` : ' · SINGLE EPOCH'}`
                          : 'Rendering false-color spectral index...'
                      }
                    </div>
                  </div>`
                : '<div class="muted-note">Select NDVI, NDWI, NBR, or SAR to compute Sentinel-2/1 temporal diff.</div>'
          }
        </section>

        <!-- 9. Nearest Public HF Radio Receiver (KiwiSDR/WebSDR) -->
        ${
          nearestKiwi
            ? `<section class="dossier-section">
                <div class="section-head">
                  <span>NEAREST HF SDR NODE</span>
                  <span class="mono muted-note">${Math.round(nearestKiwi.distKm)} km</span>
                </div>
                <div class="kiwi-row">
                  <div>
                    <div class="kiwi-name">${escapeHtml(nearestKiwi.name)}</div>
                    <div class="muted-note">${escapeHtml(nearestKiwi.location)} · ${escapeHtml(nearestKiwi.band)}</div>
                  </div>
                  <a class="btn-chip" href="${escapeHtml(nearestKiwi.url)}" target="_blank" rel="noopener noreferrer">TUNE HF ↗</a>
                </div>
              </section>`
            : ''
        }
      </div>
    `;

    // Bind events
    this.panelEl.querySelector('#btn-close-dossier')?.addEventListener('click', () => this.close());
    this.panelEl.querySelector('#btn-launch-uav')?.addEventListener('click', () => {
      if (this.state.target) this.callbacks.onLaunchUav?.(this.state.target.lat, this.state.target.lon);
    });
    this.panelEl.querySelector('#btn-zoom-closeup')?.addEventListener('click', () => {
      if (this.state.target) this.callbacks.onOpenCloseUp?.(this.state.target.lat, this.state.target.lon);
    });
    this.panelEl.querySelector('#btn-export-sitrep')?.addEventListener('click', () => this._exportSitrep());
    this.panelEl.querySelector('#btn-toggle-plume')?.addEventListener('click', () => this._togglePlume());
    this.panelEl.querySelectorAll('.btn-plume-hrs').forEach((btn) => {
      btn.addEventListener('click', () => this._setPlumeHours(Number(btn.dataset.hrs)));
    });
    this.panelEl.querySelector('#btn-set-a')?.addEventListener('click', () => this._setGeodesicPoint('A'));
    this.panelEl.querySelector('#btn-set-b')?.addEventListener('click', () => this._setGeodesicPoint('B'));
    this.panelEl.querySelector('#btn-clear-ab')?.addEventListener('click', () => this._clearGeodesic());

    this.panelEl.querySelector('#btn-open-graph')?.addEventListener('click', () => this._openEntityGraph());
    this.panelEl.querySelector('#btn-toggle-viewshed')?.addEventListener('click', () => this._toggleViewshed());
    this.panelEl.querySelectorAll('.btn-spectral-mode').forEach((btn) => {
      btn.addEventListener('click', () => this._runSpectralDiff(btn.dataset.spec));
    });

    this.panelEl.querySelector('#input-ha')?.addEventListener('change', (e) => {
      this.state.heightAM = Math.max(0, Number(e.target.value) || 0);
      this.render();
    });
    this.panelEl.querySelector('#input-hb')?.addEventListener('change', (e) => {
      this.state.heightBM = Math.max(0, Number(e.target.value) || 0);
      this.render();
    });

    this.panelEl.querySelectorAll('.clickable-row[data-sat-id]').forEach((row) => {
      row.addEventListener('click', () => {
        this.callbacks.onSelectSatelliteId?.(row.dataset.satId);
      });
    });
  }
}
