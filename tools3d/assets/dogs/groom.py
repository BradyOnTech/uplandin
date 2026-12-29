"""Hair for the high-resolution sculpts: locks with real volume, and combed strokes over the coat.

A lock is a curved, flattened, grooved taper that leaves the skin, falls, and
gathers with its neighbours. Locks are unioned with the form as distance
fields, so the sculpt stays one closed surface. Strokes then comb the finer
coat into that surface as overlapping ridges. Both also say how light each
point of hair is: dark in the partings, paler to the tip, no two locks alike.
"""
import numpy as np
from build_dogs import A, F, step, unit, smin, mirror, polygonise, gradient, spread


def scatter(V, spacing, seed):
    """Indices of points no two of which are closer than their spacing."""
    rng = np.random.default_rng(seed); spacing = np.broadcast_to(spacing, len(V)); cell = float(spacing.max()); key = np.floor(V / cell).astype(int); held = {}; out = []
    for i in rng.permutation(len(V)):
        k = tuple(key[i]); near = [j for a in (-1, 0, 1) for b in (-1, 0, 1) for c in (-1, 0, 1) for j in held.get((k[0] + a, k[1] + b, k[2] + c), ())]
        if near and (((V[near] - V[i]) ** 2).sum(1) < spacing[i] ** 2).any(): continue
        held.setdefault(k, []).append(i); out.append(i)
    return np.array(out, dtype=int)


class Locks:
    """Every lock of one region group: paths (count, JOINTS, 3), radii, flat axes and shades."""
    JOINTS = 7

    def __init__(self):
        self.path = np.zeros((0, self.JOINTS, 3), F); self.radius = np.zeros(0, F); self.flat = np.zeros((0, 3), F); self.tone = np.zeros(0, F)

    def grow(self, root, normal, way, long, radius, lift=.30, droop=.25, curl=.25, gather=.5, clump=3., seed=0):
        """Locks from their roots: `way` is the lay at each root; tips are drawn together into clumps."""
        n = len(root)
        if not n: return self
        rng = np.random.default_rng(seed); J = self.JOINTS; long = np.broadcast_to(long, n) * rng.uniform(.80, 1.18, n); radius = np.broadcast_to(radius, n) * rng.uniform(.78, 1.22, n)
        way = unit(way); lay = unit(way - normal * (way * normal).sum(1)[:, None] * .8); d = unit(lay + normal * np.broadcast_to(lift, n)[:, None] + rng.normal(0, .10, (n, 3)))
        side = unit(np.cross(normal, lay)); turn = rng.uniform(-1, 1, n) * curl; phase = rng.uniform(0, 6.28, n); p = root - normal * (radius * .7)[:, None]; path = [p]
        for i in range(J - 1):
            t = i / (J - 1); bend = side * (turn * np.cos(phase + t * 3.2))[:, None]
            d = unit(d + np.array([0, -1, 0]) * np.broadcast_to(droop, n)[:, None] + bend - normal * .10); p = p + d * (long / (J - 1))[:, None]; path.append(p)
        path = np.stack(path, 1)
        if gather and n > 3:
            heads = scatter(root, float(np.median(radius)) * 2 * clump, seed + 1); own = heads[((root[:, None] - root[heads][None]) ** 2).sum(2).argmin(1)]
            t = (np.linspace(0, 1, J) ** 1.4)[None, :, None]; path = path + ((path[own] - path) + (root - root[own])[:, None] * .22) * t * gather
        self.path = np.concatenate([self.path, path.astype(F)]); self.radius = np.concatenate([self.radius, radius.astype(F)]); self.flat = np.concatenate([self.flat, normal.astype(F)]); self.tone = np.concatenate([self.tone, rng.uniform(0, 1, n).astype(F)])
        return self

    # Broad in its first third, running out to a soft point.
    WIDE = np.array([.74, 1, 1, .92, .74, .50, .20], F)

    CELL = .005

    def filed(self, reach):
        """Which locks come within reach of each small cell of space: (sorted cells, starts, locks)."""
        kept = self.__dict__.setdefault('kept', {}); key = len(self.path), reach
        if key in kept: return kept[key]
        h = self.CELL; t = np.linspace(0, self.JOINTS - 1, 40); k = np.minimum(t.astype(int), self.JOINTS - 2); f = (t - k)[None, :, None].astype(F); run = self.path[:, k] * (1 - f) + self.path[:, k + 1] * f; cells, locks = [], []
        for i in range(len(self.path)):
            far = self.radius[i] * 1.12 + reach + h * .87; n = int(np.ceil(far / h)); o = np.arange(-n, n + 1); o = np.stack(np.meshgrid(o, o, o, indexing='ij'), -1).reshape(-1, 3); o = o[(o * o).sum(1) <= (far / h + .87) ** 2]; at = np.unique(np.floor(run[i] / h).astype(np.int64), axis=0)
            c = np.unique(self.code((at[:, None] + o[None]).reshape(-1, 3))); cells.append(c); locks.append(np.full(len(c), i))
        cells, locks = np.concatenate(cells), np.concatenate(locks); order = np.argsort(cells, kind='stable'); name, start = np.unique(cells[order], return_index=True)
        kept[key] = name, np.append(start, len(cells)), locks[order]; return kept[key]

    @staticmethod
    def code(k): return ((k[..., 0] + 4096) * 8192 + k[..., 1] + 4096) * 8192 + k[..., 2] + 4096

    def field(self, P, found=False, reach=.0095):
        """Distance to the nearest lock, as far as `reach`; with `found`, also which lock, how far along it, and its lay."""
        best = np.full(len(P), 1e3, F); which = np.full(len(P), -1); along = np.zeros(len(P), F); lay = np.zeros((len(P), 3), F); none = (best, which, along, lay) if found else best
        if not len(self.path) or not len(P): return none
        name, start, locks = self.filed(reach); own = self.code(np.floor(P / self.CELL).astype(np.int64)); slot = np.minimum(np.searchsorted(name, own), len(name) - 1); hit = np.nonzero(name[slot] == own)[0]
        if not len(hit): return none
        many = (start[slot[hit] + 1] - start[slot[hit]]); at = np.cumsum(many) - many; point = np.repeat(hit, many); i = locks[np.arange(len(point)) - np.repeat(at, many) + np.repeat(start[slot[hit]], many)]
        # Every pair of a point and a lock near it, against all the lock's lengths at once.
        J = self.JOINTS; Q = P[point]; d2 = np.full(len(Q), 1e3, F); T = np.zeros(len(Q), F); K = np.zeros(len(Q), np.int64)
        for k in range(J - 1):
            a = self.path[i, k]; e = self.path[i, k + 1] - a; q = Q - a; t = np.clip(np.einsum('ij,ij->i', q, e) / np.maximum(np.einsum('ij,ij->i', e, e), 1e-12), 0, 1); q -= t[:, None] * e; m = np.einsum('ij,ij->i', q, q); new = m < d2; d2 = np.where(new, m, d2); T = np.where(new, k + t, T); K = np.where(new, k, K)
        a = self.path[i, K]; e = self.path[i, K + 1] - a; O = Q - a - (T - K)[:, None] * e; tangent = unit(e); flat = self.flat[i]; f = unit(flat - tangent * np.einsum('ij,ij->i', tangent, flat)[:, None]); s = np.cross(tangent, f); u, v = np.einsum('ij,ij->i', O, s), np.einsum('ij,ij->i', O, f)
        wide = np.interp(T, np.arange(J), self.WIDE).astype(F) * self.radius[i]; angle = np.clip(u / np.maximum(wide, 1e-4), -1.3, 1.3)
        # A lock is flatter than it is wide, and grooved by the strands within it.
        groove = 1 + .10 * np.cos(angle * 7.5 + self.tone[i] * 9 + T * .5)
        tail = np.einsum('ij,ij->i', O, tangent); d = ((np.sqrt((v / .62) ** 2 + u ** 2 + tail ** 2) - wide * groove) * .66).astype(F)
        least = np.minimum.reduceat(d, at); best[hit] = least
        if not found: return best
        won = np.nonzero(d == np.repeat(least, many))[0]; which[point[won]] = i[won]; along[point[won]] = T[won] / (J - 1); lay[point[won]] = tangent[won]; return best, which, along, lay


def comb(P, N, lie, long, wide, high, seed=0, cover=.42):
    """Strokes combed over a surface: (height, tone, along) at every point.

    `long`, `wide`, `high` give each point's stroke size in metres. Strokes
    overlap like shingles: each rises along its length and ends in a soft lip."""
    height = np.zeros(len(P), F); tone = np.full(len(P), .5, F); along = np.full(len(P), .5, F); rng = np.random.default_rng(seed)
    seeds = scatter(P, np.maximum(np.sqrt(long * wide) * cover, .0012), seed); seeds = seeds[high[seeds] > 0]; cell = float(max(long[seeds].max() * .62, .004))
    key = np.floor(P / cell).astype(np.int64); code = lambda k: (k[..., 0] + 512) * 1048576 + (k[..., 1] + 512) * 1024 + k[..., 2] + 512; codes = code(key); order = np.argsort(codes, kind='stable'); ordered = codes[order]
    offsets = np.array([(a, b, c) for a in (-1, 0, 1) for b in (-1, 0, 1) for c in (-1, 0, 1)])
    for i in seeds:
        ks = code(np.floor(P[i] / cell).astype(np.int64) + offsets); a, b = np.searchsorted(ordered, ks), np.searchsorted(ordered, ks, 'right'); near = np.concatenate([order[x:y] for x, y in zip(a, b) if y > x])
        L = long[i] * rng.uniform(.7, 1.25); W = wide[i] * rng.uniform(.7, 1.3); H = high[i] * rng.uniform(.55, 1.1); t = lie[i]; n = N[i]; s = np.cross(n, t); q = P[near] - P[i]; u = (q @ t) / L + .5
        ok = (u > 0) & (u < 1); near, q, u = near[ok], q[ok], u[ok]; bend = rng.uniform(-.22, .22); w = (q @ s) / W - bend * L / W * (u - .5) ** 2 * 4 * .5; half = .5 * np.clip(np.minimum(u / .22, (1 - u) / .55), 0, 1) ** .7; a = np.abs(w) / np.maximum(half, 1e-3)
        ok = (a < 1) & (N[near] @ n > .25) & (np.abs(q @ n) < L * .45); near, u, a, w = near[ok], u[ok], a[ok], w[ok]
        h = H * (.35 + .65 * step(0, .55, u)) * np.sqrt(1 - a * a) * (1 + .16 * np.cos(w * 24 + rng.uniform(0, 6.28))); new = h > height[near]; at = near[new]
        height[at] = h[new]; tone[at] = rng.uniform(0, 1); along[at] = u[new]
    return height, tone, along


# --- what grows where

def griffon_face(dog):
    """Moustache, brows, cheeks and beard: (locks on the upper head, locks on the jaw), in the bind pose, x >= 0."""
    from build_dogs import to_head
    G = 1.15; upper, lower = Locks(), Locks(); eye = np.array(dog.eye()[0]); lip = lambda p: dog.lip_line(p); zz = dog.z

    def roots(field, low, high, voxel=.0024):
        V, _ = polygonise(field, low, high, voxel); return V, gradient(field, V, .002)
    V, N = roots(lambda P: dog.core_field(P), A(-.002, .56, .30), A(.10, .82, .60)); p = to_head(V); x, y, z = p.T; frame = lambda *c: np.stack([np.broadcast_to(np.asarray(v, F), (len(V),)) for v in c], 1)
    front = np.clip((z - .050) / (zz(.158) - .050), 0, 1); top = step(.15, .75, N[:, 1]); nose = dog.skull(p)[1]; look = np.linalg.norm(p - eye, axis=1); clear = spread_ears(dog, V); under = step(-.35, -.75, N[:, 1])
    # Moustache: parted along the bridge, over the lips, out and back; many fine locks, laid in two depths.
    on = (z > .044) & (nose > .0014) & (look > .0185) & (x > .0008) & (under < .5) & (y < .027) & (N[:, 2] < .985); low = step(.012, -.050, y)
    way = frame(.40 + .70 * top - .16 * front, -1 + .72 * top, -.80 + .84 * front ** 1.6 - .35 * top); long = (.012 + .023 * low + .002 * front) * G * (1 - .24 * front ** 2 * step(.016, .004, x))
    for spacing, thick, reach, lift, seed in ((.0052, .0036, .92, .30, 1), (.0044, .0025, 1.12, .44, 71)):
        i = np.nonzero(on)[0]; i = i[scatter(V[i], spacing, seed)]; upper.grow(V[i], N[i], way[i], long[i] * reach, thick * G, lift=(lift - .12 * low)[i], droop=(.18 + .16 * top)[i], curl=.30, gather=.34, clump=2.2, seed=seed + 1)
    # Cheeks run back into the neck.
    on = (z > -.014) & (z <= .050) & (y < .006) & (y > -.060) & (x > .012) & (look > .020) & (clear > .004); i = np.nonzero(on)[0]; i = i[scatter(V[i], .0052, 3)]
    upper.grow(V[i], N[i], frame(.12, -.72, -.70)[i], (.015 + .010 * step(0, -.04, y))[i] * G, .0030 * G, lift=.22, droop=.16, curl=.28, gather=.34, clump=2.4, seed=4)
    # Brows: a rough tuft that stands out over the eye and falls to its outer side.
    q = p - eye; on = (q[:, 1] > .0080) & (q[:, 1] < .0185) & (q[:, 0] > -.0170) & (q[:, 0] < .0170) & (np.abs(q[:, 2]) < .020) & (N[:, 2] > -.1); i = np.nonzero(on)[0]; i = i[scatter(V[i], .0032, 5)]
    upper.grow(V[i], N[i], (frame(.34, .42, .70) + A(1, 0, 0) * (q[:, 0] * 34)[:, None])[i], (.0125 - .22 * np.abs(q[:, 0]))[i] * G, .0019 * G, lift=.55, droop=.20, curl=.40, gather=.30, clump=2.2, seed=6)
    # The skull and ears are rough too: short tousled hair that breaks the outline.
    W, _ = polygonise(dog.body_field, A(-.002, .56, .24), A(.135, .82, .45), .0028); M = gradient(dog.body_field, W, .002); found = dog.body_field(W, True)[1]; h = to_head(W); ear = dog.on_leather(W, found)
    on = (W[:, 0] > .0015) & (h[:, 2] < .066) & (np.linalg.norm(h - eye, axis=1) > .022) & ((ear > .5) & (dog.ear_leaf()[0] - h[:, 1] > .012) | (h[:, 1] > .018) & (h[:, 2] > -.050)); i = np.nonzero(on)[0]; i = i[scatter(W[i], .0060, 9)]; own = {k: v[i] for k, v in found.items()}
    upper.grow(W[i], M[i], dog.lie(W[i], M[i], own), (.0150 + .003 * ear[i]) * G, .0019 * G, lift=.10, droop=.10, curl=.42, gather=.40, clump=2.4, seed=10)
    # Beard, on the jaw: a full round brush.
    V, N = roots(lambda P: dog.jaw_core(P), A(-.002, .55, .33), A(.06, .70, .60), .0020); p = to_head(V); x, y, z = p.T; front = np.clip((z - .050) / (zz(.146) - .050), 0, 1)
    on = (y < lip(p) - .0055) & (z > .044) & (N[:, 1] < .45); way = np.stack([x * 17, np.full(len(V), -1, F), -.80 + .86 * front ** 1.3], 1)
    for spacing, thick, reach, lift, seed in ((.0050, .0036, .90, .34, 7), (.0043, .0025, 1.08, .50, 77)):
        i = np.nonzero(on)[0]; i = i[scatter(V[i], spacing, seed)]; lower.grow(V[i], N[i], way[i], (.017 + .011 * front ** 1.5)[i] * reach * G, thick * G, lift=lift, droop=.22, curl=.34, gather=.28, clump=2.2, seed=seed + 1)
    return upper, lower


def spread_ears(dog, V):
    return spread(lambda Q: dog.body_field(Q, True)[1]['ears'], V)


def fringe(dog, into, skin, path, fall, long, radius, rows, gap, seed, spray=.12, **how):
    """Hair hanging from a line on the dog: `path` runs along it, `long` is keyed from its start to its end,
    and `rows` are the widths either side that also carry hair."""
    path = np.array(path, F); run = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]); rng = np.random.default_rng(seed); at, size = [], []
    for row in rows:
        s = np.arange(0, run[-1], gap); s = np.clip(s + rng.uniform(-.4, .4, len(s)) * gap, 0, run[-1]); P = np.stack([np.interp(s, run, path[:, k]) for k in range(3)], 1); P[:, 0] += row + rng.uniform(-.2, .2, len(s)) * gap
        at.append(P); size.append(np.interp(s / run[-1], np.linspace(0, 1, len(long)), long))
    P = np.concatenate(at).astype(F); size = np.concatenate(size); keep = P[:, 0] > -.001; P, size = P[keep], size[keep]
    for _ in range(4): P = P - gradient(skin, P, .002) * np.clip(skin(P), -.02, .02)[:, None]
    P[:, 0] = np.maximum(P[:, 0], 0); N = gradient(skin, P, .002); way = np.tile(np.array(fall, F), (len(P), 1)) + rng.normal(0, spray, (len(P), 3))
    into.grow(P, N, way, size, radius, seed=seed + 1, **how)


def furnish(dog, into):
    """Feathering on trunk, legs and tail."""
    R = dog.rear; tz = R(-.366); skin = lambda P: dog.bare_field(P)
    if dog.setter:
        silk = dict(lift=.16, droop=.20, curl=.24, gather=.40)
        fringe(dog, into, skin, [(0, .47, .290), (0, .392, .245), (0, .352, .17), (0, .355, .09), (0, .372, .02), (0, .405, -.06), (0, .435, R(-.14)), (0, .458, R(-.20))], (0, -.90, -.42), [.050, .084, .096, .092, .080, .060, .036, .014], .0068, (0, .008, .016, .024, .032), .0078, 11, **silk)
        fringe(dog, into, skin, [(.016, .590, .315), (.018, .535, .305), (.018, .475, .290)], (.05, -.95, -.20), [.040, .062, .070], .0062, (-.010, 0, .010, .020, .030), .0085, 21, **silk)
        fringe(dog, into, skin, [(.074, .43, .112), (.071, .335, .126), (.069, .25, .156), (.067, .16, .180), (.067, .085, .198)], (0, -.70, -.72), [.040, .080, .088, .062, .026], .0050, (-.009, -.005, -.001, .003, .008), .0060, 31, **silk)
        fringe(dog, into, skin, [(.060, .52, R(-.375)), (.069, .43, R(-.358)), (.069, .36, R(-.325)), (.069, .300, R(-.298))], (0, -.86, -.50), [.048, .088, .080, .030], .0062, (-.020, -.012, -.004, .004, .012, .019), .0080, 41, **silk)
        fringe(dog, into, skin, [(0, .574, tz - .015), (0, .580, tz - .12), (0, .590, tz - .25), (0, .592, tz - .36), (0, .587, tz - .415)], (0, -.72, -.70), [.050, .112, .128, .100, .052], .0052, (0, .003, .006, .009), .0056, 51, spray=.10, lift=.10, droop=.16, curl=.30, gather=.32)
    else:
        wire = dict(lift=.32, droop=.10, curl=.28, gather=.45)
        fringe(dog, into, skin, [(0, .47, .290), (0, .392, .245), (0, .350, .17), (0, .352, .09), (0, .375, .01), (0, .425, R(-.12))], (0, -.80, -.60), [.026, .036, .036, .034, .024, .010], .0060, (0, .009, .018, .027, .036), .0088, 12, **wire)
        fringe(dog, into, skin, [(.074, .43, .114), (.071, .335, .128), (.069, .25, .158), (.067, .15, .184)], (0, -.72, -.70), [.018, .026, .026, .014], .0052, (-.009, -.003, .003, .009), .0080, 32, **wire)
        fringe(dog, into, skin, [(.060, .52, R(-.375)), (.069, .41, R(-.352)), (.069, .33, R(-.314)), (.068, .25, R(-.320))], (0, -.80, -.60), [.022, .030, .026, .014], .0056, (-.020, -.012, -.004, .004, .012, .019), .0090, 42, **wire)
        fringe(dog, into, skin, [(0, .578, tz - .02), (0, .588, tz - .12), (0, .594, tz - .24)], (0, -.50, -.86), [.022, .028, .022], .0056, (0, .005, .010), .0075, 52, **wire)


def setter_ears(dog, into):
    """Long silky hair over the leather and past its end."""
    from build_dogs import to_head
    G = 1.15; V, _ = polygonise(dog.body_field, A(.020, .56, .24), A(.135, .80, .42), .0026); N = gradient(dog.body_field, V, .002); found = dog.body_field(V, True)[1]; p = to_head(V); top = dog.ear_leaf()[0]; a = top - p[:, 1]
    on = (found['ears'] < .002) & (found['skull'] > .004) & (N[:, 0] > -.2) & (a > .010); i = np.nonzero(on)[0]; i = i[scatter(V[i], .0092, 61)]; t = np.clip(a / .150, 0, 1)
    way = np.stack([.10 * np.ones(len(V)), -np.ones(len(V)), .10 - .50 * step(.55, .0, t)], 1); into.grow(V[i], N[i], way[i], (.030 + .016 * t[i]) * G, .0046 * G, lift=.10, droop=.18, curl=.22, gather=.5, clump=2.6, seed=62)
