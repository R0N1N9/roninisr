"""
RONIN-ISR Wave 2 — NASA FIRMS Thermal Hotspots Collector
Uses free FIRMS_MAP_KEY API when set, or falls back automatically to NASA FIRMS
open 24h Suomi-NPP VIIRS global public CSV (zero-key).
"""

from __future__ import annotations

import csv
import io
from datetime import datetime, timezone
from typing import Any

import httpx

from ..config import settings


class FirmsCollector:
    def __init__(self) -> None:
        self.latest: list[dict[str, Any]] = []
        self.source: str = "INIT"
        self.last_sync: str | None = None

    async def poll(self, max_points: int = 380) -> list[dict[str, Any]]:
        if settings.firms_map_key:
            url = f"https://firms.modaps.eosdis.nasa.gov/api/area/csv/{settings.firms_map_key}/VIIRS_SNPP_NRT/world/1"
            src_label = "NASA FIRMS API (FREE MAP_KEY)"
        else:
            url = "https://firms.modaps.eosdis.nasa.gov/data/active_fire/suomi-npp-viirs-c2/csv/SUOMI_VIIRS_C2_Global_24h.csv"
            src_label = "NASA FIRMS PUBLIC 24H CSV"

        hotspots: list[dict[str, Any]] = []
        try:
            async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
                resp = await client.get(url)
                resp.raise_for_status()
                reader = csv.DictReader(io.StringIO(resp.text))
                for idx, row in enumerate(reader):
                    try:
                        lat = float(row.get("latitude", ""))
                        lon = float(row.get("longitude", ""))
                        frp = float(row.get("frp") or 0.0)
                        bright = float(row.get("bright_ti4") or row.get("brightness") or 0.0)
                    except (ValueError, TypeError):
                        continue

                    # Keep high-energy thermal signatures (FRP >= 22 MW)
                    if frp < 22.0:
                        continue

                    acq = f"{row.get('acq_date', '')} {row.get('acq_time', '')}".strip()
                    hotspots.append(
                        {
                            "id": f"firms-{idx}-{round(lat,2)}-{round(lon,2)}",
                            "lat": lat,
                            "lon": lon,
                            "brightness": bright,
                            "frp": frp,
                            "confidence": str(row.get("confidence", "n")),
                            "satellite": str(row.get("satellite", "VIIRS")),
                            "acqDatetime": acq,
                        }
                    )

            hotspots.sort(key=lambda h: -h["frp"])
            self.latest = hotspots[:max_points]
            self.source = src_label
            self.last_sync = datetime.now(timezone.utc).isoformat()
        except Exception:
            self.source = "OFFLINE"

        return self.latest
