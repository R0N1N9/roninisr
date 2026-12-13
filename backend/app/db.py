"""RONIN-ISR Wave 2 — DuckDB Time-Series & 72h Global DVR Storage Engine."""

from __future__ import annotations

import threading
from datetime import datetime, timedelta, timezone
from typing import Any

import duckdb

from .config import settings


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class DuckDBStore:
    """Thread-safe DuckDB store with automatic 72h rolling DVR retention."""

    def __init__(self, db_path: str | None = None):
        path = db_path or str(settings.ensure_db_dir())
        self.conn = duckdb.connect(path)
        self._lock = threading.Lock()
        self._init_schema()

    def _init_schema(self) -> None:
        with self._lock:
            self.conn.execute(
                """
                CREATE TABLE IF NOT EXISTS adsb_snapshots (
                    ts TIMESTAMPTZ NOT NULL,
                    icao24 VARCHAR NOT NULL,
                    callsign VARCHAR,
                    lat DOUBLE NOT NULL,
                    lon DOUBLE NOT NULL,
                    alt_ft INTEGER,
                    speed_kts INTEGER,
                    heading DOUBLE,
                    squawk VARCHAR,
                    nic INTEGER,
                    nac_p INTEGER,
                    is_emergency BOOLEAN DEFAULT FALSE,
                    is_high_alt BOOLEAN DEFAULT FALSE,
                    is_loitering BOOLEAN DEFAULT FALSE,
                    is_gps_jammed BOOLEAN DEFAULT FALSE,
                    anomalies VARCHAR
                );

                CREATE TABLE IF NOT EXISTS ais_vessels (
                    ts TIMESTAMPTZ NOT NULL,
                    mmsi VARCHAR NOT NULL,
                    name VARCHAR,
                    ship_type VARCHAR,
                    lat DOUBLE NOT NULL,
                    lon DOUBLE NOT NULL,
                    sog DOUBLE,
                    cog DOUBLE,
                    is_dark_vessel BOOLEAN DEFAULT FALSE,
                    dark_reason VARCHAR
                );

                CREATE TABLE IF NOT EXISTS firms_hotspots (
                    ts TIMESTAMPTZ NOT NULL,
                    hotspot_id VARCHAR NOT NULL,
                    lat DOUBLE NOT NULL,
                    lon DOUBLE NOT NULL,
                    brightness DOUBLE,
                    frp DOUBLE,
                    confidence VARCHAR,
                    satellite VARCHAR,
                    acq_datetime VARCHAR
                );

                CREATE TABLE IF NOT EXISTS ioda_outages (
                    ts TIMESTAMPTZ NOT NULL,
                    outage_id VARCHAR NOT NULL,
                    entity_type VARCHAR,
                    entity_code VARCHAR,
                    entity_name VARCHAR,
                    datasource VARCHAR,
                    level VARCHAR,
                    score DOUBLE,
                    lat DOUBLE,
                    lon DOUBLE
                );
                """
            )

    def prune_old_records(self, retention_hours: int | None = None) -> None:
        hours = retention_hours or settings.ronin_dvr_retention_hours
        cutoff = utc_now() - timedelta(hours=hours)
        with self._lock:
            for table in ("adsb_snapshots", "ais_vessels", "firms_hotspots", "ioda_outages"):
                self.conn.execute(f"DELETE FROM {table} WHERE ts < ?", [cutoff])

    def insert_adsb(self, rows: list[dict[str, Any]]) -> int:
        if not rows:
            return 0
        now = utc_now()
        payload = [
            (
                now,
                r["icao24"],
                r.get("callsign", ""),
                r["lat"],
                r["lon"],
                r.get("altFt", 0),
                r.get("speedKts", 0),
                r.get("headingDeg", 0.0),
                r.get("squawk", ""),
                r.get("nic"),
                r.get("nacP"),
                bool(r.get("isEmergency")),
                bool(r.get("isHighAlt")),
                bool(r.get("isLoitering")),
                bool(r.get("isGpsJammed")),
                " | ".join(r.get("anomalies", [])),
            )
            for r in rows
        ]
        with self._lock:
            self.conn.executemany(
                """
                INSERT INTO adsb_snapshots VALUES (
                    ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
                )
                """,
                payload,
            )
        return len(payload)

    def insert_ais(self, rows: list[dict[str, Any]]) -> int:
        if not rows:
            return 0
        now = utc_now()
        payload = [
            (
                now,
                str(r["mmsi"]),
                r.get("name", "UNKNOWN VESSEL"),
                r.get("shipType", "VESSEL"),
                r["lat"],
                r["lon"],
                float(r.get("sog", 0.0)),
                float(r.get("cog", 0.0)),
                bool(r.get("isDarkVessel")),
                r.get("darkReason", ""),
            )
            for r in rows
        ]
        with self._lock:
            self.conn.executemany(
                "INSERT INTO ais_vessels VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                payload,
            )
        return len(payload)

    def insert_firms(self, rows: list[dict[str, Any]]) -> int:
        if not rows:
            return 0
        now = utc_now()
        payload = [
            (
                now,
                r["id"],
                r["lat"],
                r["lon"],
                float(r.get("brightness", 0.0)),
                float(r.get("frp", 0.0)),
                str(r.get("confidence", "nominal")),
                str(r.get("satellite", "VIIRS")),
                str(r.get("acqDatetime", "")),
            )
            for r in rows
        ]
        with self._lock:
            self.conn.executemany(
                "INSERT INTO firms_hotspots VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                payload,
            )
        return len(payload)

    def insert_ioda(self, rows: list[dict[str, Any]]) -> int:
        if not rows:
            return 0
        now = utc_now()
        payload = [
            (
                now,
                r["id"],
                r.get("entityType", "country"),
                r.get("entityCode", ""),
                r.get("entityName", ""),
                r.get("datasource", "bgp"),
                r.get("level", "warning"),
                float(r.get("score", 0.0)),
                r.get("lat"),
                r.get("lon"),
            )
            for r in rows
        ]
        with self._lock:
            self.conn.executemany(
                "INSERT INTO ioda_outages VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                payload,
            )
        return len(payload)

    def get_counts(self) -> dict[str, int]:
        with self._lock:
            return {
                table: int(self.conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0])
                for table in ("adsb_snapshots", "ais_vessels", "firms_hotspots", "ioda_outages")
            }

    def get_dvr_range(self) -> dict[str, Any]:
        with self._lock:
            row = self.conn.execute(
                """
                SELECT MIN(ts), MAX(ts) FROM (
                    SELECT ts FROM adsb_snapshots
                    UNION ALL SELECT ts FROM ais_vessels
                    UNION ALL SELECT ts FROM firms_hotspots
                    UNION ALL SELECT ts FROM ioda_outages
                )
                """
            ).fetchone()
        min_ts, max_ts = row if row else (None, None)
        return {
            "earliestUtc": min_ts.isoformat() if min_ts else None,
            "latestUtc": max_ts.isoformat() if max_ts else None,
            "retentionHours": settings.ronin_dvr_retention_hours,
            "counts": self.get_counts(),
        }

    def get_dvr_snapshot(self, target_ts: datetime, window_minutes: int = 10) -> dict[str, Any]:
        """Return nearest multi-domain snapshot around target_ts for 72h Global DVR playback."""
        lo = target_ts - timedelta(minutes=window_minutes)
        hi = target_ts + timedelta(minutes=window_minutes)
        firms_lo = target_ts - timedelta(hours=6)

        with self._lock:
            adsb_rows = self.conn.execute(
                """
                SELECT icao24, callsign, lat, lon, alt_ft, speed_kts, heading, squawk,
                       nic, nac_p, is_emergency, is_high_alt, is_loitering, is_gps_jammed, anomalies
                FROM (
                    SELECT *, ROW_NUMBER() OVER (PARTITION BY icao24 ORDER BY ABS(epoch(ts) - epoch(?::TIMESTAMPTZ))) AS rn
                    FROM adsb_snapshots
                    WHERE ts BETWEEN ? AND ?
                )
                WHERE rn = 1
                LIMIT 600
                """,
                [target_ts, lo, hi],
            ).fetchall()

            ais_rows = self.conn.execute(
                """
                SELECT mmsi, name, ship_type, lat, lon, sog, cog, is_dark_vessel, dark_reason
                FROM (
                    SELECT *, ROW_NUMBER() OVER (PARTITION BY mmsi ORDER BY ABS(epoch(ts) - epoch(?::TIMESTAMPTZ))) AS rn
                    FROM ais_vessels
                    WHERE ts BETWEEN ? AND ?
                )
                WHERE rn = 1
                LIMIT 400
                """,
                [target_ts, lo, hi],
            ).fetchall()

            firms_rows = self.conn.execute(
                """
                SELECT hotspot_id, lat, lon, brightness, frp, confidence, satellite, acq_datetime
                FROM (
                    SELECT *, ROW_NUMBER() OVER (PARTITION BY hotspot_id ORDER BY ts DESC) AS rn
                    FROM firms_hotspots
                    WHERE ts BETWEEN ? AND ?
                )
                WHERE rn = 1
                LIMIT 500
                """,
                [firms_lo, hi],
            ).fetchall()

            ioda_rows = self.conn.execute(
                """
                SELECT outage_id, entity_type, entity_code, entity_name, datasource, level, score, lat, lon
                FROM (
                    SELECT *, ROW_NUMBER() OVER (PARTITION BY outage_id ORDER BY ts DESC) AS rn
                    FROM ioda_outages
                    WHERE ts BETWEEN ? AND ?
                )
                WHERE rn = 1
                LIMIT 100
                """,
                [firms_lo, hi],
            ).fetchall()

        return {
            "timestamp": target_ts.isoformat(),
            "aircraft": [
                {
                    "id": r[0],
                    "icao24": r[0],
                    "callsign": r[1] or r[0],
                    "lat": r[2],
                    "lon": r[3],
                    "altFt": r[4] or 0,
                    "speedKts": r[5] or 0,
                    "headingDeg": r[6] or 0,
                    "squawk": r[7] or "",
                    "nic": r[8],
                    "nacP": r[9],
                    "isEmergency": bool(r[10]),
                    "isHighAlt": bool(r[11]),
                    "isLoitering": bool(r[12]),
                    "isGpsJammed": bool(r[13]),
                    "isAnomaly": bool(r[10] or r[11] or r[12] or r[13]),
                    "anomalies": [a for a in (r[14] or "").split(" | ") if a],
                }
                for r in adsb_rows
            ],
            "vessels": [
                {
                    "mmsi": r[0],
                    "name": r[1],
                    "shipType": r[2],
                    "lat": r[3],
                    "lon": r[4],
                    "sog": r[5],
                    "cog": r[6],
                    "isDarkVessel": bool(r[7]),
                    "darkReason": r[8] or "",
                }
                for r in ais_rows
            ],
            "firms": [
                {
                    "id": r[0],
                    "lat": r[1],
                    "lon": r[2],
                    "brightness": r[3],
                    "frp": r[4],
                    "confidence": r[5],
                    "satellite": r[6],
                    "acqDatetime": r[7],
                }
                for r in firms_rows
            ],
            "ioda": [
                {
                    "id": r[0],
                    "entityType": r[1],
                    "entityCode": r[2],
                    "entityName": r[3],
                    "datasource": r[4],
                    "level": r[5],
                    "score": r[6],
                    "lat": r[7],
                    "lon": r[8],
                }
                for r in ioda_rows
            ],
        }
