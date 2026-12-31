import * as pc from 'playcanvas';
import { TICK_DT } from '@sandline/shared/config/movement.ts';
import { Btn, createCmd } from '@sandline/shared/movement/usercmd.ts';
import type { MapDef } from '@sandline/shared/map/types.ts';
import { mapId, type MapId } from '@sandline/shared/map/index.ts';
import type { GameEvent } from '@sandline/shared/game/sim.ts';
import { RADIO, RADIO_MENUS, radioIndex } from '@sandline/shared/game/radio.ts';
import { RULES, type TeamId } from '@sandline/shared/game/rules.ts';
import { WEAPONS, WEAPON_IDS, type WeaponId } from '@sandline/shared/weapons/defs.ts';
import { currentSpread, type WeaponEvent } from '@sandline/shared/weapons/weapon-sim.ts';
import { traceImpacts, type WorldImpact } from '@sandline/shared/weapons/penetration.ts';
import { rayVsBody } from '@sandline/shared/weapons/hitbox.ts';
import { type Vec3, vec3 } from '@sandline/shared/math/vec3.ts';
import { CollisionWorld, createTrace } from '@sandline/shared/physics/world.ts';
import { NetClient, type RemoteView, type Transport } from '@sandline/shared/net/net-client.ts';
import { PF, PROTOCOL, type RoomOptions } from '@sandline/shared/net/protocol.ts';
import type { Room } from '@sandline/shared/net/room.ts';
import type { Input } from '../input/input.ts';
import type { FpsCamera } from '../camera/fps-camera.ts';
import type { ViewModel } from '../render/viewmodel.ts';
import type { Effects } from '../render/effects.ts';
import type { Atmosphere } from '../render/atmosphere.ts';
import { themeOf } from '../render/themes.ts';
import type { World } from '../render/world.ts';
import { Character, type CharacterLibrary, type CharacterPose } from '../render/character.ts';
import { type LightGrid, Lit } from '../render/light-grid.ts';
import { RODS } from '../render/shadows.ts';
import type { WeaponLibrary, WeaponModel } from '../render/weapon-models.ts';
import { type AudioEngine, stepOf, surfaceOf } from '../audio/audio-engine.ts';
import type { Hud, RadarDot } from '../ui/hud.ts';
import { verticalFovFromCs, type Settings } from '../settings/settings.ts';

const STEP_DIST = 78;
/** Where to look for a player from the eye: to either side of the body, and up it. */
const SIGHT_SIDE = [0, 18, -18, 60, -60], SIGHT_UP = [58, 12, 76], NONE = vec3();
/** Reused by the helpers that run every frame: fresh objects would soon mean pauses to clean them up. */
const P0 = vec3(), P1 = vec3();
const put = (o: Vec3, x: number, y: number, z: number): Vec3 => { o.x = x; o.y = y; o.z = z; return o; };
const RUN_SPEED = 150; // footsteps are silent below this, as in CS

/** After dying, the camera looks at the killer this long. */
const DEATH_VIEW = 1.6;
/** Seconds a body lies there, and then takes to sink away. */
const BODY_TIME = 6, BODY_SINK = 1.5;
/** From here on a shadow is only a soft spot. */
const SHADOW_FAR = 1500;
const poseOf = (v: RemoteView): CharacterPose => ({ x: v.x, y: v.y, z: v.z, yaw: v.yaw, pitch: v.pitch, vx: v.vx, vz: v.vz, ducked: (v.flags & PF.DUCKED) !== 0, onGround: (v.flags & PF.GROUND) !== 0, busy: (v.flags & PF.BUSY) !== 0, reloading: (v.flags & PF.RELOAD) !== 0 });
/** How hard a deadly hit pushes, units a second. */
const PUSH: Partial<Record<WeaponId | 'fall', number>> = { awp: 420, deagle: 300, ak47: 240, m4a1: 220, he: 460, c4: 700, knife: 130, fall: 0 };
type SpecView = 'eye' | 'chase' | 'free';
const VIEW_NAME: Record<SpecView, string> = { eye: 'first person', chase: 'third person', free: 'free camera' };
/** Who can be joined. `spec` only watches. */
export type JoinTeam = TeamId | 'auto' | 'spec';

const TEAM_NAME: Record<TeamId, string> = { T: 'Terrorist', CT: 'Counter-Terrorist' };

export interface GameDeps {
  app: pc.AppBase; input: Input; camera: FpsCamera; viewmodel: ViewModel; fx: Effects; atmosphere: Atmosphere;
  audio: AudioEngine; hud: Hud; characters: CharacterLibrary; weapons: WeaponLibrary;
}

interface Remote { reach: number; sunIn: number; sun: boolean; poseIn: number; sawAt: number; lookIn: number; lag: number; char: Character; step: number; seenUntil: number; view: RemoteView; spawnId: number; pool: boolean; body: Body | null }
/** A dead player's body: the match stops moving it at death, so its fall is worked out here. Where it is, and when it died. */
interface Body { x: number; y: number; z: number; yaw: number; at: number }

/**
 * Presentation: feeds local input into the NetClient and turns predicted and
 * interpolated state plus events into pictures, sound and HUD. Offline play is
 * the same thing with the match Room running in this page.
 */
export class ClientGame {
  net: NetClient | null = null;
  /** Set for offline play. */
  room: Room | null = null;
  ticks = 0;
  /** `cup` is the code of a tournament match we can return to, or empty. */
  onDisconnect: ((reason: string, cup: string) => void) | null = null;

  private readonly d: GameDeps;
  private map!: MapDef;
  private world!: CollisionWorld;
  private sunAt!: World['sunAt'];
  private grid!: LightGrid;
  private readonly lits = new WeakMap<WeaponModel, Lit>();
  /** Where the free camera may go. */
  private readonly room3 = { x0: 0, x1: 0, y0: 0, z0: 0, z1: 0 };
  private settings: Readonly<Settings>;
  private readonly cmd = createCmd();
  private readonly events: WeaponEvent[] = [];
  private readonly remotes = new Map<number, Remote>();
  private readonly views: RemoteView[] = [];
  private readonly items = new Map<number, WeaponModel>();
  private readonly nades = new Map<number, WeaponModel>();
  private bombModel: WeaponModel | null = null;
  private readonly bombLight = new pc.Entity('bomb-light');
  /** Flashlight. Only this player sees it. */
  private readonly torch = new pc.Entity('flashlight');
  private readonly tr = createTrace();
  private readonly from = vec3();
  private readonly to = vec3();
  private readonly ground = vec3();
  private extra = false;
  private paused = false;
  private readonly slope = vec3();
  private readonly rods = new Float32Array(RODS * 8);
  private readonly impacts: WorldImpact[] = [];
  private readonly v = new pc.Vec3();
  private fps = 0;
  private fpsFrames = 0;
  private fpsAt = 0;
  private acc = 0;
  private last = -1;
  private time = 0;
  private wantSlot = -1;
  private prevSlot = 2;
  private smoothY = 0;
  private stepAcc = 0;
  private zoom = -1;
  private wheelAt = 0;
  private viewYaw = 0;
  private viewPitch = 0;
  private punch = [0, 0, 0, 0];
  private airborne = false;
  private fall = 0;
  private shake = 0;
  private beepAt = 0;
  private radarAt = 0;
  /** Next time the written parts of the HUD are brought up to date, and whether the scoreboard was held then. */
  private wordsAt = 0;
  private board = false;
  private dots: RadarDot[] = [];
  private watching = -1;
  private deathAt = 0;
  private killer = '';
  private wasAlive = false;
  /** Spectating: how, who was on screen last frame, their smoothed angles and eye height, and the free camera. */
  private view: SpecView = 'eye';
  private shown = -1;
  private readonly specAim = { pitch: 0, yaw: 0, eye: 64 };
  private readonly freeAt = vec3();
  private toldTeam: TeamId | '' = '';
  private readonly marks: { x: number; y: number; far: number }[] = [];
  private shotCount = 0;
  /** The barrel smokes until then after a burst. */
  private hotUntil = 0;
  private wispAt = 0;
  private lastHeld: WeaponId | null = null;
  private pinned = false;
  private warm = false;

  constructor(world: World, settings: Readonly<Settings>, deps: GameDeps) {
    this.settings = settings;
    this.d = deps;
    this.setWorld(world);
    deps.fx.floorAt = (x, y, z) => this.floor(x, y, z);
    this.bombLight.addComponent('light', { type: 'omni', color: new pc.Color(1, 0.12, 0.05), intensity: 0, range: 130, castShadows: false, affectDynamic: true, affectLightmapped: true });
    deps.app.root.addChild(this.bombLight);

    const { input, hud } = deps;
    (['slot1', 'slot2', 'slot3', 'slot4', 'slot5'] as const).forEach((a, i) => input.onAction(a, () => this.requestSlot(i)));
    input.onAction('invprev', () => this.cycle(-1));
    input.onAction('invnext', () => this.cycle(1));
    input.onAction('lastweapon', () => this.requestSlot(this.prevSlot));
    input.onAction('drop', () => this.net?.send({ t: 'drop' }));
    input.onAction('ready', () => {
      const n = this.net, me = n?.roster.find((r) => r.id === n.id);
      if (n?.options?.cup && me?.host && n.match?.paused && n.match.pauseBy) { n.send({ t: 'chat', text: '/resume', team: false }); deps.audio.play('ui', null, 0.6); return; }
      if (!n?.options?.cup || !n.match?.waiting || !me || (me.spec && !me.host)) return;
      n.send(me.host ? { t: 'start' } : { t: 'ready', on: !me.ready });
      deps.audio.play('ui', null, 0.6);
    });
    input.onAction('inspect', () => deps.viewmodel.inspect(this.time));
    deps.viewmodel.onRack = (id) => { if (this.net) deps.audio.play(id === 'awp' ? 'bolt:awp' : WEAPONS[id].slot === 1 ? 'bolt:p' : 'bolt', null, 0.5, 0, 1.05); };
    input.onAction('flashlight', () => {
      if (!this.net?.alive) return;
      this.torch.enabled = !this.torch.enabled;
      deps.audio.play('zoom', null, 0.6);
    });
    this.torch.addComponent('light', {
      type: 'spot', color: new pc.Color(1, 0.96, 0.86), intensity: 2.6, range: 1100, innerConeAngle: 7, outerConeAngle: 17,
      castShadows: false, affectDynamic: true, affectLightmapped: true,
    });
    // Lights shine down their own Y axis.
    this.torch.setLocalEulerAngles(90, 0, 0);
    deps.camera.entity.addChild(this.torch);

    // ---- buying
    const shop = (f: () => void) => () => {
      if (!this.net?.alive) return;
      if (this.canBuy()) f(); else { hud.buy.show(false); hud.notice(this.time, 'You cannot buy anything now.', 'bad'); }
    };
    input.onAction('buy', shop(() => { hud.menu.close(); hud.buy.show(!hud.buy.open); }));
    input.onAction('buyequip', shop(() => { hud.menu.close(); hud.buy.equipment(); }));
    input.onAction('buyammo1', shop(() => hud.buy.ammo(0, 1)));
    input.onAction('buyammo2', shop(() => hud.buy.ammo(1, 1)));
    input.onAction('autobuy', shop(() => { hud.buy.auto(); hud.buy.show(false); }));
    input.onAction('rebuy', shop(() => { hud.buy.again(); hud.buy.show(false); }));
    hud.buy.onBuy = (id) => { this.net?.send({ t: 'buy', id }); deps.audio.play('buy', null, 0.5); };
    hud.buy.onSell = (id) => { this.net?.send({ t: 'sell', id }); deps.audio.play('deploy', null, 0.5); };
    hud.buy.onNote = (text, bad) => { if (!hud.buy.open) hud.notice(this.time, text, bad ? 'bad' : 'good'); if (bad) deps.audio.play('dryfire', null, 0.4); };

    // ---- radio and team menus
    (['radio1', 'radio2', 'radio3'] as const).forEach((a, m) => input.onAction(a, () => {
      if (!this.net?.alive) return;
      hud.buy.show(false);
      hud.menu.show(a, RADIO_MENUS[m].title, RADIO_MENUS[m].items.map((it, i) => [i + 1, it[0]] as const), (n) => this.net?.send({ t: 'radio', n: radioIndex(m, n - 1) }));
    }));
    input.onAction('chooseteam', () => this.teamMenu());
    input.onMenuKey = (code) => {
      const n = /^(?:Digit|Numpad)(\d)$/.exec(code);
      if (!n || !this.net || !(hud.buy.open || hud.menu.open)) return false;
      if (hud.buy.open) hud.buy.press(n[1]); else hud.menu.press(Number(n[1]));
      deps.audio.play('ui', null, 0.5);
      return true;
    };
  }

  /** Change the map. Only between matches, or before the first snapshot of one has been read. */
  setWorld(w: World): void {
    this.map = w.map;
    this.world = w.physics;
    this.sunAt = w.sunAt;
    this.grid = w.grid;
    const r = this.room3;
    r.x0 = r.z0 = r.y0 = Infinity; r.x1 = r.z1 = -Infinity;
    // Floors reach far down; everything else stands on them.
    for (const b of w.map.brushes) {
      if (b.max.y > 40 || b.min.y > -90) continue;
      r.x0 = Math.min(r.x0, b.min.x); r.x1 = Math.max(r.x1, b.max.x); r.z0 = Math.min(r.z0, b.min.z); r.z1 = Math.max(r.z1, b.max.z); r.y0 = Math.min(r.y0, b.max.y + 20);
    }
    this.d.hud.setMap(w.map);
    this.d.atmosphere.setTheme(themeOf(w.map), w.physics);
    { const look = themeOf(w.map); this.d.fx.setLight(look.sunColor, look.sunPower, look.ambient?.gain ?? 1, w); }
    this.d.fx.clear();
  }

  teamMenu(): void {
    if (!this.net) return;
    this.d.hud.buy.show(false);
    this.d.hud.menu.show('team', 'Select a team', [[1, 'Terrorist Force'], [2, 'Counter-Terrorist Force'], [5, 'Auto-select'], [6, 'Spectate']], (n) => this.chooseTeam(n === 1 ? 'T' : n === 2 ? 'CT' : n === 6 ? 'spec' : 'auto'));
  }

  /** Auto joins the side with fewer people on it, and stays put when they are even. */
  chooseTeam(want: JoinTeam): void {
    const n = this.net, mine = this.team();
    if (!n) return;
    let to: TeamId | 'spec';
    if (want === 'auto') {
      const count = (t: TeamId) => n.roster.filter((r) => r.team === t && !r.spec && !r.bot && r.id !== n.id).length;
      to = count('T') < count('CT') ? 'T' : count('CT') < count('T') ? 'CT' : mine || 'CT';
    } else to = want;
    if (to === (mine || 'spec')) this.d.hud.notice(this.time, mine ? `You are already on the ${TEAM_NAME[mine]} side.` : 'You are already spectating.');
    else n.send({ t: 'team', team: to });
  }

  /** Next or previous weapon that is there. */
  private cycle(dir: number): void {
    const a = this.net?.core.armory;
    if (!a) return;
    for (let k = 1; k <= 5; k++) { const s = (((a.active + dir * k) % 5) + 5) % 5; if (a.slots[s]) { this.requestSlot(s); return; } }
  }

  /**
   * Draw one of everything once, behind the loading screen, so that shaders
   * compile now and not as a freeze in the first firefight.
   */
  async warmUp(progress: (k: number) => void): Promise<void> {
    const { app, camera, characters, weapons, viewmodel, fx, atmosphere } = this.d;
    const frame = () => new Promise<void>((r) => { app.once('frameend', () => r()); });
    this.warm = false;
    // Changing the quality warms up again during a match: what the player sees there comes back afterwards.
    const smokes = fx.smokes.list();
    const { x: ox, y: oy, z: oz } = this.map.view!.pos;
    camera.update(ox, oy, oz, -4, 0);
    const temp: { destroy(): void }[] = [];
    (['T', 'CT'] as const).forEach((team, i) => {
      const c = new Character(characters, weapons, team);
      app.root.addChild(c.root);
      c.setWeapon(team === 'T' ? 'ak47' : 'm4a1');
      c.update(0.016, { x: ox - 24 + i * 50, y: oy - 64, z: oz - 160, yaw: 0, pitch: 0, vx: 0, vz: 0, ducked: false, onGround: true, busy: false, reloading: false });
      temp.push(c);
    });
    WEAPON_IDS.forEach((id, i) => {
      const w = weapons.create(id);
      w.root.setPosition(ox - 74 + i * 12, oy - 24, oz - 170);
      app.root.addChild(w.root);
      this.light(w, ox, oy, oz, 1);
      temp.push(w.root);
    });
    this.bombLight.light!.intensity = 1;
    this.torch.enabled = true;
    this.bombLight.setPosition(ox, oy - 34, oz - 160);
    const p = { x: ox, y: oy - 24, z: oz - 200 }, up = { x: 0, y: 1, z: 0 };
    fx.explosion(p, false); fx.smokes.add(p, 1); fx.flashbang(p); fx.tracer({ x: ox - 64, y: oy - 24, z: oz - 140 }, { x: ox - 64, y: oy - 24, z: oz - 340 });
    fx.impact({ x: ox, y: oy - 63.9, z: oz - 180 }, up, 'ground'); fx.blood(p, up, true, null, 0); fx.muzzle(p, up, 8);
    const lit = new Lit();
    lit.sun.fill(1);
    viewmodel.setHidden(false);
    // Draw the whole map, also what the camera does not see, so that nothing is prepared at first sight during play.
    const culled = (app.root.findComponents('render') as pc.RenderComponent[]).flatMap((c) => c.meshInstances).filter((m) => m?.cull);
    for (const m of culled) m.cull = false;
    for (let i = 0; i < WEAPON_IDS.length; i++) {
      viewmodel.setWeapon(WEAPON_IDS[i], i);
      viewmodel.setTeam(i % 2 ? 'T' : 'CT');
      viewmodel.update(0.016, i + 0.9, 0, 0, true, false);
      // After update, which puts a flash out that is older than a few frames.
      viewmodel.prime();
      atmosphere.update();
      fx.shadows.body(this.rods.fill(6), p, up, [0, 1, 0], 100, lit, 1);
      fx.update(0.016);
      progress(i / WEAPON_IDS.length);
      await frame();
    }
    // WebGPU compiles in the background: wait until the GPU has really drawn it all.
    const gpu = (app.graphicsDevice as unknown as { wgpu?: { queue: { onSubmittedWorkDone(): Promise<void> } } }).wgpu;
    await gpu?.queue.onSubmittedWorkDone();
    for (const m of culled) m.cull = true;
    for (const t of temp) t.destroy();
    this.bombLight.light!.intensity = 0;
    this.torch.enabled = false;
    fx.clear();
    // Take them off the screen as well: an offline match may stand still until the mouse is captured.
    fx.update(0);
    for (const s of smokes) fx.smokes.add(s.at, s.age);
    viewmodel.primed();
    viewmodel.setHidden(true);
    this.lastHeld = null;
    this.last = -1;
    this.warm = true;
  }

  // ---------------------------------------------------------------- session

  /** Join a match over `transport`. Resolves once the server lets us in. */
  start(transport: Transport, join: { name: string; team: JoinTeam; room?: string; create?: RoomOptions; mode?: 'bomb' | 'tdm'; map?: string; lobby?: string; key?: string }, room: Room | null, needMap: (id: MapId) => Promise<void>): Promise<void> {
    this.stop();
    return new Promise((resolve, reject) => {
      let joined = false;
      const link = (): NetClient => {
        const net = new NetClient(this.world, transport, room ? 3 : 6);
        net.adapt = !room;
        this.opening = net;
        net.onError = (m) => { if (!joined) { net.close(); reject(new Error(m)); } };
        transport.onClose = (r) => { if (joined) { const cup = net.options?.cup ? net.room : ''; this.stop(); this.onDisconnect?.(r, cup); } else reject(new Error('The server closed the connection.')); };
        // Another map or game type: everything on screen goes, and a new client reads on from here.
        net.onMoved = (first) => { this.clear(); link(); transport.onData?.(first); };
        net.onWelcome = () => {
          const id = mapId(net.options?.map);
          if (id === this.map.name) { enter(); return; }
          // Another map than the one on screen: load it first, and keep what the server sends meanwhile.
          net.hold();
          needMap(id).then(() => { if (this.opening !== net) return; net.setWorld(this.world); enter(); net.release(); }, (e: unknown) => { net.close(); if (joined) this.onDisconnect?.('Could not load the map', ''); reject(e instanceof Error ? e : new Error(String(e))); });
        };
        const enter = () => {
          joined = true;
          this.opening = null;
          this.net = net;
          this.room = room;
          this.toldTeam = '';
          this.deathAt = this.time - DEATH_VIEW;
          this.wasAlive = false;
          this.watching = this.shown = -1;
          this.view = 'eye';
          this.killer = '';
          const h = this.map.hotspots?.[0];
          if (h) { this.freeAt.x = h.x; this.freeAt.y = h.y + 220; this.freeAt.z = h.z; }
          this.d.hud.reset();
          this.d.hud.setVisible(true);
          for (const s of net.smokes) this.d.fx.smokes.add(s.pos, Math.max(0, net.time - s.from));
          resolve();
        };
        net.onSpawn = (yaw) => this.spawned(yaw);
        net.onEvent = (e) => this.handle(e);
        net.onChat = (m) => {
          const r = net.roster.find((q) => q.id === m.id);
          this.d.hud.chat(m.from, r?.team ?? '', m.text, m.team !== '', !r ? '' : r.spec ? '*SPEC* ' : !r.alive && !net.match?.waiting ? '*DEAD* ' : '');
        };
        net.onVote = (text) => {
          const menu = this.d.hud.menu;
          if (!text) { if (menu.open === 'vote') menu.close(); return; }
          if (!menu.open) menu.show('vote', text, [[1, 'Yes'], [2, 'No']], (n) => net.send({ t: 'chat', text: n === 1 ? '/yes' : '/no', team: false }));
        };
        net.onRadio = (m) => {
          const text = RADIO[m.n];
          if (!text) return;
          this.d.hud.radio(m.from, net.roster.find((r) => r.id === m.id)?.team ?? '', text);
          this.d.audio.radio(text);
        };
        return net;
      };
      link().send({ t: 'join', v: PROTOCOL, ...join });
    });
  }

  /** Connected, but its map is still loading. */
  private opening: NetClient | null = null;

  stop(): void {
    this.net?.close();
    this.opening?.close();
    this.opening = null;
    this.clear();
  }

  /** Everything that belongs to a match, off the screen. */
  private clear(): void {
    this.net = null;
    this.room = null;
    for (const r of this.remotes.values()) r.char.destroy();
    this.remotes.clear();
    for (const m of [this.items, this.nades]) { for (const w of m.values()) w.root.destroy(); m.clear(); }
    this.bombModel?.root.destroy();
    this.bombModel = null;
    this.bombLight.light!.intensity = 0;
    this.torch.enabled = false;
    this.d.input.pointer = null;
    this.d.fx.clear();
    this.d.hud.setVisible(false);
    this.d.viewmodel.setHidden(true);
    this.zoom = -1;
    this.d.camera.setFov(this.settings.fov);
  }

  /** How much decoration is left out, 0 to 2: particles, rain, voices, the pace of the radar and of far soldiers. */
  private detail = 0;
  private radarTurn = false;
  setDetail(n: number): void {
    this.detail = n;
    this.d.fx.detail = this.d.atmosphere.weather.share = [1, 0.6, 0.35][n];
    this.d.audio.light = n > 0;
  }
  /** Nobody minds a longer frame now: dead, or waiting for the round. */
  get calm(): boolean { return !this.net?.alive || this.net.match?.phase === 'freeze'; }

  setSettings(s: Readonly<Settings>): void { this.settings = s; this.zoom = -1; }

  private spawned(yaw: number): void {
    const { input, fx, hud } = this.d, n = this.net!;
    input.yaw = yaw;
    input.pitch = 0;
    this.smoothY = n.core.move.pos.y;
    this.watching = -1;
    this.shake = 0;
    this.lastHeld = null;
    this.prevSlot = n.core.armory.slots[1] ? 1 : 2;
    hud.setBlind(0);
    if (n.match?.phase === 'freeze') fx.clear();
    hud.buy.newRound();
  }

  private canBuy(): boolean {
    const n = this.net, m = n?.match;
    return !!n && !!m && n.alive && (m.waiting || m.mode === 'tdm' ? m.phase === 'live' : m.phase === 'freeze' || (m.phase === 'live' && n.time < m.buyUntil));
  }

  private requestSlot(s: number): void {
    const a = this.net?.core.armory;
    if (!a || !a.slots[s]) return;
    if (s !== a.active) this.prevSlot = a.active;
    this.wantSlot = s;
  }

  // ---------------------------------------------------------------- frame

  frame(nowMs: number, active: boolean): void {
    if (this.last < 0) this.last = nowMs;
    this.fpsFrames++;
    if (nowMs - this.fpsAt >= 500) { this.fps = Math.round((this.fpsFrames * 1000) / (nowMs - this.fpsAt)); this.fpsFrames = 0; this.fpsAt = nowMs; }
    const dt = Math.min(0.25, (nowMs - this.last) / 1000);
    this.last = nowMs;
    this.time += dt;
    const n = this.net;
    if (!n) { if (this.warm) this.attract(dt); return; }
    const { input } = this.d;
    if (input.wheel && active && this.time > this.wheelAt) {
      this.cycle(Math.sign(input.wheel));
      this.wheelAt = this.time + 0.1;
    }
    input.wheel = 0;
    if (active) input.turn(dt);
    // Offline, the menu pauses the match.
    const run = !this.room || active;
    if (run) {
      this.acc += dt;
      while (this.acc >= TICK_DT) { this.acc -= TICK_DT; this.tick(active); if (this.net !== n) return; }
      n.frame(dt);
    }
    if (this.net === n && n.snap && n.match) this.present(run ? dt : 0, this.acc / TICK_DT);
  }

  private tick(active: boolean): void {
    const n = this.net!, c = this.cmd, { input, hud, viewmodel, audio } = this.d;
    this.ticks++;
    c.yaw = input.yaw;
    c.pitch = input.pitch;
    const axes = { forward: 0, side: 0 };
    let b = input.consumeButtons();
    if (active) input.axes(axes); else b = 0;
    if (hud.buy.open) b &= ~(Btn.ATTACK | Btn.ATTACK2);
    if (!n.alive && this.time - this.deathAt > DEATH_VIEW) {
      const down = b & ~c.buttons;
      if (down & Btn.ATTACK) this.nextWatch(1);
      if (down & Btn.ATTACK2) this.nextWatch(-1);
      if (down & Btn.JUMP) this.nextView();
    }
    c.buttons = b;
    c.forward = axes.forward;
    c.side = axes.side;
    c.slot = this.wantSlot;
    this.wantSlot = -1;
    const a = n.core.armory;
    this.punch = [a.punchPitch, a.punchYaw, 0, 0];
    n.tick(c, this.events);
    this.punch[2] = n.core.armory.punchPitch;
    this.punch[3] = n.core.armory.punchYaw;
    for (const e of this.events) this.predicted(e);
    if (n.alive) {
      const m = n.core.move, sp = Math.hypot(m.vel.x, m.vel.z);
      if (m.landSpeed > 250) { audio.play(`step:${stepOf(this.under(m.pos))}`, null, 0.6, 0, 0.8); viewmodel.land(this.time, m.landSpeed); }
      if (m.onGround && !m.ducked && sp > RUN_SPEED && (this.stepAcc += sp * TICK_DT) > STEP_DIST) { this.stepAcc = 0; audio.play(`step:${stepOf(this.under(m.pos))}`, null, 0.32); }
    }
    this.room?.tick();
  }

  /** Weapon events of the local player, straight from prediction. */
  private predicted(e: WeaponEvent): void {
    const { audio, viewmodel, fx, camera } = this.d, n = this.net!;
    switch (e.type) {
      case 'fire': {
        audio.play(`fire:${e.weapon}`, null, 0.8);
        viewmodel.onFire(this.time);
        const m = n.core.move, eye = vec3(m.pos.x, m.pos.y + m.eyeHeight, m.pos.z), def = WEAPONS[e.weapon];
        // The empty case lands a moment later.
        const ground = surfaceOf(this.under(m.pos)) === 'soft' ? 'shell:soft' : 'shell:hard';
        audio.play(ground, null, 0.1, (e.weapon === 'awp' ? 0.95 : 0.42) + Math.random() * 0.08);
        // Dry clicks warn that the magazine is nearly empty.
        const left = n.core.armory.slots[n.core.armory.active]?.clip ?? 99;
        if (left < 6 && e.weapon !== 'awp') audio.play('dryfire', null, 0.55 - left * 0.06, 0.03, 1.15);
        if (n.core.armory.shotsFired > 4) this.hotUntil = this.time + 0.9;
        for (const d of e.dirs) {
          let stop = def.range;
          for (const r of this.remotes.values()) {
            if (!(r.view.flags & PF.ALIVE) || r.char.team === this.team()) continue;
            const h = rayVsBody(eye, d, stop, r.view, r.view.yaw, (r.view.flags & PF.DUCKED) !== 0, { t: 0, group: 'chest' });
            if (h) stop = h.t;
          }
          const end = traceImpacts(this.world, eye, d, def.range, def.penetration, stop, this.impacts);
          for (const i of this.impacts) this.strike(i, 0.45);
          const from = viewmodel.muzzleAt(this.v), r = camera.entity.right;
          if (this.shotCount++ % 2 === 0) fx.tracer(from, end);
          if (!n.core.armory.zoom) fx.muzzle(from, d, 2, false);
          if (e.weapon !== 'awp') fx.casing({ x: eye.x + r.x * 12, y: eye.y - 14, z: eye.z + r.z * 12 }, r);
        }
        break;
      }
      case 'melee': audio.play('fire:knife', null, 0.7); viewmodel.onMelee(this.time, e.stab); this.meleeWall(e.dir, e.range + 14); break;
      case 'reload': viewmodel.onReload(this.time, e.duration); this.reloadSound(e.weapon, e.duration, null, 0.6); break;
      case 'dryfire': audio.play('dryfire', null, 0.8); break;
      case 'zoom': audio.play('zoom', null, 0.5); break;
      case 'deploy': audio.play('deploy', null, 0.45); break;
      case 'pin': audio.play('pin', null, 0.7); viewmodel.onPin(this.time); this.pinned = true; break;
      case 'throw': audio.play('fire:knife', null, 0.6); viewmodel.onThrow(this.time); this.pinned = false; break;
    }
  }

  /** Scratch and clang when the blade meets a wall. The server leaves our own out, and tells us about bodies. */
  private meleeWall(d: Vec3, range: number): void {
    const m = this.net!.core.move, eye = vec3(m.pos.x, m.pos.y + m.eyeHeight, m.pos.z), z = vec3(), tr = this.tr;
    this.world.trace(eye, vec3(eye.x + d.x * range, eye.y + d.y * range, eye.z + d.z * range), z, z, tr);
    if (tr.fraction >= 1 || tr.startSolid) return;
    for (const r of this.remotes.values()) {
      if (!(r.view.flags & PF.ALIVE) || r.char.team === this.team()) continue;
      if (rayVsBody(eye, d, tr.fraction * range + 8, r.view, r.view.yaw, (r.view.flags & PF.DUCKED) !== 0, { t: 0, group: 'chest' })) return;
    }
    this.d.fx.impact({ ...tr.endPos }, { ...tr.normal }, 'knife');
    this.d.audio.play('knife:hit', null, 0.45, 0.05);
    this.d.viewmodel.onMeleeHit();
  }

  private reloadSound(w: WeaponId, d: number, pos: Vec3 | null, v: number): void {
    const a = this.d.audio;
    const kind = WEAPONS[w].slot === 1 ? ':p' : '';
    a.play(`magout${kind}`, pos, v, d * 0.2); a.play(`magin${kind}`, pos, v, d * 0.52);
    if (w !== 'awp') a.play(`bolt${kind}`, pos, v, d * 0.68);
  }

  // ---------------------------------------------------------------- events from the server

  private name(id: number): string { return this.net!.roster.find((r) => r.id === id)?.name ?? 'Unknown'; }
  private teamOf(id: number): TeamId | '' { return this.net!.roster.find((r) => r.id === id)?.team ?? ''; }
  /** My side; empty when only watching. */
  private team(): TeamId | '' { const r = this.net!.roster.find((q) => q.id === this.net!.id); return r && !r.spec ? r.team : ''; }

  private handle(e: GameEvent): void {
    const { audio, fx, hud } = this.d, n = this.net ?? null;
    if (!n) return;
    const me = n.id, now = this.time;
    switch (e.type) {
      case 'shot': {
        const r = this.remotes.get(e.shooter);
        if (!r) return;
        r.char.onFire();
        r.seenUntil = now + 1.5;
        const at = r.char.muzzle(this.v), len = Math.hypot(e.end.x - at.x, e.end.y - at.y, e.end.z - at.z) || 1;
        if (e.shooter === this.shown) this.d.viewmodel.onFire(now);
        else fx.muzzle(at, { x: (e.end.x - at.x) / len, y: (e.end.y - at.y) / len, z: (e.end.z - at.z) / len }, WEAPONS[e.weapon].slot === 1 ? 5 : e.weapon === 'awp' ? 12 : 8);
        fx.tracer(at, e.end);
        { const c = this.d.camera.entity.getPosition(), away = Math.hypot(at.x - c.x, at.y - c.y, at.z - c.z); audio.shot(e.weapon, at, away, 1.5); if (away < 700 && e.shooter !== this.shown) fx.casing({ x: at.x - (e.end.x - at.x) / len * 18, y: at.y, z: at.z - (e.end.z - at.z) / len * 18 }, { x: -(e.end.z - at.z) / len, y: 0, z: (e.end.x - at.x) / len }); }
        this.whizz(at, e.end);
        break;
      }
      case 'impact': if (e.material === 'knife') { fx.impact(e.pos, e.normal, e.material); audio.play('knife:hit', e.pos, 0.4); } else this.strike(e, 0.5); break;
      case 'melee': audio.play('fire:knife', this.remotes.get(e.player)?.view ?? null, 0.8); this.remotes.get(e.player)?.char.onMelee(e.stab); if (e.player === this.shown) this.d.viewmodel.onMelee(now, e.stab); break;
      case 'reload': { if (e.player === this.shown) this.d.viewmodel.onReload(now, e.duration); const r = this.remotes.get(e.player), v = r?.view; r?.char.onReload(e.duration); if (v) this.reloadSound(e.weapon, e.duration, { x: v.x, y: v.y + 45, z: v.z }, 0.8); break; }
      case 'throw': this.remotes.get(e.player)?.char.onThrow(); if (e.player === this.shown) this.d.viewmodel.onThrow(now); break;
      case 'damage': {
        if (e.victim === me) {
          const p = n.core.move.pos, a = this.remotes.get(e.attacker)?.view, src = a ? { x: a.x, z: a.z } : { x: p.x - e.dir.x, z: p.z - e.dir.z };
          const yaw = (Math.atan2(-(src.x - p.x), -(src.z - p.z)) * 180) / Math.PI;
          if (e.weapon !== 'fall') hud.hurt(now, this.d.input.yaw - yaw, e.amount);
          this.shake = Math.max(this.shake, Math.min(1.2, e.amount / 40));
          audio.play(e.group === 'head' ? 'headshot' : 'flesh', null, 0.9);
          return;
        }
        const v = this.remotes.get(e.victim), floor = v ? v.view.y : e.pos.y - 40;
        v?.char.onHit(e.dir, e.amount, e.group === 'head');
        // Spray the wall behind if there is one close by.
        const far = vec3(e.pos.x + e.dir.x * 110, e.pos.y + e.dir.y * 110, e.pos.z + e.dir.z * 110), z = vec3();
        this.world.trace(vec3(e.pos.x, e.pos.y, e.pos.z), far, z, z, this.tr);
        const wall = this.tr.fraction < 1 && !this.tr.startSolid ? { pos: { ...this.tr.endPos }, normal: { ...this.tr.normal } } : null;
        if (e.weapon !== 'he' && e.weapon !== 'c4') fx.blood(e.pos, e.dir, e.group === 'head', wall, this.floor(e.pos.x, floor + 20, e.pos.z));
        if (e.weapon === 'knife' && e.attacker === (this.shown >= 0 ? this.shown : me)) this.d.viewmodel.onMeleeHit();
        if (e.attacker === me) { hud.hitmark(now, false, e.group === 'head'); audio.play(e.group === 'head' ? 'hit:head' : 'hit', null, 0.5); }
        audio.play(e.group === 'head' ? 'headshot' : 'flesh', e.pos, e.group === 'head' ? 1.1 : 0.7);
        break;
      }
      case 'kill': {
        const kt = this.teamOf(e.killer), vt = this.teamOf(e.victim);
        hud.feed(this.name(e.killer), this.name(e.victim), e.assist >= 0 ? this.name(e.assist) : '', e.weapon, kt, vt, { head: e.headshot, wall: e.wall, blind: e.blind, me: e.killer === me || e.victim === me || e.assist === me });
        if (e.victim === me) {
          this.killer = e.killer === me ? '' : `Killed by ${this.name(e.killer)} with ${e.weapon === 'fall' ? 'gravity' : WEAPONS[e.weapon].name}`;
          this.watching = e.killer === me ? -1 : e.killer;
        } else {
          const r = this.remotes.get(e.victim);
          if (r) this.drop(r, { dir: e.dir, power: PUSH[e.weapon] ?? 170, head: e.headshot });
          if (e.killer === me) { hud.hitmark(now, true, e.headshot); audio.play('killed', null, 0.65); }
        }
        break;
      }
      case 'bounce': audio.play('bounce', e.pos, 0.8); break;
      case 'explode': {
        audio.play(`explode:${e.kind}`, e.pos, e.kind === 'c4' ? 5 : e.kind === 'smoke' ? 0.8 : 2.2);
        const p = n.core.move.pos, d = Math.hypot(p.x - e.pos.x, p.y - e.pos.y, p.z - e.pos.z);
        if (e.kind === 'he') { fx.explosion(e.pos, false); this.shake = Math.max(this.shake, 3.2 * Math.max(0, 1 - d / 900)); if (d < 260 && n.alive) audio.deafen(1.6); }
        else if (e.kind === 'c4') { fx.explosion(e.pos, true); this.shake = Math.max(this.shake, 7 * Math.max(0.15, 1 - d / 3500)); if (d < 1500) audio.deafen(3); }
        else if (e.kind === 'flash') fx.flashbang(e.pos);
        else fx.smokes.add(e.pos);
        break;
      }
      case 'blind': if (e.player === me) { audio.play('ring', null, Math.min(0.9, e.dur / 4)); audio.deafen(e.dur * 0.8); } break;
      case 'pickup': if (e.player === me) audio.play('deploy', null, 0.6); break;
      case 'bomb': this.bombEvent(e.what, e.player); break;
      case 'round': this.roundEvent(e.what, e.winner); break;
      case 'spawn': break;
    }
  }

  /** Bullet meets a wall: mark, dust and sound, and now and then it glances off. */
  private strike(i: { pos: Vec3; normal: Vec3; material: string }, volume: number): void {
    const kind = surfaceOf(i.material);
    this.d.fx.impact(i.pos, i.normal, i.material, this.sunAt(i.pos.x + i.normal.x * 4, i.pos.y + i.normal.y * 4, i.pos.z + i.normal.z * 4));
    this.d.audio.play(`impact:${kind}`, i.pos, volume);
    if ((kind === 'metal' || kind === 'hard') && Math.random() < 0.14) this.d.audio.play('ricochet', i.pos, volume * 0.7, 0.01, 0.85 + Math.random() * 0.4);
  }

  /** Near-miss crack when a bullet passes the head. */
  private whizz(a: Vec3, b: Vec3): void {
    const c = this.d.camera.entity.getPosition(), dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, l = dx * dx + dy * dy + dz * dz || 1;
    const t = ((c.x - a.x) * dx + (c.y - a.y) * dy + (c.z - a.z) * dz) / l;
    if (t < 0.1 || t > 1) return;
    const p = { x: a.x + dx * t, y: a.y + dy * t, z: a.z + dz * t };
    if (Math.hypot(p.x - c.x, p.y - c.y, p.z - c.z) < 70) this.d.audio.play('flyby', p, 1.2);
  }

  private bombEvent(what: string, player: number): void {
    const { hud, audio } = this.d, n = this.net!, now = this.time, mine = this.team();
    if (what === 'planted') { hud.announce(now, 'The bomb has been planted', `Site ${n.match?.bomb.site || '?'} · ${RULES.bombTimer} seconds`, 'T', 3.5); audio.play('planted', null, 0.6); }
    else if (what === 'defused') audio.play('sting:win', null, 0.3);
    else if (what === 'dropped' && mine === 'T') hud.chat('', '', `${this.name(player)} dropped the bomb`, true);
    else if (what === 'picked' && mine === 'T') hud.chat('', '', `${this.name(player)} has the bomb`, true);
    else if ((what === 'planting' || what === 'defusing') && player !== n.id) { const v = this.remotes.get(player)?.view; if (v) for (let i = 0; i < 5; i++) audio.play('key', v, 0.6, i * 0.32); }
    else if (what === 'planting' || what === 'defusing') for (let i = 0; i < 5; i++) audio.play('key', null, 0.35, i * 0.32);
  }

  private roundEvent(what: string, winner: TeamId | ''): void {
    const { hud, audio } = this.d, n = this.net!, m = n.match, now = this.time, mine = this.team();
    if (what === 'live') { hud.announce(now, 'Go', mine === 'T' ? 'Plant the bomb at A or B' : 'Defend the bomb sites', mine, 2); audio.play('sting:start', null, 0.3); }
    else if (what === 'half') hud.announce(now, 'Half time', 'Teams switch sides', '', 5);
    else if (what === 'overtime') hud.announce(now, 'Overtime', 'Sides switch every round. Two rounds ahead wins', '', 5);
    else if (what === 'end') {
      // The match message with the reason follows this event.
      setTimeout(() => {
        const r = this.net?.match?.reason;
        const why = r === 'bomb' ? 'The bomb exploded' : r === 'defuse' ? 'The bomb was defused' : r === 'time' ? 'Time ran out' : 'Enemy team eliminated';
        hud.announce(this.time, winner === 'T' ? 'Terrorists Win!' : 'Counter-Terrorists Win!', `${why}${this.net?.match?.mvp ? ` · MVP ${this.net.match.mvp}` : ''}`, winner, 5);
      }, 60);
      audio.play(winner === mine || !mine ? 'sting:win' : 'sting:lose', null, 0.35);
    } else if (what === 'over') { hud.announce(now, winner === '' ? 'Draw' : !mine ? `${TEAM_NAME[winner as TeamId]}s win the match` : winner === mine ? 'Victory' : 'Defeat', m ? `${m.scoreT} to ${m.scoreCT} · ${n.options?.cup ? 'warm-up' : 'next match'} in ${RULES.matchEnd} seconds` : '', winner, 10); audio.play(winner === mine || !mine ? 'sting:win' : 'sting:lose', null, 0.5); }
  }

  // ---------------------------------------------------------------- presentation

  private present(dt: number, alpha: number): void {
    const n = this.net!, m = n.match!, s = n.snap!, { hud, camera, viewmodel, fx, audio, input, atmosphere } = this.d;
    const c = n.core, mv = c.move, a = c.armory, alive = n.alive, t = n.time;
    const extra = m.mode === 'tdm' && m.phase === 'live' && !m.waiting && t >= m.endsAt;
    if (extra && !this.extra) hud.announce(this.time, 'Next kill wins', 'Level when the time ran out', '', 4);
    this.extra = extra;
    if (this.paused && !m.paused && m.phase === 'freeze') { hud.announce(this.time, 'Match goes on', `The round starts in ${RULES.freeze} seconds`, '', 3.5); audio.play('ui', null, 0.6); }
    this.paused = m.paused;
    if (this.wasAlive && !alive) { this.deathAt = this.time; hud.buy.show(false); hud.menu.close(); this.torch.enabled = false; }
    this.wasAlive = alive;

    // ---- eye
    let x = n.prevPos.x + (mv.pos.x - n.prevPos.x) * alpha + n.error.x, y = n.prevPos.y + (mv.pos.y - n.prevPos.y) * alpha + n.error.y;
    let z = n.prevPos.z + (mv.pos.z - n.prevPos.z) * alpha + n.error.z;
    if (alive && mv.onGround && y > this.smoothY) { this.smoothY = Math.max(y - 18, Math.min(y, this.smoothY + dt * 170)); y = this.smoothY; } else this.smoothY = y;
    y += n.prevEye + (mv.eyeHeight - n.prevEye) * alpha;
    let pitch = input.pitch, yaw = input.yaw;

    const spot = alive ? null : this.watchTarget(), dying = this.time - this.deathAt < DEATH_VIEW, view = this.viewNow(spot);
    // Seeing through someone's eyes: their gun in our hands, their body out of the way.
    const eyes = !alive && !dying && spot && view === 'eye' ? spot : null;
    if ((eyes?.view.id ?? -1) !== this.shown) {
      this.shown = eyes?.view.id ?? -1;
      this.lastHeld = null;
      if (eyes) { this.specAim.pitch = eyes.view.pitch; this.specAim.yaw = eyes.view.yaw; this.specAim.eye = 64; }
    }
    this.presentRemotes(dt);
    if (alive) {
      pitch += this.punch[0] + (this.punch[2] - this.punch[0]) * alpha;
      yaw += this.punch[1] + (this.punch[3] - this.punch[1]) * alpha;
    } else if (dying) {
      const k = Math.min(1, (this.time - this.deathAt) / 0.5);
      y -= (y - this.floor(x, s.self.move.pos.y + 10, z) - 9) * k;
      if (spot && !spot.char.dead) { const dx = spot.view.x - x, dz = spot.view.z - z; yaw = (Math.atan2(-dx, -dz) * 180) / Math.PI; pitch = (Math.atan2(spot.view.y + 50 - y, Math.hypot(dx, dz)) * 180) / Math.PI; input.yaw = yaw; input.pitch = pitch; }
      this.freeAt.x = x; this.freeAt.y = y + 60; this.freeAt.z = z;
    } else if (eyes) {
      // Angles arrive in steps of about a degree: smooth them.
      const v = eyes.view, q = this.specAim, k = 1 - Math.exp(-dt * 22);
      q.yaw += ((((v.yaw - q.yaw + 540) % 360) + 360) % 360 - 180) * k;
      q.pitch += (v.pitch - q.pitch) * k;
      q.eye += ((v.flags & PF.DUCKED ? 46 : 64) - q.eye) * (1 - Math.exp(-dt * 14));
      x = v.x; y = v.y + q.eye; z = v.z; yaw = q.yaw; pitch = q.pitch;
      // Leaving this view starts from where it looked.
      input.yaw = (yaw + 360) % 360; input.pitch = pitch;
      this.freeAt.x = x; this.freeAt.y = y; this.freeAt.z = z;
    } else if (spot && view === 'chase') {
      const v = spot.view, yr = (yaw * Math.PI) / 180, pr = (pitch * Math.PI) / 180, o = vec3(v.x, v.y + 66, v.z), box = vec3(6, 6, 6), nb = vec3(-6, -6, -6);
      this.world.trace(o, vec3(o.x + Math.sin(yr) * Math.cos(pr) * 110, o.y - Math.sin(pr) * 110, o.z + Math.cos(yr) * Math.cos(pr) * 110), nb, box, this.tr);
      x = this.tr.endPos.x; y = this.tr.endPos.y; z = this.tr.endPos.z;
      this.freeAt.x = x; this.freeAt.y = y; this.freeAt.z = z;
    } else {
      const ax = { forward: 0, side: 0 }, f = this.freeAt, B = this.room3, yr = (yaw * Math.PI) / 180, pr = (pitch * Math.PI) / 180, v = dt * (input.isHeld('walk') ? 220 : 620);
      input.axes(ax);
      f.x = Math.max(B.x0 + 8, Math.min(B.x1 - 8, f.x + (-Math.sin(yr) * Math.cos(pr) * ax.forward + Math.cos(yr) * ax.side) * v));
      f.z = Math.max(B.z0 + 8, Math.min(B.z1 - 8, f.z + (-Math.cos(yr) * Math.cos(pr) * ax.forward - Math.sin(yr) * ax.side) * v));
      f.y = Math.max(B.y0, Math.min(900, f.y + Math.sin(pr) * ax.forward * v));
      x = f.x; y = f.y; z = f.z;
    }
    this.shake *= Math.exp(-dt * 7);
    // Waves instead of dice: a blast sways the view and never makes it flicker.
    const sh = this.shake * 0.5, T = this.time;
    camera.update(x, y, z, pitch + sh * (Math.sin(T * 61) * 0.6 + Math.sin(T * 37 + 1) * 0.4), yaw + sh * (Math.sin(T * 53 + 2) * 0.6 + Math.sin(T * 29) * 0.4));
    const yr = (yaw * Math.PI) / 180, pr = (pitch * Math.PI) / 180;
    audio.setListener(x, y, z, -Math.sin(yr) * Math.cos(pr), Math.sin(pr), -Math.cos(yr) * Math.cos(pr));

    // ---- scope
    const zoom = alive ? a.zoom : 0;
    if (zoom !== this.zoom) {
      this.zoom = zoom;
      const awp = WEAPONS.awp.model, fov = zoom && awp.kind === 'sniper' ? awp.zoomFov[zoom - 1] : this.settings.fov;
      camera.entity.camera!.fov = verticalFovFromCs(fov);
      input.sensMul = zoom ? (fov / 90) * 1.2 : 1;
      hud.setScope(zoom > 0);
    }

    // ---- weapon in hand
    const held = a.slots[a.active]!, busy = (s.self.flags & PF.BUSY) !== 0;
    if (alive) {
      viewmodel.setTeam(this.team() || 'T');
      if (held.id !== this.lastHeld) { viewmodel.setWeapon(held.id, this.time); this.lastHeld = held.id; this.pinned = false; }
      if (this.pinned && !a.primed) { this.pinned = false; viewmodel.redeploy(this.time); }
      if (a.reloadEnd === 0) viewmodel.cancelReload();
    } else if (eyes) {
      viewmodel.setTeam(eyes.char.team);
      if (eyes.view.weapon !== this.lastHeld) { viewmodel.setWeapon(eyes.view.weapon, this.time); this.lastHeld = eyes.view.weapon; }
      if (!(eyes.view.flags & PF.RELOAD)) viewmodel.cancelReload();
    }
    viewmodel.empty = alive && a.active < 2 && held.clip === 0;
    if (alive && zoom === 0 && this.time < this.hotUntil && this.time > this.wispAt) { this.wispAt = this.time + 0.05; fx.barrel(viewmodel.muzzleAt(this.v)); }
    viewmodel.setHidden(!(alive || eyes) || zoom > 0);
    viewmodel.look(((yaw - this.viewYaw + 540) % 360) - 180, pitch - this.viewPitch, dt);
    this.viewYaw = yaw;
    this.viewPitch = pitch;
    if (!mv.onGround) { this.airborne = true; this.fall = Math.max(this.fall, -mv.vel.y); } else if (this.airborne) { this.airborne = false; this.fall = 0; }
    const vx = eyes ? eyes.view.vx : mv.vel.x, vz = eyes ? eyes.view.vz : mv.vel.z;
    const speed = Math.hypot(vx, vz), side = (vx * Math.cos(yr) - vz * Math.sin(yr)) / 250;
    viewmodel.update(dt, this.time, speed, side, eyes ? (eyes.view.flags & PF.GROUND) !== 0 : mv.onGround, eyes ? (eyes.view.flags & PF.BUSY) !== 0 : busy);
    viewmodel.setLight(this.grid, x, y, z, this.sunAt(x, y, z), 1 - Math.exp(-dt * 10));

    // ---- world
    atmosphere.update();
    this.presentObjects(dt, t);
    fx.update(dt);

    // ---- HUD
    // The roster can arrive after the first spawn, so this waits here for the team to be known.
    const mine = this.team();
    if (alive && mine && mine !== this.toldTeam) {
      this.toldTeam = mine;
      hud.announce(this.time, `You are a ${TEAM_NAME[mine]}`, 'Green arrows mark your team. Enemies have a red outline.', mine, 4.5);
    }
    this.time > this.radarAt && this.scan(x, y, z);
    this.markTeam(x, y, z, eyes?.view.id ?? -1);
    // Text needs no more than 20 updates a second; building it costs more than drawing it.
    const board = input.isHeld('scoreboard') || m.phase === 'over', words = this.time > this.wordsAt || board !== this.board;
    if (words) { this.wordsAt = this.time + 0.05; this.board = board; }
    const w = dying ? null : spot, known = w && (!this.team() || w.char.team === this.team());
    if (words) hud.setSpectate(alive || dying ? null : {
      name: view !== 'free' && w ? this.name(w.view.id) : '', team: w?.char.team ?? '', health: known ? w.view.health : undefined,
      weapon: w ? WEAPONS[w.view.weapon].name : '', view: VIEW_NAME[view], place: w && this.siteAt(w.view) ? `Site ${this.siteAt(w.view)}` : '',
    }, !alive);
    hud.setVitals(s.self.health, s.self.armor, (s.self.flags & PF.HELMET) !== 0, s.self.money, m.mode === 'bomb');
    hud.setWeapons(this.time, a);
    hud.setSpeed(speed);
    hud.setCrosshair(eyes ? eyes.view.weapon !== 'awp' : alive && zoom === 0 && held.id !== 'awp');
    hud.setSpread(eyes ? 3 : this.spreadPx());
    hud.setBlind(alive ? Math.max(0, Math.min(1, (s.self.blindUntil - t) / 1.7)) : 0);
    const site = this.siteAt(mv.pos);
    if (words) {
      hud.setMatch(m, t, n.roster, n.id);
      if (n.options?.cup) hud.setCup(m, t, n.roster, n.id, n.room); else hud.setWaiting(m.waiting, this.room ? '' : n.room);
      hud.setPlace(site ? `Bomb site ${site}` : '');
      hud.setHint(this.hint(alive, site, mv.pos, t));
      hud.setNet(`${this.fps} fps   ${this.room ? 'offline' : `ping ${Math.round(n.rtt)}   ${n.room}`}`);
      hud.showBoard(board, n.roster, n.id, this.room ? 'Sandline' : `Sandline ${n.room}`, m);
    }
    if (busy) { const plant = a.active === 4, len = plant ? RULES.plantTime : s.self.flags & PF.KIT ? RULES.defuseTimeKit : RULES.defuseTime; hud.setProgress(plant ? 'Planting' : s.self.flags & PF.KIT ? 'Defusing with kit' : 'Defusing', (t - s.self.actionStart) / len); } else hud.setProgress('', 0);
    if (hud.buy.open && !this.canBuy()) hud.buy.show(false);
    hud.buy.update({ money: s.self.money, team: this.team() || 'T', free: m.mode === 'tdm', armory: a, armor: s.self.armor, helmet: (s.self.flags & PF.HELMET) !== 0, kit: (s.self.flags & PF.KIT) !== 0,
      left: m.waiting || m.mode === 'tdm' ? Infinity : m.buyUntil - t });
    // The pointer stays locked, so the menu gets a cursor of its own.
    hud.setCursor(hud.buy.open && input.locked);
    input.pointer = hud.buy.open ? hud.pointer : null;
    if (!this.detail || (this.radarTurn = !this.radarTurn)) hud.drawRadar(x, z, yaw, this.dots);
    hud.update(this.time);
  }

  private hint(alive: boolean, site: string, p: Vec3, t: number): string {
    const n = this.net!, m = n.match!, b = m.bomb;
    if (!alive) {
      if (!this.team()) return 'You are spectating. Press M to join a team.';
      return (this.killer || 'You are dead') + (m.mode === 'tdm' || m.waiting ? `\nBack in ${Math.max(0, n.snap!.self.respawnAt - t).toFixed(1)}` : '\nYou return next round');
    }
    if (n.snap!.self.flags & PF.BUSY) return '';
    if (n.core.armory.slots[4] && site && m.phase === 'live' && !m.waiting) return 'Hold E to plant the bomb';
    if (this.team() === 'CT' && b.state === 'planted' && Math.hypot(b.x - p.x, b.z - p.z) < RULES.defuseRange) return 'Hold E to defuse';
    for (const i of m.items) if (Math.hypot(i.x - p.x, i.z - p.z) < 60 && Math.abs(i.y - p.y) < 50) return `Press E to take ${WEAPONS[i.weapon].name}`;
    if (m.phase === 'freeze') return this.d.hud.buy.open ? '' : 'Press B to buy';
    return '';
  }

  private presentRemotes(dt: number): void {
    const n = this.net!, { app, characters, weapons, audio, fx } = this.d;
    n.views(this.views);
    const side = this.viewSide();
    for (const v of this.views) {
      const team = this.teamOf(v.id);
      if (!team) continue;
      let r = this.remotes.get(v.id);
      if (r && r.char.team !== team) { r.char.destroy(); r = undefined; }
      if (!r) {
        r = { reach: 0, poseIn: 0, sawAt: 0, sunIn: 0, sun: true, lookIn: this.remotes.size % 2, lag: 0, char: new Character(characters, weapons, team), step: 0, seenUntil: 0, view: v, spawnId: v.spawnId, pool: false, body: null };
        app.root.addChild(r.char.root);
        this.remotes.set(v.id, r);
      }
      r.view = v;
      const alive = (v.flags & PF.ALIVE) !== 0;
      if (alive && (r.char.dead && r.spawnId !== v.spawnId)) { r.char.revive(); r.pool = false; r.body = null; }
      if (!alive) this.drop(r);
      const body = r.body, at = body ?? v;
      if (body) this.stepBody(r, body, dt);
      if (r.spawnId !== v.spawnId) { r.spawnId = v.spawnId; r.pool = false; }
      if (body && r.char.lies && !r.pool && this.time - body.at > 0.5) { r.pool = true; fx.pool({ x: body.x, y: this.floor(body.x, body.y + 20, body.z), z: body.z }); }
      const gone = !!body && this.time - body.at > BODY_TIME + BODY_SINK;
      r.char.setWeapon(v.weapon);
      r.char.setProtected((v.flags & PF.PROTECTED) !== 0);
      const ground = (v.flags & PF.GROUND) !== 0, duck = (v.flags & PF.DUCKED) !== 0;
      // Out of sight every fourth step is enough, to keep the muzzle and the sounds in place.
      if (--r.lookIn < 0) { r.lookIn = 1; r.char.setSeen(!gone && this.inSight(at, r)); }
      r.lag += dt;
      // Far soldiers are a few dozen pixels high: there every second or third picture shows a new pose, all show the new place.
      const eye = this.d.camera.entity, e = eye.getPosition(), far = Math.hypot(v.x - e.x, v.z - e.z) * (eye.camera!.fov / 74) * (1 + this.detail * 0.6);
      if (body) r.lag = 0;
      else if (r.char.isSeen && --r.poseIn > 0) r.char.place(at);
      else if (r.char.isSeen || r.lag > 0.06) {
        const F = eye.forward, behind = (v.x - e.x) * F.x + (v.z - e.z) * F.z < -60;
        r.poseIn = (behind || far > 1700 ? 3 : far > 800 ? 2 : 1) + (this.detail > 1 ? 1 : 0); r.char.update(r.lag, poseOf(v));
        r.lag = 0;
      }
      r.char.setEnemy(alive && !!side && team !== side);
      r.char.root.enabled = v.id !== this.shown && !gone;
      if (--r.sunIn < 0) { r.sunIn = 6; r.sun = this.sunAt(at.x, at.y + 40, at.z); }
      if (r.char.isSeen) r.char.setLight(this.grid, at.x, at.y + 40, at.z, r.sun, 1 - Math.exp(-dt * 10));
      if (!body || this.time - body.at < BODY_TIME) { const y = this.floor(at.x, at.y + 20, at.z); if (this.tr.normal.y > 0.7) this.shadow(r, at.x, y, at.z, r.sunIn === 6); }
      const sp = Math.hypot(v.vx, v.vz);
      if (alive && ground && !duck && sp > RUN_SPEED && (r.step += sp * dt) > STEP_DIST) { r.step = 0; audio.play(`step:${stepOf(this.under(v))}`, v, 1.3); }
    }
    if (this.remotes.size > this.views.length) for (const [id, r] of this.remotes) if (!this.views.some((v) => v.id === id)) { r.char.destroy(); this.remotes.delete(id); }
  }

  /** The shadow on the ground: in the shape of the body when near, a soft spot when far away. */
  private shadow(r: Remote, x: number, y: number, z: number, look: boolean): void {
    const { fx } = this.d, n = this.tr.normal, e = this.d.camera.entity.getPosition(), d = Math.hypot(x - e.x, z - e.z), near = r.char.isSeen ? Math.max(0, Math.min(1, (SHADOW_FAR - d) / 300)) : 0;
    if (near < 1) fx.blob(x, y, z, n, 1 - near);
    if (!near) return;
    this.ground.x = x; this.ground.y = y; this.ground.z = z;
    this.slope.x = n.x; this.slope.y = n.y; this.slope.z = n.z;
    if (look) r.reach = this.shadowReach(this.ground, this.slope);
    r.char.rods(this.rods);
    fx.shadows.body(this.rods, this.ground, this.slope, this.grid.sunDir, r.reach, r.char.lit, near);
  }

  /** How far the ground goes on, away from the sun, before a wall or a drop ends a shadow. */
  private shadowReach(at: Vec3, n: Vec3): number {
    const S = this.grid.sunDir, flat = Math.hypot(S[0], S[2]), all = Math.min(150, (76 * flat) / Math.max(0.2, S[1])), dx = -S[0] / flat, dz = -S[2] / flat;
    let last = 0;
    for (let d = all / 4; d <= all + 0.1; d += all / 4) {
      const x = at.x + dx * d, z = at.z + dz * d, y = at.y - ((x - at.x) * n.x + (z - at.z) * n.z) / n.y;
      this.from.x = at.x; this.from.y = at.y + 8; this.from.z = at.z; this.to.x = x; this.to.y = y + 8; this.to.z = z;
      const f = this.world.trace(this.from, this.to, NONE, NONE, this.tr).fraction;
      if (f < 1) return d * f;
      if (Math.abs(this.floor(x, y + 8, z) - y) > 5) return last;
      last = d;
    }
    return 1e4;
  }

  /** Start the fall of someone who died, with the speed they had and the push of what killed them. */
  private drop(r: Remote, hit: Parameters<Character['die']>[2] = null): void {
    if (r.body) return;
    const v = r.view;
    r.body = { x: v.x, y: v.y, z: v.z, yaw: v.yaw, at: this.time };
    // The pose may be a few frames old, or there is none yet when joining.
    r.char.update(Math.max(0.001, r.lag), poseOf(v));
    r.char.die(this.world, { x: v.vx * 0.8, y: 0, z: v.vz * 0.8 }, hit);
  }

  /** Fall to the ground; after a while sink away. */
  private stepBody(r: Remote, b: Body, dt: number): void {
    r.char.fall(dt);
    r.char.bodyAt(b);
    b.y -= 6;
    const age = this.time - b.at;
    if (age > BODY_TIME) r.char.sink(((age - BODY_TIME) / BODY_SINK) * 22);
  }

  /** Whether any part of a player could show on screen, with room for a few frames of movement by either side. */
  private inSight(v: { x: number; y: number; z: number }, r: Remote): boolean {
    const e = this.d.camera.entity.getPosition(), dx = v.x - e.x, dz = v.z - e.z, d = Math.hypot(dx, dz);
    if (d < 220) return true;
    const px = -dz / d, pz = dx / d;
    this.from.x = e.x; this.from.y = e.y; this.from.z = e.z;
    // What was free a moment ago most likely still is: with that first, one ray does for nearly everyone in view.
    const S = SIGHT_SIDE.length, all = S * SIGHT_UP.length;
    for (let k = 0; k < all; k++) {
      const at = (r.sawAt + k) % all, s = SIGHT_SIDE[at % S], h = SIGHT_UP[Math.floor(at / S)];
      this.to.x = v.x + px * s; this.to.y = v.y + h; this.to.z = v.z + pz * s;
      if (this.world.trace(this.from, this.to, NONE, NONE, this.tr).fraction === 1) { r.sawAt = at; return true; }
    }
    return false;
  }

  /** Give a weapon in the world the light of the place where it is. */
  private light(w: WeaponModel, x: number, y: number, z: number, k: number): void {
    let l = this.lits.get(w);
    if (!l) { this.lits.set(w, (l = new Lit())); l.bind(w.root); }
    l.follow(this.grid, x, y, z, this.sunAt(x, y, z), k);
  }

  private presentObjects(dt: number, t: number): void {
    const n = this.net!, m = n.match!, { weapons, app, audio } = this.d;
    for (const it of m.items) {
      if (this.items.has(it.id)) continue;
      const w = weapons.create(it.weapon);
      w.root.setPosition(it.x, it.y + 0.4, it.z);
      // Roll onto the side first, then turn: Euler angles in one go would stand the gun on its muzzle.
      w.root.setEulerAngles(0, 0, 90);
      w.root.rotate(0, it.yaw, 0);
      app.root.addChild(w.root);
      // Rest the model's lowest point on the ground instead of sinking half of it.
      let low = Infinity;
      for (const r of w.root.findComponents('render') as pc.RenderComponent[]) for (const mi of r.meshInstances) low = Math.min(low, mi.aabb.getMin().y);
      if (Number.isFinite(low)) w.root.translate(0, it.y + 0.1 - low, 0);
      this.light(w, it.x, it.y + 10, it.z, 1);
      this.items.set(it.id, w);
    }
    for (const [id, w] of this.items) if (!m.items.some((i) => i.id === id)) { w.root.destroy(); this.items.delete(id); }

    const flying = n.projectiles();
    for (const g of flying) {
      let w = this.nades.get(g.id);
      if (!w) { w = weapons.create(g.kind); app.root.addChild(w.root); this.nades.set(g.id, w); }
      const p = w.root.getPosition(), v = Math.hypot(g.x - p.x, g.y - p.y, g.z - p.z);
      w.root.setPosition(g.x, g.y, g.z);
      this.light(w, g.x, g.y + 2, g.z, 0.3);
      if (v > 0.2) w.root.rotateLocal(dt * 700, dt * 260, 0);
    }
    for (const [id, w] of this.nades) if (!flying.some((g) => g.id === id)) { w.root.destroy(); this.nades.delete(id); }

    const b = m.bomb, shown = b.state === 'dropped' || b.state === 'planted' || b.state === 'defused';
    if (shown && !this.bombModel) {
      this.bombModel = weapons.create('c4');
      const inst = this.bombModel.root.children[0] as pc.Entity;
      inst.setLocalPosition(0, 2.2, 0);
      inst.setLocalEulerAngles(0, 0, 0);
      app.root.addChild(this.bombModel.root);
    }
    if (this.bombModel) { this.bombModel.root.enabled = shown; this.bombModel.root.setPosition(b.x, b.y, b.z); if (shown) this.light(this.bombModel, b.x, b.y + 10, b.z, 0.3); }
    const l = this.bombLight.light!;
    l.intensity *= Math.exp(-dt * 9);
    if (b.state === 'planted' && m.phase === 'planted' && this.time > this.beepAt) {
      const left = Math.max(0, b.at - t);
      this.beepAt = this.time + Math.max(0.09, 0.1 + 0.9 * (left / RULES.bombTimer) ** 0.8);
      this.bombLight.setPosition(b.x, b.y + 9, b.z);
      l.intensity = 6;
      audio.play('beep', { x: b.x, y: b.y + 6, z: b.z }, 1.6);
    }
  }

  /** Radar dots and the name under the crosshair, 20 times a second. */
  private scan(x: number, y: number, z: number): void {
    this.radarAt = this.time + 0.05;
    const n = this.net!, m = n.match!, mine = this.viewSide(), watcher = !this.team(), eye = vec3(x, y, z);
    this.dots = [];
    const f = this.d.camera.entity.forward;
    let aim: Remote | null = null, aimAt = 3000;
    for (const r of this.remotes.values()) {
      const v = r.view, ally = r.char.team === mine, alive = (v.flags & PF.ALIVE) !== 0;
      if (!ally && alive) {
        if (this.world.trace(eye, put(P1, v.x, v.y + 55, v.z), NONE, NONE, this.tr).fraction === 1 && this.d.fx.smokes.through(eye, P1) > 0.3) r.seenUntil = this.time + 0.5;
      }
      if (ally || watcher || !alive || this.time < r.seenUntil) this.dots.push({ x: v.x, z: v.z, yaw: v.yaw, kind: !alive ? 'dead' : ally ? 'ally' : 'enemy' });
      const hit = alive && (n.alive || v.id !== this.watching) ? rayVsBody(eye, f, aimAt, v, v.yaw, (v.flags & PF.DUCKED) !== 0, { t: 0, group: 'chest' }) : null;
      if (hit) { aim = r; aimAt = hit.t; }
    }
    if (aim && !this.clearTo(eye, f, aimAt)) aim = null;
    this.d.hud.setTarget(aim ? (aim.char.team === mine ? `Friend : ${this.name(aim.view.id)}   Health : ${aim.view.health}%` : `Enemy : ${this.name(aim.view.id)}`) : '', aim ? (aim.char.team === mine ? 'ally' : 'enemy') : '');
    const b = m.bomb;
    if (b.state === 'planted' || (b.state === 'dropped' && mine === 'T')) this.dots.push({ x: b.x, z: b.z, yaw: 0, kind: 'bomb' });
  }

  /** No wall and no smoke within `dist` along a ray. */
  private clearTo(eye: Vec3, f: Vec3, dist: number): boolean {
    const at = put(P1, eye.x + f.x * dist, eye.y + f.y * dist, eye.z + f.z * dist);
    return this.world.trace(eye, at, NONE, NONE, this.tr).fraction === 1 && this.d.fx.smokes.through(eye, at) > 0.3;
  }

  // ---------------------------------------------------------------- spectating and helpers

  /** Who may be watched, in a fixed order: my team, or everyone once nobody of it is left or when I only watch. */
  private watchable(): Remote[] {
    const mine = this.team(), live = [...this.remotes.values()].filter((r) => !r.char.dead).sort((p, q) => (p.char.team === q.char.team ? p.view.id - q.view.id : p.char.team < q.char.team ? -1 : 1));
    const own = live.filter((r) => r.char.team === mine);
    return own.length ? own : live;
  }
  private watchTarget(): Remote | null {
    if (this.time - this.deathAt < DEATH_VIEW) return this.remotes.get(this.watching) ?? null;
    const l = this.watchable(), w = l.find((r) => r.view.id === this.watching) ?? l[0] ?? null;
    if (w) this.watching = w.view.id;
    return w;
  }
  private nextWatch(step: number): void {
    const l = this.watchable();
    if (!l.length) return;
    const at = l.findIndex((r) => r.view.id === this.watching);
    this.watching = l[(at + step + l.length) % l.length].view.id;
    if (this.view === 'free') this.view = 'eye';
  }
  /** Flying around freely would give the enemy away while teammates still play. */
  private freeAllowed(): boolean { const mine = this.team(); return !mine || !!this.room || !this.watchable().some((r) => r.char.team === mine); }
  private nextView(): void { this.view = this.view === 'eye' ? 'chase' : this.view === 'chase' && this.freeAllowed() ? 'free' : 'eye'; }
  private viewNow(w: Remote | null): SpecView { return !w ? 'free' : this.view === 'free' && !this.freeAllowed() ? 'eye' : this.view; }
  /** Whose enemies are drawn red: mine, or those of the player on screen when I only watch. */
  private viewSide(): TeamId | '' { return this.team() || (this.shown >= 0 ? this.remotes.get(this.shown)?.char.team ?? '' : ''); }

  /** Arrows over the heads of my teammates. */
  private markTeam(x: number, y: number, z: number, skip: number): void {
    const cam = this.d.camera.entity, f = cam.forward, mine = this.viewSide();
    this.marks.length = 0;
    if (mine) for (const r of this.remotes.values()) {
      const v = r.view;
      if (r.char.dead || r.char.team !== mine || v.id === skip) continue;
      const top = v.y + (v.flags & PF.DUCKED ? 62 : 84);
      if ((v.x - x) * f.x + (top - y) * f.y + (v.z - z) * f.z < 10) continue;
      const p = cam.camera!.worldToScreen(this.v.set(v.x, top, v.z));
      this.marks.push({ x: p.x, y: p.y, far: Math.hypot(v.x - x, v.z - z) });
    }
    this.d.hud.setMarks(this.marks);
  }

  private spreadPx(): number {
    const c = this.net!.core, h = this.d.app.graphicsDevice.canvas.clientHeight;
    const vfov = (this.d.camera.entity.camera!.fov * Math.PI) / 180;
    return Math.min(90, (currentSpread(c.armory, c.move) * 0.5 * (h / 2)) / Math.tan(vfov / 2));
  }

  private floor(x: number, y: number, z: number): number {
    this.world.trace(put(P0, x, y, z), put(P1, x, y - 500, z), NONE, NONE, this.tr);
    return this.tr.startSolid ? y : this.tr.endPos.y;
  }

  /** What a player at `p` stands on. */
  private under(p: Vec3): string {
    this.world.trace(put(P0, p.x, p.y + 2, p.z), put(P1, p.x, p.y - 8, p.z), NONE, NONE, this.tr);
    return this.tr.fraction < 1 && this.tr.brush >= 0 ? this.world.brushes[this.tr.brush].material : 'ground';
  }

  private siteAt(p: Vec3): 'A' | 'B' | '' {
    for (const [k, b] of Object.entries(this.map.bombsites ?? {})) if (p.x > b.min.x && p.x < b.max.x && p.z > b.min.z && p.z < b.max.z) return k as 'A' | 'B';
    return '';
  }

  /** Slow pan over the map behind the main menu. */
  private attract(dt: number): void {
    const t = this.time * 0.07, v = this.map.view!, { camera, atmosphere, fx } = this.d;
    camera.update(v.pos.x + Math.sin(t) * 60, v.pos.y, v.pos.z, v.pitch, v.yaw + Math.sin(t * 0.8) * 14);
    atmosphere.update();
    fx.update(dt);
  }
}
