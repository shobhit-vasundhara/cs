// Downloads CC0 assets from Poly Haven (https://polyhaven.com, CC0 1.0) into apps/client/public/assets.
// Run: node tools/fetch-assets.mjs   (idempotent; skips files already present)
import { mkdir, writeFile, access, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'client', 'public', 'assets');

/** material key -> Poly Haven texture id */
export const TEXTURES = {
  ground: 'dense_sand',
  clay: 'patterned_clay_plaster',
  door: 'wood_shutter',
  doorpaint: 'wood_peeling_paint_weathered',
  sand: 'coast_sand_01',
  plaster: 'rough_plaster_broken',
  stonewall: 'old_sandstone_02',
  trim: 'white_sandstone_blocks_02',
  sandstone: 'large_sandstone_blocks_01',
  paving: 'red_sandstone_pavement',
  wood: 'brown_planks_05',
  metal: 'metal_plate',
  concrete: 'concrete_floor_worn_001',
  // character / weapon surfaces
  fabric: 'denim_fabric_04',
  leather: 'fabric_leather_02',
  gunmetal: 'metal_plate_02',
  gunwood: 'wood_table_worn',
};
/** Poly Haven CC0 glTF models used as map props. */
export const MODELS = ['Barrel_01', 'barrel_03', 'old_military_crate', 'cement_bag', 'old_tyre', 'metal_jerrycan_green', 'cardboard_box_01', 'concrete_road_barrier_02', 'ceramic_pot', 'wooden_crate_02'];
const MAPS = { diff: 'Diffuse', nor: 'nor_gl', arm: 'arm' };
const SKY = 'kloofendal_43d_clear_puresky';

/** Sketchfab models under CC BY 4.0, converted by tools/assets/*.py. The licence requires this credit. */
const CC_BY = [
  ["weapons/ak47.glb", "Ak47", "wburton95", "831519a097d84e079fd8bc4b15e5b57d"],
  ["weapons/m4a1.glb", "M4A1 Sopmod Remaster", "minghau", "c417b8a56e4447fe9d627000dd305f32"],
  ["weapons/awp.glb", "AWM", "erhanmatur", "bacc05ad5c074c9daa3aa7ca02766a6c"],
  ["weapons/mp5.glb", "HK MP5 (9mm submachine gun)", "so_O", "c503d96157614fb78b5953d49e643b78"],
  ["weapons/usp.glb", "HK Heckler & Koch USP 9x19 LowPoly free download", "goncharov", "b87a309997bf4ac990f14d8010a2ee5a"],
  ["weapons/deagle.glb", "Desert Eagle", "ELIZION", "cabde59f5cf24effaf80536e35d04e95"],
  ["weapons/glock.glb", "Pistol", "bumstrum", "5f6ec54257de449cacc8c872660b40d3"],
  ["weapons/knife.glb", "M9 Bayonet knife", "michaelkarel", "eb61a59f65e449d2a2eabbaef76a4a43"],
  ["weapons/he.glb", "Grenade M67", "Divan321", "aed63c3b9ab34404877f99b6e14f4b68"],
  ["weapons/flash.glb", "Flashbang grenade", "knik211", "2799b0b859c74db6ae8752fdc6bb4c04"],
  ["weapons/smoke.glb", "M18 Smoke Grenade", "vanillatography", "46343925ad0e47cf927e66da7953c372"],
  ["weapons/c4.glb", "Simple C4- Bomb", "Blender3D", "dacf9850fc6b4a03bc58ca820ad1d950"],
  ["characters/arms.glb", "First Person arms", "bumstrum", "e3c42c05b22944e5839deb8e003f0987"],
  ["characters/ct.glb", "SWAT operator", "jeandiz", "9e82fabf26194896b5ad4a364d864eab"],
  ["characters/t.glb", "FSB Operator", "jeandiz", "43a561e941704eefb1ab0614be4f0049"],
];

async function exists(p) { try { await access(p); return true; } catch { return false; } }

async function download(url, path) {
  if (await exists(path)) return;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, Buffer.from(await r.arrayBuffer()));
  console.log('fetched', path.replace(ROOT, 'assets'));
}

for (const [key, id] of Object.entries(TEXTURES)) {
  const files = await (await fetch(`https://api.polyhaven.com/files/${id}`)).json();
  for (const [suffix, field] of Object.entries(MAPS)) {
    const f = files[field]?.['1k']?.jpg;
    if (!f) throw new Error(`missing ${field} for ${id}`);
    await download(f.url, join(ROOT, 'textures', key, `${suffix}.jpg`));
  }
}
for (const id of MODELS) {
  const files = await (await fetch(`https://api.polyhaven.com/files/${id}`)).json();
  const g = files.gltf['1k'].gltf;
  await download(g.url, join(ROOT, 'models', id, `${id}.gltf`));
  for (const [rel, f] of Object.entries(g.include)) await download(f.url, join(ROOT, 'models', id, rel));
}
// Rigged, animated human (CC0, Quaternius Universal Animation Library, OpenGameArt mirror).
const MANNEQUIN_ZIP = 'https://opengameart.org/sites/default/files/universal_animation_librarystandard.zip';
// unzip treats [ ] as a wildcard class; escape them.
const MANNEQUIN_ENTRY = 'Animation Library\\[Standard\\]/Godot/AnimationLibrary_Godot_Standard.glb';
const mannequinPath = join(ROOT, 'models', 'mannequin', 'mannequin.glb');
if (!existsSync(mannequinPath)) {
  const zipPath = join(ROOT, 'models', 'mannequin', 'source.zip');
  await download(MANNEQUIN_ZIP, zipPath);
  const glb = execFileSync('unzip', ['-p', zipPath, MANNEQUIN_ENTRY], { maxBuffer: 64 << 20 });
  await writeFile(mannequinPath, glb);
  await rm(zipPath);
}
const sky = await (await fetch(`https://api.polyhaven.com/files/${SKY}`)).json();
await download(sky.hdri['1k'].hdr.url, join(ROOT, 'sky', 'sky.hdr'));

const lines = Object.entries(TEXTURES).map(([k, id]) => `| textures/${k}/ | ${id} | https://polyhaven.com/a/${id} | CC0 1.0 |`);
await writeFile(join(ROOT, 'LICENSES.md'), [
  '# Third-party assets', '', '| Path | Source asset | URL | License |', '|---|---|---|---|',
  ...lines, '| textures/brick/ | white_sandstone_blocks_02, recoloured by tools/assets/make_textures.mjs | https://polyhaven.com/a/white_sandstone_blocks_02 | CC0 1.0 |', ...MODELS.map((id) => `| models/${id}/ | ${id} | https://polyhaven.com/a/${id} | CC0 1.0 |`), '| models/mannequin/ | Universal Animation Library (Quaternius) | https://opengameart.org/content/universal-animation-library | CC0 1.0 |', `| sky/sky.hdr | ${SKY} | https://polyhaven.com/a/${SKY} | CC0 1.0 |`, '',
  '## Models by Sketchfab artists (credit required)', '',
  'Changed for this game: rescaled, split into moving parts, simplified, textures resized, characters re-rigged with clips from the Universal Animation Library, and the guns that came with the characters removed.', '',
  '| Path | Title | Author | Source | License |', '|---|---|---|---|---|',
  ...CC_BY.map(([path, title, by, uid]) => `| ${path} | ${title} | ${by} | https://sketchfab.com/3d-models/${uid} | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |`), '',
  'Sounds, effect textures, and textures/corrugated and textures/asphalt are generated in code by this project.', '',
].join('\n'));
console.log('done');
