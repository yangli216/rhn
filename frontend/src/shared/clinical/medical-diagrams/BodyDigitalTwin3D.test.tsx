import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ANATOMY_DATA } from './bodyAnatomyData';
import { BODY_3D_ANATOMY_MAP, buildSciaticCurvePoints, resolveAnatomy3DAnchor } from './body3dAnatomyMap';
import { BodyDigitalTwin3D } from './BodyDigitalTwin3D';

describe('BodyDigitalTwin3D & anatomy map', () => {
  it('maps all 25 anatomical parts with valid finite coordinates and anatomical laterality signs', () => {
    const keys = Object.keys(ANATOMY_DATA);
    expect(keys.length).toBeGreaterThanOrEqual(25);
    for (const partId of keys) {
      const entry = BODY_3D_ANATOMY_MAP[partId];
      expect(entry).toBeDefined();
      for (const n of entry.anchor) expect(Number.isFinite(n)).toBe(true);
      expect(Number.isFinite(entry.camera.distance)).toBe(true);
    }

    // Anatomical left maps to +X, anatomical right maps to -X
    expect(resolveAnatomy3DAnchor('gluteal', 'left')[0]).toBeGreaterThan(0);
    expect(resolveAnatomy3DAnchor('gluteal', 'right')[0]).toBeLessThan(0);

    const leftCurve = buildSciaticCurvePoints('left', true);
    const rightCurve = buildSciaticCurvePoints('right', false);
    expect(leftCurve.length).toBeGreaterThan(rightCurve.length);
    expect(leftCurve.every((pt) => pt[0] > 0)).toBe(true);
    expect(rightCurve.every((pt) => pt[0] < 0)).toBe(true);
    expect(leftCurve[0][2]).toBeLessThan(0);

    // Sub-site refinement places plantar/foot findings on the foot rather than the knee
    const rightFoot = resolveAnatomy3DAnchor('lower_limbs', 'right', 'female', '右足脱皮伴瘙痒 右足底、足后跟及足趾间脱皮伴瘙痒');
    const rightKnee = resolveAnatomy3DAnchor('lower_limbs', 'right', 'female', '右膝关节疼痛');
    expect(rightFoot[0]).toBeLessThan(0);
    expect(rightFoot[1]).toBeLessThan(0.1);
    expect(rightKnee[1]).toBeCloseTo(0.48, 2);
  });

  it('falls back seamlessly to 2D BodyDiagramSelector in headless environments without WebGL', () => {
    render(
      <BodyDigitalTwin3D
        profile="male"
        value="gluteal"
        lesionIds={['gluteal']}
        hideStrip
      />,
    );
    expect(screen.getByTestId('body-3d-fallback-2d')).toBeInTheDocument();
    expect(screen.getByTestId('body-profile-locked')).toHaveTextContent('患者模型：男性');
  });
});
