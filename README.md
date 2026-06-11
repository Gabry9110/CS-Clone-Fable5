# CS-Clone

![Gameplay](docs/gameplay.gif)

*Actual gameplay: two AI bots (opt-in `?demo=` mode) fighting over mid — Desert Eagle
duel, HE grenade explosion, kill feed and round win. Recorded by the model itself in
headless Brave; see "The test" below.*

> **⚡ This project is a one-shot test of Anthropic's Claude Fable 5 model** (`claude-fable-5`,
> running in Claude Code). The entire game — server, client, procedural assets, tests and
> this README — was written by the model in a single session from the single prompt below,
> with no human-written code.

## The test

**Prompt used:**

> Create a fully working complete clone of the game Counter-Strike from scratch. Write all necessary code and either generate procedurally simple placeholder assets (textures, sounds, 3D models) or search for freely usable ones (include attribution comments). The engine or framework you choose must support real-time 3D rendering with low-latency input, handle network multiplayer with client-server architecture (at least two players), implement projectile physics for bullets and grenades with collision detection, provide first-person character controls including crouch, jump, and weapon aiming, load common 3D model formats (e.g., OBJ, glTF) and texture files, play positional audio for footsteps and gunshots, and run on a typical Windows/Linux/macOS desktop without requiring paid or proprietary tools beyond a standard compiler/runtime/browser. Ensure the game includes a basic map with walls, buy zone, two teams (Terrorist/Counter-Terrorist), various weapon types (e.g. Desert Eagle, AK-47...), simple hit detection, round reset logic, and a scoreboard. The code must be self-contained, buildable, and playable as a single executable or launch script. Document any external dependencies clearly.

**What the model did**, in order:

1. Chose the stack on its own: browser client (Three.js/WebGL) + Node.js authoritative
   WebSocket server — the lightest setup that satisfies every constraint cross-platform.
2. Wrote ~1,850 lines across 10 files: game server with round state machine, economy and
   server-side grenade physics; client with FPS controller, AABB collision, hitscan
   shooting with per-part hitboxes, snapshot interpolation, HUD/buy menu/scoreboard;
   all assets generated procedurally (canvas textures, WebAudio-synthesized sounds,
   box-built character models) so nothing needs attribution.
3. Wrote its own headless integration test (`test/smoke.js`) that connects two fake
   players over WebSockets and asserts the full game flow: join → buy validation →
   round start → movement sync → headshot kill → economy rewards → round reset →
   grenade throw/bounce/explosion → disconnect handling. 25 checks total.
4. The first test run found **one real bug** (the server updated player money on round
   end but never notified clients) and one wrong test assertion (it expected other
   players *not* to receive shot events — they must, for positional audio). The model
   fixed both and re-ran to green.

**Time taken:** about **25 minutes** wall clock (2026-06-10, 19:43–20:08), including
`npm install`, the debugging cycle, and three full smoke-test runs (each waits out real
10 s buy phases and grenade fuses). The game logic was never opened in a browser by the
model — verification was entirely headless; the human confirmed it plays.

**Notes & caveats:** the model deliberately documented its shortcuts instead of hiding
them (see *Documented simplifications* at the bottom) — e.g. movement is
client-authoritative and bullets are hitscan (as in real CS) while grenades get full
server-side ballistics. Total dependency footprint: two MIT npm packages.

### Follow-up (second prompt)

The gameplay GIF above, the Windows `run.ps1` launcher and the Node.js checks in both
launch scripts came from a **second prompt** ("add a GIF with gameplay footage, a
PowerShell run script, and Node.js checks in both scripts"), which took about
**40 minutes** — most of it spent getting the footage. To record it, the model:

1. Added an **opt-in** demo mode (`?demo=T|CT` URL parameter — completely inert in
   normal play) where a bot buys weapons, navigates the mid chokepoint, aims with
   line-of-sight checks, fires in bursts, strafes and throws grenades.
2. Wrote `test/capture-gif.js`: launches headless Brave (flatpak) with software WebGL,
   connects two bot tabs via puppeteer-core, waits out round 1 so the bots have money
   for gear, captures ~290 frames at 20 fps from one bot's POV, and assembles the GIF
   with ffmpeg palette encoding.
3. Debugged two real issues along the way: browsers freeze `requestAnimationFrame` in
   background tabs (the unfocused bot stood at spawn until the game loop was switched
   to a timer in demo mode), and a server bug where a round never restarted if the
   server entered the waiting state with both teams already connected — found because
   the first recording attempt hit exactly that state, and fixed in `server.js`.

The footage is a genuine multiplayer match: two browser clients, WebSocket server,
server-validated damage, economy and round flow — nothing staged.

---

A from-scratch, Counter-Strike-style multiplayer first-person shooter. Browser client
(Three.js, WebGL) + Node.js authoritative game server (WebSockets). All assets are
**procedurally generated at runtime** — textures via `<canvas>`, sounds via WebAudio
sample synthesis, character models built from primitives. No third-party art assets
are bundled, so no attribution is required (see *External models* below if you add your own).

## Requirements / external dependencies

- **Node.js** ≥ 18 (free, MIT-licensed runtime) — https://nodejs.org
- **npm packages** (installed automatically by `npm install`):
  - [`three`](https://www.npmjs.com/package/three) (MIT) — 3D rendering, glTF/OBJ loaders, positional audio
  - [`ws`](https://www.npmjs.com/package/ws) (MIT) — WebSocket server
- A modern browser (Chrome/Firefox/Edge/Safari) on Windows, Linux or macOS.

Nothing else. No engine editor, no paid tools.

*Dev-only (not needed to play):* regenerating the README GIF with
`test/capture-gif.js` additionally uses `puppeteer-core` (installed as a
devDependency), `ffmpeg`, and any Chromium-based browser (defaults to the Brave
flatpak; override with `BROWSER_CMD`).

## Run

```sh
./run.sh            # Linux/macOS: installs deps on first run, then starts the server
.\run.ps1           # Windows (PowerShell)
# or manually:
npm install
npm start
```

Both launch scripts check that Node.js is installed and install the npm
dependencies automatically on first run.

Then open **http://localhost:8087** in *two or more* browser windows/machines.
Put at least one player on each team — the first round starts automatically.
To play over LAN, other machines connect to `http://<your-ip>:8087` (set the `PORT` env var to change it).

## Controls

| Key | Action |
|---|---|
| WASD | Move |
| Mouse | Aim, **LMB** fire, **RMB** aim-down-sights / AWP scope |
| Space | Jump |
| Ctrl / C | Crouch |
| Shift | Walk (silent footsteps) |
| R | Reload |
| B | Buy menu (inside your team's buy zone, during buy time / first 15 s) |
| G | Throw HE grenade (if purchased) |
| 1 / 2 / 3 | Primary / pistol / knife |
| Tab (hold) | Scoreboard |

## Features

- **Client-server multiplayer**: Node.js server is authoritative over health, damage,
  money, buying, grenade physics, round phases and scores; broadcasts 15 Hz snapshots;
  clients interpolate remote players (100 ms buffer).
- **Map** `de_blockout`: walls, brick cover, stacked crates, mid chokepoint, T/CT spawns
  with marked **buy zones**.
- **Teams**: Terrorists vs Counter-Terrorists, auto-balance option.
- **Weapons**: Knife, Glock-18, USP-S, Desert Eagle, AK-47, M4A4, AWP (scoped),
  HE Grenade — with prices, magazine/reserve ammo, reload, fire-rate, spread,
  accumulating recoil, semi/full-auto.
- **Hit detection**: client raycast vs world + per-part hitboxes (headshot = 4× damage),
  validated server-side (alive check, range sanity); bullets are hitscan rays with
  collision detection (as in CS); **grenades are full server-simulated projectiles**
  with gravity, AABB bounce/restitution and area damage.
- **Round logic**: buy phase (10 s, frozen) → live (2 min) → end (5 s) → reset.
  Wins by elimination or time-out (CT). Money: $800 start, +$300/kill, +$3250 win,
  +$1400 loss. Respawn + ammo refill each round.
- **Scoreboard** (Tab): kills/deaths/HP per player, team scores; kill feed; HUD with
  health, money, ammo, round timer.
- **Positional audio**: synthesized gunshots, footsteps (running only — walking is
  silent), grenade bounces, explosions, hit/hurt feedback, round beeps; all spatialized
  with `THREE.PositionalAudio`.
- **First-person**: pointer-lock mouse look, crouch (lower eye/hitbox, slower),
  jump with gravity, ADS zoom, view-model with recoil kick and bob, tracers,
  muzzle-adjacent impact decals.

## External models (optional)

The client loads **glTF (.glb/.gltf) and OBJ** via Three.js loaders. Drop
`player_t.glb` / `player_ct.glb` (or `.obj`) into `public/assets/` and they replace
the procedural character models automatically. If you use third-party models, make
sure they are freely licensed (e.g. CC0/CC-BY) and add attribution here.

## Architecture

```
server.js            HTTP static host + WebSocket game server (authoritative state,
                     round state machine, grenade physics, damage/economy)
shared/map.json      Map geometry/spawns/buy zones, shared by server & client
public/index.html    UI: join screen, HUD, buy menu, scoreboard
public/js/main.js    Renderer, FPS controller, AABB movement collision, shooting,
                     networking, interpolation, effects, HUD logic
public/js/weapons.js Weapon stats (mirrored damage table in server.js)
public/js/assets.js  Procedural textures & character models, glTF/OBJ loading
public/js/audio.js   Procedural sound synthesis + positional playback
test/smoke.js        Headless 2-player integration test (25 checks)
test/capture-gif.js  Dev-only: records the README GIF via the ?demo bot mode
```

### Documented simplifications

- Movement is client-authoritative (server relays positions; cheap to run, not cheat-proof).
- Ammo accounting is client-side; damage and economy are server-side.
- Grenade explosion damage has no line-of-sight occlusion check.
- Players keep purchased weapons across rounds (no loss on death).
- Players joining mid-round spawn immediately rather than spectating.
