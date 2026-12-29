"""Sculpt the bird dogs as distance fields and write src/three/assets/dog-<breed>.bin.

    blender -b --factory-startup --python tools3d/assets/dogs/build_dogs.py [-- gsp ...]

Each dog is sculpted in the bind pose of the skeleton that
src/three/dogs/generatedGsp.ts already poses (metres, +Y up, nose down +Z), so
its gaits, foot contacts and carried birds are untouched. Five stages:

  build_dogs.py  the form, muscle by muscle, as distance fields
  groom.py       hair: thousands of locks with volume, and combed strokes
  sculpt.py      form and hair as one surface of three to four million triangles
  bake.py        an even quad mesh over it (quads.py), softened skin weights,
                 and the sculpt baked onto one atlas
  cards.py       silk and loose hair, laid over it as ribbons of fine strands

A build is refused if the skin has a hole or a limb is missing: this mesh
bends. Three to six minutes a dog; set DOG_PIECES to a folder to keep
the sculpts between runs.

File: 'UPDG', u32 header length, JSON header, then for each quality int16
positions, int8 normals, int8 lie of the coat, int8 tangents with handedness,
u8 bones and weights, two u8x4 of surface (bare, eye, mouth, long hair; bare
and mouth together are horn or tooth) and (contact shade, spare, spare, ear),
u16 atlas coordinates, u16 indices, and two webp pictures: the relief, and the
hair (crevice, paleness, height). The ribbons follow at the end, in the same
form without pictures. Each block starts on a four-byte boundary.
"""
import json, os, struct, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
import bpy
import numpy as np
import openvdb

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..'))
OUT = os.path.join(ROOT, 'src', 'three', 'assets')
F = np.float32
A = lambda *v: np.array(v, dtype=F)
BONES = ['body', 'pelvis', 'neck', 'head', 'jaw', 'ear-left', 'ear-right', 'tail'] + [
    f'{end}-{side}{part}' for end in ('front', 'hind') for side in ('left', 'right') for part in ('', '-lower', '-distal', '-paw')]
B = {name: i for i, name in enumerate(BONES)}
BREEDS = ('gsp', 'english-setter', 'griffon', 'english-cocker', 'english-pointer', 'vizsla', 'american-brittany')


# --- distance field kit

def smin(a, b, k):
    h = np.clip(.5 + .5 * (b - a) / k, 0, 1)
    return b + (a - b) * h - k * h * (1 - h)


def smax(a, b, k):
    return -smin(-a, -b, k)


def step(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def unit(v):
    v = np.asarray(v, dtype=F)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def curve(points, radii, fine=9):
    """A Catmull-Rom run through the points, with its radius."""
    n = (len(points) - 1) * fine + 1
    p = np.array(points, dtype=np.float64); r = np.array(radii, dtype=np.float64)
    p = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]]); r = np.concatenate([[r[0]], r, [r[-1]]])
    out, rad = [], []
    for t in np.linspace(0, len(points) - 1 - 1e-6, n):
        i = int(t); f = t - i
        w = np.array([-.5 * f + f * f - .5 * f ** 3, 1 - 2.5 * f * f + 1.5 * f ** 3, .5 * f + 2 * f * f - 1.5 * f ** 3, -.5 * f * f + .5 * f ** 3])
        out.append(w @ p[i:i + 4]); rad.append(w @ r[i:i + 4])
    return np.array(out, dtype=F), np.array(rad, dtype=F)


def rope(P, points, radii, squash=1., fine=9):
    """Distance to a tapering run; squash < 1 flattens it across the dog."""
    path, radius = curve(points, radii, fine) if len(points) > 2 else (np.array(points, F), np.array(radii, F))
    if squash != 1:
        P = P / A(squash, 1, 1); path = path / A(squash, 1, 1)
    best = np.full(len(P), 1e3, F)
    for i in range(len(path) - 1):
        a, b = path[i], path[i + 1]; ba = b - a
        h = np.clip((P - a) @ ba / max(float(ba @ ba), 1e-12), 0, 1)
        q = P - a - h[:, None] * ba
        best = np.minimum(best, np.sqrt((q * q).sum(1)) - (radius[i] + (radius[i + 1] - radius[i]) * h))
    return best * min(squash, 1.)


def ball(P, c, r):
    return np.linalg.norm(P - A(*c), axis=1) - r


def lump(P, c, r, along=None, across=(1, 0, 0)):
    """An ellipsoid: radii across, along and through; its long axis lies along `along`."""
    q = P - A(*c)
    if along is not None:
        y = unit(along); x = np.asarray(across, F); x = unit(x - y * (x @ y)); z = np.cross(x, y)
        q = np.stack([q @ x, q @ y, q @ z], 1)
    k0 = np.linalg.norm(q / A(*r), axis=1); k1 = np.linalg.norm(q / A(*r) ** 2, axis=1)
    return k0 * (k0 - 1) / np.maximum(k1, 1e-6)


def spline(z, keys, values):
    """Smooth interpolation through keyed values, never overshooting them."""
    k = np.array(keys, np.float64); v = np.array(values, np.float64); d = np.diff(v) / np.diff(k)
    total = d[:-1] + d[1:]; inner = np.where(d[:-1] * d[1:] > 0, 2 * d[:-1] * d[1:] / np.where(np.abs(total) < 1e-12, 1, total), 0)
    m = np.concatenate([[d[0]], inner, [d[-1]]])
    z = np.clip(z, k[0], k[-1]); i = np.clip(np.searchsorted(k, z) - 1, 0, len(k) - 2); h = (k[1:] - k[:-1])[i]; t = (z - k[i]) / h
    return ((2 * t ** 3 - 3 * t ** 2 + 1) * v[i] + (t ** 3 - 2 * t ** 2 + t) * h * m[i]
            + (-2 * t ** 3 + 3 * t ** 2) * v[i + 1] + (t ** 3 - t ** 2) * h * m[i + 1]).astype(F)


def outline(q, loop):
    """Signed distance in the plane to a closed outline."""
    best = np.full(len(q), 1e3, F); inside = np.zeros(len(q), bool)
    for a, b in zip(loop, np.roll(loop, -1, 0)):
        e = b - a; w = q - a; t = np.clip(w @ e / max(float(e @ e), 1e-12), 0, 1); d = w - t[:, None] * e; best = np.minimum(best, (d * d).sum(1))
        c = (a[1] > q[:, 1]) != (b[1] > q[:, 1]); inside ^= c & (q[:, 0] < e[0] * (q[:, 1] - a[1]) / (e[1] if e[1] else 1e-9) + a[0])
    return np.where(inside, -1, 1) * np.sqrt(best)


def only(where, f, P):
    """Work a part out only where it could matter; far away elsewhere."""
    d = np.full(len(P), 1e3, F)
    if where.any(): d[where] = f(P[where])
    return d


POOL = ThreadPoolExecutor(5)


def spread(f, P, size=60000):
    """The same work in pieces, side by side."""
    return np.concatenate(list(POOL.map(lambda i: f(P[i:i + size]), range(0, max(len(P), 1), size))))


def curtain(P, path, fall, long, thick, lock=.014, top=.006, seed=0.):
    """Longer hair sculpted as one hanging mass: it leaves the skin along `path`, falls one way,
    thins to its edge, and is parted into locks that end at their own lengths."""
    path = np.array(path, F); f = unit(fall); best = np.full(len(P), 1e3, F); run = 0.; count = len(path) - 1; total = float(np.linalg.norm(np.diff(path, axis=0), axis=1).sum())
    for i in range(count):
        a, b = path[i], path[i + 1]; ba = b - a; u = ba - f * float(ba @ f); reach = float(np.linalg.norm(u)); u = u / max(reach, 1e-6); n = np.cross(u, f); q = P - a
        along = q @ u; t = np.clip(along / reach, 0, 1); root = q - t[:, None] * ba; s = root @ f; side = root @ n; past = along - t * reach; length = float(np.linalg.norm(ba)); at = run + t * length
        L = np.interp(at / total, np.linspace(0, 1, len(long)), long).astype(F) * .62
        # Locks drift as they fall, so no two part along a straight line.
        phase = at / lock + .55 * np.sin(s * 55 + seed) + .4 * np.sin(at * 90 + seed * 3) + seed; ridge = .5 + .5 * np.cos(phase * 2 * np.pi); edge = L * (.88 + .12 * ridge + .06 * np.sin(phase * 2.1))
        down = np.clip(s / np.maximum(edge, 1e-4), 0, 1); half = thick * .62 * (1 - .55 * down) * (.70 + .30 * ridge) + .0010
        d = np.sqrt(np.maximum(np.abs(side) - half, 0) ** 2 + np.maximum(s - edge, 0) ** 2 + np.maximum(-s - top, 0) ** 2 + past ** 2) + np.minimum(np.maximum(np.maximum(np.abs(side) - half, s - edge), -s - top), 0)
        best = np.minimum(best, d); run += length
    return best * .8


def shag(P, along, scale, seed):
    """Rough locks lying one way: 0 in the partings, 1 along the crest of a lock."""
    rng = np.random.default_rng(seed); along = unit(along); total = np.zeros(len(P), F)
    for _ in range(5):
        d = rng.normal(size=3); d = unit(d - along * (d @ along)) + along * rng.uniform(-.22, .22); total += np.sin(P @ d.astype(F) * F(scale * rng.uniform(.7, 1.35)) + F(rng.uniform(0, 6.28)))
    return 1 - np.abs(np.clip(total / 2.6, -1, 1))


def noise(P, scale, seed=0):
    """Cheap smooth noise from summed waves."""
    rng = np.random.default_rng(seed); total = np.zeros(len(P), F)
    for _ in range(7):
        d = unit(rng.normal(size=3)); total += np.sin(P @ d * scale * F(rng.uniform(.7, 1.5)) + F(rng.uniform(0, 6.28)))
    return total / 7


# --- the dog

HEAD = A(0, .70, .35); GRIP = A(0, -.065, .125); GROW = 1.15
COLLAR = (A(0, .647, .282), unit(A(0, .041, .045)))


def to_head(P):
    return (P - HEAD - GRIP * (1 - GROW)) / GROW


def from_head(p):
    return np.asarray(p, F) * GROW + GRIP * (1 - GROW) + HEAD


def mirror(P):
    return np.stack([np.abs(P[:, 0]), P[:, 1], P[:, 2]], 1)


class Dog:
    def __init__(self, breed):
        self.breed = breed; self.setter = breed == 'english-setter'; self.griffon = breed == 'griffon'; self.gsp = breed == 'gsp'; self.cocker = breed == 'english-cocker'
        self.pointer = breed == 'english-pointer'; self.vizsla = breed == 'vizsla'; self.brittany = breed == 'american-brittany'
        # These wear silk rather than wire, the Brittany the least of it.
        self.silky = self.setter or self.cocker or self.brittany
        self.back = self.pick(.915, .96, .945, .935, pointer=.93, vizsla=.91, brittany=.885)
        long = self.pick(1, 1.16, 1.06, .93, pointer=1.07, vizsla=1.02, brittany=.87)
        # Along the muzzle, which is longer in the setter and square in the cocker.
        self.z = lambda v: .07 + (v - .07) * long if v > .07 else v
        self.sections = self.trunk_sections()

    def pick(self, gsp, setter, griffon, cocker=None, pointer=None, vizsla=None, brittany=None):
        """This breed's own value. A cocker is a small setter except where it is given one, and the
        smooth pointers and the Brittany are built as a shorthair is."""
        own = {'gsp': gsp, 'english-setter': setter, 'griffon': griffon, 'english-cocker': cocker, 'english-pointer': pointer, 'vizsla': vizsla, 'american-brittany': brittany}[self.breed]
        return own if own is not None else setter if self.cocker else gsp

    def rear(self, z):
        return -.05 + (z + .05) * self.back if z < -.05 else z

    def trunk_sections(self):
        tuck = self.pick(.079, .089, .086, .118, pointer=.064, vizsla=.071, brittany=.084); out = []
        for z, y, w, h, u in [
                (-.39, .522, .036, .060, .060), (-.355, .528, .064, .084, .086), (-.30, .534, .084, .094, .102), (-.23, .546, .083, .088, .098),
                (-.16, .552, .078, .088, tuck), (-.08, .537, .090, .107, .108), (0, .52, .108, .131, .140), (.08, .512, .117, .145, .164),
                (.16, .516, .112, .148, .172), (.23, .531, .092, .126, .166), (.262, .548, .070, .096, .118), (.285, .555, .046, .070, .084)]:
            if self.setter:
                w *= .955; h *= .99; u *= 1.05 if z > -.05 else .958 if z > -.22 else 1.015
            if self.griffon:
                w *= 1.055; h *= 1.02; u *= 1.045; y -= .003
            if self.cocker:
                # Deep and well sprung, close to the ground, with little tuck behind the ribs.
                w *= 1.08; u *= 1.08 if z > -.05 else 1.16 if z > -.25 else 1.05
            if self.pointer:
                # A deep chest let down to the elbow, and a hard, drawn-up loin.
                w *= .97 if z > -.05 else .95; u *= 1.07 if z > -.05 else 1
            if self.vizsla:
                # Lean and light, the ribs moderately sprung.
                w *= .92; h *= .985; u *= .975
            if self.brittany:
                # Short-coupled and leggy: the chest reaches the elbow and no further.
                w *= 1.02; u *= .955 if z > -.05 else 1
            out.append((self.rear(z), y, w, h, u))
        return np.array(out).T

    def trunk(self, P):
        z, *rest = self.sections; y, w, h, u = [spline(P[:, 2], z, v) for v in rest]
        dy = P[:, 1] - y; up = dy > 0; tall = np.where(up, h, u)
        # The rib cage narrows to the brisket; the back is broad over the ribs.
        keel = np.where(up, 0, np.clip(-dy / u, 0, 1)) ** 1.5; wide = w * (1 - .30 * keel * step(-.10, .10, P[:, 2]))
        q = (np.abs(P[:, 0] / wide) ** 2.15 + np.abs(dy / tall) ** 2.15) ** (1 / 2.15)
        d = smax((q - 1) * np.minimum(wide, tall) * .92, np.maximum(z[0] - P[:, 2], P[:, 2] - z[-1]), .035)
        # Ribs, only just there under a fit dog's coat.
        slope = P[:, 2] + (P[:, 1] - .5) * .42
        fade = step(-.10, -.04, P[:, 2]) * (1 - step(.06, .13, P[:, 2])) * step(.40, .45, P[:, 1]) * (1 - step(.56, .61, P[:, 1]))
        return d - self.pick(.0008, .0003, 0, pointer=.0010, vizsla=.0006, brittany=.0002) * np.sin(slope * 205) * fade

    def torso(self, P):
        """Everything that hangs from the spine rather than from a leg."""
        S = mirror(P); R = self.rear; bulk = self.pick(1, .96, 1.06, 1.04, vizsla=.93)
        d = self.trunk(P)
        # Long back muscles either side of the spine, and the croup over the hips.
        d = smin(d, rope(S, [(.026, .628, .10), (.030, .612, -.02), (.031, .606, R(-.16)), (.026, .600, R(-.28))], [.026, .028, .030, .026]), .026)
        d = smin(d, lump(S, (.052, .566, R(-.262)), (.046 * bulk, .076, .054), (0, .42, 1)), .026)
        # Withers, and the shoulder blade: a flat plate laid back over the ribs.
        d = smin(d, rope(P, [(0, .640, .165), (0, .642, .105), (0, .628, .04)], [.024, .022, .018]), .030)
        # One plain colour shows every edge, so a Vizsla's sinks softly into the shoulder.
        d = smin(d, lump(S, (self.pick(.074, .074, .074, vizsla=.0705) * bulk, .580, .160), (.033, .088, .042), (.12, -1, .74)), self.pick(.013, .013, .013, vizsla=.030))
        # Forechest and the point of the breastbone.
        d = smin(d, lump(S, (.030, .470, .240), (.044, .066, .044)), .026)
        return smin(d, lump(P, (0, .495, .272), (.030, .054, .024), (0, 1, -.35)), .042)

    def neck(self, P):
        S = mirror(P); g = self.pick((1.12, 1.15, 1.18, 1.2), (1.05, 1.08, 1.12, 1.12), (1.12, 1.16, 1.2, 1.2), (1.10, 1.13, 1.16, 1.15),
            pointer=(1.08, 1.08, 1.10, 1.12), vizsla=(1.00, 1.00, 1.03, 1.06), brittany=(1.06, 1.09, 1.12, 1.12))
        d = rope(P, [(0, .562, .205), (0, .616, .258), (0, .660, .300), (0, .702, .338)], [.080 * g[0], .067 * g[1], .056 * g[2], .050 * g[3]], squash=.86, fine=12)
        # The crest runs down into the withers; the throat stays clean.
        d = smin(d, rope(P, [(0, .728, .285), (0, .692, .232), (0, .652, .165)], [.026, .028, .028]), .032)
        return smin(d, rope(S, [(.036, .700, .318), (.045, .632, .285), (.056, .552, .246)], [.018, .021, .026]), .018)

    def foreleg(self, S):
        b = self.pick(1, .97, 1.08, 1.16, vizsla=.93, brittany=.98)
        d = rope(S, [(.074, .508, .226), (.079, .425, .196), (.071, .322, .152)], [.040 * b, .040 * b, .030])
        d = smin(d, lump(S, (.084, .432, .140), (.029 * b, .098, .041 * b), (-.08, -1, -.16)), .011)
        # Elbow, forearm, and the lean run of tendon behind it.
        d = smin(d, rope(S, [(.076, .350, .112), (.072, .318, .128)], [.013, .012]), .014)
        d = smin(d, rope(S, [(.071, .322, .154), (.071, .250, .174), (.069, .165, .192), (.068, .082, .210)], [.0300 * b, .0280 * b, .0205 * b, .0178]), .014)
        d = smin(d, lump(S, (.077, .268, .186), (.019 * b, .062, .018), (0, -1, .25)), .009)
        d = smin(d, rope(S, [(.068, .235, .154), (.067, .150, .177), (.067, .076, .194)], [.0140 * b, .0105, .0095]), .010)
        # Wrist, pastern and dewclaw.
        d = smin(d, lump(S, (.068, .080, .212), (.0198, .024, .0185)), .008)
        d = smin(d, rope(S, [(.068, .074, .211), (.068, .044, .219), (.068, .026, .226)], [.0168, .0158, .0165]), .008)
        return smin(d, rope(S, [(.0525, .056, .208), (.0515, .044, .214)], [.0050, .0044]), .003)

    def hindleg(self, S):
        b = self.pick(1, .97, 1.07, 1.12, pointer=1.05, vizsla=.95); hip = self.rear(-.292); knee = hip + .090; hock = knee - .110; foot = hock + .016
        # Thigh: the deep front muscle, and the hamstrings down to the gaskin.
        d = rope(S, [(.067, .535, hip + .036), (.079, .440, hip + .062), (.077, .345, knee + .004)], [.050 * b, .054 * b, .033])
        d = smin(d, rope(S, [(.062, .540, hip - .040), (.074, .455, hip - .030), (.072, .370, hip - .004), (.069, .290, knee - .052)], [.044 * b, .048 * b, .040 * b, .020]), .013)
        d = smin(d, lump(S, (.074, .345, knee - .042), (.021, .050, .028), (0, 1, .25)), .020)
        d = smin(d, lump(S, (.074, .425, hip + .018), (.046 * b, .100, .058), (0, 1, 0)), .018)
        # The two muscles lie against each other: a soft hollow, not a trench.
        d = smin(d, rope(S, [(.066, .540, hip + .002), (.077, .455, hip + .018), (.075, .370, hip + .048), (.071, .310, hip + .068)], [.045 * b, .049 * b, .036 * b, .025]), .022)
        # Stifle, gaskin, and the web of tendon to the point of the hock.
        d = smin(d, lump(S, (.075, .318, knee + .016), (.021, .028, .017)), .014)
        d = smin(d, rope(S, [(.073, .316, knee - .002), (.071, .240, knee - .046), (.068, .150, hock + .004)], [.0310 * b, .0245 * b, .0165]), .016)
        d = smin(d, rope(S, [(.071, .312, knee - .034), (.070, .235, knee - .078), (.068, .186, hock - .014), (.068, .156, hock - .026)], [.0250 * b, .0180, .0125, .0105]), .014)
        d = smin(d, lump(S, (.068, .138, hock - .001), (.0182, .023, .0205)), .010)
        d = smin(d, rope(S, [(.068, .156, hock - .025), (.068, .112, hock - .013), (.068, .062, foot - .006)], [.0112, .0118, .0112]), .008)
        return smin(d, rope(S, [(.068, .132, hock + .002), (.068, .075, hock + .010), (.068, .028, foot + .002)], [.0156, .0148, .0158]), .008)

    # Four toes: across, reach, radius. The middle pair lead.
    TOES = ((-.0195, .0375, .0088), (-.0072, .0475, .0094), (.0072, .0475, .0094), (.0195, .0375, .0088))

    def paw(self, S, z, size):
        q = (S - A(.068, 0, z)) / size
        d = lump(q, (0, .021, .010), (.0225, .0165, .0260))
        for x, reach, r in self.TOES:
            d = smin(d, rope(q, [(x * .62, .029, .008), (x, .0265, .5 * reach + .004), (x * 1.04, .0128, reach)], [r * .92, r, r * .92]), .0036)
        d = smin(d, lump(q, (0, .0068, .002), (.0145, .0066, .0125)), .003)
        return smax(d, -q[:, 1] + .0012, .004) * size

    def nails(self, S, z, size):
        q = (S - A(.068, 0, z)) / size; d = np.full(len(S), 1e3, F)
        for x, reach, r in self.TOES:
            d = np.minimum(d, rope(q, [(x * 1.04, .0145, reach + .005), (x * 1.05, .0105, reach + .0125), (x * 1.05, .0042, reach + .0170)], [.0036, .0029, .0012]))
        return d * size

    def paws(self):
        hip = self.rear(-.292)
        return ((True, .224, self.pick(1.08, 1.08, 1.13, 1.20, pointer=1.05, vizsla=1.02, brittany=1.05)), (False, hip - .004, self.pick(1.0, 1.0, 1.05, 1.12, vizsla=.95, brittany=.98)))

    def legs(self, P):
        S = mirror(P); out = []; hip = self.rear(-.292)
        for fore, z, size in self.paws():
            near = (P[:, 1] < .62) & ((P[:, 2] > .02) & (P[:, 2] < .36) if fore else (P[:, 2] > hip - .13) & (P[:, 2] < hip + .20)); low = near & (P[:, 1] < .075)
            d = only(near, self.foreleg if fore else self.hindleg, S); d = smin(d, only(low, lambda Q: self.paw(Q, z, size), S), .007)
            out.append(np.minimum(d, only(low, lambda Q: self.nails(Q, z, size), S)))
        return out

    def tail_path(self):
        z = self.rear(-.366); a = lambda *q: [(0, .576 + y, z + dz) for y, dz in q]
        return self.pick(
            (a((.004, .05), (.004, 0), (.014, -.085), (.019, -.165), (.018, -.244)), [.030, .0215, .0158, .0118, .0068]),
            (a((.004, .05), (.002, 0), (.005, -.12), (.015, -.255), (.018, -.36), (.012, -.422)), [.027, .0185, .0125, .0082, .0050, .0026]),
            (a((.004, .05), (.004, 0), (.015, -.09), (.022, -.18), (.018, -.262)), [.031, .0225, .0170, .0140, .0092]),
            # Docked by half, and set on a little low.
            (a((.002, .05), (-.002, 0), (.004, -.055), (.010, -.115), (.012, -.165)), [.030, .0215, .0165, .0125, .0078]),
            # Whole, strong at the root, and drawn out to a tip that curves up a little.
            pointer=(a((.004, .05), (.004, 0), (.007, -.12), (.018, -.24), (.040, -.34), (.062, -.400)), [.031, .0228, .0170, .0132, .0096, .0052]),
            # A third is taken off.
            vizsla=(a((.004, .05), (.003, 0), (.010, -.10), (.018, -.20), (.022, -.292)), [.028, .0190, .0142, .0106, .0062]),
            # Hardly there at all.
            brittany=(a((.003, .05), (.003, 0), (.010, -.040), (.018, -.080), (.023, -.112)), [.029, .0205, .0165, .0130, .0085]))

    # Head: the skull and upper face, the jaw, and the ears, in head space.
    # Measured from assets/source/gsp/form-target/gsp-head-study-v2.png: about
    # two thirds as deep as it is long, the bridge falling gently to the nose.

    def loft(self, p, keys, top, bottom, widths, power, cap=.012):
        """A body along z whose width is keyed at heights from its lower edge (0) to its top (1)."""
        z = p[:, 2]; k = [self.z(v) for v in keys]; T, L = spline(z, k, top), spline(z, k, bottom); h = (T - L) / 2; dy = p[:, 1] - (T + L) / 2
        v = np.clip(dy / h * .5 + .5, 0, 1); levels = np.array([w[0] for w in widths], F); W = np.stack([spline(z, k, w[1]) for w in widths], 1)
        i = np.clip(np.searchsorted(levels, v) - 1, 0, len(levels) - 2); t = np.clip((v - levels[i]) / (levels[i + 1] - levels[i]), 0, 1); t = t * t * (3 - 2 * t); r = np.arange(len(p))
        half = W[r, i] * (1 - t) + W[r, i + 1] * t; n = spline(z, k, power)
        q = (np.abs(p[:, 0] / half) ** n + np.abs(dy / h) ** n) ** (1 / n)
        return smax((q - 1) * np.minimum(half, h) * .85, np.maximum(k[0] - z, z - k[-1]), cap)

    def taper(self, z):
        """How much narrower the muzzle gets than a shorthair's square one, toward the nose."""
        ends = self.pick((1, 1), (1, 1), (1, 1), (1, 1), pointer=(1.04, 1.07), vizsla=(.97, .92), brittany=(.96, .89))
        return np.interp(z, [.05, .085, self.z(.150)], [1, *ends]).astype(F)

    def face(self, p):
        """Skull, muzzle and hanging lips in one."""
        keys = (-.060, -.038, -.012, .013, .036, .054, .071, .093, .122, .146, .158); pick = self.pick; K = lambda *v: np.array(v)
        dome = K(0, .002, .004, .004, .004, .003, 0, 0, 0, 0, 0) * pick(0, 1, .4, -.5, brittany=-.4); stop = K(0, 0, 0, 0, 0, 0, .0010, .0025, .001, 0, 0) * pick(0, 1.2, .5, 1.3)
        deep = K(0, 0, 0, 0, 0, .001, .002, .003, .003, .003, .002) * pick(0, 1, .3, .6, pointer=1.3, vizsla=-.6, brittany=-1.7); slim = pick(1, .93, 1, 1.02, pointer=.97, vizsla=.94, brittany=.98)
        # A pointer's face is dished: cut away under the brow, and up again to the nose. A Vizsla's skull is flat and its stop an easy slope.
        if self.pointer: stop = K(0, 0, 0, -.0008, -.0018, -.0004, .0094, .0096, .0030, -.0024, -.0036)
        if self.vizsla: stop = K(0, .0008, .0024, .0036, .0036, .0028, .0030, .0010, -.0012, -.0018, -.0014)
        if self.brittany: stop = K(-.001, 0, .0008, .0014, .0018, .0024, .0040, .0018, -.0014, -.0034, -.0036)
        slim = slim * self.taper(np.array([self.z(v) for v in keys]))
        top = K(.044, .0580, .0672, .0700, .0668, .0578, .0412, .0275, .0112, -.0008, -.0075) + dome - stop
        low = K(-.028, -.040, -.046, -.0470, -.0500, -.0580, -.0700, -.0770, -.0775, -.0705, -.0590) - deep
        return self.loft(p, keys, top, low, (
            (0, K(.022, .030, .034, .036, .0355, .0345, .0345, .0345, .0345, .0330, .0270) * slim),
            (.22, K(.028, .039, .0450, .0465, .0450, .0420, .0390, .0362, .0342, .0315, .0260) * slim),
            (.55, K(.035, .0480, .0545, .0560, .0540, .0500, .0430, .0350, .0288, .0262, .0225) * slim),
            (.80, K(.036, .0490, .0545, .0550, .0530, .0470, .0375, .0275, .0218, .0212, .0200) * slim),
            (1, K(.030, .0400, .0430, .0430, .0410, .0355, .0280, .0212, .0186, .0190, .0180) * slim)), K(2.1, 2.1, 2.1, 2.1, 2.2, 2.3, 2.5, 2.8, 3.3, 3.4, 3.0))

    EYE_OUT = unit(A(.58, .03, .81)); GAZE = unit(A(.42, -.01, .90))

    def eye(self):
        """Centre, radius and facing of the right-hand eye, set to the depth of the face there."""
        if not hasattr(self, 'eye_at'):
            out = self.EYE_OUT; aim = A(.0350, .0215 + self.pick(0, .0015, .0005), .0640); line = aim + out * np.linspace(-.04, .04, 900, dtype=F)[:, None]
            depth = self.face(line); self.eye_at = line[np.nonzero(depth < 0)[0][-1]] - out * .0106
        return self.eye_at, .0122, self.EYE_OUT

    # The lips part along a shallow upturned V: its height under the nose, and its slope to either side.
    def lip_line(self, p, drop=0.):
        return spline(p[:, 2], [self.z(v) for v in (.030, .070, .110, .150)], [-.0470, -.0500, -.0520, -.0530]) - .78 * np.maximum(np.abs(p[:, 0]) - .002, 0) - drop

    def mouth(self, p):
        """The room between the lips, open below, which the jaw closes into."""
        z = p[:, 2]; k = [self.z(v) for v in (.052, .070, .100, .134, .160)]; half = spline(z, k, [.0235, .0265, .0268, .0245, .0190]) * self.taper(z)
        return smax(smax(np.abs(p[:, 0]) - half, p[:, 1] - self.lip_line(p), .004), k[0] - z, .006)

    def skull(self, p):
        """(distance, distance to the nose, to the lids' opening) of the upper head without its ears."""
        zz = self.z; s = mirror(p); pick = self.pick; d = self.face(p); c, r, out = self.eye(); e = lambda *v: tuple(np.array(c) + np.array(v))
        # Quiet planes: a level brow, the cheekbone running back to the ear.
        d = smin(d, rope(s, [e(-.0180, .0105, -.0010), e(-.0060, .0152, .0010), e(.0100, .0118, -.0070)], [.0042, .0060, .0050]), .015)
        d = smin(d, rope(s, [e(.0040, -.0150, -.006), (.0500, .0020, .030), (.0530, .0080, .004)], [.0040, .0050, .0055]), .016)
        d = smin(d, lump(s, (.0360, -.0290, .014), (.0150, .0230, .0260)), .018)
        d = smax(d, -self.mouth(p), .0030)
        d = d + .0016 * np.exp(-(p[:, 0] / .0060) ** 2) * step(.030, .050, p[:, 1]) * step(-.01, .02, p[:, 2])
        # Nose: a broad flat-topped pad, wings, wide nostrils that curl to the side, and the groove below.
        n = zz(.1500); y = -.0205 + pick(0, 0, 0, pointer=.0030, vizsla=.0010, brittany=.0028); f = pick(1, 1, 1, vizsla=.95, brittany=.90); at = A(0, y, n); P = (p - at) / f + at; T = mirror(P); q = np.abs((P - at) / A(.0212, .0170, .0150)); box = (q ** 3.0).sum(1) ** (1 / 3.0)
        lean = np.clip((y - P[:, 1]) / .015, 0, 1); nose = (box - 1) * .0140 + .0045 * lean ** 1.5 * step(0, .012, P[:, 2] - n)
        nose = f * smin(nose, lump(T, (.0142, y - .0025, n + .0040), (.0088, .0125, .0100)), .005); d = smin(d, nose, .0045)
        for hole in (rope(T, [(.0084, y - .0010, n + .0220), (.0112, y - .0004, n - .0060)], [.0058, .0010]), rope(T, [(.0110, y - .0030, n + .0120), (.0185, y - .0075, n + .0090), (.0240, y - .0088, n + .0020)], [.0036, .0025, .0014])):
            d = smax(d, -hole * f, .0024); nose = smax(nose, -hole * f, .0024)
        d = d + .0026 * np.exp(-(p[:, 0] / .0013) ** 2) * step(y + .0080, y + .0010, p[:, 1]) * step(n - .004, n + .004, p[:, 2])
        # The upper lip is soft: it turns in at its edge, and folds up at the corner of the mouth.
        d = smax(d, -rope(s, [(.0400, -.0540, .046), (.0370, -.0620, zz(.056)), (.0350, -.0700, zz(.068))], [.0010, .0022, .0014]), .0040)
        # Almond lids drawn close over the eye, heavier above.
        # A cocker's upper lid hangs lower: a soft look, not a startled one.
        low = pick(0, 0, 0, .0019, pointer=.0007, brittany=.0008); side = unit(np.cross(A(0, 1, 0), out)); up = np.cross(out, side); d = smin(d, ball(s, c, r + .0013), .0075)
        d = smin(d, rope(s, [tuple(c + out * .0092 + side * u + up * v) for u, v in ((-.0122, .0030 - low), (-.0045, .0086 - low), (.0050, .0080 - low), (.0128, .0012 - low))], [.0014, .0027 + low * .2, .0027 + low * .2, .0014]), .0035)
        q = s - c - out * .0118; q = np.stack([q @ side, q @ up, q @ out], 1); q[:, 1] -= .05 * q[:, 0] - 14 * np.minimum(q[:, 0] + .003, 0) ** 2
        opening = smax(lump(q, (0, 0, 0), (.0110, .0068, .0140)), q[:, 1] - .0062 + low * 1.15, .0030); return smax(d, -opening, .0010), nose, opening

    def ear_leaf(self):
        """Outline of the ear seen from the side: top, then depth below it, front edge and back edge along z."""
        a = np.array([0, .012, .034, .062, .094, .122, .140, .150]); front = np.array([.004, .014, .0185, .0190, .0235, .0245, .0200, .0060]); back = np.array([-.006, -.034, -.056, -.0650, -.0500, -.0270, -.0110, .0010])
        if self.setter: return .0440, a * 1.06, front * .9 - .004, back * .92 - .006
        if self.griffon: return .0590, a * .88, front * .95, back * .92
        # Set level with the eye, long enough to reach the nose, broad and round at the end.
        if self.cocker: return .0350, a * 1.16, front * np.array([.9, .95, 1, 1.05, 1.15, 1.3, 1.5, 1]) - .004, back * np.array([1, 1, 1, .98, 1.12, 1.45, 1.9, 1]) - .004
        # A pointer's is set on just over the eye: broad, soft, and no longer than the jaw is deep.
        if self.pointer: return .0585, a * .88, front * np.array([1, 1, 1, 1, .96, .92, .90, 1]), back * np.array([1, 1.02, 1.04, 1, 1, .96, .90, 1])
        # A Vizsla's is long and thin, and hangs close, broad to its round end.
        if self.vizsla: return .0590, a * 1.04, front * np.array([1, 1, 1, 1.02, 1, 1.02, 1.05, 1]), back * np.array([1, 1, 1, 1, 1.12, 1.35, 1.5, 1])
        # A Brittany's sits high: a short vine leaf, wide at the top.
        if self.brittany: return .0610, a * .74, front * np.array([1, .70, .85, .92, .78, .62, .50, 1]), back * np.array([1, .72, .90, .98, .98, .94, .80, 1])
        return .0590, a * .93, front, back

    def ear_shape(self):
        if not hasattr(self, 'ear_edge'):
            top, keys, front, back = self.ear_leaf(); a = np.linspace(0, keys[-1], 26); self.ear_edge = np.concatenate([np.stack([spline(a, keys, front), top - a], 1), np.stack([spline(a, keys, back), top - a], 1)[::-1]]).astype(F)
        return self.ear_edge

    # How far out the front and back edges hang, from the root down.
    EAR_FRONT = [.0250, .0430, .0550, .0600, .0600, .0580, .0570, .0580]; EAR_BACK = [.0270, .0500, .0730, .0890, .0880, .0800, .0730, .0680]

    def ear(self, s, under):
        """A broad thin leaf that lies along the cheek and neck; `under` is the distance to what it lies on."""
        top, keys, front, back = self.ear_leaf(); a = top - s[:, 1]; long = keys[-1]
        if self.silky:
            # Silky hair over the leather: it waves, and its edge ends in locks.
            ridge = .5 + .5 * np.cos((s[:, 2] / .0165 + .5 * np.sin(a * 50)) * 2 * np.pi); wave = .0016 * ridge * step(.02, .07, a)
        t = np.clip(a / long, 0, 1); f, b = spline(a, keys, front), spline(a, keys, back); z = s[:, 2]; half = self.pick(.0029, .0029, .0029, .0043, pointer=.0031, vizsla=.0030, brittany=.0036) - .0006 * step(0, .3, t); v = np.clip((z - b) / np.maximum(f - b, .016), 0, 1)
        # It leaves the skull in a fold, its front edge keeps to the cheek, and it opens out over the neck behind.
        away = np.array([0, .08, .23, .43, .65, .83, .94, 1]) * long; front_x = spline(a, away, self.EAR_FRONT); back_x = spline(a, away, self.EAR_BACK)
        lay = (wave if self.silky else 0) + front_x + (back_x - front_x) * np.sin((1 - v) * np.pi / 2) ** .9 - .0035 * step(.86, 1, v) * step(.03, .2, t)
        off = smin((s[:, 0] - lay) * .88, under - .0045, .006)
        rim = np.maximum(outline(np.stack([z, s[:, 1]], 1), self.ear_shape()) + half, 0)
        d = np.sqrt(rim ** 2 + np.maximum(np.abs(off) - .0003, 0) ** 2) - half
        return np.where(s[:, 0] > .018, d, 1e3) * .85

    def jaw(self, p):
        """(jaw, tongue, teeth) in head space with the mouth shut."""
        zz = self.z; s = mirror(p); keys = (.018, .050, .085, .122, self.pick(.1445, .1445, .1445, pointer=.1535, vizsla=.1495, brittany=.1510)); K = lambda *v: np.array(v); low = K(-.0420, -.0500, -.0690, -.0735, -.0700) - self.pick(0, .002, .001, pointer=.001, brittany=-.0018); T = self.taper(np.array([zz(v) for v in keys]))
        # A pointer's square lips need a chin as square to close on.
        full = self.pick(0, 0, 0, pointer=.0026, vizsla=0, brittany=0)
        d = self.loft(p, keys, K(-.030, -.036, -.042, -.042, -.044), low, ((0, K(.0130, .0150, .0200, .0215, .0185 + full) * T), (1, K(.0190, .0215, .0252, .0246, .0215 + full * .6) * T)), K(2.4, 2.6, 3.0, 3.2, 3.0), .010)
        d = smax(d, p[:, 1] - self.lip_line(p, .0012), .0020)
        if self.griffon:
            beard = lump(p, (0, -.0760, zz(.1180)), (.0215, .0215, .0290), (0, -1, -.10)); d = smin(d, smax(beard, p[:, 1] - self.lip_line(p, .0030), .004), .006)
        tongue = lump(p, (0, -.0530, zz(.085)), (.0120, .0030, .044)); teeth = rope(s, [(.0100, -.0600, zz(.134)), (.0106, -.0540, zz(.1345)), (.0100, -.0490, zz(.1335))], [.0024, .0018, .0006])
        return d, tongue, teeth

    # Longer hair, sculpted as part of the skin.

    def feathering(self, P):
        """What hangs from the trunk and legs, and from the tail."""
        R = self.rear; S = mirror(P); tz = R(-.366); body = np.full(len(P), 1e3, F); tail = body.copy()
        # Silk is not sculpted at all: it is laid on in ribbons (cards.py).
        if self.griffon:
            low = P[:, 1] < .52
            body = np.minimum.reduce([
                only(low, lambda Q: curtain(Q, [(0, .425, R(-.12)), (0, .385, 0), (0, .352, .09), (0, .350, .17), (0, .392, .245), (0, .46, .290)], (0, -.98, -.10), [.002, .012, .024, .026, .022, .010], .024, lock=.022, top=.050, seed=1.1), P),
                only(low, lambda Q: curtain(Q, [(.074, .43, .110), (.071, .335, .122), (.069, .25, .152), (.067, .15, .178)], (0, -.72, -.70), [.012, .020, .020, .010], .010, lock=.016, seed=2.0), S),
                only(low, lambda Q: curtain(Q, [(.066, .50, R(-.368)), (.069, .41, R(-.350)), (.069, .340, R(-.312))], (0, -.84, -.54), [.012, .020, .008], .013, lock=.020, top=.014, seed=3.3), S)])
            tail = curtain(P, [(0, .578, tz - .03), (0, .588, tz - .12), (0, .594, tz - .24)], (0, -.80, -.60), [.012, .022, .014], .013, lock=.016, seed=.4)
        return body, tail

    def rough(self, P, d):
        """A griffon's harsh coat stands off in locks all over."""
        if not self.griffon or self.smooth: return d
        legs = step(.40, .30, P[:, 1]); ahead = step(.20, .27, P[:, 2]) * (1 - legs); lock = shag(P, (0, -.40, -1), 230, 11) * (1 - legs - ahead) + shag(P, (0, -1, -.25), 260, 12) * legs + shag(P, (0, -.8, -.6), 230, 13) * ahead
        p = to_head(P); face = step(.02, .06, p[:, 2]) * (P[:, 2] > .33); return d - (.0046 * lock - .0016) * (1 - face * .75) * step(.02, .06, P[:, 1])

    def whiskers(self, s, d):
        """A griffon's eyebrows and moustache, in head space (x >= 0)."""
        zz = self.z; lip = lump(s, (.0245, -.0500, zz(.1200)), (.0130, .0220, .0350), (.12, -1, -.22)); cheek = lump(s, (.0370, -.0400, .0620), (.0120, .0250, .0320), (.10, -1, -.55))
        return smin(d, smin(lip, cheek, .016), .010)

    # --- whole surfaces in the bind pose

    # Set while the body alone is being worked: the ears belong to the head.
    bald = False

    def trunk_field(self, P):
        return self.body_field(P, True)[1]['trunk']

    def bare_field(self, P):
        """Trunk, limbs and tail without anything hanging from them: what the feathering grows from."""
        S = mirror(P); d = smin(self.torso(P), self.neck(P), .034); fore, hind = self.legs(P); return smin(smin(smin(d, fore, .018), hind, .020), rope(P, *self.tail_path()), .016)

    def core_field(self, P):
        return self.body_field(P)

    def jaw_core(self, P):
        return self.jaw_field(P)

    def body_field(self, P, parts=False):
        """Trunk, neck, limbs, tail and upper head as one skin; with its parts for the weights."""
        x, y, z = P.T
        torso = only((y > .28) & (z < .40), self.torso, P); neck = only((y > .42) & (z > .06), self.neck, P)
        fore, hind = self.legs(P); tail = only((z < self.rear(-.27)) & (y > .50), lambda Q: rope(Q, *self.tail_path()), P)
        d = smin(torso, neck, .034); d = smin(d, fore, .018); d = smin(d, hind, .020); hang, flag = self.feathering(P); tail = np.minimum(tail, flag); d = smin(d, tail, .016); d = smin(d, hang, .012)
        near = P[:, 2] > .20; skull, nose, opening, ears = [np.full(len(P), 1e3, F) for _ in range(4)]
        if near.any():
            p = to_head(P[near]); a, nose[near], opening[near] = self.skull(p); skull[near] = a * GROW
            e = smin(d[near], skull[near], .024); m = mirror(p); by = (m[:, 1] > (-.165 if self.cocker else -.13)) & (m[:, 1] < .085) & (m[:, 2] < .05) & (m[:, 2] > -.10); got = np.full(len(p), 1e3, F); got[by] = self.ear(m[by], e[by] / GROW) * GROW; ears[near] = got
            # The neck's fullness never fills the mouth.
            if self.griffon: e = self.whiskers(mirror(p), e / GROW) * GROW
            e = np.where(p[:, 2] > .022, smax(e, -self.mouth(p) * GROW, .0034), e)
            whole = d.copy(); whole[near] = e; d[near] = smin(e, ears[near], .0090)
        else: whole = d
        return (d, dict(torso=torso, neck=neck, fore=fore, hind=hind, tail=tail, skull=skull, nose=nose, opening=opening, ears=ears, trunk=whole)) if parts else d

    def jaw_field(self, P, parts=False):
        d, tongue, teeth = [v * GROW for v in self.jaw(to_head(P))]; whole = np.minimum(np.minimum(d, tongue), teeth)
        return (whole, (d, tongue, teeth)) if parts else whole

    smooth = False

    def scene(self, P):
        """What shades what: the whole dog without the roughness of its coat."""
        self.smooth = True; d = np.minimum(self.body_field(P), self.jaw_field(P)); self.smooth = False; return d

    # --- skinning, surface and lie of the coat

    def joints(self, fore):
        """(height, length along the dog) of each joint of a leg."""
        hip = self.rear(-.292)
        return [(.515, .205), (.320, .150), (.070, .212), (.022, .224)] if fore else [(.515, hip), (.310, hip + .090), (.140, hip - .020), (.023, hip - .004)]

    def on_ear(self, P, parts):
        return np.maximum(self.on_leather(P, parts), step(.0070, .0010, self.locks['head'].field(mirror(P)))) if self.silky and hasattr(self, 'locks') else self.on_leather(P, parts)

    def on_leather(self, P, parts):
        return step(.008, -.004, parts['ears'] - parts['skull']) * step(.014, .004, parts['ears']) * step(.006, .034, self.ear_leaf()[0] - to_head(P)[:, 1])

    def weights(self, P, parts):
        """The joints each point follows: as generatedGsp.ts binds its own skin."""
        n = len(P); W = np.zeros((n, len(BONES)), F); x, y, z = P.T
        nb = np.maximum(step(.20, .33, z) * step(.50, .68, y), step(.25, .345, z))
        hb = step(-.024, .030, (y - .6825) * .59 + (z - .3065) * .81)
        loin = step(.07, .20, -z)
        W[:, B['head']] = hb; W[:, B['neck']] = (1 - hb) * nb; W[:, B['pelvis']] = (1 - hb) * (1 - nb) * loin; W[:, B['body']] = (1 - hb) * (1 - nb) * (1 - loin)

        def take(name, w):
            nonlocal W
            W = W * (1 - w)[:, None]; W[:, B[name]] += w
        ear = self.on_ear(P, parts); take('ear-left', np.where(x < 0, ear, 0)); take('ear-right', np.where(x >= 0, ear, 0))
        take('tail', step(.020, -.020, parts['tail'] - np.minimum(parts['torso'], parts['hind'])) * step(self.rear(-.33), self.rear(-.40), z))
        base = np.minimum(parts['torso'], parts['neck'])
        for fore, key in ((True, 'fore'), (False, 'hind')):
            chain = self.joints(fore); top, along = chain[0]; hold = step(0, .115, top + .035 - y)
            if fore: hold = hold + (step(0, .095, top + .022 + (z - along) * .35 - y) - hold) * .45
            own = np.maximum(step(-.014, .022, base - parts[key]), step(.34, .30, y) * step(-.03, .0, base - parts[key])) * (z > 0 if fore else z <= 0)
            share = np.zeros((n, 4), F); share[:, 0] = 1
            for k, band in enumerate((.045, .025, .014), 1):
                b = step(0, band * 2, chain[k][0] + band - y); share *= (1 - b)[:, None]; share[:, k] = b
            for right, side in ((False, 'left'), (True, 'right')):
                name = f"{'front' if fore else 'hind'}-{side}"; w = own * hold * ((x >= 0) == right)
                W = W * (1 - w)[:, None]
                for k, part in enumerate(('', '-lower', '-distal', '-paw')): W[:, B[name + part]] += w * share[:, k]
        return W

    def lie(self, P, N, parts):
        """Which way the coat is brushed."""
        x, y, z = P.T; n = len(P); way = lambda *v: np.stack([np.broadcast_to(np.asarray(c, F), (n,)) for c in v], 1)
        d = way(0, -.30, -1)

        def brush(to, w):
            nonlocal d
            d = d * (1 - w)[:, None] + to * w[:, None]
        trunk = np.minimum(parts['torso'], parts['neck'])
        brush(way(0, -1, -.22), np.maximum(step(.012, -.012, np.minimum(parts['fore'], parts['hind']) - trunk), step(.36, .30, y)))
        brush(way(0, -.25, 1), step(.05, .02, y))
        brush(way(0, -.85, -.55), step(.02, -.02, parts['neck'] - parts['torso']) * step(.16, .24, z))
        brush(way(np.sign(x) * .25, -.25, -1), step(.012, -.012, parts['skull'] - parts['neck']))
        brush(way(np.sign(x) * .25, -1, -.12), step(.004, -.001, parts['ears'] - np.minimum(parts['skull'], parts['neck'])) * step(.014, .004, parts['ears']))
        brush(way(0, 0, -1), step(.004, -.004, parts['tail'] - parts['torso']))
        d = d + .22 * np.stack([noise(P, 26, 1), noise(P, 26, 2), noise(P, 26, 3)], 1) * self.pick(.6, 1.2, 2.2, brittany=1.1)
        return unit(d - N * (d * N).sum(1)[:, None])

    def surface(self, P, N, parts):
        """(bare, mouth, long hair, ear)."""
        p = to_head(P); x, y, z = P.T; pick = self.pick; S = mirror(P); room = self.mouth(p); face = p[:, 2] > .024
        nose = step(.0016, .0004, parts['nose']) * face
        lids = step(.0026, .0008, parts['opening']) * (np.abs(p[:, 0]) > .012)
        inside = step(.0022, .0004, np.abs(room)) * face * (np.abs(p[:, 0]) < .0235) * step(-.1, -.4, N[:, 1]) * step(self.z(.158), self.z(.148), p[:, 2])
        # The lips are lined too, as an open mouth shows.
        lined = np.maximum(step(.10, .45, -N[:, 0] * np.sign(x)), step(.20, .60, -N[:, 2])) * step(-.036, -.042, p[:, 1]); inside = np.maximum(inside, step(.0065, .0025, np.abs(room)) * face * (np.abs(p[:, 0]) < .0300) * lined * step(self.z(.170), self.z(.160), p[:, 2]))
        rim = step(.0060, .0020, room) * (p[:, 2] > .034) * step(-.45, -.85, N[:, 1]) * .7 * (1 - inside)  # bare and mouth together would be tooth
        pad = np.zeros(len(P), F); nail = np.zeros(len(P), F)
        for _, at, size in self.paws():
            nail = np.maximum(nail, step(.0009, .0002, self.nails(S, at, size)) * (y < .035))
            pad = np.maximum(pad, step(.0065, .003, y) * step(-.35, -.7, N[:, 1]) * (np.abs(z - at) < .08))
        bare = np.clip(np.maximum.reduce([nose, lids, rim, pad, nail]), 0, 1); hang, flag = self.feathering(P); skin = np.minimum.reduce([parts['torso'], parts['neck'], parts['fore'], parts['hind']])
        long = np.maximum(step(.004, .012, skin) * step(.006, .001, hang), step(.005, .001, flag))
        if self.griffon: long = np.maximum(long, step(.0015, .005, self.face(p) * GROW) * (p[:, 2] > -.01) * (parts['ears'] > .006))
        return bare, np.maximum(inside, nail), long * (1 - np.maximum(bare, inside)), self.on_ear(P, parts)


# --- a low dog

# How far a cocker's body is let down between its legs (m): COCKER_DROP in generatedGsp.ts.
DROP = .065


def let_down(dog, p):
    """A cocker is sculpted on the tall bones and then let down: the body as it is, the legs drawn shorter above the wrist and the hock."""
    if not dog.cocker or p is None: return p
    y = p.V[:, 1]; fall = np.full(len(y), DROP, F); legs = {'front': np.clip((y - .07) / .35, 0, 1) * DROP, 'hind': np.clip((y - .10) / .34, 0, 1) * DROP}
    share = p.W / np.maximum(p.W.sum(1, keepdims=True), 1e-6); down = np.zeros(len(y), F)
    for name, i in B.items(): down += share[:, i] * legs.get(name.split('-')[0], fall)
    p.V = p.V.copy(); p.V[:, 1] -= down; return p


# --- meshing

def polygonise(field, low, high, voxel, close=None):
    """The zero surface over a box, worked out finely only close to it; `close` is a quicker field good only there."""
    n = np.ceil((np.asarray(high) - low) / voxel).astype(int); axes = [low[i] + np.arange(n[i], dtype=F) * voxel for i in range(3)]
    s = 5; mid = (s - 1) / 2 * voxel; X, Y, Z = np.meshgrid(*[axes[i][::s] + mid for i in range(3)], indexing='ij'); Q = np.stack([X, Y, Z], -1).reshape(-1, 3).astype(F)
    rough = spread(field, Q).reshape(X.shape)
    grow = lambda a: np.kron(a, np.ones((s,) * 3, a.dtype))[:n[0], :n[1], :n[2]]
    full = grow(rough).copy(); at = np.argwhere(grow(np.abs(rough) < s * voxel * .95 + .003))
    full[at[:, 0], at[:, 1], at[:, 2]] = spread(close or field, np.stack([axes[k][at[:, k]] for k in range(3)], -1))
    lim = voxel * 6; grid = openvdb.FloatGrid(background=lim); grid.gridClass = openvdb.GridClass.LEVEL_SET; grid.copyFromArray(np.clip(full, -lim, lim))
    points, quads = grid.convertToQuads(isovalue=0)
    return (points * voxel + low).astype(F), np.concatenate([quads[:, [2, 1, 0]], quads[:, [3, 2, 0]]]).astype(np.int64)


def islands(V, I, least):
    """Drop stray crumbs."""
    label = np.arange(len(V))
    while True:
        new = label.copy(); np.minimum.at(new, I.ravel(), np.repeat(label[I].min(1), 3)); new = new[new]
        if (new == label).all(): break
        label = new
    count = np.bincount(label[I[:, 0]], minlength=len(V)); return I[count[label[I[:, 0]]] >= least]


def compact(V, I):
    used = np.unique(I); at = np.full(len(V), -1); at[used] = np.arange(len(used)); return V[used], at[I]


def thin(V, I, triangles, keep=None):
    """Fewer triangles, spent where the form turns; `keep` (0..1) marks what to spare."""
    if len(I) <= triangles: return V, I
    mesh = bpy.data.meshes.new('m'); mesh.from_pydata(V.tolist(), [], I.tolist()); ob = bpy.data.objects.new('m', mesh); bpy.context.collection.objects.link(ob)
    m = ob.modifiers.new('thin', 'DECIMATE'); m.ratio = triangles / len(I); m.use_collapse_triangulate = True
    if keep is not None:
        group = ob.vertex_groups.new(name='keep'); levels = np.round(np.clip(keep, 0, 1) * 10).astype(int)
        for level in range(1, 11):
            index = np.nonzero(levels == level)[0]
            if len(index): group.add(index.tolist(), level / 10, 'REPLACE')
        m.vertex_group = 'keep'; m.invert_vertex_group = True; m.vertex_group_factor = 1.
    done = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh(); done.calc_loop_triangles()
    P = np.empty(len(done.vertices) * 3, F); done.vertices.foreach_get('co', P); T = np.empty(len(done.loop_triangles) * 3, np.int32); done.loop_triangles.foreach_get('vertices', T)
    return P.reshape(-1, 3), T.reshape(-1, 3).astype(np.int64)


def gradient(field, P, e=.0009):
    return unit(np.stack(list(POOL.map(lambda a: field(P + e * a) - field(P - e * a), np.eye(3, dtype=F))), -1))


def settle(field, P, rounds=3, reach=.002):
    """Put thinned points back on the true surface."""
    for _ in range(rounds): P = P - gradient(field, P) * np.clip(field(P), -reach, reach)[:, None] * .8
    return P


def face_out(V, I, N):
    f = np.cross(V[I[:, 1]] - V[I[:, 0]], V[I[:, 2]] - V[I[:, 0]]); flip = (f * N[I].sum(1)).sum(1) < 0
    return I[:, ::-1] if flip.mean() > .5 else I


def even(W, I, rounds):
    """Soften skin weights over the surface."""
    n = len(W); edges = np.concatenate([I[:, [0, 1]], I[:, [1, 2]], I[:, [2, 0]]]); count = np.maximum(np.bincount(edges.ravel(), minlength=n), 1)[:, None]
    for _ in range(rounds):
        total = np.zeros_like(W); np.add.at(total, edges[:, 0], W[edges[:, 1]]); np.add.at(total, edges[:, 1], W[edges[:, 0]]); W = W * .5 + total / count * .5
    return W


def pack_weights(W):
    top = np.argsort(-W, axis=1)[:, :4]; w = np.take_along_axis(W, top, 1); w = w / w.sum(1, keepdims=True)
    q = np.floor(w * 255 + .5).astype(int); q[:, 0] += 255 - q.sum(1); return np.where(q > 0, top, 0).astype('u1'), q.astype('u1')


def shade(scene, P, N, gain=.62, reaches=((.045, .34), (.10, .42))):
    """How open each point is to the sky and its surroundings."""
    s = np.ones(len(P), F)
    for reach, weight in reaches: s -= weight * gain * np.clip((reach - scene(P + N * reach)) / reach, 0, 1)
    return np.clip(s, .45, 1)


class Part:
    """One finished piece of skin."""
    FIELDS = ('bare', 'mouth', 'length', 'ear', 'ao', 'eye', 'tip', 'lock')

    def __init__(self, V, N, I, W, lie, uv=None, tangent=None, **values):
        self.V, self.N, self.I, self.W, self.lie = V, N, I, W, lie
        self.uv = np.zeros((len(V), 2), F) if uv is None else uv; self.tangent = np.tile(A(1, 0, 0, 1), (len(V), 1)) if tangent is None else tangent
        for key in self.FIELDS: setattr(self, key, np.broadcast_to(np.asarray(values.get(key, 0), F), (len(V),)).copy())


def join(parts):
    base = np.cumsum([0] + [len(p.V) for p in parts]); all_ = lambda key: np.concatenate([getattr(p, key) for p in parts])
    return Part(all_('V'), all_('N'), np.concatenate([p.I + b for p, b in zip(parts, base)]), all_('W'), all_('lie'), all_('uv'), all_('tangent'), **{key: all_(key) for key in Part.FIELDS})


def rigid(n, bone):
    W = np.zeros((n, len(BONES)), F); W[:, B[bone]] = 1; return W


def eyes(dog, quality):
    c, r, out = dog.eye(); rings, around = (7, 18) if quality == 'high' else (4, 10); found = []
    for sign in (-1, 1):
        f = out * A(sign, 1, 1); a = unit(np.cross(A(0, 1, 0), f)); b = np.cross(f, a); V = [f]; I = []
        for i in range(1, rings + 1):
            t = i / rings * 1.45
            for j in range(around):
                u = j / around * 2 * np.pi; V.append(f * np.cos(t) + (a * np.cos(u) + b * np.sin(u)) * np.sin(t))
        for j in range(around): I.append((0, 1 + j, 1 + (j + 1) % around))
        for i in range(rings - 1):
            for j in range(around):
                p, q = 1 + i * around + j, 1 + i * around + (j + 1) % around; I += [(p, p + around, q), (q, p + around, q + around)]
        N = unit(np.array(V, F)); P = from_head(N * r + c * A(sign, 1, 1))
        # The eye's own facing rides in the lie of the coat: the iris is drawn round it.
        found.append(Part(P, N, face_out(P, np.array(I), N), rigid(len(P), 'head'), np.tile(dog.GAZE * A(sign, 1, 1), (len(P), 1)), bare=1, ao=.55 + .45 * step(.7, -.5, N[:, 1]), eye=1))
    return found


# --- file

def picture(pixels, quality):
    """A picture as webp bytes, its first row at v = 0."""
    size = len(pixels); image = bpy.data.images.new('out', size, size); image.colorspace_settings.name = 'Non-Color'; rgba = np.ones((size, size, 4), F); rgba[..., :3] = np.clip(pixels[::-1], 0, 1); image.pixels.foreach_set(rgba.ravel())
    path = os.path.join(bpy.app.tempdir, 'out.webp'); image.file_format = 'WEBP'; image.filepath_raw = path; image.save(quality=quality); bpy.data.images.remove(image)
    with open(path, 'rb') as f: return f.read()


class Blocks:
    """The body of the file, a block at a time, each on a four-byte boundary."""

    def __init__(self, data=b''): self.data = data

    def add(self, data):
        at = len(self.data); self.data += data; self.data += b'\0' * (-len(self.data) % 4); return at

    def mesh(self, p):
        """One Part, and where its pieces went."""
        block = self.add; u8 = lambda *v: np.round(np.clip(np.stack(v, 1), 0, 1) * 255).astype('u1').tobytes(); i8 = lambda v: np.round(np.clip(v, -1, 1) * 127).astype('i1').tobytes()
        low, high = p.V.min(0), p.V.max(0); centre, half = (low + high) / 2, float((high - low).max() / 2); bones, weights = pack_weights(p.W)
        assert len(p.V) < 65536 and all(np.isfinite(v).all() for v in (p.V, p.N, p.lie, p.W, p.uv, p.tangent))
        return {'vertices': len(p.V), 'indices': int(p.I.size), 'centre': [round(float(v), 6) for v in centre], 'half': round(half, 6),
            'position': block(np.round((p.V - centre) / half * 32767).astype('<i2').tobytes()), 'normal': block(i8(p.N)), 'lie': block(i8(p.lie)), 'tangent': block(i8(p.tangent)), 'uv': block(np.round(np.clip(p.uv, 0, 1) * 65535).astype('<u2').tobytes()),
            'skinIndex': block(bones.tobytes()), 'skinWeight': block(weights.tobytes()),
            'surface': block(u8(p.bare, p.eye, p.mouth, p.length)), 'shade': block(u8(p.ao, p.tip, p.lock, p.ear)), 'index': block(p.I.astype('<u2').tobytes())}


def write(breed, levels, ribbons):
    blocks, found = Blocks(), []
    for quality, (p, pictures) in levels.items():
        relief = picture(pictures['NORMAL'], 76); hair = picture(pictures['EMIT'], 64)
        found.append({'quality': quality, 'skin': int(p.skin), **blocks.mesh(p), 'relief': [blocks.add(relief), len(relief)], 'hair': [blocks.add(hair), len(hair)]})
    header = {'breed': breed, 'bones': BONES, 'levels': found}; return save(breed, header, put_cards(header, blocks.data, ribbons))


def put_cards(header, body, ribbons):
    """The ribbons of each quality at the end of the file, where they can be laid again without the rest."""
    blocks = Blocks(body); header['cardsAt'] = len(body)
    for level in header['levels']: p = ribbons[level['quality']]; level['cards'] = blocks.mesh(p) if p else None
    return blocks.data


def save(breed, header, body):
    text = json.dumps(header, separators=(',', ':')).encode(); text += b' ' * (-(len(text) + 8) % 4)
    path = os.path.join(OUT, f'dog-{breed}.bin')
    with open(path, 'wb') as f: f.write(b'UPDG' + struct.pack('<I', len(text)) + text + body)
    return os.path.getsize(path)


# Quads over half the body, triangles over half the head and jaw, and the width of the atlas.
LEVELS = {'high': (dict(body=4600, hair=2600, head=5400, jaw=420), 2048), 'lite': (dict(body=980, hair=600, head=1120, jaw=220), 1024)}
VOXEL = {'body': .0022, 'head': .0013, 'jaw': .0011}


def main():
    """Each breed is sculpted, retopologised and baked by its own Blender. DOG_PIECES keeps the sculpts between runs."""
    names = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else list(BREEDS)
    if len(names) > 1:
        for name in names: subprocess.run([bpy.app.binary_path, '-b', '--factory-startup', '--python-exit-code', '1', '--python', os.path.abspath(__file__), '--', name], check=True)
        return
    import bake, cards, sculpt
    start = time.time(); bpy.ops.wm.read_factory_settings(use_empty=True); dog = sculpt.plan(Dog(names[0])); highs = {}; keep = os.environ.get('DOG_PIECES')
    for name in ('body', 'head', 'jaw'):
        path = keep and os.path.join(keep, f'{names[0]}-{name}.npz')
        if path and os.path.exists(path): p = sculpt.Piece(**np.load(path))
        else:
            p = sculpt.piece(dog, name, VOXEL[name], 1, True)
            if path: np.savez(path, **p.__dict__)
        # How pale each point of hair is: darker at the root, no two locks alike.
        highs[name] = bake.big_mesh('high-' + name, p.V, p.I, np.stack([np.clip(.5 + (p.run - .45) * .55 + (p.tone - .5) * .75, 0, 1), p.deep, p.hair], 1))
    bake.light(highs)
    levels = {}
    for quality, (faces, size) in LEVELS.items():
        # Long or thin ears take more of the head's faces, or their two sides cross.
        if dog.cocker or dog.vizsla or dog.pointer or dog.brittany: faces = {**faces, 'head': round(faces['head'] * (1.25 if dog.cocker else 1.15))}
        parts, pictures = bake.build(dog, highs, faces, size)
        # The mouth is only seen open, so it is not lit as if it were shut.
        for part in parts: part.ao = np.maximum(shade(dog.scene, part.V, part.N), .80 * part.mouth)
        whole = join(parts + eyes(dog, quality)); whole = let_down(dog, whole); whole.skin = sum(p.I.size for p in parts); levels[quality] = whole, pictures
        print('dog', names[0], quality, len(whole.V), 'vertices', len(whole.I), 'triangles', f'{time.time() - start:.0f}s', flush=True)
    print('dog', names[0], write(names[0], levels, {quality: cards.ribbons(dog, quality) for quality in LEVELS}), 'bytes', f'{time.time() - start:.0f}s', flush=True)


if __name__ == '__main__':
    # The other stages import this file by name.
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); sys.modules['build_dogs'] = sys.modules['__main__']; main()
