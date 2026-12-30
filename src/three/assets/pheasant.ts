import { pheasantWingPhase } from '../pheasantWingMotion';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** The pheasant's legs, and how its legs, tail and wings move through a rise.
 * The bird itself is built in gamebird.ts. */
const LEGS = new THREE.Color(0x6e6152), HEN_LEGS = new THREE.Color(0x7d6f5c);

function paint(geo: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const colors = new Float32Array(geo.attributes.position.count * 3);
  for (let i = 0; i < colors.length; i += 3) colors.set([color.r, color.g, color.b], i);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3)); geo.deleteAttribute('uv');
  return geo;
}
function join(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const flat = parts.map(p => p.index ? p.toNonIndexed() : p), geo = mergeGeometries(flat)!;
  new Set([...parts, ...flat]).forEach(p => p.dispose());
  geo.computeBoundingSphere(); return geo;
}

/** Both legs hanging from the hip line (the mesh origin): grey shanks with
 * three forward toes and a hind toe. Rotate about X to tuck them aft. Both,
 * or one: a runner strides them in turn. */
export function buildPheasantLegs(hen=false, sides: readonly (-1|1)[] = [-1,1]):THREE.BufferGeometry {
  const tone = hen ? HEN_LEGS : LEGS, parts:THREE.BufferGeometry[]=[];
  for (const side of sides) {
    const x=side*.012;
    parts.push(paint(new THREE.CylinderGeometry(.0028,.0023,.05,5).translate(x,-.025,0),tone));
    for (const yaw of [-.45,0,.45]) {
      parts.push(paint(new THREE.CylinderGeometry(.0015,.0011,.02,4).rotateX(Math.PI/2).translate(0,0,.01).rotateY(yaw).translate(x,-.05,0),tone));
    }
    parts.push(paint(new THREE.CylinderGeometry(.0013,.001,.008,4).rotateX(Math.PI/2).translate(x,-.05,-.004),tone));
  }
  return join(parts);
}

/** Leg rotation about X from the launch clock: hanging on the jump, tucked aft
 * within the first strokes. */
export function pheasantLegTuck(airMs:number):number {
  return THREE.MathUtils.lerp(.35,1.45,THREE.MathUtils.smoothstep(airMs,180,700));
}

/** Tail spread from the launch clock: fanned on the climb, closing as the
 * bird levels out. */
export function pheasantTailFan(airMs:number,gliding:boolean):number {
  return gliding ? .3 : .1+.85*Math.exp(-Math.max(0,airMs)/800);
}

/** How far the head comes down to level as the body climbs, as a share of the limp neck's bend.
 * The bird looks where it is going, not up its own back. */
export function pheasantHeadLevel(pitchUp:number):number {
  return .52*THREE.MathUtils.clamp(pitchUp/1.1,0,1);
}

/** How far the hand bends up under the bird's weight: hard on the downstroke, a little on set wings. */
export function pheasantWingLoad(seconds:number,hz:number,phaseOffset:number,gliding:boolean):number {
  return wingLoad(pheasantWingPhase(seconds,hz,phaseOffset),seconds,gliding);
}

/** The same for any bird, from the phase of its own beat. */
export function wingLoad(phase:number,seconds:number,gliding:boolean):number {
  if (gliding) return .22;
  const drive=THREE.MathUtils.smoothstep(-Math.cos(phase),.05,.95);
  return drive*(.55+.45*Math.exp(-Math.max(0,seconds)/.55));
}

/** Same launch cadence as flight, with a narrow recovery and broad drive.
 * Values depend only on the flight clock, so pause and capture agree. */
export function pheasantWingbeat(seconds:number,hz:number,climb:number,phaseOffset=0):{angle:number;recovery:number} {
  const burst=Math.exp(-Math.max(0,seconds)/.55);
  const phase=pheasantWingPhase(seconds,hz,phaseOffset);
  return {
    angle:.05+Math.sin(phase)*(.58+climb*.28+burst*.28),
    // Positive angular velocity raises the wings. Open before the next
    // downward drive, rather than keeping the span rigid throughout.
    recovery:THREE.MathUtils.smoothstep(Math.cos(phase),-.15,.8),
  };
}
