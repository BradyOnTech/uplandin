"""Feathers, laid one at a time straight onto the atlas.

A Sheet is one cell of the atlas together with where each of its pixels is in
metres. Feathers go down tail first, so each lies over the one behind it, and
each leaves its colour, its height and its gloss. The relief is then read off
the heights, so every overlap catches the light the way a real edge would.
"""
import numpy as np
from form import A, F, mix, step, unit

ink = lambda h: A((h >> 16 & 255) / 255, (h >> 8 & 255) / 255, (h & 255) / 255)
band = lambda v, at, half, soft: 1 - step(half, half + soft, np.abs(v - at))


def hash1(*v):
    x = np.sin(sum(np.asarray(a, np.float64) * k for a, k in zip(v, (127.1, 311.7, 74.7)))) * 43758.5453; return (x - np.floor(x)).astype(F)


def noise(x, seed=0.):
    """Smooth 1D value noise."""
    i = np.floor(x); f = (x - i).astype(F); f = f * f * (3 - 2 * f); return hash1(i, seed) * (1 - f) + hash1(i + 1, seed) * f


def noise2(x, y, seed=0.):
    i, j = np.floor(x), np.floor(y); f, g = (x - i).astype(F), (y - j).astype(F); f = f * f * (3 - 2 * f); g = g * g * (3 - 2 * g)
    return mix(mix(hash1(i, j, seed), hash1(i + 1, j, seed), f), mix(hash1(i, j + 1, seed), hash1(i + 1, j + 1, seed), f), g)


def tint(c, k, t):
    """Lay a colour over another where t is 1."""
    return c + (k - c) * np.asarray(t, F)[..., None]


def blur(a, r, wrap):
    """A box blur, twice, so it falls off softly."""
    for axis in (0, 1):
        for _ in range(2):
            pad = [(0, 0), (0, 0)]; pad[axis] = (r + 1, r); b = np.pad(a, pad, mode='wrap' if axis == 0 and wrap else 'edge'); c = np.cumsum(b, axis=axis, dtype=np.float64); n = 2 * r + 1
            a = ((c[n:] - c[:-n]) if axis == 0 else (c[:, n:] - c[:, :-n])).astype(F) / n
    return a


class Vane:
    """What a colourist is told about the piece of feather it is painting."""

    def __init__(self, **k): self.__dict__.update(k)


class Sheet:
    """A cell (x, y, w, h) of the atlas. P is each pixel's place, (h, w, 3); `wrap` closes it top to bottom."""

    def __init__(self, cell, P, wrap=False, base=(.3, .25, .2), barbs=1.):
        self.barbs = barbs; self.cell = cell; x, y, w, h = cell; self.P = P.astype(F); self.wrap = wrap; self.colour = np.tile(A(*base), (h, w, 1)); self.height = np.zeros((h, w), F); self.gloss = np.full((h, w), .16, F); self.laid = 0
        ahead = np.roll(P, -1, 0) - P if wrap else np.gradient(P, axis=0); self.dy = np.maximum(np.linalg.norm(ahead, axis=-1), 1e-6).astype(F); self.dx = np.maximum(np.linalg.norm(np.gradient(P, axis=1), axis=-1), 1e-6).astype(F)
        if not wrap: self.dy = np.maximum(self.dy, 1e-6)

    def lay(self, row, col, dir, across, long, wide, painter, thick=.055, hairy=0., seed=0., tip=2.2, facts=None):
        """One feather, its root at a pixel, pointing `dir` along the surface."""
        h, w = self.height.shape; r0, c0 = int(row) % h if self.wrap else int(np.clip(row, 0, h - 1)), int(np.clip(col, 0, w - 1)); reach = long * 1.12 + wide
        ry = int(min(h // 2 - 1, reach / self.dy[r0, c0] + 2)); rx = int(min(w, reach / self.dx[r0, c0] + 2)); rows = np.arange(r0 - ry, r0 + ry + 1); rows = rows % h if self.wrap else rows[(rows >= 0) & (rows < h)]; cols = np.arange(max(0, c0 - rx), min(w, c0 + rx + 1)); at = np.ix_(rows, cols)
        d = self.P[at] - self.P[r0, c0]; far = (d * d).sum(-1) < (long * 1.2) ** 2 + wide ** 2; a = d @ dir; b = d @ across; v = a / long; u = b / wide
        # Barbs leave the shaft at a slant and end where they please.
        barb = (a - np.abs(b) * .85) / .00062; strand = noise(barb + np.sign(b) * 37, seed); fray = hairy * (noise(barb * .55 + np.sign(b) * 11, seed + 5) - .35)
        e = (np.abs(u) ** 2.4 + np.clip((v - .42) / .58, 0, 2) ** tip) ** (1 / 2.3) + fray * step(.3, 1, np.clip(v, 0, 1)); inside = far & (e < 1) & (v > -.12)
        if not inside.any(): return
        q = Vane(u=u[inside], v=np.clip(v[inside], 0, 1), e=np.clip(e[inside], 0, 1), strand=strand[inside], P=self.P[at][inside], h=float(hash1(seed, 1.7)), h2=float(hash1(seed, 9.1)), long=long, **(facts or {}))
        colour, gloss = painter(q); lift = long * thick; shaft = np.exp(-(q.u * wide / .00032) ** 2) * (1 - .7 * q.v)
        high = lift * (.30 + .70 * step(0, .9, q.v)) * (1 - .30 * q.u ** 2) - lift * .22 * step(.86, 1, q.e) + (q.strand - .5) * .000085 * self.barbs + shaft * .00016
        R, C = np.meshgrid(rows, cols, indexing='ij'); R, C = R[inside], C[inside]; self.colour[R, C] = colour * (1 - .10 * self.barbs + .20 * self.barbs * q.strand)[:, None] * (.93 + .14 * q.h2); self.height[R, C] = high; self.gloss[R, C] = gloss; self.laid += 1

    def finish(self, strength=1.25, crease=1., reach=(3, 9)):
        """Colour with its creases, and the relief: normal x, y and gloss."""
        H = self.height; w = self.wrap; gx = np.gradient(H, axis=1) / self.dx; gy = (np.roll(H, -1, 0) - np.roll(H, 1, 0)) / 2 / self.dy if w else np.gradient(H, axis=0) / self.dy
        n = unit(np.stack([-gx * strength, -gy * strength, np.ones_like(H)], -1)); deep = sum(np.clip((blur(H, r, w) - H) / k, 0, 1) for r, k in zip(reach, (.00045, .0008))) / 2
        colour = np.clip(self.colour * (1.06 - crease * .54 * deep)[..., None], 0, 1); return colour, np.stack([n[..., 0] * .5 + .5, n[..., 1] * .5 + .5, np.clip(self.gloss, .1, 1)], -1)


class Atlas:
    def __init__(self, size): self.size = size; self.colour = np.full((size, size, 3), .35, F); self.relief = np.tile(A(.5, .5, .2), (size, size, 1))

    def put(self, sheet, **how): self.set(sheet.cell, *sheet.finish(**how))

    def set(self, cell, colour, relief):
        x, y, w, h = cell; self.colour[y:y + h, x:x + w] = colour; self.relief[y:y + h, x:x + w] = relief

    def uv(self, cell, a, b, inset=2.):
        """Atlas coordinates for a place in a cell, kept off its neighbours."""
        x, y, w, h = cell; a, b = np.broadcast_arrays(np.asarray(a, F), np.asarray(b, F)); return np.stack([(x + np.clip(a * w, inset, w - inset)) / self.size, (y + np.clip(b * h, inset, h - inset)) / self.size], -1)


def flat(cell, long, wide):
    """A cell as a flat piece of so many metres."""
    x, y, w, h = cell; X, Y = np.meshgrid((np.arange(w) + .5) / w * long, (np.arange(h) + .5) / h * wide); return np.stack([X, Y, np.zeros_like(X)], -1).astype(F)


def quill(cell, long, half, painter, seed=0., slant=.75, worn=.35):
    """One flight or tail feather, laid out straight: quill at the left, its two webs above and below."""
    x, y, w, h = cell; v = np.tile((np.arange(w) + .5) / w, (h, 1)).astype(F); u = np.repeat(((np.arange(h) + .5) / h * 2 - 1)[:, None], w, 1).astype(F); a, b = v * long, u * half; barb = (a - np.abs(b) * slant) / .0006
    strand = noise(barb + np.sign(u) * 41, seed) * .6 + noise(barb * .23 + np.sign(u) * 13, seed + 3) * .4
    # A few places where the web has parted and not zipped up again.
    part = np.clip(noise(barb * .085 + np.sign(u) * 7, seed + 8) - (1 - worn * .22), 0, 1) / .08 * step(.25, .9, np.abs(u)); part = np.clip(part, 0, 1)
    q = Vane(u=u, v=v, a=a, b=b, strand=strand, h=float(hash1(seed, 2.2)), e=np.abs(u)); colour, gloss = painter(q); shaft = np.exp(-(b / (.00055 * (1.15 - .85 * v))) ** 2)
    colour = tint(colour * (.86 + .28 * strand)[..., None] * (1 - .55 * part)[..., None], ink(0xb9a582) * (.9 - .45 * v)[..., None], shaft * .75); H = shaft * .0005 * (1.1 - v) + (strand - .5) * .00012 - part * .0003 - .0012 * np.abs(u) ** 2.5
    dx, dy = long / w, 2 * half / h; n = unit(np.stack([-np.gradient(H, axis=1) / dx, -np.gradient(H, axis=0) / dy, np.ones_like(H)], -1)); return np.clip(colour, 0, 1), np.stack([n[..., 0] * .5 + .5, n[..., 1] * .5 + .5, np.broadcast_to(np.asarray(gloss, F), H.shape)], -1)


def loose(cell, long, wide, painter, seed=0., hairy=.5, barbs=1.):
    """A single contour feather standing free of the coat, cut to its own ragged edge."""
    x, y, w, h = cell; v = np.tile((np.arange(w) + .5) / w, (h, 1)).astype(F); u = np.repeat(((np.arange(h) + .5) / h * 2 - 1)[:, None], w, 1).astype(F); a, b = v * long, u * wide; barb = (a - np.abs(b) * 1.1) / .0007; strand = noise(barb + np.sign(u) * 41, seed)
    fray = hairy * (noise(barb * .5 + np.sign(u) * 11, seed + 5) - .2); e = (np.abs(u * 1.06) ** 2.2 + np.clip((v * 1.04 - .35) / .65, 0, 2) ** 2) ** (1 / 2.1) + fray * step(.25, 1, v)
    q = Vane(u=u, v=v, e=np.clip(e, 0, 1), strand=strand, h=float(hash1(seed, 1.1)), h2=.5, long=long, P=None); colour, gloss = painter(q); colour = colour * (1 - .16 * barbs + .32 * barbs * strand)[..., None]; H = (strand - .5) * .00012 * barbs + np.exp(-(b / .0003) ** 2) * .00025 * (1 - v)
    n = unit(np.stack([-np.gradient(H, axis=1) / (long / w), -np.gradient(H, axis=0) / (2 * wide / h), np.ones_like(H)], -1)); cut = e > 1; return np.clip(colour, 0, 1), np.stack([n[..., 0] * .5 + .5, n[..., 1] * .5 + .5, np.where(cut, 0, np.clip(gloss, .14, 1))], -1)
