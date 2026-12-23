import { protectCorruptCareerRaw, readCareerState, saveCareerResult, type Career, type StorageLike } from '../game/career';
import { attachHuntPhoto } from '../game/huntJournal';
import { buildSaveForCareer, rawRecoveryFileName, saveFileName } from '../game/saveFile';
import './careerRecovery.css';

/** A small, non-blocking save-failure surface owned by career persistence. It
 * never pauses play or traps focus: Retry stays here, and Save a copy writes the
 * pending career (including the unsettled hunt or lesson) to an importable file. */
export interface CareerSaveRecoveryOptions {
  message: string;
  detail?: string;
  successMessage: string;
  /** Attempt the pending write again; true only after a verified save. */
  retry: () => boolean;
  /** The unsettled career to export, when it was derived from readable data. */
  pendingCareer?: Career;
}

interface Notice {
  root: HTMLDivElement;
  message: HTMLParagraphElement;
  detail: HTMLParagraphElement;
  status: HTMLParagraphElement;
  retry: HTMLButtonElement;
  saveCopy: HTMLButtonElement;
  rawBackup: HTMLButtonElement;
  later: HTMLButtonElement;
}

let notice: Notice | null = null;
let currentOptions: CareerSaveRecoveryOptions | null = null;
let retrying = false;
let noticeRevision = 0;
let hideTimer: ReturnType<typeof setTimeout> | undefined;

function storage(): Storage | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

function downloadPending(career: Career): void {
  const save = buildSaveForCareer(career, storage());
  const blob = new Blob([JSON.stringify(save)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = saveFileName(); link.style.display = 'none';
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Download the original unreadable text byte-for-byte as a plain-text recovery
 * backup. It is not a save file, is never sent anywhere, and is never imported. */
export function downloadRawRecovery(raw: string, now = new Date(), tag = ''): string {
  const name = rawRecoveryFileName(now, tag);
  const blob = new Blob([raw], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = name; link.style.display = 'none';
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return name;
}

function canUseDom(): boolean {
  return typeof document !== 'undefined' && !!document.body && typeof document.createElement === 'function';
}

const NOTICE_PLACEMENTS = ['', 'top', 'bottom-left', 'bottom-right', 'top-left', 'top-right'] as const;

/** Keep the nonblocking notice off visible controls, measuring after layout. */
function placeNoticeAwayFromControls(): void {
  if (!notice || !canUseDom() || notice.root.hidden || typeof notice.root.getBoundingClientRect !== 'function'
    || typeof document.querySelectorAll !== 'function') return;
  const root = notice.root;
  const controls: DOMRect[] = [];
  for (const element of Array.from(document.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, summary, [role="button"], [role="tab"]'))) {
    if (root.contains(element) || element.closest?.('[hidden]') || element.getClientRects().length === 0) continue;
    if ('disabled' in element && (element as HTMLButtonElement).disabled) continue;
    const style = typeof getComputedStyle === 'function' ? getComputedStyle(element) : null;
    if (style && (style.visibility === 'hidden' || style.display === 'none')) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) controls.push(rect);
  }
  const intersects = (a: DOMRect, b: DOMRect) => a.left < b.right + 6 && a.right + 6 > b.left
    && a.top < b.bottom + 6 && a.bottom + 6 > b.top;
  let chosen: typeof NOTICE_PLACEMENTS[number] = '';
  for (const candidate of NOTICE_PLACEMENTS) {
    if (candidate) root.dataset.placement = candidate;
    else delete root.dataset.placement;
    const rect = root.getBoundingClientRect();
    if (!controls.some(control => intersects(rect, control))) { chosen = candidate; break; }
  }
  if (chosen) root.dataset.placement = chosen;
  else delete root.dataset.placement;
}

function scheduleNoticePlacement(): void {
  if (typeof requestAnimationFrame !== 'function') { placeNoticeAwayFromControls(); return; }
  requestAnimationFrame(() => {
    placeNoticeAwayFromControls();
    // Summary pagers and resize observers may settle one frame later.
    requestAnimationFrame(placeNoticeAwayFromControls);
  });
}

function buildNotice(): Notice {
  const root = document.createElement('div');
  root.id = 'career-save-notice';
  root.className = 'career-save-notice';
  root.dataset.state = 'error';
  root.setAttribute('role', 'alert');
  root.setAttribute('aria-live', 'assertive');
  root.setAttribute('aria-atomic', 'true');
  root.hidden = true;

  const copy = document.createElement('div'); copy.className = 'career-save-copy';
  const message = document.createElement('p'); message.className = 'career-save-message'; message.id = 'career-save-message';
  const detail = document.createElement('p'); detail.className = 'career-save-detail'; detail.id = 'career-save-detail';
  const status = document.createElement('p'); status.className = 'career-save-status'; status.id = 'career-save-status';
  status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
  copy.append(message, detail, status);

  const actions = document.createElement('div'); actions.className = 'career-save-actions';
  const retry = document.createElement('button'); retry.type = 'button'; retry.id = 'career-save-retry'; retry.className = 'primary'; retry.textContent = 'Try again';
  const saveCopy = document.createElement('button'); saveCopy.type = 'button'; saveCopy.id = 'career-save-export'; saveCopy.textContent = 'Save a copy';
  const rawBackup = document.createElement('button'); rawBackup.type = 'button'; rawBackup.id = 'career-save-raw-export'; rawBackup.textContent = 'Save damaged data (.txt)';
  rawBackup.title = 'Save the original unreadable text for repair; it is not an importable save';
  rawBackup.setAttribute('aria-label', 'Save damaged data as a plain-text recovery backup, not an importable save');
  const later = document.createElement('button'); later.type = 'button'; later.id = 'career-save-later'; later.textContent = 'Later';
  actions.append(retry, saveCopy, rawBackup, later);
  root.append(copy, actions);

  retry.addEventListener('click', () => {
    if (!currentOptions || retrying) return;
    const options = currentOptions;
    const revision = noticeRevision;
    retrying = true; retry.disabled = true; status.textContent = 'Trying again…';
    let ok = false;
    try { ok = options.retry(); } catch { ok = false; }
    retrying = false; retry.disabled = false;
    if (!notice) return;
    // A retry may have replaced this notice with a different, more precise
    // state (for example: hunt saved, photo still pending). Leave that alone.
    if (noticeRevision !== revision) return;
    if (ok) {
      showSaved(notice, options.successMessage);
      return;
    }
    notice.root.dataset.state = 'error';
    notice.detail.textContent = 'Still not saved. It is still here in this window — check site storage, then try again.';
    notice.status.textContent = 'That didn’t save yet.';
  });
  saveCopy.addEventListener('click', () => {
    if (!currentOptions?.pendingCareer || !notice) return;
    try {
      downloadPending(currentOptions.pendingCareer);
      notice.status.textContent = 'Copy downloaded. Keep that file; you can import it from Hunt preparation.';
      notice.later.textContent = 'Close';
    } catch {
      notice.status.textContent = 'This browser wouldn’t make the copy. Try again before closing the game.';
    }
  });
  rawBackup.addEventListener('click', () => {
    if (!notice) return;
    const state = readCareerState();
    if (state.status !== 'corrupt' || state.raw === null) {
      notice.status.textContent = 'There’s no unreadable career to copy right now.';
      notice.rawBackup.hidden = true;
      return;
    }
    const store = storage();
    if (store) {
      // Retain a copy in the recovery slot when space allows; the download
      // below still works even when storage itself refuses this write.
      try { protectCorruptCareerRaw(store, state.raw); } catch { /* local download still works */ }
    }
    try {
      downloadRawRecovery(state.raw);
      notice.status.textContent = 'Raw backup downloaded (.txt). It’s for repair only and can’t be imported as a normal save.';
      notice.later.textContent = 'Close';
    } catch {
      notice.status.textContent = 'This browser wouldn’t make the raw backup. Try again before closing the game.';
    }
  });
  later.addEventListener('click', () => {
    if (!notice) return;
    notice.root.hidden = true;
    if (hideTimer) clearTimeout(hideTimer);
  });
  document.body.append(root);
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('resize', () => { if (notice && !notice.root.hidden) scheduleNoticePlacement(); });
  }
  return { root, message, detail, status, retry, saveCopy, rawBackup, later };
}

function showSaved(target: Notice, successMessage: string): void {
  noticeRevision++;
  target.root.hidden = false;
  target.root.dataset.state = 'saved';
  target.root.setAttribute('role', 'status');
  target.root.setAttribute('aria-live', 'polite');
  target.message.textContent = successMessage;
  target.detail.textContent = '';
  target.status.textContent = '';
  target.retry.hidden = true; target.saveCopy.hidden = true; target.rawBackup.hidden = true; target.later.hidden = true;
  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = setTimeout(() => { if (notice === target && target.root.dataset.state === 'saved') target.root.hidden = true; }, 5000);
  scheduleNoticePlacement();
}

/** Show or refresh the recovery notice after a failed progression write. */
export function showCareerSaveFailure(options: CareerSaveRecoveryOptions): void {
  currentOptions = options;
  if (!canUseDom()) return;
  notice ??= buildNotice();
  noticeRevision++;
  if (hideTimer) { clearTimeout(hideTimer); hideTimer = undefined; }
  notice.root.hidden = false;
  notice.root.dataset.state = 'error';
  notice.root.setAttribute('role', 'alert');
  notice.root.setAttribute('aria-live', 'assertive');
  notice.message.textContent = options.message;
  const current = readCareerState(storage());
  const rawAvailable = current.status === 'corrupt' && current.raw !== null;
  const baseDetail = options.detail ?? 'It is still here in this window. Try again before closing the game.';
  notice.detail.textContent = rawAvailable
    ? `${baseDetail} The saved career here can’t be read; you can download its damaged data as a raw backup for repair.`
    : baseDetail;
  notice.status.textContent = '';
  notice.retry.hidden = false; notice.retry.disabled = false;
  notice.saveCopy.hidden = !options.pendingCareer || !canUseDom();
  notice.rawBackup.hidden = !rawAvailable;
  notice.later.hidden = false; notice.later.textContent = 'Later';
  scheduleNoticePlacement();
}

/** A later attempt succeeded (from Retry or an automatic retry). */
export function resolveCareerSaveFailure(successMessage = 'Saved. Your field journal is up to date.'): void {
  if (!currentOptions || !notice) return;
  showSaved(notice, successMessage);
}

export type JournalHuntEntry = NonNullable<Career['recentHunts']>[number];
/** Same recorded hunt, ignoring only the optional tailgate print. */
export function sameJournalHunt(a: JournalHuntEntry, b: JournalHuntEntry): boolean {
  const withoutPhoto = (entry: JournalHuntEntry) => {
    const { photo: _photo, ...rest } = entry;
    return JSON.stringify(rest);
  };
  return withoutPhoto(a) === withoutPhoto(b);
}
/** Same hunt work, ignoring print and the assigned hunt number (for a retry
 * that has to slot this hunt after another tab's newer progress). */
export function sameJournalHuntWork(a: JournalHuntEntry, b: JournalHuntEntry): boolean {
  const work = (entry: JournalHuntEntry) => {
    const { photo: _photo, huntNumber: _huntNumber, ...rest } = entry;
    return JSON.stringify(rest);
  };
  return work(a) === work(b);
}

/**
 * Attach the tailgate print only to the hunt this settlement actually wrote.
 * The latest stored career is read first, so a newer hunt from another tab is
 * kept. If this hunt is absent (its settlement failed), differs, or storage is
 * unreadable, nothing is written and an older career can never replace it.
 */
export function saveSettledHuntPhoto(settled: Career, huntNumber: number, print: string, storage?: StorageLike | null): boolean {
  const store = storage === undefined ? storageForPhoto() : storage;
  if (!store) return false;
  const expected = settled.recentHunts?.find(entry => entry.huntNumber === huntNumber);
  if (!expected) return false;
  const state = readCareerState(store);
  if (state.status !== 'ok' || state.raw === null) return false;
  const current = state.career;
  const recorded = current.recentHunts?.find(entry => entry.huntNumber === huntNumber);
  if (!recorded || !sameJournalHunt(recorded, expected)) return false;
  const updated = attachHuntPhoto(current, huntNumber, print);
  if (updated === current) return false;
  return saveCareerResult(updated, store).ok;
}

function storageForPhoto(): StorageLike | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

/** Test-only reset so one simulated document never leaks into another. */
export function resetCareerSaveRecoveryForTest(): void {
  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = undefined; retrying = false; currentOptions = null; noticeRevision++;
  notice?.root.remove();
  notice = null;
}
