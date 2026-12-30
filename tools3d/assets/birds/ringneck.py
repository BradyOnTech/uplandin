"""The ring-necked pheasant, cock: and the frame his hen is built on (ringneck_hen.py)."""
import numpy as np
from form import A, F, Mesh, Skin, lump, mix, outline, polar, round_loop, smin, spline, step, unit
from plumage import Atlas, Sheet, Vane, band, flat, ink, loose, noise, noise2, quill, tint
import wings

SIZE = 2048
CELLS = {
    'body': (0, 0, 2048, 1024), 'tail0': (0, 1024, 2048, 112), 'tail1': (0, 1136, 2048, 104), 'tail2': (0, 1240, 1024, 104), 'tertial': (1024, 1240, 1024, 104),
    'primary0': (0, 1344, 1024, 104), 'primary1': (1024, 1344, 1024, 104), 'secondary0': (0, 1448, 1024, 104), 'secondary1': (1024, 1448, 1024, 104),
    'covert': (0, 1552, 1024, 272), 'under': (1024, 1552, 1024, 104), 'lining': (1024, 1656, 704, 168), 'greater': (1728, 1656, 320, 84), 'guard': (1728, 1740, 320, 84),
    'mantle': (0, 1824, 224, 128), 'flank': (224, 1824, 224, 128), 'breast': (448, 1824, 224, 128), 'rump': (672, 1824, 256, 128), 'rust': (928, 1824, 256, 128),
    'dark': (1184, 1824, 224, 128), 'tuft': (1408, 1824, 256, 128), 'thigh': (1664, 1824, 384, 128),
    'bill': (0, 1952, 256, 96), 'shank': (256, 1952, 384, 96), 'toe': (640, 1952, 256, 96), 'eye': (896, 1952, 96, 96), 'vent': (992, 1952, 224, 96),
}
BLACK, CREAM, WHITE = ink(0x17120f), ink(0xe9d9a6), ink(0xf1ece0)
GREEN, TEAL, BLUE, VIOLET, BRONZE = ink(0x146246), ink(0x146a72), ink(0x20487c), ink(0x443278), ink(0x5d5a33)
COPPER, MAROON, PLUM, GOLD, ORANGE = ink(0xc25426), ink(0x843322), ink(0x2e1636), ink(0xcf8f3c), ink(0xb9641f)
MANTLE, SAGE, POWDER, RUST, SOOT = ink(0x55241a), ink(0x99925f), ink(0x8fa39a), ink(0xa04c20), ink(0x503627)
# The bare red skin, seen from the side (z, y): round the eye, a short horn behind it, and a lobe hung below the bill.
WATTLE = round_loop([(.1535, .0540), (.1485, .0582), (.1405, .0596), (.1335, .0586), (.1275, .0560), (.1318, .0508), (.1338, .0452), (.1346, .0390), (.1375, .0325), (.1428, .0298), (.1482, .0322), (.1503, .0385), (.1515, .0432), (.1538, .0478)])
EYE = A(.1428, .0530)
KEYS = (-.116, -.106, -.090, -.062, -.030, .000, .026, .046, .062, .078, .094, .110)


def full(c, like): return np.tile(np.asarray(c, F), like.shape + (1,)).astype(F)


class Bird:
    SPAN, CHORD, SECONDARY, SHOULDER, SPUR = .236, 1.14, .088, (.0339, .0168, .03696), True
    TAIL = dict(long=(.345, .318, .270, .216, .168, .130, .102, .082, .068), wide=.0112, gap=.0024, closed=.020, open=.098, roof=.75, bow=.045)
    # The whole bird beside the cock's size; the measurements here are all taken at his.
    SCALE = 1.
    NECK = [(.078, .0262, .0205), (.092, .0335, .0165), (.106, .0397, .0144), (.120, .0446, .0142), (.131, .0476, .0152)]
    # Bill (length, thickness), and the colours of the face under its feathers, the thigh, the bill, the scales and the eye.
    # How proud the feathers of the neck and of the body stand, and how ragged the neck's are.
    PROUD, DOWNY = (.040, .050), 0.
    # How plainly the barbs of each feather show.
    BARBS = 1.
    # The feathers that stand free: where on the coat each takes its colours from (z, up), and how ragged it is.
    LOOSE = (('mantle', 0., .7, 61, .25), ('flank', -.01, -.1, 62, .30), ('breast', .035, -.3, 63, .2), ('rump', -.075, .85, 64, .75), ('rust', -.080, .30, 65, .9), ('dark', -.02, -.95, 66, .6))
    LOOSE_H = {}
    # What shows wherever two feathers do not quite meet.
    BASE = (.12, .09, .07)
    BEAK, FACE, THIGH = (1., 1.), GREEN * .7, (ink(0x7d5230), SOOT, ink(0xa9793f))
    HORN = dict(bill=(0xb5ab8c, 0x7f7a66, 0xddd3b4), shank=(0x8c8272, 0x6f675c), toe=(0x8a8070, 0x6c6458), iris=(0xb8792c, 0xdcae5a, 0x6a3512))

    # --- the form
    # Where along the bird the feathers start and stop, where the bare face begins, and where the neck's own feathers do.
    COAT, EYE = (-.110, .1602, .140, .150, .0845), EYE
    # Rings and points round them, near and on a phone.
    MESH = dict(high=(78, 40), lite=(34, 18))
    # Rows of feathers an even way apart over a steep breast; and a hanging wing kept off the body it hangs from.
    EVEN, HUG = False, False
    # The eye's size against the pheasant's.
    ORB = 1.
    # How the folded wing sits on the flank: its height drawn in by so much, and lifted by so much.
    FOLD = (1., 0.)
    # Whose colour the eyelids wear, as a place on the coat; and the legs beside the cock's.
    LID, LEG = (.905, .335), 1.
    # Which feathers stand free: z from and to, up from and to, how many of them, their cell, how much longer and how far off the coat.
    STRAY = (
        (-.092, -.066, .55, 2, .55, 'rump', 1.55, .13), (-.092, -.052, -.15, .62, .75, 'rust', 1.75, .17), (-.092, -.060, -2, -.15, .60, 'vent', 1.45, .14),
        (-.052, -.012, -.50, -.10, .30, 'flank', 1.25, .12), (-.012, .030, .45, .85, .38, 'mantle', 1.25, .12),
        # Breast, flank and back feathers lie over the front and foot of the folded wing.
        (.030, .044, .30, .80, .55, 'mantle', 1.35, .16), (.034, .058, -.55, .30, .60, 'breast', 1.22, .13), (-.012, .034, -.62, -.25, .50, 'flank', 1.25, .18))
    # The tail's coverts above and below: half width, height, half depth and place of their roots; then their length, how much shorter the outer ones are, and width.
    COVERTS = ((.0165, .006, .0125, -.084), (.0120, .008, .0095, -.074), (.052, .014, .0088))

    def along(self, s): return spline(s, (0, .10, .30, .50, .60, .80, 1), (-.112, -.090, -.030, .040, .076, .122, .1605))

    def middle(self, z): return spline(np.asarray(z).ravel(), (-.112, -.07, 0, .035, .060, .085, .110, .130, .1605), (.006, .003, .000, .003, .013, .0275, .0400, .0462, .0468)).reshape(np.shape(z))

    def field(self, P):
        x, y, z = np.abs(P[..., 0]), P[..., 1], P[..., 2]; run = lambda *v: spline(z.ravel(), KEYS, v).reshape(z.shape)
        # The trunk: deep and keeled in front, drawn up fine behind.
        w = run(.0010, .0105, .0215, .0345, .0418, .0432, .0405, .0345, .0275, .0212, .0166, .0142)
        u = run(.0010, .0095, .0185, .0290, .0355, .0375, .0355, .0310, .0260, .0212, .0170, .0146)
        d = run(.0010, .0110, .0225, .0350, .0430, .0465, .0465, .0445, .0415, .0350, .0232, .0148)
        h = y - self.middle(z); reach = np.where(h > 0, u, d); trunk = (np.sqrt((x / w) ** 2 + (h / reach) ** 2) - 1) * np.minimum(w, reach); trunk = np.where(z > .110, np.maximum(trunk, z - .110), trunk)
        trunk = smin(trunk, lump(P, (.016, -.013, .022), (.0245, .0265, .050), .30), .016)      # breast muscle, either side of the keel
        trunk = smin(trunk, lump(P, (.031, .012, .034), (.0105, .0130, .022)), .009)            # shoulders
        trunk = smin(trunk, lump(P, (.021, -.016, -.026), (.0165, .0190, .038), -.38), .016)    # thighs
        trunk = smin(trunk, lump(P, (0, .012, -.066), (.0215, .0170, .034)), .012)              # rump
        neck = np.full(z.shape, 1e3, F); path = self.NECK
        for (z0, y0, r0), (z1, y1, r1) in zip(path, path[1:]):
            bz, by = z1 - z0, y1 - y0; t = np.clip(((z - z0) * bz + (y - y0) * by) / (bz * bz + by * by), 0, 1)
            neck = np.minimum(neck, np.sqrt((x * 1.04) ** 2 + (y - y0 - by * t) ** 2 + (z - z0 - bz * t) ** 2) - (r0 + (r1 - r0) * t))
        return smin(smin(trunk, neck, .012), self.skull(P), .007)

    def skull(self, P):
        head = lump(P, (0, .0505, .1385), (.0150, .0128, .0185), .06); head = smin(head, lump(P, (0, .0490, .1500), (.0088, .0082, .0135), .16), .006)
        head = smin(head, lump(P, (.0058, .0600, .1385), (.0048, .0030, .0120), .05), .0035)    # brows either side of a flat crown
        cheek = lump(P, (.0098, .0475, .1405), (.0050, .0088, .0098)); lobe = lump(P, (.0112, .0392, .1435), (.0034, .0098, .0078), .10); head = smin(smin(head, cheek, .004), lobe, .0024)
        return -smin(-head, lump(P, (.0172, EYE[1], EYE[0]), (.0030, .0036, .0042)), .0018)     # the eye's socket

    def __init__(self):
        self.skin = Skin(self); self.atlas = Atlas(SIZE); self.laid = 0
        # The eye sits where its sight line leaves the head.
        x = np.linspace(.03, .004, 900, dtype=F); p = np.stack([x, np.full(900, self.EYE[1], F), np.full(900, self.EYE[0], F)], 1); self.eye = p[int(np.argmax(self.field(p) < 0))]

    def uv(self, cell, a, b): return self.atlas.uv(CELLS[cell], a, b)

    # --- the coat
    def size(self, z, up):
        """How long a feather grows at a place."""
        long = float(spline(np.array([z]), (-.112, -.07, -.03, .02, .05, .075, .09, .115, .135, .16), (.022, .0225, .0185, .0142, .0118, .0100, .0092, .0070, .0044, .0032))[0]); return long * (1 + .16 * float(step(-.1, -.7, up)) if z < .05 else 1)

    def contour(self, q):
        """A body feather's colours, by where on the bird it grows."""
        z, up, h, e, u, v = q.z, q.up, q.h, q.e, q.u, q.v; n = len(u); au = np.abs(u); on = lambda k: np.full(n, float(k), F); of = lambda c: np.tile(c, (n, 1)).astype(F); jag = (h - .5) * .0035
        if z + jag > .0845:
            # The neck and head: green black, blue where it nears the ring, bronze on the crown.
            crown = float(step(.62, .86, up) * step(.112, .128, z)); throat = float(step(-.35, -.75, up) * step(.105, .125, z))
            c = tint(of(mix(GREEN, TEAL, h * .7)), BLUE, on((.25 + .6 * step(.112, .090, z)) * (.55 + .45 * q.h2))); c = tint(c, VIOLET, on(step(.106, .088, z) * .55 * h)); c = tint(c, BRONZE, on(crown * .85))
            c = tint(c, WHITE, on(band(up, .66, .06, .07) * step(.126, .136, z) * .30)); c = tint(c, BLACK, step(.55, .0, v) * .55 + step(.86, 1, e) * .25); return tint(c, BLACK, on(throat * .6)), on(.97 - .35 * crown)
        if z + jag > .0745 + .0042 * float(step(-.45, -.95, up)): return tint(of(WHITE), CREAM, step(.5, 0, v) * .35 + h * .12), on(.22)
        front = float(step(.012, .034, z + jag)); back = float(step(.12, .36, up + (h - .5) * .16)); belly = float(step(-.60, -.86, up + (h - .5) * .12) * step(.040, .006, z))
        if back > .5:
            if z > .040:
                # Between the shoulders and the ring: burnt gold, every feather edged black.
                c = tint(of(mix(GOLD, ORANGE, h * .8)), MAROON, step(.45, .1, v) * .6); c = tint(c, BLACK, step(.80, .90, e) * .92); return tint(c, BLACK, np.exp(-(u / .16) ** 2) * step(.55, .85, v) * .8), on(.34)
            if z > -.040:
                # The mantle: dark chestnut, a cream horseshoe, a rufous hem.
                c = tint(of(mix(MANTLE, MAROON, h * .5)), CREAM, band(e, .60, .062, .055) * step(.28, .42, v) * (1 - .5 * np.exp(-(u / .10) ** 2))); c = tint(c, BLACK, band(e, .745, .045, .05) * .85)
                c = tint(c, mix(ORANGE, COPPER, h), step(.82, .92, e) * .9); return tint(c, mix(SAGE, GOLD, .35), step(.34, .10, e) * step(.35, .6, v) * .35), on(.38)
            # Lower back and rump: powder blue-green washed with gold, rusting away down its sides.
            side = float(step(.80, .40, up + (h - .5) * .2)); c = tint(of(mix(POWDER, SAGE, .25 + .6 * h)), mix(SAGE, GOLD, .5), step(.55, .95, e) * .55); c = tint(c, SOOT, band(e, .52, .05, .10) * .30); return tint(c, RUST, on(side * (.70 + .25 * h))), on(.32)
        if belly > .5: return tint(tint(of(mix(SOOT, MAROON, h * .28)), RUST, on(step(-.045, -.085, z) * .55)), BLACK, step(.7, 1, e) * .4), on(.22)
        if front > .5:
            # The breast: burnished copper, each feather laced with violet black.
            deep = np.clip(.25 + h * .45 + float(step(-.35, -.85, up)) * .35 + float(step(.045, .07, z)) * .45, 0, 1); c = tint(of(mix(COPPER, MAROON, deep)), ink(0xc9682a), step(.35, .75, v) * .42 * (1 - .6 * float(step(-.35, -.85, up)))); c = tint(c, PLUM, step(.80, .96, e) * step(.45, .85, v) * (.70 + .25 * h)); return tint(c, ink(0x7c2f4e), band(e, .72, .07, .10) * .45), on(.74)
        # The flanks: gold, each feather dipped in black.
        rear = float(step(-.035, -.075, z)); c = tint(of(mix(GOLD, ORANGE, .15 + h * .5)), COPPER, step(.55, .15, v) * .35); spot = step(.68, .78, v + .10 * (1 - au * 1.6)) * step(.80, .52, au)
        return tint(tint(c, mix(BLACK, PLUM, .5), spot * (1 - .75 * rear) * .96), RUST, on(rear * .75)), on(.42)

    def coat(self):
        """Every feather of the body, tail first."""
        cell = CELLS['body']; w, h = cell[2:]; s = np.tile((np.arange(w) + .5) / w, (h, 1)); t = np.repeat(((np.arange(h) + .5) / h)[:, None], w, 1); P = self.skin.at(s.ravel(), t.ravel()).reshape(h, w, 3)
        sheet = Sheet(cell, P, wrap=True, base=self.BASE, barbs=self.BARBS); start, stop, bare0, bare1, collar = self.COAT; ahead = step(bare0, bare1, P[..., 2]); sheet.colour = tint(sheet.colour, self.FACE, ahead); rng = np.random.default_rng(4); fine = np.linspace(0, 1, 4001); zs = self.along(fine); turns = np.linspace(0, 1, 257); place = lambda z: float(np.interp(z, zs, fine)); found = []; at = start; row = 0
        while at < stop:
            ring = self.skin.at(np.full(257, place(at)), turns); run = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(ring, axis=0), axis=1))]); long0 = self.size(at, 0.); count = max(5, int(round(run[-1] / (long0 * .56)))); _, level, top, bottom = [float(v) for v in self.skin.section(at)]
            for i in range(count):
                t0 = float(np.interp((i + (row % 2) * .5 + rng.uniform(-.13, .13)) / count * run[-1] % run[-1], run, turns)); z = at + rng.uniform(-.14, .14) * long0; s1 = place(z); p, a, b, n = self.skin.frame(np.array([s1]), np.array([t0]))
                rise = p[0, 1] - level; up = float(np.clip(rise / max(top - level if rise > 0 else level - bottom, 1e-4), -1, 1)); found.append((z, up, self.size(z, up) * rng.uniform(.93, 1.09), s1, t0, p[0], a[0], b[0], n[0], row * 1000 + i))
            steep = 1.
            if self.EVEN: ahead_ = self.skin.at(np.full(257, min(place(at) + .004, 1)), turns); steep = max(1., float(np.percentile(np.linalg.norm(ahead_ - ring, axis=1), 90)) / max(float(np.abs(ahead_[:, 2] - ring[:, 2]).mean()), 1e-6))
            at += long0 * .40 / min(steep, 3.); row += 1
        self.found = found
        for z, up, long, s1, t0, p, a, b, n, seed in sorted(found, key=lambda f: f[0]):
            # Feathers sweep back, and down round the flanks towards the tail.
            fall = .22 * (1 - abs(up)) * float(step(.05, -.02, z)); down = unit(np.cross(n, np.cross(A(0, -1, 0), n))); dir = unit(-a + down * fall); neck = z > collar; soft = float(step(-.030, -.070, z)) * .55 + float(step(-.5, -.9, up)) * .3 + .10
            sheet.lay(t0 * h, s1 * w, dir, unit(np.cross(n, dir)), long, long * (.40 if neck else .47), self.contour, thick=self.PROUD[0] if neck else self.PROUD[1], hairy=soft + (self.DOWNY if neck else 0), seed=float(seed), facts=dict(z=z, up=up, y=float(p[1])))
        self.face(sheet); self.laid += sheet.laid; self.atlas.put(sheet, strength=1.15)

    def face(self, sheet):
        """Bare skin: the wattle's red velvet, and the lids."""
        P = sheet.P; x, y, z = np.abs(P[..., 0]), P[..., 1], P[..., 2]; ahead = z > .118; d = np.where(ahead, outline(z, y, WATTLE), 1); ragged = (noise2(z * 1800, y * 1800, 3) - .5) * .0011; skin = step(.0004, -.0004, d + ragged) * step(.0040, .0062, x)
        warts = noise2(z * 2300, y * 2300, 7) * .6 + noise2(z * 5200, y * 5200, 9) * .4; fold = .5 + .5 * np.sin(np.hypot(z - .1440, (y - .0480) * .8) * 3600 + noise2(z * 500, y * 500, 4) * 5)
        c = tint(full(ink(0xb3121b), z), ink(0x6c0a12), step(.55, .15, warts) * .75); c = tint(c, ink(0xd8343a), step(.60, .95, warts) * .55)
        # Tiny black feathers stand in rows across it, thickest under the eye and at the gape.
        speck = np.exp(-(((z * 720) % 1 - .5) ** 2 + ((y * 720 + np.floor(z * 720) * .5) % 1 - .5) ** 2) / .022); lore = band(y, .0478 + (z - .1450) * .28, .0009, .0016) * step(.1300, .1360, z) * step(.35, .55, noise2(z * 2600, y * 2600, 12))
        c = tint(c, BLACK, np.clip(speck * (.22 + .5 * step(.041, .035, y)) + lore * .85, 0, 1)); lay = lambda c, rise, gloss, k: (tint(sheet.colour, c, k), mix(sheet.height, rise, k), mix(sheet.gloss, gloss, k))
        sheet.colour, sheet.height, sheet.gloss = lay(c, .00055 + warts * .00032 + fold * .00010, .30, skin)
        r = np.hypot(z - EYE[0], (y - EYE[1]) * 1.12); lid = step(.0047, .0040, r) * ahead * (x > .006); c = tint(full(ink(0x9a4a42), z), ink(0x2c0f0d), np.clip(step(.0039, .0034, r) * .95 + band(r, .0045, .0002, .0004) * .35, 0, 1))
        sheet.colour, sheet.height, sheet.gloss = lay(c, .0006 + .0005 * band(r, .0038, .0003, .0005), .34, lid * .95)

    def quilt(self, cell, long, wide, size, painter, seed, thick=.05, hairy=.12, slim=.46):
        """Rows of small feathers over a flat cell, all lying across it."""
        w, h = CELLS[cell][2:]; sheet = Sheet(CELLS[cell], flat(CELLS[cell], long, wide), barbs=self.BARBS); rng = np.random.default_rng(seed); at = wide * 1.02; row = 0
        while at > -size * .6:
            each = float(size * mix(.62, 1.05, np.clip(at / wide, 0, 1)))
            for i in range(-1, int(long / (each * .60)) + 2):
                # Roots above the cell's edge still show their tips inside it.
                along = (i + (row % 2) * .5 + rng.uniform(-.1, .1)) * each * .60; short = max(each - max(0., -at), each * .3)
                sheet.lay(np.clip(at / wide * h, 0, h - 1), along / long * w, A(0, 1, 0), A(1, 0, 0), short, each * slim, painter, thick=thick, hairy=hairy, seed=float(seed * 100 + row * 50 + i), facts=dict(s=along / long, d=at / wide))
            at -= each * .40; row += 1
        self.laid += sheet.laid; self.atlas.put(sheet)

    def paint(self):
        self.coat(); C = CELLS; put = lambda name, art: self.atlas.set(C[name], *art); lesser, buff, edge = ink(0xa4a79f), ink(0xa8946e), ink(0x86472c)

        def covert(q):
            c = tint(full(mix(lesser, buff, np.clip(.05 + q.h * .5 + q.d * .65, 0, 1)), q.u), edge, step(.80, .98, q.e) * (.05 + .55 * step(.45, 1, q.d)) * step(.3, .6, q.v) * (.4 + .6 * q.h2)); c = tint(c, ink(0x6b4a34), step(.35, .60, q.h2) * step(.25, .7, np.abs(q.u)) * step(.35, .7, q.v) * (.25 + .65 * q.d)); c = tint(c, CREAM, np.exp(-(q.u / .30) ** 2) * .45 * step(.2, .6, q.v))
            return tint(c, ink(0x6e624e), step(.45, 0, q.v) * .45), np.full(len(q.u), .22, F)
        lining = lambda q: (tint(full(mix(ink(0xcabfa6), ink(0xb5a588), q.h), q.u), ink(0x8d7a5e), step(.6, 1, q.e) * .35), np.full(len(q.u), .20, F))
        self.quilt('covert', .240, .059, .0235, covert, 11, thick=.026, hairy=.40, slim=.30); self.quilt('lining', .240, .051, .0170, lining, 13)

        def barred(base, bar, count, width, hem=None, ragged=.35):
            def paint(q):
                a = np.abs(q.u); wander = (noise(q.v * count * 1.7 + np.sign(q.u) * 5, q.h * 9) - .5) * ragged + (q.strand - .5) * .10; f = (q.v * count + a * .55 + wander) % 1; mark = band(f, .5, width * .5, .10) * step(.05, .14, q.v)
                c = tint(full(base, q.u), bar, mark * step(0, .22, a)); c = tint(c, base * .72, band(f, .5, width * .5 + .10, .06) * (1 - mark) * .5); return (tint(c, hem, step(.66, .95, a) * .75) if hem is not None else c), .30
            return paint
        for i in (0, 1):
            put(f'primary{i}', quill(C[f'primary{i}'], .118, .0115, barred(mix(ink(0x77644e), ink(0x6b5845), i), ink(0xb7a27e), 10.5 + i, .30, ragged=.7), 21 + i))
            put(f'secondary{i}', quill(C[f'secondary{i}'], .094, .0118, barred(mix(ink(0x7f6446), ink(0x71573d), i), ink(0xc0a677), 9 + i * .8, .34, ink(0x86684a), ragged=.8), 31 + i))
        put('under', quill(C['under'], .105, .0115, barred(ink(0xb0a48e), ink(0xd2c8b0), 8, .36), 43))

        def tertial(q):
            a = np.abs(q.u); rim = np.clip(a ** 2.2 + np.clip((q.v - .50) / .52, 0, 1) ** 2.4, 0, 2) ** .45 + (q.strand - .5) * .10; c = tint(full(ink(0x634630), a), ink(0xb99c6a), band(rim, .66, .06, .08) * .85); c = tint(c, ink(0x7d4a2c), step(.84, .94, rim) * .70)
            return tint(c, ink(0x9b8a62), step(.55, .10, a) * .75 * step(.30, .65, noise2(q.v * 26, q.u * 6, 3))), .36

        def greater(q):
            a = np.abs(q.u); rim = np.clip(a ** 2.2 + np.clip((q.v - .45) / .56, 0, 1) ** 2.4, 0, 2) ** .45 + (q.strand - .5) * .10; c = tint(full(ink(0x8b7654), a), ink(0xc2ab7c), band(rim, .60, .08, .10) * .7); c = tint(c, ink(0x7b482e), step(.84, .96, rim) * .55); return tint(c, ink(0xa3a493), step(.3, 0, a) * .4), .34
        put('tertial', quill(C['tertial'], .080, .0150, tertial, 41)); put('greater', quill(C['greater'], .041, .0085, greater, 45)); put('guard', quill(C['guard'], .036, .0070, lambda q: (tint(full(ink(0x7d6a4f), q.u), ink(0xc4ae85), step(.55, .9, np.abs(q.u)) * .7), .28), 47))

        def tail(count, rose):
            def paint(q):
                # Olive buff barred black down the middle, the loose hems rosy rust.
                a = np.abs(q.u); wob = (noise(q.v * count * 1.3 + np.sign(q.u) * 3, q.h * 7) - .5) * .30 + (q.strand - .5) * .16; f = (q.v * count + a * .22 + wob) % 1; c = tint(full(ink(0xb0935a), a), ink(0x8e7a4a), step(.4, .1, a) * .5); c = tint(c, ink(0x8f5736), step(.50 - rose * .2, .85, a) * .85); c = tint(c, ink(0x6d4156), step(.80, 1, a) * .15)
                bar = band(f, .5, .115, .055) * step(.86, .55, a + (q.strand - .5) * .22) * step(.015, .05, q.v); c = tint(c, ink(0x1b1310), bar * .95); return tint(c, ink(0x6b4a2c), band(f, .5, .20, .06) * (1 - bar) * .35 * step(.8, .5, a)), .20
            return paint
        put('tail0', quill(C['tail0'], .345, .0112, tail(27, 0), 51, slant=1.0, worn=.5)); put('tail1', quill(C['tail1'], .300, .0108, tail(24, .4), 53, slant=1.0, worn=.5)); put('tail2', quill(C['tail2'], .140, .0098, tail(12, .7), 55, slant=1.0))

        put('tuft', loose(C['tuft'], .020, .0036, lambda q: (tint(tint(full(GREEN, q.u), TEAL, q.strand * .5), BLACK, .45 + step(.6, 0, q.v) * .4), .40), 67, .35))
        put('vent', loose(C['vent'], .026, .0095, lambda q: (tint(full(RUST, q.u), SOOT, step(.6, .2, q.v) * .5), .22), 68, .9)); return self.finish()

    def finish(self):
        """Loose feathers, coloured as their neighbours in the coat are; then thigh, bill, scales and eye."""
        C = CELLS
        for name, z, up, seed, hairy in self.LOOSE:
            self.atlas.set(C[name], *loose(C[name], .024, .0095, (lambda z, up, h: lambda q: self.like(q, z, up, h))(z, up, self.LOOSE_H.get(name, .4)), seed, hairy, self.BARBS))
        self.thigh(); self.horn(); return self.atlas.colour, self.atlas.relief

    def like(self, q, z, up, h):
        """The coat's own colours at a place, on a feather standing free."""
        shape = q.u.shape; c, g = self.contour(Vane(u=q.u.ravel(), v=q.v.ravel(), e=q.e.ravel(), strand=q.strand.ravel(), z=z, up=up, h=h, h2=.5, long=q.long)); return c.reshape(shape + (3,)), g.reshape(shape)

    def thigh(self):
        """Along this cell is down the leg, so its feathers lie along it."""
        one, two, hem = self.THIGH; paint = lambda q: (tint(full(mix(one, two, .35 + q.h * .4), q.u), hem, step(.55, .95, q.e) * .5), np.full(len(q.u), .2, F)); w, h = CELLS['thigh'][2:]; sheet = Sheet(CELLS['thigh'], flat(CELLS['thigh'], .034, .050)); rng = np.random.default_rng(5); n = 0
        for col in range(12, -2, -1):
            for i in range(9): n += 1; sheet.lay((i + (col % 2) * .5 + rng.uniform(-.12, .12)) / 8.5 * h, max(0, col / 12 * w), A(1, 0, 0), A(0, 1, 0), .0095, .0036, paint, hairy=.6, seed=float(n))
        self.laid += sheet.laid; self.atlas.put(sheet)

    def horn(self):
        """Bill, scales and eye."""
        def place(name, c, H, long, wide, gloss):
            n = unit(np.stack([-np.gradient(H, axis=1) / (long / CELLS[name][2]), -np.gradient(H, axis=0) / (wide / CELLS[name][3]), np.ones_like(H)], -1)); self.atlas.set(CELLS[name], np.clip(c, 0, 1), np.stack([n[..., 0] * .5 + .5, n[..., 1] * .5 + .5, np.full(H.shape, gloss, F)], -1))

        def grid(name): w, h = CELLS[name][2:]; return np.tile((np.arange(w) + .5) / w, (h, 1)).astype(F), np.repeat(((np.arange(h) + .5) / h)[:, None], w, 1).astype(F)
        # Bill: v runs round it from below; the gape is a little under halfway up each side.
        u, v = grid('bill'); side = 1 - np.abs(v - .5) * 2; grain = noise2(u * 26, v * 70, 2); bill = [ink(k) for k in self.HORN['bill']]; c = tint(full(bill[0], u), bill[1], step(.30, 0, u) * .7); c = tint(c, bill[2], step(.45, .95, u) * .6) * (.90 + .2 * grain)[..., None]
        gape = np.exp(-((side - .44 - .06 * u) / .022) ** 2) * step(1, .86, u); nose = np.exp(-(((u - .235) / .062) ** 2 + ((side - .70) / .035) ** 2)); flap = np.exp(-(((u - .20) / .11) ** 2 + ((side - .77) / .07) ** 2))
        c = tint(tint(c, ink(0x3a2c22), gape * .9), ink(0x2c211a), step(.45, .75, nose) * .95); place('bill', c, -gape * .0006 - nose * .0007 + flap * .0006 + grain * .00005, .024, .036, .40)
        # Shank: broad plates down the front, small scales behind. Toes: a plate to each joint's width.
        near = lambda f: np.minimum(f % 1, 1 - f % 1); u, v = grid('shank'); front = step(.30, .16, near(v - .25)); small = np.minimum(near(u * 34), near(v * 11 + (np.floor(u * 34) % 2) * .5)); cut = mix(step(.22, .02, small), step(.10, .01, near(u * 15)), front)
        place('shank', tint(mix(*[ink(k) for k in self.HORN['shank']], noise2(u * 8, v * 5, 4)[..., None]), ink(0x3d352d), cut * .75), -cut * .00022, .028, .015, .28)
        u, v = grid('toe'); cut = step(.14, .01, near(u * 17)); place('toe', tint(mix(*[ink(k) for k in self.HORN['toe']], noise2(u * 9, v * 4, 6)[..., None]), ink(0x3b332c), cut * .7), -cut * .00016, .018, .010, .28)
        u, v = grid('eye'); r = np.hypot(u - .5, v - .5) * 2; a = np.arctan2(v - .5, u - .5); ray = noise(a * 14 + 40, 3) * .6 + noise(a * 37 + 90, 5) * .4; iris = [ink(k) for k in self.HORN['iris']]; c = tint(full(iris[0], u), iris[1], band(r, .58, .07, .12) * .60 * (.6 + .4 * ray)); c = tint(c, iris[2], step(.72, .88, r) * .85)
        c = tint(tint(c, ink(0x070504), step(.45, .41, r)), ink(0x1a100c), step(.92, .98, r)); place('eye', c, np.zeros_like(u), 1, 1, .50)

    # --- the parts
    @staticmethod
    def limp(p):
        """A dead bird's neck hangs from the shoulder; the grip never moves."""
        q = p.copy(); a = step(.045, .112, p[..., 2]) * 1.28; y, z = p[..., 1] - .015, p[..., 2] - .055; s, c = np.sin(a), np.cos(a); on = a > 0
        q[..., 1] = np.where(on, .015 + y * c - z * s, p[..., 1]); q[..., 2] = np.where(on, .055 + y * s + z * c, p[..., 2]); return q

    def body(self, quality):
        mesh = Mesh(('relaxed-neck',)); high = quality == 'high'; rows, cols = self.MESH[quality]; both = lambda p: [p, self.limp(p)]
        # Closer rings where the neck bends and round the face; points an even way apart round each ring.
        s = spline(np.linspace(0, 1, rows + 1), (0, .10, .42, .58, 1), (0, .055, .46, .62, 1)); P = np.zeros((rows + 1, cols + 1, 3), F); UV = np.zeros((rows + 1, cols + 1, 2), F); even = np.linspace(0, 1, cols + 1)
        for r in range(rows + 1):
            t = np.linspace(0, 1, 257); ring = self.skin.at(np.full(257, s[r]), t); run = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(ring, axis=0), axis=1))]); t = mix(np.interp(even * run[-1], run, t), even, .25) if run[-1] > 1e-5 else even; P[r] = self.skin.at(np.full(cols + 1, s[r]), t); UV[r] = self.uv('body', s[r], t)
        P[:, -1] = P[:, 0]; mesh.grid(both(P), UV.reshape(-1, 2), 1., closed=True); self.beak(mesh, both, high); self.eyes(mesh, both, high); self.stray(mesh, both, high); return mesh

    def beak(self, mesh, both, high):
        rows, cols = (12, 14) if high else (5, 8); u = np.linspace(0, 1, rows + 1)[:, None]; a = np.linspace(0, 2 * np.pi, cols + 1)[None] - np.pi / 2; s, c = np.sin(a), np.cos(a); long, fat = self.BEAK; w = .0072 * fat * (1 - u ** 1.5) ** .72; up = .0074 * fat * (1 - u ** 2.0) ** .70; down = .0062 * fat * (1 - u ** 1.25) ** .85
        P = np.stack(np.broadcast_arrays(np.sign(c) * np.abs(c) ** 1.15 * w, .0484 - .0050 * u ** 2.4 + np.where(s > 0, s * up, s * down), .1510 + .0222 * long * u), -1).astype(F); round_ = np.linspace(0, 1, cols + 1)[None]
        mesh.grid(both(P), self.uv('bill', np.broadcast_to(u, P.shape[:2]), np.broadcast_to(round_, P.shape[:2])).reshape(-1, 2), 1., closed=True, flip=True)

    def eyes(self, mesh, both, high):
        k = self.ORB; r = .0033 * k; wide, over, under = .00345 * k, .00175 * k, .00270 * k; out = unit(A(.96, .10, .24)); up = unit(A(0, 1, 0) - out * out[1]); P, disc = polar(self.eye - out * r * .60, np.cross(up, out), up, out, r, 6 if high else 3, 16 if high else 8, 1.45)
        a = np.linspace(0, 2 * np.pi, (15 if high else 9)); k = np.linspace(0, 2 * np.pi, 6 if high else 4); across = np.cross(up, out)
        # The lids: a soft rim round the eye, lower over the top of it than under.
        ring = self.eye - out * .0002 + across * (np.cos(a) * wide)[:, None] + up * (np.where(np.sin(a) > 0, over, under) * np.sin(a) + .0001)[:, None]; way = unit(across * np.cos(a)[:, None] + up * np.sin(a)[:, None]); fat = (.00062 + .00055 * np.clip(np.sin(a), 0, 1))[:, None, None]
        lid = ring[:, None] + (way[:, None] * np.cos(k)[None, :, None] + out * np.sin(k)[None, :, None]) * fat
        for side in (1, -1): mesh.grid(both((lid * A(side, 1, 1)).astype(F)), np.tile(self.uv('body', *self.LID), (lid.shape[0] * lid.shape[1], 1)), np.broadcast_to((.45 + .35 * np.clip(np.sin(k), 0, 1))[None, :, None], lid.shape).astype(F), flip=side > 0)
        for side in (1, -1): mesh.grid(both((P * A(side, 1, 1)).astype(F)), self.uv('eye', .5 + disc[..., 0] * .5, .5 + disc[..., 1] * .5).reshape(-1, 2), 1., flip=side < 0)

    def facing(self, q, over=0):
        """Which way the coat faces under each point of a loose feather, so light rolls over the two together.
        Out over the tail (`over` 1, or -1 beneath it) it turns to lie as flat as the tail does."""
        q = np.asarray(q, F).reshape(-1, 3); g = np.stack([self.field(q + A(*d)) - self.field(q - A(*d)) for d in ((.002, 0, 0), (0, .002, 0), (0, 0, .002))], -1); g[:, 0] = np.where(np.abs(q[:, 0]) < .002, g[:, 0] + np.sign(q[:, 0]) * 1e-5, g[:, 0]); return unit(unit(g * A(1, 1, .4)) + A(0, 1, 0) * (over * 1.1 * step(-.076, -.104, q[:, 2]))[:, None]).astype(F)

    def stray(self, mesh, both, high):
        """Feathers standing just free of the coat, so its outline is a bird's and not an egg's."""
        rng = np.random.default_rng(9); picks = []
        for f in self.found:
            z, up = f[:2]; roll = rng.random()
            for z0, z1, up0, up1, some, cell, grow, lift in self.STRAY:
                if z0 <= z < z1 and up0 < up <= up1 and roll < some: picks.append((f, cell, grow, lift)); break
        if not high: picks = picks[::3]
        rows = A(0, .45, 1) if high else A(0, 1); side = A(-1, 0, 1) if high else A(-1, 1); X, Y = np.meshgrid(rows, side, indexing='ij'); taper = np.where(X < .2, .16, 1) if high else np.where(X > .5, .14, 1)      # drawn in at the root, so no square end shows
        for (z, up, long, s, t, p, a, b, n, seed), cell, grow, lift in picks:
            L = long * grow; W = long * .50 * (1.1 if high else .8); dir = unit(-a + b * rng.uniform(-.22, .22) + n * (lift + rng.uniform(-.03, .05))); across = unit(np.cross(n, dir)); curl = -.10 * X ** 2 * L - np.abs(Y) * W * .12
            q = p + n * .0004 + dir * (X * L)[..., None] + across * (Y * W * taper)[..., None] + n * curl[..., None]; mesh.lit.append((mesh.count, X.size, self.facing(q))); mesh.grid(both(q.astype(F)), self.uv(cell, X, .5 + Y * .5 * taper).reshape(-1, 2), float(rng.uniform(.88, 1.08)))
        # The tail's coverts: long loose feathers lying along it, above and below, so it grows out of the bird.
        X, Y = np.meshgrid(rows, side, indexing='ij'); count = 17 if high else 7; above, below, (reach, less, W) = self.COVERTS
        for over, cell, n in ((1, 'rump', count), (-1, 'vent', count - 5 if high else 5)):
            for layer in ((0, 1) if high else (0,)):
                for i in range(n):
                    f = (i + .5 * layer) / (n - 1) * 2 - 1; round_ = f * 1.45; s, c = np.sin(round_), np.cos(round_); name = 'rust' if cell == 'rump' and abs(f) > .45 else cell; L = (reach - less * f * f) * (1 - .25 * layer) * rng.uniform(.88, 1.1)
                    wide, high_, deep, at = above if over > 0 else below; root = A(s * wide, high_ + over * c * deep, at - .010 * (1 - layer)); normal = unit(A(s, over * c * 1.2, 0)); dir = unit(A(-s * .13 + rng.uniform(-.05, .05), -over * c * .12, -1)); across = unit(np.cross(normal, dir)); out = np.cross(dir, across)
                    q = root + dir * (X * L)[..., None] + across * (Y * W * taper)[..., None] + out * (-np.abs(Y) * W * .30 + .0016 * layer)[..., None]; mesh.lit.append((mesh.count, X.size, self.facing(q, over))); mesh.grid(both(q.astype(F)), self.uv(name, X, .5 + Y * .5 * taper).reshape(-1, 2), float(rng.uniform(.86, 1.06)))
        self.tufts(mesh, both, high)

    def tufts(self, mesh, both, high):
        """The horns of feather over a cock's ears."""
        X, Y = np.meshgrid(A(0, .5, 1), A(-1, 0, 1), indexing='ij')
        for sign in (1, -1):
            for k in range(5 if high else 2):
                root = A(sign * (.0088 - k * .0007), .0585 - k * .0004, .1285 - k * .0012); dir = unit(A(sign * (.22 - .05 * k), .30 - .13 * k, -1)); across = unit(np.cross(unit(A(sign, .45, 0)), dir)); L = .0165 - .002 * k; q = root + dir * (X * L)[..., None] + across * (Y * .0012)[..., None] + A(0, 1, 0) * (.10 * X ** 2 * L)[..., None]
                for face in (True, False): mesh.grid(both(q.astype(F)), self.uv('tuft', X, .5 + Y * .5).reshape(-1, 2), 1., flip=face)

    def parts(self, quality):
        parts = {'body': self.body(quality), 'wing': wings.wing(self, quality), 'tail': wings.tail(self, quality), 'legs': wings.legs(self, quality), 'legL': wings.legs(self, quality, (-1,)), 'legR': wings.legs(self, quality, (1,))}
        if self.LEG != 1:
            for name in ('legs', 'legL', 'legR'): parts[name].poses = [p * F(self.LEG) for p in parts[name].poses]
        if self.SCALE != 1:
            for part in parts.values(): part.poses = [p * F(self.SCALE) for p in part.poses]
        return parts
