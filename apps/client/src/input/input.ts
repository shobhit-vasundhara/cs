import { Btn } from '@sandline/shared/movement/usercmd.ts';
import { type Action, DEFAULT_BINDINGS } from './bindings.ts';
import type { Settings } from '../settings/settings.ts';

const M_YAW = 0.022; // degrees per mouse count at sensitivity 1 (CS m_yaw / m_pitch)
const PITCH_LIMIT = 89;
const TURN_SPEED = 210; // degrees per second on the arrow keys (CS cl_yawspeed)

/**
 * Keyboard, mouse and pointer lock. View angles are accumulated directly in
 * the mousemove handler so aim never waits on a sim tick or a render frame.
 * Button presses are latched until the next sim tick consumes them, so a tap
 * shorter than one tick is never lost.
 */
export class Input {
  yaw = 0;
  pitch = 0;
  locked = false;
  /** Multiplies mouse sensitivity (scoped weapons). */
  sensMul = 1;
  /** Take keys without pointer lock (development only). */
  unlocked = false;
  /** Gets number and function keys first, for menus. Returns true when it used the key. */
  onMenuKey: ((code: string) => boolean) | null = null;
  /** While set, the mouse drives a menu cursor and not the view: movement, and the button that went down (1 left, 2 right, 0 none). */
  pointer: ((dx: number, dy: number, button: number) => void) | null = null;
  /** Mouse wheel steps since last read (+ = down). */
  wheel = 0;

  private held = new Set<Action>();
  private latched = 0;
  private mouseButtons = 0;
  private latchedMouse = 0;
  private readonly bindings = DEFAULT_BINDINGS;
  private settings: Readonly<Settings>;
  private readonly canvas: HTMLCanvasElement;
  private actionListeners = new Map<Action, () => void>();
  private lockListeners: ((locked: boolean) => void)[] = [];

  constructor(canvas: HTMLCanvasElement, settings: Readonly<Settings>) {
    this.canvas = canvas;
    this.settings = settings;

    document.addEventListener('keydown', this.onKeyDown);
    document.addEventListener('keyup', this.onKeyUp);
    document.addEventListener('mousemove', this.onMouseMove);
    document.addEventListener('mousedown', this.onMouseDown);
    document.addEventListener('mouseup', this.onMouseUp);
    document.addEventListener('pointerlockchange', this.onLockChange);
    document.addEventListener('wheel', (e) => { if (this.locked) this.wheel += Math.sign(e.deltaY); }, { passive: true });
    document.addEventListener('pointerlockerror', () => console.warn('[input] pointer lock request failed'));
    window.addEventListener('blur', this.releaseAll);
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.releaseAll(); });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  setSettings(s: Readonly<Settings>): void {
    this.settings = s;
  }

  /** Must be called from a user gesture (click). Tries raw input first. */
  async requestLock(): Promise<void> {
    const c = this.canvas as HTMLCanvasElement & {
      requestPointerLock(opts?: { unadjustedMovement?: boolean }): Promise<void> | void;
    };
    if (this.settings.rawInput) {
      try {
        await c.requestPointerLock({ unadjustedMovement: true });
        return;
      } catch {
        // Not supported (Firefox/Safari, some OSes): fall through to accelerated input.
      }
    }
    try {
      await c.requestPointerLock();
    } catch (e) {
      console.warn('[input] pointer lock unavailable', e);
    }
  }

  exitLock(): void {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  onLock(l: (locked: boolean) => void): void {
    this.lockListeners.push(l);
  }

  /** Fire a callback when an action is pressed (UI toggles etc). */
  onAction(a: Action, f: () => void): void {
    const prev = this.actionListeners.get(a);
    this.actionListeners.set(a, prev ? () => { prev(); f(); } : f);
  }

  isHeld(a: Action): boolean {
    return this.held.has(a);
  }

  /** Movement axes for the current tick. Opposing keys cancel, like CS. */
  axes(out: { forward: number; side: number }): void {
    out.forward = (this.held.has('forward') ? 1 : 0) - (this.held.has('back') ? 1 : 0);
    out.side = (this.held.has('right') ? 1 : 0) - (this.held.has('left') ? 1 : 0);
  }

  /** Turn with the arrow keys. */
  turn(dt: number): void {
    const d = (this.held.has('turnleft') ? 1 : 0) - (this.held.has('turnright') ? 1 : 0);
    if (d) this.yaw = (this.yaw + d * TURN_SPEED * dt + 360) % 360;
  }

  /** Held + latched buttons for this tick; clears the latch. */
  consumeButtons(): number {
    let b = this.latched;
    if (this.held.has('jump')) b |= Btn.JUMP;
    if (this.held.has('duck')) b |= Btn.DUCK;
    if (this.held.has('walk')) b |= Btn.WALK;
    if (this.held.has('reload')) b |= Btn.RELOAD;
    if (this.held.has('use')) b |= Btn.USE;
    b |= this.mouseButtons | this.latchedMouse;
    this.latched = 0;
    this.latchedMouse = 0;
    return b;
  }

  /** Typing in a text field must not move the player. */
  private typing(e: KeyboardEvent): boolean { return e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement; }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.typing(e)) return;
    const live = this.locked || this.unlocked;
    if (live && !e.repeat && this.onMenuKey?.(e.code)) { e.preventDefault(); return; }
    const a = this.bindings[e.code];
    if (!a) return;
    if (live) e.preventDefault();
    if (e.repeat || !(live || a === 'perf')) return;
    this.held.add(a);
    this.latched |= actionButton(a);
    this.actionListeners.get(a)?.();
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    const a = this.bindings[e.code];
    if (!a) return;
    if (this.locked) e.preventDefault();
    this.held.delete(a);
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (!this.locked) return;
    if (this.pointer) { this.pointer(e.movementX, e.movementY, 0); return; }
    const s = this.settings;
    const k = s.sensitivity * M_YAW * this.sensMul;
    this.yaw -= e.movementX * k;
    this.pitch -= e.movementY * k * (s.invertY ? -1 : 1);
    if (this.pitch > PITCH_LIMIT) this.pitch = PITCH_LIMIT;
    else if (this.pitch < -PITCH_LIMIT) this.pitch = -PITCH_LIMIT;
    // Keep yaw bounded to preserve float precision over long sessions.
    if (this.yaw >= 360) this.yaw -= 360;
    else if (this.yaw < 0) this.yaw += 360;
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (!this.locked) return;
    if (this.pointer) { if (e.button === 0 || e.button === 2) this.pointer(0, 0, e.button === 0 ? 1 : 2); return; }
    const b = e.button === 0 ? Btn.ATTACK : e.button === 2 ? Btn.ATTACK2 : 0;
    this.mouseButtons |= b;
    this.latchedMouse |= b;
  };

  private onMouseUp = (e: MouseEvent): void => {
    const b = e.button === 0 ? Btn.ATTACK : e.button === 2 ? Btn.ATTACK2 : 0;
    this.mouseButtons &= ~b;
  };

  private onLockChange = (): void => {
    this.locked = document.pointerLockElement === this.canvas;
    if (!this.locked) this.releaseAll();
    for (const l of this.lockListeners) l(this.locked);
  };

  /** Forget held keys, e.g. when a text field takes focus. */
  releaseAll = (): void => {
    this.held.clear();
    this.mouseButtons = 0;
  };
}

function actionButton(a: Action): number {
  switch (a) {
    case 'jump': return Btn.JUMP;
    case 'duck': return Btn.DUCK;
    case 'reload': return Btn.RELOAD;
    case 'use': return Btn.USE;
    default: return 0;
  }
}
