/** Radio commands in the order of the three CS 1.6 menus (Z, X, C). A command travels as its index in RADIO. */
export interface RadioMenu { title: string; items: readonly (readonly [label: string, said: string])[] }
export const RADIO_MENUS: readonly RadioMenu[] = [
  { title: 'Radio Commands', items: [
    ['"Cover Me"', 'Cover me!'], ['"You Take the Point"', 'You take the point.'], ['"Hold This Position"', 'Hold this position.'],
    ['"Regroup Team"', 'Regroup team.'], ['"Follow Me"', 'Follow me.'], ['"Taking Fire, Need Assistance"', 'Taking fire, need assistance!'],
  ] },
  { title: 'Group Radio Commands', items: [
    ['"Go"', 'Go go go!'], ['"Fall Back"', 'Team, fall back!'], ['"Stick Together Team"', 'Stick together, team.'],
    ['"Get in Position"', 'Get in position and wait for my go.'], ['"Storm the Front"', 'Storm the front!'], ['"Report In"', 'Report in, team.'],
  ] },
  { title: 'Radio Responses/Reports', items: [
    ['"Affirmative/Roger"', 'Roger that.'], ['"Enemy Spotted"', 'Enemy spotted.'], ['"Need Backup"', 'Need backup.'], ['"Sector Clear"', 'Sector clear.'],
    ['"I\'m in Position"', "I'm in position."], ['"Reporting In"', 'Reporting in.'], ['"Get Out of There, It\'s Gonna Blow!"', "Get out of there, it's gonna blow!"],
    ['"Negative"', 'Negative.'], ['"Enemy Down"', 'Enemy down.'],
  ] },
];
/** Sent automatically by whoever throws a grenade; not in any menu. */
export const FIRE_IN_THE_HOLE = 'Fire in the hole!';
export const RADIO: readonly string[] = [...RADIO_MENUS.flatMap((m) => m.items.map((i) => i[1])), FIRE_IN_THE_HOLE];
/** Index in RADIO of item `i` in menu `m`. */
export const radioIndex = (m: number, i: number): number => RADIO_MENUS.slice(0, m).reduce((n, x) => n + x.items.length, 0) + i;
