import * as pc from 'playcanvas';
import { buildDevRange } from '@sandline/shared/map/dev-range.ts';
import { RULES } from '@sandline/shared/game/rules.ts';
import { DEFAULT_MAP, getMap, mapId, type MapId } from '@sandline/shared/map/index.ts';
import { SettingsStore } from './settings/settings.ts';
import { createDevice, isSoftware } from './render/device.ts';
import { dropCopies, endCompression, halfPictures } from './render/textures.ts';
import { fxAtlas, loadFxAtlas } from './render/fx-textures.ts';
import { setupLighting, canvasShare } from './render/scene-setup.ts';
import { ViewModel } from './render/viewmodel.ts';
import { Effects } from './render/effects.ts';
import { PostFx } from './render/post.ts';
import { CharacterLibrary } from './render/character.ts';
import { WeaponLibrary } from './render/weapon-models.ts';
import { Atmosphere } from './render/atmosphere.ts';
import { Worlds } from './render/world.ts';
import { openLocal, openSocket } from './net/transport.ts';
import { FpsCamera } from './camera/fps-camera.ts';
import { Input } from './input/input.ts';
import { ClientGame } from './game/client-game.ts';
import { AudioEngine } from './audio/audio-engine.ts';
import { isWeak, rememberWeak } from './perf/weak.ts';
import type { Lite } from './render/lite.ts';
import { chooseLook, Governor, measureFrame, measureScreen, wakeUp, type Look } from './perf/governor.ts';
import { PerfMonitor } from './perf/perf-monitor.ts';
import { PerfReport } from './perf/perf-report.ts';
import { FreezeWatch, GameLog, watchCrash, watchErrors } from './perf/game-log.ts';
import { describeSystem } from './perf/system.ts';
import { PerfPanel } from './ui/perf-panel.ts';
import { Hud } from './ui/hud.ts';
import { Lobby } from './net/lobby.ts';
import { seatKey } from './net/seat-key.ts';
import { InviteCard } from './ui/invite.ts';
import { ChatLine } from './ui/chat-line.ts';
import { Menu, type PlayRequest } from './ui/menu.ts';
import { checkCompatibility, showFatal } from './ui/compat.ts';
import { LoadingScreen } from './ui/loading.ts';

const ASSETS = `${import.meta.env.BASE_URL}assets`;
/** How long the performance test plays. */
const TEST_SECONDS = 15;

/**
 * After sleep, a driver update or a crash the graphics card forgets everything. Light and models would come back black,
 * so the page starts over; the address leads back to the match. Twice within a minute means that it would not help.
 */
function startOverWhenLost(device: pc.GraphicsDevice, log: GameLog): void {
  const KEY = 'sandline.lost';
  device.on('devicelost', () => {
    log.add('error', 'the graphics card was lost', true);
    let before = 0;
    try { before = Number(sessionStorage.getItem(KEY)) || 0; sessionStorage.setItem(KEY, String(Date.now())); } catch { /* not kept */ }
    if (Date.now() - before < 60_000) { showFatal('The graphics card stopped working', ['Close other programs that use it, then reload the page.', 'If it happens again, update the graphics driver.']); return; }
    const go = () => { if (!document.hidden) location.reload(); };
    document.addEventListener('visibilitychange', go);
    setTimeout(go, 500);
  });
}

const STYLE = ['fine', 'plain', 'bare'];

async function boot(): Promise<void> {
  const lobby = new Lobby(), log = new GameLog((text) => { if (lobby.online) lobby.send({ t: 'perf', text }); return lobby.online; }), crash = watchCrash();
  watchErrors(log);
  setInterval(() => log.flush(), 500);
  if (crash.before) log.add('crash', `the page before this one ended without closing: ${crash.before}`);
  /** For a computer on which the game does not start: the host should still hear of it. */
  const giveUp = (why: string) => { log.add('error', `${why} | ${navigator.userAgent}`); lobby.setName(new SettingsStore().get().name || 'New player'); };
  const missing = checkCompatibility();
  if (missing.length) {
    giveUp(`cannot run the game, missing ${missing.join(', ')}`);
    showFatal('This browser cannot run the game', ['Missing: ' + missing.join(', '), 'Use a current Chrome, Edge, Firefox or Safari.']);
    return;
  }
  const store = new SettingsStore(), loading = new LoadingScreen(), asked = new URLSearchParams(location.search).get('map');
  loading.show(asked ? mapId(asked) : store.get().map, true);
  const progress = (text: string, k: number) => loading.set(text, k);
  const canvas = document.getElementById('game') as HTMLCanvasElement;
  let info;
  try {
    info = await createDevice(canvas, store.get().gfx);
  } catch (e) {
    giveUp(`could not start the renderer: ${String(e)}`);
    showFatal('Could not start the renderer', ['Neither WebGPU nor WebGL 2 could be initialised.', String(e)]);
    return;
  }

  startOverWhenLost(info.device, log);
  /** Seconds since the page was opened, at each step. */
  const steps: string[] = [], step = (what: string) => { steps.push(`${what} ${(performance.now() / 1000).toFixed(1)}`); };
  step('renderer');

  const weak = isWeak(info.renderer);
  if (weak) halfPictures();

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
  step('map');
  const camera = new FpsCamera(app);
  progress('Loading models', 0.55);
  let weapons: WeaponLibrary, characters: CharacterLibrary, viewmodel: ViewModel;
  try {
    [weapons, characters] = await Promise.all([
      WeaponLibrary.load(app, ASSETS, (d, t) => progress('Loading weapons', 0.55 + (d / t) * 0.35)),
      CharacterLibrary.load(app, ASSETS),
      loadFxAtlas(info.device),
    ]);
    viewmodel = await ViewModel.load(app, camera.entity, weapons, ASSETS);
  } catch (e) {
    giveUp(`could not load the models: ${String(e)}`);
    showFatal('Could not load the game models', ['Check your connection and reload the page.', String(e)]);
    return;
  }
  step('models');
  worlds.layers = [pc.LAYERID_WORLD, viewmodel.layerId];
  world.sun.light!.layers = worlds.layers;
  const fx = new Effects(app, camera.entity);
  const atmosphere = new Atmosphere(app, camera.entity);
  const post = new PostFx(app, camera.entity.camera!);
  const audio = new AudioEngine();
  const input = new Input(canvas, store.get());
  const hud = new Hud();
  const game = new ClientGame(world, store.get(), { app, input, camera, viewmodel, fx, atmosphere, audio, hud, characters, weapons });

  const monitor = new PerfMonitor(app);
  const perf = new PerfPanel(document.getElementById('perf')!, monitor, info.type, info.renderer);
  const devNoMenu = import.meta.env.DEV && q.has('nomenu');

  /** Set while the game tests itself: see `selfTest`. */
  let testing = false;
  /** Runs without the mouse. */
  const free = () => devNoMenu || testing, live = () => input.locked || testing;
  input.unlocked = devNoMenu;
  // Ctrl is crouch, and on Windows and Linux Ctrl+W closes the tab: ask first when that is what just happened.
  window.addEventListener('beforeunload', (e) => { if (game.net && input.locked && input.isHeld('duck')) e.preventDefault(); });

  let ready = false, drawnAt = 0;
  /** Put a map on screen, with the loading picture the first time. Only between matches. */
  const useMap = async (id: MapId) => {
    const map = getMap(id);
    if (worlds.current?.map === map) return;
    const fresh = !worlds.has(map), from = performance.now();
    covered = false;
    if (fresh) { ready = false; app.autoRender = true; loading.show(id); progress('Loading map', 0); }
    try {
      game.setWorld(await worlds.show(map, (k) => progress('Loading map', k * 0.85)));
      if (fresh) { await game.warmUp((k) => progress('Preparing effects', 0.85 + k * 0.15)); endCompression(); worlds.trim(); await tune(); }
      log.add('map', `${id} ready after ${((performance.now() - from) / 1000).toFixed(1)} s${covered || document.hidden ? ' (the window was covered)' : ''} | ${memory()}`);
    } catch (e) {
      console.error('[map]', e);
      throw new Error('Could not load the map. Check your connection and try again.');
    } finally { ready = true; loading.hide(); }
  };

  const play = async (r: PlayRequest) => {
    const name = store.get().name || 'Player';
    audio.start();
    if (r.kind === 'offline') {
      // Take the pointer now, while the click still counts as a user gesture.
      if (!input.locked && !testing) void input.requestLock();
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
    if (!input.locked && !testing) await input.requestLock();
    menu.setOpen(!input.locked && !free());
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
    crash.note('in the menu');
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

  let lastPace = '';
  const auto = new Governor(() => {
    const s = store.get();
    // Moving the window to another screen can change how many pixels it has.
    const share = canvasShare(app, s.quality);
    app.resizeCanvas();
    post.apply(s.quality, share * s.resolutionScale * auto.scale, samples, lite > 1);
    game.setDetail(auto.detail);
    const now = `sharpness ${Math.round(auto.scale * 100)}% detail ${3 - auto.detail}/3`;
    if (game.net && live() && now !== lastPace) log.add('adjust', `${now} (was ${lastPace})`);
    lastPace = now;
  });
  /**
   * Behind the loading screen: draw the map as fast as possible and see how long one picture takes. A weak graphics card
   * gets a cheaper picture from the first second on, instead of finding out in the first firefight.
   */
  let lite: Lite = weak ? 1 : 0, samples = weak && info.type !== 'webgpu' ? 2 : 4;
  worlds.setLite(lite);
  fx.smokes.lite = weak;
  let tuning: Promise<void> | null = null, again = false;
  /** One measurement at a time: a slider that is being dragged asks for many, and the last one counts. */
  const tune = (): Promise<void> => {
    again = true;
    return (tuning ??= (async () => { try { while (again) { again = false; await measure(); } } finally { tuning = null; } })());
  };
  const measure = async () => {
    const s = store.get(), before = lite, low = s.quality === 'low', pace = await measureScreen(app), budget = Math.max(3, Math.min(9, pace * 0.6));
    // Smooth edges come before fine shading: a small picture with hard edges crawls with every step.
    const all: Look[] = [{ lite: 0, samples: 4, least: 0.9 }, { lite: 0, samples: 2, least: 0.85 }, { lite: 1, samples: 2, least: 0.65 }, { lite: 1, samples: 1, least: 0.65 }, { lite: 2, samples: 1, least: 0.5 }];
    // WebGPU knows only one or four samples.
    if (info.type === 'webgpu') { all.splice(1, 1); all[1].samples = 4; }
    const plain = all.filter((l) => l.lite), looks = low ? plain : all;
    const show = (look: Look, scale: number) => { lite = look.lite; samples = look.samples; worlds.setLite(lite); fx.smokes.lite = lite > 0; auto.reset(scale, 0, pace); };
    const name = (l: Look) => `${STYLE[l.lite]} ${l.samples}x`, tried: string[] = [];
    let first = 0;
    if (s.autoScale) { show((weak ? plain : looks)[0], 1); await wakeUp(app); }
    const time = async (l: Look, k: number) => { show(l, k); const ms = await measureFrame(app); first ||= ms; tried.push(`${name(l)} ${k * 100}% ${ms.toFixed(1)} ms`); return ms; };
    let best = s.autoScale ? await chooseLook(weak ? plain : looks, budget, time) : { look: looks[0], scale: 1 };
    // Taken for weak, but it has plenty of time left: see what else it can do.
    if (weak && !low && s.autoScale && first < budget * 0.4) best = await chooseLook(looks, budget, time);
    const { look, scale } = best;
    if (!low && s.autoScale) rememberWeak(info.renderer, look.lite > 0);
    show(look, scale);
    log.add('look', `${name(look)} at ${Math.round(scale * 100)}% for ${worlds.current?.map.name}, ${info.device.width}x${info.device.height} ${s.quality}, screen ${Math.round(1000 / pace)} Hz, budget ${budget.toFixed(1)} ms | ${tried.join(', ') || 'not measured, the setting is off'}`);
    if (lite !== before) await game.warmUp(() => {});
    auto.reset(scale, 0, pace);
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
    const video = `${s.quality} ${s.resolutionScale} ${s.autoScale}`;
    if (video !== lastVideo) { lastVideo = video; if (ready) void tune(); else auto.reset(); }
  };
  store.onChange(applySettings);
  applySettings();
  viewmodel.setHidden(true);

  input.onLock((locked) => menu.setOpen(!locked && !free()));
  input.onAction('perf', () => store.update({ showPerf: !store.get().showPerf }));
  menu.setOpen(!devNoMenu);

  /** What the page holds: script memory (Chrome and Edge), and pictures and shapes on the graphics card. */
  const memory = () => {
    const heap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    return `${heap ? `script ${Math.round(heap.usedJSHeapSize / 1e6)} MB, ` : ''}graphics ${Math.round(app.stats.vramTotalBytes / 1e6)} MB`;
  };
  const about = () => {
    const g = info.device;
    return `${worlds.current?.map.name} ${game.room ? 'offline' : `ping ${Math.round(game.net?.rtt ?? 0)}`} | ${info.type} ${info.renderer.slice(0, 90)} | ${g.width}x${g.height} dpr ${devicePixelRatio} ${store.get().quality} sharpness ${Math.round(auto.scale * 100)}% edges ${samples} draws ${app.stats.drawCallCount} detail ${3 - auto.detail}/3${lite ? ` ${STYLE[lite]}` : ''} | ${memory()}`;
  };
  /**
   * The page was opened with ?perftest: a short match between bots on the map in the address, or else the last one played,
   * so that the log of the server tells how this computer copes. Nobody has to play.
   */
  const selfTest = async () => {
    const id = first.name as MapId;
    testing = true;
    lobby.setName(store.get().name || 'Test');
    report.period = TEST_SECONDS * 2000;
    menu.setOpen(false);
    try {
      await play({ kind: 'offline', team: 'auto', options: { map: id, mode: 'tdm', difficulty: 'normal', bots: 9, open: false } });
      hud.chat('', '', `Performance test, ${TEST_SECONDS} seconds. Keep this window in front.`, false);
      await new Promise((r) => setTimeout(r, TEST_SECONDS * 1000));
      report.tell(about());
    } catch (e) { log.add('error', `${id}: ${String(e)}`); }
    testing = false;
    report.period = 60_000;
    leave();
    log.add('test', 'finished');
    menu.message('The performance test is finished. The results are in perf.log on the server.');
  };

  // Motion follows the display's own clock. The time at which a frame's script happens to run wanders by some
  // milliseconds, and moving the picture by that much more or less each frame shows as a fine stutter.
  const report = new PerfReport((text) => { log.add('play', text); crash.note(`in play, ${text}`); }), freezes = new FreezeWatch(log);
  let told = false;
  report.onSlow = () => {
    if (told || document.hidden) return;
    told = true;
    hud.chat('', '', 'Your graphics card cannot keep up. Close other tabs, videos and programs, then restart the browser.', false);
  };
  report.onFreeze = (now, ms, cpu) => freezes.froze(now, ms, cpu, `${worlds.current?.map.name} ${memory()}`);
  /** Browsers stop drawing while another window or tab covers the page, and loading waits for that too. */
  let covered = document.hidden;
  document.addEventListener('visibilitychange', () => { report.pause(); covered ||= document.hidden; });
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
    game.frame(clock, input.locked || free());
    // Behind the menu the map is only a backdrop: 30 frames a second leave the processor alone.
    if (ready && game.net && live() && store.get().autoScale) auto.frame(now, lastCpu, game.calm);
    if (ready && game.net && live()) report.frame(now, lastCpu, about); else report.pause();
    const idle = ready && !input.locked && !free() && (!game.net || !!game.room);
    app.autoRender = !idle;
    if (idle && now - drawnAt > 30) { app.renderNextFrame = true; drawnAt = now; }
    monitor.simTicks += game.ticks - ticks;
    monitor.simMs = performance.now() - now;
    perf.update(now, () => {
      const n = game.net;
      return n ? `pos ${n.core.move.pos.x.toFixed(0)} ${n.core.move.pos.y.toFixed(0)} ${n.core.move.pos.z.toFixed(0)}   net ${n.rtt.toFixed(0)} ms, ${n.corrections} corrections, ${(n.bytesIn / 1024).toFixed(0)} KB in   sharpness ${Math.round(auto.scale * 100)}%, detail ${3 - auto.detail}/3${lite ? `, ${STYLE[lite]} shading` : ''}` : '';
    });
  });
  app.on('frameend', () => {
    lastCpu = performance.now() - frameStart;
  });

  app.start();
  await game.warmUp((k) => progress('Preparing effects', 0.92 + k * 0.08));
  endCompression();
  worlds.trim();
  dropCopies(null, [fxAtlas(info.device)]);
  step('effects');
  await tune();
  step('ready');
  loading.hide();
  if (isSoftware(info.renderer)) menu.message('Your browser is drawing without the graphics card, so the game will be slow. Turn on "Use graphics acceleration when available" in the browser settings under System, then restart the browser.');
  ready = true;
  crash.note('in the menu');
  log.add('system', await describeSystem(info));
  log.add('start', `seconds until ${steps.join(', ')}${covered ? ' (the window was covered)' : ''} | ${memory()}`);
  if (q.has('perftest')) void selfTest();

  if (import.meta.env.DEV) {
    (window as unknown as { __game: unknown }).__game = { app, game, input, monitor, device: info, post, play, auto, measureFrame, measureScreen, worlds, tune, viewmodel, fx, camera, store, atmosphere, menu, lobby };
  }
}

void boot();
