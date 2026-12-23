import { renderTailgatePhoto } from './tailgatePhotoView';

/** The field-report spread: the day's print, place and bag in the ledger
 * column; numbers, observed field note and dog work beside it. Career progress
 * stays outside the core so it can page on its own without splitting the day. */
export interface FieldReportLayout {
  core: HTMLElement;
  ledger: HTMLElement;
  reading: HTMLElement;
  career: HTMLElement | null;
}

function block(tag: 'div' | 'section', className: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  return node;
}

/**
 * Re-home the nodes produced by renderFieldNotes into the report spread.
 * Nodes this layout does not know yet stay in the reading column in their
 * original order, so field-notes additions are never dropped or duplicated.
 */
export function organizeFieldReport(buffer: HTMLElement): FieldReportLayout {
  const nodes = Array.from(buffer.children) as HTMLElement[];
  const taken = new Set<HTMLElement>();
  const pick = (className: string): HTMLElement | null => {
    const node = nodes.find(candidate => !taken.has(candidate) && candidate.classList.contains(className));
    if (node) taken.add(node);
    return node ?? null;
  };
  const ledgerNodes = [
    pick('field-notes-location'), pick('field-notes-bag'), pick('field-notes-note'),
  ].filter((node): node is HTMLElement => node !== null);
  const stats = pick('field-notes-stats');
  const story = pick('field-notes-story');
  const dogs = pick('field-dog-report');
  const careerNotes = pick('field-notes-career');
  // Keep the day's numbers, the observed note and the dog's work in that order;
  // any future field-notes element follows, preserved verbatim.
  const readingNodes = [stats, story, dogs, ...nodes.filter(node => !taken.has(node))]
    .filter((node): node is HTMLElement => node !== null);

  const ledger = block('div', 'field-notes-ledger');
  ledger.append(...ledgerNodes);
  const reading = block('div', 'field-notes-reading');
  reading.append(...readingNodes);
  const core = block('div', 'field-notes-core');
  core.append(ledger, reading);

  let career: HTMLElement | null = null;
  if (careerNotes) {
    // A plain page leaf: the career section inside keeps its own region label.
    // The tabindex lets paging from the numbers move keyboard focus onto it.
    career = block('div', 'field-notes-career-page');
    careerNotes.setAttribute('tabindex', '0');
    career.append(careerNotes);
  }
  return { core, ledger, reading, career };
}

/** Insert the staged tailgate print at the head of the ledger column. */
export function addTailgatePrint(layout: FieldReportLayout, full: string, fileName: string): boolean {
  if (layout.ledger.querySelector('.tailgate-photo')) return false;
  renderTailgatePhoto(layout.ledger, full, fileName);
  const added = !!layout.ledger.querySelector('.tailgate-photo');
  if (added) layout.ledger.classList.add('has-print');
  return added;
}
