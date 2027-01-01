import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

const ACTIVE_BUILD = '0123456789abcdef';
const SERVER_BUILD = 'fedcba9876543210';
const WAITING_BUILD = '0011223344556677';

class FakeElement extends EventTarget {
  readonly tagName: string;
  readonly children: FakeElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly classNames = new Set<string>();
  private ownText = '';
  id = '';
  type = '';
  title = '';
  hidden = false;
  disabled = false;
  open = false;
  innerHTML = '';
  parentNode: FakeElement | null = null;
  scrollHeight = 0;
  clientHeight = 0;
  scrollWidth = 0;
  clientWidth = 0;
  readonly classList = {
    add: (...names: string[]) => { for (const name of names) this.classNames.add(name); },
    remove: (...names: string[]) => { for (const name of names) this.classNames.delete(name); },
    toggle: (name: string, force?: boolean) => {
      const on = force === undefined ? !this.classNames.has(name) : force;
      if (on) this.classNames.add(name); else this.classNames.delete(name);
      return on;
    },
    contains: (name: string) => this.classNames.has(name),
  };

  constructor(tag: string) { super(); this.tagName = tag.toUpperCase(); }
  get className(): string { return [...this.classNames].join(' '); }
  set className(value: string) { this.classNames.clear(); for (const name of value.split(/\s+/).filter(Boolean)) this.classNames.add(name); }
  get textContent(): string { return this.ownText + this.children.map(child => child.textContent).join(''); }
  set textContent(value: string) { this.ownText = String(value); this.children.length = 0; }
  get isConnected(): boolean { return false; }
  getClientRects(): unknown[] { return []; }
  append(...nodes: FakeElement[]): void {
    for (const node of nodes) { node.parentNode = this; this.children.push(node); }
  }
  replaceChildren(...nodes: FakeElement[]): void { this.ownText = ''; this.children.length = 0; this.append(...nodes); }
  setAttribute(name: string, value: string): void { this.attributes.set(name, value); }
  getAttribute(name: string): string | null { return this.attributes.get(name) ?? null; }
  hasAttribute(name: string): boolean { return this.attributes.has(name); }
  removeAttribute(name: string): void { this.attributes.delete(name); }
  focus(): void {}
  click(): void { this.dispatchEvent(new Event('click')); }
  showModal(): void { this.open = true; }
  close(): void { this.open = false; this.dispatchEvent(new Event('close')); }
  closest(): null { return null; }
  querySelector(): null { return null; }
}

class FakeDocument extends EventTarget {
  readonly body = new FakeElement('body');
  hidden = false;
  createElement(tag: string): FakeElement { return new FakeElement(tag); }
  getElementById(): null { return null; }
}

function descendants(root: FakeElement): FakeElement[] {
  return [root, ...root.children.flatMap(descendants)];
}

function byClass(root: FakeElement, className: string): FakeElement[] {
  return descendants(root).filter(node => node.classList.contains(className));
}

function byTag(root: FakeElement, tag: string): FakeElement[] {
  return descendants(root).filter(node => node.tagName === tag.toUpperCase());
}

function row(root: FakeElement, label: string): string | null {
  const versions = byClass(root, 'home-news-versions')[0];
  if (!versions) return null;
  for (let index = 0; index < versions.children.length - 1; index += 2) {
    const name = versions.children[index];
    const value = versions.children[index + 1];
    if (name.tagName === 'DT' && name.textContent === label) return value.textContent;
  }
  return null;
}

function dialogText(ctx: Awaited<ReturnType<typeof mountFixture>>): string {
  const dialog = byClass(ctx.document.body, 'home-news')[0];
  return dialog?.textContent ?? '';
}

function statusText(ctx: Awaited<ReturnType<typeof mountFixture>>): string {
  return byClass(ctx.document.body, 'home-news-status')[0]?.textContent ?? '';
}

function dispatchMessage(serviceWorker: EventTarget, data: unknown, source?: EventTarget): void {
  const event = new MessageEvent('message');
  Object.defineProperties(event, { data: { value: data }, source: { value: source } });
  serviceWorker.dispatchEvent(event);
}

const response = (body: unknown, status = 200) => ({
  ok: status >= 200 && status < 300, status, json: async () => body,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

interface FixtureOptions {
  workerSupported?: boolean;
  secure?: boolean;
  withActive?: boolean;
  initialWaiting?: boolean;
  versionBody?: unknown;
  buildBody?: unknown;
}

async function mountFixture(options: FixtureOptions = {}) {
  vi.resetModules();
  const {
    workerSupported = true, secure = true, withActive = true, initialWaiting = false,
    versionBody, buildBody,
  } = options;
  const document = new FakeDocument();
  const windowObject = Object.assign(new EventTarget(), { isSecureContext: secure });
  const active = Object.assign(new EventTarget(), { state: 'activated', postMessage: vi.fn() });
  const waiting = Object.assign(new EventTarget(), { state: 'installed', postMessage: vi.fn() });
  const registration = Object.assign(new EventTarget(), {
    active: withActive ? active : null,
    waiting: initialWaiting ? waiting : null,
    installing: null as EventTarget | null,
  });
  const serviceWorker = Object.assign(new EventTarget(), {
    controller: withActive ? active : null,
    ready: Promise.resolve(registration),
    register: vi.fn(async () => registration),
  });
  const fetchCalls: { url: string; init: RequestInit | undefined }[] = [];
  let versionHandler: () => Promise<unknown> = async () => response(null);
  let buildHandler: () => Promise<unknown> = async () => response(null);
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    fetchCalls.push({ url, init });
    if (url.endsWith('/version.json')) return versionHandler();
    if (url.endsWith('/precache.json')) return buildHandler();
    throw new Error(`unexpected fetch ${url}`);
  });
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', windowObject);
  vi.stubGlobal('navigator', workerSupported ? { serviceWorker } : {});
  vi.stubGlobal('location', { href: 'https://game.test/play/home3d.html', reload: vi.fn() });
  vi.stubGlobal('HTMLElement', class {});
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch);
  vi.stubEnv('PROD', true);
  vi.stubEnv('DEV', false);

  const gameVersion = await import('../src/three/gameVersion');
  const build = gameVersion.thisBuild();
  const serverVersion = {
    label: gameVersion.versionText(build), version: build.version, commit: build.commit,
    builtAt: '2026-12-21T05:01:11.266Z', releases: build.releases,
  };
  versionHandler = async () => response(versionBody ?? serverVersion);
  buildHandler = async () => response(buildBody ?? { build: SERVER_BUILD, files: ['index3d.html'] });
  const offline = await import('../src/three/offline');
  const whatsNewModule = await import('../src/three/whatsNew');
  const footer = new FakeElement('footer');
  const states: string[] = [];
  const onPublished = vi.fn();
  const whatsNew = whatsNewModule.mountWhatsNew(footer as unknown as HTMLElement, onPublished);
  offline.enableOfflineHunts({ canReload: () => true, onUpdateState: state => { states.push(state); whatsNew.updateState(state); } });
  await flush();
  if (withActive) dispatchMessage(serviceWorker, { type: 'offline-ready', build: ACTIVE_BUILD }, active);
  await flush();
  const setHandlers = (version: () => Promise<unknown>, precache: () => Promise<unknown>) => {
    versionHandler = version; buildHandler = precache;
  };
  const open = () => {
    const line = byClass(footer, 'home-version')[0];
    line.click();
    return byClass(document.body, 'home-news')[0];
  };
  const badge = () => byClass(footer, 'home-version-badge')[0];
  return {
    document, footer, active, waiting, registration, serviceWorker, fetchCalls, fetchMock, whatsNew, states, onPublished,
    serverVersion, open, badge, setHandlers,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('What’s new build status', () => {
  it('names the installed build from the active worker and the server build from validated precache.json', async () => {
    const f = await mountFixture();
    expect(f.fetchCalls).toHaveLength(0);
    expect(f.badge().hidden).toBe(true);

    f.open();
    expect(f.fetchCalls.map(call => call.url)).toEqual([
      'https://game.test/play/version.json',
      'https://game.test/play/precache.json',
    ]);
    for (const call of f.fetchCalls) expect(call.init).toEqual({ cache: 'no-store' });
    await flush();

    expect(row(f.document.body, 'Installed build')).toBe(ACTIVE_BUILD);
    expect(row(f.document.body, 'Server build')).toBe(SERVER_BUILD);
    expect(row(f.document.body, 'Playing')).toContain(f.serverVersion.label);
    expect(row(f.document.body, 'Latest')).toContain(f.serverVersion.label);
    expect(dialogText(f)).not.toContain('You’re up to date.');
    expect(statusText(f)).toContain('A newer build is available.');
    expect(f.open().open).toBe(true);
  });

  it('says up to date only when active and server build ids are known and equal', async () => {
    const f = await mountFixture({ buildBody: { build: ACTIVE_BUILD, files: ['index3d.html'] } });
    f.open();
    await flush();
    expect(row(f.document.body, 'Installed build')).toBe(ACTIVE_BUILD);
    expect(row(f.document.body, 'Server build')).toBe(ACTIVE_BUILD);
    expect(dialogText(f)).toContain('You’re up to date.');
  });

  it('never claims up to date when the check is offline, malformed, or the installed build is unknown', async () => {
    const offline = await mountFixture();
    offline.setHandlers(
      async () => { throw new TypeError('offline'); },
      async () => { throw new TypeError('offline'); },
    );
    offline.open();
    await flush();
    expect(row(offline.document.body, 'Installed build')).toBe(ACTIVE_BUILD);
    expect(row(offline.document.body, 'Server build')).toBe('Unavailable');
    expect(row(offline.document.body, 'Latest')).toBe('Unavailable');
    expect(dialogText(offline)).not.toContain('You’re up to date.');
    expect(dialogText(offline)).not.toContain('A newer build is available.');
  });

  it('does not infer an installed build from the server on an initial uncontrolled page', async () => {
    const f = await mountFixture({ withActive: false, buildBody: { build: SERVER_BUILD, files: ['index3d.html'] } });
    f.open();
    await flush();
    expect(row(f.document.body, 'Installed build')).toBe('Checking…');
    expect(row(f.document.body, 'Server build')).toBe(SERVER_BUILD);
    expect(dialogText(f)).not.toContain('You’re up to date.');

    const installed = Object.assign(new EventTarget(), { state: 'activated', postMessage: vi.fn() });
    f.registration.active = installed;
    dispatchMessage(f.serviceWorker, { type: 'offline-ready', build: SERVER_BUILD }, installed);
    await flush();
    expect(row(f.document.body, 'Installed build')).toBe(SERVER_BUILD);
    expect(dialogText(f)).toContain('You’re up to date.');
  });

  it('handles unsupported workers without claiming a build or up to date status', async () => {
    const f = await mountFixture({ workerSupported: false });
    expect(f.badge().hidden).toBe(true);
    f.open();
    await flush();
    expect(row(f.document.body, 'Installed build')).toBe('Unavailable');
    expect(row(f.document.body, 'Server build')).toBe(SERVER_BUILD);
    expect(dialogText(f)).not.toContain('You’re up to date.');
    expect(statusText(f)).toContain('Offline updates aren’t available in this browser.');
  });

  it('shows a waiting build separately and names it in the ready line', async () => {
    const f = await mountFixture();
    f.open();
    await flush();
    const replacement = Object.assign(new EventTarget(), { state: 'installing', postMessage: vi.fn() });
    f.registration.installing = replacement;
    f.registration.dispatchEvent(new Event('updatefound'));
    f.registration.waiting = replacement;
    f.registration.installing = null;
    replacement.state = 'installed';
    replacement.dispatchEvent(new Event('statechange'));
    await flush();
    expect(f.states.at(-1)).toBe('ready');
    expect(row(f.document.body, 'Waiting build')).toBe('Checking…');
    expect(f.whatsNew.readyText()).toBe('An update is ready.');
    expect(f.badge().hidden).toBe(false);
    expect(f.badge().textContent).toBe('Update ready');

    dispatchMessage(f.serviceWorker, { type: 'offline-ready', build: WAITING_BUILD }, replacement);
    await flush();
    expect(row(f.document.body, 'Waiting build')).toBe(WAITING_BUILD);
    expect(row(f.document.body, 'Installed build')).toBe(ACTIVE_BUILD);
    expect(f.whatsNew.readyText()).toBe(`Build ${WAITING_BUILD} is ready.`);
    expect(dialogText(f)).toContain(`Build ${WAITING_BUILD} is ready.`);
    expect(dialogText(f)).not.toContain('You’re up to date.');
  });

  it('ignores stale server replies from an earlier check', async () => {
    const f = await mountFixture();
    const firstVersion = deferred<unknown>();
    const firstBuild = deferred<unknown>();
    f.setHandlers(() => firstVersion.promise, () => firstBuild.promise);
    f.open();
    f.setHandlers(
      () => Promise.resolve(response(f.serverVersion)),
      () => Promise.resolve(response({ build: SERVER_BUILD, files: ['index3d.html'] })),
    );
    f.open();
    await flush();
    expect(row(f.document.body, 'Server build')).toBe(SERVER_BUILD);
    expect(row(f.document.body, 'Installed build')).toBe(ACTIVE_BUILD);
    firstVersion.resolve(response({ ...f.serverVersion, builtAt: 'stale' }));
    firstBuild.resolve(response({ build: WAITING_BUILD, files: ['index3d.html'] }));
    await flush();
    expect(row(f.document.body, 'Server build')).toBe(SERVER_BUILD);
    expect(row(f.document.body, 'Installed build')).toBe(ACTIVE_BUILD);
  });

  it('suppresses the ready badge and misleading messages for failed, blocked, and unsafe states', async () => {
    const f = await mountFixture();
    f.open();
    await flush();
    expect(row(f.document.body, 'Server build')).toBe(SERVER_BUILD);

    f.whatsNew.updateState('ready');
    expect(f.badge().hidden).toBe(false);
    expect(f.badge().textContent).toBe('Update ready');

    f.whatsNew.updateState('other-tabs');
    expect(f.badge().hidden).toBe(true);
    expect(f.badge().textContent).toBe('');
    expect(statusText(f)).toContain('Close your other game windows, then try the update again.');
    expect(dialogText(f)).not.toContain('Update ready');
    expect(dialogText(f)).not.toContain('You’re up to date.');

    f.whatsNew.updateState('failed');
    expect(f.badge().hidden).toBe(true);
    expect(f.badge().textContent).toBe('');
    expect(statusText(f)).toContain('The update could not finish. Reconnect and try again.');
    expect(dialogText(f)).not.toContain('You’re up to date.');
    expect(byClass(f.document.body, 'home-news-status')[0].children.some(node => node.classList.contains('home-update'))).toBe(false);

    f.whatsNew.updateState('unsafe');
    expect(f.badge().hidden).toBe(true);
    expect(f.badge().textContent).toBe('');
    expect(statusText(f)).toContain('Finish your hunt before updating.');
    expect(dialogText(f)).not.toContain('Update ready');
  });

  it('handles a failed replacement install as a visible failure without claiming ready', async () => {
    const f = await mountFixture();
    f.open();
    await flush();
    const failing = Object.assign(new EventTarget(), { state: 'installing', postMessage: vi.fn() });
    f.registration.installing = failing;
    f.registration.dispatchEvent(new Event('updatefound'));
    failing.state = 'redundant';
    failing.dispatchEvent(new Event('statechange'));
    await flush();
    expect(f.states.at(-1)).toBe('failed');
    expect(f.badge().hidden).toBe(true);
    expect(statusText(f)).toContain('The update could not finish. Reconnect and try again.');
    expect(row(f.document.body, 'Installed build')).toBe(ACTIVE_BUILD);
    expect(row(f.document.body, 'Server build')).toBe(SERVER_BUILD);
    expect(dialogText(f)).not.toContain('Update ready');
    expect(dialogText(f)).not.toContain('You’re up to date.');
  });

  it('keeps the active build line discoverable after a reload without relying on server checks', async () => {
    const first = await mountFixture();
    first.open();
    await flush();
    expect(row(first.document.body, 'Installed build')).toBe(ACTIVE_BUILD);

    const reloaded = await mountFixture();
    reloaded.open();
    expect(row(reloaded.document.body, 'Installed build')).toBe(ACTIVE_BUILD);
    expect(row(reloaded.document.body, 'Server build')).toBe('Checking…');
    expect(reloaded.fetchCalls.every(call => new URL(call.url).origin === 'https://game.test')).toBe(true);
    await flush();
    expect(row(reloaded.document.body, 'Installed build')).toBe(ACTIVE_BUILD);
    expect(row(reloaded.document.body, 'Server build')).toBe(SERVER_BUILD);
  });
});

describe('What’s new on a phone', () => {
  it('puts a waiting update before everything else in the popup', async () => {
    const f = await mountFixture({ initialWaiting: true });
    f.open();
    await flush();
    const content = byClass(f.document.body, 'home-news-content')[0];
    expect(content.children[0].classList.contains('home-news-status')).toBe(true);
    expect(content.children[0].hidden).toBe(false);
    expect(content.children[0].children.some(node => node.classList.contains('home-update'))).toBe(true);
  });

  it('never gives a shrink-to-fit popup a zero-height body, which iOS Safari folds away', () => {
    for (const [file, rule] of [['menuParts', '.home-dialog-content'], ['preparation', '.prep-dialog-body'], ['preparation', '.more-ground-dialog .ground-list']]) {
      const css = readFileSync(new URL(`../src/three/${file}.css`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
      const body = css.slice(css.indexOf(`\n${rule} {`)).split('}')[0];
      expect(body, rule).toContain('flex:1 1 auto;');
    }
  });
});
