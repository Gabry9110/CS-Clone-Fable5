// Procedural placeholder assets: canvas-generated textures and box-built character models.
// Also wires up GLTF/OBJ loaders: drop "player_t.glb"/"player_ct.glb" (or .obj) into
// public/assets/ and they will be used instead of the procedural models.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';

function canvasTexture(size, draw, repeat = 1) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function noise(ctx, size, base, variance, count = 1500) {
  for (let i = 0; i < count; i++) {
    const v = base + (Math.random() - 0.5) * variance;
    ctx.fillStyle = `rgb(${v|0},${v|0},${v|0})`;
    ctx.globalAlpha = 0.25;
    ctx.fillRect(Math.random() * size, Math.random() * size, 2 + Math.random() * 4, 2 + Math.random() * 4);
  }
  ctx.globalAlpha = 1;
}

export function makeTextures() {
  const tex = {};

  // Sandy ground
  tex.ground = canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#b09a6a'; ctx.fillRect(0, 0, s, s);
    noise(ctx, s, 160, 70, 3000);
    ctx.strokeStyle = 'rgba(120,100,60,0.35)';
    for (let i = 0; i < 8; i++) {
      ctx.beginPath();
      ctx.moveTo(Math.random() * s, Math.random() * s);
      ctx.lineTo(Math.random() * s, Math.random() * s);
      ctx.stroke();
    }
  }, 24);

  // Plaster wall
  tex.wall = canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#c9bb98'; ctx.fillRect(0, 0, s, s);
    noise(ctx, s, 185, 50, 2200);
    ctx.fillStyle = 'rgba(90,80,60,0.5)';
    ctx.fillRect(0, s - 20, s, 20); // dirt at bottom
  }, 4);

  // Brick
  tex.brick = canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#8a5a40'; ctx.fillRect(0, 0, s, s);
    const bh = 32, bw = 64;
    ctx.fillStyle = '#9c6a4c';
    for (let y = 0; y < s / bh; y++) {
      const off = (y % 2) * bw / 2;
      for (let x = -1; x < s / bw + 1; x++) {
        ctx.fillStyle = `hsl(${18 + Math.random() * 8}, ${35 + Math.random() * 15}%, ${38 + Math.random() * 10}%)`;
        ctx.fillRect(x * bw + off + 2, y * bh + 2, bw - 4, bh - 4);
      }
    }
    noise(ctx, s, 120, 50, 800);
  }, 2);

  // Wooden crate
  tex.crate = canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#8a6a3a'; ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = '#5a4525'; ctx.lineWidth = 3;
    for (let i = 0; i < 6; i++) {
      ctx.beginPath(); ctx.moveTo(0, i * s / 6); ctx.lineTo(s, i * s / 6); ctx.stroke();
    }
    ctx.lineWidth = 10; ctx.strokeStyle = '#6e5530';
    ctx.strokeRect(5, 5, s - 10, s - 10);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(s, s); ctx.moveTo(s, 0); ctx.lineTo(0, s); ctx.stroke();
    noise(ctx, s, 110, 60, 600);
  }, 1);

  return tex;
}

/** Procedural humanoid built from boxes. Returns {group, headMesh, bodyMeshes[]}. */
export function buildPlayerModel(team) {
  const suit = team === 'T' ? 0x9a7338 : 0x2f4f7a;
  const skin = 0xc8a080;
  const g = new THREE.Group();
  const mat = (c) => new THREE.MeshLambertMaterial({ color: c });

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.75, 0.32), mat(suit));
  torso.position.y = 1.12;
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), mat(skin));
  head.position.y = 1.68;
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.08, 0.05),
    mat(team === 'T' ? 0x402a10 : 0x101820));
  visor.position.set(0, 1.71, 0.15);

  const legL = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.75, 0.22), mat(team === 'T' ? 0x4a4030 : 0x26303a));
  legL.position.set(-0.15, 0.375, 0);
  const legR = legL.clone(); legR.position.x = 0.15;

  const armL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.6, 0.18), mat(suit));
  armL.position.set(-0.36, 1.15, 0);
  const armR = armL.clone(); armR.position.x = 0.36;

  const gun = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.1, 0.6), mat(0x222222));
  gun.position.set(0.2, 1.3, 0.35);

  head.userData.part = 'head';
  for (const m of [torso, legL, legR, armL, armR, gun]) m.userData.part = 'body';
  for (const m of [torso, head, visor, legL, legR, armL, armR, gun]) {
    m.castShadow = true;
    g.add(m);
  }
  return { group: g, head, hittable: [head, torso, legL, legR, armL, armR] };
}

/**
 * Optional external model support (demonstrates loading common 3D formats).
 * Looks for /assets/player_t.glb, /assets/player_ct.glb (glTF) or .obj equivalents.
 * If you add third-party models, include their license/attribution in README.md.
 * Returns a THREE.Object3D or null if not present.
 */
export async function tryLoadExternalModel(team) {
  const base = `/assets/player_${team.toLowerCase()}`;
  const gltfLoader = new GLTFLoader();
  const objLoader = new OBJLoader();
  try {
    const gltf = await gltfLoader.loadAsync(`${base}.glb`);
    return gltf.scene;
  } catch { /* not present */ }
  try {
    return await objLoader.loadAsync(`${base}.obj`);
  } catch { /* not present */ }
  return null;
}
