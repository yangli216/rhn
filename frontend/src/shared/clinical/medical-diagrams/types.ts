export type BodyProfile = 'female' | 'child' | 'male';
export type BodyLayer = 'organs' | 'front' | 'back';

export interface AnatomyPart {
  id: string;
  name: string;
  shortLabel: string;
  en: string;
  category: 'organ' | 'part';
  layer: BodyLayer;
  system: string;
  dept: string;
  femaleDept?: string;
  childDept?: string;
  desc: string;
  symptoms: string[];
  femaleSymptoms?: string[];
  childSymptoms?: string[];
}

export interface SvgPathShape {
  tag: 'path';
  d: string;
}

export interface SvgEllipseShape {
  tag: 'ellipse';
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  transform?: string;
}

export type HotspotShape = SvgPathShape | SvgEllipseShape;

export interface LeaderLabelConfig {
  anchorX: number;
  anchorY: number;
  lx: number;
  ly: number;
  side: 'left' | 'right';
  w: number;
  text?: string;
}

export interface BodyPartGeom {
  shapes: HotspotShape[];
  badge: { x: number; y: number };
  label?: LeaderLabelConfig;
}

export interface BodySelectPayload {
  partId: string;
  part: AnatomyPart;
  profile: BodyProfile;
  layer: BodyLayer;
  symptoms: string[];
  dept: string;
}

export type DentalDentition = 'permanent' | 'mixed' | 'primary' | 'supernumerary';
export type DentalNotation = 'fdi' | 'palmer';
export type DentalSurfaceCode = 'M' | 'D' | 'B' | 'L' | 'O';
export type DentalBrushType = 'caries' | 'filled' | 'wedge' | 'sealant';

export interface ToothGeom {
  d: string;
  cx: number;
  cy: number;
  lx: number;
  ly: number;
}

export interface ToothSurfaceSlot {
  code: DentalSurfaceCode;
  short: string;
}

export interface ToothSurfaceMap {
  top: ToothSurfaceSlot;
  bottom: ToothSurfaceSlot;
  left: ToothSurfaceSlot;
  right: ToothSurfaceSlot;
  center: ToothSurfaceSlot;
}

export interface DentalSelectPayload {
  toothId: string;
  displayCode: string;
  toothName: string;
  surfaceMap: ToothSurfaceMap;
  selectedIds: string[];
  dentition: DentalDentition;
  notation: DentalNotation;
}

export type DiagramFindingTone = 'lesion' | 'local' | 'calm' | 'normal';
export type AnatomyLaterality = 'left' | 'right' | 'bilateral' | 'midline' | 'unknown';

export interface Diagram3DFinding {
  id: string;
  targetId: string;
  tone: DiagramFindingTone;
  laterality: AnatomyLaterality;
  subSite?: string;
  kind?: 'pain' | 'inflammation' | 'nodule' | 'stone' | 'diffuse' | 'joint' | 'radiation' | 'region';
  evidence?: 'symptom' | 'exam' | 'report' | 'suspected' | 'diagnosis';
  sizeText?: string;
  /** 中线锚点（如腰骶 lower_back）附带单侧放射路径时，显式指定放射侧别，避免默认落到左侧 */
  radiationLaterality?: 'left' | 'right' | 'bilateral';
  title: string;
  subtitle?: string;
  radiationPath?: string[];
}

export interface DiagramLesionGlow {
  id: string;
  targetId?: string;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  tone: DiagramFindingTone;
}

export interface DiagramClinicalCallout {
  id: string;
  targetId: string;
  tone: DiagramFindingTone;
  anchorX: number;
  anchorY: number;
  side: 'left' | 'right';
  bendX?: number;
  bendY?: number;
  boxX?: number;
  boxY?: number;
  boxWidth?: number;
  title: string;
  subtitle?: string;
}
