# Woody kit authoring pipeline

The woody kit provides the shared low-poly brush and trees for the ground kit
(11 species × `high`, `lite`, `far`, 33 runtime GLBs). Geometry, colours,
seeds, far simplifications, species tables and manifest order have **one source
of truth**:

| File | Role |
| --- | --- |
| `woody_geometry.py` | Pure-Python geometry authoring module (standard library only; no `bpy`, `mathutils` or third-party packages). Edit species shapes and the manifest order here. |
| `direct.py` | Pure-Python GLB writer and verifier for the Red Plains trio (`sand-plum`, `shinnery`, `mesquite`). Imports `woody_geometry.py`; standard library only. The checked-in trio GLBs are byte-for-byte reproducible from it. |
| `build.py` | Blender entry point. Builds editable source objects for `assets/source/woody-kit/woody-kit.blend`, exports Blender glTF for the non-trio species, reuses `direct.py`'s writer for the trio so runtime bytes match the offline path, and merges the manifest deterministically. |
| `gallery.py` | Optional Blender Workbench contact sheet read back from the runtime GLBs. |
| `assets/source/woody-kit/woody-kit.blend` | Generated editable source scene: 33 species/detail roots and their meshes, arranged in a 9-column gallery. Updated by `build.py`; siblings are preserved during targeted updates. |
| `public/models/woody-kit/*.glb`, `manifest.json` | Runtime deliverables consumed by `src/three/groundKit/woodyKit.ts`. |

Do not copy geometry helpers into `build.py` or `direct.py`; both import
`woody_geometry.py`.

## Commands

All Blender work (and browser captures) goes through the machine's serialising
`tools3d/heavy.sh`. Do not install or commit third-party binaries in the repo;
use an existing Blender installation or official Blender/PyPI package in a
temporary environment outside the checkout.

### Offline Red Plains trio (no Blender)

```sh
# Regenerate the nine runtime GLBs and their manifest records.
python3 tools3d/assets/woody-kit/direct.py

# Re-emit in memory and fail if checked-in GLBs or manifest records are stale
# (also runs under test/woodyKitAssets.test.ts). Writes nothing.
python3 tools3d/assets/woody-kit/direct.py --check

# One species, or a staging directory for review.
python3 tools3d/assets/woody-kit/direct.py --species mesquite
python3 tools3d/assets/woody-kit/direct.py --out /tmp/woody-kit-review
```

`direct.py --species` accepts only `sand-plum`, `shinnery` and `mesquite`;
other species need Blender's glTF exporter via `build.py`.

### Targeted Blender update preserving siblings

Use this after editing geometry or colours in `woody_geometry.py` for selected
species. It opens the existing source `.blend`, removes and rebuilds **only**
the named species' roots/meshes at their existing gallery positions, leaves all
sibling objects and meshes untouched, saves atomically (no `.blend1`), exports
only those species' GLBs, and merges only their manifest records in canonical
order.

```sh
tools3d/heavy.sh /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \
  --python tools3d/assets/woody-kit/build.py -- \
  --species sand-plum,shinnery,mesquite --update-source
```

The trio is emitted through `direct.py`'s writer inside `build.py`, so the
resulting runtime GLBs stay byte-identical to `python3 direct.py`. An optional
`--out DIR --source DIR` pair lets you stage the same update in a temporary
mirror without touching checkout binaries.

### Full canonical build (all 11 species)

```sh
tools3d/heavy.sh /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \
  --python tools3d/assets/woody-kit/build.py -- \
  --out /tmp/woody-kit-out --source /tmp/woody-kit-source
```

Run full generations into a temporary mirror when you only intend to keep a
subset of changes: Blender's glTF exporter version can produce different bytes
for sibling GLBs even when triangles and heights are unchanged. Review the diff,
then copy only intended files. With no arguments `build.py` builds all species
in a clean scene and writes to `public/models/woody-kit` and
`assets/source/woody-kit`.

Missing `--species` exports every species; `--species` without
`--update-source` builds a fresh full scene but exports/merges only the listed
species. `--update-source` requires `--species` and an existing source `.blend`.

### Manifest and tests

`woody_geometry.merge_manifest()` writes records in canonical `SPECIES` ×
`high/lite/far` order, replaces regenerated records, preserves all sibling
records and keeps any unknown records sorted by id. Both entry points use it,
so partial regeneration cannot silently drop the nine Red Plains records or
sibling species.

```sh
npx vitest run test/woodyKitAssets.test.ts test/groundKitGeometry.test.ts \
  test/groundKitCoverMap.test.ts test/groundKitQuail.test.ts --maxWorkers=1
```

The asset tests check triangle/bounds budgets, rooted leaf-tuft/no-extra-part and wood limits, open lower stems, GLB ↔ manifest sync, the shared-module import guard, and `direct.py --check` byte-determinism.

### Red Plains High/Lite authored thicket canopies

Sand-plum, shinnery and mesquite High/Lite are authored as overlapping crown
lobes. Each primary lobe is one irregular closed faceted leaf bunch
(`leaf_clump`) whose real triangle faces are sampled to seat the inner base
of every single-triangle leaf blade (`leaf_blade`, `thicket_canopy` in
`woody_geometry.py`); the blade continues outward from the surface, so no
leaf floats free of the crown. The bunches live in the same `foliage` mesh,
so every species still has only `wood` + `foliage` parts and no
`foliage-core` mesh. Leaf directions trail along each bunch face and lift
outward, keeping a compact crown above open lower stems rather than rows of
stems with detached sprays. Palettes are grouped per lobe, and leaf/wood
placement uses the existing stable species seeds.

Sand-plum stems emerge from a spread root area and fork into branches that
end inside the lobe hearts; shinnery runs four rooted stems to lobe hearts
(High forks each to a second heart); mesquite keeps its canonical
multi-trunk limb structure (`mesquite_wood`) unchanged. Sand-plum and shinnery
far details keep the **40-triangle ceiling**: two unequal overlapping closed
leaf crowns (16 + 12 tris, fitted to the exact previous AABB and ground
contact) carried on two tapered three-sided rooted stems (6 + 6 tris), with
dark undersides and related autumn leaf tones; `sand-sage-far` keeps its
frozen low mound and `mesquite-far` keeps its frozen source. Tier triangle
caps: sand-plum 594/358, shinnery 358/153, mesquite 843/336 (High/Lite).
