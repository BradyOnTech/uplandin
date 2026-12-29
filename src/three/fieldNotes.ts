import { isFlusher } from '../game/breeds';
import { skillGainText } from '../game/dogDevelopment';
import type { HuntState } from '../game/state';
import type { CareerHuntResult } from '../game/huntResults';
import { dogCareerProgress, hunterCareerProgress } from '../game/careerProgress';
import { dateLabel } from '../game/season';
import { seasonsHunted, type KennelDog } from '../game/career';
import { dogReport, handlerNotes } from '../game/dogReport';
import { bagLines, limitedOut, limitsApply } from '../game/bagLimits';
import { buildFieldStory, fieldStoryText } from '../game/fieldStory';

/** The day's bag against its limits: "2 of 3 roosters · 1 of 5 partridge". */
function bagRow(hunt: HuntState): { label: string; value: string } | null {
  if (hunt.preserve) return { label: 'Daily limit', value: 'None on a preserve day' };
  if (!limitsApply(hunt)) return null;
  // What came down, and the ground's main quarry when nothing did.
  const lines = bagLines(hunt), shown = lines.filter(line => line.count > 0);
  const listed = shown.length ? shown : lines.slice(0, 1);
  return listed.length ? { label: 'Bag', value: listed.map(line => `${line.count} of ${line.rule.limit} ${line.rule.label}`).join(' · ') } : null;
}

/** Observed field outcomes only; hidden stocking is not a completion target. */
export function fieldNotes(
  hunt: HuntState,
  dogCount: number,
  seconds: number,
  dogNames: readonly string[] = [],
  career: CareerHuntResult | null = null,
) {
  const retrieved = hunt.birds.filter(bird => bird.state === 'retrieved').length;
  const points = hunt.dogWork.slice(0, dogCount).reduce((sum, work) => sum + work.pointFlushes, 0);
  // What the flusher found by itself; the rest were already counted over a point.
  const flushes = hunt.dogWork.slice(0, dogCount).reduce((sum, work) => sum + (work.flushes ?? 0) - (work.sentIn ?? 0), 0);
  const minutes = Math.max(0, Math.floor(seconds / 60));
  const duration = minutes < 1 ? '<1 min' : `${minutes} min`;
  const over = hunt.overLimit ?? 0, bag = bagRow(hunt);
  const story = buildFieldStory(hunt, { dogNames: dogNames.slice(0, dogCount), seconds, career });
  return {
    retrieved,
    story,
    rows: [
      ...(bag ? [bag] : []),
      { label: 'Point flushes', value: String(points) },
      ...(flushes > 0 ? [{ label: 'Put up by the flusher', value: String(flushes) }] : []),
      { label: 'Birds escaped', value: String(hunt.escaped) },
      ...(hunt.doubles > 0 ? [{ label: 'Doubles', value: String(hunt.doubles) }] : []),
      { label: 'Time afield', value: duration },
    ],
    note: hunt.henDowns > 0
      ? `${hunt.henDowns} protected hen${hunt.henDowns === 1 ? ' was' : 's were'} downed. Identify the rooster before firing.`
      : over > 0
        ? `${over} bird${over === 1 ? '' : 's'} over the limit. Once the limit is in the bag, unload.`
        : limitedOut(hunt)
          ? 'Limited out. Every bird the day allows, in the bag.'
          : retrieved > 0
            ? 'Retrieved and brought to hand.'
            : 'No birds in the bag this time.',
  };
}

/** An old dog's last hunt: the seasons it gave, and its record where kept. */
function farewell(name: string, dog: KennelDog | undefined): string {
  const seasons = dog ? seasonsHunted(dog) : 0, life = dog?.lifetime;
  const find = dog && isFlusher(dog.breedId) ? 'flush' : 'point', finds = life?.points === 1 ? find : find === 'flush' ? 'flushes' : 'points';
  const record = life ? `, ${life.points} ${finds} and ${life.retrieves} retrieve${life.retrieves === 1 ? '' : 's'} on record` : '';
  return seasons ? `${name}'s last hunt. ${name} retires to the porch after ${seasons} seasons${record}.` : `${name}'s last hunt.`;
}

/** Presentation of the already-settled award; never mutates or settles saves. */
export function careerFieldNotes(result: CareerHuntResult) {
  const level = result.hunterLevel;
  const outlook = hunterCareerProgress(result.career);
  return {
    heading: result.hunterLevelsGained > 0 ? `Hunter level ${level} reached` : `Hunter level ${level}`,
    hunterAward: `+${result.hunterGained} XP${result.henFine > 0 ? ` · protected-hen penalty applied (${result.henFine} XP)` : ''}`
      + ((result.lostFine ?? 0) > 0 ? ` · lost-bird penalty (${result.lostFine} XP)` : '')
      + ((result.safetyFine ?? 0) > 0 ? ` · unsafe-shot penalty (${result.safetyFine} XP)` : '')
      + ((result.limitFine ?? 0) > 0 ? ` · over-limit penalty (${result.limitFine} XP)` : ''),
    progress: outlook.progress,
    dogs: result.dogAwards.map(award => {
      const dog = result.career.kennel.find(candidate => candidate.id === award.dogId);
      const development = dog ? dogCareerProgress(result.career, dog) : null;
      return {
        name: award.name,
        award: [`+${award.gained} XP`, ...skillGainText(award.skillGains ?? {})].join(" · "),
        level: award.levelsGained > 0 ? `Level ${award.newLevel} reached` : `Level ${award.newLevel}`,
        advanced: award.levelsGained > 0,
        milestone: award.lastHunt ? farewell(award.name, dog) : award.firstPoint ? `${award.name}'s first point` : null,
        next: development ? development.progress
          ? `${development.progress.remaining} XP to level ${development.progress.nextLevel} · ${development.nextBenefit}`
          : 'Maximum experience reached' : null,
      };
    }),
    unlocks: result.unlocks,
    calendar: `${result.weeks} week${result.weeks === 1 ? '' : 's'} passed · ${dateLabel(result.career.date)}`,
    next: result.seasonEnded ? `The season is complete. Return to hunt preparation and choose Start season ${result.career.date.season + 1} to begin again with your kennel.` : '',
  };
}

export function renderCareerFieldNotes(container: HTMLElement, result: CareerHuntResult): void {
  const notes = careerFieldNotes(result);
  const panel = document.createElement('section'); panel.className = 'field-notes-career';
  panel.setAttribute('aria-label', 'Career progress');
  const heading = document.createElement('h3'); heading.textContent = notes.heading;
  const award = document.createElement('p'); award.className = 'field-career-award'; award.textContent = notes.hunterAward;
  panel.append(heading, award);
  // The next action matters before the optional detail on a short phone.
  if (notes.next) { const next = document.createElement('p'); next.textContent = notes.next; panel.append(next); }
  if (notes.progress) {
    const progress = document.createElement('progress'); progress.max = notes.progress.required; progress.value = notes.progress.earned;
    progress.setAttribute('aria-label', `Hunter progress to level ${notes.progress.nextLevel}`);
    const remaining = document.createElement('p'); remaining.className = 'field-career-next';
    remaining.textContent = `${notes.progress.remaining} XP to level ${notes.progress.nextLevel}`;
    panel.append(progress, remaining);
  }
  if (notes.unlocks.length) {
    const label = document.createElement('h4'); label.textContent = 'Newly available';
    const unlocks = document.createElement('ul'); unlocks.className = 'field-career-unlocks';
    for (const name of notes.unlocks) { const item = document.createElement('li'); item.textContent = name; unlocks.append(item); }
    panel.append(label, unlocks);
  }
  if (notes.dogs.length) {
    const dogs = document.createElement('dl'); dogs.className = 'field-career-dogs';
    for (const dog of notes.dogs) {
      const row = document.createElement('div');
      const name = document.createElement('dt'); name.textContent = dog.name;
      const detail = document.createElement('dd'); detail.textContent = `${dog.award} · ${dog.level}`;
      if (dog.advanced) detail.className = 'field-career-advanced';
      row.append(name, detail);
      if (dog.milestone) {
        const milestone = document.createElement('dd'); milestone.className = 'field-career-milestone'; milestone.textContent = dog.milestone;
        row.append(milestone);
      }
      if (dog.next) {
        const next = document.createElement('dd'); next.className = 'field-career-dog-next'; next.textContent = dog.next;
        row.append(next);
      }
      dogs.append(row);
    }
    panel.append(dogs);
  }
  const calendar = document.createElement('p'); calendar.className = 'field-career-calendar'; calendar.textContent = notes.calendar;
  panel.append(calendar);
  container.append(panel);
}

/** The dog's day in numbers and a few plain notes, then the handler's own. */
export function renderDogReports(container: HTMLElement, hunt: HuntState, names: readonly string[]): void {
  const section = document.createElement('section'); section.className = 'field-dog-report';
  section.setAttribute('aria-label', 'How the dogs worked');
  for (let slot = 0; slot < names.length; slot++) {
    const work = hunt.dogWork[slot]; if (!work) continue;
    const report = dogReport(names[slot], work);
    const card = document.createElement('div'); card.className = 'dog-report';
    const heading = document.createElement('h3'); heading.textContent = report.name;
    const stats = document.createElement('dl'); stats.className = 'dog-report-stats';
    for (const stat of report.stats) {
      const cell = document.createElement('div');
      const term = document.createElement('dt'); term.textContent = stat.label;
      const value = document.createElement('dd'); value.textContent = String(stat.value);
      cell.append(term, value); stats.append(cell);
    }
    const notes = document.createElement('ul'); notes.className = 'dog-report-notes';
    for (const note of report.notes) { const item = document.createElement('li'); item.textContent = note; notes.append(item); }
    card.append(heading, stats, notes); section.append(card);
  }
  const handler = handlerNotes(hunt);
  if (handler.length) {
    const list = document.createElement('ul'); list.className = 'handler-notes';
    for (const note of handler) { const item = document.createElement('li'); item.textContent = note; list.append(item); }
    section.append(list);
  }
  container.append(section);
}

export function renderFieldNotes(container: HTMLElement, hunt: HuntState, dogCount: number, seconds: number, property: string, entry: string, career: CareerHuntResult | null = null, dogNames: readonly string[] = []): void {
  const notes = fieldNotes(hunt, dogCount, seconds, dogNames, career);
  const location = document.createElement('p'); location.className = 'field-notes-location';
  location.textContent = `${property} · ${entry}`;
  const bag = document.createElement('div'); bag.className = 'field-notes-bag';
  const count = document.createElement('strong'); count.textContent = String(notes.retrieved);
  const label = document.createElement('span'); label.textContent = notes.retrieved === 1 ? 'bird retrieved' : 'birds retrieved';
  bag.append(count, label);
  const rows = document.createElement('dl'); rows.className = 'field-notes-stats';
  for (const row of notes.rows) {
    const cell = document.createElement('div');
    const term = document.createElement('dt'); term.textContent = row.label;
    const value = document.createElement('dd'); value.textContent = row.value;
    cell.append(term, value); rows.append(cell);
  }
  const note = document.createElement('p'); note.className = 'field-notes-note'; note.textContent = notes.note;
  container.replaceChildren(location, bag, rows);
  // How the dog worked comes before the closing line and career progress.
  if (dogNames.length) renderDogReports(container, hunt, dogNames.slice(0, dogCount));
  const storyText = [fieldStoryText(notes.story), notes.story.next].filter(Boolean).join(' ');
  if (storyText) {
    const story = document.createElement('p'); story.className = 'field-notes-story'; story.textContent = storyText;
    container.append(story);
  }
  container.append(note);
  if (career) renderCareerFieldNotes(container, career);
}
