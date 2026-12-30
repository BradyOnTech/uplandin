"""The northern bobwhite, cock: a round, short-necked bird, built on the ringneck's method with a form of its own."""
import numpy as np
from form import A, F, lump, mix, outline, round_loop, smin, spline, step, unit
from plumage import band, ink, loose, noise, noise2, quill, tint
from ringneck import CELLS, Bird as Ringneck, full

BLACK, SNOW, CREAM, BUFF = ink(0x18110d), ink(0xf4f0e6), ink(0xe9dcc0), ink(0xd9bd8b)
CHESTNUT, RUST, ROSE, CINNAMON = ink(0x4a291c), ink(0x7a4a34), ink(0x856a60), ink(0x8f6a58)
LILAC, ASH, DRAB, SLATE = ink(0xa29790), ink(0x938a7e), ink(0x6b6158), ink(0x6c6f75)
KEYS = (-.098, -.088, -.070, -.045, -.015, .012, .035, .052, .066, .080, .094, .108)
# His face from the side (z, y): the white brow from the bill to the nape, and the white bib.
BROW = round_loop([(.1085, .0448), (.1040, .0478), (.0985, .0492), (.0915, .0505), (.0830, .0524), (.0745, .0510), (.0670, .0474), (.0598, .0416), (.0606, .0392), (.0672, .0424), (.0740, .0458), (.0806, .0480), (.0860, .0470), (.0915, .0474), (.0960, .0452), (.1000, .0422), (.1050, .0424)])
BIB = round_loop([(.1012, .0392), (.0970, .0374), (.0915, .0352), (.0856, .0376), (.0810, .0364), (.0790, .0326), (.0796, .0280), (.0800, .0200), (.0800, .0100), (.0930, .0080), (.1080, .0100), (.1110, .0300), (.1070, .0385)])


class Bird(Ringneck):
    SPAN, CHORD, SECONDARY, SHOULDER, SPUR = .124, .84, .090, (.03, .016, .028), False
    TAIL = dict(long=(.056, .056, .055, .053, .049, .044), wide=.0066, gap=.0022, closed=.040, open=.20, roof=.55, bow=.10)
    NECK = [(.046, .0170, .0225), (.060, .0265, .0180), (.072, .0350, .0158), (.084, .0400, .0150)]
    PROUD, DOWNY = (.040, .046), .15
    LOOSE = (('mantle', .030, .7, 61, .25), ('flank', .00, -.30, 62, .25), ('breast', .046, -.10, 63, .3), ('rump', -.070, .85, 64, .6), ('rust', -.060, -.05, 65, .6), ('dark', -.02, -.95, 66, .6))
    LOOSE_H = dict(breast=.45, mantle=.45)
    BASE = (.48, .36, .28)
    FACE, THIGH = SNOW * .9, (ink(0xd8c4a2), ink(0xb99c78), CREAM)
    HORN = dict(bill=(0x2e2926, 0x4a4440, 0x1f1b19), shank=(0xa08c7c, 0x857365), toe=(0x988473, 0x7a695c), iris=(0x3a2114, 0x54311c, 0x1c0f09))
    COAT, EYE = (-.0965, .1075, .108, .112, .060), A(.0915, .0437)
    MESH = dict(high=(62, 34), lite=(28, 16))
    EVEN, HUG = True, True
    LID, LEG = (.745, .28), .82
    # The bill's half width, its height above and below the gape, its length and its hook.
    BEAK = (.0060, .0066, .0050, .0140, .0078)
    STRAY = (
        (-.084, -.058, .50, 2, .50, 'rump', 1.50, .10), (-.084, -.040, -.20, .50, .70, 'rust', 1.60, .13), (-.084, -.055, -2, -.20, .60, 'vent', 1.45, .13),
        (-.040, .030, -.62, -.12, .42, 'flank', 1.30, .15), (-.010, .024, .45, .85, .34, 'mantle', 1.25, .10),
        (.024, .040, .30, .80, .30, 'mantle', 1.30, .13), (.032, .052, -.40, .30, .10, 'breast', 1.15, .11))
    COVERTS = ((.0125, .006, .0090, -.070), (.0100, .006, .0085, -.062), (.040, .010, .0062))

    # --- the form
    def along(self, s): return spline(s, (0, .08, .28, .46, .58, .74, 1), (-.098, -.082, -.032, .026, .056, .076, .1078))

    def middle(self, z): return spline(np.asarray(z).ravel(), (-.098, -.060, .000, .030, .050, .066, .080, .094, .1078), (.0075, .0030, .0000, .0035, .0130, .0245, .0355, .0405, .0420)).reshape(np.shape(z))

    def field(self, P):
        x, y, z = np.abs(P[..., 0]), P[..., 1], P[..., 2]; run = lambda *v: spline(z.ravel(), KEYS, v).reshape(z.shape)
        # An egg with its big end forward, nearly as wide as it is deep.
        w = run(.0010, .0110, .0225, .0340, .0402, .0412, .0390, .0340, .0268, .0180, .0120, .0100)
        u = run(.0010, .0095, .0190, .0290, .0358, .0372, .0345, .0290, .0230, .0170, .0130, .0100)
        d = run(.0010, .0110, .0240, .0378, .0455, .0478, .0468, .0438, .0385, .0265, .0140, .0100)
        h = y - self.middle(z); reach = np.where(h > 0, u, d); trunk = (np.sqrt((x / w) ** 2 + (h / reach) ** 2) - 1) * np.minimum(w, reach); trunk = np.where(z > .086, np.maximum(trunk, z - .086), trunk)
        trunk = smin(trunk, lump(P, (.014, -.015, .030), (.0235, .0265, .036), .30), .024)      # breast muscle
        trunk = smin(trunk, lump(P, (.028, .010, .030), (.0095, .0115, .018)), .008)            # shoulders
        trunk = smin(trunk, lump(P, (.017, -.016, -.022), (.0150, .0170, .030), -.38), .014)    # thighs
        neck = np.full(z.shape, 1e3, F); path = self.NECK
        for (z0, y0, r0), (z1, y1, r1) in zip(path, path[1:]):
            bz, by = z1 - z0, y1 - y0; t = np.clip(((z - z0) * bz + (y - y0) * by) / (bz * bz + by * by), 0, 1)
            neck = np.minimum(neck, np.sqrt(x ** 2 + (y - y0 - by * t) ** 2 + (z - z0 - bz * t) ** 2) - (r0 + (r1 - r0) * t))
        return smin(smin(trunk, neck, .014), self.skull(P), .008)

    def skull(self, P):
        """A big round head: a peaked crown, a full bib, the forehead steep over a short bill."""
        head = lump(P, (0, .0420, .0880), (.0143, .0142, .0168), .05); head = smin(head, lump(P, (0, .0440, .0990), (.0094, .0082, .0088), .15), .006)
        head = smin(head, lump(P, (0, .0525, .0835), (.0094, .0072, .0138), -.12), .006)         # the crown
        head = smin(head, lump(P, (.0078, .0380, .0855), (.0062, .0082, .0100)), .005); head = smin(head, lump(P, (0, .0325, .0915), (.0100, .0078, .0112), .20), .006)
        return -smin(-head, lump(P, (.0166, self.EYE[1], self.EYE[0]), (.0030, .0036, .0042)), .0018)

    # --- the coat
    def size(self, z, up):
        long = float(spline(np.array([z]), (-.098, -.06, -.02, .02, .045, .060, .072, .090, .108), (.0150, .0150, .0135, .0115, .0095, .0078, .0062, .0044, .0032))[0]); return long * (1 + .16 * float(step(-.02, -.22, up) * step(-.92, -.70, up) * step(-.075, -.05, z)) if z < .036 else 1)

    @staticmethod
    def scrawl(q, count, soft=.10, wide=.16):
        """Fine crooked cross lines, broken where they please: vermiculation."""
        a = np.abs(q.u); wob = (noise(q.v * 9 + np.sign(q.u) * 5, q.h * 9) - .5) * .8 + (noise(a * 5 + q.v * 3, q.h2 * 7) - .5) * .9; f = (q.v * count + a * .8 + wob) % 1; return band(f, .5, wide, soft) * step(.30, .55, noise2(q.v * 7 + q.h * 30, q.u * 4, 6))

    def hood(self, q):
        """The head and collar, painted across the feathers as they lie."""
        P = q.P; shake = (q.strand - .5) * .0010; z = P[:, 2] + shake + (q.h - .5) * .0010; y = P[:, 1] + (q.h2 - .5) * .0008; x = np.abs(P[:, 0]); n = len(z); u, v, e = q.u, q.v, q.e; au = np.abs(u); of = lambda c: np.tile(c, (n, 1)).astype(F)
        brow = outline(z, y, BROW); bib = outline(z, y, BIB); over = y - np.interp(z, (.058, .067, .075, .083, .0915, .1085), (.0405, .0450, .0485, .0503, .0490, .0440))
        c = of(BLACK); ear = np.exp(-((z - .0775) / .0065) ** 2 - ((y - .0418) / .0055) ** 2); c = tint(c, CHESTNUT, np.clip(ear * 1.15, 0, .95)); c = tint(c, RUST, ear * step(.55, 1, q.strand) * .35)
        # The crown: rust and buff, every feather streaked black, blackest beside the brow.
        crown = step(.0004, .0022, over); top = tint(of(mix(CHESTNUT, RUST, .25 + q.h * .5)), BUFF, step(.55, .85, au) * .28 * q.h2); top = tint(top, BLACK, np.clip(step(.42, .10, au) * step(.25, .5, v) + step(.0060, .0030, over) * .75, 0, 1) * .92); c = tint(c, top, crown)
        # The collar: black and chestnut, each feather tipped with a white drop either side of its shaft.
        low = step(.0755, .0700, z + (y - .030) * .16); collar = tint(of(BLACK), CHESTNUT, np.full(n, .30 + .55 * q.h, F)); drop = step(1.15, .70, ((au - .46) / .30) ** 2 + ((v - .74) / (.17 + .10 * q.h)) ** 2 + (q.strand - .5) * .5); collar = tint(collar, mix(SNOW, CREAM, .2 + q.h2 * .6), drop * (.92 if q.h2 > .42 else .06)); c = tint(c, collar, low * (1 - crown * step(.066, .072, z)))
        white = step(.0005, -.0005, brow); c = tint(c, tint(of(SNOW), BUFF, step(.0790, .0660, z) * .80), white)
        c = tint(c, SNOW, step(.0006, -.0006, bib)); c = tint(c, ink(0xc9bfae), step(.0985, .1015, z) * white * .35 * q.strand); return c, np.full(n, .26, F)

    def contour(self, q):
        z, up, h, e, u, v = q.z, q.up, q.h, q.e, q.u, q.v; n = len(u); au = np.abs(u); on = lambda k: np.full(n, float(k), F); of = lambda c: np.tile(c, (n, 1)).astype(F); P = q.__dict__.get('P'); jag = (h - .5) * .008
        # The collar slants: far down the nape, high on the throat.
        if P is not None and z + (float(P[:, 1].mean()) - .020) * .42 + jag * .7 > .0665: return self.hood(q)
        back = float(step(.18, .40, up + (h - .5) * .16)); hem = step(.80, .97, e); line = self.scrawl(q, 5.5)
        if back > .5:
            if z > .022 + jag:
                # Upper back: rosy chestnut greying at the edges, finely scrawled in black.
                c = tint(of(mix(ROSE, RUST, .15 + h * .55)), LILAC, step(.55, .95, e) * (.35 + .4 * q.h2)); return tint(c, BLACK, line * step(.45, .7, v) * .62), on(.28)
            rump = float(step(-.030, -.052, z + jag)); inner = u * np.sign(P[:, 0].mean()) if P is not None else u
            if rump > .5:
                # Lower back and rump: drab grey, freckled, a black arrow down the middle.
                c = tint(of(mix(ASH, DRAB, .15 + h * .5)), ROSE, on(.18)); c = tint(c, BLACK, line * .42); c = tint(c, BLACK, step(.24, .10, au * (1.6 - v)) * step(.45, .6, v) * step(.97, .85, v) * .72); return tint(c, CREAM, hem * .45), on(.26)
            # Between the wings: rust and ash, blotched black, laced with cream along one edge.
            c = tint(of(mix(RUST, ROSE, h * .7)), LILAC, step(.35, .80, e) * .72); c = tint(c, BLACK, line * .55); blot = step(.42, .56, noise2(u * 2.2 + h * 40, v * 3.4, 3) + .22 * step(.4, .7, v) - .28 * step(.55, .85, au)); c = tint(c, BLACK, blot * step(.92, .76, e) * step(.3, .45, v) * .85 * float(h > .25)); return tint(c, BUFF, step(.62, .78, inner) * step(.45, .7, v) * float(q.h2 > .35) * .75), on(.30)
        y = q.__dict__.get('y', float(self.middle(z)) + up * .040); front = float(y + jag * 1.9 > -.016 + .008 * float(step(.050, .026, z)) + .045 * float(step(.026, .010, z))); vent = float(step(-.046, -.062, z + jag)); side = float(step(-.74, -.48, up + (h - .5) * .16))
        if front > .5:
            # Upper breast: cinnamon and rose, each feather edged grey, with a few black ticks.
            c = tint(of(mix(CINNAMON, ROSE, .20 + h * .6)), LILAC, step(.55, .98, e) * (.35 + .45 * q.h2)); tick = band(v + .20 * au, .80, .035, .03) * step(.75, .45, au) * float(q.h2 > .45); return tint(tint(c, BLACK, line * step(.55, .75, v) * .30), BLACK, tick * .75), on(.28)
        if vent > .5:
            # Under the tail: rust with a black arrow and a pale tip.
            c = tint(of(mix(RUST, CINNAMON, h * .7)), BLACK, step(.30, .16, au * (1.7 - v)) * step(.4, .55, v) * step(.95, .84, v) * .85); return tint(c, CREAM, step(.80, .95, e) * step(.6, .85, v) * .75), on(.24)
        if side > .5 and z < .040 + jag:
            # The flanks: a broad rust streak, set either side with cream drops ringed in black.
            wave = (v * 2.1 + h * .6 + .25 * np.sign(u)) % 1; spot = ((au - .66 + .22 * step(.6, 1, v)) / .20) ** 2 + ((wave - .5) / .42) ** 2 + (q.strand - .5) * .5; drop = step(1.15, .70, spot) * step(.25, .4, v); ring = step(2.3, 1.6, spot) * step(.25, .4, v)
            c = tint(of(mix(RUST, ink(0x935c40), .25 + h * .6)), CINNAMON, step(.35, 0, au) * .35); c = tint(c, BLACK, ring * .88); return tint(c, mix(SNOW, CREAM, .4), drop), on(.28)
        # Lower breast and belly: cream, every feather scalloped twice in black.
        wob = (noise(u * 3 + h * 20, 5) - .5) * .08 + (q.strand - .5) * .04; rim = v + .24 * au ** 1.4 + wob; belly = float(step(-.80, -.96, up) * step(.02, -.01, z)); mark = (band(rim, .86, .036, .035) + band(rim, .52, .030, .035) * .8) * step(.98, .84, au)
        c = tint(of(mix(SNOW, CREAM, .60 + h * .4) * .95), BUFF, step(.5, .1, v) * .3); c = tint(c, ROSE, on(float(step(.030, .060, z)) * .30 * q.h2)); return tint(c, BLACK, np.clip(mark, 0, 1) * (.66 + .24 * h - .55 * belly)), on(.24)

    def face(self, sheet):
        """Only the lids: the rest of his face is feather."""
        P = sheet.P; x, y, z = np.abs(P[..., 0]), P[..., 1], P[..., 2]; ahead = z > .080; r = np.hypot(z - self.EYE[0], (y - self.EYE[1]) * 1.10); lay = lambda c, k: tint(sheet.colour, c, k)
        ring = step(.0050, .0045, r) * ahead * (x > .006); sheet.colour = lay(mix(ink(0x2a1d16), SNOW, step(-.0004, -.0022, y - self.EYE[1])[..., None]).astype(F), ring * .92); sheet.colour = lay(full(ink(0x20130d), z), step(.0041, .0036, r) * ahead * (x > .006))

    def paint(self):
        self.coat(); C = CELLS; put = lambda name, art: self.atlas.set(C[name], *art)

        def covert(q):
            # Rust and rose going grey, scrawled; the larger ones blotched black and hemmed cream.
            c = tint(full(mix(RUST, ROSE, np.clip(.25 + q.h * .8 + q.d * .2, 0, 1)), q.u), LILAC, step(.35, .88, q.e) * (.55 + .25 * q.d)); c = tint(c, BLACK, self.scrawl(q, 4.5) * (.30 + .25 * q.d)); a = np.abs(q.u)
            blot = step(.46, .60, noise2(q.u * 1.6 + q.h * 40, q.v * 3.0, 3) + .12 * q.d - .25 * step(.6, .9, a)) * step(.35, .5, q.v) * step(.97, .86, q.e); c = tint(c, BLACK, blot * np.clip(.15 + q.d * .95, 0, .9))
            return tint(c, BUFF, step(.70, .86, q.u) * step(.4, .6, q.v) * (.10 + .65 * q.d) * float(q.h2 > .4)), np.full(len(q.u), .26, F)
        lining = lambda q: (tint(tint(full(mix(ink(0xb3a695), ink(0x9c8e7e), q.h), q.u), DRAB, band(q.v, .62, .07, .10) * .35), CREAM, step(.75, 1, q.e) * .4), np.full(len(q.u), .20, F))
        self.quilt('covert', .130, .043, .0165, covert, 11, thick=.034, hairy=.30, slim=.42); self.quilt('lining', .130, .038, .0120, lining, 13)

        def flight(base, edge, mottle):
            def paint(q):
                # Plain brown quills; the outer webs of the inner ones clouded with buff.
                a = np.abs(q.u); c = tint(full(base, q.u), base * .80, step(.5, .05, a) * .4); cloud = step(.50, .70, noise2(q.v * 17, q.u * 2.6, 5) + (q.strand - .5) * .2); c = tint(c, BUFF, cloud * step(-.35, -.75, q.u) * mottle); return tint(c, edge, step(.86, .98, a) * .55), .28
            return paint
        for i in (0, 1):
            put(f'primary{i}', quill(C[f'primary{i}'], .070, .0082, flight(mix(ink(0x74685b), ink(0x6a5f53), i), ink(0xa39681), .12), 21 + i))
            put(f'secondary{i}', quill(C[f'secondary{i}'], .072, .0084, flight(mix(ink(0x786553), ink(0x6d5b4b), i), ink(0xb7a285), .75), 31 + i))
        put('under', quill(C['under'], .070, .0082, flight(ink(0x9b9082), ink(0xb5aa9a), 0), 43))

        def tertial(q):
            # Ash and rust, great black blotches, one hem broad cream: the pale braces down a quail's back.
            a = np.abs(q.u); c = tint(full(mix(ASH, ROSE, .35), a), RUST, step(.45, .65, noise2(q.v * 9, q.u * 2, 8)) * .55); lace = band((q.v * 26 + a * 1.2 + (noise(q.v * 30, 4) - .5)) % 1, .5, .14, .10); c = tint(c, BLACK, lace * .45)
            c = tint(c, BLACK, step(.50, .62, noise2(q.v * 8.5 + q.u * 1.1, q.u * 1.9 + 4, 3)) * step(.95, .72, a + (q.strand - .5) * .15) * .88); return tint(c, BUFF, np.clip(step(.80, .90, q.u + (q.strand - .5) * .08) + step(.90, .82, -q.u) * 0, 0, 1) * .85), .30

        def greater(q):
            a = np.abs(q.u); c = tint(full(mix(ROSE, ASH, .5), a), BLACK, step(.42, .58, noise2(q.v * 5, q.u * 1.8, 6)) * step(.92, .7, a) * .75); c = tint(c, RUST, step(.4, .0, a) * step(.5, .2, q.v) * .5); c = tint(c, BLACK, band((q.v * 11 + a * 1.2 + (noise(q.v * 13, 4) - .5)) % 1, .5, .14, .10) * .40); return tint(c, BUFF, np.clip(step(.86, .95, q.u) + step(.92, .98, q.v), 0, 1) * .50 * step(.30, .62, noise2(q.v * 6, q.u * 2, 21))), .28
        put('tertial', quill(C['tertial'], .060, .0105, tertial, 41)); put('greater', quill(C['greater'], .031, .0062, greater, 45)); put('guard', quill(C['guard'], .026, .0052, lambda q: (tint(full(ink(0x7b6d5e), q.u), ink(0xb5a48c), step(.70, .95, np.abs(q.u)) * .6), .26), 47))

        def tail(plain):
            def paint(q):
                # Slate grey; only the middle pair is freckled with buff and brown.
                a = np.abs(q.u); c = tint(full(SLATE, a), ink(0x5c5e63), step(.5, .1, a) * .45); c = tint(c, ink(0xa19d98), step(.80, .98, a) * .4); freck = step(.52, .70, noise2(q.v * 30, q.u * 4, 9)); c = tint(c, DRAB, (1 - plain) * .60); c = tint(c, BUFF, freck * (.10 + .55 * (1 - plain))); return tint(c, BLACK, step(.62, .78, noise2(q.v * 34, q.u * 5, 2)) * (.12 + .45 * (1 - plain))), .28
            return paint
        for name, plain, seed in (('tail0', 0, 51), ('tail1', .9, 53), ('tail2', 1, 55)): put(name, quill(C[name], .056, .0066, tail(plain), seed, slant=1.0))
        put('tuft', loose(C['tuft'], .014, .0030, lambda q: (tint(tint(full(mix(CHESTNUT, RUST, .35), q.u), BUFF, step(.55, .9, np.abs(q.u)) * .3), BLACK, np.clip(step(.45, .1, np.abs(q.u)) + step(.55, .95, q.v) * .7, 0, 1) * .85), .26), 67, .5))
        put('vent', loose(C['vent'], .020, .0068, lambda q: (tint(tint(full(mix(RUST, CINNAMON, .4), q.u), BLACK, step(.30, .16, np.abs(q.u) * (1.7 - q.v)) * step(.4, .55, q.v) * step(.95, .84, q.v) * .85), CREAM, step(.80, .95, q.e) * step(.6, .85, q.v) * .75), .24), 68, .7)); return self.finish()

    # --- the parts
    @staticmethod
    def limp(p):
        q = p.copy(); a = step(.038, .092, p[..., 2]) * 1.15; y, z = p[..., 1] - .012, p[..., 2] - .048; s, c = np.sin(a), np.cos(a); on = a > 0
        q[..., 1] = np.where(on, .012 + y * c - z * s, p[..., 1]); q[..., 2] = np.where(on, .048 + y * s + z * c, p[..., 2]); return q

    def beak(self, mesh, both, high):
        """Short, deep and hooked."""
        rows, cols = (12, 14) if high else (5, 8); u = np.linspace(0, 1, rows + 1)[:, None]; a = np.linspace(0, 2 * np.pi, cols + 1)[None] - np.pi / 2; s, c = np.sin(a), np.cos(a); W, U, D, long, hook = self.BEAK; w = W * (1 - u ** 1.6) ** .74; up = U * (1 - u ** 2.2) ** .72; down = D * (1 - u ** 1.3) ** .85
        P = np.stack(np.broadcast_arrays(np.sign(c) * np.abs(c) ** 1.15 * w, .0412 - hook * u ** 2.2 + np.where(s > 0, s * up, s * down), .1010 + long * u), -1).astype(F); round_ = np.linspace(0, 1, cols + 1)[None]
        mesh.grid(both(P), self.uv('bill', np.broadcast_to(u, P.shape[:2]), np.broadcast_to(round_, P.shape[:2])).reshape(-1, 2), 1., closed=True, flip=True)

    def tufts(self, mesh, both, high):
        """The crest: crown feathers half raised, longest at the back of the head."""
        rng = np.random.default_rng(12); X, Y = np.meshgrid(A(0, .5, 1), A(-1, 0, 1), indexing='ij')
        for k in range(34 if high else 9):
            f = (k + .5) / (34 if high else 9); z = .0985 - f * .0240; side = float(rng.uniform(-1, 1)); probe = np.stack([np.full(200, side * .0062, F), np.linspace(.070, .040, 200, dtype=F), np.full(200, z, F)], 1); top = probe[int(np.argmax(self.field(probe) < 0))]
            lift = .26 + .40 * np.sin(np.pi * min(1, f * 1.15)) + rng.uniform(-.08, .08); dir = unit(A(side * .22, lift, -1)); across = unit(np.cross(unit(A(side * .5, 1, 0)), dir)); L = (.0075 + .0065 * np.sin(np.pi * min(1, .15 + f * .8))) * rng.uniform(.85, 1.1)
            q = top - A(0, .0010, 0) + dir * (X * L)[..., None] + across * (Y * np.where(X > .9, .0007, np.where(X < .1, .0015, .0025)))[..., None] - A(0, 1, 0) * (.14 * X ** 2 * L)[..., None] - A(0, 1, 0) * (np.abs(Y) * .0004)[..., None]
            for face in (True, False): mesh.grid(both(q.astype(F)), self.uv('tuft', X, .5 + Y * np.where(X > .9, .14, np.where(X < .1, .3, .5))).reshape(-1, 2), float(rng.uniform(.85, 1.05)), flip=face)
