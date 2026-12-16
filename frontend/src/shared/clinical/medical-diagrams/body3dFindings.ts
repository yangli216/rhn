import * as THREE from 'three';
import { resolveAnatomy3DHotspotPositions } from './body3dAnatomyMap';
import type { BodyProfile, Diagram3DFinding } from './types';

// 主次只决定展示顺序。单独的风险警告由医生站提供，定位标记不推断风险。
export function findingStyle(f: Diagram3DFinding) {
  if (f.tone === 'calm') return { name: 'calm', color: 0x168363, label: '阴性记录' };
  switch (f.evidence) {
    case 'suspected': return { name: 'pending', color: 0xed9214, label: '疑似' };
    case 'exam': return { name: 'observed', color: 0x007c86, label: '查体' };
    case 'report': return { name: 'observed', color: 0x007c86, label: '报告' };
    case 'diagnosis': return { name: 'observed', color: 0x007c86, label: '诊断记录' };
    case 'symptom': return { name: 'symptom', color: 0x007be3, label: '症状' };
    default: return { name: 'pending', color: 0xed9214, label: '待核对' };
  }
}

export function findingPositions(f: Diagram3DFinding, profile: BodyProfile) {
  return resolveAnatomy3DHotspotPositions(f.targetId, f.laterality, profile, f.subSite || `${f.title} ${f.subtitle ?? ''}`);
}

export function hasSolidSymbol(f: Diagram3DFinding) {
  return f.tone !== 'calm' && (f.evidence === 'report' || f.evidence === 'diagnosis')
    && (f.kind === 'stone' || f.kind === 'nodule');
}

// 渲染的是示意符号。绝不把报告中的毫米尺寸换算为通用人体上的真实体积。
export function createFindingSymbol(f: Diagram3DFinding, scale: number) {
  const stone = f.kind === 'stone';
  const radius = (f.targetId === 'thyroid' || f.targetId === 'gallbladder' ? 0.0048 : 0.007) * scale;
  const geometry = stone ? new THREE.IcosahedronGeometry(radius, 1) : new THREE.SphereGeometry(radius, 24, 18);
  const material = new THREE.MeshPhysicalMaterial({
    color: stone ? 0xffc254 : 0xfff4ce, roughness: stone ? 0.48 : 0.24, flatShading: stone,
    clearcoat: stone ? 0.1 : 0.68, emissive: stone ? 0x994d00 : 0x754111, emissiveIntensity: 0.24,
    transparent: true, depthTest: false, depthWrite: false,
  });
  const symbol = new THREE.Mesh(geometry, material);
  symbol.renderOrder = 12;
  return symbol;
}

// 热点以相机平面为参照，沿三维锚点跟随旋转。边缘光晕和关节弧线共用一个平面。
export function createFindingHalo(f: Diagram3DFinding, scale: number) {
  const joint = f.kind === 'joint';
  const r = (f.kind === 'pain' || joint ? 0.071 : f.targetId === 'thyroid' || f.targetId === 'gallbladder' ? 0.022 : 0.042) * scale;
  const color = f.kind === 'inflammation' || hasSolidSymbol(f) ? 0xffb632 : findingStyle(f).color;
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false,
    uniforms: { tint: { value: new THREE.Color(color) }, joint: { value: joint } },
    vertexShader: `varying vec2 vCoord;
      void main(){
        vCoord = 2.0 * uv - 1.0;
        vec4 view = modelViewMatrix * vec4(0., 0., 0., 1.);
        view.xy += position.xy;
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: `varying vec2 vCoord; uniform vec3 tint; uniform bool joint;
      void main(){
        float r = length(vCoord);
        float arc = joint ? (1. - smoothstep(0.012, 0.04, abs(r - 0.68))) * smoothstep(0.24, 0.39, abs(vCoord.x)) : 0.;
        float heat = pow(1. - smoothstep(0., 1., r), 1.6);
        gl_FragColor = vec4(mix(tint, vec3(1.), 0.74 * arc), 0.66 * heat + 0.85 * arc);
        #include <colorspace_fragment>
      }`,
  });
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(r * 2, r * 2), mat);
  halo.renderOrder = 11;
  return halo;
}

// 器官网格没有 UV，沿用组织材质的模型坐标。最多八条记录，每条可能显式包含两侧。
const MAX_SITES = 16;
export function createFindingUniforms() {
  return {
    siteCount: { value: 0 },
    sites: { value: Array.from({ length: MAX_SITES }, () => new THREE.Vector4()) },
    siteColors: { value: Array.from({ length: MAX_SITES }, () => new THREE.Vector4()) },
  };
}

export function setFindingUniforms(uniforms: ReturnType<typeof createFindingUniforms>, findings: Diagram3DFinding[], side: string) {
  let count = 0;
  for (const f of findings) {
    if (f.tone === 'calm') continue;
    const color = new THREE.Color(hasSolidSymbol(f) ? 0xf6971d : findingStyle(f).color);
    const small = f.targetId === 'thyroid' || f.targetId === 'gallbladder';
    const region = f.kind === 'diffuse' || (!f.subSite && !hasSolidSymbol(f));
    const radius = region ? 0.22 : (small ? 0.022 : hasSolidSymbol(f) ? 0.032 : 0.062);
    // 模型局部坐标统一按成人计算，儿童缩放由父级完成。
    for (const [x, y, z] of findingPositions(f, 'male')) {
      if ((side === 'left' && x < 0) || (side === 'right' && x > 0) || count >= MAX_SITES) continue;
      uniforms.sites.value[count].set(x, y, z, radius);
      uniforms.siteColors.value[count++].set(color.r, color.g, color.b, region ? 0.26 : f.kind === 'inflammation' ? 0.88 : 0.64);
    }
  }
  uniforms.siteCount.value = count;
}

export const findingShaderDeclarations = `
  uniform int siteCount;
  uniform vec4 sites[${MAX_SITES}];
  uniform vec4 siteColors[${MAX_SITES}];`;

export const findingShader = `
  for (int i = 0; i < siteCount; i++) {
    vec3 delta = (p - sites[i].xyz) * vec3(1., 1., 0.28);
    float d = length(delta) / sites[i].w;
    float spread = siteColors[i].a;
    // 保留沟槽与组织底色，炎症示意从中心向外柔和衰减。
    if (spread > 0.8) d += tint * 0.26 + fine.r * 0.06;
    float strength = spread * (1.0 - smoothstep(0.08, 1.18, d));
    vec3 marker = spread > 0.8 ? vec3(1.0, 0.33, 0.025) : siteColors[i].rgb;
    diffuseColor.rgb = mix(diffuseColor.rgb, marker * (0.58 + 0.42 * facing) * relief, strength);
    totalEmissiveRadiance += marker * strength * 0.22;
  }`;
