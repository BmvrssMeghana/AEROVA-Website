"""Dynamic Dust Risk Map, Predictive Risk Engine, and Lowest-Resource AI Optimisation."""

from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import desc
from sqlalchemy.orm import Session

from .models import (
    Device,
    Intervention,
    InterventionEvent,
    SensorReading,
    Site,
    Zone,
    now,
)
from . import ai_providers

# Pollutant-specific thresholds (ug/m3)
PM10_BANDS = [(50.0, "LOW"), (100.0, "MODERATE"), (200.0, "HIGH"), (float("inf"), "CRITICAL")]
PM25_BANDS = [(15.0, "LOW"), (35.0, "MODERATE"), (75.0, "HIGH"), (float("inf"), "CRITICAL")]
LEVEL_ORDER = {"UNKNOWN": 0, "LOW": 1, "MODERATE": 2, "HIGH": 3, "CRITICAL": 4}
LEVEL_SCORE = {"UNKNOWN": 0, "LOW": 20, "MODERATE": 50, "HIGH": 78, "CRITICAL": 95}

# Candidate intervention library with resource profiles
CANDIDATE_ACTIONS = [
    {
        "code": "MONITOR_ONLY",
        "title": "Increase monitoring cadence",
        "water_litres": 0.0,
        "energy_kwh": 0.0,
        "fuel_litres": 0.0,
        "cost_inr": 0.0,
        "duration_min": 15,
        "manpower": 0,
        "pm10_reduction_pct": 5.0,
        "pm25_reduction_pct": 4.0,
        "requires_online_sprinkler": False,
    },
    {
        "code": "COVER_OR_RESCHEDULE",
        "title": "Cover exposed stockpiles & pause dusty cutting",
        "water_litres": 0.0,
        "energy_kwh": 0.2,
        "fuel_litres": 0.0,
        "cost_inr": 150.0,
        "duration_min": 20,
        "manpower": 1,
        "pm10_reduction_pct": 24.0,
        "pm25_reduction_pct": 18.0,
        "requires_online_sprinkler": False,
    },
    {
        "code": "TARGETED_MISTING",
        "title": "Targeted zone misting",
        "water_litres": 220.0,
        "energy_kwh": 1.4,
        "fuel_litres": 0.0,
        "cost_inr": 280.0,
        "duration_min": 15,
        "manpower": 1,
        "pm10_reduction_pct": 42.0,
        "pm25_reduction_pct": 35.0,
        "requires_online_sprinkler": True,
    },
    {
        "code": "SWEEPER_CLEANING",
        "title": "Haul-road vacuum sweeping",
        "water_litres": 80.0,
        "energy_kwh": 0.5,
        "fuel_litres": 1.8,
        "cost_inr": 420.0,
        "duration_min": 25,
        "manpower": 1,
        "pm10_reduction_pct": 38.0,
        "pm25_reduction_pct": 25.0,
        "requires_online_sprinkler": False,
    },
    {
        "code": "ANTI_SMOG_GUN",
        "title": "Deploy anti-smog gun",
        "water_litres": 650.0,
        "energy_kwh": 4.5,
        "fuel_litres": 2.5,
        "cost_inr": 950.0,
        "duration_min": 30,
        "manpower": 1,
        "pm10_reduction_pct": 62.0,
        "pm25_reduction_pct": 54.0,
        "requires_online_sprinkler": True,
    },
]

SITE_WIDE_BASELINE = {
    "code": "SITE_WIDE_WATERING",
    "title": "Site-wide water sprinkling (baseline)",
    "water_litres": 1800.0,
    "energy_kwh": 6.0,
    "fuel_litres": 6.5,
    "cost_inr": 2400.0,
}


def classify_metric(value: float | None, bands: list[tuple[float, str]]) -> str:
    if value is None:
        return "UNKNOWN"
    for limit, label in bands:
        if value < limit:
            return label
    return "CRITICAL"


def _wind_dir_to_deg(val: float | None, text: str | None) -> float | None:
    if val is not None:
        return float(val) % 360.0
    if not text:
        return None
    compass = {"N": 0, "NNE": 22.5, "NE": 45, "ENE": 67.5, "E": 90, "ESE": 112.5, "SE": 135, "SSE": 157.5,
               "S": 180, "SSW": 202.5, "SW": 225, "WSW": 247.5, "W": 270, "WNW": 292.5, "NW": 315, "NNW": 337.5}
    return compass.get(text.strip().upper())


def _zone_anchor(idx: int, total: int) -> tuple[float, float]:
    cols = max(1, min(3, total))
    row = idx // cols
    col = idx % cols
    x = -16.0 + col * 16.0
    z = -12.0 + row * 18.0
    return x, z


def _latest_site_metrics(db: Session, site_id: str) -> dict[str, dict[str, Any]]:
    rows = (
        db.query(SensorReading)
        .filter(SensorReading.site_id == site_id)
        .order_by(desc(SensorReading.observed_at))
        .limit(800)
        .all()
    )
    by_zone: dict[str | None, dict[str, SensorReading]] = {}
    for r in rows:
        zmap = by_zone.setdefault(r.zone_id, {})
        code = (r.metric_code or "").upper()
        if code not in zmap:
            zmap[code] = r
    return by_zone


def _zone_pm_trend(db: Session, site_id: str, zone_id: str, metric_code: str) -> tuple[float, list[float]]:
    rows = (
        db.query(SensorReading)
        .filter(
            SensorReading.site_id == site_id,
            SensorReading.zone_id == zone_id,
            SensorReading.metric_code == metric_code,
            SensorReading.value.isnot(None),
        )
        .order_by(desc(SensorReading.observed_at))
        .limit(8)
        .all()
    )
    vals = [float(r.value) for r in reversed(rows)]
    if len(vals) < 2:
        return 0.0, vals
    n = len(vals)
    x_mean = (n - 1) / 2.0
    y_mean = sum(vals) / n
    denom = sum((i - x_mean) ** 2 for i in range(n)) or 1.0
    slope = sum((i - x_mean) * (vals[i] - y_mean) for i in range(n)) / denom
    return round(slope, 3), vals


def compute_dust_risk_map(db: Session, site: Site) -> dict[str, Any]:
    zones = db.query(Zone).filter_by(site_id=site.id).order_by(Zone.zone_code).all()
    devices = db.query(Device).filter_by(site_id=site.id).all()
    by_zone = _latest_site_metrics(db, site.id)
    site_wide = by_zone.get(None, {})

    # Wind from any available sensor
    wind_speed_sr = next((m.get("WIND_SPEED") for m in by_zone.values() if "WIND_SPEED" in m), site_wide.get("WIND_SPEED"))
    wind_dir_sr = next((m.get("WIND_DIRECTION") for m in by_zone.values() if "WIND_DIRECTION" in m), site_wide.get("WIND_DIRECTION"))
    wind_speed = float(wind_speed_sr.value) if wind_speed_sr and wind_speed_sr.value is not None else None
    wind_deg = _wind_dir_to_deg(
        float(wind_dir_sr.value) if wind_dir_sr and wind_dir_sr.value is not None else None,
        wind_dir_sr.value_text if wind_dir_sr else None,
    )

    zone_entries = []
    current_time = now()
    for idx, z in enumerate(zones):
        zm = by_zone.get(z.id, {})
        pm10_sr = zm.get("PM10")
        pm25_sr = zm.get("PM25")
        pm10_val = float(pm10_sr.value) if pm10_sr and pm10_sr.value is not None else None
        pm25_val = float(pm25_sr.value) if pm25_sr and pm25_sr.value is not None else None

        pm10_level = classify_metric(pm10_val, PM10_BANDS)
        pm25_level = classify_metric(pm25_val, PM25_BANDS)
        combined_level = pm10_level if LEVEL_ORDER[pm10_level] >= LEVEL_ORDER[pm25_level] else pm25_level

        # Freshness / monitoring confidence
        obs = (pm10_sr.observed_at if pm10_sr else None) or (pm25_sr.observed_at if pm25_sr else None)
        age_sec = max(0.0, (current_time - obs).total_seconds()) if obs else None
        if age_sec is None:
            confidence = 0.0
            freshness = "NO_DATA"
        elif age_sec <= 900:
            confidence = 0.95
            freshness = "LIVE"
        elif age_sec <= 86400:
            confidence = 0.65
            freshness = "STALE"
        else:
            confidence = 0.35
            freshness = "OFFLINE_LAST_KNOWN"

        ax, az = _zone_anchor(idx, len(zones))
        risk_score = max(
            min(100.0, (pm10_val / 200.0) * 100.0) if pm10_val is not None else 0.0,
            min(100.0, (pm25_val / 75.0) * 100.0) if pm25_val is not None else 0.0,
        )
        zone_entries.append({
            "zone_id": z.id,
            "zone_code": z.zone_code,
            "zone_name": z.name,
            "measurement_type": "MEASURED" if (pm10_val is not None or pm25_val is not None) else "UNMEASURED",
            "pm10": pm10_val,
            "pm10_unit": "ug/m3",
            "pm10_level": pm10_level,
            "pm10_source": pm10_sr.source_type if pm10_sr else None,
            "pm25": pm25_val,
            "pm25_unit": "ug/m3",
            "pm25_level": pm25_level,
            "pm25_source": pm25_sr.source_type if pm25_sr else None,
            "combined_level": combined_level,
            "risk_score": round(risk_score, 1),
            "confidence": confidence,
            "freshness": freshness,
            "observed_at": obs.isoformat() if obs else None,
            "anchor": {"x": ax, "z": az},
        })

    # Spatial IDW + wind-advected interpolation grid for 3D heatmap
    grid_points = []
    measured_zones = [ze for ze in zone_entries if ze["measurement_type"] == "MEASURED"]
    wind_rad = math.radians(wind_deg) if wind_deg is not None else None
    wx = math.sin(wind_rad) if wind_rad is not None else 0.0
    wz = -math.cos(wind_rad) if wind_rad is not None else 0.0

    for gx in (-20.0, -12.0, -4.0, 4.0, 12.0, 20.0):
        for gz in (-15.0, -7.5, 0.0, 7.5, 15.0):
            if not measured_zones:
                continue
            w_sum = 0.0
            pm10_acc = 0.0
            pm25_acc = 0.0
            for ze in measured_zones:
                dx = gx - ze["anchor"]["x"]
                dz = gz - ze["anchor"]["z"]
                dist2 = dx * dx + dz * dz + 9.0
                # Downwind directional boost if wind speed >= 5 km/h
                wind_boost = 1.0
                if wind_speed and wind_speed >= 5.0 and wind_rad is not None:
                    dnorm = math.sqrt(dx * dx + dz * dz) or 1.0
                    align = (dx * wx + dz * wz) / dnorm
                    if align > 0:
                        wind_boost = 1.0 + 0.35 * align * min(1.0, wind_speed / 25.0)
                w = (1.0 / dist2) * wind_boost
                w_sum += w
                pm10_acc += w * (ze["pm10"] or 0.0)
                pm25_acc += w * (ze["pm25"] or 0.0)
            est_pm10 = round(pm10_acc / w_sum, 1) if w_sum else 0.0
            est_pm25 = round(pm25_acc / w_sum, 1) if w_sum else 0.0
            est_level = classify_metric(est_pm10, PM10_BANDS)
            est_pm25_lvl = classify_metric(est_pm25, PM25_BANDS)
            if LEVEL_ORDER[est_pm25_lvl] > LEVEL_ORDER[est_level]:
                est_level = est_pm25_lvl
            grid_points.append({
                "x": gx,
                "z": gz,
                "measurement_type": "INTERPOLATED",
                "pm10_est": est_pm10,
                "pm25_est": est_pm25,
                "combined_level": est_level,
            })

    return {
        "site_id": site.id,
        "site_name": site.name,
        "wind": {
            "speed_kmh": wind_speed,
            "direction_deg": wind_deg,
            "direction_text": wind_dir_sr.value_text if wind_dir_sr else None,
            "source": wind_speed_sr.source_type if wind_speed_sr else None,
        },
        "thresholds": {
            "pm10_ugm3": {"low": "<50", "moderate": "50-100", "high": "100-200", "critical": ">=200"},
            "pm25_ugm3": {"low": "<15", "moderate": "15-35", "high": "35-75", "critical": ">=75"},
        },
        "zones": zone_entries,
        "grid": grid_points,
        "calculated_at": current_time.isoformat(),
    }


def compute_ai_insights(db: Session, site: Site) -> dict[str, Any]:
    dust_map = compute_dust_risk_map(db, site)
    by_zone = _latest_site_metrics(db, site.id)
    devices = db.query(Device).filter_by(site_id=site.id).all()
    past_interventions = (
        db.query(Intervention)
        .filter_by(site_id=site.id)
        .order_by(desc(Intervention.created_at))
        .limit(50)
        .all()
    )

    # Closed-loop learning weights from recorded outcomes
    action_effectiveness: dict[str, list[float]] = {}
    evaluated_outcomes = []
    measured_water_used = 0.0
    measured_water_saved = 0.0
    prevented_sitewide = 0

    for iv in past_interventions:
        if iv.water_used_litres:
            measured_water_used += float(iv.water_used_litres)
            if iv.intervention_type in ("TARGETED_MISTING", "SWEEPER_CLEANING", "COVER_OR_RESCHEDULE"):
                measured_water_saved += max(0.0, SITE_WIDE_BASELINE["water_litres"] - float(iv.water_used_litres))
                prevented_sitewide += 1
        if iv.outcome:
            score_map = {"EFFECTIVE": 1.0, "PARTIALLY_EFFECTIVE": 0.6, "INEFFECTIVE": 0.2}
            eff_score = score_map.get(iv.outcome.upper(), 0.7)
            action_effectiveness.setdefault(iv.intervention_type or "TARGETED_MISTING", []).append(eff_score)
            evaluated_outcomes.append({
                "id": iv.id,
                "title": iv.title,
                "zone_id": iv.zone_id,
                "intervention_type": iv.intervention_type,
                "outcome": iv.outcome,
                "water_used_litres": iv.water_used_litres,
                "before_readings": iv.before_readings,
                "after_readings": iv.after_readings,
                "completed_at": iv.completed_at.isoformat() if iv.completed_at else None,
            })

    wind_speed = dust_map["wind"]["speed_kmh"]
    recommendations = []
    predictions = []

    for z_entry in dust_map["zones"]:
        zid = z_entry["zone_id"]
        zm = by_zone.get(zid, {})
        slope_pm10, hist_pm10 = _zone_pm_trend(db, site.id, zid, "PM10")
        slope_pm25, hist_pm25 = _zone_pm_trend(db, site.id, zid, "PM25")

        temp = float(zm["TEMPERATURE"].value) if zm.get("TEMPERATURE") and zm["TEMPERATURE"].value is not None else None
        hum = float(zm["HUMIDITY"].value) if zm.get("HUMIDITY") and zm["HUMIDITY"].value is not None else None
        soil = float(zm["SOIL_MOISTURE"].value) if zm.get("SOIL_MOISTURE") and zm["SOIL_MOISTURE"].value is not None else None
        rain = bool(zm["RAIN"].value) if zm.get("RAIN") and zm["RAIN"].value is not None else False
        tank_pct = float(zm["TANK_LEVEL"].value) if zm.get("TANK_LEVEL") and zm["TANK_LEVEL"].value is not None else None

        uncertainties = []
        if z_entry["pm10"] is None:
            uncertainties.append("PM10 reading unavailable")
        if z_entry["pm25"] is None:
            uncertainties.append("PM2.5 reading unavailable")
        if wind_speed is None:
            uncertainties.append("Wind speed unavailable")
        if soil is None:
            uncertainties.append("Soil moisture unavailable")
        if tank_pct is None:
            uncertainties.append("Water tank level unavailable")

        # Predict 30-min horizon
        env_factor = 1.0
        if rain:
            env_factor -= 0.25
        if soil is not None and soil < 30.0:
            env_factor += 0.12
        if wind_speed is not None and wind_speed > 15.0:
            env_factor += 0.10
        if hum is not None and hum < 40.0:
            env_factor += 0.08

        base_pm10 = z_entry["pm10"]
        base_pm25 = z_entry["pm25"]
        pred_pm10 = round(max(0.0, (base_pm10 + slope_pm10 * 3.0) * env_factor), 1) if base_pm10 is not None else None
        pred_pm25 = round(max(0.0, (base_pm25 + slope_pm25 * 3.0) * env_factor), 1) if base_pm25 is not None else None

        if slope_pm10 > 2.0 or slope_pm25 > 1.0:
            trend = "INCREASING"
        elif slope_pm10 < -2.0 or slope_pm25 < -1.0:
            trend = "DECREASING"
        else:
            trend = "STABLE"

        pred_level = classify_metric(pred_pm10, PM10_BANDS)
        p25_lvl = classify_metric(pred_pm25, PM25_BANDS)
        if LEVEL_ORDER[p25_lvl] > LEVEL_ORDER[pred_level]:
            pred_level = p25_lvl

        confidence = round(max(0.25, z_entry["confidence"] - 0.06 * len(uncertainties)), 2)

        predictions.append({
            "zone_id": zid,
            "zone_code": z_entry["zone_code"],
            "zone_name": z_entry["zone_name"],
            "horizon_minutes": 30,
            "current_level": z_entry["combined_level"],
            "predicted_pm10": pred_pm10,
            "predicted_pm25": pred_pm25,
            "predicted_level": pred_level,
            "trend": trend,
            "confidence": confidence,
            "uncertainties": uncertainties,
            "supporting_samples": len(hist_pm10),
        })

        # Check online sprinkler capability in this zone
        z_devs = [d for d in devices if d.zone_id == zid]
        sprinkler_online = any(
            (d.status or "").upper() in ("ONLINE", "CONNECTED")
            and d.last_seen_at
            and (now() - d.last_seen_at).total_seconds() <= 900
            for d in z_devs
        )

        # Multi-objective lowest-resource optimization
        effective_level = pred_level if LEVEL_ORDER[pred_level] > LEVEL_ORDER[z_entry["combined_level"]] else z_entry["combined_level"]
        target_reduction = 0.0
        if effective_level == "CRITICAL":
            target_reduction = 48.0
        elif effective_level == "HIGH":
            target_reduction = 32.0
        elif effective_level == "MODERATE" and trend == "INCREASING":
            target_reduction = 20.0

        evaluated_alternatives = []
        chosen = None
        for cand in CANDIDATE_ACTIONS:
            learned_hist = action_effectiveness.get(cand["code"], [])
            learned_mult = (sum(learned_hist) / len(learned_hist)) if learned_hist else 0.85
            expected_red = round(cand["pm10_reduction_pct"] * learned_mult, 1)
            feasible = True
            infeasible_reason = None
            if cand["requires_online_sprinkler"] and tank_pct is not None and tank_pct < 15.0:
                feasible = False
                infeasible_reason = "Tank level below 15% safety threshold"
            if rain and cand["water_litres"] > 0:
                feasible = False
                infeasible_reason = "Rain detected — water spraying unnecessary"

            meets_safety = expected_red >= target_reduction
            # Resource cost index (lower is better)
            resource_score = (
                cand["water_litres"] * 0.5
                + cand["energy_kwh"] * 25.0
                + cand["fuel_litres"] * 80.0
                + cand["cost_inr"] * 0.2
            )
            evaluated_alternatives.append({
                "code": cand["code"],
                "title": cand["title"],
                "feasible": feasible,
                "infeasible_reason": infeasible_reason,
                "meets_safety": meets_safety,
                "expected_pm10_reduction_pct": expected_red,
                "water_litres": cand["water_litres"],
                "energy_kwh": cand["energy_kwh"],
                "fuel_litres": cand["fuel_litres"],
                "cost_inr": cand["cost_inr"],
                "duration_min": cand["duration_min"],
                "resource_score": round(resource_score, 1),
                "learned_effectiveness": round(learned_mult, 2),
            })

        viable = [a for a in evaluated_alternatives if a["feasible"] and a["meets_safety"]]
        if viable:
            chosen = min(viable, key=lambda a: a["resource_score"])
        else:
            feasible_all = [a for a in evaluated_alternatives if a["feasible"]]
            chosen = max(feasible_all, key=lambda a: a["expected_pm10_reduction_pct"]) if feasible_all else evaluated_alternatives[0]

        if LEVEL_ORDER[effective_level] >= LEVEL_ORDER["MODERATE"]:
            water_saved_vs_baseline = round(max(0.0, SITE_WIDE_BASELINE["water_litres"] - chosen["water_litres"]), 1)
            energy_saved = round(max(0.0, SITE_WIDE_BASELINE["energy_kwh"] - chosen["energy_kwh"]), 2)
            fuel_saved = round(max(0.0, SITE_WIDE_BASELINE["fuel_litres"] - chosen["fuel_litres"]), 2)
            cost_saved = round(max(0.0, SITE_WIDE_BASELINE["cost_inr"] - chosen["cost_inr"]), 1)

            primary_contrib = "PM10 & PM2.5"
            if (z_entry["pm10"] or 0) >= 100 and (z_entry["pm25"] or 0) < 35:
                primary_contrib = f"Elevated PM10 ({z_entry['pm10']} ug/m3)"
            elif (z_entry["pm25"] or 0) >= 35:
                primary_contrib = f"Elevated PM2.5 ({z_entry['pm25']} ug/m3)"

            recommendations.append({
                "zone_id": zid,
                "zone_code": z_entry["zone_code"],
                "zone_name": z_entry["zone_name"],
                "risk_level": z_entry["combined_level"],
                "predicted_risk": pred_level,
                "trend": trend,
                "primary_contributor": primary_contrib,
                "wind_condition": f"{wind_speed} km/h" if wind_speed is not None else "Wind sensor unavailable",
                "sprinkler_online": sprinkler_online,
                "selected_action": chosen,
                "alternatives_evaluated": evaluated_alternatives,
                "projected_savings_vs_sitewide": {
                    "water_litres": water_saved_vs_baseline,
                    "energy_kwh": energy_saved,
                    "fuel_litres": fuel_saved,
                    "cost_inr": cost_saved,
                },
                "confidence": confidence,
                "uncertainties": uncertainties,
            })

    recommendations.sort(key=lambda r: LEVEL_ORDER.get(r["risk_level"], 0), reverse=True)
    ai_res = ai_providers.analyze_site_with_ai(
        site_id=site.id,
        site_name=site.name,
        zones=dust_map["zones"],
        recommendations=recommendations,
        wind=dust_map["wind"],
    )
    ai_zones = ai_res.get("zones") or {}
    for p in predictions:
        az = ai_zones.get(p["zone_id"]) or {}
        if az:
            p["ai_summary"] = az

    return {
        "site_id": site.id,
        "dust_risk_map": dust_map,
        "predictions": predictions,
        "recommendations": recommendations,
        "ai_provider": {
            "provider": ai_res.get("provider"),
            "status": ai_res.get("provider_status"),
            "message": ai_res.get("status_message"),
            "stale_ai": ai_res.get("stale_ai", False),
            "assessed_at": ai_res.get("assessed_at"),
        },
        "impact_summary": {
            "measured_water_used_litres": round(measured_water_used, 1),
            "measured_water_saved_litres": round(measured_water_saved, 1),
            "sitewide_interventions_avoided": prevented_sitewide,
            "projected_water_saved_litres": round(sum(r["projected_savings_vs_sitewide"]["water_litres"] for r in recommendations), 1),
            "projected_energy_saved_kwh": round(sum(r["projected_savings_vs_sitewide"]["energy_kwh"] for r in recommendations), 2),
            "projected_fuel_saved_litres": round(sum(r["projected_savings_vs_sitewide"]["fuel_litres"] for r in recommendations), 2),
            "projected_cost_saved_inr": round(sum(r["projected_savings_vs_sitewide"]["cost_inr"] for r in recommendations), 1),
        },
        "learning_history": evaluated_outcomes[:10],
        "generated_at": now().isoformat(),
    }


def evaluate_intervention_outcome(db: Session, iv: Intervention, actor_user_id: str) -> dict[str, Any]:
    """Closed-loop post-intervention evaluation comparing before vs after readings."""
    after_pm10 = (
        db.query(SensorReading)
        .filter(SensorReading.site_id == iv.site_id, SensorReading.zone_id == iv.zone_id, SensorReading.metric_code == "PM10", SensorReading.value.isnot(None))
        .order_by(desc(SensorReading.observed_at))
        .first()
    )
    after_pm25 = (
        db.query(SensorReading)
        .filter(SensorReading.site_id == iv.site_id, SensorReading.zone_id == iv.zone_id, SensorReading.metric_code == "PM25", SensorReading.value.isnot(None))
        .order_by(desc(SensorReading.observed_at))
        .first()
    )
    before = dict(iv.before_readings or {})
    after = {
        "pm10_ugm3": float(after_pm10.value) if after_pm10 else None,
        "pm25_ugm3": float(after_pm25.value) if after_pm25 else None,
        "evaluated_at": now().isoformat(),
    }
    iv.after_readings = after

    b10 = before.get("pm10_ugm3") or before.get("pm10")
    a10 = after["pm10_ugm3"]
    if b10 and a10 is not None and b10 > 0:
        drop_pct = ((b10 - a10) / b10) * 100.0
        if drop_pct >= 25.0:
            outcome = "EFFECTIVE"
        elif drop_pct >= 10.0:
            outcome = "PARTIALLY_EFFECTIVE"
        else:
            outcome = "INEFFECTIVE"
        notes = f"PM10 changed from {b10} to {a10} ug/m3 ({drop_pct:.1f}% reduction)."
    else:
        outcome = "EFFECTIVE" if (a10 is not None and a10 < 100.0) else "PARTIALLY_EFFECTIVE"
        notes = f"Post-intervention PM10: {a10 if a10 is not None else 'unavailable'} ug/m3."

    iv.outcome = outcome
    iv.outcome_notes = notes
    if iv.status != "COMPLETED":
        iv.status = "COMPLETED"
        iv.completed_at = now()
    db.add(InterventionEvent(
        intervention_id=iv.id,
        actor_user_id=actor_user_id,
        event_type="EVALUATED",
        note=notes,
        details={"outcome": outcome, "before": before, "after": after},
    ))
    db.commit()
    return {"id": iv.id, "outcome": outcome, "outcome_notes": notes, "before_readings": before, "after_readings": after}
