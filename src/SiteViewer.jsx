import { lazy, Suspense, useEffect, useMemo, useState } from 'react';

const API = import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? 'http://localhost:8000' : '');
const EMPTY_LIST = [];
const ThreeScene = lazy(() => import('./SiteScene.jsx'));

export default function SiteViewer({ site, zones, overview, token, user }) {
  const [siteData, setSiteData] = useState({ siteId: null, versions: [], captures: [], boundaries: [], error: '' });
  const [selectedZone, setSelectedZone] = useState('ALL');
  const [versionChoice, setVersionChoice] = useState({});
  const [comparisonChoice, setComparisonChoice] = useState({});
  const [comparison, setComparison] = useState(null);
  const [cameraMode, setCameraMode] = useState('AERIAL');
  const [actionError, setActionError] = useState('');

  useEffect(() => {
    if (!site?.id || !token) return undefined;
    const controller = new AbortController();
    let refreshing = false;
    async function refresh() {
      if (refreshing) return;
      refreshing = true;
      try {
        const responses = await Promise.all([
          fetch(`${API}/api/v1/sites/${site.id}/reconstructions`, {
            headers: { Authorization: `Bearer ${token}` },
            signal: controller.signal
          }),
          fetch(`${API}/api/v1/sites/${site.id}/captures`, {
            headers: { Authorization: `Bearer ${token}` },
            signal: controller.signal
          }),
          fetch(`${API}/api/v1/sites/${site.id}/zone-boundaries`, {
            headers: { Authorization: `Bearer ${token}` },
            signal: controller.signal
          })
        ]);
        const [modelData, captureData, boundaryData] = await Promise.all(responses.map(response => response.json()));
        if (!responses[0].ok) throw new Error(modelData.detail || 'Could not load reconstruction history');
        if (!responses[1].ok) throw new Error(captureData.detail || 'Could not load capture status');
        if (!responses[2].ok) throw new Error(boundaryData.detail || 'Could not load zone boundaries');
        setSiteData(current => {
          const unchanged = current.siteId === site.id
            && current.error === ''
            && JSON.stringify(current.versions) === JSON.stringify(modelData)
            && JSON.stringify(current.captures) === JSON.stringify(captureData)
            && JSON.stringify(current.boundaries) === JSON.stringify(boundaryData);
          return unchanged ? current : {
            siteId: site.id,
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
  }, [site?.id, token]);

  const loading = Boolean(site?.id && siteData.siteId !== site.id);
  const error = siteData.siteId === site?.id ? siteData.error : '';
  const versions = siteData.siteId === site?.id ? siteData.versions : EMPTY_LIST;
  const captures = siteData.siteId === site?.id ? siteData.captures : EMPTY_LIST;
  const boundaries = siteData.siteId === site?.id ? siteData.boundaries : EMPTY_LIST;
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

  const selectedCaptures = captures.filter(capture => capture.reconstruction_status && capture.reconstruction_status !== 'PUBLISHED');
  const selectedZoneData = zones.find(zone => zone.id === selectedZone);
  const selectedZoneOverview = overview?.zones?.find(zone => zone.id === selectedZone);
  const selectedZoneCapture = captures
    .filter(capture => capture.zone_id === selectedZone)
    .sort((a, b) => b.capture_date.localeCompare(a.capture_date))[0];
  const selectedZoneBoundary = boundaries.find(boundary => boundary.zone_id === selectedZone);
  const currentCompareVersion = comparison ? availableByZone.get(comparison.zoneId)?.[0] : null;
  const pastCompareVersion = comparison
    ? availableByZone.get(comparison.zoneId)?.find(version => version.id === comparison.versionId)
    : null;
  const hasScene = latestVersions.length > 0 || displayBoundaries.length > 0;
  const selectedActivity = selectedZoneOverview?.latest?.states?.activity_type
    || selectedZoneOverview?.latest?.metrics?.activity_type
    || 'No activity data';
  const selectedLatestVersion = selectedZoneData
    ? availableByZone.get(selectedZoneData.id)?.[0]
    : null;
  const selectedZoneBoundaryAligned = selectedZoneBoundary && (
    !selectedLatestVersion
    || selectedZoneBoundary.reference_id === selectedLatestVersion.spatial_alignment.reference_id
  );
  const displayBoundaries = useMemo(() => boundaries.filter(boundary => {
    const model = latestVersions.find(version => version.zone_id === boundary.zone_id);
    return !model || boundary.reference_id === model.spatial_alignment.reference_id;
  }), [boundaries, latestVersions]);
  const groundCoverage = selectedZone === 'ALL'
    ? latestVersions.length > 0
    : latestVersions.some(version => version.zone_id === selectedZone);

  function zoneColor(zoneCode) {
    const palette = ['#36a89c', '#e58c45', '#8474c9', '#d56f87', '#7d9d3e', '#4288c8'];
    const index = [...String(zoneCode || '')].reduce((sum, character) => sum + character.charCodeAt(0), 0);
    return palette[index % palette.length];
  }

  function chooseZone(zoneId) {
    setSelectedZone(zoneId);
    if (zoneId === 'ALL' ? latestVersions.length === 0 : !latestVersions.some(version => version.zone_id === zoneId)) {
      setCameraMode('AERIAL');
    }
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
            <small>PHOTO-DRIVEN RECONSTRUCTION</small>
            <h2>{site?.name || 'Construction site'}</h2>
          </div>
          <div className="site-view-controls" aria-label="Viewer controls">
            <div className="viewer-camera-buttons" role="group" aria-label="Camera preset">
              <button className={cameraMode === 'AERIAL' ? 'selected' : ''} type="button" onClick={() => setCameraMode('AERIAL')}>Aerial</button>
              <button
                className={cameraMode === 'GROUND' ? 'selected' : ''}
                type="button"
                disabled={!groundCoverage}
                title={groundCoverage ? 'Use only where the model has coverage' : 'No published model covers this selection'}
                onClick={() => setCameraMode('GROUND')}
              >Ground</button>
            </div>
            <span>Drag to rotate · scroll to zoom · right-drag to pan</span>
            <select value={selectedZone} onChange={event => chooseZone(event.target.value)} aria-label="Select a site zone">
              <option value="ALL">Entire site · all zones</option>
              {zones.map(zone => <option key={zone.id} value={zone.id}>{zone.zone_code} · {zone.name}</option>)}
            </select>
          </div>
        </div>
        {loading ? (
          <div className="site-viewer-empty">Loading published site reconstructions…</div>
        ) : error ? (
          <div className="site-viewer-empty capture-error" role="alert">{error}</div>
        ) : hasScene ? (
          <Suspense fallback={<div className="site-viewer-empty">Loading the 3D rendering engine…</div>}>
            <ThreeScene
              key={`${latestVersions.map(version => version.id).join(',')}:${displayBoundaries.map(boundary => boundary.updated_at).join(',')}`}
              versions={latestVersions}
              boundaries={displayBoundaries}
              token={token}
              selectedZone={selectedZone}
              cameraMode={cameraMode}
            />
          </Suspense>
        ) : (
          <div className="site-viewer-empty">
            <b>No published 3D reconstructions yet</b>
            <span>Models appear here only after processing from this site’s real captures, spatial alignment, and manager publication review.</span>
            <span>No surveyed zone boundaries are available to draw yet.</span>
          </div>
        )}
        {selectedZoneData && (
          <div className="zone-detail-panel">
            <header>
              <span className="zone-color-key" style={{ backgroundColor: zoneColor(selectedZoneData.zone_code) }} />
              <div><small>{selectedZoneData.zone_code} · {selectedZoneData.id}</small><b>{selectedZoneData.name}</b></div>
              <button className="role-link" type="button" onClick={() => chooseZone('ALL')}>Show full site</button>
            </header>
            <div className="zone-detail-grid">
              <div><small>Activity</small><b>{selectedActivity}</b></div>
              <div><small>Construction stage</small><b>{site?.phase || 'Not recorded'}</b></div>
              <div><small>Zone type</small><b>{selectedZoneData.type || 'Not recorded'}</b></div>
              <div><small>Latest capture</small><b>{selectedZoneCapture?.capture_date || 'No captures'}</b></div>
              <div><small>Latest approved model</small><b>{selectedLatestVersion ? `Version ${selectedLatestVersion.version} · ${selectedLatestVersion.capture_date}` : 'None published'}</b></div>
              <div><small>Latest job status</small><b>{selectedZoneCapture?.reconstruction_status?.replaceAll('_', ' ') || 'No job'}</b></div>
              <div><small>Environmental risk</small><b>{selectedZoneData.risk || 'Unknown'}</b></div>
              <div><small>PM2.5</small><b>{selectedZoneData.pm25 == null ? 'No data' : `${selectedZoneData.pm25} µg/m³`}</b></div>
              <div><small>PM10</small><b>{selectedZoneData.pm10 == null ? 'No data' : `${selectedZoneData.pm10} µg/m³`}</b></div>
              <div><small>Monitoring updated</small><b>{selectedZoneData.lastUpdated ? new Date(selectedZoneData.lastUpdated).toLocaleString() : 'No monitoring data'}</b></div>
            </div>
            {!selectedZoneBoundary && <p className="zone-boundary-note">No surveyed 3D boundary is recorded for this zone; no boundary is drawn.</p>}
            {selectedZoneBoundary && !selectedZoneBoundaryAligned && (
              <p className="zone-boundary-note">Boundary reference differs from this model’s alignment reference; the outline is omitted to avoid a false position.</p>
            )}
            {selectedZoneBoundaryAligned && <p className="zone-boundary-note">Boundary reference: {selectedZoneBoundary.reference_id}</p>}
          </div>
        )}
        {zones.length > 0 && (
          <div className="zone-legend">
            {zones.map(zone => {
              const boundary = boundaries.find(item => item.zone_id === zone.id);
              const isAligned = displayBoundaries.some(item => item.zone_id === zone.id);
              return (
              <button
                type="button"
                key={zone.id}
                className={selectedZone === 'ALL' || selectedZone === zone.id ? 'active' : ''}
                onClick={() => chooseZone(zone.id)}
              >
                <i style={{ backgroundColor: isAligned ? zoneColor(zone.zone_code) : '#cbd3cf' }} />
                {zone.zone_code} · {zone.name}
                <small>{isAligned ? 'boundary mapped' : boundary ? 'alignment mismatch' : 'boundary unavailable'}</small>
              </button>
              );
            })}
          </div>
        )}
        {actionError && <p className="capture-message capture-error" role="alert">{actionError}</p>}
      </section>

      <section className="panel">
        <div className="panel-head">
          <div>
            <small>APPROVED MODEL HISTORY</small>
            <h2>Zone reconstructions</h2>
          </div>
        </div>
        {Array.from(availableByZone.entries()).length ? Array.from(availableByZone.entries()).map(([zoneId, history]) => {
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
                  aria-label={`Displayed reconstruction version for ${current.zone_name}`}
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
                      aria-label={`Historical comparison version for ${current.zone_name}`}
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
        }) : (
          <div className="role-empty">No published versions to compare.</div>
        )}
      </section>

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
                    versions={[version]}
                    boundaries={boundaries.filter(boundary => (
                      boundary.zone_id === comparison.zoneId
                      && boundary.reference_id === version.spatial_alignment.reference_id
                    ))}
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

      <section className="panel reconstruction-jobs">
        <div className="panel-head">
          <div>
            <small>CAPTURE PROCESSING</small>
            <h2>Recent reconstruction jobs</h2>
          </div>
        </div>
        {selectedCaptures.slice(0, 8).map(capture => (
          <article className="reconstruction-row" key={capture.id}>
            <div>
              <b>{capture.zone_name}</b>
              <small>{new Date(`${capture.capture_date}T00:00:00`).toLocaleDateString()} · {capture.photo_count} photo(s)</small>
            </div>
            <span className={`capture-status status-${capture.reconstruction_status.toLowerCase().replaceAll('_', '-')}`}>
              {capture.reconstruction_status.replaceAll('_', ' ')}
            </span>
          </article>
        ))}
        {!selectedCaptures.length && <div className="role-empty">No pending reconstruction jobs.</div>}
      </section>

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
                <small>Alignment reference: {version.spatial_alignment.reference_type} · {version.spatial_alignment.reference_id}</small>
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
