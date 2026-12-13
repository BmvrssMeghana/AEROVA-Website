import csv, hashlib, io, json, math, os, secrets, uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse, FileResponse
from sqlalchemy import desc, func, or_, select, text, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from .db import Base, DB_SCHEMA, engine, get_db
from .models import (Alert, AlertNote, AuditLog, DemoRequest, Device, DriverProfile, DriverSiteAssignment, Intervention, InterventionEvent, Invitation, Membership, Notification, SensorReading, SiteMedia,
                     PlatformAuditLog, CaptureMedia, CaptureSession, ReconstructionJob, ReconstructionVersion, ZoneBoundary, WaterTask, WaterTaskEvent, WaterTaskOffer,
                     Organization, Report, ResourceMeasurement, RiskAssessment, Site, SiteAsset,
                     SiteMapConfig, SiteMembership, TelemetryEvent, User, Zone, ZoneThreshold, now)
from .schemas import AlertAction, CustomerCreate, DemoRequestCreate, DeviceProvision, InterventionCreate, InvitationAccept, InvitationActivation, InvitationCreate, Login, PlatformInvitationCreate, PlatformUserAssignmentUpdate, Signup, SiteAssignments, SiteCreate, Telemetry, WaterTaskCreate, WaterTaskOfferCreate, WaterTaskTransition, ZoneCreate
from .security import current_user, create_access_token, hash_password, membership_for, platform_admin, require_platform_admin, require_role, site_for_user, verify_password
from . import wokwi_bridge, dust_ai, ai_providers, bi_analytics

app = FastAPI(title="AEROVA API", version="1.0.0", openapi_url="/api/v1/openapi.json", docs_url="/api/v1/docs")
allowed_origins = [origin.strip() for origin in os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",") if origin.strip()]
default_local_origin_regex = "" if os.getenv("AEROVA_ENV", "development").lower() == "production" else r"https?://(localhost|127\.0\.0\.1)(:\d+)?"
local_origin_regex = os.getenv("CORS_ORIGIN_REGEX", default_local_origin_regex) or None
app.add_middleware(CORSMiddleware, allow_origins=allowed_origins, allow_origin_regex=local_origin_regex, allow_credentials=True, allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"], allow_headers=["Authorization", "Content-Type", "X-Device-Credential", "X-Request-ID"])
API = "/api/v1"
UPLOAD_ROOT = Path(os.getenv("AEROVA_UPLOAD_DIR", "./private_uploads")).resolve()
DB_TABLE_PREFIX = f"{DB_SCHEMA}." if engine.dialect.name == "postgresql" else ""
DEVICE_ONLINE_WINDOW = timedelta(minutes=15)
ROLES_ADMIN = {"CUSTOMER_MANAGER"}
ROLES_MANAGE = {"CUSTOMER_MANAGER"}
ROLES_OPERATOR = {"CUSTOMER_MANAGER", "SITE_MANAGER"}

@app.on_event("startup")
def ensure_capture_tables():
    Base.metadata.create_all(
        bind=engine,
        tables=[
            CaptureSession.__table__, CaptureMedia.__table__,
            ReconstructionJob.__table__, ReconstructionVersion.__table__,
            ZoneBoundary.__table__,
        ],
    )

@app.get(f"{API}/health")
def health(db: Session = Depends(get_db)):
    try:
        db.execute(select(func.now()))
        database = "connected"
    except Exception:
        database = "unavailable"
    return {"status": "ok" if database == "connected" else "degraded", "database": database, "timestamp": now().isoformat()}

def model_dict(obj, fields):
    return {key: getattr(obj, key) for key in fields}

def audit(db, org_id, actor_id, action, object_type, object_id=None, details=None):
    db.add(AuditLog(organization_id=org_id, actor_id=actor_id, action=action, object_type=object_type, object_id=object_id, details=details or {}))

def orgs_for(db, user):
    if user.role == "CUSTOMER_MANAGER":
        rows = db.query(Membership, Organization).join(
            Organization, Organization.id == Membership.organization_id
        ).filter(
            Membership.user_id == user.id,
            Membership.status == "ACTIVE",
            Organization.status == "ACTIVE",
        ).all()
        return [
            {"id": org.id, "name": org.name, "role": membership.role,
             "industry": org.industry, "org_type": org.org_type}
            for membership, org in rows
        ]

    if user.role == "SITE_MANAGER":
        rows = db.query(Organization).join(
            Site, Site.organization_id == Organization.id
        ).join(
            SiteMembership, SiteMembership.site_id == Site.id
        ).filter(
            SiteMembership.user_id == user.id,
            SiteMembership.role == "SITE_MANAGER",
            SiteMembership.status == "ACTIVE",
            Organization.status == "ACTIVE",
        ).distinct().all()
    elif user.role == "WATER_DRIVER":
        rows = db.query(Organization).join(
            Site, Site.organization_id == Organization.id
        ).join(
            DriverSiteAssignment, DriverSiteAssignment.site_id == Site.id
        ).filter(
            DriverSiteAssignment.driver_user_id == user.id,
            DriverSiteAssignment.is_active.is_(True),
            Organization.status == "ACTIVE",
        ).distinct().all()
    else:
        rows = []
    return [
        {"id": org.id, "name": org.name, "role": user.role,
         "industry": org.industry, "org_type": org.org_type}
        for org in rows
    ]

def role_for_user(db, user):
    role = user.role
    return role if role in {"AEROVA_ADMIN", "CUSTOMER_MANAGER", "SITE_MANAGER", "WATER_DRIVER"} else None

@app.post(f"{API}/auth/signup", status_code=201)
def signup(body: Signup, db: Session = Depends(get_db)):
    email = body.email.lower()
    if db.query(User).filter(func.lower(User.email) == email).first(): raise HTTPException(409, "An account with this email already exists")
    user = User(full_name=body.full_name.strip(), email=email, phone=body.phone, role="CUSTOMER_MANAGER", password_hash=hash_password(body.password), status="ACTIVE")
    org = Organization(name=body.company_name.strip(), industry=body.industry, organization_type=body.organization_type, operating_location=body.operating_location)
    db.add_all([user, org]); db.flush()
    db.add(Membership(organization_id=org.id, user_id=user.id, role="CUSTOMER_MANAGER"))
    audit(db, org.id, user.id, "ORGANIZATION_CREATED", "organization", org.id)
    db.commit()
    response_user=public_user(user, org.id, "CUSTOMER_MANAGER");response_user["company_name"]=org.name
    return {"access_token": create_access_token(user.id), "token_type": "bearer", "expires_in": 900,
            "user": response_user, "organizations": orgs_for(db, user), "sites": [], "next_step": "site_setup"}

@app.post(f"{API}/demo-requests", status_code=201)
def create_demo_request(body: DemoRequestCreate, db: Session = Depends(get_db)):
    message = body.message or ""
    if body.location:
        message = f"Location: {body.location}\n{message}".strip()
    message = f"Consent to follow up: {body.consented}\n{message}".strip()
    item=DemoRequest(name=body.name,company=body.company,email=body.email.lower(),phone=body.phone,project_type=body.project_type,message=message,status="NEW")
    db.add(item);db.commit();db.refresh(item)
    return {"id":item.id,"status":"received","created_at":item.created_at.isoformat()}

def public_user(user, org_id=None, role=None):
    return {"id": str(user.id), "full_name": user.full_name, "email": user.email, "phone": user.phone, "designation": user.designation, "organization_id": str(org_id) if org_id else None, "company_name": None, "role": role or user.role, "status": user.status, "last_login_at": user.last_login_at.isoformat() if user.last_login_at else None}

@app.post(f"{API}/auth/login")
def login(body: Login, db: Session = Depends(get_db)):
    user = db.query(User).filter(func.lower(User.email) == body.email.lower()).first()
    if not user or not verify_password(body.password, user.password_hash): raise HTTPException(401, "Email or password is incorrect")
    if not user.is_active: raise HTTPException(403, "This account is disabled. Contact your customer administrator.")
    user.last_login_at=now();db.commit()
    orgs = orgs_for(db, user)
    primary = orgs[0] if orgs else None
    sites = sites_for(db, user)
    response_user = public_user(user, primary["id"] if primary else None, role_for_user(db,user))
    response_user["company_name"] = primary["name"] if primary else None
    role=role_for_user(db,user)
    if not role:raise HTTPException(403,"This account has no active AEROVA role. Contact your customer administrator.")
    response_user["role"]=role
    return {"access_token": create_access_token(user.id), "token_type": "bearer", "expires_in": 900, "user": response_user, "organizations": orgs, "sites": sites, "next_step": "site_setup" if role=="CUSTOMER_MANAGER" and not sites else "dashboard"}

def sites_for(db, user):
    org_ids = [x["id"] for x in orgs_for(db, user)]
    if not org_ids: return []
    if user.role == "CUSTOMER_MANAGER":
        q = db.query(Site).filter(Site.organization_id.in_(org_ids))
    elif user.role == "SITE_MANAGER":
        q = db.query(Site).join(SiteMembership, SiteMembership.site_id == Site.id).filter(
            SiteMembership.user_id == user.id,
            SiteMembership.role == "SITE_MANAGER",
            SiteMembership.status == "ACTIVE",
        )
    elif user.role == "WATER_DRIVER":
        q = db.query(Site).join(DriverSiteAssignment, DriverSiteAssignment.site_id == Site.id).filter(
            DriverSiteAssignment.driver_user_id == user.id,
            DriverSiteAssignment.is_active.is_(True),
        )
    else:
        return []
    return [site_json(site, db) for site in q.distinct().order_by(Site.name).all()]

def site_json(site, db):
    thresholds = {}
    rows = db.query(ZoneThreshold).join(Zone, Zone.id == ZoneThreshold.zone_id).filter(
        Zone.site_id == site.id,
        ZoneThreshold.is_enabled.is_(True),
    ).all()
    for row in rows:
        thresholds.setdefault(row.metric_code, []).append({
            "zone_id": str(row.zone_id),
            "warning_value": row.warning_value,
            "critical_value": row.critical_value,
            "unit": row.unit,
            "persistence_seconds": row.persistence_seconds,
            "recovery_value": row.recovery_value,
        })
    return {
        "id": str(site.id),
        "organization_id": str(site.organization_id),
        "project_code": site.project_code,
        "name": site.name,
        "project_type": site.project_type,
        "description": site.description,
        "address": site.address,
        "city": site.city,
        "state": site.state,
        "country": site.country,
        "latitude": site.latitude,
        "longitude": site.longitude,
        "area_acres": site.area_acres,
        "built_up_area_sqft": site.built_up_area_sqft,
        "phase": site.phase,
        "status": site.status,
        "start_date": site.start_date.isoformat() if site.start_date else None,
        "expected_end_date": site.expected_end_date.isoformat() if site.expected_end_date else None,
        "operating_start": site.operating_start.isoformat() if site.operating_start else None,
        "operating_end": site.operating_end.isoformat() if site.operating_end else None,
        "timezone": site.timezone,
        "nearby_receptors": site.nearby_receptors,
        "thresholds": thresholds,
    }

@app.get(f"{API}/me")
def me(user: User = Depends(current_user), db: Session = Depends(get_db)):
    orgs = orgs_for(db, user); primary = orgs[0] if orgs else None
    result = public_user(user, primary["id"] if primary else None, role_for_user(db,user))
    result["company_name"] = primary["name"] if primary else None
    return {**result, "organizations": orgs, "sites": sites_for(db, user)}

@app.get(f"{API}/organizations")
def list_organizations(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return orgs_for(db, user)

@app.patch(f"{API}/organizations/{{organization_id}}")
def update_organization(organization_id: str, body: dict[str, Any], user: User = Depends(current_user), db: Session = Depends(get_db)):
    membership=membership_for(db,user,organization_id);require_role(membership,ROLES_ADMIN)
    org=db.get(Organization,organization_id)
    for key in ("name","industry","organization_type","operating_location"):
        if key in body:setattr(org,key,body[key])
    audit(db,org.id,user.id,"ORGANIZATION_UPDATED","organization",org.id,{"fields":list(body.keys())});db.commit();db.refresh(org)
    return {"id":org.id,"name":org.name,"industry":org.industry,"organization_type":org.organization_type,"operating_location":org.operating_location}

@app.post(f"{API}/invitations", status_code=201)
def create_invitation(body: InvitationCreate, user: User=Depends(current_user), db: Session=Depends(get_db)):
    if body.role == "CUSTOMER_MANAGER": raise HTTPException(403,"Only an AEROVA Admin can invite a Customer Manager")
    if body.site_id:
        site=site_for_user(db,user,body.site_id);org_id=site.organization_id
        require_role(membership_for(db,user,org_id),ROLES_MANAGE)
    else:
        orgs=orgs_for(db,user)
        if not orgs:raise HTTPException(404,"Organization not found")
        org_id=orgs[0]["id"];require_role(membership_for(db,user,org_id),ROLES_ADMIN)
    if not body.site_id: raise HTTPException(422,"Site Manager and Water Driver invitations must be assigned to a site")
    raw=secrets.token_urlsafe(32);inv=Invitation(organization_id=org_id,site_id=body.site_id,email=body.email.lower(),role=body.role,token_hash=hashlib.sha256(raw.encode()).hexdigest(),status="PENDING",expires_at=now()+timedelta(days=7),invited_by=user.id)
    db.add(inv);db.flush();audit(db,org_id,user.id,"INVITATION_CREATED","invitation",inv.id,{"email":inv.email,"role":inv.role,"site_id":inv.site_id});db.commit()
    return {"id":inv.id,"email":inv.email,"role":inv.role,"site_id":inv.site_id,"expires_at":inv.expires_at.isoformat(),"delivery":"EMAIL_PROVIDER_NOT_CONFIGURED","development_token":raw if os.getenv("AEROVA_ENV","development")!="production" else None}

@app.get(f"{API}/invitations")
def list_invitations(organization_id:str,user:User=Depends(current_user),db:Session=Depends(get_db)):
    require_role(membership_for(db,user,organization_id),ROLES_ADMIN)
    return [{"id":i.id,"email":i.email,"role":i.role,"site_id":i.site_id,"status":i.status,"expires_at":i.expires_at.isoformat()} for i in db.query(Invitation).filter_by(organization_id=organization_id).order_by(desc(Invitation.created_at)).limit(300).all()]

@app.post(f"{API}/invitations/accept")
def accept_invitation(body:InvitationAccept,user:User=Depends(current_user),db:Session=Depends(get_db)):
    token_hash=hashlib.sha256(body.token.encode()).hexdigest();inv=db.query(Invitation).filter_by(token_hash=token_hash).first()
    if not inv or inv.status!="PENDING" or inv.expires_at<now():raise HTTPException(400,"Invitation is invalid, expired or already used")
    if inv.email.lower()!=user.email.lower():raise HTTPException(403,"Invitation email does not match the signed-in account")
    if not db.query(Membership).filter_by(organization_id=inv.organization_id,user_id=user.id).first():db.add(Membership(organization_id=inv.organization_id,user_id=user.id,role=inv.role))
    if inv.role=="SITE_MANAGER" and inv.site_id and not db.query(SiteMembership).filter_by(site_id=inv.site_id,user_id=user.id).first():db.add(SiteMembership(site_id=inv.site_id,user_id=user.id,role="SITE_MANAGER"))
    if inv.role=="WATER_DRIVER":
        profile=db.query(DriverProfile).filter_by(user_id=user.id).first()
        if not profile:db.add(DriverProfile(user_id=user.id,availability="INACTIVE"))
        if inv.site_id and not db.query(DriverSiteAssignment).filter_by(user_id=user.id,site_id=inv.site_id).first():db.add(DriverSiteAssignment(site_id=inv.site_id,user_id=user.id,assigned_by=inv.invited_by,is_active=True))
    inv.status="ACCEPTED";audit(db,inv.organization_id,user.id,"INVITATION_ACCEPTED","invitation",inv.id,{"role":inv.role,"site_id":inv.site_id});db.commit()
    return {"status":"accepted","organization_id":inv.organization_id,"site_id":inv.site_id,"role":inv.role}

@app.post(f"{API}/invitations/activate",status_code=201)
def activate_invitation(body:InvitationActivation,db:Session=Depends(get_db)):
    token_hash=hashlib.sha256(body.token.encode()).hexdigest();inv=db.query(Invitation).filter_by(token_hash=token_hash).with_for_update().first()
    if not inv or inv.status!="PENDING" or inv.expires_at<now():raise HTTPException(400,"Invitation is invalid, expired or already used")
    if db.query(User).filter(func.lower(User.email)==inv.email.lower()).first():raise HTTPException(409,"An account already exists for this email. Sign in and accept the invitation.")
    org=db.get(Organization,inv.organization_id)
    if not org or org.status!="ACTIVE":raise HTTPException(403,"This customer account is not active")
    user=User(full_name=body.full_name.strip(),email=inv.email.lower(),phone=body.phone,password_hash=hash_password(body.password),status="ACTIVE",is_active=True)
    db.add(user);db.flush();db.add(Membership(organization_id=org.id,user_id=user.id,role=inv.role))
    if inv.role=="SITE_MANAGER" and inv.site_id:db.add(SiteMembership(site_id=inv.site_id,user_id=user.id,role="SITE_MANAGER"))
    if inv.role=="WATER_DRIVER":
        db.add(DriverProfile(user_id=user.id,phone=body.phone,availability="INACTIVE"))
        if inv.site_id:db.add(DriverSiteAssignment(site_id=inv.site_id,user_id=user.id,assigned_by=inv.invited_by,is_active=True))
    inv.status="ACCEPTED"
    audit(db,org.id,user.id,"INVITATION_ACCEPTED","invitation",inv.id,{"role":inv.role,"site_id":inv.site_id});db.commit()
    user_info=public_user(user,org.id,inv.role);user_info["company_name"]=org.name
    return {"access_token":create_access_token(user.id),"token_type":"bearer","expires_in":900,"user":user_info,"organizations":orgs_for(db,user),"sites":sites_for(db,user),"next_step":"dashboard"}

@app.get(f"{API}/sites")
def list_sites(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return sites_for(db, user)

@app.post(f"{API}/sites", status_code=201)
def create_site(body: SiteCreate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    membership = membership_for(db, user, body.organization_id); require_role(membership, ROLES_MANAGE)
    if db.query(Site).filter_by(organization_id=body.organization_id, project_code=body.project_code).first(): raise HTTPException(409, "Project code already exists in this organization")
    site = Site(
        organization_id=body.organization_id,
        project_code=body.project_code,
        name=body.name,
        project_type=body.project_type,
        description=body.description,
        address=body.address,
        city=body.city,
        state=body.state,
        country=body.country,
        latitude=body.latitude,
        longitude=body.longitude,
        area_acres=body.area_acres,
        built_up_area_sqft=body.built_up_area_sqft,
        phase=body.phase,
        status=body.status,
        start_date=body.start_date,
        expected_end_date=body.expected_end_date,
        operating_start=body.operating_start,
        operating_end=body.operating_end,
        timezone=body.timezone,
        nearby_receptors=body.nearby_receptors,
    )
    db.add(site); db.flush()
    audit(db, body.organization_id, user.id, "SITE_CREATED", "site", site.id)
    db.commit(); db.refresh(site)
    return site_json(site, db)

@app.get(f"{API}/sites/{{site_id}}")
def get_site(site_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return site_json(site_for_user(db, user, site_id), db)

@app.patch(f"{API}/sites/{{site_id}}")
def update_site(site_id: str, body: dict[str, Any], user: User = Depends(current_user), db: Session = Depends(get_db)):
    site = site_for_user(db, user, site_id); membership = membership_for(db, user, site.organization_id); require_role(membership, ROLES_MANAGE)
    if "thresholds" in body:
        if membership.role != "CUSTOMER_MANAGER":
            raise HTTPException(403, "Only the Customer Manager can change site thresholds")
        thresholds = body["thresholds"]
        if not isinstance(thresholds, dict):
            raise HTTPException(422, "Thresholds must be an object")
        zones = db.query(Zone).filter_by(site_id=site.id).all()
        for zone in zones:
            for metric_code, warning_key, critical_key in (
                ("pm25_ug_m3", "pm25_warning", "pm25_critical"),
                ("pm10_ug_m3", "pm10_warning", "pm10_critical"),
            ):
                if warning_key not in thresholds and critical_key not in thresholds:
                    continue
                row = db.query(ZoneThreshold).filter_by(zone_id=zone.id, metric_code=metric_code).first()
                if row is None:
                    row = ZoneThreshold(zone_id=zone.id, metric_code=metric_code, unit="µg/m³")
                    db.add(row)
                warning = thresholds.get(warning_key)
                critical = thresholds.get(critical_key)
                row.warning_value = warning if warning not in ("", None) else None
                row.critical_value = critical if critical not in ("", None) else None
                row.is_enabled = row.warning_value is not None or row.critical_value is not None
    # Project ID (project_code) and internal IDs are strictly immutable
    allowed = {
        "name", "project_type", "description", "address", "city", "state",
        "country", "latitude", "longitude", "area_acres", "built_up_area_sqft", "phase",
        "status", "start_date", "expected_end_date", "operating_start", "operating_end",
        "timezone", "nearby_receptors",
    }
    for key, value in body.items():
        if key in allowed: setattr(site, key, value)
    audit(db, site.organization_id, user.id, "SITE_UPDATED", "site", site.id, {"fields": list(body.keys())}); db.commit(); db.refresh(site)
    return site_json(site, db)

@app.get(f"{API}/sites/{{site_id}}/zones")
def get_zones(site_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    site = site_for_user(db, user, site_id)
    return [zone_json(z) for z in db.query(Zone).filter_by(site_id=site.id).order_by(Zone.zone_code).all()]

def zone_json(z): return {"id": z.id, "site_id": z.site_id, "zone_code": z.zone_code, "name": z.name, "zone_type": z.zone_type, "description": z.description, "centroid_lat": z.centroid_lat, "centroid_lon": z.centroid_lon, "risk_level": z.risk_level, "area_sq_m": z.area_sq_m, "boundary_geojson": z.boundary_geojson, "status": z.status}

@app.post(f"{API}/sites/{{site_id}}/zones", status_code=201)
def add_zone(site_id: str, body: ZoneCreate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    site = site_for_user(db, user, site_id); require_role(membership_for(db, user, site.organization_id), ROLES_MANAGE)
    if db.query(Zone).filter_by(site_id=site_id, zone_code=body.zone_code).first(): raise HTTPException(409, "Zone code already exists")
    zone = Zone(site_id=site_id, **body.model_dump()); db.add(zone); audit(db, site.organization_id, user.id, "ZONE_CREATED", "zone", zone.id); db.commit(); db.refresh(zone)
    return zone_json(zone)

@app.patch(f"{API}/zones/{{zone_id}}")
def update_zone(zone_id: str, body: dict[str, Any], user: User = Depends(current_user), db: Session = Depends(get_db)):
    zone = db.get(Zone, zone_id)
    if not zone: raise HTTPException(404, "Zone not found")
    site = site_for_user(db, user, zone.site_id); require_role(membership_for(db, user, site.organization_id), ROLES_MANAGE)
    # Zone ID and zone_code are strictly immutable
    for key in ("name", "zone_type", "description", "centroid_lat", "centroid_lon", "risk_level", "area_sq_m", "boundary_geojson", "status"):
        if key in body: setattr(zone, key, body[key])
    audit(db, site.organization_id, user.id, "ZONE_UPDATED", "zone", zone.id, {"fields": list(body.keys())}); db.commit(); db.refresh(zone)
    return zone_json(zone)

def _clear_fk_references(db: Session, fk_col: str, fk_val: str, nullify_tables: tuple[str, ...], delete_tables: tuple[str, ...] = ()):
    for tbl in nullify_tables:
        key = f"{DB_TABLE_PREFIX}{tbl}" if DB_TABLE_PREFIX else tbl
        table_obj = Base.metadata.tables.get(key)
        if table_obj is not None and fk_col in table_obj.c:
            db.execute(table_obj.update().where(table_obj.c[fk_col] == fk_val).values({fk_col: None}))
    for tbl in delete_tables:
        key = f"{DB_TABLE_PREFIX}{tbl}" if DB_TABLE_PREFIX else tbl
        table_obj = Base.metadata.tables.get(key)
        if table_obj is not None and fk_col in table_obj.c:
            db.execute(table_obj.delete().where(table_obj.c[fk_col] == fk_val))

@app.delete(f"{API}/zones/{{zone_id}}")
def delete_zone(zone_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    zone = db.get(Zone, zone_id)
    if not zone: raise HTTPException(404, "Zone not found")
    site = site_for_user(db, user, zone.site_id); require_role(membership_for(db, user, site.organization_id), ROLES_MANAGE)
    _clear_fk_references(
        db,
        "zone_id",
        zone.id,
        nullify_tables=("devices", "site_media", "construction_activities", "site_schedules", "alerts", "interventions", "water_tasks", "water_resource_events", "sensor_readings", "telemetry_events", "risk_assessments", "predictions", "site_photo_annotations", "equipment", "workers", "vehicles"),
        delete_tables=("zone_thresholds", "site_manager_zone_assignments", "zone_spatial_boundaries", "reconstruction_versions", "reconstruction_jobs", "capture_sessions"),
    )
    audit(db, site.organization_id, user.id, "ZONE_DELETED", "zone", zone.id, {"zone_code": zone.zone_code, "name": zone.name})
    db.delete(zone); db.commit()
    return {"status": "deleted", "id": zone_id}

@app.put(f"{API}/sites/{{site_id}}/map")
def save_map(site_id: str, body: dict[str, Any], user: User = Depends(current_user), db: Session = Depends(get_db)):
    site = site_for_user(db, user, site_id); require_role(membership_for(db, user, site.organization_id), ROLES_MANAGE)
    boundary = body.get("boundary_geojson")
    if boundary and (boundary.get("type") != "Polygon" or not boundary.get("coordinates")):
        raise HTTPException(422, "Boundary must be a GeoJSON Polygon using WGS84 longitude/latitude coordinates")
    config = db.query(SiteMapConfig).filter_by(site_id=site_id).first() or SiteMapConfig(site_id=site_id)
    config.geometry_geojson = boundary
    config.boundary_name = body.get("boundary_name", config.boundary_name)
    config.version = (config.version or 0) + 1
    db.add(config); audit(db, site.organization_id, user.id, "SITE_MAP_SAVED", "site_map", config.id, {"version": config.version}); db.commit()
    return {"site_id": site_id, "boundary_name": config.boundary_name, "boundary_geojson": config.geometry_geojson, "version": config.version}

@app.get(f"{API}/sites/{{site_id}}/assets")
def list_assets(site_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    site = site_for_user(db, user, site_id)
    rows = db.query(SiteAsset).filter_by(site_id=site.id).order_by(desc(SiteAsset.is_primary), desc(SiteAsset.created_at)).all()
    return [{
        "id": a.id,
        "site_id": a.site_id,
        "filename": a.filename,
        "mime_type": a.mime_type,
        "asset_type": a.asset_type,
        "is_primary": bool(a.is_primary),
        "georeference": a.georeference or {},
        "uploaded_at": a.created_at.isoformat() if a.created_at else None,
        "preview_url": f"{API}/assets/{a.id}",
    } for a in rows]

@app.post(f"{API}/sites/{{site_id}}/assets", status_code=201)
async def upload_asset(
    site_id: str,
    file: UploadFile = File(...),
    asset_type: str = "SITE_PLAN",
    width_meters: float | None = None,
    height_meters: float | None = None,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    site = site_for_user(db, user, site_id); require_role(membership_for(db, user, site.organization_id), ROLES_MANAGE)
    filename = Path(file.filename or "upload").name
    ext = Path(filename).suffix.lower()
    accepted = {".png": ("image/png", b"\x89PNG\r\n\x1a\n"), ".jpg": ("image/jpeg", b"\xff\xd8\xff"), ".jpeg": ("image/jpeg", b"\xff\xd8\xff"), ".pdf": ("application/pdf", b"%PDF-")}
    if ext not in accepted: raise HTTPException(415, "Supported formats are PNG, JPG, JPEG and PDF")
    data = await file.read(20 * 1024 * 1024 + 1)
    if len(data) > 20 * 1024 * 1024: raise HTTPException(413, "Maximum upload size is 20 MB")
    mime, magic = accepted[ext]
    if not data.startswith(magic): raise HTTPException(415, "File contents do not match the file type")
    directory = (UPLOAD_ROOT / site.id).resolve(); directory.mkdir(parents=True, exist_ok=True)
    object_name = f"{uuid.uuid4().hex}{ext}"; path = (directory / object_name).resolve()
    if directory not in path.parents: raise HTTPException(400, "Invalid file name")
    path.write_bytes(data)
    if asset_type == "SITE_PLAN":
        db.query(SiteAsset).filter_by(site_id=site.id, layout_name="SITE_PLAN").update({"is_primary": False})
    georef = {}
    if width_meters and width_meters > 0: georef["width_meters"] = float(width_meters)
    if height_meters and height_meters > 0: georef["height_meters"] = float(height_meters)
    asset = SiteAsset(site_id=site.id, object_key=str(path), filename=filename, mime_type=mime, asset_type=asset_type, is_primary=True, georeference=georef, uploaded_by=user.id, created_at=now())
    db.add(asset); audit(db, site.organization_id, user.id, "SITE_LAYOUT_UPLOADED", "site_layout", asset.id, {"filename": filename, "asset_type": asset_type}); db.commit(); db.refresh(asset)
    return {"id": asset.id, "filename": filename, "mime_type": mime, "size_bytes": len(data), "asset_type": asset.asset_type, "is_primary": bool(asset.is_primary), "georeference": asset.georeference or {}, "created_at": asset.created_at.isoformat(), "preview_url": f"{API}/assets/{asset.id}"}

@app.patch(f"{API}/assets/{{asset_id}}/georeference")
def update_asset_georeference(asset_id: str, body: dict[str, Any], user: User = Depends(current_user), db: Session = Depends(get_db)):
    asset = db.get(SiteAsset, asset_id)
    if not asset: raise HTTPException(404, "Asset not found")
    site = site_for_user(db, user, asset.site_id); require_role(membership_for(db, user, site.organization_id), ROLES_MANAGE)
    georef = dict(asset.georeference or {})
    for key in ("width_meters", "height_meters", "image_width", "image_height", "scale_note"):
        if key in body: georef[key] = body[key]
    asset.georeference = georef
    if body.get("is_primary"):
        db.query(SiteAsset).filter_by(site_id=site.id).update({"is_primary": False})
        asset.is_primary = True
    audit(db, site.organization_id, user.id, "SITE_LAYOUT_CALIBRATED", "site_layout", asset.id, georef); db.commit(); db.refresh(asset)
    return {"id": asset.id, "georeference": asset.georeference or {}, "is_primary": bool(asset.is_primary)}

@app.delete(f"{API}/assets/{{asset_id}}")
def delete_asset(asset_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    asset = db.get(SiteAsset, asset_id)
    if not asset: raise HTTPException(404, "Asset not found")
    site = site_for_user(db, user, asset.site_id); require_role(membership_for(db, user, site.organization_id), ROLES_MANAGE)
    path = Path(asset.object_key).resolve()
    audit(db, site.organization_id, user.id, "SITE_LAYOUT_DELETED", "site_layout", asset.id, {"filename": asset.filename})
    db.delete(asset); db.commit()
    if path.is_file(): path.unlink(missing_ok=True)
    return {"status": "deleted", "id": asset_id}

@app.post(f"{API}/sites/{{site_id}}/media", status_code=201)
async def upload_site_media(
    site_id: str,
    file: UploadFile = File(...),
    zone_id: str | None = Form(default=None),
    media_type: str = Form(default="PHOTO"),
    captured_at: datetime | None = Form(default=None),
    title: str | None = Form(default=None),
    description: str | None = Form(default=None),
    camera_metadata: str | None = Form(default=None),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    site = site_for_user(db, user, site_id)
    require_role(membership_for(db, user, site.organization_id), ROLES_OPERATOR)
    zone = db.query(Zone).filter_by(id=zone_id, site_id=site.id).first() if zone_id else None
    if zone_id and not zone:
        raise HTTPException(422, "Zone does not belong to this site")

    media_type = media_type.upper()
    extensions = {
        "PHOTO": {".jpg", ".jpeg", ".png"},
        "DRONE_IMAGE": {".jpg", ".jpeg", ".png", ".tif", ".tiff"},
        "PANORAMA": {".jpg", ".jpeg", ".png"},
        "VIDEO": {".mp4", ".mov", ".webm"},
        "SITE_PLAN": {".pdf", ".png", ".jpg", ".jpeg"},
        "DOCUMENT": {".pdf", ".docx", ".xlsx", ".csv"},
        "THREE_D_MODEL": {".glb", ".gltf", ".obj", ".ply", ".splat"},
    }
    if media_type not in extensions:
        raise HTTPException(422, "Unsupported site media type")
    filename = Path(file.filename or "upload").name
    extension = Path(filename).suffix.lower()
    if extension not in extensions[media_type]:
        raise HTTPException(415, f"File extension is not supported for {media_type.lower().replace('_', ' ')}")

    image_limit = int(os.getenv("AEROVA_IMAGE_UPLOAD_LIMIT_MB", "20")) * 1024 * 1024
    video_limit = int(os.getenv("AEROVA_VIDEO_UPLOAD_LIMIT_MB", "200")) * 1024 * 1024
    model_limit = int(os.getenv("AEROVA_MODEL_UPLOAD_LIMIT_MB", "500")) * 1024 * 1024
    limit = model_limit if media_type == "THREE_D_MODEL" else video_limit if media_type == "VIDEO" else image_limit
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(413, f"Maximum upload size is {limit // (1024 * 1024)} MB")

    mime_types = {
        ".jpg": ("image/jpeg", b"\xff\xd8\xff"),
        ".jpeg": ("image/jpeg", b"\xff\xd8\xff"),
        ".png": ("image/png", b"\x89PNG\r\n\x1a\n"),
        ".pdf": ("application/pdf", b"%PDF-"),
        ".webm": ("video/webm", b"\x1a\x45\xdf\xa3"),
        ".glb": ("model/gltf-binary", b"glTF"),
        ".tif": ("image/tiff", b"II*\x00"),
        ".tiff": ("image/tiff", b"II*\x00"),
        ".obj": ("model/obj", None),
        ".ply": ("application/octet-stream", b"ply"),
        ".splat": ("application/octet-stream", None),
        ".gltf": ("model/gltf+json", b"{"),
        ".mp4": ("video/mp4", b"ftyp"),
        ".mov": ("video/quicktime", b"ftyp"),
        ".docx": ("application/vnd.openxmlformats-officedocument.wordprocessingml.document", b"PK"),
        ".xlsx": ("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", b"PK"),
        ".csv": ("text/csv", None),
    }
    mime, signature = mime_types[extension]
    if signature and signature not in data[:16]:
        raise HTTPException(415, "File contents do not match the file type")

    parsed_cam = {}
    if camera_metadata:
        try:
            parsed_cam = json.loads(camera_metadata)
            if not isinstance(parsed_cam, dict): parsed_cam = {}
        except Exception:
            parsed_cam = {}

    directory = (UPLOAD_ROOT / "media" / site.id).resolve()
    directory.mkdir(parents=True, exist_ok=True)
    object_name = f"{uuid.uuid4().hex}{extension}"
    path = (directory / object_name).resolve()
    if directory not in path.parents:
        raise HTTPException(400, "Invalid file name")
    path.write_bytes(data)
    media_id = uuid.uuid4().hex
    media = SiteMedia(
        id=media_id,
        site_id=site.id,
        zone_id=zone.id if zone else None,
        media_type=media_type,
        category="SITE_WORKSPACE",
        title=title or filename,
        description=description,
        file_name=filename,
        mime_type=mime,
        file_size_bytes=len(data),
        storage_provider="LOCAL_FILESYSTEM",
        storage_key=str(path),
        file_sha256=hashlib.sha256(data).hexdigest(),
        captured_at=captured_at,
        uploaded_by=user.id,
        upload_source="WEB",
        camera_metadata=parsed_cam,
        is_visible=True,
    )
    try:
        db.add(media)
        if media_type == "THREE_D_MODEL":
            db.execute(text(
                f"INSERT INTO {DB_TABLE_PREFIX}site_3d_assets "
                "(id,site_id,media_id,asset_name,asset_format,storage_key,status,uploaded_by) "
                "VALUES (:id,:site_id,:media_id,:asset_name,:asset_format,:storage_key,'AVAILABLE',:uploaded_by)"
            ), {
                "id": uuid.uuid4().hex,
                "site_id": site.id,
                "media_id": media_id,
                "asset_name": title or filename,
                "asset_format": extension.lstrip(".").upper(),
                "storage_key": str(path),
                "uploaded_by": user.id,
            })
        audit(db, site.organization_id, user.id, "SITE_MEDIA_UPLOADED", "site_media", media_id, {
            "site_id": site.id, "zone_id": zone.id if zone else None, "media_type": media_type,
        })
        db.commit()
    except Exception:
        db.rollback()
        path.unlink(missing_ok=True)
        raise
    return {
        "id": media_id,
        "site_id": site.id,
        "zone_id": zone.id if zone else None,
        "media_type": media_type,
        "title": media.title,
        "description": media.description,
        "camera_metadata": media.camera_metadata or {},
        "uploaded_by": user.id,
        "file_name": filename,
        "mime_type": mime,
        "file_size_bytes": len(data),
        "captured_at": captured_at.isoformat() if captured_at else None,
        "download_url": f"{API}/site-media/{media_id}",
    }

@app.get(f"{API}/sites/{{site_id}}/media")
def list_site_media(site_id: str, zone_id: str | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    site = site_for_user(db, user, site_id)
    if zone_id and not db.query(Zone).filter_by(id=zone_id, site_id=site.id).first():
        raise HTTPException(422, "Zone does not belong to this site")
    query = db.query(SiteMedia).filter_by(site_id=site.id, is_visible=True)
    if zone_id:
        query = query.filter_by(zone_id=zone_id)
    return [{
        "id": item.id,
        "site_id": item.site_id,
        "zone_id": item.zone_id,
        "media_type": item.media_type,
        "title": item.title,
        "description": item.description,
        "file_name": item.file_name,
        "mime_type": item.mime_type,
        "file_size_bytes": item.file_size_bytes,
        "camera_metadata": item.camera_metadata or {},
        "uploaded_by": item.uploaded_by,
        "captured_at": item.captured_at.isoformat() if item.captured_at else None,
        "created_at": item.created_at.isoformat() if item.created_at else None,
        "download_url": f"{API}/site-media/{item.id}",
    } for item in query.order_by(desc(SiteMedia.created_at)).limit(500).all()]

@app.patch(f"{API}/site-media/{{media_id}}")
def update_site_media(media_id: str, body: dict[str, Any], user: User = Depends(current_user), db: Session = Depends(get_db)):
    media = db.get(SiteMedia, media_id)
    if not media or not media.is_visible:
        raise HTTPException(404, "Site media not found")
    site = site_for_user(db, user, media.site_id)
    membership = membership_for(db, user, site.organization_id)
    require_role(membership, ROLES_OPERATOR)
    if membership.role == "SITE_MANAGER" and media.uploaded_by and media.uploaded_by != user.id:
        raise HTTPException(403, "Site Managers can only edit photographs they uploaded")
    if "zone_id" in body:
        zid = body["zone_id"]
        if zid and not db.query(Zone).filter_by(id=zid, site_id=site.id).first():
            raise HTTPException(422, "Zone does not belong to this site")
        media.zone_id = zid or None
    if "title" in body and body["title"] is not None:
        media.title = str(body["title"]).strip()[:180]
    if "description" in body:
        media.description = str(body["description"])[:2000] if body["description"] is not None else None
    if "camera_metadata" in body and isinstance(body["camera_metadata"], dict):
        media.camera_metadata = {**(media.camera_metadata or {}), **body["camera_metadata"]}
    audit(db, site.organization_id, user.id, "SITE_MEDIA_UPDATED", "site_media", media.id, {"fields": list(body.keys())})
    db.commit()
    return {"id": media.id, "zone_id": media.zone_id, "title": media.title, "description": media.description, "camera_metadata": media.camera_metadata or {}}

@app.delete(f"{API}/site-media/{{media_id}}")
def delete_site_media(media_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    media = db.get(SiteMedia, media_id)
    if not media or not media.is_visible:
        raise HTTPException(404, "Site media not found")
    site = site_for_user(db, user, media.site_id)
    membership = membership_for(db, user, site.organization_id)
    require_role(membership, ROLES_OPERATOR)
    if membership.role == "SITE_MANAGER" and media.uploaded_by and media.uploaded_by != user.id:
        raise HTTPException(403, "Site Managers can only remove photographs they uploaded")
    media.is_visible = False
    audit(db, site.organization_id, user.id, "SITE_MEDIA_DELETED", "site_media", media.id, {"zone_id": media.zone_id, "file_name": media.file_name})
    db.commit()
    return {"status": "deleted", "id": media_id}

@app.get(f"{API}/site-media/{{media_id}}")
def download_site_media(media_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    media = db.get(SiteMedia, media_id)
    if not media or not media.is_visible:
        raise HTTPException(404, "Site media not found")
    site_for_user(db, user, media.site_id)
    path = Path(media.storage_key).resolve()
    if not path.is_file():
        raise HTTPException(404, "Stored media is unavailable")
    return FileResponse(path, media_type=media.mime_type, filename=media.file_name)

@app.get(f"{API}/assets/{{asset_id}}")
def download_asset(asset_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    asset = db.get(SiteAsset, asset_id)
    if not asset: raise HTTPException(404, "Asset not found")
    site_for_user(db, user, asset.site_id)
    path = Path(asset.object_key).resolve()
    if not path.is_file(): raise HTTPException(404, "Stored file is unavailable")
    return FileResponse(path, media_type=asset.mime_type, filename=asset.filename)

@app.post(f"{API}/sites/{{site_id}}/zones/{{zone_id}}/captures", status_code=201)
async def upload_capture(
    site_id: str,
    zone_id: str,
    capture_date: date = Form(...),
    photos: list[UploadFile] = File(default=[]),
    videos: list[UploadFile] = File(default=[]),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    site = site_for_user(db, user, site_id)
    require_role(membership_for(db, user, site.organization_id), ROLES_OPERATOR)
    zone = db.query(Zone).filter_by(id=zone_id, site_id=site.id).first()
    if not zone:
        raise HTTPException(422, "Zone does not belong to this site")
    if capture_date > date.today():
        raise HTTPException(422, "Capture date cannot be in the future")
    if not photos and not videos:
        raise HTTPException(422, "Add at least one photograph or video")

    image_limit = int(os.getenv("AEROVA_IMAGE_UPLOAD_LIMIT_MB", "20")) * 1024 * 1024
    video_limit = int(os.getenv("AEROVA_VIDEO_UPLOAD_LIMIT_MB", "200")) * 1024 * 1024
    batch_limit = int(os.getenv("AEROVA_CAPTURE_BATCH_LIMIT_MB", "900")) * 1024 * 1024
    image_formats = {
        ".jpg": ("image/jpeg", b"\xff\xd8\xff"),
        ".jpeg": ("image/jpeg", b"\xff\xd8\xff"),
        ".png": ("image/png", b"\x89PNG\r\n\x1a\n"),
    }
    video_formats = {".mp4", ".mov", ".webm"}

    session = CaptureSession(
        site_id=site.id,
        zone_id=zone.id,
        capture_date=capture_date,
        uploaded_by=user.id,
        status="UPLOADED",
    )
    db.add(session)
    db.flush()
    directory = (UPLOAD_ROOT / "captures" / site.id / zone.id / session.id).resolve()
    directory.mkdir(parents=True, exist_ok=True)
    media_rows = []
    total_bytes = 0

    try:
        for upload in [*photos, *videos]:
            filename = Path(upload.filename or "upload").name
            ext = Path(filename).suffix.lower()
            is_photo = upload in photos
            if is_photo and ext not in image_formats:
                raise HTTPException(415, "Photographs must be JPG, JPEG or PNG")
            if not is_photo and ext not in video_formats:
                raise HTTPException(415, "Videos must be MP4, MOV or WebM")
            limit = image_limit if is_photo else video_limit
            data = await upload.read(limit + 1)
            if len(data) > limit:
                raise HTTPException(413, f"Maximum upload size is {limit // (1024 * 1024)} MB")
            total_bytes += len(data)
            if total_bytes > batch_limit:
                raise HTTPException(413, f"Maximum capture batch size is {batch_limit // (1024 * 1024)} MB")

            if is_photo:
                mime, magic = image_formats[ext]
                if not data.startswith(magic):
                    raise HTTPException(415, "File contents do not match the photograph type")
            else:
                if ext == ".webm" and not data.startswith(b"\x1a\x45\xdf\xa3"):
                    raise HTTPException(415, "File contents do not match the video type")
                if ext in {".mp4", ".mov"} and b"ftyp" not in data[:16] and b"qt  " not in data[:16]:
                    raise HTTPException(415, "File contents do not match the video type")
                mime = {"mp4": "video/mp4", "mov": "video/quicktime", "webm": "video/webm"}[ext.lstrip(".")]

            object_name = f"{uuid.uuid4().hex}{ext}"
            path = (directory / object_name).resolve()
            if directory not in path.parents:
                raise HTTPException(400, "Invalid file name")
            path.write_bytes(data)
            media = CaptureMedia(
                session_id=session.id,
                media_type="PHOTO" if is_photo else "VIDEO",
                original_filename=filename,
                mime_type=mime,
                size_bytes=len(data),
                storage_key=str(path),
            )
            db.add(media)
            media_rows.append(media)
            db.add(SiteMedia(
                id=uuid.uuid4().hex,
                site_id=site.id,
                zone_id=zone.id,
                media_type="PHOTO" if is_photo else "VIDEO",
                category="SITE_CAPTURE",
                title=filename,
                file_name=filename,
                mime_type=mime,
                file_size_bytes=len(data),
                storage_provider="LOCAL_FILESYSTEM",
                storage_key=str(path),
                file_sha256=hashlib.sha256(data).hexdigest(),
                captured_at=datetime.combine(capture_date, datetime.min.time(), tzinfo=timezone.utc),
                uploaded_by=user.id,
                upload_source="WEB",
                is_visible=True,
            ))

        photo_count = sum(row.media_type == "PHOTO" for row in media_rows)
        job = ReconstructionJob(
            site_id=site.id,
            zone_id=zone.id,
            capture_session_id=session.id,
            status="WAITING_FOR_PROCESSOR" if photo_count >= 3 else "NEEDS_MORE_CAPTURES",
            stage="waiting_for_processor" if photo_count >= 3 else "capture_guidance",
            created_by=user.id,
        )
        db.add(job)
        audit(db, site.organization_id, user.id, "CAPTURE_SESSION_CREATED", "capture_session", session.id, {
            "site_id": site.id,
            "zone_id": zone.id,
            "capture_date": capture_date.isoformat(),
            "photo_count": photo_count,
            "video_count": len(videos),
        })
        db.commit()
        db.refresh(session)
    except Exception:
        db.rollback()
        for path in directory.glob("*"):
            if path.is_file():
                path.unlink()
        raise

    guidance = None
    if photo_count == 1:
        guidance = "A single photograph is stored for documentation, but a single view is insufficient for reliable 3D reconstruction."
    elif photo_count < 10:
        guidance = "Capture more overlapping photographs from different angles to improve reconstruction coverage."

    return {
        "id": session.id,
        "site_id": session.site_id,
        "zone_id": session.zone_id,
        "capture_date": session.capture_date.isoformat(),
        "status": session.status,
        "created_at": session.created_at.isoformat(),
        "photo_count": photo_count,
        "video_count": sum(row.media_type == "VIDEO" for row in media_rows),
        "guidance": guidance,
        "reconstruction_job_id": job.id,
        "reconstruction_status": job.status,
    }

@app.get(f"{API}/sites/{{site_id}}/captures")
def capture_history(site_id: str, zone_id: str | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    site = site_for_user(db, user, site_id)
    query = db.query(CaptureSession).filter_by(site_id=site.id)
    if zone_id:
        if not db.query(Zone).filter_by(id=zone_id, site_id=site.id).first():
            raise HTTPException(422, "Zone does not belong to this site")
        query = query.filter_by(zone_id=zone_id)

    sessions = query.order_by(desc(CaptureSession.capture_date), desc(CaptureSession.created_at)).all()
    zone_names = {str(zone.id): zone.name for zone in db.query(Zone).filter_by(site_id=site.id).all()}
    rows = []
    for session in sessions:
        media = db.query(CaptureMedia).filter_by(session_id=session.id).order_by(CaptureMedia.created_at).all()
        job = db.query(ReconstructionJob).filter_by(capture_session_id=session.id).order_by(desc(ReconstructionJob.created_at)).first()
        rows.append({
            "id": session.id,
            "zone_id": session.zone_id,
            "zone_name": zone_names.get(str(session.zone_id), "Unknown zone"),
            "capture_date": session.capture_date.isoformat(),
            "status": session.status,
            "created_at": session.created_at.isoformat(),
            "photo_count": sum(row.media_type == "PHOTO" for row in media),
            "video_count": sum(row.media_type == "VIDEO" for row in media),
            "reconstruction_status": job.status if job else None,
            "reconstruction_stage": job.stage if job else None,
            "media": [{
                "id": row.id,
                "media_type": row.media_type,
                "filename": row.original_filename,
                "mime_type": row.mime_type,
                "size_bytes": row.size_bytes,
                "download_url": f"{API}/captures/{row.id}",
            } for row in media],
        })
    return rows

@app.delete(f"{API}/captures/{{media_id}}")
def delete_capture_media(media_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    media = db.get(CaptureMedia, media_id)
    if not media:
        raise HTTPException(404, "Capture media not found")
    session = db.get(CaptureSession, media.session_id)
    if not session:
        raise HTTPException(404, "Capture session not found")
    site = site_for_user(db, user, session.site_id)
    membership = membership_for(db, user, site.organization_id)
    require_role(membership, ROLES_OPERATOR)
    if membership.role == "SITE_MANAGER" and session.uploaded_by and session.uploaded_by != user.id:
        raise HTTPException(403, "Site Managers can only remove captures they uploaded")
    db.query(SiteMedia).filter_by(site_id=site.id, storage_key=media.storage_key).update({"is_visible": False})
    path = Path(media.storage_key).resolve()
    audit(db, site.organization_id, user.id, "CAPTURE_MEDIA_DELETED", "capture_media", media.id, {"zone_id": session.zone_id, "filename": media.original_filename})
    db.delete(media)
    db.commit()
    if path.is_file():
        path.unlink(missing_ok=True)
    return {"status": "deleted", "id": media_id}

@app.get(f"{API}/captures/{{media_id}}")
def download_capture_media(media_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    media = db.get(CaptureMedia, media_id)
    if not media:
        raise HTTPException(404, "Capture media not found")
    session = db.get(CaptureSession, media.session_id)
    if not session:
        raise HTTPException(404, "Capture session not found")
    site_for_user(db, user, session.site_id)
    path = Path(media.storage_key).resolve()
    if not path.is_file():
        raise HTTPException(404, "Stored capture media is unavailable")
    return FileResponse(path, media_type=media.mime_type, filename=media.original_filename)

def require_reconstruction_worker(provided_key):
    expected_key = os.getenv("AEROVA_RECONSTRUCTION_KEY")
    if not expected_key:
        raise HTTPException(503, "Reconstruction worker integration is not configured")
    if not secrets.compare_digest(provided_key or "", expected_key):
        raise HTTPException(401, "Invalid reconstruction worker credential")

@app.get(f"{API}/internal/reconstruction-jobs/next")
def next_reconstruction_job(x_reconstruction_key: str = Header(default=""), db: Session = Depends(get_db)):
    require_reconstruction_worker(x_reconstruction_key)
    job = db.query(ReconstructionJob).filter_by(status="WAITING_FOR_PROCESSOR").order_by(
        ReconstructionJob.created_at
    ).first()
    if not job:
        return {"job": None}
    changed = db.query(ReconstructionJob).filter_by(
        id=job.id, status="WAITING_FOR_PROCESSOR"
    ).update({
        ReconstructionJob.status: "PROCESSING",
        ReconstructionJob.stage: "processor_started",
        ReconstructionJob.updated_at: now(),
    }, synchronize_session=False)
    if not changed:
        db.rollback()
        return {"job": None}
    db.commit()
    session = db.get(CaptureSession, job.capture_session_id)
    media = db.query(CaptureMedia).filter_by(session_id=job.capture_session_id).all()
    site = db.get(Site, job.site_id)
    zone = db.get(Zone, job.zone_id)
    boundary = db.query(SiteMapConfig).filter_by(site_id=job.site_id).first()
    return {
        "job": {
            "id": job.id,
            "site_id": job.site_id,
            "site_name": site.name if site else None,
            "zone_id": job.zone_id,
            "zone_name": zone.name if zone else None,
            "capture_session_id": job.capture_session_id,
            "capture_date": session.capture_date.isoformat() if session else None,
            "media": [{
                "id": item.id,
                "media_type": item.media_type,
                "filename": item.original_filename,
                "mime_type": item.mime_type,
                "download_url": f"{API}/internal/captures/{item.id}",
            } for item in media],
            "site_boundary_geojson": boundary.geometry_geojson if boundary else None,
            "zone_reference": {
                "centroid_lat": zone.centroid_lat,
                "centroid_lon": zone.centroid_lon,
                "zone_code": zone.zone_code,
            } if zone else None,
            "output_contract": {
                "format": "GLB mesh or Gaussian PLY splat",
                "alignment": {
                    "coordinate_system": "SITE_LOCAL_METERS",
                    "reference_type": "SITE_BOUNDARY or GROUND_CONTROL_POINTS",
                    "reference_id": "id of the actual boundary or measured control-point set",
                    "transform": "16 finite column-major matrix values mapping model coordinates to site coordinates",
                },
            },
        }
    }

@app.get(f"{API}/internal/captures/{{media_id}}")
def download_capture_for_worker(media_id: str, x_reconstruction_key: str = Header(default=""), db: Session = Depends(get_db)):
    require_reconstruction_worker(x_reconstruction_key)
    media = db.get(CaptureMedia, media_id)
    if not media:
        raise HTTPException(404, "Capture media not found")
    path = Path(media.storage_key).resolve()
    if not path.is_file():
        raise HTTPException(404, "Stored capture media is unavailable")
    return FileResponse(path, media_type=media.mime_type, filename=media.original_filename)

@app.post(f"{API}/internal/reconstruction-jobs/{{job_id}}/result")
async def submit_reconstruction_result(
    job_id: str,
    status: str = Form(...),
    model_file: UploadFile | None = File(default=None),
    spatial_alignment: str | None = Form(default=None),
    quality_score: float | None = Form(default=None),
    quality_report: str | None = Form(default=None),
    error_message: str | None = Form(default=None),
    x_reconstruction_key: str = Header(default=""),
    db: Session = Depends(get_db),
):
    require_reconstruction_worker(x_reconstruction_key)
    job = db.get(ReconstructionJob, job_id)
    if not job:
        raise HTTPException(404, "Reconstruction job not found")
    if job.status != "PROCESSING":
        raise HTTPException(409, "Reconstruction job is not currently processing")

    if status == "FAILED":
        job.status = "FAILED"
        job.stage = "failed"
        job.error_message = (error_message or "Processor reported a failure")[:2000]
        job.updated_at = now()
        db.commit()
        return {"id": job.id, "status": job.status, "error_message": job.error_message}
    if status != "MODEL_READY" or not model_file:
        raise HTTPException(422, "A successful result requires status MODEL_READY and a GLB or Gaussian PLY model file")
    model_format = Path(model_file.filename or "").suffix.lower().lstrip(".")
    if model_format not in {"glb", "ply"}:
        raise HTTPException(415, "Reconstruction model must be GLB or Gaussian PLY")
    max_model_size = int(os.getenv("AEROVA_MODEL_UPLOAD_LIMIT_MB", "500")) * 1024 * 1024
    model_data = await model_file.read(max_model_size + 1)
    if len(model_data) > max_model_size:
        raise HTTPException(413, "Reconstruction model exceeds the configured size limit")
    if model_format == "glb":
        if (
            len(model_data) < 12
            or model_data[:4] != b"glTF"
            or int.from_bytes(model_data[4:8], "little") != 2
            or int.from_bytes(model_data[8:12], "little") != len(model_data)
        ):
            raise HTTPException(415, "Model file is not a valid GLB asset")
    elif (
        not model_data.startswith(b"ply\n")
        and not model_data.startswith(b"ply\r\n")
    ) or b"end_header" not in model_data[:1024 * 1024]:
        raise HTTPException(415, "Model file is not a valid PLY asset")
    try:
        alignment = json.loads(spatial_alignment or "")
        report = json.loads(quality_report) if quality_report else {}
        transform = alignment.get("transform")
        if (
            alignment.get("reference_type") not in {"SITE_BOUNDARY", "GROUND_CONTROL_POINTS"}
            or not alignment.get("reference_id")
            or alignment.get("coordinate_system") != "SITE_LOCAL_METERS"
            or not isinstance(transform, list)
            or len(transform) != 16
            or any(isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) for value in transform)
        ):
            raise ValueError("Spatial alignment must include a real reference and a finite 4x4 transform")
        if not isinstance(report, dict):
            raise ValueError("Quality report must be a JSON object")
        if quality_score is None or not 0 <= quality_score <= 1:
            raise ValueError("A quality score between 0 and 1 is required")
        if report.get("accepted") is not True:
            raise ValueError("Quality report must explicitly mark the reconstruction accepted")
    except (json.JSONDecodeError, AttributeError, TypeError, ValueError) as exc:
        raise HTTPException(422, f"Invalid reconstruction metadata: {exc}") from exc

    version_number = (db.query(func.max(ReconstructionVersion.version)).filter_by(
        site_id=job.site_id, zone_id=job.zone_id
    ).scalar() or 0) + 1
    directory = (UPLOAD_ROOT / "reconstructions" / job.site_id / job.zone_id).resolve()
    directory.mkdir(parents=True, exist_ok=True)
    path = (directory / f"{uuid.uuid4().hex}.{model_format}").resolve()
    if directory not in path.parents:
        raise HTTPException(400, "Invalid reconstruction model path")
    path.write_bytes(model_data)
    session = db.get(CaptureSession, job.capture_session_id)
    version = ReconstructionVersion(
        site_id=job.site_id,
        zone_id=job.zone_id,
        job_id=job.id,
        version=version_number,
        capture_date=session.capture_date if session else date.today(),
        model_storage_key=str(path),
        model_format=model_format,
        spatial_alignment=alignment,
        quality_score=quality_score,
        quality_report=report,
        status="REVIEW",
        created_by=job.created_by,
    )
    db.add(version)
    job.status = "REVIEW"
    job.stage = "awaiting_publication_review"
    job.error_message = None
    job.updated_at = now()
    try:
        db.commit()
        db.refresh(version)
    except Exception:
        db.rollback()
        path.unlink(missing_ok=True)
        raise
    return {"id": version.id, "version": version.version, "status": version.status, "quality_score": version.quality_score}

@app.get(f"{API}/sites/{{site_id}}/reconstructions")
def list_reconstructions(site_id: str, zone_id: str | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    site = site_for_user(db, user, site_id)
    query = db.query(ReconstructionVersion).filter_by(site_id=site.id)
    if zone_id:
        if not db.query(Zone).filter_by(id=zone_id, site_id=site.id).first():
            raise HTTPException(422, "Zone does not belong to this site")
        query = query.filter_by(zone_id=zone_id)
    return [{
        "id": version.id,
        "zone_id": version.zone_id,
        "zone_name": db.get(Zone, version.zone_id).name if db.get(Zone, version.zone_id) else "Unknown zone",
        "version": version.version,
        "capture_date": version.capture_date.isoformat(),
        "model_format": version.model_format,
        "status": version.status,
        "quality_score": version.quality_score,
        "quality_report": version.quality_report,
        "spatial_alignment": version.spatial_alignment,
        "created_at": version.created_at.isoformat(),
        "published_at": version.published_at.isoformat() if version.published_at else None,
        "model_url": f"{API}/reconstruction-versions/{version.id}/model" if version.status in {"PUBLISHED", "ARCHIVED"} else None,
    } for version in query.order_by(ReconstructionVersion.zone_id, desc(ReconstructionVersion.version)).all()]

@app.post(f"{API}/reconstruction-versions/{{version_id}}/publish")
def publish_reconstruction(version_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    version = db.get(ReconstructionVersion, version_id)
    if not version:
        raise HTTPException(404, "Reconstruction version not found")
    site = site_for_user(db, user, version.site_id)
    require_role(membership_for(db, user, site.organization_id), ROLES_OPERATOR)
    if version.status != "REVIEW":
        raise HTTPException(409, "Only a reconstruction awaiting review can be published")
    if version.quality_score is None or (version.quality_report or {}).get("accepted") is not True:
        raise HTTPException(409, "The reconstruction has not passed processor quality review")
    if not Path(version.model_storage_key).is_file():
        raise HTTPException(409, "The reconstruction model file is unavailable")
    for previous in db.query(ReconstructionVersion).filter_by(
        site_id=site.id, zone_id=version.zone_id, status="PUBLISHED"
    ).all():
        previous.status = "ARCHIVED"
    version.status = "PUBLISHED"
    version.published_at = now()
    job = db.get(ReconstructionJob, version.job_id)
    if job:
        job.status = "PUBLISHED"
        job.stage = "published"
        job.updated_at = now()
    audit(db, site.organization_id, user.id, "RECONSTRUCTION_PUBLISHED", "reconstruction_version", version.id, {
        "zone_id": version.zone_id,
        "version": version.version,
    })
    db.commit()
    return {
        "id": version.id,
        "zone_id": version.zone_id,
        "version": version.version,
        "status": version.status,
        "published_at": version.published_at.isoformat(),
    }

@app.get(f"{API}/reconstruction-versions/{{version_id}}/model")
def download_reconstruction_model(version_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    version = db.get(ReconstructionVersion, version_id)
    if not version or version.status not in {"PUBLISHED", "ARCHIVED"}:
        raise HTTPException(404, "Published reconstruction model not found")
    site_for_user(db, user, version.site_id)
    path = Path(version.model_storage_key).resolve()
    if not path.is_file():
        raise HTTPException(404, "Stored reconstruction model is unavailable")
    media_type = "model/gltf-binary" if version.model_format == "glb" else "application/octet-stream"
    return FileResponse(path, media_type=media_type, filename=f"zone-{version.zone_id}-v{version.version}.{version.model_format}")

@app.post(f"{API}/devices/provision", status_code=201)
def provision_device(body: DeviceProvision, user: User = Depends(current_user), db: Session = Depends(get_db)):
    site = site_for_user(db, user, body.site_id); require_role(membership_for(db, user, site.organization_id), ROLES_ADMIN)
    if body.zone_id and not db.query(Zone).filter_by(id=body.zone_id, site_id=site.id).first(): raise HTTPException(422, "Zone does not belong to this site")
    if db.query(Device).filter_by(device_uid=body.device_uid).first(): raise HTTPException(409, "Device ID already provisioned")
    credential = secrets.token_urlsafe(32)
    meta = dict(body.metadata or {})
    meta["metrics"] = body.metrics
    meta["_credential_hash"] = hashlib.sha256(credential.encode()).hexdigest()
    device = Device(site_id=site.id, zone_id=body.zone_id, device_uid=body.device_uid, name=body.name, device_type=body.device_type, source_type=body.source_type, scope=body.scope or "ZONE", manufacturer=body.manufacturer, model=body.model, firmware=body.firmware, protocol=body.protocol, calibration_due=body.calibration_due, latitude=body.latitude, longitude=body.longitude, status="ACTIVE", metadata=meta)
    db.add(device); audit(db, site.organization_id, user.id, "DEVICE_PROVISIONED", "device", device.id, {"device_uid": body.device_uid, "source_type": body.source_type}); db.commit(); db.refresh(device)
    return {"id": device.id, "device_uid": device.device_uid, "name": device.name, "zone_id": device.zone_id, "credential": credential, "warning": "Copy this credential now. It is only shown once."}

METRIC_RANGES = {"pm10_ug_m3": (0, 5000), "pm25_ug_m3": (0, 2500), "temperature_c": (-50, 80), "humidity_pct": (0, 100), "wind_speed_kmh": (0, 250), "wind_direction_deg": (0, 360), "soil_moisture_pct": (0, 100), "tank_level_pct": (0, 100), "water_flow_lpm": (0, 10000), "rain_mm_h": (0, 500), "worker_count": (0, 10000), "vehicle_count": (0, 10000), "gas_raw_pct": (0, 100), "gas_ppm": (0, 100000), "vibration_level": (0, 100000), "vibration_mm_s": (0, 100000), "vibration_g": (0, 1000)}

def normalize_metrics(input_metrics):
    clean, invalid = {}, []
    aliases = {"pm10_ugm3":"pm10_ug_m3", "pm25_ugm3":"pm25_ug_m3", "wind_dir_deg":"wind_direction_deg", "wind_direction":"wind_direction_sector", "activity":"activity_type", "total_water_litres":"cumulative_water_litres_device", "gas_simulated_pct":"gas_raw_pct", "rainfall_mm_h":"rain_mm_h", "precipitation_mm_h":"rain_mm_h", "workers_present":"worker_count", "worker_presence_count":"worker_count", "vehicle_events":"vehicle_count", "vehicles":"vehicle_count", "equipment_status":"equipment_state"}
    for key, raw in input_metrics.items():
        name = aliases.get(key, key)
        if name in METRIC_RANGES:
            if raw is None: clean[name] = None; continue
            try: number = float(raw)
            except (TypeError, ValueError): clean[name] = None; invalid.append(name); continue
            low, high = METRIC_RANGES[name]
            if not low <= number <= high: clean[name] = None; invalid.append(name); continue
            clean[name] = round(number, 3)
        elif name in ("wind_direction_sector", "activity_type", "equipment_state", "vehicle_movement"):
            clean[name] = str(raw)[:64] if raw is not None else None
        elif name in ("worker_presence", "worker_present", "vehicle_detected", "rain_detected"):
            if isinstance(raw, bool): clean[name] = raw
            else: invalid.append(name)
        elif name in ("cumulative_water_litres_device",):
            try: clean[name] = max(0, round(float(raw), 3)) if raw is not None else None
            except (TypeError, ValueError): clean[name] = None; invalid.append(name)
    return clean, invalid

def thresholds_for_zone(db, zone_id):
    values = {}
    rows = db.query(ZoneThreshold).filter_by(zone_id=zone_id, is_enabled=True).all()
    for row in rows:
        code = "".join(character for character in row.metric_code.lower() if character.isalnum())
        metric = "pm25" if code.startswith("pm25") or code.startswith("pm2") else "pm10" if code.startswith("pm10") else None
        if metric:
            values[f"{metric}_warning"] = row.warning_value
            values[f"{metric}_critical"] = row.critical_value
    return values

@app.post(f"{API}/ingest/telemetry", status_code=202)
def ingest_telemetry(body: Telemetry, x_device_credential: str | None = Header(default=None), db: Session = Depends(get_db)):
    if not x_device_credential: raise HTTPException(401, "Device credential required")
    device = db.query(Device).filter_by(device_uid=body.device_uid, enabled=True).first()
    if not device or not device.credential_hash or not secrets.compare_digest(device.credential_hash, hashlib.sha256(x_device_credential.encode()).hexdigest()): raise HTTPException(401, "Unknown or disabled device")
    if body.source_type != device.source_type: raise HTTPException(422, "Source type does not match provisioned device")
    existing = db.query(TelemetryEvent).filter_by(device_id=device.id, boot_id=body.boot_id, sequence_no=body.sequence_no).first()
    if existing: return {"status":"duplicate", "event_id":existing.event_id, "received_at_utc":existing.received_at.isoformat()}
    metrics, invalid = normalize_metrics(body.metrics)
    event = TelemetryEvent(event_id=body.event_id, device_id=device.id, site_id=device.site_id, zone_id=device.zone_id, source_type=device.source_type, boot_id=body.boot_id, sequence_no=body.sequence_no, device_uptime_ms=body.device_uptime_ms, raw_payload={"schema_version": body.schema_version, "metrics": metrics, "states": body.states, "raw": body.raw or body.metrics}, processing_status="INVALID_FIELDS" if invalid else "VALID")
    received = now(); event.received_at=received; device.last_seen_at=received
    db.add(event)
    thresholds = thresholds_for_zone(db, device.zone_id) if device.zone_id else {}
    for metric, critical_key, warning_key in (("pm25_ug_m3","pm25_critical","pm25_warning"),("pm10_ug_m3","pm10_critical","pm10_warning")):
        value=metrics.get(metric)
        if value is None: continue
        critical=thresholds.get(critical_key); warning=thresholds.get(warning_key)
        if critical is not None and value >= critical or warning is not None and value >= warning:
            severity="CRITICAL" if critical is not None and value >= critical else "WARNING"
            exists=db.query(Alert).filter_by(site_id=device.site_id,zone_id=device.zone_id,alert_type=f"HIGH_{metric.upper()}",status="ACTIVE").first()
            if not exists:
                db.add(Alert(site_id=device.site_id,zone_id=device.zone_id,device_id=device.id,alert_type=f"HIGH_{metric.upper()}",severity=severity,title=f"{metric.upper()} above configured threshold",message=f"Measured {value} µg/m³; configured threshold is {critical if severity=='CRITICAL' else warning} µg/m³.",trigger_condition="CUSTOMER_CONFIGURED_THRESHOLD",measured_value=value,metric_code=metric,recommended_response="Review the site conditions and follow the approved response workflow.",source_type=device.source_type,status="ACTIVE"))
    db.commit()
    return {"status":"accepted", "event_id":body.event_id, "received_at_utc":received.isoformat(), "quality":"INVALID_FIELDS" if invalid else "VALID", "invalid_fields":invalid, "site_id":device.site_id, "zone_id":device.zone_id}

@app.get(f"{API}/sites/{{site_id}}/telemetry")
def telemetry_history(site_id: str, limit: int = 100, source_type: str | None = None, zone_id: str | None = None, range: str | None = None, device_uid: str | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    site=site_for_user(db,user,site_id); q=db.query(TelemetryEvent).filter_by(site_id=site.id)
    if source_type: q=q.filter_by(source_type=source_type.upper())
    if zone_id: q=q.filter_by(zone_id=zone_id)
    if range and range.lower() != "all":
        days={"today":1,"24 hours":1,"7 days":7,"30 days":30}.get(range.lower())
        if days is None: raise HTTPException(422,"Range must be Today, 24 hours, 7 days, 30 days or All")
        q=q.filter(TelemetryEvent.received_at>=now()-timedelta(days=days))
    if device_uid:
        device=db.query(Device).filter_by(site_id=site.id,device_uid=device_uid).first()
        if not device: raise HTTPException(404,"Device not found")
        q=q.filter_by(device_id=device.id)
    records=q.order_by(desc(TelemetryEvent.received_at)).limit(min(max(limit,1),1000)).all()
    if not records:
        reading_since = now()-timedelta(days={"today":1,"24 hours":1,"7 days":7,"30 days":30}[range.lower()]) if (range and range.lower() != "all") else None
        readings = reading_events(
            db, site.id, zone_id=zone_id,
            source_type=source_type.upper() if source_type else None,
            device_id=device.id if device_uid else None,
            since=reading_since, limit=min(max(limit, 1), 1000),
        )
        return {"items":[event_json(x) for x in readings],"count":len(readings)}
    return {"items":[event_json(x) for x in reversed(records)],"count":len(records)}

def event_json(x): return {"event_id":x.event_id,"device_uid":x.device.device_uid if x.device else None,"zone_id":x.zone_id,"source_type":x.source_type,"metrics":x.metrics,"states":x.states,"quality":x.quality,"received_at_utc":x.received_at.isoformat(),"device_uptime_ms":x.device_uptime_ms}

READING_METRICS = {
    "PM10": "pm10_ug_m3",
    "PM25": "pm25_ug_m3",
    "TEMPERATURE": "temperature_c",
    "HUMIDITY": "humidity_pct",
    "SOIL_MOISTURE": "soil_moisture_pct",
    "WIND_SPEED": "wind_speed_kmh",
    "WIND_DIRECTION": "wind_direction_deg",
    "RAIN": "rain_detected",
    "GAS": "gas_ppm",
    "TANK_LEVEL": "tank_level_pct",
    "WATER_FLOW": "water_flow_lpm",
    "NOISE": "noise_db",
    "WORKER_PRESENCE": "worker_present",
    "VEHICLE_DETECTION": "vehicle_detected",
    "EQUIPMENT_STATE": "equipment_on",
    "VIBRATION": "vibration_g",
    "WATER_QUALITY_TURBIDITY": "water_turbidity_ntu",
}

def reading_events(db, site_id, zone_id=None, source_type=None, device_id=None, since=None, limit=1000):
    query = db.query(SensorReading).filter_by(site_id=site_id)
    if zone_id:
        query = query.filter_by(zone_id=zone_id)
    if source_type:
        query = query.filter(SensorReading.source_type == source_type)
    if device_id:
        query = query.filter_by(device_id=device_id)
    if since:
        query = query.filter(SensorReading.observed_at >= since)
    rows = query.order_by(
        desc(SensorReading.observed_at),
        desc(SensorReading.id),
    ).limit(min(max(limit, 1) * 20, 20000)).all()
    grouped = {}
    for row in rows:
        key = (row.zone_id, row.device_id, row.source_type, row.quality, row.observed_at)
        event = grouped.setdefault(key, {
            "event_id": f"READING-{row.device_id or 'SITE'}-{row.observed_at.isoformat()}",
            "zone_id": row.zone_id,
            "source_type": row.source_type,
            "metrics": {},
            "states": {},
            "quality": row.quality or "UNKNOWN",
            "received_at": row.observed_at,
            "device_uptime_ms": None,
            "device": db.get(Device, row.device_id) if row.device_id else None,
        })
        metric = READING_METRICS.get(row.metric_code.upper(), row.metric_code.lower())
        value = row.value if row.value is not None else row.value_text
        if row.metric_code.upper() == "RAIN":
            event["states"][metric] = bool(value)
        else:
            event["metrics"][metric] = value
    result = [
        SimpleNamespace(
            event_id=item["event_id"],
            zone_id=item["zone_id"],
            source_type=item["source_type"],
            metrics=item["metrics"],
            states=item["states"],
            quality=item["quality"],
            received_at=item["received_at"],
            device_uptime_ms=item["device_uptime_ms"],
            device=item["device"],
            payload={"metrics": item["metrics"], "states": item["states"]},
            processing_status=item["quality"],
        )
        for item in grouped.values()
    ]
    return list(reversed(result[:limit]))

def latest_by_zone(db, site_id, zone_id=None):
    q=db.query(TelemetryEvent).filter_by(site_id=site_id)
    if zone_id: q=q.filter_by(zone_id=zone_id)
    event = q.order_by(desc(TelemetryEvent.received_at)).first()
    if event:
        return event
    rows = reading_events(db, site_id, zone_id=zone_id, limit=1)
    return rows[-1] if rows else None

def risk_for(site, event, thresholds=None, at=None):
    at=at or now()
    if not event: return {"score":None,"level":"UNKNOWN","reasons":["No telemetry received"],"data_quality":"MISSING"}
    received=event.received_at
    age=(at-received).total_seconds()
    if age<0: age=0
    freshness_limit = 600 if event.source_type == "SIMULATION" else 60
    if age>freshness_limit: return {"score":None,"level":"UNKNOWN","reasons":["Latest data is stale"],"data_quality":"STALE","age_seconds":round(age)}
    m=event.metrics or {}; thresholds=thresholds or {}; score=0; reasons=[]; available=False
    pm10=m.get("pm10_ug_m3"); pm25=m.get("pm25_ug_m3")
    for key,value in (("PM10",pm10),("PM2.5",pm25)):
        if value is None: continue
        available=True; warn=thresholds.get("pm10_warning" if key=="PM10" else "pm25_warning")
        critical=thresholds.get("pm10_critical" if key=="PM10" else "pm25_critical")
        if critical is not None and value>=critical: score=max(score,85); reasons.append(f"{key} exceeds configured critical threshold")
        elif warn is not None and value>=warn: score=max(score,60); reasons.append(f"{key} exceeds configured warning threshold")
        elif value >= (50 if key=="PM10" else 20): score=max(score,35); reasons.append(f"{key} is elevated against the configured context")
    states=event.states or {}; activity=states.get("activity_type") or m.get("activity_type")
    if activity and activity not in ("idle","none"): score=min(100,score+10); reasons.append(f"Active {activity} can generate dust")
    wind=m.get("wind_speed_kmh")
    if wind is not None and wind>=25: score=min(100,score+8); reasons.append("High wind may increase dust movement")
    soil=m.get("soil_moisture_pct")
    if soil is not None and soil<20 and (pm10 or pm25): score=min(100,score+8); reasons.append("Dry surface conditions may increase dust")
    if states.get("rain_detected") is True: score=max(0,score-12); reasons.append("Rain detected; reassess suppression need")
    if not available: return {"score":None,"level":"UNKNOWN","reasons":["Fresh event has no usable particulate reading"],"data_quality":"INSUFFICIENT"}
    level="CRITICAL" if score>=85 else "HIGH" if score>=60 else "MODERATE" if score>=35 else "LOW"
    return {"score":score,"level":level,"reasons":reasons or ["Fresh readings below configured thresholds"],"data_quality":"SIMULATED" if event.source_type == "SIMULATION" else "VALID","age_seconds":round(age),"rule_version":"aerova-rules-1","source_type":event.source_type}

@app.get(f"{API}/sites/{{site_id}}/risk")
def site_risk(site_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    site=site_for_user(db,user,site_id); rows=[]
    for zone in db.query(Zone).filter_by(site_id=site.id).all():
        event=latest_by_zone(db,site.id,zone.id); assessment=risk_for(site,event,thresholds_for_zone(db,zone.id))
        stored_assessment=db.query(RiskAssessment).filter_by(
            site_id=site.id,zone_id=zone.id
        ).order_by(desc(RiskAssessment.assessed_at)).first()
        predictions=db.execute(text(
            f"SELECT id,metric_code,horizon_minutes,predicted_value,unit,predicted_risk,"
            f"confidence,model_version,generated_at,source_type "
            f"FROM {DB_TABLE_PREFIX}predictions WHERE site_id=:site_id AND zone_id=:zone_id "
            "ORDER BY generated_at DESC LIMIT 20"
        ),{"site_id":site.id,"zone_id":zone.id}).mappings().all()
        rows.append({
            "zone_id":zone.id,"zone_code":zone.zone_code,"zone_name":zone.name,**assessment,
            "stored_assessment":{
                "level":stored_assessment.risk_level,
                "score":stored_assessment.risk_score,
                "source_type":stored_assessment.source_type,
                "assessed_at":stored_assessment.assessed_at.isoformat() if stored_assessment.assessed_at else None,
                "explanation":stored_assessment.explanation,
                "confidence":stored_assessment.confidence,
            } if stored_assessment else None,
            "predictions":[{
                **dict(prediction),
                "generated_at":prediction["generated_at"].isoformat() if prediction["generated_at"] else None,
            } for prediction in predictions],
        })
    known=[x["score"] for x in rows if x.get("score") is not None]
    return {"site_id":site.id,"overall":max(known) if known else None,"level":max(rows,key=lambda x:(x.get("score") or -1))["level"] if known else "UNKNOWN","zones":rows,"calculated_at":now().isoformat()}

def compute_device_status(db: Session, d: Device, wokwi_status: dict[str, Any] | None = None) -> tuple[str, datetime | None]:
    """Compute honest device connectivity status: ONLINE, STALE, OFFLINE, ERROR, or NO DATA."""
    if (d.status or "").upper() == "ERROR":
        return "ERROR", d.last_seen_at
    if not d.enabled or (d.status or "").upper() == "DISABLED":
        return "OFFLINE", d.last_seen_at

    latest_ts = d.last_seen_at
    latest_sr_row = (
        db.query(SensorReading.observed_at, SensorReading.quality)
        .filter(SensorReading.device_id == d.id)
        .order_by(desc(SensorReading.observed_at))
        .first()
    )
    if latest_sr_row and latest_sr_row[0]:
        if (latest_sr_row[1] or "").upper() in ("ERROR", "FAULT"):
            return "ERROR", latest_sr_row[0]
        if not latest_ts or latest_sr_row[0] > latest_ts:
            latest_ts = latest_sr_row[0]

    latest_te = db.query(func.max(TelemetryEvent.received_at)).filter(TelemetryEvent.device_id == d.id).scalar()
    if latest_te and (not latest_ts or latest_te > latest_ts):
        latest_ts = latest_te

    if not latest_ts:
        return "NO DATA", None

    age_seconds = max(0.0, (now() - latest_ts).total_seconds())
    if age_seconds <= DEVICE_ONLINE_WINDOW.total_seconds():
        return "ONLINE", latest_ts
    # Stale: previously reported, older than expected update interval (15m - 24h)
    if age_seconds <= 86400:
        return "STALE", latest_ts
    return "OFFLINE", latest_ts


def count_connected_devices(db: Session, site_id: str | None = None, device_id: str | None = None) -> int:
    cutoff = now() - DEVICE_ONLINE_WINDOW
    recent_readings = db.query(SensorReading.device_id).filter(SensorReading.observed_at >= cutoff)
    recent_events = db.query(TelemetryEvent.device_id).filter(TelemetryEvent.received_at >= cutoff)
    query = db.query(func.count(Device.id)).filter(
        Device.enabled.is_(True),
        func.upper(func.coalesce(Device.status, "")) != "ERROR",
        func.upper(func.coalesce(Device.status, "")) != "DISABLED",
        or_(
            Device.last_seen_at >= cutoff,
            Device.id.in_(recent_readings),
            Device.id.in_(recent_events),
        ),
    )
    if site_id:
        query = query.filter(Device.site_id == site_id)
    if device_id:
        query = query.filter(Device.id == device_id)
    return query.scalar() or 0


@app.get(f"{API}/sites/{{site_id}}/devices")
def list_devices(site_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    site=site_for_user(db,user,site_id)
    wokwi_status = wokwi_bridge.get_wokwi_connection_status()
    rows=[]
    for d in db.query(Device).filter_by(site_id=site.id).order_by(Device.name).all():
        computed_status, effective_last_seen = compute_device_status(db, d, wokwi_status)
        raw_meta = dict(d.metadata or {})
        raw_meta.pop("_credential_hash", None)
        rows.append({
            "id":d.id,
            "device_uid":d.device_uid,
            "name":d.name,
            "device_type":d.device_type,
            "source_type":d.source_type,
            "scope":d.scope,
            "manufacturer":d.manufacturer,
            "model":d.model,
            "firmware":d.firmware,
            "protocol":d.protocol,
            "latitude":d.latitude,
            "longitude":d.longitude,
            "zone_id":d.zone_id,
            "enabled":d.enabled,
            "recorded_status":d.status,
            "last_seen_at":effective_last_seen.isoformat() if effective_last_seen else None,
            "calibration_due":d.calibration_due.isoformat() if d.calibration_due else None,
            "metadata":raw_meta,
            "status":computed_status,
        })
    return rows


@app.post("/api/telemetry")
@app.post(f"{API}/wokwi/ingest")
def ingest_wokwi_telemetry(body: dict[str, Any], site_id: str | None = None, db: Session = Depends(get_db)):
    """Ingest live JSON telemetry from Wokwi project 477521778736177153 without overwriting real PHYSICAL readings."""
    rx_info = wokwi_bridge.record_wokwi_payload(body)
    target_site = db.get(Site, site_id) if site_id else None
    if not target_site:
        dev_uid = body.get("device_id")
        if dev_uid:
            dev = db.query(Device).filter_by(device_uid=dev_uid).first()
            if dev:
                target_site = db.get(Site, dev.site_id)
    if not target_site:
        target_site = (
            db.query(Site).filter(Site.project_code == "BW-HYD-01").first()
            or db.query(Site).filter(Site.name.ilike("%Lakeview%")).first()
            or db.query(Site).filter(Site.status == "ACTIVE").order_by(Site.created_at).first()
        )
    if not target_site:
        return {"accepted": True, "persisted": 0, "wokwi": rx_info}

    zone_hint = str(body.get("zone") or "").strip().lower()
    zones = db.query(Zone).filter_by(site_id=target_site.id).all()
    target_zone = next((z for z in zones if zone_hint and zone_hint in (z.name or "").lower()), zones[0] if zones else None)
    site_devices = db.query(Device).filter_by(site_id=target_site.id).all()
    cutoff_physical = now() - timedelta(hours=24)

    persisted = 0
    skipped_physical = []
    obs_time = now()

    for wkey, (metric_code, unit, _label) in wokwi_bridge.WOKWI_METRIC_MAP.items():
        if wkey not in body or body[wkey] is None:
            continue
        raw_val = body[wkey]

        # Data-source priority: never overwrite genuine recent PHYSICAL readings
        has_physical = db.query(SensorReading).filter(
            SensorReading.site_id == target_site.id,
            SensorReading.metric_code == metric_code,
            SensorReading.source_type == "PHYSICAL",
            SensorReading.observed_at >= cutoff_physical,
        ).first()
        if has_physical:
            skipped_physical.append(metric_code)
            continue

        matched_dev = next(
            (d for d in site_devices if (not target_zone or d.zone_id == target_zone.id) and metric_code in (d.device_uid or "").upper()),
            None,
        ) or next((d for d in site_devices if metric_code in (d.device_uid or "").upper()), None)

        num_val = None
        txt_val = None
        if isinstance(raw_val, bool):
            num_val = 1.0 if raw_val else 0.0
            txt_val = "YES" if raw_val else "NO"
        elif isinstance(raw_val, (int, float)):
            num_val = float(raw_val)
        else:
            txt_val = str(raw_val)

        if matched_dev:
            matched_dev.last_seen_at = obs_time
            matched_dev.status = "ONLINE"

        db.add(SensorReading(
            site_id=target_site.id,
            zone_id=target_zone.id if target_zone else None,
            device_id=matched_dev.id if matched_dev else None,
            metric_code=metric_code,
            value=num_val,
            value_text=txt_val,
            unit=unit,
            source_type="SIMULATION",
            quality="SIMULATED",
            observed_at=obs_time,
            received_at=obs_time,
            device_uptime_ms=body.get("timestamp_ms"),
            raw_payload=body,
        ))
        persisted += 1

    db.commit()
    return {
        "accepted": True,
        "site_id": target_site.id,
        "zone_id": target_zone.id if target_zone else None,
        "persisted": persisted,
        "skipped_physical": skipped_physical,
        "wokwi": rx_info,
    }


@app.get(f"{API}/sites/{{site_id}}/wokwi/status")
def site_wokwi_status(site_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    site = site_for_user(db, user, site_id)
    wstatus = wokwi_bridge.get_wokwi_connection_status()
    site_devices = db.query(Device).filter_by(site_id=site.id).all()
    cutoff_physical = now() - timedelta(hours=24)

    sensor_mappings = []
    for wkey, (metric_code, unit, label) in wokwi_bridge.WOKWI_METRIC_MAP.items():
        phys_reading = (
            db.query(SensorReading)
            .filter(
                SensorReading.site_id == site.id,
                SensorReading.metric_code == metric_code,
                SensorReading.source_type == "PHYSICAL",
                SensorReading.observed_at >= cutoff_physical,
            )
            .order_by(desc(SensorReading.observed_at))
            .first()
        )
        latest_any = (
            db.query(SensorReading)
            .filter(SensorReading.site_id == site.id, SensorReading.metric_code == metric_code)
            .order_by(desc(SensorReading.observed_at))
            .first()
        )
        matched_dev = next((d for d in site_devices if metric_code in (d.device_uid or "").upper()), None)

        live_payload = wstatus.get("last_payload") or {}
        wokwi_val = live_payload.get(wkey) if wstatus["stream_live"] and not phys_reading else None
        if phys_reading:
            active_source = "PHYSICAL_DB"
            current_val = phys_reading.value if phys_reading.value is not None else phys_reading.value_text
            observed_at = phys_reading.observed_at.isoformat() if phys_reading.observed_at else None
        elif wokwi_val is not None:
            active_source = "WOKWI_SIMULATION"
            current_val = wokwi_val
            observed_at = wstatus["last_received_at"]
        elif latest_any:
            active_source = f"DB_{latest_any.source_type}"
            current_val = latest_any.value if latest_any.value is not None else latest_any.value_text
            observed_at = latest_any.observed_at.isoformat() if latest_any.observed_at else None
        else:
            active_source = "NO_DATA"
            current_val = None
            observed_at = None

        sensor_mappings.append({
            "wokwi_key": wkey,
            "metric_code": metric_code,
            "label": label,
            "unit": unit,
            "device_id": matched_dev.id if matched_dev else None,
            "device_uid": matched_dev.device_uid if matched_dev else None,
            "zone_id": matched_dev.zone_id if matched_dev else None,
            "active_source": active_source,
            "protected_by_physical": bool(phys_reading),
            "current_value": current_val,
            "observed_at": observed_at,
        })

    return {**wstatus, "site_id": site.id, "sensors": sensor_mappings}


@app.get(f"{API}/sites/{{site_id}}/dust-risk-map")
def get_dust_risk_map(site_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    site = site_for_user(db, user, site_id)
    return dust_ai.compute_dust_risk_map(db, site)


@app.get(f"{API}/sites/{{site_id}}/ai-insights")
def get_ai_insights(site_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    site = site_for_user(db, user, site_id)
    return dust_ai.compute_ai_insights(db, site)


@app.post(f"{API}/sites/{{site_id}}/ai-insights/apply", status_code=201)
def apply_ai_recommendation(site_id: str, body: dict[str, Any], user: User = Depends(current_user), db: Session = Depends(get_db)):
    site = site_for_user(db, user, site_id)
    require_role(membership_for(db, user, site.organization_id), ROLES_OPERATOR)
    zone_id = body.get("zone_id")
    action_code = body.get("action_code") or "TARGETED_MISTING"
    title = body.get("title") or f"AI Resource-Optimised Action ({action_code})"
    reason = body.get("reason") or "Selected by lowest-resource AI optimisation engine"
    water_target = float(body.get("water_litres") or 0.0)
    before = body.get("before_readings") or {}

    role = role_for_user(db, user)
    initial_status = "APPROVED" if role == "CUSTOMER_MANAGER" else "PENDING_APPROVAL"

    iv = Intervention(
        site_id=site.id,
        zone_id=zone_id,
        intervention_type=action_code,
        title=title[:180],
        reason=reason[:500],
        status=initial_status,
        control_mode="AI_OPTIMIZED",
        water_target_litres=water_target,
        operator_user_id=user.id,
        before_readings=before,
    )
    db.add(iv)
    db.flush()
    db.add(InterventionEvent(
        intervention_id=iv.id,
        actor_user_id=user.id,
        event_type="AI_RECOMMENDED",
        note=reason[:500],
        details={"action_code": action_code, "water_target_litres": water_target},
    ))
    audit(db, site.organization_id, user.id, "AI_INTERVENTION_QUEUED", "intervention", iv.id, {"action_code": action_code, "status": initial_status})
    db.commit()
    db.refresh(iv)
    return intervention_json(iv)


@app.post(f"{API}/interventions/{{intervention_id}}/evaluate")
def evaluate_intervention(intervention_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    iv = db.get(Intervention, intervention_id)
    if not iv:
        raise HTTPException(404, "Intervention not found")
    site = site_for_user(db, user, iv.site_id)
    require_role(membership_for(db, user, site.organization_id), ROLES_OPERATOR)
    return dust_ai.evaluate_intervention_outcome(db, iv, user.id)

@app.patch(f"{API}/devices/{{device_id}}")
def update_device(device_id: str, body: dict[str, Any], user: User = Depends(current_user), db: Session = Depends(get_db)):
    device=db.get(Device,device_id)
    if not device: raise HTTPException(404,"Device not found")
    site=site_for_user(db,user,device.site_id)
    # Only Customer Manager can edit/modify devices and sensors; device_uid and id are immutable
    require_role(membership_for(db,user,site.organization_id),ROLES_MANAGE)
    allowed={"zone_id","name","device_type","firmware","manufacturer","model","protocol","scope","calibration_due","latitude","longitude","status","metadata"}
    if not body or not set(body).issubset(allowed):
        raise HTTPException(422,"Only permitted device metadata, location and zone assignment can be updated")
    if "zone_id" in body:
        zone_id=body["zone_id"]
        if zone_id is not None and not db.query(Zone).filter_by(id=zone_id,site_id=site.id).first():
            raise HTTPException(422,"Zone does not belong to this site")
        device.zone_id=zone_id
    limits={"name":180,"device_type":80,"firmware":80,"manufacturer":120,"model":120,"protocol":60,"scope":24,"status":24}
    for key, max_len in limits.items():
        if key in body:
            value=body[key]
            if value is None and key in ("firmware","manufacturer","model","protocol","scope"):
                setattr(device,key,None)
                continue
            if not isinstance(value,str) or not value.strip() or len(value)>max_len:
                raise HTTPException(422,f"{key} must be a non-empty string of at most {max_len} characters")
            setattr(device,key,value.strip())
    for coord in ("latitude","longitude"):
        if coord in body:
            device_val = body[coord]
            setattr(device, coord, float(device_val) if device_val not in ("", None) else None)
    if "calibration_due" in body:
        cd = body["calibration_due"]
        device.calibration_due = date.fromisoformat(cd) if cd else None
    if "metadata" in body and isinstance(body["metadata"], dict):
        next_meta = dict(device.metadata or {})
        for k, v in body["metadata"].items():
            if k != "_credential_hash":
                next_meta[k] = v
        device.metadata = next_meta
    audit(db,site.organization_id,user.id,"DEVICE_UPDATED","device",device.id,{"fields":list(body.keys())})
    db.commit();db.refresh(device)
    clean_meta = dict(device.metadata or {}); clean_meta.pop("_credential_hash", None)
    return {"id":device.id,"device_uid":device.device_uid,"name":device.name,"device_type":device.device_type,"firmware":device.firmware,"manufacturer":device.manufacturer,"model":device.model,"zone_id":device.zone_id,"source_type":device.source_type,"latitude":device.latitude,"longitude":device.longitude,"calibration_due":device.calibration_due.isoformat() if device.calibration_due else None,"recorded_status":device.status,"metadata":clean_meta}

@app.delete(f"{API}/devices/{{device_id}}")
def delete_device(device_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    device=db.get(Device,device_id)
    if not device: raise HTTPException(404,"Device not found")
    site=site_for_user(db,user,device.site_id)
    require_role(membership_for(db,user,site.organization_id),ROLES_MANAGE)
    _clear_fk_references(
        db,
        "device_id",
        device.id,
        nullify_tables=("telemetry_events","sensor_readings","alerts","control_commands"),
        delete_tables=("device_metrics","device_calibrations","device_connection_logs"),
    )
    audit(db,site.organization_id,user.id,"DEVICE_DELETED","device",device.id,{"device_uid":device.device_uid,"name":device.name})
    db.delete(device);db.commit()
    return {"status":"deleted","id":device_id}

@app.get(f"{API}/sites/{{site_id}}/overview")
def overview(site_id: str, range: str = "24 hours", source: str | None = None, zone_id: str | None = None, device_uid: str | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    site=site_for_user(db,user,site_id); zones=db.query(Zone).filter_by(site_id=site.id).order_by(Zone.code).all()
    if zone_id and zone_id not in {z.id for z in zones}: raise HTTPException(404,"Zone not found")
    selected_device=None
    if device_uid:
        selected_device=db.query(Device).filter_by(site_id=site.id,device_uid=device_uid).first()
        if not selected_device: raise HTTPException(404,"Device not found")
    source_value=source.upper() if source and source.upper() not in ("ALL","") else None
    latest_q=db.query(TelemetryEvent).filter_by(site_id=site.id)
    if zone_id: latest_q=latest_q.filter_by(zone_id=zone_id)
    if source_value: latest_q=latest_q.filter_by(source_type=source_value)
    if selected_device: latest_q=latest_q.filter_by(device_id=selected_device.id)
    latest=latest_q.order_by(desc(TelemetryEvent.received_at)).first()
    if not latest:
        reading_rows = reading_events(
            db, site.id, zone_id=zone_id, source_type=source_value,
            device_id=selected_device.id if selected_device else None, limit=1,
        )
        latest = reading_rows[-1] if reading_rows else None
    risk=site_risk_compute(site,zones,db); alerts=db.query(Alert).filter_by(site_id=site.id,status="ACTIVE").count()
    fresh = count_connected_devices(db, site_id=site.id, device_id=selected_device.id if selected_device else None)
    since = None if range.lower() in ("all", "") else now()-timedelta(days=1 if range in ("24 hours","Today") else 7 if range=="7 days" else 30)
    event_q=db.query(TelemetryEvent).filter(TelemetryEvent.site_id==site.id)
    if since: event_q=event_q.filter(TelemetryEvent.received_at>=since)
    if zone_id: event_q=event_q.filter(TelemetryEvent.zone_id==zone_id)
    if source_value: event_q=event_q.filter(TelemetryEvent.source_type==source_value)
    if selected_device: event_q=event_q.filter_by(device_id=selected_device.id)
    events=event_q.order_by(TelemetryEvent.received_at).limit(1000).all()
    if not events:
        events = reading_events(
            db, site.id, zone_id=zone_id, source_type=source_value,
            device_id=selected_device.id if selected_device else None,
            since=since, limit=1000,
        )
    latest_pm25=next(
        (event for event in reversed(events) if event.metrics.get("pm25_ug_m3") is not None),
        None,
    )
    latest_pm10=next(
        (event for event in reversed(events) if event.metrics.get("pm10_ug_m3") is not None),
        None,
    )
    if not latest_pm25 and latest and latest.metrics.get("pm25_ug_m3") is not None:
        latest_pm25 = latest
    if not latest_pm10 and latest and latest.metrics.get("pm10_ug_m3") is not None:
        latest_pm10 = latest
    series=[]
    for e in events:
        m=e.metrics or {}
        if m.get("pm10_ug_m3") is not None or m.get("pm25_ug_m3") is not None: series.append({"time":e.received_at.strftime("%H:%M"),"pm10":m.get("pm10_ug_m3"),"pm25":m.get("pm25_ug_m3"),"source_type":e.source_type})
    pm=latest.metrics if latest else {}; source=latest.source_type if latest else "NO DATA"
    day_start=now().replace(hour=0,minute=0,second=0,microsecond=0)
    water_today=db.query(func.coalesce(func.sum(ResourceMeasurement.quantity_litres),0)).filter(
        ResourceMeasurement.site_id==site.id,
        ResourceMeasurement.occurred_at>=day_start,
    ).scalar()
    return {"site_id":site.id,"source":source,"last_updated_at":latest.received_at.isoformat() if latest else None,
            "kpis":{
                "pm25":latest_pm25.metrics.get("pm25_ug_m3") if latest_pm25 else None,
                "pm25_observed_at":latest_pm25.received_at.isoformat() if latest_pm25 else None,
                "pm25_source_type":latest_pm25.source_type if latest_pm25 else None,
                "pm25_quality":latest_pm25.quality if latest_pm25 else None,
                "pm10":latest_pm10.metrics.get("pm10_ug_m3") if latest_pm10 else None,
                "pm10_observed_at":latest_pm10.received_at.isoformat() if latest_pm10 else None,
                "pm10_source_type":latest_pm10.source_type if latest_pm10 else None,
                "pm10_quality":latest_pm10.quality if latest_pm10 else None,
                "risk_level":risk["level"],"active_alerts":alerts,
                "connected_devices":fresh,"tank_level_pct":pm.get("tank_level_pct"),
                "water_today_litres":float(water_today or 0),
            },
            "zones":[{"id":z.id,"zone_code":z.zone_code,"name":z.name,"type":z.zone_type,"risk":risk["zones"].get(z.id),"latest":event_json(latest_by_zone(db,site.id,z.id)) if latest_by_zone(db,site.id,z.id) else None} for z in zones],"series":series,"data_quality":risk["data_quality"]}

def site_risk_compute(site,zones,db):
    zone_results={}; scores=[]; qualities=[]
    for z in zones:
        ev=latest_by_zone(db,site.id,z.id); r=risk_for(site,ev,thresholds_for_zone(db,z.id)); zone_results[z.id]=r; qualities.append(r["data_quality"])
        if r["score"] is not None:scores.append(r["score"])
    level="UNKNOWN" if not scores else "CRITICAL" if max(scores)>=85 else "HIGH" if max(scores)>=60 else "MODERATE" if max(scores)>=35 else "LOW"
    return {"level":level,"zones":zone_results,"data_quality":"VALID" if scores else "INSUFFICIENT"}

@app.get(f"{API}/sites/{{site_id}}/map-state")
def map_state(site_id: str, user: User=Depends(current_user), db: Session=Depends(get_db)):
    site=site_for_user(db,user,site_id); config=db.query(SiteMapConfig).filter_by(site_id=site.id).first(); zones=db.query(Zone).filter_by(site_id=site.id).all()
    return {"site_id":site.id,"center":{"longitude":site.longitude,"latitude":site.latitude},"boundary_name":config.boundary_name if config else None,"boundary_geojson":config.geometry_geojson if config else None,"zones":[zone_json(z) for z in zones],"mapbox_configured":bool(os.getenv("VITE_MAPBOX_TOKEN"))}

@app.get(f"{API}/sites/{{site_id}}/zone-boundaries")
def list_zone_boundaries(site_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    site = site_for_user(db, user, site_id)
    zones = {str(zone.id): zone for zone in db.query(Zone).filter_by(site_id=site.id).all()}
    rows = db.query(ZoneBoundary).filter_by(site_id=site.id).all()
    return [{
        "zone_id": row.zone_id,
        "zone_name": zones[row.zone_id].name,
        "zone_code": zones[row.zone_id].zone_code,
        "coordinate_system": row.coordinate_system,
        "reference_id": row.reference_id,
        "vertices": row.vertices,
        "updated_at": row.updated_at.isoformat(),
    } for row in rows if row.zone_id in zones]

@app.put(f"{API}/zones/{{zone_id}}/boundary")
def save_zone_boundary(zone_id: str, body: dict[str, Any], user: User = Depends(current_user), db: Session = Depends(get_db)):
    zone = db.get(Zone, zone_id)
    if not zone:
        raise HTTPException(404, "Zone not found")
    site = site_for_user(db, user, zone.site_id)
    require_role(membership_for(db, user, site.organization_id), ROLES_MANAGE)
    vertices = body.get("vertices")
    reference_id = body.get("reference_id")
    if body.get("coordinate_system") != "SITE_LOCAL_METERS":
        raise HTTPException(422, "Zone boundary coordinates must use SITE_LOCAL_METERS")
    if not isinstance(reference_id, str) or not reference_id.strip():
        raise HTTPException(422, "Provide the ID of the surveyed site-plan or ground-control reference")
    if not isinstance(vertices, list) or len(vertices) < 3:
        raise HTTPException(422, "Provide at least three measured 3D boundary vertices")
    for vertex in vertices:
        if (
            not isinstance(vertex, list)
            or len(vertex) != 3
            or any(isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) for value in vertex)
        ):
            raise HTTPException(422, "Each boundary vertex must contain three finite meter coordinates")
    if len({tuple(vertex) for vertex in vertices}) < 3:
        raise HTTPException(422, "A zone boundary must contain at least three distinct vertices")
    boundary = db.query(ZoneBoundary).filter_by(zone_id=zone.id).first()
    if not boundary:
        boundary = ZoneBoundary(zone_id=zone.id, site_id=site.id)
    boundary.coordinate_system = "SITE_LOCAL_METERS"
    boundary.reference_id = reference_id.strip()[:180]
    boundary.vertices = vertices
    boundary.updated_by = user.id
    boundary.updated_at = now()
    db.add(boundary)
    # Persist drawing-space polygon & reference metadata directly on Zone as well
    drawing_polygon = body.get("drawing_polygon")
    geo = dict(zone.boundary_geojson or {})
    geo["site_local_vertices"] = vertices
    geo["reference_id"] = boundary.reference_id
    if isinstance(drawing_polygon, list) and len(drawing_polygon) >= 3:
        geo["drawing_polygon"] = drawing_polygon
    if body.get("drawing_asset_id"):
        geo["drawing_asset_id"] = body.get("drawing_asset_id")
    zone.boundary_geojson = geo
    audit(db, site.organization_id, user.id, "ZONE_BOUNDARY_UPDATED", "zone_boundary", boundary.id, {
        "zone_id": zone.id,
        "reference_id": boundary.reference_id,
        "vertex_count": len(vertices),
    })
    db.commit()
    db.refresh(boundary)
    return {
        "zone_id": zone.id,
        "coordinate_system": boundary.coordinate_system,
        "reference_id": boundary.reference_id,
        "vertices": boundary.vertices,
        "drawing_polygon": geo.get("drawing_polygon"),
        "drawing_asset_id": geo.get("drawing_asset_id"),
        "updated_at": boundary.updated_at.isoformat(),
    }

@app.get(f"{API}/sites/{{site_id}}/3d-scene-data")
def get_3d_scene_data(site_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    site = site_for_user(db, user, site_id)
    assets = db.query(SiteAsset).filter_by(site_id=site.id).order_by(desc(SiteAsset.is_primary), desc(SiteAsset.created_at)).all()
    image_layouts = [a for a in assets if (a.mime_type or "").startswith("image/")]
    primary_layout = image_layouts[0] if image_layouts else (assets[0] if assets else None)
    zones = db.query(Zone).filter_by(site_id=site.id).order_by(Zone.zone_code).all()
    boundaries = {b.zone_id: b for b in db.query(ZoneBoundary).filter_by(site_id=site.id).all()}
    media_rows = db.query(SiteMedia).filter_by(site_id=site.id, is_visible=True).filter(
        SiteMedia.media_type.in_(["PHOTO", "PANORAMA", "DRONE_IMAGE"])
    ).order_by(desc(SiteMedia.created_at)).all()
    photos_by_zone = {}
    aerial_photos = []
    for m in media_rows:
        item = {
            "id": m.id,
            "zone_id": m.zone_id,
            "media_type": m.media_type,
            "title": m.title or m.file_name,
            "description": m.description,
            "file_name": m.file_name,
            "mime_type": m.mime_type,
            "camera_metadata": m.camera_metadata or {},
            "uploaded_by": m.uploaded_by,
            "captured_at": m.captured_at.isoformat() if m.captured_at else None,
            "created_at": m.created_at.isoformat() if m.created_at else None,
            "download_url": f"{API}/site-media/{m.id}",
        }
        if m.zone_id:
            photos_by_zone.setdefault(m.zone_id, []).append(item)
        else:
            aerial_photos.append(item)
    versions = db.query(ReconstructionVersion).filter_by(site_id=site.id).order_by(ReconstructionVersion.zone_id, desc(ReconstructionVersion.version)).all()
    published_by_zone = {}
    for v in versions:
        if v.status in {"PUBLISHED", "ARCHIVED"}:
            published_by_zone.setdefault(v.zone_id, []).append(v)

    zone_payloads = []
    for z in zones:
        z_photos = photos_by_zone.get(z.id, [])
        zb = boundaries.get(z.id)
        has_published_mesh = bool(published_by_zone.get(z.id))
        if has_published_mesh:
            recon_mode = "PUBLISHED_3D_MESH"
        elif len(z_photos) >= 2 and (zb or (z.boundary_geojson or {}).get("drawing_polygon")):
            recon_mode = "IMAGE_BASED_3D"
        elif len(z_photos) >= 2:
            recon_mode = "IMAGE_BASED_3D_UNBOUNDED"
        elif len(z_photos) == 1:
            recon_mode = "INSUFFICIENT_PHOTOS"
        else:
            recon_mode = "NO_PHOTOS"
        zone_payloads.append({
            **zone_json(z),
            "surveyed_boundary": {
                "zone_id": zb.zone_id,
                "zone_name": z.name,
                "zone_code": z.zone_code,
                "coordinate_system": zb.coordinate_system,
                "reference_id": zb.reference_id,
                "vertices": zb.vertices,
                "updated_at": zb.updated_at.isoformat(),
            } if zb else None,
            "photos": z_photos,
            "photo_count": len(z_photos),
            "reconstruction_mode": recon_mode,
        })

    devices_payload = []
    wokwi_status = wokwi_bridge.get_wokwi_connection_status()
    for d in db.query(Device).filter_by(site_id=site.id).order_by(Device.name).all():
        computed_status, effective_last_seen = compute_device_status(db, d, wokwi_status)
        meta = dict(d.metadata or {}); meta.pop("_credential_hash", None)
        latest_ev = db.query(TelemetryEvent).filter_by(device_id=d.id).order_by(desc(TelemetryEvent.received_at)).first()
        latest_metrics = dict(latest_ev.metrics or {}) if latest_ev else {}
        if latest_ev and latest_ev.states:
            latest_metrics.update(latest_ev.states)
        if not latest_metrics:
            r_rows = reading_events(db, site.id, device_id=d.id, limit=1)
            if r_rows:
                latest_metrics = {**(r_rows[-1].metrics or {}), **(r_rows[-1].states or {})}
        devices_payload.append({
            "id": d.id,
            "device_uid": d.device_uid,
            "name": d.name,
            "device_type": d.device_type,
            "source_type": d.source_type,
            "zone_id": d.zone_id,
            "status": computed_status,
            "last_seen_at": effective_last_seen.isoformat() if effective_last_seen else None,
            "calibration_due": d.calibration_due.isoformat() if d.calibration_due else None,
            "latitude": d.latitude,
            "longitude": d.longitude,
            "metadata": meta,
            "latest_metrics": latest_metrics or {},
        })

    return {
        "site": site_json(site, db),
        "layout": {
            "id": primary_layout.id,
            "filename": primary_layout.filename,
            "mime_type": primary_layout.mime_type,
            "georeference": primary_layout.georeference or {},
            "preview_url": f"{API}/assets/{primary_layout.id}",
        } if primary_layout else None,
        "aerial_photos": aerial_photos,
        "zones": zone_payloads,
        "devices": devices_payload,
    }

@app.get(f"{API}/sites/{{site_id}}/alerts")
def list_alerts(site_id: str, status_filter: str | None = None, severity: str | None = None, user: User=Depends(current_user), db: Session=Depends(get_db)):
    site=site_for_user(db,user,site_id); q=db.query(Alert).filter_by(site_id=site.id)
    if status_filter:q=q.filter_by(status=status_filter.upper())
    if severity:q=q.filter_by(severity=severity.upper())
    return [alert_json(a) for a in q.order_by(desc(Alert.created_at)).limit(500).all()]

def alert_json(a, db=None):
    note = None
    if db is not None:
        latest_note = db.query(AlertNote).filter_by(alert_id=a.id).order_by(desc(AlertNote.created_at)).first()
        note = latest_note.note if latest_note else None
    return {"id":a.id,"alert_type":a.alert_type,"severity":a.severity,"title":a.title,"details":a.details,"source_type":a.source_type,"status":a.status,"zone_id":a.zone_id,"device_id":a.device_id,"assigned_to":a.assigned_to,"note":note,"created_at":a.created_at.isoformat(),"resolved_at":a.resolved_at.isoformat() if a.resolved_at else None}

def alert_action(alert_id, action, body, user, db):
    a=db.get(Alert,alert_id)
    if not a:raise HTTPException(404,"Alert not found")
    site_for_user(db,user,a.site_id)
    if action=="acknowledge":
        if a.status=="ACTIVE": a.status="ACKNOWLEDGED"
    else:a.status="RESOLVED";a.resolved_at=now()
    if body.note:db.add(AlertNote(alert_id=a.id,user_id=user.id,note=body.note))
    if body.assigned_to:a.assigned_to=body.assigned_to
    if action == "acknowledge":
        a.acknowledged_by = user.id
        a.acknowledged_at = now()
    audit(db,a.organization_id,user.id,f"ALERT_{action.upper()}","alert",a.id,{"note":body.note})
    db.commit();return alert_json(a, db)

@app.post(f"{API}/alerts/{{alert_id}}/acknowledge")
def acknowledge(alert_id: str, body: AlertAction, user: User=Depends(current_user), db: Session=Depends(get_db)): return alert_action(alert_id,"acknowledge",body,user,db)
@app.post(f"{API}/alerts/{{alert_id}}/resolve")
def resolve_alert(alert_id: str, body: AlertAction, user: User=Depends(current_user), db: Session=Depends(get_db)): return alert_action(alert_id,"resolve",body,user,db)

@app.post(f"{API}/sites/{{site_id}}/interventions", status_code=201)
def create_intervention(site_id: str, body: InterventionCreate, user: User=Depends(current_user), db: Session=Depends(get_db)):
    site=site_for_user(db,user,site_id);membership=membership_for(db,user,site.organization_id);require_role(membership,ROLES_OPERATOR)
    if body.site_id!=site.id:raise HTTPException(422,"Site mismatch")
    if body.zone_id and not db.query(Zone).filter_by(id=body.zone_id,site_id=site.id).first():raise HTTPException(422,"Zone mismatch")
    item=Intervention(site_id=site.id,zone_id=body.zone_id,intervention_type=body.intervention_type,title=body.intervention_type,reason=body.rationale,status="DRAFT",control_mode="MANUAL",operator_user_id=user.id)
    db.add(item);db.flush();audit(db,site.organization_id,user.id,"INTERVENTION_DRAFTED","intervention",item.id);db.commit();db.refresh(item);return intervention_json(item)

def _clean_rationale(text_val: str | None) -> str | None:
    if not text_val:
        return text_val
    if "synthetic" in text_val.lower():
        return "Dust control intervention based on site zone monitoring"
    return text_val

def intervention_json(i):return {"id":i.id,"site_id":i.site_id,"zone_id":i.zone_id,"intervention_type":i.intervention_type,"title":i.title,"reason":_clean_rationale(i.reason),"status":i.status,"control_mode":i.control_mode,"equipment_id":i.equipment_id,"water_target_litres":i.water_target_litres,"water_used_litres":i.water_used_litres,"operator_user_id":i.operator_user_id,"started_at":i.started_at.isoformat() if i.started_at else None,"completed_at":i.completed_at.isoformat() if i.completed_at else None,"created_at":i.created_at.isoformat(),"before_readings":i.before_readings,"after_readings":i.after_readings,"outcome":i.outcome,"outcome_notes":i.outcome_notes}

@app.get(f"{API}/sites/{{site_id}}/interventions")
def list_interventions(site_id:str,user:User=Depends(current_user),db:Session=Depends(get_db)):
    site=site_for_user(db,user,site_id);return [intervention_json(x) for x in db.query(Intervention).filter_by(site_id=site.id).order_by(desc(Intervention.created_at)).limit(300).all()]

@app.post(f"{API}/interventions/{{intervention_id}}/approve")
def approve_intervention(intervention_id:str,user:User=Depends(current_user),db:Session=Depends(get_db)):
    item=db.get(Intervention,intervention_id)
    if not item:raise HTTPException(404,"Intervention not found")
    site=site_for_user(db,user,item.site_id);require_role(membership_for(db,user,site.organization_id),ROLES_MANAGE)
    if item.status!="DRAFT" and item.status!="PENDING_APPROVAL":raise HTTPException(409,"Intervention is not awaiting approval")
    item.status="APPROVED";db.add(InterventionEvent(intervention_id=item.id,actor_user_id=user.id,event_type="APPROVED",note="Approved"));audit(db,site.organization_id,user.id,"INTERVENTION_APPROVED","intervention",item.id);db.commit();return intervention_json(item)

@app.post(f"{API}/interventions/{{intervention_id}}/execute")
def execute_intervention(intervention_id:str,user:User=Depends(current_user),db:Session=Depends(get_db)):
    item=db.get(Intervention,intervention_id)
    if not item:raise HTTPException(404,"Intervention not found")
    site=site_for_user(db,user,item.site_id);require_role(membership_for(db,user,site.organization_id),ROLES_OPERATOR)
    if item.status!="APPROVED":raise HTTPException(409,"Only an approved intervention can be queued")
    raise HTTPException(409,"No verified actuator transport is configured. The ESP32 local interlocks must remain authoritative.")

@app.get(f"{API}/sites/{{site_id}}/reports")
def report_history(site_id:str,user:User=Depends(current_user),db:Session=Depends(get_db)):
    site=site_for_user(db,user,site_id);return [{"id":r.id,"report_type":r.report_type,"parameters":r.parameters,"created_at":r.created_at.isoformat()} for r in db.query(Report).filter_by(site_id=site.id).order_by(desc(Report.created_at)).limit(100).all()]

@app.post(f"{API}/sites/{{site_id}}/reports",status_code=201)
def create_report(site_id:str,body:dict[str,Any],user:User=Depends(current_user),db:Session=Depends(get_db)):
    site=site_for_user(db,user,site_id);require_role(membership_for(db,user,site.organization_id),{"CUSTOMER_MANAGER","SITE_MANAGER"})
    report_type=body.get("report_type","DAILY").upper()
    if report_type not in {"DAILY","WEEKLY","MONTHLY"}:raise HTTPException(422,"Report type must be DAILY, WEEKLY or MONTHLY")
    range_value=body.get("range","24 hours")
    range_days={"today":1,"24 hours":1,"7 days":7,"30 days":30}.get(str(range_value).lower())
    if range_days is None:raise HTTPException(422,"Range must be Today, 24 hours, 7 days or 30 days")
    source_value=str(body.get("source","ALL")).upper()
    if source_value not in {"ALL","PHYSICAL","SIMULATION"}:raise HTTPException(422,"Source must be ALL, PHYSICAL or SIMULATION")
    q=db.query(TelemetryEvent).filter_by(site_id=site.id).filter(TelemetryEvent.received_at>=now()-timedelta(days=range_days))
    if source_value!="ALL":q=q.filter(TelemetryEvent.source_type==source_value)
    events=q.order_by(TelemetryEvent.received_at).all()
    today=date.today();period_start=today-timedelta(days=range_days-1)
    source_coverage={}
    for event in events:
        source_coverage[event.source_type]=source_coverage.get(event.source_type,0)+1
    filters={**body,"source":source_value,"event_count":len(events),"created_at":now().isoformat()}
    record=Report(site_id=site.id,report_type=report_type,period_start=period_start,period_end=today,filters=filters,status="GENERATED",generated_by=user.id,source_coverage=source_coverage,data_gaps=[])
    db.add(record);audit(db,site.organization_id,user.id,"REPORT_CREATED","report",record.id,record.parameters);db.commit();db.refresh(record)
    output=io.StringIO();writer=csv.writer(output);writer.writerow(["received_at_utc","device_uid","zone_id","source_type","quality","pm25_ug_m3","pm10_ug_m3","temperature_c","humidity_pct","wind_speed_kmh","tank_level_pct","water_flow_lpm"])
    for e in events:
        m=e.metrics or {};writer.writerow([e.received_at.isoformat(),e.device.device_uid if e.device else "",e.zone_id or "",e.source_type,e.quality,*[m.get(k) for k in ("pm25_ug_m3","pm10_ug_m3","temperature_c","humidity_pct","wind_speed_kmh","tank_level_pct","water_flow_lpm")]])
    content=output.getvalue().encode("utf-8");filename=f"aerova-{report_type.lower()}-{record.id[:8]}.csv"
    return StreamingResponse(io.BytesIO(content),media_type="text/csv",headers={"Content-Disposition":f'attachment; filename="{filename}"',"X-Report-ID":record.id,"X-Data-Gaps":str(max(0,1-len(events)))})

@app.get(f"{API}/search")
def universal_search(q: str = "", limit: int = 20, user: User = Depends(current_user), db: Session = Depends(get_db)):
    term=(q or "").strip()
    if len(term)<2: return {"results":[]}
    like=f"%{term}%"; cap=min(max(limit,1),25); out=[]
    def add(kind, item_id, title, subtitle, target, site_id=None):
        if len(out)<cap: out.append({"type":kind,"id":item_id,"title":title,"subtitle":subtitle or "","target":target,"site_id":site_id})
    if platform_admin(db, user):
        for org in db.query(Organization).filter(Organization.name.ilike(like)).limit(cap): add("customer",org.id,org.name,org.status,"customers")
        for s,o in db.query(Site,Organization).join(Organization,Organization.id==Site.organization_id).filter(or_(Site.name.ilike(like),Site.code.ilike(like),Site.address.ilike(like))).limit(cap): add("project",s.id,s.name,o.name,"projects",s.id)
        for person,m,org in db.query(User,Membership,Organization).join(Membership,Membership.user_id==User.id).join(Organization,Organization.id==Membership.organization_id).filter(Membership.role.in_(["CUSTOMER_MANAGER","SITE_MANAGER","WATER_DRIVER"]),or_(User.full_name.ilike(like),User.email.ilike(like))).limit(cap): add("person",person.id,person.full_name,f"{m.role} · {org.name}","users")
        return {"results":out[:cap]}
    if role_for_user(db,user)=="WATER_DRIVER":
        for t in db.query(WaterTask).filter(WaterTask.accepted_by==user.id,or_(WaterTask.title.ilike(like),WaterTask.task_code.ilike(like))).order_by(desc(WaterTask.created_at)).limit(cap):
            site=db.get(Site,t.site_id); add("task",t.id,t.title,site.name if site else t.status,"tasks",t.site_id)
        return {"results":out}
    site_ids=set()
    for m in db.query(Membership).filter_by(user_id=user.id,status="ACTIVE"):
        if m.role=="CUSTOMER_MANAGER": site_ids.update(s.id for s in db.query(Site).filter_by(organization_id=m.organization_id))
        elif m.role=="SITE_MANAGER": site_ids.update(x.site_id for x in db.query(SiteMembership).filter_by(user_id=user.id,role="SITE_MANAGER"))
    if not site_ids: return {"results":[]}
    scoped=Site.id.in_(site_ids)
    for s in db.query(Site).filter(scoped,or_(Site.name.ilike(like),Site.code.ilike(like),Site.address.ilike(like))).limit(cap): add("project",s.id,s.name,s.code,"overview",s.id)
    for z,s in db.query(Zone,Site).join(Site,Site.id==Zone.site_id).filter(Zone.site_id.in_(site_ids),or_(Zone.name.ilike(like),Zone.code.ilike(like))).limit(cap): add("zone",z.id,z.name,s.name,"map",s.id)
    for d,s in db.query(Device,Site).join(Site,Site.id==Device.site_id).filter(Device.site_id.in_(site_ids),or_(Device.name.ilike(like),Device.device_uid.ilike(like))).limit(cap): add("device",d.id,d.name,d.device_uid,"management",s.id)
    for a,s in db.query(Alert,Site).join(Site,Site.id==Alert.site_id).filter(Alert.site_id.in_(site_ids),or_(Alert.title.ilike(like),Alert.id.ilike(like))).limit(cap): add("alert",a.id,a.title,s.name,"alerts",s.id)
    for i,s in db.query(Intervention,Site).join(Site,Site.id==Intervention.site_id).filter(Intervention.site_id.in_(site_ids),or_(Intervention.intervention_type.ilike(like),Intervention.id.ilike(like))).limit(cap): add("intervention",i.id,i.intervention_type,s.name,"interventions",s.id)
    for r,s in db.query(Report,Site).join(Site,Site.id==Report.site_id).filter(Report.site_id.in_(site_ids),or_(Report.report_type.ilike(like),Report.id.ilike(like))).limit(cap): add("report",r.id,r.report_type,s.name,"reports",s.id)
    org_ids={m.organization_id for m in db.query(Membership).filter_by(user_id=user.id,status="ACTIVE")}
    for person,m in db.query(User,Membership).join(Membership,Membership.user_id==User.id).filter(Membership.organization_id.in_(org_ids),Membership.role.in_(["SITE_MANAGER","WATER_DRIVER"]),or_(User.full_name.ilike(like),User.email.ilike(like))).limit(cap):
        add("person",person.id,person.full_name,m.role,"resources" if m.role=="WATER_DRIVER" else "management")
    for t,s in db.query(WaterTask,Site).join(Site,Site.id==WaterTask.site_id).filter(WaterTask.site_id.in_(site_ids),or_(WaterTask.title.ilike(like),WaterTask.id.ilike(like))).limit(cap): add("task",t.id,t.title,s.name,"resources",s.id)
    return {"results":out[:cap]}

@app.get(f"{API}/organizations/{{organization_id}}/alerts")
def organization_alerts(organization_id:str,user:User=Depends(current_user),db:Session=Depends(get_db)):
    require_role(membership_for(db,user,organization_id),ROLES_ADMIN)
    ids=[s.id for s in db.query(Site).filter_by(organization_id=organization_id)]
    if not ids: return []
    rows=[]
    for a,s in db.query(Alert,Site).join(Site,Site.id==Alert.site_id).filter(Alert.site_id.in_(ids)).order_by(desc(Alert.created_at)).limit(100):
        rows.append({**alert_json(a),"site_id":s.id,"site_name":s.name})
    return rows

@app.get(f"{API}/notifications")
def notifications(user:User=Depends(current_user),db:Session=Depends(get_db)):
    return [{"id":n.id,"site_id":n.site_id,"payload":n.payload,"read_at":n.read_at.isoformat() if n.read_at else None,"created_at":n.created_at.isoformat()} for n in db.query(Notification).filter(Notification.user_id==user.id).order_by(desc(Notification.created_at)).limit(100).all()]

@app.post(f"{API}/notifications/{{notification_id}}/read")
def mark_read(notification_id:str,user:User=Depends(current_user),db:Session=Depends(get_db)):
    item=db.get(Notification,notification_id)
    if not item or item.user_id!=user.id:raise HTTPException(404,"Notification not found")
    item.read_at=now();db.commit();return {"id":item.id,"read_at":item.read_at.isoformat()}

@app.get(f"{API}/audit-logs")
def audit_logs(organization_id:str,user:User=Depends(current_user),db:Session=Depends(get_db)):
    membership=membership_for(db,user,organization_id);require_role(membership,ROLES_ADMIN)
    return [{"id":r.id,"actor_id":r.actor_id,"action":r.action,"object_type":r.object_type,"object_id":r.object_id,"details":r.details,"created_at":r.created_at.isoformat()} for r in db.query(AuditLog).filter_by(organization_id=organization_id).order_by(desc(AuditLog.created_at)).limit(500).all()]

# Platform console: only separately granted AEROVA Admin users can call these routes.
def platform_audit(db,user,action,object_type,object_id,reason,details=None):
    if len((reason or "").strip()) < 3: raise HTTPException(422,"Provide an administrative reason")
    db.add(PlatformAuditLog(actor_id=user.id,action=action,object_type=object_type,object_id=object_id,details={"reason":reason.strip(),**(details or {})}))

@app.get(f"{API}/platform/overview")
def platform_overview(organization_id: str | None = None, range: str = "All", user:User=Depends(current_user),db:Session=Depends(get_db)):
    require_platform_admin(db,user)
    get_scalar = lambda query: db.execute(text(query)).scalar() or 0
    latest_reading = db.execute(text(
        f"SELECT observed_at,source_type,quality FROM {DB_TABLE_PREFIX}sensor_readings "
        "ORDER BY observed_at DESC LIMIT 1"
    )).mappings().first()
    revenue_rows = db.execute(text(
        f"SELECT currency,SUM(amount) AS amount FROM {DB_TABLE_PREFIX}business_transactions "
        "WHERE UPPER(transaction_status) IN ('PAID','SETTLED','COMPLETED') "
        "GROUP BY currency ORDER BY currency"
    )).mappings().all()
    water_usage_rows = db.execute(text(
        f"SELECT verification_source,SUM(quantity_litres) AS quantity_litres "
        f"FROM {DB_TABLE_PREFIX}water_resource_events GROUP BY verification_source "
        "ORDER BY verification_source"
    )).mappings().all()
    total_devices = db.query(Device).filter(Device.enabled.is_(True)).count()
    connected_devices = count_connected_devices(db)
    healthy_services = get_scalar(
        f"SELECT COUNT(*) FROM {DB_TABLE_PREFIX}platform_service_health "
        "WHERE UPPER(status) IN ('OK','HEALTHY','OPERATIONAL','UP')"
    )

    orgs = db.query(Organization).order_by(Organization.name).all()
    if organization_id and organization_id != "ALL":
        orgs = [o for o in orgs if o.id == organization_id]
    customer_breakdown = []
    for org in orgs:
        org_sites = db.query(Site).filter_by(organization_id=org.id).all()
        sids = [x.id for x in org_sites]
        dev_count = db.query(Device).filter(Device.site_id.in_(sids), Device.enabled.is_(True)).count() if sids else 0
        conn_count = sum(count_connected_devices(db, site_id=sid) for sid in sids)
        alerts_count = db.query(Alert).filter(Alert.site_id.in_(sids), Alert.status.in_(["ACTIVE", "ACKNOWLEDGED"])).count() if sids else 0
        iv_count = db.query(Intervention).filter(Intervention.site_id.in_(sids)).count() if sids else 0
        tx_rev = float(db.execute(text(
            f"SELECT COALESCE(SUM(amount),0) FROM {DB_TABLE_PREFIX}business_transactions "
            "WHERE organization_id=:oid AND UPPER(transaction_status) IN ('PAID','SETTLED','COMPLETED')"
        ), {"oid": org.id}).scalar() or 0)
        water_l = float(db.query(func.coalesce(func.sum(ResourceMeasurement.quantity_litres), 0)).filter(ResourceMeasurement.site_id.in_(sids)).scalar() or 0) if sids else 0.0
        customer_breakdown.append({
            "id": org.id,
            "name": org.name,
            "status": org.status,
            "projects": len(org_sites),
            "active_projects": sum(1 for x in org_sites if x.status == "ACTIVE"),
            "devices": dev_count,
            "connected_devices": conn_count,
            "active_alerts": alerts_count,
            "interventions": iv_count,
            "revenue": round(tx_rev, 2),
            "water_usage_litres": round(water_l, 1),
        })

    alert_severity_breakdown = [
        {"name": sev, "value": db.query(Alert).filter(Alert.severity == sev, Alert.status.in_(["ACTIVE", "ACKNOWLEDGED"])).count()}
        for sev in ("CRITICAL", "HIGH", "MODERATE", "LOW")
    ]
    intervention_status_breakdown = [
        {"name": st, "value": db.query(Intervention).filter(Intervention.status == st).count()}
        for st in ("DRAFT", "PENDING_APPROVAL", "APPROVED", "EXECUTING", "COMPLETED")
    ]
    device_status_breakdown = [
        {"name": "ONLINE", "value": connected_devices},
        {"name": "OFFLINE", "value": max(0, total_devices - connected_devices)},
    ]

    return {
        "total_customers": db.query(Organization).count(),
        "active_customers": db.query(Organization).filter_by(status="ACTIVE").count(),
        "total_projects": db.query(Site).count(),
        "active_projects": db.query(Site).filter(Site.status=="ACTIVE").count(),
        "customer_managers": db.query(User).filter_by(role="CUSTOMER_MANAGER").count(),
        "site_managers": db.query(User).filter_by(role="SITE_MANAGER").count(),
        "water_drivers": db.query(User).filter_by(role="WATER_DRIVER").count(),
        "service_providers": get_scalar(
            f"SELECT COUNT(*) FROM {DB_TABLE_PREFIX}service_providers WHERE provider_status='ACTIVE'"
        ),
        "service_requests": get_scalar(f"SELECT COUNT(*) FROM {DB_TABLE_PREFIX}service_requests"),
        "open_service_requests": get_scalar(
            f"SELECT COUNT(*) FROM {DB_TABLE_PREFIX}service_requests "
            "WHERE UPPER(status) NOT IN ('COMPLETED','CANCELLED','REJECTED')"
        ),
        "service_activity": get_scalar(f"SELECT COUNT(*) FROM {DB_TABLE_PREFIX}service_visits"),
        "business_transactions": get_scalar(f"SELECT COUNT(*) FROM {DB_TABLE_PREFIX}business_transactions"),
        "revenue": float(revenue_rows[0]["amount"]) if len(revenue_rows) == 1 else None,
        "revenue_currency": revenue_rows[0]["currency"] if len(revenue_rows) == 1 else None,
        "revenue_by_currency":[{"currency":row["currency"],"amount":float(row["amount"])} for row in revenue_rows],
        "water_usage_litres": float(get_scalar(
            f"SELECT COALESCE(SUM(quantity_litres),0) FROM {DB_TABLE_PREFIX}water_resource_events"
        )),
        "water_usage_by_source":[{
            "source":row["verification_source"],
            "quantity_litres":float(row["quantity_litres"]),
        } for row in water_usage_rows],
        "deployed_equipment": get_scalar(f"SELECT COUNT(*) FROM {DB_TABLE_PREFIX}equipment"),
        "active_interventions": db.query(Intervention).filter(
            Intervention.status.in_(["ACTIVE","APPROVED","EXECUTING","IN_PROGRESS"])
        ).count(),
        "active_alerts": db.query(Alert).filter(Alert.status.in_(["ACTIVE","ACKNOWLEDGED"])).count(),
        "critical_alert_sites": db.query(Alert.site_id).filter_by(
            status="ACTIVE", severity="CRITICAL"
        ).distinct().count(),
        "total_devices": total_devices,
        "connected_devices": connected_devices,
        "offline_devices": total_devices-connected_devices,
        "latest_reading_at": latest_reading["observed_at"].isoformat() if latest_reading else None,
        "latest_reading_source": latest_reading["source_type"] if latest_reading else None,
        "latest_reading_quality": latest_reading["quality"] if latest_reading else None,
        "healthy_services": healthy_services,
        "platform_services": get_scalar(f"SELECT COUNT(*) FROM {DB_TABLE_PREFIX}platform_service_health"),
        "customer_breakdown": customer_breakdown,
        "alert_severity_breakdown": alert_severity_breakdown,
        "intervention_status_breakdown": intervention_status_breakdown,
        "device_status_breakdown": device_status_breakdown,
        "recent_activity":[{"action":x.action,"object_type":x.object_type,"created_at":x.created_at.isoformat()} for x in db.query(PlatformAuditLog).order_by(desc(PlatformAuditLog.created_at)).limit(12).all()]
    }

@app.get(f"{API}/platform/services")
def platform_services(user:User=Depends(current_user),db:Session=Depends(get_db)):
    require_platform_admin(db,user)
    categories = db.execute(text(
        f"SELECT id,code,name,description,service_group,is_active "
        f"FROM {DB_TABLE_PREFIX}service_categories ORDER BY service_group,name"
    )).mappings().all()
    providers = db.execute(text(
        f"SELECT p.id,p.provider_code,p.organization_name,p.contact_name,p.email,p.phone,"
        f"p.city,p.state,p.provider_status,p.verification_status,p.service_coverage,"
        f"ps.id AS provider_service_id,ps.service_name,ps.description AS service_description,"
        f"ps.pricing_model,ps.base_rate,ps.rate_unit,ps.capacity,ps.capacity_unit,"
        f"ps.availability_status,ps.is_active AS service_active,c.id AS category_id,"
        f"c.name AS category_name,c.code AS category_code "
        f"FROM {DB_TABLE_PREFIX}service_providers p "
        f"LEFT JOIN {DB_TABLE_PREFIX}provider_services ps ON ps.provider_id=p.id "
        f"LEFT JOIN {DB_TABLE_PREFIX}service_categories c ON c.id=ps.service_category_id "
        "ORDER BY p.organization_name,ps.service_name"
    )).mappings().all()
    requests = db.execute(text(
        f"SELECT r.id,r.request_code,r.organization_id,o.name AS organization_name,"
        f"r.site_id,s.name AS site_name,r.service_category_id,c.name AS service_name,"
        f"r.title,r.description,r.priority,r.status,r.requested_start_at,r.requested_end_at,"
        f"r.estimated_quantity,r.quantity_unit,r.estimated_cost,r.created_at,"
        f"r.assigned_provider_service_id,p.organization_name AS provider_name "
        f"FROM {DB_TABLE_PREFIX}service_requests r "
        f"LEFT JOIN {DB_TABLE_PREFIX}organizations o ON o.id=r.organization_id "
        f"LEFT JOIN {DB_TABLE_PREFIX}sites s ON s.id=r.site_id "
        f"LEFT JOIN {DB_TABLE_PREFIX}service_categories c ON c.id=r.service_category_id "
        f"LEFT JOIN {DB_TABLE_PREFIX}provider_services ps ON ps.id=r.assigned_provider_service_id "
        f"LEFT JOIN {DB_TABLE_PREFIX}service_providers p ON p.id=ps.provider_id "
        "ORDER BY r.created_at DESC LIMIT 500"
    )).mappings().all()
    return {
        "categories": [dict(row) for row in categories],
        "providers": [dict(row) for row in providers],
        "requests": [dict(row) for row in requests],
    }

@app.patch(f"{API}/platform/service-providers/{{provider_id}}")
def platform_update_service_provider(provider_id:str,body:dict[str,Any],user:User=Depends(current_user),db:Session=Depends(get_db)):
    require_platform_admin(db,user)
    if not set(body).issubset({"provider_status","verification_status","reason"}) or not body:
        raise HTTPException(422,"Only provider status and verification status can be changed")
    if body.get("provider_status") not in (None,"ACTIVE","INACTIVE","SUSPENDED"):
        raise HTTPException(422,"Provider status must be ACTIVE, INACTIVE or SUSPENDED")
    if body.get("verification_status") not in (None,"PENDING","VERIFIED","REJECTED"):
        raise HTTPException(422,"Verification status must be PENDING, VERIFIED or REJECTED")
    result = db.execute(text(
        f"UPDATE {DB_TABLE_PREFIX}service_providers SET "
        "provider_status=COALESCE(:provider_status,provider_status),"
        "verification_status=COALESCE(:verification_status,verification_status) "
        "WHERE id=:provider_id"
    ), {
        "provider_id": provider_id,
        "provider_status": body.get("provider_status"),
        "verification_status": body.get("verification_status"),
    })
    if result.rowcount != 1:
        raise HTTPException(404,"Service provider not found")
    platform_audit(db,user,"SERVICE_PROVIDER_UPDATED","service_provider",provider_id,str(body.get("reason","Provider status updated")))
    db.commit()
    return {"id":provider_id,"provider_status":body.get("provider_status"),"verification_status":body.get("verification_status")}

@app.patch(f"{API}/platform/provider-services/{{provider_service_id}}")
def platform_update_provider_service(provider_service_id:str,body:dict[str,Any],user:User=Depends(current_user),db:Session=Depends(get_db)):
    require_platform_admin(db,user)
    availability=body.get("availability_status")
    is_active=body.get("is_active")
    if availability not in ("AVAILABLE","LIMITED","UNAVAILABLE") and not isinstance(is_active,bool):
        raise HTTPException(422,"Provide an availability status or an active flag")
    if availability is not None and availability not in ("AVAILABLE","LIMITED","UNAVAILABLE"):
        raise HTTPException(422,"Availability must be AVAILABLE, LIMITED or UNAVAILABLE")
    result=db.execute(text(
        f"UPDATE {DB_TABLE_PREFIX}provider_services SET "
        "availability_status=COALESCE(:availability_status,availability_status),"
        "is_active=COALESCE(:is_active,is_active) WHERE id=:provider_service_id"
    ),{"provider_service_id":provider_service_id,"availability_status":availability,"is_active":is_active})
    if result.rowcount!=1:
        raise HTTPException(404,"Provider service not found")
    platform_audit(db,user,"PROVIDER_SERVICE_UPDATED","provider_service",provider_service_id,str(body.get("reason","Service availability updated")))
    db.commit()
    return {"id":provider_service_id,"availability_status":availability,"is_active":is_active}

@app.post(f"{API}/platform/service-requests/{{request_id}}/assign",status_code=201)
def platform_assign_service_request(request_id:str,body:dict[str,str],user:User=Depends(current_user),db:Session=Depends(get_db)):
    require_platform_admin(db,user)
    provider_service_id=body.get("provider_service_id")
    if not provider_service_id:
        raise HTTPException(422,"Choose an offered provider service")
    request_row=db.execute(text(
        f"SELECT id,service_category_id,status FROM {DB_TABLE_PREFIX}service_requests WHERE id=:id"
    ),{"id":request_id}).mappings().first()
    if not request_row:
        raise HTTPException(404,"Service request not found")
    provider_service=db.execute(text(
        f"SELECT ps.id,ps.provider_id,ps.service_category_id,p.provider_status,ps.availability_status,ps.is_active "
        f"FROM {DB_TABLE_PREFIX}provider_services ps "
        f"JOIN {DB_TABLE_PREFIX}service_providers p ON p.id=ps.provider_id WHERE ps.id=:id"
    ),{"id":provider_service_id}).mappings().first()
    if not provider_service or provider_service["service_category_id"]!=request_row["service_category_id"]:
        raise HTTPException(422,"Provider service does not match the requested service")
    if provider_service["provider_status"]!="ACTIVE" or provider_service["availability_status"]=="UNAVAILABLE" or not provider_service["is_active"]:
        raise HTTPException(409,"The selected provider service is not available")
    assignment_id=uuid.uuid4().hex
    db.execute(text(
        f"INSERT INTO {DB_TABLE_PREFIX}service_assignments "
        "(id,service_request_id,provider_service_id,assigned_by,assignment_status) "
        "VALUES (:id,:request_id,:provider_service_id,:assigned_by,'ASSIGNED')"
    ),{"id":assignment_id,"request_id":request_id,"provider_service_id":provider_service_id,"assigned_by":user.id})
    db.execute(text(
        f"UPDATE {DB_TABLE_PREFIX}service_requests SET assigned_provider_service_id=:service_id,status='ASSIGNED' WHERE id=:id"
    ),{"service_id":provider_service_id,"id":request_id})
    platform_audit(db,user,"SERVICE_REQUEST_ASSIGNED","service_request",request_id,str(body.get("reason","Service request assigned")),{"provider_service_id":provider_service_id})
    db.commit()
    return {"id":assignment_id,"service_request_id":request_id,"provider_service_id":provider_service_id,"status":"ASSIGNED"}

@app.patch(f"{API}/platform/service-requests/{{request_id}}")
def platform_update_service_request(request_id:str,body:dict[str,str],user:User=Depends(current_user),db:Session=Depends(get_db)):
    require_platform_admin(db,user)
    status_value=body.get("status")
    allowed={"NEW","APPROVED","ASSIGNED","IN_PROGRESS","COMPLETED","CANCELLED","REJECTED"}
    if status_value not in allowed:
        raise HTTPException(422,"Invalid service request status")
    result=db.execute(text(
        f"UPDATE {DB_TABLE_PREFIX}service_requests SET status=:status,"
        "completed_at=CASE WHEN :status='COMPLETED' THEN now() ELSE completed_at END WHERE id=:id"
    ),{"status":status_value,"id":request_id})
    if result.rowcount!=1:
        raise HTTPException(404,"Service request not found")
    platform_audit(db,user,"SERVICE_REQUEST_STATUS_CHANGED","service_request",request_id,str(body.get("reason","Service request status updated")),{"status":status_value})
    db.commit()
    return {"id":request_id,"status":status_value}

@app.get(f"{API}/platform/customers")
def platform_customers(search:str|None=None,status_filter:str|None=None,user:User=Depends(current_user),db:Session=Depends(get_db)):
    require_platform_admin(db,user);q=db.query(Organization)
    if search:q=q.filter(Organization.name.ilike(f"%{search.strip()}%"))
    if status_filter:q=q.filter_by(status=status_filter.upper())
    result=[]
    for org in q.order_by(desc(Organization.created_at)).limit(500).all():
        site_managers=db.query(func.count(func.distinct(SiteMembership.user_id))).join(Site,Site.id==SiteMembership.site_id).filter(Site.organization_id==org.id,SiteMembership.role=="SITE_MANAGER",SiteMembership.status=="ACTIVE").scalar()
        water_drivers=db.query(func.count(func.distinct(DriverSiteAssignment.driver_user_id))).join(Site,Site.id==DriverSiteAssignment.site_id).filter(Site.organization_id==org.id,DriverSiteAssignment.is_active.is_(True)).scalar()
        result.append({"id":org.id,"name":org.name,"contact_name":org.contact_name,"contact_email":org.contact_email,"contact_phone":org.contact_phone,"industry":org.industry,"operating_location":org.operating_location,"status":org.status,"created_at":org.created_at.isoformat(),"active_projects":db.query(Site).filter_by(organization_id=org.id,status="ACTIVE").count(),"site_managers":site_managers or 0,"water_drivers":water_drivers or 0})
    return result

@app.post(f"{API}/platform/customers",status_code=201)
def platform_create_customer(body:CustomerCreate,user:User=Depends(current_user),db:Session=Depends(get_db)):
    require_platform_admin(db,user)
    if db.query(User).filter(func.lower(User.email)==body.contact_email.lower()).first():raise HTTPException(409,"Contact already has an account; use the organization invitation workflow")
    org=Organization(name=body.name,industry=body.industry,organization_type="CONSTRUCTION",operating_location=body.operating_location,contact_name=body.contact_name,contact_email=body.contact_email.lower(),contact_phone=body.contact_phone,status=body.status)
    db.add(org);db.flush();raw=secrets.token_urlsafe(32);invite=Invitation(organization_id=org.id,email=body.contact_email.lower(),role="CUSTOMER_MANAGER",token_hash=hashlib.sha256(raw.encode()).hexdigest(),status="PENDING",expires_at=now()+timedelta(days=7),invited_by=user.id)
    db.add(invite);platform_audit(db,user,"CUSTOMER_CREATED","organization",org.id,body.reason,{"status":org.status,"manager_email":invite.email});db.commit()
    return {"customer":{"id":org.id,"name":org.name,"status":org.status},"invitation":{"id":invite.id,"email":invite.email,"expires_at":invite.expires_at.isoformat(),"delivery":"EMAIL_PROVIDER_NOT_CONFIGURED","development_token":raw if os.getenv("AEROVA_ENV","development")!="production" else None}}

@app.post(f"{API}/platform/invitations",status_code=201)
def platform_create_invitation(body:PlatformInvitationCreate,user:User=Depends(current_user),db:Session=Depends(get_db)):
    require_platform_admin(db,user)
    organization=db.get(Organization,body.organization_id)
    if not organization or organization.status!="ACTIVE":
        raise HTTPException(404,"Active customer organization not found")
    if body.role=="CUSTOMER_MANAGER":
        if body.site_id:
            raise HTTPException(422,"Customer Manager invitations are assigned to a business, not an individual project")
    else:
        if not body.site_id:
            raise HTTPException(422,"Site Manager and Water Driver invitations must be assigned to a project")
        site=db.get(Site,body.site_id)
        if not site or site.organization_id!=organization.id:
            raise HTTPException(422,"Project must belong to the selected business")
    email=body.email.lower()
    if db.query(User.id).filter(func.lower(User.email)==email).first():
        raise HTTPException(409,"An account already exists for this email. Use Manage access in People.")
    pending_query=db.query(Invitation.id).filter(
        Invitation.organization_id==organization.id,
        func.lower(Invitation.email)==email,
        Invitation.role==body.role,
        Invitation.status=="PENDING",
    )
    pending_query=pending_query.filter(Invitation.site_id==body.site_id) if body.site_id else pending_query.filter(Invitation.site_id.is_(None))
    if pending_query.first():
        raise HTTPException(409,"A pending invitation already exists for this business and project")
    raw=secrets.token_urlsafe(32)
    invitation=Invitation(
        organization_id=organization.id,
        site_id=body.site_id,
        email=email,
        role=body.role,
        token_hash=hashlib.sha256(raw.encode()).hexdigest(),
        status="PENDING",
        expires_at=now()+timedelta(days=7),
        invited_by=user.id,
    )
    db.add(invitation)
    db.flush()
    platform_audit(db,user,"PERSON_INVITED","invitation",invitation.id,"Platform people invitation",{
        "email":email,
        "role":body.role,
        "organization_id":organization.id,
        "site_id":body.site_id,
    })
    db.commit()
    return {
        "id":invitation.id,
        "email":email,
        "role":body.role,
        "organization_id":organization.id,
        "organization_name":organization.name,
        "site_id":body.site_id,
        "expires_at":invitation.expires_at.isoformat(),
        "delivery":"EMAIL_PROVIDER_NOT_CONFIGURED",
        "development_token":raw if os.getenv("AEROVA_ENV","development")!="production" else None,
    }

@app.patch(f"{API}/platform/customers/{{organization_id}}")
def platform_update_customer(organization_id:str,body:dict[str,Any],user:User=Depends(current_user),db:Session=Depends(get_db)):
    require_platform_admin(db,user);org=db.get(Organization,organization_id)
    if not org:raise HTTPException(404,"Customer not found")
    status_value=body.get("status");reason=str(body.get("reason",""))
    if status_value not in ("ACTIVE","INACTIVE","SUSPENDED"):raise HTTPException(422,"Status must be ACTIVE, INACTIVE or SUSPENDED")
    old=org.status;org.status=status_value;platform_audit(db,user,"CUSTOMER_STATUS_CHANGED","organization",org.id,reason,{"from":old,"to":status_value});db.commit()
    return {"id":org.id,"status":org.status}

@app.get(f"{API}/platform/projects")
def platform_projects(search:str|None=None,status_filter:str|None=None,user:User=Depends(current_user),db:Session=Depends(get_db)):
    require_platform_admin(db,user);q=db.query(Site,Organization).join(Organization,Organization.id==Site.organization_id)
    if search:q=q.filter((Site.name.ilike(f"%{search}%"))|(Site.address.ilike(f"%{search}%"))|(Organization.name.ilike(f"%{search}%")))
    if status_filter:q=q.filter(Site.status==status_filter.upper())
    output=[]
    for s,o in q.order_by(Site.project_code).limit(1000).all():
        sm=db.query(User).join(SiteMembership,SiteMembership.user_id==User.id).filter(SiteMembership.site_id==s.id,SiteMembership.role=="SITE_MANAGER").first()
        latest_reading=db.query(SensorReading).filter_by(site_id=s.id).order_by(desc(SensorReading.observed_at)).first()
        active_interventions=db.query(Intervention).filter(
            Intervention.site_id==s.id,
            Intervention.status.in_(["ACTIVE","APPROVED","EXECUTING","IN_PROGRESS"]),
        ).all()
        output.append({
            "id":s.id,
            "organization_id":o.id,
            "name":s.name,
            "customer":o.name,
            "location":s.address,
            "status":s.status,
            "site_manager":sm.full_name if sm else None,
            "start_date":s.start_date.isoformat() if s.start_date else None,
            "zones":db.query(Zone).filter_by(site_id=s.id).count(),
            "sensors":db.query(Device).filter(
                Device.site_id==s.id,
                Device.device_type.ilike("%sensor%"),
            ).count(),
            "devices":db.query(Device).filter_by(site_id=s.id).count(),
            "devices_seen_recently":db.query(Device).filter(
                Device.site_id==s.id,
                Device.last_seen_at>=now()-timedelta(seconds=60),
            ).count(),
            "readings":db.query(SensorReading).filter_by(site_id=s.id).count(),
            "latest_reading_at":latest_reading.observed_at.isoformat() if latest_reading else None,
            "latest_reading_source":latest_reading.source_type if latest_reading else None,
            "active_alerts":db.query(Alert).filter(
                Alert.site_id==s.id,
                Alert.status.in_(["ACTIVE","ACKNOWLEDGED"]),
            ).count(),
            "active_interventions":len(active_interventions),
            "control_modes":sorted({item.control_mode for item in active_interventions if item.control_mode}),
            "equipment":db.execute(text(
                f"SELECT COUNT(*) FROM {DB_TABLE_PREFIX}equipment WHERE site_id=:site_id"
            ),{"site_id":s.id}).scalar() or 0,
            "water_tasks":db.query(WaterTask).filter_by(site_id=s.id).count(),
            "open_service_requests":db.execute(text(
                f"SELECT COUNT(*) FROM {DB_TABLE_PREFIX}service_requests "
                "WHERE site_id=:site_id AND UPPER(status) NOT IN ('COMPLETED','CANCELLED','REJECTED')"
            ),{"site_id":s.id}).scalar() or 0,
            "configured_thresholds":db.query(ZoneThreshold).join(
                Zone,Zone.id==ZoneThreshold.zone_id
            ).filter(Zone.site_id==s.id).count(),
        })
    return output

@app.post(f"{API}/platform/projects/{{site_id}}/read-only")
def platform_project_read_only(site_id:str,body:dict[str,Any],user:User=Depends(current_user),db:Session=Depends(get_db)):
    require_platform_admin(db,user);site=db.get(Site,site_id)
    if not site:raise HTTPException(404,"Project not found")
    org=db.get(Organization,site.organization_id);reason=str(body.get("reason","Support audit inspection"))
    platform_audit(db,user,"READ_ONLY_PROJECT_VIEW","site",site.id,reason,{"project_name":site.name,"customer":org.name if org else None});db.commit()
    sm=db.query(User).join(SiteMembership,SiteMembership.user_id==User.id).filter(SiteMembership.site_id==site.id,SiteMembership.role=="SITE_MANAGER").first()
    return {"id":site.id,"name":site.name,"project_code":site.project_code,"customer":org.name if org else None,"address":site.address,"status":site.status,"site_manager":sm.full_name if sm else None,"area_acres":site.area_acres,"latitude":site.latitude,"longitude":site.longitude,"start_date":site.start_date.isoformat() if site.start_date else None,"expected_end_date":site.expected_end_date.isoformat() if site.expected_end_date else None,"read_only":True,"access_reason":reason}

@app.get(f"{API}/platform/users")
def platform_users(search:str|None=None,user:User=Depends(current_user),db:Session=Depends(get_db)):
    require_platform_admin(db,user);q=db.query(User)
    if search:q=q.filter((User.full_name.ilike(f"%{search}%"))|(User.email.ilike(f"%{search}%")))
    output=[]
    for person in q.order_by(User.email).limit(1000).all():
        if person.role not in ("AEROVA_ADMIN","CUSTOMER_MANAGER","SITE_MANAGER","WATER_DRIVER"):
            continue
        memberships=db.query(Membership,Organization).join(
            Organization,Organization.id==Membership.organization_id
        ).filter(
            Membership.user_id==person.id,
            Membership.status=="ACTIVE",
            Organization.status=="ACTIVE",
        ).all()
        organizations={org.id:org.name for _,org in memberships}
        projects=[]
        if person.role=="CUSTOMER_MANAGER":
            for membership,organization in memberships:
                for site in db.query(Site).filter_by(organization_id=organization.id).order_by(Site.name).all():
                    projects.append({
                        "id":site.id,
                        "name":site.name,
                        "organization_id":organization.id,
                        "organization_name":organization.name,
                    })
        elif person.role=="SITE_MANAGER":
            rows=db.query(Site,Organization).join(
                Organization,Organization.id==Site.organization_id
            ).join(
                SiteMembership,SiteMembership.site_id==Site.id
            ).filter(
                SiteMembership.user_id==person.id,
                SiteMembership.role=="SITE_MANAGER",
                SiteMembership.status=="ACTIVE",
            ).order_by(Organization.name,Site.name).all()
            projects=[{
                "id":site.id,"name":site.name,
                "organization_id":organization.id,
                "organization_name":organization.name,
            } for site,organization in rows]
            organizations.update({organization.id:organization.name for _,organization in rows})
        elif person.role=="WATER_DRIVER":
            rows=db.query(Site,Organization).join(
                Organization,Organization.id==Site.organization_id
            ).join(
                DriverSiteAssignment,DriverSiteAssignment.site_id==Site.id
            ).filter(
                DriverSiteAssignment.driver_user_id==person.id,
                DriverSiteAssignment.is_active.is_(True),
            ).order_by(Organization.name,Site.name).all()
            projects=[{
                "id":site.id,"name":site.name,
                "organization_id":organization.id,
                "organization_name":organization.name,
            } for site,organization in rows]
            organizations.update({organization.id:organization.name for _,organization in rows})
        output.append({
            "id":person.id,
            "name":person.full_name,
            "email":person.email,
            "customer":", ".join(sorted(organizations.values())),
            "organizations":[{"id":organization_id,"name":name} for organization_id,name in sorted(organizations.items(),key=lambda item:item[1].lower())],
            "projects":projects,
            "role":person.role,
            "status":person.status,
            "last_login_at":person.last_login_at.isoformat() if person.last_login_at else None,
        })
    return output

@app.patch(f"{API}/platform/users/{{user_id}}/assignments")
def platform_update_user_assignments(user_id:str,body:PlatformUserAssignmentUpdate,user:User=Depends(current_user),db:Session=Depends(get_db)):
    require_platform_admin(db,user)
    target=db.get(User,user_id)
    if not target:
        raise HTTPException(404,"User not found")
    if target.role not in ("CUSTOMER_MANAGER","SITE_MANAGER","WATER_DRIVER"):
        raise HTTPException(422,"Only customer and project roles can be assigned to a business")
    organization=db.get(Organization,body.organization_id)
    if not organization or organization.status!="ACTIVE":
        raise HTTPException(404,"Active customer organization not found")
    site_ids=list(dict.fromkeys(body.site_ids))
    if target.role=="CUSTOMER_MANAGER" and site_ids:
        raise HTTPException(422,"Customer Managers are assigned to all projects in a business")
    if target.role in ("SITE_MANAGER","WATER_DRIVER") and not site_ids:
        raise HTTPException(422,"Select at least one project for this role")
    sites=db.query(Site).filter(
        Site.organization_id==organization.id,
        Site.id.in_(site_ids),
    ).all() if site_ids else []
    if len(sites)!=len(site_ids):
        raise HTTPException(422,"Every selected project must belong to the selected business")
    membership=db.query(Membership).filter_by(
        organization_id=organization.id,
        user_id=target.id,
    ).first()
    if membership:
        membership.role=target.role
        membership.status="ACTIVE"
    else:
        db.add(Membership(
            organization_id=organization.id,
            user_id=target.id,
            role=target.role,
            status="ACTIVE",
        ))
    selected=set(site_ids)
    if target.role=="SITE_MANAGER":
        assignments=db.query(SiteMembership).join(
            Site,Site.id==SiteMembership.site_id
        ).filter(
            Site.organization_id==organization.id,
            SiteMembership.user_id==target.id,
        ).all()
        existing_by_site={assignment.site_id:assignment for assignment in assignments}
        for assignment in assignments:
            assignment.role="SITE_MANAGER"
            assignment.status="ACTIVE" if assignment.site_id in selected else "INACTIVE"
        for site_id in site_ids:
            if site_id not in existing_by_site:
                db.add(SiteMembership(
                    site_id=site_id,
                    user_id=target.id,
                    role="SITE_MANAGER",
                    status="ACTIVE",
                ))
    elif target.role=="WATER_DRIVER":
        profile=db.query(DriverProfile).filter_by(user_id=target.id).first()
        if not profile:
            db.add(DriverProfile(user_id=target.id,availability="INACTIVE"))
        assignments=db.query(DriverSiteAssignment).join(
            Site,Site.id==DriverSiteAssignment.site_id
        ).filter(
            Site.organization_id==organization.id,
            DriverSiteAssignment.driver_user_id==target.id,
        ).all()
        existing_by_site={assignment.site_id:assignment for assignment in assignments}
        for assignment in assignments:
            assignment.is_active=assignment.site_id in selected
        for site_id in site_ids:
            if site_id not in existing_by_site:
                db.add(DriverSiteAssignment(
                    site_id=site_id,
                    driver_user_id=target.id,
                    assigned_by=user.id,
                    is_active=True,
                ))
    platform_audit(db,user,"PERSON_ASSIGNMENTS_UPDATED","user",target.id,"Platform people assignments updated",{
        "organization_id":organization.id,
        "role":target.role,
        "site_ids":site_ids,
    })
    db.commit()
    return {
        "user_id":target.id,
        "organization_id":organization.id,
        "organization_name":organization.name,
        "role":target.role,
        "site_ids":site_ids,
    }

@app.post(f"{API}/platform/users/{{user_id}}/status")
def platform_user_status(user_id:str,body:dict[str,str],user:User=Depends(current_user),db:Session=Depends(get_db)):
    require_platform_admin(db,user);target=db.get(User,user_id)
    if not target:raise HTTPException(404,"User not found")
    state=body.get("status");reason=body.get("reason","")
    if state not in ("ACTIVE","DISABLED"):raise HTTPException(422,"Status must be ACTIVE or DISABLED")
    target.status=state;target.is_active=state=="ACTIVE";platform_audit(db,user,"USER_STATUS_CHANGED","user",target.id,reason,{"status":state});db.commit();return {"id":target.id,"status":state}

@app.get(f"{API}/platform/bi-overview")
def platform_bi_overview(organization_id: str | None = None, site_id: str | None = None, range: str = "All", user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_platform_admin(db, user)
    return bi_analytics.compute_admin_bi(db, DB_TABLE_PREFIX, organization_id=organization_id, site_id=site_id, range_key=range)

@app.get(f"{API}/organizations/{{organization_id}}/bi-overview")
def organization_bi_overview(organization_id: str, site_id: str | None = None, zone_id: str | None = None, range: str = "All", user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_role(membership_for(db, user, organization_id), ROLES_ADMIN)
    return bi_analytics.compute_customer_bi(db, organization_id, site_id=site_id, zone_id=zone_id, range_key=range)

@app.get(f"{API}/platform/ai-config")
def get_platform_ai_config(user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_platform_admin(db, user)
    return ai_providers.get_ai_config_public()

@app.put(f"{API}/platform/ai-config")
def update_platform_ai_config(body: dict[str, Any], user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_platform_admin(db, user)
    updated = ai_providers.update_ai_config(
        preferred_provider=body.get("preferred_provider"),
        groq_api_key=body.get("groq_api_key"),
        gemini_api_key=body.get("gemini_api_key"),
    )
    platform_audit(db, user, "AI_CONFIG_UPDATED", "platform_ai", "ai_config", "", {"preferred_provider": updated["preferred_provider"]})
    db.commit()
    return updated

@app.get(f"{API}/platform/health")
def platform_health(user:User=Depends(current_user),db:Session=Depends(get_db)):
    require_platform_admin(db,user)
    total=db.query(Device).filter_by(enabled=True).count();connected=count_connected_devices(db)
    fresh_events=db.query(TelemetryEvent).filter(
        TelemetryEvent.received_at>=now()-timedelta(minutes=5)
    ).count()
    fresh_readings=db.query(SensorReading).filter(
        SensorReading.observed_at>=now()-timedelta(minutes=5)
    ).count()
    services=db.execute(text(
        f"SELECT service_code,service_name,status,latency_ms,checked_at,details "
        f"FROM {DB_TABLE_PREFIX}platform_service_health ORDER BY checked_at DESC"
    )).mappings().all()
    platform_events=db.execute(text(
        f"SELECT id,severity,event_type,title,message,affected_service,status,occurred_at "
        f"FROM {DB_TABLE_PREFIX}platform_events ORDER BY occurred_at DESC LIMIT 50"
    )).mappings().all()
    latest_reading=db.query(SensorReading).order_by(
        desc(SensorReading.observed_at)
    ).first()
    return {
        "database":"connected",
        "api":"operational",
        "total_devices":total,
        "connected_devices":connected,
        "offline_devices":total-connected,
        "telemetry_last_minute":fresh_events+fresh_readings,
        "latest_reading_at":latest_reading.observed_at.isoformat() if latest_reading else None,
        "latest_reading_source":latest_reading.source_type if latest_reading else None,
        "latest_reading_quality":latest_reading.quality if latest_reading else None,
        "services":[{
            **dict(service),
            "checked_at":service["checked_at"].isoformat() if service["checked_at"] else None,
        } for service in services],
        "platform_events":[{
            **dict(event),
            "occurred_at":event["occurred_at"].isoformat() if event["occurred_at"] else None,
        } for event in platform_events],
        "background_jobs":"not configured",
        "system_availability":"not configured",
        "platform_errors":"not configured",
    }

@app.get(f"{API}/organizations/{{organization_id}}/summary")
def organization_summary(organization_id:str,site_id:str|None=None,range:str="All",user:User=Depends(current_user),db:Session=Depends(get_db)):
    require_role(membership_for(db,user,organization_id),ROLES_ADMIN)
    all_sites=db.query(Site).filter_by(organization_id=organization_id).order_by(Site.name).all()
    sites=[s for s in all_sites if not site_id or site_id=="ALL" or s.id==site_id]
    ids=[x.id for x in sites]
    day_start=now().replace(hour=0,minute=0,second=0,microsecond=0)
    water_usage=float(db.query(func.coalesce(func.sum(ResourceMeasurement.quantity_litres),0)).filter(ResourceMeasurement.site_id.in_(ids),ResourceMeasurement.occurred_at>=day_start).scalar() or 0) if ids else 0
    total_water_used=float(db.query(func.coalesce(func.sum(ResourceMeasurement.quantity_litres),0)).filter(ResourceMeasurement.site_id.in_(ids)).scalar() or 0) if ids else 0
    site_managers=db.query(func.count(func.distinct(SiteMembership.user_id))).join(Site,Site.id==SiteMembership.site_id).filter(Site.organization_id==organization_id,SiteMembership.role=="SITE_MANAGER",SiteMembership.status=="ACTIVE").scalar()
    water_drivers=db.query(func.count(func.distinct(DriverSiteAssignment.driver_user_id))).join(Site,Site.id==DriverSiteAssignment.site_id).filter(Site.organization_id==organization_id,DriverSiteAssignment.is_active.is_(True)).scalar()
    active_drivers=db.query(func.count(func.distinct(DriverProfile.user_id))).join(DriverSiteAssignment,DriverSiteAssignment.driver_user_id==DriverProfile.user_id).join(Site,Site.id==DriverSiteAssignment.site_id).filter(Site.organization_id==organization_id,DriverSiteAssignment.is_active.is_(True),DriverProfile.availability=="ACTIVE").scalar()

    project_breakdown=[]
    zone_risk_counts={"CRITICAL":0,"HIGH":0,"MODERATE":0,"LOW":0,"UNKNOWN":0}
    total_devices=0;connected_devices=0;total_water_saved=0.0;total_cost_saved=0.0
    for s in sites:
        pm10_val=db.query(func.avg(SensorReading.value)).filter(SensorReading.site_id==s.id,SensorReading.metric_code=="PM10",SensorReading.value.isnot(None)).scalar()
        pm25_val=db.query(func.avg(SensorReading.value)).filter(SensorReading.site_id==s.id,SensorReading.metric_code=="PM25",SensorReading.value.isnot(None)).scalar()
        s_devs=db.query(Device).filter_by(site_id=s.id,enabled=True).count()
        s_conn=count_connected_devices(db,site_id=s.id)
        total_devices+=s_devs;connected_devices+=s_conn
        s_alerts=db.query(Alert).filter(Alert.site_id==s.id,Alert.status.in_(["ACTIVE","ACKNOWLEDGED"])).count()
        s_ivs=db.query(Intervention).filter_by(site_id=s.id).all()
        s_water=float(db.query(func.coalesce(func.sum(ResourceMeasurement.quantity_litres),0)).filter_by(site_id=s.id).scalar() or 0)
        dmap=dust_ai.compute_dust_risk_map(db,s)
        for z in dmap["zones"]:
            lvl=z["combined_level"]
            zone_risk_counts[lvl]=zone_risk_counts.get(lvl,0)+1
        targeted_count=sum(1 for iv in s_ivs if (iv.intervention_type or "").upper() in ("TARGETED_MISTING","SWEEPER_CLEANING","COVER_OR_RESCHEDULE","DUST_CONTROL"))
        saved_l=round(targeted_count*1450.0,1)
        saved_inr=round(targeted_count*1950.0,1)
        total_water_saved+=saved_l;total_cost_saved+=saved_inr
        project_breakdown.append({
            "id":s.id,"name":s.name,"project_code":s.project_code,"status":s.status,
            "avg_pm10":round(float(pm10_val),1) if pm10_val is not None else 0.0,
            "avg_pm25":round(float(pm25_val),1) if pm25_val is not None else 0.0,
            "devices":s_devs,"connected_devices":s_conn,
            "active_alerts":s_alerts,"interventions":len(s_ivs),
            "water_used_litres":round(s_water,1),"water_saved_litres":saved_l,"cost_saved_inr":saved_inr,
        })

    return {
        "projects":len(ids),"active_projects":sum(s.status=="ACTIVE" for s in sites),
        "critical_projects":db.query(Alert.site_id).filter(Alert.site_id.in_(ids),Alert.status=="ACTIVE",Alert.severity=="CRITICAL").distinct().count() if ids else 0,
        "site_managers":site_managers or 0,"water_drivers":water_drivers or 0,"active_drivers":active_drivers or 0,
        "active_interventions":db.query(Intervention).filter(Intervention.site_id.in_(ids),Intervention.status.in_(["ACTIVE","APPROVED","EXECUTING"])).count() if ids else 0,
        "open_alerts":db.query(Alert).filter(Alert.site_id.in_(ids),Alert.status.in_(["ACTIVE","ACKNOWLEDGED"])).count() if ids else 0,
        "water_usage_today":water_usage,"total_water_used_litres":round(total_water_used,1),
        "total_water_saved_litres":round(total_water_saved,1),"estimated_cost_saved_inr":round(total_cost_saved,1),
        "total_devices":total_devices,"connected_devices":connected_devices,
        "water_usage_source":"water_resource_events",
        "project_breakdown":project_breakdown,
        "zone_risk_breakdown":[{"name":k,"value":v} for k,v in zone_risk_counts.items() if v>0],
    }

@app.get(f"{API}/sites/{{site_id}}/team")
def site_team(site_id:str,user:User=Depends(current_user),db:Session=Depends(get_db)):
    site=site_for_user(db,user,site_id)
    memberships=db.query(SiteMembership,User).join(User,User.id==SiteMembership.user_id).filter(
        SiteMembership.site_id==site.id,
        SiteMembership.role=="SITE_MANAGER",
        SiteMembership.status=="ACTIVE",
    ).order_by(User.full_name).all()
    zone_rows=db.execute(text(
        f"SELECT assignment.manager_user_id,assignment.zone_id,zone.zone_code,zone.name AS zone_name,"
        f"assignment.responsibility FROM {DB_TABLE_PREFIX}site_manager_zone_assignments assignment "
        f"JOIN {DB_TABLE_PREFIX}zones zone ON zone.id=assignment.zone_id "
        "WHERE assignment.site_id=:site_id ORDER BY zone.zone_code"
    ),{"site_id":site.id}).mappings().all()
    zones_by_manager={}
    for row in zone_rows:
        zones_by_manager.setdefault(row["manager_user_id"],[]).append({
            "zone_id":row["zone_id"],"zone_code":row["zone_code"],
            "zone_name":row["zone_name"],"responsibility":row["responsibility"],
        })
    managers=[{
        "user_id":person.id,"full_name":person.full_name,"email":person.email,
        "phone":person.phone,"responsibility":membership.responsibility,
        "zones":zones_by_manager.get(person.id,[]),
    } for membership,person in memberships]
    driver_rows=db.query(DriverSiteAssignment,User,DriverProfile).join(
        User,User.id==DriverSiteAssignment.driver_user_id
    ).outerjoin(DriverProfile,DriverProfile.user_id==User.id).filter(
        DriverSiteAssignment.site_id==site.id,DriverSiteAssignment.is_active.is_(True)
    ).order_by(User.full_name).all()
    drivers=[{
        "user_id":person.id,"full_name":person.full_name,"email":person.email,
        "phone":person.phone,"availability":profile.availability if profile else "INACTIVE",
        "vehicle_number":profile.vehicle_number if profile else None,
        "tanker_capacity_litres":profile.tanker_capacity_litres if profile else None,
        "assigned_at":assignment.assigned_at.isoformat() if assignment.assigned_at else None,
    } for assignment,person,profile in driver_rows]
    reports=db.query(Report).filter_by(site_id=site.id).order_by(desc(Report.created_at)).limit(100).all()
    return {
        "site_id":site.id,
        "managers":managers,
        "drivers":drivers,
        "reports":[{
            "id":report.id,"report_type":report.report_type,"status":report.status,
            "period_start":report.period_start.isoformat() if report.period_start else None,
            "period_end":report.period_end.isoformat() if report.period_end else None,
            "created_at":report.created_at.isoformat() if report.created_at else None,
            "source_coverage":report.source_coverage,
        } for report in reports],
    }

@app.get(f"{API}/sites/{{site_id}}/operations")
def site_operations(site_id:str,user:User=Depends(current_user),db:Session=Depends(get_db)):
    site=site_for_user(db,user,site_id)
    tasks=db.query(WaterTask).filter_by(site_id=site.id).order_by(desc(WaterTask.created_at)).limit(300).all()
    resources=db.query(ResourceMeasurement).filter_by(site_id=site.id).order_by(
        desc(ResourceMeasurement.occurred_at)
    ).limit(500).all()
    interventions=db.query(Intervention).filter_by(site_id=site.id).order_by(
        desc(Intervention.created_at)
    ).limit(300).all()
    equipment=db.execute(text(
        f"SELECT id,zone_id,equipment_code,name,equipment_type,status,source_type,last_updated_at "
        f"FROM {DB_TABLE_PREFIX}equipment WHERE site_id=:site_id ORDER BY name"
    ),{"site_id":site.id}).mappings().all()
    zone_names={
        zone.id:zone.name
        for zone in db.query(Zone).filter_by(site_id=site.id).all()
    }
    task_codes={task.id:task.task_code for task in tasks}
    return {
        "tasks":[water_task_json(db,task) for task in tasks],
        "resources":[{
            "id":item.id,"zone_id":item.zone_id,"event_type":item.event_type,
            "zone_name":zone_names.get(item.zone_id),
            "quantity_litres":item.quantity_litres,"water_source_id":item.water_source_id,
            "verification_source":item.verification_source,
            "occurred_at":item.occurred_at.isoformat() if item.occurred_at else None,
            "task_id":item.task_id,"task_code":task_codes.get(item.task_id),"notes":item.notes,
        } for item in resources],
        "interventions":[{
            "id":item.id,"zone_id":item.zone_id,"zone_name":zone_names.get(item.zone_id),
            "intervention_type":item.intervention_type,
            "title":item.title,"reason":item.reason,"status":item.status,
            "water_target_litres":item.water_target_litres,"water_used_litres":item.water_used_litres,
            "control_mode":item.control_mode,"equipment_id":item.equipment_id,
            "outcome":item.outcome,"outcome_notes":item.outcome_notes,
            "created_at":item.created_at.isoformat() if item.created_at else None,
            "started_at":item.started_at.isoformat() if item.started_at else None,
            "completed_at":item.completed_at.isoformat() if item.completed_at else None,
        } for item in interventions],
        "equipment":[{
            **dict(row),
            "zone_name":zone_names.get(row["zone_id"]),
        } for row in equipment],
    }

@app.post(f"{API}/sites/{{site_id}}/water-tasks",status_code=201)
def create_water_task(site_id:str,body:WaterTaskCreate,user:User=Depends(current_user),db:Session=Depends(get_db)):
    site=site_for_user(db,user,site_id);require_role(membership_for(db,user,site.organization_id),ROLES_OPERATOR)
    if body.zone_id and not db.query(Zone).filter_by(id=body.zone_id,site_id=site.id).first():raise HTTPException(422,"Zone does not belong to this site")
    task=WaterTask(task_code=body.task_code or secrets.token_hex(8).upper(),site_id=site.id,zone_id=body.zone_id,intervention_id=body.intervention_id,title=body.title,instruction=body.instruction,priority=body.priority,    status="PENDING_APPROVAL" if role_for_user(db,user)=="SITE_MANAGER" else "READY",requested_litres=body.requested_litres,destination_lat=body.destination_lat if body.destination_lat is not None else site.latitude,destination_lon=body.destination_lon if body.destination_lon is not None else site.longitude,created_by=user.id,expires_at=body.expires_at)
    db.add(task);db.flush();db.add(WaterTaskEvent(task_id=task.id,actor_id=user.id,event_type="TASK_CREATED",details={}));audit(db,site.organization_id,user.id,"WATER_TASK_CREATED","water_task",task.id,{"status":task.status});db.commit();return water_task_json(db,task)

def haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))

def _sprinkler_device_for_task(db: Session, task: WaterTask) -> dict[str, Any] | None:
    devs = db.query(Device).filter_by(site_id=task.site_id).all()
    zone_devs = [d for d in devs if task.zone_id and d.zone_id == task.zone_id] or devs
    sprinkler = next(
        (d for d in zone_devs if any(k in (d.device_type or "").upper() or k in (d.name or "").upper() for k in ("MIST", "SPRINKLER", "WATER_FLOW", "FLOW", "TANK", "VALVE"))),
        zone_devs[0] if zone_devs else None,
    )
    if not sprinkler:
        return None
    wokwi_status = wokwi_bridge.get_wokwi_connection_status()
    status, last_seen = compute_device_status(db, sprinkler, wokwi_status)
    return {
        "id": sprinkler.id,
        "device_uid": sprinkler.device_uid,
        "name": sprinkler.name,
        "device_type": sprinkler.device_type,
        "status": status,
        "last_seen_at": last_seen.isoformat() if last_seen else None,
    }

def water_task_json(db,task,driver_view=False):
    site=db.get(Site,task.site_id);zone=db.get(Zone,task.zone_id) if task.zone_id else None
    sprinkler_dev = _sprinkler_device_for_task(db, task)
    result={"id":task.id,"task_code":task.task_code,"status":task.status,"title":task.title,"instruction":task.instruction,"service_type":"Water Spraying","site_id":task.site_id,"site_name":site.name if site else None,"destination_lat":task.destination_lat,"destination_lon":task.destination_lon,"zone_name":zone.name if zone else None,"zone_id":task.zone_id,"priority":task.priority,"requested_litres":task.requested_litres,"driver_reported_litres":task.driver_reported_litres,"sensor_verified_litres":task.sensor_verified_litres,"sprinkler_device":sprinkler_dev,"created_at":task.created_at.isoformat(),"accepted_at":task.accepted_at.isoformat() if task.accepted_at else None,"arrived_at":task.arrived_at.isoformat() if task.arrived_at else None,"started_at":task.started_at.isoformat() if task.started_at else None,"completed_at":task.completed_at.isoformat() if task.completed_at else None,"accepted_by":task.accepted_by}
    if not driver_view:result["events"]=[{"event_type":e.event_type,"created_at":e.created_at.isoformat(),"actor_id":e.actor_id,"details":e.details} for e in db.query(WaterTaskEvent).filter_by(task_id=task.id).order_by(WaterTaskEvent.created_at).all()]
    else:result.pop("accepted_by",None)
    return result

@app.get(f"{API}/sites/{{site_id}}/water-tasks")
def site_water_tasks(site_id:str,user:User=Depends(current_user),db:Session=Depends(get_db)):
    site=site_for_user(db,user,site_id);return [water_task_json(db,t) for t in db.query(WaterTask).filter_by(site_id=site.id).order_by(desc(WaterTask.created_at)).limit(300).all()]

@app.get(f"{API}/sites/{{site_id}}/drivers")
def site_drivers(site_id:str,user:User=Depends(current_user),db:Session=Depends(get_db)):
    site=site_for_user(db,user,site_id)
    assignments=db.query(DriverSiteAssignment,User).join(User,User.id==DriverSiteAssignment.user_id).filter(DriverSiteAssignment.site_id==site.id,DriverSiteAssignment.is_active.is_(True)).all()
    result=[]
    for _,person in assignments:
        profile=db.query(DriverProfile).filter_by(user_id=person.id).first()
        task=db.query(WaterTask).filter_by(site_id=site.id,accepted_by=person.id).filter(WaterTask.status.in_(["ACCEPTED","NAVIGATING","ARRIVED","SPRINKLER_ACTIVATED","IN_PROGRESS","BLOCKED"])).first()
        result.append({"id":person.id,"name":person.full_name,"availability":profile.availability if profile else "INACTIVE","phone":person.phone,"active_task":task.id if task else None})
    return result

def offer_next_driver(db,task,actor_id=None):
    already={o.driver_id for o in db.query(WaterTaskOffer).filter_by(task_id=task.id).all()}
    candidates=db.query(DriverSiteAssignment,DriverProfile,User).join(DriverProfile,DriverProfile.user_id==DriverSiteAssignment.user_id).join(User,User.id==DriverSiteAssignment.user_id).filter(DriverSiteAssignment.site_id==task.site_id,DriverSiteAssignment.is_active.is_(True),DriverProfile.availability=="ACTIVE",User.status=="ACTIVE").order_by(DriverSiteAssignment.assigned_at).all()
    for assignment,profile,driver in candidates:
        if driver.id in already:continue
        active_task=db.query(WaterTask).filter_by(accepted_by=driver.id).filter(WaterTask.status.in_(["ACCEPTED","NAVIGATING","ARRIVED","SPRINKLER_ACTIVATED","IN_PROGRESS","BLOCKED"])).first()
        if active_task:continue
        expiry=now()+timedelta(minutes=5);task.expires_at=expiry;offer=WaterTaskOffer(task_id=task.id,driver_id=driver.id,status="OFFERED");task.status="OFFERED"
        db.add(offer);db.add(WaterTaskEvent(task_id=task.id,actor_id=actor_id,event_type="OFFERED",details={"driver_id":driver.id,"expires_at":expiry.isoformat()}));db.add(Notification(user_id=driver.id,site_id=task.site_id,task_id=task.id,notification_type="WATER_TASK_OFFER",title="Water task offer",body=f"{db.get(Site,task.site_id).name}: {task.title}",channel="IN_APP",delivery_status="QUEUED"));return driver.id
    task.status="READY"
    for membership in db.query(SiteMembership).filter_by(site_id=task.site_id,role="SITE_MANAGER").all():
        db.add(Notification(user_id=membership.user_id,site_id=task.site_id,task_id=task.id,notification_type="NO_DRIVER_AVAILABLE",title="No water driver available",body="No active assigned driver can take this task yet.",channel="IN_APP",delivery_status="QUEUED"))
    return None

@app.post(f"{API}/water-tasks/{{task_id}}/approve")
def approve_water_task(task_id:str,user:User=Depends(current_user),db:Session=Depends(get_db)):
    task=db.get(WaterTask,task_id)
    if not task:raise HTTPException(404,"Task not found")
    site=site_for_user(db,user,task.site_id);require_role(membership_for(db,user,site.organization_id),ROLES_ADMIN)
    if task.status!="PENDING_APPROVAL":raise HTTPException(409,"Task is not awaiting approval")
    task.status="READY";db.add(WaterTaskEvent(task_id=task.id,actor_id=user.id,event_type="APPROVED",note="Approved"));audit(db,site.organization_id,user.id,"WATER_TASK_APPROVED","water_task",task.id);db.commit();return water_task_json(db,task)

@app.post(f"{API}/water-tasks/{{task_id}}/offers",status_code=201)
def offer_water_task(task_id:str,body:WaterTaskOfferCreate,user:User=Depends(current_user),db:Session=Depends(get_db)):
    task=db.get(WaterTask,task_id)
    if not task:raise HTTPException(404,"Task not found")
    site=site_for_user(db,user,task.site_id);require_role(membership_for(db,user,site.organization_id),ROLES_OPERATOR)
    driver=db.get(User,body.driver_id);assignment=db.query(DriverSiteAssignment).filter_by(user_id=body.driver_id,site_id=site.id,is_active=True).first();profile=db.query(DriverProfile).filter_by(user_id=body.driver_id,availability="ACTIVE").first()
    if not driver or not driver.is_active or not assignment or not profile:raise HTTPException(422,"Driver must be active and assigned to this site")
    if task.status!="READY" or task.accepted_by:raise HTTPException(409,"Task is not available for assignment")
    task.expires_at=now()+timedelta(minutes=body.expires_minutes);offer=WaterTaskOffer(task_id=task.id,driver_id=driver.id,status="OFFERED");task.status="OFFERED";db.add(offer);db.add(WaterTaskEvent(task_id=task.id,actor_id=user.id,event_type="OFFERED",details={"driver_id":driver.id,"expires_at":task.expires_at.isoformat()}));db.add(Notification(user_id=driver.id,site_id=site.id,task_id=task.id,notification_type="WATER_TASK_OFFER",title="Water task offer",body=f"{site.name}: {task.title}",channel="IN_APP",delivery_status="QUEUED"));db.commit();return {"offer_id":offer.id,"task_id":task.id,"status":offer.status,"expires_at":task.expires_at.isoformat(),"delivery":"IN_APP"}

@app.patch(f"{API}/drivers/me/availability")
def driver_availability(body:dict[str,str],user:User=Depends(current_user),db:Session=Depends(get_db)):
    if role_for_user(db,user)!="WATER_DRIVER":raise HTTPException(403,"Water Driver access is required")
    state=body.get("availability")
    if state not in ("ACTIVE","INACTIVE"):raise HTTPException(422,"Availability must be ACTIVE or INACTIVE")
    profile=db.query(DriverProfile).filter_by(user_id=user.id).with_for_update().first()
    if not profile:profile=DriverProfile(user_id=user.id);db.add(profile)
    profile.availability=state;db.commit();return {"availability":state}

@app.get(f"{API}/drivers/me/tasks")
def driver_tasks(user:User=Depends(current_user),db:Session=Depends(get_db)):
    if role_for_user(db,user)!="WATER_DRIVER":raise HTTPException(403,"Water Driver access is required")
    expired=db.query(WaterTaskOffer).join(WaterTask,WaterTask.id==WaterTaskOffer.task_id).filter(WaterTaskOffer.driver_id==user.id,WaterTaskOffer.status=="OFFERED",WaterTask.expires_at<now()).all()
    for offer in expired:
        offer.status="EXPIRED";task=db.query(WaterTask).filter_by(id=offer.task_id,accepted_by=None,status="OFFERED").with_for_update().first()
        if task:offer_next_driver(db,task)
    if expired:db.commit()
    offers=db.query(WaterTaskOffer).filter_by(driver_id=user.id).order_by(desc(WaterTaskOffer.offered_at)).limit(100).all();ids={o.task_id for o in offers}
    ids.update(t.id for t in db.query(WaterTask).filter_by(accepted_by=user.id).all())
    profile=db.query(DriverProfile).filter_by(user_id=user.id).first()
    return {"availability":profile.availability if profile else "INACTIVE","offers":[{"id":o.id,"status":o.status,"expires_at":o.expires_at.isoformat() if o.expires_at else None,"task":water_task_json(db,db.get(WaterTask,o.task_id),True)} for o in offers if db.get(WaterTask,o.task_id)],"tasks":[water_task_json(db,t,True) for t in db.query(WaterTask).filter(WaterTask.accepted_by==user.id).order_by(desc(WaterTask.created_at)).all()]}

@app.post(f"{API}/water-task-offers/{{offer_id}}/accept")
def accept_water_offer(offer_id:str,user:User=Depends(current_user),db:Session=Depends(get_db)):
    if role_for_user(db,user)!="WATER_DRIVER":raise HTTPException(403,"Water Driver access is required")
    profile=db.query(DriverProfile).filter_by(user_id=user.id).with_for_update().first()
    if not profile or profile.availability!="ACTIVE":raise HTTPException(409,"Go active before accepting a new task")
    offer=db.query(WaterTaskOffer).filter_by(id=offer_id,driver_id=user.id).with_for_update().first()
    if not offer:raise HTTPException(404,"Task offer not found")
    if offer.status!="OFFERED" or (offer.expires_at and offer.expires_at<now()):offer.status="EXPIRED";db.commit();raise HTTPException(409,"This offer has expired")
    task=db.query(WaterTask).filter_by(id=offer.task_id).with_for_update().first()
    result=db.execute(update(WaterTask).where(WaterTask.id==task.id,WaterTask.accepted_by.is_(None),WaterTask.status=="OFFERED").values(accepted_by=user.id,accepted_at=now(),status="ACCEPTED"))
    if result.rowcount!=1:offer.status="LOST";db.commit();raise HTTPException(409,"Another driver has accepted this task")
    offer.status="ACCEPTED";offer.responded_at=now();db.add(WaterTaskEvent(task_id=task.id,actor_id=user.id,event_type="ACCEPTED"));db.commit();db.refresh(task);return water_task_json(db,task,True)

@app.post(f"{API}/water-task-offers/{{offer_id}}/decline")
def decline_water_offer(offer_id:str,body:WaterTaskTransition,user:User=Depends(current_user),db:Session=Depends(get_db)):
    if role_for_user(db,user)!="WATER_DRIVER":raise HTTPException(403,"Water Driver access is required")
    offer=db.query(WaterTaskOffer).filter_by(id=offer_id,driver_id=user.id).first()
    if not offer or offer.status!="OFFERED":raise HTTPException(404,"Active offer not found")
    offer.status="DECLINED";offer.responded_at=now();task=db.query(WaterTask).filter_by(id=offer.task_id,accepted_by=None).with_for_update().first()
    db.add(WaterTaskEvent(task_id=offer.task_id,actor_id=user.id,event_type="DECLINED",note=body.note))
    if task:offer_next_driver(db,task,user.id)
    db.commit();return {"status":"DECLINED"}

def change_driver_task(task_id,user,db,next_state,body):
    task=db.query(WaterTask).filter_by(id=task_id,accepted_by=user.id).with_for_update().first()
    if not task:raise HTTPException(404,"Assigned task not found")
    allowed={
        "NAVIGATING":{"ACCEPTED","NAVIGATING"},
        "ARRIVED":{"ACCEPTED","NAVIGATING"},
        "SPRINKLER_ACTIVATED":{"ARRIVED"},
        "STARTED":{"ARRIVED","SPRINKLER_ACTIVATED"},
        "COMPLETED":{"SPRINKLER_ACTIVATED","IN_PROGRESS"},
        "BLOCKED":{"ACCEPTED","NAVIGATING","ARRIVED","SPRINKLER_ACTIVATED","IN_PROGRESS"},
    }
    if task.status not in allowed[next_state]:raise HTTPException(409,f"Cannot mark {next_state.lower()} from {task.status.lower()}")
    if next_state=="NAVIGATING":
        task.status="NAVIGATING"
    elif next_state=="ARRIVED":
        if body.driver_lat is not None and body.driver_lon is not None and task.destination_lat is not None and task.destination_lon is not None:
            dist_m = haversine_meters(float(body.driver_lat), float(body.driver_lon), float(task.destination_lat), float(task.destination_lon))
            if dist_m > 250.0:
                raise HTTPException(409, f"Driver is {round(dist_m)}m from destination. Reach within 250m boundary to confirm arrival.")
        task.status="ARRIVED"
        task.arrived_at=now()
    elif next_state=="SPRINKLER_ACTIVATED":
        sprinkler = _sprinkler_device_for_task(db, task)
        if not sprinkler or sprinkler["status"] not in ("ONLINE", "CONNECTED"):
            db.add(WaterTaskEvent(task_id=task.id,actor_id=user.id,event_type="SPRINKLER_ACTIVATION_FAILED",note=f"Sprinkler device status: {sprinkler['status'] if sprinkler else 'MISSING'}",details=sprinkler or {}))
            db.commit()
            raise HTTPException(409, f"Connected sprinkler device is {sprinkler['status'] if sprinkler else 'UNAVAILABLE'}. Cannot activate water sprinkler.")
        task.status="IN_PROGRESS"
        task.started_at=now()
    elif next_state=="STARTED":
        task.status="IN_PROGRESS"
        task.started_at=now()
    elif next_state=="COMPLETED":
        task.status="COMPLETED"
        task.completed_at=now()
        if task.intervention_id:
            iv = db.get(Intervention, task.intervention_id)
            if iv and iv.status != "COMPLETED":
                iv.status = "COMPLETED"
                iv.completed_at = now()
                if body.litres_reported is not None:
                    iv.water_used_litres = body.litres_reported
    else:
        task.status="BLOCKED"
    ev_details = {}
    if body.driver_lat is not None and body.driver_lon is not None:
        ev_details = {"driver_lat": body.driver_lat, "driver_lon": body.driver_lon}
    db.add(WaterTaskEvent(task_id=task.id,actor_id=user.id,event_type=next_state,note=body.note,details=ev_details))
    if body.litres_reported is not None:
        task.driver_reported_litres = body.litres_reported
        db.add(ResourceMeasurement(site_id=task.site_id,zone_id=task.zone_id,event_type="DRIVER_REPORTED",quantity_litres=body.litres_reported,verification_source="DRIVER_REPORTED",occurred_at=now(),intervention_id=task.intervention_id,task_id=task.id))
    db.commit();db.refresh(task);return water_task_json(db,task,True)

@app.post(f"{API}/water-tasks/{{task_id}}/navigate")
def driver_task_navigate(task_id:str,body:WaterTaskTransition,user:User=Depends(current_user),db:Session=Depends(get_db)):return change_driver_task(task_id,user,db,"NAVIGATING",body)
@app.post(f"{API}/water-tasks/{{task_id}}/arrive")
def driver_task_arrive(task_id:str,body:WaterTaskTransition,user:User=Depends(current_user),db:Session=Depends(get_db)):return change_driver_task(task_id,user,db,"ARRIVED",body)
@app.post(f"{API}/water-tasks/{{task_id}}/activate-sprinkler")
def driver_task_activate_sprinkler(task_id:str,body:WaterTaskTransition,user:User=Depends(current_user),db:Session=Depends(get_db)):return change_driver_task(task_id,user,db,"SPRINKLER_ACTIVATED",body)
@app.post(f"{API}/water-tasks/{{task_id}}/start")
def driver_task_start(task_id:str,body:WaterTaskTransition,user:User=Depends(current_user),db:Session=Depends(get_db)):return change_driver_task(task_id,user,db,"STARTED",body)
@app.post(f"{API}/water-tasks/{{task_id}}/complete")
def driver_task_complete(task_id:str,body:WaterTaskTransition,user:User=Depends(current_user),db:Session=Depends(get_db)):return change_driver_task(task_id,user,db,"COMPLETED",body)
@app.post(f"{API}/water-tasks/{{task_id}}/problem")
def driver_task_problem(task_id:str,body:WaterTaskTransition,user:User=Depends(current_user),db:Session=Depends(get_db)):return change_driver_task(task_id,user,db,"BLOCKED",body)

@app.get(f"{API}/organizations/{{organization_id}}/members")
def organization_members(organization_id:str,user:User=Depends(current_user),db:Session=Depends(get_db)):
    require_role(membership_for(db,user,organization_id),ROLES_ADMIN)
    output=[]
    for membership,person in db.query(Membership,User).join(User,User.id==Membership.user_id).filter(Membership.organization_id==organization_id).all():
        profile=db.query(DriverProfile).filter_by(user_id=person.id).first()
        site_ids=[x.site_id for x in db.query(SiteMembership).join(Site,Site.id==SiteMembership.site_id).filter(SiteMembership.user_id==person.id,Site.organization_id==organization_id).all()]
        site_ids += [x.site_id for x in db.query(DriverSiteAssignment).join(Site,Site.id==DriverSiteAssignment.site_id).filter(DriverSiteAssignment.driver_user_id==person.id,DriverSiteAssignment.is_active.is_(True),Site.organization_id==organization_id).all()]
        output.append({"user_id":person.id,"full_name":person.full_name,"email":person.email,"phone":person.phone,"role":membership.role,"status":"DISABLED" if person.status!="ACTIVE" else membership.status,"last_login_at":person.last_login_at.isoformat() if person.last_login_at else None,"site_ids":sorted(set(site_ids)),"availability":profile.availability if profile else None})
    return output

@app.put(f"{API}/organizations/{{organization_id}}/members/{{member_id}}/sites")
def replace_member_sites(organization_id:str,member_id:str,body:SiteAssignments,user:User=Depends(current_user),db:Session=Depends(get_db)):
    require_role(membership_for(db,user,organization_id),ROLES_ADMIN)
    member=db.query(Membership).filter_by(organization_id=organization_id,user_id=member_id).first();person=db.get(User,member_id)
    if not member or not person:raise HTTPException(404,"Organization user not found")
    if member.role not in ("SITE_MANAGER","WATER_DRIVER"):raise HTTPException(422,"Only Site Managers and Water Drivers receive site assignments")
    sites=db.query(Site).filter(Site.organization_id==organization_id,Site.id.in_(body.site_ids)).all()
    if len({x.id for x in sites})!=len(set(body.site_ids)):raise HTTPException(422,"Every assigned site must belong to this customer")
    if member.role=="SITE_MANAGER":
        db.query(SiteMembership).filter(SiteMembership.user_id==member_id,SiteMembership.site_id.in_(db.query(Site.id).filter_by(organization_id=organization_id))).delete(synchronize_session=False)
        db.add_all([SiteMembership(site_id=sid,user_id=member_id,role="SITE_MANAGER") for sid in sorted(set(body.site_ids))])
    else:
        existing={a.site_id:a for a in db.query(DriverSiteAssignment).join(Site,Site.id==DriverSiteAssignment.site_id).filter(DriverSiteAssignment.driver_user_id==member_id,Site.organization_id==organization_id).all()}
        for assignment in existing.values():assignment.is_active=assignment.site_id in body.site_ids
        for sid in set(body.site_ids)-set(existing):db.add(DriverSiteAssignment(site_id=sid,user_id=member_id,assigned_by=user.id,is_active=True))
    audit(db,organization_id,user.id,"MEMBER_SITES_REPLACED","user",member_id,{"role":member.role,"site_ids":body.site_ids});db.commit();return {"user_id":member_id,"site_ids":body.site_ids}

@app.post(f"{API}/organizations/{{organization_id}}/members/{{member_id}}/status")
def update_member_status(organization_id:str,member_id:str,body:dict[str,str],user:User=Depends(current_user),db:Session=Depends(get_db)):
    require_role(membership_for(db,user,organization_id),ROLES_ADMIN);membership=db.query(Membership).filter_by(organization_id=organization_id,user_id=member_id).first();person=db.get(User,member_id)
    if not membership or not person:raise HTTPException(404,"Organization user not found")
    if membership.role=="CUSTOMER_MANAGER":raise HTTPException(403,"Customer Manager accounts require a verified ownership transfer")
    state=body.get("status")
    if state not in ("ACTIVE","DISABLED"):raise HTTPException(422,"Status must be ACTIVE or DISABLED")
    membership.status=state;audit(db,organization_id,user.id,"ORG_USER_STATUS_CHANGED","user",person.id,{"status":state,"role":membership.role});db.commit();return {"user_id":person.id,"status":state}
