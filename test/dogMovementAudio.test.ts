import { afterEach, describe, expect, it, vi } from 'vitest';
import { DOG_MOVE_RATE, dogMoveLevel } from '../src/three/sound/stepSounds';

function fakeAudio() {
  const nodes: any[] = [];
  const param = (value = 0) => ({ value, setValueAtTime: vi.fn(), setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn(),
    linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() });
  const node = (kind: string, extra: object = {}) => {
    const n: any = { kind, gain: param(1), pan: param(0), frequency: param(), Q: param(), positionX: param(), positionY: param(), positionZ: param(),
      threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(), buffer: null,
      onended: null, connect: vi.fn((to: any) => to), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(), ...extra };
    nodes.push(n); return n;
  };
  vi.stubGlobal('AudioContext', class {
    state = 'running'; currentTime = 0; sampleRate = 48000; destination = { kind: 'destination' };
    createGain() { return node('gain'); }
    createDynamicsCompressor() { return node('limiter'); }
    createBufferSource() { return node('source'); }
    createStereoPanner() { return node('stereo'); }
    createBuffer(channels: number, length: number, rate: number) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { numberOfChannels: channels, length, sampleRate: rate, duration: length / rate, getChannelData: (index: number) => data[index] };
    }
  });
  return nodes;
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.resetModules(); });

describe('the working dog on the ground', () => {
  it('plays one short panned phrase with surface/gait weight, then releases every node on end', async () => {
    const nodes = fakeAudio(), audio = await import('../src/audio');
    const random = vi.spyOn(Math, 'random').mockImplementation(() => { throw Error('No shared randomness'); });
    audio.playDogMovement('rock', 'trot', .09, .4);
    expect(random).not.toHaveBeenCalled();
    expect(nodes.filter(n => n.kind === 'source')).toHaveLength(1);
    expect(nodes.filter(n => n.kind === 'stereo')).toHaveLength(1);
    const source = nodes.find(n => n.kind === 'source'), routing = nodes.find(n => n.kind === 'stereo');
    expect(source.buffer.sampleRate).toBe(DOG_MOVE_RATE);
    expect(source.buffer.duration).toBeLessThan(.27);
    expect(routing.pan.value).toBe(.4);
    expect(routing.connect.mock.calls[0][0].kind).toBe('gain');
    const level = nodes.filter(n => n.kind === 'gain').at(-1);
    expect(level.gain.value).toBeCloseTo(.09 * dogMoveLevel('rock', 'trot'), 8);
    expect(source.start).toHaveBeenCalledOnce();
    source.onended();
    expect(source.disconnect).toHaveBeenCalledOnce();
    expect(level.disconnect).toHaveBeenCalledOnce();
    expect(routing.disconnect).toHaveBeenCalledOnce();
  });

  it('cycles a bounded set of different textures for the same ground and clamps location', async () => {
    const nodes = fakeAudio(), audio = await import('../src/audio');
    const heard: number[][] = [];
    const play = (pan: number) => {
      audio.playDogMovement('cover', 'run', .09, pan);
      const created = nodes.filter(n => n.kind === 'source').length;
      expect(created).toBeGreaterThan(0);
      const source = nodes.filter(n => n.kind === 'source').at(-1);
      const routing = nodes.filter(n => n.kind === 'stereo').at(-1);
      heard.push(Array.from(source.buffer.getChannelData(0)));
      source.onended();
      return routing.pan.value;
    };
    expect(play(4)).toBe(1);
    expect(play(-4)).toBe(-1);
    expect(play(Number.NaN)).toBe(0);
    expect(play(0)).toBe(0);
    expect(heard[0]).not.toEqual(heard[1]);
    expect(heard[1]).not.toEqual(heard[2]);
    expect(heard[3]).toEqual(heard[0]);
    // One output bus, one source, one panner and one level per phrase; no stale graph.
    expect(nodes.filter(n => n.kind === 'stereo')).toHaveLength(4);
    expect(nodes.filter(n => n.kind === 'source')).toHaveLength(4);
  });

  it('stays completely silent and allocates no graph while muted, then resumes', async () => {
    const nodes = fakeAudio(), audio = await import('../src/audio');
    audio.setAudioEnabled(false);
    audio.playDogMovement('grass', 'trot', .09, .2);
    expect(nodes).toHaveLength(0);
    audio.setAudioEnabled(true);
    audio.playDogMovement('grass', 'trot', .09, .2);
    expect(nodes.filter(n => n.kind === 'source')).toHaveLength(1);
    const source = nodes.find(n => n.kind === 'source'), routing = nodes.find(n => n.kind === 'stereo');
    const level = nodes.filter(n => n.kind === 'gain').at(-1);
    source.onended();
    expect(source.disconnect).toHaveBeenCalledOnce();
    expect(level.disconnect).toHaveBeenCalledOnce();
    expect(routing.disconnect).toHaveBeenCalledOnce();
  });
});
