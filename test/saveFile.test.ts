import { describe, expect, it } from 'vitest';
import { addDogToKennel, CAREER_KEY, emptyCareer, loadCareer, setHomeRegion, type StorageLike } from '../src/game/career';
import { applySave, describeCareer, exportSave, parseSave, SAVE_MAX_BYTES, saveFileName, type SaveFile } from '../src/game/saveFile';
import { AUDIO_MIX_KEY, DEFAULT_AUDIO_MIX, normalizeAudioMixSetting, readAudioMix, serializeAudioMix } from '../src/game/audioMix';

const memory = (entries: Record<string, string> = {}): StorageLike & { data: Record<string, string> } => ({
  data: { ...entries }, getItem(key) { return this.data[key] ?? null; }, setItem(key, value) { this.data[key] = value; },
});
function careerWithHistory() {
  const first = addDogToKennel(setHomeRegion(emptyCareer(), 'prairie-pothole'), 'Belle', 'english-setter', 'orange-belton');
  const second = addDogToKennel(first.career, 'Scout', 'gsp');
  return { ...second.career, hunts: 51, downed: 140, date: { season: 4, week: 6 },
    recentHunts: [{ huntNumber: 51, areaId: 'pheasant-coverts', date: { season: 4, week: 5 }, retrieved: 3, downed: 3, escaped: 1,
      pointFlushes: 4, doubles: 0, henDowns: 0, hunterXp: 7, dogs: [{ name: 'Belle', breedId: 'english-setter' }], limits: ['roosters'] }] };
}

describe('save export and import', () => {
  it('carries the career and the settings worth keeping, and nothing tied to this device', () => {
    const career = careerWithHistory();
    const device = memory({ [CAREER_KEY]: JSON.stringify(career), 'uplandin.3d.quality': 'high', 'uplandin.3d.touch.look': '1.4',
      'uplandin.quick.v1': '{"areaId":"chukar-ridge"}', 'uplandin.3d.preparation-update-draft.v1': '{"draft":1}', 'unrelated': 'x' });
    const save = exportSave(device, new Date('2026-10-02T15:00:00Z'));
    expect(save).toMatchObject({ app: 'uplandin', version: 1, exportedAt: '2026-10-02T15:00:00.000Z' });
    expect(save.career.kennel.map(dog => dog.name)).toEqual(['Belle', 'Scout']);
    expect(save.settings).toEqual({ 'uplandin.3d.quality': 'high', 'uplandin.3d.touch.look': '1.4', 'uplandin.quick.v1': '{"areaId":"chukar-ridge"}' });

    // Round trip onto a fresh device.
    const read = parseSave(JSON.stringify(save));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    const fresh = memory();
    expect(applySave(read.save, fresh)).toBe(true);
    expect(loadCareer(fresh)).toEqual(loadCareer(device));
    expect(fresh.data['uplandin.3d.quality']).toBe('high');
    expect(fresh.data).not.toHaveProperty('uplandin.3d.preparation-update-draft.v1');
    expect(describeCareer(loadCareer(fresh))).toBe('Season 4 · 51 hunts · Belle, Scout');
  });

  it('refuses anything that is not a sound save, whole', () => {
    const save = exportSave(memory({ [CAREER_KEY]: JSON.stringify(careerWithHistory()) }));
    expect(parseSave('not json')).toEqual({ ok: false, message: 'That file isn’t an Uplandin save.' });
    expect(parseSave(JSON.stringify({ ...save, app: 'other-game' })).ok).toBe(false);
    expect(parseSave(JSON.stringify({ ...save, version: 2 }))).toMatchObject({ ok: false, message: expect.stringContaining('newer version') });
    expect(parseSave('x'.repeat(SAVE_MAX_BYTES + 1)).ok).toBe(false);
    const damaged = (career: object) => parseSave(JSON.stringify({ ...save, career }));
    expect(damaged({ ...save.career, kennel: 'nope' }).ok).toBe(false);
    expect(damaged({ ...save.career, kennel: [{ ...save.career.kennel[0], breedId: 'poodle' }] }).ok).toBe(false);
    expect(damaged({ ...save.career, activeDogId: 'dog-99' }).ok).toBe(false);
    expect(damaged({ ...save.career, date: { season: 0, week: 2 } }).ok).toBe(false);
    expect(damaged(['career']).ok).toBe(false);
    // Unknown settings and oversized values never ride along.
    const read = parseSave(JSON.stringify({ ...save, settings: { 'uplandin.3d.sound': 'off', 'evil.key': '1', 'uplandin.3d.sight': 'x'.repeat(20_000) } }));
    expect(read.ok && read.save.settings).toEqual({ 'uplandin.3d.sound': 'off' });
  });

  it('keeps a damaged journal entry from costing the career', () => {
    const save = exportSave(memory({ [CAREER_KEY]: JSON.stringify(careerWithHistory()) }));
    const read = parseSave(JSON.stringify({ ...save, career: { ...save.career, recentHunts: [...save.career.recentHunts!, { huntNumber: 'x' }] } }));
    expect(read.ok && read.save.career.recentHunts).toHaveLength(1);
  });

  it('carries only a valid mixer preference, omits malformed data and leaves an older save without it valid', () => {
    const career = careerWithHistory(), valid = serializeAudioMix({ master: .8, field: .6, music: .4 });
    expect(valid).toBe('{"master":0.8,"field":0.6,"music":0.4}');
    expect(readAudioMix('{"master":2,"field":-1,"music":"loud"}')).toEqual({ master: 1, field: 0, music: 1 });
    expect(readAudioMix('{not json')).toEqual(DEFAULT_AUDIO_MIX);
    expect(normalizeAudioMixSetting(valid)).toBe(valid);
    expect(normalizeAudioMixSetting('{"master":0.8,"field":0.6,"music":0.4,"extra":true}')).toBe(valid);
    expect(normalizeAudioMixSetting('{"master":0.8,"field":0.6}')).toBeNull();
    for (const bad of ['not json', '[]', 'null', JSON.stringify({ ...JSON.parse(valid), master: 2 }), JSON.stringify({ ...JSON.parse(valid), music: '1' })]) {
      expect(normalizeAudioMixSetting(bad), String(bad)).toBeNull();
    }

    const device = memory({ [CAREER_KEY]: JSON.stringify(career), [AUDIO_MIX_KEY]: valid, 'uplandin.3d.sound': 'off' });
    const save = exportSave(device);
    expect(save.settings[AUDIO_MIX_KEY]).toBe(valid);
    const read = parseSave(JSON.stringify(save));
    expect(read.ok && read.save.settings[AUDIO_MIX_KEY]).toBe(valid);
    if (!read.ok) return;
    const fresh = memory();
    expect(applySave(read.save, fresh)).toBe(true);
    expect(fresh.data[AUDIO_MIX_KEY]).toBe(valid);
    expect(fresh.data['uplandin.3d.sound']).toBe('off');
    expect(readAudioMix(fresh.data[AUDIO_MIX_KEY])).toEqual({ master: .8, field: .6, music: .4 });

    // A damaged or oversized mixer value never rides along or replaces a local mix.
    for (const bad of ['not json', '[]', JSON.stringify({ ...JSON.parse(valid), master: 99 }), 'x'.repeat(16_001)]) {
      const clean = parseSave(JSON.stringify({ ...save, settings: { [AUDIO_MIX_KEY]: bad, 'uplandin.3d.sound': 'off', 'evil.key': '1' } }));
      expect(clean.ok && clean.save.settings, bad.slice(0, 30)).toEqual({ 'uplandin.3d.sound': 'off' });
      const exported = exportSave(memory({ [CAREER_KEY]: JSON.stringify(career), [AUDIO_MIX_KEY]: bad }));
      expect(exported.settings).toEqual({});
    }
    const existing = memory({ [AUDIO_MIX_KEY]: valid });
    const damagedImport = parseSave(JSON.stringify({ ...save, settings: { [AUDIO_MIX_KEY]: 'broken' } }));
    expect(damagedImport.ok && applySave(damagedImport.save, existing)).toBe(true);
    expect(existing.data[AUDIO_MIX_KEY]).toBe(valid);

    // Older saves without a mixer import normally and keep an existing local mix.
    const older = parseSave(JSON.stringify({ ...save, settings: { 'uplandin.3d.sound': 'off', 'uplandin.3d.quality': 'lite' } }));
    expect(older.ok && older.save.settings).toEqual({ 'uplandin.3d.sound': 'off', 'uplandin.3d.quality': 'lite' });
    if (older.ok) {
      const upgraded = memory({ [AUDIO_MIX_KEY]: valid });
      expect(applySave(older.save, upgraded)).toBe(true);
      expect(upgraded.data[AUDIO_MIX_KEY]).toBe(valid);
      expect(upgraded.data['uplandin.3d.quality']).toBe('lite');
    }

    // Programmatic imports cannot add unknown keys or write a malformed mixer string.
    const injected: SaveFile = { ...save, settings: { ...save.settings, [AUDIO_MIX_KEY]: 'broken', 'evil.key': 'x' } };
    const target = memory();
    expect(applySave(injected, target)).toBe(true);
    expect(target.data[AUDIO_MIX_KEY]).toBeUndefined();
    expect(target.data['evil.key']).toBeUndefined();
  });

  it('exports an empty career from a new device, and names the file by the day', () => {
    const save = exportSave(memory());
    expect(save.career.kennel).toEqual([]);
    expect(parseSave(JSON.stringify(save)).ok).toBe(true);
    expect(describeCareer(save.career)).toBe('No career yet');
    expect(saveFileName(new Date(2026, 9, 2))).toBe('uplandin-save-2026-10-02.json');
  });
});
