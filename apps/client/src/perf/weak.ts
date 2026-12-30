/** Small graphics cards and old built-in graphics, as Chrome names them on Windows. */
const SMALL = /GeForce (?:GT |\d{3}(?:M|MX)?\b)|(?<!U)HD Graphics|Radeon(?: ?\(TM\))? (?:HD|R[2-5]) /;
/** WebGPU tells only the maker and the generation. Fast cards of these old ones prove themselves when they are measured. */
const OLD = /^(?:nvidia (?:fermi|kepler)|intel gen-[78]|amd (?:terascale-2|gcn-1))\b/;
const KEY = 'sandline.weak';

/**
 * Whether a Windows computer has a weak graphics card: by its name, or because the last visit found out. It gets smaller
 * pictures and plain shading from the first moment. Trying the full look first would fill its little memory, and a card
 * that has to fetch its pictures from the computer's memory is many times slower. `?weak=1` and `?weak=0` decide it for tests.
 */
export function isWeak(renderer: string, ua = navigator.userAgent, asked = new URLSearchParams(location.search).get('weak'), before = read()): boolean {
  if (asked !== null) return asked !== '0';
  return /Windows/.test(ua) && (SMALL.test(renderer) || OLD.test(renderer) || before === renderer);
}

function read(): string { try { return localStorage.getItem(KEY) ?? ''; } catch { return ''; } }

/** Keep for the next visit what this one found. */
export function rememberWeak(renderer: string, weak: boolean): void {
  if (!/Windows/.test(navigator.userAgent)) return;
  try { if (weak) localStorage.setItem(KEY, renderer); else localStorage.removeItem(KEY); } catch { /* not kept */ }
}
