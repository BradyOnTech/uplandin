#!/usr/bin/env node
// Renders the menu art in public/art/menus3d from the running game, so the
// menus show the game as it is rather than painted or stale frames:
//
//   grounds  one card per core ground: a dog on point in the ground's own
//            country, with what the ground is known for behind it.
//   title    the home backdrop: a setter on point in Sharptail's bluestem as
//            the sun goes down, with room at the left for the menu.
//   dogs     every breed, look and coat on point, from the dog portrait page.
//   young    the same portraits of a dog in its first season, for every
//            portrait already there in the breed's own look.
//   guns     the four sporting shotguns without hands, exported from the
//            existing menu art studio page.
//
// Start a dev server first (npm run dev), then:
//   npm run art:menus -- --url http://localhost:5173 [--only grounds|title|dogs|young|guns] [--breeds griffon,gsp] [--guns remington-870] [--chrome /path/to/chrome]
//   npm run art:menus -- --url http://127.0.0.1:4797 --only grounds [--areas quail-fields] [--out output/menu-trials]
//   npm run art:menus -- --only guns --out output/menu-trials [--dry-run]
// The default --only set remains grounds,title,dogs; young and guns are opt-in.
// A GPU takes a few seconds a picture; software rendering takes minutes.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';
import { isShaderProgramFailure } from './offline-shader-errors.mjs';

const args = process.argv.slice(2), arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback;
};
const BASE = arg('url', 'http://localhost:5173').replace(/\/$/, '');
const ONLY = arg('only', 'grounds,title,dogs').split(',');
const AREAS = arg('areas', '').split(',').filter(Boolean);
// Dog portraits for these breeds only (all by default), e.g. after adding one.
const BREEDS = arg('breeds', '').split(',').filter(Boolean);
// Gun cards for these ids only (all four by default), e.g. for a bounded trial.
const GUNS = arg('guns', '').split(',').filter(Boolean);
const OUT = resolve(arg('out', join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'art', 'menus3d')));
const MANIFEST_PATH = arg('manifest', '') ? resolve(arg('manifest', '')) : null;
const chrome = arg('chrome', process.env.PUPPETEER_EXECUTABLE_PATH);
const SHOT_NAMES = ['grounds', 'title', 'dogs', 'young', 'guns'];
const manifest = { version: 1, generatedAt: new Date().toISOString(), base: BASE, out: OUT, shots: {} };
const fileSha256 = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const unknownShots = ONLY.filter(shot => !SHOT_NAMES.includes(shot));
if (unknownShots.length) throw new Error(`Unknown --only value(s): ${unknownShots.join(', ')}. Use ${SHOT_NAMES.join(', ')}.`);

// The frames chosen in December 2026, for the sculpted dogs. Each is staged: the
// dog is stood on point at `x`, `z` and the camera stood off it, so the picture
// is the same from run to run. If a ground's cover or landform changes, look at
// the result before keeping it.
//
//   from     bearing from the dog to the camera, radians
//   turn     how far the dog is turned from facing the lens, degrees
//   r, h     how far off the camera stands, and how high above the dog's feet
//   up       height above the dog's feet the lens looks at
//   shift    where the dog stands across the picture, -1 left to 1 right
//   reflect  light thrown back on the dog's shaded side, as a photographer's
//            reflector would; the field is left as it is
const SHOTS = [
  // The orange plum thickets.
  { area: 'quail-fields', tod: 'evening', breed: 'english-setter', coat: 'tricolor', seed: 31,
    x: -34.08, z: .86, from: -.96, turn: -60, r: 2.8, h: .55, up: .55, fov: 32, reflect: [1.15, 1.1, 1.02] },
  // The edge of the slough: cattails, and the windbreak turning behind them.
  { area: 'pheasant-coverts', tod: 'evening', breed: 'gsp', coat: 'liver-white', seed: 11,
    x: 45.79, z: -6.36, from: -1.18, turn: 58, r: 2.8, h: .5, up: .58, fov: 32, reflect: [1.4, 1.25, 1.08] },
  // Bluestem on the hill, over the plowed bottom and the far hills.
  { area: 'sharptail-prairie', tod: 'evening', breed: 'griffon', coat: 'steel-gray', seed: 41,
    x: -92.2, z: -.7, sun: 140, turn: 58, r: 2.8, h: .55, up: .52, fov: 32, reflect: [2.1, 1.75, 1.4] },
  // Under the basalt rim.
  { area: 'chukar-ridge', tod: 'morning', breed: 'gsp', coat: 'liver-roan', seed: 24,
    x: 325.7, z: 28.1, from: .6, turn: -58, r: 2.8, h: .55, up: .55, fov: 32 },
].map(shot => ({ weather: 'mild', month: 'october', shift: 0, ...shot }));
// `sun` in place of `from` is the camera's bearing in degrees off the sunny
// side: near 180 the lens looks into the sun.
const TITLE = { area: 'sharptail-prairie', tod: 'lastlight', weather: 'mild', month: 'october', breed: 'english-setter', coat: 'orange-belton', seed: 12,
  x: -92.2, z: -.7, sun: -168, turn: -52, r: 3.1, h: .5, up: .62, fov: 36, shift: .16, reflect: [1.7, 1.38, 1.12] };
const COATS = { 'english-setter': ['orange-belton', 'blue-belton', 'tricolor', 'liver-belton', 'lemon-belton'],
  gsp: ['liver-roan', 'liver-white', 'solid-liver', 'black-roan'], griffon: ['steel-gray'] };
const DEFAULT_COAT = { 'english-setter': 'orange-belton', gsp: 'liver-white', griffon: 'steel-gray' };
const DEFAULT_LOOK = { 'english-setter': 'faceted', gsp: 'smooth', griffon: 'faceted' };
/** Each breed's own look, for the portraits of young dogs, and how far those have grown (career.ts `dogGrown`). */
const HOUSE_LOOK = { ...DEFAULT_LOOK, 'english-cocker': 'faceted', 'english-pointer': 'smooth', vizsla: 'smooth', 'american-brittany': 'faceted' }, YOUNG = .4;
const GUN_IDS = ['remington-870', 'semi-auto', 'side-by-side', 'over-under'];
const DOG_POSE = 'point';

if (args.includes('--dry-run')) {
  const plan = {
    dryRun: true, base: BASE, out: OUT, only: ONLY,
    grounds: ONLY.includes('grounds')
      ? SHOTS.filter(shot => !AREAS.length || AREAS.includes(shot.area))
      : [],
    title: ONLY.includes('title') ? TITLE : null,
    dogs: ONLY.includes('dogs')
      ? { breeds: Object.keys(COATS).filter(breed => !BREEDS.length || BREEDS.includes(breed)), pose: DOG_POSE, ground: false, omitBackground: true }
      : null,
    guns: ONLY.includes('guns') ? GUN_IDS.filter(gun => !GUNS.length || GUNS.includes(gun)) : [],
  };
  console.log(JSON.stringify(plan, null, 2));
  process.exit(0);
}

const browser = await puppeteer.launch({ ...(chrome ? { executablePath: chrome } : {}), protocolTimeout: 1800000,
  args: ['--no-sandbox', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--force_high_performance_gpu', ...(process.platform === 'win32' ? ['--use-angle=d3d11', '--enable-gpu'] : [])] });
mkdirSync(join(OUT, 'dogs'), { recursive: true });
const healthFailures = [];

/** Collect page/console/WebGL failures and loaded asset requests for one shot. */
function attachHealth(page) {
  const health = {
    pageErrors: [], consoleErrors: [], shaderErrors: [], warnings: [],
    failedRequests: [], badResponses: [], woodyGlbs: [], quailKitGlbs: [],
    configMismatches: [], contextLost: 0, shot: '',
  };
  page.on('pageerror', error => health.pageErrors.push(String(error)));
  page.on('console', message => {
    const text = message.text();
    if (isShaderProgramFailure(text)) health.shaderErrors.push(text);
    else if (message.type() === 'error') health.consoleErrors.push(text);
    else if (message.type() === 'warning' && /shader|program|webgl|glsl|link/i.test(text)) health.warnings.push(text);
  });
  page.on('request', request => {
    try {
      const pathname = new URL(request.url()).pathname;
      if (/\/models\/woody-kit\/[^/]+\.glb$/.test(pathname)) health.woodyGlbs.push(pathname.split('/').pop());
      else if (/\/models\/quail-kit\/[^/]+\.glb$/.test(pathname)) health.quailKitGlbs.push(pathname.split('/').pop());
    } catch { /* non-URL request */ }
  });
  page.on('requestfailed', request => health.failedRequests.push(`${request.url()} ${request.failure()?.errorText ?? ''}`));
  page.on('response', response => {
    if (response.status() >= 400 && !/\/favicon\.ico(\?|$)/.test(response.url())) health.badResponses.push(`${response.status()} ${response.url()}`);
  });
  return health;
}

async function armHealth(page) {
  await page.evaluateOnNewDocument(() => {
    window.__menuArtHealth = { contextLost: 0 };
    window.addEventListener('webglcontextlost', () => { window.__menuArtHealth.contextLost++; }, true);
  });
}

function healthFailed(health) {
  return !!(health.pageErrors.length || health.shaderErrors.length || health.contextLost
    || health.failedRequests.length || health.badResponses.length || health.configMismatches.length);
}

async function finishHealth(page, health, shot) {
  health.shot = shot;
  health.contextLost = await page.evaluate(() => window.__menuArtHealth?.contextLost ?? 0).catch(() => 0);
  health.woodyGlbs = [...new Set(health.woodyGlbs)].sort();
  health.quailKitGlbs = [...new Set(health.quailKitGlbs)].sort();
  if (healthFailed(health)) healthFailures.push({
    shot, pageErrors: health.pageErrors, shaderErrors: health.shaderErrors,
    consoleErrors: health.consoleErrors, contextLost: health.contextLost,
    failedRequests: health.failedRequests, badResponses: health.badResponses,
    configMismatches: health.configMismatches,
  });
  return health;
}

function compactHealth(health) {
  return {
    ok: !healthFailed(health),
    pageErrors: health.pageErrors.length, consoleErrors: health.consoleErrors.length,
    shaderErrors: health.shaderErrors.length, warnings: health.warnings.length,
    failedRequests: health.failedRequests.length, badResponses: health.badResponses.length,
    contextLost: health.contextLost, woodyGlbs: health.woodyGlbs.length,
    quailKitGlbs: health.quailKitGlbs.length,
    ...(health.configMismatches.length ? { configMismatches: health.configMismatches } : {}),
    ...(health.pageErrors.length ? { pageErrorText: health.pageErrors } : {}),
    ...(health.shaderErrors.length ? { shaderErrorText: health.shaderErrors } : {}),
    ...(health.consoleErrors.length ? { consoleErrorText: health.consoleErrors.slice(0, 5) } : {}),
    ...(health.badResponses.length ? { badResponseText: health.badResponses } : {}),
  };
}

function configMismatches(spec, config) {
  const mismatches = [];
  if (spec.weather && config.condition !== spec.weather) mismatches.push(`condition ${config.condition} != ${spec.weather}`);
  if (spec.month && String(config.day?.month ?? '').toLowerCase() !== spec.month.toLowerCase()) mismatches.push(`month ${config.day?.month ?? null} != ${spec.month}`);
  if (spec.seed !== undefined && config.seed !== undefined && config.seed !== null && Number(config.seed) !== Number(spec.seed)) mismatches.push(`seed ${config.seed} != ${spec.seed}`);
  return mismatches;
}

/** Open the shot's hunt, paused, with the gun out of the picture. */
async function openHunt(shot) {
  const { area, tod, breed, coat, seed, weather, month } = shot;
  const page = await browser.newPage();
  const health = attachHealth(page);
  await armHealth(page);
  await page.setViewport({ width: 1280, height: 720 });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  const query = new URLSearchParams({ area, quality: 'high', tod, capture: '1', breed, coat, seed: String(seed), weather, month });
  await page.goto(`${BASE}/index3d.html?${query}`, { waitUntil: 'load', timeout: 180000 });
  await page.waitForFunction(() => window.__ready3d === true, { timeout: 600000, polling: 250 });
  const config = await page.evaluate(() => {
    window.__api3d.pause(true); window.__gunAudit?.setVisible(false);
    const day = window.__fieldReview?.day?.() ?? null, hunt = window.__api3d.hunt();
    return { seed: hunt.seed ?? null, day, condition: day?.condition ?? hunt.condition ?? null };
  });
  health.configMismatches = configMismatches(shot, config);
  return { page, health, config };
}

/** Stand the dog and the camera, take the picture twice as large and bring it down to size. */
async function take(shot, name, width, quality) {
  const started = Date.now();
  const { page, health, config } = await openHunt(shot);
  try {
    const base64 = await page.evaluate(async ({ shot, width, quality }) => {
      const api = window.__api3d, { fieldTimeOfDay } = await import('/src/three/palette.ts');
      const degrees = Math.PI / 180, azimuth = fieldTimeOfDay(shot.area, shot.tod).sunAzimuth * degrees;
      const phi = shot.from ?? Math.atan2(Math.cos(azimuth), Math.sin(azimuth)) + shot.sun * degrees;
      const x = shot.x + Math.cos(phi) * shot.r, z = shot.z + Math.sin(phi) * shot.r;
      const dog = api.stagePoint(shot.x, shot.z, phi + shot.turn * degrees, 1.7);
      // Coats can still be put on after the field opens, so they are lit twice.
      const coats = new Map(), light = shot.reflect?.map(v => v.toFixed(3)).join(',');
      const reflect = () => {
        if (!light) return;
        const worn = new Set();
        api.scene().traverse(node => { if (node.isSkinnedMesh) for (const material of [node.material].flat()) worn.add(material); });
        for (const coat of worn) {
          if (coats.has(coat)) continue;
          coats.set(coat, false);
          const compile = coat.onBeforeCompile, key = coat.customProgramCacheKey();
          coat.onBeforeCompile = function (shader, renderer) {
            compile.call(this, shader, renderer); coats.set(coat, true);
            shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `outgoingLight *= vec3(${light});\n#include <opaque_fragment>`);
          };
          coat.customProgramCacheKey = () => `${key}|reflect ${light}`; coat.needsUpdate = true;
        }
      };
      reflect();
      // The ground's near grass grows round the hunter, so they stand behind the lens.
      api.setPose(x + Math.cos(phi) * 4, z + Math.sin(phi) * 4, 0, 0);
      const across = shot.shift * Math.tan(shot.fov * degrees / 2) * 16 / 9 * shot.r;
      api.frame({ at: [x, Math.max(window.__dogAudit.heightAt(x, z) + .28, dog.y + shot.h), z],
        toward: [dog.x - Math.sin(phi) * across, dog.y + shot.up, dog.z + Math.cos(phi) * across], fov: shot.fov });
      api.effects()?.setLens(shot.r, 0);
      for (let i = 0; i < 16; i++) { if (i === 8) reflect(); api.renderOnce(1); await new Promise(resolve => requestAnimationFrame(resolve)); }
      if (light && ![...coats.values()].some(Boolean)) throw new Error('The reflector never reached the dog');
      const large = await createImageBitmap(await api.picture(2560, 32));
      const canvas = new OffscreenCanvas(width, width * 9 / 16), draw = canvas.getContext('2d');
      draw.imageSmoothingQuality = 'high'; draw.drawImage(large, 0, 0, canvas.width, canvas.height);
      const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/webp', quality: quality / 100 })).arrayBuffer());
      let text = ''; for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
      return btoa(text);
    }, { shot, width, quality });
    const outFile = join(OUT, `${name}.webp`);
    writeFileSync(outFile, Buffer.from(base64, 'base64'));
    const done = { output: outFile, width, height: width * 9 / 16, bytes: statSync(outFile).size, sha256: fileSha256(outFile),
      day: config, recipe: shot, health: compactHealth(await finishHealth(page, health, name)) };
    manifest.shots[name] = done;
    console.log(name, JSON.stringify({ ...done, elapsedMs: Date.now() - started }));
  } finally { await page.close(); }
}

if (ONLY.includes('grounds')) for (const shot of SHOTS.filter(shot => !AREAS.length || AREAS.includes(shot.area))) await take(shot, shot.area, 1280, 86);
if (ONLY.includes('title')) await take(TITLE, 'title-landscape', 2560, 82);

if (ONLY.includes('dogs')) {
  const started = Date.now();
  const page = await browser.newPage();
  const health = attachHealth(page);
  await armHealth(page);
  await page.setViewport({ width: 600, height: 400, deviceScaleFactor: 1 });
  const shots = [];
  const shoot = async (breed, look, coat, name) => {
    const outFile = join(OUT, 'dogs', `${name}.webp`);
    await page.goto(`${BASE}/tools3d/dog-portrait.html?breed=${breed}&style=${look}&coat=${coat}&pose=${DOG_POSE}&noground`, { waitUntil: 'load', timeout: 180000 });
    await page.waitForFunction(() => window.dogPortraitReady === true, { timeout: 300000, polling: 200 });
    await new Promise(resolve => setTimeout(resolve, 1200));
    await page.screenshot({ path: outFile, type: 'webp', quality: 88, omitBackground: true });
    shots.push({ name, breed, style: look, coat, pose: DOG_POSE, ground: false, omitBackground: true, width: 600, height: 400, quality: 88, bytes: statSync(outFile).size, output: outFile });
  };
  const breeds = Object.keys(COATS).filter(breed => !BREEDS.length || BREEDS.includes(breed));
  for (const breed of breeds) for (const look of ['faceted', 'smooth']) {
    for (const coat of COATS[breed]) await shoot(breed, look, coat, `${breed}-${look}-${coat}`);
    await shoot(breed, look, DEFAULT_COAT[breed], `${breed}-${look}`);
  }
  for (const breed of breeds) await shoot(breed, DEFAULT_LOOK[breed], DEFAULT_COAT[breed], breed);
  const h = await finishHealth(page, health, 'dogs');
  console.log('dogs', JSON.stringify({
    count: shots.length, pose: DOG_POSE, ground: false, omitBackground: true,
    viewport: { width: 600, height: 400, deviceScaleFactor: 1 }, quality: 88,
    health: compactHealth(h), files: shots, elapsedMs: Date.now() - started,
  }));
  await page.close();
}

if (ONLY.includes('young')) {
  const page = await browser.newPage(), health = attachHealth(page), started = Date.now();
  await armHealth(page);
  await page.setViewport({ width: 600, height: 400, deviceScaleFactor: 1 });
  let count = 0;
  for (const [breed, look] of Object.entries(HOUSE_LOOK).filter(([breed]) => !BREEDS.length || BREEDS.includes(breed))) {
    const lead = `${breed}-${look}-`;
    for (const file of readdirSync(join(OUT, 'dogs')).filter(name => name.startsWith(lead) && !name.endsWith('-young.webp'))) {
      const coat = file.slice(lead.length, -'.webp'.length);
      await page.goto(`${BASE}/tools3d/dog-portrait.html?breed=${breed}&style=${look}&coat=${coat}&grown=${YOUNG}&pose=${DOG_POSE}&noground`, { waitUntil: 'load', timeout: 180000 });
      await page.waitForFunction(() => window.dogPortraitReady === true, { timeout: 300000, polling: 200 });
      await new Promise(resolve => setTimeout(resolve, 1200));
      await page.screenshot({ path: join(OUT, 'dogs', `${lead}${coat}-young.webp`), type: 'webp', quality: 88, omitBackground: true }); count++;
    }
  }
  console.log('young', JSON.stringify({ count, grown: YOUNG, health: compactHealth(await finishHealth(page, health, 'young')), elapsedMs: Date.now() - started }));
  await page.close();
}

if (ONLY.includes('guns')) {
  const page = await browser.newPage();
  const health = attachHealth(page);
  await armHealth(page);
  await page.setViewport({ width: 1000, height: 760, deviceScaleFactor: 1 });
  try {
    // The studio is the existing manual authoring entry for the four real
    // no-hands shotgun renders. Clicking its own gun and export controls keeps
    // the same scene, lights, camera and 900×300 WebP q0.88 export.
    await page.goto(`${BASE}/tools3d/menu-art-studio.html`, { waitUntil: 'networkidle0', timeout: 180000 });
    await page.waitForFunction(() => !!document.querySelector('[data-gun]') && !!document.querySelector('#export') && !!document.querySelector('#model'), { timeout: 60000 });
    mkdirSync(join(OUT, 'guns'), { recursive: true });
    let count = 0;
    for (const gun of GUN_IDS.filter(gun => !GUNS.length || GUNS.includes(gun))) {
      const started = Date.now();
      const studioId = `guns/${gun}`;
      await page.click(`[data-gun="${gun}"]`);
      await page.waitForFunction(expected => {
        const status = document.querySelector('#status')?.textContent ?? '';
        const canvas = document.querySelector('#model');
        return status.startsWith(`${expected} ready`) && canvas && !canvas.hidden;
      }, { timeout: 120000 }, studioId);
      await page.click('#export');
      await page.waitForFunction(expected => {
        const save = document.querySelector('#save');
        return save && !save.hidden && typeof save.href === 'string' && save.href.startsWith('data:image/webp') && save.download === expected;
      }, { timeout: 120000 }, `guns-${gun}.webp`);
      const dataUrl = await page.$eval('#save', element => element.href);
      const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
      const outFile = join(OUT, 'guns', `${gun}.webp`);
      writeFileSync(outFile, bytes);
      count++;
      console.log('gun', JSON.stringify({
        gun, source: 'tools3d/menu-art-studio.html', hands: false,
        width: 900, height: 300, quality: 88, bytes: bytes.length, output: outFile,
        elapsedMs: Date.now() - started,
      }));
    }
    const h = await finishHealth(page, health, 'guns');
    console.log('guns', JSON.stringify({ count, source: 'tools3d/menu-art-studio.html', hands: false, width: 900, height: 300, quality: 88, health: compactHealth(h) }));
  } finally { await page.close(); }
}
if (!existsSync(OUT)) throw new Error(`Missing ${OUT}`);
await browser.close();
if (MANIFEST_PATH) {
  manifest.finishedAt = new Date().toISOString();
  manifest.healthFailures = healthFailures;
  mkdirSync(dirname(MANIFEST_PATH), { recursive: true });
  writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2));
  console.log('manifest', JSON.stringify({ path: MANIFEST_PATH, shots: Object.keys(manifest.shots) }));
}
if (healthFailures.length) {
  console.error('health-failures', JSON.stringify(healthFailures));
  process.exitCode = 1;
}
