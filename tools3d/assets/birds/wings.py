"""Wings, tail and legs: real vanes on a real arm, laid out in every pose the game flies, folds and carries."""
import numpy as np
from form import A, F, Mesh, mix, step, unit

WING_POSES = ('recovery-fold', 'folded', 'carried-rest', 'drive')
PRIMARIES, SECONDARIES, TERTIALS = 10, 12, 4
FAN = (.90, .96, 1, 1.03, 1.05, 1.05, 1.02, .98, .91, .82)
UP, OUT = A(0, 1, 0), A(1, 0, 0)
SHAPES = {
    # How wide a feather is down its length: (place, leading web, trailing web).
    'primary': ((0, .35, .45), (.16, .62, .95), (.40, .72, 1.18), (.62, .62, 1.12), (.80, .46, .98), (.91, .34, .72), (.97, .20, .42), (1, .03, .05)),
    'secondary': ((0, .45, .45), (.18, .82, .95), (.45, .96, 1.06), (.70, .98, 1.06), (.86, .86, .95), (.95, .56, .66), (1, .10, .12)),
    'covert': ((0, .5, .5), (.35, .95, .95), (.75, .92, .92), (.93, .52, .52), (1, .08, .08)),
    'tail': ((0, .55, .55), (.08, .80, .80), (.22, .98, .98), (.38, 1, 1), (.54, .92, .92), (.68, .78, .78), (.80, .60, .60), (.89, .43, .43), (.96, .24, .24), (1, .03, .03)),
}
LITE = {'primary': (0, 2, 4, 7), 'secondary': (0, 2, 4, 6), 'covert': (0, 2, 4), 'tail': (0, 2, 4, 6, 9)}


class Feather:
    def __init__(self, root, dir, up, long, bow=0.): self.root, self.dir, self.up, self.long, self.bow = A(*root), unit(dir), unit(up), long, bow


def vane(mesh, poses, half, kind, quality, top, under, shade=1., cup=.10, settle=None, thick=.0007):
    """One feather in every pose, both faces: a shaft with a web each side, cupped and bowed."""
    rows = SHAPES[kind] if quality == 'high' else [SHAPES[kind][i] for i in LITE[kind]]
    f = np.array([r[0] for r in rows], F); web = np.array([(-r[1], 0, r[2]) for r in rows], F); side = A(-1, 0, 1); lay = {1: [], -1: []}
    for pose, q in enumerate(poses):
        across = unit(np.cross(q.dir, q.up)); up = np.cross(across, q.dir)
        p = q.root + q.dir * (q.long * f)[:, None, None] + across * (web * half)[..., None]
        p = p - up * (q.bow * q.long * f * f)[:, None, None] - up * (np.abs(side) * half * cup)[None, :, None]
        for face in (1, -1):
            r = (p if face > 0 else p - up * thick).astype(F); lay[face].append(settle(r, pose) if settle else r)
    along = np.repeat(f[:, None], 3, 1); over = .5 + .5 * np.repeat(side[None], len(f), 0)
    for face, cell in ((1, top), (-1, under)): mesh.grid(lay[face], cell(along, over).reshape(-1, 2), shade, flip=face > 0)


def turn(v, angle):
    """Swing about the wing's own height."""
    s, c = np.sin(angle), np.cos(angle); return A(v[0] * c + v[2] * s, v[1] + v[0] * s * .3, v[2] * c - v[0] * s)


def wing(bird, quality):
    """The right wing, its shoulder at the origin."""
    mesh = Mesh(WING_POSES); S, C = bird.SPAN, bird.CHORD; WRIST, HAND, SPLIT = .44, .64, .56
    sx, sy, sz = bird.SHOULDER; skin = bird.skin; girth = [float(v) for v in skin.section(0.)]; tall = (girth[2] - girth[1]) / .038
    a0, w0, h0 = A(0, 0, .036 * C), A(WRIST * S, .008, .046 * C), A(HAND * S, .004, .030 * C)
    open_angle = lambda i: mix(.10, 1.17, (i / 9) ** .9); st = lambda s: (s - SPLIT) / (1 - SPLIT)

    def hand(t):
        tip = w0 + turn(h0 - w0, .95 * t); return tip, (lambda i: mix(open_angle(i), mix(-.10, .22, i / 9), t))

    root = lambda i, tip, back: mix(w0, tip, (i + .3) / 9.6) + A(0, .001, -back * (1 - i / 14))
    k = min([.126 * C] + [(S - root(i, h0, .014 * C)[0] - .0025) / (np.sin(open_angle(i)) * FAN[i]) for i in range(10)])
    long2 = lambda i: (bird.SECONDARY - .0004 * abs(i - 4)) * C; long3 = lambda i: bird.SECONDARY * C * (.70 + .06 * i)
    aim = lambda a, drop=.07: unit(A(np.sin(a), -drop, -np.cos(a)))

    def spread(t):
        tip, angle = hand(t); arm = lambda f: mix(a0, w0, f); bent = lambda s: arm(s / SPLIT) if s < SPLIT else mix(w0, tip, st(s))
        return dict(
            # The skin of the wing runs smoothly round the wrist, a little ahead of the bones.
            lead=lambda s: sum(bent(min(1, max(0, s + d * min(1, s * 5, (1 - s) * 5)))) for d in (-.17, -.085, 0, .085, .17)) / 5 + A(0, 0, .0045 * C * np.sin(np.pi * s) - .017 * C * max(0, 1 - s / .24) ** 2),
            chord=lambda s: aim(.10 * s / SPLIT if s < SPLIT else mix(.10, angle(9) * .8, st(s) ** .8), .02),
            second=lambda i: Feather(arm((i + .4) / SECONDARIES) + A(0, .0022 - i * .0003, -.022 * C), aim(.02 + i * .0075), UP, long2(i), .07),
            prime=lambda i: Feather(root(i, tip, .014 * C) + A(0, -.0016 - i * .00035, 0), aim(angle(i), .05), UP, k * FAN[i], .08),
            tert=lambda i: Feather(arm((i - .6) / SECONDARIES * 1.1) + A(0, .0042 - i * .0004, -.018 * C), aim(-.10 + i * .035, .05), UP, long3(i), .08),
            cover=lambda i: Feather(arm((i + .3) / SECONDARIES) + A(0, .0046 - i * .0002, -.024 * C), aim(.02 + i * .0085, .085), UP, .037 * C, .05),
            guard=lambda i: Feather(root(i, tip, .010 * C) + A(0, .0016 - i * .0002, 0), aim(angle(i) * .97, .06), UP, k * FAN[i] * .36, .05))

    # Folded: wrist at the breast, coverts over the flank, the hand tucked under the secondaries, all of it lying on the body.
    tuck, hitch = bird.FOLD; flank = lambda y, z: A(0, (y * tuck + hitch) * tall - sy + girth[1], z - sz); toward = lambda y0, z0, y1, z1: unit(flank(y1, z1) - flank(y0, z0))
    folded = dict(
        lead=lambda s: flank(mix(.026, -.012, s / SPLIT), .006 + .034 * np.sin((.16 + .74 * s / SPLIT) * np.pi)) if s < SPLIT else flank(mix(-.012, -.019, st(s)), mix(.0165, -.018, st(s))),
        chord=lambda s: toward(mix(.027, -.006, s / SPLIT), .03, mix(.022, -.010, s / SPLIT), -.05) if s < SPLIT else toward(-.012, .01, mix(-.010, -.006, s), -.05),
        second=lambda i: Feather(flank(mix(.021, -.012, i / 11), mix(.004, .012, i / 11)), toward(mix(.021, -.012, i / 11), 0, mix(.012, -.004, i / 11), -.09), OUT, long2(i)),
        prime=lambda i: Feather(flank(mix(-.004, -.014, i / 9), -.014), toward(mix(-.004, -.014, i / 9), 0, mix(.005, .000, i / 9), -.09), OUT, k * FAN[9 - i] * mix(.98, .88, i / 9)),
        tert=lambda i: Feather(flank(.027 - i * .0045, -.004 + i * .002), toward(.027 - i * .0045, 0, .016 - i * .003, -.09), OUT, long3(i)),
        cover=lambda i: Feather(flank(mix(.022, -.013, i / 11), mix(.002, .012, i / 11)), toward(mix(.022, -.013, i / 11), 0, mix(.013, -.008, i / 11), -.08), OUT, .037 * C),
        guard=lambda i: Feather(flank(mix(-.006, -.016, i / 9), -.004), toward(mix(-.006, -.016, i / 9), 0, mix(-.002, -.006, i / 9), -.08), OUT, k * FAN[9 - i] * .34))

    def rest(p, lift):
        """Lay points on the flank at their height, `lift` proud of it."""
        z = p[..., 2] + sz; wide, level, top, bottom = skin.section(z); h = p[..., 1] + sy - level
        reach = np.where(h > 0, top - level, level - bottom); d = np.clip(h / np.maximum(reach, .012), -.94, .94)
        q = p.copy(); q[..., 0] = np.maximum(wide, girth[0] * mix(.62, .30, step(.06, .13, -z))) * np.sqrt(1 - d * d) + lift - sx; return q

    # Carried: half open and hanging, the way a limp wing falls from the shoulder.
    limp = spread(.55); o = unit(A(.24, -.80, -.42)); f = A(.10, -.42, .90); ahead = unit(f - o * (f @ o)); M = np.stack([o, np.cross(ahead, o), ahead], 1)

    def drop(make):
        def fall(i): q = make(i); return Feather(M @ q.root, M @ q.dir, M @ q.up, q.long, .10)
        return fall
    hung = {n: drop(limp[n]) for n in ('second', 'prime', 'tert', 'cover', 'guard')}; hung['lead'] = lambda s: M @ limp['lead'](s); hung['chord'] = lambda s: M @ limp['chord'](s)
    layouts = [spread(0), spread(1), folded, hung, spread(0)]; ups = [UP, UP, OUT, M @ UP, UP]

    def load(p):
        """The downstroke: the hand bends up under the bird's weight."""
        q = p.copy(); f = np.clip(p[..., 0] / S - .22, 0, 1); q[..., 1] += S * .62 * f ** 2; q[..., 0] -= S * .22 * f ** 2.6; q[..., 2] += S * .10 * f ** 2; return q

    def hug(p, lift):
        """A hanging wing lies against the body, never through it."""
        z = p[..., 2] + sz; wide, level, top, bottom = skin.section(z); q = p.copy(); q[..., 1] = np.minimum(p[..., 1], level + (top - level) * .72 - sy); h = q[..., 1] + sy - level
        d = np.clip(h / np.maximum(np.where(h > 0, top - level, level - bottom), .004), -1, 1); q[..., 0] = np.maximum(p[..., 0], wide * np.sqrt(1 - d * d) + .0008 + lift - sx); return q

    settler = lambda lift: lambda p, pose: rest(p, lift) if pose == 2 else load(p) if pose == 4 else hug(p, lift) if pose == 3 and bird.HUG else p

    # The arm, and the small coverts lying over it, closed along the leading edge.
    cols, rows = (18, 6) if quality == 'high' else (8, 3); depth = lambda s: C * (mix(.052, .050, s / SPLIT) if s < SPLIT else mix(.050, .020, st(s)))
    for face, cell in ((1, 'covert'), (-1, 'lining')):
        lay = [np.zeros((rows + 1, cols + 1, 3), F) for _ in layouts]; uv = np.zeros((rows + 1, cols + 1, 2), F)
        for r in range(rows + 1):
            for c in range(cols + 1):
                s, d = c / cols, (r / rows) ** 1.25; uv[r, c] = bird.uv(cell, s, d); belly = np.sin(np.pi * min(1, d * 1.1)) * (1 - .55 * s)
                for pose, layout in enumerate(layouts):
                    p = layout['lead'](s) + layout['chord'](s) * d * depth(s) * (1 if face > 0 else .86)
                    if pose == 2:
                        lift = mix(-.0034, .0036, float(step(0, .42, d) * step(-.10, .16, s))) + belly * .0016 - (.0018 * float(step(0, .3, d)) if s > SPLIT else 0) if face > 0 else -.0006; p = rest(p[None], lift)[0]
                    else: p = p + ups[pose] * ((belly * .0070 + d * .0030) if face > 0 else (-belly * .0014 - d * .0026))
                    lay[pose][r, c] = load(p[None])[0] if pose == 4 else hug(p[None], .0030 if face > 0 else .0004)[0] if pose == 3 and bird.HUG else p
        mesh.grid(lay, uv.reshape(-1, 2), 1., flip=face > 0)

    broad = C * (S / .158) ** .5; tone = lambda i, j: .93 + ((i * 37 + j * 17) % 11) / 90; cell = lambda name: lambda a, b: bird.uv(name, a, b); under = cell('under')
    each = lambda name, i: [l[name](i) for l in layouts]
    for i in range(SECONDARIES): vane(mesh, each('second', i), .0100 * broad, 'secondary', quality, cell(f'secondary{i % 2}'), under, tone(i, 1), settle=settler(.0026 - i * .00010))
    for i in range(PRIMARIES): vane(mesh, each('prime', i), .0098 * broad, 'primary', quality, cell(f'primary{i % 2}'), under, tone(i, 2), settle=settler(.0010 - i * .00005))
    if quality == 'high':
        for i in range(SECONDARIES): vane(mesh, each('cover', i), .0076 * broad, 'covert', quality, cell('greater'), under, tone(i, 3), cup=.16, settle=settler(.0036 - i * .00008))
        for i in range(PRIMARIES): vane(mesh, each('guard', i), .0062 * broad, 'covert', quality, cell('guard'), under, tone(i, 4), cup=.14, settle=settler(.0022 - i * .00006))
    for i in range(TERTIALS): vane(mesh, each('tert', i), .0125 * broad, 'secondary', quality, cell('tertial'), under, tone(i, 5), cup=.16, settle=settler(.0050 - i * .0004))
    return mesh


def tail(bird, quality):
    """The tail, its root at the origin: closed, and fanned."""
    mesh = Mesh(('fan',)); t = bird.TAIL; last = len(t['long']) - 1
    for i in sorted(range(-last, last + 1), key=lambda i: -abs(i)):
        n = abs(i); poses = []
        for fan in (False, True):
            yaw = i * (t['open'] if fan else t['closed']); roll = (.12 if fan else t['roof']) * i / last
            poses.append(Feather(A(i * t['gap'] * (1.2 if fan else 1), -n * (.0006 if fan else .0014), 0), A(np.sin(yaw), -.02 - n * .003, -np.cos(yaw)), A(np.sin(roll), np.cos(roll), 0), t['long'][n], t['bow']))
        place = (lambda name: lambda a, b: bird.uv(name, a, b))('tail0' if n < 1 else 'tail1' if n < 4 else 'tail2')
        vane(mesh, poses, t['wide'] * (1 - n * .03), 'tail', quality, place, place, 1 - n * .012, cup=.16, thick=.0006)
    return mesh


def tube(mesh, bird, points, radii, around, cell, shade=1.):
    """A run of rings through the points; its atlas cell wraps round it."""
    p = np.array(points, F); n = len(p); T = unit(np.gradient(p, axis=0)); steep = np.abs(T[:, 1:2]) > .9
    x = unit(np.cross(np.where(steep, A(0, 0, 1), A(0, 1, 0)), T)); y = np.cross(T, x); a = np.arange(around + 1) / around * 2 * np.pi
    ring = p[:, None] + (np.cos(a)[None, :, None] * x[:, None] + np.sin(a)[None, :, None] * y[:, None]) * np.array(radii, F)[:, None, None]
    run = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]); run /= run[-1]
    tone = np.repeat(np.broadcast_to(np.asarray(shade, F), (n,))[:, None], around + 1, 1)[..., None]
    uv = bird.uv(cell, np.repeat(run[:, None], around + 1, 1), np.repeat((a / (2 * np.pi))[None], n, 0)); mesh.grid(ring.astype(F), uv.reshape(-1, 2), tone, closed=True, flip=True)


def legs(bird, quality, sides=(-1, 1)):
    """Hanging from the hip: feathered thigh, scaled shank, three long toes and a short one, a rooster's spur."""
    mesh = Mesh(); high = quality == 'high'
    for side in sides:
        x = side * .0135; foot = A(x, -.0500, 0)
        tube(mesh, bird, [(x, .006, -.002), (x, -.006, 0), (x, -.016, -.0005), (x, -.023, -.002), (x, -.0265, -.0025)], [.0085, .0088, .0066, .0038, .0024], 10 if high else 6, 'thigh')
        tube(mesh, bird, [(x, -.0225, -.0025), (x, -.0255, -.0030), (x, -.031, -.0022), (x, -.040, -.0012), (x, -.0465, -.0004), (x, -.0498, .0002)], [.0022, .0030, .00235, .0021, .0024, .0026], 9 if high else 5, 'shank')
        for yaw, long in ((-.50, .0165), (0, .0215), (.52, .0165)):
            d = A(np.sin(yaw), 0, np.cos(yaw)); line = ((-.04, .0004), (.18, .0006), (.36, .0002), (.55, .0005), (.75, -.0001), (.86, .0004), (.94, .0002), (1, -.0010))
            tube(mesh, bird, [foot + d * long * f + A(0, h, 0) for f, h in line], [.0018, .00175, .00150, .00158, .00125, .00095, .00070, .00012], 7 if high else 4, 'toe', [1, 1, 1, 1, 1, .5, .38, .34])
        back = [foot + A(0, .0045, -.0012), foot + A(-side * .001, .0030, -.0040), foot + A(-side * .0015, .0008, -.0074), foot + A(-side * .0016, -.0008, -.0092)]
        tube(mesh, bird, back, [.0013, .0012, .0008, .0001], 6 if high else 4, 'toe', [1, 1, .45, .35])
        if bird.SPUR: tube(mesh, bird, [(x, -.0390, -.0010), (x, -.0388, -.0045), (x, -.0374, -.0074), (x, -.0357, -.0090)], [.0014, .0012, .0007, .0001], 6 if high else 4, 'toe', [.7, .5, .4, .5])
    return mesh
