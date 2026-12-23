"""Shared woody kit for the ground kit: northern-prairie brush for Sharptail
and Red Plains brush and trees for Quail, in the house style (bold low-poly
masses, faceted clusters, vertex paint, no textures).

Geometry, colours, seeds, far simplifications and manifest order live in
woody_geometry.py (pure Python, shared with direct.py). This script owns the
Blender scene/material, GLB export, editable source .blend and manifest merge.

Canonical full rebuild through the machine lock (all species, source + GLBs):
  tools3d/heavy.sh /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tools3d/assets/woody-kit/build.py

Targeted regeneration preserving sibling source objects and GLBs (updates
only the named species in woody-kit.blend and their GLB/manifest records):
  tools3d/heavy.sh /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tools3d/assets/woody-kit/build.py -- --species sand-plum,shinnery,mesquite --update-source

Scratch/mirror full build without touching the checkout:
  tools3d/heavy.sh /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tools3d/assets/woody-kit/build.py -- --out /tmp/woody-models --source /tmp/woody-source

Pure-Python GLB regeneration/verification (no Blender needed) for the Red
Plains trio:
  python3 tools3d/assets/woody-kit/direct.py
  python3 tools3d/assets/woody-kit/direct.py --check

Contact sheet of the result (tools3d/assets/woody-kit/gallery.py):
  tools3d/heavy.sh /Applications/Blender.app/Contents/MacOS/Blender --background --python tools3d/assets/woody-kit/gallery.py -- out.png

Every species exports three details: high and lite for the near band, and
far, a handful of faces holding the same silhouette and colour mass for the
distance. Assets are authored in metres with their origin at the ground
centre; the runtime normalises them to unit height and scales each plant
to the height the cover map asks for. Each GLB holds a 'wood' and a
'foliage' mesh painted through one vertex-colour material.

Foliage is built as lobes: a dark closed core dressed with leaf cards that
tilt out from its surface. Closed faceted balls alone read as stone in
autumn colours (and as umbrellas when held up on stems); the cards break
the silhouette and the core shows between them as the crown's own depth.
"""
import argparse
import json
import os
import sys
from pathlib import Path

import bmesh
import bpy

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from direct import DIRECT_SPECIES, write_glb
from woody_geometry import DETAILS, SPECIES, merge_manifest, species_parts

ROOT = HERE.parents[2]
DEFAULT_OUT = ROOT / 'public/models/woody-kit'
DEFAULT_SOURCE = ROOT / 'assets/source/woody-kit'
CANONICAL_GALLERY = {
    f'{name}-{detail}': ((index % 9) * 6, (index // 9) * 8, 0)
    for index, (name, detail) in enumerate((n, d) for n in SPECIES for d in DETAILS)
}


def parse_args():
    raw = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    parser = argparse.ArgumentParser(description='Build or update the woody kit source and runtime GLBs')
    parser.add_argument('--species', help='comma-separated species to export/update')
    parser.add_argument('--out', type=Path, default=DEFAULT_OUT, help='runtime GLB and manifest directory')
    parser.add_argument('--source', type=Path, default=DEFAULT_SOURCE, help='editable .blend directory')
    parser.add_argument('--update-source', action='store_true',
                        help='open existing woody-kit.blend and replace only --species objects, preserving siblings')
    args = parser.parse_args(raw)
    args.out, args.source = args.out.resolve(), args.source.resolve()
    only = [name for name in args.species.split(',') if name] if args.species else None
    if only:
        unknown = [name for name in only if name not in SPECIES]
        if unknown:
            parser.error(f'unknown species {", ".join(unknown)}; choose from {", ".join(SPECIES)}')
    if args.update_source and not only:
        parser.error('--update-source requires --species')
    return args, only


def ensure_material():
    material = bpy.data.materials.get('Woody / vertex paint')
    if material is not None:
        return material
    material = bpy.data.materials.new('Woody / vertex paint')
    material.use_nodes = True
    bsdf = material.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Roughness'].default_value = .95
    paint = material.node_tree.nodes.new('ShaderNodeVertexColor')
    paint.layer_name = 'WoodyPaint'
    material.node_tree.links.new(paint.outputs['Color'], bsdf.inputs['Base Color'])
    return material


def scene_collection():
    return bpy.data.collections.get('Collection') or bpy.context.scene.collection


def build_object(part, label, material, collection):
    data = bpy.data.meshes.new(label)
    data.from_pydata(part.v, [], part.f)
    data.update()
    # Closed clusters and stems face outward, whatever order they were
    # authored in; the runtime lights foliage from these windings.
    bm = bmesh.new()
    bm.from_mesh(data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(data)
    bm.free()
    attr = data.color_attributes.new(name='WoodyPaint', type='FLOAT_COLOR', domain='CORNER')
    for face, color in zip(data.polygons, part.c):
        face.use_smooth = False
        for index in face.loop_indices:
            attr.data[index].color = (*color, 1)
    obj = bpy.data.objects.new(label, data)
    collection.objects.link(obj)
    obj.data.materials.append(material)
    return obj


def target_root_names(species):
    return {f'{name}-{detail}': (name, detail) for name in species for detail in DETAILS}


def remove_target_species(targets):
    """Delete only the named species roots, their child meshes and orphan meshes."""
    prefixes = tuple(targets)
    doomed = set()
    for root_name in prefixes:
        root = bpy.data.objects.get(root_name)
        if root is None:
            continue
        doomed.add(root)
        doomed.update(root.children_recursive)
    for obj in list(bpy.data.objects):
        if any(obj.name == prefix or obj.name.startswith(f'{prefix} / ') for prefix in prefixes):
            doomed.add(obj)
    for obj in list(doomed):
        bpy.data.objects.remove(obj, do_unlink=True)
    for mesh in list(bpy.data.meshes):
        if mesh.users == 0:
            bpy.data.meshes.remove(mesh)


def main():
    args, only = parse_args()
    blend_path = args.source / 'woody-kit.blend'
    old_locations = {}
    if args.update_source:
        if not blend_path.exists():
            raise SystemExit(f'--update-source needs existing {blend_path}')
        bpy.ops.wm.open_mainfile(filepath=str(blend_path))
        targets = target_root_names(only)
        for root_name, key in targets.items():
            root = bpy.data.objects.get(root_name)
            if root is not None:
                old_locations[key] = tuple(root.location)
        remove_target_species(targets)
        build_species = [name for name in SPECIES if name in only]
    else:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        build_species = list(SPECIES)

    material = ensure_material()
    collection = scene_collection()
    args.out.mkdir(parents=True, exist_ok=True)
    args.source.mkdir(parents=True, exist_ok=True)
    report = []
    for name in build_species:
        _, nominal = SPECIES[name]
        for detail in DETAILS:
            root_name = f'{name}-{detail}'
            root = bpy.data.objects.new(root_name, None)
            collection.objects.link(root)
            parts = species_parts(name, detail)
            objects = []
            for part, kind in parts:
                if not part.f:
                    continue
                obj = build_object(part, f'{root_name} / {kind}', material, collection)
                obj.parent = root
                objects.append(obj)
            if only is None or name in only:
                path = args.out / f'{root_name}.glb'
                if name in DIRECT_SPECIES:
                    # Keep the Red Plains trio's runtime bytes identical to
                    # direct.py (the offline pure-Python producer and --check
                    # verifier); Blender still authors their source objects.
                    tris = write_glb(path, root_name, parts)
                    top = max(v[2] for part, _ in parts if part for v in part.v)
                else:
                    bpy.ops.object.select_all(action='DESELECT')
                    root.select_set(True)
                    for obj in objects:
                        obj.select_set(True)
                    bpy.context.view_layer.objects.active = root
                    bpy.ops.export_scene.gltf(filepath=str(path), use_selection=True, export_format='GLB',
                                              export_yup=True, export_materials='EXPORT')
                    tris = 0
                    top = 0
                    for obj in objects:
                        obj.data.calc_loop_triangles()
                        tris += len(obj.data.loop_triangles)
                        top = max(top, max(v.co.z for v in obj.data.vertices))
                report.append({'id': root_name, 'species': name, 'detail': detail, 'triangles': tris,
                               'height': round(top, 3), 'nominalHeight': nominal, 'bytes': path.stat().st_size})
            root.location = old_locations.get((name, detail), CANONICAL_GALLERY[root_name])

    # Save the editable source atomically; keep sibling objects untouched during
    # --update-source and never leave a .blend1 in assets/source.
    bpy.context.preferences.filepaths.save_version = 0
    staged = args.source / 'woody-kit.next.blend'
    if staged.exists():
        staged.unlink()
    bpy.ops.wm.save_as_mainfile(filepath=str(staged), compress=True)
    os.replace(staged, blend_path)

    manifest_path = args.out / 'manifest.json'
    existing = json.loads(manifest_path.read_text()) if manifest_path.exists() else None
    manifest_path.write_text(json.dumps(merge_manifest(existing, report), indent=2))
    print(json.dumps([(item['id'], item['triangles']) for item in report]))


if __name__ == '__main__':
    main()
