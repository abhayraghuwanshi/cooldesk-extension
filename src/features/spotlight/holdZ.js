const STORAGE_KEY = 'cooldesk.spotlight.holdZ';

export function getHoldZEnabled() {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setHoldZEnabled(enabled) {
  localStorage.setItem(STORAGE_KEY, String(enabled));
}
