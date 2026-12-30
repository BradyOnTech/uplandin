"""The Hungarian (grey) partridge, cock: a round grey bird with a burnt orange face, barred flanks and a dark horseshoe."""
import numpy as np
from form import A, F, lump, mix, outline, round_loop, smin, step
from plumage import band, ink, loose, noise, noise2, quill, tint
from ringneck import CELLS, full
from bobwhite import Bird as Bobwhite

DARK, CREAM, WHITE, BUFF = ink(0x2c221b), ink(0xddcfae), ink(0xd9d4c8), ink(0xb3a081)
ORANGE, EMBER, RUST, LIVER = ink(0xa9714b), ink(0x93593a), ink(0x74432f), ink(0x40241c)
GREY, BLUE, PALE = ink(0x8b8d8e), ink(0x949a9f), ink(0xb7b4ab)
OLIVE, DRAB, BROWN, UMBER = ink(0x83775f), ink(0x746a58), ink(0x6f5941), ink(0x4d3c2d)
# The face from the side (z, y): orange over the bill, round the eye, back in a brow, and down the throat.
MASK = round_loop([(.1085, .0445), (.1040, .0484), (.0985, .0497), (.0920, .0505), (.0850, .0502), (.0785, .0480), (.0735, .0446), (.0728, .0424), (.0785, .0448), (.0838, .0462), (.0868, .0446), (.0866, .0408), (.0838, .0368), (.0812, .0322), (.0806, .0270), (.0835, .0222), (.0890, .0196), (.0960, .0190), (.1060, .0220), (.1110, .0330), (.1080, .0400)])


class Bird(Bobwhite):
    SCALE = 1.12
    SPAN, CHORD, SECONDARY, SHOULDER = .15376 / 1.12, .94 / 1.12, .088, tuple(v / 1.12 for v in (.0366, .01888, .03136))
    TAIL = dict(long=(.056, .056, .055, .053, .050, .045), wide=.0074, gap=.0024, closed=.034, open=.20, roof=.50, bow=.08)
    NECK = [(.046, .0170, .0225), (.060, .0266, .0178), (.073, .0352, .0146), (.085, .0408, .0134)]
    PROUD, DOWNY, BARBS = (.026, .036), .12, .45
    LOOSE = (('mantle', .030, .7, 61, .25), ('flank', .00, -.30, 62, .15), ('breast', .046, -.10, 63, .3), ('rump', -.070, .85, 64, .5), ('rust', -.072, .52, 65, .5), ('dark', -.02, -.95, 66, .6))
    LOOSE_H = {}
    BASE = (.44, .42, .38)
    FOLD = (.76, .0070)
    FACE, THIGH = ORANGE * .9, (ink(0xc0b8a8), ink(0xa79d8c), ink(0xd3ccbd))
    HORN = dict(bill=(0x8f979a, 0x788084, 0xa9b0b0), shank=(0x8a766a, 0x73625a), toe=(0x7a685e, 0x62544c), iris=(0x2e1b12, 0x45291a, 0x180c08))
    LEG, BEAK = .86, (.0056, .0064, .0046, .0148, .0074)
    STRAY = (
        (-.084, -.058, .50, 2, .35, 'rump', 1.40, .08), (-.084, -.056, -.20, .40, .45, 'rust', 1.45, .10), (-.084, -.055, -2, -.20, .55, 'vent', 1.40, .11),
        (-.010, .024, .55, .85, .22, 'mantle', 1.20, .08), (.026, .040, .40, .80, .25, 'mantle', 1.25, .10))

    def __init__(self):
        super().__init__(); s, t = np.meshgrid(np.linspace(.70, .98, 90, dtype=F), np.linspace(.12, .44, 90, dtype=F)); P = self.skin.at(s.ravel(), t.ravel())
        near = int(np.argmin(np.linalg.norm(P - (self.eye * A(-1, 1, 1) - A(0, .0062, 0)), axis=1))); self.LID = (float(s.ravel()[near]), float(t.ravel()[near]))

    def skull(self, P):
        """A small round head, flat over the crown, on a slim neck."""
        head = lump(P, (0, .0422, .0880), (.0132, .0132, .0160), .05); head = smin(head, lump(P, (0, .0436, .0990), (.0090, .0080, .0084), .15), .006)
        head = smin(head, lump(P, (0, .0502, .0850), (.0094, .0066, .0136), -.05), .007)
        head = smin(head, lump(P, (.0070, .0380, .0858), (.0056, .0078, .0096)), .005); head = smin(head, lump(P, (0, .0335, .0905), (.0094, .0076, .0108), .20), .006)
        return -smin(-head, lump(P, (.0156, self.EYE[1], self.EYE[0]), (.0030, .0036, .0042)), .0018)

    @staticmethod
    def pepper(q, count):
        """The fine dark cross lines all over a partridge's grey."""
        a = np.abs(q.u); f = (q.v * count + a * a * .9 + (noise(q.v * 8 + np.sign(q.u) * 5, q.h * 9) - .5) * .7 + (noise(a * 6 + q.v * 3, q.h2 * 7) - .5) * .7) % 1
        return band(f, .5, .13, .12) * step(.22, .50, noise2(q.v * 7 + q.h * 30, q.u * 4, 6))

    def hood(self, q, under):
        P = q.P; shake = (q.strand - .5) * .0014; z = P[:, 2] + shake + (q.h - .5) * .0010; y = P[:, 1] + (q.h2 - .5) * .0010; n = len(z); a = np.abs(q.u); of = lambda c: np.tile(c, (n, 1)).astype(F); c = under
        # The crown is brown, each feather with a cream streak, and grey along its edge.
        over = y - np.interp(z, (.058, .067, .075, .083, .092, .1085), (.0415, .0440, .0470, .0492, .0496, .0470)); crown = step(-.0004, .0018, over) * step(.0600, .0740, z + (q.h - .5) * .004); top = tint(of(mix(BROWN, UMBER, .25 + .5 * q.h)), GREY, step(.0050, .0015, over) * .75); top = tint(top, CREAM, step(.30, .10, a) * step(.25, .5, q.v) * step(.0014, .0034, over) * .62); c = tint(c, top, crown)
        # The ear: a brown patch behind the eye, streaked paler.
        ear = step(1.25, .60, ((z - .0795) / .0066) ** 2 + ((y - .0405) / .0050) ** 2 + (q.strand - .5) * .4); c = tint(c, tint(of(mix(BROWN, GREY, .25 + .3 * q.h)), CREAM, step(.28, .10, a) * step(.3, .6, q.v) * .35), ear * .85)
        mask = outline(z, y, MASK); face = mix(ORANGE, EMBER, .15 + .45 * q.h); warm = tint(of(face), ink(0xbd8c66), step(.034, .024, y) * .45 + step(.7, 1, q.e) * .15); c = tint(c, warm, step(.0009, -.0009, mask) * .97)
        return c, np.full(n, .25, F)

    def contour(self, q):
        z, up, h, e, u, v = q.z, q.up, q.h, q.e, q.u, q.v; n = len(u); au = np.abs(u); on = lambda k: np.full(n, float(k), F); of = lambda c: np.tile(c, (n, 1)).astype(F); P = q.__dict__.get('P'); jag = (h - .5) * .007; y = q.__dict__.get('y', float(self.middle(z)) + up * .040); wob = up + (h - .5) * .16
        back = float(step(.14, .46, wob)); hem = step(.72, .98, e); pepper = self.pepper(q, 7.5)
        # Neck and breast: blue grey, peppered.
        grey = tint(of(mix(BLUE, GREY, .2 + .7 * h)), PALE, hem * .35); grey = tint(grey, mix(OLIVE, BROWN, .3), on(back * .75 + .22 * float(step(-.25, .3, wob)) * (1 - back))); grey = tint(grey, DARK, pepper * .40)
        if back < .5 or z > .046 + jag:
            if P is not None and z + (float(P[:, 1].mean()) - .020) * .42 > .0600: return self.hood(q, grey)
        if back > .5:
            # The back: olive brown, peppered, each feather crossed near its tip by a dark wavy bar with rust behind it.
            rear = float(step(-.010, -.058, z + jag)); c = of(mix(mix(OLIVE, GREY, .25 + .25 * h), DRAB, .50 + .25 * rear) * .95); c = tint(c, DARK, pepper * .36); c = tint(c, grey, on(float(step(.95, .50, back)) * .55 + .35 * float(step(.030, .050, z + jag)))); wave = v + .20 * au ** 2 + (noise(u * 3 + h * 20, 5) - .5) * .13
            c = tint(c, RUST, band(wave, .735, .022, .05) * (.12 + .30 * rear) * (.5 + q.h2)); c = tint(c, DARK, band(wave, .82, .012, .035) * (.42 + .30 * h) * step(.12, .32, noise2(u * 2.5 + h * 30, q.h2 * 20, 9))); return tint(c, mix(PALE, BUFF, .6), step(.90, 1.0, wave) * .30), on(.26)
        side = float(step(-.90, -.74, wob) * step(.44, .30, wob))
        if P is not None and up < -.20 and -.046 < z < .052:
            # The horseshoe low on the breast, white where it opens.
            x, zz = np.abs(P[:, 0]) + (q.strand - .5) * .0016, P[:, 2] + (h - .5) * .0030 + (q.strand - .5) * .0016; ring = np.hypot((zz - .0070) / .0255, x / .0270); shoe = step(1.06, .94, ring) * (1 - step(.0010, -.0020, zz) * step(.0135, .0100, x)) * step(-.0190, -.0140, zz)
        else: shoe = on(0)
        belly = step(-.62, -.86, on(wob)) * float(step(.016, -.004, z + jag)); vent = float(step(-.044, -.060, z + jag)); c = tint(grey, mix(WHITE, CREAM, .25 + .3 * h), np.clip(belly + vent * step(.1, -.2, on(wob)), 0, 1) * .85)
        if side > .5 and -.056 + jag < z < .040 + jag:
            # The flanks: grey, a broad chestnut bar on every feather that all but meets the next, split by a cream shaft.
            c = tint(c, PALE, on(.20))
            if P is not None: at = ((P[:, 2] + (P[:, 1] + .015) * .22 + (h - .5) * .0046 + au ** 2 * .0016 + (q.strand - .5) * .0010) / .0136) % 1; bar = band(at, .50, .17 + .09 * q.h2, .07)
            else: bar = band(v + .1 * au ** 2, .66, .13, .05)
            c = tint(c, mix(RUST, EMBER, h * .45), bar * float(step(-.84, -.62, wob)) * (.90 if h2_(q) > .12 else .3)); c = tint(c, CREAM, step(.075, .035, au) * step(.30, .45, v) * step(.98, .9, v) * .50 * float(q.h2 > .3))
        if vent > .5: c = tint(c, BUFF, step(.5, .1, v) * .35); c = tint(c, DARK, step(.20, .08, au) * step(.4, .6, v) * .30)
        c = tint(c, mix(LIVER, RUST, .10 + .25 * h), shoe * .97); return c, on(.25)

    def face(self, sheet):
        """Dark lids, and a little red skin behind the eye."""
        P = sheet.P; x, y, z = np.abs(P[..., 0]), P[..., 1], P[..., 2]; ahead = (z > .080) * (x > .005); r = np.hypot(z - self.EYE[0], (y - self.EYE[1]) * 1.1)
        spot = step(1.1, .8, ((z - .0862) / .0024) ** 2 + ((y - .0428) / .0013) ** 2) * ahead; sheet.colour = tint(sheet.colour, ink(0x96321f), spot * .4); sheet.colour = tint(sheet.colour, full(ink(0x2a1a12), z), step(.0044, .0038, r) * ahead)

    def paint(self):
        self.coat(); C = CELLS; put = lambda name, art: self.atlas.set(C[name], *art)

        def streak(c, q, wide=.075, start=.18):
            """The cream line down the shaft that every feather of the wing carries."""
            return tint(c, CREAM, step(wide * 1.5, wide * .7, np.abs(q.u)) * step(start, start + .15, q.v) * step(.99, .92, q.v) * (.35 + .6 * q.h))

        def covert(q):
            # Brown and olive, blotched dark, crossed with buff, and a cream shaft.
            a = np.abs(q.u); c = tint(full(mix(BROWN, OLIVE, np.clip(.15 + q.h * .7, 0, 1)), q.u), DARK, self.pepper(q, 6) * .35); blot = step(.44, .60, noise2(q.u * 1.7 + q.h * 40, q.v * 3.2, 3) - .20 * step(.75, 1, a)) * step(.25, .45, q.v); c = tint(c, UMBER, blot * .80); c = tint(c, RUST, step(.5, .9, noise2(q.v * 3 + q.h * 9, q.u * 2, 8)) * .30)
            return streak(tint(c, BUFF, step(.86, .98, q.e) * .55), q, .085), np.full(len(q.u), .26, F)
        lining = lambda q: (tint(full(mix(ink(0xbdb7aa), ink(0xa49d90), q.h), q.u), CREAM, step(.7, 1, q.e) * .4), np.full(len(q.u), .20, F))
        self.quilt('covert', .145, .044, .0155, covert, 11, thick=.030, hairy=.25, slim=.44); self.quilt('lining', .145, .039, .0120, lining, 13)

        def flight(base, bars, bold):
            def paint(q):
                # Dusky quills, crossed with buff bars broken at the shaft.
                a = np.abs(q.u); c = tint(full(base, q.u), base * .78, step(.45, .05, a) * .35); f = (q.v * bars + a * .55 + (noise(q.v * 22 + np.sign(q.u) * 7, 4) - .5) * .35) % 1; c = tint(c, BUFF, band(f, .5, .12, .10) * step(.10, .30, a) * step(.10, .22, q.v) * bold); return tint(c, ink(0xa3947a), step(.88, .99, a) * .4), .27
            return paint
        for i in (0, 1):
            put(f'primary{i}', quill(C[f'primary{i}'], .076, .0088, flight(mix(ink(0x5d5246), ink(0x544a3f), i), 8, .80), 21 + i))
            put(f'secondary{i}', quill(C[f'secondary{i}'], .074, .0088, flight(mix(ink(0x6a5a47), ink(0x5f5140), i), 8, .62), 31 + i))
        put('under', quill(C['under'], .076, .0088, flight(ink(0x9a9387), 8, .30), 43))

        def broad(q):
            a = np.abs(q.u); c = tint(full(mix(BROWN, OLIVE, .45), a), UMBER, step(.46, .62, noise2(q.v * 8, q.u * 1.8, 3)) * .75); c = tint(c, BUFF, band((q.v * 7 + a * .6 + (noise(q.v * 20, 4) - .5) * .4) % 1, .5, .07, .08) * .60); return streak(tint(c, BUFF, step(.86, .97, a) * .45), q, .042, .05), .28
        put('tertial', quill(C['tertial'], .062, .0110, broad, 41)); put('greater', quill(C['greater'], .033, .0066, broad, 45)); put('guard', quill(C['guard'], .028, .0055, lambda q: (tint(full(ink(0x655847), q.u), BUFF, step(.65, .95, np.abs(q.u)) * .5), .26), 47))

        def tail(rust):
            def paint(q):
                # The middle pair is barred like the back; the rest are fox red with a pale tip.
                a = np.abs(q.u); red = tint(full(ink(0x85513a), a), ink(0x6b3d2b), step(.5, .1, a) * .4); plain = tint(full(DRAB, a), DARK, band((q.v * 9 + a * .5 + (noise(q.v * 24, 4) - .5) * .5) % 1, .5, .10, .10) * .60); plain = tint(plain, BUFF, band((q.v * 9 + a * .5 + .3) % 1, .5, .07, .08) * .5)
                c = tint(plain, red, full(1., a)[..., 0] * rust); c = tint(c, DARK, band(q.v, .90, .02, .03) * .5 * rust); return tint(c, mix(PALE, CREAM, .4), step(.93, .98, q.v + (q.strand - .5) * .03) * .7), .27
            return paint
        for name, rust, seed in (('tail0', 0, 51), ('tail1', .95, 53), ('tail2', 1, 55)): put(name, quill(C[name], .056, .0074, tail(rust), seed, slant=1.0))
        put('tuft', loose(C['tuft'], .014, .0030, lambda q: (full(GREY, q.u), .26), 67, .4)); put('vent', loose(C['vent'], .020, .0068, lambda q: (tint(full(mix(BUFF, PALE, .55), q.u), WHITE, step(.6, 1, q.e) * .5), .24), 68, .7)); return self.finish()

    def tufts(self, mesh, both, high): pass


def h2_(q): return q.__dict__.get('h2', .5)
