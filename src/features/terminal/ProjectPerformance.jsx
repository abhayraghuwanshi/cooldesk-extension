import { faArrowRight } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useMemo, useRef } from 'react';

// Performance for the project chosen in the Project commands tab: the
// processes that run from its folder (dev servers, watchers, shells, and
// their children) and the tabs showing its local servers. With no project
// chosen it shows the busiest processes and every tab. Data: perf_scoped
// (src-tauri/src/perf.rs), polled only while the tab is on screen. CoolDesk's
// own breakdown stays on the Performance page.
//
// The reading is split so the tab's header can carry the vital signs while
// the side panel carries the detail: useScopedPerf polls, PerfVitals is the
// one-line summary, ProjectPerformance is the list.

const MB = 1024 * 1024;
const GB = 1024 * MB;
const fmtMem = b => (b == null ? '–' : b >= GB ? `${(b / GB).toFixed(1)} GB` : `${Math.round(b / MB)} MB`);
const cores = n => (n < 0.05 ? '0' : n < 10 ? n.toFixed(1) : String(Math.round(n)));
const fmtCpu = c => (c == null ? '–' : cores(c / 100));
const cpuTone = c => (c >= 100 ? 'is-high' : c >= 50 ? 'is-warn' : '');
const memTone = b => (b >= 2 * GB ? 'is-high' : b >= GB ? 'is-warn' : '');
const inFolder = (path, folder) => !!path && (path === folder || path.startsWith(`${folder}/`) || path.startsWith(`${folder}\\`));

function portOf(url) {
  try {
    const u = new URL(url);
    return /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/.test(u.hostname) ? Number(u.port || (u.protocol === 'https:' ? 443 : 80)) : null;
  } catch { return null; }
}
const hostOf = url => { try { return new URL(url).host || url; } catch { return url || ''; } };

/** What a folder's list covers: its processes, plus the tabs on its ports. */
function scopeOf(data, folder, servers) {
  const procs = data?.processes || [];
  const projectPorts = folder
    ? new Set(servers.filter(s => inFolder(s.dir, folder) || procs.some(p => p.pid === s.pid)).map(s => s.port))
    : null;
  const tabs = (data?.tabs || []).filter(t => t.pid != null && (!projectPorts || projectPorts.has(portOf(t.url))));
  const seen = new Set();
  const sumOnce = (rows, key) => rows.reduce((n, r) => {
    if (r.pid == null || seen.has(`${key}:${r.pid}`)) return n;
    seen.add(`${key}:${r.pid}`);
    return n + (r[key] || 0);
  }, 0);
  return { procs, tabs, cpu: sumOnce(procs, 'cpu') + sumOnce(tabs, 'cpu'), mem: sumOnce(procs, 'memory') + sumOnce(tabs, 'memory') };
}

/**
 * One-line vital signs for the tab header. For a project: its CPU and memory
 * right now, with the machine load beside it. For all projects: the machine.
 */
export function PerfVitals({ data, folder, servers = [] }) {
  if (!data) return <span className="pw-vitals is-dim">Measuring…</span>;
  const { procs, tabs, cpu, mem } = scopeOf(data, folder, servers);
  const machineCpu = cores(data.system_cpu * data.cpu_count / 100);
  const used = Math.max(0, data.total_memory - data.available_memory);
  if (!folder) {
    return (
      <span className="pw-vitals">
        <span className={`pw-stat ${data.system_cpu >= 80 ? 'is-high' : data.system_cpu >= 50 ? 'is-warn' : ''}`}><b>{machineCpu}</b> of {data.cpu_count} cores</span>
        <span className="pw-stat"><b>{fmtMem(used)}</b> of {fmtMem(data.total_memory)}</span>
      </span>
    );
  }
  const n = procs.length;
  return (
    <span className="pw-vitals">
      <span className={`pw-stat ${cpuTone(cpu)}`}><b>{cores(cpu / 100)}</b> cores</span>
      <span className={`pw-stat ${memTone(mem)}`}><b>{fmtMem(mem)}</b></span>
      <span className="pw-stat is-dim">{n || 'no'} {n === 1 ? 'process' : 'processes'}{tabs.length ? ` · ${tabs.length} ${tabs.length === 1 ? 'tab' : 'tabs'}` : ''}</span>
      <span className="pw-stat is-dim">Machine {machineCpu}/{data.cpu_count} · {fmtMem(used)}</span>
    </span>
  );
}

/**
 * Keep rows where they first appeared: a live list that re-sorts on every
 * reading makes rows jump while you read or aim at them. Rows already shown
 * keep their place, new ones join at the end (busiest first), gone ones
 * leave. The order starts over when the scope changes.
 */
function useStableOrder(rows, keyOf, scope) {
  const order = useRef({ scope: null, keys: [] });
  if (order.current.scope !== scope) order.current = { scope, keys: [] };
  const byKey = new Map(rows.map(r => [keyOf(r), r]));
  const kept = order.current.keys.filter(k => byKey.has(k));
  const keptSet = new Set(kept);
  const added = rows.filter(r => !keptSet.has(keyOf(r))).map(keyOf);
  order.current.keys = [...kept, ...added];
  return order.current.keys.map(k => byKey.get(k));
}

function Row({ name, meta, cpu, memory, onShow, title }) {
  return (
    <li className="sc-row pp-row">
      <span className="pp-main" title={title}>
        <span className="sc-label">{name}</span>
        {meta && <span className="pp-meta">{meta}</span>}
      </span>
      <span className={`pp-num ${cpuTone(cpu || 0)}`}>{fmtCpu(cpu)}</span>
      <span className={`pp-num ${memTone(memory || 0)}`}>{fmtMem(memory)}</span>
      <span className="pp-act">
        {onShow && (
          <button type="button" className="sc-act" onClick={onShow} aria-label={`Show ${name}`} title="Show tab">
            <FontAwesomeIcon icon={faArrowRight} />
          </button>
        )}
      </span>
    </li>
  );
}

export function ProjectPerformance({ data, error, folder, tabs = [], paneOf, onShowTab, servers = [] }) {
  const tabByPane = useMemo(() => {
    const m = new Map();
    for (const t of tabs) m.set(paneOf ? paneOf(t) : t.id, t);
    return m;
  }, [tabs, paneOf]);
  const portByPid = useMemo(() => new Map(servers.filter(s => s.pid != null).map(s => [s.pid, s.port])), [servers]);

  const { procs: rawProcs, tabs: rawTabs } = scopeOf(data, folder, servers);
  const procs = useStableOrder(rawProcs, p => p.pid, folder || '*');
  const tabRows = useStableOrder(rawTabs, t => t.id, folder || '*');

  if (!data) {
    return <div className="sc"><p className="sc-note pp-empty">{error ? `Couldn’t read performance data: ${error}` : 'Measuring…'}</p></div>;
  }

  return (
    <div className="sc pp">
      <div className="pp-cols" aria-hidden="true"><span /><span>CPU</span><span>Memory</span><span /></div>

      <section className="sc-group">
        <h4 className="sc-group-head">{folder ? 'Processes' : 'Busiest processes'}<span className="sc-count">{procs.length}</span></h4>
        {procs.length === 0 ? (
          <p className="sc-note">Nothing is running from this folder. Run a command to see it here.</p>
        ) : (
          <ul className="sc-list">
            {procs.map(p => {
              const port = portByPid.get(p.pid);
              const meta = [p.role, p.command && p.command !== p.name ? p.command : null, port ? `:${port}` : null].filter(Boolean).join(' · ');
              return <Row key={p.pid} name={p.name} meta={meta} cpu={p.cpu} memory={p.memory} title={`${p.command || p.name} · pid ${p.pid}`} />;
            })}
          </ul>
        )}
      </section>

      {tabRows.length > 0 && (
        <section className="sc-group">
          <h4 className="sc-group-head">{folder ? 'Its tabs' : 'Tabs'}<span className="sc-count">{tabRows.length}</span></h4>
          <ul className="sc-list">
            {tabRows.map(t => {
              const tab = tabByPane.get(t.id);
              const name = t.title || tab?.title || hostOf(t.url) || 'Untitled';
              return <Row key={t.id} name={name} meta={t.crashed ? 'Crashed: reload it' : hostOf(t.url)} cpu={t.cpu} memory={t.memory}
                title={t.url || name} onShow={tab && onShowTab ? () => onShowTab(tab) : null} />;
            })}
          </ul>
        </section>
      )}
      <p className="pp-unit">CPU in cores · 1.0 = one core</p>
    </div>
  );
}
