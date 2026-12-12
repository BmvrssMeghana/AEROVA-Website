"""Centralised Groq and Google Gemini AI provider service for AEROVA."""

from __future__ import annotations

import json
import os
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

CONFIG_PATH = Path(__file__).resolve().parent.parent / ".ai_config.json"
_lock = threading.Lock()
_ai_cache: dict[str, dict[str, Any]] = {}


def _mask_key(key: str | None) -> str | None:
    if not key:
        return None
    k = key.strip()
    if len(k) <= 8:
        return "*" * len(k)
    return f"{k[:4]}****{k[-4:]}"


def _read_raw_config() -> dict[str, Any]:
    cfg = {
        "preferred_provider": os.getenv("AEROVA_AI_PROVIDER", "GROQ").upper(),
        "groq_api_key": os.getenv("GROQ_API_KEY", "").strip(),
        "gemini_api_key": os.getenv("GEMINI_API_KEY", "").strip(),
    }
    if CONFIG_PATH.exists():
        try:
            stored = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
            if stored.get("preferred_provider") in ("GROQ", "GEMINI"):
                cfg["preferred_provider"] = stored["preferred_provider"]
            if stored.get("groq_api_key"):
                cfg["groq_api_key"] = str(stored["groq_api_key"]).strip()
            if stored.get("gemini_api_key"):
                cfg["gemini_api_key"] = str(stored["gemini_api_key"]).strip()
        except Exception:
            pass
    if cfg["preferred_provider"] not in ("GROQ", "GEMINI"):
        cfg["preferred_provider"] = "GROQ"
    return cfg


def get_ai_config_public() -> dict[str, Any]:
    with _lock:
        cfg = _read_raw_config()
    return {
        "preferred_provider": cfg["preferred_provider"],
        "groq_configured": bool(cfg["groq_api_key"]),
        "groq_masked": _mask_key(cfg["groq_api_key"]),
        "gemini_configured": bool(cfg["gemini_api_key"]),
        "gemini_masked": _mask_key(cfg["gemini_api_key"]),
    }


def update_ai_config(
    preferred_provider: str | None = None,
    groq_api_key: str | None = None,
    gemini_api_key: str | None = None,
) -> dict[str, Any]:
    with _lock:
        cfg = _read_raw_config()
        if preferred_provider and preferred_provider.upper() in ("GROQ", "GEMINI"):
            cfg["preferred_provider"] = preferred_provider.upper()
        if groq_api_key is not None and "****" not in groq_api_key:
            val = groq_api_key.strip()
            if val:
                cfg["groq_api_key"] = val
        if gemini_api_key is not None and "****" not in gemini_api_key:
            val = gemini_api_key.strip()
            if val:
                cfg["gemini_api_key"] = val
        CONFIG_PATH.write_text(json.dumps(cfg, indent=2), encoding="utf-8")
        # Clear cached AI analysis when provider/keys change
        _ai_cache.clear()
    return get_ai_config_public()


def _call_groq(api_key: str, prompt: str) -> dict[str, Any]:
    url = "https://api.groq.com/openai/v1/chat/completions"
    body = json.dumps({
        "model": "llama-3.3-70b-versatile",
        "temperature": 0.2,
        "response_format": {"type": "json_object"},
        "messages": [
            {
                "role": "system",
                "content": (
                    "You are AEROVA's environmental analyst for construction sites. "
                    "Never invent sensor readings or numbers. Respond ONLY in valid JSON."
                ),
            },
            {"role": "user", "content": prompt},
        ],
    }).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "User-Agent": "AEROVA-Backend/1.0",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=12) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    content = data["choices"][0]["message"]["content"]
    return json.loads(content)


def _call_gemini(api_key: str, prompt: str) -> dict[str, Any]:
    url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key={api_key}"
    body = json.dumps({
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": 0.2,
            "responseMimeType": "application/json",
        },
    }).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": "application/json", "User-Agent": "AEROVA-Backend/1.0"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=12) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    text = data["candidates"][0]["content"]["parts"][0]["text"]
    return json.loads(text)


def analyze_site_with_ai(
    site_id: str,
    site_name: str,
    zones: list[dict[str, Any]],
    recommendations: list[dict[str, Any]],
    wind: dict[str, Any],
    force_refresh: bool = False,
) -> dict[str, Any]:
    """Run structured AI reasoning via configured Groq or Gemini provider with honest fallback."""
    with _lock:
        cfg = _read_raw_config()
        cached = _ai_cache.get(site_id)

    provider = cfg["preferred_provider"]
    api_key = cfg["groq_api_key"] if provider == "GROQ" else cfg["gemini_api_key"]

    if not api_key:
        if cached:
            return {
                **cached,
                "stale_ai": True,
                "provider_status": "NOT_CONFIGURED",
                "status_message": f"{provider} API key not configured; showing last saved assessment.",
            }
        return {
            "provider": provider,
            "provider_status": "NOT_CONFIGURED",
            "status_message": f"{provider} API key is not configured in Admin settings.",
            "stale_ai": False,
            "assessed_at": None,
            "zones": {},
        }

    # Return fresh cache (< 90s) unless forced
    if cached and not force_refresh and (time.time() - cached.get("_ts", 0)) < 90:
        return cached

    # Build grounded prompt using only real persisted metrics
    zone_payload = []
    rec_by_zone = {r["zone_id"]: r for r in recommendations}
    for z in zones:
        r = rec_by_zone.get(z["zone_id"])
        zone_payload.append({
            "zone_id": z["zone_id"],
            "zone_name": z["zone_name"],
            "pm10_ugm3": z.get("pm10"),
            "pm25_ugm3": z.get("pm25"),
            "risk_level": z.get("combined_level"),
            "freshness": z.get("freshness"),
            "recommended_action": r["selected_action"]["title"] if r else "Continue routine monitoring",
            "water_litres": r["selected_action"]["water_litres"] if r else 0,
        })

    prompt = (
        f"Analyze construction site '{site_name}'. Wind: {wind}. Zones data: {json.dumps(zone_payload)}.\n"
        "Return JSON with key 'zones' mapping each zone_id to:\n"
        "- 'reason': 1 short plain-English sentence stating why the risk is at its current level (never invent readings; if freshness is OFFLINE_LAST_KNOWN or NO_DATA, say readings are stale/unavailable).\n"
        "- 'prediction_text': 1 short sentence on expected 15-minute trend.\n"
        "- 'recommended_action': 1 concise practical action.\n"
        "- 'explanation_bullets': array of 4 short plain-English bullet points for a site manager (contributing sensors, environmental factor, why this risk, expected improvement)."
    )

    try:
        raw = _call_groq(api_key, prompt) if provider == "GROQ" else _call_gemini(api_key, prompt)
        zones_out = raw.get("zones") if isinstance(raw, dict) else {}
        if not isinstance(zones_out, dict):
            zones_out = {}
        result = {
            "provider": provider,
            "provider_status": "CONNECTED",
            "status_message": f"Connected to {provider}",
            "stale_ai": False,
            "assessed_at": datetime.now(timezone.utc).isoformat(),
            "zones": zones_out,
            "_ts": time.time(),
        }
        with _lock:
            _ai_cache[site_id] = result
        return result
    except urllib.error.HTTPError as exc:
        code = exc.code
        pstatus = "INVALID_KEY" if code in (401, 403) else "RATE_LIMITED" if code == 429 else "UNAVAILABLE"
        msg = f"{provider} returned HTTP {code} ({pstatus.lower().replace('_', ' ')})."
    except Exception as exc:
        pstatus = "UNAVAILABLE"
        msg = f"{provider} unavailable: {exc}"

    if cached:
        return {
            **cached,
            "stale_ai": True,
            "provider_status": pstatus,
            "status_message": f"{msg} Showing last valid assessment.",
        }
    return {
        "provider": provider,
        "provider_status": pstatus,
        "status_message": msg,
        "stale_ai": False,
        "assessed_at": None,
        "zones": {},
    }
