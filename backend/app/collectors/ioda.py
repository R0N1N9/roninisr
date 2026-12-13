"""
RONIN-ISR Wave 2 — Georgia Tech IODA v2 Internet Outage Collector (100% free, zero-key).
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

import httpx

# Representative country ISO-2 centroids for mapping IODA alerts onto the 3D globe
COUNTRY_CENTROIDS: dict[str, tuple[float, float]] = {
    "US": (39.8, -98.6), "GB": (54.0, -2.5), "DE": (51.2, 10.4), "FR": (46.2, 2.2),
    "UA": (48.4, 31.2), "RU": (61.5, 105.3), "CN": (35.9, 104.2), "TW": (23.7, 121.0),
    "JP": (36.2, 138.3), "KR": (35.9, 127.8), "IN": (20.6, 78.9), "PK": (30.4, 69.3),
    "IR": (32.4, 53.7), "IQ": (33.2, 43.7), "SY": (34.8, 39.0), "YE": (15.6, 48.5),
    "IL": (31.0, 34.9), "EG": (26.8, 30.8), "SD": (12.9, 30.2), "ET": (9.1, 40.5),
    "NG": (9.1, 8.7), "ZA": (-30.6, 22.9), "BR": (-14.2, -51.9), "AR": (-38.4, -63.6),
    "VE": (6.4, -66.6), "MX": (23.6, -102.6), "CA": (56.1, -106.3), "AU": (-25.3, 133.8),
    "ID": (-0.8, 113.9), "PH": (12.9, 121.8), "MM": (21.9, 95.9), "TR": (38.9, 35.2),
    "PL": (51.9, 19.1), "NO": (60.5, 8.5), "SE": (60.1, 18.6), "FI": (61.9, 25.7),
    "SA": (23.9, 45.1), "AE": (23.4, 53.8), "CU": (21.5, -77.8), "KP": (40.3, 127.5),
}


class IodaCollector:
    def __init__(self) -> None:
        self.latest: list[dict[str, Any]] = []
        self.source: str = "INIT"
        self.last_sync: str | None = None

    async def poll(self) -> list[dict[str, Any]]:
        now = datetime.now(timezone.utc)
        start_ts = int((now - timedelta(hours=24)).timestamp())
        end_ts = int(now.timestamp())
        url = f"https://api.ioda.inetintel.cc.gatech.edu/v2/outages/alerts?from={start_ts}&until={end_ts}&limit=60"

        outages: list[dict[str, Any]] = []
        try:
            async with httpx.AsyncClient(timeout=12.0) as client:
                resp = await client.get(url)
                resp.raise_for_status()
                payload = resp.json()
                rows = payload.get("data") or []
                for idx, row in enumerate(rows):
                    entity = row.get("entity") or {}
                    code = str(entity.get("code") or "").upper()
                    name = str(entity.get("name") or code or "Unknown Network")
                    etype = str(entity.get("type") or "country")
                    centroid = COUNTRY_CENTROIDS.get(code[:2])
                    if not centroid:
                        continue
                    outages.append(
                        {
                            "id": f"ioda-{code}-{row.get('time', idx)}",
                            "entityType": etype,
                            "entityCode": code,
                            "entityName": name,
                            "datasource": str(row.get("datasource") or "bgp"),
                            "level": str(row.get("level") or "warning"),
                            "score": float(row.get("value") or 0.0),
                            "lat": centroid[0],
                            "lon": centroid[1],
                        }
                    )
            self.latest = outages[:50]
            self.source = "GEORGIA TECH IODA V2"
            self.last_sync = now.isoformat()
        except Exception:
            self.source = "OFFLINE"

        return self.latest
