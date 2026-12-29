# Dog art style study: smooth or faceted

**September 29, 2026 (design pass 2 the same day)**

Uplandin has two dog presentations. The GSP uses the smooth, skinned single-mesh generator (`generatedGsp.ts`). The English Setter uses the faceted, articulated low-poly sculpt (`subsystems/dog.ts`). Because each breed existed in only one style, the two styles could not be compared fairly. This pass builds each breed in both styles, adds a style switch, and applies the same search and locomotion changes to all four dogs.

> **December 28, 2026: superseded in the field.** All three breeds now wear sculpted, baked bodies (below), so the smooth and faceted looks described here are only what a dog falls back to if its file cannot be loaded. The simulation, gaits and skeleton in this study are unchanged.

## Sculpted dogs (December 28, 2026)

Made by `tools3d/assets/dogs/build_dogs.py` in the order a character artist would work:

1. **Sculpt.** Form, then hair, as one closed surface of three to four million triangles a dog. The Griffon's face, beard and ears carry some 3,700 separate locks; the setter's ears, chest, belly, legs and tail are feathered the same way.
2. **Retopologise.** An even quad mesh whose loops run round the limbs. The head hardly bends, so it spends triangles where the face turns instead; hanging hair is a mesh of its own. High draws 34,000 to 39,000 triangles a dog and Lite 7,000 to 8,000.
3. **Bake.** The sculpt's relief, crevices and lock tones go onto one atlas (2048 High, 1024 Lite).
4. **Bind.** Weights are softened over the unbroken skin, on the skeleton in `generatedGsp.ts`.

`src/three/dogs/dogSculpt.ts` loads the files and `dogCoat.ts` paints every coat. `test/dogSculpt.test.ts` fails if a skin has a hole, a leg is missing, or a seam's two sides follow different bones: the quad flow can do all three, and only a bent joint shows it.

## How to compare

- **Pose bench:** `tools3d/dog-comparison.html` shows a 2×2 grid: GSP and English Setter, each in the smooth and faceted styles, on the same ground, light and camera. `layout=smooth|faceted|gsp|english-setter` narrows the grid, and `zoom=1.5` moves the camera closer. Each panel has a Play link into Quail Fields.
- **In the field:** `index3d.html?dogstyle=smooth` or `?dogstyle=faceted` applies one style to every dog, including a brace. Without the parameter each breed keeps its current default (smooth GSP, faceted Setter).
- **From the menus:** hunt preparation → **Dog** step. The live turntable has **Smooth / Faceted / Compare both**; Compare shows your chosen breed and coat in both styles side by side. The same setting is under Settings on the home screen and in preparation. The choice is remembered in `uplandin.3d.dogstyle` and applies to every dog.

## Design pass 2: both styles redesigned

The first pass mostly carried the smooth GSP's look over to the setter. The second pass redesigns the anatomy, silhouette, markings and shading of both styles.

### Smooth style (both breeds, `dogs/generatedGsp.ts`)

- **Head carriage:** the neck is re-authored to rise to a head carried well above the withers, instead of level with the back. Running gaits lower it into a working reach; point and pickup still solve from the raised carriage.
- **Trunk:** more compact behind the ribcage (a GSP is barely longer than tall, a setter a little longer). It has a tucked loin, a short sloping croup, a high tail set and withers as the top of the outline. The hind hip and tail joints move with the shortened loin.
- **Legs:**
  - Fore: pastern, wrist knob, a tapering cannon, forearm muscle below the elbow, olecranon, upper arm, point of shoulder and scapula.
  - Hind: metatarsus, point of hock, gaskin, stifle, a broad first thigh and hip.
  - Setter feathering deepens only the rear edge.
- **Shading:** baked contact occlusion darkens the underside, the inner limbs and the armpit and groin creases. A soft sky rim separates the silhouette from grass and sky. Both are in the one existing material.
- **Details:**
  - The GSP's docked tail tapers to a thick, blunt tip rather than a needle.
  - Feet are compact and arched.
  - The setter's brisket feathering is a broad apron instead of a spike.
- **Smooth English Setter:**
  - **Head:** the GSP head surface reshaped into a setter conformation (`setterHeadVertex`): longer skull, stop, square muzzle, low-set feathered ears.
  - **Furnishings and tail:** brisket, belly, forearm and thigh furnishings, and a long flag tail held high on point.
  - **Coat:** a belton shader for all five coats.

### Faceted style (both breeds, `dogs/facetedSculpt.ts` + `subsystems/dog.ts`)

The rig, gaits, contact solver and pivots are unchanged. The geometry is rebuilt:

- **Construction:** continuous eight-sided anatomical sections replace stacked hex boxes. Authored landmarks are refined with smooth in-between sections, so the planes are even and deliberate. The result is a keeled brisket, raised scapular planes, a crested neck, a sloping croup, muscled upper limbs, tapering cannons, faceted joint knuckles and domed feet.
- **Heads:** new heads for each breed, built from a side-profile table: occiput, flat skull, cheeks, brow, stop, and a square muzzle with flews. They have a separate nose, eyes with a lid facet, and folded two-plane ears (the setter's with a fringe).
- **Tails:** the GSP has a docked, tapering tail. The setter has a shorter pole with a lens-shaped feathered flag.
- **Setter furnishings:** feathering is built as thin lenses instead of jagged shards.
- **Markings:** painted per facet quad from a body-space pattern, so markings step along the facet grid in clean blocks:
  - GSP liver plates, saddle and tail set
  - roan facet variation
  - belton hood and ears
  - tricolour tan points
- **Ticking and flecks:** small diamonds laid flush inside facets.
- **Legs:** lower-leg tone is close to the coat instead of reading as stockings.
- **Shading:** the lee-side shade of the faceted coat shader is lifted (tint and core-shadow terms), so the far side reads as shade rather than slate grey.

## Search and movement (shared simulation, all dogs)

Measured with a handler walking a public trail at 1.5 m/s for three minutes, without birds and at level 7. Before → after:

| Property / breed | Ahead of handler | Behind > 5 m | Line crossings / min | Path turns > 6 rad/s |
|---|---|---|---|---|
| Quail Fields · GSP | 94% → 99% | 1% → 0% | 4.8 → 5.5 | 9.9% → 0% |
| Quail Fields · Setter | 93% → 100% | 2% → 0% | 2.1 → 4.8 | 7.3% → 0% |
| Sharptail · GSP | 76% → 95% | 14% → 2% | 4.8 → 5.5 | 4.0% → 0% |
| Sharptail · Setter | 83% → 99% | 8% → 0% | 4.5 → 5.5 | 2.9% → 0% |
| Chukar · GSP | 74% → 96% | 11% → 2% | 3.8 → 7.2 | 2.3% → 0% |
| Chukar · Setter | 82% → 98% | 9% → 0% | 3.8 → 4.5 | 2.9% → 0% |
| Pheasant · GSP | 57% → 57% | 10% → 12% | 4.8 → 6.5 | 17.8% → 0% |
| Pheasant · Setter | 51% → 53% | 14% → 17% | 5.5 → 5.1 | 14.4% → 0% |

- **Search momentum** (`Dog.advanceSearch`): a running dog brakes in proportion to how hard it must turn, sweeps through the turn on a speed-dependent radius (about 10 m/s² of lateral acceleration), and accelerates out. Before, 7–18% of running frames were near-instant pivots at 7.7 rad/s. Steering still decides where the dog goes; only the path is physical. Legacy screen-space search is unchanged.
- **Quartering the handler's front:** the dog tracks the handler's direction of travel. Cover-beat choice prefers ground ahead of that line and swings to the opposite side after each beat. When no cover is in reach, the open-ground sweep becomes long casts across the front. Only public habitat is ordered this way; hidden birds are never read.
- **Pheasant:** its deliberate rim-and-run local search keeps its existing behaviour relative to the handler.

## Verification

- **Tests:** new tests are `test/generatedSetter.test.ts`, `test/dogStyle.test.ts`, `test/fieldQuartering.test.ts` and `test/facetedSculpt.test.ts`. The pickup clearance test now measures the nose from the head joint's bind position, because the raised head carriage moves it. `reachableCoverSearch` now allows 1.5 s for the two wind entries to separate, because the dog curves onto its cast line instead of snapping onto it.
- **Build:** TypeScript and the production build pass.
- **Visual review:** headless staged captures (bench and capture-mode field). They are not frame-rate or physical-device evidence.
- **Bench options:** `tools3d/dog-comparison.html` also takes `layout=gsp-smooth|setter-smooth|gsp-faceted|setter-faceted`, `view=rear|rear-quarter` and `focus=head|feet` for close review.
- **Menu thumbnails:** the dog pictures (`public/art/menus3d/dogs/*.webp`) still show the old models and should be re-rendered once a style is chosen.

## Menus and dog selection (September 29, 2026)

Hunt preparation is rebuilt as four steps — **Ground, Dog, Gear, Day** — with a rail that summarises each choice and a launch bar that always shows the whole outing.

- **Dog step:** a live 3D turntable (`src/three/dogPreview.ts`) runs the real field renderers on a small sunlit stage. Drag to turn; Standing / On point / Trotting / Running. A second dog appears beside the first.
- **Breeds in 3D:** only the GSP and English Setter have models, so only they are offered for 3D hunts. Existing career dogs of other breeds still hunt (with the setter body, labelled on their kennel card). The classic 2D view keeps all eleven breeds.
- **Coats:** every modelled breed shows coat swatches drawn from the model palettes. Quick hunts save `coatId` / `coat2Id`; career dogs save `coatId` on the kennel dog (`commitDogCoat`). Launch links carry `coat` and `coat2`.
- **Portraits:** `public/art/menus3d/dogs/<breed>-<style>[-<coat>].webp`, rendered from the same preview with `tools3d/dog-portrait.html`. They stand in while WebGL loads (or if it is unavailable) and appear on the home screen and the field arrival card.
- **Picking the house style:** in `src/three/dogs/dogStyle.ts`, set both `DEFAULT_DOG_STYLE` entries to the chosen style and set `DOG_STYLE_SELECTABLE = false`. Every style control disappears and stored choices are ignored; the Compare button goes with it.

## Deciding

- **Smooth:** reads as a grounded, naturalistic animal at play distance. Adding a breed is mostly a head transform, furnishings and a coat shader on one skeleton.
- **Faceted:** after pass 2 it is a coherent low-poly style with a strong graphic identity. The facet-block markings and flecks read clearly in grass, and its whole sculpt is data-driven section tables, which also makes new breeds cheap.

Choose after playing both in the field.

## How the dogs move

The skeleton has 31 bones. The back bends at three joints (spine, loin,
pelvis), the tail at four, and each ear has a tip. The sculpted `.bin` files
do not carry these joints: `generatedSpine.ts` shares the old body, tail and
ear weights along them when a body is put on, so the plain and the sculpted
dogs move alike and the files need no rebake.

- `generatedGaitBody.ts` holds the body curves for each gait: pitch, heave,
  loin, hip roll, sway, yaw, nod and tail.
- `generatedFieldMotion.ts` bends the back into turns, steadies the head, and
  carries an airborne paw through a stop or a change of gait.
- `generatedFollowThrough.ts` is what trails behind: a sprung tail that
  stiffens on point, and the swing of feathering, ears and beard. The hair
  moves in the coat's vertex shader (`dogCoat.ts`), not on bones.
- `generatedPickupReach.ts` lowers the chest about the hips to reach a bird.
  The neck and head keep their lengths, so the collar stays put.
- `generatedVitality.ts` breathes at the flanks.

Down a slope the dog walks its paws in to a bird it cannot reach, and holds
that step until the bird is up, so its chest stays off the ground.

## What makes it seem alive

- `generatedCharacter.ts` is the dog's mind for show: blinks, where its eyes
  wander, ears, panting, sniffing, looking back at you, shaking off, and how it
  stands each point. It is seeded, so a replay looks the same. It never touches
  the hunt.
- Every point differs: which paw is up (sometimes neither), how low it sets,
  how far the head turns to the scent. The first of a hunt is the classic one.
- `generatedTongue.ts` and `generatedSpray.ts` are the tongue of a panting dog
  and the water off a wet one. Neither is drawn until it is wanted.
- `subsystems/dogPraise.ts` is "Good dog": E, the pad's A or a tap, when the dog
  stands beside you.
- Muscles bunch and slide in the coat's vertex shader (`MUSCLE` in
  `dogCoat.ts`); `BUILD` says how plainly for each breed.

## Long hair and the collar

The setter's feathering and the griffon's wisps are ribbons, laid by
`tools3d/assets/dogs/cards.py` and painted by `dogHairCards.ts`. To change only
the ribbons, run `cards.py` on a built dog (about 15 seconds). Long hair, the
collar's metal and the bell are extra meshes on the same bones. **Always bind
them with the skin's own `bindMatrix`.** The dog is often dressed while already
out in the field, and a bare `bind(skeleton)` takes that pose for the rest pose
and throws the body off its bones. The bell and buckle are High only.
