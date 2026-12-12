import { useEffect, useRef, useState } from 'react';
import logo from '../Logo.png';

const C = { teal: '#17645f', coral: '#ff6845', sand: '#f3eee8', ink: '#0c3a37' };

/* Construction kit: each piece stands on y = 0 and is placed with x, y, s */
const At = ({ x, y, s = 1, children }) => <g transform={`translate(${x} ${y}) scale(${s})`}>{children}</g>;
const Wheel = ({ x, r = 16 }) => <g transform={`translate(${x} ${-r})`}><g className="av-spin"><circle r={r} fill="#24302f" /><circle r={r * .45} fill="#d9cdbf" /><path d={`M${-r * .8} 0H${r * .8}M0 ${-r * .8}V${r * .8}`} stroke="#24302f" strokeWidth="3" /></g></g>;

const Excavator = p => <At {...p}>
  <rect x="-70" y="-28" width="140" height="28" rx="14" fill="#24302f" />{[-52, -18, 18, 52].map(x => <circle key={x} cx={x} cy="-14" r="8" fill="#8b9897" />)}
  <path d="M-58-30h92v-42h-92z" fill="#ffb02e" /><path d="M-8-72h38v-36H4z" fill="#ffb02e" /><path d="M2-101h22v24H-6z" fill="#cfe7e3" />
  <g className="av-dig"><path d="M30-62L98-132L142-62" fill="none" stroke="#e8951a" strokeWidth="15" strokeLinejoin="round" strokeLinecap="round" /><path d="M126-66h36l-6 34q-26 4-36-14z" fill="#24302f" /></g>
</At>;

const Truck = ({ color = C.coral, tank, ...p }) => <At {...p}>
  {tank ? <rect x="-80" y="-78" width="108" height="52" rx="26" fill="#3aa7c4" /> : <><path d="M-84-78h112l-10 52h-90z" fill={color} /><path d="M-70-78q42-34 84 0z" fill="#c99a62" /></>}
  <path d="M34-72h30l22 28v18H34z" fill={C.teal} /><path d="M42-64h18l14 18H42z" fill="#cfe7e3" />
  <rect x="-84" y="-30" width="170" height="10" fill="#24302f" /><Wheel x={-56} /><Wheel x={-18} /><Wheel x={58} />
</At>;

const Tractor = p => <At {...p}>
  <path d="M-30-62h44v30h34v18h-78z" fill="#2f9e6e" /><path d="M-30-62v-38h38l6 38" fill="#cfe7e3" stroke="#24302f" strokeWidth="5" /><path d="M32-62v-28" stroke="#24302f" strokeWidth="6" />
  <Wheel x={-30} r={30} /><Wheel x={38} r={17} />
</At>;

const Worker = ({ delay = 0, ...p }) => <At {...p}><g className="av-bob" style={{ animationDelay: `${delay}s` }}>
  <path d="M-8 0l3-22h10l3 22" stroke="#24302f" strokeWidth="6" fill="none" /><path d="M-12-20l3-28h18l3 28z" fill="#ffb02e" /><path d="M-10-34h20" stroke="#fff" strokeWidth="4" />
  <circle cy="-58" r="10" fill="#c98f65" /><path d="M-14-60a14 14 0 0 1 28 0z" fill={C.coral} />
</g></At>;

const Crane = p => <At {...p}>
  <path d="M-16 0V-340M16 0V-340" stroke="#e8951a" strokeWidth="6" />{Array.from({ length: 8 }, (_, i) => <path key={i} d={`M-16 ${-i * 42}L16 ${-(i + 1) * 42}H-16`} stroke="#e8951a" strokeWidth="3" fill="none" />)}
  <path d="M-250-340H90M0-385L-200-340M0-385L80-340M0-385V-340" stroke="#e8951a" strokeWidth="6" fill="none" /><rect x="54" y="-340" width="40" height="30" fill="#24302f" />
  <g transform="translate(-180 -340)"><g className="av-swing"><path d="M0 0V88M0 88l-34 22M0 88l34 22" stroke="#24302f" strokeWidth="2" fill="none" /><rect x="-42" y="110" width="84" height="18" fill={C.coral} /></g></g>
</At>;

const Tower = ({ floors = 5, ...p }) => <At {...p}>{Array.from({ length: floors }, (_, f) => <g key={f} className="av-floor" style={{ animationDelay: `${f * .25}s` }}>
  <rect x="-70" y={-(f + 1) * 48} width="140" height="48" fill="#fff" stroke={C.teal} strokeWidth="4" />{[-56, -14, 28].map(x => <rect key={x} x={x} y={-(f + 1) * 48 + 12} width="28" height="24" rx="3" fill="#9fcac3" />)}
</g>)}</At>;

const Sand = p => <At {...p}><path d="M-70 0Q-20-70 0-68T74 0z" fill="#d6a96b" /><path d="M-30 0Q0-40 34 0z" fill="#c2925a" /></At>;
const Puffs = ({ x, y }) => <At x={x} y={y}>{[0, 1, 2, 3, 4].map(i => <circle key={i} className="av-puff" style={{ animationDelay: `${i * .45}s` }} r={10 + i * 2} fill="#b98d5f" />)}</At>;
const Drops = ({ x, y, w }) => <g>{Array.from({ length: 14 }, (_, i) => <path key={i} className="av-rain" style={{ animationDelay: `${(i % 5) * .17}s` }} d={`M${x + i * w / 14} ${y}v12`} stroke="#3aa7c4" strokeWidth="3" strokeLinecap="round" />)}</g>;
const Tag = ({ x, y, children }) => <At x={x} y={y}><g className="av-float"><rect x="-70" y="-18" width="140" height="34" rx="17" fill="#fff" stroke={C.teal} strokeWidth="2" /><text textAnchor="middle" y="4" fontSize="14" fontWeight="700" fill={C.ink}>{children}</text></g></At>;

function Site() {
  return (
    <svg viewBox="0 0 800 620" className="av-svg" role="img" aria-label="Animated construction site">
      <circle className="av-float" cx="110" cy="100" r="42" fill="#ffd27a" />
      <g className="av-cloud" fill="#fff"><ellipse cx="200" cy="150" rx="60" ry="22" /><ellipse cx="235" cy="135" rx="38" ry="26" /></g>
      <path d="M0 540V410h70v-50h80v90h60v-60h90v150zM520 540V380h60v-40h70v80h60v-30h90v150z" fill="#b9d8d2" />
      <Crane x={650} y={540} s={1.25} /><Tower x={390} y={540} floors={6} />
      <path d="M0 540H800V620H0z" fill="#d9a96c" /><path d="M0 585H800V620H0z" fill="#8a6a4a" />
      <Sand x={720} y={545} s={1.2} /><Excavator x={135} y={542} /><Puffs x={285} y={505} />
      <Worker x={485} y={542} /><Worker x={520} y={542} delay={.5} />
      <g className="av-drive"><Truck x={0} y={606} /></g>
    </svg>
  );
}

const SCENES = [
  <><Sand x={90} y={300} /><Puffs x={120} y={255} /><path d="M300 300V110" stroke="#24302f" strokeWidth="8" /><g transform="translate(300 105)"><g className="av-spin"><path d="M0 0V-42M0 0L36 21M0 0L-36 21" stroke={C.coral} strokeWidth="9" strokeLinecap="round" /></g></g><rect x="275" y="160" width="50" height="40" rx="8" fill={C.teal} /><circle className="av-ping" cx="300" cy="180" r="30" fill="none" stroke={C.coral} strokeWidth="3" /><Tag x={180} y={70}>PM2.5 · PM10</Tag><Tag x={410} y={110}>Temperature</Tag><Tag x={410} y={175}>Soil moisture</Tag><Tag x={170} y={160}>Wind Speed
  </Tag><Worker x={420} y={300} /></>,
  <><path d="M40 90L260 40L470 100L440 290L90 300z" fill="#e8d2b0" stroke={C.teal} strokeWidth="4" strokeDasharray="10 8" /><path d="M110 120h110v80H110z" fill="#9fcac3" /><path d="M280 180h130v80H280z" fill="#ffc2b0" /><path d="M60 250Q250 200 450 130" stroke="#fff" strokeWidth="18" fill="none" /><g transform="translate(250 170)"><g className="av-radar"><path d="M0 0L130 0A130 130 0 0 0 92-92z" fill={C.teal} opacity=".3" /></g></g>{[['🏗️', 165, 165], ['📡', 260, 90], ['👷', 200, 260], ['🚜', 345, 225], ['📍', 400, 130]].map(([e, x, y]) => <text key={e} className="av-bob" x={x} y={y} fontSize="34" textAnchor="middle">{e}</text>)}</>,
  <><Excavator x={120} y={300} /><Puffs x={270} y={265} /><Truck x={390} y={300} s={.8} color="#ffb02e" /><g className="av-scan"><circle cx="180" cy="190" r="55" fill="#fff" fillOpacity=".25" stroke={C.ink} strokeWidth="9" /><path d="M220 230l40 40" stroke={C.ink} strokeWidth="14" strokeLinecap="round" /></g><Tag x={120} y={60}>Excavation</Tag><Tag x={390} y={150}>Vehicle movement</Tag></>,
  <><Sand x={80} y={300} />{[120, 175, 230].map(y => <path key={y} className="av-dash" d={`M90 ${y}q80-40 160 0t160 10`} fill="none" stroke="#b98d5f" strokeWidth="6" strokeDasharray="22 14" />)}<Puffs x={150} y={240} /><path className="av-pulse" d="M110 260L470 130V300z" fill={C.coral} />{[370, 435].map(x => <g key={x}><path d={`M${x - 25} 300v-40l25-24 25 24v40z`} fill="#fff" stroke={C.teal} strokeWidth="4" /></g>)}<Tag x={260} y={60}>Downwind forecast</Tag><text className="av-bob" x="400" y="200" fontSize="38">⚠️</text></>,
  <><Truck x={130} y={300} tank /><Drops x={150} y={255} w={130} /><Tractor x={370} y={300} /><g transform="translate(435 290)"><g className="av-spin"><circle r="20" fill="none" stroke="#8a6a4a" strokeWidth="9" strokeDasharray="4 5" /></g></g><Tag x={120} y={130}> Localised misting</Tag><Tag x={370} y={150}>Anti smog guns</Tag></>,
  <><g className="av-cloud" fill="#8fb7c4"><ellipse cx="120" cy="65" rx="70" ry="26" /><ellipse cx="160" cy="48" rx="42" ry="30" /></g><Drops x={70} y={95} w={140} /><rect x="370" y="110" width="90" height="170" rx="14" fill="#fff" stroke={C.teal} strokeWidth="5" /><rect className="av-fill" x="375" y="140" width="80" height="136" rx="10" fill="#3aa7c4" /><g className="av-arrive"><Truck x={260} y={300} s={.85} tank /></g><text className="av-bob" x="90" y="295" fontSize="40">🌱</text><Tag x={400} y={70}>Tank level</Tag></>,
  <>{[[150, 260], [370, 255]].map(([x, y]) => <ellipse key={x} className="av-dash" cx={x} cy={y} rx="125" ry="60" fill="none" stroke={C.coral} strokeWidth="4" strokeDasharray="12 10" />)}<Excavator x={140} y={300} s={.9} /><g className="av-arrive"><Truck x={390} y={300} s={.8} color="#ffb02e" /></g><Worker x={265} y={300} /><Worker x={295} y={300} delay={.4} /><Tag x={265} y={80}>Crew & machinery</Tag></>,
  <><rect x="60" y="30" width="170" height="270" rx="26" fill="#24302f" /><rect x="70" y="45" width="150" height="240" rx="14" fill="#fff" />{['🔔 Dust alert', '💧 Misting logged', '✅ Back to normal'].map((t, i) => <g key={t} className="av-pop" style={{ animationDelay: `${i * .8}s` }}><rect x="80" y={62 + i * 56} width="130" height="44" rx="12" fill={i ? '#e6f3f1' : '#ffe3da'} /><text x="92" y={89 + i * 56} fontSize="13" fontWeight="700" fill={C.ink}>{t}</text></g>)}<path d="M270 300H480" stroke={C.ink} strokeWidth="4" />{[150, 110, 180, 90, 60].map((h, i) => <rect key={h} className="av-fill" style={{ animationDelay: `${i * .2}s` }} x={280 + i * 40} y={298 - h} width="28" height={h} rx="6" fill={i > 2 ? C.teal : C.coral} />)}<Tag x={370} y={60}>Historical trends</Tag></>,
];

/* plain-language explanation and flow for each solution, in the same order */
const MORE = [
  ['Sensors around the site keep reading the air and the weather together, so a spike is seen with the conditions that caused it.', 'Sense', 'Compare', 'Flag'],
  ['Your site layout becomes a live map. Every reading has a place, so teams know which zone needs attention and who is in it.', 'Upload layout', 'Place sensors', 'See hotspots'],
  ['Dust readings are matched with what is happening nearby, which helps point to the activity most likely raising the dust.', 'Spot spike', 'Check activity', 'Name source'],
  ['Wind, pollution levels and site activity are used to estimate where dust may travel next, giving time to act early.', 'Read wind', 'Forecast spread', 'Warn early'],
  ['Instead of hosing the whole site, the platform suggests a specific action for the specific spot and source.', 'Locate', 'Recommend', 'Suppress'],
  ['Watering is planned around soil moisture, rain and tank levels, so water is used only where and when it helps.', 'Check soil', 'Plan water', 'Schedule tanker'],
  ['Knowing where workers, vehicles and machines are helps teams protect people who are close to heavy dust.', 'Track presence', 'Check exposure', 'Protect crew'],
  ['Every alert and action is recorded, so daily decisions and environmental reporting rest on the same history.', 'Notify', 'Record', 'Report'],
];
const EMOJI = ['🌫️', '🗺️', '🔍', '🌬️', '💦', '🚚', '👷', '🔔'];
/* sticky cards can't be scrolled to directly, so add up the heights before card i */
const go2 = i => {
  const list = document.getElementById('sol-0').parentElement;
  const before = [...list.children].slice(0, i).reduce((h, c) => h + c.offsetHeight + 60, 0);
  window.scrollTo({ top: list.getBoundingClientRect().top + window.scrollY + before - 90 - i * 10, behavior: 'smooth' });
};

/* Hero: drifting dust that the visitor's cursor (mist) washes away */
function DustStage() {
  const canvas = useRef(null);
  const pointer = useRef(null);
  const sweep = useRef(0);
  const [pm, setPm] = useState(96);
  useEffect(() => {
    const el = canvas.current, ctx = el.getContext('2d');
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const spawn = () => ({ x: Math.random() * 800, y: 240 + Math.random() * 330, r: 2 + Math.random() * 8, v: 0.2 + Math.random() * 0.6 });
    const dust = Array.from({ length: 260 }, spawn);
    let drops = [], raf, tick = 0;
    const draw = () => {
      ctx.clearRect(0, 0, 800, 620);
      if (sweep.current > 0) { sweep.current -= 1; pointer.current = sweep.current ? { x: 800 - (150 - sweep.current) * 5.5, y: 450 } : null; }
      const p = pointer.current;
      let live = 0;
      dust.forEach(d => {
        if (!still) d.x = (d.x + d.v) % 800;
        if (p && Math.hypot(d.x - p.x, d.y - p.y) < 100) Object.assign(d, spawn(), { x: -10, wait: 200 + Math.random() * 300 });
        if (d.wait > 0) { d.wait -= 1; return; }
        live += 1;
        ctx.fillStyle = 'rgba(176,130,88,.3)';
        ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, 7); ctx.fill();
      });
      if (p) for (let i = 0; i < 4; i++) drops.push({ x: p.x + (Math.random() - .5) * 110, y: p.y - 60 * Math.random(), life: 30 });
      drops = drops.filter(d => d.life-- > 0);
      ctx.fillStyle = '#3aa7c4';
      drops.forEach(d => { d.y += 2.5; ctx.fillRect(d.x, d.y, 2, 6); });
      if (tick++ % 10 === 0) setPm(Math.round(18 + (live / 260) * 78));
      raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, []);
  const move = e => {
    const b = canvas.current.getBoundingClientRect();
    sweep.current = 0;
    pointer.current = { x: ((e.clientX - b.left) / b.width) * 800, y: ((e.clientY - b.top) / b.height) * 620 };
  };
  return (
    <div className="av-stage">
      <Site />
      <canvas ref={canvas} width="800" height="620" onPointerMove={move} onPointerDown={move} onPointerLeave={() => { pointer.current = null; }} />
      <div className="av-reading" style={{ borderColor: pm > 45 ? C.coral : C.teal }}>
        Zone North <strong>{pm}</strong> µg/m³ PM2.5
      </div>
      <button className="av-btn av-spray" type="button" onClick={() => { sweep.current = 150; }}>Targeted Suppression</button>
    </div>
  );
}

export default function AerovaHome({ go, solutions, submitPilotRequest, sent, sending, formError }) {
  const signIn = e => { e.preventDefault(); go('login'); };

  return (
    <div className="av" id="home">
      <style>{CSS}</style>
      <header className="av-nav">
        <a className="av-brand" aria-label="Aerova home">
          <img className="av-brand-logo" src={logo} alt="" />
          <span className="av-brand-name">AEROVA</span>
        </a>
        <nav>
          <a href="#solutions">Solutions</a>
          <a href="#login" onClick={signIn}>Sign In</a>
          <a href="#contact" className="av-btn">Request Demo</a>
        </nav>
      </header>

      <main>
        <section className="av-hero">
          <div className="av-intro">
            <h1>{'Smarter Dust Control. Cleaner Construction.'.split(' ').map((w, i) => <span key={w} style={{ animationDelay: `${i * .14}s` }}>{w} </span>)}</h1>
            <p>A smart construction site air quality and dust management platform. Sensing, site mapping, risk prediction, intervention and resource optimization in one system.</p>
            <a href="#contact" className="av-btn">Request a Quote</a>
          </div>
          <DustStage />
        </section>

        <section id="solutions">
          <h2>End-to-End Features You Can Rely On.</h2>
          <br></br>
          <div>
            {solutions.map(([, title, text, tag], i) => (
              <article key={title} id={`sol-${i}`} className="av-card" style={{ top: 80 + i * 10 }}>
                <div>
                  <h3>{title}</h3>
                  <p>{text}</p><p>{MORE[i][0]}</p>
                  <ol>{MORE[i].slice(1).map(step => <li key={step}>{step}</li>)}</ol>
                </div>
                <svg viewBox="0 0 500 330" className="av-svg" aria-hidden="true"><path d="M0 300H500V330H0z" fill="#d9a96c" />{SCENES[i]}</svg>
              </article>
            ))}
          </div>
        </section>

        <section id="contact" className="av-contact">
          <div>
            <h2>Start Your Project With Us</h2>
            <p>Connect with our environmental engineering leads to get site calibration parameters and deployment quotes.</p>
          </div>
          {sent ? (
            <div className="av-form av-fade" role="status"><h3>Pilot request submitted!</h3><p>An Aerova engineer will contact you shortly.</p></div>
          ) : (
            <form className="av-form" onSubmit={submitPilotRequest}>
              <label className="wide">Full Name<input name="name" required /></label>
              <label>Work Email<input name="email" type="email" required /></label>
              <label>Site Location / City<input name="location" required /></label>
              <label className="wide">Project Scope &amp; Particulate Challenges<textarea name="message" rows={3} /></label>
              <label className="wide av-check"><input name="consented" type="checkbox" required />I agree to telemetry privacy guidelines &amp; environmental assessment terms.</label>
              {formError && <p className="wide av-error" role="alert">{formError}</p>}
              <button className="av-btn wide" type="submit" disabled={sending}>{sending ? 'Submitting…' : 'Request Site Assessment'}</button>
            </form>
          )}
        </section>
      </main>

      <footer className="av-foot">
        <svg viewBox="0 0 1200 230" preserveAspectRatio="xMidYMax slice" className="av-skyline" aria-hidden="true">
          <Tower x={170} y={200} floors={3} /><Crane x={1020} y={200} s={.5} /><Tower x={880} y={200} floors={2} />
          <path d="M0 200H1200V230H0z" fill="#d9a96c" /><Sand x={340} y={202} /><Excavator x={600} y={200} s={.8} /><Worker x={440} y={200} /><Worker x={760} y={200} delay={.4} />
          <g className="av-drive"><Truck x={0} y={204} s={.7} /></g><g className="av-drive" style={{ animationDelay: '-7s' }}><Tractor x={0} y={204} s={.7} /></g>
        </svg>
        <div className="av-cta">
          <h2>Have a Project in Mind? Let’s Build It.</h2>
          <div><input type="email" aria-label="Project engineer email" placeholder="Enter project engineer email" /><button className="av-btn" type="button" onClick={() => go('signup')}>Get Started</button></div>
        </div>
        <div className="av-cols">
          <div><h4>AEROVA</h4><p>Industrial dust suppression, PM2.5/PM10 air quality telemetry, and intelligent site water management.</p></div>
          <div><h4>Platform</h4>{['Sensor Array Grid', 'Smart Mist Cannons', 'Automated Compliance', 'Telemetry API'].map(t => <a key={t}>{t}</a>)}</div>
          <div><h4>Solutions</h4>{['Heavy Civil Works', 'Mining & Aggregates', 'Urban Infrastructure', 'Demolition Operations'].map(t => <a key={t}>{t}</a>)}</div>
          <div><h4>Company</h4>About Aerova<a href="#solutions">Proprietary Tech</a><a href="">Contact Engineering</a><a href="">Security &amp; Calibration</a></div>
        </div>
        <nav><span>© 2026 AEROVA Systems Inc.</span><a href="#privacy">Privacy Policy</a><a href="#terms">Terms of Service</a></nav>
      </footer>
    </div>
  );
}

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,800&family=Manrope:wght@400;600;700&display=swap');
html{scroll-behavior:smooth}
.av{background:#f3eee8;color:#0c3a37;font-family:Manrope,sans-serif;overflow-x:hidden}
.av h1,.av h2,.av h3,.av-word{font-family:'Bricolage Grotesque',sans-serif;font-weight:800;line-height:1.02;letter-spacing:-.025em;margin:0}
.av h2{font-size:clamp(2rem,4.5vw,3.6rem)} .av h3{font-size:1.6rem}
.av section{max-width:1200px;margin:auto;padding:56px 24px;scroll-margin-top:80px}
.av-nav{position:sticky;top:0;z-index:20;display:flex;justify-content:space-between;align-items:center;padding:12px 24px;background:#f3eee8ee;backdrop-filter:blur(10px)}
.av-brand,.av-nav nav{display:flex;align-items:center;gap:20px;font-weight:700} .av-brand{gap:10px} .av-brand svg{mix-blend-mode:multiply}
.av-brand-logo{display:block;width:100px;height:60px;object-fit:contain;object-position:left center}
.av-btn{display:inline-block;background:#ff6845;color:#fff;border:0;border-radius:99px;padding:13px 24px;font:700 15px Manrope,sans-serif;cursor:pointer;transition:transform .2s,box-shadow .2s}
.av-btn:hover{transform:translateY(-3px);box-shadow:0 12px 24px #ff684555}
.av :focus-visible{outline:3px solid #17645f;outline-offset:3px}
.av section.av-hero{padding-top:32px}
.av-intro{display:grid;grid-template-columns:1.5fr 1fr;gap:32px;align-items:end;margin-bottom:28px}
.av-intro h1{font-size:clamp(2.8rem,7vw,5.8rem)} .av-intro p{line-height:1.6}
.av-intro h1 span{display:inline-block;margin-right:.22em;animation:av-clear 1s both}
.av-stage{position:relative;border-radius:200px 28px 28px 28px;overflow:hidden;background:linear-gradient(#cfe7e3,#f9f5ef)}
.av-svg{display:block;width:100%;height:auto}
.av-stage canvas{position:absolute;inset:0;width:100%;height:100%;cursor:crosshair;touch-action:pan-y}
.av-reading{position:absolute;top:18px;right:18px;background:#fff;border:2px solid;border-radius:16px;padding:8px 16px;font-size:13px;transition:border-color .4s}
.av-reading strong{font:800 30px 'Bricolage Grotesque',sans-serif;margin:0 6px}
.av-spray{position:absolute;bottom:14px;right:18px}
.av-explorer{display:grid;grid-template-columns:320px 1fr;gap:24px;margin-top:36px}
.av-explorer ul{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.av-explorer button{position:relative;overflow:hidden;width:100%;display:flex;gap:12px;align-items:center;text-align:left;border:0;border-radius:14px;padding:15px 16px;background:transparent;color:inherit;font:700 14px Manrope,sans-serif;cursor:pointer;transition:background .3s,padding .3s}
.av-explorer button:hover{background:#fff;padding-left:24px}
.av-explorer button[aria-pressed=true]{background:#17645f;color:#fff}
.av-explorer i{position:absolute;left:0;bottom:0;height:3px;background:#ff6845;animation:av-bar 3.8s linear}
.av-view{background:#fff;border-radius:28px;overflow:hidden} .av-view>div{padding:24px} .av-view b{color:#17645f;font-size:13px}
.av section.av-contact{display:grid;grid-template-columns:1fr 1.1fr;gap:48px;align-items:center}
.av-form{display:grid;grid-template-columns:1fr 1fr;gap:16px;background:#17645f;color:#fff;padding:32px;border-radius:28px 120px 28px 28px}
.av-form label{display:grid;gap:6px;font-size:13px;font-weight:700} .av-form .wide{grid-column:1/-1}
.av-form input,.av-form textarea{width:100%;min-width:0;border:2px solid transparent;border-radius:12px;padding:11px;background:#f3eee8;color:#0c3a37}
.av-form input:focus,.av-form textarea:focus{border-color:#ff6845;outline:0}
.av-form .av-check{display:flex;gap:10px;align-items:center;font-weight:400} .av-check input{width:auto} .av-error{color:#ffd5cb}
.av-foot{background:#0c3a37;color:#f3eee8;padding:56px 24px 24px;border-radius:40px 40px 0 0}
.av-foot>div:first-child{display:flex;flex-wrap:wrap;gap:24px;justify-content:space-between;align-items:center;max-width:1150px;margin:auto}
.av .av-word{font-size:19vw;text-align:center;color:transparent;-webkit-text-stroke:2px #f3eee855;margin:24px 0;transition:color .6s} .av .av-word:hover{color:#ff6845}
.av-foot nav{display:flex;flex-wrap:wrap;justify-content:center;gap:24px;font-size:13px}
.av-floor{animation:av-drop .7s both} .av-swing{transform-origin:360px 60px;animation:av-swing 4s ease-in-out infinite alternate}
.av-truck{animation:av-drive 11s linear infinite} .av-bob{animation:av-bob 1.6s ease-in-out infinite alternate}
.av-ping{transform-box:fill-box;transform-origin:center;animation:av-ping 1.5s ease-out infinite}
.av-dash{animation:av-dash 1s linear infinite} .av-fill{transform-box:fill-box;transform-origin:bottom;animation:av-fill 2.5s both} .av-fade{animation:av-clear .5s both}
@keyframes av-clear{from{opacity:0;filter:blur(14px)}}
@keyframes av-drop{from{opacity:0;transform:translateY(-60px)}}
@keyframes av-swing{from{transform:rotate(-7deg)}to{transform:rotate(7deg)}}
@keyframes av-drive{from{transform:translateX(-120px)}to{transform:translateX(820px)}}
@keyframes av-bob{to{transform:translateY(-4px)}}
@keyframes av-ping{to{transform:scale(3.5);opacity:0}}
@keyframes av-dash{to{stroke-dashoffset:-36}}
@keyframes av-fill{from{transform:scaleY(.15)}}
@keyframes av-bar{from{width:0}to{width:100%}}
.av{overflow-x:clip}
.av section.av-hero{display:grid;grid-template-columns:.8fr 1.2fr;gap:32px;align-items:center;max-width:1300px}
.av .av-intro{display:block;margin:0}.av .av-intro h1{font-size:clamp(2.6rem,5vw,4.6rem)}.av-intro p{margin:24px 0}
.av-stage{border-radius:220px 220px 28px 28px}
.av-lead{max-width:60ch;line-height:1.6}.av-chips{display:flex;flex-wrap:wrap;gap:8px;margin:20px 0 32px}
.av-chips button{border:2px solid #17645f33;background:#fff;color:inherit;border-radius:99px;padding:8px 14px;font:700 13px Manrope,sans-serif;cursor:pointer;transition:.2s}.av-chips button:hover{background:#17645f;color:#fff;transform:translateY(-3px)}
.av-card{position:sticky;display:grid;grid-template-columns:1fr 1.15fr;gap:24px;align-items:center;min-height:420px;margin-bottom:60px;padding:32px;border-radius:32px;background:#fff;box-shadow:0 -8px 30px #0c3a371f}
.av-card:nth-child(even){background:#e4f1ee}.av-card p{line-height:1.6}.av-card b{color:#17645f;font-size:13px}
.av-card ol{display:flex;flex-wrap:wrap;gap:8px;padding:0;list-style-position:inside}.av-card li{background:#ffe3da;border-radius:99px;padding:6px 12px;font-size:13px;font-weight:700}
.av .av-foot{padding:0 0 24px;border-radius:0}.av-skyline{display:block;width:100%;height:230px;background:#cfe7e3}
.av .av-foot>.av-cta,.av-cols{display:grid;gap:32px;max-width:1150px;margin:40px auto;padding:0 24px}.av .av-foot>.av-cta{grid-template-columns:1fr 1fr;align-items:center}
.av-cta>div{display:flex;flex-wrap:wrap;gap:10px}.av-cta input{flex:1;min-width:220px;border:0;border-radius:99px;padding:12px 18px}
.av-cols{grid-template-columns:1.4fr 1fr 1fr 1fr;font-size:14px;line-height:1.6}.av-cols h4{margin:0 0 12px;font-size:17px}.av-cols a{display:block;margin:6px 0;transition:.2s}.av-cols a:hover{color:#ff6845;transform:translateX(6px)}
.av-spin{animation:av-spin 2s linear infinite}.av-radar{animation:av-spin 4s linear infinite}
.av-dig{transform-box:view-box;transform-origin:30px -62px;animation:av-dig 2.4s ease-in-out infinite alternate}
.av-swing{transform-origin:0 0}
.av-float,.av-cloud{animation:av-bob 3s ease-in-out infinite alternate}.av-scan{animation:av-scan 3s ease-in-out infinite alternate}
.av-puff{opacity:0;animation:av-puff 2.2s ease-out infinite}.av-rain{animation:av-rain .9s linear infinite}
.av-pulse{opacity:.2;animation:av-pulse 1.4s ease-in-out infinite alternate}.av-arrive{animation:av-arrive 4s ease-in-out infinite alternate}
.av-pop{animation:av-pop 4s ease both infinite}
.av-brand-name {
  font-size: 1.75rem; 
  font-weight: 700;
  letter-spacing: 0.05em;
  font-family: 'Bricolage Grotesque', sans-serif;}
.av-skyline .av-drive{animation-name:av-drive-wide}@keyframes av-drive-wide{from{transform:translateX(-120px)}to{transform:translateX(1320px)}}
@keyframes av-spin{to{transform:rotate(360deg)}}@keyframes av-dig{to{transform:rotate(22deg)}}
@keyframes av-scan{to{transform:translate(190px,20px)}}@keyframes av-puff{0%{opacity:.6;transform:scale(.4)}100%{opacity:0;transform:translate(70px,-80px) scale(2)}}
@keyframes av-rain{to{transform:translateY(40px);opacity:0}}@keyframes av-pulse{to{opacity:.45}}
@keyframes av-arrive{from{transform:translateX(-90px)}}@keyframes av-pop{0%{opacity:0;transform:translateY(20px)}15%,90%{opacity:1}100%{opacity:0}}
@media(max-width:850px){.av section.av-hero,.av-card,.av section.av-contact,.av .av-foot>.av-cta{grid-template-columns:1fr}.av-cols{grid-template-columns:1fr 1fr}.av-card{position:relative;top:auto!important;padding:20px}.av-stage{border-radius:60px 20px 20px}.av-reading strong{font-size:20px}.av-spray{padding:8px 14px}.av-nav nav>a:first-child{display:none}.av-form{border-radius:24px;padding:20px}}
@media(max-width:520px){.av-form label{grid-column:1/-1}.av-cols{grid-template-columns:1fr}.av-brand svg+svg{display:none}}
@media(prefers-reduced-motion:reduce){.av *{animation:none!important;transition:none!important}html{scroll-behavior:auto}}
`;