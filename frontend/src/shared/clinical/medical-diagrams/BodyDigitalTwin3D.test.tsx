import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ANATOMY_DATA } from './bodyAnatomyData';
import * as anatomy from './body3dAnatomyMap';
import { createFindingUniforms, setFindingUniforms, hasSolidSymbol } from './body3dFindings';
import type { Body3DSceneOptions, ProjectedCallout3D } from './body3dScene';
import {
  BODY_3D_ANATOMY_MAP,
  BODY_3D_MODEL_ORIENTATION,
  buildSciaticCurvePoints,
  resolveAnatomy3DAnchor,
  resolveAnatomy3DCamera,
  resolveFullBodyCamera,
  resolveSelectionCamera,
} from './body3dAnatomyMap';
import { BodyDigitalTwin3D, layoutProjectedCallouts } from './BodyDigitalTwin3D';

let project: Body3DSceneOptions['onProjectCallouts'];
vi.mock('./body3dScene', () => ({
  BodyDigitalTwinScene: class {
    constructor(options: Body3DSceneOptions) {
      project = options.onProjectCallouts;
      options.onModelReady?.();
    }
    updateClinicalState() {}
    dispose() { project = undefined; }
  },
}));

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

  it('keeps the whole figure framed at the same scale across profiles and viewpoints', () => {
    const adult = resolveFullBodyCamera('male');
    for (const profile of ['male', 'female', 'child'] as const) {
      const scale = BODY_3D_MODEL_ORIENTATION[profile].targetHeight / BODY_3D_MODEL_ORIENTATION.male.targetHeight;
      const full = resolveFullBodyCamera(profile);
      expect(full.targetY).toBeCloseTo(adult.targetY * scale);
      expect(full.distance).toBeCloseTo(adult.distance * scale);
      expect(full.elevation).toBeCloseTo(adult.elevation * scale);
      expect(resolveFullBodyCamera(profile, 'front')).toEqual({ ...full, azimuth: 0 });
      expect(resolveFullBodyCamera(profile, 'back')).toEqual({ ...full, azimuth: Math.PI });
      expect(resolveAnatomy3DCamera(undefined, 'midline', profile)).toEqual(full);
      expect(resolveAnatomy3DCamera('heart', 'midline', profile).distance).toBeLessThan(full.distance);
    }
  });

  it('uses close-ups only for manual internal selections in X-ray mode', () => {
    for (const profile of ['male', 'female', 'child'] as const) {
      for (const meta of Object.values(BODY_3D_ANATOMY_MAP)) {
        const clinical = resolveAnatomy3DCamera(meta.partId, 'bilateral', profile);
        const selected = resolveSelectionCamera(meta.partId, profile, true);
        expect(resolveSelectionCamera(meta.partId, profile, false)).toEqual(clinical);
        if (meta.isInternal) {
          expect(selected.distance).toBeLessThan(clinical.distance);
          expect(selected.distance).toBeGreaterThan(0.5);
          expect(selected.targetY).toBeCloseTo(resolveAnatomy3DAnchor(meta.partId, 'midline', profile)[1]);
          expect(selected.azimuth).toBe(clinical.azimuth);
        } else {
          expect(selected).toEqual(clinical);
        }
      }
    }
    expect(resolveSelectionCamera('heart', 'child', true).targetX).toBeCloseTo(0.033 * 0.86);
    expect(resolveSelectionCamera('lungs', 'male', true).targetX).toBe(0);
  });

  it('keeps the overview toggle stable during resize and gives clinical findings priority', () => {
    vi.spyOn(anatomy, 'isWebGLAvailable').mockReturnValueOnce(true);
    const handlers = { onSelect: vi.fn(), onClearSelection: vi.fn() };
    const { rerender } = render(<BodyDigitalTwin3D {...handlers} />);
    fireEvent.click(screen.getByRole('button', { name: '透视' }));
    const toggle = screen.getByRole('button', { name: '器官名' });
    expect(toggle).toBeDisabled();
    const showHeart = () => project?.([], [{ partId: 'heart', x: 240, y: 150, side: 'right', row: 1 }]);
    act(showHeart);
    expect(toggle).toBeEnabled();
    fireEvent.click(toggle);
    expect(screen.queryByRole('button', { name: '心脏' })).toBeNull();
    fireEvent.click(toggle);
    act(() => project?.([], []));
    expect(screen.getByRole('button', { name: '器官名' })).toBe(toggle);
    expect(toggle).toBeDisabled();
    act(showHeart);
    fireEvent.click(screen.getByRole('button', { name: '心脏' }));
    expect(handlers.onSelect).toHaveBeenCalledWith(expect.objectContaining({ partId: 'heart' }));
    rerender(<BodyDigitalTwin3D {...handlers} value="heart" />);
    fireEvent.click(screen.getByRole('button', { name: '全身' }));
    expect(handlers.onClearSelection).toHaveBeenCalledOnce();
    rerender(<BodyDigitalTwin3D {...handlers} lesionIds={['lungs']} />);
    expect(screen.queryByRole('button', { name: /器官名|心脏|全身/ })).toBeNull();
  });

  it('does not offer 3D when the browser can provide only a WebGL 1 context', () => {
    const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.stubGlobal('WebGL2RenderingContext', class {});
    try {
      expect(anatomy.isWebGLAvailable()).toBe(false);
      expect(context.mock.calls).toEqual([['webgl2']]);
    } finally {
      context.mockRestore();
      vi.unstubAllGlobals();
    }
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


describe('临床定位与逐条聚焦', () => {
  const first: ProjectedCallout3D = {
    id: 'one', tone: 'lesion', targetId: 'lungs', kind: 'nodule', laterality: 'right', subSite: '上叶',
    title: '右肺上叶结节', sizeText: '6mm', evidence: 'report', x: 172, y: 153, visible: true,
  };
  const second: ProjectedCallout3D = {
    ...first, id: 'two', title: '左肺下叶结节', laterality: 'left', subSite: '下叶', sizeText: '8mm', x: 227, y: 201,
  };
  it('switches between sites on the same organ even when no projected card fits', () => {
    vi.spyOn(anatomy, 'isWebGLAvailable').mockReturnValueOnce(true);
    const { rerender } = render(<BodyDigitalTwin3D findings3D={[first, second]} />);
    const nav = screen.getByRole('group', { name: '定位记录' });
    expect(nav).toHaveTextContent('报告 · 右侧 · 6mm');
    fireEvent.click(screen.getByRole('button', { name: '下一条定位' }));
    expect(nav).toHaveTextContent('左肺下叶结节');
    expect(nav).toHaveTextContent('左侧 · 8mm');
    fireEvent.click(screen.getByRole('button', { name: '总览' }));
    expect(nav).toHaveTextContent('右肺上叶结节');
    rerender(<BodyDigitalTwin3D findings3D={[{ ...first, laterality: 'unknown' }]} />);
    expect(nav).toHaveTextContent('侧别待核');
    rerender(<BodyDigitalTwin3D findings3D={[{ ...second, tone: 'calm' }]} />);
    expect(screen.queryByRole('group', { name: '定位记录' })).toBeNull();
  });
  it('does not paint an unverified lesion or leak a right-side mark to the left organ', () => {
    const uniforms = createFindingUniforms();
    setFindingUniforms(uniforms, [first, second], 'right');
    expect(uniforms.siteCount.value).toBe(1);
    expect(uniforms.sites.value[0].x).toBeLessThan(0);
    setFindingUniforms(uniforms, [{ ...first, laterality: 'unknown' }, { ...second, tone: 'calm' }], 'left');
    expect(uniforms.siteCount.value).toBe(0);
    expect(hasSolidSymbol(first)).toBe(true);
    expect(hasSolidSymbol({ ...first, evidence: 'suspected' })).toBe(false);
    expect(hasSolidSymbol({ ...first, evidence: 'symptom' })).toBe(false);
  });
  it('keeps narrow cards clear of markers and leaves room for the navigator', () => {
    const cards = layoutProjectedCallouts([first, second], 410, 480);
    expect(cards).toHaveLength(2);
    for (const card of cards) {
      expect(card.boxY + 62).toBeLessThanOrEqual(406);
      for (const pt of [first, second]) {
        expect(pt.x < card.boxX || pt.x > card.boxX + card.boxWidth || pt.y < card.boxY || pt.y > card.boxY + 62).toBe(true);
      }
    }
  });
});
