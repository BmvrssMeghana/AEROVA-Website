import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity, AlertCircle, Building2, ClipboardList, Download, Droplets,
  Radio, RefreshCw, ShieldAlert, Users, Waves
} from 'lucide-react';
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend,
  Pie, PieChart, RadialBar, RadialBarChart, ResponsiveContainer,
  Scatter, ScatterChart, Tooltip, Treemap, XAxis, YAxis, ZAxis
} from 'recharts';
import './OverviewDashboards.css';

const API = import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? 'http://localhost:8000' : '');
const RISK_COLORS = { CRITICAL: '#ef4444', HIGH: '#f97316', MODERATE: '#eab308', LOW: '#16a34a', UNKNOWN: '#64748b' };
const DRIVER_COLORS = ['#16a34a', '#0ea5e9', '#94a3b8'];

export default function AdminOverviewDashboard({ token, onNavigate }) {
  const [range, setRange] = useState('All');
  const [orgId, setOrgId] = useState('ALL');
  const [siteId, setSiteId] = useState('ALL');
  const [refreshSec, setRefreshSec] = useState(0);
  const [benchMetric, setBenchMetric] = useState('avg_pm10');
  const [hiddenSeries, setHiddenSeries] = useState({});
  const [bi, setBi] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedRiskCategory, setSelectedRiskCategory] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ range });
      if (orgId !== 'ALL') params.set('organization_id', orgId);
      if (siteId !== 'ALL') params.set('site_id', siteId);
      const res = await fetch(`${API}/api/v1/platform/bi-overview?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.detail || 'Unable to load command centre data');
      setBi(json);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [token, range, orgId, siteId]);

  useEffect(() => {
    load();
    if (!refreshSec) return undefined;
    const t = setInterval(load, refreshSec * 1000);
    return () => clearInterval(t);
  }, [load, refreshSec]);

  const filteredProjects = useMemo(() => {
    const all = bi?.filter_projects || [];
    return orgId === 'ALL' ? all : all.filter(p => p.organization_id === orgId);
  }, [bi, orgId]);

  function exportCsv() {
    const rows = bi?.customer_breakdown || [];
    const header = ['Organisation,Status,Projects,OnlineDevices,TotalDevices,OpenAlerts,Interventions,AvgPM10,WaterLitres,Revenue'];
    const lines = rows.map(r => [r.name, r.status, r.projects, r.connected_devices, r.devices, r.active_alerts, r.interventions, r.avg_pm10, r.water_usage_litres, r.revenue].join(','));
    const blob = new Blob([[...header, ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'aerova-platform-benchmark.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  const ex = bi?.executive || {};
  const env = bi?.environmental || {};
  const ops = bi?.operations || {};
  const water = bi?.water || {};
  const health = bi?.platform_health || {};
  const phIndex = bi?.portfolio_health || {};

  return (
    <div>
      {/* Header & Global Controls */}
      <header className="bi-header">
        <div className="bi-controls">
          <select className="role-select" value={range} onChange={e => setRange(e.target.value)} aria-label="Time range">
            <option value="Today">Today</option>
            <option value="7d">Last 7 Days</option>
            <option value="30d">Last 30 Days</option>
            <option value="All">All Time</option>
          </select>

          <select className="role-select" value={orgId} onChange={e => { setOrgId(e.target.value); setSiteId('ALL'); }} aria-label="Filter organisation">
            <option value="ALL">All Organisations</option>
            {(bi?.filter_organizations || []).map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>

          <select className="role-select" value={siteId} onChange={e => setSiteId(e.target.value)} aria-label="Filter project">
            <option value="ALL">All Projects</option>
            {filteredProjects.map(p => <option key={p.id} value={p.id}>{p.name} ({p.project_code})</option>)}
          </select>

          <select className="role-select" value={refreshSec} onChange={e => setRefreshSec(Number(e.target.value))} aria-label="Auto refresh">
            <option value={0}>Auto: Off</option>
            <option value={15}>15s</option>
            <option value={30}>30s</option>
            <option value={60}>60s</option>
          </select>

          <span className={`bi-freshness ${bi?.data_connection_status === 'OFFLINE' ? 'offline' : bi?.data_connection_status === 'STALE' ? 'stale' : ''}`}>
            <i />
            {bi?.data_connection_status || 'CHECKING'}
            {bi?.last_synced_at ? ` · ${new Date(bi.last_synced_at).toLocaleTimeString()}` : ''}
          </span>

          <button type="button" className="role-secondary" onClick={load} disabled={loading}>
            <RefreshCw size={14} /> Refresh
          </button>
          <button type="button" className="role-secondary" onClick={exportCsv}>
            <Download size={14} /> CSV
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
        <div className="bi-card"><p className="role-muted">Loading platform analytics…</p></div>
      ) : (
        <>
          {/* STRICTLY ONE SINGLE ROW — 8 Admin KPIs */}
          <section className="bi-exec-strip" aria-label="Platform Executive KPIs">
            <button type="button" className="bi-exec-tile" onClick={() => onNavigate?.('customers_projects')}>
              <small>Organisations <Building2 size={13} /></small>
              <strong>{ex.total_customers ?? 0}</strong>
              <span>{ex.active_customers ?? 0} active</span>
            </button>
            <button type="button" className="bi-exec-tile" onClick={() => onNavigate?.('customers_projects')}>
              <small>Total Projects <ClipboardList size={13} /></small>
              <strong>{ex.total_projects ?? 0}</strong>
              <span>Portfolio sites</span>
            </button>
            <button type="button" className="bi-exec-tile" onClick={() => onNavigate?.('customers_projects')}>
              <small>Active Projects <Activity size={13} /></small>
              <strong>{ex.active_projects ?? 0}</strong>
              <span>Operational</span>
            </button>
            <button type="button" className="bi-exec-tile" onClick={() => onNavigate?.('health')}>
              <small>Connected Sensors <Radio size={13} /></small>
              <strong>{ex.connected_devices ?? 0}/{ex.total_devices ?? 0}</strong>
              <span>{health.offline_devices ?? 0} offline</span>
            </button>
            <button type="button" className="bi-exec-tile" onClick={() => onNavigate?.('customers_projects')}>
              <small>Crit/High Alerts <ShieldAlert size={13} /></small>
              <strong>{ex.open_critical_high_alerts ?? 0}</strong>
              <span>Unresolved</span>
            </button>
            <button type="button" className="bi-exec-tile" onClick={() => onNavigate?.('services')}>
              <small>Active Interv. <Activity size={13} /></small>
              <strong>{ex.active_interventions ?? 0}</strong>
              <span>{ops.total_interventions ?? 0} total</span>
            </button>
            <button type="button" className="bi-exec-tile" onClick={() => onNavigate?.('users')}>
              <small>Site Managers <Users size={13} /></small>
              <strong>{ex.active_site_managers ?? 0}</strong>
              <span>Active leads</span>
            </button>
            <button type="button" className="bi-exec-tile" onClick={() => onNavigate?.('users')}>
              <small>Water Drivers <Droplets size={13} /></small>
              <strong>{ex.active_water_drivers ?? 0}/{ex.total_water_drivers ?? 0}</strong>
              <span>{water.active_water_tasks ?? 0} on task</span>
            </button>
          </section>

          {/* Primary Analytical Band: PM Area Trend + Portfolio Health Radial Gauge + Zone Risk Donut */}
          <div className="bi-grid-3">
            <section className="bi-card" style={{ gridColumn: 'span 1' }}>
              <div className="bi-card-head">
                <div>
                  <h2>PM10 &amp; PM2.5 Trend (µg/m³)</h2>
                  <small>Click legend to toggle series · DEMO/SIMULATED</small>
                </div>
              </div>
              {env.pm_series?.length ? (
                <div style={{ width: '100%', height: 225 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={env.pm_series}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="time" tick={{ fontSize: 10, fill: '#35544d' }} />
                      <YAxis tick={{ fontSize: 10, fill: '#35544d' }} />
                      <Tooltip />
                      <Legend onClick={e => setHiddenSeries(s => ({ ...s, [e.dataKey]: !s[e.dataKey] }))} wrapperStyle={{ cursor: 'pointer', fontSize: 12 }} />
                      <Area hide={!!hiddenSeries.pm10} type="monotone" dataKey="pm10" name="PM10 (µg/m³)" stroke="#ff6845" fill="#ff684524" strokeWidth={2} />
                      <Area hide={!!hiddenSeries.pm25} type="monotone" dataKey="pm25" name="PM2.5 (µg/m³)" stroke="#17645f" fill="#17645f24" strokeWidth={2} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="role-muted">No telemetry available for the selected time window.</p>
              )}
            </section>

            <section className="bi-card">
              <div className="bi-card-head">
                <div>
                  <h2>Portfolio Health Index</h2>
                  <small>{phIndex.methodology}</small>
                </div>
                <span className="bi-pill">{phIndex.score ?? 0}%</span>
              </div>
              <div style={{ width: '100%', height: 170 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <RadialBarChart
                    innerRadius="30%"
                    outerRadius="95%"
                    data={[
                      { name: 'Operations', value: phIndex.operational_score ?? 0, fill: '#0ea5e9' },
                      { name: 'Connectivity', value: phIndex.connectivity_score ?? 0, fill: '#17645f' },
                      { name: 'Environment', value: phIndex.environmental_score ?? 0, fill: '#16a34a' },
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
                <span>Env: <b>{phIndex.environmental_score}%</b></span>
                <span>Sensors: <b>{phIndex.connectivity_score}%</b></span>
                <span>Ops: <b>{phIndex.operational_score}%</b></span>
              </div>
            </section>

            <section className="bi-card">
              <div className="bi-card-head">
                <div>
                  <h2>Zone Risk Distribution</h2>
                  <small>Click slice to view affected projects</small>
                </div>
              </div>
              {env.zone_risk_distribution?.length ? (
                <>
                  <div style={{ width: '100%', height: 175 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={env.zone_risk_distribution}
                          dataKey="value"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={44}
                          outerRadius={68}
                          paddingAngle={3}
                          onClick={entry => setSelectedRiskCategory(c => (c === entry.name ? null : entry.name))}
                        >
                          {env.zone_risk_distribution.map(entry => (
                            <Cell key={entry.name} fill={RISK_COLORS[entry.name] || '#64748b'} style={{ cursor: 'pointer' }} />
                          ))}
                        </Pie>
                        <Tooltip />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  {selectedRiskCategory && (
                    <div style={{ fontSize: 12, color: '#334155', marginTop: 4 }}>
                      <b>{selectedRiskCategory}:</b> {(env.highest_risk_projects || []).filter(p => p.risk_level === selectedRiskCategory).map(p => p.name).join(', ') || 'See ranking'}
                    </div>
                  )}
                </>
              ) : (
                <p className="role-muted">No zone risk data.</p>
              )}
            </section>
          </div>

          {/* Secondary Analytical Band: Org Benchmarking (Horizontal Ranked Bar) + PM vs Humidity Scatter + Intervention Funnel */}
          <div className="bi-grid-3">
            <section className="bi-card">
              <div className="bi-card-head">
                <div>
                  <h2>Organisation Benchmarking</h2>
                  <small>Normalised comparison across tenants</small>
                </div>
                <select className="role-select" style={{ height: 28, fontSize: 11.5 }} value={benchMetric} onChange={e => setBenchMetric(e.target.value)}>
                  <option value="avg_pm10">Avg PM10 (µg/m³)</option>
                  <option value="avg_pm25">Avg PM2.5 (µg/m³)</option>
                  <option value="coverage_pct">Sensor Coverage %</option>
                  <option value="interventions">Interventions</option>
                  <option value="revenue">Revenue (₹)</option>
                </select>
              </div>
              <div style={{ width: '100%', height: 205 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart layout="vertical" data={bi?.customer_breakdown || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis type="number" tick={{ fontSize: 10, fill: '#35544d' }} />
                    <YAxis dataKey="name" type="category" width={95} tick={{ fontSize: 11, fill: '#153d39' }} />
                    <Tooltip />
                    <Bar dataKey={benchMetric} fill="#17645f" radius={[0, 6, 6, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="bi-card">
              <div className="bi-card-head">
                <div>
                  <h2>PM10 vs Humidity Correlation</h2>
                  <small>Paired zone sensor readings</small>
                </div>
              </div>
              {env.pm_hum_scatter?.length ? (
                <div style={{ width: '100%', height: 205 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <ScatterChart>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis type="number" dataKey="humidity" name="Humidity" unit="%" tick={{ fontSize: 10, fill: '#35544d' }} />
                      <YAxis type="number" dataKey="pm10" name="PM10" unit=" µg/m³" tick={{ fontSize: 10, fill: '#35544d' }} />
                      <ZAxis dataKey="pm25" range={[50, 220]} name="PM2.5" />
                      <Tooltip cursor={{ strokeDasharray: '3 3' }} />
                      <Scatter name="Zones" data={env.pm_hum_scatter} fill="#ff6845" />
                    </ScatterChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="role-muted">Insufficient paired PM10 &amp; humidity observations.</p>
              )}
            </section>

            <section className="bi-card">
              <div className="bi-card-head">
                <div>
                  <h2>Alert-to-Intervention Funnel</h2>
                  <small>Response: {ops.avg_response_minutes != null ? `${ops.avg_response_minutes} min` : 'No timing data'}</small>
                </div>
              </div>
              <div className="bi-list" style={{ marginBottom: 8 }}>
                {(ops.funnel || []).map((st, idx) => (
                  <div key={st.stage} className="bi-list-row" style={{ padding: '7px 10px' }}>
                    <span>{idx + 1}. {st.stage}</span>
                    <b>{st.count}</b>
                  </div>
                ))}
              </div>
              {ops.high_risk_zones_without_intervention?.length > 0 && (
                <div className="bi-insight-banner">
                  {ops.high_risk_zones_without_intervention.length} high-risk zone(s) have no active intervention.
                </div>
              )}
            </section>
          </div>

          {/* Water Treemap + Driver Allocation Donut + Device Health & Critical Alerts */}
          <div className="bi-grid-3">
            <section className="bi-card">
              <div className="bi-card-head">
                <div>
                  <h2>Water &amp; Driver Allocation</h2>
                  <small>Consumed: {Number(water.water_consumed_litres || 0).toLocaleString()} L · Est. Saved: {Number(water.estimated_water_saved_litres || 0).toLocaleString()} L</small>
                </div>
                <Waves size={16} color="#17645f" />
              </div>
              {water.water_by_project?.some(w => w.used > 0) ? (
                <div style={{ width: '100%', height: 150, marginBottom: 8 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <Treemap data={water.water_by_project} dataKey="size" nameKey="name" stroke="#fff" fill="#17645f" />
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="role-muted" style={{ marginBottom: 8 }}>No water consumption transactions in selected window.</p>
              )}
              {bi?.driver_allocation?.length > 0 && (
                <div style={{ width: '100%', height: 110 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={bi.driver_allocation} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={24} outerRadius={42}>
                        {bi.driver_allocation.map((_, i) => <Cell key={i} fill={DRIVER_COLORS[i % DRIVER_COLORS.length]} />)}
                      </Pie>
                      <Tooltip />
                      <Legend layout="vertical" align="right" verticalAlign="middle" wrapperStyle={{ fontSize: 11 }} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              )}
            </section>

            <section className="bi-card">
              <div className="bi-card-head">
                <div>
                  <h2>Platform Health &amp; Device Matrix</h2>
                  <small>{health.offline_summary}</small>
                </div>
                <button type="button" className="role-link" onClick={() => onNavigate?.('health')}>Inspect</button>
              </div>
              <div className="bi-list">
                {(bi?.customer_breakdown || []).map(c => (
                  <div key={c.id} className="bi-list-row clickable" onClick={() => onNavigate?.('health')}>
                    <div>
                      <b>{c.name}</b>
                      <div style={{ fontSize: 11.5, color: '#6b7b74' }}>
                        {c.projects} projects · Revenue ₹{Number(c.revenue || 0).toLocaleString()}
                      </div>
                    </div>
                    <span className={`bi-pill ${c.offline_devices > 0 ? 'crit' : 'low'}`}>
                      {c.connected_devices}/{c.devices} ONLINE
                    </span>
                  </div>
                ))}
              </div>
            </section>

            <section className="bi-card">
              <div className="bi-card-head">
                <div>
                  <h2>Critical Alerts &amp; Risk Ranking</h2>
                  <small>Unresolved operational issues</small>
                </div>
              </div>
              <div className="bi-list" style={{ maxHeight: 230, overflowY: 'auto' }}>
                {(bi?.prioritized_alerts || []).slice(0, 6).map(a => (
                  <div key={a.id} className="bi-list-row clickable" onClick={() => onNavigate?.('customers_projects')}>
                    <div>
                      <b>{a.title}</b>
                      <div style={{ fontSize: 11.5, color: '#6b7b74' }}>{a.site_name} ({a.zone_name})</div>
                    </div>
                    <span className={`bi-pill ${a.severity === 'CRITICAL' ? 'crit' : a.severity === 'HIGH' ? 'high' : 'mod'}`}>
                      {a.severity}
                    </span>
                  </div>
                ))}
                {!bi?.prioritized_alerts?.length && <p className="role-muted">No unresolved alerts.</p>}
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
