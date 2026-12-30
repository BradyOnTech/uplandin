"""Sculpt the gamebirds and write src/three/assets/bird-<species>.bin.

    blender -b --factory-startup --python tools3d/assets/birds/build_birds.py [-- ringneck ...]

Model space is the flock's (src/three/subsystems/birds.ts): metres, +Z forward,
+Y up, the carry grip at the origin. Every pose is a morph target on one mesh,
so the flight, the fall and the carry move it as they always have.

  form.py      the body as a distance field, and an even grid drawn over it
  plumage.py   every feather laid on that form one at a time, with its own
               shaft, barbs, height and markings, straight onto the atlas
  wings.py     flight feathers and coverts as real vanes, in each pose
  <species>.py one bird: its measurements and its colours
  build_birds  puts the parts together and writes the file

File: 'UPBD', u32 header length, JSON header, then for each quality its parts
(body, wing, tail, legs, legL, legR): int16 positions and int8 normals for each
pose, u16 atlas coordinates, u8 shade, u16 indices; and two webp pictures: the
plumage's colour, and its relief (normal x and y, and gloss: under .06 there is
no feather at all, up to .5 it is only smooth, above that it is iridescent).
Each block starts on a four-byte boundary. Set BIRD_PICTURES to a folder to keep
the atlases as png for a look.
"""
import importlib, json, os, struct, sys, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE]
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
OUT = os.path.join(ROOT, 'src', 'three', 'assets')
SPECIES = ('ringneck', 'ringneck:hen', 'bobwhite', 'chukar', 'hun', 'sharptail', 'prairie-chicken')
SIZE = {'high': 2048, 'lite': 1024}


def picture(pixels, quality, name=None):
    """A picture as webp bytes, its first row at v = 0."""
    import bpy
    h, w = pixels.shape[:2]; image = bpy.data.images.new('out', w, h); image.colorspace_settings.name = 'Non-Color'
    rgba = np.ones((h, w, 4), np.float32); rgba[..., :3] = np.clip(pixels[::-1], 0, 1); image.pixels.foreach_set(rgba.ravel())
    keep = os.environ.get('BIRD_PICTURES')
    if keep and name: image.file_format = 'PNG'; image.filepath_raw = os.path.join(keep, name + '.png'); image.save()
    path = os.path.join(bpy.app.tempdir, 'out.webp'); image.file_format = 'WEBP'; image.filepath_raw = path; image.save(quality=quality); bpy.data.images.remove(image)
    with open(path, 'rb') as f: return f.read()


class Blocks:
    def __init__(self): self.data = bytearray()

    def add(self, data):
        at = len(self.data); self.data += data; self.data += b'\0' * (-len(self.data) % 4); return at

    def part(self, p):
        P = np.stack(p.poses); low, high = P.reshape(-1, 3).min(0), P.reshape(-1, 3).max(0); centre, half = (low + high) / 2, float((high - low).max() / 2)
        assert p.count < 65536 and np.isfinite(P).all(), 'a part is broken'
        normals = [p.normals(k) for k in range(len(P))]; assert all(np.isfinite(n).all() for n in normals)
        return {'vertices': p.count, 'indices': len(p.index) * 3, 'centre': [round(float(v), 6) for v in centre], 'half': round(half, 6), 'morphs': list(p.names),
            'position': [self.add(np.round((q - centre) / half * 32767).astype('<i2').tobytes()) for q in P], 'normal': [self.add(np.round(n * 127).astype('i1').tobytes()) for n in normals],
            'uv': self.add(np.round(np.clip(p.uv, 0, 1) * 65535).astype('<u2').tobytes()), 'color': self.add(np.round(np.clip(p.shade, 0, 1) * 255).astype('u1').tobytes()), 'index': self.add(np.asarray(p.index).astype('<u2').tobytes())}


def halve(a):
    h, w = a.shape[:2]; return a.reshape(h // 2, 2, w // 2, 2, -1).mean((1, 3))


def build(species):
    start = time.time(); bird = importlib.import_module(species.replace(':', '_').replace('-', '_')).Bird(); blocks, levels = Blocks(), []
    colour, relief = bird.paint(); print('bird', species, 'painted', bird.laid, 'feathers', f'{time.time() - start:.0f}s', flush=True)
    for quality in ('high', 'lite'):
        parts = bird.parts(quality); c, r = (colour, relief) if quality == 'high' else (halve(colour), halve(relief))
        tris = {k: len(p.index) for k, p in parts.items()}; print('bird', species, quality, tris, 'drawn', tris['body'] + 2 * tris['wing'] + tris['tail'] + tris['legs'], flush=True)
        found = {'quality': quality, 'parts': {k: blocks.part(p) for k, p in parts.items()}}
        for key, pixels, q in (('colour', c, 84), ('relief', r, 82)):
            data = picture(pixels, q, f'{species.replace(":", "_")}-{quality}-{key}'); found[key] = [blocks.add(data), len(data)]
        levels.append(found)
    text = json.dumps({'species': species, 'span': round(bird.SPAN * bird.SCALE, 6), 'levels': levels}, separators=(',', ':')).encode(); text += b' ' * (-(len(text) + 8) % 4)
    path = os.path.join(OUT, f'bird-{species.replace(":", "-")}.bin')
    with open(path, 'wb') as f: f.write(b'UPBD' + struct.pack('<I', len(text)) + text + bytes(blocks.data))
    print('bird', species, 'written', os.path.getsize(path), f'{time.time() - start:.0f}s', flush=True)


if __name__ == '__main__':
    asked = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else SPECIES
    for species in asked: build(species)
