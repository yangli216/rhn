import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { BodyProfile, Diagram3DFinding } from './types';

import { createFindingUniforms, findingShader, findingShaderDeclarations, setFindingUniforms } from './body3dFindings';

export interface OrganNodeEntry {
  uniforms: ReturnType<typeof createFindingUniforms>;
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
    findings: Diagram3DFinding[],
    xrayActive: boolean,
    selectedPartId: string,
    profile: BodyProfile,
  ) => void;
  dispose: () => void;
}

/** 医学图谱自然解剖底色（与透视外壳的冷色分离） */
const ORGAN_NATURAL_HEX: Record<string, number> = {
  brain: 0xcc8981,
  throat: 0x79b2c4,
  thyroid: 0xc98b85,
  lungs: 0xd6717b,
  heart: 0xa92d40,
  liver: 0x80352e,
  gallbladder: 0x6f9b78,
  stomach: 0xe89c67,
  spleen: 0x82435e,
  pancreas: 0xdcb67a,
  kidneys: 0xa45c56,
  intestines: 0xcd8569,
  bladder: 0xd3b086,
  uterus: 0xcc8896,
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
  findings: Diagram3DFinding[];
  xrayActive: boolean;
  selectedPartId: string;
  profile: BodyProfile;
}

// GLB 只有位置和法线。用相邻顶点相对切平面的高度估算沟槽，保留模型原有轮廓和拾取面。
function addOrganRelief(geometry: THREE.BufferGeometry) {
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const index = geometry.index;
  const relief = new Float32Array(position.count);
  if (index) {
    const weight = new Uint32Array(position.count);
    const adjacent = new Float32Array(position.count * 3);
    const p = new THREE.Vector3();
    const n = new THREE.Vector3();
    const edge = new THREE.Vector3();
    for (let i = 0; i < index.count; i += 3) {
      for (let j = 0; j < 3; j++) {
        const a = index.getX(i + j);
        const b = index.getX(i + (j + 1) % 3);
        p.fromBufferAttribute(position, a);
        edge.fromBufferAttribute(position, b).sub(p).normalize();
        n.fromBufferAttribute(normal, a);
        relief[a] += THREE.MathUtils.clamp(edge.dot(n), -0.4, 0.4);
        n.fromBufferAttribute(normal, b);
        relief[b] -= THREE.MathUtils.clamp(edge.dot(n), -0.4, 0.4);
        // 每条有向边累积终点法线，供重叠三角形和破损法线处的平滑着色使用。
        adjacent[3 * a] += n.x;
        adjacent[3 * a + 1] += n.y;
        adjacent[3 * a + 2] += n.z;
        weight[a]++;
        weight[b]++;
      }
    }
    for (let i = 0; i < relief.length; i++) {
      relief[i] /= weight[i] || 1;
      const mean = p.fromArray(adjacent, 3 * i).normalize();
      if (!mean.lengthSq()) continue;
      n.fromBufferAttribute(normal, i);
      n.lerp(mean, n.dot(mean) < 0.4 ? 0.9 : 0.38).normalize();
      normal.setXYZ(i, n.x, n.y, n.z);
    }
  }
  geometry.setAttribute('organRelief', new THREE.BufferAttribute(relief, 1));
}

// 一张可平铺的三维微纹理供全部器官共用。局部坐标采样无 UV 接缝，远景由 mipmap 滤除细纹。
function createTissueTexture() {
  const size = 32;
  const data = new Uint8Array(size ** 3 * 4);
  let seed = 137;
  for (let i = 0; i < data.length; i++) {
    seed = (seed * 16807) % 2147483647;
    data[i] = seed & 255;
  }
  const texture = new THREE.Data3DTexture(data, size, size, size);
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

const TISSUE_FINISH: Record<string, { roughness: number; grain: number }> = {
  heart: { roughness: 0.36, grain: 0.76 },
  lungs: { roughness: 0.49, grain: 0.96 },
  liver: { roughness: 0.38, grain: 0.46 },
  kidneys: { roughness: 0.44, grain: 0.50 },
  brain: { roughness: 0.49, grain: 0.35 },
  intestines: { roughness: 0.40, grain: 0.50 },
};

function makeAnatomicalOrganMaterial(partId: string, naturalHex: number, texture: THREE.Data3DTexture) {
  const { roughness, grain } = TISSUE_FINISH[partId] ?? { roughness: 0.41, grain: 0.58 };
  const uniforms = createFindingUniforms();
  const material = new THREE.MeshPhysicalMaterial({
    color: naturalHex,
    emissiveIntensity: 0,
    roughness,
    specularIntensity: 0.72,
    clearcoat: 0.16,
    clearcoatRoughness: roughness * 0.78,
    envMapIntensity: 0.15,
  });
  // 沿用场景灯光和临床材质状态。细纹只改变表面反射和少量明暗，不绘制额外解剖结构。
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.uniforms.tissueMap = { value: texture };
    shader.uniforms.grain = { value: grain };
    shader.vertexShader = `attribute float organRelief; varying vec4 vTissue;\n${shader.vertexShader}`
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        if (dot(transformedNormal, transformedNormal) < 1e-8) vNormal = vec3(0.0);
        vTissue = vec4(position, organRelief);`);
    shader.fragmentShader = `
      ${findingShaderDeclarations}
      uniform highp sampler3D tissueMap;
      uniform mat3 normalMatrix;
      uniform float grain;
      varying vec4 vTissue;
      ${shader.fragmentShader}`.replace('#include <normal_fragment_maps>', `
      #include <normal_fragment_maps>
      vec3 p = vTissue.xyz;
      vec4 fine = texture(tissueMap, p * 22.0) - 0.5;
      float tint = texture(tissueMap, p * 3.6).a - 0.5;
      float groove = smoothstep(0.0, 0.21, vTissue.w);
      float ridge = smoothstep(0.0, 0.19, -vTissue.w);
      float relief = 1.0 + 0.14 * ridge - 0.44 * groove;
      // 少数重叠三角形的顶点法线为零或朝向面内，仅在异常处回退到原三角面的法线。
      vec3 faceNormal = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
      if (dot(vNormal, faceNormal) <= 0.0) normal = nonPerturbedNormal = faceNormal;
      float facing = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
      float detail = grain * opacity;
      diffuseColor.rgb *= relief * (0.68 + 0.32 * facing);
      diffuseColor.rgb *= 1.0 + detail * (0.46 * tint + 0.30 * fine.a) * vec3(0.68, 1.15, 1.0);
      normal = normalize(normal + normalMatrix * fine.xyz * (0.12 * detail));
      roughnessFactor = clamp(roughnessFactor + fine.a * detail * 0.16 + groove * 0.13, 0.24, 1.0);
      ${findingShader}
      if (opacity < 0.3) diffuseColor.a *= 0.25 + 0.75 * (1.0 - facing);
    `);
  };
  return { material, uniforms };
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
  const tissueMap = createTissueTexture();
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

  let lastState: CachedState | null = null;
  let disposed = false;
  let organsLoaded = false;

  const applyStates: OrganSystemHandle['applyStates'] = (findings, xrayActive, selectedPartId, profile) => {
    lastState = {
      findings,
      xrayActive,
      selectedPartId,
      profile,
    };
    const parts = new Set(findings.map((f) => f.targetId));

    const uterusVisible = profile === 'female' || parts.has('uterus') || selectedPartId === 'uterus';
    root.scale.setScalar(profile === 'child' ? 0.86 : 1);

    // 判断当前是否存在任何被强调（异常/选中）的内部器官
    const hasFocusedOrgan = entries.some((entry) => {
      if (entry.partId === selectedPartId) return true;
      return parts.has(entry.partId);
    });

    // 收集与当前聚焦器官直接解剖关联的辅助器官（例如看肺时联动显示清晰气管支气管树）
    const relatedSet = new Set<string>();
    if (selectedPartId && RELATED_ORGANS[selectedPartId]) {
      RELATED_ORGANS[selectedPartId].forEach((r) => relatedSet.add(r));
    }
    for (const pid of parts) {
      RELATED_ORGANS[pid]?.forEach((r) => relatedSet.add(r));
    }

    for (const entry of entries) {
      const matching = findings.filter((f) => f.targetId === entry.partId && (
        entry.side === 'center' || f.laterality === entry.side || f.laterality === 'bilateral'
        || f.laterality === 'unknown' || f.laterality === 'midline'));
      setFindingUniforms(entry.uniforms, matching, entry.side);
      const isSelected = entry.partId === selectedPartId && !parts.has(entry.partId);
      const isHighlighted = matching.length > 0 || isSelected;
      const isRelated = !isHighlighted && relatedSet.has(entry.partId);

      // 非透视态隐藏全部未高亮内脏；透视态下全部内脏按主/辅/全景层次优雅呈现
      const allowGender = entry.partId !== 'uterus' || uterusVisible;
      entry.group.visible = allowGender && (xrayActive || isHighlighted);

      for (const mat of entry.materials) {
        if (matching.length && matching.every((f) => f.tone === 'calm' && f.laterality !== 'unknown')) {
          mat.color.setHex(entry.naturalHex).lerp(new THREE.Color(0x41a58f), 0.33);
          mat.emissiveIntensity = 0;
          if (mat.transparent) {
            mat.transparent = false;
            mat.needsUpdate = true;
          }
          mat.opacity = 1;
          mat.depthWrite = true;
        } else if (isHighlighted) {
          // 选中或标注时均保留器官本色，局部着色交由组织材质处理。
          const focusColor = new THREE.Color(entry.naturalHex);
          focusColor.offsetHSL(0, 0.035, 0.005);
          mat.color.copy(focusColor);
          mat.emissive.copy(focusColor);
          mat.emissiveIntensity = 0.025;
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
          const behindLiver = entry.partId === 'liver' && parts.has('gallbladder');
          mat.opacity = behindLiver ? 0.19 : 0.72;
          mat.depthWrite = !behindLiver;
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
        addOrganRelief(mesh.geometry);
        sharedGeos.push(mesh.geometry);
        if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose());
        else mesh.material?.dispose();

        const naturalHex = ORGAN_NATURAL_HEX[partId] ?? 0xb8c4d4;
        const { material: mat, uniforms } = makeAnatomicalOrganMaterial(partId, naturalHex, tissueMap);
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
        entries.push({ partId, side, group, uniforms, materials: [mat], naturalHex });
      }

      if (lastState) {
        applyStates(lastState.findings, lastState.xrayActive, lastState.selectedPartId, lastState.profile);
      }
      onLoaded?.();
    } catch {
      // 器官资源加载失败时静默降级，不影响体表 3D 展示与拾取
    }
  };

  const dispose = () => {
    disposed = true;
    tissueMap.dispose();
    sharedGeos.forEach((g) => g.dispose());
    allMaterials.forEach((m) => m.dispose());
  };

  return { root, pickables, loadRealOrgans, applyStates, dispose };
}
