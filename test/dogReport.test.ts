import { describe, expect, it } from 'vitest';
import { getArea } from '../src/game/areas';
import { addDogToKennel, emptyCareer, setHomeRegion } from '../src/game/career';
import { dogReport, handlerNotes } from '../src/game/dogReport';
import { DOG_IN_LINE_FINE_XP, LOST_BIRD_FINE_XP, settleCareerHunt } from '../src/game/huntResults';
import { formatHuntJournalEntry } from '../src/game/huntJournal';
import { mulberry32 } from '../src/game/math';
import { createHunt, emptyDogWork } from '../src/game/state';
import {
  UNMARKED_FALL_NOTICE,
  UNMARKED_FALL_PROMPT,
  dogCommandFeedback,
  dogLiveCallout,
  dogNoteFeedback,
  type DogFeedbackMeta,
} from '../src/three/dogFeedback';

describe('the after-hunt dog report', () => {
  it('leads with the habit to fix, then the good work', () => {
    const report = dogReport('Sage', { ...emptyDogWork(), points: 4, pointFlushes: 3, retrieves: 2, breaks: 1, bumps: 1, creeps: 1, deadFinds: 1 });
    expect(report.stats.map(s => s.label)).toEqual(['Points', 'Held to the flush', 'Retrieves', 'Broke', 'Bumped']);
    expect(report.notes[0]).toMatch(/Broke and chased once/);
    expect(report.notes[1]).toMatch(/Crowded its birds twice/);
    expect(report.notes).toHaveLength(3);
  });
  it('praises a clean day and names runners it relocated', () => {
    const clean = dogReport('Belle', { ...emptyDogWork(), points: 3, pointFlushes: 3, relocations: 1 });
    expect(clean.notes).toContain('Relocated 1 running bird to a fresh point.');
    expect(clean.notes.at(-1)).toMatch(/cleanly/);
  });
  it('tells the handler about lost birds and unsafe shots', () => {
    const hunt = createHunt(getArea('quail-fields'), mulberry32(4));
    hunt.lostBirds = 2; hunt.safety = { lowShots: 1, dogInLine: 1 };
    expect(handlerNotes(hunt)).toEqual([
      '2 downed birds never recovered. Mark falls, and send the dog with Dead bird (V).',
      'Fired with a dog in the line once. Never swing through your dog.',
      '1 low shot at birds skimming the cover.',
    ]);
  });
  it('charges lost birds and unsafe shots against hunter XP and records them in the journal', () => {
    const added = addDogToKennel(setHomeRegion(emptyCareer(), 'southern-plains'), 'Sage', 'gsp');
    const hunt = createHunt(getArea('quail-fields'), mulberry32(4));
    hunt.downed = 6; hunt.lostBirds = 1; hunt.safety = { lowShots: 0, dogInLine: 1 };
    const result = settleCareerHunt(added.career, hunt, [added.dog]);
    expect(result.lostFine).toBe(LOST_BIRD_FINE_XP);
    expect(result.safetyFine).toBe(DOG_IN_LINE_FINE_XP);
    expect(result.hunterGained).toBe(Math.max(0, 6 + 2 - LOST_BIRD_FINE_XP - DOG_IN_LINE_FINE_XP));
    const entry = result.career.recentHunts![0];
    expect(entry).toMatchObject({ lost: 1, unsafe: 1 });
    expect(formatHuntJournalEntry(entry).resultLabel).toMatch(/1 lost · 1 unsafe shot$/);
  });
});

describe('handler feedback', () => {
  it('says what each dog did with a command', () => {
    expect(dogCommandFeedback('whoa', ['stopped'], ['whoa'], ['Sage'])).toBe('Whoa · Sage stops');
    expect(dogCommandFeedback('whoa', ['steadied', 'stopped'], ['pointing', 'whoa'], ['Sage', 'Belle']))
      .toBe('Whoa · Sage steady on point · Belle stops');
    expect(dogCommandFeedback('cast', ['cast', 'cast'], ['quartering', 'quartering'], ['Sage', 'Belle'])).toBe('This way · Sage and Belle cast out');
    expect(dogCommandFeedback('dead', ['busy'], ['pointing'], ['Sage'])).toBe('Dead bird · Sage is on point');
    expect(dogCommandFeedback('release', ['out-of-earshot'], ['quartering'], ['Sage'])).toBe("Hunt on · Sage can't hear you · get closer");
  });
  it('only announces the notable moments', () => {
    expect(dogNoteFeedback('dead-lost', 'Sage')).toMatch(/couldn't find/);
    expect(dogNoteFeedback('point', 'Sage')).toBeNull();
    // A creep is visible now; the line names the counter while there is time.
    expect(dogNoteFeedback('creep', 'Sage')).toBe('Sage is creeping in · whoa to steady');
  });
  it('gates structured live feedback by tracking kit without prose matching', () => {
    const pointCommand: DogFeedbackMeta = {
      kind: 'command', command: 'release', responses: ['busy'], states: ['pointing'],
    };
    expect(dogLiveCallout(pointCommand, 'Hunt on · Sage is on point', 0)).toBe('Hunt on');
    expect(dogLiveCallout(pointCommand, 'Hunt on · Sage is on point', 1)).toBe('Hunt on · Sage is on point');
    expect(dogLiveCallout(pointCommand, 'Hunt on · Sage is on point', 2)).toBe('Hunt on · Sage is on point');

    const backing: DogFeedbackMeta = {
      kind: 'command', command: 'whoa', responses: ['busy'], states: ['honoring'],
    };
    expect(dogLiveCallout(backing, 'Whoa · Sage is backing', 0)).toBe('Whoa');
    expect(dogLiveCallout(backing, 'Whoa · Sage is backing', 1)).toBe('Whoa');
    expect(dogLiveCallout(backing, 'Whoa · Sage is backing', 2)).toBe('Whoa · Sage is backing');

    const creep: DogFeedbackMeta = { kind: 'note', note: 'creep' };
    expect(dogLiveCallout(creep, 'Sage is creeping in · whoa to steady', 0)).toBeNull();
    expect(dogLiveCallout(creep, 'Sage is creeping in · whoa to steady', 1)).toBeNull();
    expect(dogLiveCallout(creep, 'Sage is creeping in · whoa to steady', 2)).toBe('Sage is creeping in · whoa to steady');

    const first: DogFeedbackMeta = { kind: 'milestone', milestone: 'first-point' };
    expect(dogLiveCallout(first, "Sage's first point", 0)).toBeNull();
    expect(dogLiveCallout(first, "Sage's first point", 1)).toBe("Sage's first point");
    // Undecorated action, safety and last-season cues pass every kit.
    const safety = 'Dog in the line of fire · never swing through your dog';
    expect(dogLiveCallout(undefined, safety, 0)).toBe(safety);
    expect(dogLiveCallout(undefined, "Belle's last season · 6 weeks left", 0)).toBe("Belle's last season · 6 weeks left");
  });
  it('distinguishes rejected Dead bird on Bell without leaking hidden dog facts and keeps richer kits', () => {
    const accepted: DogFeedbackMeta = { kind: 'command', command: 'dead', responses: ['hunting-dead'], states: ['quartering'] };
    const busyPoint: DogFeedbackMeta = { kind: 'command', command: 'dead', responses: ['busy'], states: ['pointing'] };
    const busyRetrieve: DogFeedbackMeta = { kind: 'command', command: 'dead', responses: ['busy'], states: ['retrieving'] };
    const far: DogFeedbackMeta = { kind: 'command', command: 'dead', responses: ['out-of-earshot'], states: ['quartering'] };
    const full = (state: string) => `Dead bird · GSP ${state} · 120 yd · rooster`;
    expect(dogLiveCallout(accepted, full('hunting the fall'), 0)).toBe('Dead bird');
    for (const [meta, state] of [[busyPoint, 'is on point'], [busyRetrieve, 'is on a retrieve'], [far, "can't hear you"]] as const) {
      const bell = dogLiveCallout(meta, full(state), 0)!;
      expect(bell).toBe('Dead bird · not sent');
      expect(bell).not.toBe(dogLiveCallout(accepted, full('hunting the fall'), 0));
      expect(bell).not.toMatch(/GSP|Sage|point|retriev|hear|closer|yd|yard|fall|rooster|left|right|north|south|east|west/i);
    }
    // Beeper keeps its point-only detail, but other rejections stay safe.
    expect(dogLiveCallout(busyPoint, full('is on point'), 1)).toBe(full('is on point'));
    expect(dogLiveCallout(accepted, full('hunting the fall'), 1)).toBe('Dead bird');
    expect(dogLiveCallout(busyRetrieve, full('is on a retrieve'), 1)).toBe('Dead bird · not sent');
    expect(dogLiveCallout(far, full("can't hear you"), 1)).toBe('Dead bird · not sent');
    // GPS preserves the full existing outcomes.
    expect(dogLiveCallout(busyPoint, full('is on point'), 3)).toBe(full('is on point'));
    expect(dogLiveCallout(accepted, full('hunting the fall'), 3)).toBe(full('hunting the fall'));
    expect(dogLiveCallout(far, full("can't hear you"), 3)).toBe(full("can't hear you"));
    // Unmarked-fall cues stay visible and compact on every kit.
    expect(UNMARKED_FALL_NOTICE).toBe('Fall not marked');
    expect(UNMARKED_FALL_PROMPT).toBe('Look at the fall · V or Dog ▸ Dead bird');
    expect(UNMARKED_FALL_NOTICE.length).toBeLessThanOrEqual(24);
    expect(UNMARKED_FALL_PROMPT.length).toBeLessThanOrEqual(44);
    expect(UNMARKED_FALL_PROMPT).toContain('V');
    expect(UNMARKED_FALL_PROMPT).toContain('Dog ▸ Dead bird');
    for (const tier of [0, 1, 2, 3]) {
      expect(dogLiveCallout({ kind: 'unmarked-fall', stage: 'notice' }, UNMARKED_FALL_NOTICE, tier)).toBe(UNMARKED_FALL_NOTICE);
      expect(dogLiveCallout({ kind: 'unmarked-fall', stage: 'ready' }, UNMARKED_FALL_PROMPT, tier)).toBe(UNMARKED_FALL_PROMPT);
    }
  });
});
