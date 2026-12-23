import { fitPages } from './fitPager';
import './fitPager.css';
import { activeDog, awaitsFirstPoint, type Career } from '../game/career';
import { formatHuntJournalEntry, readHuntJournal } from '../game/huntJournal';
import { smallPrintDownload } from './printDownload';

function text<K extends keyof HTMLElementTagNameMap>(tag: K, value: string, className?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag); node.textContent = value;
  if (className) node.className = className;
  return node;
}

/** Player-facing count lines for the journal header and overview. */
export function journalSummaryText(careerHunts: number, entryCount: number): string {
  return `${careerHunts} career hunt${careerHunts === 1 ? '' : 's'} · ${entryCount} recent ${entryCount === 1 ? 'entry' : 'entries'}`;
}

export function journalOverviewLabel(entryCount: number): string {
  if (entryCount === 0) return 'No recorded hunts yet';
  if (entryCount === 1) return 'From this recorded hunt';
  return `Across these ${entryCount} recorded hunts`;
}

/** A field-book margin note: the day's next step, or the next milestone on an
 * older record that predates stored notes. */
function nextOutingNote(label: string, body: string, milestone = false): HTMLElement {
  const note = document.createElement('p');
  note.className = milestone ? 'hunt-journal-next hunt-journal-next-milestone' : 'hunt-journal-next';
  const tag = text('span', label, 'hunt-journal-next-label');
  const copy = text('span', body, 'hunt-journal-next-text');
  note.append(tag, copy);
  return note;
}

/** Read-only career history. Native modal focus keeps the already-paused
 * field behind it; closing never resumes or settles the current hunt. */
export function openHuntJournal(career: Career, opener?: HTMLElement): void {
  if (document.getElementById('hunt-journal')) return;
  const entries = readHuntJournal(career);
  const dog = activeDog(career);
  const firstPointAhead = dog && awaitsFirstPoint(dog) ? `${dog.name}'s first point is still ahead.` : null;
  const dialog = document.createElement('dialog'); dialog.id = 'hunt-journal';
  dialog.setAttribute('aria-labelledby', 'hunt-journal-title');
  const header = document.createElement('header'); header.className = 'hunt-journal-header';
  const title = document.createElement('div');
  title.append(text('p', 'UPLANDIN / RECORDS FROM THE FIELD', 'eyebrow'));
  const heading = text('h2', 'Field journal'); heading.id = 'hunt-journal-title'; title.append(heading);
  const summary = text('p', journalSummaryText(career.hunts, entries.length), 'hunt-journal-intro');
  summary.id = 'hunt-journal-summary'; title.append(summary);
  dialog.setAttribute('aria-describedby', summary.id);
  const close = text('button', 'Close'); close.type = 'button'; close.id = 'hunt-journal-close';
  close.addEventListener('click', () => dialog.close()); header.append(title, close);
  if (entries.length) {
    const overview = document.createElement('section'); overview.className = 'hunt-journal-overview';
    const overviewTitle = text('p', journalOverviewLabel(entries.length), 'hunt-journal-overview-label');
    overviewTitle.id = 'hunt-journal-overview-title'; overview.setAttribute('aria-labelledby', overviewTitle.id);
    const totals = document.createElement('dl');
    const retrieved = entries.reduce((sum, entry) => sum + entry.retrieved, 0);
    const points = entries.reduce((sum, entry) => sum + entry.pointFlushes, 0);
    const grounds = new Set(entries.map((entry) => entry.areaId)).size;
    for (const [label, value] of [['Birds retrieved', retrieved], ['Point flushes', points], ['Grounds visited', grounds]] as const) {
      const pair = document.createElement('div'); pair.append(text('dt', label), text('dd', String(value))); totals.append(pair);
    }
    overview.append(overviewTitle, totals); header.append(overview);
  }
  const content = document.createElement('div'); content.className = 'hunt-journal-content';
  content.tabIndex = 0; content.setAttribute('role', 'region'); content.setAttribute('aria-label', 'Recent hunt entries');
  if (entries.length) {
    const list = document.createElement('ol'); list.className = 'hunt-journal-list';
    for (const [index, entry] of entries.entries()) {
      const notes = formatHuntJournalEntry(entry);
      const item = document.createElement('li');
      const number = text('span', String(entry.huntNumber).padStart(2, '0'), 'hunt-journal-number');
      number.setAttribute('aria-label', `Hunt ${entry.huntNumber}`);
      const identity = document.createElement('div'); identity.className = 'hunt-journal-identity';
      const date = text('p', notes.dateLabel, 'hunt-journal-date');
      if (index === 0) { date.prepend(text('span', 'Latest', 'hunt-journal-latest')); item.className = 'latest-entry'; }
      identity.append(date, text('h3', notes.areaName), text('p', notes.dogsLabel, 'hunt-journal-dogs'));
      if (notes.story) identity.append(text('p', notes.story, 'hunt-journal-story'));
      if (notes.next) identity.append(nextOutingNote(index === 0 ? 'Next outing' : 'Next time', notes.next));
      else if (index === 0 && firstPointAhead) identity.append(nextOutingNote('Next milestone', firstPointAhead, true));
      if (entry.photo) {
        // The day's saved small print, kept with the newest entries.
        const print = smallPrintDownload(entry.photo, { areaId: entry.areaId, huntNumber: entry.huntNumber });
        if (print) {
          const figure = document.createElement('figure'); figure.className = 'hunt-journal-print';
          const image = document.createElement('img'); image.className = 'hunt-journal-photo';
          image.src = print.href; image.alt = `Small tailgate print from hunt ${entry.huntNumber} at ${notes.areaName}`;
          image.loading = 'lazy'; image.decoding = 'async';
          const save = document.createElement('a'); save.className = 'hunt-journal-save';
          save.href = print.href; save.download = print.fileName; save.textContent = 'Save print';
          save.setAttribute('aria-label', `Save small tailgate print from hunt ${entry.huntNumber}`);
          figure.append(image, save); identity.append(figure);
        }
      }
      const results = document.createElement('div'); results.className = 'hunt-journal-results';
      const outcomes = document.createElement('dl'); outcomes.className = 'hunt-journal-outcomes';
      for (const [label, value] of [['Retrieved', entry.retrieved], ['Downed', entry.downed], ['Escaped', entry.escaped], ['Point flushes', entry.pointFlushes]] as const) {
        const pair = document.createElement('div'); pair.append(text('dt', label), text('dd', String(value))); outcomes.append(pair);
      }
      results.append(outcomes);
      const detail = [`+${entry.hunterXp} hunter XP`];
      if (entry.doubles) detail.push(`${entry.doubles} double${entry.doubles === 1 ? '' : 's'}`);
      if (entry.henDowns) detail.push(`${entry.henDowns} protected hen${entry.henDowns === 1 ? '' : 's'} downed`);
      if (notes.bagLabel) detail.push(notes.bagLabel);
      if (entry.overLimit) detail.push(`${entry.overLimit} over the limit`);
      results.append(text('p', detail.join(' · '), 'hunt-journal-detail'));
      item.append(number, identity, results);
      list.append(item);
    }
    content.append(list);
  } else {
    const empty = document.createElement('div'); empty.className = 'hunt-journal-empty';
    const mark = document.createElement('div'); mark.className = 'hunt-journal-empty-mark'; mark.setAttribute('aria-hidden', 'true');
    mark.append(text('span', 'I'), text('span', 'FIELD NOTES'));
    empty.append(mark, text('p', 'THE FIRST PAGE', 'hunt-journal-empty-kicker'), text('h3', 'A season worth remembering'), text('p', career.hunts > 0
      ? 'Your earlier hunts are included in your career totals. Detailed entries begin with your next career hunt.'
      : 'The ground you covered. The dogs beside you. The birds brought home. Complete a Career hunt and your first entry will appear here.'),
    text('p', 'Quick Hunts leave your career unchanged.', 'hunt-journal-empty-note'));
    content.append(empty);
  }
  const footer = document.createElement('footer'); footer.className = 'hunt-journal-footer';
  // The journal turns its pages; it never scrolls.
  const pager = document.createElement('div'); pager.className = 'hunt-journal-pager';
  footer.append(text('span', 'Your latest 30 career hunts · saved on this device'), pager, text('span', 'UPLANDIN', 'hunt-journal-imprint'));
  dialog.append(header, content, footer);
  const list = content.querySelector<HTMLElement>('.hunt-journal-list');
  const fit = list ? fitPages(list, { nav: pager, key: 'hunt-journal' }) : null;
  dialog.addEventListener('close', () => { fit?.dispose(); dialog.remove(); if (opener?.isConnected) opener.focus({ preventScroll: true }); }, { once: true });
  document.body.append(dialog); dialog.showModal(); close.focus({ preventScroll: true });
  fit?.refresh();
}
