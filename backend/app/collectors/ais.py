"""
RONIN-ISR Wave 2 — AISStream.io Free WebSocket Maritime Collector & Dark-Vessel Detector
Requires free AISSTREAM_API_KEY (https://aisstream.io/ via GitHub login).
Detects:
  - AIS Dark-Vessel Gaps (reappearance after >3h silence with >35 km displacement)
  - AIS Position / Speed Spoofing (>48 kts reported by non-HSC vessel)
"""

from __future__ import annotations

import asyncio
import json
import math
from datetime import datetime, timezone
from typing import Any

import websockets

from ..config import settings


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0088
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = (
        math.sin(dlat / 2) ** 2
        + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(dlon / 2) ** 2
    )
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


class AisCollector:
    def __init__(self) -> None:
        self.vessels: dict[str, dict[str, Any]] = {}
        self.status: str = "AWAITING_FREE_KEY" if not settings.aisstream_api_key else "CONNECTING"
        self.last_sync: str | None = None
        self._pending_batch: list[dict[str, Any]] = []

    def pop_pending_batch(self) -> list[dict[str, Any]]:
        batch = self._pending_batch[:400]
        self._pending_batch = self._pending_batch[400:]
        return batch

    def get_live(self, limit: int = 350) -> list[dict[str, Any]]:
        items = list(self.vessels.values())
        items.sort(key=lambda v: (0 if v.get("isDarkVessel") else 1, -v.get("tsEpoch", 0)))
        return items[:limit]

    async def run_forever(self) -> None:
        if not settings.aisstream_api_key:
            self.status = "AWAITING_FREE_KEY"
            return

        subscribe_msg = {
            "APIKey": settings.aisstream_api_key,
            # Global maritime coverage bounding box
            "BoundingBoxes": [[[-85, -180], [85, 180]]],
            "FilterMessageTypes": ["PositionReport"],
        }

        while True:
            try:
                self.status = "CONNECTING"
                async with websockets.connect(
                    "wss://stream.aisstream.io/v0/stream", ping_interval=20, ping_timeout=20
                ) as ws:
                    await ws.send(json.dumps(subscribe_msg))
                    self.status = "LIVE_WEBSOCKET"
                    async for raw in ws:
                        self._ingest_message(raw)
            except asyncio.CancelledError:
                raise
            except Exception:
                self.status = "RECONNECTING"
                await asyncio.sleep(10)

    def _ingest_message(self, raw: str) -> None:
        try:
            msg = json.loads(raw)
            meta = msg.get("MetaData") or {}
            pos = (msg.get("Message") or {}).get("PositionReport") or {}
            mmsi = str(meta.get("MMSI") or pos.get("UserID") or "").strip()
            lat = meta.get("latitude", pos.get("Latitude"))
            lon = meta.get("longitude", pos.get("Longitude"))
            if not mmsi or lat is None or lon is None:
                return
            lat = float(lat)
            lon = float(lon)
            if abs(lat) > 90 or abs(lon) > 180:
                return

            now_epoch = datetime.now(timezone.utc).timestamp()
            sog = float(pos.get("Sog") or 0.0)
            cog = float(pos.get("Cog") or 0.0)
            name = str(meta.get("ShipName") or f"MMSI {mmsi}").strip()

            is_dark = False
            dark_reason = ""
            prev = self.vessels.get(mmsi)
            if prev:
                dt_hours = (now_epoch - prev["tsEpoch"]) / 3600.0
                dist_km = _haversine_km(prev["lat"], prev["lon"], lat, lon)
                if dt_hours >= 3.0 and dist_km >= 35.0:
                    is_dark = True
                    dark_reason = f"AIS GAP {dt_hours:.1f}h / {dist_km:.0f}km JUMP"

            if sog > 48.0 and sog < 102.0:
                is_dark = True
                dark_reason = f"SPEED SPOOF ({sog:.1f} kts)"

            record = {
                "mmsi": mmsi,
                "name": name,
                "shipType": "VESSEL",
                "lat": lat,
                "lon": lon,
                "sog": sog,
                "cog": cog,
                "isDarkVessel": is_dark,
                "darkReason": dark_reason,
                "tsEpoch": now_epoch,
            }
            self.vessels[mmsi] = record
            self._pending_batch.append(record)
            self.last_sync = datetime.now(timezone.utc).isoformat()

            # Keep in-memory dictionary bounded
            if len(self.vessels) > 1800:
                oldest = sorted(self.vessels.items(), key=lambda kv: kv[1]["tsEpoch"])[:400]
                for k, _ in oldest:
                    self.vessels.pop(k, None)
        except Exception:
            return
