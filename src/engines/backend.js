/**
 * RONIN-ISR — Wave 2 FastAPI + DuckDB Backend Client
 * Auto-detects local/remote Wave 2 collector backend; degrades cleanly to
 * static zero-key Wave 1 mode when offline (e.g., GitHub Pages).
 */

const STORAGE_KEY = 'ronin_isr_backend_url';

export function getBackendUrl() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) return saved.replace(/\/$/, '');
  } catch {
    // ignore
  }
  const envUrl = import.meta.env?.VITE_API_BASE;
  if (envUrl) return String(envUrl).replace(/\/$/, '');
  if (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    return 'http://localhost:8000';
  }
  return '';
}

export function setBackendUrl(url) {
  try {
    const clean = String(url || '').trim().replace(/\/$/, '');
    if (clean) localStorage.setItem(STORAGE_KEY, clean);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

async function fetchBackendJson(path, timeoutMs = 4500) {
  const base = getBackendUrl();
  if (!base) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}${path}`, { signal: controller.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function checkBackendHealth() {
  return await fetchBackendJson('/api/health', 2200);
}

export async function fetchWave2Adsb() {
  return await fetchBackendJson('/api/adsb/live', 5000);
}

export async function fetchWave2Ais() {
  return await fetchBackendJson('/api/ais/live', 5000);
}

export async function fetchWave2Firms() {
  return await fetchBackendJson('/api/firms/live', 5000);
}

export async function fetchWave2Ioda() {
  return await fetchBackendJson('/api/ioda/live', 5000);
}

export async function fetchDvrRange() {
  return await fetchBackendJson('/api/dvr/range', 4000);
}

export async function fetchDvrSnapshot(isoTimestamp, windowMinutes = 10) {
  const q = encodeURIComponent(isoTimestamp);
  return await fetchBackendJson(`/api/dvr/snapshot?ts=${q}&window_minutes=${windowMinutes}`, 5000);
}
