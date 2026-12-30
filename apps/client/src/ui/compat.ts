/** Hard requirements. WebGPU is optional; WebGL 2 is the floor. */
export function checkCompatibility(): string[] {
  const missing: string[] = [];
  const hasWebGpu = 'gpu' in navigator;
  let hasWebGl2 = false;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    hasWebGl2 = !!gl;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    hasWebGl2 = false;
  }
  if (!hasWebGl2 && !hasWebGpu) missing.push('WebGL 2 or WebGPU (3D rendering)');
  if (!('requestPointerLock' in HTMLElement.prototype)) missing.push('Pointer Lock (mouse look)');
  if (!('WebSocket' in window)) missing.push('WebSocket (multiplayer)');
  if (!('AudioContext' in window)) missing.push('Web Audio');
  return missing;
}

export function showFatal(title: string, lines: string[]): void {
  const el = document.getElementById('fatal')!;
  el.classList.remove('hidden');
  const panel = document.createElement('div');
  panel.className = 'panel';
  const h = document.createElement('h1');
  h.textContent = title;
  panel.appendChild(h);
  for (const l of lines) {
    const p = document.createElement('p');
    p.className = 'sub';
    p.textContent = l;
    panel.appendChild(p);
  }
  el.replaceChildren(panel);
}
