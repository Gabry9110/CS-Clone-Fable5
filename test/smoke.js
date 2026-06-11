// Headless smoke test: connects two fake players, verifies round flow,
// shooting damage, kills, grenades, buying and round end. Run: node test/smoke.js
import WebSocket from 'ws';

const URL = 'ws://localhost:8087';
const log = (...a) => console.log(...a);
let failures = 0;
function check(cond, name) {
  log(`${cond ? 'PASS' : 'FAIL'}: ${name}`);
  if (!cond) failures++;
}

function makeClient(name, team) {
  const c = { name, team, msgs: [], state: {}, ws: new WebSocket(URL) };
  c.ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    c.msgs.push(m);
    if (m.t === 'init') { c.id = m.id; c.money = m.money; c.scores0 = m.scores; }
    if (m.t === 'spawn') c.pos = m.p;
    if (m.t === 'round') c.phase = m.phase;
    if (m.t === 'dmg') c.hp = m.hp;
    if (m.t === 'money') c.money = m.money;
    if (m.t === 'buyResult' && m.ok) c.money = m.money;
  });
  c.send = (m) => c.ws.send(JSON.stringify(m));
  c.got = (type) => c.msgs.filter(m => m.t === type);
  return new Promise((res) => c.ws.on('open', () => { c.send({ t: 'join', name, team }); res(c); }));
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const a = await makeClient('Alice', 'T');
const b = await makeClient('Bob', 'CT');
await sleep(500);

check(a.id && b.id && a.id !== b.id, 'both players joined with unique ids');
check(a.got('init')[0].team === 'T' && b.got('init')[0].team === 'CT', 'team assignment');
check(a.pos && b.pos, 'both players received spawn positions');
await sleep(300);
check(a.phase === 'buy', 'round started in buy phase');

// Buy test: Alice (T spawn is in buy zone) buys a deagle
a.send({ t: 'state', p: a.pos, yaw: 0, pitch: 0, crouch: false, w: 'glock' });
await sleep(100);
a.send({ t: 'buy', w: 'deagle' });
await sleep(200);
const buyRes = a.got('buyResult')[0];
check(buyRes && buyRes.ok && buyRes.money === 100, `buy deagle ok (money 800->${buyRes && buyRes.money})`);
a.send({ t: 'buy', w: 'awp' });
await sleep(200);
const buyRes2 = a.got('buyResult')[1];
check(buyRes2 && !buyRes2.ok, 'buy AWP rejected (insufficient funds)');

// Wait for live phase (buy = 10s)
log('waiting for live phase...');
for (let i = 0; i < 30 && a.phase !== 'live'; i++) await sleep(500);
check(a.phase === 'live', 'phase went live');

// Move both players and check snapshots flow
b.send({ t: 'state', p: [10, 0, 0], yaw: 1.2, pitch: 0, crouch: true, w: 'usp' });
await sleep(300);
const snap = a.got('snap').at(-1);
const bobInSnap = snap.players.find(p => p.id === b.id);
check(bobInSnap && Math.abs(bobInSnap.pos[0] - 10) < 0.01 && bobInSnap.crouch === true, 'snapshot relays position/crouch');

// Footstep relay
b.send({ t: 'step' });
await sleep(200);
check(a.got('step').some(m => m.id === b.id), 'footstep relayed positionally');

// Shooting: Alice headshots Bob with deagle (53 * 4 = 212 -> kill)
a.send({ t: 'fire', w: 'deagle', o: a.pos, e: [10, 1.6, 0], hit: { id: b.id, part: 'head' } });
await sleep(300);
check(b.got('dmg').length > 0 && b.hp <= 0, `headshot damage applied (Bob hp=${b.hp})`);
check(a.got('hitConfirm').some(m => m.id === b.id), 'hit confirm sent to shooter');
check(a.got('die').some(m => m.id === b.id && m.by === a.id), 'kill broadcast');
check(b.got('fire').length === 1, 'shot relayed to other players for tracer/audio');
check(a.got('money').some(m => m.money === 100 + 300), 'kill reward $300');

// Elimination should end the round, T wins
await sleep(300);
const roundEnd = a.got('round').find(m => m.phase === 'end');
check(roundEnd && roundEnd.winner === 'T', `round ended, T wins (${roundEnd && roundEnd.reason})`);
check(roundEnd.scores.T === a.scores0.T + 1, 'team score incremented');

// Wait for next round (end = 5s), then test grenade
log('waiting for next round...');
for (let i = 0; i < 30 && !(a.phase === 'buy' && a.got('round').filter(m => m.phase === 'buy').length >= 2); i++) await sleep(500);
check(a.got('spawn').length >= 2, 'players respawned for round 2');
const moneyAfter = a.money;
check(moneyAfter === 100 + 300 + 3250, `win reward applied (Alice $${moneyAfter})`);

for (let i = 0; i < 30 && a.phase !== 'live'; i++) await sleep(500);
a.send({ t: 'nade', p: [0, 1.5, 0], v: [5, 4, 0] });
await sleep(300);
check(a.got('nadeSpawn').length === 1, 'grenade spawned on server');
const snapWithNade = a.got('snap').at(-1);
check(snapWithNade.nades && snapWithNade.nades.length === 1, 'grenade in snapshot');
log('waiting for explosion...');
await sleep(2500);
check(a.got('boom').length === 1, 'grenade exploded');
const boomP = a.got('boom')[0].p;
check(boomP[1] < 1.5 && Math.abs(boomP[0]) < 50, `grenade physics plausible (rest pos ${boomP.map(n => n.toFixed(1))})`);

// Disconnect handling
b.ws.close();
await sleep(400);
check(a.got('left').some(m => m.id === b.id), 'leave broadcast');
check(a.phase === 'waiting', 'back to waiting when a team empties');

a.ws.close();
log(failures === 0 ? '\nALL TESTS PASSED' : `\n${failures} FAILURES`);
process.exit(failures ? 1 : 0);
