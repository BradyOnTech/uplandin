import { describe, expect, it } from 'vitest';
import {
  PREVIEW_SUBJECT, previewFraming, previewGroundHeight, previewLayout,
} from '../src/three/dogPreview';

const tanHalf = (fov: number) => Math.tan(fov * Math.PI / 360);

describe('dog portrait framing', () => {
  it('fills the 720p preparation stage with a grounded, eye-level subject', () => {
    const framing = previewFraming(472 / 421, 1);
    const tan = tanHalf(framing.fov);
    const heightFill = PREVIEW_SUBJECT.height / (2 * framing.distance * tan);
    const widthFill = PREVIEW_SUBJECT.width / (2 * framing.distance * tan * (472 / 421));
    expect(framing.fov).toBe(28);
    expect(framing.distance).toBeGreaterThan(2.2);
    expect(framing.distance).toBeLessThan(3.3);
    expect(heightFill).toBeGreaterThan(.5);
    expect(heightFill).toBeLessThanOrEqual(.6);
    expect(widthFill).toBeLessThanOrEqual(.84);
    expect(framing.targetY).toBe(.375);
    expect(framing.targetZ).toBe(-.02);
    const length = Math.hypot(...framing.direction);
    expect(length).toBeCloseTo(1, 6);
    // Low, near eye-level camera keeps the horizon and sky in the portrait.
    expect(framing.direction[1]).toBeGreaterThan(.05);
    expect(framing.direction[1]).toBeLessThan(.2);
    expect(framing.direction[0]).toBeGreaterThan(.5);
    expect(framing.direction[2]).toBeGreaterThan(.4);
  });

  it('pulls back on a narrow phone stage so the whole dog stays in frame', () => {
    const wide = previewFraming(1.12, 1);
    const phone = previewFraming(.42, 1);
    const tan = tanHalf(phone.fov);
    expect(phone.distance).toBeGreaterThan(wide.distance);
    expect(phone.distance).toBeLessThanOrEqual(PREVIEW_SUBJECT.maxDistance);
    // The horizontal requirement scales below 0.55 aspect; an even narrower
    // panel keeps the whole dog inside its width.
    const widthFill = PREVIEW_SUBJECT.width / (2 * phone.distance * tan * .42);
    expect(widthFill).toBeLessThanOrEqual(.84);
    expect(widthFill).toBeGreaterThan(.55);
    const heightFill = PREVIEW_SUBJECT.height / (2 * phone.distance * tan);
    expect(heightFill).toBeLessThan(.55);
  });

  it('keeps compare panels safe side by side on wide stages and stacked on tall ones', () => {
    const wide = previewLayout(472, 421, 2);
    expect(wide.across).toBe(true);
    expect(wide.panels).toHaveLength(2);
    expect(wide.panels[0].left).toBe(0);
    expect(wide.panels[1].left).toBe(wide.panels[0].width);
    expect(wide.panels[0].width + wide.panels[1].width).toBe(472);
    expect(wide.panels.every(panel => panel.height === 421 && panel.bottom === 0)).toBe(true);
    const compare = previewFraming(wide.panels[0].aspect, 2);
    expect(compare.distance).toBeGreaterThan(previewFraming(472 / 421, 1).distance);
    const widthFill = PREVIEW_SUBJECT.width / (2 * compare.distance * tanHalf(compare.fov) * wide.panels[0].aspect);
    expect(widthFill).toBeLessThanOrEqual(.85);
    expect(widthFill).toBeGreaterThan(.66);

    const tall = previewLayout(166, 360, 2);
    expect(tall.across).toBe(false);
    expect(tall.panels.map(panel => panel.height)).toEqual([180, 180]);
    expect(tall.panels[0].bottom).toBe(180);
    expect(tall.panels[1].bottom).toBe(0);
    expect(tall.panels.every(panel => panel.width === 166)).toBe(true);
  });

  it('handles single panels, odd splits and invalid sizes without holes', () => {
    const single = previewLayout(300, 200, 1);
    expect(single.across).toBe(true);
    expect(single.panels).toEqual([{ left: 0, bottom: 0, width: 300, height: 200, aspect: 1.5 }]);
    const odd = previewLayout(301, 200, 2);
    expect(odd.panels[0].width + odd.panels[1].width).toBe(301);
    const bad = previewFraming(Number.NaN, 1);
    expect(Number.isFinite(bad.distance)).toBe(true);
    expect(bad.distance).toBeGreaterThan(1.4);
    expect(previewLayout(-10, 0, 0).panels).toHaveLength(1);
  });

  it('shrinks and lifts the subject on short landscape stages so buttons stay clear', () => {
    const tall = previewFraming(5.2, 1, 420);
    const short = previewFraming(5.2, 1, 150);
    const heightFill = PREVIEW_SUBJECT.height / (2 * short.distance * tanHalf(short.fov));
    expect(heightFill).toBeLessThan(.45);
    expect(heightFill).toBeGreaterThan(.34);
    expect(short.targetY).toBeLessThan(tall.targetY);
    // At 150 px high the dog sits between the label strip and pose bar.
    const projectedCenterFromTop = (() => {
      const visible = 2 * short.distance * Math.tan(short.fov * Math.PI / 360);
      return .5 - (.39 - short.targetY) / visible;
    })();
    expect(projectedCenterFromTop - heightFill / 2).toBeGreaterThan(.14);
    expect(projectedCenterFromTop + heightFill / 2).toBeLessThan(.62);
  });
});

// Project the standing dog's crown and paws through the preview camera so
// overlay bands can be guarded geometrically without a browser.
function projectedSubjectBounds(aspect: number, count: number, panelHeight: number) {
  const framing = previewFraming(aspect, count, panelHeight);
  const dir = framing.direction;
  const cam = [
    dir[0] * framing.distance,
    framing.targetY + dir[1] * framing.distance,
    framing.targetZ + dir[2] * framing.distance,
  ];
  const fw = [-dir[0], -dir[1], -dir[2]];
  const rightLen = Math.hypot(-fw[2], fw[0]);
  const right = [-fw[2] / rightLen, 0, fw[0] / rightLen];
  const up = [
    right[1] * fw[2] - right[2] * fw[1],
    right[2] * fw[0] - right[0] * fw[2],
    right[0] * fw[1] - right[1] * fw[0],
  ];
  const tan = tanHalf(framing.fov);
  const yFromTop = (worldY: number, worldZ = 0) => {
    const v = [-cam[0], worldY - cam[1], worldZ - cam[2]];
    const depth = v[0] * fw[0] + v[1] * fw[1] + v[2] * fw[2];
    const ndcY = (v[0] * up[0] + v[1] * up[1] + v[2] * up[2]) / (depth * tan);
    return ((1 - ndcY) / 2) * panelHeight;
  };
  return { top: yFromTop(.764), bottom: yFromTop(0) };
}

describe('dog portrait overlay clearance', () => {
  it('keeps the name band above the standing dog across desktop, phone and landscape stages', () => {
    const cases = [
      { name: 'desktop', aspect: 474 / 406, count: 1, height: 406, bandBottom: 66 },
      { name: 'desktop brace', aspect: 237 / 406, count: 2, height: 406, bandBottom: 66 },
      { name: 'phone single', aspect: 338 / 219, count: 1, height: 219, bandBottom: 29 },
      { name: 'phone brace', aspect: 166 / 219, count: 2, height: 219, bandBottom: 29 },
      { name: 'landscape 844', aspect: 304 / 200, count: 1, height: 200, bandBottom: 29 },
      { name: 'landscape 740', aspect: 256 / 200, count: 1, height: 200, bandBottom: 29 },
      // Banner-open shallow landscape shrinks the stage to ~149 px; the slim
      // overlay band must stay above the standing crown.
      { name: 'landscape 740 banner open', aspect: 256 / 149, count: 1, height: 149, bandBottom: 18 },
      { name: 'landscape 844 banner open', aspect: 304 / 149, count: 1, height: 149, bandBottom: 18 },
    ];
    for (const item of cases) {
      const bounds = projectedSubjectBounds(item.aspect, item.count, item.height);
      expect(bounds.top - item.bandBottom, item.name).toBeGreaterThanOrEqual(5);
      expect(bounds.bottom, item.name).toBeLessThan(item.height - 15);
    }
  });
});

describe('dog portrait ground', () => {
  it('keeps a level clearing under the paws and hills beyond it', () => {
    for (const [x, z] of [[0, 0], [1.1, 0], [-1.4, 1.3], [1.8, -1.2]]) {
      expect(Math.hypot(x, z)).toBeLessThanOrEqual(2.2);
      expect(previewGroundHeight(x, z)).toBe(0);
    }
    const beyond = previewGroundHeight(3.2, 0);
    expect(Math.abs(beyond)).toBeLessThan(.08);
    expect(Number.isFinite(beyond)).toBe(true);
    const far = Array.from({ length: 16 }, (_, i) => {
      const a = i / 16 * Math.PI * 2;
      return previewGroundHeight(Math.cos(a) * 46, Math.sin(a) * 46);
    });
    expect(Math.max(...far)).toBeGreaterThan(1.2);
    expect(new Set(far.map(value => value.toFixed(2))).size).toBeGreaterThan(4);
    expect(previewGroundHeight(Number.NaN, 0)).toBe(0);
  });
});
