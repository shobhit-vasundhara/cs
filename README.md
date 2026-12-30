<div align="center">

<a href="https://cs-pyey.onrender.com/"><img src="docs/screenshots/loading.jpg" width="100%" alt="Sandline: three soldiers in front of a desert sunset"></a>

# Sandline

**A 5 against 5 shooter that runs in your browser. No download, no account.**

### [▶ Play now](https://cs-pyey.onrender.com/)

</div>

Two teams, one bomb, and rounds that can turn on a single shot. Sandline brings the feel of the classic Counter-Strike days to a web page: open the link, pick a name and you are in. Send the same link to your friends and they are in too.

![A firefight in the desert town](docs/screenshots/fight-dust2.jpg)

## What you can do

- **Jump straight in.** *Play Now* finds an open match or starts one. Bots fill the empty places and leave as people join.
- **Play with friends.** Open your own match and share its link or five-letter code. Make it private if you like.
- **Host a tournament.** Real players only, up to five on each side. You decide when it starts, full or not. Sides are then locked, and a player who loses the connection keeps the seat, money and score.
- **Practice alone.** Play against bots on easy, normal or hard, with one to five players in a team.
- **Meet people.** See who is online, chat, and invite anyone to your match with one click.
- **Watch.** Follow a match as a spectator, if its host allows it.

![Creating a match, with the online list on the right](docs/screenshots/create-match.jpg)

## Two ways to play

**Bomb defusal.** The terrorists plant the bomb at A or B, the counter-terrorists stop them or defuse it. You earn money every round and spend it on better gear. First to 8 rounds wins, and a hosted match that stands at 7:7 goes into overtime.

**Team deathmatch.** Quick fights and quick returns. The team with more kills wins.

## Five maps

| | |
|:---:|:---:|
| ![Dust II](docs/screenshots/map-dust2.jpg)<br>**Dust II**<br>Desert town with long and short fights | ![Foundry](docs/screenshots/map-foundry.jpg)<br>**Foundry**<br>Old steelworks, small and close |
| ![Temple](docs/screenshots/map-temple.jpg)<br>**Temple**<br>Ruins in the jungle, lit by torches | ![Polar](docs/screenshots/map-polar.jpg)<br>**Polar**<br>Snowed-in trains under the northern lights |

![Office 2](docs/screenshots/map-office.jpg)

<p align="center"><b>Office 2</b><br>A real company floor turned into a map: lounge, cabins, desks and the infinity desk</p>

## Choose your gear

Pistols, a submachine gun, rifles, the big sniper rifle and, of course, the knife. Add armor, a defuse kit, and grenades that explode, blind or fill a doorway with smoke. Every gun has its own recoil, speed and price.

![The buy menu](docs/screenshots/buy-menu.jpg)

| | |
|:---:|:---:|
| ![Looking through the sniper scope](docs/screenshots/sniper-scope.jpg)<br>Line up the shot | ![Firing in the jungle temple](docs/screenshots/fight-temple.jpg)<br>Or go in with a rifle |

## The little things

- Radar, kill messages, radio calls and a full scoreboard, just as you remember them
- Shadows, thick smoke, bodies that fall naturally, and recorded gun and footstep sounds
- Votes and chat commands: type `/` in the chat to change the map, the mode or the teams
- Adjusts its picture to your computer, to stay smooth on slower ones

![The scoreboard](docs/screenshots/scoreboard.jpg)

## Controls

| Key | Action |
|---|---|
| **W A S D** | Move |
| **Mouse** | Look, fire, and scope with the right button |
| **Space** / **Ctrl** / **Shift** | Jump / crouch / walk quietly |
| **R** | Reload |
| **E** | Plant or defuse the bomb |
| **B** | Buy menu |
| **1** to **5** or the wheel | Change weapon |
| **Tab** | Scoreboard |
| **Y** / **U** | Chat with everyone / with your team |
| **P** | Ready. As the host: start the match, or go on after a pause |

You need a computer with a mouse and keyboard. Chrome works best. The first visit loads about 50 MB, later visits are much quicker.

## How it is built

Sandline is a real 3D game made with web technology only, so there is nothing to install.

- **The picture** is drawn by [PlayCanvas](https://playcanvas.com/), a 3D engine for the browser, using your graphics card.
- **The match** runs on one server that decides every hit, every purchase and every score. Your screen reacts at once and stays in step with it.
- **The bots** find their own way around each map, attack together, plant, defuse and throw grenades.
- **The maps** are original layouts described in code. Their light is worked out ahead of time, which keeps the game fast.
- **Models, textures and sounds** come from artists who share their work freely. They are all named in the [credits](apps/client/public/assets/LICENSES.md).

It is written in TypeScript, with Node.js on the server.

### Run it yourself

```sh
npm install
npm run host
```

Then open the address it prints. Friends on the same network can join with the network address shown there.

More to read: [guide for hosts and developers](docs/GUIDE.md) · [technical design](docs/TECHNICAL_DESIGN.md) · [known limitations](docs/KNOWN_LIMITATIONS.md)

---

<sub>Sandline is a fan-made game inspired by Counter-Strike. It is not connected with Valve.</sub>
