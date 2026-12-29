import * as THREE from 'three';

/**
 * The bending parts of the dog beyond its hinges: a back of four links, a tail
 * of four and ears of two. The skins (the plain body's and the sculpted
 * dogs' alike) are weighted to whole parts, `body`, `pelvis`, `tail` and each
 * ear; `shareAlongChains` spreads those weights along the links by where each
 * point lies in the bind pose. Every link rests at the identity, so the bind
 * pose, the paws and the mouth stay exactly where they were.
 */
export interface ChainLink { name: string; at: number; soft: number }
export interface Chain { links: readonly ChainLink[]; along: 'back' | 'down' }

/** Where the back bends (body frame, z ahead): behind the ribs' middle, at the last rib, and over the croup. */
export const SPINE_JOINTS = { spine: [0, .588, .005], loin: [0, .592, -.088], pelvis: [0, .584, -.168] } as const;
/** How a bend of the whole back is shared over its links; most in the loin, as in a dog. */
export const SPINE_SHARE = { spine: .27, loin: .40, pelvis: .33 } as const;
/** How a turn's curve is shared, and the hips' roll, which belongs mostly to the croup. */
export const CURVE_SHARE = { spine: .36, loin: .36, pelvis: .28 } as const;
export const ROLL_SHARE = { spine: .15, loin: .30, pelvis: .55 } as const;
export const TAIL_JOINTS = ['tail', 'tail-2', 'tail-3', 'tail-4'] as const;
export const EAR_TIP_DROP = .072;

export function spineChain(): Chain {
  return { along: 'back', links: [
    { name: 'body', at: 0, soft: 0 },
    { name: 'spine', at: -SPINE_JOINTS.spine[2], soft: .060 },
    { name: 'loin', at: -SPINE_JOINTS.loin[2], soft: .050 },
    { name: 'pelvis', at: -SPINE_JOINTS.pelvis[2], soft: .048 },
  ] };
}

/** A tail whose root lies at `rootZ` in the bind pose. */
export function tailChain(rootZ: number, length: number): Chain {
  return { along: 'back', links: TAIL_JOINTS.map((name, i) => ({ name, at: -rootZ + length * i / 4, soft: i ? length / 8 : 0 })) };
}

export function earChain(side: 'left' | 'right', rootY: number): Chain {
  return { along: 'down', links: [{ name: `ear-${side}`, at: 0, soft: 0 }, { name: `ear-${side}-tip`, at: EAR_TIP_DROP - rootY, soft: .030 }] };
}

/**
 * Join the lips at their corner. The sculpted jaw is its own piece, so an open
 * mouth would gape back to the hinge with nothing between; behind the corner
 * the edges of both pieces share the jaw's swing equally and stay together,
 * and part gradually ahead of it, as a dog's cheek does.
 */
export function joinLips(geometry: THREE.BufferGeometry, bones: readonly string[], drop = 0): void {
  const position = geometry.getAttribute('position'), index = geometry.getAttribute('skinIndex').array, weight = geometry.getAttribute('skinWeight').array, head = bones.indexOf('head'), jaw = bones.indexOf('jaw');
  for (let i = 0; i < position.count; i++) {
    let whole = -1; for (let k = 0; k < 4; k++) if ((index[i * 4 + k] === head || index[i * 4 + k] === jaw) && weight[i * 4 + k] > 200) whole = k;
    if (whole < 0) continue;
    // Head space, as the sculpt was made in (tools3d/assets/dogs/build_dogs.py), and the height over the line of the lips.
    const x = Math.abs(position.getX(i)) / 1.15, y = (position.getY(i) + drop - .70975) / 1.15, z = (position.getZ(i) - .33125) / 1.15;
    const over = y - (-.0470 - .045 * (z - .03) - .78 * Math.max(x - .002, 0)), own = index[i * 4 + whole] === jaw;
    const back = (1 - THREE.MathUtils.smoothstep(z, .066, .112)) * THREE.MathUtils.smoothstep(z, -.012, .020);
    const share = .5 * back * (own ? 1 - THREE.MathUtils.smoothstep(-over, .002, .020) : 1 - THREE.MathUtils.smoothstep(over, .006, .046));
    const given = Math.round(share * weight[i * 4 + whole]); if (given <= 0) continue;
    const other = own ? head : jaw; let at = -1; for (let k = 0; k < 4; k++) if (k !== whole && (index[i * 4 + k] === other || weight[i * 4 + k] === 0)) { at = k; if (index[i * 4 + k] === other) break; }
    if (at < 0) continue;
    index[i * 4 + at] = other; weight[i * 4 + at] += given; weight[i * 4 + whole] -= given;
  }
}

/** Spread each chain's weight over its links, in place. At most four bones hold a point. */
export function shareAlongChains(geometry: THREE.BufferGeometry, bones: readonly string[], chains: readonly Chain[]): void {
  const position = geometry.getAttribute('position'), index = geometry.getAttribute('skinIndex') as THREE.BufferAttribute, weight = geometry.getAttribute('skinWeight') as THREE.BufferAttribute;
  const whole = weight.normalized ? 255 : 1, held = new Float64Array(bones.length);
  const known = chains.map(chain => ({ chain, ids: chain.links.map(link => bones.indexOf(link.name)) }));
  for (let i = 0; i < position.count; i++) {
    held.fill(0);
    for (let k = 0; k < 4; k++) held[index.array[i * 4 + k]] += weight.array[i * 4 + k];
    let touched = false;
    for (const { chain, ids } of known) {
      let sum = 0; for (const id of ids) sum += held[id];
      if (sum <= 0) continue;
      touched = true;
      const s = chain.along === 'back' ? -position.getZ(i) : -position.getY(i);
      let past = 1;
      for (let k = 0; k < ids.length; k++) {
        const next = chain.links[k + 1], over = next ? THREE.MathUtils.smoothstep(s, next.at - next.soft, next.at + next.soft) : 0;
        held[ids[k]] = sum * (past - Math.min(past, over)); past = Math.min(past, over);
      }
    }
    if (!touched) continue;
    const top: [number, number][] = [[0, 0], [0, 0], [0, 0], [0, 0]];
    for (let b = 0; b < held.length; b++) {
      if (held[b] <= top[3][1]) continue;
      top[3] = [b, held[b]];
      for (let k = 3; k > 0 && top[k][1] > top[k - 1][1]; k--) [top[k], top[k - 1]] = [top[k - 1], top[k]];
    }
    const total = top.reduce((sum, [, w]) => sum + w, 0);
    // Packed weights are whole steps that must still come to exactly one.
    let left = whole;
    for (let k = 3; k >= 0; k--) {
      const share = k === 0 ? left : whole === 255 ? Math.round(top[k][1] / total * 255) : top[k][1] / total;
      left -= share; index.array[i * 4 + k] = share > 0 ? top[k][0] : 0; weight.array[i * 4 + k] = share;
    }
  }
  index.needsUpdate = weight.needsUpdate = true;
}
