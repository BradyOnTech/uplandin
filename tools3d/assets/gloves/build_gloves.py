"""Sculpt the hunter's gloves as distance fields and write src/three/assets/gloves.bin.

    blender -b --python tools3d/assets/gloves/build_gloves.py

Every hand is posed in the gun's own space (metres, +Y up, muzzle down -Z), on
the paths src/three/assets/shotgun.ts gives its plain hands, so a sculpted
hand drops into the same place and moves with the same action. The occlusion
in the vertex colours is worked out against the forend or wrist it holds.

File: 'UPGL', u32 header length, JSON header, then for each mesh int16
positions, int8 normals, uint8 colours (square-root encoded) and uint16
indices. Each block starts on a four-byte boundary.
"""
import json, os, struct, subprocess, sys, tempfile
import bpy
import numpy as np
import openvdb

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..'))
OUT = os.path.join(ROOT, 'src', 'three', 'assets', 'gloves.bin')
VOXEL = .0010
TRIANGLES = 7600
A = lambda *v: np.array(v, dtype=np.float32)


def smin(a, b, k):
    h = np.clip(.5 + .5 * (b - a) / k, 0, 1)
    return b + (a - b) * h - k * h * (1 - h)


def smax(a, b, k):
    return -smin(-a, -b, k)


def curve(points, radii, n=14):
    """A Catmull-Rom run through the joints, with its radius."""
    p = np.array(points, dtype=np.float64); r = np.array(radii, dtype=np.float64)
    p = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]]); r = np.concatenate([[r[0]], r, [r[-1]]])
    out, rad = [], []
    for t in np.linspace(0, len(points) - 1 - 1e-6, n):
        i = int(t); f = t - i
        w = np.array([-.5 * f + f * f - .5 * f ** 3, 1 - 2.5 * f * f + 1.5 * f ** 3, .5 * f + 2 * f * f - 1.5 * f ** 3, -.5 * f * f + .5 * f ** 3])
        out.append(w @ p[i:i + 4]); rad.append(w @ r[i:i + 4])
    return np.array(out, dtype=np.float32), np.array(rad, dtype=np.float32)


def rope(P, path, radius):
    """Distance to a tapering run, and how far along it (metres) each point lies."""
    best = np.full(len(P), 1e3, np.float32); along = np.zeros(len(P), np.float32); start = 0.
    for i in range(len(path) - 1):
        a, b = path[i], path[i + 1]; ba = b - a; length = float(np.linalg.norm(ba))
        h = np.clip((P - a) @ ba / max(length ** 2, 1e-12), 0, 1)
        d = np.linalg.norm(P - a - h[:, None] * ba, axis=1) - (radius[i] + (radius[i + 1] - radius[i]) * h)
        closer = d < best
        best = np.where(closer, d, best); along = np.where(closer, start + h * length, along); start += length
    return best, along


def ball(P, c, r):
    return np.linalg.norm(P - A(*c), axis=1) - r


def tube_section(P, rings, k=0):
    """An elliptical loft along z: (z, x, y, width, height) rings."""
    rings = sorted(rings); z = np.array([r[0] for r in rings])
    at = [np.interp(P[:, 2], z, [r[i] for r in rings]) for i in range(1, 5)]
    x, y, w, h = at
    q = np.sqrt(((P[:, 0] - x) / w) ** 2 + ((P[:, 1] - y) / h) ** 2)
    side = (q - 1) * np.minimum(w, h)
    cap = np.maximum(z[0] - P[:, 2], P[:, 2] - z[-1])
    return smax(side, cap, .004) if k == 0 else side


def noise(P, scale, seed=0):
    """Cheap smooth value noise from summed waves; enough for creased hide."""
    rng = np.random.default_rng(seed); total = np.zeros(len(P), np.float32)
    for _ in range(7):
        d = rng.normal(size=3); d /= np.linalg.norm(d)
        total += np.sin(P @ d.astype(np.float32) * scale * rng.uniform(.7, 1.5) + rng.uniform(0, 6.28))
    return total / 7


class Hand:
    def __init__(self, fingers, thumb, palm, cuff, held, outward, out_axis=None):
        self.fingers = [curve(*f) for f in fingers]; self.thumb = curve(*thumb)
        self.palm = palm; self.cuff = cuff; self.held = held; self.outward = outward

    def skin(self, P):
        """(distance, tag channels) of the leather."""
        seams = np.full(len(P), 1e3, np.float32)
        body = np.full(len(P), 1e3, np.float32)
        for a, b, ra, rb in self.palm:
            d, _ = rope(P, np.array([a, b], np.float32), [ra, rb]); body = smin(body, d, .010)
        digits = np.full(len(P), 1e3, np.float32)
        for index, (path, radius) in enumerate(self.fingers + [self.thumb]):
            d, s = rope(P, path, radius); total = np.linalg.norm(np.diff(path, axis=0), axis=1).sum()
            # Hide gathers where a finger bends: fine folds across each joint.
            for joint in ((.36, .68) if index < len(self.fingers) else (.40, .72)):
                near = np.exp(-((s - joint * total) / .0075) ** 2)
                d = d + near * (.00055 * np.sin(s * 1650 + index) - .0002)
            # A welted seam runs up the outside of each finger.
            out = self.outward(path); welt, along = rope(P, path + out * (radius * .97)[:, None], np.full(len(path), .00062))
            stop = np.maximum(s - total * .93, 0)
            d = smin(d, welt + stop, .0012); seams = np.minimum(seams, welt + stop)
            digits = smin(digits, d, .0016)
        body = smin(body, digits, .0075)
        # Loose hide over the back of the hand and the heel of the palm.
        body = body + .00045 * noise(P, 330, 3) + .00028 * noise(P, 760, 5)
        cuff = tube_section(P, self.cuff)
        z0, z1 = min(r[0] for r in self.cuff), max(r[0] for r in self.cuff); t = (P[:, 2] - z0) / (z1 - z0)
        # The wrist is gathered, the gauntlet flares stiff, and its hem is rolled.
        cuff = cuff + .0007 * np.sin(P[:, 2] * 1500) * np.clip(1 - t * 2.6, 0, 1) + .0005 * noise(P, 240, 9) * t
        hem = np.abs(t - .93) * (z1 - z0); cuff = cuff - .0016 * np.exp(-(hem / .0024) ** 2)
        strap = np.abs(t - .40) * (z1 - z0); strapped = 1 / (1 + np.exp(np.minimum((strap - .0052) / .0004, 40))); cuff = cuff - .0013 * strapped
        d = smin(body, cuff, .004)
        return d, seams, body - cuff, strapped * (cuff < body + .002), np.exp(-(hem / .0026) ** 2) * (cuff < body)

    def scene(self, P):
        return np.minimum(self.skin(P)[0], self.held(P))


def gun(actions):
    """The wood and steel a hand closes on, for contact shade."""
    def f(P):
        d = np.full(len(P), 1e3, np.float32)
        for rings in actions: d = np.minimum(d, tube_section(P, rings))
        return d
    return f


# --- what each gun gives the hand to hold (shotgun.ts foreSections, bedded)
BARREL = [(-.776, 0, .007, .0118, .0118), (-.12, 0, .007, .0118, .0118)]
def bed(rings, top, shift=0):
    out = []
    for z, y, w, h in rings:
        bottom = y - h; out.append((z + shift, 0, (top + bottom) / 2, w, (top - bottom) / 2))
    return out
FORE = {
    'pump': bed([(-.180, -.025, .021, .021), (-.192, -.025, .028, .027), (-.309, -.023, .027, .025), (-.334, -.022, .019, .019)], .007, -.034),
    'semi-auto': bed([(-.133, -.026, .023, .023), (-.157, -.027, .027, .027), (-.25, -.025, .026, .025), (-.367, -.021, .021, .021), (-.39, -.021, .016, .016)], .007),
    'over-under': bed([(-.124, -.032, .019, .017), (-.170, -.038, .023, .022), (-.275, -.035, .023, .020), (-.324, -.022, .016, .013), (-.354, -.015, .011, .008)], -.007),
    'side-by-side': bed([(-.124, -.009, .024, .012), (-.170, -.014, .025, .015), (-.267, -.011, .0225, .013), (-.330, -.003, .018, .009), (-.352, .002, .008, .005)], .007),
}
STOCK = [(.052, 0, -.004, .019, .020), (.085, 0, -.014, .017, .023), (.125, 0, -.033, .019, .026), (.165, 0, -.034, .023, .030), (.26, 0, -.041, .025, .041)]
RECEIVER = [(-.130, 0, .003, .019, .020), (-.100, 0, .002, .024, .026), (.045, 0, .002, .023, .026), (.075, 0, -.001, .020, .021)]


def away_from(x, y):
    """Seams face out from what the hand wraps."""
    def f(path):
        d = path - np.array([x, y, 0], np.float32); d[:, 2] = 0
        return d / np.maximum(np.linalg.norm(d, axis=1), 1e-5)[:, None]
    return f


def support(action):
    lift = .010 if action == 'side-by-side' else 0.
    top = -.007 if action == 'over-under' else .007
    slim = {'over-under': -.003, 'side-by-side': -.002}.get(action, 0.)
    wrist = A(0, -.071 + lift * .5, -.176); fingers, palm = [], []
    for i in range(4):
        z = -.279 + i * .0208; long = [0, .0022, .0012, -.0035][i]; r = [1, 1.02, .99, .9][i]
        fingers.append(([(.006, -.0635 + lift, z + .002), (.0265 + slim, -.0600 + lift, z), (.0365 + slim, -.0400 + lift * .5, z + .0004),
                         (.0345 + slim, -.0145 + lift * .25, z + .0018), (.0215 + slim, top + .0050 + long, z + .0034)],
                        [.0104 * r, .0106 * r, .0103 * r, .0094 * r, .0080 * r]))
        palm.append((wrist + A((i - 1.5) * .004, 0, 0), A(.004, -.0635 + lift, z + .004), .0140, .0112))
    # The heel under the thumb.
    palm.append((wrist + A(-.010, .004, -.004), A(-.021, -.0555 + lift, -.212), .0150, .0135))
    thumb = ([(-.014, -.061 + lift, -.196), (-.0305 - slim, -.0530 + lift, -.211), (-.0362 - slim, -.0350 + lift * .55, -.230),
              (-.0350 - slim, -.0165 + lift * .3, -.249), (-.0300 - slim, -.0010 + min(0, top), -.264)], [.0135, .0130, .0112, .0103, .0084])
    cuff = [(-.202, 0, -.0625 + lift * .4, .0265, .0205), (-.186, 0, -.069 + lift * .2, .0275, .0215), (-.170, 0, -.0745, .0325, .0265), (-.146, 0, -.0825, .0375, .0315)]
    return Hand(fingers, thumb, palm, cuff, gun([BARREL, FORE[action]]), away_from(0, -.022))


def receiving():
    fingers, palm = [], []; wrist = A(0, -.060, -.186)
    for i, x in enumerate([-.0215, -.0062, .0090, .0230]):
        n = [.060, .068, .063, .050][i]; z = [-.250, -.255, -.252, -.244][i]; fan = x * .16; r = [1, 1.02, .99, .9][i]
        fingers.append(([(x * .8, -.041, z + .022), (x, -.0355, z), (x + fan * .4, -.0315, z - n * .42), (x + fan * .8, -.0225, z - n * .76), (x + fan, -.0085, z - n)],
                        [.0104 * r, .0106 * r, .0099 * r, .0092 * r, .0078 * r]))
        palm.append((wrist + A(x * .5, 0, 0), A(x, -.0375, z + .004), .0145, .0110))
    palm.append((wrist + A(-.012, .003, -.004), A(-.030, -.045, -.216), .0150, .0130))
    thumb = ([(-.020, -.050, -.204), (-.036, -.044, -.216), (-.0475, -.035, -.236), (-.0500, -.0235, -.255), (-.0420, -.0110, -.272)], [.0135, .0128, .0112, .0102, .0082])
    cuff = [(-.202, 0, -.059, .0265, .0190), (-.186, 0, -.067, .0275, .0205), (-.170, 0, -.0740, .0325, .0265), (-.146, 0, -.0825, .0375, .0315)]
    down = lambda path: np.tile(np.array([0, -1, 0], np.float32), (len(path), 1))
    return Hand(fingers, thumb, palm, cuff, lambda P: np.full(len(P), 1e3, np.float32), down)


def trigger():
    fingers, palm = [], []; wrist = A(.0275, -.056, .152)
    # The index lies along the guard to the trigger; three close on the wrist.
    fingers.append(([(.032, -.020, .100), (.0325, -.0235, .083), (.0275, -.0300, .064), (.0165, -.0375, .0525), (.006, -.0415, .0485)], [.0104, .0104, .0096, .0089, .0076]))
    for i in range(3):
        z = .099 + i * .0195; under = -.052 - i * .0072; r = [1.02, .99, .9][i]
        fingers.append(([(.0325, -.022 - i * .003, z), (.0405, -.040 - i * .003, z - .001), (.0290, under - .004, z - .002), (.0100, under - .0035, z - .002), (-.0065, under + .0050, z - .001)],
                        [.0104 * r, .0106 * r, .0099 * r, .0092 * r, .0078 * r]))
    for i, z in enumerate([.098, .108, .122, .136]):
        palm.append((wrist, A(.0325, -.022 - i * .004, z), .0145, .0112))
    palm.append((wrist + A(-.002, .008, -.006), A(.021, -.018, .136), .0150, .0125))
    thumb = ([(.0245, -.0220, .143), (.0130, .0010, .131), (-.0060, .0075, .118), (-.0225, -.0040, .106), (-.0265, -.0210, .094)], [.0128, .0120, .0106, .0097, .0080])
    cuff = [(.134, .0275, -.049, .0240, .0225), (.150, .0275, -.0545, .0270, .0245), (.166, .0278, -.0610, .0320, .0290), (.190, .0290, -.0710, .0380, .0345)]
    return Hand(fingers, thumb, palm, cuff, gun([STOCK, RECEIVER]), away_from(0, -.03))


def loading():
    fingers, palm = [], []; wrist = A(-.031, -.031, .040)
    for i in range(3):
        z = -.022 + i * .0165; r = [1, 1.01, .95][i]
        fingers.append(([(-.024, -.0215, z + .006), (-.0085, -.0195, z), (.0060, -.0165, z), (.0135, -.0088, z), (.0145, .0015, z)], [.0092 * r, .0090 * r, .0084 * r, .0077 * r, .0064 * r]))
        palm.append((wrist, A(-.021, -.0215, z + .006), .0140, .0100))
    thumb = ([(-.036, -.018, .030), (-.0300, -.002, .026), (-.0170, .0100, .025), (-.0040, .0148, .027), (.0040, .0150, .029)], [.0122, .0112, .0096, .0086, .0070])
    cuff = [(.024, -.0285, -.026, .0230, .0205), (.036, -.0310, -.030, .0255, .0235), (.050, -.0345, -.0350, .0305, .0280), (.070, -.0395, -.0430, .0350, .0330)]
    shell = lambda P: tube_section(P, [(-.024, 0, 0, .0086, .0086), (.031, 0, 0, .0086, .0086)])
    return Hand(fingers, thumb, palm, cuff, shell, away_from(0, 0))


HIDE, WORN, DARK, WELT = [np.array(c, np.float32) for c in ((.330, .205, .100), (.500, .335, .180), (.150, .090, .048), (.115, .070, .040))]


def sculpt(name, hand):
    paths = [p for p, _ in hand.fingers] + [hand.thumb[0], np.array([[r[1], r[2], r[0]] for r in hand.cuff], np.float32)]
    reach = max(max(r[3], r[4]) for r in hand.cuff) + .006
    low = np.min([p.min(0) for p in paths], 0) - reach; high = np.max([p.max(0) for p in paths], 0) + reach
    n = np.ceil((high - low) / VOXEL).astype(int)
    x, y, z = [low[i] + np.arange(n[i], dtype=np.float32) * VOXEL for i in range(3)]
    # Find the surface on a coarse grid first; only the cells near it are
    # worth working out finely (the folds and seams move it by under 3 mm).
    step = 4; field = np.full(n, .02, np.float32)
    cx, cy, cz = [np.arange(0, n[i], step) for i in range(3)]; mid = (step - 1) / 2 * VOXEL
    X, Y, Z = np.meshgrid(x[cx] + mid, y[cy] + mid, z[cz] + mid, indexing='ij')
    rough = hand.skin(np.stack([X, Y, Z], -1).reshape(-1, 3).astype(np.float32))[0].reshape(X.shape)
    field = np.kron(rough, np.ones((step,) * 3, np.float32))[:n[0], :n[1], :n[2]].copy()
    near = np.kron(np.abs(rough) < step * VOXEL * .9 + .003, np.ones((step,) * 3, bool))[:n[0], :n[1], :n[2]]
    at = np.argwhere(near)
    for i in range(0, len(at), 200000):
        part = at[i:i + 200000]
        field[part[:, 0], part[:, 1], part[:, 2]] = hand.skin(np.stack([x[part[:, 0]], y[part[:, 1]], z[part[:, 2]]], -1))[0]
    grid = openvdb.FloatGrid(background=.02); grid.gridClass = openvdb.GridClass.LEVEL_SET
    grid.copyFromArray(np.clip(field, -.02, .02))
    points, quads = grid.convertToQuads(isovalue=0)
    mesh = bpy.data.meshes.new(name); mesh.from_pydata((points * VOXEL + low).tolist(), [], quads[:, ::-1].tolist())
    ob = bpy.data.objects.new(name, mesh); bpy.context.collection.objects.link(ob)
    tri = ob.modifiers.new('tri', 'TRIANGULATE')
    thin = ob.modifiers.new('thin', 'DECIMATE'); thin.ratio = min(1, TRIANGLES / (len(quads) * 2))
    done = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh(); done.calc_loop_triangles()
    P = np.empty(len(done.vertices) * 3, np.float32); done.vertices.foreach_get('co', P); P = P.reshape(-1, 3)
    I = np.empty(len(done.loop_triangles) * 3, np.int32); done.loop_triangles.foreach_get('vertices', I); I = I.reshape(-1, 3)
    # Normals come from the field itself, so every fold survives the thinning.
    e = .0007; N = np.stack([hand.skin(P + e * a)[0] - hand.skin(P - e * a)[0] for a in np.eye(3, dtype=np.float32)], -1)
    N /= np.maximum(np.linalg.norm(N, axis=1), 1e-6)[:, None]
    face = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]])
    flip = (face * (N[I].sum(1))).sum(1) < 0
    if flip.mean() > .5: I = I[:, ::-1]
    shade = np.ones(len(P), np.float32)
    for reach_, weight in ((.003, .55), (.008, .50), (.018, .42), (.034, .30)):
        shade -= weight * np.clip((reach_ - hand.scene(P + N * reach_)) / reach_, 0, 1) * .62
    shade = np.clip(shade, .16, 1)
    _, seams, side, strap, hem = hand.skin(P)
    proud = np.clip(hand.skin(P + N * .0045)[0] / .0045 - .86, 0, .14) / .14
    color = HIDE + (WORN - HIDE) * (np.clip(proud * .75 + .30 * noise(P, 140, 21) + .12, 0, 1))[:, None]
    color = color * (1 + .10 * noise(P, 420, 31))[:, None]
    trim = np.clip(np.maximum(strap, hem * .85), 0, 1)[:, None]; color = color + (DARK - color) * trim
    welt = np.clip(1 - np.maximum(seams, 0) / .0010, 0, 1)[:, None] * .8; color = color + (WELT - color) * welt
    color = np.clip(color * shade[:, None], 0, 1)
    print(f'{name}: {len(P)} vertices, {len(I)} triangles, shade {shade.min():.2f}..{shade.mean():.2f}')
    return P, N, color, I


HANDS = {f'support:{a}': (lambda a=a: support(a)) for a in FORE} | {'open': receiving, 'trigger': trigger, 'loading': loading}


def write(parts):
    header, body = [], b''
    def block(data):
        nonlocal body
        at = len(body); body += data; body += b'\0' * (-len(body) % 4); return at
    for name, (P, N, C, I) in parts.items():
        low, high = P.min(0), P.max(0); centre, half = (low + high) / 2, float((high - low).max() / 2)
        header.append({'name': name, 'vertices': len(P), 'indices': int(I.size), 'centre': [round(float(v), 6) for v in centre], 'half': round(half, 6),
            'position': block(np.round((P - centre) / half * 32767).astype('<i2').tobytes()),
            'normal': block(np.round(N * 127).astype('i1').tobytes()),
            'color': block(np.round(np.sqrt(C) * 255).astype('u1').tobytes()),
            'index': block(I.astype('<u2').tobytes())})
    text = json.dumps(header, separators=(',', ':')).encode(); text += b' ' * (-(len(text) + 8) % 4)
    with open(OUT, 'wb') as f: f.write(b'UPGL' + struct.pack('<I', len(text)) + text + body)
    print('wrote', OUT, os.path.getsize(OUT))


def main():
    """Each hand is sculpted by its own Blender, then one file is written."""
    if '--' in sys.argv:
        name, out = sys.argv[sys.argv.index('--') + 1:][:2]
        bpy.ops.wm.read_factory_settings(use_empty=True)
        np.savez(out, *sculpt(name, HANDS[name]())); return
    with tempfile.TemporaryDirectory() as folder:
        jobs = {name: (os.path.join(folder, f'{i}.npz'), None) for i, name in enumerate(HANDS)}
        running = [subprocess.Popen([bpy.app.binary_path, '-b', '--factory-startup', '--python-exit-code', '1', '--python', os.path.abspath(__file__),
            '--', name, out], stdout=subprocess.PIPE, text=True) for name, (out, _) in jobs.items()]
        for job in running:
            text = job.communicate()[0]
            if job.returncode: raise SystemExit(text)
            print(next(line for line in text.splitlines() if 'vertices' in line))
        write({name: [np.load(out)[f'arr_{i}'] for i in range(4)] for name, (out, _) in jobs.items()})


main()
