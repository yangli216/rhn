import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  BODY_3D_ANATOMY_MAP,
  BODY_3D_MODEL_ORIENTATION,
  FULL_BODY_CAMERA_PRESET,
  buildSciaticCurvePoints,
  resolveAnatomy3DAnchor,
  resolveAnatomy3DCamera,
  resolveAnatomy3DHotspotPositions,
  resolveFindingCamera,
  resolveFullBodyCamera,
  resolveSelectionCamera,
  type Anatomy3DCameraPreset,
} from './body3dAnatomyMap';
import { createAnatomyOrganSystem } from './body3dOrgans';
import { createFindingHalo, createFindingSymbol, findingPositions, findingStyle, hasSolidSymbol } from './body3dFindings';
import type { BodyProfile, Diagram3DFinding } from './types';

export interface ProjectedCallout3D extends Diagram3DFinding {
  secondary?: { x: number; y: number };
  x: number;
  y: number;
  visible: boolean;
}

// 全景器官索引和临床标注分开，索引不参与病灶高亮、侧别判断和自动运镜。
const OVERVIEW_ORGANS = ['brain', 'thyroid', 'lungs', 'heart', 'liver', 'intestines'] as const;

export interface ProjectedOrganGuide {
  partId: string;
  x: number;
  y: number;
  side: 'left' | 'right';
  row: number;
}

export interface Body3DSceneOptions {
  container: HTMLElement;
  assetBaseUrl: string;
  profile: BodyProfile;
  onSelectPart: (partId: string) => void;
  onFocusFinding?: (id: string | null) => void;
  onHoverPart?: (partId: string | null) => void;
  onModelReady?: () => void;
  onModelError?: () => void;
  onProjectCallouts?: (items: ProjectedCallout3D[], guides: ProjectedOrganGuide[]) => void;
}

function cameraVectorsFromPreset(preset: Anatomy3DCameraPreset): { pos: THREE.Vector3; target: THREE.Vector3 } {
  const target = new THREE.Vector3(preset.targetX ?? 0, preset.targetY, preset.targetZ ?? 0);
  const pos = new THREE.Vector3(
    target.x + Math.sin(preset.azimuth) * preset.distance,
    preset.targetY + preset.elevation,
    target.z + Math.cos(preset.azimuth) * preset.distance,
  );
  return { pos, target };
}

const SKIN_SOLID_COLOR = new THREE.Color(0x8fbddd);
const GARMENT_COLOR = new THREE.Color(0x1d527d);
const GARMENT_SHEEN_COLOR = new THREE.Color(0x86cde9);

/** 以模型高度归一化透视区域。轮廓随视角变化，观察窗始终跟随颅腔和躯干。 */
function createFresnelGlassMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uReveal: { value: 1 },
      uHeight: { value: BODY_3D_MODEL_ORIENTATION.male.targetHeight },
      uEdge: { value: new THREE.Color(0x085793) },
      uGlass: { value: new THREE.Color(0x167ec6) },
      uSky: { value: new THREE.Color(0xa8eaff) },
    },
    vertexShader: `
      uniform float uHeight;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vBody;
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalMatrix * normal;
        vViewDir = -mvPosition.xyz;
        vBody = (modelMatrix * vec4(position, 1.0)).xyz / uHeight;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform float uReveal;
      uniform vec3 uEdge, uGlass, uSky;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vBody;
      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewDir);
        float facing = clamp(dot(n, v), 0.0, 1.0);
        float rim = 1.0 - facing;
        float x = abs(vBody.x);
        float torso = smoothstep(0.415, 0.52, vBody.y) * (1.0 - smoothstep(0.053, 0.104, x));
        float window = torso * (1.0 - smoothstep(0.84, 0.88, vBody.y))
                     + 0.8 * smoothstep(0.88, 0.93, vBody.y);

        // 冷暖两侧柔光带沿曲面反射，避免四肢正对镜头的区域退成白底。
        float key = smoothstep(-0.45, 0.95, dot(n, normalize(vec3(-0.76, 0.64, 0.32))));
        vec3 reflection = reflect(-v, n);
        float strip = pow(max(0.0, dot(reflection, normalize(vec3(-0.93, 0.24, 0.38)))), 12.0);
        float edgeLight = pow(max(0.0, dot(reflection, normalize(vec3(0.72, 0.22, -0.70)))), 6.0);
        vec3 col = mix(uGlass, uSky, key);
        col = mix(col, uEdge, smoothstep(0.04, 0.84, rim));
        col += vec3(0.72, 0.92, 1.0) * strip + vec3(0.07, 0.52, 0.78) * edgeLight;
        float fill = mix(0.68, 0.075, window * uReveal);
        float alpha = mix(fill, 0.97, pow(rim, 1.35)) + 0.24 * strip;
        // 透视时衰减眼窝、鼻腔和口腔内壁的多层反射，保留颅骨外缘。
        float face = smoothstep(0.86, 0.90, vBody.y) * (1.0 - smoothstep(0.029, 0.043, x));
        face *= smoothstep(0.002, 0.023, vBody.z) * (1.0 - smoothstep(0.948, 0.981, vBody.y));
        gl_FragColor = vec4(col, min(alpha, 1.0) * (1.0 - 0.91 * face * uReveal));
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
  });
}

/** 程序化细腻哑光针织布料纹理（用于内衣微凹凸与粗糙度质感，零外部请求） */
function createKnitFabricTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(size, size);
    const data = img.data;
    for (let y = 0; y < size; y += 1) {
      const shift = ((y >> 2) & 1) * 2;
      const yMod = y & 3;
      for (let x = 0; x < size; x += 1) {
        const sx = (x - shift + size) & 3;
        let val = 200;
        if (sx === 2) {
          val = 218;
        } else if (sx < 2 && yMod < 3) {
          const cellX = ((x - shift + size) >> 2) & 1;
          const cellY = (y >> 2) & 1;
          val = (cellX + cellY) % 2 === 0 ? 208 : 176;
        }
        const offset = (y * size + x) * 4;
        data[offset] = val;
        data[offset + 1] = val;
        data[offset + 2] = val;
        data[offset + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(22, 22);
  tex.anisotropy = 4;
  return tex;
}

/** 程序化极细腻医用哑光瓷釉微粒粗糙度贴图（消除纯色塑料感） */
function createPorcelainRoughnessTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(size, size);
    let seed = 1337;
    for (let i = 0; i < size * size; i += 1) {
      seed = (seed * 16807) % 2147483647;
      const n = (seed & 255) / 255;
      // 集中在 [198, 224] 的极细腻柔雾范围，避免显脏
      const val = Math.round(198 + n * 26);
      img.data[i * 4] = val;
      img.data[i * 4 + 1] = val;
      img.data[i * 4 + 2] = val;
      img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 8);
  return tex;
}

/** 归一化人体 GLB：脚底落于 y=0、总高按目标身高缩放、躯干质心居中至 (x=0, z=0) */
function normalizeBodyModelGroup(root: THREE.Object3D, profile: BodyProfile) {
  const cfg = BODY_3D_MODEL_ORIENTATION[profile];
  root.rotation.set(...cfg.rotation);
  root.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  box.getSize(size);
  if (size.y <= 0.001) return;

  const heightScale = cfg.targetHeight / size.y;
  root.scale.multiplyScalar(heightScale);
  root.updateMatrixWorld(true);

  const scaledBox = new THREE.Box3().setFromObject(root);
  const scaledHeight = scaledBox.max.y - scaledBox.min.y;
  const torsoMinY = scaledBox.min.y + scaledHeight * 0.44;
  const torsoMaxY = scaledBox.min.y + scaledHeight * 0.82;

  let sumX = 0;
  let sumZ = 0;
  let sampleCount = 0;
  const v = new THREE.Vector3();

  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const posAttr = child.geometry?.attributes?.position;
    if (!posAttr) return;
    for (let i = 0; i < posAttr.count; i += 4) {
      v.fromBufferAttribute(posAttr, i).applyMatrix4(child.matrixWorld);
      if (v.y >= torsoMinY && v.y <= torsoMaxY && Math.abs(v.x) < 0.16) {
        sumX += v.x;
        sumZ += v.z;
        sampleCount += 1;
      }
    }
  });

  const center = new THREE.Vector3();
  scaledBox.getCenter(center);
  const alignX = sampleCount > 0 ? sumX / sampleCount : center.x;
  const alignZ = sampleCount > 0 ? sumZ / sampleCount : center.z;

  root.position.x -= alignX;
  root.position.y -= scaledBox.min.y;
  root.position.z -= alignZ;
  root.updateMatrixWorld(true);
}

export class BodyDigitalTwinScene {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly base?: THREE.Mesh;
  private readonly skinGroup = new THREE.Group();
  private readonly markersGroup = new THREE.Group();
  private readonly organSystem = createAnatomyOrganSystem();
  private readonly loader = new GLTFLoader();
  private readonly skinMaterials: THREE.MeshPhysicalMaterial[] = [];
  private readonly eyeballMaterials: THREE.MeshPhysicalMaterial[] = [];
  private readonly garmentMaterials: THREE.MeshPhysicalMaterial[] = [];
  private readonly skinMeshes: THREE.Mesh[] = [];
  private readonly eyeballMeshes: THREE.Mesh[] = [];
  private readonly garmentMeshes: THREE.Mesh[] = [];
  private readonly fresnelGlassMaterial: THREE.ShaderMaterial;
  private readonly knitTexture: THREE.CanvasTexture;
  private readonly porcelainTexture: THREE.CanvasTexture;
  private readonly dynamicDisposables: Array<{ dispose: () => void }> = [];
  private readonly staticDisposables: Array<{ dispose: () => void }> = [];
  private readonly markerAnchors: Array<{
    finding: Diagram3DFinding;
    positions: THREE.Vector3[];
    group: THREE.Group;
  }> = [];
  private readonly onFocusFinding?: Body3DSceneOptions['onFocusFinding'];
  private projected: ProjectedCallout3D[] = [];
  private readonly flowBeads: Array<{ mesh: THREE.Mesh; curve: THREE.CatmullRomCurve3 }> = [];
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly resizeObserver: ResizeObserver;

  private profile: BodyProfile;
  private assetBaseUrl: string;
  private xrayTarget = false;
  private xrayProgress = 0;
  private cameraMoveStart: number | null = null;
  private readonly orbitFrom = new THREE.Spherical();
  private readonly orbitTo = new THREE.Spherical();
  private readonly lookFrom = new THREE.Vector3();
  private readonly lookTo = new THREE.Vector3();
  private needsRender = true;
  private loadedModelKey = '';
  private rafId = 0;
  private startMs = performance.now();
  private disposed = false;
  private pointerDownPos = { x: 0, y: 0 };
  private lastProjectionKey = '';
  private isOverview = false;
  private reserveNavigator = false;

  private readonly onSelectPart: (partId: string) => void;
  private readonly onHoverPart?: (partId: string | null) => void;
  private readonly onModelReady?: () => void;
  private readonly onModelError?: () => void;
  private readonly onProjectCallouts?: Body3DSceneOptions['onProjectCallouts'];

  constructor(options: Body3DSceneOptions) {
    this.container = options.container;
    this.profile = options.profile;
    this.assetBaseUrl = options.assetBaseUrl.replace(/\/$/, '');
    this.onSelectPart = options.onSelectPart;
    this.onHoverPart = options.onHoverPart;
    this.onFocusFinding = options.onFocusFinding;
    this.onModelReady = options.onModelReady;
    this.onModelError = options.onModelError;
    this.onProjectCallouts = options.onProjectCallouts;

    const width = this.container.clientWidth || 480;
    const height = this.container.clientHeight || 520;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.81;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // 灯光和模型静止，轨道相机移动不需要重新计算阴影。
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.domElement.className = 'rhn-diagram-3d__canvas';
    this.container.appendChild(this.renderer.domElement);

    this.knitTexture = createKnitFabricTexture();
    this.porcelainTexture = createPorcelainRoughnessTexture();
    this.fresnelGlassMaterial = createFresnelGlassMaterial();
    this.staticDisposables.push(this.knitTexture, this.porcelainTexture, this.fresnelGlassMaterial);

    this.camera = new THREE.PerspectiveCamera(34, width / height, 0.08, 25);
    const initCam = cameraVectorsFromPreset(resolveFullBodyCamera(this.profile));
    this.camera.position.copy(initCam.pos);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = true;
    this.controls.maxDistance = 4.6;
    this.controls.maxPolarAngle = Math.PI * 0.88;
    this.controls.minPolarAngle = Math.PI * 0.12;
    this.controls.target.copy(initCam.target);
    this.controls.addEventListener('start', () => {
      this.cameraMoveStart = null;
    });
    this.controls.addEventListener('change', () => { this.needsRender = true; });

    this.setupStudioLighting();
    this.base = this.setupFloorShadow();
    this.scene.add(this.skinGroup, this.organSystem.root, this.markersGroup);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored);
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.addEventListener('pointerup', this.handlePointerUp);
    this.renderer.domElement.addEventListener('pointermove', this.handlePointerMove);
    this.renderer.domElement.addEventListener('dblclick', this.handleDoubleClick);
    this.renderer.domElement.addEventListener('pointerleave', this.handlePointerLeave);

    void this.loadSkinModel(this.profile);
    void this.organSystem.loadRealOrgans(this.assetBaseUrl, () => { this.needsRender = true; });
    this.animate();
  }

  private setupStudioLighting() {
    // 摄影棚柔光箱 IBL 环境反射：消除塑料死灰感，赋予陶瓷级柔和明暗过渡
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.045);
    this.scene.environment = envRT.texture;
    this.scene.environmentIntensity = 0.57;
    roomEnv.dispose();
    pmrem.dispose();
    this.staticDisposables.push(envRT);

    // 轻柔天光补底，保持雕塑暗部层次而不显死黑
    const hemi = new THREE.HemisphereLight(0xeaf6ff, 0x587fa6, 0.26);

    // 侧上方主柔光（55° 侧光雕琢锁骨、胸廓、腰线、面部与内衣立体明暗过渡）
    const keyLight = new THREE.DirectionalLight(0xfff7ef, 2.7);
    keyLight.position.set(-2.45, 2.80, 1.75);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 7.5;
    keyLight.shadow.camera.left = -0.85;
    keyLight.shadow.camera.right = 0.85;
    keyLight.shadow.camera.top = 1.95;
    keyLight.shadow.camera.bottom = -0.15;
    keyLight.shadow.bias = -0.0003;
    keyLight.shadow.normalBias = 0.014;
    keyLight.shadow.radius = 4;
    keyLight.shadow.intensity = 0.32;

    // 侧后轮廓光（冷调浅冰蓝），勾勒清晰体表边缘轮廓
    const rimBack = new THREE.DirectionalLight(0x95e3ff, 4.0);
    rimBack.position.set(2.05, 1.45, -1.65);

    // 柔和右侧补光（控制光比，避免正面泛白洗掉立体感）
    const fillLight = new THREE.DirectionalLight(0xb2daff, 0.16);
    fillLight.position.set(1.7, 0.3, 1.6);

    this.scene.add(hemi, keyLight, rimBack, fillLight);
  }

  /** 刻度、光环和双脚接触阴影合为一张纹理，跟随模型和镜头的真实透视。 */
  private setupFloorShadow() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1024;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const theme = getComputedStyle(this.container);
    const info = theme.getPropertyValue('--color-info');
    const dark = theme.getPropertyValue('--color-info-strong');
    const light = theme.getPropertyValue('--color-surface');
    const tint = (color: string, percent: number) => `color-mix(in srgb, ${color} ${percent}%, transparent)`;
    if (![info, dark, light].every((color) => color.trim() && CSS.supports('color', tint(color, 50)))) return;
    ctx.translate(512, 512);
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 512);
    glow.addColorStop(0, tint(dark, 23));
    glow.addColorStop(0.55, tint(info, 22));
    glow.addColorStop(0.70, tint(light, 82));
    glow.addColorStop(0.78, tint(info, 14));
    glow.addColorStop(1, 'transparent');
    ctx.fillStyle = glow;
    ctx.fillRect(-512, -512, 1024, 1024);

    for (const x of [-193, 193]) {
      ctx.save();
      ctx.translate(x, 35);
      ctx.scale(1, 2.1);
      const contact = ctx.createRadialGradient(0, 0, 0, 0, 0, 93);
      contact.addColorStop(0, tint(dark, 62));
      contact.addColorStop(1, 'transparent');
      ctx.fillStyle = contact;
      ctx.fillRect(-93, -93, 186, 186);
      ctx.restore();
    }
    const ring = (radius: number, width: number, color: string) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, 2 * Math.PI);
      ctx.stroke();
    };
    ring(318, 4, tint(info, 68));
    ring(330, 10, light);
    ring(389, 3, tint(info, 58));
    ring(466, 2, tint(info, 44));
    for (let tick = 0; tick < 120; tick++) {
      ctx.fillStyle = tick % 5 === 0 ? info : tint(info, 48);
      ctx.fillRect(-1.5, 394, 3, tick % 5 === 0 ? 30 : 13);
      ctx.rotate(Math.PI / 60);
    }

    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 4;
    const geometry = new THREE.PlaneGeometry(1.024, 1.024);
    const material = new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false });
    const base = new THREE.Mesh(geometry, material);
    base.rotation.x = -Math.PI / 2;
    base.position.y = -0.001;
    base.renderOrder = -1;
    this.scene.add(base);
    this.staticDisposables.push(map, geometry, material);
    return base;
  }

  private clearSkinGroup() {
    while (this.skinGroup.children.length > 0) {
      const child = this.skinGroup.children.pop()!;
      this.skinGroup.remove(child);
      child.traverse((node) => {
        if (node instanceof THREE.Mesh) node.geometry?.dispose();
      });
    }
    this.skinMaterials.forEach((m) => m.dispose());
    this.skinMaterials.length = 0;
    this.eyeballMaterials.forEach((m) => m.dispose());
    this.eyeballMaterials.length = 0;
    this.garmentMaterials.forEach((m) => m.dispose());
    this.garmentMaterials.length = 0;
    this.skinMeshes.length = 0;
    this.eyeballMeshes.length = 0;
    this.garmentMeshes.length = 0;
  }

  private syncSkinAppearance() {
    const p = THREE.MathUtils.clamp(this.xrayProgress, 0, 1);
    const isSolid = p <= 0.008;
    this.needsRender = true;
    const useGlassShell = p >= 0.36;
    if (isSolid) this.renderer.shadowMap.needsUpdate = true;

    // 1) 主体皮肤：实心瓷白模式 <-> 定制 GLSL Fresnel 临床玻璃外壳
    for (let i = 0; i < this.skinMeshes.length; i += 1) {
      const mesh = this.skinMeshes[i];
      const solidMat = this.skinMaterials[i];
      if (!solidMat) continue;

      if (useGlassShell) {
        if (mesh.material !== this.fresnelGlassMaterial) {
          mesh.material = this.fresnelGlassMaterial;
        }
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        mesh.renderOrder = 5;
      } else {
        if (mesh.material !== solidMat) {
          mesh.material = solidMat;
        }
        const fade = 1.0 - p;
        const wantTrans = !isSolid;
        if (solidMat.transparent !== wantTrans) {
          solidMat.transparent = wantTrans;
          solidMat.needsUpdate = true;
        }
        solidMat.opacity = isSolid ? 1.0 : THREE.MathUtils.clamp(fade, 0.08, 1.0);
        solidMat.depthWrite = isSolid;
        mesh.castShadow = isSolid;
        mesh.receiveShadow = isSolid;
        mesh.renderOrder = 0;
      }
    }

    if (useGlassShell) {
      this.fresnelGlassMaterial.uniforms.uReveal.value = THREE.MathUtils.smoothstep(p, 0.36, 0.90);
    }

    // 2) 独立眼球节点：实心模式与瓷白面部无缝一体，透视模式彻底隐去（根治弹珠眼穿帮）
    const hideExtras = p >= 0.34;
    const extraOpacity = isSolid ? 1.0 : THREE.MathUtils.clamp(1.0 - p / 0.34, 0, 1);
    for (let i = 0; i < this.eyeballMeshes.length; i += 1) {
      const mesh = this.eyeballMeshes[i];
      const mat = this.eyeballMaterials[i];
      mesh.visible = !hideExtras;
      mesh.castShadow = isSolid;
      mesh.receiveShadow = isSolid;
      if (mat) {
        const wantTrans = !isSolid;
        if (mat.transparent !== wantTrans) {
          mat.transparent = wantTrans;
          mat.needsUpdate = true;
        }
        mat.opacity = extraOpacity;
        mat.depthWrite = isSolid;
      }
    }

    // 3) 体表模式显示针织衣物，透视模式淡出
    for (let i = 0; i < this.garmentMeshes.length; i += 1) {
      const mesh = this.garmentMeshes[i];
      const mat = this.garmentMaterials[i];
      mesh.visible = !hideExtras;
      mesh.castShadow = isSolid;
      mesh.receiveShadow = isSolid;
      if (mat) {
        const wantTrans = !isSolid;
        if (mat.transparent !== wantTrans) {
          mat.transparent = wantTrans;
          mat.needsUpdate = true;
        }
        mat.opacity = extraOpacity;
        mat.depthWrite = isSolid;
      }
    }
  }

  private async loadSkinModel(profile: BodyProfile) {
    const fullKey = profile;
    if (this.loadedModelKey === fullKey) return;
    this.loadedModelKey = fullKey;
    const url = `${this.assetBaseUrl}/3d/${profile}-body.glb`;
    try {
      const gltf = await this.loader.loadAsync(url);
      if (this.disposed || this.loadedModelKey !== fullKey) {
        gltf.scene.traverse((node) => {
          if (node instanceof THREE.Mesh) node.geometry?.dispose();
        });
        return;
      }
      this.clearSkinGroup();
      const skinRoot = gltf.scene;
      skinRoot.traverse((node) => {
        if (!(node instanceof THREE.Mesh)) return;
        if (!node.geometry?.attributes?.normal) {
          node.geometry?.computeVertexNormals();
        }
        if (Array.isArray(node.material)) node.material.forEach((m) => m.dispose());
        else node.material?.dispose();

        const lowerName = node.name.toLowerCase();
        if (lowerName.includes('garment')) {
          const mat = new THREE.MeshPhysicalMaterial({
            color: GARMENT_COLOR.clone(),
            roughness: 0.90,
            metalness: 0.0,
            bumpMap: this.knitTexture,
            bumpScale: 0.0014,
            roughnessMap: this.knitTexture,
            sheen: 0.52,
            sheenRoughness: 0.74,
            sheenColor: GARMENT_SHEEN_COLOR.clone(),
            envMapIntensity: 0.24,
            side: THREE.DoubleSide,
            transparent: false,
            opacity: 1.0,
            depthWrite: true,
          });
          node.material = mat;
          this.garmentMaterials.push(mat);
          this.garmentMeshes.push(node);
          return;
        }

        const mat = new THREE.MeshPhysicalMaterial({
          color: SKIN_SOLID_COLOR.clone(),
          roughness: 0.52,
          roughnessMap: this.porcelainTexture,
          metalness: 0.0,
          clearcoat: 0.15,
          clearcoatRoughness: 0.36,
          sheen: 0.09,
          sheenRoughness: 0.70,
          sheenColor: new THREE.Color(0xf8fbff),
          envMapIntensity: 0.16,
          transparent: false,
          opacity: 1.0,
          depthWrite: true,
        });
        node.material = mat;
        if (lowerName.includes('eyeball')) {
          this.eyeballMaterials.push(mat);
          this.eyeballMeshes.push(node);
          return;
        }
        this.skinMaterials.push(mat);
        this.skinMeshes.push(node);
      });
      normalizeBodyModelGroup(skinRoot, profile);
      const height = BODY_3D_MODEL_ORIENTATION[profile].targetHeight;
      this.fresnelGlassMaterial.uniforms.uHeight.value = height;
      this.base?.scale.setScalar(height / BODY_3D_MODEL_ORIENTATION.male.targetHeight);
      this.syncSkinAppearance();
      this.skinGroup.add(skinRoot);
      this.onModelReady?.();
    } catch {
      if (!this.disposed) this.onModelError?.();
    }
  }

  public updateClinicalState(params: {
    profile: BodyProfile;
    selectedPartId: string;
    findings: Diagram3DFinding[];
    xrayOverride?: boolean | null;
    viewPreset?: 'auto' | 'front' | 'back';
    focusTrigger?: number;
    focusedId?: string;
  }) {
    if (this.disposed) return;
    if (params.profile !== this.profile) {
      this.profile = params.profile;
      void this.loadSkinModel(this.profile);
    }

    const focus = params.findings.find((f) => f.id === params.focusedId);
    const shown = focus ? [focus] : params.findings;
    const activePart = focus?.targetId ?? params.selectedPartId;
    const hasInternalFinding = shown.some((f) => BODY_3D_ANATOMY_MAP[f.targetId]?.isInternal);
    const hasSelectedInternal = Boolean(activePart && BODY_3D_ANATOMY_MAP[activePart]?.isInternal);
    this.xrayTarget = params.xrayOverride ?? (hasInternalFinding || hasSelectedInternal);
    this.isOverview = !activePart && !shown.length;
    const reserve = shown.some((item) => item.tone !== 'calm');
    if (reserve !== this.reserveNavigator) {
      this.reserveNavigator = reserve;
      this.handleResize();
    }
    this.organSystem.applyStates(shown, this.xrayTarget, activePart, this.profile);
    this.rebuildSurfaceMarkers(shown, activePart);
    if (focus) {
      this.setPresetCamera(resolveFindingCamera(focus, this.profile));
      return;
    }

    if (params.viewPreset === 'front' || params.viewPreset === 'back') {
      this.setPresetCamera(resolveFullBodyCamera(this.profile, params.viewPreset));
      return;
    }

    const primary = params.findings.find((f) => f.tone === 'lesion')
      ?? params.findings.find((f) => f.tone === 'local')
      ?? params.findings[0];
    if (primary) {
      const cam = resolveAnatomy3DCamera(
        primary.targetId,
        primary.laterality,
        this.profile,
        Boolean(primary.radiationPath?.length),
        primary.subSite || `${primary.title} ${primary.subtitle ?? ''}`,
      );
      // 跨区域主诉（如肩和膝）需要同时进入视野，不能只按第一项取景。
      const heights = this.markerAnchors.flatMap((m) => m.positions.map((point) => point.y));
      const span = Math.max(...heights) - Math.min(...heights);
      if (span > 0.44 && !primary.radiationPath?.length) {
        cam.targetY = (Math.max(...heights) + Math.min(...heights)) / 2;
        cam.distance = Math.max(cam.distance, span / 0.45);
        cam.azimuth = Math.cos(cam.azimuth) < 0 ? Math.PI : 0;
      }
      this.setPresetCamera(cam);
    } else if (params.selectedPartId) {
      this.setPresetCamera(resolveSelectionCamera(params.selectedPartId, this.profile, this.xrayTarget));
    } else {
      this.setPresetCamera(resolveFullBodyCamera(this.profile));
    }
  }

  public setPresetCamera(preset: Anatomy3DCameraPreset) {
    const { pos, target } = cameraVectorsFromPreset(preset);
    this.lookFrom.copy(this.controls.target);
    this.lookTo.copy(target);
    this.orbitFrom.setFromVector3(this.camera.position.clone().sub(this.lookFrom));
    this.orbitTo.setFromVector3(pos.sub(target));
    // 走短弧，避免正背面切换时相机穿过模型或撞上 OrbitControls 的最近距离限制。
    const delta = this.orbitTo.theta - this.orbitFrom.theta;
    this.orbitTo.theta = this.orbitFrom.theta + Math.atan2(Math.sin(delta), Math.cos(delta));
    this.cameraMoveStart = performance.now();
    this.needsRender = true;
  }

  private clearSurfaceMarkers() {
    while (this.markersGroup.children.length > 0) {
      this.markersGroup.remove(this.markersGroup.children[0]);
    }
    this.dynamicDisposables.forEach((d) => d.dispose());
    this.dynamicDisposables.length = 0;
    this.markerAnchors.length = 0;
    this.projected = [];
    this.lastProjectionKey = '';
    this.flowBeads.length = 0;
  }

  private rebuildSurfaceMarkers(findings: Diagram3DFinding[], selectedPartId: string) {
    this.clearSurfaceMarkers();
    const sphereGeo = new THREE.SphereGeometry(0.017, 16, 14);
    const scale = this.profile === 'child' ? 0.86 : 1;
    const beadGeo = new THREE.SphereGeometry(0.013, 12, 10);
    this.dynamicDisposables.push(sphereGeo, beadGeo);

    for (const f of findings) {
      const meta = BODY_3D_ANATOMY_MAP[f.targetId];
      if (!meta || f.tone === 'calm' || (meta.isInternal && !this.xrayTarget)) continue;
      const positions = findingPositions(f, this.profile).map((pos) => new THREE.Vector3(...pos));
      const group = new THREE.Group();
      this.markersGroup.add(group);
      this.markerAnchors.push({ finding: f, positions, group });
      for (const pos of positions) {
        const halo = createFindingHalo(f, scale);
        halo.position.copy(pos);
        group.add(halo);
        this.dynamicDisposables.push(halo.geometry, halo.material);
        if (hasSolidSymbol(f)) {
          const symbol = createFindingSymbol(f, scale);
          symbol.position.copy(pos);
          group.add(symbol);
          this.dynamicDisposables.push(symbol.geometry, symbol.material);
        }
      }

      if (f.radiationPath?.length) {
        const resolvedLat = f.radiationLaterality ?? f.laterality;
        if (resolvedLat === 'unknown' || resolvedLat === 'midline') continue;
        const color = findingStyle(f).color;
        const sides: Array<'left' | 'right'> = resolvedLat === 'right'
          ? ['right']
          : resolvedLat === 'left'
            ? ['left']
            : ['left', 'right'];
        const includeLumbar = f.radiationPath.includes('lower_back');
        for (const side of sides) {
          const pts = buildSciaticCurvePoints(side, includeLumbar, this.profile).map((p) => new THREE.Vector3(...p));
          const curve = new THREE.CatmullRomCurve3(pts);

          const glowGeo = new THREE.TubeGeometry(curve, 40, 0.0125, 10, false);
          const glowMat = new THREE.MeshBasicMaterial({
            color,
            transparent: true,
            opacity: 0.22,
            depthWrite: false,
          });
          group.add(new THREE.Mesh(glowGeo, glowMat));

          const tubeGeo = new THREE.TubeGeometry(curve, 40, 0.0055, 10, false);
          const tubeMat = new THREE.MeshBasicMaterial({
            color,
            transparent: true,
            opacity: 0.88,
          });
          group.add(new THREE.Mesh(tubeGeo, tubeMat));
          this.dynamicDisposables.push(glowGeo, glowMat, tubeGeo, tubeMat);

          const beadMat = new THREE.MeshBasicMaterial({ color: 0xfef2f2 });
          const bead = new THREE.Mesh(beadGeo, beadMat);
          group.add(bead);
          this.flowBeads.push({ mesh: bead, curve });
          this.dynamicDisposables.push(beadMat);
        }
      }
    }

    if (selectedPartId && !findings.some((f) => f.targetId === selectedPartId)) {
      const selMeta = BODY_3D_ANATOMY_MAP[selectedPartId];
      if (selMeta && !selMeta.isInternal) {
        const positions = resolveAnatomy3DHotspotPositions(selectedPartId, selMeta.defaultLaterality, this.profile);
        for (const pos of positions) {
          const mat = new THREE.MeshBasicMaterial({ color: 0x0284c7, transparent: true, opacity: 0.82 });
          const mesh = new THREE.Mesh(sphereGeo, mat);
          mesh.position.set(...pos);
          this.markersGroup.add(mesh);
          this.dynamicDisposables.push(mat);
        }
      }
    }
  }

  private handleContextRestored = () => {
    this.renderer.shadowMap.needsUpdate = true;
    this.needsRender = true;
  };

  private handleResize() {
    if (this.disposed) return;
    const { clientWidth: width, clientHeight: height } = this.container;
    if (!width || !height) return;
    this.needsRender = true;
    // 从取景区域预留底部导航，投影仍相对于整个 canvas，足踝标记不会被盖住。
    if (this.reserveNavigator && height > 164) {
      this.camera.setViewOffset(width, height - 72, 0, 0, width, height);
    } else {
      this.camera.clearViewOffset();
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
    }
    this.renderer.setSize(width, height, false);
  }

  private pickPartAt(clientX: number, clientY: number): string | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const targets = this.organSystem.pickables.filter((mesh) =>
      !mesh.userData.isOrgan || (this.xrayTarget && mesh.parent?.visible));
    const hits = this.raycaster.intersectObjects(targets, false);
    if (!hits.length) return null;
    if (this.xrayTarget) {
      const organHit = hits.find((h) => h.object.userData?.isOrgan);
      if (organHit?.object.userData?.partId) return String(organHit.object.userData.partId);
    }
    const surfaceOrAny = hits.find((h) => Boolean(h.object.userData?.partId));
    return surfaceOrAny ? String(surfaceOrAny.object.userData.partId) : null;
  }

  private handlePointerDown = (e: PointerEvent) => {
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
  };

  private handlePointerUp = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
    if (dist > 6) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const distance = ({ x, y }: { x: number; y: number }) => Math.hypot(e.clientX - rect.left - x, e.clientY - rect.top - y);
    let closest = 18;
    let selected: string | undefined;
    for (const item of this.projected) {
      if (!item.visible) continue;
      const delta = Math.min(distance(item), item.secondary ? distance(item.secondary) : Infinity);
      if (delta < closest) { closest = delta; selected = item.id; }
    }
    if (selected && this.onFocusFinding) return this.onFocusFinding(selected);
    const partId = this.pickPartAt(e.clientX, e.clientY);
    if (partId) this.onSelectPart(partId);
  };

  private handleDoubleClick = () => {
    this.onFocusFinding?.(null);
    this.setPresetCamera(resolveFullBodyCamera(this.profile));
  };

  private handlePointerLeave = () => this.onHoverPart?.(null);

  private handlePointerMove = (e: PointerEvent) => {
    if (e.buttons) return this.handlePointerLeave();
    const partId = this.pickPartAt(e.clientX, e.clientY);
    this.renderer.domElement.style.cursor = partId ? 'pointer' : 'grab';
    this.onHoverPart?.(partId);
  };

  private projectOverview(width: number, height: number): ProjectedOrganGuide[] {
    // 仅在正向全景显示索引，侧背面、放大、临床记录或模型未加载时均不覆盖人体。
    if (!this.isOverview || !this.xrayTarget || this.xrayProgress < 0.95 || !this.skinMeshes.length
      || width < 420 || height < 260 || width < height * 0.46 + 176
      || Math.abs(this.controls.getAzimuthalAngle()) > 0.32
      || Math.abs(this.controls.getPolarAngle() - Math.PI / 2) > 0.12
      || this.controls.getDistance() < resolveFullBodyCamera(this.profile).distance * 0.97) return [];

    const guides: ProjectedOrganGuide[] = [];
    OVERVIEW_ORGANS.forEach((partId, index) => {
      const loaded = this.organSystem.pickables.some((mesh) => mesh.userData.isOrgan
        && mesh.userData.partId === partId && mesh.parent?.visible);
      if (!loaded) return;
      const anchor = resolveAnatomy3DAnchor(partId, partId === 'lungs' ? 'right' : 'midline', this.profile);
      const ndc = new THREE.Vector3(...anchor).project(this.camera);
      guides.push({
        partId,
        x: (ndc.x + 1) * width / 2,
        y: (1 - ndc.y) * height / 2,
        side: index % 2 === 0 ? 'left' : 'right',
        row: Math.floor(index / 2),
      });
    });
    return guides;
  }

  private projectCalloutAnchors() {
    const width = this.renderer.domElement.clientWidth;
    const height = this.renderer.domElement.clientHeight;
    if (!width || !height) return;

    const projected: ProjectedCallout3D[] = [];
    const viewZ = Math.cos(this.controls.getAzimuthalAngle());
    for (const { finding, positions, group } of this.markerAnchors) {
      const surface = BODY_3D_ANATOMY_MAP[finding.targetId].surfaceSide;
      group.visible = surface === 'internal' || (surface === 'back' || finding.radiationPath?.length ? viewZ < 0 : viewZ > 0);
      if (!group.visible) continue;
      const points = positions.map((pos) => pos.clone().project(this.camera))
        .filter((v) => Math.abs(v.z) <= 1 && Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1)
        .map((v) => ({ x: (1 + v.x) * width / 2, y: (1 - v.y) * height / 2 }));
      if (points.length) projected.push({ ...finding, ...points[0], secondary: points[1], visible: true });
    }
    this.projected = projected;
    const guides = this.projectOverview(width, height);
    const key = JSON.stringify([width, height, projected, guides], (_, value) =>
      typeof value === 'number' ? Math.round(value) : value);
    if (key !== this.lastProjectionKey) {
      this.lastProjectionKey = key;
      this.onProjectCallouts?.(projected, guides);
    }
  }

  private animate = () => {
    if (this.disposed) return;
    this.rafId = window.requestAnimationFrame(this.animate);
    const now = performance.now();
    const elapsed = (now - this.startMs) / 1000;

    // 表皮实心瓷白 <-> 菲涅尔临床玻璃外壳平滑过渡（透视态同步隐去眼球与内衣）
    const targetXray = this.xrayTarget ? 1.0 : 0.0;
    const diff = Math.abs(this.xrayProgress - targetXray);
    if (diff > 0.002) {
      this.xrayProgress = diff < 0.014
        ? targetXray
        : this.xrayProgress + (targetXray - this.xrayProgress) * 0.16;
      this.syncSkinAppearance();
    }

    // 平滑运镜至推荐临床视角；手动操作时保持安全视域边界并在拉远看全身时自动弹性回中
    if (this.cameraMoveStart !== null) {
      const t = THREE.MathUtils.smoothstep(now - this.cameraMoveStart, 0, 620);
      const from = this.orbitFrom;
      const to = this.orbitTo;
      this.controls.target.lerpVectors(this.lookFrom, this.lookTo, t);
      this.camera.position.setFromSphericalCoords(
        THREE.MathUtils.lerp(from.radius, to.radius, t),
        THREE.MathUtils.lerp(from.phi, to.phi, t),
        THREE.MathUtils.lerp(from.theta, to.theta, t),
      ).add(this.controls.target);
      if (t === 1) this.cameraMoveStart = null;
    } else {
      const scale = BODY_3D_MODEL_ORIENTATION[this.profile].targetHeight / BODY_3D_MODEL_ORIENTATION.male.targetHeight;
      const centerY = FULL_BODY_CAMERA_PRESET.targetY * scale;
      // 夹紧平移边界，防止人物被拖出视野
      this.controls.target.x = THREE.MathUtils.clamp(this.controls.target.x, -0.31 * scale, 0.31 * scale);
      this.controls.target.y = THREE.MathUtils.clamp(this.controls.target.y, 0.04 * scale, 1.66 * scale);
      this.controls.target.z = THREE.MathUtils.clamp(this.controls.target.z, -0.20 * scale, 0.35 * scale);

      // 当用户拉远镜头（查看全身）时，自动将注视中心弹性拉回全身正中，避免缩放后人物偏上或偏下
      const camDist = this.camera.position.distanceTo(this.controls.target);
      const recenterStart = Math.max(2.35 * scale, this.orbitTo.radius + 0.02);
      if (camDist > recenterStart) {
        const pull = THREE.MathUtils.clamp((camDist - recenterStart) / (0.85 * scale), 0, 1) * 0.12;
        const deltaX = -this.controls.target.x * pull;
        const deltaY = (centerY - this.controls.target.y) * pull;
        const deltaZ = -this.controls.target.z * pull;
        this.controls.target.x += deltaX;
        this.controls.target.y += deltaY;
        this.controls.target.z += deltaZ;
        this.camera.position.x += deltaX;
        this.camera.position.y += deltaY;
        this.camera.position.z += deltaZ;
      }
    }

    // 允许点选近景继续放大，退出时随镜头平滑恢复原来的缩放边界。
    this.controls.minDistance = this.cameraMoveStart !== null ? 0.5 : Math.min(0.95, this.orbitTo.radius * 0.85);
    this.controls.update();
    // 静止全景无需持续重绘高精度网格。保留惯性控制、模型加载和临床动态标记。
    if (!this.needsRender && !this.flowBeads.length) return;
    const shouldProject = this.needsRender;
    this.needsRender = false;

    if (shouldProject) {
      this.camera.updateMatrixWorld();
      this.projectCalloutAnchors();
    }
    for (const item of this.flowBeads) {
      const t = (elapsed * 0.48) % 1;
      item.mesh.position.copy(item.curve.getPointAt(t));
    }

    this.renderer.render(this.scene, this.camera);
  };

  public dispose() {
    if (this.disposed) return;
    this.disposed = true;
    window.cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.removeEventListener('pointerup', this.handlePointerUp);
    this.renderer.domElement.removeEventListener('pointermove', this.handlePointerMove);
    this.renderer.domElement.removeEventListener('dblclick', this.handleDoubleClick);
    this.renderer.domElement.removeEventListener('pointerleave', this.handlePointerLeave);
    this.controls.dispose();
    this.clearSkinGroup();
    this.clearSurfaceMarkers();
    this.staticDisposables.forEach((d) => d.dispose());
    this.staticDisposables.length = 0;
    this.organSystem.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
