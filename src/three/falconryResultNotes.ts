import { buildFieldStory, fieldStoryText, type FieldStory } from '../game/fieldStory';
import type { HuntState } from '../game/state';

/** The observable flight tally; compatible with GoshawkFlight without coupling the view to it. */
export interface FalconryResultFacts {
  flights: number;
  catches: number;
  recovered: number;
  misses: number;
  recalls: number;
}

/** Existing falconry result statistics line, kept word for word. */
export function falconryResultStats(facts: FalconryResultFacts, pointFlushes: number): string {
  return `Flights ${facts.flights} · Catches ${facts.catches} · Recovered ${facts.recovered} · Unsuccessful flights ${facts.misses} · Recalls ${facts.recalls} · Points held ${pointFlushes}`;
}

/** Falconry speaks only from flights, catches, recoveries and dog points: no shots or bag. */
export function falconryResultStory(hunt: HuntState, facts: FalconryResultFacts, dogName = '', seconds?: number): FieldStory {
  return buildFieldStory(hunt, {
    mode: 'falconry',
    falconry: {
      flights: facts.flights, catches: facts.catches, recovered: facts.recovered,
      misses: facts.misses, recalls: facts.recalls,
    },
    dogNames: dogName.trim() ? [dogName.trim()] : [],
    seconds,
  });
}

export function falconryResultNoteText(hunt: HuntState, facts: FalconryResultFacts, dogName = '', seconds?: number): string {
  const story = falconryResultStory(hunt, facts, dogName, seconds);
  return [fieldStoryText(story), story.next].filter(Boolean).join(' ');
}

/** Render the existing stats line followed by the field-partner note. */
export function renderFalconryResultNotes(
  container: HTMLElement,
  hunt: HuntState,
  facts: FalconryResultFacts,
  dogName = '',
  seconds?: number,
  pointFlushes = 0,
  hawkNotes: readonly string[] = [],
): void {
  const stats = document.createElement('p');
  stats.className = 'falconry-result-stats';
  stats.textContent = falconryResultStats(facts, pointFlushes);
  const noteText = falconryResultNoteText(hunt, facts, dogName, seconds);
  const season = hawkNotes.map(text => {
    const line = document.createElement('p');
    line.className = 'field-notes-story falconry-result-hawk'; line.textContent = text;
    return line;
  });
  if (!noteText) { container.replaceChildren(stats, ...season); return; }
  const note = document.createElement('p');
  note.className = 'field-notes-story falconry-result-story';
  note.textContent = noteText;
  container.replaceChildren(stats, note, ...season);
}
