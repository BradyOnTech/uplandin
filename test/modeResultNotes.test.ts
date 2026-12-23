import { afterEach, describe, expect, it, vi } from 'vitest';
import { getArea } from '../src/game/areas';
import { GoshawkFlight } from '../src/game/falconry';
import { mulberry32 } from '../src/game/math';
import { createHunt, emptyDogWork } from '../src/game/state';
import { falconryResultNoteText, falconryResultStats, falconryResultStory, renderFalconryResultNotes } from '../src/three/falconryResultNotes';
import { renderTrainingResultStory, trainingResultNoteText, trainingResultStory } from '../src/three/trainingResultNotes';
import type { TrainingResult } from '../src/game/training';

function trainingResult(overrides: Partial<TrainingResult> = {}, drill: TrainingResult['config']['drill'] = 'planted-birds'): TrainingResult {
  return {
    sessionId: 'session-test',
    config: { drill, mode: 'career', difficulty: 'foundation', cover: 'light', wind: 'breezy', seed: 1 },
    rounds: [
      { drill, score: 90, seconds: 12, completed: true, note: 'Bird found and produced.' },
      { drill, score: 88, seconds: 14, completed: true, note: 'Bird found and produced.' },
      { drill, score: 86, seconds: 13, completed: true, note: 'Bird found and produced.' },
    ],
    score: 88, medal: 'Silver', seconds: 39, completed: true, skillGains: {}, dogXp: 0,
    ...overrides,
  };
}

function falconryHunt() {
  const hunt = createHunt(getArea('pheasant-coverts'), mulberry32(3), {
    dropPointId: 'south-gate', wind: 'breezy', condition: 'frost', timeOfDay: 'morning',
  });
  hunt.huntingMethod = 'goshawk';
  hunt.dogWork[0] = { ...emptyDogWork(), points: 1, pointFlushes: 1 };
  return hunt;
}

describe('training result field note', () => {
  it('builds a note from actual repetitions, drill and dog, with no hunt-only claims', () => {
    const result = trainingResult();
    const story = trainingResultStory(result, 'Mabel', 3);
    expect(story.lines).toEqual(['Mabel completed three repetitions of planted birds for Silver (88/100).']);
    expect(story.next).toBe('Repeat planted birds until Mabel can do it cleanly — a steady point through the flush and walk-in.');
    expect(trainingResultNoteText(result, 'Mabel', 3)).toBe(`${story.lines[0]} ${story.next}`);
    expect(story.lines[0]).not.toMatch(/shot|bag|retrieved|recovered|bird came down/i);
  });

  it('keeps partial and zero-completion sessions honest and fits the drill next step', () => {
    const partial = trainingResult({
      completed: false, score: 62, medal: 'Practice',
      rounds: [
        { drill: 'recall', score: 70, seconds: 18, completed: true, note: 'Came to heel.' },
        { drill: 'recall', score: 54, seconds: 25, completed: false, note: 'Broke early.' },
      ],
    }, 'recall');
    const partialStory = trainingResultStory(partial, 'Mabel', 3);
    expect(partialStory.lines).toEqual(['Mabel completed one of three repetitions in recall to heel (62/100).']);
    expect(partialStory.next).toContain('finish the remaining repetition');
    expect(partialStory.next).toContain('a prompt return, a pause and a clean cast-off');
    expect(partialStory.next).not.toContain('point');

    const abandoned = trainingResult({
      completed: false, score: 0, medal: 'Practice', seconds: 0, rounds: [],
    }, 'recall');
    const abandonedStory = trainingResultStory(abandoned, 'Mabel', 3);
    expect(abandonedStory.lines).toEqual(['Mabel started recall to heel but did not finish a repetition (0/100).']);
    expect(abandonedStory.next).toContain('finish the repetitions');
    expect(abandonedStory.next).not.toMatch(/shot|bag|retrieved|recovered|point/i);
  });

  it('appends one plain note paragraph to an existing training overview', () => {
    const created: Array<{ tag: string; className: string; textContent: string }> = [];
    vi.stubGlobal('document', { createElement: (tag: string) => {
      const node = { tag, className: '', textContent: '' }; created.push(node); return node;
    } });
    const appended: unknown[] = [];
    const container = { append: (node: unknown) => appended.push(node) } as unknown as HTMLElement;
    renderTrainingResultStory(container, trainingResult(), 'Mabel', 3);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ tag: 'p', className: 'field-notes-story training-result-story' });
    expect(created[0].textContent).toContain('Mabel completed three repetitions of planted birds');
    expect(appended).toEqual([created[0]]);
  });
});

describe('falconry result field note', () => {
  it('reports flights, catches, recoveries and dog points without shot or bag wording', () => {
    const facts = new GoshawkFlight();
    facts.flights = 2; facts.catches = 1; facts.recovered = 1; facts.misses = 1; facts.recalls = 0;
    const hunt = falconryHunt();
    expect(falconryResultStats(facts, 1)).toBe('Flights 2 · Catches 1 · Recovered 1 · Unsuccessful flights 1 · Recalls 0 · Points held 1');
    const story = falconryResultStory(hunt, facts, 'Mabel');
    expect(story.lines).toEqual(['At South Gate on a frosty, breezy morning, the goshawk went off the fist twice while Mabel held one point: one catch, one bird recovered.']);
    expect(story.next).toContain('cleaner slip');
    expect(story.lines[0]).not.toMatch(/shot|shell|bag|brought to hand/i);
    expect(falconryResultNoteText(hunt, facts, 'Mabel')).toBe(`${story.lines[0]} ${story.next}`);
  });

  it('handles no flights and no catch without inventing an outcome', () => {
    const facts = new GoshawkFlight();
    const hunt = falconryHunt();
    const noFlights = falconryResultStory(hunt, facts, 'Mabel');
    expect(noFlights.lines).toEqual(['At South Gate on a frosty, breezy morning, the goshawk stayed on the fist and Mabel worked the cover.']);
    expect(noFlights.next).toContain('Give the hawk a slip');

    facts.flights = 1; facts.catches = 0; facts.recovered = 0; facts.misses = 1;
    const missed = falconryResultStory(hunt, facts, 'Mabel');
    expect(missed.lines[0]).toContain('the goshawk went off the fist once while Mabel held one point: no catch, no bird recovered.');
    expect(missed.lines[0]).not.toMatch(/shot|shell|bag|brought to hand/i);
  });

  it('does not claim the dog worked the cover in a zero-work falconry session', () => {
    const facts = new GoshawkFlight();
    const hunt = falconryHunt();
    hunt.dogWork[0] = emptyDogWork();
    const story = falconryResultStory(hunt, facts, 'Mabel');
    expect(story.lines).toEqual(['At South Gate on a frosty, breezy morning, the goshawk stayed on the fist and the session ended before Mabel could work the cover.']);
    expect(story.lines[0]).not.toContain('Mabel worked the cover');
  });

  it('renders the existing stats line and one note paragraph into the summary container', () => {
    const created: Array<{ tag: string; className: string; textContent: string }> = [];
    vi.stubGlobal('document', { createElement: (tag: string) => {
      const node = { tag, className: '', textContent: '' }; created.push(node); return node;
    } });
    const children: unknown[] = [];
    const container = { replaceChildren: (...nodes: unknown[]) => { children.push(...nodes); } } as unknown as HTMLElement;
    const facts = new GoshawkFlight();
    facts.flights = 1; facts.catches = 0; facts.recovered = 0; facts.misses = 1;
    renderFalconryResultNotes(container, falconryHunt(), facts, 'Mabel', 120, 1);
    expect(created).toHaveLength(2);
    expect(created[0]).toMatchObject({ className: 'falconry-result-stats' });
    expect(created[0].textContent).toBe('Flights 1 · Catches 0 · Recovered 0 · Unsuccessful flights 1 · Recalls 0 · Points held 1');
    expect(created[1]).toMatchObject({ className: 'field-notes-story falconry-result-story' });
    expect(created[1].textContent).toContain('the goshawk went off the fist once');
    expect(children).toEqual(created);
  });
});

afterEach(() => vi.unstubAllGlobals());
