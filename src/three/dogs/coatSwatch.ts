/**
 * Small CSS swatches for coat choices, drawn from the same palette the 3D
 * dogs use so a chip reads like the dog it selects.
 */
import { isGspCoatId } from './germanShorthairedPointer';
import { smoothAppearance } from './coatFamilies';
import { brittanyAppearance, isBrittanyCoatId } from './brittany';
import { isEnglishPointerCoatId } from './englishPointer';
import { isVizslaCoatId } from './vizsla';
import { englishSetterAppearance, isEnglishSetterCoatId } from './englishSetter';
import { griffonAppearance, isGriffonCoatId } from './griffon';
import { englishCockerAppearance, isEnglishCockerCoatId } from './englishCocker';

const hex = (value: number) => `#${value.toString(16).padStart(6, '0')}`;

/** A CSS `background` value for a round coat chip. */
export function coatSwatch(coatId: string): string {
  if (isVizslaCoatId(coatId)) {
    const a = smoothAppearance(coatId);
    return `radial-gradient(circle at 35% 30%, ${hex(a.ground)}, ${hex(a.primary)} 55%, ${hex(a.primaryDeep)})`;
  }
  if (isGspCoatId(coatId) || isEnglishPointerCoatId(coatId)) {
    const a = smoothAppearance(coatId), base = hex(a.ground), mark = hex(a.primary);
    if (a.pattern === 'solid') return `radial-gradient(circle at 35% 30%, ${hex(0x7a4c3e)}, ${mark} 55%, ${hex(a.primaryDeep)})`;
    if (a.pattern === 'patched') return `radial-gradient(circle at 30% 32%, ${mark} 0 28%, transparent 29%), radial-gradient(circle at 76% 70%, ${mark} 0 22%, transparent 23%), radial-gradient(circle at 50% 50%, ${base}, ${hex(a.groundDim)})`;
    return `radial-gradient(circle at 28% 30%, ${mark} 0 24%, transparent 25%), radial-gradient(${mark} 1.2px, transparent 1.6px) 0 0 / 5px 5px, radial-gradient(circle at 50% 50%, ${base}, ${hex(a.groundDim)})`;
  }
  if (isEnglishSetterCoatId(coatId)) {
    const a = englishSetterAppearance(coatId), base = hex(a.ground), mark = hex(a.primary);
    const tan = a.tanPoint ? `radial-gradient(circle at 66% 72%, ${hex(a.tanPoint)} 0 14%, transparent 15%), ` : '';
    return `${tan}radial-gradient(circle at 30% 30%, ${mark} 0 26%, transparent 27%), radial-gradient(${mark} 1px, transparent 1.5px) 1px 2px / 6px 6px, radial-gradient(circle at 50% 50%, ${base}, ${hex(a.groundDim)})`;
  }
  if (isBrittanyCoatId(coatId)) {
    const a = brittanyAppearance(coatId), base = hex(a.ground), mark = hex(a.primary), flecks = a.pattern === 'roan' ? `radial-gradient(${mark} 1px, transparent 1.4px) 0 0 / 4px 4px, ` : '';
    return `radial-gradient(circle at 34% 34%, ${mark} 0 36%, transparent 37%), radial-gradient(circle at 82% 74%, ${mark} 0 16%, transparent 17%), ${flecks}radial-gradient(circle at 50% 50%, ${base}, ${hex(a.groundDim)})`;
  }
  if (isEnglishCockerCoatId(coatId)) {
    const a = englishCockerAppearance(coatId), mark = hex(a.primary);
    if (a.pattern === 'solid') return `radial-gradient(circle at 35% 30%, ${hex(a.ground)}, ${mark} 50%, ${hex(a.primaryDeep)})`;
    return `radial-gradient(circle at 30% 30%, ${mark} 0 30%, transparent 31%), radial-gradient(${mark} 1px, transparent 1.4px) 0 0 / 3.5px 3.5px, radial-gradient(circle at 50% 50%, ${hex(a.ground)}, ${hex(a.groundDim)})`;
  }
  if (isGriffonCoatId(coatId)) {
    // A brown patch on grizzled steel gray: pale and brown hairs through gray.
    const a = griffonAppearance(coatId), mark = hex(a.primary);
    return `radial-gradient(circle at 30% 30%, ${mark} 0 27%, transparent 28%), radial-gradient(${hex(a.grizzle)} .9px, transparent 1.3px) 0 0 / 4px 4px, radial-gradient(${mark} .9px, transparent 1.3px) 2px 2px / 4px 4px, radial-gradient(circle at 50% 50%, ${hex(a.ground)}, ${hex(a.groundDim)})`;
  }
  return 'radial-gradient(circle, #cfc6b0, #8d8570)';
}
