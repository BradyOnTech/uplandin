import { isOfferedArea } from '../game/areas';
import type { Career, KennelDog } from '../game/career';
import {
  buildDogRecord,
  dogMilestoneLabel,
  type DogFieldRecord,
  type DogRecordDay,
  type DogRecordPlace,
} from '../game/dogRecord';
import { DOG_NAME_MAX_LENGTH, DOG_NAME_MESSAGE } from '../game/dogRename';
import { dateLabel } from '../game/season';
import { smallPrintDownload, type SmallPrintDownload } from './printDownload';
import { fitPages } from './fitPager';
import './fitPager.css';
import './dogRecordView.css';

const MAX_OTHER_DAYS = 2;

export interface DogRecordRenameOutcome {
  ok: boolean;
  /** Clear player-facing failure message shown inline in the edit form. */
  message?: string;
  /** The verified career after a successful save. */
  career?: Career;
}

export interface DogRecordDialogOptions {
  /** Validate and persist an explicit rename. Called only on Save. */
  onRename?: (dogId: string, rawName: string) => DogRecordRenameOutcome;
  /** Called after a verified rename so preparation labels can refresh behind the dialog. */
  onRenamed?: (career: Career) => void;
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, value = '', className = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.textContent = value;
  if (className) el.className = className;
  return el;
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const cap = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

/** A read-only preparation link that keeps this dog selected for the next hunt. */
export function dogGroundHref(dogId: string, areaId: string): string {
  const params = new URLSearchParams({ mode: 'career', step: 'ground', area: areaId, dog: dogId });
  return `./prepare3d.html?${params}`;
}

function canRevisit(record: DogFieldRecord, areaId: string, knownArea = true): boolean {
  return record.working && knownArea && isOfferedArea(areaId);
}

function groupLabel(day: DogRecordDay): string {
  if (day.solo) return 'Solo';
  return day.partner ? `Braced with ${day.partner.name}` : '';
}

function partnerText(record: DogFieldRecord): string {
  if (!record.days.length) return '';
  if (!record.bracemates.length) return record.soloDays > 0 ? 'Hunted solo in the recent journal.' : '';
  const parts = record.bracemates.map((partner) => `${partner.name} on ${partner.days === 1 ? 'one recent day' : `${partner.days} recent days`}`);
  if (parts.length === 1) return `Braced with ${parts[0]}.`;
  if (parts.length === 2) return `Braced with ${parts[0]} and ${parts[1]}.`;
  return `Braced with ${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}.`;
}

function journalWindowText(record: DogFieldRecord): string {
  const scope = record.scope;
  const parts: string[] = [];
  if (scope.journalEntries === 0) parts.push('No career journal days yet; your next hunt starts the journal.');
  else if (scope.matchedEntries === 0) {
    if (scope.ambiguousEntries > 0) {
      parts.push(scope.nameCollision
        ? `Journal days can't be told apart while another kennel dog shares ${record.name}'s name and breed.`
        : `Some journal days can't be told apart for ${record.name}, so they're left out.`);
    } else parts.push(`None of the latest ${scope.journalEntries} career hunts in your journal mention ${record.name}.`);
  } else if (scope.matchedEntries === scope.journalEntries) {
    parts.push(`From the latest ${scope.journalEntries} career ${scope.journalEntries === 1 ? 'hunt' : 'hunts'} in your journal.`);
  } else {
    parts.push(`${scope.matchedEntries} of the latest ${scope.journalEntries} career hunts in your journal include ${record.name}.`);
  }
  if (scope.formerName) parts.push(`Days written as ${scope.formerName} are included too.`);
  if (scope.omittedOlderHunts > 0) {
    const older = `${plural(scope.omittedOlderHunts, 'older hunt')} ${scope.omittedOlderHunts === 1 ? 'is' : 'are'}`;
    parts.push(scope.journalEntries === 0
      ? `The journal starts with your next hunt; ${older} not counted for ${record.name}.`
      : `The journal keeps the latest ${scope.journalEntries}, so ${older} not counted for ${record.name}.`);
  }
  if (scope.matchedEntries > 0 && scope.ambiguousEntries > 0) {
    parts.push(scope.nameCollision
      ? 'Days that could belong to another dog with the same name and breed are left out.'
      : 'Some journal days are left out because they can\'t be tied to one dog.');
  }
  return parts.join(' ');
}

function totalsBlock(record: DogFieldRecord): HTMLElement {
  const wrap = node('div', '', 'dog-record-totals-wrap');
  if (record.lifetime) {
    const totals = node('dl', '', 'dog-record-totals');
    totals.setAttribute('aria-label', `${record.name}'s own hunt record`);
    for (const [label, value] of [['Hunts', record.lifetime.hunts], [record.flusher ? 'Flushes' : 'Points', record.lifetime.points], ['Retrieves', record.lifetime.retrieves]] as const) {
      const cell = node('div');
      cell.append(node('dt', label), node('dd', String(value)));
      totals.append(cell);
    }
    wrap.append(totals, node('p', `Only ${record.name}'s own hunts, ${record.flusher ? 'flushes' : 'points'} and retrieves are counted; training and hunter totals stay separate.`, 'dog-record-totals-note'));
  } else if (record.scope.lifetimeNote === 'empty') {
    wrap.append(node('p', `No hunts counted for ${record.name} yet — the totals begin with the first recorded hunt.`, 'dog-record-totals-empty'));
  } else {
    wrap.append(node('p', `Earlier hunts came before ${record.name}'s record began, so they aren't counted here.`, 'dog-record-totals-empty'));
  }
  return wrap;
}

function trainingText(record: DogFieldRecord): string {
  if (!record.training) return 'Training: no credited career sessions yet.';
  return `Training: ${plural(record.training.sessions, 'credited session')} in ${dateLabel({ season: record.training.season, week: record.training.week })}.`;
}

function timelineEvent(when: string, title: string, detail = '', className = ''): HTMLLIElement {
  const item = node('li', '', `dog-record-event${className ? ` ${className}` : ''}`);
  item.append(node('span', when, 'dog-record-when'));
  const body = node('div', '', 'dog-record-event-body');
  body.append(node('strong', title));
  if (detail) body.append(node('span', detail, 'dog-record-event-detail'));
  item.append(body);
  return item;
}

function summarySection(record: DogFieldRecord): HTMLElement {
  const section = node('section', '', 'dog-record dog-record-summary');
  section.dataset.dogRecord = 'summary';
  section.dataset.dogId = record.dogId;
  section.setAttribute('aria-label', `${record.name}'s field record`);
  section.append(totalsBlock(record));

  const timeline = node('ol', '', 'dog-record-timeline');
  timeline.append(timelineEvent(`Season ${record.enteredSeason}`, 'Joined the kennel'));
  if (record.firstPoint) {
    const first = record.firstPoint;
    const withPartner = first.day?.partner ? ` · with ${first.day.partner.name}` : '';
    timeline.append(timelineEvent(
      first.dateLabel ?? `Season ${first.season}`,
      'First point',
      `${first.areaName} · Hunt ${first.huntNumber}${withPartner}`,
      'is-first',
    ));
  } else if (record.firstPointState === 'ahead') {
    timeline.append(timelineEvent('Ahead', 'First point', 'Still ahead. The first documented point will be kept here.', 'is-ahead'));
  } else if (record.firstPointState !== 'none') {
    timeline.append(timelineEvent('Earlier', 'First point', 'Came before this kennel record began.', 'is-earlier'));
  }
  if (record.status === 'retired' && record.retiredSeason !== null) {
    timeline.append(timelineEvent(`Season ${record.retiredSeason}`, 'Retired to the porch',
      `${plural(record.retiredSeasons ?? 1, 'season')} afield, remembered here.`, 'is-last'));
  } else if (record.status === 'last-season' && record.lastSeason !== null) {
    timeline.append(timelineEvent(`Season ${record.lastSeason}`, 'Named last season',
      `${record.name} retires to the porch when this season ends.`, 'is-last'));
  }
  section.append(timeline);

  if (record.places.length) {
    const places = node('div', '', 'dog-record-places');
    places.append(node('h4', 'Grounds to remember'));
    const list = node('ul', '', 'dog-record-place-list');
    for (const place of record.places) list.append(placeItem(record, place));
    places.append(list);
    section.append(places);
  }

  const notes = node('div', '', 'dog-record-notes');
  const partners = partnerText(record);
  if (partners) notes.append(node('p', partners, 'dog-record-partners'));
  notes.append(node('p', trainingText(record), 'dog-record-training'));
  if (!record.working) notes.append(node('p', 'Retired dogs stay on the porch; the ground stays in the record.', 'dog-record-porch-note'));
  notes.append(node('p', journalWindowText(record), 'dog-record-scope'));
  section.append(notes);
  return section;
}

function placeItem(record: DogFieldRecord, place: DogRecordPlace): HTMLLIElement {
  const item = node('li');
  const detail = [
    place.firstPoint ? 'First point' : null,
    place.recentDays > 0 ? `${plural(place.recentDays, 'recent day')}` : null,
  ].filter(Boolean).join(' · ');
  const content = () => {
    const copy = node('span', '', 'dog-record-place-copy');
    copy.append(node('strong', place.areaName), node('small', detail));
    return copy;
  };
  if (canRevisit(record, place.areaId, place.knownArea)) {
    const link = node('a', '', 'dog-record-place');
    link.href = dogGroundHref(record.dogId, place.areaId);
    link.setAttribute('aria-label', `Plan a return to ${place.areaName} with ${record.name}`);
    link.append(content(), node('span', '→', 'dog-record-place-arrow'));
    item.append(link);
  } else {
    const quiet = node('span', '', 'dog-record-place is-quiet');
    quiet.append(content());
    item.append(quiet);
  }
  return item;
}

function dayPrint(record: DogFieldRecord, day: DogRecordDay, used: Set<string>): SmallPrintDownload | null {
  const download = smallPrintDownload(day.photo, { dogName: record.name, areaId: day.areaId, huntNumber: day.huntNumber });
  if (!download || used.has(download.href)) return null;
  used.add(download.href);
  return download;
}

function printAlt(record: DogFieldRecord, day: DogRecordDay): string {
  return `Small tailgate print from ${record.name}'s ${day.areaName} outing, ${day.dateLabel}, hunt ${day.huntNumber}`;
}

function printFigure(record: DogFieldRecord, day: DogRecordDay, download: SmallPrintDownload,
  className: string, imageClass: string, label: string): HTMLElement {
  const figure = node('figure', '', className);
  const image = node('img', '', imageClass);
  image.src = download.href;
  image.alt = printAlt(record, day);
  image.loading = 'lazy';
  image.decoding = 'async';
  const caption = node('figcaption', '', 'dog-record-print-caption');
  caption.append(node('span', label, 'dog-record-print-label'));
  const save = node('a', 'Save print', 'dog-record-print-save');
  save.href = download.href;
  save.download = download.fileName;
  save.setAttribute('aria-label', `Save small tailgate print from ${day.areaName}, hunt ${day.huntNumber}`);
  caption.append(save);
  figure.append(image, caption);
  return figure;
}

function memoryCard(record: DogFieldRecord, day: DogRecordDay, usedPrints: Set<string>): HTMLElement {
  const download = dayPrint(record, day, usedPrints);
  const card = node('article', '', download ? 'dog-record-memory has-print' : 'dog-record-memory');
  const copy = node('div', '', 'dog-record-memory-copy');
  const isFirst = record.firstPoint?.huntNumber === day.huntNumber && record.firstPoint.areaId === day.areaId;
  const kicker = isFirst ? `First point · ${day.areaName}`
    : day.milestone ? `${cap(dogMilestoneLabel(day.milestone))} · ${day.areaName}`
      : `From the field journal · ${day.areaName}`;
  copy.append(node('p', kicker, 'dog-record-memory-kicker'));
  copy.append(node('h4', day.areaName));
  copy.append(node('p', `${day.dateLabel} · Hunt ${day.huntNumber}`, 'dog-record-memory-date'));
  if (day.story) {
    copy.append(node('blockquote', `“${day.story}”`, 'dog-record-memory-story'));
    if (day.note) copy.append(node('p', `After the hunt: ${day.note}`, 'dog-record-memory-note'));
  } else if (day.note) {
    copy.append(node('blockquote', `“${day.note}”`, 'dog-record-memory-story'));
  }
  card.append(copy);
  if (download) card.append(printFigure(record, day, download, 'dog-record-print', 'dog-record-print-image', 'Small tailgate print'));
  const foot = node('div', '', 'dog-record-memory-foot');
  foot.append(node('span', groupLabel(day), 'dog-record-memory-meta'));
  if (canRevisit(record, day.areaId, day.knownArea)) {
    const link = node('a', '', 'dog-record-revisit');
    link.href = dogGroundHref(record.dogId, day.areaId);
    link.setAttribute('aria-label', `Revisit ${day.areaName} with ${record.name}`);
    link.textContent = `Revisit ${day.areaName} with ${record.name} →`;
    foot.append(link);
  }
  card.append(foot);
  return card;
}

function dayItem(record: DogFieldRecord, day: DogRecordDay, usedPrints: Set<string>): HTMLLIElement {
  const download = dayPrint(record, day, usedPrints);
  const item = node('li', '', download ? 'dog-record-day has-print' : 'dog-record-day');
  const copy = node('div', '', 'dog-record-day-copy');
  const head = node('div', '', 'dog-record-day-head');
  head.append(node('strong', day.areaName), node('span', `${day.dateLabel} · Hunt ${day.huntNumber}`));
  if (day.milestone && !(record.firstPoint?.huntNumber === day.huntNumber && record.firstPoint.areaId === day.areaId)) {
    head.append(node('span', cap(dogMilestoneLabel(day.milestone)), 'dog-record-day-tag'));
  }
  copy.append(head);
  const line = day.note || day.story;
  if (line) copy.append(node('p', line, 'dog-record-day-note'));
  const meta = groupLabel(day);
  if (meta) copy.append(node('span', meta, 'dog-record-day-meta'));
  item.append(copy);
  if (download) item.append(printFigure(record, day, download, 'dog-record-day-print', 'dog-record-thumb-image', 'Small print'));
  return item;
}

function daysSection(record: DogFieldRecord): HTMLElement | null {
  if (!record.days.length) return null;
  const section = node('section', '', 'dog-record dog-record-days');
  section.dataset.dogRecord = 'days';
  section.dataset.dogId = record.dogId;
  section.setAttribute('aria-label', `${record.name}'s days afield`);
  const head = node('header', '', 'dog-record-head');
  const title = node('div');
  title.append(node('p', 'Days afield', 'eyebrow'), node('h3', `Field notes with ${record.name}`));
  const count = node('span', plural(record.days.length, 'journal day'), 'tag dog-record-count');
  head.append(title, count);
  section.append(head);
  const usedPrints = new Set<string>();
  if (record.memory) section.append(memoryCard(record, record.memory, usedPrints));
  const others = record.days.filter((day) => day !== record.memory);
  const shown = others.slice(0, MAX_OTHER_DAYS);
  if (shown.length) {
    const list = node('ol', '', 'dog-record-day-list');
    for (const day of shown) list.append(dayItem(record, day, usedPrints));
    section.append(list);
  }
  const more = record.days.length - 1 - shown.length;
  if (more > 0) section.append(node('p', `${plural(more, 'more day')} in the Field journal.`, 'dog-record-more'));
  return section;
}

/** Sections are top-level children for the preparation pager: one life page, one field-notes page. */
export function renderDogRecordSections(career: Career, dogOrId: KennelDog | string): HTMLElement[] {
  const record = buildDogRecord(career, dogOrId);
  const sections = [summarySection(record)];
  const days = daysSection(record);
  if (days) sections.push(days);
  return sections;
}

function entryDetail(record: DogFieldRecord): string {
  if (record.firstPoint) {
    const where = record.firstPoint.dateLabel ?? `season ${record.firstPoint.season}`;
    return `First point at ${record.firstPoint.areaName} · ${where}`
      + (record.days.length ? ` · ${plural(record.days.length, 'recent day')} in the field journal` : '');
  }
  if (record.firstPointState === 'ahead') return 'First point still ahead. The next walk starts the record.';
  if (record.firstPointState === 'none') return 'Flushes, retrieves and days afield are kept here.';
  return 'Earlier hunts came before this record; new days afield will be kept here.';
}

/** A compact action in the dog's Kennel panel that opens the full field record. */
export function renderDogRecordEntry(career: Career, dogOrId: KennelDog | string,
  options: DogRecordDialogOptions = {}): HTMLButtonElement {
  const record = buildDogRecord(career, dogOrId);
  const open = node('button', '', 'dog-record-open');
  open.type = 'button';
  open.id = 'prep-dog-record-open';
  open.title = entryDetail(record);
  open.setAttribute('aria-label', `Open ${record.name}'s field record`);
  const arrow = node('span', '→', 'dog-record-open-arrow');
  arrow.setAttribute('aria-hidden', 'true');
  open.append(node('span', 'Field record', 'dog-record-open-title'), arrow);
  open.addEventListener('click', () => openDogRecordDialog(career, record.dogId, open, options));
  return open;
}

/**
 * The field record dialog. Working dogs with an onRename callback get a
 * compact Rename action beside breed/role with an inline Save/Cancel form;
 * retired or history-only records stay read-only.
 */
export function openDogRecordDialog(career: Career, dogId: string, opener?: HTMLElement,
  options: DogRecordDialogOptions = {}): void {
  if (document.getElementById('dog-record-dialog')) return;
  if (!career.kennel.some((candidate) => candidate.id === dogId)) return;
  let currentCareer = career;
  let record = buildDogRecord(currentCareer, dogId);
  let fit: ReturnType<typeof fitPages> | null = null;
  let editing = false;
  let recentlyCanceledEdit = false;
  let cancelResetTimer: ReturnType<typeof setTimeout> | undefined;

  const dialog = node('dialog', '', 'dog-record-dialog');
  dialog.id = 'dog-record-dialog';
  dialog.setAttribute('aria-labelledby', 'dog-record-dialog-title');
  const header = node('header');
  const top = node('div', '', 'dog-record-dialog-top');
  const title = node('div', '', 'dog-record-dialog-title');
  const heading = node('h2', `${record.name}'s field record`);
  heading.id = 'dog-record-dialog-title';
  const metaRow = node('div', '', 'dog-record-dialog-meta-row');
  const meta = node('p', `${record.breedName} · ${record.statusLabel}`, 'dog-record-dialog-meta');
  metaRow.append(meta);
  const status = node('p', '', 'dog-record-rename-status');
  status.id = 'dog-record-rename-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.hidden = true;
  title.append(heading, metaRow, status);
  const close = node('button', 'Close', 'secondary dog-record-dialog-close');
  close.type = 'button'; close.id = 'dog-record-dialog-close';
  close.addEventListener('click', () => dialog.close());
  top.append(title, close);
  header.append(top);

  const canRename = record.working && typeof options.onRename === 'function';
  let renameButton: HTMLButtonElement | null = null;
  let form: HTMLFormElement | null = null;
  let input: HTMLInputElement | null = null;
  let message: HTMLParagraphElement | null = null;
  let cancel: HTMLButtonElement | null = null;

  if (canRename) {
    renameButton = node('button', 'Rename', 'secondary dog-record-rename-open');
    renameButton.type = 'button';
    renameButton.id = 'dog-record-rename-open';
    metaRow.append(renameButton);

    form = node('form', '', 'dog-record-rename');
    form.id = 'dog-record-rename-form';
    form.hidden = true;
    form.noValidate = true;
    form.setAttribute('aria-label', `Rename ${record.name}`);
    const label = node('label', 'New name', 'dog-record-rename-label');
    label.htmlFor = 'dog-record-rename-input';
    input = node('input');
    input.id = 'dog-record-rename-input';
    input.name = 'dog-name';
    input.type = 'text';
    input.autocomplete = 'off';
    input.placeholder = 'e.g. Sage';
    input.required = true;
    input.setAttribute('aria-describedby', 'dog-record-rename-message');
    const row = node('div', '', 'dog-record-rename-row');
    const actions = node('div', '', 'dog-record-rename-actions');
    const saveButton = node('button', 'Save', 'primary dog-record-rename-save');
    saveButton.type = 'submit';
    cancel = node('button', 'Cancel', 'secondary dog-record-rename-cancel');
    cancel.type = 'button';
    actions.append(saveButton, cancel);
    row.append(input, actions);
    message = node('p', '', 'dog-record-rename-message');
    message.id = 'dog-record-rename-message';
    message.setAttribute('role', 'alert');
    message.hidden = true;
    form.append(label, row, message);
    header.append(form);
  }

  const body = node('div', '', 'dog-record-dialog-body');
  body.tabIndex = 0; body.setAttribute('role', 'region'); body.setAttribute('aria-label', `${record.name}'s field record`);
  for (const section of renderDogRecordSections(currentCareer, dogId)) body.append(section);
  const pager = node('div', '', 'dog-record-dialog-pager');
  dialog.append(header, body, pager);

  const pagerOptions = () => ({
    nav: pager, key: `dog-record:${dogId}`,
    pageLabel: (_page: number, sections: readonly HTMLElement[]) => sections.some((section) => section.dataset.dogRecord === 'summary') ? 'Record summary'
      : sections.some((section) => section.dataset.dogRecord === 'days') ? 'Days afield' : 'Field record',
    nextLabel: () => 'Next page',
  });
  const configurePager = () => {
    const next = pager.querySelector<HTMLButtonElement>('.fit-next');
    if (next) next.setAttribute('aria-label', 'Next page');
    const back = pager.querySelector<HTMLButtonElement>('.fit-back');
    if (back) { back.textContent = '‹ Previous'; back.setAttribute('aria-label', 'Previous page'); }
  };
  const refreshRecord = (nextCareer: Career) => {
    currentCareer = nextCareer;
    record = buildDogRecord(currentCareer, dogId);
    heading.textContent = `${record.name}'s field record`;
    meta.textContent = `${record.breedName} · ${record.statusLabel}`;
    body.setAttribute('aria-label', `${record.name}'s field record`);
    if (form) form.setAttribute('aria-label', `Rename ${record.name}`);
    fit?.dispose(); fit = null;
    body.replaceChildren(...renderDogRecordSections(currentCareer, dogId));
    fit = fitPages(body, pagerOptions());
    configurePager();
    fit.refresh();
  };
  const setRenameMessage = (text: string) => {
    if (!message || !input) return;
    message.textContent = text;
    message.hidden = !text;
    if (text) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  };
  const startEditing = () => {
    if (!form || !input || !renameButton) return;
    editing = true;
    renameButton.hidden = true;
    status.hidden = true; status.textContent = '';
    input.value = record.name;
    if (message) { message.textContent = ''; message.hidden = true; }
    input.removeAttribute('aria-invalid');
    form.hidden = false;
    fit?.refresh();
    input.focus({ preventScroll: true });
    input.select();
  };
  const stopEditing = (focusRename: boolean) => {
    editing = false;
    if (form) form.hidden = true;
    if (message) { message.textContent = ''; message.hidden = true; }
    if (input) input.removeAttribute('aria-invalid');
    if (renameButton) {
      renameButton.hidden = false;
      if (focusRename) renameButton.focus({ preventScroll: true });
    }
    fit?.refresh();
  };
  const cancelEdit = () => {
    stopEditing(true);
    // The same Escape keydown must not also close the dialog via the native cancel event.
    recentlyCanceledEdit = true;
    if (cancelResetTimer) clearTimeout(cancelResetTimer);
    cancelResetTimer = setTimeout(() => { recentlyCanceledEdit = false; }, 0);
  };

  if (canRename && renameButton && form && input && cancel) {
    renameButton.addEventListener('click', startEditing);
    input.addEventListener('input', () => {
      if (message && !message.hidden) setRenameMessage('');
      // No native maxlength: long typing/paste stays visible and gets a clear
      // inline error instead of being silently cut down to 120 characters.
      if (input && input.value.trim().length > DOG_NAME_MAX_LENGTH) setRenameMessage(DOG_NAME_MESSAGE);
    });
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      if (!editing) return;
      event.preventDefault();
      event.stopPropagation();
      cancelEdit();
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (!options.onRename || !input || !renameButton) return;
      let outcome: DogRecordRenameOutcome;
      try {
        outcome = options.onRename(dogId, input.value);
      } catch {
        outcome = { ok: false, message: 'That name didn’t save. Try again.' };
      }
      if (!outcome.ok) {
        setRenameMessage(outcome.message?.trim() || 'That name didn’t save. Try again.');
        input.focus({ preventScroll: true });
        fit?.refresh();
        return;
      }
      const previousName = record.name;
      const nextCareer = outcome.career ?? currentCareer;
      stopEditing(false);
      refreshRecord(nextCareer);
      status.textContent = record.name !== previousName ? `Renamed to ${record.name}.` : 'Name unchanged.';
      status.hidden = false;
      options.onRenamed?.(currentCareer);
      renameButton.focus({ preventScroll: true });
      fit?.refresh();
    });
    cancel.addEventListener('click', () => stopEditing(true));
  }

  dialog.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.isComposing) return;
    if (!editing) return;
    event.preventDefault();
    event.stopPropagation();
    cancelEdit();
  });
  dialog.addEventListener('cancel', (event) => {
    if (editing || recentlyCanceledEdit) {
      event.preventDefault();
      if (editing) cancelEdit();
    }
  });
  dialog.addEventListener('close', () => {
    if (cancelResetTimer) clearTimeout(cancelResetTimer);
    fit?.dispose(); fit = null; dialog.remove();
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    else {
      const fallback = document.getElementById('prep-dog-record-open') ?? document.getElementById('prep-view-dog');
      fallback?.focus({ preventScroll: true });
    }
  }, { once: true });

  document.body.append(dialog);
  dialog.showModal();
  fit = fitPages(body, pagerOptions());
  configurePager();
  close.focus({ preventScroll: true });
  fit.refresh();
}
