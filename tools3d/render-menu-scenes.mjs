#!/usr/bin/env node
// Takes the places the menus stand in (src/three/menuScenes.ts) from the
// running game: each ground in each light, and the title at last light.
// Each is a picture without the dog, which the menus draw live, and a cut-out
// of whatever grows between the camera and the dog. The title also has its
// land cut from its sky, for the name to stand on the horizon behind it.
//
// Start a dev server first (npm run dev), then:
//   npm run art:scenes -- --url http://localhost:5173 [--only quail-fields-evening,title] [--chrome /path/to/chrome] [--check output/menu-scenes]
// --check also keeps a picture of each with the game's own dog standing there.
// If a ground's cover or landform changes, take its scenes again and look at them.
import { mkdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';
import sharp from 'sharp';

const args = process.argv.slice(2), arg = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const BASE = arg('url', 'http://localhost:5173').replace(/\/$/, ''), ONLY = arg('only', '').split(',').filter(Boolean), CHECK = arg('check', '');
const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'art', 'menus3d', 'scenes');
const chrome = arg('chrome', process.env.PUPPETEER_EXECUTABLE_PATH), W = 1920, H = 1080;
mkdirSync(OUT, { recursive: true }); if (CHECK) mkdirSync(CHECK, { recursive: true });
const SCENES = ['quail-fields', 'pheasant-coverts', 'sharptail-prairie', 'chukar-ridge']
  .flatMap(area => ['dawn', 'morning', 'evening'].map(tod => ({ name: `${area}-${tod}`, area, tod }))).concat({ name: 'title', area: 'sharptail-prairie', tod: 'lastlight' })
  .filter(scene => !ONLY.length || ONLY.includes(scene.name));

const browser = await puppeteer.launch({ ...(chrome ? { executablePath: chrome } : {}), protocolTimeout: 600000,
  args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--force_high_performance_gpu', ...(process.platform === 'win32' ? ['--use-angle=d3d11', '--enable-gpu'] : [])] });

async function take({ name, area, tod }) {
  const page = await browser.newPage(), errors = []; page.on('pageerror', error => errors.push(String(error)));
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto(`${BASE}/index3d.html?${new URLSearchParams({ area, tod, quality: 'high', capture: '1', breed: 'gsp', coat: 'liver-white', weather: 'mild', month: 'october', seed: '12' })}`, { waitUntil: 'load', timeout: 180000 });
  await page.waitForFunction(() => window.__ready3d === true, { timeout: 600000, polling: 250 });
  const shots = await page.evaluate(async ({ area, name, check }) => {
    const api = window.__api3d, scenes = await import('/src/three/menuScenes.ts'), mattes = await import('/tools3d/menu-mattes.ts');
    api.pause(true); window.__gunAudit?.setVisible(false);
    const shot = name === 'title' ? scenes.TITLE_SHOT : scenes.GROUND_SHOTS[area], camera = scenes.shotCamera(shot), scene = api.scene(), ground = window.__dogAudit.heightAt;
    const dog = api.stagePoint(shot.x, shot.z, shot.from - 58 * Math.PI / 180, 1.7), place = ([x, y, z]) => [x + dog.x, y + dog.y, z + dog.z];
    // The ground's near grass grows round the hunter, so they stand behind the lens.
    const frame = () => {
      api.setPose(dog.x + Math.cos(shot.from) * 8, dog.z + Math.sin(shot.from) * 8, 0, 0);
      api.frame({ at: place(camera.at), toward: place(camera.toward), fov: shot.fov }); api.effects()?.setLens(shot.r, 0);
    };
    frame();
    const snap = async (width, frames) => {
      for (let i = 0; i < 6; i++) { api.renderOnce(1); await new Promise(next => requestAnimationFrame(next)); }
      const blob = await api.picture(width, frames), reader = new FileReader();
      return new Promise(next => { reader.onload = () => next(reader.result.split(',')[1]); reader.readAsDataURL(blob); });
    };
    const matte = async draw => { const four = []; for (const [grey, alone] of [[.08, false], [.5, false], [.08, true], [.5, true]]) { draw(grey, alone); four.push(await snap(2560, 16)); } mattes.restore(); return four; };
    const out = { slope: [(ground(dog.x + .3, dog.z) - ground(dog.x - .3, dog.z)) / .6, (ground(dog.x, dog.z + .3) - ground(dog.x, dog.z - .3)) / .6] };
    if (check) out.check = await snap(1920, 16);
    // The ground draws the dog's shade wherever it stands, so it waits behind the lens.
    api.stagePoint(shot.x + Math.cos(shot.from) * 30, shot.z + Math.sin(shot.from) * 30, 0, .3);
    frame(); mattes.dress(scene); out.plate = await snap(2560, 32);
    const near = .24, board = [dog.x + Math.cos(shot.from) * near, dog.y, dog.z + Math.sin(shot.from) * near];
    out.front = await matte((grey, alone) => mattes.screen(scene, grey, alone, board, Math.PI / 2 - shot.from));
    if (name === 'title') out.land = await matte((grey, alone) => mattes.sky(scene, grey, alone));
    return out;
  }, { area, name, check: !!CHECK });
  await page.close();
  const image = text => sharp(Buffer.from(text, 'base64')).resize(W, H, { kernel: 'lanczos3' });
  const plate = await image(shots.plate).raw().toBuffer(), made = [];
  const keep = async (picture, file, options) => { const path = join(OUT, `${file}.webp`); await picture.webp({ effort: 6, smartSubsample: true, ...options }).toFile(path); made.push(`${file} ${Math.round(statSync(path).size / 1024)}k`); };
  await keep(image(shots.plate), name, { quality: 84 });
  for (const [part, four] of [['front', shots.front], ['land', shots.land]]) {
    if (!four) continue;
    const grey = await Promise.all(four.map(text => image(text).greyscale().raw().toBuffer())), rgba = Buffer.alloc(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      const seen = (grey[1][i] - grey[0][i]) / Math.max(8, grey[3][i] - grey[2][i]), alpha = Math.max(0, Math.min(1, (1 - seen - .3) / .56));
      for (let c = 0; c < 3; c++) rgba[i * 4 + c] = alpha ? plate[i * 3 + c] : 0;
      rgba[i * 4 + 3] = Math.round(alpha * 255);
    }
    // Below the skyline it is all land.
    if (part === 'land') for (let x = 0; x < W; x++) {
      let run = 0, y = 0; for (; y < H && run < 6; y++) run = rgba[(y * W + x) * 4 + 3] > 200 ? run + 1 : 0;
      for (; y < H; y++) { const i = y * W + x; rgba[i * 4 + 3] = 255; for (let c = 0; c < 3; c++) rgba[i * 4 + c] = plate[i * 3 + c]; }
    }
    await keep(sharp(rgba, { raw: { width: W, height: H, channels: 4 } }), `${name}-${part}`, { quality: 80, alphaQuality: 90 });
  }
  if (CHECK) await image(shots.check).jpeg({ quality: 90 }).toFile(join(CHECK, `${name}.jpg`));
  console.log(name, made.join(', '), 'slope', shots.slope.map(v => v.toFixed(3)).join(' '), ...errors);
}
const waiting = [...SCENES];
await Promise.all([0, 1].map(async () => { while (waiting.length) await take(waiting.shift()); }));
await browser.close();
