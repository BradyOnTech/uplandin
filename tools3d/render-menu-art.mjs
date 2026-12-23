#!/usr/bin/env node
// Renders the menu art in public/art/menus3d from the running game, so the
// menus show the game as it is rather than painted or stale frames:
//
//   grounds  one card per core ground: a dog on point out in the ground's own
//            cover. Cameras are scored all round the point at low resolution
//            (is the dog actually visible, sunlit, side-on, on level ground,
//            with a clear lens?) and the best is rendered full size.
//   title    the home backdrop: a setter on point in Sharptail's bluestem at
//            evening, wide, under the evening clouds.
//   dogs     every breed, look and coat on point, from the dog portrait page.
//   guns     the four sporting shotguns without hands, exported from the
//            existing menu art studio page.
//
// Start a dev server first (npm run dev), then:
//   npm run art:menus -- --url http://localhost:5173 [--only grounds|title|dogs|guns] [--breeds griffon,gsp] [--guns remington-870] [--chrome /path/to/chrome]
//   npm run art:menus -- --url http://127.0.0.1:4797 --only grounds [--areas quail-fields] [--out output/menu-trials]
//   npm run art:menus -- --only guns --out output/menu-trials [--dry-run]
//   npm run art:menus -- --only title --title-trial --out output/menu-trials
// The default --only set remains grounds,title,dogs; guns is opt-in.
// The v4 larger/sun-side title candidate is opt-in via --title-trial; the
// normal --only title command keeps the original wide title recipe.
// Software rendering takes a few minutes per ground; a GPU is much quicker.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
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
const SHARPTAIL_WARM = args.includes('--sharptail-warm');
const TITLE_TRIAL = args.includes('--title-trial');
const chrome = arg('chrome', process.env.PUPPETEER_EXECUTABLE_PATH);
const SHOT_NAMES = ['grounds', 'title', 'dogs', 'guns'];
const manifest = { version: 1, generatedAt: new Date().toISOString(), base: BASE, out: OUT, shots: {} };
const fileSha256 = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const unknownShots = ONLY.filter(shot => !SHOT_NAMES.includes(shot));
if (unknownShots.length) throw new Error(`Unknown --only value(s): ${unknownShots.join(', ')}. Use ${SHOT_NAMES.join(', ')}.`);

// The frames chosen in October 2026. Seeds keep a ground's hunt, and so its
// points, the same from run to run of the same build. Each ground pins a
// clear, seasonal morning so cards show its true colours; the camera pass
// rejects points/cameras inside tall cover, on steep banks, backlit, or with
// the dog hidden. `accept` is the live pointing-dog predicate per ground.
const GROUNDS = [
  { area: 'pheasant-coverts', tod: 'morning', weather: 'mild', month: 'october',
    breed: 'gsp', coat: 'liver-white', seed: 11, minVisible: .30, minFinalVisible: .30, minLit: .08,
    maxCamCover: .65, maxMidCover: .8, maxLevel: 1.8, maxSlope: .32, maxPoints: 10, maxCameraTrials: 10,
    radii: [3.8, 5.4],
    accept: 'Math.hypot(h.dog.x - h.hunter.x, h.dog.z - h.hunter.z) > 9 && Math.hypot(h.dog.x, h.dog.z - 40) > 70 && cover < .55 && a.slopeAt(h.dog.x, h.dog.z) < .22' },
  { area: 'sharptail-prairie', tod: 'morning', weather: 'mild', month: 'october',
    breed: 'gsp', coat: 'solid-liver', seed: 41, minVisible: .28, minFinalVisible: .30, minLit: .08,
    maxCamCover: .55, maxMidCover: .65, maxLevel: 1.8, maxSlope: .3, maxPoints: 10, maxCameraTrials: 8,
    accept: 'Math.hypot(h.dog.x - h.hunter.x, h.dog.z - h.hunter.z) > 9 && Math.hypot(h.dog.x, h.dog.z - 40) > 70 && cover < .55 && a.slopeAt(h.dog.x, h.dog.z) < .2' },
  { area: 'quail-fields', tod: 'morning', weather: 'mild', month: 'october',
    breed: 'english-setter', coat: 'tricolor', seed: 31, minVisible: .36, minFinalVisible: .32, minLit: .08,
    maxCamCover: .55, maxMidCover: .7, maxLevel: 1.6, maxSlope: .22, maxPoints: 8, maxCameraTrials: 10,
    radii: [4.6, 6.2], fov: 36,
    accept: 'Math.hypot(h.dog.x - h.hunter.x, h.dog.z - h.hunter.z) > 9 && Math.hypot(h.dog.x, h.dog.z - 40) > 70 && cover < .45 && a.slopeAt(h.dog.x, h.dog.z) < .2' },
  { area: 'chukar-ridge', tod: 'morning', weather: 'mild', month: 'october',
    breed: 'gsp', coat: 'liver-roan', seed: 24, minVisible: .28, minFinalVisible: .30, minLit: .08,
    maxCamCover: .6, maxMidCover: .75, maxLevel: 1.0, maxSlope: .17, maxPoints: 12, maxCameraTrials: 10,
    radii: [3.8, 5.4],
    // Morning sun lights the dog from the south while the lens looks north
    // past the point to the column-crowned rim butte above River Road.
    backdrop: { x: 91, z: -320 }, backdropWeight: 1.2, minAlign: .8,
    accept: 'Math.hypot(h.dog.x - h.hunter.x, h.dog.z - h.hunter.z) > 9 && Math.hypot(h.dog.x, h.dog.z - 40) > 70 && cover < .5 && a.slopeAt(h.dog.x, h.dog.z) < .15' },
];
if (SHARPTAIL_WARM) {
  const index = GROUNDS.findIndex(ground => ground.area === 'sharptail-prairie');
  GROUNDS[index] = { ...GROUNDS[index], minLit: .85, minVisible: .3, minFinalVisible: .32, radii: [3.8, 5.2], maxCameraTrials: 10 };
}
const TITLE = { area: 'sharptail-prairie', tod: 'evening', month: 'october', breed: 'english-setter', coat: 'orange-belton', seed: 12 };
const COATS = { 'english-setter': ['orange-belton', 'blue-belton', 'tricolor', 'liver-belton', 'lemon-belton'],
  gsp: ['liver-roan', 'liver-white', 'solid-liver', 'black-roan'], griffon: ['steel-gray'] };
const DEFAULT_COAT = { 'english-setter': 'orange-belton', gsp: 'liver-white', griffon: 'steel-gray' };
const DEFAULT_LOOK = { 'english-setter': 'faceted', gsp: 'smooth', griffon: 'faceted' };
const GUN_IDS = ['remington-870', 'semi-auto', 'side-by-side', 'over-under'];
const DOG_POSE = 'point';

if (args.includes('--dry-run')) {
  const plan = {
    dryRun: true, base: BASE, out: OUT, only: ONLY,
    grounds: ONLY.includes('grounds')
      ? GROUNDS.filter(ground => !AREAS.length || AREAS.includes(ground.area)).map(({ accept, ...ground }) => ground)
      : [],
    title: ONLY.includes('title') ? TITLE : null,
    titleTrial: TITLE_TRIAL,
    dogs: ONLY.includes('dogs')
      ? { breeds: Object.keys(COATS).filter(breed => !BREEDS.length || BREEDS.includes(breed)), pose: DOG_POSE, ground: false, omitBackground: true }
      : null,
    guns: ONLY.includes('guns') ? GUN_IDS.filter(gun => !GUNS.length || GUNS.includes(gun)) : [],
  };
  console.log(JSON.stringify(plan, null, 2));
  process.exit(0);
}

const browser = await puppeteer.launch({ ...(chrome ? { executablePath: chrome } : {}), protocolTimeout: 1800000,
  args: ['--no-sandbox', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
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

/** Open a hunt paused with the gun out of shot; returns the page, sun and health. */
async function openHunt(spec) {
  const { area, tod, breed, coat, seed, weather, month } = spec;
  const page = await browser.newPage();
  const health = attachHealth(page);
  await armHealth(page);
  await page.setViewport({ width: 480, height: 270 });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  const query = new URLSearchParams({ area, quality: 'high', tod, capture: '1', dog: 'generated', breed, coat, seed: String(seed), challenge: 'loaded' });
  if (weather) query.set('weather', weather);
  if (month) query.set('month', month);
  await page.goto(`${BASE}/index3d.html?${query}`, { waitUntil: 'load', timeout: 180000 });
  await page.waitForFunction(() => window.__ready3d === true, { timeout: 600000, polling: 250 });
  await page.evaluate(() => { window.__api3d.pause(true); window.__gunAudit?.setVisible(false); });
  const sun = await page.evaluate(async ({ area, tod }) => {
    const { fieldTimeOfDay } = await import('/src/three/palette.ts');
    return fieldTimeOfDay(area, tod).sunAzimuth * Math.PI / 180;
  }, { area, tod });
  const config = await page.evaluate(() => {
    const day = window.__fieldReview?.day?.() ?? null;
    return {
      seed: window.__api3d.hunt().seed ?? null,
      day,
      condition: day?.condition ?? (() => { try { return window.__api3d.hunt().condition; } catch { return null; } })(),
    };
  });
  health.configMismatches = configMismatches(spec, config);
  return { page, sunAz: sun, health, config };
}

/** Walk on behind the dog until it points where `accept` allows. */
async function nextPoint(page, accept, maxChunks = 12) {
  for (let chunk = 0; chunk < maxChunks; chunk++) {
    const found = await page.evaluate(accept => {
      const api = window.__api3d, audit = window.__dogAudit, ok = new Function('h', 'cover', 'a', `return ${accept}`);
      for (let i = 0; i < 1800; i++) {
        const h = api.hunt();
        if (h.dog.state === 'pointing') {
          if (ok(h, audit?.coverAt(h.dog.x, h.dog.z) ?? 0, audit)) return { heading: h.dog.heading };
          // This point is in deep cover, near the truck or on a steep bank:
          // flush it and walk on so the next point can be considered.
          api.triggerFlush(); api.stepSim(300);
          continue;
        }
        const tx = h.dog.x - Math.cos(h.dog.heading) * 14, tz = h.dog.z - Math.sin(h.dog.heading) * 14;
        const ex = tx - h.hunter.x, ez = tz - h.hunter.z, d = Math.hypot(ex, ez);
        const a = Math.atan2(-ex, -ez), v = d > 30 ? 1.6 : d > 4 ? .9 : 0;
        api.setPose(h.hunter.x - Math.sin(a) * v / 30, h.hunter.z - Math.cos(a) * v / 30, a * 180 / Math.PI, -4);
        api.stepSim(1);
      }
      return null;
    }, accept);
    if (!found) continue;
    // Let the point set, then read where the dog stands (the presentation
    // root only moves when a frame updates).
    const dog = await page.evaluate(() => {
      window.__api3d.stepSim(45); window.__api3d.renderOnce();
      const s = window.__dogAudit.state(); return { x: s.root.x, y: s.root.y, z: s.root.z, state: s.state };
    });
    if (dog.state === 'pointing') return { ...dog, heading: found.heading };
  }
  throw new Error('No point found');
}

/** Stand the camera `r` m from the dog along `phi`, aimed `aim` m over its
 * feet and `lookUp` degrees above that. Several animation frames let the
 * streamed cover round the camera fill in before the picture is taken. */
async function frame(page, dog, { phi, r, lift, lookUp, fov = 40, aim = .55, yawOffset = 0, frames = 8, targetScreenX = null }) {
  await page.evaluate(async ({ dog, phi, r, lift, lookUp, fov, aim, yawOffset, frames, targetScreenX }) => {
    const api = window.__api3d, audit = window.__dogAudit, cx = dog.x + Math.cos(phi) * r, cz = dog.z + Math.sin(phi) * r;
    const canvas = document.getElementById('game3d');
    audit.setFov(fov);
    const baseYaw = Math.atan2(-(dog.x - cx), -(dog.z - cz)) * 180 / Math.PI + yawOffset;
    const setCamera = yawDeg => {
      api.setPose(cx, cz, yawDeg, 0, lift);
      const eye = api.telemetry().camera.y;
      api.setPose(cx, cz, yawDeg, Math.atan2(dog.y + aim - eye, r) * 180 / Math.PI + lookUp, lift);
    };
    let yawDeg = baseYaw;
    setCamera(yawDeg); api.renderOnce();
    if (targetScreenX !== null) {
      const fraction = () => audit.project(dog.x, dog.y + .45, dog.z).x / canvas.clientWidth;
      const f0 = fraction();
      if (Math.abs(f0 - targetScreenX) > .004) {
        const probe = 1;
        setCamera(yawDeg + probe); api.renderOnce();
        const slope = (fraction() - f0) / probe;
        if (Math.abs(slope) > 1e-5) {
          yawDeg += (targetScreenX - f0) / slope;
          setCamera(yawDeg); api.renderOnce();
        }
      }
    }
    for (let i = 0; i < frames; i++) {
      api.renderOnce();
      await new Promise(done => requestAnimationFrame(done));
    }
  }, { dog, phi, r, lift, lookUp, fov, aim, yawOffset, frames, targetScreenX });
}

/** Confirm the settled export-resolution canvas actually shows a substantial,
 * unoccluded pointing dog, and restore the visible-dog render afterwards. */
function measureFinalFrame(page, dog) {
  return page.evaluate(({ dog }) => {
    const api = window.__api3d, audit = window.__dogAudit, canvas = document.getElementById('game3d');
    const state = audit.state();
    const drift = Math.hypot(state.root.x - dog.x, state.root.y - dog.y, state.root.z - dog.z);
    const gl = canvas.getContext('webgl2'), W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    const shown = new Uint8Array(W * H * 4), hidden = new Uint8Array(W * H * 4);
    audit.setBodyVisible(true); api.renderOnce(); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, shown);
    audit.setBodyVisible(false); api.renderOnce(); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, hidden);
    audit.setBodyVisible(true); api.renderOnce();
    const root = state.root;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [ox, oy, oz] of [[-.45, .1, -.45], [.45, .1, .45], [-.45, .75, .45], [.45, .75, -.45], [0, .95, 0], [.45, .1, -.45], [-.45, .1, .45]]) {
      const p = audit.project(root.x + ox, root.y + oy, root.z + oz);
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
    }
    const sx = W / canvas.clientWidth, sy = H / canvas.clientHeight;
    const bx0 = Math.max(0, Math.floor(x0 * sx)), bx1 = Math.min(W - 1, Math.ceil(x1 * sx));
    const by0 = Math.max(0, Math.floor(H - y1 * sy)), by1 = Math.min(H - 1, Math.ceil(H - y0 * sy));
    let changed = 0, area = 0, dogLuma = 0, bgLuma = 0;
    for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
      const i = (y * W + x) * 4; area++;
      const d = Math.abs(shown[i] - hidden[i]) + Math.abs(shown[i + 1] - hidden[i + 1]) + Math.abs(shown[i + 2] - hidden[i + 2]);
      if (d > 24) {
        changed++;
        dogLuma += .2126 * shown[i] + .7152 * shown[i + 1] + .0722 * shown[i + 2];
        bgLuma += .2126 * hidden[i] + .7152 * hidden[i + 1] + .0722 * hidden[i + 2];
      }
    }
    const center = audit.project(root.x, root.y + .45, root.z);
    return {
      state: state.state, pointing: state.state === 'pointing', drift: +drift.toFixed(3),
      visible: area ? changed / area : 0, changedPixels: changed, bboxArea: area,
      dogLuma: changed ? +(dogLuma / changed).toFixed(1) : null,
      bgLuma: changed ? +(bgLuma / changed).toFixed(1) : null,
      contrast: changed ? +(((dogLuma / changed + 8) / (bgLuma / changed + 8))).toFixed(2) : null,
      screenX: +(center.x / canvas.clientWidth).toFixed(3), screenY: +(center.y / canvas.clientHeight).toFixed(3),
      canvas: [W, H], bbox: [bx0, by0, bx1, by1],
    };
  }, { dog });
}

/** Share of the dog's screen box that changes when the dog is hidden, plus
 * the camera site's cover, slope and level relative to the dog. */
function cameraMetrics(page, dog, camera) {
  return page.evaluate(({ dog, camera }) => {
    const api = window.__api3d, audit = window.__dogAudit, canvas = document.getElementById('game3d');
    const gl = canvas.getContext('webgl2'), W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    const shown = new Uint8Array(W * H * 4), hidden = new Uint8Array(W * H * 4);
    const { phi, r, lift, lookUp, fov = 40, aim = .55, yawOffset = 0 } = camera, cx = dog.x + Math.cos(phi) * r, cz = dog.z + Math.sin(phi) * r;
    audit.setFov(fov);
    const yaw = Math.atan2(-(dog.x - cx), -(dog.z - cz)) * 180 / Math.PI + yawOffset;
    api.setPose(cx, cz, yaw, 0, lift);
    api.setPose(cx, cz, yaw, Math.atan2(dog.y + aim - api.telemetry().camera.y, r) * 180 / Math.PI + lookUp, lift);
    audit.setBodyVisible(true); api.renderOnce(); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, shown);
    audit.setBodyVisible(false); api.renderOnce(); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, hidden);
    audit.setBodyVisible(true);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [ox, oy, oz] of [[-.45, .1, -.45], [.45, .1, .45], [-.45, .75, .45], [.45, .75, -.45], [0, .95, 0], [.45, .1, -.45], [-.45, .1, .45]]) {
      const p = audit.project(dog.x + ox, dog.y + oy, dog.z + oz);
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
    }
    const sx = W / canvas.clientWidth, sy = H / canvas.clientHeight;
    const bx0 = Math.max(0, Math.floor(x0 * sx)), bx1 = Math.min(W - 1, Math.ceil(x1 * sx));
    const by0 = Math.max(0, Math.floor(H - y1 * sy)), by1 = Math.min(H - 1, Math.ceil(H - y0 * sy));
    let changed = 0, area = 0;
    for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
      const i = (y * W + x) * 4; area++;
      if (Math.abs(shown[i] - hidden[i]) + Math.abs(shown[i + 1] - hidden[i + 1]) + Math.abs(shown[i + 2] - hidden[i + 2]) > 24) changed++;
    }
    const coverAt = (x, z) => audit.coverAt?.(x, z) ?? 0, slopeAt = (x, z) => audit.slopeAt?.(x, z) ?? 0;
    return {
      visible: area ? changed / area : 0,
      coverCam: coverAt(cx, cz), coverMid: coverAt((cx + dog.x) / 2, (cz + dog.z) / 2),
      slopeCam: slopeAt(cx, cz), slopeDog: slopeAt(dog.x, dog.z),
      heightDelta: audit.heightAt(dog.x, dog.z) - audit.heightAt(cx, cz),
    };
  }, { dog, camera });
}

if (ONLY.includes('grounds')) for (const ground of GROUNDS.filter(ground => !AREAS.length || AREAS.includes(ground.area))) {
  const started = Date.now();
  const { page, sunAz, health, config } = await openHunt(ground);
  try {
    const accept = ground.accept ?? 'Math.hypot(h.dog.x - h.hunter.x, h.dog.z - h.hunter.z) > 9 && Math.hypot(h.dog.x, h.dog.z - 40) > 70 && cover < .6';
    const radii = ground.radii ?? [3.8, 6.2];
    const fov = ground.fov ?? 40, aim = ground.aim ?? .55, lookUp = ground.lookUp ?? 3, yawOffset = ground.yawOffsetDeg ?? 0;
    const phis = ground.phiDeg === undefined ? Array.from({ length: 12 }, (_, k) => k * Math.PI / 6) : [ground.phiDeg * Math.PI / 180];
    let chosen = null, pointError = null, lastFinal = null;
    for (let attempt = 0; attempt < (ground.maxPoints ?? 10); attempt++) {
      await page.setViewport({ width: 480, height: 270 });
      // Out in the ground's own cover, away from the truck, not deep in a stand.
      let dog;
      try { dog = await nextPoint(page, accept, attempt === 0 ? 80 : 14); } catch (error) { pointError = error; break; }
      const cameras = [];
      for (const phi of phis) for (const r of radii) {
        const camera = { phi, r, lift: ground.lift ?? (r < 5 ? -.7 : -.55), lookUp, fov, aim, yawOffset };
        const m = await cameraMetrics(page, dog, camera);
        const lit = Math.cos(phi) * Math.sin(sunAz) + Math.sin(phi) * Math.cos(sunAz);
        const face = Math.cos(phi - dog.heading), profile = Math.abs(Math.sin(phi - dog.heading));
        const level = Math.abs(m.heightDelta), steep = Math.max(m.slopeCam, m.slopeDog);
        const clearCam = m.coverCam <= (ground.maxCamCover ?? .55) && m.coverMid <= (ground.maxMidCover ?? .65);
        const firmFooting = level <= (ground.maxLevel ?? 2) && steep <= (ground.maxSlope ?? .35);
        const sunlit = lit >= (ground.minLit ?? -1);
        const toBackdrop = ground.backdrop ? Math.atan2(ground.backdrop.z - dog.z, ground.backdrop.x - dog.x) : null;
        const align = toBackdrop === null ? 0 : Math.cos(phi + Math.PI - toBackdrop);
        const aimed = (ground.minAlign ?? -1) <= align;
        const valid = clearCam && firmFooting && sunlit && aimed;
        let score = 3.2 * Math.min(m.visible, .65) / .65 + 1.15 * lit + .5 * profile + .15 * Math.max(0, face) + (r < 5 ? .1 : 0)
          + (ground.backdropWeight ?? 0) * align;
        score -= .35 * Math.max(0, level - .7) + .5 * Math.max(0, steep - .16)
          + (clearCam ? 0 : .6) + (firmFooting ? 0 : .6) + (sunlit ? 0 : .5) + (aimed ? 0 : .6);
        cameras.push({ camera, ...m, lit, profile, align, score, valid });
      }
      cameras.sort((a, b) => (Number(b.valid) - Number(a.valid)) || (b.score - a.score));
      const top = cameras[0], bestVisible = Math.max(...cameras.map(c => c.visible));
      console.log('candidate', ground.area, `point=${attempt + 1}`, JSON.stringify({
        point: { x: +dog.x.toFixed(1), z: +dog.z.toFixed(1), headingDeg: +(dog.heading * 180 / Math.PI).toFixed(0) },
        top: { visible: +top.visible.toFixed(2), lit: +top.lit.toFixed(2), level: +Math.abs(top.heightDelta).toFixed(2), steep: +Math.max(top.slopeCam, top.slopeDog).toFixed(2), coverCam: +top.coverCam.toFixed(2), align: +top.align.toFixed(2), valid: top.valid, phiDeg: +(top.camera.phi * 180 / Math.PI).toFixed(0), r: top.camera.r, score: +top.score.toFixed(2) },
        bestVisible: +bestVisible.toFixed(2),
      }));
      const trials = cameras.filter(candidate => candidate.valid).slice(0, ground.maxCameraTrials ?? 8);
      let pointChosen = null;
      for (const candidate of trials) {
        await page.setViewport({ width: 1280, height: 720 });
        await frame(page, dog, candidate.camera);
        const final = await measureFinalFrame(page, dog);
        lastFinal = final;
        console.log('final-candidate', ground.area, `point=${attempt + 1}`, JSON.stringify({
          point: { x: +dog.x.toFixed(1), z: +dog.z.toFixed(1), headingDeg: +(dog.heading * 180 / Math.PI).toFixed(0) },
          camera: { phiDeg: +(candidate.camera.phi * 180 / Math.PI).toFixed(0), r: candidate.camera.r, fov },
          scoredVisible: +candidate.visible.toFixed(2), final,
        }));
        if (final.pointing && final.drift <= .75 && final.visible >= (ground.minFinalVisible ?? .3)) {
          pointChosen = { dog, ...candidate, final };
          break;
        }
      }
      if (pointChosen) { chosen = pointChosen; break; }
      await page.setViewport({ width: 480, height: 270 });
      // A dog under a thicket, in a deep stand, hidden from every valid camera
      // or with no clean lens: flush and walk on to the next point.
      await page.evaluate(() => { window.__api3d.triggerFlush(); window.__api3d.stepSim(300); });
    }
    if (!chosen) {
      const detail = pointError ? `: ${pointError?.stack ?? pointError}` : (lastFinal ? `: last final ${JSON.stringify(lastFinal)}` : '');
      throw new Error(`No acceptable visible-dog point/camera for ${ground.area}${detail}`);
    }
    const outFile = join(OUT, `${ground.area}.webp`);
    await page.screenshot({ path: outFile, type: 'webp', quality: 86 });
    const day = { day: config.day, condition: config.condition };
    const scene = await page.evaluate(({ area }) => {
      const scene = window.__api3d.scene();
      let quailCloud = null, quailTrack = null;
      scene.traverse(object => {
        const texture = object.material?.uniforms?.uQuailCloudAtlas?.value;
        if (texture) quailCloud = { name: texture.name || null, width: texture.image?.width ?? null, height: texture.image?.height ?? null };
        if (object.name === 'Quail connected tracks and junctions') {
          quailTrack = { vertices: object.geometry?.attributes?.position?.count ?? 0, visible: object.visible };
        }
      });
      return { area, render: window.__api3d.info?.() ?? null, quailCloud, quailTrack };
    }, { area: ground.area });
    const h = await finishHealth(page, health, `ground:${ground.area}`);
    if (ground.area === 'quail-fields' && !(scene.quailCloud?.name === 'quail-cloud-atlas' && scene.quailCloud.width === 768 && scene.quailCloud.height === 384 && (scene.quailTrack?.vertices ?? 0) > 0)) {
      healthFailures.push({ shot: 'ground:quail-fields', scene });
    }
    const outInfo = { bytes: statSync(outFile).size, sha256: fileSha256(outFile) };
    const recipe = { tod: ground.tod, weather: ground.weather, month: ground.month, breed: ground.breed, coat: ground.coat, seed: ground.seed, radii, fov, phiDeg: ground.phiDeg ?? null, yawOffsetDeg: yawOffset, minFinalVisible: ground.minFinalVisible ?? .3, maxPoints: ground.maxPoints ?? 10 };
    manifest.shots[`ground:${ground.area}`] = {
      type: 'ground', area: ground.area, output: outFile, ...outInfo, width: 1280, height: 720,
      point: { x: +chosen.dog.x.toFixed(1), z: +chosen.dog.z.toFixed(1), headingDeg: +(chosen.dog.heading * 180 / Math.PI).toFixed(0) },
      camera: { phiDeg: +(chosen.camera.phi * 180 / Math.PI).toFixed(1), yawOffsetDeg: chosen.camera.yawOffset, r: chosen.camera.r, fov, lift: chosen.camera.lift, lookUp: chosen.camera.lookUp, aim: chosen.camera.aim },
      final: chosen.final, scoredVisible: +chosen.visible.toFixed(3), score: +chosen.score.toFixed(2), lit: +chosen.lit.toFixed(2),
      day, config: { seed: config.seed, condition: config.condition, month: config.day?.month ?? null }, scene, health: compactHealth(h), recipe,
    };
    console.log('ground', ground.area, JSON.stringify({
      visible: +chosen.visible.toFixed(2), score: +chosen.score.toFixed(2), lit: +chosen.lit.toFixed(2),
      phiDeg: +(chosen.camera.phi * 180 / Math.PI).toFixed(0), yawOffsetDeg: chosen.camera.yawOffset, r: chosen.camera.r, fov,
      point: { x: +chosen.dog.x.toFixed(1), z: +chosen.dog.z.toFixed(1), headingDeg: +(chosen.dog.heading * 180 / Math.PI).toFixed(0) },
      day, config: { seed: config.seed, condition: config.condition, month: config.day?.month ?? null },
      final: chosen.final, recipe, scene, health: compactHealth(h), output: outFile, ...outInfo, elapsedMs: Date.now() - started,
    }));
  } finally { await page.close(); }
}

if (ONLY.includes('title')) {
  const started = Date.now();
  const { page, sunAz, health, config } = await openHunt(TITLE);
  try {
    const dog = await nextPoint(page, 'Math.hypot(h.dog.x - h.hunter.x, h.dog.z - h.hunter.z) > 9 && cover < .55');
    let camera, sideLit = null, sideOffsetDeg = null;
    if (TITLE_TRIAL) {
      // Opt-in v4 candidate: larger setter, sunlit three-quarter front side and
      // a slight left-of-centre screen placement for the Home phone crop.
      const sides = [35, -35].map(offsetDeg => {
        const phi = dog.heading + offsetDeg * Math.PI / 180;
        const lit = Math.cos(phi) * Math.sin(sunAz) + Math.sin(phi) * Math.cos(sunAz);
        return { offsetDeg, phi, lit };
      }).sort((a, b) => b.lit - a.lit);
      sideLit = +sides[0].lit.toFixed(2);
      sideOffsetDeg = sides[0].offsetDeg;
      camera = { phi: sides[0].phi, r: 7.8, lift: -.2, lookUp: 4, fov: 38, aim: .55, targetScreenX: .465 };
    } else {
      // Original wide title recipe (default --only title).
      camera = { phi: dog.heading + 35 * Math.PI / 180, r: 11, lift: -.2, lookUp: 4, fov: 42, aim: .62 };
    }
    await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 2 });
    await frame(page, dog, camera);
    const final = await measureFinalFrame(page, dog);
    if (TITLE_TRIAL && (!final.pointing || final.drift > .75 || final.visible < .18)) throw new Error(`Title candidate failed final dog check: ${JSON.stringify(final)}`);
    const outFile = join(OUT, 'title-landscape.webp');
    await page.screenshot({ path: outFile, type: 'webp', quality: 80 });
    const h = await finishHealth(page, health, 'title');
    const outInfo = { bytes: statSync(outFile).size, sha256: fileSha256(outFile) };
    const recipe = { area: TITLE.area, tod: TITLE.tod, month: TITLE.month, breed: TITLE.breed, coat: TITLE.coat, seed: TITLE.seed, titleTrial: TITLE_TRIAL, sideOffsetDeg, r: camera.r, lift: camera.lift, lookUp: camera.lookUp, fov: camera.fov, aim: camera.aim, targetScreenX: camera.targetScreenX ?? null };
    manifest.shots.title = {
      type: 'title', output: outFile, ...outInfo, width: 2560, height: 1440,
      point: { x: +dog.x.toFixed(1), z: +dog.z.toFixed(1), headingDeg: +(dog.heading * 180 / Math.PI).toFixed(0) },
      camera: { phiDeg: +(camera.phi * 180 / Math.PI).toFixed(1), r: camera.r, lift: camera.lift, lookUp: camera.lookUp, fov: camera.fov, aim: camera.aim, targetScreenX: camera.targetScreenX ?? null },
      final, day: config.day, condition: config.condition, resolvedSeed: config.seed, health: compactHealth(h), recipe,
    };
    console.log('title', JSON.stringify({
      area: TITLE.area, tod: TITLE.tod, breed: TITLE.breed, coat: TITLE.coat, seed: TITLE.seed,
      requested: { weather: TITLE.weather ?? null, month: TITLE.month ?? null },
      day: config.day, condition: config.condition, resolvedSeed: config.seed,
      point: { x: +dog.x.toFixed(1), z: +dog.z.toFixed(1), headingDeg: +(dog.heading * 180 / Math.PI).toFixed(0) },
      camera: { phiDeg: +(camera.phi * 180 / Math.PI).toFixed(1), r: camera.r, lift: camera.lift, lookUp: camera.lookUp, fov: camera.fov, aim: camera.aim, targetScreenX: camera.targetScreenX ?? null },
      sideLit, final, recipe,
      viewport: { width: 1280, height: 720, deviceScaleFactor: 2 }, quality: 80,
      health: compactHealth(h), output: outFile, ...outInfo, elapsedMs: Date.now() - started,
    }));
  } finally { await page.close(); }
}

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
