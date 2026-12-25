import * as THREE from 'three';
import { mulberry32 } from '../../game/math';

type Point = [number, number, number];

/** Opaque painted geometry: fine silhouettes without alpha-card overdraw. */
class PlantSurface {
  private positions: number[] = [];
  private colors: number[] = [];
  triangle(a: Point, b: Point, c: Point, shade: number, tint:Point=[1,1,.98]): void {
    for (const p of [a,b,c]) { this.positions.push(...p); this.colors.push(shade*tint[0],shade*tint[1],shade*tint[2]); }
  }
  ribbon(a: Point, b: Point, width: number, angle: number, shade: number,tint:Point=[1,1,.98]): void {
    const dx=Math.cos(angle)*width,dz=-Math.sin(angle)*width;
    const l:Point=[a[0]-dx,a[1],a[2]-dz],r:Point=[a[0]+dx,a[1],a[2]+dz];
    const tl:Point=[b[0]-dx*.6,b[1],b[2]-dz*.6],tr:Point=[b[0]+dx*.6,b[1],b[2]+dz*.6];
    this.triangle(l,r,tl,shade,tint);this.triangle(r,tr,tl,shade*1.035,tint);
  }
  branch(a:Point,b:Point,width:number,lite:boolean):void {
    if(lite){this.ribbon(a,b,width,1.1,.54,[1.32,1,.70]);return;}
    const axis=new THREE.Vector3(b[0]-a[0],b[1]-a[1],b[2]-a[2]).normalize();
    const u=new THREE.Vector3(0,0,1).cross(axis).normalize().multiplyScalar(width),v=axis.clone().cross(u);
    const ring=(p:Point,k:number):Point[]=>Array.from({length:3},(_,i)=>{
      const angle=i*Math.PI*2/3,offset=u.clone().multiplyScalar(Math.cos(angle)*k).addScaledVector(v,Math.sin(angle)*k);
      return [p[0]+offset.x,p[1]+offset.y,p[2]+offset.z];
    });
    const lo=ring(a,1),hi=ring(b,.52);
    for(let i=0;i<3;i++){const j=(i+1)%3;this.triangle(lo[i],lo[j],hi[j],.52,[1.22,.94,.66]);this.triangle(lo[i],hi[j],hi[i],.58,[1.22,.94,.66]);}
  }
  leaf(base:Point,angle:number,length:number,width:number,shade:number):void {
    const end:Point=[base[0]+Math.sin(angle)*length,base[1]+length*.28,base[2]+Math.cos(angle)*length];
    const mid:Point=[(base[0]+end[0])*.5,(base[1]+end[1])*.5+.018,(base[2]+end[2])*.5];
    this.triangle(base,[mid[0]+Math.cos(angle)*width,mid[1],mid[2]-Math.sin(angle)*width],end,shade);
    this.triangle(base,end,[mid[0]-Math.cos(angle)*width,mid[1]-.012,mid[2]+Math.sin(angle)*width],shade*.90);
  }
  crown(center:Point,radius:number,height:number,angle:number,lite:boolean,shade:number):void {
    if(!lite){
      // Overlapping irregular volumes make a compact woody shrub. The
      // distant form covers the same mass without interior intersections.
      for(let lobe=0;lobe<3;lobe++){
        const a=angle+lobe*2.399,offset=radius*.31;
        const p:Point=[center[0]+Math.sin(a)*offset,center[1]+(lobe===0?.17:-.07)*height,center[2]+Math.cos(a)*offset*.86];
        this.crown(p,radius*.72,height*.70,a,true,shade*(.94+lobe*.035));
      }
      return;
    }
    // Two unequal, slightly rotated rings produce a rounded shoulder rather
    // than the broad flat brim / pointed umbrella of a single diamond ring.
    const ring=(upper:boolean):Point[]=>Array.from({length:4},(_,i)=>{
      const a=angle+i*Math.PI*.5+(upper?.24:0),r=radius*(upper?.79:1)*(.95+Math.sin(i*2.3+angle)*.09);
      return [center[0]+Math.sin(a)*r,center[1]+height*(upper?.24:-.16)+(i%2?.035:-.035)*height,center[2]+Math.cos(a)*r*.86];
    });
    const lo=ring(false),hi=ring(true),top:Point=[center[0]+radius*.09,center[1]+height*.51,center[2]-radius*.08];
    const bottom:Point=[center[0]-radius*.10,center[1]-height*.50,center[2]];
    for(let i=0;i<4;i++){
      const n=(i+1)%4;
      this.triangle(lo[i],lo[n],hi[n],shade*.90);this.triangle(lo[i],hi[n],hi[i],shade*.94);
      this.triangle(hi[i],hi[n],top,shade*(1+(i%2)*.035));this.triangle(lo[n],lo[i],bottom,shade*.78);
    }
  }

  /** One leafy lobe: a dark closed core, and leaf cards spread over its
   * upper shell (Fibonacci directions), each tilted out from the surface so
   * its tip breaks the outline. The core shows between cards as the
   * crown's own depth and shade. */
  leafyLobe(center:Point,radii:Point,cards:number,size:number,rng:()=>number,lite:boolean,core=.62):void {
    const [cx,cy,cz]=center,[rx,ry,rz]=radii,sides=lite?4:5,k=core;
    const ring=(phi:number,turn:number):Point[]=>Array.from({length:sides},(_,i)=>{
      const a=i/sides*Math.PI*2+turn,w=Math.cos(phi)*(1+(rng()-.5)*.25);
      return [cx+Math.sin(a)*rx*k*w,cy+Math.sin(phi)*ry*k,cz+Math.cos(a)*rz*k*w];
    });
    const lo=ring(-.35,0),hi=ring(.45,.4),bottom:Point=[cx,cy-ry*k,cz],top:Point=[cx,cy+ry*k*.95,cz];
    for(let i=0;i<sides;i++){
      const n=(i+1)%sides;
      this.triangle(lo[n],lo[i],bottom,.5);
      this.triangle(lo[i],lo[n],hi[n],.6);this.triangle(lo[i],hi[n],hi[i],.62);
      this.triangle(hi[i],hi[n],top,.7);
    }
    const golden=Math.PI*(3-Math.sqrt(5));
    for(let c=0;c<cards;c++){
      // From the top down over four-fifths of the shell.
      const u=1-(c+.5)/cards*1.6,ring=Math.sqrt(Math.max(0,1-u*u)),t=c*golden+rng()*.7;
      const d=new THREE.Vector3(Math.sin(t)*ring,u,Math.cos(t)*ring);
      const reach=.88+rng()*.18,p=new THREE.Vector3(cx+d.x*rx*reach,cy+d.y*ry*reach,cz+d.z*rz*reach);
      const normal=new THREE.Vector3(d.x/rx,d.y/ry,d.z/rz).normalize();
      const ref=Math.abs(normal.y)<.95?new THREE.Vector3(0,1,0):new THREE.Vector3(1,0,0);
      const s1=normal.clone().cross(ref).normalize(),s2=normal.clone().cross(s1).normalize(),spin=rng()*Math.PI*2;
      const lift=.4+rng()*.5,along=s1.multiplyScalar(Math.cos(spin)).addScaledVector(s2,Math.sin(spin)).multiplyScalar(Math.cos(lift)).addScaledVector(normal,Math.sin(lift)).normalize();
      const across=normal.clone().cross(along).normalize(),len=size*(.75+rng()*.5),shade=(.84+.26*(u+1)/2)*(.93+rng()*.14);
      const v=(a:THREE.Vector3):Point=>[a.x,a.y,a.z];
      const tail=p.clone().addScaledVector(along,-len*.35),tip=p.clone().addScaledVector(along,len);
      const left=p.clone().addScaledVector(across,len*.4),right=p.clone().addScaledVector(across,-len*.4);
      if(lite){this.triangle(v(left),v(right),v(tip),shade);continue;}
      this.triangle(v(tail),v(left),v(tip),shade);this.triangle(v(tail),v(tip),v(right),shade*.96);
    }
  }

  vertices():number[] { return this.positions; }

  geometry(kind:string):THREE.BufferGeometry {
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(this.positions,3));
    g.setAttribute('color',new THREE.Float32BufferAttribute(this.colors,3));g.computeVertexNormals();g.computeBoundingSphere();
    g.userData={kind,triangles:this.positions.length/9};return g;
  }
}

export function chukarGrassGeometry(lite:boolean):THREE.BufferGeometry {
  const surface=new PlantSurface(),rng=mulberry32(578);
  // The living center and curved outer leaves read as one rooted bunch.
  // Spend the Lite budget on a wider basal body rather than many seed stalks.
  // Every random draw is consumed in both tiers so their outline stays put.
  for(let blade=0;blade<20;blade++){
    const az=blade*2.399,root=rng()*.13,height=.26+rng()*.43,reach=.22+rng()*.25,width=.010+rng()*.010;
    if(lite&&blade%2===0)continue;
    const x=Math.sin(az)*root,z=Math.cos(az)*root,segments=lite?2:3;
    let previous:Point=[x,0,z];
    for(let n=1;n<=segments;n++){
      const t=n/segments,point:Point=[x+Math.sin(az)*reach*t*t+.055*t*t,height*(t-.26*t*t),z+Math.cos(az)*reach*t*t];
      if(n===segments){
        const w=width*(1-(n-1)/segments*.8),a:Point=[previous[0]+Math.cos(az)*w,previous[1],previous[2]-Math.sin(az)*w];
        const b:Point=[previous[0]-Math.cos(az)*w,previous[1],previous[2]+Math.sin(az)*w];
        surface.triangle(a,b,point,.91);
      }else surface.ribbon(previous,point,width*(1-t*.75),az,.58+t*.37);
      previous=point;
    }
  }
  // Folded cured leaves interlock around the living core. Their tips return
  // to the ground, so there is no hovering disk or identical upright fan.
  for(let blade=0;blade<16;blade++){
    const az=blade*2.399+.3,reach=.53+rng()*.22,height=.07+rng()*.10,width=.019+rng()*.012;
    if(lite&&blade%3===0)continue;
    const bend=az+.16*Math.sin(blade*1.7),root:Point=[Math.sin(az)*.075,.014,Math.cos(az)*.075];
    const shoulder:Point=[Math.sin(az)*reach*.46,height,Math.cos(az)*reach*.46];
    const tip:Point=[Math.sin(bend)*reach+.045,.025+(blade%3)*.015,Math.cos(bend)*reach];
    surface.ribbon(root,shoulder,width,az,.68+(blade%3)*.045);
    const dx=Math.cos(az)*width*.6,dz=-Math.sin(az)*width*.6;
    surface.triangle([shoulder[0]-dx,shoulder[1],shoulder[2]-dz],[shoulder[0]+dx,shoulder[1],shoulder[2]+dz],tip,.84);
  }
  // A few unequal seed stems establish the fine upper silhouette; the
  // two retained in Lite include the tallest stem, preserving LOD height.
  for(let i=0;i<4;i++){
    const az=i*2.399+.6,h=[.85,.98,.79,.91][i],x=Math.sin(az)*.12,z=Math.cos(az)*.12;
    if(lite&&i>1)continue;
    const middle:Point=[x+.04,h*.68,z],tip:Point=[x+.14,h,z+.045];
    surface.ribbon([x,0,z],middle,.0055,az,.72);surface.ribbon(middle,tip,.004,az,.91);
    for(let n=0;n<(lite?1:3);n++){
      const t=.88+n*.04,base:Point=[x+.14*t,h*t,z+.045*t];
      surface.leaf(base,az+(n%2?1:-1),.068,.008,.98);
    }
  }
  return surface.geometry('chukar-dry-bunchgrass');
}

/**
 * Big sagebrush: a few gnarled, shredding grey trunks lean out from one
 * root and fork into twigs; leaves cluster at the twig ends as silver
 * lobes, each a core dressed with leaf cards tilted out from it (the woody
 * kit's leafy lobes), so the crown is a low, ragged, wider-than-tall silver
 * mass with depth, never a grey stone and never a little tree. The base
 * stays open: the trunks' feet show beneath the lowest leaves. Vertex colour is light and
 * shade only; the instance colour carries the silver tone. Lite keeps the
 * same trunks and the biggest lobes, with single-triangle cards.
 */
export function chukarSageGeometry(lite:boolean):THREE.BufferGeometry {
  const surface=new PlantSurface(),rng=mulberry32(9961);
  const bark:Point=[1.06,1,.9];
  // Gnarled trunks: two kinked segments each, then two twigs up into the crown.
  // One twig of each trunk first: Lite keeps those, so it keeps the spread.
  const tips:Point[][]=[[],[]];
  for(let trunk=0;trunk<3;trunk++){
    const az=trunk*2.18+rng()*.5,lean=.1+rng()*.08,kink=rng()-.5;
    const root:Point=[Math.sin(az)*.03,.04,Math.cos(az)*.03];
    const knee:Point=[Math.sin(az+kink*.6)*lean,.15+rng()*.04,Math.cos(az+kink*.6)*lean];
    const crotch:Point=[Math.sin(az)*lean*1.9,.28+rng()*.06,Math.cos(az)*lean*1.9];
    if(lite){surface.ribbon(root,crotch,.03,az+1.57,.5,bark);}
    else{surface.branch(root,knee,.034,false);surface.branch(knee,crotch,.026,false);}
    for(let twig=0;twig<2;twig++){
      const a=az+(twig?.55:-.5)+(rng()-.5)*.3,reach=lean*1.9+.18+rng()*.16;
      const tip:Point=[Math.sin(a)*reach,.46+rng()*.16,Math.cos(a)*reach];
      // At a distance the lobes hide the twigs; Lite keeps only the trunks.
      if(!lite)surface.ribbon(crotch,tip,.014,a+1.57,.52,bark);
      tips[twig].push(tip);
    }
  }
  // Leaf lobes at the twig ends and one over the middle: the biggest
  // first, so Lite keeps the same outline in fewer pieces.
  // A low, rounded crown: the side lobes come down to the knees, so only
  // the trunks' feet show beneath; full cores give the bush its silver
  // mass at a distance.
  const lobes=[{c:[0,.7,0] as Point,r:[.36,.2,.32] as Point},...tips.flat().map(t=>({c:[t[0]*1.12,t[1]+.02,t[2]*1.12] as Point,r:[.25+rng()*.06,.16+rng()*.04,.23+rng()*.05] as Point}))];
  // Each lobe's middle, so its mass can draw in where sprigs take over (sageSprigGeometry).
  const massAt:number[]=surface.vertices().slice();
  lobes.forEach((lobe,i)=>{if(lite&&i>=4)return;surface.leafyLobe(lobe.c,lobe.r,lite?5:9,lite?.17:.11,rng,lite,.8);
    while(massAt.length<surface.vertices().length)massAt.push(...lobe.c);});
  // Broken basal litter gives the wood a root bed, not a floating canopy.
  for(let leaf=0;leaf<(lite?2:4);leaf++)surface.leaf([0,.02,0],leaf*2.399+.4,.33+leaf*.035,.04,.57);
  massAt.push(...surface.vertices().slice(massAt.length));
  const geometry=surface.geometry('chukar-silver-sage');
  geometry.setAttribute('massAt',new THREE.Float32BufferAttribute(massAt,3));
  geometry.userData.lobes=lobes;return geometry;
}

/**
 * The same bush's leaves, for the few around the hunter: twigs grown out of
 * each lobe with narrow silver leaves in whorls at their ends, and the year's
 * spent flower stalks standing above the crown. `sprayRoot` is where a sprig
 * leaves the bush, so it can grow out of it by distance.
 */
export function sageSprigGeometry(lite:boolean):THREE.BufferGeometry {
  const bush=chukarSageGeometry(false),lobes=bush.userData.lobes as {c:Point;r:Point}[];bush.dispose();
  const rng=mulberry32(5521),pos:number[]=[],nor:number[]=[],col:number[]=[],root:number[]=[];
  const from=new THREE.Vector3(),out=new THREE.Vector3(),normal=new THREE.Vector3(),up=new THREE.Vector3(0,1,0);
  const tri=(points:readonly THREE.Vector3[],shades:Point,tint:Point)=>points.forEach((p,i)=>{
    pos.push(p.x,Math.max(.01,p.y),p.z);nor.push(normal.x,normal.y,normal.z);root.push(from.x,from.y,from.z);
    col.push(shades[i]*tint[0],shades[i]*tint[1],shades[i]*tint[2]);});
  const blade=(base:THREE.Vector3,way:THREE.Vector3,long:number,wide:number,shade:number,tint:Point)=>{
    const across=new THREE.Vector3(rng()-.5,rng()-.5,rng()-.5).cross(way).normalize().multiplyScalar(wide),tip=base.clone().addScaledVector(way,long),mid=base.clone().addScaledVector(way,long*.62);
    tri([base,mid.clone().add(across),tip],[shade*.72,shade,shade*1.10],tint);tri([base,tip,mid.clone().sub(across)],[shade*.72,shade*1.10,shade*.93],tint);
  };
  const bark:Point=[1.24,1,.76],area=lobes.map(l=>l.r[0]*l.r[2]),total=area.reduce((a,b)=>a+b,0),sprigs=lite?150:190;
  // Sagebrush's own leaf: a narrow wedge, broadest at its blunt tip.
  const wedge=(base:THREE.Vector3,way:THREE.Vector3,long:number,wide:number,shade:number)=>{
    const across=new THREE.Vector3(rng()-.5,rng()-.5,rng()-.5).cross(way).normalize().multiplyScalar(wide),tip=base.clone().addScaledVector(way,long);
    tri([base,tip.clone().add(across),tip.sub(across)],[shade*.70,shade*1.08,shade],[1,1,1]);
  };
  const sprig=(end:THREE.Vector3,shade:number,i:number)=>{
    const stem=end.clone().sub(from),long=stem.length();stem.normalize();
    const across=new THREE.Vector3(-stem.z,0,stem.x).normalize().multiplyScalar(.0045);
    tri([from.clone().add(across),from.clone().sub(across),end],[.5,.5,.66],bark);
    const leaves=lite?8:13;
    for(let l=0;l<leaves;l++){
      const t=.26+.74*(l+1)/leaves,turn=l*2.399+i;
      const way=stem.clone().multiplyScalar(.6+t*.5).addScaledVector(up,.3).add(new THREE.Vector3(Math.sin(turn),.1,Math.cos(turn)).multiplyScalar(1-t*.35)).normalize();
      wedge(from.clone().addScaledVector(stem,long*t),way,.048+rng()*.028,lite?.0125:.0095,shade*(.84+t*.2)*(.92+rng()*.16));
    }
  };
  lobes.forEach((lobe,k)=>{
    const count=Math.round(sprigs*area[k]/total),golden=Math.PI*(3-Math.sqrt(5));
    for(let i=0;i<count;i++){
      const y=1-(i+.5)/count*1.55,ring=Math.sqrt(Math.max(0,1-y*y)),a=i*golden+k+rng()*.6;
      out.set(Math.sin(a)*ring,y,Math.cos(a)*ring);
      from.set(lobe.c[0]+out.x*lobe.r[0]*.42,lobe.c[1]+out.y*lobe.r[1]*.42,lobe.c[2]+out.z*lobe.r[2]*.42);
      // Buried in a neighbour, a sprig would never be seen.
      const end=new THREE.Vector3(lobe.c[0]+out.x*lobe.r[0],lobe.c[1]+out.y*lobe.r[1],lobe.c[2]+out.z*lobe.r[2]);
      if(lobes.some((o,j)=>j!==k&&Math.hypot((end.x-o.c[0])/o.r[0],(end.y-o.c[1])/o.r[1],(end.z-o.c[2])/o.r[2])<.62))continue;
      end.addScaledVector(up,.03+rng()*.05).lerp(from,rng()*.22);
      normal.copy(out).multiplyScalar(.6).addScaledVector(up,.6).normalize();
      sprig(end,(.80+.40*THREE.MathUtils.smoothstep(y,-.6,.8))*(.90+rng()*.2),i);
    }
  });
  // Young shoots off the wood below, so the crown comes down to its trunks.
  for(let i=0;i<(lite?10:26);i++){
    const a=i*2.399,r=.10+rng()*.16,y=.14+rng()*.24;from.set(Math.sin(a)*r,y,Math.cos(a)*r);
    normal.set(Math.sin(a)*.5,.8,Math.cos(a)*.5).normalize();
    sprig(new THREE.Vector3(Math.sin(a)*(r+.10+rng()*.10),y+.10+rng()*.08,Math.cos(a)*(r+.10+rng()*.10)),.74+rng()*.18,i);
  }
  // Spent flower stalks: thin straw-coloured plumes over the crown.
  for(let i=0;i<(lite?5:11);i++){
    const a=i*2.399+.7,r=Math.sqrt((i+.5)/11)*.42;from.set(Math.sin(a)*r,.66-r*.28,Math.cos(a)*r);normal.set(Math.sin(a)*.4,.9,Math.cos(a)*.4).normalize();
    const lean=new THREE.Vector3(Math.sin(a)*(.18+rng()*.2),1,Math.cos(a)*(.18+rng()*.2)).normalize(),long=.24+rng()*.20,end=from.clone().addScaledVector(lean,long),across=new THREE.Vector3(Math.cos(a),0,-Math.sin(a)).multiplyScalar(.004);
    tri([from.clone().add(across),from.clone().sub(across),end],[.62,.62,.9],[1.32,1.12,.80]);
    for(let n=0;n<(lite?4:7);n++){const t=.45+n*.08,turn=n*2.399+i;blade(from.clone().addScaledVector(lean,long*t),lean.clone().add(new THREE.Vector3(Math.sin(turn),0,Math.cos(turn)).multiplyScalar(.55)).normalize(),.045,.008,.92+rng()*.16,[1.34,1.16,.82]);}
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));geometry.setAttribute('normal',new THREE.Float32BufferAttribute(nor,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(col,3));geometry.setAttribute('sprayRoot',new THREE.Float32BufferAttribute(root,3));
  geometry.computeBoundingSphere();geometry.userData={kind:'chukar-sage-sprigs',triangles:pos.length/9};return geometry;
}
