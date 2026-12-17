import * as THREE from 'three';
import { VehicleState, WHEEL_OFFSETS } from '../game/vehiclePhysics';

interface SmokePuff {
  active: boolean;
  life: number;
  maxLife: number;
  x: number;
  y: number;
  z: number;
  groundY: number;
  vx: number;
  vy: number;
  vz: number;
  drag: number;
  buoyancy: number;
  gravity: number;
  startSize: number;
  endSize: number;
  peakAlpha: number;
  roll: number;
  rollVel: number;
  tileCode: number; // 0..3 atlas quadrant + optional +4 horizontal flip
  swirlPhase: number;
  r: number;
  g: number;
  b: number;
  isSpray: number; // 0 = smoke/dust, 1 = water splash/foam/steam
}

interface SkidRibbon {
  mesh: THREE.Mesh;
  posAttr: THREE.BufferAttribute;
  colAttr: THREE.BufferAttribute;
  maxQuads: number;
  cursor: number;
  hasPrev: boolean;
  prevLx: number;
  prevLy: number;
  prevLz: number;
  prevRx: number;
  prevRy: number;
  prevRz: number;
}

interface VortexRibbon {
  mesh: THREE.Mesh;
  posAttr: THREE.BufferAttribute;
  colAttr: THREE.BufferAttribute;
  segments: number;
  points: Array<{ x: number; y: number; z: number; alpha: number }>;
}

/**
 * Forza Horizon-grade volumetric tire smoke, skid ribbons, two-zone water splash/wake,
 * biome dust, and high-speed rear-wingtip vortex condensation ribbons.
 *
 * - Single-draw-call GPU InstancedMesh billboard cloud pool (dedicated Jet + Hang ring buffers)
 * - tireHeat (0..1) smoothly ramps smoke density, puff radius, and opacity from wispy startup curls
 *   to thick billowing multi-layer rolling clouds.
 * - Top-lit (#b8c0c8 -> sunlit crown) / bottom-darkened (#586068) self-shadowed volumetric shading
 *   plus real-time crimson taillight/brake light bleed (#ff0518) and fiery orange anti-lag exhaust
 *   fireball bleed (#ff5500).
 * - Two-zone water FX: entry whitewater splash crown (>40 km/h), 4-wheel rooster-tail sprays,
 *   V-foam wake puffs, and hot exhaust steam wisps.
 * - Subtle translucent wingtip aerodynamic vortex airflow ribbons above 170 km/h.
 */
export class DriftEffectsSystem {
  public readonly group = new THREE.Group();

  private readonly maxJetPuffs: number;
  private readonly maxHangPuffs: number;
  private readonly maxPuffs: number;
  private readonly puffs: SmokePuff[] = [];
  private jetCursor = 0;
  private hangCursor = 0;

  private readonly smokeMesh: THREE.InstancedMesh;
  private readonly aWorldPos: THREE.InstancedBufferAttribute;
  private readonly aParams: THREE.InstancedBufferAttribute; // (scale, alpha, roll, tileCode)
  private readonly aAge: THREE.InstancedBufferAttribute; // (ageNorm 0..1)
  private readonly aTint: THREE.InstancedBufferAttribute; // (r, g, b)
  private readonly smokeMat: THREE.ShaderMaterial;

  // Distance-gated & frame-rate independent emission accumulators
  private smokeDistAccum = 0;
  private dirtDistAccum = 0;
  private waterSprayAccum = 0;
  private wakeAccum = 0;
  private simTime = 0;

  // Previous rear wheel contact points for gap-free high-speed interpolation
  private hasPrevWheels = false;
  private readonly prevWheelPos: Array<{ x: number; y: number; z: number }> = [
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: 0 },
  ];

  // Persistent dark rubber skidmark / dirt rut ribbons for RL and RR rear tires
  private readonly ribbons: SkidRibbon[] = [];
  private skidStepAccum = 0;

  // Subtle high-speed rear-wingtip aerodynamic vortex condensation ribbons (>170 km/h)
  private readonly vortexRibbons: VortexRibbon[] = [];
  private vortexStepAccum = 0;

  private driftHangToggle = 0;

  constructor(smokePuffMap: THREE.Texture, isSoftwareGl: boolean) {
    // Lean compacted pool: 480 GPU / 220 software GL (vs 2,680) + active-slice GPU uploads (0 work when not drifting!)
    this.maxJetPuffs = isSoftwareGl ? 100 : 220;
    this.maxHangPuffs = isSoftwareGl ? 120 : 260;
    this.maxPuffs = this.maxJetPuffs + this.maxHangPuffs;

    // 1. GPU-Billboarded Self-Shadowed Volumetric Smoke / Dust / Water Spray InstancedMesh (1 draw call)
    const quadGeo = new THREE.PlaneGeometry(1, 1);
    const posArray = new Float32Array(this.maxPuffs * 3);
    const paramArray = new Float32Array(this.maxPuffs * 4);
    const ageArray = new Float32Array(this.maxPuffs);
    const tintArray = new Float32Array(this.maxPuffs * 3);
    tintArray.fill(1.0);
    this.aWorldPos = new THREE.InstancedBufferAttribute(posArray, 3);
    this.aWorldPos.setUsage(THREE.DynamicDrawUsage);
    this.aParams = new THREE.InstancedBufferAttribute(paramArray, 4);
    this.aParams.setUsage(THREE.DynamicDrawUsage);
    this.aAge = new THREE.InstancedBufferAttribute(ageArray, 1);
    this.aAge.setUsage(THREE.DynamicDrawUsage);
    this.aTint = new THREE.InstancedBufferAttribute(tintArray, 3);
    this.aTint.setUsage(THREE.DynamicDrawUsage);

    quadGeo.setAttribute('aWorldPos', this.aWorldPos);
    quadGeo.setAttribute('aParams', this.aParams);
    quadGeo.setAttribute('aAge', this.aAge);
    quadGeo.setAttribute('aTint', this.aTint);

    this.smokeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      uniforms: {
        uMap: { value: smokePuffMap },
        uTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(-0.24, 0.43, 0.87).normalize() },
        uSunCol: { value: new THREE.Color(0xfff5e4) },
        uShadowCol: { value: new THREE.Color(0x586068) },
        uBrakePos: { value: new THREE.Vector3(0, -999, 0) },
        uBrakePower: { value: 0.0 },
        uExhaustPos: { value: new THREE.Vector3(0, -999, 0) },
        uExhaustPower: { value: 0.0 },
        uNightFactor: { value: 0.0 },
        uAmbientScalar: { value: 1.0 },
        uOriginOffset: { value: new THREE.Vector3(0, 0, 0) },
      },
      vertexShader: `
        uniform vec3 uOriginOffset;
        attribute vec3 aWorldPos;
        attribute vec4 aParams; // x=scale, y=alpha, z=rollRad, w=tileCode (0..7)
        attribute float aAge;   // normalized lifetime 0..1
        attribute vec3 aTint;   // per-puff RGB tint (smoke / dirt / sand / whitewater)

        varying vec2 vUv;
        varying vec2 vLocalPos;
        varying vec3 vWorldPos;
        varying float vAlpha;
        varying float vAge;
        varying vec3 vTint;

        void main() {
          vAlpha = aParams.y;
          vAge = aAge;
          vTint = aTint;
          vLocalPos = position.xy * 2.0; // -1..1 across billboard quad

          if (aParams.x <= 0.001 || aParams.y <= 0.0005) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            vUv = vec2(0.0);
            vWorldPos = vec3(0.0);
            return;
          }

          float rawTile = aParams.w;
          float flipX = step(3.5, rawTile);
          float tileIdx = rawTile - flipX * 4.0;
          float col = mod(tileIdx, 2.0);
          float row = floor(tileIdx * 0.5);
          vec2 localUv = vec2(mix(uv.x, 1.0 - uv.x, flipX), uv.y);
          vec2 safeUv = localUv * 0.96 + 0.02;
          vUv = (vec2(col, row) + safeUv) * 0.5;

          float c = cos(aParams.z);
          float s = sin(aParams.z);
          vec2 rotPos = vec2(
            position.x * c - position.y * s,
            position.x * s + position.y * c
          ) * aParams.x;

          vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);

          vec3 relCenter = aWorldPos - uOriginOffset;
          // Lens-only Camera Safe-Zone (2.0m..3.4m): prevents smoke clipping inside the camera lens
          // while keeping rich billowing drift plumes behind the rear tires 100% clearly visible!
          float camDist = length(relCenter - cameraPosition);
          float nearFade = smoothstep(2.0, 3.4, camDist);
          vAlpha *= nearFade;

          vec3 worldVertex = relCenter + camRight * rotPos.x + camUp * rotPos.y;
          vWorldPos = worldVertex;
          gl_Position = projectionMatrix * viewMatrix * vec4(worldVertex, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSunCol;
        uniform vec3 uShadowCol;
        uniform vec3 uBrakePos;
        uniform float uBrakePower;
        uniform vec3 uExhaustPos;
        uniform float uExhaustPower;
        uniform float uNightFactor;
        uniform float uAmbientScalar;
        uniform vec3 uOriginOffset;

        varying vec2 vUv;
        varying vec2 vLocalPos;
        varying vec3 vWorldPos;
        varying float vAlpha;
        varying float vAge;
        varying vec3 vTint;

        void main() {
          if (vAlpha <= 0.0005) discard;
          float warpAmp = 0.007 + smoothstep(0.05, 0.78, vAge) * 0.013;
          vec2 curlUv = vUv + vec2(
            sin(vUv.y * 19.0 + uTime * 0.95) * warpAmp,
            cos(vUv.x * 19.0 - uTime * 0.8) * warpAmp
          );
          vec4 tex = texture2D(uMap, curlUv);

          // Organic fractal edge erosion near end of cloud lifetime
          float erode = smoothstep(0.68, 1.0, vAge) * 0.68;
          float shapedDensity = smoothstep(erode, 1.0 - erode * 0.14, tex.a);
          float a = shapedDensity * vAlpha;
          if (a < 0.001) discard;

          // Self-shadowed top-lit / bottom-darkened volumetric shading scaled by Time-of-Day brightness (0.16 Night, 0.55 Sunset, 1.0 Day)
          float r2 = clamp(dot(vLocalPos, vLocalPos), 0.0, 1.0);
          float nz = sqrt(max(0.06, 1.0 - r2));
          vec3 pseudoN = normalize(vec3(vLocalPos.x * 0.72, vLocalPos.y * 0.92 + 0.12, nz));
          vec3 L = normalize(uSunDir);
          float sunWrap = clamp(dot(pseudoN, normalize(vec3(L.x * 0.55, max(0.32, L.y + 0.32), 0.60))) * 0.52 + 0.48, 0.0, 1.0);
          float verticalGrad = smoothstep(-0.75, 0.75, vLocalPos.y);
          float fold = clamp((tex.r - 0.84) / 0.16, 0.0, 1.0);
          float lightMix = clamp(verticalGrad * 0.58 + sunWrap * 0.42 + fold * 0.16 - 0.08, 0.0, 1.0);

          vec3 V = normalize(cameraPosition - vWorldPos);
          float fwdScatter = pow(max(dot(-V, L), 0.0), 3.0) * (1.0 - shapedDensity * 0.55) * (0.24 * uAmbientScalar);

          vec3 darkUnderside = mix(vec3(0.345, 0.376, 0.408), uShadowCol, 0.55);
          vec3 topLit = mix(vec3(0.722, 0.753, 0.784), mix(vec3(0.95, 0.96, 0.98), uSunCol, 0.32), 0.62);
          float freshCore = (1.0 - smoothstep(0.0, 0.16, vAge)) * 0.14;
          vec3 litBase = mix(darkUnderside, topLit, clamp(lightMix + freshCore, 0.0, 1.0));
          // Strictly darken all smoke & off-road dust by scene ambient/sun scalar so Night smoke is subtle dark charcoal (#1e2430 / #241f1a)!
          vec3 finalCol = (litBase * vTint * uAmbientScalar) + (uSunCol * fwdScatter * vTint);

          // Local crimson P1 taillight bleed within 4.5m of rear bumper so Night drift clouds glow in taillights!
          if (uBrakePower > 0.01) {
            float dBrake = length(vWorldPos - (uBrakePos - uOriginOffset));
            float brakeMask = 1.0 - smoothstep(1.4, 4.5, dBrake);
            finalCol += vec3(0.48, 0.03, 0.09) * brakeMask * uBrakePower;
          }

          // Local fiery orange exhaust flame bleed within 4.5m of tailpipes
          if (uExhaustPower > 0.01) {
            float dEx = length(vWorldPos - (uExhaustPos - uOriginOffset));
            float exMask = 1.0 - smoothstep(1.2, 4.5, dEx);
            finalCol += vec3(0.92, 0.34, 0.05) * exMask * uExhaustPower;
          }

          gl_FragColor = vec4(finalCol, clamp(a, 0.0, 0.85));
        }
      `,
    });

    this.smokeMesh = new THREE.InstancedMesh(quadGeo, this.smokeMat, this.maxPuffs);
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.renderOrder = 6;
    const identity = new THREE.Matrix4();
    for (let i = 0; i < this.maxPuffs; i++) {
      this.smokeMesh.setMatrixAt(i, identity);
      this.puffs.push({
        active: false,
        life: 0,
        maxLife: 18.0,
        x: 0,
        y: -999,
        z: 0,
        groundY: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        drag: 1.6,
        buoyancy: 0.16,
        gravity: 0,
        startSize: 0.5,
        endSize: 6.5,
        peakAlpha: 0.88,
        roll: 0,
        rollVel: 0,
        tileCode: 0,
        swirlPhase: 0,
        r: 1.0,
        g: 1.0,
        b: 1.0,
        isSpray: 0,
      });
    }
    this.smokeMesh.count = 0;
    this.smokeMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.smokeMesh);

    // 2. Twin Rear-Tire Rubber Skidmark / Dirt Rut Ribbons (RL & RR)
    const quadsPerTire = isSoftwareGl ? 240 : 520;
    for (let t = 0; t < 2; t++) {
      this.ribbons.push(this.createSkidRibbon(quadsPerTire));
    }

    // 3. Subtle High-Speed Rear-Wingtip Aerodynamic Vortex Condensation Ribbons (>170 km/h)
    const vortexSegs = isSoftwareGl ? 18 : 28;
    for (let side = 0; side < 2; side++) {
      this.vortexRibbons.push(this.createVortexRibbon(vortexSegs));
    }
  }

  public setOriginOffset(ox: number, oz: number): void {
    this.group.position.set(-ox, 0, -oz);
    this.smokeMat.uniforms.uOriginOffset.value.set(ox, 0, oz);
  }

  private createSkidRibbon(maxQuads: number): SkidRibbon {
    const vertCount = maxQuads * 6;
    const positions = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 4);

    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const colAttr = new THREE.BufferAttribute(colors, 4);
    colAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setAttribute('color', colAttr);

    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    this.group.add(mesh);

    return {
      mesh,
      posAttr,
      colAttr,
      maxQuads,
      cursor: 0,
      hasPrev: false,
      prevLx: 0,
      prevLy: 0,
      prevLz: 0,
      prevRx: 0,
      prevRy: 0,
      prevRz: 0,
    };
  }

  private createVortexRibbon(segments: number): VortexRibbon {
    const vertCount = (segments - 1) * 6;
    const positions = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 4);
    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const colAttr = new THREE.BufferAttribute(colors, 4);
    colAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setAttribute('color', colAttr);

    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 7;
    this.group.add(mesh);

    const points: Array<{ x: number; y: number; z: number; alpha: number }> = [];
    for (let i = 0; i < segments; i++) {
      points.push({ x: 0, y: -999, z: 0, alpha: 0 });
    }
    return { mesh, posAttr, colAttr, segments, points };
  }

  private spawnPuff(
    layer: 'jet' | 'hang',
    x: number,
    y: number,
    z: number,
    groundY: number,
    vx: number,
    vy: number,
    vz: number,
    drag: number,
    buoyancy: number,
    startSize: number,
    endSize: number,
    maxLife: number,
    peakAlpha: number,
    rollSpeed: number,
    tintR = 1.0,
    tintG = 1.0,
    tintB = 1.0,
    gravity = 0,
    isSpray = 0
  ): void {
    let idx: number;
    if (layer === 'jet') {
      idx = this.jetCursor;
      this.jetCursor = (this.jetCursor + 1) % this.maxJetPuffs;
    } else {
      idx = this.maxJetPuffs + this.hangCursor;
      this.hangCursor = (this.hangCursor + 1) % this.maxHangPuffs;
    }
    const p = this.puffs[idx];
    p.active = true;
    p.life = 0;
    p.maxLife = maxLife;
    p.x = x;
    p.y = y;
    p.z = z;
    p.groundY = groundY;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.drag = drag;
    p.buoyancy = buoyancy;
    p.gravity = gravity;
    p.startSize = startSize;
    p.endSize = endSize;
    p.peakAlpha = peakAlpha;
    p.roll = Math.random() * Math.PI * 2;
    p.rollVel = (Math.random() - 0.5) * rollSpeed;
    p.tileCode = Math.floor(Math.random() * 8);
    p.swirlPhase = Math.random() * Math.PI * 2;
    p.r = tintR;
    p.g = tintG;
    p.b = tintB;
    p.isSpray = isSpray;
  }

  /**
   * Emits a radial ground-hugging suspension dust burst beneath all 4 wheels on hard landings.
   */
  public emitLandingDust(st: VehicleState, impactStrength: number): void {
    if (st.inWater) {
      this.emitWaterSplash(st, Math.min(1.5, impactStrength * 1.15));
      return;
    }
    const strength = Math.max(0.35, Math.min(1.5, impactStrength));
    const isOffRoad = st.surfaceType !== 'asphalt';
    const isSand = st.surfaceType === 'sand';
    const tintR = isSand ? 0.88 : isOffRoad ? 0.62 : 0.80;
    const tintG = isSand ? 0.76 : isOffRoad ? 0.52 : 0.77;
    const tintB = isSand ? 0.52 : isOffRoad ? 0.36 : 0.72;

    const count = Math.round(8 + strength * 5);
    for (let i = 0; i < count; i++) {
      const w = WHEEL_OFFSETS[i % 4];
      const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      const wx = st.position.x + st.left.x * w.x + st.forward.x * w.z;
      const wy = st.position.y + 0.10;
      const wz = st.position.z + st.left.z * w.x + st.forward.z * w.z;
      const radialSpd = (3.2 + Math.random() * 3.8) * strength;
      this.spawnPuff(
        'jet',
        wx + Math.cos(ang) * 0.35,
        wy,
        wz + Math.sin(ang) * 0.35,
        st.position.y,
        Math.cos(ang) * radialSpd + st.velX * 0.14,
        0.22 + Math.random() * 0.25,
        Math.sin(ang) * radialSpd + st.velZ * 0.14,
        2.2,
        0.04,
        0.34,
        1.15,
        1.1 + Math.random() * 0.5,
        0.20,
        1.6,
        tintR,
        tintG,
        tintB
      );
    }
  }

  /**
   * Emits a dramatic entry whitewater splash crown when plunging into the Lagoon or shoreline > 40 km/h.
   */
  public emitWaterSplash(st: VehicleState, impulse: number): void {
    const strength = Math.max(0.3, Math.min(1.5, impulse));
    const count = Math.round(22 + strength * 16);
    const baseY = st.position.y + 0.15;
    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const along = -1.6 + Math.random() * 3.4;
      const out = side * (0.85 + Math.random() * 0.6);
      const sx = st.position.x + st.forward.x * along + st.left.x * out;
      const sz = st.position.z + st.forward.z * along + st.left.z * out;
      const outSpd = (4.5 + Math.random() * 6.5) * strength;
      const upSpd = (4.2 + Math.random() * 5.8) * strength;
      const fwdCarry = 0.25 + Math.random() * 0.25;
      this.spawnPuff(
        'jet',
        sx,
        baseY + Math.random() * 0.3,
        sz,
        st.position.y,
        st.velX * fwdCarry + st.left.x * side * outSpd + (Math.random() - 0.5) * 2.2,
        upSpd,
        st.velZ * fwdCarry + st.left.z * side * outSpd + (Math.random() - 0.5) * 2.2,
        1.65,
        0.0,
        0.55 + Math.random() * 0.35,
        2.6 + strength * 1.9,
        0.85 + Math.random() * 0.55,
        Math.min(0.92, 0.62 + strength * 0.24),
        2.8,
        0.92,
        0.97,
        1.0,
        11.5,
        1
      );
    }
  }

  private appendSkidQuad(
    ribbon: SkidRibbon,
    cx: number,
    cy: number,
    cz: number,
    leftX: number,
    leftY: number,
    leftZ: number,
    alpha: number,
    surfaceType: VehicleState['surfaceType']
  ): void {
    const halfW = 0.25;
    const lx = cx + leftX * halfW;
    const ly = cy + leftY * halfW;
    const lz = cz + leftZ * halfW;
    const rx = cx - leftX * halfW;
    const ry = cy - leftY * halfW;
    const rz = cz - leftZ * halfW;

    if (!ribbon.hasPrev) {
      ribbon.hasPrev = true;
      ribbon.prevLx = lx;
      ribbon.prevLy = ly;
      ribbon.prevLz = lz;
      ribbon.prevRx = rx;
      ribbon.prevRy = ry;
      ribbon.prevRz = rz;
      return;
    }

    const distSq =
      (lx - ribbon.prevLx) * (lx - ribbon.prevLx) +
      (lz - ribbon.prevLz) * (lz - ribbon.prevLz);
    if (distSq > 2500) {
      ribbon.prevLx = lx;
      ribbon.prevLy = ly;
      ribbon.prevLz = lz;
      ribbon.prevRx = rx;
      ribbon.prevRy = ry;
      ribbon.prevRz = rz;
      return;
    }

    const baseV = ribbon.cursor * 6;
    const pArr = ribbon.posAttr.array as Float32Array;
    const cArr = ribbon.colAttr.array as Float32Array;

    const verts = [
      ribbon.prevLx, ribbon.prevLy, ribbon.prevLz,
      ribbon.prevRx, ribbon.prevRy, ribbon.prevRz,
      lx, ly, lz,
      ribbon.prevRx, ribbon.prevRy, ribbon.prevRz,
      rx, ry, rz,
      lx, ly, lz,
    ];
    for (let i = 0; i < 18; i++) {
      pArr[baseV * 3 + i] = verts[i];
    }

    const isSand = surfaceType === 'sand';
    const isOffRoad = surfaceType !== 'asphalt';
    const darkR = isSand ? 0.34 : isOffRoad ? 0.14 : 0.028;
    const darkG = isSand ? 0.27 : isOffRoad ? 0.105 : 0.032;
    const darkB = isSand ? 0.16 : isOffRoad ? 0.068 : 0.040;
    for (let v = 0; v < 6; v++) {
      const ci = (baseV + v) * 4;
      cArr[ci] = darkR;
      cArr[ci + 1] = darkG;
      cArr[ci + 2] = darkB;
      cArr[ci + 3] = alpha;
    }

    ribbon.cursor = (ribbon.cursor + 1) % ribbon.maxQuads;
    ribbon.prevLx = lx;
    ribbon.prevLy = ly;
    ribbon.prevLz = lz;
    ribbon.prevRx = rx;
    ribbon.prevRy = ry;
    ribbon.prevRz = rz;
    ribbon.posAttr.needsUpdate = true;
    ribbon.colAttr.needsUpdate = true;
  }

  private updateVortexRibbons(st: VehicleState, dt: number, activeDriving: boolean): void {
    this.vortexStepAccum += dt;
    const stepInterval = 0.016;
    const emitStrength =
      activeDriving && st.speedKmh > 170
        ? Math.min(1.0, (st.speedKmh - 170) / 110 + (st.boostActive ? 0.25 : 0))
        : 0;

    if (this.vortexStepAccum >= stepInterval) {
      this.vortexStepAccum = 0;
      const tipLateral = 0.94;
      const tipBack = -2.08;
      const tipHeight = 1.06 + st.wingLift * 0.12;

      for (let side = 0; side < 2; side++) {
        const vr = this.vortexRibbons[side];
        const s = side === 0 ? 1 : -1;
        // Shift ring tail
        for (let i = vr.segments - 1; i > 0; i--) {
          vr.points[i].x = vr.points[i - 1].x;
          vr.points[i].y = vr.points[i - 1].y;
          vr.points[i].z = vr.points[i - 1].z;
          vr.points[i].alpha = vr.points[i - 1].alpha * 0.92;
        }
        vr.points[0].x = st.position.x + st.left.x * (s * tipLateral) + st.forward.x * tipBack;
        vr.points[0].y = st.position.y + st.left.y * (s * tipLateral) + st.forward.y * tipBack + tipHeight;
        vr.points[0].z = st.position.z + st.left.z * (s * tipLateral) + st.forward.z * tipBack;
        vr.points[0].alpha = emitStrength * 0.28;
      }
    }

    for (let side = 0; side < 2; side++) {
      const vr = this.vortexRibbons[side];
      const pArr = vr.posAttr.array as Float32Array;
      const cArr = vr.colAttr.array as Float32Array;
      let anyVisible = false;

      for (let i = 0; i < vr.segments - 1; i++) {
        const a = vr.points[i];
        const b = vr.points[i + 1];
        const distSq = (a.x - b.x) * (a.x - b.x) + (a.z - b.z) * (a.z - b.z);
        const fade = 1 - i / (vr.segments - 1);
        const alphaA = distSq > 400 ? 0 : a.alpha * fade;
        const alphaB = distSq > 400 ? 0 : b.alpha * Math.max(0, fade - 1 / vr.segments);
        if (alphaA > 0.004 || alphaB > 0.004) anyVisible = true;

        const wA = 0.025 + (1 - fade) * 0.065;
        const wB = 0.025 + (1 - fade + 0.04) * 0.065;
        const base = i * 6;
        const lx = st.left.x;
        const ly = st.left.y;
        const lz = st.left.z;

        const verts = [
          a.x + lx * wA, a.y + ly * wA, a.z + lz * wA,
          a.x - lx * wA, a.y - ly * wA, a.z - lz * wA,
          b.x + lx * wB, b.y + ly * wB, b.z + lz * wB,
          a.x - lx * wA, a.y - ly * wA, a.z - lz * wA,
          b.x - lx * wB, b.y - ly * wB, b.z - lz * wB,
          b.x + lx * wB, b.y + ly * wB, b.z + lz * wB,
        ];
        for (let k = 0; k < 18; k++) pArr[base * 3 + k] = verts[k];

        const alphas = [alphaA, alphaA, alphaB, alphaA, alphaB, alphaB];
        for (let v = 0; v < 6; v++) {
          const ci = (base + v) * 4;
          cArr[ci] = 0.88;
          cArr[ci + 1] = 0.94;
          cArr[ci + 2] = 1.0;
          cArr[ci + 3] = alphas[v];
        }
      }

      vr.mesh.visible = anyVisible;
      if (anyVisible) {
        vr.posAttr.needsUpdate = true;
        vr.colAttr.needsUpdate = true;
      }
    }
  }

  public shiftWorld(dx: number, dz: number): void {
    if (dx === 0 && dz === 0) return;
    for (let i = 0; i < this.maxPuffs; i++) {
      if (this.puffs[i].active) {
        this.puffs[i].x += dx;
        this.puffs[i].z += dz;
      }
    }
    if (this.hasPrevWheels) {
      this.prevWheelPos[0].x += dx;
      this.prevWheelPos[0].z += dz;
      this.prevWheelPos[1].x += dx;
      this.prevWheelPos[1].z += dz;
    }
    for (const r of this.ribbons) {
      const pArr = r.posAttr.array as Float32Array;
      const cArr = r.colAttr.array as Float32Array;
      for (let v = 0; v < r.maxQuads * 6; v++) {
        if (cArr[v * 4 + 3] > 0.001) {
          pArr[v * 3] += dx;
          pArr[v * 3 + 2] += dz;
        }
      }
      if (r.hasPrev) {
        r.prevLx += dx;
        r.prevLz += dz;
        r.prevRx += dx;
        r.prevRz += dz;
      }
      r.posAttr.needsUpdate = true;
    }
    for (const vr of this.vortexRibbons) {
      for (const pt of vr.points) {
        pt.x += dx;
        pt.z += dz;
      }
    }
  }

  public clear(): void {
    this.hasPrevWheels = false;
    this.smokeDistAccum = 0;
    this.dirtDistAccum = 0;
    this.waterSprayAccum = 0;
    this.wakeAccum = 0;
    for (let i = 0; i < this.maxPuffs; i++) {
      this.puffs[i].active = false;
    }
    this.smokeMesh.count = 0;

    for (const r of this.ribbons) {
      r.hasPrev = false;
      r.cursor = 0;
      (r.colAttr.array as Float32Array).fill(0);
      r.colAttr.needsUpdate = true;
    }
    for (const vr of this.vortexRibbons) {
      for (const pt of vr.points) pt.alpha = 0;
      (vr.colAttr.array as Float32Array).fill(0);
      vr.colAttr.needsUpdate = true;
      vr.mesh.visible = false;
    }
  }

  public setLighting(tod: 'morning' | 'noon' | 'sunset' | 'night', sunDir: THREE.Vector3): void {
    this.smokeMat.uniforms.uSunDir.value.copy(sunDir).normalize();
    this.smokeMat.uniforms.uNightFactor.value = tod === 'night' ? 1.0 : tod === 'sunset' ? 0.35 : 0.0;
    // Balanced Time-of-Day ambient brightness scalar: 0.34 Night (readable charcoal-blue drift clouds lit by taillights), 0.68 Sunset, 1.0 Day
    this.smokeMat.uniforms.uAmbientScalar.value =
      tod === 'night' ? 0.34 : tod === 'sunset' ? 0.68 : 1.0;
    if (tod === 'morning') {
      this.smokeMat.uniforms.uSunCol.value.setHex(0xfff4e0);
      this.smokeMat.uniforms.uShadowCol.value.setHex(0x647080);
    } else if (tod === 'noon') {
      this.smokeMat.uniforms.uSunCol.value.setHex(0xfffdf8);
      this.smokeMat.uniforms.uShadowCol.value.setHex(0x6a7684);
    } else if (tod === 'sunset') {
      this.smokeMat.uniforms.uSunCol.value.setHex(0xffd2a4);
      this.smokeMat.uniforms.uShadowCol.value.setHex(0x525264);
    } else {
      this.smokeMat.uniforms.uSunCol.value.setHex(0x6e8ec4);
      this.smokeMat.uniforms.uShadowCol.value.setHex(0x1e2430);
    }
  }

  public update(
    st: VehicleState,
    dt: number,
    activeDriving: boolean,
    throttle = 0,
    exhaustFlashStrength = 0
  ): void {
    this.simTime += dt;
    this.smokeMat.uniforms.uTime.value = this.simTime;

    // Rear brake-light crimson emitter + anti-lag fiery orange exhaust emitter illuminating smoke & spray!
    this.smokeMat.uniforms.uBrakePos.value.set(
      st.position.x - st.forward.x * 2.22,
      st.position.y + 0.68,
      st.position.z - st.forward.z * 2.22
    );
    this.smokeMat.uniforms.uBrakePower.value =
      st.brakeLightIntensity > 0.55 ? 1.15 : 0.28;

    this.smokeMat.uniforms.uExhaustPos.value.set(
      st.position.x - st.forward.x * 2.38,
      st.position.y + 0.46,
      st.position.z - st.forward.z * 2.38
    );
    this.smokeMat.uniforms.uExhaustPower.value = Math.max(0, Math.min(1.6, exhaustFlashStrength));

    // Exact world positions of RL (index 2) and RR (index 3) rear tire contact patches
    const rearOffsets = [WHEEL_OFFSETS[2], WHEEL_OFFSETS[3]];
    const currWheels = rearOffsets.map((w) => ({
      x: st.position.x + st.left.x * w.x + st.forward.x * w.z,
      y: st.position.y + st.left.y * w.x + st.forward.y * w.z + 0.036,
      z: st.position.z + st.left.z * w.x + st.forward.z * w.z,
    }));

    const isOffRoad = st.surfaceType !== 'asphalt';
    const inWater = st.inWater && st.waterDepth > 0.04;

    // 0. Two-Zone Water Entry Splash Crown + Continuous 4-Wheel Rooster-Tail Spray + V-Foam Wake!
    if (st.waterSplashImpulse > 0.1) {
      this.emitWaterSplash(st, st.waterSplashImpulse);
    }

    if (activeDriving && inWater && !st.isAirborne && st.speedMs > 2.2) {
      const depthNorm = Math.min(1.0, st.waterDepth / 0.6);
      const speedNorm = Math.min(1.0, st.speedKmh / 140);
      const sprayRate = (26 + speedNorm * 48) * (0.45 + depthNorm * 0.75);
      this.waterSprayAccum += dt * sprayRate;
      const sprayCount = Math.min(6, Math.floor(this.waterSprayAccum));
      this.waterSprayAccum -= sprayCount;

      for (let wIdx = 0; wIdx < 4; wIdx++) {
        const w = WHEEL_OFFSETS[wIdx];
        const sideSign = w.x >= 0 ? 1 : -1;
        const isRear = wIdx >= 2;
        const wx = st.position.x + st.left.x * w.x + st.forward.x * w.z;
        const wy = st.position.y + 0.10;
        const wz = st.position.z + st.left.z * w.x + st.forward.z * w.z;

        const perWheel = isRear ? sprayCount : Math.max(0, Math.floor(sprayCount * 0.55));
        for (let k = 0; k < perWheel; k++) {
          const outPush = sideSign * (1.8 + speedNorm * 4.2 + Math.random() * 1.8);
          const backKick = (isRear ? 3.5 : 1.5) + speedNorm * 5.2;
          const upThrow = (2.0 + speedNorm * 3.8 + Math.random() * 1.5) * (isRear ? 1.15 : 0.75);
          this.spawnPuff(
            'jet',
            wx - st.forward.x * (0.15 + Math.random() * 0.35) + st.left.x * sideSign * 0.14,
            wy + Math.random() * 0.14,
            wz - st.forward.z * (0.15 + Math.random() * 0.35) + st.left.z * sideSign * 0.14,
            st.position.y,
            st.velX * 0.24 - st.forward.x * backKick + st.left.x * outPush,
            upThrow,
            st.velZ * 0.24 - st.forward.z * backKick + st.left.z * outPush,
            1.8,
            0.0,
            0.35 + speedNorm * 0.32,
            1.65 + speedNorm * 1.9,
            0.55 + Math.random() * 0.45,
            Math.min(0.88, 0.48 + speedNorm * 0.34),
            2.6,
            0.90,
            0.96,
            1.0,
            9.5,
            1
          );
        }
      }

      // Trailing V-shaped surface foam wake + hot exhaust steam hiss wisps
      this.wakeAccum += dt * (14 + speedNorm * 22);
      const wakeCount = Math.min(4, Math.floor(this.wakeAccum));
      this.wakeAccum -= wakeCount;
      for (let k = 0; k < wakeCount; k++) {
        for (const side of [-1, 1]) {
          this.spawnPuff(
            'hang',
            st.position.x - st.forward.x * 1.65 + st.left.x * (side * 1.05),
            st.position.y + 0.06,
            st.position.z - st.forward.z * 1.65 + st.left.z * (side * 1.05),
            st.position.y,
            st.left.x * (side * (1.8 + speedNorm * 2.8)) - st.forward.x * 1.2,
            0.12,
            st.left.z * (side * (1.8 + speedNorm * 2.8)) - st.forward.z * 1.2,
            1.5,
            0.02,
            0.55 + depthNorm * 0.3,
            2.6 + speedNorm * 1.8,
            1.9 + Math.random() * 0.9,
            0.48 + depthNorm * 0.22,
            0.9,
            0.88,
            0.96,
            0.98,
            0,
            1
          );
        }
        // Subtle hot exhaust steam plume when wading
        if (st.waterDepth > 0.22 && Math.random() < 0.45) {
          this.spawnPuff(
            'jet',
            st.position.x - st.forward.x * 2.3,
            st.position.y + 0.38,
            st.position.z - st.forward.z * 2.3,
            st.position.y,
            -st.forward.x * 2.2 + (Math.random() - 0.5) * 1.0,
            1.4 + Math.random() * 0.9,
            -st.forward.z * 2.2 + (Math.random() - 0.5) * 1.0,
            1.9,
            0.35,
            0.35,
            1.8,
            1.1,
            0.46,
            1.5,
            0.94,
            0.97,
            1.0,
            0,
            1
          );
        }
      }
    } else {
      this.waterSprayAccum = 0;
      this.wakeAccum = 0;
    }

    // 1. Forza Drift Smoke + Crisp Slip-Scaled Skidmark Ribbons:
    //    - ZERO smoke under 30 km/h, ZERO smoke on straight-line W launch/acceleration, ZERO smoke in Reverse (gear < 0)!
    //    - Visible, lush, translucent billowing drift clouds whenever drifting (slipAngleDeg > 9.5 or st.isDrifting) at >= 30 km/h,
    //      distance-spaced (0.42m) and low-profile (<= groundY + 0.90m) so it NEVER forms a blinding wall!
    const isReverse = st.gear < 0 || st.gearLabel === 'R';
    const slipAngleDeg = Math.abs(st.driftAngle) * (180 / Math.PI);
    const stepDx = this.hasPrevWheels ? currWheels[0].x - this.prevWheelPos[0].x : 0;
    const stepDz = this.hasPrevWheels ? currWheels[0].z - this.prevWheelPos[0].z : 0;
    const stepDist = this.hasPrevWheels && Math.hypot(stepDx, stepDz) < 95 ? Math.hypot(stepDx, stepDz) : 0;

    const heat = Math.max(0, Math.min(1, st.tireHeat));
    const shouldLaySkids =
      activeDriving && !st.isAirborne && !inWater && !isReverse && st.speedKmh >= 20 && st.isDrifting;
    const shouldEmitDriftSmoke =
      activeDriving &&
      !st.isAirborne &&
      !inWater &&
      !isReverse &&
      st.speedKmh >= 28 &&
      st.isDrifting &&
      (slipAngleDeg >= 10 || st.driftIntensity >= 0.30);

    if (shouldLaySkids) {
      this.skidStepAccum += dt;
      if (this.skidStepAccum >= 0.014) {
        this.skidStepAccum = 0;
        const slipNorm = Math.min(1, Math.max(0, (slipAngleDeg - 7.5) / 24));
        const markAlpha = Math.min(0.86, 0.36 + Math.max(slipNorm, heat * 0.75) * 0.50);
        for (let i = 0; i < 2; i++) {
          this.appendSkidQuad(
            this.ribbons[i],
            currWheels[i].x,
            currWheels[i].y,
            currWheels[i].z,
            st.left.x,
            st.left.y,
            st.left.z,
            markAlpha,
            st.surfaceType
          );
        }
      }
    } else {
      for (const r of this.ribbons) {
        r.hasPrev = false;
      }
    }

    if (shouldEmitDriftSmoke && stepDist > 0) {
      this.smokeDistAccum += stepDist;
      const spawns = Math.min(4, Math.floor(this.smokeDistAccum / 0.26));
      if (spawns > 0) {
        this.smokeDistAccum -= spawns * 0.26;
        const speedBlend = Math.min(1, Math.max(0, (st.speedKmh - 28) / 55));
        const slipBlend = Math.min(1, Math.max(0, (slipAngleDeg - 10) / 22));
        const smokePower = Math.min(
          1.0,
          Math.max(0.48, 0.42 + 0.58 * Math.max(heat, slipBlend, st.driftIntensity)) * (0.65 + 0.35 * speedBlend)
        );
        const slipDir = Math.sign(st.driftAngle || 1);

        // Biome-aware base tints (lush sunlit white-silver on asphalt, earthy tan/ochre off-road)
        const isSand = st.surfaceType === 'sand';
        const isJungle = st.surfaceType === 'jungle';
        const sR = isOffRoad ? (isSand ? 0.88 : isJungle ? 0.62 : 0.70) : 0.94;
        const sG = isOffRoad ? (isSand ? 0.78 : isJungle ? 0.58 : 0.58) : 0.96;
        const sB = isOffRoad ? (isSand ? 0.56 : isJungle ? 0.42 : 0.42) : 0.99;

        for (let i = 0; i < 2; i++) {
          const prev = this.hasPrevWheels ? this.prevWheelPos[i] : currWheels[i];
          const curr = currWheels[i];
          const sideSign = i === 0 ? 1 : -1;

          for (let k = 0; k < spawns; k++) {
            const frac = spawns > 1 ? k / (spawns - 1) : 1;
            const bx = prev.x + (curr.x - prev.x) * frac;
            const by = prev.y + (curr.y - prev.y) * frac;
            const bz = prev.z + (curr.z - prev.z) * frac;

            const sx = bx - st.forward.x * (0.18 + Math.random() * 0.24) + st.left.x * (sideSign * 0.24);
            const sy = by + 0.14 + Math.random() * 0.14;
            const sz = bz - st.forward.z * (0.18 + Math.random() * 0.24) + st.left.z * (sideSign * 0.24);

            // Push rich drift curls backward & outward into the slip wake so both rear wheels trail thick volumetric plumes!
            const lateralPush = -slipDir * (2.2 + smokePower * 3.2) + sideSign * 1.1;
            const vx = -st.forward.x * 5.8 + st.left.x * lateralPush;
            const vy = 0.38 + Math.random() * 0.30;
            const vz = -st.forward.z * 5.8 + st.left.z * lateralPush;

            // Core rear-tire jet plume (0.48m -> 2.0m..2.85m billowing cloud, 0.34..0.52 alpha)
            const startSize = 0.48;
            const endSize = 2.0 + smokePower * 0.85;
            const maxLife = 2.0 + smokePower * 1.3;
            const peakAlpha = Math.min(0.52, 0.32 + smokePower * 0.20);

            this.spawnPuff(
              'jet',
              sx,
              sy,
              sz,
              by,
              vx,
              vy,
              vz,
              2.0,
              0.12,
              startSize,
              endSize,
              maxLife,
              peakAlpha,
              2.1,
              sR,
              sG,
              sB
            );

            // Every 2nd spawn adds a wider lingering hang-cloud curling behind the corner for authentic Forza drift trails!
            this.driftHangToggle = (this.driftHangToggle + 1) & 1;
            if (this.driftHangToggle === 0) {
              this.spawnPuff(
                'hang',
                sx - st.forward.x * 0.35 + st.left.x * (-slipDir * 0.35),
                sy + 0.12,
                sz - st.forward.z * 0.35 + st.left.z * (-slipDir * 0.35),
                by,
                -st.forward.x * 3.2 + st.left.x * (lateralPush * 0.72),
                0.28 + Math.random() * 0.20,
                -st.forward.z * 3.2 + st.left.z * (lateralPush * 0.72),
                1.65,
                0.10,
                0.68,
                2.55 + smokePower * 0.85,
                2.7 + smokePower * 1.4,
                Math.min(0.40, 0.24 + smokePower * 0.16),
                1.25,
                sR,
                sG,
                sB
              );
            }
          }
        }
      }
    } else {
      this.smokeDistAccum = 0;
    }

    // 2. Rural Shoulder Dirt / Sand / Grass Kick-Up Plumes (distance-gated, low-profile, darkened by Time-of-Day!)
    if (activeDriving && !st.isAirborne && !inWater && !isReverse && isOffRoad && st.speedKmh >= 34 && stepDist > 0) {
      this.dirtDistAccum += stepDist;
      const dirtSpawns = Math.min(2, Math.floor(this.dirtDistAccum / 0.58));
      if (dirtSpawns > 0) {
        this.dirtDistAccum -= dirtSpawns * 0.58;
        const spdFactor = Math.min(1.0, (st.speedKmh - 34) / 110);
        const isSand = st.surfaceType === 'sand';
        const isJungle = st.surfaceType === 'jungle';
        const dR = isSand ? 0.86 : isJungle ? 0.56 : 0.66;
        const dG = isSand ? 0.75 : isJungle ? 0.52 : 0.52;
        const dB = isSand ? 0.52 : isJungle ? 0.36 : 0.36;
        for (let i = 0; i < 2; i++) {
          const curr = currWheels[i];
          const sideSign = i === 0 ? 1 : -1;
          for (let k = 0; k < dirtSpawns; k++) {
            this.spawnPuff(
              'jet',
              curr.x - st.forward.x * (0.28 + Math.random() * 0.25) + st.left.x * sideSign * 0.18,
              curr.y + 0.08 + Math.random() * 0.10,
              curr.z - st.forward.z * (0.28 + Math.random() * 0.25) + st.left.z * sideSign * 0.18,
              curr.y,
              -st.forward.x * 6.8 + st.left.x * (sideSign * 1.1 + (Math.random() - 0.5) * 0.9),
              0.24 + Math.random() * 0.22,
              -st.forward.z * 6.8 + st.left.z * (sideSign * 1.1 + (Math.random() - 0.5) * 0.9),
              2.3,
              0.04,
              0.32,
              0.92 + spdFactor * 0.48,
              1.05 + Math.random() * 0.55,
              Math.min(0.24, 0.12 + spdFactor * 0.12),
              1.6,
              dR,
              dG,
              dB
            );
          }
        }
      }
    } else {
      this.dirtDistAccum = 0;
    }

    // 3. Update Rear-Wingtip Aerodynamic Vortex Airflow Ribbons (>170 km/h)
    this.updateVortexRibbons(st, dt, activeDriving);

    this.prevWheelPos[0].x = currWheels[0].x;
    this.prevWheelPos[0].y = currWheels[0].y;
    this.prevWheelPos[0].z = currWheels[0].z;
    this.prevWheelPos[1].x = currWheels[1].x;
    this.prevWheelPos[1].y = currWheels[1].y;
    this.prevWheelPos[1].z = currWheels[1].z;
    this.hasPrevWheels = true;

    // 4. Advance all active smoke / dust / water spray clouds & compact tightly for partial GPU upload!
    const posArr = this.aWorldPos.array as Float32Array;
    const paramArr = this.aParams.array as Float32Array;
    const ageArr = this.aAge.array as Float32Array;
    const tintArr = this.aTint.array as Float32Array;
    let activeCount = 0;

    const windX = 0.55 + Math.sin(this.simTime * 0.27) * 0.20;
    const windZ = 0.32 + Math.cos(this.simTime * 0.21) * 0.16;

    for (let i = 0; i < this.maxPuffs; i++) {
      const p = this.puffs[i];
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        continue;
      }

      const t = p.life / p.maxLife;
      const dragDecay = Math.exp(-p.drag * dt);

      const mature = p.isSpray ? 0 : Math.min(1, p.life * 0.45);
      const swirlX = Math.sin(this.simTime * 0.7 + p.swirlPhase) * 0.28 * mature;
      const swirlZ = Math.cos(this.simTime * 0.65 + p.swirlPhase) * 0.28 * mature;

      p.x += (p.vx + (windX + swirlX) * mature) * dt;
      p.y += p.vy * dt;
      p.z += (p.vz + (windZ + swirlZ) * mature) * dt;

      p.vx *= dragDecay;
      p.vz *= dragDecay;
      if (p.gravity > 0) {
        p.vy -= p.gravity * dt;
      } else {
        p.vy = p.vy * Math.exp(-1.4 * dt) + p.buoyancy * (1 - t * 0.80) * dt;
      }
      p.roll += p.rollVel * (1 - t * 0.65) * dt;

      const rapidExpand = 1 - Math.exp(-p.life * (p.isSpray ? 1.8 : 1.25));
      const slowBillow = 0.72 * rapidExpand + 0.28 * Math.sqrt(t);
      const rawSize = p.startSize + (p.endSize - p.startSize) * slowBillow;
      const size = p.isSpray ? rawSize : Math.min(3.4, rawSize);

      const minY = p.groundY + size * (p.isSpray ? 0.10 : 0.24);
      if (p.y < minY) {
        p.y = minY;
        if (p.vy < 0) p.vy = 0;
      }
      // Keep billowing drift smoke low enough to never obscure the road ahead
      if (!p.isSpray) {
        const maxY = p.groundY + 1.55;
        if (p.y > maxY) {
          p.y = maxY;
          if (p.vy > 0) p.vy = 0;
        }
      }

      const fadeIn = Math.min(1, p.life / (p.isSpray ? 0.05 : 0.06));
      const fadeOut = p.isSpray
        ? Math.pow(1 - t, 1.15)
        : Math.pow(1 - t, 1.25);
      const rawAlpha = p.peakAlpha * fadeIn * fadeOut;
      const alpha = p.isSpray ? rawAlpha : Math.min(0.54, rawAlpha);

      const outIdx = activeCount++;
      posArr[outIdx * 3] = p.x;
      posArr[outIdx * 3 + 1] = p.y;
      posArr[outIdx * 3 + 2] = p.z;

      paramArr[outIdx * 4] = size;
      paramArr[outIdx * 4 + 1] = alpha;
      paramArr[outIdx * 4 + 2] = p.roll;
      paramArr[outIdx * 4 + 3] = p.tileCode;
      ageArr[outIdx] = t;
      tintArr[outIdx * 3] = p.r;
      tintArr[outIdx * 3 + 1] = p.g;
      tintArr[outIdx * 3 + 2] = p.b;
    }

    // Upload ONLY the active slice (0..activeCount) to GPU; zero upload & zero draw calls when activeCount === 0!
    this.smokeMesh.count = activeCount;
    if (activeCount > 0) {
      this.aWorldPos.clearUpdateRanges();
      this.aWorldPos.addUpdateRange(0, activeCount * 3);
      this.aWorldPos.needsUpdate = true;

      this.aParams.clearUpdateRanges();
      this.aParams.addUpdateRange(0, activeCount * 4);
      this.aParams.needsUpdate = true;

      this.aAge.clearUpdateRanges();
      this.aAge.addUpdateRange(0, activeCount);
      this.aAge.needsUpdate = true;

      this.aTint.clearUpdateRanges();
      this.aTint.addUpdateRange(0, activeCount * 3);
      this.aTint.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.smokeMesh.geometry.dispose();
    this.smokeMat.dispose();
    for (const r of this.ribbons) {
      r.mesh.geometry.dispose();
      (r.mesh.material as THREE.Material).dispose();
    }
    for (const vr of this.vortexRibbons) {
      vr.mesh.geometry.dispose();
      (vr.mesh.material as THREE.Material).dispose();
    }
  }
}
