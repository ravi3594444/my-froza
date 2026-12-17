import { OpenWorldBiome, SurfaceType } from './types';

export const OPEN_WORLD_HALF_SIZE = 560; // Playable island radius (~1,120m x 1,120m)
export const OPEN_WORLD_MESH_HALF_SIZE = 680; // Extended terrain fading smoothly into ocean
export const CITY_DECK_Y = 18.0;
export const RING_ROAD_RADIUS = 410;
export const OPEN_WORLD_ROAD_LIFT = 0.06; // Single source of truth shared by visual roads & vehicle physics!

// Crystal Emerald Lagoon Pond & Winding River Constants (GTA 6 / Leonida Waterfront centerpiece)
export const LAGOON_CENTER_X = 168;
export const LAGOON_CENTER_Z = 178;
export const LAGOON_RX = 64;
export const LAGOON_RZ = 54;
export const LAGOON_WATER_Y = 14.2;
export const RIVER_Z_MIN = -240;
export const RIVER_Z_MAX = 165;
export const RIVER_HALF_WIDTH = 17.5;
export const RIVER_BRIDGE_Y = 20.6;

export interface OpenWorldBuilding {
  id: number;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  baseY: number;
  style: 'glass' | 'stepped' | 'spire' | 'podium';
  tintHex: number;
  accentHex: number;
}

export interface OpenWorldSpawnPoint {
  biome: OpenWorldBiome;
  label: string;
  shortLabel: string;
  x: number;
  z: number;
  yaw: number;
}

export interface OpenWorldJumpRamp {
  id: string;
  name: string;
  x: number; // world X of ramp center
  z: number; // world Z of ramp center
  yaw: number; // launch heading (0 = +Z, +PI/2 = +X)
  width: number;
  length: number;
  height: number;
}

export interface OpenWorldSample {
  y: number;
  normal: { x: number; y: number; z: number };
  biome: OpenWorldBiome;
  surface: SurfaceType;
  roadMask: number; // 0 = off-road terrain, 1 = paved road/plaza
}

export interface LagoonWaterInfo {
  inWater: boolean;
  waterY: number;
  bedY: number;
  depth: number; // > 0 when submerged below water surface
  basinFactor: number; // 0 = outside basin, 1 = deep center of pond/river
  isBridgeDeck: boolean;
}

export interface OpenWorldTreeCollider {
  x: number;
  z: number;
  radius: number;
  /** World Y of the tree/boulder root base on the ground (enables true 3D finite-height cylinder collision). */
  baseY?: number;
  /** Solid trunk/boulder height in meters above baseY; airborne cars flying above baseY + height sail cleanly overhead! */
  height?: number;
}

export interface OpenWorldCollisionResult {
  hit: boolean;
  x: number;
  z: number;
  nx: number;
  nz: number;
  kind: 'none' | 'building' | 'shore' | 'tree';
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Deterministic curved centerline X of the North Jungle Canyon Highway for z >= 145.
 */
export function junglePassX(z: number): number {
  const dz = Math.max(0, z - 145);
  const ramp = smoothstep(0, 85, dz);
  return Math.sin(dz * 0.0115) * 64 * ramp;
}

/**
 * Deterministic curved centerline Z of the East Highland Ridge Pass for x >= 145.
 */
export function highlandPassZ(x: number): number {
  const dx = Math.max(0, x - 145);
  const ramp = smoothstep(0, 85, dx);
  return Math.sin(dx * 0.0125) * 62 * ramp;
}

/**
 * Deterministic curved centerline Z of the West Jungle Trail for x <= -145.
 */
export function westJunglePassZ(x: number): number {
  const dx = Math.max(0, -x - 145);
  const ramp = smoothstep(0, 80, dx);
  return Math.sin(dx * 0.013 + 0.6) * 54 * ramp;
}

/**
 * Deterministic curved centerline X of the Crystal River flowing South from Emerald Lagoon into Golden Coast Bay.
 */
export function riverCenterX(z: number): number {
  const t = clamp((165 - z) / 405, 0, 1);
  return 194 + Math.sin(z * 0.0135 + 0.35) * 16 - t * 22;
}

/**
 * Smooth water surface elevation along the Lagoon (flat 14.2m) and southward river descent into ocean.
 */
export function getWaterSurfaceY(z: number): number {
  if (z >= -125) return LAGOON_WATER_Y;
  // Smooth coastal river mouth transition toward sea level approaching Golden Coast Bay
  const t = smoothstep(-125, -245, z);
  return LAGOON_WATER_Y * (1 - t) + 0.35 * t;
}

/**
 * Evaluates exact signed basin factor for the Emerald Lagoon Pond + Crystal River.
 * Returns normalized distance metric (<= 1.0 means inside water shoreline).
 */
export function getWaterBasinMetric(x: number, z: number): number {
  // 1. Emerald Lagoon Pond (organic oval with natural shoreline coves)
  const dx = x - LAGOON_CENTER_X;
  const dz = z - LAGOON_CENTER_Z;
  const ang = Math.atan2(dz, dx);
  const coveMod = 1.0 + 0.08 * Math.sin(ang * 3.0 + 0.5) + 0.045 * Math.cos(ang * 5.0 - 0.8);
  const pondNorm = Math.hypot(dx / (LAGOON_RX * coveMod), dz / (LAGOON_RZ * coveMod));

  // 2. Winding Crystal River flowing South from the Lagoon into Golden Coast Bay
  let riverNorm = 99;
  if (z <= RIVER_Z_MAX + 30 && z >= RIVER_Z_MIN - 30) {
    const rcx = riverCenterX(z);
    const zEndMask =
      smoothstep(RIVER_Z_MIN - 28, RIVER_Z_MIN + 18, z) *
      (1 - smoothstep(RIVER_Z_MAX - 10, RIVER_Z_MAX + 26, z));
    if (zEndMask > 0.01) {
      const halfW = RIVER_HALF_WIDTH * (0.92 + 0.16 * Math.sin(z * 0.025)) * zEndMask;
      riverNorm = Math.abs(x - rcx) / Math.max(2.5, halfW);
    }
  }

  // Smooth-min blend where river exits the South cove of the Lagoon
  const k = 0.22;
  const h = clamp(0.5 + (0.5 * (riverNorm - pondNorm)) / k, 0, 1);
  return riverNorm * (1 - h) + pondNorm * h - k * h * (1 - h);
}

/**
 * Returns true if (x, z) is on the elevated Architectural River Bridge where East Highland Pass spans the Crystal River.
 */
export function isOnRiverBridge(x: number, z: number): boolean {
  if (x < 156 || x > 228) return false;
  const cz = highlandPassZ(x);
  return Math.abs(z - cz) < 13.5;
}

const JUNGLE_SPAWN_Z = 242;
const JUNGLE_SPAWN_X = junglePassX(JUNGLE_SPAWN_Z);
const JUNGLE_NEXT_X = junglePassX(JUNGLE_SPAWN_Z + 8);

const HIGHLAND_SPAWN_X = 278;
const HIGHLAND_SPAWN_Z = highlandPassZ(HIGHLAND_SPAWN_X);
const HIGHLAND_NEXT_Z = highlandPassZ(HIGHLAND_SPAWN_X + 8);

export const OPEN_WORLD_SPAWNS: Record<OpenWorldBiome, OpenWorldSpawnPoint> = {
  city: {
    biome: 'city',
    label: 'Downtown Pacific Bay',
    shortLabel: 'City',
    x: 0,
    z: -48,
    yaw: 0,
  },
  jungle: {
    biome: 'jungle',
    label: 'Emerald Jungle Pass',
    shortLabel: 'Jungle',
    x: JUNGLE_SPAWN_X,
    z: JUNGLE_SPAWN_Z,
    yaw: Math.atan2(JUNGLE_NEXT_X - JUNGLE_SPAWN_X, 8),
  },
  lagoon: {
    biome: 'lagoon',
    label: 'Emerald Lagoon & River',
    shortLabel: 'Lagoon',
    x: 115,
    z: 132,
    yaw: 0.14, // Aligned down the Sakura Cherry Blossom Waterfront Promenade overlooking the crystal Lagoon, pier & speedboat!
  },
  highlands: {
    biome: 'highlands',
    label: 'Highland Canyon Peaks',
    shortLabel: 'Terrain',
    x: HIGHLAND_SPAWN_X,
    z: HIGHLAND_SPAWN_Z,
    yaw: Math.atan2(8, HIGHLAND_NEXT_Z - HIGHLAND_SPAWN_Z),
  },
  coast: {
    biome: 'coast',
    label: 'Golden Coast & Harbor',
    shortLabel: 'Coast',
    x: 0,
    z: -268,
    yaw: Math.PI,
  },
};

// 5 Physical Forza Horizon Danger-Sign Launch Ramps placed cleanly along key scenic corridors!
const JUNGLE_RAMP_Z = 284;
const JUNGLE_RAMP_X = junglePassX(JUNGLE_RAMP_Z);
const JUNGLE_RAMP_YAW = Math.atan2(junglePassX(JUNGLE_RAMP_Z + 6) - JUNGLE_RAMP_X, 6);

const HIGHLAND_RAMP_X = 324;
const HIGHLAND_RAMP_Z = highlandPassZ(HIGHLAND_RAMP_X);
const HIGHLAND_RAMP_YAW = Math.atan2(6, highlandPassZ(HIGHLAND_RAMP_X + 6) - HIGHLAND_RAMP_Z);

export const OPEN_WORLD_JUMP_RAMPS: ReadonlyArray<OpenWorldJumpRamp> = [
  {
    id: 'jungle-crest',
    name: 'Jungle Ridge Danger Sign',
    x: JUNGLE_RAMP_X,
    z: JUNGLE_RAMP_Z,
    yaw: JUNGLE_RAMP_YAW,
    width: 9.2,
    length: 18.0,
    height: 3.2,
  },
  {
    id: 'highland-leap',
    name: 'Highland Canyon Launch',
    x: HIGHLAND_RAMP_X,
    z: HIGHLAND_RAMP_Z,
    yaw: HIGHLAND_RAMP_YAW,
    width: 9.2,
    length: 19.0,
    height: 3.4,
  },
  {
    id: 'harbor-plaza',
    name: 'Pacific Harbor Stunt Jump',
    x: 0,
    z: -312,
    yaw: Math.PI,
    width: 11.4,
    length: 20.0,
    height: 3.6,
  },
  {
    id: 'lagoon-sakura',
    name: 'Sakura Overlook Jump',
    x: 115,
    z: 188,
    yaw: 0,
    width: 8.6,
    length: 17.0,
    height: 2.9,
  },
  {
    id: 'downtown-express',
    name: 'Pacific Blvd Express Ramp',
    x: 0,
    z: 56,
    yaw: 0,
    width: 7.4,
    length: 17.0,
    height: 2.75,
  },
];

/**
 * Evaluates smooth upward ramp deck lift (in meters) at any world (x, z) across all Danger-Sign jump ramps.
 * Drops sharply at the launch lip so cars cleanly leave the ground into a real ballistic arc!
 */
export function getJumpRampLift(x: number, z: number): number {
  let maxLift = 0;
  for (let i = 0; i < OPEN_WORLD_JUMP_RAMPS.length; i++) {
    const r = OPEN_WORLD_JUMP_RAMPS[i];
    const dx = x - r.x;
    const dz = z - r.z;
    const halfL = r.length * 0.5;
    const halfW = r.width * 0.5;
    if (Math.abs(dx) > halfL + halfW + 2 || Math.abs(dz) > halfL + halfW + 2) continue;
    const sinY = Math.sin(r.yaw);
    const cosY = Math.cos(r.yaw);
    // Local forward u along ramp (-halfL = entry, +halfL = launch lip), local lateral v
    const localF = dx * sinY + dz * cosY;
    const localL = dx * cosY - dz * sinY;
    // Strictly zero lift outside ±halfW so wheels scraping outside concrete side walls NEVER snag the elevated deck!
    if (localF < -halfL || localF > halfL || Math.abs(localL) > halfW) continue;
    const t = clamp((localF + halfL) / r.length, 0, 1);
    const edgeFade = 1 - smoothstep(halfW - 0.35, halfW, Math.abs(localL));
    // Concave progressive launch profile (gentle entry, crisp ~19 deg exit lip!)
    const lift = Math.pow(t, 1.38) * r.height * edgeFade;
    if (lift > maxLift) maxLift = lift;
  }
  return maxLift;
}

/**
 * Returns true if (x, z) falls inside any Danger-Sign jump ramp's approach, deck, or ballistic landing corridor.
 * Keeps trees, palms, and boulders strictly clear of stunt jump flight paths.
 */
export function isNearOpenWorldJumpRampCorridor(
  x: number,
  z: number,
  padSide = 5.5,
  padLaunch = 32
): boolean {
  for (let i = 0; i < OPEN_WORLD_JUMP_RAMPS.length; i++) {
    const r = OPEN_WORLD_JUMP_RAMPS[i];
    const dx = x - r.x;
    const dz = z - r.z;
    const halfL = r.length * 0.5;
    const halfW = r.width * 0.5;
    if (Math.abs(dx) > halfL + padLaunch + halfW + padSide || Math.abs(dz) > halfL + padLaunch + halfW + padSide) {
      continue;
    }
    const sinY = Math.sin(r.yaw);
    const cosY = Math.cos(r.yaw);
    const localF = dx * sinY + dz * cosY;
    const localL = dx * cosY - dz * sinY;
    if (localF >= -halfL - 10 && localF <= halfL + padLaunch && Math.abs(localL) <= halfW + padSide) {
      return true;
    }
  }
  return false;
}

/**
 * Returns biome classification for any world (x, z) coordinate across the island.
 */
export function getOpenWorldBiome(x: number, z: number): OpenWorldBiome {
  // Emerald Lagoon & Crystal River valley
  if (getWaterBasinMetric(x, z) < 1.38) {
    return 'lagoon';
  }
  if (Math.abs(x) <= 165 && z >= -155 && z <= 165) {
    return 'city';
  }
  if (z < -155 && Math.abs(x) < 330) {
    return 'coast';
  }
  if (x > 155 && z > -210) {
    return 'highlands';
  }
  return 'jungle';
}

/**
 * Returns shortest distance to any paved road centerline plus that road's half-width.
 */
export function getOpenWorldRoadProximity(
  x: number,
  z: number
): { dist: number; halfWidth: number; onRoad: boolean } {
  let bestDist = Infinity;
  let bestHalfW = 9.0;

  const check = (d: number, hw: number) => {
    if (d - hw < bestDist - bestHalfW) {
      bestDist = d;
      bestHalfW = hw;
    }
  };

  // 1. Downtown Central Pacific Blvd (x = 0, z = -345..155)
  if (z >= -355 && z <= 160) {
    check(Math.abs(x), 11.2);
  }
  // Downtown secondary N-S avenues (x = ±115, z = -155..190; East ave extends north to Lagoon Overlook!)
  if (z >= -160 && z <= 170) {
    check(Math.abs(x + 115), 9.0);
  }
  if (z >= -160 && z <= 210) {
    check(Math.abs(x - 115), 9.4);
  }

  // 2. Downtown Oceanic Crossway (z = 0, x = -155..155)
  if (x >= -160 && x <= 160) {
    check(Math.abs(z), 10.6);
  }
  // Downtown secondary E-W avenues (z = ±115, x = -155..155)
  if (x >= -160 && x <= 160) {
    check(Math.abs(z - 115), 9.0);
    check(Math.abs(z + 115), 9.0);
  }

  // 3. North Emerald Jungle Canyon Highway (z = 145..418)
  if (z >= 145 && z <= 425) {
    const cx = junglePassX(z);
    // Approximate perpendicular distance using curve slope so curved highways have uniform road width!
    const slope = (junglePassX(z + 2) - junglePassX(z - 2)) * 0.25;
    const perpScale = 1 / Math.hypot(1, slope);
    check(Math.abs(x - cx) * perpScale, 9.2);
  }

  // 4. East Highland Canyon Ridge Pass + Crystal River Bridge (x = 145..418)
  if (x >= 145 && x <= 425) {
    const cz = highlandPassZ(x);
    const slope = (highlandPassZ(x + 2) - highlandPassZ(x - 2)) * 0.25;
    const perpScale = 1 / Math.hypot(1, slope);
    check(Math.abs(z - cz) * perpScale, 9.2);
  }

  // 5. West Rainforest Connector (x = -145..-418)
  if (x <= -145 && x >= -425) {
    const cz = westJunglePassZ(x);
    const slope = (westJunglePassZ(x + 2) - westJunglePassZ(x - 2)) * 0.25;
    const perpScale = 1 / Math.hypot(1, slope);
    check(Math.abs(z - cz) * perpScale, 8.8);
  }

  // 6. South Harbor Coastal Drift Arena Plaza (circle pad at (0, -325), radius 52m)
  const harborDist = Math.hypot(x, z + 325);
  if (harborDist < 62) {
    check(Math.max(0, harborDist - 50), 10.0);
  }

  // 7. Scenic Island Perimeter Ring Highway (radius 410m smooth oval)
  const ringR = Math.hypot(x, z);
  check(Math.abs(ringR - RING_ROAD_RADIUS), 9.5);

  return {
    dist: bestDist,
    halfWidth: bestHalfW,
    onRoad: bestDist <= bestHalfW,
  };
}

/**
 * Pure raw multi-biome island elevation (including carved Emerald Lagoon Pond & Crystal River basin,
 * BEFORE road cross-slope grading and river bridge deck).
 */
function rawIslandHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);

  // 1. Flat urban downtown core blend mask (1 in city center, 0 outside)
  const cityMaskX = 1 - smoothstep(140, 200, Math.abs(x));
  const cityMaskZ = 1 - smoothstep(140, 200, Math.abs(z - 10));
  const cityMask = cityMaskX * cityMaskZ;

  // 2. Southern Coastal Beach & Harbor Esplanade descent (smooth drop from y=18 down to y=5.5 beach)
  const southMask = smoothstep(-145, -265, z) * (1 - smoothstep(260, 440, Math.abs(x)));

  // 3. Emerald Jungle rolling rainforest hills (North & West) — smooth sweeping Vice/Leonida hills
  const jungleWeight =
    smoothstep(145, 255, z) * (1 - smoothstep(125, 265, x)) +
    smoothstep(-150, -245, x) * smoothstep(-140, -40, z) * (1 - smoothstep(145, 255, z));
  const jungleClamped = clamp(jungleWeight, 0, 1);

  const jungleHills =
    13.5 * Math.sin(x * 0.0125 + 0.4) * Math.cos(z * 0.012 - 0.3) +
    8.0 * Math.sin((x + z) * 0.018) +
    3.6 * Math.cos(x * 0.03 - z * 0.024) +
    14.0;

  // 4. East & North-East Highland Canyon Mountains (sweeping grand peaks)
  const highlandWeight = smoothstep(155, 255, x) * smoothstep(-180, -65, z);
  const highlandHills =
    18.5 * Math.sin(x * 0.012 - 0.8) * Math.sin(z * 0.011 + 0.5) +
    10.5 * Math.cos((x - z) * 0.017) +
    4.8 * Math.sin(x * 0.026 + z * 0.022) +
    19.5;

  // Gentle organic base undulation across transitional meadows
  const baseHills =
    3.6 * Math.sin(x * 0.01) * Math.cos(z * 0.01) +
    1.8 * Math.sin((x - z) * 0.02);

  let y =
    CITY_DECK_Y +
    baseHills * (1 - cityMask) +
    jungleHills * jungleClamped * (1 - cityMask) +
    highlandHills * highlandWeight * (1 - cityMask);

  // Smooth Harbor & Beach Esplanade plateau at y = 5.8m in South Coast
  y = y * (1 - southMask) + 5.8 * southMask;

  // Outer coastal island drop-off into golden sandy beach (r = 455..595) and Pacific Ocean seabed (y = -3.5)
  const coastDrop = smoothstep(455, 595, r);
  y = y * (1 - coastDrop) + -3.5 * coastDrop;

  // Keep Harbor Drift Plaza level right beside the ocean
  const harborPad = 1 - smoothstep(44, 72, Math.hypot(x, z + 325));
  y = y * (1 - harborPad) + 5.6 * harborPad;

  // 5. Carve the Crystal Emerald Lagoon Pond & Winding River Valley cleanly into the terrain!
  const waterMetric = getWaterBasinMetric(x, z);
  if (waterMetric < 1.55) {
    const wSurf = getWaterSurfaceY(z);
    // Smooth sandy riverbank approach (1.55 -> 1.0), crystal shallow shelf (1.0 -> 0.7), deep emerald basin (0.7 -> 0)
    const bankBlend = 1 - smoothstep(0.95, 1.55, waterMetric);
    const deepBlend = 1 - smoothstep(0.18, 0.96, waterMetric);
    const shelfY = wSurf - 0.55;
    const deepY = wSurf - 4.4;
    const targetBedY = shelfY * (1 - deepBlend) + deepY * deepBlend;
    // Keep gentle sandy shore lip at waterMetric ≈ 1.05..1.35
    const shoreY = wSurf + 1.15;
    const outerTarget = shoreY * (1 - smoothstep(0.92, 1.15, waterMetric)) + y * smoothstep(0.92, 1.15, waterMetric);
    y = outerTarget * (1 - bankBlend) + targetBedY * bankBlend;
  }

  return y;
}

/**
 * Computes exact, C1-smooth, road-graded & river-bridge-aware 3D ground elevation at any (x, z).
 * Roads are graded horizontally across their perpendicular width so highways never tilt into hillsides.
 */
export function getOpenWorldTerrainHeight(x: number, z: number): number {
  let y = rawIslandHeight(x, z);

  // 1. North Jungle Pass perpendicular centerline leveling (with natural rolling mountain crests for high-speed air!)
  if (z >= 145 && z <= 430) {
    const cx = junglePassX(z);
    const slope = (junglePassX(z + 2) - junglePassX(z - 2)) * 0.25;
    // Project onto perpendicular normal so left & right road edges read the exact same centerline z!
    const zProj = clamp(z + (x - cx) * slope / (1 + slope * slope), 145, 430);
    const cxProj = junglePassX(zProj);
    const perpD = Math.hypot(x - cxProj, z - zProj);
    if (perpD < 24) {
      const w = 1 - smoothstep(10.5, 24, perpD);
      const crestEnv = smoothstep(168, 205, zProj) * (1 - smoothstep(375, 412, zProj));
      const naturalCrest = Math.sin((zProj - 180) * 0.068) * 2.15 * crestEnv;
      const centerY = clamp(rawIslandHeight(cxProj, zProj) + naturalCrest, 16.5, 38.5);
      y = y * (1 - w) + centerY * w;
    }
  }

  // 2. East Highland Pass + Elevated Arched Crystal River Bridge (x = 145..430) with sweeping mountain crests!
  if (x >= 145 && x <= 430) {
    const cz = highlandPassZ(x);
    const slope = (highlandPassZ(x + 2) - highlandPassZ(x - 2)) * 0.25;
    const xProj = clamp(x + (z - cz) * slope / (1 + slope * slope), 145, 430);
    const czProj = highlandPassZ(xProj);
    const perpD = Math.hypot(x - xProj, z - czProj);
    if (perpD < 24) {
      const w = 1 - smoothstep(10.5, 24, perpD);
      const highlandCrestEnv = smoothstep(235, 265, xProj) * (1 - smoothstep(375, 412, xProj));
      const highlandCrest = Math.sin((xProj - 245) * 0.072) * 2.55 * highlandCrestEnv;
      let centerY = clamp(rawIslandHeight(xProj, czProj) + highlandCrest, 18.0, 42.5);

      // Smooth parabolic arch over the Crystal River (x = 160..226)
      // Confined strictly to the physical bridge deck width (perpD <= 10.1m) so NO floating invisible sky shelf
      // ever extends over the riverbed or riverbank trees beside the bridge!
      const bridgeMask =
        smoothstep(156, 172, xProj) * (1 - smoothstep(212, 228, xProj));
      if (bridgeMask > 0.001) {
        const deckWidthMask = 1 - smoothstep(9.3, 10.1, perpD);
        const archProgress = clamp((xProj - 160) / 64, 0, 1);
        const archLift = Math.sin(archProgress * Math.PI) * 2.4;
        const deckY = RIVER_BRIDGE_Y + archLift;
        // Outside the bridge deck along the river span, stay strictly on the real terrain/riverbed!
        const effectiveW = w * (1 - bridgeMask) + deckWidthMask * bridgeMask;
        const effectiveCenterY = centerY * (1 - bridgeMask) + deckY * bridgeMask;
        y = y * (1 - effectiveW) + effectiveCenterY * effectiveW;
      } else {
        y = y * (1 - w) + centerY * w;
      }
    }
  }

  // 3. West Rainforest Pass perpendicular centerline leveling
  if (x <= -145 && x >= -430) {
    const cz = westJunglePassZ(x);
    const slope = (westJunglePassZ(x + 2) - westJunglePassZ(x - 2)) * 0.25;
    const xProj = clamp(x + (z - cz) * slope / (1 + slope * slope), -430, -145);
    const czProj = westJunglePassZ(xProj);
    const perpD = Math.hypot(x - xProj, z - czProj);
    if (perpD < 23) {
      const w = 1 - smoothstep(10.0, 23, perpD);
      const centerY = clamp(rawIslandHeight(xProj, czProj), 16.0, 34.0);
      y = y * (1 - w) + centerY * w;
    }
  }

  // 4. Downtown Lagoon Waterfront Promenade (East Ave x = 115, z = 115..205) stays cleanly above Lagoon shoreline!
  if (z >= 105 && z <= 215 && Math.abs(x - 115) < 20) {
    const w = (1 - smoothstep(10.0, 20, Math.abs(x - 115))) * (1 - smoothstep(185, 215, z));
    y = y * (1 - w) + CITY_DECK_Y * w;
  }

  // 5. Perimeter Ring Highway smooth coastal shelf elevation
  const r = Math.hypot(x, z);
  const ringD = Math.abs(r - RING_ROAD_RADIUS);
  if (ringD < 26 && r > 1) {
    const w = 1 - smoothstep(10.5, 26, ringD);
    const rx = (x / r) * RING_ROAD_RADIUS;
    const rz = (z / r) * RING_ROAD_RADIUS;
    const ringY = clamp(rawIslandHeight(rx, rz), 7.4, 34.0);
    y = y * (1 - w) + ringY * w;
  }

  return y;
}

/**
 * Visual terrain mesh vertex height: identical to getOpenWorldTerrainHeight off-road,
 * but cleanly carved/depressed beneath paved roads (-0.42m) and kept down in the riverbed
 * beneath the Crystal River Bridge so ZERO terrain triangles can EVER poke through asphalt!
 */
export function getOpenWorldVisualTerrainY(x: number, z: number): number {
  // Under the Crystal River Bridge, keep the terrain mesh down at the real riverbed so water flows underneath!
  if (x >= 152 && x <= 232) {
    const cz = highlandPassZ(x);
    if (Math.abs(z - cz) < 26) {
      const slope = (highlandPassZ(x + 2) - highlandPassZ(x - 2)) * 0.25;
      const xProj = clamp(x + ((z - cz) * slope) / (1 + slope * slope), 145, 430);
      const bridgeClear = smoothstep(158, 172, xProj) * (1 - smoothstep(212, 226, xProj));
      if (bridgeClear > 0.01) {
        const gradedY = getOpenWorldTerrainHeight(x, z);
        const bedY = rawIslandHeight(x, z);
        const road = getOpenWorldRoadProximity(x, z);
        const roadCarve = 1 - smoothstep(road.halfWidth - 0.8, road.halfWidth + 2.2, road.dist);
        return (gradedY - 0.42 * roadCarve) * (1 - bridgeClear) + bedY * bridgeClear;
      }
    }
  }

  const y = getOpenWorldTerrainHeight(x, z);
  const road = getOpenWorldRoadProximity(x, z);
  const roadCarve = 1 - smoothstep(road.halfWidth - 0.5, road.halfWidth + 2.2, road.dist);
  return y - 0.42 * roadCarve;
}

/**
 * Exact physical drive height shared by both vehiclePhysics.ts and the visual paved road surface.
 */
export function getOpenWorldDriveHeight(x: number, z: number): number {
  const y = getOpenWorldTerrainHeight(x, z);
  const road = getOpenWorldRoadProximity(x, z);
  const roadMask = 1 - smoothstep(road.halfWidth - 0.6, road.halfWidth + 1.2, road.dist);
  return y + OPEN_WORLD_ROAD_LIFT * roadMask + getJumpRampLift(x, z);
}

/**
 * Evaluates Crystal Lagoon & River depth at any (x, z) for water rendering, shoreline splashing & shallow wading.
 */
export function getLagoonWaterInfo(x: number, z: number): LagoonWaterInfo {
  const metric = getWaterBasinMetric(x, z);
  const waterY = getWaterSurfaceY(z);
  const bedY = rawIslandHeight(x, z);
  const isBridgeDeck = isOnRiverBridge(x, z);
  const depth = isBridgeDeck ? 0 : Math.max(0, waterY - bedY);
  const basinFactor = clamp(1 - metric, 0, 1);
  return {
    inWater: !isBridgeDeck && depth > 0.02 && metric < 1.08,
    waterY,
    bedY,
    depth,
    basinFactor,
    isBridgeDeck,
  };
}

/**
 * Evaluates full surface sample (exact drive elevation, orthonormal 3D normal, biome, surface type, road mask).
 */
export function sampleOpenWorld(x: number, z: number): OpenWorldSample {
  const y = getOpenWorldDriveHeight(x, z);
  const eps = 1.25;
  const hx0 = getOpenWorldDriveHeight(x - eps, z);
  const hx1 = getOpenWorldDriveHeight(x + eps, z);
  const hz0 = getOpenWorldDriveHeight(x, z - eps);
  const hz1 = getOpenWorldDriveHeight(x, z + eps);

  const dydx = (hx1 - hx0) / (2 * eps);
  const dydz = (hz1 - hz0) / (2 * eps);
  const nLen = Math.hypot(-dydx, 1, -dydz) || 1;
  const normal = {
    x: -dydx / nLen,
    y: 1 / nLen,
    z: -dydz / nLen,
  };

  const biome = getOpenWorldBiome(x, z);
  const road = getOpenWorldRoadProximity(x, z);
  const roadMask = 1 - smoothstep(road.halfWidth - 0.6, road.halfWidth + 1.4, road.dist);

  let surface: SurfaceType = 'asphalt';
  if (roadMask > 0.45) {
    surface = 'asphalt';
  } else if (biome === 'city') {
    surface = 'asphalt';
  } else if (biome === 'lagoon' || biome === 'coast' || y < 7.5) {
    surface = 'sand';
  } else if (biome === 'jungle') {
    surface = 'jungle';
  } else {
    surface = 'dirt';
  }

  return { y, normal, biome, surface, roadMask };
}

/**
 * Deterministic Downtown Pacific Bay architectural skyscrapers seated cleanly inside
 * the city block quadrants (guaranteed >= 14m clear of all boulevard centerlines & Lagoon).
 */
function buildDowntownBuildings(): OpenWorldBuilding[] {
  const specs: Array<{
    x: number;
    z: number;
    w: number;
    d: number;
    h: number;
    style: OpenWorldBuilding['style'];
    tintHex: number;
    accentHex: number;
  }> = [
    // Inner Downtown Core Blocks (flanking Central Pacific Blvd x=0 and Oceanic Crossway z=0)
    // NE Quadrant (x: +26..+96, z: +24..+96)
    { x: 46, z: 46, w: 28, d: 28, h: 96, style: 'spire', tintHex: 0xc9d8ea, accentHex: 0x22e8ff },
    { x: 80, z: 44, w: 24, d: 26, h: 68, style: 'stepped', tintHex: 0xbacbe0, accentHex: 0xff7c2e },
    { x: 52, z: 80, w: 28, d: 22, h: 74, style: 'glass', tintHex: 0xd0ddef, accentHex: 0x38bdf8 },
    { x: 84, z: 80, w: 22, d: 22, h: 52, style: 'podium', tintHex: 0xc4ccd8, accentHex: 0xf59e0b },

    // NW Quadrant (x: -96..-26, z: +24..+96)
    { x: -46, z: 46, w: 28, d: 28, h: 108, style: 'spire', tintHex: 0xd4e2f2, accentHex: 0xff6b2b },
    { x: -82, z: 46, w: 24, d: 26, h: 64, style: 'glass', tintHex: 0xbdcde0, accentHex: 0x22e8ff },
    { x: -48, z: 82, w: 26, d: 22, h: 78, style: 'stepped', tintHex: 0xc8d6e8, accentHex: 0x38bdf8 },
    { x: -82, z: 82, w: 24, d: 22, h: 54, style: 'podium', tintHex: 0xc0c8d6, accentHex: 0xff7c2e },

    // SE Quadrant (x: +26..+96, z: -96..-24)
    { x: 46, z: -46, w: 28, d: 28, h: 86, style: 'stepped', tintHex: 0xc4d4e6, accentHex: 0x22e8ff },
    { x: 82, z: -46, w: 24, d: 24, h: 58, style: 'podium', tintHex: 0xc9d0dc, accentHex: 0xf59e0b },
    { x: 50, z: -82, w: 26, d: 22, h: 62, style: 'glass', tintHex: 0xbfd0e4, accentHex: 0x38bdf8 },
    { x: 82, z: -82, w: 22, d: 22, h: 46, style: 'podium', tintHex: 0xd2d6de, accentHex: 0xff6b2b },

    // SW Quadrant (x: -96..-26, z: -96..-24)
    { x: -46, z: -46, w: 28, d: 28, h: 82, style: 'glass', tintHex: 0xcbd9eb, accentHex: 0xff6b2b },
    { x: -82, z: -48, w: 24, d: 24, h: 62, style: 'stepped', tintHex: 0xbccce0, accentHex: 0x22e8ff },
    { x: -50, z: -82, w: 26, d: 22, h: 56, style: 'podium', tintHex: 0xc8d0dc, accentHex: 0x38bdf8 },
    { x: -82, z: -82, w: 22, d: 22, h: 44, style: 'glass', tintHex: 0xd2dcea, accentHex: 0xf59e0b },

    // North Uptown Gateway Towers (framing the transition into Emerald Jungle & Lagoon!)
    { x: 44, z: 148, w: 28, d: 24, h: 66, style: 'stepped', tintHex: 0xc6d6e8, accentHex: 0x22e8ff },
    { x: 84, z: 148, w: 24, d: 22, h: 48, style: 'podium', tintHex: 0xc4ccd8, accentHex: 0xff7c2e },
    { x: -44, z: 148, w: 28, d: 24, h: 72, style: 'spire', tintHex: 0xd0dff0, accentHex: 0xff6b2b },
    { x: -84, z: 148, w: 24, d: 22, h: 50, style: 'glass', tintHex: 0xc2d0e2, accentHex: 0x38bdf8 },

    // East & West Midtown Wings (outside x = ±115 avenues, safely clear of Crystal River!)
    { x: 146, z: 48, w: 22, d: 24, h: 56, style: 'glass', tintHex: 0xc6d4e4, accentHex: 0x38bdf8 },
    { x: 146, z: -48, w: 22, d: 24, h: 50, style: 'podium', tintHex: 0xcad0dc, accentHex: 0xf59e0b },
    { x: -148, z: 48, w: 24, d: 26, h: 58, style: 'stepped', tintHex: 0xc6d4e4, accentHex: 0x22e8ff },
    { x: -148, z: -48, w: 24, d: 26, h: 48, style: 'glass', tintHex: 0xcad2de, accentHex: 0xff6b2b },
  ];

  return specs.map((s, idx) => ({
    id: idx,
    x: s.x,
    z: s.z,
    width: s.w,
    depth: s.d,
    height: s.h,
    baseY: getOpenWorldTerrainHeight(s.x, s.z),
    style: s.style,
    tintHex: s.tintHex,
    accentHex: s.accentHex,
  }));
}

export const OPEN_WORLD_BUILDINGS: readonly OpenWorldBuilding[] = buildDowntownBuildings();

// Fast O(1) 2D spatial hash grid for solid roadside & forest tree trunk collisions,
// keyed per streamed chunk so unloaded chunks NEVER leave invisible walls behind!
const TREE_GRID_CELL = 24;
const openWorldTreeChunks = new Map<string, readonly OpenWorldTreeCollider[]>();
const openWorldTreeGrid = new Map<string, OpenWorldTreeCollider[]>();

function rebuildOpenWorldTreeGrid(): void {
  openWorldTreeGrid.clear();
  openWorldTreeChunks.forEach((trees) => {
    for (let i = 0; i < trees.length; i++) {
      const t = trees[i];
      if (!Number.isFinite(t.x) || !Number.isFinite(t.z) || t.radius <= 0.05) continue;
      const cx = Math.floor(t.x / TREE_GRID_CELL);
      const cz = Math.floor(t.z / TREE_GRID_CELL);
      const key = `${cx},${cz}`;
      let bucket = openWorldTreeGrid.get(key);
      if (!bucket) {
        bucket = [];
        openWorldTreeGrid.set(key, bucket);
      }
      bucket.push(t);
    }
  });
}

export function setOpenWorldTreeColliders(trees: readonly OpenWorldTreeCollider[]): void {
  openWorldTreeChunks.clear();
  if (trees.length > 0) {
    openWorldTreeChunks.set('static', trees);
  }
  rebuildOpenWorldTreeGrid();
}

export function setChunkTreeColliders(
  chunkId: string,
  trees: readonly OpenWorldTreeCollider[]
): void {
  if (trees.length > 0) {
    openWorldTreeChunks.set(chunkId, trees);
  } else {
    openWorldTreeChunks.delete(chunkId);
  }
  rebuildOpenWorldTreeGrid();
}

export function clearChunkTreeColliders(chunkId: string): void {
  if (openWorldTreeChunks.delete(chunkId)) {
    rebuildOpenWorldTreeGrid();
  }
}

export function getOpenWorldTreeColliderCount(): number {
  let total = 0;
  openWorldTreeGrid.forEach((b) => {
    total += b.length;
  });
  return total;
}

/**
 * Resolves solid AABB building collisions, jump-ramp side/rear wall collisions,
 * solid loaded-chunk tree/boulder cylinder collisions, deep Lagoon/River water boundary
 * (allowing shallow wading!), and outer ocean shoreline cleanly in 2D XZ.
 */
export function resolveOpenWorldCollision(
  x: number,
  z: number,
  carRadius = 1.04,
  carY?: number
): OpenWorldCollisionResult {
  // 1. Check solid Downtown building rounded-bevel volumes (tight match to car width, zero invisible cushion)
  const bevelRadius = 0.06;
  const effCarRadius = carRadius + bevelRadius;
  for (let i = 0; i < OPEN_WORLD_BUILDINGS.length; i++) {
    const b = OPEN_WORLD_BUILDINGS[i];
    if (carY !== undefined && (carY > b.baseY + b.height + 0.35 || carY + 1.35 < b.baseY - 0.5)) {
      continue;
    }
    const halfW = Math.max(0.5, b.width * 0.5);
    const halfD = Math.max(0.5, b.depth * 0.5);
    const dx = x - b.x;
    const dz = z - b.z;
    const clampedX = Math.max(-halfW, Math.min(halfW, dx));
    const clampedZ = Math.max(-halfD, Math.min(halfD, dz));
    const diffX = dx - clampedX;
    const diffZ = dz - clampedZ;
    const distSq = diffX * diffX + diffZ * diffZ;

    if (distSq < effCarRadius * effCarRadius) {
      if (distSq > 1e-6) {
        const dist = Math.sqrt(distSq);
        const nx = diffX / dist;
        const nz = diffZ / dist;
        const push = effCarRadius - dist;
        return {
          hit: true,
          x: x + nx * push,
          z: z + nz * push,
          nx,
          nz,
          kind: 'building',
        };
      }
      // Center penetrated inside building footprint: resolve along minimum penetration face
      const penX = halfW + effCarRadius - Math.abs(dx);
      const penZ = halfD + effCarRadius - Math.abs(dz);
      if (penX < penZ) {
        const sx = dx >= 0 ? 1 : -1;
        return {
          hit: true,
          x: b.x + sx * (halfW + effCarRadius),
          z,
          nx: sx,
          nz: 0,
          kind: 'building',
        };
      } else {
        const sz = dz >= 0 ? 1 : -1;
        return {
          hit: true,
          x,
          z: b.z + sz * (halfD + effCarRadius),
          nx: 0,
          nz: sz,
          kind: 'building',
        };
      }
    }
  }

  // 1a. Check solid concrete side & vertical rear faces of Danger-Sign jump ramps when car is below the deck
  // (Prevents entering a ramp from the side or rear and being vertically teleported +3.2m into invisible flight!)
  if (carY !== undefined) {
    const rampPad = Math.max(carRadius, 1.04);
    for (let i = 0; i < OPEN_WORLD_JUMP_RAMPS.length; i++) {
      const r = OPEN_WORLD_JUMP_RAMPS[i];
      const dx = x - r.x;
      const dz = z - r.z;
      const halfL = r.length * 0.5;
      const halfW = r.width * 0.5;
      if (Math.abs(dx) > halfL + halfW + 2.5 || Math.abs(dz) > halfL + halfW + 2.5) continue;

      const sinY = Math.sin(r.yaw);
      const cosY = Math.cos(r.yaw);
      const localF = dx * sinY + dz * cosY; // -halfL = low entry lip, +halfL = high launch lip
      const localL = dx * cosY - dz * sinY; // ±halfW = concrete side walls

      // Leave the low front entry apron completely open so normal ramp jumps work flawlessly
      if (localF < -halfL + 2.0 || localF > halfL + rampPad || Math.abs(localL) > halfW + rampPad) {
        continue;
      }

      const t = clamp((localF + halfL) / r.length, 0, 1);
      const deckY = getOpenWorldTerrainHeight(x, z) + Math.pow(t, 1.38) * r.height;
      // Enforce minimum 1.3m backside barrier thickness so high-speed 300+ km/h cars never phase through ramp walls
      const wallPad = Math.max(rampPad, 1.3);
      if (deckY - carY > 0.62) {
        const penSide = halfW + wallPad - Math.abs(localL);
        const penRear = halfL + wallPad - localF;
        if (penSide <= penRear) {
          const signL = localL >= 0 ? 1 : -1;
          const nx = signL * cosY;
          const nz = -signL * sinY;
          const push = Math.max(0.04, halfW + rampPad - Math.abs(localL) + 0.04);
          return {
            hit: true,
            x: x + nx * push,
            z: z + nz * push,
            nx,
            nz,
            kind: 'building',
          };
        } else {
          const nx = sinY;
          const nz = cosY;
          const push = Math.max(0.04, halfL + rampPad - localF + 0.04);
          return {
            hit: true,
            x: x + nx * push,
            z: z + nz * push,
            nx,
            nz,
            kind: 'building',
          };
        }
      }
    }
  }

  // 1b. Check solid loaded-chunk tree trunks & boulders via O(1) spatial hash (true 3D finite-height cylinder!)
  if (openWorldTreeGrid.size > 0) {
    const baseCx = Math.floor(x / TREE_GRID_CELL);
    const baseCz = Math.floor(z / TREE_GRID_CELL);
    const carBodyR = Math.min(carRadius, 0.96);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const bucket = openWorldTreeGrid.get(`${baseCx + ox},${baseCz + oz}`);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const tree = bucket[i];
          // True 3D height bounds: flying OVER a tree/boulder (carY > baseY + height) or driving underneath
          // a tree perched on a high cliff above the road NEVER triggers an invisible sky pillar!
          if (carY !== undefined && tree.baseY !== undefined && tree.height !== undefined) {
            if (carY > tree.baseY + tree.height || carY + 1.35 < tree.baseY - 0.6) {
              continue;
            }
          }
          const minDist = tree.radius + carBodyR;
          const dx = x - tree.x;
          const dz = z - tree.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < minDist * minDist) {
            const d = Math.sqrt(d2);
            const nx = d > 1e-4 ? dx / d : 1;
            const nz = d > 1e-4 ? dz / d : 0;
            return {
              hit: true,
              x: tree.x + nx * (minDist + 0.03),
              z: tree.z + nz * (minDist + 0.03),
              nx,
              nz,
              kind: 'tree',
            };
          }
        }
      }
    }
  }

  // 2. Keep player within outer coastal ocean rim (shallow beach surf & Lagoon/River use true two-zone water physics!)
  const r = Math.hypot(x, z);
  const maxLandRadius = OPEN_WORLD_HALF_SIZE - 18;
  if (r > maxLandRadius && r > 1e-4) {
    const nx = -x / r;
    const nz = -z / r;
    return {
      hit: true,
      x: (x / r) * maxLandRadius,
      z: (z / r) * maxLandRadius,
      nx,
      nz,
      kind: 'shore',
    };
  }

  return { hit: false, x, z, nx: 0, nz: 0, kind: 'none' };
}

export interface OpenWorldSpeedTrap {
  id: string;
  name: string;
  x: number;
  z: number;
  yaw: number;
  gateWidth: number;
  starSpeedsKmh: [number, number, number];
}

export interface OpenWorldLandmark {
  id: string;
  name: string;
  x: number;
  z: number;
  yaw: number;
  biome: OpenWorldBiome;
}

export const OPEN_WORLD_SPEED_TRAPS: ReadonlyArray<OpenWorldSpeedTrap> = [
  {
    id: 'pacific-blvd-trap',
    name: 'Pacific Blvd Speed Trap',
    x: 0,
    z: 62,
    yaw: 0,
    gateWidth: 18,
    starSpeedsKmh: [170, 235, 300],
  },
  {
    id: 'golden-coast-trap',
    name: 'Golden Coast Straight',
    x: 0,
    z: -348,
    yaw: Math.PI,
    gateWidth: 18,
    starSpeedsKmh: [185, 250, 320],
  },
  {
    id: 'highland-ridge-trap',
    name: 'Highland Pass Radar',
    x: 248,
    z: highlandPassZ(248),
    yaw: Math.PI * 0.5,
    gateWidth: 16,
    starSpeedsKmh: [160, 220, 285],
  },
  {
    id: 'outer-ring-trap',
    name: 'Horizon Ring Express',
    x: -RING_ROAD_RADIUS,
    z: 0,
    yaw: 0,
    gateWidth: 18,
    starSpeedsKmh: [190, 260, 330],
  },
];

export const OPEN_WORLD_LANDMARKS: ReadonlyArray<OpenWorldLandmark> = [
  { id: 'downtown-plaza', name: 'Downtown Pacific Plaza', x: 0, z: 0, yaw: 0, biome: 'city' },
  { id: 'coastal-lighthouse', name: 'Golden Coast Lighthouse', x: -165, z: -375, yaw: 0.4, biome: 'coast' },
  { id: 'lagoon-promenade', name: 'Emerald Lagoon Pier', x: 115, z: 168, yaw: 0, biome: 'lagoon' },
  { id: 'highland-overlook', name: 'Highland Summit Overlook', x: 356, z: highlandPassZ(356), yaw: Math.PI * 0.5, biome: 'highlands' },
  { id: 'jungle-canopy', name: 'Emerald Canopy Arch', x: junglePassX(332), z: 332, yaw: 0, biome: 'jungle' },
];

/**
 * Returns the active Danger-Sign jump ramp if (x, z) is on or just exiting its launch deck.
 */
export function isOnDangerSignRamp(x: number, z: number): OpenWorldJumpRamp | null {
  for (let i = 0; i < OPEN_WORLD_JUMP_RAMPS.length; i++) {
    const r = OPEN_WORLD_JUMP_RAMPS[i];
    const dx = x - r.x;
    const dz = z - r.z;
    const halfL = r.length * 0.5 + 3.2;
    const halfW = r.width * 0.5 + 1.1;
    if (Math.abs(dx) > halfL + halfW || Math.abs(dz) > halfL + halfW) continue;
    const sinY = Math.sin(r.yaw);
    const cosY = Math.cos(r.yaw);
    const localF = dx * sinY + dz * cosY;
    const localL = dx * cosY - dz * sinY;
    if (localF >= -r.length * 0.5 - 1.0 && localF <= r.length * 0.5 + 3.0 && Math.abs(localL) <= halfW) {
      return r;
    }
  }
  return null;
}

/**
 * Unified two-zone water query covering Emerald Lagoon, Crystal River, and Golden Coast ocean surf.
 */
export function getOpenWorldWaterInfo(x: number, z: number): {
  inWater: boolean;
  waterY: number;
  depth: number;
  isLagoon: boolean;
} {
  const lagoon = getLagoonWaterInfo(x, z);
  if (lagoon.inWater && !lagoon.isBridgeDeck && lagoon.depth > 0.02) {
    return {
      inWater: true,
      waterY: lagoon.waterY,
      depth: lagoon.depth,
      isLagoon: true,
    };
  }
  // Coastal beach surf along the outer island shoreline (ocean water plane sits at y = 0.0)
  const terrainY = getOpenWorldTerrainHeight(x, z);
  const oceanY = 0.25;
  const oceanDepth = oceanY - terrainY;
  if (oceanDepth > 0.04) {
    return {
      inWater: true,
      waterY: oceanY,
      depth: oceanDepth,
      isLagoon: false,
    };
  }
  return { inWater: false, waterY: 0, depth: 0, isLagoon: false };
}

/**
 * Finds the closest dry paved road lane point & clean forward heading for smooth R-reset & deep-water auto-rescue.
 */
export function findNearestOpenWorldRoadSpot(
  x: number,
  z: number,
  currentYaw = 0
): { x: number; z: number; yaw: number } {
  const candidates: Array<{ x: number; z: number; yaw: number }> = [
    // Downtown Central Boulevards (x=0, z=0, ±115)
    { x: 0, z: clamp(z, -395, 145), yaw: Math.cos(currentYaw) >= 0 ? 0 : Math.PI },
    { x: clamp(x, -140, 140), z: 0, yaw: Math.sin(currentYaw) >= 0 ? Math.PI * 0.5 : -Math.PI * 0.5 },
    { x: 115, z: clamp(z, -115, 195), yaw: Math.cos(currentYaw) >= 0 ? 0 : Math.PI },
    { x: -115, z: clamp(z, -115, 115), yaw: Math.cos(currentYaw) >= 0 ? 0 : Math.PI },
    { x: clamp(x, -115, 115), z: 115, yaw: Math.sin(currentYaw) >= 0 ? Math.PI * 0.5 : -Math.PI * 0.5 },
    { x: clamp(x, -115, 115), z: -115, yaw: Math.sin(currentYaw) >= 0 ? Math.PI * 0.5 : -Math.PI * 0.5 },
  ];

  // North Jungle Pass
  const jz = clamp(z, 150, 400);
  const jx = junglePassX(jz);
  const jYaw = Math.atan2(junglePassX(jz + 6) - jx, 6);
  candidates.push({ x: jx, z: jz, yaw: jYaw });

  // East Highland Pass
  const hx = clamp(x, 150, 400);
  const hz = highlandPassZ(hx);
  const hYaw = Math.atan2(6, highlandPassZ(hx + 6) - hz);
  candidates.push({ x: hx, z: hz, yaw: hYaw });

  // West Jungle Trail
  const wx = clamp(x, -400, -150);
  const wz = westJunglePassZ(wx);
  const wYaw = Math.atan2(-6, westJunglePassZ(wx - 6) - wz);
  candidates.push({ x: wx, z: wz, yaw: wYaw });

  // Perimeter Ring Highway
  const ang = Math.atan2(z, x);
  const rx = Math.cos(ang) * RING_ROAD_RADIUS;
  const rz = Math.sin(ang) * RING_ROAD_RADIUS;
  const ringYaw = Math.atan2(-Math.sin(ang), Math.cos(ang));
  candidates.push({ x: rx, z: rz, yaw: ringYaw });

  let best = candidates[0];
  let bestDistSq = Infinity;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    // Never rescue into water or onto a jump ramp!
    const wInfo = getOpenWorldWaterInfo(c.x, c.z);
    if (wInfo.inWater && wInfo.depth > 0.05) continue;
    if (isOnDangerSignRamp(c.x, c.z)) continue;
    const dSq = (c.x - x) * (c.x - x) + (c.z - z) * (c.z - z);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      best = c;
    }
  }
  return best;
}

/**
 * Returns biome display metadata for HUD badges & callouts.
 */
export function getBiomeMeta(biome: OpenWorldBiome): {
  name: string;
  subtitle: string;
  tone: 'cyan' | 'emerald' | 'amber' | 'violet';
} {
  switch (biome) {
    case 'city':
      return { name: 'DOWNTOWN PACIFIC BAY', subtitle: 'Metro Boulevards', tone: 'cyan' };
    case 'jungle':
      return { name: 'EMERALD JUNGLE', subtitle: 'Rainforest Canyon', tone: 'emerald' };
    case 'lagoon':
      return { name: 'EMERALD LAGOON & RIVER', subtitle: 'Crystal Waterfront', tone: 'cyan' };
    case 'highlands':
      return { name: 'HIGHLAND CANYON', subtitle: 'Mountain Terrain', tone: 'amber' };
    case 'coast':
      return { name: 'GOLDEN COAST', subtitle: 'Harbor & Beachfront', tone: 'violet' };
  }
}
