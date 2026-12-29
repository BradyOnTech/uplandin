"""The high-resolution sculpts: form, then locks, then combed strokes.

Half a dog (x >= 0) is worked at about a millimetre and mirrored, in the three
pieces the game skins: the body and the head, which meet under the collar, and
the jaw. Each piece carries what its hair is doing, for the bake.
"""
import time
import numpy as np
import build_dogs as D
import groom
from build_dogs import A, F, mirror, polygonise, smin, spread, step, to_head, unit

BOX = {'body': (A(-.004, -.006, 0), A(.175, .76, .37)), 'head': (A(-.004, .53, .20), A(.135, .82, .64)), 'jaw': (A(-.004, .53, .33), A(.070, .70, .64))}


def split(V, I):
    """Every triangle into four."""
    n = len(V); e = np.concatenate([I[:, [0, 1]], I[:, [1, 2]], I[:, [2, 0]]]); e.sort(1); code = e[:, 0] * n + e[:, 1]
    _, first, back = np.unique(code, return_index=True, return_inverse=True); pair = e[first]; m = n + back.reshape(3, -1); a, b, c = I.T
    return np.concatenate([V, (V[pair[:, 0]] + V[pair[:, 1]]) / 2]), np.concatenate([np.stack(t, 1) for t in ((a, m[0], m[2]), (m[0], b, m[1]), (m[2], m[1], c), (m[0], m[1], m[2]))])


def normals(V, I):
    f = np.cross(V[I[:, 1]] - V[I[:, 0]], V[I[:, 2]] - V[I[:, 0]]); out = np.stack([np.bincount(I.ravel(), np.repeat(f[:, k], 3), len(V)) for k in range(3)], 1)
    # The mirror runs through x = 0, so nothing there leans to one side.
    out[V[:, 0] < 1e-5, 0] = 0; return unit(out)


class Piece:
    def __init__(self, **values): self.__dict__.update(values)


def stroke_sizes(dog, P, found, name):
    """Length, width and height of the coat's strokes at each point, in metres."""
    p = to_head(P); n = len(P); full = lambda v: np.full(n, v, F); face = step(-.01, .05, p[:, 2]) * (P[:, 2] > .33); legs = step(.36, .22, P[:, 1]); mix = lambda a, b, w: a + (b - a) * w
    throat = step(.02, -.02, found['neck'] - found['torso']) if name != 'jaw' else full(0); ear = dog.on_ear(P, found) if name == 'head' else full(0)
    if dog.griffon: rows = ((.034, .0072, .0024), (.040, .0084, .0030), (.024, .0062, .0019), (.018, .0046, .0014), (.018, .0044, .0013))
    elif dog.brittany: rows = ((.028, .0052, .00042), (.034, .0062, .0009), (.016, .0040, .00040), (.010, .0028, .00020), (.024, .0046, .0007))
    elif dog.silky: rows = ((.040, .0060, .00050), (.046, .0074, .0013), (.020, .0046, .0005), (.011, .0030, .00022), (.034, .0056, .0010))
    else: rows = ((.018, .0042, .00030), (.020, .0046, .00036), (.013, .0034, .00024), (.009, .0026, .00016), (.010, .0030, .00016))
    out = []
    for k in range(3):
        v = mix(full(rows[0][k]), rows[1][k], throat); v = mix(v, rows[2][k], legs); v = mix(v, rows[3][k], face); out.append(mix(v, rows[4][k], ear))
    if not dog.griffon: out[2] = out[2] * mix(1, .35, step(.30, .34, P[:, 2]) * (1 - face) * (1 - ear) * 0)
    out[2] = out[2] * step(.004, .030, P[:, 1]); return out


def half(dog, name, field, voxel, near=None):
    """One piece's surface for x >= 0, cut under the collar and closed exactly on the middle."""
    low, high = BOX['body' if name == 'hair' else name]; low = low.copy()
    if name == 'head' and dog.cocker: low[1] = .49
    if name in ('body', 'hair'): low[2] = dog.tail_path()[0][-1][2] - (.07 if dog.silky else .03)
    V, I = polygonise(field, low, high, voxel, near)
    if name != 'jaw':
        s = (V - D.COLLAR[0]) @ D.COLLAR[1]; ahead = V[:, 2] > .16
        if name in ('body', 'hair'): keep = (s < .0062) | ~ahead
        else:
            # The ears hang past the collar and belong to the head.
            found = spread_parts(dog, V); d = spread(dog.locks[name].field, V); keep = ((s > -.0062) & ahead) | (np.minimum(found['ears'], d) < np.minimum(found['trunk'], .006))
        V, I = D.compact(V, D.islands(V, I[keep[I].all(1)], 200))
    I = I[(V[I, 0] > -voxel * .3).all(1)]; V, I = D.compact(V, I); V[:, 0] = np.where(V[:, 0] < voxel * .72, 0, V[:, 0]); area = np.linalg.norm(np.cross(V[I[:, 1]] - V[I[:, 0]], V[I[:, 2]] - V[I[:, 0]]), axis=1); I = I[(area > 1e-12) & ~(V[I, 0] < 1e-6).all(1)]; V, I = D.compact(V, I)
    return V, D.face_out(V, I, D.gradient(field, V, .0012))


def piece(dog, name, voxel, fine=1, log=None):
    """One piece of the sculpt."""
    start = time.time(); locks = dog.locks[name]; core = {'jaw': dog.jaw_field, 'head': dog.body_field, 'body': dog.trunk_field}[name]; dog.smooth = True
    wide = lambda P: smin(core(P), locks.field(mirror(P)), .0013); field = lambda P: smin(core(P), locks.field(mirror(P), reach=.003), .0013); V, I = half(dog, name, wide, voxel, field); N = normals(V, I)
    for _ in range(fine):
        V, I = split(V, I); N = normals(V, I); d = spread(field, V); V = V - N * np.clip(d, -voxel, voxel)[:, None] * .9; V[:, 0] = np.maximum(V[:, 0], 0); N = normals(V, I)
    # What each point is: skin or lock, and how its hair lies.
    d, which, along, lay = [np.concatenate(v) for v in zip(*D.POOL.map(lambda i: locks.field(V[i:i + 40000], True, .003), range(0, len(V), 40000)))]; hair = step(.0016, .0004, d) * (which >= 0)
    if name == 'jaw':
        jaw, tongue, teeth = dog.jaw_field(V, True)[1]; p = to_head(V); wet = np.maximum(tongue < jaw + .0006, step(.0020, .0006, dog.lip_line(p, .0012) - p[:, 1])); bare = np.maximum(wet, teeth < jaw); found = None; lie = unit(np.tile(A(0, -.35, -1), (len(V), 1)))
    else: found = spread_parts(dog, V); bare, wet, _, _ = dog.surface(V, N, found); bare = np.maximum(bare, wet); lie = dog.lie(V, N, found)
    lie = unit(lie * (1 - hair)[:, None] + lay * hair[:, None]); lie = unit(lie - N * (lie * N).sum(1)[:, None])
    long, wide, high_ = stroke_sizes(dog, V, found, name); high_ = high_ * (1 - bare) * (1 - .85 * hair)
    lift, tone, run = groom.comb(V, N, lie, long, wide, high_.astype(F), seed=5)
    V = V + N * (lift - high_ * .45)[:, None] * step(0, .004, V[:, 0])[:, None]; N = normals(V, I)
    tone = tone * (1 - hair) + locks.tone[np.maximum(which, 0)] * hair if len(locks.tone) else tone; run = run * (1 - hair) + along * hair; deep = lift / np.maximum(high_, 1e-6) * (1 - hair) + hair * np.clip(1 + d / .0012, 0, 1)
    if log: print('dog', dog.breed, 'sculpted', name, len(I) * 2, 'triangles', len(locks.path) * 2, 'locks', f'{time.time() - start:.0f}s', flush=True)
    return Piece(V=V.astype(F), I=I, N=N, lie=lie, tone=tone.astype(F), run=run.astype(F), deep=np.clip(deep, 0, 1).astype(F), hair=hair.astype(F), bare=bare.astype(F))


def spread_parts(dog, P, size=60000):
    """The parts of the form nearest each point, worked out side by side."""
    done = list(D.POOL.map(lambda i: dog.body_field(P[i:i + size], True)[1], range(0, len(P), size))); return {k: np.concatenate([d[k] for d in done]) for k in done[0]}


def plan(dog):
    """Every lock on the dog, by the piece it grows from."""
    dog.smooth = True; dog.locks = {'body': groom.Locks(), 'head': groom.Locks(), 'jaw': groom.Locks()}
    if dog.griffon: dog.locks['head'], dog.locks['jaw'] = groom.griffon_face(dog)
    if dog.griffon: groom.furnish(dog, dog.locks['body'])
    if dog.silky: groom.setter_ears(dog, dog.locks['head'])
    return dog
