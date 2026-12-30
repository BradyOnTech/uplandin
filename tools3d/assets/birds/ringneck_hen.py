"""The ring-necked pheasant, hen: the cock's frame, smaller and finer, in sand and bark."""
import numpy as np
from form import A, F, lump, mix, outline, round_loop, smin, step
from plumage import band, ink, loose, noise, noise2, quill, tint
from ringneck import CELLS, EYE, Bird as Cock, full

SAND, PALE, ROSE, MILK = ink(0xc6a27e), ink(0xdac3a0), ink(0xb99384), ink(0xeee4d0)
BARK, UMBER, CHESTNUT, FAWN = ink(0x2a1c14), ink(0x5a4030), ink(0x844a29), ink(0xa98660)
# The white mark under and behind her eye, seen from the side (z, y).
CRESCENT = round_loop([(.1478, .0488), (.1450, .0463), (.1410, .0452), (.1368, .0462), (.1336, .0492), (.1326, .0530), (.1340, .0552), (.1362, .0532), (.1382, .0505), (.1416, .0490), (.1450, .0492)])


class Bird(Cock):
    SCALE = .94
    SPAN, CHORD, SECONDARY, SHOULDER, SPUR = .218, 1.09, .087, tuple(v / .94 for v in (.0339, .0168, .03696)), False
    TAIL = dict(long=(.212, .198, .176, .152, .130, .112, .098, .084, .070), wide=.0104, gap=.0024, closed=.021, open=.108, roof=.72, bow=.055)
    NECK = [(.078, .0258, .0192), (.092, .0330, .0150), (.106, .0400, .0134), (.120, .0447, .0133), (.131, .0482, .0146)]
    PROUD, DOWNY = (.026, .046), .10
    LOOSE = (('mantle', 0., .7, 61, .25), ('flank', -.01, -.36, 62, .30), ('breast', .036, .00, 63, .3), ('rump', -.075, .85, 64, .75), ('rust', -.080, .30, 65, .9), ('dark', -.02, -.95, 66, .6))
    LOOSE_H = dict(breast=.44, mantle=.55)
    BASE = (.66, .54, .42)
    BEAK, FACE, THIGH = (.86, .86), ink(0xb39673), (ink(0xc0a37e), ink(0xa58a68), PALE)
    HORN = dict(bill=(0x8d8272, 0x6a6156, 0xb9ae98), shank=(0xb8a794, 0x9a8a7b), toe=(0xb0a08e, 0x927f70), iris=(0x7d4a1e, 0xb0752f, 0x3a1e0e))

    def skull(self, P):
        """Smaller and rounder than his: no wattle, no brows."""
        head = lump(P, (0, .0502, .1378), (.0136, .0127, .0170), .05); head = smin(head, lump(P, (0, .0486, .1490), (.0080, .0076, .0130), .18), .006)
        head = smin(head, lump(P, (.0082, .0468, .1375), (.0048, .0080, .0100)), .005); head = smin(head, lump(P, (0, .0505, .1220), (.0112, .0078, .0165), .34), .012); return -smin(-head, lump(P, (.0158, EYE[1], EYE[0]), (.0030, .0036, .0042)), .0018)

    def contour(self, q):
        z, up, h, e, u, v = q.z, q.up, q.h, q.e, q.u, q.v; n = len(u); au = np.abs(u); on = lambda k: np.full(n, float(k), F); of = lambda c: np.tile(c, (n, 1)).astype(F); jag = (h - .5) * .010; hem = step(.78, .97, e)
        if z > .1215 + jag * .5:
            # The head: a crown of short dark bars, fawn cheeks finely streaked, a pale throat.
            crown = float(step(.42, .66, up + (h - .5) * .16)); throat = float(step(-.25, -.62, up)); c = of(mix(SAND, FAWN, h * .7)); c = tint(c, PALE, step(.55, .95, e) * .40)
            c = tint(c, UMBER, np.exp(-(u / .22) ** 2) * step(.2, .7, v) * (.28 + .30 * h) * (1 - throat)); c = tint(c, BARK, crown * step(.46, .62, v) * step(.98, .78, e) * (.62 + .30 * h)); return tint(c, MILK, on(throat * (.30 + .25 * float(step(.128, .145, z))))), on(.26)
        if z > .078 + jag:
            # The neck: rose and sand, each feather finely edged in brown; dark tips down its nape.
            nape = float(step(.34, .70, up)); c = of(mix(SAND, ROSE, .20 + h * .55)); c = tint(c, PALE, step(.1, .7, v) * .30 * q.h2); c = tint(c, UMBER, step(.62, .98, e) * step(.35, .8, v) * (.20 + .32 * h) + np.exp(-(u / .16) ** 2) * .14)
            return tint(c, BARK, nape * step(.50, .68, v) * step(.92, .74, au) * (.45 + .45 * h)), on(.30)
        back = float(step(.16, .38, up + (h - .5) * .18)); belly = float(step(-.52, -.80, up + (h - .5) * .14))
        if back > .5:
            rump = float(step(-.036, -.070, z + jag)); wob = (q.strand - .5) * .10
            # The back: a dark heart, chestnut at its middle, a buff line within and a broad sandy hem.
            c = of(mix(SAND, PALE, .05 + h * .45)); c = tint(c, BARK, step(.74 - rump * .22, .62 - rump * .24, e + wob) * step(.04, .16, v)); c = tint(c, CHESTNUT, step(.46, .34, e + wob) * (.85 - .5 * rump) * step(.75, .45, h * .9)); c = tint(c, PALE, band(e + wob, .50, .035, .035) * step(.35, .5, v) * (1 - rump) * .80)
            return tint(c, FAWN, on(rump * .30)), on(.32)
        pale = of(mix(PALE, SAND, .30 + h * .35)); front = float(step(.010, .034, z + jag))
        if belly > .5: return tint(pale, ink(0xcdbb9c), step(.6, 1, e) * .4), on(.20)
        if front > .5:
            # The breast is almost plain; dark spots gather towards its sides.
            c = tint(of(mix(SAND, ROSE, .12 + h * .34)), PALE, step(.45, .85, v) * .30); c = tint(c, UMBER, hem * step(.5, .9, v) * .16); side = float(step(-.12, .22, up)) * (h > .42); spot = side * step(.50, .62, v) * step(.95, .84, e) * step(.62, .38, au)
            return tint(tint(c, CHESTNUT, side * step(.30, .55, v) * step(.80, .5, au) * .55), BARK, spot * .92), on(.28)
        # The flanks: sand, with a dark arrowhead across each feather and rust ahead of it.
        rear = float(step(-.050, -.085, z)); arrow = band(v - .26 * (1 - au), .44 + .08 * h, .085, .06) * step(.92, .70, au) * float(step(-.58, -.18, up + (h - .5) * .2) * step(.034, .008, z + jag)) * step(.12, .3, h); c = tint(pale, CHESTNUT, band(v - .26 * (1 - au), .30 + .08 * h, .10, .10) * step(.9, .5, au) * .40 * float(step(-.55, -.2, up))); c = tint(c, BARK, arrow * (.92 - .45 * rear))
        return tint(c, PALE, hem * .5), on(.26)

    def face(self, sheet):
        """The white crescent, a little red skin before and behind the eye, and the lids."""
        P = sheet.P; x, y, z = np.abs(P[..., 0]), P[..., 1], P[..., 2]; ahead = z > .118; side = step(.0036, .0056, x) * ahead; lay = lambda c, rise, gloss, k: (tint(sheet.colour, c, k), mix(sheet.height, sheet.height + rise, k), mix(sheet.gloss, gloss, k))
        fine = noise2(z * 2600, y * 1500, 3); d = np.where(ahead, outline(z, y, CRESCENT), 1) + (fine - .5) * .0016; white = step(.0005, -.0006, d) * side; c = tint(full(MILK, z), ink(0xb9a58a), step(.55, .1, noise2(z * 3400, y * 1700, 8)) * .55); sheet.colour, sheet.height, sheet.gloss = lay(c, .0001 + fine * .00012, .24, white * .96)
        r = np.hypot((z - EYE[0]) / 1.42, (y - EYE[1] + (z - EYE[0]) * .10) * 1.05); red = step(.0049, .0042, r + (fine - .5) * .0010) * side * step(.0024, .0040, np.abs(z - EYE[0])) * step(-.0036, -.0006, y - EYE[1]); c = tint(full(ink(0xa3604c), z), ink(0xc09a7c), step(.35, .8, noise2(z * 3000, y * 3000, 5)) * .6); sheet.colour, sheet.height, sheet.gloss = lay(c, .00025, .26, red * .88)
        # A dark line from the gape to the eye.
        lore = band(y, .0482 + (z - .1450) * .34, .0004, .0012) * step(.1455, .1480, z) * step(.1580, .1530, z); sheet.colour = tint(sheet.colour, UMBER, lore * side * .55)
        r = np.hypot(z - EYE[0], (y - EYE[1]) * 1.12); lid = step(.0046, .0040, r) * ahead * (x > .006); c = tint(full(ink(0xb49a84), z), ink(0x2a1812), np.clip(step(.0039, .0034, r) * .95, 0, 1)); sheet.colour, sheet.height, sheet.gloss = lay(c, .0004 * band(r, .0038, .0003, .0005), .32, lid * .95)

    def paint(self):
        self.coat(); C = CELLS; put = lambda name, art: self.atlas.set(C[name], *art)

        def covert(q):
            # Sand with a dark blot near each tip, pale hemmed; larger and browner down the wing.
            a = np.abs(q.u); wob = (q.strand - .5) * .12; c = tint(full(mix(SAND, FAWN, .15 + q.h * .5), q.u), CHESTNUT, step(.60, .30, q.e + wob) * step(.1, .3, q.v) * (.25 + .45 * q.h2)); blot = step(.80, .66, q.e + wob) * step(.34, .52, q.v + .18 * a) * step(.86, .55, a)
            c = tint(c, BARK, blot * np.clip(.15 + 1.1 * q.h, 0, .95)); c = tint(c, PALE, step(.76, .90, q.e) * .75); return tint(c, PALE, np.exp(-(q.u / .10) ** 2) * step(.3, .6, q.v) * (1 - blot) * .5), np.full(len(q.u), .26, F)
        lining = lambda q: (tint(tint(full(mix(ink(0xd8c7a6), ink(0xc6b18c), q.h), q.u), UMBER, band(q.v, .62, .07, .10) * .50), PALE, step(.75, 1, q.e) * .5), np.full(len(q.u), .20, F))
        self.quilt('covert', .225, .057, .0255, covert, 11, thick=.030, hairy=.45, slim=.36); self.quilt('lining', .225, .049, .0170, lining, 13)

        def barred(base, bar, count, width, hem=None, ragged=.35):
            def paint(q):
                a = np.abs(q.u); wander = (noise(q.v * count * 1.7 + np.sign(q.u) * 5, q.h * 9) - .5) * ragged + (q.strand - .5) * .10; f = (q.v * count + a * .50 + wander) % 1; mark = band(f, .5, width * .5, .09) * step(.05, .14, q.v)
                c = tint(full(base, q.u), bar, mark * step(.02, .22, a)); c = tint(c, base * .68, band(f, .5, width * .5 + .10, .06) * (1 - mark) * .55); return (tint(c, hem, step(.78, .97, a) * .40) if hem is not None else c), .28
            return paint
        for i in (0, 1):
            put(f'primary{i}', quill(C[f'primary{i}'], .112, .0112, barred(mix(ink(0x7d6249), ink(0x70563f), i), ink(0xd8c5a0), 10 + i, .40, ragged=.6), 21 + i))
            put(f'secondary{i}', quill(C[f'secondary{i}'], .090, .0116, barred(mix(ink(0x755439), ink(0x674830), i), ink(0xd6bd92), 7.5 + i * .8, .42, PALE, ragged=.7), 31 + i))
        put('under', quill(C['under'], .100, .0112, barred(ink(0xb5a07f), ink(0xe0d2b4), 8.5, .44), 43))

        def tertial(q):
            # Dark brown, crossed with sandy bars that stop short of the shaft, in a pale hem.
            a = np.abs(q.u); rim = np.clip(a ** 2.2 + np.clip((q.v - .50) / .52, 0, 1) ** 2.4, 0, 2) ** .45 + (q.strand - .5) * .10; wander = (noise(q.v * 9 + np.sign(q.u) * 5, 3) - .5) * .5; f = (q.v * 6.5 + a * .6 + wander) % 1; cloud = noise2(q.v * 11, q.u * 2.2, 3); c = tint(full(mix(FAWN, SAND, .45), a), BARK, step(.50, .68, cloud + band(f, .5, .16, .16) * .20) * step(.86, .58, rim) * .78); c = tint(c, CHESTNUT, step(.45, .25, cloud) * step(.75, .45, rim) * .30)
            return tint(c, PALE, step(.70, .90, rim) * .80), .28

        def greater(q):
            a = np.abs(q.u); rim = np.clip(a ** 2.2 + np.clip((q.v - .45) / .56, 0, 1) ** 2.4, 0, 2) ** .45 + (q.strand - .5) * .10; c = tint(full(mix(UMBER, FAWN, .30), a), BARK, step(.50, .66, q.v) * step(.80, .60, rim) * .55); c = tint(c, SAND, band(q.v + a * .15, .42, .04, .07) * .55); return tint(c, PALE, step(.76, .92, rim) * .85), .28
        put('tertial', quill(C['tertial'], .078, .0148, tertial, 41)); put('greater', quill(C['greater'], .039, .0082, greater, 45)); put('guard', quill(C['guard'], .034, .0068, lambda q: (tint(tint(full(ink(0x9a7d5c), q.u), UMBER, step(.45, .7, q.v) * .45), PALE, step(.55, .9, np.abs(q.u)) * .75), .26), 47))

        def tail(count, plain):
            def paint(q):
                # Fawn down the middle, rosier at the hems, crossed by crooked dark bars each set in cream.
                a = np.abs(q.u); wob = (noise(q.v * count * 1.3 + np.sign(q.u) * 3, q.h * 7) - .5) * .42 + (q.strand - .5) * .14; f = (q.v * count - a * .34 + wob) % 1; c = tint(full(FAWN, a), ink(0x86684a), step(.5, .1, a) * .55); c = tint(c, ink(0xb98a6c), step(.45, .85, a) * .60)
                c = tint(c, PALE, band(f, .5, .23, .07) * (.75 - .2 * plain)); bar = band(f, .5, .105, .05) * step(.015, .05, q.v); c = tint(c, mix(BARK, UMBER, .18), bar * .94); fleck = step(.66, .82, noise2(q.v * count * 9, q.u * 7, 4)) * (1 - band(f, .5, .26, .06)); return tint(c, UMBER, fleck * .55), .22
            return paint
        put('tail0', quill(C['tail0'], .212, .0104, tail(13, 0), 51, slant=1.0, worn=.4)); put('tail1', quill(C['tail1'], .190, .0100, tail(11.5, .5), 53, slant=1.0, worn=.4)); put('tail2', quill(C['tail2'], .125, .0092, tail(9, 1), 55, slant=1.0))
        put('tuft', loose(C['tuft'], .020, .0036, lambda q: (full(SAND, q.u), .24), 67, .35)); put('vent', loose(C['vent'], .026, .0095, lambda q: (tint(full(PALE, q.u), SAND, step(.6, .1, q.v) * .6), .20), 68, .9)); return self.finish()

    def tufts(self, mesh, both, high): pass
