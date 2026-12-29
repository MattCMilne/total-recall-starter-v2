// Preferences that belong to this browser, not the owner's account.
export function readDevice(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
export function saveDevice(key, value) {
  try { if (value == null) localStorage.removeItem(key); else localStorage.setItem(key, String(value)); } catch { /* private window */ }
}
