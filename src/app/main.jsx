import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import '../shared/styles/base.css';
import '../shared/styles/mac-select.css';
import { browserIcon } from '#browser/icon';

import './electron-shim'; // Load Tauri/Electron Shim
import { initChromePolyfill } from '../services/chromePolyfill';
import { initActivityTracking } from '../services/analytics';
import { initWindowActivity } from '../shared/windowActivity';
import { initInPageSelect } from '../shared/inPageSelect';

const standaloneSurface = import.meta.env.VITE_STANDALONE_SURFACE;

// All desktop surfaces share pages/index.html. Give the standalone Browser
// its own identity before React mounts so the title bar, app switcher, and
// favicon do not briefly present it as the generic CoolDesk dashboard.
if (standaloneSurface === 'browser') {
  document.title = 'Kaze Browser';
  const icon = document.querySelector('link[rel="icon"]');
  if (icon) icon.href = browserIcon;
  import('@tauri-apps/api/window')
    .then(({ getCurrentWindow }) => getCurrentWindow().setTitle('Kaze Browser'))
    .catch(() => {});
}

// Initialize Polyfill for Electron
initChromePolyfill();
// Pause animations while the window is hidden / unfocused.
initWindowActivity();
// Dropdowns that also open over a fullscreen app. Kaze Browser's windows are
// ordinary ones, where the native menu works.
if (standaloneSurface !== 'browser') initInPageSelect();
// Anonymous "was CoolDesk used this minute" signal — see services/analytics.js.
initActivityTracking();

// Kaze Browser has no Spotlight window, which is where CoolDesk answers
// workspace edits from AI apps (/mcp/edit, e.g. Claude Code). Its first
// window answers them instead; only that one, so nothing is applied twice.
if (standaloneSurface === 'browser') {
  import('../features/dock/surface').then(({ isPrimaryWindow }) => {
    if (!isPrimaryWindow()) return;
    import('../features/spotlight/agentEditBridge').then(({ initAgentEditBridge }) => initAgentEditBridge());
  }).catch(() => {});
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
