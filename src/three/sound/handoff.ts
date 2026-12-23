import { Biquad, fadeTail, modes, noiseSource, normalize, type Mode } from './dsp';

/**
 * The dog's return at close quarters: the handler takes the bird.
 *
 * One short, dry cue made of the small physical contacts at a handoff: a
 * canvas cuff brushing feathers, a few quick wing-feather rustles, a soft
 * leather/outerwear settle and two tiny collar-tag touches. It is deliberately
 * not a bell ring, beeper, chime or reward jingle; it sits in the same
 * physical palette as the dog's collar and the field's dry cover.
 */
export const HANDOFF_RATE = 44100;
export const HANDOFF_SECONDS = .32;

/** A tag/pinch of outerwear around each collar pitch; each dog has its own. */
const TAG_PITCHES = [2520, 2860, 2230] as const;
const TAG_RATIOS = [[1, .017, .055], [1.47, .011, .032], [2.13, .007, .017]] as const;

/** One take of a bird by the handler: deterministic per dog slot and variant. */
export function synthesizeHandoff(slot: number, seed = 1): Float32Array {
  const rate = HANDOFF_RATE, length = Math.ceil(HANDOFF_SECONDS * rate), out = new Float32Array(length);
  const dogSlot = Math.abs(Math.trunc(slot)) % TAG_PITCHES.length;
  const vary = noiseSource((seed ^ 0x51f15e3d ^ Math.imul(dogSlot + 1, 0x9e3779b1)) >>> 0);
  const nudge = (amount: number) => 1 + vary() * amount;
  const tag = TAG_PITCHES[dogSlot] * nudge(.025);

  // The handler's cuff and sleeve meet feathers and canvas: a soft mid swell,
  // then a smaller dry brush as the bird changes hands.
  const cuffNoise = noiseSource(seed * 31 + dogSlot * 997 + 11);
  const cuffLow = new Biquad('bandpass', 520 * nudge(.07), .7, rate), cuffAir = new Biquad('bandpass', 1650 * nudge(.07), .85, rate);
  const cuffStart = Math.round(.005 * rate), cuffLength = Math.round(.12 * rate);
  for (let n = 0; n < cuffLength && cuffStart + n < length; n++) {
    const t = n / rate, env = Math.min(1, t / .008) * Math.exp(-t / .052);
    const sample = cuffNoise();
    out[cuffStart + n] += (cuffLow.run(sample) * .75 + cuffAir.run(sample) * .46) * env * .36;
  }
  const brushNoise = noiseSource(seed * 17 + dogSlot * 131 + 3);
  const brush = new Biquad('bandpass', 980 * nudge(.09), .9, rate), brushAir = new Biquad('highpass', 2500 * nudge(.08), .65, rate);
  const brushStart = Math.round(.038 * rate), brushLength = Math.round(.14 * rate);
  for (let n = 0; n < brushLength && brushStart + n < length; n++) {
    const t = n / rate, env = Math.min(1, t / .011) * Math.exp(-t / .06);
    const sample = brushNoise();
    out[brushStart + n] += (brush.run(sample) * .8 + brushAir.run(sample) * .18) * env * .24;
  }

  // Feather edges let go in a handful of tiny dry flutters, not a wingbeat.
  const featherTimes = [.014, .032, .054, .075, .098] as const;
  for (let i = 0; i < featherTimes.length; i++) {
    const at = featherTimes[i] + Math.abs(vary()) * .011;
    const puffs = 1 + (vary() > 0 ? 1 : 0);
    const noise = noiseSource(seed * 53 + dogSlot * 71 + i * 19 + 7);
    for (let puff = 0; puff < puffs; puff++) {
      const when = at + puff * (.006 + Math.abs(vary()) * .004);
      const first = Math.round(when * rate), count = Math.round((.013 + Math.abs(vary()) * .01) * rate);
      const band = new Biquad('bandpass', (3000 + Math.abs(vary()) * 1900) * nudge(.06), 1.5 + Math.abs(vary()) * .7, rate);
      const strength = (i === 0 ? .2 : i === 3 ? .15 : .11) * nudge(.22);
      for (let n = 0; n < count && first + n < length; n++) {
        const x = n / count, env = Math.sin(Math.PI * Math.min(1, x * 1.35)) ** 1.5 * Math.exp(-x * 2.3);
        out[first + n] += band.run(noise()) * env * strength;
      }
    }
  }

  // A soft leather/glove settle under the feathers gives the take its weight.
  modes(out, rate, .003 + Math.abs(vary()) * .004, [
    { frequency: 148 * nudge(.05), decay: .028, gain: .09 },
    { frequency: 306 * nudge(.05), decay: .019, gain: .055 },
  ]);
  // Two quiet tinkles of the collar tag against the handler's cuff.
  const tagGain = .78 + Math.abs(vary()) * .3;
  const tagModes: Mode[] = TAG_RATIOS.map(([ratio, decay, gain]) => ({ frequency: tag * ratio, decay, gain }));
  modes(out, rate, .034 + Math.abs(vary()) * .008, tagModes, tagGain);
  modes(out, rate, .074 + Math.abs(vary()) * .01, tagModes.map(m => ({ ...m, frequency: m.frequency * 1.006 })), tagGain * .42);

  return fadeTail(normalize(out, .72), rate, .035);
}
