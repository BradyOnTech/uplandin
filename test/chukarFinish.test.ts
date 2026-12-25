import * as THREE from 'three';
import { describe,expect,it } from 'vitest';
import { getArea } from '../src/game/areas';
import { chukarGrassGeometry,chukarSageGeometry,sageSprigGeometry } from '../src/three/assets/chukarPlants';
import { chukarPlantGroupAt,chukarTrackSectionAt } from '../src/three/subsystems/chukarSurface';

describe('Chukar rooted vegetation finish',()=>{
  it.each([false,true])('retains a visible curved basal body in the %s grass tier',lite=>{
    const geometry=chukarGrassGeometry(lite),p=geometry.getAttribute('position');
    const basal:number[]=[];
    for(let i=0;i<p.count;i++){
      expect(p.getY(i)).toBeGreaterThanOrEqual(0);
      if(p.getY(i)<.12)basal.push(Math.hypot(p.getX(i),p.getZ(i)));
    }
    // Low foliage reaches beyond the woody core and returns to the floor.
    expect(basal.filter(radius=>radius>.35).length).toBeGreaterThan(6);
    expect(Math.max(...basal)).toBeGreaterThan(.55);
    expect(p.count/3).toBeLessThanOrEqual(lite?72:196);
    geometry.dispose();
  });

  it.each([false,true])('keeps the %s sage canopy volumetric within its previous budget',lite=>{
    const geometry=chukarSageGeometry(lite),p=geometry.getAttribute('position'),n=geometry.getAttribute('normal');
    let shoulderVertices=0,rootVertices=0;
    for(let i=0;i<p.count;i++){
      expect(Number.isFinite(p.getY(i))).toBe(true);
      expect(p.getY(i)).toBeGreaterThanOrEqual(0);
      if(p.getY(i)<.04)rootVertices++;
      if(p.getY(i)>.3&&Math.abs(n.getY(i))<.65)shoulderVertices++;
    }
    expect(rootVertices).toBeGreaterThan(8);
    expect(shoulderVertices).toBeGreaterThan(p.count*.18);
    expect(p.count/3).toBeLessThanOrEqual(lite?110:470);
    geometry.computeBoundingBox();const size=geometry.boundingBox!.getSize(new THREE.Vector3());
    expect(size.y).toBeGreaterThan(.8);expect(size.x).toBeGreaterThan(.95);
    geometry.dispose();
  });
});

describe('Chukar sage beside the hunter',()=>{
  it.each([false,true])('grows %s sprigs out of the bush they cover, without making it a bigger one',lite=>{
    const bush=chukarSageGeometry(lite),sprigs=sageSprigGeometry(lite);
    bush.computeBoundingBox();sprigs.computeBoundingBox();
    const was=bush.boundingBox!.getSize(new THREE.Vector3()),now=sprigs.boundingBox!;
    // The bush the shot, the dog and the hunter meet stays the size it was: leaves reach a hand past it.
    expect(now.min.y).toBeGreaterThanOrEqual(0);
    expect(now.max.x-now.min.x).toBeLessThan(was.x+.3);expect(now.max.z-now.min.z).toBeLessThan(was.z+.3);
    expect(now.max.y).toBeLessThan(1.25);
    const p=sprigs.getAttribute('position'),root=sprigs.getAttribute('sprayRoot');
    expect(root.count).toBe(p.count);
    for(let i=0;i<p.count;i++){
      expect(Number.isFinite(p.getX(i)+p.getY(i)+p.getZ(i))).toBe(true);
      expect(Math.hypot(p.getX(i)-root.getX(i),p.getY(i)-root.getY(i),p.getZ(i)-root.getZ(i))).toBeLessThan(.55);
    }
    expect(p.count/3).toBeLessThanOrEqual(lite?1500:3200);
    bush.dispose();sprigs.dispose();
  });

  it.each([false,true])('draws in only the leaves of the %s bush, never its wood',lite=>{
    const bush=chukarSageGeometry(lite),p=bush.getAttribute('position'),at=bush.getAttribute('massAt');
    expect(at.count).toBe(p.count);let still=0,moved=0;
    for(let i=0;i<p.count;i++){
      const d=Math.hypot(p.getX(i)-at.getX(i),p.getY(i)-at.getY(i),p.getZ(i)-at.getZ(i));
      if(d<1e-6)still++;else moved++;
      expect(d).toBeLessThan(.6);if(p.getY(i)<.08)expect(d).toBeLessThan(1e-6);
    }
    expect(still).toBeGreaterThan(8);expect(moved).toBeGreaterThan(still);bush.dispose();
  });
});

describe('Chukar shared surface rhythm',()=>{
  it('keeps irregular tread edges inside the existing walking clearance along every route',()=>{
    const area=getArea('chukar-ridge'),out={left:0,right:0,center:0,wear:0};
    let narrow=Infinity,wide=0;
    for(const trail of area.trails)for(let i=1;i<trail.points.length;i++){
      const a=trail.points[i-1],b=trail.points[i],length=Math.hypot(b.x-a.x,b.y-a.y);
      for(let d=0;d<=length;d+=1){
        const t=d/length,x=a.x+(b.x-a.x)*t,y=a.y+(b.y-a.y)*t;
        chukarTrackSectionAt(x,y,out);
        expect(Math.abs(out.center)+Math.max(out.left,out.right)).toBeLessThan(.90);
        expect(out.wear).toBeGreaterThan(.25);expect(out.wear).toBeLessThan(.60);
        narrow=Math.min(narrow,out.left+out.right);wide=Math.max(wide,out.left+out.right);
        const before=out.center;chukarTrackSectionAt(x+.001,y,out);
        expect(Math.abs(out.center-before)).toBeLessThan(.001);
        const tone=chukarPlantGroupAt(x,y);
        expect(tone).toBeGreaterThanOrEqual(0);expect(tone).toBeLessThanOrEqual(1);
        expect(Math.abs(tone-chukarPlantGroupAt(x+.1,y))).toBeLessThan(.01);
      }
    }
    expect(wide-narrow).toBeGreaterThan(.2);
  });
});
