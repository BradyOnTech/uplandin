import { expect, it } from 'vitest';
import { getArea } from '../src/game/areas';
import { LandscapeModel } from '../src/game/landscape';
import { buildChukarFarRimGeometry } from '../src/three/subsystems/chukarTerrain';

it('turns the far canyon crest toward the hunter and seats its foot in the ground', () => {
  const landscape = new LandscapeModel(getArea('chukar-ridge')), geometry = buildChukarFarRimGeometry(landscape);
  const position = geometry.getAttribute('position'), normal = geometry.getAttribute('normal');
  const world = landscape.area.world, home = landscape.propertyToWorld(world.x + world.w / 2, world.y + world.h / 2, { x: 0, z: 0 });
  let floating = 0;
  for (let i = 0; i < position.count; i += 3) {
    const face = (i / 3) % 4;
    if (face < 2) expect(normal.getZ(i) * Math.sign(home.z - position.getZ(i))).toBeGreaterThan(0);
    else expect(normal.getY(i)).toBeGreaterThan(0);
    if (face === 0) if (position.getY(i) > landscape.heightAtWorld(position.getX(i), position.getZ(i))) floating++;
  }
  expect(floating).toBe(0);
  geometry.dispose();
});
