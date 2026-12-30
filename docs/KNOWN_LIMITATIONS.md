# Known limitations

Updated 2026-12-30, after the new light, shadows, smoke, ragdolls and overtime.

## Online play
- **No visibility culling.** Every client receives every player's position, so a modified client could show enemies through walls. The server does check movement, fire rate, ammo, hits and money itself.
- One Node process holds all matches. There are no accounts, saved stats, ranks or regions. Names are not protected: two people can use the same one in the lobby.
- The online count is the number of open pages, so two tabs count twice.
- A player who loses the connection has to join again and starts with fresh stats, except in a hosted match. There the seat belongs to the browser: from another browser or computer it cannot be taken back.
- Hosted matches have no substitutes for a kept seat and no bracket, and a server restart loses running matches.
- The newer maps (Temple, Polar, Office II) were checked for routes, walking times and light, and with bots. Their balance has not been tested by people.
- Lag compensation rewinds at most 15 ticks (250 ms). Above that, players have to lead their targets.
- WebSocket runs over TCP, so packet loss shows as a short stall, not as a skipped update.
- Tested with two browsers and about 85 ms round trip, and with simulated jitter in unit tests. Eight hosted matches at once (80 simulated players on one machine, 40 s) ran without a lost connection, with 99 % of snapshots at most 45 ms apart, at about 6 % of one core and 12 KB/s for each player. Not yet tested with ten people on real connections.

## Gameplay against CS
- Not implemented: ladders, water, molotovs, weapon skins, friendly fire, voice. Overtime exists only in hosted matches; elsewhere the round after 7:7 decides.
- Bots hold sites, attack as a group, plant, defuse and throw HE and flash grenades. They smoke the bomb site when it is in view, but know no other smoke spots, and do not save weapons on purpose.
- Bot against bot, terrorists won about 59 % of rounds (240 rounds, normal skill). This was measured before bots used smoke.

## Art and sound
- Hitboxes are fixed boxes, not the animated limbs. An arm or leg in mid-stride can stick out of its box.
- Bodies fall as ragdolls, computed by each client for itself, so two players can see the same body lie differently.
- Guns, reloads, steps, bullet impacts and explosions are recordings from free packs, but not of the exact guns in the game. Knife swings, zoom, interface and bomb sounds are synthesized.
- Light on the map is baked ahead of time (12 units per texel). Players and guns take their light from a baked grid of points. Players cast a shadow made of simple rods, only on the ground under them: it does not climb walls or crates. Props that move cast none.

## Browser
- Ctrl+W and similar shortcuts cannot be blocked outside fullscreen. The page asks before closing if crouch is held; V also crouches.
- The binds follow CS 1.6. The buy screen shows only weapons the game has. Not implemented: spray logo (T), night vision (N), voice (K), command menu (H). The flashlight is only visible to its owner.
- The game adapts to the computer, but cannot promise a frame rate. While a map loads it measures the screen and the graphics card, and picks the resolution, the edge smoothing and plain or full shading. In play it lowers resolution (down to half per side) or effects when frames come late. Below that floor, frames are still lost. Turning off "Keep the frame rate steady" in the settings disables all of this except the plain shading of Low quality.
- WebGPU is used where the browser has it, WebGL 2 otherwise. A browser with neither cannot run the game. Only Chrome on macOS has been tested.
- Raw mouse input is Chromium only and needs HTTPS or localhost. Other browsers use the system's mouse acceleration.
- After Esc, Chrome refuses to lock the pointer again for about one second.
- Not tested in Firefox, Safari, on Windows or on a real weak GPU. A weak one was only imitated on a Mac, with 16 times the pixels and with slow scripts.
- When the graphics card is reset (sleep, driver update), the page reloads: the game keeps no copy of textures and models in memory.
- The first visit downloads about 74 MB (models and 1K textures).

## Measured
Apple M4, headless Chrome with the real GPU, 1920x1080, ten-player offline match, 8 s:

| Backend | fps | p50 | p99 | worst frame |
|---|---|---|---|---|
| WebGPU, uncapped | 415 to 548 | 1.4 to 2.2 ms | 7.7 to 9.5 ms | 36 to 58 ms |
| WebGL 2, uncapped | 244 | 3.9 ms | 10.5 ms | 27.5 ms |

Medium quality, device pixel ratio 1. In normal use the browser caps the rate at the display's refresh rate.

Server: a ten-bot match costs 0.03 to 0.06 ms per 16.7 ms tick on average.
