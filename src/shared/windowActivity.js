// Marks <html data-window="active|inactive|hidden"> so CSS can stop
// animating what nobody is looking at (see styles/window-activity.css).
//   active   — the window is focused
//   inactive — on screen, but another window/app has focus
//   hidden   — not on screen (closed to the tray, minimised, fully covered)
// Infinite CSS animations keep WebKit recompositing every frame — over glass
// (backdrop-filter) panels that means re-blurring them too — so an idle
// CoolDesk window kept burning CPU in the background.
import './styles/window-activity.css';

let started = false;

export function initWindowActivity() {
  if (started || typeof document === 'undefined') return;
  started = true;
  const root = document.documentElement;
  const update = () => {
    const state = document.visibilityState === 'hidden' ? 'hidden' : document.hasFocus() ? 'active' : 'inactive';
    if (root.dataset.window !== state) root.dataset.window = state;
  };
  document.addEventListener('visibilitychange', update);
  window.addEventListener('focus', update);
  window.addEventListener('blur', update);
  update();
}
