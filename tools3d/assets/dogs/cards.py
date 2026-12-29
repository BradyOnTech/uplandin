"""Hanging hair as layered ribbons, each printed with a few dozen fine strands.

A sculpted lock is solid to its tip, which suits a griffon's harsh wire but
turns a setter's silk to paper. Here every ribbon leaves the skin where the
hair grows, falls as the hair falls, and carries the strands' own outline
(src/three/dogs/dogHairCards.ts draws it), so an edge is fine hair and the
light passes between. Rows of them overlap into a full plume.

The setter's feathering is made of nothing else; its ears and all the
griffon's sculpted furnishings get a thin outer layer that breaks their edges.

    blender -b --factory-startup --python tools3d/assets/dogs/cards.py -- english-setter

lays new ribbons over dogs already built, in seconds, without sculpting them again.
"""
import json, os, struct, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_dogs as D
import groom, sculpt
from build_dogs import A, F, step, unit

# How many ribbons, and how finely each is bent, for one quality.
GRADES = {'high': dict(gap=1.0, wide=.95, bends=3), 'lite': dict(gap=3.0, wide=2.0, bends=2)}
TILES = 4


class Cards:
    """Ribbons over half a dog: paths, half widths, the way each faces, and what the shader is told of it."""

    def __init__(self, bends):
        self.bends = bends; self.rows = []

    def add(self, path, half, face, root, tone, ear=0., open_=1., lit=None):
        """`path` (n, J, 3) is resampled to this grade's bends; `face` (n, 3) is what each ribbon turns to the light."""
        J = path.shape[1]; t = np.linspace(0, J - 1, self.bends + 1); k = np.minimum(t.astype(int), J - 2); f = (t - k)[None, :, None].astype(F); path = path[:, k] * (1 - f) + path[:, k + 1] * f; n = len(path)
        wide = lambda v: np.broadcast_to(np.asarray(v, F), (n,)).copy(); self.rows.append((path.astype(F), wide(half), unit(np.broadcast_to(face, (n, 3)).astype(F)), unit(np.broadcast_to(face if lit is None else lit, (n, 3)).astype(F)), root.astype(F), wide(tone), wide(ear), wide(open_)))

    def half(self):
        if not self.rows: return None
        return [np.concatenate(v) for v in zip(*self.rows)]


def turned(face, tangent, angle):
    """`face` swung about the ribbon's own length."""
    face = unit(face - tangent * (face * tangent).sum(1)[:, None]); side = np.cross(tangent, face); return face * np.cos(angle)[:, None] + side * np.sin(angle)[:, None]


def hang(dog, cards, grade, skin, path, fall, long, half, rows, gap, seed, face, swing, layers=None, **how):
    """A fringe of ribbons from a line on the dog; `swing` is how far they turn from `face` (rad)."""
    locks = groom.Locks(); groom.fringe(dog, locks, skin, path, fall, long, half * grade['wide'], rows, gap * grade['gap'], seed, **how); n = len(locks.path)
    if not n: return
    rng = np.random.default_rng(seed + 7); tangent = unit(locks.path[:, 2] - locks.path[:, 0]); look = turned(np.tile(A(*face), (n, 1)), tangent, rng.uniform(-swing, swing, n))
    # Hair beneath is shaded by what lies over it.
    deep = locks.path[:, 0, 0]; deep = (deep - deep.min()) / max(float(np.ptp(deep)), 1e-4); cards.add(locks.path, locks.radius, look, locks.flat, rng.uniform(0, 1, n), open_=.82 + .18 * deep, lit=A(*face))


def silk(dog, cards, grade):
    """A setter's feathering: brisket and belly, forelegs, breeches and flag."""
    R = dog.rear; tz = R(-.366); skin = lambda P: dog.bare_field(P); soft = dict(lift=.10, droop=.16, curl=.16, gather=.12, clump=1.6)
    hang(dog, cards, grade, skin, [(0, .500, .300), (0, .440, .280), (0, .392, .245), (0, .352, .17), (0, .355, .09), (0, .372, .02), (0, .405, -.06), (0, .435, R(-.14)), (0, .458, R(-.20))], (0, -.94, -.34), [.050, .080, .108, .124, .122, .110, .088, .058, .028], .0088, (0, .007, .014, .022, .031), .0135, 111, (1, 0, .15), .80, spray=.11, **soft)
    hang(dog, cards, grade, skin, [(.016, .600, .315), (.018, .545, .308), (.018, .480, .294)], (.04, -.96, -.16), [.035, .060, .074], .0088, (-.012, .002, .016, .030), .0150, 121, (.45, 0, 1), .60, spray=.10, **soft)
    hang(dog, cards, grade, skin, [(.074, .43, .108), (.071, .335, .122), (.069, .25, .152), (.067, .16, .176), (.067, .080, .196)], (0, -.72, -.70), [.055, .100, .112, .084, .034], .0074, (-.008, -.003, .002, .007), .0105, 131, (1, 0, 0), .60, spray=.10, **soft)
    hang(dog, cards, grade, skin, [(.058, .535, R(-.380)), (.066, .46, R(-.366)), (.069, .39, R(-.342)), (.069, .33, R(-.312)), (.069, .270, R(-.300))], (0, -.88, -.46), [.050, .105, .122, .092, .034], .0088, (-.024, -.014, -.005, .004, .013, .021), .0145, 141, (.8, 0, -.6), .85, spray=.10, **soft)
    hang(dog, cards, grade, skin, [(0, .574, tz - .020), (0, .580, tz - .12), (0, .590, tz - .25), (0, .592, tz - .36), (0, .587, tz - .425)], (0, -.74, -.68), [.062, .140, .168, .136, .074], .0086, (0, .003, .006), .0088, 151, (1, 0, 0), .42, spray=.08, lift=.08, droop=.14, curl=.22, gather=.12, clump=1.6)
    # Shorter hair lies along the bone itself, so the flag is no fringe on a rod.
    hang(dog, cards, grade, skin, [(.006, .590, tz - .040), (.006, .596, tz - .15), (.005, .606, tz - .26), (.003, .604, tz - .40)], (.50, -.42, -1), [.040, .056, .052, .038], .0070, (0,), .0085, 171, (.8, .5, 0), .35, spray=.12, lift=.06, droop=.10, curl=.16, gather=.10)
    # The tip of the flag closes to a point past the last of the bone.
    hang(dog, cards, grade, skin, [(0, .586, tz - .400), (0, .586, tz - .430)], (0, -.22, -1), [.052, .060], .0062, (0, .003), .0050, 161, (1, 0, 0), .60, spray=.16, lift=.05, droop=.10, curl=.20, gather=.45)


def feather(dog, cards, grade):
    """A cocker's feathering, to its scale: a skirt below the ribs, heavy legs, a brush on a short tail."""
    R = dog.rear; tz = R(-.366); skin = lambda P: dog.bare_field(P); soft = dict(lift=.12, droop=.16, curl=.30, gather=.12, clump=1.6)
    hang(dog, cards, grade, skin, [(0, .500, .300), (0, .440, .280), (0, .385, .245), (0, .338, .17), (0, .340, .09), (0, .356, .02), (0, .390, -.06), (0, .425, R(-.14)), (0, .452, R(-.20))], (0, -.94, -.34), [.050, .076, .096, .104, .104, .102, .092, .070, .036], .0092, (0, .006, .012, .019, .027, .036, .046), .0098, 111, (1, 0, .15), .80, spray=.13, **soft)
    hang(dog, cards, grade, skin, [(.016, .600, .315), (.018, .545, .308), (.018, .480, .294)], (.04, -.96, -.16), [.040, .064, .076], .0088, (-.012, 0, .012, .024, .036), .0110, 121, (.45, 0, 1), .60, spray=.12, **soft)
    hang(dog, cards, grade, skin, [(.074, .43, .108), (.071, .335, .122), (.069, .25, .152), (.067, .16, .176), (.067, .080, .196), (.067, .050, .204)], (0, -.76, -.65), [.054, .088, .100, .092, .066, .034], .0088, (-.014, -.008, -.002, .004, .010), .0070, 131, (1, 0, 0), .70, spray=.13, **soft)
    hang(dog, cards, grade, skin, [(.058, .535, R(-.380)), (.066, .46, R(-.366)), (.069, .39, R(-.342)), (.069, .33, R(-.312)), (.069, .250, R(-.305)), (.068, .160, R(-.318))], (0, -.90, -.42), [.050, .092, .106, .094, .066, .034], .0092, (-.024, -.016, -.008, 0, .008, .016, .023), .0100, 141, (.8, 0, -.6), .85, spray=.12, **soft)
    hang(dog, cards, grade, skin, [(0, .566, tz - .010), (0, .568, tz - .06), (0, .574, tz - .12), (0, .578, tz - .168)], (0, -.70, -.72), [.056, .086, .092, .070], .0086, (0, .003, .006, .009), .0060, 151, (1, 0, 0), .55, spray=.12, lift=.10, droop=.14, curl=.30, gather=.12, clump=1.6)
    hang(dog, cards, grade, skin, [(.006, .582, tz - .020), (.006, .586, tz - .08), (.005, .592, tz - .15)], (.50, -.42, -1), [.034, .046, .042], .0070, (0,), .0085, 171, (.8, .5, 0), .35, spray=.14, lift=.06, droop=.10, curl=.22, gather=.10)
    hang(dog, cards, grade, skin, [(0, .576, tz - .150), (0, .577, tz - .172)], (0, -.18, -1), [.046, .054], .0062, (0, .003, .006), .0045, 161, (1, 0, 0), .60, spray=.18, lift=.05, droop=.10, curl=.26, gather=.45)


def trim(dog, cards, grade):
    """A Brittany's: enough to mark the back of the legs and the line of the belly, never a skirt."""
    R = dog.rear; tz = R(-.366); skin = lambda P: dog.bare_field(P); soft = dict(lift=.09, droop=.14, curl=.22, gather=.14, clump=1.6)
    hang(dog, cards, grade, skin, [(0, .500, .300), (0, .440, .280), (0, .392, .245), (0, .358, .17), (0, .360, .09), (0, .376, .02), (0, .408, -.06), (0, .438, R(-.14))], (0, -.92, -.40), [.030, .044, .054, .056, .054, .052, .044, .026], .0082, (0, .007, .014, .022), .0120, 111, (1, 0, .15), .80, spray=.12, **soft)
    hang(dog, cards, grade, skin, [(.074, .43, .108), (.071, .335, .122), (.069, .25, .152), (.067, .16, .176), (.067, .110, .188)], (0, -.76, -.65), [.034, .056, .058, .040, .018], .0072, (-.007, -.002, .003, .008), .0100, 131, (1, 0, 0), .60, spray=.12, **soft)
    hang(dog, cards, grade, skin, [(.058, .535, R(-.380)), (.066, .46, R(-.366)), (.069, .39, R(-.342)), (.069, .33, R(-.312)), (.069, .270, R(-.300))], (0, -.90, -.42), [.034, .064, .072, .054, .022], .0084, (-.022, -.013, -.004, .005, .014, .021), .0130, 141, (.8, 0, -.6), .85, spray=.12, **soft)
    # A tuft closes the stub of a tail.
    hang(dog, cards, grade, skin, [(0, .578, tz - .010), (0, .584, tz - .055), (0, .590, tz - .110)], (0, -.55, -.86), [.030, .042, .040], .0080, (0, .005, .010), .0065, 151, (1, 0, 0), .60, spray=.16, **soft)


def wisps(dog, cards, grade, locks, share, reach, thick, seed, ear=False, most=None):
    """A thin outer layer over sculpted locks, following every so many of them and running on past their ends."""
    n = len(locks.path)
    if not n: return
    rng = np.random.default_rng(seed); pick = np.nonzero(rng.uniform(0, 1, n) < share / grade['gap'])[0]
    if most is not None: pick = pick[most(locks.path[pick])]
    if not len(pick): return
    path = locks.path[pick].copy(); out = locks.flat[pick]; r = locks.radius[pick]; t = np.linspace(0, 1, path.shape[1])[None, :, None]; path = path + (path - path[:, :1]) * (reach - 1) * t; path += out[:, None] * (r * .55)[:, None, None] * (1 - .4 * t); path[..., 0] = np.maximum(path[..., 0], 0)
    tangent = unit(path[:, 2] - path[:, 0]); flat = out - tangent * (out * tangent).sum(1)[:, None]; weak = np.linalg.norm(flat, axis=1) < .2; flat[weak] = np.cross(tangent[weak], A(0, 0, 1)); cards.add(path, r * thick * grade['wide'] ** .5, turned(flat, tangent, rng.uniform(-.45, .45, len(pick))), out, locks.tone[pick], ear=float(ear), open_=1.)


def lay(dog, quality):
    """All the ribbons of one dog, on half of it."""
    grade = GRADES[quality]
    # A cocker is feathered nearly all over: fewer, broader ribbons keep it within what one dog may cost.
    if dog.cocker: thin = {'high': 1.18, 'lite': 1.62}[quality]; grade = dict(grade, gap=grade['gap'] * thin, wide=grade['wide'] * thin ** .7)
    cards = Cards(grade['bends'])
    if dog.silky:
        (feather if dog.cocker else trim if dog.brittany else silk)(dog, cards, grade); top = dog.ear_leaf()[0]
        wisps(dog, cards, grade, dog.locks['head'], .62, 1.22, 1.75, 201, ear=True, most=lambda p: top - D.to_head(p[:, 0])[:, 1] > .040)
    if dog.griffon:
        wisps(dog, cards, grade, dog.locks['jaw'], .20, 1.24, 1.9, 211); wisps(dog, cards, grade, dog.locks['head'], .16, 1.24, 1.9, 212, most=lambda p: (D.to_head(p[:, 0])[:, 2] > .048) & (D.to_head(p[:, 0])[:, 1] < .012))
        wisps(dog, cards, grade, dog.locks['body'], .55, 1.45, .95, 213)
    return cards.half()


def ribbons(dog, quality):
    """The whole dog's ribbons as one Part, or None."""
    half = lay(dog, quality)
    if half is None: return None
    path, wide, face, lit, root, tone, ear, open_ = half; n, J, _ = path.shape; rng = np.random.default_rng(77); parts = []; jaw = np.zeros(n, bool)
    if dog.griffon: jaw = dog.jaw_field(path[:, 1]) < dog.body_field(path[:, 1])
    t = np.linspace(0, 1, J, dtype=F); taper = np.interp(t, [0, .12, .5, 1], [.70, 1, 1, .82]).astype(F)
    for sign in (1, -1):
        flip = A(sign, 1, 1); P = path * flip; N0 = root * flip; turn = face * flip; light = lit * flip; tangent = unit(np.gradient(P, axis=1)); side = unit(np.cross(tangent, turn[:, None])); w = (wide[:, None] * taper)[..., None]
        V = np.stack([P - side * w, P + side * w], 2).reshape(-1, 3)
        # Lit as the soft mass they make together, not as so many blades.
        out = light * np.where(light[:, :1] * sign < 0, -1, 1); N = unit(out[:, None] * .75 + N0[:, None] * .45 + A(0, .42, 0)); N = unit(N - tangent * (N * tangent).sum(2)[..., None] * .7); N = np.repeat(N.reshape(-1, 3), 2, 0)
        lie = np.repeat(tangent.reshape(-1, 3), 2, 0); tile = rng.integers(0, TILES, n); mirrored = rng.uniform(0, 1, n) < .5; u = np.stack([np.where(mirrored, 1, 0), np.where(mirrored, 0, 1)], 1); u = (tile[:, None] + .02 + .96 * u) / TILES
        uv = np.stack([np.repeat(u[:, None], J, 1).reshape(-1), np.repeat(np.tile(t, n), 2)], 1); a = (np.arange(n)[:, None] * J + np.arange(J - 1)).reshape(-1) * 2; I = np.concatenate([np.stack([a, a + 1, a + 2], 1), np.stack([a + 1, a + 3, a + 2], 1)])
        # A ribbon hangs from the bones at its root.
        at = P[:, 0]; W = dog.weights(at, dog.body_field(at, True)[1]); ears = ear > .5; lr = [D.B['ear-left'], D.B['ear-right']]; W[~ears][:, lr] = 0; W[:, lr] = np.where(ears[:, None], W[:, lr], 0); W = W / np.maximum(W.sum(1, keepdims=True), 1e-6); W[jaw] = D.rigid(int(jaw.sum()), 'jaw'); each = lambda v: np.repeat(v, J * 2, 0)
        ao = each(open_) * np.repeat(np.tile(np.interp(t, [0, .35, 1], [.62, .90, 1]), n), 2); T = np.concatenate([np.repeat(side.reshape(-1, 3), 2, 0), np.ones((len(V), 1), F)], 1)
        parts.append(D.Part(V.astype(F), N.astype(F), I, each(W), lie, uv=uv.astype(F), tangent=T.astype(F), length=1., ear=each(ear), ao=ao, lock=each(tone)))
    return D.let_down(dog, D.join(parts))


def main():
    """New ribbons over dogs that are already built."""
    for breed in (sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else ['english-setter', 'griffon', 'english-cocker', 'american-brittany']):
        path = os.path.join(D.OUT, f'dog-{breed}.bin')
        with open(path, 'rb') as f: data = f.read()
        size = struct.unpack('<I', data[4:8])[0]; header = json.loads(data[8:8 + size]); body = data[8 + size:]; body = body[:header.get('cardsAt', len(body))]; dog = sculpt.plan(D.Dog(breed))
        body = D.put_cards(header, body, {level['quality']: ribbons(dog, level['quality']) for level in header['levels']}); print('cards', breed, [level['cards'] and level['cards']['indices'] // 3 for level in header['levels']], D.save(breed, header, body), 'bytes', flush=True)


if __name__ == '__main__': main()
