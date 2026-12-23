import { afterEach, describe, expect, it, vi } from 'vitest';
import { HANDOFF_RATE, HANDOFF_SECONDS, synthesizeHandoff } from '../src/three/sound/handoff';
import { peak, rms } from '../src/three/sound/dsp';
import { dogCollarGain, dogHandoffGain } from '../src/three/dogCollarAudio';

vi.mock('../src/three/sound/handoff', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/three/sound/handoff')>();
  return { ...actual, synthesizeHandoff: vi.fn(actual.synthesizeHandoff) };
});

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); vi.clearAllMocks(); });

function fakeAudio() {
  const nodes: any[] = [];
  const param = (value = 0) => ({ value, setValueAtTime: vi.fn(), setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn(),
    linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() });
  const node = (kind: string, extra: object = {}) => {
    const n: any = { kind, gain: param(1), frequency: param(), Q: param(), pan: param(), positionX: param(), positionY: param(), positionZ: param(),
      threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(),
      onended: null, connect: vi.fn((to: any) => to), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(), buffer: null, ...extra };
    nodes.push(n); return n;
  };
  vi.stubGlobal('AudioContext', class {
    state = 'running'; currentTime = 3; sampleRate = 48000; destination = {};
    createGain() { return node('gain'); }
    createPanner() { return node('pan'); }
    createBiquadFilter() { return node('filter'); }
    createDynamicsCompressor() { return node('limiter'); }
    createBufferSource() { return node('source'); }
    createBuffer(channels: number, length: number, rate: number) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { numberOfChannels: channels, length, sampleRate: rate, duration: length / rate, getChannelData: (i: number) => data[i] };
    }
  });
  return nodes;
}

describe('the handoff at the take', () => {
  it('is a short, soft, front-loaded physical cue, not a sustained tone or reward chime', () => {
    const render = () => synthesizeHandoff(0, 1);
    expect(render()).toEqual(render());
    const cue = render(), rate = HANDOFF_RATE;
    expect(cue.length).toBe(Math.ceil(HANDOFF_SECONDS * rate));
    expect(cue.every(Number.isFinite)).toBe(true);
    expect(peak(cue)).toBeCloseTo(.72, 5);
    expect(cue[0]).toBe(0); expect(Math.abs(cue.at(-1)!)).toBe(0);
    // The cuff, feathers and tag are done early; only a quiet, faded tail remains.
    expect(rms(cue, 0, Math.round(.2 * rate))).toBeGreaterThan(5 * rms(cue, Math.round(.25 * rate)));
    // Broadband transients rather than one ringing pitch: high crest, real high-frequency edges.
    const crest = peak(cue) / rms(cue);
    expect(crest).toBeGreaterThan(3.5);
    let edges = 0;
    for (let i = 1; i < cue.length; i++) edges += (cue[i] - cue[i - 1]) ** 2;
    expect(Math.sqrt(edges / (cue.length - 1))).toBeGreaterThan(.015);
    // Each dog has its own voice and variants differ; shared randomness is never touched.
    const random = vi.spyOn(Math, 'random').mockImplementation(() => { throw Error('shared RNG used'); });
    try {
      expect(synthesizeHandoff(0, 1)).not.toEqual(synthesizeHandoff(1, 1));
      expect(synthesizeHandoff(0, 1)).not.toEqual(synthesizeHandoff(0, 2));
      expect(synthesizeHandoff(2, 1)).not.toEqual(synthesizeHandoff(0, 1));
    } finally { random.mockRestore(); }
  });

  it('is close-range only, quieter than the near bell and silent past earshot', () => {
    expect(dogHandoffGain(0)).toBeCloseTo(.24, 5);
    expect(dogHandoffGain(2)).toBeLessThan(dogCollarGain('bell', 2));
    expect(dogHandoffGain(2)).toBeGreaterThan(.05);
    expect(dogHandoffGain(-5)).toBe(dogHandoffGain(0));
    for (let distance = 1; distance < 60; distance++) expect(dogHandoffGain(distance)).toBeLessThanOrEqual(dogHandoffGain(distance - 1));
    expect(dogHandoffGain(28)).toBe(0); expect(dogHandoffGain(500)).toBe(0);
    expect(dogHandoffGain(Number.NaN)).toBe(0); expect(dogHandoffGain(Infinity)).toBe(0);
  });

  it('plays at the dog, is cancellable once, stops on mute and never creates a loop', async () => {
    const nodes = fakeAudio(), audio = await import('../src/audio');
    const cue = audio.playHandoff(.09, { x: 2, y: 0, z: 3 }, 0)!;
    expect(cue.active).toBe(true);
    const panner = nodes.find(n => n.kind === 'pan'), source = nodes.find(n => n.kind === 'source');
    const outer = nodes.filter(n => n.kind === 'gain').find(n => n.gain.value === .09)!;
    expect(panner.panningModel).toBe('HRTF'); expect(panner.rolloffFactor).toBe(0);
    expect(panner.positionX.value).toBeCloseTo(2 / Math.sqrt(13), 5);
    expect(panner.positionZ.value).toBeCloseTo(3 / Math.sqrt(13), 5);
    expect(source.buffer.sampleRate).toBe(HANDOFF_RATE);
    expect(source.buffer.duration).toBeCloseTo(HANDOFF_SECONDS, 5);
    expect(source.loop).toBeFalsy(); expect(source.start).toHaveBeenCalledOnce();
    expect(outer.connect).toHaveBeenCalledWith(panner);
    const world = panner.connect.mock.calls[0][0];
    expect(world.kind).toBe('gain');
    expect(world.connect.mock.calls[0][0].kind).toBe('gain');
    source.onended();
    expect(cue.active).toBe(false);
    expect(panner.disconnect).toHaveBeenCalledOnce(); expect(outer.disconnect).toHaveBeenCalledOnce(); expect(source.disconnect).toHaveBeenCalledOnce();

    const second = audio.playHandoff(.09, { x: 0, y: 0, z: -1 }, 0)!;
    const secondSource = nodes.filter(n => n.kind === 'source').at(-1);
    audio.setAudioEnabled(false);
    expect(second.active).toBe(false);
    expect(secondSource.stop).toHaveBeenCalledOnce();
    expect(nodes.filter(n => n.kind === 'pan').at(-1).disconnect).toHaveBeenCalledOnce();
    const before = nodes.length;
    expect(audio.playHandoff(0, { x: 0, y: 0, z: -1 })).toBeUndefined();
    expect(nodes.length).toBe(before);
  });

  it('warms four handoff variants for each dog slot during idle time and reuses them', async () => {
    fakeAudio();
    const idle: ((deadline: { timeRemaining(): number }) => void)[] = [];
    vi.stubGlobal('requestIdleCallback', (work: (deadline: { timeRemaining(): number }) => void) => idle.push(work));
    const synth = vi.mocked(synthesizeHandoff), audio = await import('../src/audio');
    synth.mockClear();
    audio.prepareDogSounds(2);
    expect(synth).not.toHaveBeenCalled();
    while (idle.length) idle.shift()!({ timeRemaining: () => 0 });
    for (const slot of [0, 1]) {
      const calls = synth.mock.calls.filter(([who]) => who === slot);
      expect(calls).toHaveLength(4);
      expect(new Set(calls.map(([, seed]) => seed)).size).toBe(4);
    }
    synth.mockClear();
    audio.playHandoff(.09, { x: 0, y: 0, z: -1 }, 0);
    audio.playHandoff(.09, { x: 0, y: 0, z: -1 }, 1);
    expect(synth).not.toHaveBeenCalled();
  });
});

describe('carry and point hush', () => {
  it('closes the pant filter only for a bird in the mouth', async () => {
    const nodes = fakeAudio(), audio = await import('../src/audio');
    audio.playDogBreath('pant', .8, { x: 0, y: 0, z: -1 }, true);
    const filter = nodes.find(n => n.kind === 'filter'), panner = nodes.find(n => n.kind === 'pan'), source = nodes.find(n => n.kind === 'source');
    expect(filter.type).toBe('lowpass'); expect(filter.frequency.value).toBe(1150); expect(filter.Q.value).toBe(.55);
    expect(panner.connect).toHaveBeenCalledWith(filter);
    source.onended();
    expect(filter.disconnect).toHaveBeenCalledOnce(); expect(panner.disconnect).toHaveBeenCalledOnce();

    const filters = nodes.filter(n => n.kind === 'filter').length;
    audio.playDogBreath('pant', .8, { x: 0, y: 0, z: -1 }, false);
    expect(nodes.filter(n => n.kind === 'filter')).toHaveLength(filters);
    audio.playDogBreath('sniff', .5, { x: 0, y: 0, z: -1 }, true);
    expect(nodes.filter(n => n.kind === 'filter')).toHaveLength(filters);
  });

  it('ducks in-flight field calls at a point without touching launch wings or the collar', async () => {
    const nodes = fakeAudio(), audio = await import('../src/audio');
    audio.setFieldTension(1);
    audio.playBirdCall('raven', { distance: 60, direction: { x: 1, y: 0, z: 0 }, space: 'canyon', gain: .7 });
    const bus = nodes.find(n => n.kind === 'gain' && n.gain.value === 1 - audio.ACTIVE_CALL_DUCK)!;
    expect(bus).toBeDefined();
    const world = bus.connect.mock.calls[0][0];
    expect(nodes.find(n => n.kind === 'pan').connect).toHaveBeenCalledWith(bus);
    expect(bus.gain.setTargetAtTime).not.toHaveBeenCalled();

    audio.setFieldTension(.5);
    expect(bus.gain.setTargetAtTime).toHaveBeenLastCalledWith(1 - .5 * audio.ACTIVE_CALL_DUCK, 3, .35);
    audio.setFieldTension(1);
    expect(bus.gain.setTargetAtTime).toHaveBeenLastCalledWith(1 - audio.ACTIVE_CALL_DUCK, 3, .35);
    audio.setFieldTension(1); audio.setFieldTension(1);
    // A walking tension curve changes in small steps; repeated frames with an unchanged level do not reschedule.
    expect(bus.gain.setTargetAtTime).toHaveBeenCalledTimes(2);
    bus.gain.setTargetAtTime.mockClear();

    const beforeLaunch = nodes.filter(n => n.kind === 'pan').length;
    audio.playPheasantFlush(10, true, { x: 1, y: 0, z: 0 });
    const launchPans = nodes.filter(n => n.kind === 'pan').slice(beforeLaunch);
    expect(launchPans.length).toBeGreaterThan(0);
    expect(launchPans.every(p => p.connect.mock.calls[0][0] === world)).toBe(true);
    expect(bus.gain.setTargetAtTime).not.toHaveBeenCalled();

    const beforeBell = nodes.filter(n => n.kind === 'pan').length;
    audio.playDogCollar('bell', .1, { x: 1, y: 0, z: 0 }, 0);
    const bellPan = nodes.filter(n => n.kind === 'pan')[beforeBell];
    expect(bellPan.connect).toHaveBeenCalledWith(world);
    expect(bus.gain.setTargetAtTime).not.toHaveBeenCalled();
    audio.setFieldTension(0);
    expect(bus.gain.setTargetAtTime).toHaveBeenLastCalledWith(1, 3, .35);
  });
});
