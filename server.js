// CS-Clone game server: static file host + authoritative game state over WebSockets.
// Dependencies: ws (WebSocket server), three (served to the client, not used server-side).
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 8087;

const MAP = JSON.parse(fs.readFileSync(path.join(__dirname, 'shared/map.json'), 'utf8'));

// --- Weapon data (authoritative damage/prices; keep in sync with public/js/weapons.js) ---
const WEAPONS = {
  knife:  { price: 0,    dmg: 40,  headMul: 2 },
  glock:  { price: 0,    dmg: 26,  headMul: 4 },
  usp:    { price: 0,    dmg: 30,  headMul: 4 },
  deagle: { price: 700,  dmg: 53,  headMul: 4 },
  ak47:   { price: 2700, dmg: 36,  headMul: 4 },
  m4a4:   { price: 3100, dmg: 33,  headMul: 4 },
  awp:    { price: 4750, dmg: 115, headMul: 4 },
  hegrenade: { price: 300 }
};

const PHASE = { WAITING: 'waiting', BUY: 'buy', LIVE: 'live', END: 'end' };
const BUY_TIME = 10, ROUND_TIME = 120, END_TIME = 5;
const START_MONEY = 800, MAX_MONEY = 16000;
const KILL_REWARD = 300, WIN_REWARD = 3250, LOSS_REWARD = 1400;

// --- Static file server ---
const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json', '.obj': 'text/plain', '.wasm': 'application/wasm'
};

const httpServer = http.createServer((req, res) => {
  let urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';

  let filePath;
  if (urlPath === '/vendor/three.module.js') {
    filePath = path.join(__dirname, 'node_modules/three/build/three.module.js');
  } else if (urlPath.startsWith('/vendor/addons/')) {
    filePath = path.join(__dirname, 'node_modules/three/examples/jsm/', urlPath.slice('/vendor/addons/'.length));
  } else if (urlPath.startsWith('/shared/')) {
    filePath = path.join(__dirname, urlPath);
  } else {
    filePath = path.join(__dirname, 'public', urlPath);
  }
  // Prevent path traversal
  if (!filePath.startsWith(__dirname)) { res.writeHead(403); res.end(); return; }

  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    res.end(data);
  });
});

// --- Game state ---
let nextId = 1;
let nextNadeId = 1;
const players = new Map(); // id -> player
const grenades = new Map(); // id -> {id, p:[x,y,z], v:[x,y,z], owner, fuse}
let phase = PHASE.WAITING;
let phaseEnds = 0;      // ms timestamp
let scores = { T: 0, CT: 0 };
let roundLive = false;  // both teams had players at round start (elimination wins count)

function now() { return Date.now(); }

function send(p, msg) {
  if (p.ws.readyState === 1) p.ws.send(JSON.stringify(msg));
}
function broadcast(msg, exceptId = null) {
  const s = JSON.stringify(msg);
  for (const p of players.values()) if (p.id !== exceptId && p.ws.readyState === 1) p.ws.send(s);
}

function teamCounts() {
  let t = 0, ct = 0;
  for (const p of players.values()) { if (p.team === 'T') t++; else if (p.team === 'CT') ct++; }
  return { t, ct };
}
function aliveCounts() {
  let t = 0, ct = 0;
  for (const p of players.values()) if (p.alive) { if (p.team === 'T') t++; else ct++; }
  return { t, ct };
}

function pickSpawn(team) {
  const list = MAP.spawns[team];
  const used = [...players.values()].filter(p => p.alive).map(p => p.pos);
  // Prefer a spawn not too close to an alive player
  for (const s of list) {
    if (!used.some(u => (u[0]-s[0])**2 + (u[2]-s[2])**2 < 1.5)) return s;
  }
  return list[Math.floor(Math.random() * list.length)];
}

function spawnPlayer(p) {
  const s = pickSpawn(p.team);
  p.pos = [s[0], s[1], s[2]];
  p.hp = 100;
  p.alive = true;
  send(p, { t: 'spawn', p: p.pos, hp: 100 });
}

function startRound() {
  grenades.clear();
  phase = PHASE.BUY;
  phaseEnds = now() + BUY_TIME * 1000;
  const c = teamCounts();
  roundLive = c.t > 0 && c.ct > 0;
  for (const p of players.values()) spawnPlayer(p);
  broadcast({ t: 'round', phase, ends: phaseEnds, scores });
  console.log(`[round] buy phase. T:${c.t} CT:${c.ct} score ${scores.T}-${scores.CT}`);
}

function goLive() {
  phase = PHASE.LIVE;
  phaseEnds = now() + ROUND_TIME * 1000;
  broadcast({ t: 'round', phase, ends: phaseEnds, scores });
}

function endRound(winner, reason) {
  if (phase === PHASE.END) return;
  phase = PHASE.END;
  phaseEnds = now() + END_TIME * 1000;
  if (winner) {
    scores[winner]++;
    for (const p of players.values()) {
      p.money = Math.min(MAX_MONEY, p.money + (p.team === winner ? WIN_REWARD : LOSS_REWARD));
      send(p, { t: 'money', money: p.money });
    }
  }
  broadcast({ t: 'round', phase, ends: phaseEnds, scores, winner, reason });
  console.log(`[round] end: ${winner || 'none'} wins (${reason})`);
}

function checkElimination() {
  if (phase !== PHASE.LIVE || !roundLive) return;
  const a = aliveCounts();
  const c = teamCounts();
  if (c.t > 0 && a.t === 0) endRound('CT', 'Terrorists eliminated');
  else if (c.ct > 0 && a.ct === 0) endRound('T', 'Counter-Terrorists eliminated');
}

function applyDamage(target, dmg, attacker, weapon) {
  if (!target.alive || phase === PHASE.END) return;
  target.hp -= dmg;
  send(target, { t: 'dmg', hp: Math.max(0, target.hp), from: attacker ? attacker.id : 0 });
  if (attacker) send(attacker, { t: 'hitConfirm', id: target.id, dmg });
  if (target.hp <= 0) {
    target.alive = false;
    target.deaths++;
    if (attacker && attacker.id !== target.id) {
      attacker.kills++;
      attacker.money = Math.min(MAX_MONEY, attacker.money + KILL_REWARD);
      send(attacker, { t: 'money', money: attacker.money });
    }
    broadcast({ t: 'die', id: target.id, by: attacker ? attacker.id : 0, weapon });
    checkElimination();
  }
}

function inBuyZone(p) {
  const z = MAP.buyZones[p.team];
  if (!z) return false;
  return p.pos[0] >= z.x1 && p.pos[0] <= z.x2 && p.pos[2] >= z.z1 && p.pos[2] <= z.z2;
}

// --- Grenade simulation (server-authoritative, simple AABB bounce physics) ---
const NADE_R = 0.13, NADE_GRAV = 18, NADE_REST = 0.45, NADE_FRICTION = 0.6;

function simGrenade(g, dt) {
  g.fuse -= dt;
  g.v[1] -= NADE_GRAV * dt;
  for (let axis = 0; axis < 3; axis++) {
    g.p[axis] += g.v[axis] * dt;
  }
  // Ground
  if (g.p[1] < NADE_R) {
    g.p[1] = NADE_R;
    if (Math.abs(g.v[1]) > 1) g.v[1] = -g.v[1] * NADE_REST; else g.v[1] = 0;
    g.v[0] *= 1 - NADE_FRICTION * dt * 4;
    g.v[2] *= 1 - NADE_FRICTION * dt * 4;
  }
  // Boxes
  for (const b of MAP.boxes) {
    const hx = b.s[0] / 2 + NADE_R, hy = b.s[1] / 2 + NADE_R, hz = b.s[2] / 2 + NADE_R;
    const dx = g.p[0] - b.p[0], dy = g.p[1] - b.p[1], dz = g.p[2] - b.p[2];
    if (Math.abs(dx) < hx && Math.abs(dy) < hy && Math.abs(dz) < hz) {
      const px = hx - Math.abs(dx), py = hy - Math.abs(dy), pz = hz - Math.abs(dz);
      if (px < py && px < pz) { g.p[0] = b.p[0] + Math.sign(dx) * hx; g.v[0] = -g.v[0] * NADE_REST; }
      else if (py < pz)       { g.p[1] = b.p[1] + Math.sign(dy) * hy; g.v[1] = -g.v[1] * NADE_REST; }
      else                    { g.p[2] = b.p[2] + Math.sign(dz) * hz; g.v[2] = -g.v[2] * NADE_REST; }
    }
  }
  if (g.fuse <= 0) {
    grenades.delete(g.id);
    broadcast({ t: 'boom', id: g.id, p: g.p });
    // AOE damage (no line-of-sight check - documented simplification)
    const owner = players.get(g.owner);
    for (const p of players.values()) {
      if (!p.alive) continue;
      const d = Math.sqrt((p.pos[0]-g.p[0])**2 + (p.pos[1]+0.9-g.p[1])**2 + (p.pos[2]-g.p[2])**2);
      if (d < 8) {
        const dmg = Math.round(90 * (1 - d / 8));
        if (dmg > 0) applyDamage(p, dmg, owner && owner.team !== p.team ? owner : (p === owner ? owner : null), 'hegrenade');
      }
    }
  }
}

// --- WebSocket handling ---
const wss = new WebSocketServer({ server: httpServer });

wss.on('connection', (ws) => {
  const id = nextId++;
  let player = null;

  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!player && m.t !== 'join') return;

    switch (m.t) {
      case 'join': {
        if (player) return;
        let team = m.team;
        const c = teamCounts();
        if (team !== 'T' && team !== 'CT') team = c.t <= c.ct ? 'T' : 'CT';
        player = {
          id, ws, name: String(m.name || 'Player').slice(0, 16), team,
          pos: [0, 0, 0], yaw: 0, pitch: 0, crouch: false,
          hp: 100, alive: false, money: START_MONEY, kills: 0, deaths: 0,
        };
        players.set(id, player);
        send(player, {
          t: 'init', id, team, money: player.money,
          phase, ends: phaseEnds, scores,
          players: [...players.values()].map(serializePlayer)
        });
        broadcast({ t: 'joined', player: serializePlayer(player) }, id);
        spawnPlayer(player);
        console.log(`[join] #${id} ${player.name} -> ${team}`);
        if (phase === PHASE.WAITING) {
          const cc = teamCounts();
          if (cc.t > 0 && cc.ct > 0) startRound();
        }
        break;
      }
      case 'state': { // client-authoritative movement (documented simplification)
        if (!player.alive) break;
        if (Array.isArray(m.p) && m.p.length === 3 && m.p.every(Number.isFinite)) player.pos = m.p;
        if (Number.isFinite(m.yaw)) player.yaw = m.yaw;
        if (Number.isFinite(m.pitch)) player.pitch = m.pitch;
        player.crouch = !!m.crouch;
        player.weapon = typeof m.w === 'string' ? m.w : player.weapon;
        break;
      }
      case 'fire': {
        if (!player.alive || phase === PHASE.BUY || phase === PHASE.WAITING) break;
        const w = WEAPONS[m.w];
        if (!w || !w.dmg) break;
        // Relay shot to others for tracers + positional audio
        broadcast({ t: 'fire', id: player.id, w: m.w, o: m.o, e: m.e }, player.id);
        if (m.hit && players.has(m.hit.id)) {
          const target = players.get(m.hit.id);
          // Loose server validation: target alive, max plausible range
          if (target.alive && target.id !== player.id) {
            const d2 = (target.pos[0]-player.pos[0])**2 + (target.pos[2]-player.pos[2])**2;
            if (d2 < 120 * 120) {
              const dmg = Math.round(w.dmg * (m.hit.part === 'head' ? w.headMul : 1));
              applyDamage(target, dmg, player, m.w);
            }
          }
        }
        break;
      }
      case 'nade': {
        if (!player.alive || phase !== PHASE.LIVE && phase !== PHASE.END) break;
        if (!Array.isArray(m.p) || !Array.isArray(m.v)) break;
        const g = {
          id: nextNadeId++, owner: player.id,
          p: m.p.map(Number), v: m.v.map(Number), fuse: 2.2
        };
        // Clamp throw speed
        const sp = Math.hypot(...g.v);
        if (sp > 22) g.v = g.v.map(c => c / sp * 22);
        grenades.set(g.id, g);
        broadcast({ t: 'nadeSpawn', id: g.id, p: g.p });
        break;
      }
      case 'buy': {
        const w = WEAPONS[m.w];
        if (!w) break;
        const canBuy = (phase === PHASE.BUY || (phase === PHASE.LIVE && phaseEnds - now() > (ROUND_TIME - 15) * 1000)) && inBuyZone(player);
        if (!canBuy) { send(player, { t: 'buyResult', ok: false, reason: 'Not in buy zone / buy time over' }); break; }
        if (player.money < w.price) { send(player, { t: 'buyResult', ok: false, reason: 'Not enough money' }); break; }
        player.money -= w.price;
        send(player, { t: 'buyResult', ok: true, w: m.w, money: player.money });
        break;
      }
      case 'step': { // remote footstep audio relay
        if (player.alive) broadcast({ t: 'step', id: player.id, p: player.pos }, player.id);
        break;
      }
    }
  });

  ws.on('close', () => {
    if (!player) return;
    players.delete(id);
    broadcast({ t: 'left', id });
    console.log(`[leave] #${id} ${player.name}`);
    const c = teamCounts();
    if (c.t === 0 || c.ct === 0) {
      phase = PHASE.WAITING;
      broadcast({ t: 'round', phase, ends: 0, scores });
    } else {
      checkElimination();
    }
  });
});

function serializePlayer(p) {
  return {
    id: p.id, name: p.name, team: p.team, pos: p.pos, yaw: p.yaw, pitch: p.pitch,
    crouch: p.crouch, hp: p.hp, alive: p.alive, kills: p.kills, deaths: p.deaths, weapon: p.weapon || 'glock'
  };
}

// --- Main loop: 30Hz physics, 15Hz snapshots ---
let lastTick = now();
let snapAccum = 0;
setInterval(() => {
  const t = now();
  const dt = Math.min(0.1, (t - lastTick) / 1000);
  lastTick = t;

  for (const g of [...grenades.values()]) simGrenade(g, dt);

  // Phase timers
  if (phase === PHASE.WAITING) {
    const c = teamCounts();
    if (c.t > 0 && c.ct > 0) startRound(); // heal stuck-waiting with both teams present
  }
  if (phase === PHASE.BUY && t >= phaseEnds) goLive();
  else if (phase === PHASE.LIVE && t >= phaseEnds) endRound('CT', 'Time ran out');
  else if (phase === PHASE.END && t >= phaseEnds) {
    const c = teamCounts();
    if (c.t > 0 && c.ct > 0) startRound();
    else { phase = PHASE.WAITING; broadcast({ t: 'round', phase, ends: 0, scores }); }
  }

  snapAccum += dt;
  if (snapAccum >= 1 / 15) {
    snapAccum = 0;
    broadcast({
      t: 'snap',
      phase, ends: phaseEnds,
      players: [...players.values()].map(serializePlayer),
      nades: [...grenades.values()].map(g => ({ id: g.id, p: g.p }))
    });
  }
}, 1000 / 30);

httpServer.listen(PORT, () => {
  console.log(`CS-Clone server running: http://localhost:${PORT}`);
  console.log('Open in two or more browser windows to play multiplayer.');
});
