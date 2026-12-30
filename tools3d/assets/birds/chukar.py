"""The chukar: the bobwhite's frame, bigger, smoother and longer in the neck, in slate and rose with barred flanks."""
import numpy as np
from form import A, F, lump, mix, outline, round_loop, smin, spline, step
from plumage import band, ink, loose, noise, noise2, quill, tint
from ringneck import CELLS, full
from bobwhite import Bird as Bobwhite

BLACK, CREAM, WHITE, CHESTNUT = ink(0x191514), ink(0xe2d2ae), ink(0xe9e2d0), ink(0x7a3d20)
SLATE, BLUE, ROSE, SAND, UMBER = ink(0x85878a), ink(0x8d949b), ink(0x947f76), ink(0x94816f), ink(0x6f6156)
BUFF, OCHRE, PALE, RED = ink(0xbf9d70), ink(0xa87c50), ink(0xb5aea6), ink(0xa3211a)
# The face from the side (z, y): the cream cheek and throat inside the necklace.
BIB = round_loop([(.1012, .0402), (.0965, .0398), (.0915, .0388), (.0868, .0368), (.0826, .0330), (.0800, .0280), (.0778, .0220), (.0752, .0150), (.0725, .0080), (.0710, -.0060), (.0900, -.0060), (.1080, .0100), (.1110, .0300), (.1070, .0395)])
STRIPE = ((.1085, .0452), (.1035, .0476), (.0975, .0486), (.0915, .0468), (.0865, .0432), (.0815, .0372))
BROW = ((.1015, .0520), (.0940, .0526), (.0870, .0508), (.0800, .0462), (.0755, .0405))


def along_line(z, y, line):
    """Distance in the plane from an open line, and how far down it the nearest place is."""
    best, where = np.full(z.shape, 1e3, F), np.zeros(z.shape, F)
    for i, ((z0, y0), (z1, y1)) in enumerate(zip(line, line[1:])):
        a, b = z1 - z0, y1 - y0; t = np.clip(((z - z0) * a + (y - y0) * b) / (a * a + b * b), 0, 1); d = np.hypot(z - z0 - a * t, y - y0 - b * t); near = d < best; best = np.where(near, d, best); where = np.where(near, (i + t) / (len(line) - 1), where)
    return best, where


class Bird(Bobwhite):
    SCALE = 1.13
    SPAN, CHORD, SECONDARY, SHOULDER = .15872 / 1.13, .98 / 1.13, .090, tuple(v / 1.13 for v in (.0348, .01792, .02856))
    TAIL = dict(long=(.067, .067, .066, .064, .061, .055), wide=.0076, gap=.0024, closed=.034, open=.19, roof=.50, bow=.08)
    NECK = [(.046, .0170, .0225), (.060, .0268, .0176), (.073, .0358, .0148), (.085, .0412, .0140)]
    PROUD, DOWNY, BARBS = (.026, .034), .10, .35
    LOOSE = (('mantle', .030, .7, 61, .25), ('flank', .00, -.30, 62, .15), ('breast', .046, -.10, 63, .3), ('rump', -.070, .85, 64, .5), ('rust', -.072, .52, 65, .5), ('dark', -.02, -.95, 66, .6))
    BASE = (.52, .48, .44)
    # The wing folds high, so the bars down the flank show below it.
    FOLD = (.70, .0085)
    FACE, THIGH = WHITE * .9, (ink(0xb79c78), ink(0x9f8a72), ink(0xc9b08a))
    HORN = dict(bill=(0xa22a20, 0x841d17, 0xb8523e), shank=(0xbd6250, 0xa04a3c), toe=(0xb85c4a, 0x964336), iris=(0x54281a, 0x7c3a22, 0x2a100a))
    LEG, BEAK = .92, (.0060, .0070, .0052, .0168, .0092)
    STRAY = (
        (-.084, -.058, .50, 2, .35, 'rump', 1.40, .08), (-.084, -.056, -.20, .40, .45, 'rust', 1.45, .10), (-.084, -.055, -2, -.20, .50, 'vent', 1.40, .11),
        (-.010, .024, .55, .85, .22, 'mantle', 1.20, .08), (.026, .040, .40, .80, .25, 'mantle', 1.25, .10))

    def __init__(self):
        super().__init__(); s, t = np.meshgrid(np.linspace(.70, .98, 90, dtype=F), np.linspace(.12, .44, 90, dtype=F)); P = self.skin.at(s.ravel(), t.ravel())
        # The lids wear the red skin painted just under the eye.
        near = int(np.argmin(np.linalg.norm(P - (self.eye * A(-1, 1, 1) - A(0, .0046, 0)), axis=1))); self.LID = (float(s.ravel()[near]), float(t.ravel()[near]))

    def skull(self, P):
        """A small smooth round head over a heavy bill."""
        head = lump(P, (0, .0425, .0880), (.0134, .0134, .0162), .05); head = smin(head, lump(P, (0, .0438, .0990), (.0092, .0084, .0086), .15), .006)
        head = smin(head, lump(P, (0, .0500, .0855), (.0096, .0070, .0136), -.05), .007)
        head = smin(head, lump(P, (.0072, .0380, .0860), (.0056, .0078, .0096)), .005); head = smin(head, lump(P, (0, .0340, .0905), (.0092, .0074, .0110), .20), .006)
        return -smin(-head, lump(P, (.0158, self.EYE[1], self.EYE[0]), (.0030, .0036, .0042)), .0018)

    def size(self, z, up): return float(spline(np.array([z]), (-.098, -.06, -.02, .02, .045, .060, .072, .090, .108), (.0140, .0140, .0125, .0108, .0088, .0070, .0055, .0040, .0030))[0])

    def hood(self, q, under):
        """Crown, stripe, cheek and necklace, over the colours of the neck."""
        P = q.P; shake = (q.strand - .5) * .0008; z = P[:, 2] + shake + (q.h - .5) * .0008; y = P[:, 1] + (q.h2 - .5) * .0007; n = len(z); of = lambda c: np.tile(c, (n, 1)).astype(F); x = np.abs(P[:, 0]); bib = outline(z - (x / .016) ** 2 * .0062 * step(.030, .012, y), y, BIB)
        crown = step(.0475, .0545, y) * step(.066, .080, z); c = tint(under, mix(SLATE, UMBER, .35 + .2 * q.h), crown * .75)
        brow, far = along_line(z, y, BROW); c = tint(c, WHITE, step(.0021, .0004, brow) * step(1, .5, far) * (.45 + .30 * step(0, .3, far)))
        ear = step(1.25, .55, ((z - .0808) / .0062) ** 2 + ((y - .0408 - (z - .0808) * .45) / .0034) ** 2 + (q.strand - .5) * .3); c = tint(c, mix(CHESTNUT, UMBER, .10 + .35 * q.h), ear * .90)
        line, far = along_line(z, y, STRIPE); wide = np.interp(far, (0, .25, .5, 1), (.0032, .0030, .0026, .0022)); c = tint(c, BLACK, step(wide + .0004, wide - .0004, line))
        # The necklace hangs just outside the cheek and closes low on the throat.
        hang = step(.0430, .0400, y); c = tint(c, BLACK, step(.0044, .0036, bib) * step(-.0010, -.0002, bib) * hang * step(.0985, .0960, z + (.030 - y) * .2)); c = tint(c, mix(CREAM, WHITE, .45 + .5 * step(.030, .040, y)[:, None]), step(.0004, -.0004, bib))
        spot = np.hypot(z - .1000, (y - .0372) * 1.2); return tint(c, BLACK, step(.0019, .0012, spot) * .9), np.full(n, .28, F)

    def contour(self, q):
        z, up, h, e, u, v = q.z, q.up, q.h, q.e, q.u, q.v; n = len(u); au = np.abs(u); on = lambda k: np.full(n, float(k), F); of = lambda c: np.tile(c, (n, 1)).astype(F); P = q.__dict__.get('P'); jag = (h - .5) * .006; y = q.__dict__.get('y', float(self.middle(z)) + up * .040); hem = step(.62, .98, e); wob = up + (h - .5) * .18
        # Soft washes that run into one another: rose over the shoulders, slate on the breast and rump, buff below.
        back = float(step(.05, .55, wob)); rear = float(step(-.020, -.062, z + jag)); neck = float(step(.050, .066, z + jag)); low = float(step(-.020, -.034, y + jag * .8)); under = float(step(-.036, -.060, z + jag) * step(.30, -.10, wob))
        top = mix(mix(ROSE, SAND, .25 + .5 * h), SLATE, .20 + .70 * rear); chest = mix(BLUE, ROSE, float(step(-.35, .20, wob)) * .65 + .10 * h); base = mix(chest, top, back); base = mix(base, mix(SLATE, ROSE, .30 * h), neck * .75); base = mix(base, mix(BUFF, SAND, .25 * h), low * float(step(.056, .036, z))); base = mix(base, mix(OCHRE, BUFF, h * .7), under)
        c = of(base); c = tint(c, base * .84, step(.5, .1, v) * .35 + step(.10, .02, au) * .18); c = tint(c, mix(PALE, base, .35), hem * (.30 + .25 * q.h2))
        if P is not None and z + (float(P[:, 1].mean()) - .020) * .42 > .0600: return self.hood(q, c)
        # Between the wings a few feathers have a blue heart in a rusty hem.
        if back > .5 and -.034 < z < .020 and up < .86 and h > .52: c = tint(c, BLUE, step(.70, .40, e) * .60); c = tint(c, ink(0x8a5f49), step(.66, .82, e) * .38)
        side = float(step(-.88, -.70, wob) * step(.42, .28, wob));
        if side > .5 and -.050 + jag < z < .032 + jag:
            # The flanks: cream crossed by black bars that line up from feather to feather, chestnut behind each.
            if P is not None: at = ((P[:, 2] + (P[:, 1] + .015) * .16 + (h - .5) * .0011 + (q.strand - .5) * .0005) / .0098) % 1; dark = band(at, .50, .115, .045); warm = band(at, .285, .115, .06)
            else: at = v; dark = band(at, .50, .075, .03) + band(at, .82, .06, .03); warm = band(at, .93, .06, .04)
            c = tint(of(mix(CREAM, WHITE, .30 + .3 * h)), BUFF, step(.4, 0, v) * .4); c = tint(c, CHESTNUT, warm * (.55 + .45 * q.h2) * float(step(-.80, -.45, up))); c = tint(c, BLACK, np.clip(dark, 0, 1) * .96); return c, on(.28)
        return c, on(.27)

    def face(self, sheet):
        """The red skin round the eye."""
        P = sheet.P; x, y, z = np.abs(P[..., 0]), P[..., 1], P[..., 2]; ahead = (z > .080) * (x > .005); ragged = (noise2(z * 2600, y * 2600, 3) - .5) * .0007; r = np.hypot((z - self.EYE[0]) / 1.08, y - self.EYE[1]) + ragged; warts = noise2(z * 3600, y * 3600, 7); lay = lambda c, rise, gloss, k: (tint(sheet.colour, c, k), mix(sheet.height, rise, k), mix(sheet.gloss, gloss, k))
        skin = step(.0056, .0049, r) * ahead; c = tint(full(RED, z), ink(0x7a0f0e), step(.6, .2, warts) * .6); sheet.colour, sheet.height, sheet.gloss = lay(c, .0005 + warts * .0002, .34, skin); sheet.colour, sheet.height, sheet.gloss = lay(full(ink(0x2a0f0c), z), .0004, .34, step(.0041, .0036, r) * ahead)

    def paint(self):
        self.coat(); C = CELLS; put = lambda name, art: self.atlas.set(C[name], *art)

        def covert(q):
            # Sand and rose, the larger ones slate at heart; hemmed a little paler.
            base = mix(ROSE, SAND, np.clip(.2 + q.h * .8, 0, 1)); c = tint(full(base, q.u), BLUE, step(.72, .35, q.e) * step(.35, .8, q.h2) * .55); c = tint(c, ink(0x86604c), step(.66, .84, q.e) * .32 * q.h); c = tint(c, base * .82, step(.14, .03, np.abs(q.u)) * .35)
            return tint(c, PALE, step(.80, .98, q.e) * .42), np.full(len(q.u), .27, F)
        lining = lambda q: (tint(full(mix(ink(0xb9b2a6), ink(0xa39c92), q.h), q.u), CREAM, step(.7, 1, q.e) * .4), np.full(len(q.u), .20, F))
        self.quilt('covert', .145, .044, .0155, covert, 11, thick=.026, hairy=.25, slim=.44); self.quilt('lining', .145, .039, .0120, lining, 13)

        def flight(base, edge, stripe):
            def paint(q):
                # Dusky quills; a long buff stripe down the outer web of the hand's.
                a = np.abs(q.u); c = tint(full(base, q.u), base * .78, step(.45, .05, a) * .45); c = tint(c, BUFF, band(-q.u, .52, .20, .14) * step(.16, .30, q.v) * step(.86, .66, q.v) * stripe); return tint(c, edge, step(.84, .98, a) * .45), .28
            return paint
        for i in (0, 1):
            put(f'primary{i}', quill(C[f'primary{i}'], .078, .0088, flight(mix(ink(0x5f574f), ink(0x564f48), i), ink(0x8f8579), .85), 21 + i))
            put(f'secondary{i}', quill(C[f'secondary{i}'], .076, .0088, flight(mix(ink(0x7b7067), ink(0x70665e), i), ink(0xa1937f), .18), 31 + i))
        put('under', quill(C['under'], .078, .0088, flight(ink(0x9a948b), ink(0xb1aaa0), .25), 43))

        def broad(q):
            a = np.abs(q.u); rim = np.clip(a ** 2.2 + np.clip((q.v - .50) / .52, 0, 1) ** 2.4, 0, 2) ** .45 + (q.strand - .5) * .08; c = tint(full(mix(SAND, ROSE, .5), a), BLUE, step(.62, .25, rim) * .45); c = tint(c, ink(0x86604c), band(rim, .78, .07, .08) * .14); return tint(c, PALE, step(.88, .98, rim) * .5), .28
        put('tertial', quill(C['tertial'], .064, .0110, broad, 41)); put('greater', quill(C['greater'], .034, .0066, broad, 45)); put('guard', quill(C['guard'], .029, .0055, lambda q: (tint(full(ink(0x70675e), q.u), ink(0xa39684), step(.65, .95, np.abs(q.u)) * .6), .26), 47))

        def tail(rust):
            def paint(q):
                # Slate in the middle; the feathers either side burn rust from the coverts out.
                a = np.abs(q.u); c = tint(full(SLATE, a), ink(0x6b6c6e), step(.5, .1, a) * .35); red = tint(full(ink(0x7d472f), a), ink(0x643724), step(.5, .1, a) * .4); c = tint(c, red, step(.22, .60, q.v + (q.strand - .5) * .08) * (step(.30, .55, a) if rust < 1 else 1) * rust); return tint(c, PALE, step(.88, 1, a) * .25 + step(.95, 1, q.v) * .3), .28
            return paint
        for name, rust, seed in (('tail0', 0, 51), ('tail1', .85, 53), ('tail2', 1, 55)): put(name, quill(C[name], .067, .0076, tail(rust), seed, slant=1.0))
        put('tuft', loose(C['tuft'], .014, .0030, lambda q: (full(SLATE, q.u), .26), 67, .4)); put('vent', loose(C['vent'], .020, .0068, lambda q: (tint(full(mix(OCHRE, BUFF, .35), q.u), CREAM, step(.7, 1, q.e) * .3), .24), 68, .7)); return self.finish()

    def tufts(self, mesh, both, high): pass
