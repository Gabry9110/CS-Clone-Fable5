// Dev-only: records the README gameplay GIF using the opt-in ?demo bot mode.
// Launches a headless Chromium-based browser (Brave flatpak by default), connects
// two bot players, waits for round 2 (rifles + grenades), captures frames from the
// T bot's POV and assembles docs/gameplay.gif with ffmpeg.
//
// Prereqs: server running on :8087, ffmpeg on PATH, a Chromium-based browser.
//   BROWSER_CMD override, e.g.: BROWSER_CMD="chromium" node test/capture-gif.js
import { spawn, execFileSync } from 'child_process';
import fs from 'fs';
import puppeteer from 'puppeteer-core';

const PORT = 8087;
const DEBUG_PORT = 9222;
const FRAME_DIR = '/tmp/csgif';
const OUT = new URL('../docs/gameplay.gif', import.meta.url).pathname;
const CAPTURE_SECONDS = 14;

const browserCmd = process.env.BROWSER_CMD
  ? process.env.BROWSER_CMD.split(' ')
  : ['flatpak', 'run', 'com.brave.Browser'];

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// --- Launch browser headless with remote debugging ---
const browserProc = spawn(browserCmd[0], [
  ...browserCmd.slice(1),
  '--headless',
  `--remote-debugging-port=${DEBUG_PORT}`,
  '--user-data-dir=/tmp/csgif-profile',
  '--no-first-run', '--mute-audio',
  '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
  '--window-size=960,600',
  'about:blank'
], { stdio: 'ignore' });

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

let browser;
try {
  // Wait for the DevTools endpoint
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`);
      if (res.ok) break;
    } catch { /* not up yet */ }
    if (i > 60) throw new Error('Browser DevTools endpoint never came up');
    await sleep(500);
  }
  browser = await puppeteer.connect({
    browserURL: `http://127.0.0.1:${DEBUG_PORT}`,
    defaultViewport: { width: 960, height: 540 }
  });
  log('Connected to browser');

  let povPage, botPage;
  const openBot = async (team, name) => {
    const page = await browser.newPage();
    page.on('pageerror', (e) => log(`[${name}] pageerror:`, e.message));
    page.on('console', (m) => log(`[${name}] console.${m.type()}:`, m.text()));
    await page.goto(`http://127.0.0.1:${PORT}/?demo=${team}&name=${name}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__cs && window.__cs.joined, { timeout: 30000 });
    log(`${name} (${team}) joined`);
    return page;
  };

  try {
    povPage = await openBot('T', 'Phoenix');
    botPage = await openBot('CT', 'GSG-9');

    // Wait for round 2 to go live so bots carry rifles/grenades (round 1 win pays $3250).
    // Baseline-relative so a server with prior scores still works.
    const base = await povPage.evaluate(() => window.__cs.scores.T + window.__cs.scores.CT);
    log(`Waiting for a round to complete (bots play round 1; baseline score ${base})...`);
    await povPage.waitForFunction(
      (b) => window.__cs.phase === 'live' && (window.__cs.scores.T + window.__cs.scores.CT) > b,
      { timeout: 180000, polling: 500 }, base
    );
  } catch (err) {
    // Diagnostics: dump game state + screenshot before bailing
    log('FAILED while setting up:', err.message);
    if (povPage) {
      const state = await povPage.evaluate(() => JSON.stringify(window.__cs || null)).catch(() => 'n/a');
      log('game state:', state);
      await povPage.screenshot({ path: '/tmp/csgif-debug.png' }).catch(() => {});
      log('debug screenshot: /tmp/csgif-debug.png');
    }
    throw err;
  }
  log('Round 2 live — capturing', CAPTURE_SECONDS, 'seconds');
  await sleep(1500); // let bots leave spawn

  fs.rmSync(FRAME_DIR, { recursive: true, force: true });
  fs.mkdirSync(FRAME_DIR, { recursive: true });
  const t0 = Date.now();
  let n = 0;
  while (Date.now() - t0 < CAPTURE_SECONDS * 1000) {
    await povPage.screenshot({
      path: `${FRAME_DIR}/f${String(n++).padStart(4, '0')}.jpg`,
      type: 'jpeg', quality: 85
    });
  }
  const fps = n / ((Date.now() - t0) / 1000);
  console.log(`Captured ${n} frames at ${fps.toFixed(1)} fps`);

  await povPage.close();
  await botPage.close();

  fs.mkdirSync(new URL('../docs', import.meta.url).pathname, { recursive: true });
  execFileSync('ffmpeg', [
    '-y', '-framerate', fps.toFixed(2), '-i', `${FRAME_DIR}/f%04d.jpg`,
    '-vf', `fps=${Math.min(10, Math.floor(fps))},scale=640:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5`,
    OUT
  ], { stdio: 'inherit' });
  const size = fs.statSync(OUT).size / 1e6;
  console.log(`Wrote ${OUT} (${size.toFixed(1)} MB)`);
} finally {
  browserProc.kill('SIGTERM');
  if (browserCmd[0] === 'flatpak') {
    try { execFileSync('flatpak', ['kill', browserCmd[2]]); } catch { /* already gone */ }
  }
}
process.exit(0);
