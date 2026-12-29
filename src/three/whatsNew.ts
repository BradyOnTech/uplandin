import { fitPages, type FitPager } from './fitPager';
import {
  offlineBuildStatus, requestOfflineUpdate, subscribeOfflineBuildStatus,
  type OfflineBuildStatus, type OfflineUpdateState,
} from './offline';
import {
  fetchPublishedBuild, fetchPublishedVersion, readingRuns, releasesAfter, takeUnseenReleases,
  thisBuild, versionText, type PublishedVersion, type Release,
} from './gameVersion';

type Mode = 'browse' | 'updated';
const NEW_NOTES_SHOWN = 4;

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = ''): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag); element.textContent = text; element.className = className; return element;
}
function button(text: string, action: () => void, className = ''): HTMLButtonElement {
  const element = node('button', text, className); element.type = 'button'; element.addEventListener('click', action); return element;
}
function notesList(notes: readonly string[]): HTMLUListElement {
  const list = node('ul', '', 'home-news-notes');
  for (const note of notes) list.append(node('li', note));
  return list;
}
/** Focus for a popup just opened: Close for a keyboard, the heading for a finger, which needs no ring round a button. */
export function focusOpened(heading: HTMLElement, close: HTMLElement): void {
  heading.tabIndex = -1;
  (globalThis.matchMedia?.('(pointer: coarse)').matches ? heading : close).focus({ preventScroll: true });
}
function savedStorage(): Storage | undefined {
  try { return globalThis.localStorage; } catch { return undefined; }
}

export const UPDATE_MESSAGES: Record<OfflineUpdateState, string> = {
  none: '', ready: 'An update is ready.', applying: 'Applying the latest game update…',
  'other-tabs': 'Close your other game windows, then try the update again.',
  unsafe: 'Finish your hunt before updating.', failed: 'The update could not finish. Reconnect and try again.',
};

export interface WhatsNew {
  /** Keep the version line and What's new in step with the offline worker. */
  updateState(state: OfflineUpdateState): void;
  /** The update line for a ready update, naming its build once known. */
  readyText(): string;
  /** Once, after an update brings release notes this player has not seen. */
  showIfUpdated(): void;
}

/**
 * The home screen's version line and What's new: which version this copy is,
 * which installed, server and waiting builds it knows about, whether
 * production has a newer build (and Update game when it is ready), and the
 * release notes. `onPublished` hears when production's version or the
 * installed/waiting build status is known.
 */
export function mountWhatsNew(footer: HTMLElement, onPublished: () => void = () => {}): WhatsNew {
  const build = thisBuild();
  const label = versionText(build) + (import.meta.env.DEV ? ' · dev' : '');
  let state: OfflineUpdateState = 'none';
  let published: PublishedVersion | null = null;
  let serverBuild: string | null = null;
  let buildStatus: OfflineBuildStatus = offlineBuildStatus();
  let checking = false;
  let checkSequence = 0;
  let mode: Mode = 'browse';
  let unseen: Release[] = [];

  const line = button('', () => open('browse', line), 'home-version');
  const badge = node('span', '', 'home-version-badge'); badge.hidden = true;
  line.append(node('span', label), badge);
  line.setAttribute('aria-haspopup', 'dialog');
  line.title = 'What’s new';
  footer.append(line);

  const dialog = node('dialog', '', 'home-dialog home-news'); dialog.setAttribute('aria-labelledby', 'home-news-title');
  const header = node('header'); const titles = node('div');
  const eyebrow = node('p', '', 'home-eyebrow');
  const title = node('h2', `Version ${build.version}`); title.id = 'home-news-title';
  titles.append(eyebrow, title);
  const close = button('Close', () => dialog.close(), 'home-dialog-close');
  header.append(titles, close);
  const content = node('div', '', 'home-dialog-content home-news-content');
  const pager = node('div', '', 'home-dialog-pager');
  dialog.append(header, content, pager); document.body.append(dialog);
  // An update to take comes first, on the page the popup opens at; then what it brings, then the build details.
  const status = node('section', '', 'home-news-status'), fresh = node('section', '', 'home-news-fresh'), builds = node('section', '', 'home-news-builds');
  const update = button('Update game', requestOfflineUpdate, 'home-update');
  let fit: FitPager | null = null;
  let opener: HTMLElement | undefined;
  dialog.addEventListener('close', () => opener?.focus({ preventScroll: true }));

  const newerRelease = () => (published && published.commit !== build.commit ? published : null);
  const buildsDiffer = () => !!(buildStatus.activeBuild && serverBuild && buildStatus.activeBuild !== serverBuild);
  const knownUpToDate = () => !checking && state === 'none'
    && !!buildStatus.activeBuild && !!serverBuild && buildStatus.activeBuild === serverBuild
    && (!buildStatus.waitingBuild || buildStatus.waitingBuild === buildStatus.activeBuild);
  const workerUpdates = () => typeof navigator !== 'undefined' && 'serviceWorker' in navigator
    && typeof window !== 'undefined' && !!window.isSecureContext && buildStatus.support !== 'unavailable';

  function installedBuildText(): string {
    if (buildStatus.activeBuild) return buildStatus.activeBuild;
    if (buildStatus.support === 'unavailable') return 'Unavailable';
    if (buildStatus.activeChecked) return 'Unknown';
    return 'Checking…';
  }

  function serverBuildText(): string {
    if (checking) return 'Checking…';
    if (serverBuild) return serverBuild;
    return mode === 'browse' ? 'Unavailable' : 'Not checked';
  }

  function renderStatus(): void {
    const versions = node('dl', '', 'home-news-versions');
    versions.append(node('dt', 'Playing'), node('dd', label));
    versions.append(node('dt', 'Installed build'), node('dd', installedBuildText()));
    if (published) {
      const value = node('dd', published.label);
      if (knownUpToDate()) value.append(node('span', 'You’re up to date.', 'home-news-same'));
      versions.append(node('dt', 'Latest'), value);
    } else if (checking) {
      versions.append(node('dt', 'Latest'), node('dd', 'Checking…'));
    } else if (mode === 'browse') {
      versions.append(node('dt', 'Latest'), node('dd', 'Unavailable'));
    }
    versions.append(node('dt', 'Server build'), node('dd', serverBuildText()));
    if (buildStatus.waitingBuild || buildStatus.waitingChecked || state === 'ready') {
      const value = buildStatus.waitingBuild ?? (buildStatus.waitingChecked ? 'Unknown' : 'Checking…');
      versions.append(node('dt', 'Waiting build'), node('dd', value));
    }
    builds.replaceChildren(versions); status.replaceChildren(); fresh.replaceChildren();
    if (mode === 'updated') status.append(node('p', 'Here’s what changed since you last played.', 'home-news-lead'));
    const release = newerRelease();
    if (release) {
      // What the newer release brings beyond the notes this copy already has.
      const notes = releasesAfter(release.releases, build.releases[0]?.through).flatMap(update => update.notes);
      if (notes.length) {
        const shown = notes.slice(0, NEW_NOTES_SHOWN);
        if (notes.length > shown.length) shown.push(`And ${notes.length - shown.length} more`);
        fresh.append(node('p', 'New in the update:', 'home-news-lead'), notesList(shown));
      }
    }
    if (state !== 'none') {
      const message = state === 'ready' ? readyText() : UPDATE_MESSAGES[state];
      status.append(node('p', message, 'home-news-lead'));
      update.disabled = state === 'applying';
      update.textContent = state === 'applying' ? 'Updating…' : 'Update game';
      if (state === 'ready' || state === 'applying' || state === 'other-tabs') status.append(update);
    } else if (release) {
      status.append(node('p', workerUpdates()
        ? 'A newer build is available. Update game appears here when it’s ready.'
        : 'Reload the page to play it.', 'home-news-lead'));
    } else if (buildsDiffer()) {
      status.append(node('p', workerUpdates()
        ? 'A newer build is available. Update game appears here when it’s ready.'
        : 'A newer build is available. Reload the page to play it.', 'home-news-lead'));
    } else if (!workerUpdates()) {
      status.append(node('p', 'Offline updates aren’t available in this browser.', 'home-news-lead'));
    }
    status.hidden = !status.children.length; fresh.hidden = !fresh.children.length;
  }

  function check(): void {
    const sequence = ++checkSequence;
    checking = true;
    published = null;
    serverBuild = null;
    if (dialog.open) renderStatus();
    void Promise.all([fetchPublishedVersion(), fetchPublishedBuild()]).then(([version, buildId]) => {
      // Ignore a reply overtaken by a newer check (including after close/reopen).
      if (sequence !== checkSequence) return;
      published = version;
      serverBuild = buildId;
      checking = false;
      if (dialog.open) renderStatus();
      onPublished();
    }).catch(() => {
      if (sequence !== checkSequence) return;
      published = null;
      serverBuild = null;
      checking = false;
      if (dialog.open) renderStatus();
      onPublished();
    });
  }

  function open(next: Mode, from?: HTMLElement): void {
    mode = next; opener = from;
    eyebrow.textContent = mode === 'updated' ? 'JUST UPDATED' : 'WHAT’S NEW';
    const releases = mode === 'updated' ? unseen : build.releases;
    const runs = readingRuns(releases).map(run => {
      const section = node('section', '', run.day ? 'home-news-day' : 'home-news-day home-news-more');
      if (run.day) section.append(node('h3', run.day));
      section.append(notesList(run.notes));
      return section;
    });
    if (!runs.length) runs.push(node('p', 'This copy has no release notes.', 'home-news-lead'));
    content.replaceChildren(status, fresh, builds, ...runs);
    if (mode === 'browse') check();
    renderStatus();
    if (!dialog.open) dialog.showModal();
    focusOpened(title, close);
    fit ??= fitPages(content, { nav: pager, key: 'home-news' });
    // Always from the first page: that is where an update waits.
    fit.reveal(status.hidden ? builds : status); fit.refresh();
  }

  function readyText(): string {
    return buildStatus.waitingBuild ? `Build ${buildStatus.waitingBuild} is ready.` : UPDATE_MESSAGES.ready;
  }

  subscribeOfflineBuildStatus(next => {
    const changed = next.activeBuild !== buildStatus.activeBuild || next.waitingBuild !== buildStatus.waitingBuild
      || next.support !== buildStatus.support || next.activeChecked !== buildStatus.activeChecked
      || next.waitingChecked !== buildStatus.waitingChecked;
    if (!changed) return;
    buildStatus = next;
    if (dialog.open) renderStatus();
    onPublished();
  });

  return {
    updateState(next) {
      state = next;
      const showBadge = next === 'ready' || next === 'applying';
      badge.hidden = !showBadge;
      badge.textContent = showBadge ? (next === 'applying' ? 'Updating…' : 'Update ready') : '';
      update.disabled = next === 'applying';
      update.textContent = next === 'applying' ? 'Updating…' : 'Update game';
      // Learn which server build is current when a staged update needs its line.
      if (next === 'ready' && (!published || !serverBuild)) check();
      if (dialog.open) renderStatus();
    },
    readyText,
    showIfUpdated() {
      unseen = takeUnseenReleases(build.releases, savedStorage());
      if (unseen.length) open('updated');
    },
  };
}
