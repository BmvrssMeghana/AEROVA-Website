import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity, AlertCircle, Building2, CheckCircle2, Droplets,
  Radio, RefreshCw, ShieldAlert
} from 'lucide-react';
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend,
  Pie, PieChart, RadialBar, RadialBarChart, ResponsiveContainer,
  Tooltip, Treemap, XAxis, YAxis
} from 'recharts';
import './OverviewDashboards.css';

const API = import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? 'http://localhost:8000' : '');
const RISK_COLORS = { CRITICAL: '#ef4444', HIGH: '#f97316', MODERATE: '#eab308', LOW: '#16a34a', UNKNOWN: '#64748b' };
const HEAT_BG = { CRITICAL: '#fee2e2', HIGH: '#ffedd5', MODERATE: '#fef9c3', LOW: '#dcfce7', UNKNOWN: '#f1f5f9' };

export default function CustomerOverviewDashboard({ token, organizationId, sites, onOpenSite }) {
  const [range, setRange] = useState('All');
  const [siteId, setSiteId] = useState('ALL');
  const [zoneId, setZoneId] = useState('ALL');
  const [refreshSec, setRefreshSec] = useState(0);
  const [hiddenSeries, setHiddenSeries] = useState({});
  const [bi, setBi] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!organizationId || !token) return;
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ range });
      if (siteId !== 'ALL') params.set('site_id', siteId);
      if (zoneId !== 'ALL') params.set('zone_id', zoneId);
      const res = await fetch(`${API}/api/v1/organizations/${organizationId}/bi-overview?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.detail || 'Unable to load organisation overview');
      setBi(json);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [token, organizationId, range, siteId, zoneId]);

  useEffect(() => {
    load();
    if (!refreshSec) return undefined;
    const t = setInterval(load, refreshSec * 1000);
    return () => clearInterval(t);
  }, [load, refreshSec]);

  const availableZones = useMemo(() => {
    const all = bi?.filter_zones || [];
    return siteId === 'ALL' ? all : all.filter(z => z.site_id === siteId);
  }, [bi, siteId]);

  function openProjectWorkspace(targetSiteId, tab) {
    const found = sites.find(s => s.id === targetSiteId) || sites[0];
    if (found && onOpenSite) onOpenSite(found, tab || 'overview');
  }

  const ph = bi?.project_health || {};
  const waterTreemap = (bi?.project_breakdown || []).map(p => ({
    name: `${p.project_code} (${p.water_used_litres}L)`,
    size: Math.max(10, p.water_used_litres + p.water_saved_litres),
  }));

  return (
    <div>
      {/* Header & Filters */}
      <header className="bi-header">
        <div className="bi-controls">
          <select className="role-select" value={siteId} onChange={e => { setSiteId(e.target.value); setZoneId('ALL'); }} aria-label="Select Project">
            <option value="ALL">All Projects ({sites.length})</option>
            {(bi?.filter_projects || sites).map(s => <option key={s.id} value={s.id}>{s.name} ({s.project_code})</option>)}
          </select>

          <select className="role-select" value={zoneId} onChange={e => setZoneId(e.target.value)} aria-label="Select Zone">
            <option value="ALL">All Zones</option>
            {availableZones.map(z => <option key={z.id} value={z.id}>{z.zone_code} · {z.name}</option>)}
          </select>

          <select className="role-select" value={range} onChange={e => setRange(e.target.value)} aria-label="Time filter">
            <option value="Today">Today</option>
            <option value="7d">Last 7 Days</option>
            <option value="30d">Last 30 Days</option>
            <option value="All">All Time</option>
          </select>

          <select className="role-select" value={refreshSec} onChange={e => setRefreshSec(Number(e.target.value))} aria-label="Auto refresh">
            <option value={0}>Auto: Off</option>
            <option value={15}>15s</option>
            <option value={30}>30s</option>
          </select>

          <span className={`bi-freshness ${bi?.data_connection_status === 'OFFLINE' ? 'offline' : bi?.data_connection_status === 'STALE' ? 'stale' : ''}`}>
            <i />
            {bi?.data_connection_status || 'CHECKING'}
            {bi?.last_updated_at ? ` · ${new Date(bi.last_updated_at).toLocaleTimeString()}` : ''}
          </span>

          <button type="button" className="role-secondary" onClick={load} disabled={loading}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </header>

      {error && (
        <div className="role-message" style={{ marginBottom: 14 }}>
          <AlertCircle size={16} /> {error}
          <button type="button" className="role-link" onClick={load}>Retry</button>
        </div>
      )}

      {loading && !bi ? (
        <div className="bi-card"><p className="role-muted">Loading organisation operations…</p></div>
      ) : (
        <>
          {/* STRICTLY ONE SINGLE ROW — 8 Customer Manager KPIs */}
          <section className="bi-exec-strip" aria-label="Organisation KPIs">
            <button type="button" className="bi-exec-tile" onClick={() => openProjectWorkspace(siteId !== 'ALL' ? siteId : sites[0]?.id, 'overview')}>
              <small>Assigned Projects <Building2 size={13} /></small>
              <strong>{bi?.projects ?? 0}</strong>
              <span>Portfolio scope</span>
            </button>
            <button type="button" className="bi-exec-tile" onClick={() => openProjectWorkspace(siteId !== 'ALL' ? siteId : sites[0]?.id, 'overview')}>
              <small>Active Projects <Activity size={13} /></small>
              <strong>{bi?.active_projects ?? 0}</strong>
              <span>Operational</span>
            </button>
            <button type="button" className="bi-exec-tile" onClick={() => openProjectWorkspace(siteId !== 'ALL' ? siteId : sites[0]?.id, 'monitoring')}>
              <small>Connected Sensors <Radio size={13} /></small>
              <strong>{bi?.connected_devices ?? 0}/{bi?.total_devices ?? 0}</strong>
              <span>Live fleet</span>
            </button>
            <button type="button" className="bi-exec-tile" onClick={() => openProjectWorkspace(siteId !== 'ALL' ? siteId : sites[0]?.id, 'monitoring')}>
              <small>Average PM10 <Activity size={13} /></small>
              <strong>{bi?.avg_pm10 != null ? `${bi.avg_pm10}` : '—'}</strong>
              <span>µg/m³</span>
            </button>
            <button type="button" className="bi-exec-tile" onClick={() => openProjectWorkspace(siteId !== 'ALL' ? siteId : sites[0]?.id, 'monitoring')}>
              <small>Average PM2.5 <Activity size={13} /></small>
              <strong>{bi?.avg_pm25 != null ? `${bi.avg_pm25}` : '—'}</strong>
              <span>µg/m³</span>
            </button>
            <button type="button" className="bi-exec-tile" onClick={() => openProjectWorkspace(siteId !== 'ALL' ? siteId : sites[0]?.id, 'monitoring')}>
              <small>Crit/High Alerts <ShieldAlert size={13} /></small>
              <strong>{bi?.open_critical_high_alerts ?? 0}</strong>
              <span>{bi?.open_alerts ?? 0} unresolved</span>
            </button>
            <button type="button" className="bi-exec-tile" onClick={() => openProjectWorkspace(siteId !== 'ALL' ? siteId : sites[0]?.id, 'interventions')}>
              <small>Active Interv. <CheckCircle2 size={13} /></small>
              <strong>{bi?.active_interventions ?? 0}</strong>
              <span>{bi?.pending_interventions ?? 0} pending</span>
            </button>
            <button type="button" className="bi-exec-tile" onClick={() => openProjectWorkspace(siteId !== 'ALL' ? siteId : sites[0]?.id, 'resources')}>
              <small>Water Saved <Droplets size={13} /></small>
              <strong>{Number(bi?.total_water_saved_litres || 0).toLocaleString()} L</strong>
              <span>Est. ₹{Number(bi?.estimated_cost_saved_inr || 0).toLocaleString()}</span>
            </button>
          </section>

          {/* Primary Analytical Band: Air-Quality Area Trend + Project Health Gauge + Zone Risk Donut */}
          <div className="bi-grid-3">
            <section className="bi-card">
              <div className="bi-card-head">
                <div>
                  <h2>Air-Quality Trend (µg/m³)</h2>
                  <small>Click legend to toggle</small>
                </div>
              </div>
              {bi?.pm_series?.length ? (
                <div style={{ width: '100%', height: 215 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={bi.pm_series}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="time" tick={{ fontSize: 10, fill: '#35544d' }} />
                      <YAxis tick={{ fontSize: 10, fill: '#35544d' }} />
                      <Tooltip />
                      <Legend onClick={e => setHiddenSeries(s => ({ ...s, [e.dataKey]: !s[e.dataKey] }))} wrapperStyle={{ cursor: 'pointer', fontSize: 12 }} />
                      <Area hide={!!hiddenSeries.pm10} type="monotone" dataKey="pm10" name="PM10 (µg/m³)" stroke="#ff6845" fill="#ff684522" strokeWidth={2} />
                      <Area hide={!!hiddenSeries.pm25} type="monotone" dataKey="pm25" name="PM2.5 (µg/m³)" stroke="#17645f" fill="#17645f22" strokeWidth={2} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="role-muted">No telemetry available for the selected filter.</p>
              )}

            </section>

            <section className="bi-card">
              <div className="bi-card-head">
                <div>
                  <h2>Project Health Score</h2>
                  <small>{ph.methodology}</small>
                </div>
                <span className="bi-pill">{ph.score ?? 0}%</span>
              </div>
              <div style={{ width: '100%', height: 170 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <RadialBarChart
                    innerRadius="30%"
                    outerRadius="95%"
                    data={[
                      { name: 'Operations', value: ph.operational_score ?? 0, fill: '#0ea5e9' },
                      { name: 'Sensors', value: ph.connectivity_score ?? 0, fill: '#17645f' },
                      { name: 'Environment', value: ph.environmental_score ?? 0, fill: '#16a34a' },
                    ]}
                    startAngle={180}
                    endAngle={0}
                  >
                    <RadialBar minAngle={15} background clockWise dataKey="value" />
                    <Tooltip />
                    <Legend iconSize={9} wrapperStyle={{ fontSize: 11 }} />
                  </RadialBarChart>
                </ResponsiveContainer>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: '#475569' }}>
                <span>Env: <b>{ph.environmental_score}%</b></span>
                <span>Sensors: <b>{ph.connectivity_score}%</b></span>
                <span>Ops: <b>{ph.operational_score}%</b></span>
              </div>
            </section>

            <section className="bi-card">
              <div className="bi-card-head">
                <div>
                  <h2>Zone Risk Distribution</h2>
                  <small>Across assigned sites</small>
                </div>
              </div>
              {bi?.zone_risk_breakdown?.length ? (
                <div style={{ width: '100%', height: 210 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={bi.zone_risk_breakdown} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={44} outerRadius={72} paddingAngle={3}>
                        {bi.zone_risk_breakdown.map(entry => (
                          <Cell key={entry.name} fill={RISK_COLORS[entry.name] || '#64748b'} />
                        ))}
                      </Pie>
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="role-muted">Awaiting zone risk calculations.</p>
              )}
            </section>
          </div>

          {/* Interactive Zone Pollution Heatmap + Project Water Treemap */}
          <div className="bi-grid-2">
            <section className="bi-card">
              <div className="bi-card-head">
                <div>
                  <h2>Interactive Zone Risk Matrix</h2>
                  <small>Click any zone cell to open its 3D Site Map workspace</small>
                </div>
              </div>
              <div className="bi-heatmap-grid">
                {(bi?.zone_risk_items || []).map(z => (
                  <button
                    key={z.zone_id}
                    type="button"
                    className="bi-heat-cell"
                    style={{ background: HEAT_BG[z.risk_level] || '#f8fafc', borderColor: RISK_COLORS[z.risk_level] || '#cbd5e1' }}
                    onClick={() => openProjectWorkspace(z.site_id, 'map')}
                  >
                    <div style={{ fontWeight: 800, fontSize: 12.5, color: '#153d39' }}>{z.zone_name}</div>
                    <div style={{ fontSize: 11, color: '#475569' }}>{z.site_name}</div>
                    <div style={{ marginTop: 4, fontSize: 11.5, fontWeight: 700, color: RISK_COLORS[z.risk_level] || '#334155' }}>
                      {z.risk_level} · PM10 {z.pm10 ?? '—'}
                    </div>
                  </button>
                ))}
                {!bi?.zone_risk_items?.length && <p className="role-muted">No zone readings available.</p>}
              </div>
            </section>

            <section className="bi-card">
              <div className="bi-card-head">
                <div>
                  <h2>Water Efficiency &amp; Consumption Treemap</h2>
                  <small>Consumed: {Number(bi?.total_water_used_litres || 0).toLocaleString()} L · Substitution: {bi?.freshwater_substitution_pct ?? 0}%</small>
                </div>
              </div>
              {waterTreemap.length ? (
                <div style={{ width: '100%', height: 175, marginBottom: 10 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <Treemap data={waterTreemap} dataKey="size" nameKey="name" stroke="#fff" fill="#17645f" />
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="role-muted">No water records available.</p>
              )}
              <div style={{ fontSize: 12, color: '#475569' }}>
                Freshwater: <b>{Number(bi?.freshwater_litres || 0).toLocaleString()} L</b> · Recycled: <b>{Number(bi?.recycled_water_litres || 0).toLocaleString()} L</b> · Tasks: <b>{bi?.pending_water_tasks ?? 0}</b> pending, <b>{bi?.completed_deliveries ?? 0}</b> delivered
              </div>
            </section>
          </div>

          {/* Action Required + Intervention Effectiveness + Activity Feed */}
          <div className="bi-grid-3">
            <section className="bi-card">
              <div className="bi-card-head">
                <div>
                  <h2>Action Required</h2>
                  <small>Prioritised operational exceptions</small>
                </div>
              </div>
              <div className="bi-list" style={{ maxHeight: 205, overflowY: 'auto' }}>
                {(bi?.needs_attention || []).map((item, idx) => (
                  <div key={idx} className="bi-list-row clickable" onClick={() => openProjectWorkspace(item.site_id, item.target)}>
                    <span>{item.title}</span>
                    <span className={`bi-pill ${item.severity === 'CRITICAL' ? 'crit' : item.severity === 'HIGH' ? 'high' : 'mod'}`}>
                      {item.severity}
                    </span>
                  </div>
                ))}
                {!bi?.needs_attention?.length && <p className="role-muted">No operational exceptions detected.</p>}
              </div>
            </section>

            <section className="bi-card">
              <div className="bi-card-head">
                <div>
                  <h2>Intervention Effectiveness</h2>
                  <small>Recorded actions &amp; PM10 outcomes</small>
                </div>
              </div>
              <div style={{ width: '100%', height: 195 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={(bi?.intervention_effectiveness || []).slice(0, 5)}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="status" tick={{ fontSize: 10, fill: '#35544d' }} />
                    <YAxis tick={{ fontSize: 10, fill: '#35544d' }} />
                    <Tooltip />
                    <Bar dataKey="water_used_litres" name="Water (L)" fill="#0ea5e9" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="bi-card">
              <div className="bi-card-head">
                <div>
                  <h2>Recent Organisation Activity</h2>
                  <small>Chronological event timeline</small>
                </div>
              </div>
              <div className="bi-list" style={{ maxHeight: 205, overflowY: 'auto' }}>
                {(bi?.recent_activity || []).slice(0, 6).map((ev, i) => (
                  <div key={i} className="bi-list-row" style={{ padding: '7px 10px' }}>
                    <span><b>{ev.action}</b> <small style={{ color: '#6b7b74' }}>· {ev.entity_type}</small></span>
                    <small style={{ color: '#6b7b74' }}>{ev.created_at ? new Date(ev.created_at).toLocaleDateString() : ''}</small>
                  </div>
                ))}
                {!bi?.recent_activity?.length && <p className="role-muted">No recent activity recorded.</p>}
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
