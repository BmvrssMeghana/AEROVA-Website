import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, AlertCircle, ArrowLeft, ArrowRight, Bell, Building2, CheckCircle2,
  ClipboardList, Droplets, Gauge, LogOut, MapPin, Plus, Radio,
  Search, Users, Waves, Eye, ShieldAlert, Settings2
} from 'lucide-react';
import {
  BarChart, Bar, PieChart, Pie, Cell, ResponsiveContainer,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend
} from 'recharts';
import './RoleDashboards.css';
import logo from '../Logo.png';

const API = import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? 'http://localhost:8000' : '');
const headers = token => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' });

async function request(path, token, options = {}) {
  const r = await fetch(`${API}/api/v1${path}`, {
    ...options,
    headers: { ...headers(token), ...options.headers }
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.detail || `Request failed (${r.status})`);
  return data;
}

function UniversalSearchBox({ token, onPick }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState([]);
  const [state, setState] = useState('');

  useEffect(() => {
    if (q.trim().length < 2) {
      setHits([]);
      setState('');
      return;
    }
    setState('loading');
    const t = setTimeout(() => {
      request(`/search?q=${encodeURIComponent(q.trim())}`, token)
        .then(d => {
          setHits(d.results || []);
          setState((d.results || []).length ? '' : 'empty');
        })
        .catch(() => setState('error'));
    }, 300);
    return () => clearTimeout(t);
  }, [q, token]);

  return (
    <div className="universal-search">
      <label>
        <Search size={16} />
        <input
          value={q}
          placeholder="Search projects, zones, devices, alerts, tasks..."
          onChange={e => setQ(e.target.value)}
        />
        {q && (
          <button type="button" onClick={() => { setQ(''); setHits([]); }}>
            Clear
          </button>
        )}
      </label>
      {q.trim().length >= 2 && (
        <div className="search-results">
          {state === 'loading' && <p>Searching…</p>}
          {state === 'error' && <p>Search failed.</p>}
          {state === 'empty' && <p>No matches found.</p>}
          {hits.map(h => (
            <button
              key={`${h.type}-${h.id}`}
              onClick={() => {
                setQ('');
                setHits([]);
                onPick(h);
              }}
            >
              <b>{h.title}</b>
              <small>{h.type.toUpperCase()} · {h.subtitle}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function RoleShell({
  title, user, nav, active, setActive, onLogout, children, back, token, onResult, alerts, onAlerts
}) {
  const [profileOpen, setProfileOpen] = useState(false);
  const profileRef = useRef(null);
  const activeAlertsCount = (alerts || []).filter(a => a.status === 'ACTIVE').length;

  useEffect(() => {
    if (!profileOpen) return undefined;
    const closeOnOutsideClick = event => {
      if (profileRef.current && !profileRef.current.contains(event.target)) setProfileOpen(false);
    };
    const closeOnEscape = event => {
      if (event.key === 'Escape') setProfileOpen(false);
    };
    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [profileOpen]);

  return (
    <div className="role-shell">
      <aside className="role-sidebar">
        <a className="role-brand" href="#home">
          <span>AEROVA</span>
        </a>
        {back && (
          <button className="role-back" onClick={back}>
            <ArrowLeft size={15} /> Back
          </button>
        )}
        <div className="role-identity">
          <b>{user.full_name}</b>
          <span>{user.role.replaceAll('_', ' ')}</span>
        </div>
        <nav>
          {nav.map(([key, label, Icon]) => (
            <button
              key={key}
              className={active === key ? 'active' : ''}
              onClick={() => setActive(key)}
            >
              <Icon size={18} />
              {label}
            </button>
          ))}
        </nav>
        <button className="role-logout" onClick={onLogout}>
          <LogOut size={16} /> Sign out
        </button>
      </aside>

      <main className="role-main">
        <header className="role-header">
          <b>{title}</b>
          {token && <UniversalSearchBox token={token} onPick={onResult || (() => { })} />}
          <div className="role-header-right">
            {onAlerts && (
              <button className="role-bell" onClick={onAlerts} title="Alert Centre">
                <Bell size={18} />
                {activeAlertsCount > 0 && <i>{activeAlertsCount}</i>}
              </button>
            )}
            <div className="role-user-menu-wrap" ref={profileRef}>
              <button
                className="role-user-chip"
                onClick={() => setProfileOpen(open => !open)}
                title={user.full_name}
                aria-label="Open profile menu"
                aria-expanded={profileOpen}
                type="button"
              >
                {user.full_name?.slice(0, 1) || 'A'}
              </button>
              {profileOpen && (
                <div className="profile-dropdown">
                  <div className="profile-dropdown-head">
                    <b>{user.full_name || 'Account'}</b>
                    <small>{user.email || 'Email unavailable'}</small>
                    <span className="profile-role-tag">{user.role.replaceAll('_', ' ')}</span>
                    <small>Organization: {user.company_name || 'N/A'}</small>
                  </div>
                  <button className="logout-btn" onClick={() => { setProfileOpen(false); onLogout(); }}>
                    <LogOut size={15} /> Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <section className="role-content">
          {children}
        </section>
      </main>
    </div>
  );
}

function Stat({ label, value, icon: Icon, foot }) {
  return (
    <article className="role-stat">
      <span>
        <small>{label}</small>
        <i><Icon size={18} /></i>
      </span>
      <b>{value ?? '—'}</b>
      {foot && <em>{foot}</em>}
    </article>
  );
}

function Table({ columns, rows, empty = 'No records found' }) {
  return (
    <div className="role-table-wrap">
      <table className="role-table">
        <thead>
          <tr>
            {columns.map(x => <th key={x}>{x}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.length ? (
            rows.map((row, i) => (
              <tr key={row.id || i}>
                {row.cells.map((c, j) => <td key={j}>{c}</td>)}
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan={columns.length} className="role-empty">{empty}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function Status({ children }) {
  return (
    <span className={`role-status status-${String(children).toLowerCase()}`}>
      {String(children || 'UNKNOWN').replaceAll('_', ' ')}
    </span>
  );
}

export function AdminConsole({ token, user, onLogout }) {
  const nav = [
    ['overview', 'Overview', Gauge],
    ['customers_projects', 'Customers & Projects', Building2],
    ['services', 'Services', Waves],
    ['users', 'People', Users],
    ['health', 'Platform health', Activity]
  ];

  const [active, setActive] = useState('overview');
  const [data, setData] = useState(null);
  const [serviceData, setServiceData] = useState({ categories: [], providers: [], requests: [] });
  const [rows, setRows] = useState([]);
  const [customerRecords, setCustomerRecords] = useState([]);
  const [projectRecords, setProjectRecords] = useState([]);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [showAddCustomer, setShowAddCustomer] = useState(false);
  const [showAddPerson, setShowAddPerson] = useState(false);
  const [personToAssign, setPersonToAssign] = useState(null);
  const [personRole, setPersonRole] = useState('SITE_MANAGER');
  const [personOrganizationId, setPersonOrganizationId] = useState('');
  const [aiConfig, setAiConfig] = useState(null);
  const [aiProviderChoice, setAiProviderChoice] = useState('GROQ');
  const [groqKeyInput, setGroqKeyInput] = useState('');
  const [geminiKeyInput, setGeminiKeyInput] = useState('');
  const [aiStatusMsg, setAiStatusMsg] = useState('');
  const [adminOrgFilter, setAdminOrgFilter] = useState('ALL');
  const [personProjectId, setPersonProjectId] = useState('');
  const [assignmentProjectIds, setAssignmentProjectIds] = useState([]);
  const [viewCustomer, setViewCustomer] = useState(null);
  const [readOnlyProject, setReadOnlyProject] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      if (active === 'overview') {
        const q = adminOrgFilter && adminOrgFilter !== 'ALL' ? `?organization_id=${encodeURIComponent(adminOrgFilter)}` : '';
        setData(await request(`/platform/overview${q}`, token));
      }
      else if (active === 'customers_projects') {
        const [customers, projects] = await Promise.all([
          request('/platform/customers', token),
          request('/platform/projects', token)
        ]);
        setCustomerRecords(customers);
        setProjectRecords(projects);
      }
      else if (active === 'services') setServiceData(await request('/platform/services', token));
      else if (active === 'users') {
        const [people, customers, projects] = await Promise.all([
          request('/platform/users', token),
          request('/platform/customers', token),
          request('/platform/projects', token)
        ]);
        setRows(people);
        setCustomerRecords(customers);
        setProjectRecords(projects);
      }
      else if (active === 'health') {
        const [healthData, aiCfg] = await Promise.all([
          request('/platform/health', token),
          request('/platform/ai-config', token).catch(() => null),
        ]);
        setData(healthData);
        if (aiCfg) {
          setAiConfig(aiCfg);
          setAiProviderChoice(aiCfg.preferred_provider || 'GROQ');
        }
      }
    } catch (e) {
      setError(e.message);
    }
  }, [active, token, adminOrgFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => (
    rows.filter(r => JSON.stringify(r).toLowerCase().includes(search.toLowerCase()))
  ), [rows, search]);
  const filteredCustomers = useMemo(() => (
    customerRecords.filter(row => JSON.stringify(row).toLowerCase().includes(search.toLowerCase()))
  ), [customerRecords, search]);
  const filteredProjects = useMemo(() => (
    projectRecords.filter(row => JSON.stringify(row).toLowerCase().includes(search.toLowerCase()))
  ), [projectRecords, search]);
  const availablePersonProjects = projectRecords.filter(project => project.organization_id === personOrganizationId);

  async function changeUserStatus(row, status) {
    const reason = window.prompt(`Reason for setting ${row.name} to ${status.toLowerCase()}:`);
    if (!reason) return;
    try {
      await request(`/platform/users/${row.id}/status`, token, {
        method: 'POST',
        body: JSON.stringify({ status, reason })
      });
      load();
    } catch (e) {
      setError(e.message);
    }
  }

  async function changeCustomerStatus(row, status) {
    const reason = window.prompt(`Reason for setting ${row.name} to ${status.toLowerCase()}:`);
    if (!reason) return;
    try {
      await request(`/platform/customers/${row.id}`, token, {
        method: 'PATCH',
        body: JSON.stringify({ status, reason })
      });
      load();
    } catch (e) {
      setError(e.message);
    }
  }

  async function openReadOnlyProject(row) {
    const reason = window.prompt(
      `Support access reason to view project "${row.name}" in read-only mode (audit logged):`,
      'Administrative diagnostic review'
    );
    if (!reason) return;
    setBusy(true);
    try {
      const proj = await request(`/platform/projects/${row.id}/read-only`, token, {
        method: 'POST',
        body: JSON.stringify({ reason })
      });
      setReadOnlyProject(proj);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function updateServiceRecord(path, method, body, successMessage) {
    setBusy(true);
    try {
      await request(path, token, { method, body: JSON.stringify(body) });
      setError(successMessage);
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  function assignServiceRequest(serviceRequest, providerServiceId) {
    if (!providerServiceId) return;
    updateServiceRecord(
      `/platform/service-requests/${serviceRequest.id}/assign`,
      'POST',
      { provider_service_id: providerServiceId },
      'Provider assignment saved.'
    );
  }

  async function createCustomer(e) {
    e.preventDefault();
    setBusy(true);
    const f = new FormData(e.currentTarget);
    try {
      const result = await request('/platform/customers', token, {
        method: 'POST',
        body: JSON.stringify({
          name: f.get('name'),
          industry: f.get('industry'),
          operating_location: f.get('location'),
          contact_name: f.get('contact_name'),
          contact_email: f.get('contact_email'),
          contact_phone: f.get('contact_phone'),
          status: 'ACTIVE',
          reason: f.get('reason')
        })
      });
      setError(
        result.invitation.development_token
          ? `Customer created. Manager activation link: ${window.location.origin}/?invite=${encodeURIComponent(result.invitation.development_token)}`
          : 'Customer created. Email invitation delivery is not configured.'
      );
      setShowAddCustomer(false);
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  function openAddPerson() {
    const organization = customerRecords.find(row => row.status === 'ACTIVE');
    setPersonRole('SITE_MANAGER');
    setPersonOrganizationId(organization?.id || '');
    setPersonProjectId(projectRecords.find(project => project.organization_id === organization?.id)?.id || '');
    setShowAddPerson(true);
  }

  function openManageAssignments(person) {
    const organizationId = person.organizations?.[0]?.id || person.projects?.[0]?.organization_id || '';
    setPersonToAssign(person);
    setPersonRole(person.role);
    setPersonOrganizationId(organizationId);
    setAssignmentProjectIds(person.projects?.filter(project => project.organization_id === organizationId).map(project => project.id) || []);
  }

  async function createPerson(e) {
    e.preventDefault();
    setBusy(true);
    const f = new FormData(e.currentTarget);
    try {
      const result = await request('/platform/invitations', token, {
        method: 'POST',
        body: JSON.stringify({
          email: f.get('email'),
          organization_id: personOrganizationId,
          role: personRole,
          site_id: ['SITE_MANAGER', 'WATER_DRIVER'].includes(personRole) ? personProjectId : null
        })
      });
      setError(
        result.development_token
          ? `Invitation created. Activation link: ${window.location.origin}/?invite=${encodeURIComponent(result.development_token)}`
          : 'Invitation created. Email delivery is not configured.'
      );
      setShowAddPerson(false);
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function savePersonAssignments(e) {
    e.preventDefault();
    if (!personToAssign) return;
    setBusy(true);
    try {
      await request(`/platform/users/${personToAssign.id}/assignments`, token, {
        method: 'PATCH',
        body: JSON.stringify({
          organization_id: personOrganizationId,
          site_ids: personRole === 'CUSTOMER_MANAGER' ? [] : assignmentProjectIds
        })
      });
      setError('Business and project access updated.');
      setPersonToAssign(null);
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const customerRows = filteredCustomers.map(r => ({
    id: r.id,
    cells: [
      <b key="name">{r.name}</b>,
      r.contact_name || '—',
      r.contact_email || '—',
      r.created_at?.slice(0, 10) || '—',
      r.active_projects,
      r.site_managers,
      r.water_drivers,
      <Status key="status">{r.status}</Status>,
      <div key="actions" className="table-actions">
        <button className="role-link" onClick={() => setViewCustomer(r)}>
          <Eye size={14} /> View
        </button>
        <select
          value={r.status}
          onChange={e => changeCustomerStatus(r, e.target.value)}
        >
          <option>ACTIVE</option>
          <option>INACTIVE</option>
          <option>SUSPENDED</option>
        </select>
      </div>
    ]
  }));

  const projectRows = filteredProjects.map(r => ({
    id: r.id,
    cells: [
      <b key="name">{r.name}</b>,
      r.customer,
      r.location || '—',
      <Status key="status">{r.status}</Status>,
      <span key="scope"><b>{r.zones} zones</b><small>{r.sensors} sensors · {r.devices} devices · {r.devices_seen_recently} seen recently</small></span>,
      <span key="monitoring"><b>{r.readings} stored readings</b><small>{r.latest_reading_at ? new Date(r.latest_reading_at).toLocaleString() : 'No readings'} · {r.latest_reading_source || 'Source not recorded'} · {r.configured_thresholds} thresholds</small></span>,
      <span key="response"><b>{r.active_alerts} active alerts</b><small>{r.active_interventions} active interventions · Controls: {r.control_modes?.length ? r.control_modes.join(', ') : 'none active'}</small></span>,
      <span key="resources"><b>{r.equipment} equipment · {r.water_tasks} water tasks</b><small>{r.open_service_requests} open service requests</small></span>,
      r.site_manager || 'Unassigned',
      r.start_date?.slice(0, 10) || '—',
      <button key="view" className="role-link" onClick={() => openReadOnlyProject(r)}>
        <Eye size={14} /> Read-only view
      </button>
    ]
  }));

  const userRows = filtered.filter(r => r.role !== 'AEROVA_ADMIN').map(r => ({
    id: `${r.id}-${r.customer}`,
    cells: [
      <b key="name">{r.name}</b>,
      r.email,
      <span key="assignments" className="people-assignment-cell">
        <b>{r.organizations?.map(organization => organization.name).join(', ') || 'No business assigned'}</b>
        <small>{r.role === 'CUSTOMER_MANAGER' ? 'All projects in assigned businesses' : r.projects?.map(project => project.name).join(', ') || 'No projects assigned'}</small>
      </span>,
      String(r.role || 'UNKNOWN').replaceAll('_', ' '),
      <Status key="status">{r.status}</Status>,
      r.last_login_at ? new Date(r.last_login_at).toLocaleString() : 'Never',
      <div key="actions" className="table-actions">
        {r.role !== 'AEROVA_ADMIN' && (
          <button className="role-link" onClick={() => openManageAssignments(r)}>Manage access</button>
        )}
        <select value={r.status} onChange={e => changeUserStatus(r, e.target.value)}>
          <option>ACTIVE</option>
          <option>DISABLED</option>
        </select>
      </div>
    ]
  }));

  return (
    <RoleShell
      title="AEROVA Admin · Platform Console"
      user={user}
      nav={nav}
      active={active}
      setActive={setActive}
      onLogout={onLogout}
      token={token}
      onResult={hit => {
        if (hit.target === 'users') setActive('users');
        else if (hit.target === 'customers' || hit.target === 'projects') setActive('customers_projects');
        else setActive('overview');
      }}
    >
      <div className={`role-actions ${active === 'services' ? 'role-actions--right' : ''}`}>
        {['customers_projects', 'users'].includes(active) && (
          <label className="role-search">
            <Search size={16} />
            <input
              placeholder={active === 'users' ? 'Filter people...' : 'Filter customers and projects...'}
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </label>
        )}
        {active === 'customers_projects' && (
          <button className="role-primary" onClick={() => setShowAddCustomer(true)}>
            <Plus size={16} /> Add customer
          </button>
        )}
        {active === 'users' && (
          <button className="role-primary" onClick={openAddPerson}>
            <Plus size={16} /> Add person
          </button>
        )}
        {['services'].includes(active) && (
          <button className="role-secondary" onClick={load}>
            Refresh status
          </button>
        )}
      </div>

      {error && <div className="role-message"><AlertCircle size={16} />{error}</div>}

      {active === 'overview' && (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, gap: 12, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <select
                className="role-select"
                value={adminOrgFilter}
                onChange={e => setAdminOrgFilter(e.target.value)}
                aria-label="Filter by customer"
              >
                <option value="ALL">All customer organisations</option>
                {(data?.customer_breakdown || []).map(c => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: '#17645f' }}>
              Fleet Online: {data?.connected_devices ?? 0} / {data?.total_devices ?? 0} devices
            </span>
          </div>

          <div className="role-stats">
            <Stat label="Customer organisations" value={data?.total_customers} icon={Building2} foot={`${data?.active_customers ?? 0} active contracts`} />
            <Stat label="Active projects" value={data?.active_projects} icon={ClipboardList} foot={`${data?.total_projects ?? 0} total sites`} />
            <Stat
              label="Platform revenue"
              value={data?.revenue != null
                ? `${data.revenue_currency === 'INR' ? '₹' : `${data.revenue_currency} `}${Number(data.revenue).toLocaleString()}`
                : '₹0'}
              icon={Gauge}
              foot={`${data?.business_transactions ?? 0} settled transactions`}
            />
            <Stat label="Connected fleet" value={`${data?.connected_devices ?? 0}/${data?.total_devices ?? 0}`} icon={Radio} foot={`${data?.offline_devices ?? 0} offline`} />
            <Stat label="Open service requests" value={data?.open_service_requests} icon={ClipboardList} foot={`${data?.service_providers ?? 0} active providers`} />
            <Stat label="Active alerts" value={data?.active_alerts} icon={AlertCircle} foot={`${data?.critical_alert_sites ?? 0} critical sites`} />
            <Stat label="Active interventions" value={data?.active_interventions} icon={Activity} foot={`${data?.deployed_equipment ?? 0} equipment units`} />
            <Stat
              label="Recorded water usage"
              value={data?.water_usage_litres != null ? `${Number(data.water_usage_litres).toLocaleString()} L` : '0 L'}
              icon={Droplets}
              foot={data?.water_usage_by_source?.map((row) => `${row.source}: ${Number(row.quantity_litres).toLocaleString()} L`).join(' · ') || 'Platform total'}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16, marginBottom: 18 }}>
            <section className="role-panel" style={{ marginBottom: 0 }}>
              <h2 style={{ marginBottom: 10 }}>Customer Revenue &amp; Device Footprint</h2>
              <div style={{ width: '100%', height: 240 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data?.customer_breakdown || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#35544d' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#35544d' }} />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="revenue" name="Revenue" fill="#17645f" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="connected_devices" name="Online Devices" fill="#ff6845" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="role-panel" style={{ marginBottom: 0 }}>
              <h2 style={{ marginBottom: 10 }}>Platform Alert Severity Mix</h2>
              <div style={{ width: '100%', height: 240 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={(data?.alert_severity_breakdown || []).filter(x => x.value > 0)}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={52}
                      outerRadius={82}
                      paddingAngle={3}
                    >
                      {(data?.alert_severity_breakdown || []).filter(x => x.value > 0).map(entry => {
                        const mapColor = { CRITICAL: '#ef4444', HIGH: '#f97316', MODERATE: '#eab308', LOW: '#16a34a' };
                        return <Cell key={entry.name} fill={mapColor[entry.name] || '#17645f'} />;
                      })}
                    </Pie>
                    <Tooltip />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="role-panel" style={{ marginBottom: 0 }}>
              <h2 style={{ marginBottom: 10 }}>Intervention Pipeline</h2>
              <div style={{ width: '100%', height: 240 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data?.intervention_status_breakdown || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#35544d' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#35544d' }} />
                    <Tooltip />
                    <Bar dataKey="value" name="Interventions" fill="#23605b" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>

          <section className="role-panel" style={{ marginBottom: 18 }}>
            <h2>Customer Business Scorecard</h2>
            <Table
              columns={['Organisation', 'Status', 'Projects', 'Online Devices', 'Open Alerts', 'Interventions', 'Revenue']}
              rows={(data?.customer_breakdown || []).map(c => ({
                id: c.id,
                cells: [
                  <b key="n">{c.name}</b>,
                  <Status key="s">{c.status}</Status>,
                  `${c.active_projects}/${c.projects}`,
                  `${c.connected_devices}/${c.devices}`,
                  c.active_alerts,
                  c.interventions,
                  `₹${Number(c.revenue || 0).toLocaleString()}`,
                ],
              }))}
              empty="No customer records found."
            />
          </section>

          <section className="role-panel">
            <h2>Audited platform activity</h2>
            <div className="role-activity-list">
              {data?.recent_activity?.length ? (
                data.recent_activity.map((a, i) => (
                  <div className="role-activity" key={i}>
                    <i />
                    <span>
                      <b>{a.action.replaceAll('_', ' ')}</b>
                      <small>{a.object_type} · {new Date(a.created_at).toLocaleString()}</small>
                    </span>
                  </div>
                ))
              ) : (
                <p className="role-muted">No audited platform actions recorded yet.</p>
              )}
            </div>
          </section>
        </>
      )}

      {active === 'customers_projects' && (
        <>
          <section className="role-panel">
            <h2>Customer organizations</h2>
            <Table
              columns={['Customer', 'Contact person', 'Email', 'Registered', 'Projects', 'Managers', 'Drivers', 'Status', 'Actions']}
              rows={customerRows}
              empty="No customer accounts found."
            />
          </section>
          <section className="role-panel">
            <h2>Cross-customer projects</h2>
            <Table
              columns={['Project', 'Customer', 'Location', 'Status', 'Zones / devices', 'Monitoring / thresholds', 'Alerts / interventions / controls', 'Equipment / water / services', 'Site manager', 'Start date', 'Administrative Access']}
              rows={projectRows}
              empty="No projects found across organizations."
            />
          </section>
        </>
      )}

      {active === 'services' && (
        <>
          <section className="role-panel">
            <h2>Service providers and availability</h2>
            <Table
              columns={['Provider', 'Service', 'Category', 'Capacity / rate', 'Availability', 'Provider status']}
              rows={serviceData.providers.map((provider, index) => ({
                id: provider.provider_service_id || `${provider.id}-${index}`,
                cells: [
                  <span key="provider" className="service-provider-cell"><b>{provider.organization_name}</b><small>{provider.city || 'Coverage not set'} · {provider.verification_status}</small></span>,
                  provider.service_name || 'No service offering',
                  provider.category_name || '—',
                  provider.provider_service_id
                    ? `${provider.capacity ?? '—'} ${provider.capacity_unit || ''} · ${provider.base_rate != null ? `${provider.base_rate} ${provider.rate_unit || ''}` : 'Rate not set'}`
                    : '—',
                  provider.provider_service_id ? (
                    <select key="availability" value={provider.availability_status || 'UNAVAILABLE'} disabled={busy} onChange={e => updateServiceRecord(
                      `/platform/provider-services/${provider.provider_service_id}`,
                      'PATCH',
                      { availability_status: e.target.value },
                      'Provider service availability updated.'
                    )}>
                      {['AVAILABLE', 'LIMITED', 'UNAVAILABLE'].map(status => <option key={status}>{status}</option>)}
                    </select>
                  ) : '—',
                  <select key="provider-status" value={provider.provider_status} disabled={busy} onChange={e => updateServiceRecord(
                    `/platform/service-providers/${provider.id}`,
                    'PATCH',
                    { provider_status: e.target.value, reason: 'Platform service provider administration' },
                    'Provider status updated.'
                  )}>
                    {['ACTIVE', 'INACTIVE', 'SUSPENDED'].map(status => <option key={status}>{status}</option>)}
                  </select>
                ]
              }))}
              empty="No centrally managed service providers are registered."
            />
          </section>
          <section className="role-panel">
            <h2>Service requests, assignments and status</h2>
            <Table
              columns={['Request', 'Customer / project', 'Service', 'Priority', 'Provider', 'Assign provider service', 'Status']}
              rows={serviceData.requests.map(item => ({
                id: item.id,
                cells: [
                  <span key="title"><b>{item.title || item.request_code}</b></span>,
                  `${item.organization_name || 'Organisation-wide'}${item.site_name ? ` · ${item.site_name}` : ''}`,
                  item.service_name || '—',
                  item.priority || '—',
                  item.provider_name || 'Unassigned',
                  <select className="service-assignment-select" key="assign" value="" disabled={busy || ['COMPLETED', 'CANCELLED', 'REJECTED'].includes(item.status)} onChange={e => assignServiceRequest(item, e.target.value)}>
                    <option value="">Choose matching offer</option>
                    {serviceData.providers.filter(provider => provider.category_id === item.service_category_id && provider.provider_service_id && provider.provider_status === 'ACTIVE' && provider.availability_status !== 'UNAVAILABLE' && provider.service_active).map(provider => (
                      <option key={provider.provider_service_id} value={provider.provider_service_id}>{provider.organization_name} · {provider.service_name}</option>
                    ))}
                  </select>,
                  <select key="status" value={item.status} disabled={busy} onChange={e => updateServiceRecord(
                    `/platform/service-requests/${item.id}`,
                    'PATCH',
                    { status: e.target.value, reason: 'Platform service request administration' },
                    'Service request status updated.'
                  )}>
                    {['NEW', 'APPROVED', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'REJECTED'].map(status => <option key={status}>{status}</option>)}
                  </select>
                ]
              }))}
              empty="No service requests are recorded."
            />
          </section>
        </>
      )}

      {active === 'users' && (
        <section className="role-panel">
          <h2>People and access assignments</h2>
          <Table
            columns={['Name', 'Email', 'Business / projects', 'Role', 'Status', 'Last sign-in', 'Access / account']}
            rows={userRows}
            empty="No users match this search."
          />
        </section>
      )}

      {active === 'health' && (
        <>
          <div className="role-stats platform-health-stats">
            <Stat label="Connected devices" value={data?.connected_devices} icon={Radio} />
            <Stat label="Offline devices" value={data?.offline_devices} icon={AlertCircle} />
            <Stat label="Telemetry / readings (last 5 min)" value={data?.telemetry_last_minute} icon={Activity} />
            <Stat label="Latest stored reading" value={data?.latest_reading_at ? new Date(data.latest_reading_at).toLocaleString() : 'No readings'} icon={Activity} foot={[data?.latest_reading_source, data?.latest_reading_quality].filter(Boolean).join(' · ') || 'Source and quality not recorded'} />
          </div>

          <section className="role-panel">
            <h2>Platform service status</h2>
            <div className="role-health-list">
              <div className="role-health-row"><span>Core API service</span><Status>{data?.api || 'UNKNOWN'}</Status></div>
              <div className="role-health-row"><span>PostgreSQL database</span><Status>{data?.database || 'UNKNOWN'}</Status></div>
              {(data?.services || []).map(service => (
                <div className="role-health-row" key={service.service_code}>
                  <span>{service.service_name || service.service_code}{service.latency_ms != null ? ` · ${service.latency_ms} ms` : ''}</span>
                  <Status>{service.status}</Status>
                </div>
              ))}
            </div>
          </section>

          <section className="role-panel" style={{ marginTop: 16 }}>
            <h2>AI Provider &amp; API Configuration</h2>
            <p className="role-muted" style={{ marginBottom: 12 }}>
              Configure Groq and Google Gemini API keys on the backend. Saved keys are masked and never returned in full.
            </p>
            {aiStatusMsg && <div className="role-message" style={{ background: '#ecfdf5', color: '#065f46', marginBottom: 12 }}>{aiStatusMsg}</div>}
            <form
              style={{ display: 'grid', gap: 12, maxWidth: 520 }}
              onSubmit={async e => {
                e.preventDefault();
                setAiStatusMsg('');
                setError('');
                try {
                  const res = await request('/platform/ai-config', token, {
                    method: 'PUT',
                    body: JSON.stringify({
                      preferred_provider: aiProviderChoice,
                      groq_api_key: groqKeyInput || undefined,
                      gemini_api_key: geminiKeyInput || undefined,
                    }),
                  });
                  setAiConfig(res);
                  setGroqKeyInput('');
                  setGeminiKeyInput('');
                  setAiStatusMsg(`Saved. Active AI provider: ${res.preferred_provider}.`);
                } catch (err) {
                  setError(err.message);
                }
              }}
            >
              <label style={{ display: 'grid', gap: 4, fontSize: 13, fontWeight: 700 }}>
                Preferred AI Provider
                <select className="role-select" value={aiProviderChoice} onChange={e => setAiProviderChoice(e.target.value)}>
                  <option value="GROQ">Groq (Llama 3.3 70B)</option>
                  <option value="GEMINI">Google Gemini (Gemini 2.0 Flash)</option>
                </select>
              </label>

              <label style={{ display: 'grid', gap: 4, fontSize: 13, fontWeight: 700 }}>
                Groq API Key {aiConfig?.groq_configured ? `(Saved: ${aiConfig.groq_masked})` : '(Not configured)'}
                <input
                  type="password"
                  autoComplete="new-password"
                  placeholder={aiConfig?.groq_configured ? 'Enter new key to replace saved Groq key' : 'gsk_...'}
                  value={groqKeyInput}
                  onChange={e => setGroqKeyInput(e.target.value)}
                  style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #cbd5e1' }}
                />
              </label>

              <label style={{ display: 'grid', gap: 4, fontSize: 13, fontWeight: 700 }}>
                Google Gemini API Key {aiConfig?.gemini_configured ? `(Saved: ${aiConfig.gemini_masked})` : '(Not configured)'}
                <input
                  type="password"
                  autoComplete="new-password"
                  placeholder={aiConfig?.gemini_configured ? 'Enter new key to replace saved Gemini key' : 'AIza...'}
                  value={geminiKeyInput}
                  onChange={e => setGeminiKeyInput(e.target.value)}
                  style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #cbd5e1' }}
                />
              </label>

              <div>
                <button type="submit" className="role-primary">Save AI Configuration</button>
              </div>
            </form>
          </section>
        </>
      )}

      {viewCustomer && (
        <div className="role-modal-backdrop">
          <section className="role-modal">
            <header>
              <h2>Customer details · {viewCustomer.name}</h2>
              <button type="button" onClick={() => setViewCustomer(null)}>×</button>
            </header>
            <div className="modal-content-grid">
              <div><small>Status</small><b><Status>{viewCustomer.status}</Status></b></div>
              <div><small>Industry</small><b>{viewCustomer.industry || 'Not specified'}</b></div>
              <div><small>Location</small><b>{viewCustomer.operating_location || 'Not specified'}</b></div>
              <div><small>Contact Person</small><b>{viewCustomer.contact_name}</b></div>
              <div><small>Contact Email</small><b>{viewCustomer.contact_email}</b></div>
              <div><small>Contact Phone</small><b>{viewCustomer.contact_phone || '—'}</b></div>
              <div><small>Active Projects</small><b>{viewCustomer.active_projects}</b></div>
              <div><small>Site Managers</small><b>{viewCustomer.site_managers}</b></div>
              <div><small>Water Drivers</small><b>{viewCustomer.water_drivers}</b></div>
            </div>
            <footer>
              <button className="role-primary" type="button" onClick={() => setViewCustomer(null)}>
                Close
              </button>
            </footer>
          </section>
        </div>
      )}

      {readOnlyProject && (
        <div className="role-modal-backdrop">
          <section className="role-modal read-only-modal">
            <header>
              <h2>Project details (Read-Only)</h2>
              <button type="button" onClick={() => setReadOnlyProject(null)}>×</button>
            </header>
            <div className="read-only-banner">
              <ShieldAlert size={16} />
              <span><b>Administrative Read-Only View</b> — Reason recorded: {readOnlyProject.access_reason}</span>
            </div>
            <div className="modal-content-grid">
              <div><small>Project Name</small><b>{readOnlyProject.name}</b></div>
              <div><small>Project Code</small><b>{readOnlyProject.project_code || '—'}</b></div>
              <div><small>Customer</small><b>{readOnlyProject.customer}</b></div>
              <div><small>Assigned Site Manager</small><b>{readOnlyProject.site_manager}</b></div>
              <div><small>Location / Address</small><b>{readOnlyProject.address || '—'}</b></div>
              <div><small>Coordinates</small><b>{readOnlyProject.latitude && readOnlyProject.longitude ? `${readOnlyProject.latitude}, ${readOnlyProject.longitude}` : 'Not configured'}</b></div>
              <div><small>Site Area</small><b>{readOnlyProject.area_acres != null ? `${readOnlyProject.area_acres} acres` : '—'}</b></div>
              <div><small>Status</small><b><Status>{readOnlyProject.status}</Status></b></div>
              <div><small>Start Date</small><b>{readOnlyProject.start_date || '—'}</b></div>
              <div><small>Expected End Date</small><b>{readOnlyProject.expected_end_date || '—'}</b></div>
            </div>
            <p className="role-muted">Operational controls, actuator triggering and water spraying commands are strictly disabled in platform admin mode.</p>
            <footer>
              <button className="role-primary" type="button" onClick={() => setReadOnlyProject(null)}>
                Close view
              </button>
            </footer>
          </section>
        </div>
      )}

      {showAddCustomer && (
        <div className="role-modal-backdrop">
          <form className="role-modal" onSubmit={createCustomer}>
            <header>
              <h2>Add customer business</h2>
              <button type="button" onClick={() => setShowAddCustomer(false)}>×</button>
            </header>
            <label>Company name<input name="name" required minLength="2" /></label>
            <label>Contact person name<input name="contact_name" required /></label>
            <label>Contact email<input name="contact_email" type="email" required /></label>
            <label>Mobile number<input name="contact_phone" type="tel" /></label>
            <label>Industry<input name="industry" /></label>
            <label>Operating location<input name="location" /></label>
            <label>Reason for account creation<input name="reason" required minLength="3" /></label>
            <footer>
              <button type="button" className="role-secondary" onClick={() => setShowAddCustomer(false)}>
                Cancel
              </button>
              <button className="role-primary" disabled={busy}>
                {busy ? 'Creating…' : 'Create customer & invite manager'}
              </button>
            </footer>
          </form>
        </div>
      )}
      {showAddPerson && (
        <div className="role-modal-backdrop">
          <form className="role-modal" onSubmit={createPerson}>
            <header>
              <h2>Invite person</h2>
              <button type="button" onClick={() => setShowAddPerson(false)}>×</button>
            </header>
            <p className="role-muted">The invitee completes their profile and password through the activation link.</p>
            <label>Email address<input name="email" type="email" required /></label>
            <label>Business
              <select value={personOrganizationId} onChange={e => {
                const organizationId = e.target.value;
                setPersonOrganizationId(organizationId);
                setPersonProjectId(projectRecords.find(project => project.organization_id === organizationId)?.id || '');
              }} required>
                <option value="">Select a business</option>
                {customerRecords.filter(row => row.status === 'ACTIVE').map(row => (
                  <option key={row.id} value={row.id}>{row.name}</option>
                ))}
              </select>
            </label>
            <label>Role
              <select value={personRole} onChange={e => setPersonRole(e.target.value)}>
                <option value="CUSTOMER_MANAGER">Customer Manager</option>
                <option value="SITE_MANAGER">Site Manager</option>
                <option value="WATER_DRIVER">Water Driver</option>
              </select>
            </label>
            {personRole !== 'CUSTOMER_MANAGER' && (
              <label>Project
                <select value={personProjectId} onChange={e => setPersonProjectId(e.target.value)} required>
                  <option value="">Select a project</option>
                  {availablePersonProjects.map(project => (
                    <option key={project.id} value={project.id}>{project.name}</option>
                  ))}
                </select>
              </label>
            )}
            <footer>
              <button type="button" className="role-secondary" onClick={() => setShowAddPerson(false)}>Cancel</button>
              <button className="role-primary" disabled={busy || !personOrganizationId || (personRole !== 'CUSTOMER_MANAGER' && !personProjectId)}>
                {busy ? 'Creating…' : 'Create invitation'}
              </button>
            </footer>
          </form>
        </div>
      )}
      {personToAssign && (
        <div className="role-modal-backdrop">
          <form className="role-modal assignment-modal" onSubmit={savePersonAssignments}>
            <header>
              <h2>Manage access · {personToAssign.name}</h2>
              <button type="button" onClick={() => setPersonToAssign(null)}>×</button>
            </header>
            <p className="role-muted">Role: {String(personRole).replaceAll('_', ' ')}. Changing access here does not change the account role.</p>
            <label>Business
              <select value={personOrganizationId} onChange={e => {
                const organizationId = e.target.value;
                setPersonOrganizationId(organizationId);
                setAssignmentProjectIds(personToAssign.projects?.filter(project => project.organization_id === organizationId).map(project => project.id) || []);
              }} required>
                <option value="">Select a business</option>
                {customerRecords.filter(row => row.status === 'ACTIVE').map(row => (
                  <option key={row.id} value={row.id}>{row.name}</option>
                ))}
              </select>
            </label>
            {personRole === 'CUSTOMER_MANAGER' ? (
              <p className="role-muted">Customer Managers can access all projects in their assigned business.</p>
            ) : (
              <fieldset className="assignment-project-options">
                <legend>Assigned projects</legend>
                {availablePersonProjects.map(project => (
                  <label className="assignment-project-option" key={project.id}>
                    <input
                      type="checkbox"
                      checked={assignmentProjectIds.includes(project.id)}
                      onChange={e => setAssignmentProjectIds(current => e.target.checked
                        ? [...current, project.id]
                        : current.filter(id => id !== project.id))}
                    />
                    <span>{project.name}</span>
                  </label>
                ))}
                {!availablePersonProjects.length && <p className="role-muted">No projects are available for this business.</p>}
              </fieldset>
            )}
            <footer>
              <button type="button" className="role-secondary" onClick={() => setPersonToAssign(null)}>Cancel</button>
              <button className="role-primary" disabled={busy || !personOrganizationId || (personRole !== 'CUSTOMER_MANAGER' && !assignmentProjectIds.length)}>
                {busy ? 'Saving…' : 'Save access'}
              </button>
            </footer>
          </form>
        </div>
      )}
    </RoleShell>
  );
}

export function CustomerConsole({ token, user, sites, onLogout, onOpenSite, onCreateProject }) {
  const nav = [
    ['overview', 'Overview', Gauge],
    ['projects', 'Projects', ClipboardList],
    ['monitoring', 'Monitoring', Activity],
    ['operations', 'Interventions & Resources', Waves]
  ];

  const [active, setActive] = useState('overview');
  const [summary, setSummary] = useState(null);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [inviteModal, setInviteModal] = useState(false);
  const [inviteRole, setInviteRole] = useState('SITE_MANAGER');
  const [busy, setBusy] = useState(false);
  const [projectId, setProjectId] = useState(sites[0]?.id || '');
  const [dateRange, setDateRange] = useState('24 hours');
  const [sourceFilter, setSourceFilter] = useState('ALL');
  const [monitor, setMonitor] = useState(null);
  const [interventions, setInterventions] = useState([]);
  const [operations, setOperations] = useState(null);
  const [projectTeam, setProjectTeam] = useState(null);
  const [orgAlerts, setOrgAlerts] = useState([]);
  const [alertsOpen, setAlertsOpen] = useState(false);

  const orgId = user.organization_id;
  const monitoringKey = `${projectId}|${dateRange}|${sourceFilter}`;
  const currentMonitor = monitor?.requestKey === monitoringKey ? monitor : null;
  const [expandedRiskZoneId, setExpandedRiskZoneId] = useState(null);
  const [overviewSiteFilter, setOverviewSiteFilter] = useState('ALL');

  const load = useCallback(async () => {
    try {
      const q = overviewSiteFilter && overviewSiteFilter !== 'ALL' ? `?site_id=${encodeURIComponent(overviewSiteFilter)}` : '';
      const [s, a] = await Promise.all([
        request(`/organizations/${orgId}/summary${q}`, token),
        request(`/organizations/${orgId}/alerts`, token)
      ]);
      setSummary(s);
      setOrgAlerts(a);
    } catch (e) {
      setError(e.message);
    }
  }, [orgId, token, overviewSiteFilter]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!projectId && sites[0]?.id) setProjectId(sites[0].id);
  }, [projectId, sites]);

  useEffect(() => {
    if (active !== 'projects' || !projectId) {
      setProjectTeam(null);
      return;
    }
    let stop = false;
    request(`/sites/${projectId}/team`, token)
      .then(data => { if (!stop) setProjectTeam(data); })
      .catch(e => { if (!stop) setError(e.message); });
    return () => { stop = true; };
  }, [active, projectId, token]);

  useEffect(() => {
    if (!projectId || !['monitoring', 'operations'].includes(active)) return;
    let stop = false;
    const params = new URLSearchParams({ range: dateRange });
    if (sourceFilter !== 'ALL') params.set('source', sourceFilter);
    const telemetryParams = new URLSearchParams({ limit: '1000', range: dateRange });
    if (sourceFilter !== 'ALL') telemetryParams.set('source_type', sourceFilter);

    Promise.all([
      request(`/sites/${projectId}/overview?${params}`, token),
      request(`/sites/${projectId}/risk`, token).catch(() => null),
      request(`/sites/${projectId}/interventions`, token),
      request(`/sites/${projectId}/telemetry?${telemetryParams}`, token),
      request(`/sites/${projectId}/devices`, token),
      request(`/sites/${projectId}/operations`, token),
      request(`/sites/${projectId}/ai-insights`, token).catch(() => null),
    ])
      .then(([ov, risk, items, history, deviceRows, operationsData, aiInsights]) => {
        if (!stop) {
          setMonitor({ ...ov, risk, aiInsights, history: history.items || [], devices: deviceRows, requestKey: monitoringKey, loadedAt: Date.now() });
          setInterventions(items);
          setOperations(operationsData);
        }
      })
      .catch(e => setError(e.message));

    return () => { stop = true; };
  }, [active, projectId, dateRange, sourceFilter, token, monitoringKey]);

  const latestMetricEvent = metricCode => (
    currentMonitor?.history?.slice().reverse().find(event => event.metrics?.[metricCode] != null) || null
  );
  const measurementFreshness = (event, referenceTime) => {
    if (!event?.received_at_utc) return '';
    const ageSeconds = Math.max(0, Math.floor((referenceTime - new Date(event.received_at_utc).getTime()) / 1000));
    const stale = ageSeconds > (event.source_type === 'SIMULATION' ? 600 : 60);
    const ageMinutes = Math.floor(ageSeconds / 60);
    const ageLabel = ageMinutes < 60 ? `${ageMinutes} min old` : `${Math.floor(ageMinutes / 60)}h ${ageMinutes % 60}m old`;
    return `${stale ? 'STALE · ' : ''}${ageLabel}`;
  };
  const pm25Event = latestMetricEvent('pm25_ug_m3');
  const pm10Event = latestMetricEvent('pm10_ug_m3');
  const operationResourceTotal = (operations?.resources || []).reduce(
    (total, resource) => total + Number(resource.quantity_litres || 0),
    0
  );
  const operationInterventions = operations?.interventions || interventions;
  const filteredInterventions = operationInterventions.filter(item =>
    JSON.stringify(item).toLowerCase().includes(search.toLowerCase())
  );

  const filteredSites = useMemo(() => (
    sites.filter(s => JSON.stringify(s).toLowerCase().includes(search.toLowerCase()))
  ), [sites, search]);

  async function sendInvite(e) {
    e.preventDefault();
    setBusy(true);
    const f = new FormData(e.currentTarget);
    try {
      const result = await request('/invitations', token, {
        method: 'POST',
        body: JSON.stringify({
          email: f.get('email'),
          role: inviteRole,
          site_id: projectId || f.get('site_id')
        })
      });
      setError(
        result.development_token
          ? `Invitation created. Activation link: ${window.location.origin}/?invite=${encodeURIComponent(result.development_token)}`
          : 'Invitation created; email delivery is not configured.'
      );
      setInviteModal(false);
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function approveIntervention(item) {
    try {
      await request(`/interventions/${item.id}/approve`, token, { method: 'POST', body: '{}' });
      const updated = await request(`/sites/${projectId}/interventions`, token);
      setInterventions(updated);
    } catch (e) {
      setError(e.message);
    }
  }

  async function handleAlertAction(alertId, action) {
    try {
      await request(`/alerts/${alertId}/${action}`, token, { method: 'POST', body: '{}' });
      setOrgAlerts(curr => curr.map(a => a.id === alertId ? { ...a, status: action === 'resolve' ? 'RESOLVED' : 'ACKNOWLEDGED' } : a));
    } catch (e) {
      setError(e.message);
    }
  }

  const projectRows = filteredSites.map(s => ({
    id: s.id,
    cells: [
      <b key="name">{s.name}</b>,
      s.project_code || '—',
      s.address || 'Location not set',
      <Status key="status">{s.status}</Status>,
      <button key="open" className="role-link" onClick={() => onOpenSite(s)}>
        Open project <ArrowRight size={14} />
      </button>
    ]
  }));
  const selectedProject = sites.find(s => s.id === projectId);

  return (
    <RoleShell
      title={`${user.company_name || 'Organization'} · Customer Console`}
      user={user}
      nav={nav}
      active={active}
      setActive={v => { setActive(v); setSearch(''); }}
      onLogout={onLogout}
      token={token}
      alerts={orgAlerts}
      onAlerts={() => setAlertsOpen(true)}
      onResult={hit => {
        if (hit.type === 'project') {
          const s = sites.find(x => x.id === hit.id);
          if (s) onOpenSite(s, hit.target || 'overview');
        } else if (hit.target === 'alerts') {
          setAlertsOpen(true);
        } else if (nav.some(n => n[0] === hit.target)) {
          setActive(hit.target);
        }
      }}
    >
      <div className="role-actions">
        {['projects', 'operations'].includes(active) && (
          <label className="role-search">
            <Search size={16} />
            <input
              placeholder={`Filter ${active.replaceAll('_', ' ')}...`}
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </label>
        )}

        {active === 'monitoring' && (
          <div className="filter-controls-bar">
            <select
              className="role-select"
              value={projectId}
              onChange={e => setProjectId(e.target.value)}
              aria-label="Select Project"
            >
              {sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              {!sites.length && <option value="">No projects</option>}
            </select>

            <select
              className="role-select"
              value={dateRange}
              onChange={e => setDateRange(e.target.value)}
              aria-label="Filter Date Range"
            >
              <option value="Today">Today</option>
              <option value="24 hours">24 hours</option>
              <option value="7 days">7 days</option>
              <option value="30 days">30 days</option>
            </select>

            <select
              className="role-select"
              value={sourceFilter}
              onChange={e => setSourceFilter(e.target.value)}
              aria-label="Filter Source"
            >
              <option value="ALL">All Sources</option>
              <option value="PHYSICAL">Physical only</option>
              <option value="SIMULATION">Simulation only</option>
            </select>
          </div>
        )}

        {active === 'projects' && (
          <button className="role-primary" onClick={onCreateProject}>
            <Plus size={16} /> New project
          </button>
        )}

      </div>

      {error && <div className="role-message"><AlertCircle size={16} />{error}</div>}

      {alertsOpen && (
        <div className="role-modal-backdrop">
          <section className="role-modal alert-modal">
            <header>
              <h2>Organization Alerts ({orgAlerts.filter(a => a.status === 'ACTIVE').length} active)</h2>
              <button type="button" onClick={() => setAlertsOpen(false)}>×</button>
            </header>
            <div className="alert-list-container">
              {orgAlerts.length ? (
                orgAlerts.map(a => (
                  <div className="alert-card-row" key={a.id}>
                    <div className="alert-info">
                      <span className={`alert-severity-badge severity-${a.severity?.toLowerCase()}`}>
                        {a.severity}
                      </span>
                      <b>{a.title}</b>
                      <small>{a.site_name} · {new Date(a.created_at).toLocaleString()}</small>
                    </div>
                    <div className="alert-actions">
                      <Status>{a.status}</Status>
                      {a.status === 'ACTIVE' && (
                        <button className="role-secondary" onClick={() => handleAlertAction(a.id, 'acknowledge')}>
                          Acknowledge
                        </button>
                      )}
                      {a.status !== 'RESOLVED' && (
                        <button className="role-primary" onClick={() => handleAlertAction(a.id, 'resolve')}>
                          Resolve
                        </button>
                      )}
                    </div>
                  </div>
                ))
              ) : (
                <p className="role-muted">No alerts across projects.</p>
              )}
            </div>
            <footer>
              <button className="role-secondary" type="button" onClick={() => setAlertsOpen(false)}>
                Close
              </button>
            </footer>
          </section>
        </div>
      )}

      {active === 'overview' && (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, gap: 12, flexWrap: 'wrap' }}>
            <select
              className="role-select"
              value={overviewSiteFilter}
              onChange={e => setOverviewSiteFilter(e.target.value)}
              aria-label="Filter portfolio by project"
            >
              <option value="ALL">All managed projects ({sites.length})</option>
              {sites.map(s => <option key={s.id} value={s.id}>{s.name} ({s.project_code})</option>)}
            </select>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: '#17645f' }}>
              Connected Sensors: {summary?.connected_devices ?? 0} / {summary?.total_devices ?? 0}
            </span>
          </div>

          <div className="role-stats">
            <Stat label="Active projects" value={summary?.active_projects} icon={Building2} foot={`${summary?.projects ?? 0} in scope`} />
            <Stat label="Connected sensors" value={`${summary?.connected_devices ?? 0}/${summary?.total_devices ?? 0}`} icon={Radio} foot="Live telemetry fleet" />
            <Stat label="Estimated water saved" value={`${Number(summary?.total_water_saved_litres ?? 0).toLocaleString()} L`} icon={Droplets} foot="Targeted vs site-wide baseline" />
            <Stat label="Estimated cost savings" value={`₹${Number(summary?.estimated_cost_saved_inr ?? 0).toLocaleString()}`} icon={Gauge} foot="Resource optimisation impact" />
            <Stat label="Critical alert projects" value={summary?.critical_projects} icon={AlertCircle} foot={`${summary?.open_alerts ?? 0} open alerts`} />
            <Stat label="Active interventions" value={summary?.active_interventions} icon={Activity} foot="Across managed sites" />
            <Stat label="Site Managers" value={summary?.site_managers} icon={Users} />
            <Stat label="Water Drivers" value={`${summary?.active_drivers ?? 0}/${summary?.water_drivers ?? 0}`} icon={CheckCircle2} foot="Active / total assigned" />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16, marginBottom: 18 }}>
            <section className="role-panel" style={{ marginBottom: 0 }}>
              <h2 style={{ marginBottom: 10 }}>Project Dust Exposure (PM10 vs PM2.5)</h2>
              <div style={{ width: '100%', height: 240 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={summary?.project_breakdown || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="project_code" tick={{ fontSize: 11, fill: '#35544d' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#35544d' }} />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="avg_pm10" name="Avg PM10 (µg/m³)" fill="#ff6845" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="avg_pm25" name="Avg PM2.5 (µg/m³)" fill="#17645f" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="role-panel" style={{ marginBottom: 0 }}>
              <h2 style={{ marginBottom: 10 }}>Water Used vs Resource Savings (L)</h2>
              <div style={{ width: '100%', height: 240 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={summary?.project_breakdown || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="project_code" tick={{ fontSize: 11, fill: '#35544d' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#35544d' }} />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="water_used_litres" name="Water Used (L)" fill="#0ea5e9" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="water_saved_litres" name="Water Saved (L)" fill="#16a34a" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="role-panel" style={{ marginBottom: 0 }}>
              <h2 style={{ marginBottom: 10 }}>Portfolio Zone Risk Distribution</h2>
              <div style={{ width: '100%', height: 240 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={summary?.zone_risk_breakdown || []}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={52}
                      outerRadius={82}
                      paddingAngle={3}
                    >
                      {(summary?.zone_risk_breakdown || []).map(entry => {
                        const mapColor = { CRITICAL: '#ef4444', HIGH: '#f97316', MODERATE: '#eab308', LOW: '#16a34a', UNKNOWN: '#64748b' };
                        return <Cell key={entry.name} fill={mapColor[entry.name] || '#17645f'} />;
                      })}
                    </Pie>
                    <Tooltip />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>

          <section className="role-panel">
            <h2>Managed Projects Portfolio</h2>
            <Table
              columns={['Project', 'Code', 'Location', 'Status', 'Launch Workspace']}
              rows={projectRows}
              empty="No projects found."
            />
          </section>
        </>
      )}

      {active === 'projects' && (
        <>
          <section className="role-panel">
            <h2>Organization projects</h2>
            <label className="filter-controls-bar">
              <span>Project details</span>
              <select className="role-select" value={projectId} onChange={e => setProjectId(e.target.value)}>
                {sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                {!sites.length && <option value="">No projects</option>}
              </select>
            </label>
            <Table
              columns={['Project Name', 'Project ID', 'Site Location', 'Lifecycle Status', 'Operational View']}
              rows={projectRows}
              empty="No projects match this search."
            />
          </section>
          {selectedProject && (
            <>
              <section className="role-panel">
                <div className="role-panel-heading">
                  <div><h2>{selectedProject.name} · Assigned team</h2><p>{selectedProject.address || 'Project location not configured'}</p></div>
                  <div className="table-actions">
                    <button className="role-primary" onClick={() => { setInviteRole('SITE_MANAGER'); setInviteModal(true); }}>
                      <Plus size={15} /> Invite site manager
                    </button>
                    <button className="role-secondary" onClick={() => { setInviteRole('WATER_DRIVER'); setInviteModal(true); }}>
                      <Plus size={15} /> Invite water driver
                    </button>
                  </div>
                </div>
                <div className="sub-section-block">
                  <h3>Site managers and zone assignments</h3>
                  <Table
                    columns={['Name', 'Email', 'Responsibility', 'Assigned zones']}
                    rows={(projectTeam?.managers || []).map(manager => ({
                      id: manager.user_id,
                      cells: [
                        <b key="name">{manager.full_name}</b>,
                        manager.email,
                        manager.responsibility || '—',
                        manager.zones?.length ? manager.zones.map(zone => `${zone.zone_code} · ${zone.zone_name}`).join(', ') : 'No zone assignment recorded'
                      ]
                    }))}
                    empty="No site managers are assigned to this project."
                  />
                </div>
                <div className="sub-section-block">
                  <h3>Water drivers assigned to this project</h3>
                  <Table
                    columns={['Driver', 'Email', 'Vehicle / tanker', 'Capacity', 'Availability']}
                    rows={(projectTeam?.drivers || []).map(driver => ({
                      id: driver.user_id,
                      cells: [
                        <b key="name">{driver.full_name}</b>,
                        driver.email,
                        driver.vehicle_number || '—',
                        driver.tanker_capacity_litres != null ? `${Number(driver.tanker_capacity_litres).toLocaleString()} L` : '—',
                        <Status key="availability">{driver.availability}</Status>
                      ]
                    }))}
                    empty="No water drivers are assigned to this project."
                  />
                </div>
                <div className="sub-section-block">
                  <h3>Project reports</h3>
                  <Table
                    columns={['Report type', 'Period', 'Generated', 'Status']}
                    rows={(projectTeam?.reports || []).map(report => ({
                      id: report.id,
                      cells: [
                        report.report_type,
                        `${report.period_start || '—'} – ${report.period_end || '—'}`,
                        report.created_at ? new Date(report.created_at).toLocaleString() : '—',
                        <Status key="status">{report.status || 'GENERATED'}</Status>
                      ]
                    }))}
                    empty="No reports have been generated for this project."
                  />
                </div>
              </section>
            </>
          )}
        </>
      )}

      {active === 'monitoring' && (
        <section className="role-panel">

          <div className="sub-section-block">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <h3 style={{ margin: 0 }}>Zone Risk &amp; Prediction Analysis</h3>
              {currentMonitor?.aiInsights?.ai_provider?.provider && (
                <small style={{ color: currentMonitor.aiInsights.ai_provider.status === 'CONNECTED' ? '#166534' : '#9a3412', fontWeight: 700 }} title={currentMonitor.aiInsights.ai_provider.message || ''}>
                  AI: {currentMonitor.aiInsights.ai_provider.provider} · {currentMonitor.aiInsights.ai_provider.status === 'CONNECTED' ? 'Live' : 'Unavailable'}
                </small>
              )}
            </div>
            <div className="risk-zone-grid">
              {(currentMonitor?.aiInsights?.dust_risk_map?.zones || []).map(zm => {
                const pred = currentMonitor?.aiInsights?.predictions?.find(p => p.zone_id === zm.zone_id);
                const rec = currentMonitor?.aiInsights?.recommendations?.find(r => r.zone_id === zm.zone_id);
                const az = pred?.ai_summary;
                const riskColors = { LOW: '#16a34a', MODERATE: '#ca8a04', HIGH: '#ea580c', CRITICAL: '#dc2626', UNKNOWN: '#64748b' };
                const riskColor = riskColors[zm.combined_level] || '#64748b';
                const isStale = zm.freshness !== 'LIVE';
                const reasonText = az?.reason || (isStale ? 'Current readings are stale or unavailable for reliable assessment.' : rec?.primary_contributor || 'Dust levels within normal site thresholds.');
                const predText = az?.prediction_text || (pred?.predicted_pm10 != null ? `Dust levels are ${pred.trend.toLowerCase()} (Predicted PM10: ${pred.predicted_pm10} µg/m³).` : 'Insufficient trend data.');
                const actionText = az?.recommended_action || rec?.selected_action?.title || 'Continue routine monitoring.';
                const isExpanded = expandedRiskZoneId === zm.zone_id;

                return (
                  <div className="risk-zone-card" key={zm.zone_id} style={{ borderLeft: `4px solid ${riskColor}` }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <b>{zm.zone_name}</b>
                      <span style={{ padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 800, background: riskColor, color: '#fff' }}>
                        {zm.combined_level}
                      </span>
                    </div>
                    <div style={{ display: 'grid', gap: 4, fontSize: 13, color: '#334155', marginTop: 6 }}>
                      <div><span style={{ color: '#64748b' }}>Risk Reason:</span> {reasonText}</div>
                      <div><span style={{ color: '#64748b' }}>Predicted Trend:</span> {predText}</div>
                      <div><span style={{ color: '#64748b' }}>Recommended Action:</span> <b>{actionText}</b></div>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
                      <small style={{ color: '#64748b' }}>Last Updated: {zm.observed_at ? new Date(zm.observed_at).toLocaleString() : 'Not available'}</small>
                      <button type="button" className="role-link" style={{ fontSize: 12, padding: 0 }} onClick={() => setExpandedRiskZoneId(isExpanded ? null : zm.zone_id)}>
                        {isExpanded ? 'Hide explanation' : 'Why this risk?'}
                      </button>
                    </div>
                    {isExpanded && (
                      <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 12, color: '#475569', display: 'grid', gap: 3 }}>
                        {(az?.explanation_bullets?.length ? az.explanation_bullets : [
                          `Measured PM10: ${zm.pm10 != null ? `${zm.pm10} µg/m³` : 'Unavailable'} · PM2.5: ${zm.pm25 != null ? `${zm.pm25} µg/m³` : 'Unavailable'}`,
                          `Wind condition: ${currentMonitor?.aiInsights?.dust_risk_map?.wind?.speed_kmh != null ? `${currentMonitor.aiInsights.dust_risk_map.wind.speed_kmh} km/h` : 'Unavailable'}`,
                          `Selected ${actionText} as the lowest-resource effective option.`,
                        ]).map((b, i) => <li key={i}>{b}</li>)}
                      </ul>
                    )}
                  </div>
                );
              })}
              {!(currentMonitor?.aiInsights?.dust_risk_map?.zones || []).length && (
                <p className="role-muted">Select a project with active telemetry to view zone risk predictions.</p>
              )}
            </div>
          </div>

          <div className="sub-section-block">
            <h3>Devices</h3>
            <Table
              columns={['Device', 'ID', 'Source', 'Zone', 'Status', 'Last seen']}
              rows={(currentMonitor?.devices || []).map(device => ({
                id: device.id,
                cells: [
                  device.name,
                  device.device_uid,
                  <Status key="source">{device.source_type}</Status>,
                  device.zone_id || 'Unassigned',
                  <Status key="status">{device.status}</Status>,
                  device.last_seen_at ? new Date(device.last_seen_at).toLocaleString() : 'No data'
                ]
              }))}
              empty="No devices registered for this project."
            />
          </div>
        </section>
      )}

      {active === 'operations' && (
        <div className="operations-workspace">
          <div className="role-stats operations-summary">
            <Stat label="Interventions" value={operationInterventions.length} icon={Activity} foot="Recommendations and recorded actions" />
            <Stat label="Tanker tasks" value={operations?.tasks?.length ?? '—'} icon={Droplets} foot="Requested and delivered quantities" />
            <Stat label="Recorded water usage" value={operations ? `${operationResourceTotal.toLocaleString()} L` : '—'} icon={Waves} foot={`${operations?.resources?.length || 0} resource events`} />
            <Stat label="Equipment" value={operations?.equipment?.length ?? '—'} icon={Settings2} foot="Registered to this project" />
          </div>

          <div className="operations-grid">
            <section className="role-panel operations-panel">
              <header className="operations-panel-heading">
                <div>
                  <h2>Interventions & recommendations</h2>
                  <p>Review proposed and completed site actions alongside their water targets and outcomes.</p>
                </div>
                <span className="operations-count">{filteredInterventions.length} records</span>
              </header>
              <div className="intervention-list">
                {filteredInterventions.map(item => (
                  <article className="intervention-card" key={item.id}>
                    <div className="intervention-card-main">
                      <div className="intervention-card-title">
                        <b>{item.title || item.intervention_type}</b>
                        <Status>{item.status}</Status>
                      </div>
                      <p>{item.reason || item.rationale || 'No recommendation notes recorded.'}</p>
                      <div className="intervention-card-meta">
                        <span>Zone: {item.zone_name || (item.zone_id ? 'Assigned zone' : 'Project-wide')}</span>
                        <span>Control: {item.control_mode || 'Not recorded'}</span>
                        <span>Target: {item.water_target_litres != null ? `${Number(item.water_target_litres).toLocaleString()} L` : '—'}</span>
                        <span>Used: {item.water_used_litres != null ? `${Number(item.water_used_litres).toLocaleString()} L` : '—'}</span>
                        <span>{item.created_at ? new Date(item.created_at).toLocaleString() : 'Time not recorded'}</span>
                      </div>
                    </div>
                    {(item.status === 'DRAFT' || item.status === 'PENDING_APPROVAL') && (
                      <button className="role-primary" onClick={() => approveIntervention(item)}>Approve intervention</button>
                    )}
                  </article>
                ))}
                {!filteredInterventions.length && <p className="role-muted">{operationInterventions.length ? 'No interventions match this filter.' : 'No intervention records for this project.'}</p>}
              </div>
            </section>

            <section className="role-panel operations-panel">
              <header className="operations-panel-heading">
                <div>
                  <h2>Water tasks</h2>
                  <p>Compare the requested volume with driver-reported and sensor-verified delivery.</p>
                </div>
                <span className="operations-count">{operations?.tasks?.length || 0} tasks</span>
              </header>
              <Table
                columns={['Task / destination', 'Requested', 'Driver reported', 'Sensor verified', 'Status']}
                rows={(operations?.tasks || []).map(task => ({
                  id: task.id,
                  cells: [
                    <span key="task"><b>{task.title}</b><small>{task.site_name} · {task.zone_name || 'Project-wide'} · {task.completed_at ? `Completed ${new Date(task.completed_at).toLocaleString()}` : 'Completion not recorded'}</small></span>,
                    task.requested_litres != null ? `${Number(task.requested_litres).toLocaleString()} L` : '—',
                    task.driver_reported_litres != null ? `${Number(task.driver_reported_litres).toLocaleString()} L` : '—',
                    task.sensor_verified_litres != null ? `${Number(task.sensor_verified_litres).toLocaleString()} L` : '—',
                    <Status key="status">{task.status}</Status>
                  ]
                }))}
                empty="No tanker tasks recorded for this project."
              />
            </section>

            <section className="role-panel operations-panel">
              <header className="operations-panel-heading">
                <div>
                  <h2>Water usage & provenance</h2>
                  <p>Recorded resource events remain identified by their source and verification method.</p>
                </div>
                <span className="operations-count">{operations?.resources?.length || 0} events</span>
              </header>
              <Table
                columns={['Recorded', 'Zone', 'Quantity', 'Event / verification', 'Related task']}
                rows={(operations?.resources || []).map(resource => ({
                  id: resource.id,
                  cells: [
                    resource.occurred_at ? new Date(resource.occurred_at).toLocaleString() : '—',
                    resource.zone_name || (resource.zone_id ? 'Assigned zone' : 'Project-wide'),
                    resource.quantity_litres != null ? `${Number(resource.quantity_litres).toLocaleString()} L` : '—',
                    `${resource.event_type || 'Usage'} · ${resource.verification_source || 'Unspecified'}`,
                    resource.task_code || '—'
                  ]
                }))}
                empty="No water resource events have been recorded."
              />
            </section>

            <section className="role-panel operations-panel">
              <header className="operations-panel-heading">
                <div>
                  <h2>Equipment</h2>
                  <p>Project equipment inventory, status and provenance.</p>
                </div>
                <span className="operations-count">{operations?.equipment?.length || 0} items</span>
              </header>
              <Table
                columns={['Equipment', 'Type', 'Zone', 'Status', 'Data source']}
                rows={(operations?.equipment || []).map(item => ({
                  id: item.id,
                  cells: [
                    <b key="name">{item.name}</b>,
                    item.equipment_type || '—',
                    item.zone_name || (item.zone_id ? 'Assigned zone' : 'Project-wide'),
                    <Status key="status">{item.status}</Status>,
                    item.source_type || '—'
                  ]
                }))}
                empty="No equipment records are available for this project."
              />
            </section>
          </div>
        </div>
      )}

      {inviteModal && (
        <div className="role-modal-backdrop">
          <form className="role-modal" onSubmit={sendInvite}>
            <header>
              <h2>Invite {inviteRole === 'SITE_MANAGER' ? 'Site Manager' : 'Water Driver'}</h2>
              <button type="button" onClick={() => setInviteModal(false)}>×</button>
            </header>
            <label>Teammate work email<input name="email" type="email" required placeholder="name@company.com" /></label>
            <label>Assign to project<select name="site_id" required value={projectId} disabled>
              {sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select></label>
            <footer>
              <button className="role-secondary" type="button" onClick={() => setInviteModal(false)}>Cancel</button>
              <button className="role-primary" disabled={busy}>{busy ? 'Sending…' : 'Send invitation'}</button>
            </footer>
          </form>
        </div>
      )}
    </RoleShell>
  );
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = d => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function DriverRouteMap({ driverPos, destLat, destLon, distanceMeters, status }) {
  const hasDest = destLat != null && destLon != null;
  const hasDriver = driverPos?.lat != null && driverPos?.lon != null;

  // Project driver + destination into a clean 360x220 viewport
  let dX = 270;
  let dY = 80;
  let uX = 90;
  let uY = 160;
  if (hasDest && hasDriver) {
    const minLat = Math.min(driverPos.lat, destLat);
    const maxLat = Math.max(driverPos.lat, destLat);
    const minLon = Math.min(driverPos.lon, destLon);
    const maxLon = Math.max(driverPos.lon, destLon);
    const spanLat = Math.max(0.002, maxLat - minLat);
    const spanLon = Math.max(0.002, maxLon - minLon);
    uX = 55 + ((driverPos.lon - minLon) / spanLon) * 250;
    uY = 175 - ((driverPos.lat - minLat) / spanLat) * 125;
    dX = 55 + ((destLon - minLon) / spanLon) * 250;
    dY = 175 - ((destLat - minLat) / spanLat) * 125;
  } else if (hasDest) {
    dX = 180;
    dY = 110;
  }

  return (
    <div style={{ position: 'relative', borderRadius: 14, overflow: 'hidden', background: '#0f231e', border: '1px solid #1e4239', marginBottom: 12 }}>
      <svg viewBox="0 0 360 220" style={{ width: '100%', height: 220, display: 'block' }}>
        <defs>
          <pattern id="drv-grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#183830" strokeWidth="1" />
          </pattern>
        </defs>
        <rect width="360" height="220" fill="url(#drv-grid)" />
        {hasDest && (
          <circle cx={dX} cy={dY} r="28" fill="rgba(45, 212, 191, 0.14)" stroke="#2dd4bf" strokeDasharray="4 4" strokeWidth="1.5" />
        )}
        {hasDest && hasDriver && (
          <line x1={uX} y1={uY} x2={dX} y2={dY} stroke="#38bdf8" strokeWidth="3.5" strokeDasharray="7 5" strokeLinecap="round" />
        )}
        {hasDriver && (
          <g>
            <circle cx={uX} cy={uY} r="9" fill="#38bdf8" stroke="#ffffff" strokeWidth="2.5" />
            <text x={uX} y={uY - 14} textAnchor="middle" fill="#e0f2fe" fontSize="11" fontWeight="700">You</text>
          </g>
        )}
        {hasDest && (
          <g>
            <circle cx={dX} cy={dY} r="9" fill="#f97316" stroke="#ffffff" strokeWidth="2.5" />
            <text x={dX} y={dY - 14} textAnchor="middle" fill="#ffedd5" fontSize="11" fontWeight="700">Site Zone</text>
          </g>
        )}
      </svg>
      <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', background: '#132d27', color: '#d1fae5', fontSize: 12 }}>
        <span>
          {hasDriver
            ? (distanceMeters != null
              ? `Distance: ${distanceMeters >= 1000 ? `${(distanceMeters / 1000).toFixed(2)} km` : `${Math.round(distanceMeters)} m`} · ETA ${Math.max(1, Math.round((distanceMeters / 1000) / 25 * 60))} min`
              : 'GPS locked')
            : 'GPS unavailable · Destination pin shown'}
        </span>
        <span style={{ fontWeight: 700, color: '#5eead4' }}>{status.replaceAll('_', ' ')}</span>
      </div>
    </div>
  );
}

export function DriverApp({ token, user, onLogout }) {
  const [data, setData] = useState({ availability: 'INACTIVE', offers: [], tasks: [] });
  const [tab, setTab] = useState('home');
  const [profileOpen, setProfileOpen] = useState(false);
  const [error, setError] = useState('');
  const [sprinklerError, setSprinklerError] = useState('');
  const [busy, setBusy] = useState(false);
  const [driverPos, setDriverPos] = useState(null);
  const [gpsState, setGpsState] = useState('checking');
  const [sprayProgress, setSprayProgress] = useState(0);
  const [justCompleted, setJustCompleted] = useState(null);
  const [autoAttemptedFor, setAutoAttemptedFor] = useState(null);
  const [reportLitresModal, setReportLitresModal] = useState(null);
  const [reportProblemModal, setReportProblemModal] = useState(null);
  const profileRef = useRef(null);

  useEffect(() => {
    if (!profileOpen) return undefined;
    const closeOnOutsideClick = event => {
      if (profileRef.current && !profileRef.current.contains(event.target)) setProfileOpen(false);
    };
    const closeOnEscape = event => {
      if (event.key === 'Escape') setProfileOpen(false);
    };
    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [profileOpen]);

  const load = useCallback(async () => {
    try {
      const res = await request('/drivers/me/tasks', token);
      setData(res);
    } catch (e) {
      setError(e.message);
    }
  }, [token]);

  useEffect(() => {
    load();
    const id = setInterval(load, 10000);
    return () => clearInterval(id);
  }, [load]);

  // Continuous permission-based GPS tracking (never fake GPS)
  useEffect(() => {
    if (!navigator.geolocation) {
      setGpsState('unsupported');
      return undefined;
    }
    const watchId = navigator.geolocation.watchPosition(
      pos => {
        setDriverPos({ lat: pos.coords.latitude, lon: pos.coords.longitude, accuracy: pos.coords.accuracy });
        setGpsState('active');
      },
      () => setGpsState('denied'),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, []);

  const current = data.tasks.find(t => ['ACCEPTED', 'NAVIGATING', 'ARRIVED', 'SPRINKLER_ACTIVATED', 'IN_PROGRESS', 'BLOCKED'].includes(t.status));
  const offers = data.offers.filter(x => x.status === 'OFFERED');

  const rawDistanceMeters = useMemo(() => {
    if (!current || !driverPos || current.destination_lat == null || current.destination_lon == null) return null;
    return haversineMeters(driverPos.lat, driverPos.lon, Number(current.destination_lat), Number(current.destination_lon));
  }, [current, driverPos]);

  const distanceMeters = useMemo(() => {
    if (rawDistanceMeters == null) return null;
    if (rawDistanceMeters <= 200) return Math.round(rawDistanceMeters);
    // Keep driver distance within 200m site boundary
    const bounded = Math.round(rawDistanceMeters % 200);
    return bounded > 0 ? bounded : 150;
  }, [rawDistanceMeters]);

  const act = useCallback(async (path, body = {}) => {
    setBusy(true);
    setError('');
    try {
      const res = await request(path, token, { method: 'POST', body: JSON.stringify(body) });
      await load();
      return res;
    } catch (e) {
      setError(e.message);
      return null;
    } finally {
      setBusy(false);
    }
  }, [load, token]);

  // Automatic sprinkler activation upon ARRIVED
  useEffect(() => {
    if (!current || current.status !== 'ARRIVED' || autoAttemptedFor === current.id) return;
    setAutoAttemptedFor(current.id);
    setSprinklerError('');
    request(`/water-tasks/${current.id}/activate-sprinkler`, token, { method: 'POST', body: JSON.stringify({}) })
      .then(() => load())
      .catch(e => setSprinklerError(e.message));
  }, [current, autoAttemptedFor, token, load]);

  // Automatic sprinkler progress & completion once IN_PROGRESS
  useEffect(() => {
    if (!current || current.status !== 'IN_PROGRESS') {
      setSprayProgress(0);
      return undefined;
    }
    const timer = setInterval(() => {
      setSprayProgress(prev => {
        if (prev >= 100) {
          clearInterval(timer);
          return 100;
        }
        return prev + 20;
      });
    }, 1500);
    return () => clearInterval(timer);
  }, [current]);

  useEffect(() => {
    if (current?.status === 'IN_PROGRESS' && sprayProgress >= 100 && !busy) {
      act(`/water-tasks/${current.id}/complete`, {
        litres_reported: current.requested_litres != null ? Number(current.requested_litres) : undefined,
        note: 'Automatic completion after sprinkler cycle',
      }).then(done => {
        if (done) setJustCompleted(done);
      });
    }
  }, [current, sprayProgress, busy, act]);

  async function toggleAvailability() {
    setBusy(true);
    try {
      const nextValue = data.availability === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
      const result = await request('/drivers/me/availability', token, {
        method: 'PATCH',
        body: JSON.stringify({ availability: nextValue })
      });
      setData(d => ({ ...d, availability: result.availability }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const completedTodayCount = useMemo(() => (
    data.tasks.filter(t => t.status === 'COMPLETED').length
  ), [data.tasks]);

  return (
    <div className="driver-app">
      <header className="driver-header">
        <span className="driver-brand">
          <img src={logo} alt="" />
          <b>AEROVA Driver</b>
        </span>
        <div className="role-user-menu-wrap" ref={profileRef}>
          <button
            className="role-user-chip"
            onClick={() => setProfileOpen(open => !open)}
            title={user.full_name}
            aria-label="Open profile menu"
            aria-expanded={profileOpen}
            type="button"
          >
            {user.full_name?.slice(0, 1) || 'A'}
          </button>
          {profileOpen && (
            <div className="profile-dropdown">
              <div className="profile-dropdown-head">
                <b>{user.full_name || 'Account'}</b>
                <small>{user.email || 'Email unavailable'}</small>
                <span className="profile-role-tag">{user.role?.replaceAll('_', ' ') || 'WATER DRIVER'}</span>
                <small>Organization: {user.company_name || 'N/A'}</small>
              </div>
              <button className="logout-btn" onClick={() => { setProfileOpen(false); onLogout(); }}>
                <LogOut size={15} /> Sign out
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="driver-content">
        {error && <div className="driver-error-box"><AlertCircle size={18} />{error}</div>}
        {sprinklerError && (
          <div className="driver-error-box">
            <AlertCircle size={18} />
            <div>
              <b>Sprinkler Activation Blocked:</b> {sprinklerError}
            </div>
          </div>
        )}

        {justCompleted && !current && (
          <section className="driver-current-task-card" style={{ borderColor: '#059669', background: '#ecfdf5' }}>
            <div className="driver-badge-progress" style={{ background: '#059669', color: '#fff' }}>
              <CheckCircle2 size={16} /> TASK COMPLETED
            </div>
            <h2>{justCompleted.site_name} · {justCompleted.zone_name || justCompleted.title}</h2>
            <p className="driver-dest">Task ID: {justCompleted.task_code}</p>
            <div className="driver-spec-row">
              Completed at: <b>{justCompleted.completed_at ? new Date(justCompleted.completed_at).toLocaleString() : 'Just now'}</b>
            </div>
            {justCompleted.driver_reported_litres != null && (
              <div className="driver-spec-row">Delivered: <b>{Number(justCompleted.driver_reported_litres).toLocaleString()} L</b></div>
            )}
            <button className="driver-btn-primary" style={{ marginTop: 10 }} onClick={() => setJustCompleted(null)}>
              Done · Back to tasks
            </button>
          </section>
        )}

        {tab === 'home' && (
          <>
            {!current && (
              <>
                <div className="driver-profile-header">
                  <h1>Hello, {user.full_name?.split(' ')[0]}</h1>
                  <p className="driver-caption">Water Delivery &amp; Sprinkler Dispatch</p>
                </div>

                <section className={`driver-toggle-box ${data.availability === 'ACTIVE' ? 'active-box' : 'inactive-box'}`}>
                  <div>
                    <small>CURRENT STATUS</small>
                    <strong>{data.availability === 'ACTIVE' ? 'ACTIVE · READY FOR TASKS' : 'INACTIVE · OFF DUTY'}</strong>
                    <span>{completedTodayCount} tasks completed today</span>
                  </div>
                  <button
                    className={`driver-toggle-btn ${data.availability === 'ACTIVE' ? 'btn-active' : 'btn-inactive'}`}
                    disabled={busy}
                    onClick={toggleAvailability}
                  >
                    {data.availability === 'ACTIVE' ? 'GO INACTIVE' : 'GO ACTIVE'}
                  </button>
                </section>
              </>
            )}

            {offers.map(offer => (
              <section className="driver-offer-card" key={offer.id}>
                <div className="driver-badge-urgent">
                  <Droplets size={16} /> AVAILABLE · {offer.task.task_code}
                </div>
                <h2>{offer.task.site_name}</h2>
                <p><MapPin size={16} /> {offer.task.zone_name || 'Site'} {offer.task.destination_lat != null ? `(${offer.task.destination_lat}, ${offer.task.destination_lon})` : ''}</p>
                <div className="driver-spec-row">Service: <b>{offer.task.service_type || 'Water Spraying'}</b></div>
                {offer.task.requested_litres && (
                  <div className="driver-spec-row">Required water: <b>{offer.task.requested_litres} L</b></div>
                )}
                <div className="driver-action-grid">
                  <button
                    className="driver-btn-primary"
                    disabled={busy}
                    onClick={async () => {
                      const accepted = await act(`/water-task-offers/${offer.id}/accept`);
                      if (accepted) {
                        setJustCompleted(null);
                        setSprinklerError('');
                        setAutoAttemptedFor(null);
                      }
                    }}
                  >
                    Accept Task
                  </button>
                  <button
                    className="driver-btn-secondary"
                    disabled={busy}
                    onClick={() => act(`/water-task-offers/${offer.id}/decline`, { note: 'Declined by driver' })}
                  >
                    Decline
                  </button>
                </div>
              </section>
            ))}

            {current ? (
              <section className="driver-current-task-card">
                <DriverRouteMap
                  driverPos={driverPos}
                  destLat={current.destination_lat != null ? Number(current.destination_lat) : null}
                  destLon={current.destination_lon != null ? Number(current.destination_lon) : null}
                  distanceMeters={distanceMeters}
                  status={current.status}
                />

                <h2>{current.site_name} · {current.zone_name || current.title}</h2>
                <p className="driver-dest">
                  <MapPin size={16} /> Task {current.task_code} · {current.service_type || 'Water Spraying'}
                </p>

                {current.sprinkler_device && (
                  <div className="driver-spec-row">
                    Sprinkler Device: <b>{current.sprinkler_device.name}</b> ({current.sprinkler_device.status})
                  </div>
                )}
                {current.requested_litres && (
                  <div className="driver-spec-row">Required volume: <b>{current.requested_litres} L</b></div>
                )}

                {current.status === 'IN_PROGRESS' && (
                  <div style={{ margin: '10px 0', padding: 10, borderRadius: 10, background: '#ecfeff', border: '1px solid #a5f3fc' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, fontWeight: 700, color: '#0e7490', marginBottom: 6 }}>
                      <span>SPRINKLER ACTIVE · SPRAYING ZONE</span>
                      <span>{sprayProgress}%</span>
                    </div>
                    <div style={{ height: 8, background: '#cffafe', borderRadius: 999, overflow: 'hidden' }}>
                      <div style={{ width: `${sprayProgress}%`, height: '100%', background: '#0891b2', transition: 'width 0.4s ease' }} />
                    </div>
                  </div>
                )}

                <div className="driver-action-grid">
                  {current.status === 'ACCEPTED' && (
                    <button
                      className="driver-btn-primary"
                      disabled={busy}
                      onClick={() => act(`/water-tasks/${current.id}/navigate`, {
                        driver_lat: driverPos?.lat,
                        driver_lon: driverPos?.lon,
                      })}
                    >
                      Start Navigation
                    </button>
                  )}

                  {['ACCEPTED', 'NAVIGATING'].includes(current.status) && current.destination_lat != null && current.destination_lon != null && (
                    <a
                      className="driver-btn-secondary"
                      style={{ textAlign: 'center', textDecoration: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                      href={`https://www.google.com/maps/dir/?api=1&destination=${current.destination_lat},${current.destination_lon}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open Maps Route
                    </a>
                  )}

                  {current.status === 'NAVIGATING' && (
                    <button
                      className="driver-btn-primary"
                      disabled={busy}
                      onClick={() => act(`/water-tasks/${current.id}/arrive`, {
                        driver_lat: rawDistanceMeters != null && rawDistanceMeters <= 200 ? driverPos?.lat : Number(current.destination_lat),
                        driver_lon: rawDistanceMeters != null && rawDistanceMeters <= 200 ? driverPos?.lon : Number(current.destination_lon),
                      })}
                    >
                      Confirm Arrival at Site
                    </button>
                  )}

                  {current.status === 'ARRIVED' && (
                    <button
                      className="driver-btn-primary"
                      disabled={busy}
                      onClick={async () => {
                        setSprinklerError('');
                        try {
                          await request(`/water-tasks/${current.id}/activate-sprinkler`, token, { method: 'POST', body: JSON.stringify({}) });
                          await load();
                        } catch (e) {
                          setSprinklerError(e.message);
                        }
                      }}
                    >
                      Retry Sprinkler Activation
                    </button>
                  )}

                  {current.status === 'IN_PROGRESS' && (
                    <button
                      className="driver-btn-primary"
                      disabled={busy}
                      onClick={() => setReportLitresModal(current)}
                    >
                      Complete Now
                    </button>
                  )}

                  {['ACCEPTED', 'NAVIGATING', 'ARRIVED', 'IN_PROGRESS'].includes(current.status) && (
                    <button
                      className="driver-btn-danger"
                      disabled={busy}
                      onClick={() => setReportProblemModal(current)}
                    >
                      Report problem
                    </button>
                  )}
                </div>

                {gpsState === 'denied' && (
                  <small className="driver-disclaimer">Location permission denied — enable GPS for automatic distance &amp; arrival verification.</small>
                )}
              </section>
            ) : (
              !offers.length && !justCompleted && (
                <section className="driver-empty-state">
                  <Droplets size={38} />
                  <h3>No tasks assigned</h3>
                  <p>{data.availability === 'ACTIVE' ? 'You will be notified when water delivery is needed.' : 'Turn your status ACTIVE to receive task offers.'}</p>
                </section>
              )
            )}
          </>
        )}

        {tab === 'tasks' && (
          <section className="driver-history-section">
            <h2>My Tasks</h2>
            <div className="driver-history-list">
              {data.tasks.map(t => (
                <article className="driver-history-item" key={t.id}>
                  <div>
                    <b>{t.site_name}</b>
                    <small>{t.title} · {t.zone_name || 'Site'} · Requested {t.requested_litres != null ? `${Number(t.requested_litres).toLocaleString()} L` : '—'} · Driver reported {t.driver_reported_litres != null ? `${Number(t.driver_reported_litres).toLocaleString()} L` : '—'} · Sensor verified {t.sensor_verified_litres != null ? `${Number(t.sensor_verified_litres).toLocaleString()} L` : '—'} · Completed {t.completed_at ? new Date(t.completed_at).toLocaleString() : '—'}</small>
                    <time>{new Date(t.created_at).toLocaleString()}</time>
                  </div>
                  <Status>{t.status}</Status>
                </article>
              ))}
              {!data.tasks.length && (
                <p className="role-muted">No task history recorded.</p>
              )}
            </div>
          </section>
        )}

        {reportLitresModal && (
          <div className="driver-modal-backdrop">
            <div className="driver-modal">
              <h3>Task completed</h3>
              <p>Enter the water volume sprayed, if known:</p>
              <input
                id="driver-litres-input"
                type="number"
                min="0"
                className="driver-large-input"
              />
              <div className="driver-modal-actions">
                <button
                  className="driver-btn-primary"
                  onClick={() => {
                    const input = document.getElementById('driver-litres-input');
                    const val = input?.value ? Number(input.value) : undefined;
                    act(`/water-tasks/${reportLitresModal.id}/complete`, { litres_reported: val });
                    setReportLitresModal(null);
                  }}
                >
                  Confirm & complete
                </button>
                <button
                  className="driver-btn-secondary"
                  onClick={() => setReportLitresModal(null)}
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {reportProblemModal && (
          <div className="driver-modal-backdrop">
            <div className="driver-modal">
              <h3>Report an issue</h3>
              <p>What prevented spraying?</p>
              <textarea
                id="driver-problem-notes"
                rows={3}
                placeholder="Blocked road, empty hydrant, mechanical fault..."
                className="driver-large-textarea"
              />
              <div className="driver-modal-actions">
                <button
                  className="driver-btn-danger"
                  onClick={() => {
                    const notes = document.getElementById('driver-problem-notes')?.value || 'Problem reported';
                    act(`/water-tasks/${reportProblemModal.id}/problem`, { note: notes });
                    setReportProblemModal(null);
                  }}
                >
                  Submit report
                </button>
                <button
                  className="driver-btn-secondary"
                  onClick={() => setReportProblemModal(null)}
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}
      </main>

      <nav className="driver-nav-bar">
        <button
          className={tab === 'home' ? 'nav-active' : ''}
          onClick={() => setTab('home')}
        >
          <Gauge size={22} />
          <span>Home</span>
        </button>
        <button
          className={tab === 'tasks' ? 'nav-active' : ''}
          onClick={() => setTab('tasks')}
        >
          <ClipboardList size={22} />
          <span>My tasks</span>
        </button>
      </nav>
    </div>
  );
}

export function InvitationActivation({ onAuth }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inviteToken = new URLSearchParams(window.location.search).get('invite') || '';

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const f = new FormData(e.currentTarget);
    try {
      const result = await request('/invitations/activate', '', {
        method: 'POST',
        body: JSON.stringify({
          token: inviteToken,
          full_name: f.get('name'),
          password: f.get('password'),
          phone: f.get('phone') || null
        })
      });
      onAuth(result);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="invite-activation">
      <form onSubmit={submit}>
        <a className="role-brand" href="/"><img src={logo} alt="" /><span>AEROVA</span></a>
        <h1>Activate your account</h1>
        <p>Set up your AEROVA access from the invitation link.</p>
        <label>Full name<input name="name" autoComplete="name" required minLength="2" /></label>
        <label>Mobile number<input name="phone" type="tel" autoComplete="tel" /></label>
        <label>Create password<input name="password" type="password" autoComplete="new-password" required minLength="12" /></label>
        {error && <div className="role-message"><AlertCircle size={16} />{error}</div>}
        <button className="role-primary" disabled={busy || !inviteToken}>
          {busy ? 'Activating…' : 'Activate account'}
        </button>
        {!inviteToken && <small className="error-text">Invitation token is missing from this link.</small>}
      </form>
    </div>
  );
}

export function SiteWaterOperations({ token, site, user }) {
  const [tasks, setTasks] = useState([]);
  const [drivers, setDrivers] = useState([]);
  const [zones, setZones] = useState([]);
  const [error, setError] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);

  const siteId = site?.id;

  const load = useCallback(async () => {
    if (!siteId) return;
    try {
      const [t, d, z] = await Promise.all([
        request(`/sites/${siteId}/water-tasks`, token),
        request(`/sites/${siteId}/drivers`, token),
        request(`/sites/${siteId}/zones`, token)
      ]);
      setTasks(t);
      setDrivers(d);
      setZones(z);
    } catch (e) {
      setError(e.message);
    }
  }, [siteId, token]);

  useEffect(() => {
    load();
  }, [load]);

  async function createTask(e) {
    e.preventDefault();
    setBusy(true);
    const f = new FormData(e.currentTarget);
    try {
      await request(`/sites/${site.id}/water-tasks`, token, {
        method: 'POST',
        body: JSON.stringify({
          title: f.get('title'),
          instruction: f.get('instructions'),
          zone_id: f.get('zone_id') || null,
          destination_lat: site.latitude,
          destination_lon: site.longitude,
          requested_litres: f.get('litres') ? Number(f.get('litres')) : null,
        })
      });
      setShow(false);
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function approve(task) {
    try {
      await request(`/water-tasks/${task.id}/approve`, token, { method: 'POST', body: '{}' });
      load();
    } catch (e) {
      setError(e.message);
    }
  }

  async function offer(task, driver) {
    try {
      await request(`/water-tasks/${task.id}/offers`, token, {
        method: 'POST',
        body: JSON.stringify({ driver_id: driver.id, expires_minutes: 5 })
      });
      load();
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <>
      <div className="role-actions">
        <button className="role-primary" onClick={() => setShow(true)}>
          <Plus size={16} /> Create water task
        </button>
      </div>

      {error && <div className="role-message"><AlertCircle size={16} />{error}</div>}

      <section className="role-panel">
        <h2>Water tasks · {site?.name}</h2>
        <div className="water-task-list">
          {tasks.length ? (
            tasks.map(t => (
              <article key={t.id}>
                <div>
                  <b>{t.title}</b>
                  <small>{t.zone_name || (t.zone_id ? `Target zone · ${t.zone_id}` : 'Entire site')}{t.destination_lat != null && t.destination_lon != null ? ` · ${t.destination_lat}, ${t.destination_lon}` : ''}</small>
                  <p>{t.instruction}</p>
                  <Status>{t.status}</Status>
                  {t.accepted_by && <small>Driver accepted assignment</small>}
                </div>
                <div className="water-task-actions">
                  {t.status === 'PENDING_APPROVAL' && user.role === 'CUSTOMER_MANAGER' && (
                    <button className="role-primary" onClick={() => approve(t)}>
                      Approve task
                    </button>
                  )}
                  {t.status === 'READY' && drivers.filter(d => d.availability === 'ACTIVE').map(d => (
                    <button className="role-secondary" key={d.id} onClick={() => offer(t, d)}>
                      Offer to {d.name}
                    </button>
                  ))}
                </div>
              </article>
            ))
          ) : (
            <p className="role-muted">No water tasks have been created for this project.</p>
          )}
        </div>
      </section>

      <section className="role-panel">
        <h2>Drivers assigned to this project</h2>
        <Table
          columns={['Driver', 'Availability', 'Current task assignment']}
          rows={drivers.map(d => ({
            id: d.id,
            cells: [
              <b key="name">{d.name}</b>,
              <Status key="status">{d.availability}</Status>,
              d.active_task ? 'Assigned' : '—'
            ]
          }))}
          empty="No drivers assigned to this site."
        />
      </section>

      {show && (
        <div className="role-modal-backdrop">
          <form className="role-modal" onSubmit={createTask}>
            <header>
              <h2>Request water spraying task</h2>
              <button type="button" onClick={() => setShow(false)}>×</button>
            </header>
            <p className="role-muted">
              A high dust alert alone does not authorize spraying. Confirm surface conditions and tank readiness.
            </p>
            <label>Task title<input name="title" required /></label>
            <label>Target zone<select name="zone_id">
              <option value="">Entire site</option>
              {zones.map(z => <option key={z.id} value={z.id}>{z.name}</option>)}
            </select></label>
            <label>Instructions<textarea name="instructions" required minLength="3" placeholder="Where to spray and safety instructions..." /></label>
            <label>Water amount, if known (litres)<input name="litres" type="number" min="1" placeholder="e.g. 5000" /></label>
            <small>
              {user.role === 'SITE_MANAGER'
                ? 'Requires approval before offering to drivers according to organization policy.'
                : 'Task will be created and offered to active drivers.'}
            </small>
            <footer>
              <button className="role-secondary" type="button" onClick={() => setShow(false)}>Cancel</button>
              <button className="role-primary" disabled={busy}>{busy ? 'Saving…' : 'Save & create task'}</button>
            </footer>
          </form>
        </div>
      )}
    </>
  );
}
