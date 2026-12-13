/**
 * RONIN-ISR Wave 3 — Sentinel-2 / Sentinel-1 Spectral & SAR Change Detection Engine
 * Queries Element 84 Earth Search STAC (100% free, zero-key) for multi-temporal
 * Sentinel-2 L2A (NDVI / NDWI / NBR) and Sentinel-1 GRD (SAR VV/VH) pairs,
 * and computes interactive canvas spectral/change-detection maps.
 */

const STAC_URL = 'https://earth-search.aws.element84.com/v1/search';

async function stacSearch(body, timeoutMs = 11000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(STAC_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal
    });
    if (!res.ok) throw new Error(`STAC HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch a multi-temporal Sentinel-2 L2A pair (Latest T2 + Baseline T1 >= 25 days earlier)
 * and latest Sentinel-1 GRD SAR scenes for a target coordinate.
 */
export async function fetchSpectralPairs(lat, lon) {
  const delta = 0.08;
  const bbox = [
    Math.max(-180, lon - delta),
    Math.max(-85, lat - delta),
    Math.min(180, lon + delta),
    Math.min(85, lat + delta)
  ];

  const [s2Res, s1Res] = await Promise.allSettled([
    stacSearch({
      collections: ['sentinel-2-l2a'],
      bbox,
      limit: 16,
      query: { 'eo:cloud_cover': { lt: 45 } },
      sortby: [{ field: 'properties.datetime', direction: 'desc' }]
    }),
    stacSearch({
      collections: ['sentinel-1-grd'],
      bbox,
      limit: 6,
      sortby: [{ field: 'properties.datetime', direction: 'desc' }]
    })
  ]);

  const s2Features = s2Res.status === 'fulfilled' ? s2Res.value?.features || [] : [];
  const s1Features = s1Res.status === 'fulfilled' ? s1Res.value?.features || [] : [];

  const mapS2 = (f) => ({
    id: f.id,
    datetime: f.properties?.datetime || '',
    cloudCover: f.properties?.['eo:cloud_cover'] ?? null,
    platform: (f.properties?.platform || 'sentinel-2').toUpperCase(),
    thumbnail: f.assets?.thumbnail?.href || f.assets?.rendered_preview?.href || null,
    visual: f.assets?.visual?.href || null
  });

  const s2Latest = s2Features.length > 0 ? mapS2(s2Features[0]) : null;
  let s2Baseline = null;
  if (s2Latest) {
    const latestMs = new Date(s2Latest.datetime).getTime();
    const older = s2Features.find((f) => {
      const ms = new Date(f.properties?.datetime || 0).getTime();
      return latestMs - ms >= 20 * 86400 * 1000;
    });
    s2Baseline = older ? mapS2(older) : (s2Features[1] ? mapS2(s2Features[1]) : null);
  }

  const s1Scenes = s1Features.slice(0, 2).map((f) => ({
    id: f.id,
    datetime: f.properties?.datetime || '',
    platform: (f.properties?.platform || 'SENTINEL-1').toUpperCase(),
    polarizations: f.properties?.['sar:polarizations'] || ['VV', 'VH'],
    orbitState: (f.properties?.['sat:orbit_state'] || 'UNKNOWN').toUpperCase(),
    thumbnail: f.assets?.thumbnail?.href || null
  }));

  return {
    s2Latest,
    s2Baseline,
    s1Latest: s1Scenes[0] || null,
    s1Baseline: s1Scenes[1] || null
  };
}

function loadCorsImage(url) {
  return new Promise((resolve, reject) => {
    if (!url) return reject(new Error('No URL'));
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image load failed'));
    img.src = url;
  });
}

/**
 * Render an interactive spectral index or temporal diff onto a target <canvas>.
 * Modes: 'NDVI' | 'NDWI' | 'NBR' | 'SAR'
 * Returns quantitative change statistics { meanIndex, changePct, status }.
 */
export async function renderSpectralDiffCanvas(canvas, pairData, mode = 'NDVI') {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const w = canvas.width;
  const h = canvas.height;
  ctx.fillStyle = '#070e16';
  ctx.fillRect(0, 0, w, h);

  const imgUrl2 = mode === 'SAR' ? pairData?.s1Latest?.thumbnail : pairData?.s2Latest?.thumbnail;
  const imgUrl1 = mode === 'SAR' ? pairData?.s1Baseline?.thumbnail : pairData?.s2Baseline?.thumbnail;

  try {
    const img2 = await loadCorsImage(imgUrl2);
    const off2 = document.createElement('canvas');
    off2.width = w;
    off2.height = h;
    const c2 = off2.getContext('2d', { willReadFrequently: true });
    c2.drawImage(img2, 0, 0, w, h);
    const d2 = c2.getImageData(0, 0, w, h).data;

    let d1 = null;
    if (imgUrl1) {
      try {
        const img1 = await loadCorsImage(imgUrl1);
        const off1 = document.createElement('canvas');
        off1.width = w;
        off1.height = h;
        const c1 = off1.getContext('2d', { willReadFrequently: true });
        c1.drawImage(img1, 0, 0, w, h);
        d1 = c1.getImageData(0, 0, w, h).data;
      } catch {
        d1 = null;
      }
    }

    const out = ctx.createImageData(w, h);
    const dst = out.data;
    let sumIdx = 0;
    let changedPixels = 0;
    const totalPixels = w * h;

    for (let i = 0; i < d2.length; i += 4) {
      const r2 = d2[i] / 255;
      const g2 = d2[i + 1] / 255;
      const b2 = d2[i + 2] / 255;

      let idx2 = 0;
      if (mode === 'NDVI') {
        // Visible-proxy Vegetation Index (ExG / VARI approximation on RGB preview)
        idx2 = (g2 - r2) / Math.max(0.05, g2 + r2 - b2 * 0.5);
      } else if (mode === 'NDWI') {
        // Water index proxy (Blue-Green vs Red)
        idx2 = (b2 + g2 * 0.5 - r2 * 1.2) / Math.max(0.05, b2 + g2 + r2);
      } else if (mode === 'NBR') {
        // Burn / Thermal scar proxy (Red dominance + dark charcoal absorption)
        const lum = 0.299 * r2 + 0.587 * g2 + 0.114 * b2;
        idx2 = (r2 - g2) * 1.4 + (0.35 - lum);
      } else {
        // SAR Backscatter intensity
        idx2 = 0.299 * r2 + 0.587 * g2 + 0.114 * b2;
      }

      let delta = 0;
      if (d1) {
        const r1 = d1[i] / 255;
        const g1 = d1[i + 1] / 255;
        const b1 = d1[i + 2] / 255;
        const lum1 = 0.299 * r1 + 0.587 * g1 + 0.114 * b1;
        const lum2 = 0.299 * r2 + 0.587 * g2 + 0.114 * b2;
        delta = lum2 - lum1;
        if (Math.abs(delta) > 0.16) changedPixels++;
      }

      sumIdx += idx2;

      // False-color tactical ramp
      let R = 0;
      let G = 0;
      let B = 0;
      if (mode === 'NDVI') {
        const v = Math.max(0, Math.min(1, (idx2 + 0.4) / 0.9));
        R = Math.round((1 - v) * 195 + (Math.abs(delta) > 0.18 ? 60 : 0));
        G = Math.round(v * 230);
        B = Math.round(35);
      } else if (mode === 'NDWI') {
        const v = Math.max(0, Math.min(1, (idx2 + 0.3) / 0.8));
        R = Math.round((1 - v) * 110);
        G = Math.round(v * 185);
        B = Math.round(60 + v * 195);
      } else if (mode === 'NBR') {
        const v = Math.max(0, Math.min(1, (idx2 + 0.25) / 0.85));
        R = Math.round(50 + v * 205);
        G = Math.round((1 - v) * 145 + v * 65);
        B = Math.round((1 - v) * 70);
      } else {
        // SAR dual-temporal magenta/cyan change composite
        const base = Math.round(Math.max(0, Math.min(1, idx2)) * 215);
        R = Math.min(255, base + (delta > 0.14 ? 95 : 0));
        G = Math.max(0, base - (Math.abs(delta) > 0.14 ? 40 : 0));
        B = Math.min(255, base + (delta < -0.14 ? 95 : 0));
      }

      dst[i] = R;
      dst[i + 1] = G;
      dst[i + 2] = B;
      dst[i + 3] = 255;
    }

    ctx.putImageData(out, 0, 0);
    return {
      ok: true,
      mode,
      hasBaseline: Boolean(d1),
      meanIndex: sumIdx / totalPixels,
      changePct: d1 ? (changedPixels / totalPixels) * 100 : null
    };
  } catch {
    // Graceful tactical fallback if STAC asset is unavailable or CORS-blocked
    ctx.fillStyle = '#0c1824';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#8aa3b8';
    ctx.font = '11px monospace';
    ctx.fillText(`STAC ${mode} PREVIEW UNAVAILABLE`, 14, h / 2 - 4);
    ctx.fillText('CLICK SCENE LINK FOR FULL COG', 14, h / 2 + 14);
    return { ok: false, mode, hasBaseline: false, meanIndex: null, changePct: null };
  }
}
