import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity, ArrowLeft, Bell, ChevronDown, ChevronUp, Download, Droplets, Eye, EyeOff,
  FileText, Gauge, Layers3, LogOut, Plus, Radio, Shield, X, Zap
} from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import SiteManagement from './SiteManagement.jsx';
import { AuthImage } from './SiteViewer.jsx';
import { SiteWaterOperations } from './RoleDashboards.jsx';
import { colorForZone, SENSOR_TYPE_LEGEND } from './zoneColors.js';
import './CustomerProjectTwin.css';

const API = import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? 'http://localhost:8000' : '');
const EMPTY_LIST = [];
const ThreeScene = lazy(() => import('./SiteScene.jsx'));

const LEFT_TOOLS = [
  ['overview', 'Overview', Gauge],
  ['monitoring', 'Monitoring', Activity],
  ['management', 'Site Management', Layers3],
  ['interventions', 'Interventions', Zap],
  ['resources', 'Resources', Droplets],
  ['reports', 'Reports', FileText],
];

export default function CustomerProjectTwin({
  token,
  user,
  site,
  sites,
  onSelectSite,
  onSiteUpdated,
  onExit,
  onLogout,
}) {
  const [activeTool, setActiveTool] = useState(null);
  const [panelsHidden, setPanelsHidden] = useState(false);
  const [bottomOpen, setBottomOpen] = useState(false);
  const [bottomTab, setBottomTab] = useState('readings');
  const [alertsOpen, setAlertsOpen] = useState(false);

  // 3D viewport state
  const [sceneData, setSceneData] = useState(null);
  const [versions, setVersions] = useState([]);
  const [boundaries, setBoundaries] = useState([]);
  const [selectedZoneId, setSelectedZoneId] = useState('ALL');
  const [selectedDeviceId, setSelectedDeviceId] = useState(null);
  const [selectedIntervention, setSelectedIntervention] = useState(null);
  const [hoveredDevice, setHoveredDevice] = useState(null);
  const [cameraMode, setCameraMode] = useState('AERIAL');
  const [showBoundaries, setShowBoundaries] = useState(true);
  const [showSensors, setShowSensors] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [heatmapLayer, setHeatmapLayer] = useState('COMBINED');
  const [showWind, setShowWind] = useState(true);
  const [legendOpen, setLegendOpen] = useState(false);
  const [lightboxPhoto, setLightboxPhoto] = useState(null);
  const [sceneRefreshKey, setSceneRefreshKey] = useState(0);

  // Database-driven project records
  const [range, setRange] = useState('All');
  const [sourceFilter, setSourceFilter] = useState('ALL');
  const [overview, setOverview] = useState(null);
  const [telemetry, setTelemetry] = useState([]);
  const [devices, setDevices] = useState([]);
  const [riskData, setRiskData] = useState(null);
  const [alerts, setAlerts] = useState([]);
  const [interventions, setInterventions] = useState([]);
  const [operations, setOperations] = useState(null);
  const [reports, setReports] = useState([]);
  const [wokwiStatus, setWokwiStatus] = useState(null);
  const [aiInsights, setAiInsights] = useState(null);
  const [whyRec, setWhyRec] = useState(null);
  const [expandedRiskZoneId, setExpandedRiskZoneId] = useState(null);
  const [wokwiRawInput, setWokwiRawInput] = useState('');
  const [reportType, setReportType] = useState('DAILY');
  const [showCreateIntervention, setShowCreateIntervention] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const siteId = site?.id;

  const loadWorkspaceData = useCallback(async () => {
    if (!token || !siteId) return;
    const headers = { Authorization: `Bearer ${token}` };
    const ovParams = new URLSearchParams({ range });
    if (sourceFilter !== 'ALL') ovParams.set('source', sourceFilter);
    const telParams = new URLSearchParams({ limit: '500', range });
    if (sourceFilter !== 'ALL') telParams.set('source_type', sourceFilter);

    try {
      const [
        sceneRes,
        verRes,
        bndRes,
        ovRes,
        telRes,
        devRes,
        riskRes,
        alertRes,
        intRes,
        opRes,
        repRes,
        wokRes,
        aiRes,
      ] = await Promise.all([
        fetch(`${API}/api/v1/sites/${siteId}/3d-scene-data`, { headers }),
        fetch(`${API}/api/v1/sites/${siteId}/reconstructions`, { headers }),
        fetch(`${API}/api/v1/sites/${siteId}/zone-boundaries`, { headers }),
        fetch(`${API}/api/v1/sites/${siteId}/overview?${ovParams}`, { headers }),
        fetch(`${API}/api/v1/sites/${siteId}/telemetry?${telParams}`, { headers }),
        fetch(`${API}/api/v1/sites/${siteId}/devices`, { headers }),
        fetch(`${API}/api/v1/sites/${siteId}/risk`, { headers }),
        fetch(`${API}/api/v1/sites/${siteId}/alerts`, { headers }),
        fetch(`${API}/api/v1/sites/${siteId}/interventions`, { headers }),
        fetch(`${API}/api/v1/sites/${siteId}/operations`, { headers }),
        fetch(`${API}/api/v1/sites/${siteId}/reports`, { headers }),
        fetch(`${API}/api/v1/sites/${siteId}/wokwi/status`, { headers }),
        fetch(`${API}/api/v1/sites/${siteId}/ai-insights`, { headers }),
      ]);

      if (sceneRes.ok) setSceneData(await sceneRes.json());
      if (verRes.ok) setVersions(await verRes.json());
      if (bndRes.ok) setBoundaries(await bndRes.json());
      if (ovRes.ok) setOverview(await ovRes.json());
      if (telRes.ok) {
        const t = await telRes.json();
        setTelemetry(t.items || []);
      }
      if (devRes.ok) setDevices(await devRes.json());
      if (riskRes.ok) setRiskData(await riskRes.json());
      if (alertRes.ok) setAlerts(await alertRes.json());
      if (intRes.ok) setInterventions(await intRes.json());
      if (opRes.ok) setOperations(await opRes.json());
      if (repRes.ok) setReports(await repRes.json());
      if (wokRes.ok) setWokwiStatus(await wokRes.json());
      if (aiRes.ok) setAiInsights(await aiRes.json());
      setError('');
    } catch (e) {
      setError(e.message || 'Unable to load project workspace data.');
    }
  }, [token, siteId, range, sourceFilter]);

  useEffect(() => {
    loadWorkspaceData();
    const timer = setInterval(loadWorkspaceData, 15000);
    return () => clearInterval(timer);
  }, [loadWorkspaceData, sceneRefreshKey]);

  async function applyAiRecommendation(rec) {
    try {
      const zMap = aiInsights?.dust_risk_map?.zones?.find(z => z.zone_id === rec.zone_id);
      const res = await fetch(`${API}/api/v1/sites/${siteId}/ai-insights/apply`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          zone_id: rec.zone_id,
          action_code: rec.selected_action.code,
          title: `${rec.selected_action.title} — ${rec.zone_code}`,
          reason: `${rec.primary_contributor}; Wind ${rec.wind_condition}; Lowest-resource option saving ${rec.projected_savings_vs_sitewide.water_litres} L vs site-wide watering.`,
          water_litres: rec.selected_action.water_litres,
          before_readings: { pm10_ugm3: zMap?.pm10 ?? null, pm25_ugm3: zMap?.pm25 ?? null },
        }),
      });
      if (!res.ok) throw new Error((await res.json()).detail || 'Could not queue AI intervention');
      setNotice(`AI action queued for ${rec.zone_code}: ${rec.selected_action.title}`);
      setSceneRefreshKey(k => k + 1);
    } catch (e) {
      setError(e.message);
    }
  }

  async function evaluateInterventionOutcome(id) {
    try {
      const res = await fetch(`${API}/api/v1/interventions/${id}/evaluate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error((await res.json()).detail || 'Evaluation failed');
      const out = await res.json();
      setNotice(`Evaluated: ${out.outcome} — ${out.outcome_notes}`);
      setSceneRefreshKey(k => k + 1);
    } catch (e) {
      setError(e.message);
    }
  }

  async function pushWokwiSerialJson(e) {
    e.preventDefault();
    try {
      const parsed = JSON.parse(wokwiRawInput);
      const res = await fetch(`${API}/api/v1/wokwi/ingest?site_id=${encodeURIComponent(siteId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed),
      });
      if (!res.ok) throw new Error('Wokwi ingest failed');
      const out = await res.json();
      setWokwiRawInput('');
      setNotice(`Wokwi telemetry synced (${out.persisted} metrics updated; ${out.skipped_physical?.length || 0} physical-protected).`);
      setSceneRefreshKey(k => k + 1);
    } catch (err) {
      setError(err.message || 'Invalid JSON from Wokwi Serial Monitor');
    }
  }

  const zones = useMemo(() => sceneData?.zones || EMPTY_LIST, [sceneData]);
  const sceneDevices = useMemo(() => sceneData?.devices || EMPTY_LIST, [sceneData]);
  const publishedVersions = useMemo(() => versions.filter(v => v.model_url), [versions]);
  const selectedZoneObj = zones.find(z => z.id === selectedZoneId) || null;
  const selectedZoneOv = overview?.zones?.find(z => z.id === selectedZoneId) || null;
  const selectedDeviceObj = sceneDevices.find(d => d.id === selectedDeviceId) || devices.find(d => d.id === selectedDeviceId) || null;
  const activeAlerts = alerts.filter(a => a.status === 'ACTIVE');

  function formatPrimaryReading(device) {
    const m = device?.latest_metrics || {};
    const pairs = [
      ['pm25_ug_m3', 'PM2.5', 'µg/m³'],
      ['pm10_ug_m3', 'PM10', 'µg/m³'],
      ['temperature_c', 'Temperature', '°C'],
      ['humidity_pct', 'Humidity', '%'],
      ['wind_speed_kmh', 'Wind speed', 'km/h'],
      ['soil_moisture_pct', 'Soil moisture', '%'],
      ['gas_ppm', 'Gas', 'ppm'],
      ['tank_level_pct', 'Tank level', '%'],
      ['water_flow_lpm', 'Water flow', 'L/min'],
      ['vibration_g', 'Vibration', 'g'],
      ['noise_db', 'Noise', 'dB'],
    ];
    for (const [k, label, unit] of pairs) {
      if (m[k] != null) return `${label}: ${m[k]} ${unit}`;
    }
    const first = Object.keys(m)[0];
    return first ? `${first.replaceAll('_', ' ')}: ${String(m[first])}` : 'No live reading';
  }

  async function handleAlertAction(alertId, action) {
    try {
      const res = await fetch(`${API}/api/v1/alerts/${alertId}/${action}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (!res.ok) throw new Error('Could not update alert');
      setNotice(`Alert ${action === 'resolve' ? 'resolved' : 'acknowledged'}.`);
      setSceneRefreshKey(k => k + 1);
    } catch (e) {
      setError(e.message);
    }
  }

  async function handleInterventionAction(id, action) {
    try {
      const res = await fetch(`${API}/api/v1/interventions/${id}/${action}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: '{}',
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.detail || `Unable to ${action} intervention`);
      setNotice(`Intervention ${action === 'approve' ? 'approved' : 'executed'}.`);
      setSceneRefreshKey(k => k + 1);
    } catch (e) {
      setError(e.message);
    }
  }

  async function submitIntervention(e) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    try {
      const res = await fetch(`${API}/api/v1/sites/${siteId}/interventions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          site_id: siteId,
          zone_id: fd.get('zone_id') || null,
          intervention_type: fd.get('intervention_type'),
          rationale: fd.get('rationale'),
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.detail || 'Unable to create intervention');
      setShowCreateIntervention(false);
      setNotice('Intervention draft created.');
      setSceneRefreshKey(k => k + 1);
    } catch (e) {
      setError(e.message);
    }
  }

  async function downloadReport() {
    try {
      const res = await fetch(`${API}/api/v1/sites/${siteId}/reports`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ report_type: reportType, range, source: sourceFilter }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.detail || 'Unable to generate report');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `aerova-${reportType.toLowerCase()}-${site?.project_code || 'report'}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice('Report downloaded.');
      setSceneRefreshKey(k => k + 1);
    } catch (e) {
      setError(e.message);
    }
  }

  // Latest readings per metric from telemetry for Monitoring & Bottom Panel
  const latestMetricsList = useMemo(() => {
    const defs = [
      ['PM10', ['pm10_ug_m3'], 'µg/m³'],
      ['PM2.5', ['pm25_ug_m3'], 'µg/m³'],
      ['Temperature', ['temperature_c'], '°C'],
      ['Humidity', ['humidity_pct'], '%'],
      ['Wind speed', ['wind_speed_kmh'], 'km/h'],
      ['Soil moisture', ['soil_moisture_pct'], '%'],
      ['Tank level', ['tank_level_pct'], '%'],
      ['Water flow', ['water_flow_lpm'], 'L/min'],
      ['Gas', ['gas_ppm', 'gas_raw_pct'], 'ppm'],
      ['Vibration', ['vibration_g', 'vibration_mm_s'], 'g'],
      ['Noise', ['noise_db'], 'dB'],
      ['Rain', ['rain_detected', 'rain_mm_h'], ''],
    ];
    return defs.map(([label, keys, unit]) => {
      for (let i = telemetry.length - 1; i >= 0; i--) {
        const ev = telemetry[i];
        const k = keys.find(key => ev.metrics?.[key] != null || ev.states?.[key] != null);
        if (k) {
          const val = ev.metrics?.[k] ?? ev.states?.[k];
          return {
            label,
            value: typeof val === 'boolean' ? (val ? 'Detected' : 'Clear') : String(val),
            unit,
            source: ev.source_type,
            time: ev.received_at_utc,
          };
        }
      }
      return { label, value: null, unit, source: 'NO DATA', time: null };
    });
  }, [telemetry]);

  const k = overview?.kpis || {};
  const showRightContext = !panelsHidden && Boolean(selectedZoneObj || selectedDeviceObj || selectedIntervention);

  return (
    <div className="twin-root">
      {/* Central Full-Screen 3D Construction Site */}
      <div className="twin-canvas-host">
        {sceneData ? (
          <Suspense fallback={<div className="site-viewer-empty">Loading 3D construction site…</div>}>
            <ThreeScene
              layout={sceneData.layout}
              aerialPhotos={sceneData.aerial_photos || EMPTY_LIST}
              zones={zones}
              devices={sceneDevices}
              versions={publishedVersions}
              boundaries={boundaries}
              token={token}
              selectedZone={selectedZoneId}
              selectedDeviceId={selectedDeviceId}
              cameraMode={cameraMode}
              showBoundaries={showBoundaries}
              showSensors={showSensors}
              showLabels={showLabels}
              dustRiskData={aiInsights?.dust_risk_map}
              showHeatmap={showHeatmap}
              heatmapLayer={heatmapLayer}
              showWind={showWind}
              onSelectZone={zid => {
                setSelectedDeviceId(null);
                setSelectedIntervention(null);
                setSelectedZoneId(zid);
              }}
              onSelectDevice={did => {
                setSelectedIntervention(null);
                setSelectedDeviceId(did);
                const dev = sceneDevices.find(d => d.id === did);
                if (dev?.zone_id) setSelectedZoneId(dev.zone_id);
              }}
              onHoverDevice={setHoveredDevice}
            />
          </Suspense>
        ) : (
          <div className="site-viewer-empty" style={{ height: '100%' }}>
            Loading 3D digital twin for {site?.name}…
          </div>
        )}

        {/* Hover Sensor Tooltip */}
        {hoveredDevice?.device && (
          <div
            role="tooltip"
            style={{
              position: 'fixed',
              left: Math.min(window.innerWidth - 290, Math.max(16, hoveredDevice.x + 14)),
              top: Math.max(72, hoveredDevice.y - 16),
              zIndex: 45,
              pointerEvents: 'none',
              minWidth: 215,
              maxWidth: 280,
              padding: '10px 12px',
              borderRadius: 8,
              background: '#173d39f2',
              color: '#fff',
              boxShadow: '0 8px 24px rgba(0,0,0,0.25)',
              fontSize: 12,
              lineHeight: 1.45,
            }}
          >
            <div style={{ fontWeight: 800, fontSize: 13 }}>{hoveredDevice.device.name}</div>
            <div style={{ color: '#b7d6c8', fontSize: 11, marginBottom: 4 }}>
              {hoveredDevice.device.device_type} · {hoveredDevice.device.device_uid}
            </div>
            <div>
              Zone: <b>{zones.find(z => z.id === hoveredDevice.device.zone_id)?.zone_code || 'Unassigned'}</b>
              {zones.find(z => z.id === hoveredDevice.device.zone_id)?.name ? ` – ${zones.find(z => z.id === hoveredDevice.device.zone_id).name}` : ''}
            </div>
            <div>
              Live Reading: <b>{formatPrimaryReading(hoveredDevice.device)}</b>
            </div>
          </div>
        )}
      </div>

      {/* A. Top Bar */}
      <header className="twin-topbar">
        {onExit ? (
          <button type="button" className="twin-back-btn" onClick={onExit}>
            <ArrowLeft size={15} /> Projects
          </button>
        ) : (
          <button type="button" className="twin-back-btn" onClick={onLogout}>
            <LogOut size={15} /> Sign out
          </button>
        )}

        <div className="twin-project-meta">
          <select
            className="twin-project-select"
            value={site?.id || ''}
            aria-label="Switch project"
            onChange={e => {
              const next = sites.find(s => s.id === e.target.value);
              if (next) {
                setSelectedZoneId('ALL');
                setSelectedDeviceId(null);
                setSelectedIntervention(null);
                onSelectSite(next);
              }
            }}
          >
            {sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <span className="twin-code-pill" title="Project ID (Immutable)">{site?.project_code}</span>
          <span className="twin-meta-text">{[site?.city, site?.state].filter(Boolean).join(', ') || site?.address || 'Location not set'}</span>
          <span className="twin-code-pill" style={{ background: '#e7f2ec' }}>
            {site?.status || 'ACTIVE'}{site?.phase ? ` · ${site.phase}` : ''}
          </span>
        </div>

        <div className="twin-topbar-actions">
          <button type="button" className="twin-icon-btn" onClick={() => setAlertsOpen(!alertsOpen)} title="Project alerts">
            <Bell size={16} />
            <span>Alerts</span>
            {activeAlerts.length > 0 && <i className="twin-badge">{activeAlerts.length}</i>}
          </button>
          <button type="button" className="twin-icon-btn" onClick={() => setPanelsHidden(!panelsHidden)} title="Toggle workspace panels">
            {panelsHidden ? <Eye size={16} /> : <EyeOff size={16} />}
            <span>{panelsHidden ? 'Show UI' : 'Focus 3D'}</span>
          </button>
        </div>
      </header>

      {/* Toast / Error */}
      {(notice || error) && (
        <div className="toast" style={{ top: 72, zIndex: 55 }}>
          <span>{error || notice}</span>
          <button type="button" onClick={() => { setNotice(''); setError(''); }}><X size={14} /></button>
        </div>
      )}

      {/* Floating 3D View Controls */}
      {!panelsHidden && (
        <>
          <div className="twin-3d-controls">
            <button type="button" className={cameraMode === 'AERIAL' ? 'on' : ''} onClick={() => setCameraMode('AERIAL')}>Aerial 3D</button>
            <button type="button" className={cameraMode === 'TOP' ? 'on' : ''} onClick={() => setCameraMode('TOP')}>Top Plan</button>
            <button type="button" className={cameraMode === 'GROUND' ? 'on' : ''} onClick={() => setCameraMode('GROUND')}>Ground</button>
            <select value={selectedZoneId} onChange={e => { setSelectedDeviceId(null); setSelectedZoneId(e.target.value); }}>
              <option value="ALL">All zones ({zones.length})</option>
              {zones.map(z => <option key={z.id} value={z.id}>{z.zone_code} · {z.name}</option>)}
            </select>
            <button type="button" className={showBoundaries ? 'on' : ''} onClick={() => setShowBoundaries(v => !v)}>Boundaries</button>
            <button type="button" className={showSensors ? 'on' : ''} onClick={() => setShowSensors(v => !v)}>Sensors</button>
            <button type="button" className={showLabels ? 'on' : ''} onClick={() => setShowLabels(v => !v)}>Labels</button>
            <button type="button" className={showHeatmap ? 'on' : ''} onClick={() => setShowHeatmap(v => !v)}>Dust Heatmap</button>
            <button type="button" className={showWind ? 'on' : ''} onClick={() => setShowWind(v => !v)}>Wind</button>
          </div>

          <div className="twin-color-legend">
            {legendOpen && (
              <div className="twin-legend-list">
                <span><i style={{ backgroundColor: '#22c55e' }} />Low Dust Risk</span>
                <span><i style={{ backgroundColor: '#eab308' }} />Moderate Dust Risk</span>
                <span><i style={{ backgroundColor: '#f97316' }} />High Dust Risk</span>
                <span><i style={{ backgroundColor: '#ef4444' }} />Critical Dust Risk</span>
                {SENSOR_TYPE_LEGEND.map(item => (
                  <span key={item.key}><i style={{ backgroundColor: item.color }} />{item.label}</span>
                ))}
              </div>
            )}
            <button type="button" className="twin-legend-toggle" onClick={() => setLegendOpen(v => !v)} title="Show color legend">
              <Layers3 size={14} />
              <span>{legendOpen ? 'Hide Legend' : 'Legend'}</span>
            </button>
          </div>

          {/* Floating AI Environmental Alert + Resource Optimisation Card */}
          {aiInsights?.recommendations?.length > 0 && !activeTool && (
            <aside
              style={{
                position: 'fixed',
                right: showRightContext ? 396 : 16,
                top: 76,
                zIndex: 28,
                width: 310,
                background: 'rgba(255, 255, 255, 0.96)',
                border: '1px solid #d5e0db',
                borderLeft: '4px solid #f97316',
                borderRadius: 12,
                padding: '12px 14px',
                boxShadow: '0 10px 28px rgba(15, 35, 28, 0.14)',
                fontSize: 12.5,
              }}
            >
              {(() => {
                const topRec = aiInsights.recommendations[0];
                return (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <b style={{ color: '#9a3412', fontSize: 12 }}>AI ENVIRONMENTAL ALERT · {topRec.zone_code}</b>
                      <span className="twin-code-pill">{topRec.risk_level}</span>
                    </div>
                    <div style={{ fontWeight: 700, marginBottom: 4 }}>{topRec.zone_name}</div>
                    <div style={{ color: '#465f56', display: 'grid', gap: 2, marginBottom: 8 }}>
                      <span>Contributor: <b>{topRec.primary_contributor}</b></span>
                      <span>Wind: <b>{topRec.wind_condition}</b> · Predicted: <b>{topRec.trend}</b> ({topRec.predicted_risk})</span>
                      <span>Recommended: <b>{topRec.selected_action.title}</b></span>
                      <span style={{ color: '#166534' }}>
                        Saves <b>{topRec.projected_savings_vs_sitewide.water_litres} L</b> water vs site-wide spraying
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button type="button" className="role-primary" style={{ padding: '5px 10px', fontSize: 12 }} onClick={() => applyAiRecommendation(topRec)}>
                        {user?.role === 'CUSTOMER_MANAGER' ? 'Approve & Queue' : 'Request Approval'}
                      </button>
                      <button type="button" className="role-secondary" style={{ padding: '5px 10px', fontSize: 12 }} onClick={() => setWhyRec(topRec)}>
                        Why this intervention?
                      </button>
                    </div>
                    {aiInsights.impact_summary && (
                      <div style={{ marginTop: 8, paddingTop: 7, borderTop: '1px solid #e5ece8', fontSize: 11.5, color: '#475569' }}>
                        Measured saved: <b>{aiInsights.impact_summary.measured_water_saved_litres} L</b> · Projected: <b>{aiInsights.impact_summary.projected_water_saved_litres} L</b>
                      </div>
                    )}
                  </>
                );
              })()}
            </aside>
          )}
        </>
      )}

      {/* B. Left Floating Icon Toolbar */}
      {!panelsHidden && (
        <nav className="twin-left-rail" aria-label="Project tools">
          {LEFT_TOOLS.map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              data-tip={label}
              aria-label={label}
              className={`twin-rail-btn ${activeTool === id ? 'active' : ''}`}
              onClick={() => setActiveTool(curr => (curr === id ? null : id))}
            >
              <Icon size={20} />
            </button>
          ))}
        </nav>
      )}

      {/* B2. Left Expandable Panel */}
      {!panelsHidden && activeTool && (
        <aside className={`twin-left-drawer ${activeTool === 'management' ? 'wide' : ''}`}>
          <div className="twin-drawer-head">
            <h2>{LEFT_TOOLS.find(t => t[0] === activeTool)?.[1]}</h2>
            <button type="button" className="twin-icon-btn" onClick={() => setActiveTool(null)}><X size={16} /></button>
          </div>

          <div className="twin-drawer-body">
            {activeTool === 'overview' && (
              <>
                <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
                  <select className="role-select" value={range} onChange={e => setRange(e.target.value)}>
                    <option value="All">All persisted data</option>
                    <option value="Today">Today</option>
                    <option value="24 hours">24 hours</option>
                    <option value="7 days">7 days</option>
                    <option value="30 days">30 days</option>
                  </select>
                  <select className="role-select" value={sourceFilter} onChange={e => setSourceFilter(e.target.value)}>
                    <option value="ALL">All sources</option>
                    <option value="PHYSICAL">Physical</option>
                    <option value="SIMULATION">Simulation</option>
                  </select>
                </div>

                <div className="twin-kpi-grid">
                  <div className="twin-kpi">
                    <small>PM2.5</small>
                    <b>{k.pm25 != null ? `${Number(k.pm25).toFixed(1)} µg/m³` : 'No data'}</b>
                    <span>{k.pm25_source_type || 'No reading'}</span>
                  </div>
                  <div className="twin-kpi">
                    <small>PM10</small>
                    <b>{k.pm10 != null ? `${Number(k.pm10).toFixed(1)} µg/m³` : 'No data'}</b>
                    <span>{k.pm10_source_type || 'No reading'}</span>
                  </div>
                  <div className="twin-kpi">
                    <small>Site Dust Risk</small>
                    <b>{k.risk_level || 'UNKNOWN'}</b>
                    <span>{overview?.data_quality || 'Rule-based'}</span>
                  </div>
                  <div className="twin-kpi">
                    <small>Active Alerts</small>
                    <b>{k.active_alerts ?? activeAlerts.length}</b>
                    <span>{devices.length} registered devices</span>
                  </div>
                </div>

                <h3 style={{ fontSize: 13, fontWeight: 800, margin: '8px 0' }}>Dust Concentration Trend</h3>
                {overview?.series?.length ? (
                  <div style={{ width: '100%', height: 170, marginBottom: 14 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={overview.series}>
                        <CartesianGrid stroke="#ece9e2" strokeDasharray="3 3" />
                        <XAxis dataKey="time" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Area dataKey="pm10" name="PM10" stroke="#ff6845" fill="#ff684522" />
                        <Area dataKey="pm25" name="PM2.5" stroke="#17645f" fill="#17645f22" />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <p className="role-muted">No dust trend series stored for this filter.</p>
                )}

                <h3 style={{ fontSize: 13, fontWeight: 800, margin: '10px 0 8px' }}>Site Zones ({zones.length})</h3>
                <div className="twin-card-list">
                  {zones.map(z => {
                    const zOv = overview?.zones?.find(item => item.id === z.id);
                    return (
                      <div
                        key={z.id}
                        className="twin-item-card"
                        style={{ cursor: 'pointer', borderLeft: `4px solid ${colorForZone(z.zone_code)}` }}
                        onClick={() => { setSelectedDeviceId(null); setSelectedZoneId(z.id); }}
                      >
                        <header>
                          <b>{z.zone_code} · {z.name}</b>
                          <span className="twin-code-pill">{zOv?.risk?.level || z.risk_level || 'UNKNOWN'}</span>
                        </header>
                        <small style={{ color: '#6b7b74' }}>
                          {z.zone_type} · {z.photo_count} photo(s) · PM10: {zOv?.latest?.metrics?.pm10_ug_m3 ?? 'No data'}
                        </small>
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {activeTool === 'monitoring' && (
              <>
                <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
                  <select className="role-select" value={range} onChange={e => setRange(e.target.value)}>
                    <option value="All">All persisted readings</option>
                    <option value="Today">Today</option>
                    <option value="24 hours">24 hours</option>
                    <option value="7 days">7 days</option>
                    <option value="30 days">30 days</option>
                  </select>
                  <select className="role-select" value={sourceFilter} onChange={e => setSourceFilter(e.target.value)}>
                    <option value="ALL">All sources</option>
                    <option value="PHYSICAL">Physical</option>
                    <option value="SIMULATION">Simulation</option>
                  </select>
                </div>

                <div className="twin-kpi-grid">
                  {latestMetricsList.map(m => (
                    <div key={m.label} className="twin-kpi">
                      <small>{m.label}</small>
                      <b>{m.value != null ? `${m.value} ${m.unit}` : 'No data'}</b>
                      <span>{m.source}{m.time ? ` · ${new Date(m.time).toLocaleString()}` : ''}</span>
                    </div>
                  ))}
                </div>

                {wokwiStatus && (
                  <div className="twin-item-card" style={{ marginBottom: 14 }}>
                    <header>
                      <b>Wokwi Simulation Bridge (#{wokwiStatus.project_id})</b>
                      <span className="twin-code-pill">{wokwiStatus.connection_status}</span>
                    </header>
                    <small style={{ color: '#6b7b74', display: 'block', marginTop: 4 }}>
                      {wokwiStatus.stream_live
                        ? `Live stream active · Device ${wokwiStatus.device_id} · Last sync ${new Date(wokwiStatus.last_received_at).toLocaleTimeString()}`
                        : wokwiStatus.last_received_at
                          ? `Stream stopped · Last received ${new Date(wokwiStatus.last_received_at).toLocaleString()} (showing last DB values, not live)`
                          : 'Simulation stopped / waiting for ESP32 HTTP telemetry push (never overwrites real PHYSICAL readings)'}
                    </small>
                    {!!wokwiStatus.sensors?.length && (
                      <div style={{ display: 'grid', gap: 6, marginTop: 10 }}>
                        {wokwiStatus.sensors.slice(0, 8).map(ws => (
                          <div key={ws.wokwi_key} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, borderTop: '1px solid #e6ece9', paddingTop: 4 }}>
                            <span>{ws.label} ({ws.device_uid || ws.wokwi_key})</span>
                            <span>
                              <b>{ws.current_value != null ? `${ws.current_value} ${ws.unit}` : 'No data'}</b>{' '}
                              <small style={{ color: '#6b7b74' }}>[{ws.active_source}]</small>
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    <form onSubmit={pushWokwiSerialJson} style={{ marginTop: 10, display: 'grid', gap: 6 }}>
                      <small style={{ color: '#475569' }}>
                        Endpoint: <code>{`${API}/api/telemetry?site_id=${siteId}`}</code> · Paste live Wokwi Serial JSON to sync:
                      </small>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input
                          type="text"
                          value={wokwiRawInput}
                          onChange={e => setWokwiRawInput(e.target.value)}
                          placeholder='{"device_id":"DG-NODE-01","zone":"excavation","pm10_ugm3":142,...}'
                          style={{ flex: 1, fontSize: 12, padding: '6px 8px', borderRadius: 6, border: '1px solid #cbd5e1' }}
                        />
                        <button type="submit" className="role-primary" style={{ padding: '6px 10px', fontSize: 12 }}>Sync</button>
                      </div>
                    </form>
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '10px 0 8px' }}>
                  <h3 style={{ fontSize: 13, fontWeight: 800, margin: 0 }}>Risk &amp; Prediction Analysis</h3>
                  {aiInsights?.ai_provider?.provider && (
                    <span style={{ fontSize: 11, color: aiInsights.ai_provider.status === 'CONNECTED' ? '#166534' : '#9a3412', fontWeight: 700 }} title={aiInsights.ai_provider.message || ''}>
                      AI: {aiInsights.ai_provider.provider} · {aiInsights.ai_provider.status === 'CONNECTED' ? 'Live' : 'Unavailable'}
                    </span>
                  )}
                </div>
                <div className="twin-card-list" style={{ marginBottom: 14 }}>
                  {(aiInsights?.dust_risk_map?.zones || []).map(zm => {
                    const pred = aiInsights?.predictions?.find(p => p.zone_id === zm.zone_id);
                    const rec = aiInsights?.recommendations?.find(r => r.zone_id === zm.zone_id);
                    const az = pred?.ai_summary;
                    const riskColors = { LOW: '#16a34a', MODERATE: '#ca8a04', HIGH: '#ea580c', CRITICAL: '#dc2626', UNKNOWN: '#64748b' };
                    const riskColor = riskColors[zm.combined_level] || '#64748b';
                    const isStale = zm.freshness !== 'LIVE';
                    const reasonText = az?.reason || (isStale ? 'Current readings are stale or unavailable for reliable assessment.' : rec?.primary_contributor || 'Dust levels within normal site thresholds.');
                    const predText = az?.prediction_text || (pred?.predicted_pm10 != null ? `Dust levels are ${pred.trend.toLowerCase()} (Predicted PM10: ${pred.predicted_pm10} µg/m³).` : 'Insufficient trend data.');
                    const actionText = az?.recommended_action || rec?.selected_action?.title || 'Continue routine monitoring.';
                    const isExpanded = expandedRiskZoneId === zm.zone_id;
                    return (
                      <div key={zm.zone_id} className="twin-item-card" style={{ padding: '10px 12px', borderLeft: `4px solid ${riskColor}` }}>
                        <header>
                          <b>{zm.zone_name}</b>
                          <span className="twin-code-pill" style={{ background: riskColor, color: '#fff' }}>{zm.combined_level}</span>
                        </header>
                        <div style={{ display: 'grid', gap: 4, marginTop: 6, fontSize: 12.5, color: '#334155' }}>
                          <div><span style={{ color: '#64748b' }}>Risk Reason:</span> {reasonText}</div>
                          <div><span style={{ color: '#64748b' }}>Predicted Trend:</span> {predText}</div>
                          <div><span style={{ color: '#64748b' }}>Recommended Action:</span> <b>{actionText}</b></div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 2 }}>
                            <small style={{ color: '#64748b' }}>Last Updated: {zm.observed_at ? new Date(zm.observed_at).toLocaleString() : 'Not available'}</small>
                            <button type="button" className="role-link" style={{ fontSize: 12, padding: 0 }} onClick={() => setExpandedRiskZoneId(isExpanded ? null : zm.zone_id)}>
                              {isExpanded ? 'Hide explanation' : 'Why this risk?'}
                            </button>
                          </div>
                        </div>
                        {isExpanded && (
                          <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 12, color: '#475569', display: 'grid', gap: 3 }}>
                            {(az?.explanation_bullets?.length ? az.explanation_bullets : [
                              `Measured PM10: ${zm.pm10 != null ? `${zm.pm10} µg/m³` : 'Unavailable'} · PM2.5: ${zm.pm25 != null ? `${zm.pm25} µg/m³` : 'Unavailable'}`,
                              `Wind condition: ${aiInsights?.dust_risk_map?.wind?.speed_kmh != null ? `${aiInsights.dust_risk_map.wind.speed_kmh} km/h` : 'Unavailable'}`,
                              `Selected ${actionText} as the lowest-resource effective option.`,
                            ]).map((b, i) => <li key={i}>{b}</li>)}
                          </ul>
                        )}
                      </div>
                    );
                  })}
                  {!(aiInsights?.dust_risk_map?.zones || []).length && <p className="role-muted">No zone risk data recorded.</p>}
                </div>

                <h3 style={{ fontSize: 13, fontWeight: 800, margin: '10px 0 8px' }}>Registered Devices ({devices.length})</h3>
                <div className="twin-card-list">
                  {devices.map(d => (
                    <div
                      key={d.id}
                      className="twin-item-card"
                      style={{ cursor: 'pointer' }}
                      onClick={() => { setSelectedDeviceId(d.id); if (d.zone_id) setSelectedZoneId(d.zone_id); }}
                    >
                      <header>
                        <b>{d.name} ({d.device_uid})</b>
                        <span className="twin-code-pill">{d.status}</span>
                      </header>
                      <small style={{ color: '#6b7b74' }}>
                        {d.device_type} · {d.source_type}
                        {d.last_seen_at ? ` · Last seen ${new Date(d.last_seen_at).toLocaleString()}` : ' · Never reported'}
                      </small>
                    </div>
                  ))}
                  {!devices.length && <p className="role-muted">No devices registered for this project.</p>}
                </div>
              </>
            )}

            {activeTool === 'management' && (
              <SiteManagement
                site={site}
                zones={zones}
                devices={devices}
                token={token}
                user={user}
                onSiteUpdated={updated => {
                  onSiteUpdated?.(updated);
                  setSceneRefreshKey(k => k + 1);
                }}
                onSiteDataChanged={() => setSceneRefreshKey(k => k + 1)}
              />
            )}

            {activeTool === 'interventions' && (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                  <span className="twin-meta-text">{interventions.length} persisted intervention(s)</span>
                  <button type="button" className="button button-primary" onClick={() => setShowCreateIntervention(true)}>
                    <Plus size={15} /> Draft intervention
                  </button>
                </div>
                <div className="twin-card-list">
                  {interventions.map(item => (
                    <article
                      key={item.id}
                      className="twin-item-card"
                      style={{ cursor: 'pointer' }}
                      onClick={() => { setSelectedDeviceId(null); setSelectedIntervention(item); }}
                    >
                      <header>
                        <b>{item.title || item.intervention_type}</b>
                        <span className="twin-code-pill">{item.status}</span>
                      </header>
                      <p style={{ margin: '4px 0 8px', fontSize: 13, color: '#465f56' }}>{item.reason && !item.reason.toLowerCase().includes('synthetic') ? item.reason : 'Dust control intervention based on site zone monitoring'}</p>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <small style={{ color: '#788680' }}>
                          {item.zone_name || 'Project-wide'} · {item.created_at ? new Date(item.created_at).toLocaleDateString() : ''}
                        </small>
                        <div style={{ display: 'flex', gap: 6 }} onClick={e => e.stopPropagation()}>
                          {user?.role === 'CUSTOMER_MANAGER' && ['DRAFT', 'PENDING_APPROVAL'].includes(item.status) && (
                            <button type="button" className="role-primary" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => handleInterventionAction(item.id, 'approve')}>
                              Approve
                            </button>
                          )}
                          {item.status === 'APPROVED' && (
                            <button type="button" className="role-secondary" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => handleInterventionAction(item.id, 'execute')}>
                              Execute
                            </button>
                          )}
                          {['EXECUTING', 'IN_PROGRESS', 'COMPLETED'].includes(item.status) && !item.outcome && (
                            <button type="button" className="role-secondary" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => evaluateInterventionOutcome(item.id)}>
                              Evaluate outcome
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  ))}
                  {!interventions.length && <p className="role-muted">No interventions recorded for this project.</p>}
                </div>
              </>
            )}

            {activeTool === 'resources' && (
              <div style={{ display: 'grid', gap: 16 }}>
                <SiteWaterOperations token={token} site={site} user={user} />

                <div>
                  <h3 style={{ fontSize: 14, fontWeight: 800, margin: '0 0 8px' }}>
                    Equipment ({operations?.equipment?.length || 0})
                  </h3>
                  <div className="twin-card-list">
                    {(operations?.equipment || []).map(eq => (
                      <div key={eq.id} className="twin-item-card">
                        <header>
                          <b>{eq.name}</b>
                          <span className="twin-code-pill">{eq.status}</span>
                        </header>
                        <small style={{ color: '#6b7b74' }}>
                          {eq.equipment_type || 'Equipment'} · {eq.zone_name || 'Project-wide'} · {eq.source_type || 'MANUAL'}
                        </small>
                      </div>
                    ))}
                    {!operations?.equipment?.length && <p className="role-muted">No equipment records for this project.</p>}
                  </div>
                </div>

                <div>
                  <h3 style={{ fontSize: 14, fontWeight: 800, margin: '0 0 8px' }}>
                    Water Resource Events ({operations?.resources?.length || 0})
                  </h3>
                  <div className="twin-card-list">
                    {(operations?.resources || []).map(res => (
                      <div key={res.id} className="twin-item-card">
                        <header>
                          <b>{res.event_type} · {res.quantity_litres} L</b>
                          <span className="twin-code-pill">{res.verification_source || 'RECORDED'}</span>
                        </header>
                        <small style={{ color: '#6b7b74' }}>
                          {res.zone_name || 'Project-wide'} · {res.occurred_at ? new Date(res.occurred_at).toLocaleString() : ''}
                        </small>
                      </div>
                    ))}
                    {!operations?.resources?.length && <p className="role-muted">No water resource events recorded.</p>}
                  </div>
                </div>
              </div>
            )}

            {activeTool === 'reports' && (
              <>
                <div className="twin-item-card" style={{ marginBottom: 14 }}>
                  <h3 style={{ margin: '0 0 10px', fontSize: 14 }}>Generate Operational Report</h3>
                  <div style={{ display: 'grid', gap: 10 }}>
                    <label style={{ fontSize: 12, fontWeight: 700 }}>
                      Report Type
                      <select className="role-select" style={{ width: '100%', marginTop: 4 }} value={reportType} onChange={e => setReportType(e.target.value)}>
                        <option value="DAILY">Daily summary</option>
                        <option value="WEEKLY">Weekly report</option>
                        <option value="MONTHLY">Monthly report</option>
                      </select>
                    </label>
                    <button type="button" className="button button-primary" onClick={downloadReport}>
                      <Download size={15} /> Download CSV report
                    </button>
                  </div>
                </div>

                <h3 style={{ fontSize: 13, fontWeight: 800, margin: '0 0 8px' }}>Report History ({reports.length})</h3>
                <div className="twin-card-list">
                  {reports.map(r => (
                    <div key={r.id} className="twin-item-card">
                      <header>
                        <b>{r.report_type} Report</b>
                        <span className="twin-code-pill">{r.status || 'GENERATED'}</span>
                      </header>
                      <small style={{ color: '#6b7b74' }}>
                        {r.created_at ? new Date(r.created_at).toLocaleString() : '—'}
                      </small>
                    </div>
                  ))}
                  {!reports.length && <p className="role-muted">No reports generated yet.</p>}
                </div>
              </>
            )}
          </div>
        </aside>
      )}

      {/* C. Right-Side Contextual Inspector */}
      {showRightContext && (
        <aside className="twin-right-drawer">
          <div className="twin-drawer-head">
            <h2>
              {selectedDeviceObj ? 'Sensor & Device' : selectedIntervention ? 'Intervention' : 'Zone Inspector'}
            </h2>
            <button
              type="button"
              className="twin-icon-btn"
              onClick={() => { setSelectedDeviceId(null); setSelectedIntervention(null); setSelectedZoneId('ALL'); }}
            >
              <X size={16} />
            </button>
          </div>

          <div className="twin-drawer-body">
            {selectedDeviceObj && (
              <div className="twin-card-list">
                <div className="twin-item-card">
                  <header>
                    <b>{selectedDeviceObj.name}</b>
                    <span className="twin-code-pill">{selectedDeviceObj.status}</span>
                  </header>
                  <small style={{ color: '#6b7b74', display: 'block', marginBottom: 8 }}>
                    {selectedDeviceObj.device_uid} · {selectedDeviceObj.device_type} · {selectedDeviceObj.source_type}
                  </small>
                  <div style={{ display: 'grid', gap: 6, fontSize: 13 }}>
                    <div>Zone: <b>{zones.find(z => z.id === selectedDeviceObj.zone_id)?.name || 'Unassigned'}</b></div>
                    <div>Last seen: <b>{selectedDeviceObj.last_seen_at ? new Date(selectedDeviceObj.last_seen_at).toLocaleString() : 'No data'}</b></div>
                    <div>Calibration due: <b>{selectedDeviceObj.calibration_due || 'Not set'}</b></div>
                  </div>
                </div>

                <div className="twin-item-card">
                  <b style={{ display: 'block', marginBottom: 6, fontSize: 13 }}>Latest Live Metrics</b>
                  {Object.keys(selectedDeviceObj.latest_metrics || {}).length ? (
                    <div style={{ display: 'grid', gap: 5, fontSize: 13 }}>
                      {Object.entries(selectedDeviceObj.latest_metrics).map(([mk, mv]) => (
                        <div key={mk} style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span style={{ color: '#60726b' }}>{mk.replaceAll('_', ' ')}</span>
                          <b>{String(mv)}</b>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="role-muted" style={{ margin: 0 }}>No live readings recorded for this device.</p>
                  )}
                </div>

                <button type="button" className="button button-outline" onClick={() => setActiveTool('monitoring')}>
                  <Radio size={15} /> View full monitoring history
                </button>
              </div>
            )}

            {!selectedDeviceObj && selectedIntervention && (
              <div className="twin-card-list">
                <div className="twin-item-card">
                  <header>
                    <b>{selectedIntervention.title || selectedIntervention.intervention_type}</b>
                    <span className="twin-code-pill">{selectedIntervention.status}</span>
                  </header>
                  <p style={{ fontSize: 13, color: '#465f56' }}>{selectedIntervention.reason || selectedIntervention.rationale}</p>
                  <div style={{ display: 'grid', gap: 6, fontSize: 12, color: '#6b7b74' }}>
                    <div>Zone: <b>{selectedIntervention.zone_name || 'Project-wide'}</b></div>
                    <div>Water Target: <b>{selectedIntervention.water_target_litres ?? '—'} L</b></div>
                    <div>Water Used: <b>{selectedIntervention.water_used_litres ?? '—'} L</b></div>
                  </div>
                </div>
              </div>
            )}

            {!selectedDeviceObj && !selectedIntervention && selectedZoneObj && (
              <div className="twin-card-list">
                <div className="twin-item-card" style={{ borderLeft: `4px solid ${colorForZone(selectedZoneObj.zone_code)}` }}>
                  <header>
                    <b>{selectedZoneObj.zone_code} · {selectedZoneObj.name}</b>
                    <span className="twin-code-pill">{selectedZoneOv?.risk?.level || selectedZoneObj.risk_level || 'UNKNOWN'}</span>
                  </header>
                  <small style={{ color: '#6b7b74', display: 'block', marginBottom: 8 }}>
                    {selectedZoneObj.zone_type} · {site?.phase || 'Active stage'}
                  </small>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 13 }}>
                    <div><small style={{ color: '#788680', display: 'block' }}>PM2.5</small><b>{selectedZoneOv?.latest?.metrics?.pm25_ug_m3 != null ? `${selectedZoneOv.latest.metrics.pm25_ug_m3} µg/m³` : 'No data'}</b></div>
                    <div><small style={{ color: '#788680', display: 'block' }}>PM10</small><b>{selectedZoneOv?.latest?.metrics?.pm10_ug_m3 != null ? `${selectedZoneOv.latest.metrics.pm10_ug_m3} µg/m³` : 'No data'}</b></div>
                    <div><small style={{ color: '#788680', display: 'block' }}>Devices</small><b>{sceneDevices.filter(d => d.zone_id === selectedZoneObj.id).length}</b></div>
                    <div><small style={{ color: '#788680', display: 'block' }}>Photos</small><b>{selectedZoneObj.photo_count}</b></div>
                  </div>
                </div>

                {selectedZoneObj.photos?.length > 0 ? (
                  <div className="twin-item-card">
                    <b style={{ display: 'block', marginBottom: 8, fontSize: 13 }}>Zone Photographs</b>
                    <div className="zone-photo-strip">
                      {selectedZoneObj.photos.map(photo => (
                        <div key={photo.id} className="zone-photo-card" onClick={() => setLightboxPhoto(photo)}>
                          <AuthImage url={photo.download_url} token={token} alt={photo.title} className="zone-photo-thumb" />
                          <small>{photo.title || photo.file_name}</small>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="twin-item-card">
                    <p className="role-muted" style={{ margin: 0 }}>No photographs uploaded for {selectedZoneObj.zone_code} yet.</p>
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
      )}

      {/* D. Collapsible Bottom Panel */}
      {!panelsHidden && (
        <section className="twin-bottom-dock">
          <div className="twin-bottom-bar" onClick={() => setBottomOpen(v => !v)}>
            <b>Live Monitoring &amp; Activity</b>
            <div className="twin-bottom-pills">
              <span>PM2.5: {k.pm25 != null ? `${Number(k.pm25).toFixed(1)} µg/m³` : 'No data'}</span>
              <span>PM10: {k.pm10 != null ? `${Number(k.pm10).toFixed(1)} µg/m³` : 'No data'}</span>
              <span>Alerts: {activeAlerts.length} active</span>
              <span>Interventions: {interventions.length}</span>
              <span>Water Tasks: {operations?.tasks?.length || 0}</span>
            </div>
            {bottomOpen ? <ChevronDown size={17} /> : <ChevronUp size={17} />}
          </div>

          {bottomOpen && (
            <div className="twin-bottom-body">
              <div className="twin-bottom-tabs">
                <button type="button" className={bottomTab === 'readings' ? 'on' : ''} onClick={() => setBottomTab('readings')}>Live Readings</button>
                <button type="button" className={bottomTab === 'alerts' ? 'on' : ''} onClick={() => setBottomTab('alerts')}>Alerts ({activeAlerts.length})</button>
                <button type="button" className={bottomTab === 'interventions' ? 'on' : ''} onClick={() => setBottomTab('interventions')}>Interventions ({interventions.length})</button>
                <button type="button" className={bottomTab === 'resources' ? 'on' : ''} onClick={() => setBottomTab('resources')}>Resources &amp; Equipment</button>
              </div>

              <div className="twin-bottom-content">
                {bottomTab === 'readings' && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))', gap: 8 }}>
                    {latestMetricsList.filter(m => m.value != null).map(m => (
                      <div key={m.label} className="twin-item-card" style={{ padding: 9 }}>
                        <small style={{ color: '#6e7e77', fontWeight: 700 }}>{m.label}</small>
                        <b style={{ display: 'block', fontSize: 16 }}>{m.value} {m.unit}</b>
                      </div>
                    ))}
                    {!latestMetricsList.some(m => m.value != null) && <p className="role-muted">No live sensor readings stored for this project.</p>}
                  </div>
                )}

                {bottomTab === 'alerts' && (
                  <div style={{ display: 'grid', gap: 8 }}>
                    {alerts.map(a => (
                      <div key={a.id} className="twin-item-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px' }}>
                        <div>
                          <b>{a.title}</b>
                          <small style={{ display: 'block', color: '#6b7b74' }}>{a.severity} · {a.status} · {new Date(a.created_at).toLocaleString()}</small>
                        </div>
                        <div style={{ display: 'flex', gap: 6 }}>
                          {a.status === 'ACTIVE' && <button type="button" className="role-secondary" onClick={() => handleAlertAction(a.id, 'acknowledge')}>Acknowledge</button>}
                          {a.status !== 'RESOLVED' && <button type="button" className="role-primary" onClick={() => handleAlertAction(a.id, 'resolve')}>Resolve</button>}
                        </div>
                      </div>
                    ))}
                    {!alerts.length && <p className="role-muted">No alerts recorded for this project.</p>}
                  </div>
                )}

                {bottomTab === 'interventions' && (
                  <div style={{ display: 'grid', gap: 8 }}>
                    {interventions.map(i => (
                      <div key={i.id} className="twin-item-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px' }}>
                        <div>
                          <b>{i.title || i.intervention_type}</b>
                          <small style={{ display: 'block', color: '#6b7b74' }}>{i.zone_name || 'Project-wide'} · {i.reason}</small>
                        </div>
                        <span className="twin-code-pill">{i.status}</span>
                      </div>
                    ))}
                    {!interventions.length && <p className="role-muted">No interventions recorded.</p>}
                  </div>
                )}

                {bottomTab === 'resources' && (
                  <div style={{ display: 'grid', gap: 8 }}>
                    {(operations?.equipment || []).map(eq => (
                      <div key={eq.id} className="twin-item-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px' }}>
                        <b>{eq.name} ({eq.equipment_type})</b>
                        <span className="twin-code-pill">{eq.status}</span>
                      </div>
                    ))}
                    {!(operations?.equipment?.length || operations?.tasks?.length) && <p className="role-muted">No resource or equipment records found.</p>}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Alerts Modal */}
      {alertsOpen && (
        <div className="dialog-overlay" onClick={() => setAlertsOpen(false)}>
          <section className="dialog" style={{ maxWidth: 540 }} onClick={e => e.stopPropagation()}>
            <header>
              <div><small>PROJECT ALERTS</small><h2>{site?.name} ({activeAlerts.length} active)</h2></div>
              <button type="button" onClick={() => setAlertsOpen(false)}><X size={18} /></button>
            </header>
            <div style={{ maxHeight: '60vh', overflowY: 'auto', display: 'grid', gap: 8 }}>
              {alerts.map(a => (
                <div key={a.id} className="twin-item-card">
                  <header>
                    <b>{a.title}</b>
                    <span className="twin-code-pill">{a.status}</span>
                  </header>
                  <small style={{ color: '#6b7b74', display: 'block', marginBottom: 8 }}>
                    {a.severity} · {new Date(a.created_at).toLocaleString()}
                  </small>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {a.status === 'ACTIVE' && <button type="button" className="role-secondary" onClick={() => handleAlertAction(a.id, 'acknowledge')}>Acknowledge</button>}
                    {a.status !== 'RESOLVED' && <button type="button" className="role-primary" onClick={() => handleAlertAction(a.id, 'resolve')}>Resolve</button>}
                  </div>
                </div>
              ))}
              {!alerts.length && <p className="role-muted">No alerts recorded for this project.</p>}
            </div>
          </section>
        </div>
      )}

      {/* Create Intervention Modal */}
      {showCreateIntervention && (
        <div className="dialog-overlay" onClick={() => setShowCreateIntervention(false)}>
          <section className="dialog" onClick={e => e.stopPropagation()}>
            <header>
              <div><small>INTERVENTION WORKFLOW</small><h2>Draft intervention</h2></div>
              <button type="button" onClick={() => setShowCreateIntervention(false)}><X size={18} /></button>
            </header>
            <form onSubmit={submitIntervention}>
              <label>Target zone
                <select name="zone_id" defaultValue="">
                  <option value="">Project-wide</option>
                  {zones.map(z => <option key={z.id} value={z.id}>{z.zone_code} · {z.name}</option>)}
                </select>
              </label>
              <label>Intervention type
                <select name="intervention_type">
                  <option>Targeted tanker misting</option>
                  <option>Dry-first vacuum sweeping</option>
                  <option>Surface mulch &amp; binding</option>
                  <option>Wheel wash station activation</option>
                </select>
              </label>
              <label>Rationale
                <textarea name="rationale" required minLength={5} rows={3} placeholder="Describe observed conditions and operational rationale…" />
              </label>
              <div className="safety-box">
                <Shield size={16} />
                <span>Local safety interlocks remain authoritative.</span>
              </div>
              <footer>
                <button type="button" className="button button-outline" onClick={() => setShowCreateIntervention(false)}>Cancel</button>
                <button type="submit" className="button button-primary">Save draft</button>
              </footer>
            </form>
          </section>
        </div>
      )}

      {/* AI Decision Explanation Modal */}
      {whyRec && (
        <div className="dialog-overlay" onClick={() => setWhyRec(null)}>
          <section className="dialog" style={{ maxWidth: 660 }} onClick={e => e.stopPropagation()}>
            <header>
              <div>
                <small>AI RESOURCE OPTIMISATION · {whyRec.zone_code}</small>
                <h2>Why this intervention? ({whyRec.selected_action.title})</h2>
              </div>
              <button type="button" onClick={() => setWhyRec(null)}><X size={18} /></button>
            </header>
            <div style={{ display: 'grid', gap: 10, fontSize: 13 }}>
              <div><b>Problem detected:</b> {whyRec.primary_contributor} in {whyRec.zone_name} ({whyRec.risk_level} risk).</div>
              <div><b>Wind &amp; trend:</b> Wind {whyRec.wind_condition}; 30-min prediction is <b>{whyRec.trend}</b> ({whyRec.predicted_risk}) with <b>{Math.round(whyRec.confidence * 100)}%</b> confidence.</div>
              {!!whyRec.uncertainties?.length && (
                <div style={{ color: '#9a3412' }}><b>Uncertainties:</b> {whyRec.uncertainties.join(', ')}</div>
              )}
              <div>
                <b>Alternatives evaluated (Lowest-Resource Selection):</b>
                <div style={{ display: 'grid', gap: 6, marginTop: 6 }}>
                  {whyRec.alternatives_evaluated.map(alt => (
                    <div
                      key={alt.code}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        padding: '6px 10px',
                        borderRadius: 8,
                        border: alt.code === whyRec.selected_action.code ? '2px solid #166534' : '1px solid #e2e8f0',
                        background: alt.code === whyRec.selected_action.code ? '#f0fdf4' : '#fff',
                      }}
                    >
                      <span>
                        <b>{alt.title}</b> {!alt.feasible && <small style={{ color: '#b91c1c' }}>({alt.infeasible_reason})</small>}
                      </span>
                      <span style={{ color: '#475569' }}>
                        {alt.water_litres} L · {alt.energy_kwh} kWh · {alt.fuel_litres} L fuel · ₹{alt.cost_inr} · -{alt.expected_pm10_reduction_pct}% PM10
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <footer>
              <button type="button" className="button button-outline" onClick={() => setWhyRec(null)}>Close</button>
              <button type="button" className="button button-primary" onClick={() => { applyAiRecommendation(whyRec); setWhyRec(null); }}>
                {user?.role === 'CUSTOMER_MANAGER' ? 'Approve & Queue' : 'Request Approval'}
              </button>
            </footer>
          </section>
        </div>
      )}

      {/* Photo Lightbox */}
      {lightboxPhoto && (
        <div className="dialog-overlay" onClick={() => setLightboxPhoto(null)}>
          <div className="dialog" style={{ maxWidth: 720 }} onClick={e => e.stopPropagation()}>
            <header>
              <div><small>{lightboxPhoto.media_type}</small><h2>{lightboxPhoto.title || lightboxPhoto.file_name}</h2></div>
              <button type="button" onClick={() => setLightboxPhoto(null)}><X size={18} /></button>
            </header>
            <AuthImage url={lightboxPhoto.download_url} token={token} alt={lightboxPhoto.title} className="lightbox-img" />
          </div>
        </div>
      )}
    </div>
  );
}
