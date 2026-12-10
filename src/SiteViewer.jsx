import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { colorForZone, SENSOR_TYPE_LEGEND } from './zoneColors.js';

const API = import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? 'http://localhost:8000' : '');
const EMPTY_LIST = [];
const ThreeScene = lazy(() => import('./SiteScene.jsx'));

export function AuthImage({ url, token, alt, className = '', onClick }) {
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!url || !token) return undefined;
    let active = true;
    let objUrl = '';
    fetch(`${API}${url}`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => (r.ok ? r.blob() : Promise.reject()))
      .then(blob => {
        if (!active) return;
        objUrl = URL.createObjectURL(blob);
        setSrc(objUrl);
        setFailed(false);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [url, token]);

  if (failed) return <div className={`auth-img-fallback ${className}`}>Preview unavailable</div>;
  if (!src) return <div className={`auth-img-loading ${className}`}>Loading…</div>;
  return <img src={src} alt={alt || 'Site image'} className={className} onClick={onClick} />;
}

export default function SiteViewer({ site, zones, overview, token, user, refreshKey = 0 }) {
  const [siteData, setSiteData] = useState({
    siteId: null,
    scene: null,
    versions: [],
    captures: [],
    boundaries: [],
    error: ''
  });
  const [selectedZone, setSelectedZone] = useState('ALL');
  const [selectedDeviceId, setSelectedDeviceId] = useState(null);
  const [hoveredDevice, setHoveredDevice] = useState(null);
  const [versionChoice, setVersionChoice] = useState({});
  const [comparisonChoice, setComparisonChoice] = useState({});
  const [comparison, setComparison] = useState(null);
  const [cameraMode, setCameraMode] = useState('AERIAL');
  const [actionError, setActionError] = useState('');
  const [lightboxPhoto, setLightboxPhoto] = useState(null);

  useEffect(() => {
    if (!site?.id || !token) return undefined;
    const controller = new AbortController();
    let refreshing = false;
    async function refresh() {
      if (refreshing) return;
      refreshing = true;
      try {
        const headers = { Authorization: `Bearer ${token}` };
        const responses = await Promise.all([
          fetch(`${API}/api/v1/sites/${site.id}/3d-scene-data`, { headers, signal: controller.signal }),
          fetch(`${API}/api/v1/sites/${site.id}/reconstructions`, { headers, signal: controller.signal }),
          fetch(`${API}/api/v1/sites/${site.id}/captures`, { headers, signal: controller.signal }),
          fetch(`${API}/api/v1/sites/${site.id}/zone-boundaries`, { headers, signal: controller.signal })
        ]);
        const [sceneData, modelData, captureData, boundaryData] = await Promise.all(responses.map(r => r.json()));
        if (!responses[0].ok) throw new Error(sceneData.detail || 'Could not load 3D site data');
        if (!responses[1].ok) throw new Error(modelData.detail || 'Could not load reconstruction history');
        if (!responses[2].ok) throw new Error(captureData.detail || 'Could not load capture status');
        if (!responses[3].ok) throw new Error(boundaryData.detail || 'Could not load zone boundaries');
        setSiteData(current => {
          const unchanged = current.siteId === site.id
            && current.error === ''
            && JSON.stringify(current.scene) === JSON.stringify(sceneData)
            && JSON.stringify(current.versions) === JSON.stringify(modelData)
            && JSON.stringify(current.captures) === JSON.stringify(captureData)
            && JSON.stringify(current.boundaries) === JSON.stringify(boundaryData);
          return unchanged ? current : {
            siteId: site.id,
            scene: sceneData,
            versions: modelData,
            captures: captureData,
            boundaries: boundaryData,
            error: ''
          };
        });
      } catch (loadError) {
        if (!controller.signal.aborted) {
          setSiteData(current => ({
            ...current,
            siteId: site.id,
            error: loadError.message || 'Could not load the 3D site view.'
          }));
        }
      } finally {
        refreshing = false;
      }
    }
    refresh();
    const timer = window.setInterval(refresh, 30000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [site?.id, token, refreshKey]);

  const loading = Boolean(site?.id && siteData.siteId !== site.id);
  const error = siteData.siteId === site?.id ? siteData.error : '';
  const scenePayload = siteData.siteId === site?.id ? siteData.scene : null;
  const versions = siteData.siteId === site?.id ? siteData.versions : EMPTY_LIST;
  const captures = siteData.siteId === site?.id ? siteData.captures : EMPTY_LIST;
  const boundaries = siteData.siteId === site?.id ? siteData.boundaries : EMPTY_LIST;

  const sceneZones = useMemo(() => scenePayload?.zones || [], [scenePayload]);
  const sceneDevices = useMemo(() => scenePayload?.devices || [], [scenePayload]);
  const layout = scenePayload?.layout || null;

  const publishedVersions = useMemo(() => versions.filter(item => item.model_url), [versions]);
  const reviewVersions = versions.filter(item => item.status === 'REVIEW');

  const availableByZone = useMemo(() => {
    const grouped = new Map();
    publishedVersions.forEach(version => {
      const list = grouped.get(version.zone_id) || [];
      list.push(version);
      grouped.set(version.zone_id, list);
    });
    grouped.forEach(list => list.sort((a, b) => b.version - a.version));
    return grouped;
  }, [publishedVersions]);

  const latestVersions = useMemo(() => {
    return Array.from(availableByZone.values()).map(list => {
      const choice = versionChoice[list[0].zone_id];
      return list.find(version => version.id === choice) || list[0];
    });
  }, [availableByZone, versionChoice]);

  const displayBoundaries = useMemo(() => boundaries.filter(boundary => {
    const model = latestVersions.find(version => version.zone_id === boundary.zone_id);
    return !model || boundary.reference_id === model.spatial_alignment.reference_id;
  }), [boundaries, latestVersions]);

  const hasAnyMappedZone = sceneZones.some(z => z.boundary_geojson?.drawing_polygon?.length >= 3 || z.surveyed_boundary);
  const hasScene = Boolean(layout || latestVersions.length > 0 || displayBoundaries.length > 0 || hasAnyMappedZone || sceneDevices.length > 0);

  const selectedZoneData = zones.find(z => z.id === selectedZone);
  const selectedSceneZone = sceneZones.find(z => z.id === selectedZone);
  const selectedZoneOverview = overview?.zones?.find(z => z.id === selectedZone);
  const selectedZoneCapture = captures
    .filter(c => c.zone_id === selectedZone)
    .sort((a, b) => b.capture_date.localeCompare(a.capture_date))[0];
  const selectedDevice = sceneDevices.find(d => d.id === selectedDeviceId) || null;
  const currentCompareVersion = comparison ? availableByZone.get(comparison.zoneId)?.[0] : null;
  const pastCompareVersion = comparison
    ? availableByZone.get(comparison.zoneId)?.find(v => v.id === comparison.versionId)
    : null;

  const selectedActivity = selectedZoneOverview?.latest?.states?.activity_type
    || selectedZoneOverview?.latest?.metrics?.activity_type
    || 'No activity data';

  function formatPrimaryReading(device) {
    const m = device?.latest_metrics || {};
    const entries = [
      ['pm25_ug_m3', 'PM2.5', 'µg/m³'],
      ['pm10_ug_m3', 'PM10', 'µg/m³'],
      ['temperature_c', 'Temperature', '°C'],
      ['humidity_pct', 'Humidity', '%'],
      ['wind_speed_kmh', 'Wind speed', 'km/h'],
      ['soil_moisture_pct', 'Soil moisture', '%'],
      ['gas_ppm', 'Gas', 'ppm'],
      ['gas_raw_pct', 'Gas', '%'],
      ['tank_level_pct', 'Tank level', '%'],
      ['water_flow_lpm', 'Water flow', 'L/min'],
      ['vibration_g', 'Vibration', 'g'],
      ['noise_db', 'Noise', 'dB'],
    ];
    for (const [key, label, unit] of entries) {
      if (m[key] != null) return `${label}: ${m[key]} ${unit}`;
    }
    const firstKey = Object.keys(m)[0];
    if (firstKey) return `${firstKey.replaceAll('_', ' ')}: ${String(m[firstKey])}`;
    return 'No live reading';
  }

  function chooseZone(zoneId) {
    setSelectedZone(zoneId);
    setSelectedDeviceId(null);
  }

  function reconstructionSummary(z) {
    if (!z) return '';
    if (z.reconstruction_mode === 'PUBLISHED_3D_MESH') return 'Metric 3D mesh/splat reconstruction published and aligned.';
    if (z.reconstruction_mode === 'IMAGE_BASED_3D') return `Image-based 3D spatial relief built from ${z.photo_count} real site photo(s) + site drawing boundary.`;
    if (z.reconstruction_mode === 'IMAGE_BASED_3D_UNBOUNDED') return `${z.photo_count} photo(s) uploaded, but zone boundary is not yet mapped on the site drawing in Site Management → Zones.`;
    if (z.reconstruction_mode === 'INSUFFICIENT_PHOTOS') return '1 photograph uploaded — insufficient for multi-view 3D reconstruction. Upload 2–3 overlapping photos in Site Management → Photo Updates.';
    return 'No real-life ground photographs uploaded yet for this zone.';
  }

  async function publishVersion(versionId) {
    setActionError('');
    try {
      const response = await fetch(`${API}/api/v1/reconstruction-versions/${versionId}/publish`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      });
      const result = await response.json();
      if (!response.ok) {
        setActionError(result.detail || 'Could not publish the reconstruction.');
        return;
      }
      setSiteData(current => ({
        ...current,
        versions: current.versions.map(item => item.id === versionId
          ? { ...item, status: 'PUBLISHED', published_at: result.published_at, model_url: `${API}/api/v1/reconstruction-versions/${versionId}/model` }
          : item.status === 'PUBLISHED' && item.zone_id === result.zone_id
            ? { ...item, status: 'ARCHIVED' }
            : item)
      }));
      setVersionChoice(current => ({ ...current, [result.zone_id]: versionId }));
    } catch (requestError) {
      setActionError(requestError.message || 'Could not publish the reconstruction.');
    }
  }

  return (
    <div className="site-viewer-layout">
      <section className="panel site-viewer-panel">
        <div className="panel-head">
          <div>
            <small>UNIFIED 3D CONSTRUCTION SITE VIEW</small>
            <h2>{site?.name || 'Construction site'} {layout ? `· ${layout.filename}` : ''}</h2>
          </div>
          <div className="site-view-controls" aria-label="Viewer controls">
            <div className="viewer-camera-buttons" role="group" aria-label="Camera preset">
              <button className={cameraMode === 'AERIAL' ? 'selected' : ''} type="button" onClick={() => setCameraMode('AERIAL')}>Aerial 3D</button>
              <button className={cameraMode === 'TOP' ? 'selected' : ''} type="button" onClick={() => setCameraMode('TOP')}>Top plan</button>
              <button className={cameraMode === 'GROUND' ? 'selected' : ''} type="button" onClick={() => setCameraMode('GROUND')}>Ground</button>
            </div>
            <span>Drag to rotate · scroll to zoom · right-drag to pan · click zone or sensor</span>
            <select value={selectedZone} onChange={event => chooseZone(event.target.value)} aria-label="Select a site zone">
              <option value="ALL">Entire site · all zones</option>
              {zones.map(zone => <option key={zone.id} value={zone.id}>{zone.zone_code} · {zone.name}</option>)}
            </select>
          </div>
        </div>

        {loading ? (
          <div className="site-viewer-empty">Loading unified 3D construction site…</div>
        ) : error ? (
          <div className="site-viewer-empty capture-error" role="alert">{error}</div>
        ) : hasScene ? (
          <div style={{ position: 'relative' }}>
            <Suspense fallback={<div className="site-viewer-empty">Loading 3D rendering engine…</div>}>
              <ThreeScene
                layout={layout}
                aerialPhotos={scenePayload?.aerial_photos || EMPTY_LIST}
                zones={sceneZones}
                devices={sceneDevices}
                versions={latestVersions}
                boundaries={displayBoundaries}
                token={token}
                selectedZone={selectedZone}
                selectedDeviceId={selectedDeviceId}
                cameraMode={cameraMode}
                onSelectZone={zid => chooseZone(zid)}
                onSelectDevice={did => {
                  setSelectedDeviceId(did);
                  const dev = sceneDevices.find(d => d.id === did);
                  if (dev?.zone_id) setSelectedZone(dev.zone_id);
                }}
                onHoverDevice={setHoveredDevice}
              />
            </Suspense>
            {hoveredDevice?.device && (
              <div
                role="tooltip"
                style={{
                  position: 'absolute',
                  left: Math.max(12, hoveredDevice.x + 14),
                  top: Math.max(12, hoveredDevice.y - 14),
                  zIndex: 20,
                  pointerEvents: 'none',
                  minWidth: 210,
                  maxWidth: 280,
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: '#173d39f2',
                  color: '#fff',
                  boxShadow: '0 8px 24px rgba(0,0,0,0.22)',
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
        ) : (
          <div className="site-viewer-empty">
            <b>Site drawing and zone photos required for 3D site reconstruction</b>
            <span>Upload the complete construction site drawing and map zone boundaries in <b>Site Management → Zones</b>, then upload 2–3 ground-level photographs per zone in <b>Site Management → Photo Updates</b>.</span>
          </div>
        )}

        {/* Sensor Type Color Code Legend (no individual sensor labels) */}
        <div className="zone-legend" style={{ marginTop: 10 }}>
          <small style={{ fontWeight: 800, color: '#52695f', alignSelf: 'center', marginRight: 4 }}>SENSOR COLOR CODE:</small>
          {SENSOR_TYPE_LEGEND.map(item => (
            <span
              key={item.key}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                border: '1px solid #e3e9e5',
                borderRadius: 999,
                background: '#fff',
                padding: '5px 10px',
                color: '#315e57',
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              <i style={{ width: 9, height: 9, borderRadius: '50%', backgroundColor: item.color }} />
              {item.label}
            </span>
          ))}
        </div>

        {/* Zone Legend */}
        {sceneZones.length > 0 && (
          <div className="zone-legend">
            <small style={{ fontWeight: 800, color: '#52695f', alignSelf: 'center', marginRight: 4 }}>ZONES:</small>
            {sceneZones.map(zone => {
              const hasBoundary = Boolean(zone.surveyed_boundary || zone.boundary_geojson?.drawing_polygon?.length >= 3);
              return (
                <button
                  type="button"
                  key={zone.id}
                  className={selectedZone === 'ALL' || selectedZone === zone.id ? 'active' : ''}
                  onClick={() => chooseZone(zone.id)}
                >
                  <i style={{ backgroundColor: hasBoundary ? colorForZone(zone.zone_code) : '#cbd3cf' }} />
                  {zone.zone_code} · {zone.name}
                  <small>{hasBoundary ? `${zone.photo_count} photo(s)` : 'unmapped boundary'}</small>
                </button>
              );
            })}
          </div>
        )}

        {/* Device Inspector */}
        {selectedDevice && (
          <div className="zone-detail-panel" style={{ borderLeft: '4px solid #17645f' }}>
            <header>
              <span className="zone-color-key" style={{ backgroundColor: selectedDevice.status === 'CONNECTED' ? '#2fa66c' : '#e09434' }} />
              <div>
                <small>DEVICE / SENSOR · {selectedDevice.device_uid}</small>
                <b>{selectedDevice.name} ({selectedDevice.device_type})</b>
              </div>
              <button className="role-link" type="button" onClick={() => setSelectedDeviceId(null)}>Close</button>
            </header>
            <div className="zone-detail-grid">
              <div><small>Status</small><b>{selectedDevice.status}</b></div>
              <div><small>Source type</small><b>{selectedDevice.source_type}</b></div>
              <div><small>Assigned zone</small><b>{zones.find(z => z.id === selectedDevice.zone_id)?.name || 'Unassigned'}</b></div>
              <div><small>Last seen</small><b>{selectedDevice.last_seen_at ? new Date(selectedDevice.last_seen_at).toLocaleString() : 'No data'}</b></div>
              <div><small>Calibration due</small><b>{selectedDevice.calibration_due || 'Not set'}</b></div>
              <div><small>Position source</small><b>{selectedDevice.metadata?.drawing_uv ? 'Pinned on site drawing' : 'Zone centroid placement'}</b></div>
              {Object.entries(selectedDevice.latest_metrics || {}).slice(0, 4).map(([k, v]) => (
                <div key={k}><small>{k.replaceAll('_', ' ')}</small><b>{String(v)}</b></div>
              ))}
            </div>
          </div>
        )}

        {/* Selected Zone Inspector + Uploaded Ground Photos */}
        {selectedZoneData && (
          <div className="zone-detail-panel">
            <header>
              <span className="zone-color-key" style={{ backgroundColor: colorForZone(selectedZoneData.zone_code) }} />
              <div><small>{selectedZoneData.zone_code} · {selectedZoneData.id}</small><b>{selectedZoneData.name}</b></div>
              <button className="role-link" type="button" onClick={() => chooseZone('ALL')}>Show full site</button>
            </header>
            <p className="zone-boundary-note" style={{ marginBottom: 10, color: '#315e57', fontWeight: 600 }}>
              {reconstructionSummary(selectedSceneZone)}
            </p>
            <div className="zone-detail-grid">
              <div><small>Zone type</small><b>{selectedZoneData.type || 'Not recorded'}</b></div>
              <div><small>Activity</small><b>{selectedActivity}</b></div>
              <div><small>Environmental risk</small><b>{selectedZoneData.risk || 'Unknown'}</b></div>
              <div><small>PM2.5</small><b>{selectedZoneData.pm25 == null ? 'No data' : `${selectedZoneData.pm25} µg/m³`}</b></div>
              <div><small>PM10</small><b>{selectedZoneData.pm10 == null ? 'No data' : `${selectedZoneData.pm10} µg/m³`}</b></div>
              <div><small>Assigned devices</small><b>{sceneDevices.filter(d => d.zone_id === selectedZoneData.id).length}</b></div>
              <div><small>Photos uploaded</small><b>{selectedSceneZone?.photo_count ?? 0}</b></div>
              <div><small>Latest capture</small><b>{selectedZoneCapture?.capture_date || 'None'}</b></div>
            </div>

            {selectedSceneZone?.photos?.length > 0 && (
              <div style={{ marginTop: 14 }}>
                <small style={{ display: 'block', fontWeight: 800, color: '#52695f', marginBottom: 8, textTransform: 'uppercase' }}>
                  Ground-level photographs for {selectedZoneData.zone_code}
                </small>
                <div className="zone-photo-strip">
                  {selectedSceneZone.photos.map(photo => (
                    <div key={photo.id} className="zone-photo-card" onClick={() => setLightboxPhoto(photo)}>
                      <AuthImage url={photo.download_url} token={token} alt={photo.title} className="zone-photo-thumb" />
                      <small>{photo.title || photo.file_name}</small>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {actionError && <p className="capture-message capture-error" role="alert">{actionError}</p>}
      </section>

      {lightboxPhoto && (
        <div className="dialog-overlay" onClick={() => setLightboxPhoto(null)}>
          <div className="dialog" style={{ maxWidth: 720 }} onClick={e => e.stopPropagation()}>
            <header>
              <div>
                <EyebrowSmall>{lightboxPhoto.media_type}</EyebrowSmall>
                <h2>{lightboxPhoto.title || lightboxPhoto.file_name}</h2>
              </div>
              <button type="button" onClick={() => setLightboxPhoto(null)}>×</button>
            </header>
            <AuthImage url={lightboxPhoto.download_url} token={token} alt={lightboxPhoto.title} className="lightbox-img" />
            {lightboxPhoto.description && <p style={{ marginTop: 10, color: '#52695f' }}>{lightboxPhoto.description}</p>}
          </div>
        </div>
      )}

      {availableByZone.size > 0 && (
        <section className="panel">
          <div className="panel-head">
            <div>
              <small>APPROVED METRIC 3D ASSETS</small>
              <h2>Published zone reconstructions</h2>
            </div>
          </div>
          {Array.from(availableByZone.entries()).map(([zoneId, history]) => {
            const current = history[0];
            const compareId = comparisonChoice[zoneId] || '';
            return (
              <article className="reconstruction-history-row" key={zoneId}>
                <div className="reconstruction-row">
                  <div>
                    <b>{current.zone_name}</b>
                    <small>Latest · Version {current.version} · capture {current.capture_date}</small>
                  </div>
                  <select
                    value={versionChoice[zoneId] || current.id}
                    onChange={event => setVersionChoice(value => ({ ...value, [zoneId]: event.target.value }))}
                  >
                    {history.map(item => (
                      <option key={item.id} value={item.id}>Version {item.version} · {item.status} · {item.capture_date}</option>
                    ))}
                  </select>
                </div>
                {history.length > 1 && (
                  <div className="reconstruction-compare-control">
                    <label>
                      Compare latest with
                      <select
                        value={compareId}
                        onChange={event => setComparisonChoice(value => ({ ...value, [zoneId]: event.target.value }))}
                      >
                        <option value="">Choose earlier version</option>
                        {history.slice(1).map(item => (
                          <option key={item.id} value={item.id}>Version {item.version} · {item.capture_date}</option>
                        ))}
                      </select>
                    </label>
                    <button
                      className="role-link"
                      type="button"
                      disabled={!compareId}
                      onClick={() => {
                        chooseZone(zoneId);
                        setComparison({ zoneId, versionId: compareId });
                      }}
                    >
                      Compare side-by-side
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </section>
      )}

      {comparison && currentCompareVersion && pastCompareVersion && (
        <section className="panel version-comparison">
          <div className="panel-head">
            <div>
              <small>VISUAL VERSION COMPARISON · {currentCompareVersion.zone_name}</small>
              <h2>Latest and previous reconstruction</h2>
            </div>
            <button className="role-link" type="button" onClick={() => setComparison(null)}>Close comparison</button>
          </div>
          <div className="comparison-scenes">
            {[currentCompareVersion, pastCompareVersion].map(version => (
              <div className="comparison-scene" key={version.id}>
                <b>Version {version.version} · {version.capture_date}</b>
                <Suspense fallback={<div className="site-viewer-empty">Loading version…</div>}>
                  <ThreeScene
                    key={version.id}
                    layout={layout}
                    zones={sceneZones.filter(z => z.id === comparison.zoneId)}
                    devices={[]}
                    versions={[version]}
                    boundaries={boundaries.filter(b => b.zone_id === comparison.zoneId && b.reference_id === version.spatial_alignment.reference_id)}
                    token={token}
                    selectedZone={comparison.zoneId}
                    cameraMode={cameraMode}
                  />
                </Suspense>
              </div>
            ))}
          </div>
        </section>
      )}

      {reviewVersions.length > 0 && (
        <section className="panel">
          <div className="panel-head">
            <div>
              <small>MANAGER APPROVAL REQUIRED</small>
              <h2>Reconstructions awaiting review</h2>
            </div>
          </div>
          {reviewVersions.map(version => (
            <article className="reconstruction-row" key={version.id}>
              <div>
                <b>{version.zone_name} · Version {version.version}</b>
                <small>
                  Capture {new Date(`${version.capture_date}T00:00:00`).toLocaleDateString()}
                  {version.quality_score == null ? ' · Processor did not provide a quality score' : ` · Quality score ${version.quality_score}`}
                </small>
              </div>
              {['SITE_MANAGER', 'CUSTOMER_MANAGER'].includes(user?.role) && (
                <button className="button button-primary" type="button" onClick={() => publishVersion(version.id)}>
                  Publish reviewed version
                </button>
              )}
            </article>
          ))}
        </section>
      )}
    </div>
  );
}

function EyebrowSmall({ children }) {
  return <div className="eyebrow">{children}</div>;
}
