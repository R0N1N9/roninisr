/**
 * RONIN-ISR — Predator MQ-9A Reaper MTS-B White-Hot / Black-Hot Thermal ISR HUD
 * Renders an authentic electro-optical/infrared targeting gimbal overlay with
 * live rotating heading azimuth, slant range, polarity switch (WHOT/BHOT),
 * orbit direction/hold controls, and 1-click 3D Orbit <-> Close-Up FLIR switch.
 */

import { formatCoord } from '../engines/geodesic.js';

export class UavHud {
  constructor(rootEl, callbacks = {}) {
    this.rootEl = rootEl;
    this.callbacks = callbacks;
    this.active = false;
    this.polarity = 'WHOT'; // 'WHOT' | 'BHOT'
    this.paused = false;
    this.dir = 1; // 1 = CW, -1 = CCW
    this.viewMode = 'CLOSEUP'; // 'CLOSEUP' | '3D'
    this.headingDeg = 0;
    this.target = { lat: 35.6762, lon: 139.6503 };
    this._renderSkeleton();
  }

  _renderSkeleton() {
    this.rootEl.innerHTML = `
      <div class="uav-vignette" aria-hidden="true"></div>

      <!-- Top Rotating Heading Tape -->
      <div class="uav-compass mono">
        <div class="uav-compass-caret">▼</div>
        <div id="uav-hdg-val" class="uav-hdg-box">000°</div>
        <div id="uav-hdg-tape" class="uav-hdg-tape">N ··· 030 ··· 060 ··· E</div>
      </div>

      <!-- Center MTS-B Gimbal Crosshair & Laser Designator Box -->
      <div class="uav-reticle" aria-hidden="true">
        <div class="uav-cross-h"></div>
        <div class="uav-cross-v"></div>
        <div class="uav-lock-box"></div>
        <div class="uav-lrf-tag mono">LRF 1064nm // LOCK</div>
      </div>

      <!-- Left Airframe Telemetry -->
      <div class="uav-telemetry-left mono">
        <div><strong>MQ-9A REAPER</strong> // REAPER-07</div>
        <div>ALT: <span id="uav-alt">24,500</span> FT MSL</div>
        <div>IAS: <span>135</span> KTS · GS: <span>142</span> KTS</div>
        <div>GIMBAL DEP: <span id="uav-dep">-38.4°</span></div>
        <div>ORBIT: <span id="uav-orbit-state">LOITER CW</span></div>
      </div>

      <!-- Right Sensor & Target Telemetry -->
      <div class="uav-telemetry-right mono">
        <div>SENSOR: <strong id="uav-sensor-pol">MTS-B IR // WHOT</strong></div>
        <div>SLANT RNG: <span id="uav-rng">4.82</span> NM</div>
        <div>TGT: <span id="uav-tgt-coords">--</span></div>
        <div>UTC: <span id="uav-zulu">--:--:--Z</span></div>
      </div>

      <!-- Interactive Predator Control Strip -->
      <div class="uav-control-bar">
        <button id="uav-btn-pol" class="uav-btn active" title="Toggle White-Hot / Black-Hot Thermal Polarity">WHOT</button>
        <button id="uav-btn-hold" class="uav-btn" title="Hold / Resume Loiter Orbit">HOLD ORBIT</button>
        <button id="uav-btn-dir" class="uav-btn" title="Reverse Orbit Direction">CW ↻</button>
        <button id="uav-btn-view" class="uav-btn" title="Switch between Close-Up Thermal Satellite and 3D Orbital Thermal">3D ORBIT</button>
        <button id="uav-btn-exit" class="uav-btn uav-btn-exit" title="Exit Predator UAV Mode (Esc)">EXIT UAV</button>
      </div>
    `;

    this.rootEl.querySelector('#uav-btn-pol')?.addEventListener('click', () => {
      this.polarity = this.polarity === 'WHOT' ? 'BHOT' : 'WHOT';
      this._syncControls();
      this.callbacks.onPolarityChange?.(this.polarity);
    });

    this.rootEl.querySelector('#uav-btn-hold')?.addEventListener('click', () => {
      this.paused = !this.paused;
      this._syncControls();
      this.callbacks.onOrbitStateChange?.({ paused: this.paused, dir: this.dir });
    });

    this.rootEl.querySelector('#uav-btn-dir')?.addEventListener('click', () => {
      this.dir = this.dir === 1 ? -1 : 1;
      this._syncControls();
      this.callbacks.onOrbitStateChange?.({ paused: this.paused, dir: this.dir });
    });

    this.rootEl.querySelector('#uav-btn-view')?.addEventListener('click', () => {
      this.viewMode = this.viewMode === 'CLOSEUP' ? '3D' : 'CLOSEUP';
      this._syncControls();
      this.callbacks.onSwitchView?.(this.viewMode);
    });

    this.rootEl.querySelector('#uav-btn-exit')?.addEventListener('click', () => {
      this.callbacks.onExit?.();
    });
  }

  _syncControls() {
    const polBtn = this.rootEl.querySelector('#uav-btn-pol');
    const holdBtn = this.rootEl.querySelector('#uav-btn-hold');
    const dirBtn = this.rootEl.querySelector('#uav-btn-dir');
    const viewBtn = this.rootEl.querySelector('#uav-btn-view');
    const sensorEl = this.rootEl.querySelector('#uav-sensor-pol');
    const orbitEl = this.rootEl.querySelector('#uav-orbit-state');

    if (polBtn) polBtn.textContent = this.polarity;
    if (sensorEl) sensorEl.textContent = `MTS-B IR // ${this.polarity}`;
    if (holdBtn) {
      holdBtn.textContent = this.paused ? 'RESUME ORBIT' : 'HOLD ORBIT';
      holdBtn.classList.toggle('active', this.paused);
    }
    if (dirBtn) dirBtn.textContent = this.dir === 1 ? 'CW ↻' : 'CCW ↺';
    if (orbitEl) orbitEl.textContent = this.paused ? 'HOLD POSITION' : this.dir === 1 ? 'LOITER CW' : 'LOITER CCW';
    if (viewBtn) viewBtn.textContent = this.viewMode === 'CLOSEUP' ? '3D ORBIT' : 'CLOSE-UP FLIR';
  }

  show({ lat, lon, viewMode = 'CLOSEUP' } = {}) {
    this.active = true;
    this.paused = false;
    this.viewMode = viewMode;
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      this.target = { lat, lon };
    }
    this._syncControls();
    this.updateTelemetry({ headingDeg: this.headingDeg, lat: this.target.lat, lon: this.target.lon });
    this.rootEl.classList.add('active');
  }

  hide() {
    this.active = false;
    this.rootEl.classList.remove('active');
  }

  updateTelemetry({ headingDeg, lat, lon }) {
    if (!this.active) return;
    if (Number.isFinite(headingDeg)) this.headingDeg = headingDeg;
    if (Number.isFinite(lat) && Number.isFinite(lon)) this.target = { lat, lon };

    const hdg = Math.round(((this.headingDeg % 360) + 360) % 360);
    const hdgStr = String(hdg).padStart(3, '0') + '°';
    const hdgEl = this.rootEl.querySelector('#uav-hdg-val');
    if (hdgEl) hdgEl.textContent = hdgStr;

    const tapeEl = this.rootEl.querySelector('#uav-hdg-tape');
    if (tapeEl) {
      const card = (d) => {
        const n = ((Math.round(d) % 360) + 360) % 360;
        if (n === 0) return 'N';
        if (n === 90) return 'E';
        if (n === 180) return 'S';
        if (n === 270) return 'W';
        return String(n).padStart(3, '0');
      };
      tapeEl.textContent = `${card(hdg - 30)} ·· ${card(hdg - 15)} ·· [${hdgStr}] ·· ${card(hdg + 15)} ·· ${card(hdg + 30)}`;
    }

    const tgtEl = this.rootEl.querySelector('#uav-tgt-coords');
    if (tgtEl) tgtEl.textContent = formatCoord(this.target.lat, this.target.lon, 4);

    const zuluEl = this.rootEl.querySelector('#uav-zulu');
    if (zuluEl) zuluEl.textContent = new Date().toISOString().slice(11, 19) + 'Z';

    // Subtle realistic micro-variation in slant range & gimbal depression
    const rad = (this.headingDeg * Math.PI) / 180;
    const rngEl = this.rootEl.querySelector('#uav-rng');
    if (rngEl) rngEl.textContent = (4.82 + Math.sin(rad) * 0.14).toFixed(2);
    const depEl = this.rootEl.querySelector('#uav-dep');
    if (depEl) depEl.textContent = (-38.4 + Math.cos(rad) * 1.1).toFixed(1) + '°';
  }
}
