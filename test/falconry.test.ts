import { describe, expect, it } from 'vitest';
import { GOSHAWK, GoshawkFlight, QuarryEvasion, clearHeading, rounding, selectSlipTarget, sweptSeparation, type FalconryEvent, type QuarryTarget } from '../src/game/falconry';
import { createThreeHuntSetup } from '../src/game/gameplayMode';
import { normalizeQuickConfig } from '../src/game/quick';
import { HuntSimulation } from '../src/game/huntSimulation';
import { Dog } from '../src/game/dog';
import { getArea } from '../src/game/areas';
import { getBreed } from '../src/game/breeds';
import { createHunt, endFieldSession, huntComplete } from '../src/game/state';
import { PROPERTY_PX_TO_M } from '../src/game/worldUnits';
import { mulberry32 } from '../src/game/math';

const fist={x:0,y:1.3,z:0},ground=()=>0;
function quarry(x=10,speed=12): QuarryTarget {return {id:1,x,y:1.5,z:0,vx:speed,vy:0,vz:0};}
function fly(hawk:GoshawkFlight,q:QuarryTarget,seconds=12){
  const events=[];
  for(let i=0;i<seconds*30;i++){
    q.x+=q.vx/30;q.y+=q.vy/30;q.z+=q.vz/30;
    events.push(...hawk.step(1/30,fist,[q],ground));
    if(hawk.phase==='on-quarry'||hawk.phase==='fist')break;
  }
  return events;
}
describe('goshawk flights',()=>{
  it('selects a visible forward slip and rejects hidden, behind or out-of-range quarry',()=>{
    const target=quarry();
    expect(selectSlipTarget(fist,{x:1,y:0,z:0},[target])).toBe(target);
    expect(selectSlipTarget(fist,{x:-1,y:0,z:0},[target])).toBeUndefined();
    expect(selectSlipTarget(fist,{x:1,y:0,z:0},[target],()=>false)).toBeUndefined();
    expect(selectSlipTarget(fist,{x:1,y:0,z:0},[quarry(70)])).toBeUndefined();
  });
  it('completes a geometric chase, binding, handler recovery and return without duplicate credit',()=>{
    const hawk=new GoshawkFlight(),q=quarry();
    expect(hawk.slip(fist,q)).toBe(true);
    expect(hawk.slip(fist,q)).toBe(false);
    const events=fly(hawk,q);
    expect(events.filter(e=>e.type==='bound')).toHaveLength(1);
    expect(hawk.phase).toBe('on-quarry');
    expect(hawk.recover(fist,true)).toBe(false);
    expect(hawk.recall()).toEqual([]);
    expect(hawk.phase).toBe('on-quarry');
    // Quarry disappears from the airborne target list after binding. Waiting,
    // moving the glove and pressing recall must never invoke the miss return.
    const boundPosition={...hawk.position};
    for(let i=0;i<900;i++) {
      expect(hawk.step(1/30,{x:i/10,y:2,z:10},[],ground)).toEqual([]);
      expect(hawk.recall()).toEqual([]);
      expect(hawk.phase).toBe('on-quarry');
      expect(hawk.position).toEqual(boundPosition);
    }
    const handler={...hawk.position,y:1.3};
    expect(hawk.recover(handler,false)).toBe(false);
    expect(hawk.recover({...handler,x:handler.x+1.5},true)).toBe(false);
    expect(hawk.recover(handler,true)).toBe(true);
    expect(hawk.phase).toBe('picking-up');expect(hawk.recovered).toBe(0);expect(hawk.canEnd).toBe(false);
    expect(hawk.recover(handler,true)).toBe(false);expect(hawk.recall()).toEqual([]);
    const pickupEvents=[];
    for(let i=0;i<300;i++) {
      pickupEvents.push(...hawk.step(1/30,handler,[],ground));
      expect(hawk.phase).not.toBe('returning');
    }
    expect(pickupEvents.map(e=>e.type)).toEqual(['recovered']);
    expect(hawk.phase).toBe('fist');expect(hawk.recovered).toBe(1);expect(hawk.catches).toBe(1);
    expect(hawk.slip(handler,{...q,x:handler.x+8})).toBe(true);
  });
  it('lets faster quarry escape and returns the hawk without a phantom catch',()=>{
    const hawk=new GoshawkFlight(),q=quarry(32,27);hawk.slip(fist,q);
    fly(hawk,q,13);
    for(let i=0;i<1200;i++)hawk.step(1/30,fist,[],ground);
    expect(hawk.phase).toBe('fist');expect(hawk.catches).toBe(0);expect(hawk.misses).toBe(1);
  });
  it('ends pursuit when quarry reaches cover and can recall without counting a catch or automatic re-slip',()=>{
    const hawk=new GoshawkFlight();hawk.slip(fist,quarry());
    expect(hawk.step(1/30,fist,[],ground)).toEqual([{type:'missed',why:'lost'}]);
    for(let i=0;i<300;i++)hawk.step(1/30,fist,[],ground);
    hawk.slip(fist,quarry());
    expect(hawk.recall()).toEqual([{type:'recalled'}]);expect(hawk.recall()).toEqual([]);
    for(let i=0;i<300;i++)hawk.step(1/30,fist,[quarry()],ground);
    expect(hawk.phase).toBe('fist');expect(hawk.flights).toBe(2);expect(hawk.catches).toBe(0);expect(hawk.recalls).toBe(1);
  });
  it('lands on a moving glove while the handler turns to watch its return',()=>{
    const hawk=new GoshawkFlight(),q=quarry(10,16);hawk.slip(fist,q);
    for(let i=0;i<30;i++){q.x+=q.vx/30;hawk.step(1/30,fist,[q],ground);}
    hawk.recall();
    for(let i=0;i<900&&hawk.phase!=='fist';i++){
      // Glove stays left and forward of the camera as the handler tracks.
      const angle=Math.atan2(hawk.position.z,hawk.position.x);
      const hand={x:Math.cos(angle)*.9+Math.sin(angle)*.45,y:1.1,z:Math.sin(angle)*.9-Math.cos(angle)*.45};
      hawk.step(1/30,hand,[],ground);
    }
    expect(hawk.phase).toBe('fist');expect(hawk.recalls).toBe(1);
  });
  it('provides a detached flight subject and optional guidance without changing recall authority',()=>{
    const hawk=new GoshawkFlight(()=>({x:0,y:2,z:50}));hawk.slip(fist,quarry());
    const subject=hawk.flightSubject();subject.position.x=999;
    expect(hawk.position.x).toBe(0);
    hawk.step(1/30,fist,[quarry()],ground);
    expect(hawk.heading).toBeGreaterThan(0);
    hawk.recall();for(let i=0;i<300;i++)hawk.step(1/30,fist,[],ground);
    expect(hawk.phase).toBe('fist');expect(hawk.catches).toBe(0);
  });
  it('carries a bound pair on, drops it, and drags it to a stop on open ground',()=>{
    const hawk=new GoshawkFlight(),q={...quarry(10,14),y:4};hawk.slip({...fist,y:3},q);
    const heights:number[]=[];let bound:{x:number;y:number;z:number}|null=null,landed=null,last=0;
    for(let i=0;i<30*8&&hawk.phase!=='on-quarry';i++){
      q.x+=q.vx/30;
      for(const e of hawk.step(1/30,fist,[q],ground)){if(e.type==='bound')bound=e.position;if(e.type==='landed')landed=e.position;}
      if(hawk.phase==='settling'){heights.push(hawk.position.y);if(last)expect(Math.abs(hawk.position.x-last)).toBeLessThan(GOSHAWK.speed/30);last=hawk.position.x;}
    }
    expect(bound).not.toBeNull();expect(landed).toEqual(hawk.position);
    // It travels on from the strike, comes down without a jump, and stops.
    expect(hawk.position.x-bound!.x).toBeGreaterThan(1);expect(hawk.position.x-bound!.x).toBeLessThan(15);
    for(let i=1;i<heights.length;i++)expect(Math.abs(heights[i]-heights[i-1])).toBeLessThan(.3);
    expect(hawk.position.y).toBeCloseTo(.22);
  });
  it('never leaves a bound pair where the handler cannot walk',()=>{
    const hawk=new GoshawkFlight(),q=quarry(10,14);hawk.slip(fist,q);
    for(let i=0;i<30*20&&hawk.phase!=='on-quarry';i++){q.x+=q.vx/30;hawk.step(1/30,fist,[q],ground,at=>({x:Math.min(at.x,14),z:at.z}));}
    expect(hawk.phase).toBe('on-quarry');expect(hawk.position.x).toBeLessThan(14.2);
  });
  it('rounds a barn and leaves a clear line alone',()=>{
    const barn=[{x:20,y:-3,radius:4},{x:20,y:0,radius:4},{x:20,y:3,radius:4}],solids=()=>barn;
    expect(clearHeading({x:0,z:0},Math.PI,solids)).toBe(Math.PI);
    expect(clearHeading({x:0,z:0},0,()=>[])).toBe(0);
    const bird={x:0,z:.5,vxW:18,vzW:0};
    for(let i=0;i<30*4;i++){
      // Its own line keeps pulling it straight on.
      bird.vxW=18;bird.vzW=0;rounding(bird,solids);
      expect(Math.hypot(bird.vxW,bird.vzW)).toBeCloseTo(18);
      bird.x+=bird.vxW/30;bird.z+=bird.vzW/30;
      for(const c of barn)expect(Math.hypot(bird.x-c.x,bird.z-c.y)).toBeGreaterThan(c.radius);
    }
    expect(bird.x).toBeGreaterThan(40);
  });
  /** A rooster lining out ahead of the fist, saving itself as it does in the field. */
  const chase=(seed:number,delay:number)=>{
    const hawk=new GoshawkFlight(),evasion=new QuarryEvasion(seed),body={x:8,y:1.4,z:0,vxW:0,vzW:0,airMs:0};
    const events:string[]=[];let turned=0;
    for(let i=0;i<30*16;i++){
      body.airMs+=1000/30;const speed=17*Math.min(1,body.airMs/1300);body.vxW=speed;body.vzW=0;
      if(hawk.phase==='launching'||hawk.phase==='chasing')evasion.step(body,hawk,1/30);
      turned=Math.max(turned,Math.abs(Math.atan2(body.vzW,body.vxW)));
      body.x+=body.vxW/30;body.z+=body.vzW/30;
      const q={id:1,x:body.x,y:body.y,z:body.z,vx:body.vxW,vy:0,vz:body.vzW};
      if(!hawk.flights&&body.airMs>=delay*1000)hawk.slip(fist,q);
      for(const e of hawk.step(1/30,fist,[q],ground))events.push(e.type);
      if(events.includes('bound')||events.includes('missed'))break;
    }
    return {hawk,evasion,events,turned};
  };
  it('rewards a prompt slip: the later the hawk goes, the fewer it catches',()=>{
    const share=(delay:number)=>{let n=0;for(let seed=1;seed<=80;seed++)n+=chase(seed*13,delay).hawk.catches;return n/80;};
    const quick=share(.3),usual=share(.9),late=share(2.4);
    expect(quick).toBeGreaterThan(.65);
    expect(usual).toBeGreaterThan(.35);expect(usual).toBeLessThan(quick);
    expect(late).toBeLessThan(usual-.2);
  });
  it('lets a pressed bird break across the hawk, which comes round for another pass',()=>{
    const flights=Array.from({length:40},(_,i)=>chase(i*13+5,.9));
    const passed=flights.filter(f=>f.events.includes('passed'));
    expect(passed.length).toBeGreaterThan(10);
    expect(passed.every(f=>f.evasion.breaks>0&&f.turned>.6)).toBe(true);
    expect(passed.some(f=>f.hawk.catches===1)).toBe(true);
    // The same bird flies the same way every time.
    expect(chase(44,.9).events).toEqual(chase(44,.9).events);
  });
  it('gives a bird still clawing up out of the cover no break to make',()=>{
    const evasion=new QuarryEvasion(3),body={x:1,y:1,z:0,vxW:6,vzW:0,airMs:500};
    evasion.step(body,{position:{x:0,y:1,z:0},velocity:{x:20,y:0,z:0}},1/30);
    expect(evasion.breaks).toBe(0);
    body.airMs=1500;evasion.step(body,{position:{x:0,y:1,z:0},velocity:{x:20,y:0,z:0}},1/30);
    expect(evasion.breaks).toBe(1);
  });
  it('spends its sprint and gives up a chase it has lost',()=>{
    const hawk=new GoshawkFlight(),q=quarry(30,20);hawk.slip(fist,q);
    expect(hawk.wind).toBe(1);let ended:FalconryEvent|undefined;
    for(let i=0;i<30*13&&!ended;i++){q.x+=20/30;ended=hawk.step(1/30,fist,[q],ground).find(e=>e.type==='missed');}
    expect(ended).toEqual({type:'missed',why:'winded'});expect(hawk.wind).toBeLessThan(.3);expect(hawk.elapsed).toBeLessThan(10);
  });
  it('uses swept interception for a fast crossing and does not intersect a nearby parallel pass',()=>{
    expect(sweptSeparation({x:-2,y:0,z:0},{x:2,y:0,z:0})).toBe(0);
    expect(sweptSeparation({x:-2,y:1,z:0},{x:2,y:1,z:0})).toBe(1);
  });
});

describe('falconry hunt integration',()=>{
  it('takes a down stay beside the bound hawk and holds it while the handler walks in or whistles',()=>{
    const area=getArea('pheasant-coverts');
    const dog=new Dog({x:200,y:200},{breed:getBreed('gsp'),level:10},mulberry32(3),area.world);
    const guard={x:200+6/PROPERTY_PX_TO_M,y:200};
    for(let i=0;i<300;i++)dog.update(33,[],{guardRaptor:guard,holdForRaptor:true,hunterPos:{x:100,y:100},recall:true});
    expect(dog.raptorDuty).toBe('guarding');expect(dog.gait).toBe('still');
    expect(Math.hypot(dog.pos.x-guard.x,dog.pos.y-guard.y)*PROPERTY_PX_TO_M).toBeLessThan(.5);
    const settled={...dog.pos};
    for(let i=0;i<100;i++)dog.update(33,[],{guardRaptor:guard,hunterPos:{x:400,y:400},recall:true});
    expect(dog.pos).toEqual(settled);expect(dog.carryingBirdId).toBeNull();
    dog.update(33,[],{hunterPos:{...dog.pos}});dog.castOff();
    expect(dog.raptorDuty).toBeNull();expect(dog.state).toBe('quartering');
  });

  it('flies on the ground it is sent to, behind one finished dog, and never turns a career URL into falconry',()=>{
    const data:Record<string,string>={};const storage={getItem:(k:string)=>data[k]??null,setItem:(k:string,v:string)=>{data[k]=v;}};
    const setup=createThreeHuntSetup('?play=quick&method=goshawk&area=chukar-ridge',mulberry32(7),storage);
    expect(setup.area.id).toBe('chukar-ridge');expect(setup.breed.id).toBe('gsp');expect(setup.level).toBe(10);expect(setup.brace).toBeNull();
    expect(setup.hunt.huntingMethod).toBe('goshawk');expect(data).toEqual({});
    expect(createThreeHuntSetup('?play=quick&method=goshawk&practice=slip&area=chukar-ridge',mulberry32(7),storage).area.id).toBe('pheasant-coverts');
    const career=createThreeHuntSetup('?play=career&area=quail-fields&method=goshawk',mulberry32(7),storage);
    expect(career.hunt.huntingMethod).not.toBe('goshawk');
    expect(normalizeQuickConfig({huntingMethod:'shotgun',areaId:'chukar-ridge',level:3}).areaId).toBe('chukar-ridge');
  });
  it('keeps held quarry out of dog retrieval, blocks ending, and awards only one handler recovery',()=>{
    const area=getArea('pheasant-coverts'),hunt=createHunt(area,mulberry32(2));hunt.huntingMethod='goshawk';
    const bird=hunt.birds[0];hunt.birds=[bird];
    const dog=new Dog({...bird.pos},{breed:getBreed('gsp'),level:10},mulberry32(3),area.world);
    const sim=new HuntSimulation({hunt,dogs:[dog],area,continuousEncounter:true,rng:mulberry32(4)});
    dog.state='pointing';dog.pointedBirdId=bird.id;sim.flushBird(bird.id,'proximity',0);
    expect(sim.bindQuarry(bird.id,bird.pos)).toBe(true);expect(sim.bindQuarry(bird.id,bird.pos)).toBe(false);
    expect(bird.state).toBe('held');expect(endFieldSession(hunt)).toBe(false);expect(huntComplete(hunt)).toBe(false);
    const handler={...dog.pos};
    for(let i=0;i<30;i++)sim.update(33,{hunterPos:handler,holdDogs:true,recall:true});
    expect(dog.state).toBe('heel');expect(dog.carryingBirdId).toBeNull();expect(bird.state).toBe('held');
    sim.finishRise();expect(hunt.dogWork[0].downedOverPoint).toBe(1);expect(hunt.dogWork[0].retrieves).toBe(0);
    expect(sim.recoverQuarry(bird.id)).toBe(true);expect(sim.recoverQuarry(bird.id)).toBe(false);
    expect(huntComplete(hunt)).toBe(true);expect(hunt.downed).toBe(1);
  });
});
