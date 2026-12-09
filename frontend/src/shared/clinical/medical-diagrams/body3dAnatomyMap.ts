import type { AnatomyLaterality, BodyProfile } from './types';

export interface Anatomy3DCameraPreset {
  /** 水平方位角（弧度）：0 为正前方(+Z)，Math.PI 为正后方(-Z)，>0 偏患者左侧 */
  azimuth: number;
  /** 俯仰高度偏置（米） */
  elevation: number;
  /** 相机距离目标点距离（米） */
  distance: number;
  /** 注视点高度 Y（米） */
  targetY: number;
}

export interface Anatomy3DTargetMeta {
  partId: string;
  /** 在归一化人体空间（脚底 y=0、头顶 y=1.72、正面朝 +Z、解剖左侧 +X）的中心锚点 */
  anchor: [number, number, number];
  /** 支持左右单侧偏移时沿 X 轴的绝对距离（解剖左 +sideOffsetX，解剖右 -sideOffsetX） */
  sideOffsetX: number;
  /** 若需显示在背面，可将标注点略微后移至表面附近 */
  surfaceSide: 'front' | 'back' | 'internal';
  /** 是否为体内深层器官（为 true 时自动开启表皮透视） */
  isInternal: boolean;
  /** 未显式提及左右侧别时的解剖默认侧别 */
  defaultLaterality: AnatomyLaterality;
  camera: Anatomy3DCameraPreset;
}

export interface NormalizedModelOrientation {
  /** 模型在 glTF 导出时的初始旋转（欧拉角 [rx, ry, rz] 弧度）将其纠偏至 Y 轴向上、正面朝 +Z */
  rotation: [number, number, number];
  /** 建议缩放基准身高（米） */
  targetHeight: number;
}

/** 根据 MakeHuman CC0 亚洲人体 GLB 实测几何结构校准后的归一化朝向参数 */
export const BODY_3D_MODEL_ORIENTATION: Record<BodyProfile, NormalizedModelOrientation> = {
  male: { rotation: [0, 0, 0], targetHeight: 1.72 },
  female: { rotation: [0, 0, 0], targetHeight: 1.72 },
  child: { rotation: [0, 0, 0], targetHeight: 1.48 },
};

export const FULL_BODY_CAMERA_PRESET: Anatomy3DCameraPreset = {
  azimuth: 0.10,
  elevation: 0.05,
  distance: 3.18,
  targetY: 0.85,
};

export const BODY_3D_ANATOMY_MAP: Record<string, Anatomy3DTargetMeta> = {
  brain: {
    partId: 'brain',
    anchor: [0, 1.612, 0.014],
    sideOffsetX: 0,
    surfaceSide: 'internal',
    isInternal: true,
    defaultLaterality: 'midline',
    camera: { azimuth: 0.16, elevation: 0.04, distance: 1.52, targetY: 1.48 },
  },
  throat: {
    partId: 'throat',
    anchor: [0, 1.41, 0.012],
    sideOffsetX: 0,
    surfaceSide: 'internal',
    isInternal: true,
    defaultLaterality: 'midline',
    camera: { azimuth: 0.16, elevation: 0.03, distance: 1.65, targetY: 1.38 },
  },
  thyroid: {
    partId: 'thyroid',
    anchor: [0, 1.403, 0.015],
    sideOffsetX: 0,
    surfaceSide: 'internal',
    isInternal: true,
    defaultLaterality: 'midline',
    camera: { azimuth: 0.12, elevation: 0.03, distance: 1.58, targetY: 1.38 },
  },
  lungs: {
    partId: 'lungs',
    anchor: [0, 1.285, 0.008],
    sideOffsetX: 0.058,
    surfaceSide: 'internal',
    isInternal: true,
    defaultLaterality: 'bilateral',
    camera: { azimuth: 0.14, elevation: 0.04, distance: 2.02, targetY: 1.26 },
  },
  heart: {
    partId: 'heart',
    anchor: [0.033, 1.247, 0.018],
    sideOffsetX: 0,
    surfaceSide: 'internal',
    isInternal: true,
    defaultLaterality: 'midline',
    camera: { azimuth: 0.18, elevation: 0.04, distance: 1.98, targetY: 1.24 },
  },
  liver: {
    partId: 'liver',
    anchor: [-0.042, 1.158, 0.022],
    sideOffsetX: 0,
    surfaceSide: 'internal',
    isInternal: true,
    defaultLaterality: 'midline',
    camera: { azimuth: -0.20, elevation: 0.04, distance: 2.10, targetY: 1.15 },
  },
  gallbladder: {
    partId: 'gallbladder',
    anchor: [-0.036, 1.118, 0.036],
    sideOffsetX: 0,
    surfaceSide: 'internal',
    isInternal: true,
    defaultLaterality: 'midline',
    camera: { azimuth: -0.22, elevation: 0.04, distance: 2.05, targetY: 1.13 },
  },
  stomach: {
    partId: 'stomach',
    anchor: [0.042, 1.148, 0.022],
    sideOffsetX: 0,
    surfaceSide: 'internal',
    isInternal: true,
    defaultLaterality: 'midline',
    camera: { azimuth: 0.20, elevation: 0.04, distance: 2.10, targetY: 1.14 },
  },
  spleen: {
    partId: 'spleen',
    anchor: [0.067, 1.143, -0.020],
    sideOffsetX: 0,
    surfaceSide: 'internal',
    isInternal: true,
    defaultLaterality: 'midline',
    camera: { azimuth: 0.52, elevation: 0.04, distance: 2.08, targetY: 1.14 },
  },
  pancreas: {
    partId: 'pancreas',
    anchor: [0.024, 1.075, 0.016],
    sideOffsetX: 0,
    surfaceSide: 'internal',
    isInternal: true,
    defaultLaterality: 'midline',
    camera: { azimuth: 0.14, elevation: 0.04, distance: 2.10, targetY: 1.10 },
  },
  kidneys: {
    partId: 'kidneys',
    anchor: [0, 1.052, -0.015],
    sideOffsetX: 0.058,
    surfaceSide: 'internal',
    isInternal: true,
    defaultLaterality: 'bilateral',
    camera: { azimuth: Math.PI - 0.16, elevation: 0.04, distance: 2.12, targetY: 1.08 },
  },
  intestines: {
    partId: 'intestines',
    anchor: [0, 0.960, 0.032],
    sideOffsetX: 0,
    surfaceSide: 'internal',
    isInternal: true,
    defaultLaterality: 'midline',
    camera: { azimuth: 0.12, elevation: 0.04, distance: 2.22, targetY: 1.02 },
  },
  bladder: {
    partId: 'bladder',
    anchor: [-0.005, 0.826, 0.036],
    sideOffsetX: 0,
    surfaceSide: 'internal',
    isInternal: true,
    defaultLaterality: 'midline',
    camera: { azimuth: 0.14, elevation: 0.04, distance: 2.25, targetY: 0.94 },
  },
  uterus: {
    partId: 'uterus',
    anchor: [-0.004, 0.851, 0.020],
    sideOffsetX: 0,
    surfaceSide: 'internal',
    isInternal: true,
    defaultLaterality: 'midline',
    camera: { azimuth: 0.14, elevation: 0.04, distance: 2.25, targetY: 0.95 },
  },
  head: {
    partId: 'head',
    anchor: [0, 1.63, 0.06],
    sideOffsetX: 0.04,
    surfaceSide: 'front',
    isInternal: false,
    defaultLaterality: 'midline',
    camera: { azimuth: 0.14, elevation: 0.04, distance: 1.62, targetY: 1.44 },
  },
  face: {
    partId: 'face',
    anchor: [0, 1.56, 0.095],
    sideOffsetX: 0.035,
    surfaceSide: 'front',
    isInternal: false,
    defaultLaterality: 'midline',
    camera: { azimuth: 0.10, elevation: 0.03, distance: 1.58, targetY: 1.44 },
  },
  neck: {
    partId: 'neck',
    anchor: [0, 1.43, 0.03],
    sideOffsetX: 0,
    surfaceSide: 'front',
    isInternal: false,
    defaultLaterality: 'midline',
    camera: { azimuth: 0.22, elevation: 0.04, distance: 1.68, targetY: 1.40 },
  },
  chest: {
    partId: 'chest',
    anchor: [0, 1.24, 0.11],
    sideOffsetX: 0.075,
    surfaceSide: 'front',
    isInternal: false,
    defaultLaterality: 'bilateral',
    camera: { azimuth: 0.12, elevation: 0.04, distance: 2.18, targetY: 1.24 },
  },
  abdomen: {
    partId: 'abdomen',
    anchor: [0, 0.98, 0.115],
    sideOffsetX: 0.06,
    surfaceSide: 'front',
    isInternal: false,
    defaultLaterality: 'midline',
    camera: { azimuth: 0.12, elevation: 0.04, distance: 2.28, targetY: 1.12 },
  },
  pelvis: {
    partId: 'pelvis',
    anchor: [0, 0.85, 0.095],
    sideOffsetX: 0.075,
    surfaceSide: 'front',
    isInternal: false,
    defaultLaterality: 'midline',
    camera: { azimuth: 0.14, elevation: 0.04, distance: 2.45, targetY: 0.98 },
  },
  upper_limbs: {
    partId: 'upper_limbs',
    anchor: [0, 1.14, 0.01],
    sideOffsetX: 0.22,
    surfaceSide: 'front',
    isInternal: false,
    defaultLaterality: 'bilateral',
    camera: { azimuth: 0.20, elevation: 0.04, distance: 2.55, targetY: 1.16 },
  },
  lower_limbs: {
    partId: 'lower_limbs',
    anchor: [0, 0.48, 0.02],
    sideOffsetX: 0.112,
    surfaceSide: 'front',
    isInternal: false,
    defaultLaterality: 'bilateral',
    camera: { azimuth: 0.16, elevation: 0.05, distance: 2.95, targetY: 0.72 },
  },
  upper_back: {
    partId: 'upper_back',
    anchor: [0, 1.26, -0.105],
    sideOffsetX: 0.08,
    surfaceSide: 'back',
    isInternal: false,
    defaultLaterality: 'midline',
    camera: { azimuth: Math.PI - 0.14, elevation: 0.04, distance: 2.20, targetY: 1.24 },
  },
  lower_back: {
    partId: 'lower_back',
    anchor: [0, 0.99, -0.105],
    sideOffsetX: 0.06,
    surfaceSide: 'back',
    isInternal: false,
    defaultLaterality: 'midline',
    camera: { azimuth: Math.PI - 0.16, elevation: 0.04, distance: 2.35, targetY: 1.08 },
  },
  gluteal: {
    partId: 'gluteal',
    anchor: [0, 0.84, -0.135],
    sideOffsetX: 0.085,
    surfaceSide: 'back',
    isInternal: false,
    defaultLaterality: 'bilateral',
    camera: { azimuth: Math.PI - 0.16, elevation: 0.05, distance: 3.25, targetY: 0.78 },
  },
};

interface LimbSubSiteOverride {
  anchor: [number, number, number];
  sideOffsetX: number;
  cameraTargetY: number;
  cameraDistance: number;
}

function resolveLimbSubSiteOverride(partId: string, subSiteText?: string): LimbSubSiteOverride | null {
  const text = (subSiteText ?? '').trim();
  if (!text) return null;
  if (partId === 'lower_limbs') {
    if (/(?:足底|足跟|脚后跟|脚底|脚心|足趾|脚趾|足背|脚面|脚掌|足癣|脚癣|脚气|足部|右足|左足|双足|右脚|左脚|双脚|脚[痒痛麻肿脱])/.test(text)) {
      return { anchor: [0, 0.048, 0.062], sideOffsetX: 0.115, cameraTargetY: 0.36, cameraDistance: 2.55 };
    }
    if (/(?:脚踝|踝关节|外踝|内踝|跟腱|踝部)/.test(text)) {
      return { anchor: [0, 0.105, 0.032], sideOffsetX: 0.112, cameraTargetY: 0.42, cameraDistance: 2.65 };
    }
    if (/(?:小腿|腓肠肌|胫骨|胫前)/.test(text)) {
      return { anchor: [0, 0.27, 0.024], sideOffsetX: 0.108, cameraTargetY: 0.52, cameraDistance: 2.75 };
    }
    if (/(?:大腿|股骨|股四头肌|髋关节|髋部|腹股沟)/.test(text)) {
      return { anchor: [0, 0.68, 0.03], sideOffsetX: 0.105, cameraTargetY: 0.78, cameraDistance: 2.75 };
    }
  } else if (partId === 'upper_limbs') {
    if (/(?:手指|手掌|手背|手心|指尖|手部|右手|左手|双手|手腕|腕关节|腕部)/.test(text)) {
      return { anchor: [0, 0.86, 0.03], sideOffsetX: 0.275, cameraTargetY: 0.96, cameraDistance: 2.45 };
    }
    if (/(?:前臂|尺骨|桡骨)/.test(text)) {
      return { anchor: [0, 1.00, 0.02], sideOffsetX: 0.25, cameraTargetY: 1.06, cameraDistance: 2.50 };
    }
    if (/(?:肩关节|肩部|肩膀|肩周|右肩|左肩|双肩)/.test(text)) {
      return { anchor: [0, 1.38, 0.015], sideOffsetX: 0.185, cameraTargetY: 1.34, cameraDistance: 2.45 };
    }
  }
  return null;
}

/** 计算考虑左右侧别（left:+X, right:-X）后的 3D 锚点；双侧默认先锚在患者右侧或主侧 */
export function resolveAnatomy3DAnchor(
  partId: string,
  laterality: AnatomyLaterality,
  profile: BodyProfile = 'male',
  subSiteText?: string,
): [number, number, number] {
  const meta = BODY_3D_ANATOMY_MAP[partId];
  const scale = profile === 'child' ? 0.86 : 1;
  if (!meta) return [0, 0.9 * scale, 0];
  const override = resolveLimbSubSiteOverride(partId, subSiteText);
  const [ax, ay, az] = override ? override.anchor : meta.anchor;
  const sideOffsetX = override ? override.sideOffsetX : meta.sideOffsetX;
  const effLat = laterality === 'midline' ? meta.defaultLaterality : laterality;
  let dx = 0;
  if (sideOffsetX > 0) {
    if (effLat === 'left') dx = sideOffsetX;
    else if (effLat === 'right') dx = -sideOffsetX;
    else if (effLat === 'bilateral') dx = sideOffsetX;
  }
  return [(ax + dx) * scale, ay * scale, az * scale];
}

/** 为双侧病灶返回需要绘制热点的多个点位（如双肺、双下肢），单侧仅返回一个 */
export function resolveAnatomy3DHotspotPositions(
  partId: string,
  laterality: AnatomyLaterality,
  profile: BodyProfile = 'male',
  subSiteText?: string,
): Array<[number, number, number]> {
  const meta = BODY_3D_ANATOMY_MAP[partId];
  const scale = profile === 'child' ? 0.86 : 1;
  if (!meta) return [[0, 0.9 * scale, 0]];
  const override = resolveLimbSubSiteOverride(partId, subSiteText);
  const [ax, ay, az] = override ? override.anchor : meta.anchor;
  const sideOffsetX = override ? override.sideOffsetX : meta.sideOffsetX;
  const effLat = laterality === 'midline' ? meta.defaultLaterality : laterality;
  if (sideOffsetX > 0 && effLat === 'bilateral') {
    return [
      [(ax + sideOffsetX) * scale, ay * scale, az * scale],
      [(ax - sideOffsetX) * scale, ay * scale, az * scale],
    ];
  }
  return [resolveAnatomy3DAnchor(partId, effLat, profile, subSiteText)];
}

/** 构造背面坐骨神经单侧放射路径控制点（腰骶 -> 臀部 -> 大腿后侧 -> 腘窝 -> 小腿后外侧 -> 足外侧） */
export function buildSciaticCurvePoints(
  side: 'left' | 'right',
  includeLumbar: boolean,
  profile: BodyProfile = 'male',
): Array<[number, number, number]> {
  const s = side === 'left' ? 1 : -1;
  const scale = profile === 'child' ? 0.86 : 1;
  const points: Array<[number, number, number]> = includeLumbar
    ? [
        [s * 0.022, 0.98, -0.105],
        [s * 0.056, 0.91, -0.128],
      ]
    : [];
  points.push(
    [s * 0.090, 0.84, -0.132],
    [s * 0.106, 0.72, -0.095],
    [s * 0.122, 0.58, -0.070],
    [s * 0.145, 0.45, -0.075],
    [s * 0.162, 0.28, -0.088],
    [s * 0.178, 0.11, -0.058],
    [s * 0.188, 0.045, 0.032],
  );
  return points.map(([x, y, z]) => [x * scale, y * scale, z * scale]);
}

export function resolveAnatomy3DCamera(
  partId: string | undefined,
  laterality: AnatomyLaterality = 'bilateral',
  profile: BodyProfile = 'male',
  hasRadiationPath = false,
  subSiteText?: string,
): Anatomy3DCameraPreset {
  const scale = profile === 'child' ? 0.86 : 1;
  const base = partId && BODY_3D_ANATOMY_MAP[partId]
    ? { ...BODY_3D_ANATOMY_MAP[partId].camera }
    : { ...FULL_BODY_CAMERA_PRESET };
  const override = partId && !hasRadiationPath ? resolveLimbSubSiteOverride(partId, subSiteText) : null;
  if (override) {
    base.targetY = override.cameraTargetY;
    base.distance = override.cameraDistance;
  }

  if (partId && (partId === 'gluteal' || partId === 'lower_limbs' || partId === 'lower_back') && hasRadiationPath) {
    base.azimuth = laterality === 'left' ? Math.PI - 0.18 : Math.PI + 0.18;
    base.targetY = 0.80;
    base.distance = 3.25;
    base.elevation = 0.05;
  } else if (partId && BODY_3D_ANATOMY_MAP[partId]?.sideOffsetX) {
    const sign = laterality === 'left' ? 1 : laterality === 'right' ? -1 : 0;
    if (sign !== 0) {
      const isBack = BODY_3D_ANATOMY_MAP[partId].surfaceSide === 'back';
      base.azimuth = isBack ? Math.PI - sign * 0.24 : sign * 0.26;
    }
  }

  return {
    ...base,
    targetY: base.targetY * scale,
    distance: base.distance * (profile === 'child' ? 0.9 : 1),
  };
}

export function isWebGLAvailable(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    return Boolean(
      window.WebGLRenderingContext
      && (canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl')),
    );
  } catch {
    return false;
  }
}
