# Guide for hosts and developers

How to run, host and change Sandline. What the game is like: [front page](../README.md).

A multiplayer tactical FPS that runs in the browser. Movement, gun handling and rounds are modelled on Counter-Strike. The maps and code are original; models, textures and recorded sounds are CC0 or CC BY (see [credits](../apps/client/public/assets/LICENSES.md)).

## Play

```sh
npm install
npm run host        # builds the game and serves everything on port 5290
```

Open the address it prints. On the same network, friends can open the network address. Over the internet, put the server behind HTTPS (a reverse proxy or tunnel that supports WebSockets): browsers only allow raw mouse input on secure pages. Set `PORT` to change the port.

In the menu:

- **Play Now** joins an open match of the chosen type and map or starts one. In a match it starts, bots fill empty places and leave when people join.
- **Find Servers** lists the open matches of this server. The field below takes the five-letter code of a private match, or the address of another game server: `192.168.1.20`, `192.168.1.20:5290`, a name, or a whole invite link. Without a port, 5290 is used. The page asks that server first and goes there when it answers. **Favorites** keeps addresses and shows their matches, players and latency.
- **Create Server** starts an open or private match for real players only, without bots. You can walk about alone; the first round starts when both teams have a player.
- **A match you create** is a 5v5 for real players that you start yourself (see below).
- **Practice with Bots** starts an offline match. Choose the players per team and the bot skill.
- **Players online**, at the right, lists everyone with the page open, with a chat. Click Invite next to a name: if you are not in a match, one opens first. The other player gets a card and answers by mouse, or with J (join) and K (not now) during a match. After a refusal you can invite the same person again at once. When someone opens a match that is not private, the chat there says so, with a Join button.

### Hosted matches and tournaments

1. The organiser opens Create Server, picks map and game, and shares the five-letter code or the link. Tick Private to keep the match out of the list. Only its creator can watch, unless Allow spectators is ticked. Spectators see both teams, so leave it off if players could use it to look.
2. Players pick their side, up to five on each, and can press **P** to show that they are ready. The creator presses **P** to start, whenever they like: each side needs one player, not five. If the creator is gone, whoever has been there longest can start. Before that, everyone can walk about and shoot.
3. Sides are locked until the end. A player who loses the connection keeps the seat, money and score, and the page returns to the match by itself; it also works by joining again with the code in the same browser. The next round waits for them, up to 3 minutes for each player in a match, then goes on without them. Nobody else can take the seat. Latecomers can still join while a side has a free place. The host can also type `/pause` in bomb defusal: the match stops before the next round, and **P** or `/resume` goes on. While it stands still, a sign across the screen says why, how long at most, and who is missing.
4. The result appears on screen, in the server log and as a line in `results.jsonl` (set `RESULTS` to another path). After that the creator can press P for another match. There is no bracket: pair the winners yourself.
5. At 7:7 a hosted bomb match goes into overtime: sides switch every round, everyone starts each round with $10000, and two rounds ahead wins. After six extra rounds the next one decides. Team deathmatch that is level when the time runs out goes on for up to a minute, and the next kill wins.

Do not restart the server during a match: running matches are lost.

Player IP addresses appear in the server log and in the online list on the host's own machine (opened through localhost). Other players never receive them. Behind a proxy on the same machine, the proxy must send `X-Forwarded-For`, and should keep the original `Host` header.

Modes: bomb defusal (5v5, economy, half time, first to 8 rounds) and team deathmatch.

Maps, chosen in Play Now, Create Server and Practice, or with `/map` during a match:

- **de_dust2** (default) follows the classic desert layout: long doors, catwalk and short to A, upper and lower tunnels to B, mid doors to the CTs.
- **de_foundry** is a small steelworks for close fights, half as long and wide as de_dust2. A casting hall in the middle has a door on every side and a walkway above that leads over A in the container yard. B is the boiler room; store rooms and an alley go around.
- **de_temple** is a ruined city in the jungle. One winding lane decides B; mid, the arch and the apartments open on A.
- **de_polar** is two snowed-in goods yards side by side under the northern lights, full of wagons, with doors between them for quick changes of site.
- **de_office2** is the floor of a real company as one straight line, lit by lamps alone, its left and right sides alike: entry and lounge, four cabins, desk rows, and the desk shaped like a lying 8 at the end. The first cabin on the left is A, the first on the right is B. Shots and sight pass through the cabins' windows; people and grenades do not.

Your team is announced at spawn and carries green arrows. The score is at the top, and in detail on Tab. Enemies have a red outline, only where you can see them. While dead, or as a spectator (M, then 6), Mouse 1 and 2 switch player and Space switches between first person, third person and free camera. The free camera is not available online while your teammates are alive.

The buy screen (B) stays open: click to buy, right click to sell what you bought this round and have not used. By keyboard, press the number of a column, then the number of an item; 5 and 6 buy ammo. A message says what you bought and for how much, and the row below the items lists everything you bought this round.

## Controls

WASD move, Space jump, Ctrl or V crouch, Shift walk, Mouse 1 fire or throw, Mouse 2 scope, stab or short throw, R reload, E plant, defuse or swap gun, 1 to 5 or wheel or [ ] or Q weapons, G drop, F flashlight, B buy menu, O equipment, comma and period ammo, F1 auto-buy, F2 re-buy, Z X C radio, M choose team, Tab scoreboard, Y chat, U team chat, L inspect, J and K answer an invite, P in a warm-up: ready, or start as the creator, Esc menu, F3 performance.

### Chat commands

Press Y and type `/` or `!`. The line lists what fits, Tab completes it. `/menu` offers the most used ones by number, and `/map`, `/kick`, `/team`, `/mode` and `/invite` alone open a numbered list.

- Everyone: `/help`, `/menu`, `/team t|ct|auto|spec`, `/ready`, `/invite player`, `/connect IP or code`, `/name new name`, `/score`, `/timeleft`, `/rs`, `/yes`, `/no`
- Host of a match: `/map name`, `/mode bomb|tdm`, `/restart`, `/kick player`, `/start`, `/warmup`, `/pause`, `/resume`, `/move player t|ct|spec`, `/swap`, `/host player`, `/private on|off`, `/spectators on|off`
- In practice: also `/bots 1 to 5` and `/skill easy|normal|hard`

In a match from Play Now nobody is the host: there `/map`, `/mode`, `/restart` and `/kick` start a vote that more than half of the players must support within 30 seconds. While a hosted match is being played, sides, names and scores are fixed and the map cannot change; `/warmup` ends the match first. A removed player can return after a minute.

## Slow on Windows?

- Laptops with two graphics cards often give the browser the weak one. In Windows, open Settings, System, Display, Graphics, add your browser and choose High performance, then restart the browser.
- In the browser settings under System, "Use graphics acceleration when available" must be on.
- Play the built game (`npm run host`), not the development server. The server warns at the start when the build is older than the source; run `npm run build` then.
- Keep "Keep the frame rate steady" on in the video settings. It takes away pixels and effects when the computer falls behind.
- Small and old graphics cards (GeForce GT, Radeon HD, Intel HD and others that the last visit found slow) start with smaller pictures and plain shading. `?weak=0` in the address turns that off, `?weak=1` tries it anywhere.
- When every number in the `look` line is many times higher than on an earlier visit of the same computer, something else is using the graphics card: close other tabs, videos and programs, then restart the browser.
- To check a computer without playing, open `http://<address>:5290/?perftest` on it and leave the window in front for 15 seconds after loading. Bots play on one map, and the results go to the log below. `/?perftest&map=de_office2` picks the map.
- The server prints `[perf]` lines about every player's computer and adds them to `perf.log` in the project folder (the full one becomes `perf.old.log` at 10 MB). Other players never see them. The lines are:
  - `system`: Windows version, browser, processor threads, memory, graphics card, and why WebGPU is not used. `NO GRAPHICS CARD` means that graphics acceleration is off.
  - `start`, `map`: how long loading took, and how much memory the page holds.
  - `look`: how long one picture took in each quality that was tried at the start, and which one was chosen.
  - `play`: after 15 seconds of a match and then every minute, see below. `adjust`: the quality was changed during play.
  - `freeze`: the picture stood still for more than 150 ms, and which script or what else was the reason.
  - `error`, `warning`, `crash`: anything that failed, also when the game does not start at all.
- Browsers offer WebGPU only on https and on localhost. A computer that joins over `http://192.168…` therefore uses WebGL 2, which the game supports fully.
- A `play` line has frame rate, late frames, script time, graphics card, resolution, ping and memory. High script time means the processor is the slow part; low script time with a low frame rate means the graphics card is, or that the browser uses the wrong one.

## Develop

```sh
npm run dev         # game server on 5290 and client on http://localhost:5288
npm test            # simulation, netcode and server tests
npm run typecheck
npm run build
npm run bake        # light on the maps; run it after changing a map, its dressing or the sun (one map: npm run bake -- de_foundry; add --grid to redo only the light on players and guns)
```

- `packages/shared`: simulation, rules, bots and netcode. No browser or engine imports; the server, the client and offline play all run it.
- `apps/server`: Node server with match rooms over WebSocket on `/ws`, and the lobby (online list, chat, invites, server list) on `/lobby`.
- `apps/client`: PlayCanvas client.
- `tools/assets`: Blender scripts that convert the source models.

To add a map, describe its grid, floors and cover like `packages/shared/src/map/de-temple.ts` does (`map/layout.ts` builds it), list it in `map/index.ts`, give it a poster in `apps/client/src/ui/poster.ts` and a 480 x 270 screenshot in `apps/client/public/assets/maps/<name>.jpg`, and run `npm run bake -- <name>`. Its look (fog, sun, wall dressing) comes from `apps/client/src/render/themes.ts`. The tests check spawns, routes and light of every listed map.

Dev URL parameters: `?nomenu`, `?map=de_foundry|dev_range`, `?gfx=webgl2|webgpu`.

More: [design](TECHNICAL_DESIGN.md), [limitations](KNOWN_LIMITATIONS.md), [playtest list](PLAYTEST.md).
