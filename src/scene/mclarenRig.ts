import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PaintFinish } from '../game/types';
import { VehicleState } from '../game/vehiclePhysics';
import {
  ChassisTransferState,
  computeTaillightEmissive,
  shouldTriggerExhaustBackfire,
  stepChassisBodyTransfer,
} from './drivingJuice';
import { ProceduralTextureSet } from './textures';

export interface McLarenRivalTemplate {
  paintGeo: THREE.BufferGeometry;
  carbonGeo: THREE.BufferGeometry;
  glassGeo: THREE.BufferGeometry;
  tailLightGeo: THREE.BufferGeometry;
  headLightGeo: THREE.BufferGeometry;
  trimGeo: THREE.BufferGeometry;
  wheelCenters: THREE.Vector3[];
  dispose: () => void;
}

export interface WheelRig {
  suspensionGroup: THREE.Group; // shifts vertically with road bumps
  steerGroup: THREE.Group;      // front wheels steer (+Y rotation)
  spinGroup: THREE.Group;       // spins around local X axle
  baseLocalPos: THREE.Vector3;
  isFront: boolean;
}

export class McLarenRig {
  public readonly root = new THREE.Group(); // sits on ground contact plane (y = road surface)
  public readonly chassisGroup = new THREE.Group(); // sprung body (heave, pitch, roll)
  public readonly cockpitAnchor = new THREE.Group(); // cockpit camera reference inside chassis
  public readonly wheels: WheelRig[] = [];

  private leftDoorPivot = new THREE.Group();
  private rightDoorPivot = new THREE.Group();
  private wingPivot = new THREE.Group();
  private cockpitTubGroup = new THREE.Group();
  private steeringWheelPivot = new THREE.Group();
  private shiftLedMeshes: THREE.Mesh[] = [];
  private dashCanvas: HTMLCanvasElement | null = null;
  private dashCtx: CanvasRenderingContext2D | null = null;
  private dashTexture: THREE.CanvasTexture | null = null;
  private dashRedrawAccum = 0;
  private isCockpitActive = false;

  private exhaustFlameGroup = new THREE.Group();
  private exhaustOuterUniforms: {
    uTime: { value: number };
    uStrength: { value: number };
    uBoostMode: { value: number };
  } | null = null;
  private exhaustCoreUniforms: {
    uTime: { value: number };
    uStrength: { value: number };
    uBoostMode: { value: number };
  } | null = null;
  private exhaustTipGlowMat: THREE.MeshStandardMaterial | null = null;
  private exhaustTipMeshes: THREE.Mesh[] = [];
  private exhaustStrobeLight: THREE.PointLight | null = null;

  // Supra-style rapid "Boom-Boom-Boom" anti-lag exhaust sequencer (85ms ON / 45ms OFF, 4 pulses)
  private exhaustFlameTimer = 0;
  private antiLagQueueCount = 0;
  private antiLagGapTimer = 0;
  private antiLagPopDuration = 0.085;
  private antiLagPopIntensity = 0;
  private antiLagHeat = 0;
  private revLimiterPopTimer = 0;
  private backfireCooldown = 0;
  private wasBoostActive = false;
  private prevGear = 1;
  private prevSpeedMs = 0;
  private prevThrottle = 0;

  // Per-frame telemetry consumed by GameEngine (smoke orange bleed, WebAudio cannon bang, 1-frame camera micro-kick)
  public lastExhaustFlashStrength = 0;
  public lastExhaustPopIntensity = 0;
  public lastExhaustWasBoostIgnition = false;

  private chassisTransfer: ChassisTransferState = {
    pitchRad: 0,
    rollRad: 0,
    heaveM: 0,
    prevSpeedMs: 0,
  };

  private machConeMesh: THREE.Mesh | null = null;
  private machConeUniforms: { uOpacity: { value: number }; uTime: { value: number } } | null = null;
  private tailGlowMat: THREE.MeshBasicMaterial | null = null;
  private tailGlowMesh: THREE.Mesh | null = null;
  private brakeFlareMats: THREE.MeshBasicMaterial[] = [];
  private thirdBrakeMat: THREE.MeshStandardMaterial | null = null;
  private reverseLightMat: THREE.MeshStandardMaterial | null = null;
  private brakePointLight: THREE.PointLight | null = null;
  private headBeamPoolMat: THREE.ShaderMaterial | null = null;
  private headBeamPoolMesh: THREE.Mesh | null = null;
  private headPoolTex: THREE.CanvasTexture | null = null;
  private plateTex: THREE.CanvasTexture | null = null;
  private headBeamConeMat: THREE.ShaderMaterial | null = null;
  private headBeamCones: THREE.Mesh[] = [];
  private headFlareMats: THREE.MeshBasicMaterial[] = [];
  private currentTod: 'morning' | 'noon' | 'sunset' | 'night' = 'sunset';
  private headlightsManualOverride: boolean | null = null;
  private headlightsActive = true;
  private inJungleShade = false;
  private csmActive = false;

  private contactShadowMesh: THREE.Mesh;
  private contactShadowMat: THREE.MeshBasicMaterial;
  private castShadowMesh: THREE.Mesh;
  private castShadowMat: THREE.MeshBasicMaterial;

  private paintMaterials: THREE.MeshPhysicalMaterial[] = [];
  private accentMaterials: THREE.MeshPhysicalMaterial[] = [];
  private carbonMaterials: THREE.MeshPhysicalMaterial[] = [];
  private brakeDiscMaterials: THREE.MeshStandardMaterial[] = [];
  private taillightMaterials: THREE.MeshStandardMaterial[] = [];
  private headlightMaterials: THREE.MeshStandardMaterial[] = [];
  private glassMaterials: THREE.MeshPhysicalMaterial[] = [];
  private headlightBeams: THREE.SpotLight[] = [];

  private currentDoorOpen = 0;
  private currentWingLift = 0;
  private currentWingAngle = 0;
  private animTime = 0;
  private loadedRealModel = false;
  private rivalTemplate: McLarenRivalTemplate | null = null;
  private fallbackGroup: THREE.Group | null = null;
  private readonly textures: ProceduralTextureSet;
  private readonly isSoftwareGl: boolean;

  constructor(textures: ProceduralTextureSet, isSoftwareGl: boolean) {
    this.textures = textures;
    this.isSoftwareGl = isSoftwareGl;

    this.root.add(this.chassisGroup);

    // Deep Forza-grade ground-hugging sculpted underbody, splitter & 4-tire contact shadow AO decal:
    const shGeo = new THREE.PlaneGeometry(2.38, 4.94);
    shGeo.rotateX(-Math.PI / 2);
    this.contactShadowMat = new THREE.MeshBasicMaterial({
      map: textures.contactShadow,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.contactShadowMesh = new THREE.Mesh(shGeo, this.contactShadowMat);
    this.contactShadowMesh.position.y = 0.018;
    this.contactShadowMesh.renderOrder = 2;
    this.root.add(this.contactShadowMesh);

    // Subtle secondary ambient footprint (full strength on Software WebGL; ultra-subtle when 3-cascade CSM is active)
    const castGeo = new THREE.PlaneGeometry(2.92, 5.58);
    castGeo.rotateX(-Math.PI / 2);
    this.castShadowMat = new THREE.MeshBasicMaterial({
      map: textures.contactShadow,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.castShadowMesh = new THREE.Mesh(castGeo, this.castShadowMat);
    this.castShadowMesh.position.set(0.32, 0.015, -0.28);
    this.castShadowMesh.renderOrder = 1;
    this.root.add(this.castShadowMesh);

    // Crimson wet-asphalt brake & taillight bounce glow beneath rear diffuser (dramatically expands on braking!)
    const tgGeo = new THREE.PlaneGeometry(2.8, 2.6);
    tgGeo.rotateX(-Math.PI / 2);
    this.tailGlowMat = new THREE.MeshBasicMaterial({
      map: textures.flareHalo,
      color: 0xff1624,
      transparent: true,
      opacity: 0.16,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });
    this.tailGlowMesh = new THREE.Mesh(tgGeo, this.tailGlowMat);
    this.tailGlowMesh.position.set(0, 0.032, -2.55);
    this.root.add(this.tailGlowMesh);

    // Sculpted Rear High-Mount 3rd LED Brake Bar + Twin Brake Bloom Halos + White LED Reverse Lamps
    this.buildRearLightingCluster();

    // Dynamic twin-projector LED asphalt headlight projection pool (silky Gaussian shader — ZERO hard trapezoid edges!)
    const headPoolGeo = new THREE.PlaneGeometry(16.0, 48.0);
    headPoolGeo.rotateX(-Math.PI / 2);
    this.headBeamPoolMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      uniforms: {
        uOpacity: { value: 0.0 },
        uColor: { value: new THREE.Color(0xeef6ff) },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uOpacity;
        uniform vec3 uColor;
        varying vec2 vUv;
        void main() {
          if (uOpacity <= 0.004) discard;
          // PlaneGeometry.rotateX(-PI/2) puts vUv.y=1 at -Z (bumper) and vUv.y=0 at +Z (far road)
          float y = 1.0 - vUv.y;
          float nearFade = smoothstep(0.0, 0.14, y);
          float farFade = pow(max(0.0, 1.0 - smoothstep(0.08, 1.0, y)), 1.75);
          // Twin projector beams fan gently outward with distance, fading cleanly to 0 well before X=0/1 borders
          float spread = mix(0.065, 0.24, pow(y, 0.72));
          float xOffset = mix(0.048, 0.11, y);
          float lx = (vUv.x - (0.5 - xOffset)) / spread;
          float rx = (vUv.x - (0.5 + xOffset)) / spread;
          float dualBeam = max(exp(-lx * lx * 1.45), exp(-rx * rx * 1.45));
          // Wide soft spill halo bridging center lane
          float cx = (vUv.x - 0.5) / (spread * 1.65);
          float wideSpill = exp(-cx * cx * 1.2) * 0.45;
          // Border safety window guarantees 0.0 at all 4 UV edges
          float edgeMask = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x) * smoothstep(1.0, 0.88, y);
          float intensity = (dualBeam * 0.78 + wideSpill) * nearFade * farFade * edgeMask;
          float alpha = clamp(intensity * uOpacity * 0.62, 0.0, 1.0);
          gl_FragColor = vec4(uColor * intensity * uOpacity * 0.62, alpha);
        }
      `,
    });
    this.headBeamPoolMesh = new THREE.Mesh(headPoolGeo, this.headBeamPoolMat);
    this.headBeamPoolMesh.position.set(0, 0.048, 25.4);
    this.root.add(this.headBeamPoolMesh);

    // Volumetric dual-projector LED headlight cones & crisp lens flare halos
    this.buildFrontHeadlightOptics();

    // Cockpit eye anchor positioned cleanly behind sculpted carbon cowl looking over the sculpted P1 hood, full F1 butterfly yoke & unobstructed TFT cluster
    this.cockpitAnchor.position.set(0.28, 1.015, -0.14);
    this.chassisGroup.add(this.cockpitAnchor);
    this.buildCockpitInterior();
    this.buildExhaustFlamesAndMachCone();
    this.buildRearLicensePlate();

    // STRICT 4-LIGHT PLAYER CAR NIGHT RIG (castShadow = false for locked 60 FPS):
    // Lights 1 & 2: Powerful dual forward SpotLight high-beams (intensity: 125 Night, decay: 0.95, distance: 190m, angle: 0.58, penumbra: 0.65, target 52m ahead)
    // Light 3: Rear crimson brake PointLight (#ff0518, distance: 7 — fires bright on braking)
    // Light 4: Rapid anti-lag fiery orange exhaust strobe PointLight (#ff5500, distance: 20 Night / 8 Day)
    for (const side of [1, -1]) {
      const headSpot = new THREE.SpotLight(0xf2f8ff, 0, 190, 0.58, 0.65, 0.95);
      headSpot.castShadow = false;
      headSpot.position.set(side * 0.72, 0.92, 1.98);
      headSpot.target.position.set(side * 0.55, 0.15, 52);
      this.chassisGroup.add(headSpot, headSpot.target);
      this.headlightBeams.push(headSpot);
    }
    this.brakePointLight = new THREE.PointLight(0xff0518, 0, 7, 1.6);
    this.brakePointLight.castShadow = false;
    this.brakePointLight.position.set(0, 0.64, -2.52);
    this.chassisGroup.add(this.brakePointLight);

    this.exhaustStrobeLight = new THREE.PointLight(0xff5500, 0, 20, 1.5);
    this.exhaustStrobeLight.castShadow = false;
    this.exhaustStrobeLight.position.set(0, 0.58, -2.65);
    this.chassisGroup.add(this.exhaustStrobeLight);

    // Keep fallback silhouette hidden while GLTF streams in (only revealed on load error so boxy placeholder never flashes!)
    this.fallbackGroup = this.buildFallbackSilhouette();
    this.fallbackGroup.visible = false;
    this.chassisGroup.add(this.fallbackGroup);

    // Hide shadow & body attachments until the real GLTF finishes mounting (eliminates floating plate/shadow frame)
    this.setShellVisible(false);
    this.disableFrustumCulling(this.root);
  }

  private setShellVisible(visible: boolean): void {
    this.chassisGroup.visible = visible;
    this.contactShadowMesh.visible = visible;
    this.castShadowMesh.visible = visible;
    if (this.tailGlowMesh) this.tailGlowMesh.visible = visible;
    if (this.headBeamPoolMesh) {
      this.headBeamPoolMesh.visible = visible && this.headlightsActive;
    }
  }

  private disableFrustumCulling(root: THREE.Object3D): void {
    root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.frustumCulled = false;
      }
    });
  }

  private buildRearLightingCluster(): void {
    // 0. Iconic McLaren P1 GTR Sculpted Flush-Inset Curved LED Taillight Blades (tucked strictly inside the rear taillight cavity!)
    const ledBladeMat = new THREE.MeshStandardMaterial({
      color: 0x050000,
      emissive: new THREE.Color(0xff0018),
      emissiveIntensity: 4.5,
      roughness: 0.08,
      metalness: 0.08,
      envMapIntensity: 0.45,
    });
    this.taillightMaterials.push(ledBladeMat);

    for (const side of [-1, 1]) {
      // Razor-thin sweeping McLaren P1 boomerang LED blade hugging strictly inside the dark rear fascia recess
      const outerCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.48, 0.625, -2.185),
        new THREE.Vector3(side * 0.61, 0.648, -2.172),
        new THREE.Vector3(side * 0.72, 0.608, -2.142),
        new THREE.Vector3(side * 0.71, 0.53, -2.135),
        new THREE.Vector3(side * 0.635, 0.468, -2.155),
      ]);
      const outerTube = new THREE.Mesh(
        new THREE.TubeGeometry(outerCurve, 22, 0.011, 8, false),
        ledBladeMat
      );
      // Fine inner accent LED filament tucked directly beneath the upper blade
      const innerCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.52, 0.595, -2.192),
        new THREE.Vector3(side * 0.63, 0.612, -2.178),
        new THREE.Vector3(side * 0.695, 0.578, -2.156),
      ]);
      const innerTube = new THREE.Mesh(
        new THREE.TubeGeometry(innerCurve, 14, 0.008, 6, false),
        ledBladeMat
      );
      this.chassisGroup.add(outerTube, innerTube);
    }

    // 1. Center High-Mount 3rd LED Brake Light Bar mounted visibly on the rear decklip
    this.thirdBrakeMat = new THREE.MeshStandardMaterial({
      color: 0x050000,
      emissive: new THREE.Color(0xff0018),
      emissiveIntensity: 0.0,
      roughness: 0.12,
      metalness: 0.08,
      envMapIntensity: 0.45,
    });
    const thirdBarHousing = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.036, 0.045),
      new THREE.MeshStandardMaterial({ color: 0x111318, roughness: 0.35, metalness: 0.4 })
    );
    thirdBarHousing.position.set(0, 0.775, -2.13);
    const thirdBarLens = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.026, 0.028), this.thirdBrakeMat);
    thirdBarLens.position.set(0, 0.775, -2.152);
    this.chassisGroup.add(thirdBarHousing, thirdBarLens);

    // 2. Twin Crisp White LED Reverse Lamps beside the rear plate (ignite automatically in Reverse gear!)
    this.reverseLightMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      emissive: new THREE.Color(0xf8fcff),
      emissiveIntensity: 0.0,
      roughness: 0.12,
      metalness: 0.1,
    });
    for (const side of [-1, 1]) {
      const revLamp = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.026, 0.02), this.reverseLightMat);
      revLamp.position.set(side * 0.34, 0.435, -2.238);
      this.chassisGroup.add(revLamp);
    }

    // 3. Soft Additive Crimson Brake-Light Bloom Halos hugging the McLaren's curved left & right LED light blades
    const flareGeo = new THREE.PlaneGeometry(0.58, 0.28);
    for (const cfg of [
      { x: 0.64, y: 0.605, z: -2.215, rz: 0.16 },
      { x: -0.64, y: 0.605, z: -2.215, rz: -0.16 },
      { x: 0.0, y: 0.775, z: -2.18, rz: 0.0 },
    ]) {
      const mat = new THREE.MeshBasicMaterial({
        map: this.textures.flareHalo,
        color: 0xff1626,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const m = new THREE.Mesh(flareGeo, mat);
      m.position.set(cfg.x, cfg.y, cfg.z);
      m.rotation.z = cfg.rz;
      if (cfg.x === 0) m.scale.set(0.82, 0.38, 1);
      m.renderOrder = 5;
      this.brakeFlareMats.push(mat);
      this.chassisGroup.add(m);
    }
  }

  private buildFrontHeadlightOptics(): void {
    // Soft Fresnel-faded ~18m Volumetric Air Headlight Cones (depthWrite: false, zero hard edges)
    const coneGeo = new THREE.CylinderGeometry(0.18, 2.15, 18.0, 16, 1, true);
    coneGeo.rotateX(Math.PI / 2);
    coneGeo.translate(0, 0, 9.0);

    this.headBeamConeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uOpacity: { value: 0.0 },
        uColor: { value: new THREE.Color(0xe6f4ff) },
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormV;
        varying vec3 vViewV;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vNormV = normalize(normalMatrix * normal);
          vViewV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform float uOpacity;
        uniform vec3 uColor;
        varying vec2 vUv;
        varying vec3 vNormV;
        varying vec3 vViewV;
        void main() {
          if (uOpacity <= 0.004) discard;
          // vUv.y = 1 near lens, 0 at far beam end
          float along = smoothstep(0.0, 0.85, vUv.y) * smoothstep(1.0, 0.9, vUv.y);
          float softEdge = pow(abs(dot(vNormV, vViewV)), 1.65);
          float alpha = along * softEdge * uOpacity;
          gl_FragColor = vec4(uColor, alpha);
        }
      `,
    });

    const lensFlareGeo = new THREE.PlaneGeometry(0.62, 0.42);
    for (const side of [1, -1]) {
      const cone = new THREE.Mesh(coneGeo, this.headBeamConeMat);
      cone.position.set(side * 0.72, 0.56, 2.02);
      cone.rotation.x = 0.045;
      cone.rotation.y = side * 0.03;
      cone.visible = false;
      cone.renderOrder = 5;
      this.headBeamCones.push(cone);
      this.chassisGroup.add(cone);

      const fMat = new THREE.MeshBasicMaterial({
        map: this.textures.flareHalo,
        color: 0xf4faff,
        transparent: true,
        opacity: 0.18,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const flare = new THREE.Mesh(lensFlareGeo, fMat);
      flare.position.set(side * 0.73, 0.565, 2.04);
      flare.rotation.y = side * 0.24;
      flare.renderOrder = 5;
      this.headFlareMats.push(fMat);
      this.chassisGroup.add(flare);
    }
  }

  private buildRearLicensePlate(): void {
    // Crisp dark carbon Pacific Apex P1 GTR rear plate replacing blank grey mesh
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 80;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#0e1118';
      ctx.fillRect(0, 0, 256, 80);
      ctx.strokeStyle = '#ff6b2b';
      ctx.lineWidth = 4;
      ctx.strokeRect(4, 4, 248, 72);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '700 13px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('CALIFORNIA · PACIFIC APEX', 128, 22);
      ctx.fillStyle = '#f8fafc';
      ctx.font = '800 36px sans-serif';
      ctx.fillText('P1  GTR', 128, 60);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.plateTex = tex;
    const plateMat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.34,
      metalness: 0.35,
    });
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.49, 0.155, 0.018), plateMat);
    plate.position.set(0, 0.425, -2.235);
    plate.rotation.x = 0.08;
    this.chassisGroup.add(plate);
  }

  private buildExhaustFlamesAndMachCone(): void {
    // Twin 3D Volumetric Rocket Afterburner Jets anchored inside P1 GTR twin center exhausts (0 sparks, visible from Chase & Side cams!)
    this.exhaustFlameGroup.position.set(0, 0.566, -2.245);
    // +8 deg upward exit pitch matching P1 GTR high-deck exhausts so twin flames shoot cleanly ABOVE diffuser/license plate in Chase cam
    this.exhaustFlameGroup.rotation.set(0.14, 0, 0);
    this.chassisGroup.add(this.exhaustFlameGroup);

    // Subtle recessed titanium inner exhaust lip glow (tucked inside pipe mouth, never floating glowing rings!)
    this.exhaustTipGlowMat = new THREE.MeshStandardMaterial({
      color: 0x160402,
      emissive: new THREE.Color(0xff3b08),
      emissiveIntensity: 0,
      roughness: 0.42,
      metalness: 0.65,
    });
    const tipGeo = new THREE.TorusGeometry(0.039, 0.006, 8, 16);
    for (const xOff of [-0.084, 0.084]) {
      const tipRing = new THREE.Mesh(tipGeo, this.exhaustTipGlowMat);
      tipRing.position.set(xOff, 0.562, -2.198);
      tipRing.visible = false;
      this.exhaustTipMeshes.push(tipRing);
      this.chassisGroup.add(tipRing);
    }

    // Helper: build tapered crossed axial volumetric flame fins (0 deg & 90 deg along -Z) so rocket jets stay full & solid even straight down the Chase cam axis!
    const createTaperedFlameFinsGeo = (baseHalfWidth: number, length: number, segsZ = 10): THREE.BufferGeometry => {
      const positions: number[] = [];
      const uvs: number[] = [];
      const indices: number[] = [];
      let vOffset = 0;

      for (const roll of [0, Math.PI / 2, Math.PI / 4, -Math.PI / 4]) {
        const cr = Math.cos(roll);
        const sr = Math.sin(roll);
        for (let iz = 0; iz <= segsZ; iz++) {
          const t = iz / segsZ; // 0 = nozzle, 1 = sharp pointed tip
          const z = -t * length;
          // Smooth aerodynamic rocket-plume profile (slight expansion near nozzle, clean taper to sharp tip)
          const halfW = baseHalfWidth * Math.pow(1 - t, 0.88) * (1 + 0.14 * Math.sin(t * Math.PI));
          // Left (-1) and right (+1) edge vertices along fin
          for (const side of [-1, 1]) {
            const r = side * halfW;
            positions.push(r * cr, r * sr, z);
            uvs.push(side < 0 ? 0 : 1, t);
          }
        }
        for (let iz = 0; iz < segsZ; iz++) {
          const a = vOffset + iz * 2;
          const b = a + 1;
          const c = a + 2;
          const d = a + 3;
          indices.push(a, b, c, b, d, c);
        }
        vOffset += (segsZ + 1) * 2;
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      return geo;
    };

    // Outer 3D Tapered Rocket Shell + Volumetric Crossed Flame Fins (length 1.18m, crisp pointed tip)
    const outerConeGeo = new THREE.ConeGeometry(0.105, 1.18, 16, 10, true);
    outerConeGeo.rotateX(-Math.PI / 2);
    outerConeGeo.translate(0, 0, -1.18 * 0.5);
    const outerFinsGeo = createTaperedFlameFinsGeo(0.112, 1.18, 10);

    // Inner Supersonic Cyan-Blue Mach Shock-Diamond Core Shell + Crossed Core Fins (length 0.68m)
    const innerConeGeo = new THREE.ConeGeometry(0.052, 0.68, 12, 6, true);
    innerConeGeo.rotateX(-Math.PI / 2);
    innerConeGeo.translate(0, 0, -0.68 * 0.5);
    const innerFinsGeo = createTaperedFlameFinsGeo(0.056, 0.68, 8);

    this.exhaustOuterUniforms = {
      uTime: { value: 0 },
      uStrength: { value: 0 },
      uBoostMode: { value: 0 },
    };
    this.exhaustCoreUniforms = {
      uTime: { value: 0 },
      uStrength: { value: 0 },
      uBoostMode: { value: 0 },
    };

    // Outer Volumetric Rocket Plume Shader (view-angle safe so it NEVER fades to a hollow tube from Chase cam!)
    const outerJetMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: this.exhaustOuterUniforms,
      vertexShader: `
        uniform float uTime;
        uniform float uStrength;
        varying vec2 vUv;
        varying vec3 vNormV;
        varying vec3 vViewV;
        void main() {
          vUv = uv;
          float t = uv.y;
          float freq30 = uTime * 188.5; // ~30 Hz rocket jet flutter
          float wave = sin(t * 20.0 - freq30) * 0.008 + cos(uv.x * 12.56 + freq30 * 0.7) * 0.005;
          vec3 displaced = position + normal * (wave * t * (1.0 - t) * 2.0 * (0.6 + 0.4 * uStrength));
          vec4 mv = modelViewMatrix * vec4(displaced, 1.0);
          vNormV = normalize(normalMatrix * normal);
          vViewV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uStrength;
        uniform float uBoostMode;
        varying vec2 vUv;
        varying vec3 vNormV;
        varying vec3 vViewV;
        void main() {
          if (uStrength <= 0.01) discard;
          float t = vUv.y; // 0 = nozzle mouth, 1 = pointed tip
          float scroll = uTime * 188.5;
          // Radial fin/cone softness without grazing-angle blackout from rear Chase camera!
          float edgeSoft = 1.0 - pow(abs(vUv.x * 2.0 - 1.0), 1.85);
          float viewFill = 0.52 + 0.48 * smoothstep(0.02, 0.55, abs(dot(vNormV, vViewV)));
          float tongues = 0.76 + 0.16 * sin(vUv.x * 18.85 + t * 14.0 - scroll * 0.65) + 0.10 * cos(t * 26.0 - scroll);
          float shockDiamonds = 0.74 + 0.36 * pow(max(0.0, sin(t * 22.0 - scroll * 0.45)), 3.0);

          float nozzleIn = smoothstep(0.0, 0.06, t);
          float lengthFade = pow(clamp(1.0 - t, 0.0, 1.0), 1.45);
          float alpha = clamp(nozzleIn * lengthFade * (0.42 + 0.58 * edgeSoft) * viewFill * tongues * uStrength * 0.56, 0.0, 0.82);

          // Rich fiery orange-gold -> deep afterburner orange -> crimson flame tip
          vec3 hotAmber = vec3(1.0, 0.58, 0.06);
          vec3 midOrange = vec3(1.0, 0.28, 0.0);
          vec3 deepRed = vec3(0.92, 0.06, 0.0);
          vec3 baseCol = mix(hotAmber, midOrange, smoothstep(0.05, 0.42, t));
          baseCol = mix(baseCol, deepRed, smoothstep(0.40, 0.94, t));
          float hdrGain = mix(1.85, 2.55, uBoostMode) * shockDiamonds;
          gl_FragColor = vec4(baseCol * hdrGain, alpha);
        }
      `,
    });

    // Inner Supersonic Cyan-Blue Mach Core Shader (dense glowing cyan-blue plasma needle with Mach shock diamonds)
    const innerCoreMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: this.exhaustCoreUniforms,
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uStrength;
        uniform float uBoostMode;
        varying vec2 vUv;
        void main() {
          if (uStrength <= 0.01) discard;
          float t = vUv.y;
          float scroll = uTime * 188.5;
          float radial = 1.0 - pow(abs(vUv.x * 2.0 - 1.0), 1.6);
          float diamonds = 0.65 + 0.58 * pow(max(0.0, sin(t * 28.0 - scroll * 0.50)), 4.0);
          float flicker = 0.90 + 0.10 * sin(t * 16.0 - scroll);
          float lengthFade = pow(clamp(1.0 - t, 0.0, 1.0), 1.25);
          float alpha = clamp(lengthFade * (0.35 + 0.65 * radial) * diamonds * flicker * uStrength * 0.68, 0.0, 0.92);

          // Crisp supersonic white-cyan (#c8f8ff) -> electric cyan (#38c4ff) -> deep Mach blue (#1464ff)
          vec3 whiteCyan = vec3(0.78, 0.97, 1.0);
          vec3 cyanCore = vec3(0.24, 0.80, 1.0);
          vec3 machBlue = vec3(0.08, 0.42, 1.0);
          vec3 col = mix(whiteCyan, cyanCore, smoothstep(0.0, 0.30, t));
          col = mix(col, machBlue, smoothstep(0.28, 0.92, t));
          float hdrGain = mix(2.0, 2.9, uBoostMode) * diamonds;
          gl_FragColor = vec4(col * hdrGain, alpha);
        }
      `,
    });

    for (const side of [-1, 1]) {
      const nozzleGroup = new THREE.Group();
      nozzleGroup.position.set(side * 0.092, 0, 0);
      // Subtle ±2.5 deg outward splay so both twin rocket jets separate cleanly in Chase cam
      nozzleGroup.rotation.y = side * -0.045;

      const outerCone = new THREE.Mesh(outerConeGeo, outerJetMat);
      outerCone.renderOrder = 7;
      const outerFins = new THREE.Mesh(outerFinsGeo, outerJetMat);
      outerFins.renderOrder = 7;

      const innerCone = new THREE.Mesh(innerConeGeo, innerCoreMat);
      innerCone.renderOrder = 8;
      const innerFins = new THREE.Mesh(innerFinsGeo, innerCoreMat);
      innerFins.renderOrder = 8;

      nozzleGroup.add(outerCone, outerFins, innerCone, innerFins);
      this.exhaustFlameGroup.add(nozzleGroup);
    }
    this.exhaustFlameGroup.visible = false;

    // Prandtl-Glauert translucent Mach 1.0+ vapor shockwave cone
    const coneGeo = new THREE.ConeGeometry(2.65, 5.2, 28, 1, true);
    coneGeo.rotateX(Math.PI / 2);
    this.machConeUniforms = {
      uOpacity: { value: 0 },
      uTime: { value: 0 },
    };
    const coneMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: this.machConeUniforms,
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalV;
        varying vec3 vViewDir;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vNormalV = normalize(normalMatrix * normal);
          vViewDir = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform float uOpacity;
        uniform float uTime;
        varying vec2 vUv;
        varying vec3 vNormalV;
        varying vec3 vViewDir;
        void main() {
          if (uOpacity <= 0.005) discard;
          float fresnel = pow(1.0 - abs(dot(vNormalV, vViewDir)), 1.6);
          float lengthFade = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.2, vUv.y);
          float shimmer = 0.85 + 0.15 * sin(vUv.x * 25.0 + uTime * 18.0);
          float alpha = fresnel * lengthFade * shimmer * uOpacity;
          vec3 col = mix(vec3(0.75, 0.94, 1.0), vec3(1.0, 1.0, 1.0), fresnel);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    this.machConeMesh = new THREE.Mesh(coneGeo, coneMat);
    this.machConeMesh.position.set(0, 0.72, -0.35);
    this.machConeMesh.visible = false;
    this.machConeMesh.renderOrder = 7;
    this.chassisGroup.add(this.machConeMesh);
  }

  private buildCockpitInterior(): void {
    // Complete airtight sculpted carbon-fiber & Alcantara cockpit tub (visible strictly in Cockpit view so it blocks ALL GLB front wheel-well gaps!)
    this.cockpitTubGroup.visible = false;
    this.chassisGroup.add(this.cockpitTubGroup);

    const carbonDashMat = new THREE.MeshStandardMaterial({
      color: 0x20242e,
      map: this.textures.carbonMap,
      bumpMap: this.textures.carbonBump,
      bumpScale: 0.002,
      roughness: 0.36,
      metalness: 0.32,
      side: THREE.DoubleSide,
    });
    const alcantaraMat = new THREE.MeshStandardMaterial({
      color: 0x111319,
      roughness: 0.92,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    const trimAccentMat = new THREE.MeshStandardMaterial({
      color: 0xff6b2b,
      roughness: 0.28,
      metalness: 0.45,
    });
    const satinAlloyMat = new THREE.MeshStandardMaterial({
      color: 0x8a92a4,
      roughness: 0.25,
      metalness: 0.85,
    });

    // Strict 4-light budget: omit extra interior PointLight; cockpit carbon/TFT reads cleanly via ambient + self-lit screen!

    // 1. Airtight Full-Width Front Firewall / Footwell Blocker & Tapered Sculpted Alcantara/Carbon Dash Cowl
    const firewall = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.56, 0.14), alcantaraMat);
    firewall.position.set(0, 0.56, 0.8);
    this.cockpitTubGroup.add(firewall);

    // Lower forward dash shelf + angled sculpted carbon trim pad (eliminates flat boxy slab!)
    const upperDeck = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.085, 0.48), alcantaraMat);
    upperDeck.position.set(0, 0.765, 0.63);
    upperDeck.rotation.x = 0.22;
    this.cockpitTubGroup.add(upperDeck);

    const carbonDashPad = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.032, 0.24), carbonDashMat);
    carbonDashPad.position.set(0, 0.805, 0.52);
    carbonDashPad.rotation.x = 0.26;
    this.cockpitTubGroup.add(carbonDashPad);

    // Papaya-Orange contrast stitching strip hugging the contoured Alcantara dash lip
    const stitchLine = new THREE.Mesh(new THREE.BoxGeometry(1.44, 0.007, 0.011), trimAccentMat);
    stitchLine.position.set(0, 0.802, 0.415);
    this.cockpitTubGroup.add(stitchLine);

    // Sculpted side door sills & inner fender shrouds blocking any wheel-arch light leaks
    const leftSill = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.54, 1.38), carbonDashMat);
    leftSill.position.set(0.79, 0.63, 0.28);
    const rightSill = leftSill.clone();
    rightSill.position.x = -0.79;
    this.cockpitTubGroup.add(leftSill, rightSill);

    // Carbon-fiber McLaren MonoCage floating center console spine
    const centerConsole = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.34, 0.92), carbonDashMat);
    centerConsole.position.set(-0.08, 0.58, 0.38);
    centerConsole.rotation.x = 0.22;
    this.cockpitTubGroup.add(centerConsole);

    // Slimmer, wider sculpted dark Alcantara A-pillars cleanly framing outer windshield corners without encroaching on dash
    const pillarGeo = new THREE.BoxGeometry(0.052, 0.68, 0.082);
    const leftPillar = new THREE.Mesh(pillarGeo, alcantaraMat);
    leftPillar.position.set(0.75, 1.04, 0.48);
    leftPillar.rotation.set(-0.78, 0, -0.24);
    const rightPillar = new THREE.Mesh(pillarGeo, alcantaraMat);
    rightPillar.position.set(-0.75, 1.04, 0.48);
    rightPillar.rotation.set(-0.78, 0, 0.24);
    const roofHeader = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.06, 0.14), alcantaraMat);
    roofHeader.position.set(0, 1.28, 0.22);
    this.cockpitTubGroup.add(leftPillar, rightPillar, roofHeader);

    // 2. Driver Instrument Binnacle + 100% Unobstructed Angled Live Real-Time TFT Digital Telemetry Display
    const dashGroup = new THREE.Group();
    dashGroup.position.set(0.28, 0.78, 0.44);
    this.cockpitTubGroup.add(dashGroup);

    // Sleek open-faced woven-carbon binnacle elevated cleanly above the steering yoke rim!
    const binnacleBack = new THREE.Mesh(new THREE.BoxGeometry(0.355, 0.152, 0.022), carbonDashMat);
    binnacleBack.position.set(0, 0.132, 0.015);
    binnacleBack.rotation.x = -0.20;
    const binnacleBrow = new THREE.Mesh(new THREE.BoxGeometry(0.366, 0.014, 0.088), carbonDashMat);
    binnacleBrow.position.set(0, 0.208, -0.02);
    binnacleBrow.rotation.x = 0.08;
    const binnacleSideL = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.148, 0.076), carbonDashMat);
    binnacleSideL.position.set(0.176, 0.132, -0.018);
    const binnacleSideR = binnacleSideL.clone();
    binnacleSideR.position.x = -0.176;
    dashGroup.add(binnacleBack, binnacleBrow, binnacleSideL, binnacleSideR);

    const dCanvas = document.createElement('canvas');
    dCanvas.width = 512;
    dCanvas.height = 256;
    this.dashCanvas = dCanvas;
    this.dashCtx = dCanvas.getContext('2d');
    this.dashTexture = new THREE.CanvasTexture(dCanvas);
    this.dashTexture.colorSpace = THREE.SRGBColorSpace;
    this.dashTexture.anisotropy = 4;

    const screenMat = new THREE.MeshBasicMaterial({ map: this.dashTexture });
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.33, 0.145), screenMat);
    screen.position.set(0, 0.133, -0.004);
    screen.rotation.set(-0.20, Math.PI, 0);
    dashGroup.add(screen);

    // Sculpted carbon steering column shaft
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.038, 0.24, 14), carbonDashMat);
    column.rotation.x = Math.PI / 2 - 0.14;
    column.position.set(0, 0.014, -0.095);
    dashGroup.add(column);

    // 3. Sculpted McLaren P1 GTR F1 Carbon Butterfly Yoke (100% visible in lower third while leaving clean daylight clearance below TFT!)
    this.steeringWheelPivot.position.set(0, 0.026, -0.215);
    this.steeringWheelPivot.rotation.x = -0.16;
    dashGroup.add(this.steeringWheelPivot);

    const gripMat = new THREE.MeshStandardMaterial({
      color: 0x16181f,
      roughness: 0.90,
      metalness: 0.04,
    });
    const leftGrip = new THREE.Mesh(new THREE.CapsuleGeometry(0.021, 0.118, 8, 14), gripMat);
    leftGrip.position.set(0.145, -0.006, 0);
    leftGrip.rotation.z = 0.08;
    const rightGrip = new THREE.Mesh(new THREE.CapsuleGeometry(0.021, 0.118, 8, 14), gripMat);
    rightGrip.position.set(-0.145, -0.006, 0);
    rightGrip.rotation.z = -0.08;

    // Tapered woven carbon F1 faceplate & sculpted upper/lower crossbars
    const centerHub = new THREE.Mesh(new THREE.BoxGeometry(0.245, 0.088, 0.026), carbonDashMat);
    const hubBevel = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.052, 0.03, 18), carbonDashMat);
    hubBevel.rotation.x = Math.PI / 2;
    hubBevel.position.set(0, -0.005, -0.004);

    const topBar = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.265, 12), carbonDashMat);
    topBar.rotation.z = Math.PI / 2;
    topBar.position.set(0, 0.068, 0);
    const bottomBar = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.22, 12), carbonDashMat);
    bottomBar.rotation.z = Math.PI / 2;
    bottomBar.position.set(0, -0.072, 0);

    // Anodized Papaya-Orange 12-o'clock alignment band + DRS & IPAS satin aluminum rotary dials
    const topStripe = new THREE.Mesh(new THREE.CylinderGeometry(0.0145, 0.0145, 0.024, 12), trimAccentMat);
    topStripe.rotation.z = Math.PI / 2;
    topStripe.position.set(0, 0.068, 0);

    const dialGeo = new THREE.CylinderGeometry(0.013, 0.013, 0.016, 14);
    dialGeo.rotateX(Math.PI / 2);
    const leftDial = new THREE.Mesh(dialGeo, trimAccentMat);
    leftDial.position.set(0.076, -0.012, -0.015);
    const rightDial = new THREE.Mesh(dialGeo, satinAlloyMat);
    rightDial.position.set(-0.076, -0.012, -0.015);
    const centerDial = new THREE.Mesh(dialGeo, satinAlloyMat);
    centerDial.position.set(0, -0.028, -0.016);

    // Brushed alloy paddle shifters tucked behind steering spokes
    const paddleGeo = new THREE.BoxGeometry(0.036, 0.082, 0.007);
    const leftPaddle = new THREE.Mesh(paddleGeo, satinAlloyMat);
    leftPaddle.position.set(0.102, 0.012, 0.028);
    const rightPaddle = leftPaddle.clone();
    rightPaddle.position.x = -0.102;

    this.steeringWheelPivot.add(
      leftGrip,
      rightGrip,
      centerHub,
      hubBevel,
      topBar,
      bottomBar,
      topStripe,
      leftDial,
      rightDial,
      centerDial,
      leftPaddle,
      rightPaddle
    );

    // 9 High-Visibility F1 RPM Shift-LEDs cleanly seated across the upper carbon yoke brow
    const ledColors = [
      0x22c55e, 0x22c55e, 0x22c55e,
      0xf59e0b, 0xf59e0b, 0xf59e0b,
      0xef4444, 0xef4444, 0x38bdf8,
    ];
    for (let i = 0; i < 9; i++) {
      const ledMat = new THREE.MeshBasicMaterial({ color: ledColors[i] });
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.007, 0.006), ledMat);
      led.position.set(0.076 - i * 0.019, 0.048, -0.015);
      led.visible = false;
      this.steeringWheelPivot.add(led);
      this.shiftLedMeshes.push(led);
    }
  }

  private redrawCockpitDash(st: VehicleState): void {
    const ctx = this.dashCtx;
    if (!ctx || !this.dashTexture) return;
    const w = 512;
    const h = 256;

    // Deep motorsport OLED dark slate background
    ctx.fillStyle = '#070b14';
    ctx.fillRect(0, 0, w, h);

    // Outer subtle carbon-blue frame border
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.lineWidth = 4;
    ctx.strokeRect(6, 6, w - 12, h - 12);

    // Sweeping segmented LED RPM bar across the top
    const rpmRatio = THREE.MathUtils.clamp((st.rpm - 1200) / 7500, 0, 1);
    const segs = 24;
    const lit = Math.round(rpmRatio * segs);
    const barLeft = 24;
    const barW = w - 48;
    const segW = barW / segs - 4;
    for (let i = 0; i < segs; i++) {
      const on = i < lit;
      if (i >= 20) ctx.fillStyle = on ? '#ef4444' : '#2a1218';
      else if (i >= 14) ctx.fillStyle = on ? '#ff6b2b' : '#2a1c12';
      else ctx.fillStyle = on ? '#22e8ff' : '#112230';
      const segH = 22 + (i / segs) * 14;
      ctx.fillRect(barLeft + i * (segW + 4), 52 - segH, segW, segH);
    }

    // Center hero Gear display box
    ctx.fillStyle = 'rgba(255, 107, 43, 0.14)';
    ctx.fillRect(198, 72, 116, 122);
    ctx.strokeStyle = st.mach >= 1.0 ? '#22e8ff' : '#ff6b2b';
    ctx.lineWidth = 3;
    ctx.strokeRect(198, 72, 116, 122);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 84px monospace';
    ctx.fillText(st.gearLabel, 256, 162);

    // Left readout: Speed (KM/H or Mach)
    ctx.textAlign = 'left';
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText(st.mach >= 1.0 ? `MACH ${st.mach.toFixed(1)}` : 'SPEED KM/H', 26, 102);
    ctx.fillStyle = st.mach >= 1.0 ? '#22e8ff' : '#ffffff';
    ctx.font = 'bold 52px monospace';
    ctx.fillText(String(Math.round(st.speedKmh)), 26, 158);

    // Right readout: Active Wing & Brake Temp
    ctx.textAlign = 'right';
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText('AERO WING', w - 26, 102);
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 40px monospace';
    ctx.fillText(`${Math.round(st.wingAngleDeg)}°`, w - 26, 146);

    ctx.fillStyle = st.brakeTemp > 0.35 ? '#fb923c' : '#94a3b8';
    ctx.font = 'bold 18px monospace';
    ctx.fillText(`BRK ${Math.round(st.brakeTemp * 100)}%`, w - 26, 182);

    // Bottom status bar (DRIFT / IPAS BOOST / MCLAREN P1 GTR)
    ctx.fillStyle = '#111827';
    ctx.fillRect(16, 206, w - 32, 34);
    ctx.textAlign = 'center';
    ctx.font = 'bold 20px sans-serif';
    if (st.isDrifting) {
      ctx.fillStyle = '#fbbf24';
      ctx.fillText(`DRIFT ACTIVE · SLIP ${Math.round(Math.abs(THREE.MathUtils.radToDeg(st.driftAngle)))}°`, 256, 230);
    } else if (st.boostActive) {
      ctx.fillStyle = '#22e8ff';
      ctx.fillText('IPAS MACH BOOST ENGAGED', 256, 230);
    } else {
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(`MCLAREN P1 GTR · ${Math.round(st.rpm)} RPM`, 256, 230);
    }

    this.dashTexture.needsUpdate = true;
  }

  private buildFallbackSilhouette(): THREE.Group {
    const g = new THREE.Group();
    const bodyMat = new THREE.MeshPhysicalMaterial({
      color: 0xc81022,
      metalness: 0.66,
      roughness: 0.14,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
    });
    const carbonMat = new THREE.MeshStandardMaterial({
      color: 0x16181f,
      map: this.textures.carbonMap,
      roughness: 0.36,
      metalness: 0.35,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x0b1018,
      roughness: 0.08,
      metalness: 0.2,
      transparent: true,
      opacity: 0.65,
    });
    const hull = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.48, 4.45), bodyMat);
    hull.position.y = 0.52;
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.38, 1.95), glassMat);
    canopy.position.set(0, 0.92, -0.05);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.06, 0.36), carbonMat);
    wing.position.set(0, 1.02, -2.02);
    g.add(hull, canopy, wing);
    return g;
  }

  public async loadModel(onProgress?: (pct: number) => void): Promise<void> {
    const loader = new GLTFLoader();
    try {
      await MeshoptDecoder.ready;
      loader.setMeshoptDecoder(MeshoptDecoder);
      const gltf = await new Promise<any>((resolve, reject) => {
        loader.load(
          '/models/mclaren_p1/mclaren_p1.glb',
          resolve,
          (evt) => {
            if (evt.total > 0 && onProgress) {
              onProgress(Math.min(99, Math.round((evt.loaded / evt.total) * 100)));
            }
          },
          reject
        );
      });

      this.assembleFromGltf(gltf.scene);
      this.loadedRealModel = true;
      if (this.fallbackGroup) {
        this.fallbackGroup.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const m = obj as THREE.Mesh;
            m.geometry?.dispose();
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            mats.forEach((mat) => mat?.dispose());
          }
        });
        this.chassisGroup.remove(this.fallbackGroup);
        this.fallbackGroup = null;
      }
      this.setShellVisible(true);
      this.disableFrustumCulling(this.root);
      onProgress?.(100);
    } catch (err) {
      console.warn('GLTF load fallback active:', err);
      if (this.fallbackGroup) {
        this.fallbackGroup.visible = true;
      }
      this.setShellVisible(true);
      this.disableFrustumCulling(this.root);
      onProgress?.(100);
    }
  }

  private assembleFromGltf(gltfScene: THREE.Group): void {
    // CRITICAL FIX: Temporarily detach & zero root/chassis transforms during assembly!
    // Otherwise, when GLTF finishes loading after spawning at a distant biome (e.g. z = -268 or y = 17m)
    // or while already driving, world-space Box3 checks in rigActiveWingFromGltf / rigWheelsFromGltf
    // mistakenly classify the entire car body as the rear wing or miss the wheels completely!
    const savedParent = this.root.parent;
    const savedRootPos = this.root.position.clone();
    const savedRootQuat = this.root.quaternion.clone();
    const savedChassisPos = this.chassisGroup.position.clone();
    const savedChassisRot = this.chassisGroup.rotation.clone();

    if (savedParent) {
      savedParent.remove(this.root);
    }
    this.root.position.set(0, 0, 0);
    this.root.quaternion.identity();
    this.chassisGroup.position.set(0, 0, 0);
    this.chassisGroup.rotation.set(0, 0, 0);
    this.root.updateMatrixWorld(true);

    // 1. Hide invisible Blender blueprint backdrop planes (node named with alpha=0 materials 0..3)
    const toRemove: THREE.Object3D[] = [];
    gltfScene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const mat = mesh.material as THREE.MeshStandardMaterial;
        if (mat && mat.transparent && mat.opacity === 0) {
          toRemove.push(mesh);
        }
      }
    });
    toRemove.forEach((m) => m.removeFromParent());

    // 2. Normalize scale & ground exact tire bottom onto y = 0
    // From our GLTF inspection: raw width ~401.6 units, length ~935.3 units, tire bottom y = -114.37.
    // Scale 0.005 -> exact real McLaren P1 GTR dimensions (2.01m wide, 4.68m long, 1.16m tall).
    const modelWrapper = new THREE.Group();
    const MODEL_SCALE = 0.005;
    gltfScene.scale.setScalar(MODEL_SCALE);
    gltfScene.updateMatrixWorld(true);

    // Measure actual post-scale bounding box of the real car
    const box = new THREE.Box3().setFromObject(gltfScene);
    const center = box.getCenter(new THREE.Vector3());
    gltfScene.position.set(-center.x, -box.min.y, -center.z);
    gltfScene.updateMatrixWorld(true);
    modelWrapper.add(gltfScene);
    this.chassisGroup.add(modelWrapper);
    modelWrapper.updateMatrixWorld(true);

    // 3. Upgrade materials for golden-hour PBR photorealism (full painted bodywork, GTR stripes, carbon aero, glowing rotors, LEDs)
    const paintMatMap = new Map<THREE.Material, THREE.MeshPhysicalMaterial>();
    const accentMatMap = new Map<THREE.Material, THREE.MeshPhysicalMaterial>();
    const carbonMatMap = new Map<THREE.Material, THREE.MeshPhysicalMaterial>();
    const brakeMatMap = new Map<THREE.Material, THREE.MeshStandardMaterial>();
    const tailMatMap = new Map<THREE.Material, THREE.MeshStandardMaterial>();
    const glassMatMap = new Map<THREE.Material, THREE.MeshPhysicalMaterial>();

    // Exact outer sculpted bodywork panel materials in the McLaren P1 GTR GLTF
    // (.001 hood/front, .002 rear fenders/sides, .003 rear deck/haunches, .006 dihedral doors, .009 upper fenders/roof, .013 roof panel, .020 front clamshell)
    const BODY_PANEL_MAT_SUFFIXES = ['.001', '.002', '.003', '.006', '.009', '.013', '.020'];

    gltfScene.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      mesh.castShadow = !this.isSoftwareGl;
      mesh.receiveShadow = !this.isSoftwareGl;

      const orig = mesh.material as THREE.MeshStandardMaterial;
      if (!orig) return;
      const name = (orig.name || '').toLowerCase();
      const meshName = (mesh.name || '').toLowerCase();

      // Fix max anisotropy on existing GLTF textures
      if (orig.map) {
        orig.map.colorSpace = THREE.SRGBColorSpace;
        orig.map.anisotropy = 8;
      }

      // A) Cross-Drilled Carbon-Ceramic Brake Discs (material .021 on wheel rotor meshes)
      if (name.includes('.021')) {
        // Auto-detect the two largest local axes (the actual rotor face plane!) so radial cross-drilled UVs are 100% concentric!
        const rGeo = mesh.geometry as THREE.BufferGeometry;
        if (rGeo && rGeo.attributes.position) {
          rGeo.computeBoundingBox();
          const bb = rGeo.boundingBox;
          if (bb) {
            const cx = (bb.min.x + bb.max.x) * 0.5;
            const cy = (bb.min.y + bb.max.y) * 0.5;
            const cz = (bb.min.z + bb.max.z) * 0.5;
            const sx = bb.max.x - bb.min.x;
            const sy = bb.max.y - bb.min.y;
            const sz = bb.max.z - bb.min.z;
            const pAttr = rGeo.attributes.position;
            const uvs = new Float32Array(pAttr.count * 2);

            // Pick the two axes with largest span (orthogonal to the axle thickness axis)
            const useXY = sz <= sx && sz <= sy;
            const useXZ = !useXY && sy <= sx && sy <= sz;
            const rad = useXY
              ? Math.max(sx, sy, 0.01) * 0.5
              : useXZ
                ? Math.max(sx, sz, 0.01) * 0.5
                : Math.max(sy, sz, 0.01) * 0.5;

            for (let vi = 0; vi < pAttr.count; vi++) {
              const px = (pAttr.getX(vi) - cx) / rad;
              const py = (pAttr.getY(vi) - cy) / rad;
              const pz = (pAttr.getZ(vi) - cz) / rad;
              const a = useXY ? px : useXZ ? px : pz;
              const b = useXY ? py : useXZ ? pz : py;
              uvs[vi * 2] = 0.5 + a * 0.48;
              uvs[vi * 2 + 1] = 0.5 + b * 0.48;
            }
            rGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
          }
        }

        let bm = brakeMatMap.get(orig);
        if (!bm) {
          bm = new THREE.MeshStandardMaterial({
            color: 0xbec4cf,
            map: this.textures.brakeDiscMap,
            emissiveMap: this.textures.brakeDiscMap,
            metalness: 0.72,
            roughness: 0.36,
            emissive: new THREE.Color(0xff3c00),
            emissiveIntensity: 0,
          });
          brakeMatMap.set(orig, bm);
          this.brakeDiscMaterials.push(bm);
        }
        mesh.material = bm;
        return;
      }

      // B) Taillights (material .030 — McLaren P1 signature curved crimson LED blade: HDR 4.0+ idle -> blazing scarlet brake!)
      if (name.includes('.030') || (orig.emissive && orig.emissive.r > 0.15 && orig.emissive.g < 0.1)) {
        let tm = tailMatMap.get(orig);
        if (!tm) {
          tm = new THREE.MeshStandardMaterial({
            color: 0x050000,
            emissive: new THREE.Color(0xff0018),
            emissiveIntensity: 4.5,
            roughness: 0.06,
            metalness: 0.08,
            envMapIntensity: 0.45,
          });
          tailMatMap.set(orig, tm);
          this.taillightMaterials.push(tm);
        }
        mesh.material = tm;
        return;
      }

      // C) Headlights / DRLs (materials .031 & .033 — crisp xenon projector optics & boomerang DRL blades)
      if (name.includes('.031') || name.includes('.033') || (orig.emissive && orig.emissive.r > 0.8 && orig.emissive.b > 0.8)) {
        const hm = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          emissive: new THREE.Color(0xeaf6ff),
          emissiveIntensity: 4.5,
          roughness: 0.05,
          metalness: 0.1,
          envMapIntensity: 1.7,
        });
        this.headlightMaterials.push(hm);
        mesh.material = hm;
        return;
      }

      // D) Windshield / Side Glass / Headlight Lens (materials .004, .018, .011, or Vert.001/Vert.019)
      if (
        name.includes('.004') ||
        name.includes('.018') ||
        name.includes('.011') ||
        meshName.includes('vert.001') ||
        meshName.includes('vert.019') ||
        meshName.includes('vert.009')
      ) {
        let gm = glassMatMap.get(orig);
        if (!gm) {
          gm = new THREE.MeshPhysicalMaterial({
            color: 0x060a12,
            metalness: 0.14,
            roughness: 0.03,
            clearcoat: 1.0,
            clearcoatRoughness: 0.02,
            reflectivity: 1.0,
            ior: 1.52,
            transparent: true,
            opacity: 0.56,
            depthWrite: false,
            envMapIntensity: 2.0,
          });
          glassMatMap.set(orig, gm);
          this.glassMaterials.push(gm);
        }
        mesh.material = gm;
        mesh.renderOrder = 3;
        return;
      }

      // E) GTR Livery Accent Stripes & Calipers (original deep violet [0.3, 0, 0.7] materials)
      const isOriginalViolet =
        orig.color && orig.color.b > 0.45 && orig.color.r > 0.15 && orig.color.g < 0.12;
      if (isOriginalViolet) {
        let am = accentMatMap.get(orig);
        if (!am) {
          am = new THREE.MeshPhysicalMaterial({
            color: new THREE.Color(0x16181f), // Stealth satin charcoal-black GTR stripe for Corsa Red
            metalness: 0.5,
            roughness: 0.22,
            clearcoat: 1.0,
            clearcoatRoughness: 0.04,
            envMapIntensity: 1.5,
          });
          accentMatMap.set(orig, am);
          this.accentMaterials.push(am);
        }
        mesh.material = am;
        return;
      }

      // F) Tire Rubber (Material.005 / Material.006 / Material.007 — high-roughness matte track rubber)
      if (name.includes('material.005') || name.includes('material.006') || name.includes('material.007')) {
        orig.roughness = 0.86;
        orig.metalness = 0.04;
        orig.envMapIntensity = 0.35;
        return;
      }

      // G) Full Sculpted Outer Painted Bodywork (Forza Horizon automotive metallic-flake clearcoat!)
      const isBodyPanel =
        !orig.map &&
        !name.includes('material.') &&
        BODY_PANEL_MAT_SUFFIXES.some((sfx) => name.endsWith(sfx));
      if (isBodyPanel) {
        let pm = paintMatMap.get(orig);
        if (!pm) {
          pm = new THREE.MeshPhysicalMaterial({
            color: new THREE.Color(0xd91a2a), // Vivid Corsa Red Forza dual-layer metallic automotive clearcoat
            metalness: 0.76,
            roughness: 0.16,
            clearcoat: 1.0,
            clearcoatRoughness: 0.04,
            reflectivity: 1.0,
            ior: 1.54,
            envMapIntensity: 1.7,
          });
          paintMatMap.set(orig, pm);
          this.paintMaterials.push(pm);
        }
        mesh.material = pm;
        return;
      }

      // H) Exposed Carbon-Fiber Aero (front splitter, rear wing, mirrors, door frame, rear diffuser, roof snorkel)
      if (!orig.map && orig.color && orig.color.r < 0.18 && orig.color.g < 0.18 && orig.color.b < 0.18) {
        let cm = carbonMatMap.get(orig);
        if (!cm) {
          cm = new THREE.MeshPhysicalMaterial({
            color: 0xffffff,
            map: this.textures.carbonMap,
            bumpMap: this.textures.carbonBump,
            bumpScale: 0.003,
            metalness: 0.36,
            roughness: 0.24,
            clearcoat: 1.0,
            clearcoatRoughness: 0.06,
            envMapIntensity: 1.55,
          });
          carbonMatMap.set(orig, cm);
          this.carbonMaterials.push(cm);
        }
        mesh.material = cm;
      } else {
        // Forged metallic wheels, center-lock hubs, titanium exhausts & machined trim
        orig.roughness = Math.min(orig.roughness ?? 0.28, 0.22);
        orig.metalness = Math.max(orig.metalness ?? 0.72, 0.88);
        orig.envMapIntensity = 1.65;
      }
    });

    // 3b. Bake a lightweight instancing-ready Real McLaren P1 GTR template for rival competitors
    // BEFORE reparenting player wheels/wing/doors so every rival shares the exact sculpted outer shell!
    this.rivalTemplate = this.buildRivalTemplateFromGltf(gltfScene);

    // 4. Rig Articulated Wheels (FL, FR, RL, RR) from exact world bounding-box centers
    this.rigWheelsFromGltf(gltfScene);

    // 5. Rig Active Rear Wing (nodes whose bbox center is rear high z < -1.8, y > 0.8)
    this.rigActiveWingFromGltf(gltfScene);

    // 6. Rig Left & Right Dihedral Doors by splitting symmetric door/window/mirror meshes cleanly at x = 0
    this.rigDihedralDoorsFromGltf(gltfScene);

    // Disable frustum culling across all rigged sub-meshes so no panel can ever vanish on extreme pitch/jumps
    this.disableFrustumCulling(this.root);

    // Restore root & chassis transforms cleanly back into the active world scene
    this.root.position.copy(savedRootPos);
    this.root.quaternion.copy(savedRootQuat);
    this.chassisGroup.position.copy(savedChassisPos);
    this.chassisGroup.rotation.copy(savedChassisRot);
    if (savedParent) {
      savedParent.add(this.root);
    }
    this.root.updateMatrixWorld(true);
  }

  private buildRivalTemplateFromGltf(gltfScene: THREE.Group): McLarenRivalTemplate | null {
    const objectsNode = gltfScene.getObjectByName('OBJECTS');
    const wheelNodeSet = new Set<THREE.Object3D>();
    const wheelSlots = [
      { xSign: 1, zSign: 1 },
      { xSign: -1, zSign: 1 },
      { xSign: 1, zSign: -1 },
      { xSign: -1, zSign: -1 },
    ];
    const slotBoxes = wheelSlots.map(() => new THREE.Box3());

    this.chassisGroup.updateMatrixWorld(true);
    const chassisInv = this.chassisGroup.matrixWorld.clone().invert();
    const tmpBox = new THREE.Box3();
    const tmpCenter = new THREE.Vector3();
    const tmpSize = new THREE.Vector3();

    // Identify the 16 high-poly wheel-corner child nodes (~100k tris) to swap for lightweight 4-wheel meshes on rivals
    if (objectsNode) {
      for (const child of objectsNode.children) {
        tmpBox.setFromObject(child);
        if (tmpBox.isEmpty()) continue;
        tmpBox.getCenter(tmpCenter);
        tmpBox.getSize(tmpSize);
        if (Math.abs(tmpCenter.x) > 0.55 && tmpSize.x < 0.65 && tmpCenter.y < 0.65) {
          wheelNodeSet.add(child);
          const xSign = tmpCenter.x >= 0 ? 1 : -1;
          const zSign = tmpCenter.z >= 0 ? 1 : -1;
          const idx = wheelSlots.findIndex((s) => s.xSign === xSign && s.zSign === zSign);
          if (idx !== -1 && !child.name.startsWith('Object_37')) {
            slotBoxes[idx].expandByObject(child);
          }
        }
      }
    }

    const wheelCenters: THREE.Vector3[] = slotBoxes.map((b, idx) => {
      if (!b.isEmpty()) {
        const wc = b.getCenter(new THREE.Vector3());
        return wc.applyMatrix4(chassisInv);
      }
      return new THREE.Vector3(
        wheelSlots[idx].xSign * 0.78,
        0.33,
        wheelSlots[idx].zSign > 0 ? 1.24 : -1.42
      );
    });

    const isInsideWheelNode = (obj: THREE.Object3D): boolean => {
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        if (wheelNodeSet.has(cur)) return true;
        cur = cur.parent;
      }
      return false;
    };

    const paintSet = new Set<THREE.Material>(this.paintMaterials);
    const carbonSet = new Set<THREE.Material>(this.carbonMaterials);
    const glassSet = new Set<THREE.Material>(this.glassMaterials);
    const tailSet = new Set<THREE.Material>(this.taillightMaterials);
    const headSet = new Set<THREE.Material>(this.headlightMaterials);

    const paintChunks: THREE.BufferGeometry[] = [];
    const carbonChunks: THREE.BufferGeometry[] = [];
    const glassChunks: THREE.BufferGeometry[] = [];
    const tailChunks: THREE.BufferGeometry[] = [];
    const headChunks: THREE.BufferGeometry[] = [];
    const trimChunks: THREE.BufferGeometry[] = [];

    const toLocal = new THREE.Matrix4();
    gltfScene.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      if (isInsideWheelNode(obj)) return;
      const mesh = obj as THREE.Mesh;
      const geom = mesh.geometry as THREE.BufferGeometry;
      if (!geom || !geom.attributes.position) return;

      const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      if (!mat) return;

      // Normalize attributes to Float32 (position, normal, uv) in grounded chassis-local space for clean mergeGeometries
      // (Handles Meshopt-quantized Int16/Uint16/Int8 attributes cleanly via BufferAttribute.getX/Y/Z dequantization!)
      const toFloat32Attr = (
        attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
        itemSize: number
      ): THREE.Float32BufferAttribute => {
        if (attr instanceof THREE.BufferAttribute && attr.array instanceof Float32Array && !attr.normalized) {
          return attr.clone() as THREE.Float32BufferAttribute;
        }
        const count = attr.count;
        const out = new Float32Array(count * itemSize);
        for (let i = 0; i < count; i++) {
          const base = i * itemSize;
          out[base] = attr.getX(i);
          if (itemSize > 1) out[base + 1] = attr.getY(i);
          if (itemSize > 2) out[base + 2] = attr.getZ(i);
        }
        return new THREE.Float32BufferAttribute(out, itemSize);
      };

      const src = geom.index ? geom.toNonIndexed() : geom.clone();
      toLocal.copy(chassisInv).multiply(mesh.matrixWorld);
      src.applyMatrix4(toLocal);

      const clean = new THREE.BufferGeometry();
      clean.setAttribute('position', toFloat32Attr(src.attributes.position, 3));
      if (src.attributes.normal) {
        clean.setAttribute('normal', toFloat32Attr(src.attributes.normal, 3));
      } else {
        clean.computeVertexNormals();
      }
      if (src.attributes.uv) {
        clean.setAttribute('uv', toFloat32Attr(src.attributes.uv, 2));
      } else {
        clean.setAttribute(
          'uv',
          new THREE.Float32BufferAttribute(new Float32Array(src.attributes.position.count * 2), 2)
        );
      }
      src.dispose();

      if (paintSet.has(mat)) {
        paintChunks.push(clean);
      } else if (carbonSet.has(mat)) {
        carbonChunks.push(clean);
      } else if (glassSet.has(mat)) {
        glassChunks.push(clean);
      } else if (tailSet.has(mat)) {
        tailChunks.push(clean);
      } else if (headSet.has(mat)) {
        headChunks.push(clean);
      } else {
        trimChunks.push(clean);
      }
    });

    const mergeOrEmpty = (chunks: THREE.BufferGeometry[]): THREE.BufferGeometry => {
      if (chunks.length === 0) {
        const empty = new THREE.BufferGeometry();
        empty.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
        empty.setAttribute('normal', new THREE.Float32BufferAttribute([], 3));
        empty.setAttribute('uv', new THREE.Float32BufferAttribute([], 2));
        return empty;
      }
      const merged = mergeGeometries(chunks, false);
      chunks.forEach((c) => c.dispose());
      return merged ?? new THREE.BufferGeometry();
    };

    const paintGeo = mergeOrEmpty(paintChunks);
    const carbonGeo = mergeOrEmpty(carbonChunks);
    const glassGeo = mergeOrEmpty(glassChunks);
    const tailLightGeo = mergeOrEmpty(tailChunks);
    const headLightGeo = mergeOrEmpty(headChunks);
    const trimGeo = mergeOrEmpty(trimChunks);

    return {
      paintGeo,
      carbonGeo,
      glassGeo,
      tailLightGeo,
      headLightGeo,
      trimGeo,
      wheelCenters,
      dispose: () => {
        paintGeo.dispose();
        carbonGeo.dispose();
        glassGeo.dispose();
        tailLightGeo.dispose();
        headLightGeo.dispose();
        trimGeo.dispose();
      },
    };
  }

  private rigWheelsFromGltf(gltfScene: THREE.Group): void {
    // Identify the 4 wheel assembly groups by exact spatial bounds in chassisGroup space:
    // Each wheel sits around (|x| ~ 0.65..0.95, y ~ 0..0.68, |z| ~ 0.9..1.8)
    const wheelSlots = [
      { key: 'FL', xSign: 1, zSign: 1, isFront: true },
      { key: 'FR', xSign: -1, zSign: 1, isFront: true },
      { key: 'RL', xSign: 1, zSign: -1, isFront: false },
      { key: 'RR', xSign: -1, zSign: -1, isFront: false },
    ];

    const slotBuckets: Array<{ spinObjs: THREE.Object3D[]; caliperObjs: THREE.Object3D[] }> =
      wheelSlots.map(() => ({ spinObjs: [], caliperObjs: [] }));

    // Direct children of OBJECTS node hold each wheel's tire, rim, hub, rotor, and caliper (`Object_37*`)
    const objectsNode = gltfScene.getObjectByName('OBJECTS');
    if (!objectsNode) return;

    const tmpBox = new THREE.Box3();
    const tmpCenter = new THREE.Vector3();
    const tmpSize = new THREE.Vector3();

    const children = [...objectsNode.children];
    for (const child of children) {
      tmpBox.setFromObject(child);
      if (tmpBox.isEmpty()) continue;
      tmpBox.getCenter(tmpCenter);
      tmpBox.getSize(tmpSize);

      // A wheel-corner component is strictly on one side (|center.x| > 0.55) and compact (size.x < 0.6)
      if (Math.abs(tmpCenter.x) > 0.55 && tmpSize.x < 0.65 && tmpCenter.y < 0.65) {
        const xSign = tmpCenter.x >= 0 ? 1 : -1;
        const zSign = tmpCenter.z >= 0 ? 1 : -1;
        const slotIdx = wheelSlots.findIndex((s) => s.xSign === xSign && s.zSign === zSign);
        if (slotIdx !== -1) {
          if (child.name.startsWith('Object_37')) {
            slotBuckets[slotIdx].caliperObjs.push(child);
          } else {
            slotBuckets[slotIdx].spinObjs.push(child);
          }
        }
      }
    }

    this.chassisGroup.updateMatrixWorld(true);
    for (let i = 0; i < wheelSlots.length; i++) {
      const bucket = slotBuckets[i];
      if (bucket.spinObjs.length === 0) continue;

      // Compute true axle center from the tire/rim objects
      const wheelBox = new THREE.Box3();
      bucket.spinObjs.forEach((o) => wheelBox.expandByObject(o));
      const worldCenter = wheelBox.getCenter(new THREE.Vector3());
      const localCenter = this.root.worldToLocal(worldCenter.clone());

      const suspensionGroup = new THREE.Group();
      suspensionGroup.position.copy(localCenter);
      // Wheels attach to root (road plane) rather than chassisGroup so tires stay glued while body pitches/heaves!
      this.root.add(suspensionGroup);

      const steerGroup = new THREE.Group();
      suspensionGroup.add(steerGroup);

      const spinGroup = new THREE.Group();
      steerGroup.add(spinGroup);

      suspensionGroup.updateMatrixWorld(true);

      // Reparent spinning wheel parts (tire + rim + center lock + brake rotor) while preserving world transform
      for (const obj of bucket.spinObjs) {
        spinGroup.attach(obj);
      }
      // Reparent brake calipers to steerGroup (so they steer with front knuckles & bounce with suspension, but never spin!)
      for (const cal of bucket.caliperObjs) {
        steerGroup.attach(cal);
      }

      this.wheels.push({
        suspensionGroup,
        steerGroup,
        spinGroup,
        baseLocalPos: localCenter.clone(),
        isFront: wheelSlots[i].isFront,
      });
    }
  }

  private rigActiveWingFromGltf(gltfScene: THREE.Group): void {
    const objectsNode = gltfScene.getObjectByName('OBJECTS');
    if (!objectsNode) return;

    const wingParts: THREE.Object3D[] = [];
    const tmpBox = new THREE.Box3();
    const tmpCenter = new THREE.Vector3();
    const tmpSize = new THREE.Vector3();

    for (const child of [...objectsNode.children]) {
      tmpBox.setFromObject(child);
      if (tmpBox.isEmpty()) continue;
      tmpBox.getCenter(tmpCenter);
      tmpBox.getSize(tmpSize);

      // Rear wing blade + endplates sit at the very back (z < -1.8) and high (y > 0.78), spanning wide (>1.6m)
      if (tmpCenter.z < -1.8 && tmpCenter.y > 0.78 && tmpSize.x > 1.6) {
        wingParts.push(child);
      }
    }

    if (wingParts.length === 0) return;
    const wingBox = new THREE.Box3();
    wingParts.forEach((p) => wingBox.expandByObject(p));
    const wingWorldCenter = wingBox.getCenter(new THREE.Vector3());
    // Hinge slightly forward and below center so airbrake pitches trailing edge UP cleanly
    wingWorldCenter.z += 0.1;
    wingWorldCenter.y -= 0.04;

    const localPivot = this.chassisGroup.worldToLocal(wingWorldCenter.clone());
    this.wingPivot.position.copy(localPivot);
    this.wingPivot.userData.baseY = localPivot.y;
    this.chassisGroup.add(this.wingPivot);
    this.wingPivot.updateMatrixWorld(true);

    for (const p of wingParts) {
      this.wingPivot.attach(p);
    }
  }

  private rigDihedralDoorsFromGltf(gltfScene: THREE.Group): void {
    const objectsNode = gltfScene.getObjectByName('OBJECTS');
    if (!objectsNode) return;

    // Complete butterfly dihedral door assembly: sculpted door skin (Vert.012), side window glass (Vert.019),
    // carbon door frame (Vert.020), and door-mounted side mirrors (Vert.029)
    const doorNodeNames = new Set(['Vert.012', 'Vert.019', 'Vert.020', 'Vert.029']);
    const targetMeshes: THREE.Mesh[] = [];

    for (const child of objectsNode.children) {
      if (doorNodeNames.has(child.name)) {
        child.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) {
            targetMeshes.push(o as THREE.Mesh);
          }
        });
      }
    }
    if (targetMeshes.length === 0) return;

    // Authentic McLaren P1 A-pillar dihedral hinge positions in chassisGroup local space
    this.leftDoorPivot.position.set(0.74, 0.56, 0.82);
    this.rightDoorPivot.position.set(-0.74, 0.56, 0.82);
    this.chassisGroup.add(this.leftDoorPivot, this.rightDoorPivot);
    this.chassisGroup.updateMatrixWorld(true);

    const chassisInv = this.chassisGroup.matrixWorld.clone().invert();
    const vA = new THREE.Vector3();
    const vB = new THREE.Vector3();
    const vC = new THREE.Vector3();

    for (const mesh of targetMeshes) {
      const geom = mesh.geometry as THREE.BufferGeometry;
      if (!geom || !geom.attributes.position) continue;

      mesh.updateMatrixWorld(true);
      const toChassis = chassisInv.clone().multiply(mesh.matrixWorld);
      const nonIndexed = geom.index ? geom.toNonIndexed() : geom.clone();
      nonIndexed.applyMatrix4(toChassis);

      const pos = nonIndexed.attributes.position;
      const norm = nonIndexed.attributes.normal;
      const uv = nonIndexed.attributes.uv;

      const leftPos: number[] = [];
      const leftNorm: number[] = [];
      const leftUv: number[] = [];
      const rightPos: number[] = [];
      const rightNorm: number[] = [];
      const rightUv: number[] = [];

      for (let i = 0; i < pos.count; i += 3) {
        vA.fromBufferAttribute(pos, i);
        vB.fromBufferAttribute(pos, i + 1);
        vC.fromBufferAttribute(pos, i + 2);
        const cx = (vA.x + vB.x + vC.x) / 3;
        const isLeft = cx >= 0;

        const targetP = isLeft ? leftPos : rightPos;
        const targetN = isLeft ? leftNorm : rightNorm;
        const targetU = isLeft ? leftUv : rightUv;

        for (let k = 0; k < 3; k++) {
          targetP.push(pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k));
          if (norm) targetN.push(norm.getX(i + k), norm.getY(i + k), norm.getZ(i + k));
          if (uv) targetU.push(uv.getX(i + k), uv.getY(i + k));
        }
      }

      const buildHalf = (
        pArr: number[],
        nArr: number[],
        uArr: number[],
        pivot: THREE.Group
      ) => {
        if (pArr.length === 0) return;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pArr, 3));
        if (nArr.length) g.setAttribute('normal', new THREE.Float32BufferAttribute(nArr, 3));
        else g.computeVertexNormals();
        if (uArr.length) g.setAttribute('uv', new THREE.Float32BufferAttribute(uArr, 2));
        // Shift vertices into pivot-local space
        g.translate(-pivot.position.x, -pivot.position.y, -pivot.position.z);

        const m = new THREE.Mesh(g, mesh.material);
        m.castShadow = mesh.castShadow;
        m.receiveShadow = mesh.receiveShadow;
        m.renderOrder = mesh.renderOrder;
        pivot.add(m);
      };

      buildHalf(leftPos, leftNorm, leftUv, this.leftDoorPivot);
      buildHalf(rightPos, rightNorm, rightUv, this.rightDoorPivot);

      // Hide original symmetric mesh now replaced by articulated left/right doors
      mesh.visible = false;
      nonIndexed.dispose();
    }
  }

  public setPaintFinish(finish: PaintFinish): void {
    const recipes: Record<
      Exclude<PaintFinish, 'carbon'>,
      {
        hex: number;
        accentHex: number;
        metalness: number;
        roughness: number;
        clearcoatRoughness: number;
        env: number;
      }
    > = {
      red: { hex: 0xd91a2a, accentHex: 0x181b22, metalness: 0.76, roughness: 0.16, clearcoatRoughness: 0.04, env: 1.7 },
      volcano: { hex: 0xf46512, accentHex: 0x181b22, metalness: 0.78, roughness: 0.16, clearcoatRoughness: 0.04, env: 1.72 },
      white: { hex: 0xf4f5f7, accentHex: 0x1a1d24, metalness: 0.36, roughness: 0.14, clearcoatRoughness: 0.04, env: 1.68 },
      cobalt: { hex: 0x166ce0, accentHex: 0xeaf0f7, metalness: 0.78, roughness: 0.15, clearcoatRoughness: 0.04, env: 1.74 },
      emerald: { hex: 0x0b6b42, accentHex: 0xf59e0b, metalness: 0.78, roughness: 0.16, clearcoatRoughness: 0.04, env: 1.7 },
      amethyst: { hex: 0x5c20b8, accentHex: 0xf97316, metalness: 0.78, roughness: 0.15, clearcoatRoughness: 0.04, env: 1.7 },
    };

    for (const mat of this.paintMaterials) {
      if (finish === 'carbon') {
        mat.color.setHex(0xffffff);
        mat.map = this.textures.carbonMap;
        mat.bumpMap = this.textures.carbonBump;
        mat.bumpScale = 0.003;
        mat.metalness = 0.4;
        mat.roughness = 0.18;
        mat.clearcoat = 1.0;
        mat.clearcoatRoughness = 0.04;
        mat.envMapIntensity = 1.7;
      } else {
        const r = recipes[finish];
        mat.color.setHex(r.hex);
        mat.map = null;
        mat.bumpMap = null;
        mat.metalness = r.metalness;
        mat.roughness = r.roughness;
        mat.clearcoat = 1.0;
        mat.clearcoatRoughness = r.clearcoatRoughness;
        mat.envMapIntensity = r.env;
      }
      mat.needsUpdate = true;
    }

    const accentHex = finish === 'carbon' ? 0xf97316 : recipes[finish].accentHex;
    for (const am of this.accentMaterials) {
      am.color.setHex(accentHex);
      am.needsUpdate = true;
    }
  }

  public setCsmActive(active: boolean): void {
    this.csmActive = active;
  }

  public setTimeOfDay(tod: 'morning' | 'noon' | 'sunset' | 'night'): void {
    this.currentTod = tod;
    this.applyHeadlightVisuals();
  }

  public setJungleShade(inJungle: boolean): void {
    if (this.inJungleShade !== inJungle) {
      this.inJungleShade = inJungle;
      this.applyHeadlightVisuals();
    }
  }

  public toggleHeadlights(): boolean {
    const next = !this.isHeadlightsOn();
    this.headlightsManualOverride = next;
    this.applyHeadlightVisuals();
    return next;
  }

  public resetHeadlightsAuto(): void {
    this.headlightsManualOverride = null;
    this.applyHeadlightVisuals();
  }

  public isHeadlightsOn(): boolean {
    if (this.headlightsManualOverride !== null) {
      return this.headlightsManualOverride;
    }
    return this.currentTod === 'night' || this.currentTod === 'sunset' || this.inJungleShade;
  }

  private applyHeadlightVisuals(): void {
    const on = this.isHeadlightsOn();
    this.headlightsActive = on;
    const isNight = this.currentTod === 'night';
    const isSunset = this.currentTod === 'sunset';

    // Ground-hugging silky Gaussian asphalt pool (ZERO floating mid-air white cone blob!) + powerful real SpotLights
    const beamOp = !on ? 0.0 : isNight ? 0.26 : isSunset || this.inJungleShade ? 0.10 : 0.0;
    if (this.headBeamPoolMesh && this.headBeamPoolMat) {
      this.headBeamPoolMesh.visible = this.chassisGroup.visible && beamOp > 0.01;
      this.headBeamPoolMat.uniforms.uOpacity.value = beamOp;
    }

    // Keep volumetric cone meshes strictly hidden (0.0 alpha) so NO solid white cloud blob ever floats in front of the hood!
    if (this.headBeamConeMat) {
      this.headBeamConeMat.uniforms.uOpacity.value = 0.0;
    }
    for (const cone of this.headBeamCones) {
      cone.visible = false;
    }

    const flareOp = !on ? 0.16 : isNight ? 0.92 : isSunset ? 0.58 : 0.40;
    for (const fm of this.headFlareMats) {
      fm.opacity = flareOp;
    }

    // Real physical SpotLight high-beam road illumination: intensity = 125 at Night (decay 0.95, distance 190m, target 52m ahead!)
    const spotPower = !on ? 0 : isNight ? 125 : isSunset || this.inJungleShade ? 44 : 12;
    for (const beam of this.headlightBeams) {
      beam.intensity = spotPower;
    }

    const headEmissive = !on ? 1.8 : isNight ? 10.5 : isSunset ? 7.2 : 5.6;
    for (const hm of this.headlightMaterials) {
      hm.emissiveIntensity = headEmissive;
    }
  }

  public setCockpitGlassClear(isCockpit: boolean): void {
    this.isCockpitActive = isCockpit;
    this.cockpitTubGroup.visible = isCockpit;
    for (const gm of this.glassMaterials) {
      gm.opacity = isCockpit ? 0.06 : 0.56;
    }
  }

  private readonly _mat4 = new THREE.Matrix4();
  private readonly _xAxis = new THREE.Vector3();
  private readonly _yAxis = new THREE.Vector3();
  private readonly _zAxis = new THREE.Vector3();

  public syncFromState(
    st: VehicleState,
    dt: number,
    options: {
      doorsOpen: boolean;
      wingOverride: boolean;
      brakeGlowOverride: boolean;
      originX?: number;
      originZ?: number;
      throttle?: number;
    }
  ): void {
    this.animTime += dt;

    // 1. Align car root cleanly to exact 4-tire road surface contact plane (camera-relative floating origin + NaN guard!)
    const ox = options.originX ?? 0;
    const oz = options.originZ ?? 0;
    const px = Number.isFinite(st.position.x) ? st.position.x - ox : 0;
    const py = Number.isFinite(st.position.y) ? st.position.y : 0;
    const pz = Number.isFinite(st.position.z) ? st.position.z - oz : 0;
    this.root.position.set(px, py, pz);

    // Guarantee strictly finite orthonormal basis so quaternion can NEVER become NaN and hide the car!
    this._zAxis.set(
      Number.isFinite(st.forward.x) ? st.forward.x : 0,
      Number.isFinite(st.forward.y) ? st.forward.y : 0,
      Number.isFinite(st.forward.z) ? st.forward.z : 1
    );
    if (this._zAxis.lengthSq() < 1e-6) this._zAxis.set(0, 0, 1);
    this._zAxis.normalize();

    this._yAxis.set(
      Number.isFinite(st.up.x) ? st.up.x : 0,
      Number.isFinite(st.up.y) ? st.up.y : 1,
      Number.isFinite(st.up.z) ? st.up.z : 0
    );
    if (this._yAxis.lengthSq() < 1e-6) this._yAxis.set(0, 1, 0);
    this._xAxis.crossVectors(this._yAxis, this._zAxis);
    if (this._xAxis.lengthSq() < 1e-6) this._xAxis.set(1, 0, 0);
    this._xAxis.normalize();
    this._yAxis.crossVectors(this._zAxis, this._xAxis).normalize();

    this._mat4.makeBasis(this._xAxis, this._yAxis, this._zAxis);
    this.root.quaternion.setFromRotationMatrix(this._mat4);

    // 2. Apply sprung chassis heave, acceleration squat/brake dive pitch, and cornering roll
    //    (purely visual transfer layered on chassisGroup — never alters physics root/collider!)
    const lateralGApprox =
      Math.max(-2.4, Math.min(2.4, (st.yawVel * st.speedMs) / 9.81));
    this.chassisTransfer = stepChassisBodyTransfer(
      this.chassisTransfer,
      st.speedMs,
      lateralGApprox,
      st.isAirborne,
      st.boostActive,
      dt
    );
    const baseHeave = Number.isFinite(st.bodyHeave) ? st.bodyHeave : 0;
    const basePitch = Number.isFinite(st.bodyPitch) ? st.bodyPitch : 0;
    const baseRoll = Number.isFinite(st.bodyRoll) ? st.bodyRoll : 0;
    this.chassisGroup.position.y = baseHeave + this.chassisTransfer.heaveM * 0.65;
    this.chassisGroup.rotation.set(
      basePitch + this.chassisTransfer.pitchRad * 0.72,
      0,
      baseRoll + this.chassisTransfer.rollRad * 0.68
    );

    // 2b. Project sculpted underbody & tire contact shadow directly beneath the chassis onto the asphalt
    const agl = Number.isFinite(st.altitudeAgl) ? Math.max(0, st.altitudeAgl) : 0;
    const groundFade = Math.max(0.12, Math.exp(-agl * 0.26));
    const shadowSpread = 1.0 + Math.min(agl * 0.16, 0.85);
    this.contactShadowMesh.position.y = -agl + 0.018;
    this.contactShadowMesh.scale.set(shadowSpread, 1, shadowSpread);
    this.contactShadowMat.opacity = 0.94 * groundFade;
    this.castShadowMesh.position.set(0.32 + agl * 0.16, -agl + 0.015, -0.28 - agl * 0.12);
    this.castShadowMesh.scale.set(shadowSpread * 1.04, 1, shadowSpread * 1.04);
    const castBase = this.csmActive
      ? this.currentTod === 'night'
        ? 0.12
        : 0.18
      : this.currentTod === 'night'
        ? 0.28
        : 0.56;
    this.castShadowMat.opacity = castBase * groundFade;

    // 3. Articulated 4-wheel suspension contact + front steering + axle rotation
    for (let i = 0; i < this.wheels.length; i++) {
      const w = this.wheels[i];
      const offsetY = st.wheelOffsetY[i] ?? 0;
      w.suspensionGroup.position.set(
        w.baseLocalPos.x,
        w.baseLocalPos.y + offsetY,
        w.baseLocalPos.z
      );
      w.steerGroup.rotation.y = w.isFront ? st.steerAngle : 0;
      w.spinGroup.rotation.x = st.wheelSpinRad;
    }

    // 4. Dihedral Doors Butterfly Swing (smooth exponential damping)
    const targetDoor = options.doorsOpen ? 1 : 0;
    this.currentDoorOpen += (targetDoor - this.currentDoorOpen) * (1 - Math.exp(-6.5 * dt));
    const d = this.currentDoorOpen;
    this.leftDoorPivot.rotation.set(-d * 0.54, -d * 0.58, -d * 0.36);
    this.rightDoorPivot.rotation.set(-d * 0.54, d * 0.58, d * 0.36);

    // 5. Active Rear Wing (Cruise 4°, Aero >110 km/h, Active Airbrake ~28° under Braking >120 km/h)
    const targetLift = options.wingOverride ? 1.0 : st.wingLift;
    const targetDeg = options.wingOverride ? 28 : st.wingAngleDeg;
    this.currentWingLift += (targetLift - this.currentWingLift) * (1 - Math.exp(-8.5 * dt));
    this.currentWingAngle += (targetDeg - this.currentWingAngle) * (1 - Math.exp(-10.5 * dt));
    if (typeof this.wingPivot.userData.baseY === 'number') {
      this.wingPivot.position.y = this.wingPivot.userData.baseY + this.currentWingLift * 0.15;
    }
    this.wingPivot.rotation.x = -THREE.MathUtils.degToRad(this.currentWingAngle);

    // 6. Photorealistic Cross-Drilled Carbon-Ceramic Brake Disc Glow (molten cherry-red -> glowing orange)
    const brakeGlow = options.brakeGlowOverride ? 0.94 : st.brakeTemp;
    for (const bm of this.brakeDiscMaterials) {
      bm.emissiveIntensity = brakeGlow * brakeGlow * 2.55;
      bm.emissive.setRGB(1.0, 0.14 + brakeGlow * 0.24, brakeGlow * 0.015);
    }

    // 7. Deep Crimson P1 LED Taillights (subtle running strips when cruising; full crimson brake flare + road pool ONLY when braking!)
    const isBraking = options.brakeGlowOverride || st.brakeLightIntensity > 0.55;
    const isNight = this.currentTod === 'night';
    const isSunset = this.currentTod === 'sunset';
    const tailPower = computeTaillightEmissive(isBraking, isNight || (isSunset && this.headlightsActive));
    for (const tm of this.taillightMaterials) {
      tm.emissiveIntensity = tailPower;
      tm.color.setHex(0x050000);
      tm.emissive.setHex(0xff0018);
    }
    if (this.thirdBrakeMat) {
      this.thirdBrakeMat.emissiveIntensity = isBraking ? (isNight ? 12.0 : 9.5) : 0.0;
      this.thirdBrakeMat.color.setHex(0x050000);
      this.thirdBrakeMat.emissive.setHex(0xff0018);
    }
    const isDaylight = this.currentTod === 'morning' || this.currentTod === 'noon';
    // Brake flare sprites fire ONLY when actively braking (never always-on while cruising!)
    const flareOpacity = isBraking ? (isDaylight ? 0.78 : 0.95) : 0.0;
    for (let i = 0; i < this.brakeFlareMats.length; i++) {
      this.brakeFlareMats[i].color.setHex(0xff0018);
      this.brakeFlareMats[i].opacity = flareOpacity;
    }
    if (this.tailGlowMat && this.tailGlowMesh) {
      this.tailGlowMat.color.setHex(0xff0018);
      // Zero red road puddle while cruising in Day/Sunset, tiny subtle running-strip whisper at Night; full crimson glow pool when braking!
      this.tailGlowMat.opacity = isBraking
        ? isDaylight
          ? 0.52
          : 0.85
        : isNight
          ? 0.05
          : 0.0;
      const poolScale = isBraking ? 1.52 : 0.75;
      this.tailGlowMesh.scale.set(poolScale, 1, poolScale);
    }
    if (this.brakePointLight) {
      this.brakePointLight.color.setHex(0xff0518);
      // Rear red PointLight stays off while cruising (tiny 0.8 whisper at Night) and snaps bright when braking!
      this.brakePointLight.intensity = isBraking
        ? isNight
          ? 13.5
          : isDaylight
            ? 8.5
            : 12.0
        : isNight
          ? 0.8
          : 0.0;
    }
    if (this.reverseLightMat) {
      const isReversing = st.gear === -1;
      this.reverseLightMat.emissiveIntensity = isReversing ? 5.2 : 0.0;
    }

    // 8. Supra-Style Rapid "Boom-Boom-Boom" Anti-Lag Exhaust System + Shift Boost Afterburners + Light #4 Strobe!
    const curThrottle = options.throttle ?? 0;
    this.lastExhaustPopIntensity = 0;
    this.lastExhaustWasBoostIgnition = false;

    if (this.backfireCooldown > 0) {
      this.backfireCooldown = Math.max(0, this.backfireCooldown - dt);
    }

    const boostJustIgnited = st.boostActive && !this.wasBoostActive;
    const boostJustReleased = !st.boostActive && this.wasBoostActive;
    this.wasBoostActive = st.boostActive;

    const queueBurst = (pops: number, minGap = 0.075, immediate = true) => {
      this.antiLagQueueCount = Math.max(this.antiLagQueueCount, pops);
      if (immediate) {
        this.antiLagGapTimer = 0;
      } else {
        this.antiLagGapTimer = Math.min(this.antiLagGapTimer, minGap);
      }
    };

    if (boostJustIgnited) {
      // Shift Nitro / Boost Ignition: explosive 4-pulse rocket ignition!
      queueBurst(4, 0.0, true);
      this.lastExhaustWasBoostIgnition = true;
    } else if (boostJustReleased && st.speedKmh > 70) {
      // Boost Release: 4 rhythmic 1.4m overrun flame blasts!
      queueBurst(4, 0.0, true);
    } else if (st.gear > this.prevGear && st.gear > 0 && st.speedKmh > 55) {
      // High-RPM Upshift: 4 rhythmic flame jet bursts
      queueBurst(4, 0.0, true);
      this.backfireCooldown = 0.28;
    } else if (
      shouldTriggerExhaustBackfire({
        prevGear: this.prevGear,
        currGear: st.gear,
        prevThrottle: this.prevThrottle,
        currThrottle: curThrottle,
        rpm: st.rpm,
        speedKmh: st.speedKmh,
        cooldownSec: this.backfireCooldown,
      })
    ) {
      // Downshift or >120 km/h Throttle Lift: 4 sharp rhythmic rocket flame bursts (85ms ON / 45ms OFF)
      queueBurst(4, 0.0, true);
      this.backfireCooldown = 0.48;
    } else if (isBraking && st.speedKmh > 120 && st.rpm > 4500 && this.backfireCooldown <= 0) {
      // High-speed brake tap anti-lag 4-pulse burst
      queueBurst(4, 0.0, true);
      this.backfireCooldown = 0.55;
    }

    // Rev-limiter (>7200 RPM) rhythmic staccato flame bursts while holding throttle
    if (curThrottle > 0.65 && st.rpm > 7200 && st.speedKmh > 25 && !st.boostActive) {
      this.revLimiterPopTimer -= dt;
      if (this.revLimiterPopTimer <= 0) {
        this.revLimiterPopTimer = 0.13; // 85ms ON + 45ms OFF
        if (this.antiLagQueueCount < 1) {
          this.antiLagQueueCount = 1;
          this.antiLagGapTimer = 0;
        }
      }
    } else {
      this.revLimiterPopTimer = 0;
    }

    this.prevGear = st.gear;
    this.prevSpeedMs = st.speedMs;
    this.prevThrottle = curThrottle;

    // Clear any stale overrun bursts when completely stationary at idle (e.g. after biome teleport)
    if (st.speedKmh < 2.0 && !st.boostActive && curThrottle < 0.1) {
      this.antiLagQueueCount = 0;
      this.exhaustFlameTimer = 0;
    }

    // Exact 85ms ON / 45ms OFF (130ms total period) rhythmic rocket flame burst sequencer
    if (this.antiLagQueueCount > 0) {
      this.antiLagGapTimer -= dt;
      if (this.antiLagGapTimer <= 0) {
        this.antiLagQueueCount--;
        this.antiLagPopDuration = 0.085; // 85ms ON
        this.exhaustFlameTimer = this.antiLagPopDuration;
        this.antiLagPopIntensity = 0.92 + Math.random() * 0.16;
        this.antiLagGapTimer = 0.130; // 85ms ON + 45ms OFF!
        this.antiLagHeat = Math.min(1.0, this.antiLagHeat + 0.34);
        this.lastExhaustPopIntensity = this.antiLagPopIntensity;
      }
    }

    if (this.exhaustFlameTimer > 0) {
      this.exhaustFlameTimer = Math.max(0, this.exhaustFlameTimer - dt);
    }

    // Heat & cool recessed inner titanium exhaust tips (completely dark/hidden at idle)
    if (st.boostActive) {
      this.antiLagHeat = Math.min(1.0, this.antiLagHeat + dt * 2.2);
    } else {
      const coolRate = st.speedKmh < 12 ? 1.85 : 0.65;
      this.antiLagHeat = Math.max(0, this.antiLagHeat - dt * coolRate);
    }
    if (this.exhaustTipGlowMat) {
      const heatGlow = this.antiLagHeat * this.antiLagHeat * 1.15;
      this.exhaustTipGlowMat.emissiveIntensity = heatGlow;
      const showTips = this.antiLagHeat > 0.12;
      for (let i = 0; i < this.exhaustTipMeshes.length; i++) {
        this.exhaustTipMeshes[i].visible = showTips;
      }
    }

    const boostFlame = st.boostActive ? 1.0 : 0.0;
    const popActive = this.exhaustFlameTimer > 0;
    const popNorm = this.antiLagPopDuration > 0 ? Math.min(1, this.exhaustFlameTimer / this.antiLagPopDuration) : 0;
    // Crisp square-punch envelope during 85ms ON window
    const popEnvelope = popActive ? Math.min(1.0, Math.pow(popNorm, 0.35) * 1.15) * this.antiLagPopIntensity : 0;
    const flameStrength = Math.max(boostFlame, popEnvelope);
    this.lastExhaustFlashStrength = Math.min(1.5, flameStrength);

    if (flameStrength > 0.02 && this.exhaustOuterUniforms && this.exhaustCoreUniforms) {
      this.exhaustFlameGroup.visible = true;
      const microFlicker = 0.93 + 0.07 * Math.sin(this.animTime * 188.5);
      // Exact trigger scale along local Z: 1.0x (1.65m continuous rocket torches) on Shift Boost, 0.85x (1.40m blasts) on rhythmic bursts!
      const zScale = (boostFlame > 0 ? 1.0 : 0.85 * Math.min(1.0, popEnvelope)) * microFlicker;
      const xyScale = boostFlame > 0 ? 1.0 : 0.94 + 0.10 * Math.min(1.0, popEnvelope);
      this.exhaustFlameGroup.scale.set(xyScale, xyScale, Math.max(0.25, zScale));

      this.exhaustOuterUniforms.uTime.value = this.animTime;
      this.exhaustOuterUniforms.uStrength.value = Math.min(1.25, flameStrength);
      this.exhaustOuterUniforms.uBoostMode.value = boostFlame;

      this.exhaustCoreUniforms.uTime.value = this.animTime;
      this.exhaustCoreUniforms.uStrength.value = Math.min(1.25, boostFlame > 0 ? 1.0 : popEnvelope * 0.82);
      this.exhaustCoreUniforms.uBoostMode.value = boostFlame;
    } else {
      this.exhaustFlameGroup.visible = false;
    }

    // Light #4: Fiery orange exhaust strobe PointLight (20m range Night/Jungle shade, 8m Day!)
    if (this.exhaustStrobeLight) {
      const darkBoost = isNight || this.inJungleShade ? 1.0 : this.currentTod === 'sunset' ? 0.65 : 0.38;
      this.exhaustStrobeLight.distance = isNight || this.inJungleShade ? 20 : 8;
      this.exhaustStrobeLight.color.setHex(boostFlame > 0 && popEnvelope < 0.25 ? 0xff7a22 : 0xff5500);
      this.exhaustStrobeLight.intensity =
        flameStrength > 0.03 ? (18 + flameStrength * 38) * darkBoost : 0;
    }

    // 9. Prandtl-Glauert Translucent Mach Vapor Shockwave Cone (flares around Mach 1.0 & supersonic Mach Boost!)
    if (this.machConeMesh && this.machConeUniforms) {
      const transonicPeak =
        st.mach > 0.92 && st.mach < 1.65
          ? Math.sin(((st.mach - 0.92) / 0.73) * Math.PI)
          : 0;
      const hyperSurge = st.mach >= 1.0 && st.boostActive ? 0.34 : 0;
      const coneOpacity = Math.min(0.56, Math.max(transonicPeak * 0.56, hyperSurge));
      this.machConeMesh.visible = coneOpacity > 0.015;
      this.machConeUniforms.uOpacity.value = coneOpacity;
      this.machConeUniforms.uTime.value = this.animTime;
    }

    // 10. Live Cockpit Steering Wheel, 9 Shift-LEDs & Real-Time TFT Digital Instrument Cluster
    this.steeringWheelPivot.rotation.z = -st.steerAngle * 2.15;
    const rpmNorm = THREE.MathUtils.clamp((st.rpm - 3200) / 5300, 0, 1);
    const litCount = Math.round(rpmNorm * this.shiftLedMeshes.length);
    for (let i = 0; i < this.shiftLedMeshes.length; i++) {
      this.shiftLedMeshes[i].visible = i < litCount;
    }
    if (this.isCockpitActive) {
      this.dashRedrawAccum += dt;
      if (this.dashRedrawAccum >= 0.05) {
        this.dashRedrawAccum = 0;
        this.redrawCockpitDash(st);
      }
    }
  }

  public isLoaded(): boolean {
    return this.loadedRealModel;
  }

  public getRivalTemplate(): McLarenRivalTemplate | null {
    return this.rivalTemplate;
  }

  public dispose(): void {
    this.rivalTemplate?.dispose();
    this.rivalTemplate = null;
    this.dashTexture?.dispose();
    this.dashTexture = null;
    this.headPoolTex?.dispose();
    this.headPoolTex = null;
    this.plateTex?.dispose();
    this.plateTex = null;
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    this.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        if (m.geometry && !disposedGeos.has(m.geometry)) {
          disposedGeos.add(m.geometry);
          m.geometry.dispose();
        }
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) {
          if (mat && !disposedMats.has(mat)) {
            disposedMats.add(mat);
            mat.dispose();
          }
        }
      }
    });
  }
}
