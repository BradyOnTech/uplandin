import { LandscapeModel } from '../../game/landscape';
import { ShallowWater } from '../../game/shallowWater';
import * as THREE from 'three';
import type { Ctx, Subsystem } from '../engine';
import type { Hunt3DSystem } from './hunt3d';
import type { TerrainSystem } from './terrain';
import { GeneratedFieldMotion, type GeneratedRetrievePose } from '../dogs/generatedFieldMotion';
import { dogTorsoHeading } from '../dogs/riggedMotion';
import { GeneratedAttention, type GeneratedAttentionLimits } from '../dogs/generatedAttention';
import type { BirdsSystem } from './birds';
import type { TrainingGroundSystem } from './trainingGround';
import type { GeneratedFieldIntent } from '../dogs/generatedScentMotion';
import { GENERATED_SIZE, generatedBreedForCoat, type GeneratedCoatId, type GeneratedLook } from '../dogs/generatedGsp';
import { dogRendererId } from '../dogs/rendererId';
import type { HuntArrivalFrame } from '../huntArrival';
import { installDogReview } from '../dogs/dogReview';
import { clearDogShade, ownShade, writeDogShade } from '../dogShade';
import { arrivedDogSculpt, loadDogSculpt } from '../dogs/dogSculpt';
import { onCameraComfortChange, reducedMotionActive } from '../cameraComfort';
import { GeneratedSpray } from '../dogs/generatedSpray';
import { youthOf } from '../dogs/dogYouth';
import { POINT_RANGE } from '../../game/dog';

/** How long a dog may keep a hunt waiting for its sculpted body. */
const DRESSING_LIMIT_MS=8000;

type AuditScope = { __generatedDogAudit?: unknown; __generatedDogAudits?: Record<string, unknown> };

/** Marking, the torso turns only once the birds are this far (rad) off its nose. */
const MARK_FREE_YAW = .5;
/** How quickly (rad/s) a marking dog turns where it stands. */
const MARK_TURN_RATE = 2.6;
/** A retrieving dog looks at the fall until it is this close (m). */
const MARK_RELEASE_M = 2.5;
/** Restrained check-in glance, kept inside a comfortable neck cone. */
const CHECK_IN_FOCUS: GeneratedAttentionLimits = { maxYaw: .42, minPitch: -.14, maxPitch: .20, rate: 4.5 };
/** A dog standing to look for its handler turns its head as far as it comfortably goes. */
const LOOK_BACK: GeneratedAttentionLimits = { maxYaw: 1.25, minPitch: -.14, maxPitch: .62, rate: 5.5, over: true };
/** A dog that slammed into its point keeps its feet and looks round at the bird, up to this far (rad); past it, it must shuffle. */
const SLAM_FREE_YAW = .85;
const NOWHERE = new THREE.Vector3(0, -1e4, 0);
/** Near enough to be told it is a good dog (m). */
export const PRAISE_M = 2.6;

/** Shared GSP presentation for either brace member; the hunt retains
 * authority over breed behavior, movement and bird ownership. */
export class GeneratedDogSystem implements Subsystem {
  readonly id:string;
  constructor(private readonly coatId:GeneratedCoatId='liver-white',private readonly slot=0,private readonly look:GeneratedLook='smooth',
    /** How far it has grown: 0 a pup of ten weeks, 1 a grown dog (dogYouth.ts). */
    private readonly grown=1){this.id=dogRendererId(slot);}
  private motion?:GeneratedFieldMotion;
  /**
   * A small dog is the same rig made small. It is posed at the rig's own size,
   * in a world made larger to match (every distance divided by `size`), so its
   * strides, contacts and reaches hold; then `frame` shrinks the finished pose
   * to the real field. Full-size dogs stand in the scene directly.
   */
  private size=1;
  private frame?:THREE.Group;
  private scaled=new THREE.Vector3();
  private shown=new THREE.Vector3();
  private grow(){if(this.frame){this.frame.scale.setScalar(1);this.frame.updateWorldMatrix(false,false);}}
  private shrink(){if(this.frame){this.frame.scale.setScalar(this.size);this.frame.updateMatrixWorld(true);}}
  /** A place in the field, as the pose sees it. */
  private sized(at:THREE.Vector3|null):THREE.Vector3|null{return at&&this.frame?this.scaled.copy(at).divideScalar(this.size):at;}
  private stopComfort?:()=>void;
  private hunt!:Hunt3DSystem;
  private position={x:0,z:0};
  private previous={x:0,z:0};
  private placed=false;
  private heading=0;
  private speed=0;
  private auditFrame=0;
  private attention=new GeneratedAttention();
  private attentionTarget=new THREE.Vector3();
  private handlerEye=new THREE.Vector3();
  private spray?:GeneratedSpray;
  /** The point it is on, or making, came of a slam. */
  private slammed=false;
  private pickupTarget=new THREE.Vector3();
  private markTarget=new THREE.Vector3();
  private arrival: { pose: HuntArrivalFrame['dog']; elapsed: number; dt: number } | null = null;
  private arrivalFeet = Array.from({ length: 4 }, () => new THREE.Vector3());
  private arrivalNormals = Array.from({ length: 4 }, () => new THREE.Vector3(0, 1, 0));
  setArrivalPose(pose: HuntArrivalFrame['dog'] | null, elapsed = 0, dt = 0): void {
    this.arrival = pose ? { pose, elapsed, dt } : null;
    if (!pose) {
      this.placed = false; this.speed = 0;
      this.attention.yaw = 0; this.attention.pitch = 0;
      if (this.motion) {
        this.motion.cycle = 0; this.motion.scentMotion.reset(); this.motion.mouthMotion.reset();
        this.motion.feet.forEach(foot => { foot.locked = false; foot.initialized = false; foot.step = 0; });
        this.motion.asset.root.rotation.x = this.motion.asset.root.rotation.z = 0;
      }
    }
  }
  private field:GeneratedFieldIntent={state:'quartering',scentStage:'none',scentProgress:0,waitingForHandler:false,intentYaw:0,inCover:false};
  /** Under ?capture the hunt only moves by explicit ticks; poses follow that clock. */
  private capture=typeof location!=='undefined'&&new URLSearchParams(location.search).has('capture');
  private captureTicks=-1;
  /** Cover parted around the dog: wider once it stands on point. */
  private parting=.9;
  private audit=()=>{
    if(!this.motion)return null;
    const mouth=new THREE.Vector3();this.mouthWorld(mouth);
    return {source:'generated-gsp',version:1,slot:this.slot,breed:generatedBreedForCoat(this.coatId),coatId:this.coatId,frame:this.auditFrame,state:this.hunt.dog(this.slot).state,moving:this.motion.moving,speed:this.speed,gait:this.motion.gait,
      field:{...this.field,performance:this.motion.scentMotion.performance},jawAngle:this.motion.mouthMotion.angle,
      swimming:this.motion.swimming,clamped:this.motion.clamped,stats:this.motion.asset.stats,root:this.root.toArray(),size:this.size,mouth:mouth.toArray(),feet:this.motion.contactSnapshot()};
  };
  /** Settles once the dog wears its sculpted body, or will go without. */
  dressed:Promise<void>=Promise.resolve();
  /** Read-only review snapshot of this renderer, independent of window registration. */
  snapshot(){return this.audit();}
  init(ctx:Ctx){
    this.hunt=ctx.get<Hunt3DSystem>('hunt3d');const terrain=ctx.get<TerrainSystem>('terrain');
    const water=new ShallowWater(new LandscapeModel(this.hunt.areaConfig(),this.hunt.dropPoint().id));
    // Paws plant on the terrain as it is drawn; the trunk reads the smooth heightfield.
    const drawn=terrain.surfaceHeightAt?(x:number,z:number)=>terrain.surfaceHeightAt!(x,z):undefined;
    const reduced=reducedMotionActive();
    const size=this.size=GENERATED_SIZE[generatedBreedForCoat(this.coatId)]*(youthOf(this.grown)?.size??1);
    const fit=(read:(x:number,z:number)=>number)=>size===1?read:(x:number,z:number)=>read(x*size,z*size)/size;
    this.motion=new GeneratedFieldMotion(ctx.quality,fit((x,z)=>terrain.heightAt(x,z)),fit((x,z)=>water.depthAtWorld(x,z)),this.coatId,this.look,drawn&&fit(drawn),reduced,this.grown);
    if(size===1)ctx.scene.add(this.motion.asset.root);
    else{this.frame=new THREE.Group();this.frame.name='dog-size';this.frame.add(this.motion.asset.root);ctx.scene.add(this.frame);this.shrink();}
    this.motion.asset.root.traverse(object=>{
      if(!(object instanceof THREE.Mesh))return;
      object.castShadow=false;(Array.isArray(object.material)?object.material:[object.material]).forEach(ownShade);
    });
    // The sculpted body, from the first frame if its breed has already arrived.
    const breed=generatedBreedForCoat(this.coatId),{asset}=this.motion,arrived=arrivedDogSculpt(breed,ctx.quality);
    // Until then it stays out of sight, so nobody sees one dog turn into another;
    // where the file never comes, the plain body steps in after a few seconds.
    if(arrived)asset.wearSculpt(arrived);
    else if(typeof fetch==='function'){
      asset.root.visible=false;
      const show=()=>{asset.root.visible=true;},late=new Promise<void>(done=>setTimeout(done,DRESSING_LIMIT_MS));
      const load=loadDogSculpt(breed,ctx.quality).then(sculpt=>{if(sculpt&&this.motion?.asset===asset)asset.wearSculpt(sculpt);});
      this.dressed=Promise.race([load,late]).then(show,show);
    }
    this.stopComfort?.();
    this.stopComfort=onCameraComfortChange(()=>this.motion?.setReducedMotion(reducedMotionActive()));
    const scope=window as unknown as AuditScope;
    (scope.__generatedDogAudits??={})[this.id]=this.audit;
    if(this.slot===0)scope.__generatedDogAudit=this.audit;
    if(this.capture&&this.slot===0){
      const motion=this.motion;
      this.uninstallReview=installDogReview(ctx,{root:motion.asset.root,heightAt:(x,z)=>terrain.heightAt(x,z),coverAt:(x,z)=>this.coverHeightAt(ctx,x,z),state:()=>{
        const dog=this.hunt.dog(this.slot);
        return {state:dog.state,gait:dog.gait,breed:generatedBreedForCoat(this.coatId),scent:{stage:dog.scentStage,progress:dog.scentProgress},
          paws:motion.contactSnapshot().map(foot=>({i:foot.i,x:foot.actual[0],y:foot.actual[1],z:foot.actual[2],gap:foot.groundGap}))};
      }});
    }
  }
  private uninstallReview?:()=>void;
  update(ctx:Ctx,frameDt:number){
    if(!this.motion)return;
    this.grow();
    if(this.arrival)this.updateArrival(frameDt);else this.updateField(ctx,frameDt);
    this.shrink();
    const {character}=this.motion;
    if(!this.arrival&&(character.wet>0||this.spray))(this.spray??=new GeneratedSpray(ctx.scene)).update(this.sprayDt,character.shaking,character.wet,this.thrown??=['head','spine','pelvis','tail-2'].map(name=>this.motion!.asset.joints[name]),this.root.y);
    this.shade();
  }
  private sprayDt=0;
  private updateField(ctx:Ctx,frameDt:number){
    const motion=this.motion!,{size}=this;
    // A frozen capture renders with dt 0; advance the pose by the hunt
    // ticks stepped since the last render instead, so it settles honestly.
    let dt=frameDt;
    if(this.capture&&frameDt===0&&this.hunt.tickCount){
      const ticks=this.hunt.tickCount();
      dt=this.captureTicks<0?0:Math.min(2,(ticks-this.captureTicks)/30);
      this.captureTicks=ticks;
    }
    this.sprayDt=dt;
    const dog=this.hunt.dog(this.slot);this.hunt.dogRenderWorld(ctx.fixedAlpha,this.position,this.slot);
    const distance=this.placed?Math.hypot(this.position.x-this.previous.x,this.position.z-this.previous.z):0;
    // The hunt snaps its first live placement away from the authored map
    // spawn. That relocation is not a traveled stride or a speed sample.
    if(!this.placed||distance>3)this.speed=0;
    else if(dt>0)this.speed=THREE.MathUtils.lerp(this.speed,distance/dt,1-Math.exp(-dt*12));
    const practice = this.hunt.training ? ctx.get<TrainingGroundSystem>('training-ground') : undefined;
    const watching=dog.state==='marking' && (ctx.get<BirdsSystem>('birds').markingTarget(dog.watchedBirdIds(),this.attentionTarget)
      || dog.watchedBirdIds().some(id=>practice?.target(id,this.attentionTarget)));
    const intentHeading=this.hunt.dogRenderHeading(ctx.fixedAlpha,this.slot);
    const slam=dog.slamProgress?.()??null,before=this.heading;
    if(slam!==null)this.slammed=true;else if(dog.state!=='pointing')this.slammed=false;
    this.heading=dogTorsoHeading(dog,this.speed,this.hunt.dogRenderTravelHeading(ctx.fixedAlpha,this.slot),intentHeading,this.heading,dt,!this.placed||distance>3);
    if(this.slammed&&this.placed&&distance<=3&&dog.gait==='still') {
      // Stopped dead off a run it does not square up to the bird: the feet
      // stay as they landed and only the forehand turns to it.
      const off=Math.atan2(Math.sin(intentHeading-before),Math.cos(intentHeading-before)),excess=Math.sign(off)*Math.max(0,Math.abs(off)-SLAM_FREE_YAW);
      this.heading=before+excess*(1-Math.exp(-Math.max(0,dt)*6));
    }
    if(watching&&dt>0) {
      // Marking, a steady dog turns where it stands to keep the birds and
      // the fall in front of it; its head covers the last few degrees.
      const bearing=Math.atan2(this.attentionTarget.z-this.position.z,this.attentionTarget.x-this.position.x);
      const off=Math.atan2(Math.sin(bearing-this.heading),Math.cos(bearing-this.heading));
      const excess=Math.sign(off)*Math.max(0,Math.abs(off)-MARK_FREE_YAW);
      this.heading+=THREE.MathUtils.clamp(excess,-MARK_TURN_RATE*dt,MARK_TURN_RATE*dt);
    }
    this.field.state=dog.state;this.field.scentStage=dog.scentStage;this.field.scentProgress=dog.scentProgress??0;
    this.field.waitingForHandler=dog.waitingForHandler??false;
    // Stopped, a flushing dog sits: at a point, on a command, to birds in the air, or at heel.
    const flusher=!!dog.flusher,halted=dog.gait==='still'&&this.speed<.25;
    this.field.flusher=flusher;
    this.field.sitting=flusher&&halted&&(dog.state==='honoring'||dog.state==='whoa'||dog.state==='marking'||dog.state==='heel'||(dog.state==='tracking'&&!!dog.waitingForHandler));
    const creeping=dog.state==='pointing'&&(dog.creeping??false);
    this.field.creeping=creeping||(!flusher&&dog.state==='honoring'&&dog.gait!=='still'&&this.speed>.06);
    this.field.slam=slam;
    this.field.roading=dog.state==='tracking'&&dog.scentStage==='locating'&&this.speed<2.6;
    this.field.pointNear=this.nearness(dog);
    this.field.inCover=dog.state==='quartering'&&this.inCoverPatch();
    this.field.coverHeight=this.coverHeightAt(ctx,this.position.x,this.position.z)/size;
    // Model yaw is pi/2 minus the simulation heading, so intent relative to
    // the torso has the opposite sign. Wrap before clamping in the pose layer.
    this.field.intentYaw=Math.atan2(Math.sin(this.heading-intentHeading),Math.cos(this.heading-intentHeading));
    // A creep step walks out of the point pose; the dog sets up again after.
    const point=(dog.state==='pointing'&&!creeping)||(!flusher&&dog.state==='honoring'&&(dog.gait==='still'||this.speed<=.06));
    this.parting+=((point?2:.9)*size-this.parting)*(1-Math.exp(-Math.max(0,dt)*(point?3:6)));
    const retrieveId=dog.carryingBirdId??dog.reservedRetrieveId?.();
    const retrieve: GeneratedRetrievePose | undefined = dog.state === 'retrieving'
      ? { stage: dog.carryingBirdId !== null ? dog.gait === 'still' && dog.retrieveHoldTimeMs() > 0 ? 'deliver' : 'carry' : 'pickup',
          holdMs: dog.retrieveHoldTimeMs?.() ?? 0,
          speciesId: this.hunt.huntState?.().birds.find(bird=>bird.id===retrieveId)?.speciesId }
      : undefined;
    // Only settle into pickup once the simulation has reached the actual fall.
    const retrievePose = retrieve?.stage === 'pickup' && dog.gait !== 'still' ? undefined : retrieve;
    if(retrievePose?.stage==='pickup'&&retrieveId!=null&&(ctx.get<BirdsSystem>('birds').groundedTarget?.(retrieveId,this.pickupTarget)||practice?.target(retrieveId,this.pickupTarget)))
      retrievePose.target=this.pickupTarget.divideScalar(size);
    motion.update(this.position.x/size,this.position.z/size,Math.PI/2-this.heading,dt,dog.gait!=='still'&&this.speed>.06&&!point,point,retrievePose,this.field,this.speed/size);
    this.auditFrame++;
    // Running out to a fall, a dog has its eyes on the mark until it is near
    // enough to put its nose down; the pickup's own reach takes the head then.
    let focus=watching?this.attentionTarget:null;
    if(!focus&&dog.state==='retrieving'&&dog.carryingBirdId===null&&retrieveId!=null&&dog.gait!=='still'
      &&(ctx.get<BirdsSystem>('birds').groundedTarget?.(retrieveId,this.markTarget)||practice?.target(retrieveId,this.markTarget))
      &&Math.hypot(this.markTarget.x-this.position.x,this.markTarget.z-this.position.z)>MARK_RELEASE_M)focus=this.markTarget;
    // Presenting the bird, the dog checks the handler's face; after the take
    // it may cast away with one quiet glance back over its shoulder. Both are
    // head/neck presentation only, skipped once a new scent owns the tracking
    // dog or the brief settle is reduced-motion-disabled.
    const handler=ctx.camera?.position;
    const handlerFocus=handler&&(retrievePose?.stage==='deliver'
      ||(retrievePose===undefined&&dog.state==='quartering'&&motion.settlingAfterGive));
    let focusLimits: GeneratedAttentionLimits | undefined;
    const {character}=motion;
    if(!focus&&handlerFocus) {
      this.attentionTarget.copy(handler); this.attentionTarget.y-=.16; focus=this.attentionTarget;
    } else if(!focus&&handler&&!motion.reducedMotionEnabled&&dog.checkingIn) {
      // Quiet terrain check-ins are moving quartering visits, never a point,
      // objective or command. Glance at the actual handler within a
      // restrained forward-biased cone so a handler behind neither twists the
      // neck nor flips the head across the rear bearing. Presentation only.
      this.attentionTarget.copy(handler); this.attentionTarget.y-=.16; focus=this.attentionTarget;
      focusLimits=CHECK_IN_FOCUS;
    } else if(!focus&&handler&&character.lookBack) {
      // Standing, it looks to see where you are, or just looks at you.
      this.attentionTarget.copy(handler); this.attentionTarget.y-=.10; focus=this.attentionTarget; focusLimits=LOOK_BACK;
    }
    this.attention.update(motion.asset,this.sized(focus),dt,focusLimits);
    motion.hangEars();
    // The eyes go where the head goes, and get there first. A dog on point may
    // roll them back at its handler without moving anything else.
    if(!focus&&handler&&character.eyesBack)motion.look(this.sized(this.handlerEye.copy(handler)));else motion.look(this.sized(focus));
    this.previous.x=this.position.x;this.previous.z=this.position.z;this.placed=true;
  }
  private thrown?:THREE.Object3D[];
  /** 0 at the edge of its point, 1 with the bird right under its nose: only what its nose tells it. */
  private nearness(dog:ReturnType<Hunt3DSystem['dog']>):number{
    const id=dog.pointedBirdId??dog.workingBirdId??null,bird=id===null?undefined:this.hunt.huntState?.().birds.find(b=>b.id===id);
    if(!bird?.pos||!dog.pos)return 0;
    return 1-THREE.MathUtils.smoothstep(Math.hypot(bird.pos.x-dog.pos.x,bird.pos.y-dog.pos.y),POINT_RANGE*.55,POINT_RANGE*1.05);
  }
  /** What can be heard of it (dogSounds.ts): the shakes it has begun, how hard it shakes now, and how open-mouthed it breathes. */
  get life():{shakes:number;shaking:number;panting:number}|null{
    if(!this.motion)return null;
    const {character}=this.motion;this.heard.shakes=character.shakes;this.heard.shaking=character.shaking;this.heard.panting=character.tongue;return this.heard;
  }
  private heard={shakes:0,shaking:0,panting:0};
  /** Where it stands in the world. */
  get root():THREE.Vector3{if(!this.motion)return NOWHERE;const at=this.motion.asset.root.position;return this.frame?this.shown.copy(at).multiplyScalar(this.size):at;}
  /** Whether a word from the handler at this spot would reach a dog free to enjoy it. */
  canPraise(at:{x:number;z:number}):boolean{
    if(!this.motion||this.arrival)return false;
    const {state,gait}=this.hunt.dog(this.slot);
    return state!=='pointing'&&state!=='honoring'&&state!=='flushing'&&state!=='tracking'&&state!=='retrieving'&&(gait==='still'||this.speed<1.2)&&Math.hypot(at.x-this.position.x,at.z-this.position.z)<PRAISE_M;
  }
  praise():void{this.motion?.praise();}
  private shade():void{
    const {root,joints}=this.motion!.asset;
    if(root.visible){root.updateMatrixWorld(true);writeDogShade(this.slot,joints,root);}else clearDogShade(this.slot);
  }
  private updateArrival(frameDt: number): void {
    const motion = this.motion!, { pose, elapsed } = this.arrival!, asset = motion.asset;
    const walking = pose.locomotion === 'walk', airborne = pose.locomotion === 'hop';
    const contacts = walking ? asset.setLocomotion('trot', Math.max(0, elapsed - 1.02) * 3.1 % 1) : undefined;
    if (!walking) asset.setPose('stand');
    const { size } = this;
    asset.root.position.set(pose.x, pose.y, pose.z).divideScalar(size);
    asset.root.rotation.set(-pose.pitch, Math.PI / 2 - pose.heading, 0, 'YXZ');
    const joints = asset.joints;
    joints.body.position.y -= pose.bodyCompression * .12;
    joints.neck.rotation.x -= .075 * pose.excitement;
    joints.head.rotation.y += Math.sin(elapsed * 5) * .065 * pose.excitement;
    joints.tail.rotation.x = .16;
    joints.tail.rotation.y = Math.sin(elapsed * 19) * .25 * pose.excitement;
    joints['ear-left'].rotation.z += Math.sin(elapsed * 15 + .35) * .025 * pose.excitement;
    joints['ear-right'].rotation.z -= Math.sin(elapsed * 15 - .35) * .025 * pose.excitement;
    if (airborne) {
      const fold = Math.sin(Math.PI * THREE.MathUtils.clamp((elapsed - 1.52) / .64, 0, 1));
      for (const side of ['left', 'right']) {
        joints[`front-${side}`].rotation.x += .38 * fold;
        joints[`front-${side}-lower`].rotation.x -= 1.20 * fold;
        joints[`front-${side}-distal`].rotation.x += 1.15 * fold;
        joints[`front-${side}-paw`].rotation.x -= .33 * fold;
        joints[`hind-${side}`].rotation.x -= .28 * fold;
        joints[`hind-${side}-lower`].rotation.x += .72 * fold;
        joints[`hind-${side}-distal`].rotation.x -= .44 * fold;
      }
    } else {
      // During the box/ground beats, solve against the supplied platform,
      // never against terrain a metre underneath the transport box.
      asset.root.updateMatrixWorld(true);
      asset.paws.forEach((paw, i) => {
        paw.getWorldPosition(this.arrivalFeet[i]);
        this.arrivalFeet[i].y = pose.y / size + .023 + (contacts?.feet[i].lift ?? 0);
      });
      asset.solveWorldFeet(this.arrivalFeet, this.arrivalNormals);
    }
    motion.followThrough(frameDt);
    asset.root.updateMatrixWorld(true); asset.skeleton.update();
    this.position.x = pose.x; this.position.z = pose.z; this.heading = pose.heading;
    this.previous.x = pose.x; this.previous.z = pose.z; this.speed = 0;
    motion.feet.forEach((foot, i) => {
      asset.paws[i].getWorldPosition(foot.target);
      foot.locked = false; foot.initialized = false; foot.step = 0;
    });
    this.auditFrame++;
  }
  partingPoint(out:{x:number;z:number;r:number}){out.x=this.position.x;out.z=this.position.z;out.r=this.parting;}
  /** Standing cover that reports its crown height (Cattail's stands); else none. */
  private cover?:{launchHeightAt?(x:number,z:number):number}|null;
  private coverHeightAt(ctx:Ctx,x:number,z:number):number{
    if(this.cover===undefined){try{this.cover=ctx.get<Subsystem&{launchHeightAt?(x:number,z:number):number}>('grass');}catch{this.cover=null;}}
    return this.cover?.launchHeightAt?.(x,z)??0;
  }
  private inCoverPatch():boolean{
    const patches=this.hunt.coverPatches?.()??[];
    for(const p of patches)if(Math.abs(this.position.x-p.cx)<p.hx&&Math.abs(this.position.z-p.cz)<p.hz)return true;
    return false;
  }
  mouthWorld(out:THREE.Vector3){if(!this.motion)return false;out.copy(this.motion.mouthMotion.grip);this.motion.asset.joints.head.localToWorld(out);return true;}
  dispose(){
    this.stopComfort?.();this.stopComfort=undefined;
    this.uninstallReview?.();this.uninstallReview=undefined;
    const scope=window as unknown as AuditScope;
    if(scope.__generatedDogAudit===this.audit)delete scope.__generatedDogAudit;
    if(scope.__generatedDogAudits?.[this.id]===this.audit)delete scope.__generatedDogAudits[this.id];
    if(scope.__generatedDogAudits&&Object.keys(scope.__generatedDogAudits).length===0)delete scope.__generatedDogAudits;
    clearDogShade(this.slot);
    this.spray?.dispose();this.spray=undefined;this.thrown=undefined;
    this.motion?.dispose();this.motion=undefined;
    this.frame?.removeFromParent();this.frame=undefined;
    this.arrival=null;
  }
}
