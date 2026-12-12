import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera, Check, Crosshair, Layers3, MapPin, Pencil, Plus, Radio, Shield, Trash2, Upload, X
} from 'lucide-react';
import { AuthImage } from './SiteViewer.jsx';
import { colorForZone } from './zoneColors.js';

const API = import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? 'http://localhost:8000' : '');
const TODAY = new Date().toISOString().slice(0, 10);

function SubPanel({ title, kicker, action, children }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          {kicker && <small>{kicker}</small>}
          <h2>{title}</h2>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export default function SiteManagement({
  site,
  zones = [],
  devices = [],
  token,
  user,
  onSiteUpdated,
  onSiteDataChanged,
}) {
  const [subtab, setSubtab] = useState('details');
  const isCustomerManager = user?.role === 'CUSTOMER_MANAGER';

  return (
    <div className="site-management-root">
      <div className="subtabs" role="tablist" aria-label="Site management sections">
        <button type="button" className={subtab === 'details' ? 'on' : ''} onClick={() => setSubtab('details')}>Site Details</button>
        <button type="button" className={subtab === 'zones' ? 'on' : ''} onClick={() => setSubtab('zones')}>Zones</button>
        <button type="button" className={subtab === 'photos' ? 'on' : ''} onClick={() => setSubtab('photos')}>Photo Updates</button>
        <button type="button" className={subtab === 'devices' ? 'on' : ''} onClick={() => setSubtab('devices')}>Devices &amp; Sensors</button>
      </div>

      {subtab === 'details' && (
        <SiteDetailsSubtab
          site={site}
          token={token}
          canEdit={isCustomerManager}
          onSiteUpdated={onSiteUpdated}
        />
      )}

      {subtab === 'zones' && (
        <ZonesSubtab
          site={site}
          zones={zones}
          devices={devices}
          token={token}
          canEdit={isCustomerManager}
          onChanged={onSiteDataChanged}
        />
      )}

      {subtab === 'photos' && (
        <PhotoUpdatesSubtab
          site={site}
          zones={zones}
          token={token}
          user={user}
          onChanged={onSiteDataChanged}
        />
      )}

      {subtab === 'devices' && (
        <DevicesSubtab
          site={site}
          zones={zones}
          devices={devices}
          token={token}
          canEdit={isCustomerManager}
          onChanged={onSiteDataChanged}
        />
      )}
    </div>
  );
}

/* ==================== A. SITE DETAILS ==================== */
function SiteDetailsSubtab({ site, token, canEdit, onSiteUpdated }) {
  const [draft, setDraft] = useState({});
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!site) return;
    const pm25 = site.thresholds?.pm25_ug_m3?.[0] || {};
    const pm10 = site.thresholds?.pm10_ug_m3?.[0] || {};
    setDraft({
      name: site.name || '',
      project_type: site.project_type || '',
      status: site.status || 'ACTIVE',
      phase: site.phase || '',
      description: site.description || '',
      address: site.address || '',
      city: site.city || '',
      state: site.state || '',
      country: site.country || 'India',
      latitude: site.latitude ?? '',
      longitude: site.longitude ?? '',
      area_acres: site.area_acres ?? '',
      built_up_area_sqft: site.built_up_area_sqft ?? '',
      start_date: site.start_date || '',
      expected_end_date: site.expected_end_date || '',
      operating_start: site.operating_start ? String(site.operating_start).slice(0, 5) : '',
      operating_end: site.operating_end ? String(site.operating_end).slice(0, 5) : '',
      timezone: site.timezone || 'Asia/Kolkata',
      nearby_receptors: site.nearby_receptors || '',
      pm25_warning: pm25.warning_value ?? '',
      pm25_critical: pm25.critical_value ?? '',
      pm10_warning: pm10.warning_value ?? '',
      pm10_critical: pm10.critical_value ?? '',
    });
    setMsg('');
    setErr('');
  }, [site]);

  async function saveDetails(e) {
    e.preventDefault();
    if (!canEdit || !site?.id) return;
    setSaving(true);
    setMsg('');
    setErr('');
    try {
      const payload = {
        name: draft.name.trim(),
        project_type: draft.project_type || null,
        status: draft.status,
        phase: draft.phase || null,
        description: draft.description || null,
        address: draft.address || null,
        city: draft.city || null,
        state: draft.state || null,
        country: draft.country || 'India',
        latitude: draft.latitude !== '' ? Number(draft.latitude) : null,
        longitude: draft.longitude !== '' ? Number(draft.longitude) : null,
        area_acres: draft.area_acres !== '' ? Number(draft.area_acres) : null,
        built_up_area_sqft: draft.built_up_area_sqft !== '' ? Number(draft.built_up_area_sqft) : null,
        start_date: draft.start_date || null,
        expected_end_date: draft.expected_end_date || null,
        operating_start: draft.operating_start || null,
        operating_end: draft.operating_end || null,
        timezone: draft.timezone || 'Asia/Kolkata',
        nearby_receptors: draft.nearby_receptors || null,
        thresholds: {
          pm25_warning: draft.pm25_warning !== '' ? Number(draft.pm25_warning) : null,
          pm25_critical: draft.pm25_critical !== '' ? Number(draft.pm25_critical) : null,
          pm10_warning: draft.pm10_warning !== '' ? Number(draft.pm10_warning) : null,
          pm10_critical: draft.pm10_critical !== '' ? Number(draft.pm10_critical) : null,
        },
      };
      const res = await fetch(`${API}/api/v1/sites/${site.id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Unable to save site details');
      onSiteUpdated?.(data);
      setMsg('Site details saved.');
    } catch (error) {
      setErr(error.message || 'Unable to save site details');
    } finally {
      setSaving(false);
    }
  }

  const field = (label, key, type = 'text', extra = {}) => (
    <label key={key} className={extra.wide ? 'wide' : ''}>
      <span>{label}</span>
      {canEdit ? (
        type === 'textarea' ? (
          <textarea
            rows={2}
            value={draft[key] ?? ''}
            onChange={e => setDraft(d => ({ ...d, [key]: e.target.value }))}
            {...extra.props}
          />
        ) : type === 'select' ? (
          <select value={draft[key] ?? ''} onChange={e => setDraft(d => ({ ...d, [key]: e.target.value }))}>
            {extra.options.map(opt => <option key={opt} value={opt}>{opt}</option>)}
          </select>
        ) : (
          <input
            type={type}
            value={draft[key] ?? ''}
            onChange={e => setDraft(d => ({ ...d, [key]: e.target.value }))}
            {...extra.props}
          />
        )
      ) : (
        <div className="readonly-field-val">{draft[key] !== '' && draft[key] != null ? String(draft[key]) : 'Not set'}</div>
      )}
    </label>
  );

  return (
    <SubPanel title="Site Details" kicker={canEdit ? 'CUSTOMER MANAGER · EDITABLE' : 'SITE MANAGER · VIEW ONLY'}>
      {!canEdit && (
        <div className="role-readonly-banner">
          <Shield size={16} />
          <span>View-only mode. Only the Customer Manager can modify site details and project configuration.</span>
        </div>
      )}

      {/* Immutable Unique Identifiers */}
      <div className="immutable-id-strip">
        <div>
          <small>PROJECT ID (IMMUTABLE)</small>
          <b>{site?.project_code || '—'}</b>
        </div>
        <div>
          <small>SITE UUID (IMMUTABLE)</small>
          <b>{site?.id || '—'}</b>
        </div>
        <div>
          <small>ORGANIZATION ID (IMMUTABLE)</small>
          <b>{site?.organization_id || '—'}</b>
        </div>
      </div>

      <form className="site-mgmt-form" onSubmit={saveDetails}>
        <div className="form-grid">
          {field('Project name', 'name', 'text', { props: { required: true } })}
          {field('Project type', 'project_type', 'select', { options: ['', 'Infrastructure', 'Residential', 'Commercial', 'Road', 'Industrial', 'Other'] })}
          {field('Lifecycle status', 'status', 'select', { options: ['ACTIVE', 'DRAFT', 'ON_HOLD', 'COMPLETED', 'ARCHIVED'] })}
          {field('Construction phase', 'phase', 'text', { props: { placeholder: 'e.g. Excavation & substructure' } })}
          {field('Description', 'description', 'textarea', { wide: true })}
          {field('Street address', 'address', 'text', { wide: true })}
          {field('City', 'city')}
          {field('State', 'state')}
          {field('Country', 'country')}
          {field('Timezone', 'timezone')}
          {field('Latitude', 'latitude', 'number', { props: { step: 'any', min: -90, max: 90 } })}
          {field('Longitude', 'longitude', 'number', { props: { step: 'any', min: -180, max: 180 } })}
          {field('Site area (acres)', 'area_acres', 'number', { props: { step: 'any', min: 0.01 } })}
          {field('Built-up area (sq ft)', 'built_up_area_sqft', 'number', { props: { step: 'any', min: 1 } })}
          {field('Start date', 'start_date', 'date')}
          {field('Expected end date', 'expected_end_date', 'date')}
          {field('Operating start', 'operating_start', 'time')}
          {field('Operating end', 'operating_end', 'time')}
          {field('Nearby sensitive receptors', 'nearby_receptors', 'text', { wide: true, props: { placeholder: 'Schools, residences, hospitals nearby' } })}
          {field('PM2.5 warning (µg/m³)', 'pm25_warning', 'number', { props: { step: 'any', min: 0 } })}
          {field('PM2.5 critical (µg/m³)', 'pm25_critical', 'number', { props: { step: 'any', min: 0 } })}
          {field('PM10 warning (µg/m³)', 'pm10_warning', 'number', { props: { step: 'any', min: 0 } })}
          {field('PM10 critical (µg/m³)', 'pm10_critical', 'number', { props: { step: 'any', min: 0 } })}
        </div>

        {err && <div className="capture-message capture-error" role="alert">{err}</div>}
        {msg && <div className="capture-message capture-guidance" role="status">{msg}</div>}

        {canEdit && (
          <div style={{ marginTop: 14 }}>
            <button type="submit" className="button button-primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save site details'}
            </button>
          </div>
        )}
      </form>
    </SubPanel>
  );
}

/* ==================== B. ZONES & SITE DRAWING ==================== */
function ZonesSubtab({ site, zones, devices, token, canEdit, onChanged }) {
  const [assets, setAssets] = useState([]);
  const [boundaries, setBoundaries] = useState([]);
  const [drawingUrl, setDrawingUrl] = useState('');
  const [widthMeters, setWidthMeters] = useState(120);
  const [heightMeters, setHeightMeters] = useState(90);
  const [selectedZoneId, setSelectedZoneId] = useState('');
  const [draftPoints, setDraftPoints] = useState([]);
  const [isDrawing, setIsDrawing] = useState(false);
  const [showAddZone, setShowAddZone] = useState(false);
  const [editingZone, setEditingZone] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const imgBoxRef = useRef(null);

  const loadAssetsAndBoundaries = useCallback(async () => {
    if (!site?.id || !token) return;
    try {
      const headers = { Authorization: `Bearer ${token}` };
      const [assetRes, boundRes] = await Promise.all([
        fetch(`${API}/api/v1/sites/${site.id}/assets`, { headers }),
        fetch(`${API}/api/v1/sites/${site.id}/zone-boundaries`, { headers }),
      ]);
      if (assetRes.ok) {
        const assetList = await assetRes.json();
        setAssets(assetList);
        const primary = assetList.find(a => (a.mime_type || '').startsWith('image/')) || assetList[0];
        if (primary?.georeference?.width_meters) setWidthMeters(primary.georeference.width_meters);
        if (primary?.georeference?.height_meters) setHeightMeters(primary.georeference.height_meters);
      }
      if (boundRes.ok) {
        setBoundaries(await boundRes.json());
      }
    } catch {
      // handled in actions
    }
  }, [site?.id, token]);

  useEffect(() => {
    loadAssetsAndBoundaries();
  }, [loadAssetsAndBoundaries]);

  const primaryImageAsset = useMemo(
    () => assets.find(a => (a.mime_type || '').startsWith('image/')) || null,
    [assets]
  );

  useEffect(() => {
    if (!primaryImageAsset?.preview_url || !token) {
      setDrawingUrl('');
      return undefined;
    }
    let active = true;
    let objUrl = '';
    fetch(`${API}${primaryImageAsset.preview_url}`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => (r.ok ? r.blob() : Promise.reject()))
      .then(blob => {
        if (!active) return;
        objUrl = URL.createObjectURL(blob);
        setDrawingUrl(objUrl);
      })
      .catch(() => {
        if (active) setDrawingUrl('');
      });
    return () => {
      active = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [primaryImageAsset?.preview_url, token]);

  async function uploadSiteDrawing(e) {
    const file = e.target.files?.[0];
    if (!file || !canEdit || !site?.id) return;
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const url = `${API}/api/v1/sites/${site.id}/assets?asset_type=SITE_PLAN&width_meters=${encodeURIComponent(widthMeters)}&height_meters=${encodeURIComponent(heightMeters)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Could not upload construction site drawing');
      setMsg(`Site drawing "${data.filename}" uploaded and set as active spatial reference.`);
      await loadAssetsAndBoundaries();
      onChanged?.();
    } catch (error) {
      setErr(error.message || 'Upload failed');
    } finally {
      setBusy(false);
    }
  }

  async function saveDrawingScale() {
    if (!primaryImageAsset || !canEdit) return;
    setBusy(true);
    setErr('');
    try {
      const res = await fetch(`${API}/api/v1/assets/${primaryImageAsset.id}/georeference`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ width_meters: Number(widthMeters), height_meters: Number(heightMeters) }),
      });
      if (!res.ok) throw new Error('Could not save site scale');
      setMsg('Drawing metric scale updated.');
      onChanged?.();
    } catch (error) {
      setErr(error.message);
    } finally {
      setBusy(false);
    }
  }

  function handleCanvasClick(e) {
    if (!canEdit || !isDrawing || !selectedZoneId || !imgBoxRef.current) return;
    const rect = imgBoxRef.current.getBoundingClientRect();
    const u = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const v = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    setDraftPoints(pts => [...pts, [Number(u.toFixed(4)), Number(v.toFixed(4))]]);
  }

  async function saveZoneBoundary() {
    if (!canEdit || !selectedZoneId || draftPoints.length < 3) return;
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const w = Number(widthMeters) > 0 ? Number(widthMeters) : 120;
      const h = Number(heightMeters) > 0 ? Number(heightMeters) : 90;
      const vertices = draftPoints.map(([u, v]) => [
        Number(((u - 0.5) * w).toFixed(2)),
        0,
        Number(((v - 0.5) * h).toFixed(2)),
      ]);
      const res = await fetch(`${API}/api/v1/zones/${selectedZoneId}/boundary`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          coordinate_system: 'SITE_LOCAL_METERS',
          reference_id: primaryImageAsset?.id || `SITE_PLAN_${site.project_code}`,
          vertices,
          drawing_polygon: draftPoints,
          drawing_asset_id: primaryImageAsset?.id || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Could not save zone boundary');
      setIsDrawing(false);
      setDraftPoints([]);
      setMsg('Zone boundary mapped to site drawing and synchronized with 3D Site Map.');
      await loadAssetsAndBoundaries();
      onChanged?.();
    } catch (error) {
      setErr(error.message || 'Could not save zone boundary');
    } finally {
      setBusy(false);
    }
  }

  async function createZone(e) {
    e.preventDefault();
    if (!canEdit) return;
    setBusy(true);
    setErr('');
    const fd = new FormData(e.currentTarget);
    try {
      const res = await fetch(`${API}/api/v1/sites/${site.id}/zones`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          zone_code: String(fd.get('zone_code')).trim().toUpperCase(),
          name: String(fd.get('name')).trim(),
          zone_type: String(fd.get('zone_type')).trim(),
          description: fd.get('description') || null,
          area_sq_m: fd.get('area_sq_m') ? Number(fd.get('area_sq_m')) : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Unable to create zone');
      setShowAddZone(false);
      setMsg(`Zone ${data.zone_code} added.`);
      onChanged?.();
    } catch (error) {
      setErr(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function saveZoneEdit(e) {
    e.preventDefault();
    if (!canEdit || !editingZone) return;
    setBusy(true);
    setErr('');
    const fd = new FormData(e.currentTarget);
    try {
      const res = await fetch(`${API}/api/v1/zones/${editingZone.id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: String(fd.get('name')).trim(),
          zone_type: String(fd.get('zone_type')).trim(),
          description: fd.get('description') || null,
          area_sq_m: fd.get('area_sq_m') ? Number(fd.get('area_sq_m')) : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Unable to update zone');
      setEditingZone(null);
      setMsg(`Zone ${data.zone_code} updated.`);
      onChanged?.();
    } catch (error) {
      setErr(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function removeZone(zone) {
    if (!canEdit) return;
    if (!window.confirm(`Remove zone ${zone.zone_code} (${zone.name})? Devices and photos in this zone will be unassigned.`)) return;
    setBusy(true);
    setErr('');
    try {
      const res = await fetch(`${API}/api/v1/zones/${zone.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Unable to delete zone');
      setMsg(`Zone ${zone.zone_code} removed.`);
      await loadAssetsAndBoundaries();
      onChanged?.();
    } catch (error) {
      setErr(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {!canEdit && (
        <div className="role-readonly-banner">
          <Shield size={16} />
          <span>View-only mode. Only the Customer Manager can add, edit, remove zones or modify the site drawing &amp; boundaries.</span>
        </div>
      )}

      {err && <div className="capture-message capture-error" role="alert">{err}</div>}
      {msg && <div className="capture-message capture-guidance" role="status">{msg}</div>}

      {/* Site Drawing & Interactive Zone Boundary Mapper */}
      <SubPanel
        title="Construction Site Drawing & Zone Boundaries"
        kicker="SPATIAL REFERENCE FOR 3D SITE MAP"
        action={canEdit && (
          <label className="button button-primary" style={{ cursor: 'pointer' }}>
            <Upload size={15} /> {drawingUrl ? 'Replace site drawing' : 'Upload site drawing'}
            <input type="file" accept=".png,.jpg,.jpeg,image/png,image/jpeg" style={{ display: 'none' }} onChange={uploadSiteDrawing} />
          </label>
        )}
      >
        <div className="drawing-toolbar">
          <label>
            <span>Site width (m)</span>
            <input type="number" min="10" max="5000" disabled={!canEdit} value={widthMeters} onChange={e => setWidthMeters(e.target.value)} />
          </label>
          <label>
            <span>Site height (m)</span>
            <input type="number" min="10" max="5000" disabled={!canEdit} value={heightMeters} onChange={e => setHeightMeters(e.target.value)} />
          </label>
          {canEdit && primaryImageAsset && (
            <button type="button" className="button button-outline" disabled={busy} onClick={saveDrawingScale}>
              Save scale
            </button>
          )}

          {canEdit && drawingUrl && (
            <>
              <label style={{ minWidth: 200 }}>
                <span>Zone to map</span>
                <select
                  value={selectedZoneId}
                  onChange={e => {
                    setSelectedZoneId(e.target.value);
                    const existing = zones.find(z => z.id === e.target.value)?.boundary_geojson?.drawing_polygon;
                    setDraftPoints(Array.isArray(existing) ? existing : []);
                  }}
                >
                  <option value="">Select zone…</option>
                  {zones.map(z => <option key={z.id} value={z.id}>{z.zone_code} · {z.name}</option>)}
                </select>
              </label>

              {!isDrawing ? (
                <button
                  type="button"
                  className="button button-primary"
                  disabled={!selectedZoneId}
                  onClick={() => { setDraftPoints([]); setIsDrawing(true); }}
                >
                  <Crosshair size={15} /> Draw boundary on plan
                </button>
              ) : (
                <>
                  <button type="button" className="button button-primary" disabled={draftPoints.length < 3 || busy} onClick={saveZoneBoundary}>
                    <Check size={15} /> Save boundary ({draftPoints.length} pts)
                  </button>
                  <button type="button" className="button button-outline" onClick={() => { setIsDrawing(false); setDraftPoints([]); }}>
                    Cancel
                  </button>
                </>
              )}
            </>
          )}
        </div>

        {drawingUrl ? (
          <div
            ref={imgBoxRef}
            className={`drawing-canvas-wrap ${isDrawing ? 'drawing-active' : ''}`}
            onClick={handleCanvasClick}
          >
            <img src={drawingUrl} alt="Complete construction site drawing" draggable={false} />
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="drawing-overlay-svg">
              {zones.map(z => {
                const poly = z.boundary_geojson?.drawing_polygon;
                if (!Array.isArray(poly) || poly.length < 3) return null;
                if (isDrawing && z.id === selectedZoneId) return null;
                const color = colorForZone(z.zone_code);
                const pts = poly.map(([u, v]) => `${u * 100},${v * 100}`).join(' ');
                const cx = poly.reduce((s, p) => s + p[0], 0) / poly.length * 100;
                const cy = poly.reduce((s, p) => s + p[1], 0) / poly.length * 100;
                return (
                  <g key={z.id}>
                    <polygon points={pts} fill={`${color}38`} stroke={color} strokeWidth="0.6" />
                    <text x={cx} y={cy} fill="#14322d" fontSize="2.8" fontWeight="800" textAnchor="middle" dominantBaseline="middle">
                      {z.zone_code}
                    </text>
                  </g>
                );
              })}

              {isDrawing && draftPoints.length > 0 && (
                <g>
                  {draftPoints.length >= 3 ? (
                    <polygon
                      points={draftPoints.map(([u, v]) => `${u * 100},${v * 100}`).join(' ')}
                      fill="#ff684544"
                      stroke="#ff6845"
                      strokeWidth="0.7"
                    />
                  ) : (
                    <polyline
                      points={draftPoints.map(([u, v]) => `${u * 100},${v * 100}`).join(' ')}
                      fill="none"
                      stroke="#ff6845"
                      strokeWidth="0.7"
                    />
                  )}
                  {draftPoints.map(([u, v], idx) => (
                    <circle key={idx} cx={u * 100} cy={v * 100} r="1.1" fill="#ff6845" stroke="#fff" strokeWidth="0.3" />
                  ))}
                </g>
              )}
            </svg>
            {isDrawing && (
              <div className="drawing-hint-pill">
                Click corners on the site drawing to outline {zones.find(z => z.id === selectedZoneId)?.zone_code}. Minimum 3 points.
              </div>
            )}
          </div>
        ) : (
          <div className="site-viewer-empty" style={{ minHeight: 200 }}>
            <Layers3 size={28} />
            <b>No construction site drawing uploaded yet</b>
            <span>{canEdit ? 'Upload a PNG or JPG site layout drawing above to establish the overall site reference and map zone boundaries.' : 'Awaiting site drawing upload by Customer Manager.'}</span>
          </div>
        )}
      </SubPanel>

      {/* Zones Table / CRUD */}
      <SubPanel
        title={`Project Zones (${zones.length})`}
        kicker="IMMUTABLE ZONE CODES & IDS"
        action={canEdit && (
          <button type="button" className="button button-primary" onClick={() => setShowAddZone(true)}>
            <Plus size={15} /> Add zone
          </button>
        )}
      >
        <div className="role-table-wrap">
          <table className="role-table">
            <thead>
              <tr>
                <th>Zone Code</th>
                <th>Name</th>
                <th>Type</th>
                <th>Area (m²)</th>
                <th>Drawing Boundary</th>
                <th>Devices</th>
                {canEdit && <th>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {zones.map(z => {
                const hasBoundary = Boolean(z.boundary_geojson?.drawing_polygon?.length >= 3 || boundaries.some(b => b.zone_id === z.id));
                const devCount = devices.filter(d => d.zone_id === z.id).length;
                return (
                  <tr key={z.id}>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <i style={{ width: 9, height: 9, borderRadius: '50%', background: colorForZone(z.zone_code), display: 'inline-block' }} />
                        <b>{z.zone_code}</b>
                      </span>
                      <small style={{ display: 'block', color: '#829087', fontSize: 11 }}>{z.id.slice(0, 8)}…</small>
                    </td>
                    <td><b>{z.name}</b>{z.description && <small style={{ display: 'block', color: '#74817b' }}>{z.description}</small>}</td>
                    <td>{z.type || z.zone_type || '—'}</td>
                    <td>{z.area_sq_m ?? '—'}</td>
                    <td>{hasBoundary ? <span className="risk risk-clear"><i />Mapped</span> : <span className="risk risk-unknown"><i />Unmapped</span>}</td>
                    <td>{devCount}</td>
                    {canEdit && (
                      <td>
                        <div className="table-actions">
                          <button type="button" className="role-link" onClick={() => setEditingZone(z)}><Pencil size={14} /> Edit</button>
                          <button type="button" className="role-link" style={{ color: '#b64331' }} onClick={() => removeZone(z)}><Trash2 size={14} /> Remove</button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
              {!zones.length && <tr><td colSpan={canEdit ? 7 : 6} className="role-empty">No zones configured for this project.</td></tr>}
            </tbody>
          </table>
        </div>
      </SubPanel>

      {showAddZone && canEdit && (
        <div className="dialog-overlay" onClick={() => setShowAddZone(false)}>
          <section className="dialog" onClick={e => e.stopPropagation()}>
            <header>
              <div><small>NEW ZONE</small><h2>Add project zone</h2></div>
              <button type="button" onClick={() => setShowAddZone(false)}><X size={18} /></button>
            </header>
            <form onSubmit={createZone}>
              <label>Zone code (immutable once created)<input name="zone_code" required minLength={2} maxLength={24} placeholder="Z6" /></label>
              <label>Zone name<input name="name" required minLength={2} maxLength={160} placeholder="Concrete batching area" /></label>
              <label>Zone type
                <select name="zone_type" required defaultValue="GENERAL">
                  {['EXCAVATION', 'HAUL_ROAD', 'MONITORING', 'BOUNDARY', 'EXPOSURE', 'MATERIAL_HANDLING', 'DEMOLITION', 'GENERAL'].map(t => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </label>
              <label>Area (m²)<input name="area_sq_m" type="number" step="any" min="1" /></label>
              <label>Description<textarea name="description" rows={2} /></label>
              <footer>
                <button type="button" className="button button-outline" onClick={() => setShowAddZone(false)}>Cancel</button>
                <button type="submit" className="button button-primary" disabled={busy}>Create zone</button>
              </footer>
            </form>
          </section>
        </div>
      )}

      {editingZone && canEdit && (
        <div className="dialog-overlay" onClick={() => setEditingZone(null)}>
          <section className="dialog" onClick={e => e.stopPropagation()}>
            <header>
              <div><small>IMMUTABLE CODE · {editingZone.zone_code}</small><h2>Edit zone</h2></div>
              <button type="button" onClick={() => setEditingZone(null)}><X size={18} /></button>
            </header>
            <form onSubmit={saveZoneEdit}>
              <label>Zone ID (immutable)<input value={editingZone.id} disabled /></label>
              <label>Zone code (immutable)<input value={editingZone.zone_code} disabled /></label>
              <label>Zone name<input name="name" required defaultValue={editingZone.name} /></label>
              <label>Zone type
                <select name="zone_type" required defaultValue={editingZone.type || editingZone.zone_type || 'GENERAL'}>
                  {['EXCAVATION', 'HAUL_ROAD', 'MONITORING', 'BOUNDARY', 'EXPOSURE', 'MATERIAL_HANDLING', 'DEMOLITION', 'GENERAL'].map(t => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </label>
              <label>Area (m²)<input name="area_sq_m" type="number" step="any" min="1" defaultValue={editingZone.area_sq_m ?? ''} /></label>
              <label>Description<textarea name="description" rows={2} defaultValue={editingZone.description ?? ''} /></label>
              <footer>
                <button type="button" className="button button-outline" onClick={() => setEditingZone(null)}>Cancel</button>
                <button type="submit" className="button button-primary" disabled={busy}>Save zone</button>
              </footer>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}

/* ==================== C. PHOTO UPDATES ==================== */
function PhotoUpdatesSubtab({ site, zones, token, user, onChanged }) {
  const [zoneId, setZoneId] = useState('__ENTIRE_SITE__');
  const [captureDate, setCaptureDate] = useState(TODAY);
  const [azimuthDeg, setAzimuthDeg] = useState('0');
  const [note, setNote] = useState('');
  const [files, setFiles] = useState([]);
  const [media, setMedia] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [previewPhoto, setPreviewPhoto] = useState(null);

  useEffect(() => {
    if (!zoneId && zones[0]?.id) setZoneId(zones[0].id);
  }, [zones, zoneId]);

  const loadMedia = useCallback(async () => {
    if (!site?.id || !token) return;
    try {
      const res = await fetch(`${API}/api/v1/sites/${site.id}/media`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const rows = await res.json();
      if (!res.ok) throw new Error(rows.detail || 'Could not load photographs');
      setMedia(rows.filter(m => ['PHOTO', 'PANORAMA', 'DRONE_IMAGE'].includes(m.media_type)));
    } catch (error) {
      setErr(error.message);
    }
  }, [site?.id, token]);

  useEffect(() => {
    loadMedia();
  }, [loadMedia]);

  async function uploadPhotos(e) {
    e.preventDefault();
    setErr('');
    setMsg('');
    if (!zoneId) {
      setErr('Select Entire Site (Aerial View) or a construction zone.');
      return;
    }
    if (!files.length) {
      setErr('Select real construction photographs (JPG, JPEG, PNG).');
      return;
    }
    setUploading(true);
    try {
      const isEntireSite = zoneId === '__ENTIRE_SITE__';
      for (let i = 0; i < files.length; i++) {
        const fd = new FormData();
        fd.append('file', files[i]);
        if (!isEntireSite) fd.append('zone_id', zoneId);
        fd.append('media_type', isEntireSite ? 'DRONE_IMAGE' : 'PHOTO');
        if (isEntireSite) fd.append('title', `Entire Site Aerial · ${files[i].name}`);
        fd.append('captured_at', new Date(`${captureDate}T00:00:00`).toISOString());
        if (note.trim()) fd.append('description', note.trim());
        const stepAzimuth = (Number(azimuthDeg) + i * 110) % 360;
        fd.append('camera_metadata', JSON.stringify({ azimuth_deg: stepAzimuth, view_order: i + 1, scope: isEntireSite ? 'ENTIRE_SITE' : 'ZONE' }));
        const res = await fetch(`${API}/api/v1/sites/${site.id}/media`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: fd,
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || 'Upload failed');
      }
      setFiles([]);
      setNote('');
      setMsg(`${files.length} ground-level photograph(s) uploaded and linked to 3D Site Map.`);
      await loadMedia();
      onChanged?.();
    } catch (error) {
      setErr(error.message || 'Upload failed');
    } finally {
      setUploading(false);
    }
  }

  async function deletePhoto(item) {
    if (!window.confirm(`Remove photograph "${item.title || item.file_name}"?`)) return;
    setErr('');
    try {
      const res = await fetch(`${API}/api/v1/site-media/${item.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Could not remove photograph');
      setMsg('Photograph removed.');
      await loadMedia();
      onChanged?.();
    } catch (error) {
      setErr(error.message);
    }
  }

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <SubPanel title="Upload Zone-Wise Ground Photographs" kicker="CUSTOMER MANAGER & SITE MANAGER · 2–3 REAL SITE PHOTOS PER ZONE">
        <form className="capture-form" onSubmit={uploadPhotos}>
          <label>
            <span>Target Scope / Construction Zone</span>
            <select value={zoneId} onChange={e => setZoneId(e.target.value)} required>
              <option value="__ENTIRE_SITE__">Entire Site — Aerial View ({media.filter(m => !m.zone_id).length} photo{media.filter(m => !m.zone_id).length === 1 ? '' : 's'})</option>
              {zones.map(z => {
                const count = media.filter(m => m.zone_id === z.id).length;
                return <option key={z.id} value={z.id}>{z.zone_code} · {z.name} ({count} photo{count === 1 ? '' : 's'})</option>;
              })}
            </select>
          </label>

          <label>
            <span>Capture Date</span>
            <input type="date" value={captureDate} max={TODAY} onChange={e => setCaptureDate(e.target.value)} required />
          </label>

          <label>
            <span>Camera Direction / Vantage</span>
            <select value={azimuthDeg} onChange={e => setAzimuthDeg(e.target.value)}>
              <option value="0">North side facing zone (0°)</option>
              <option value="90">East side facing zone (90°)</option>
              <option value="180">South side facing zone (180°)</option>
              <option value="270">West side facing zone (270°)</option>
            </select>
          </label>

          <label>
            <span>Real Site Photographs (2–3 recommended per zone)</span>
            <input type="file" accept=".jpg,.jpeg,.png,image/jpeg,image/png" multiple onChange={e => setFiles(Array.from(e.target.files || []))} />
            <small>Actual on-site JPG/PNG photos only · 20 MB max per image</small>
          </label>

          <label className="wide">
            <span>Observation / Field Note (optional)</span>
            <input value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. North trench excavation progress, morning shift" />
          </label>

          {err && <div className="capture-message capture-error" role="alert">{err}</div>}
          {msg && <div className="capture-message capture-guidance" role="status">{msg}</div>}

          <button type="submit" className="button button-primary" disabled={uploading || !zoneId}>
            <Camera size={15} /> {uploading ? 'Uploading…' : 'Upload zone photographs'}
          </button>
        </form>
      </SubPanel>

      {/* Entire Site Aerial View gallery */}
      <SubPanel
        title="Entire Site — Aerial View"
        kicker={`${media.filter(m => !m.zone_id).length} aerial photo(s) · Used as master 3D site texture`}
      >
        {media.filter(m => !m.zone_id).length ? (
          <div className="zone-photo-grid">
            {media.filter(m => !m.zone_id).map(item => {
              const canManage = user?.role === 'CUSTOMER_MANAGER' || !item.uploaded_by || item.uploaded_by === user?.id;
              return (
                <article key={item.id} className="photo-mgmt-card">
                  <div className="photo-mgmt-thumb-wrap" onClick={() => setPreviewPhoto(item)}>
                    <AuthImage url={item.download_url} token={token} alt={item.title || item.file_name} className="photo-mgmt-thumb" />
                  </div>
                  <div className="photo-mgmt-meta">
                    <b>{item.title || item.file_name}</b>
                    <small>{item.captured_at ? new Date(item.captured_at).toLocaleDateString() : 'Date unrecorded'}</small>
                    {item.description && <small>{item.description}</small>}
                  </div>
                  {canManage && (
                    <button type="button" className="role-link" style={{ color: '#b64331', padding: '6px 0' }} onClick={() => deletePhoto(item)}>
                      <Trash2 size={14} /> Remove
                    </button>
                  )}
                </article>
              );
            })}
          </div>
        ) : (
          <div className="role-empty">No entire-site aerial photograph uploaded yet. Select &quot;Entire Site — Aerial View&quot; above to upload one.</div>
        )}
      </SubPanel>

      {/* Zone-grouped real photo galleries */}
      {zones.map(z => {
        const zPhotos = media.filter(m => m.zone_id === z.id);
        const statusText = zPhotos.length >= 2
          ? `${zPhotos.length} photos · Ready for 3D reconstruction`
          : zPhotos.length === 1
            ? '1 photo · Add 1–2 more angles for 3D'
            : '0 photos · Upload 2–3 site photos';
        return (
          <SubPanel
            key={z.id}
            title={`${z.zone_code} · ${z.name}`}
            kicker={statusText}
          >
            {zPhotos.length ? (
              <div className="zone-photo-grid">
                {zPhotos.map(item => {
                  const canManage = user?.role === 'CUSTOMER_MANAGER' || !item.uploaded_by || item.uploaded_by === user?.id;
                  return (
                    <article key={item.id} className="photo-mgmt-card">
                      <div className="photo-mgmt-thumb-wrap" onClick={() => setPreviewPhoto(item)}>
                        <AuthImage url={item.download_url} token={token} alt={item.title || item.file_name} className="photo-mgmt-thumb" />
                      </div>
                      <div className="photo-mgmt-meta">
                        <b>{item.title || item.file_name}</b>
                        <small>{item.captured_at ? new Date(item.captured_at).toLocaleDateString() : 'Date unrecorded'}</small>
                        {item.description && <small>{item.description}</small>}
                      </div>
                      {canManage && (
                        <button type="button" className="role-link" style={{ color: '#b64331', padding: '6px 0' }} onClick={() => deletePhoto(item)}>
                          <Trash2 size={14} /> Remove
                        </button>
                      )}
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="role-empty">No ground-level photographs uploaded for {z.zone_code} yet.</div>
            )}
          </SubPanel>
        );
      })}

      {previewPhoto && (
        <div className="dialog-overlay" onClick={() => setPreviewPhoto(null)}>
          <div className="dialog" style={{ maxWidth: 720 }} onClick={e => e.stopPropagation()}>
            <header>
              <div><small>{previewPhoto.file_name}</small><h2>{previewPhoto.title || previewPhoto.file_name}</h2></div>
              <button type="button" onClick={() => setPreviewPhoto(null)}><X size={18} /></button>
            </header>
            <AuthImage url={previewPhoto.download_url} token={token} alt={previewPhoto.title} className="lightbox-img" />
            {previewPhoto.description && <p style={{ marginTop: 10 }}>{previewPhoto.description}</p>}
          </div>
        </div>
      )}
    </div>
  );
}

/* ==================== D. DEVICES & SENSORS ==================== */
function DevicesSubtab({ site, zones, devices, token, canEdit, onChanged }) {
  const [showAdd, setShowAdd] = useState(false);
  const [editingDevice, setEditingDevice] = useState(null);
  const [provisionSecret, setProvisionSecret] = useState(null);
  const [drawingUrl, setDrawingUrl] = useState('');
  const [pinUv, setPinUv] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const pinBoxRef = useRef(null);

  useEffect(() => {
    if (!site?.id || !token || !canEdit) return undefined;
    let active = true;
    let objUrl = '';
    fetch(`${API}/api/v1/sites/${site.id}/assets`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => (r.ok ? r.json() : []))
      .then(list => {
        const primary = list.find(a => (a.mime_type || '').startsWith('image/'));
        if (!primary) return null;
        return fetch(`${API}${primary.preview_url}`, { headers: { Authorization: `Bearer ${token}` } })
          .then(r => (r.ok ? r.blob() : null));
      })
      .then(blob => {
        if (!active || !blob) return;
        objUrl = URL.createObjectURL(blob);
        setDrawingUrl(objUrl);
      })
      .catch(() => {});
    return () => {
      active = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [site?.id, token, canEdit]);

  function handlePinClick(e) {
    if (!pinBoxRef.current) return;
    const rect = pinBoxRef.current.getBoundingClientRect();
    const u = Number(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)).toFixed(4));
    const v = Number(Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)).toFixed(4));
    setPinUv([u, v]);
  }

  async function addDevice(e) {
    e.preventDefault();
    if (!canEdit) return;
    setBusy(true);
    setErr('');
    setMsg('');
    const fd = new FormData(e.currentTarget);
    try {
      const res = await fetch(`${API}/api/v1/devices/provision`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          site_id: site.id,
          zone_id: fd.get('zone_id') || null,
          device_uid: String(fd.get('device_uid')).trim(),
          name: String(fd.get('name')).trim(),
          device_type: String(fd.get('device_type')).trim(),
          source_type: fd.get('source_type') || 'PHYSICAL',
          manufacturer: fd.get('manufacturer') || null,
          model: fd.get('model') || null,
          firmware: fd.get('firmware') || null,
          calibration_due: fd.get('calibration_due') || null,
          metadata: pinUv ? { drawing_uv: pinUv } : {},
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Unable to provision device');
      setShowAdd(false);
      setPinUv(null);
      setProvisionSecret(data);
      setMsg(`Device ${data.device_uid} added.`);
      onChanged?.();
    } catch (error) {
      setErr(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function saveDeviceEdit(e) {
    e.preventDefault();
    if (!canEdit || !editingDevice) return;
    setBusy(true);
    setErr('');
    const fd = new FormData(e.currentTarget);
    try {
      const payload = {
        name: String(fd.get('name')).trim(),
        device_type: String(fd.get('device_type')).trim(),
        zone_id: fd.get('zone_id') || null,
        manufacturer: fd.get('manufacturer') || null,
        model: fd.get('model') || null,
        firmware: fd.get('firmware') || null,
        calibration_due: fd.get('calibration_due') || null,
        metadata: pinUv ? { ...(editingDevice.metadata || {}), drawing_uv: pinUv } : editingDevice.metadata || {},
      };
      const res = await fetch(`${API}/api/v1/devices/${editingDevice.id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Unable to update device');
      setEditingDevice(null);
      setPinUv(null);
      setMsg(`Device ${data.device_uid} updated.`);
      onChanged?.();
    } catch (error) {
      setErr(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function removeDevice(device) {
    if (!canEdit) return;
    if (!window.confirm(`Remove device ${device.device_uid} (${device.name})? Historical telemetry will remain intact.`)) return;
    setBusy(true);
    setErr('');
    try {
      const res = await fetch(`${API}/api/v1/devices/${device.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Unable to remove device');
      setMsg(`Device ${device.device_uid} removed.`);
      onChanged?.();
    } catch (error) {
      setErr(error.message);
    } finally {
      setBusy(false);
    }
  }

  const connectedCount = devices.filter(d => d.status === 'CONNECTED' || d.status === 'ONLINE').length;
  const staleCount = devices.filter(d => (d.status === 'OFFLINE' || d.status === 'INTERMITTENT') && d.last_seen_at).length;
  const offlineCount = devices.filter(d => d.status === 'NO DATA').length;

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {!canEdit && (
        <div className="role-readonly-banner">
          <Shield size={16} />
          <span>View-only mode. Only the Customer Manager can add, edit, or remove devices and sensors.</span>
        </div>
      )}

      {err && <div className="capture-message capture-error" role="alert">{err}</div>}
      {msg && <div className="capture-message capture-guidance" role="status">{msg}</div>}
      {provisionSecret && (
        <div className="capture-message capture-guidance">
          <b>One-time device credential for {provisionSecret.device_uid}:</b> <code>{provisionSecret.credential}</code>
          <button type="button" className="role-link" style={{ marginLeft: 10 }} onClick={() => setProvisionSecret(null)}>Dismiss</button>
        </div>
      )}

      <SubPanel
        title={`Devices & Sensors (${devices.length})`}
        kicker="IMMUTABLE DEVICE UIDs · ZONE & 3D MAP PLACEMENT"
        action={canEdit && (
          <button type="button" className="button button-primary" onClick={() => { setPinUv(null); setShowAdd(true); }}>
            <Plus size={15} /> Add device / sensor
          </button>
        )}
      >
        <div className="device-stats">
          <span><b>{connectedCount}</b> Connected</span>
          <span><b>{staleCount}</b> Offline / Stale</span>
          <span><b>{offlineCount}</b> No data</span>
        </div>

        <div className="role-table-wrap">
          <table className="role-table">
            <thead>
              <tr>
                <th>Device UID</th>
                <th>Name</th>
                <th>Type</th>
                <th>Source</th>
                <th>Assigned Zone</th>
                <th>3D Map Pin</th>
                <th>Status</th>
                <th>Last seen</th>
                {canEdit && <th>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {devices.map(d => {
                const z = zones.find(item => item.id === d.zone_id);
                const hasPin = Boolean(d.metadata?.drawing_uv?.length >= 2);
                return (
                  <tr key={d.id}>
                    <td>
                      <b>{d.device_uid}</b>
                      <small style={{ display: 'block', color: '#829087', fontSize: 11 }}>{d.id.slice(0, 8)}…</small>
                    </td>
                    <td><b>{d.name}</b>{d.manufacturer && <small style={{ display: 'block', color: '#74817b' }}>{d.manufacturer} {d.model || ''}</small>}</td>
                    <td>{d.device_type}</td>
                    <td>{d.source_type}</td>
                    <td>{z ? `${z.zone_code} · ${z.name}` : 'Unassigned'}</td>
                    <td>{hasPin ? 'Pinned on plan' : 'Zone centroid'}</td>
                    <td>{d.status}</td>
                    <td>{d.last_seen_at ? new Date(d.last_seen_at).toLocaleString() : 'No data'}</td>
                    {canEdit && (
                      <td>
                        <div className="table-actions">
                          <button type="button" className="role-link" onClick={() => { setPinUv(d.metadata?.drawing_uv || null); setEditingDevice(d); }}>
                            <Pencil size={14} /> Edit
                          </button>
                          <button type="button" className="role-link" style={{ color: '#b64331' }} onClick={() => removeDevice(d)}>
                            <Trash2 size={14} /> Remove
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
              {!devices.length && <tr><td colSpan={canEdit ? 9 : 8} className="role-empty">No devices or sensors registered for this project.</td></tr>}
            </tbody>
          </table>
        </div>
      </SubPanel>

      {/* Add Device Modal */}
      {showAdd && canEdit && (
        <div className="dialog-overlay" onClick={() => setShowAdd(false)}>
          <section className="dialog" style={{ maxWidth: 560 }} onClick={e => e.stopPropagation()}>
            <header>
              <div><small>PROVISION SENSOR NODE</small><h2>Add device / sensor</h2></div>
              <button type="button" onClick={() => setShowAdd(false)}><X size={18} /></button>
            </header>
            <form onSubmit={addDevice}>
              <label>Device UID (immutable)<input name="device_uid" required minLength={3} maxLength={80} placeholder="AER-PM-101" /></label>
              <label>Name<input name="name" required minLength={2} maxLength={180} placeholder="North Excavation Particulate Node" /></label>
              <label>Type<input name="device_type" required defaultValue="MULTI_SENSOR_NODE" /></label>
              <label>Source type
                <select name="source_type" defaultValue="PHYSICAL">
                  <option value="PHYSICAL">PHYSICAL</option>
                  <option value="SIMULATION">SIMULATION</option>
                  <option value="MANUAL">MANUAL</option>
                </select>
              </label>
              <label>Assigned zone
                <select name="zone_id" defaultValue="">
                  <option value="">Unassigned</option>
                  {zones.map(z => <option key={z.id} value={z.id}>{z.zone_code} · {z.name}</option>)}
                </select>
              </label>
              <label>Manufacturer / Model<input name="manufacturer" placeholder="Sensirion / Plantower" /></label>
              <label>Calibration due<input name="calibration_due" type="date" /></label>
              {drawingUrl && (
                <div>
                  <span style={{ fontSize: 12, fontWeight: 700, color: '#46665f', display: 'block', marginBottom: 6 }}>
                    Click on site drawing to set exact 3D position {pinUv ? `(${Math.round(pinUv[0] * 100)}%, ${Math.round(pinUv[1] * 100)}%)` : '(optional)'}
                  </span>
                  <div ref={pinBoxRef} className="drawing-canvas-wrap drawing-active" style={{ maxHeight: 200 }} onClick={handlePinClick}>
                    <img src={drawingUrl} alt="Pin sensor location" draggable={false} />
                    {pinUv && (
                      <span className="device-pin-dot" style={{ left: `${pinUv[0] * 100}%`, top: `${pinUv[1] * 100}%` }}>
                        <MapPin size={18} />
                      </span>
                    )}
                  </div>
                </div>
              )}
              <footer>
                <button type="button" className="button button-outline" onClick={() => setShowAdd(false)}>Cancel</button>
                <button type="submit" className="button button-primary" disabled={busy}><Radio size={15} /> Provision device</button>
              </footer>
            </form>
          </section>
        </div>
      )}

      {/* Edit Device Modal */}
      {editingDevice && canEdit && (
        <div className="dialog-overlay" onClick={() => setEditingDevice(null)}>
          <section className="dialog" style={{ maxWidth: 560 }} onClick={e => e.stopPropagation()}>
            <header>
              <div><small>IMMUTABLE UID · {editingDevice.device_uid}</small><h2>Edit device / sensor</h2></div>
              <button type="button" onClick={() => setEditingDevice(null)}><X size={18} /></button>
            </header>
            <form onSubmit={saveDeviceEdit}>
              <label>Device ID (immutable)<input value={editingDevice.id} disabled /></label>
              <label>Device UID (immutable)<input value={editingDevice.device_uid} disabled /></label>
              <label>Name<input name="name" required defaultValue={editingDevice.name} /></label>
              <label>Type<input name="device_type" required defaultValue={editingDevice.device_type} /></label>
              <label>Assigned zone
                <select name="zone_id" defaultValue={editingDevice.zone_id || ''}>
                  <option value="">Unassigned</option>
                  {zones.map(z => <option key={z.id} value={z.id}>{z.zone_code} · {z.name}</option>)}
                </select>
              </label>
              <label>Manufacturer<input name="manufacturer" defaultValue={editingDevice.manufacturer || ''} /></label>
              <label>Firmware<input name="firmware" defaultValue={editingDevice.firmware || ''} /></label>
              <label>Calibration due<input name="calibration_due" type="date" defaultValue={editingDevice.calibration_due || ''} /></label>
              {drawingUrl && (
                <div>
                  <span style={{ fontSize: 12, fontWeight: 700, color: '#46665f', display: 'block', marginBottom: 6 }}>
                    Click on site drawing to update 3D position {pinUv ? `(${Math.round(pinUv[0] * 100)}%, ${Math.round(pinUv[1] * 100)}%)` : '(currently zone centroid)'}
                  </span>
                  <div ref={pinBoxRef} className="drawing-canvas-wrap drawing-active" style={{ maxHeight: 200 }} onClick={handlePinClick}>
                    <img src={drawingUrl} alt="Update sensor pin" draggable={false} />
                    {pinUv && (
                      <span className="device-pin-dot" style={{ left: `${pinUv[0] * 100}%`, top: `${pinUv[1] * 100}%` }}>
                        <MapPin size={18} />
                      </span>
                    )}
                  </div>
                </div>
              )}
              <footer>
                <button type="button" className="button button-outline" onClick={() => setEditingDevice(null)}>Cancel</button>
                <button type="submit" className="button button-primary" disabled={busy}>Save changes</button>
              </footer>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
