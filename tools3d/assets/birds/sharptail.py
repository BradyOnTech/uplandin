"""The sharp-tailed grouse in fall: tawny and black above, white below with brown arrowheads, spotted wings, a white tail with two long middle feathers."""
import numpy as np
from form import A, F, mix, step
from plumage import band, ink, loose, noise, noise2, quill, tint
from ringneck import CELLS, full
from grouse import Grouse

BLACK, SEPIA, BROWN, TAWNY = ink(0x211812), ink(0x43321f), ink(0x6a5238), ink(0x937049)
BUFF, CREAM, WHITE, DUSK = ink(0xbca47c), ink(0xd8cbb0), ink(0xe4dfd2), ink(0x5c5146)


class Bird(Grouse):
    TAIL = dict(long=(.072, .056, .047, .043, .038, .034), wide=.0066, gap=.0022, closed=.030, open=.17, roof=.45, bow=.05)
    BASE, FACE, THIGH = (.50, .44, .34), BUFF * .9, (ink(0xcdc0a6), ink(0xb5a68a), WHITE)
    HORN = dict(bill=(0x4a4036, 0x2f2822, 0x6a5d4d), shank=(0xb7a88d, 0xa4957b), toe=(0x7c6e5c, 0x5d5244), iris=(0x3a2616, 0x573a22, 0x1c1009))
    COMB = (ink(0xb98a2c), .0011)

    def hood(self, q, under):
        P = q.P; shake = (q.strand - .5) * .0010; z = P[:, 2] + shake + (q.h - .5) * .0008; y = P[:, 1] + (q.h2 - .5) * .0008; n = len(z); a = np.abs(q.u); v = q.v; of = lambda c: np.tile(c, (n, 1)).astype(F); head = step(.072, .080, z)
        c = tint(under, of(mix(CREAM, BUFF, .25 + .4 * q.h)), head)
        # Crown: brown, each feather barred black and tipped buff; a pale brow under it, then the dark line behind the eye.
        over = y - np.interp(z, (.060, .070, .080, .092, .1085), (.0415, .0458, .0482, .0486, .0462)); crown = step(-.0002, .0012, over) * step(.064, .074, z); top = tint(of(mix(BROWN, TAWNY, q.h * .5)), BLACK, band(v, .60, .16, .06) * .85); top = tint(top, BUFF, step(.84, .95, v) * .75); c = tint(c, top, crown)
        brow = step(.0022, .0008, np.abs(over + .0016)) * step(.070, .078, z) * step(.107, .100, z); c = tint(c, mix(CREAM, WHITE, .4), brow * .85)
        line = np.interp(z, (.070, .080, .0915, .104), (.0405, .0425, .0437, .0425)); dark = step(.0022, .0010, np.abs(y - line)) * step(.0700, .0760, z) * step(.1060, .1030, z); c = tint(c, SEPIA, dark * (.85 - .45 * step(.088, .094, z)))
        # Cheek and throat: pale, flecked, a darker smudge below the ear.
        cheek = step(.0405, .0385, y) * head; fleck = band(v, .72, .10, .06) * step(.55, .30, a) * (.75 * step(.030, .036, y) + .25); c = tint(c, SEPIA, cheek * fleck * .85); smudge = step(1.2, .6, ((z - .0835) / .0060) ** 2 + ((y - .0345) / .0026) ** 2 + (q.strand - .5) * .5); c = tint(c, BROWN, smudge * .55)
        return tint(c, WHITE, step(.0340, .0310, y) * step(.082, .088, z) * .55), np.full(n, .24, F)

    def contour(self, q):
        z, up, h, e, u, v = q.z, q.up, q.h, q.e, q.u, q.v; n = len(u); au = np.abs(u); on = lambda k: np.full(n, float(k), F); of = lambda c: np.tile(c, (n, 1)).astype(F); P = q.__dict__.get('P'); jag = (h - .5) * .008; wob = up + (h - .5) * .24; rough = (noise(u * 3 + h * 20, 5) - .5) * .10 + (q.strand - .5) * .05
        neck = float(step(.040, .058, z + jag)); back = float(step(-.02, .30, wob + .10 * neck)); belly = float(step(-.52, -.84, wob) * step(.034, .004, z)); vent = float(step(-.046, -.062, z + jag)); rear = float(step(-.030, -.060, z + jag))
        if back > .5 and neck < .6:
            # Above: tawny, crossed with black and broken with cream, no two feathers alike.
            c = of(mix(TAWNY, BROWN, .25 + .55 * h)); r = v + .22 * au ** 1.6 + rough; bold = 1 - .55 * rear
            c = tint(c, BLACK, band(r, .62, .13, .05) * step(.15, .42, noise2(u * 1.5 + h * 30, v * 2, 3) + .15) * (.55 + .38 * bold)); c = tint(c, BLACK, band(r, .26, .07, .05) * .75); c = tint(c, SEPIA, step(.18, .06, au) * step(.2, .4, v) * .55)
            pale = float(q.h2 > .30); c = tint(c, mix(BUFF, CREAM, q.h2), step(.80, .88, r) * (.35 + .55 * pale)); c = tint(c, mix(CREAM, WHITE, .3), band(r, .44, .045, .035) * step(.20, .45, au) * pale * bold * .85); return c, on(.27)
        c = of(mix(CREAM, WHITE, float(step(.30, -.40, wob)) * (1 - .55 * neck) + .15 * h)); r = v + .55 * au ** 1.3 + rough
        if neck > .5 or z > .046:
            # Neck: cream with close dark scallops.
            c = tint(c, BUFF, on(.40 * float(step(-.2, .5, wob)) + .15)); c = tint(c, mix(SEPIA, BLACK, .3), band(r, .80, .13, .06) * step(1.0, .8, au) * (.80 + .12 * h)); c = tint(c, BROWN, step(.42, .2, v) * .5)
            if P is not None and z + (float(P[:, 1].mean()) - .020) * .42 > .0600: return self.hood(q, c)
            return c, on(.25)
        # Breast and flanks: a brown arrowhead on every white feather, big and crowded high up, small and few below.
        front = float(step(.004, .044, z)); high = float(step(-.70, -.05, wob)); bold = np.clip(.35 + .5 * high + .35 * front, 0, 1) * (1 - belly); arrow = band(v + .85 * au, .84, .04 + .05 * bold, .045) * step(.38 + .42 * bold, .24 + .38 * bold, au)
        c = tint(c, mix(SEPIA, BROWN, .35 + .4 * h), arrow * (.92 if q.h2 > .75 * belly + .10 else 0) * step(-.02, .10, on(bold))); c = tint(c, BROWN, band(r, .40, .08, .05) * high * (1 - vent) * .60); return tint(c, WHITE, on(vent * .5)), on(.24)

    def paint(self):
        self.coat(); C = CELLS; put = lambda name, art: self.atlas.set(C[name], *art)

        def covert(q):
            # Brown and tawny, a white drop at the tip of each.
            a = np.abs(q.u); c = full(mix(BROWN, TAWNY, np.clip(q.h * .8, 0, 1)), q.u); c = tint(c, SEPIA, band(q.v + .2 * a, .60, .12, .07) * .75); drop = step(1.15, .70, (q.u / (.34 + .20 * q.h)) ** 2 + ((q.v - .87) / .13) ** 2 + (q.strand - .5) * .4); c = tint(c, mix(CREAM, WHITE, .6), drop * (.92 if q.h2 > .34 else .12)); return tint(c, BUFF, band(q.v, .30, .05, .06) * .5), np.full(len(q.u), .26, F)
        lining = lambda q: (tint(full(mix(ink(0xd6d0c2), ink(0xc2baa9), q.h), q.u), WHITE, step(.7, 1, q.e) * .4), np.full(len(q.u), .20, F))
        self.quilt('covert', .150, .045, .0165, covert, 11, thick=.030, hairy=.25, slim=.44); self.quilt('lining', .150, .040, .0125, lining, 13)

        def flight(base, count, both, tip):
            def paint(q):
                # Dusky, with square white spots down the outer web, right across on the inner ones.
                a = np.abs(q.u); f = (q.v * count + a * .3 + (noise(q.v * 20 + np.sign(q.u) * 7, 4) - .5) * .25) % 1; c = tint(full(base, q.u), base * .78, step(.45, .05, a) * .35); outer = step(.12, .30, q.u) * step(1.02, .94, a) + step(.12, .30, -q.u) * both; c = tint(c, mix(CREAM, WHITE, .5), band(f, .5, .17, .08) * np.clip(outer, 0, 1) * step(.10, .20, q.v) * step(.97, .90, q.v) * .92); return tint(c, WHITE, step(.955, .98, q.v) * tip), .27
            return paint
        for i in (0, 1):
            put(f'primary{i}', quill(C[f'primary{i}'], .082, .0090, flight(mix(DUSK, ink(0x51473d), i), 8, 0, 0), 21 + i))
            put(f'secondary{i}', quill(C[f'secondary{i}'], .078, .0090, flight(mix(ink(0x64533f), ink(0x594a38), i), 6, .75, .9), 31 + i))
        put('under', quill(C['under'], .082, .0090, flight(ink(0xa39c8f), 7, .3, 0), 43))

        def broad(q):
            a = np.abs(q.u); r = q.v + .10 * a + (noise(q.v * 14 + np.sign(q.u) * 5, 4) - .5) * .04; f = (r * 5) % 1; c = tint(full(mix(BROWN, TAWNY, .45), a), BLACK, band(f, .35, .17, .06) * .82); c = tint(c, BUFF, band(f, .72, .08, .06) * .7); return tint(c, mix(CREAM, WHITE, .5), step(1.15, .7, (q.u / .55) ** 2 + ((q.v - .93) / .07) ** 2) * .92), .28
        put('tertial', quill(C['tertial'], .066, .0112, broad, 41)); put('greater', quill(C['greater'], .036, .0068, broad, 45)); put('guard', quill(C['guard'], .030, .0056, lambda q: (tint(full(DUSK, q.u), CREAM, band((q.v * 4) % 1, .5, .14, .08) * step(.2, .4, np.abs(q.u)) * .7), .26), 47))

        def tail(white):
            def paint(q):
                # The long middle pair barred black and tawny; the rest white, clouded brown along the shaft.
                a = np.abs(q.u); f = (q.v * 8 + a * .5 + (noise(q.v * 24, 4) - .5) * .5) % 1; bar = tint(full(mix(TAWNY, BUFF, .35), a), BLACK, band(f, .5, .20, .08) * .88); pale = tint(full(WHITE, a), CREAM, step(.5, 0, q.v) * .5); pale = tint(pale, BROWN, step(.50, .68, noise2(q.v * 16, q.u * 3, 9)) * step(.75, .3, a) * step(.9, .6, q.v) * (.65 if white < 1 else .15)); return tint(bar, pale, full(1., a)[..., 0] * min(1, white * 1.12)), .26
            return paint
        for name, white, seed in (('tail0', 0, 51), ('tail1', .85, 53), ('tail2', 1, 55)): put(name, quill(C[name], .060, .0070, tail(white), seed, slant=1.0))
        put('tuft', loose(C['tuft'], .014, .0030, lambda q: (tint(tint(full(BROWN, q.u), BLACK, band(q.v, .55, .2, .1) * .85), BUFF, step(.8, .95, q.v) * .8), .26), 67, .5)); put('vent', loose(C['vent'], .020, .0068, lambda q: (tint(full(WHITE, q.u), BROWN, step(.16, .06, np.abs(q.u)) * step(.5, .7, q.v) * .4), .24), 68, .7)); return self.finish()

    def tufts(self, mesh, both, high):
        """A short crest, half raised, over the back of the crown."""
        rng = np.random.default_rng(12); X, Y = np.meshgrid(A(0, .5, 1), A(-1, 0, 1), indexing='ij'); from form import unit
        for k in range(26 if high else 7):
            f = (k + .5) / (26 if high else 7); z = .0945 - f * .0200; side = float(rng.uniform(-1, 1)); probe = np.stack([np.full(200, side * .0056, F), np.linspace(.070, .040, 200, dtype=F), np.full(200, z, F)], 1); top = probe[int(np.argmax(self.field(probe) < 0))]
            dir = unit(A(side * .20, .18 + .30 * np.sin(np.pi * min(1, f * 1.1)) + rng.uniform(-.06, .06), -1)); across = unit(np.cross(unit(A(side * .5, 1, 0)), dir)); L = (.0070 + .0060 * f) * rng.uniform(.85, 1.1); taper = np.where(X > .9, .0007, np.where(X < .1, .0014, .0023))
            q = top - A(0, .0009, 0) + dir * (X * L)[..., None] + across * (Y * taper)[..., None] - A(0, 1, 0) * (.10 * X ** 2 * L + np.abs(Y) * .0004)[..., None]
            for face in (True, False): mesh.grid(both(q.astype(F)), self.uv('tuft', X, .5 + Y * np.where(X > .9, .14, np.where(X < .1, .3, .5))).reshape(-1, 2), float(rng.uniform(.85, 1.05)), flip=face)
