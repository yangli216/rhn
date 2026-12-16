import { describe, expect, it } from 'vitest';
import {
  resolveAnatomy3DAnchor as anchor,
  resolveAnatomy3DCamera,
  resolveAnatomy3DHotspotPositions as hotspots,
  resolveFindingCamera,
} from './body3dAnatomyMap';
import type { Diagram3DFinding } from './types';

const finding: Diagram3DFinding = {
  id: 'a', targetId: 'lungs', tone: 'lesion', laterality: 'right', title: '结节', subSite: '右肺上叶',
};

describe('逐条发现的解剖分区与近景取景', () => {
  it('分开肺叶，保留原始侧别，结构化子区优先于文字标签', () => {
    const upper = anchor('lungs', 'right', 'female', '右肺上叶');
    const middle = anchor('lungs', 'right', 'female', '中叶');
    const lower = anchor('lungs', 'right', 'female', '右下肺');
    expect(upper[1]).toBeGreaterThan(middle[1]);
    expect(middle[1]).toBeGreaterThan(lower[1]);
    expect(lower[0]).toBeLessThan(0);
    expect(hotspots('lungs', 'left', 'female', '中叶')).toEqual([]);
    const camera = resolveFindingCamera({ ...finding, title: '下叶' }, 'female');
    expect([camera.targetX, camera.targetY, camera.targetZ]).toEqual(upper);
    expect(camera.distance).toBeLessThan(resolveAnatomy3DCamera('lungs', 'right', 'female').distance);
  });

  it('侧别未知不在成对结构上画点，双侧标注可同时进入竖幅视野', () => {
    for (const [targetId, subSite] of [
      ['lungs', '上叶'], ['kidneys', '肾盂'], ['thyroid', '甲状腺'], ['gluteal', '臀部'],
      ['upper_limbs', '手腕'], ['lower_limbs', '膝关节'],
    ]) {
      for (const profile of ['male', 'female', 'child'] as const) {
        expect(hotspots(targetId, 'unknown', profile, subSite)).toEqual([]);
        const both = hotspots(targetId, 'bilateral', profile, subSite);
        expect(both).toHaveLength(2);
        expect(both[0][0]).toBeGreaterThan(0);
        expect(both[1][0]).toBe(-both[0][0]);
        for (const laterality of ['bilateral', 'unknown'] as const) {
          const camera = resolveFindingCamera({ ...finding, targetId, subSite, laterality }, profile);
          const halfWidth = Math.tan(17 * Math.PI / 180) * camera.distance * 460 / 660;
          expect(camera.targetX).toBe(0);
          expect(both[0][0]).toBeLessThan(halfWidth * 0.75);
        }
      }
    }
    expect(hotspots('thyroid', 'midline', 'female', '甲状腺峡部')[0][0]).toBe(0);
    expect(hotspots('unknown', 'left')).toEqual([]);
  });

  it('按不同内脏和体表的子区定位，肾区近景保留背面观察方向', () => {
    for (const [partId, higher, lower] of [
      ['kidneys', '上极', '下极'], ['gallbladder', '胆囊颈部', '胆囊底部'],
      ['stomach', '胃底', '胃窦'], ['abdomen', '右上腹', '右下腹'], ['chest', '胸部上方', '右下胸'],
    ]) {
      expect(anchor(partId, 'right', 'male', higher)[1]).toBeGreaterThan(anchor(partId, 'right', 'male', lower)[1]);
    }
    expect(anchor('liver', 'midline', 'female', '肝左叶')[0]).toBeGreaterThan(0);
    expect(anchor('liver', 'midline', 'female', '右叶')[0]).toBeLessThan(0);
    expect(anchor('intestines', 'midline', 'male', '阑尾')[0]).toBeLessThan(0);
    const kidney = resolveFindingCamera({ ...finding, targetId: 'kidneys', subSite: '右肾盂' }, 'child');
    expect(Math.cos(kidney.azimuth)).toBeLessThan(0);
    expect(kidney.targetX).toBeCloseTo(anchor('kidneys', 'right', 'male', '肾盂')[0] * 0.86);
  });

  it('脚踝不误匹配足部，关节和手指分开定位，放射痛保留整条路径', () => {
    const ankle = anchor('lower_limbs', 'right', 'male', '右脚踝扭伤');
    expect(ankle).toEqual(anchor('lower_limbs', 'right', 'male', '踝关节'));
    expect(ankle[1]).toBeGreaterThan(anchor('lower_limbs', 'right', 'male', '右足底')[1]);
    expect(ankle[0]).toBeLessThan(-0.16);
    const arm = ['肩', '肘', '手腕', '手掌', '手指'].map((site) => anchor('upper_limbs', 'left', 'female', site)[1]);
    expect(arm.every((y, i) => i === 0 || y < arm[i - 1])).toBe(true);
    expect(resolveFindingCamera({ ...finding, targetId: 'lower_limbs', radiationPath: ['gluteal', 'lower_limbs'] }, 'male'))
      .toEqual(resolveAnatomy3DCamera('lower_limbs', 'right', 'male', true));
  });
});
