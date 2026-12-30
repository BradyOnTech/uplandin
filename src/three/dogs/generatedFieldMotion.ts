import * as THREE from 'three';
import { GeneratedEarGravity } from './generatedEarGravity';
import { BOUND_STRIDE, boundStride, selectLocomotionGait, type GallopLead, type LocomotionGait, type LocomotionSpeedThresholds } from './locomotion';
import { createGeneratedGsp, GENERATED_STRIDE, type GeneratedCoatId, type GeneratedLook } from './generatedGsp';
import { GeneratedScentMotion, fieldPerformance, type GeneratedFieldIntent } from './generatedScentMotion';
import { GeneratedBodySupport } from './generatedBodySupport';
import { GeneratedMouthMotion } from './generatedMouth';
import { GeneratedPickupReach, STEP_MOST } from './generatedPickupReach';
import { GeneratedPivotSteps } from './generatedPivotSteps';
import { GeneratedGaitBody } from './generatedGaitBody';
import { GeneratedVitality } from './generatedVitality';
import { GeneratedHairSwing, GeneratedMuscles, GeneratedTailFollow } from './generatedFollowThrough';
import { GeneratedCharacter, SHAKE, type CharacterInput } from './generatedCharacter';
import { breedStrideScale } from './huntMotion';
import { getBreed, type BreedMotion } from '../../game/breeds';

/** Standing cover at least this tall (m) has a running dog leap through it. */
const BOUND_COVER_M = .9;
/** Below this pace (m/s) a dog pushes through cover rather than leaping it. */
const BOUND_SPEED = 2.3;
/** A turn this sharp (rad/s, filtered) puts a cantering or galloping dog on its inside lead. */
const LEAD_TURN = .6;
/** A gallop or canter holds through a slower patch this long (s), a cast's turn, before it drops a gait. */
const HOLD_GAIT_S = .7;
/** Below this pace (m/s) a gallop or canter drops a gait at once: the dog really has slowed. */
const HOLD_GAIT_FLOOR: Partial<Record<LocomotionGait, number>> = { gallop: 2.6, canter: 1.6 };
/** The pace (m/s) a gait's reference stride belongs to; slower or faster, a gallop or canter shortens or lengthens. */
const PACE_STRIDE: Partial<Record<LocomotionGait, number>> = { gallop: 5.2, canter: 3.6 };
/** A dog pulled up from at least this pace (m/s) brakes onto its forehand. */
const BRAKE_PACE = 3;
/** How long the braking stop takes to rock back (s). */
const BRAKE_S = .35;
/** The change of pace (m/s²) that throws the dog's weight all the way fore or aft. */
const EFFORT_FULL = 9;
/** On a long straight run a dog swaps leads now and then: after this many strides, this often. */
const STRAIGHT_LEAD_STRIDES = 5, STRAIGHT_LEAD_CHANCE = .16;
/** How long the dog holds its give and settles after the bird leaves its mouth (s). */
const AFTER_DELIVER_S = .55;
/** How far a handoff's offer lowers from the carried head pose (rad). */
const GIVE_NECK = .10, GIVE_HEAD = .08;

/** A creeping pup walks low on longer, slower strides. */
const CREEP_STRIDE = 1.3, CREEP_CROUCH = .03;
/** A stop shorter than this (s) keeps the stance it stopped on. */
const BRACED_STOP_S = .8;
/** How far the hips trail inside the chest round a curve (m of back for each 1/m of curve). A little more than the true
 * chest-to-hip span: a running dog throws its quarters round. */
const BEND_SPAN = .74;
/** The most the whole back curves round a turn (rad). */
const BEND_MOST = .5;
/** Round a hard turn the forepaws reach in under the lean and the hinds drive from outside it (m), all of it by this rate (rad/s). */
const DIG_FORE = .060, DIG_HIND = .055, DIG_TURN = 2.4;
/** Working up to a bird the dog goes low and careful, below this pace (m/s). */
const STALK_CROUCH = .042, STALK_PACE = 1.9;
/** The most a pointing dog looks round at its bird over a trunk it dares not turn (rad). */
const TWIST_MOST = 1;
/** How far the eyes turn in the head (rad), and how fast they get there (1/s). */
const EYES_YAW = .60, EYES_PITCH = .38, EYES_RATE = 24;
/** Lower than this over the ground (m), the nose is held up out of it. */
const NOSE_CLEAR = .045;

/** Sitting: how far the back tips up (rad), how much of the rest the loin tucks, how far the shoulders settle (m),
 * where the hind paws come in under it (m, across and along), and how flat the hocks lie (rad). */
const SIT_PITCH = .60, SIT_TUCK = .26, SIT_SETTLE = .035, SIT_ACROSS = .098, SIT_ALONG = -.075, SIT_HOCK = -1.42;
/** How long a dog takes to sit, and to be up again (s). */
const SIT_S = .40, RISE_S = .20;
const SHOULDER = new THREE.Vector3(0, .515, .205);

const GAIT_RANK: Record<LocomotionGait, number> = { walk: 0, trot: 1, canter: 2, gallop: 3, bound: 3 };
// Retain the generated dog's established pace centers, but require a real
// acceleration/deceleration through a band before changing footfall law.
const GENERATED_GAIT_SPEEDS: LocomotionSpeedThresholds = {
  walkToTrot: 1.33, trotToWalk: .97,
  trotToCanter: 2.68, canterToTrot: 2.32,
  canterToGallop: 4.48, gallopToCanter: 4.12,
};

export interface GeneratedRetrievePose {
  stage: 'pickup' | 'carry' | 'deliver'; holdMs: number; speciesId?: string;
  /** Actual grounded bird centre; only the reserved fall may drive a reach. */
  target?: Readonly<{ x: number; y: number; z: number }>;
}

/** Presentation-only ground contacts. The shared hunt remains the movement authority. */
export class GeneratedFieldMotion {
  readonly asset: ReturnType<typeof createGeneratedGsp>;
  readonly feet = Array.from({length:4},()=>({target:new THREE.Vector3(),normal:new THREE.Vector3(0,1,0),from:new THREE.Vector3(),goal:new THREE.Vector3(),locked:false,step:0,initialized:false,plantId:0}));
  private nextPlantId=1;
  cycle=0;
  gait: LocomotionGait='walk';
  /** The leading side at a canter or gallop, chosen at a stride boundary from the turn. */
  lead: GallopLead='left';
  private gaitBody=new GeneratedGaitBody();
  private breedMotion: BreedMotion;
  /** Each stride is a little longer or shorter, and rocks a little more or less, than the last. */
  private strideVariation=1;
  private vigor=1;
  private seed=0x9e3779b9;
  private turn=0;
  private curve=0;
  /** Seconds the pace has run below the present gait's step-down speed. */
  private slowFor=0;
  /** How much a gallop or canter has shortened or lengthened its stride with the pace. */
  private paceStride=1;
  /** The last moving pace, and the braking stop it leaves (strength, seconds since). */
  private lastPace=0;
  private brake=0;
  private brakeFor=BRAKE_S;
  /** Gathering speed (+) or pulling up (-), -1..1: where the dog's weight is. */
  private effort=0;
  private pace=0;
  private leadStrides=0;
  /** How far into a creep's crouch the pup is (0..1). */
  private creep=0;
  clamped=0;
  private targets=this.feet.map(f=>f.target);
  private normals=this.feet.map(f=>f.normal);
  private placed=false;
  private last=new THREE.Vector3();
  private nominal=new THREE.Vector3();
  private pivotNominal=Array.from({length:4},()=>new THREE.Vector3());
  /** Where each paw's stride would put it this frame, on the ground. */
  private reachGoals=Array.from({length:4},()=>new THREE.Vector3());
  private pivotSteps=new GeneratedPivotSteps();
  private bodyHeight=0;
  private pointPresence=0;
  /** How far the pointing forefoot is up; held down through a slam's skid. */
  private pawLift=0;
  private slammed=false;
  /** Height and stride (m) of the current bound's leap, set at each take-off. */
  private boundHeight=0;
  private boundStride=BOUND_STRIDE;
  readonly scentMotion=new GeneratedScentMotion();
  private bodySupport=new GeneratedBodySupport();
  private earGravity:GeneratedEarGravity;
  private tailFollow=new GeneratedTailFollow();
  private hairSwing=new GeneratedHairSwing();
  readonly mouthMotion=new GeneratedMouthMotion();
  private pickupReach=new GeneratedPickupReach();
  private pickupPresence=0;
  private tailStride=0;
  private fall=new THREE.Vector3();
  private carryPresence=0;
  private deliverPresence=0;
  private presentClock=0;
  private carryWag=0;
  /** Time left in the quiet shake-and-settle after the bird leaves the mouth. */
  private afterDeliver=0;
  /** Breathing and post-run recovery; presentation-only and allocation-free. */
  readonly vitality = new GeneratedVitality();
  private lastRetrieveStage:GeneratedRetrievePose['stage']|null=null;
  /** What it shows between the big actions: eyes, ears, mouth, nose, and its own way of pointing. */
  readonly character:GeneratedCharacter;
  private mood:CharacterInput={performance:'neutral',moving:false,speed:0,presence:0,mouthFull:false,exertion:0,depth:0,roading:false,whoa:false,idle:false};
  private muscles=new GeneratedMuscles();
  /** How low the point has sunk (m), and how far the head is turned to its bird over the trunk (rad). */
  private sink=0;
  private twist=0;
  /** How far into a sit (0..1), and where the hind paws were when it began. */
  private sit=0;
  private sitFrom=[new THREE.Vector3(),new THREE.Vector3()];
  private shoulder=new THREE.Vector3();
  private shoulderWas=new THREE.Vector3();
  /** How far into a careful stalk (0..1). */
  private stalk=0;
  /** Where the eyes are in the head now (rad). */
  private eyes={yaw:0,pitch:0};
  /** A step the dog takes toward a bird it cannot reach from where the hunt stood it (m along its nose). */
  private stepIn=0;
  private stepTaken=0;
  private reducedMotion:boolean;
  private wasMoving=false;
  /** Seconds since the dog last stopped travelling. */
  private stillFor=0;
  /** How far a standing dog has settled into its own ease (0..1), and for how long (s). */
  private atEase=0;
  private easeClock=0;
  private lastYaw=0;
  /** Pastern lean and sole pitch last frame, and where the current blend set out from. */
  private lastLegs=new Float64Array(8);
  private fromLegs=new Float64Array(8);
  private transitionTime=.24;
  private transitionRaised=false;
  private transitionFree=[false,false,false,false];
  /** How far each paw caught in the air was from where the new motion wants it, given back over the change. */
  private release=Array.from({length:4},()=>new THREE.Vector3());
  private pose: {node:THREE.Bone;previousPosition:THREE.Vector3;previousRotation:THREE.Quaternion;fromPosition:THREE.Vector3;fromRotation:THREE.Quaternion}[];
  private groundNormal(x:number,z:number,out:THREE.Vector3) {const e=.04;return out.set(this.contact(x-e,z)-this.contact(x+e,z),2*e,this.contact(x,z-e)-this.contact(x,z+e)).normalize();}
  /** Where paws meet the ground: the drawn surface when the renderer knows
   * it, which can sit centimetres off the smooth heightfield the trunk's
   * posture reads between the terrain's vertices. */
  private contact:(x:number,z:number)=>number;
  swimming=false;
  constructor(detail:'high'|'lite',private ground:(x:number,z:number)=>number,private waterDepth:(x:number,z:number)=>number=()=>0,coatId:GeneratedCoatId='liver-white',look:GeneratedLook='smooth',contact?:(x:number,z:number)=>number,reducedMotion=false,grown=1) {
    this.contact=contact??ground;
    this.reducedMotion=!!reducedMotion;
    this.asset=createGeneratedGsp(detail,true,coatId,look,grown);
    this.breedMotion=getBreed(this.asset.root.userData.breedId).motion;
    this.scentMotion.setBreed(this.breedMotion);
    this.vigor=this.breedVigor();
    this.character=new GeneratedCharacter(this.asset.root.userData.breedId);
    this.earGravity=new GeneratedEarGravity(this.asset.root.userData.breedId==='english-cocker');
    this.character.setReducedMotion(this.reducedMotion);
    // Torso support has its own continuous response; blending its solved
    // position a second time would accumulate the ribcage pivot offset.
    this.pose=Object.values(this.asset.joints).filter(node=>node!==this.asset.joints.body).map(node=>({node,previousPosition:node.position.clone(),previousRotation:node.quaternion.clone(),fromPosition:node.position.clone(),fromRotation:node.quaternion.clone()}));
  }
  update(x:number,z:number,yaw:number,dt:number,moving:boolean,point:boolean,retrieve?:GeneratedRetrievePose,field?:GeneratedFieldIntent,presentationSpeed?:number) {
    const root=this.asset.root,ground=this.contact(x,z),distance=this.placed?Math.hypot(x-this.last.x,z-this.last.z):0;
    const depth=this.waterDepth(x,z);
    const wasSwimming=this.swimming;
    const action = point ? undefined : retrieve?.stage;
    this.swimming=depth>(wasSwimming?.38:.48);
    if(this.swimming){
      this.afterDeliver=0;this.lastRetrieveStage=action??null;
      this.cycle=(this.cycle+Math.max(0,dt)*1.25)%1;
      this.gait='walk';
      this.clamped=this.asset.setSwimming(this.cycle);
      // Keep the torso afloat while submerged paws paddle freely. Ground
      // contact solving would otherwise pin the body to the basin floor.
      root.position.set(x,ground+Math.max(0,depth-.4),z);root.rotation.set(0,yaw,0);
      root.updateMatrixWorld(true);
      this.feet.forEach((foot,i)=>{foot.locked=false;foot.initialized=false;this.asset.paws[i].getWorldPosition(foot.target);});
      this.pointPresence=0;this.pawLift=0;this.pickupPresence=0;this.carryPresence=0;this.deliverPresence=0;this.wasMoving=true;
      this.scentMotion.reset();
      this.pickupReach.reset();
      this.pivotSteps.reset();
      this.gaitBody.reset();
      this.vitality.reset();
      this.stalk=this.sink=this.twist=this.stepIn=this.stepTaken=this.sit=0;
      this.think('neutral',true,distance/Math.max(dt,1e-3),!!retrieve,depth,field,dt);
      this.mouthMotion.update(this.asset.joints.jaw,retrieve?.stage==='carry'?retrieve:undefined,dt);
      this.earGravity.update(this.asset.joints,dt,!this.placed||!wasSwimming||distance>3,this.character.ears);
      this.face(dt);
      this.followThrough(dt,!this.placed||distance>3);
      root.updateMatrixWorld(true);
      this.last.set(x,ground,z);this.lastYaw=yaw;this.placed=true;
      this.pose.forEach(p=>{p.previousPosition.copy(p.node.position);p.previousRotation.copy(p.node.quaternion);});
      return;
    }
    const reset=!this.placed||distance>3||wasSwimming;
    // A released bird leaves a short, quiet head shake and tail settle as the
    // dog turns back to its work. It is presentation only and skips itself
    // at a point or under reduced motion.
    if(reset||point){this.afterDeliver=0;this.lastRetrieveStage=action??null;}
    else {
      if(this.lastRetrieveStage==='deliver'&&action!=='deliver')this.afterDeliver=AFTER_DELIVER_S;
      else if(this.afterDeliver>0)this.afterDeliver=Math.max(0,this.afterDeliver-Math.max(0,dt));
      this.lastRetrieveStage=action??null;
    }
    const signedTurnRate=reset||dt<=0?0:Math.atan2(Math.sin(yaw-this.lastYaw),Math.cos(yaw-this.lastYaw))/dt;
    const turnRate=Math.abs(signedTurnRate);
    const pivoting=turnRate>1;
    // The turn the body shows: filtered, so one snapshot's step cannot kink it.
    this.turn=reset?0:THREE.MathUtils.lerp(this.turn,signedTurnRate,1-Math.exp(-Math.max(0,dt)/.15));
    const wasRaised=!this.wasMoving&&this.pawLift>0&&this.character.point.paw>=0;
    const locking=!retrieve&&fieldPerformance(field)==='locking';
    // A slam: the dog came off a run straight into the lock. Head, neck and
    // flag snap into the point while it skids; the forefoot waits until it
    // has stopped.
    const slam=locking&&field?.slam!=null?THREE.MathUtils.clamp(field.slam,0,1):null;
    const skidding=slam!==null&&slam<1&&!moving;
    const pointTarget=moving?0:point||slam!==null?1:locking?THREE.MathUtils.clamp(field!.scentProgress,0,1):0;
    // Going into a point, the dog takes up this one's own way of standing.
    const near=THREE.MathUtils.clamp(field?.pointNear??0,0,1),{character}=this;
    if(pointTarget>0&&(this.pointPresence<=0||reset))character.choosePoint(slam!==null,near);
    const style=character.point;
    // Locking already has a shared, finite clock. Lift during that beat and
    // carry its progress into point instead of starting a second point entry.
    const pointStep=Math.max(0,dt)/(slam!==null?.12:locking?.18:.28);
    this.pointPresence=reset?pointTarget:moving?0:this.pointPresence+THREE.MathUtils.clamp(pointTarget-this.pointPresence,-pointStep,pointStep);
    if(slam!==null)this.slammed=true;else if(!point)this.slammed=false;
    // The paw normally rises with the point; after a slam it lifts in its
    // own time once the dog has stopped.
    const pawTarget=skidding?0:this.pointPresence;
    if(reset||!this.slammed||pawTarget<=this.pawLift)this.pawLift=pawTarget;
    else this.pawLift=Math.min(pawTarget,this.pawLift+Math.max(0,dt)/.3);
    if(reset){this.feet.forEach(f=>{f.locked=false;f.initialized=false;f.step=0;});this.pivotSteps.reset();this.cycle=0;}
    root.position.set(x,ground,z);root.rotation.y=yaw;
    if(this.stepIn>0){root.position.x+=Math.sin(yaw)*this.stepIn;root.position.z+=Math.cos(yaw)*this.stepIn;root.position.y=this.contact(root.position.x,root.position.z);}
    const speed=!reset&&dt>0?distance/dt:0;
    this.vitality.update(dt,speed,moving,reset,this.reducedMotion,this.pointPresence);
    if(reset)character.reset();
    this.think(retrieve?'neutral':fieldPerformance(field),moving,presentationSpeed??speed,!!retrieve,depth,field,dt);
    const actionBlend = 1 - Math.exp(-Math.max(0, dt) * 12);
    // Down to the bird briskly; up again with its weight a little slower.
    this.pickupPresence = THREE.MathUtils.lerp(this.pickupPresence, action === 'pickup' ? THREE.MathUtils.smoothstep(retrieve!.holdMs, 0, 180) : 0, action === 'pickup' ? 1 - Math.exp(-Math.max(0, dt) * 14) : 1 - Math.exp(-Math.max(0, dt) * 8));
    if (this.pickupPresence < .0005) this.pickupPresence = 0;
    this.carryPresence = THREE.MathUtils.lerp(this.carryPresence, action === 'carry' ? 1 : 0, actionBlend);
    this.deliverPresence = THREE.MathUtils.lerp(this.deliverPresence, action === 'deliver' ? 1 : 0, actionBlend);
    const previousGait=this.gait,previousLead=this.lead;
    let contacts: ReturnType<GeneratedFieldMotion['asset']['setLocomotion']>|undefined;
    // Running in standing cover taller than its back, a searching dog leaps
    // it: the bound shows its head and back over the tops.
    const cover=field?.coverHeight??0;
    const bounding=moving&&!retrieve&&field?.state==='quartering'&&cover>=BOUND_COVER_M&&(presentationSpeed??speed)>BOUND_SPEED;
    if(moving) {
      if(!this.wasMoving){this.gait=speed>4.3?'gallop':speed>2.5?'canter':speed>1.15?'trot':'walk';this.cycle=0;}
      // A running dog keeps its cadence and shortens or lengthens its stride
      // with the pace, so a gallop slowed through a turn still looks quick.
      const pace=presentationSpeed??speed,reference=PACE_STRIDE[this.gait];
      this.paceStride=reference?THREE.MathUtils.clamp(Math.sqrt(pace/reference),.8,1.1):1;
      const down=this.gait==='gallop'?GENERATED_GAIT_SPEEDS.gallopToCanter:this.gait==='canter'?GENERATED_GAIT_SPEEDS.canterToTrot:0;
      this.slowFor=pace<down?this.slowFor+Math.max(0,dt):0;
      const previous=this.cycle,stride=this.gait==='bound'?this.boundStride:GENERATED_STRIDE[this.gait]*this.strideScale();
      this.cycle=(this.cycle+(reset?0:distance)/stride)%1;
      // Distance still advances the stride exactly. Only classification
      // uses the subsystem's filtered physical speed, at a stride boundary.
      if(reset||this.cycle<previous) {
        if(bounding){
          // Into or on with the bound, at a take-off. Taller cover, higher
          // leaps; each leap is ballistic, so a higher or faster one is longer.
          this.gait='bound';
          this.boundHeight=THREE.MathUtils.clamp((cover-.55)*.55,.2,.6);
          this.boundStride=boundStride(this.boundHeight,presentationSpeed??speed);
        } else {
          // Preserve the generated controller's ability to respond directly
          // to a large pace change, rather than inserting entire walk/trot
          // strides at running speed. Small variations settle in the band.
          for(let pass=0;pass<3;pass++) {
            const next=selectLocomotionGait(pace,this.gait,GENERATED_GAIT_SPEEDS);
            if(next===this.gait)break;
            // A gallop or canter carries on through a cast's turn; it drops a
            // gait only when the pace stays down, or falls right away.
            const floor=HOLD_GAIT_FLOOR[this.gait];
            if(floor!==undefined&&GAIT_RANK[next]<GAIT_RANK[this.gait]&&this.slowFor<HOLD_GAIT_S&&pace>floor)break;
            this.gait=next;this.slowFor=0;
          }
        }
        // Into a turn on the inside lead; the change is made in the air
        // between strides, the way a dog swaps leads. A straight run keeps it.
        const led=this.lead;
        if(this.turn>LEAD_TURN)this.lead='right';else if(this.turn<-LEAD_TURN)this.lead='left';
        else if((this.gait==='gallop'||this.gait==='canter')&&this.leadStrides>STRAIGHT_LEAD_STRIDES&&this.random()<STRAIGHT_LEAD_CHANCE)
          this.lead=led==='left'?'right':'left';
        this.leadStrides=this.lead===led?this.leadStrides+1:0;
        this.strideVariation=1+(this.random()-.5)*.06;
        this.vigor=this.breedVigor()*(1+(this.random()-.5)*.24);
      }
      contacts=this.asset.setLocomotion(this.gait,this.cycle,this.boundStride,this.lead,this.strideScale());
    } else {
      const t=this.pointPresence;
      this.asset.setPose(t>0?'point':'stand',t*t*(3-2*t),style);
      if(this.pawLift<t&&style.paw>=0)this.asset.liftPointingPaw(this.pawLift*this.pawLift*(3-2*this.pawLift),style.paw);
    }
    let began=false;
    if(reset)this.transitionTime=.24;
    else if(moving!==this.wasMoving||(moving&&(this.gait!==previousGait||this.lead!==previousLead))) {
      began=true;this.transitionTime=0;this.transitionRaised=wasRaised;
      this.transitionFree=this.feet.map(f=>!f.locked);
      this.pose.forEach(p=>{p.fromPosition.copy(p.previousPosition);p.fromRotation.copy(p.previousRotation);});
      this.fromLegs.set(this.lastLegs);
    }
    this.transitionTime=Math.min(.24,this.transitionTime+Math.max(0,dt));
    const blending=this.transitionTime<.24;
    if(blending) {
      const t=this.transitionTime/.24,blend=t*t*(3-2*t);
      this.pose.forEach(p=>{p.node.position.lerpVectors(p.fromPosition,p.node.position,blend);p.node.quaternion.slerp(p.fromRotation,1-blend);});
      for(let i=0;i<4;i++){
        this.asset.lean[i]=THREE.MathUtils.lerp(this.fromLegs[i],this.asset.lean[i],blend);
        this.asset.sole[i]=THREE.MathUtils.lerp(this.fromLegs[i+4],this.asset.sole[i],blend);
      }
    }
    for(let i=0;i<4;i++){this.lastLegs[i]=this.asset.lean[i];this.lastLegs[i+4]=this.asset.sole[i];}
    const desiredBody=this.asset.joints.body.position.y;
    this.bodyHeight=reset?desiredBody:THREE.MathUtils.lerp(this.bodyHeight,desiredBody,1-Math.exp(-dt*12));
    // A bound's leap is ballistic and exact, never smoothed into a lag.
    const leap=moving&&this.gait==='bound'&&contacts?contacts.rise*this.boundHeight:0;
    this.asset.joints.body.position.y=this.bodyHeight+leap;
    // The skid throws the dog's weight onto its forehand: the chest drops and
    // the body tips nose-down, then rocks back as it stops.
    // A dog pulled up from a run (at the fall, at hand, on a check) brakes
    // onto its forehand and rocks back, as the slam's skid does.
    if(!moving&&this.wasMoving&&!reset&&slam===null&&this.lastPace>BRAKE_PACE){this.brake=Math.min(1,this.lastPace/5.5);this.brakeFor=0;}
    if(moving||reset)this.brakeFor=BRAKE_S;else this.brakeFor=Math.min(BRAKE_S,this.brakeFor+Math.max(0,dt));
    const braking=this.brakeFor<BRAKE_S?this.brake*Math.sin(Math.PI*this.brakeFor/BRAKE_S):0;
    // The same goes for every change of pace: pulling up drops the forehand
    // and tucks the hips under; driving off lifts it over the haunches.
    const paceNow=moving?presentationSpeed??speed:0;
    const change=reset||dt<=0?0:THREE.MathUtils.clamp((paceNow-this.pace)/dt/EFFORT_FULL,-1,1);
    this.effort=reset?0:THREE.MathUtils.lerp(this.effort,change,1-Math.exp(-Math.max(0,dt)/.1));
    this.pace=paceNow;
    const pulling=skidding||this.gait==='bound'?0:Math.max(0,-this.effort),driving=moving&&this.gait!=='bound'?Math.max(0,this.effort):0;
    const kick=skidding?Math.sin(Math.PI*Math.min(1,slam!/.7)):Math.max(braking*.6,pulling*.85);
    const leapPitch=moving&&this.gait==='bound'&&contacts?contacts.pitch*this.boundHeight/.45:0;
    // Tall for a bird far out; close on it a dog sinks, forehand first, as if the ground might hide it.
    const settle=reset?1:1-Math.exp(-Math.max(0,dt)*(slam!==null?13:5));
    this.sink=THREE.MathUtils.lerp(this.sink,point||locking?style.low*near*this.pointPresence:0,settle);
    if(this.sink<1e-5)this.sink=0;
    const low=this.sink/.10;
    const stalking=moving&&!field?.creeping&&!retrieve&&fieldPerformance(field)==='stalking'&&field?.state!=='seeking'&&(presentationSpeed??speed)<STALK_PACE;
    this.stalk=reset?(stalking?1:0):THREE.MathUtils.clamp(this.stalk+(stalking?1:-1)*Math.max(0,dt)/.35,0,1);
    const nosing=character.nose*(1-this.pointPresence);
    const supportOffset=this.bodySupport.update(this.asset,this.ground,x,z,yaw,speed,signedTurnRate,dt,moving,reset,.12*kick-.075*driving+leapPitch+.085*low+.05*this.stalk+.07*nosing);
    // A creeping pup moves low and deliberate.
    const creeping=moving&&!!field?.creeping;
    this.creep=reset?(creeping?1:0):THREE.MathUtils.clamp(this.creep+(creeping?1:-1)*Math.max(0,dt)/.3,0,1);
    // Hard round a turn, or driving out of one, the dog gets down to its work.
    const dig=moving&&this.gait!=='bound'?THREE.MathUtils.clamp(this.turn/DIG_TURN,-1,1)*THREE.MathUtils.smoothstep(speed,1.2,4.2):0;
    const crouch=.035*kick+.02*driving+CREEP_CROUCH*this.creep+STALK_CROUCH*this.stalk+this.sink+.020*Math.abs(dig)+.022*nosing;
    this.asset.joints.body.position.y-=crouch;
    root.updateMatrixWorld(true);
    // An airborne pointing paw carries the authored bend through entry and
    // release. Ground IK would otherwise unfold it and force its sole level.
    let posedFoot=style.paw>=0&&((!moving&&this.pawLift>0)||(blending&&this.transitionRaised))?style.paw:-1;
    if(posedFoot>=0&&(moving||pointTarget<this.pointPresence)) {
      this.asset.paws[posedFoot].getWorldPosition(this.nominal);
      // The release can touch down before the upper-body crossfade finishes.
      // Hand it back to ground IK at contact, rather than letting a bank or
      // load response push the formerly raised paw through the terrain.
      if(this.nominal.y<=this.contact(this.nominal.x,this.nominal.z)+.029) {
        this.transitionRaised=false;posedFoot=-1;
      }
    }
    const sitting=!!field?.sitting&&!moving&&!retrieve&&!point&&slam===null&&this.pointPresence===0;
    if(sitting&&this.sit===0)this.sitFrom.forEach((from,k)=>{if(this.feet[k+2].initialized)from.copy(this.feet[k+2].target);else this.asset.paws[k+2].getWorldPosition(from);});
    this.sit=reset?(sitting?1:0):THREE.MathUtils.clamp(this.sit+(sitting?Math.max(0,dt)/SIT_S:-Math.max(0,dt)/RISE_S),0,1);
    const seated=this.sit*this.sit*(3-2*this.sit);
    const pivotEligible=!sitting&&!reset&&!moving&&!skidding&&!blending&&posedFoot<0&&action!=='pickup';
    if(pivotEligible)this.asset.paws.forEach((paw,i)=>paw.getWorldPosition(this.pivotNominal[i]));
    const plannedPivot=this.pivotSteps.update(this.feet,this.pivotNominal,x,z,yaw,signedTurnRate,dt,
      pivotEligible,this.contact,()=>this.nextPlantId++);
    // Climbing or dropping off a steep face a dog shortens its action.
    const gaitBody=this.gaitBody.update(this.gait,this.cycle,this.lead,this.vigor*(1-.5*this.bodySupport.grade),moving,dt,reset);
    this.feet.forEach((foot,i)=>{
      if(sitting&&i>1){
        // The hind paws come in under it as its quarters go down.
        const across=(i===2?-1:1)*SIT_ACROSS;
        foot.goal.set(x+Math.cos(yaw)*across+Math.sin(yaw)*SIT_ALONG,0,z-Math.sin(yaw)*across+Math.cos(yaw)*SIT_ALONG);foot.goal.y=this.contact(foot.goal.x,foot.goal.z)+.023;
        foot.target.lerpVectors(this.sitFrom[i-2],foot.goal,seated);foot.target.y+=Math.sin(Math.PI*seated)*.018;
        if(!foot.locked){foot.locked=true;foot.plantId=this.nextPlantId++;}
        foot.step=0;foot.initialized=true;this.groundNormal(foot.target.x,foot.target.z,foot.normal);return;
      }
      if(plannedPivot){this.groundNormal(foot.target.x,foot.target.z,foot.normal);return;}
      this.asset.paws[i].getWorldPosition(this.nominal);
      // Stepping down to a bird, the forepaws go on ahead to stand under the chest that is coming over them.
      const down=action==='pickup'?this.stepIn/STEP_MOST:0;
      if(down>0&&i<2){const ahead=.7*this.pickupReach.lean*down;this.nominal.x+=Math.sin(yaw)*ahead;this.nominal.z+=Math.cos(yaw)*ahead;}
      if(dig!==0){const reach=(i<2?DIG_FORE:-DIG_HIND)*dig;this.nominal.x+=Math.cos(yaw)*reach;this.nominal.z-=Math.sin(yaw)*reach;}
      if(skidding){
        // Sliding to a stop: each paw rides the ground with the body, the
        // forelegs braced out ahead. The brace is gone as the skid ends, so
        // the paws plant where they come to rest.
        const brace=(i<2?.12:.05)*Math.sin(Math.PI*slam!);
        foot.target.set(this.nominal.x+Math.sin(yaw)*brace,0,this.nominal.z+Math.cos(yaw)*brace);
        foot.target.y=this.contact(foot.target.x,foot.target.z)+.023;
        if(!foot.locked){foot.locked=true;foot.plantId=this.nextPlantId++;}
        foot.step=0;foot.initialized=true;
        this.groundNormal(foot.target.x,foot.target.z,foot.normal);return;
      }
      const raised=i===posedFoot;
      if(raised) {
        foot.target.copy(this.nominal);foot.locked=false;foot.step=0;foot.initialized=true;foot.plantId=0;
        this.groundNormal(foot.target.x,foot.target.z,foot.normal);return;
      }
      const lift=.023+(contacts?.feet[i].lift??0)+leap;
      const floor=this.contact(this.nominal.x,this.nominal.z)+.023;
      // A blended pose can still have an airborne paw when the new clip asks
      // for stance. Wait for touchdown before creating a world-space plant.
      const support=(!contacts||contacts.feet[i].contact!=='swing')&&!(blending&&this.transitionFree[i])
        &&(foot.locked||!blending||this.nominal.y<=floor+.001);
      // A paw in the air rides the trunk's rise and fall through the stride,
      // so the legs stay folded in a flight instead of reaching for the ground.
      const ride=contacts&&contacts.feet[i].contact==='swing'?gaitBody.heave*Math.sin(Math.PI*contacts.feet[i].swing):0;
      this.nominal.y=blending?Math.max(floor,this.nominal.y):Math.max(floor,floor+lift-.023+ride);
      if(!foot.initialized){foot.target.copy(this.nominal);foot.initialized=true;}
      if(!support) {
        // A paw in the air when the gait changes, or when the dog pulls up,
        // carries on from where it is instead of jumping to the new path.
        if(blending&&this.transitionFree[i]){
          const release=this.release[i],t=this.transitionTime/.24;
          if(began)release.set(foot.target.x+x-this.last.x,foot.target.y+ground-this.last.y,foot.target.z+z-this.last.z).sub(this.nominal);
          this.nominal.addScaledVector(release,1-t*t*(3-2*t));
          this.nominal.y=Math.max(this.contact(this.nominal.x,this.nominal.z)+.023,this.nominal.y);
        }
        foot.locked=false;foot.step=0;
        foot.target.copy(this.nominal);
      } else {
        if(!foot.locked){
          foot.target.copy(this.nominal);
          foot.target.y=floor;
          foot.locked=true;foot.plantId=this.nextPlantId++;
        }
        this.reachGoals[i].copy(this.nominal);this.reachGoals[i].y=floor;
        const gap=Math.hypot(foot.target.x-this.nominal.x,foot.target.z-this.nominal.z);
        const stepping=this.feet.findIndex(f=>f.step>0);
        let activeSteps=0;
        for(let k=0;k<this.feet.length;k++)if(this.feet[k].step>0)activeSteps++;
        const canStep=stepping<0||((pivoting||down>0)&&posedFoot<0&&stepping===3-i&&activeSteps<2);
        // A dog that checks itself mid-run stands braced on the feet it
        // stopped on; it squares up only if it stays stopped (or points).
        const settle=moving?.22:down>0?.06:this.stillFor<BRACED_STOP_S&&!point&&pointTarget===0?.30:.10;
        if(!foot.step&&gap>(pivoting?.07:settle)&&canStep) {foot.from.copy(foot.target);foot.goal.copy(this.nominal);foot.step=.000001;foot.plantId=this.nextPlantId++;}
        if(foot.step>0) {
          foot.goal.copy(this.nominal);
          foot.goal.y=floor;
          const duration=pivoting?.12/(1+turnRate*.10):down>0?.13:.18;
          foot.step=Math.min(1,foot.step+dt/duration);const t=foot.step*foot.step*(3-2*foot.step);
          foot.target.lerpVectors(foot.from,foot.goal,t);foot.target.y+=Math.sin(foot.step*Math.PI)*.045;
          if(foot.step>=1)foot.step=0;
        }
      }
      this.groundNormal(foot.target.x,foot.target.z,foot.normal);
    });
    // A paw on the ground stands flat; one stepping to a new hold folds.
    this.feet.forEach((foot,i)=>{
      if(foot.step>0){const fold=Math.sin(Math.PI*foot.step);this.asset.lean[i]+=(.6-this.asset.lean[i])*fold;this.asset.sole[i]=.5*fold;}
      else if(foot.locked)this.asset.sole[i]=0;
      if(seated>0&&i>1)this.asset.lean[i]=THREE.MathUtils.lerp(this.asset.lean[i],SIT_HOCK,seated);
    });
    // The neck and head are remembered before the stride's nod is laid on
    // them: a change of gait blends from here, and must not count it twice.
    this.pose.forEach(p=>{if(this.nodding(p.node))p.previousRotation.copy(p.node.quaternion);});
    // The stride's trunk: rock, rise and bend over the chosen contacts, and
    // curve through the loin round a turn, the hips trailing inside the chest.
    const curving=moving&&this.gait!=='bound'?this.turn/Math.max(1,speed):0;
    this.curve=reset?curving:THREE.MathUtils.lerp(this.curve,curving,1-Math.exp(-Math.max(0,dt)/.12));
    const bend=THREE.MathUtils.clamp(this.curve*BEND_SPAN,-BEND_MOST,BEND_MOST);
    const gaitLift=this.gaitBody.apply(this.asset,-bend);
    // Standing about, it eases its weight; set on birds or a command, hardly at all.
    const performance=fieldPerformance(field),easy=!moving&&!point&&!retrieve&&slam===null&&this.stillFor>.5&&!this.reducedMotion?(performance==='neutral'||performance==='search'?1:.3)*(1-this.sit):0;
    this.atEase=reset?0:THREE.MathUtils.lerp(this.atEase,easy,1-Math.exp(-Math.max(0,dt)*(easy?1.6:7)));
    this.easeClock+=Math.max(0,dt);
    this.gaitBody.ease(this.asset,this.atEase*(1-this.pointPresence),this.easeClock);
    // Driving off opens the back over the haunches; pulling up rounds it.
    const brace=.10*driving-.24*pulling;
    this.asset.joints.spine.rotation.x+=brace*.25;this.asset.joints.loin.rotation.x+=brace*.40;this.asset.joints.pelvis.rotation.x+=brace*.35;
    // Stopped dead with the scent off to one side, it turns to it from the
    // shoulders on and leaves its quarters where they landed.
    const round=(point||slam!==null)&&field?THREE.MathUtils.clamp(field.intentYaw,-TWIST_MOST,TWIST_MOST)*style.twist:0;
    this.twist=reset?round:THREE.MathUtils.lerp(this.twist,round,1-Math.exp(-Math.max(0,dt)*(round===0?6:11)));
    if(Math.abs(this.twist)<1e-5)this.twist=0;
    this.asset.joints.body.rotation.y+=.13*this.twist;this.asset.joints.spine.rotation.y-=.05*this.twist;this.asset.joints.loin.rotation.y-=.05*this.twist;this.asset.joints.pelvis.rotation.y-=.03*this.twist;
    this.shakeTrunk();
    // The head holds the line of travel against the trunk's rocking, leads a
    // turn by a few degrees before the trunk curves, and steadies the gait's
    // pitch; the neck takes half, the head the rest.
    const turnLead=moving&&this.gait!=='bound'?THREE.MathUtils.clamp(this.turn/5,-.2,.2)*(.72+.28*this.breedMotion.headFreedom):0;
    // Pulling up, the head comes up over the forehand; driving, it reaches on.
    // Each footfall nods the neck, and the head gives most of it back: it
    // rides up and down on a level gaze. A carried bird quiets the nod.
    const nod=gaitBody.nod*(1-.5*this.carryPresence)*(1-.7*this.creep),necked=gaitBody.pitch*.35+nod;
    this.asset.joints.neck.rotation.x+=necked-.2*pulling+.09*driving;
    this.asset.joints.head.rotation.x+=.7*(gaitBody.pitch-necked)+.1*pulling-.04*driving;
    this.asset.joints.neck.rotation.y+=bend*.55+turnLead*.35-gaitBody.yaw*.7;
    this.asset.joints.head.rotation.y+=bend*.3+turnLead*.65-gaitBody.yaw*.3;
    this.asset.joints.neck.rotation.z-=gaitBody.roll*.6;
    // Bow to the fall before solving the legs: the chosen ground contacts
    // stay put, so the elbows fold as the chest goes down.
    if(action==='pickup'){
      if(retrieve!.target)this.fall.set(retrieve!.target.x,retrieve!.target.y,retrieve!.target.z);
      else {this.fall.set(x+Math.sin(yaw)*.60,0,z+Math.cos(yaw)*.60);this.fall.y=this.contact(this.fall.x,this.fall.z)+.06;}
      root.updateMatrixWorld(true);this.nominal.copy(this.fall);root.worldToLocal(this.nominal);this.nominal.z+=this.stepIn;
      this.pickupReach.plan(this.asset.joints.body,this.nominal,this.stepTaken);this.stepTaken=this.pickupReach.step;
    }else this.stepTaken=0;
    // A bird lying too far down a slope: it takes the half step the ground asks for.
    const step=action==='pickup'?this.pickupReach.step*this.pickupPresence:0;
    this.stepIn=reset?0:THREE.MathUtils.lerp(this.stepIn,step,1-Math.exp(-Math.max(0,dt)*(step>this.stepIn?9:5)));
    if(this.stepIn<1e-4&&step===0)this.stepIn=0;
    const bowLift=this.pickupReach.apply(this.asset.joints.body,this.pickupPresence);
    // Chest breathing lifts the ribcage on the ground; the foot solver keeps
    // planted paws fixed, and the stored carriage excludes the breath offset.
    const breathHeave=this.vitality.heave;
    this.asset.joints.body.position.y+=breathHeave;
    // Store the smoothed carriage only: the leap and crouch are re-applied.
    if(seated>0)this.sitDown(seated);
    else this.bodyHeight=this.asset.fitBodyToFeet(this.targets,this.normals,posedFoot)-supportOffset-leap-gaitLift-bowLift+crouch-breathHeave;
    // A planted paw the leg can no longer reach (a gait change out of tall
    // cover, a break off point) is picked up and put down again, not dragged.
    if(moving&&!skidding)this.feet.forEach((foot,i)=>{
      if(i===posedFoot||!foot.locked||foot.step>0||this.asset.reachSlack(i,foot.target,foot.normal)>=0)return;
      foot.from.copy(foot.target);foot.goal.copy(this.reachGoals[i]);foot.step=Math.max(.000001,Math.max(0,dt)/.18);foot.plantId=this.nextPlantId++;
      const t=foot.step*foot.step*(3-2*foot.step);
      foot.target.lerpVectors(foot.from,foot.goal,t);foot.target.y+=Math.sin(foot.step*Math.PI)*.045;
    });
    this.clamped=this.asset.solveWorldFeet(this.targets,this.normals,posedFoot);
    if(posedFoot>=0)this.asset.paws[posedFoot].getWorldPosition(this.feet[posedFoot].target);
    this.pose.forEach(p=>{p.previousPosition.copy(p.node.position);if(!this.nodding(p.node))p.previousRotation.copy(p.node.quaternion);});
    this.bodySupport.stabilizeHead(this.asset,point||!!retrieve);
    this.scentMotion.update(this.asset,retrieve?undefined:field,moving,this.pointPresence,dt,reset);
    this.carryHead(low,nosing);
    // Keep the head steadier than the ribcage while the chest breathes.
    this.asset.joints.neck.position.y -= breathHeave * .45;
    // Stride-coupled tail carriage: the tail counter-sways with each stride
    // and bounces with the trot's two-beat suspension. Only a travelling,
    // empty-mouthed dog; the point and carry keep their authored stillness.
    const strideWeight=moving&&!point&&!retrieve&&!field?.creeping?1:0;
    this.tailStride=THREE.MathUtils.lerp(this.tailStride,strideWeight,reset?1:1-Math.exp(-Math.max(0,dt)*6));
    if(this.tailStride>.001){
      const setter=this.asset.root.userData.breedId==='english-setter';
      const sway={walk:.13,trot:.09,canter:.07,gallop:.045,bound:.05}[this.gait]*(setter?1.25:1);
      const phase=this.cycle*Math.PI*2;
      this.asset.joints.tail.rotation.y+=Math.sin(phase)*sway*this.tailStride;
      this.asset.joints.tail.rotation.x+=Math.cos(phase*2)*sway*.35*this.tailStride;
      // It pumps with the stride, and only half follows the croup's tuck.
      this.asset.joints.tail.rotation.x+=(gaitBody.tail+gaitBody.loin*.5)*this.tailStride;
    }
    // The tail balances a hard stop.
    if(!retrieve)this.asset.joints.tail.rotation.x+=.2*pulling*(1-this.pointPresence);
    // A creeping pup is still on its bird: it keeps its point's flag,
    // exactly as the point carries it, high and still through the step.
    if(this.creep>.001){
      const {tail}=this.asset.joints;
      tail.rotation.x=THREE.MathUtils.lerp(tail.rotation.x,this.asset.pointTail,this.creep);
      tail.rotation.y*=1-this.creep;
    }
    // Retrieval is an upper-body layer. Foot targets and locomotion remain
    // authoritative below; entering a pickup never slides the planted paws.
    const { neck, head, tail } = this.asset.joints;
    const giving = action === 'deliver' && retrieve
      ? THREE.MathUtils.smoothstep(retrieve.holdMs, 520, 860) : 0;
    // Presenting lifts the head to the handler's hand; at the give it lowers a
    // little, following the bird as the jaw softens and the hand takes it.
    neck.rotation.x += .10 * this.carryPresence - .26 * this.deliverPresence + GIVE_NECK * giving;
    head.rotation.x += -.10 * this.carryPresence - .22 * this.deliverPresence + GIVE_HEAD * giving;
    // Coming back with a bird the tail rides up and swings, proud of it.
    if (this.carryPresence > .001 && moving) {
      this.carryWag += Math.max(0, dt) * 8.5;
      tail.rotation.y += Math.sin(this.carryWag) * .2 * this.carryPresence;
      tail.rotation.x += .1 * this.carryPresence;
    }
    if (this.deliverPresence > .001) {
      this.presentClock += Math.max(0, dt);
      const tailDrive = THREE.MathUtils.clamp(this.breedMotion.tailAction, .25, 1.25);
      const amplitude = (.22 + .14 * tailDrive) * this.deliverPresence;
      const pace = 8.2 + 1.4 * (tailDrive - .5);
      tail.rotation.y += Math.sin(this.presentClock * pace) * amplitude;
      tail.rotation.x -= (.10 + .02 * tailDrive) * this.deliverPresence;
    } else this.presentClock = 0;
    // After the take: a quick, quiet shake and tail settle, never at a point
    // and never under reduced motion. It touches the upper body only, so the
    // planted paws and their terrain contact stay exact.
    if (this.afterDeliver > 0 && !this.reducedMotion) {
      const age = AFTER_DELIVER_S - this.afterDeliver;
      const envelope = Math.sin(Math.PI * Math.min(1, age / AFTER_DELIVER_S)) ** 2;
      const wave = Math.sin(age * 29);
      head.rotation.y += wave * .085 * envelope;
      neck.rotation.y -= wave * .035 * envelope;
      head.rotation.z += Math.sin(age * 29 + .7) * .03 * envelope;
      tail.rotation.y += Math.sin(age * 21) * .10 * envelope;
    }
    this.mouthMotion.update(this.asset.joints.jaw,point?undefined:retrieve,dt,reset);
    // A point reached after hard work keeps a quiet open-mouth breath that
    // closes as exertion settles. Carry/deliver never alters the fitted grip.
    if(!retrieve&&this.vitality.pant>0)this.asset.joints.jaw.rotation.x+=this.vitality.pant;
    this.pickupReach.update(this.asset,this.mouthMotion.grip,action==='pickup'?this.fall:undefined,
      this.pickupPresence,retrieve?.holdMs??0,dt,reset);
    if(character.jaw>0)this.asset.joints.jaw.rotation.x+=character.jaw;
    this.earGravity.update(this.asset.joints,dt,reset,character.ears,Math.abs(character.shakeAt(SHAKE.head+.05)));
    this.followThrough(dt,reset);
    const {coatMotion}=this.asset;
    if(coatMotion)this.muscles.update(root,this.asset.joints,this.asset.paws,coatMotion,dt,reset,moving,i=>this.feet[i].locked&&this.feet[i].step===0,Math.min(1,this.pace/6),Math.max(this.pointPresence,this.stalk*.6));
    this.face(dt);
    root.updateMatrixWorld(true);
    this.wasMoving=moving;
    if(moving)this.lastPace=presentationSpeed??speed;
    this.stillFor=moving||reset?0:this.stillFor+Math.max(0,dt);
    this.lastYaw=yaw;
    this.last.set(x,ground,z);this.placed=true;
  }
  /** Once the head has turned to look at something, its ears hang again from where it ended up. */
  hangEars(){this.earGravity.rehang(this.asset.joints);}
  /** Quarters down, forelegs straight: the back tips up about the shoulders and the loin rounds to put the seat on the ground. */
  private sitDown(t:number){
    const {body,spine,loin,pelvis,neck,head,tail}=this.asset.joints;
    this.shoulderWas.copy(SHOULDER).applyQuaternion(body.quaternion);
    body.rotation.x-=SIT_PITCH*t;
    this.shoulder.copy(SHOULDER).applyQuaternion(body.quaternion);
    body.position.add(this.shoulderWas).sub(this.shoulder);body.position.y-=SIT_SETTLE*t;
    spine.rotation.x-=SIT_TUCK*.2*t;loin.rotation.x-=SIT_TUCK*.35*t;pelvis.rotation.x-=SIT_TUCK*.45*t;
    // The head stays level and looks where it looked.
    neck.rotation.x+=SIT_PITCH*.50*t;head.rotation.x+=SIT_PITCH*.38*t;tail.rotation.x+=(SIT_PITCH+SIT_TUCK)*.55*t;
  }
  /** Bring the dog's own mind up to date with what it is doing. */
  private think(performance:CharacterInput['performance'],moving:boolean,speed:number,mouthFull:boolean,depth:number,field:GeneratedFieldIntent|undefined,dt:number){
    const {mood}=this;
    mood.performance=performance;mood.moving=moving;mood.speed=speed;mood.presence=this.pointPresence;mood.mouthFull=mouthFull;mood.exertion=this.vitality.exertion;mood.depth=depth;
    mood.roading=!!field?.roading;mood.whoa=field?.state==='whoa';mood.idle=!moving&&!mouthFull&&performance==='neutral'&&this.pointPresence===0;
    this.character.update(dt,mood);
  }
  /** A shake rolls the trunk about its own middle, and a pleased dog swings its quarters. The paws stay where they stand. */
  private shakeTrunk(){
    const {character}=this,{body,spine,loin,pelvis}=this.asset.joints;
    if(character.shakeAge>=0){
      const chest=.17*character.shakeAt(SHAKE.chest),hips=.26*character.shakeAt(SHAKE.hips)-chest;
      body.rotation.z+=chest;body.position.x+=.51*Math.sin(chest);body.position.y+=.51*(1-Math.cos(chest))-.012*character.shaking;
      spine.rotation.z+=hips*.25;loin.rotation.z+=hips*.35;pelvis.rotation.z+=hips*.40;
    }
    if(character.pleased>0&&!this.reducedMotion){
      const swing=Math.sin(character.wagPhase)*THREE.MathUtils.smoothstep(character.pleased,0,.5);
      loin.rotation.y+=.07*swing;pelvis.rotation.y+=.11*swing;
    }
  }
  /** The head's own business over the finished trunk: low over its bird, turned to it, down on foot scent, cocked at its handler, shaken. */
  private carryHead(low:number,nosing:number){
    const {character}=this,{neck,head,tail}=this.asset.joints;
    // Sunk on a point, the neck reaches out flat and the muzzle stays level.
    neck.rotation.x+=.24*low;head.rotation.x-=.30*low;
    neck.rotation.y+=.46*this.twist;head.rotation.y+=.34*this.twist;
    if(nosing>0){
      const cast=Math.sin(character.breath*.31+this.easeClock*1.3)*.26*nosing;
      neck.rotation.x+=1.02*nosing;head.rotation.x+=.16*nosing;neck.rotation.y+=cast*.55;head.rotation.y+=cast*.45;
      // Down to the scent, never into the dirt.
      this.asset.root.updateMatrixWorld(true);head.localToWorld(this.nominal.set(0,-.075,.19));
      const short=NOSE_CLEAR-(this.nominal.y-this.contact(this.nominal.x,this.nominal.z));
      if(short>0)neck.rotation.x-=Math.min(.8,short/.34);
    }
    head.rotation.x+=character.sniff;
    if(character.tilt!==0){head.rotation.z+=character.tilt;neck.rotation.z+=character.tilt*.25;}
    if(character.shakeAge>=0){
      const whip=character.shakeAt(SHAKE.head);
      neck.rotation.z+=whip*.20;head.rotation.z+=whip*.62;head.rotation.y+=whip*.16;neck.rotation.x+=.16*character.shaking;
      tail.rotation.y+=.5*character.shakeAt(SHAKE.tail);
    }
    if(character.pleased>0){
      const w=THREE.MathUtils.smoothstep(character.pleased,0,.5);
      neck.rotation.x+=.10*w;tail.rotation.x-=.06*w;
      if(!this.reducedMotion)tail.rotation.y+=Math.sin(character.wagPhase-.7)*.60*w;
    }
  }
  /** The coat's picture of the face, and the tongue. The eyes rest on their own until `look` gives them something. */
  private face(dt:number){
    const {asset,character}=this,coat=asset.coatMotion;
    this.faceDt=Math.max(0,dt);
    if(asset.tongue)asset.tongue.update(character.tongue,this.reducedMotion?0:character.breath,this.tongueHang(asset.joints.jaw));
    if(!coat)return;
    coat.water.value.set(character.wet,.62);
    this.turnEyes(character.wander.yaw+THREE.MathUtils.clamp(this.turn*.10,-.25,.25),character.wander.pitch,0);
  }
  private faceDt=0;
  private hang=new THREE.Vector3();
  private hangTurn=new THREE.Quaternion();
  private tongueHang(jaw:THREE.Bone){jaw.updateWorldMatrix(true,false);return this.hang.set(0,-1,0).applyQuaternion(jaw.getWorldQuaternion(this.hangTurn).invert());}
  private turnEyes(yaw:number,pitch:number,dt:number){
    const k=1-Math.exp(-dt*EYES_RATE),eyes=this.eyes,coat=this.asset.coatMotion;
    this.eyesTo.yaw=yaw;this.eyesTo.pitch=pitch;
    if(dt>0){eyes.yaw+=(yaw-eyes.yaw)*k;eyes.pitch+=(pitch-eyes.pitch)*k;}
    if(coat)coat.face.value.set(eyes.yaw,eyes.pitch,this.character.lids);
  }
  private eyesTo={yaw:0,pitch:0};
  /**
   * Turn the eyes to a point in the world once the head has finished moving,
   * or let them wander (null). A target behind the head is let go.
   */
  look(target:THREE.Vector3|null){
    let {yaw,pitch}=this.eyesTo;
    if(target){
      const {head}=this.asset.joints;head.updateWorldMatrix(true,false);
      const to=head.worldToLocal(this.nominal.copy(target)),bearing=Math.atan2(to.x,to.z);
      if(Math.abs(bearing)<2){yaw=THREE.MathUtils.clamp(bearing,-EYES_YAW,EYES_YAW);pitch=THREE.MathUtils.clamp(Math.atan2(to.y-.03,Math.hypot(to.x,to.z)),-EYES_PITCH,EYES_PITCH);}
    }
    this.turnEyes(yaw,pitch,this.faceDt);
  }
  /** "Good dog": it wags all over and looks up. */
  praise(){this.character.praise();}
  private nodding(node:THREE.Bone){return node===this.asset.joints.neck||node===this.asset.joints.head;}
  /** What trails after the finished pose: the tail, the hanging hair and the breath in the flanks. */
  followThrough(dt:number,reset=false){
    const {asset}=this,coat=asset.coatMotion;
    asset.root.updateMatrixWorld(true);
    this.tailFollow.update(asset.joints,dt,Math.max(this.pointPresence,this.creep),reset,!this.reducedMotion);
    if(!coat)return;
    asset.swingBell(dt,reset);
    this.hairSwing.update(asset.joints,asset.root,coat,dt,reset);
    coat.breath.value=this.vitality.flank;
  }
  /** The breed's own reach (a shorter-coupled griffon takes quicker strides) and this stride's variation. */
  private strideScale(){return this.gait==='bound'?1:breedStrideScale(this.breedMotion,this.gait)*this.strideVariation*this.paceStride*(1+(CREEP_STRIDE-1)*this.creep);}
  private breedVigor(){return .6+.4*this.breedMotion.verticalMotion;}
  /** A small deterministic generator, so a replay strides the same way. */
  private random(){this.seed=(this.seed+0x6d2b79f5)|0;let t=Math.imul(this.seed^(this.seed>>>15),1|this.seed);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296;}
  contactSnapshot() {
    return this.feet.map((foot,i)=>{
      const actual=this.asset.paws[i].getWorldPosition(new THREE.Vector3());
      return {i,locked:foot.locked,step:foot.step,plantId:foot.plantId,target:foot.target.toArray(),actual:actual.toArray(),
        groundGap:actual.y-this.contact(actual.x,actual.z)-.023,targetError:actual.distanceTo(foot.target)};
    });
  }
  get moving(){return this.wasMoving;}
  /** The stride's trunk motion this frame (read-only). */
  get trunk(){return this.gaitBody.pose;}
  /** True through the short post-give settle when a quiet check-in is allowed. */
  get settlingAfterGive(){return this.afterDeliver>0&&!this.reducedMotion;}
  /** Live reduced-motion state owned by this rig, read-only. */
  get reducedMotionEnabled(){return this.reducedMotion;}
  /** Follow the shared camera-comfort preference live; skips the post-delivery settle. */
  setReducedMotion(reduced:boolean){this.reducedMotion=!!reduced;this.character.setReducedMotion(this.reducedMotion);if(this.reducedMotion)this.afterDeliver=0;}
  dispose(){this.asset.dispose();}
}
