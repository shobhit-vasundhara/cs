import { HITGROUP_MULT, type HitGroup, type WeaponDef } from './defs.ts';

export interface Vitals {
  health: number;
  armor: number;
  helmet: boolean;
}

/**
 * CS 1.6 damage: range falloff, hit-group multiplier, then armor absorption
 * (kevlar covers everything but legs; the head needs a helmet). Mutates
 * `v` and returns the health damage dealt (integer, like the engine).
 */
export function applyDamage(v: Vitals, def: WeaponDef, baseDamage: number, distance: number, group: HitGroup): number {
  let dmg = baseDamage * Math.pow(def.rangeModifier, distance / 500) * HITGROUP_MULT[group];
  const armored = v.armor > 0 && group !== 'leg' && (group !== 'head' || v.helmet);
  if (armored) {
    const ratio = 0.5 * def.armorRatio;
    let healthDmg = dmg * ratio;
    let armorDmg = (dmg - healthDmg) * 0.5;
    if (armorDmg > v.armor) {
      armorDmg = v.armor;
      healthDmg = dmg - armorDmg * 2;
    }
    v.armor = Math.max(0, Math.floor(v.armor - armorDmg));
    dmg = healthDmg;
  }
  const dealt = Math.max(1, Math.floor(dmg));
  v.health -= dealt;
  return dealt;
}
