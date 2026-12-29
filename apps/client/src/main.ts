import * as pc from 'playcanvas';
import { buildDevRange } from '@sandline/shared/map/dev-range.ts';
import { RULES } from '@sandline/shared/game/rules.ts';
import { DEFAULT_MAP, getMap, mapId, type MapId } from '@sandline/shared/map/index.ts';
import { SettingsStore } from './settings/settings.ts';
import { createDevice, isBuiltIn, isSoftware } from './render/device.ts';
import { endCompression } from './render/textures.ts';
import { setupLighting, applyQuality } from './render/scene-setup.ts';
import { ViewModel } from './render/viewmodel.ts';
import { Effects } from './render/effects.ts';
import { PostFx } from './render/post.ts';
import { CharacterLibrary } from './render/character.ts';
import { WeaponLibrary } from './render/weapon-models.ts';
import { Atmosphere } from './render/atmosphere.ts';
import { themeOf } from './render/themes.ts';
import { Worlds } from './render/world.ts';
import { openLocal, openSocket } from './net/transport.ts';
import { FpsCamera } from './camera/fps-camera.ts';
import { Input } from './input/input.ts';
import { ClientGame } from './game/client-game.ts';
import { AudioEngine } from './audio/audio-engine.ts';
import { Governor, measureFrame, measureScreen } from './perf/governor.ts';
import { PerfMonitor } from './perf/perf-monitor.ts';
import { PerfReport } from './perf/perf-report.ts';
import { PerfPanel } from './ui/perf-panel.ts';
import { Hud } from './ui/hud.ts';
import { Lobby } from './net/lobby.ts';
import { seatKey } from './net/seat-key.ts';
import { InviteCard } from './ui/invite.ts';
import { ChatLine } from './ui/chat-line.ts';
import { Menu, type PlayRequest } from './ui/menu.ts';
import { cardName, checkCompatibility, showFatal } from './ui/compat.ts';
import { LoadingScreen } from './ui/loading.ts';

const ASSETS = `${import.meta.env.BASE_URL}assets`;

/** Whether this graphics card needed plain shading last time. Edge smoothing can only be chosen before the first picture, so on the first visit its name decides. */
const WEAK = 'sandline.weak';
const weak = (): boolean => { try { return (localStorage.getItem(WEAK) ?? (isBuiltIn(cardName) ? '1' : '0')) === '1'; } catch { return false; } };

/**
 * After sleep, a driver update or a crash the graphics card forgets everything. Light and models would come back black,
 * so the page starts over; the address leads back to the match. Twice within a minute means that it would not help.
 */
function startOverWhenLost(device: pc.GraphicsDevice): void {
  const KEY = 'sandline.lost';
  device.on('devicelost', () => {
    let before = 0;
    try { before = Number(sessionStorage.getItem(KEY)) || 0; sessionStorage.setItem(KEY, String(Date.now())); } catch { /* not kept */ }
    if (Date.now() - before < 60_000) { showFatal('The graphics card stopped working', ['Close other programs that use it, then reload the page.', 'If it happens again, update the graphics driver.']); return; }
    const go = () => { if (!document.hidden) location.reload(); };
    document.addEventListener('visibilitychange', go);
    setTimeout(go, 500);
  });
}

async function boot(): Promise<void> {
  const missing = checkCompatibility();
  if (missing.length) {
    showFatal('This browser cannot run the game', ['Missing: ' + missing.join(', '), 'Use a current Chrome, Edge, Firefox or Safari.']);
    return;
  }
  const store = new SettingsStore(), loading = new LoadingScreen(), asked = new URLSearchParams(location.search).get('map');
  loading.show(asked ? mapId(asked) : store.get().map, true);
  const progress = (text: string, k: number) => loading.set(text, k);
  const canvas = document.getElementById('game') as HTMLCanvasElement;
  let info;
  try {
    info = await createDevice(canvas, store.get().gfx, store.get().quality !== 'low' && !weak());
  } catch (e) {
    showFatal('Could not start the renderer', ['Neither WebGPU nor WebGL 2 could be initialised.', String(e)]);
    return;
  }

  startOverWhenLost(info.device);

  const app = new pc.AppBase(canvas);
  const opts = new pc.AppOptions();
  opts.graphicsDevice = info.device;
  opts.componentSystems = [pc.RenderComponentSystem, pc.CameraComponentSystem, pc.LightComponentSystem, pc.AnimComponentSystem];
  opts.resourceHandlers = [pc.TextureHandler, pc.ContainerHandler, pc.AnimClipHandler];
  app.init(opts);
  app.setCanvasFillMode(pc.FILLMODE_FILL_WINDOW);
  app.setCanvasResolution(pc.RESOLUTION_AUTO);
  window.addEventListener('resize', () => app.resizeCanvas());

  const q = new URLSearchParams(location.search);
  setupLighting(app);
  const worlds = new Worlds(app, ASSETS), wanted = q.get('map');
  // Someone following an invite will most likely land on the default map; the match itself says which one it is.
  const first = import.meta.env.DEV && wanted === 'dev_range' ? buildDevRange() : getMap(wanted ? mapId(wanted) : q.has('room') ? DEFAULT_MAP : store.get().map);
  progress('Loading map', 0);
  const world = await worlds.show(first, (k) => progress('Loading map', k * 0.5));
  const camera = new FpsCamera(app);
  progress('Loading models', 0.55);
  let weapons: WeaponLibrary, characters: CharacterLibrary, viewmodel: ViewModel;
  try {
    [weapons, characters] = await Promise.all([
      WeaponLibrary.load(app, ASSETS, (d, t) => progress('Loading weapons', 0.55 + (d / t) * 0.35)),
      CharacterLibrary.load(app, ASSETS),
    ]);
    viewmodel = await ViewModel.load(app, camera.entity, weapons, ASSETS);
  } catch (e) {
    showFatal('Could not load the game models', ['Check your connection and reload the page.', String(e)]);
    return;
  }
  worlds.layers = [pc.LAYERID_WORLD, viewmodel.layerId];
  world.sun.light!.layers = worlds.layers;
  const fx = new Effects(app, camera.entity);
  const atmosphere = new Atmosphere(app, camera.entity, themeOf(world.map));
  const post = new PostFx(app, camera.entity.camera!);
  const audio = new AudioEngine();
  const input = new Input(canvas, store.get());
  const hud = new Hud();
  const game = new ClientGame(world, store.get(), { app, input, camera, viewmodel, fx, atmosphere, audio, hud, characters, weapons });

  const monitor = new PerfMonitor(app);
  const perf = new PerfPanel(document.getElementById('perf')!, monitor, info.type, info.renderer);
  const devNoMenu = import.meta.env.DEV && q.has('nomenu');

  input.unlocked = devNoMenu;
  // Ctrl is crouch, and on Windows and Linux Ctrl+W closes the tab: ask first when that is what just happened.
  window.addEventListener('beforeunload', (e) => { if (game.net && input.locked && input.isHeld('duck')) e.preventDefault(); });

  let ready = false, drawnAt = 0;
  /** Put a map on screen, with the loading picture the first time. Only between matches. */
  const useMap = async (id: MapId) => {
    const map = getMap(id);
    if (worlds.current?.map === map) return;
    const fresh = !worlds.has(map);
    if (fresh) { ready = false; app.autoRender = true; loading.show(id); progress('Loading map', 0); }
    try {
      game.setWorld(await worlds.show(map, (k) => progress('Loading map', k * 0.85)));
      if (fresh) { await game.warmUp((k) => progress('Preparing effects', 0.85 + k * 0.15)); endCompression(); worlds.trim(); await tune(); }
    } catch (e) {
      console.error('[map]', e);
      throw new Error('Could not load the map. Check your connection and try again.');
    } finally { ready = true; loading.hide(); }
  };

  const lobby = new Lobby();
  const play = async (r: PlayRequest) => {
    const name = store.get().name || 'Player';
    audio.start();
    if (r.kind === 'offline') {
      // Take the pointer now, while the click still counts as a user gesture.
      if (!input.locked) void input.requestLock();
      await useMap(r.options.map);
      const { transport, room } = openLocal(getMap(r.options.map), r.options);
      await game.start(transport, { name, team: r.team }, room, useMap);
    } else {
      // Take the pointer now, while the click still counts as a user gesture.
      const lock = input.requestLock();
      try {
        const t = await openSocket();
        await game.start(t, { name, team: r.team, room: r.kind === 'join' ? r.code : undefined, create: r.kind === 'create' ? r.options : undefined, mode: r.kind === 'quick' ? r.mode : undefined, map: r.kind === 'quick' ? r.map : undefined, lobby: lobby.key || undefined, key: seatKey() }, null, useMap);
      } catch (e) {
        await lock;
        input.exitLock();
        throw e;
      }
      history.replaceState(null, '', `?room=${game.net!.room}`);
    }
    menu.setInGame(true);
    if (!input.locked) await input.requestLock();
    menu.setOpen(!input.locked && !devNoMenu);
  };
  /** Counts up whenever the player chooses something, which ends an automatic return. */
  let choice = 0;
  /** Back into a tournament match after the connection broke, for as long as the match may wait. */
  const comeBack = async (code: string) => {
    const mine = ++choice, until = performance.now() + RULES.cupPause * 1000;
    while (performance.now() < until) {
      menu.message('Connection lost. Returning to the match…');
      await new Promise((r) => setTimeout(r, 2500));
      if (mine !== choice) return;
      try { await play({ kind: 'join', code, team: 'auto' }); menu.message(''); return; } catch (e) {
        if (mine !== choice) return;
        // The server answered and said no: trying again will not help.
        if (e instanceof Error && /^(No match|That match)/.test(e.message)) { menu.message(e.message); return; }
      }
    }
    menu.message(`Could not reconnect. Join again with the code ${code}.`);
  };
  const leave = () => {
    game.stop();
    input.exitLock();
    if (new URLSearchParams(location.search).has('room')) history.replaceState(null, '', location.pathname);
    menu.setInGame(false);
    menu.setOpen(true);
  };
  const menu = new Menu(document.getElementById('menu')!, store, lobby, info.type, {
    play: (r) => { choice++; return play(r); }, leave,
    resume: () => { audio.start(); void input.requestLock(); },
    switchTeam: (team) => game.chooseTeam(team),
    map: () => worlds.current?.map.name ?? '',
    link: () => (game.net && !game.room ? `${location.protocol}//${lobby.address}${location.pathname}?room=${game.net.room}` : null),
  });
  const card = new InviteCard();
  lobby.onInvite = (i) => { card.show(i); audio.play('ui', null, 0.6); };
  lobby.onNote = (t) => { menu.note(t); if (game.net) hud.chat('', '', t, false); };
  card.onAnswer = (i, yes) => { if (yes) void menu.play({ kind: 'join', code: i.code, team: 'auto' }); else lobby.send({ t: 'decline', to: i.id }); };
  input.onAction('accept', () => card.answer(true));
  input.onAction('decline', () => card.answer(false));
  game.onDisconnect = (why, cup) => { leave(); menu.message(`Disconnected: ${why}`); if (cup && why === 'Connection lost') void comeBack(cup); };

  const chat = new ChatLine({ game, hud, input, lobby, store, invite: (id) => menu.invite(id), connect: (to) => void menu.connect(to) });
  input.onAction('chat', () => chat.show(false));
  input.onAction('teamchat', () => chat.show(true));

  const auto = new Governor(() => {
    const s = store.get();
    applyQuality(app, s.quality, s.resolutionScale * auto.scale);
    app.resizeCanvas();
    game.setDetail(auto.detail);
  });
  /**
   * Behind the loading screen: draw the map as fast as possible and see how long one picture takes. A weak graphics card
   * gets plain shading and fewer pixels from the first second on, instead of finding out in the first firefight.
   */
  let plain = false, start = 1;
  let tuning: Promise<void> | null = null, again = false;
  /** One measurement at a time: a slider that is being dragged asks for many, and the last one counts. */
  const tune = (): Promise<void> => {
    again = true;
    return (tuning ??= (async () => { try { while (again) { again = false; await measure(); } } finally { tuning = null; } })());
  };
  const measure = async () => {
    const s = store.get(), before = plain, pace = await measureScreen(app), budget = Math.max(3, Math.min(9, pace * 0.6));
    plain = s.quality === 'low';
    start = 1;
    worlds.setLite(plain);
    auto.reset(1, 0, pace);
    if (!s.autoScale) return;
    let ms = await measureFrame(app);
    if (!plain && ms > budget * 1.5) {
      plain = true;
      worlds.setLite(true);
      ms = await measureFrame(app);
    }
    try { // Without edge smoothing a card looks faster than it is: only a clear lead brings it back, or it would change on every visit.
      localStorage.setItem(WEAK, s.quality !== 'low' && (plain || (weak() && ms > budget * 0.6)) ? '1' : '0'); } catch { /* not kept */ }
    start = Math.max(0.5, Math.min(1, Math.floor(Math.sqrt(budget / ms) * 20) / 20));
    if (plain !== before) await game.warmUp(() => {});
    auto.reset(start, 0, pace);
  };
  let lastVideo = '';
  const applySettings = () => {
    const s = store.get();
    input.setSettings(s);
    hud.apply(s);
    camera.setFov(s.fov);
    perf.setVisible(s.showPerf);
    monitor.setGpuTimer(s.showPerf);
    audio.setVolume(s.volume);
    game.setSettings(s);
    lobby.setName(s.name);
    post.applyQuality(s.quality);
    const video = `${s.quality} ${s.resolutionScale} ${s.autoScale}`;
    if (video !== lastVideo) { lastVideo = video; if (ready) void tune(); }
  };
  store.onChange(applySettings);
  applySettings();
  viewmodel.setHidden(true);

  input.onLock((locked) => menu.setOpen(!locked && !devNoMenu));
  input.onAction('perf', () => store.update({ showPerf: !store.get().showPerf }));
  menu.setOpen(!devNoMenu);

  // Motion follows the display's own clock. The time at which a frame's script happens to run wanders by some
  // milliseconds, and moving the picture by that much more or less each frame shows as a fine stutter.
  const report = new PerfReport((text) => lobby.send({ t: 'perf', text }));
  let clock = performance.now();
  app.maxDeltaTime = 0.25;
  let frameStart = 0;
  let lastCpu = 0;
  app.on('update', (dt: number) => {
    const now = performance.now();
    clock += dt * 1000;
    frameStart = now;
    monitor.beginFrame(now, lastCpu);
    const ticks = game.ticks;
    game.frame(clock, input.locked || devNoMenu);
    // Behind the menu the map is only a backdrop: 30 frames a second leave the processor alone.
    if (ready && game.net && input.locked && store.get().autoScale) auto.frame(now, lastCpu, game.calm);
    if (ready && game.net && input.locked) report.frame(now, lastCpu, () => {
      const g = info.device, heap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
      return `${worlds.current?.map.name} ${game.room ? 'offline' : `ping ${Math.round(game.net?.rtt ?? 0)}`} | ${info.type} ${info.renderer.slice(0, 90)} | ${g.width}x${g.height} dpr ${devicePixelRatio} ${store.get().quality} sharpness ${Math.round(auto.scale * 100)}% detail ${3 - auto.detail}/3${plain ? ' plain' : ''}${heap ? ` | heap ${Math.round(heap.usedJSHeapSize / 1e6)} MB` : ''}`;
    });
    const idle = ready && !input.locked && !devNoMenu && (!game.net || !!game.room);
    app.autoRender = !idle;
    if (idle && now - drawnAt > 30) { app.renderNextFrame = true; drawnAt = now; }
    monitor.simTicks += game.ticks - ticks;
    monitor.simMs = performance.now() - now;
    perf.update(now, () => {
      const n = game.net;
      return n ? `pos ${n.core.move.pos.x.toFixed(0)} ${n.core.move.pos.y.toFixed(0)} ${n.core.move.pos.z.toFixed(0)}   net ${n.rtt.toFixed(0)} ms, ${n.corrections} corrections, ${(n.bytesIn / 1024).toFixed(0)} KB in   sharpness ${Math.round(auto.scale * 100)}%, detail ${3 - auto.detail}/3${plain ? ', plain shading' : ''}` : '';
    });
  });
  app.on('frameend', () => {
    lastCpu = performance.now() - frameStart;
  });

  app.start();
  await game.warmUp((k) => progress('Preparing effects', 0.92 + k * 0.08));
  endCompression();
  worlds.trim();
  await tune();
  loading.hide();
  if (isSoftware(info.renderer)) menu.message('Your browser is drawing without the graphics card, so the game will be slow. Turn on "Use graphics acceleration when available" in the browser settings under System, then restart the browser.');
  ready = true;

  if (import.meta.env.DEV) {
    (window as unknown as { __game: unknown }).__game = { app, game, input, monitor, device: info, post, play, auto, measureFrame, measureScreen, worlds, tune, viewmodel, fx, camera, store, atmosphere, menu, lobby };
  }
}

void boot();
