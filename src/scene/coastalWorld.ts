import * as THREE from 'three';
import { ARENA_TILE_SIZE, CoastalTrack } from '../game/trackMath';
import { TimeOfDay } from '../game/types';
import {
  buildOpenWorldIsland,
  OpenWorldPetalUniforms,
  OpenWorldWaterUniforms,
} from './openWorldBuilder';
import {
  applyForzaAtmosphericFog,
  createForzaAtmosphereUniforms,
  updateForzaAtmosphereUniforms,
} from './atmosphericFog';
import {
  createStradaRoadMirrorUniforms,
  STRADA_ROAD_MIRROR_COMMON_GLSL,
  StradaRoadMirrorUniforms,
} from './stradaRoadMirror';
import { ProceduralTextureSet } from './textures';

export interface CoastalWorldHandle {
  group: THREE.Group;
  sunDirection: THREE.Vector3;
  sunLight: THREE.DirectionalLight;
  roadMirrorUniforms: StradaRoadMirrorUniforms;
  roadMeshes: THREE.Object3D[];
  setTimeOfDay: (tod: TimeOfDay) => void;
  setOriginOffset: (ox: number, oz: number) => void;
  setCsmActive: (active: boolean) => void;
  setOnChunkLoaded: (cb: ((chunk: THREE.Group) => void) | null) => void;
  update: (
    timeSec: number,
    camera: THREE.PerspectiveCamera,
    carPos: THREE.Vector3,
    carSpeedMs?: number
  ) => void;
  dispose: () => void;
}

export interface AtmospherePreset {
  sunDir: [number, number, number];
  zenith: number;
  midSky: number;
  horizon: number;
  sunColor: number;
  sunGlow: number;
  cloudShadow: number;
  cloudLit: number;
  hazeColor: number;
  nightMix: number;
  dayMix: number;
  fogColor: number;
  fogScale: number;
  sunLightColor: number;
  sunLightIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  rimColor: number;
  rimIntensity: number;
  deepWater: number;
  midWater: number;
  skyReflLow: number;
  skyReflHigh: number;
  specTight: number;
  specMid: number;
  specStrength: number;
  flareStrength: number;
  nightEmissiveBoost: number;
}

export const ATMOSPHERE_PRESETS: Record<TimeOfDay, AtmospherePreset> = {
  morning: {
    // Low ~17° golden-morning sun casting long dramatic shadows across streets with cool sky-blue fill
    sunDir: [0.68, 0.29, 0.67],
    zenith: 0x265fa8,
    midSky: 0x6f99c2,
    horizon: 0xdcd4c8,
    sunColor: 0xfff3de,
    sunGlow: 0xf2c280,
    cloudShadow: 0x5c6d84,
    cloudLit: 0xf6efe4,
    hazeColor: 0xc2ccd6,
    nightMix: 0.0,
    dayMix: 0.88,
    fogColor: 0xc2ccd6,
    fogScale: 0.82,
    sunLightColor: 0xffe2ba,
    sunLightIntensity: 2.55,
    hemiSky: 0x7da4cf,
    hemiGround: 0x3b3f36,
    hemiIntensity: 0.92,
    rimColor: 0xa6bed8,
    rimIntensity: 0.22,
    deepWater: 0x0b2c46,
    midWater: 0x165a72,
    skyReflLow: 0x4c7aa3,
    skyReflHigh: 0xe6dac8,
    specTight: 0xfff2d8,
    specMid: 0xe8c492,
    specStrength: 1.65,
    flareStrength: 0.58,
    nightEmissiveBoost: 0.16,
  },
  noon: {
    // Crisp high-altitude alpine daylight with balanced natural contrast
    sunDir: [0.34, 0.83, 0.44],
    zenith: 0x265696,
    midSky: 0x6c99c8,
    horizon: 0xcfdbe6,
    sunColor: 0xfffcf4,
    sunGlow: 0xf5e8c8,
    cloudShadow: 0x72849c,
    cloudLit: 0xfafbfd,
    hazeColor: 0xbdcddc,
    nightMix: 0.0,
    dayMix: 1.0,
    fogColor: 0xbdcddc,
    fogScale: 0.72,
    sunLightColor: 0xfff6e8,
    sunLightIntensity: 2.4,
    hemiSky: 0x8db3dc,
    hemiGround: 0x464a40,
    hemiIntensity: 1.02,
    rimColor: 0xcbdcf0,
    rimIntensity: 0.18,
    deepWater: 0x0a3254,
    midWater: 0x156a82,
    skyReflLow: 0x548ab8,
    skyReflHigh: 0xdce6f0,
    specTight: 0xfffcf0,
    specMid: 0xe6dfc8,
    specStrength: 1.5,
    flareStrength: 0.36,
    nightEmissiveBoost: 0.08,
  },
  sunset: {
    // Strada Passo Sera luminous alpine golden-dusk: dusty slate-blue zenith, backlit apricot-copper clouds & hazy peaks
    sunDir: [-0.36, 0.125, 0.925],
    zenith: 0x4c5870,
    midSky: 0x806e77,
    horizon: 0xf2ba84,
    sunColor: 0xffefd2,
    sunGlow: 0xf5ad68,
    cloudShadow: 0x594d5a,
    cloudLit: 0xf7c596,
    hazeColor: 0xb29a90,
    nightMix: 0.0,
    dayMix: 0.24,
    fogColor: 0xb29a90,
    fogScale: 0.68,
    sunLightColor: 0xffc892,
    sunLightIntensity: 2.52,
    hemiSky: 0x8896b0,
    hemiGround: 0x2c2725,
    hemiIntensity: 0.88,
    rimColor: 0xa2b3cc,
    rimIntensity: 0.26,
    deepWater: 0x0d1f30,
    midWater: 0x1b3a4f,
    skyReflLow: 0x565c72,
    skyReflHigh: 0xf0b584,
    specTight: 0xffebd0,
    specMid: 0xeba56a,
    specStrength: 1.42,
    flareStrength: 0.72,
    nightEmissiveBoost: 0.72,
  },
  night: {
    sunDir: [-0.28, 0.34, 0.90],
    zenith: 0x0a1224,
    midSky: 0x13203b,
    horizon: 0x1c2d4d,
    sunColor: 0xe6f2ff,
    sunGlow: 0x5280cc,
    cloudShadow: 0x0e182e,
    cloudLit: 0x365282,
    hazeColor: 0x182744,
    nightMix: 1.0,
    dayMix: 0.0,
    fogColor: 0x182744,
    fogScale: 0.86,
    sunLightColor: 0x82aae8,
    sunLightIntensity: 0.82,
    hemiSky: 0x2c4578,
    hemiGround: 0x0d1322,
    hemiIntensity: 0.64,
    rimColor: 0x6b96cc,
    rimIntensity: 0.45,
    deepWater: 0x061020,
    midWater: 0x0a1a32,
    skyReflLow: 0x0d1b34,
    skyReflHigh: 0x355c96,
    specTight: 0xdcf0ff,
    specMid: 0x4e86d0,
    specStrength: 0.92,
    flareStrength: 0.28,
    nightEmissiveBoost: 3.1,
  },
};

export function buildCoastalWorld(
  scene: THREE.Scene,
  track: CoastalTrack,
  textures: ProceduralTextureSet,
  isSoftwareGl: boolean,
  initialTimeOfDay: TimeOfDay = 'sunset'
): CoastalWorldHandle {
  const group = new THREE.Group();
  scene.add(group);

  const isStraight = track.mode === 'straight';
  const isFreeroam = track.mode === 'freeroam';
  const isOpenWorld = track.mode === 'openworld';
  const baseFogDensity = isOpenWorld
    ? 0.00046
    : isFreeroam
      ? 0.00058
      : isStraight
        ? 0.0007
        : 0.00084;

  const initPreset = ATMOSPHERE_PRESETS[initialTimeOfDay];
  const sunDirection = new THREE.Vector3(...initPreset.sunDir).normalize();
  const fogColor = new THREE.Color(initPreset.fogColor);
  const sceneFog = new THREE.FogExp2(fogColor.getHex(), baseFogDensity * initPreset.fogScale);
  scene.fog = sceneFog;
  const atmosUniforms = createForzaAtmosphereUniforms(initialTimeOfDay, sunDirection);

  // Dynamic Time-of-Day material registries (road matte/damp sheen, architectural glass windows, highway accents)
  const nightGlowMaterials: Array<{
    mat: THREE.MeshBasicMaterial;
    dayColor: THREE.Color;
    sunsetColor: THREE.Color;
    nightColor: THREE.Color;
  }> = [];
  const registerGlowMat = (
    nightHex: number,
    dayHex = 0x525d6e,
    sunsetHex?: number
  ): THREE.MeshBasicMaterial => {
    const nightColor = new THREE.Color(nightHex);
    const dayColor = new THREE.Color(dayHex);
    const sunsetColor = new THREE.Color(sunsetHex ?? nightHex).lerp(dayColor, sunsetHex ? 0 : 0.25);
    const mat = new THREE.MeshBasicMaterial({ color: nightColor.clone() });
    nightGlowMaterials.push({ mat, dayColor, sunsetColor, nightColor });
    return mat;
  };

  const facadeMaterials: THREE.MeshStandardMaterial[] = [];
  const registerFacadeMat = (mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial => {
    facadeMaterials.push(mat);
    return mat;
  };

  const roadMaterials: THREE.MeshStandardMaterial[] = [];
  const registerRoadMat = (mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial => {
    roadMaterials.push(mat);
    return mat;
  };
  const roadMirrorUniforms = createStradaRoadMirrorUniforms();
  const roadMeshes: THREE.Object3D[] = [];

  // 1. Dynamic Multi-Time-of-Day Sky Dome Shader (Crisp Morning Blue | Golden Sunset | Starlit Moonlit Midnight)
  const skyGeo = new THREE.SphereGeometry(2100, 36, 24);
  const skyUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: sunDirection.clone() },
    uZenith: { value: new THREE.Color(initPreset.zenith) },
    uMidSky: { value: new THREE.Color(initPreset.midSky) },
    uHorizon: { value: new THREE.Color(initPreset.horizon) },
    uSunColor: { value: new THREE.Color(initPreset.sunColor) },
    uSunGlow: { value: new THREE.Color(initPreset.sunGlow) },
    uCloudShadow: { value: new THREE.Color(initPreset.cloudShadow) },
    uCloudLit: { value: new THREE.Color(initPreset.cloudLit) },
    uHazeColor: { value: new THREE.Color(initPreset.hazeColor) },
    uNightMix: { value: initPreset.nightMix },
    uDayMix: { value: initPreset.dayMix },
  };
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: skyUniforms,
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      varying vec3 vWorldDir;
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uZenith;
      uniform vec3 uMidSky;
      uniform vec3 uHorizon;
      uniform vec3 uSunColor;
      uniform vec3 uSunGlow;
      uniform vec3 uCloudShadow;
      uniform vec3 uCloudLit;
      uniform vec3 uHazeColor;
      uniform float uNightMix;
      uniform float uDayMix;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float valueNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.50;
        mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
        for (int i = 0; i < 5; i++) {
          v += a * valueNoise(p);
          p = rot * p * 2.06 + vec2(1.7, 3.1);
          a *= 0.49;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        vec3 sunD = normalize(uSunDir);
        float h = clamp(dir.y, 0.0, 1.0);

        vec3 col = mix(uHorizon, uMidSky, smoothstep(0.0, 0.22, h));
        col = mix(col, uZenith, smoothstep(0.16, 0.70, h));

        // Crisp procedural twinkling starfield at Night
        if (uNightMix > 0.05 && dir.y > 0.04) {
          vec2 starUV = dir.xz / (dir.y + 0.35);
          vec2 cellA = floor(starUV * 125.0);
          vec2 fA = fract(starUV * 125.0) - 0.5;
          float rndA = hash21(cellA);
          if (rndA > 0.968) {
            float d = length(fA);
            float twinkle = 0.68 + 0.32 * sin(uTime * 2.6 + rndA * 90.0);
            float star = smoothstep(0.24, 0.02, d) * twinkle * smoothstep(0.04, 0.26, dir.y);
            vec3 starCol = mix(vec3(0.78, 0.88, 1.0), vec3(1.0, 0.94, 0.82), fract(rndA * 41.3));
            col += starCol * star * uNightMix * 1.45;
          }
          vec2 cellB = floor(starUV * 260.0 + 19.7);
          vec2 fB = fract(starUV * 260.0 + 19.7) - 0.5;
          float rndB = hash21(cellB);
          if (rndB > 0.982) {
            float starB = smoothstep(0.28, 0.04, length(fB)) * smoothstep(0.08, 0.35, dir.y);
            col += vec3(0.75, 0.86, 1.0) * starB * uNightMix * 0.75;
          }
        }

        // Restrained photographic Mie sun glow + crisp alpine sun break
        float sunDot = max(dot(dir, sunD), 0.0);
        float glowBoost = mix(1.0, 0.42, uNightMix);
        col += uSunGlow * pow(sunDot, 4.0) * 0.28 * glowBoost;
        col += uSunGlow * pow(sunDot, 20.0) * 0.44 * glowBoost;
        col += uSunColor * pow(sunDot, 150.0) * mix(1.05, 0.65, uNightMix);
        float disc = smoothstep(mix(0.9986, 0.9991, uNightMix), mix(0.9996, 0.99965, uNightMix), sunDot);
        col += uSunColor * disc * mix(2.2, 1.7, uNightMix);

        // Strada-inspired dramatic layered alpine clouds: domain-warped storm canopy with copper-lit rifts
        if (dir.y > 0.015) {
          vec2 cloudUV = dir.xz / (dir.y + 0.16);
          vec2 drift = vec2(uTime * 0.0036, uTime * 0.0018);

          // 1. High-altitude wispy cirrus veil catching warm sun rim
          vec2 cirrusUV = vec2(cloudUV.x * 2.2 + cloudUV.y * 0.4, cloudUV.y * 0.72 - cloudUV.x * 0.2);
          float cWarp = valueNoise(cirrusUV * 1.45 + drift * 0.4);
          float cirrus = smoothstep(0.50, 0.86, fbm(cirrusUV * 1.3 + vec2(cWarp * 0.6) + drift * 0.55));
          float cirrusFade = smoothstep(0.04, 0.22, dir.y) * (1.0 - smoothstep(0.68, 0.98, dir.y) * 0.45);
          vec3 cirrusCol = mix(uCloudShadow, uCloudLit, 0.72 + 0.28 * pow(sunDot, 2.0));
          col = mix(col, cirrusCol, cirrus * cirrusFade * mix(0.36, 0.14, uNightMix));

          // 2. Sculpted multi-octave alpine stratocumulus deck (dramatic dark bellies + warm backlit edges)
          float warp1 = fbm(cloudUV * 0.95 + drift * 0.85);
          float n1 = fbm(cloudUV * 1.15 + vec2(warp1 * 0.72, -warp1 * 0.42) + drift);
          float n2 = fbm(cloudUV * 2.65 - drift * 1.1 + vec2(n1 * 0.62));
          float baseShape = n1 * 0.64 + n2 * 0.36;
          // Rich dramatic dusk cloud coverage (~62% at sunset with open luminous sky breaks)
          float covLow = mix(0.36, 0.50, uDayMix);
          float cloudDensity = smoothstep(covLow, 0.76, baseShape);
          float horizonFade = smoothstep(0.018, 0.12, dir.y) * (1.0 - smoothstep(0.68, 0.98, dir.y) * 0.26);
          cloudDensity *= horizonFade;

          // Strada air() backlit silver/copper cloud scattering + cool shadowed undersides
          vec2 sunStep = normalize(sunD.xz + vec2(0.0001)) * 0.21;
          float nSun = fbm((cloudUV + sunStep) * 1.15 + vec2(warp1 * 0.72, -warp1 * 0.42) + drift) * 0.64 + n2 * 0.36;
          float silver = clamp(0.46 + (baseShape - nSun) * 3.5, 0.06, 1.0);
          float inner = sqrt(max(silver * cloudDensity, 0.0));
          float duskAmt = (1.0 - uDayMix) * (1.0 - uNightMix);
          float edgeRim = smoothstep(0.16, 0.72, 1.0 - cloudDensity) * smoothstep(0.06, 0.42, cloudDensity);
          float glowTerm = 0.56 + 0.26 * pow(sunDot, 4.0) + 0.48 * pow(sunDot, 16.0) + 0.42 * edgeRim;
          vec3 cloudFoot = mix(uCloudShadow, mix(vec3(0.24, 0.27, 0.34), vec3(0.20, 0.19, 0.27), duskAmt), 0.38);
          vec3 cloudCol = mix(cloudFoot, uCloudLit, clamp((silver * 0.74 + inner * 0.26) * glowTerm, 0.0, 1.0));
          cloudCol += uSunGlow * (pow(sunDot, 3.0) * (1.0 - cloudDensity * 0.44) * 0.58 + edgeRim * 0.24) * glowBoost;
          // Softly blend distant cloud edges into alpine atmospheric haze
          cloudCol = mix(uHazeColor, cloudCol, smoothstep(0.018, 0.14, dir.y));
          col = mix(col, cloudCol, cloudDensity * mix(0.86, 0.52, uNightMix));

          // 3. Low Horizon Cloud Bank hugging distant alpine ridges
          if (dir.y < 0.28) {
            float az = atan(dir.z, dir.x);
            vec2 deckUV = vec2(az * 2.7 + uTime * 0.0020, dir.y * 12.8);
            float billow1 = fbm(deckUV * vec2(1.4, 0.85));
            float billow2 = fbm(deckUV * vec2(3.0, 1.85) + vec2(billow1 * 0.75, 0.4));
            float deckTop = 0.06 + billow1 * 0.13 + billow2 * 0.045;
            float deckBand = smoothstep(0.004, 0.032, dir.y) * (1.0 - smoothstep(deckTop - 0.045, deckTop + 0.02, dir.y));
            float puffMask = smoothstep(0.34, 0.70, billow1 * 0.65 + billow2 * 0.45) * deckBand;
            float topLit = clamp((dir.y / max(deckTop, 0.05)) * 0.68 + billow2 * 0.34 + pow(sunDot, 2.0) * 0.36, 0.0, 1.0);
            vec3 deckCol = mix(mix(uCloudShadow, uHazeColor, 0.46), uCloudLit, topLit) + uSunGlow * pow(sunDot, 4.0) * 0.36 * glowBoost;
            col = mix(col, deckCol, puffMask * mix(0.68, 0.34, uNightMix));
          }
        }

        // Smooth photographic alpine haze belt along the horizon
        float haze = exp(-abs(dir.y) * 9.0);
        vec3 horizonScatter = mix(uHazeColor, uSunGlow, pow(sunDot, 2.4) * 0.38);
        col = mix(col, horizonScatter, haze * 0.56);

        // Strada air() soft highlight shoulder compression keeping sky silky without clipping
        vec3 skyExcess = max(col - vec3(0.86), vec3(0.0));
        col = min(col, vec3(0.86)) + 0.24 * skyExcess / (0.22 + 0.85 * skyExcess);

        if (dir.y < 0.0) {
          col = mix(uHorizon * 0.55, uZenith * 0.42, smoothstep(0.0, -0.2, dir.y));
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  group.add(skyDome);

  // 2. Dynamic Three-Point Lighting Rig (updates live with Morning / Sunset / Night)
  const sunLight = new THREE.DirectionalLight(initPreset.sunLightColor, initPreset.sunLightIntensity);
  sunLight.position.copy(sunDirection).multiplyScalar(120);
  if (!isSoftwareGl) {
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.near = 10;
    sunLight.shadow.camera.far = 240;
    const d = 44;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.0004;
    sunLight.shadow.normalBias = 0.022;
  }
  group.add(sunLight, sunLight.target);

  const hemiLight = new THREE.HemisphereLight(
    initPreset.hemiSky,
    initPreset.hemiGround,
    initPreset.hemiIntensity
  );
  group.add(hemiLight);

  const rimLight = new THREE.DirectionalLight(initPreset.rimColor, initPreset.rimIntensity);
  rimLight.position.set(85, 38, -75);
  group.add(rimLight);

  let ocean: THREE.Mesh | null = null;
  let oceanUniforms: {
    uTime: { value: number };
    uSunDir: { value: THREE.Vector3 };
    uFogColor: { value: THREE.Color };
    uFogDensity: { value: number };
    uDeepWater: { value: THREE.Color };
    uMidWater: { value: THREE.Color };
    uSkyReflLow: { value: THREE.Color };
    uSkyReflHigh: { value: THREE.Color };
    uSpecTight: { value: THREE.Color };
    uSpecMid: { value: THREE.Color };
    uSpecStrength: { value: number };
    uOriginOffset: { value: THREE.Vector3 };
    uWaterNormalMap: { value: THREE.Texture };
  } | null = null;
  let lighthouseBeacon: THREE.Object3D | null = null;
  let getOwLighthouseBeacon: (() => THREE.Object3D | null) | null = null;
  let owWaterUniforms: OpenWorldWaterUniforms | null = null;
  let owOriginUniform: { value: THREE.Vector3 } | null = null;
  let owWindTimeUniform: { value: number } | null = null;
  let floatingYacht: THREE.Object3D | null = null;
  let getOwFloatingYacht: (() => THREE.Object3D | null) | null = null;
  let yachtBaseY = 14.32;
  let owPetalUniforms: OpenWorldPetalUniforms | null = null;
  let updateOwStreaming:
    | ((
        camX: number,
        camZ: number,
        camFwdX: number,
        camFwdZ: number,
        carX: number,
        carZ: number,
        onChunkLoaded?: (chunk: THREE.Group) => void,
        onChunkDisposed?: (chunk: THREE.Group) => void
      ) => void)
    | null = null;
  let disposeOwStreamer: (() => void) | null = null;
  let onChunkLoadedCb: ((chunk: THREE.Group) => void) | null = null;
  let sailboats: THREE.Object3D[] = [];
  let horizonRingGroup: THREE.Group | null = null;
  let originX = 0;
  let originZ = 0;
  let csmActive = false;
  let currentTod: TimeOfDay = initialTimeOfDay;

  if (isFreeroam) {
    // 3..7 (Endless Square Mode): Pacific Apex Coastal Proving Ground & Drift Park with Stadium Floodlights & 360 Horizon Ring
    horizonRingGroup = buildFreeroamArena(
      group,
      textures,
      isSoftwareGl,
      registerGlowMat,
      registerFacadeMat,
      registerRoadMat
    );
  } else {
    // 3. Realistic Pacific Ocean Plane at y = 0 with Multi-Directional Swells & Dynamic Time-of-Day Reflections
    const oceanGeo = new THREE.PlaneGeometry(5200, 5200, 1, 1);
    oceanGeo.rotateX(-Math.PI / 2);
    oceanUniforms = {
      uTime: { value: 0 },
      uSunDir: { value: sunDirection.clone() },
      uFogColor: { value: fogColor.clone() },
      uFogDensity: {
        value: (isOpenWorld ? 0.0005 : isStraight ? 0.00078 : 0.00095) * initPreset.fogScale,
      },
      uDeepWater: { value: new THREE.Color(initPreset.deepWater) },
      uMidWater: { value: new THREE.Color(initPreset.midWater) },
      uSkyReflLow: { value: new THREE.Color(initPreset.skyReflLow) },
      uSkyReflHigh: { value: new THREE.Color(initPreset.skyReflHigh) },
      uSpecTight: { value: new THREE.Color(initPreset.specTight) },
      uSpecMid: { value: new THREE.Color(initPreset.specMid) },
      uSpecStrength: { value: initPreset.specStrength },
      uOriginOffset: { value: new THREE.Vector3(0, 0, 0) },
      uWaterNormalMap: { value: textures.waterNormalMap },
    };
    const oceanMat = new THREE.ShaderMaterial({
      uniforms: oceanUniforms,
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        varying vec3 vWorldPos;
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        uniform vec3 uDeepWater;
        uniform vec3 uMidWater;
        uniform vec3 uSkyReflLow;
        uniform vec3 uSkyReflHigh;
        uniform vec3 uSpecTight;
        uniform vec3 uSpecMid;
        uniform float uSpecStrength;
        uniform vec3 uOriginOffset;
        uniform sampler2D uWaterNormalMap;

        void main() {
          vec2 p = (vWorldPos + uOriginOffset).xz;
          float dist = length(cameraPosition - vWorldPos);

          // Long rolling coastal swells
          float w1 = sin(dot(p, vec2(0.048, 0.030)) + uTime * 0.92);
          float w2 = sin(dot(p, vec2(-0.036, 0.068)) - uTime * 1.18) * 0.65;
          float w3 = sin(dot(p, vec2(0.095, -0.072)) + uTime * 1.65) * 0.34;

          // Dual non-harmonic wave normal UVs (1.0x + 33-deg rotated 0.37x) + slow macro warp to eliminate tiling/checkerboard!
          vec2 baseUv = p * 0.019;
          vec2 uvA = baseUv * 1.0 + vec2(uTime * 0.022, -uTime * 0.016);
          // Rotate 33 degrees (cos 33 = 0.83867, sin 33 = 0.54464) and scale by non-harmonic 0.37
          vec2 rot33 = vec2(baseUv.x * 0.83867 - baseUv.y * 0.54464, baseUv.x * 0.54464 + baseUv.y * 0.83867);
          vec2 uvB = rot33 * 0.37 + vec2(-uTime * 0.018, uTime * 0.014);
          // Ultra-low-frequency 67-deg domain breakup so distant ocean horizon never repeats
          vec2 rot67 = vec2(baseUv.x * 0.39073 - baseUv.y * 0.92050, baseUv.x * 0.92050 + baseUv.y * 0.39073);
          vec2 uvC = rot67 * 0.137 + vec2(uTime * 0.008, uTime * 0.006);
          vec3 nMapA = texture2D(uWaterNormalMap, uvA).rgb * 2.0 - 1.0;
          vec3 nMapB = texture2D(uWaterNormalMap, uvB).rgb * 2.0 - 1.0;
          vec3 nMapC = texture2D(uWaterNormalMap, uvC).rgb * 2.0 - 1.0;
          float fineAtten = 1.0 - smoothstep(90.0, 520.0, dist) * 0.78;
          float distAtten = 1.0 - smoothstep(140.0, 950.0, dist) * 0.62;

          float nx = ((w1 * 0.048 - w2 * 0.036 + w3 * 0.095) * 0.38 + (nMapA.x * 0.38 * fineAtten + nMapB.x * 0.36 + nMapC.x * 0.20)) * distAtten;
          float nz = ((w1 * 0.030 + w2 * 0.068 - w3 * 0.072) * 0.38 + (nMapA.y * 0.38 * fineAtten + nMapB.y * 0.36 + nMapC.y * 0.20)) * distAtten;
          vec3 N = normalize(vec3(nx, 1.0, nz));

          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 L = normalize(uSunDir);
          float ndotv = max(dot(N, V), 0.001);
          // Physically accurate Schlick Fresnel for clear coastal seawater (F0 = 0.02)
          float fresnel = clamp(0.02 + 0.98 * pow(1.0 - ndotv, 5.0), 0.02, 0.96);

          // Rich deep azure -> sunlit coastal teal subsurface water scatter
          float shallowBand = clamp(0.5 + 0.5 * (w1 * 0.42 + w2 * 0.28 + nMapA.x * 0.25), 0.0, 1.0);
          float backScatter = pow(max(dot(-V, L), 0.0), 3.0) * max(0.0, w1 * 0.5 + 0.5) * 0.22;
          vec3 baseSea = mix(uDeepWater, uMidWater, shallowBand) + uMidWater * vec3(0.25, 0.72, 0.75) * backScatter;

          // Crisp reflected sky dome gradient + warm sun reflection
          vec3 R = reflect(-V, N);
          float skyPitch = clamp(R.y * 1.45, 0.0, 1.0);
          vec3 skyRefl = mix(uSkyReflHigh, uSkyReflLow, smoothstep(0.0, 0.65, skyPitch));
          skyRefl += uSpecMid * pow(max(dot(R, L), 0.0), 8.0) * 0.35;
          vec3 col = mix(baseSea, skyRefl, clamp(fresnel * 0.88 + 0.08, 0.0, 0.92));

          // Bright low-sun specular glitter path across choppy wave facets!
          vec3 H = normalize(L + V);
          float ndoth = max(dot(N, H), 0.0);
          float glitterSparkle = pow(ndoth, 340.0) * 4.4;
          float specTight = pow(ndoth, 92.0) * 1.65;
          float specRibbon = pow(ndoth, 18.0) * 0.36;
          col += (uSpecTight * (glitterSparkle + specTight) + uSpecMid * specRibbon) * uSpecStrength;

          // Subtle whitecap foam flecks on steep wave crests
          float crest = smoothstep(1.28, 1.78, w1 + w2 + w3 + (nMapA.x + nMapB.y) * 0.38);
          col = mix(col, vec3(0.92, 0.96, 0.99), crest * 0.26 * distAtten);

          vec3 viewRay = (vWorldPos - cameraPosition) / max(dist, 0.0001);
          // Keep foreground & mid coastal ocean vivid azure before blending gracefully into distant horizon mist
          float fogFactor = 1.0 - exp(-uFogDensity * 1.45 * max(0.0, dist - 55.0));
          float sunDot = max(dot(viewRay, L), 0.0);
          float mie = pow(sunDot, 3.8) * 0.55 + pow(sunDot, 12.0) * 0.42;
          vec3 atmosCol = uFogColor + uSpecMid * mie * 0.36 * smoothstep(40.0, 260.0, dist);
          col = mix(col, atmosCol, clamp(fogFactor, 0.0, 0.92));

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    ocean = new THREE.Mesh(oceanGeo, oceanMat);
    ocean.position.set(isOpenWorld ? 0 : isStraight ? -400 : 220, 0, isOpenWorld ? 0 : isStraight ? 1200 : 80);
    group.add(ocean);

    if (isOpenWorld) {
      const owHandles = buildOpenWorldIsland(
        group,
        textures,
        isSoftwareGl,
        registerGlowMat,
        registerFacadeMat,
        registerRoadMat,
        atmosUniforms,
        roadMirrorUniforms,
        roadMeshes
      );
      lighthouseBeacon = owHandles.lighthouseBeacon;
      getOwLighthouseBeacon = owHandles.getLighthouseBeacon;
      owWaterUniforms = owHandles.waterUniforms;
      owOriginUniform = owHandles.originOffsetUniform;
      owWindTimeUniform = owHandles.windTimeUniform;
      floatingYacht = owHandles.floatingYacht;
      getOwFloatingYacht = owHandles.getFloatingYacht;
      if (floatingYacht) yachtBaseY = floatingYacht.position.y;
      owPetalUniforms = owHandles.petalUniforms;
      updateOwStreaming = owHandles.updateStreaming;
      disposeOwStreamer = owHandles.disposeStreamer;
    } else {
      const sStart = isStraight ? -420 : 0;
      const sEnd = isStraight ? track.totalLength + 840 : track.totalLength;
      const segs = isStraight ? 520 : 460;

      // 4. Photorealistic PBR Highway + Crisp Lane Overlay + Retaining Wall + Concrete Curbs + Vertex-Colored Basalt Cliffs
      buildHighwayRibbon(
        group,
        track,
        textures,
        sStart,
        sEnd,
        segs,
        isSoftwareGl,
        registerGlowMat,
        registerRoadMat,
        roadMirrorUniforms,
        roadMeshes
      );

      // 5. Architectural Steel-Truss Highway Gantries with California Hwy 1 Overhead Signage
      const signTex = isStraight ? textures.gantrySignStraight : textures.gantrySignCircuit;
      if (isStraight) {
        buildCoastalArch(group, track, 30, signTex, true, textures.startFinishMap, registerGlowMat);
        buildCoastalArch(group, track, 830, signTex, false, textures.startFinishMap, registerGlowMat);
        buildCoastalArch(group, track, 1630, signTex, false, textures.startFinishMap, registerGlowMat);
        buildCoastalArch(group, track, 2430, signTex, true, textures.startFinishMap, registerGlowMat);
      } else {
        buildCoastalArch(group, track, 28, signTex, true, textures.startFinishMap, registerGlowMat);
        buildCoastalArch(group, track, track.totalLength * 0.54, signTex, false, textures.startFinishMap, registerGlowMat);
      }

      // 5b. Sculpted Architectural Concrete Highway Overpasses & Cliffside Pacific Glass Villas!
      buildCoastalOverpassesAndVillas(group, track, textures, registerGlowMat, registerFacadeMat);

      // 6. Detailed Roadside Infrastructure (Streetlights, Guardrail Posts, Cat's-Eyes, Chevrons, Boulders, Palms & Pines)
      buildRoadsideDetailsAndFoliage(group, track, textures, sStart, sEnd, registerGlowMat);

      // 7. Pacific Coast Landmarks: Lighthouse + Sailboats + Mountains + Sea Stacks + Textured Bay City Skyline
      const landmarks = buildCoastalLandmarksAndHorizon(group, track, textures, registerFacadeMat);
      lighthouseBeacon = landmarks.lighthouseBeacon;
      sailboats = landmarks.sailboats;
    }
  }

  // Apply volumetric Forza atmospheric shader fog across every built-in PBR world material
  const visitedAtmosMats = new Set<THREE.Material>();
  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (
        !m ||
        visitedAtmosMats.has(m) ||
        !(m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshPhysicalMaterial) ||
        ('fog' in m && (m as { fog?: boolean }).fog === false)
      ) {
        continue;
      }
      visitedAtmosMats.add(m);
      applyForzaAtmosphericFog(m, atmosUniforms);
    }
  });

  // 8. Golden-Hour Screen-Projected Lens Flare
  const flareGroup = new THREE.Group();
  const haloMat = new THREE.SpriteMaterial({
    map: textures.flareHalo,
    color: 0xffd28a,
    transparent: true,
    opacity: 0.65,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
  });
  const haloSprite = new THREE.Sprite(haloMat);
  haloSprite.scale.set(250, 250, 1);

  const streakMat = new THREE.SpriteMaterial({
    map: textures.flareStreak,
    color: 0xffaa55,
    transparent: true,
    opacity: 0.45,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
  });
  const streakSprite = new THREE.Sprite(streakMat);
  streakSprite.scale.set(400, 44, 1);

  const ghostMat = new THREE.SpriteMaterial({
    map: textures.flareHalo,
    color: 0x38d9ff,
    transparent: true,
    opacity: 0.16,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
  });
  const ghostSprite = new THREE.Sprite(ghostMat);
  ghostSprite.scale.set(64, 64, 1);

  flareGroup.add(haloSprite, streakSprite, ghostSprite);
  flareGroup.renderOrder = 10;
  group.add(flareGroup);

  let currentFlareStrength = initPreset.flareStrength;

  const applyTimeOfDay = (tod: TimeOfDay) => {
    currentTod = tod;
    const p = ATMOSPHERE_PRESETS[tod];
    sunDirection.set(...p.sunDir).normalize();

    skyUniforms.uSunDir.value.copy(sunDirection);
    skyUniforms.uZenith.value.setHex(p.zenith);
    skyUniforms.uMidSky.value.setHex(p.midSky);
    skyUniforms.uHorizon.value.setHex(p.horizon);
    skyUniforms.uSunColor.value.setHex(p.sunColor);
    skyUniforms.uSunGlow.value.setHex(p.sunGlow);
    skyUniforms.uCloudShadow.value.setHex(p.cloudShadow);
    skyUniforms.uCloudLit.value.setHex(p.cloudLit);
    skyUniforms.uHazeColor.value.setHex(p.hazeColor);
    skyUniforms.uNightMix.value = p.nightMix;
    skyUniforms.uDayMix.value = p.dayMix;

    fogColor.setHex(p.fogColor);
    sceneFog.color.copy(fogColor);
    sceneFog.density = baseFogDensity * p.fogScale;
    updateForzaAtmosphereUniforms(atmosUniforms, tod, sunDirection, isOpenWorld ? 1.0 : 1.15);

    sunLight.color.setHex(p.sunLightColor);
    // When 4-Cascade CSM handles the primary directional sun + shadows on GPU, dim fallback sunLight cleanly so lighting stays exact!
    sunLight.intensity = csmActive ? 0.0 : p.sunLightIntensity;
    sunLight.position.copy(sunDirection).multiplyScalar(120);

    hemiLight.color.setHex(p.hemiSky);
    hemiLight.groundColor.setHex(p.hemiGround);
    hemiLight.intensity = p.hemiIntensity;

    rimLight.color.setHex(p.rimColor);
    rimLight.intensity = p.rimIntensity;

    if (oceanUniforms) {
      oceanUniforms.uSunDir.value.copy(sunDirection);
      oceanUniforms.uFogColor.value.copy(atmosUniforms.uAtmosHorizonColor.value);
      oceanUniforms.uFogDensity.value =
        (isOpenWorld ? 0.0005 : isStraight ? 0.00078 : 0.00095) * p.fogScale;
      oceanUniforms.uDeepWater.value.setHex(p.deepWater);
      oceanUniforms.uMidWater.value.setHex(p.midWater);
      oceanUniforms.uSkyReflLow.value.setHex(p.skyReflLow);
      oceanUniforms.uSkyReflHigh.value.setHex(p.skyReflHigh);
      oceanUniforms.uSpecTight.value.setHex(p.specTight);
      oceanUniforms.uSpecMid.value.setHex(p.specMid);
      oceanUniforms.uSpecStrength.value = p.specStrength;
    }

    if (owWaterUniforms) {
      owWaterUniforms.uSunDir.value.copy(sunDirection);
      owWaterUniforms.uFogColor.value.copy(atmosUniforms.uAtmosHorizonColor.value);
      owWaterUniforms.uFogDensity.value = 0.00046 * p.fogScale;
      owWaterUniforms.uSkyLow.value.setHex(p.skyReflLow);
      owWaterUniforms.uSkyHigh.value.setHex(p.skyReflHigh);
      owWaterUniforms.uSunSpec.value.setHex(p.specTight);
      owWaterUniforms.uSpecStrength.value = p.specStrength;
      owWaterUniforms.uNightMix.value = p.nightMix;
    }
    if (owPetalUniforms) {
      owPetalUniforms.uNightMix.value = p.nightMix;
      owPetalUniforms.uSunDir.value.copy(sunDirection);
    }

    currentFlareStrength = p.flareStrength;
    haloMat.color.setHex(p.sunColor);
    streakMat.color.setHex(p.sunGlow);

    for (const item of nightGlowMaterials) {
      if (tod === 'morning' || tod === 'noon') {
        item.mat.color.copy(item.dayColor);
      } else if (tod === 'sunset') {
        item.mat.color.copy(item.sunsetColor);
      } else {
        item.mat.color.copy(item.nightColor);
      }
    }

    const facadeEmissive = tod === 'morning' || tod === 'noon' ? 0.0 : tod === 'sunset' ? 0.65 : 3.25;
    for (const fm of facadeMaterials) {
      fm.emissiveIntensity = facadeEmissive;
    }

    // Strada-grade weathered velvety damp charcoal asphalt: cohesive satin sheen without blown-out hotspots
    const roadEnv = tod === 'morning' ? 0.84 : tod === 'noon' ? 0.74 : tod === 'sunset' ? 0.92 : 1.15;
    const roadTint =
      tod === 'morning' ? 0x4c5058 : tod === 'noon' ? 0x52565e : tod === 'sunset' ? 0x49484f : 0x485162;
    for (const rm of roadMaterials) {
      rm.roughness = tod === 'night' ? 0.76 : tod === 'sunset' ? 0.86 : 0.94;
      rm.envMapIntensity = roadEnv;
      rm.color.setHex(roadTint);
    }
    roadMirrorUniforms.uRoadSunDir.value.copy(sunDirection);
    roadMirrorUniforms.uRoadKeyLight.value.setHex(p.sunLightColor);
    roadMirrorUniforms.uDampness.value =
      tod === 'sunset' ? 0.76 : tod === 'night' ? 0.88 : tod === 'morning' ? 0.42 : 0.24;
  };
  applyTimeOfDay(initialTimeOfDay);

  const _camForward = new THREE.Vector3();
  const _sunWorldPos = new THREE.Vector3();

  const setOriginOffset = (ox: number, oz: number) => {
    originX = ox;
    originZ = oz;
    group.position.set(-ox, 0, -oz);
    if (oceanUniforms) oceanUniforms.uOriginOffset.value.set(ox, 0, oz);
    if (owWaterUniforms) owWaterUniforms.uOriginOffset.value.set(ox, 0, oz);
    if (owOriginUniform) owOriginUniform.value.set(ox, 0, oz);
  };

  const setCsmActive = (active: boolean) => {
    csmActive = active;
    sunLight.visible = !active;
    sunLight.castShadow = !isSoftwareGl && !active;
    sunLight.intensity = active ? 0.0 : ATMOSPHERE_PRESETS[currentTod].sunLightIntensity;
  };

  const syncTodForDynamicMaterials = (tod: TimeOfDay) => {
    for (const item of nightGlowMaterials) {
      if (tod === 'morning' || tod === 'noon') item.mat.color.copy(item.dayColor);
      else if (tod === 'sunset') item.mat.color.copy(item.sunsetColor);
      else item.mat.color.copy(item.nightColor);
    }
    const facadeEmissive = tod === 'morning' || tod === 'noon' ? 0.0 : tod === 'sunset' ? 0.65 : 3.25;
    for (const fm of facadeMaterials) {
      fm.emissiveIntensity = facadeEmissive;
    }
  };

  const unregisterChunkMaterials = (chunk: THREE.Group) => {
    const chunkMats = new Set<THREE.Material>();
    chunk.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh || !m.material) return;
      const arr = Array.isArray(m.material) ? m.material : [m.material];
      for (const mt of arr) if (mt) chunkMats.add(mt);
    });
    for (let i = nightGlowMaterials.length - 1; i >= 0; i--) {
      if (chunkMats.has(nightGlowMaterials[i].mat)) {
        nightGlowMaterials.splice(i, 1);
      }
    }
    for (let i = facadeMaterials.length - 1; i >= 0; i--) {
      if (chunkMats.has(facadeMaterials[i])) {
        facadeMaterials.splice(i, 1);
      }
    }
  };

  const handleChunkLoaded = (chunk: THREE.Group) => {
    syncTodForDynamicMaterials(currentTod);
    onChunkLoadedCb?.(chunk);
  };

  return {
    group,
    sunDirection,
    sunLight,
    roadMirrorUniforms,
    roadMeshes,
    setTimeOfDay: applyTimeOfDay,
    setOriginOffset,
    setCsmActive,
    setOnChunkLoaded: (cb) => {
      onChunkLoadedCb = cb;
    },
    update: (timeSec, camera, carPos, carSpeedMs = 0) => {
      skyUniforms.uTime.value = timeSec;
      if (oceanUniforms) oceanUniforms.uTime.value = timeSec;
      if (owWaterUniforms) owWaterUniforms.uTime.value = timeSec;
      if (owPetalUniforms) {
        owPetalUniforms.uTime.value = timeSec;
        owPetalUniforms.uCarPos.value.set(carPos.x + originX, carPos.y, carPos.z + originZ);
        owPetalUniforms.uCarSpeed.value = carSpeedMs;
      }
      if (owWindTimeUniform) owWindTimeUniform.value = timeSec;

      // Sky dome, horizon ring, sun light & lens flare live inside `group` (shifted by -origin),
      // so add (+originX, 0, +originZ) to keep them rock-solid around the camera in GPU space!
      const camWorldX = camera.position.x + originX;
      const camWorldY = camera.position.y;
      const camWorldZ = camera.position.z + originZ;
      skyDome.position.set(camWorldX, camWorldY, camWorldZ);

      if (horizonRingGroup) {
        horizonRingGroup.position.set(camWorldX, 18.0, camWorldZ);
      }

      if (isStraight && ocean) {
        ocean.position.z = carPos.z + originZ + 400;
      }

      camera.getWorldDirection(_camForward);

      // Spatial Visibility Biome Chunk Streaming: load visible/approaching chunks, dispose distant behind-camera chunks!
      if (updateOwStreaming) {
        updateOwStreaming(
          camWorldX,
          camWorldZ,
          _camForward.x,
          _camForward.z,
          carPos.x + originX,
          carPos.z + originZ,
          handleChunkLoaded,
          unregisterChunkMaterials
        );
      }

      const activeBeacon = getOwLighthouseBeacon ? getOwLighthouseBeacon() : lighthouseBeacon;
      if (activeBeacon) {
        activeBeacon.rotation.y = timeSec * 0.55;
      }

      const activeYacht = getOwFloatingYacht ? getOwFloatingYacht() : floatingYacht;
      if (activeYacht) {
        activeYacht.position.y = yachtBaseY + Math.sin(timeSec * 1.45) * 0.09;
        activeYacht.rotation.z = Math.sin(timeSec * 1.15) * 0.042;
        activeYacht.rotation.x = Math.cos(timeSec * 0.85) * 0.022;
      }

      for (let i = 0; i < sailboats.length; i++) {
        const boat = sailboats[i];
        boat.rotation.z = Math.sin(timeSec * 1.15 + i * 1.7) * 0.045;
        boat.rotation.x = Math.cos(timeSec * 0.9 + i * 2.1) * 0.025;
      }

      if (!isSoftwareGl && !csmActive) {
        // Texel-snapped directional follow shadow frustum to eliminate shadow edge shimmering while driving
        const frustumWidth = sunLight.shadow.camera.right - sunLight.shadow.camera.left;
        const mapW = Math.max(512, sunLight.shadow.mapSize.x);
        const texelWorld = frustumWidth / mapW;
        const snapX = Math.round((carPos.x + originX) / texelWorld) * texelWorld;
        const snapY = Math.round(carPos.y / texelWorld) * texelWorld;
        const snapZ = Math.round((carPos.z + originZ) / texelWorld) * texelWorld;
        sunLight.target.position.set(snapX, snapY, snapZ);
        sunLight.position.copy(sunLight.target.position).addScaledVector(sunDirection, 95);
        sunLight.target.updateMatrixWorld();
      }

      const sunAlign = _camForward.dot(sunDirection);
      const flareAlpha = THREE.MathUtils.smoothstep(sunAlign, 0.42, 0.95) * currentFlareStrength;

      flareGroup.visible = flareAlpha > 0.01;
      if (flareGroup.visible) {
        _sunWorldPos.set(camWorldX, camWorldY, camWorldZ).addScaledVector(sunDirection, 950);
        haloSprite.position.copy(_sunWorldPos);
        streakSprite.position.copy(_sunWorldPos);
        ghostSprite.position
          .set(camWorldX, camWorldY, camWorldZ)
          .addScaledVector(_camForward, 650)
          .lerp(_sunWorldPos, 0.45);
        haloMat.opacity = flareAlpha * 0.65;
        streakMat.opacity = flareAlpha * 0.44;
        ghostMat.opacity = flareAlpha * 0.16;
      }
    },
    dispose: () => {
      disposeOwStreamer?.();
      const disposedGeos = new Set<THREE.BufferGeometry>();
      const disposedMats = new Set<THREE.Material>();
      group.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          if (m.geometry && !disposedGeos.has(m.geometry)) {
            disposedGeos.add(m.geometry);
            m.geometry.dispose();
          }
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const mt of mats) {
            if (mt && !disposedMats.has(mt)) {
              disposedMats.add(mt);
              mt.dispose();
            }
          }
        } else if ((obj as THREE.Sprite).isSprite) {
          const sp = obj as THREE.Sprite;
          if (sp.material && !disposedMats.has(sp.material)) {
            disposedMats.add(sp.material);
            sp.material.dispose();
          }
        }
      });
    },
  };
}

function buildHighwayRibbon(
  parent: THREE.Group,
  track: CoastalTrack,
  textures: ProceduralTextureSet,
  sStart: number,
  sEnd: number,
  segs: number,
  isSoftwareGl: boolean,
  registerGlowMat: (nightHex: number, dayHex?: number, sunsetHex?: number) => THREE.MeshBasicMaterial,
  registerRoadMat: (mat: THREE.MeshStandardMaterial) => THREE.MeshStandardMaterial,
  roadMirrorUniforms?: StradaRoadMirrorUniforms,
  roadMeshesOut?: THREE.Object3D[]
): void {
  const isStraight = track.mode === 'straight';
  const roadHalfW = track.roadHalfWidth;
  const barrierHalfW = track.barrierHalfWidth;

  const roadPos: number[] = [];
  const roadNorm: number[] = [];
  const roadUv: number[] = [];
  const roadIdx: number[] = [];

  const lanePos: number[] = [];
  const laneNorm: number[] = [];
  const laneUv: number[] = [];

  // Weathered Concrete Jersey Curbs + Inland Highway Retaining Wall
  const curbPos: number[] = [];
  const curbNorm: number[] = [];
  const curbUv: number[] = [];
  const curbIdx: number[] = [];

  const retainPos: number[] = [];
  const retainNorm: number[] = [];
  const retainUv: number[] = [];
  const retainIdx: number[] = [];

  // Slim neon edge accent rails
  const leftNeonPos: number[] = [];
  const leftNeonIdx: number[] = [];
  const rightNeonPos: number[] = [];
  const rightNeonIdx: number[] = [];

  // Multi-tiered vertex-colored coastal basalt cliffs (8 strata vertices per slice)
  const cliffPos: number[] = [];
  const cliffUv: number[] = [];
  const cliffCol: number[] = [];
  const cliffIdx: number[] = [];

  const spanLen = sEnd - sStart;
  const asphaltVRepeat = spanLen / 7.5;
  const laneVRepeat = spanLen / 18;
  const curbVRepeat = spanLen / 8.5;

  // Periodic frequency so cliffs on Straight Highway repeat seamlessly every 2,400m
  const kCliff = isStraight ? (Math.PI * 2) / track.totalLength : 1;

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const s = sStart + t * spanLen;
    const f = track.sampleExtended(s, 0);
    const vAsphalt = t * asphaltVRepeat;
    const vLane = t * laneVRepeat;
    const vCurb = t * curbVRepeat;

    const rX = f.right.x;
    const rY = f.right.y;
    const rZ = f.right.z;
    const uX = f.up.x;
    const uY = f.up.y;
    const uZ = f.up.z;

    const lx = f.point.x - rX * roadHalfW;
    const ly = f.point.y - rY * roadHalfW;
    const lz = f.point.z - rZ * roadHalfW;

    const rx = f.point.x + rX * roadHalfW;
    const ry = f.point.y + rY * roadHalfW;
    const rz = f.point.z + rZ * roadHalfW;

    roadPos.push(lx, ly, lz, rx, ry, rz);
    roadNorm.push(uX, uY, uZ, uX, uY, uZ);
    roadUv.push(0, vAsphalt, isStraight ? 3.0 : 2.4, vAsphalt);

    const lift = 0.022;
    lanePos.push(
      lx + uX * lift, ly + uY * lift, lz + uZ * lift,
      rx + uX * lift, ry + uY * lift, rz + uZ * lift
    );
    laneNorm.push(uX, uY, uZ, uX, uY, uZ);
    laneUv.push(0, vLane, 1, vLane);

    // Concrete Jersey Barriers (left & right shoulders)
    const railW = barrierHalfW + 0.25;
    const curbH = 0.84;
    const rLBaseX = f.point.x - rX * railW;
    const rLBaseY = f.point.y - rY * railW;
    const rLBaseZ = f.point.z - rZ * railW;
    const rRBaseX = f.point.x + rX * railW;
    const rRBaseY = f.point.y + rY * railW;
    const rRBaseZ = f.point.z + rZ * railW;

    curbPos.push(
      rLBaseX, rLBaseY, rLBaseZ,
      rLBaseX + uX * curbH, rLBaseY + uY * curbH, rLBaseZ + uZ * curbH,
      rRBaseX, rRBaseY, rRBaseZ,
      rRBaseX + uX * curbH, rRBaseY + uY * curbH, rRBaseZ + uZ * curbH
    );
    curbNorm.push(
      rX, rY, rZ, rX, rY, rZ,
      -rX, -rY, -rZ, -rX, -rY, -rZ
    );
    curbUv.push(
      vCurb, 0, vCurb, 0.35,
      vCurb, 0, vCurb, 0.35
    );

    // Inland Weathered Concrete Retaining Wall just behind left shoulder (3.6m tall coastal Highway 1 engineering!)
    const wallDist = roadHalfW + 1.65;
    const wallH = 3.6;
    const wBaseX = f.point.x - rX * wallDist;
    const wBaseY = f.point.y - rY * wallDist - 0.35;
    const wBaseZ = f.point.z - rZ * wallDist;
    retainPos.push(
      wBaseX, wBaseY, wBaseZ,
      wBaseX - rX * 0.45 + uX * wallH, wBaseY + uY * wallH, wBaseZ - rZ * 0.45 + uZ * wallH
    );
    retainNorm.push(rX, rY, rZ, rX, rY, rZ);
    retainUv.push(vCurb * 0.7, 0, vCurb * 0.7, 1);

    // Slim refined neon edge light strips recessed below guardrail cap
    const neonY0 = curbH - 0.13;
    const neonY1 = curbH - 0.02;
    const inset = 0.07;
    leftNeonPos.push(
      rLBaseX + rX * inset + uX * neonY0, rLBaseY + rY * inset + uY * neonY0, rLBaseZ + rZ * inset + uZ * neonY0,
      rLBaseX + rX * inset + uX * neonY1, rLBaseY + rY * inset + uY * neonY1, rLBaseZ + rZ * inset + uZ * neonY1
    );
    rightNeonPos.push(
      rRBaseX - rX * inset + uX * neonY0, rRBaseY - rY * inset + uY * neonY0, rRBaseZ - rZ * inset + uZ * neonY0,
      rRBaseX - rX * inset + uX * neonY1, rRBaseY - rY * inset + uY * neonY1, rRBaseZ - rZ * inset + uZ * neonY1
    );

    // Multi-tiered organic coastal basalt cliff profile (periodic on Straight Highway!)
    const a1 = isStraight ? s * kCliff * 12 : s * 0.031;
    const a2 = isStraight ? s * kCliff * 28 : s * 0.083;
    const a3 = isStraight ? s * kCliff * 56 : s * 0.17;
    const b1 = isStraight ? s * kCliff * 16 : s * 0.049;
    const b2 = isStraight ? s * kCliff * 8 : s * 0.021;

    const crag1 = Math.sin(a1) * 7.5 + Math.cos(a2) * 3.8 + Math.sin(a3) * 1.8;
    const crag2 = Math.sin(b1 + 1.3) * 14.0 + Math.cos(b2) * 10.0 + Math.sin(a2 * 1.4) * 3.2;
    const crag3 = Math.cos(a2 * 0.8 + 2.4) * 5.0 + Math.sin(a3 * 0.9) * 2.2;

    const oBaseDist = 30 + Math.abs(crag1) * 1.15;
    const oLedgeDist = 11.5 + Math.abs(crag3) * 0.7;
    const oLedgeY = Math.max(2.2, ry * 0.46 + crag3 * 0.45);

    const inWallDist = 10.5 + Math.abs(crag3) * 0.65;
    const inWallY = ly + 8.5 + Math.abs(crag3) * 0.8;

    const inTerraceDist = 26 + Math.abs(crag1) * 0.9;
    const inTerraceY = ly + 17.5 + Math.abs(crag1) * 0.95;

    const inPeakDist = 78 + Math.abs(crag2) * 1.15;
    const inPeakY = Math.max(14, ly + 34 + crag2 * 1.1);

    cliffPos.push(
      rx + rX * oBaseDist, -4.5, rz + rZ * oBaseDist,           // 0: wet dark sea-level basalt
      rx + rX * oLedgeDist, oLedgeY, rz + rZ * oLedgeDist,      // 1: mid coastal cliff ledge
      rx + rX * 0.4, ry - 0.52, rz + rZ * 0.4,                  // 2: road outer under-ledge
      lx - rX * 1.8, ly + 2.8, lz - rZ * 1.8,                   // 3: top of inland retaining wall
      lx - rX * inWallDist, inWallY, lz - rZ * inWallDist,      // 4: steep sunlit sandstone/basalt cliff face
      lx - rX * inTerraceDist, inTerraceY, lz - rZ * inTerraceDist, // 5: lush olive coastal chaparral terrace
      lx - rX * inPeakDist, inPeakY, lz - rZ * inPeakDist       // 6: high mountain scrub ridge
    );

    // Lush California Big Sur geology: dark surf basalt -> golden coastal sandstone -> vibrant olive-emerald coastal chaparral -> deep pine ridge!
    const chapMix = 0.5 + 0.5 * Math.sin(s * 0.032 + 1.2);
    cliffCol.push(
      0.30, 0.30, 0.34, // 0: wet dark basalt at ocean level
      0.74, 0.64, 0.54, // 1: coastal sandstone ledge
      0.66, 0.58, 0.50, // 2: road under-ledge rock
      0.68, 0.60, 0.52, // 3: retaining wall rock toe
      0.76 - chapMix * 0.18, 0.66 + chapMix * 0.06, 0.50 - chapMix * 0.12, // 4: coastal sandstone + sage outcrops
      0.30 + chapMix * 0.10, 0.54 + chapMix * 0.08, 0.28, // 5: vibrant California coastal chaparral & meadow terrace
      0.22, 0.42, 0.24  // 6: deep coastal cypress & pine mountain ridge
    );

    const uvV = t * (spanLen / 30);
    cliffUv.push(
      0.0, uvV,
      0.28, uvV,
      0.46, uvV,
      0.56, uvV,
      0.84, uvV,
      1.18, uvV,
      1.68, uvV
    );

    if (i < segs) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      roadIdx.push(a, b, c, b, d, c);
      leftNeonIdx.push(a, b, c, b, d, c);
      rightNeonIdx.push(a, c, b, b, c, d);
      retainIdx.push(a, b, c, b, d, c);

      const ra = i * 4;
      curbIdx.push(
        ra, ra + 1, ra + 4, ra + 1, ra + 5, ra + 4,
        ra + 2, ra + 6, ra + 3, ra + 3, ra + 6, ra + 7
      );

      const ca = i * 7;
      const cb = (i + 1) * 7;
      cliffIdx.push(
        ca + 0, cb + 0, ca + 1, ca + 1, cb + 0, cb + 1,
        ca + 1, cb + 1, ca + 2, ca + 2, cb + 1, cb + 2,
        ca + 3, cb + 3, ca + 4, ca + 4, cb + 3, cb + 4,
        ca + 4, cb + 4, ca + 5, ca + 5, cb + 4, cb + 5,
        ca + 5, cb + 5, ca + 6, ca + 6, cb + 5, cb + 6
      );
    }
  }

  // Wet Asphalt Highway Mesh
  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
  roadGeo.setAttribute('normal', new THREE.Float32BufferAttribute(roadNorm, 3));
  roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUv, 2));
  roadGeo.setIndex(roadIdx);

  const roadMat = registerRoadMat(
    new THREE.MeshStandardMaterial({
      color: 0x4b4a50,
      map: textures.asphaltMap,
      normalMap: textures.asphaltNormal,
      normalScale: new THREE.Vector2(0.78, 0.78),
      roughnessMap: textures.asphaltRoughness,
      metalness: 0.05,
      roughness: 0.90,
      envMapIntensity: 1.14,
      side: THREE.DoubleSide,
    })
  );
  roadMat.onBeforeCompile = (shader) => {
    if (roadMirrorUniforms) {
      shader.uniforms.uMirrorMap = roadMirrorUniforms.uMirrorMap;
      shader.uniforms.uMirrorVP = roadMirrorUniforms.uMirrorVP;
      shader.uniforms.uMirrorStrength = roadMirrorUniforms.uMirrorStrength;
      shader.uniforms.uCarWorldPos = roadMirrorUniforms.uCarWorldPos;
      shader.uniforms.uCarWorldFwd = roadMirrorUniforms.uCarWorldFwd;
      shader.uniforms.uCarBrake = roadMirrorUniforms.uCarBrake;
      shader.uniforms.uCarHeadlights = roadMirrorUniforms.uCarHeadlights;
      shader.uniforms.uDampness = roadMirrorUniforms.uDampness;
      shader.uniforms.uRoadSunDir = roadMirrorUniforms.uRoadSunDir;
      shader.uniforms.uRoadKeyLight = roadMirrorUniforms.uRoadKeyLight;
    }
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vHwPos;
        varying vec3 vRoadScenePos;
        varying vec2 vHwUv;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vHwPos = position;
        vRoadScenePos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vHwUv = uv;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vHwPos;
        varying vec2 vHwUv;
        ${roadMirrorUniforms ? STRADA_ROAD_MIRROR_COMMON_GLSL : ''}
        float hwDampNoise(vec2 p) {
          return 0.5 + 0.28 * sin(p.x * 0.042 + cos(p.y * 0.036))
                     + 0.22 * cos(p.y * 0.058 - sin(p.x * 0.048));
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float hwEdge = abs(vHwUv.x * 2.0 - 1.0);
        float hwDamp = smoothstep(0.45, 0.78, hwDampNoise(vHwPos.xz)) * (1.0 - smoothstep(0.82, 0.98, hwEdge));
        diffuseColor.rgb *= mix(1.0, 0.84, hwDamp);
        diffuseColor.rgb *= mix(1.0, 0.66, smoothstep(0.80, 1.0, hwEdge) * 0.74);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float hwEdgeR = abs(vHwUv.x * 2.0 - 1.0);
        float hwDampR = smoothstep(0.40, 0.78, hwDampNoise(vHwPos.xz)) * (1.0 - smoothstep(0.82, 0.98, hwEdgeR));
        roughnessFactor = mix(clamp(roughnessFactor, 0.48, 0.88), 0.34, hwDampR * 0.78);`
      )
      .replace(
        '#include <opaque_fragment>',
        `#include <opaque_fragment>
        ${
          roadMirrorUniforms
            ? `{
          vec3 hViewVec = cameraPosition - vRoadScenePos;
          float hDist = length(hViewVec);
          vec3 hV = hViewVec / max(hDist, 0.0001);
          float hEdge = abs(vHwUv.x * 2.0 - 1.0);
          float hShoulder = smoothstep(0.82, 0.98, hEdge);
          float hWater = hwDampNoise(vHwPos.xz);
          float hPuddle = smoothstep(0.58, 0.82, hWater) * uDampness * (1.0 - hShoulder);
          float hMoisture = uDampness * clamp(0.28 + hWater * 0.52, 0.0, 1.0) * (1.0 - hShoulder * 0.65);

          if (uMirrorStrength > 0.01 && hDist < 220.0) {
            vec4 hmClip = uMirrorVP * vec4(vRoadScenePos, 1.0);
            if (hmClip.w > 0.05) {
              vec2 hmUv = (hmClip.xy / hmClip.w) * 0.5 + 0.5;
              float hmValid = smoothstep(0.0, 0.045, min(min(hmUv.x, hmUv.y), min(1.0 - hmUv.x, 1.0 - hmUv.y)));
              float hmLod = clamp(0.35 + roughnessFactor * 3.1 - hPuddle * 1.1, 0.25, 3.8);
              vec3 hmEnv = textureLod(uMirrorMap, clamp(hmUv, 0.002, 0.998), hmLod).rgb;
              float hFres = pow(1.0 - clamp(hV.y, 0.0, 1.0), 3.16);
              float hRefl = ((0.036 + hFres * 0.34) * hMoisture + (0.28 + 0.36 * hFres) * hPuddle + 0.025 * hFres);
              hRefl *= hmValid * uMirrorStrength * (1.0 - 0.62 * hShoulder) * (1.0 - smoothstep(75.0, 210.0, hDist));
              gl_FragColor.rgb = mix(gl_FragColor.rgb, hmEnv * 1.06, clamp(hRefl, 0.0, 0.68));
            }
          }

          float hCarAo = 1.0;
          vec3 hLocal = stradaCarLocalLight(
            vHwPos,
            uCarWorldPos,
            uCarWorldFwd,
            uRoadSunDir,
            uCarBrake,
            uCarHeadlights,
            0.0,
            hCarAo
          );
          gl_FragColor.rgb = gl_FragColor.rgb * hCarAo + hLocal * (0.34 + 0.48 * hMoisture + 0.32 * hPuddle);
        }`
            : ''
        }`
      );
  };
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = !isSoftwareGl;
  parent.add(roadMesh);
  roadMeshesOut?.push(roadMesh);

  // Crisp Lane Markings Overlay (3-lane expressway vs 2-lane coastal circuit)
  const laneGeo = new THREE.BufferGeometry();
  laneGeo.setAttribute('position', new THREE.Float32BufferAttribute(lanePos, 3));
  laneGeo.setAttribute('normal', new THREE.Float32BufferAttribute(laneNorm, 3));
  laneGeo.setAttribute('uv', new THREE.Float32BufferAttribute(laneUv, 2));
  laneGeo.setIndex(roadIdx);

  const laneMat = new THREE.MeshStandardMaterial({
    map: isStraight ? textures.laneMarkings3Lane : textures.laneMarkings2Lane,
    transparent: true,
    roughness: 0.62,
    metalness: 0.05,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    side: THREE.DoubleSide,
  });
  const laneMesh = new THREE.Mesh(laneGeo, laneMat);
  laneMesh.receiveShadow = !isSoftwareGl;
  laneMesh.renderOrder = 1;
  parent.add(laneMesh);

  // Weathered Concrete Jersey Barriers
  const curbGeo = new THREE.BufferGeometry();
  curbGeo.setAttribute('position', new THREE.Float32BufferAttribute(curbPos, 3));
  curbGeo.setAttribute('normal', new THREE.Float32BufferAttribute(curbNorm, 3));
  curbGeo.setAttribute('uv', new THREE.Float32BufferAttribute(curbUv, 2));
  curbGeo.setIndex(curbIdx);
  const curbMat = new THREE.MeshStandardMaterial({
    color: 0x989ea8,
    map: textures.concreteWallMap,
    roughness: 0.72,
    metalness: 0.18,
    side: THREE.DoubleSide,
  });
  const curbMesh = new THREE.Mesh(curbGeo, curbMat);
  curbMesh.receiveShadow = !isSoftwareGl;
  parent.add(curbMesh);

  // Inland Highway Concrete Retaining Wall along cliff base
  const retainGeo = new THREE.BufferGeometry();
  retainGeo.setAttribute('position', new THREE.Float32BufferAttribute(retainPos, 3));
  retainGeo.setAttribute('normal', new THREE.Float32BufferAttribute(retainNorm, 3));
  retainGeo.setAttribute('uv', new THREE.Float32BufferAttribute(retainUv, 2));
  retainGeo.setIndex(retainIdx);
  const retainMat = new THREE.MeshStandardMaterial({
    color: 0x8e8c88,
    map: textures.concreteWallMap,
    roughness: 0.85,
    metalness: 0.08,
    side: THREE.DoubleSide,
  });
  const retainMesh = new THREE.Mesh(retainGeo, retainMat);
  retainMesh.receiveShadow = !isSoftwareGl;
  parent.add(retainMesh);

  // Time-of-day responsive barrier top rail: realistic galvanized highway trim in Morning, glowing Neon Coastline strips at Sunset/Night!
  const leftRailMat = registerGlowMat(0x22e4ff, 0x6c7582, 0x1fc4de);
  leftRailMat.side = THREE.DoubleSide;
  const leftNeonGeo = new THREE.BufferGeometry();
  leftNeonGeo.setAttribute('position', new THREE.Float32BufferAttribute(leftNeonPos, 3));
  leftNeonGeo.setIndex(leftNeonIdx);
  parent.add(new THREE.Mesh(leftNeonGeo, leftRailMat));

  const rightRailMat = registerGlowMat(0xff702c, 0x7b7268, 0xe86c2c);
  rightRailMat.side = THREE.DoubleSide;
  const rightNeonGeo = new THREE.BufferGeometry();
  rightNeonGeo.setAttribute('position', new THREE.Float32BufferAttribute(rightNeonPos, 3));
  rightNeonGeo.setIndex(rightNeonIdx);
  parent.add(new THREE.Mesh(rightNeonGeo, rightRailMat));

  // Stratified Vertex-Colored Coastal Basalt & Chaparral Cliffs with 3D Rock Bump Relief
  const cliffGeo = new THREE.BufferGeometry();
  cliffGeo.setAttribute('position', new THREE.Float32BufferAttribute(cliffPos, 3));
  cliffGeo.setAttribute('uv', new THREE.Float32BufferAttribute(cliffUv, 2));
  cliffGeo.setAttribute('color', new THREE.Float32BufferAttribute(cliffCol, 3));
  cliffGeo.setIndex(cliffIdx);
  cliffGeo.computeVertexNormals();
  const cliffMat = new THREE.MeshStandardMaterial({
    color: 0xd8c6bc,
    vertexColors: true,
    map: textures.cliffMap,
    bumpMap: textures.cliffBump,
    bumpScale: 0.85,
    roughness: 0.94,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  const cliffMesh = new THREE.Mesh(cliffGeo, cliffMat);
  cliffMesh.receiveShadow = !isSoftwareGl;
  parent.add(cliffMesh);
}

function buildCoastalArch(
  parent: THREE.Group,
  track: CoastalTrack,
  s: number,
  signTex: THREE.CanvasTexture,
  includeStartLine: boolean,
  startFinishMap: THREE.CanvasTexture,
  registerGlowMat: (nightHex: number, dayHex?: number, sunsetHex?: number) => THREE.MeshBasicMaterial
): void {
  const f = track.sampleExtended(s, 0);
  const archGroup = new THREE.Group();
  archGroup.position.set(f.point.x, f.point.y, f.point.z);

  const basis = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(-f.right.x, -f.right.y, -f.right.z),
    new THREE.Vector3(f.up.x, f.up.y, f.up.z),
    new THREE.Vector3(f.forward.x, f.forward.y, f.forward.z)
  );
  archGroup.quaternion.setFromRotationMatrix(basis);

  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x3b4252,
    metalness: 0.72,
    roughness: 0.34,
  });
  const trussMat = new THREE.MeshStandardMaterial({
    color: 0x626b7d,
    metalness: 0.78,
    roughness: 0.28,
  });
  const cyanGlow = registerGlowMat(0x24e6ff, 0x5c6676, 0x1fc8e2);
  const amberGlow = registerGlowMat(0xff7c2e, 0x666d78, 0xe87330);
  const lampGlow = registerGlowMat(0xfff1cc, 0x8e96a3, 0xffe6ad);

  const span = track.roadHalfWidth + 1.15;
  const h = 8.1;

  // Tapered steel highway gantry columns
  const leftPillar = new THREE.Mesh(new THREE.BoxGeometry(0.48, h + 1.4, 0.74), steelMat);
  leftPillar.position.set(span + 0.35, h * 0.5 - 0.6, 0);
  leftPillar.rotation.z = 0.06;
  const rightPillar = new THREE.Mesh(new THREE.BoxGeometry(0.48, h + 1.4, 0.74), steelMat);
  rightPillar.position.set(-(span + 0.35), h * 0.5 - 0.6, 0);
  rightPillar.rotation.z = -0.06;

  const legGlowL = new THREE.Mesh(new THREE.BoxGeometry(0.07, h - 1.2, 0.8), cyanGlow);
  legGlowL.position.set(span + 0.08, h * 0.5 - 0.2, 0);
  legGlowL.rotation.z = 0.06;
  const legGlowR = new THREE.Mesh(new THREE.BoxGeometry(0.07, h - 1.2, 0.8), amberGlow);
  legGlowR.position.set(-(span + 0.08), h * 0.5 - 0.2, 0);
  legGlowR.rotation.z = -0.06;

  // Open twin-chord overhead highway steel truss
  const lowerChord = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 0.7, 0.22, 0.78), steelMat);
  lowerChord.position.set(0, h - 0.28, 0);
  const upperChord = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 0.7, 0.22, 0.78), trussMat);
  upperChord.position.set(0, h + 0.52, 0);

  const strutGeo = new THREE.BoxGeometry(0.11, 1.0, 0.14);
  for (let k = -6; k <= 6; k++) {
    const strut = new THREE.Mesh(strutGeo, trussMat);
    strut.position.set(k * (span / 6.2), h + 0.12, 0);
    strut.rotation.z = k % 2 === 0 ? 0.56 : -0.56;
    archGroup.add(strut);
  }

  // Authentic California Highway 1 Green Reflective Overhead Sign Board facing approaching traffic (-Z)
  const signW = Math.min(span * 1.22, 11.4);
  const signH = signW * 0.25;
  const signBacking = new THREE.Mesh(new THREE.BoxGeometry(signW + 0.16, signH + 0.16, 0.14), steelMat);
  signBacking.position.set(0, h + 0.14, -0.45);
  const signFaceMat = new THREE.MeshStandardMaterial({
    map: signTex,
    roughness: 0.35,
    metalness: 0.15,
    emissive: new THREE.Color(0x0b3a26),
    emissiveMap: signTex,
    emissiveIntensity: 0.45,
  });
  const signFace = new THREE.Mesh(new THREE.PlaneGeometry(signW, signH), signFaceMat);
  signFace.position.set(0, h + 0.14, -0.53);
  signFace.rotation.y = Math.PI; // face approaching driver (-Z)

  // Overhead sign illumination lamps
  for (const lx of [-signW * 0.32, 0, signW * 0.32]) {
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.08, 0.22), lampGlow);
    lamp.position.set(lx, h - signH * 0.5 - 0.12, -0.82);
    archGroup.add(lamp);
  }

  const stripTop = new THREE.Mesh(new THREE.BoxGeometry(span * 2 - 0.5, 0.09, 0.84), cyanGlow);
  stripTop.position.set(0, h - 0.42, 0);
  const stripAccent = new THREE.Mesh(new THREE.BoxGeometry(span * 2 - 0.5, 0.08, 0.84), amberGlow);
  stripAccent.position.set(0, h + 0.66, 0);

  if (includeStartLine) {
    const lineGeo = new THREE.PlaneGeometry(track.roadHalfWidth * 1.9, 1.45);
    lineGeo.rotateX(-Math.PI / 2);
    const lineMat = new THREE.MeshStandardMaterial({
      map: startFinishMap,
      transparent: true,
      roughness: 0.45,
      metalness: 0.05,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const startLine = new THREE.Mesh(lineGeo, lineMat);
    const offsetBack = s >= 2400 ? s - 2400 : s;
    startLine.position.set(0, 0.032, -offsetBack);
    archGroup.add(startLine);
  }

  archGroup.add(
    leftPillar,
    rightPillar,
    legGlowL,
    legGlowR,
    lowerChord,
    upperChord,
    signBacking,
    signFace,
    stripTop,
    stripAccent
  );
  parent.add(archGroup);
}

function buildRoadsideDetailsAndFoliage(
  parent: THREE.Group,
  track: CoastalTrack,
  textures: ProceduralTextureSet,
  sStart: number,
  sEnd: number,
  registerGlowMat: (nightHex: number, dayHex?: number, sunsetHex?: number) => THREE.MeshBasicMaterial
): void {
  const isStraight = track.mode === 'straight';
  const spanLen = sEnd - sStart;
  const roadHalfW = track.roadHalfWidth;
  const kCliff = isStraight ? (Math.PI * 2) / track.totalLength : 1;

  const dummy = new THREE.Object3D();
  const mat4 = new THREE.Matrix4();
  const xV = new THREE.Vector3();
  const yV = new THREE.Vector3();
  const zV = new THREE.Vector3();
  const q = new THREE.Quaternion();

  const frameToQuat = (f: ReturnType<CoastalTrack['sampleExtended']>) => {
    xV.set(-f.right.x, -f.right.y, -f.right.z);
    yV.set(f.up.x, f.up.y, f.up.z);
    zV.set(f.forward.x, f.forward.y, f.forward.z);
    mat4.makeBasis(xV, yV, zV);
    q.setFromRotationMatrix(mat4);
  };

  // A) Architectural Coastal Highway Streetlights (spaced every 36m — off in bright morning sun, warm glow at dusk/night)
  const pylonSpacing = 36;
  const pylonCount = Math.floor(spanLen / pylonSpacing);

  const poleGeo = new THREE.CylinderGeometry(0.08, 0.13, 5.6, 7);
  const poleMat = new THREE.MeshStandardMaterial({
    color: 0x2c3240,
    metalness: 0.74,
    roughness: 0.34,
  });
  const armGeo = new THREE.BoxGeometry(1.45, 0.1, 0.14);
  const headGeo = new THREE.BoxGeometry(0.76, 0.09, 0.24);
  const headMat = registerGlowMat(0xffd292, 0x9aa3b2, 0xffbe74);

  const poles = new THREE.InstancedMesh(poleGeo, poleMat, pylonCount * 2);
  const arms = new THREE.InstancedMesh(armGeo, poleMat, pylonCount * 2);
  const heads = new THREE.InstancedMesh(headGeo, headMat, pylonCount * 2);

  let pIdx = 0;
  for (let i = 0; i < pylonCount; i++) {
    const s = sStart + i * pylonSpacing;
    const f = track.sampleExtended(s, 0);
    frameToQuat(f);

    for (const side of [-1, 1]) {
      const offset = side * (roadHalfW + 0.44);
      dummy.position.set(
        f.point.x + f.right.x * offset + f.up.x * 2.75,
        f.point.y + f.right.y * offset + f.up.y * 2.75,
        f.point.z + f.right.z * offset + f.up.z * 2.75
      );
      dummy.quaternion.copy(q);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poles.setMatrixAt(pIdx, dummy.matrix);

      const armOffset = offset - side * 0.65;
      dummy.position.set(
        f.point.x + f.right.x * armOffset + f.up.x * 5.52,
        f.point.y + f.right.y * armOffset + f.up.y * 5.52,
        f.point.z + f.right.z * armOffset + f.up.z * 5.52
      );
      dummy.updateMatrix();
      arms.setMatrixAt(pIdx, dummy.matrix);

      const lampOffset = offset - side * 1.12;
      dummy.position.set(
        f.point.x + f.right.x * lampOffset + f.up.x * 5.44,
        f.point.y + f.right.y * lampOffset + f.up.y * 5.44,
        f.point.z + f.right.z * lampOffset + f.up.z * 5.44
      );
      dummy.updateMatrix();
      heads.setMatrixAt(pIdx, dummy.matrix);
      pIdx++;
    }
  }
  poles.instanceMatrix.needsUpdate = true;
  arms.instanceMatrix.needsUpdate = true;
  heads.instanceMatrix.needsUpdate = true;
  poles.computeBoundingSphere();
  arms.computeBoundingSphere();
  heads.computeBoundingSphere();
  parent.add(poles, arms, heads);

  // B) Galvanized Guardrail Steel Posts & Reflective Roadside Delineator Markers (every 9m)
  const postSpacing = 9;
  const postCount = Math.floor(spanLen / postSpacing);
  const postGeo = new THREE.BoxGeometry(0.11, 1.02, 0.11);
  const postMat = new THREE.MeshStandardMaterial({ color: 0x5c6472, metalness: 0.72, roughness: 0.36 });
  const delineatorGeo = new THREE.BoxGeometry(0.13, 0.14, 0.13);
  const delineatorMat = new THREE.MeshBasicMaterial({ color: 0xffd27a });

  const gPosts = new THREE.InstancedMesh(postGeo, postMat, postCount * 2);
  const delineators = new THREE.InstancedMesh(delineatorGeo, delineatorMat, postCount * 2);
  let gpIdx = 0;
  for (let i = 0; i < postCount; i++) {
    const s = sStart + i * postSpacing;
    const f = track.sampleExtended(s, 0);
    frameToQuat(f);
    for (const side of [-1, 1]) {
      const off = side * (track.barrierHalfWidth + 0.32);
      dummy.quaternion.copy(q);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(
        f.point.x + f.right.x * off + f.up.x * 0.51,
        f.point.y + f.right.y * off + f.up.y * 0.51,
        f.point.z + f.right.z * off + f.up.z * 0.51
      );
      dummy.updateMatrix();
      gPosts.setMatrixAt(gpIdx, dummy.matrix);

      dummy.position.set(
        f.point.x + f.right.x * off + f.up.x * 1.05,
        f.point.y + f.right.y * off + f.up.y * 1.05,
        f.point.z + f.right.z * off + f.up.z * 1.05
      );
      dummy.updateMatrix();
      delineators.setMatrixAt(gpIdx, dummy.matrix);
      gpIdx++;
    }
  }
  gPosts.instanceMatrix.needsUpdate = true;
  delineators.instanceMatrix.needsUpdate = true;
  gPosts.computeBoundingSphere();
  delineators.computeBoundingSphere();
  parent.add(gPosts, delineators);

  // C) Recessed Glowing Highway Cat's-Eye Road Studs along Lane Dividers & Shoulders
  const studSpacing = 16;
  const studCount = Math.floor(spanLen / studSpacing);
  const studGeo = new THREE.BoxGeometry(0.16, 0.045, 0.24);
  const amberStudMat = new THREE.MeshBasicMaterial({ color: 0xffb338 });
  const cyanStudMat = new THREE.MeshBasicMaterial({ color: 0x3ae8ff });

  const laneStudOffsets = isStraight ? [-roadHalfW * 0.29, roadHalfW * 0.29] : [0];
  const centerStuds = new THREE.InstancedMesh(studGeo, amberStudMat, studCount * laneStudOffsets.length);
  const shoulderStuds = new THREE.InstancedMesh(studGeo, cyanStudMat, studCount * 2);

  let csIdx = 0;
  for (let i = 0; i < studCount; i++) {
    const s = sStart + i * studSpacing;
    const f = track.sampleExtended(s, 0);
    frameToQuat(f);

    dummy.quaternion.copy(q);
    dummy.scale.set(1, 1, 1);

    for (const lo of laneStudOffsets) {
      dummy.position.set(
        f.point.x + f.right.x * lo + f.up.x * 0.03,
        f.point.y + f.right.y * lo + f.up.y * 0.03,
        f.point.z + f.right.z * lo + f.up.z * 0.03
      );
      dummy.updateMatrix();
      centerStuds.setMatrixAt(csIdx++, dummy.matrix);
    }

    const edgeOff = roadHalfW - 0.65;
    for (let k = 0; k < 2; k++) {
      const side = k === 0 ? -1 : 1;
      dummy.position.set(
        f.point.x + f.right.x * (side * edgeOff) + f.up.x * 0.03,
        f.point.y + f.right.y * (side * edgeOff) + f.up.y * 0.03,
        f.point.z + f.right.z * (side * edgeOff) + f.up.z * 0.03
      );
      dummy.updateMatrix();
      shoulderStuds.setMatrixAt(i * 2 + k, dummy.matrix);
    }
  }
  centerStuds.instanceMatrix.needsUpdate = true;
  shoulderStuds.instanceMatrix.needsUpdate = true;
  centerStuds.computeBoundingSphere();
  shoulderStuds.computeBoundingSphere();
  parent.add(centerStuds, shoulderStuds);

  // D) Reflective Yellow Chevron Curve Signs on Coastal Circuit Bends
  if (!isStraight) {
    const chevronLocs: Array<{ f: ReturnType<CoastalTrack['sampleExtended']>; side: number }> = [];
    for (let s = 40; s < track.totalLength; s += 26) {
      const f = track.sampleExtended(s, 0);
      if (Math.abs(f.curvature) > 0.0042) {
        // Place chevron on the outside of the corner
        const side = f.curvature > 0 ? -1 : 1;
        chevronLocs.push({ f, side });
      }
    }
    if (chevronLocs.length > 0) {
      const signGeo = new THREE.PlaneGeometry(0.92, 1.15);
      const signMat = new THREE.MeshStandardMaterial({
        map: textures.chevronSignMap,
        roughness: 0.35,
        metalness: 0.1,
        emissive: new THREE.Color(0x5a3405),
        emissiveMap: textures.chevronSignMap,
        emissiveIntensity: 0.55,
        side: THREE.DoubleSide,
      });
      const chevPostGeo = new THREE.CylinderGeometry(0.045, 0.045, 1.85, 6);
      const chevMesh = new THREE.InstancedMesh(signGeo, signMat, chevronLocs.length);
      const chevPosts = new THREE.InstancedMesh(chevPostGeo, postMat, chevronLocs.length);

      for (let i = 0; i < chevronLocs.length; i++) {
        const { f, side } = chevronLocs[i];
        frameToQuat(f);
        const off = side * (roadHalfW + 0.55);
        dummy.position.set(
          f.point.x + f.right.x * off + f.up.x * 0.92,
          f.point.y + f.right.y * off + f.up.y * 0.92,
          f.point.z + f.right.z * off + f.up.z * 0.92
        );
        dummy.quaternion.copy(q);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        chevPosts.setMatrixAt(i, dummy.matrix);

        dummy.position.set(
          f.point.x + f.right.x * off + f.up.x * 1.95,
          f.point.y + f.right.y * off + f.up.y * 1.95,
          f.point.z + f.right.z * off + f.up.z * 1.95
        );
        dummy.rotateY(Math.PI + side * 0.25);
        dummy.updateMatrix();
        chevMesh.setMatrixAt(i, dummy.matrix);
      }
      chevMesh.instanceMatrix.needsUpdate = true;
      chevPosts.instanceMatrix.needsUpdate = true;
      chevMesh.computeBoundingSphere();
      chevPosts.computeBoundingSphere();
      parent.add(chevMesh, chevPosts);
    }
  }

  // E) 3D Sculpted Roadside Basalt Boulder Outcrops lining the Cliff Toe & Ledges
  const boulderCount = isStraight ? 130 : 96;
  const rockGeo = new THREE.IcosahedronGeometry(1.0, 2);
  const rPos = rockGeo.attributes.position;
  for (let v = 0; v < rPos.count; v++) {
    const vx = rPos.getX(v);
    const vy = rPos.getY(v);
    const vz = rPos.getZ(v);
    const n = 1 + Math.sin(vx * 3.1 + vy * 2.4) * 0.24 + Math.cos(vz * 3.7) * 0.18;
    rPos.setXYZ(v, vx * n * 1.35, vy * n * 0.72, vz * n * 1.15);
  }
  rockGeo.computeVertexNormals();
  const rockMat = new THREE.MeshStandardMaterial({
    color: 0xa48c82,
    map: textures.cliffMap,
    bumpMap: textures.cliffBump,
    bumpScale: 0.4,
    roughness: 0.94,
    metalness: 0.03,
  });
  const boulders = new THREE.InstancedMesh(rockGeo, rockMat, boulderCount);
  const rockTint = new THREE.Color();

  for (let i = 0; i < boulderCount; i++) {
    const s = sStart + ((i + 0.31) / boulderCount) * spanLen;
    const f = track.sampleExtended(s, 0);
    const onOceanLedge = i % 4 === 0;
    // Keep inland boulders firmly perched on the upper rocky bluff behind the retaining wall (zero wall clipping!)
    const dist = onOceanLedge
      ? roadHalfW + 3.6 + (i % 5) * 1.4
      : roadHalfW + 7.4 + (i % 7) * 2.2;
    const bx = f.point.x + f.right.x * (onOceanLedge ? dist : -dist);
    const bz = f.point.z + f.right.z * (onOceanLedge ? dist : -dist);
    const by = onOceanLedge
      ? f.point.y - 2.6 - (i % 4) * 1.2
      : f.point.y + 5.2 + (i % 5) * 1.5;

    const sx = 1.6 + ((i * 11) % 10) * 0.28;
    const sy = 1.1 + ((i * 7) % 8) * 0.24;
    const sz = 1.5 + ((i * 13) % 9) * 0.26;

    dummy.position.set(bx, by, bz);
    dummy.quaternion.setFromEuler(new THREE.Euler((i % 5) * 0.14, i * 1.7, (i % 3) * 0.12));
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    boulders.setMatrixAt(i, dummy.matrix);

    const shade = 0.72 + (i % 5) * 0.07;
    rockTint.setRGB(shade, shade * 0.92, shade * 0.86);
    boulders.setColorAt(i, rockTint);
  }
  boulders.instanceMatrix.needsUpdate = true;
  if (boulders.instanceColor) boulders.instanceColor.needsUpdate = true;
  boulders.computeBoundingSphere();
  parent.add(boulders);

  // F) Iconic California Coastal Fan Palms (curved ringed trunks + 8 arched feathered alpha-cutout fronds!)
  const palmSpacing = isStraight ? 38 : 48;
  const palmCount = Math.floor(spanLen / palmSpacing);

  // Build slightly arched segmented palm trunk geometry
  const pTrunkGeo = new THREE.CylinderGeometry(0.14, 0.26, 9.2, 7, 6);
  const ptPos = pTrunkGeo.attributes.position;
  for (let v = 0; v < ptPos.count; v++) {
    const vy = ptPos.getY(v) + 4.6; // 0..9.2
    const bend = Math.pow(vy / 9.2, 1.9) * 1.15;
    ptPos.setX(v, ptPos.getX(v) + bend);
    ptPos.setY(v, vy);
  }
  pTrunkGeo.computeVertexNormals();
  const pTrunkMat = new THREE.MeshStandardMaterial({ color: 0x4b3b30, roughness: 0.95 });

  // Build curved arched palm frond blade geometry (droops gracefully outward from crown)
  const frondGeo = new THREE.PlaneGeometry(1.75, 4.1, 1, 5);
  const fp = frondGeo.attributes.position;
  for (let v = 0; v < fp.count; v++) {
    const u = (fp.getY(v) + 2.05) / 4.1; // 0 at crown base -> 1 at tip
    const zOut = u * 3.85;
    const yArch = Math.sin(u * Math.PI * 0.82) * 1.18 - u * u * 1.55;
    fp.setXYZ(v, fp.getX(v), yArch, zOut);
  }
  frondGeo.computeVertexNormals();
  const frondMat = new THREE.MeshStandardMaterial({
    map: textures.palmFrondMap,
    alphaTest: 0.36,
    side: THREE.DoubleSide,
    roughness: 0.78,
    metalness: 0.02,
  });

  const palmTrunks = new THREE.InstancedMesh(pTrunkGeo, pTrunkMat, palmCount);
  const FRONDS_PER_PALM = 8;
  const palmFronds = new THREE.InstancedMesh(frondGeo, frondMat, palmCount * FRONDS_PER_PALM);
  const palmTint = new THREE.Color();

  let fIdx = 0;
  for (let i = 0; i < palmCount; i++) {
    const s = sStart + (i + 0.45) * palmSpacing;
    const f = track.sampleExtended(s, 0);
    // Alternate inland cliff shoulder & oceanfront cliff overlook edge for iconic California Coast Highway framing
    const oceanSide = i % 2 === 1;
    const sideDist = oceanSide ? roadHalfW + 3.4 : -(roadHalfW + 3.8);
    const px = f.point.x + f.right.x * sideDist;
    const pz = f.point.z + f.right.z * sideDist;
    const py = oceanSide ? f.point.y - 2.3 : f.point.y + 1.6;
    const scale = 0.88 + ((i * 13) % 7) * 0.06;
    const yaw = oceanSide ? Math.atan2(f.right.x, f.right.z) + (i % 3 - 1) * 0.3 : i * 1.9;

    dummy.position.set(px, py, pz);
    dummy.quaternion.setFromEuler(new THREE.Euler(0, yaw, 0));
    dummy.scale.setScalar(scale);
    dummy.updateMatrix();
    palmTrunks.setMatrixAt(i, dummy.matrix);

    // Crown top position matches trunk tip displacement (1.15 * scale along rotated +X)
    const tipX = px + Math.cos(yaw) * 1.15 * scale;
    const tipZ = pz - Math.sin(yaw) * 1.15 * scale;
    const tipY = py + 9.05 * scale;

    for (let k = 0; k < FRONDS_PER_PALM; k++) {
      const fYaw = (k / FRONDS_PER_PALM) * Math.PI * 2 + i * 0.42;
      const pitch = k % 2 === 0 ? -0.18 : 0.14;
      dummy.position.set(tipX, tipY, tipZ);
      dummy.quaternion.setFromEuler(new THREE.Euler(pitch, fYaw, 0, 'YXZ'));
      dummy.scale.setScalar(scale * (k % 2 === 0 ? 1.05 : 0.88));
      dummy.updateMatrix();
      palmFronds.setMatrixAt(fIdx, dummy.matrix);

      palmTint.setHSL(0.24 + (k % 3) * 0.015, 0.34, 0.75 + (k % 2) * 0.12);
      palmFronds.setColorAt(fIdx, palmTint);
      fIdx++;
    }
  }
  palmTrunks.instanceMatrix.needsUpdate = true;
  palmFronds.instanceMatrix.needsUpdate = true;
  if (palmFronds.instanceColor) palmFronds.instanceColor.needsUpdate = true;
  palmTrunks.computeBoundingSphere();
  palmFronds.computeBoundingSphere();
  parent.add(palmTrunks, palmFronds);

  // G) Organic Monterey Cypress / Coastal Pines & Cliffside Chaparral Scrub (crossed needle-bough cards — ZERO low-poly cones!)
  const pineCount = isStraight ? 110 : 88;
  const pineTrunkGeo = new THREE.CylinderGeometry(0.16, 0.34, 6.2, 6);
  const pineTrunkMat = new THREE.MeshStandardMaterial({ color: 0x36271e, roughness: 0.96 });
  const boughGeo = new THREE.PlaneGeometry(5.6, 4.4);
  const boughMat = new THREE.MeshStandardMaterial({
    map: textures.pineBoughMap,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    roughness: 0.92,
    metalness: 0.01,
  });

  const pineTrunks = new THREE.InstancedMesh(pineTrunkGeo, pineTrunkMat, pineCount);
  // 4 crossed & tilted organic needle-bough planes per tree -> lush natural silhouette from every camera angle!
  const CARDS_PER_PINE = 4;
  const pineBoughs = new THREE.InstancedMesh(boughGeo, boughMat, pineCount * CARDS_PER_PINE);
  const pineTint = new THREE.Color();

  let bIdx = 0;
  for (let i = 0; i < pineCount; i++) {
    const s = sStart + ((i + 0.23) / pineCount) * spanLen;
    const f = track.sampleExtended(s, 0);

    const a1 = isStraight ? s * kCliff * 12 : s * 0.031;
    const a2 = isStraight ? s * kCliff * 28 : s * 0.083;
    const a3 = isStraight ? s * kCliff * 56 : s * 0.17;
    const crag1 = Math.sin(a1) * 7.5 + Math.cos(a2) * 3.8 + Math.sin(a3) * 1.8;
    const crag3 = Math.cos(a2 * 0.8 + 2.4) * 5.0 + Math.sin(a3 * 0.9) * 2.2;

    const upperBand = i % 3 === 0;
    const ridgeDist = upperBand
      ? roadHalfW + 25 + Math.abs(crag1) * 0.8
      : roadHalfW + 12 + Math.abs(crag3) * 0.6;
    const groundY = upperBand
      ? f.point.y + 16.5 + Math.abs(crag1) * 0.85 - 2.6
      : f.point.y + 8.0 + Math.abs(crag3) * 0.7 - 2.4;

    const scale = 0.88 + ((i * 17) % 10) * 0.06;
    const tx = f.point.x - f.right.x * ridgeDist;
    const tz = f.point.z - f.right.z * ridgeDist;
    const rotY = i * 1.37;

    dummy.quaternion.setFromEuler(new THREE.Euler(0.03, rotY, ((i % 5) - 2) * 0.04));
    dummy.position.set(tx, groundY + 2.9 * scale, tz);
    dummy.scale.setScalar(scale);
    dummy.updateMatrix();
    pineTrunks.setMatrixAt(i, dummy.matrix);

    const cardSpecs: Array<[number, number, number, number, number]> = [
      [0, 5.4, 0, rotY, 1.12],
      [0, 5.9, 0, rotY + Math.PI * 0.5, 1.06],
      [0.45, 7.1, 0.35, rotY + 0.78, 0.88],
      [-0.35, 7.6, -0.3, rotY + 2.35, 0.78],
    ];
    for (let c = 0; c < CARDS_PER_PINE; c++) {
      const [ox, oy, oz, cyaw, cs] = cardSpecs[c];
      dummy.position.set(tx + ox * scale, groundY + oy * scale, tz + oz * scale);
      dummy.quaternion.setFromEuler(new THREE.Euler(c >= 2 ? 0.28 : 0.08, cyaw, 0, 'YXZ'));
      dummy.scale.setScalar(scale * cs);
      dummy.updateMatrix();
      pineBoughs.setMatrixAt(bIdx, dummy.matrix);

      pineTint.setHSL(0.28 + (i % 5) * 0.016, 0.22 + (c % 2) * 0.05, 0.65 + c * 0.07);
      pineBoughs.setColorAt(bIdx, pineTint);
      bIdx++;
    }
  }
  pineTrunks.instanceMatrix.needsUpdate = true;
  pineBoughs.instanceMatrix.needsUpdate = true;
  if (pineBoughs.instanceColor) pineBoughs.instanceColor.needsUpdate = true;
  pineTrunks.computeBoundingSphere();
  pineBoughs.computeBoundingSphere();
  parent.add(pineTrunks, pineBoughs);
}

function buildCoastalOverpassesAndVillas(
  parent: THREE.Group,
  track: CoastalTrack,
  textures: ProceduralTextureSet,
  registerGlowMat: (nightHex: number, dayHex?: number, sunsetHex?: number) => THREE.MeshBasicMaterial,
  registerFacadeMat: (mat: THREE.MeshStandardMaterial) => THREE.MeshStandardMaterial
): void {
  const isStraight = track.mode === 'straight';
  const concreteMat = new THREE.MeshStandardMaterial({
    color: 0xa6acb5,
    map: textures.concreteWallMap,
    roughness: 0.78,
    metalness: 0.1,
  });
  const darkRoofMat = new THREE.MeshStandardMaterial({
    color: 0x1d2330,
    roughness: 0.45,
    metalness: 0.42,
  });
  const villaStuccoMat = new THREE.MeshStandardMaterial({
    color: 0xe6dfd6,
    roughness: 0.76,
    metalness: 0.04,
  });
  const villaGlassMat = registerFacadeMat(
    new THREE.MeshStandardMaterial({
      color: 0xdbeafe,
      map: textures.skylineFacadeMap,
      emissive: new THREE.Color(0xfff1d6),
      emissiveMap: textures.skylineEmissiveMap,
      emissiveIntensity: 0.0,
      roughness: 1.0,
      roughnessMap: textures.skylineRoughnessMap,
      metalness: 1.0,
      metalnessMap: textures.skylineMetalnessMap,
      envMapIntensity: 1.55,
    })
  );
  const underLightMat = registerGlowMat(0xffbe72, 0x7a8290, 0xf2ad60);

  // 1. Sculpted Architectural Highway Concrete Overpass Bridges spanning cleanly overhead (clear height 10.8m)
  const bridgePositions = isStraight ? [165, 965, 1765, 2565] : [track.totalLength * 0.24, track.totalLength * 0.74];
  const span = track.roadHalfWidth + 4.4;
  for (const bs of bridgePositions) {
    const f = track.sampleExtended(bs, 0);
    const bridge = new THREE.Group();
    bridge.position.set(f.point.x, f.point.y, f.point.z);
    const basis = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(-f.right.x, -f.right.y, -f.right.z),
      new THREE.Vector3(f.up.x, f.up.y, f.up.z),
      new THREE.Vector3(f.forward.x, f.forward.y, f.forward.z)
    );
    bridge.quaternion.setFromRotationMatrix(basis);

    const deckH = 10.8;
    const deck = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 6, 1.35, 7.6), concreteMat);
    deck.position.set(0, deckH, 0);
    const parapetF = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 6, 0.95, 0.35), concreteMat);
    parapetF.position.set(0, deckH + 1.05, 3.65);
    const parapetB = parapetF.clone();
    parapetB.position.z = -3.65;

    const pierGeo = new THREE.BoxGeometry(1.35, deckH + 2.4, 5.2);
    const pierL = new THREE.Mesh(pierGeo, concreteMat);
    pierL.position.set(span + 0.6, deckH * 0.5 - 0.8, 0);
    pierL.rotation.z = -0.09;
    const pierR = new THREE.Mesh(pierGeo, concreteMat);
    pierR.position.set(-(span + 0.6), deckH * 0.5 - 0.8, 0);
    pierR.rotation.z = 0.09;

    for (const lx of [-span * 0.45, 0, span * 0.45]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.12, 0.35), underLightMat);
      strip.position.set(lx, deckH - 0.72, -3.2);
      bridge.add(strip);
    }

    bridge.add(deck, parapetF, parapetB, pierL, pierR);
    parent.add(bridge);
  }

  // 2. Modern Pacific Coast Cliffside Glass Villas perched along upper inland terraces
  const villaCoords = isStraight
    ? [120, 480, 890, 1340, 1790, 2240, 2650]
    : [140, 420, 760, 1180, 1520, 1840];
  for (let i = 0; i < villaCoords.length; i++) {
    const vs = villaCoords[i];
    const f = track.sampleExtended(vs, 0);
    const villa = new THREE.Group();
    const inlandDist = track.roadHalfWidth + 24 + (i % 3) * 8;
    const elev = 13.5 + (i % 3) * 5.2;
    villa.position.set(
      f.point.x - f.right.x * inlandDist,
      f.point.y + elev,
      f.point.z - f.right.z * inlandDist
    );
    const yaw = Math.atan2(f.right.x, f.right.z);
    villa.rotation.y = yaw + ((i % 2) === 0 ? 0.08 : -0.08);

    const w = 13 + (i % 3) * 3.5;
    const h = 4.4 + (i % 2) * 2.2;
    const d = 8.5;

    const plinth = new THREE.Mesh(new THREE.BoxGeometry(w * 0.86, 12, d * 0.8), concreteMat);
    plinth.position.set(0, -6, 0);
    const mainBlock = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), villaStuccoMat);
    mainBlock.position.set(0, h * 0.5, 0);
    const roofSlab = new THREE.Mesh(new THREE.BoxGeometry(w + 2.2, 0.42, d + 2.4), darkRoofMat);
    roofSlab.position.set(0, h + 0.2, 0.6);
    const glassWin = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.8, h * 0.66), villaGlassMat);
    glassWin.position.set(0, h * 0.52, d * 0.5 + 0.06);

    villa.add(plinth, mainBlock, roofSlab, glassWin);
    parent.add(villa);
  }
}

function buildCoastalLandmarksAndHorizon(
  parent: THREE.Group,
  track: CoastalTrack,
  textures: ProceduralTextureSet,
  registerFacadeMat: (mat: THREE.MeshStandardMaterial) => THREE.MeshStandardMaterial
): { lighthouseBeacon: THREE.Group; sailboats: THREE.Group[] } {
  const isStraight = track.mode === 'straight';

  // 1. Multi-Peaked Atmospheric Big Sur / Pacific Coastal Mountain Ranges
  const mountainMat = new THREE.MeshStandardMaterial({
    color: 0x56645a,
    map: textures.cliffMap,
    roughness: 0.96,
    metalness: 0.02,
  });

  const ridges = isStraight
    ? [
        { x: -720, z: 750, len: 720, depth: 280, h: 86, rotY: 0.22, seed: 1.2 },
        { x: -640, z: 1950, len: 820, depth: 290, h: 94, rotY: -0.18, seed: 2.8 },
        { x: -680, z: 3150, len: 760, depth: 280, h: 88, rotY: 0.16, seed: 4.1 },
        { x: 340, z: 1100, len: 900, depth: 320, h: 112, rotY: 1.54, seed: 5.5 },
        { x: 360, z: 2450, len: 920, depth: 320, h: 108, rotY: 1.58, seed: 6.7 },
      ]
    : [
        { x: -560, z: 680, len: 540, depth: 240, h: 78, rotY: 0.45, seed: 1.2 },
        { x: 240, z: 1080, len: 740, depth: 260, h: 72, rotY: 0.08, seed: 2.4 },
        { x: 960, z: 660, len: 620, depth: 250, h: 92, rotY: -0.65, seed: 3.7 },
        { x: 1020, z: -260, len: 580, depth: 240, h: 80, rotY: -1.35, seed: 4.9 },
        { x: -520, z: -560, len: 560, depth: 240, h: 76, rotY: 0.75, seed: 6.1 },
      ];

  for (const r of ridges) {
    const geo = new THREE.PlaneGeometry(r.len, r.depth, 36, 12);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const lz = pos.getZ(i);
      const nx = lx / (r.len * 0.5);
      const nz = lz / (r.depth * 0.5);
      const env = Math.pow(Math.max(0, 1 - nx * nx), 1.25) * Math.pow(Math.max(0, 1 - nz * nz), 1.45);
      const peaks =
        0.55 +
        Math.sin(nx * 4.8 + r.seed) * 0.28 +
        Math.cos(nx * 9.5 - r.seed * 1.4) * 0.16 +
        Math.sin(nx * 14.0 + nz * 5.0 + r.seed) * 0.09;
      pos.setY(i, env * Math.max(0.1, peaks) * r.h - 4.5);
    }
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, mountainMat);
    mesh.position.set(r.x, 0, r.z);
    mesh.rotation.y = r.rotY;
    parent.add(mesh);
  }

  // 2. Jagged Pointed Offshore Basalt Sea Stacks with Breaking Surf Foam
  const stackMat = new THREE.MeshStandardMaterial({
    color: 0x6b5656,
    map: textures.cliffMap,
    bumpMap: textures.cliffBump,
    bumpScale: 0.55,
    roughness: 0.94,
    metalness: 0.02,
  });
  const foamMat = new THREE.MeshBasicMaterial({
    map: textures.surfFoamMap,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
  });
  const foamGeo = new THREE.PlaneGeometry(1, 1);
  foamGeo.rotateX(-Math.PI / 2);

  const stacks = isStraight
    ? [
        { x: -95, z: 220, rx: 14, rz: 11, h: 19, seed: 0.7 },
        { x: -135, z: 540, rx: 21, rz: 16, h: 27, seed: 1.9 },
        { x: -108, z: 1050, rx: 17, rz: 14, h: 22, seed: 3.1 },
        { x: -145, z: 1580, rx: 24, rz: 17, h: 31, seed: 4.4 },
        { x: -98, z: 2040, rx: 16, rz: 13, h: 21, seed: 5.8 },
        { x: -95, z: 2620, rx: 14, rz: 11, h: 19, seed: 0.7 },
      ]
    : [
        { x: -95, z: 160, rx: 14, rz: 11, h: 19, seed: 0.7 },
        { x: -135, z: 335, rx: 22, rz: 16, h: 27, seed: 1.9 },
        { x: -75, z: 485, rx: 16, rz: 14, h: 18, seed: 3.1 },
        { x: 560, z: 220, rx: 18, rz: 15, h: 24, seed: 4.4 },
        { x: 545, z: -95, rx: 21, rz: 14, h: 26, seed: 5.8 },
        { x: -95, z: -155, rx: 15, rz: 12, h: 20, seed: 7.2 },
      ];

  for (const st of stacks) {
    // Sculpted multi-faceted Big Sur volcanic basalt sea stack (natural organic crag ledges, zero cone triangles)
    const sGeo = new THREE.DodecahedronGeometry(1.0, 2);
    const pos = sGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const hNorm = Math.max(0, (vy + 1.0) * 0.5);
      const strata = 1 + Math.sin(hNorm * 11.0 + st.seed) * 0.09;
      const crag =
        (1 +
          Math.sin(vx * 3.8 + vz * 2.9 + st.seed) * 0.24 +
          Math.cos(vz * 4.5 - vy * 3.1 - st.seed) * 0.18) *
        strata;
      const taper = 1.15 - hNorm * 0.42;
      const flatCrown = hNorm > 0.78 ? 0.78 + (hNorm - 0.78) * 0.32 : hNorm;
      pos.setXYZ(
        i,
        vx * crag * taper * st.rx,
        flatCrown * st.h - 3.0,
        vz * crag * taper * st.rz
      );
    }
    sGeo.computeVertexNormals();
    const stackMesh = new THREE.Mesh(sGeo, stackMat);
    stackMesh.position.set(st.x, 0, st.z);
    parent.add(stackMesh);

    const foam = new THREE.Mesh(foamGeo, foamMat);
    foam.position.set(st.x, 0.16, st.z);
    foam.scale.set(st.rx * 3.1, 1, st.rz * 3.1);
    parent.add(foam);
  }

  // 3. Iconic Pacific Coast Headland Lighthouse with Rotating Warm Golden Beacon Beam
  const lhGroup = new THREE.Group();
  lhGroup.position.set(-148, 0, isStraight ? 390 : 275);

  // Rocky headland promontory base
  const bluffGeo = new THREE.ConeGeometry(34, 20, 14, 4);
  const bPos = bluffGeo.attributes.position;
  for (let i = 0; i < bPos.count; i++) {
    const bx = bPos.getX(i);
    const by = bPos.getY(i);
    const bz = bPos.getZ(i);
    const t = (by + 10) / 20;
    const flatTop = Math.min(1, t * 1.15);
    const n = 1 + Math.sin(bx * 0.18 + bz * 0.15) * 0.18;
    bPos.setXYZ(i, bx * n, flatTop * 15 - 2, bz * n);
  }
  bluffGeo.computeVertexNormals();
  lhGroup.add(new THREE.Mesh(bluffGeo, stackMat));

  const lhFoam = new THREE.Mesh(foamGeo, foamMat);
  lhFoam.position.set(0, 0.18, 0);
  lhFoam.scale.set(92, 1, 92);
  lhGroup.add(lhFoam);

  const whiteTowerMat = new THREE.MeshStandardMaterial({ color: 0xe8edf2, roughness: 0.72, metalness: 0.05 });
  const redBandMat = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.65, metalness: 0.08 });
  const darkRoofMat = new THREE.MeshStandardMaterial({ color: 0x1e2430, roughness: 0.45, metalness: 0.55 });

  const tower = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 3.4, 22, 14), whiteTowerMat);
  tower.position.y = 24;
  const band = new THREE.Mesh(new THREE.CylinderGeometry(2.58, 2.86, 4.6, 14), redBandMat);
  band.position.y = 26;
  const gallery = new THREE.Mesh(new THREE.CylinderGeometry(3.0, 2.6, 1.1, 14), darkRoofMat);
  gallery.position.y = 35.2;
  const lantern = new THREE.Mesh(
    new THREE.CylinderGeometry(1.75, 1.75, 3.2, 12),
    new THREE.MeshBasicMaterial({ color: 0xfff3c4 })
  );
  lantern.position.y = 37.3;
  const cupola = new THREE.Mesh(new THREE.ConeGeometry(2.2, 2.8, 12), redBandMat);
  cupola.position.y = 40.2;

  // Volumetric soft rotating sunset lighthouse beam (smooth length + Fresnel edge falloff, zero hard end-cap ring)
  const lighthouseBeacon = new THREE.Group();
  lighthouseBeacon.position.y = 37.4;
  const beamGeo = new THREE.ConeGeometry(15, 125, 20, 1, true);
  beamGeo.translate(0, -62.5, 0);
  beamGeo.rotateX(Math.PI / 2);
  const beamMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        // vUv.y = 1.0 at lantern apex, 0.0 at distant open end
        float alongFade = pow(smoothstep(0.02, 0.98, vUv.y), 1.85);
        float tipSoft = smoothstep(1.0, 0.90, vUv.y);
        float edgeFade = pow(abs(dot(normalize(vNormalView), normalize(vViewPos))), 1.35);
        float alpha = alongFade * tipSoft * edgeFade * 0.26;
        gl_FragColor = vec4(1.0, 0.87, 0.56, alpha);
      }
    `,
  });
  const beamA = new THREE.Mesh(beamGeo, beamMat);
  const beamB = new THREE.Mesh(beamGeo, beamMat);
  beamB.rotation.y = Math.PI;
  lighthouseBeacon.add(beamA, beamB);

  lhGroup.add(tower, band, gallery, lantern, cupola, lighthouseBeacon);
  parent.add(lhGroup);

  // 4. Offshore Coastal Sailboats bobbing softly on the golden Pacific Ocean
  const sailboats: THREE.Group[] = [];
  const hullMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.35, metalness: 0.2 });
  const sailMat = new THREE.MeshStandardMaterial({
    color: 0xfff3e0,
    roughness: 0.8,
    side: THREE.DoubleSide,
  });
  const mastMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.7, roughness: 0.4 });
  const boatCoords = isStraight
    ? [
        [-195, 140],
        [-260, 680],
        [-210, 1280],
        [-280, 1860],
        [-195, 2540],
      ]
    : [
        [-190, 110],
        [-245, 390],
        [520, 340],
        [510, -210],
      ];

  for (let i = 0; i < boatCoords.length; i++) {
    const [bx, bz] = boatCoords[i];
    const boat = new THREE.Group();
    boat.position.set(bx, 0.35, bz);
    boat.rotation.y = 0.4 + i * 0.9;

    const hull = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.1, 8.2), hullMat);
    hull.position.y = 0.35;
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 11.5, 6), mastMat);
    mast.position.set(0, 6.2, 0.4);

    const sailShape = new THREE.BufferGeometry();
    sailShape.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([0, 1.5, 0.3, 0, 11.4, 0.4, 0, 1.9, -3.9], 3)
    );
    sailShape.computeVertexNormals();
    const mainSail = new THREE.Mesh(sailShape, sailMat);

    const jibShape = new THREE.BufferGeometry();
    jibShape.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([0, 1.6, 0.6, 0, 9.8, 0.5, 0, 1.5, 4.1], 3)
    );
    jibShape.computeVertexNormals();
    const jibSail = new THREE.Mesh(jibShape, sailMat);

    boat.add(hull, mast, mainSail, jibSail);
    parent.add(boat);
    sailboats.push(boat);
  }

  // 5. Distant Photorealistic Pacific Bay City Skyline (Architectural Curtain-Wall Glass Towers — cool sky glass by day, sparkling grid at night!)
  const towerFacadeMat = registerFacadeMat(
    new THREE.MeshStandardMaterial({
      color: 0xd0deee,
      map: textures.skylineFacadeMap,
      emissive: new THREE.Color(0xfff4df),
      emissiveMap: textures.skylineEmissiveMap,
      emissiveIntensity: 0.0,
      roughness: 1.0,
      roughnessMap: textures.skylineRoughnessMap,
      metalness: 1.0,
      metalnessMap: textures.skylineMetalnessMap,
      envMapIntensity: 1.6,
    })
  );
  const spireMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    roughness: 0.4,
    metalness: 0.75,
  });
  const dummy = new THREE.Object3D();

  const towerCount = 34;
  const towerGeo = new THREE.BoxGeometry(1, 1, 1);
  const spireGeo = new THREE.CylinderGeometry(0.18, 0.65, 1, 6);
  const cityTowers = new THREE.InstancedMesh(towerGeo, towerFacadeMat, towerCount);
  const citySpires = new THREE.InstancedMesh(spireGeo, spireMat, towerCount);

  for (let i = 0; i < towerCount; i++) {
    // Gracefully seated across the distant bay (clear of near sea-stack islands)
    const tx = isStraight ? -690 - (i % 6) * 42 : -580 + (i % 12) * 40;
    const tz = isStraight ? 620 + i * 76 : 740 + (i % 8) * 44;
    const tw = 12 + (i % 4) * 4.5;
    const td = 12 + ((i + 2) % 3) * 4.2;
    const th = 28 + ((i * 23) % 72);

    dummy.position.set(tx, th * 0.5 - 2, tz);
    dummy.rotation.set(0, (i % 3) * 0.14, 0);
    dummy.scale.set(tw, th, td);
    dummy.updateMatrix();
    cityTowers.setMatrixAt(i, dummy.matrix);

    const hasSpire = i % 3 === 0;
    dummy.position.set(tx, th + (hasSpire ? 7 : -100), tz);
    dummy.scale.set(1, hasSpire ? 16 : 0.01, 1);
    dummy.updateMatrix();
    citySpires.setMatrixAt(i, dummy.matrix);
  }
  for (const m of [cityTowers, citySpires]) {
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
    parent.add(m);
  }

  // Ground the distant Pacific Bay skyline naturally on a low coastal peninsula headland (never floating on open waves)
  const peninsulaMat = new THREE.MeshStandardMaterial({
    color: 0x4b574f,
    roughness: 0.95,
    metalness: 0.02,
  });
  const penGeo = new THREE.BoxGeometry(isStraight ? 340 : 620, 7, isStraight ? 2900 : 460);
  const peninsula = new THREE.Mesh(penGeo, peninsulaMat);
  peninsula.position.set(isStraight ? -800 : -360, 1.5, isStraight ? 1850 : 900);
  parent.add(peninsula);

  return { lighthouseBeacon, sailboats };
}

/**
 * Builds the seamless Endless Square Free-Roam Coastal Proving Ground & Drift Park (`ARENA_TILE_SIZE = 800m`).
 * Includes Stadium Floodlight Towers, Motorsport Shipping Containers, and a 360-degree camera-centered
 * Coastal Mountain & Illuminated City Skyline Horizon Ring so it never looks empty even at Mach 100!
 */
function buildFreeroamArena(
  parent: THREE.Group,
  textures: ProceduralTextureSet,
  isSoftwareGl: boolean,
  registerGlowMat: (nightHex: number, dayHex?: number, sunsetHex?: number) => THREE.MeshBasicMaterial,
  registerFacadeMat: (mat: THREE.MeshStandardMaterial) => THREE.MeshStandardMaterial,
  registerRoadMat: (mat: THREE.MeshStandardMaterial) => THREE.MeshStandardMaterial
): THREE.Group {
  const DECK_Y = 18.0;
  const TILE = ARENA_TILE_SIZE; // 800m
  const SPAN = TILE * 7; // 5,600m x 5,600m tarmac fading smoothly into horizon mist

  // 1. Seamless PBR Motorsport Proving Ground Tarmac (crisp rubberized asphalt without blinding white clearcoat blowout)
  const tarmacGeo = new THREE.PlaneGeometry(SPAN, SPAN, 1, 1);
  tarmacGeo.rotateX(-Math.PI / 2);
  const tUv = tarmacGeo.attributes.uv;
  const asphaltRepeats = 64 * 7;
  for (let i = 0; i < tUv.count; i++) {
    tUv.setXY(i, tUv.getX(i) * asphaltRepeats, tUv.getY(i) * asphaltRepeats);
  }
  const tarmacMat = registerRoadMat(
    new THREE.MeshStandardMaterial({
      color: 0x646972,
      map: textures.asphaltMap,
      normalMap: textures.asphaltNormal,
      normalScale: new THREE.Vector2(0.52, 0.52),
      roughnessMap: textures.asphaltRoughness,
      metalness: 0.04,
      roughness: 1.0,
      envMapIntensity: 0.56,
    })
  );
  const tarmacMesh = new THREE.Mesh(tarmacGeo, tarmacMat);
  tarmacMesh.position.set(0, DECK_Y, 0);
  tarmacMesh.receiveShadow = !isSoftwareGl;
  parent.add(tarmacMesh);

  // 2. Crisp 80m x 80m Neon Drift Square Grid Overlay (10 repeats per 800m tile = 70 across 5,600m)
  const gridGeo = new THREE.PlaneGeometry(SPAN, SPAN, 1, 1);
  gridGeo.rotateX(-Math.PI / 2);
  const gUv = gridGeo.attributes.uv;
  const gridRepeats = 10 * 7; // exact 80m x 80m blocks
  for (let i = 0; i < gUv.count; i++) {
    gUv.setXY(i, gUv.getX(i) * gridRepeats + 0.5, gUv.getY(i) * gridRepeats + 0.5);
  }
  const gridMat = new THREE.MeshStandardMaterial({
    map: textures.freeroamGridMap,
    transparent: true,
    roughness: 0.52,
    metalness: 0.08,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const gridMesh = new THREE.Mesh(gridGeo, gridMat);
  gridMesh.position.set(0, DECK_Y + 0.024, 0);
  gridMesh.renderOrder = 1;
  parent.add(gridMesh);

  // 3x3 periodic tile centers covering 2,400m x 2,400m around origin
  const tileOffsets: Array<[number, number]> = [];
  for (let gx = -1; gx <= 1; gx++) {
    for (let gz = -1; gz <= 1; gz++) {
      tileOffsets.push([gx * TILE, gz * TILE]);
    }
  }
  const dummy = new THREE.Object3D();

  // 3. Flush Glowing Circular Neon Drift Skidpad Targets (6 per 800m tile -> 54 total)
  const localSkidpads: Array<[number, number, boolean]> = [
    [0, 120, true],
    [0, -120, false],
    [120, 120, false],
    [-120, 120, true],
    [120, -120, true],
    [-120, -120, false],
  ];
  const outerRingGeo = new THREE.RingGeometry(24.0, 25.0, 44);
  outerRingGeo.rotateX(-Math.PI / 2);
  const innerRingGeo = new THREE.RingGeometry(7.2, 7.7, 32);
  innerRingGeo.rotateX(-Math.PI / 2);

  const cyanRingMat = new THREE.MeshBasicMaterial({
    color: 0x24e6ff,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
  });
  const amberRingMat = new THREE.MeshBasicMaterial({
    color: 0xff7c2e,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
  });

  const cyanPadsCount = localSkidpads.filter((s) => s[2]).length * tileOffsets.length;
  const amberPadsCount = localSkidpads.filter((s) => !s[2]).length * tileOffsets.length;
  const cyanOuter = new THREE.InstancedMesh(outerRingGeo, cyanRingMat, cyanPadsCount);
  const cyanInner = new THREE.InstancedMesh(innerRingGeo, cyanRingMat, cyanPadsCount);
  const amberOuter = new THREE.InstancedMesh(outerRingGeo, amberRingMat, amberPadsCount);
  const amberInner = new THREE.InstancedMesh(innerRingGeo, amberRingMat, amberPadsCount);

  let cIdx = 0;
  let aIdx = 0;
  for (const [tx, tz] of tileOffsets) {
    for (const [lx, lz, isCyan] of localSkidpads) {
      dummy.position.set(tx + lx, DECK_Y + 0.036, tz + lz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      if (isCyan) {
        cyanOuter.setMatrixAt(cIdx, dummy.matrix);
        cyanInner.setMatrixAt(cIdx, dummy.matrix);
        cIdx++;
      } else {
        amberOuter.setMatrixAt(aIdx, dummy.matrix);
        amberInner.setMatrixAt(aIdx, dummy.matrix);
        aIdx++;
      }
    }
  }
  for (const m of [cyanOuter, cyanInner, amberOuter, amberInner]) {
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
    parent.add(m);
  }

  // 4. Sleek Architectural Neon Drift Apex Pylons (open 160m corridors along X=0 & Z=0 remain 100% clear!)
  const pylonLocal: Array<[number, number, boolean]> = [];
  const pylonCoords = [-320, -160, -80, 80, 160, 320];
  for (const px of pylonCoords) {
    for (const pz of pylonCoords) {
      // Keep wide open central plazas around skidpads & leave spacious 160m runways clear
      if (Math.abs(px) === 160 && Math.abs(pz) === 160) continue;
      pylonLocal.push([px, pz, (px + pz) % 160 === 0]);
    }
  }

  const totalPylons = pylonLocal.length * tileOffsets.length;
  const pylonBodyGeo = new THREE.CylinderGeometry(0.14, 0.22, 6.4, 8);
  const pylonBodyMat = new THREE.MeshStandardMaterial({
    color: 0x242a38,
    metalness: 0.78,
    roughness: 0.3,
  });
  const pylonStripGeo = new THREE.BoxGeometry(0.24, 3.8, 0.24);
  const cyanGlowMat = new THREE.MeshBasicMaterial({ color: 0x24e6ff });
  const amberGlowMat = new THREE.MeshBasicMaterial({ color: 0xff7c2e });

  const pylonBodies = new THREE.InstancedMesh(pylonBodyGeo, pylonBodyMat, totalPylons);
  const cyanCount = pylonLocal.filter((p) => p[2]).length * tileOffsets.length;
  const amberCount = totalPylons - cyanCount;
  const pylonCyan = new THREE.InstancedMesh(pylonStripGeo, cyanGlowMat, cyanCount);
  const pylonAmber = new THREE.InstancedMesh(pylonStripGeo, amberGlowMat, amberCount);

  let pbIdx = 0;
  let pcIdx = 0;
  let paIdx = 0;
  for (const [tx, tz] of tileOffsets) {
    for (const [lx, lz, isCyan] of pylonLocal) {
      dummy.position.set(tx + lx, DECK_Y + 3.2, tz + lz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      pylonBodies.setMatrixAt(pbIdx++, dummy.matrix);

      dummy.position.set(tx + lx, DECK_Y + 4.3, tz + lz);
      dummy.updateMatrix();
      if (isCyan) {
        pylonCyan.setMatrixAt(pcIdx++, dummy.matrix);
      } else {
        pylonAmber.setMatrixAt(paIdx++, dummy.matrix);
      }
    }
  }
  for (const m of [pylonBodies, pylonCyan, pylonAmber]) {
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
    parent.add(m);
  }

  // 5. California Coastal Fan Palm Landmarks spaced at wide 400m corners for sunset atmosphere & Mach speed parallax
  const palmLocal: Array<[number, number]> = [
    [-200, -200],
    [200, -200],
    [-200, 200],
    [200, 200],
    [-360, -40],
    [360, -40],
    [-40, 360],
    [40, -360],
  ];
  const palmTotal = palmLocal.length * tileOffsets.length;
  const pTrunkGeo = new THREE.CylinderGeometry(0.16, 0.28, 10.2, 7, 6);
  const ptPos = pTrunkGeo.attributes.position;
  for (let v = 0; v < ptPos.count; v++) {
    const vy = ptPos.getY(v) + 5.1;
    const bend = Math.pow(vy / 10.2, 1.9) * 1.15;
    ptPos.setX(v, ptPos.getX(v) + bend);
    ptPos.setY(v, vy);
  }
  pTrunkGeo.computeVertexNormals();
  const pTrunkMat = new THREE.MeshStandardMaterial({ color: 0x4b3b30, roughness: 0.94 });

  const frondGeo = new THREE.PlaneGeometry(1.9, 4.4, 1, 5);
  const fp = frondGeo.attributes.position;
  for (let v = 0; v < fp.count; v++) {
    const u = (fp.getY(v) + 2.2) / 4.4;
    const zOut = u * 4.1;
    const yArch = Math.sin(u * Math.PI * 0.82) * 1.25 - u * u * 1.6;
    fp.setXYZ(v, fp.getX(v), yArch, zOut);
  }
  frondGeo.computeVertexNormals();
  const frondMat = new THREE.MeshStandardMaterial({
    map: textures.palmFrondMap,
    alphaTest: 0.36,
    side: THREE.DoubleSide,
    roughness: 0.78,
    metalness: 0.02,
  });

  const planterGeo = new THREE.CylinderGeometry(2.1, 2.35, 0.42, 8);
  const planterMat = new THREE.MeshStandardMaterial({
    color: 0x2c3240,
    roughness: 0.72,
    metalness: 0.25,
  });

  const FRONDS_PER_PALM = 8;
  const planters = new THREE.InstancedMesh(planterGeo, planterMat, palmTotal);
  const palmTrunks = new THREE.InstancedMesh(pTrunkGeo, pTrunkMat, palmTotal);
  const palmFronds = new THREE.InstancedMesh(frondGeo, frondMat, palmTotal * FRONDS_PER_PALM);
  const palmTint = new THREE.Color();

  let ptIdx = 0;
  let pfIdx = 0;
  for (const [tx, tz] of tileOffsets) {
    for (let i = 0; i < palmLocal.length; i++) {
      const [lx, lz] = palmLocal[i];
      const px = tx + lx;
      const pz = tz + lz;
      const yaw = (i * 1.37) % (Math.PI * 2);
      const scale = 0.96 + (i % 3) * 0.12;

      dummy.position.set(px, DECK_Y + 0.21, pz);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      planters.setMatrixAt(ptIdx, dummy.matrix);

      dummy.position.set(px, DECK_Y + 0.35, pz);
      dummy.quaternion.setFromEuler(new THREE.Euler(0, yaw, 0));
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      palmTrunks.setMatrixAt(ptIdx, dummy.matrix);

      const tipX = px + Math.cos(yaw) * 1.15 * scale;
      const tipZ = pz - Math.sin(yaw) * 1.15 * scale;
      const tipY = DECK_Y + 0.35 + 10.05 * scale;

      for (let k = 0; k < FRONDS_PER_PALM; k++) {
        const fYaw = (k / FRONDS_PER_PALM) * Math.PI * 2 + i * 0.42;
        const pitch = k % 2 === 0 ? -0.18 : 0.14;
        dummy.position.set(tipX, tipY, tipZ);
        dummy.quaternion.setFromEuler(new THREE.Euler(pitch, fYaw, 0, 'YXZ'));
        dummy.scale.setScalar(scale * (k % 2 === 0 ? 1.06 : 0.88));
        dummy.updateMatrix();
        palmFronds.setMatrixAt(pfIdx, dummy.matrix);

        palmTint.setHSL(0.24 + (k % 3) * 0.015, 0.34, 0.76 + (k % 2) * 0.12);
        palmFronds.setColorAt(pfIdx, palmTint);
        pfIdx++;
      }
      ptIdx++;
    }
  }
  for (const m of [planters, palmTrunks, palmFronds]) {
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
    parent.add(m);
  }
  if (palmFronds.instanceColor) palmFronds.instanceColor.needsUpdate = true;

  // 6. Sculpted Motorsport Proving Ground Timing Archways (44m clear span, checkered FIA banner + steel truss)
  const portalSteelMat = new THREE.MeshStandardMaterial({
    color: 0x353c4c,
    metalness: 0.76,
    roughness: 0.3,
  });
  const portalBannerMat = new THREE.MeshStandardMaterial({
    map: textures.startFinishMap,
    roughness: 0.48,
    metalness: 0.12,
  });
  const portalSpan = 44;
  const portalH = 11.8;
  const colGeo = new THREE.BoxGeometry(0.82, portalH, 1.15);
  const beamGeo = new THREE.BoxGeometry(portalSpan + 1.8, 0.48, 0.95);
  const upperBeamGeo = new THREE.BoxGeometry(portalSpan + 1.8, 0.42, 0.95);
  const bannerGeo = new THREE.BoxGeometry(portalSpan * 0.55, 1.65, 0.24);
  const neonBeamGeo = new THREE.BoxGeometry(portalSpan - 0.6, 0.14, 1.02);

  const portalCols = new THREE.InstancedMesh(colGeo, portalSteelMat, tileOffsets.length * 2);
  const portalBeams = new THREE.InstancedMesh(beamGeo, portalSteelMat, tileOffsets.length);
  const portalUpperBeams = new THREE.InstancedMesh(upperBeamGeo, portalSteelMat, tileOffsets.length);
  const portalBanners = new THREE.InstancedMesh(bannerGeo, portalBannerMat, tileOffsets.length);
  const portalCyan = new THREE.InstancedMesh(neonBeamGeo, registerGlowMat(0x24e6ff, 0x5c6676, 0x20cce4), tileOffsets.length);
  const portalAmber = new THREE.InstancedMesh(neonBeamGeo, registerGlowMat(0xff7c2e, 0x6c7480, 0xec7834), tileOffsets.length);

  let colIdx = 0;
  for (let i = 0; i < tileOffsets.length; i++) {
    const [tx, tz] = tileOffsets[i];
    const pz = tz + 56;

    for (const side of [-1, 1]) {
      dummy.position.set(tx + side * (portalSpan * 0.5), DECK_Y + portalH * 0.5, pz);
      dummy.rotation.set(0, 0, side * -0.05);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      portalCols.setMatrixAt(colIdx++, dummy.matrix);
    }

    dummy.rotation.set(0, 0, 0);
    dummy.position.set(tx, DECK_Y + portalH - 0.85, pz);
    dummy.updateMatrix();
    portalBeams.setMatrixAt(i, dummy.matrix);

    dummy.position.set(tx, DECK_Y + portalH + 0.85, pz);
    dummy.updateMatrix();
    portalUpperBeams.setMatrixAt(i, dummy.matrix);

    dummy.position.set(tx, DECK_Y + portalH, pz);
    dummy.updateMatrix();
    portalBanners.setMatrixAt(i, dummy.matrix);

    dummy.position.set(tx, DECK_Y + portalH - 1.15, pz);
    dummy.updateMatrix();
    portalCyan.setMatrixAt(i, dummy.matrix);

    dummy.position.set(tx, DECK_Y + portalH + 1.12, pz);
    dummy.updateMatrix();
    portalAmber.setMatrixAt(i, dummy.matrix);
  }
  for (const m of [portalCols, portalBeams, portalUpperBeams, portalBanners, portalCyan, portalAmber]) {
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
    parent.add(m);
  }

  // 7. Motorsport Stadium Floodlight Towers & Paddock Shipping Containers (outside central 160m drift corridors!)
  const floodLocations: Array<[number, number, number]> = [
    [-125, 125, -Math.PI * 0.25],
    [125, 125, Math.PI * 0.25],
    [-125, -125, -Math.PI * 0.75],
    [125, -125, Math.PI * 0.75],
    [-280, 120, -Math.PI * 0.3],
    [280, -120, Math.PI * 0.7],
  ];
  const floodTotal = floodLocations.length * tileOffsets.length;
  const mastGeo = new THREE.CylinderGeometry(0.24, 0.42, 18.5, 8);
  const headBankGeo = new THREE.BoxGeometry(4.6, 1.35, 0.45);
  const headGlowGeo = new THREE.BoxGeometry(4.2, 1.0, 0.5);
  const floodGlowMat = registerGlowMat(0xe8f6ff);

  const floodMasts = new THREE.InstancedMesh(mastGeo, portalSteelMat, floodTotal);
  const floodBanks = new THREE.InstancedMesh(headBankGeo, portalSteelMat, floodTotal);
  const floodLights = new THREE.InstancedMesh(headGlowGeo, floodGlowMat, floodTotal);

  let fIdx = 0;
  for (const [tx, tz] of tileOffsets) {
    for (const [lx, lz, yaw] of floodLocations) {
      dummy.position.set(tx + lx, DECK_Y + 9.25, tz + lz);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      floodMasts.setMatrixAt(fIdx, dummy.matrix);

      dummy.position.set(tx + lx, DECK_Y + 18.2, tz + lz);
      dummy.rotation.set(0.32, yaw, 0);
      dummy.updateMatrix();
      floodBanks.setMatrixAt(fIdx, dummy.matrix);
      floodLights.setMatrixAt(fIdx, dummy.matrix);
      fIdx++;
    }
  }
  for (const m of [floodMasts, floodBanks, floodLights]) {
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
    parent.add(m);
  }

  // Motorsport Paddock Cargo Containers framing outer drift zones (zero obstruction to central 160m runways)
  const containerLocs: Array<[number, number, number, number]> = [
    [-190, 95, 0.0, 0xb91c1c],
    [-190, 110, 0.0, 0x1d4ed8],
    [190, 95, 0.0, 0xe2e8f0],
    [190, -95, 0.0, 0xd97706],
    [-190, -105, Math.PI * 0.5, 0x1e293b],
    [190, 115, Math.PI * 0.5, 0x0f766e],
  ];
  const containerTotal = containerLocs.length * tileOffsets.length;
  const containerGeo = new THREE.BoxGeometry(2.6, 2.75, 11.2);
  const containerMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.62,
    metalness: 0.34,
  });
  const containers = new THREE.InstancedMesh(containerGeo, containerMat, containerTotal);
  const cCol = new THREE.Color();
  let cSlot = 0;
  for (const [tx, tz] of tileOffsets) {
    for (const [lx, lz, yaw, hex] of containerLocs) {
      dummy.position.set(tx + lx, DECK_Y + 1.375, tz + lz);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      containers.setMatrixAt(cSlot, dummy.matrix);
      containers.setColorAt(cSlot, cCol.setHex(hex));
      cSlot++;
    }
  }
  containers.instanceMatrix.needsUpdate = true;
  if (containers.instanceColor) containers.instanceColor.needsUpdate = true;
  containers.computeBoundingSphere();
  parent.add(containers);

  // 8. 360-Degree Distant Coastal Mountain & Illuminated City Skyline Horizon Ring (follows camera smoothly!)
  const horizonRingGroup = new THREE.Group();
  horizonRingGroup.position.set(0, DECK_Y, 0);
  const ringDist = 1580;

  // Sculpted 360 mountain silhouette ring
  const mtnRingGeo = new THREE.CylinderGeometry(ringDist, ringDist + 90, 165, 64, 3, true);
  const mp = mtnRingGeo.attributes.position;
  for (let i = 0; i < mp.count; i++) {
    const vx = mp.getX(i);
    const vy = mp.getY(i);
    const vz = mp.getZ(i);
    const ang = Math.atan2(vz, vx);
    if (vy > 0) {
      const peak =
        0.55 +
        0.42 * Math.sin(ang * 5.0 + 0.6) +
        0.26 * Math.cos(ang * 11.0 - 1.2) +
        0.16 * Math.sin(ang * 19.0);
      mp.setY(i, Math.max(18, peak * 155));
    } else {
      mp.setY(i, -12);
    }
  }
  mtnRingGeo.computeVertexNormals();
  const mtnRingMat = new THREE.MeshStandardMaterial({
    color: 0x3b4958,
    roughness: 0.96,
    metalness: 0.04,
    side: THREE.BackSide,
  });
  horizonRingGroup.add(new THREE.Mesh(mtnRingGeo, mtnRingMat));

  // Distant photorealistic coastal city skyline cluster using architectural curtain-wall glass facade (zero yellow blocks!)
  const skyTowerMat = registerFacadeMat(
    new THREE.MeshStandardMaterial({
      color: 0xcbd8e8,
      map: textures.skylineFacadeMap,
      emissive: new THREE.Color(0xfff2db),
      emissiveMap: textures.skylineEmissiveMap,
      emissiveIntensity: 0.0,
      roughness: 1.0,
      roughnessMap: textures.skylineRoughnessMap,
      metalness: 1.0,
      metalnessMap: textures.skylineMetalnessMap,
      envMapIntensity: 1.55,
    })
  );
  const skyCount = 38;
  const stGeo = new THREE.BoxGeometry(1, 1, 1);
  const stShell = new THREE.InstancedMesh(stGeo, skyTowerMat, skyCount);
  for (let i = 0; i < skyCount; i++) {
    const ang = -Math.PI * 0.85 + (i / skyCount) * Math.PI * 1.15;
    const rad = ringDist - 120 - (i % 4) * 32;
    const th = 42 + ((i * 23) % 98);
    const tw = 22 + (i % 4) * 8;
    const sx = Math.cos(ang) * rad;
    const sz = Math.sin(ang) * rad;
    dummy.position.set(sx, th * 0.5 - 4, sz);
    dummy.rotation.set(0, -ang, 0);
    dummy.scale.set(tw, th, tw);
    dummy.updateMatrix();
    stShell.setMatrixAt(i, dummy.matrix);
  }
  stShell.instanceMatrix.needsUpdate = true;
  stShell.computeBoundingSphere();
  horizonRingGroup.add(stShell);

  parent.add(horizonRingGroup);
  return horizonRingGroup;
}
