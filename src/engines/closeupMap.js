/**
 * RONIN-ISR — High-Resolution Close-Up Satellite & Topographic Tactical Map
 * 100% free, zero-API-key close-up imagery (Esri World Imagery, OpenTopoMap,
 * CARTO Dark Matter) synchronized with live multi-domain intelligence overlays.
 */

import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

const TILE_LAYERS = {
  SAT: {
    name: 'HI-RES SATELLITE',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri World Imagery',
    maxZoom: 18,
    labelsUrl: 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'
  },
  TOPO: {
    name: 'TOPOGRAPHIC CONTOUR',
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenTopoMap (CC-BY-SA)',
    maxZoom: 17
  },
  DARK: {
    name: 'DARK TACTICAL',
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    attribution: '&copy; CARTO / OSM',
    maxZoom: 19
  }
};

export class CloseUpMap {
  constructor(containerEl, callbacks = {}) {
    this.containerEl = containerEl;
    this.callbacks = callbacks;
    this.baseStyle = 'SAT';
    this.map = null;
    this.tileLayer = null;
    this.labelLayer = null;
    this.layers = {};
    this.visible = false;
  }

  _ensureInit(lat = 35.6762, lon = 139.6503, zoom = 11) {
    if (this.map) return;

    this.map = L.map(this.containerEl, {
      center: [lat, lon],
      zoom,
      zoomControl: false,
      preferCanvas: true,
      worldCopyJump: true
    });

    L.control.zoom({ position: 'bottomright' }).addTo(this.map);

    this.layers = {
      earthquakes: L.layerGroup().addTo(this.map),
      eonet: L.layerGroup().addTo(this.map),
      aircraft: L.layerGroup().addTo(this.map),
      vessels: L.layerGroup().addTo(this.map),
      firms: L.layerGroup().addTo(this.map),
      kiwisdr: L.layerGroup().addTo(this.map),
      target: L.layerGroup().addTo(this.map),
      plume: L.layerGroup().addTo(this.map),
      viewshed: L.layerGroup().addTo(this.map),
      geodesic: L.layerGroup().addTo(this.map)
    };

    this.setBaseStyle(this.baseStyle);

    this.map.on('mousemove', (e) => {
      this.callbacks.onHoverCoord?.({ lat: e.latlng.lat, lon: e.latlng.lng });
    });

    this.map.on('click', (e) => {
      this.callbacks.onClickMap?.({ lat: e.latlng.lat, lon: e.latlng.lng });
    });
  }

  show(lat = 35.6762, lon = 139.6503, zoom = 11) {
    this.visible = true;
    this.containerEl.classList.add('active');
    this._ensureInit(lat, lon, zoom);
    setTimeout(() => {
      this.map.invalidateSize();
      this.map.setView([lat, lon], zoom, { animate: true });
    }, 40);
  }

  hide() {
    this.visible = false;
    this.containerEl.classList.remove('active');
  }

  flyTo(lat, lon, zoom = 13) {
    if (!this.map) return;
    this.map.flyTo([lat, lon], zoom, { duration: 0.9 });
  }

  getCenter() {
    if (!this.map) return { lat: 20, lon: 0 };
    const c = this.map.getCenter();
    return { lat: c.lat, lon: c.lng };
  }

  setBaseStyle(styleKey) {
    if (!TILE_LAYERS[styleKey]) return;
    this.baseStyle = styleKey;
    if (!this.map) return;

    if (this.tileLayer) this.map.removeLayer(this.tileLayer);
    if (this.labelLayer) {
      this.map.removeLayer(this.labelLayer);
      this.labelLayer = null;
    }

    const cfg = TILE_LAYERS[styleKey];
    this.tileLayer = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom
    }).addTo(this.map);

    if (cfg.labelsUrl) {
      this.labelLayer = L.tileLayer(cfg.labelsUrl, {
        maxZoom: cfg.maxZoom,
        opacity: 0.72
      }).addTo(this.map);
    }
  }

  setLayerVisibility(key, isVisible) {
    if (!this.map || !this.layers[key]) return;
    if (isVisible) {
      if (!this.map.hasLayer(this.layers[key])) this.layers[key].addTo(this.map);
    } else {
      this.map.removeLayer(this.layers[key]);
    }
  }

  syncData({ aircraft, vessels, earthquakes, eonet, firms, kiwisdr }) {
    if (!this.map) return;

    // 1. Live ADS-B Aircraft
    this.layers.aircraft.clearLayers();
    for (const ac of aircraft || []) {
      const color = ac.isEmergency ? '#ff2a42' : ac.isAnomaly ? '#f59e0b' : '#e6f0f8';
      const marker = L.circleMarker([ac.lat, ac.lon], {
        radius: ac.isAnomaly ? 6 : 3.5,
        color,
        fillColor: color,
        fillOpacity: 0.85,
        weight: ac.isAnomaly ? 2 : 1
      });
      marker.bindTooltip(
        `${ac.callsign} · ${ac.altFt.toLocaleString()}ft · ${ac.speedKts}kts${ac.anomalies?.length ? ' [' + ac.anomalies[0] + ']' : ''}`,
        { direction: 'top' }
      );
      marker.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        this.callbacks.onSelectEntity?.({ pickType: 'aircraft', data: ac });
      });
      marker.addTo(this.layers.aircraft);
    }

    // 2. Live AIS Vessels
    this.layers.vessels.clearLayers();
    for (const v of vessels || []) {
      const color = v.isDarkVessel ? '#ff2a42' : '#06b6d4';
      const marker = L.circleMarker([v.lat, v.lon], {
        radius: v.isDarkVessel ? 6 : 3.5,
        color,
        fillColor: color,
        fillOpacity: 0.85,
        weight: 1.5
      });
      marker.bindTooltip(`${v.name} (MMSI ${v.mmsi}) · ${v.sog.toFixed(1)}kts`);
      marker.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        this.callbacks.onSelectEntity?.({ pickType: 'vessel', data: v });
      });
      marker.addTo(this.layers.vessels);
    }

    // 3. USGS Earthquakes
    this.layers.earthquakes.clearLayers();
    for (const q of earthquakes || []) {
      const color = q.mag >= 5.5 ? '#ff2a42' : q.mag >= 4.0 ? '#f97316' : '#facc15';
      const marker = L.circleMarker([q.lat, q.lon], {
        radius: Math.max(4, q.mag * 2.2),
        color,
        fillColor: color,
        fillOpacity: 0.35,
        weight: 1.5
      });
      marker.bindTooltip(`M${q.mag.toFixed(1)} — ${q.place}`);
      marker.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        this.callbacks.onSelectEntity?.({ pickType: 'earthquake', data: q });
      });
      marker.addTo(this.layers.earthquakes);
    }

    // 4. NASA EONET
    this.layers.eonet.clearLayers();
    for (const ev of eonet || []) {
      const marker = L.circleMarker([ev.lat, ev.lon], {
        radius: 5.5,
        color: '#fb923c',
        fillColor: '#fb923c',
        fillOpacity: 0.7,
        weight: 1.5
      });
      marker.bindTooltip(`${ev.category}: ${ev.title}`);
      marker.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        this.callbacks.onSelectEntity?.({ pickType: 'eonet', data: ev });
      });
      marker.addTo(this.layers.eonet);
    }

    // 5. NASA FIRMS Thermal
    this.layers.firms.clearLayers();
    for (const f of firms || []) {
      const marker = L.circleMarker([f.lat, f.lon], {
        radius: Math.min(7, 3 + f.frp / 50),
        color: '#f97316',
        fillColor: '#ff4d5e',
        fillOpacity: 0.75,
        weight: 1
      });
      marker.bindTooltip(`FIRMS ${Math.round(f.frp)} MW FRP`);
      marker.addTo(this.layers.firms);
    }

    // 6. KiwiSDR HF Nodes
    this.layers.kiwisdr.clearLayers();
    for (const k of kiwisdr || []) {
      const marker = L.circleMarker([k.lat, k.lon], {
        radius: 5,
        color: '#2dd4bf',
        fillColor: '#2dd4bf',
        fillOpacity: 0.8,
        weight: 1.5
      });
      marker.bindTooltip(`HF SDR: ${k.name}`);
      marker.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        this.callbacks.onSelectEntity?.({ pickType: 'kiwisdr', data: k });
      });
      marker.addTo(this.layers.kiwisdr);
    }
  }

  setTargetMarker(lat, lon) {
    if (!this.map) return;
    this.layers.target.clearLayers();
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    L.circleMarker([lat, lon], {
      radius: 9,
      color: '#ff2a42',
      fillColor: '#ff2a42',
      fillOpacity: 0.25,
      weight: 2
    }).addTo(this.layers.target);
    L.circle([lat, lon], {
      radius: 25000,
      color: '#ff2a42',
      weight: 1,
      dashArray: '5 5',
      fill: false
    }).addTo(this.layers.target);
  }

  setPlumeCone(plume) {
    if (!this.map) return;
    this.layers.plume.clearLayers();
    if (!plume?.tiers) return;
    const colors = ['#ff2a42', '#f97316', '#facc15'];
    plume.tiers.forEach((tier, idx) => {
      const latlngs = tier.points.map((p) => [p.lat, p.lon]);
      L.polygon(latlngs, {
        color: colors[idx] || '#facc15',
        fillColor: colors[idx] || '#facc15',
        fillOpacity: 0.16 - idx * 0.03,
        weight: 1.5
      }).addTo(this.layers.plume);
    });
  }

  setDemViewshed(viewshed) {
    if (!this.map) return;
    this.layers.viewshed.clearLayers();
    if (!viewshed?.rays) return;
    for (const ray of viewshed.rays) {
      for (const seg of ray.segments) {
        L.polyline(
          [
            [seg.from.lat, seg.from.lon],
            [seg.to.lat, seg.to.lon]
          ],
          {
            color: seg.visible ? '#34d399' : '#ff2a42',
            weight: 2.2,
            opacity: seg.visible ? 0.88 : 0.65
          }
        ).addTo(this.layers.viewshed);
      }
    }
  }

  setGeodesicArc(ptA, ptB) {
    if (!this.map) return;
    this.layers.geodesic.clearLayers();
    if (!ptA || !ptB) return;
    L.polyline(
      [
        [ptA.lat, ptA.lon],
        [ptB.lat, ptB.lon]
      ],
      {
        color: '#38bdf8',
        weight: 2.5,
        dashArray: '6 4'
      }
    ).addTo(this.layers.geodesic);
  }

  /**
   * Predator MQ-9 UAV Close-Up Loiter Orbit on high-res thermal satellite imagery.
   */
  startUavOrbit(lat, lon, { dir = 1, paused = false, onTelemetry = null } = {}) {
    this.stopUavOrbit();
    if (!this.map) return;

    this.uavState = {
      lat,
      lon,
      angleRad: 0,
      dir,
      paused,
      onTelemetry,
      lastMs: performance.now(),
      layer: L.layerGroup().addTo(this.map)
    };

    // Draw subtle UAV loiter orbit ring around target
    L.circle([lat, lon], {
      radius: 950,
      color: '#ffffff',
      weight: 1,
      dashArray: '4 6',
      opacity: 0.45,
      fill: false
    }).addTo(this.uavState.layer);

    const step = () => {
      if (!this.uavState || !this.visible) return;
      const now = performance.now();
      const dt = Math.min(0.1, (now - this.uavState.lastMs) / 1000);
      this.uavState.lastMs = now;

      if (!this.uavState.paused) {
        this.uavState.angleRad = (this.uavState.angleRad + dt * 0.25 * this.uavState.dir) % (Math.PI * 2);
        // Subtle gimbal pan drift around target (~400m radius)
        const dLat = Math.sin(this.uavState.angleRad) * 0.0032;
        const dLon = (Math.cos(this.uavState.angleRad) * 0.0032) / Math.max(0.2, Math.cos((this.uavState.lat * Math.PI) / 180));
        this.map.setView([this.uavState.lat + dLat, this.uavState.lon + dLon], this.map.getZoom(), { animate: false });
      }

      if (this.uavState.onTelemetry) {
        const headingDeg = (((this.uavState.angleRad * 180) / Math.PI + (this.uavState.dir > 0 ? 90 : -90)) % 360 + 360) % 360;
        this.uavState.onTelemetry({ headingDeg, lat: this.uavState.lat, lon: this.uavState.lon });
      }

      this._uavRaf = requestAnimationFrame(step);
    };

    this._uavRaf = requestAnimationFrame(step);
  }

  setUavOrbitState({ paused, dir } = {}) {
    if (!this.uavState) return;
    if (typeof paused === 'boolean') this.uavState.paused = paused;
    if (typeof dir === 'number') this.uavState.dir = dir;
  }

  stopUavOrbit() {
    if (this._uavRaf) cancelAnimationFrame(this._uavRaf);
    this._uavRaf = null;
    if (this.uavState?.layer && this.map) {
      this.map.removeLayer(this.uavState.layer);
    }
    this.uavState = null;
  }
}
