const key = 'cooldesk-background-color';
const fallback = '#121420';

export function loadBackgroundColor() {
  let color;
  try { color = localStorage.getItem(key); } catch { /* Storage may be unavailable. */ }
  const value = /^#[0-9a-f]{6}$/i.test(color) ? color : fallback;
  document.documentElement.style.setProperty('--cooldesk-background-color', value);
  return value;
}

export function saveBackgroundColor(value) {
  document.documentElement.style.setProperty('--cooldesk-background-color', value);
  try { localStorage.setItem(key, value); } catch { /* Keep the live preview. */ }
}
