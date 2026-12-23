#!/usr/bin/env node
/** Disposable browser profile and contexts exercise the current native
 * preparation UI, save boundaries and the real field handoff. No forced hunt
 * outcome or live player save is involved.
 *
 * Usage:
 *   node tools3d/review-preparation.mjs --url http://127.0.0.1:4605 \
 *     [--out output/production-wave-three/preparation] [--cases quick-landscape,...]
 *
 * Cases: quick-landscape, new-career-portrait, career-season-end,
 * legacy-active-dog, storage-unavailable. The URL may be a local development
 * server or an immutable production preview. Screenshots and report.json are
 * written under --out; the browser profile is temporary and removed on exit.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import puppeteer from 'puppeteer';

const args = process.argv.slice(2);
const option = (name, fallback) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
const base = option('--url', 'http://127.0.0.1:4605');
const out = resolve(option('--out', 'output/production-wave-three/preparation'));
const selected = option('--cases', '').split(',').filter(Boolean);
mkdirSync(out, { recursive: true });
const report = { base, scope: 'Real UI actions in a disposable temporary browser profile and contexts with isolated save fixtures. No human shooting or phone performance claim.', cases: [], result: 'running', errors: [] };
const wait = ms => new Promise(done => setTimeout(done, ms));
const key = 'uplandin.career.v1';
const profile = mkdtempSync(join(tmpdir(), 'uplandin-review-preparation-'));
let browser;

async function reveal(page, selector) {
  await page.waitForSelector(selector, { state: 'attached', timeout: 15000 });
  const navSel = await page.$eval(selector, el => el.closest('dialog.prep-dialog') ? '.dialog-pager' : '.step-pager');
  const state = () => page.$eval(selector, el => ({
    off: !!el.closest('.fit-off'),
    hidden: !!el.closest('[hidden]') || getComputedStyle(el).display === 'none' || el.getClientRects().length === 0,
  })).catch(() => null);
  let current = await state();
  if (!current) throw new Error(`Control not found: ${selector}`);
  if (current.off || current.hidden) {
    let found = false;
    const dots = await page.$$eval(`${navSel} .fit-dot`, els => els.length).catch(() => 0);
    for (let i = 0; i < Math.max(1, dots); i++) {
      if (dots > 1) {
        await page.evaluate((nav, idx) => document.querySelectorAll(`${nav} .fit-dot`)[idx]?.click(), navSel, i);
        await wait(120);
      }
      const next = await state();
      if (next && !next.off && !next.hidden) { found = true; break; }
    }
    if (!found) {
      for (let i = 0; i < 10; i++) {
        const can = await page.$eval(`${navSel} .fit-next`, b => {
          const nav = b.closest('.dialog-pager, .step-pager');
          return !!nav && !nav.hidden && !b.disabled;
        }).catch(() => false);
        if (!can) break;
        await page.click(`${navSel} .fit-next`);
        await wait(120);
        const next = await state();
        if (next && !next.off && !next.hidden) { found = true; break; }
      }
    }
    if (!found) throw new Error(`Control is not on a visible prep page: ${selector}`);
  }
  await page.$eval(selector, el => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await wait(70);
  const rect = await page.$eval(selector, el => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height, visible: r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth };
  });
  if (!rect.visible) throw new Error(`Control is off screen after reveal: ${selector} ${JSON.stringify(rect)}`);
  return rect;
}
async function assertHit(page, selector) {
  assert.equal(await page.$eval(selector, element => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return element === hit || element.contains(hit);
  }), true, `The control ${selector} is covered`);
}
async function click(page, selector, settle = 140) {
  await reveal(page, selector);
  await assertHit(page, selector);
  await page.click(selector);
  await wait(settle);
}
async function assertCopyFits(page, label) {
  const issues = await page.evaluate(() => {
    const selectors = ['.launch-destination small', '.launch-destination strong', '.launch-destination span',
      '#prep-start .opener-hunt-label', '#prep-start .opener-hunt-detail', '#prep-start .start-long', '#prep-start .start-short',
      '#prep-opener-shortcut', '.step-text small', '.rail-status'];
    const issues = [];
    for (const sel of selectors) for (const el of document.querySelectorAll(sel)) {
      const s = getComputedStyle(el), r = el.getBoundingClientRect();
      if (s.display === 'none' || s.visibility === 'hidden' || r.width <= 0 || r.height <= 0 || r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth) continue;
      const text = el.textContent.replace(/\s+/g, ' ').trim();
      if (s.textOverflow === 'ellipsis') issues.push(`${sel} uses ellipsis: ${text}`);
      if (el.scrollWidth > el.clientWidth + 1) issues.push(`${sel} overflows horizontally ${el.scrollWidth}>${el.clientWidth}: ${text}`);
      if (/(hidden|clip)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 1) issues.push(`${sel} clipped vertically ${el.scrollHeight}>${el.clientHeight}: ${text}`);
    }
    return issues;
  });
  assert.deepEqual(issues, [], `${label}: visible copy is clipped or ellipsized`);
}
async function clickNav(page, selector) {
  await reveal(page, selector);
  await assertHit(page, selector);
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.click(selector)]);
  await wait(200);
}
const checked = (page, selector) => page.$eval(selector, el => el.getAttribute('aria-checked'));
async function step(page, id) {
  if (await page.$eval('#preparation', el => el.dataset.step) === id) return;
  await click(page, `#prep-view-${id}`, 160);
  await page.waitForFunction(id => document.getElementById('preparation')?.dataset.step === id, { timeout: 10000 }, id);
  await wait(120);
}
async function setLiteQuality(page) {
  await click(page, '#prep-settings');
  await page.waitForSelector('dialog.prep-dialog[open]');
  await click(page, '#prep-quality-lite', 160);
  await page.evaluate(() => document.querySelector('dialog.prep-dialog[open] header button')?.click());
  await page.waitForFunction(() => !document.querySelector('dialog.prep-dialog[open]'));
  await wait(180);
}
async function storageSnapshot(page) {
  return JSON.stringify(await page.evaluate(() => Object.fromEntries(Object.entries(localStorage).sort())));
}
async function waitCareerDate(page, season, week) {
  await page.waitForFunction(({ key, season, week }) => {
    try { const career = JSON.parse(localStorage.getItem(key) || 'null'); return career?.date?.season === season && career?.date?.week === week; } catch { return false; }
  }, { timeout: 10000 }, { key, season, week });
}
async function finishHunt(page) {
  await page.waitForSelector('#enter-field', { visible: true, timeout: 15000 });
  await click(page, '#enter-field', 180);
  await page.waitForFunction(() => document.getElementById('field-overlay')?.hidden === true, { timeout: 15000 });
  const skipRelease = await page.waitForSelector('#hunt-arrival button', { visible: true, timeout: 3000 }).catch(() => null);
  if (skipRelease) {
    await page.click('#hunt-arrival button');
    await page.waitForFunction(() => document.getElementById('hunt-arrival')?.hidden === true && !document.body.classList.contains('hunt-arriving'), { timeout: 10000 });
    await wait(180);
  }
  await click(page, '#pause-hunt', 180);
  await page.waitForFunction(() => document.getElementById('field-overlay')?.hidden === false, { timeout: 15000 });
  await page.waitForSelector('#end-hunt', { visible: true, timeout: 10000 });
  await click(page, '#end-hunt', 180);
  await page.waitForSelector('#hunt-summary:not([hidden])', { timeout: 15000 });
}

const advanced = {
  version: 2, hunts: 14, downed: 25, escaped: 30, areas: {},
  kennel: [{ id: 'dog-1', name: 'Sage', breedId: 'gsp', level: 4, xp: 170, bornSeason: 1 },
    { id: 'dog-2', name: 'Boone', breedId: 'english-setter', level: 3, xp: 80, bornSeason: 1 }],
  activeDogId: 'dog-1', braceDogId: 'dog-2',
  hunter: { level: 7, xp: 429, shotgunId: 'over-under', truckTier: 0, dogBoxTier: 1 },
  regionsUnlocked: ['southern-plains'], date: { season: 2, week: 22 }, homeRegionId: 'southern-plains',
};
async function scenario(name, viewport, fixture, action) {
  if (selected.length && !selected.includes(name)) return;
  const context = await browser.createBrowserContext(), page = await context.newPage();
  const record = { name, errors: [] }; report.cases.push(record);
  page.on('pageerror', e => record.errors.push(String(e)));
  await page.setViewport({ ...viewport, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
  if (fixture) await page.evaluateOnNewDocument(value => {
    if (!sessionStorage.getItem('prep-fixture')) {
      localStorage.setItem('uplandin.career.v1', JSON.stringify(value)); sessionStorage.setItem('prep-fixture', '1');
    }
  }, fixture);
  const screenshot = async suffix => {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'Page overflows horizontally');
    await page.screenshot({ path: resolve(out, `${name}-${suffix}.png`), fullPage: true });
  };
  try { await action(page, record, screenshot); }
  catch (error) {
    record.failureUrl = page.url();
    await page.screenshot({ path: resolve(out, `${name}-failure.png`) });
    throw error;
  }
  assert.deepEqual(record.errors, []); await context.close();
}

try {
  browser = await puppeteer.launch({ headless: true, userDataDir: profile });
  await scenario('quick-landscape', { width: 844, height: 390 }, advanced, async (page, record, screenshot) => {
    // Returning from a standalone Chukar link must override an older Quick
    // preference without changing the property on the next loadout edit.
    await page.goto(`${base}/prepare3d.html?mode=quick&area=chukar-ridge&drop=west-track`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#prep-start');
    await wait(180);
    const quickInitial = await page.evaluate(() => ({
      timing: document.querySelector('.launch-destination small')?.textContent.replace(/\s+/g, ' ').trim() ?? null,
      action: document.getElementById('prep-start')?.dataset.action ?? null,
      shortcut: !!document.getElementById('prep-opener-shortcut'),
      railStatus: document.querySelector('.rail-status')?.textContent.replace(/\s+/g, ' ').trim() ?? null,
      gearSummary: document.querySelector('[data-step-summary="gear"] small')?.textContent.replace(/\s+/g, ' ').trim() ?? null,
    }));
    assert.equal(quickInitial.timing, 'YOUR NEXT OUTING · QUICK HUNT');
    assert.equal(quickInitial.action, 'quick-field');
    assert.equal(quickInitial.shortcut, false);
    assert.equal(quickInitial.railStatus, 'Quick hunt · everything unlocked');
    assert.equal(quickInitial.gearSummary, '3 shells · Guided kit · carries GPS + map');
    await assertCopyFits(page, 'quick-landscape initial');
    const saved = await page.evaluate(key => localStorage.getItem(key), key);
    await step(page, 'dog');
    await click(page, '#prep-breed-english-setter');
    assert.equal(await checked(page, '#prep-breed-english-setter'), 'true');
    await step(page, 'ground');
    await reveal(page, '#prep-area-chukar-ridge');
    assert.equal(await checked(page, '#prep-area-chukar-ridge'), 'true');
    await reveal(page, '#prep-drop-west-track');
    assert.equal(await checked(page, '#prep-drop-west-track'), 'true');
    await step(page, 'gear');
    await click(page, '#prep-gun-over-under');
    assert.equal(await checked(page, '#prep-gun-over-under'), 'true');
    await setLiteQuality(page);
    await step(page, 'day');
    await click(page, '#prep-challenge-relaxed');
    await click(page, '#prep-weather-frost');
    await click(page, '#prep-wind-strong');
    assert.equal(await checked(page, '#prep-challenge-relaxed'), 'true');
    assert.equal(await checked(page, '#prep-weather-frost'), 'true');
    assert.equal(await checked(page, '#prep-wind-strong'), 'true');
    await step(page, 'dog');
    await reveal(page, '#prep-level');
    await page.$eval('#prep-level', el => { el.value = '7'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
    await wait(180);
    await reveal(page, '#prep-level');
    assert.equal(await page.$eval('#prep-level', el => el.value), '7');
    await click(page, '#prep-quick-brace-brace');
    assert.equal(await checked(page, '#prep-quick-brace-brace'), 'true');
    assert.equal(await checked(page, '#prep-breed2-gsp'), 'true');
    await click(page, '#mode-career');
    await page.waitForFunction(() => document.getElementById('preparation')?.dataset.mode === 'career');
    await click(page, '#mode-quick');
    await page.waitForFunction(() => document.getElementById('preparation')?.dataset.mode === 'quick');
    await step(page, 'ground');
    await reveal(page, '#prep-area-chukar-ridge');
    assert.equal(await checked(page, '#prep-area-chukar-ridge'), 'true');
    await reveal(page, '#prep-drop-west-track');
    assert.equal(await checked(page, '#prep-drop-west-track'), 'true');
    await step(page, 'dog');
    await reveal(page, '#prep-breed-english-setter');
    assert.equal(await checked(page, '#prep-breed-english-setter'), 'true');
    await reveal(page, '#prep-level');
    assert.equal(await page.$eval('#prep-level', el => el.value), '7');
    await reveal(page, '#prep-quick-brace-brace');
    assert.equal(await checked(page, '#prep-quick-brace-brace'), 'true');
    await screenshot('setup');
    assert.equal(await page.evaluate(key => localStorage.getItem(key), key), saved);
    await clickNav(page, '#prep-start');
    await page.waitForFunction(() => window.__ready3d, { timeout: 60000 });
    record.launch = await page.evaluate(() => ({ url: location.href, title: document.getElementById('field-title').textContent,
      config: JSON.parse(localStorage.getItem('uplandin.quick.v1')), gun: document.getElementById('shotgun-setting').value }));
    assert.match(record.launch.url, /play=quick/); assert.match(record.launch.url, /drop=west-track/);
    assert.equal(record.launch.title, 'Chukar Ridge'); assert.equal(record.launch.gun, 'over-under');
    assert.equal(record.launch.config.breedId, 'english-setter'); assert.equal(record.launch.config.areaId, 'chukar-ridge');
    assert.equal(record.launch.config.level, 7);
    assert.equal(record.launch.config.weather, 'frost'); assert.equal(record.launch.config.wind, 'strong'); assert.equal(record.launch.config.breed2Id, 'gsp');
    await finishHunt(page);
    assert.equal(await page.evaluate(key => localStorage.getItem(key), key), saved, 'Quick hunt changed career');
    await clickNav(page, '#hunt-menu');
    assert.ok(new URL(page.url()).pathname.endsWith('/prepare3d.html'));
    await page.waitForSelector('#prep-start');
    await step(page, 'ground');
    await reveal(page, '#prep-area-chukar-ridge');
    assert.equal(await checked(page, '#prep-area-chukar-ridge'), 'true');
    await reveal(page, '#prep-drop-west-track');
    assert.equal(await checked(page, '#prep-drop-west-track'), 'true');
  });

  await scenario('new-career-portrait', { width: 390, height: 844 }, null, async (page, record, screenshot) => {
    await page.goto(`${base}/prepare3d.html?mode=career`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#prep-start');
    await page.waitForSelector('#puppy-name', { state: 'attached' });
    await wait(180);
    await page.setViewport({ width: 320, height: 740, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
    await wait(180);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'Small phone setup overflows horizontally');
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
    await wait(180);
    assert.equal(await page.evaluate(key => localStorage.getItem(key), key), null, 'Viewing setup wrote a career');
    assert.deepEqual(await page.$$eval('[id^="home-region-"][role="radio"][aria-checked="true"]', els => els.map(el => el.id)), [], 'Home region should not be preselected');
    await click(page, '#puppy-name', 80);
    await page.type('#puppy-name', 'Sage');
    await click(page, '#puppy-breed-english-setter');
    assert.equal(await page.$eval('#puppy-name', el => el.value), 'Sage', 'Changing breed erased the typed name');
    assert.equal(await checked(page, '#puppy-breed-english-setter'), 'true');
    // The footer/submit guard needs an explicit home-region card, not a hidden default.
    await click(page, '#prep-start', 220);
    assert.equal(await page.evaluate(key => localStorage.getItem(key), key), null, 'Missing home region still wrote a career');
    assert.match(await page.$eval('#preparation-message', el => el.textContent), /Choose a home region/);
    await click(page, '#home-region-great-basin');
    assert.equal(await checked(page, '#home-region-great-basin'), 'true');
    assert.equal(await page.$eval('#puppy-name', el => el.value), 'Sage', 'Changing home region erased the typed name');
    await click(page, '#puppy-breed-gsp');
    await click(page, '#home-region-southern-plains');
    assert.equal(await checked(page, '#puppy-breed-gsp'), 'true');
    assert.equal(await checked(page, '#home-region-southern-plains'), 'true');
    await screenshot('first-season');
    await click(page, '#prep-dog-save', 220);
    await waitCareerDate(page, 1, 0);
    await wait(220);
    record.created = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
    assert.equal(record.created.kennel.length, 1); assert.equal(record.created.homeRegionId, 'southern-plains');
    assert.equal(record.created.hunts, 0); assert.equal(record.created.date.week, 0);
    assert.equal(await page.$eval('#prep-start', el => el.dataset.action), 'hunt-opener');
    assert.equal(await page.$eval('#prep-start', el => el.disabled), false, 'Hunt opener should be actionable after creation');
    assert.equal(await page.$eval('#prep-start .opener-hunt-label', el => el.textContent.trim()), 'Hunt the opener · early November');
    assert.equal(await page.$eval('#prep-start .opener-hunt-detail', el => el.textContent.trim()), 'Advances calendar to season 1 · early November and opens this hunt');
    assert.equal(await page.$eval('.launch-destination small', el => el.textContent.trim()), 'OPENS IN 9 WEEKS · EARLY NOVEMBER');
    assert.equal(await page.$('#launch-detail'), null, 'Closed ground repeated clipped footer detail');
    assert.equal(await page.$eval('.rail-status', el => el.textContent.trim()), 'season 1 · early September · Hunter level 1 · 0 hunts');
    assert.equal(await page.$eval('[data-step-summary="gear"] small', el => el.textContent.trim()), '3 shells · Guided kit · carries Bell');
    assert.equal(await page.$eval('#prep-opener-shortcut', el => el.textContent.trim()), 'Skip to the opener only');
    assert.ok(await page.$eval('#prep-opener-shortcut', el => el.title.includes('season 1 · early November') && el.title.includes('without launching')), 'Skip-only title lost actual date/consequence');
    assert.ok(await page.$eval('#prep-opener-shortcut', el => el.getAttribute('aria-label').includes('season 1 · early November') && el.getAttribute('aria-label').includes('without opening the hunt')), 'Skip-only aria label lost actual date/consequence');
    await assertCopyFits(page, 'new-career-portrait closed opener');
    // The chosen Guided preset stays selected while the rail names the Bell actually carried at level 1.
    await step(page, 'gear');
    const levelOneKit = await page.evaluate(() => ({
      guided: document.querySelector('.assist-chip[data-value="guided"]')?.getAttribute('aria-checked'),
      summary: document.querySelector('[data-step-summary="gear"] small')?.textContent.replace(/\s+/g, ' ').trim(),
    }));
    assert.equal(levelOneKit.guided, 'true', 'Chosen Guided preset was not preserved at level 1');
    assert.equal(levelOneKit.summary, '3 shells · Guided kit · carries Bell');
    await assertCopyFits(page, 'new-career-portrait level 1 kit');
    await screenshot('level1-kit');
    await click(page, '#prep-opener-shortcut', 180);
    await waitCareerDate(page, 1, 9);
    await wait(180);
    assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).date.week, key), 9);
    assert.equal(await page.$eval('#prep-start', el => el.disabled), false);
    assert.equal(await page.$eval('#prep-start', el => el.dataset.action), 'head-to-field');
    assert.equal(await page.$('#prep-opener-shortcut'), null);
    assert.equal(await page.$eval('.launch-destination small', el => el.textContent.trim()), 'YOUR NEXT OUTING · 1 WEEK');
    assert.match(await page.$eval('#launch-detail', el => el.textContent), /^Sage · Remington 870 pump · Morning$/);
    await assertCopyFits(page, 'new-career-portrait open ground');
    await step(page, 'dog');

    // Kennel links: real anchors, focused Quick Second dog arrival, no writes,
    // and reversible return paths through both Quick and Training Grounds.
    const careerBaseline = await storageSnapshot(page);
    assert.equal(await page.$eval('#prep-dog-links', el => el.hidden), false);
    assert.equal(await page.$$eval('#prep-dog-links a', els => els.length), 2);
    await reveal(page, '#prep-quick-second-dog-link');
    const quickHref = await page.$eval('#prep-quick-second-dog-link', el => el.getAttribute('href'));
    const honorHref = await page.$eval('#prep-honor-practice-link', el => el.getAttribute('href'));
    assert.equal(quickHref, './prepare3d.html?mode=quick&step=dog&focus=second-dog');
    assert.equal(honorHref, './training3d.html?mode=career&training=honoring&trainee=dog-1&step=dog');
    await screenshot('kennel-links');
    await clickNav(page, '#prep-quick-second-dog-link');
    await page.waitForSelector('#prep-start');
    await wait(240);
    const quickArrival = await page.evaluate(() => {
      const params = new URL(location.href).searchParams, checked = document.querySelector('#prep-quick-brace [role=radio][aria-checked="true"]'), active = document.activeElement;
      return { mode: document.getElementById('preparation')?.dataset.mode, step: document.getElementById('preparation')?.dataset.step,
        focus: params.get('focus'), brace: !!document.getElementById('prep-quick-brace'), checkedId: checked?.id ?? null,
        activeId: active?.id ?? null, activeChecked: active?.getAttribute('aria-checked') ?? null,
        storage: JSON.stringify(Object.fromEntries(Object.entries(localStorage).sort())) };
    });
    assert.equal(quickArrival.mode, 'quick'); assert.equal(quickArrival.step, 'dog');
    assert.equal(quickArrival.focus, null, 'focus=second-dog was not consumed from the URL');
    assert.equal(quickArrival.brace, true); assert.equal(quickArrival.checkedId, 'prep-quick-brace-none');
    assert.equal(quickArrival.activeId, 'prep-quick-brace-none'); assert.equal(quickArrival.activeChecked, 'true');
    assert.equal(quickArrival.storage, careerBaseline, 'Opening the Quick kennel link wrote storage');
    await clickNav(page, '#prep-back-to-kennel');
    await page.waitForSelector('#prep-start');
    await wait(180);
    assert.equal(await page.$eval('#preparation', el => el.dataset.mode), 'career');
    assert.equal(await page.$eval('#preparation', el => el.dataset.step), 'dog');
    assert.equal(await page.$eval('#prep-dog-links', el => el.hidden), false);
    assert.equal(await storageSnapshot(page), careerBaseline, 'Returning from Quick changed storage');
    await reveal(page, '#prep-honor-practice-link');
    await clickNav(page, '#prep-honor-practice-link');
    await page.waitForSelector('#training-back', { visible: true });
    await wait(180);
    const trainingState = await page.evaluate(() => {
      const text = el => el ? el.textContent.replace(/\s+/g, ' ').trim() : null;
      const helps = [...document.querySelectorAll('.training-setup > .help')];
      const dog = [...document.querySelectorAll('.training-setup select')].find(el => el.getAttribute('aria-label') === 'Career dog');
      return { path: new URL(location.href).pathname, params: Object.fromEntries(new URL(location.href).searchParams),
        pressed: [...document.querySelectorAll('.training-drill')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.getAttribute('aria-label')),
        modes: [...document.querySelectorAll('.training-mode button')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => text(b)),
        dogValue: dog?.value ?? null, budget: text(document.querySelector('.training-budget')), help: text(helps[helps.length - 1]),
        backHref: document.getElementById('training-back')?.getAttribute('href') ?? null,
        storage: JSON.stringify(Object.fromEntries(Object.entries(localStorage).sort())) };
    });
    assert.ok(trainingState.path.endsWith('/training3d.html'));
    assert.deepEqual(trainingState.params, { mode: 'career', training: 'honoring', trainee: 'dog-1', step: 'dog' });
    assert.deepEqual(trainingState.pressed, ['Honor a point']);
    assert.deepEqual(trainingState.modes, ['Train a career dog']);
    assert.equal(trainingState.dogValue, 'dog-1');
    assert.match(trainingState.budget, /16\.0 skill XP/); assert.match(trainingState.budget, /8 dog XP available this week/);
    assert.match(trainingState.help, /limited per career week/); assert.match(trainingState.help, /never advances the calendar/);
    assert.equal(trainingState.backHref, './prepare3d.html?mode=career&step=dog');
    assert.equal(trainingState.storage, careerBaseline, 'Opening Honor a point wrote storage or awarded a session');
    await screenshot('kennel-honor');
    await clickNav(page, '#training-back');
    await page.waitForSelector('#prep-start');
    await wait(180);
    assert.equal(await page.$eval('#preparation', el => el.dataset.mode), 'career');
    assert.equal(await page.$eval('#preparation', el => el.dataset.step), 'dog');
    assert.equal(await page.$eval('#prep-dog-links', el => el.hidden), false);
    assert.equal(await storageSnapshot(page), careerBaseline, 'Returning from Training Grounds changed storage');
    record.kennelLinks = { quickHref, honorHref, quickArrival: { mode: quickArrival.mode, step: quickArrival.step, focusConsumed: true,
      checkedId: quickArrival.checkedId, activeId: quickArrival.activeId, storageUnchanged: true },
      training: { path: trainingState.path, params: trainingState.params, pressed: trainingState.pressed, modes: trainingState.modes,
        dogValue: trainingState.dogValue, budget: trainingState.budget, backHref: trainingState.backHref, storageUnchanged: true },
      returnedToCareerDog: true };

    await step(page, 'ground');
    await click(page, '#prep-area-chukar-ridge');
    assert.equal(await checked(page, '#prep-area-chukar-ridge'), 'true');
    assert.equal(await page.$eval('#prep-start', el => el.disabled), true, 'Level 1 travel was allowed');
    await click(page, '#prep-area-quail-fields');
    assert.equal(await checked(page, '#prep-area-quail-fields'), 'true');
    assert.equal(await page.$eval('#prep-start', el => el.disabled), false);
    await screenshot('ready');
    await setLiteQuality(page);
    await clickNav(page, '#prep-start');
    await page.waitForFunction(() => window.__ready3d, { timeout: 60000 });
    assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).date.week, key), 9, 'Launching charged a week');
    await finishHunt(page);
    const result = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
    assert.equal(result.hunts, 1); assert.equal(result.date.week, 10); assert.equal(result.recentHunts.length, 1);
    await click(page, '#summary-journal-open');
    await page.waitForSelector('#hunt-journal[open]');
    assert.equal(await page.$$eval('.hunt-journal-list li', rows => rows.length), 1);
    await screenshot('journal');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('hunt-journal'));
    assert.equal(await page.evaluate(() => document.activeElement.id), 'summary-journal-open');
    await clickNav(page, '#hunt-menu');
    assert.equal(new URL(page.url()).searchParams.get('mode'), 'career');
    await page.waitForSelector('#prep-journal', { state: 'attached' });
    await page.waitForSelector('#prep-start');
    await wait(200);
    const afterHuntPrep = await page.evaluate(() => ({
      railStatus: document.querySelector('.rail-status')?.textContent.replace(/\s+/g, ' ').trim() ?? null,
      timing: document.querySelector('.launch-destination small')?.textContent.replace(/\s+/g, ' ').trim() ?? null,
      detail: document.querySelector('#launch-detail')?.textContent.replace(/\s+/g, ' ').trim() ?? null,
      gearSummary: document.querySelector('[data-step-summary="gear"] small')?.textContent.replace(/\s+/g, ' ').trim() ?? null,
      shortcut: !!document.getElementById('prep-opener-shortcut'),
      action: document.getElementById('prep-start')?.dataset.action ?? null,
    }));
    assert.equal(afterHuntPrep.railStatus, 'season 1 · early November · Hunter level 1 · 1 hunt');
    assert.equal(afterHuntPrep.timing, 'YOUR NEXT OUTING · 1 WEEK');
    assert.equal(afterHuntPrep.detail, 'Sage · Remington 870 pump · Morning');
    assert.equal(afterHuntPrep.gearSummary, '3 shells · Guided kit · carries Bell');
    assert.equal(afterHuntPrep.shortcut, false);
    assert.equal(afterHuntPrep.action, 'head-to-field');
    await assertCopyFits(page, 'new-career-portrait after hunt');
    const prepJournalVisibleOnPortrait = await page.$eval('#prep-journal', el => getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0);
    await page.goto(`${base}/home3d.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.home-action-primary', { timeout: 30000 });
    const news = await page.$('dialog.home-news[open]');
    if (news) { await click(page, 'dialog.home-news[open] .home-dialog-close', 140); await wait(160); }
    const homeAfterHunt = await page.$eval('.home-action-primary .home-action-detail', el => el.textContent.replace(/\s+/g, ' ').trim());
    assert.equal(homeAfterHunt, 'Last out: Quail Fields · German Shorthaired Pointer');
    await screenshot('home-last-out');
    record.afterHunt = { hunts: result.hunts, week: result.date.week, recentHunts: result.recentHunts.length, journalRows: 1,
      journalFocusReturnedTo: 'summary-journal-open', prepJournalVisibleOnPortrait,
      prepAfterHunt: afterHuntPrep, homeAfterHunt };
  });

  await scenario('career-season-end', { width: 1280, height: 800 }, advanced, async (page, record, screenshot) => {
    await page.goto(`${base}/prepare3d.html?mode=career`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#prep-start');
    await wait(180);
    const initial = await page.evaluate(() => ({
      timing: document.querySelector('.launch-destination small')?.textContent.replace(/\s+/g, ' ').trim() ?? null,
      detail: document.querySelector('#launch-detail')?.textContent.replace(/\s+/g, ' ').trim() ?? null,
      railStatus: document.querySelector('.rail-status')?.textContent.replace(/\s+/g, ' ').trim() ?? null,
      gearSummary: document.querySelector('[data-step-summary="gear"] small')?.textContent.replace(/\s+/g, ' ').trim() ?? null,
    }));
    assert.equal(initial.timing, 'OPENS SEASON 3 · EARLY NOVEMBER');
    assert.equal(initial.detail, 'Start the next season to hunt again.');
    assert.equal(initial.railStatus, 'season 2 — over · Hunter level 7 · 14 hunts');
    assert.equal(initial.gearSummary, '2 shells · Guided kit · carries GPS');
    assert.doesNotMatch(initial.gearSummary, /GPS \+ map/, 'Level 7 rail implied unearned GPS + map');
    await assertCopyFits(page, 'career-season-end season over');
    await step(page, 'gear');
    const levelSevenKit = await page.evaluate(() => ({
      guided: document.querySelector('.assist-chip[data-value="guided"]')?.getAttribute('aria-checked'),
      summary: document.querySelector('[data-step-summary="gear"] small')?.textContent.replace(/\s+/g, ' ').trim(),
    }));
    assert.equal(levelSevenKit.guided, 'true', 'Chosen Guided preset was not preserved at level 7');
    assert.equal(levelSevenKit.summary, '2 shells · Guided kit · carries GPS');
    await assertCopyFits(page, 'career-season-end level 7 kit');
    record.initial = { ...initial, levelSevenKit };
    await step(page, 'day');
    await reveal(page, '#prep-calendar');
    await screenshot('before');
    assert.equal(await page.$eval('#prep-start', el => el.disabled), true);
    assert.match(await page.$eval('#prep-calendar', el => el.textContent), /Start season 3/);
    await click(page, '#prep-calendar');
    await waitCareerDate(page, 3, 0);
    await wait(180);
    const nextSeasonStart = await page.evaluate(() => ({
      timing: document.querySelector('.launch-destination small')?.textContent.replace(/\s+/g, ' ').trim() ?? null,
      detailPresent: !!document.querySelector('#launch-detail'),
      railStatus: document.querySelector('.rail-status')?.textContent.replace(/\s+/g, ' ').trim() ?? null,
    }));
    assert.equal(nextSeasonStart.timing, 'OPENS IN 9 WEEKS · EARLY NOVEMBER');
    assert.equal(nextSeasonStart.detailPresent, false, 'New season closed ground repeated clipped footer detail');
    assert.equal(nextSeasonStart.railStatus, 'season 3 · early September · Hunter level 7 · 14 hunts');
    await assertCopyFits(page, 'career-season-end new season closed');
    record.nextSeason = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
    record.nextSeasonStart = nextSeasonStart;
    assert.deepEqual(record.nextSeason.date, { season: 3, week: 0 }); assert.equal(record.nextSeason.hunts, 14);
    assert.equal(record.nextSeason.kennel.length, 2); assert.equal(record.nextSeason.braceDogId, 'dog-2');
    // All offered properties are still closed in week 0 of the new season;
    // advance explicitly with the Day action until Sharptail's week-2 opener.
    await click(page, '#prep-calendar');
    await waitCareerDate(page, 3, 1);
    await click(page, '#prep-calendar');
    await waitCareerDate(page, 3, 2);
    record.afterRest = { date: { season: 3, week: 2 } };
    await step(page, 'ground');
    await click(page, '#prep-area-sharptail-prairie');
    await reveal(page, '#prep-drop-west-track');
    await click(page, '#prep-drop-west-track');
    await step(page, 'dog');
    await click(page, '#prep-dog-dog-2');
    await click(page, '#prep-brace-dog-1');
    await step(page, 'gear');
    await click(page, '#prep-gun-semi-auto');
    await click(page, '#mode-quick');
    await page.waitForFunction(() => document.getElementById('preparation')?.dataset.mode === 'quick');
    await click(page, '#mode-career');
    await page.waitForFunction(() => document.getElementById('preparation')?.dataset.mode === 'career');
    await step(page, 'ground');
    await reveal(page, '#prep-area-sharptail-prairie');
    assert.equal(await checked(page, '#prep-area-sharptail-prairie'), 'true');
    await reveal(page, '#prep-drop-west-track');
    assert.equal(await checked(page, '#prep-drop-west-track'), 'true');
    await step(page, 'dog');
    await reveal(page, '#prep-dog-dog-2');
    assert.equal(await checked(page, '#prep-dog-dog-2'), 'true');
    await reveal(page, '#prep-brace-dog-1');
    assert.equal(await checked(page, '#prep-brace-dog-1'), 'true');
    await step(page, 'gear');
    await reveal(page, '#prep-gun-semi-auto');
    assert.equal(await checked(page, '#prep-gun-semi-auto'), 'true');
    assert.equal(await page.$eval('#prep-start', el => el.disabled), false);
    const trip = await page.evaluate(() => ({
      timing: document.querySelector('.launch-destination small')?.textContent.replace(/\s+/g, ' ').trim() ?? null,
      detail: document.querySelector('#launch-detail')?.textContent.replace(/\s+/g, ' ').trim() ?? null,
      railStatus: document.querySelector('.rail-status')?.textContent.replace(/\s+/g, ' ').trim() ?? null,
      gearSummary: document.querySelector('[data-step-summary="gear"] small')?.textContent.replace(/\s+/g, ' ').trim() ?? null,
      action: document.getElementById('prep-start')?.dataset.action ?? null,
    }));
    assert.equal(trip.timing, 'YOUR NEXT OUTING · 2 WEEKS');
    assert.equal(trip.detail, 'Boone · Browning A5 · Morning');
    assert.equal(trip.railStatus, 'season 3 · mid September · Hunter level 7 · 14 hunts');
    assert.equal(trip.gearSummary, '3 shells · Guided kit · carries GPS');
    assert.equal(trip.action, 'head-to-field');
    await assertCopyFits(page, 'career-season-end ready trip');
    record.ready = trip;
    const snapshot = await page.evaluate(key => localStorage.getItem(key), key);
    await click(page, '#prep-journal');
    await page.waitForSelector('#hunt-journal[open]');
    await click(page, '#hunt-journal-close');
    await page.waitForFunction(() => !document.getElementById('hunt-journal'));
    assert.equal(await page.evaluate(key => localStorage.getItem(key), key), snapshot);
    await screenshot('ready');
    await setLiteQuality(page);
    await clickNav(page, '#prep-start');
    await page.waitForFunction(() => window.__ready3d, { timeout: 60000 });
    const launched = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
    assert.equal(launched.activeDogId, 'dog-2'); assert.equal(launched.braceDogId, 'dog-1'); assert.equal(launched.hunter.shotgunId, 'semi-auto');
    assert.equal(launched.hunts, 14); assert.equal(launched.hunter.xp, 429); assert.deepEqual(launched.date, { season: 3, week: 2 });
  });

  await scenario('legacy-active-dog', { width: 844, height: 390 }, { ...advanced, activeDogId: null, braceDogId: null, date: { season: 2, week: 9 } }, async (page, record, screenshot) => {
    await page.goto(`${base}/prepare3d.html?mode=career`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#prep-start');
    await wait(160);
    await step(page, 'dog');
    await click(page, '#prep-dog-dog-2');
    assert.equal(await page.$eval('#prep-start', el => el.disabled), false);
    assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).activeDogId, key), null, 'Browsing wrote a missing active dog');
    const other = await page.browserContext().newPage();
    await other.goto(`${base}/prepare3d.html?mode=quick`, { waitUntil: 'domcontentloaded' });
    await other.evaluate(key => { const career = JSON.parse(localStorage.getItem(key)); career.hunts = 23; career.hunter.xp = 450; localStorage.setItem(key, JSON.stringify(career)); }, key);
    await page.waitForFunction(() => document.getElementById('preparation-message')?.textContent.includes('another tab'), { timeout: 10000 });
    await other.close(); await page.bringToFront();
    await step(page, 'dog');
    await click(page, '#prep-dog-dog-2');
    await setLiteQuality(page);
    await screenshot('recovered');
    await clickNav(page, '#prep-start');
    await page.waitForFunction(() => window.__ready3d, { timeout: 60000 });
    record.saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
    assert.equal(record.saved.activeDogId, 'dog-2'); assert.equal(record.saved.hunts, 23); assert.equal(record.saved.hunter.xp, 450);
  });

  await scenario('storage-unavailable', { width: 390, height: 844 }, null, async (page, record, screenshot) => {
    await page.evaluateOnNewDocument(() => { Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); }; });
    await page.goto(`${base}/prepare3d.html?mode=career`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#prep-start');
    await wait(160);
    await click(page, '#puppy-name', 80);
    await page.type('#puppy-name', 'Sage');
    await click(page, '#home-region-southern-plains');
    await click(page, '#prep-dog-save', 220);
    assert.match(await page.$eval('#preparation-message', el => el.textContent), /could not save/);
    assert.equal(await page.$eval('#puppy-name', el => el.value), 'Sage');
    assert.equal(await page.evaluate(key => localStorage.getItem(key), key), null);
    await screenshot('preserved-draft');
  });
  report.result = 'passed';
} catch (error) { report.result = 'failed'; report.errors.push(String(error.stack ?? error)); process.exitCode = 1; }
finally {
  try { await browser?.close(); } catch { /* already closed */ }
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* temporary profile */ }
  writeFileSync(resolve(out, 'report.json'), JSON.stringify(report, null, 2));
}
