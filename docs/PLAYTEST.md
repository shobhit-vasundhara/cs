# Playtest checklist — Phase 2 (movement)

Run `npm run dev`, open http://localhost:5288/?map=dev_range and choose **Practice offline**. Turn on **Show speed** in the settings.
The number under the crosshair is horizontal speed in units/s.

| # | Do this | Expect |
|---|---|---|
| 1 | Hold W on flat ground | Speed settles at **250** in about 0.3 s |
| 2 | Hold Shift+W | Speed is **130** |
| 3 | Hold Ctrl+W (or V+W) | View lowers smoothly over 0.4 s; speed is **83** |
| 4 | Run at 250 and release all keys | Speed reaches 0 in about 0.55 s |
| 5 | Strafe D at 250, then tap A | Stops in about 0.15 s (counter-strafe) |
| 6 | Hold Space | Exactly one jump; you do not jump again until you re-press |
| 7 | Jump twice quickly while running | The second jump is noticeably slower (stamina) |
| 8 | North: stairs | Smooth climb with no view jerk; you reach the landing (y 128) |
| 9 | Step blocks 16 / 18 / 20 | 16 and 18 step up; 20 needs a jump |
| 10 | Crates 32 / 40 / 56 / 72 | 32 and 40 by jump; 56 only by crouch-jump (jump, then crouch at once); 72 never |
| 11 | East: shallow ramp | Walk up to the 96-high platform |
| 12 | East: steep metal ramp | You cannot walk up; you slide back |
| 13 | West: tunnel | Blocked standing; passable crouched; releasing crouch inside keeps you crouched |
| 14 | West: 56-wide door | Passable; the 32-wide hull fits |
| 15 | Mouse flicks | No smoothing, no acceleration, pitch stops at ±89°, no roll |
| 16 | Press Esc | The menu opens and movement stops; click Resume Game to go on |
| 17 | F3 | Toggles the perf panel |
| 18 | `?gfx=webgl2` and `?gfx=webgpu` | Both render; the panel header shows the backend |

# Playtest checklist: a match

Run `npm run host`. Open the game in two browsers, enter a name in each, and click Invite next to the other player's name.

- [ ] The online count and list are the same in both. Chat arrives. The invite card works by mouse, and with J or K during a match.
- [ ] Only the page opened through localhost shows IP addresses.
- [ ] No names float over players. The name shows only with the crosshair on someone, and not through smoke.
- [ ] Both players see each other move smoothly. The bottom right shows the ping and match code.
- [ ] Tapping is accurate, spraying climbs, running shots miss. A headshot shows a gold hit marker, a kill a red one.
- [ ] Shots leave holes, dust and tracers, and pass through thin wood.
- [ ] R reloads: magazine out, magazine in, bolt. Switching weapons cancels it.
- [ ] B opens the buy menu during freeze time and early in the round. Money goes down.
- [ ] Hold Mouse 1 with a grenade to pull the pin, release to throw. Mouse 2 lobs it.
- [ ] A flashbang whites out the screen and rings, less when you look away. Smoke blocks sight.
- [ ] Hold E on a site to plant. The bomb beeps faster. Hold E next to it to defuse; a kit halves the time.
- [ ] Enemies show a red outline and never through walls; teammates show a green arrow through walls.
- [ ] While dead: Mouse 1 and 2 switch player, Space switches the view; the online free camera opens only when no teammate is alive.
- [ ] Buy screen: each purchase shows a green message with the price and joins "Bought this round". Also with the screen closed (F1, F2, comma, period).
- [ ] Buy screen: click buys, right click sells for the full price, a used item cannot be sold.
- [ ] After death the camera shows the killer, then a teammate; click changes teammate.
- [ ] Someone who is shot flinches away from the shot. A body falls with the shot and lies on the ground, not in it.
- [ ] Players have a shadow under them, also in the shade. Feet do not slide when someone turns on the spot.
- [ ] Hosted match at 7:7: "Overtime" appears, sides switch every round, and two rounds ahead wins.
- [ ] Teams switch at half time and the score follows. The match ends at 8 rounds and restarts.
- [ ] Y and U open chat. Esc opens the menu: change team, invite, disconnect.
- [ ] Decline an invite with K: the sender reads it, the button says Invite again, and the next invite arrives at once.
- [ ] As host type `/map foundry` in the warm-up: everybody loads the new map and keeps the side. Someone else typing it is refused.
- [ ] Find Servers: type the address of the host, for example `192.168.1.20`, and press Connect.
- [ ] Hosted match: with three browsers, only the creator's P starts the match, and only once both sides have a player. Turn off one player's network for 20 seconds: the page returns by itself and the next round has waited. The result is in `results.jsonl`.
- [ ] Closing one browser removes that player and a bot takes the place.
- [ ] Every gun sounds different, near and far. Steps change on sand, stone, wood, metal, snow, grass and carpet. A pistol reload sounds lighter than a rifle reload.
- [ ] Open `/?perftest` on a Windows computer and leave the window in front. It ends by itself after 15 seconds of play, and `perf.log` has a `play` line and no `error` or `crash` line. `&map=<name>` picks the map.
