import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useEffect, useState } from 'react';
import { fetchLocalServers } from '../../shared/devServers.js';
import { runningServerFor } from '../../shared/savedServers.js';

const WATCH_MS = 30000;
const PROCESS_TIME_TOLERANCE_MS = 2000;
const pending = new Map();
let checking = false;

const identity = ({ port, pid }) => `${port}:${pid}`;

export function observedProjectServer(run, servers) {
  return runningServerFor(run, servers.filter(server => {
    if (run.previous.has(identity(server))) return false;
    // Process start times are rounded to seconds on some platforms.
    if (Number.isFinite(server.startedAt)) return server.startedAt >= run.at - PROCESS_TIME_TOLERANCE_MS;
    return run.hasBaseline;
  }));
}

async function checkPending() {
  for (const [id, run] of pending) {
    if (Date.now() - run.at >= WATCH_MS) pending.delete(id);
  }
  if (!pending.size) {
    checking = false;
    return;
  }

  const launches = [...pending];
  try {
    const servers = await fetchLocalServers();
    for (const [id, run] of launches) {
      if (Date.now() - run.at >= WATCH_MS) continue;
      const match = observedProjectServer(run, servers);
      if (!match) continue;
      await invoke('project_run_record_port', { id, port: match.port });
      pending.delete(id);
      for (const candidate of pending.values()) {
        candidate.previous.add(identity(match));
      }
    }
  } catch (error) {
    console.debug('[Project commands] Waiting for a server observation:', error);
  }
  setTimeout(checkPending, 2500);
}

export async function recordProjectRun(launch, serversBefore) {
  const id = await invoke('project_run_record', { launch });
  pending.set(id, {
    cwd: launch.cwd,
    at: launch.at,
    previous: new Set(serversBefore?.map(identity)),
    hasBaseline: serversBefore != null,
  });
  if (!checking) {
    checking = true;
    setTimeout(checkPending, 1000);
  }
}

export function useProjectRuns(enabled) {
  const [entries, setEntries] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let version = 0;
    let unlisten;
    const load = async () => {
      const request = ++version;
      try {
        const runs = await invoke('project_run_list');
        if (disposed || request !== version) return;
        setEntries(runs);
        setLoadError(false);
      } catch {
        if (!disposed && request === version) setLoadError(true);
      }
    };
    void load();
    listen('project-run-history-changed', load).then(stop => {
      if (disposed) stop();
      else {
        unlisten = stop;
        void load();
      }
    }).catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [enabled, retry]);

  return { entries, loadError, reload: () => setRetry(value => value + 1) };
}
