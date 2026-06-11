// CS-Clone client: rendering, first-person controller, weapons, networking, HUD.
import * as THREE from 'three';
import { WEAPONS, BUY_LIST } from './weapons.js';
import { AudioManager } from './audio.js';
import { makeTextures, buildPlayerModel, tryLoadExternalModel } from './assets.js';

// ============================================================ Constants
const EYE_STAND = 1.62, EYE_CROUCH = 1.05;
const HEIGHT_STAND = 1.8, HEIGHT_CROUCH = 1.25;
const RADIUS = 0.4;
const SPEED_RUN = 6.0, SPEED_WALK = 2.8, SPEED_CROUCH = 2.4;
const GRAVITY = 20, JUMP_V = 7.2;
const SEND_RATE = 1 / 30;

// ============================================================ Bootstrap
// Demo/bot mode (?demo=T or ?demo=CT): auto-joins and plays itself.
// Used by test/capture-gif.js to record the README gameplay footage.
const DEMO = new URLSearchParams(location.search).get('demo');

const mapData = await (await fetch('/shared/map.json')).json();

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87a8c8);
scene.fog = new THREE.Fog(0x87a8c8, 60, 140);

const camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.05, 300);
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.prepend(renderer.domElement);
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// Lights
scene.add(new THREE.HemisphereLight(0xcfe5ff, 0x9a8a6a, 0.9));
const sun = new THREE.DirectionalLight(0xfff2dd, 1.6);
sun.position.set(30, 50, 20);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -50; sun.shadow.camera.right = 50;
sun.shadow.camera.top = 50; sun.shadow.camera.bottom = -50;
sun.shadow.camera.far = 150;
scene.add(sun);

// ============================================================ Map geometry
const textures = makeTextures();
const worldMeshes = []; // raycast targets for bullets
const colliders = [];   // AABBs {min:Vector3, max:Vector3} for movement

{
  const [gw, gd] = mapData.groundSize;
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(gw, gd),
    new THREE.MeshLambertMaterial({ map: textures.ground })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  worldMeshes.push(ground);

  for (const b of mapData.boxes) {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(...b.s),
      new THREE.MeshLambertMaterial({ map: textures[b.tex] || textures.wall })
    );
    mesh.position.set(...b.p);
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
    worldMeshes.push(mesh);
    colliders.push({
      min: new THREE.Vector3(b.p[0] - b.s[0]/2, b.p[1] - b.s[1]/2, b.p[2] - b.s[2]/2),
      max: new THREE.Vector3(b.p[0] + b.s[0]/2, b.p[1] + b.s[1]/2, b.p[2] + b.s[2]/2)
    });
  }

  // Buy zone visual markers
  for (const team of ['T', 'CT']) {
    const z = mapData.buyZones[team];
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(z.x2 - z.x1, z.z2 - z.z1),
      new THREE.MeshBasicMaterial({
        color: team === 'T' ? 0xcc8822 : 0x3366cc,
        transparent: true, opacity: 0.12, depthWrite: false
      })
    );
    m.rotation.x = -Math.PI / 2;
    m.position.set((z.x1 + z.x2) / 2, 0.02, (z.z1 + z.z2) / 2);
    scene.add(m);
  }
}

// ============================================================ Audio
const audio = new AudioManager(camera);
audio.scene = scene;

// ============================================================ Local player state
const me = {
  id: 0, team: 'T', name: '',
  pos: new THREE.Vector3(0, 0, 0), vel: new THREE.Vector3(),
  yaw: 0, pitch: 0,
  onGround: true, crouch: false, walk: false,
  alive: false, hp: 100, money: 800,
  inventory: { knife: true, glock: false, usp: false },
  grenades: 0,
  current: 'knife',
  ammo: {},   // weapon -> {mag, reserve}
  reloading: 0, nextFire: 0, recoil: 0, scoped: false,
  stepTimer: 0
};

function giveWeapon(w) {
  me.inventory[w] = true;
  const def = WEAPONS[w];
  if (def && def.mag !== undefined) me.ammo[w] = { mag: def.mag, reserve: def.reserve };
}
giveWeapon('knife');

// ============================================================ Input
const keys = {};
let mouseDown = false, mouseRDown = false;
let phase = 'waiting', phaseEnds = 0, scores = { T: 0, CT: 0 };
let buyOpen = false, locked = false;

document.addEventListener('keydown', (e) => {
  if (e.code === 'Tab') { e.preventDefault(); sb.style.display = 'block'; return; }
  keys[e.code] = true;
  if (buyOpen) {
    const item = BUY_LIST.find(i => 'Digit' + i.key === e.code);
    if (item) net.send({ t: 'buy', w: item.w });
    if (e.code === 'KeyB' || e.code === 'Escape') toggleBuy(false);
    return;
  }
  if (e.code === 'KeyB') toggleBuy(true);
  if (e.code === 'KeyR') startReload();
  if (e.code === 'KeyG') throwGrenade();
  if (e.code === 'Digit1') switchSlot(1);
  if (e.code === 'Digit2') switchSlot(2);
  if (e.code === 'Digit3') switchSlot(3);
});
document.addEventListener('keyup', (e) => {
  if (e.code === 'Tab') { sb.style.display = 'none'; return; }
  keys[e.code] = false;
});
document.addEventListener('mousedown', (e) => {
  if (!locked || buyOpen) return;
  if (e.button === 0) mouseDown = true;
  if (e.button === 2) { mouseRDown = true; toggleScope(true); }
});
document.addEventListener('mouseup', (e) => {
  if (e.button === 0) mouseDown = false;
  if (e.button === 2) { mouseRDown = false; toggleScope(false); }
});
document.addEventListener('contextmenu', (e) => e.preventDefault());

document.addEventListener('mousemove', (e) => {
  if (!locked || buyOpen) return;
  const sens = me.scoped ? 0.0008 : 0.0022;
  me.yaw -= e.movementX * sens;
  me.pitch -= e.movementY * sens;
  me.pitch = Math.max(-1.55, Math.min(1.55, me.pitch));
});

document.addEventListener('pointerlockchange', () => {
  if (DEMO) return; // bots keep input "locked" without a real pointer lock
  locked = document.pointerLockElement === renderer.domElement;
  if (!locked && !buyOpen) { mouseDown = mouseRDown = false; }
});
renderer.domElement.addEventListener('click', () => {
  if (joined && !locked && !buyOpen) renderer.domElement.requestPointerLock();
});

// ============================================================ Movement & collision
function moveAxis(pos, delta, axis, height) {
  pos[axis] += delta;
  for (const c of colliders) {
    if (pos.x + RADIUS > c.min.x && pos.x - RADIUS < c.max.x &&
        pos.z + RADIUS > c.min.z && pos.z - RADIUS < c.max.z &&
        pos.y + height > c.min.y && pos.y < c.max.y) {
      if (axis === 'x') pos.x = delta > 0 ? c.min.x - RADIUS : c.max.x + RADIUS;
      else if (axis === 'z') pos.z = delta > 0 ? c.min.z - RADIUS : c.max.z + RADIUS;
      else if (axis === 'y') {
        if (delta > 0) { pos.y = c.min.y - height; me.vel.y = 0; }
        else { pos.y = c.max.y; me.vel.y = 0; me.onGround = true; }
      }
    }
  }
}

function updateMovement(dt) {
  const canMove = me.alive && (phase === 'live' || phase === 'end' || phase === 'waiting');
  me.crouch = !!keys['ControlLeft'] || !!keys['KeyC'];
  me.walk = !!keys['ShiftLeft'];
  const height = me.crouch ? HEIGHT_CROUCH : HEIGHT_STAND;

  let fx = 0, fz = 0;
  if (canMove && locked && !buyOpen) {
    if (keys['KeyW']) fz += 1;
    if (keys['KeyS']) fz -= 1;
    if (keys['KeyA']) fx -= 1;
    if (keys['KeyD']) fx += 1;
  }
  const len = Math.hypot(fx, fz);
  let speed = me.crouch ? SPEED_CROUCH : me.walk ? SPEED_WALK : SPEED_RUN;
  if (me.scoped) speed *= 0.6;
  if (len > 0) {
    fx /= len; fz /= len;
    const sin = Math.sin(me.yaw), cos = Math.cos(me.yaw);
    const wx = fx * cos - fz * sin;
    const wz = -fx * sin - fz * cos;
    me.vel.x = wx * speed;
    me.vel.z = wz * speed;
  } else {
    me.vel.x = me.vel.z = 0;
  }

  if (canMove && keys['Space'] && me.onGround && !me.crouch) {
    me.vel.y = JUMP_V;
    me.onGround = false;
  }
  me.vel.y -= GRAVITY * dt;
  me.onGround = false;

  moveAxis(me.pos, me.vel.x * dt, 'x', height);
  moveAxis(me.pos, me.vel.z * dt, 'z', height);
  moveAxis(me.pos, me.vel.y * dt, 'y', height);

  if (me.pos.y <= 0) { me.pos.y = 0; me.vel.y = 0; me.onGround = true; }

  // Footsteps (running on ground only — walking is silent like CS)
  const moving = len > 0 && me.onGround && !me.walk && !me.crouch;
  me.stepTimer -= dt;
  if (moving && me.stepTimer <= 0) {
    me.stepTimer = 0.38;
    audio.play('step', 0.5);
    net.send({ t: 'step' });
  }

  // Camera
  const targetEye = me.crouch ? EYE_CROUCH : EYE_STAND;
  eyeHeight += (targetEye - eyeHeight) * Math.min(1, dt * 12);
  camera.position.set(me.pos.x, me.pos.y + eyeHeight, me.pos.z);
  camera.rotation.set(0, 0, 0);
  camera.rotateY(me.yaw);
  camera.rotateX(me.pitch);
}
let eyeHeight = EYE_STAND;

// ============================================================ View model (first-person weapon)
let viewModel = null;
function rebuildViewModel() {
  if (viewModel) camera.remove(viewModel);
  viewModel = new THREE.Group();
  const def = WEAPONS[me.current];
  const m = def.model;
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(m.w, m.h, m.len),
    new THREE.MeshLambertMaterial({ color: m.color })
  );
  body.position.set(0, 0, -m.len / 2);
  viewModel.add(body);
  if (!def.melee && me.current !== 'hegrenade') {
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.015, 0.015, 0.12),
      new THREE.MeshLambertMaterial({ color: 0x1a1a1a })
    );
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, m.h * 0.25, -m.len - 0.05);
    viewModel.add(barrel);
  }
  if (me.current === 'hegrenade') {
    body.geometry = new THREE.SphereGeometry(0.07, 10, 8);
    body.position.set(0, 0, 0);
  }
  viewModel.position.set(0.28, -0.26, -0.5);
  viewModel.rotation.y = 0.06;
  camera.add(viewModel);
}
scene.add(camera);
rebuildViewModel();

let kick = 0; // recoil view kick
function updateViewModel(dt) {
  if (!viewModel) return;
  kick = Math.max(0, kick - dt * 4);
  const bob = Math.sin(performance.now() * 0.012) * (me.vel.length() > 1 && me.onGround ? 0.006 : 0);
  viewModel.position.y = -0.26 + bob + (me.reloading > 0 ? -0.12 : 0);
  viewModel.position.z = -0.5 + kick * 0.12;
  viewModel.rotation.x = kick * 0.5 + (me.reloading > 0 ? 0.5 : 0);
  viewModel.visible = me.alive && !me.scoped;
}

// ============================================================ Shooting
const raycaster = new THREE.Raycaster();
const tmpDir = new THREE.Vector3();

function switchSlot(slot) {
  const owned = Object.keys(me.inventory).filter(w => me.inventory[w] && WEAPONS[w].slot === slot);
  if (owned.length) {
    me.current = owned[owned.length - 1];
    me.reloading = 0;
    me.scoped = false; toggleScope(false);
    rebuildViewModel();
  }
}

function startReload() {
  const def = WEAPONS[me.current];
  if (!def || def.melee || me.reloading > 0) return;
  const a = me.ammo[me.current];
  if (!a || a.mag >= def.mag || a.reserve <= 0) return;
  me.reloading = def.reload;
  audio.play('reload', 0.8);
}

function toggleScope(on) {
  const def = WEAPONS[me.current];
  me.scoped = on && !!def.scoped && me.alive;
  document.getElementById('scopeOverlay').style.display = me.scoped ? 'block' : 'none';
  camera.fov = me.scoped ? 20 : (on && !def.melee && me.current !== 'hegrenade' ? 55 : 75);
  if (on && !me.scoped && !def.melee) camera.fov = 55; // ADS-lite zoom for non-scoped guns
  camera.updateProjectionMatrix();
}

function tryFire(t) {
  if (!me.alive || buyOpen || !locked || phase === 'buy' || phase === 'waiting') return;
  const def = WEAPONS[me.current];
  if (!def || me.current === 'hegrenade') return;
  if (t < me.nextFire || me.reloading > 0) return;
  if (!def.auto && firedThisPress) return;

  const a = me.ammo[me.current];
  if (!def.melee) {
    if (a.mag <= 0) {
      audio.play('click', 0.5);
      me.nextFire = t + 0.3;
      firedThisPress = true;
      if (a.reserve > 0) startReload();
      return;
    }
    a.mag--;
  }
  me.nextFire = t + 60 / def.rpm;
  firedThisPress = true;

  // Direction with spread + accumulated recoil
  camera.getWorldDirection(tmpDir);
  const spread = (me.scoped && def.spreadScoped !== undefined ? def.spreadScoped : def.spread) + me.recoil;
  tmpDir.x += (Math.random() - 0.5) * spread * 2;
  tmpDir.y += (Math.random() - 0.5) * spread * 2 + me.recoil * 0.5;
  tmpDir.z += (Math.random() - 0.5) * spread * 2;
  tmpDir.normalize();
  me.recoil = Math.min(0.06, me.recoil + (def.recoil || 0));
  kick = Math.min(1, kick + 0.5);
  me.pitch = Math.min(1.55, me.pitch + (def.recoil || 0) * 0.6);

  audio.play(def.sound, def.melee ? 0.5 : 0.9);

  // Raycast vs world + remote player hitboxes
  raycaster.set(camera.getWorldPosition(new THREE.Vector3()), tmpDir);
  raycaster.far = def.range;
  const targets = [...worldMeshes];
  for (const rp of remotePlayers.values()) if (rp.alive) targets.push(...rp.hittable);
  const hits = raycaster.intersectObjects(targets, false);
  const hit = hits[0] || null;

  const origin = camera.getWorldPosition(new THREE.Vector3());
  const end = hit ? hit.point : origin.clone().addScaledVector(tmpDir, def.range);

  let hitInfo = null;
  if (hit && hit.object.userData.playerId) {
    hitInfo = { id: hit.object.userData.playerId, part: hit.object.userData.part };
    showHitmarker();
    audio.play('hit', 0.6);
  } else if (hit && !def.melee) {
    spawnImpact(hit.point, hit.face ? hit.face.normal : new THREE.Vector3(0, 1, 0));
  }

  if (!def.melee) spawnTracer(origin.clone().addScaledVector(tmpDir, 0.8).add(new THREE.Vector3(0, -0.15, 0)), end);

  net.send({
    t: 'fire', w: me.current,
    o: [origin.x, origin.y, origin.z],
    e: [end.x, end.y, end.z],
    hit: hitInfo
  });
}
let firedThisPress = false;

function throwGrenade() {
  if (!me.alive || me.grenades <= 0 || phase !== 'live' && phase !== 'end') return;
  me.grenades--;
  camera.getWorldDirection(tmpDir);
  const o = camera.getWorldPosition(new THREE.Vector3()).addScaledVector(tmpDir, 0.5);
  const v = tmpDir.clone().multiplyScalar(16);
  v.y += 3.5;
  net.send({ t: 'nade', p: [o.x, o.y, o.z], v: [v.x, v.y, v.z] });
  audio.play('swing', 0.4);
}

// ============================================================ Effects (tracers, impacts, explosions)
const effects = [];

function spawnTracer(from, to) {
  const geo = new THREE.BufferGeometry().setFromPoints([from, to]);
  const line = new THREE.Line(geo, new THREE.LineBasicMaterial({
    color: 0xffe9a0, transparent: true, opacity: 0.85
  }));
  scene.add(line);
  effects.push({ obj: line, life: 0.07, fn: (e) => { e.obj.material.opacity = e.life * 12; } });
}

function spawnImpact(point, normal) {
  const p = new THREE.Mesh(
    new THREE.SphereGeometry(0.04, 6, 4),
    new THREE.MeshBasicMaterial({ color: 0x555555 })
  );
  p.position.copy(point).addScaledVector(normal, 0.02);
  scene.add(p);
  effects.push({ obj: p, life: 2.5, fn: () => {} });
}

function spawnExplosion(pos) {
  const ball = new THREE.Mesh(
    new THREE.SphereGeometry(0.5, 12, 10),
    new THREE.MeshBasicMaterial({ color: 0xffaa33, transparent: true, opacity: 0.95 })
  );
  ball.position.copy(pos);
  scene.add(ball);
  effects.push({
    obj: ball, life: 0.45,
    fn: (e) => {
      const s = 1 + (0.45 - e.life) * 16;
      e.obj.scale.setScalar(s);
      e.obj.material.opacity = e.life * 2;
    }
  });
  const light = new THREE.PointLight(0xffaa33, 60, 20);
  light.position.copy(pos).add(new THREE.Vector3(0, 0.5, 0));
  scene.add(light);
  effects.push({ obj: light, life: 0.3, fn: (e) => { e.obj.intensity = e.life * 200; } });
  audio.playAt('boom', pos, 1.2, 10);
}

function updateEffects(dt) {
  for (let i = effects.length - 1; i >= 0; i--) {
    const e = effects[i];
    e.life -= dt;
    if (e.life <= 0) {
      scene.remove(e.obj);
      if (e.obj.geometry) e.obj.geometry.dispose();
      if (e.obj.material) e.obj.material.dispose();
      effects.splice(i, 1);
    } else e.fn(e);
  }
}

// ============================================================ Remote players
const remotePlayers = new Map(); // id -> {group, head, hittable, nameTag, snapshots:[], alive, team, name, kills, deaths, hp}

function makeNameTag(name, team) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 48;
  const ctx = c.getContext('2d');
  ctx.font = 'bold 28px Arial';
  ctx.textAlign = 'center';
  ctx.fillStyle = team === 'T' ? '#e8a33a' : '#6aa9ff';
  ctx.shadowColor = '#000'; ctx.shadowBlur = 5;
  ctx.fillText(name, 128, 34);
  const tex = new THREE.CanvasTexture(c);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
  sprite.scale.set(1.6, 0.3, 1);
  sprite.position.y = 2.1;
  return sprite;
}

async function addRemotePlayer(data) {
  if (remotePlayers.has(data.id) || data.id === me.id) return;
  const rp = {
    id: data.id, name: data.name, team: data.team,
    alive: data.alive, hp: data.hp, kills: data.kills, deaths: data.deaths,
    snapshots: [], lastStep: 0
  };
  // Try external glTF/OBJ model first, fall back to procedural box humanoid
  const external = await tryLoadExternalModel(data.team);
  if (external) {
    rp.group = new THREE.Group();
    rp.group.add(external);
    external.traverse(o => { if (o.isMesh) { o.userData.part = 'body'; o.castShadow = true; } });
    rp.hittable = [];
    external.traverse(o => { if (o.isMesh) rp.hittable.push(o); });
    rp.head = null;
  } else {
    const model = buildPlayerModel(data.team);
    rp.group = model.group;
    rp.head = model.head;
    rp.hittable = model.hittable;
  }
  for (const m of rp.hittable) m.userData.playerId = data.id;
  rp.group.add(makeNameTag(data.name, data.team));
  rp.group.position.set(...data.pos);
  rp.group.visible = data.alive;
  scene.add(rp.group);
  remotePlayers.set(data.id, rp);
}

function removeRemotePlayer(id) {
  const rp = remotePlayers.get(id);
  if (!rp) return;
  scene.remove(rp.group);
  remotePlayers.delete(id);
}

const INTERP_DELAY = 0.1;
function updateRemotePlayers(dt) {
  const renderTime = performance.now() / 1000 - INTERP_DELAY;
  for (const rp of remotePlayers.values()) {
    const snaps = rp.snapshots;
    while (snaps.length > 2 && snaps[1].t < renderTime) snaps.shift();
    if (snaps.length >= 2) {
      const [a, b] = snaps;
      const f = Math.max(0, Math.min(1, (renderTime - a.t) / Math.max(0.001, b.t - a.t)));
      const x = a.p[0] + (b.p[0] - a.p[0]) * f;
      const y = a.p[1] + (b.p[1] - a.p[1]) * f;
      const z = a.p[2] + (b.p[2] - a.p[2]) * f;
      // Footstep inference from horizontal movement
      const moved = Math.hypot(x - rp.group.position.x, z - rp.group.position.z);
      rp.group.position.set(x, y, z);
      let dy = b.yaw - a.yaw;
      if (dy > Math.PI) dy -= 2 * Math.PI; if (dy < -Math.PI) dy += 2 * Math.PI;
      rp.group.rotation.y = a.yaw + dy * f;
      rp.crouchVis = b.crouch;
      rp.group.scale.y = b.crouch ? 0.72 : 1;
      void moved;
    } else if (snaps.length === 1) {
      rp.group.position.set(...snaps[0].p);
      rp.group.rotation.y = snaps[0].yaw;
    }
    rp.group.visible = rp.alive;
  }
}

// ============================================================ Grenades (rendered from server snapshots)
const nadeMeshes = new Map();
const nadeGeo = new THREE.SphereGeometry(0.13, 10, 8);
const nadeMat = new THREE.MeshLambertMaterial({ color: 0x35502e });

function syncNades(list) {
  const seen = new Set();
  for (const n of list) {
    seen.add(n.id);
    let m = nadeMeshes.get(n.id);
    if (!m) {
      m = new THREE.Mesh(nadeGeo, nadeMat);
      m.castShadow = true;
      scene.add(m);
      nadeMeshes.set(n.id, m);
    }
    m.userData.target = new THREE.Vector3(...n.p);
  }
  for (const [id, m] of nadeMeshes) {
    if (!seen.has(id)) { scene.remove(m); nadeMeshes.delete(id); }
  }
}
function updateNades(dt) {
  for (const m of nadeMeshes.values()) {
    if (m.userData.target) m.position.lerp(m.userData.target, Math.min(1, dt * 20));
  }
}

// ============================================================ Networking
let joined = false;
const net = {
  ws: null,
  send(msg) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(msg)); },
  connect(name, team) {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    this.ws = new WebSocket(`${proto}://${location.host}`);
    this.ws.onopen = () => this.send({ t: 'join', name, team });
    this.ws.onmessage = (ev) => handleMessage(JSON.parse(ev.data));
    this.ws.onclose = () => {
      document.getElementById('joinStatus').textContent = 'Disconnected from server.';
      document.getElementById('join').style.display = 'flex';
      joined = false;
    };
  }
};

function handleMessage(m) {
  switch (m.t) {
    case 'init':
      me.id = m.id; me.team = m.team; me.money = m.money;
      phase = m.phase; phaseEnds = m.ends; scores = m.scores;
      giveWeapon(me.team === 'T' ? 'glock' : 'usp');
      switchSlot(2);
      for (const p of m.players) if (p.id !== me.id) addRemotePlayer(p);
      joined = true;
      document.getElementById('join').style.display = 'none';
      if (!DEMO) renderer.domElement.requestPointerLock();
      break;
    case 'joined': addRemotePlayer(m.player); addKillfeed(`${m.player.name} joined (${m.player.team})`); break;
    case 'left': removeRemotePlayer(m.id); break;
    case 'spawn':
      me.pos.set(...m.p); me.vel.set(0, 0, 0);
      me.hp = 100; me.alive = true;
      me.yaw = me.team === 'T' ? -Math.PI / 2 : Math.PI / 2;
      // Refill ammo each round
      for (const w in me.ammo) { me.ammo[w].mag = WEAPONS[w].mag; me.ammo[w].reserve = WEAPONS[w].reserve; }
      me.reloading = 0; me.scoped = false; toggleScope(false);
      document.getElementById('deadMsg').style.display = 'none';
      break;
    case 'snap':
      phase = m.phase; phaseEnds = m.ends;
      for (const p of m.players) {
        if (p.id === me.id) continue;
        let rp = remotePlayers.get(p.id);
        if (!rp) { addRemotePlayer(p); continue; }
        rp.alive = p.alive; rp.hp = p.hp; rp.kills = p.kills; rp.deaths = p.deaths;
        rp.snapshots.push({ t: performance.now() / 1000, p: p.pos, yaw: p.yaw, crouch: p.crouch });
        if (rp.snapshots.length > 10) rp.snapshots.shift();
      }
      syncNades(m.nades || []);
      meSnapKD(m.players);
      break;
    case 'fire': {
      // Remote shot: tracer + positional gunshot
      if (m.o && m.e) spawnTracer(new THREE.Vector3(...m.o), new THREE.Vector3(...m.e));
      const def = WEAPONS[m.w];
      if (def && def.sound && m.o) audio.playAt(def.sound, new THREE.Vector3(...m.o), 0.9, 8);
      break;
    }
    case 'step': if (m.p) audio.playAt('step', new THREE.Vector3(m.p[0], m.p[1] + 0.1, m.p[2]), 0.5, 3); break;
    case 'dmg':
      me.hp = m.hp;
      audio.play('hurt', 0.7);
      flashDamage();
      break;
    case 'hitConfirm': showHitmarker(); break;
    case 'die': {
      const victim = m.id === me.id ? { name: me.name, team: me.team } : remotePlayers.get(m.id);
      const killer = m.by === me.id ? { name: me.name, team: me.team } : remotePlayers.get(m.by);
      addKillfeed(
        `<span class="kf-${(killer?.team || 'T').toLowerCase()}">${killer?.name || '?'}</span>` +
        ` [${WEAPONS[m.weapon]?.name || m.weapon}] ` +
        `<span class="kf-${(victim?.team || 'T').toLowerCase()}">${victim?.name || '?'}</span>`
      );
      if (m.id === me.id) {
        me.alive = false;
        me.scoped = false; toggleScope(false);
        document.getElementById('deadMsg').style.display = 'flex';
      } else {
        const rp = remotePlayers.get(m.id);
        if (rp) rp.alive = false;
      }
      break;
    }
    case 'money': me.money = m.money; break;
    case 'buyResult':
      if (m.ok) {
        me.money = m.money;
        if (m.w === 'hegrenade') { me.grenades++; }
        else { giveWeapon(m.w); me.current = m.w; rebuildViewModel(); }
        audio.play('reload', 0.6, 1.4);
        renderBuyMenu();
      } else {
        setPhaseMsg(m.reason, 1.5);
      }
      break;
    case 'nadeSpawn': audio.playAt('bounce', new THREE.Vector3(...m.p), 0.4, 4); break;
    case 'boom': {
      const pos = new THREE.Vector3(...m.p);
      spawnExplosion(pos);
      const mm = nadeMeshes.get(m.id);
      if (mm) { scene.remove(mm); nadeMeshes.delete(m.id); }
      break;
    }
    case 'round':
      phase = m.phase; phaseEnds = m.ends;
      if (m.scores) scores = m.scores;
      if (phase === 'buy') { setPhaseMsg('Buy time! Press B in your spawn zone', 4); audio.play('beep', 0.6); }
      else if (phase === 'live') { setPhaseMsg('GO GO GO!', 2); audio.play('beep', 0.6, 1.5); }
      else if (phase === 'end' && m.winner) {
        setPhaseMsg(`${m.winner === 'T' ? 'Terrorists' : 'Counter-Terrorists'} win — ${m.reason}`, 4.5);
        audio.play('buzz', 0.6, m.winner === me.team ? 1.4 : 0.8);
      }
      else if (phase === 'waiting') setPhaseMsg('Waiting for players on both teams...', 9999);
      if (phase !== 'waiting' && phaseMsgText === 'Waiting for players on both teams...') setPhaseMsg('', 0);
      break;
  }
}

let myKills = 0, myDeaths = 0;
function meSnapKD(list) {
  const mine = list.find(p => p.id === me.id);
  if (mine) { myKills = mine.kills; myDeaths = mine.deaths; }
}

// ============================================================ HUD
const $ = (id) => document.getElementById(id);
const sb = $('scoreboard');
let phaseMsgUntil = 0, phaseMsgText = '';

function setPhaseMsg(text, dur) {
  phaseMsgText = text;
  phaseMsgUntil = performance.now() + dur * 1000;
}
function addKillfeed(html) {
  const div = document.createElement('div');
  div.innerHTML = html;
  $('killfeed').prepend(div);
  setTimeout(() => div.remove(), 6000);
  while ($('killfeed').children.length > 6) $('killfeed').lastChild.remove();
}
function showHitmarker() {
  const h = $('hitmarker');
  h.style.opacity = 1;
  setTimeout(() => h.style.opacity = 0, 120);
}
function flashDamage() {
  const f = $('dmgFlash');
  f.style.opacity = 1;
  setTimeout(() => f.style.opacity = 0, 150);
}

function toggleBuy(open) {
  if (open && !inMyBuyZone()) { setPhaseMsg('You must be in your buy zone', 1.5); return; }
  buyOpen = open;
  $('buyMenu').style.display = open ? 'block' : 'none';
  if (open) { renderBuyMenu(); document.exitPointerLock(); }
  else renderer.domElement.requestPointerLock();
}
function renderBuyMenu() {
  $('buyMoney').textContent = me.money;
  $('buyItems').innerHTML = BUY_LIST.map(i => {
    const def = WEAPONS[i.w];
    const owned = i.w === 'hegrenade' ? `(x${me.grenades})` : (me.inventory[i.w] ? '(owned)' : '');
    return `<div class="item" data-w="${i.w}"><span><span class="key">${i.key}</span>${def.name} ${owned}</span><span class="price">$${def.price}</span></div>`;
  }).join('');
  for (const el of $('buyItems').children) {
    el.onclick = () => net.send({ t: 'buy', w: el.dataset.w });
  }
}
function inMyBuyZone() {
  const z = mapData.buyZones[me.team];
  return z && me.pos.x >= z.x1 && me.pos.x <= z.x2 && me.pos.z >= z.z1 && me.pos.z <= z.z2;
}

function updateHUD() {
  $('hp').textContent = Math.max(0, Math.round(me.hp));
  $('hp').className = me.hp <= 30 ? 'low' : '';
  $('money').textContent = me.money;
  const def = WEAPONS[me.current];
  const a = me.ammo[me.current];
  if (def.melee) $('ammo').textContent = '--';
  else if (me.reloading > 0) $('ammo').textContent = 'RELOADING';
  else $('ammo').textContent = a ? `${a.mag} / ${a.reserve}` : '--';
  $('weaponName').textContent = def.name + (me.grenades > 0 ? `  |  HE x${me.grenades}` : '');

  // Timer
  const remaining = Math.max(0, (phaseEnds - Date.now()) / 1000);
  const mm = Math.floor(remaining / 60), ss = Math.floor(remaining % 60);
  $('timer').textContent = phase === 'waiting' ? '--:--' : `${mm}:${String(ss).padStart(2, '0')}`;
  $('timer').style.color = phase === 'buy' ? '#8c5' : remaining < 15 && phase === 'live' ? '#e55' : '#eee';
  $('teamScores').innerHTML = `<span class="t">T ${scores.T}</span> &nbsp;:&nbsp; <span class="ct">${scores.CT} CT</span>`;

  $('phaseMsg').textContent = performance.now() < phaseMsgUntil ? phaseMsgText : '';
  $('buyHint').style.display = (phase === 'buy' && inMyBuyZone() && !buyOpen) ? 'block' : 'none';

  // Scoreboard (only rebuilt while shown)
  if (sb.style.display === 'block') {
    $('sbScore').innerHTML = `<span class="kf-t">T ${scores.T}</span> : <span class="kf-ct">${scores.CT} CT</span>`;
    const all = [{ id: me.id, name: me.name + ' (you)', team: me.team, kills: myKills, deaths: myDeaths, hp: me.hp, alive: me.alive }];
    for (const rp of remotePlayers.values()) all.push(rp);
    const row = (p) => `<tr class="${p.alive ? '' : 'dead'} ${p.id === me.id ? 'me' : ''}">` +
      `<td>${p.name}</td><td>${p.kills}</td><td>${p.deaths}</td><td>${p.alive ? Math.max(0, Math.round(p.hp)) : 'DEAD'}</td></tr>`;
    $('sbT').innerHTML = all.filter(p => p.team === 'T').sort((a, b) => b.kills - a.kills).map(row).join('');
    $('sbCT').innerHTML = all.filter(p => p.team === 'CT').sort((a, b) => b.kills - a.kills).map(row).join('');
  }
}

// ============================================================ Join screen
function doJoin(team) {
  me.name = $('nameInput').value.trim() || 'Player' + Math.floor(Math.random() * 999);
  audio.resume();
  net.connect(me.name, team);
  $('joinStatus').textContent = 'Connecting...';
}
$('btnT').onclick = () => doJoin('T');
$('btnCT').onclick = () => doJoin('CT');
$('btnAuto').onclick = () => doJoin('auto');
$('nameInput').value = 'Player' + Math.floor(Math.random() * 999);

// ============================================================ Demo bot (opt-in via ?demo=T|CT)
// Plays a scripted-but-reactive match for footage capture. Never runs in normal play.
let botBuyDone = false, botBurst = 0, botJumpT = 1.5;
const botRay = new THREE.Raycaster();

if (DEMO === 'T' || DEMO === 'CT') {
  $('nameInput').value = new URLSearchParams(location.search).get('name') || 'Bot-' + DEMO;
  locked = true;
  doJoin(DEMO);
}

function demoBot(dt, tSec) {
  if (phase === 'buy') {
    if (!botBuyDone) {
      botBuyDone = true;
      const rifle = me.team === 'T' ? 'ak47' : 'm4a4';
      net.send({ t: 'buy', w: me.money >= WEAPONS[rifle].price ? rifle : 'deagle' });
      net.send({ t: 'buy', w: 'hegrenade' }); // server rejects if unaffordable
    }
    mouseDown = false;
    return;
  }
  if (phase !== 'live' && phase !== 'end') { mouseDown = false; return; }
  botBuyDone = false;
  if (!me.alive) { mouseDown = false; return; }

  keys['KeyW'] = keys['KeyA'] = keys['KeyD'] = false;

  let enemy = null, best = Infinity;
  for (const rp of remotePlayers.values()) {
    if (!rp.alive || rp.team === me.team) continue;
    const d = rp.group.position.distanceTo(me.pos);
    if (d < best) { best = d; enemy = rp; }
  }
  if (!enemy) { me.yaw += dt * 0.8; mouseDown = false; return; }

  const ep = enemy.group.position;
  const eye = new THREE.Vector3(me.pos.x, me.pos.y + 1.5, me.pos.z);
  const aim = new THREE.Vector3(ep.x, ep.y + 1.25, ep.z);
  const toEnemy = aim.clone().sub(eye);
  const dist = toEnemy.length();
  botRay.set(eye, toEnemy.clone().normalize());
  botRay.far = dist;
  const blocked = botRay.intersectObjects(worldMeshes, false).length > 0;

  const turnTo = (targetYaw, rate) => {
    let d = targetYaw - me.yaw;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    me.yaw += d * Math.min(1, dt * rate);
    return Math.abs(d);
  };

  if (!blocked) {
    // Engage: face the enemy, strafe, fire in bursts
    const off = turnTo(Math.atan2(-(ep.x - me.pos.x), -(ep.z - me.pos.z)), 6);
    const targetPitch = Math.atan2(aim.y - eye.y, Math.hypot(ep.x - eye.x, ep.z - eye.z));
    me.pitch += (targetPitch - me.pitch) * Math.min(1, dt * 6);
    if (off < 0.12) {
      botBurst -= dt;
      if (botBurst <= 0) botBurst = 0.95;
      mouseDown = botBurst > 0.35;
    } else mouseDown = false;
    if (dist > 14) keys['KeyW'] = true;
    keys[Math.sin(tSec * 1.6) > 0 ? 'KeyD' : 'KeyA'] = true;
    if (me.grenades > 0 && dist > 16 && Math.random() < dt * 0.2) throwGrenade();
  } else {
    // Advance: head for the mid doorway first, then the enemy
    mouseDown = false;
    const goal = Math.abs(me.pos.x) > 3 ? { x: 0, z: 2 } : { x: ep.x, z: ep.z };
    turnTo(Math.atan2(-(goal.x - me.pos.x), -(goal.z - me.pos.z)), 5);
    me.pitch *= 1 - Math.min(1, dt * 5);
    keys['KeyW'] = true;
    botJumpT -= dt;
    if (botJumpT <= 0) {
      botJumpT = 2 + Math.random() * 2;
      keys['Space'] = true;
      setTimeout(() => { keys['Space'] = false; }, 150);
    }
  }
}

// ============================================================ Main loop
let lastT = performance.now();
let sendAccum = 0;

function tick() {
  const t = performance.now();
  const dt = Math.min(0.05, (t - lastT) / 1000);
  lastT = t;

  if (joined) {
    if (DEMO) demoBot(dt, t / 1000);
    updateMovement(dt);

    // Reload progress
    if (me.reloading > 0) {
      me.reloading -= dt;
      if (me.reloading <= 0) {
        const def = WEAPONS[me.current];
        const a = me.ammo[me.current];
        if (a) {
          const need = def.mag - a.mag;
          const take = Math.min(need, a.reserve);
          a.mag += take; a.reserve -= take;
        }
      }
    }

    // Firing
    if (mouseDown) tryFire(t / 1000);
    else firedThisPress = false;
    me.recoil = Math.max(0, me.recoil - dt * 0.04);

    // Network send
    sendAccum += dt;
    if (sendAccum >= SEND_RATE) {
      sendAccum = 0;
      net.send({
        t: 'state',
        p: [me.pos.x, me.pos.y, me.pos.z],
        yaw: me.yaw, pitch: me.pitch, crouch: me.crouch, w: me.current
      });
    }

    updateRemotePlayers(dt);
    updateNades(dt);
    updateViewModel(dt);
    updateEffects(dt);
    updateHUD();
  }

  // State probe for the capture script (harmless in normal play)
  if (DEMO) window.__cs = { joined, phase, scores, alive: me.alive };

  renderer.render(scene, camera);
}

function loop() {
  requestAnimationFrame(loop);
  tick();
}

// Occluded/background tabs get no requestAnimationFrame, which would freeze a
// demo bot running in a non-focused tab — so demo mode ticks on a timer instead
// (the capture script disables the browser's background timer throttling).
if (DEMO) setInterval(tick, 1000 / 30);
else loop();
