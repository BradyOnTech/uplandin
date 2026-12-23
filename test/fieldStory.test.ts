import { describe, expect, it } from 'vitest';
import { getArea, getDropPoint } from '../src/game/areas';
import { buildFieldStory, buildTrainingStory, recordHuntRise, recordHuntShot, trackHuntShots } from '../src/game/fieldStory';
import { mulberry32 } from '../src/game/math';
import { createHunt, emptyDogWork, type HuntState } from '../src/game/state';
import type { Bird } from '../src/game/birds';

function fixture(areaId = 'quail-fields'): { hunt: HuntState; drop: ReturnType<typeof getDropPoint> } {
  const area = getArea(areaId);
  const drop = getDropPoint(area, 'south-gate');
  const hunt = createHunt(area, mulberry32(17), { dropPointId: 'south-gate', wind: 'breezy', condition: 'frost', timeOfDay: 'morning' });
  hunt.birds = [{
    id: 1, coveyId: 1, speciesId: area.speciesMix[0].speciesId, pos: { ...drop.position }, state: 'hidden',
    runs: false, runEnergy: 0, restingMs: 0, nerveMs: 6000,
  } satisfies Bird];
  hunt.escaped = 0; hunt.downed = 0; hunt.henDowns = 0; hunt.doubles = 0;
  hunt.dogWork = [emptyDogWork(), emptyDogWork()];
  return { hunt, drop };
}

function rise(hunt: HuntState, drop: ReturnType<typeof getDropPoint>, birdsUp: number, pointed = true, speciesId = 'bobwhite') {
  recordHuntRise(hunt, { speciesId, birdsUp, pointed, pos: { ...drop.position }, cause: pointed ? 'proximity' : 'scent' });
}

describe('field-partner story from observed events', () => {
  it('tells a single-rise point, shots and retrieve without mutating the hunt', () => {
    const { hunt, drop } = fixture();
    rise(hunt, drop, 3);
    recordHuntShot(hunt); recordHuntShot(hunt);
    hunt.birds[0].state = 'retrieved'; hunt.downed = 1; hunt.escaped = 2;
    hunt.dogWork[0] = { ...emptyDogWork(), points: 1, pointFlushes: 1, retrieves: 1 };
    const before = JSON.stringify(hunt);
    const story = buildFieldStory(hunt, { dogNames: ['Mabel'] });
    expect(story).toEqual({
      lines: ['At South Gate on a frosty, breezy morning, Mabel held three bobwhite; two shots, one bird brought to hand.'],
      next: null,
    });
    expect(JSON.stringify(hunt)).toBe(before);
    expect(buildFieldStory(hunt, { dogNames: ['Mabel'] })).toEqual(story);
  });

  it('reflects a safe shot-free opportunity without calling it a miss or pretending to know intent', () => {
    const { hunt, drop } = fixture();
    trackHuntShots(hunt);
    rise(hunt, drop, 3);
    hunt.birds[0].state = 'escaped'; hunt.escaped = 3;
    hunt.dogWork[0] = { ...emptyDogWork(), points: 1, pointFlushes: 1, retrieves: 0 };
    const story = buildFieldStory(hunt, { dogNames: ['Mabel'] });
    expect(story.lines).toEqual(['At South Gate on a frosty, breezy morning, Mabel held three bobwhite; no shot was fired.']);
    expect(story.lines[0]).not.toMatch(/\bpass(ed)?\b|\bmiss(ed)?\b/i);
    expect(story.next).toBe("The birds are here to be worked again; on the next point, mount when the covey rises behind Mabel's point.");
  });

  it('states observed misses factually when shots were fired without a bird down', () => {
    const { hunt, drop } = fixture();
    rise(hunt, drop, 5, false);
    recordHuntShot(hunt); recordHuntShot(hunt);
    hunt.escaped = 5;
    const story = buildFieldStory(hunt, { dogNames: ['Mabel'] });
    expect(story.lines[0]).toBe('At South Gate on a frosty, breezy morning, five bobwhite went up without a point; two shots, no bird came down.');
    expect(story.next).toContain('set the next point');
  });

  it('never claims no shot was fired when the renderer did not record shots', () => {
    const { hunt, drop } = fixture();
    rise(hunt, drop, 3);
    // Simulate a renderer that records the rise but not the shot count.
    hunt.fieldObservations = { rises: hunt.fieldObservations!.rises };
    hunt.escaped = 3;
    const story = buildFieldStory(hunt, { dogNames: ['Mabel'] });
    expect(story.lines[0]).toContain('no bird came down');
    expect(story.lines[0]).not.toMatch(/no shot|miss|pass/i);
    expect(story.next).toBeTruthy();
  });

  it('marks a first point and first retrieve without duplicating XP or level awards', () => {
    const { hunt, drop } = fixture();
    rise(hunt, drop, 3);
    recordHuntShot(hunt);
    hunt.birds[0].state = 'retrieved'; hunt.downed = 1; hunt.escaped = 2;
    hunt.dogWork[0] = { ...emptyDogWork(), points: 1, pointFlushes: 1, retrieves: 1 };
    const story = buildFieldStory(hunt, { dogNames: ['Mabel'], career: { dogAwards: [{ name: 'Mabel', firstPoint: true }] } });
    expect(story.lines).toEqual(["Mabel's first point came at South Gate on a frosty, breezy morning: three bobwhite went up, one shot, one bird brought to hand."]);
    expect(story.next).toBeNull();
    expect(story.lines[0]).not.toMatch(/XP|level|unlock/i);
  });

  it('turns a first point into a return reason when no bird was brought to hand', () => {
    const { hunt, drop } = fixture();
    trackHuntShots(hunt);
    rise(hunt, drop, 3);
    hunt.escaped = 3;
    hunt.dogWork[0] = { ...emptyDogWork(), points: 1, pointFlushes: 1 };
    const story = buildFieldStory(hunt, { dogNames: ['Mabel'], career: { dogAwards: [{ name: 'Mabel', firstPoint: true }] } });
    expect(story.lines[0]).toBe("Mabel's first point came at South Gate on a frosty, breezy morning: three bobwhite went up, no shot was fired.");
    expect(story.next).toBe("The next step is a bird in the bag; mount when the next covey rises behind Mabel's point.");
  });

  it('names a lost bird honestly and points back to the retrieve', () => {
    const { hunt, drop } = fixture();
    rise(hunt, drop, 3);
    recordHuntShot(hunt);
    hunt.birds[0].state = 'downed'; hunt.downed = 1; hunt.escaped = 2; hunt.lostBirds = 1;
    hunt.dogWork[0] = { ...emptyDogWork(), points: 1, pointFlushes: 1 };
    const story = buildFieldStory(hunt, { dogNames: ['Mabel'] });
    expect(story.lines[0]).toBe('At South Gate on a frosty, breezy morning, Mabel held three bobwhite; one bird went down and stayed in the cover.');
    expect(story.next).toContain('send Mabel with Dead bird');
  });

  it('gives a completed quiet hunt a concrete next challenge without inventing a rise, shot or bag', () => {
    const { hunt } = fixture();
    hunt.fieldObservations = { rises: [], shotsFired: 0 };
    hunt.dogWork[0].activeWorkMs = 300_000;
    hunt.fieldSessionEnded = true;
    const story = buildFieldStory(hunt, { dogNames: ['Mabel'] });
    expect(story.lines).toEqual(['At South Gate on a frosty, breezy morning, no covey showed itself; Mabel worked the cover clean.']);
    expect(story.lines[0]).not.toMatch(/shot|went up|miss|pass|bag/i);
    expect(story.next).toBe('The next point is the thing to hunt for; work the South Gate cover again and give Mabel the wind.');
  });

  it('does not claim cover work on a zero-active-work hunt ended immediately', () => {
    const { hunt } = fixture();
    trackHuntShots(hunt);
    hunt.fieldSessionEnded = true;
    const story = buildFieldStory(hunt, { dogNames: ['Mabel'] });
    expect(hunt.fieldObservations).toEqual({ shotsFired: 0, rises: [] });
    expect(story.lines).toEqual(['At South Gate on a frosty, breezy morning, no bird came to hand; the hunt ended before Mabel could work the cover.']);
    expect(story.lines[0]).not.toContain('Mabel worked the cover');
    expect(story.lines[0]).not.toMatch(/shot was fired|went up/i);
    expect(story.next).toBe('Take Mabel into the South Gate cover when the wind turns.');
  });

  it('uses conservative wording when a session is cut short after only some work', () => {
    const { hunt } = fixture();
    trackHuntShots(hunt);
    hunt.dogWork[0].activeWorkMs = 15_000;
    hunt.fieldSessionEnded = true;
    const story = buildFieldStory(hunt, { dogNames: ['Mabel'] });
    expect(story.lines).toEqual(['At South Gate on a frosty, breezy morning, no covey showed itself before the session ended; Mabel worked the cover.']);
    expect(story.lines[0]).not.toContain('clean');
    expect(story.next).toBe('The next point is the thing to hunt for; work the South Gate cover again and give Mabel the wind.');
  });

  it('falls back honestly when an old fixture has no observations at all', () => {
    const { hunt } = fixture();
    const story = buildFieldStory(hunt, { dogNames: ['Mabel'] });
    expect(story.lines).toEqual(['At South Gate on a frosty, breezy morning, no bird came to hand.']);
    expect(story.lines[0]).not.toMatch(/shot|went up|miss|pass|worked the cover/i);
    expect(story.next).toBe('Take Mabel into the South Gate cover when the wind turns.');
  });

  it('credits an observed point even when no bird came to hand or rose', () => {
    const { hunt } = fixture();
    hunt.fieldObservations = { rises: [], shotsFired: 0 };
    hunt.dogWork[0] = { ...emptyDogWork(), points: 1, pointFlushes: 0 };
    const story = buildFieldStory(hunt, { dogNames: ['Mabel'] });
    expect(story.lines[0]).toContain('Mabel held a point');
    expect(story.lines[0]).not.toContain('without a point');
    expect(story.next).toContain('held long enough to walk in');
  });

  it('names the actual landmark for a rise and handles a brace without swapping the dogs', () => {
    const { hunt } = fixture();
    const windmill = getArea('quail-fields').landmarks.find((landmark) => landmark.name === 'Old Windmill')!;
    recordHuntRise(hunt, { speciesId: 'bobwhite', birdsUp: 4, pointed: true, pointingSlot: 0, pos: { ...windmill.position } });
    recordHuntShot(hunt);
    hunt.birds[0].state = 'retrieved'; hunt.downed = 1; hunt.escaped = 3;
    hunt.dogWork[0] = { ...emptyDogWork(), points: 1, pointFlushes: 1, retrieves: 1 };
    hunt.dogWork[1] = { ...emptyDogWork(), backs: 1 };
    const story = buildFieldStory(hunt, { dogNames: ['Mabel', 'Boone'] });
    expect(story.lines).toEqual([
      'Near the Old Windmill on a frosty, breezy morning, Mabel held four bobwhite; one shot, Mabel brought one bird to hand.',
      "Boone backed Mabel's point.",
    ]);
  });

  it('keeps a legacy brace rise neutral when its pointing slot is unknown, while naming the retriever', () => {
    const { hunt, drop } = fixture();
    rise(hunt, drop, 4); // old observation: pointed true, no pointingSlot
    recordHuntShot(hunt);
    hunt.birds[0].state = 'retrieved'; hunt.downed = 1; hunt.escaped = 3;
    hunt.dogWork[0] = { ...emptyDogWork(), points: 1, pointFlushes: 1, retrieves: 1 };
    hunt.dogWork[1] = { ...emptyDogWork(), points: 1, pointFlushes: 1 };
    const story = buildFieldStory(hunt, { dogNames: ['Mabel', 'Boone'] });
    expect(story.lines).toEqual(['At South Gate on a frosty, breezy morning, four bobwhite went up off a point; one shot, Mabel brought one bird to hand.']);
    expect(story.lines[0]).not.toMatch(/Mabel held|Boone held/);
  });

  it('credits a brace first rise to slot 1 when slot 0 has more aggregate points and returns later', () => {
    const { hunt, drop } = fixture();
    recordHuntRise(hunt, { speciesId: 'bobwhite', birdsUp: 3, pointed: true, pointingSlot: 1, pos: { ...drop.position }, cause: 'proximity' });
    recordHuntRise(hunt, { speciesId: 'bobwhite', birdsUp: 2, pointed: true, pointingSlot: 0, pos: { ...drop.position }, cause: 'proximity' });
    recordHuntShot(hunt);
    hunt.birds[0].state = 'retrieved'; hunt.downed = 1; hunt.escaped = 4;
    hunt.dogWork[0] = { ...emptyDogWork(), points: 1, pointFlushes: 1, retrieves: 1 };
    hunt.dogWork[1] = { ...emptyDogWork(), points: 1, pointFlushes: 1 };
    const story = buildFieldStory(hunt, { dogNames: ['Mabel', 'Boone'] });
    expect(story.lines).toEqual([
      'At South Gate on a frosty, breezy morning, Boone held three bobwhite.',
      'Across the day, Mabel brought one bird to hand.',
    ]);
    expect(story.lines.join(' ')).not.toContain('Mabel held');
  });

  it('keeps a brace first rise with slot 1 and points the next shot-free suggestion at that dog', () => {
    const { hunt, drop } = fixture();
    trackHuntShots(hunt);
    recordHuntRise(hunt, { speciesId: 'bobwhite', birdsUp: 3, pointed: true, pointingSlot: 1, pos: { ...drop.position }, cause: 'proximity' });
    recordHuntRise(hunt, { speciesId: 'bobwhite', birdsUp: 2, pointed: true, pointingSlot: 0, pos: { ...drop.position }, cause: 'proximity' });
    hunt.escaped = 5;
    hunt.dogWork[0] = { ...emptyDogWork(), points: 1, pointFlushes: 1 };
    hunt.dogWork[1] = { ...emptyDogWork(), points: 1, pointFlushes: 1 };
    const story = buildFieldStory(hunt, { dogNames: ['Mabel', 'Boone'] });
    expect(story.lines).toEqual([
      'At South Gate on a frosty, breezy morning, Boone held three bobwhite.',
      'Across the day, no shot was fired.',
    ]);
    expect(story.next).toBe("The birds are here to be worked again; on the next point, mount when the covey rises behind Boone's point.");
    expect(story.lines.join(' ')).not.toContain('Mabel held');
  });

  it('keeps a lost brace rise with slot 1 and avoids naming an arbitrary dog for the dead-bird send', () => {
    const { hunt, drop } = fixture();
    recordHuntRise(hunt, { speciesId: 'bobwhite', birdsUp: 3, pointed: true, pointingSlot: 1, pos: { ...drop.position }, cause: 'proximity' });
    recordHuntRise(hunt, { speciesId: 'bobwhite', birdsUp: 2, pointed: true, pointingSlot: 0, pos: { ...drop.position }, cause: 'proximity' });
    recordHuntShot(hunt);
    hunt.birds[0].state = 'downed'; hunt.downed = 1; hunt.escaped = 4; hunt.lostBirds = 1;
    hunt.dogWork[0] = { ...emptyDogWork(), points: 1, pointFlushes: 1 };
    hunt.dogWork[1] = { ...emptyDogWork(), points: 1, pointFlushes: 1 };
    const story = buildFieldStory(hunt, { dogNames: ['Mabel', 'Boone'] });
    expect(story.lines).toEqual([
      'At South Gate on a frosty, breezy morning, Boone held three bobwhite; across the day, one bird went down and did not come to hand.',
    ]);
    expect(story.next).toBe('Mark the fall and send a dog with Dead bird; that retrieve is worth another walk.');
    expect(story.next).not.toMatch(/Mabel|Boone/);
    expect(story.lines.join(' ')).not.toContain('Mabel held');
  });

  it('does not hand one dog a brace rise when the first point belongs to its bracemate', () => {
    const { hunt, drop } = fixture();
    rise(hunt, drop, 3);
    recordHuntShot(hunt);
    hunt.birds[0].state = 'retrieved'; hunt.downed = 1; hunt.escaped = 2;
    hunt.dogWork[0] = { ...emptyDogWork() };
    hunt.dogWork[1] = { ...emptyDogWork(), points: 1, pointFlushes: 1, retrieves: 1 };
    const story = buildFieldStory(hunt, { dogNames: ['Mabel', 'Boone'], career: { dogAwards: [{ name: 'Boone', firstPoint: true }] } });
    expect(story.lines).toEqual(["Boone's first point came at South Gate on a frosty, breezy morning; one shot, Boone brought one bird to hand."]);
    expect(story.lines[0]).not.toContain('went up');
  });

  it('does not let an unobserved hidden bird or another hunt leak into the note', () => {
    const { hunt, drop } = fixture();
    rise(hunt, drop, 3);
    recordHuntShot(hunt);
    hunt.escaped = 3;
    const before = buildFieldStory(hunt, { dogNames: ['Mabel'] });
    hunt.birds.push({ ...hunt.birds[0], id: 99, state: 'hidden', speciesId: 'ringneck' });
    expect(buildFieldStory(hunt, { dogNames: ['Mabel'] })).toEqual(before);
    const other = fixture().hunt;
    expect(other.fieldObservations).toBeUndefined();
    const otherStory = buildFieldStory(other, { dogNames: ['Mabel'] });
    expect(otherStory.lines[0]).not.toMatch(/shot was fired|bobwhite went up/);
  });

  it('records shots safely, ignores a missing hunt and copies rise positions', () => {
    const { hunt, drop } = fixture();
    recordHuntShot(null);
    recordHuntShot(hunt); recordHuntShot(hunt);
    expect(hunt.fieldObservations?.shotsFired).toBe(2);
    const pos = { ...drop.position };
    recordHuntRise(hunt, { speciesId: 'bobwhite', birdsUp: 2, pointed: true, pointingSlot: 1, pos });
    pos.x += 500;
    expect(hunt.fieldObservations?.rises?.[0].pos).toEqual(drop.position);
    expect(hunt.fieldObservations?.rises?.[0]).toMatchObject({ birdsUp: 2, pointed: true, pointingSlot: 1 });
  });
});

describe('non-shotgun field stories', () => {
  it('keeps falconry about flights, catches and the dog, never shots or a bag', () => {
    const { hunt, drop } = fixture('pheasant-coverts');
    hunt.huntingMethod = 'goshawk';
    rise(hunt, drop, 1, true, 'ringneck');
    hunt.birds[0].state = 'retrieved'; hunt.downed = 0; hunt.escaped = 0;
    hunt.dogWork[0] = { ...emptyDogWork(), points: 1, pointFlushes: 1, retrieves: 1 };
    const story = buildFieldStory(hunt, {
      dogNames: ['Mabel'],
      falconry: { flights: 2, catches: 1, recovered: 1, misses: 1, recalls: 0 },
    });
    expect(story.lines[0]).toContain('goshawk went off the fist twice while Mabel held one point');
    expect(story.lines[0]).toContain('one catch, one bird recovered');
    expect(story.lines[0]).not.toMatch(/shot|shell|bag/i);
    expect(story.next).toContain('cleaner slip');
  });

  it('keeps training about repetitions and never invents a hunt outcome', () => {
    const facts = { drillName: 'Planted birds', score: 88, medal: 'Silver', completed: true, roundsCompleted: 3, rounds: 3 };
    const story = buildTrainingStory(facts, 'Mabel');
    expect(story.lines).toEqual(['Mabel completed three repetitions of planted birds for Silver (88/100).']);
    expect(story.lines[0]).not.toMatch(/shot|bag|retrieved|recovered/i);
    expect(story.next).toContain('Repeat planted birds');
    const { hunt } = fixture();
    expect(buildFieldStory(hunt, { dogNames: ['Mabel'], training: facts })).toEqual(story);
    expect(buildFieldStory(hunt, { dogNames: ['Mabel'], mode: 'training' })).toEqual({ lines: [], next: null });
  });
});
