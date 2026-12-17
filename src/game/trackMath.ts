import {
  OPEN_WORLD_HALF_SIZE,
  RING_ROAD_RADIUS,
  sampleOpenWorld,
} from './openWorldMap';
import { TrackMode } from './types';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface RoadFrame {
  s: number;
  point: Vec3;
  forward: Vec3;
  right: Vec3;
  up: Vec3;
  curvature: number;
  bankAngle: number;
  slopeGrade: number;
  bumpHeight: number;
}

export interface TrackProjection {
  s: number;
  lateral: number; // +right (ocean side), -left (cliff side)
  distanceSq: number;
  frame: RoadFrame;
}

export const ROAD_WIDTH = 13.6;
export const ROAD_HALF_WIDTH = ROAD_WIDTH * 0.5;
export const BARRIER_HALF_WIDTH = ROAD_HALF_WIDTH - 0.55;
export const LANE_OFFSETS = [-3.3, 3.3] as const;

export const STRAIGHT_ROAD_WIDTH = 16.4;
export const STRAIGHT_LENGTH = 2400;
export const ARENA_TILE_SIZE = 800; // Seamless endless square tile [-400..+400] in X & Z

// Closed Pacific coastal cliffside highway control points (x, elevation y, z)
// Ocean sits on the outside of the loop (y = 0); dramatic coastal cliffs rise on the inside.
// Features a ~460m flat-out Oceanfront Main Straight (s = 0) and a ~380m Cliffside Back Straight
// connected by sweeping banked coastal headland corners and flowing S-bends (~2.15 km total).
const RAW_CONTROL_POINTS: Vec3[] = [
  // Oceanfront Main Straight (~460m laser-straight high-speed launch along the cliffs)
  { x: 0, y: 18, z: 0 },        // Start/Finish threshold on flat-out oceanfront straight
  { x: 0, y: 18.4, z: 125 },    // Full-throttle acceleration zone
  { x: 0, y: 19.6, z: 255 },    // High-speed 300+ km/h DRS sprint
  { x: 2, y: 22.5, z: 380 },    // End of main straight rising into headland turn-in

  // North Headland Sweeper (climbing to high ocean overlook)
  { x: 68, y: 31, z: 482 },     // Banked left coastal entry
  { x: 188, y: 39, z: 518 },    // High-altitude Pacific overlook crest
  { x: 320, y: 36, z: 468 },    // Sweeping downhill headland bend
  { x: 412, y: 29, z: 356 },    // Fast exit onto back straight

  // Cliffside Back Straight (~380m elevated high-speed sprint)
  { x: 432, y: 26, z: 225 },    // Back straight entry
  { x: 432, y: 24, z: 85 },     // Mid-straight DRS blast
  { x: 432, y: 22, z: -55 },    // Full-speed descent along ridge
  { x: 426, y: 23.5, z: -190 }, // Heavy braking zone into south cliffs

  // South Coastal S-Bends & Banked Return Hairpin
  { x: 356, y: 31, z: -308 },   // Sweeping cliff climb
  { x: 240, y: 34, z: -348 },   // Sunset headland ridge apex
  { x: 138, y: 25, z: -278 },   // Technical coastal S-bend
  { x: 46, y: 19.5, z: -206 },  // Flowing banked corner aligning straight
  { x: 0, y: 18, z: -115 },     // Straight-line run-in onto main straight
];

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

function normalize3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-8) return { x: 0, y: 1, z: 0 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export class CoastalTrack {
  public readonly mode: TrackMode;
  public readonly isClosedLoop: boolean;
  public readonly roadWidth: number;
  public readonly roadHalfWidth: number;
  public readonly barrierHalfWidth: number;
  public readonly laneOffsets: readonly number[];

  public readonly sampleCount: number;
  public readonly totalLength: number;
  private readonly samples: RoadFrame[] = [];
  private readonly arcLengths: number[] = [];
  public readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number };

  constructor(sampleCount = 560, mode: TrackMode = 'circuit') {
    this.mode = mode;
    this.isClosedLoop = mode === 'circuit';
    this.roadWidth =
      mode === 'openworld'
        ? OPEN_WORLD_HALF_SIZE * 2
        : mode === 'freeroam'
          ? ARENA_TILE_SIZE
          : mode === 'straight'
            ? STRAIGHT_ROAD_WIDTH
            : ROAD_WIDTH;
    this.roadHalfWidth = this.roadWidth * 0.5;
    this.barrierHalfWidth =
      mode === 'freeroam' || mode === 'openworld'
        ? Number.POSITIVE_INFINITY
        : this.roadHalfWidth - 0.55;
    this.laneOffsets =
      mode === 'openworld'
        ? [-115, 0, 115]
        : mode === 'freeroam'
          ? [-240, -80, 80, 240]
          : mode === 'straight'
            ? [-4.4, 0, 4.4]
            : LANE_OFFSETS;
    this.sampleCount = sampleCount;

    if (mode === 'openworld') {
      this.totalLength = Math.PI * 2 * RING_ROAD_RADIUS;
      this.bounds = {
        minX: -OPEN_WORLD_HALF_SIZE,
        maxX: OPEN_WORLD_HALF_SIZE,
        minZ: -OPEN_WORLD_HALF_SIZE,
        maxZ: OPEN_WORLD_HALF_SIZE,
      };
      for (let i = 0; i < sampleCount; i++) {
        const ang = (i / sampleCount) * Math.PI * 2;
        const px = Math.cos(ang) * RING_ROAD_RADIUS;
        const pz = Math.sin(ang) * RING_ROAD_RADIUS;
        this.arcLengths.push((i / sampleCount) * this.totalLength);
        this.samples.push(this.evalOpenWorldFrame(px, pz, false));
      }
      return;
    }

    if (mode === 'freeroam') {
      this.totalLength = ARENA_TILE_SIZE;
      const half = ARENA_TILE_SIZE * 0.5;
      this.bounds = { minX: -half, maxX: half, minZ: -half, maxZ: half };
      for (let i = 0; i < sampleCount; i++) {
        const s = (i / sampleCount) * ARENA_TILE_SIZE;
        this.arcLengths.push(s);
        this.samples.push(this.evalFreeroamFrame(0, s - half, false));
      }
      return;
    }

    if (mode === 'straight') {
      this.totalLength = STRAIGHT_LENGTH;
      this.bounds = { minX: -120, maxX: 120, minZ: 0, maxZ: STRAIGHT_LENGTH };
      for (let i = 0; i < sampleCount; i++) {
        const s = (i / sampleCount) * STRAIGHT_LENGTH;
        this.arcLengths.push(s);
        this.samples.push(this.evalStraightFrame(s, 0, false));
      }
      return;
    }

    const rawPts: Vec3[] = [];
    const n = RAW_CONTROL_POINTS.length;

    // Oversample initially to build uniform arc-length table
    const denseCount = sampleCount * 4;
    const densePts: Vec3[] = [];
    const denseArc: number[] = [0];

    for (let i = 0; i < denseCount; i++) {
      const u = (i / denseCount) * n;
      const seg = Math.floor(u) % n;
      const localT = u - Math.floor(u);
      const p0 = RAW_CONTROL_POINTS[(seg - 1 + n) % n];
      const p1 = RAW_CONTROL_POINTS[seg];
      const p2 = RAW_CONTROL_POINTS[(seg + 1) % n];
      const p3 = RAW_CONTROL_POINTS[(seg + 2) % n];
      const pt = {
        x: catmullRom(p0.x, p1.x, p2.x, p3.x, localT),
        y: catmullRom(p0.y, p1.y, p2.y, p3.y, localT),
        z: catmullRom(p0.z, p1.z, p2.z, p3.z, localT),
      };
      densePts.push(pt);
      if (i > 0) {
        const prev = densePts[i - 1];
        denseArc.push(
          denseArc[i - 1] + Math.hypot(pt.x - prev.x, pt.y - prev.y, pt.z - prev.z)
        );
      }
    }
    const closingDist = Math.hypot(
      densePts[0].x - densePts[denseCount - 1].x,
      densePts[0].y - densePts[denseCount - 1].y,
      densePts[0].z - densePts[denseCount - 1].z
    );
    const totalLen = denseArc[denseCount - 1] + closingDist;
    this.totalLength = totalLen;

    // Resample at uniform arc length intervals
    let cursor = 0;
    for (let i = 0; i < sampleCount; i++) {
      const targetS = (i / sampleCount) * totalLen;
      while (cursor < denseCount - 1 && denseArc[cursor + 1] < targetS) {
        cursor++;
      }
      const nextIdx = (cursor + 1) % denseCount;
      const s0 = denseArc[cursor];
      const s1 = cursor === denseCount - 1 ? totalLen : denseArc[cursor + 1];
      const alpha = s1 > s0 ? (targetS - s0) / (s1 - s0) : 0;
      rawPts.push({
        x: lerp(densePts[cursor].x, densePts[nextIdx].x, alpha),
        y: lerp(densePts[cursor].y, densePts[nextIdx].y, alpha),
        z: lerp(densePts[cursor].z, densePts[nextIdx].z, alpha),
      });
      this.arcLengths.push(targetS);
    }

    // Compute tangents & raw signed horizontal curvature
    const forwards: Vec3[] = [];
    const rawCurvatures: number[] = [];
    const ds = totalLen / sampleCount;

    for (let i = 0; i < sampleCount; i++) {
      const prev = rawPts[(i - 1 + sampleCount) % sampleCount];
      const next = rawPts[(i + 1) % sampleCount];
      forwards.push(normalize3({ x: next.x - prev.x, y: next.y - prev.y, z: next.z - prev.z }));
    }

    for (let i = 0; i < sampleCount; i++) {
      const fPrev = forwards[(i - 2 + sampleCount) % sampleCount];
      const fNext = forwards[(i + 2) % sampleCount];
      // Signed turn rate in XZ plane (positive = turning right)
      const crossY = fPrev.z * fNext.x - fPrev.x * fNext.z;
      rawCurvatures.push(crossY / (4 * ds));
    }

    // Smooth curvature with periodic moving average for silky banking transitions
    const smoothBank: number[] = [];
    const smoothRadius = 8;
    for (let i = 0; i < sampleCount; i++) {
      let sum = 0;
      for (let k = -smoothRadius; k <= smoothRadius; k++) {
        sum += rawCurvatures[(i + k + sampleCount) % sampleCount];
      }
      const avgCurv = sum / (smoothRadius * 2 + 1);
      // Bank inward toward corner apex (max ~11 degrees = 0.19 rad)
      smoothBank.push(clamp(avgCurv * 16.5, -0.19, 0.19));
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (let i = 0; i < sampleCount; i++) {
      const point = rawPts[i];
      minX = Math.min(minX, point.x);
      maxX = Math.max(maxX, point.x);
      minZ = Math.min(minZ, point.z);
      maxZ = Math.max(maxZ, point.z);

      const forward = forwards[i];
      const worldUp: Vec3 = { x: 0, y: 1, z: 0 };
      const flatRight = normalize3(cross3(forward, worldUp));
      const baseUp = normalize3(cross3(flatRight, forward));

      const bank = smoothBank[i];
      const cb = Math.cos(bank);
      const sb = Math.sin(bank);
      const right: Vec3 = normalize3({
        x: flatRight.x * cb + baseUp.x * sb,
        y: flatRight.y * cb + baseUp.y * sb,
        z: flatRight.z * cb + baseUp.z * sb,
      });
      const up: Vec3 = normalize3(cross3(right, forward));

      this.samples.push({
        s: this.arcLengths[i],
        point,
        forward,
        right,
        up,
        curvature: rawCurvatures[i],
        bankAngle: bank,
        slopeGrade: forward.y,
        bumpHeight: 0,
      });
    }

    this.bounds = { minX, maxX, minZ, maxZ };
  }

  /**
   * Evaluates a 100% dead-straight coastal highway (x = 0, z = s) with exact C2-periodic
   * gentle Pacific coastal crests/undulations every 2,400m so sector wrapping is seamless.
   */
  private evalStraightFrame(rawS: number, lateral: number, includeBumps: boolean): RoadFrame {
    const k1 = (Math.PI * 2) / STRAIGHT_LENGTH;
    const k2 = k1 * 2;
    const k3 = k1 * 3;
    const y =
      18.5 +
      3.4 * Math.sin(rawS * k1) +
      1.6 * Math.sin(rawS * k2) +
      0.7 * Math.cos(rawS * k3) -
      0.7;
    const dydz =
      3.4 * k1 * Math.cos(rawS * k1) +
      1.6 * k2 * Math.cos(rawS * k2) -
      0.7 * k3 * Math.sin(rawS * k3);

    const forward = normalize3({ x: 0, y: dydz, z: 1 });
    // Driver's right when facing +Z is (-1, 0, 0) (ocean side)
    const right: Vec3 = { x: -1, y: 0, z: 0 };
    const up = normalize3(cross3(right, forward));
    const bump = includeBumps ? this.getRoadBump(rawS, lateral) : 0;

    return {
      s: rawS,
      point: {
        x: right.x * lateral + up.x * bump,
        y: y + up.y * bump,
        z: rawS + up.z * bump,
      },
      forward,
      right,
      up,
      curvature: 0,
      bankAngle: 0,
      slopeGrade: forward.y,
      bumpHeight: bump,
    };
  }

  public wrapS(s: number): number {
    const m = s % this.totalLength;
    return m < 0 ? m + this.totalLength : m;
  }

  /**
   * Subtle realistic asphalt undulations and viaduct expansion joints
   * that compress individual wheel springs without causing visual flicker.
   */
  public getRoadBump(s: number, lateral: number): number {
    const sw = this.wrapS(s);
    const distFromStart = Math.min(sw, this.totalLength - sw);
    const startFade = clamp((distFromStart - 16) / 24, 0, 1);

    const wave1 = Math.sin(sw * 0.19) * 0.03;
    const wave2 = Math.sin(sw * 0.53 + lateral * 0.45) * 0.018;
    const seamPhase = (sw % 48) / 48;
    const seam = seamPhase < 0.03 ? Math.sin((seamPhase / 0.03) * Math.PI) * 0.034 : 0;

    return (wave1 + wave2 + seam) * startFade;
  }

  /**
   * Evaluates a flat, seamless endless open-square tarmac arena at any (x, z)
   * with subtle micro-ripple suspension shimmer tiled periodically every 800m.
   */
  private evalFreeroamFrame(x: number, z: number, includeBumps: boolean): RoadFrame {
    const k = (Math.PI * 2) / 40;
    const microRipple = includeBumps
      ? Math.sin(x * k) * Math.cos(z * k) * 0.012
      : 0;
    return {
      s: this.wrapS(z + ARENA_TILE_SIZE * 0.5),
      point: { x, y: 18.0 + microRipple, z },
      forward: { x: 0, y: 0, z: 1 },
      right: { x: -1, y: 0, z: 0 },
      up: { x: 0, y: 1, z: 0 },
      curvature: 0,
      bankAngle: 0,
      slopeGrade: 0,
      bumpHeight: microRipple,
    };
  }

  private evalOpenWorldFrame(x: number, z: number, includeBumps: boolean): RoadFrame {
    const ow = sampleOpenWorld(x, z);
    const offroadAmp = ow.surface === 'asphalt' ? 0.012 : 0.055;
    const microRipple = includeBumps
      ? (Math.sin(x * 0.31) * Math.cos(z * 0.27) + Math.sin((x + z) * 0.14) * 0.6) * offroadAmp
      : 0;
    const up = ow.normal;
    const rawFwd: Vec3 = { x: 0, y: 0, z: 1 };
    const dotFU = rawFwd.x * up.x + rawFwd.y * up.y + rawFwd.z * up.z;
    const forward = normalize3({
      x: rawFwd.x - up.x * dotFU,
      y: rawFwd.y - up.y * dotFU,
      z: rawFwd.z - up.z * dotFU,
    });
    const right = normalize3(cross3(forward, up));
    return {
      s: this.wrapS(z + OPEN_WORLD_HALF_SIZE),
      point: { x, y: ow.y + microRipple, z },
      forward,
      right,
      up,
      curvature: 0,
      bankAngle: 0,
      slopeGrade: forward.y,
      bumpHeight: microRipple,
    };
  }

  /**
   * Evaluates road frame at unwrapped arc-length (used to extend Straight Highway scenery
   * seamlessly past -450m and +3200m so the road stretches infinitely to the horizon).
   */
  public sampleExtended(s: number, lateral = 0): RoadFrame {
    if (this.mode === 'openworld') {
      return this.evalOpenWorldFrame(-lateral, s - OPEN_WORLD_HALF_SIZE, false);
    }
    if (this.mode === 'freeroam') {
      return this.evalFreeroamFrame(-lateral, s - ARENA_TILE_SIZE * 0.5, false);
    }
    if (this.mode === 'straight') {
      return this.evalStraightFrame(s, lateral, false);
    }
    return this.sampleAt(s, lateral, false);
  }

  /**
   * Sample smooth road frame at arc-length s and lateral offset (meters from centerline;
   * +lateral = driver's right/ocean side, -lateral = driver's left/cliff side).
   */
  public sampleAt(s: number, lateral = 0, includeBumps = true): RoadFrame {
    const sw = this.wrapS(s);
    if (this.mode === 'openworld') {
      return this.evalOpenWorldFrame(-lateral, sw - OPEN_WORLD_HALF_SIZE, includeBumps);
    }
    if (this.mode === 'freeroam') {
      return this.evalFreeroamFrame(-lateral, sw - ARENA_TILE_SIZE * 0.5, includeBumps);
    }
    if (this.mode === 'straight') {
      return this.evalStraightFrame(sw, lateral, includeBumps);
    }

    const floatIdx = (sw / this.totalLength) * this.sampleCount;
    const i0 = Math.floor(floatIdx) % this.sampleCount;
    const i1 = (i0 + 1) % this.sampleCount;
    const t = floatIdx - Math.floor(floatIdx);

    const a = this.samples[i0];
    const b = this.samples[i1];

    const center: Vec3 = {
      x: lerp(a.point.x, b.point.x, t),
      y: lerp(a.point.y, b.point.y, t),
      z: lerp(a.point.z, b.point.z, t),
    };
    const forward = normalize3({
      x: lerp(a.forward.x, b.forward.x, t),
      y: lerp(a.forward.y, b.forward.y, t),
      z: lerp(a.forward.z, b.forward.z, t),
    });
    const right = normalize3({
      x: lerp(a.right.x, b.right.x, t),
      y: lerp(a.right.y, b.right.y, t),
      z: lerp(a.right.z, b.right.z, t),
    });
    const up = normalize3(cross3(right, forward));
    const bump = includeBumps ? this.getRoadBump(sw, lateral) : 0;

    const point: Vec3 = {
      x: center.x + right.x * lateral + up.x * bump,
      y: center.y + right.y * lateral + up.y * bump,
      z: center.z + right.z * lateral + up.z * bump,
    };

    return {
      s: sw,
      point,
      forward,
      right,
      up,
      curvature: lerp(a.curvature, b.curvature, t),
      bankAngle: lerp(a.bankAngle, b.bankAngle, t),
      slopeGrade: forward.y,
      bumpHeight: bump,
    };
  }

  /**
   * Project an arbitrary world (x, z) point onto the closest road arc-length s and lateral offset.
   */
  public projectWorld(x: number, z: number, hintS?: number): TrackProjection {
    if (this.mode === 'openworld') {
      const exactFrame = this.evalOpenWorldFrame(x, z, true);
      return {
        s: exactFrame.s,
        lateral: -x,
        distanceSq: 0,
        frame: exactFrame,
      };
    }

    if (this.mode === 'freeroam') {
      const exactFrame = this.evalFreeroamFrame(x, z, true);
      return {
        s: exactFrame.s,
        lateral: -x,
        distanceSq: 0,
        frame: exactFrame,
      };
    }

    if (this.mode === 'straight') {
      const lateral = -x; // driver's right is -X
      const exactFrame = this.evalStraightFrame(z, lateral, true);
      const wrappedS = this.wrapS(z);
      return {
        s: wrappedS,
        lateral,
        distanceSq: lateral * lateral,
        frame: exactFrame,
      };
    }

    let bestIdx = 0;
    let bestDistSq = Infinity;

    if (hintS !== undefined) {
      const centerIdx = Math.floor((this.wrapS(hintS) / this.totalLength) * this.sampleCount);
      const windowRadius = 24;
      for (let offset = -windowRadius; offset <= windowRadius; offset++) {
        const idx = (centerIdx + offset + this.sampleCount) % this.sampleCount;
        const p = this.samples[idx].point;
        const dx = x - p.x;
        const dz = z - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestIdx = idx;
        }
      }
    }

    if (hintS === undefined || bestDistSq > 400) {
      for (let i = 0; i < this.sampleCount; i++) {
        const p = this.samples[i].point;
        const dx = x - p.x;
        const dz = z - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestIdx = i;
        }
      }
    }

    const base = this.samples[bestIdx];
    const dx = x - base.point.x;
    const dz = z - base.point.z;
    const fLenXZ = Math.hypot(base.forward.x, base.forward.z) || 1;
    const along = (dx * base.forward.x + dz * base.forward.z) / fLenXZ;
    const refinedS = this.wrapS(base.s + along);

    const centerFrame = this.sampleAt(refinedS, 0, false);
    const rdx = x - centerFrame.point.x;
    const rdz = z - centerFrame.point.z;
    const rLenXZ = Math.hypot(centerFrame.right.x, centerFrame.right.z) || 1;
    const lateral = (rdx * centerFrame.right.x + rdz * centerFrame.right.z) / rLenXZ;
    const exactFrame = this.sampleAt(refinedS, lateral, true);

    return {
      s: refinedS,
      lateral,
      distanceSq: rdx * rdx + rdz * rdz,
      frame: exactFrame,
    };
  }

  public getMinimapPoints(count = 140): Array<{ x: number; z: number }> {
    const pts: Array<{ x: number; z: number }> = [];
    if (this.mode === 'openworld') {
      const steps = 64;
      for (let i = 0; i < steps; i++) {
        const ang = (i / steps) * Math.PI * 2;
        pts.push({
          x: Math.cos(ang) * RING_ROAD_RADIUS,
          z: Math.sin(ang) * RING_ROAD_RADIUS,
        });
      }
      return pts;
    }
    if (this.mode === 'freeroam') {
      const h = ARENA_TILE_SIZE * 0.5;
      return [
        { x: -h, z: -h },
        { x: h, z: -h },
        { x: h, z: h },
        { x: -h, z: h },
      ];
    }
    if (this.mode === 'straight') {
      const steps = 40;
      for (let i = 0; i <= steps; i++) {
        pts.push({ x: 0, z: (i / steps) * this.totalLength });
      }
      return pts;
    }
    for (let i = 0; i < count; i++) {
      const f = this.sampleAt((i / count) * this.totalLength, 0, false);
      pts.push({ x: f.point.x, z: f.point.z });
    }
    return pts;
  }
}
