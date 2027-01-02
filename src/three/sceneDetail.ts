import * as THREE from 'three';

/**
 * What the field is made of at this moment, for a performance recording:
 * each layer's pieces, copies and triangles, at the level of detail it is
 * drawn at, and how much graphics memory it all takes. Walks the scene, so it
 * is asked for every ten seconds and not every frame.
 */
export const LAYER_COLUMNS = ['layer', 'inView', 'shown', 'made', 'copies', 'triangles'] as const;
/** More than this many layers and the smallest are left out. */
const MOST_LAYERS = 70;

/** "Sharptail turf 12,-4" and "Sharptail turf 13,-4" are one layer. */
export const layerName = (name: string): string => name.replace(/-?\d+(?:\.\d+)?(?:\s*,\s*-?\d+(?:\.\d+)?)*/g, '#').trim().slice(0, 48);

const trianglesIn = (geometry: THREE.BufferGeometry): number => {
  const all = geometry.index?.count ?? geometry.getAttribute('position')?.count ?? 0;
  return Math.floor(Math.min(all, geometry.drawRange.count) / 3);
};

/** The layer a piece belongs to: its own name, or the nearest above it. */
export function layerOf(object: THREE.Object3D): string {
  for (let at: THREE.Object3D | null = object; at; at = at.parent) if (at.name) return layerName(at.name);
  return object.type;
}

const frustum = new THREE.Frustum(), view = new THREE.Matrix4();

/**
 * One line a layer, heaviest in view first. A layer planted as copies is told
 * apart by the triangles in each copy, which is its level of detail: near
 * grass and far grass are two lines. `made` counts pieces that exist and
 * `shown` those switched on, so a layer that never appeared says so.
 */
export function layerDetail(scene: THREE.Object3D, camera: THREE.Camera): (string | number)[][] {
  view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  frustum.setFromProjectionMatrix(view, camera.coordinateSystem);
  const layers = new Map<string, number[]>();
  const visit = (object: THREE.Object3D, shown: boolean) => {
    shown &&= object.visible;
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh || (object as THREE.Points).isPoints) {
      const instanced = (mesh as THREE.InstancedMesh).isInstancedMesh ? mesh as THREE.InstancedMesh : null;
      const each = trianglesIn(mesh.geometry), copies = instanced ? instanced.count : 1;
      const key = instanced ? `${layerOf(object)} ×${each}` : layerOf(object);
      let counts = layers.get(key);
      if (!counts) layers.set(key, counts = [0, 0, 0, 0, 0]);
      counts[2]++;
      if (shown && copies > 0) {
        counts[1]++;
        if (!object.frustumCulled || frustum.intersectsObject(object)) { counts[0]++; counts[3] += copies; counts[4] += each * copies; }
      }
    }
    for (const child of object.children) visit(child, shown);
  };
  visit(scene, true);
  return [...layers].sort((a, b) => b[1][4] - a[1][4] || b[1][2] - a[1][2]).slice(0, MOST_LAYERS).map(([name, counts]) => [name, ...counts]);
}

interface Pixels { width?: number; height?: number; depth?: number }
/** About how many bytes a texture takes once the chip has it. */
export function textureBytes(texture: THREE.Texture): number {
  const packed = (texture as THREE.CompressedTexture).isCompressedTexture ? texture.mipmaps as { data?: ArrayBufferView }[] | undefined : undefined;
  if (packed?.length) return packed.reduce((sum, level) => sum + (level.data?.byteLength ?? 0), 0);
  const image = texture.image as Pixels | undefined;
  const channels = texture.format === THREE.RedFormat ? 1 : texture.format === THREE.RGFormat ? 2 : 4;
  const deep = texture.type === THREE.FloatType ? 4 : texture.type === THREE.HalfFloatType ? 2 : 1;
  return Math.round((image?.width ?? 0) * (image?.height ?? 0) * (image?.depth ?? 1) * channels * deep * (texture.generateMipmaps ? 4 / 3 : 1));
}

/** Graphics memory by what uses it, in MB. An estimate: no browser will say.
 * Most of the field's textures are added to its shaders as they are built, so
 * the renderer is asked what each material ended up with. */
export function memoryDetail(scene: THREE.Object3D, renderer?: Pick<THREE.WebGLRenderer, 'properties'>) {
  const geometries = new Set<THREE.BufferGeometry>(), textures = new Map<THREE.Texture, string>(), materials = new Set<THREE.Material>();
  let instances = 0, shadows = 0;
  const take = (value: unknown, owner: string) => { if (value instanceof THREE.Texture && !textures.has(value)) textures.set(value, owner); };
  scene.traverse(object => {
    const mesh = object as THREE.Mesh;
    if (mesh.geometry?.isBufferGeometry) geometries.add(mesh.geometry);
    if ((mesh as THREE.InstancedMesh).isInstancedMesh) instances += (mesh as THREE.InstancedMesh).instanceMatrix.array.byteLength + ((mesh as THREE.InstancedMesh).instanceColor?.array.byteLength ?? 0);
    for (const material of mesh.material ? [mesh.material].flat() : []) {
      if (materials.has(material)) continue;
      materials.add(material);
      const owner = layerOf(object);
      for (const value of Object.values(material)) take(value, owner);
      const built = (renderer?.properties.get(material) as { uniforms?: Record<string, THREE.IUniform> } | undefined)?.uniforms;
      for (const uniform of [...Object.values((material as THREE.ShaderMaterial).uniforms ?? {}), ...Object.values(built ?? {})]) for (const value of [uniform?.value].flat()) take(value, owner);
    }
    const shadow = (object as THREE.DirectionalLight).shadow;
    if (shadow?.map) shadows += shadow.map.width * shadow.map.height * 4;
  });
  const mb = (bytes: number) => Number((bytes / 1048576).toFixed(1));
  let vertices = 0, pictures = 0;
  const buffers = new Set<ArrayBufferLike>();
  for (const geometry of geometries) for (const attribute of [geometry.index, ...Object.values(geometry.attributes)]) {
    const array = (attribute as THREE.BufferAttribute | null)?.array;
    if (array && !buffers.has(array.buffer)) { buffers.add(array.buffer); vertices += array.byteLength; }
  }
  const sizes = [...textures].map(([texture, owner]) => {
    const bytes = textureBytes(texture), image = texture.image as Pixels | undefined;
    pictures += bytes;
    return { bytes, text: `${layerName(texture.name) || owner} ${image?.width ?? '?'}×${image?.height ?? '?'}${(texture as THREE.CompressedTexture).isCompressedTexture ? ' packed' : ''}` };
  }).sort((a, b) => b.bytes - a.bytes);
  return { texturesMB: mb(pictures), geometryMB: mb(vertices), copiesMB: mb(instances), shadowsMB: mb(shadows),
    textures: textures.size, geometries: geometries.size, materials: materials.size,
    largest: sizes.slice(0, 12).map(({ bytes, text }) => [text, mb(bytes)] as [string, number]) };
}

/** What the browser's graphics can do, and what it agreed to. */
export function graphicsLimits(renderer: THREE.WebGLRenderer) {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  return {
    samples: gl.getParameter(gl.SAMPLES) as number, maxTexture: renderer.capabilities.maxTextureSize, precision: renderer.capabilities.precision,
    anisotropy: renderer.capabilities.getMaxAnisotropy(), pixelRatio: Number(renderer.getPixelRatio().toFixed(2)),
    packing: (gl.getSupportedExtensions() ?? []).filter(name => /compressed_texture/.test(name)).map(name => name.replace(/^.*compressed_texture_/, '')),
  };
}
