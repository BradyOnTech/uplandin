import { protectCorruptCareerRaw, readCareerRecoveries, readCareerState, type CareerRecoveryCopy } from '../game/career';
import { applySaveDetailed, describeCareer, exportSaveResult, isRawRecoveryFileName, isRawRecoveryText, parseSave, RAW_RECOVERY_IMPORT_REFUSAL, rawRecoveryFileName, SAVE_MAX_BYTES, saveFileName, type SaveFile } from '../game/saveFile';
import { downloadRawRecovery } from './careerRecovery';

/** Settings section: export the career and settings to a file, or import
 * one in its place after the player confirms what will be replaced. */

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function storage(): Storage | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

function download(save: SaveFile): void {
  const blob = new Blob([JSON.stringify(save)], { type: 'application/json' });
  const url = URL.createObjectURL(blob), link = node('a');
  link.href = url; link.download = saveFileName();
  document.body.append(link); link.click(); link.remove();
  // Give the browser time to hand the download off before releasing it.
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

const exportedLabel = (iso: string) => {
  const date = iso ? new Date(iso) : null;
  return date && !Number.isNaN(date.getTime()) ? ` from ${date.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}` : '';
};

const recoveryMoment = (savedAt: number | null) => savedAt === null ? 'earlier backup'
  : new Date(savedAt).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function rawRecoveryNote(text: string): HTMLElement {
  return node('p', 'save-recovery-note', text);
}

export function saveTransferSection(): HTMLElement {
  const section = node('section', 'save-transfer'); section.id = 'save-transfer'; section.setAttribute('aria-label', 'Your save');
  section.append(node('p', 'help', 'Your career, kennel, journal and settings live in this browser. Keep a copy, or carry them to another device.'));
  const actions = node('div', 'save-actions');
  const exporter = node('button', 'secondary', 'Export save'); exporter.type = 'button'; exporter.id = 'save-export';
  const importer = node('button', 'secondary', 'Import save…'); importer.type = 'button'; importer.id = 'save-import';
  const file = node('input'); file.type = 'file'; file.accept = '.json,application/json'; file.hidden = true; file.id = 'save-file';
  actions.append(exporter, importer, file);
  const status = node('p', 'save-status'); status.id = 'save-status'; status.setAttribute('role', 'status');
  const confirm = node('div', 'save-confirm'); confirm.id = 'save-confirm'; confirm.hidden = true;
  const recovery = node('div', 'save-recovery'); recovery.id = 'save-recovery'; recovery.hidden = true;
  section.append(actions, status, confirm, recovery);

  const downloadRawCopy = (raw: string, tag: string) => {
    try {
      downloadRawRecovery(raw, new Date(), tag);
      status.textContent = 'Raw backup saved (.txt). For repair only — not a normal save and can’t be imported.';
      return true;
    } catch {
      status.textContent = 'This browser wouldn’t make the raw recovery backup. Try again before clearing site data.';
      return false;
    }
  };

  const refreshRecovery = () => {
    recovery.replaceChildren(); recovery.hidden = true;
    const store = storage();
    const state = readCareerState(store);
    const copies: CareerRecoveryCopy[] = store ? readCareerRecoveries(store) : [];
    const corruptRaw = state.status === 'corrupt' && state.raw !== null ? state.raw : null;
    const older = corruptRaw === null ? copies : copies.filter(copy => copy.raw !== corruptRaw);
    if (corruptRaw === null && older.length === 0) return;
    recovery.hidden = false;

    if (corruptRaw !== null) {
      const now = node('div', 'save-recovery-now'); now.id = 'save-recovery-now';
      now.append(rawRecoveryNote('Can’t read this saved career. Keep its original text as a .txt recovery backup for repair — not a normal save and can’t be imported. Export save stays blocked.'));
      const download = node('button', 'secondary', 'Download damaged data (.txt)'); download.type = 'button'; download.id = 'save-recovery-current';
      download.setAttribute('aria-label', 'Download the unreadable career as a plain-text recovery backup, not an importable save');
      download.addEventListener('click', () => {
        const hadFocus = document.activeElement === download;
        const latest = readCareerState(store);
        if (latest.status !== 'corrupt' || latest.raw === null) {
          status.textContent = 'There’s no unreadable career to copy now.';
          refreshRecovery();
          return;
        }
        if (store) {
          // Retain a recovery slot when possible; downloading the original text
          // still works even when storage is too full to write that copy.
          try { protectCorruptCareerRaw(store, latest.raw); } catch { /* local download still works */ }
        }
        downloadRawCopy(latest.raw, 'original');
        refreshRecovery();
        if (hadFocus) recovery.querySelector<HTMLButtonElement>('#save-recovery-current')?.focus();
      });
      now.append(download);
      recovery.append(now);
    }

    if (older.length > 0) {
      const details = node('details', 'save-recovery-details');
      const summary = node('summary', undefined, `Recovery backups (${older.length})`);
      details.append(summary);
      details.append(rawRecoveryNote('Original unreadable text kept when a career was replaced. For repair only — not a normal save and can’t be imported.'));
      const list = node('div', 'save-recovery-list');
      older.forEach((copy, index) => {
        const item = node('div', 'save-recovery-item');
        item.append(node('span', undefined, `Backup ${index + 1} · ${recoveryMoment(copy.savedAt)} · ${copy.raw.length.toLocaleString()} characters`));
        const download = node('button', 'secondary', 'Download .txt'); download.type = 'button';
        download.id = `save-recovery-download-${index + 1}`;
        download.setAttribute('aria-label', `Download raw recovery backup ${index + 1} as plain text, not an importable save`);
        download.addEventListener('click', () => { downloadRawCopy(copy.raw, `copy-${index + 1}`); });
        item.append(download); list.append(item);
      });
      details.append(list);
      recovery.append(details);
    }
  };
  refreshRecovery();
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', () => refreshRecovery());
  }

  exporter.addEventListener('click', () => {
    const store = storage();
    if (!store) { status.textContent = 'This browser isn’t keeping saves, so there is nothing to export.'; return; }
    const result = exportSaveResult(store);
    if (!result.ok) { status.textContent = result.message; refreshRecovery(); return; }
    download(result.save);
    status.textContent = `Saved ${saveFileName()} · ${describeCareer(result.save.career)}.`;
  });
  importer.addEventListener('click', () => { file.value = ''; file.click(); });
  file.addEventListener('change', async () => {
    const chosen = file.files?.[0];
    confirm.hidden = true; confirm.replaceChildren();
    if (!chosen) return;
    if (chosen.size > SAVE_MAX_BYTES) { status.textContent = 'That file is too large to be an Uplandin save.'; return; }
    let text: string;
    try { text = await chosen.text(); } catch { status.textContent = 'That file couldn’t be read. Nothing was changed.'; return; }
    // A recovery backup is not a save. Refuse it before any confirmation or
    // write so it can never replace a current career, however new.
    if (isRawRecoveryFileName(chosen.name) || isRawRecoveryText(text)) { status.textContent = RAW_RECOVERY_IMPORT_REFUSAL; return; }
    const read = parseSave(text);
    if (!read.ok) { status.textContent = read.message; return; }
    status.textContent = '';
    // Nothing is replaced until the player says so. Corrupt data is described
    // honestly, not mistaken for a new player, and is copied aside first.
    const current = readCareerState(storage());
    const here = current.status === 'ok' ? describeCareer(current.career)
      : current.status === 'corrupt' ? 'the unreadable career saved here'
      : current.status === 'unavailable' ? 'the career saved here, which can’t be read right now'
      : null;
    const question = !here
      ? `Import the save${exportedLabel(read.save.exportedAt)} (${describeCareer(read.save.career)})?`
      : current.status === 'corrupt'
        ? `The career saved in this browser can’t be read. Replace it with the save${exportedLabel(read.save.exportedAt)} (${describeCareer(read.save.career)})? Its raw text is kept in a recovery slot first when the browser allows — download it first if you may want it for repair.`
        : `Replace the career on this device (${here}) with the save${exportedLabel(read.save.exportedAt)} (${describeCareer(read.save.career)})? This can’t be undone; export this one first to keep it.`;
    const replace = node('button', here ? 'secondary' : 'primary', here ? 'Replace' : 'Import'); replace.type = 'button'; replace.id = 'save-replace';
    const keep = node('button', here ? 'primary' : 'secondary', 'Keep this one'); keep.type = 'button'; keep.id = 'save-keep';
    let rollbackFailed = false;
    keep.addEventListener('click', () => {
      confirm.hidden = true; confirm.replaceChildren();
      // After a failed rollback this button is only "Close": keep the warning
      // on screen instead of claiming that nothing changed.
      if (!rollbackFailed) status.textContent = 'Nothing was changed.';
      importer.focus();
    });
    replace.addEventListener('click', () => {
      const store = storage();
      if (!store) { status.textContent = 'This browser isn’t keeping saves right now. Nothing was changed.'; return; }
      const applied = applySaveDetailed(read.save, store);
      if (!applied.ok) {
        status.textContent = applied.message;
        refreshRecovery();
        if (!applied.restored) {
          // A failed rollback may have left partial data; never invite a blind retry.
          rollbackFailed = true;
          replace.disabled = true; keep.textContent = 'Close'; keep.focus();
        } else keep.focus();
        return;
      }
      status.textContent = 'Save imported. Reloading…';
      location.reload();
    });
    const buttons = node('div', 'save-actions'); buttons.append(replace, keep);
    confirm.append(question, buttons); confirm.hidden = false;
    // Keep the safe choice focused whenever there is a current career, even a
    // fresh one, so Enter does not replace it by accident.
    (here ? keep : replace).focus();
  });
  return section;
}
