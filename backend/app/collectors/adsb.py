"""
RONIN-ISR Wave 2 — Unthrottled ADS-B Collector
Primary: adsb.lol / airplanes.live (100% free, zero-key community ADS-B).
Fallback: OpenSky Network (optional free account credentials).
Analytics:
  - Emergency Squawk detection (7700 / 7600 / 7500)
  - High-Altitude (>43,000 ft) anomaly tagging
  - Loiter / Orbiting detection (cumulative turn >= 270 deg within <= 65 km box)
  - GPS Jamming / Spoofing detection (NIC == 0 or NACp <= 2 degradation)
"""

from __future__ import annotations

import math
from collections import deque
from datetime import datetime, timezone
from typing import Any

import httpx

from ..config import settings

EMERGENCY_SQUAWKS = {
    "7700": "GENERAL EMERGENCY (7700)",
    "7600": "RADIO FAILURE (7600)",
    "7500": "HIJACK / UNLAWFUL INTERFERENCE (7500)",
}


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0088
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = (
        math.sin(dlat / 2) ** 2
        + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(dlon / 2) ** 2
    )
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def _angle_diff_deg(a: float, b: float) -> float:
    d = (b - a + 180.0) % 360.0 - 180.0
    return abs(d)


class AdsbCollector:
    def __init__(self) -> None:
        self.history: dict[str, deque[tuple[float, float, float, float]]] = {}
        self.latest: list[dict[str, Any]] = []
        self.gps_jam_zones: list[dict[str, Any]] = []
        self.source: str = "INIT"
        self.last_sync: str | None = None

    def _update_track_and_detect_loiter(
        self, icao: str, lat: float, lon: float, heading: float, alt_ft: int
    ) -> bool:
        now = datetime.now(timezone.utc).timestamp()
        q = self.history.setdefault(icao, deque(maxlen=24))
        q.append((now, lat, lon, heading))

        # Prune points older than 20 minutes
        while q and now - q[0][0] > 1200:
            q.popleft()

        if len(q) < 4 or alt_ft < 1500:
            return False

        # Compute cumulative heading turn & max spatial spread
        total_turn = 0.0
        for i in range(1, len(q)):
            total_turn += _angle_diff_deg(q[i - 1][3], q[i][3])

        lats = [p[1] for p in q]
        lons = [p[2] for p in q]
        span_km = _haversine_km(min(lats), min(lons), max(lats), max(lons))

        return total_turn >= 270.0 and span_km <= 65.0

    def _parse_adsb_v2(self, ac_list: list[dict[str, Any]]) -> list[dict[str, Any]]:
        parsed: list[dict[str, Any]] = []
        for a in ac_list:
            lat = a.get("lat")
            lon = a.get("lon")
            if lat is None or lon is None:
                continue
            alt_raw = a.get("alt_baro", a.get("alt_geom", 0))
            if alt_raw == "ground":
                continue
            try:
                alt_ft = int(float(alt_raw or 0))
            except (ValueError, TypeError):
                alt_ft = 0

            icao = str(a.get("hex", "")).lower().strip()
            if not icao:
                continue
            callsign = str(a.get("flight") or icao).strip()
            speed_kts = int(float(a.get("gs") or 0))
            heading = float(a.get("track") or 0.0)
            squawk = str(a.get("squawk") or "").strip()
            nic = a.get("nic")
            nac_p = a.get("nac_p")

            anomalies: list[str] = []
            is_emergency = squawk in EMERGENCY_SQUAWKS
            if is_emergency:
                anomalies.append(EMERGENCY_SQUAWKS[squawk])

            is_high_alt = alt_ft > 43000
            if is_high_alt:
                anomalies.append(f"HIGH-ALT >43k FT ({alt_ft:,} ft)")

            is_gps_jammed = (nic is not None and int(nic) == 0) or (
                nac_p is not None and int(nac_p) <= 2
            )
            if is_gps_jammed:
                anomalies.append(f"GNSS DEGRADED (NIC={nic}, NACp={nac_p})")

            is_loitering = self._update_track_and_detect_loiter(
                icao, float(lat), float(lon), heading, alt_ft
            )
            if is_loitering:
                anomalies.append("LOITER / ORBITING PATTERN")

            parsed.append(
                {
                    "id": icao,
                    "icao24": icao,
                    "callsign": callsign,
                    "originCountry": str(a.get("r") or a.get("t") or "ADS-B"),
                    "lat": float(lat),
                    "lon": float(lon),
                    "altFt": alt_ft,
                    "speedKts": speed_kts,
                    "headingDeg": heading,
                    "squawk": squawk,
                    "nic": nic,
                    "nacP": nac_p,
                    "isEmergency": is_emergency,
                    "isHighAlt": is_high_alt,
                    "isLoitering": is_loitering,
                    "isGpsJammed": is_gps_jammed,
                    "isAnomaly": len(anomalies) > 0,
                    "anomalies": anomalies,
                }
            )
        return parsed

    def _compute_gps_jam_zones(self, aircraft: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Cluster GPS-jammed aircraft into 2-degree spatial interference cells."""
        cells: dict[tuple[int, int], list[dict[str, Any]]] = {}
        for ac in aircraft:
            if not ac.get("isGpsJammed"):
                continue
            key = (int(math.floor(ac["lat"] / 2.0) * 2), int(math.floor(ac["lon"] / 2.0) * 2))
            cells.setdefault(key, []).append(ac)

        zones: list[dict[str, Any]] = []
        for (lat_bin, lon_bin), items in cells.items():
            if len(items) < 2:
                continue
            avg_lat = sum(x["lat"] for x in items) / len(items)
            avg_lon = sum(x["lon"] for x in items) / len(items)
            zones.append(
                {
                    "id": f"jam-{lat_bin}-{lon_bin}",
                    "lat": round(avg_lat, 3),
                    "lon": round(avg_lon, 3),
                    "affectedCount": len(items),
                    "radiusKm": min(220, 75 + len(items) * 18),
                    "severity": "HIGH" if len(items) >= 5 else "ELEVATED",
                }
            )
        return zones

    async def poll(self) -> list[dict[str, Any]]:
        endpoints = [
            ("ADSB.LOL MIL", "https://api.adsb.lol/v2/mil"),
            ("AIRPLANES.LIVE MIL", "https://api.airplanes.live/v2/mil"),
            ("ADSB.LOL SQUAWK 7700", "https://api.adsb.lol/v2/sqk/7700"),
            ("ADSB.LOL EAST-MED", "https://api.adsb.lol/v2/lat/34.5/lon/33.0/dist/250"),
            ("ADSB.LOL BALTIC", "https://api.adsb.lol/v2/lat/56.5/lon/20.0/dist/250"),
            ("ADSB.LOL TAIWAN", "https://api.adsb.lol/v2/lat/24.5/lon/120.5/dist/250"),
        ]

        by_icao: dict[str, dict[str, Any]] = {}
        sources_ok: list[str] = []

        async with httpx.AsyncClient(timeout=10.0) as client:
            for label, url in endpoints:
                try:
                    resp = await client.get(url)
                    if resp.status_code != 200:
                        continue
                    data = resp.json()
                    ac_raw = data.get("ac", [])
                    if isinstance(ac_raw, list) and ac_raw:
                        sources_ok.append(label)
                        for item in self._parse_adsb_v2(ac_raw):
                            by_icao[item["icao24"]] = item
                except Exception:
                    continue

            # Fallback to OpenSky if community endpoints returned nothing
            if not by_icao:
                try:
                    auth = (
                        (settings.opensky_username, settings.opensky_password)
                        if settings.opensky_username and settings.opensky_password
                        else None
                    )
                    resp = await client.get("https://opensky-network.org/api/states/all", auth=auth)
                    if resp.status_code == 200:
                        states = resp.json().get("states") or []
                        sources_ok.append("OPENSKY")
                        for s in states[:400]:
                            if s[5] is None or s[6] is None or s[8]:
                                continue
                            icao = str(s[0]).lower()
                            alt_ft = int((s[7] or s[13] or 0) * 3.28084)
                            squawk = str(s[14] or "").strip()
                            anomalies = []
                            if squawk in EMERGENCY_SQUAWKS:
                                anomalies.append(EMERGENCY_SQUAWKS[squawk])
                            if alt_ft > 43000:
                                anomalies.append(f"HIGH-ALT >43k FT ({alt_ft:,} ft)")
                            by_icao[icao] = {
                                "id": icao,
                                "icao24": icao,
                                "callsign": str(s[1] or icao).strip(),
                                "originCountry": str(s[2] or "OpenSky"),
                                "lat": float(s[6]),
                                "lon": float(s[5]),
                                "altFt": alt_ft,
                                "speedKts": int((s[9] or 0) * 1.94384),
                                "headingDeg": float(s[10] or 0.0),
                                "squawk": squawk,
                                "nic": None,
                                "nacP": None,
                                "isEmergency": squawk in EMERGENCY_SQUAWKS,
                                "isHighAlt": alt_ft > 43000,
                                "isLoitering": False,
                                "isGpsJammed": False,
                                "isAnomaly": len(anomalies) > 0,
                                "anomalies": anomalies,
                            }
                except Exception:
                    pass

        self.latest = list(by_icao.values())[:650]
        self.gps_jam_zones = self._compute_gps_jam_zones(self.latest)
        self.source = ", ".join(sources_ok[:3]) if sources_ok else "OFFLINE"
        self.last_sync = datetime.now(timezone.utc).isoformat()
        return self.latest
