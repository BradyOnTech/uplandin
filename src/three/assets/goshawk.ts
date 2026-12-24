import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Quilt, loft, plumageAtlas, type FeatherKind, type Section, type Surface } from './plumage';

type Point = [number, number, number];

/** How the hawk is flying: every part 0 to 1. */
export interface HawkFlightPose {
  /** Wing work: 0 a flat glide, 1 rowing flat out. */
  effort: number;
  /** Feet thrown forward at the quarry. */
  strike: number;
  /** Braking with wings and tail spread. */
  flare: number;
  /** Tail spread through a turn. */
  turn: number;
  /** Fighting for balance on a bird that is still kicking. */
  struggle: number;
  /** Reduced motion: no thrashing on the ground. */
  steady?: boolean;
}

/** The trunk, from the root of the tail to the base of the neck. It stands
 * along +Y with the breast at +Z; the pose leans it over the feet. */
const TRUNK: readonly Section[] = [
  [.125, .010, .010, .010, -.034], [.150, .034, .030, .022, -.034], [.185, .053, .049, .034, -.033], [.225, .067, .063, .044, -.031],
  [.275, .077, .073, .051, -.029], [.325, .081, .076, .054, -.027], [.365, .075, .070, .052, -.024], [.400, .061, .059, .047, -.019],
  [.430, .048, .050, .041, -.012], [.452, .038, .041, .036, -.006], [.472, .024, .026, .026, -.001],
];
/** What the folded wings lie on: the trunk, running on past the rump. */
const FLANK: readonly Section[] = [
  [.030, .015, .012, .022, -.056], [.090, .029, .020, .029, -.050], [.140, .043, .032, .035, -.042], [.190, .056, .050, .040, -.034], ...TRUNK.slice(3),
];
/** The head turns and nods about its own joint, over a neck that stays. */
const HEAD_AT: Point = [0, .455, -.004];
/** Skull along +Z: broad and flat over the eyes, narrowing hard to the bill. */
const SKULL: readonly Section[] = [
  [-.043, .004, .004, .004, .012], [-.036, .019, .017, .018, .012], [-.022, .031, .024, .029, .013], [-.004, .0365, .0265, .034, .014],
  [.014, .0355, .0262, .033, .013], [.028, .0290, .0215, .027, .010], [.038, .0205, .0145, .019, .007], [.046, .0125, .0090, .012, .004],
];
const deg = THREE.MathUtils.degToRad;
/** How far forward the hawk leans on the fist. */
const PERCH_LEAN = .26;

/** Model-forward +Z. All anatomy is visual; pursuit and recovery stay in the
 * flight model. Each joint is one feathered mesh and at most one bare one. */
export function createGoshawk() {
  const root=new THREE.Group(),body=new THREE.Group(),head=new THREE.Group();
  root.name='goshawk';body.name='breathing-body';head.name='scanning-head';root.add(body);body.add(head);
  head.position.set(...HEAD_AT);
  const atlas=plumageAtlas();
  const plumage=new THREE.MeshStandardMaterial({map:atlas,emissive:0xffffff,emissiveMap:atlas,emissiveIntensity:.05,vertexColors:true,roughness:.95,side:THREE.DoubleSide,alphaTest:.5});
  const bare=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.52}),wet=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.07,envMapIntensity:1.4});
  const lidMaterial=new THREE.MeshStandardMaterial({color:0xb8a98b,roughness:.9});
  // Deterministic small variation, so no two feathers sit quite alike.
  let dice=7;const vary=()=>{dice=(dice*16807)%2147483647;return dice/2147483647-.5;};
  const V=(p:Point)=>new THREE.Vector3(...p);

  /** Bare parts of one joint, vertex coloured and merged. */
  class Bare {
    private readonly parts:THREE.BufferGeometry[]=[];
    add(geometry:THREE.BufferGeometry,color:number|((p:THREE.Vector3)=>THREE.Color)):void {
      const g=geometry.index?geometry.toNonIndexed():geometry;g.deleteAttribute('uv');
      const at=g.getAttribute('position'),colors=new Float32Array(at.count*3),p=new THREE.Vector3(),flat=typeof color==='number'?new THREE.Color(color):null;
      for(let i=0;i<at.count;i++)(flat??(color as (p:THREE.Vector3)=>THREE.Color)(p.fromBufferAttribute(at,i))).toArray(colors,i*3);
      g.setAttribute('color',new THREE.BufferAttribute(colors,3));this.parts.push(g);
    }
    oval(color:number,p:Point,r:Point,turn:Point=[0,0,0],detail=10):void {
      const g=new THREE.SphereGeometry(1,detail,Math.max(5,Math.round(detail*.7)));g.scale(...r);g.rotateX(turn[0]);g.rotateY(turn[1]);g.rotateZ(turn[2]);g.translate(...p);this.add(g,color);
    }
    /** A round tube through points, its radius given along its length. */
    tube(points:Point[],radius:(t:number)=>number,color:number|((p:THREE.Vector3,t:number)=>THREE.Color),rows=8,sides=8,flat=1):void {
      const curve=new THREE.CatmullRomCurve3(points.map(V)),frames=curve.computeFrenetFrames(rows,false),pos:number[]=[],idx:number[]=[],along:number[]=[];
      for(let r=0;r<=rows;r++){const t=r/rows,c=curve.getPoint(t);
        for(let k=0;k<sides;k++){const a=k/sides*Math.PI*2,q=c.clone().addScaledVector(frames.normals[r],Math.cos(a)*radius(t)).addScaledVector(frames.binormals[r],Math.sin(a)*radius(t)*flat);pos.push(q.x,q.y,q.z);along.push(t);
          if(r<rows){const i=r*sides+k,j=r*sides+(k+1)%sides;idx.push(i,j,i+sides,j,j+sides,i+sides);}}
      }
      const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setIndex(idx);g.computeVertexNormals();
      if(typeof color==='number'){this.add(g,color);return;}
      let n=0;const order=idx;this.add(g,p=>color(p,along[order[n++]]));
    }
    build(parent:THREE.Object3D,material:THREE.Material,name:string):void {
      if(!this.parts.length)return;
      const merged=mergeGeometries(this.parts);this.parts.forEach(g=>g.dispose());if(!merged)return;
      const mesh=new THREE.Mesh(merged,material);mesh.name=name;mesh.castShadow=true;mesh.receiveShadow=true;parent.add(mesh);
    }
  }

  // --- Trunk -------------------------------------------------------------
  const trunk=loft(TRUNK),trunkQuilt=new Quilt();
  // Shade the plumage as it would shade itself: under the wings and the tail,
  // between the legs and beneath the chin.
  const hollow=(s:number,t:number)=>{const front=Math.sin(s),flank=1-Math.abs(front);
    return 1-.20*THREE.MathUtils.smoothstep(flank,.55,1)*(1-THREE.MathUtils.smoothstep(t,.34,.39))-.16*(1-THREE.MathUtils.smoothstep(t,.15,.21))-.12*THREE.MathUtils.smoothstep(t,.42,.46)*Math.max(0,front);};
  trunkQuilt.skin(trunk,.125,.472,'breast',(s,t)=>hollow(s,t)*.92,24,18);
  for(let row=0;row<18;row++){
    const t=.158+row*.0178,girth=Math.min(1,trunk(0,t).radius/.075),count=Math.max(12,Math.round(27*girth));
    for(let col=0;col<count;col++){
      const s=(col+(row%2)*.5+vary()*.3)/count*Math.PI*2,front=Math.sin(s),breast=front>-.12;
      // White fluff under the tail, streaked breast, dark scaled back.
      const nape=t>.405;
      const kind:FeatherKind=!breast?nape?'crown':'mantle':t<.185?'down':'breast',long=(nape?.031:breast?.040:.046)+vary()*.007;
      trunkQuilt.lay(trunk,[s,t+.008],[s+vary()*.05,Math.max(.127,t-long)],{width:(nape?.0082:breast?.0098:.0135)*(1+vary()*.16),kind,shade:hollow(s,t-.02)*(1+vary()*.09),lift:.0010,tip:kind==='down'?.0060:.0026});
    }
  }
  body.add(trunkQuilt.build(plumage,'trunk'));

  // --- Head --------------------------------------------------------------
  const skull=loft(SKULL,'z'),headQuilt=new Quilt(),face=new Bare(),eyes=new Bare();
  headQuilt.skin(skull,-.043,.046,'breast',(s,t)=>t>.030?.72:.94,18,14);
  const tint=new THREE.Color();
  for(let row=0;row<12;row++)for(let col=0;col<20;col++){
    const z=.0405-row*.0066,s=(col+(row%2)*.5+vary()*.25)/20*Math.PI*2,up=Math.sin(s),out=Math.abs(Math.cos(s));
    // Leave the eye and the cere bare.
    const here=skull(s,z).p;if(Math.hypot(Math.abs(here.x)-.030,here.y-.0165,here.z-.0215)<.0125)continue;
    // Dark crown, a pale line over the eye, a dark line back from it, pale cheek.
    const crown=up>.62,brow=up>.34&&!crown,line=up>-.08&&up<=.34;
    tint.setRGB(1,1,1);if(line)tint.setRGB(.66,.60,.53);
    headQuilt.lay(skull,[s,z],[s+vary()*.06,Math.max(-.042,z-.0165)],{width:crown?.0052:.0046,kind:crown?'crown':brow?'down':line?'crown':'breast',shade:(crown?.86:1)*(1+vary()*.08),tint,lift:.0007,tip:.0014,rows:2});
  }
  const lids:THREE.Mesh[]=[];
  for(const side of [-1,1]){
    // A big eye set well forward and turned a little toward the quarry.
    const look=new THREE.Vector3(side*.90,.06,.44).normalize(),centre=V([side*.0265,.0165,.0205]),r=.0098;
    const cap=(radius:number,angle:number,color:number)=>{const g=new THREE.SphereGeometry(radius,24,8,0,Math.PI*2,0,angle);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),look));g.translate(...centre.toArray());eyes.add(g,color);};
    cap(r,Math.PI,0x2a231a);cap(r*1.006,.86,0x7d5514);cap(r*1.012,.74,0xe2a92e);cap(r*1.018,.43,0x050504);
    const ring=new THREE.TorusGeometry(.0079,.0012,7,22);ring.lookAt(look);ring.translate(centre.x+look.x*.0066,centre.y+look.y*.0066,centre.z+look.z*.0066);face.add(ring,0xa99a55);
    // The brow is a hard ledge above the eye: it is what makes a hawk glare.
    face.tube([[side*.0165,.0195,.0385],[side*.0268,.0250,.0300],[side*.0352,.0274,.0175],[side*.0362,.0262,.0040],[side*.0330,.0235,-.0080]],t=>.0004+.0040*Math.pow(Math.sin(Math.PI*(.08+t*.84)),.8),
      p=>new THREE.Color(p.y>.0262?0xe9dfc8:0x6b5a43),12,8,.8);
    // Dark bristles between eye and bill.
    for(let i=0;i<6;i++)headQuilt.lay(skull,[side>0?.30+i*.09:Math.PI-.30-i*.09,.0265],[side>0?.22+i*.10:Math.PI-.22-i*.10,.0415],{width:.0030,kind:'crown',shade:.62,lift:.0012,tip:.0010,rows:2});
    const lid=new THREE.Mesh(new THREE.SphereGeometry(r*1.05,16,10),lidMaterial);lid.position.copy(centre);head.add(lid);lids.push(lid);
  }
  // Bill: a short deep wedge from a yellow cere, the hook dropping from the
  // front of the face, not out ahead of it.
  const CERE=new THREE.Color(0xd3b33c),HORN=new THREE.Color(0x2b2d2f),HORN_PALE=new THREE.Color(0x76808a);
  face.tube([[0,.0060,.0380],[0,.0072,.0480],[0,.0042,.0580],[0,-.0050,.0640],[0,-.0145,.0628]],t=>.0108*Math.pow(1-t,.62)*(1-.18*Math.sin(t*Math.PI))+.0004,
    (_p,t)=>t<.27?CERE:HORN_PALE.clone().lerp(HORN,THREE.MathUtils.smoothstep(t,.28,.62)),14,12,.80);
  face.tube([[0,-.0065,.0360],[0,-.0082,.0460],[0,-.0078,.0545]],t=>.0066*Math.pow(1-t,.5)+.0005,(_p,t)=>t<.45?CERE:HORN,7,10,1.05);
  for(const side of [-1,1]){
    face.oval(0x2c2414,[side*.0074,.0082,.0478],[.0011,.0015,.0021]);
    // The gape runs back under the eye.
    face.tube([[side*.0068,-.0034,.0480],[side*.0135,-.0040,.0390],[side*.0215,-.0030,.0280]],t=>.0017*(1-t*.6),0xcfa93a,6,6);
  }
  head.add(headQuilt.build(plumage,'head-feathers'));face.build(head,bare,'face');eyes.build(head,wet,'eyes');

  // --- Tail --------------------------------------------------------------
  // Twelve broad feathers, the middle pair on top, a little rounded at the end.
  const tail=new THREE.Group();tail.name='barred-tail';tail.position.set(0,.158,-.050);body.add(tail);
  const tailQuilt=new Quilt(),rump=new THREE.Vector3(0,.05,-1).normalize(),vent=new THREE.Vector3(0,.05,1).normalize();
  for(let i=0;i<12;i++){
    const lane=i-5.5,far=Math.abs(lane)/5.5,length=.275-far*far*.020,deep=far*.0050;
    const a=V([lane*.0034,0,deep]),b=V([lane*.0066,-length,-.004+deep]);
    tailQuilt.vane(a,b,rump,{width:.0162,kind:'tail',shade:.98-far*.10+vary()*.05,rows:7,bow:-.010});
    tailQuilt.vane(V([lane*.0034,0,deep+.0062]),V([lane*.0066,-length*.996,.0020+deep]),vent,{width:.0158,kind:'under',shade:.86,rows:7,bow:.010});
  }
  for(let i=0;i<7;i++){const x=(i-3)*.0082;tailQuilt.vane(V([x*.7,.012,-.004]),V([x,-.062-(i%2)*.010,-.0085]),rump,{width:.0125,kind:'mantle',shade:.95,rows:3});}
  for(let i=0;i<9;i++){const x=(i-4)*.0068;tailQuilt.vane(V([x*.8,.010,.014]),V([x,-.082-(i%3)*.012,.0075]),vent,{width:.0125,kind:'down',shade:.97,rows:3});}
  tail.add(tailQuilt.build(plumage,'tail-feathers'));

  // --- Folded wings ------------------------------------------------------
  // Each lies on the flank as a shallow shell, wrist at the breast and the
  // primaries crossing over the rump. `s` runs from its leading edge (-1) to
  // the edge along the spine (1), `t` up the bird.
  const flank=loft(FLANK);
  const EDGE:readonly [number,number,number,number][]=[[.030,76,88,.002],[.080,68,90,.005],[.130,55,91,.009],[.180,32,91,.0125],[.230,4,89,.0150],[.290,-22,84,.0170],[.340,-31,76,.0165],[.372,-24,66,.0130],[.396,-6,50,.0060]];
  const edge=(t:number,k:1|2|3)=>{let i=0;while(i<EDGE.length-2&&t>EDGE[i+1][0])i++;const f=THREE.MathUtils.clamp((t-EDGE[i][0])/(EDGE[i+1][0]-EDGE[i][0]),0,1);return EDGE[i][k]+(EDGE[i+1][k]-EDGE[i][k])*f*f*(3-2*f)*.5+(EDGE[i+1][k]-EDGE[i][k])*f*.5;};
  const PIVOT:Point=[.057,.376,-.030];
  const shell=(side:number):Surface=>{
    const at=(s:number,t:number)=>{const v=THREE.MathUtils.clamp(s,-1.08,1.08),a=-deg(edge(t,1)+(edge(t,2)-edge(t,1))*(v+1)/2),q=flank(a,t);
      q.p.addScaledVector(q.n,edge(t,3)*(1-Math.pow(Math.abs(v),2.6))+.0006);return q;};
    return (s,t)=>{const q=at(s,t),e=.05,m=THREE.MathUtils.clamp(s,-1.03,1.03),u=at(m+e,t).p.sub(at(m-e,t).p),w=at(s,t+.004).p.sub(at(s,t-.004).p),n=u.clone().cross(w).normalize();
      if(n.dot(q.n)<0)n.negate();
      q.p.x*=side;n.x*=side;q.p.sub(new THREE.Vector3(side*PIVOT[0],PIVOT[1],PIVOT[2]));return {p:q.p,n,radius:u.length()/(2*e)};};
  };
  const wings=[-1,1].map(side=>{
    const wing=new THREE.Group();wing.name=`wing-${side}`;wing.position.set(side*PIVOT[0],PIVOT[1],PIVOT[2]);body.add(wing);
    const on=shell(side),quilt=new Quilt();
    const shade=(s:number,t:number)=>(1-.10*THREE.MathUtils.smoothstep(s,.6,1)-.12*(1-THREE.MathUtils.smoothstep(s,-1,-.6)))*(t<.12?.94:1);
    quilt.skin(on,.050,.392,'mantle',(s,t)=>shade(s,t)*.86,10,16,-1,1);
    // Primaries first, then secondaries stacked over them, then each tract of
    // coverts over the quills of the one below.
    for(let i=0;i<7;i++)quilt.lay(on,[-.60+i*.10,.215-i*.004],[-.10+i*.13,.036+i*.0125],{width:.0125,kind:'quill',shade:.74+i*.03,lift:.0008+i*.0004,tip:.0012,rows:8});
    for(let i=0;i<9;i++)quilt.lay(on,[-.72+i*.185,.275],[-.50+i*.165,.112+Math.abs(i-5)*.0055],{width:.0150,kind:'quill',shade:.92+vary()*.08,lift:.0034+i*.0004,tip:.0016,rows:7});
    const tract=(count:number,from:number,length:number,width:number,kind:FeatherKind,lift:number,slant=.10,s0=-.93,s1=.93)=>{for(let i=0;i<count;i++){const s=s0+(s1-s0)*(i+.5)/count+vary()*.03;
      quilt.lay(on,[s,from+vary()*.004],[s+slant,from-length+vary()*.006],{width:width*(1+vary()*.14),kind,shade:shade(s,from)*(1+vary()*.12),lift,tip:.0030});}};
    tract(10,.285,.066,.0125,'covert',.0058);tract(11,.309,.054,.0118,'covert',.0064);
    tract(11,.329,.044,.0108,'mantle',.0066);tract(11,.345,.037,.0098,'mantle',.0062,.06);
    tract(10,.360,.033,.0092,'mantle',.0054,.04);tract(9,.374,.031,.0088,'mantle',.0044,.02);tract(7,.388,.029,.0084,'mantle',.0030,0);
    wing.add(quilt.build(plumage,`folded-${side}`));
    return wing;
  });

  // --- Open wings --------------------------------------------------------
  // For flight and for mantling over quarry: an arm of secondaries and a hand
  // of fingered primaries that bends at the wrist. In each wing's own frame x
  // runs along the span, y is the upper side and z the leading edge, however
  // the body is pitched. Broad and short, as a hawk of the woods has them.
  const openWings=[-1,1].map(side=>{
    const arm=new THREE.Group(),hand=new THREE.Group();arm.name=`arm-${side}`;hand.name=`hand-${side}`;
    arm.rotation.order='YZX';hand.rotation.order='YZX';
    const seat=new THREE.Group();seat.position.set(side*.038,.372,-.040);seat.rotation.x=-Math.PI/2;body.add(seat);seat.add(arm);
    hand.position.set(side*.215,0,.026);arm.add(hand);
    const up=new THREE.Vector3(0,1,0),under=new THREE.Vector3(0,-1,0),at=(x:number,y:number,z:number)=>new THREE.Vector3(side*x,y,z);
    const inner=new Quilt(),outer=new Quilt();
    // Flesh of the wing: a thin rounded leading edge.
    const limb:readonly Section[]=[[-.030,.030,.020,.020],[.020,.030,.017,.018],[.110,.024,.0125,.013],[.200,.020,.0100,.010],[.232,.012,.0060,.006]];
    const arch=(sections:readonly Section[],quilt:Quilt,z:number)=>{const base=loft(sections,'z');
      // The loft runs along z; turn it to run out along the span.
      const span:Surface=(s,t)=>{const q=base(s,t);q.p.set(side*q.p.z,q.p.y,z-q.p.x);q.n.set(side*q.n.z,q.n.y,-q.n.x);return q;};
      quilt.skin(span,sections[0][0],sections[sections.length-1][0],'mantle',s=>Math.sin(s)>0?.92:1.25,10,8);return span;};
    arch(limb,inner,.030);
    for(let i=0;i<13;i++){const f=i/12,x=.004+f*.214,long=.196+Math.sin(f*Math.PI)*.012;
      inner.vane(at(x,.002,.020),at(x+.006+f*.024,-.004,-long),up,{width:.0225,kind:'quill',shade:.84+vary()*.08,bow:.035,rows:5});
      inner.vane(at(x,-.004,.020),at(x+.006+f*.024,-.0065,-long*.995),under,{width:.0222,kind:'under',shade:1,bow:-.035,rows:5});}
    for(const [row,z,long,width,kind] of [[0,-.010,.096,.0185,'covert'],[1,.012,.074,.0165,'covert'],[2,.030,.056,.0140,'mantle'],[3,.044,.042,.0120,'mantle'],[4,.052,.030,.0105,'mantle']] as const){
      const count=13+row;
      for(let i=0;i<count;i++){const x=-.012+(i+(row%2)*.5)/count*.240,lift=.0065+Math.min(row,3)*.0032;
        inner.vane(at(x,lift,z),at(x+.010,lift-.0055,z-long),up,{width,kind,shade:.95+vary()*.13,rows:3});}
      if(row<4)for(let i=0;i<12;i++){const x=-.008+i/11*.226;
        inner.vane(at(x,-.0075-row*.0024,z),at(x+.008,-.0085-row*.001,z-long),under,{width:width*1.05,kind:row?'breast':'under',shade:.98+vary()*.06,rows:3});}
    }
    const palm:readonly Section[]=[[-.022,.019,.0090,.009],[.030,.019,.0085,.009],[.080,.014,.0060,.007],[.108,.007,.0030,.004]];
    arch(palm,outer,.020);
    // Ten primaries, the third and fourth from the front the longest.
    for(let i=0;i<10;i++){
      const f=i/9,turn=deg(86-78*Math.pow(f,.88)),long=.212+.142*Math.sin(Math.min(1,f*1.14)*Math.PI*.56)-Math.max(0,f-.76)*.33;
      const x=.002+f*.086,z=.012+f*.012,tipX=x+Math.cos(turn)*long,tipZ=z-Math.sin(turn)*long,width=.0215-f*.0055;
      outer.vane(at(x,.001+.0008*i,z),at(tipX,.002+f*.004,tipZ),up,{width,kind:'quill',shade:.84-f*.10+vary()*.05,bow:.030,sweep:side*.030,rows:7});
      outer.vane(at(x,-.004+.0008*i,z),at(tipX,-.0005+f*.004,tipZ),under,{width:width*.98,kind:'under',shade:.98,bow:-.030,sweep:-side*.030,rows:7});
    }
    for(const [row,long,width] of [[0,.104,.0165],[1,.072,.0145],[2,.046,.0120]] as const)for(let i=0;i<9;i++){
      const f=i/8,turn=deg(84-70*f),x=-.004+f*.088,z=.020+f*.010+row*.006,dx=Math.cos(turn)*long,dz=Math.sin(turn)*long;
      outer.vane(at(x,.0072+row*.0026,z),at(x+dx,.0045+row*.0018,z-dz),up,{width,kind:row?'mantle':'covert',shade:.92+vary()*.12,rows:3});
      outer.vane(at(x,-.0080-row*.002,z),at(x+dx,-.0055-row*.001,z-dz),under,{width,kind:row?'breast':'under',shade:.98,rows:3});
    }
    arm.add(inner.build(plumage,`arm-feathers-${side}`));hand.add(outer.build(plumage,`hand-feathers-${side}`));
    return {seat,arm,hand};
  });

  // --- Legs --------------------------------------------------------------
  // Full feathered trousers down to thick yellow shanks and heavy talons.
  const legs=new THREE.Group();legs.name='gripping-feet';root.add(legs);
  const trousers=new Quilt(),feet=new Bare();
  const SHANK=0xd9b23a,SCUTE=0xe6c65c,TALON=0x1d1c1a;
  for(const side of [-1,1]){
    const thigh=loft([[.046,.0095,.0095,.0095,.030],[.066,.0175,.019,.018,.028],[.100,.0270,.030,.030,.022],[.140,.0340,.038,.040,.013],[.175,.0320,.037,.040,.004],[.200,.022,.026,.028,-.002],[.214,.003,.003,.003,-.004]],'y',[side*.041,0,0]);
    trousers.skin(thigh,.046,.214,'down',()=>.88,14,10);
    for(let row=0;row<9;row++)for(let col=0;col<13;col++){
      const t=.068+row*.0165,s=(col+(row%2)*.5+vary()*.3)/13*Math.PI*2;
      trousers.lay(thigh,[s,t+.006],[s+vary()*.08,Math.max(.047,t-.031)],{width:.0092,kind:row<2?'down':'breast',shade:(.90+.012*row)*(1-(Math.cos(s)*side<-.5?.18:0))*(1+vary()*.08),lift:.0008,tip:.0040});
    }
    const x0=side*.041;
    feet.tube([[x0,.070,.029],[x0,.040,.032],[x0+side*.001,.012,.032]],t=>.0082-.0008*Math.sin(t*Math.PI),SHANK,5,10);
    for(let i=0;i<7;i++)feet.oval(i%2?SCUTE:SHANK,[x0,.017+i*.0068,.0375],[.0066,.0040,.0034],[0,0,0],8);
    // Three toes forward and one behind, padded beneath, wrapped on the glove.
    for(let toe=-1;toe<=2;toe++){
      const back=toe===2,yaw=back?Math.PI+side*.25:toe*.48+side*.06,long=back?.032:toe===0?.056:.043,dx=Math.sin(yaw),dz=Math.cos(yaw);
      const p=(f:number,y:number):Point=>[x0+dx*long*f,y,.031+dz*long*f];
      feet.tube([p(0,.012),p(.35,.0155),p(.75,.0080),p(1,-.0010)],t=>.0060-.0016*t+.0009*Math.sin(t*Math.PI*3)**2,SHANK,9,8);
      for(let j=1;j<5;j++)feet.oval(SCUTE,p(j/5.2,.0195-.0036*Math.abs(j-1.6)),[.0046,.0020,.0034],[0,yaw,0],7);
      const hook=back?.021:.0165;
      feet.tube([p(1,.0010),p(1+hook*.42/long,.0005),p(1+hook*.72/long,-hook*.48),p(1+hook*.52/long,-hook*1.05)],t=>.0045*Math.pow(1-t,.75)+.0003,TALON,8,8);
    }
    feet.tube([[x0-.0095,.046,.031],[x0,.0465,.0415],[x0+.0095,.046,.031],[x0,.0455,.0215],[x0-.0095,.046,.031]],()=>.0028,0x5a3f28,12,6,1.6);
    // Short free jess ends follow the back of the glove, below the feet.
    feet.tube([[x0,.044,.021],[x0+side*.010,.004,-.022],[x0+side*.018,-.070,-.034]],t=>.0024-.0006*t,0x6b4a2e,8,5,.5);
  }
  legs.add(trousers.build(plumage,'trousers'));feet.build(legs,bare,'feet');

  let flightBlend=0,stroke=0,mantle=0;
  const lerp=THREE.MathUtils.lerp;
  function pose(time:number,flying:boolean,grounded=false,movement=0,dt=1/60,flight?:HawkFlightPose){
    flightBlend=THREE.MathUtils.damp(flightBlend,flying?1:0,14,dt);
    mantle=THREE.MathUtils.damp(mantle,grounded?1:0,6,dt);
    const effort=flight?.effort??.8,strike=(flight?.strike??0)*flightBlend,flare=(flight?.flare??0)*flightBlend;
    const struggle=(flight?.struggle??0)*(flight?.steady?.25:1)*mantle;
    const breath=Math.sin(time*2.6),shift=Math.sin(time*.63)*Math.sin(time*.27);
    // A deliberate turn, a brief hold, then another survey of the field.
    const scan=Math.sin(time*.47)*.36+Math.sin(time*1.21)*.055;
    const ruffle=Math.pow(Math.max(0,Math.sin(time*.71)),18);
    // The stroke runs faster as it works harder and never jumps in phase.
    // The down-beat is the quicker, stronger half.
    stroke+=dt*Math.PI*2*(3.1+1.9*effort);
    const beat=Math.sin(stroke+.38*Math.sin(stroke)),rising=Math.cos(stroke);
    const amplitude=lerp(.05,.98,effort)*(1-strike*.75);
    const kick=struggle*(Math.sin(time*21)*.6+Math.sin(time*13.7)*.4);
    body.position.z=-mantle*(1-flightBlend)*.078;
    body.position.y=(1-flightBlend)*(-.018+breath*.0018+Math.abs(shift)*.0018)-flightBlend*beat*amplitude*.012;
    // In flight the body lies along the line of travel; it rears as the feet
    // go in, and on the ground it hunches over what it holds.
    body.rotation.set(lerp(lerp(PERCH_LEAN+movement*.025,.62+Math.sin(time*1.7)*.03+kick*.14,mantle),Math.PI*.48-strike*.62-flare*.5,flightBlend),0,
      (1-flightBlend)*(shift*.02+movement*Math.sin(time*8)*.014+kick*.16));
    // The head stays level and forward whatever the body does.
    head.rotation.set(-flightBlend*(1.22-strike*.5-flare*.42)+(1-flightBlend)*(Math.sin(time*.84)*.025-PERCH_LEAN*.8-mantle*.20),flying?0:scan*lerp(1,1.5,mantle),0);
    const blink=Math.pow(Math.max(0,Math.cos((time+.4)*1.23)),140);for(const lid of lids){lid.visible=blink>.04;lid.scale.y=Math.max(.04,blink);}
    // Feet trail tucked under the tail, and swing down and forward to strike.
    const reach=Math.max(strike,flare*.8);
    legs.visible=flightBlend<.7||reach>.04;
    legs.position.set(0,lerp(0,-.03-reach*.03,flightBlend),lerp(0,.05+reach*.24,flightBlend));
    legs.rotation.x=lerp(0,lerp(1.25,-1.05,reach),flightBlend);
    const fan=Math.max((flight?.turn??0)*.7*flightBlend,strike,flare,mantle*.75*(1-flightBlend));
    tail.scale.set(1+fan*1.15,1,1);
    tail.rotation.set(lerp(.36+shift*.025-mantle*.34,-.12+(strike+flare)*.5,flightBlend),shift*.015,0);
    const opened=Math.max(flightBlend,mantle*.96),shown=opened>.3;
    // On the ground the wings hang open round the quarry like a cloak.
    const cloak=1-flightBlend,flex=Math.max(0,rising)*effort*(1-strike)*(1-flare*.5);
    for(let i=0;i<2;i++){
      const side=i===0?-1:1,folded=wings[i],{seat,arm,hand}=openWings[i];
      folded.visible=!shown;seat.visible=shown;
      folded.rotation.set(0,side*ruffle*.022,-side*(.025+ruffle*.035));
      seat.scale.setScalar(lerp(.45,1,THREE.MathUtils.smoothstep(opened,.3,.85)));
      const lift=.07+beat*amplitude*.78+strike*.62+flare*.2;
      arm.rotation.z=side*lerp(lift,-.42+kick*.55,cloak);
      // The upstroke draws the wing in at shoulder and wrist; the downstroke
      // reaches forward with it spread.
      arm.rotation.y=side*lerp(.06+flex*.28-Math.max(0,-rising)*.14*effort-strike*.12,.42+kick*side*.2,cloak);
      arm.rotation.x=lerp(-rising*-.20*effort-(strike+flare)*.55,.15,cloak);
      // The hand follows a little behind the arm, and bends under load.
      const trail=Math.sin(stroke-.7+.38*Math.sin(stroke-.7));
      hand.rotation.z=side*lerp(-.05+trail*amplitude*.38-flex*.42+strike*.16,-.38+kick*.3,cloak);
      hand.rotation.y=side*lerp(.13+flex*.72*(1-flare)-(strike+flare)*.12,.55,cloak);
    }
  }
  pose(0,false);
  return {root,pose,dispose(){root.traverse(o=>{if(o instanceof THREE.Mesh)o.geometry.dispose();});for(const m of [plumage,bare,wet,lidMaterial])m.dispose();atlas.dispose();}};
}

export { createFalconryGlove } from './falconryGlove';
