import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSM } from 'three/addons/csm/CSM.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { detachCsmFromMaterials, patchMaterialForCsm } from './csmMaterialPatch';
import { EngineAudioSynth } from '../game/engineAudio';
import { getBiomeMeta, getOpenWorldTerrainHeight, isOnDangerSignRamp } from '../game/openWorldMap';
import {
  computeFloatingOriginCell,
  InterpolatedPose,
  interpolatePoseBuffers,
  packPoseIntoBuffer,
  POSE_STRIDE,
} from '../game/physicsProtocol';
import { HorizonSkillChainManager } from '../game/skillChain';
import {
  evaluateStoryChapter,
  loadCompletedChapters,
  saveCompletedChapter,
  STORY_CHAPTERS,
} from '../game/storyCampaign';
import { CoastalTrack } from '../game/trackMath';
import {
  CONTROL_PRESETS,
  ControlInput,
  ControlPresetId,
  DEFAULT_CONTROL_SETTINGS,
  DriveCameraMode,
  GamePhase,
  GraphicsQuality,
  HudSnapshot,
  InspectFocus,
  InspectState,
  OpenWorldBiome,
  PaintFinish,
  PlayMode,
  RaceSummary,
  TimeOfDay,
  TrackMode,
  TrafficMode,
  VehicleControlSettings,
} from '../game/types';
import { VehicleSimulation } from '../game/vehiclePhysics';
import { AdaptiveQualityGovernor } from './adaptiveGovernor';
import { ATMOSPHERE_PRESETS, buildCoastalWorld, CoastalWorldHandle } from './coastalWorld';
import { DriftEffectsSystem } from './driftEffects';
import {
  computeChaseDriftSwingRad,
  computeRoadMicroShake,
  computeSpeedFov,
  stepCameraLongitudinalInertia,
  stepChaseYaw,
} from './drivingJuice';
import { McLarenRig } from './mclarenRig';
import { SkyFireworksSystem } from './skyFireworks';
import { STRADA_FILM_SHADER } from './stradaFilmPass';
import { StradaRoadMirrorPass } from './stradaRoadMirror';
import { createProceduralTextures, ProceduralTextureSet } from './textures';
import { TrafficRenderer } from './trafficSystem';

interface Particle {
  active: boolean;
  life: number;
  maxLife: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  size: number;
  isSpark: boolean;
}

const INSPECT_PRESETS: Record<
  InspectFocus,
  { offset: [number, number, number]; target: [number, number, number] }
> = {
  overview: { offset: [3.8, 1.55, 4.1], target: [0, 0.58, 0.05] },
  carbon: { offset: [2.15, 0.72, 3.15], target: [0.1, 0.42, 1.35] },
  wing: { offset: [-2.65, 1.42, -3.55], target: [0, 0.84, -1.95] },
  doors: { offset: [3.35, 1.65, 1.85], target: [0, 0.85, 0.25] },
  brakes: { offset: [1.95, 0.46, 1.58], target: [0.75, 0.36, 1.18] },
};

const STORAGE_BEST_LAP_PREFIX = 'neon_coastline_mclaren_best_lap_';
const STORAGE_CONTROL_SETTINGS_KEY = 'neon_coastline_mclaren_controls_v1';

function loadControlSettings(): VehicleControlSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_CONTROL_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_CONTROL_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<VehicleControlSettings>;
    return {
      steeringSensitivity:
        typeof parsed.steeringSensitivity === 'number'
          ? Math.max(0.35, Math.min(1.35, parsed.steeringSensitivity))
          : DEFAULT_CONTROL_SETTINGS.steeringSensitivity,
      steeringSmoothness:
        typeof parsed.steeringSmoothness === 'number'
          ? Math.max(0.25, Math.min(1.0, parsed.steeringSmoothness))
          : DEFAULT_CONTROL_SETTINGS.steeringSmoothness,
      throttleResponse:
        typeof parsed.throttleResponse === 'number'
          ? Math.max(0.45, Math.min(1.25, parsed.throttleResponse))
          : DEFAULT_CONTROL_SETTINGS.throttleResponse,
      brakeResponse:
        typeof parsed.brakeResponse === 'number'
          ? Math.max(0.45, Math.min(1.25, parsed.brakeResponse))
          : DEFAULT_CONTROL_SETTINGS.brakeResponse,
      stabilityAssist:
        typeof parsed.stabilityAssist === 'number'
          ? Math.max(0.0, Math.min(1.0, parsed.stabilityAssist))
          : DEFAULT_CONTROL_SETTINGS.stabilityAssist,
    };
  } catch {
    return { ...DEFAULT_CONTROL_SETTINGS };
  }
}

function saveControlSettings(settings: VehicleControlSettings): void {
  try {
    window.localStorage.setItem(STORAGE_CONTROL_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / private browsing errors
  }
}

const PAINT_ORDER: PaintFinish[] = [
  'red',
  'volcano',
  'white',
  'cobalt',
  'emerald',
  'amethyst',
  'carbon',
];

const TIME_ORDER: TimeOfDay[] = ['morning', 'noon', 'sunset', 'night'];
const TRAFFIC_ORDER: TrafficMode[] = ['traffic', 'rivals', 'solo'];
const QUALITY_ORDER: GraphicsQuality[] = ['ultra', 'high', 'auto'];

/**
 * Generates an HDR physically-inspired procedural Sky + Sun Glow scene synced directly
 * to ATMOSPHERE_PRESETS[tod] for THREE.PMREMGenerator IBL baking whenever TimeOfDay changes.
 */
function createAtmosphereEnvScene(tod: TimeOfDay): THREE.Scene {
  const envScene = new THREE.Scene();
  const preset = ATMOSPHERE_PRESETS[tod];

  const sunDir = new THREE.Vector3(...preset.sunDir).normalize();
  const zenith = new THREE.Color(preset.zenith);
  const midSky = new THREE.Color(preset.midSky);
  const horizon = new THREE.Color(preset.horizon);
  const ground = new THREE.Color(preset.hemiGround).multiplyScalar(0.55);
  const sunGlow = new THREE.Color(preset.sunGlow);

  // HDR sun radiance scaled cleanly for crisp clearcoat reflections without blowing out matte foliage
  const sunRadiance =
    tod === 'morning'
      ? new THREE.Color(4.2, 3.45, 2.55)
      : tod === 'noon'
        ? new THREE.Color(4.6, 4.45, 4.1)
        : tod === 'sunset'
          ? new THREE.Color(4.4, 2.35, 1.1)
          : new THREE.Color(1.15, 1.55, 2.45);

  const domeGeo = new THREE.SphereGeometry(90, 36, 24);
  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uSunDir: { value: sunDir },
      uZenith: { value: zenith },
      uMidSky: { value: midSky },
      uHorizon: { value: horizon },
      uGround: { value: ground },
      uSunGlow: { value: sunGlow },
      uSunCol: { value: sunRadiance },
      uNightMix: { value: preset.nightMix },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir;
      uniform vec3 uZenith;
      uniform vec3 uMidSky;
      uniform vec3 uHorizon;
      uniform vec3 uGround;
      uniform vec3 uSunGlow;
      uniform vec3 uSunCol;
      uniform float uNightMix;
      varying vec3 vDir;

      float envHash(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float envNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(envHash(i), envHash(i + vec2(1.0, 0.0)), f.x),
          mix(envHash(i + vec2(0.0, 1.0)), envHash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      float envFbm(vec2 p) {
        float v = 0.0;
        float a = 0.54;
        mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
        for (int i = 0; i < 3; i++) {
          v += a * envNoise(p);
          p = rot * p * 2.04 + vec2(1.7, 3.1);
          a *= 0.48;
        }
        return v;
      }

      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 sky = mix(uHorizon, uMidSky, smoothstep(0.0, 0.24, max(h, 0.0)));
        sky = mix(sky, uZenith, smoothstep(0.18, 0.72, max(h, 0.0)));
        float sDot = max(dot(d, uSunDir), 0.0);

        // Bake Strada volumetric backlit clouds directly into the car clearcoat PMREM environment!
        if (h > 0.015) {
          vec2 cUv = d.xz / (h + 0.20);
          float w = envFbm(cUv * 0.92);
          float c1 = envFbm(cUv * 1.15 + vec2(w * 0.65, -w * 0.35));
          float cMask = smoothstep(0.36, 0.74, c1) * smoothstep(0.02, 0.14, h);
          vec3 cShadow = mix(uZenith * 0.72, uMidSky * 0.68, 0.5);
          vec3 cLit = mix(uHorizon, vec3(1.0, 0.92, 0.84), 0.38);
          float rim = clamp(0.45 + pow(sDot, 2.2) * 0.55 + (1.0 - cMask) * 0.25, 0.0, 1.0);
          vec3 cloudCol = mix(cShadow, cLit, rim) + uSunGlow * pow(sDot, 3.5) * 0.45 * (1.0 - uNightMix);
          sky = mix(sky, cloudCol, cMask * mix(0.82, 0.42, uNightMix));
        }

        // Subtle alpine mountain silhouette rim & damp road lower hemisphere bounce for authentic metallic reflections
        float az = atan(d.z, d.x);
        float mtnHeight = 0.035 + 0.065 * pow(1.0 - abs(sin(az * 3.5 + 0.45)), 1.6);
        float mtnMask = smoothstep(mtnHeight + 0.02, mtnHeight - 0.015, h) * smoothstep(-0.02, 0.01, h);
        sky = mix(sky, mix(uGround * 1.35, uMidSky * 0.55, 0.42), mtnMask * 0.75);

        float gMask = smoothstep(-0.012, -0.20, h);
        vec3 roadBounce = mix(uGround, uHorizon * 0.22, exp(-abs(h) * 6.0));
        vec3 col = mix(sky, roadBounce, gMask);

        // Continuous horizon sky-break reflection band for curved rear haunches & roof glass
        float horizonBand = exp(-pow((h - 0.11) / 0.14, 2.0)) * mix(0.48, 0.10, uNightMix);
        float upperCloudBand = exp(-pow((h - 0.44) / 0.22, 2.0)) * mix(0.28, 0.07, uNightMix);
        col += mix(uHorizon, vec3(1.0, 0.93, 0.85), 0.36) * horizonBand;
        col += mix(uMidSky, vec3(0.88, 0.91, 0.96), 0.42) * upperCloudBand;

        // HDR atmospheric Mie sun aureole + crisp solar disc
        col += uSunGlow * pow(sDot, 4.5) * mix(0.48, 0.16, uNightMix);
        col += uSunCol * (pow(sDot, 26.0) * 0.40 + smoothstep(0.996, 0.9992, sDot) * 1.45);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(domeGeo, domeMat));

  // Broad photographic sky-break reflectors so metallic fenders, rear haunches & curved glass pick up Strada-style clearcoat lines
  const accentColor =
    tod === 'morning'
      ? new THREE.Color(1.48, 1.42, 1.32)
      : tod === 'noon'
        ? new THREE.Color(1.52, 1.58, 1.66)
        : tod === 'sunset'
          ? new THREE.Color(1.62, 1.08, 0.72)
          : new THREE.Color(0.42, 0.68, 1.12);
  const coolFillColor =
    tod === 'night'
      ? new THREE.Color(0.22, 0.36, 0.62)
      : new THREE.Color(0.88, 0.94, 1.08);
  const sideReflector = new THREE.Mesh(
    new THREE.PlaneGeometry(34, 5.4),
    new THREE.MeshBasicMaterial({ color: accentColor, side: THREE.DoubleSide })
  );
  sideReflector.position.set(28, 10.5, -10);
  sideReflector.lookAt(0, 0, 0);
  envScene.add(sideReflector);

  const overheadSoftbox = new THREE.Mesh(
    new THREE.PlaneGeometry(32, 12),
    new THREE.MeshBasicMaterial({ color: coolFillColor, side: THREE.DoubleSide })
  );
  overheadSoftbox.position.set(-10, 26, 8);
  overheadSoftbox.lookAt(0, 0, 0);
  envScene.add(overheadSoftbox);

  return envScene;
}

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export class GameEngine {
  private readonly container: HTMLElement;
  private readonly speedCanvas: HTMLCanvasElement;
  private readonly speedCtx: CanvasRenderingContext2D | null;
  private readonly onHudUpdate: (hud: HudSnapshot) => void;
  private readonly onRaceFinish: (summary: RaceSummary) => void;

  public track: CoastalTrack;
  public sim: VehicleSimulation;
  private readonly audio = new EngineAudioSynth();

  private readonly isSoftwareGl: boolean;
  private readonly csmEnabled: boolean;
  private readonly governor: AdaptiveQualityGovernor;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private textures: ProceduralTextureSet;
  private world: CoastalWorldHandle;
  private mclaren: McLarenRig;
  private trafficRenderer: TrafficRenderer;
  private driftEffects: DriftEffectsSystem;
  private skyFireworks: SkyFireworksSystem;
  private duelBeaconMesh: THREE.Mesh;
  private readonly skillChain = new HorizonSkillChainManager();
  private readonly nearMissCooldowns = new Map<number, number>();
  private exhaustKickM = 0;
  private airborneDangerSignId: string | null = null;
  private wasAirbornePrev = false;

  // Path A: 2-Cascade Cascaded Shadow Maps + Half-Res HDR Bloom (GPU only)
  private csm: CSM | null = null;
  private csmGeneration = 0;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private gradePass: ShaderPass | null = null;
  private roadMirror: StradaRoadMirrorPass | null = null;
  private graphicsQuality: GraphicsQuality = 'ultra';
  private lastCsmFov = 58;
  private frameCounter = 0;
  private lastSavedBestLapSec: number | null = null;
  private speedCanvasHasContent = false;
  private perfFrameMsSum = 0;
  private perfFrameSamples = 0;

  // Path A: Camera-Relative Floating Origin (f64 simulation -> f32 GPU precision within ±32m)
  private originX = 0;
  private originZ = 0;

  // Smooth 120 Hz Fixed-Timestep Physics Accumulator + Sub-Frame Float64 Pose Interpolation
  private readonly mainPrevPose = new Float64Array(POSE_STRIDE);
  private readonly mainCurrPose = new Float64Array(POSE_STRIDE);
  private physicsAccumSec = 0;
  private readonly interpPose: InterpolatedPose = {
    posX: 0,
    posY: 0,
    posZ: 0,
    fwdX: 0,
    fwdY: 0,
    fwdZ: 1,
    upX: 0,
    upY: 1,
    upZ: 0,
    leftX: 1,
    leftY: 0,
    leftZ: 0,
    headingYaw: 0,
    bodyHeave: 0,
    bodyPitch: 0,
    bodyRoll: 0,
    altitudeAgl: 0,
    steerAngle: 0,
    wheelSpinRad: 0,
    wheelOffsetY: [0, 0, 0, 0],
    wingLift: 0,
    wingAngleDeg: 8,
    brakeTemp: 0,
    brakeLightIntensity: 0,
    speedMs: 0,
    speedKmh: 0,
    mach: 0,
    rpm: 1200,
    gear: 1,
    boostActive: false,
    isDrifting: false,
    driftAngle: 0,
    driftIntensity: 0,
    isAirborne: false,
    airTimeSec: 0,
  };

  // Pooled zero-GC spark particles (guardrail scrape & traffic collision sparks)
  private readonly particleCount = 96;
  private particles: Particle[] = [];
  private particleCursor = 0;
  private particleMesh: THREE.InstancedMesh;
  private readonly _pDummy = new THREE.Object3D();
  private readonly _pColor = new THREE.Color();

  // State
  private playMode: PlayMode = 'story';
  private trackMode: TrackMode = 'circuit';
  private timeOfDay: TimeOfDay = 'sunset';
  private trafficMode: TrafficMode = 'traffic';
  private trafficEnabled = true;
  private phase: GamePhase = 'title';
  private cameraMode: DriveCameraMode = 'chase';
  private inspectState: InspectState = {
    focus: 'overview',
    doorsOpen: false,
    wingDeployed: false,
    brakeGlowTest: false,
    paintFinish: 'red',
  };
  private loadProgress = 0;
  private modelLoaded = false;

  // Story Campaign state
  private storyChapterIndex = 0;
  private completedChapters: number[] = [];
  private storyMidLinePlayed = false;
  private storyChapterCompletedThisRun = false;
  private storyMaxMachThisRun = 0;
  private radioSpeaker: string | null = null;
  private radioLine: string | null = null;
  private radioTimer = 0;

  // Cached PMREM environment render targets per TimeOfDay (disposed cleanly on teardown!)
  private envRenderTargets = new Map<TimeOfDay, THREE.WebGLRenderTarget>();

  // Camera transition & Forza spring-damped chase state
  private snapCameraNextFrame = true;
  private inspectTweenActive = false;
  private inspectDesiredPos = new THREE.Vector3();
  private inspectDesiredTarget = new THREE.Vector3();
  private chaseCurrentPos = new THREE.Vector3();
  private chaseCurrentLook = new THREE.Vector3();
  private chaseYaw = 0;
  private camLongInertiaM = 0;
  private prevCamSpeedMs = 0;
  private csmMcLarenRegistered = false;
  private titleOrbitAngle = 0.72;

  // Input & adjustable handling state
  private controlSettings: VehicleControlSettings = { ...DEFAULT_CONTROL_SETTINGS };
  private readonly keysPressed = new Set<string>();
  private touchInput: ControlInput = {
    throttle: 0,
    brake: 0,
    steer: 0,
    handbrake: false,
    boost: false,
  };

  // Loop management & AAA non-blocking callout telemetry
  private frameId = 0;
  private disposed = false;
  private lastFrameMs = 0;
  private elapsedSec = 0;
  private hudEmitAccum = 0;
  private resizeObserver: ResizeObserver;
  private calloutText: string | null = null;
  private calloutTone: 'cyan' | 'amber' | 'violet' | 'emerald' = 'cyan';
  private calloutTimer = 0;
  private prevOvertakes = 0;
  private prevBestLap: number | null = null;
  private highestMachMilestone = 0;
  private nextDriftMilestone = 1000;
  private prevBiome: OpenWorldBiome = 'city';

  // Pre-allocated scratch math helpers (zero GC inside render loop)
  private readonly _v1 = new THREE.Vector3();
  private readonly _v2 = new THREE.Vector3();
  private readonly _v3 = new THREE.Vector3();
  private readonly _carFwd = new THREE.Vector3();
  private readonly _carUp = new THREE.Vector3();
  private readonly _carLeft = new THREE.Vector3();
  private readonly _carPos = new THREE.Vector3();
  private readonly _carWorldPos = new THREE.Vector3();
  private readonly _q1 = new THREE.Quaternion();

  constructor(
    container: HTMLElement,
    speedCanvas: HTMLCanvasElement,
    onHudUpdate: (hud: HudSnapshot) => void,
    onRaceFinish: (summary: RaceSummary) => void
  ) {
    this.container = container;
    this.speedCanvas = speedCanvas;
    this.speedCtx = speedCanvas.getContext('2d');
    this.onHudUpdate = onHudUpdate;
    this.onRaceFinish = onRaceFinish;

    const bootParams = new URLSearchParams(window.location.search);
    this.isSoftwareGl = detectSoftwareWebGL();
    this.csmEnabled = !this.isSoftwareGl || bootParams.get('forcecsm') === '1';
    this.governor = new AdaptiveQualityGovernor(this.isSoftwareGl, window.devicePixelRatio || 1);
    this.completedChapters = loadCompletedChapters();
    // Default selected chapter to first uncompleted chapter (or Ch 1)
    const firstUnfinished = STORY_CHAPTERS.find((c) => !this.completedChapters.includes(c.index));
    this.storyChapterIndex = firstUnfinished ? firstUnfinished.index : 0;

    const reqTrack = bootParams.get('track');
    const reqTod = bootParams.get('tod');
    const reqTraffic = bootParams.get('traffic');
    const reqChapter = bootParams.get('chapter');
    const reqBiome = bootParams.get('biome');

    if (reqChapter) {
      const idx = Math.max(0, Math.min(STORY_CHAPTERS.length - 1, parseInt(reqChapter, 10) - 1));
      this.storyChapterIndex = Number.isFinite(idx) ? idx : 0;
      const ch = STORY_CHAPTERS[this.storyChapterIndex];
      this.playMode = 'story';
      this.trackMode = ch.trackMode;
      this.timeOfDay = ch.timeOfDay;
      this.trafficMode = ch.trafficMode;
    } else if (reqTrack || reqTod || reqTraffic || reqBiome || bootParams.get('solo') === '1') {
      this.playMode = 'freedrive';
      this.trackMode =
        reqTrack === 'openworld' || reqBiome
          ? 'openworld'
          : reqTrack === 'freeroam'
            ? 'freeroam'
            : reqTrack === 'straight'
              ? 'straight'
              : 'circuit';
      this.timeOfDay =
        reqTod === 'morning' || reqTod === 'noon' || reqTod === 'night' || reqTod === 'sunset'
          ? reqTod
          : 'sunset';
      if (bootParams.get('solo') === '1' || reqTraffic === 'solo') {
        this.trafficMode = 'solo';
      } else if (reqTraffic === 'rivals') {
        this.trafficMode = 'rivals';
      } else {
        this.trafficMode = 'traffic';
      }
    } else {
      // Fresh boot showcases the full Forza Horizon Open World at Golden Sunset so clearcoat reflections & exhaust fire pop immediately!
      this.playMode = 'freedrive';
      this.trackMode = 'openworld';
      this.timeOfDay = 'sunset';
      this.trafficMode = 'traffic';
    }

    this.trafficEnabled = this.trafficMode !== 'solo';
    this.controlSettings = loadControlSettings();
    this.track = new CoastalTrack(560, this.trackMode);
    this.sim = new VehicleSimulation(this.track, 3, this.trafficMode);
    this.sim.setControlSettings(this.controlSettings);
    const validReqBiome: OpenWorldBiome | null =
      reqBiome === 'city' ||
      reqBiome === 'jungle' ||
      reqBiome === 'lagoon' ||
      reqBiome === 'highlands' ||
      reqBiome === 'coast'
        ? reqBiome
        : null;
    if (this.trackMode === 'openworld') {
      const bootBiome: OpenWorldBiome = validReqBiome ?? 'lagoon';
      this.sim.teleportToBiome(bootBiome);
      this.prevBiome = bootBiome;
    } else {
      this.prevBiome = this.sim.state.biome;
    }
    this.restoreBestLap();

    // 1. Modern WebGLRenderer with ACESFilmic tone mapping and adaptive quality governor
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = this.getExposureForTod(this.timeOfDay);
    this.renderer.setPixelRatio(this.getTargetPixelRatio());
    this.renderer.shadowMap.enabled = this.csmEnabled;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 240);
    this.renderer.setSize(width, height);
    this.speedCanvas.width = width;
    this.speedCanvas.height = height;
    container.appendChild(this.renderer.domElement);

    // 2. Scene + Dynamic PMREM Sky Environment (IBL baked per TimeOfDay preset)
    this.scene = new THREE.Scene();
    this.scene.environment = this.getOrBuildEnvTexture(this.timeOfDay);
    this.scene.environmentIntensity = this.getEnvIntensityForTod(this.timeOfDay);

    // 3. Camera & OrbitControls (active only in Inspect mode)
    this.camera = new THREE.PerspectiveCamera(58, width / height, 0.12, 2200);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.07;
    this.controls.enablePan = false;
    this.controls.minDistance = 1.85;
    this.controls.maxDistance = 11.5;
    this.controls.maxPolarAngle = Math.PI * 0.485;
    this.controls.minPolarAngle = 0.14;
    this.controls.enabled = false;
    this.controls.addEventListener('start', () => {
      // Cancel scripted focus transition immediately when user grabs the camera
      this.inspectTweenActive = false;
    });

    // 4. Procedural PBR textures (full hardware maxAnisotropy for razor-sharp 1024x1024 horizon asphalt!)
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.textures = createProceduralTextures(maxAniso);
    this.world = buildCoastalWorld(
      this.scene,
      this.track,
      this.textures,
      this.isSoftwareGl,
      this.timeOfDay
    );
    this.roadMirror = new StradaRoadMirrorPass(this.world.roadMirrorUniforms, this.isSoftwareGl);
    this.mclaren = new McLarenRig(this.textures, this.isSoftwareGl);
    this.mclaren.setTimeOfDay(this.timeOfDay);
    this.scene.add(this.mclaren.root);

    this.trafficRenderer = new TrafficRenderer(
      20,
      this.textures,
      this.isSoftwareGl,
      null
    );
    this.trafficRenderer.setTimeOfDay(this.timeOfDay);
    this.scene.add(this.trafficRenderer.group);

    this.driftEffects = new DriftEffectsSystem(this.textures.smokePuffMap, this.isSoftwareGl);
    this.driftEffects.setLighting(this.timeOfDay, this.world.sunDirection);
    this.scene.add(this.driftEffects.group);

    this.skyFireworks = new SkyFireworksSystem();
    this.skyFireworks.setEnabled(this.timeOfDay === 'night');
    this.scene.add(this.skyFireworks.points);

    // Tall glowing Rival Street Duel finish sky-beam beacon (hidden until duel active)
    const beaconGeo = new THREE.CylinderGeometry(1.1, 4.8, 120, 16, 1, true);
    beaconGeo.translate(0, 60, 0);
    const beaconMat = new THREE.MeshBasicMaterial({
      color: 0x00eeff,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.duelBeaconMesh = new THREE.Mesh(beaconGeo, beaconMat);
    this.duelBeaconMesh.visible = false;
    this.duelBeaconMesh.frustumCulled = false;
    this.duelBeaconMesh.renderOrder = 7;
    this.scene.add(this.duelBeaconMesh);

    // 5. Pooled InstancedMesh Collision & Guardrail Spark Particles
    const pGeo = new THREE.IcosahedronGeometry(0.18, 0);
    const pMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
    });
    this.particleMesh = new THREE.InstancedMesh(pGeo, pMat, this.particleCount);
    this.particleMesh.frustumCulled = false;
    this.particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < this.particleCount; i++) {
      this.particles.push({
        active: false,
        life: 0,
        maxLife: 0.5,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        size: 0.001,
        isSpark: false,
      });
      this._pDummy.scale.setScalar(0.0001);
      this._pDummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, this._pDummy.matrix);
      this.particleMesh.setColorAt(i, this._pColor.setHex(0xffffff));
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.particleMesh);

    // 5b. GPU Forza Graphics Stack: 3-Cascade CSM + HDR Selective UnrealBloom EffectComposer
    if (this.csmEnabled) {
      this.initCsmForScene();
    }
    if (!this.isSoftwareGl) {
      this.initHdrComposer(width, height);
    }

    // Sync initial floating origin, car transforms & render frame 0 immediately
    packPoseIntoBuffer(this.sim.state, this.mainPrevPose, 0);
    packPoseIntoBuffer(this.sim.state, this.mainCurrPose, 0);
    this.updateFloatingOrigin(this.sim.state.position.x, this.sim.state.position.z);
    this.mclaren.syncFromState(this.sim.state, 0.016, {
      doorsOpen: false,
      wingOverride: false,
      brakeGlowOverride: false,
      originX: this.originX,
      originZ: this.originZ,
    });
    this._carWorldPos.set(this.sim.state.position.x, this.sim.state.position.y, this.sim.state.position.z);
    this._carPos.set(
      this.sim.state.position.x - this.originX,
      this.sim.state.position.y,
      this.sim.state.position.z - this.originZ
    );
    this.trafficRenderer.sync(this.sim.traffic, this._carWorldPos);
    this.snapToHeroCamera();
    this.world.update(0, this.camera, this._carPos);
    if (this.csm) this.csm.update();

    // Non-blocking async shader pipeline warm-up (zero first-frame stall on modern GPUs)
    if (!this.isSoftwareGl && typeof this.renderer.compileAsync === 'function') {
      void this.renderer.compileAsync(this.scene, this.camera).catch(() => {});
    }
    this.renderFrame();

    // Stream the user's real McLaren P1 GTR GLTF model asynchronously, then upgrade all rival competitors to real McLarens too!
    this.mclaren.loadModel((pct) => {
      this.loadProgress = pct;
      this.modelLoaded = pct >= 100 && this.mclaren.isLoaded();
      this.mclaren.setPaintFinish(this.inspectState.paintFinish);
      if (this.csm) {
        this.registerMaterialsWithCsm(this.mclaren.root);
      }
      const rivalTemplate = this.mclaren.getRivalTemplate();
      if (rivalTemplate) {
        this.trafficRenderer.upgradeToRealMcLarens(rivalTemplate);
        if (this.csm) {
          this.registerMaterialsWithCsm(this.trafficRenderer.group);
        }
        this._carWorldPos.set(
          this.sim.state.position.x,
          this.sim.state.position.y,
          this.sim.state.position.z
        );
        this.trafficRenderer.sync(this.sim.traffic, this._carWorldPos);
      }
      if (!this.isSoftwareGl && typeof this.renderer.compileAsync === 'function') {
        void this.renderer.compileAsync(this.scene, this.camera).catch(() => {});
      }
      this.emitHud();
    });

    // Attach listeners & resize observer
    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('pointerdown', this.handlePointerGesture, { passive: true });
    window.addEventListener('blur', this.handleBlur);
    document.addEventListener('visibilitychange', this.handleVisibility);
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    // Support ?autostart=1 for instant gameplay boot (preserving requested ?biome= spawn!)
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      this.startDriving(true);
      if (this.trackMode === 'openworld') {
        const bootBiome: OpenWorldBiome = validReqBiome ?? 'lagoon';
        this.sim.teleportToBiome(bootBiome);
        this.prevBiome = bootBiome;
        packPoseIntoBuffer(this.sim.state, this.mainPrevPose, 0);
        packPoseIntoBuffer(this.sim.state, this.mainCurrPose, 0);
        this.updateFloatingOrigin(this.sim.state.position.x, this.sim.state.position.z);
        this.mclaren.syncFromState(this.sim.state, 0.016, {
          doorsOpen: false,
          wingOverride: false,
          brakeGlowOverride: false,
          originX: this.originX,
          originZ: this.originZ,
        });
        this.mclaren.root.updateMatrixWorld(true);
        this._carWorldPos.set(
          this.sim.state.position.x,
          this.sim.state.position.y,
          this.sim.state.position.z
        );
        this._carPos.set(
          this.sim.state.position.x - this.originX,
          this.sim.state.position.y,
          this.sim.state.position.z - this.originZ
        );
        this.trafficRenderer.sync(this.sim.traffic, this._carWorldPos);
        this.updateDrivingCamera(0.016, true);
        this.world.update(0, this.camera, this._carPos);
      }
    } else {
      this.setBodyState('title');
    }

    this.lastFrameMs = performance.now();
    this.emitHud();
    this.scheduleNextTick();
  }

  private getExposureForTod(tod: TimeOfDay): number {
    return tod === 'night' ? 1.14 : tod === 'sunset' ? 1.02 : tod === 'noon' ? 0.98 : 1.01;
  }

  private getEnvIntensityForTod(tod: TimeOfDay): number {
    return tod === 'morning' ? 1.08 : tod === 'noon' ? 1.08 : tod === 'sunset' ? 1.16 : 0.92;
  }

  private getCsmSunIntensity(tod: TimeOfDay): number {
    return ATMOSPHERE_PRESETS[tod].sunLightIntensity;
  }

  private getCsmSunHex(tod: TimeOfDay): number {
    return ATMOSPHERE_PRESETS[tod].sunLightColor;
  }

  private getTargetPixelRatio(): number {
    return this.governor.getEffectivePixelRatio(this.graphicsQuality);
  }

  private getDesiredCsmConfig(): { cascades: number; shadowRes: number; maxFar: number } {
    const isUltraTier =
      this.graphicsQuality === 'ultra' ||
      (this.graphicsQuality === 'auto' && this.governor.getProfile().tier >= 2);
    if (isUltraTier) {
      return { cascades: 3, shadowRes: 2048, maxFar: 350 };
    }
    return { cascades: 2, shadowRes: 1024, maxFar: 140 };
  }

  private initCsmForScene(): void {
    if (!this.csmEnabled) return;
    if (this.csm) {
      this.csmGeneration += 1;
      detachCsmFromMaterials(this.csm, this.csmGeneration);
      this.csm = null;
    }
    try {
      this.csmGeneration += 1;
      const cfg = this.getDesiredCsmConfig();
      const csm = new CSM({
        maxFar: cfg.maxFar,
        cascades: cfg.cascades,
        mode: 'custom',
        customSplitsCallback: (cascades, _near, _far, breaks) => {
          if (cascades === 3) {
            // Tight ~31m hero cascade around the McLaren (razor-sharp 2048x2048 car/curb/tree shadows),
            // ~119m mid street/canopy cascade, and 350m distant skyline/hill cascade
            breaks.push(0.09, 0.34, 1.0);
          } else if (cascades === 2) {
            breaks.push(0.16, 1.0);
          } else {
            breaks.push(1.0);
          }
        },
        parent: this.scene,
        shadowMapSize: cfg.shadowRes,
        shadowBias: -0.00028,
        lightMargin: 160,
        lightDirection: this.world.sunDirection.clone().negate(),
        lightIntensity: this.getCsmSunIntensity(this.timeOfDay),
        camera: this.camera,
      });
      // Disable CSM fade to avoid Three.js CSMShader Cascade-0 divide-by-zero margin bug around the car!
      csm.fade = false;
      const sunHex = this.getCsmSunHex(this.timeOfDay);
      for (const light of csm.lights) {
        light.color.setHex(sunHex);
        light.shadow.normalBias = 0.025;
      }
      csm.updateFrustums();
      this.csm = csm;
      this.lastCsmFov = this.camera.fov;
      // Drive shadow map rendering explicitly on stride frames (prevents wasted GPU shadow passes when strided!)
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.shadowMap.needsUpdate = true;
      this.world.setCsmActive(true);
      this.mclaren.setCsmActive(true);
      this.world.setOnChunkLoaded((chunk) => {
        this.registerMaterialsWithCsm(chunk);
        this.renderer.shadowMap.needsUpdate = true;
      });
      this.registerMaterialsWithCsm(this.world.group);
      this.registerMaterialsWithCsm(this.mclaren.root);
      this.csmMcLarenRegistered = this.mclaren.isLoaded();
      this.registerMaterialsWithCsm(this.trafficRenderer.group);
    } catch {
      this.csm = null;
      this.renderer.shadowMap.autoUpdate = true;
      this.world.setCsmActive(false);
      this.mclaren.setCsmActive(false);
      this.world.setOnChunkLoaded(null);
    }
  }

  /**
   * Registers PBR materials with active CSM instance while preserving all custom onBeforeCompile
   * hooks (terrain splatting, wind-sway foliage, atmospheric fog) and supporting clean runtime
   * cascade-count switches & track reloads without stale WebGLProgram uniform crashes.
   */
  private registerMaterialsWithCsm(root: THREE.Object3D): void {
    if (!this.csm) return;
    const csm = this.csm;
    const gen = this.csmGeneration;
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.material) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        patchMaterialForCsm(mat, csm, gen);
      }
    });
  }

  private initHdrComposer(width: number, height: number): void {
    if (this.isSoftwareGl) return;
    try {
      const pr = this.getTargetPixelRatio();
      this.renderer.setPixelRatio(pr);
      const maxSamples = Math.min(4, this.renderer.capabilities.maxSamples || 4);
      const rt = new THREE.WebGLRenderTarget(width, height, {
        type: THREE.HalfFloatType,
        samples: maxSamples,
      });
      const composer = new EffectComposer(this.renderer, rt);
      composer.setPixelRatio(pr);
      composer.setSize(width, height);
      composer.addPass(new RenderPass(this.scene, this.camera));

      // Half-res Selective HDR UnrealBloomPass (triggers cleanly on 4.0+ emissive taillights, headlights & sun glints)
      const bloomW = Math.max(160, Math.floor(width * 0.5));
      const bloomH = Math.max(120, Math.floor(height * 0.5));
      const bloomPass = new UnrealBloomPass(
        new THREE.Vector2(bloomW, bloomH),
        0.19,
        0.36,
        1.28
      );
      bloomPass.enabled = this.governor.shouldUseComposer(this.graphicsQuality);
      composer.addPass(bloomPass);
      composer.addPass(new OutputPass());

      // Strada Passo Sera display-referred film developing pass (cool shadow toe, restrained saturation, vignette, highlight shoulder)
      const gradePass = new ShaderPass(STRADA_FILM_SHADER);
      gradePass.uniforms.uDusk.value = this.timeOfDay === 'sunset' ? 1.0 : 0.0;
      gradePass.uniforms.uNight.value = this.timeOfDay === 'night' ? 1.0 : 0.0;
      gradePass.enabled = true;
      composer.addPass(gradePass);

      this.composer = composer;
      this.bloomPass = bloomPass;
      this.gradePass = gradePass;
      this.syncBloomHalfRes(width, height);
    } catch {
      this.composer = null;
      this.bloomPass = null;
      this.gradePass = null;
    }
  }

  private syncBloomHalfRes(width?: number, height?: number): void {
    if (!this.bloomPass) return;
    const w = width ?? Math.max(this.container.clientWidth, 320);
    const h = height ?? Math.max(this.container.clientHeight, 240);
    this.bloomPass.setSize(
      Math.max(160, Math.floor(w * 0.5)),
      Math.max(120, Math.floor(h * 0.5))
    );
  }

  public setGraphicsQuality(quality: GraphicsQuality): void {
    if (this.graphicsQuality === quality) return;
    this.graphicsQuality = quality;
    this.governor.resetEmergencyState();
    if (!this.isSoftwareGl) {
      const pr = this.getTargetPixelRatio();
      this.renderer.setPixelRatio(pr);
      if (this.composer) {
        this.composer.setPixelRatio(pr);
        this.syncBloomHalfRes();
      }
      if (this.bloomPass) {
        const useBloom = this.governor.shouldUseComposer(this.graphicsQuality);
        this.bloomPass.strength = quality === 'ultra' ? 0.19 : 0.14;
        this.bloomPass.enabled = useBloom;
      }
      if (this.gradePass) {
        this.gradePass.enabled = true;
      }
    }
    if (this.csmEnabled) {
      if (this.csm) {
        const desired = this.getDesiredCsmConfig();
        if (
          this.csm.cascades !== desired.cascades ||
          this.csm.shadowMapSize !== desired.shadowRes ||
          this.csm.maxFar !== desired.maxFar
        ) {
          this.initCsmForScene();
        }
      } else if (!this.isSoftwareGl) {
        const res = quality === 'high' ? 1024 : 2048;
        this.world.sunLight.shadow.mapSize.set(res, res);
        this.world.sunLight.shadow.map?.dispose();
        this.world.sunLight.shadow.map = null;
      }
    }
    this.emitHud();
  }

  public toggleGraphicsQuality(): GraphicsQuality {
    const idx = QUALITY_ORDER.indexOf(this.graphicsQuality);
    const next = QUALITY_ORDER[(idx + 1) % QUALITY_ORDER.length];
    this.setGraphicsQuality(next);
    if (this.phase === 'playing') {
      const label =
        next === 'ultra'
          ? 'GRAPHICS: ULTRA (4x MSAA)'
          : next === 'high'
            ? 'GRAPHICS: HIGH'
            : 'GRAPHICS: AUTO';
      this.triggerCallout(label, next === 'ultra' ? 'cyan' : next === 'high' ? 'emerald' : 'amber');
    }
    return next;
  }

  /**
   * Camera-Relative Floating Origin (f64 world -> f32 GPU within ±32m).
   * Eliminates kilometer-scale vertex jitter & z-fighting without moving world logic.
   */
  private updateFloatingOrigin(worldX: number, worldZ: number): void {
    const next = computeFloatingOriginCell(worldX, worldZ, 64);
    if (next.originX === this.originX && next.originZ === this.originZ) return;
    const dx = next.originX - this.originX;
    const dz = next.originZ - this.originZ;
    this.originX = next.originX;
    this.originZ = next.originZ;

    this.world.setOriginOffset(this.originX, this.originZ);
    this.trafficRenderer.group.position.set(-this.originX, 0, -this.originZ);
    this.driftEffects.setOriginOffset(this.originX, this.originZ);
    this.skyFireworks.setOriginOffset(this.originX, this.originZ);
    this.particleMesh.position.set(-this.originX, 0, -this.originZ);

    if (this.phase === 'inspect') {
      this.camera.position.x -= dx;
      this.camera.position.z -= dz;
      this.controls.target.x -= dx;
      this.controls.target.z -= dz;
      this.inspectDesiredPos.x -= dx;
      this.inspectDesiredPos.z -= dz;
      this.inspectDesiredTarget.x -= dx;
      this.inspectDesiredTarget.z -= dz;
      this.controls.update();
    }
  }

  private renderFrame(): void {
    // Update live Strada road mirror uniforms (world-space car pose for contact shadow AO & taillight streaks)
    const st = this.sim.state;
    const rmu = this.world.roadMirrorUniforms;
    rmu.uCarWorldPos.value.set(st.position.x, st.position.y, st.position.z);
    rmu.uCarWorldFwd.value.set(st.forward.x, st.forward.y, st.forward.z);
    rmu.uCarBrake.value =
      this.phase === 'inspect' && this.inspectState.brakeGlowTest
        ? 1.0
        : THREE.MathUtils.clamp(st.brakeLightIntensity, 0, 1);
    rmu.uCarHeadlights.value = this.mclaren.isHeadlightsOn() ? 1.0 : 0.0;

    if (this.roadMirror && this.frameCounter > 0) {
      const roadPlaneY = st.position.y - Math.max(0, st.altitudeAgl);
      const mirrorEnabled = this.camera.position.y > roadPlaneY + 0.18;
      // On real GPUs update planar road mirror every frame; on SoftwareGL pace every 2nd frame for snappy responsiveness
      const shouldUpdateMirror = !this.isSoftwareGl || this.frameCounter <= 2 || this.frameCounter % 2 === 1;
      if (shouldUpdateMirror) {
        this.roadMirror.render(
          this.renderer,
          this.scene,
          this.camera,
          roadPlaneY,
          this.world.roadMeshes,
          mirrorEnabled
        );
      }
    }

    // Explicit Ultra stays locked on HalfFloat 4x MSAA EffectComposer unless sustained <28 FPS for 3+ seconds
    const useComposer =
      this.composer !== null && this.governor.shouldUseComposer(this.graphicsQuality);
    if (useComposer && this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  public getTrackMode(): TrackMode {
    return this.trackMode;
  }

  public getMinimapPath(): Array<{ x: number; z: number }> {
    return this.track.getMinimapPoints(140);
  }

  public getTrackBounds(): { minX: number; maxX: number; minZ: number; maxZ: number } {
    return this.track.bounds;
  }

  private getBestLapStorageKey(): string {
    return `${STORAGE_BEST_LAP_PREFIX}${this.trackMode}_v1`;
  }

  private restoreBestLap(): void {
    try {
      const savedBest = localStorage.getItem(this.getBestLapStorageKey());
      if (savedBest) {
        const parsed = parseFloat(savedBest);
        if (Number.isFinite(parsed) && parsed > 5) {
          this.sim.state.bestLapSec = parsed;
        }
      }
    } catch {
      // Ignore storage restrictions
    }
    this.lastSavedBestLapSec = this.sim.state.bestLapSec;
  }

  private clearParticles(): void {
    for (let i = 0; i < this.particleCount; i++) {
      this.particles[i].active = false;
      this._pDummy.scale.setScalar(0.0001);
      this._pDummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, this._pDummy.matrix);
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    this.driftEffects.clear();
  }

  private getOrBuildEnvTexture(tod: TimeOfDay): THREE.Texture {
    const existing = this.envRenderTargets.get(tod);
    if (existing) return existing.texture;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    const envScene = createAtmosphereEnvScene(tod);
    const rt = pmrem.fromScene(envScene, 0.02);
    envScene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        m.geometry?.dispose();
        (m.material as THREE.Material)?.dispose();
      }
    });
    pmrem.dispose();
    this.envRenderTargets.set(tod, rt);
    return rt.texture;
  }

  public setTimeOfDay(tod: TimeOfDay): void {
    if (this.timeOfDay === tod) return;
    this.timeOfDay = tod;
    this.renderer.toneMappingExposure = this.getExposureForTod(tod);
    this.scene.environment = this.getOrBuildEnvTexture(tod);
    this.scene.environmentIntensity = this.getEnvIntensityForTod(tod);
    this.world.setTimeOfDay(tod);
    if (this.gradePass) {
      this.gradePass.uniforms.uDusk.value = tod === 'sunset' ? 1.0 : 0.0;
      this.gradePass.uniforms.uNight.value = tod === 'night' ? 1.0 : 0.0;
    }
    if (this.csm) {
      this.csm.lightDirection.copy(this.world.sunDirection).negate();
      const sunHex = this.getCsmSunHex(tod);
      const sunInt = this.getCsmSunIntensity(tod);
      for (const light of this.csm.lights) {
        light.color.setHex(sunHex);
        light.intensity = sunInt;
      }
      this.csm.update();
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.mclaren.setTimeOfDay(tod);
    this.trafficRenderer.setTimeOfDay(tod);
    this.driftEffects.setLighting(tod, this.world.sunDirection);
    this.skyFireworks.setEnabled(
      tod === 'night',
      this.sim.state.position.x,
      this.sim.state.position.z,
      this.sim.state.forward.x,
      this.sim.state.forward.z
    );
    this.emitHud();
  }

  public toggleHeadlights(): boolean {
    const on = this.mclaren.toggleHeadlights();
    if (this.phase === 'playing') {
      this.triggerCallout(on ? 'HEADLIGHTS · HIGH BEAM ON' : 'HEADLIGHTS · OFF', on ? 'cyan' : 'amber');
    } else {
      this.emitHud();
    }
    return on;
  }

  public startRivalDuel(): boolean {
    if (this.trackMode !== 'openworld' || this.phase !== 'playing') return false;
    const st = this.sim.state;
    if (!this.skillChain.startRivalDuel(st.position.x, st.position.z)) return false;
    this.triggerCallout(
      `STREET DUEL · SPRINT TO ${(this.skillChain.duel.targetName ?? 'CHECKPOINT').toUpperCase()}`,
      'cyan'
    );
    return true;
  }

  public cycleTimeOfDay(): TimeOfDay {
    const idx = TIME_ORDER.indexOf(this.timeOfDay);
    const next = TIME_ORDER[(idx + 1) % TIME_ORDER.length];
    this.setTimeOfDay(next);
    const labels: Record<TimeOfDay, string> = {
      morning: 'MORNING GOLDEN LIGHT',
      noon: 'CRISP MIDDAY NOON',
      sunset: 'GOLDEN HOUR SUNSET',
      night: 'MIDNIGHT NEON COAST',
    };
    if (this.phase === 'playing') {
      const tone =
        next === 'night'
          ? 'violet'
          : next === 'noon'
            ? 'cyan'
            : next === 'morning'
              ? 'emerald'
              : 'amber';
      this.triggerCallout(labels[next], tone);
    }
    return next;
  }

  public setPlayMode(mode: PlayMode): void {
    if (this.playMode === mode) return;
    this.playMode = mode;
    if (mode === 'story') {
      this.selectStoryChapter(this.storyChapterIndex);
    } else {
      if (this.phase === 'title' && this.trackMode !== 'openworld') {
        this.setTrackMode('openworld', false);
      } else {
        this.emitHud();
      }
    }
  }

  public selectStoryChapter(index: number): void {
    const clamped = Math.max(0, Math.min(STORY_CHAPTERS.length - 1, index));
    this.storyChapterIndex = clamped;
    this.playMode = 'story';
    const ch = STORY_CHAPTERS[clamped];
    this.setTimeOfDay(ch.timeOfDay);
    this.setTrafficMode(ch.trafficMode);
    if (this.trackMode !== ch.trackMode) {
      this.setTrackMode(ch.trackMode, false);
    }
    this.emitHud();
  }

  public launchStoryChapter(index = this.storyChapterIndex): void {
    const clamped = Math.max(0, Math.min(STORY_CHAPTERS.length - 1, index));
    this.storyChapterIndex = clamped;
    this.playMode = 'story';
    const ch = STORY_CHAPTERS[clamped];
    this.setTimeOfDay(ch.timeOfDay);
    this.setTrafficMode(ch.trafficMode);
    if (this.trackMode !== ch.trackMode) {
      this.setTrackMode(ch.trackMode, false);
    }
    this.startDriving(true);
  }

  /**
   * Switches between Coastal Circuit, Straight Highway, and Endless Drift Park cleanly at runtime.
   */
  public setTrackMode(mode: TrackMode, autoPlayIfDriving = true): void {
    if (mode === this.trackMode) return;
    this.trackMode = mode;
    this.keysPressed.clear();
    this.touchInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };

    this.scene.remove(this.world.group);
    this.world.dispose();
    this.scene.remove(this.trafficRenderer.group);
    this.trafficRenderer.dispose();
    this.clearParticles();

    this.track = new CoastalTrack(560, mode);
    this.sim = new VehicleSimulation(this.track, 3, this.trafficMode);
    this.sim.setControlSettings(this.controlSettings);
    this.restoreBestLap();

    this.world = buildCoastalWorld(
      this.scene,
      this.track,
      this.textures,
      this.isSoftwareGl,
      this.timeOfDay
    );
    this.roadMirror?.dispose();
    this.roadMirror = new StradaRoadMirrorPass(this.world.roadMirrorUniforms, this.isSoftwareGl);
    this.driftEffects.setLighting(this.timeOfDay, this.world.sunDirection);
    this.trafficRenderer = new TrafficRenderer(
      20,
      this.textures,
      this.isSoftwareGl,
      this.mclaren.getRivalTemplate()
    );
    this.trafficRenderer.setTimeOfDay(this.timeOfDay);
    this.scene.add(this.trafficRenderer.group);

    // Re-sync floating origin & CSM onto newly created world/traffic groups
    this.originX = Number.NaN;
    this.originZ = Number.NaN;
    this.updateFloatingOrigin(this.sim.state.position.x, this.sim.state.position.z);
    if (this.csmEnabled) {
      this.initCsmForScene();
    }

    packPoseIntoBuffer(this.sim.state, this.mainPrevPose, 0);
    packPoseIntoBuffer(this.sim.state, this.mainCurrPose, 0);
    this.mclaren.syncFromState(this.sim.state, 0.016, {
      doorsOpen: this.phase === 'inspect' && this.inspectState.doorsOpen,
      wingOverride: this.phase === 'inspect' && this.inspectState.wingDeployed,
      brakeGlowOverride: this.phase === 'inspect' && this.inspectState.brakeGlowTest,
      originX: this.originX,
      originZ: this.originZ,
    });
    this.mclaren.root.updateMatrixWorld(true);
    this._carWorldPos.set(
      this.sim.state.position.x,
      this.sim.state.position.y,
      this.sim.state.position.z
    );
    this._carPos.set(
      this.sim.state.position.x - this.originX,
      this.sim.state.position.y,
      this.sim.state.position.z - this.originZ
    );
    this.trafficRenderer.sync(this.sim.traffic, this._carWorldPos);
    this.snapCameraNextFrame = true;

    if (this.phase === 'title') {
      this.snapToHeroCamera();
    } else if (this.phase === 'inspect') {
      this.setInspectFocus(this.inspectState.focus, true);
    } else if (autoPlayIfDriving) {
      this.setBodyState('playing');
      this.mclaren.setCockpitGlassClear(this.cameraMode === 'cockpit');
      this.updateDrivingCamera(0.016, true);
    }

    this.world.update(this.elapsedSec, this.camera, this._carPos);
    if (this.csm) this.csm.update();
    if (!this.isSoftwareGl && typeof this.renderer.compileAsync === 'function') {
      void this.renderer.compileAsync(this.scene, this.camera).catch(() => {});
    }
    this.prevBiome = this.sim.state.biome;
    this.emitHud();
  }

  public setControlSettings(patch: Partial<VehicleControlSettings>): void {
    this.sim.setControlSettings(patch);
    this.controlSettings = this.sim.getControlSettings();
    saveControlSettings(this.controlSettings);
    this.emitHud();
  }

  public applyControlPreset(preset: ControlPresetId): void {
    const presetCfg = CONTROL_PRESETS[preset];
    if (!presetCfg) return;
    this.setControlSettings(presetCfg);
    const label = preset === 'smooth' ? 'SMOOTH' : preset === 'sharp' ? 'SHARP' : 'BALANCED';
    this.triggerCallout(`HANDLING · ${label}`, 'cyan');
  }

  /**
   * Instant biome fast-travel in Multi-Biome Open World Island (City / Jungle / Highlands / Coast).
   */
  public teleportToBiome(biome: OpenWorldBiome): void {
    this.audio.unlockFromGesture();
    if (this.trackMode !== 'openworld') {
      this.setTrackMode('openworld', true);
    }
    this.sim.teleportToBiome(biome);
    this.prevBiome = biome;
    this.driftEffects.clear();
    this.clearParticles();
    packPoseIntoBuffer(this.sim.state, this.mainPrevPose, 0);
    packPoseIntoBuffer(this.sim.state, this.mainCurrPose, 0);
    this.updateFloatingOrigin(this.sim.state.position.x, this.sim.state.position.z);
    this.mclaren.syncFromState(this.sim.state, 0.016, {
      doorsOpen: this.phase === 'inspect' && this.inspectState.doorsOpen,
      wingOverride: this.phase === 'inspect' && this.inspectState.wingDeployed,
      brakeGlowOverride: this.phase === 'inspect' && this.inspectState.brakeGlowTest,
      originX: this.originX,
      originZ: this.originZ,
    });
    this.mclaren.root.updateMatrixWorld(true);
    this._carWorldPos.set(
      this.sim.state.position.x,
      this.sim.state.position.y,
      this.sim.state.position.z
    );
    this._carPos.set(
      this.sim.state.position.x - this.originX,
      this.sim.state.position.y,
      this.sim.state.position.z - this.originZ
    );
    this.trafficRenderer.sync(this.sim.traffic, this._carWorldPos);
    this.snapCameraNextFrame = true;
    if (this.phase === 'playing') {
      this.updateDrivingCamera(0.016, true);
      const meta = getBiomeMeta(biome);
      this.triggerCallout(
        `${meta.name.toUpperCase()} · ${meta.subtitle.toUpperCase()}`,
        meta.tone
      );
    } else if (this.phase === 'title') {
      this.snapToHeroCamera();
    } else if (this.phase === 'inspect') {
      this.setInspectFocus(this.inspectState.focus, true);
    }
    this.world.update(this.elapsedSec, this.camera, this._carPos);
    if (this.csm) this.csm.update();
    this.emitHud();
  }

  public setTrafficMode(mode: TrafficMode): void {
    if (this.trafficMode === mode) return;
    this.trafficMode = mode;
    this.trafficEnabled = mode !== 'solo';
    this.sim.setTrafficMode(mode);
    this._carWorldPos.set(
      this.sim.state.position.x,
      this.sim.state.position.y,
      this.sim.state.position.z
    );
    this.trafficRenderer.sync(this.sim.traffic, this._carWorldPos);
    this.emitHud();
  }

  public setTrafficEnabled(enabled: boolean): void {
    this.setTrafficMode(enabled ? (this.trafficMode === 'solo' ? 'traffic' : this.trafficMode) : 'solo');
  }

  public cycleTrafficMode(): TrafficMode {
    const idx = TRAFFIC_ORDER.indexOf(this.trafficMode);
    const next = TRAFFIC_ORDER[(idx + 1) % TRAFFIC_ORDER.length];
    this.setTrafficMode(next);
    if (this.phase === 'playing') {
      const label =
        next === 'traffic'
          ? 'HIGHWAY TRAFFIC · SEMI-TRUCKS & CARS'
          : next === 'rivals'
            ? 'MCLAREN P1 GTR RIVALS'
            : 'SOLO · EMPTY ROAD';
      this.triggerCallout(label, next === 'solo' ? 'emerald' : 'cyan');
    }
    return next;
  }

  public toggleTraffic(): boolean {
    this.cycleTrafficMode();
    return this.trafficEnabled;
  }

  private setBodyState(phase: GamePhase): void {
    this.phase = phase;
    document.body.dataset.state = phase === 'inspect' ? 'title' : phase;
    document.body.dataset.mode = phase;
  }

  public enterInspectMode(): void {
    this.keysPressed.clear();
    this.setBodyState('inspect');
    this.sim.state.speedMs = 0;
    this.sim.state.speedKmh = 0;
    this.mclaren.setCockpitGlassClear(false);
    this.controls.enabled = true;
    this.setInspectFocus(this.inspectState.focus, true);
    this.emitHud();
  }

  public setInspectState(patch: Partial<InspectState>): void {
    const prevFocus = this.inspectState.focus;
    this.inspectState = { ...this.inspectState, ...patch };
    if (patch.paintFinish) {
      this.mclaren.setPaintFinish(patch.paintFinish);
    }
    if (patch.focus && patch.focus !== prevFocus) {
      this.setInspectFocus(patch.focus, false);
    }
    this.emitHud();
  }

  public setInspectFocus(focus: InspectFocus, immediate = false): void {
    this.inspectState.focus = focus;
    const preset = INSPECT_PRESETS[focus];
    const st = this.sim.state;

    // Transform preset offset & target from car local space into camera-relative GPU space
    this._carPos.set(
      st.position.x - this.originX,
      st.position.y,
      st.position.z - this.originZ
    );
    this._carLeft.set(st.left.x, st.left.y, st.left.z);
    this._carUp.set(st.up.x, st.up.y, st.up.z);
    this._carFwd.set(st.forward.x, st.forward.y, st.forward.z);

    this.inspectDesiredPos
      .copy(this._carPos)
      .addScaledVector(this._carLeft, preset.offset[0])
      .addScaledVector(this._carUp, preset.offset[1])
      .addScaledVector(this._carFwd, preset.offset[2]);

    this.inspectDesiredTarget
      .copy(this._carPos)
      .addScaledVector(this._carLeft, preset.target[0])
      .addScaledVector(this._carUp, preset.target[1])
      .addScaledVector(this._carFwd, preset.target[2]);

    if (immediate || this.isSoftwareGl) {
      this.camera.position.copy(this.inspectDesiredPos);
      this.controls.target.copy(this.inspectDesiredTarget);
      this.controls.update();
      this.inspectTweenActive = false;
    } else {
      this.inspectTweenActive = true;
    }
  }

  public startDriving(freshRace = false): void {
    // Blur any focused DOM button so Space/Enter go cleanly to gameplay
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    this.keysPressed.clear();
    this.inspectState.doorsOpen = false;
    this.inspectState.wingDeployed = false;
    this.inspectState.brakeGlowTest = false;
    this.controls.enabled = false;
    this.inspectTweenActive = false;

    if (freshRace || this.sim.state.finished) {
      this.sim.resetToStart(3);
      if (this.trackMode === 'openworld') {
        this.sim.teleportToBiome(this.prevBiome);
      }
      packPoseIntoBuffer(this.sim.state, this.mainPrevPose, 0);
      packPoseIntoBuffer(this.sim.state, this.mainCurrPose, 0);
      this.updateFloatingOrigin(this.sim.state.position.x, this.sim.state.position.z);
      this.driftEffects.clear();
      this.prevOvertakes = 0;
      this.prevBestLap = this.sim.state.bestLapSec;
      this.highestMachMilestone = 0;
      this.nextDriftMilestone = 1000;
      this.calloutText = null;
      this.calloutTimer = 0;
      this.storyMidLinePlayed = false;
      this.storyChapterCompletedThisRun = false;
      this.storyMaxMachThisRun = 0;
      if (this.playMode === 'story') {
        const ch = STORY_CHAPTERS[this.storyChapterIndex];
        this.triggerRadio(ch.speaker, ch.introLine, 6.5);
      } else {
        this.radioSpeaker = null;
        this.radioLine = null;
        this.radioTimer = 0;
      }
    }

    this.setBodyState('playing');
    this.mclaren.setCockpitGlassClear(this.cameraMode === 'cockpit');
    this.snapCameraNextFrame = true;
    this.audio.ensureStarted();
    this.emitHud();
  }

  public pauseGame(): void {
    if (this.phase !== 'playing') return;
    this.keysPressed.clear();
    this.setBodyState('paused');
    this.emitHud();
  }

  public resumeGame(): void {
    if (this.phase !== 'paused') return;
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    this.keysPressed.clear();
    this.setBodyState('playing');
    this.audio.ensureStarted();
    this.emitHud();
  }

  public cycleCameraMode(): DriveCameraMode {
    const order: DriveCameraMode[] = ['chase', 'cockpit', 'hood'];
    const idx = order.indexOf(this.cameraMode);
    this.cameraMode = order[(idx + 1) % order.length];
    this.mclaren.setCockpitGlassClear(this.cameraMode === 'cockpit');
    this.snapCameraNextFrame = true;
    this.emitHud();
    return this.cameraMode;
  }

  public setCameraMode(mode: DriveCameraMode): void {
    this.cameraMode = mode;
    this.mclaren.setCockpitGlassClear(mode === 'cockpit');
    this.snapCameraNextFrame = true;
    this.emitHud();
  }

  /**
   * Reliable car recovery reset that works seamlessly regardless of which camera mode
   * (Chase, Cockpit, Hood, or Inspect) was active before pressing Reset.
   */
  public resetCar(fullRestart = false): void {
    this.keysPressed.clear();
    this.touchInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };
    if (fullRestart) {
      this.sim.resetToStart(3);
    } else {
      this.sim.resetOnTrack();
    }
    packPoseIntoBuffer(this.sim.state, this.mainPrevPose, 0);
    packPoseIntoBuffer(this.sim.state, this.mainCurrPose, 0);
    this.updateFloatingOrigin(this.sim.state.position.x, this.sim.state.position.z);
    this.driftEffects.clear();

    // Immediately sync McLaren transforms & snap active camera rig so there are zero stale offsets
    this.mclaren.syncFromState(this.sim.state, 0.016, {
      doorsOpen: this.phase === 'inspect' && this.inspectState.doorsOpen,
      wingOverride: this.phase === 'inspect' && this.inspectState.wingDeployed,
      brakeGlowOverride: this.phase === 'inspect' && this.inspectState.brakeGlowTest,
      originX: this.originX,
      originZ: this.originZ,
    });
    this.mclaren.root.updateMatrixWorld(true);
    this.snapCameraNextFrame = true;

    if (this.phase === 'inspect') {
      this.setInspectFocus(this.inspectState.focus, true);
    } else {
      this.updateDrivingCamera(0.016, true);
    }
    this.emitHud();
  }

  public toggleAudio(): boolean {
    const on = this.audio.toggle();
    this.emitHud();
    return on;
  }

  public setTouchInput(patch: Partial<ControlInput>): void {
    this.touchInput = { ...this.touchInput, ...patch };
    if (patch.throttle && patch.throttle > 0) {
      this.audio.ensureStarted();
    }
  }

  public setPaintFinish(finish: PaintFinish): void {
    this.setInspectState({ paintFinish: finish });
  }

  private getCombinedInput(): ControlInput {
    const k = this.keysPressed;
    const kbThrottle = k.has('KeyW') || k.has('ArrowUp') ? 1 : 0;
    const kbBrake = k.has('KeyS') || k.has('ArrowDown') ? 1 : 0;
    const kbLeft = k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0;
    const kbRight = k.has('KeyD') || k.has('ArrowRight') ? 1 : 0;
    const kbHandbrake = k.has('Space');
    const kbBoost = k.has('ShiftLeft') || k.has('ShiftRight') || k.has('KeyF');

    return {
      throttle: Math.max(kbThrottle, this.touchInput.throttle),
      brake: Math.max(kbBrake, this.touchInput.brake),
      steer: Math.max(-1, Math.min(1, kbLeft - kbRight + this.touchInput.steer)),
      handbrake: kbHandbrake || this.touchInput.handbrake,
      boost: kbBoost || Boolean(this.touchInput.boost),
    };
  }

  private snapToHeroCamera(): void {
    const st = this.sim.state;
    this._carPos.set(
      st.position.x - this.originX,
      st.position.y,
      st.position.z - this.originZ
    );
    const r = 5.4;
    this.camera.position.set(
      this._carPos.x + Math.sin(this.titleOrbitAngle) * r,
      this._carPos.y + 1.55,
      this._carPos.z + Math.cos(this.titleOrbitAngle) * r
    );
    this.camera.lookAt(this._carPos.x, this._carPos.y + 0.65, this._carPos.z + 0.2);
  }

  private updateDrivingCamera(dt: number, forceSnap = false): void {
    const st = this.sim.state;
    const snap = forceSnap || this.snapCameraNextFrame;
    this.snapCameraNextFrame = false;

    this._carPos.set(
      st.position.x - this.originX,
      st.position.y,
      st.position.z - this.originZ
    );
    this._carFwd.set(st.forward.x, st.forward.y, st.forward.z);
    this._carUp.set(st.up.x, st.up.y, st.up.z);
    this._carLeft.set(st.left.x, st.left.y, st.left.z);

    // Decaying trauma^2 camera shake + subtle high-frequency road-vibration micro-shake above 180 km/h
    const trauma2 = st.cameraTrauma * st.cameraTrauma;
    const machRatio = Math.log1p(Math.max(0, st.mach)) / Math.log1p(100);
    const hyperBuffet =
      THREE.MathUtils.clamp((st.speedKmh - 820) / 1400, 0, 1) * (0.022 + machRatio * 0.032);
    const roadMicro = computeRoadMicroShake(
      st.speedKmh,
      st.isAirborne,
      st.surfaceType !== 'asphalt',
      this.elapsedSec
    );
    const shakeX =
      trauma2 * Math.sin(this.elapsedSec * 52) * 0.22 +
      hyperBuffet * Math.sin(this.elapsedSec * 41) +
      roadMicro.x;
    const shakeY =
      trauma2 * Math.cos(this.elapsedSec * 61) * 0.16 +
      hyperBuffet * Math.cos(this.elapsedSec * 49) +
      roadMicro.y;

    const lowSpeedRatio = THREE.MathUtils.clamp(st.speedKmh / 340, 0, 1);
    const hyperRatio = THREE.MathUtils.clamp((st.speedKmh - 340) / 920, 0, 1);

    // Longitudinal throttle/brake inertia offset for visceral acceleration pull-back & brake dive-in
    const safeDt = Math.max(dt, 0.008);
    const longAccelG = snap
      ? 0
      : THREE.MathUtils.clamp((st.speedMs - this.prevCamSpeedMs) / (safeDt * 9.81), -2.6, 2.6);
    this.prevCamSpeedMs = st.speedMs;
    this.camLongInertiaM = snap
      ? 0
      : stepCameraLongitudinalInertia(
          this.camLongInertiaM,
          longAccelG,
          st.boostActive,
          st.brakeLightIntensity > 0.55,
          dt
        );

    if (this.cameraMode === 'cockpit') {
      // Authentic driver's-eye cockpit view looking through windshield over GTR steering wheel
      this.mclaren.root.updateMatrixWorld(true);
      this.mclaren.cockpitAnchor.getWorldPosition(this._v1);
      this.camera.position.copy(this._v1);
      this.camera.position.addScaledVector(this._carLeft, shakeX * 0.28);
      this.camera.position.addScaledVector(this._carUp, shakeY * 0.28);

      this._v2
        .copy(this._v1)
        .addScaledVector(this._carFwd, 26)
        .addScaledVector(this._carUp, -1.35)
        .addScaledVector(this._carLeft, st.steerAngle * 2.8);

      this.camera.up.copy(this._carUp);
      this.camera.lookAt(this._v2);

      const targetFov = computeSpeedFov(st.speedKmh, st.mach, st.boostActive) + 6;
      this.camera.fov += (targetFov - this.camera.fov) * (snap ? 1 : 1 - Math.exp(-8 * dt));
      this.camera.updateProjectionMatrix();
      return;
    }

    if (this.cameraMode === 'hood') {
      // Low carbon-hood speed view just above wet asphalt
      this._v1
        .copy(this._carPos)
        .addScaledVector(this._carFwd, 0.95)
        .addScaledVector(this._carUp, 1.06 + st.bodyHeave)
        .addScaledVector(this._carLeft, shakeX * 0.42);

      this._v2
        .copy(this._carPos)
        .addScaledVector(this._carFwd, 28)
        .addScaledVector(this._carUp, 0.65);

      this.camera.position.copy(this._v1);
      this.camera.up.copy(this._carUp);
      this.camera.lookAt(this._v2);

      const targetFov = computeSpeedFov(st.speedKmh, st.mach, st.boostActive) + 3;
      this.camera.fov += (targetFov - this.camera.fov) * (snap ? 1 : 1 - Math.exp(-8 * dt));
      this.camera.updateProjectionMatrix();
      return;
    }

    // Forza-Style Spring-Damped Chase Yaw + 8°-14° Drift Velocity Swing so slides frame heroically!
    const driftSwingRad = computeChaseDriftSwingRad(st.driftAngle, st.speedKmh);
    const targetChaseYaw = st.headingYaw + driftSwingRad;
    if (snap) {
      this.chaseYaw = targetChaseYaw;
    } else {
      this.chaseYaw = stepChaseYaw(this.chaseYaw, targetChaseYaw, dt, 7.2);
    }
    const chasePitchY = THREE.MathUtils.clamp(st.forward.y, -0.35, 0.38);
    const cosPitch = Math.sqrt(Math.max(0.1, 1 - chasePitchY * chasePitchY));
    const chaseFwdX = Math.sin(this.chaseYaw) * cosPitch;
    const chaseFwdZ = Math.cos(this.chaseYaw) * cosPitch;
    const chaseLeftX = Math.cos(this.chaseYaw);
    const chaseLeftZ = -Math.sin(this.chaseYaw);

    const airPullback = st.isAirborne ? Math.min(1.65, st.altitudeAgl * 0.22) : 0;
    const airLift = st.isAirborne ? -Math.min(0.42, st.altitudeAgl * 0.065) : 0;
    this.exhaustKickM *= Math.exp(-18.0 * dt);
    const chaseDist =
      5.24 +
      lowSpeedRatio * 0.72 +
      hyperRatio * 0.55 +
      machRatio * 0.7 +
      airPullback +
      this.camLongInertiaM +
      this.exhaustKickM;
    const chaseHeight = 1.82 + lowSpeedRatio * 0.14 + hyperRatio * 0.08 + airLift - st.bodyHeave * 0.35;
    const driftLateral = -st.driftAngle * 2.15;

    // Desired camera offset relative to car position using spring-damped chase heading
    this._v1.set(
      -chaseFwdX * chaseDist + chaseLeftX * driftLateral,
      -chasePitchY * chaseDist + chaseHeight,
      -chaseFwdZ * chaseDist + chaseLeftZ * driftLateral
    );

    // Desired look target lifted gently toward the mountain horizon vista (Strada Rule-of-Thirds composition)
    const lookAhead = 11.4 + hyperRatio * 4.5 + machRatio * 6.0;
    this._v2.set(
      chaseFwdX * lookAhead,
      chasePitchY * lookAhead + 1.18 + (st.isAirborne ? 0.28 : 0),
      chaseFwdZ * lookAhead
    );

    if (snap) {
      this.chaseCurrentPos.copy(this._v1);
      this.chaseCurrentLook.copy(this._v2);
    } else {
      const posAlpha = 1 - Math.exp(-(st.isAirborne ? 7.2 : 11.5) * dt);
      const lookAlpha = 1 - Math.exp(-15.0 * dt);
      this.chaseCurrentPos.lerp(this._v1, posAlpha);
      this.chaseCurrentLook.lerp(this._v2, lookAlpha);
    }

    // Subtle camera roll matching road banking (55%) so banked turns feel visceral yet readable
    this._v3.set(0, 1, 0).lerp(this._carUp, 0.55).normalize();
    this.camera.up.copy(this._v3);

    this.camera.position
      .copy(this._carPos)
      .add(this.chaseCurrentPos)
      .addScaledVector(this._carLeft, shakeX);
    this.camera.position.y += shakeY;

    this._v3.copy(this._carPos).add(this.chaseCurrentLook);
    this.camera.lookAt(this._v3);

    // Strada muscular telephoto chase FOV (~50.5° at rest, smoothly widening with speed & boost)
    const rawSpeedFov = computeSpeedFov(st.speedKmh, st.mach, st.boostActive);
    const targetFov = 50.5 + (rawSpeedFov - 58) * 0.88;
    this.camera.fov += (targetFov - this.camera.fov) * (snap ? 1 : 1 - Math.exp(-7.5 * dt));
    this.camera.updateProjectionMatrix();
  }

  private spawnParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    size: number,
    maxLife: number,
    isSpark: boolean
  ): void {
    const p = this.particles[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % this.particleCount;
    p.active = true;
    p.life = 0;
    p.maxLife = maxLife;
    p.pos.set(x, y, z);
    p.vel.set(vx, vy, vz);
    p.size = size;
    p.isSpark = isSpark;
  }

  private updateParticles(dt: number): void {
    const st = this.sim.state;

    // Emit bright orange-gold metallic scrape sparks on barrier graze or traffic collision
    if (
      this.phase === 'playing' &&
      (st.scrapeIntensity > 0.12 || st.lastEvent === 'barrier' || st.lastEvent === 'traffic')
    ) {
      const burst = st.lastEvent === 'traffic' ? 14 : st.lastEvent === 'barrier' ? 8 : 5;
      const side = st.lateral >= 0 ? -0.95 : 0.95;
      for (let i = 0; i < burst; i++) {
        this.spawnParticle(
          st.position.x + st.left.x * side,
          st.position.y + 0.45,
          st.position.z + st.left.z * side,
          (Math.random() - 0.5) * 9 - st.forward.x * 6,
          2.0 + Math.random() * 4.5,
          (Math.random() - 0.5) * 9 - st.forward.z * 6,
          0.22,
          0.32,
          true
        );
      }
    }

    let anyUpdated = false;
    for (let i = 0; i < this.particleCount; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      anyUpdated = true;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this._pDummy.scale.setScalar(0.0001);
        this._pDummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, this._pDummy.matrix);
        continue;
      }

      const t = p.life / p.maxLife;
      p.pos.addScaledVector(p.vel, dt);
      if (p.isSpark) {
        p.vel.y -= 14 * dt;
        this._pDummy.scale.set(p.size * 0.5, p.size * 0.5, p.size * 2.2);
        this._pColor.setRGB(1.0, 0.72 - t * 0.45, 0.2);
      } else {
        p.vel.multiplyScalar(0.94);
        const s = p.size * (0.7 + t * 2.1) * (1 - t * 0.45);
        this._pDummy.scale.setScalar(s);
        this._pColor.setRGB(0.82 - t * 0.3, 0.85 - t * 0.3, 0.92 - t * 0.25);
      }
      this._pDummy.position.copy(p.pos);
      this._pDummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, this._pDummy.matrix);
      this.particleMesh.setColorAt(i, this._pColor);
    }

    this.particleMesh.visible = anyUpdated;
    if (anyUpdated) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
      if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    }
  }

  /**
   * Renders lightweight radial peripheral motion-blur & hypersonic Mach-100 warp streaks
   * without any WebGL postprocessing flicker or CSS backdrop-filter stalls.
   */
  private drawSpeedMotionBlur(speedKmh: number, collisionFlash: number, mach: number): void {
    const ctx = this.speedCtx;
    if (!ctx) return;
    const w = this.speedCanvas.width;
    const h = this.speedCanvas.height;

    const baseIntensity = this.phase === 'playing' ? THREE.MathUtils.clamp((speedKmh - 140) / 360, 0, 1) : 0;
    const hyperBoost = this.phase === 'playing' ? THREE.MathUtils.clamp((speedKmh - 500) / 760, 0, 1) : 0;
    const machRatio = this.phase === 'playing' ? Math.log1p(Math.max(0, mach)) / Math.log1p(100) : 0;
    const intensity = Math.min(1.85, baseIntensity * 0.78 + hyperBoost * 0.52 + machRatio * 0.7);
    const hasEffect = intensity > 0.02 || collisionFlash > 0.03;

    // Skip touching the full-screen 2D canvas completely when idle (prevents browser GPU re-compositing stall!)
    if (!hasEffect) {
      if (this.speedCanvasHasContent) {
        ctx.clearRect(0, 0, w, h);
        this.speedCanvasHasContent = false;
      }
      return;
    }

    ctx.clearRect(0, 0, w, h);
    this.speedCanvasHasContent = true;

    if (intensity > 0.02) {
      const cx = w * 0.5;
      const cy = h * 0.48;
      const maxR = Math.hypot(cx, cy);
      const streakCount = mach >= 1.0 ? 48 : hyperBoost > 0.2 ? 36 : 24;
      ctx.save();
      ctx.lineCap = 'round';
      for (let i = 0; i < streakCount; i++) {
        const angle = (i / streakCount) * Math.PI * 2 + Math.sin(this.elapsedSec * 7 + i * 3.1) * 0.04;
        const phase = (this.elapsedSec * (5.5 + intensity * 10.5) + i * 0.37) % 1;
        const r0 = maxR * (0.44 - hyperBoost * 0.07 - machRatio * 0.07 + phase * 0.25);
        const r1 = r0 + maxR * (0.14 + intensity * 0.18);
        const alpha = Math.min(0.55, intensity * (0.11 + (1 - phase) * 0.2));
        const mod = i % 4;
        if (mach >= 1.0 && mod === 3) {
          ctx.strokeStyle = `rgba(182, 138, 255, ${(alpha * 1.1).toFixed(3)})`;
        } else if ((hyperBoost > 0.35 || mach >= 1.0) && mod === 2) {
          ctx.strokeStyle = `rgba(224, 248, 255, ${(alpha * 1.2).toFixed(3)})`;
        } else if (mod === 0) {
          ctx.strokeStyle = `rgba(255, 168, 92, ${alpha.toFixed(3)})`;
        } else {
          ctx.strokeStyle = `rgba(56, 226, 255, ${(alpha * 0.95).toFixed(3)})`;
        }
        ctx.lineWidth = 1.2 + intensity * 1.75;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(angle) * r0, cy + Math.sin(angle) * r0);
        ctx.lineTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
        ctx.stroke();
      }

      // Subtle hypersonic Mach-cone plasma rim vignette above Mach 1
      if (mach >= 1.0) {
        const rimAlpha = Math.min(0.24, 0.06 + machRatio * 0.18);
        const rim = ctx.createRadialGradient(cx, cy, maxR * 0.42, cx, cy, maxR * 0.96);
        rim.addColorStop(0, 'rgba(34, 232, 255, 0)');
        rim.addColorStop(0.78, `rgba(34, 232, 255, ${(rimAlpha * 0.45).toFixed(3)})`);
        rim.addColorStop(1, `rgba(148, 112, 255, ${rimAlpha.toFixed(3)})`);
        ctx.fillStyle = rim;
        ctx.fillRect(0, 0, w, h);
      }
      ctx.restore();
    }

    // Subtle red peripheral vignette on collision impact
    if (collisionFlash > 0.03) {
      const grad = ctx.createRadialGradient(w * 0.5, h * 0.5, w * 0.26, w * 0.5, h * 0.5, w * 0.62);
      grad.addColorStop(0, 'rgba(239, 68, 68, 0)');
      grad.addColorStop(1, `rgba(239, 68, 68, ${(collisionFlash * 0.38).toFixed(3)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }
  }

  private tick = (): void => {
    if (this.disposed) return;

    const nowMs = performance.now();
    const rawFrameMs = nowMs - this.lastFrameMs;
    const rawDt = rawFrameMs / 1000;
    this.lastFrameMs = nowMs;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
    this.frameCounter++;

    // Adaptive Frame-Pacing & Quality Governor
    // (In explicit Ultra, only emergency-downgrades if <28 FPS sustained for 3+ seconds; in Auto, adapts freely)
    if (this.governor.recordFrame(rawFrameMs, this.graphicsQuality)) {
      const pr = this.getTargetPixelRatio();
      this.renderer.setPixelRatio(pr);
      if (this.composer) {
        this.composer.setPixelRatio(pr);
        this.syncBloomHalfRes();
      }
      if (this.bloomPass) {
        this.bloomPass.enabled = this.governor.shouldUseComposer(this.graphicsQuality);
      }
    }

    const activeDriving = this.phase === 'playing';
    if (this.phase !== 'paused') {
      this.elapsedSec += dt;
      const input = activeDriving
        ? this.getCombinedInput()
        : { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };

      const prevFinished = this.sim.state.finished;

      // Single authoritative 120 Hz fixed-timestep physics accumulator (preserves highest-priority substep events!)
      const FIXED_DT = 1 / 120;
      const EVENT_PRIORITY: Record<typeof this.sim.state.lastEvent, number> = {
        none: 0,
        overtake: 1,
        splash: 2,
        landing: 2,
        barrier: 3,
        traffic: 4,
        water_rescue: 5,
        lap: 5,
        finish: 6,
      };
      this.physicsAccumSec += dt;
      let stepsRun = 0;
      let frameEvent: typeof this.sim.state.lastEvent = 'none';
      while (this.physicsAccumSec >= FIXED_DT && stepsRun < 6) {
        if (stepsRun === 0) {
          packPoseIntoBuffer(this.sim.state, this.mainPrevPose, 0);
        }
        this.sim.step(FIXED_DT, input, activeDriving);
        if (EVENT_PRIORITY[this.sim.state.lastEvent] > EVENT_PRIORITY[frameEvent]) {
          frameEvent = this.sim.state.lastEvent;
        }
        this.physicsAccumSec -= FIXED_DT;
        stepsRun++;
      }
      if (stepsRun === 0) {
        this.sim.step(dt, input, activeDriving);
        frameEvent = this.sim.state.lastEvent;
        packPoseIntoBuffer(this.sim.state, this.mainPrevPose, 0);
      }
      this.sim.state.lastEvent = frameEvent;
      packPoseIntoBuffer(this.sim.state, this.mainCurrPose, 0);

      // Smooth sub-frame Float64 pose interpolation
      const alpha = Math.max(0, Math.min(1, this.physicsAccumSec / FIXED_DT));
      interpolatePoseBuffers(this.mainPrevPose, this.mainCurrPose, alpha, this.interpPose);

      // Keep world-space active particles, smoke plumes & skidmarks seamless across infinite wraps
      const wrap = this.sim.consumeWorldWrap();
      if (wrap.dx !== 0 || wrap.dz !== 0) {
        for (let i = 0; i < this.particleCount; i++) {
          if (this.particles[i].active) {
            this.particles[i].pos.x += wrap.dx;
            this.particles[i].pos.z += wrap.dz;
          }
        }
        this.driftEffects.shiftWorld(wrap.dx, wrap.dz);
      }

      // Update camera-relative f32-safe floating origin (quantized 64m cells)
      this.updateFloatingOrigin(this.sim.state.position.x, this.sim.state.position.z);

      // Persist per-route best lap ONLY when changed (eliminates 60Hz synchronous localStorage stalls!)
      if (this.sim.state.bestLapSec !== null && this.sim.state.bestLapSec !== this.lastSavedBestLapSec) {
        this.lastSavedBestLapSec = this.sim.state.bestLapSec;
        try {
          localStorage.setItem(
            this.getBestLapStorageKey(),
            this.sim.state.bestLapSec.toFixed(3)
          );
        } catch {
          // Ignore storage error
        }
      }
      const newlyFinishedLaps = !prevFinished && this.sim.state.finished;

      // Auto-headlight Jungle canopy shade detection + McLaren 3D Rig sync
      this.mclaren.setJungleShade(this.trackMode === 'openworld' && this.sim.state.biome === 'jungle');
      this.mclaren.syncFromState(this.sim.state, dt, {
        doorsOpen: this.phase === 'inspect' && this.inspectState.doorsOpen,
        wingOverride: this.phase === 'inspect' && this.inspectState.wingDeployed,
        brakeGlowOverride: this.phase === 'inspect' && this.inspectState.brakeGlowTest,
        originX: this.originX,
        originZ: this.originZ,
        throttle: input.throttle,
      });

      // Trigger Supra-style exhaust cannon WebAudio bang & 1-frame chase-camera micro-kick on every pop!
      if (activeDriving && this.mclaren.lastExhaustPopIntensity > 0) {
        this.audio.playExhaustCannonBang(this.mclaren.lastExhaustPopIntensity);
        this.exhaustKickM = Math.max(this.exhaustKickM, 0.14 * this.mclaren.lastExhaustPopIntensity);
      }

      // Sync traffic meshes onto banked road slopes (world-space distance culling)
      this._carWorldPos.set(
        this.sim.state.position.x,
        this.sim.state.position.y,
        this.sim.state.position.z
      );
      this._carPos.set(
        this.sim.state.position.x - this.originX,
        this.sim.state.position.y,
        this.sim.state.position.z - this.originZ
      );
      this.trafficRenderer.sync(this.sim.traffic, this._carWorldPos);

      // Track live non-blocking AAA race callouts & Story Campaign radio progression
      if (this.calloutTimer > 0) {
        this.calloutTimer = Math.max(0, this.calloutTimer - dt);
        if (this.calloutTimer === 0) {
          this.calloutText = null;
        }
      }
      if (this.radioTimer > 0) {
        this.radioTimer = Math.max(0, this.radioTimer - dt);
        if (this.radioTimer === 0) {
          this.radioSpeaker = null;
          this.radioLine = null;
        }
      }
      if (activeDriving) {
        const stNow = this.sim.state;
        if (stNow.mach > this.storyMaxMachThisRun) {
          this.storyMaxMachThisRun = stNow.mach;
        }
        if (stNow.overtakes > this.prevOvertakes) {
          this.prevOvertakes = stNow.overtakes;
          this.triggerCallout(`CLEAN OVERTAKE · #${stNow.overtakes}`, 'emerald');
        }
        if (stNow.bestLapSec !== null && (this.prevBestLap === null || stNow.bestLapSec < this.prevBestLap)) {
          if (this.prevBestLap !== null) {
            this.triggerCallout('NEW BEST LAP', 'cyan');
          }
          this.prevBestLap = stNow.bestLapSec;
        }
        for (const m of [100, 50, 10, 1]) {
          if (stNow.mach >= m && this.highestMachMilestone < m) {
            this.highestMachMilestone = m;
            this.triggerCallout(
              m === 1 ? 'MACH 1.0 · SONIC BOOM' : `MACH ${m} ACHIEVED`,
              m >= 10 ? 'violet' : 'cyan'
            );
            break;
          }
        }
        if (stNow.driftScore >= this.nextDriftMilestone) {
          this.triggerCallout(`DRIFT MASTER · ${this.nextDriftMilestone.toLocaleString()} PTS`, 'amber');
          this.nextDriftMilestone += 1000;
        }
        if (this.trackMode === 'openworld' && stNow.biome !== this.prevBiome) {
          this.prevBiome = stNow.biome;
          const meta = getBiomeMeta(stNow.biome);
          this.triggerCallout(
            `ENTERING ${meta.name.toUpperCase()}`,
            meta.tone
          );
        }
        if (stNow.lastEvent === 'landing' && stNow.lastAirTimeSec >= 0.22) {
          this.driftEffects.emitLandingDust(stNow, Math.min(1.5, stNow.lastAirTimeSec));
          if (stNow.lastAirTimeSec >= 0.55) {
            this.skillChain.recordAirLanding(
              stNow.lastAirTimeSec,
              stNow.lastJumpDistanceM,
              this.airborneDangerSignId ?? undefined
            );
          }
          this.airborneDangerSignId = null;
          if (stNow.lastAirTimeSec >= 0.35) {
            const distM = Math.round(stNow.lastJumpDistanceM);
            this.triggerCallout(
              `AIRTIME ${stNow.lastAirTimeSec.toFixed(1)}s · ${distM}m JUMP`,
              distM >= 45 ? 'violet' : 'amber'
            );
            for (let i = 0; i < 14; i++) {
              const spread = (Math.random() - 0.5) * 4.2;
              this.spawnParticle(
                stNow.position.x + (Math.random() - 0.5) * 1.4,
                stNow.position.y + 0.14,
                stNow.position.z + (Math.random() - 0.5) * 1.8,
                stNow.velX * 0.22 + spread - stNow.forward.x * 4.0,
                1.6 + Math.random() * 2.8,
                stNow.velZ * 0.22 + (Math.random() - 0.5) * 4.2 - stNow.forward.z * 4.0,
                0.14 + Math.random() * 0.1,
                0.28 + Math.random() * 0.22,
                true
              );
            }
          }
        }
        if (stNow.lastEvent === 'water_rescue') {
          this.triggerCallout('DEEP WATER RESCUE · BACK ON ROAD', 'cyan');
        }
        if ((stNow.lastEvent === 'barrier' || stNow.lastEvent === 'traffic') && stNow.collisionFlash > 0.42) {
          this.skillChain.shatterOnCrash();
        }

        // Detect Danger-Sign ramp launches
        if (!this.wasAirbornePrev && stNow.isAirborne && this.trackMode === 'openworld') {
          const ramp = isOnDangerSignRamp(stNow.position.x, stNow.position.z);
          this.airborneDangerSignId = ramp ? ramp.id : null;
        }
        this.wasAirbornePrev = stNow.isAirborne;

        // Near-Miss detection (>140 km/h within 4.6m of traffic) & Nearest Rival distance for [E] Street Duel
        for (const [vid, cd] of this.nearMissCooldowns.entries()) {
          const nextCd = cd - dt;
          if (nextCd <= 0) this.nearMissCooldowns.delete(vid);
          else this.nearMissCooldowns.set(vid, nextCd);
        }
        let nearestRivalDistM = 9999;
        for (let tIdx = 0; tIdx < this.sim.traffic.length; tIdx++) {
          const tv = this.sim.traffic[tIdx];
          const d = Math.hypot(tv.x - stNow.position.x, tv.z - stNow.position.z);
          if (d < nearestRivalDistM) nearestRivalDistM = d;
          if (stNow.speedKmh >= 140 && d > 2.2 && d < 4.6 && !this.nearMissCooldowns.has(tIdx)) {
            this.nearMissCooldowns.set(tIdx, 3.5);
            this.skillChain.recordNearMiss(stNow.speedKmh);
          }
        }

        // Step Horizon Live Skill Chain, Speed Trap 1-3 Star checks & Rival Street Duel countdown
        this.skillChain.step({
          dt,
          activeDriving,
          speedKmh: stNow.speedKmh,
          isDrifting: stNow.isDrifting,
          driftAngleDeg: Math.abs(THREE.MathUtils.radToDeg(stNow.driftAngle)),
          handbrake: input.handbrake,
          isAirborne: stNow.isAirborne,
          carX: stNow.position.x,
          carZ: stNow.position.z,
          isOpenWorld: this.trackMode === 'openworld',
          nearestRivalDistM,
        });

        // Update Rival Street Duel glowing sky-beam checkpoint beacon
        if (this.skillChain.duel.active) {
          const by = getOpenWorldTerrainHeight(
            this.skillChain.duel.targetX,
            this.skillChain.duel.targetZ
          );
          this.duelBeaconMesh.visible = true;
          this.duelBeaconMesh.position.set(
            this.skillChain.duel.targetX - this.originX,
            by,
            this.skillChain.duel.targetZ - this.originZ
          );
          const pulse = 0.85 + 0.25 * Math.sin(this.elapsedSec * 5.0);
          this.duelBeaconMesh.scale.set(pulse, 1, pulse);
        } else {
          this.duelBeaconMesh.visible = false;
        }

        // Story Chapter live evaluation (evaluated BEFORE generic race finish so onRaceFinish never double-fires!)
        let storyFinishedThisFrame = false;
        if (this.playMode === 'story' && !this.storyChapterCompletedThisRun) {
          const ch = STORY_CHAPTERS[this.storyChapterIndex];
          const evalRes = evaluateStoryChapter(ch, {
            completedLaps: Math.max(0, stNow.lap - 1) + (stNow.finished ? 1 : 0),
            topSpeedKmh: stNow.topSpeedKmh,
            maxMach: this.storyMaxMachThisRun,
            overtakes: stNow.overtakes,
            driftScore: stNow.driftScore,
          });
          if (!this.storyMidLinePlayed && evalRes.progressRatio >= 0.5 && !evalRes.completed) {
            this.storyMidLinePlayed = true;
            this.triggerRadio(ch.speaker, ch.midLine, 5.0);
          }
          if (evalRes.completed) {
            storyFinishedThisFrame = true;
            this.storyChapterCompletedThisRun = true;
            this.completedChapters = saveCompletedChapter(ch.index);
            this.triggerCallout(`${ch.code} COMPLETE · ${ch.title.toUpperCase()}`, 'emerald');
            this.triggerRadio(ch.speaker, ch.completeLine, 6.0);
            this.setBodyState('gameover');
            this.onRaceFinish({
              totalTimeSec: stNow.totalTimeSec,
              bestLapSec: stNow.bestLapSec ?? stNow.lapTimeSec,
              topSpeedKmh: Math.round(stNow.topSpeedKmh),
              overtakes: stNow.overtakes,
              driftScore: Math.round(stNow.driftScore),
              chapterCompleted: true,
              chapterTitle: `${ch.code} · ${ch.title}`,
              chapterIndex: ch.index,
              hasNextChapter: ch.index < STORY_CHAPTERS.length - 1,
            });
            this.emitHud();
          }
        }
        if (newlyFinishedLaps && !storyFinishedThisFrame && !this.storyChapterCompletedThisRun) {
          this.setBodyState('gameover');
          this.onRaceFinish({
            totalTimeSec: stNow.totalTimeSec,
            bestLapSec: stNow.bestLapSec ?? stNow.lapTimeSec,
            topSpeedKmh: Math.round(stNow.topSpeedKmh),
            overtakes: stNow.overtakes,
            driftScore: Math.round(stNow.driftScore),
          });
          this.emitHud();
        }
      }

      // Update Night Festival Sky Fireworks (1 THREE.Points draw call, active only in Night mode)
      const fwRes = this.skyFireworks.update(
        dt,
        this.sim.state.position.x,
        this.sim.state.position.z,
        this.sim.state.forward.x,
        this.sim.state.forward.z
      );
      if (fwRes.burstTriggered && activeDriving) {
        this.audio.playDistantFireworkBurst(fwRes.burstIntensity);
      }

      // Update tireHeat volumetric smoke (with fiery orange exhaust bleed), water splash, skids, wingtip airflow & audio
      this.driftEffects.update(
        this.sim.state,
        dt,
        activeDriving,
        input.throttle,
        this.mclaren.lastExhaustFlashStrength
      );
      this.updateParticles(dt);
      this.audio.update(this.sim.state, input.throttle, activeDriving, dt);

      // Update active camera rig
      if (this.phase === 'title') {
        this.titleOrbitAngle += dt * 0.22;
        this.snapToHeroCamera();
      } else if (this.phase === 'inspect') {
        if (this.inspectTweenActive) {
          const alpha = 1 - Math.exp(-6.5 * dt);
          this.camera.position.lerp(this.inspectDesiredPos, alpha);
          this.controls.target.lerp(this.inspectDesiredTarget, alpha);
          if (
            this.camera.position.distanceTo(this.inspectDesiredPos) < 0.03 &&
            this.controls.target.distanceTo(this.inspectDesiredTarget) < 0.03
          ) {
            this.inspectTweenActive = false;
          }
        }
        this.controls.update();
      } else if (this.phase === 'playing' || this.phase === 'gameover') {
        this.updateDrivingCamera(dt);
      }

      // Update ocean waves, wind-sway foliage, 3-cascade CSM frustums & sunset lens flare
      this._carPos.set(
        this.sim.state.position.x - this.originX,
        this.sim.state.position.y,
        this.sim.state.position.z - this.originZ
      );
      this.world.update(this.elapsedSec, this.camera, this._carPos, Math.abs(this.sim.state.speedMs));
      if (this.csm) {
        if (this.mclaren.isLoaded() && !this.csmMcLarenRegistered) {
          this.registerMaterialsWithCsm(this.mclaren.root);
          this.csmMcLarenRegistered = true;
          this.renderer.shadowMap.needsUpdate = true;
        }
        if (Math.abs(this.camera.fov - this.lastCsmFov) > 2.5) {
          this.lastCsmFov = this.camera.fov;
          this.csm.updateFrustums();
        }
        const stride = this.governor.getShadowUpdateStride(this.graphicsQuality);
        if (this.frameCounter % stride === 0) {
          // Ensure CSM computes frustum splits from the CURRENT frame's camera matrixWorld!
          this.camera.updateMatrixWorld();
          this.csm.update();
          this.renderer.shadowMap.needsUpdate = true;
        }
      }
    } else {
      this.audio.update(this.sim.state, 0, false);
    }

    // Render 3D scene (HalfFloat 4x MSAA EffectComposer on Ultra GPU, direct WebGL on High/Perf/Software GL)
    this.renderFrame();

    // Update lightweight non-UI perf snapshot every 20 frames for automated diagnostics
    this.perfFrameMsSum += rawFrameMs;
    this.perfFrameSamples++;
    if (this.perfFrameSamples >= 20) {
      const avgMs = this.perfFrameMsSum / this.perfFrameSamples;
      const info = this.renderer.info;
      (window as unknown as Record<string, unknown>).__perfStats = {
        avgFrameMs: Number(avgMs.toFixed(2)),
        fps: Number((1000 / Math.max(1, avgMs)).toFixed(1)),
        calls: info.render.calls,
        triangles: info.render.triangles,
        geometries: info.memory.geometries,
        textures: info.memory.textures,
        quality: this.graphicsQuality,
        tier: this.governor.getProfile().tier,
        pixelRatio: Number(this.renderer.getPixelRatio().toFixed(2)),
        composerActive: this.composer !== null && this.governor.shouldUseComposer(this.graphicsQuality),
        msaaSamples: this.composer ? this.composer.renderTarget1.samples : 0,
        csmCascades: this.csm ? this.csm.cascades : 0,
        csmShadowMapSize: this.csm ? this.csm.shadowMapSize : 0,
        timeOfDay: this.timeOfDay,
      };
      this.perfFrameMsSum = 0;
      this.perfFrameSamples = 0;
    }

    this.drawSpeedMotionBlur(
      this.sim.state.speedKmh,
      this.sim.state.collisionFlash,
      this.sim.state.mach
    );

    // Throttle React HUD updates to ~15Hz for zero UI reconciliation lag
    this.hudEmitAccum += dt;
    if (this.hudEmitAccum >= 0.065) {
      this.hudEmitAccum = 0;
      this.emitHud();
    }

    this.scheduleNextTick();
  };

  private scheduleNextTick(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  }

  /**
   * Mandatory Software-WebGL frame pacing: waits for CPU WebGL draw fence to signal,
   * then rests 80ms so headless browsers and input/screenshots stay crisp and never starve.
   */
  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (gl && typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (this.disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          this.frameId = window.setTimeout(cb, 80);
        }
      };
      this.frameId = window.setTimeout(poll, 5);
    } else {
      this.frameId = window.setTimeout(cb, 85);
    }
  }

  private triggerCallout(text: string, tone: 'cyan' | 'amber' | 'violet' | 'emerald'): void {
    this.calloutText = text;
    this.calloutTone = tone;
    this.calloutTimer = 2.2;
    this.emitHud();
  }

  private triggerRadio(speaker: string, line: string, durationSec: number): void {
    this.radioSpeaker = speaker;
    this.radioLine = line;
    this.radioTimer = durationSec;
    this.emitHud();
  }

  private emitHud(): void {
    const st = this.sim.state;
    const ch = STORY_CHAPTERS[this.storyChapterIndex];
    const storyEval = evaluateStoryChapter(ch, {
      completedLaps: Math.max(0, st.lap - 1) + (st.finished ? 1 : 0),
      topSpeedKmh: st.topSpeedKmh,
      maxMach: Math.max(this.storyMaxMachThisRun, st.mach),
      overtakes: st.overtakes,
      driftScore: st.driftScore,
    });

    this.onHudUpdate({
      phase: this.phase,
      playMode: this.playMode,
      trackMode: this.trackMode,
      timeOfDay: this.timeOfDay,
      trafficMode: this.trafficMode,
      cameraMode: this.cameraMode,
      graphicsQuality: this.graphicsQuality,
      controlSettings: { ...this.controlSettings },
      speedKmh: Math.round(st.speedKmh),
      mach: st.mach,
      boostActive: st.boostActive,
      distanceKm: st.distanceTraveled / 1000,
      rpm: Math.round(st.rpm),
      gear: st.gearLabel,
      throttle: this.getCombinedInput().throttle,
      brake: this.getCombinedInput().brake,
      isDrifting: st.isDrifting,
      driftAngleDeg: Math.round(Math.abs(THREE.MathUtils.radToDeg(st.driftAngle))),
      driftScore: Math.round(st.driftScore),
      brakeTemp: st.brakeTemp,
      wingAngleDeg: Math.round(st.wingAngleDeg),
      suspensionCompression: [...st.suspensionCompression] as [number, number, number, number],
      lap: st.lap,
      totalLaps: st.totalLaps,
      lapTimeSec: st.lapTimeSec,
      totalTimeSec: st.totalTimeSec,
      bestLapSec: st.bestLapSec,
      topSpeedKmh: Math.round(st.topSpeedKmh),
      overtakes: st.overtakes,
      collisionFlash: st.collisionFlash,
      playerX: st.position.x,
      playerZ: st.position.z,
      playerHeading: st.headingYaw,
      biome: st.biome,
      surfaceType: st.surfaceType,
      altitudeM: Math.round(st.position.y),
      isAirborne: st.isAirborne,
      airTimeSec: st.airTimeSec,
      altitudeAglM: st.altitudeAgl,
      headlightsOn: this.mclaren.isHeadlightsOn(),
      waterRescueFade: st.waterRescueFade,
      skillChain: this.skillChain.getSnapshot(),
      stuntBanner: this.skillChain.banner
        ? {
            kind: this.skillChain.banner.kind,
            title: this.skillChain.banner.title,
            valueLabel: this.skillChain.banner.valueLabel,
            stars: this.skillChain.banner.stars,
            isPersonalBest: this.skillChain.banner.isPersonalBest,
          }
        : null,
      duel: {
        promptAvailable: this.skillChain.duel.promptAvailable,
        active: this.skillChain.duel.active,
        targetName: this.skillChain.duel.targetName,
        targetX: this.skillChain.duel.targetX,
        targetZ: this.skillChain.duel.targetZ,
        distanceM: Math.round(this.skillChain.duel.distanceM),
        timeLeftSec: this.skillChain.duel.timeLeftSec,
        result: this.skillChain.duel.result,
      },
      trafficDots: this.sim.traffic.map((t) => ({
        x: t.x,
        z: t.z,
        lane: t.lane,
        vehicleClass: t.vehicleClass,
      })),
      trafficEnabled: this.trafficEnabled,
      audioEnabled: this.audio.isEnabled(),
      modelLoaded: this.modelLoaded,
      loadProgress: this.loadProgress,
      paintFinish: this.inspectState.paintFinish,
      calloutText: this.calloutText,
      calloutTone: this.calloutTone,
      story: {
        chapterIndex: ch.index,
        chapterCount: STORY_CHAPTERS.length,
        chapterCode: ch.code,
        title: ch.title,
        location: ch.location,
        objectiveText: ch.objectiveText,
        progressRatio: storyEval.progressRatio,
        progressLabel: storyEval.progressLabel,
        completed: this.storyChapterCompletedThisRun || storyEval.completed,
        radioSpeaker: this.radioSpeaker,
        radioLine: this.radioLine,
        completedChapters: this.completedChapters,
      },
    });
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    this.audio.unlockFromGesture();
    const code = e.code;

    // Respect focused form controls (such as Vehicle Controls range sliders) so arrow keys adjust sliders instead of steering the car!
    const target = e.target;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement
    ) {
      if (code === 'Escape') {
        target.blur();
      }
      return;
    }

    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space'
    ) {
      e.preventDefault();
    }

    // Ignore key repeats for edge-triggered one-shots
    if (!e.repeat) {
      if (this.phase === 'title' && (code === 'Enter' || code === 'Space')) {
        if (this.playMode === 'story') {
          this.launchStoryChapter(this.storyChapterIndex);
        } else {
          this.startDriving(true);
        }
        return;
      }
      if (code === 'KeyP' || code === 'Escape') {
        if (this.phase === 'playing') {
          this.pauseGame();
          return;
        }
        if (this.phase === 'paused') {
          this.resumeGame();
          return;
        }
        if (this.phase === 'inspect') {
          this.setBodyState('title');
          this.controls.enabled = false;
          this.emitHud();
          return;
        }
      }
      if (code === 'KeyC' && this.phase === 'playing') {
        this.cycleCameraMode();
        return;
      }
      if (code === 'KeyN') {
        this.cycleTimeOfDay();
        return;
      }
      if (code === 'KeyR' && (this.phase === 'playing' || this.phase === 'inspect')) {
        this.resetCar(false);
        return;
      }
      if (code === 'KeyM') {
        this.toggleAudio();
        return;
      }
      if (code === 'KeyT') {
        this.cycleTrafficMode();
        return;
      }
      if (code === 'KeyV') {
        const nextIdx = (PAINT_ORDER.indexOf(this.inspectState.paintFinish) + 1) % PAINT_ORDER.length;
        this.setPaintFinish(PAINT_ORDER[nextIdx]);
        return;
      }
      if (code === 'KeyH' || code === 'KeyL') {
        this.toggleHeadlights();
        return;
      }
      if (code === 'KeyE' && this.phase === 'playing' && this.skillChain.duel.promptAvailable) {
        this.startRivalDuel();
        return;
      }
      if (code === 'KeyI') {
        if (this.phase === 'playing' || this.phase === 'title') {
          this.enterInspectMode();
        } else if (this.phase === 'inspect') {
          this.startDriving(false);
        }
        return;
      }
      if (this.trackMode === 'openworld' && this.phase === 'playing') {
        if (code === 'Digit1') {
          this.teleportToBiome('city');
          return;
        }
        if (code === 'Digit2') {
          this.teleportToBiome('jungle');
          return;
        }
        if (code === 'Digit3') {
          this.teleportToBiome('lagoon');
          return;
        }
        if (code === 'Digit4') {
          this.teleportToBiome('highlands');
          return;
        }
        if (code === 'Digit5') {
          this.teleportToBiome('coast');
          return;
        }
      }
    }

    this.keysPressed.add(code);
    this.audio.unlockFromGesture();
  };

  private handlePointerGesture = (): void => {
    this.audio.unlockFromGesture();
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keysPressed.delete(e.code);
  };

  private handleBlur = (): void => {
    this.keysPressed.clear();
    this.touchInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };
  };

  private handleVisibility = (): void => {
    if (document.hidden) {
      this.keysPressed.clear();
      this.touchInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };
    }
  };

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
  };

  private handleContextRestored = (): void => {
    this.snapCameraNextFrame = true;
  };

  private handleResize(): void {
    const w = Math.max(this.container.clientWidth, 320);
    const h = Math.max(this.container.clientHeight, 240);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.composer) {
      this.composer.setSize(w, h);
    }
    this.syncBloomHalfRes(w, h);
    if (this.csm) {
      this.csm.updateFrustums();
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.speedCanvas.width = w;
    this.speedCanvas.height = h;
    this.speedCanvasHasContent = false;
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);

    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('pointerdown', this.handlePointerGesture);
    window.removeEventListener('blur', this.handleBlur);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);
    this.resizeObserver.disconnect();

    if (this.csm) {
      this.csmGeneration += 1;
      detachCsmFromMaterials(this.csm, this.csmGeneration);
      this.csm = null;
    }
    if (this.roadMirror) {
      this.roadMirror.dispose();
      this.roadMirror = null;
    }
    if (this.composer) {
      this.composer.dispose();
      this.composer = null;
      this.bloomPass = null;
      this.gradePass = null;
    }
    this.controls.dispose();
    this.audio.dispose();
    this.mclaren.dispose();
    this.world.dispose();
    this.trafficRenderer.dispose();
    this.driftEffects.dispose();
    this.skyFireworks.dispose();
    this.duelBeaconMesh.geometry.dispose();
    (this.duelBeaconMesh.material as THREE.Material).dispose();
    this.textures.dispose();
    this.envRenderTargets.forEach((rt) => rt.dispose());
    this.envRenderTargets.clear();
    this.particleMesh.geometry.dispose();
    (this.particleMesh.material as THREE.Material).dispose();
    this.speedCtx?.clearRect(0, 0, this.speedCanvas.width, this.speedCanvas.height);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
