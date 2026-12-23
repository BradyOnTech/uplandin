#!/usr/bin/env python3
"""Pure-Python runtime GLB emitter and verifier for the Red Plains trio
(sand-plum, shinnery, mesquite).

Geometry comes from the shared standard-library module woody_geometry.py,
which build.py also imports for the canonical Blender scene. This file owns
only the deterministic GLB writer and manifest merge, and needs no Blender,
mathutils or third-party packages.

  python3 tools3d/assets/woody-kit/direct.py
  python3 tools3d/assets/woody-kit/direct.py --species mesquite
  python3 tools3d/assets/woody-kit/direct.py --check
  python3 tools3d/assets/woody-kit/direct.py --out /tmp/woody-kit-check --species sand-plum,shinnery,mesquite

--check regenerates every selected GLB in memory and fails if the files or
manifest records in --out are stale, without writing anything.
"""
import argparse
import json
import struct
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from woody_geometry import DETAILS, SPECIES, merge_manifest, species_parts

ROOT = HERE.parents[2]
OUT = ROOT / 'public/models/woody-kit'
DIRECT_SPECIES = ('sand-plum', 'shinnery', 'mesquite')


def triangles(part):
    out = []
    for face, color in zip(part.f, part.c):
        for k in range(1, len(face) - 1):
            out.append((part.v[face[0]], part.v[face[k]], part.v[face[k + 1]], color))
    return out


def glb_mesh(name, part, json_doc, chunks):
    tris = triangles(part)
    positions, colors = [], []
    for a, b, c, color in tris:
        for x, y, z in (a, b, c):
            # Blender's export_yup conversion: (x, y, z) -> (x, z, -y).
            positions.append((x, z, -y))
            colors.append((color[0], color[1], color[2], 1.0))

    def accessor(blob, component, count, kind, minmax=None, target=None):
        while len(chunks) % 4:
            chunks.append(0)
        view = {'buffer': 0, 'byteOffset': len(chunks), 'byteLength': len(blob)}
        if target is not None:
            view['target'] = target
        json_doc['bufferViews'].append(view)
        chunks.extend(blob)
        item = {'bufferView': len(json_doc['bufferViews']) - 1, 'componentType': component, 'count': count, 'type': kind}
        if minmax is not None:
            item['min'], item['max'] = minmax
        json_doc['accessors'].append(item)
        return len(json_doc['accessors']) - 1

    flat = [value for p in positions for value in p]
    lo = [min(p[k] for p in positions) for k in range(3)]
    hi = [max(p[k] for p in positions) for k in range(3)]
    pos_acc = accessor(struct.pack(f'<{len(flat)}f', *flat), 5126, len(positions), 'VEC3', (lo, hi), 34962)
    flat_c = [value for c in colors for value in c]
    col_acc = accessor(struct.pack(f'<{len(flat_c)}f', *flat_c), 5126, len(colors), 'VEC4', None, 34962)
    json_doc['meshes'].append({
        'name': name,
        'primitives': [{'attributes': {'POSITION': pos_acc, 'COLOR_0': col_acc}, 'material': 0, 'mode': 4}],
    })
    return len(json_doc['meshes']) - 1, len(tris)


def glb_bytes(name, parts):
    json_doc = {
        'asset': {'version': '2.0', 'generator': 'Uplandin woody-kit direct (sand-plum/mesquite)'},
        'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'name': name, 'children': []}],
        'meshes': [], 'materials': [{'name': 'Woody / vertex paint',
            'pbrMetallicRoughness': {'baseColorFactor': [1, 1, 1, 1], 'metallicFactor': 0, 'roughnessFactor': .95}}],
        'accessors': [], 'bufferViews': [], 'buffers': [{'byteLength': 0}],
    }
    chunks = bytearray()
    tri_count = 0
    for part, kind in parts:
        if not part.f:
            continue
        mesh_index, tris = glb_mesh(f'{name} / {kind}', part, json_doc, chunks)
        json_doc['nodes'].append({'name': f'{name} / {kind}', 'mesh': mesh_index})
        json_doc['nodes'][0]['children'].append(len(json_doc['nodes']) - 1)
        tri_count += tris
    while len(chunks) % 4:
        chunks.append(0)
    json_doc['buffers'][0]['byteLength'] = len(chunks)
    js = json.dumps(json_doc, separators=(',', ':')).encode('utf8')
    js += b' ' * ((4 - len(js) % 4) % 4)
    total = 12 + 8 + len(js) + 8 + len(chunks)
    return (struct.pack('<4sII', b'glTF', 2, total) +
            struct.pack('<I4s', len(js), b'JSON') + js +
            struct.pack('<I4s', len(chunks), b'BIN\0') + bytes(chunks)), tri_count


def write_glb(path, name, parts):
    data, tri_count = glb_bytes(name, parts)
    path.write_bytes(data)
    return tri_count


def build_records(species):
    records, payloads = [], {}
    for name in species:
        _, nominal = SPECIES[name]
        for detail in DETAILS:
            parts = species_parts(name, detail)
            asset_id = f'{name}-{detail}'
            data, tri_count = glb_bytes(asset_id, parts)
            top = max(v[2] for part, _ in parts if part for v in part.v)
            records.append({'id': asset_id, 'species': name, 'detail': detail, 'triangles': tri_count,
                            'height': round(top, 3), 'nominalHeight': nominal, 'bytes': len(data)})
            payloads[asset_id] = data
    return records, payloads


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--species', default=','.join(DIRECT_SPECIES))
    parser.add_argument('--out', type=Path, default=OUT)
    parser.add_argument('--check', action='store_true', help='verify existing files without writing')
    args = parser.parse_args(argv)
    only = [name for name in args.species.split(',') if name]
    unknown = [name for name in only if name not in DIRECT_SPECIES]
    if unknown:
        parser.error(f'direct.py emits {", ".join(DIRECT_SPECIES)}; use build.py for {", ".join(unknown)}')
    out = args.out
    records, payloads = build_records(only)
    manifest_path = out / 'manifest.json'
    existing = json.loads(manifest_path.read_text()) if manifest_path.exists() else None
    manifest_text = json.dumps(merge_manifest(existing, records), indent=2)
    if args.check:
        problems = []
        for record in records:
            path = out / f'{record["id"]}.glb'
            if not path.exists():
                problems.append(f'{record["id"]}.glb missing')
            elif path.read_bytes() != payloads[record['id']]:
                problems.append(f'{record["id"]}.glb differs from deterministic regeneration')
        if existing is None:
            problems.append('manifest.json missing')
        elif manifest_path.read_text() != manifest_text:
            problems.append('manifest.json differs from deterministic merge')
        if problems:
            print(json.dumps({'result': 'failed', 'problems': problems}))
            return 1
        print(json.dumps({'result': 'passed', 'species': only, 'assets': len(records), 'out': str(out)}))
        return 0
    out.mkdir(parents=True, exist_ok=True)
    for asset_id, data in payloads.items():
        (out / f'{asset_id}.glb').write_bytes(data)
    manifest_path.write_text(manifest_text)
    print(json.dumps([(item['id'], item['triangles'], item['bytes'], item['height']) for item in records]))
    return 0


if __name__ == '__main__':
    sys.exit(main())
