# First-hunt trail evidence

**Player question.** If I walk the marked property trail while my dog searches, how often does the dog establish a first point in a ten-minute hunt, and how does that compare with staying near the dog?

These are scripted, headless proxy runs, not human play. Both hunters use the same point routine (walk to a spot ahead of a pointing dog) and walk at 2.0 m/s. They differ while the dog is quartering or searching. The `follow` bot stays within 20 m of the dog. The `trail` bot walks the authored property trail. Trails are visible in the world and on the default survey map. Results cover one setup (Quail Fields, South Gate, GSP level 1, balanced challenge, medium range, no shooting), a 600 s cap, and default public assists.

## Results

Discovery used seeds 1001–1030 (30 seeds, 60 runs). Fresh holdout used seeds 2001–2060 (60 seeds, 120 runs), declared before running and disjoint from discovery. Each seed runs both strategies on the same seeded day (wind and weather paired, zero mismatches). All runs completed without errors.

| Set | Strategy | First point ≤ 180 s | First point > 180 s to 600 s | No point within 600 s |
|---|---|---:|---:|---:|
| Discovery (30 pairs) | follow | 22/30 | 4/30 | 4/30 |
| Discovery (30 pairs) | trail | 26/30 | 4/30 | 0/30 |
| Fresh holdout (60 pairs) | follow | 46/60 | 7/60 | 7/60 |
| Fresh holdout (60 pairs) | trail | 41/60 | 19/60 | 0/60 |

**Event and censoring.** A first point is the dog's first transition into the `pointing` state, stored as `firstPointS` by `tools3d/huntlab/harness.mjs` and sampled at 30 Hz. An outing ends at 600 s. An outing with no point by then is counted under "No point within 600 s" and is censored at 10 minutes. It is not assigned a point time. Buckets use the recorded `firstPointS` (rounded to 0.1 s).

**Secondary.** Outings whose longest gap without a scent, point, or flush contact exceeded 300 s, including the opening walk and closing tail. Discovery follow 12/30 and trail 7/30. Holdout follow 28/60 and trail 17/60.

## What this supports

On discovery, trail had more first points by 3 minutes (26 vs 22) and no outings without a point (0 vs 4). On holdout, the early-point edge did not hold (41 vs 46), while trail again had no outings without a point (0 vs 7) and fewer long no-contact gaps (17 vs 28).

This supports only a setup-specific, scripted difference in whether a dog points at all and in long dry gaps. It does not establish how human players perform, how other grounds, dogs, levels, assists, or days behave, or any effect on shooting and retrieval. Raw JSONL traces from the two temporary runs are not stored in this repo.

## Reproduce

From the repo root, with dependencies installed (recorded with Node 22.17.0 and the current checkout). The harness writes only a temporary Vite cache outside the repo. Each array is `[first point ≤ 180 s, > 180 s to 600 s, no point within 600 s]`.

```bash
node --input-type=module <<'NODE'
import { runHunt, close } from './tools3d/huntlab/harness.mjs'
const cfg = { root: process.cwd(), area: 'quail-fields', drop: 'south-gate', breed: 'gsp',
  level: 1, wind: 'random', weather: 'random', seconds: 600, challenge: 'balanced',
  range: 'medium', shoot: false }
const sets = { discovery: [1001, 1030], holdout: [2001, 2060] }
console.warn = () => {}
for (const [name, [first, last]] of Object.entries(sets)) {
  const count = { follow: [0, 0, 0], trail: [0, 0, 0] }
  const seeds = Array.from({ length: last - first + 1 }, (_, i) => first + i)
  for (const seed of seeds) for (const hunter of ['follow', 'trail']) {
    const { firstPointS } = await runHunt({ ...cfg, seed, hunter })
    count[hunter][firstPointS == null ? 2 : firstPointS <= 180 ? 0 : 1]++
  }
  console.log(name, count)
}
await close()
NODE
```

Expected output.

```text
discovery { follow: [ 22, 4, 4 ], trail: [ 26, 4, 0 ] }
holdout { follow: [ 46, 7, 7 ], trail: [ 41, 19, 0 ] }
```
