import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TimeOfDay, TrafficVehicleClass } from '../game/types';
import { TrafficCarState } from '../game/vehiclePhysics';
import { McLarenRivalTemplate } from './mclarenRig';
import { ProceduralTextureSet } from './textures';

// Iconic McLaren Factory Paint Palette for Rival P1 GTR Fleet
const RIVAL_PALETTE = [
  0xf0560a, // Volcano Papaya Orange
  0x0e62dc, // Pacific Cobalt Blue
  0xeef2f7, // Glacier Pearlescent White
  0x0b6b42, // British Racing Green
  0xf2b705, // Volcano Yellow
  0x5c20b8, // Amethyst GTR
  0x9aa4b2, // Titanium Silver
  0xd11124, // Corsa Red
];

// Realistic California Pacific Freight & Civilian Paint Palettes (clamped to physically grounded albedo)
const SEMI_CAB_PALETTE = [
  0x9e1b1b, // Pacific Red Freight
  0x1d469e, // Cobalt Logistics
  0xcfd5dc, // Clamped Glacier White
  0x242c38, // Stealth Graphite
  0x126660, // Coastal Teal
  0xb8650c, // Golden Amber
  0x354356, // Steel Blue
  0x6b2c14, // Copper Express
];

const SEMI_TRAILER_PALETTE = [
  0xcfd5dc, // Clamped Reefer White (#cfd5dc max — zero flat white blowout)
  0xbcc4ce, // Brushed Aluminum Silver
  0x223856, // Pacific Maritime Navy
  0xc8ced6, // Clamped Frost Logistics White
  0x262c36, // Carbon Motorsport Hauler
  0xc4cbd4, // Satin Cargo Grey-White
  0x881e1e, // Express Red Cargo
  0xc2cad3, // Coastal Pearl Freight
];

const CIVILIAN_PALETTE = [
  0xc8d0da, // Pearl Silver
  0x202938, // Midnight Slate
  0x2252b8, // Pacific Blue
  0x841c24, // Deep Burgundy
  0xcfd5dc, // Clamped Alpine White
  0x3f4654, // Gunmetal Grey
  0x0e543e, // Forest Emerald
  0x683214, // Bronze Metallic
];

interface TrailerTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

/**
 * Generates realistic vertical corrugated aluminum trailer PBR maps:
 * - Albedo with subtle vertical panel seams, rivets, and road-spray grime darkening along bottom 25%
 * - Tangent-space normal map with crisp vertical corrugation ribs
 * - Roughness map transitioning from satin painted aluminum (0.36) to matte road grime (0.86) near bottom
 */
function createCorrugatedTrailerTextures(): TrailerTextureSet {
  const W = 512;
  const H = 256;
  const albCanvas = document.createElement('canvas');
  albCanvas.width = W;
  albCanvas.height = H;
  const normCanvas = document.createElement('canvas');
  normCanvas.width = W;
  normCanvas.height = H;
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = W;
  roughCanvas.height = H;

  const aCtx = albCanvas.getContext('2d');
  const nCtx = normCanvas.getContext('2d');
  const rCtx = roughCanvas.getContext('2d');

  if (aCtx && nCtx && rCtx) {
    // Base neutral albedo (tinted per truck instance by clamped SEMI_TRAILER_PALETTE)
    aCtx.fillStyle = '#e8ecf0';
    aCtx.fillRect(0, 0, W, H);

    // Subtle vertical aluminum panel sheets & corrugated rib shading
    const ribPeriod = 8;
    const nImg = nCtx.createImageData(W, H);
    const rImg = rCtx.createImageData(W, H);
    const nd = nImg.data;
    const rd = rImg.data;

    for (let x = 0; x < W; x++) {
      const phase = ((x % ribPeriod) / ribPeriod) * Math.PI * 2;
      const ribSlope = Math.cos(phase); // tangent-space normal X for vertical corrugated grooves
      const ribCrest = Math.sin(phase);
      const isSeam = x % 64 < 2;

      // Subtle vertical shading in albedo for corrugation + panel joints
      if (isSeam) {
        aCtx.fillStyle = 'rgba(42, 48, 56, 0.24)';
        aCtx.fillRect(x, 0, 1, H);
      } else if (ribCrest > 0.35) {
        aCtx.fillStyle = 'rgba(255, 255, 255, 0.05)';
        aCtx.fillRect(x, 0, 1, H);
      } else if (ribCrest < -0.35) {
        aCtx.fillStyle = 'rgba(28, 34, 42, 0.07)';
        aCtx.fillRect(x, 0, 1, H);
      }

      for (let y = 0; y < H; y++) {
        const idx = (y * W + x) * 4;
        const vNorm = y / (H - 1); // 0 = top roof, 1 = bottom rub rail
        const grimeFactor = Math.max(0, (vNorm - 0.68) / 0.32);

        // Normal map: crisp vertical corrugation ribs (dampened near top/bottom rails)
        const ribAmp = y > 14 && y < H - 18 ? 0.42 : 0.08;
        const nx = (isSeam ? -0.35 : ribSlope * ribAmp);
        const ny = 0;
        const nz = Math.sqrt(Math.max(0.15, 1.0 - nx * nx - ny * ny));
        nd[idx] = Math.round((nx * 0.5 + 0.5) * 255);
        nd[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        nd[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        nd[idx + 3] = 255;

        // Roughness map: satin painted sheet metal (0.36..0.44) -> gritty road spray near bottom (0.86)
        const ribRough = 0.38 + (ribCrest < 0 ? 0.06 : -0.03) + (isSeam ? 0.14 : 0);
        const rough = Math.min(0.92, ribRough + grimeFactor * grimeFactor * 0.46);
        const rv = Math.round(rough * 255);
        rd[idx] = rv;
        rd[idx + 1] = rv;
        rd[idx + 2] = rv;
        rd[idx + 3] = 255;
      }
    }
    nCtx.putImageData(nImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);

    // Subtle dark road-spray dirt gradient along bottom 28% of trailer walls
    const dirtGrad = aCtx.createLinearGradient(0, H * 0.66, 0, H);
    dirtGrad.addColorStop(0.0, 'rgba(42, 38, 32, 0.0)');
    dirtGrad.addColorStop(0.55, 'rgba(38, 35, 30, 0.22)');
    dirtGrad.addColorStop(0.88, 'rgba(28, 26, 22, 0.44)');
    dirtGrad.addColorStop(1.0, 'rgba(20, 19, 17, 0.58)');
    aCtx.fillStyle = dirtGrad;
    aCtx.fillRect(0, H * 0.66, W, H * 0.34);

    // Subtle horizontal top rain streak & DOT red/silver conspicuity stripe near lower rub rail
    const topRain = aCtx.createLinearGradient(0, 0, 0, 22);
    topRain.addColorStop(0, 'rgba(30, 34, 40, 0.24)');
    topRain.addColorStop(1, 'rgba(30, 34, 40, 0.0)');
    aCtx.fillStyle = topRain;
    aCtx.fillRect(0, 0, W, 22);

    for (let x = 0; x < W; x += 32) {
      aCtx.fillStyle = (x / 32) % 2 === 0 ? 'rgba(175, 32, 36, 0.72)' : 'rgba(205, 212, 220, 0.72)';
      aCtx.fillRect(x, H - 22, 18, 5);
    }
  }

  const map = new THREE.CanvasTexture(albCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.anisotropy = 4;

  const normalMap = new THREE.CanvasTexture(normCanvas);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.ClampToEdgeWrapping;
  normalMap.anisotropy = 4;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.ClampToEdgeWrapping;
  roughnessMap.anisotropy = 4;

  return { map, normalMap, roughnessMap };
}

function mergeSafe(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const nonIdx = parts.map((p) => {
    const g = p.index ? p.toNonIndexed() : p;
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) {
      const count = g.attributes.position.count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    return g;
  });
  const merged = mergeGeometries(nonIdx, false) ?? new THREE.BufferGeometry();
  parts.forEach((p) => p.dispose());
  nonIdx.forEach((g) => g.dispose());
  return merged;
}

function makeBox(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  rx = 0
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx !== 0) g.rotateX(rx);
  g.translate(x, y, z);
  return g;
}

function makeWheelCylinder(
  radius: number,
  width: number,
  x: number,
  y: number,
  z: number,
  segs = 14
): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(radius, radius, width, segs);
  g.rotateZ(Math.PI / 2);
  g.translate(x, y, z);
  return g;
}

function createMergedWheelGeometries(wheelCenters: THREE.Vector3[]): {
  tireGeo: THREE.BufferGeometry;
  rimGeo: THREE.BufferGeometry;
} {
  const tireChunks: THREE.BufferGeometry[] = [];
  const rimChunks: THREE.BufferGeometry[] = [];

  for (const c of wheelCenters) {
    tireChunks.push(makeWheelCylinder(0.325, 0.27, c.x, c.y, c.z, 14));
    rimChunks.push(makeWheelCylinder(0.215, 0.282, c.x, c.y, c.z, 10));
  }

  return {
    tireGeo: mergeSafe(tireChunks),
    rimGeo: mergeSafe(rimChunks),
  };
}

interface VehicleInstancedRig {
  layers: THREE.InstancedMesh[];
  primaryColorLayer: THREE.InstancedMesh | null;
  secondaryColorLayer: THREE.InstancedMesh | null;
  headBeamLayer: THREE.InstancedMesh | null;
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
}

/**
 * Multi-class GPU-Instanced Highway Traffic & McLaren Rival Fleet Renderer:
 * - Real sculpted McLaren P1 GTR GLTF rivals
 * - Heavy 18-Wheeler Semi-Trailer Trucks (tractor cab, sleeper fairing, chrome exhaust stacks,
 *   amber cab markers, 9.6m freight trailer, dual rear LED tail columns, 10 heavy truck wheels)
 * - Highway Box Cargo Delivery Trucks
 * - Civilian Highway SUVs & Fastback Sedans
 * - Nighttime headlight ground-beam pools that illuminate automatically at dusk/night!
 */
export class TrafficRenderer {
  public readonly group = new THREE.Group();
  private readonly capacity: number;
  private readonly textures: ProceduralTextureSet;
  private readonly isSoftwareGl: boolean;

  private mclarenRig: VehicleInstancedRig | null = null;
  private semiRig: VehicleInstancedRig;
  private boxTruckRig: VehicleInstancedRig;
  private suvRig: VehicleInstancedRig;
  private sedanRig: VehicleInstancedRig;
  private readonly trailerTextures: TrailerTextureSet;

  private usingRealMcLaren = false;
  private timeOfDay: TimeOfDay = 'sunset';

  // Scratch math (zero per-frame allocations)
  private readonly _mat4 = new THREE.Matrix4();
  private readonly _basis = new THREE.Matrix4();
  private readonly _quat = new THREE.Quaternion();
  private readonly _pos = new THREE.Vector3();
  private readonly _scaleOne = new THREE.Vector3(1, 1, 1);
  private readonly _scaleZero = new THREE.Vector3(0, 0, 0);
  private readonly _x = new THREE.Vector3();
  private readonly _y = new THREE.Vector3();
  private readonly _z = new THREE.Vector3();
  private readonly _color = new THREE.Color();

  constructor(
    initialCapacity: number,
    textures: ProceduralTextureSet,
    isSoftwareGl: boolean,
    rivalTemplate: McLarenRivalTemplate | null = null
  ) {
    this.capacity = Math.max(initialCapacity, 20);
    this.textures = textures;
    this.isSoftwareGl = isSoftwareGl;
    this.trailerTextures = createCorrugatedTrailerTextures();

    if (rivalTemplate) {
      this.upgradeToRealMcLarens(rivalTemplate);
    } else {
      this.mclarenRig = this.buildFallbackMcLarenRig();
    }

    this.semiRig = this.buildSemiTruckRig();
    this.boxTruckRig = this.buildBoxTruckRig();
    this.suvRig = this.buildSuvRig();
    this.sedanRig = this.buildSedanRig();
  }

  public setTimeOfDay(tod: TimeOfDay): void {
    this.timeOfDay = tod;
    const beamOpacity = tod === 'night' ? 0.36 : tod === 'sunset' ? 0.14 : 0.0;
    const allRigs = [this.mclarenRig, this.semiRig, this.boxTruckRig, this.suvRig, this.sedanRig];
    for (const rig of allRigs) {
      if (rig?.headBeamLayer) {
        rig.headBeamLayer.visible = beamOpacity > 0.01;
        const m = rig.headBeamLayer.material as THREE.MeshBasicMaterial;
        m.opacity = beamOpacity;
      }
    }
  }

  private createInstanced(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    castShadows: boolean,
    initPalette?: number[]
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geo, mat, this.capacity);
    mesh.frustumCulled = false;
    mesh.castShadow = castShadows;
    mesh.receiveShadow = castShadows;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    this._mat4.compose(this._pos.set(0, -500, 0), this._quat.identity(), this._scaleZero);
    for (let i = 0; i < this.capacity; i++) {
      mesh.setMatrixAt(i, this._mat4);
      if (initPalette) {
        mesh.setColorAt(i, this._color.setHex(initPalette[i % initPalette.length]));
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.group.add(mesh);
    return mesh;
  }

  private createHeadBeamPool(width: number, length: number, zFront: number): {
    geo: THREE.BufferGeometry;
    mat: THREE.MeshBasicMaterial;
  } {
    const geo = new THREE.PlaneGeometry(width, length);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, 0.055, zFront + length * 0.5);
    const mat = new THREE.MeshBasicMaterial({
      map: this.textures.flareHalo,
      color: 0xfff0cc,
      transparent: true,
      opacity: this.timeOfDay === 'night' ? 0.36 : this.timeOfDay === 'sunset' ? 0.14 : 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });
    return { geo, mat };
  }

  private disposeRig(rig: VehicleInstancedRig | null, disposeSharedGeos = true): void {
    if (!rig) return;
    for (const m of rig.layers) {
      this.group.remove(m);
      m.dispose();
    }
    if (disposeSharedGeos) {
      rig.geometries.forEach((g) => g.dispose());
    }
    rig.materials.forEach((m) => m.dispose());
  }

  private buildFallbackMcLarenRig(): VehicleInstancedRig {
    const hullGeo = makeBox(1.94, 0.42, 4.46, 0, 0.48, 0);
    const canopyGeo = makeBox(1.26, 0.34, 1.85, 0, 0.84, -0.1);
    const wingGeo = makeBox(1.92, 0.06, 0.34, 0, 1.04, -2.02);
    const tailGeo = makeBox(1.78, 0.06, 0.08, 0, 0.66, -2.23);
    const shadowGeo = new THREE.PlaneGeometry(2.5, 5.15);
    shadowGeo.rotateX(-Math.PI / 2);
    shadowGeo.translate(0, 0.025, 0);
    const beam = this.createHeadBeamPool(3.4, 14.0, 2.25);

    const paintMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      metalness: 0.62,
      roughness: 0.16,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      envMapIntensity: 1.45,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x0a1019,
      roughness: 0.08,
      metalness: 0.2,
      clearcoat: 1.0,
    });
    const carbonMat = new THREE.MeshStandardMaterial({
      color: 0x1a1d24,
      map: this.textures.carbonMap,
      roughness: 0.34,
      metalness: 0.38,
    });
    const tailMat = new THREE.MeshStandardMaterial({
      color: 0x050000,
      emissive: new THREE.Color(0xff0018),
      emissiveIntensity: 4.2,
      roughness: 0.2,
      metalness: 0.1,
    });
    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.textures.contactShadow,
      transparent: true,
      opacity: 0.84,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });

    const paintL = this.createInstanced(hullGeo, paintMat, !this.isSoftwareGl, RIVAL_PALETTE);
    const canopyL = this.createInstanced(canopyGeo, glassMat, false);
    const wingL = this.createInstanced(wingGeo, carbonMat, false);
    const tailL = this.createInstanced(tailGeo, tailMat, false);
    const shadowL = this.createInstanced(shadowGeo, shadowMat, false);
    const beamL = this.createInstanced(beam.geo, beam.mat, false);
    beamL.visible = this.timeOfDay !== 'morning';

    return {
      layers: [paintL, canopyL, wingL, tailL, shadowL, beamL],
      primaryColorLayer: paintL,
      secondaryColorLayer: null,
      headBeamLayer: beamL,
      geometries: [hullGeo, canopyGeo, wingGeo, tailGeo, shadowGeo, beam.geo],
      materials: [paintMat, glassMat, carbonMat, tailMat, shadowMat, beam.mat],
    };
  }

  public upgradeToRealMcLarens(template: McLarenRivalTemplate): void {
    if (this.usingRealMcLaren) return;
    this.disposeRig(this.mclarenRig, true);
    this.usingRealMcLaren = true;

    const paintMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      metalness: 0.58,
      roughness: 0.14,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.5,
    });
    const carbonMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: this.textures.carbonMap,
      bumpMap: this.textures.carbonBump,
      bumpScale: 0.003,
      metalness: 0.34,
      roughness: 0.28,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12,
      envMapIntensity: 1.3,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x0b1018,
      metalness: 0.18,
      roughness: 0.06,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
      envMapIntensity: 1.6,
    });
    const tailMat = new THREE.MeshStandardMaterial({
      color: 0x050000,
      emissive: new THREE.Color(0xff0018),
      emissiveIntensity: 4.2,
      roughness: 0.2,
      metalness: 0.1,
    });
    const headMat = new THREE.MeshStandardMaterial({
      color: 0x0e1218,
      emissive: new THREE.Color(0xeaf6ff),
      emissiveIntensity: 3.4,
      roughness: 0.16,
      metalness: 0.1,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x1a1d26,
      metalness: 0.55,
      roughness: 0.34,
      envMapIntensity: 1.25,
    });
    const tireMat = new THREE.MeshStandardMaterial({
      color: 0x111318,
      roughness: 0.92,
      metalness: 0.04,
    });
    const rimMat = new THREE.MeshStandardMaterial({
      color: 0xbac2cf,
      roughness: 0.22,
      metalness: 0.88,
      envMapIntensity: 1.4,
    });
    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.textures.contactShadow,
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });

    const { tireGeo, rimGeo } = createMergedWheelGeometries(template.wheelCenters);
    const shadowGeo = new THREE.PlaneGeometry(2.55, 5.25);
    shadowGeo.rotateX(-Math.PI / 2);
    shadowGeo.translate(0, 0.025, 0);
    const beam = this.createHeadBeamPool(3.6, 15.0, 2.3);

    const paintL = this.createInstanced(template.paintGeo, paintMat, !this.isSoftwareGl, RIVAL_PALETTE);
    const carbonL = this.createInstanced(template.carbonGeo, carbonMat, false);
    const trimL = this.createInstanced(template.trimGeo, trimMat, false);
    const tailL = this.createInstanced(template.tailLightGeo, tailMat, false);
    const headL = this.createInstanced(template.headLightGeo, headMat, false);
    const tireL = this.createInstanced(tireGeo, tireMat, false);
    const rimL = this.createInstanced(rimGeo, rimMat, false);
    const glassL = this.createInstanced(template.glassGeo, glassMat, false);
    glassL.renderOrder = 3;
    const shadowL = this.createInstanced(shadowGeo, shadowMat, false);
    const beamL = this.createInstanced(beam.geo, beam.mat, false);
    beamL.visible = this.timeOfDay !== 'morning';

    this.mclarenRig = {
      layers: [paintL, carbonL, trimL, tailL, headL, tireL, rimL, glassL, shadowL, beamL],
      primaryColorLayer: paintL,
      secondaryColorLayer: null,
      headBeamLayer: beamL,
      geometries: [tireGeo, rimGeo, shadowGeo, beam.geo],
      materials: [paintMat, carbonMat, glassMat, tailMat, headMat, trimMat, tireMat, rimMat, shadowMat, beam.mat],
    };
  }

  /**
   * Authentic American 18-Wheeler Highway Semi-Trailer Truck (~13.0m total length, 3.85m tall).
   * +Z is forward nose; trailer extends back to z = -6.4m.
   */
  private buildSemiTruckRig(): VehicleInstancedRig {
    // 1. Tractor Cab + Sleeper + Nose Hood + Aerodynamic Roof Fairing (tinted by SEMI_CAB_PALETTE)
    const cabGeo = mergeSafe([
      makeBox(2.38, 1.15, 2.05, 0, 1.38, 5.15), // front engine hood
      makeBox(2.44, 1.85, 2.2, 0, 1.98, 3.2), // main sleeper cab
      makeBox(2.26, 0.72, 1.65, 0, 3.16, 3.05, -0.34), // aero roof deflector fairing
      makeBox(2.46, 0.36, 0.72, 0, 0.76, 5.88), // front valance skirt
    ]);

    // 2. Massive 9.6m Ribbed Freight Semi-Trailer (tinted by SEMI_TRAILER_PALETTE)
    const trailerParts: THREE.BufferGeometry[] = [
      makeBox(2.54, 2.74, 9.55, 0, 2.48, -1.62), // main cargo trailer body
      makeBox(2.58, 0.14, 9.58, 0, 3.84, -1.62), // roof cap rail
      makeBox(2.58, 0.18, 9.58, 0, 1.14, -1.62), // lower rub rail
    ];
    // Vertical structural cargo ribs along both sides for authentic semi-trailer depth
    for (let z = -6.0; z <= 2.6; z += 1.45) {
      trailerParts.push(makeBox(2.6, 2.62, 0.08, 0, 2.48, z));
    }
    const trailerGeo = mergeSafe(trailerParts);

    // 3. Dark Steel Chassis Frame + Side Fuel Tanks + Underride Bumper + Mudflaps
    const chassisGeo = mergeSafe([
      makeBox(1.85, 0.34, 11.4, 0, 0.88, -0.2), // main chassis rails
      makeBox(2.32, 0.48, 2.1, 0, 0.78, 3.5), // dual side saddle fuel tanks
      makeBox(2.42, 0.16, 0.18, 0, 0.56, -6.36), // rear ICC underride guard
      makeBox(2.5, 0.56, 0.06, 0, 0.56, -5.85), // rear mudflap assembly
      makeBox(2.52, 0.14, 0.42, 0, 1.24, -6.42), // rear dock step bumper
    ]);

    // 4. Chrome Front Grille, Heavy Bumper, Twin Vertical Exhaust Stacks & Side Mirrors
    const stackL = new THREE.CylinderGeometry(0.08, 0.08, 2.85, 8);
    stackL.translate(1.24, 2.45, 2.02);
    const stackR = new THREE.CylinderGeometry(0.08, 0.08, 2.85, 8);
    stackR.translate(-1.24, 2.45, 2.02);
    const chromeGeo = mergeSafe([
      makeBox(1.52, 0.92, 0.12, 0, 1.38, 6.22), // chrome radiator grille
      makeBox(2.54, 0.36, 0.24, 0, 0.68, 6.26), // heavy chrome front bumper
      makeBox(0.12, 0.52, 0.16, 1.42, 2.2, 4.12), // left West-Coast mirror
      makeBox(0.12, 0.52, 0.16, -1.42, 2.2, 4.12), // right West-Coast mirror
      stackL,
      stackR,
    ]);

    // 5. Tinted Cab Windshield & Side Windows
    const glassGeo = mergeSafe([
      makeBox(2.22, 0.72, 0.12, 0, 2.42, 4.28, -0.18),
      makeBox(2.48, 0.66, 1.15, 0, 2.38, 3.55),
    ]);

    // 6. 10 Heavy Semi-Truck Tires (Front Steer + Dual Rear Drive + Dual Trailer Tandem)
    const wheelZ = [5.15, 2.55, 1.4, -4.35, -5.45];
    const tireParts: THREE.BufferGeometry[] = [];
    const rimParts: THREE.BufferGeometry[] = [];
    for (const wz of wheelZ) {
      for (const side of [-1, 1]) {
        const wWidth = wz > 4 ? 0.34 : 0.52; // dual rear tires wider
        tireParts.push(makeWheelCylinder(0.52, wWidth, side * 1.14, 0.52, wz, 12));
        rimParts.push(makeWheelCylinder(0.28, wWidth + 0.03, side * 1.14, 0.52, wz, 10));
      }
    }
    const tireGeo = mergeSafe(tireParts);
    const rimGeo = mergeSafe(rimParts);

    // 7. Glowing Lights: Rear Red LED Tail & Clearance Bar + Amber Cab/Side Markers + Bright Headlights
    const tailGeo = mergeSafe([
      makeBox(0.18, 0.68, 0.08, 1.06, 1.18, -6.43),
      makeBox(0.18, 0.68, 0.08, -1.06, 1.18, -6.43),
      makeBox(2.38, 0.1, 0.08, 0, 3.74, -6.43), // upper trailer red clearance strip
      makeBox(0.52, 0.1, 0.08, 0, 1.12, -6.43), // center ICC triple marker bar
    ]);
    const amberGeo = mergeSafe([
      makeBox(1.85, 0.09, 0.09, 0, 2.98, 4.26), // 5 cab-roof amber clearance lights
      makeBox(2.6, 0.07, 9.1, 0, 1.24, -1.6), // trailer side amber marker rail
      makeBox(0.22, 0.14, 0.1, 1.06, 1.06, 6.21), // front left turn indicator
      makeBox(0.22, 0.14, 0.1, -1.06, 1.06, 6.21), // front right turn indicator
    ]);
    const headGeo = mergeSafe([
      makeBox(0.36, 0.2, 0.1, 0.88, 1.06, 6.23),
      makeBox(0.36, 0.2, 0.1, -0.88, 1.06, 6.23),
    ]);

    const shadowGeo = new THREE.PlaneGeometry(3.4, 13.6);
    shadowGeo.rotateX(-Math.PI / 2);
    shadowGeo.translate(0, 0.028, -0.1);
    const beam = this.createHeadBeamPool(4.6, 19.0, 6.25);

    // Photorealistic rear trailer swing doors (stainless locking rods, hinges, DOT red/white reflective tape)
    const rearDoorGeo = new THREE.PlaneGeometry(2.44, 2.48);
    rearDoorGeo.rotateY(Math.PI);
    rearDoorGeo.translate(0, 2.52, -6.41);

    const cabMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      metalness: 0.46,
      roughness: 0.2,
      clearcoat: 0.92,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.35,
    });
    const trailerMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.trailerTextures.map,
      normalMap: this.trailerTextures.normalMap,
      normalScale: new THREE.Vector2(0.72, 0.72),
      roughnessMap: this.trailerTextures.roughnessMap,
      roughness: 1.0,
      metalness: 0.26,
      envMapIntensity: 1.15,
    });
    const rearDoorMat = new THREE.MeshStandardMaterial({
      map: this.textures.semiRearDoorMap,
      roughness: 0.48,
      metalness: 0.28,
      envMapIntensity: 0.9,
    });
    const chassisMat = new THREE.MeshStandardMaterial({
      color: 0x14171e,
      metalness: 0.32,
      roughness: 0.86,
      envMapIntensity: 0.35,
    });
    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xdce3ee,
      metalness: 0.94,
      roughness: 0.14,
      envMapIntensity: 1.5,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x09101c,
      metalness: 0.24,
      roughness: 0.06,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.55,
    });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x101216, roughness: 0.93, metalness: 0.03 });
    const tailMat = new THREE.MeshStandardMaterial({
      color: 0x050000,
      emissive: new THREE.Color(0xff0018),
      emissiveIntensity: 3.8,
      roughness: 0.22,
    });
    const amberMat = new THREE.MeshStandardMaterial({
      color: 0x120800,
      emissive: new THREE.Color(0xff9810),
      emissiveIntensity: 2.8,
      roughness: 0.22,
    });
    const headMat = new THREE.MeshStandardMaterial({
      color: 0x0e1014,
      emissive: new THREE.Color(0xfff4dd),
      emissiveIntensity: 3.4,
      roughness: 0.18,
    });
    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.textures.contactShadow,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });

    const cabL = this.createInstanced(cabGeo, cabMat, !this.isSoftwareGl, SEMI_CAB_PALETTE);
    const trailerL = this.createInstanced(trailerGeo, trailerMat, !this.isSoftwareGl, SEMI_TRAILER_PALETTE);
    const rearDoorL = this.createInstanced(rearDoorGeo, rearDoorMat, false);
    const chassisL = this.createInstanced(chassisGeo, chassisMat, false);
    const chromeL = this.createInstanced(chromeGeo, chromeMat, false);
    const glassL = this.createInstanced(glassGeo, glassMat, false);
    const tireL = this.createInstanced(tireGeo, tireMat, false);
    const rimL = this.createInstanced(rimGeo, chromeMat, false);
    const tailL = this.createInstanced(tailGeo, tailMat, false);
    const amberL = this.createInstanced(amberGeo, amberMat, false);
    const headL = this.createInstanced(headGeo, headMat, false);
    const shadowL = this.createInstanced(shadowGeo, shadowMat, false);
    const beamL = this.createInstanced(beam.geo, beam.mat, false);
    beamL.visible = this.timeOfDay !== 'morning';

    return {
      layers: [cabL, trailerL, rearDoorL, chassisL, chromeL, glassL, tireL, rimL, tailL, amberL, headL, shadowL, beamL],
      primaryColorLayer: cabL,
      secondaryColorLayer: trailerL,
      headBeamLayer: beamL,
      geometries: [cabGeo, trailerGeo, rearDoorGeo, chassisGeo, chromeGeo, glassGeo, tireGeo, rimGeo, tailGeo, amberGeo, headGeo, shadowGeo, beam.geo],
      materials: [cabMat, trailerMat, rearDoorMat, chassisMat, chromeMat, glassMat, tireMat, tailMat, amberMat, headMat, shadowMat, beam.mat],
    };
  }

  /**
   * Medium Commercial Highway Box Cargo Truck (~7.8m long, 3.2m tall).
   */
  private buildBoxTruckRig(): VehicleInstancedRig {
    const cabGeo = mergeSafe([
      makeBox(2.24, 1.56, 1.85, 0, 1.48, 2.75), // cab-over nose
      makeBox(2.26, 0.36, 0.45, 0, 0.62, 3.52), // lower front bumper apron
    ]);
    const boxGeo = mergeSafe([
      makeBox(2.38, 2.34, 5.45, 0, 2.08, -1.02), // tall cargo box
      makeBox(2.42, 0.14, 5.48, 0, 3.22, -1.02), // top aluminum frame
      makeBox(2.42, 0.14, 5.48, 0, 0.94, -1.02), // lower skirt rail
    ]);
    const glassGeo = makeBox(2.14, 0.72, 0.12, 0, 1.86, 3.68, -0.08);
    const darkGeo = mergeSafe([
      makeBox(1.85, 0.28, 6.8, 0, 0.76, -0.35),
      makeBox(2.2, 0.18, 0.16, 0, 0.62, -3.76),
    ]);
    const tireParts: THREE.BufferGeometry[] = [];
    const rimParts: THREE.BufferGeometry[] = [];
    for (const wz of [2.55, -2.05]) {
      for (const side of [-1, 1]) {
        tireParts.push(makeWheelCylinder(0.45, 0.34, side * 1.04, 0.45, wz, 12));
        rimParts.push(makeWheelCylinder(0.24, 0.36, side * 1.04, 0.45, wz, 10));
      }
    }
    const tireGeo = mergeSafe(tireParts);
    const rimGeo = mergeSafe(rimParts);
    const tailGeo = mergeSafe([
      makeBox(0.32, 0.22, 0.08, 0.88, 0.88, -3.78),
      makeBox(0.32, 0.22, 0.08, -0.88, 0.88, -3.78),
      makeBox(2.1, 0.08, 0.08, 0, 3.16, -3.77),
    ]);
    const headGeo = mergeSafe([
      makeBox(0.32, 0.18, 0.08, 0.82, 0.98, 3.7),
      makeBox(0.32, 0.18, 0.08, -0.82, 0.98, 3.7),
    ]);
    const shadowGeo = new THREE.PlaneGeometry(3.0, 8.3);
    shadowGeo.rotateX(-Math.PI / 2);
    shadowGeo.translate(0, 0.026, -0.05);
    const beam = this.createHeadBeamPool(4.0, 16.0, 3.72);

    const cabMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      metalness: 0.42,
      roughness: 0.2,
      clearcoat: 0.9,
      clearcoatRoughness: 0.09,
      envMapIntensity: 1.32,
    });
    const boxMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.trailerTextures.map,
      normalMap: this.trailerTextures.normalMap,
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughnessMap: this.trailerTextures.roughnessMap,
      roughness: 1.0,
      metalness: 0.24,
      envMapIntensity: 1.15,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x09101c,
      metalness: 0.24,
      roughness: 0.06,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.55,
    });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x14171e, roughness: 0.88, metalness: 0.22 });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x101216, roughness: 0.93, metalness: 0.03 });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.86, roughness: 0.24, envMapIntensity: 1.3 });
    const tailMat = new THREE.MeshStandardMaterial({
      color: 0x050000,
      emissive: new THREE.Color(0xff0018),
      emissiveIntensity: 3.8,
      roughness: 0.22,
    });
    const headMat = new THREE.MeshStandardMaterial({
      color: 0x0e1014,
      emissive: new THREE.Color(0xfff4dd),
      emissiveIntensity: 3.4,
      roughness: 0.18,
    });
    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.textures.contactShadow,
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });

    const cabL = this.createInstanced(cabGeo, cabMat, !this.isSoftwareGl, SEMI_CAB_PALETTE);
    const boxL = this.createInstanced(boxGeo, boxMat, !this.isSoftwareGl, SEMI_TRAILER_PALETTE);
    const glassL = this.createInstanced(glassGeo, glassMat, false);
    const darkL = this.createInstanced(darkGeo, darkMat, false);
    const tireL = this.createInstanced(tireGeo, tireMat, false);
    const rimL = this.createInstanced(rimGeo, rimMat, false);
    const tailL = this.createInstanced(tailGeo, tailMat, false);
    const headL = this.createInstanced(headGeo, headMat, false);
    const shadowL = this.createInstanced(shadowGeo, shadowMat, false);
    const beamL = this.createInstanced(beam.geo, beam.mat, false);
    beamL.visible = this.timeOfDay !== 'morning';

    return {
      layers: [cabL, boxL, glassL, darkL, tireL, rimL, tailL, headL, shadowL, beamL],
      primaryColorLayer: cabL,
      secondaryColorLayer: boxL,
      headBeamLayer: beamL,
      geometries: [cabGeo, boxGeo, glassGeo, darkGeo, tireGeo, rimGeo, tailGeo, headGeo, shadowGeo, beam.geo],
      materials: [cabMat, boxMat, glassMat, darkMat, tireMat, rimMat, tailMat, headMat, shadowMat, beam.mat],
    };
  }

  /**
   * Modern Sculpted Pacific Highway SUV (~4.9m long).
   */
  private buildSuvRig(): VehicleInstancedRig {
    const bodyGeo = mergeSafe([
      makeBox(2.04, 0.72, 4.86, 0, 0.78, 0),
      makeBox(1.88, 0.56, 2.75, 0, 1.38, -0.35),
      makeBox(1.94, 0.28, 1.25, 0, 1.12, 1.65, 0.08),
    ]);
    const glassGeo = mergeSafe([
      makeBox(1.84, 0.46, 2.48, 0, 1.4, -0.34),
      makeBox(1.76, 0.44, 0.55, 0, 1.34, 1.05, -0.45),
    ]);
    const wheelCenters = [
      new THREE.Vector3(0.96, 0.4, 1.46),
      new THREE.Vector3(-0.96, 0.4, 1.46),
      new THREE.Vector3(0.96, 0.4, -1.46),
      new THREE.Vector3(-0.96, 0.4, -1.46),
    ];
    const { tireGeo, rimGeo } = createMergedWheelGeometries(wheelCenters);
    const tailGeo = makeBox(1.86, 0.14, 0.08, 0, 0.96, -2.44);
    const headGeo = mergeSafe([
      makeBox(0.42, 0.14, 0.08, 0.72, 0.88, 2.44),
      makeBox(0.42, 0.14, 0.08, -0.72, 0.88, 2.44),
    ]);
    const shadowGeo = new THREE.PlaneGeometry(2.65, 5.4);
    shadowGeo.rotateX(-Math.PI / 2);
    shadowGeo.translate(0, 0.025, 0);
    const beam = this.createHeadBeamPool(3.5, 14.0, 2.45);

    const paintMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      metalness: 0.52,
      roughness: 0.2,
      clearcoat: 0.95,
      clearcoatRoughness: 0.07,
      envMapIntensity: 1.35,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x09101a,
      metalness: 0.24,
      roughness: 0.06,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.55,
    });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x101216, roughness: 0.92, metalness: 0.04 });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xc2cbd6, metalness: 0.88, roughness: 0.22, envMapIntensity: 1.35 });
    const tailMat = new THREE.MeshStandardMaterial({
      color: 0x050000,
      emissive: new THREE.Color(0xff0018),
      emissiveIntensity: 3.8,
      roughness: 0.22,
    });
    const headMat = new THREE.MeshStandardMaterial({
      color: 0x0e1014,
      emissive: new THREE.Color(0xf4f9ff),
      emissiveIntensity: 3.4,
      roughness: 0.18,
    });
    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.textures.contactShadow,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });

    const paintL = this.createInstanced(bodyGeo, paintMat, !this.isSoftwareGl, CIVILIAN_PALETTE);
    const glassL = this.createInstanced(glassGeo, glassMat, false);
    const tireL = this.createInstanced(tireGeo, tireMat, false);
    const rimL = this.createInstanced(rimGeo, rimMat, false);
    const tailL = this.createInstanced(tailGeo, tailMat, false);
    const headL = this.createInstanced(headGeo, headMat, false);
    const shadowL = this.createInstanced(shadowGeo, shadowMat, false);
    const beamL = this.createInstanced(beam.geo, beam.mat, false);
    beamL.visible = this.timeOfDay !== 'morning';

    return {
      layers: [paintL, glassL, tireL, rimL, tailL, headL, shadowL, beamL],
      primaryColorLayer: paintL,
      secondaryColorLayer: null,
      headBeamLayer: beamL,
      geometries: [bodyGeo, glassGeo, tireGeo, rimGeo, tailGeo, headGeo, shadowGeo, beam.geo],
      materials: [paintMat, glassMat, tireMat, rimMat, tailMat, headMat, shadowMat, beam.mat],
    };
  }

  /**
   * Sleek Highway Sport Sedan (~4.7m long).
   */
  private buildSedanRig(): VehicleInstancedRig {
    const bodyGeo = mergeSafe([
      makeBox(1.94, 0.56, 4.7, 0, 0.64, 0),
      makeBox(1.66, 0.44, 2.08, 0, 1.12, -0.15),
    ]);
    const glassGeo = makeBox(1.62, 0.36, 1.98, 0, 1.13, -0.15);
    const wheelCenters = [
      new THREE.Vector3(0.92, 0.34, 1.4),
      new THREE.Vector3(-0.92, 0.34, 1.4),
      new THREE.Vector3(0.92, 0.34, -1.4),
      new THREE.Vector3(-0.92, 0.34, -1.4),
    ];
    const { tireGeo, rimGeo } = createMergedWheelGeometries(wheelCenters);
    const tailGeo = makeBox(1.78, 0.11, 0.08, 0, 0.78, -2.36);
    const headGeo = mergeSafe([
      makeBox(0.38, 0.11, 0.08, 0.68, 0.72, 2.36),
      makeBox(0.38, 0.11, 0.08, -0.68, 0.72, 2.36),
    ]);
    const shadowGeo = new THREE.PlaneGeometry(2.5, 5.2);
    shadowGeo.rotateX(-Math.PI / 2);
    shadowGeo.translate(0, 0.025, 0);
    const beam = this.createHeadBeamPool(3.4, 14.0, 2.36);

    const paintMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      metalness: 0.56,
      roughness: 0.19,
      clearcoat: 0.96,
      clearcoatRoughness: 0.06,
      envMapIntensity: 1.38,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x0a101a,
      metalness: 0.24,
      roughness: 0.06,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.55,
    });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x101216, roughness: 0.92, metalness: 0.04 });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xc2cbd6, metalness: 0.88, roughness: 0.22, envMapIntensity: 1.35 });
    const tailMat = new THREE.MeshStandardMaterial({
      color: 0x050000,
      emissive: new THREE.Color(0xff0018),
      emissiveIntensity: 3.8,
      roughness: 0.22,
    });
    const headMat = new THREE.MeshStandardMaterial({
      color: 0x0e1014,
      emissive: new THREE.Color(0xf4f9ff),
      emissiveIntensity: 3.4,
      roughness: 0.18,
    });
    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.textures.contactShadow,
      transparent: true,
      opacity: 0.84,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });

    const paintL = this.createInstanced(bodyGeo, paintMat, !this.isSoftwareGl, CIVILIAN_PALETTE);
    const glassL = this.createInstanced(glassGeo, glassMat, false);
    const tireL = this.createInstanced(tireGeo, tireMat, false);
    const rimL = this.createInstanced(rimGeo, rimMat, false);
    const tailL = this.createInstanced(tailGeo, tailMat, false);
    const headL = this.createInstanced(headGeo, headMat, false);
    const shadowL = this.createInstanced(shadowGeo, shadowMat, false);
    const beamL = this.createInstanced(beam.geo, beam.mat, false);
    beamL.visible = this.timeOfDay !== 'morning';

    return {
      layers: [paintL, glassL, tireL, rimL, tailL, headL, shadowL, beamL],
      primaryColorLayer: paintL,
      secondaryColorLayer: null,
      headBeamLayer: beamL,
      geometries: [bodyGeo, glassGeo, tireGeo, rimGeo, tailGeo, headGeo, shadowGeo, beam.geo],
      materials: [paintMat, glassMat, tireMat, rimMat, tailMat, headMat, shadowMat, beam.mat],
    };
  }

  private getRig(vc: TrafficVehicleClass): VehicleInstancedRig | null {
    switch (vc) {
      case 'semi':
        return this.semiRig;
      case 'boxtruck':
        return this.boxTruckRig;
      case 'suv':
        return this.suvRig;
      case 'sedan':
        return this.sedanRig;
      case 'mclaren':
      default:
        return this.mclarenRig;
    }
  }

  private getPalettes(vc: TrafficVehicleClass): { primary: number[]; secondary?: number[] } {
    switch (vc) {
      case 'semi':
        return { primary: SEMI_CAB_PALETTE, secondary: SEMI_TRAILER_PALETTE };
      case 'boxtruck':
        return { primary: SEMI_CAB_PALETTE, secondary: SEMI_TRAILER_PALETTE };
      case 'suv':
      case 'sedan':
        return { primary: CIVILIAN_PALETTE };
      case 'mclaren':
      default:
        return { primary: RIVAL_PALETTE };
    }
  }

  public sync(traffic: TrafficCarState[], playerPos?: THREE.Vector3): void {
    if (traffic.length === 0) {
      this.group.visible = false;
      return;
    }
    this.group.visible = true;

    const maxVisibleDistSq = this.isSoftwareGl ? 320 * 320 : 390 * 390;
    const counts: Record<TrafficVehicleClass, number> = {
      mclaren: 0,
      semi: 0,
      boxtruck: 0,
      suv: 0,
      sedan: 0,
    };

    for (let i = 0; i < traffic.length; i++) {
      const car = traffic[i];
      if (playerPos) {
        const dx = car.x - playerPos.x;
        const dz = car.z - playerPos.z;
        if (dx * dx + dz * dz > maxVisibleDistSq) continue;
      }

      const vc = car.vehicleClass ?? 'mclaren';
      const rig = this.getRig(vc);
      const slot = counts[vc];
      if (!rig || slot >= this.capacity) continue;

      const f = car.frame;
      this._pos.set(car.x, car.y, car.z);
      this._x.set(-f.right.x, -f.right.y, -f.right.z);
      this._y.set(f.up.x, f.up.y, f.up.z);
      this._z.set(f.forward.x, f.forward.y, f.forward.z);
      this._basis.makeBasis(this._x, this._y, this._z);
      this._quat.setFromRotationMatrix(this._basis);
      this._mat4.compose(this._pos, this._quat, this._scaleOne);

      for (let l = 0; l < rig.layers.length; l++) {
        rig.layers[l].setMatrixAt(slot, this._mat4);
      }

      const pals = this.getPalettes(vc);
      if (rig.primaryColorLayer) {
        this._color.setHex(pals.primary[car.colorIndex % pals.primary.length]);
        rig.primaryColorLayer.setColorAt(slot, this._color);
      }
      if (rig.secondaryColorLayer && pals.secondary) {
        this._color.setHex(pals.secondary[(car.colorIndex + car.id) % pals.secondary.length]);
        rig.secondaryColorLayer.setColorAt(slot, this._color);
      }
      counts[vc] = slot + 1;
    }

    // Dynamically set exact active instance count & hide empty rigs completely (zero wasted GPU draw calls or buffer uploads!)
    const classes: TrafficVehicleClass[] = ['mclaren', 'semi', 'boxtruck', 'suv', 'sedan'];
    for (const vc of classes) {
      const rig = this.getRig(vc);
      if (!rig) continue;
      const used = counts[vc];
      const active = used > 0;
      for (let l = 0; l < rig.layers.length; l++) {
        const layer = rig.layers[l];
        layer.count = used;
        if (layer === rig.headBeamLayer) {
          layer.visible = active && this.timeOfDay !== 'morning';
        } else {
          layer.visible = active;
        }
        if (active) {
          layer.instanceMatrix.needsUpdate = true;
        }
      }
      if (active) {
        if (rig.primaryColorLayer?.instanceColor) {
          rig.primaryColorLayer.instanceColor.needsUpdate = true;
        }
        if (rig.secondaryColorLayer?.instanceColor) {
          rig.secondaryColorLayer.instanceColor.needsUpdate = true;
        }
      }
    }
  }

  public dispose(): void {
    this.disposeRig(this.mclarenRig, true);
    this.disposeRig(this.semiRig, true);
    this.disposeRig(this.boxTruckRig, true);
    this.disposeRig(this.suvRig, true);
    this.disposeRig(this.sedanRig, true);
    this.trailerTextures.map.dispose();
    this.trailerTextures.normalMap.dispose();
    this.trailerTextures.roughnessMap.dispose();
    this.mclarenRig = null;
  }
}
