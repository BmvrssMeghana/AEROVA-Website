"""Enterprise BI & Operational Analytics for AEROVA Admin and Customer Manager Overviews."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import desc, func, text
from sqlalchemy.orm import Session

from . import dust_ai
from .models import (
    Alert,
    AuditLog,
    Device,
    DriverProfile,
    DriverSiteAssignment,
    Intervention,
    Membership,
    Organization,
    PlatformAuditLog,
    ResourceMeasurement,
    SensorReading,
    Site,
    SiteMedia,
    SiteMembership,
    User,
    WaterTask,
    Zone,
    now,
)


def _range_cutoff(range_key: str | None) -> datetime | None:
    if not range_key or range_key.lower() in ("all", "all time"):
        return None
    rk = range_key.lower()
    if rk in ("today", "24h", "24 hours"):
        return now() - timedelta(days=1)
    if rk in ("7d", "7 days", "last 7 days"):
        return now() - timedelta(days=7)
    if rk in ("30d", "30 days", "last 30 days"):
        return now() - timedelta(days=30)
    return None


def _build_pm_series(db: Session, site_ids: list[str], zone_id: str | None, cutoff: datetime | None) -> list[dict[str, Any]]:
    if not site_ids:
        return []
    q = db.query(SensorReading).filter(
        SensorReading.site_id.in_(site_ids),
        SensorReading.metric_code.in_(["PM10", "PM25"]),
        SensorReading.value.isnot(None),
    )
    if zone_id and zone_id != "ALL":
        q = q.filter(SensorReading.zone_id == zone_id)
    if cutoff:
        q = q.filter(SensorReading.observed_at >= cutoff)
    rows = q.order_by(SensorReading.observed_at).limit(1200).all()

    buckets: dict[str, dict[str, Any]] = {}
    for r in rows:
        label = r.observed_at.strftime("%b %d %H:00") if r.observed_at else "Unknown"
        b = buckets.setdefault(label, {"time": label, "pm10_vals": [], "pm25_vals": [], "sources": set()})
        if r.metric_code == "PM10":
            b["pm10_vals"].append(float(r.value))
        elif r.metric_code == "PM25":
            b["pm25_vals"].append(float(r.value))
        if r.source_type:
            b["sources"].add(r.source_type)

    series = []
    for item in list(buckets.values())[-24:]:
        series.append({
            "time": item["time"],
            "pm10": round(sum(item["pm10_vals"]) / len(item["pm10_vals"]), 1) if item["pm10_vals"] else None,
            "pm25": round(sum(item["pm25_vals"]) / len(item["pm25_vals"]), 1) if item["pm25_vals"] else None,
            "source_type": ", ".join(sorted(item["sources"])) if item["sources"] else "UNKNOWN",
        })
    return series


def _device_counts_for_sites(db: Session, site_ids: list[str]) -> tuple[int, int, int, int]:
    if not site_ids:
        return 0, 0, 0, 0
    devs = db.query(Device).filter(Device.site_id.in_(site_ids), Device.enabled.is_(True)).all()
    total = len(devs)
    online = 0
    stale = 0
    offline = 0
    cur = now()
    for d in devs:
        if (d.status or "").upper() in ("ERROR", "DISABLED"):
            offline += 1
            continue
        ts = d.last_seen_at
        if not ts:
            offline += 1
            continue
        age = max(0.0, (cur - ts).total_seconds())
        if age <= 900:
            online += 1
        elif age <= 86400:
            stale += 1
        else:
            offline += 1
    return total, online, stale, offline


def compute_admin_bi(
    db: Session,
    schema_prefix: str,
    organization_id: str | None = None,
    site_id: str | None = None,
    range_key: str = "All",
) -> dict[str, Any]:
    cutoff = _range_cutoff(range_key)
    all_orgs = db.query(Organization).order_by(Organization.name).all()
    orgs = [o for o in all_orgs if not organization_id or organization_id == "ALL" or o.id == organization_id]
    org_ids = [o.id for o in orgs]

    all_sites = db.query(Site).filter(Site.organization_id.in_(org_ids)).order_by(Site.name).all() if org_ids else []
    sites = [s for s in all_sites if not site_id or site_id == "ALL" or s.id == site_id]
    site_ids = [s.id for s in sites]
    org_name_map = {o.id: o.name for o in all_orgs}
    site_map = {s.id: s for s in all_sites}

    total_devices, online_devices, stale_devices, offline_devices = _device_counts_for_sites(db, site_ids)

    # Latest reading freshness
    latest_sr = (
        db.query(SensorReading)
        .filter(SensorReading.site_id.in_(site_ids))
        .order_by(desc(SensorReading.observed_at))
        .first()
        if site_ids else None
    )

    # Active managers & drivers in scope
    sm_q = db.query(func.count(func.distinct(SiteMembership.user_id))).filter(SiteMembership.role == "SITE_MANAGER", SiteMembership.status == "ACTIVE")
    if site_ids:
        sm_q = sm_q.filter(SiteMembership.site_id.in_(site_ids))
    active_site_managers = sm_q.scalar() or 0

    wd_total_q = db.query(func.count(func.distinct(DriverSiteAssignment.driver_user_id))).filter(DriverSiteAssignment.is_active.is_(True))
    if site_ids:
        wd_total_q = wd_total_q.filter(DriverSiteAssignment.site_id.in_(site_ids))
    total_water_drivers = wd_total_q.scalar() or 0

    wd_active_q = (
        db.query(func.count(func.distinct(DriverProfile.user_id)))
        .join(DriverSiteAssignment, DriverSiteAssignment.driver_user_id == DriverProfile.user_id)
        .filter(DriverSiteAssignment.is_active.is_(True), DriverProfile.availability == "ACTIVE")
    )
    if site_ids:
        wd_active_q = wd_active_q.filter(DriverSiteAssignment.site_id.in_(site_ids))
    active_water_drivers = wd_active_q.scalar() or 0

    # Alerts
    al_q = db.query(Alert).filter(Alert.site_id.in_(site_ids)) if site_ids else db.query(Alert).filter(False)
    if cutoff:
        al_q = al_q.filter(Alert.created_at >= cutoff)
    all_alerts = al_q.order_by(desc(Alert.created_at)).limit(200).all()
    unresolved_alerts = [a for a in all_alerts if a.status in ("ACTIVE", "ACKNOWLEDGED")]
    open_critical_high = sum(1 for a in unresolved_alerts if a.severity in ("CRITICAL", "HIGH"))
    alert_severity_counts = {"CRITICAL": 0, "HIGH": 0, "MODERATE": 0, "LOW": 0}
    for a in unresolved_alerts:
        sev = (a.severity or "LOW").upper()
        alert_severity_counts[sev] = alert_severity_counts.get(sev, 0) + 1

    zones_map = {z.id: z for z in db.query(Zone).filter(Zone.site_id.in_(site_ids)).all()} if site_ids else {}
    prioritized_alerts = [
        {
            "id": a.id,
            "title": a.title,
            "details": a.details,
            "severity": a.severity,
            "status": a.status,
            "site_id": a.site_id,
            "site_name": site_map[a.site_id].name if a.site_id in site_map else "Site",
            "org_name": org_name_map.get(site_map[a.site_id].organization_id, "") if a.site_id in site_map else "",
            "zone_name": zones_map[a.zone_id].name if a.zone_id in zones_map else "Site-wide",
            "created_at": a.created_at.isoformat() if a.created_at else None,
        }
        for a in sorted(unresolved_alerts, key=lambda x: {"CRITICAL": 0, "HIGH": 1, "MODERATE": 2, "LOW": 3}.get((x.severity or "").upper(), 4))[:12]
    ]

    # Interventions & Effectiveness
    iv_q = db.query(Intervention).filter(Intervention.site_id.in_(site_ids)) if site_ids else db.query(Intervention).filter(False)
    if cutoff:
        iv_q = iv_q.filter(Intervention.created_at >= cutoff)
    ivs = iv_q.all()
    iv_active = sum(1 for i in ivs if i.status in ("ACTIVE", "APPROVED", "EXECUTING", "IN_PROGRESS"))
    iv_completed = sum(1 for i in ivs if i.status == "COMPLETED")
    iv_pending = sum(1 for i in ivs if i.status in ("DRAFT", "PENDING_APPROVAL"))
    iv_failed = sum(1 for i in ivs if i.status in ("FAILED", "CANCELLED", "REJECTED"))
    resp_mins = [
        max(0.0, (i.started_at - i.created_at).total_seconds() / 60.0)
        for i in ivs if i.started_at and i.created_at
    ]
    evaluated_ivs = [i for i in ivs if i.outcome]
    successful_ivs = sum(1 for i in evaluated_ivs if (i.outcome or "").upper() in ("EFFECTIVE", "PARTIALLY_EFFECTIVE"))
    iv_by_type: dict[str, int] = {}
    for i in ivs:
        t = (i.intervention_type or "OTHER").replace("_", " ").title()
        iv_by_type[t] = iv_by_type.get(t, 0) + 1

    # Risk & Project Rankings
    zone_risk_counts = {"CRITICAL": 0, "HIGH": 0, "MODERATE": 0, "LOW": 0, "UNKNOWN": 0}
    high_risk_zones_no_iv = []
    highest_risk_projects = []
    project_comparison = []

    for s in sites:
        dmap = dust_ai.compute_dust_risk_map(db, s)
        s_ivs_active_zones = {i.zone_id for i in ivs if i.site_id == s.id and i.status in ("ACTIVE", "APPROVED", "EXECUTING", "IN_PROGRESS", "DRAFT", "PENDING_APPROVAL")}
        pm10_vals = [z["pm10"] for z in dmap["zones"] if z["pm10"] is not None]
        pm25_vals = [z["pm25"] for z in dmap["zones"] if z["pm25"] is not None]
        avg10 = round(sum(pm10_vals) / len(pm10_vals), 1) if pm10_vals else None
        avg25 = round(sum(pm25_vals) / len(pm25_vals), 1) if pm25_vals else None
        max_lvl = "UNKNOWN"
        rank_map = {"UNKNOWN": 0, "LOW": 1, "MODERATE": 2, "HIGH": 3, "CRITICAL": 4}
        latest_obs = None
        for z in dmap["zones"]:
            lvl = z["combined_level"]
            zone_risk_counts[lvl] = zone_risk_counts.get(lvl, 0) + 1
            if rank_map.get(lvl, 0) > rank_map.get(max_lvl, 0):
                max_lvl = lvl
            if z["observed_at"] and (not latest_obs or z["observed_at"] > latest_obs):
                latest_obs = z["observed_at"]
            if lvl in ("HIGH", "CRITICAL") and z["zone_id"] not in s_ivs_active_zones:
                high_risk_zones_no_iv.append({
                    "site_id": s.id,
                    "site_name": s.name,
                    "zone_id": z["zone_id"],
                    "zone_name": z["zone_name"],
                    "risk_level": lvl,
                    "pm10": z["pm10"],
                })
        highest_risk_projects.append({
            "site_id": s.id,
            "name": s.name,
            "project_code": s.project_code,
            "org_name": org_name_map.get(s.organization_id, ""),
            "avg_pm10": avg10,
            "avg_pm25": avg25,
            "risk_level": max_lvl,
            "last_reading_at": latest_obs,
        })
        s_tot, s_on, _, _ = _device_counts_for_sites(db, [s.id])
        project_comparison.append({
            "project_code": s.project_code,
            "name": s.name,
            "avg_pm10": avg10 or 0.0,
            "avg_pm25": avg25 or 0.0,
            "coverage_pct": round((s_on / s_tot) * 100.0, 1) if s_tot else 0.0,
        })

    highest_risk_projects.sort(key=lambda p: ({"CRITICAL": 4, "HIGH": 3, "MODERATE": 2, "LOW": 1, "UNKNOWN": 0}.get(p["risk_level"], 0), p["avg_pm10"] or 0), reverse=True)

    # Water & Tasks
    wt_q = db.query(WaterTask).filter(WaterTask.site_id.in_(site_ids)) if site_ids else db.query(WaterTask).filter(False)
    water_tasks = wt_q.all()
    pending_water_tasks = sum(1 for w in water_tasks if w.status in ("READY", "PENDING_APPROVAL", "OFFERED"))
    active_water_tasks = sum(1 for w in water_tasks if w.status in ("ACCEPTED", "NAVIGATING", "ARRIVED", "SPRINKLER_ACTIVATED", "IN_PROGRESS"))
    completed_deliveries = sum(1 for w in water_tasks if w.status == "COMPLETED")

    rm_q = db.query(ResourceMeasurement).filter(ResourceMeasurement.site_id.in_(site_ids)) if site_ids else db.query(ResourceMeasurement).filter(False)
    if cutoff:
        rm_q = rm_q.filter(ResourceMeasurement.occurred_at >= cutoff)
    rms = rm_q.all()
    water_consumed = sum(float(r.quantity_litres or 0) for r in rms)
    recycled_water = sum(float(r.quantity_litres or 0) for r in rms if "RECYCLED" in (r.event_type or "").upper() or "RECYCLED" in (r.verification_source or "").upper())
    freshwater = max(0.0, water_consumed - recycled_water)
    targeted_count = sum(1 for i in ivs if (i.intervention_type or "").upper() in ("TARGETED_MISTING", "SWEEPER_CLEANING", "COVER_OR_RESCHEDULE", "DUST_CONTROL"))
    estimated_water_saved = round(targeted_count * 1450.0, 1)

    # Customer breakdown + Business revenue
    customer_breakdown = []
    total_revenue = 0.0
    for org in orgs:
        o_sites = [s for s in sites if s.organization_id == org.id]
        o_sids = [s.id for s in o_sites]
        o_tot, o_on, o_stale, o_off = _device_counts_for_sites(db, o_sids)
        o_alerts = sum(1 for a in unresolved_alerts if a.site_id in o_sids)
        o_ivs = sum(1 for i in ivs if i.site_id in o_sids)
        o_water = sum(float(r.quantity_litres or 0) for r in rms if r.site_id in o_sids)
        o_pm10 = db.query(func.avg(SensorReading.value)).filter(SensorReading.site_id.in_(o_sids), SensorReading.metric_code == "PM10", SensorReading.value.isnot(None)).scalar() if o_sids else None
        o_pm25 = db.query(func.avg(SensorReading.value)).filter(SensorReading.site_id.in_(o_sids), SensorReading.metric_code == "PM25", SensorReading.value.isnot(None)).scalar() if o_sids else None
        tx_rev = float(db.execute(text(
            f"SELECT COALESCE(SUM(amount),0) FROM {schema_prefix}business_transactions "
            "WHERE organization_id=:oid AND UPPER(transaction_status) IN ('PAID','SETTLED','COMPLETED')"
        ), {"oid": org.id}).scalar() or 0)
        total_revenue += tx_rev
        customer_breakdown.append({
            "id": org.id,
            "name": org.name,
            "status": org.status,
            "projects": len(o_sites),
            "active_projects": sum(1 for x in o_sites if x.status == "ACTIVE"),
            "devices": o_tot,
            "connected_devices": o_on,
            "stale_devices": o_stale,
            "offline_devices": o_off,
            "coverage_pct": round((o_on / o_tot) * 100.0, 1) if o_tot else 0.0,
            "avg_pm10": round(float(o_pm10), 1) if o_pm10 is not None else 0.0,
            "avg_pm25": round(float(o_pm25), 1) if o_pm25 is not None else 0.0,
            "active_alerts": o_alerts,
            "interventions": o_ivs,
            "revenue": round(tx_rev, 2),
            "water_usage_litres": round(o_water, 1),
        })

    # Scatter: PM10 vs Humidity where paired readings exist in same site/zone
    pm_hum_scatter = []
    for s in sites:
        dmap_s = dust_ai.compute_dust_risk_map(db, s)
        for z in dmap_s["zones"]:
            hum_sr = db.query(SensorReading).filter(SensorReading.site_id == s.id, SensorReading.zone_id == z["zone_id"], SensorReading.metric_code == "HUMIDITY", SensorReading.value.isnot(None)).order_by(desc(SensorReading.observed_at)).first()
            if z["pm10"] is not None and hum_sr:
                pm_hum_scatter.append({
                    "zone": f"{s.project_code} · {z['zone_code']}",
                    "pm10": z["pm10"],
                    "pm25": z["pm25"] or 0,
                    "humidity": round(float(hum_sr.value), 1),
                })

    # Operational Funnel: Alerts -> Acknowledged -> Interventions Initiated -> Completed
    funnel = [
        {"stage": "Alerts Generated", "count": len(all_alerts)},
        {"stage": "Alerts Acknowledged / Resolved", "count": sum(1 for a in all_alerts if a.status in ("ACKNOWLEDGED", "RESOLVED"))},
        {"stage": "Interventions Initiated", "count": len(ivs)},
        {"stage": "Interventions Completed", "count": iv_completed},
    ]

    # Portfolio Health Index (documented transparent dimensions)
    total_zones_count = sum(zone_risk_counts.values()) or 1
    safe_zones = zone_risk_counts.get("LOW", 0) + 0.5 * zone_risk_counts.get("MODERATE", 0)
    env_score = round((safe_zones / total_zones_count) * 100.0, 1)
    conn_score = round((online_devices / total_devices) * 100.0, 1) if total_devices else 0.0
    ops_score = round(((iv_completed + iv_active) / len(ivs)) * 100.0, 1) if ivs else 100.0
    portfolio_health_score = round(0.4 * env_score + 0.35 * conn_score + 0.25 * ops_score, 1)

    driver_allocation = [
        {"name": "Active / Available", "value": max(0, active_water_drivers - active_water_tasks)},
        {"name": "On Delivery", "value": active_water_tasks},
        {"name": "Inactive / Off-duty", "value": max(0, total_water_drivers - active_water_drivers)},
    ]

    projects_with_offline = len({d.site_id for d in db.query(Device).filter(Device.site_id.in_(site_ids), Device.enabled.is_(True)).all() if (not d.last_seen_at or (now() - d.last_seen_at).total_seconds() > 900)}) if site_ids else 0

    return {
        "last_synced_at": now().isoformat(),
        "latest_reading_at": latest_sr.observed_at.isoformat() if latest_sr and latest_sr.observed_at else None,
        "data_connection_status": "LIVE" if online_devices > 0 else "STALE" if stale_devices > 0 else "OFFLINE",
        "filter_organizations": [{"id": o.id, "name": o.name} for o in all_orgs],
        "filter_projects": [{"id": s.id, "name": s.name, "project_code": s.project_code, "organization_id": s.organization_id} for s in all_sites],
        "portfolio_health": {
            "score": portfolio_health_score,
            "environmental_score": env_score,
            "connectivity_score": conn_score,
            "operational_score": ops_score,
            "methodology": "Weighted: 40% Zone Environmental Compliance + 35% Sensor Connectivity + 25% Intervention Execution",
        },
        "executive": {
            "total_customers": len(orgs),
            "active_customers": sum(1 for o in orgs if o.status == "ACTIVE"),
            "total_projects": len(sites),
            "active_projects": sum(1 for s in sites if s.status == "ACTIVE"),
            "connected_devices": online_devices,
            "total_devices": total_devices,
            "active_site_managers": active_site_managers,
            "active_water_drivers": active_water_drivers,
            "total_water_drivers": total_water_drivers,
            "open_critical_high_alerts": open_critical_high,
            "active_interventions": iv_active,
            "revenue": round(total_revenue, 2),
        },
        "environmental": {
            "pm_series": _build_pm_series(db, site_ids, None, cutoff),
            "pm_hum_scatter": pm_hum_scatter,
            "zone_risk_distribution": [{"name": k, "value": v} for k, v in zone_risk_counts.items() if v > 0],
            "highest_risk_projects": highest_risk_projects,
            "project_comparison": project_comparison,
        },
        "operations": {
            "total_interventions": len(ivs),
            "completed_interventions": iv_completed,
            "pending_interventions": iv_pending,
            "failed_interventions": iv_failed,
            "active_interventions": iv_active,
            "avg_response_minutes": round(sum(resp_mins) / len(resp_mins), 1) if resp_mins else None,
            "success_rate_pct": round((successful_ivs / len(evaluated_ivs)) * 100.0, 1) if evaluated_ivs else None,
            "by_type": [{"name": k, "value": v} for k, v in iv_by_type.items()],
            "funnel": funnel,
            "high_risk_zones_without_intervention": high_risk_zones_no_iv,
        },
        "water": {
            "water_consumed_litres": round(water_consumed, 1),
            "estimated_water_saved_litres": estimated_water_saved,
            "freshwater_litres": round(freshwater, 1),
            "recycled_water_litres": round(recycled_water, 1),
            "freshwater_substitution_pct": round((recycled_water / water_consumed) * 100.0, 1) if water_consumed > 0 else 0.0,
            "pending_water_tasks": pending_water_tasks,
            "active_water_tasks": active_water_tasks,
            "completed_deliveries": completed_deliveries,
            "water_by_project": [{"name": c["name"], "size": max(1.0, c["water_usage_litres"]), "used": c["water_usage_litres"]} for c in customer_breakdown],
        },
        "driver_allocation": [d for d in driver_allocation if d["value"] > 0],
        "platform_health": {
            "registered_devices": total_devices,
            "online_devices": online_devices,
            "stale_devices": stale_devices,
            "offline_devices": offline_devices,
            "projects_with_offline": projects_with_offline,
            "offline_summary": f"{offline_devices} sensors offline across {projects_with_offline} projects" if offline_devices > 0 else "All registered sensors online",
        },
        "customer_breakdown": customer_breakdown,
        "prioritized_alerts": prioritized_alerts,
        "alert_severity_breakdown": [{"name": k, "value": v} for k, v in alert_severity_counts.items() if v > 0],
        "recent_activity": [
            {"action": x.action, "object_type": x.object_type, "created_at": x.created_at.isoformat()}
            for x in db.query(PlatformAuditLog).order_by(desc(PlatformAuditLog.created_at)).limit(10).all()
        ],
    }


def compute_customer_bi(
    db: Session,
    organization_id: str,
    site_id: str | None = None,
    zone_id: str | None = None,
    range_key: str = "All",
) -> dict[str, Any]:
    cutoff = _range_cutoff(range_key)
    all_sites = db.query(Site).filter_by(organization_id=organization_id).order_by(Site.name).all()
    sites = [s for s in all_sites if not site_id or site_id == "ALL" or s.id == site_id]
    site_ids = [s.id for s in sites]
    site_map = {s.id: s for s in all_sites}

    all_zones = db.query(Zone).filter(Zone.site_id.in_(site_ids)).order_by(Zone.zone_code).all() if site_ids else []
    zone_map = {z.id: z for z in all_zones}

    total_devices, online_devices, stale_devices, offline_devices = _device_counts_for_sites(db, site_ids)

    # PM averages in scope
    pm10_q = db.query(func.avg(SensorReading.value)).filter(SensorReading.site_id.in_(site_ids), SensorReading.metric_code == "PM10", SensorReading.value.isnot(None)) if site_ids else None
    pm25_q = db.query(func.avg(SensorReading.value)).filter(SensorReading.site_id.in_(site_ids), SensorReading.metric_code == "PM25", SensorReading.value.isnot(None)) if site_ids else None
    if zone_id and zone_id != "ALL" and pm10_q is not None:
        pm10_q = pm10_q.filter(SensorReading.zone_id == zone_id)
        pm25_q = pm25_q.filter(SensorReading.zone_id == zone_id)
    if cutoff and pm10_q is not None:
        pm10_q = pm10_q.filter(SensorReading.observed_at >= cutoff)
        pm25_q = pm25_q.filter(SensorReading.observed_at >= cutoff)
    avg_pm10 = round(float(pm10_q.scalar()), 1) if pm10_q is not None and pm10_q.scalar() is not None else None
    avg_pm25 = round(float(pm25_q.scalar()), 1) if pm25_q is not None and pm25_q.scalar() is not None else None

    # Alerts
    al_q = db.query(Alert).filter(Alert.site_id.in_(site_ids)) if site_ids else db.query(Alert).filter(False)
    if cutoff:
        al_q = al_q.filter(Alert.created_at >= cutoff)
    all_alerts = al_q.order_by(desc(Alert.created_at)).limit(200).all()
    unresolved_alerts = [a for a in all_alerts if a.status in ("ACTIVE", "ACKNOWLEDGED")]
    open_critical_high = sum(1 for a in unresolved_alerts if a.severity in ("CRITICAL", "HIGH"))

    # Interventions
    iv_q = db.query(Intervention).filter(Intervention.site_id.in_(site_ids)) if site_ids else db.query(Intervention).filter(False)
    if cutoff:
        iv_q = iv_q.filter(Intervention.created_at >= cutoff)
    ivs = iv_q.all()
    iv_active = sum(1 for i in ivs if i.status in ("ACTIVE", "APPROVED", "EXECUTING", "IN_PROGRESS"))
    iv_pending = sum(1 for i in ivs if i.status in ("DRAFT", "PENDING_APPROVAL"))
    iv_completed = sum(1 for i in ivs if i.status == "COMPLETED")
    iv_failed = sum(1 for i in ivs if i.status in ("FAILED", "CANCELLED", "REJECTED"))
    iv_by_type: dict[str, int] = {}
    for i in ivs:
        t = (i.intervention_type or "OTHER").replace("_", " ").title()
        iv_by_type[t] = iv_by_type.get(t, 0) + 1

    # Water & Tasks
    wt_q = db.query(WaterTask).filter(WaterTask.site_id.in_(site_ids)) if site_ids else db.query(WaterTask).filter(False)
    water_tasks = wt_q.all()
    pending_tasks = sum(1 for w in water_tasks if w.status in ("READY", "PENDING_APPROVAL", "OFFERED"))
    active_deliveries = sum(1 for w in water_tasks if w.status in ("ACCEPTED", "NAVIGATING", "ARRIVED", "SPRINKLER_ACTIVATED", "IN_PROGRESS"))
    completed_deliveries = sum(1 for w in water_tasks if w.status == "COMPLETED")

    rm_q = db.query(ResourceMeasurement).filter(ResourceMeasurement.site_id.in_(site_ids)) if site_ids else db.query(ResourceMeasurement).filter(False)
    if cutoff:
        rm_q = rm_q.filter(ResourceMeasurement.occurred_at >= cutoff)
    rms = rm_q.all()
    water_used = sum(float(r.quantity_litres or 0) for r in rms)
    recycled_water = sum(float(r.quantity_litres or 0) for r in rms if "RECYCLED" in (r.event_type or "").upper() or "RECYCLED" in (r.verification_source or "").upper())
    freshwater = max(0.0, water_used - recycled_water)

    # Project breakdown + Zone Risk + Needs Attention
    project_breakdown = []
    zone_risk_counts = {"CRITICAL": 0, "HIGH": 0, "MODERATE": 0, "LOW": 0, "UNKNOWN": 0}
    zone_risk_items = []
    needs_attention = []
    total_water_saved = 0.0
    total_cost_saved = 0.0
    high_attention_zones = 0

    for s in sites:
        dmap = dust_ai.compute_dust_risk_map(db, s)
        s_ivs_active_zones = {i.zone_id for i in ivs if i.site_id == s.id and i.status in ("ACTIVE", "APPROVED", "EXECUTING", "IN_PROGRESS", "DRAFT", "PENDING_APPROVAL")}
        z_list = [z for z in dmap["zones"] if not zone_id or zone_id == "ALL" or z["zone_id"] == zone_id]
        pm10s = [z["pm10"] for z in z_list if z["pm10"] is not None]
        pm25s = [z["pm25"] for z in z_list if z["pm25"] is not None]
        s_tot, s_on, _, _ = _device_counts_for_sites(db, [s.id])
        s_water = sum(float(r.quantity_litres or 0) for r in rms if r.site_id == s.id)
        s_targeted = sum(1 for i in ivs if i.site_id == s.id and (i.intervention_type or "").upper() in ("TARGETED_MISTING", "SWEEPER_CLEANING", "COVER_OR_RESCHEDULE", "DUST_CONTROL"))
        saved_l = round(s_targeted * 1450.0, 1)
        saved_inr = round(s_targeted * 1950.0, 1)
        total_water_saved += saved_l
        total_cost_saved += saved_inr

        last_obs = max((z["observed_at"] for z in z_list if z["observed_at"]), default=None)
        for z in z_list:
            lvl = z["combined_level"]
            zone_risk_counts[lvl] = zone_risk_counts.get(lvl, 0) + 1
            if lvl in ("HIGH", "CRITICAL"):
                high_attention_zones += 1
                if z["zone_id"] not in s_ivs_active_zones:
                    needs_attention.append({
                        "type": "HIGH_RISK_NO_INTERVENTION",
                        "severity": lvl,
                        "title": f"{z['zone_name']} ({s.project_code}) has {lvl} dust risk with no active intervention",
                        "site_id": s.id,
                        "target": "interventions",
                    })
            zone_risk_items.append({
                "site_id": s.id,
                "site_name": s.name,
                "zone_id": z["zone_id"],
                "zone_name": z["zone_name"],
                "risk_level": lvl,
                "pm10": z["pm10"],
                "pm25": z["pm25"],
            })

        project_breakdown.append({
            "id": s.id,
            "name": s.name,
            "project_code": s.project_code,
            "status": s.status,
            "avg_pm10": round(sum(pm10s) / len(pm10s), 1) if pm10s else 0.0,
            "avg_pm25": round(sum(pm25s) / len(pm25s), 1) if pm25s else 0.0,
            "devices": s_tot,
            "connected_devices": s_on,
            "sensor_availability_pct": round((s_on / s_tot) * 100.0, 1) if s_tot else 0.0,
            "last_reading_at": last_obs,
            "active_alerts": sum(1 for a in unresolved_alerts if a.site_id == s.id),
            "interventions": sum(1 for i in ivs if i.site_id == s.id),
            "water_used_litres": round(s_water, 1),
            "water_saved_litres": saved_l,
            "cost_saved_inr": saved_inr,
        })

    for a in unresolved_alerts[:4]:
        if a.severity in ("CRITICAL", "HIGH"):
            needs_attention.append({
                "type": "UNRESOLVED_ALERT",
                "severity": a.severity,
                "title": f"{a.title} ({site_map[a.site_id].project_code if a.site_id in site_map else ''})",
                "site_id": a.site_id,
                "target": "monitoring",
            })
    for wt in water_tasks:
        if wt.status in ("READY", "PENDING_APPROVAL", "OFFERED"):
            needs_attention.append({
                "type": "PENDING_WATER_TASK",
                "severity": "MODERATE",
                "title": f"Pending water delivery: {wt.title}",
                "site_id": wt.site_id,
                "target": "resources",
            })

    # Calculated Environmental Insights (only backed by real DB values)
    insights = []
    if high_attention_zones > 0:
        insights.append(f"{high_attention_zones} zone(s) currently require dust-control attention.")
    if avg_pm10 is not None:
        insights.append(f"Average PM10 across reporting sensors is {avg_pm10} µg/m³.")
    if offline_devices > 0:
        insights.append(f"{offline_devices} sensor(s) currently offline — verify connectivity.")
    if not insights:
        insights.append("All reporting zones are within normal dust thresholds.")

    # Workforce
    site_managers = db.query(func.count(func.distinct(SiteMembership.user_id))).join(Site, Site.id == SiteMembership.site_id).filter(Site.organization_id == organization_id, SiteMembership.role == "SITE_MANAGER", SiteMembership.status == "ACTIVE").scalar() or 0
    water_drivers = db.query(func.count(func.distinct(DriverSiteAssignment.driver_user_id))).join(Site, Site.id == DriverSiteAssignment.site_id).filter(Site.organization_id == organization_id, DriverSiteAssignment.is_active.is_(True)).scalar() or 0
    active_drivers = db.query(func.count(func.distinct(DriverProfile.user_id))).join(DriverSiteAssignment, DriverSiteAssignment.driver_user_id == DriverProfile.user_id).join(Site, Site.id == DriverSiteAssignment.site_id).filter(Site.organization_id == organization_id, DriverSiteAssignment.is_active.is_(True), DriverProfile.availability == "ACTIVE").scalar() or 0

    # Chronological Org Activity Feed
    audits = db.query(AuditLog).filter_by(organization_id=organization_id).order_by(desc(AuditLog.created_at)).limit(10).all()
    recent_activity = [
        {
            "action": a.action.replace("_", " ").title(),
            "entity_type": a.entity_type,
            "created_at": a.created_at.isoformat() if a.created_at else None,
        }
        for a in audits
    ]

    # Project Health Score (documented dimensions)
    total_z = sum(zone_risk_counts.values()) or 1
    safe_z = zone_risk_counts.get("LOW", 0) + 0.5 * zone_risk_counts.get("MODERATE", 0)
    env_score = round((safe_z / total_z) * 100.0, 1)
    conn_score = round((online_devices / total_devices) * 100.0, 1) if total_devices else 0.0
    ops_score = round(((iv_completed + iv_active) / len(ivs)) * 100.0, 1) if ivs else 100.0
    project_health_score = round(0.4 * env_score + 0.35 * conn_score + 0.25 * ops_score, 1)

    intervention_effectiveness = [
        {
            "id": i.id,
            "title": i.title,
            "status": i.status,
            "outcome": i.outcome,
            "water_used_litres": float(i.water_used_litres or i.water_target_litres or 0),
            "before_pm10": (i.before_readings or {}).get("pm10_ugm3") or (i.before_readings or {}).get("pm10"),
            "after_pm10": (i.after_readings or {}).get("pm10_ugm3") or (i.after_readings or {}).get("pm10"),
        }
        for i in ivs[:10]
    ]

    return {
        "last_updated_at": now().isoformat(),
        "data_connection_status": "LIVE" if online_devices > 0 else "STALE" if stale_devices > 0 else "OFFLINE",
        "filter_projects": [{"id": s.id, "name": s.name, "project_code": s.project_code} for s in all_sites],
        "filter_zones": [{"id": z.id, "name": z.name, "zone_code": z.zone_code, "site_id": z.site_id} for z in all_zones],
        "project_health": {
            "score": project_health_score,
            "environmental_score": env_score,
            "connectivity_score": conn_score,
            "operational_score": ops_score,
            "methodology": "40% Zone Environmental Compliance + 35% Sensor Connectivity + 25% Intervention Execution",
        },
        "intervention_effectiveness": intervention_effectiveness,
        "projects": len(sites),
        "active_projects": sum(1 for s in sites if s.status == "ACTIVE"),
        "critical_projects": len({a.site_id for a in unresolved_alerts if a.severity == "CRITICAL"}),
        "connected_devices": online_devices,
        "total_devices": total_devices,
        "avg_pm10": avg_pm10,
        "avg_pm25": avg_pm25,
        "open_alerts": len(unresolved_alerts),
        "open_critical_high_alerts": open_critical_high,
        "active_interventions": iv_active,
        "pending_interventions": iv_pending,
        "completed_interventions": iv_completed,
        "failed_interventions": iv_failed,
        "intervention_by_type": [{"name": k, "value": v} for k, v in iv_by_type.items()],
        "total_water_used_litres": round(water_used, 1),
        "total_water_saved_litres": round(total_water_saved, 1),
        "estimated_cost_saved_inr": round(total_cost_saved, 1),
        "freshwater_litres": round(freshwater, 1),
        "recycled_water_litres": round(recycled_water, 1),
        "freshwater_substitution_pct": round((recycled_water / water_used) * 100.0, 1) if water_used > 0 else 0.0,
        "pending_water_tasks": pending_tasks,
        "active_deliveries": active_deliveries,
        "completed_deliveries": completed_deliveries,
        "site_managers": site_managers,
        "water_drivers": water_drivers,
        "active_drivers": active_drivers,
        "pm_series": _build_pm_series(db, site_ids, zone_id, cutoff),
        "project_breakdown": project_breakdown,
        "zone_risk_breakdown": [{"name": k, "value": v} for k, v in zone_risk_counts.items() if v > 0],
        "zone_risk_items": zone_risk_items,
        "environmental_insights": insights,
        "needs_attention": needs_attention[:8],
        "recent_activity": recent_activity,
    }
