import * as THREE from 'three';

export interface StradaRoadMirrorUniforms {
  uMirrorMap: { value: THREE.Texture };
  uMirrorVP: { value: THREE.Matrix4 };
  uMirrorStrength: { value: number };
  uCarWorldPos: { value: THREE.Vector3 };
  uCarWorldFwd: { value: THREE.Vector3 };
  uCarBrake: { value: number };
  uCarHeadlights: { value: number };
  uDampness: { value: number };
  uRoadSunDir: { value: THREE.Vector3 };
  uRoadKeyLight: { value: THREE.Color };
}

export interface ReflectedCameraInput {
  position: { x: number; y: number; z: number };
  forward: { x: number; y: number; z: number };
  up: { x: number; y: number; z: number };
  planePoint: { x: number; y: number; z: number };
  planeNormal: { x: number; y: number; z: number };
  fov: number;
}

export interface ReflectedCameraOutput {
  position: { x: number; y: number; z: number };
  lookAt: { x: number; y: number; z: number };
  up: { x: number; y: number; z: number };
  fov: number;
}

/**
 * Pure math helper mirroring a camera across an arbitrary road plane (Strada planar road mirror).
 * Tested directly in stradaRoadMirror.test.ts so reflection math never regresses or produces NaN.
 */
export function computeReflectedCameraState(input: ReflectedCameraInput): ReflectedCameraOutput {
  const nxLen = Math.hypot(input.planeNormal.x, input.planeNormal.y, input.planeNormal.z);
  const nx = nxLen > 1e-6 ? input.planeNormal.x / nxLen : 0;
  const ny = nxLen > 1e-6 ? input.planeNormal.y / nxLen : 1;
  const nz = nxLen > 1e-6 ? input.planeNormal.z / nxLen : 0;

  // Signed distance from camera to road plane
  const dx = input.position.x - input.planePoint.x;
  const dy = input.position.y - input.planePoint.y;
  const dz = input.position.z - input.planePoint.z;
  const h = dx * nx + dy * ny + dz * nz;

  // Mirrored eye position
  const rx = input.position.x - 2 * h * nx;
  const ry = input.position.y - 2 * h * ny;
  const rz = input.position.z - 2 * h * nz;

  // Reflect forward direction across plane normal: r = d - 2*(d·n)*n
  const fDot = input.forward.x * nx + input.forward.y * ny + input.forward.z * nz;
  const rfx = input.forward.x - 2 * fDot * nx;
  const rfy = input.forward.y - 2 * fDot * ny;
  const rfz = input.forward.z - 2 * fDot * nz;

  // Reflect camera up vector across plane normal
  const uDot = input.up.x * nx + input.up.y * ny + input.up.z * nz;
  const rux = input.up.x - 2 * uDot * nx;
  const ruy = input.up.y - 2 * uDot * ny;
  const ruz = input.up.z - 2 * uDot * nz;

  return {
    position: { x: rx, y: ry, z: rz },
    lookAt: { x: rx + rfx, y: ry + rfy, z: rz + rfz },
    up: { x: rux, y: ruy, z: ruz },
    // Match Strada's +4° reflection FOV margin so perturbed bump UVs never clip screen edges
    fov: Math.min(110, input.fov + 4),
  };
}

function createFallbackMirrorTexture(): THREE.DataTexture {
  const data = new Uint8Array([18, 20, 26, 255]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export function createStradaRoadMirrorUniforms(): StradaRoadMirrorUniforms {
  return {
    uMirrorMap: { value: createFallbackMirrorTexture() },
    uMirrorVP: { value: new THREE.Matrix4() },
    uMirrorStrength: { value: 0.0 },
    uCarWorldPos: { value: new THREE.Vector3(0, 0, 0) },
    uCarWorldFwd: { value: new THREE.Vector3(0, 0, 1) },
    uCarBrake: { value: 0.0 },
    uCarHeadlights: { value: 1.0 },
    uDampness: { value: 0.72 },
    uRoadSunDir: { value: new THREE.Vector3(-0.36, 0.125, 0.925).normalize() },
    uRoadKeyLight: { value: new THREE.Color(0xffc892) },
  };
}

/**
 * Shared GLSL snippet for Strada-grade wet/damp road reflections, analytical car contact shadow AO,
 * projected car roof/flank silhouette shadow, wet taillight reflection streaks, and 3-lobe quartz specular.
 */
export const STRADA_ROAD_MIRROR_COMMON_GLSL = /* glsl */ `
uniform sampler2D uMirrorMap;
uniform mat4 uMirrorVP;
uniform float uMirrorStrength;
uniform vec3 uCarWorldPos;
uniform vec3 uCarWorldFwd;
uniform float uCarBrake;
uniform float uCarHeadlights;
uniform float uDampness;
uniform vec3 uRoadSunDir;
uniform vec3 uRoadKeyLight;
varying vec3 vRoadScenePos;

// Strada analytical car footprint AO + sun-projected silhouette + wet red taillight road streak
vec3 stradaCarLocalLight(
  vec3 worldPos,
  vec3 carPos,
  vec3 carFwd,
  vec3 sunDir,
  float brakePower,
  float lampsOn,
  float grain,
  out float carAo
) {
  vec2 fwd = normalize(vec2(carFwd.x, carFwd.z) + vec2(0.0, 1e-5));
  vec2 right = vec2(-fwd.y, fwd.x);
  vec2 delta = worldPos.xz - carPos.xz;
  float hDelta = abs(worldPos.y - carPos.y);
  if (dot(delta, delta) > 1225.0 || hDelta > 4.5) {
    carAo = 1.0;
    return vec3(0.0);
  }
  vec2 q = vec2(dot(delta, right), dot(delta, fwd));
  float d = abs(q.x);

  // Tight heavy contact shadow + underbody cavity AO welding tires & diffuser to asphalt
  float mask = 1.0 - smoothstep(0.76, 1.54, length(max(abs(q) - vec2(0.14, 1.28), vec2(0.0))));
  float blob = (1.0 - smoothstep(0.54, 1.26, d)) * (1.0 - smoothstep(1.42, 2.48, abs(q.y)));
  float contact = (1.0 - smoothstep(0.78, 1.18, d)) * (1.0 - smoothstep(1.72, 2.36, abs(q.y)));
  carAo = (1.0 - 0.76 * blob) * (1.0 - 0.34 * mask) * (1.0 - 0.52 * contact);

  // Subtle sun-projected chassis silhouette shadow onto road deck
  vec2 sunProj = vec2(dot(sunDir.xz, right), dot(sunDir.xz, fwd));
  vec2 topQ = abs(q + sunProj * 1.85);
  vec2 beltQ = abs(q + sunProj * 1.18);
  float roofSh = (1.0 - smoothstep(0.58, 1.18, topQ.x)) * (1.0 - smoothstep(0.84, 1.98, topQ.y));
  float flankSh = (1.0 - smoothstep(0.78, 1.32, beltQ.x)) * (1.0 - smoothstep(1.54, 2.42, beltQ.y));
  carAo *= 1.0 - 0.30 * max(roofSh, flankSh) * smoothstep(0.04, 0.25, sunDir.y);

  // Restrained crimson taillight reflection streak on damp asphalt (subtle at cruise, vivid under braking)
  float rr = d - 0.72 + grain * 0.08;
  float fall = exp(-abs(q.y + 2.25) * 1.52);
  float streak = exp(-abs(q.y + 2.85) * 0.58 - rr * rr * 21.0);
  float brakeFlare = smoothstep(0.32, 0.95, brakePower);
  vec3 tail = vec3(0.95, 0.042, 0.018) * (fall * exp(-rr * rr * 4.2) + 0.38 * streak) * (0.11 + 0.72 * brakeFlare);

  // Subtle warm headlight bounce onto damp asphalt ahead of front splitter
  vec3 head = vec3(1.0, 0.94, 0.80) * (0.04 + 0.22 * lampsOn);
  float cone = smoothstep(1.3, 4.2, q.y) * (1.0 - smoothstep(6.0, 32.0, q.y)) * exp(-rr * rr / (0.34 + q.y * q.y * 0.042));

  return tail + head * cone;
}
`;

/**
 * Real-time mipmapped planar mirror reflection pass for wet/damp asphalt roads.
 * Renders a reflected view of sky, clouds, mountains, trees, guardrails, and car
 * into a low-res mipmapped render target with zero recursion (roads hidden during mirror capture).
 */
export class StradaRoadMirrorPass {
  private readonly target: THREE.WebGLRenderTarget;
  private readonly mirrorCam = new THREE.PerspectiveCamera();
  private readonly fallbackTex: THREE.Texture;
  private readonly _camFwd = new THREE.Vector3();
  private readonly _camUp = new THREE.Vector3();
  private readonly _planeNormal = new THREE.Vector3(0, 1, 0);
  private readonly _prevVis: boolean[] = [];
  private disposed = false;

  constructor(
    public readonly uniforms: StradaRoadMirrorUniforms,
    isSoftwareGl: boolean
  ) {
    this.fallbackTex = uniforms.uMirrorMap.value;
    // Roughness mip-LOD blurs the road reflection naturally, so 512x288 (256x144 on SoftwareGL) is sharp & fast
    const width = isSoftwareGl ? 256 : 512;
    const height = isSoftwareGl ? 144 : 288;
    this.target = new THREE.WebGLRenderTarget(width, height, {
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
    });
    this.target.texture.wrapS = THREE.ClampToEdgeWrapping;
    this.target.texture.wrapT = THREE.ClampToEdgeWrapping;
  }

  public render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    mainCamera: THREE.PerspectiveCamera,
    roadPlaneY: number,
    roadMeshes: readonly THREE.Object3D[],
    enabled: boolean
  ): void {
    if (this.disposed || !enabled || roadMeshes.length === 0) {
      this.uniforms.uMirrorMap.value = this.fallbackTex;
      this.uniforms.uMirrorStrength.value = 0.0;
      return;
    }

    mainCamera.updateMatrixWorld();
    mainCamera.getWorldDirection(this._camFwd);
    this._camUp.set(0, 1, 0).applyQuaternion(mainCamera.quaternion);

    const reflected = computeReflectedCameraState({
      position: mainCamera.position,
      forward: this._camFwd,
      up: this._camUp,
      planePoint: { x: mainCamera.position.x, y: roadPlaneY, z: mainCamera.position.z },
      planeNormal: this._planeNormal,
      fov: mainCamera.fov,
    });

    this.mirrorCam.position.set(reflected.position.x, reflected.position.y, reflected.position.z);
    this.mirrorCam.up.set(reflected.up.x, reflected.up.y, reflected.up.z);
    this.mirrorCam.lookAt(reflected.lookAt.x, reflected.lookAt.y, reflected.lookAt.z);
    this.mirrorCam.fov = reflected.fov;
    this.mirrorCam.aspect = mainCamera.aspect;
    this.mirrorCam.near = Math.max(0.25, mainCamera.near);
    this.mirrorCam.far = mainCamera.far;
    this.mirrorCam.updateProjectionMatrix();
    this.mirrorCam.updateMatrixWorld();

    this.uniforms.uMirrorVP.value.multiplyMatrices(
      this.mirrorCam.projectionMatrix,
      this.mirrorCam.matrixWorldInverse
    );

    // Hide road surfaces so the road never recursively reflects itself
    this._prevVis.length = roadMeshes.length;
    for (let i = 0; i < roadMeshes.length; i++) {
      this._prevVis[i] = roadMeshes[i].visible;
      roadMeshes[i].visible = false;
    }

    const prevTarget = renderer.getRenderTarget();
    const prevShadowAuto = renderer.shadowMap.autoUpdate;
    const prevToneMapping = renderer.toneMapping;
    const prevXr = renderer.xr.enabled;

    try {
      // Unbind target texture before drawing into it so streamed road meshes (e.g. harbor plaza) can never form a feedback loop
      this.uniforms.uMirrorMap.value = this.fallbackTex;
      this.uniforms.uMirrorStrength.value = 0.0;
      // Reuse existing frame's CSM/sun shadow maps and capture linear scene radiance
      renderer.shadowMap.autoUpdate = false;
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.xr.enabled = false;
      renderer.setRenderTarget(this.target);
      renderer.clear();
      renderer.render(scene, this.mirrorCam);

      this.uniforms.uMirrorMap.value = this.target.texture;
      this.uniforms.uMirrorStrength.value = 1.0;
    } finally {
      renderer.setRenderTarget(prevTarget);
      renderer.shadowMap.autoUpdate = prevShadowAuto;
      renderer.toneMapping = prevToneMapping;
      renderer.xr.enabled = prevXr;
      for (let i = 0; i < roadMeshes.length; i++) {
        roadMeshes[i].visible = this._prevVis[i];
      }
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.uniforms.uMirrorMap.value = this.fallbackTex;
    this.uniforms.uMirrorStrength.value = 0.0;
    this.target.dispose();
    this.fallbackTex.dispose();
  }
}
