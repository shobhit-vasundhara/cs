import type { MapId } from '@sandline/shared/map/index.ts';
import { FIGURES } from './poster-figures.ts';

/**
 * Posters for the maps, in flat colours like a screen print. Everything is drawn from shapes in this file: there is no
 * picture to download, so a poster is there the moment the page opens. The sheet is 1600 x 900.
 */
type Pose = keyof typeof FIGURES;
interface Look {
  /** Bands of the sky from the top down to the glow round the sun. */
  sky: readonly [string, string, string, string];
  sun: string;
  /** Town far away, town nearby, ground. */
  far: string; near: string; ground: string;
  /** Soldiers: outline, middle tone, light. */
  ink: string; tone: string; lit: string;
}
interface Scene { look: Look; at: [number, number, number]; far: string; near: string; who: [Pose, number, number, boolean?][] }

const rect = (x: number, y: number, w: number, h: number) => `M${x} ${y}h${w}v${h}h${-w}z`;
const poly = (...p: number[]) => `M${p[0]} ${p[1]}L${p.slice(2).join(' ')}z`;
const disc = (x: number, y: number, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
const FLOOR = 760;
/** Something standing on the ground, `h` high. */
const block = (x: number, w: number, h: number) => rect(x, FLOOR - h, w, h + 160);
/** Row of openings cut out of what lies under them. */
const holes = (x: number, y: number, n: number, step: number, w: number, h: number) => Array.from({ length: n }, (_, i) => rect(x + i * step, y, w, h)).join('');
const wall = (x: number, w: number, h: number) => { let d = block(x, w, h); for (let i = 0; i + 26 <= w; i += 44) d += rect(x + i, FLOOR - h - 16, 26, 17); return d; };
const dome = (x: number, r: number, h: number) => `${block(x - r, 2 * r, h)}M${x - r} ${FLOOR - h}a${r} ${r * 1.1} 0 0 1 ${2 * r} 0z${rect(x - 2, FLOOR - h - r * 1.1 - 26, 4, 30)}`;
const tower = (x: number, w: number, h: number) => `${block(x, w, h)}${rect(x - 8, FLOOR - h, w + 16, 12)}${rect(x - 8, FLOOR - h * 0.72, w + 16, 9)}${rect(x + w * 0.2, FLOOR - h - 34, w * 0.6, 36)}M${x + w * 0.2} ${FLOOR - h - 33}q${w * 0.3} ${-w * 1.1} ${w * 0.6} 0z`;
const palm = (x: number, h: number, s = 1) => {
  const y = FLOOR - h;
  let d = `M${x - 6} ${FLOOR + 20}Q${x + 14} ${y + h * 0.5} ${x - 3} ${y}h7Q${x + 28} ${y + h * 0.5} ${x + 9} ${FLOOR + 20}z`;
  for (const [a, b] of [[-96, 40], [-84, -6], [-46, -40], [6, -50], [54, -36], [88, 0], [92, 46]]) d += `M${x} ${y}Q${x + a * 0.5 * s} ${y + (b - 44) * s} ${x + a * s} ${y + b * s}Q${x + a * 0.42 * s} ${y + (b - 12) * s} ${x} ${y + 8}z`;
  return d;
};
const chimney = (x: number, w: number, h: number) => `${poly(x, FLOOR + 40, x + w * 0.18, FLOOR - h, x + w * 0.82, FLOOR - h, x + w, FLOOR + 40)}${rect(x + w * 0.1, FLOOR - h - 6, w * 0.8, 14)}${rect(x + w * 0.1, FLOOR - h + 34, w * 0.8, 8)}`;
const sawtooth = (x: number, n: number, w: number, h: number) => block(x, n * w, h) + Array.from({ length: n }, (_, i) => poly(x + i * w, FLOOR - h + 1, x + i * w, FLOOR - h - 62, x + (i + 1) * w, FLOOR - h + 1)).join('');
const lattice = (x: number, y: number, w: number, h: number, n: number) => {
  let d = rect(x, y, w, 6) + rect(x, y + h - 6, w, 6);
  for (let i = 0; i < n; i++) { const a = x + (i * w) / n, b = x + ((i + 1) * w) / n, up = i % 2; d += poly(a, up ? y : y + h - 5, a + 6, up ? y : y + h - 5, b + 6, up ? y + h : y, b, up ? y + h : y); }
  return d;
};
const mast = (x: number, h: number) => rect(x, FLOOR - h, 8, h + 40) + rect(x - 34, FLOOR - h - 12, 76, 14);
const wagon = (x: number, w: number, h: number) => rect(x, FLOOR - h - 22, w, h) + rect(x + 10, FLOOR - 26, w - 20, 12) + rect(x + w, FLOOR - 34, 18, 7) + [0.13, 0.25, 0.75, 0.87].map((k) => disc(x + w * k, FLOOR - 12, 15)).join('');
const skyscraper = (x: number, w: number, h: number) => block(x, w, h) + rect(x + w * 0.3, FLOOR - h - 34, w * 0.4, 36) + rect(x + w * 0.48, FLOOR - h - 110, 5, 80);
/** Sign that sticks out from a wall, with `n` characters. */
const blade = (x: number, y: number, n: number) => rect(x, y, 62, n * 52 + 16) + holes(x + 14, y + 14, 1, 1, 34, 34) + Array.from({ length: n - 1 }, (_, i) => rect(x + 14, y + 66 + i * 52, 34, 34)).join('');
const lanterns = (x0: number, y0: number, x1: number, y1: number) => { let d = `M${x0} ${y0}Q${(x0 + x1) / 2} ${Math.max(y0, y1) + 120} ${x1} ${y1}v5Q${(x0 + x1) / 2} ${Math.max(y0, y1) + 125} ${x0} ${y0 + 5}z`; for (let i = 1; i < 9; i++) { const t = i / 9; d += disc(x0 + (x1 - x0) * t, (1 - t) ** 2 * y0 + 2 * t * (1 - t) * (Math.max(y0, y1) + 120) + t * t * y1 + 22, 17); } return d; };
const pyramid = (x: number, w: number, h: number, n: number) => Array.from({ length: n }, (_, i) => { const k = 1 - i / (n + 1.4); return rect(x - (w * k) / 2, FLOOR - ((i + 1) * h) / n, w * k, h / n + (i ? 1 : 60)); }).join('') + rect(x - w * 0.1, FLOOR - h - 56, w * 0.2, 58) + rect(x - w * 0.13, FLOOR - h - 72, w * 0.26, 18);
/** Jungle tree: trunk and a crown of lumps. */
const crown = (x: number, h: number, r: number) => rect(x - r * 0.09, FLOOR - h, r * 0.18, h + 40) + [[0, 0, 0.62], [-0.55, 0.12, 0.46], [0.55, 0.1, 0.48], [-0.25, -0.3, 0.44], [0.32, -0.28, 0.42], [-0.9, 0.3, 0.27], [0.92, 0.28, 0.28]].map(([a, b, k]) => disc(x + a * r, FLOOR - h + b * r, k * r)).join('');
const vines = (x: number, w: number, n: number) => Array.from({ length: n }, (_, i) => { const a = x + (i * w) / n, l = 70 + ((i * 67) % 130); return `M${a} -20h13Q${a + 20} ${l * 0.6} ${a + 6} ${l}Q${a - 8} ${l * 0.6} ${a} -20z`; }).join('');
const half = (x: number, r: number) => `M${x - r} ${FLOOR + 20}v-20a${r} ${r * 0.86} 0 0 1 ${2 * r} 0v20z${holes(x - r * 0.5, FLOOR - r * 0.42, 3, r * 0.4, r * 0.2, r * 0.13)}`;
const rocket = (x: number, h: number) => { const y = FLOOR - h; return `M${x} ${y}Q${x + 46} ${y + 70} ${x + 44} ${y + 150}V${FLOOR - 60}l40 90h-34l-12 -40h-76l-12 40h-34l40 -90V${y + 150}Q${x - 46} ${y + 70} ${x} ${y}z`; };
const pine = (x: number, h: number) => Array.from({ length: 5 }, (_, i) => { const y = FLOOR - h + (i * h) / 6.2, w = h * (0.09 + i * 0.055); return poly(x, y, x + w, y + h / 3.6, x - w, y + h / 3.6); }).join('') + rect(x - 7, FLOOR - h * 0.1, 14, h * 0.1 + 30);

/** Column that opens like a trumpet over a round bench. */
const trumpet = (x: number, w: number, h: number) => { const y = FLOOR - h; return `M${x - w} ${y}H${x + w}Q${x + 16} ${y + 40} ${x + 13} ${y + h * 0.55}V${FLOOR + 40}H${x - 13}V${y + h * 0.55}Q${x - 16} ${y + 40} ${x - w} ${y}z${rect(x - w * 0.42, FLOOR - 70, w * 0.84, 60)}${rect(x - w * 0.95, FLOOR - 24, w * 1.9, 18)}${[-0.34, -0.16, 0.02, 0.2, 0.36].map((k, i) => disc(x + k * w, FLOOR - 78 - (i % 2) * 9, w * 0.15)).join('')}`; };
/** Desk with a screen and a chair in front of it. */
const desk = (x: number, w: number) => rect(x, FLOOR - 84, w, 10) + poly(x + 14, FLOOR - 76, x + 34, FLOOR - 76, x + 64, FLOOR + 20, x + 44, FLOOR + 20) + poly(x + w - 34, FLOOR - 76, x + w - 14, FLOOR - 76, x + w - 44, FLOOR + 20, x + w - 64, FLOOR + 20) + rect(x + w * 0.2, FLOOR - 150, w * 0.26, 50) + rect(x + w * 0.31, FLOOR - 102, 10, 20) + rect(x + w * 0.62, FLOOR - 160, 58, 90) + rect(x + w * 0.62 + 24, FLOOR - 70, 10, 60) + rect(x + w * 0.62 - 8, FLOOR - 14, 74, 8);
/** Lamp like an 8 that hangs between the columns. */
const EIGHT = `${disc(700, 190, 100)}${disc(700, 190, 74)}${disc(900, 190, 100)}${disc(900, 190, 74)}${rect(696, 60, 8, 32)}${rect(896, 60, 8, 32)}`;

const DUNE: Look = { sky: ['#2b2a45', '#7c3f54', '#cf6243', '#f29a4f'], sun: '#ffe3a3', far: '#a34c43', near: '#5c2d3f', ground: '#2d1a2e', ink: '#160f1f', tone: '#4d2a38', lit: '#ffb968' };
const SCENES: Record<MapId, Scene> = {
  de_dust2: {
    look: DUNE, at: [820, 400, 150],
    far: wall(-40, 330, 150) + dome(420, 62, 170) + block(520, 260, 120) + tower(700, 40, 330) + dome(980, 84, 150) + wall(1080, 260, 190) + block(1330, 330, 130),
    near: `${wall(-60, 380, 250)}${rect(120, 610, 70, 320)}M120 611a35 38 0 0 1 70 0z${block(320, 120, 170)}${wall(1200, 460, 280)}${rect(1330, 590, 88, 330)}M1330 591a44 48 0 0 1 88 0z${holes(1480, 540, 3, 50, 22, 40)}${palm(1130, 300)}${palm(468, 230, 0.8)}`,
    who: [['rifle', 470, 0.98], ['sniper', 800, 1.02], ['crouch', 150, 0.9]],
  },
  de_foundry: {
    look: { sky: ['#17121d', '#4a1f26', '#a83a1f', '#ee7a2c'], sun: '#ffd48a', far: '#7a2f28', near: '#3b1a22', ground: '#1b0f17', ink: '#0d080e', tone: '#431f22', lit: '#ff9b47' }, at: [560, 420, 140],
    far: chimney(180, 70, 420) + chimney(300, 60, 350) + block(380, 380, 160) + chimney(820, 74, 460) + sawtooth(900, 5, 120, 140) + chimney(1480, 60, 380),
    near: sawtooth(-60, 4, 130, 210) + holes(-20, 590, 9, 50, 28, 60) + block(1120, 540, 260) + holes(1160, 550, 8, 56, 32, 70) + chimney(1220, 86, 480) + lattice(460, 540, 660, 36, 22),
    who: [['run', 880, 1.02], ['crouch', 300, 1.05]],
  },
  de_neon: {
    look: { sky: ['#0d0b2a', '#2b1257', '#7a1f8c', '#f0459a'], sun: '#ffd1f0', far: '#43206f', near: '#170f35', ground: '#0d0a22', ink: '#07051a', tone: '#2a1650', lit: '#38e4ff' }, at: [820, 400, 140],
    far: skyscraper(60, 150, 470) + skyscraper(230, 110, 330) + skyscraper(380, 170, 560) + skyscraper(580, 90, 300) + skyscraper(960, 120, 400) + skyscraper(1100, 160, 600) + skyscraper(1290, 110, 360) + skyscraper(1430, 180, 500),
    near: `${block(-60, 300, 420)}${holes(-20, 390, 5, 48, 26, 30)}${holes(-20, 450, 5, 48, 26, 30)}${blade(262, 380, 5)}${block(1330, 340, 460)}${holes(1370, 350, 5, 50, 28, 30)}${holes(1370, 410, 5, 50, 28, 30)}${blade(1262, 350, 6)}${wall(240, 1100, 60)}${lanterns(300, 330, 1240, 300)}`,
    who: [['sniper', 330, 1.05], ['run', 850, 0.92]],
  },
  de_temple: {
    look: { sky: ['#0f4a4a', '#2f7d63', '#8db866', '#f0e08a'], sun: '#fffbd6', far: '#3c7a56', near: '#143f37', ground: '#0c2a27', ink: '#071a1a', tone: '#1f4a3c', lit: '#e3e58c' }, at: [800, 330, 135],
    far: pyramid(800, 860, 400, 8) + pyramid(210, 360, 190, 5) + pyramid(1400, 420, 220, 5),
    near: `${crown(60, 470, 210)}${crown(1560, 500, 230)}${crown(300, 300, 120)}${crown(1290, 320, 130)}${vines(-20, 420, 9)}${vines(1210, 420, 9)}${block(-40, 260, 120)}${block(1400, 260, 140)}`,
    who: [['crouch', 330, 1.12], ['rifle', 900, 1.05, true]],
  },
  de_moonbase: {
    look: { sky: ['#05060f', '#0a1024', '#101c3c', '#1b3f7a'], sun: '#8fd0ff', far: '#59617a', near: '#2a3047', ground: '#141829', ink: '#080a14', tone: '#39415c', lit: '#ffb46b' }, at: [1080, 300, 150],
    far: `M-20 760L120 610L260 690L430 560L640 700L820 620L1010 710L1200 590L1400 690L1620 570V920H-20z${rocket(560, 460)}`,
    near: `${half(210, 230)}${half(1330, 260)}${half(760, 130)}${rect(420, 690, 700, 90)}${mast(1010, 330)}M960 430a56 56 0 0 0 108 0z${mast(60, 300)}`,
    who: [['sniper', 260, 1.02], ['crouch', 960, 1.1, true]],
  },
  de_polar: {
    look: { sky: ['#081a33', '#0d3b56', '#16756f', '#62d69a'], sun: '#eafff2', far: '#3a6f8c', near: '#173550', ground: '#dbe8f2', ink: '#0a1626', tone: '#27435c', lit: '#eaf4ff' }, at: [900, 360, 120],
    far: 'M-20 760L150 520L280 620L470 400L700 640L860 540L1030 660L1230 430L1420 610L1620 480V920H-20z',
    near: `${pine(40, 330)}${pine(170, 250)}${pine(1420, 300)}${pine(1550, 380)}${wagon(230, 400, 160)}${wagon(652, 300, 130)}${wagon(1000, 340, 165)}${mast(960, 420)}${rect(-20, 758, 1660, 7)}`,
    who: [['run', 420, 1.05], ['rifle', 1000, 0.98, true]],
  },
  de_office: {
    look: { sky: ['#2a211d', '#5c4334', '#a87c55', '#e2bd8a'], sun: '#fff3d6', far: '#7d5b43', near: '#3a2a24', ground: '#1d1513', ink: '#120d0c', tone: '#493429', lit: '#ffd79a' }, at: [800, 380, 145],
    far: `${rect(-20, 120, 1640, 16)}${holes(60, 230, 4, 130, 84, 300)}${holes(1040, 230, 4, 130, 84, 300)}${block(-20, 1640, 96)}`,
    near: `${rect(-20, -20, 1640, 90)}${trumpet(290, 170, 660)}${trumpet(1330, 170, 660)}${desk(500, 260)}${desk(850, 260)}`,
    who: [['crouch', 180, 1.08], ['rifle', 900, 1.05, true]],
  },
  de_office2: {
    look: { sky: ['#1f2024', '#3f4148', '#8a7a66', '#e6cfa6'], sun: '#fff6e2', far: '#6d5a48', near: '#2f2a28', ground: '#191615', ink: '#100e0d', tone: '#463a31', lit: '#ffe0ad' }, at: [800, 400, 135],
    far: `${rect(-20, 110, 1640, 14)}${holes(40, 250, 3, 130, 84, 280)}${holes(1200, 250, 3, 130, 84, 280)}${block(-20, 1640, 96)}`,
    near: `${rect(-20, -20, 1640, 80)}${EIGHT}${trumpet(120, 150, 660)}${trumpet(1490, 150, 660)}${desk(560, 240)}${desk(820, 240)}`,
    who: [['rifle', 240, 1.05], ['crouch', 960, 1.1, true]],
  },
};

const svg = (cls: string, body: string) => `<svg class="${cls}" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice" aria-hidden="true">${body}</svg>`;

/** The place without people. */
function posterPlace(id: MapId): string {
  const { look: L, at: [x, y, r], far, near } = SCENES[id];
  const rings = [[5.4, L.sky[1]], [3.5, L.sky[2]], [2.1, L.sky[3]], [1, L.sun]] as const;
  return svg('p-sky', `<rect width="1600" height="900" fill="${L.sky[0]}"/>${rings.map(([k, c]) => `<circle cx="${x}" cy="${y}" r="${r * k}" fill="${c}"${k === 1 ? ' opacity=".55"' : ''}/>`).join('')}
    <g fill="${L.sky[2]}" opacity=".55"><path d="${rect(x - 620, y - 96, 380, 7)}${rect(x - 420, y - 76, 230, 5)}${rect(x + 210, y - 40, 460, 7)}${rect(x + 330, y - 20, 210, 5)}${rect(x - 300, y + 34, 240, 6)}"/></g>`)
    + svg('p-far', `<path d="${far}" fill="${L.far}"/><rect y="700" width="1600" height="200" fill="${L.far}"/>`)
    + svg('p-near', `<path d="${near}" fill="${L.near}" fill-rule="evenodd"/><rect y="${FLOOR}" width="1600" height="140" fill="${L.near}"/>`);
}

/** The whole poster: the place, a title across it, and soldiers in front of the title. */
export function poster(id: MapId, title: string): string {
  const { look: L, who } = SCENES[id];
  const men = who.map(([pose, x, k, flip]) => {
    const f = FIGURES[pose];
    return `<g transform="translate(${flip ? x + f.w * k : x} ${858 - f.h * k}) scale(${flip ? -k : k} ${k})"><path d="${f.ink}" fill="${L.ink}"/><path d="${f.tone}" fill="${L.tone}"/><path d="${f.lit}" fill="${L.lit}"/></g>`;
  }).join('');
  return posterPlace(id)
    // A shadow in the colour of the town keeps the letters apart from the sun behind them.
    + svg('p-title', [[9, L.near], [0, '#fff8e4']].map(([o, c]) => `<text x="${800 + Number(o)}" y="${500 + Number(o)}" text-anchor="middle" textLength="${Math.min(1340, 190 * title.length)}" lengthAdjust="spacingAndGlyphs" fill="${c}">${title}</text>`).join(''))
    + svg('p-men', `<path d="M0 846Q420 816 800 838T1600 826V900H0z" fill="${L.ground}"/>${men}<path d="M0 868Q500 846 900 862T1600 854V900H0z" fill="${L.ink}"/>`);
}
