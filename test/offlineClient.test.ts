import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules(); });

async function fixture(canReload = false, phase: 'update' | 'fresh-install' | 'fresh-waiting' | 'active-only' = 'update', controlled = true) {
  vi.stubEnv('PROD', true);
  const states: string[] = [];
  const windowEvents = new EventTarget();
  const documentEvents = new EventTarget();
  const waiting = Object.assign(new EventTarget(), { state: phase === 'fresh-install' ? 'installing' : 'installed', postMessage: vi.fn() });
  const active = Object.assign(new EventTarget(), { state: 'activated', postMessage: vi.fn() });
  const reg = Object.assign(new EventTarget(), {
    waiting: phase === 'update' || phase === 'fresh-waiting' ? waiting : null,
    active: phase === 'update' || phase === 'active-only' ? active : null,
    installing: phase === 'fresh-install' ? waiting : null,
  });
  const serviceWorker = Object.assign(new EventTarget(), { controller: controlled ? reg.active : null, ready: Promise.resolve(reg), register: vi.fn(async () => reg) });
  const reload = vi.fn();
  let retryButton: any;
  const status = {
    textContent: '',
    parentNode: {},
    insertAdjacentElement(_position: string, element: unknown) { retryButton = element; return element; },
  };
  const createElement = () => {
    const listeners = new Map<string, (() => void)[]>();
    return {
      type: '', id: '', className: '', textContent: '', hidden: false,
      addEventListener(name: string, listener: () => void) {
        listeners.set(name, [...(listeners.get(name) ?? []), listener]);
      },
      click() { for (const listener of listeners.get('click') ?? []) listener(); },
    };
  };
  vi.stubGlobal('window', Object.assign(windowEvents, { isSecureContext: true }));
  vi.stubGlobal('document', Object.assign(documentEvents, { hidden: false, getElementById: () => status, createElement }));
  vi.stubGlobal('navigator', { serviceWorker });
  vi.stubGlobal('location', { href: 'https://game.test/play/index3d.html?area=chukar-ridge&seed=1', reload });
  const module = await import('../src/three/offline');
  let safe = canReload;
  module.enableOfflineHunts({ canReload: () => safe, onUpdateState: state => states.push(state) });
  await Promise.resolve();
  await Promise.resolve();
  return { module, states, waiting, active, reg, serviceWorker, reload, status, retry: () => retryButton, setSafe: (value: boolean) => { safe = value; } };
}

function dispatchMessage(serviceWorker: EventTarget, data: unknown, source?: EventTarget) {
  const event = new MessageEvent('message');
  Object.defineProperties(event, { data: { value: data }, source: { value: source } });
  serviceWorker.dispatchEvent(event);
}

const ACTIVE_BUILD = '0123456789abcdef';
const WAITING_BUILD = 'fedcba9876543210';
const LATER_BUILD = '0011223344556677';

function replacementWorker(state = 'installing') {
  return Object.assign(new EventTarget(), { state, postMessage: vi.fn() });
}

it.each(['fresh-install', 'fresh-waiting'] as const)('does not advertise or apply a new version during a %s lifecycle', async phase => {
  const f = await fixture(true, phase);
  if (phase === 'fresh-install') {
    // The first worker briefly occupies waiting between install and activate.
    f.reg.waiting = f.waiting; f.reg.installing = null; f.waiting.state = 'installed';
    f.waiting.dispatchEvent(new Event('statechange'));
  }
  expect(f.states).not.toContain('ready');
  f.module.requestOfflineUpdate();
  expect(f.states.at(-1)).toBe('none');
  expect(f.waiting.postMessage).not.toHaveBeenCalledWith({ type: 'apply-offline-update' });
  f.reg.active = f.waiting; f.reg.waiting = null; f.serviceWorker.controller = f.waiting;
  f.waiting.state = 'activated'; f.serviceWorker.dispatchEvent(new Event('controllerchange'));
  f.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'offline-ready', build: 'first' } }));
  expect(f.status.textContent).toContain('saved for offline play');
  expect(f.states).not.toContain('ready'); expect(f.reload).not.toHaveBeenCalled();
});

it('still advertises an actual upgrade when this page has not acquired the older active controller', async () => {
  const f = await fixture(true, 'update', false);
  expect(f.serviceWorker.controller).toBeNull();
  expect(f.states).toContain('ready');
  f.module.requestOfflineUpdate();
  expect(f.waiting.postMessage).toHaveBeenCalledWith({ type: 'apply-offline-update' });
});

it('recognizes a later upgrade in the same page after its first installation', async () => {
  const f = await fixture(true, 'fresh-waiting');
  f.reg.active = f.waiting; f.reg.waiting = null; f.serviceWorker.controller = f.waiting;
  f.waiting.state = 'activated'; f.serviceWorker.dispatchEvent(new Event('controllerchange'));
  const replacement = Object.assign(new EventTarget(), { state: 'installing', postMessage: vi.fn() });
  f.reg.installing = replacement; f.reg.dispatchEvent(new Event('updatefound'));
  f.reg.waiting = replacement; f.reg.installing = null; replacement.state = 'installed';
  replacement.dispatchEvent(new Event('statechange'));
  expect(f.states).toEqual(['ready']);
  f.module.requestOfflineUpdate();
  expect(replacement.postMessage).toHaveBeenCalledWith({ type: 'apply-offline-update' });
  expect(f.reload).not.toHaveBeenCalled();
});

it('advertises a waiting update without reloading or activating it during a hunt', async () => {
  const f = await fixture();
  expect(f.states).toContain('ready');
  expect(f.waiting.postMessage).toHaveBeenCalledWith({ type: 'offline-status' });
  f.module.requestOfflineUpdate();
  expect(f.states.at(-1)).toBe('unsafe');
  expect(f.waiting.postMessage).not.toHaveBeenCalledWith({ type: 'apply-offline-update' });
  f.serviceWorker.dispatchEvent(new Event('controllerchange'));
  expect(f.reload).not.toHaveBeenCalled();
});

it('reloads once only for an explicit safe update and keeps another-window blocking recoverable', async () => {
  const f = await fixture(true);
  f.module.requestOfflineUpdate();
  expect(f.waiting.postMessage).toHaveBeenCalledWith({ type: 'apply-offline-update' });
  f.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'offline-update-blocked', reason: 'other-tabs' } }));
  expect(f.states.at(-1)).toBe('other-tabs');
  expect(f.reload).not.toHaveBeenCalled();
  f.module.requestOfflineUpdate();
  f.serviceWorker.dispatchEvent(new Event('controllerchange'));
  f.serviceWorker.dispatchEvent(new Event('controllerchange'));
  expect(f.reload).toHaveBeenCalledTimes(1);
});

it('rechecks safety if field entry races an update activation', async () => {
  const f = await fixture(true);
  f.module.requestOfflineUpdate();
  f.setSafe(false);
  f.serviceWorker.dispatchEvent(new Event('controllerchange'));
  expect(f.reload).not.toHaveBeenCalled();
  expect(f.states.at(-1)).toBe('unsafe');
});

it('reports actual cache readiness without claiming only Quail or all 2D art is saved', async () => {
  const f = await fixture();
  f.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'offline-ready', build: 'fresh' } }));
  expect(f.status.textContent).toBe('3D game saved for offline play. 2D artwork is saved as you visit it.');
  expect(f.retry().hidden).toBe(true);
  f.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'offline-unavailable' } }));
  expect(f.status.textContent).toContain('incomplete');
  expect(f.retry().hidden).toBe(false);
});

it('offers a retry after a failed first install and registers again when clicked', async () => {
  const f = await fixture(false, 'fresh-install');
  expect(f.retry()).toBeDefined();
  expect(f.retry().hidden).toBe(true);
  f.waiting.state = 'redundant';
  f.waiting.dispatchEvent(new Event('statechange'));
  expect(f.status.textContent).toContain('did not finish');
  expect(f.retry().hidden).toBe(false);
  const calls = f.serviceWorker.register.mock.calls.length;
  f.retry().click();
  expect(f.serviceWorker.register.mock.calls.length).toBe(calls + 1);
  expect(f.status.textContent).toBe('Preparing the game for offline play…');
  expect(f.retry().hidden).toBe(true);
});

it('asks an active worker to repair an incomplete cache from the retry control', async () => {
  const f = await fixture(true, 'update');
  f.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'offline-unavailable' } }));
  expect(f.retry().hidden).toBe(false);
  f.active.postMessage.mockClear();
  f.retry().click();
  expect(f.active.postMessage).toHaveBeenCalledWith({ type: 'retry-offline-install' });
  expect(f.status.textContent).toBe('Preparing the game for offline play…');
  expect(f.retry().hidden).toBe(true);
  f.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'offline-ready', build: 'fresh' } }));
  expect(f.retry().hidden).toBe(true);
  expect(f.status.textContent).toContain('saved for offline play');
});


it('reports only the active worker as the installed build and attributes a waiting build to the waiting worker', async () => {
  const f = await fixture(true, 'active-only');
  dispatchMessage(f.serviceWorker, { type: 'offline-ready', build: ACTIVE_BUILD }, f.active);
  expect(f.module.offlineBuildStatus()).toMatchObject({
    activeBuild: ACTIVE_BUILD, activeChecked: true, waitingBuild: null, waitingChecked: false, support: 'available',
  });

  const waiting = replacementWorker();
  f.reg.installing = waiting;
  f.reg.dispatchEvent(new Event('updatefound'));
  f.reg.waiting = waiting; f.reg.installing = null; waiting.state = 'installed';
  waiting.dispatchEvent(new Event('statechange'));
  expect(f.states).toContain('ready');
  expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'offline-status' });
  expect(f.module.offlineBuildStatus()).toMatchObject({ activeBuild: ACTIVE_BUILD, waitingBuild: null, waitingChecked: false });

  dispatchMessage(f.serviceWorker, { type: 'offline-ready', build: WAITING_BUILD }, waiting);
  expect(f.module.offlineBuildStatus()).toMatchObject({
    activeBuild: ACTIVE_BUILD, waitingBuild: WAITING_BUILD, waitingChecked: true,
  });
});

it('ignores a superseded waiting worker reply and a malformed build id', async () => {
  const f = await fixture(true, 'active-only');
  dispatchMessage(f.serviceWorker, { type: 'offline-ready', build: ACTIVE_BUILD }, f.active);

  const first = replacementWorker();
  f.reg.installing = first; f.reg.dispatchEvent(new Event('updatefound'));
  f.reg.waiting = first; f.reg.installing = null; first.state = 'installed';
  first.dispatchEvent(new Event('statechange'));

  const second = replacementWorker();
  f.reg.installing = second; f.reg.dispatchEvent(new Event('updatefound'));
  f.reg.waiting = second; f.reg.installing = null; second.state = 'installed';
  second.dispatchEvent(new Event('statechange'));
  expect(f.module.offlineBuildStatus()).toMatchObject({ activeBuild: ACTIVE_BUILD, waitingBuild: null, waitingChecked: false });

  dispatchMessage(f.serviceWorker, { type: 'offline-ready', build: LATER_BUILD }, first);
  expect(f.module.offlineBuildStatus().waitingBuild).toBeNull();
  dispatchMessage(f.serviceWorker, { type: 'offline-ready', build: WAITING_BUILD }, second);
  expect(f.module.offlineBuildStatus().waitingBuild).toBe(WAITING_BUILD);

  const malformed = replacementWorker();
  f.reg.installing = malformed; f.reg.dispatchEvent(new Event('updatefound'));
  f.reg.waiting = malformed; f.reg.installing = null; malformed.state = 'installed';
  malformed.dispatchEvent(new Event('statechange'));
  dispatchMessage(f.serviceWorker, { type: 'offline-ready', build: 'not-a-build' }, malformed);
  expect(f.module.offlineBuildStatus()).toMatchObject({ waitingBuild: null, waitingChecked: true });
  expect(f.status.textContent).not.toContain('not-a-build');
});

it('clears the ready state when a staged waiting worker is removed before a replacement is ready', async () => {
  const f = await fixture(true, 'active-only');
  dispatchMessage(f.serviceWorker, { type: 'offline-ready', build: ACTIVE_BUILD }, f.active);
  const staged = replacementWorker();
  f.reg.installing = staged; f.reg.dispatchEvent(new Event('updatefound'));
  f.reg.waiting = staged; f.reg.installing = null; staged.state = 'installed';
  staged.dispatchEvent(new Event('statechange'));
  expect(f.states.at(-1)).toBe('ready');
  f.reg.waiting = null;
  staged.state = 'redundant';
  staged.dispatchEvent(new Event('statechange'));
  expect(f.states.at(-1)).toBe('none');
  expect(f.module.offlineBuildStatus()).toMatchObject({ activeBuild: ACTIVE_BUILD, waitingBuild: null, waitingChecked: false });
});

it('surfaces a failed replacement install without losing the active build or reloading', async () => {
  const f = await fixture(true, 'active-only');
  dispatchMessage(f.serviceWorker, { type: 'offline-ready', build: ACTIVE_BUILD }, f.active);
  f.states.length = 0;

  const failing = replacementWorker();
  f.reg.installing = failing;
  f.reg.dispatchEvent(new Event('updatefound'));
  failing.state = 'redundant';
  failing.dispatchEvent(new Event('statechange'));
  expect(f.states.at(-1)).toBe('failed');
  expect(f.module.offlineBuildStatus()).toMatchObject({ activeBuild: ACTIVE_BUILD, activeChecked: true, waitingBuild: null });
  expect(f.reload).not.toHaveBeenCalled();
  expect(f.status.textContent).not.toContain('did not finish');
});

it('clears the installed build while a new controller answers, then uses only the new active worker', async () => {
  const f = await fixture(true, 'active-only');
  dispatchMessage(f.serviceWorker, { type: 'offline-ready', build: ACTIVE_BUILD }, f.active);
  f.serviceWorker.dispatchEvent(new Event('controllerchange'));
  expect(f.module.offlineBuildStatus()).toMatchObject({ activeBuild: null, activeChecked: false });
  dispatchMessage(f.serviceWorker, { type: 'offline-ready', build: LATER_BUILD }, f.active);
  expect(f.module.offlineBuildStatus()).toMatchObject({ activeBuild: LATER_BUILD, activeChecked: true });
});

it('keeps direct 3D installed choices when shared menu or classic pages become hidden', async () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  vi.stubGlobal('localStorage', storage);
  const f = await fixture();
  f.module.prepareInstalledHuntUrl('https://game.test/play/index3d.html?area=chukar-ridge&drop=west-track&gun=over-under&quality=lite', storage);
  const before = [...values];
  for (const page of ['home3d.html', 'index.html', '', 'prepare3d.html?mode=quick&area=quail-fields', 'classic.html?play=quick&area=pheasant-coverts']) {
    vi.stubGlobal('location', { href: `https://game.test/play/${page}`, reload: f.reload });
    window.dispatchEvent(new Event('pagehide'));
    Object.assign(document, { hidden: true }); document.dispatchEvent(new Event('visibilitychange'));
    Object.assign(document, { hidden: false });
    expect([...values], page).toEqual(before);
  }
  vi.stubGlobal('location', { href: 'https://game.test/play/index3d.html?area=quail-fields&drop=south-gate&quality=high', reload: f.reload });
  window.dispatchEvent(new Event('pagehide'));
  expect(f.module.loadInstalledHuntChoices(storage).get('area')).toBe('quail-fields');
  expect(f.module.loadInstalledHuntChoices(storage).get('quality')).toBe('high');
});
