import { useCallback, useEffect, useState } from 'react';
import { allAdapters, cooldeskToolsReachable } from '../spotlight/aiAdapters';

// Settings → AI: what the agent (/agent in Spotlight) runs on. The agent is a
// terminal AI CLI (aiAdapters.js); this picks which one, shows which are
// installed, and whether CoolDesk's data tools (the sidecar MCP) answer.
// Same storage key as useAiCli, so Spotlight's picker and this one agree.
const ADAPTER_KEY = 'cooldesk-ai-cli-adapter';

export function useAgentSetup() {
  const adapters = allAdapters();
  const [adapterId, setAdapterId] = useState(() => localStorage.getItem(ADAPTER_KEY) || 'claude');
  const [installed, setInstalled] = useState(null); // { [bin]: boolean }
  const [tools, setTools] = useState(null);         // true | false | null (checking)

  const check = useCallback(async () => {
    setTools(null);
    cooldeskToolsReachable().then(setTools, () => setTools(false));
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      setInstalled(await invoke('ai_cli_detect', { bins: allAdapters().map(a => a.bin) }));
    } catch {
      setInstalled({});
    }
  }, []);

  useEffect(() => { check(); }, [check]);

  // Picked in Spotlight's own agent menu (another window): follow it.
  useEffect(() => {
    const onStorage = (e) => { if (e.key === ADAPTER_KEY && e.newValue) setAdapterId(e.newValue); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const select = useCallback((id) => {
    setAdapterId(id);
    try { localStorage.setItem(ADAPTER_KEY, id); } catch { /* ignore */ }
  }, []);

  return { adapters, adapterId, select, installed, tools, recheck: check };
}
