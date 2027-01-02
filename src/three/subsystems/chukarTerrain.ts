import * as THREE from 'three';
import { lightAtCorners } from '../cornerLight';
import { PaintedGround } from '../paintedGround';
import { riverMaterial } from '../riverLight';
import { CHUKAR_RIVER_HALF_WIDTH, CHUKAR_RIVER_LEVEL, CHUKAR_WALL, chukarRiverY } from '../../game/chukarCanyon';
import { chukarGroundAt, type ChukarGround } from '../../game/chukarHabitat';
import { valueNoise } from '../../game/featureLandform';
import { PROPERTY_PX_TO_M, type LandscapeModel } from '../../game/landscape';
import type { Ctx } from '../engine';

export const CHUKAR_GROUND_DETAIL = {
  high: {near:48,far:20,range:170,horizonSpacing:18},
  lite: {near:32,far:12,range:125,horizonSpacing:28},
} as const;
import { buildQuailTerrainGeometry } from './quailTerrain';
import { QUAIL_TERRAIN_TILE, drawnQuailGroundHeight, quailGroundTiles, quailGroundUsesNear } from './quailGroundGeometry';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { chukarPlantGroupAt } from './chukarSurface';
import { GROUND_DETAIL_GLSL, groundDetailStyle, groundReliefFragment } from '../groundKit/groundDetail';
import { viewCamera } from '../viewCamera';

/** Ground colour comes from the land's habitat: bleached cheat on the sunny
 * slopes, tawny bluebunch on the shaded ones, silver sage in the draws and on
 * the flat, grey talus under dark basalt, green along the spring seam. */
const earth = new THREE.Color(0x9c8a6c), dust = new THREE.Color(0xb9aa8a);
const cheat = new THREE.Color(0xc8ad76), bunch = new THREE.Color(0x9b8c66), sage = new THREE.Color(0x848b79);
/** A dusty, cooler shelf between risers; the bench must read apart from the cheat slope. */
const bench = new THREE.Color(0x9f9783);
const talus = new THREE.Color(0x6e6860), basalt = new THREE.Color(0x574f44), seep = new THREE.Color(0x6b7f48);
const shade = new THREE.Color(0x747a70), gravel = new THREE.Color(0x9d968a), sageDot = new THREE.Color(0x798276), grazed = new THREE.Color(0xb7a06c);
const dots = valueNoise(7757);
const sample = {height:0,slope:0,gradeX:0,gradeZ:0,rockiness:0,vegetation:0,moisture:0};
const ground: ChukarGround = { cover: 'cheat', sage: 0, cheat: 0, bunchgrass: 0, talus: 0, rimrock: 0, seep: 0, s: 0, band: '', draw: 0, crest: 0, southness: 0 };

/** World-anchored scree detail, filtered before individual chips become subpixel. */
function applyScreeDetail(material: THREE.MeshLambertMaterial, landscape: LandscapeModel,texture:THREE.Texture): void {
  const origin = landscape.worldToProperty(0, 0, { x: 0, y: 0 });
  const style = groundDetailStyle('chukar-ridge');
  const detail = { uGroundDetail: { value: new THREE.Vector4(style.grain, style.litter, style.pebbles, style.mottle) },
    uGroundTint: { value: new THREE.Color(style.tint) } };
  material.customProgramCacheKey = () => 'chukar-filtered-mineral-root-beds-v10';
  material.onBeforeCompile = shader => {
    shader.uniforms.uScreeOrigin = { value: new THREE.Vector2(origin.x * PROPERTY_PX_TO_M, origin.y * PROPERTY_PX_TO_M) };
    shader.uniforms.uChukarEarth={value:texture};
    Object.assign(shader.uniforms, detail);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vScreeGround; varying float vRockFace; varying float vRockHeight;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvec3 screeWorld=(modelMatrix * vec4(transformed, 1.)).xyz;vScreeGround=screeWorld.xz;vRockHeight=screeWorld.y;vRockFace=1.-smoothstep(.45,.86,normal.y);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vScreeGround;
        varying float vRockFace;
        varying float vRockHeight;
        uniform vec2 uScreeOrigin;
        uniform sampler2D uChukarEarth;
        uniform vec4 uGroundDetail;
        uniform vec3 uGroundTint;
        ${GROUND_DETAIL_GLSL}
        float screeHash(vec2 p) {
          vec3 h = fract(vec3(p.xyx) * .1031);
          h += dot(h, h.yzx + 33.33);
          return fract((h.x + h.y) * h.z);
        }
        float screeNoise(vec2 p) {
          #ifdef UPLAND_NOISE_MAP
          return uplandMapNoise(p, vec2(0.));
          #else
          vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
          return mix(mix(screeHash(i), screeHash(i+vec2(1.,0.)), f.x),
            mix(screeHash(i+vec2(0.,1.)), screeHash(i+vec2(1.,1.)),f.x),f.y);
          #endif
        }
        float screeFilteredNoise(vec2 p) {
          // World noise must disappear before a screen pixel covers a cell.
          // Distance alone misses strongly foreshortened grazing surfaces.
          float footprint=max(length(dFdx(p)),length(dFdy(p)));
          float contrast=1.-smoothstep(.18,.65,footprint);
          return mix(.5,screeNoise(p),contrast);
        }
      `)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 ground = vScreeGround + uScreeOrigin;
        float deposit = screeFilteredNoise(ground * .17);
        float soil = screeFilteredNoise(ground * 1.4);
        // Broken pale mineral soil and cooler organic pockets create
        // readable ground planes under the dry plants, not a uniform sand fill.
        vec3 bedTint=mix(vec3(.79,.86,.83),vec3(1.08,1.035,.93),smoothstep(.24,.76,deposit));
        diffuseColor.rgb *= mix(vec3(1.),bedTint,(1.-vRockFace)*.65);
        diffuseColor.rgb *= .92 + deposit * .11 + soil * .05;
        float paintRange=1.-smoothstep(22.,115.,length(vScreeGround-cameraPosition.xz));
        if(paintRange>0.){
          vec3 closePaint=texture2D(uChukarEarth,ground/5.5).rgb;
          vec3 broadPaint=texture2D(uChukarEarth,mat2(.8,-.6,.6,.8)*ground/13.+.37).rgb;
          float paintValue=dot(mix(closePaint,broadPaint,.23),vec3(.28,.55,.17));
          diffuseColor.rgb *= mix(1.,clamp(paintValue*1.85,.60,1.23),paintRange*.46);
        }
        // Broad mineral patches and descending erosion streaks remain
        // legible across the canyon, after close soil detail has faded out.
        float mineral=screeNoise(ground*.027+vec2(vRockHeight*.019,-vRockHeight*.011));
        float wash=screeNoise(vec2((ground.x*.73+ground.y*.68)*.20+mineral*2.,vRockHeight*.045));
        float joint=smoothstep(.34,.66,wash);
        vec3 weathered=mix(vec3(.80,.78,.72),vec3(1.16,1.08,.93),mineral);
        weathered*=.88+joint*.26;
        // Loose basalt beds: soft flow ledges follow height, warped by the land
        // and broken by vertical weathering streaks instead of one smooth wall.
        float beds=sin(vRockHeight*1.45+screeNoise(vec2(ground.x*.05,ground.y*.05))*3.1);
        weathered*=.90+.14*smoothstep(-.35,.55,beds);
        float streak=screeNoise(vec2(ground.x*.31+ground.y*.19,vRockHeight*.055+ground.y*.07-ground.x*.04));
        weathered*=.93+.12*streak;
        // Faded vertical fractures: close to the wall the exposed face reads
        // as grouped basalt columns, then resolves to strata before aliasing.
        float colPhase=dot(ground,vec2(.78,.63))*.72+screeNoise(vec2(ground.x*.24,ground.y*.21))*1.15+vRockHeight*.025;
        float colResolved=1.-smoothstep(.22,.75,fwidth(colPhase));
        float colCell=floor(colPhase),colF=fract(colPhase);
        float colTone=.86+.26*screeHash(vec2(colCell,9.1));
        float colJoint=1.-smoothstep(.0,.11,min(colF,1.-colF));
        weathered*=mix(1.,colTone*(1.-.26*colJoint),vRockFace*colResolved);
        diffuseColor.rgb *= mix(vec3(1.),weathered,vRockFace*.9);
        vec2 cells = mat2(.8,-.6,.6,.8) * ground * 2.4;
        vec2 cell = floor(cells);
        float seed = screeHash(cell);
        float angle = seed * 6.2831853;
        vec2 local = fract(cells) - .5;
        local -= vec2(screeHash(cell+17.), screeHash(cell+39.)) * .22 - .11;
        local = mat2(cos(angle),-sin(angle),sin(angle),cos(angle))*local;
        local.y *= 1.2 + seed * .9;
        float edge = max(max(abs(local.x), abs(local.y)), abs(local.x+local.y)*.72);
        float aa = max(fwidth(edge), .003);
        float radius = .14 + screeHash(cell+91.) * .20;
        float chip = 1.-smoothstep(radius-aa, radius+aa, edge);
        float range = 1.-smoothstep(18.,65.,length(vScreeGround-cameraPosition.xz));
        float resolved = 1.-smoothstep(.12,.35,max(fwidth(cells.x),fwidth(cells.y)));
        float exposed = smoothstep(.2,.6,deposit) * step(.19,seed);
        float facet = local.x + local.y * .55 > 0. ? 1.22 : .87;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.02,1.07,1.14) * facet,
          chip * exposed * range * resolved * .38);
        // Occasional narrow cured fragments share the existing stone-cell
        // evaluation. Derivative filtering removes both before they shimmer.
        float litterEdge=max(abs(local.x+local.y*.22)*5.5,abs(local.y)*.8);
        float litterAA=max(fwidth(litterEdge),.003);
        float litter=1.-smoothstep(.18-litterAA,.18+litterAA,litterEdge);
        // Cured grass blades in most cells off the rock faces: the ground
        // reads as a dry sward, not bare sand.
        diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.74,.69,.58),
          litter*step(seed,.46)*range*resolved*(1.-vRockFace)*.55);
        // Shared tactile earth pass: wind-laid dry stems, mineral grain and
        // small clods on open ground, eased back on steep rock faces so the
        // basalt keeps its own bedding and chips. No new texture read.
        vec2 detailP = vScreeGround;
        vec4 detailStrength = uGroundDetail * (1.0 - vRockFace * .72);
        diffuseColor.rgb = groundDetail(diffuseColor.rgb, detailP, length(vScreeGround - cameraPosition.xz),
          fwidth(detailP), 1.0, uGroundTint, detailStrength);
        ${groundReliefFragment('length(vScreeGround - cameraPosition.xz)', 'detailStrength.x * .8', 'detailStrength.z')}
      `)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // Warm canyon bounce on steep rock faces: the basalt shares the dry
        // hillside's reflected light instead of reading as a black stripe in
        // shade, while its strata and chips stay lit by the normal passes.
        totalEmissiveRadiance += diffuseColor.rgb * (0.46 * vRockFace) + vec3(.020,.016,.011) * vRockFace;
      `);
    lightAtCorners(shader, { detail: true, glow: 'c * ( .46 * vRockFace ) + vec3( .020, .016, .011 ) * vRockFace' });
  };
}

const smoothstep01=(t:number)=>{const c=Math.max(0,Math.min(1,t));return c*c*(3-2*c);};

function paint(landscape:LandscapeModel,x:number,y:number,out:THREE.Color):THREE.Color {
  const surface=landscape.surfaceAtProperty(x,y,sample);
  const g=chukarGroundAt(x,y,ground);
  const sweep=.5+.25*Math.sin(x*.019+Math.cos(y*.011)*1.5)+.25*Math.cos(y*.016-x*.007);
  const group=chukarPlantGroupAt(x,y);
  const onBench=g.band==='road-bench'||g.band==='lower-bench'||g.band==='high-bench'||g.band==='rim-flat';
  out.copy(earth).lerp(dust,.18+sweep*.22);
  // Benches are cooler, dustier shelves; cheat slopes carry the warm gold.
  out.lerp(bench,onBench?.3+g.sage*.12:0);
  out.lerp(cheat,g.cheat*(onBench?.42:.68)*(.86+group*.2));
  out.lerp(bunch,g.bunchgrass*(onBench?.5:.58)*Math.max(0,1-g.cheat*.6));
  out.lerp(sage,Math.min(.82,g.sage*(onBench?.72:.6)));
  // Sage reads as dots of grey across the gold at a distance; grazing
  // leaves darker, shorter stripes along the contours of the cheat.
  out.lerp(sageDot,smoothstep01((dots(x*.23,y*.23)-(1-g.sage*.85))*4)*.7);
  out.lerp(grazed,g.cheat*.32*smoothstep01((dots(x*.03+5,y*.11+2)-.55)*5));
  out.lerp(talus,Math.min(.94,g.talus*1.06));
  out.lerp(seep,g.seep*.78);
  // The near-vertical cliff wall is exposed rock even where the coarse tile
  // grid samples the rim band at a neighbouring vertex; steep faces follow
  // the basalt independently of the narrow band mask.
  const cliff = smoothstep01((surface.slope - .70) / 1.05);
  out.lerp(basalt, Math.max(Math.min(1, g.rimrock * 1.05), cliff * .94));
  // The river's gravel bars and the canyon floor far below.
  if(surface.height<-62)out.lerp(gravel,Math.min(1,(-62-surface.height)/5));
  // North faces sit cooler and darker; steep ground darkens.
  out.lerp(shade,Math.min(.36,surface.slope*.19+Math.max(0,-g.southness)*.17));
  return out.multiplyScalar(.9+sweep*.12);
}

/** Ground colour at a property point; exported for terrain/palette checks. */
export function paintChukarGround(landscape: LandscapeModel, x: number, y: number, out: THREE.Color): THREE.Color {
  return paint(landscape, x, y, out);
}

/** Rectangular sampling spends horizon vertices evenly in metres. A small
 * fixed jitter breaks grid diagonals; borders stay exact to meet the parcel.
 * Half-flat normals retain broad planes without turning every triangle into
 * a separate brightly colored facet. No added meshes or runtime textures. */
export function buildChukarHorizonGeometry(landscape:LandscapeModel,px:number,py:number,width:number,depth:number,spacing:number):THREE.BufferGeometry {
  const nx=Math.ceil(width/spacing),nz=Math.ceil(depth/spacing),positions:number[]=[],colors:number[]=[],indices:number[]=[];
  const color=new THREE.Color(),world={x:0,z:0};
  for(let iz=0;iz<=nz;iz++)for(let ix=0;ix<=nx;ix++){
    const x=px+ix/nx*width+(ix>0&&ix<nx?Math.sin(ix*127.1+iz*311.7)*spacing*.17:0);
    const y=py+iz/nz*depth+(iz>0&&iz<nz?Math.sin(ix*269.5+iz*183.3)*spacing*.17:0);
    const h=landscape.heightAtProperty(x,y);landscape.propertyToWorld(x,y,world);
    positions.push(world.x,h,world.z);paint(landscape,x,y,color);
    colors.push(color.r,color.g,color.b);
  }
  for(let z=0;z<nz;z++)for(let x=0;x<nx;x++){
    const a=z*(nx+1)+x,b=a+nx+1;
    indices.push(a,b,a+1,a+1,b,b+1);
  }
  // Border skirts close tiny interpolation differences where an outside
  // strip meets another strip or the playable terrain's coarser edge.
  for(const border of [Array.from({length:nx+1},(_,i)=>i),Array.from({length:nz+1},(_,i)=>i*(nx+1)+nx),
    Array.from({length:nx+1},(_,i)=>nz*(nx+1)+nx-i),Array.from({length:nz+1},(_,i)=>(nz-i)*(nx+1))]){
    let previous=-1;
    for(let i=0;i<border.length;i++){
      const top=border[i],bottom=positions.length/3;
      positions.push(positions[top*3],positions[top*3+1]-3,positions[top*3+2]);colors.push(...colors.slice(top*3,top*3+3));
      if(i)indices.push(border[i-1],bottom,top,border[i-1],previous,bottom);
      previous=bottom;
    }
  }
  const indexed=new THREE.BufferGeometry();indexed.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  indexed.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));indexed.setIndex(indices);indexed.computeVertexNormals();
  const geometry=indexed.toNonIndexed(),smoothNormals=geometry.getAttribute('normal').clone();indexed.dispose();geometry.computeVertexNormals();
  const normal=geometry.getAttribute('normal'),n=new THREE.Vector3();
  for(let i=0;i<normal.count;i++){
    n.set(normal.getX(i)+smoothNormals.getX(i),normal.getY(i)+smoothNormals.getY(i),normal.getZ(i)+smoothNormals.getZ(i)).normalize();
    normal.setXYZ(i,n.x,n.y,n.z);
  }
  geometry.computeBoundingSphere();return geometry;
}

/** Beyond the fence: 1,000 yd of canyon each way (the apron the region
 * horizon in horizon.ts stands on), the far wall rising across the river.
 * Property yards [x, y, w, h]. */
export function chukarHorizonStrips(b:{x:number;y:number;w:number;h:number}):[number,number,number,number][] {
  // The south strip runs just far enough past the apron to carry the far
  // wall up to its rim flat and the broken crest (300 yd beyond 1,000).
  const m=1000,south=1300;
  return [[b.x-m,b.y-m,b.w+2*m,m],[b.x-m,b.y+b.h,b.w+2*m,south],[b.x-m,b.y,m,b.h],[b.x+b.w,b.y,m,b.h]];
}

/** The river far below: a ribbon of water down the canyon floor, glinting. */
export function createChukarRiver(landscape:LandscapeModel):THREE.Mesh {
  const b=landscape.area.world,positions:number[]=[],indices:number[]=[],world={x:0,z:0};
  const step=20,from=b.x-1000,to=b.x+b.w+1000,n=Math.ceil((to-from)/step);
  for(let i=0;i<=n;i++){
    const x=from+i*step,y=chukarRiverY(x);
    for(const side of [-1,1]){
      landscape.propertyToWorld(x,y+side*(CHUKAR_RIVER_HALF_WIDTH+3),world);positions.push(world.x,CHUKAR_RIVER_LEVEL,world.z);
    }
    if(i)indices.push((i-1)*2,i*2,(i-1)*2+1,(i-1)*2+1,i*2,i*2+1);
  }
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setIndex(indices);geometry.computeVertexNormals();geometry.computeBoundingSphere();
  // The light on the water is the light lane's (riverLight.ts): it catches the sky.
  const mesh=new THREE.Mesh(geometry,riverMaterial());mesh.name='Chukar river far below';mesh.receiveShadow=true;
  return mesh;
}

/** Visual-only crenellated caprock along the far canyon rim, beyond the
 * river. It breaks the far wall's long straight plateau edge into weathered
 * buttes and saddles without touching gameplay ground or collision. */
export function buildChukarFarRimGeometry(landscape: LandscapeModel): THREE.BufferGeometry {
  const vn = valueNoise(3593), vn2 = valueNoise(3599), vn3 = valueNoise(3607);
  const rimFlat = CHUKAR_WALL.band('rim-flat').from, station = 26, from = -1120, to = 3320;
  const positions: number[] = [], colors: number[] = [];
  const c = new THREE.Color();
  const basalt = [0x534a42, 0x5e544a, 0x4b433c, 0x655a4f], cap = [0x8a8072, 0x7b7165, 0x958b7b];
  const emit = (pts: [number, number, number][], hex: number, shade: number) => {
    c.setHex(hex).multiplyScalar(shade);
    for (const v of pts) { positions.push(...v); colors.push(c.r, c.g, c.b); }
  };
  type Station = { front: [number, number, number]; topFront: [number, number, number]; topBack: [number, number, number] };
  const at = (x: number): Station => {
    const yRim = chukarRiverY(x) + CHUKAR_RIVER_HALF_WIDTH + rimFlat / 1.45;
    const h = landscape.heightAtProperty(x, yRim);
    const n = vn(x * .0042, 8.3) * .52 + vn2(x * .013, 2.1) * .3 + vn3(x * .041, 5.7) * .18;
    const crest = smoothstep01((n - .34) / .42) * (16 + 26 * vn2(x * .0071, 91) + 10 * vn3(x * .05, 17));
    const front = landscape.propertyToWorld(x, yRim - 30, { x: 0, z: 0 });
    const back = landscape.propertyToWorld(x, yRim + 26, { x: 0, z: 0 });
    // The foot goes under the real slope below the face, never above it.
    const foot = Math.min(h - 7, landscape.heightAtProperty(x, yRim - 30) - 3);
    return { front: [front.x, foot, front.z], topFront: [front.x, h + crest, front.z], topBack: [back.x, h + crest - 3, back.z] };
  };
  let prev = at(from);
  for (let x = from + station, i = 1; x <= to; x += station, i++) {
    const next = at(x), tone = basalt[i % basalt.length], capTone = cap[(i + 1) % cap.length];
    // The face toward the canyon, then the broken top running back to the plateau.
    // Wound to face north and up: the other way round the cliff is culled and
    // only the underside of its cap shows, a ribbon hanging in the sky.
    emit([prev.front, next.topFront, next.front], tone, .93 + (i % 3) * .04);
    emit([prev.front, prev.topFront, next.topFront], tone, .88 + (i % 2) * .07);
    emit([prev.topFront, next.topBack, next.topFront], capTone, .98);
    emit([prev.topFront, prev.topBack, next.topBack], capTone, .9);
    prev = next;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals(); geometry.computeBoundingSphere();
  geometry.userData = { kind: 'chukar-far-rim-crest', triangles: positions.length / 9 };
  return geometry;
}

/** Far terrain merges into blocks of this many tiles a side: a bigger ground
 * would otherwise spend a draw on every distant tile. */
const FAR_BLOCK = 3;
/** The far blocks sit this far (m) below the near tiles, so a near tile
 * drawn over its block always wins without fighting it for depth. */
const FAR_SINK = .15;

/** The entire ridge uses the authoritative property heightfield. Near detail
 * follows the hunter; the far surface is a few merged blocks. */
export class ChukarTerrain {
  private tiles:{near:THREE.Mesh;x:number;z:number}[]=[];
  private far:THREE.Mesh[]=[];
  private distant:THREE.Mesh[]=[];
  private material=new THREE.MeshLambertMaterial({vertexColors:true});
  private nearDistance=170;
  private detail:{near:number;far:number}=CHUKAR_GROUND_DETAIL.high;
  private texture?:THREE.Texture;
  private river?:THREE.Mesh;
  private painted:PaintedGround|null=null;
  constructor(private landscape:LandscapeModel){}
  async init(ctx:Ctx):Promise<void> {
    this.texture=await new THREE.TextureLoader().loadAsync(`${import.meta.env.BASE_URL}textures/terrain/chukar-dry-ground.webp`);
    this.texture.wrapS=this.texture.wrapT=THREE.RepeatWrapping;this.texture.anisotropy=4;
    applyScreeDetail(this.material,this.landscape,this.texture);
    const detail=CHUKAR_GROUND_DETAIL[ctx.quality];this.detail=detail;
    this.nearDistance=detail.range;
    // Spend detail on nearby plant silhouettes. The footpath and plants use
    // these exact divisions and the same near-distance switch.
    const blocks=new Map<string,THREE.BufferGeometry[]>(),world=this.landscape.area.world;
    for(const tile of quailGroundTiles(this.landscape)) {
      const near=new THREE.Mesh(buildQuailTerrainGeometry(this.landscape,tile.x,tile.y,tile.width,tile.depth,detail.near,paint),this.material);
      near.name='Chukar near terrain';near.receiveShadow=true;
      this.tiles.push({near,x:tile.centerX,z:tile.centerZ});ctx.scene.add(near);
      // The far form of each tile is exactly the per-tile grid, merged by block.
      const key=`${Math.floor((tile.x-world.x)/(QUAIL_TERRAIN_TILE*FAR_BLOCK))},${Math.floor((tile.y-world.y)/(QUAIL_TERRAIN_TILE*FAR_BLOCK))}`;
      (blocks.get(key)??blocks.set(key,[]).get(key)!).push(buildQuailTerrainGeometry(this.landscape,tile.x,tile.y,tile.width,tile.depth,detail.far,paint));
    }
    for(const parts of blocks.values()){
      const geometry=mergeGeometries(parts)!;
      for(const part of parts)part.dispose();
      geometry.translate(0,-FAR_SINK,0);geometry.computeBoundingSphere();
      const mesh=new THREE.Mesh(geometry,this.material);mesh.name='Chukar distant terrain';mesh.receiveShadow=true;
      this.far.push(mesh);ctx.scene.add(mesh);
    }
    chukarHorizonStrips(this.landscape.area.world).forEach(([x,y,w,h],i)=>{
      let geometry=buildChukarHorizonGeometry(this.landscape,x,y,w,h,detail.horizonSpacing);
      // The broken rimrock crest is welded into the south horizon strip, so
      // it adds silhouette and no draw call or material of its own.
      if(i===1){
        const crest=buildChukarFarRimGeometry(this.landscape), merged=mergeGeometries([geometry,crest]);
        if(merged){geometry.dispose();crest.dispose();geometry=merged;} else { geometry.dispose(); geometry=buildChukarHorizonGeometry(this.landscape,x,y,w,h,detail.horizonSpacing); }
      }
      const mesh=new THREE.Mesh(geometry,this.material);
      mesh.name='Chukar beyond property';this.distant.push(mesh);ctx.scene.add(mesh);
    });
    this.river=createChukarRiver(this.landscape);ctx.scene.add(this.river);
    this.painted=PaintedGround.over(ctx,this.material,[...this.tiles.map(tile=>tile.near),...this.distant],[...this.far,...this.distant],this.nearDistance);
    this.update(ctx);
  }
  /** The drawn ground under a point, as a viewer at (viewX, viewZ) sees it. */
  surfaceHeightAt(x:number,z:number,viewX:number,viewZ:number):number {
    return drawnQuailGroundHeight(this.landscape,x,z,viewX,viewZ,this.nearDistance,()=>this.detail,FAR_SINK);
  }
  update(ctx:Ctx):void {
    for(const tile of this.tiles)tile.near.visible=quailGroundUsesNear(tile.x,tile.z,viewCamera(ctx).position.x,viewCamera(ctx).position.z,this.nearDistance);
    this.painted?.update(ctx);
  }
  dispose(ctx:Ctx):void {
    this.painted?.dispose();this.painted=null;
    for(const mesh of [...this.tiles.map(tile=>tile.near),...this.far,...this.distant]){ctx.scene.remove(mesh);mesh.geometry.dispose();}
    if(this.river){ctx.scene.remove(this.river);this.river.geometry.dispose();(this.river.material as THREE.Material).dispose();this.river=undefined;}
    this.texture?.dispose();this.material.dispose();this.tiles.length=0;this.far.length=0;this.distant.length=0;
  }
}
