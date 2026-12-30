"""What the two prairie grouse share: a leaner chest than a quail's, a longer neck, a flat small head and legs feathered to the toes."""
import numpy as np
from form import A, F, lump, mix, smin, spline, step, unit
from plumage import band, ink, noise, noise2, tint
from bobwhite import KEYS, Bird as Bobwhite


class Grouse(Bobwhite):
    SCALE = 1.22
    SPAN, CHORD, SECONDARY, SHOULDER = .186 / 1.22, 1.05 / 1.22, .090, tuple(v / 1.22 for v in (.0354, .01792, .0336))
    NECK = [(.040, .0150, .0220), (.054, .0236, .0158), (.068, .0328, .0120), (.083, .0402, .0108)]
    PROUD, DOWNY, BARBS = (.030, .040), .15, .45
    LOOSE = (('mantle', .030, .7, 61, .25), ('flank', .00, -.30, 62, .15), ('breast', .046, -.10, 63, .3), ('rump', -.070, .85, 64, .5), ('rust', -.072, .40, 65, .5), ('dark', -.02, -.95, 66, .6))
    LOOSE_H, FOLD, LEG = {}, (.80, .0060), .88
    BEAK, ORB = (.0047, .0052, .0040, .0120, .0058), .86
    STRAY = (
        (-.084, -.058, .50, 2, .35, 'rump', 1.45, .09), (-.084, -.056, -.20, .40, .45, 'rust', 1.50, .11), (-.084, -.052, -2, -.36, .50, 'vent', 1.45, .12),
        (-.010, .024, .45, .85, .25, 'mantle', 1.20, .09), (.024, .040, .40, .80, .25, 'mantle', 1.25, .10))
    COVERTS = ((.0125, .006, .0090, -.070), (.0100, .006, .0085, -.062), (.032, .007, .0062))
    COMB = None

    def field(self, P):
        x, y, z = np.abs(P[..., 0]), P[..., 1], P[..., 2]; run = lambda *v: spline(z.ravel(), KEYS, v).reshape(z.shape)
        w = run(.0010, .0110, .0225, .0338, .0398, .0402, .0366, .0278, .0176, .0120, .0104, .0096); u = run(.0010, .0095, .0190, .0290, .0350, .0350, .0312, .0232, .0162, .0126, .0110, .0096); d = run(.0010, .0110, .0240, .0372, .0442, .0452, .0424, .0330, .0208, .0138, .0106, .0096)
        h = y - self.middle(z); reach = np.where(h > 0, u, d); trunk = (np.sqrt((x / w) ** 2 + (h / reach) ** 2) - 1) * np.minimum(w, reach); trunk = np.where(z > .086, np.maximum(trunk, z - .086), trunk)
        trunk = smin(trunk, lump(P, (.013, -.014, .022), (.0225, .0255, .036), .28), .024); trunk = smin(trunk, lump(P, (.027, .010, .026), (.0095, .0115, .018)), .008); trunk = smin(trunk, lump(P, (.017, -.016, -.022), (.0150, .0170, .030), -.38), .014)
        neck = np.full(z.shape, 1e3, F); path = self.NECK
        for (z0, y0, r0), (z1, y1, r1) in zip(path, path[1:]):
            bz, by = z1 - z0, y1 - y0; t = np.clip(((z - z0) * bz + (y - y0) * by) / (bz * bz + by * by), 0, 1); neck = np.minimum(neck, np.sqrt(x ** 2 + (y - y0 - by * t) ** 2 + (z - z0 - bz * t) ** 2) - (r0 + (r1 - r0) * t))
        return smin(smin(trunk, neck, .013), self.skull(P), .007)

    def skull(self, P):
        """Small and rather flat, running straight out into the bill."""
        head = lump(P, (0, .0424, .0880), (.0113, .0114, .0156), .08); head = smin(head, lump(P, (0, .0432, .0995), (.0078, .0070, .0088), .18), .006); head = smin(head, lump(P, (0, .0496, .0848), (.0082, .0056, .0126), -.05), .007)
        head = smin(head, lump(P, (.0061, .0386, .0860), (.0048, .0066, .0090)), .005); head = smin(head, lump(P, (0, .0356, .0905), (.0077, .0060, .0106), .22), .006)
        return -smin(-head, lump(P, (.0136, self.EYE[1], self.EYE[0]), (.0028, .0031, .0038)), .0018)

    def face(self, sheet):
        """The lids, and the bare comb over the eye."""
        P = sheet.P; x, y, z = np.abs(P[..., 0]), P[..., 1], P[..., 2]; ahead = (z > .080) * (x > .004); dz, dy = z - self.EYE[0], y - self.EYE[1]; r = np.hypot(dz, dy * 1.1); colour, wide = self.COMB
        rough = noise2(z * 3400, y * 3400, 7); arch = np.hypot(dz / 1.35, dy); comb = step(.0040, .0045, arch) * step(.0045 + wide + .0006, .0045 + wide, arch + (rough - .5) * .0005) * step(.0018, .0030, dy) * ahead
        sheet.colour = tint(tint(sheet.colour, colour, comb), colour * .72, comb * step(.6, .2, rough) * .6); sheet.height = mix(sheet.height, .0005 + rough * .0003, comb); sheet.gloss = mix(sheet.gloss, .30, comb); sheet.colour = tint(sheet.colour, np.broadcast_to(ink(0x241811), sheet.colour.shape), step(.0038, .0032, r) * ahead)

    def spots(self, q, rows, size=.32, off=0.):
        """Pale drops either side of the shaft, in rows across the feather."""
        a = np.abs(q.u); f = (q.v * rows + off) % 1; return step(1.15, .65, ((a - .52) / .30) ** 2 + ((f - .5) / size) ** 2 + (q.strand - .5) * .5)
