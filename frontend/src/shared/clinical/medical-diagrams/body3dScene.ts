import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  BODY_3D_ANATOMY_MAP,
  BODY_3D_MODEL_ORIENTATION,
  FULL_BODY_CAMERA_PRESET,
  buildSciaticCurvePoints,
  resolveAnatomy3DCamera,
  resolveAnatomy3DHotspotPositions,
  type Anatomy3DCameraPreset,
} from './body3dAnatomyMap';
import { createAnatomyOrganSystem } from './body3dOrgans';
import type { AnatomyLaterality, BodyProfile, Diagram3DFinding, DiagramFindingTone } from './types';

export interface ProjectedCallout3D {
  id: string;
  targetId: string;
  tone: DiagramFindingTone;
  laterality: AnatomyLaterality;
  title: string;
  subtitle?: string;
  x: number;
  y: number;
  visible: boolean;
}

export interface Body3DSceneOptions {
  container: HTMLElement;
  assetBaseUrl: string;
  profile: BodyProfile;
  onSelectPart: (partId: string) => void;
  onHoverPart?: (partId: string | null) => void;
  onModelReady?: () => void;
  onModelError?: () => void;
  onProjectCallouts?: (items: ProjectedCallout3D[]) => void;
}

const TONE_HEX_COLOR: Record<DiagramFindingTone, number> = {
  lesion: 0xdc2626,
  local: 0xd97706,
  calm: 0x0284c7,
  normal: 0x64748b,
};

function cameraVectorsFromPreset(preset: Anatomy3DCameraPreset): { pos: THREE.Vector3; target: THREE.Vector3 } {
  const target = new THREE.Vector3(0, preset.targetY, 0);
  const pos = new THREE.Vector3(
    Math.sin(preset.azimuth) * preset.distance,
    preset.targetY + preset.elevation,
    Math.cos(preset.azimuth) * preset.distance,
  );
  return { pos, target };
}

const SKIN_SOLID_COLOR = new THREE.Color(0xe0e5ec);
const GARMENT_COLOR = new THREE.Color(0x9ab2cc);
const GARMENT_SHEEN_COLOR = new THREE.Color(0xe6eff9);

/**
 * 定制 GLSL 菲涅尔（Fresnel）临床玻璃外壳着色器：
 * - 面向镜头中心几乎完全清澈通透（不泛白、不遮挡内部精细彩色 3D 脏器）
 * - 身体外轮廓切线边缘凝结为高雅锐利的临床冷灰蓝玻璃微光（无口腔袋/眼球重影）
 */
function createFresnelGlassMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uOpacity: { value: 1.0 },
      uRimColor: { value: new THREE.Color(0x526b88) },
      uFillColor: { value: new THREE.Color(0xdbe7f3) },
      uLightDir: { value: new THREE.Vector3(0.45, 0.82, 0.42).normalize() },
    },
    vertexShader: `
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vWorldNormal;
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPosition.xyz);
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      uniform vec3 uRimColor;
      uniform vec3 uFillColor;
      uniform vec3 uLightDir;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vWorldNormal;
      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewDir);
        float ndotv = clamp(abs(dot(n, v)), 0.0, 1.0);
        // 精准两段式菲涅尔轮廓：中心清澈、边沿优雅凝实
        float rimSoft = pow(1.0 - ndotv, 1.85);
        float rimCrisp = pow(1.0 - ndotv, 3.6);
        float topShade = clamp(dot(normalize(vWorldNormal), uLightDir) * 0.5 + 0.5, 0.0, 1.0);
        vec3 col = mix(uFillColor, uRimColor, smoothstep(0.08, 0.88, rimSoft));
        col = mix(col, vec3(0.96, 0.99, 1.0), topShade * 0.14 * (1.0 - rimCrisp));
        float alpha = (0.025 + rimSoft * 0.30 + rimCrisp * 0.28) * uOpacity;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.62));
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
    worldPos: THREE.Vector3;
  }> = [];
  private readonly pulseRings: THREE.Mesh[] = [];
  private readonly flowBeads: Array<{ mesh: THREE.Mesh; curve: THREE.CatmullRomCurve3 }> = [];
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly resizeObserver: ResizeObserver;

  private profile: BodyProfile;
  private assetBaseUrl: string;
  private xrayTarget = false;
  private xrayProgress = 0;
  private autoCameraActive = true;
  private cameraTargetPos = new THREE.Vector3();
  private cameraTargetLook = new THREE.Vector3();
  private loadedModelKey = '';
  private rafId = 0;
  private startMs = performance.now();
  private disposed = false;
  private pointerDownPos = { x: 0, y: 0 };
  private lastProjectionKey = '';

  private readonly onSelectPart: (partId: string) => void;
  private readonly onHoverPart?: (partId: string | null) => void;
  private readonly onModelReady?: () => void;
  private readonly onModelError?: () => void;
  private readonly onProjectCallouts?: (items: ProjectedCallout3D[]) => void;

  constructor(options: Body3DSceneOptions) {
    this.container = options.container;
    this.profile = options.profile;
    this.assetBaseUrl = options.assetBaseUrl.replace(/\/$/, '');
    this.onSelectPart = options.onSelectPart;
    this.onHoverPart = options.onHoverPart;
    this.onModelReady = options.onModelReady;
    this.onModelError = options.onModelError;
    this.onProjectCallouts = options.onProjectCallouts;

    const width = Math.max(240, this.container.clientWidth || 480);
    const height = Math.max(300, this.container.clientHeight || 520);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.98;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.className = 'rhn-diagram-3d__canvas';
    this.container.appendChild(this.renderer.domElement);

    this.knitTexture = createKnitFabricTexture();
    this.porcelainTexture = createPorcelainRoughnessTexture();
    this.fresnelGlassMaterial = createFresnelGlassMaterial();
    this.staticDisposables.push(this.knitTexture, this.porcelainTexture, this.fresnelGlassMaterial);

    this.camera = new THREE.PerspectiveCamera(34, width / height, 0.08, 25);
    const initCam = cameraVectorsFromPreset(FULL_BODY_CAMERA_PRESET);
    this.camera.position.copy(initCam.pos);
    this.cameraTargetPos.copy(initCam.pos);
    this.cameraTargetLook.copy(initCam.target);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = true;
    this.controls.minDistance = 0.95;
    this.controls.maxDistance = 4.6;
    this.controls.maxPolarAngle = Math.PI * 0.88;
    this.controls.minPolarAngle = Math.PI * 0.12;
    this.controls.target.copy(initCam.target);
    this.controls.addEventListener('start', () => {
      this.autoCameraActive = false;
    });

    this.setupStudioLighting();
    this.setupFloorShadow();
    this.scene.add(this.skinGroup, this.organSystem.root, this.markersGroup);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.addEventListener('pointerup', this.handlePointerUp);
    this.renderer.domElement.addEventListener('pointermove', this.handlePointerMove);
    this.renderer.domElement.addEventListener('dblclick', this.handleDoubleClick);

    void this.loadSkinModel(this.profile);
    void this.organSystem.loadRealOrgans(this.assetBaseUrl);
    this.animate();
  }

  private setupStudioLighting() {
    // 摄影棚柔光箱 IBL 环境反射：消除塑料死灰感，赋予陶瓷级柔和明暗过渡
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.045);
    this.scene.environment = envRT.texture;
    roomEnv.dispose();
    pmrem.dispose();
    this.staticDisposables.push(envRT);

    // 轻柔天光补底，保持雕塑暗部层次而不显死黑
    const hemi = new THREE.HemisphereLight(0xf8fbff, 0xcad6e4, 0.36);

    // 侧上方主柔光（55° 侧光雕琢锁骨、胸廓、腰线、面部与内衣立体明暗过渡）
    const keyLight = new THREE.DirectionalLight(0xfffdf9, 1.28);
    keyLight.position.set(2.25, 2.75, 1.45);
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
    keyLight.shadow.radius = 3.5;

    // 侧后轮廓光（冷调浅冰蓝），勾勒清晰体表边缘轮廓
    const rimBack = new THREE.DirectionalLight(0xd4e6ff, 0.84);
    rimBack.position.set(-2.05, 1.85, -1.95);

    // 柔和左侧补光（控制光比，避免正面泛白洗掉立体感）
    const fillLight = new THREE.DirectionalLight(0xeef4fb, 0.24);
    fillLight.position.set(-1.7, 1.0, 1.6);

    this.scene.add(hemi, keyLight, rimBack, fillLight);
  }

  private setupFloorShadow() {
    // 1) 柔和脚底环境遮蔽接触晕影（纯像素缓冲计算，规整落于双脚下方同心底座内）
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const img = ctx.createImageData(size, size);
      const data = img.data;
      const footCenters = [100, 156];
      for (let y = 0; y < size; y += 1) {
        for (let x = 0; x < size; x += 1) {
          const distMain = Math.hypot(x - 128, y - 128) / 122;
          const mainAlpha = distMain >= 1 ? 0 : 0.18 * Math.pow(1 - distMain, 2.2);
          let footAlpha = 0;
          for (const fx of footCenters) {
            const df = Math.hypot(x - fx, y - 130) / 28;
            if (df < 1) footAlpha = Math.max(footAlpha, 0.20 * Math.pow(1 - df, 1.8));
          }
          const alpha = Math.min(1, mainAlpha + footAlpha * (1 - mainAlpha));
          const offset = (y * size + x) * 4;
          data[offset] = 24;
          data[offset + 1] = 44;
          data[offset + 2] = 72;
          data[offset + 3] = Math.round(alpha * 255);
        }
      }
      ctx.putImageData(img, 0, 0);
    }
    const texture = new THREE.CanvasTexture(canvas);
    const discGeo = new THREE.CircleGeometry(0.42, 48);
    const discMat = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
    });
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.0015;
    this.scene.add(disc);
    this.staticDisposables.push(texture, discGeo, discMat);

    // 2) 极克制的医疗空间同心底座细环（随 3D 透视旋转，强化舞台精密度）
    const innerRingGeo = new THREE.RingGeometry(0.285, 0.290, 72);
    const innerRingMat = new THREE.MeshBasicMaterial({
      color: 0x94a3b8,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const innerRing = new THREE.Mesh(innerRingGeo, innerRingMat);
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 0.002;
    this.scene.add(innerRing);

    const outerRingGeo = new THREE.RingGeometry(0.395, 0.399, 72);
    const outerRingMat = new THREE.MeshBasicMaterial({
      color: 0xcbd5e1,
      transparent: true,
      opacity: 0.38,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const outerRing = new THREE.Mesh(outerRingGeo, outerRingMat);
    outerRing.rotation.x = -Math.PI / 2;
    outerRing.position.y = 0.002;
    this.scene.add(outerRing);

    this.staticDisposables.push(innerRingGeo, innerRingMat, outerRingGeo, outerRingMat);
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
    const useGlassShell = p >= 0.36;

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
        const fade = 1.0 - p / 0.36;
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
      const glassAlpha = THREE.MathUtils.smoothstep(p, 0.36, 0.92);
      this.fresnelGlassMaterial.uniforms.uOpacity.value = Math.max(0.28, glassAlpha);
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

    // 3) 临床内衣：实心体表态呈现高定浅雾灰蓝针织质感；进入 X 光透视态彻底淡隐，杜绝塑料短裤桶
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
          clearcoat: 0.07,
          clearcoatRoughness: 0.44,
          sheen: 0.18,
          sheenRoughness: 0.70,
          sheenColor: new THREE.Color(0xf8fbff),
          envMapIntensity: 0.34,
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
  }) {
    if (this.disposed) return;
    if (params.profile !== this.profile) {
      this.profile = params.profile;
      void this.loadSkinModel(this.profile);
    }

    const toneMap = new Map<string, { tone: DiagramFindingTone; laterality: AnatomyLaterality }>();
    for (const f of params.findings) {
      if (!toneMap.has(f.targetId)) {
        toneMap.set(f.targetId, { tone: f.tone, laterality: f.laterality });
      }
    }

    const hasInternalFinding = params.findings.some((f) => BODY_3D_ANATOMY_MAP[f.targetId]?.isInternal);
    const hasSelectedInternal = Boolean(params.selectedPartId && BODY_3D_ANATOMY_MAP[params.selectedPartId]?.isInternal);
    this.xrayTarget = params.xrayOverride ?? (hasInternalFinding || hasSelectedInternal);

    this.organSystem.applyStates(toneMap, this.xrayTarget, params.selectedPartId, this.profile);
    this.rebuildSurfaceMarkers(params.findings, params.selectedPartId);

    if (params.viewPreset === 'front') {
      this.setPresetCamera({ ...FULL_BODY_CAMERA_PRESET, azimuth: 0 });
      return;
    }
    if (params.viewPreset === 'back') {
      this.setPresetCamera({ ...FULL_BODY_CAMERA_PRESET, azimuth: Math.PI });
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
        `${primary.title} ${primary.subtitle ?? ''}`,
      );
      this.setPresetCamera(cam);
    } else if (params.selectedPartId) {
      this.setPresetCamera(resolveAnatomy3DCamera(params.selectedPartId, 'bilateral', this.profile));
    } else {
      this.setPresetCamera(FULL_BODY_CAMERA_PRESET);
    }
  }

  public setPresetCamera(preset: Anatomy3DCameraPreset) {
    const scale = this.profile === 'child' ? 0.86 : 1;
    const adjusted = preset === FULL_BODY_CAMERA_PRESET
      ? { ...preset, targetY: preset.targetY * scale, distance: preset.distance * (this.profile === 'child' ? 0.92 : 1) }
      : preset;
    const { pos, target } = cameraVectorsFromPreset(adjusted);
    this.cameraTargetPos.copy(pos);
    this.cameraTargetLook.copy(target);
    this.autoCameraActive = true;
  }

  private clearSurfaceMarkers() {
    while (this.markersGroup.children.length > 0) {
      this.markersGroup.remove(this.markersGroup.children[0]);
    }
    this.dynamicDisposables.forEach((d) => d.dispose());
    this.dynamicDisposables.length = 0;
    this.markerAnchors.length = 0;
    this.pulseRings.length = 0;
    this.flowBeads.length = 0;
  }

  private rebuildSurfaceMarkers(findings: Diagram3DFinding[], selectedPartId: string) {
    this.clearSurfaceMarkers();
    const sphereGeo = new THREE.SphereGeometry(0.017, 16, 14);
    const ringGeo = new THREE.RingGeometry(0.022, 0.032, 24);
    const beadGeo = new THREE.SphereGeometry(0.013, 12, 10);
    this.dynamicDisposables.push(sphereGeo, ringGeo, beadGeo);

    for (const f of findings) {
      const meta = BODY_3D_ANATOMY_MAP[f.targetId];
      const color = TONE_HEX_COLOR[f.tone];
      const positions = resolveAnatomy3DHotspotPositions(
        f.targetId,
        f.laterality,
        this.profile,
        `${f.title} ${f.subtitle ?? ''}`,
      );
      const firstPos = positions[0];
      if (firstPos) {
        this.markerAnchors.push({ finding: f, worldPos: new THREE.Vector3(...firstPos) });
      }

      if (!meta?.isInternal || f.tone === 'lesion') {
        for (const pos of positions) {
          const dotMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: f.tone === 'calm' ? 0.72 : 0.92 });
          const dot = new THREE.Mesh(sphereGeo, dotMat);
          dot.position.set(...pos);
          dot.userData = { partId: f.targetId };
          this.markersGroup.add(dot);
          this.dynamicDisposables.push(dotMat);

          if (f.tone === 'lesion' || f.tone === 'local') {
            const ringMat = new THREE.MeshBasicMaterial({
              color,
              side: THREE.DoubleSide,
              transparent: true,
              opacity: 0.55,
              depthWrite: false,
            });
            const ring = new THREE.Mesh(ringGeo, ringMat);
            ring.position.set(...pos);
            if (meta?.surfaceSide === 'back') ring.rotation.y = Math.PI;
            this.markersGroup.add(ring);
            this.pulseRings.push(ring);
            this.dynamicDisposables.push(ringMat);
          }
        }
      }

      if (f.radiationPath?.length) {
        const explicitLat = f.radiationLaterality ?? f.laterality;
        const siblingSide = findings.find((item) => item.laterality === 'right' || item.laterality === 'left')?.laterality;
        const resolvedLat = explicitLat === 'midline' && siblingSide ? siblingSide : explicitLat;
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
            color: 0xf87171,
            transparent: true,
            opacity: 0.22,
            depthWrite: false,
          });
          this.markersGroup.add(new THREE.Mesh(glowGeo, glowMat));

          const tubeGeo = new THREE.TubeGeometry(curve, 40, 0.0055, 10, false);
          const tubeMat = new THREE.MeshBasicMaterial({
            color: 0xef4444,
            transparent: true,
            opacity: 0.88,
          });
          this.markersGroup.add(new THREE.Mesh(tubeGeo, tubeMat));
          this.dynamicDisposables.push(glowGeo, glowMat, tubeGeo, tubeMat);

          const beadMat = new THREE.MeshBasicMaterial({ color: 0xfef2f2 });
          const bead = new THREE.Mesh(beadGeo, beadMat);
          this.markersGroup.add(bead);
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

  private handleResize() {
    if (this.disposed) return;
    const width = Math.max(240, this.container.clientWidth);
    const height = Math.max(300, this.container.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  private pickPartAt(clientX: number, clientY: number): string | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.organSystem.pickables, false);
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
    const partId = this.pickPartAt(e.clientX, e.clientY);
    if (partId) this.onSelectPart(partId);
  };

  private handleDoubleClick = () => {
    this.setPresetCamera(FULL_BODY_CAMERA_PRESET);
  };

  private handlePointerMove = (e: PointerEvent) => {
    const partId = this.pickPartAt(e.clientX, e.clientY);
    this.renderer.domElement.style.cursor = partId ? 'pointer' : 'grab';
    this.onHoverPart?.(partId);
  };

  private projectCalloutAnchors() {
    if (!this.onProjectCallouts) return;
    const width = this.renderer.domElement.clientWidth;
    const height = this.renderer.domElement.clientHeight;
    if (!width || !height) return;

    const projected: ProjectedCallout3D[] = this.markerAnchors.slice(0, 3).map(({ finding, worldPos }) => {
      const ndc = worldPos.clone().project(this.camera);
      return {
        id: finding.id,
        targetId: finding.targetId,
        tone: finding.tone,
        laterality: finding.laterality,
        title: finding.title,
        subtitle: finding.subtitle,
        x: (ndc.x * 0.5 + 0.5) * width,
        y: (-ndc.y * 0.5 + 0.5) * height,
        visible: ndc.z >= -1 && ndc.z <= 1,
      };
    });

    const key = projected.map((p) => `${p.id}:${Math.round(p.x)}:${Math.round(p.y)}:${p.tone}:${p.title}`).join('|');
    if (key !== this.lastProjectionKey) {
      this.lastProjectionKey = key;
      this.onProjectCallouts(projected);
    }
  }

  private animate = () => {
    if (this.disposed) return;
    this.rafId = window.requestAnimationFrame(this.animate);
    const elapsed = (performance.now() - this.startMs) / 1000;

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
    if (this.autoCameraActive) {
      this.camera.position.lerp(this.cameraTargetPos, 0.10);
      this.controls.target.lerp(this.cameraTargetLook, 0.10);
      if (
        this.camera.position.distanceTo(this.cameraTargetPos) < 0.012
        && this.controls.target.distanceTo(this.cameraTargetLook) < 0.012
      ) {
        this.autoCameraActive = false;
      }
    } else {
      const scale = this.profile === 'child' ? 0.86 : 1;
      const centerY = FULL_BODY_CAMERA_PRESET.targetY * scale;
      // 夹紧平移边界，防止人物被拖出视野
      this.controls.target.x = THREE.MathUtils.clamp(this.controls.target.x, -0.26, 0.26);
      this.controls.target.y = THREE.MathUtils.clamp(this.controls.target.y, 0.22 * scale, 1.56 * scale);
      this.controls.target.z = THREE.MathUtils.clamp(this.controls.target.z, -0.20, 0.20);

      // 当用户拉远镜头（查看全身）时，自动将注视中心弹性拉回全身正中，避免缩放后人物偏上或偏下
      const camDist = this.camera.position.distanceTo(this.controls.target);
      const recenterStart = 2.35 * scale;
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

    // 病灶与神经放射动画
    this.organSystem.pulse(elapsed);
    for (const ring of this.pulseRings) {
      const s = 1 + 0.45 * ((elapsed * 1.1) % 1);
      ring.scale.setScalar(s);
      (ring.material as THREE.MeshBasicMaterial).opacity = Math.max(0.08, 0.65 * (1 - ((elapsed * 1.1) % 1)));
    }
    for (const item of this.flowBeads) {
      const t = (elapsed * 0.48) % 1;
      item.mesh.position.copy(item.curve.getPointAt(t));
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.projectCalloutAnchors();
  };

  public dispose() {
    if (this.disposed) return;
    this.disposed = true;
    window.cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.removeEventListener('pointerup', this.handlePointerUp);
    this.renderer.domElement.removeEventListener('pointermove', this.handlePointerMove);
    this.renderer.domElement.removeEventListener('dblclick', this.handleDoubleClick);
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
