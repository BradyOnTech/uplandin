import { prepareHuntUrl, randomHuntSeed } from '../game/huntSeed';
import { isBuildId } from './gameVersion';

export type OfflineUpdateState = 'none' | 'ready' | 'applying' | 'other-tabs' | 'unsafe' | 'failed';
export type OfflineWorkerSupport = 'checking' | 'available' | 'unavailable';
export interface OfflineBuildStatus {
  /** Build reported by the active worker (the copy actually installed), never guessed from a cache or the network. */
  activeBuild: string | null;
  /** Build reported by a real waiting replacement worker, once known. */
  waitingBuild: string | null;
  support: OfflineWorkerSupport;
  activeChecked: boolean;
  waitingChecked: boolean;
}
interface OfflineOptions {
  /** True only before entry or after results, never merely while paused. */
  canReload?: () => boolean;
  onUpdateState?: (state: OfflineUpdateState) => void;
}
interface PreferenceStorage { getItem(key: string): string | null; setItem(key: string, value: string): void }
const CHOICES_KEY = 'uplandin.3d.installed-choices.v1';
const CHOICES = ['area', 'drop', 'breed', 'coat', 'dog', 'gun', 'tod', 'quality', 'controls', 'challenge'] as const;
let options: OfflineOptions = {};
let registration: ServiceWorkerRegistration | undefined;
let statusElement: HTMLElement | null = null;
let retryButton: HTMLButtonElement | undefined;
const watched = new WeakSet<object>();
const observedWorkers = new WeakSet<object>();
const buildListeners = new Set<(status: OfflineBuildStatus) => void>();
let activeBuild: string | null = null;
let waitingBuild: string | null = null;
let support: OfflineWorkerSupport = 'checking';
let activeChecked = false;
let waitingChecked = false;
let trackedWaiting: ServiceWorker | null = null;
let applying = false;
let enabled = false;

export function offlineBuildStatus(): OfflineBuildStatus {
  return { activeBuild, waitingBuild, support, activeChecked, waitingChecked };
}

export function subscribeOfflineBuildStatus(listener: (status: OfflineBuildStatus) => void): () => void {
  buildListeners.add(listener);
  return () => { buildListeners.delete(listener); };
}

function publishBuildStatus(): void {
  const status = offlineBuildStatus();
  for (const listener of [...buildListeners]) listener(status);
}

function setSupport(next: OfflineWorkerSupport): void {
  if (support === next) return;
  support = next;
  publishBuildStatus();
}

function setActiveBuild(next: string | null): void {
  const checked = true;
  if (activeChecked === checked && activeBuild === next) return;
  activeBuild = next;
  activeChecked = checked;
  publishBuildStatus();
}

function resetActiveBuild(): void {
  if (activeBuild === null && !activeChecked) return;
  activeBuild = null;
  activeChecked = false;
  publishBuildStatus();
}

function setWaitingBuild(next: string | null, checked = true): void {
  if (waitingChecked === checked && waitingBuild === next) return;
  waitingBuild = next;
  waitingChecked = checked;
  publishBuildStatus();
}

function clearTrackedWaiting(): void {
  trackedWaiting = null;
  setWaitingBuild(null, false);
}

function defaultStorage(): PreferenceStorage | undefined {
  try { return globalThis.localStorage; } catch { return undefined; }
}

function rememberChoices(url: URL, storage: PreferenceStorage | undefined): void {
  // Only a direct 3D field visit owns these legacy installed choices. Shared
  // home, preparation and classic pages must not replace them on pagehide.
  if (!url.pathname.endsWith('/index3d.html')) return;
  if (url.searchParams.has('play') || url.searchParams.has('capture') || url.searchParams.has('practice')) return;
  const choices = new URLSearchParams();
  for (const key of CHOICES) {
    const value = url.searchParams.get(key);
    if (value && value.length <= 80) choices.set(key, value);
  }
  try { storage?.setItem(CHOICES_KEY, choices.toString()); } catch { /* Preferences are optional. */ }
}

/** Read-only migration surface for the native preparation installed entry. */
export function loadInstalledHuntChoices(storage: PreferenceStorage | null | undefined = defaultStorage()): URLSearchParams {
  let saved = new URLSearchParams();
  try { saved = new URLSearchParams(storage?.getItem(CHOICES_KEY) ?? ''); } catch { /* Optional preferences. */ }
  const choices = new URLSearchParams();
  for (const key of CHOICES) {
    const value = saved.get(key);
    if (value && value.length <= 80) choices.set(key, value);
  }
  return choices;
}

/** Only the installed icon restores choices. Ordinary links keep their exact setup. */
export function prepareInstalledHuntUrl(
  href: string,
  storage: PreferenceStorage | undefined = defaultStorage(),
  freshSeed: () => number = randomHuntSeed,
): URL {
  let url = new URL(href);
  if (url.searchParams.get('installed') === '1') {
    const saved = loadInstalledHuntChoices(storage);
    // An explicit property should not inherit a different property's drop.
    const explicitArea = url.searchParams.has('area');
    for (const key of CHOICES) {
      if (key === 'drop' && explicitArea) continue;
      const value = saved.get(key);
      if (!url.searchParams.has(key) && value && value.length <= 80) url.searchParams.set(key, value);
    }
    if (!url.searchParams.has('dog')) url.searchParams.set('dog', 'generated');
    url.searchParams.delete('installed');
    url.searchParams.delete('seed');
    url = prepareHuntUrl(url.href, freshSeed);
  }
  rememberChoices(url, storage);
  return url;
}

function waitingUpdate(reg = registration): ServiceWorker | null {
  const waiting = reg?.waiting;
  // First installation also briefly enters waiting before automatic
  // activation. Only a replacement for an existing worker is an update.
  // Use registration.active: an uncontrolled page can still find a real
  // upgrade, so navigator.serviceWorker.controller is not sufficient.
  return waiting && reg?.active && reg.active !== waiting ? waiting : null;
}

/** UI must offer this only at a completed-hunt or pre-entry transition. */
export function requestOfflineUpdate(): void {
  if (applying) return;
  if (!options.canReload?.()) { options.onUpdateState?.('unsafe'); return; }
  const waiting = waitingUpdate();
  if (!waiting) { options.onUpdateState?.('none'); return; }
  applying = true;
  options.onUpdateState?.('applying');
  waiting.postMessage({ type: 'apply-offline-update' });
}

function writeStatus(text: string): void {
  if (statusElement) statusElement.textContent = text;
}

function hideOfflineRetry(): void {
  if (retryButton) retryButton.hidden = true;
}

function showOfflineFailure(text: string): void {
  writeStatus(text);
  if (retryButton) retryButton.hidden = false;
}

function createRetryControl(status: HTMLElement | null, retry: () => void): HTMLButtonElement | undefined {
  if (!status || !status.parentNode || typeof document.createElement !== 'function'
    || typeof status.insertAdjacentElement !== 'function') return undefined;
  const button = document.createElement('button');
  const homeDialog = typeof status.closest === 'function' && status.closest('.home-install');
  button.type = 'button'; button.id = 'offline-retry'; button.className = homeDialog ? 'home-update' : 'secondary';
  button.textContent = 'Try offline saving again'; button.hidden = true;
  button.addEventListener('click', retry);
  status.insertAdjacentElement('afterend', button);
  return button;
}

function workerMessageKind(event: MessageEvent): 'active' | 'waiting' | 'other' {
  const source = event.source as (ServiceWorker & { state?: string }) | null;
  // Dispatch without a source is only used by older callers/tests; keep the
  // active-worker path for compatibility. Real workers always identify their source.
  if (!source) return 'active';
  const state = (source as { state?: string }).state;
  const scriptURL = (source as { scriptURL?: unknown }).scriptURL;
  if (registration?.active && (source === registration.active
    || (typeof scriptURL === 'string' && scriptURL === registration.active.scriptURL && state === 'activated'))) {
    return 'active';
  }
  const currentWaiting = waitingUpdate(registration);
  if (registration?.waiting && currentWaiting === registration.waiting && source === registration.waiting) return 'waiting';
  return 'other';
}

function watchInstall(reg: ServiceWorkerRegistration): void {
  registration = reg;
  const announceWaiting = () => {
    const waiting = waitingUpdate(reg);
    if (!waiting) {
      if (trackedWaiting) clearTrackedWaiting();
      return;
    }
    if (trackedWaiting === waiting) return;
    trackedWaiting = waiting;
    setWaitingBuild(null, false);
    options.onUpdateState?.('ready');
    waiting.postMessage({ type: 'offline-status' });
  };
  const observeInstall = () => {
    const installing = reg.installing;
    if (!installing || observedWorkers.has(installing)) return;
    observedWorkers.add(installing);
    let installed = false;
    installing.addEventListener('statechange', () => {
      if (installing.state === 'installed') {
        installed = true;
        announceWaiting();
      }
      if (installing.state === 'redundant') {
        const wasTracked = trackedWaiting === installing;
        if (wasTracked) clearTrackedWaiting();
        if (!reg.active) {
          showOfflineFailure('Offline saving did not finish. Reconnect, then try offline saving again.');
        } else if (!installed) {
          // A replacement failed while the active copy remains usable.
          if (!waitingUpdate(reg)) {
            applying = false;
            options.onUpdateState?.('failed');
          }
        } else if (wasTracked && !waitingUpdate(reg)) {
          // A staged worker was superseded or abandoned before activation.
          applying = false;
          options.onUpdateState?.('none');
        }
      }
    });
  };
  if (!watched.has(reg)) {
    watched.add(reg);
    reg.addEventListener('updatefound', observeInstall);
  }
  announceWaiting();
  observeInstall();
  reg.active?.postMessage({ type: 'offline-status' });
}

function retryOfflineSave(): void {
  if (!('serviceWorker' in navigator)) return;
  hideOfflineRetry();
  writeStatus('Preparing the game for offline play…');
  const active = registration?.active;
  if (active) {
    active.postMessage({ type: 'retry-offline-install' });
    return;
  }
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(reg => {
    setSupport('available');
    watchInstall(reg);
    return navigator.serviceWorker.ready;
  }).then(reg => reg.active?.postMessage({ type: 'offline-status' })).catch(() => {
    setSupport('unavailable');
    showOfflineFailure('Offline storage is unavailable in this browser.');
  });
}

/** Readiness is announced only by a worker with a completed build cache. */
export function enableOfflineHunts(nextOptions: OfflineOptions = {}): void {
  options = nextOptions;
  if (enabled) return;
  enabled = true;
  statusElement = document.getElementById('offline-status');
  retryButton = createRetryControl(statusElement, retryOfflineSave);
  const remember = () => rememberChoices(new URL(location.href), defaultStorage());
  window.addEventListener('pagehide', remember);
  document.addEventListener('visibilitychange', () => { if (document.hidden) remember(); });
  if (!import.meta.env.PROD) {
    setSupport('unavailable');
    writeStatus('Offline installation is available in the production build.');
    return;
  }
  if (!('serviceWorker' in navigator) || !window.isSecureContext) {
    setSupport('unavailable');
    writeStatus('Offline installation needs HTTPS or localhost. This connection supports online play.');
    return;
  }
  setSupport('available');
  writeStatus('Preparing the game for offline play…');
  navigator.serviceWorker.addEventListener('message', event => {
    const kind = workerMessageKind(event);
    const build = isBuildId(event.data?.build) ? event.data.build : null;
    if (event.data?.type === 'offline-ready') {
      if (kind === 'waiting') {
        if (registration?.waiting && trackedWaiting === registration.waiting) setWaitingBuild(build);
        return;
      }
      if (kind !== 'active') return;
      setActiveBuild(build);
      hideOfflineRetry();
      writeStatus(String(event.data.build).startsWith('uplandin-v3-')
        ? 'An older offline copy is saved. Close game windows after your hunt to finish updating.'
        : '3D game saved for offline play. 2D artwork is saved as you visit it.');
    } else if (event.data?.type === 'offline-unavailable') {
      if (kind === 'waiting') {
        if (registration?.waiting && trackedWaiting === registration.waiting) {
          clearTrackedWaiting();
          options.onUpdateState?.('failed');
        }
        return;
      }
      if (kind !== 'active') return;
      setActiveBuild(build);
      showOfflineFailure('Offline storage is incomplete. Reconnect, then try offline saving again.');
    } else if (event.data?.type === 'offline-update-blocked') {
      applying = false;
      if (event.data.reason === 'other-tabs') {
        options.onUpdateState?.('other-tabs');
      } else {
        clearTrackedWaiting();
        options.onUpdateState?.('failed');
      }
    }
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!waitingUpdate(registration)) clearTrackedWaiting();
    resetActiveBuild();
    navigator.serviceWorker.controller?.postMessage({ type: 'offline-status' });
    // Initial installation or activation in another tab never reloads a hunt.
    if (!applying) return;
    applying = false;
    if (!options.canReload?.()) { options.onUpdateState?.('unsafe'); return; }
    remember();
    location.reload();
  });
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(reg => {
    setSupport('available');
    watchInstall(reg);
    return navigator.serviceWorker.ready;
  }).then(reg => reg.active?.postMessage({ type: 'offline-status' })).catch(() => {
    setSupport('unavailable');
    showOfflineFailure('Offline storage is unavailable in this browser.');
  });
}
