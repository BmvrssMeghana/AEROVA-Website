"""Wokwi simulation bridge for AEROVA project 477521778736177153."""

from __future__ import annotations

import json
import threading
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Any

WOKWI_PROJECT_ID = "477521778736177153"
WOKWI_PROJECT_URL = f"https://wokwi.com/projects/{WOKWI_PROJECT_ID}"
WOKWI_DIAGRAM_URL = f"https://wokwi.com/api/projects/{WOKWI_PROJECT_ID}/diagram.json"

# Maps Wokwi sketch.ino JSON keys -> AEROVA metric_code, unit, and label
WOKWI_METRIC_MAP: dict[str, tuple[str, str, str]] = {
    "pm10_ugm3": ("PM10", "ug/m3", "PM10"),
    "pm25_ugm3": ("PM25", "ug/m3", "PM2.5"),
    "temperature_c": ("TEMPERATURE", "C", "Temperature"),
    "humidity_pct": ("HUMIDITY", "%", "Humidity"),
    "wind_speed_kmh": ("WIND_SPEED", "km/h", "Wind Speed"),
    "wind_direction": ("WIND_DIRECTION", "deg", "Wind Direction"),
    "soil_moisture_pct": ("SOIL_MOISTURE", "%", "Soil Moisture"),
    "gas_simulated_pct": ("GAS", "%", "Gas"),
    "worker_present": ("WORKER_PRESENCE", "bool", "Worker Presence"),
    "tank_level_pct": ("TANK_LEVEL", "%", "Tank Level"),
    "water_flow_lpm": ("WATER_FLOW", "L/min", "Water Flow"),
    "vehicle_detected": ("VEHICLE_DETECTION", "bool", "Vehicle Detection"),
    "equipment_on": ("EQUIPMENT_STATE", "bool", "Equipment State"),
    "rain_detected": ("RAIN", "bool", "Rain"),
    "vibration_level": ("VIBRATION", "g", "Vibration"),
}

# Maps Wokwi diagram.json part IDs -> AEROVA metric codes
WOKWI_PART_METRICS: dict[str, list[str]] = {
    "pm10": ["PM10"],
    "pm25": ["PM25"],
    "dht": ["TEMPERATURE", "HUMIDITY"],
    "windSpeed": ["WIND_SPEED"],
    "windDir": ["WIND_DIRECTION"],
    "soil": ["SOIL_MOISTURE"],
    "gas": ["GAS"],
    "pir": ["WORKER_PRESENCE"],
    "tank": ["TANK_LEVEL"],
    "vehicle": ["VEHICLE_DETECTION"],
    "equipment": ["EQUIPMENT_STATE"],
    "rain": ["RAIN"],
    "flow": ["WATER_FLOW"],
    "vibration": ["VIBRATION"],
}

_lock = threading.Lock()
_diagram_cache: dict[str, Any] = {"fetched_at": 0.0, "parts": [], "reachable": False, "error": None}
_live_state: dict[str, Any] = {
    "last_payload": None,
    "last_received_at": None,
    "device_id": "DG-NODE-01",
    "zone": "excavation",
    "push_count": 0,
}


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def fetch_wokwi_diagram(force: bool = False) -> dict[str, Any]:
    """Fetch and cache the Wokwi project's diagram.json parts without fabricating telemetry."""
    with _lock:
        age = time.time() - _diagram_cache["fetched_at"]
        if not force and _diagram_cache["fetched_at"] > 0 and age < 300:
            return dict(_diagram_cache)

    try:
        req = urllib.request.Request(WOKWI_DIAGRAM_URL, headers={"User-Agent": "AEROVA-Backend/1.0"})
        with urllib.request.urlopen(req, timeout=8) as resp:
            payload = json.loads(resp.read().decode("utf-8", "ignore"))
        parts = []
        for p in payload.get("parts", []):
            pid = p.get("id")
            if pid in WOKWI_PART_METRICS or p.get("type", "").startswith("wokwi-"):
                parts.append({
                    "id": pid,
                    "type": p.get("type"),
                    "label": (p.get("attrs") or {}).get("label") or pid,
                    "metrics": WOKWI_PART_METRICS.get(pid, []),
                })
        result = {"fetched_at": time.time(), "parts": parts, "reachable": True, "error": None}
    except Exception as exc:
        result = {
            "fetched_at": time.time(),
            "parts": _diagram_cache.get("parts") or [],
            "reachable": False,
            "error": str(exc),
        }

    with _lock:
        _diagram_cache.update(result)
        return dict(_diagram_cache)


def record_wokwi_payload(payload: dict[str, Any]) -> dict[str, Any]:
    """Store the latest live JSON payload pushed from Wokwi ESP32 HTTPClient."""
    now = utc_now()
    with _lock:
        _live_state["last_payload"] = dict(payload)
        _live_state["last_received_at"] = now
        _live_state["device_id"] = payload.get("device_id") or "DG-NODE-01"
        _live_state["zone"] = payload.get("zone") or "excavation"
        _live_state["push_count"] = int(_live_state.get("push_count", 0)) + 1
        return {
            "received_at": now.isoformat(),
            "device_id": _live_state["device_id"],
            "zone": _live_state["zone"],
            "push_count": _live_state["push_count"],
        }


def get_wokwi_connection_status() -> dict[str, Any]:
    """Return honest Wokwi connection & live-stream status."""
    diag = fetch_wokwi_diagram()
    with _lock:
        last_rx: datetime | None = _live_state["last_received_at"]
        last_payload = dict(_live_state["last_payload"]) if _live_state["last_payload"] else None
        push_count = _live_state["push_count"]
        device_id = _live_state["device_id"]
        zone = _live_state["zone"]

    now = utc_now()
    stream_live = bool(last_rx and (now - last_rx) <= timedelta(seconds=60))
    stream_interrupted = bool(last_rx and not stream_live and (now - last_rx) <= timedelta(minutes=5))
    if stream_live:
        status = "CONNECTED"
    elif stream_interrupted:
        status = "INTERRUPTED"
    elif diag["reachable"]:
        status = "STOPPED"
    else:
        status = "DISCONNECTED"

    return {
        "project_id": WOKWI_PROJECT_ID,
        "project_url": WOKWI_PROJECT_URL,
        "diagram_reachable": diag["reachable"],
        "diagram_error": diag["error"],
        "connection_status": status,
        "stream_live": stream_live,
        "last_received_at": last_rx.isoformat() if last_rx else None,
        "push_count": push_count,
        "device_id": device_id,
        "zone": zone,
        "parts": diag["parts"],
        "last_payload": last_payload,
    }
