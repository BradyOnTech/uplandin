"""The greater prairie chicken, cock, in fall: barred brown and buff from neck to vent, dark plumes laid down his neck, a short black tail."""
import numpy as np
from form import A, F, mix, step, unit
from plumage import band, ink, loose, noise, noise2, quill, tint
from ringneck import CELLS, full
from grouse import Grouse

BLACK, SEPIA, BROWN, UMBER = ink(0x1f1712), ink(0x3d2c1e), ink(0x5e4631), ink(0x7d6044)
BUFF, CREAM, WHITE, DUSK = ink(0xb79d77), ink(0xd0c0a2), ink(0xddd5c4), ink(0x5b4e42)


class Bird(Grouse):
    TAIL = dict(long=(.053, .054, .054, .052, .048, .044), wide=.0082, gap=.0026, closed=.034, open=.20, roof=.50, bow=.08)
    BASE, FACE, THIGH = (.40, .32, .24), BUFF * .9, (ink(0xb9a27f), ink(0xa18a69), CREAM)
    HORN = dict(bill=(0x50443a, 0x352c25, 0x70614f), shank=(0xad9672, 0x99835f), toe=(0xa07c4c, 0x7d6039), iris=(0x3a2616, 0x573a22, 0x1c1009))
    COMB = (ink(0xc07a2a), .0017)

    @staticmethod
    def row(P, h, strand):
        """How far back a place is, following the way the bars run round the bird: upright on the flank, level across the breast."""
        z, y = P[:, 2], P[:, 1]; return z + y * (.20 + .45 * step(-.010, .078, z)) + (h - .5) * .0011 + (strand - .5) * .0004 + (noise(np.abs(P[:, 0]) * 260 + 3, np.floor(z * 60)) - .5) * .0003

    def hood(self, q, under):
        P = q.P; shake = (q.strand - .5) * .0010; z = P[:, 2] + shake + (q.h - .5) * .0008; y = P[:, 1] + (q.h2 - .5) * .0008; n = len(z); a = np.abs(q.u); v = q.v; of = lambda c: np.tile(c, (n, 1)).astype(F); head = step(.073, .081, z); c = tint(under, of(mix(CREAM, BUFF, .35 + .35 * q.h)), head)
        over = y - np.interp(z, (.060, .070, .080, .092, .1085), (.0410, .0452, .0476, .0482, .0458)); crown = step(-.0002, .0012, over) * step(.064, .074, z); top = tint(of(mix(SEPIA, BROWN, q.h * .6)), BLACK, band(v, .58, .18, .06) * .75); top = tint(top, BUFF, step(.86, .96, v) * .60); c = tint(c, top, crown)
        line = np.interp(z, (.068, .080, .0915, .106), (.0400, .0424, .0432, .0418)); dark = step(.0027, .0014, np.abs(y - line)) * step(.0670, .0730, z) * step(.1075, .1040, z); c = tint(c, SEPIA, dark * .90)
        jaw = step(.0018, .0007, np.abs(y - np.interp(z, (.076, .088, .100), (.0322, .0350, .0385)))) * step(.0750, .0790, z) * step(.1010, .0980, z); c = tint(c, BROWN, jaw * .70); throat = step(.0335, .0310, y) * step(.080, .086, z); return tint(c, mix(CREAM, WHITE, .3), throat * .75), np.full(n, .24, F)

    def contour(self, q):
        z, up, h, e, u, v = q.z, q.up, q.h, q.e, q.u, q.v; n = len(u); au = np.abs(u); on = lambda k: np.full(n, float(k), F); of = lambda c: np.tile(c, (n, 1)).astype(F); P = q.__dict__.get('P'); jag = (h - .5) * .008; wob = up + (h - .5) * .20; rough = (noise(u * 3 + h * 20, 5) - .5) * .10 + (q.strand - .5) * .05
        neck = float(step(.044, .060, z + jag)); back = float(step(.12, .42, wob)); belly = float(step(-.60, -.92, wob) * step(.030, .000, z)); vent = float(step(-.050, -.064, z + jag) * step(.10, -.20, wob)); rear = float(step(-.030, -.060, z + jag))
        if back > .5 and neck < .5:
            # Above: brown, each feather with black shoulders and two broken buff bars.
            c = of(mix(BROWN, UMBER, .20 + .60 * h)); r = v + .18 * au ** 1.6 + rough; c = tint(c, BLACK, band(r, .60, .15, .05) * (.60 + .30 * step(.35, .6, noise2(u * 1.5 + h * 30, v * 2, 3)))); c = tint(c, BLACK, band(r, .20, .08, .05) * .70)
            some = step(.30, .55, noise2(u * 2 + h * 40, v * 3, 7)); c = tint(c, mix(BUFF, CREAM, q.h2 * .5), band(r, .41, .045, .04) * step(.08, .25, au) * some * .75); return tint(c, mix(BUFF, CREAM, .5 * q.h2), band(r, .86, .05, .04) * (.45 + .40 * some) * (1 - .3 * rear)), on(.27)
        # Everything else is barred, brown on buff, each bar running on from feather to feather.
        gap = .0074 - .0016 * neck
        f = (self.row(P, h, q.strand) / gap) % 1 if P is not None else (v * 2 + .12 * au + rough) % 1
        pale = mix(mix(BUFF, CREAM, .25 + .4 * h), WHITE, float(step(-.1, -.7, wob)) * .35); dark = mix(mix(BROWN, UMBER, .15 + .45 * h), SEPIA, .45 * float(step(-.5, .3, wob)) + .15 * neck); c = tint(of(pale), dark, band(f, .5, .235 - .05 * belly, .055) * (.94 - .45 * belly)); c = tint(c, BUFF, step(.35, .05, v) * .25)
        if P is not None and z + (float(P[:, 1].mean()) - .020) * .42 > .0600: return self.hood(q, c)
        return tint(c, WHITE, on(vent * .75)), on(.25)

    def paint(self):
        self.coat(); C = CELLS; put = lambda name, art: self.atlas.set(C[name], *art)

        def covert(q):
            # Brown, with buff bars that break into spots.
            a = np.abs(q.u); r = q.v + .15 * a; c = full(mix(BROWN, UMBER, np.clip(q.h * .8, 0, 1)), q.u); c = tint(c, BLACK, band(r, .62, .13, .06) * .75); some = step(.34, .56, noise2(q.u * 2.4 + q.h * 40, q.v * 2 + q.h2 * 9, 7)); c = tint(c, mix(BUFF, CREAM, q.h2 * .6), band(r, .88, .06, .05) * (.25 + .65 * some)); return tint(c, BUFF, band(r, .40, .045, .05) * step(.1, .3, a) * some * .6), np.full(len(q.u), .26, F)
        lining = lambda q: (tint(full(mix(ink(0xc9c0ae), ink(0xb1a692), q.h), q.u), WHITE, step(.7, 1, q.e) * .4), np.full(len(q.u), .20, F))
        self.quilt('covert', .150, .045, .0165, covert, 11, thick=.030, hairy=.25, slim=.44); self.quilt('lining', .150, .040, .0125, lining, 13)

        def flight(base, count, both, tip):
            def paint(q):
                a = np.abs(q.u); f = (q.v * count + a * .3 + (noise(q.v * 20 + np.sign(q.u) * 7, 4) - .5) * .25) % 1; c = tint(full(base, q.u), base * .78, step(.45, .05, a) * .35); outer = step(.30, .50, q.u) + step(.25, .45, -q.u) * both; c = tint(c, mix(BUFF, CREAM, .7), band(f, .5, .13, .08) * np.clip(outer, 0, 1) * step(.10, .20, q.v) * step(.97, .88, q.v) * .88); return tint(c, CREAM, step(.965, .985, q.v) * tip), .27
            return paint
        for i in (0, 1):
            put(f'primary{i}', quill(C[f'primary{i}'], .082, .0090, flight(mix(DUSK, ink(0x51453a), i), 8, 0, 0), 21 + i))
            put(f'secondary{i}', quill(C[f'secondary{i}'], .078, .0090, flight(mix(ink(0x5e4c3a), ink(0x534333), i), 6, .55, .7), 31 + i))
        put('under', quill(C['under'], .082, .0090, flight(ink(0x9b9282), 7, .3, 0), 43))

        def broad(q):
            a = np.abs(q.u); r = q.v + .10 * a + (noise(q.v * 14 + np.sign(q.u) * 5, 4) - .5) * .04; f = (r * 5) % 1; c = tint(full(mix(BROWN, UMBER, .5), a), BLACK, band(f, .34, .17, .06) * .80); return tint(c, mix(BUFF, CREAM, .5), band(f, .74, .09, .06) * step(.05, .2, a) * .85), .28
        put('tertial', quill(C['tertial'], .066, .0112, broad, 41)); put('greater', quill(C['greater'], .036, .0068, broad, 45)); put('guard', quill(C['guard'], .030, .0056, lambda q: (tint(full(DUSK, q.u), BUFF, band((q.v * 4) % 1, .5, .13, .08) * step(.2, .4, np.abs(q.u)) * .7), .26), 47))

        def tail(black):
            def paint(q):
                # The middle pair barred like the back; the rest blackish with a thin pale tip.
                a = np.abs(q.u); f = (q.v * 7 + a * .5 + (noise(q.v * 24, 4) - .5) * .5) % 1; bar = tint(full(BROWN, a), BLACK, band(f, .5, .20, .08) * .80); bar = tint(bar, BUFF, band((f + .45) % 1, .5, .07, .06) * .75); deep = tint(full(ink(0x33271e), a), ink(0x241b15), step(.5, .1, a) * .5); return tint(tint(bar, deep, full(1., a)[..., 0] * black), CREAM, step(.955, .985, q.v + (q.strand - .5) * .02) * .75), .27
            return paint
        for name, black, seed in (('tail0', 0, 51), ('tail1', .95, 53), ('tail2', 1, 55)): put(name, quill(C[name], .049, .0080, tail(black), seed, slant=1.0))
        put('tuft', loose(C['tuft'], .034, .0036, lambda q: (tint(full(mix(BLACK, SEPIA, .35), q.u), BUFF, step(.30, .10, np.abs(q.u)) * step(.05, .2, q.v) * step(.6, .3, q.v) * .30), .27), 67, .25)); put('vent', loose(C['vent'], .020, .0068, lambda q: (tint(full(WHITE, q.u), BROWN, band(q.v, .70, .08, .06) * .45), .24), 68, .7)); return self.finish()

    def tufts(self, mesh, both, high):
        """The pinnae: long dark feathers from behind the ears, laid back down the neck as he wears them out of spring."""
        X, Y = np.meshgrid(A(0, .3, .65, 1) if high else A(0, .5, 1), A(-1, 0, 1), indexing='ij'); count = 5 if high else 3
        for sign in (1, -1):
            for k in range(count):
                f = k / (count - 1); z0, y0 = .0752 - .0010 * f, .0402 - .0052 * f; L = .0315 - .0125 * f; line = [(z0 - L * t, y0 - L * (.56 + .22 * f) * t - L * .10 * t * t) for t in X[:, 0]]; rows = []
                for (z, y), t in zip(line, X[:, 0]):
                    probe = np.stack([np.linspace(.050, 0, 260, dtype=F), np.full(260, y, F), np.full(260, z, F)], 1); hit = probe[int(np.argmax(self.field(probe) < 0))]; g = self.facing(hit * A(1, 1, 1))[0]; rows.append((hit, g))
                p = np.stack([r[0] for r in rows]); g = np.stack([r[1] for r in rows]); way = unit(np.gradient(p, axis=0)); across = unit(np.cross(g, way)); wide = np.interp(X[:, 0], (0, .3, .65, 1), (.0010, .0018, .0016, .0003)); q = p[:, None] + across[:, None] * (Y * wide[:, None])[..., None] + g[:, None] * (.0005 + .0018 * X + .0004 * k - np.abs(Y) * .0005)[..., None]; q[..., 0] *= sign
                mesh.grid(both(q.astype(F)), self.uv('tuft', X, .5 + Y * .5 * (wide / .0018)[:, None]).reshape(-1, 2), .95, flip=sign < 0)
