/**
 * RONIN-ISR — 3D WebGL Tactical Globe Engine
 * Three.js + custom GLSL Day/Night Solar Terminator shader + Fresnel atmospheric limb +
 * bundled 110m vector coastlines/borders (world-atlas) + 4 optical modes (STD/NVG/FLIR/AMB).
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import * as topojson from 'topojson-client';
import countriesAtlas from 'world-atlas/countries-110m.json';
import {
  latLonToVec3,
  vec3ToLatLon,
  getSubsolarPoint,
  destinationPoint,
  greatCirclePath,
  EARTH_RADIUS_KM
} from './geodesic.js';

export const OPTICAL_MODES = {
  STD: 0,
  NVG: 1,
  FLIR: 2,
  AMB: 3,
  MI6: 4
};

const MODE_VECTOR_COLORS = {
  STD: { coast: 0x4cc9f0, border: 0x266480, graticule: 0x163246, cable: 0x0ea5e9 },
  NVG: { coast: 0x4ade80, border: 0x1e6b3a, graticule: 0x0f3b1e, cable: 0x22c55e },
  FLIR: { coast: 0xf8fafc, border: 0x94a3b8, graticule: 0x334155, cable: 0xf97316 },
  AMB: { coast: 0xfbbf24, border: 0x92600e, graticule: 0x452c07, cable: 0xf59e0b },
  MI6: { coast: 0xff3b52, border: 0x8f1d2c, graticule: 0x3b0f18, cable: 0xd4a359 }
};

const GLOBE_VERTEX_SHADER = /* glsl */ `
  varying vec3 vNormalWorld;
  varying vec3 vPositionWorld;
  varying vec3 vViewDir;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vPositionWorld = worldPos.xyz;
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - worldPos.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const GLOBE_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uSunDir;
  uniform int uMode;
  uniform float uTime;
  uniform float uTopoContours;

  varying vec3 vNormalWorld;
  varying vec3 vPositionWorld;
  varying vec3 vViewDir;

  // Lightweight 3D trigonometric topographic field for iso-contour rings
  float topoField(vec3 p) {
    float n = sin(p.x * 7.5 + sin(p.y * 5.2)) * cos(p.z * 7.1 + cos(p.x * 4.3));
    n += 0.5 * sin(p.y * 13.0 + p.z * 9.0) * cos(p.x * 11.0);
    n += 0.25 * sin(p.x * 23.0 - p.y * 19.0 + p.z * 21.0);
    return n;
  }

  void main() {
    vec3 N = normalize(vNormalWorld);
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(vViewDir);

    float ndl = dot(N, L);
    float dayFactor = smoothstep(-0.14, 0.16, ndl);
    float twilightBand = exp(-pow(ndl * 7.5, 2.0));
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);

    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), 42.0) * smoothstep(0.0, 0.3, ndl) * 0.22;

    float grain = sin(vPositionWorld.x * 48.0) * sin(vPositionWorld.y * 48.0) * sin(vPositionWorld.z * 48.0) * 0.014;

    // Procedural topographic elevation contour lines
    float topo = topoField(normalize(vPositionWorld));
    float contourWave = abs(fract(topo * 4.5) - 0.5);
    float contourLine = (1.0 - smoothstep(0.0, 0.055, contourWave)) * uTopoContours;

    vec3 color;

    if (uMode == 0) {
      // STD — Tactical Maritime / Aerospace Dark Slate
      vec3 nightCol = vec3(0.024, 0.045, 0.075);
      vec3 dayCol = vec3(0.075, 0.165, 0.255);
      vec3 twilightCol = vec3(0.85, 0.42, 0.16);
      vec3 rimCol = vec3(0.20, 0.65, 0.92);
      color = mix(nightCol, dayCol, dayFactor) + grain;
      color += vec3(0.18, 0.55, 0.78) * contourLine * 0.14;
      color += twilightCol * twilightBand * 0.18;
      color += vec3(0.55, 0.80, 0.95) * spec;
      color += rimCol * fresnel * (0.28 + 0.30 * dayFactor);
    } else if (uMode == 1) {
      // NVG — Gen-3 Phosphor Green Night Vision
      vec3 nightCol = vec3(0.012, 0.055, 0.022);
      vec3 dayCol = vec3(0.06, 0.26, 0.10);
      vec3 twilightCol = vec3(0.28, 0.85, 0.38);
      color = mix(nightCol, dayCol, dayFactor) + grain;
      color += vec3(0.25, 0.85, 0.40) * contourLine * 0.16;
      color += twilightCol * twilightBand * 0.16;
      color += vec3(0.35, 0.95, 0.45) * (spec * 0.7 + fresnel * 0.35);
      float scan = 0.96 + 0.04 * sin(gl_FragCoord.y * 1.6 + uTime * 2.0);
      color *= scan;
    } else if (uMode == 2) {
      // FLIR — White-Hot / Ironbow Thermal
      float heat = clamp(dayFactor * 0.75 + spec * 1.1 + twilightBand * 0.15, 0.0, 1.0);
      vec3 coldCol = vec3(0.03, 0.03, 0.06);
      vec3 midCol = vec3(0.36, 0.36, 0.42);
      vec3 hotCol = vec3(0.92, 0.94, 0.96);
      color = heat < 0.5
        ? mix(coldCol, midCol, heat * 2.0)
        : mix(midCol, hotCol, (heat - 0.5) * 2.0);
      color += vec3(0.95, 0.48, 0.15) * twilightBand * 0.14;
      color += vec3(0.90, 0.92, 0.96) * contourLine * 0.12;
      color += vec3(0.85, 0.90, 0.95) * fresnel * 0.24;
    } else if (uMode == 3) {
      // AMB — Tactical Amber CRT
      vec3 nightCol = vec3(0.055, 0.032, 0.008);
      vec3 dayCol = vec3(0.25, 0.145, 0.028);
      vec3 twilightCol = vec3(0.95, 0.65, 0.15);
      color = mix(nightCol, dayCol, dayFactor) + grain;
      color += vec3(0.96, 0.68, 0.20) * contourLine * 0.15;
      color += twilightCol * twilightBand * 0.20;
      color += vec3(1.0, 0.78, 0.30) * (spec * 0.8 + fresnel * 0.34);
    } else {
      // MI6 — James Bond Crimson / Gunmetal Topographic Command
      vec3 nightCol = vec3(0.032, 0.012, 0.018);
      vec3 dayCol = vec3(0.145, 0.032, 0.048);
      vec3 twilightCol = vec3(1.0, 0.22, 0.28);
      vec3 rimCol = vec3(1.0, 0.16, 0.28);
      color = mix(nightCol, dayCol, dayFactor) + grain;
      // Subtle animated pulse on topographic elevation rings
      float pulse = 0.82 + 0.18 * sin(uTime * 1.4 + topo * 3.0);
      color += vec3(0.92, 0.18, 0.28) * contourLine * (0.24 * pulse);
      color += twilightCol * twilightBand * 0.26;
      color += vec3(0.95, 0.65, 0.42) * spec * 0.7;
      color += rimCol * fresnel * (0.34 + 0.34 * dayFactor);
    }

    gl_FragColor = vec4(color, 1.0);
  }
`;

const ATMOS_VERTEX_SHADER = /* glsl */ `
  varying vec3 vNormalWorld;
  varying vec3 vViewDir;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - worldPos.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const ATMOS_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uSunDir;
  uniform int uMode;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;

  void main() {
    vec3 N = normalize(vNormalWorld);
    vec3 V = normalize(vViewDir);
    vec3 L = normalize(uSunDir);

    float intensity = pow(0.68 - dot(N, V), 3.4);
    float sunFactor = smoothstep(-0.35, 0.55, dot(N, L));
    float alpha = clamp(intensity * (0.42 + 0.58 * sunFactor), 0.0, 0.85);

    vec3 col = vec3(0.22, 0.68, 0.98);
    if (uMode == 1) col = vec3(0.22, 0.92, 0.42);
    else if (uMode == 2) col = vec3(0.82, 0.88, 0.95);
    else if (uMode == 3) col = vec3(0.98, 0.68, 0.18);
    else if (uMode == 4) col = vec3(1.0, 0.16, 0.28);

    gl_FragColor = vec4(col, alpha);
  }
`;

function toThreeVec3(lat, lon, radius = 1) {
  const v = latLonToVec3(lat, lon, radius);
  return new THREE.Vector3(v.x, v.y, v.z);
}

function disposeObject(obj) {
  if (!obj) return;
  obj.traverse((child) => {
    if (child.geometry) child.geometry.dispose();
    if (child.material) {
      if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
      else child.material.dispose();
    }
  });
}

function clearGroup(group) {
  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    disposeObject(child);
  }
}

export class TacticalGlobe {
  constructor(container, callbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;
    this.mode = 'MI6';
    this.simDate = new Date();
    this.flyAnim = null;
    this.pointerDownPos = { x: 0, y: 0 };

    // Scene & Renderer
    this.scene = new THREE.Scene();
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    this.camera = new THREE.PerspectiveCamera(42, width / height, 0.05, 100);
    this.camera.position.set(0.3, 1.05, 2.75);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);
    container.appendChild(this.renderer.domElement);

    // Controls
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.065;
    this.controls.enablePan = false;
    this.controls.minDistance = 1.24;
    this.controls.maxDistance = 5.4;
    this.controls.rotateSpeed = 0.55;
    this.controls.zoomSpeed = 0.85;

    // Raycaster
    this.raycaster = new THREE.Raycaster();
    this.raycaster.params.Points.threshold = 0.04;
    this.pointerNdc = new THREE.Vector2();

    // Build Core Globe & Starfield
    this._buildStarfield();
    this._buildEarthSphere();
    this._buildAtmosphere();
    this._buildVectorLayers();

    // Dynamic Intelligence Layer Groups
    this.layers = {
      satellites: new THREE.Group(),
      satOverlay: new THREE.Group(), // selected ground track + sensor footprint
      earthquakes: new THREE.Group(),
      eonet: new THREE.Group(),
      aircraft: new THREE.Group(),
      vessels: new THREE.Group(),    // Wave 2 AIS + Dark Vessels
      firms: new THREE.Group(),      // Wave 2 NASA FIRMS Thermal Hotspots
      ioda: new THREE.Group(),       // Real-Time IODA Internet Outages
      digitalNet: new THREE.Group(), // Live Digital IXP Backbone & Packet Pulses
      gpsJam: new THREE.Group(),     // Wave 2 ADS-B GPS Jamming Zones
      cables: new THREE.Group(),
      kiwisdr: new THREE.Group(),
      target: new THREE.Group(),
      plume: new THREE.Group(),
      geodesic: new THREE.Group(),
      viewshed: new THREE.Group()    // Wave 3 3D DEM Viewshed
    };

    this.digitalPackets = [];
    this.severedLines = [];
    this.outageShockwaves = [];

    Object.values(this.layers).forEach((g) => this.scene.add(g));

    // Clickable interactive meshes registry
    this.pickableMeshes = [];
    this.satelliteMeshes = new Map();

    // Events
    this._onResize = this._handleResize.bind(this);
    this._onPointerDown = this._handlePointerDown.bind(this);
    this._onPointerUp = this._handlePointerUp.bind(this);
    this._onPointerMove = this._handlePointerMove.bind(this);

    window.addEventListener('resize', this._onResize);
    this.renderer.domElement.addEventListener('pointerdown', this._onPointerDown);
    this.renderer.domElement.addEventListener('pointerup', this._onPointerUp);
    this.renderer.domElement.addEventListener('pointermove', this._onPointerMove);

    this.clock = new THREE.Clock();
    this.running = true;
    this._animate();
  }

  _buildStarfield() {
    const count = 900;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const r = 18 + Math.random() * 26;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi);
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({ color: 0x94a3b8, size: 0.08, transparent: true, opacity: 0.55 });
    this.starfield = new THREE.Points(geo, mat);
    this.scene.add(this.starfield);
  }

  _buildEarthSphere() {
    const geo = new THREE.SphereGeometry(1, 96, 64);
    const sub = getSubsolarPoint(this.simDate);
    this.earthUniforms = {
      uSunDir: { value: new THREE.Vector3(sub.vec3.x, sub.vec3.y, sub.vec3.z).normalize() },
      uMode: { value: 4 },
      uTime: { value: 0 },
      uTopoContours: { value: 1.0 }
    };
    const mat = new THREE.ShaderMaterial({
      vertexShader: GLOBE_VERTEX_SHADER,
      fragmentShader: GLOBE_FRAGMENT_SHADER,
      uniforms: this.earthUniforms
    });
    this.earthMesh = new THREE.Mesh(geo, mat);
    this.scene.add(this.earthMesh);
  }

  _buildAtmosphere() {
    const geo = new THREE.SphereGeometry(1.068, 64, 48);
    this.atmosUniforms = {
      uSunDir: this.earthUniforms.uSunDir,
      uMode: this.earthUniforms.uMode
    };
    const mat = new THREE.ShaderMaterial({
      vertexShader: ATMOS_VERTEX_SHADER,
      fragmentShader: ATMOS_FRAGMENT_SHADER,
      uniforms: this.atmosUniforms,
      side: THREE.BackSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    this.atmosMesh = new THREE.Mesh(geo, mat);
    this.scene.add(this.atmosMesh);
  }

  _buildVectorLayers() {
    // 1. Land coastlines (outer boundaries) & internal country borders from bundled world-atlas 110m
    const coastMesh = topojson.mesh(countriesAtlas, countriesAtlas.objects.countries, (a, b) => a === b);
    const borderMesh = topojson.mesh(countriesAtlas, countriesAtlas.objects.countries, (a, b) => a !== b);

    const buildLineSegmentsFromMultiLine = (multiLine, radius, color, opacity) => {
      const positions = [];
      for (const ring of multiLine.coordinates) {
        for (let i = 0; i < ring.length - 1; i++) {
          const [lon1, lat1] = ring[i];
          const [lon2, lat2] = ring[i + 1];
          // Avoid antimeridian wrap artifacts
          if (Math.abs(lon2 - lon1) > 170) continue;
          const p1 = latLonToVec3(lat1, lon1, radius);
          const p2 = latLonToVec3(lat2, lon2, radius);
          positions.push(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
      return new THREE.LineSegments(geo, mat);
    };

    const colors = MODE_VECTOR_COLORS[this.mode];
    this.coastLines = buildLineSegmentsFromMultiLine(coastMesh, 1.0022, colors.coast, 0.85);
    this.borderLines = buildLineSegmentsFromMultiLine(borderMesh, 1.0018, colors.border, 0.5);
    this.scene.add(this.coastLines);
    this.scene.add(this.borderLines);

    // 2. Tactical Lat/Lon Graticule (30 deg intervals)
    const gratPos = [];
    const r = 1.0012;
    for (let lat = -60; lat <= 60; lat += 30) {
      for (let lon = -180; lon < 180; lon += 4) {
        const p1 = latLonToVec3(lat, lon, r);
        const p2 = latLonToVec3(lat, lon + 4, r);
        gratPos.push(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
      }
    }
    for (let lon = -180; lon < 180; lon += 30) {
      for (let lat = -84; lat < 84; lat += 4) {
        const p1 = latLonToVec3(lat, lon, r);
        const p2 = latLonToVec3(lat + 4, lon, r);
        gratPos.push(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
      }
    }
    const gratGeo = new THREE.BufferGeometry();
    gratGeo.setAttribute('position', new THREE.Float32BufferAttribute(gratPos, 3));
    const gratMat = new THREE.LineBasicMaterial({ color: colors.graticule, transparent: true, opacity: 0.45 });
    this.graticuleLines = new THREE.LineSegments(gratGeo, gratMat);
    this.scene.add(this.graticuleLines);
  }

  setOpticalMode(modeName) {
    if (!(modeName in OPTICAL_MODES)) return;
    this.mode = modeName;
    this.earthUniforms.uMode.value = OPTICAL_MODES[modeName];
    const colors = MODE_VECTOR_COLORS[modeName];
    this.coastLines.material.color.setHex(colors.coast);
    this.borderLines.material.color.setHex(colors.border);
    this.graticuleLines.material.color.setHex(colors.graticule);
    this.layers.cables.traverse((obj) => {
      if (obj.isLine) obj.material.color.setHex(colors.cable);
    });
  }

  setSimDate(date) {
    this.simDate = date;
    const sub = getSubsolarPoint(date);
    this.earthUniforms.uSunDir.value.set(sub.vec3.x, sub.vec3.y, sub.vec3.z).normalize();
  }

  setTopoContours(enabled) {
    this.earthUniforms.uTopoContours.value = enabled ? 1.0 : 0.0;
  }

  getCameraCenterLatLon() {
    const p = this.camera.position;
    return vec3ToLatLon(p.x, p.y, p.z);
  }

  setLayerVisibility(layerKey, visible) {
    if (layerKey === 'graticule') {
      this.graticuleLines.visible = visible;
      return;
    }
    if (this.layers[layerKey]) {
      this.layers[layerKey].visible = visible;
      if (layerKey === 'satellites') {
        this.layers.satOverlay.visible = visible;
      }
    }
  }

  /**
   * Smoothly fly camera to look at (lat, lon) at a given distance.
   */
  flyTo(lat, lon, distance = 2.05, durationMs = 950) {
    const startPos = this.camera.position.clone();
    const targetDir = toThreeVec3(lat, lon, 1).normalize();
    const endPos = targetDir.multiplyScalar(Math.max(1.3, Math.min(4.8, distance)));

    this.flyAnim = {
      startTime: performance.now(),
      durationMs,
      startPos,
      endPos
    };
  }

  /**
   * Render / update live SGP4 satellite positions.
   */
  updateSatellites(propagatedList, selectedSatId = null) {
    const activeIds = new Set();

    for (const item of propagatedList) {
      const { sat, lat, lon, altKm } = item;
      activeIds.add(sat.id);
      const scaledR = 1 + Math.min(0.56, Math.max(0.045, altKm / EARTH_RADIUS_KM * 0.72));
      const pos = toThreeVec3(lat, lon, scaledR);

      let mesh = this.satelliteMeshes.get(sat.id);
      if (!mesh) {
        const isStation = sat.category === 'STATION';
        const geo = isStation ? new THREE.OctahedronGeometry(0.017, 0) : new THREE.SphereGeometry(0.011, 8, 8);
        const mat = new THREE.MeshBasicMaterial({ color: sat.color });
        mesh = new THREE.Mesh(geo, mat);
        mesh.userData = { pickType: 'satellite', sat, propagated: item };
        this.layers.satellites.add(mesh);
        this.satelliteMeshes.set(sat.id, mesh);
      }

      mesh.position.copy(pos);
      mesh.userData.propagated = item;
      const isSelected = sat.id === selectedSatId;
      mesh.scale.setScalar(isSelected ? 1.85 : 1.0);
    }

    // Remove stale satellites
    for (const [id, mesh] of this.satelliteMeshes.entries()) {
      if (!activeIds.has(id)) {
        this.layers.satellites.remove(mesh);
        disposeObject(mesh);
        this.satelliteMeshes.delete(id);
      }
    }
  }

  /**
   * Render selected satellite's past/future ground track + live sensor footprint ring + nadir drop-line.
   */
  setSelectedSatelliteOverlay(propagated, track) {
    clearGroup(this.layers.satOverlay);
    if (!propagated || !track) return;

    const { sat, lat, lon, altKm, sensorRadiusKm } = propagated;
    const scaledR = 1 + Math.min(0.56, Math.max(0.045, altKm / EARTH_RADIUS_KM * 0.72));

    // 1. Nadir drop-line
    const nadirPts = [toThreeVec3(lat, lon, 1.003), toThreeVec3(lat, lon, scaledR)];
    const nadirGeo = new THREE.BufferGeometry().setFromPoints(nadirPts);
    const nadirMat = new THREE.LineBasicMaterial({ color: sat.color, transparent: true, opacity: 0.75 });
    this.layers.satOverlay.add(new THREE.Line(nadirGeo, nadirMat));

    // 2. Sensor footprint ring on Earth surface
    const ringPts = [];
    const steps = 64;
    for (let i = 0; i <= steps; i++) {
      const bearing = (i / steps) * 360;
      const p = destinationPoint(lat, lon, bearing, sensorRadiusKm);
      ringPts.push(toThreeVec3(p.lat, p.lon, 1.0045));
    }
    const ringGeo = new THREE.BufferGeometry().setFromPoints(ringPts);
    const ringMat = new THREE.LineBasicMaterial({ color: sat.color, transparent: true, opacity: 0.92 });
    this.layers.satOverlay.add(new THREE.Line(ringGeo, ringMat));

    // 3. Past & Future ground track segments
    const addTrack = (points, color, opacity) => {
      if (!points || points.length < 2) return;
      const segs = [];
      for (let i = 0; i < points.length - 1; i++) {
        const a = points[i];
        const b = points[i + 1];
        if (Math.abs(b.lon - a.lon) > 150) continue;
        const va = latLonToVec3(a.lat, a.lon, 1.004);
        const vb = latLonToVec3(b.lat, b.lon, 1.004);
        segs.push(va.x, va.y, va.z, vb.x, vb.y, vb.z);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(segs, 3));
      const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
      this.layers.satOverlay.add(new THREE.LineSegments(geo, mat));
    };

    addTrack(track.past, 0x94a3b8, 0.55);
    addTrack(track.future, sat.color, 0.9);
  }

  /**
   * Render USGS Earthquakes layer.
   */
  setEarthquakes(quakes) {
    clearGroup(this.layers.earthquakes);
    for (const q of quakes) {
      const color = q.mag >= 5.5 ? 0xef4444 : q.mag >= 4.0 ? 0xf97316 : 0xfacc15;
      const radius = Math.max(0.008, Math.min(0.026, (q.mag - 1.5) * 0.0055));
      const pos = toThreeVec3(q.lat, q.lon, 1.006);

      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(radius * 0.62, 8, 8),
        new THREE.MeshBasicMaterial({ color })
      );
      dot.position.copy(pos);
      dot.userData = { pickType: 'earthquake', data: q };
      this.layers.earthquakes.add(dot);

      // Surface shockwave ring
      const ringPts = [];
      const km = Math.max(45, q.mag * 38);
      for (let i = 0; i <= 24; i++) {
        const p = destinationPoint(q.lat, q.lon, (i / 24) * 360, km);
        ringPts.push(toThreeVec3(p.lat, p.lon, 1.004));
      }
      const ringGeo = new THREE.BufferGeometry().setFromPoints(ringPts);
      const ringMat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.65 });
      this.layers.earthquakes.add(new THREE.Line(ringGeo, ringMat));
    }
  }

  /**
   * Render NASA EONET Natural Events layer.
   */
  setEonetEvents(events) {
    clearGroup(this.layers.eonet);
    const catColors = {
      wildfires: 0xf97316,
      severeStorms: 0x38bdf8,
      volcanoes: 0xef4444,
      seaLakeIce: 0x67e8f9,
      floods: 0x3b82f6
    };
    for (const ev of events) {
      const color = catColors[ev.categoryId] || 0xfbbf24;
      const mesh = new THREE.Mesh(
        new THREE.ConeGeometry(0.012, 0.028, 4),
        new THREE.MeshBasicMaterial({ color })
      );
      const pos = toThreeVec3(ev.lat, ev.lon, 1.012);
      mesh.position.copy(pos);
      mesh.lookAt(0, 0, 0);
      mesh.rotateX(-Math.PI / 2);
      mesh.userData = { pickType: 'eonet', data: ev };
      this.layers.eonet.add(mesh);
    }
  }

  /**
   * Render OpenSky ADS-B Aircraft layer (normal + highlighted anomalies).
   */
  setAircraft(aircraftList) {
    clearGroup(this.layers.aircraft);
    if (!aircraftList || aircraftList.length === 0) return;

    const normalPos = [];
    for (const ac of aircraftList) {
      const r = 1.009 + Math.min(0.018, (ac.altFt / 50000) * 0.014);
      if (ac.isAnomaly) {
        const color = ac.isEmergency ? 0xef4444 : 0xf59e0b;
        const marker = new THREE.Mesh(
          new THREE.OctahedronGeometry(ac.isEmergency ? 0.015 : 0.011, 0),
          new THREE.MeshBasicMaterial({ color })
        );
        marker.position.copy(toThreeVec3(ac.lat, ac.lon, r + 0.004));
        marker.userData = { pickType: 'aircraft', data: ac };
        this.layers.aircraft.add(marker);
      } else {
        const p = latLonToVec3(ac.lat, ac.lon, r);
        normalPos.push(p.x, p.y, p.z);
      }
    }

    if (normalPos.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(normalPos, 3));
      const mat = new THREE.PointsMaterial({ color: 0xe2e8f0, size: 0.016, transparent: true, opacity: 0.78 });
      const pts = new THREE.Points(geo, mat);
      this.layers.aircraft.add(pts);
    }
  }

  /**
   * Render Submarine Fiber-Optic Backbone Corridors.
   */
  setSubmarineCables(cables) {
    clearGroup(this.layers.cables);
    const cableColor = MODE_VECTOR_COLORS[this.mode].cable;

    for (const cable of cables) {
      const pts = [];
      for (let i = 0; i < cable.coords.length - 1; i++) {
        const [lat1, lon1] = cable.coords[i];
        const [lat2, lon2] = cable.coords[i + 1];
        const seg = greatCirclePath(lat1, lon1, lat2, lon2, 16);
        for (const p of seg) {
          pts.push(toThreeVec3(p.lat, p.lon, 1.0032));
        }
      }
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({ color: cableColor, transparent: true, opacity: 0.62 });
      const line = new THREE.Line(geo, mat);
      line.userData = { pickType: 'cable', data: cable };
      this.layers.cables.add(line);
    }
  }

  /**
   * Render clickable KiwiSDR / WebSDR HF Radio Nodes.
   */
  setKiwiSdrNodes(nodes) {
    clearGroup(this.layers.kiwisdr);
    for (const node of nodes) {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.014, 0.014, 0.014),
        new THREE.MeshBasicMaterial({ color: 0x2dd4bf })
      );
      mesh.position.copy(toThreeVec3(node.lat, node.lon, 1.008));
      mesh.rotation.set(Math.PI / 4, Math.PI / 4, 0);
      mesh.userData = { pickType: 'kiwisdr', data: node };
      this.layers.kiwisdr.add(mesh);
    }
  }

  /**
   * Render Target Reticle at clicked coordinates.
   */
  setTargetMarker(lat, lon) {
    clearGroup(this.layers.target);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;

    const radiiKm = [35, 110];
    radiiKm.forEach((km, idx) => {
      const pts = [];
      for (let i = 0; i <= 40; i++) {
        const p = destinationPoint(lat, lon, (i / 40) * 360, km);
        pts.push(toThreeVec3(p.lat, p.lon, 1.0055));
      }
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({
        color: idx === 0 ? 0xf43f5e : 0xfb7185,
        transparent: true,
        opacity: idx === 0 ? 0.95 : 0.6
      });
      this.layers.target.add(new THREE.Line(geo, mat));
    });

    const pin = new THREE.Mesh(
      new THREE.SphereGeometry(0.009, 10, 10),
      new THREE.MeshBasicMaterial({ color: 0xf43f5e })
    );
    pin.position.copy(toThreeVec3(lat, lon, 1.007));
    this.layers.target.add(pin);
  }

  /**
   * Render 3-tier Downwind Plume / Drift Cone on the globe surface.
   */
  setPlumeCone(plume) {
    clearGroup(this.layers.plume);
    if (!plume || !plume.tiers) return;

    const tierColors = [0xef4444, 0xf97316, 0xfacc15];
    plume.tiers.forEach((tier, idx) => {
      const pts = tier.points.map((p) => toThreeVec3(p.lat, p.lon, 1.0052 + (2 - idx) * 0.0004));
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({
        color: tierColors[idx] || 0xfacc15,
        transparent: true,
        opacity: 0.92 - idx * 0.16
      });
      this.layers.plume.add(new THREE.Line(geo, mat));
    });
  }

  /**
   * Render Geodesic A -> B elevated great-circle arc.
   */
  setGeodesicArc(pointA, pointB) {
    clearGroup(this.layers.geodesic);
    if (!pointA || !pointB) return;

    const path = greatCirclePath(pointA.lat, pointA.lon, pointB.lat, pointB.lon, 72);
    const pts = path.map((p, i) => {
      const t = i / (path.length - 1);
      const lift = Math.sin(t * Math.PI) * 0.065;
      return toThreeVec3(p.lat, p.lon, 1.005 + lift);
    });

    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.95 });
    this.layers.geodesic.add(new THREE.Line(geo, mat));

    [pointA, pointB].forEach((pt, idx) => {
      const m = new THREE.Mesh(
        new THREE.SphereGeometry(0.011, 10, 10),
        new THREE.MeshBasicMaterial({ color: idx === 0 ? 0x38bdf8 : 0x34d399 })
      );
      m.position.copy(toThreeVec3(pt.lat, pt.lon, 1.007));
      this.layers.geodesic.add(m);
    });
  }

  /**
   * Wave 2: Render AIS Maritime Vessels + Dark-Vessel alerts.
   */
  setVessels(vessels) {
    clearGroup(this.layers.vessels);
    if (!vessels || vessels.length === 0) return;
    const normalPos = [];
    for (const v of vessels) {
      if (v.isDarkVessel) {
        const m = new THREE.Mesh(
          new THREE.ConeGeometry(0.012, 0.025, 3),
          new THREE.MeshBasicMaterial({ color: 0xf43f5e })
        );
        m.position.copy(toThreeVec3(v.lat, v.lon, 1.009));
        m.lookAt(0, 0, 0);
        m.userData = { pickType: 'vessel', data: v };
        this.layers.vessels.add(m);
      } else {
        const p = latLonToVec3(v.lat, v.lon, 1.006);
        normalPos.push(p.x, p.y, p.z);
      }
    }
    if (normalPos.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(normalPos, 3));
      const mat = new THREE.PointsMaterial({ color: 0x06b6d4, size: 0.015, transparent: true, opacity: 0.8 });
      this.layers.vessels.add(new THREE.Points(geo, mat));
    }
  }

  /**
   * Wave 2: Render NASA FIRMS Thermal Hotspots.
   */
  setFirmsHotspots(hotspots) {
    clearGroup(this.layers.firms);
    if (!hotspots || hotspots.length === 0) return;
    const positions = [];
    for (const h of hotspots) {
      const p = latLonToVec3(h.lat, h.lon, 1.0055);
      positions.push(p.x, p.y, p.z);
      if (h.frp >= 90) {
        const m = new THREE.Mesh(
          new THREE.SphereGeometry(0.0085, 6, 6),
          new THREE.MeshBasicMaterial({ color: 0xf97316 })
        );
        m.position.set(p.x, p.y, p.z);
        m.userData = { pickType: 'firms', data: h };
        this.layers.firms.add(m);
      }
    }
    if (positions.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      const mat = new THREE.PointsMaterial({ color: 0xfb923c, size: 0.018, transparent: true, opacity: 0.88 });
      this.layers.firms.add(new THREE.Points(geo, mat));
    }
  }

  /**
   * Real-Time Georgia Tech IODA Internet Outage Rings & Animated Blackout Shockwaves.
   */
  setIodaOutages(outages) {
    clearGroup(this.layers.ioda);
    this.outageShockwaves = [];
    for (const o of outages || []) {
      if (!Number.isFinite(o.lat) || !Number.isFinite(o.lon)) continue;
      const isCrit = o.level === 'critical';
      const color = isCrit ? 0xff2a42 : 0xe879f9;

      // Static inner beacon + expanding shockwave ring
      const baseRingPts = [];
      for (let i = 0; i <= 32; i++) {
        const p = destinationPoint(o.lat, o.lon, (i / 32) * 360, isCrit ? 220 : 150);
        baseRingPts.push(toThreeVec3(p.lat, p.lon, 1.007));
      }
      const ringLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(baseRingPts),
        new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9 })
      );
      this.layers.ioda.add(ringLine);
      this.outageShockwaves.push({
        line: ringLine,
        phase: Math.random() * Math.PI * 2,
        speed: isCrit ? 2.4 : 1.5
      });

      const dot = new THREE.Mesh(
        new THREE.OctahedronGeometry(isCrit ? 0.017 : 0.013, 0),
        new THREE.MeshBasicMaterial({ color })
      );
      dot.position.copy(toThreeVec3(o.lat, o.lon, 1.012));
      dot.userData = { pickType: 'ioda', data: o };
      this.layers.ioda.add(dot);
    }
  }

  /**
   * Real-Time Global Digital Backbone (IXP Mesh + Live Data Packets + Severed Outage Links).
   */
  setDigitalBackbone(backbone) {
    clearGroup(this.layers.digitalNet);
    this.digitalPackets = [];
    this.severedLines = [];
    if (!backbone) return;

    // 1. IXP Nodes
    for (const node of backbone.nodes || []) {
      const color =
        node.status === 'SEVERED' ? 0xff2a42 : node.status === 'DEGRADED' ? 0xf59e0b : 0x38bdf8;
      const m = new THREE.Mesh(
        new THREE.SphereGeometry(node.status === 'HEALTHY' ? 0.008 : 0.012, 8, 8),
        new THREE.MeshBasicMaterial({ color })
      );
      m.position.copy(toThreeVec3(node.lat, node.lon, 1.007));
      m.userData = { pickType: 'ixp', data: node };
      this.layers.digitalNet.add(m);
    }

    // 2. Digital Backbone Interconnects
    for (const link of backbone.links || []) {
      const path = greatCirclePath(link.from.lat, link.from.lon, link.to.lat, link.to.lon, 36);
      const pts = path.map((p, i) => {
        const t = i / (path.length - 1);
        const lift = Math.sin(t * Math.PI) * 0.042;
        return toThreeVec3(p.lat, p.lon, 1.005 + lift);
      });

      if (link.status === 'SEVERED') {
        // Visibly fractured link: split into two broken halves with a glowing gap in the middle!
        const halfA = pts.slice(0, 15);
        const halfB = pts.slice(21);
        [halfA, halfB].forEach((segPts) => {
          const mat = new THREE.LineBasicMaterial({ color: 0xff2a42, transparent: true, opacity: 0.9 });
          const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(segPts), mat);
          this.layers.digitalNet.add(line);
          this.severedLines.push({ mat, phase: Math.random() * 6.28, severity: 'SEVERED' });
        });
      } else if (link.status === 'DEGRADED') {
        const mat = new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.78 });
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat);
        this.layers.digitalNet.add(line);
        this.severedLines.push({ mat, phase: Math.random() * 6.28, severity: 'DEGRADED' });
      } else {
        const mat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.32 });
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat);
        this.layers.digitalNet.add(line);

        // Animated live data-packet pulse streaming along healthy digital link
        const pkt = new THREE.Mesh(
          new THREE.SphereGeometry(0.0065, 6, 6),
          new THREE.MeshBasicMaterial({ color: 0x7dd3fc })
        );
        pkt.position.copy(pts[0]);
        this.layers.digitalNet.add(pkt);
        this.digitalPackets.push({
          mesh: pkt,
          pts,
          t: Math.random(),
          speed: 0.14 + Math.random() * 0.16
        });
      }
    }
  }

  /**
   * Wave 2: Render ADS-B GPS Jamming / Interference Zones.
   */
  setGpsJamZones(zones) {
    clearGroup(this.layers.gpsJam);
    for (const z of zones || []) {
      const ringPts = [];
      for (let i = 0; i <= 32; i++) {
        const p = destinationPoint(z.lat, z.lon, (i / 32) * 360, z.radiusKm || 120);
        ringPts.push(toThreeVec3(p.lat, p.lon, 1.0058));
      }
      const geo = new THREE.BufferGeometry().setFromPoints(ringPts);
      const mat = new THREE.LineBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.9 });
      this.layers.gpsJam.add(new THREE.Line(geo, mat));
    }
  }

  /**
   * Wave 3: Render 3D DEM Viewshed Radial Line-of-Sight Overlay (Green = Visible, Red = Occluded).
   */
  setDemViewshed(viewshed) {
    clearGroup(this.layers.viewshed);
    if (!viewshed || !viewshed.rays) return;

    const visSegs = [];
    const occSegs = [];
    for (const ray of viewshed.rays) {
      for (const seg of ray.segments) {
        // Exaggerate terrain elevation slightly for 3D visual relief
        const r1 = 1.005 + Math.max(0, seg.from.elevM || 0) * 0.000004;
        const r2 = 1.005 + Math.max(0, seg.to.elevM || 0) * 0.000004;
        const a = latLonToVec3(seg.from.lat, seg.from.lon, r1);
        const b = latLonToVec3(seg.to.lat, seg.to.lon, r2);
        const targetArr = seg.visible ? visSegs : occSegs;
        targetArr.push(a.x, a.y, a.z, b.x, b.y, b.z);
      }
    }

    if (visSegs.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(visSegs, 3));
      const mat = new THREE.LineBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.92 });
      this.layers.viewshed.add(new THREE.LineSegments(geo, mat));
    }
    if (occSegs.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(occSegs, 3));
      const mat = new THREE.LineBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: 0.72 });
      this.layers.viewshed.add(new THREE.LineSegments(geo, mat));
    }
  }

  _updatePointerNdc(event) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  }

  _handlePointerDown(event) {
    this.pointerDownPos = { x: event.clientX, y: event.clientY };
    this.flyAnim = null; // Cancel fly-to if user grabs globe
  }

  _handlePointerMove(event) {
    this._updatePointerNdc(event);
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    const earthHit = this.raycaster.intersectObject(this.earthMesh, false);
    if (earthHit.length > 0 && this.callbacks.onHoverCoord) {
      const p = earthHit[0].point;
      this.callbacks.onHoverCoord(vec3ToLatLon(p.x, p.y, p.z));
    }
  }

  _handlePointerUp(event) {
    const dx = event.clientX - this.pointerDownPos.x;
    const dy = event.clientY - this.pointerDownPos.y;
    if (Math.hypot(dx, dy) > 5) return; // Dragged, not clicked

    this._updatePointerNdc(event);
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    // Check interactive layers first
    const interactiveGroups = [
      this.layers.satellites,
      this.layers.kiwisdr,
      this.layers.earthquakes,
      this.layers.eonet,
      this.layers.aircraft,
      this.layers.vessels,
      this.layers.firms,
      this.layers.ioda,
      this.layers.digitalNet
    ].filter((g) => g.visible);

    const hits = this.raycaster.intersectObjects(interactiveGroups, true);
    const entityHit = hits.find((h) => h.object?.userData?.pickType);
    if (entityHit && this.callbacks.onSelectEntity) {
      this.callbacks.onSelectEntity(entityHit.object.userData);
      return;
    }

    // Otherwise check Earth surface click -> Target Dossier
    const earthHits = this.raycaster.intersectObject(this.earthMesh, false);
    if (earthHits.length > 0 && this.callbacks.onClickGlobe) {
      const p = earthHits[0].point;
      const coord = vec3ToLatLon(p.x, p.y, p.z);
      this.callbacks.onClickGlobe(coord);
    }
  }

  _handleResize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  /**
   * Predator MQ-9 UAV Loiter Orbit Mode: orbits camera around target surface point.
   */
  startUavOrbit(lat, lon, { dir = 1, paused = false, onTelemetry = null } = {}) {
    this.flyAnim = null;
    const targetVec = toThreeVec3(lat, lon, 1.0);
    const normal = targetVec.clone().normalize();
    // Construct orthonormal tangent frame (east, north) at target point
    const worldUp = Math.abs(normal.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const east = new THREE.Vector3().crossVectors(worldUp, normal).normalize();
    const north = new THREE.Vector3().crossVectors(normal, east).normalize();

    this.uavOrbit = {
      lat,
      lon,
      targetVec,
      normal,
      east,
      north,
      angleRad: 0,
      dir,
      paused,
      onTelemetry,
      lastFrameMs: performance.now()
    };
  }

  setUavOrbitState({ paused, dir } = {}) {
    if (!this.uavOrbit) return;
    if (typeof paused === 'boolean') this.uavOrbit.paused = paused;
    if (typeof dir === 'number') this.uavOrbit.dir = dir;
  }

  stopUavOrbit() {
    this.uavOrbit = null;
    this.controls.target.set(0, 0, 0);
  }

  _animate() {
    if (!this.running) return;
    requestAnimationFrame(() => this._animate());

    const nowMs = performance.now();
    this.earthUniforms.uTime.value = this.clock.getElapsedTime();

    if (this.uavOrbit) {
      const u = this.uavOrbit;
      const dt = Math.min(0.1, (nowMs - u.lastFrameMs) / 1000);
      u.lastFrameMs = nowMs;
      if (!u.paused) {
        u.angleRad = (u.angleRad + dt * 0.22 * u.dir) % (Math.PI * 2);
      }

      // Low-altitude oblique Predator orbit around target normal
      const standOff = 0.26;
      const altitude = 0.28;
      const offset = new THREE.Vector3()
        .addScaledVector(u.east, Math.cos(u.angleRad) * standOff)
        .addScaledVector(u.north, Math.sin(u.angleRad) * standOff)
        .addScaledVector(u.normal, altitude);

      this.camera.position.copy(u.targetVec).add(offset);
      this.controls.target.copy(u.targetVec);

      if (u.onTelemetry) {
        const headingDeg = (((u.angleRad * 180) / Math.PI + (u.dir > 0 ? 90 : -90)) % 360 + 360) % 360;
        u.onTelemetry({ headingDeg, lat: u.lat, lon: u.lon });
      }
    } else if (this.flyAnim) {
      const elapsed = nowMs - this.flyAnim.startTime;
      const t = Math.min(1, elapsed / this.flyAnim.durationMs);
      const ease = 1 - Math.pow(1 - t, 3);
      const dirA = this.flyAnim.startPos.clone().normalize();
      const dirB = this.flyAnim.endPos.clone().normalize();
      const rA = this.flyAnim.startPos.length();
      const rB = this.flyAnim.endPos.length();
      const r = rA + (rB - rA) * ease;
      const curDir = dirA.lerp(dirB, ease).normalize();
      this.camera.position.copy(curDir.multiplyScalar(r));
      this.camera.lookAt(0, 0, 0);
      if (t >= 1) this.flyAnim = null;
    }

    // Animate live digital backbone data packets, severed link flicker, and outage shockwaves
    const elapsedSec = this.earthUniforms.uTime.value;
    if (this.layers.digitalNet.visible) {
      for (const p of this.digitalPackets) {
        p.t = (p.t + 0.0045 * p.speed * 5.0) % 1;
        const idx = Math.min(p.pts.length - 1, Math.floor(p.t * (p.pts.length - 1)));
        p.mesh.position.copy(p.pts[idx]);
      }
      for (const s of this.severedLines) {
        const freq = s.severity === 'SEVERED' ? 9.0 : 4.0;
        const flicker = 0.25 + 0.75 * Math.abs(Math.sin(elapsedSec * freq + s.phase));
        s.mat.opacity = flicker;
      }
    }
    if (this.layers.ioda.visible) {
      for (const sw of this.outageShockwaves) {
        const wave = 0.2 + 0.8 * Math.abs(Math.sin(elapsedSec * sw.speed + sw.phase));
        sw.line.material.opacity = wave;
      }
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  destroy() {
    this.running = false;
    window.removeEventListener('resize', this._onResize);
    this.renderer.domElement.removeEventListener('pointerdown', this._onPointerDown);
    this.renderer.domElement.removeEventListener('pointerup', this._onPointerUp);
    this.renderer.domElement.removeEventListener('pointermove', this._onPointerMove);
    this.controls.dispose();
    this.renderer.dispose();
  }
}
