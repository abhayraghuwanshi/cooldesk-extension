import { getWindowSurface } from '../features/dock/surface';

// The combined app can open the same mini apps in their own native windows.
// Resolve the current window, independently of which executable launched it.
export function getDesktopMode() {
  const surface = getWindowSurface();
  if (surface === 'sidebar') return 'sidebar';
  if (surface === 'bar') return 'dock';
  if (new URLSearchParams(window.location.search).get('browserWindow') === '1') return 'browser';
  return 'combined';
}
