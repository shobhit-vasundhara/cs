const KEY = 'sandline.seat';
let key = '';

/** Random secret of this browser. The server uses it to give a tournament seat back after a lost connection. */
export function seatKey(): string {
  if (key) return key;
  try { key = localStorage.getItem(KEY) ?? ''; } catch { /* storage disabled: the key lasts until the page closes */ }
  if (!/^[0-9a-f]{32}$/.test(key)) {
    // crypto.randomUUID is missing on plain http pages, which is how a local network plays.
    key = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    try { localStorage.setItem(KEY, key); } catch { /* as above */ }
  }
  return key;
}
