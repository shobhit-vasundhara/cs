/** Small graphics cards and old built-in graphics, as Chrome names them on Windows. */
const SMALL = /GeForce (?:GT |\d{3}M?\b)|(?<!U)HD Graphics|Radeon (?:HD|R[2-5]) /;
const KEY = 'sandline.weak';

/**
 * Whether a Windows computer has a weak graphics card: by its name, or because the last visit found out. It gets smaller
 * pictures and plain shading from the first moment. Trying the full look first would fill its little memory, and a card
 * that has to fetch its pictures from the computer's memory is many times slower. `?weak=1` and `?weak=0` decide it for tests.
 */
export function isWeak(renderer: string, ua = navigator.userAgent, asked = new URLSearchParams(location.search).get('weak'), before = read()): boolean {
  if (asked !== null) return asked !== '0';
  return /Windows/.test(ua) && (SMALL.test(renderer) || before === renderer);
}

function read(): string { try { return localStorage.getItem(KEY) ?? ''; } catch { return ''; } }

/** Keep for the next visit what this one found. */
export function rememberWeak(renderer: string, weak: boolean): void {
  if (!/Windows/.test(navigator.userAgent)) return;
  try { if (weak) localStorage.setItem(KEY, renderer); else localStorage.removeItem(KEY); } catch { /* not kept */ }
}
