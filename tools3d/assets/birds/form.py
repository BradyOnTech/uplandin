"""The bird's form as a distance field, and the grids drawn over it."""
import numpy as np

F = np.float32
A = lambda *v: np.array(v, dtype=F)


def step(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)


def mix(a, b, t): return a + (b - a) * t


def unit(v):
    v = np.asarray(v, F); return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def smin(a, b, k):
    h = np.clip(.5 + .5 * (b - a) / k, 0, 1); return b + (a - b) * h - k * h * (1 - h)


def smax(a, b, k): return -smin(-a, -b, k)


def spline(z, keys, values):
    """Smooth interpolation through keyed values, never overshooting them."""
    k = np.array(keys, np.float64); v = np.array(values, np.float64); d = np.diff(v) / np.diff(k)
    total = d[:-1] + d[1:]; inner = np.where(d[:-1] * d[1:] > 0, 2 * d[:-1] * d[1:] / np.where(np.abs(total) < 1e-12, 1, total), 0)
    m = np.concatenate([[d[0]], inner, [d[-1]]]); z = np.clip(z, k[0], k[-1]); i = np.clip(np.searchsorted(k, z) - 1, 0, len(k) - 2); h = (k[1:] - k[:-1])[i]; t = (z - k[i]) / h
    return ((2 * t ** 3 - 3 * t ** 2 + 1) * v[i] + (t ** 3 - 2 * t ** 2 + t) * h * m[i] + (-2 * t ** 3 + 3 * t ** 2) * v[i + 1] + (t ** 3 - t ** 2) * h * m[i + 1]).astype(F)


def lump(P, c, r, tilt=0.):
    """An ellipsoid on both sides of the bird; `tilt` turns it about X."""
    q = np.stack([np.abs(P[..., 0]) - c[0], P[..., 1] - c[1], P[..., 2] - c[2]], -1)
    if tilt: s, k = np.sin(tilt), np.cos(tilt); q = np.stack([q[..., 0], q[..., 1] * k + q[..., 2] * s, q[..., 2] * k - q[..., 1] * s], -1)
    k0 = np.linalg.norm(q / A(*r), axis=-1); k1 = np.linalg.norm(q / A(*r) ** 2, axis=-1); return k0 * (k0 - 1) / np.maximum(k1, 1e-6)


def outline(x, y, loop):
    """Signed distance in the plane to a closed outline, negative inside."""
    loop = np.array(loop, F); q = np.stack([x, y], -1); best = np.full(x.shape, 1e3, F); inside = np.zeros(x.shape, bool)
    for a, b in zip(loop, np.roll(loop, -1, 0)):
        e = b - a; w = q - a; t = np.clip(w @ e / max(float(e @ e), 1e-12), 0, 1); d = w - t[..., None] * e; best = np.minimum(best, (d * d).sum(-1))
        c = (a[1] > q[..., 1]) != (b[1] > q[..., 1]); inside ^= c & (q[..., 0] < e[0] * (q[..., 1] - a[1]) / (e[1] if e[1] else 1e-9) + a[0])
    return np.where(inside, -1, 1) * np.sqrt(best)


def round_loop(points, fine=6):
    """A closed outline softened through its points."""
    p = np.array(points, np.float64); n = len(p); out = []
    for i in range(n):
        a, b, c, d = p[i - 1], p[i], p[(i + 1) % n], p[(i + 2) % n]
        for t in np.arange(fine) / fine: out.append(.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3))
    return np.array(out, F)


def cubic(grid, x, y, wrap):
    """Catmull-Rom look-up in a (rows, cols, k) grid at row x and column y; `wrap` closes the columns."""
    rows, cols = grid.shape[:2]; i = np.clip(np.floor(x).astype(int), 0, rows - 2); j = np.floor(y).astype(int); f, g = (x - i).astype(F), (y - j).astype(F)
    w = lambda t: (-.5 * t + t * t - .5 * t ** 3, 1 - 2.5 * t * t + 1.5 * t ** 3, .5 * t + 2 * t * t - 1.5 * t ** 3, -.5 * t * t + .5 * t ** 3); a, b = w(f), w(g); out = 0
    for m in range(4):
        r = np.clip(i + m - 1, 0, rows - 1)
        for n in range(4):
            c = (j + n - 1) % cols if wrap else np.clip(j + n - 1, 0, cols - 1); out = out + grid[r, c] * (a[m] * b[n])[..., None]
    return out


class Skin:
    """The body as a surface over (s, t): s from rump (0) to face (1), t round it from the belly (0), over the back (.5), to the belly again."""

    def __init__(self, bird, rows=300, cols=160):
        self.bird = bird; self.rows, self.cols = rows, cols; s = np.linspace(0, 1, rows + 1); z = bird.along(s); y = bird.middle(z); a = np.arange(cols) / cols * 2 * np.pi - np.pi / 2
        Z, T = np.meshgrid(z, a, indexing='ij'); Y = np.repeat(y[:, None], cols, 1); dx, dy = -np.cos(T), np.sin(T); inside = np.zeros(Z.shape, F); out = np.full(Z.shape, .075, F)
        at = lambda r: np.stack([dx * r, Y + dy * r, Z], -1).astype(F)
        # In from outside to the first of the bird, then close in on it.
        reach = np.linspace(.075, 0, 90, dtype=F); hit = np.zeros(Z.shape, bool)
        for a_, b_ in zip(reach[:-1], reach[1:]):
            d = bird.field(at(np.full(Z.shape, b_, F))) < 0; new = d & ~hit; out[new] = a_; inside[new] = b_; hit |= d
        for _ in range(14): m = (inside + out) / 2; d = bird.field(at(m)) < 0; inside = np.where(d, m, inside); out = np.where(d, out, m)
        r = np.where(hit, (inside + out) / 2, 0); r[0] = r[-1] = 0; self.grid = at(r)
        # The cross-section at any place along it, for the folded wing to lie on.
        self.z = z; side = np.abs(self.grid[..., 0]); self.wide = side.max(1); self.level = self.grid[np.arange(rows + 1), side[:, :cols // 2].argmax(1), 1]; self.top = self.grid[..., 1].max(1); self.bottom = self.grid[..., 1].min(1)

    def at(self, s, t): return cubic(self.grid, np.clip(s, 0, 1) * self.rows, (t % 1) * self.cols, True).astype(F)

    def frame(self, s, t):
        """Where a point is, the way along the bird, the way round it, and outward."""
        s = np.asarray(s, F); t = np.asarray(t, F); e = .004; p = self.at(s, t); a = unit(self.at(np.minimum(s + e, 1), t) - self.at(np.maximum(s - e, 0), t)); b = unit(self.at(s, t + e) - self.at(s, t - e)); n = unit(np.cross(a, b)); return p, a, b, n

    def section(self, z): return [np.interp(z, self.z, v) for v in (self.wide, self.level, self.top, self.bottom)]


class Mesh:
    """One topology in several poses, with its place on the atlas."""

    def __init__(self, names=()): self.names = tuple(names); self.poses = [np.zeros((0, 3), F) for _ in range(1 + len(self.names))]; self.uv = np.zeros((0, 2), F); self.shade = np.zeros((0, 3), F); self.index = np.zeros((0, 3), np.int64); self.weld = []; self.lit = []

    @property
    def count(self): return len(self.uv)

    def add(self, poses, uv, index, shade=1.):
        """Vertices in every pose (or one for all of them), and their triangles."""
        base = self.count; poses = [np.asarray(p, F).reshape(-1, 3) for p in (poses if isinstance(poses, list) else [poses])]; n = len(poses[0])
        for k in range(len(self.poses)): self.poses[k] = np.concatenate([self.poses[k], poses[k] if k < len(poses) else poses[0]])
        shade = np.asarray(shade, F); shade = shade.reshape(-1, 1) if shade.ndim == 1 and len(shade) == n else shade
        self.uv = np.concatenate([self.uv, np.asarray(uv, F).reshape(-1, 2)]); self.shade = np.concatenate([self.shade, np.broadcast_to(shade, (n, 3)).astype(F)]); self.index = np.concatenate([self.index, np.asarray(index).reshape(-1, 3) + base]); return base

    def grid(self, poses, uv, shade=1., flip=False, closed=False):
        """A (rows, cols) sheet of points; `closed` joins its first and last columns for shading."""
        poses = poses if isinstance(poses, list) else [poses]; rows, cols = poses[0].shape[:2]; k = np.arange(rows * cols).reshape(rows, cols); a, b, c, d = k[:-1, :-1].ravel(), k[:-1, 1:].ravel(), k[1:, :-1].ravel(), k[1:, 1:].ravel()
        index = np.concatenate([np.stack([a, c, b], 1), np.stack([b, c, d], 1)]) if not flip else np.concatenate([np.stack([a, b, c], 1), np.stack([b, d, c], 1)])
        p = poses[0].reshape(-1, 3); area = np.linalg.norm(np.cross(p[index[:, 1]] - p[index[:, 0]], p[index[:, 2]] - p[index[:, 0]]), axis=1); index = index[area > 1e-13]
        base = self.add([q.reshape(-1, 3) for q in poses], uv, index, shade.reshape(rows * cols, -1) if isinstance(shade, np.ndarray) and shade.ndim >= 2 else shade)
        if closed: self.weld += [(base + int(x), base + int(y)) for x, y in zip(k[:, 0], k[:, -1])]
        return base

    def normals(self, pose):
        p = self.poses[pose]; f = np.cross(p[self.index[:, 1]] - p[self.index[:, 0]], p[self.index[:, 2]] - p[self.index[:, 0]]); n = np.zeros_like(p); [np.add.at(n, self.index[:, k], f) for k in range(3)]
        # Points in one place on a closed skin share a normal.
        for i, j in self.weld: n[i] = n[j] = n[i] + n[j]
        bad = np.linalg.norm(n, axis=1) < 1e-14; n[bad] = A(0, 1, 0); n = unit(n)
        # A loose feather is lit as the coat it lies on, or it shows as a dark scrap on the shaded side.
        for base, count, normal in self.lit:
            at = slice(base, base + count)
            if np.abs(p[at] - self.poses[0][at]).max() < 1e-6: n[at] = normal
        return n


def polar(centre, across, up, out, radius, rings, around, arc):
    """A dome of points about `out`: an eye."""
    t = np.linspace(0, arc, rings + 1)[:, None, None]; a = np.linspace(0, 2 * np.pi, around + 1)[None, :, None]; d = np.cos(t) * out + np.sin(t) * (np.cos(a) * across + np.sin(a) * up); return centre + d * radius, np.concatenate([np.broadcast_to(np.sin(t) * np.cos(a), d.shape[:2] + (1,)), np.broadcast_to(np.sin(t) * np.sin(a), d.shape[:2] + (1,))], -1)
