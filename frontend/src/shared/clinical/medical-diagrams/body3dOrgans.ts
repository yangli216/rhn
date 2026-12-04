import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { AnatomyLaterality, BodyProfile, DiagramFindingTone } from './types';

export interface OrganNodeEntry {
  partId: string;
  side: 'left' | 'right' | 'center';
  group: THREE.Group;
  materials: THREE.MeshPhysicalMaterial[];
  naturalHex: number;
}

export interface OrganSystemHandle {
  root: THREE.Group;
  pickables: THREE.Object3D[];
  loadRealOrgans: (assetBaseUrl: string, onLoaded?: () => void) => Promise<void>;
  applyStates: (
    toneMap: Map<string, { tone: DiagramFindingTone; laterality: AnatomyLaterality }>,
    xrayActive: boolean,
    selectedPartId: string,
    profile: BodyProfile,
  ) => void;
  pulse: (elapsedSec: number) => void;
  dispose: () => void;
}

/** 医学图谱自然解剖底色（低饱和柔雅，呼应 Light-First 临床审美） */
const ORGAN_NATURAL_HEX: Record<string, number> = {
  brain: 0xd9c8be,
  throat: 0xadc2d6,
  thyroid: 0xc98b85,
  lungs: 0xde9f9d,
  heart: 0xc65b62,
  liver: 0x9c554e,
  gallbladder: 0x6f9b78,
  stomach: 0xd89c87,
  spleen: 0x8b5870,
  pancreas: 0xdcb67a,
  kidneys: 0xa45c56,
  intestines: 0xd6aa96,
  bladder: 0xd3b086,
  uterus: 0xcc8896,
};

/** 临床异常/选中语义高亮色 */
const TONE_HEX: Record<DiagramFindingTone, { base: number; emissive: number }> = {
  lesion: { base: 0xd9363e, emissive: 0xef4444 },
  local: { base: 0xd97706, emissive: 0xf59e0b },
  calm: { base: 0x0ea5e9, emissive: 0x38bdf8 },
  normal: { base: 0x94a3b8, emissive: 0x64748b },
};

/** 关联器官：选中主器官时以清晰辅助态一并点亮其解剖关联结构 */
const RELATED_ORGANS: Record<string, string[]> = {
  lungs: ['throat'],
  throat: ['lungs', 'thyroid'],
  liver: ['gallbladder'],
  gallbladder: ['liver'],
  stomach: ['pancreas'],
};

interface CachedState {
  toneMap: Map<string, { tone: DiagramFindingTone; laterality: AnatomyLaterality }>;
  xrayActive: boolean;
  selectedPartId: string;
  profile: BodyProfile;
}

function makeAnatomicalOrganMaterial(naturalHex: number): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: naturalHex,
    emissive: 0x000000,
    emissiveIntensity: 0,
    roughness: 0.44,
    metalness: 0.02,
    clearcoat: 0.22,
    clearcoatRoughness: 0.36,
    sheen: 0.24,
    sheenRoughness: 0.65,
    sheenColor: new THREE.Color(0xffffff),
    envMapIntensity: 0.45,
    transparent: false,
    opacity: 1.0,
    depthWrite: true,
    side: THREE.FrontSide,
  });
}

function parseOrganNodeName(name: string): { partId: string; side: 'left' | 'right' | 'center' } | null {
  const m = /^organ_([a-z0-9_]+)_(left|right|center)$/i.exec(name.trim());
  if (!m) return null;
  const partId = m[1].toLowerCase();
  const side = m[2].toLowerCase() as 'left' | 'right' | 'center';
  return { partId, side };
}

/** 构造基于 NIH Human Reference Atlas 真实 3D 解剖脏器与体表隐形拾取碰撞体的器官系统 */
export function createAnatomyOrganSystem(): OrganSystemHandle {
  const root = new THREE.Group();
  const organsGroup = new THREE.Group();
  const hitboxesGroup = new THREE.Group();
  root.add(organsGroup, hitboxesGroup);

  const entries: OrganNodeEntry[] = [];
  const sharedGeos: THREE.BufferGeometry[] = [];
  const allMaterials: THREE.Material[] = [];
  const pickables: THREE.Object3D[] = [];

  // 隐形体表拾取碰撞体（点击体表正面/背面/四肢时供 Raycaster 命中，不渲染像素）
  const box = new THREE.BoxGeometry(1, 1, 1);
  sharedGeos.push(box);
  const invisiblePickMat = new THREE.MeshBasicMaterial({ visible: false });
  allMaterials.push(invisiblePickMat);

  const addHitbox = (
    partId: string,
    pos: [number, number, number],
    scale: [number, number, number],
    side: 'left' | 'right' | 'center' = 'center',
  ) => {
    const m = new THREE.Mesh(box, invisiblePickMat);
    m.position.set(...pos);
    m.scale.set(...scale);
    m.userData = { partId, side, isOrgan: false };
    hitboxesGroup.add(m);
    pickables.push(m);
  };

  addHitbox('head', [0, 1.64, 0.01], [0.16, 0.12, 0.18]);
  addHitbox('face', [0, 1.56, 0.06], [0.14, 0.10, 0.10]);
  addHitbox('neck', [0, 1.43, 0.0], [0.11, 0.10, 0.11]);
  addHitbox('chest', [0, 1.26, 0.07], [0.26, 0.22, 0.10]);
  addHitbox('abdomen', [0, 1.00, 0.07], [0.24, 0.22, 0.11]);
  addHitbox('pelvis', [0, 0.84, 0.06], [0.24, 0.12, 0.11]);
  addHitbox('upper_back', [0, 1.26, -0.07], [0.26, 0.22, 0.10]);
  addHitbox('lower_back', [0, 1.00, -0.07], [0.24, 0.18, 0.10]);
  addHitbox('gluteal', [0.075, 0.84, -0.07], [0.13, 0.14, 0.11], 'left');
  addHitbox('gluteal', [-0.075, 0.84, -0.07], [0.13, 0.14, 0.11], 'right');
  addHitbox('upper_limbs', [0.21, 1.12, 0], [0.12, 0.56, 0.12], 'left');
  addHitbox('upper_limbs', [-0.21, 1.12, 0], [0.12, 0.56, 0.12], 'right');
  addHitbox('lower_limbs', [0.095, 0.42, 0], [0.14, 0.78, 0.15], 'left');
  addHitbox('lower_limbs', [-0.095, 0.42, 0], [0.14, 0.78, 0.15], 'right');

  let pulsingMaterials: Array<{ mat: THREE.MeshPhysicalMaterial; baseIntensity: number }> = [];
  let lastState: CachedState | null = null;
  let disposed = false;
  let organsLoaded = false;

  const applyStates: OrganSystemHandle['applyStates'] = (toneMap, xrayActive, selectedPartId, profile) => {
    lastState = {
      toneMap: new Map(toneMap),
      xrayActive,
      selectedPartId,
      profile,
    };
    pulsingMaterials = [];

    const uterusVisible = profile === 'female' || toneMap.has('uterus') || selectedPartId === 'uterus';
    root.scale.setScalar(profile === 'child' ? 0.86 : 1);

    // 判断当前是否存在任何被强调（异常/选中）的内部器官
    const hasFocusedOrgan = entries.some((entry) => {
      if (entry.partId === selectedPartId) return true;
      const st = toneMap.get(entry.partId);
      return Boolean(st);
    });

    // 收集与当前聚焦器官直接解剖关联的辅助器官（例如看肺时联动显示清晰气管支气管树）
    const relatedSet = new Set<string>();
    if (selectedPartId && RELATED_ORGANS[selectedPartId]) {
      RELATED_ORGANS[selectedPartId].forEach((r) => relatedSet.add(r));
    }
    for (const [pid] of toneMap.entries()) {
      RELATED_ORGANS[pid]?.forEach((r) => relatedSet.add(r));
    }

    for (const entry of entries) {
      const state = toneMap.get(entry.partId);
      const isSelected = entry.partId === selectedPartId;
      const matchesSide = !state
        || state.laterality === 'bilateral'
        || state.laterality === 'midline'
        || entry.side === 'center'
        || entry.side === state.laterality;

      const effectiveTone: DiagramFindingTone | null = state && matchesSide ? state.tone : null;
      const isHighlighted = Boolean(effectiveTone || isSelected);
      const isRelated = !isHighlighted && relatedSet.has(entry.partId);

      // 非透视态隐藏全部未高亮内脏；透视态下全部内脏按主/辅/全景层次优雅呈现
      const allowGender = entry.partId !== 'uterus' || uterusVisible;
      entry.group.visible = allowGender && (xrayActive || isHighlighted);

      for (const mat of entry.materials) {
        if (effectiveTone) {
          const palette = TONE_HEX[effectiveTone];
          // 保留 22% 自然解剖底色融合，避免变成刺眼荧光塑料块
          const blended = new THREE.Color(palette.base).lerp(new THREE.Color(entry.naturalHex), effectiveTone === 'calm' ? 0.18 : 0.12);
          mat.color.copy(blended);
          mat.emissive.setHex(palette.emissive);
          const intensity = effectiveTone === 'lesion' ? 0.34 : effectiveTone === 'local' ? 0.26 : 0.18;
          mat.emissiveIntensity = intensity;
          if (mat.transparent) {
            mat.transparent = false;
            mat.needsUpdate = true;
          }
          mat.opacity = 1.0;
          mat.depthWrite = true;
          if (effectiveTone === 'lesion' || effectiveTone === 'local') {
            pulsingMaterials.push({ mat, baseIntensity: intensity });
          }
        } else if (isSelected) {
          // 医生主动点选某个器官：保持饱满纯正的真实医学解剖色相，并轻度提亮聚焦（避免混入冷蓝变灰紫）
          const focusColor = new THREE.Color(entry.naturalHex);
          focusColor.offsetHSL(0, 0.14, 0.04);
          mat.color.copy(focusColor);
          mat.emissive.copy(focusColor);
          mat.emissiveIntensity = 0.14;
          if (mat.transparent) {
            mat.transparent = false;
            mat.needsUpdate = true;
          }
          mat.opacity = 1.0;
          mat.depthWrite = true;
        } else if (xrayActive && !hasFocusedOrgan) {
          // 纯透视全景解剖模式：所有 16 个真实器官以自然医学图谱色彩完整实心展示！
          mat.color.setHex(entry.naturalHex);
          mat.emissive.setHex(0x000000);
          mat.emissiveIntensity = 0;
          if (mat.transparent) {
            mat.transparent = false;
            mat.needsUpdate = true;
          }
          mat.opacity = 1.0;
          mat.depthWrite = true;
        } else if (xrayActive && isRelated) {
          // 解剖联动辅助器官（如聚焦肺部时的气管支气管树）：清晰呈现结构关联
          mat.color.setHex(entry.naturalHex);
          mat.emissive.setHex(0x000000);
          mat.emissiveIntensity = 0;
          if (!mat.transparent) {
            mat.transparent = true;
            mat.needsUpdate = true;
          }
          mat.opacity = 0.72;
          mat.depthWrite = true;
        } else if (xrayActive) {
          // 聚焦某脏器时的其余背景脏器：以淡雅半透明医学底影勾勒整体空间上下文，不喧宾夺主
          const muted = new THREE.Color(entry.naturalHex).lerp(new THREE.Color(0xc2cfde), 0.68);
          mat.color.copy(muted);
          mat.emissive.setHex(0x000000);
          mat.emissiveIntensity = 0;
          if (!mat.transparent) {
            mat.transparent = true;
            mat.needsUpdate = true;
          }
          mat.opacity = 0.16;
          mat.depthWrite = false;
        } else {
          mat.opacity = 0;
          mat.depthWrite = false;
        }
      }
    }
  };

  const loadRealOrgans: OrganSystemHandle['loadRealOrgans'] = async (assetBaseUrl, onLoaded) => {
    if (organsLoaded || disposed) return;
    organsLoaded = true;
    const loader = new GLTFLoader();
    const url = `${assetBaseUrl.replace(/\/$/, '')}/3d/organs.glb`;
    try {
      const gltf = await loader.loadAsync(url);
      if (disposed) {
        gltf.scene.traverse((node) => {
          if (node instanceof THREE.Mesh) {
            node.geometry?.dispose();
            if (Array.isArray(node.material)) node.material.forEach((m) => m.dispose());
            else node.material?.dispose();
          }
        });
        return;
      }

      const meshesToMount: Array<{ mesh: THREE.Mesh; partId: string; side: 'left' | 'right' | 'center' }> = [];
      gltf.scene.traverse((node) => {
        if (!(node instanceof THREE.Mesh)) return;
        const parsed = parseOrganNodeName(node.name) || (node.parent ? parseOrganNodeName(node.parent.name) : null);
        if (!parsed) return;
        meshesToMount.push({ mesh: node, ...parsed });
      });

      for (const { mesh, partId, side } of meshesToMount) {
        if (!mesh.geometry?.attributes?.normal) {
          mesh.geometry?.computeVertexNormals();
        }
        sharedGeos.push(mesh.geometry);
        if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose());
        else mesh.material?.dispose();

        const naturalHex = ORGAN_NATURAL_HEX[partId] ?? 0xb8c4d4;
        const mat = makeAnatomicalOrganMaterial(naturalHex);
        allMaterials.push(mat);

        const group = new THREE.Group();
        const mountedMesh = new THREE.Mesh(mesh.geometry, mat);
        mountedMesh.name = mesh.name;
        mountedMesh.userData = { partId, side, isOrgan: true };
        mountedMesh.renderOrder = 2;
        group.add(mountedMesh);
        group.visible = false;

        organsGroup.add(group);
        pickables.push(mountedMesh);
        entries.push({ partId, side, group, materials: [mat], naturalHex });
      }

      if (lastState) {
        applyStates(lastState.toneMap, lastState.xrayActive, lastState.selectedPartId, lastState.profile);
      }
      onLoaded?.();
    } catch {
      // 器官资源加载失败时静默降级，不影响体表 3D 展示与拾取
    }
  };

  const pulse = (elapsedSec: number) => {
    const wave = 0.12 * Math.sin(elapsedSec * 3.2);
    for (const item of pulsingMaterials) {
      item.mat.emissiveIntensity = Math.max(0.12, item.baseIntensity + wave);
    }
  };

  const dispose = () => {
    disposed = true;
    sharedGeos.forEach((g) => g.dispose());
    allMaterials.forEach((m) => m.dispose());
  };

  return { root, pickables, loadRealOrgans, applyStates, pulse, dispose };
}
