"""
RONIN-ISR Wave 2 — FastAPI + DuckDB Multi-Domain Collector & 72h Global DVR Backend
"""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from .collectors.adsb import AdsbCollector
from .collectors.ais import AisCollector
from .collectors.firms import FirmsCollector
from .collectors.ioda import IodaCollector
from .config import settings
from .db import DuckDBStore

store = DuckDBStore()
adsb_collector = AdsbCollector()
ais_collector = AisCollector()
firms_collector = FirmsCollector()
ioda_collector = IodaCollector()


async def _poll_loop(coro_fn, interval_sec: int, insert_fn) -> None:
    while True:
        try:
            rows = await coro_fn()
            if rows:
                insert_fn(rows)
        except asyncio.CancelledError:
            raise
        except Exception:
            pass
        await asyncio.sleep(interval_sec)


async def _ais_flush_and_prune_loop() -> None:
    tick = 0
    while True:
        try:
            batch = ais_collector.pop_pending_batch()
            if batch:
                store.insert_ais(batch)
            tick += 1
            if tick % 20 == 0:
                store.prune_old_records()
        except asyncio.CancelledError:
            raise
        except Exception:
            pass
        await asyncio.sleep(15)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    tasks = [
        asyncio.create_task(_poll_loop(adsb_collector.poll, settings.ronin_poll_adsb_sec, store.insert_adsb)),
        asyncio.create_task(_poll_loop(firms_collector.poll, settings.ronin_poll_firms_sec, store.insert_firms)),
        asyncio.create_task(_poll_loop(ioda_collector.poll, settings.ronin_poll_ioda_sec, store.insert_ioda)),
        asyncio.create_task(ais_collector.run_forever()),
        asyncio.create_task(_ais_flush_and_prune_loop()),
    ]
    yield
    for t in tasks:
        t.cancel()


app = FastAPI(
    title="RONIN-ISR Wave 2 Collector & 72h DVR API",
    version="2.0.0",
    lifespan=lifespan,
)

origins = [o.strip() for o in settings.ronin_cors_origins.split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins or ["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def get_health() -> dict[str, Any]:
    return {
        "status": "ok",
        "wave": 2,
        "utc": datetime.now(timezone.utc).isoformat(),
        "keys": {
            "aisstream": bool(settings.aisstream_api_key),
            "firms": bool(settings.firms_map_key),
            "opensky": bool(settings.opensky_username and settings.opensky_password),
        },
        "collectors": {
            "adsb": {"source": adsb_collector.source, "count": len(adsb_collector.latest), "jamZones": len(adsb_collector.gps_jam_zones)},
            "ais": {"status": ais_collector.status, "count": len(ais_collector.vessels)},
            "firms": {"source": firms_collector.source, "count": len(firms_collector.latest)},
            "ioda": {"source": ioda_collector.source, "count": len(ioda_collector.latest)},
        },
        "dvr": store.get_dvr_range(),
    }


@app.get("/api/adsb/live")
def get_adsb_live() -> dict[str, Any]:
    ac = adsb_collector.latest
    return {
        "source": adsb_collector.source,
        "lastSync": adsb_collector.last_sync,
        "aircraft": ac,
        "gpsJamZones": adsb_collector.gps_jam_zones,
        "anomalyCount": sum(1 for a in ac if a.get("isAnomaly")),
        "loiterCount": sum(1 for a in ac if a.get("isLoitering")),
        "gpsJamCount": sum(1 for a in ac if a.get("isGpsJammed")),
    }


@app.get("/api/ais/live")
def get_ais_live() -> dict[str, Any]:
    vessels = ais_collector.get_live(350)
    return {
        "status": ais_collector.status,
        "lastSync": ais_collector.last_sync,
        "vessels": vessels,
        "darkVesselCount": sum(1 for v in vessels if v.get("isDarkVessel")),
    }


@app.get("/api/firms/live")
def get_firms_live() -> dict[str, Any]:
    return {
        "source": firms_collector.source,
        "lastSync": firms_collector.last_sync,
        "hotspots": firms_collector.latest,
    }


@app.get("/api/ioda/live")
def get_ioda_live() -> dict[str, Any]:
    return {
        "source": ioda_collector.source,
        "lastSync": ioda_collector.last_sync,
        "outages": ioda_collector.latest,
    }


@app.get("/api/dvr/range")
def get_dvr_range() -> dict[str, Any]:
    return store.get_dvr_range()


@app.get("/api/dvr/snapshot")
def get_dvr_snapshot(
    ts: str = Query(..., description="ISO-8601 UTC timestamp within the last 72 hours"),
    window_minutes: int = Query(10, ge=1, le=60),
) -> dict[str, Any]:
    try:
        parsed = datetime.fromisoformat(ts.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid ISO-8601 timestamp") from exc
    return store.get_dvr_snapshot(parsed, window_minutes=window_minutes)
