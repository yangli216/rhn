import type { AnatomyLaterality, BodyProfile, Diagram3DFinding } from './types';

export interface Anatomy3DCameraPreset {
  /** 水平方位角（弧度）：0 为正前方(+Z)，Math.PI 为正后方(-Z)，>0 偏患者左侧 */
  azimuth: number;
  /** 俯仰高度偏置（米） */
  elevation: number;
  /** 相机距离目标点距离（米） */
  distance: number;
  /** 器官近景可偏离人体中线。 */
  targetX?: number;
  /** 四肢和体表近景按实际深度对焦，避免透视偏移。 */
  targetZ?: number;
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
  /** 手动点选解剖结构时的展示侧别，临床定位使用每条记录自身的侧别 */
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
  azimuth: 0.18,
  elevation: 0.04,
  distance: 3.27,
  targetY: 0.81,
};

/** 正背切换和双击复位共用全身取景，保证不同身高在画面里的占比一致。 */
export function resolveFullBodyCamera(
  profile: BodyProfile,
  view: 'auto' | 'front' | 'back' = 'auto',
): Anatomy3DCameraPreset {
  const scale = BODY_3D_MODEL_ORIENTATION[profile].targetHeight / BODY_3D_MODEL_ORIENTATION.male.targetHeight;
  const { azimuth, elevation, distance, targetY } = FULL_BODY_CAMERA_PRESET;
  return {
    azimuth: view === 'auto' ? azimuth : view === 'front' ? 0 : Math.PI,
    elevation: elevation * scale,
    distance: distance * scale,
    targetY: targetY * scale,
  };
}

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
    anchor: [0, 1.403, 0.012],
    sideOffsetX: 0.018,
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
    anchor: [0, 1.43, 0.042],
    sideOffsetX: 0.036,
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
    anchor: [0, 0.48, 0.059],
    sideOffsetX: 0.146,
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

type Site = Pick<Anatomy3DTargetMeta, 'anchor' | 'sideOffsetX'> & {
  overview?: [targetY: number, distance: number];
};

// 以现有 GLB 切片的包围范围为依据，仅表示解剖分区，不能推定患者病灶的真实坐标。
function lateralSite(sideOffsetX: number, y: number, z: number, overview?: Site['overview']): Site {
  return { anchor: [0, y, z], sideOffsetX, overview };
}

function fixedSite(x: number, y: number, z: number): Site {
  return { anchor: [x, y, z], sideOffsetX: 0 };
}

function resolveSubSite(meta: Anatomy3DTargetMeta, profile: BodyProfile, text = ''): Site {
  switch (meta.partId) {
    case 'lungs':
      if (/肺尖|上叶|上肺|肺上部/.test(text)) return lateralSite(0.045, 1.342, 0.008);
      if (/中叶|中肺|肺中部|舌段/.test(text)) return lateralSite(0.061, 1.278, 0.029);
      if (/肺底|下叶|下肺|肺下部/.test(text)) return lateralSite(0.067, 1.226, -0.02);
      break;
    case 'thyroid':
      if (/峡部/.test(text)) return fixedSite(0, 1.396, 0.018);
      if (/上极|上部/.test(text)) return lateralSite(0.017, 1.418, 0.004);
      if (/下极|下部/.test(text)) return lateralSite(0.018, 1.388, 0.01);
      break;
    case 'kidneys':
      if (/上极|上盏|上部/.test(text)) return lateralSite(0.048, 1.087, -0.018);
      if (/下极|下盏|下部/.test(text)) return lateralSite(0.062, 1.021, -0.009);
      if (/肾盂|肾门/.test(text)) return lateralSite(0.042, 1.056, -0.007);
      break;
    case 'liver':
      if (/左叶|左肝|肝左/.test(text)) return fixedSite(0.043, 1.151, 0.027);
      if (/右叶|右肝|肝右/.test(text)) return fixedSite(-0.062, 1.171, 0.026);
      break;
    case 'gallbladder':
      if (/胆囊颈|颈部/.test(text)) return fixedSite(-0.027, 1.137, 0.017);
      if (/胆囊底|底部/.test(text)) return fixedSite(-0.042, 1.099, 0.043);
      break;
    case 'stomach':
      if (/胃底/.test(text)) return fixedSite(0.069, 1.194, -0.006);
      if (/胃窦|幽门/.test(text)) return fixedSite(0.006, 1.107, 0.035);
      break;
    case 'intestines':
      if (/阑尾|回盲部/.test(text)) return fixedSite(-0.062, 0.937, 0.043);
      break;
    case 'abdomen':
      if (/上腹|腹(部)?上/.test(text)) return lateralSite(0.065, 1.095, 0.103);
      if (/下腹|小腹|腹(部)?下/.test(text)) return lateralSite(0.062, 0.916, 0.095);
      if (/脐周|肚脐/.test(text)) return lateralSite(0.033, 1.009, 0.112);
      break;
    case 'chest':
      if (/上胸|胸(部)?上/.test(text)) return lateralSite(0.075, 1.327, 0.091);
      if (/下胸|胸(部)?下|肋缘/.test(text)) return lateralSite(0.083, 1.178, 0.101);
      break;
    case 'lower_limbs':
      // 关节先于包含“脚 / 足”的泛称匹配，避免把“右脚踝”识别为足部。
      if (/踝|跟腱/.test(text)) return lateralSite(profile === 'female' ? 0.177 : 0.191, 0.105, 0.032, [0.42, 2.65]);
      if (/足|脚/.test(text)) return lateralSite(profile === 'female' ? 0.184 : 0.193, 0.048, 0.075, [0.36, 2.55]);
      if (/小腿|腓肠肌|胫骨|胫前/.test(text)) return lateralSite(0.167, 0.27, 0.033, [0.52, 2.75]);
      if (/膝|髌骨|半月板/.test(text)) return lateralSite(profile === 'male' ? 0.157 : 0.138, 0.48,
        profile === 'male' ? 0.05 : profile === 'child' ? 0.085 : 0.068, [0.58, 2.45]);
      if (/髋|腹股沟/.test(text)) return lateralSite(0.117, 0.825, 0.068, [0.86, 2.75]);
      if (/大腿|股骨|股四头肌/.test(text)) return lateralSite(0.113, 0.68, 0.099, [0.78, 2.75]);
      break;
    case 'upper_limbs': {
      // 人体模型双手前伸，正面近景需要保留腕部与掌部的深度差。
      const x = profile === 'female' ? 0.24 : 0.275;
      const z = profile === 'female' ? 0.23 : profile === 'child' ? 0.26 : 0.302;
      if (/腕/.test(text)) return lateralSite(x, 0.933, z - 0.056, [0.98, 2.45]);
      if (/手指|指尖|拇指|食指|中指|无名指|小指/.test(text)) return lateralSite(x, 0.824, z - 0.022, [0.95, 2.45]);
      if (/手|掌/.test(text)) return lateralSite(x, 0.872, z, [0.96, 2.45]);
      if (/前臂|尺骨|桡骨/.test(text)) return lateralSite(x - 0.005, 1, 0.13, [1.06, 2.50]);
      if (/肘/.test(text)) return lateralSite(0.228, 1.096, 0.04, [1.16, 2.5]);
      if (/肩/.test(text)) return lateralSite(profile === 'male' ? 0.193 : 0.18, 1.38, 0.026, [1.34, 2.45]);
      if (/上臂|肱骨/.test(text)) return lateralSite(0.211, 1.234, 0.028, [1.24, 2.5]);
      break;
    }
  }
  return meta;
}

/** 侧别以患者为准。双侧和侧别未知时返回居中的取景参照，不用它生成单侧病灶。 */
export function resolveAnatomy3DAnchor(
  partId: string,
  laterality: AnatomyLaterality,
  profile: BodyProfile = 'male',
  subSiteText?: string,
): [number, number, number] {
  const meta = BODY_3D_ANATOMY_MAP[partId];
  const scale = profile === 'child' ? 0.86 : 1;
  if (!meta) return [0, 0.9 * scale, 0];
  const { anchor: [x, y, z], sideOffsetX } = resolveSubSite(meta, profile, subSiteText);
  const sign = laterality === 'left' ? 1 : laterality === 'right' ? -1 : 0;
  return [(x + sign * sideOffsetX) * scale, y * scale, z * scale];
}

function needsSide(partId: string, laterality: AnatomyLaterality, text = '') {
  if (laterality !== 'unknown' && laterality !== 'midline') return false;
  if (partId === 'thyroid') return laterality === 'unknown' && !/峡部/.test(text);
  return ['lungs', 'kidneys', 'upper_limbs', 'lower_limbs', 'gluteal'].includes(partId);
}

/** 成对结构未明确侧别时不在两侧或人体中线伪造热点，显式双侧才生成两个点。 */
export function resolveAnatomy3DHotspotPositions(
  partId: string,
  laterality: AnatomyLaterality,
  profile: BodyProfile = 'male',
  subSiteText?: string,
): Array<[number, number, number]> {
  if (!BODY_3D_ANATOMY_MAP[partId] || needsSide(partId, laterality, subSiteText)) return [];
  if (partId === 'lungs' && laterality !== 'right' && subSiteText?.includes('中叶')) return [];
  const position = (side: AnatomyLaterality) => resolveAnatomy3DAnchor(partId, side, profile, subSiteText);
  if (laterality !== 'bilateral') return [position(laterality)];
  const left = position('left');
  const right = position('right');
  return left[0] === right[0] ? [left] : [left, right];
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
  if (!partId || !BODY_3D_ANATOMY_MAP[partId]) return resolveFullBodyCamera(profile);
  const base = { ...BODY_3D_ANATOMY_MAP[partId].camera };
  const site = resolveSubSite(BODY_3D_ANATOMY_MAP[partId], profile, subSiteText);
  if (!hasRadiationPath && site.overview) {
    [base.targetY, base.distance] = site.overview;
  }

  if (partId && (partId === 'gluteal' || partId === 'lower_limbs' || partId === 'lower_back') && hasRadiationPath) {
    base.azimuth = Math.PI + (laterality === 'left' ? -0.18 : laterality === 'right' ? 0.18 : 0);
    base.targetY = 0.80;
    base.distance = 3.25;
    base.elevation = 0.05;
  } else if (site.sideOffsetX) {
    const sign = laterality === 'left' ? 1 : laterality === 'right' ? -1 : 0;
    const isBack = Math.cos(base.azimuth) < 0;
    if (sign || laterality === 'unknown') base.azimuth = isBack ? Math.PI - sign * 0.24 : sign * 0.26;
  }

  return {
    ...base,
    targetY: base.targetY * scale,
    distance: base.distance * (profile === 'child' ? 0.9 : 1),
  };
}

// 根据现有 GLB 的器官包围盒与 34° 视场角校准，双肺和肠道保留更宽的取景。
const ORGAN_VIEW_DISTANCE: Record<string, number> = {
  heart: 0.66, brain: 0.78, lungs: 0.93, liver: 0.84, intestines: 1.09,
  throat: 0.94, stomach: 0.84, kidneys: 0.83,
};

/** 仅用于无临床标注时的透视点选，常规自动定位仍保留周边解剖参照。 */
export function resolveSelectionCamera(partId: string, profile: BodyProfile, xray: boolean): Anatomy3DCameraPreset {
  const base = resolveAnatomy3DCamera(partId, 'bilateral', profile);
  const meta = BODY_3D_ANATOMY_MAP[partId];
  if (!xray || !meta?.isInternal) return base;
  const scale = profile === 'child' ? 0.86 : 1;
  return {
    ...base,
    // 肝脏的标注点偏右，近景以跨越中线的整个肝脏为中心。
    targetX: partId === 'liver' ? 0 : meta.anchor[0] * scale,
    targetY: meta.anchor[1] * scale,
    distance: (ORGAN_VIEW_DISTANCE[partId] ?? 0.65) * scale,
    elevation: (partId === 'brain' ? 0.15 : base.elevation) * scale,
  };
}

/** 医生点选时才切换近景。双侧或待核侧别保留两侧上下文，放射痛始终保留路径。 */
export function resolveFindingCamera(finding: Diagram3DFinding, profile: BodyProfile): Anatomy3DCameraPreset {
  const { targetId, laterality, radiationPath } = finding;
  const text = finding.subSite || `${finding.title} ${finding.subtitle ?? ''}`;
  const overview = resolveAnatomy3DCamera(targetId, laterality, profile, Boolean(radiationPath?.length), text);
  const meta = BODY_3D_ANATOMY_MAP[targetId];
  if (!meta || radiationPath?.length) return overview;
  const site = resolveSubSite(meta, profile, text);
  const both = laterality === 'bilateral' || needsSide(targetId, laterality, text);
  const [targetX, targetY, targetZ] = resolveAnatomy3DAnchor(targetId, laterality, profile, text);
  const scale = profile === 'child' ? 0.86 : 1;
  // 34° 垂直视场、460 × 660 画布，横向保留约三分之一用于标注与边距。
  const widthDistance = both ? (site.sideOffsetX + 0.04) / 0.15 : 0;
  const distance = meta.isInternal
    ? (targetId === 'lungs' && !both ? 0.72 : ORGAN_VIEW_DISTANCE[targetId] ?? 0.62)
    : (site.overview ? 0.82 : 1.08);
  return {
    targetX, targetY, targetZ,
    azimuth: both ? (Math.cos(overview.azimuth) < 0 ? Math.PI : 0) : overview.azimuth,
    elevation: overview.elevation * scale,
    distance: Math.max(distance, widthDistance) * scale,
  };
}

export function isWebGLAvailable(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    // 当前 Three.js 渲染器和共享的三维纹理都需要 WebGL 2。
    return Boolean(window.WebGL2RenderingContext && canvas.getContext('webgl2'));
  } catch {
    return false;
  }
}
