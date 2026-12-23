import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';

// Poll perf_scoped (src-tauri/src/perf.rs) for one folder, or the whole
// machine when folder is empty. Lives apart from the components so the .jsx
// file exports components only (fast refresh). Polls only while active and
// the tab is visible.
const POLL_MS = 2000;

export function useScopedPerf(folder, active) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const busy = useRef(false);
  useEffect(() => {
    setData(null);
    if (!active) return undefined;
    let alive = true;
    let timer = null;
    const tick = async () => {
      if (!alive) return;
      if (!document.hidden && !busy.current) {
        busy.current = true;
        try {
          const next = await invoke('perf_scoped', { folder: folder || null });
          if (alive) { setData(next); setError(null); }
        } catch (e) {
          if (alive) setError(String(e?.message || e));
        } finally {
          busy.current = false;
        }
      }
      if (alive) timer = setTimeout(tick, POLL_MS);
    };
    tick();
    return () => { alive = false; clearTimeout(timer); };
  }, [active, folder]);
  return { data, error };
}
