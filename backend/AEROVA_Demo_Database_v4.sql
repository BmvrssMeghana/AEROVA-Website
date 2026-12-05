-- AEROVA DEMO DATABASE v4
-- PostgreSQL. Rebuilds the configured AEROVA schema and replaces its data.
-- Destructive: run only against the intended database (aerova).
-- All IDs are short TEXT business identifiers (not UUIDs).
-- All sample records are synthetic. SIMULATED/MANUAL/DERIVED data is explicitly labelled.
-- Uploads: site_media supports either BYTEA in PostgreSQL or external object storage.
-- No sample photos, videos, layouts, drone images or 3D assets are inserted.
BEGIN;
DROP SCHEMA IF EXISTS aerova_website CASCADE;
CREATE SCHEMA aerova_website;
SET search_path TO aerova_website, public;

-- ORGANISATION, USERS AND ACCESS
CREATE TABLE organizations (
 id TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
 industry TEXT, org_type TEXT, status TEXT DEFAULT 'ACTIVE',
 primary_contact TEXT, email TEXT, phone TEXT, city TEXT, state TEXT,
 country TEXT DEFAULT 'India', created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE users (
 id TEXT PRIMARY KEY, full_name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
 phone TEXT, role TEXT NOT NULL CHECK(role IN ('AEROVA_ADMIN','CUSTOMER_MANAGER','SITE_MANAGER','WATER_DRIVER')),
 status TEXT DEFAULT 'ACTIVE', password_hash TEXT, last_login TIMESTAMPTZ,
 language TEXT DEFAULT 'en', created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE organization_memberships (
 id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id),
 user_id TEXT NOT NULL REFERENCES users(id), role TEXT NOT NULL,
 status TEXT DEFAULT 'ACTIVE', UNIQUE(organization_id,user_id)
);
CREATE TABLE sites (
 id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id),
 project_code TEXT UNIQUE NOT NULL, name TEXT NOT NULL, project_type TEXT,
 description TEXT, address TEXT, city TEXT, state TEXT, country TEXT DEFAULT 'India',
 latitude NUMERIC(10,7), longitude NUMERIC(10,7), area_acres NUMERIC(12,2),
 built_up_area_sqft NUMERIC(16,2), phase TEXT, status TEXT DEFAULT 'ACTIVE',
 start_date DATE, expected_end_date DATE, operating_start TIME, operating_end TIME,
 timezone TEXT DEFAULT 'Asia/Kolkata', nearby_receptors TEXT, created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE site_memberships (
 id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id),
 user_id TEXT NOT NULL REFERENCES users(id), role TEXT NOT NULL,
 responsibility TEXT, status TEXT DEFAULT 'ACTIVE', assigned_at TIMESTAMPTZ DEFAULT now(),
 UNIQUE(site_id,user_id)
);
CREATE TABLE site_manager_zone_assignments (
 id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id),
 zone_id TEXT NOT NULL, manager_user_id TEXT NOT NULL REFERENCES users(id),
 responsibility TEXT, UNIQUE(zone_id,manager_user_id)
);

-- PROJECT GEOGRAPHY, MAPS, PHOTOS AND 3D ASSETS
CREATE TABLE zones (
 id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id),
 zone_code TEXT NOT NULL, name TEXT NOT NULL, zone_type TEXT,
 description TEXT, centroid_lat NUMERIC(10,7), centroid_lon NUMERIC(10,7),
 risk_level TEXT, area_sq_m NUMERIC(16,2), boundary_geojson JSONB,
 status TEXT DEFAULT 'ACTIVE', UNIQUE(site_id,zone_code)
);
ALTER TABLE site_manager_zone_assignments
 ADD CONSTRAINT fk_sza_zone FOREIGN KEY(zone_id) REFERENCES zones(id);
CREATE TABLE site_layouts (
 id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id),
 layout_name TEXT, file_name TEXT, file_type TEXT, storage_key TEXT,
 media_id TEXT, is_primary BOOLEAN DEFAULT false, opacity NUMERIC(4,2),
 georeference JSONB, uploaded_by TEXT REFERENCES users(id),
 uploaded_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE site_boundaries (
 id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id),
 boundary_name TEXT, geometry_geojson JSONB NOT NULL, version INT DEFAULT 1,
 captured_by TEXT REFERENCES users(id), created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE site_media (
 id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id),
 zone_id TEXT REFERENCES zones(id), media_type TEXT NOT NULL
 CHECK(media_type IN ('PHOTO','VIDEO','DRONE_IMAGE','SITE_PLAN','DOCUMENT','THREE_D_MODEL','PANORAMA')),
 category TEXT, title TEXT, description TEXT, file_name TEXT NOT NULL,
 mime_type TEXT NOT NULL, file_size_bytes BIGINT, storage_provider TEXT DEFAULT 'DATABASE',
 storage_bucket TEXT, storage_key TEXT, file_data BYTEA, file_sha256 TEXT,
 image_width INT, image_height INT, duration_seconds NUMERIC(12,3), thumbnail_key TEXT,
 CHECK (file_data IS NOT NULL OR storage_key IS NOT NULL),
 captured_at TIMESTAMPTZ, uploaded_by TEXT REFERENCES users(id),
 upload_source TEXT DEFAULT 'WEB', latitude NUMERIC(10,7), longitude NUMERIC(10,7),
 camera_metadata JSONB DEFAULT '{}'::jsonb, tags TEXT[], is_visible BOOLEAN DEFAULT true,
 created_at TIMESTAMPTZ DEFAULT now()
);
ALTER TABLE site_layouts ADD CONSTRAINT fk_site_layout_media FOREIGN KEY(media_id) REFERENCES site_media(id);
CREATE TABLE site_photo_annotations (
 id TEXT PRIMARY KEY, media_id TEXT NOT NULL REFERENCES site_media(id) ON DELETE CASCADE,
 zone_id TEXT REFERENCES zones(id), annotation_type TEXT, geometry_json JSONB,
 note TEXT, created_by TEXT REFERENCES users(id), created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE site_3d_assets (
 id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id),
 media_id TEXT REFERENCES site_media(id), asset_name TEXT, asset_format TEXT,
 storage_key TEXT, preview_image_key TEXT, coordinate_system TEXT,
 alignment_metadata JSONB, version TEXT, status TEXT DEFAULT 'AVAILABLE',
 uploaded_by TEXT REFERENCES users(id), created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE map_layer_preferences (
 id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id),
 layer_code TEXT NOT NULL, is_visible BOOLEAN DEFAULT true, opacity NUMERIC(4,2),
 display_order INT, settings JSONB DEFAULT '{}'::jsonb, UNIQUE(site_id,layer_code)
);

-- SITE ACTIVITY AND SCHEDULES
CREATE TABLE construction_activities (
 id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id),
 zone_id TEXT REFERENCES zones(id), activity_type TEXT, activity_name TEXT,
 status TEXT, start_date DATE, end_date DATE, operating_start TIME, operating_end TIME,
 machinery TEXT, worker_count INT, vehicle_count INT, dust_controls TEXT, notes TEXT
);
CREATE TABLE site_schedules (
 id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id),
 zone_id TEXT REFERENCES zones(id), title TEXT, schedule_type TEXT,
 start_at TIMESTAMPTZ, end_at TIMESTAMPTZ, recurrence TEXT, notes TEXT
);

-- SERVICE CATALOGUE, SERVICE PROVIDERS AND COMMERCIAL OPERATIONS
CREATE TABLE service_categories (
 id TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
 description TEXT, service_group TEXT, is_active BOOLEAN DEFAULT true
);
CREATE TABLE service_providers (
 id TEXT PRIMARY KEY, provider_code TEXT UNIQUE, organization_name TEXT NOT NULL,
 contact_name TEXT, email TEXT, phone TEXT, address TEXT, city TEXT, state TEXT,
 country TEXT DEFAULT 'India', provider_status TEXT DEFAULT 'ACTIVE',
 verification_status TEXT DEFAULT 'PENDING', service_coverage JSONB DEFAULT '{}'::jsonb,
 created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE provider_services (
 id TEXT PRIMARY KEY, provider_id TEXT NOT NULL REFERENCES service_providers(id),
 service_category_id TEXT NOT NULL REFERENCES service_categories(id),
 service_name TEXT, description TEXT, service_area JSONB,
 pricing_model TEXT, base_rate NUMERIC(14,2), rate_unit TEXT, capacity NUMERIC(14,2),
 capacity_unit TEXT, availability_status TEXT DEFAULT 'AVAILABLE',
 service_metadata JSONB DEFAULT '{}'::jsonb, is_active BOOLEAN DEFAULT true
);
CREATE TABLE service_requests (
 id TEXT PRIMARY KEY, request_code TEXT UNIQUE, site_id TEXT REFERENCES sites(id),
 organization_id TEXT REFERENCES organizations(id),
 service_category_id TEXT NOT NULL REFERENCES service_categories(id),
 requested_by TEXT REFERENCES users(id), assigned_provider_service_id TEXT REFERENCES provider_services(id),
 title TEXT, description TEXT, priority TEXT, status TEXT DEFAULT 'NEW',
 requested_start_at TIMESTAMPTZ, requested_end_at TIMESTAMPTZ,
 estimated_quantity NUMERIC(14,2), quantity_unit TEXT, estimated_cost NUMERIC(14,2),
 approved_by TEXT REFERENCES users(id), approved_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ DEFAULT now(), completed_at TIMESTAMPTZ
);
CREATE TABLE service_assignments (
 id TEXT PRIMARY KEY, service_request_id TEXT NOT NULL REFERENCES service_requests(id),
 provider_service_id TEXT NOT NULL REFERENCES provider_services(id),
 assigned_by TEXT REFERENCES users(id), assigned_at TIMESTAMPTZ DEFAULT now(),
 assignment_status TEXT DEFAULT 'ASSIGNED', accepted_at TIMESTAMPTZ,
 started_at TIMESTAMPTZ, completed_at TIMESTAMPTZ, completion_notes TEXT
);
CREATE TABLE service_visits (
 id TEXT PRIMARY KEY, service_assignment_id TEXT NOT NULL REFERENCES service_assignments(id),
 site_id TEXT NOT NULL REFERENCES sites(id), zone_id TEXT REFERENCES zones(id),
 scheduled_at TIMESTAMPTZ, arrived_at TIMESTAMPTZ, departed_at TIMESTAMPTZ,
 work_summary TEXT, quantity_delivered NUMERIC(14,2), quantity_unit TEXT,
 evidence_media_id TEXT REFERENCES site_media(id), verified_by TEXT REFERENCES users(id),
 verification_status TEXT DEFAULT 'PENDING'
);
CREATE TABLE service_invoices (
 id TEXT PRIMARY KEY, service_request_id TEXT REFERENCES service_requests(id),
 provider_id TEXT REFERENCES service_providers(id), invoice_number TEXT,
 amount NUMERIC(14,2), tax_amount NUMERIC(14,2), currency TEXT DEFAULT 'INR',
 invoice_date DATE, due_date DATE, payment_status TEXT DEFAULT 'PENDING',
 document_media_id TEXT REFERENCES site_media(id), created_at TIMESTAMPTZ DEFAULT now()
);

-- SENSOR CATALOGUE, DEVICES, TELEMETRY AND THRESHOLDS
CREATE TABLE sensor_catalog (
 metric_code TEXT PRIMARY KEY, display_name TEXT NOT NULL, category TEXT,
 unit TEXT, description TEXT, data_type TEXT DEFAULT 'NUMERIC',
 default_warning NUMERIC, default_critical NUMERIC
);
INSERT INTO sensor_catalog VALUES
('PM10','PM10','AIR_QUALITY','ug/m3','Particulate matter 10 micrometres','NUMERIC',100,150),
('PM25','PM2.5','AIR_QUALITY','ug/m3','Particulate matter 2.5 micrometres','NUMERIC',40,60),
('TEMPERATURE','Temperature','ENVIRONMENT','C','Ambient temperature','NUMERIC',40,45),
('HUMIDITY','Humidity','ENVIRONMENT','percent','Relative humidity','NUMERIC',80,90),
('SOIL_MOISTURE','Soil moisture','SOIL','percent','Soil moisture','NUMERIC',25,15),
('WIND_SPEED','Wind speed','WIND','km/h','Wind speed','NUMERIC',25,40),
('WIND_DIRECTION','Wind direction','WIND','degrees','Wind direction','NUMERIC',NULL,NULL),
('RAIN','Rain detection','WEATHER','boolean','Rain detection','BOOLEAN',NULL,NULL),
('GAS','Gas reading','GAS','ppm','Configured gas reading','NUMERIC',NULL,NULL),
('TANK_LEVEL','Tank level','WATER','percent','Tanker tank level','NUMERIC',20,10),
('WATER_FLOW','Water flow','WATER','L/min','Water flow meter','NUMERIC',NULL,NULL),
('WORKER_PRESENCE','Worker presence','WORKFORCE','boolean','Presence event','BOOLEAN',NULL,NULL),
('VEHICLE_DETECTION','Vehicle detection','VEHICLE','boolean','Vehicle event','BOOLEAN',NULL,NULL),
('VIBRATION','Vibration','EQUIPMENT','g','Equipment vibration','NUMERIC',NULL,NULL),
('EQUIPMENT_STATE','Equipment state','EQUIPMENT','boolean','Equipment state','BOOLEAN',NULL,NULL),
('NOISE','Noise level','ENVIRONMENT','dB','Ambient noise level','NUMERIC',NULL,NULL),
('WATER_QUALITY_TURBIDITY','Water turbidity','WATER_QUALITY','NTU','Water turbidity','NUMERIC',NULL,NULL);
CREATE TABLE devices (
 id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id), zone_id TEXT REFERENCES zones(id),
 device_uid TEXT UNIQUE NOT NULL, name TEXT NOT NULL, device_type TEXT,
 source_type TEXT CHECK(source_type IN ('PHYSICAL','SIMULATION','MANUAL')),
 scope TEXT CHECK(scope IN ('ZONE','PROJECT','PLATFORM')), status TEXT DEFAULT 'UNKNOWN',
 manufacturer TEXT, model TEXT, firmware TEXT, protocol TEXT, installed_at DATE,
 last_seen TIMESTAMPTZ, calibration_due DATE, latitude NUMERIC(10,7), longitude NUMERIC(10,7),
 metadata JSONB DEFAULT '{}'::jsonb
);
CREATE TABLE device_metrics (
 device_id TEXT REFERENCES devices(id) ON DELETE CASCADE,
 metric_code TEXT REFERENCES sensor_catalog(metric_code),
 PRIMARY KEY(device_id,metric_code)
);
CREATE TABLE sensor_readings (
 id BIGSERIAL PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id),
 zone_id TEXT REFERENCES zones(id), device_id TEXT REFERENCES devices(id),
 metric_code TEXT NOT NULL REFERENCES sensor_catalog(metric_code),
 value NUMERIC(18,6), value_text TEXT, unit TEXT,
 source_type TEXT CHECK(source_type IN ('PHYSICAL','SIMULATION','MANUAL','DERIVED','PREDICTED')),
 quality TEXT DEFAULT 'VALID', observed_at TIMESTAMPTZ NOT NULL,
 received_at TIMESTAMPTZ DEFAULT now(), device_uptime_ms BIGINT,
 boot_id TEXT, sequence_no BIGINT, raw_payload JSONB DEFAULT '{}'::jsonb
);
CREATE TABLE telemetry_events (
 id TEXT PRIMARY KEY, device_id TEXT REFERENCES devices(id), site_id TEXT REFERENCES sites(id),
 zone_id TEXT REFERENCES zones(id), source_type TEXT, event_id TEXT,
 received_at TIMESTAMPTZ DEFAULT now(), payload JSONB, processing_status TEXT,
 error_message TEXT
);
CREATE TABLE device_calibrations (
 id TEXT PRIMARY KEY, device_id TEXT NOT NULL REFERENCES devices(id),
 calibrated_at TIMESTAMPTZ, due_at TIMESTAMPTZ, calibrated_by TEXT,
 result TEXT, certificate_ref TEXT, notes TEXT
);
CREATE TABLE device_connection_logs (
 id BIGSERIAL PRIMARY KEY, device_id TEXT NOT NULL REFERENCES devices(id),
 event_type TEXT, status TEXT, message TEXT, logged_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE zone_thresholds (
 id TEXT PRIMARY KEY, zone_id TEXT NOT NULL REFERENCES zones(id),
 metric_code TEXT NOT NULL REFERENCES sensor_catalog(metric_code),
 warning_value NUMERIC, critical_value NUMERIC, unit TEXT,
 persistence_seconds INT DEFAULT 60, recovery_value NUMERIC,
 is_enabled BOOLEAN DEFAULT true, UNIQUE(zone_id,metric_code)
);
CREATE TABLE equipment (
 id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id),
 zone_id TEXT REFERENCES zones(id), equipment_code TEXT UNIQUE,
 name TEXT NOT NULL, equipment_type TEXT, status TEXT, source_type TEXT,
 provider_id TEXT REFERENCES service_providers(id), last_updated_at TIMESTAMPTZ DEFAULT now(),
 metadata JSONB DEFAULT '{}'::jsonb
);

-- WATER SOURCES, TANKERS, DRIVERS AND WATER DELIVERY
CREATE TABLE water_sources (
 id TEXT PRIMARY KEY, source_code TEXT UNIQUE, name TEXT NOT NULL,
 source_type TEXT CHECK(source_type IN ('RECYCLED','NON_POTABLE','POTABLE','HARVESTED','OTHER')),
 provider_id TEXT REFERENCES service_providers(id), location TEXT,
 quality_status TEXT, latest_tested_at TIMESTAMPTZ, test_results JSONB,
 is_active BOOLEAN DEFAULT true
);
CREATE TABLE driver_profiles (
 user_id TEXT PRIMARY KEY REFERENCES users(id), availability TEXT,
 vehicle_number TEXT, tanker_capacity_litres NUMERIC(14,2),
 language_code TEXT, last_location_lat NUMERIC(10,7), last_location_lon NUMERIC(10,7),
 location_updated_at TIMESTAMPTZ
);
CREATE TABLE driver_site_assignments (
 id TEXT PRIMARY KEY, driver_user_id TEXT NOT NULL REFERENCES users(id),
 site_id TEXT NOT NULL REFERENCES sites(id), is_active BOOLEAN DEFAULT true,
 assigned_by TEXT REFERENCES users(id), assigned_at TIMESTAMPTZ DEFAULT now(),
 UNIQUE(driver_user_id,site_id)
);
CREATE TABLE water_tasks (
 id TEXT PRIMARY KEY, task_code TEXT UNIQUE NOT NULL,
 site_id TEXT NOT NULL REFERENCES sites(id), zone_id TEXT REFERENCES zones(id),
 intervention_id TEXT, title TEXT, instruction TEXT, priority TEXT, status TEXT,
 requested_litres NUMERIC(14,2), driver_reported_litres NUMERIC(14,2),
 sensor_verified_litres NUMERIC(14,2), water_source_id TEXT REFERENCES water_sources(id),
 destination_lat NUMERIC(10,7), destination_lon NUMERIC(10,7),
 assigned_driver_id TEXT REFERENCES users(id), created_by TEXT REFERENCES users(id),
 created_at TIMESTAMPTZ DEFAULT now(), offered_at TIMESTAMPTZ, accepted_at TIMESTAMPTZ,
 arrived_at TIMESTAMPTZ, started_at TIMESTAMPTZ, completed_at TIMESTAMPTZ,
 expires_at TIMESTAMPTZ, completion_note TEXT, completion_media_id TEXT REFERENCES site_media(id)
);
CREATE TABLE water_task_assignments (
 id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES water_tasks(id),
 driver_user_id TEXT NOT NULL REFERENCES users(id), assignment_status TEXT,
 offered_at TIMESTAMPTZ DEFAULT now(), responded_at TIMESTAMPTZ,
 UNIQUE(task_id,driver_user_id)
);
CREATE TABLE water_task_events (
 id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES water_tasks(id),
 actor_user_id TEXT REFERENCES users(id), event_type TEXT, note TEXT,
 metadata JSONB DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE water_resource_events (
 id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id),
 zone_id TEXT REFERENCES zones(id), device_id TEXT REFERENCES devices(id),
 event_type TEXT, quantity_litres NUMERIC(14,2), water_source_id TEXT REFERENCES water_sources(id),
 verification_source TEXT, occurred_at TIMESTAMPTZ DEFAULT now(),
 intervention_id TEXT, task_id TEXT REFERENCES water_tasks(id),
 recorded_by TEXT REFERENCES users(id), notes TEXT
);
CREATE TABLE water_quality_tests (
 id TEXT PRIMARY KEY, water_source_id TEXT NOT NULL REFERENCES water_sources(id),
 tested_at TIMESTAMPTZ, tested_by TEXT, ph NUMERIC(6,2), turbidity_ntu NUMERIC(10,2),
 tds_mg_l NUMERIC(10,2), test_result TEXT, report_media_id TEXT REFERENCES site_media(id)
);

-- WORKERS, EXPOSURE, VEHICLES
CREATE TABLE workers (
 id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id),
 worker_code TEXT NOT NULL, display_name TEXT, assigned_zone_id TEXT REFERENCES zones(id),
 status TEXT, anonymized BOOLEAN DEFAULT true, contractor TEXT,
 UNIQUE(site_id,worker_code)
);
CREATE TABLE worker_presence_events (
 id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id),
 zone_id TEXT REFERENCES zones(id), worker_id TEXT REFERENCES workers(id),
 device_id TEXT REFERENCES devices(id), event_type TEXT, occurred_at TIMESTAMPTZ DEFAULT now(),
 source_type TEXT, details JSONB
);
CREATE TABLE worker_exposure_events (
 id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id),
 zone_id TEXT REFERENCES zones(id), worker_id TEXT REFERENCES workers(id),
 pm25_value NUMERIC, pm10_value NUMERIC, duration_minutes NUMERIC,
 source_type TEXT, started_at TIMESTAMPTZ, ended_at TIMESTAMPTZ
);
CREATE TABLE vehicles (
 id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id),
 vehicle_code TEXT NOT NULL, vehicle_type TEXT, registration_number TEXT,
 assigned_zone_id TEXT REFERENCES zones(id), status TEXT, last_lat NUMERIC(10,7),
 last_lon NUMERIC(10,7), source_type TEXT, UNIQUE(site_id,vehicle_code)
);
CREATE TABLE vehicle_events (
 id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id),
 zone_id TEXT REFERENCES zones(id), vehicle_id TEXT REFERENCES vehicles(id),
 device_id TEXT REFERENCES devices(id), event_type TEXT, occurred_at TIMESTAMPTZ DEFAULT now(),
 source_type TEXT, details JSONB
);

-- RISK, PREDICTION, ALERTS, INTERVENTIONS AND SCADA COMMAND AUDIT
CREATE TABLE risk_assessments (
 id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id),
 zone_id TEXT REFERENCES zones(id), assessed_at TIMESTAMPTZ DEFAULT now(),
 risk_level TEXT, risk_score NUMERIC(7,2), source_type TEXT,
 explanation TEXT, confidence NUMERIC(5,2), input_snapshot JSONB
);
CREATE TABLE risk_factors (
 id TEXT PRIMARY KEY, risk_assessment_id TEXT NOT NULL REFERENCES risk_assessments(id) ON DELETE CASCADE,
 factor_code TEXT, factor_value TEXT, contribution NUMERIC(9,4), explanation TEXT
);
CREATE TABLE predictions (
 id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id),
 zone_id TEXT REFERENCES zones(id), metric_code TEXT REFERENCES sensor_catalog(metric_code),
 horizon_minutes INT, predicted_value NUMERIC(18,6), unit TEXT, predicted_risk TEXT,
 confidence NUMERIC(5,2), model_version TEXT, generated_at TIMESTAMPTZ DEFAULT now(),
 source_type TEXT DEFAULT 'PREDICTED', input_snapshot JSONB
);
CREATE TABLE alerts (
 id TEXT PRIMARY KEY, site_id TEXT REFERENCES sites(id), zone_id TEXT REFERENCES zones(id),
 device_id TEXT REFERENCES devices(id), alert_type TEXT, severity TEXT, title TEXT,
 message TEXT, trigger_condition TEXT, measured_value NUMERIC,
 metric_code TEXT REFERENCES sensor_catalog(metric_code), recommended_response TEXT,
 source_type TEXT, status TEXT, assigned_to TEXT REFERENCES users(id),
 created_at TIMESTAMPTZ DEFAULT now(), acknowledged_by TEXT REFERENCES users(id),
 acknowledged_at TIMESTAMPTZ, resolved_at TIMESTAMPTZ
);
CREATE TABLE alert_notes (
 id TEXT PRIMARY KEY, alert_id TEXT NOT NULL REFERENCES alerts(id),
 user_id TEXT REFERENCES users(id), note TEXT, created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE intervention_recommendations (
 id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id),
 zone_id TEXT REFERENCES zones(id), source_activity TEXT, problem TEXT,
 recommended_action TEXT, reason TEXT, estimated_water_litres NUMERIC(14,2),
 expected_benefit TEXT, confidence NUMERIC(5,2), limitations TEXT,
 status TEXT, created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE interventions (
 id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id),
 zone_id TEXT REFERENCES zones(id), recommendation_id TEXT REFERENCES intervention_recommendations(id),
 intervention_type TEXT, title TEXT, reason TEXT, status TEXT, control_mode TEXT,
 equipment_id TEXT REFERENCES equipment(id), water_target_litres NUMERIC(14,2),
 water_used_litres NUMERIC(14,2), operator_user_id TEXT REFERENCES users(id),
 approved_by TEXT REFERENCES users(id), started_at TIMESTAMPTZ, completed_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ DEFAULT now(), before_readings JSONB, after_readings JSONB,
 outcome TEXT, outcome_notes TEXT
);
CREATE TABLE intervention_events (
 id TEXT PRIMARY KEY, intervention_id TEXT NOT NULL REFERENCES interventions(id),
 actor_user_id TEXT REFERENCES users(id), event_type TEXT, note TEXT,
 event_at TIMESTAMPTZ DEFAULT now(), metadata JSONB DEFAULT '{}'::jsonb
);
CREATE TABLE control_commands (
 id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id),
 device_id TEXT REFERENCES devices(id), intervention_id TEXT REFERENCES interventions(id),
 command_type TEXT, command_payload JSONB, status TEXT, requested_by TEXT REFERENCES users(id),
 requested_at TIMESTAMPTZ DEFAULT now(), acknowledged_at TIMESTAMPTZ,
 completed_at TIMESTAMPTZ, result JSONB, safety_checks JSONB, failure_reason TEXT
);
CREATE TABLE control_command_events (
 id TEXT PRIMARY KEY, command_id TEXT NOT NULL REFERENCES control_commands(id),
 event_type TEXT, actor_user_id TEXT REFERENCES users(id), event_payload JSONB,
 created_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE water_tasks
 ADD CONSTRAINT fk_water_task_intervention FOREIGN KEY(intervention_id) REFERENCES interventions(id);
ALTER TABLE water_resource_events
 ADD CONSTRAINT fk_water_resource_intervention FOREIGN KEY(intervention_id) REFERENCES interventions(id);

-- REPORTS, NOTIFICATIONS, CONTACTS, AUDIT AND PLATFORM HEALTH
CREATE TABLE reports (
 id TEXT PRIMARY KEY, site_id TEXT REFERENCES sites(id), organization_id TEXT REFERENCES organizations(id),
 report_type TEXT, period_start DATE, period_end DATE, filters JSONB,
 source_filter TEXT DEFAULT 'ALL', output_format TEXT DEFAULT 'CSV',
 status TEXT, file_key TEXT, generated_by TEXT REFERENCES users(id),
 generated_at TIMESTAMPTZ DEFAULT now(), source_coverage JSONB, data_gaps JSONB
);
CREATE TABLE report_sections (
 id TEXT PRIMARY KEY, report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
 section_code TEXT, section_data JSONB
);
CREATE TABLE notifications (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
 site_id TEXT REFERENCES sites(id), alert_id TEXT REFERENCES alerts(id),
 task_id TEXT REFERENCES water_tasks(id), notification_type TEXT,
 title TEXT, body TEXT, channel TEXT, delivery_status TEXT,
 read_at TIMESTAMPTZ, sent_at TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE contact_requests (
 id TEXT PRIMARY KEY, name TEXT, company TEXT, email TEXT, phone TEXT,
 project_type TEXT, message TEXT, status TEXT DEFAULT 'NEW', created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE invitations (
 id TEXT PRIMARY KEY, organization_id TEXT REFERENCES organizations(id),
 site_id TEXT REFERENCES sites(id), email TEXT, phone TEXT, intended_role TEXT,
 token_hash TEXT, status TEXT, expires_at TIMESTAMPTZ,
 invited_by TEXT REFERENCES users(id), created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE organization_settings (
 id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id),
 setting_key TEXT NOT NULL, setting_value JSONB, updated_at TIMESTAMPTZ DEFAULT now(),
 UNIQUE(organization_id,setting_key)
);
CREATE TABLE user_sessions (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
 session_status TEXT, created_at TIMESTAMPTZ DEFAULT now(), expires_at TIMESTAMPTZ, revoked_at TIMESTAMPTZ
);
CREATE TABLE audit_events (
 id BIGSERIAL PRIMARY KEY, actor_user_id TEXT REFERENCES users(id),
 organization_id TEXT REFERENCES organizations(id), site_id TEXT REFERENCES sites(id),
 action TEXT, entity_type TEXT, entity_id TEXT, details JSONB DEFAULT '{}'::jsonb,
 created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE platform_service_health (
 id TEXT PRIMARY KEY, service_code TEXT NOT NULL, service_name TEXT,
 status TEXT, latency_ms NUMERIC(12,2), checked_at TIMESTAMPTZ DEFAULT now(),
 details JSONB DEFAULT '{}'::jsonb
);
CREATE TABLE platform_events (
 id TEXT PRIMARY KEY, severity TEXT, event_type TEXT, title TEXT, message TEXT,
 affected_service TEXT, status TEXT, occurred_at TIMESTAMPTZ DEFAULT now(),
 resolved_at TIMESTAMPTZ, metadata JSONB DEFAULT '{}'::jsonb
);
CREATE TABLE business_transactions (
 id TEXT PRIMARY KEY, organization_id TEXT REFERENCES organizations(id),
 site_id TEXT REFERENCES sites(id), service_request_id TEXT REFERENCES service_requests(id),
 transaction_type TEXT, reference_code TEXT, amount NUMERIC(14,2),
 currency TEXT DEFAULT 'INR', transaction_status TEXT, transaction_date TIMESTAMPTZ DEFAULT now(),
 metadata JSONB DEFAULT '{}'::jsonb
);

-- INDEXES FOR ROLE DASHBOARDS, MAPS, TIME SERIES AND OPERATIONS
CREATE INDEX ix_sites_org ON sites(organization_id);
CREATE INDEX ix_memberships_user ON site_memberships(user_id,site_id);
CREATE INDEX ix_zones_site ON zones(site_id);
CREATE INDEX ix_media_site_zone ON site_media(site_id,zone_id,created_at DESC);
CREATE INDEX ix_media_type_time ON site_media(site_id,media_type,created_at DESC);
CREATE INDEX ix_site_memberships_role ON site_memberships(site_id,role,status);
CREATE INDEX ix_driver_assignments_site ON driver_site_assignments(site_id,is_active);
CREATE INDEX ix_water_events_site_time ON water_resource_events(site_id,occurred_at DESC);
CREATE INDEX ix_risk_assessments_site_time ON risk_assessments(site_id,assessed_at DESC);
CREATE INDEX ix_predictions_site_zone_time ON predictions(site_id,zone_id,generated_at DESC);
CREATE INDEX ix_devices_site_zone ON devices(site_id,zone_id);
CREATE INDEX ix_readings_site_metric_time ON sensor_readings(site_id,metric_code,observed_at DESC);
CREATE INDEX ix_readings_zone_time ON sensor_readings(zone_id,observed_at DESC);
CREATE INDEX ix_alerts_site_status ON alerts(site_id,status,created_at DESC);
CREATE INDEX ix_tasks_driver_status ON water_tasks(assigned_driver_id,status);
CREATE INDEX ix_interventions_site_status ON interventions(site_id,status,created_at DESC);
CREATE INDEX ix_service_requests_status ON service_requests(status,created_at DESC);
CREATE INDEX ix_notifications_user_time ON notifications(user_id,created_at DESC);
CREATE INDEX ix_audit_org_time ON audit_events(organization_id,created_at DESC);

-- SYNTHETIC DEMO ORGANISATIONS AND USERS
INSERT INTO organizations VALUES
('ORG-BW01','BW-001','BuildWell Constructions','Infrastructure','CONTRACTOR','ACTIVE','Arjun Mehta','arjun@buildwell.demo','+91-9000000002','Hyderabad','Telangana','India',now()),
('ORG-NS02','NS-002','NorthStar Developers','Real Estate','DEVELOPER','ACTIVE','Priya Shah','priya@northstar.demo','+91-9000000004','Pune','Maharashtra','India',now());
INSERT INTO users(id,full_name,email,phone,role,status,last_login,language) VALUES
('USR-ADM01','AEROVA Platform Admin','admin@aerova.demo','+91-9000000001','AEROVA_ADMIN','ACTIVE',now(),'en'),
('USR-CM01','Arjun Mehta','arjun@buildwell.demo','+91-9000000002','CUSTOMER_MANAGER','ACTIVE',now(),'en'),
('USR-CM02','Kavita Nair','kavita@buildwell.demo','+91-9000000003','CUSTOMER_MANAGER','ACTIVE',now(),'en'),
('USR-CM03','Priya Shah','priya@northstar.demo','+91-9000000004','CUSTOMER_MANAGER','ACTIVE',now(),'en'),
('USR-SM01','Neha Rao','neha@buildwell.demo','+91-9000000011','SITE_MANAGER','ACTIVE',now(),'en'),
('USR-SM02','Vikram Reddy','vikram@buildwell.demo','+91-9000000012','SITE_MANAGER','ACTIVE',now(),'en'),
('USR-SM03','Sana Khan','sana@buildwell.demo','+91-9000000013','SITE_MANAGER','ACTIVE',now(),'en'),
('USR-SM04','Rohit Das','rohit@buildwell.demo','+91-9000000014','SITE_MANAGER','ACTIVE',now(),'en'),
('USR-SM05','Imran Ali','imran@northstar.demo','+91-9000000015','SITE_MANAGER','ACTIVE',now(),'hi'),
('USR-SM06','Ananya Iyer','ananya@northstar.demo','+91-9000000016','SITE_MANAGER','ACTIVE',now(),'en'),
('USR-WD01','Ravi Kumar','ravi.driver@buildwell.demo','+91-9000000021','WATER_DRIVER','ACTIVE',now(),'te'),
('USR-WD02','Mahesh Yadav','mahesh.driver@buildwell.demo','+91-9000000022','WATER_DRIVER','ACTIVE',now(),'hi'),
('USR-WD03','Suresh Raju','suresh.driver@buildwell.demo','+91-9000000023','WATER_DRIVER','INACTIVE',now(),'te'),
('USR-WD04','Deepak Singh','deepak.driver@buildwell.demo','+91-9000000024','WATER_DRIVER','ACTIVE',now(),'hi'),
('USR-WD05','Naveen Kumar','naveen.driver@buildwell.demo','+91-9000000025','WATER_DRIVER','ACTIVE',now(),'te'),
('USR-WD06','Ajay Patil','ajay.driver@northstar.demo','+91-9000000026','WATER_DRIVER','ACTIVE',now(),'mr'),
('USR-WD07','Ramesh Pawar','ramesh.driver@northstar.demo','+91-9000000027','WATER_DRIVER','INACTIVE',now(),'mr'),
('USR-WD08','Salim Shaikh','salim.driver@northstar.demo','+91-9000000028','WATER_DRIVER','ACTIVE',now(),'hi'),
('USR-WD09','Ganesh More','ganesh.driver@northstar.demo','+91-9000000029','WATER_DRIVER','ACTIVE',now(),'mr'),
('USR-WD10','Kiran Jadhav','kiran.driver@northstar.demo','+91-9000000030','WATER_DRIVER','ACTIVE',now(),'mr');
INSERT INTO organization_memberships VALUES
('OM-BW-CM1','ORG-BW01','USR-CM01','CUSTOMER_MANAGER','ACTIVE'),
('OM-BW-CM2','ORG-BW01','USR-CM02','CUSTOMER_MANAGER','ACTIVE'),
('OM-NS-CM3','ORG-NS02','USR-CM03','CUSTOMER_MANAGER','ACTIVE');

INSERT INTO sites(id,organization_id,project_code,name,project_type,description,address,city,state,country,latitude,longitude,area_acres,built_up_area_sqft,phase,status,start_date,expected_end_date,operating_start,operating_end,nearby_receptors) VALUES
('SITE-LV01','ORG-BW01','BW-HYD-01','Lakeview Residences','Residential','18.5-acre multi-tower development; excavation, foundations and podium works.','Kokapet, Financial District Road','Hyderabad','Telangana','India',17.3860,78.3420,18.5,1250000,'FOUNDATION_AND_SUPERSTRUCTURE','ACTIVE',current_date-150,current_date+420,'07:00','19:00','Residential neighbourhood along eastern boundary'),
('SITE-ORR02','ORG-BW01','BW-HYD-02','ORR Logistics Park','Industrial / Logistics','12-acre logistics park; grading, internal roads, stockpiles and warehouse foundations.','Narsingi service road, ORR','Hyderabad','Telangana','India',17.3910,78.3560,12,640000,'EARTHWORKS_AND_ROAD_CONSTRUCTION','ACTIVE',current_date-95,current_date+300,'06:00','20:00','Service road and nearby commercial plots'),
('SITE-NS03','ORG-NS02','NS-PUN-01','NorthStar Business Park','Commercial','24-acre commercial campus; basement excavation, piling and early structural work.','Hinjawadi Phase 2','Pune','Maharashtra','India',18.5913,73.7389,24,1800000,'BASEMENT_EXCAVATION_AND_PILING','ACTIVE',current_date-110,current_date+500,'07:30','19:30','IT campus access road and nearby residential block');
INSERT INTO site_memberships VALUES
('SM-LV-01','SITE-LV01','USR-SM01','SITE_MANAGER','Zones Z1-Z3','ACTIVE',now()),
('SM-LV-02','SITE-LV01','USR-SM02','SITE_MANAGER','Zones Z4-Z6','ACTIVE',now()),
('SM-ORR-01','SITE-ORR02','USR-SM03','SITE_MANAGER','Zones Z1-Z3','ACTIVE',now()),
('SM-ORR-02','SITE-ORR02','USR-SM04','SITE_MANAGER','Zones Z4-Z5','ACTIVE',now()),
('SM-NS-01','SITE-NS03','USR-SM05','SITE_MANAGER','Zones Z1-Z3','ACTIVE',now()),
('SM-NS-02','SITE-NS03','USR-SM06','SITE_MANAGER','Zones Z4-Z6','ACTIVE',now()),
('CM-LV-01','SITE-LV01','USR-CM01','CUSTOMER_MANAGER','Project account owner','ACTIVE',now()),
('CM-ORR-01','SITE-ORR02','USR-CM02','CUSTOMER_MANAGER','Project account owner','ACTIVE',now()),
('CM-NS-01','SITE-NS03','USR-CM03','CUSTOMER_MANAGER','Project account owner','ACTIVE',now());

INSERT INTO zones(id,site_id,zone_code,name,zone_type,description,centroid_lat,centroid_lon,risk_level,area_sq_m) VALUES
('Z-LV01','SITE-LV01','Z1','Excavation North','EXCAVATION','Bulk excavation',17.3862,78.3421,'HIGH',18000),
('Z-LV02','SITE-LV01','Z2','Excavation South','EXCAVATION','Foundation excavation',17.3858,78.3424,'MODERATE',15000),
('Z-LV03','SITE-LV01','Z3','Material Handling','MATERIAL_HANDLING','Loading and unloading',17.3861,78.3430,'MODERATE',9000),
('Z-LV04','SITE-LV01','Z4','Main Haul Road','HAUL_ROAD','Internal truck route',17.3855,78.3428,'HIGH',7000),
('Z-LV05','SITE-LV01','Z5','Downwind Boundary','BOUNDARY','Boundary receptor monitoring',17.3866,78.3415,'HIGH',5000),
('Z-LV06','SITE-LV01','Z6','Worker Access Area','WORKER_EXPOSURE','Worker access and assembly',17.3853,78.3421,'LOW',3500),
('Z-OR01','SITE-ORR02','Z1','Bulk Earthworks','EXCAVATION','Cut and fill operations',17.3912,78.3562,'HIGH',22000),
('Z-OR02','SITE-ORR02','Z2','Stockpile Yard','STOCKPILE','Soil and aggregate storage',17.3915,78.3568,'MODERATE',8000),
('Z-OR03','SITE-ORR02','Z3','Loading Bay','LOADING_UNLOADING','Truck loading and unloading',17.3908,78.3571,'MODERATE',6000),
('Z-OR04','SITE-ORR02','Z4','Internal Road','HAUL_ROAD','Unpaved internal road',17.3905,78.3565,'HIGH',9000),
('Z-OR05','SITE-ORR02','Z5','Site Boundary','BOUNDARY','Downwind perimeter',17.3918,78.3558,'MODERATE',4000),
('Z-NS01','SITE-NS03','Z1','Basement Excavation','EXCAVATION','Basement excavation and soil removal',18.5915,73.7391,'HIGH',26000),
('Z-NS02','SITE-NS03','Z2','Piling Area','PILING','Piling and drilling activity',18.5910,73.7395,'HIGH',11000),
('Z-NS03','SITE-NS03','Z3','Concrete Cutting Area','CUTTING_DRILLING','Concrete cutting and drilling',18.5908,73.7388,'MODERATE',7000),
('Z-NS04','SITE-NS03','Z4','Haul Road','HAUL_ROAD','Tanker and material vehicle route',18.5917,73.7384,'MODERATE',8500),
('Z-NS05','SITE-NS03','Z5','Downwind Boundary','BOUNDARY','Perimeter receptor zone',18.5920,73.7392,'HIGH',5000),
('Z-NS06','SITE-NS03','Z6','Worker Assembly Area','WORKER_EXPOSURE','Worker gathering and access',18.5905,73.7390,'LOW',3500);

INSERT INTO site_manager_zone_assignments(id,site_id,zone_id,manager_user_id,responsibility)
SELECT 'SZA-'||z.id,z.site_id,z.id,
 CASE WHEN z.site_id='SITE-LV01' AND z.zone_code IN ('Z1','Z2','Z3') THEN 'USR-SM01'
 WHEN z.site_id='SITE-LV01' THEN 'USR-SM02'
 WHEN z.site_id='SITE-ORR02' AND z.zone_code IN ('Z1','Z2','Z3') THEN 'USR-SM03'
 WHEN z.site_id='SITE-ORR02' THEN 'USR-SM04'
 WHEN z.zone_code IN ('Z1','Z2','Z3') THEN 'USR-SM05' ELSE 'USR-SM06' END,
 'Responsible Site Manager'
FROM zones z;

-- Driver and tanker assignments
INSERT INTO driver_profiles VALUES
('USR-WD01','ACTIVE','TS09-AB-1021',12000,'te',NULL,NULL,NULL),
('USR-WD02','BUSY','TS09-AB-1022',10000,'hi',NULL,NULL,NULL),
('USR-WD03','INACTIVE','TS09-AB-1023',12000,'te',NULL,NULL,NULL),
('USR-WD04','ACTIVE','TS09-AB-1024',10000,'hi',NULL,NULL,NULL),
('USR-WD05','ACTIVE','TS09-AB-1025',12000,'te',NULL,NULL,NULL),
('USR-WD06','ACTIVE','MH12-CD-2026',10000,'mr',NULL,NULL,NULL),
('USR-WD07','INACTIVE','MH12-CD-2027',12000,'mr',NULL,NULL,NULL),
('USR-WD08','ACTIVE','MH12-CD-2028',10000,'hi',NULL,NULL,NULL),
('USR-WD09','BUSY','MH12-CD-2029',12000,'mr',NULL,NULL,NULL),
('USR-WD10','ACTIVE','MH12-CD-2030',10000,'mr',NULL,NULL,NULL);
INSERT INTO driver_site_assignments(id,driver_user_id,site_id,assigned_by) VALUES
('DS-01','USR-WD01','SITE-LV01','USR-CM01'),('DS-02','USR-WD02','SITE-LV01','USR-CM01'),('DS-03','USR-WD03','SITE-LV01','USR-CM01'),
('DS-04','USR-WD04','SITE-ORR02','USR-CM02'),('DS-05','USR-WD05','SITE-ORR02','USR-CM02'),
('DS-06','USR-WD06','SITE-NS03','USR-CM03'),('DS-07','USR-WD07','SITE-NS03','USR-CM03'),('DS-08','USR-WD08','SITE-NS03','USR-CM03'),('DS-09','USR-WD09','SITE-NS03','USR-CM03'),('DS-10','USR-WD10','SITE-NS03','USR-CM03');
INSERT INTO site_memberships(id,site_id,user_id,role,responsibility,status)
SELECT 'DRV-'||id,site_id,driver_user_id,'WATER_DRIVER','Assigned tanker driver','ACTIVE' FROM driver_site_assignments;

-- Service catalogue administered centrally by AEROVA
INSERT INTO service_categories VALUES
('SVC-WATER','WATER_TANKER','Water tanker services','Water delivery and tanker dispatch','WATER',true),
('SVC-RECYCLED','RECYCLED_WATER','Recycled/non-potable water supply','Recycled and non-potable water sourcing and delivery','WATER',true),
('SVC-SMOG','ANTI_SMOG_GUN','Anti-smog gun services','Deployment, operation and maintenance of anti-smog guns','DUST_CONTROL',true),
('SVC-AIRCAP','AIR_CAPTURE','Mobile air-capture units','Solar-powered mobile air capture and filtration services','AIR_CLEANING',true),
('SVC-WHEEL','WHEEL_WASH','Wheel washing and road cleaning','Wheel wash, vacuum sweeping and targeted road cleaning','DUST_CONTROL',true),
('SVC-DRONE','DRONE_MAPPING','Drone mapping services','Drone-based site mapping and dust hotspot capture','MAPPING',true),
('SVC-MIST','PRECISION_MISTING','Precision misting services','Targeted water-efficient dust suppression','DUST_CONTROL',true),
('SVC-MAINT','EQUIPMENT_MAINTENANCE','Equipment maintenance','Inspection and maintenance of AEROVA-linked equipment','MAINTENANCE',true);
INSERT INTO service_providers(id,provider_code,organization_name,contact_name,email,phone,city,state,provider_status,verification_status,service_coverage) VALUES
('PRV-WAT01','WAT-001','Demo Water Logistics','Demo Operations','water@provider.demo','+91-9000000101','Hyderabad','Telangana','ACTIVE','VERIFIED','{"cities":["Hyderabad"]}'),
('PRV-REC02','REC-002','Demo Recycled Water Supply','Demo Operations','recycled@provider.demo','+91-9000000102','Hyderabad','Telangana','ACTIVE','VERIFIED','{"cities":["Hyderabad","Pune"]}'),
('PRV-AIR03','AIR-003','Demo Air Systems','Demo Operations','air@provider.demo','+91-9000000103','Pune','Maharashtra','ACTIVE','PENDING','{"cities":["Pune","Hyderabad"]}');
INSERT INTO provider_services(id,provider_id,service_category_id,service_name,description,pricing_model,base_rate,rate_unit,capacity,capacity_unit,availability_status) VALUES
('PS-WAT01','PRV-WAT01','SVC-WATER','Water tanker dispatch','Tanker delivery for site operations','PER_KL',850,'INR/KL',120,'KL/day','AVAILABLE'),
('PS-REC02','PRV-REC02','SVC-RECYCLED','Recycled water supply','Non-potable recycled water delivery','PER_KL',500,'INR/KL',80,'KL/day','AVAILABLE'),
('PS-AIR03','PRV-AIR03','SVC-SMOG','Anti-smog gun deployment','Equipment rental and operation','PER_DAY',4500,'INR/day',4,'units','AVAILABLE'),
('PS-CAP03','PRV-AIR03','SVC-AIRCAP','Mobile air capture deployment','Mobile filtration unit deployment','PER_DAY',6500,'INR/day',3,'units','AVAILABLE');
INSERT INTO service_requests(id,request_code,site_id,organization_id,service_category_id,requested_by,assigned_provider_service_id,title,description,priority,status,requested_start_at,requested_end_at,estimated_quantity,quantity_unit,estimated_cost,created_at) VALUES
('SR-LV-WATER','SR-BW-LV-WATER','SITE-LV01','ORG-BW01','SVC-WATER','USR-CM01','PS-WAT01','Water tanker delivery - Lakeview','Synthetic demo request for scheduled tanker support.','HIGH','ASSIGNED',now()+interval '2 hours',now()+interval '4 hours',12,'KL',10200,now()-interval '2 hours'),
('SR-OR-REC','SR-BW-ORR-REC','SITE-ORR02','ORG-BW01','SVC-RECYCLED','USR-CM02','PS-REC02','Recycled water supply - ORR Park','Synthetic demo request for non-potable water supply.','NORMAL','ASSIGNED',now()+interval '1 day',now()+interval '2 days',20,'KL',10000,now()-interval '1 day'),
('SR-NS-SMOG','SR-NS-PUN-SMOG','SITE-NS03','ORG-NS02','SVC-SMOG','USR-CM03',NULL,'Anti-smog gun deployment - NorthStar','Synthetic demo request awaiting central provider assignment.','HIGH', 'NEW',now()+interval '1 day',now()+interval '3 days',2,'units',9000,now()-interval '30 minutes'),
('SR-NS-AIR','SR-NS-PUN-AIR','SITE-NS03','ORG-NS02','SVC-AIRCAP','USR-CM03','PS-CAP03','Air-capture unit service - NorthStar','Synthetic demo service currently in progress.','NORMAL','IN_PROGRESS',now()-interval '1 hour',now()+interval '1 day',1,'unit',6500,now()-interval '3 hours');
INSERT INTO service_assignments(id,service_request_id,provider_service_id,assigned_by,assignment_status,accepted_at,started_at) VALUES
('SA-LV-WATER','SR-LV-WATER','PS-WAT01','USR-ADM01','ASSIGNED',now()-interval '90 minutes',NULL),
('SA-OR-REC','SR-OR-REC','PS-REC02','USR-ADM01','ASSIGNED',now()-interval '20 hours',NULL),
('SA-NS-AIR','SR-NS-AIR','PS-CAP03','USR-ADM01','IN_PROGRESS',now()-interval '2 hours',now()-interval '1 hour');
INSERT INTO service_visits(id,service_assignment_id,site_id,zone_id,scheduled_at,work_summary,quantity_unit,verification_status) VALUES
('SV-LV-WATER','SA-LV-WATER','SITE-LV01','Z-LV01',now()+interval '2 hours','Synthetic scheduled tanker dispatch.','KL','PENDING'),
('SV-OR-REC','SA-OR-REC','SITE-ORR02','Z-OR01',now()+interval '1 day','Synthetic scheduled recycled water delivery.','KL','PENDING'),
('SV-NS-AIR','SA-NS-AIR','SITE-NS03','Z-NS05',now()-interval '1 hour','Synthetic air-capture deployment in progress.','unit','PENDING');
INSERT INTO service_invoices(id,service_request_id,provider_id,invoice_number,amount,tax_amount,currency,invoice_date,due_date,payment_status) VALUES
('INV-LV-WATER','SR-LV-WATER','PRV-WAT01','DEMO-INV-LV-001',10200,1836,'INR',current_date,current_date+30,'PENDING'),
('INV-OR-REC','SR-OR-REC','PRV-REC02','DEMO-INV-OR-001',10000,1800,'INR',current_date-1,current_date+29,'PAID');
INSERT INTO business_transactions(id,organization_id,site_id,service_request_id,transaction_type,reference_code,amount,currency,transaction_status,transaction_date,metadata) VALUES
('BT-LV-WATER','ORG-BW01','SITE-LV01','SR-LV-WATER','SERVICE_ORDER','DEMO-TXN-LV-001',10200,'INR','PENDING',now()-interval '2 hours','{"synthetic_demo":true,"not_a_live_financial_posting":true}'),
('BT-OR-REC','ORG-BW01','SITE-ORR02','SR-OR-REC','SERVICE_PAYMENT','DEMO-TXN-OR-001',10000,'INR','SETTLED',now()-interval '20 hours','{"synthetic_demo":true,"not_a_live_financial_posting":true}'),
('BT-NS-AIR','ORG-NS02','SITE-NS03','SR-NS-AIR','SERVICE_ORDER','DEMO-TXN-NS-001',6500,'INR','PENDING',now()-interval '3 hours','{"synthetic_demo":true,"not_a_live_financial_posting":true}');

-- Water sources and initial serviceable resource data
INSERT INTO water_sources VALUES
('WS-REC01','REC-HYD-01','Hyderabad recycled water supply','RECYCLED','PRV-REC02','Hyderabad','PENDING_TEST',NULL,'{}',true),
('WS-NP02','NP-HYD-02','Non-potable tanker source','NON_POTABLE','PRV-WAT01','Hyderabad','PENDING_TEST',NULL,'{}',true);
INSERT INTO water_tasks(id,task_code,site_id,zone_id,title,instruction,priority,status,requested_litres,driver_reported_litres,water_source_id,destination_lat,destination_lon,assigned_driver_id,created_by,created_at,accepted_at,started_at,completed_at,completion_note) VALUES
('WT-LV-OPEN','WT-BW-HYD-01-OPEN','SITE-LV01','Z-LV01','Water required - Excavation North','Go to highlighted zone. Follow supervisor instructions. Spray only marked area.','HIGH','OFFERED',500,NULL,'WS-REC01',17.3862,78.3421,NULL,'USR-SM01',now()-interval '4 minutes',NULL,NULL,NULL,NULL),
('WT-LV-DONE','WT-BW-HYD-01-DONE','SITE-LV01','Z-LV02','Completed task - Excavation South','Synthetic completion. Driver-reported quantity is not sensor-verified.','NORMAL','COMPLETED',350,320,'WS-REC01',17.3858,78.3424,'USR-WD01','USR-SM01',now()-interval '1 day',now()-interval '23 hours 50 minutes',now()-interval '23 hours 40 minutes',now()-interval '23 hours 10 minutes','Synthetic driver-reported completion.'),
('WT-OR-OPEN','WT-BW-HYD-02-OPEN','SITE-ORR02','Z-OR01','Water required - Bulk Earthworks','Go to highlighted zone and confirm source before discharge.','HIGH','OFFERED',600,NULL,'WS-NP02',17.3912,78.3562,NULL,'USR-SM03',now()-interval '5 minutes',NULL,NULL,NULL,NULL),
('WT-NS-OPEN','WT-NS-PUN-01-OPEN','SITE-NS03','Z-NS01','Water required - Basement Excavation','Go to highlighted zone and follow supervisor instructions.','NORMAL','OFFERED',450,NULL,'WS-NP02',18.5915,73.7391,NULL,'USR-SM05',now()-interval '3 minutes',NULL,NULL,NULL,NULL);
INSERT INTO water_task_assignments(id,task_id,driver_user_id,assignment_status) VALUES
('WTA-01','WT-LV-OPEN','USR-WD01','OFFERED'),('WTA-02','WT-LV-OPEN','USR-WD02','OFFERED'),
('WTA-03','WT-LV-DONE','USR-WD01','COMPLETED'),('WTA-04','WT-OR-OPEN','USR-WD04','OFFERED'),
('WTA-05','WT-NS-OPEN','USR-WD06','OFFERED');
INSERT INTO water_task_events(id,task_id,actor_user_id,event_type,note) VALUES
('WTE-01','WT-LV-OPEN','USR-SM01','TASK_CREATED','Synthetic demo task created'),
('WTE-02','WT-LV-DONE','USR-WD01','TASK_COMPLETED','Driver reported completion; no sensor verification attached');
INSERT INTO water_resource_events(id,site_id,zone_id,event_type,quantity_litres,water_source_id,verification_source,occurred_at,task_id,recorded_by,notes) VALUES
('WRE-01','SITE-LV01','Z-LV02','TASK_WATER_REPORTED',320,'WS-REC01','DRIVER_REPORTED',now()-interval '23 hours','WT-LV-DONE','USR-WD01','Synthetic driver-reported volume; not independently verified');

-- No site images/layouts/3D assets are seeded. Users upload these into site_media.
INSERT INTO map_layer_preferences(id,site_id,layer_code,is_visible,opacity,display_order) VALUES
('ML-LV1','SITE-LV01','SITE_BOUNDARY',true,1,1),('ML-LV2','SITE-LV01','ZONES',true,0.7,2),
('ML-LV3','SITE-LV01','SENSORS',true,1,3),('ML-LV4','SITE-LV01','HOTSPOTS',true,0.8,4),
('ML-LV5','SITE-LV01','WIND',true,0.8,5),('ML-LV6','SITE-LV01','PREDICTED_PLUME',false,0.6,6),
('ML-LV7','SITE-LV01','INTERVENTION_EQUIPMENT',true,1,7),('ML-LV8','SITE-LV01','WORKERS',false,1,8),
('ML-LV9','SITE-LV01','VEHICLES',false,1,9);

-- Operational activities, equipment, workers and vehicles
INSERT INTO construction_activities(id,site_id,zone_id,activity_type,activity_name,status,start_date,operating_start,operating_end,machinery,worker_count,vehicle_count,dust_controls,notes)
SELECT 'ACT-'||z.id,z.site_id,z.id,z.zone_type,z.name,'ACTIVE',current_date-40,'07:00','18:00',
 CASE WHEN z.zone_type='EXCAVATION' THEN 'Excavators and dumpers' WHEN z.zone_type='HAUL_ROAD' THEN 'Dump trucks and water tankers' ELSE 'Site loaders and handling equipment' END,
 20,8,'Targeted suppression; dry-first controls','Synthetic sample activity'
FROM zones z WHERE z.zone_type IN ('EXCAVATION','HAUL_ROAD','MATERIAL_HANDLING','PILING','CUTTING_DRILLING');
INSERT INTO equipment(id,site_id,zone_id,equipment_code,name,equipment_type,status,source_type) VALUES
('EQ-LV-MIST','SITE-LV01','Z-LV01','LV-MIST-01','Precision misting unit','MISTING_UNIT','AVAILABLE','SIMULATION'),
('EQ-LV-SWEEP','SITE-LV01','Z-LV04','LV-SWEEP-01','Vacuum road sweeper','VACUUM_SWEEPER','AVAILABLE','MANUAL'),
('EQ-LV-SMOG','SITE-LV01','Z-LV05','LV-SMOG-01','Anti-smog gun','ANTI_SMOG_GUN','AVAILABLE','MANUAL'),
('EQ-LV-CAP','SITE-LV01','Z-LV03','LV-CAP-01','Mobile air capture unit','AIR_CAPTURE_UNIT','AVAILABLE','MANUAL'),
('EQ-OR-MIST','SITE-ORR02','Z-OR01','OR-MIST-01','Precision misting unit','MISTING_UNIT','AVAILABLE','SIMULATION'),
('EQ-NS-SMOG','SITE-NS03','Z-NS05','NS-SMOG-01','Anti-smog gun','ANTI_SMOG_GUN','AVAILABLE','MANUAL');
INSERT INTO workers(id,site_id,worker_code,display_name,assigned_zone_id,status,anonymized,contractor)
SELECT 'WK-'||z.id||'-'||g.n,z.site_id,z.zone_code||'-WK-'||g.n,'Worker '||g.n,z.id,'ACTIVE',true,'Main Contractor'
FROM zones z CROSS JOIN generate_series(1,3) g(n)
WHERE z.zone_type IN ('EXCAVATION','HAUL_ROAD','WORKER_EXPOSURE','LOADING_UNLOADING','MATERIAL_HANDLING');
INSERT INTO vehicles(id,site_id,vehicle_code,vehicle_type,registration_number,assigned_zone_id,status,source_type)
SELECT 'VH-'||z.id||'-'||g.n,z.site_id,z.zone_code||'-VH-'||g.n,
 CASE WHEN g.n%2=0 THEN 'DUMP_TRUCK' ELSE 'WATER_TANKER' END,
 'DEMO-'||z.zone_code||'-'||g.n,z.id,'ACTIVE','SIMULATION'
FROM zones z CROSS JOIN generate_series(1,2) g(n)
WHERE z.zone_type IN ('HAUL_ROAD','LOADING_UNLOADING');

-- Sensor/device demo inventory with latest readings per zone and project water telemetry
DO $$
DECLARE z RECORD; m TEXT; d TEXT; n INT; v NUMERIC; u TEXT; i INT;
BEGIN
 FOR z IN SELECT * FROM zones LOOP
  FOREACH m IN ARRAY ARRAY['PM10','PM25','TEMPERATURE','HUMIDITY','SOIL_MOISTURE','WIND_SPEED','WIND_DIRECTION','RAIN','GAS','WORKER_PRESENCE','VEHICLE_DETECTION','VIBRATION','EQUIPMENT_STATE','NOISE','WATER_QUALITY_TURBIDITY'] LOOP
   d := 'DEV-'||z.id||'-'||m;
   INSERT INTO devices(id,site_id,zone_id,device_uid,name,device_type,source_type,scope,status,manufacturer,model,firmware,protocol,installed_at,last_seen,metadata)
   VALUES(d,z.site_id,z.id,d,m||' Sensor - '||z.name,
    CASE WHEN m IN ('PM10','PM25') THEN 'PM_SENSOR' WHEN m IN ('TEMPERATURE','HUMIDITY') THEN 'DHT_SENSOR'
    WHEN m='SOIL_MOISTURE' THEN 'SOIL_SENSOR' WHEN m IN ('WIND_SPEED','WIND_DIRECTION') THEN 'WIND_SENSOR'
    WHEN m='RAIN' THEN 'RAIN_SENSOR' WHEN m='WORKER_PRESENCE' THEN 'PRESENCE_SENSOR'
    WHEN m='VEHICLE_DETECTION' THEN 'VEHICLE_SENSOR' WHEN m='VIBRATION' THEN 'VIBRATION_SENSOR'
    WHEN m='EQUIPMENT_STATE' THEN 'EQUIPMENT_SENSOR' WHEN m='NOISE' THEN 'NOISE_SENSOR'
    WHEN m='WATER_QUALITY_TURBIDITY' THEN 'WATER_QUALITY_SENSOR' ELSE 'GAS_SENSOR' END,
    'SIMULATION','ZONE','ONLINE','AEROVA Demo','Demo sensor','demo-1.0','SIMULATOR',current_date-30,now(),
    jsonb_build_object('synthetic_demo',true,'metric',m));
   INSERT INTO device_metrics VALUES(d,m);
   SELECT unit INTO u FROM sensor_catalog WHERE metric_code=m;
   v := CASE m WHEN 'PM10' THEN CASE WHEN z.risk_level='HIGH' THEN 128 ELSE 82 END
    WHEN 'PM25' THEN CASE WHEN z.risk_level='HIGH' THEN 52 ELSE 31 END
    WHEN 'TEMPERATURE' THEN 31.5 WHEN 'HUMIDITY' THEN 48
    WHEN 'SOIL_MOISTURE' THEN CASE WHEN z.risk_level='HIGH' THEN 19 ELSE 34 END
    WHEN 'WIND_SPEED' THEN 12 WHEN 'WIND_DIRECTION' THEN 225 WHEN 'RAIN' THEN 0
    WHEN 'WORKER_PRESENCE' THEN 1 WHEN 'VEHICLE_DETECTION' THEN 1
    WHEN 'VIBRATION' THEN 0.12 WHEN 'EQUIPMENT_STATE' THEN 1
    WHEN 'NOISE' THEN 68 WHEN 'WATER_QUALITY_TURBIDITY' THEN 4.5 ELSE 3.2 END;
   INSERT INTO sensor_readings(site_id,zone_id,device_id,metric_code,value,unit,source_type,quality,observed_at,raw_payload)
   VALUES(z.site_id,z.id,d,m,v,u,'SIMULATION','VALID',now()-interval '1 minute',
    jsonb_build_object('synthetic_demo',true,'not_a_live_measurement',true));
   INSERT INTO device_connection_logs(device_id,event_type,status,message)
   VALUES(d,'SEED_STATUS','ONLINE','Synthetic demo device status; not a live connection');
  END LOOP;
  INSERT INTO zone_thresholds(id,zone_id,metric_code,warning_value,critical_value,unit,persistence_seconds,recovery_value)
  VALUES('TH-'||z.id||'-PM10',z.id,'PM10',100,150,'ug/m3',60,80),
        ('TH-'||z.id||'-PM25',z.id,'PM25',40,60,'ug/m3',60,32),
        ('TH-'||z.id||'-SOIL',z.id,'SOIL_MOISTURE',25,15,'percent',60,30);
  INSERT INTO risk_assessments(id,site_id,zone_id,risk_level,risk_score,source_type,explanation,confidence,input_snapshot)
  VALUES('RISK-'||z.id,z.site_id,z.id,z.risk_level,
   CASE z.risk_level WHEN 'HIGH' THEN 78 WHEN 'MODERATE' THEN 52 ELSE 20 END,
   'DERIVED','Synthetic rule-based demo risk; not a validated prediction',72,
   jsonb_build_object('synthetic_demo',true,'input_metrics',ARRAY['PM10','PM25','WIND_SPEED','SOIL_MOISTURE']));
  INSERT INTO predictions(id,site_id,zone_id,metric_code,horizon_minutes,predicted_value,unit,predicted_risk,confidence,model_version,input_snapshot)
  VALUES('PRED-'||z.id||'-15',z.site_id,z.id,'PM10',15,CASE WHEN z.risk_level='HIGH' THEN 140 ELSE 90 END,'ug/m3',z.risk_level,65,'demo-rule-v1','{"synthetic_demo":true}'::jsonb),
        ('PRED-'||z.id||'-30',z.site_id,z.id,'PM10',30,CASE WHEN z.risk_level='HIGH' THEN 145 ELSE 96 END,'ug/m3',z.risk_level,62,'demo-rule-v1','{"synthetic_demo":true}'::jsonb),
        ('PRED-'||z.id||'-60',z.site_id,z.id,'PM10',60,CASE WHEN z.risk_level='HIGH' THEN 152 ELSE 102 END,'ug/m3',z.risk_level,58,'demo-rule-v1','{"synthetic_demo":true}'::jsonb);
 END LOOP;
END $$;
INSERT INTO risk_factors(id,risk_assessment_id,factor_code,factor_value,contribution,explanation)
SELECT 'RF-'||ra.zone_id||'-'||f.code,ra.id,f.code,f.val,f.weight,f.explanation
FROM risk_assessments ra
CROSS JOIN (VALUES
 ('PM10','128 ug/m3',0.32,'Particulate concentration contributes to the zone risk score'),
 ('PM25','52 ug/m3',0.28,'Fine particulate concentration contributes to exposure risk'),
 ('WIND_SPEED','12 km/h',0.18,'Wind conditions influence dust transport'),
 ('SOIL_MOISTURE','19 percent',0.22,'Low surface moisture can increase dust resuspension')
) AS f(code,val,weight,explanation);
-- Tank telemetry per site (separate from zone devices)
INSERT INTO devices(id,site_id,device_uid,name,device_type,source_type,scope,status,manufacturer,model,protocol,last_seen,metadata) VALUES
('DEV-LV-TANK','SITE-LV01','BW-HYD-01-TANK-01','Tanker tank level sensor','TANK_LEVEL_SENSOR','SIMULATION','PROJECT','ONLINE','AEROVA Demo','Ultrasonic Tank Sensor','SIMULATOR',now(),'{"synthetic_demo":true}'),
('DEV-LV-FLOW','SITE-LV01','BW-HYD-01-FLOW-01','Tanker flow meter','WATER_FLOW_METER','SIMULATION','PROJECT','ONLINE','AEROVA Demo','Inline Flow Meter','SIMULATOR',now(),'{"synthetic_demo":true}'),
('DEV-OR-TANK','SITE-ORR02','BW-HYD-02-TANK-01','Tanker tank level sensor','TANK_LEVEL_SENSOR','SIMULATION','PROJECT','ONLINE','AEROVA Demo','Ultrasonic Tank Sensor','SIMULATOR',now(),'{"synthetic_demo":true}'),
('DEV-NS-TANK','SITE-NS03','NS-PUN-01-TANK-01','Tanker tank level sensor','TANK_LEVEL_SENSOR','SIMULATION','PROJECT','ONLINE','AEROVA Demo','Ultrasonic Tank Sensor','SIMULATOR',now(),'{"synthetic_demo":true}');
INSERT INTO device_metrics VALUES ('DEV-LV-TANK','TANK_LEVEL'),('DEV-LV-FLOW','WATER_FLOW'),('DEV-OR-TANK','TANK_LEVEL'),('DEV-NS-TANK','TANK_LEVEL');
INSERT INTO sensor_readings(site_id,device_id,metric_code,value,unit,source_type,observed_at,raw_payload) VALUES
('SITE-LV01','DEV-LV-TANK','TANK_LEVEL',76,'percent','SIMULATION',now(),'{"synthetic_demo":true}'),
('SITE-LV01','DEV-LV-FLOW','WATER_FLOW',18.5,'L/min','SIMULATION',now(),'{"synthetic_demo":true}'),
('SITE-ORR02','DEV-OR-TANK','TANK_LEVEL',48,'percent','SIMULATION',now(),'{"synthetic_demo":true}'),
('SITE-NS03','DEV-NS-TANK','TANK_LEVEL',61,'percent','SIMULATION',now(),'{"synthetic_demo":true}');

-- Sample alerts, recommendations and interventions, linked to site/zone/equipment
INSERT INTO alerts(id,site_id,zone_id,alert_type,severity,title,message,trigger_condition,measured_value,metric_code,recommended_response,source_type,status,created_at)
SELECT 'ALT-'||z.id,z.site_id,z.id,'HIGH_PM10',CASE WHEN z.risk_level='HIGH' THEN 'CRITICAL' ELSE 'WARNING' END,
 'Dust watch - '||z.name,'Synthetic demo alert; validate fresh readings before action.',
 'Synthetic seeded condition',CASE WHEN z.risk_level='HIGH' THEN 128 ELSE 82 END,'PM10',
 'Check activity, wind, soil moisture and active controls.','DERIVED','ACTIVE',now()-interval '10 minutes'
FROM zones z WHERE z.risk_level IN ('HIGH','MODERATE');
INSERT INTO intervention_recommendations(id,site_id,zone_id,source_activity,problem,recommended_action,reason,estimated_water_litres,expected_benefit,confidence,limitations,status)
SELECT 'REC-'||z.id,z.site_id,z.id,z.zone_type,'Dust risk in '||z.name,
 CASE z.zone_type WHEN 'HAUL_ROAD' THEN 'Vacuum sweeping or targeted misting'
 WHEN 'CUTTING_DRILLING' THEN 'Local source capture' WHEN 'STOCKPILE' THEN 'Cover or stabilize stockpile'
 ELSE 'Targeted misting / source suppression' END,
 'Synthetic recommendation. Check soil moisture, rain, tank and safety before dispatch.',
 350,'Improve dust control while avoiding unnecessary water',68,'Demonstration recommendation; not an executed action','OPEN'
FROM zones z WHERE z.risk_level IN ('HIGH','MODERATE');
INSERT INTO interventions(id,site_id,zone_id,recommendation_id,intervention_type,title,reason,status,control_mode,water_target_litres,created_at)
SELECT 'INT-'||z.id,z.site_id,z.id,'REC-'||z.id,
 CASE WHEN z.zone_type='HAUL_ROAD' THEN 'VACUUM_SWEEPING' ELSE 'TARGETED_MISTING' END,
 'Dust control - '||z.name,'Linked synthetic demo recommendation',
 CASE WHEN row_number() OVER(ORDER BY z.site_id,z.zone_code)%4=0 THEN 'COMPLETED' ELSE 'PENDING_APPROVAL' END,
 'MANUAL_APPROVAL',350,now()-interval '20 minutes'
FROM zones z WHERE z.risk_level IN ('HIGH','MODERATE');
INSERT INTO intervention_events(id,intervention_id,event_type,note)
SELECT 'INTE-'||id,id,'CREATED','Synthetic demonstration intervention record' FROM interventions;
INSERT INTO alerts(id,site_id,alert_type,severity,title,message,source_type,status)
VALUES ('ALT-PLATFORM-01',NULL,'PLATFORM_HEALTH','WARNING','Platform service status requires review',
 'Synthetic platform event example.','SIMULATION','ACTIVE');
INSERT INTO platform_service_health(id,service_code,service_name,status,latency_ms,details) VALUES
('HLTH-API','CORE_API','Core API service','OPERATIONAL',82,'{"synthetic_demo":true}'),
('HLTH-DB','DATABASE','PostgreSQL database','CONNECTED',12,'{"synthetic_demo":true}'),
('HLTH-WORK','BACKGROUND_JOBS','Background jobs / workers','NOT_CONFIGURED',NULL,'{"synthetic_demo":true}'),
('HLTH-MON','AVAILABILITY','Availability monitoring','NOT_CONFIGURED',NULL,'{"synthetic_demo":true}'),
('HLTH-ERR','ERROR_MONITORING','Platform error monitoring','NOT_CONFIGURED',NULL,'{"synthetic_demo":true}');

-- Reports and report sections: site reports are available to the project workspace.
INSERT INTO reports(id,site_id,organization_id,report_type,period_start,period_end,filters,status,generated_by,source_coverage,data_gaps)
SELECT 'RPT-'||s.id||'-'||r.kind,s.id,s.organization_id,r.kind,current_date-7,current_date-1,
 '{"zones":"all","source_types":["SIMULATION","MANUAL"]}'::jsonb,
 CASE WHEN r.kind='DAILY_SUMMARY' THEN 'READY' ELSE 'QUEUED' END,
 (SELECT user_id FROM site_memberships WHERE site_id=s.id AND role='SITE_MANAGER' ORDER BY user_id LIMIT 1),
 '{"synthetic_demo":true}'::jsonb,'["Synthetic demo data; not regulatory certification"]'::jsonb
FROM sites s CROSS JOIN (VALUES('DAILY_SUMMARY'),('WEEKLY_TRENDS'),('INTERVENTION_EFFECTIVENESS'),('COMPLIANCE_RECORDS'),('WATER_USAGE'),('DEVICE_HEALTH')) r(kind);
INSERT INTO report_sections(id,report_id,section_code,section_data)
SELECT 'RSEC-'||r.id||'-'||x.code,r.id,x.code,
 jsonb_build_object('synthetic_demo',true,'section',x.code)
FROM reports r CROSS JOIN (VALUES('AIR_QUALITY'),('ZONE_RISK'),('ALERTS'),('INTERVENTIONS'),('WATER_USAGE'),('DEVICE_HEALTH'),('DATA_GAPS'),('SERVICE_ACTIVITY')) x(code);

-- Notifications and organisation preferences
INSERT INTO notifications(id,user_id,site_id,notification_type,title,body,channel,delivery_status,sent_at)
VALUES
('NOT-ADM-01','USR-ADM01',NULL,'PLATFORM_EVENT','AEROVA platform overview updated','Synthetic demo platform summary is available.','IN_APP','DELIVERED',now()),
('NOT-SM-01','USR-SM01','SITE-LV01','SITE_ALERT','Dust watch - Excavation North','Review current zone readings and recommended response.','IN_APP','DELIVERED',now()),
('NOT-WD-01','USR-WD01','SITE-LV01','WATER_TASK_OFFER','Water task available','Open My Tasks to review the offered water task.','IN_APP','DELIVERED',now());
INSERT INTO contact_requests VALUES
('CR-001','Demo Contact','MetroBuild Projects','contact@metrobuild.demo','+91-9000000099','Commercial construction','Request an AEROVA demo','NEW',now()-interval '2 days');
INSERT INTO organization_settings(id,organization_id,setting_key,setting_value) VALUES
('SET-BW-01','ORG-BW01','notification_preferences','{"in_app":true,"email":false}'),
('SET-BW-02','ORG-BW01','default_map_layers','{"satellite":true,"zones":true,"sensors":true}'),
('SET-BW-03','ORG-BW01','report_preferences','{"timezone":"Asia/Kolkata","format":"PDF"}'),
('SET-NS-01','ORG-NS02','notification_preferences','{"in_app":true,"email":false}');
INSERT INTO audit_events(actor_user_id,organization_id,site_id,action,entity_type,entity_id,details)
VALUES
('USR-ADM01',NULL,NULL,'DEMO_SEED_CREATED','PLATFORM','AEROVA','{"synthetic_demo":true}'),
('USR-CM01','ORG-BW01','SITE-LV01','PROJECT_VIEWED','SITE','SITE-LV01','{"synthetic_demo":true}');

COMMIT;

-- ROLE-ORIENTED VALIDATION QUERIES
SET search_path TO aerova_website, public;
SELECT role,COUNT(*) AS users FROM users GROUP BY role ORDER BY role;
SELECT o.name,s.project_code,s.name,COUNT(DISTINCT z.id) AS zones
FROM organizations o JOIN sites s ON s.organization_id=o.id
LEFT JOIN zones z ON z.site_id=s.id GROUP BY o.name,s.id ORDER BY s.project_code;
SELECT s.project_code,
 COUNT(DISTINCT sm.user_id) FILTER(WHERE sm.role='SITE_MANAGER') AS site_managers,
 COUNT(DISTINCT ds.driver_user_id) AS assigned_drivers
FROM sites s LEFT JOIN site_memberships sm ON sm.site_id=s.id
LEFT JOIN driver_site_assignments ds ON ds.site_id=s.id
GROUP BY s.project_code ORDER BY s.project_code;
SELECT metric_code,COUNT(*) AS readings,COUNT(DISTINCT zone_id) AS zones_with_readings
FROM sensor_readings GROUP BY metric_code ORDER BY metric_code;
SELECT s.project_code,COUNT(DISTINCT d.id) AS devices,COUNT(DISTINCT a.id) AS alerts,
 COUNT(DISTINCT i.id) AS interventions,COUNT(DISTINCT m.id) AS media_items
FROM sites s LEFT JOIN devices d ON d.site_id=s.id
LEFT JOIN alerts a ON a.site_id=s.id LEFT JOIN interventions i ON i.site_id=s.id
LEFT JOIN site_media m ON m.site_id=s.id GROUP BY s.project_code ORDER BY s.project_code;
SELECT task_code,status,site_id,zone_id,assigned_driver_id,requested_litres,
 driver_reported_litres,sensor_verified_litres FROM water_tasks ORDER BY task_code;

-- IMPORTANT IMPLEMENTATION NOTES:
-- 1. IDs are short TEXT keys such as SITE-LV01, Z-LV01, USR-SM01 and DEV-SITE...
--    Generate unique prefixed IDs in the application; do not use UUID columns.
-- 2. User uploads are stored in site_media. Choose ONE storage route per file:
--    (a) PostgreSQL BYTEA in file_data, or (b) object storage via storage_key.
--    Metadata includes MIME type, size, checksum, dimensions, capture date, uploader and zone.
-- 3. No placeholder or fake image rows are seeded. site_layouts, site_media,
--    site_3d_assets and site_photo_annotations are ready for real user uploads.
-- 4. Admin overview/people/platform-health screens are backed by organizations, sites, users,
--    organization_memberships, site_memberships, devices, sensor_readings, platform_events,
--    platform_service_health, service_requests and business_transactions. Active-driver counts
--    should be computed from driver_profiles.availability, not shown as a standalone KPI.
-- 5. Customer Manager screens use site_memberships and site_manager_zone_assignments for
--    project-wise managers, driver_site_assignments/driver_profiles for drivers, and site-scoped
--    reports, alerts, interventions, water_resource_events and service_requests.
-- 6. Site Manager screens use zones, site_boundaries, site_media, site_3d_assets, devices,
--    sensor_readings, risk_assessments, risk_factors, predictions, zone_thresholds, alerts,
--    interventions, water_tasks, water_resource_events, equipment and reports.
-- 7. Water Driver mobile screens use driver_profiles, water_tasks, water_task_assignments
--    and water_task_events; status changes and task lifecycle updates must be persisted.
-- 8. Admin business analytics should aggregate organisations, projects, service requests,
--    provider performance, invoices/transactions, water usage, interventions, alerts,
--    devices, telemetry freshness and platform_service_health.
-- 9. The SCADA control path is represented by devices, equipment, control_commands,
--    control_command_events, interventions, alerts and audit_events. UI must show command
--    state/acknowledgement/result and must not present a requested command as executed.
-- 10. The sample telemetry, risks, tasks, alerts and service statuses are synthetic and use
--    SIMULATION/MANUAL/DERIVED provenance. Uploaded media tables are intentionally empty.
--    Do not label these records as live sensor measurements or regulatory certification.
