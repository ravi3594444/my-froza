import type { VehicleState } from './vehiclePhysics';

/**
 * Compact zero-GC Float64 pose packet exchanged between the 400 Hz physics worker
 * and the 60–120 FPS main render thread.
 */
export const POSE_STRIDE = 40;

export interface InterpolatedPose {
  posX: number;
  posY: number;
  posZ: number;
  fwdX: number;
  fwdY: number;
  fwdZ: number;
  upX: number;
  upY: number;
  upZ: number;
  leftX: number;
  leftY: number;
  leftZ: number;
  headingYaw: number;
  bodyHeave: number;
  bodyPitch: number;
  bodyRoll: number;
  altitudeAgl: number;
  steerAngle: number;
  wheelSpinRad: number;
  wheelOffsetY: [number, number, number, number];
  wingLift: number;
  wingAngleDeg: number;
  brakeTemp: number;
  brakeLightIntensity: number;
  speedMs: number;
  speedKmh: number;
  mach: number;
  rpm: number;
  gear: number;
  boostActive: boolean;
  isDrifting: boolean;
  driftAngle: number;
  driftIntensity: number;
  isAirborne: boolean;
  airTimeSec: number;
}

export function packPoseIntoBuffer(st: VehicleState, out: Float64Array, offset = 0): void {
  out[offset + 0] = st.position.x;
  out[offset + 1] = st.position.y;
  out[offset + 2] = st.position.z;
  out[offset + 3] = st.forward.x;
  out[offset + 4] = st.forward.y;
  out[offset + 5] = st.forward.z;
  out[offset + 6] = st.up.x;
  out[offset + 7] = st.up.y;
  out[offset + 8] = st.up.z;
  out[offset + 9] = st.left.x;
  out[offset + 10] = st.left.y;
  out[offset + 11] = st.left.z;
  out[offset + 12] = st.headingYaw;
  out[offset + 13] = st.bodyHeave;
  out[offset + 14] = st.bodyPitch;
  out[offset + 15] = st.bodyRoll;
  out[offset + 16] = st.altitudeAgl;
  out[offset + 17] = st.steerAngle;
  out[offset + 18] = st.wheelSpinRad;
  out[offset + 19] = st.wheelOffsetY[0];
  out[offset + 20] = st.wheelOffsetY[1];
  out[offset + 21] = st.wheelOffsetY[2];
  out[offset + 22] = st.wheelOffsetY[3];
  out[offset + 23] = st.wingLift;
  out[offset + 24] = st.wingAngleDeg;
  out[offset + 25] = st.brakeTemp;
  out[offset + 26] = st.brakeLightIntensity;
  out[offset + 27] = st.speedMs;
  out[offset + 28] = st.speedKmh;
  out[offset + 29] = st.mach;
  out[offset + 30] = st.rpm;
  out[offset + 31] = st.gear;
  out[offset + 32] = st.boostActive ? 1 : 0;
  out[offset + 33] = st.isDrifting ? 1 : 0;
  out[offset + 34] = st.driftAngle;
  out[offset + 35] = st.driftIntensity;
  out[offset + 36] = st.isAirborne ? 1 : 0;
  out[offset + 37] = st.airTimeSec;
  out[offset + 38] = st.velX;
  out[offset + 39] = st.velZ;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

/**
 * Smoothly interpolates between two consecutive 400 Hz physics snapshots for
 * stutter-free 60–120 FPS motion, automatically snapping on world wraps or teleports.
 */
export function interpolatePoseBuffers(
  prev: Float64Array,
  curr: Float64Array,
  alpha: number,
  out: InterpolatedPose
): void {
  const t = Math.max(0, Math.min(1, alpha));
  const dx = curr[0] - prev[0];
  const dy = curr[1] - prev[1];
  const dz = curr[2] - prev[2];
  // Snap cleanly if a teleport or toroidal wrap jumped more than 45m between ticks
  const useSnap = dx * dx + dy * dy + dz * dz > 45 * 45;
  const k = useSnap ? 1 : t;

  out.posX = lerp(prev[0], curr[0], k);
  out.posY = lerp(prev[1], curr[1], k);
  out.posZ = lerp(prev[2], curr[2], k);

  // Orthonormalize interpolated basis frame so the car matrix never skews or becomes NaN
  let fx = lerp(prev[3], curr[3], k);
  let fy = lerp(prev[4], curr[4], k);
  let fz = lerp(prev[5], curr[5], k);
  const fLen = Math.hypot(fx, fy, fz) || 1;
  fx /= fLen;
  fy /= fLen;
  fz /= fLen;

  let ux = lerp(prev[6], curr[6], k);
  let uy = lerp(prev[7], curr[7], k);
  let uz = lerp(prev[8], curr[8], k);
  // Left = normalize(up x forward)
  let lx = uy * fz - uz * fy;
  let ly = uz * fx - ux * fz;
  let lz = ux * fy - uy * fx;
  const lLen = Math.hypot(lx, ly, lz);
  if (lLen > 1e-5) {
    lx /= lLen;
    ly /= lLen;
    lz /= lLen;
  } else {
    lx = 1;
    ly = 0;
    lz = 0;
  }
  // Re-orthogonalize Up = forward x left
  ux = fy * lz - fz * ly;
  uy = fz * lx - fx * lz;
  uz = fx * ly - fy * lx;
  const uLen = Math.hypot(ux, uy, uz) || 1;
  ux /= uLen;
  uy /= uLen;
  uz /= uLen;

  out.fwdX = fx;
  out.fwdY = fy;
  out.fwdZ = fz;
  out.upX = ux;
  out.upY = uy;
  out.upZ = uz;
  out.leftX = lx;
  out.leftY = ly;
  out.leftZ = lz;

  out.headingYaw = lerpAngle(prev[12], curr[12], k);
  out.bodyHeave = lerp(prev[13], curr[13], k);
  out.bodyPitch = lerp(prev[14], curr[14], k);
  out.bodyRoll = lerp(prev[15], curr[15], k);
  out.altitudeAgl = lerp(prev[16], curr[16], k);
  out.steerAngle = lerp(prev[17], curr[17], k);
  out.wheelSpinRad = lerp(prev[18], curr[18], k);
  out.wheelOffsetY[0] = lerp(prev[19], curr[19], k);
  out.wheelOffsetY[1] = lerp(prev[20], curr[20], k);
  out.wheelOffsetY[2] = lerp(prev[21], curr[21], k);
  out.wheelOffsetY[3] = lerp(prev[22], curr[22], k);
  out.wingLift = lerp(prev[23], curr[23], k);
  out.wingAngleDeg = lerp(prev[24], curr[24], k);
  out.brakeTemp = lerp(prev[25], curr[25], k);
  out.brakeLightIntensity = lerp(prev[26], curr[26], k);
  out.speedMs = lerp(prev[27], curr[27], k);
  out.speedKmh = lerp(prev[28], curr[28], k);
  out.mach = lerp(prev[29], curr[29], k);
  out.rpm = lerp(prev[30], curr[30], k);
  out.gear = curr[31];
  out.boostActive = curr[32] > 0.5;
  out.isDrifting = curr[33] > 0.5;
  out.driftAngle = lerp(prev[34], curr[34], k);
  out.driftIntensity = lerp(prev[35], curr[35], k);
  out.isAirborne = curr[36] > 0.5;
  out.airTimeSec = lerp(prev[37], curr[37], k);
}

/**
 * Computes camera-relative f32-safe floating-origin offset from f64 world coordinates.
 * Rebases cleanly in quantized 64m cells so world-space GPU shaders never suffer f32 precision jitter
 * while avoiding per-frame shader uniform churn!
 */
export function computeFloatingOriginCell(
  worldX: number,
  worldZ: number,
  cellSize = 64
): { originX: number; originZ: number } {
  const originX = Math.round(worldX / cellSize) * cellSize;
  const originZ = Math.round(worldZ / cellSize) * cellSize;
  return { originX, originZ };
}
