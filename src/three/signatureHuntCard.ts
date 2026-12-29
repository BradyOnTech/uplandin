import './signatureHuntCard.css';
import type { StorageLike } from '../game/career';
import { build3DHuntHref } from '../game/gameplayMode';
import {
  SIGNATURE_HUNT_BLEMISH_LABELS,
  SIGNATURE_HUNT_IDS,
  signatureHuntSummary,
  type SignatureHuntBlemish,
  type SignatureHuntId,
  type SignatureHuntSummary,
  type SignatureHuntVerdict,
} from '../game/signatureHunt';
import {
  formatSignatureHuntStampTime,
  readSignatureHuntStamps,
  retrySignatureHuntStamp,
  settleSignatureHuntCard,
  signatureHuntStamp,
  type SignatureHuntSettlement,
  type SignatureHuntStamp,
} from '../game/signatureHuntStamp';
import type { HuntState } from '../game/state';

/** Small DOM layer for the optional Home Place card. No simulation writes. */

type Attrs = Record<string, string | boolean | undefined>;

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '', attrs: Attrs = {}): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  for (const [key, value] of Object.entries(attrs)) {
    if (value === true) element.setAttribute(key, '');
    else if (typeof value === 'string') element.setAttribute(key, value);
  }
  return element;
}

function browserStorage(): StorageLike | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

function storageFrom(value: StorageLike | null | undefined): StorageLike | null {
  return value === undefined ? browserStorage() : value;
}

const cap = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

function breedShort(summary: SignatureHuntSummary): string {
  if (summary.breedId === 'gsp') return 'GSP';
  if (summary.breedId === 'english-setter') return 'English Setter';
  if (summary.breedId === 'griffon') return 'Griffon';
  if (summary.breedId === 'english-cocker') return 'Cocker';
  if (summary.breedId === 'american-brittany') return 'Brittany';
  return summary.breedName;
}

function gunShort(summary: SignatureHuntSummary): string {
  if (summary.gunId === 'remington-870') return '870 pump';
  if (summary.gunId === 'semi-auto') return 'Auto-5';
  if (summary.gunId === 'over-under') return '686 Over/Under';
  if (summary.gunId === 'side-by-side') return 'Venus SxS';
  return summary.gunName;
}

function cardHref(id: SignatureHuntId): string {
  return build3DHuntHref({ kind: 'quick', card: id });
}

function stampLine(stamp: SignatureHuntStamp): string {
  const runs = `${stamp.cleanLimits} clean ${stamp.cleanLimits === 1 ? 'limit' : 'limits'}`;
  return `Best clean ${formatSignatureHuntStampTime(stamp.bestSeconds)} · ${runs}`;
}

function setupFacts(summary: SignatureHuntSummary) {
  return [
    { label: 'Ground', value: `${summary.areaName} · ${summary.dropName}` },
    { label: 'Dog', value: `${breedShort(summary)} · level ${summary.level}` },
    { label: 'Gun', value: gunShort(summary) },
    { label: 'Kit', value: `${summary.kitLabel} · ${cap(summary.dogRange)} range` },
    { label: 'Day', value: `${summary.month} · ${summary.condition} ${summary.timeOfDay} · ${summary.windStrength}` },
    { label: 'Goal', value: `${summary.limit} roosters · clean limit` },
  ];
}

function entryFacts(summary: SignatureHuntSummary) {
  return setupFacts(summary).filter((fact) => ['Dog', 'Gun', 'Kit', 'Day'].includes(fact.label)).map((fact) => ({
    label: fact.label,
    value: fact.label === 'Dog' ? `${breedShort(summary)} · Lv ${summary.level}`
      : fact.label === 'Kit' ? `${summary.kitLabel} · ${cap(summary.dogRange)}`
        : fact.label === 'Day' ? `${summary.month.slice(0, 3)} · ${summary.condition} ${summary.timeOfDay}`
          : fact.value,
  }));
}

function factsList(facts: readonly { label: string; value: string }[], className: string): HTMLDListElement {
  const list = node('dl', className);
  for (const fact of facts) {
    const row = node('div');
    row.append(node('dt', '', fact.label), node('dd', '', fact.value));
    list.append(row);
  }
  return list;
}

/**
 * Unobtrusive preparation-rail entry. The whole card is one native link:
 * mouse, keyboard and touch reach it, and navigating never writes Quick,
 * Career, Training or assist preferences.
 */
export function renderSignatureHuntEntry(
  container: HTMLElement,
  options: { active: boolean; storage?: StorageLike | null } = { active: false },
): void {
  const summary = options.active ? signatureHuntSummary(SIGNATURE_HUNT_IDS[0]) : null;
  if (!summary) {
    container.replaceChildren(); container.hidden = true; return;
  }
  const record = readSignatureHuntStamps(storageFrom(options.storage));
  const stamp = signatureHuntStamp(record, summary.id);
  const link = node('a', 'sh-entry', '', {
    href: cardHref(summary.id), 'data-signature-hunt': summary.id, 'data-stamp': stamp ? 'clean' : 'none',
  });
  const top = node('span', 'sh-entry-top');
  top.append(node('span', 'sh-entry-kicker', 'Featured hunt'));
  top.append(stamp
    ? node('span', 'sh-entry-mark is-clean', 'Clean limit')
    : node('span', 'sh-entry-mark', `${summary.limit} roosters`));
  link.append(top);
  link.append(node('span', 'sh-entry-title', summary.title));
  link.append(node('span', 'sh-entry-where', `${summary.areaName} · ${summary.dropName}`));
  link.append(node('span', 'sh-entry-objective', summary.objective));
  link.append(factsList(entryFacts(summary), 'sh-facts sh-entry-facts'));
  const foot = node('span', 'sh-entry-foot');
  foot.append(node('span', 'sh-entry-stampcopy', stamp ? stampLine(stamp) : 'No clean stamp yet'));
  foot.append(node('span', 'sh-entry-go', 'Hunt the card ↗'));
  link.append(foot);
  container.replaceChildren(link);
  container.hidden = false;
}

/**
 * Card presentation and locks inside the existing field menu. Text and notes
 * explain the fixed setup; display, input, sound and shot preferences remain
 * usable. The fixed controls are disabled here and guarded in FieldInterface.
 */
export function applySignatureHuntField(overlay: HTMLElement, summary: SignatureHuntSummary): void {
  overlay.dataset.signatureHunt = summary.id;
  const eyebrow = overlay.querySelector<HTMLElement>('.field-menu-heading > .eyebrow');
  if (eyebrow) eyebrow.textContent = 'UPLANDIN · FEATURED HUNT';
  const title = overlay.querySelector<HTMLElement>('#field-title');
  if (title) title.textContent = summary.title;
  const description = overlay.querySelector<HTMLElement>('#field-description');
  if (description) description.textContent = summary.objective;
  const species = overlay.querySelector<HTMLElement>('#field-species');
  if (species) species.textContent = `${summary.areaName} · ${summary.dropName} · ${summary.limit} roosters`;
  const method = overlay.querySelector<HTMLElement>('#field-method');
  if (method) method.textContent = `FIXED CARD · ${breedShort(summary).toUpperCase()} LV ${summary.level} · ${gunShort(summary).toUpperCase()} · ${summary.kitLabel.toUpperCase()} · ${summary.month.toUpperCase()} ${summary.condition.toUpperCase()} ${summary.timeOfDay.toUpperCase()}`;

  // Full objective and labeled setup stay visible in the hunt tab when the
  // arrival card is expanded or paused; nothing is placed on the live HUD.
  const huntPanel = overlay.querySelector<HTMLElement>('#field-panel-hunt');
  const primary = huntPanel?.querySelector<HTMLElement>('#field-hunt-primary');
  const strip = huntPanel?.querySelector<HTMLElement>('.field-session-strip');
  huntPanel?.querySelector('#signature-hunt-field-card')?.remove();
  if (huntPanel && (primary || strip)) {
    const card = node('section', 'sh-field-card', '', { id: 'signature-hunt-field-card', 'aria-label': `${summary.title} fixed setup`, 'data-signature-hunt': summary.id });
    card.append(node('p', 'sh-field-kicker', 'Featured hunt · fixed setup'));
    card.append(node('p', 'sh-field-objective', summary.objective));
    card.append(factsList(setupFacts(summary), 'sh-facts sh-field-facts'));
    const stamp = signatureHuntStamp(readSignatureHuntStamps(browserStorage()), summary.id);
    card.append(node('p', stamp ? 'sh-field-stamp has-stamp' : 'sh-field-stamp', stamp ? `Clean limit stamp · ${stampLine(stamp)}` : 'Clean limit stamp not yet earned · no score is saved until a clean limit is brought to hand.'));
    // A section of #field-panel-hunt in its own right, beside the primary
    // setup grid so the journal pager can page the card on short screens.
    if (primary) primary.after(card);
    else strip!.after(card);
  }

  const stop = (id: string) => {
    const control = overlay.querySelector<HTMLSelectElement>(`#${id}`);
    if (!control) return;
    control.disabled = true;
    control.title = `Fixed for ${summary.title}`;
    control.setAttribute('aria-disabled', 'true');
  };
  for (const id of ['property-setting', 'light-setting', 'shotgun-setting', 'challenge-setting']) stop(id);
  const challengeHelp = overlay.querySelector<HTMLElement>('#challenge-help');
  if (challengeHelp) challengeHelp.textContent = `Balanced · fixed for this card. Your Quick Hunt challenge and defaults stay untouched.`;
  const challengeOptions = overlay.querySelector<HTMLElement>('#challenge-options');
  if (challengeOptions && !challengeOptions.querySelector('.sh-lock-note')) {
    challengeOptions.append(node('p', 'sh-lock-note', 'Ground, light, gun, challenge and kit are fixed for this card. Display, input and sound preferences remain yours.'));
  }
  const atmosphereNote = overlay.querySelector<HTMLElement>('#field-atmosphere-heading');
  if (atmosphereNote && !overlay.querySelector('#signature-hunt-fixed-note')) {
    const note = node('p', 'sh-lock-note', 'Fixed for The Home Place: ground, light, gun, challenge and kit. Your other hunts keep their own setup.', { id: 'signature-hunt-fixed-note' });
    atmosphereNote.after(note);
  }
  const dogChange = overlay.querySelector<HTMLElement>('#field-dog-change');
  if (dogChange) dogChange.hidden = true;

  const assists = overlay.querySelector<HTMLElement>('.assists-panel');
  if (assists) {
    for (const control of assists.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>('button, input, select')) {
      control.disabled = true;
      control.setAttribute('aria-disabled', 'true');
    }
    assists.classList.add('sh-locked');
    if (!assists.querySelector('.sh-locked-note')) {
      const lockNote = node('p', 'sh-locked-note', `Fixed kit for this card · ${summary.kitLabel} · ${cap(summary.dogRange)} range. Your own kit is unchanged for other hunts.`);
      (assists.querySelector('.assist-note') ?? assists.lastElementChild)?.after(lockNote);
    }
  }
  const fixNote = overlay.querySelector<HTMLElement>('#signature-hunt-fixed-note');
  for (const id of ['property-setting', 'light-setting', 'shotgun-setting']) {
    const control = overlay.querySelector<HTMLSelectElement>(`#${id}`);
    if (control && fixNote) control.setAttribute('aria-describedby', fixNote.id);
  }
}

const VERDICT_HEADINGS: Record<SignatureHuntVerdict, string> = {
  'clean-limit': 'A clean limit.',
  'blemished-limit': 'A limit with a mark.',
  'short-bag': 'The limit is still out there.',
  'in-progress': 'The card is still in play.',
};

function verdictCopy(score: SignatureHuntSettlement['score']): string {
  if (score.verdict === 'clean-limit') return `All ${score.limit} roosters brought to hand. No hens, nothing over the limit, nothing lost, no unsafe shots.`;
  if (score.verdict === 'blemished-limit') return `${score.retrievedRoosters} of ${score.limit} roosters brought to hand, with a mark on the card. The card stays open for another go.`;
  if (score.verdict === 'short-bag') return `${score.retrievedRoosters} of ${score.limit} roosters brought to hand. Passing a shot never fails the card; replay when you are ready.`;
  return `${score.retrievedRoosters} of ${score.limit} roosters brought to hand so far. The stamp is only settled when the hunt is complete.`;
}

function resultCounts(score: SignatureHuntSettlement['score']): string {
  return `Hens ${score.hensDowned} · Over limit ${score.overLimit} · Lost ${score.lostBirds} · Unsafe shots ${score.unsafeShots}`;
}

function blemishList(blemishes: readonly SignatureHuntBlemish[]): HTMLUListElement {
  const list = node('ul', 'sh-blemishes', '', { 'aria-label': 'Marks on this card' });
  for (const blemish of blemishes) list.append(node('li', '', SIGNATURE_HUNT_BLEMISH_LABELS[blemish]));
  return list;
}

/**
 * Field-journal settlement panel for a completed card. Inserts before the
 * numeric field notes (the tailgate print, when it arrives, takes the lead).
 * Repeated calls on the same container are no-ops, and settlement persistence
 * is guarded by the authoritative HuntState, so one completed card earns at
 * most one stamp write even if the report is painted again.
 */
export function renderSignatureHuntResult(
  container: HTMLElement,
  options: { cardId: string; hunt: HuntState; seconds: number; storage?: StorageLike | null },
): HTMLElement | null {
  const existing = container.querySelector<HTMLElement>('.sh-result');
  if (existing) return existing;
  const summary = signatureHuntSummary(options.cardId);
  if (!summary) return null;
  const settlement = settleSignatureHuntCard(summary.id, options.hunt, options.seconds, storageFrom(options.storage));
  if (!settlement) return null;
  const { score } = settlement;
  const section = node('section', `sh-result is-${score.verdict}`, '', {
    'aria-labelledby': 'signature-hunt-result-title',
    'data-signature-result': summary.id,
    'data-verdict': score.verdict,
    'data-clean': String(score.clean),
    'data-persisted': String(settlement.persisted),
  });
  const head = node('div', 'sh-result-head');
  const copy = node('div', 'sh-result-copy');
  copy.append(node('p', 'sh-result-kicker', `Featured hunt · ${summary.title}`));
  const heading = node('h3', 'sh-result-title', VERDICT_HEADINGS[score.verdict], { id: 'signature-hunt-result-title' });
  copy.append(heading);
  copy.append(node('p', 'sh-result-lede', verdictCopy(score)));
  copy.append(node('p', 'sh-result-counts', `${score.retrievedRoosters} of ${score.limit} roosters brought to hand`));
  copy.append(node('p', 'sh-result-breakdown', resultCounts(score)));
  if (score.blemishes.length > 0) copy.append(blemishList(score.blemishes));
  head.append(copy);

  if (score.clean && settlement.stamp) {
    const seal = node('div', 'sh-seal', '', { 'aria-hidden': 'true' });
    seal.append(node('span', 'sh-seal-kicker', 'Clean'), node('strong', '', 'Limit'), node('small', '', summary.title));
    head.append(seal);
    section.append(head);

    const stampRow = node('div', 'sh-result-stamp');
    const stampCopy = node('div', 'sh-stamp-copy');
    stampCopy.append(node('p', 'sh-stamp-title', 'Field-journal clean stamp'));
    stampCopy.append(node('p', 'sh-stamp-line', stampLine(settlement.stamp)));
    const note = node('p', settlement.persisted ? 'sh-stamp-note' : 'sh-stamp-note is-warning',
      settlement.persisted ? 'Saved in this browser profile. The best clean time and count will be here when you return.' : settlement.storageNote ?? 'The stamp is kept for this visit only.');
    note.setAttribute('role', 'status');
    note.setAttribute('aria-live', 'polite');
    stampCopy.append(note);
    if (!settlement.persisted) {
      const retry = node('button', 'sh-retry', 'Try saving stamp', { type: 'button' });
      retry.addEventListener('click', () => {
        const result = retrySignatureHuntStamp(options.hunt, storageFrom(options.storage));
        if (!result) return;
        section.dataset.persisted = String(result.persisted);
        const line = stampCopy.querySelector<HTMLElement>('.sh-stamp-line');
        if (line && result.stamp) line.textContent = stampLine(result.stamp);
        if (result.persisted) {
          note.className = 'sh-stamp-note';
          note.textContent = 'Saved in this browser profile. The best clean time and count will be here when you return.';
          retry.hidden = true;
        } else {
          note.textContent = result.storageNote ?? 'Still not saved. Allow site storage for this page, then try again.';
        }
      });
      stampCopy.append(retry);
    }
    stampRow.append(stampCopy);
    section.append(stampRow);
  } else {
    section.append(head);
    const footer = node('div', 'sh-result-foot');
    footer.append(node('p', 'sh-result-existing', settlement.stamp
      ? `Best clean stamp stands at ${formatSignatureHuntStampTime(settlement.stamp.bestSeconds)} · ${settlement.stamp.cleanLimits} clean ${settlement.stamp.cleanLimits === 1 ? 'limit' : 'limits'}.`
      : 'No clean stamp yet.'));
    if (score.verdict !== 'in-progress') footer.append(node('p', 'sh-result-open', 'This run did not change your clean stamp.'));
    section.append(footer);
  }
  container.prepend(section);
  return section;
}
