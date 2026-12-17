import * as THREE from 'three';

interface FireworkRocket {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  fuse: number;
  paletteIndex: number;
  style: 'chrysanthemum' | 'willow';
}

interface FireworkParticle {
  active: boolean;
  life: number;
  maxLife: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  drag: number;
  gravity: number;
  r: number;
  g: number;
  b: number;
  baseSize: number;
  twinklePhase: number;
}

const PALETTES: Array<[number, number, number]> = [
  [1.0, 0.82, 0.28], // Festival HDR Gold
  [1.0, 0.20, 0.66], // Neon Magenta
  [0.14, 0.94, 1.0], // Horizon Cyan
  [0.20, 1.0, 0.56], // Emerald Spark
  [1.0, 0.44, 0.14], // Sunset Amber
];

const LAUNCH_ANCHORS: Array<{ x: number; y: number; z: number }> = [
  { x: 0, y: 18, z: -65 },      // Downtown Skyline North
  { x: -68, y: 18, z: 42 },     // Downtown Skyline West
  { x: -205, y: 8, z: -315 },   // Golden Coast Beach Horizon
  { x: -95, y: 8, z: -390 },    // Golden Coast Bay
  { x: 168, y: 9, z: 178 },     // Emerald Lagoon Waterfront
  { x: 58, y: 26, z: 335 },     // Highland Danger-Sign Summit
];

/**
 * Horizon Night Festival Sky Fireworks:
 * - Single pre-allocated THREE.Points buffer (600 points max, 1 draw call, zero GC!)
 * - Periodic rising mortar trails -> vibrant chrysanthemum & willow HDR star bursts
 *   over Downtown skyline, Golden Coast beach horizon, Emerald Lagoon & Highland Danger-Sign ramps.
 * - Zero PointLights — pure additive HDR bloom glow!
 */
export class SkyFireworksSystem {
  public readonly points: THREE.Points;

  private readonly maxPoints = 600;
  private readonly particles: FireworkParticle[] = [];
  private readonly rockets: FireworkRocket[] = [];
  private cursor = 0;

  private readonly posAttr: THREE.BufferAttribute;
  private readonly colAttr: THREE.BufferAttribute;
  private readonly sizeAttr: THREE.BufferAttribute;
  private readonly material: THREE.ShaderMaterial;

  private active = false;
  private launchTimer = 0.4;
  private simTime = 0;
  private originX = 0;
  private originZ = 0;

  constructor() {
    const positions = new Float32Array(this.maxPoints * 3);
    const colors = new Float32Array(this.maxPoints * 3);
    const sizes = new Float32Array(this.maxPoints);

    const geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(positions, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colAttr = new THREE.BufferAttribute(colors, 3);
    this.colAttr.setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr = new THREE.BufferAttribute(sizes, 1);
    this.sizeAttr.setUsage(THREE.DynamicDrawUsage);

    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('aColor', this.colAttr);
    geo.setAttribute('aSize', this.sizeAttr);

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.75) },
      },
      vertexShader: `
        uniform float uPixelRatio;
        attribute vec3 aColor;
        attribute float aSize;
        varying vec3 vColor;
        varying float vSize;
        void main() {
          vColor = aColor;
          vSize = aSize;
          if (aSize <= 0.01) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            gl_PointSize = 0.0;
            return;
          }
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          float dist = max(12.0, -mv.z);
          gl_PointSize = clamp((aSize * 290.0 * uPixelRatio) / dist, 1.8, 38.0);
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        varying float vSize;
        void main() {
          if (vSize <= 0.01) discard;
          vec2 c = gl_PointCoord * 2.0 - 1.0;
          float r2 = dot(c, c);
          if (r2 > 1.0) discard;
          float core = exp(-r2 * 5.2);
          float halo = pow(1.0 - r2, 2.1) * 0.65;
          float intensity = core * 1.45 + halo;
          // HDR luminance > 1.0 so UnrealBloomPass blooms festival star bursts crisply!
          gl_FragColor = vec4(vColor * intensity * 2.6, clamp(intensity, 0.0, 1.0));
        }
      `,
    });

    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 8;
    this.points.visible = false;

    for (let i = 0; i < this.maxPoints; i++) {
      this.particles.push({
        active: false,
        life: 0,
        maxLife: 1.5,
        x: 0,
        y: -999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        drag: 1.2,
        gravity: 9.8,
        r: 1,
        g: 1,
        b: 1,
        baseSize: 1.0,
        twinklePhase: 0,
      });
    }
    for (let i = 0; i < 6; i++) {
      this.rockets.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        fuse: 0,
        paletteIndex: 0,
        style: 'chrysanthemum',
      });
    }
  }

  public setEnabled(enabled: boolean, carX = 0, carZ = 0, fwdX = 0, fwdZ = 1): void {
    if (this.active === enabled) return;
    this.active = enabled;
    this.points.visible = enabled;
    if (enabled) {
      this.launchTimer = 0.55;
      // Immediately seed 1 live forward chrysanthemum burst + 2 rising festival mortars in the player's vista!
      const len = Math.hypot(fwdX, fwdZ) || 1;
      const fx = fwdX / len;
      const fz = fwdZ / len;
      const rx = -fz;
      const rz = fx;
      this.detonateRocket({
        active: false,
        x: carX + fx * 155 + rx * 28,
        y: 68,
        z: carZ + fz * 155 + rz * 28,
        vx: 0,
        vy: 0,
        vz: 0,
        fuse: 0,
        paletteIndex: 0, // HDR Gold + Cyan double-ring
        style: 'chrysanthemum',
      });
      this.detonateRocket({
        active: false,
        x: carX + fx * 195 - rx * 42,
        y: 82,
        z: carZ + fz * 195 - rz * 42,
        vx: 0,
        vy: 0,
        vz: 0,
        fuse: 0,
        paletteIndex: 1, // Neon Magenta + Emerald
        style: 'willow',
      });
      this.launchRocket(carX, carZ, fx, fz, true);
    } else {
      this.clear();
    }
  }

  public setOriginOffset(ox: number, oz: number): void {
    this.originX = ox;
    this.originZ = oz;
    this.points.position.set(-ox, 0, -oz);
  }

  public clear(): void {
    for (const r of this.rockets) r.active = false;
    const sizeArr = this.sizeAttr.array as Float32Array;
    for (let i = 0; i < this.maxPoints; i++) {
      this.particles[i].active = false;
      sizeArr[i] = 0;
    }
    this.sizeAttr.needsUpdate = true;
  }

  private spawnParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    drag: number,
    gravity: number,
    r: number,
    g: number,
    b: number,
    maxLife: number,
    baseSize: number
  ): void {
    const p = this.particles[this.cursor];
    this.cursor = (this.cursor + 1) % this.maxPoints;
    p.active = true;
    p.life = 0;
    p.maxLife = maxLife;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.drag = drag;
    p.gravity = gravity;
    p.r = r;
    p.g = g;
    p.b = b;
    p.baseSize = baseSize;
    p.twinklePhase = Math.random() * Math.PI * 2;
  }

  private launchRocket(carX: number, carZ: number, fwdX: number, fwdZ: number, inForwardVista: boolean): void {
    const slot = this.rockets.find((r) => !r.active);
    if (!slot) return;

    let ax: number;
    let ay: number;
    let az: number;
    if (inForwardVista) {
      // Launch in the player's forward sky vista (135..225m ahead, ±65m lateral) so festival fireworks always light up the horizon!
      const len = Math.hypot(fwdX, fwdZ) || 1;
      const fx = fwdX / len;
      const fz = fwdZ / len;
      const rx = -fz;
      const rz = fx;
      const dist = 135 + Math.random() * 90;
      const side = (Math.random() - 0.5) * 130;
      ax = carX + fx * dist + rx * side;
      az = carZ + fz * dist + rz * side;
      ay = 18;
    } else {
      const anchor = LAUNCH_ANCHORS[Math.floor(Math.random() * LAUNCH_ANCHORS.length)];
      ax = anchor.x + (Math.random() - 0.5) * 48;
      ay = anchor.y;
      az = anchor.z + (Math.random() - 0.5) * 48;
    }

    slot.active = true;
    slot.x = ax;
    slot.y = ay;
    slot.z = az;
    slot.vx = (Math.random() - 0.5) * 7;
    slot.vy = 52 + Math.random() * 18;
    slot.vz = (Math.random() - 0.5) * 7;
    slot.fuse = 0.95 + Math.random() * 0.45;
    slot.paletteIndex = Math.floor(Math.random() * PALETTES.length);
    slot.style = Math.random() < 0.62 ? 'chrysanthemum' : 'willow';
  }

  private detonateRocket(r: FireworkRocket): void {
    const [pr, pg, pb] = PALETTES[r.paletteIndex];
    const [sr, sg, sb] = PALETTES[(r.paletteIndex + 2) % PALETTES.length];
    const isWillow = r.style === 'willow';
    const count = isWillow ? 64 : 76;

    // Bright flash core spark
    this.spawnParticle(r.x, r.y, r.z, 0, 0, 0, 2.0, 0, 1.0, 0.98, 0.92, 0.24, 5.2);

    for (let i = 0; i < count; i++) {
      // Fibonacci sphere distribution for crisp symmetrical festival shell burst
      const u = (i + 0.5) / count;
      const phi = Math.acos(1 - 2 * u);
      const theta = Math.PI * (1 + Math.sqrt(5)) * i + Math.random() * 0.14;
      const dirX = Math.sin(phi) * Math.cos(theta);
      const dirY = Math.cos(phi);
      const dirZ = Math.sin(phi) * Math.sin(theta);

      const innerRing = i % 4 === 0;
      const speed = (innerRing ? 14 : 26 + Math.random() * 10) * (isWillow ? 0.86 : 1.05);
      const cr = innerRing ? sr : pr;
      const cg = innerRing ? sg : pg;
      const cb = innerRing ? sb : pb;

      this.spawnParticle(
        r.x,
        r.y,
        r.z,
        dirX * speed,
        dirY * speed + 4.0,
        dirZ * speed,
        isWillow ? 0.85 : 1.35,
        isWillow ? 11.2 : 6.8,
        cr,
        cg,
        cb,
        isWillow ? 2.1 + Math.random() * 0.7 : 1.45 + Math.random() * 0.55,
        isWillow ? 2.2 : 2.6
      );
    }
  }

  public update(
    dt: number,
    carX: number,
    carZ: number,
    fwdX = 0,
    fwdZ = 1
  ): { burstTriggered: boolean; burstIntensity: number } {
    if (!this.active) {
      return { burstTriggered: false, burstIntensity: 0 };
    }

    const safeDt = Math.min(dt, 0.05);
    this.simTime += safeDt;

    // Periodic festival mortar launches (biased into forward horizon vista)
    this.launchTimer -= safeDt;
    if (this.launchTimer <= 0) {
      this.launchTimer = 1.25 + Math.random() * 1.45;
      this.launchRocket(carX, carZ, fwdX, fwdZ, Math.random() < 0.78);
      if (Math.random() < 0.42) {
        this.launchRocket(carX, carZ, fwdX, fwdZ, true);
      }
    }

    let burstTriggered = false;
    let burstIntensity = 0;

    for (const r of this.rockets) {
      if (!r.active) continue;
      r.x += r.vx * safeDt;
      r.y += r.vy * safeDt;
      r.z += r.vz * safeDt;
      r.vy -= 9.5 * safeDt;
      r.fuse -= safeDt;

      // Rising mortar golden spark trail
      if (Math.random() < safeDt * 24) {
        this.spawnParticle(
          r.x,
          r.y,
          r.z,
          (Math.random() - 0.5) * 2.2,
          -3.0 - Math.random() * 3.0,
          (Math.random() - 0.5) * 2.2,
          1.8,
          6.0,
          1.0,
          0.76,
          0.35,
          0.38,
          1.4
        );
      }

      if (r.fuse <= 0) {
        r.active = false;
        this.detonateRocket(r);
        const dist = Math.hypot(r.x - carX, r.z - carZ);
        burstTriggered = true;
        burstIntensity = Math.max(burstIntensity, Math.max(0.22, Math.min(0.85, 1.0 - dist / 460)));
      }
    }

    const posArr = this.posAttr.array as Float32Array;
    const colArr = this.colAttr.array as Float32Array;
    const sizeArr = this.sizeAttr.array as Float32Array;
    let dirty = false;

    for (let i = 0; i < this.maxPoints; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      dirty = true;
      p.life += safeDt;
      if (p.life >= p.maxLife) {
        p.active = false;
        sizeArr[i] = 0;
        continue;
      }

      const t = p.life / p.maxLife;
      const damp = Math.exp(-p.drag * safeDt);
      p.vx *= damp;
      p.vy = p.vy * damp - p.gravity * safeDt;
      p.vz *= damp;
      p.x += p.vx * safeDt;
      p.y += p.vy * safeDt;
      p.z += p.vz * safeDt;

      const fade = Math.pow(1 - t, 1.35);
      const twinkle = 0.72 + 0.28 * Math.sin(this.simTime * 22.0 + p.twinklePhase);
      const lum = fade * twinkle;

      posArr[i * 3] = p.x;
      posArr[i * 3 + 1] = p.y;
      posArr[i * 3 + 2] = p.z;
      colArr[i * 3] = p.r * lum;
      colArr[i * 3 + 1] = p.g * lum;
      colArr[i * 3 + 2] = p.b * lum;
      sizeArr[i] = p.baseSize * (0.45 + 0.55 * fade);
    }

    if (dirty) {
      this.posAttr.needsUpdate = true;
      this.colAttr.needsUpdate = true;
      this.sizeAttr.needsUpdate = true;
    }

    return { burstTriggered, burstIntensity };
  }

  public dispose(): void {
    this.points.geometry.dispose();
    this.material.dispose();
  }
}
