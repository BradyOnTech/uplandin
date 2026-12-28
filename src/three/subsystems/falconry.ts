import { isFalconryPractice } from '../../game/falconryPractice';
import { bindTouchActionControl } from '../touchActionControl';
import { nextHuntUrl } from '../../game/huntSeed';
import * as THREE from 'three';
import { playHawkWingbeat, playWhistle, unlockAudio } from '../../audio';
import { selectSlipTarget, type FalconryEvent, type FlightPoint } from '../../game/falconry';
import { beginOuting, hawkAbility, loadHawk, outingNotes, recordFlight, saveHawk, type HawkRecord } from '../../game/hawkSeason';
import { createFalconryGlove, createGoshawk, type HawkFlightPose } from '../assets/goshawk';
import type { Ctx, Subsystem } from '../engine';
import { exemptHeld } from '../fieldConditions';
import type { Hunt3DSystem } from './hunt3d';
import type { BirdsSystem } from './birds';
import type { TerrainSystem } from './terrain';
import type { PlayerSystem } from './player';
import type { LandscapeModel } from '../../game/landscape';
import { ObstacleIndex } from '../../game/obstacleIndex';
import { PROPERTY_PX_TO_M } from '../../game/worldUnits';
import { pheasantPonds } from './pheasantLandscape';
import { FlightCamera, type FlightViewSubject, type FlightViewWorld } from '../flightCamera';
import { onCameraComfortChange, reducedMotionActive } from '../cameraComfort';
import { viewCamera } from '../viewCamera';

/** The flight view's timing, seconds. */
const VIEW = {
  /** Away from the hunter's eyes with the hawk, and back to them close by. */
  out: .85, home: .55,
  /** Farther than this from the hunter the view cuts through dark instead. */
  cutBeyond: 14, cutDown: .16, cutUp: .28,
  /** How long it stays on the pair once they lie still, and on a miss. */
  onQuarry: 2.4, onMiss: 1.5,
} as const;
const AWAY = ['launching','chasing','returning'];
const turnBetween = (from: number, to: number) => Math.atan2(Math.sin(to-from),Math.cos(to-from));

export class FalconrySystem implements Subsystem {
  readonly id='falconry';
  private hunt!: Hunt3DSystem;
  private birds!: BirdsSystem;
  private terrain!: TerrainSystem;
  private hawk?: ReturnType<typeof createGoshawk>;
  private glove?: ReturnType<typeof createFalconryGlove>;
  private abort=new AbortController();
  private frozen=false;
  /** The hawk as this hunt found it, and the kind of bird it is out after.
   * Absent in practice and review, which never touch its record. */
  private hawkBefore?: HawkRecord;
  private counted=false;
  private flownAt: string|null=null;
  private intent: 'slip' | 'recover' | 'recall' | null=null;
  private time=0;
  private lastWingbeat=-1;
  private previousPhase='fist';
  private landingBlend=1;
  private landingFrom=new THREE.Vector3();
  private message='';
  private messageUntil=0;
  private panel?: HTMLElement;
  private status?: HTMLElement;
  private primary?: HTMLButtonElement;
  private recallButton?: HTMLButtonElement;
  private followButton?: HTMLButtonElement;
  private drills: HTMLButtonElement[]=[];
  private fist=new THREE.Vector3();
  private forward=new THREE.Vector3();
  private offset=new THREE.Vector3();
  private lastHandler=new THREE.Vector3();
  private movement=0;
  private pickupFrom=new THREE.Vector3();
  private hawkLayer=-1;
  private gloveLayer=-1;
  /** Hawk at the previous fixed tick, so it is drawn between two of them. */
  private previous=new THREE.Vector3();
  private previousHeading=0;
  /** The hawk is drawn easing onto its quarry, not jumping the last foot. */
  private readonly snap=new THREE.Vector3();
  private snapFor=1;
  /** From the smooth heightfield down to the ground as it is drawn, for a pair lying on it. */
  private rest=0;
  private drawn=new THREE.Vector3();
  private drawnHeading=0;
  private lastHeading=0;
  private quarry=new THREE.Vector3();
  private bank=0;
  private pitch=0;
  private strike=0;
  /** Seconds since the pair struck the ground. */
  private downFor=Infinity;
  // The view that goes with the hawk (flightCamera.ts). It follows only what
  // is drawn: the hunter's own camera still carries every rule of the hunt.
  private readonly flightCamera=new FlightCamera();
  private readonly viewer=new THREE.PerspectiveCamera(70,1,.05,9000);
  private wantView=false;
  /** 0 in the hunter's eyes, 1 with the hawk. */
  private viewBlend=0;
  /** A cut in progress: seconds into it, and whether the view has changed over. */
  private cut: { time: number; swapped: boolean }|null=null;
  private leaveIn=Infinity;
  private steady=false;
  private solids?: ObstacleIndex;
  private curtain?: HTMLElement;
  private world?: FlightViewWorld;

  constructor(private readonly landscape?: LandscapeModel) {}

  init(ctx:Ctx):void {
    this.hunt=ctx.get<Hunt3DSystem>('hunt3d');
    if(!this.hunt.falconry) return;
    this.birds=ctx.get<BirdsSystem>('birds');this.terrain=ctx.get<TerrainSystem>('terrain');
    this.frozen=new URLSearchParams(location.search).has('capture');
    if(!this.frozen&&!isFalconryPractice(location.search))this.hawkBefore=loadHawk();
    this.hawk=createGoshawk();this.glove=createFalconryGlove();
    exemptHeld(this.hawk.root);exemptHeld(this.glove.root);
    this.hawk.root.scale.setScalar(.78);
    ctx.scene.add(this.hawk.root,this.glove.root);
    document.body.classList.add('falconry-hunt');
    const signal=this.abort.signal;
    this.viewer.far=ctx.camera.far;this.viewer.near=ctx.camera.near;
    this.world=this.viewWorld(ctx);
    this.steady=reducedMotionActive();
    signal.addEventListener('abort',onCameraComfortChange(()=>{this.steady=reducedMotionActive();}),{once:true});
    if(!this.frozen) {
      this.createControls(ctx);
      const curtain=document.createElement('div');curtain.id='falconry-cut';curtain.setAttribute('aria-hidden','true');curtain.hidden=true;
      ctx.renderer.domElement.after(curtain);this.curtain=curtain;
    }
    ctx.events.addEventListener('pause',()=>{this.intent=null;},{signal});
    window.addEventListener('keydown',e=>{
      if(ctx.paused||this.frozen||e.repeat||e.ctrlKey||e.metaKey||e.altKey||
        (e.target as HTMLElement)?.closest?.('button,input,select,textarea,[contenteditable="true"]')) return;
      if(e.code==='KeyT' && isFalconryPractice(location.search)) {e.preventDefault();location.assign(nextHuntUrl(location.href));return;}
      if(e.code==='Space') {e.preventDefault();this.intent='slip';}
      if(e.code==='KeyR') {e.preventDefault();this.intent='recall';}
      if(e.code==='KeyE') {e.preventDefault();this.intent='recover';}
      if(e.code==='KeyF') {e.preventDefault();this.toggleView();}
    },{signal});
  }

  private createControls(ctx:Ctx):void {
    const panel=document.createElement('section');panel.id='falconry-controls';panel.setAttribute('aria-label','Goshawk controls');
    this.status=document.createElement('div');this.status.id='falconry-status';this.status.setAttribute('aria-live','polite');
    const actions=document.createElement('div');actions.className='falconry-actions';
    const button=(label:string,action:()=>void)=>{
      const b=document.createElement('button');b.type='button';this.buttonLabel(b,label);
      bindTouchActionControl(b,{signal:this.abort.signal,events:ctx.events,enabled:()=>!ctx.paused&&!b.disabled,
        activate:()=>{action();ctx.renderer.domElement.focus();}});
      actions.append(b);return b;
    };
    this.primary=button('Slip · Space',()=>{this.intent=this.hunt.falconry!.phase==='on-quarry'?'recover':'slip';});
    this.recallButton=button('Recall hawk · R',()=>{this.intent='recall';});
    this.followButton=button('Follow hawk · F',()=>this.toggleView());
    if(isFalconryPractice(location.search)) {
      this.drills=[button('New drill · T',()=>location.assign(nextHuntUrl(location.href))),button('Repeat setup',()=>location.reload())];
    }
    panel.append(this.status,actions);document.body.append(panel);this.panel=panel;
  }

  private buttonLabel(button:HTMLButtonElement,label:string):void {
    if(button.dataset.label===label)return;
    button.dataset.label=label;
    const [text,key]=label.split(' · '),caption=document.createElement('span');caption.textContent=text;
    button.replaceChildren(caption);
    if(key){const shortcut=document.createElement('kbd');shortcut.textContent=key;button.append(shortcut);}
  }

  private fistPosition(ctx:Ctx):THREE.Vector3 {
    // Held to the left on a wide screen; on an upright phone, further in and
    // further out, so the hawk stands inside the narrower view.
    const upright=1-THREE.MathUtils.smoothstep(ctx.camera.aspect,.5,1.2);
    this.offset.set(-.43+upright*.27,-.48-upright*.02,-.88-upright*.30);
    return this.fist.copy(this.offset).applyQuaternion(ctx.camera.quaternion).add(ctx.camera.position);
  }
  private say(message:string):void {this.message=message;this.messageUntil=this.time+3;}
  private visible(from:FlightPoint,to:FlightPoint):boolean {
    const length=Math.hypot(to.x-from.x,to.z-from.z),steps=Math.max(1,Math.ceil(length));
    for(let i=1;i<steps;i++){const t=i/steps,x=from.x+(to.x-from.x)*t,z=from.z+(to.z-from.z)*t;
      if(this.terrain.heightAt(x,z)>from.y+(to.y-from.y)*t-.1)return false;}
    return true;
  }

  /* ---------------------------- the flight view --------------------------- */

  /** What the view keeps clear of: the ground or the water over it, standing
   * cover, and every trunk, post and building the hunter cannot walk through. */
  private viewWorld(ctx:Ctx):FlightViewWorld {
    const land=this.landscape,ponds=land?.area.id==='pheasant-coverts'?pheasantPonds(land):[],at={x:0,y:0};
    return {
      ground:(x,z)=>{
        let height=this.terrain.heightAt(x,z);
        if(land&&ponds.length) {
          land.worldToProperty(x,z,at);
          for(const pond of ponds)if(Math.hypot((at.x-pond.x)*PROPERTY_PX_TO_M/pond.rx,(at.y-pond.y)*PROPERTY_PX_TO_M/pond.ry)<1.1)height=Math.max(height,pond.waterY);
        }
        return height;
      },
      clearance:(x,z)=>{
        let cover=0;
        for(const patch of this.hunt.coverPatches()) {
          const out=Math.max(Math.abs(x-patch.cx)-patch.hx,Math.abs(z-patch.cz)-patch.hz);
          cover=Math.max(cover,1-THREE.MathUtils.smoothstep(out,0,2.5));
        }
        return .7+1.4*cover;
      },
      solids:(x,z,reach)=>{
        if(!this.solids) {
          const circles:{x:number;y:number;radius:number}[]=[];
          for(const id of ['flora','landmarks']) {
            let provider:Subsystem&{collisionCircles?:()=>readonly {x:number;z:number;radius:number}[]};
            try{provider=ctx.get(id);}catch{continue;}
            for(const c of provider.collisionCircles?.()??[])if(c.radius>=.16)circles.push({x:c.x,y:c.z,radius:c.radius});
          }
          this.solids=new ObstacleIndex(circles);
        }
        return this.solids.nearby(x,z,reach);
      },
    };
  }
  /** F: go with the hawk while it is away, or come back to the hunter's eyes. */
  private toggleView():void {
    if(this.hunt.falconry?.phase==='fist'||this.hunt.falconry?.phase==='picking-up')return;
    this.wantView=!this.wantView;this.leaveIn=Infinity;
  }
  /** Is the frame drawn from the hawk's side of the field? */
  private get detached():boolean {return this.viewBlend>0;}

  private updateView(ctx:Ctx,dt:number):void {
    const hawk=this.hunt.falconry!;
    if(this.wantView&&this.leaveIn<Infinity) {this.leaveIn-=dt;if(this.leaveIn<=0){this.wantView=false;this.leaveIn=Infinity;}}
    if(hawk.phase==='fist'||hawk.phase==='picking-up')this.wantView=false;
    const target=this.wantView?1:0;
    if(this.detached||this.wantView) {
      const quarry=hawk.targetId!==null&&this.birds.presentedAt(hawk.targetId,this.quarry)?this.quarry:null;
      const subject:FlightViewSubject={x:this.drawn.x,y:this.drawn.y,z:this.drawn.z,heading:this.drawnHeading,quarry,
        bound:['settling','on-quarry','picking-up'].includes(hawk.phase)};
      if(!this.detached)this.flightCamera.reset();
      this.flightCamera.step(subject,this.world!,dt,this.steady,ctx.camera.aspect);
    }
    if(this.viewBlend!==target&&!this.cut) {
      // Near the hunter the view swings out or home; far off, or with motion
      // reduced, it changes over behind a moment of dark.
      if(this.steady||this.flightCamera.position.distanceTo(ctx.camera.position)>VIEW.cutBeyond&&(this.viewBlend===0||this.viewBlend===1))this.cut={time:0,swapped:false};
      else this.viewBlend=THREE.MathUtils.clamp(this.viewBlend+(target?dt/VIEW.out:-dt/VIEW.home),0,1);
    }
    let dark=0;
    if(this.cut) {
      this.cut.time+=dt;
      if(!this.cut.swapped&&this.cut.time>=VIEW.cutDown){this.cut.swapped=true;this.viewBlend=target;}
      const t=this.cut.time;
      dark=t<VIEW.cutDown?t/VIEW.cutDown:Math.max(0,1-(t-VIEW.cutDown)/VIEW.cutUp);
      if(t>=VIEW.cutDown+VIEW.cutUp)this.cut=null;
    }
    if(this.curtain){this.curtain.hidden=dark<=0;this.curtain.style.opacity=dark.toFixed(3);}
    if(this.detached) {
      const k=this.viewBlend*this.viewBlend*(3-2*this.viewBlend),eye=ctx.camera;
      this.viewer.position.lerpVectors(eye.position,this.flightCamera.position,k);
      this.viewer.quaternion.slerpQuaternions(eye.quaternion,this.flightCamera.quaternion,k);
      this.viewer.fov=THREE.MathUtils.lerp(eye.fov,this.flightCamera.fov,k);this.viewer.aspect=eye.aspect;
      this.viewer.updateProjectionMatrix();this.viewer.updateMatrixWorld();
      ctx.view=this.viewer;
    } else ctx.view=null;
    document.body.classList.toggle('falconry-flight-view',this.detached);
  }

  /** Read afresh and written after every flight, so a closed tab loses nothing
   * and a hunt in another tab is not written over. */
  private keep(change:(record:HawkRecord)=>HawkRecord):void {if(this.hawkBefore)saveHawk(change(loadHawk()));}
  private flightOver(caught:boolean):void {
    const species=this.flownAt;this.flownAt=null;
    if(species)this.keep(record=>recordFlight(record,species,caught));
  }
  /** What the hunt did for the hawk, for the field notes. */
  resultNotes():string[] {return this.hawkBefore&&this.counted?outingNotes(this.hawkBefore,loadHawk()):[];}

  private events(events:FalconryEvent[]):void {
    for(const event of events){
      if(event.type==='bound') {
        this.flightOver(true);
        this.birds.hawkStrike(event.birdId);
        this.hunt.bindQuarryWorld(event.birdId,event.position.x,event.position.z);
        this.say('Bound. The dog is going to the hawk.');
      } else if(event.type==='recovered') {
        this.hunt.recoverQuarry(event.birdId);this.say('Quarry recovered. Whistle the dog on.');
      } else if(event.type==='landed') {
        this.hunt.settleQuarryWorld(event.birdId,event.position.x,event.position.z);this.leaveIn=VIEW.onQuarry;
      } else if(event.type==='missed') {this.flightOver(false);this.leaveIn=VIEW.onMiss;this.say(event.why==='winded'?'Outflown. The hawk is coming back.':'It made cover. The hawk is coming back.');}
      else if(event.type==='passed')this.say('It broke away. The hawk is coming round.');
      else if(event.type==='recalled') { this.flownAt=null;playWhistle();this.leaveIn=VIEW.onMiss;this.say('Recalled. The hawk is coming back.'); }
      else this.say('Back on the fist. Whistle the dog on.');
    }
  }
  fixedUpdate(ctx:Ctx,dtMs:number):void {if(!this.frozen)this.step(ctx,dtMs);}
  /** Deterministic diagnostic stepping uses the same pursuit and input seam. */
  step(ctx:Ctx,dtMs:number):void {
    const hawk=this.hunt.falconry;if(!hawk)return;
    const dt=dtMs/1000;this.time+=dt;
    const fist=this.fistPosition(ctx),targets=this.birds.quarryTargets();
    if(this.intent==='slip') {
      ctx.camera.getWorldDirection(this.forward);
      const target=selectSlipTarget(fist,this.forward,targets,q=>this.visible(fist,q));
      const species=target&&this.hunt.huntState().birds.find(bird=>bird.id===target.id)?.speciesId;
      if(species&&this.hawkBefore&&hawk.phase==='fist')hawk.ability=hawkAbility(loadHawk(),species);
      if(target&&hawk.slip(fist,target)) {
        this.flownAt=species??null;
        if(!this.counted){this.counted=true;this.keep(beginOuting);}
        unlockAudio();this.say('Away.');
        // Reduced motion never starts the moving view by itself; F still does.
        this.leaveIn=Infinity;this.wantView=!this.steady;
      }
      else this.say(hawk.phase!=='fist'?'Your hawk is already away.':hawk.readyIn>0?'Let the hawk settle on the fist.':'Face a rising bird within 60 yards.');
    } else if(this.intent==='recall') {
      this.events(hawk.recall());
      if(['settling','on-quarry','picking-up'].includes(hawk.phase))this.say('The hawk stays with its quarry. Walk in.');
    }
    else if(this.intent==='recover') {
      const dog=this.hunt.dog(),dogWorld=this.hunt.dogWorld({x:0,z:0});
      const dogSettled=dog.raptorDuty==='guarding'&&Math.hypot(dogWorld.x-hawk.position.x,dogWorld.z-hawk.position.z)<3.5;
      hawk.recover(ctx.camera.position,dogSettled);
      if(hawk.phase==='picking-up') {this.pickupFrom.copy(this.drawn);this.wantView=false;this.say('Offer the glove.');}
      else this.say(hawk.phase!=='on-quarry'?'Wait until the hawk settles.':!dogSettled?'Let the dog settle beside the hawk.':'Come within arm’s reach, then pick up.');
    }
    this.intent=null;
    this.previous.copy(hawk.position);this.previousHeading=hawk.heading;
    const airborne=!hawk.grounded,chasing=hawk.phase==='chasing',on={...hawk.velocity};
    this.events(hawk.step(dt,fist,targets,(x,z)=>this.terrain.heightAt(x,z),at=>this.hunt.hawkGround(at.x,at.z),this.world!.solids));
    const down=hawk.grounded&&airborne;
    if(chasing&&hawk.phase==='settling') {
      this.snap.set(on.x,on.y,on.z).multiplyScalar(dt).add(this.previous).sub(hawk.position as THREE.Vector3);
      this.previous.sub(this.snap);this.snapFor=0;
    }
    const beat=Math.floor(this.time*3.5);
    if(!this.frozen && ['launching','chasing','returning'].includes(hawk.phase) && beat!==this.lastWingbeat) {
      const ear=viewCamera(ctx).position,d=Math.hypot(hawk.position.x-ear.x,hawk.position.y-ear.y,hawk.position.z-ear.z);
      playHawkWingbeat(.1/(1+d*d*.015)); this.lastWingbeat=beat;
    }
    if(hawk.targetId!==null&&(hawk.phase==='settling'||hawk.phase==='on-quarry')) this.birds.holdQuarry(hawk.targetId,hawk.position.x,hawk.position.y-.12+this.rest,hawk.position.z);
    if(down&&hawk.targetId!==null){this.downFor=0;this.birds.hawkLanding(hawk.targetId);}
  }
  /** Where the hawk is drawn this frame, and how it is flying there. */
  private drawHawk(ctx:Ctx,dt:number):void {
    const hawk=this.hunt.falconry!,alpha=this.frozen?1:THREE.MathUtils.clamp(ctx.fixedAlpha??1,0,1);
    this.drawn.lerpVectors(this.previous,this.drawn.copy(hawk.position),alpha);
    this.drawnHeading=this.previousHeading+turnBetween(this.previousHeading,hawk.heading)*alpha;
    if(this.snapFor<1){this.drawn.addScaledVector(this.snap,(1-this.snapFor)**2);this.snapFor=Math.min(1,this.snapFor+dt*4);}
    const lying=hawk.grounded||hawk.phase==='picking-up'?this.birds.drawnGround(hawk.position.x,hawk.position.z)-this.terrain.heightAt(hawk.position.x,hawk.position.z)-.04:0;
    this.rest+=(lying-this.rest)*(1-Math.exp(-dt*12));this.drawn.y+=this.rest;
    this.downFor+=dt;
    if(dt<=0)return;
    const flying=AWAY.includes(hawk.phase),v=hawk.velocity;
    const turn=flying?turnBetween(this.lastHeading,this.drawnHeading)/dt:0;this.lastHeading=this.drawnHeading;
    const k=1-Math.exp(-dt*6);
    this.bank+=(THREE.MathUtils.clamp(turn*.42,-1.05,1.05)-this.bank)*k;
    this.pitch+=((flying||hawk.phase==='settling'&&!hawk.grounded?Math.atan2(v.y,Math.max(3,Math.hypot(v.x,v.z)))*.8:0)-this.pitch)*k;
    let reach=0;
    if(hawk.phase==='chasing'&&hawk.targetId!==null&&this.birds.presentedAt(hawk.targetId,this.quarry))
      reach=1-THREE.MathUtils.smoothstep(this.quarry.distanceTo(this.drawn),1.2,5.5);
    else if(hawk.phase==='settling')reach=1;
    this.strike+=(reach-this.strike)*(1-Math.exp(-dt*12));
  }
  update(ctx:Ctx,dt:number):void {
    const hawk=this.hunt.falconry;if(!hawk||!this.hawk||!this.glove)return;
    this.drawHawk(ctx,dt);
    // The hunter's head turns with the hawk, so his eyes are on it when the
    // view comes home, and walking on takes him toward it.
    if(this.wantView&&dt>0)ctx.get<PlayerSystem>('player').watchWorld(ctx,this.drawn,dt);
    const fist=this.fistPosition(ctx);
    const speed=this.lastHandler.lengthSq()===0?0:this.lastHandler.distanceTo(ctx.camera.position)/Math.max(.001,dt);
    this.movement=THREE.MathUtils.damp(this.movement,Math.min(1,speed/2.2),7,dt);this.lastHandler.copy(ctx.camera.position);
    this.glove.root.position.copy(fist);this.glove.root.quaternion.copy(ctx.camera.quaternion);
    this.glove.root.rotateY(-.35);
    const flying=AWAY.includes(hawk.phase);
    if(hawk.phase==='fist'&&this.previousPhase!=='fist'&&this.previousPhase!=='picking-up') {this.landingFrom.copy(this.hawk.root.position);this.landingBlend=0;}
    this.landingBlend=Math.min(1,this.landingBlend+dt*4);
    this.hawk.root.position.copy(hawk.phase==='fist'?fist:this.drawn);
    if(hawk.phase==='fist'&&this.landingBlend<1)this.hawk.root.position.lerpVectors(this.landingFrom,fist,this.landingBlend*this.landingBlend*(3-2*this.landingBlend));
    this.previousPhase=hawk.phase;
    if(hawk.phase==='fist'){this.hawk.root.rotation.set(0,ctx.camera.rotation.y+Math.PI,0,'YXZ');}
    else this.hawk.root.rotation.set(-this.pitch,Math.PI/2-this.drawnHeading,this.bank,'YXZ');
    if(hawk.phase==='picking-up') {
      const progress=hawk.pickupProgress;
      const reach=THREE.MathUtils.smoothstep(progress,0,.38);
      const lift=THREE.MathUtils.smoothstep(progress,.38,1);
      this.glove.root.position.lerpVectors(fist,this.pickupFrom,reach*(1-lift));
      this.hawk.root.position.lerpVectors(this.pickupFrom,fist,lift);
      const turn=THREE.MathUtils.smoothstep(progress,.18,.85);
      const from=Math.PI/2-hawk.heading,to=ctx.camera.rotation.y+Math.PI;
      this.hawk.root.rotation.set(0,from+turnBetween(from,to)*turn,0);
      this.landingBlend=1;
    }
    this.hawk.pose(this.time,flying||hawk.phase==='settling'&&!hawk.grounded,hawk.grounded,hawk.phase==='fist'?this.movement:0,dt,this.flightPose(fist));
    this.updateView(ctx,dt);
    // A photograph is taken by someone else: no bodiless fist in the air.
    this.glove.root.visible=!ctx.photo;this.hawk.root.visible=!(ctx.photo&&hawk.phase==='fist');
    // Out with the hawk, the empty glove drops from the hunter's view.
    if(this.detached&&hawk.phase!=='picking-up')this.glove.root.position.addScaledVector(this.forward.set(0,-1,0).applyQuaternion(ctx.camera.quaternion),this.viewBlend*2.2);
    // Only the held view model ignores nearby reeds. Pursuit, quarry and the
    // ground pickup remain in the world and retain normal cover occlusion.
    const hawkLayer=hawk.phase==='fist'&&this.landingBlend===1?1:0;
    const gloveLayer=hawk.phase==='picking-up'?0:1;
    if(hawkLayer!==this.hawkLayer){this.hawk.root.traverse(o=>o.layers.set(hawkLayer));this.hawkLayer=hawkLayer;}
    if(gloveLayer!==this.gloveLayer){this.glove.root.traverse(o=>o.layers.set(gloveLayer));this.gloveLayer=gloveLayer;}
    if(this.frozen)return;
    const range=Math.round(Math.hypot(ctx.camera.position.x-hawk.position.x,ctx.camera.position.z-hawk.position.z)/.9144);
    const heeled=this.hunt.dog().state==='heel';
    const descriptions={
      fist:heeled?'Hawk on fist. Whistle the dog on.':'Walk in on the point. Slip at the flush.',
      launching:'Away.',
      chasing:hawk.wind<.35?'Tiring.':hawk.passes?'Coming round again.':'In pursuit.',
      settling:'Bound.',
      'on-quarry':`Hawk on quarry · ${range} yd`,
      'picking-up':'Picking up.',
      returning:`Returning · ${range} yd`,
    };
    const text=this.time<this.messageUntil?this.message:descriptions[hawk.phase];
    if(this.status&&this.status.textContent!==text)this.status.textContent=text;
    // Only what can be done now is offered; nothing sits greyed out.
    const show=(button:HTMLButtonElement|undefined,on:boolean)=>{if(button&&button.hidden===on){button.hidden=!on;button.disabled=!on;}};
    if(this.primary)this.buttonLabel(this.primary,hawk.phase==='on-quarry'?'Pick up · E':'Slip · Space');
    show(this.primary,hawk.phase==='fist'||hawk.phase==='on-quarry'&&!this.wantView&&range<=4);
    show(this.recallButton,hawk.phase==='launching'||hawk.phase==='chasing');
    if(this.followButton)this.buttonLabel(this.followButton,this.wantView?'Hunter’s view · F':'Follow hawk · F');
    show(this.followButton,hawk.phase!=='fist'&&hawk.phase!=='picking-up');
    for(const drill of this.drills)show(drill,hawk.phase==='fist');
  }
  /** How hard it is working, and what its feet are doing. */
  private flightPose(fist:THREE.Vector3):HawkFlightPose {
    const hawk=this.hunt.falconry!,climbing=THREE.MathUtils.clamp(this.pitch*2.2,0,.5);
    const home=hawk.phase==='returning',near=home?1-THREE.MathUtils.smoothstep(this.drawn.distanceTo(fist),1.2,6):0;
    // A few hard strokes and a short flat glide, as an accipiter flies; it
    // rows without a break off the fist and in the last yards of a chase.
    const glide=THREE.MathUtils.smoothstep(Math.sin(this.time*(home?2.1:2.9))+(home?.35:-.25),.1,.45);
    let effort=hawk.phase==='launching'?1:home?.55:.86;
    if(hawk.phase!=='launching'&&this.strike<.2)effort*=1-glide*.94;
    return {effort:Math.min(1,Math.max(effort,climbing,near)),strike:this.strike*(hawk.phase==='chasing'||hawk.phase==='settling'?1:0),flare:near,
      turn:Math.min(1,Math.abs(this.bank)),struggle:hawk.grounded?Math.exp(-this.downFor*1.1):0,steady:this.steady};
  }
  renderOverlay(ctx:Ctx):void {
    if(!this.hawk||!this.glove||(this.hawkLayer!==1&&this.gloveLayer!==1)||this.viewBlend>.6)return;
    const {renderer,scene,camera}=ctx;
    const mask=camera.layers.mask,autoClear=renderer.autoClear,background=scene.background;
    const shadowUpdate=renderer.shadowMap.autoUpdate;
    const lights: Array<[THREE.Object3D,number]>=[];
    scene.traverse(o=>{if((o as THREE.Light).isLight){lights.push([o,o.layers.mask]);o.layers.enable(1);}});
    try {
      camera.layers.set(1);renderer.autoClear=false;scene.background=null;
      // Reuse the world's lighting and shadow maps; the overlay must not
      // replace those maps with a view-model-only shadow pass.
      renderer.shadowMap.autoUpdate=false;
      renderer.clearDepth();renderer.render(scene,camera);
    } finally {
      camera.layers.mask=mask;renderer.autoClear=autoClear;scene.background=background;
      renderer.shadowMap.autoUpdate=shadowUpdate;
      for(const [light,lightMask] of lights)light.layers.mask=lightMask;
    }
  }
  /** The hawk is first drawn in the world, and not in the hand, at the slip. */
  firstUsePrewarmTargets():THREE.Object3D[] {
    const targets:THREE.Object3D[]=[];
    this.hawk?.root.traverse(o=>{if(o instanceof THREE.Mesh)targets.push(o);});
    return targets;
  }
  dispose(ctx:Ctx):void {this.abort.abort();this.panel?.remove();this.curtain?.remove();ctx.view=null;if(this.hawk){ctx.scene.remove(this.hawk.root);this.hawk.dispose();}if(this.glove){ctx.scene.remove(this.glove.root);this.glove.dispose();}document.body.classList.remove('falconry-hunt','falconry-flight-view');}
}
