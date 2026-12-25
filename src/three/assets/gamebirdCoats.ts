import * as THREE from 'three';

/** The plumage of the seven birds hunted on the four grounds, painted feather
 * by feather into one small atlas per bird. A mark belongs to the feather it
 * grows on (a scallop, a chevron, a pale shaft), so close up the coat reads as
 * plumage, and at gun range the mipmaps average it to the bird's own tone. */

export type GamebirdId = 'ringneck' | 'ringneck:hen' | 'bobwhite' | 'sharptail' | 'prairie-chicken' | 'hun' | 'chukar';

/** One point of the body: the feather it falls on, and where that is. */
export interface BodyPoint {
  /** The feather's own place: along the bird, and up (1 the back, -1 the belly). */
  z: number; up: number;
  /** This point's own place, model metres, for the face's fine marks. */
  pz: number; py: number; pup: number;
  /** Across the feather (-1..1), down it (0 quill .. 1 tip), and out to its rim (1). */
  u: number; v: number; e: number;
  /** Two steady random values for the feather. */
  h: number; h2: number;
}
/** One point of the wing's coverts: `s` shoulder to hand, `d` leading edge aft. */
export interface CovertPoint { s: number; d: number; u: number; v: number; e: number; h: number }
type Ink = THREE.Color;
type Vane = (u: number, v: number, c: Ink) => void;
export interface Coat {
  body(q: BodyPoint, c: Ink): void;
  covert(q: CovertPoint, c: Ink): void;
  lining(q: CovertPoint, c: Ink): void;
  primary: Vane; secondary: Vane; under: Vane;
  tail: Vane; tailOuter: Vane; tailUnder: Vane;
}

const ink = (hex: number) => new THREE.Color(hex);
const clamp = (v: number, a = 0, b = 1) => v < a ? a : v > b ? b : v;
const step = (v: number, a: number, b: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
/** 1 inside |v - at| < half, soft by `soft`. */
const band = (v: number, at: number, half: number, soft: number) => 1 - step(Math.abs(v - at), half, half + soft);
const fract = (v: number) => v - Math.floor(v);
const noise = (a: number, b: number) => fract(Math.sin(a * 127.1 + b * 311.7) * 43758.5453);
/** Fine wavy cross-lines, the freckling most gamebirds carry. */
const vermicule = (u: number, v: number, h: number, count: number) => .5 + .5 * Math.sin((v * count + Math.sin(u * 5 + h * 20) * .22) * Math.PI * 2);
/** A crescent hugging the tip, fading before the feather's sides so no two join up. */
const chevron = (u: number, v: number, at: number, half: number) => band(v - (1 - u * u) * .34, at, half, .05) * (1 - step(Math.abs(u), .42, .72));

const BLACK = ink(0x1a1613), UMBER = ink(0x4a3524), WHITE = ink(0xf0eadb), CREAM = ink(0xe6d8b6), BUFF = ink(0xcdb083);

function barred(base: Ink, bar: Ink, count: number, width: number, edge?: Ink): Vane {
  return (u, v, c) => {
    const a = Math.abs(u);
    c.copy(base).lerp(bar, band(fract((v + a * .05) * count), .5, width * .5, .10) * step(v, .04, .12));
    if (edge) c.lerp(edge, step(a, .72, .98) * .7);
    c.lerp(BLACK, (1 - step(a, .02, .07)) * .35);
  };
}
function plain(base: Ink, tip: Ink, edge?: Ink): Vane {
  return (u, v, c) => {
    const a = Math.abs(u);
    c.copy(base).lerp(tip, step(v, .35, 1) * .6);
    if (edge) c.lerp(edge, step(a, .66, .95) * .75);
    c.lerp(BLACK, (1 - step(a, .02, .07)) * .35);
  };
}
/** Dark vane with pale notches along the outer web: a grouse's primaries. */
function notched(base: Ink, spot: Ink, count: number): Vane {
  return (u, v, c) => {
    c.copy(base).lerp(spot, band(fract(v * count), .5, .20, .12) * step(u, .28, .5) * step(v, .10, .2) * .95);
    c.lerp(BLACK, (1 - step(Math.abs(u), .02, .07)) * .35);
  };
}
const softLining = (base: Ink, tip: Ink) => (q: CovertPoint, c: Ink) => { c.copy(base).lerp(tip, step(q.e, .55, 1) * .55); };

/* ---------------------------------------------------------------- pheasant */
function rooster(): Coat {
  const green = ink(0x14583c), teal = ink(0x176a66), purple = ink(0x44286a), bronze = ink(0x6a6a34);
  const copper = ink(0xa8441b), maroon = ink(0x74241d), gold = ink(0xd09a48), mantle = ink(0xb2642b), rump = ink(0x7f978d), sage = ink(0x9cab8c);
  const belly = ink(0x3a261b), slate = ink(0x8d9c9a);
  const shoulderBuff = ink(0xa58c62), tailOlive = ink(0xb39a62), tailRust = ink(0xa0623c);
  return {
    body(q, c) {
      const jag = (q.h - .5) * .004, z = q.pz + jag;
      if (z > .0875) {
        c.copy(green).lerp(purple, step(.118 - z, 0, .022) * .75).lerp(teal, step(q.e, .4, 1) * .55 * q.h);
        c.lerp(bronze, step(q.pup, .55, .85) * step(q.pz, .118, .134) * .65);
        c.lerp(BLACK, (1 - step(q.v, .45, .8)) * .35);
        return;
      }
      // The white ring, broadest at the nape and pinched under the throat.
      if (z > .0735 + step(-q.up, .5, 1) * .007) { c.copy(WHITE).lerp(CREAM, q.h * .35); return; }
      const upper = step(q.up, .30, .46);
      if (q.z > .036) {
        c.copy(maroon).lerp(copper, step(.066 - q.z, 0, .02) * .7 + upper * .2);
        c.lerp(purple, step(q.e, .72, .95) * .8);
        c.lerp(gold, upper * band(q.e, .30, .18, .15) * step(.062 - q.z, 0, .01) * .55);
        return;
      }
      if (q.up > .40) {
        if (q.z < -.048) {
          // The powder-blue rump runs to rust at its sides.
          c.copy(rump).lerp(sage, q.h * .6).lerp(slate, step(q.e, .5, 1) * .4);
          c.lerp(maroon, step(.62 - q.up, 0, .2) * .55);
          return;
        }
        // Mantle: a cream-centred feather ringed in black, edged in copper.
        c.copy(mantle).lerp(BLACK, band(q.e, .60, .10, .08) * .88);
        c.lerp(CREAM, (1 - step(q.e, .34, .50)) * step(q.v, .3, .5) * .85);
        c.lerp(UMBER, (1 - step(Math.abs(q.u), .08, .16)) * .8);
        c.lerp(maroon, step(q.e, .84, 1) * .35);
        return;
      }
      if (q.up < -.66) { c.copy(belly).lerp(maroon, q.h * .25).lerp(BLACK, step(q.e, .6, 1) * .3); return; }
      const breast = step(q.z, -.012, .012);
      c.copy(gold).lerp(copper, breast);
      // Flank feathers end in a black spot; breast feathers wear a dark lace.
      c.lerp(BLACK, (1 - breast) * step(q.v, .74, .84) * (1 - step(Math.abs(q.u), .45, .75)) * .92);
      c.lerp(purple, breast * step(q.e, .76, .95) * .85);
      c.lerp(BUFF, (1 - breast) * step(q.e, .8, 1) * .25);
      c.lerp(belly, step(-q.up, .5, .7) * .6);
    },
    covert(q, c) {
      c.copy(shoulderBuff).lerp(slate, (1 - step(q.s, .25, .6)) * .30 + q.h * .12);
      c.lerp(maroon, step(q.e, .66, .92) * .55 * step(q.d, .15, .5));
      c.lerp(CREAM, (1 - step(Math.abs(q.u), .05, .14)) * .55);
      c.lerp(UMBER, band(q.e, .52, .05, .08) * .35);
    },
    lining: softLining(ink(0xcfc3a5), ink(0xb09a74)),
    primary: barred(ink(0x7c6243), ink(0xd8c79c), 9, .42), secondary: barred(ink(0x86663f), ink(0xd2b988), 8, .34, ink(0xa87a45)),
    under: barred(ink(0xa8987a), ink(0xd8ccae), 9, .4),
    tail(u, v, c) {
      const a = Math.abs(u);
      c.copy(tailOlive).lerp(tailRust, step(a, .42, .85) * .8);
      c.lerp(BLACK, band(fract(v * 15), .5, .13, .08) * (1 - step(a, .52, .8)) * step(v, .03, .08) * .88);
      c.lerp(tailRust, step(v, .85, 1) * .3);
      c.lerp(UMBER, (1 - step(a, .02, .06)) * .4);
    },
    tailOuter: barred(ink(0xa6845a), ink(0x35281c), 9, .30, ink(0x9a5a34)), tailUnder: barred(ink(0x6d5b44), ink(0x2d241b), 13, .30),
  };
}

function hen(): Coat {
  const sand = ink(0xc6a474), dark = ink(0x5c412a), warm = ink(0xa67a4c), pale = ink(0xdcc59b);
  return {
    body(q, c) {
      if (q.pz > .092) {
        c.copy(sand).lerp(dark, (1 - step(q.e, .35, .6)) * (q.pup > .3 ? .7 : .28));
        c.lerp(pale, band(q.pup, .28, .12, .1) * .5 + step(-q.pup, .2, .7) * .5);
        c.lerp(dark, band(q.py, .0475, .0022, .002) * step(q.pz, .118, .124) * .35);
        return;
      }
      if (q.up > .30) {
        c.copy(warm).lerp(dark, (1 - step(q.e, .48, .66)) * .85).lerp(pale, step(q.e, .72, .9) * .85);
        c.lerp(warm, (1 - step(Math.abs(q.u), .06, .16)) * .6);
        return;
      }
      c.copy(sand).lerp(pale, step(-q.up, .2, .8) * .6 + step(q.e, .7, 1) * .3);
      const flank = step(q.up, -.62, -.2);
      c.lerp(dark, chevron(q.u, q.v, .50, .05) * (.30 + flank * .5));
      if (q.z > .02) c.lerp(dark, band(q.e, .55, .08, .1) * .45);
    },
    covert(q, c) {
      c.copy(warm).lerp(dark, (1 - step(q.e, .42, .62)) * .72).lerp(pale, step(q.e, .72, .92) * .8);
      c.lerp(pale, (1 - step(Math.abs(q.u), .05, .12)) * .4);
    },
    lining: softLining(ink(0xd2c29d), ink(0xb39c74)),
    primary: barred(ink(0x7d6445), ink(0xd6c195), 9, .4), secondary: barred(ink(0x8a6c48), ink(0xd8c298), 7, .36, pale),
    under: barred(ink(0xab9a7a), ink(0xd9cdb0), 9, .4),
    tail: barred(ink(0xae8c5f), ink(0x46331f), 9, .26, pale), tailOuter: barred(ink(0xb4946a), ink(0x4d3823), 8, .28, pale),
    tailUnder: barred(ink(0x9c8462), ink(0x54402a), 9, .26),
  };
}

/* ------------------------------------------------------------------- quail */
function bobwhite(): Coat {
  const chestnut = ink(0x8c4f2c), rust = ink(0xa8663a), grey = ink(0x8e8171), dark = ink(0x33241a);
  return {
    body(q, c) {
      if (q.pz > .056 + q.h * .004) {
        // White brow and throat, parted by a dark line through the eye that
        // runs down the neck and closes round the throat as a collar.
        const y = q.py - .040 - (q.pz - .092) * .10 + (q.h - .5) * .0012, side = 1 - step(Math.abs(q.pup), .93, .99);
        const brow = band(y, .0098 - step(.082 - q.pz, 0, .02) * .0012, .0016 + step(q.pz, .064, .096) * .0012, .0014) * step(q.pz, .064, .070);
        const line = band(y, .0035, .0022 + step(.098 - q.pz, 0, .03) * .0016, .0014);
        c.copy(chestnut).lerp(dark, step(q.pup, .6, .9) * .30 + (1 - step(q.e, .4, .7)) * .35).lerp(rust, step(q.e, .7, 1) * .5);
        if (y < .001) c.copy(WHITE).lerp(CREAM, q.h * .3);
        c.lerp(dark, line * side); c.lerp(WHITE, brow * side);
        c.lerp(dark, step(.0735 + (y < 0 ? -y * .25 : 0) - q.pz, 0, .0025) * (y < .005 ? 1 : 0) * .92);
        if (q.pz < .0665) c.lerp(q.up > .2 ? chestnut : rust, .75);
        return;
      }
      if (q.up > .28) {
        // Rufous back, each feather greyed, freckled and laced with buff.
        c.copy(rust).lerp(grey, q.h * .5).lerp(dark, (vermicule(q.u, q.v, q.h, 5) > .62 ? .42 : 0) + (q.h2 > .72 ? (1 - step(q.e, .5, .7)) * .75 : 0));
        c.lerp(BUFF, step(q.e, .78, .96) * .65).lerp(chestnut, (1 - step(Math.abs(q.u), .1, .25)) * .5);
        return;
      }
      if (q.up > -.45 && q.z < .036) {
        // Flank: a broad chestnut streak between white edges, spotted black.
        c.copy(WHITE).lerp(rust, (1 - step(Math.abs(q.u), .34, .5)) * .95);
        c.lerp(dark, band(q.e, .70, .06, .05) * .85);
        return;
      }
      c.copy(WHITE).lerp(BUFF, step(q.z, .0, .05) * .55 + q.h * .12);
      c.lerp(dark, chevron(q.u, q.v, .42, .035) * (.85 - step(-q.up, .8, 1) * .4));
    },
    covert(q, c) {
      c.copy(rust).lerp(grey, .25 + q.h * .4).lerp(dark, vermicule(q.u, q.v, q.h, 4) > .66 ? .38 : 0);
      c.lerp(BUFF, step(q.e, .76, .95) * .7);
    },
    lining: softLining(ink(0xcbbd9f), ink(0xa8977a)),
    primary: plain(ink(0x8a7660), ink(0x6b5a48), ink(0xb09a78)), secondary: barred(ink(0x8b6a4c), ink(0xc7a87c), 6, .28, ink(0xcbb088)),
    under: plain(ink(0xb3a68e), ink(0x978a74)),
    tail: barred(ink(0x8b8175), ink(0x6a5d50), 7, .22), tailOuter: plain(ink(0x8c8378), ink(0x746a60)), tailUnder: plain(ink(0x99907f), ink(0x7f7567)),
  };
}

/* ----------------------------------------------------------- prairie grouse */
function sharptail(): Coat {
  const tan = ink(0xb08e60), brown = ink(0x5e4329), pale = ink(0xe9dfc6), warm = ink(0x9a7044);
  return {
    body(q, c) {
      if (q.pz > .084) {
        const y = q.py - .038;
        c.copy(CREAM).lerp(tan, .35 + step(q.pup, .2, .7) * .4).lerp(brown, (1 - step(q.e, .35, .65)) * (.35 + step(q.pup, .3, .7) * .5));
        c.lerp(CREAM, band(y, -.0075, .004, .002) * .6 + step(-y, .010, .013) * .7);
        c.lerp(brown, band(y, .0035, .0022, .0014) * step(q.pz, .092, .100) * .85);
        c.lerp(WHITE, band(y, .0085, .0014, .001) * step(q.pz, .100, .108) * .6);
        return;
      }
      if (q.up > .26) {
        // White-spotted, dark-barred back.
        c.copy(tan).lerp(warm, q.h * .5).lerp(BLACK, band(q.v, .52, .07, .05) * .72 + band(q.v, .82, .05, .04) * .60);
        c.lerp(pale, (1 - step(Math.hypot(q.u, (q.v - .68) * 2.6), .22, .38)) * (q.h2 > .35 ? .95 : 0));
        c.lerp(pale, step(q.e, .86, 1) * .55);
        return;
      }
      // Brown Vs on white, thinning to a clean belly.
      c.copy(pale).lerp(WHITE, step(-q.up, .2, .8) * .8).lerp(CREAM, q.h * .3);
      const thick = .075 - step(-q.up, -.1, .75) * .05 + step(q.z, .02, .06) * .025;
      c.lerp(brown, chevron(q.u, q.v, .50, thick) * (1 - step(-q.up, .72, .95) * step(.03 - q.z, 0, .03)) * .9);
    },
    covert(q, c) {
      c.copy(tan).lerp(warm, .3 + q.h * .5).lerp(brown, band(q.v, .5, .07, .06) * .75 + step(q.e, .82, 1) * .25);
      c.lerp(pale, (1 - step(Math.hypot(q.u - (q.h - .5) * .5, (q.v - .78) * 2.6), .16, .36)) * (q.h > .22 ? .9 : 0));
    },
    lining: softLining(ink(0xeae4d3), ink(0xcfc4ab)),
    primary: notched(ink(0x5f5140), ink(0xeee6d2), 8), secondary: barred(ink(0x7d6345), ink(0xe6dabd), 5, .22, ink(0xe9dfc6)),
    under: plain(ink(0xc4bba7), ink(0xa39a87), ink(0xd8d0bd)),
    tail: barred(ink(0xb79a6e), ink(0x4c3824), 8, .34, ink(0xe2d4b2)), tailOuter: plain(ink(0xf0e9d8), ink(0xd9ccb0), ink(0xf5f0e4)),
    tailUnder: plain(ink(0xf0ebde), ink(0xe0d6c0)),
  };
}
function prairieChicken(): Coat {
  const brown = ink(0x5f4128), warm = ink(0x9a6c40), pale = ink(0xe0cfa9), dark = ink(0x34241a);
  return {
    body(q, c) {
      if (q.pz > .084) {
        const y = q.py - .038;
        c.copy(pale).lerp(warm, step(q.pup, .1, .6) * .55 + q.h * .1).lerp(brown, step(q.pup, .55, .8) * (vermicule(q.u, q.v, q.h, 1.6) > .5 ? .85 : .3));
        c.lerp(dark, band(y, .0025, .0026, .0014) * step(q.pz, .090, .098) * .92);
        c.lerp(dark, band(y, -.0075, .0014, .0012) * band(q.pz, .112, .011, .003) * .55);
        return;
      }
      // Barred across from neck to tail, above and below.
      // (a feather's bars bow with it and sit a little off its neighbours').
      const above = step(q.up, .12, .34), bars = band(fract((q.v - (1 - q.u * q.u) * .16) * 2.1 + .30 + (q.h - .5) * .34), .5, .17 + above * .06, .10);
      c.copy(pale).lerp(WHITE, (1 - above) * .35).lerp(warm, above * (.55 + q.h * .35));
      c.lerp(above > .5 ? dark : brown, bars * (.80 + q.h2 * .14 - step(-q.up, .8, 1) * .35));
      c.lerp(BUFF, above * step(q.e, .86, 1) * .5);
    },
    covert(q, c) {
      c.copy(warm).lerp(brown, q.h * .3).lerp(dark, band(fract((q.v - (1 - q.u * q.u) * .14) * 2 + .3 + (q.h - .5) * .3), .5, .15, .10) * .72).lerp(pale, step(q.e, .8, .97) * .75);
    },
    lining: softLining(ink(0xd9ccb0), ink(0xb7a581)),
    primary: notched(ink(0x65543f), ink(0xdccca6), 8), secondary: barred(ink(0x7e5d3d), ink(0xd8c294), 6, .28, ink(0xd8c294)),
    under: plain(ink(0xb5a88d), ink(0x978a70)),
    tail: plain(ink(0x4a382a), ink(0x33261c), ink(0x5a4532)), tailOuter: plain(ink(0x3e2f24), ink(0x2a2019)), tailUnder: plain(ink(0x4b3c2f), ink(0x382c22)),
  };
}

/* --------------------------------------------------------------- partridge */
function hun(): Coat {
  const orange = ink(0xc56a2e), grey = ink(0x9b9a91), light = ink(0xc0beb2), brown = ink(0x8a6c4a), rust = ink(0x84391d), dark = ink(0x4a3a2b);
  return {
    body(q, c) {
      const y = q.py - .036;
      if (q.pz > .064) {
        const face = step(q.pz + Math.max(0, -y) * .45, .080, .085) * (1 - step(y, .0085, .0115));
        c.copy(q.up > .15 ? brown : light).lerp(grey, vermicule(q.u, q.v, q.h, 3) * .5).lerp(BUFF, step(q.e, .72, .95) * step(q.up, .1, .5) * .5);
        c.lerp(dark, step(q.pup, .7, .92) * step(q.pz, .072, .08) * .45);
        c.lerp(orange, face * .95);
        c.lerp(brown, face * band(q.pz + y * .3, .094, .004, .003) * band(y, .002, .005, .003) * .4);
        return;
      }
      if (q.up > .30) {
        c.copy(brown).lerp(grey, .30 + q.h * .2).lerp(dark, vermicule(q.u, q.v, q.h, 6) * .28);
        c.lerp(rust, band(q.v, .78, .05, .05) * .55).lerp(CREAM, (1 - step(Math.abs(q.u), .04, .10)) * .7);
        return;
      }
      if (q.z > .006) { c.copy(light).lerp(grey, .25 + vermicule(q.u, q.v, q.h, 7) * .55); return; }
      // The horseshoe, low on the breast.
      const shoe = 1 - step(Math.hypot((q.z + .016) / .020, (q.up + .86) / .30), .86, 1.0);
      if (q.up < -.50) { c.copy(WHITE).lerp(BUFF, step(-.05 - q.z, 0, .03) * .6).lerp(grey, vermicule(q.u, q.v, q.h, 6) * .12).lerp(rust, shoe * .95); return; }
      // Flanks: grey, each feather crossed by one broad chestnut bar.
      c.copy(light).lerp(grey, vermicule(q.u, q.v, q.h, 6) * .5).lerp(rust, band(q.v, .74, .11, .05) * .92).lerp(WHITE, step(q.v, .90, .96) * .6);
    },
    covert(q, c) {
      c.copy(brown).lerp(grey, .2 + q.h * .2).lerp(rust, band(q.v, .62, .10, .08) * .45 + q.h * .08).lerp(dark, vermicule(q.u, q.v, q.h, 6) * .24);
      c.lerp(CREAM, (1 - step(Math.abs(q.u), .06, .13)) * .85);
    },
    lining: softLining(ink(0xdcd6c6), ink(0xbdb39d)),
    primary: barred(ink(0x77664f), ink(0xcfbd97), 9, .24), secondary: barred(ink(0x856a48), ink(0xcdb68a), 7, .24, ink(0xb0946a)),
    under: plain(ink(0xbdb4a2), ink(0x9f9583)),
    tail: barred(ink(0x93795a), ink(0x5d4a35), 9, .24), tailOuter: plain(ink(0xa84f26), ink(0x8c3f1e)), tailUnder: plain(ink(0xa5552e), ink(0x874423)),
  };
}
function chukar(): Coat {
  const slate = ink(0x8b949b), rose = ink(0x9c8a82), face = ink(0xeadfc2), black = ink(0x1f1e1f), rust = ink(0x7b3d22), buff = ink(0xcfa66c), ash = ink(0xbfc3c2), quill = ink(0x5c5550);
  return {
    body(q, c) {
      const y = q.py - .041, back = step(q.up, -.05, .35);
      if (q.pz > .040) {
        c.copy(slate).lerp(rose, back * .45 + q.h * .12).lerp(ash, step(q.e, .7, 1) * .25);
        // Cream face inside a black necklace: through the eye, down the
        // cheek, and closed low on the throat.
        const rim = Math.hypot((q.pz - .101) / .037, (y + .007) / .0155), inside = y < .0035 || q.pz < .08;
        const ring = band(rim, 1.0, .10, .05), low = 1 - step(y, .0045, .0065);
        if (inside && rim < 1 && low > 0) c.lerp(face, low);
        c.lerp(black, ring * low);
        c.lerp(black, band(y, .0052, .0022, .0010) * step(q.pz, .072, .078) * (1 - step(Math.abs(q.pup), .95, .99)));
        c.lerp(WHITE, band(y, .0093, .0012, .001) * step(q.pz, .092, .100) * .45);
        return;
      }
      if (q.up > .22) { c.copy(slate).lerp(rose, .30 + q.h * .3).lerp(ash, step(q.e, .72, 1) * .28).lerp(black, (1 - step(Math.abs(q.u), .02, .08)) * .18); return; }
      if (q.z > .018) { c.copy(slate).lerp(ash, step(q.e, .6, 1) * .35 + q.h * .1); return; }
      if (q.up > -.58) {
        // Bold flank bars, unbroken down the side: a black edge, a cream
        // field, black again and a chestnut tip.
        const at = fract((q.pz - .018 + (q.pup + .2) * .004) / -.0135);
        c.copy(face).lerp(black, band(at, .22, .10, .04)).lerp(rust, band(at, .40, .08, .05) * .85);
        c.lerp(slate, step(q.up, .02, .22) * .7);
        return;
      }
      c.copy(buff).lerp(CREAM, step(q.e, .5, 1) * .35 + q.h * .15);
    },
    covert(q, c) { c.copy(slate).lerp(rose, .42 + q.h * .25).lerp(ash, step(q.e, .7, .97) * .42).lerp(black, (1 - step(Math.abs(q.u), .03, .09)) * .22); },
    lining: softLining(ink(0xd6d4cb), ink(0xb4b0a6)),
    primary(u, v, c) { c.copy(quill).lerp(BLACK, step(v, .4, 1) * .25).lerp(BUFF, step(u, .35, .6) * band(v, .60, .22, .12) * .9).lerp(BLACK, (1 - step(Math.abs(u), .02, .07)) * .35); },
    secondary: plain(ink(0x7d7a78), ink(0x5d5a59), ink(0xa09a92)), under: plain(ink(0xaaa69c), ink(0x86827a)),
    tail: plain(ink(0x8b8f92), ink(0x7c7672)), tailOuter: plain(ink(0x96502c), ink(0x874423)), tailUnder: plain(ink(0x9d5f3c), ink(0x87492a)),
  };
}

const COATS: Record<GamebirdId, () => Coat> = { ringneck: rooster, 'ringneck:hen': hen, bobwhite, sharptail, 'prairie-chicken': prairieChicken, hun, chukar };
export const gamebirdCoat = (id: GamebirdId): Coat => COATS[id]();

/* ------------------------------------------------------------------- atlas */
export interface AtlasRect { x: number; y: number; w: number; h: number }
/** The atlas in cells of a 768 by 384 sheet. Long feathers lie on their sides. */
export const ATLAS_W = 768, ATLAS_H = 384;
const strip = (row: number): AtlasRect => ({ x: 384, y: 256 + row * 32, w: 384, h: 32 });
const short = (row: number): AtlasRect => ({ x: 640, y: row * 32, w: 128, h: 32 });
export const CELLS = {
  body: { x: 0, y: 0, w: 384, h: 384 }, covert: { x: 384, y: 0, w: 256, h: 160 }, lining: { x: 384, y: 160, w: 256, h: 96 },
  tail: strip(0), tailOuter: strip(1), tailUnder: strip(2), primary: strip(3),
  secondary: short(0), under: short(1), plain: short(2),
} satisfies Record<string, AtlasRect>;
export type CellName = keyof typeof CELLS;

/** Where the body lies: `at(z)` gives a section's half-width, reach up and down, and height. */
export interface BodyMap { z0: number; z1: number; head: number; at(z: number): { w: number; up: number; down: number; y: number } }

const LANES = 28, OVERLAP = 2.3, WIDE = .66;
/** The feather showing at a point of a shingled coat: the foremost row that still covers it. */
function shingle(row: number, lane: number, out: { j: number; k: number; u: number; v: number; e: number }): void {
  const first = Math.floor(row - OVERLAP) + 1, last = Math.floor(row);
  for (let j = first; j <= last; j++) {
    const shift = j & 1 ? .5 : 0, k = Math.round(lane - shift), u = (lane - shift - k) / WIDE, v = (row - j) / OVERLAP;
    const e = v < .5 ? Math.abs(u) : Math.hypot(u, (v - .5) / .5);
    if (e <= 1 || j === last) { out.j = j; out.k = k; out.u = clamp(u, -1, 1); out.v = clamp(v); out.e = Math.min(1, e); return; }
  }
}

/** Paint one bird's atlas. `scale` 1 is the full sheet; .5 the light one. */
export function paintGamebird(id: GamebirdId, map: BodyMap, scale = 1): { data: Uint8Array; width: number; height: number } {
  const coat = gamebirdCoat(id), width = Math.round(ATLAS_W * scale), height = Math.round(ATLAS_H * scale);
  const data = new Uint8Array(width * height * 4), c = new THREE.Color(), f = { j: 0, k: 0, u: 0, v: 0, e: 0 };
  const cell = (rect: AtlasRect, paint: (x: number, y: number) => void) => {
    const w = Math.round(rect.w * scale), h = Math.round(rect.h * scale), x0 = Math.round(rect.x * scale), y0 = Math.round(rect.y * scale);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      paint((x + .5) / w, (y + .5) / h);
      const i = ((y0 + y) * width + x0 + x) * 4, grain = .97 + noise(x0 + x, y0 + y) * .06;
      data[i] = toByte(c.r * grain); data[i + 1] = toByte(c.g * grain); data[i + 2] = toByte(c.b * grain); data[i + 3] = 255;
    }
  };
  // Rows are half as long on the head and neck, where feathers are small.
  const bodyStep = .0098, headStep = .0052, neck = (map.z1 - map.head) / headStep;
  const rowOf = (z: number) => z > map.head ? (map.z1 - z) / headStep : neck + (map.head - z) / bodyStep;
  const zOf = (row: number) => row < neck ? map.z1 - row * headStep : map.head - (row - neck) * bodyStep;
  const q: BodyPoint = { z: 0, up: 0, pz: 0, py: 0, pup: 0, u: 0, v: 0, e: 0, h: 0, h2: 0 };
  let rowZ = NaN, section = map.at(0);
  cell(CELLS.body, (x, y) => {
    const z = map.z0 + (map.z1 - map.z0) * y;
    if (z !== rowZ) { rowZ = z; section = map.at(z); }
    shingle(rowOf(z), x * LANES, f);
    // Lane 0 is the belly seam, half way round is the back.
    const lane = ((f.k + (f.j & 1 ? .5 : 0)) % LANES + LANES) % LANES;
    q.u = f.u; q.v = f.v; q.e = f.e; q.pz = z; q.z = zOf(f.j + OVERLAP * .7); q.up = -Math.cos(lane / LANES * Math.PI * 2);
    q.pup = -Math.cos(x * Math.PI * 2); q.py = section.y + q.pup * (q.pup > 0 ? section.up : section.down);
    q.h = noise(f.j, lane); q.h2 = noise(lane + 31, f.j + 7);
    coat.body(q, c);
    // Each feather lies in the shade of the one before it.
    c.multiplyScalar(.80 + .24 * step(f.v, .34, .72) - .05 * step(f.e, .88, 1));
  });
  const p: CovertPoint = { s: 0, d: 0, u: 0, v: 0, e: 0, h: 0 };
  const quilt = (rows: number, lanes: number, paint: (q: CovertPoint, c: THREE.Color) => void, depth: number) => (x: number, y: number) => {
    shingle(y * rows + 1.4, x * lanes, f);
    p.s = x; p.d = y; p.u = f.u; p.v = f.v; p.e = f.e; p.h = noise(f.j + 3, f.k);
    paint(p, c); c.multiplyScalar(1 - depth + (depth + .04) * step(f.v, .34, .72));
  };
  cell(CELLS.covert, quilt(8, 18, coat.covert, .22)); cell(CELLS.lining, quilt(4, 13, coat.lining, .10));
  const vane = (paint: Vane) => (x: number, y: number) => {
    const u = y * 2 - 1; paint(u, x, c);
    // Barbs, and the quill's shaded trough.
    c.multiplyScalar(.98 + .04 * Math.sin((x * 90 - Math.abs(u) * 9) * 2.1) - .10 * step(Math.abs(u), .7, 1));
  };
  for (const name of ['tail', 'tailOuter', 'tailUnder', 'primary', 'secondary', 'under'] as const) cell(CELLS[name], vane(coat[name]));
  cell(CELLS.plain, () => { c.setRGB(1, 1, 1); });
  // Whatever the cells leave over takes the wing's tone, so no edge bleeds black.
  for (let i = 3; i < data.length; i += 4) if (!data[i]) { data[i - 3] = data[i - 2] = data[i - 1] = 150; data[i] = 255; }
  return { data, width, height };
}
/** Linear to an sRGB byte. */
function toByte(v: number): number {
  const x = v <= 0 ? 0 : v >= 1 ? 1 : v;
  return Math.round((x <= .0031308 ? x * 12.92 : 1.055 * Math.pow(x, .41666) - .055) * 255);
}
