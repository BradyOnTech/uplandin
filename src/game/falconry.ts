/** Engine-free goshawk pursuit. Positions and velocities are metres/seconds.
 * The handler offers a visible slip; this simulation owns pursuit, binding,
 * recall and recovery. No outcome dice or renderer collision decides a catch.
 */
export interface FlightPoint { x: number; y: number; z: number }
export interface QuarryTarget extends FlightPoint {
  id: number;
  vx: number; vy: number; vz: number;
}
export interface GoshawkAim { x: number; y: number; z: number }
export type GoshawkGuidance = (subject: {position: FlightPoint; heading: number}, quarry: QuarryTarget) => GoshawkAim;
export type GoshawkPhase = 'fist' | 'launching' | 'chasing' | 'settling' | 'on-quarry' | 'picking-up' | 'returning';
export type FalconryEvent = { type: 'bound' | 'recovered'; birdId: number; position: FlightPoint }
  | { type: 'landed'; birdId: number; position: FlightPoint }
  | { type: 'missed'; why: 'winded' | 'lost' }
  | { type: 'passed' | 'recalled' | 'returned' };
/** Moves a point off ground the handler could not walk to. */
export type HawkGround = (at: { x: number; z: number }) => { x: number; z: number };
export const GOSHAWK = {
  slipRange: 55, catchRadius: .65, recoveryRange: 1.35, pickupSeconds: 1.15,
  launchSeconds: .42, maxPursuitSeconds: 12, speed: 23, acceleration: 13,
  turnRate: 2.5, returnSpeed: 15,
  /** A goshawk is a sprinter: full speed this long, then it fades to a share of it. */
  sprintSeconds: 5, fadeSeconds: 2.6, windedShare: .68,
  /** Feet thrown forward for the bind, it is committed: inside this range it steers this much less. */
  commitRange: 3.2, commitTurn: .42,
  /** It answers what the quarry did this long ago. */
  reaction: .13,
  /** A pass is a miss inside this many metres; blown and falling back past this, it gives up. */
  passRange: 2.4, giveUpRange: 6, blownSeconds: 1.2,
  /** Bound together they carry on, dropping, and drag to a stop on the ground. */
  boundCarry: .62, boundGravity: 8.5, boundFall: 7, airDrag: 1.7, groundDrag: 5.5,
  /** How fast a pair down past a fence or on a rock is worked back to open ground. */
  openGroundSpeed: 5,
} as const;
/** What a hawk's fitness and craft change (hawkSeason.ts); the rest is any goshawk. */
export interface HawkAbility { sprintSeconds: number; reaction: number; commitTurn: number }
/** A hawk in fair condition that has seen a few birds: the practice drill's. */
export const STEADY_HAWK: HawkAbility = { sprintSeconds: GOSHAWK.sprintSeconds, reaction: GOSHAWK.reaction, commitTurn: GOSHAWK.commitTurn };
const distance = (a: FlightPoint, b: FlightPoint) => Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const wrap = (a: number) => Math.atan2(Math.sin(a),Math.cos(a));
const clamp = (v: number, lo: number, hi: number) => Math.max(lo,Math.min(hi,v));

/** Only airborne, visible quarry in the handler's forward view can be offered.
 * The hawk commits to one bird and does not switch to an easier covey mate.
 */
export function selectSlipTarget(origin: FlightPoint, forward: FlightPoint, targets: readonly QuarryTarget[], visible: (q: QuarryTarget)=>boolean = ()=>true): QuarryTarget | undefined {
  let best: QuarryTarget | undefined, score = Infinity;
  for (const q of targets) {
    const d=distance(origin,q);
    const dot=((q.x-origin.x)*forward.x+(q.y-origin.y)*forward.y+(q.z-origin.z)*forward.z)/Math.max(.01,d);
    if (d>GOSHAWK.slipRange || dot<.55 || !visible(q)) continue;
    const cost=d+(1-dot)*30;
    if (cost<score) {score=cost;best=q;}
  }
  return best;
}

/** Trunks, posts and walls near a point, x and z as x and y. */
export type FlightSolids = (x: number, z: number, reach: number) => readonly { x: number; y: number; radius: number }[];
/** How far ahead a bird on the wing reads a trunk or a wall, and the room it leaves. */
const LOOK_AHEAD = 17, WING_ROOM = 1.1;

/** The nearest heading to `heading` that passes every trunk and wall ahead.
 * Neighbouring circles merge into one obstacle, so a barn is rounded and never
 * threaded. The turn comes on gradually as the obstacle nears. */
export function clearHeading(at: { x: number; z: number }, heading: number, solids: FlightSolids): number {
  const blocked: { lo: number; hi: number; near: number }[] = [];
  for (const solid of solids(at.x,at.z,LOOK_AHEAD)) {
    const dx=solid.x-at.x,dz=solid.y-at.z,d=Math.hypot(dx,dz),room=solid.radius+WING_ROOM;
    if (d-solid.radius>LOOK_AHEAD) continue;
    const bearing=wrap(Math.atan2(dz,dx)-heading);
    if (Math.abs(bearing)>1.9) continue;
    const half=d>room ? Math.asin(room/d) : Math.PI/2;
    blocked.push({lo:bearing-half,hi:bearing+half,near:d-solid.radius});
  }
  let lo=0,hi=0,near=Infinity;
  for (let grew=true; grew;) {
    grew=false;
    for (const b of blocked) {
      if (b.lo>=hi || b.hi<=lo) continue;
      if (b.lo<lo) {lo=b.lo;grew=true;}
      if (b.hi>hi) {hi=b.hi;grew=true;}
      near=Math.min(near,b.near);
    }
  }
  if (lo===0 && hi===0) return heading;
  const turn=-lo<hi ? lo : hi,t=clamp((LOOK_AHEAD-near)/(LOOK_AHEAD*.45),0,1);
  return heading+clamp(turn,-1.5,1.5)*t*t*(3-2*t);
}

/** Closest relative separation during a tick; fast passes cannot tunnel. */
export function sweptSeparation(a: FlightPoint, b: FlightPoint): number {
  const dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z;
  const t=clamp(-(a.x*dx+a.y*dy+a.z*dz)/(dx*dx+dy*dy+dz*dz || 1),0,1);
  return Math.hypot(a.x+dx*t,a.y+dy*t,a.z+dz*t);
}

export class GoshawkFlight {
  constructor(private readonly guidance?: GoshawkGuidance) {}
  /** How this hawk flies; set before a slip. */
  ability: HawkAbility = STEADY_HAWK;
  phase: GoshawkPhase = 'fist';
  position: FlightPoint = {x:0,y:0,z:0};
  velocity: FlightPoint = {x:0,y:0,z:0};
  heading = 0;
  targetId: number | null = null;
  flights = 0;
  catches = 0;
  recovered = 0;
  misses = 0;
  recalls = 0;
  elapsed = 0;
  readyIn = 0;
  private phaseSeconds = 0;
  private speed = 0;
  private previousQuarry: FlightPoint | null = null;
  private groundSeconds = 0;
  /** How the quarry was flying, as the hawk has taken it in so far. */
  private read: { x: number; y: number; z: number } | null = null;
  private nearest = Infinity;
  /** Passes at this quarry that failed to bind. */
  passes = 0;

  /** The sprint it has left: 1 fresh, 0 blown. */
  get wind(): number { return 1-clamp((this.elapsed-this.ability.sprintSeconds)/GOSHAWK.fadeSeconds,0,1); }

  get holdsDog(): boolean { return this.phase !== 'fist'; }
  get canEnd(): boolean { return this.phase === 'fist'; }

  slip(origin: FlightPoint, target: QuarryTarget): boolean {
    if (this.phase !== 'fist' || this.readyIn>0 || distance(origin,target)>GOSHAWK.slipRange) return false;
    this.position={...origin}; this.velocity={x:0,y:0,z:0};
    this.targetId=target.id; this.previousQuarry={...target};
    this.heading=Math.atan2(target.z-origin.z,target.x-origin.x);
    this.phase='launching'; this.phaseSeconds=0; this.elapsed=0; this.speed=5;
    this.read={x:target.vx,y:target.vy,z:target.vz};this.nearest=Infinity;this.passes=0;
    this.flights++;
    return true;
  }

  recall(): FalconryEvent[] {
    if (this.phase !== 'launching' && this.phase !== 'chasing') return [];
    this.phase='returning'; this.phaseSeconds=0; this.targetId=null;
    this.recalls++;
    return [{type:'recalled'}];
  }

  recover(handler: FlightPoint, dogSettled: boolean): boolean {
    if (this.phase!=='on-quarry' || this.targetId===null || !dogSettled ||
      Math.hypot(handler.x-this.position.x,handler.z-this.position.z)>GOSHAWK.recoveryRange) return false;
    this.phase='picking-up'; this.phaseSeconds=0;
    return true;
  }

  get pickupProgress(): number { return this.phase==='picking-up' ? clamp(this.phaseSeconds/GOSHAWK.pickupSeconds,0,1) : 0; }

  /** The finished dog lies beside a bound hawk, clear of its feet and quarry. */
  guardPoint(): FlightPoint | null {
    if (!['settling','on-quarry','picking-up'].includes(this.phase)) return null;
    return {x:this.position.x-Math.sin(this.heading)*2.4,y:this.position.y,z:this.position.z+Math.cos(this.heading)*2.4};
  }

  /** Read-only subject for the detached flight view. It owns no hunter input. */
  flightSubject() { return {phase:this.phase,position:{...this.position},velocity:{...this.velocity},heading:this.heading,targetId:this.targetId}; }

  /** True once a bound pair has hit the ground and is dragging to a stop. */
  get grounded(): boolean { return this.phase==='on-quarry' || (this.phase==='settling' && this.groundSeconds>0); }

  step(dt: number, fist: FlightPoint, targets: readonly QuarryTarget[], ground: (x:number,z:number)=>number, open?: HawkGround, solids?: FlightSolids): FalconryEvent[] {
    if (!(dt>0)) return [];
    this.readyIn=Math.max(0,this.readyIn-dt);
    this.phaseSeconds+=dt;
    if (this.phase==='fist') {this.position={...fist}; return [];}
    if (this.phase==='on-quarry') return [];
    if (this.phase==='picking-up') {
      if (this.phaseSeconds<GOSHAWK.pickupSeconds) return [];
      const event: FalconryEvent={type:'recovered',birdId:this.targetId!,position:{...this.position}};
      this.recovered++;this.targetId=null;this.phase='fist';this.readyIn=.8;
      this.position={...fist};this.velocity={x:0,y:0,z:0};
      return [event];
    }
    if (this.phase==='settling') return this.settle(dt,ground,open);
    const returning=this.phase==='returning';
    const quarry=returning ? undefined : targets.find(q=>q.id===this.targetId);
    this.elapsed+=dt;
    if (!returning && (!quarry || this.elapsed>GOSHAWK.maxPursuitSeconds)) {
      return this.giveUp(quarry ? 'winded' : 'lost');
    }
    const gap=quarry ? distance(this.position,quarry) : 0;
    const blown=this.elapsed-this.ability.sprintSeconds-GOSHAWK.fadeSeconds;
    if (quarry && (this.wind<.3 && gap>GOSHAWK.giveUpRange || blown>GOSHAWK.blownSeconds)) return this.giveUp('winded');
    const destination=quarry ?? fist;
    // At the glove, flare and reach for the hand rather than continuing a
    // banked turn. The hand moves as the handler watches the approaching hawk;
    // a minimum-speed pursuit here can orbit that moving target indefinitely.
    if (returning && distance(this.position,fist)<2.4) {
      const blend=1-Math.exp(-dt*9),before={...this.position};
      this.position={x:before.x+(fist.x-before.x)*blend,y:before.y+(fist.y-before.y)*blend,z:before.z+(fist.z-before.z)*blend};
      this.velocity={x:(this.position.x-before.x)/dt,y:(this.position.y-before.y)/dt,z:(this.position.z-before.z)/dt};
      // The handler reaches to meet the feet during the final flare.
      if (distance(this.position,fist)<.65) {
        this.phase='fist';this.position={...fist};this.velocity={x:0,y:0,z:0};this.readyIn=.8;
        return [{type:'returned'}];
      }
      return [];
    }
    const before={...this.position};
    const lead=quarry ? clamp(gap/55,.06,.38) : 0,seen=1-Math.exp(-dt/this.ability.reaction);
    const read=this.read ??= {x:0,y:0,z:0};
    if (quarry) {read.x+=(quarry.vx-read.x)*seen;read.y+=(quarry.vy-read.y)*seen;read.z+=(quarry.vz-read.z)*seen;}
    // Where the quarry would be had it flown on as the hawk last understood.
    const behind=quarry ? Math.min(this.ability.reaction,gap/20) : 0;
    const aim=quarry && this.guidance ? this.guidance({position:{...before},heading:this.heading},{...quarry}) : quarry
      ? {x:quarry.x+(read.x-quarry.vx)*behind+read.x*lead,y:quarry.y+(read.y-quarry.vy)*behind+read.y*lead,z:quarry.z+(read.z-quarry.vz)*behind+read.z*lead} : {...fist};
    const tx=aim.x,tz=aim.z;
    let desired=Math.atan2(tz-before.z,tx-before.x);
    // Above the roofs and crowns there is nothing to go round.
    if (solids && before.y-ground(before.x,before.z)<8 && distance(before,destination)>1.5) desired=clearHeading(before,desired,solids);
    const agility=GOSHAWK.turnRate*(quarry && gap<GOSHAWK.commitRange ? this.ability.commitTurn : 1)*dt;
    const turn=clamp(wrap(desired-this.heading),-agility,agility);
    this.heading+=turn;
    const turnCost=1-.23*Math.min(1,Math.abs(turn)/Math.max(.001,GOSHAWK.turnRate*dt));
    let maxSpeed=(returning ? GOSHAWK.returnSpeed : GOSHAWK.speed*(GOSHAWK.windedShare+(1-GOSHAWK.windedShare)*this.wind))*turnCost;
    if (returning) maxSpeed=Math.min(maxSpeed,Math.max(1,distance(before,fist)*2))*Math.max(.15,Math.cos(wrap(desired-this.heading)));
    this.speed+=clamp(maxSpeed-this.speed,-18*dt,GOSHAWK.acceleration*dt);
    const nx=before.x+Math.cos(this.heading)*this.speed*dt;
    const nz=before.z+Math.sin(this.heading)*this.speed*dt;
    const desiredY=Math.max(ground(nx,nz)+.25,aim.y);
    const ny=before.y+clamp(desiredY-before.y,-6*dt,7*dt);
    this.position={x:nx,y:Math.max(ground(nx,nz)+.2,ny),z:nz};
    this.velocity={x:(nx-before.x)/dt,y:(this.position.y-before.y)/dt,z:(nz-before.z)/dt};
    if (this.phase==='launching' && this.phaseSeconds>=GOSHAWK.launchSeconds) this.phase='chasing';
    if (quarry && this.phase==='chasing') {
      const prev=this.previousQuarry ?? quarry;
      const a={x:before.x-prev.x,y:before.y-prev.y,z:before.z-prev.z};
      const b={x:nx-quarry.x,y:this.position.y-quarry.y,z:nz-quarry.z};
      if (sweptSeparation(a,b)<=GOSHAWK.catchRadius) {
        // The hawk hits faster than the bird is flying; the pair carries on
        // with what is left of both, and falls.
        const carry=GOSHAWK.boundCarry;
        this.velocity={x:(this.velocity.x*.5+quarry.vx*.5)*carry,y:Math.min(.6,(this.velocity.y+quarry.vy)*.25),z:(this.velocity.z*.5+quarry.vz*.5)*carry};
        this.position={x:quarry.x,y:quarry.y,z:quarry.z};this.phase='settling';this.catches++;
        this.phaseSeconds=0;this.groundSeconds=0;
        return [{type:'bound',birdId:quarry.id,position:{...this.position}}];
      }
      this.previousQuarry={...quarry};
      // Close by and drawing away again: that pass failed, and it comes round.
      const now=distance(this.position,quarry);
      if (now<this.nearest) this.nearest=now;
      else if (this.nearest<GOSHAWK.passRange && now>this.nearest+1.6) {this.nearest=Infinity;this.passes++;return [{type:'passed'}];}
      else if (this.nearest>=GOSHAWK.passRange) this.nearest=now;
    }
    return [];
  }

  private giveUp(why: 'winded' | 'lost'): FalconryEvent[] {
    this.phase='returning';this.targetId=null;this.misses++;this.phaseSeconds=0;
    return [{type:'missed',why}];
  }

  /** Locked together, hawk and quarry fall, strike the ground and drag to a stop. */
  private settle(dt: number, ground: (x:number,z:number)=>number, open?: HawkGround): FalconryEvent[] {
    const v=this.velocity, drag=Math.exp(-dt*(this.groundSeconds>0 ? GOSHAWK.groundDrag : GOSHAWK.airDrag));
    v.x*=drag;v.z*=drag;
    let x=this.position.x+v.x*dt,z=this.position.z+v.z*dt;
    // Never on ground the handler cannot reach: past the fence, or on the rock.
    const clear=open?.({x,z}) ?? {x,z},off=Math.hypot(clear.x-x,clear.z-z);
    if (off>.01) {
      const pull=Math.min(1,GOSHAWK.openGroundSpeed*dt/off);
      x+=(clear.x-x)*pull;z+=(clear.z-z)*pull;v.x*=.8;v.z*=.8;
    }
    const floor=ground(x,z)+.22;
    v.y=Math.max(-GOSHAWK.boundFall,v.y-GOSHAWK.boundGravity*dt);
    let y=this.position.y+v.y*dt;
    if (this.groundSeconds>0 || y<=floor) {y=floor;v.y=0;this.groundSeconds+=dt;}
    this.position={x,y,z};
    if (this.groundSeconds<=0 || off>.1 || Math.hypot(v.x,v.z)>.35) return [];
    this.phase='on-quarry';this.phaseSeconds=0;this.velocity={x:0,y:0,z:0};
    return [{type:'landed',birdId:this.targetId!,position:{...this.position}}];
  }
}

export const EVASION = {
  /** Seconds in the air before a bird can do anything but climb: a quick slip beats it. */
  ready: 1.15,
  /** It breaks when the hawk will be on it this soon, or is this near. */
  contactSeconds: .30, contactRange: 2.6,
  /** The break: how far it turns, how fast, and how long it holds the new line. */
  turn: [.85, 1.45], snapSeconds: .22, holdSeconds: .55, easeSeconds: 1.3,
  /** Then it needs a moment, and each break is a little weaker than the last. */
  restSeconds: 1.0, tire: .80,
} as const;

/** How a hunted bird saves itself: it weaves while pressed and, at the last
 * moment, breaks hard across the hawk, whose speed carries it past. It only
 * changes the flight, so both the hawk and the player see why one is missed.
 * Every bird flies its own, repeatable way. */
export class QuarryEvasion {
  breaks = 0;
  private offset = 0;
  private aim = 0;
  private held = 0;
  private rest = 0;
  private readonly nerve: number;
  private readonly twist: number;

  constructor(seed: number) {
    const mix=(n: number) => { const v=Math.sin(seed*12.9898+n*78.233)*43758.5453;return v-Math.floor(v); };
    this.nerve=mix(1);this.twist=mix(2);
  }

  /** Turns this tick's velocity, which its flight line sets afresh each tick. */
  step(body: FlightPoint & { vxW: number; vzW: number; airMs: number }, hawk: { position: FlightPoint; velocity: FlightPoint }, dt: number): void {
    const d=distance(body,hawk.position),speed=Math.hypot(body.vxW,body.vzW);
    this.rest=Math.max(0,this.rest-dt);
    if (speed<.5) return;
    const heading=Math.atan2(body.vzW,body.vxW),flown=heading+this.offset;
    const dx=body.x-hawk.position.x,dz=body.z-hawk.position.z;
    const closing=((hawk.velocity.x-Math.cos(flown)*speed)*dx+(hawk.velocity.z-Math.sin(flown)*speed)*dz)/Math.max(.1,d);
    const soon=d<EVASION.contactRange || (closing>1 && d/closing<EVASION.contactSeconds+this.nerve*.10);
    if (this.held>0) this.held-=dt;
    else if (soon && this.rest<=0 && d<14 && body.airMs>EVASION.ready*1000) {
      // Away from the side the hawk is coming in on; dead astern, its own habit.
      const across=Math.sin(Math.atan2(dz,dx)-flown),side=Math.abs(across)>.10 ? Math.sign(across) : (this.breaks+(this.twist>.5 ? 1 : 0))%2 ? 1 : -1;
      const [least,most]=EVASION.turn;
      this.aim=clamp(this.offset+side*(least+(most-least)*((this.nerve+this.breaks*.37)%1))*Math.pow(EVASION.tire,this.breaks),-1.7,1.7);
      this.held=EVASION.holdSeconds;this.rest=EVASION.restSeconds+EVASION.holdSeconds+this.twist*.5;this.breaks++;
    } else this.aim*=Math.exp(-dt/EVASION.easeSeconds);
    const rate=(this.held>0 ? EVASION.turn[1]/EVASION.snapSeconds : 2.2)*dt;
    this.offset+=clamp(this.aim-this.offset,-rate,rate);
    const weave=d<11 ? (this.twist>.5 ? 1 : -1)*.30*(1-d/11)*Math.sin(body.airMs/1000*5.5) : 0;
    const to=heading+this.offset+weave;
    body.vxW=Math.cos(to)*speed;body.vzW=Math.sin(to)*speed;
  }
}

/** A bird pressed low by a hawk goes round a barn or a tree, not through it. */
export function rounding(body: { x: number; z: number; vxW: number; vzW: number }, solids: FlightSolids): void {
  const speed=Math.hypot(body.vxW,body.vzW);
  if (speed<1) return;
  const heading=Math.atan2(body.vzW,body.vxW),clear=clearHeading(body,heading,solids);
  if (clear===heading) return;
  body.vxW=Math.cos(clear)*speed;body.vzW=Math.sin(clear)*speed;
}
