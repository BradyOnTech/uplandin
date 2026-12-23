#!/usr/bin/env node
/**
 * Offline PWA validation against an isolated production build directory.
 *
 *   tools3d/heavy.sh node_modules/.bin/vite build --outDir "$TMP/dist" --emptyOutDir
 *   tools3d/heavy.sh node tools3d/validate-offline-assets.mjs --dist "$TMP/dist" --out output/implementation/offline
 *
 * The script starts its own ephemeral-origin static server, uses disposable
 * browser profiles, and switches the server to destroy all connections for a
 * hard service-worker network boundary. It never writes the build directory.
 */
import puppeteer from 'puppeteer';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import assert from 'node:assert/strict';
import { shaderProgramFailures } from './offline-shader-errors.mjs';

const args = process.argv.slice(2);
const get = (flag, fallback) => args.includes(flag) ? args[args.indexOf(flag) + 1] : fallback;
const dist = resolve(get('--dist', 'dist'));
const out = resolve(get('--out', 'output/implementation/offline'));
const headed = args.includes('--headed');
const sleep = ms => new Promise(done => setTimeout(done, ms));
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.glb': 'model/gltf-binary',
  '.webmanifest': 'application/manifest+json', '.txt': 'text/plain', '.svg': 'image/svg+xml',
};

assert.ok(existsSync(join(dist, 'precache.json')) && existsSync(join(dist, 'sw.js')), 'Pass a completed production build --dist');
const precache = JSON.parse(readFileSync(join(dist, 'precache.json'), 'utf8'));
const version = JSON.parse(readFileSync(join(dist, 'version.json'), 'utf8'));
const woodyManifest = JSON.parse(readFileSync(join(dist, 'models/woody-kit/manifest.json'), 'utf8'));
const woodyGlbs = woodyManifest.assets.map(asset => `models/woody-kit/${asset.id}.glb`);
const precachedPaths = new Set(precache.files);
assert.ok(woodyGlbs.length > 0, 'Woody kit manifest has tree assets');
for (const file of woodyGlbs) assert.ok(precachedPaths.has(file), `Precache lists ${file}`);

const report = {
  evidence: 'production-offline-assets-validation',
  startedAt: new Date().toISOString(),
  build: { hash: precache.build, label: version.label, version: version.version, commit: version.commit, builtAt: version.builtAt },
  dist: {
    precacheFiles: precache.files.length,
    precacheBytes: precache.files.reduce((sum, file) => sum + readFileSync(join(dist, file)).length, 0),
    woodyGlbs: woodyGlbs.length,
    woodyBytes: woodyGlbs.reduce((sum, file) => sum + readFileSync(join(dist, file)).length, 0),
    menuArtWebp: precache.files.filter(file => file.startsWith('art/menus3d/')).length,
  },
  scenarios: [], errors: [],
};
mkdirSync(out, { recursive: true });

function createStaticServer(state) {
  const sockets = new Set();
  const server = createServer((req, res) => {
    if (!state.online) {
      state.denied.push(req.url);
      req.socket.destroy();
      return;
    }
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
      if (state.block?.(pathname)) {
        state.blocked.push(pathname);
        res.writeHead(503, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
        res.end('blocked by validation server');
        return;
      }
      const relative = pathname.endsWith('/') ? `${pathname}index.html` : pathname;
      const file = resolve(dist, `.${relative}`);
      if (file !== dist && !file.startsWith(`${dist}${sep}`)) throw new Error('outside dist');
      const body = readFileSync(file);
      res.writeHead(200, { 'content-type': mime[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(body);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
    }
  });
  server.on('connection', socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  return {
    async listen() {
      await new Promise(done => server.listen(0, '127.0.0.1', done));
      return `http://127.0.0.1:${server.address().port}`;
    },
    setOffline(offline) {
      state.online = !offline;
      if (offline) for (const socket of sockets) socket.destroy();
    },
    close() {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}

function attachPage(page, bucket) {
  page.on('pageerror', error => bucket.pageErrors.push(String(error)));
  page.on('requestfailed', request => bucket.failedRequests.push({ url: request.url(), error: request.failure()?.errorText }));
  page.on('console', message => {
    if (message.type() === 'warning' || message.type() === 'warn') bucket.warnings.push(message.text());
    if (message.type() === 'error') bucket.errors.push(message.text());
  });
  return page;
}

const freshBucket = () => ({ pageErrors: [], failedRequests: [], warnings: [], errors: [] });
const resetBucket = bucket => {
  bucket.pageErrors.length = 0; bucket.failedRequests.length = 0;
  bucket.warnings.length = 0; bucket.errors.length = 0;
};

function assertNoShaderProgramFailures(bucket, scenario, context) {
  const failures = shaderProgramFailures([...bucket.pageErrors, ...bucket.errors, ...bucket.warnings]);
  if (failures.length === 0) return;
  scenario.evidence.shaderFailures ??= [];
  for (const message of failures) scenario.evidence.shaderFailures.push({ context, message });
  assert.fail(`Three.js shader program compile/link failure during ${context}:\n\n${failures.join('\n\n')}`);
}

async function newPage(browser) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  await page.setCacheEnabled(false);
  const bucket = freshBucket();
  attachPage(page, bucket);
  return { page, bucket };
}

async function waitOfflineReady(page, timeout = 60000) {
  const deadline = Date.now() + timeout;
  let last = null;
  while (Date.now() < deadline) {
    last = await page.evaluate(async () => {
      const element = document.querySelector('#offline-status');
      let controller = false, active = false;
      try {
        controller = !!navigator.serviceWorker.controller;
        const registration = await navigator.serviceWorker.getRegistration();
        active = !!registration?.active;
      } catch { /* checked below */ }
      return { text: element?.textContent ?? '', controller, active };
    });
    if (last.text.includes('saved for offline play') && last.controller && last.active) return last;
    await sleep(200);
  }
  throw new Error(`Offline install did not become ready: ${JSON.stringify(last)}`);
}

async function cacheInventory(page) {
  return page.evaluate(async () => {
    const cachesOut = [];
    for (const key of await caches.keys()) {
      const cache = await caches.open(key);
      cachesOut.push({ key, urls: (await cache.keys()).map(request => request.url) });
    }
    return cachesOut;
  });
}

async function sceneSummary(page) {
  return page.evaluate(() => {
    const names = [];
    window.__api3d.scene().traverse(object => { if (object.name) names.push(object.name); });
    const kitPrefixes = [...new Set(names.filter(name => name.startsWith('Kit ')).map(name => name.replace(/ -?\d+,-?\d+$/, '')))].sort();
    return {
      ready3d: !!window.__ready3d,
      info: window.__api3d.info(),
      kitPrefixes,
      hasWoody: kitPrefixes.some(name => name.startsWith('Kit woody')),
      hasTreesFar: kitPrefixes.includes('Kit trees far'),
      tally: window.__api3d.hunt()?.tally,
      loadingStatus: document.querySelector('#loading-status')?.textContent ?? null,
      retryHidden: document.querySelector('#retry-field')?.hidden ?? null,
    };
  });
}

const groundUrl = (base, area, seed) =>
  `${base}/index3d.html?area=${area}&breed=gsp&coat=liver-white&dog=generated&gun=remington-870&quality=high&challenge=relaxed&seed=${seed}&tod=morning&capture=1`;
const careerFixture = () => ({
  version: 2, hunts: 3, downed: 4, escaped: 2, areas: {},
  kennel: [{ id: 'dog-1', name: 'Belle', breedId: 'english-setter', level: 2, xp: 25, bornSeason: 1 }],
  activeDogId: 'dog-1', braceDogId: null,
  hunter: { level: 2, xp: 25, shotgunId: 'remington-870', truckTier: 0, dogBoxTier: 1 },
  regionsUnlocked: ['southern-plains'], date: { season: 1, week: 2 }, homeRegionId: null,
});

async function runScenario(name, body) {
  const profile = mkdtempSync(join(tmpdir(), `uplandin-offline-${name}-`));
  const state = { online: true, block: null, denied: [], blocked: [] };
  const server = createStaticServer(state);
  const scenario = { name, result: 'failed', checks: [], evidence: {}, deniedRequests: state.denied, blockedRequests: state.blocked };
  let browser;
  try {
    const base = await server.listen();
    browser = await puppeteer.launch({ headless: !headed, userDataDir: profile, args: [] });
    scenario.browser = await browser.version();
    scenario.origin = base;
    await body({ browser, base, server, state, scenario });
    scenario.result = 'passed';
  } catch (error) {
    scenario.failure = String(error);
    report.errors.push({ scenario: name, error: String(error) });
    console.error('FAIL', name, error);
    process.exitCode = 1;
  } finally {
    try { await browser?.close(); } catch { /* already closed */ }
    server.close();
    rmSync(profile, { recursive: true, force: true });
    report.scenarios.push(scenario);
    writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2));
    console.log(scenario.result.toUpperCase(), name);
  }
  return scenario;
}

try {
  // A. Fresh home-only install, then cold offline launch of all four core grounds.
  await runScenario('fresh-cold-offline-home-install', async ({ browser, base, server, state, scenario }) => {
    const { page, bucket } = await newPage(browser);
    const seeded = {
      career: JSON.stringify(careerFixture()),
      settings: { 'uplandin.3d.quality': 'lite', 'uplandin.gameplay-mode.v1': '3d' },
    };
    await page.evaluateOnNewDocument(({ career, settings }) => {
      try {
        if (sessionStorage.getItem('__offline_qa_seeded')) return;
        localStorage.setItem('uplandin.career.v1', career);
        for (const [key, value] of Object.entries(settings)) localStorage.setItem(key, value);
        sessionStorage.setItem('__offline_qa_seeded', '1');
      } catch { /* origin storage unavailable */ }
    }, seeded);
    await page.goto(`${base}/home3d.html`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const installStatus = await waitOfflineReady(page);
    assertNoShaderProgramFailures(bucket, scenario, 'home3d install');
    const inventory = await cacheInventory(page);
    const shell = inventory.find(entry => entry.key.startsWith('uplandin-v4-'));
    assert.ok(shell, 'versioned shell cache exists');
    const cachedPaths = new Set(shell.urls.map(url => new URL(url).pathname));
    for (const file of precache.files) assert.ok(cachedPaths.has(`/${file}`), `cached ${file}`);
    const cachedWoody = woodyGlbs.filter(file => cachedPaths.has(`/${file}`));
    assert.equal(cachedWoody.length, woodyGlbs.length, 'all woody kit GLBs cached before reporting ready');
    assert.ok(cachedPaths.has('/__offline-ready__') && cachedPaths.has('/__offline-files__'), 'readiness markers cached');
    for (const excluded of ['/models/kenney/grass.glb', '/models/quaternius/Bush_1.fbx', '/prototypes/blender-chukar/chukar-vertical-slice.glb', '/textures/terrain/sharptail-sward-v1.webp']) {
      assert.equal(cachedPaths.has(excluded), false, `excluded ${excluded}`);
    }
    const rawBefore = await page.evaluate(({ settings }) => ({
      career: localStorage.getItem('uplandin.career.v1'),
      ...Object.fromEntries(Object.keys(settings).map(key => [key, localStorage.getItem(key)])),
    }), seeded);
    assert.equal(rawBefore.career, seeded.career, 'seeded career loaded untouched');
    for (const [key, value] of Object.entries(seeded.settings)) assert.equal(rawBefore[key], value, `seeded ${key}`);
    scenario.checks.push('home-only install staged the complete versioned shell, all woody GLBs and no excluded large assets');
    scenario.evidence.install = {
      status: installStatus.text, shellKey: shell.key, cachedFiles: precache.files.filter(file => cachedPaths.has(`/${file}`)).length,
      precacheFiles: precache.files.length, cachedWoodyGlbs: cachedWoody.length, cachedUrls: shell.urls.length,
    };

    server.setOffline(true);
    const grounds = [];
    for (const [area, seed] of [['quail-fields', 24681], ['sharptail-prairie', 24682], ['pheasant-coverts', 24683], ['chukar-ridge', 24684]]) {
      resetBucket(bucket);
      const started = Date.now();
      await page.goto(groundUrl(base, area, seed), { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.waitForFunction(() => window.__ready3d === true, { timeout: 90000 });
      await sleep(900);
      const scene = await sceneSummary(page);
      assertNoShaderProgramFailures(bucket, scenario, `${area} cold offline`);
      const wantedWoody = area === 'quail-fields' || area === 'sharptail-prairie';
      assert.equal(scene.ready3d, true, `${area} ready`);
      assert.equal(scene.hasWoody, wantedWoody, `${area} woody layers`);
      if (area === 'quail-fields') assert.ok(scene.hasTreesFar, 'Quail trees far layer');
      if (area === 'sharptail-prairie') assert.equal(scene.hasTreesFar, false, 'Sharptail has no tree layer');
      assert.equal(bucket.pageErrors.length, 0, `${area} page errors: ${bucket.pageErrors.join('; ')}`);
      const hardFailures = bucket.failedRequests.filter(request => request.error !== 'net::ERR_ABORTED');
      assert.equal(hardFailures.some(request => request.url.startsWith(base)), false,
        `${area} failed same-origin requests: ${JSON.stringify(hardFailures)}`);
      assert.equal(bucket.warnings.some(text => /woody kit unavailable/i.test(text)), false, `${area} no fallback warning`);
      grounds.push({
        area, loadMs: Date.now() - started, scene, hardFailures,
        abortedRequests: bucket.failedRequests.filter(request => request.error === 'net::ERR_ABORTED').map(request => request.url),
        consoleErrors: [...bucket.errors],
        warnings: [...bucket.warnings],
      });
    }
    const rawAfter = await page.evaluate(({ settings }) => ({
      career: localStorage.getItem('uplandin.career.v1'),
      ...Object.fromEntries(Object.keys(settings).map(key => [key, localStorage.getItem(key)])),
    }), seeded);
    assert.deepEqual(rawAfter, rawBefore, 'prior save and settings bytes survive install and offline launches');
    scenario.evidence.grounds = grounds;
    scenario.evidence.priorSave = { preserved: true, careerBytes: seeded.career.length };
    scenario.checks.push('all four core grounds cold-launch offline with zero failed requests and woody layers present');
    scenario.checks.push('prior career and settings bytes stay untouched');
    await page.close();
  });

  // B. Normal online/warm cache path, then offline relaunch.
  await runScenario('warm-cache-online-then-offline', async ({ browser, base, server, scenario }) => {
    const { page, bucket } = await newPage(browser);
    await page.goto(`${base}/home3d.html`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await waitOfflineReady(page);
    assertNoShaderProgramFailures(bucket, scenario, 'home3d warm install');
    resetBucket(bucket);
    await page.goto(groundUrl(base, 'quail-fields', 24691), { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => window.__ready3d === true, { timeout: 90000 });
    await sleep(900);
    const online = await sceneSummary(page);
    assertNoShaderProgramFailures(bucket, scenario, 'quail-fields online');
    assert.equal(online.hasWoody, true, 'online woody layers');
    assert.ok(online.hasTreesFar, 'online trees far');
    assert.equal(bucket.pageErrors.length, 0);
    assert.equal(bucket.failedRequests.filter(request => request.error !== 'net::ERR_ABORTED').length, 0);
    assert.equal(bucket.warnings.some(text => /woody kit unavailable/i.test(text)), false);

    server.setOffline(true);
    resetBucket(bucket);
    await page.goto(groundUrl(base, 'quail-fields', 24692), { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => window.__ready3d === true, { timeout: 90000 });
    await sleep(900);
    const offline = await sceneSummary(page);
    assertNoShaderProgramFailures(bucket, scenario, 'quail-fields warm offline');
    assert.equal(offline.hasWoody, true, 'warm offline woody layers');
    assert.ok(offline.hasTreesFar, 'warm offline trees far');
    assert.equal(bucket.pageErrors.length, 0);
    assert.equal(bucket.failedRequests.some(request => request.url.startsWith(base) && request.error !== 'net::ERR_ABORTED'), false);
    assert.equal(bucket.warnings.some(text => /woody kit unavailable/i.test(text)), false);
    scenario.evidence.online = online;
    scenario.evidence.offline = offline;
    scenario.evidence.abortedRequests = bucket.failedRequests.filter(request => request.error === 'net::ERR_ABORTED').map(request => request.url);
    scenario.checks.push('online Quail loads actual woody kit and warm offline relaunch keeps it');
    await page.close();
  });

  // C. Interrupted install (one woody GLB blocked, atomic staging), then user-facing retry.
  await runScenario('failed-install-and-user-retry', async ({ browser, base, server, state, scenario }) => {
    const blockedFile = woodyGlbs[0];
    state.block = pathname => pathname.includes(blockedFile);
    const { page, bucket } = await newPage(browser);
    await page.goto(`${base}/home3d.html`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => {
      const status = document.querySelector('#offline-status');
      const retry = document.querySelector('#offline-retry');
      return status && /did not finish|unavailable|incomplete/i.test(status.textContent ?? '')
        && retry && retry.hidden === false;
    }, { timeout: 30000 });
    const failed = await page.evaluate(async () => {
      const status = document.querySelector('#offline-status');
      const retry = document.querySelector('#offline-retry');
      const keys = await caches.keys();
      let shellEntries = 0;
      for (const key of keys) {
        if (!key.startsWith('uplandin-v4-')) continue;
        shellEntries += (await (await caches.open(key)).keys()).length;
      }
      return {
        status: status?.textContent ?? '', retryHidden: retry?.hidden, retryText: retry?.textContent ?? '',
        controller: !!navigator.serviceWorker.controller, shellEntries,
      };
    });
    assert.equal(failed.retryHidden, false, 'retry control visible after failed install');
    assert.ok(failed.status.length > 0, 'failure status visible');
    assert.equal(failed.controller, false, 'no controller after failed first install');
    assert.equal(failed.shellEntries, 0, 'incomplete staging cache discarded');
    assert.ok(state.blocked.some(path => path.includes(blockedFile)), 'blocked asset was requested during install');

    state.block = null;
    await page.evaluate(() => document.querySelector('#offline-retry').click());
    await waitOfflineReady(page, 60000);
    assertNoShaderProgramFailures(bucket, scenario, 'failed-install retry');
    const retried = await page.evaluate(async (blockedPath) => {
      const retry = document.querySelector('#offline-retry');
      const shellKey = (await caches.keys()).find(key => key.startsWith('uplandin-v4-'));
      const urls = shellKey ? (await (await caches.open(shellKey)).keys()).map(request => request.url) : [];
      return {
        status: document.querySelector('#offline-status')?.textContent ?? '',
        retryHidden: retry?.hidden, restoredBlockedAsset: urls.some(url => new URL(url).pathname === `/${blockedPath}`),
        controller: !!navigator.serviceWorker.controller, cachedCount: urls.length,
      };
    }, blockedFile);
    assert.equal(retried.retryHidden, true, 'retry control hidden after success');
    assert.equal(retried.restoredBlockedAsset, true, 'blocked asset cached after retry');
    assert.equal(retried.controller, true, 'controller active after retry');
    assert.equal(bucket.pageErrors.length, 0);
    scenario.evidence.failed = failed;
    scenario.evidence.retried = retried;
    scenario.evidence.blockedFile = blockedFile;
    scenario.checks.push('blocked GLB rejects first install, discards staging cache and shows retry control');
    scenario.checks.push('clicking retry completes the versioned install and hides the retry control');
    await page.close();
  });

  // D. Missing cached GLBs after install: visible deterministic fallback, no invisible solids.
  await runScenario('missing-glb-visible-fallback', async ({ browser, base, server, state, scenario }) => {
    const { page, bucket } = await newPage(browser);
    await page.goto(`${base}/home3d.html`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await waitOfflineReady(page);
    assertNoShaderProgramFailures(bucket, scenario, 'home3d fallback setup');
    const removed = await page.evaluate(async () => {
      const removed = [];
      for (const key of await caches.keys()) {
        if (!key.startsWith('uplandin-v4-')) continue;
        const cache = await caches.open(key);
        for (const request of await cache.keys()) {
          if (/\/models\/woody-kit\/.*\.glb$/.test(new URL(request.url).pathname)) {
            await cache.delete(request);
            removed.push(new URL(request.url).pathname);
          }
        }
      }
      return removed;
    });
    assert.equal(removed.length, woodyGlbs.length, 'all woody GLBs removed from shell cache for failure path');
    server.setOffline(true);
    const grounds = [];
    for (const [area, seed] of [['quail-fields', 24701], ['sharptail-prairie', 24702]]) {
      resetBucket(bucket);
      const started = Date.now();
      await page.goto(groundUrl(base, area, seed), { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.waitForFunction(() => window.__ready3d === true, { timeout: 90000 });
      await sleep(1000);
      const scene = await sceneSummary(page);
      assertNoShaderProgramFailures(bucket, scenario, `${area} missing-GLB fallback`);
      assert.equal(scene.ready3d, true, `${area} still loads with fallback`);
      assert.equal(scene.hasWoody, true, `${area} fallback woody layers present`);
      if (area === 'quail-fields') assert.ok(scene.hasTreesFar, 'Quail fallback tree layer');
      if (area === 'sharptail-prairie') assert.equal(scene.hasTreesFar, false);
      assert.equal(bucket.pageErrors.length, 0, `${area} fallback page errors`);
      assert.ok(bucket.warnings.some(text => /using simple visible fallback/i.test(text)), `${area} fallback warning`);
      assert.equal(bucket.warnings.some(text => /brush omitted/i.test(text)), false, `${area} never omits brush`);
      const failedWoody = bucket.failedRequests.filter(request => request.url.includes('/models/woody-kit/'));
      assert.ok(failedWoody.length > 0, `${area} missing GLB requests failed as injected`);
      grounds.push({
        area, loadMs: Date.now() - started, scene, failedWoody: failedWoody.length,
        consoleErrors: [...bucket.errors], warnings: [...bucket.warnings],
      });
    }
    scenario.evidence.removed = removed.length;
    scenario.evidence.grounds = grounds;
    scenario.checks.push('missing cached GLBs render deterministic fallback layers with no brush omission');
    scenario.checks.push('fallback preserves Quail trees and Sharptail shrub-only structure');
    await page.close();
  });

  report.result = report.errors.length === 0 ? 'passed' : 'failed';
} catch (error) {
  report.errors.push({ scenario: 'runner', error: String(error) });
  report.result = 'failed';
  process.exitCode = 1;
  console.error(error);
} finally {
  report.finishedAt = new Date().toISOString();
  writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log('REPORT', join(out, 'report.json'), report.result);
}
