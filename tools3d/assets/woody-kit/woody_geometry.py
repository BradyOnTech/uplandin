"""Single source of truth for the woody-kit geometry.

Pure Python standard library only: no bpy, mathutils, numpy or other
third-party modules. Both exporters import this file:

- build.py (Blender): builds the editable source scene, exports GLBs with
  Blender's glTF exporter and saves assets/source/woody-kit/woody-kit.blend.
- direct.py (pure Python): deterministic GLB writer and verifier for the
  three Red Plains species checked in from this machine without Blender.

Edit species shapes, colours, seeds, far simplifications and manifest order
here. The exporters own only scene/GLB plumbing.

The Red Plains High/Lite trio (sand-plum, shinnery, mesquite) grows as
overlapping crown lobes: an irregular closed leaf bunch per lobe, with every
single-triangle leaf blade rooted by sampling the bunch's actual triangle
faces and seating the blade base into that face (`_sand_plum_*`,
`_shinnery_*`, `_mesquite_*`, `mesquite_wood`). Branches end inside the lobe
hearts, so all foliage reads as attached to rooted wood and crown volume.
Each crown has only the shared wood and foliage parts, no separate
foliage-core mesh. Sand-plum and shinnery far details use their frozen
source lobe palette/footprint to build stemmed multi-lobe thicket clusters;
sand-sage keeps its frozen low mound; all other species retain lobe/card
crowns.
"""
import math, random


class Vector:
    __slots__ = ('x', 'y', 'z')

    def __init__(self, v):
        self.x, self.y, self.z = v

    def __add__(self, o): return Vector((self.x + o.x, self.y + o.y, self.z + o.z))
    def __sub__(self, o): return Vector((self.x - o.x, self.y - o.y, self.z - o.z))
    def __mul__(self, s): return Vector((self.x * s, self.y * s, self.z * s))
    __rmul__ = __mul__
    def __truediv__(self, s): return Vector((self.x / s, self.y / s, self.z / s))
    def __iter__(self): return iter((self.x, self.y, self.z))

    @property
    def length(self):
        return math.sqrt(self.x * self.x + self.y * self.y + self.z * self.z)

    def cross(self, o):
        return Vector((self.y * o.z - self.z * o.y, self.z * o.x - self.x * o.z, self.x * o.y - self.y * o.x))

    def normalized(self):
        length = self.length
        return self / length if length > 1e-12 else Vector((0, 0, 0))


def linear(hexcolor):
    """sRGB hex to the linear floats a FLOAT_COLOR attribute stores."""
    c = [((hexcolor >> s) & 255) / 255 for s in (16, 8, 0)]
    return tuple(v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4 for v in c)

class Part:
    """Faces with a colour each, built into one mesh. Foliage parts also
    keep their lobes, from which the far detail is made, and may send their
    lobe cores to a `cores` part of their own: exported as a 'foliage-core'
    mesh, which the runtime shades fully round, as the crown's soft shade."""
    def __init__(self, cores=False):
        self.v, self.f, self.c, self.lobes = [], [], [], []
        self.cores = Part() if cores else None
    def face(self, idx, color):
        self.f.append(tuple(idx)); self.c.append(color)

def shade(color, k):
    return tuple(min(1, x * k) for x in color)

def stem(part, a, b, r0, r1, color, sides=4):
    """Tapered prism from a to b."""
    a, b = Vector(a), Vector(b)
    axis = (b - a).normalized()
    ref = Vector((0, 0, 1)) if abs(axis.z) < .9 else Vector((1, 0, 0))
    u = axis.cross(ref).normalized(); w = axis.cross(u).normalized()
    o = len(part.v)
    for p, r in ((a, r0), (b, r1)):
        for i in range(sides):
            t = i * math.tau / sides
            part.v.append(tuple(p + (u * math.cos(t) + w * math.sin(t)) * r))
    for i in range(sides):
        j = (i + 1) % sides
        part.face((o + i, o + j, o + sides + j, o + sides + i), shade(color, .85 + .15 * (i % 2)))
    part.face(tuple(o + sides + i for i in range(sides)), color)

def blob(part, center, radii, color, rng, sides=6, rings=3, ragged=.18, flat=0.0, light=(.72, 1.08)):
    """A faceted closed cluster: a jittered lat-long ellipsoid whose rim
    breaks up, shaded dark below to lit above (light and shade only; the
    species colour comes from `color`). Lobe cores and far details."""
    cx, cy, cz = center; rx, ry, rz = radii
    # Two rings would make a pointed diamond; a cluster needs a shoulder.
    rings = max(3, rings)
    o = len(part.v)
    top = (cx, cy, cz + rz * (1 - flat * .5))
    bottom = (cx, cy, cz - rz * (1 - flat))
    part.v.append(bottom)
    for ring in range(1, rings):
        phi = -math.pi / 2 + ring * math.pi / rings
        for i in range(sides):
            t = i * math.tau / sides + ring * .4
            k = 1 + (rng.random() - .5) * 2 * ragged + (ragged * .6 if (i + ring) % 2 else 0)
            part.v.append((cx + math.cos(t) * math.cos(phi) * rx * k,
                           cy + math.sin(t) * math.cos(phi) * ry * k,
                           cz + math.sin(phi) * rz * (1 - (flat if phi < 0 else 0)) + (rng.random() - .5) * rz * ragged * .5))
    part.v.append(top)
    last = len(part.v) - 1
    def lit(z):
        t = max(0, min(1, (z - (cz - rz)) / (2 * rz)))
        return shade(color, (light[0] + (light[1] - light[0]) * t) * (.93 + rng.random() * .14))
    for i in range(sides):
        j = (i + 1) % sides
        part.face((o, o + 1 + j, o + 1 + i), lit(cz - rz))
    for ring in range(rings - 2):
        a0, b0 = o + 1 + ring * sides, o + 1 + (ring + 1) * sides
        for i in range(sides):
            j = (i + 1) % sides
            z = part.v[a0 + i][2]
            part.face((a0 + i, a0 + j, b0 + j, b0 + i), lit(z))
    a0 = o + 1 + (rings - 2) * sides
    for i in range(sides):
        j = (i + 1) % sides
        part.face((a0 + i, a0 + j, last), lit(cz + rz))

GOLDEN = math.pi * (3 - math.sqrt(5))

def _core_ray(verts, faces, center, radii, d):
    """Nearest exit of the faceted lobe core along unit-sphere direction d,
    measured in the lobe's unit-sphere frame. Lets cards root on the core's
    actual ragged triangle surface instead of its nominal ellipsoid."""
    cx, cy, cz = center; rx, ry, rz = radii
    dx, dy, dz = d.x, d.y, d.z
    best = None
    for face in faces:
        for k in range(1, len(face) - 1):
            pa = pb = pc = None
            for which, idx in enumerate((face[0], face[k], face[k + 1])):
                vx, vy, vz = verts[idx]
                pt = ((vx - cx) / rx, (vy - cy) / ry, (vz - cz) / rz)
                if which == 0: pa = pt
                elif which == 1: pb = pt
                else: pc = pt
            e1x, e1y, e1z = pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]
            e2x, e2y, e2z = pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]
            pvx = dy * e2z - dz * e2y
            pvy = dz * e2x - dx * e2z
            pvz = dx * e2y - dy * e2x
            det = e1x * pvx + e1y * pvy + e1z * pvz
            if abs(det) < 1e-9:
                continue
            tx, ty, tz = -pa[0], -pa[1], -pa[2]
            u = (tx * pvx + ty * pvy + tz * pvz) / det
            if u < -1e-6 or u > 1 + 1e-6:
                continue
            qx = ty * e1z - tz * e1y
            qy = tz * e1x - tx * e1z
            qz = tx * e1y - ty * e1x
            v = (dx * qx + dy * qy + dz * qz) / det
            if v < -1e-6 or u + v > 1 + 1e-6:
                continue
            t = (e2x * qx + e2y * qy + e2z * qz) / det
            if t > 1e-6 and (best is None or t < best):
                best = t
    return best if best is not None else 1.0

def lobe(part, center, radii, palette, rng, cards, size, core_sides=5, diamond=True, underside=False, tilt=(.3, .8), core=.62, core_scale=.74, core_light=(.75, 1.0), sprigs=0, sprig_leaves=3, sprig_size=.6, leaf_width=.4, seated=False):
    """One foliage lobe: a dark, set-back core dressed with leaf cards tilted
    out from its shell, plus optional small tapered sprig clusters on the top
    and upper rim. Without `underside` the cards stop short of the bottom,
    leaving the core as the crown's shaded underside. `seated` roots each card
    inside the core's actual ragged surface (broadleaf trees) instead of on
    the nominal ellipsoid where it could hover off a recessed lobe."""
    cx, cy, cz = center; rx, ry, rz = radii
    part.lobes.append((center, radii, palette[0]))
    core_part = part.cores or part
    core_f0 = len(core_part.f)
    if core_sides:
        blob(core_part, center, (rx * core_scale, ry * core_scale, rz * core_scale * .95), shade(palette[0], core), rng, sides=core_sides, rings=3, ragged=.24, light=core_light)
    core_faces = core_part.f[core_f0:] if seated and core_sides else None
    reach_down = 2.0 if underside else 1.6
    for k in range(cards):
        z = 1 - (k + .5) / cards * reach_down
        ring = math.sqrt(max(0, 1 - z * z)); t = k * GOLDEN + rng.random() * .7
        d = Vector((math.cos(t) * ring, math.sin(t) * ring, z))
        if seated:
            # Seat the card just inside the actual faceted core along its
            # radial direction; the blade emerges from the canopy surface
            # instead of hovering on the nominal shell outside a valley.
            inset = .93 + rng.random() * .05
            surf = _core_ray(core_part.v, core_faces, center, radii, d) if core_faces is not None else 1.0
            p = Vector((cx + d.x * rx * surf * inset, cy + d.y * ry * surf * inset, cz + d.z * rz * surf * inset))
        else:
            reach = .86 + rng.random() * .2
            p = Vector((cx + d.x * rx * reach, cy + d.y * ry * reach, cz + d.z * rz * reach))
        normal = Vector((d.x / rx, d.y / ry, d.z / rz)).normalized()
        ref = Vector((0, 0, 1)) if abs(normal.z) < .95 else Vector((1, 0, 0))
        u = normal.cross(ref).normalized(); w = normal.cross(u).normalized()
        spin = rng.random() * math.tau
        a = u * math.cos(spin) + w * math.sin(spin)
        lift = tilt[0] + rng.random() * (tilt[1] - tilt[0])
        a = (a * math.cos(lift) + normal * math.sin(lift)).normalized()
        b = normal.cross(a).normalized()
        s = size * (.75 + rng.random() * .5)
        color = shade(palette[k % len(palette)], (.84 + .26 * (z + 1) / 2) * (.93 + rng.random() * .14))
        o = len(part.v)
        if diamond:
            part.v.extend([tuple(p - a * s * .35), tuple(p + b * s * leaf_width), tuple(p + a * s), tuple(p - b * s * leaf_width)])
            part.face((o, o + 1, o + 2, o + 3), color)
        else:
            part.v.extend([tuple(p - a * s * .3 + b * s * .4), tuple(p - a * s * .3 - b * s * .4), tuple(p + a * s)])
            part.face((o, o + 1, o + 2), color)
    # Small tapering leaf clusters on the top and upper rim: each knot fans
    # a few narrow leaf diamonds outward from the shell, breaking the
    # silhouette into foliage sprigs instead of broad shards or bare core.
    for c in range(sprigs):
        z = .18 + ((c + .35 + rng.random() * .5) / max(1, sprigs)) * .78
        ring = math.sqrt(max(0, 1 - z * z)); t = c * GOLDEN * 1.7 + rng.random() * 1.1
        d = Vector((math.cos(t) * ring, math.sin(t) * ring, z))
        reach = .82 + rng.random() * .1
        q = Vector((cx + d.x * rx * reach, cy + d.y * ry * reach, cz + d.z * rz * reach))
        normal = Vector((d.x / rx, d.y / ry, d.z / rz)).normalized()
        ref = Vector((0, 0, 1)) if abs(normal.z) < .95 else Vector((1, 0, 0))
        u = normal.cross(ref).normalized(); w = normal.cross(u).normalized()
        for j in range(sprig_leaves):
            spin = j / max(1, sprig_leaves) * math.tau * .68 + rng.random() * .65
            tangent = u * math.cos(spin) + w * math.sin(spin)
            direction = (normal * (.62 + rng.random() * .4) + tangent * (.5 + rng.random() * .3)).normalized()
            side = normal.cross(direction)
            side = side.normalized() if side.length > 1e-5 else tangent
            s = size * sprig_size * (.72 + rng.random() * .42)
            mid = q + direction * s * .44
            tip = q + direction * s
            color = shade(palette[(c + j) % len(palette)], (.9 + .22 * (z + 1) / 2) * (.96 + rng.random() * .12))
            o = len(part.v)
            part.v.extend([tuple(q - side * s * .05), tuple(mid + side * s * .28), tuple(tip), tuple(mid - side * s * .28)])
            part.face((o, o + 1, o + 2, o + 3), color)

def spray(part, base, tip, width, color):
    """One thin twig or leaf spray: a narrow double triangle."""
    b, t = Vector(base), Vector(tip)
    d = (t - b).normalized()
    side = d.cross(Vector((0, 0, 1)))
    side = side.normalized() if side.length > 1e-4 else Vector((1, 0, 0))
    o = len(part.v)
    part.v.extend([tuple(b - side * width), tuple(b + side * width), tuple(t)])
    part.face((o, o + 1, o + 2), color)

def berries(part, center, spread, color, rng, n):
    for _ in range(n):
        p = Vector(center) + Vector(((rng.random() - .5) * spread, (rng.random() - .5) * spread, (rng.random() - .5) * spread * .5))
        s = .035
        o = len(part.v)
        part.v.extend([tuple(p + Vector((s, 0, 0))), tuple(p + Vector((-s * .5, s * .87, 0))), tuple(p + Vector((-s * .5, -s * .87, 0))), tuple(p + Vector((0, 0, s * 1.2)))])
        part.face((o, o + 1, o + 3), color); part.face((o + 1, o + 2, o + 3), color); part.face((o + 2, o, o + 3), color)

def crown(leaf, lobes, palette, rng, hi, per_lobe=(16, 10), size=.6, **kw):
    """Lobes as (x, y, z, rx, ry, rz); lite keeps the first ones. Card size
    scales with each lobe; lite cards are single triangles unless
    `lite_diamond` is set. `core` is the core's shade, `lite_size` scales
    Lite's cards, and `sprigs` is an (High, Lite) count of tapered top/rim
    sprig clusters per lobe. `seated` roots the cards on the core's real
    surface, tilted a little more outward so their tips still break the
    crown silhouette."""
    tilt = kw.get('tilt', (.3, .75))
    lite_tilt = kw.get('lite_tilt', (tilt[0] * .5, tilt[1] * .6))
    sprigs = kw.get('sprigs', (0, 0))
    seated = kw.get('seated', False)
    card_tilt = ((.5, 1.0) if hi else (.35, .8)) if seated else (tilt if hi else lite_tilt)
    for i, (x, y, z, rx, ry, rz) in enumerate(lobes):
        cols = palette[i % len(palette):] + palette[:i % len(palette)]
        # Lite's fewer cards lie closer to the core and are flat triangles
        # unless the species asks for diamonds: those otherwise read as
        # shards round a bare frame.
        lobe(leaf, (x, y, z), (rx, ry, rz), cols, rng, per_lobe[0] if hi else per_lobe[1],
             size * min(rx, ry, rz * 1.4) * (1 if hi else kw.get('lite_size', 1.15)),
             core_sides=kw.get('core_sides', 5 if hi else 4), diamond=hi or kw.get('lite_diamond', False),
             underside=kw.get('underside', False), tilt=card_tilt,
             core=kw.get('core', .62), core_scale=kw.get('core_scale', .74 if hi else .8),
             core_light=kw.get('core_light', (.75, 1.0)),
             sprigs=sprigs[0] if hi else sprigs[1],
             sprig_leaves=kw.get('sprig_leaves', 3), sprig_size=kw.get('sprig_size', .6),
             leaf_width=kw.get('leaf_width', .4), seated=seated)

def leaf(part, knot, direction, rng, length, width_ratio, color, bright=1.0):
    """One tapered single-face leaf: narrow base, long tip, random roll."""
    d = direction.normalized()
    ref = Vector((0, 0, 1)) if abs(d.z) < .9 else Vector((1, 0, 0))
    u = d.cross(ref).normalized(); w = d.cross(u).normalized()
    spin = rng.random() * math.tau
    side = (u * math.cos(spin) + w * math.sin(spin)).normalized()
    width = length * width_ratio * (.8 + rng.random() * .45)
    base = knot + d * (length * (.02 + rng.random() * .08))
    mid = base + d * (length * .18)
    tip = base + d * length
    o = len(part.v)
    part.v.extend([tuple(mid - side * width), tuple(mid + side * width), tuple(tip)])
    part.face((o, o + 1, o + 2), shade(color, bright))


def sprig(part, knot, axis, rng, palette, count, twig_len, leaf_len, lift, width_ratio=.13):
    """One splayed leafy branchlet: a short spray axis carrying alternately
    attached tapering leaves that shorten toward its tip. Leaves share a spray
    line instead of radiating from one knot, so clusters read as field-guide
    shoots rather than arrowhead badges."""
    axis = axis.normalized()
    ref = Vector((0, 0, 1)) if abs(axis.z) < .9 else Vector((1, 0, 0))
    u = axis.cross(ref).normalized(); w = axis.cross(u).normalized()
    up = Vector((0, 0, 1))
    for j in range(count):
        t = (j + .55) / max(1, count)
        zig = (1 if j % 2 == 0 else -1)
        q = knot + axis * (twig_len * t) + u * (zig * .018 * twig_len) + w * ((rng.random() - .5) * .03 * twig_len)
        az = zig * 1.15 + j * .77 + rng.random() * .5
        side = u * math.cos(az) + w * math.sin(az)
        terminal = j == count - 1
        if terminal:
            direction = (axis * 1.0 + side * .18 + up * lift * .4).normalized()
        else:
            spread = .62 + rng.random() * .55
            direction = (axis * (.4 + rng.random() * .35) + side * spread + up * lift).normalized()
        L = leaf_len * (.62 + rng.random() * .48) * (1.04 if terminal else .92 + .12 * math.sin(math.pi * t))
        color = palette[rng.randrange(len(palette))]
        bright = .9 + rng.random() * .22 + lift * .06
        leaf(part, q, direction, rng, L, width_ratio, color, bright)


def add_canopy(part, lobes, rng, palette, total_leaves, sprays_per_lobe, twig_factor,
               leaf_factor, lift, width_ratio=.13, z_top=.9, z_bottom=.25,
               reach=(.48, .74), underside=False, hubs=()):
    """Distribute exactly total_leaves single-triangle leaves over branchlet
    sprays rooted on the lobe shells and optional stem-fork hubs. No solid
    core blobs are generated."""
    sites = []
    for li, (cx, cy, cz, rx, ry, rz) in enumerate(lobes):
        s = min(rx, ry, rz * 1.4)
        for k in range(sprays_per_lobe):
            frac = 0 if sprays_per_lobe == 1 else k / (sprays_per_lobe - 1)
            z = z_top + (z_bottom - z_top) * frac + (rng.random() - .5) * .13
            z = max(-.95, min(.98, z))
            ring = math.sqrt(max(0, 1 - z * z))
            t = k * 2.39996 + li * 1.31 + rng.random() * .7
            d = Vector((math.cos(t) * ring, math.sin(t) * ring, z))
            r = reach[0] + rng.random() * (reach[1] - reach[0])
            knot = Vector((cx + d.x * rx * r, cy + d.y * ry * r, cz + d.z * rz * r))
            normal = Vector((d.x / rx, d.y / ry, d.z / rz)).normalized()
            axis = (normal + Vector((0, 0, lift * (.5 if underside and z < 0 else 1)))).normalized()
            sites.append((knot, axis, s, False))
    for point, direction, scale in hubs:
        sites.append((Vector(point), Vector(direction).normalized(), scale, True))
    count_sites = len(sites)
    base, rem = divmod(total_leaves, count_sites)
    for gi, (knot, axis, s, is_hub) in enumerate(sites):
        count = base + (1 if gi < rem else 0)
        twig = twig_factor * s * (.7 + rng.random() * .6) * (.55 if is_hub else 1)
        leaf_len = leaf_factor * s * (.75 + rng.random() * .5) * (.72 if is_hub else 1)
        sprig(part, knot, axis, rng, palette, count, twig, leaf_len, lift, width_ratio)


def leaf_blade(part, knot, direction, rng, length, width_ratio, color, bright=1.0, face=None):
    """One rooted leaf blade. Its base edge is seated at `knot` (on a real
    crown face) and tapers to a single tip along `direction`; `face` turns
    the broad side toward the crown exterior and sky."""
    d = Vector(direction).normalized()
    if face is not None:
        side = d.cross(Vector(face))
        if side.length < .12:
            side = d.cross(Vector((0, 0, 1)))
        if side.length < .12:
            side = d.cross(Vector((1, 0, 0)))
        side = side.normalized()
        roll = (rng.random() - .5) * .55
        other = d.cross(side).normalized()
        side = (side * math.cos(roll) + other * math.sin(roll)).normalized()
    else:
        ref = Vector((0, 0, 1)) if abs(d.z) < .9 else Vector((1, 0, 0))
        u = d.cross(ref).normalized(); w = d.cross(u).normalized()
        spin = rng.random() * math.tau
        side = (u * math.cos(spin) + w * math.sin(spin)).normalized()
    width = length * width_ratio * (.82 + rng.random() * .34)
    root = Vector(knot) - d * (length * .018)
    tip = root + d * length
    o = len(part.v)
    part.v.extend([tuple(root - side * width), tuple(root + side * width), tuple(tip)])
    part.face((o, o + 1, o + 2), shade(color, bright))


def leaf_clump(part, center, radii, palette, rng, sides=3, ragged=.30, flat=.02,
               light=(.86, 1.06), phase=0.0):
    """A closed faceted leaf bunch forming one primary crown shape. Returns
    its triangulated surface patches `(a, b, c, outward_normal, area)` so
    leaf blades can be rooted directly on real faces instead of in mid-air."""
    cx, cy, cz = center; rx, ry, rz = radii
    o = len(part.v)
    part.v.append((cx, cy, cz - rz * (1 - flat)))
    for ring in (0, 1):
        phi = -math.pi / 2 + (ring + 1) * math.pi / 3
        for i in range(sides):
            t = i * math.tau / sides + ring * .58 + phase
            k = 1 + (rng.random() - .5) * 2 * ragged + (ragged * .6 if (i + ring) % 2 else 0)
            zk = (rng.random() - .5) * rz * ragged * .9
            part.v.append((cx + math.cos(t) * math.cos(phi) * rx * k,
                           cy + math.sin(t) * math.cos(phi) * ry * k,
                           cz + math.sin(phi) * rz * (1 - (flat if phi < 0 else 0)) + zk))
    last = len(part.v)
    part.v.append((cx + (rng.random() - .5) * rx * .12, cy + (rng.random() - .5) * ry * .12,
                   cz + rz * (1 - flat * .45)))
    ring_a, ring_b = o + 1, o + 1 + sides
    base_ci = rng.randrange(len(palette))
    face_start = len(part.f)

    def tone(z, ci):
        t = max(0.0, min(1.0, (z - (cz - rz)) / (2 * rz)))
        pick = base_ci if rng.random() < .78 else (base_ci + (1 if rng.random() < .5 else -1)) % len(palette)
        return shade(palette[pick], (light[0] + (light[1] - light[0]) * t) * (.92 + rng.random() * .12))

    for i in range(sides):
        j = (i + 1) % sides
        z = (part.v[o][2] + part.v[ring_a + i][2] + part.v[ring_a + j][2]) / 3
        part.face((o, ring_a + j, ring_a + i), tone(z, i))
        zb = (part.v[ring_a + i][2] + part.v[ring_a + j][2] + part.v[ring_b + i][2] + part.v[ring_b + j][2]) / 4
        part.face((ring_a + i, ring_a + j, ring_b + j, ring_b + i), tone(zb, i + 1))
        zt = (part.v[ring_b + i][2] + part.v[ring_b + j][2] + part.v[last][2]) / 3
        part.face((ring_b + i, ring_b + j, last), tone(zt, i + 2))
    # Triangulated surface patches of this clump (same vertices as Part).
    patches = []
    c = Vector(center)
    for face in part.f[face_start:]:
        pieces = [face] if len(face) == 3 else [(face[0], face[1], face[2]), (face[0], face[2], face[3])] if len(face) == 4 else []
        for tri in pieces:
            a, b, cc = (Vector(part.v[idx]) for idx in tri)
            normal = (b - a).cross(cc - a)
            area = normal.length * .5
            if area < 1e-8:
                continue
            normal = normal / (area * 2)
            mid = (a + b + cc) / 3
            if normal.x * (mid.x - cx) + normal.y * (mid.y - cy) + normal.z * (mid.z - cz) < 0:
                normal = normal * -1
            patches.append((a, b, cc, normal, area))
    return patches


def thicket_canopy(part, lobes, rng, palettes, total_leaves, leaf_factor, width_ratio,
                   clump_scale=.55, clump_sides=4, leaf_out=.28, leaf_spread=.92,
                   droop=.12, floor=None):
    """Build each primary crown lobe as an irregular closed leaf bunch and
    root every leaf blade directly on one of the bunch's real triangle
    faces. All foliage is therefore attached to a continuous crown surface;
    the exact triangle budget is shared between bunches and rooted blades."""
    patches = []
    zmin, zmax = 1e9, -1e9
    for lobe in lobes:
        zmin = min(zmin, lobe[2] - lobe[5]); zmax = max(zmax, lobe[2] + lobe[5])
    for li, (cx, cy, cz, rx, ry, rz) in enumerate(lobes):
        pal = palettes[li % len(palettes)]
        s = min(rx, ry, rz * 1.4)
        raw = leaf_clump(part, (cx, cy, cz), (rx * clump_scale, ry * clump_scale, rz * clump_scale),
                         pal, rng, sides=clump_sides, ragged=.30, flat=.02,
                         light=(.86, 1.06), phase=li * 1.37)
        for patch in raw:
            patches.append((patch, pal, s, li))
    clump_tris = 4 * clump_sides * len(lobes)
    leaf_total = max(0, total_leaves - clump_tris)
    if not patches or leaf_total <= 0:
        return
    # Every patch gets at least one blade; extra blades go to the largest
    # patches so small facets do not get crowded while broad ones stay bare.
    counts = [1] * len(patches)
    for _ in range(leaf_total - len(patches)):
        best = max(range(len(patches)), key=lambda i: patches[i][0][4] / (counts[i] + .5))
        counts[best] += 1
    up = Vector((0, 0, 1))
    for pi, ((a, b, cc, normal, area), pal, s, li) in enumerate(patches):
        tc = (a + b + cc) / 3
        height_frac = max(0.0, min(1.0, (tc.z - zmin) / max(1e-4, zmax - zmin)))
        tone = .84 + .22 * height_frac
        c0 = (pi * 3 + li) % len(pal)
        # Tangent frame on the actual clump face.
        tu = up - normal * normal.z
        if tu.length < .28:
            tu = normal.cross(Vector((1, 0, 0)))
            if tu.length < .1:
                tu = normal.cross(Vector((0, 1, 0)))
        tu = tu.normalized()
        ts = normal.cross(tu).normalized()
        for k in range(counts[pi]):
            r1, r2 = rng.random(), rng.random()
            sq = math.sqrt(r1)
            w = (1 - sq, sq * (1 - r2), sq * r2)
            w = tuple(.13 + .61 * x for x in w)
            root = a * w[0] + b * w[1] + cc * w[2] - normal * .012
            ang = (rng.random() - .5) * math.tau * .55 + (height_frac - .5) * .8
            tang = tu * math.cos(ang) + ts * math.sin(ang)
            lift = leaf_out * (.65 + rng.random() * .55)
            fall = droop * ((1 - height_frac) ** 1.6)
            d = (normal * lift + tang * (leaf_spread * (.72 + rng.random() * .38)) + up * ((rng.random() - .42) * .22 - fall)).normalized()
            L = leaf_factor * s * (.78 + rng.random() * .46)
            col = pal[(c0 + k + (1 if rng.random() < .22 else 0)) % len(pal)]
            bright = tone * (.87 + rng.random() * .20 + .10 * max(0.0, d.z))
            face_dir = (normal * .82 + up * .32).normalized()
            leaf_blade(part, root, d, rng, L, width_ratio, col, bright, face_dir)
    if floor is not None:
        part.v = [(x, y, max(floor, z)) for x, y, z in part.v]


def fit_height(parts, target):
    pts = [v for part, _ in parts for v in part.v]
    h = max(p[2] for p in pts)
    k = target / max(1e-4, h)
    if abs(k - 1) < 1e-6:
        return
    for part, _ in parts:
        part.v = [(x * k, y * k, z * k) for x, y, z in part.v]


def stem_pair(wood, a, b, r0, r1, bark):
    stem(wood, a, b, r0, r1, bark, 3)

# ---------------------------------------------------------------------------
# Species. Each returns (wood, foliage) Parts for a detail level.
# ---------------------------------------------------------------------------
BARK_GREY = linear(0x5d554c); BARK_DARK = linear(0x3d342d); BARK_RED = linear(0x6e3b30)

def buckbrush(detail, rng):
    """Western snowberry: a dense knee-high colony of fine purplish stems
    under bronze and dull yellow October leaves, white berries, leafy
    right to the ground. Fine-textured, never a smooth lump."""
    wood, leaf = Part(), Part()
    hi = detail == 'high'
    palette = [linear(0x8e5c48), linear(0xa47a4e), linear(0x82504a), linear(0xae8a5a)]
    lobes = [(0, 0, .5, .4, .36, .3), (.42, .14, .4, .34, .3, .26), (-.38, .2, .42, .34, .3, .27), (.06, -.4, .38, .33, .3, .25), (-.2, -.28, .5, .28, .26, .22)]
    crown(leaf, lobes if hi else lobes[:4], palette, rng, hi, per_lobe=(12, 9), size=.55, tilt=(.5, 1.0), underside=True, core_scale=.8)
    for i in range(14 if hi else 7):
        a = rng.random() * math.tau; r = rng.random() * .55
        spray(wood, (math.cos(a) * r, math.sin(a) * r, .05), (math.cos(a) * (r + .12), math.sin(a) * (r + .12), .7 + rng.random() * .22), .018, BARK_RED)
    berries(leaf, (0, 0, .62), .8, linear(0xe8e4dc), rng, 9 if hi else 5)
    return wood, leaf

def chokecherry(detail, rng):
    """A chokecherry clump: several grey stems in a suckering thicket, dark
    maroon October leaves from knee height to the top, so the clump reads
    as brush, not as a crown held up on a pole."""
    wood, leaf = Part(), Part()
    hi = detail == 'high'
    palette = [linear(0x6e2a26), linear(0x84362a), linear(0x96482c), linear(0x7a3a30)]
    stems = 6 if hi else 3
    for i in range(stems):
        a = i * math.tau / stems + rng.random() * .5
        top = (math.cos(a) * .45, math.sin(a) * .45, 1.6 + rng.random() * .5)
        stem(wood, (math.cos(a) * .18, math.sin(a) * .18, 0), top, .045, .022, BARK_GREY, 4 if hi else 3)
    lobes = [(0, .05, 1.9, .75, .68, .6), (.45, .2, 1.35, .62, .56, .52), (-.45, .28, 1.4, .62, .56, .5), (.36, -.2, .85, .52, .48, .44),
             (-.38, -.26, .82, .52, .46, .44), (.1, -.45, 1.3, .55, .5, .46), (-.1, .12, 2.3, .5, .46, .4)]
    crown(leaf, lobes if hi else lobes[:5], palette, rng, hi)
    if hi: berries(leaf, (.2, .1, 1.8), 1.0, linear(0x2a1418), rng, 6)
    return wood, leaf

def buffaloberry(detail, rng):
    """Silver buffaloberry: a dense, thorny, rounded thicket of silver-grey
    leaves, scarlet berries in the fall, foliage almost to the ground."""
    wood, leaf = Part(), Part()
    hi = detail == 'high'
    palette = [linear(0xa8a28c), linear(0x989a86), linear(0xb4ae96), linear(0x9c9480)]
    for i in range(3 if hi else 2):
        a = i * 2.2
        stem(wood, (math.cos(a) * .1, math.sin(a) * .1, 0), (math.cos(a) * .4, math.sin(a) * .4, 1.0), .05, .025, BARK_DARK, 4 if hi else 3)
    lobes = [(0, 0, 1.45, .8, .74, .6), (.6, .22, .85, .6, .55, .52), (-.55, .25, .9, .6, .55, .52), (.1, -.58, .82, .55, .52, .48),
             (-.1, .18, 1.95, .5, .46, .38), (.42, -.26, 1.65, .46, .42, .36)]
    crown(leaf, lobes if hi else lobes[:4], palette, rng, hi, underside=True)
    if hi: berries(leaf, (0, 0, 1.2), 1.4, linear(0xb8302a), rng, 8)
    return wood, leaf

def wild_rose(detail, rng):
    """Prairie wild rose: a low patch of arching red canes with sparse
    orange-red fall leaves and red hips."""
    wood, leaf = Part(), Part()
    hi = detail == 'high'
    for i in range(12 if hi else 6):
        a = rng.random() * math.tau; r = rng.random() * .25
        spray(wood, (math.cos(a) * r, math.sin(a) * r, 0), (math.cos(a) * (r + .35), math.sin(a) * (r + .35), .5 + rng.random() * .2), .022, BARK_RED)
    palette = [linear(0xa24e2c), linear(0x8e5a32), linear(0x7e3a2c), linear(0xb0602e)]
    lobes = [(.2, .1, .38, .3, .26, .2), (-.22, .14, .34, .28, .25, .19), (.02, -.24, .36, .28, .25, .2), (-.05, .05, .52, .22, .2, .15)]
    crown(leaf, lobes if hi else lobes[:3], palette, rng, hi, per_lobe=(9, 7), size=.6, tilt=(.5, 1.1), underside=True)
    if hi: berries(leaf, (0, 0, .5), .6, linear(0xc02a22), rng, 6)
    return wood, leaf

BARK_PLUM = linear(0x5e4034); BARK_MESQUITE = linear(0x46382f); BARK_PALE = linear(0x80786c)

def sand_plum(detail, rng):
    """Sand plum (High/Lite): a root-suckering thicket of splayed stems
    whose forks reach the lobe hearts. Every rust, orange, maroon and gold
    leaf is rooted on a real crown bunch face; the crown stays open below
    dog height and wider than tall. High and Lite differ in wood and leaf
    density within their tier caps, while far keeps its shared mound
    source."""
    return _sand_plum_high(rng) if detail == 'high' else _sand_plum_lite(rng)

def shinnery(detail, rng):
    """Shinnery oak (High/Lite): a broad low clonal motte of olive and
    russet leaf blades rooted on its crown bunches and trailing down to the
    sand, carried on root-spread stems that end inside the bunch hearts."""
    return _shinnery_high(rng) if detail == 'high' else _shinnery_lite(rng)

def _plum_stems(wood, rng, targets, stems, branches_per, bark):
    """Root-suckering plum clump: splayed stems rise from an open root area,
    fork at uneven heights, and branch to the nearest crown lobes without
    crossing into a central cage."""
    forks = []
    phase = rng.random() * math.tau
    for i in range(stems):
        a = phase + i * math.tau / stems + (rng.random() - .5) * .32
        rr = .12 + rng.random() * .22
        root = (math.cos(a) * rr, math.sin(a) * rr, -.025)
        fr = rr * .52 + .13 + rng.random() * .10
        fh = .36 + rng.random() * .42
        fork = (math.cos(a) * fr, math.sin(a) * fr, fh)
        forks.append((fork, a))
        stem_pair(wood, root, fork, .033 + rng.random() * .008, .019 + rng.random() * .004, bark)
    pairs = []
    for fi, (fork, fa) in enumerate(forks):
        for ti, t in enumerate(targets):
            ta = math.atan2(t[1], t[0])
            da = abs((ta - fa + math.pi) % math.tau - math.pi)
            outward = t[0] * math.cos(fa) + t[1] * math.sin(fa)
            cost = da * 1.15 + max(0.0, fork[2] - t[2]) * 1.5 - outward * .10 + rng.random() * .08
            pairs.append((cost, fi, ti))
    pairs.sort()
    used_f, used_t = [0] * stems, set()
    for _cost, fi, ti in pairs:
        if used_f[fi] >= branches_per or ti in used_t:
            continue
        used_f[fi] += 1; used_t.add(ti)
        fork = forks[fi][0]; t = targets[ti]
        stem_pair(wood, fork, t, .017 + rng.random() * .003, .008 + rng.random() * .002, bark)


def _plum_palettes():
    pal = [linear(0xae6a42), linear(0xbe8444), linear(0x9a4c3e),
           linear(0xb6924a), linear(0xa66c3c)]
    return [
        [pal[3], pal[1], pal[4]], [pal[1], pal[3], pal[0]], [pal[0], pal[2], pal[4]],
        [pal[4], pal[0], pal[2]], [pal[1], pal[4], pal[0]], [pal[2], pal[0], pal[4]],
        [pal[3], pal[0], pal[1]], [pal[2], pal[4], pal[0]], [pal[4], pal[3], pal[2]],
    ]


def _sand_plum_high(rng):
    wood, leaf_part = Part(), Part()
    bark = linear(0x7a6350)
    lobes = [
        (0, 0, 1.16, 1.04, .96, .56), (.06, .04, 1.46, .66, .6, .34),
        (.86, .18, .86, .68, .62, .46), (-.88, .24, .88, .68, .62, .46),
        (.14, -.88, .86, .66, .6, .46), (-.46, -.7, .92, .64, .58, .45),
        (.48, .76, .94, .64, .58, .45), (.72, -.54, 1.1, .56, .52, .38),
        (-.76, -.18, 1.12, .58, .52, .38),
    ]
    targets = [(c[0] * .94, c[1] * .94, c[2] - .03) for c in lobes]
    targets += [(.26, .22, 1.32), (-.28, -.16, 1.28), (.34, -.32, 1.22)]
    _plum_stems(wood, rng, targets, 6, 2, bark)
    thicket_canopy(leaf_part, lobes, rng, _plum_palettes(), 468, .52, .32,
                   clump_scale=.70, clump_sides=4, leaf_out=.28, leaf_spread=.92, droop=.12)
    fit_height([(wood, 'wood'), (leaf_part, 'foliage')], 1.803)
    return wood, leaf_part

def _sand_plum_lite(rng):
    wood, leaf_part = Part(), Part()
    bark = linear(0x7a6350)
    lobes = [
        (0, 0, 1.16, 1.04, .96, .56), (.06, .04, 1.46, .66, .6, .34),
        (.86, .18, .86, .68, .62, .46), (-.88, .24, .88, .68, .62, .46),
        (.14, -.88, .86, .66, .6, .46), (-.46, -.7, .92, .64, .58, .45),
        (.48, .76, .94, .64, .58, .45), (.72, -.54, 1.1, .56, .52, .38),
        (-.76, -.18, 1.12, .58, .52, .38),
    ]
    targets = [(c[0] * .94, c[1] * .94, c[2] - .03) for i, c in enumerate(lobes) if i != 1]
    _plum_stems(wood, rng, targets, 4, 2, bark)
    thicket_canopy(leaf_part, lobes, rng, _plum_palettes(), 274, .60, .34,
                   clump_scale=.72, clump_sides=3, leaf_out=.28, leaf_spread=.94, droop=.12)
    fit_height([(wood, 'wood'), (leaf_part, 'foliage')], 1.78)
    return wood, leaf_part


def _shinnery_palettes():
    pal = [linear(0x66603a), linear(0x7c5e34), linear(0x6e663a),
           linear(0x86683a), linear(0x5c5836)]
    return [
        [pal[3], pal[1], pal[2]], [pal[1], pal[2], pal[0]], [pal[0], pal[2], pal[4]],
        [pal[2], pal[1], pal[3]], [pal[1], pal[3], pal[0]], [pal[4], pal[0], pal[2]],
        [pal[2], pal[3], pal[1]], [pal[3], pal[0], pal[4]],
    ]


def _shinnery_wood(rng, targets, branched):
    """Low clonal oak stems rooted around the sand. High runs four stems to
    crown-lobe hearts and forks each midway to a second lobe; Lite runs four
    stems directly to the four lobe hearts."""
    wood = Part()
    bark = linear(0x4a4036)
    if branched:
        ordered = sorted(targets, key=lambda p: math.atan2(p[1], p[0]))
        pairs = [(ordered[i * 2], ordered[(i * 2 + 1) % len(ordered)]) for i in range(4)]
    else:
        ordered = sorted(targets, key=lambda p: math.atan2(p[1], p[0]))
        pairs = [(p, None) for p in ordered]
    for i, (primary, secondary) in enumerate(pairs):
        a = math.atan2(primary[1], primary[0]) + (rng.random() - .5) * .28
        rr = .06 + rng.random() * .10
        root = (math.cos(a) * rr, math.sin(a) * rr, -.025)
        stem_pair(wood, root, primary, .030 + rng.random() * .006, .014 + rng.random() * .003, bark)
        if secondary is not None:
            k = .52 + rng.random() * .12
            fork = (root[0] + (primary[0] - root[0]) * k, root[1] + (primary[1] - root[1]) * k,
                    root[2] + (primary[2] - root[2]) * k)
            stem_pair(wood, fork, secondary, .016 + rng.random() * .003, .007 + rng.random() * .002, bark)
    return wood


def _shinnery_high(rng):
    lobes = [
        (.03, .02, .78, .5, .46, .25), (.666, .26, .476, .528, .46, .36),
        (.196, .578, .431, .513, .46, .397), (-.31, .506, .44, .571, .46, .343),
        (-.533, .025, .43, .567, .46, .398), (-.456, -.495, .52, .596, .46, .382),
        (.065, -.593, .448, .552, .46, .367), (.467, -.272, .434, .565, .46, .353),
    ]
    targets = [(l[0] * .94, l[1] * .94, l[2] - .02) for l in lobes]
    wood = _shinnery_wood(rng, targets, True)
    leaf_part = Part()
    thicket_canopy(leaf_part, lobes, rng, _shinnery_palettes(), 302, .45, .35,
                   clump_scale=.78, clump_sides=4, leaf_out=.24, leaf_spread=.90, droop=1.6)
    fit_height([(wood, 'wood'), (leaf_part, 'foliage')], 1.031)
    leaf_part.v = [(x, y, max(0.0, z)) for x, y, z in leaf_part.v]
    return wood, leaf_part

def _shinnery_lite(rng):
    lobes = [
        (.46, .30, .50, .64, .54, .42), (-.42, .36, .49, .62, .54, .42),
        (-.48, -.32, .48, .62, .52, .42), (.42, -.38, .50, .62, .52, .42),
    ]
    targets = [(l[0] * .90, l[1] * .90, l[2] - .02) for l in lobes]
    wood = _shinnery_wood(rng, targets, False)
    leaf_part = Part()
    thicket_canopy(leaf_part, lobes, rng, _shinnery_palettes(), 125, .50, .38,
                   clump_scale=.84, clump_sides=3, leaf_out=.24, leaf_spread=.92, droop=1.6)
    fit_height([(wood, 'wood'), (leaf_part, 'foliage')], 1.02)
    leaf_part.v = [(x, y, max(0.0, z)) for x, y, z in leaf_part.v]
    return wood, leaf_part


def sand_sage(detail, rng):
    """Sand sagebrush: an airy, rounded clump of fine silver-green sprays on
    a few grey woody stems; the sand shows through its base."""
    wood, leaf = Part(), Part(cores=True)
    hi = detail == 'high'
    palette = [linear(0xa2a88e), linear(0x909a80), linear(0xb0b29a), linear(0x989a7c)]
    for i in range(5 if hi else 3):
        a = i * 1.3 + rng.random() * .4
        stem(wood, (math.cos(a) * .05, math.sin(a) * .05, 0), (math.cos(a) * .3, math.sin(a) * .3, .42), .025, .012, BARK_GREY, 3)
    lobes = [(.14, .06, .62, .34, .3, .26), (-.16, .14, .64, .32, .3, .24), (0, -.18, .58, .32, .3, .24), (.04, .02, .86, .26, .24, .18)]
    crown(leaf, lobes if hi else lobes[:3], palette, rng, hi, per_lobe=(9, 6), size=.55, tilt=(.6, 1.1), core_scale=.6)
    for i in range(16 if hi else 7):
        a = rng.random() * math.tau; r = .2 + rng.random() * .3
        spray(leaf, (math.cos(a) * r * .4, math.sin(a) * r * .4, .35), (math.cos(a) * (r + .25), math.sin(a) * (r + .25), .72 + rng.random() * .3), .035, palette[i % 4])
    return wood, leaf

def tree(detail, rng, height, trunk_r, limbs, lobes, palette, bark, fine=False, **kw):
    wood, leaf = Part(), Part(cores=True)
    hi = detail == 'high'
    # The far detail redraws the trunk and main limbs from these.
    wood.limbs, wood.bark = [], bark
    lite_limbs = kw.pop('lite_limbs', None)
    for (a0, a1, r0, r1) in (limbs if hi or lite_limbs is None else lite_limbs):
        stem(wood, a0, a1, r0 * trunk_r, r1 * trunk_r, bark, 5 if hi else 4)
        wood.limbs.append((a0, a1, r0 * trunk_r, r1 * trunk_r))
    keep = lobes if hi else lobes[:max(3, len(lobes) * 2 // 3)]
    # A fine crown (mesquite) is many small flat-lying cards; a broadleaf
    # crown fewer, bigger ones. Leaves are small beside any crown: big cards
    # on a big tree read as shards.
    per_lobe = kw.pop('per_lobe', (16, 9) if fine else (22, 13))
    size = kw.pop('size', .26 if fine else .3)
    tilt = kw.pop('tilt', (.25, .7) if fine else (.3, .8))
    core_sides = kw.pop('core_sides', 5 if fine else (6 if hi else 5))
    core_scale = kw.pop('core_scale', .86 if fine else .8)
    kw.setdefault('lite_size', 1.0)
    kw['seated'] = True
    crown(leaf, keep, palette, rng, hi, per_lobe=per_lobe, size=size,
          tilt=tilt, core_sides=core_sides, core_scale=core_scale, **kw)
    return wood, leaf

def mesquite_wood(detail, rng):
    """Canonical honey mesquite multi-trunk limbs for High/Lite and far donor."""
    hi = detail == 'high'
    n = 5 if hi else 4
    trunks, branches = [], []
    for i in range(n):
        a = i * math.tau / n + rng.random() * .55
        lean = .34 + rng.random() * .22; length = 1.15 + rng.random() * .35
        base = (math.cos(a) * .07, math.sin(a) * .07, 0)
        reach = .07 + math.sin(lean) * length
        mid = (math.cos(a) * reach, math.sin(a) * reach, math.cos(lean) * length)
        up = (mid[0] * .78 + (rng.random() - .5) * .24, mid[1] * .78 + (rng.random() - .5) * .24, mid[2] + .85 + rng.random() * .4)
        out = (mid[0] * 1.42, mid[1] * 1.42, mid[2] + .12 + rng.random() * .2)
        trunks.append((base, mid, 1, .72)); branches += [(mid, up, .66, .36), (mid, out, .56, .32)]
    limbs = trunks + branches if hi else trunks[:4] + branches[:4]
    wood = Part()
    wood.limbs, wood.bark = [], BARK_MESQUITE
    for (a0, a1, r0, r1) in limbs:
        stem(wood, a0, a1, r0 * .15, r1 * .15, BARK_MESQUITE, 5 if hi else 4)
        wood.limbs.append((a0, a1, r0 * .15, r1 * .15))
    return wood, trunks, branches


def mesquite(detail, rng):
    """Honey mesquite (High/Lite): canonical multi-trunk limbs under a
    spreading grey-green dome of overlapping crown bunches with every leaf
    rooted on a real bunch face and open dog-level space under the crown;
    wider than tall, never a lid on a pole."""
    return _mesquite_high(rng) if detail == 'high' else _mesquite_lite(rng)

def _mesquite_palettes():
    pal = [linear(0x87906b), linear(0x99a07b), linear(0xa5a47d), linear(0x7b8564)]
    return [
        [pal[2], pal[1], pal[0]], [pal[1], pal[0], pal[3]], [pal[0], pal[2], pal[3]], [pal[3], pal[0], pal[1]],
        [pal[1], pal[2], pal[0]], [pal[2], pal[3], pal[1]], [pal[0], pal[1], pal[2]], [pal[3], pal[1], pal[0]],
        [pal[2], pal[0], pal[1]], [pal[0], pal[3], pal[2]], [pal[1], pal[3], pal[0]], [pal[2], pal[1], pal[3]],
    ]


def _mesquite_high(rng):
    wood, _trunks, _branches = mesquite_wood('high', random.Random(sum(ord(ch) for ch in 'mesquite') * 31))
    leaf_part = Part()
    lobes = [
        (0, .02, 2.55, 1.82, 1.62, 1.02), (.1, -.05, 3.03, 1.18, 1.08, .58),
        (1.5, .42, 2.22, 1.12, 1.02, .86), (-1.42, .52, 2.28, 1.12, 1.02, .84),
        (.38, -1.45, 2.12, 1.06, 1.02, .82), (-.5, -1.34, 2.24, 1.04, .98, .8),
        (1.32, -1.0, 1.98, .92, .88, .68), (-1.24, -1.06, 2.02, .92, .88, .68),
        (.24, 1.3, 2.42, 1.0, .94, .8), (1.88, .82, 1.62, .84, .8, .56),
        (-1.76, .76, 1.68, .86, .82, .58), (.62, -1.9, 1.64, .82, .8, .56),
    ]
    thicket_canopy(leaf_part, lobes, rng, _mesquite_palettes(), 648, .50, .29,
                   clump_scale=.72, clump_sides=4, leaf_out=.26, leaf_spread=.88, droop=.10)
    fit_height([(wood, 'wood'), (leaf_part, 'foliage')], 3.705)
    return wood, leaf_part

def _mesquite_lite(rng):
    # Keep the canonical multi-trunk limb structure exactly.
    wood, _trunks, _branches = mesquite_wood('lite', random.Random(sum(ord(ch) for ch in 'mesquite') * 31))
    leaf_part = Part()
    lobes = [
        (0, .02, 2.55, 1.82, 1.62, 1.02), (.1, -.05, 3.03, 1.18, 1.08, .58),
        (1.5, .42, 2.22, 1.12, 1.02, .86), (-1.42, .52, 2.28, 1.12, 1.02, .84),
        (.38, -1.45, 2.12, 1.06, 1.02, .82), (-.5, -1.34, 2.24, 1.04, .98, .8),
        (1.32, -1.0, 1.98, .92, .88, .68), (-1.24, -1.06, 2.02, .92, .88, .68),
    ]
    thicket_canopy(leaf_part, lobes, rng, _mesquite_palettes(), 256, .56, .31,
                   clump_scale=.84, clump_sides=3, leaf_out=.26, leaf_spread=.90, droop=.10)
    fit_height([(wood, 'wood'), (leaf_part, 'foliage')], 3.64)
    return wood, leaf_part


# ---- High authored spray silhouettes (same approach, High budgets) --------

def hackberry(detail, rng):
    """Hackberry: a short, stout grey trunk forking low into a few spreading
    limbs under a broad, rounded, ragged crown that comes down to a third of
    the tree's height and is going yellow."""
    limbs = [((0, 0, 0), (.1, 0, 2.3), 1, .8), ((.1, 0, 2.0), (2.2, .6, 4.6), .6, .3), ((.1, 0, 2.1), (-2.0, 1.0, 4.8), .6, .3),
             ((.1, 0, 2.2), (.4, -2.2, 5.0), .55, .3), ((.1, 0, 2.3), (-.3, -.2, 6.4), .5, .28)]
    lobes = [(0, 0, 5.6, 2.9, 2.7, 2.0), (2.7, .6, 4.3, 1.8, 1.6, 1.4), (-2.6, 1.1, 4.4, 1.8, 1.6, 1.4), (.5, -2.6, 4.5, 1.7, 1.6, 1.35),
             (-1.4, -1.8, 4.9, 1.5, 1.4, 1.2), (.3, .3, 7.3, 1.9, 1.8, 1.2)]
    palette = [linear(0x9c9248), linear(0x8c8a46), linear(0xaa9c4e), linear(0x84803e)]
    return tree(detail, rng, 8.5, .3, limbs, lobes, palette, BARK_PALE)

def elm(detail, rng):
    """American elm: a trunk forking at a quarter of its height into a vase
    of rising limbs, under a broad, arching yellow crown whose edges droop."""
    limbs = [((0, 0, 0), (0, 0, 2.8), 1, .78), ((0, 0, 2.6), (2.6, .5, 7.2), .6, .32), ((0, 0, 2.6), (-2.4, 1.1, 7.4), .6, .32),
             ((0, 0, 2.7), (.5, -2.6, 7.6), .55, .3), ((0, 0, 2.8), (-.6, -.4, 8.4), .5, .28)]
    lobes = [(0, 0, 8.8, 3.8, 3.6, 1.8), (3.2, .6, 7.0, 2.2, 2.0, 1.6), (-3.0, 1.2, 7.1, 2.2, 2.0, 1.6), (.6, -3.2, 7.2, 2.1, 2.0, 1.5),
             (4.4, -.6, 5.6, 1.4, 1.3, 1.2), (-.2, .3, 10.2, 2.2, 2.0, 1.0)]
    palette = [linear(0xa8964a), linear(0x9a8c48), linear(0xb4a050), linear(0x8e8842)]
    return tree(detail, rng, 11, .36, limbs, lobes, palette, BARK_GREY)

def cottonwood(detail, rng):
    """Plains cottonwood: a massive, pale, furrowed trunk, leaning a little,
    forking into a few huge limbs under an enormous, irregular, open crown
    gone gold; the creek's landmark."""
    limbs = [((0, 0, 0), (.4, 0, 4.2), 1, .75), ((.4, 0, 3.8), (3.6, .8, 9.0), .62, .34), ((.4, 0, 4.0), (-2.8, 1.6, 9.6), .6, .34),
             ((.4, 0, 4.1), (1.0, -3.2, 10.0), .55, .32), ((.4, 0, 4.2), (.2, .4, 12.0), .5, .3)]
    lobes = [(.2, 0, 11.6, 4.6, 4.2, 3.0), (4.0, .9, 9.4, 3.0, 2.7, 2.4), (-3.4, 1.8, 9.9, 3.0, 2.7, 2.3), (1.2, -3.8, 10.2, 2.8, 2.6, 2.2),
             (-.6, -.4, 14.0, 2.8, 2.6, 1.7), (5.2, -.8, 7.4, 1.8, 1.6, 1.4)]
    palette = [linear(0xc0a040), linear(0xb09038), linear(0xcaa848), linear(0xa08a3a)]
    return tree(detail, rng, 15.5, .6, limbs, lobes, palette, BARK_PALE)

SPECIES = {
    'buckbrush': (buckbrush, .85), 'chokecherry': (chokecherry, 2.7), 'buffaloberry': (buffaloberry, 2.3), 'wild-rose': (wild_rose, .7),
    'sand-plum': (sand_plum, 1.8), 'shinnery': (shinnery, 1.0), 'sand-sage': (sand_sage, 1.05),
    'mesquite': (mesquite, 3.6), 'hackberry': (hackberry, 8.5), 'elm': (elm, 11.0), 'cottonwood': (cottonwood, 15.5),
}

def far_version(wood, leaf, nominal):
    """The distance version: the lobes merged into one closed mass for a
    low shrub, two (base and top) for a thicket and three for a tree, plus
    one trunk prism where a trunk shows; it keeps the silhouette and the
    colour mass in a few dozen faces."""
    fwood, fleaf = Part(), Part()
    rng = random.Random(7)
    lobes = sorted(leaf.lobes, key=lambda l: l[0][2])
    groups = [lobes] if nominal < 1.2 else [lobes[:len(lobes) // 2], lobes[len(lobes) // 2:]] if nominal < 4 else \
        [[l for l in lobes[:-2] if l[0][0] < 0], [l for l in lobes[:-2] if l[0][0] >= 0], lobes[-2:]]
    avg = tuple(sum(l[2][k] for l in lobes) / len(lobes) for k in range(3)) if lobes else (.5, .5, .5)
    for group in (g for g in groups if g):
        lo = [min(c[k] - r[k] for c, r, _ in group) for k in range(3)]
        hi = [max(c[k] + r[k] for c, r, _ in group) for k in range(3)]
        # The groups overlap in height so a thicket's two masses read as one.
        centre = tuple((lo[k] + hi[k]) / 2 for k in range(3)); radii = tuple((hi[k] - lo[k]) / 2 * (.95 if k < 2 else 1.15) for k in range(3))
        blob(fleaf, centre, radii, shade(avg, .92), rng, sides=6, rings=3, ragged=.2, light=(.72, 1.0))
    if wood.v and max(p[2] for p in wood.v) > 1.5 and lobes:
        base = min(c[2] - r[2] for c, r, _ in lobes)
        if base > .5:
            top = max(p[2] for p in wood.v)
            stem(fwood, (0, 0, 0), (0, 0, base + .4), .025 * top + .05, .012 * top + .03, BARK_GREY, 3)
    return fwood, fleaf

def lobe_colour(lobes):
    return tuple(sum(l[2][k] for l in lobes) / len(lobes) for k in range(3)) if lobes else (.5, .5, .5)

def far_mound(wood, leaf, nominal, open_base=False, tone=.9):
    """A Red Plains thicket's distance version: one closed, rounded mass over
    all its foliage, rooted in the ground. Where the near detail is open at
    the base, the mass's underside falls into deep shade instead: stilts at
    a distance read as a table."""
    fwood, fleaf = Part(), Part()
    rng = random.Random(7)
    lobes = leaf.lobes
    lo = [min(c[k] - r[k] for c, r, _ in lobes) for k in range(3)]
    hi = [max(c[k] + r[k] for c, r, _ in lobes) for k in range(3)]
    # A flattened underside (blob's `flat`) set just into the ground and a
    # rounded top at the foliage's height.
    flat, top, sink = .35, hi[2] * 1.02, .03
    rz = (top + sink) / (2 - flat * 1.5)
    centre = ((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, rz * (1 - flat) - sink)
    radii = ((hi[0] - lo[0]) / 2 * .9, (hi[1] - lo[1]) / 2 * .9, rz)
    blob(fleaf, centre, radii, shade(lobe_colour(lobes), tone), rng, sides=7, rings=3, ragged=.14, flat=flat,
         light=(.38, 1.0) if open_base else (.62, 1.0))
    return fwood, fleaf

def _far_mix(a, b, t):
    return tuple(a[k] * (1 - t) + b[k] * t for k in range(3))

def _far_lobe_palette(tones, shift):
    # tones[0] is shade/underside, tones[1..4] the leaf-colour family,
    # tones[5] the sunlit tip; rotate the middle family per lobe.
    return [tones[0]] + [tones[1 + ((shift + k) % 4)] for k in range(4)] + [tones[5]]

def _far_leaf_clump(part, center, radii, palette, rng, sides=3, ragged=.38, flat=.05, phase=0.0, bias=0):
    """One small closed faceted leaf bunch for distance thickets:
    4*sides triangles, irregular rings/tips, explicit dark underside, mid
    leaf-family sides and sunlit top faces (never one flat-colour dome)."""
    cx, cy, cz = center; rx, ry, rz = radii
    o = len(part.v)
    part.v.append((cx + (rng.random() - .5) * rx * .12, cy + (rng.random() - .5) * ry * .12, cz - rz * (1 - flat)))
    for ring in (0, 1):
        phi = -math.pi / 2 + (ring + 1) * math.pi / 3
        for i in range(sides):
            t = i * math.tau / sides + ring * .58 + phase
            k = 1 + (rng.random() - .5) * 2 * ragged + (ragged * .55 if (i + ring) % 2 else 0)
            zk = (rng.random() - .5) * rz * ragged * .8
            part.v.append((cx + math.cos(t) * math.cos(phi) * rx * k,
                           cy + math.sin(t) * math.cos(phi) * ry * k,
                           cz + math.sin(phi) * rz * (1 - (flat if phi < 0 else 0)) + zk))
    last = len(part.v)
    part.v.append((cx + (rng.random() - .5) * rx * .24, cy + (rng.random() - .5) * ry * .24, cz + rz * (1 - flat * .4)))
    ra, rb = o + 1, o + 1 + sides
    n = len(palette)
    def tone(idx, t, jitter=.92):
        return shade(palette[idx % n], (.68 + .36 * t) * (jitter + rng.random() * .14))
    for i in range(sides):
        j = (i + 1) % sides
        part.face((o, ra + j, ra + i), tone(0, .08, .84))
        hfrac = .42 + .24 * (.5 + .5 * math.sin(i * 2.1 + phase + bias))
        part.face((ra + i, ra + j, rb + j, rb + i), tone(1 + ((i + bias) % 4), hfrac, .82))
        top_idx = 4 if (i + bias) % 3 else (3 + ((i + bias) % 2))
        part.face((rb + i, rb + j, last), tone(top_idx, .88, .86))

def _far_stem(part, a, b, r0, r1, color, sides=3):
    """Thin tapered branch prism for the far thickets; open at the ground
    and buried top inside its closed leaf lobe (6 triangles)."""
    a, b = Vector(a), Vector(b)
    axis = (b - a).normalized()
    ref = Vector((0, 0, 1)) if abs(axis.z) < .9 else Vector((1, 0, 0))
    u = axis.cross(ref).normalized(); w = axis.cross(u).normalized()
    o = len(part.v)
    for p, r in ((a, r0), (b, r1)):
        for i in range(sides):
            t = i * math.tau / sides
            part.v.append(tuple(p + (u * math.cos(t) + w * math.sin(t)) * r))
    for i in range(sides):
        j = (i + 1) % sides
        part.face((o + i, o + j, o + sides + j, o + sides + i), shade(color, .85 + .15 * (i % 2)))

def far_lobed_shrub(wood, leaf, nominal):
    """<=40-triangle distance sand-plum / shinnery thicket: two unequal
    offset overlapping closed faceted crowns (16 + 12 tris) carried on two
    thin tapered rooted stems (6 + 6 tris), with strongly related autumn leaf
    tones, a broken asymmetric silhouette and open understory. Exact previous
    reference AABB, ground contact and 40-triangle ceiling are kept."""
    _, reference = far_mound(Part(), leaf, nominal)
    lo = [min(v[k] for v in reference.v) for k in range(3)]
    hi = [max(v[k] for v in reference.v) for k in range(3)]
    rng = random.Random(int(round(nominal * 1000)) * 13 + 7)
    shinnery = nominal < 1.5
    if shinnery:
        tones = [linear(0x2c2718), linear(0x463a25), linear(0x5a482c),
                 linear(0x68412d), linear(0x7c6337), linear(0x9a7c42)]
        bark = linear(0x4a4036)
        # (cx, cy, cz, rx, ry, rz, sides, palette shift, face bias, phase, stem radius)
        crowns = [
            (0.06, 0.28, 0.72, .55, .62, .33, 4, 2, 1, .25, .036),
            (-0.30, -0.36, 0.55, .44, .48, .27, 3, 0, 2, 1.75, .032),
        ]
    else:
        tones = [linear(0x3e1a17), linear(0x7a3325), linear(0x9a4730),
                 linear(0xb46638), linear(0xcb8d48), linear(0xd8ae5c)]
        bark = linear(0x6e5947)
        crowns = [
            (-0.25, 0.34, 1.28, .76, .92, .58, 4, 2, 1, .35, .048),
            (0.62, -0.42, 0.86, .62, .68, .45, 3, 1, 2, 2.05, .044),
        ]
    parts = []
    stems = Part()
    for i, (cx, cy, cz, rx, ry, rz, sides, shift, bias, phase, r0) in enumerate(crowns):
        lobe = Part()
        _far_leaf_clump(lobe, (cx, cy, cz), (rx, ry, rz), _far_lobe_palette(tones, shift), rng,
                        sides=sides, ragged=.38, flat=.05, phase=phase, bias=bias)
        parts.append((lobe, f'foliage-lobe-{i + 1}'))
        ang = i * 2.39996 + .6
        root = (cx * .14 + math.cos(ang) * .10, cy * .14 + math.sin(ang) * .10, 0.0)
        tip = (cx * .96, cy * .96, cz - rz * .18)
        _far_stem(stems, root, tip, r0 * (.86 + .22 * rng.random()), r0 * .46, bark)
    parts.insert(0, (stems, 'wood'))
    allv = [v for part, _ in parts for v in part.v]
    fit = []
    for k in range(3):
        mn = min(v[k] for v in allv); mx = max(v[k] for v in allv)
        fit.append((lo[k], (hi[k] - lo[k]) / max(1e-9, mx - mn), mn))
    for part, _ in parts:
        part.v = [(fit[0][0] + (v[0] - fit[0][2]) * fit[0][1],
                   fit[1][0] + (v[1] - fit[1][2]) * fit[1][1],
                   fit[2][0] + (v[2] - fit[2][2]) * fit[2][1]) for v in part.v]
    return parts

def far_mesquite(wood, leaf, nominal):
    """Mesquite's distance version: one low dome over all its foliage, from
    the drooping skirt to the top, with two skirts breaking its outline and
    the trunks' feet beneath: a broad, low tree, never a lid on stalks."""
    fwood, fleaf = Part(), Part()
    rng = random.Random(7)
    lobes = leaf.lobes
    lo = [min(c[k] - r[k] for c, r, _ in lobes) for k in range(3)]
    hi = [max(c[k] + r[k] for c, r, _ in lobes) for k in range(3)]
    colour = shade(lobe_colour(lobes), .9)
    # The dome comes down nearly as low as the skirts: at a distance a
    # mesquite is a broad, low mass, its trunks only a dark foot beneath.
    bottom = lo[2] + (hi[2] - lo[2]) * .06
    blob(fleaf, ((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (bottom + hi[2]) / 2), ((hi[0] - lo[0]) / 2 * .82, (hi[1] - lo[1]) / 2 * .82, (hi[2] - bottom) / 2),
         colour, rng, sides=6, rings=3, ragged=.2, flat=.3, light=(.6, 1.0))
    for (c, r, col) in lobes[2:6:2]:
        blob(fleaf, c, (r[0] * .9, r[1] * .9, r[2] * .9), shade(col, .88), rng, sides=5, rings=3, ragged=.22, light=(.6, 1.0))
    for part in wood.limbs[:2]:
        a, b, r0, r1 = part
        stem(fwood, a, (a[0] + (b[0] - a[0]) * .6, a[1] + (b[1] - a[1]) * .6, a[2] + (b[2] - a[2]) * .6), r0, r1, wood.bark, 3)
    return fwood, fleaf

def far_tree(wood, leaf, nominal, limbs=2, masses=3, pick=None):
    """A Red Plains tree's distance version: its trunk and main limbs as
    prisms, and its biggest lobes (or the ones `pick` names) each as one
    ragged mass, so the crown keeps its own low, broad, uneven outline at a
    distance instead of becoming one ball on a pole."""
    fwood, fleaf = Part(), Part()
    rng = random.Random(7)
    lobes = [leaf.lobes[i] for i in pick if i < len(leaf.lobes)] if pick else \
        sorted(leaf.lobes, key=lambda l: -(l[1][0] * l[1][1] * l[1][2]))[:masses]
    for (c, r, colour) in lobes:
        blob(fleaf, c, (r[0] * .94, r[1] * .94, r[2] * .96), shade(colour, .92), rng, sides=5, rings=3, ragged=.22, light=(.68, 1.0))
    for part in wood.limbs[:limbs]:
        a, b, r0, r1 = part
        stem(fwood, a, b, r0, r1, wood.bark, 3)
    return fwood, fleaf

FAR = {
    # Sand-plum and shinnery far details are multi-lobe stemmed thicket
    # clusters emitted directly by far_lobed_shrub; sand-sage keeps its
    # frozen shared low mound.
    'sand-sage': lambda w, l, n: far_mound(w, l, n, open_base=True),
    'mesquite': far_mesquite,
    'hackberry': far_tree, 'elm': far_tree, 'cottonwood': far_tree,
}

DETAILS = ('high', 'lite', 'far')

MANIFEST_META = {
    'version': 1,
    'units': 'metres',
    'source': 'assets/source/woody-kit/woody-kit.blend',
    'generator': 'tools3d/assets/woody-kit/build.py',
}
MANIFEST_ORDER = {f'{name}-{detail}': index for index, (name, detail) in
                  enumerate((n, d) for n in SPECIES for d in DETAILS)}


def _far_lobes(lobes, palette):
    leaf = Part()
    leaf.lobes = [((x, y, z), (rx, ry, rz), palette[i % len(palette)]) for i, (x, y, z, rx, ry, rz) in enumerate(lobes)]
    return leaf


def _sand_plum_far_source(seed):
    """Frozen pre-spray lobe metadata so sand-plum-far stays byte-identical."""
    lobes = [(0, 0, 1.16, 1.04, .96, .56), (.06, .04, 1.46, .66, .6, .34),
             (.86, .18, .86, .68, .62, .46), (-.88, .24, .88, .68, .62, .46), (.14, -.88, .86, .66, .6, .46),
             (-.46, -.7, .92, .64, .58, .45), (.48, .76, .94, .64, .58, .45),
             (.72, -.54, 1.1, .56, .52, .38), (-.76, -.18, 1.12, .58, .52, .38)]
    palette = [linear(0xae6a42), linear(0xbe8444), linear(0x9a4c3e), linear(0xb6924a), linear(0xa66c3c)]
    return Part(), _far_lobes(lobes, palette)


def _shinnery_far_source(seed):
    """Frozen pre-spray lobe metadata so shinnery-far stays byte-identical."""
    rng = random.Random(seed)
    n = 4
    lower = []
    for i in range(n):
        a = i * 2.39996; r = .1 + (i / max(1, n - 1)) * .95
        lower.append((math.cos(a) * r, math.sin(a) * r, .4 + rng.random() * .14, .52 + rng.random() * .12, .46, .34 + rng.random() * .08))
    lobes = [(.05, .02, .74, .48, .44, .25)] + lower
    palette = [linear(0x66603a), linear(0x7c5e34), linear(0x6e663a), linear(0x86683a), linear(0x5c5836)]
    return Part(), _far_lobes(lobes, palette)


def _mesquite_far_source(seed):
    """Frozen canonical lite limbs and first eight lobe metadata for mesquite-far."""
    wood, _trunks, _branches = mesquite_wood('lite', random.Random(seed))
    lobes = [
        (0, .02, 2.55, 1.82, 1.62, 1.02), (.1, -.05, 3.03, 1.18, 1.08, .58),
        (1.5, .42, 2.22, 1.12, 1.02, .86), (-1.42, .52, 2.28, 1.12, 1.02, .84),
        (.38, -1.45, 2.12, 1.06, 1.02, .82), (-.5, -1.34, 2.24, 1.04, .98, .8),
        (1.32, -1.0, 1.98, .92, .88, .68), (-1.24, -1.06, 2.02, .92, .88, .68),
    ]
    palette = [linear(0x87906b), linear(0x99a07b), linear(0xa5a47d), linear(0x7b8564)]
    return wood, _far_lobes(lobes, palette)


FAR_SOURCES = {
    'sand-plum': _sand_plum_far_source,
    'shinnery': _shinnery_far_source,
    'mesquite': _mesquite_far_source,
}


def species_parts(name, detail):
    """Export-order parts for one species/detail: wood, foliage then cores."""
    make, nominal = SPECIES[name]
    seed = sum(ord(ch) for ch in name) * 31
    if detail == 'far':
        if name in FAR_SOURCES:
            source_wood, source_leaf = FAR_SOURCES[name](seed)
            if name in ('sand-plum', 'shinnery'):
                return far_lobed_shrub(source_wood, source_leaf, nominal)
            wood, leaf = FAR[name](source_wood, source_leaf, nominal)
        else:
            wood, leaf = FAR.get(name, far_version)(*make('lite', random.Random(seed)), nominal)
    else:
        wood, leaf = make(detail, random.Random(seed))
    parts = [(wood, 'wood'), (leaf, 'foliage-core' if detail == 'far' and name in FAR else 'foliage')]
    if leaf.cores:
        parts.append((leaf.cores, 'foliage-core'))
    return parts


def merge_manifest(existing, records):
    """Deterministic manifest: canonical species/detail order first, unknown
    sibling records kept after it in id order. Partial exports never drop or
    rewrite sibling records."""
    by_id = {asset['id']: asset for asset in (existing or {}).get('assets', [])}
    by_id.update({asset['id']: asset for asset in records})
    assets = [by_id.pop(asset_id) for asset_id in MANIFEST_ORDER if asset_id in by_id]
    assets.extend(by_id[asset_id] for asset_id in sorted(by_id))
    return {**MANIFEST_META, 'assets': assets}
