// Procedurally generated sound effects (no external audio assets).
// Buffers are synthesized with raw sample math, then played either flat (local)
// or through THREE.PositionalAudio (3D positional: footsteps, gunshots, explosions).
import * as THREE from 'three';

function makeBuffer(ctx, duration, fn) {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * duration);
  const buf = ctx.createBuffer(1, len, sr);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = fn(i / sr, i, sr);
  return buf;
}

const rnd = () => Math.random() * 2 - 1;

// Simple one-pole lowpass applied in-place over generated noise
function lowpass(data, alpha) {
  let y = 0;
  for (let i = 0; i < data.length; i++) { y += alpha * (data[i] - y); data[i] = y; }
}

export class AudioManager {
  constructor(camera) {
    this.listener = new THREE.AudioListener();
    camera.add(this.listener);
    this.ctx = this.listener.context;
    this.buffers = {};
    this._generate();
    this.scene = null;
  }

  _generate() {
    const ctx = this.ctx;
    const B = this.buffers;

    // Gunshots: noise burst with sharp attack + decaying body, plus low "thump"
    const gunshot = (dur, bodyFreq, punch) => {
      const buf = makeBuffer(ctx, dur, (t) => {
        const env = Math.exp(-t * (10 / dur));
        const crack = rnd() * Math.exp(-t * 90) * 1.2;
        const body = rnd() * env * 0.5;
        const thump = Math.sin(2 * Math.PI * bodyFreq * t) * Math.exp(-t * 30) * punch;
        return crack + body + thump;
      });
      lowpass(buf.getChannelData(0), 0.55);
      return buf;
    };
    B.pistol = gunshot(0.22, 160, 0.5);
    B.deagle = gunshot(0.35, 110, 0.9);
    B.rifle = gunshot(0.28, 130, 0.7);
    B.awp = gunshot(0.6, 75, 1.2);

    // Footstep: tiny filtered noise tap
    B.step = makeBuffer(ctx, 0.09, (t) => rnd() * Math.exp(-t * 70) * 0.5);
    lowpass(B.step.getChannelData(0), 0.18);

    // Explosion: long low rumble + initial blast
    B.boom = makeBuffer(ctx, 1.1, (t) => {
      const blast = rnd() * Math.exp(-t * 25) * 1.4;
      const rumble = rnd() * Math.exp(-t * 4) * 0.9;
      return blast + rumble;
    });
    lowpass(B.boom.getChannelData(0), 0.12);

    // Reload: two mechanical clicks
    B.reload = makeBuffer(ctx, 0.5, (t) => {
      const c1 = (t > 0.02 && t < 0.05) ? rnd() * 0.6 : 0;
      const c2 = (t > 0.32 && t < 0.36) ? rnd() * 0.7 : 0;
      return c1 + c2;
    });

    // Dry fire click
    B.click = makeBuffer(ctx, 0.06, (t) => rnd() * Math.exp(-t * 150) * 0.4);

    // Knife swing whoosh
    B.swing = makeBuffer(ctx, 0.18, (t) => rnd() * Math.sin(Math.PI * t / 0.18) * 0.25);
    lowpass(B.swing.getChannelData(0), 0.08);

    // Hit feedback (local, when you hit someone)
    B.hit = makeBuffer(ctx, 0.08, (t) => Math.sin(2 * Math.PI * 1100 * t) * Math.exp(-t * 60) * 0.4);

    // Hurt grunt-ish thud (when you take damage)
    B.hurt = makeBuffer(ctx, 0.15, (t) => Math.sin(2 * Math.PI * 90 * t) * Math.exp(-t * 25) * 0.8 + rnd() * Math.exp(-t * 50) * 0.3);

    // Bounce tick for grenades
    B.bounce = makeBuffer(ctx, 0.05, (t) => Math.sin(2 * Math.PI * 600 * t) * Math.exp(-t * 120) * 0.5);

    // Round start beep / end buzz
    B.beep = makeBuffer(ctx, 0.25, (t) => Math.sin(2 * Math.PI * 880 * t) * Math.exp(-t * 12) * 0.35);
    B.buzz = makeBuffer(ctx, 0.5, (t) => Math.sin(2 * Math.PI * 220 * t) * Math.sin(2 * Math.PI * 224 * t) * Math.exp(-t * 5) * 0.5);
  }

  resume() {
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  /** Non-positional playback (UI / own weapon). */
  play(name, volume = 1, rate = 1) {
    const buf = this.buffers[name];
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate * (0.95 + Math.random() * 0.1);
    const g = this.ctx.createGain();
    g.gain.value = volume;
    src.connect(g).connect(this.listener.getInput());
    src.start();
  }

  /** Positional 3D playback at a world position. */
  playAt(name, pos, volume = 1, refDist = 4) {
    if (!this.scene || !this.buffers[name]) return;
    const holder = new THREE.Object3D();
    holder.position.copy(pos);
    this.scene.add(holder);
    const audio = new THREE.PositionalAudio(this.listener);
    audio.setBuffer(this.buffers[name]);
    audio.setRefDistance(refDist);
    audio.setVolume(volume);
    audio.setPlaybackRate(0.95 + Math.random() * 0.1);
    holder.add(audio);
    audio.play();
    audio.source.onended = () => { holder.remove(audio); this.scene.remove(holder); };
  }
}
