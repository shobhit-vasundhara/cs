/** Game actions, bound by KeyboardEvent.code (layout-independent). */
export type Action =
  | 'forward' | 'back' | 'left' | 'right' | 'turnleft' | 'turnright'
  | 'jump' | 'duck' | 'walk'
  | 'reload' | 'use'
  | 'slot1' | 'slot2' | 'slot3' | 'slot4' | 'slot5' | 'invprev' | 'invnext' | 'lastweapon' | 'drop'
  | 'buy' | 'buyequip' | 'buyammo1' | 'buyammo2' | 'autobuy' | 'rebuy'
  | 'radio1' | 'radio2' | 'radio3' | 'chat' | 'teamchat' | 'chooseteam'
  | 'flashlight' | 'inspect' | 'scoreboard' | 'perf' | 'accept' | 'decline' | 'ready';

/**
 * The default binds of CS 1.6. Added: V is a second crouch key, because browsers on Windows and Linux close the
 * tab on Ctrl+W (see docs/KNOWN_LIMITATIONS.md); L, J, K, P and F3 are for things 1.6 does not have.
 */
export const DEFAULT_BINDINGS: Record<string, Action> = {
  KeyW: 'forward',
  KeyS: 'back',
  KeyA: 'left',
  KeyD: 'right',
  ArrowUp: 'forward',
  ArrowDown: 'back',
  ArrowLeft: 'turnleft',
  ArrowRight: 'turnright',
  Space: 'jump',
  ControlLeft: 'duck',
  KeyV: 'duck',
  ShiftLeft: 'walk',
  KeyR: 'reload',
  KeyE: 'use',
  Digit1: 'slot1',
  Digit2: 'slot2',
  Digit3: 'slot3',
  Digit4: 'slot4',
  Digit5: 'slot5',
  BracketLeft: 'invprev',
  BracketRight: 'invnext',
  KeyQ: 'lastweapon',
  KeyG: 'drop',
  KeyB: 'buy',
  KeyO: 'buyequip',
  Comma: 'buyammo1',
  Period: 'buyammo2',
  F1: 'autobuy',
  F2: 'rebuy',
  KeyZ: 'radio1',
  KeyX: 'radio2',
  KeyC: 'radio3',
  KeyY: 'chat',
  KeyU: 'teamchat',
  KeyM: 'chooseteam',
  KeyF: 'flashlight',
  Tab: 'scoreboard',
  KeyL: 'inspect',
  KeyJ: 'accept',
  KeyK: 'decline',
  KeyP: 'ready',
  F3: 'perf',
};
