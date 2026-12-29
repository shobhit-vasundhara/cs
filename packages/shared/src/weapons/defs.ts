/**
 * Weapon definitions. Numbers follow Counter-Strike 1.6 behaviour
 * (damage, cycle time, accuracy model, KickBack recoil parameters,
 * range modifier, armor ratio, move speed). Pure data: the shooting
 * code reads these and contains no per-weapon special cases beyond the
 * accuracy/recoil model a definition selects.
 */
export type WeaponId = 'ak47' | 'm4a1' | 'awp' | 'mp5' | 'glock' | 'usp' | 'deagle' | 'knife' | 'he' | 'flash' | 'smoke' | 'c4';
export type GrenadeId = 'he' | 'flash' | 'smoke';
export const GRENADES: readonly GrenadeId[] = ['he', 'flash', 'smoke'];
export type Slot = 0 | 1 | 2 | 3 | 4; // primary, secondary, melee, grenades, bomb

/** CS KickBack(upBase, latBase, upMod, latMod, upMax, latMax, dirChange). */
export type Kick = readonly [number, number, number, number, number, number, number];

/** Spread per movement state; final spread is f(accuracy) for each state. */
export interface SprayModel {
  kind: 'spray';
  /** accuracy = shots^power / divisor + offset, clamped to max. Initial accuracy on deploy. */
  power: number;
  divisor: number;
  offset: number;
  max: number;
  initial: number;
  /** spread = a + b * accuracy for each state. */
  air: [number, number];
  moving: [number, number];
  ducked: [number, number];
  standing: [number, number];
  /** Speed above which "moving" spread applies. */
  moveThreshold: number;
  kick: { air: Kick; moving: Kick; ducked: Kick; standing: Kick };
}

/** Pistols: accuracy recovers with time since the last shot. */
export interface PistolModel {
  kind: 'pistol';
  /** accuracy -= (window - timeSinceLast) * rate, clamped [min,max]. */
  window: number;
  rate: number;
  min: number;
  max: number;
  /** spread = k * (1 - accuracy) */
  air: number;
  moving: number;
  ducked: number;
  standing: number;
  punch: number;
}

/** Bolt-action sniper: fixed spread per state, extra when unscoped. */
export interface SniperModel {
  kind: 'sniper';
  air: number;
  fastMoving: number;
  slowMoving: number;
  ducked: number;
  standing: number;
  unscopedPenalty: number;
  punch: number;
  zoomFov: [number, number];
  scopedSpeed: number;
}

export interface MeleeModel {
  kind: 'melee';
  slash: { damage: number; range: number; cycleHit: number; cycleMiss: number };
  stab: { damage: number; range: number; cycle: number; backstabMultiplier: number };
}

/** Thrown on trigger release; right button lobs it short. */
export interface GrenadeModel {
  kind: 'grenade';
  /** Seconds from throw to detonation. */
  fuse: number;
  maxCarry: number;
}

export interface BombModel {
  kind: 'bomb';
}

export interface WeaponDef {
  id: WeaponId;
  name: string;
  slot: Slot;
  price: number;
  damage: number;
  /** Damage multiplier per 500 units travelled. */
  rangeModifier: number;
  /** Max effective distance (units). */
  range: number;
  armorRatio: number;
  /** Seconds between shots. */
  cycle: number;
  /** Semi-automatic: one shot per trigger press. */
  semi: boolean;
  magSize: number;
  reserveMax: number;
  reloadTime: number;
  deployTime: number;
  maxSpeed: number;
  /** Penetration power (number of thin surfaces). See penetration.ts. */
  penetration: number;
  model: SprayModel | PistolModel | SniperModel | MeleeModel | GrenadeModel | BombModel;
  /** Keys into the audio and viewmodel systems. */
  sound: string;
  viewmodel: string;
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  ak47: {
    id: 'ak47', name: 'AK-47', slot: 0, price: 2500, damage: 36, rangeModifier: 0.98, range: 8192, armorRatio: 1.55,
    cycle: 0.0955, semi: false, magSize: 30, reserveMax: 90, reloadTime: 2.45, deployTime: 1.0, maxSpeed: 221, penetration: 2,
    model: {
      kind: 'spray', power: 3, divisor: 200, offset: 0.35, max: 1.25, initial: 0.2,
      air: [0.04, 0.4], moving: [0.04, 0.07], ducked: [0, 0.0275], standing: [0, 0.0275], moveThreshold: 140,
      kick: {
        air: [2, 1, 0.5, 0.35, 9, 6, 5],
        moving: [1.5, 0.45, 0.225, 0.05, 6.5, 2.5, 7],
        ducked: [0.9, 0.35, 0.15, 0.025, 5.5, 1.5, 9],
        standing: [1, 0.375, 0.175, 0.0375, 5.75, 1.75, 8],
      },
    },
    sound: 'ak47', viewmodel: 'ak47',
  },
  m4a1: {
    id: 'm4a1', name: 'M4A1', slot: 0, price: 3100, damage: 32, rangeModifier: 0.97, range: 8192, armorRatio: 1.4,
    cycle: 0.0875, semi: false, magSize: 30, reserveMax: 90, reloadTime: 3.05, deployTime: 1.0, maxSpeed: 230, penetration: 2,
    model: {
      kind: 'spray', power: 3, divisor: 220, offset: 0.3, max: 1, initial: 0.2,
      air: [0.035, 0.4], moving: [0.035, 0.07], ducked: [0, 0.025], standing: [0, 0.025], moveThreshold: 140,
      kick: {
        air: [1.2, 0.5, 0.23, 0.15, 5.5, 3.5, 6],
        moving: [1, 0.45, 0.28, 0.045, 3.75, 3, 7],
        ducked: [0.6, 0.3, 0.2, 0.0125, 3.25, 2, 7],
        standing: [0.65, 0.35, 0.25, 0.015, 3.5, 2.25, 7],
      },
    },
    sound: 'm4a1', viewmodel: 'm4a1',
  },
  mp5: {
    id: 'mp5', name: 'MP5', slot: 0, price: 1500, damage: 26, rangeModifier: 0.84, range: 8192, armorRatio: 1.0,
    cycle: 0.075, semi: false, magSize: 30, reserveMax: 120, reloadTime: 2.63, deployTime: 1.0, maxSpeed: 250, penetration: 1,
    model: {
      kind: 'spray', power: 2, divisor: 220.1, offset: 0.45, max: 0.75, initial: 0,
      air: [0, 0.2], moving: [0, 0.04], ducked: [0, 0.04], standing: [0, 0.04], moveThreshold: 1e9,
      kick: {
        air: [0.9, 0.475, 0.35, 0.0425, 5, 3, 6],
        moving: [0.5, 0.275, 0.2, 0.03, 3, 2, 10],
        ducked: [0.225, 0.15, 0.1, 0.015, 2, 1, 10],
        standing: [0.25, 0.175, 0.125, 0.02, 2.25, 1.25, 10],
      },
    },
    sound: 'mp5', viewmodel: 'mp5',
  },
  awp: {
    id: 'awp', name: 'AWP', slot: 0, price: 4750, damage: 115, rangeModifier: 0.99, range: 8192, armorRatio: 1.95,
    cycle: 1.45, semi: true, magSize: 10, reserveMax: 30, reloadTime: 2.5, deployTime: 1.25, maxSpeed: 210, penetration: 3,
    model: {
      kind: 'sniper', air: 0.85, fastMoving: 0.25, slowMoving: 0.1, ducked: 0, standing: 0.001, unscopedPenalty: 0.08,
      punch: 2, zoomFov: [40, 10], scopedSpeed: 150,
    },
    sound: 'awp', viewmodel: 'awp',
  },
  glock: {
    id: 'glock', name: 'P9', slot: 1, price: 400, damage: 25, rangeModifier: 0.75, range: 8192, armorRatio: 1.05,
    cycle: 0.2, semi: true, magSize: 20, reserveMax: 120, reloadTime: 2.2, deployTime: 0.75, maxSpeed: 250, penetration: 1,
    model: { kind: 'pistol', window: 0.325, rate: 0.275, min: 0.6, max: 0.9, air: 1.0, moving: 0.165, ducked: 0.075, standing: 0.1, punch: 2 },
    sound: 'glock', viewmodel: 'pistol',
  },
  usp: {
    id: 'usp', name: 'USP-45', slot: 1, price: 500, damage: 34, rangeModifier: 0.79, range: 4096, armorRatio: 1.0,
    cycle: 0.15, semi: true, magSize: 12, reserveMax: 100, reloadTime: 2.7, deployTime: 0.75, maxSpeed: 250, penetration: 1,
    model: { kind: 'pistol', window: 0.3, rate: 0.275, min: 0.6, max: 0.92, air: 1.2, moving: 0.225, ducked: 0.08, standing: 0.1, punch: 2 },
    sound: 'usp', viewmodel: 'pistol',
  },
  deagle: {
    id: 'deagle', name: 'Desert Eagle', slot: 1, price: 650, damage: 54, rangeModifier: 0.81, range: 4096, armorRatio: 1.5,
    cycle: 0.225, semi: true, magSize: 7, reserveMax: 35, reloadTime: 2.2, deployTime: 0.75, maxSpeed: 250, penetration: 2,
    model: { kind: 'pistol', window: 0.4, rate: 0.35, min: 0.55, max: 0.9, air: 1.5, moving: 0.25, ducked: 0.115, standing: 0.13, punch: 2 },
    sound: 'deagle', viewmodel: 'deagle',
  },
  knife: {
    id: 'knife', name: 'Knife', slot: 2, price: 0, damage: 15, rangeModifier: 1, range: 48, armorRatio: 1.7,
    cycle: 0.4, semi: false, magSize: 0, reserveMax: 0, reloadTime: 0, deployTime: 0.5, maxSpeed: 250, penetration: 0,
    model: {
      kind: 'melee',
      slash: { damage: 15, range: 48, cycleHit: 0.4, cycleMiss: 0.35 },
      stab: { damage: 65, range: 32, cycle: 1.1, backstabMultiplier: 3 },
    },
    sound: 'knife', viewmodel: 'knife',
  },
  he: {
    id: 'he', name: 'HE Grenade', slot: 3, price: 300, damage: 0, rangeModifier: 1, range: 0, armorRatio: 1,
    cycle: 0.6, semi: true, magSize: 0, reserveMax: 0, reloadTime: 0, deployTime: 0.5, maxSpeed: 250, penetration: 0,
    model: { kind: 'grenade', fuse: 1.6, maxCarry: 1 }, sound: 'nade', viewmodel: 'nade',
  },
  flash: {
    id: 'flash', name: 'Flashbang', slot: 3, price: 200, damage: 0, rangeModifier: 1, range: 0, armorRatio: 1,
    cycle: 0.6, semi: true, magSize: 0, reserveMax: 0, reloadTime: 0, deployTime: 0.5, maxSpeed: 250, penetration: 0,
    model: { kind: 'grenade', fuse: 1.5, maxCarry: 2 }, sound: 'nade', viewmodel: 'nade',
  },
  smoke: {
    id: 'smoke', name: 'Smoke Grenade', slot: 3, price: 300, damage: 0, rangeModifier: 1, range: 0, armorRatio: 1,
    cycle: 0.6, semi: true, magSize: 0, reserveMax: 0, reloadTime: 0, deployTime: 0.5, maxSpeed: 250, penetration: 0,
    model: { kind: 'grenade', fuse: 1.8, maxCarry: 1 }, sound: 'nade', viewmodel: 'nade',
  },
  c4: {
    id: 'c4', name: 'C4 Explosive', slot: 4, price: 0, damage: 0, rangeModifier: 1, range: 0, armorRatio: 1,
    cycle: 0.5, semi: false, magSize: 0, reserveMax: 0, reloadTime: 0, deployTime: 0.5, maxSpeed: 250, penetration: 0,
    model: { kind: 'bomb' }, sound: 'c4', viewmodel: 'c4',
  },
};

export const WEAPON_IDS = Object.keys(WEAPONS) as WeaponId[];
export const isGun = (id: WeaponId): boolean => WEAPONS[id].magSize > 0;


/** What the buy menu sells for each gun: rounds per purchase and price. */
export const AMMO: Partial<Record<WeaponId, { rounds: number; price: number }>> = {
  ak47: { rounds: 30, price: 80 }, m4a1: { rounds: 30, price: 60 }, awp: { rounds: 10, price: 125 }, mp5: { rounds: 30, price: 20 },
  glock: { rounds: 30, price: 20 }, usp: { rounds: 12, price: 25 }, deagle: { rounds: 7, price: 40 },
};

/** The helmet alone, for someone whose vest is intact. */
export const HELMET_PRICE = 350;

export type BuyId = WeaponId | 'vest' | 'vesthelm' | 'kit' | 'primammo' | 'secammo';
export interface BuyItem { id: BuyId; name: string; price: number; team?: 'T' | 'CT' }
const buyGun = (id: WeaponId, team?: 'T' | 'CT'): BuyItem => ({ id, name: WEAPONS[id].name, price: WEAPONS[id].price, team });
/** Everything for sale. The client's menu layout is in ui/buy-menu.ts. Ammo is priced per gun, see AMMO. */
export const BUY_ITEMS: readonly BuyItem[] = [
  buyGun('glock'), buyGun('usp'), buyGun('deagle'), buyGun('mp5'), buyGun('ak47', 'T'), buyGun('m4a1', 'CT'), buyGun('awp'),
  { id: 'primammo', name: 'Primary ammo', price: 0 }, { id: 'secammo', name: 'Secondary ammo', price: 0 },
  { id: 'vest', name: 'Kevlar Vest', price: 650 }, { id: 'vesthelm', name: 'Kevlar + Helmet', price: 1000 },
  { id: 'kit', name: 'Defuse Kit', price: 200, team: 'CT' }, buyGun('he'), buyGun('flash'), buyGun('smoke'),
];

/** Hit zones with CS 1.6 damage multipliers. */
export const HITGROUP_MULT = { head: 4, chest: 1, stomach: 1.25, arm: 1, leg: 0.75 } as const;
export type HitGroup = keyof typeof HITGROUP_MULT;
