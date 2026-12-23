import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUDIO_ENABLED_EVENT, AUDIO_MIX_EVENT } from '../src/game/audioMix';

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

function fakeAudio() {
  const nodes: any[] = [];
  const param = (value = 0) => ({ value, setValueAtTime: vi.fn(), setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn(),
    linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() });
  const node = (kind: string, extra: object = {}) => {
    const n: any = { kind, gain: param(1), frequency: param(), Q: param(), pan: param(), positionX: param(), positionY: param(), positionZ: param(),
      threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(),
      onended: null, connect: vi.fn((to: any) => to), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(), ...extra };
    nodes.push(n); return n;
  };
  vi.stubGlobal('AudioContext', class {
    state = 'running'; currentTime = 3; sampleRate = 48000; destination = { kind: 'speakers' };
    createGain() { return node('gain'); }
    createConvolver() { return node('room'); }
    createDynamicsCompressor() { return node('limiter'); }
    createBufferSource() { return node('source'); }
    createBuffer(channels: number, length: number, rate: number) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { numberOfChannels: channels, length, sampleRate: rate, duration: length / rate, getChannelData: (i: number) => data[i] };
    }
  });
  return nodes;
}

const storage = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial));
  vi.stubGlobal('localStorage', { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } });
  return data;
};

describe('the listen controls', () => {
  it('defaults to full master, field and music without writing storage on read', async () => {
    const data = storage(), audio = await import('../src/audio');
    expect(audio.DEFAULT_AUDIO_MIX).toEqual({ master: 1, field: 1, music: 1 });
    expect(audio.getAudioMix()).toEqual({ master: 1, field: 1, music: 1 });
    expect(audio.getAudioMix()).not.toBe(audio.getAudioMix());
    expect(data.size).toBe(0);
    expect(typeof AudioContext).toBe('undefined');
  });

  it('clamps changes, ignores invalid fields and survives a reload from storage', async () => {
    const data = storage(), audio = await import('../src/audio');
    expect(audio.setAudioMix({ field: .4 })).toEqual({ master: 1, field: .4, music: 1 });
    expect(data.get(audio.AUDIO_MIX_KEY)).toBe(JSON.stringify({ master: 1, field: .4, music: 1 }));
    expect(audio.setAudioMix({ master: 2, field: -1, music: Number.NaN })).toEqual({ master: 1, field: 0, music: 1 });
    expect(audio.setAudioMix({ field: 'half' as unknown as number })).toEqual({ master: 1, field: 0, music: 1 });

    vi.resetModules();
    const reloaded = await import('../src/audio');
    expect(reloaded.getAudioMix()).toEqual({ master: 1, field: 0, music: 1 });
  });

  it('defers storage writes while a slider drags, then persists the settled value', async () => {
    const data = storage(), audio = await import('../src/audio');
    expect(audio.setAudioMix({ master: .4, field: .55 }, false)).toEqual({ master: .4, field: .55, music: 1 });
    expect(audio.getAudioMix()).toEqual({ master: .4, field: .55, music: 1 });
    expect(data.size).toBe(0);
    expect(audio.setAudioMix({ field: .6 })).toEqual({ master: .4, field: .6, music: 1 });
    expect(data.get(audio.AUDIO_MIX_KEY)).toBe('{"master":0.4,"field":0.6,"music":1}');
  });

  it('accepts live settings events after the engine loads, without persisting or trusting bad payloads', async () => {
    const data = storage(), win = new EventTarget();
    vi.stubGlobal('window', win); vi.resetModules();
    const audio = await import('../src/audio');
    win.dispatchEvent(new CustomEvent(AUDIO_MIX_EVENT, { detail: { master: .35, field: .5, music: .25 } }));
    expect(audio.getAudioMix()).toEqual({ master: .35, field: .5, music: .25 });
    expect(data.size).toBe(0);
    win.dispatchEvent(new CustomEvent(AUDIO_MIX_EVENT, { detail: { master: 5, field: -2, music: Number.NaN } }));
    expect(audio.getAudioMix()).toEqual({ master: 1, field: 0, music: .25 });
    win.dispatchEvent(new CustomEvent(AUDIO_MIX_EVENT, { detail: 'bad' }));
    expect(audio.getAudioMix()).toEqual({ master: 1, field: 0, music: .25 });

    const nodes = fakeAudio(); audio.playShot('over-under', 'quail-fields');
    const master = nodes.find(n => n.kind === 'gain');
    win.dispatchEvent(new CustomEvent(AUDIO_ENABLED_EVENT, { detail: false }));
    expect(master.gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 3, .08);
    win.dispatchEvent(new CustomEvent(AUDIO_ENABLED_EVENT, { detail: true }));
    expect(master.gain.setTargetAtTime).toHaveBeenLastCalledWith(1, 3, .08);
    const calls = master.gain.setTargetAtTime.mock.calls.length;
    win.dispatchEvent(new CustomEvent(AUDIO_ENABLED_EVENT, { detail: 'off' }));
    expect(master.gain.setTargetAtTime).toHaveBeenCalledTimes(calls);
  });

  it('stays silent from a saved mute even if a gesture starts the engine, until the player unmutes', async () => {
    storage({ 'uplandin.3d.sound': 'off' });
    const win = new EventTarget(); vi.stubGlobal('window', win);
    const nodes = fakeAudio(); vi.resetModules();
    const audio = await import('../src/audio');
    expect(await audio.audioReady()).toBe(false);
    audio.playShot('over-under', 'quail-fields');
    expect(nodes).toHaveLength(0);
    win.dispatchEvent(new CustomEvent(AUDIO_ENABLED_EVENT, { detail: true }));
    expect(await audio.audioReady()).toBe(true);
    audio.playShot('over-under', 'quail-fields');
    expect(nodes.find(n => n.kind === 'gain')?.gain.value).toBe(1);
  });

  it('falls back safely from damaged storage and does not require storage to work', async () => {
    storage({ 'uplandin.3d.mix.v1': '{not json' });
    expect((await import('../src/audio')).getAudioMix()).toEqual({ master: 1, field: 1, music: 1 });
    vi.resetModules();
    vi.stubGlobal('localStorage', { getItem: () => { throw Error('denied'); }, setItem: () => { throw Error('full'); } });
    const audio = await import('../src/audio');
    expect(audio.getAudioMix()).toEqual({ master: 1, field: 1, music: 1 });
    expect(() => audio.setAudioMix({ master: .5 })).not.toThrow();
    expect(audio.getAudioMix().master).toBe(.5);
  });

  it('ties master, field and music to their own buses and keeps mute above the mix', async () => {
    const nodes = fakeAudio(), data = storage();
    vi.resetModules();
    const audio = await import('../src/audio');
    audio.setAudioMix({ master: .5, field: .25, music: .75 });
    const gainsAtStart = nodes.filter(n => n.kind === 'gain').length;
    expect(gainsAtStart).toBe(0);

    // First field output builds master, world and field trim; the report stays on master.
    audio.playShot('over-under', 'quail-fields');
    const fieldGains = nodes.filter(n => n.kind === 'gain');
    const [master, world, field] = fieldGains;
    expect(master.gain.value).toBe(.5); expect(field.gain.value).toBe(.25);
    expect(world.connect).toHaveBeenCalledWith(field);
    expect(field.connect).toHaveBeenCalledWith(master);
    const shot = nodes.find(n => n.kind === 'source' && n.buffer.numberOfChannels === 2);
    const shotLevel = shot.connect.mock.results[0].value;
    // The report bypasses the shot duck (world) but obeys the field mix.
    expect(shotLevel.connect).toHaveBeenCalledWith(field);

    // Music enters later through its own trim, then the shared master.
    audio.playReportSting('quiet');
    const music = nodes.filter(n => n.kind === 'gain').find(n => n.gain.value === .75);
    expect(music).toBeDefined();
    expect(music.connect).toHaveBeenCalledWith(master);
    // Dry guitar and the room's wet tail both pass through the user trim,
    // so Music = 0 silences the reverb tail as well as new notes.
    const roomIndex = nodes.findIndex(n => n.kind === 'room');
    expect(roomIndex).toBeGreaterThan(-1);
    expect(nodes[roomIndex + 1].kind).toBe('gain');
    expect(nodes[roomIndex + 1].connect).toHaveBeenCalledWith(music);

    audio.setAudioMix({ master: .4, field: .6, music: .8 });
    expect(master.gain.setTargetAtTime).toHaveBeenLastCalledWith(.4, 3, .03);
    expect(field.gain.setTargetAtTime).toHaveBeenLastCalledWith(.6, 3, .03);
    expect(music.gain.setTargetAtTime).toHaveBeenLastCalledWith(.8, 3, .03);

    // Master mute never rewrites the stored field/music levels.
    audio.setAudioEnabled(false);
    expect(master.gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 3, .08);
    expect(field.gain.setTargetAtTime).toHaveBeenLastCalledWith(.6, 3, .03);
    expect(music.gain.setTargetAtTime).toHaveBeenLastCalledWith(.8, 3, .03);
    audio.setAudioEnabled(true);
    expect(master.gain.setTargetAtTime).toHaveBeenLastCalledWith(.4, 3, .08);
    expect(JSON.parse(data.get('uplandin.3d.mix.v1')!)).toEqual({ master: .4, field: .6, music: .8 });
  });
});
