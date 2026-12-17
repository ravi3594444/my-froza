import {
  findNearestOpenWorldRoadSpot,
  getOpenWorldDriveHeight,
  getOpenWorldWaterInfo,
  isOnDangerSignRamp,
  OPEN_WORLD_SPAWNS,
  resolveOpenWorldCollision,
  RING_ROAD_RADIUS,
  sampleOpenWorld,
} from './openWorldMap';
import {
  ARENA_TILE_SIZE,
  CoastalTrack,
  RoadFrame,
  Vec3,
} from './trackMath';
import {
  ControlInput,
  DEFAULT_CONTROL_SETTINGS,
  OpenWorldBiome,
  SurfaceType,
  TrafficMode,
  TrafficVehicleClass,
  VehicleControlSettings,
} from './types';
import {
  computeAutoCounterSteerAssist,
  computeLateralGripDamping,
  computeSpeedSensitiveMaxSteer,
  computeSpinoutCushion,
  computeWaterDragFactor,
  computeWingAeroDownforce,
  stepTireHeat,
} from '../scene/drivingJuice';

export interface TrafficCarState {
  id: number;
  s: number;
  lane: number;
  lateral: number;
  speedMs: number;
  colorIndex: number;
  bodyStyle: 'mclaren' | 'gt' | 'coupe';
  vehicleClass: TrafficVehicleClass;
  halfLength: number;
  halfWidth: number;
  passedByPlayer: boolean;
  // Optional 2D cruise vector used in Freeroam & Open World modes
  axis?: 'x' | 'z' | 'ring';
  dir?: 1 | -1;
  ringAngle?: number;
  ringRadius?: number;
  x: number;
  y: number;
  z: number;
  frame: RoadFrame;
}

export interface VehicleState {
  // Position on ground contact plane (bottom center of car)
  position: Vec3;
  // Orthonormal surface-aligned car frame (columns: left=+X, up=+Y, forward=+Z)
  forward: Vec3;
  left: Vec3;
  up: Vec3;

  // Track coordinates
  s: number;
  lateral: number;
  headingYaw: number; // world yaw in radians (0 = +Z, +PI/2 = +X)

  // True 2D rigid-body kinematics
  velX: number; // world X velocity (m/s)
  velZ: number; // world Z velocity (m/s)
  yawVel: number; // angular yaw velocity (rad/s, +left)
  speedMs: number; // signed longitudinal speed along car nose (m/s)
  speedKmh: number;
  mach: number; // Mach number (speedMs / 343)
  lateralVelMs: number; // sideways slide velocity (+left)
  accelMs2: number;
  steerAngle: number; // front wheel steer angle (rad, +left, -right)
  driftAngle: number; // true slip angle between nose and velocity vector (rad)
  isDrifting: boolean;
  driftIntensity: number; // 0..1 continuous tire-slip intensity driving smoke & skidmarks
  driftScore: number;
  boostActive: boolean;

  // Powertrain
  rpm: number;
  gear: number; // -1 = R, 1..8 (and Mach regime above Mach 1)
  gearLabel: string;

  // Mechanical & Thermal systems
  wheelSpinRad: number;
  brakeTemp: number; // 0..1 incandescent rotor glow
  tireHeat: number; // 0..1 continuous rear tire heat (heats in 0.8s slip, cools in 1.5s straight)
  wingAngleDeg: number; // -6 (DRS) .. +28 (airbrake)
  wingLift: number; // 0..1 vertical deployment
  brakeLightIntensity: number; // 0..1

  // Two-Zone Water Physics (Shallow Wading + Deep Buoyancy & Auto-Rescue)
  waterDepth: number; // meters below water surface (0 when dry)
  inWater: boolean;
  waterBuoyancyTimer: number; // seconds floating in deep water (>0.80m)
  waterRescueFade: number; // 0..1 smooth fade-to-shore flash
  waterSplashImpulse: number; // 0..1 high-speed water entry splash trigger

  // 4-Corner Suspension [FL, FR, RL, RR] & True 3D Ballistic Airborne Kinematics
  velY: number; // world vertical velocity (m/s)
  groundY: number; // terrain/road surface Y directly below chassis center
  isAirborne: boolean;
  airTimeSec: number;
  altitudeAgl: number; // height above ground (meters)
  lastAirTimeSec: number;
  lastJumpDistanceM: number;
  lastLandingImpact: number; // 0..1 touchdown shock impulse (decays smoothly)
  wheelSurfaceY: [number, number, number, number];
  wheelOffsetY: [number, number, number, number];
  suspensionCompression: [number, number, number, number];
  suspensionVel: [number, number, number, number];
  bodyHeave: number;
  bodyPitch: number;
  bodyRoll: number;

  // Collisions & Feedback
  collisionFlash: number;
  cameraTrauma: number;
  hitCooldown: number;
  scrapeIntensity: number;
  lastEvent:
    | 'none'
    | 'barrier'
    | 'traffic'
    | 'overtake'
    | 'lap'
    | 'finish'
    | 'landing'
    | 'splash'
    | 'water_rescue';

  // Race / Freeroam / Open World progress
  lap: number;
  totalLaps: number;
  lapTimeSec: number;
  totalTimeSec: number;
  bestLapSec: number | null;
  topSpeedKmh: number;
  overtakes: number;
  finished: boolean;
  distanceTraveled: number;
  biome: OpenWorldBiome;
  surfaceType: SurfaceType;
}

// Local wheel anchors matching the scaled McLaren P1 GTR GLTF (meters)
export const WHEEL_OFFSETS: ReadonlyArray<{ x: number; z: number; isFront: boolean }> = [
  { x: 0.75, z: 1.18, isFront: true },   // FL (+X left, +Z front)
  { x: -0.75, z: 1.18, isFront: true },  // FR (-X right, +Z front)
  { x: 0.75, z: -1.48, isFront: false }, // RL (+X left, -Z rear)
  { x: -0.75, z: -1.48, isFront: false }, // RR (-X right, -Z rear)
];

export const WHEEL_RADIUS = 0.33;
export const SPEED_OF_SOUND_MS = 343.0; // Mach 1.0 = 1,234.8 km/h
export const MAX_MACH = 100.0;
export const MAX_FORWARD_SPEED_MS = SPEED_OF_SOUND_MS * MAX_MACH; // 34,300 m/s = 123,480 km/h (Mach 100!)
const MAX_REVERSE_SPEED_MS = -(32.0 / 3.6); // strictly 32 km/h max Reverse speed
const REVERSE_FORWARD_BRAKE_ONLY_MS = 3.0 / 3.6; // > 3.0 km/h forward: S is 100% Foot Brake
const REVERSE_ENGAGE_MAX_MS = 2.5 / 3.6; // < 2.5 km/h stop required to engage R
const REVERSE_HOLD_PAUSE_SEC = 0.18; // brief 0.18s brake-stop pause before R engages
const GEAR_MAX_SPEEDS = [0, 26, 48, 78, 118, 168, 226, 288, 343]; // Gears 1..8 up to Mach 1.0

// McLaren P1 GTR wheelbase geometry for real 2D bicycle tire-slip physics
const FRONT_AXLE_DIST = 1.24;
const REAR_AXLE_DIST = 1.42;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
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

function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

function wrapAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

function wrapTileCoord(val: number, tileSize: number): { wrapped: number; delta: number } {
  const half = tileSize * 0.5;
  if (val >= -half && val < half) return { wrapped: val, delta: 0 };
  const shift = Math.floor((val + half) / tileSize) * tileSize;
  return { wrapped: val - shift, delta: -shift };
}

export class VehicleSimulation {
  public readonly track: CoastalTrack;
  public state: VehicleState;
  public traffic: TrafficCarState[] = [];
  public trafficMode: TrafficMode;
  public trafficEnabled: boolean;
  private prevTrackS = 0;
  private pendingWorldWrapX = 0;
  private pendingWorldWrapZ = 0;
  private prevGroundY = 0;
  private prevGroundValid = false;
  private smoothSlopeVelY = 0;
  private prevSteerIn = 0;
  private scandiFlickTimer = 0;
  private jumpOriginX = 0;
  private jumpOriginZ = 0;
  private impactGroundLockTimer = 0;
  private filteredSteer = 0;
  private filteredThrottle = 0;
  private filteredBrake = 0;
  private smoothRearGrip = 1.0;
  private trailBrakeRamp = 0;
  private handbrakeDriftRamp = 0;
  private throttleLiftTimer = 0;
  private wasOnJumpRampTimer = 0;
  private launchedFromRamp = false;
  private prevSlopePitch = 0;
  private waterWaveTime = 0;
  private inReverseGear = false;
  private reverseHoldTimer = 0;
  public controlSettings: VehicleControlSettings = { ...DEFAULT_CONTROL_SETTINGS };

  constructor(
    track: CoastalTrack,
    totalLaps = 3,
    trafficConfig: TrafficMode | boolean = 'traffic'
  ) {
    this.track = track;
    if (typeof trafficConfig === 'boolean') {
      this.trafficMode = trafficConfig ? 'rivals' : 'solo';
    } else {
      this.trafficMode = trafficConfig;
    }
    this.trafficEnabled = this.trafficMode !== 'solo';
    this.state = this.createInitialState(totalLaps);
    this.resetToStart(totalLaps);
  }

  public setControlSettings(patch: Partial<VehicleControlSettings>): VehicleControlSettings {
    const cur = this.controlSettings;
    this.controlSettings = {
      steeringSensitivity: clamp(
        patch.steeringSensitivity ?? cur.steeringSensitivity,
        0.35,
        1.35
      ),
      steeringSmoothness: clamp(
        patch.steeringSmoothness ?? cur.steeringSmoothness,
        0.25,
        1.0
      ),
      throttleResponse: clamp(patch.throttleResponse ?? cur.throttleResponse, 0.45, 1.25),
      brakeResponse: clamp(patch.brakeResponse ?? cur.brakeResponse, 0.45, 1.25),
      stabilityAssist: clamp(patch.stabilityAssist ?? cur.stabilityAssist, 0.0, 1.0),
    };
    return { ...this.controlSettings };
  }

  public getControlSettings(): VehicleControlSettings {
    return { ...this.controlSettings };
  }

  public setTrafficMode(mode: TrafficMode): void {
    this.trafficMode = mode;
    this.trafficEnabled = mode !== 'solo';
    if (mode === 'solo') {
      this.traffic = [];
      return;
    }
    this.spawnTraffic(this.state.s);
  }

  public setTrafficEnabled(enabled: boolean): void {
    this.setTrafficMode(enabled ? (this.trafficMode === 'solo' ? 'rivals' : this.trafficMode) : 'solo');
  }

  public consumeWorldWrap(): { dx: number; dz: number } {
    const dx = this.pendingWorldWrapX;
    const dz = this.pendingWorldWrapZ;
    this.pendingWorldWrapX = 0;
    this.pendingWorldWrapZ = 0;
    return { dx, dz };
  }

  public consumeWorldWrapZ(): number {
    const dz = this.pendingWorldWrapZ;
    this.pendingWorldWrapZ = 0;
    return dz;
  }

  private createInitialState(totalLaps: number): VehicleState {
    const startSpawn = OPEN_WORLD_SPAWNS.city;
    const startFrame =
      this.track.mode === 'openworld'
        ? this.track.projectWorld(startSpawn.x, startSpawn.z).frame
        : this.track.mode === 'freeroam'
          ? this.track.projectWorld(0, 0).frame
          : this.track.sampleAt(0, 0, false);
    const yaw =
      this.track.mode === 'openworld'
        ? startSpawn.yaw
        : Math.atan2(startFrame.forward.x, startFrame.forward.z);
    return {
      position: { ...startFrame.point },
      forward: { ...startFrame.forward },
      left: { x: -startFrame.right.x, y: -startFrame.right.y, z: -startFrame.right.z },
      up: { ...startFrame.up },
      s: startFrame.s,
      lateral: 0,
      headingYaw: yaw,
      velX: 0,
      velZ: 0,
      yawVel: 0,
      speedMs: 0,
      speedKmh: 0,
      mach: 0,
      lateralVelMs: 0,
      accelMs2: 0,
      steerAngle: 0,
      driftAngle: 0,
      isDrifting: false,
      driftIntensity: 0,
      driftScore: 0,
      boostActive: false,
      rpm: 1350,
      gear: 1,
      gearLabel: '1',
      wheelSpinRad: 0,
      brakeTemp: 0,
      tireHeat: 0,
      wingAngleDeg: 4,
      wingLift: 0.15,
      brakeLightIntensity: 0.25,
      waterDepth: 0,
      inWater: false,
      waterBuoyancyTimer: 0,
      waterRescueFade: 0,
      waterSplashImpulse: 0,
      velY: 0,
      groundY: startFrame.point.y,
      isAirborne: false,
      airTimeSec: 0,
      altitudeAgl: 0,
      lastAirTimeSec: 0,
      lastJumpDistanceM: 0,
      lastLandingImpact: 0,
      wheelSurfaceY: [
        startFrame.point.y,
        startFrame.point.y,
        startFrame.point.y,
        startFrame.point.y,
      ],
      wheelOffsetY: [0, 0, 0, 0],
      suspensionCompression: [0.02, 0.02, 0.02, 0.02],
      suspensionVel: [0, 0, 0, 0],
      bodyHeave: 0,
      bodyPitch: 0,
      bodyRoll: 0,
      collisionFlash: 0,
      cameraTrauma: 0,
      hitCooldown: 0,
      scrapeIntensity: 0,
      lastEvent: 'none',
      lap: 1,
      totalLaps,
      lapTimeSec: 0,
      totalTimeSec: 0,
      bestLapSec: null,
      topSpeedKmh: 0,
      overtakes: 0,
      finished: false,
      distanceTraveled: 0,
      biome: this.track.mode === 'openworld' ? 'city' : 'coast',
      surfaceType: 'asphalt',
    };
  }

  private static dimensionsForClass(vc: TrafficVehicleClass): { halfLength: number; halfWidth: number } {
    switch (vc) {
      case 'semi':
        return { halfLength: 6.45, halfWidth: 1.32 };
      case 'boxtruck':
        return { halfLength: 3.95, halfWidth: 1.22 };
      case 'suv':
        return { halfLength: 2.5, halfWidth: 1.08 };
      case 'sedan':
        return { halfLength: 2.4, halfWidth: 1.02 };
      case 'mclaren':
      default:
        return { halfLength: 2.35, halfWidth: 1.04 };
    }
  }

  public spawnTraffic(safePlayerS = 0): void {
    if (!this.trafficEnabled || this.trafficMode === 'solo') {
      this.traffic = [];
      return;
    }

    this.traffic = [];
    const isMixedHighway = this.trafficMode === 'traffic';

    if (this.track.mode === 'openworld') {
      const mixedPool: TrafficVehicleClass[] = [
        'semi', 'suv', 'sedan', 'boxtruck', 'mclaren', 'sedan', 'semi', 'suv',
      ];
      let id = 0;

      // 1. Downtown Boulevard Traffic (Central Pacific Blvd x=0, Oceanic Crossway z=0, ±115 avenues)
      const cityCorridors: Array<{ axis: 'x' | 'z'; fixed: number; start: number; dir: 1 | -1; vc: TrafficVehicleClass }> = [
        { axis: 'z', fixed: -4.2, start: 26, dir: 1, vc: isMixedHighway ? 'semi' : 'mclaren' },
        { axis: 'z', fixed: 4.2, start: 118, dir: -1, vc: isMixedHighway ? 'suv' : 'mclaren' },
        { axis: 'z', fixed: -110.8, start: -70, dir: 1, vc: isMixedHighway ? 'boxtruck' : 'mclaren' },
        { axis: 'z', fixed: 119.2, start: 40, dir: -1, vc: isMixedHighway ? 'sedan' : 'mclaren' },
        { axis: 'x', fixed: 4.0, start: -90, dir: 1, vc: isMixedHighway ? 'sedan' : 'mclaren' },
        { axis: 'x', fixed: -4.0, start: 80, dir: -1, vc: isMixedHighway ? 'boxtruck' : 'mclaren' },
        { axis: 'x', fixed: 119.0, start: -40, dir: 1, vc: isMixedHighway ? 'suv' : 'mclaren' },
        { axis: 'x', fixed: -111.0, start: 60, dir: -1, vc: isMixedHighway ? 'mclaren' : 'mclaren' },
      ];

      for (const c of cityCorridors) {
        const x = c.axis === 'z' ? c.fixed : c.start;
        const z = c.axis === 'z' ? c.start : c.fixed;
        const y = getOpenWorldDriveHeight(x, z);
        const dims = VehicleSimulation.dimensionsForClass(c.vc);
        const speedMs =
          c.vc === 'semi' ? 18 : c.vc === 'boxtruck' ? 21 : c.vc === 'suv' ? 25 : c.vc === 'sedan' ? 28 : 34;
        this.traffic.push({
          id: id++,
          s: 0,
          lane: id % 2,
          lateral: -x,
          speedMs,
          colorIndex: id % 8,
          bodyStyle: c.vc === 'mclaren' ? 'mclaren' : 'gt',
          vehicleClass: c.vc,
          halfLength: dims.halfLength,
          halfWidth: dims.halfWidth,
          passedByPlayer: false,
          axis: c.axis,
          dir: c.dir,
          x,
          y,
          z,
          frame: {
            s: 0,
            point: { x, y, z },
            forward: c.axis === 'z' ? { x: 0, y: 0, z: c.dir } : { x: c.dir, y: 0, z: 0 },
            right: c.axis === 'z' ? { x: -c.dir, y: 0, z: 0 } : { x: 0, y: 0, z: c.dir },
            up: { x: 0, y: 1, z: 0 },
            curvature: 0,
            bankAngle: 0,
            slopeGrade: 0,
            bumpHeight: 0,
          },
        });
      }

      // 2. Scenic Island Perimeter Ring Highway Traffic (circling through Jungle, Highlands & Coast!)
      const ringCount = 10;
      for (let rIdx = 0; rIdx < ringCount; rIdx++) {
        const dir: 1 | -1 = rIdx % 2 === 0 ? 1 : -1;
        const ringRadius = RING_ROAD_RADIUS + (dir > 0 ? 4.2 : -4.2);
        const ang = (rIdx / ringCount) * Math.PI * 2 + 0.25;
        const x = Math.cos(ang) * ringRadius;
        const z = Math.sin(ang) * ringRadius;
        const ow = sampleOpenWorld(x, z);
        const vc = isMixedHighway ? mixedPool[rIdx % mixedPool.length] : 'mclaren';
        const dims = VehicleSimulation.dimensionsForClass(vc);
        const speedMs =
          vc === 'semi' ? 20 : vc === 'boxtruck' ? 23 : vc === 'suv' ? 27 : vc === 'sedan' ? 30 : 38;
        const tx = -Math.sin(ang) * dir;
        const tz = Math.cos(ang) * dir;
        const fwd = normalize3({ x: tx, y: 0, z: tz });
        const right = normalize3(cross3(fwd, ow.normal));
        this.traffic.push({
          id: id++,
          s: 0,
          lane: dir > 0 ? 0 : 1,
          lateral: 0,
          speedMs,
          colorIndex: id % 8,
          bodyStyle: vc === 'mclaren' ? 'mclaren' : 'gt',
          vehicleClass: vc,
          halfLength: dims.halfLength,
          halfWidth: dims.halfWidth,
          passedByPlayer: false,
          axis: 'ring',
          dir,
          ringAngle: ang,
          ringRadius,
          x,
          y: ow.y,
          z,
          frame: {
            s: 0,
            point: { x, y: ow.y, z },
            forward: fwd,
            right,
            up: ow.normal,
            curvature: 0,
            bankAngle: 0,
            slopeGrade: fwd.y,
            bumpHeight: 0,
          },
        });
      }
      return;
    }

    if (this.track.mode === 'freeroam') {
      const px = this.state.position.x;
      const pz = this.state.position.z;
      const avenues = [-240, -80, 80, 240];
      const mixedPool: TrafficVehicleClass[] = ['semi', 'suv', 'boxtruck', 'sedan', 'mclaren', 'semi', 'sedan', 'suv'];
      let id = 0;
      for (let a = 0; a < avenues.length; a++) {
        for (let k = 0; k < 2; k++) {
          let x = avenues[a] + (k === 0 ? -4.5 : 4.5);
          let z = -320 + ((a * 170 + k * 340) % 640);
          if (Math.hypot(x - px, z - pz) < 65) z = wrapTileCoord(z + 180, ARENA_TILE_SIZE).wrapped;
          const dir: 1 | -1 = k === 0 ? 1 : -1;
          const vcA: TrafficVehicleClass = isMixedHighway ? mixedPool[id % mixedPool.length] : 'mclaren';
          const dimsA = VehicleSimulation.dimensionsForClass(vcA);
          const speedA =
            vcA === 'semi' ? 22 : vcA === 'boxtruck' ? 25 : vcA === 'suv' ? 30 : vcA === 'sedan' ? 33 : 38 + (id % 4) * 5;
          this.traffic.push({
            id: id++,
            s: this.track.wrapS(z + ARENA_TILE_SIZE * 0.5),
            lane: a,
            lateral: -x,
            speedMs: speedA,
            colorIndex: id % 8,
            bodyStyle: vcA === 'mclaren' ? 'mclaren' : 'gt',
            vehicleClass: vcA,
            halfLength: dimsA.halfLength,
            halfWidth: dimsA.halfWidth,
            passedByPlayer: false,
            axis: 'z',
            dir,
            x,
            y: 18.0,
            z,
            frame: {
              s: 0,
              point: { x, y: 18.0, z },
              forward: { x: 0, y: 0, z: dir },
              right: { x: -dir, y: 0, z: 0 },
              up: { x: 0, y: 1, z: 0 },
              curvature: 0,
              bankAngle: 0,
              slopeGrade: 0,
              bumpHeight: 0,
            },
          });

          let ex = -300 + ((a * 190 + k * 360) % 600);
          let ez = avenues[a] + (k === 0 ? -4.5 : 4.5);
          if (Math.hypot(ex - px, ez - pz) < 65) ex = wrapTileCoord(ex + 180, ARENA_TILE_SIZE).wrapped;
          const eDir: 1 | -1 = k === 0 ? 1 : -1;
          const vcB: TrafficVehicleClass = isMixedHighway ? mixedPool[id % mixedPool.length] : 'mclaren';
          const dimsB = VehicleSimulation.dimensionsForClass(vcB);
          const speedB =
            vcB === 'semi' ? 21 : vcB === 'boxtruck' ? 24 : vcB === 'suv' ? 29 : vcB === 'sedan' ? 32 : 36 + (id % 4) * 5;
          this.traffic.push({
            id: id++,
            s: this.track.wrapS(ez + ARENA_TILE_SIZE * 0.5),
            lane: a,
            lateral: -ex,
            speedMs: speedB,
            colorIndex: id % 8,
            bodyStyle: vcB === 'mclaren' ? 'mclaren' : 'coupe',
            vehicleClass: vcB,
            halfLength: dimsB.halfLength,
            halfWidth: dimsB.halfWidth,
            passedByPlayer: false,
            axis: 'x',
            dir: eDir,
            x: ex,
            y: 18.0,
            z: ez,
            frame: {
              s: 0,
              point: { x: ex, y: 18.0, z: ez },
              forward: { x: eDir, y: 0, z: 0 },
              right: { x: 0, y: 0, z: eDir },
              up: { x: 0, y: 1, z: 0 },
              curvature: 0,
              bankAngle: 0,
              slopeGrade: 0,
              bumpHeight: 0,
            },
          });
        }
      }
      return;
    }

    const isStraight = this.track.mode === 'straight';
    const count = isStraight ? 18 : 14;
    const lanes = this.track.laneOffsets;
    const len = this.track.totalLength;
    const clearAhead = isMixedHighway && isStraight ? 46 : 68;
    const clearBehind = 58;
    const usableSpan = Math.max(220, len - clearAhead - clearBehind);

    for (let i = 0; i < count; i++) {
      const s = this.track.wrapS(safePlayerS + clearAhead + (i * usableSpan) / count);
      // Put rightmost freight lane first in mixed highway mode so an iconic 18-wheeler semi-truck rolls right ahead!
      const lane = isMixedHighway ? (lanes.length - 1 - (i % lanes.length)) : i % lanes.length;
      const lateral = lanes[lane];
      const frame = this.track.sampleAt(s, lateral, false);

      let vehicleClass: TrafficVehicleClass = 'mclaren';
      let speedMs = (isStraight ? 37 : 33) + lane * 3.8 + (i % 4) * 3.2;

      if (isMixedHighway) {
        const laneOrder = Math.floor(i / lanes.length);
        // Rightmost / slow outer lane carries iconic Pacific Coast 18-wheeler semi-trucks & box cargo haulers!
        if (lane === lanes.length - 1) {
          vehicleClass = laneOrder % 3 === 1 ? 'boxtruck' : 'semi';
          speedMs = vehicleClass === 'semi' ? 21.5 + (laneOrder % 3) * 1.4 : 24.5 + (laneOrder % 3) * 1.5;
        } else if (lane === 0) {
          // Fast inner lane: mix of sleek sedans, SUVs, and occasional rival McLarens
          const fastPool: TrafficVehicleClass[] = ['sedan', 'mclaren', 'suv', 'sedan', 'mclaren', 'suv'];
          vehicleClass = fastPool[laneOrder % fastPool.length];
          speedMs = vehicleClass === 'mclaren' ? 40 + (laneOrder % 3) * 2.5 : 31 + (laneOrder % 4) * 1.8;
        } else {
          // Middle lane (on 3-lane Straight Highway): box trucks, SUVs, sedans, and occasional semi
          const midPool: TrafficVehicleClass[] = ['boxtruck', 'suv', 'semi', 'sedan', 'boxtruck', 'suv'];
          vehicleClass = midPool[laneOrder % midPool.length];
          speedMs =
            vehicleClass === 'semi'
              ? 23.0
              : vehicleClass === 'boxtruck'
                ? 26.5
                : vehicleClass === 'suv'
                  ? 29.5
                  : 32.0;
        }
      }

      const dims = VehicleSimulation.dimensionsForClass(vehicleClass);
      this.traffic.push({
        id: i,
        s,
        lane,
        lateral,
        speedMs,
        colorIndex: i % 8,
        bodyStyle: vehicleClass === 'mclaren' ? 'mclaren' : 'gt',
        vehicleClass,
        halfLength: dims.halfLength,
        halfWidth: dims.halfWidth,
        passedByPlayer: false,
        x: frame.point.x,
        y: frame.point.y,
        z: frame.point.z,
        frame,
      });
    }
  }

  /**
   * Full race/session reset back to the start position.
   */
  public resetToStart(totalLaps = this.state.totalLaps): void {
    const prevBest = this.state.bestLapSec;
    const init = this.createInitialState(totalLaps);
    this.state = {
      ...init,
      bestLapSec: prevBest,
    };
    this.prevTrackS = this.state.s;
    this.pendingWorldWrapX = 0;
    this.pendingWorldWrapZ = 0;
    this.impactGroundLockTimer = 0;
    this.filteredSteer = 0;
    this.filteredThrottle = 0;
    this.filteredBrake = 0;
    this.prevSteerIn = 0;
    this.scandiFlickTimer = 0;
    this.inReverseGear = false;
    this.reverseHoldTimer = 0;
    this.spawnTraffic(0);
    this.solveGroundContactAndSuspension(0.016, 0, 0, true);
  }

  /**
   * Instant Open World Fast Travel to Downtown City, Emerald Jungle, Highland Terrain, or Golden Coast.
   */
  public teleportToBiome(biome: OpenWorldBiome): void {
    const sp = OPEN_WORLD_SPAWNS[biome];
    const s = this.state;
    const f = this.track.projectWorld(sp.x, sp.z).frame;
    s.position = { x: sp.x, y: f.point.y, z: sp.z };
    s.headingYaw = sp.yaw;
    s.biome = biome;
    s.surfaceType = sampleOpenWorld(sp.x, sp.z).surface;
    s.velX = 0;
    s.velZ = 0;
    s.yawVel = 0;
    s.speedMs = 0;
    s.speedKmh = 0;
    s.mach = 0;
    s.lateralVelMs = 0;
    s.accelMs2 = 0;
    s.steerAngle = 0;
    s.driftAngle = 0;
    s.isDrifting = false;
    s.driftIntensity = 0;
    s.boostActive = false;
    s.rpm = 1350;
    s.gear = 1;
    s.gearLabel = '1';
    s.tireHeat = 0;
    s.waterDepth = 0;
    s.inWater = false;
    s.waterBuoyancyTimer = 0;
    s.waterRescueFade = 0;
    s.waterSplashImpulse = 0;
    s.bodyHeave = 0;
    s.bodyPitch = 0;
    s.bodyRoll = 0;
    s.velY = 0;
    s.groundY = f.point.y;
    s.isAirborne = false;
    s.airTimeSec = 0;
    s.altitudeAgl = 0;
    s.lastLandingImpact = 0;
    this.prevGroundY = f.point.y;
    this.prevGroundValid = false;
    this.impactGroundLockTimer = 0;
    this.filteredSteer = 0;
    this.filteredThrottle = 0;
    this.filteredBrake = 0;
    this.prevSteerIn = 0;
    this.scandiFlickTimer = 0;
    this.smoothRearGrip = 1.0;
    this.trailBrakeRamp = 0;
    this.handbrakeDriftRamp = 0;
    this.throttleLiftTimer = 0;
    this.wasOnJumpRampTimer = 0;
    this.launchedFromRamp = false;
    this.prevSlopePitch = 0;
    this.inReverseGear = false;
    this.reverseHoldTimer = 0;
    s.suspensionCompression = [0.02, 0.02, 0.02, 0.02];
    s.suspensionVel = [0, 0, 0, 0];
    s.collisionFlash = 0;
    s.cameraTrauma = 0;
    s.scrapeIntensity = 0;
    s.hitCooldown = 0.75;
    s.lastEvent = 'none';
    this.solveGroundContactAndSuspension(0.016, 0, 0, true);
  }

  /**
   * Mid-session car recovery reset (R key): smoothly respawns car dry, upright & facing forward on nearest road lane.
   */
  public resetOnTrack(): void {
    const s = this.state;
    if (this.track.mode === 'openworld') {
      const wInfo = getOpenWorldWaterInfo(s.position.x, s.position.z);
      const baseGroundY = this.track.projectWorld(s.position.x, s.position.z).frame.point.y;
      const curCol = resolveOpenWorldCollision(s.position.x, s.position.z, 1.8, baseGroundY);
      // If deep in water, flipped, or far off-road, snap smoothly to the nearest paved road lane facing forward
      if (wInfo.inWater || s.up.y < 0.7 || s.surfaceType !== 'asphalt') {
        const spot = findNearestOpenWorldRoadSpot(s.position.x, s.position.z, s.headingYaw);
        s.position.x = spot.x;
        s.position.z = spot.z;
        s.headingYaw = spot.yaw;
      } else if (curCol.hit) {
        for (let pass = 0; pass < 4; pass++) {
          const col = resolveOpenWorldCollision(s.position.x, s.position.z, 1.8, baseGroundY);
          if (!col.hit) break;
          s.position.x = col.x;
          s.position.z = col.z;
        }
      }
      // Final safety pass so car never overlaps ramp walls or roadside tree trunks
      const postGroundY = this.track.projectWorld(s.position.x, s.position.z).frame.point.y;
      for (let pass = 0; pass < 4; pass++) {
        const col = resolveOpenWorldCollision(s.position.x, s.position.z, 1.8, postGroundY);
        if (!col.hit) break;
        s.position.x = col.x;
        s.position.z = col.z;
      }
      const f = this.track.projectWorld(s.position.x, s.position.z).frame;
      s.position.y = f.point.y;
    } else if (this.track.mode === 'freeroam') {
      const f = this.track.projectWorld(s.position.x, s.position.z).frame;
      s.position.y = f.point.y;
    } else {
      const targetS = s.distanceTraveled < 20 ? 0 : s.s;
      const frame = this.track.sampleAt(targetS, 0, false);
      s.position = { ...frame.point };
      s.s = targetS;
      s.lateral = 0;
      s.headingYaw = Math.atan2(frame.forward.x, frame.forward.z);
      this.prevTrackS = targetS;
    }

    s.velX = 0;
    s.velZ = 0;
    s.yawVel = 0;
    s.speedMs = 0;
    s.speedKmh = 0;
    s.mach = 0;
    s.lateralVelMs = 0;
    s.accelMs2 = 0;
    s.steerAngle = 0;
    s.driftAngle = 0;
    s.isDrifting = false;
    s.driftIntensity = 0;
    s.boostActive = false;
    s.rpm = 1350;
    s.gear = 1;
    s.gearLabel = '1';
    s.tireHeat = 0;
    s.waterDepth = 0;
    s.inWater = false;
    s.waterBuoyancyTimer = 0;
    s.waterSplashImpulse = 0;
    s.bodyHeave = 0;
    s.bodyPitch = 0;
    s.bodyRoll = 0;
    s.velY = 0;
    s.groundY = s.position.y;
    s.isAirborne = false;
    s.airTimeSec = 0;
    s.altitudeAgl = 0;
    s.lastLandingImpact = 0;
    this.prevGroundY = s.position.y;
    this.prevGroundValid = false;
    this.smoothSlopeVelY = 0;
    s.suspensionCompression = [0.02, 0.02, 0.02, 0.02];
    s.suspensionVel = [0, 0, 0, 0];
    s.collisionFlash = 0;
    s.cameraTrauma = 0;
    s.scrapeIntensity = 0;
    s.hitCooldown = 0.75;
    s.lastEvent = 'none';
    this.impactGroundLockTimer = 0;
    this.filteredSteer = 0;
    this.filteredThrottle = 0;
    this.filteredBrake = 0;
    this.prevSteerIn = 0;
    this.scandiFlickTimer = 0;
    this.smoothRearGrip = 1.0;
    this.trailBrakeRamp = 0;
    this.handbrakeDriftRamp = 0;
    this.throttleLiftTimer = 0;
    this.wasOnJumpRampTimer = 0;
    this.launchedFromRamp = false;
    this.prevSlopePitch = 0;

    this.solveGroundContactAndSuspension(0.016, 0, 0, true);
  }

  public step(rawDt: number, input: ControlInput, activeDriving = true): VehicleState {
    // Cap dt <= 0.05s and run at least 4 fixed substeps per frame so 300+ km/h CCD never tunnels through walls!
    const totalDt = clamp(rawDt, 0.001, 0.05);
    const st = this.state;
    st.lastEvent = 'none';
    st.waterSplashImpulse = 0;
    st.waterRescueFade = Math.max(0, st.waterRescueFade - totalDt * 1.45);

    if (!activeDriving) {
      st.collisionFlash = Math.max(0, st.collisionFlash - totalDt * 2.8);
      st.cameraTrauma = Math.max(0, st.cameraTrauma - totalDt * 2.2);
      st.hitCooldown = Math.max(0, st.hitCooldown - totalDt);
      st.scrapeIntensity = damp(st.scrapeIntensity, 0, 10, totalDt);
      st.boostActive = false;
      this.updateTraffic(totalDt, false);
      st.brakeTemp = Math.max(0, st.brakeTemp - totalDt * 0.25);
      st.tireHeat = Math.max(0, st.tireHeat - totalDt / 1.5);
      st.rpm = damp(st.rpm, 1350, 5, totalDt);
      this.solveGroundContactAndSuspension(totalDt, 0, 0, false);
      return st;
    }

    const totalSpeed = Math.hypot(st.velX, st.velZ);
    const desiredSubsteps = Math.ceil((Math.max(totalSpeed, 15) * totalDt) / 2.0);
    const maxSubsteps = this.track.mode === 'freeroam' && !this.trafficEnabled ? 10 : 16;
    const minSubsteps = this.track.mode === 'openworld' ? 4 : 4;
    const substeps = clamp(desiredSubsteps, minSubsteps, maxSubsteps);
    const dt = totalDt / substeps;
    let frameEvent: VehicleState['lastEvent'] = 'none';
    let peakSplash = 0;

    for (let stepIdx = 0; stepIdx < substeps; stepIdx++) {
      this.stepSingleSubstep(dt, input);
      if (st.lastEvent !== 'none') {
        frameEvent = st.lastEvent;
      }
      if (st.waterSplashImpulse > peakSplash) {
        peakSplash = st.waterSplashImpulse;
      }
    }
    st.lastEvent = frameEvent;
    st.waterSplashImpulse = peakSplash;
    return st;
  }

  private stepSingleSubstep(dt: number, input: ControlInput): void {
    const st = this.state;
    st.lastEvent = 'none';
    st.collisionFlash = Math.max(0, st.collisionFlash - dt * 2.8);
    st.cameraTrauma = Math.max(0, st.cameraTrauma - dt * 2.2);
    st.hitCooldown = Math.max(0, st.hitCooldown - dt);
    st.scrapeIntensity = damp(st.scrapeIntensity, 0, 10, dt);
    if (this.impactGroundLockTimer > 0) {
      this.impactGroundLockTimer = Math.max(0, this.impactGroundLockTimer - dt);
    }

    // Advance rival McLarens in lockstep with player substeps
    this.updateTraffic(dt, true);

    if (!st.finished) {
      st.lapTimeSec += dt;
      st.totalTimeSec += dt;
    }

    const rawThrottle = clamp(input.throttle, 0, 1);
    const rawBrake = clamp(input.brake, 0, 1);
    const rawSteerIn = clamp(input.steer, -1, 1);
    const handbrake = Boolean(input.handbrake);
    const boost = Boolean(input.boost) && rawThrottle > 0.1;
    st.boostActive = boost;

    const cfg = this.controlSettings;

    // 1. Forza-style smooth steering input (6.5/s turn-in, 10.0/s faster return-to-center; adjustable via smoothness)
    const smoothnessScale = 1.25 - cfg.steeringSmoothness * 0.45;
    const isReleasingSteer =
      rawSteerIn === 0 || Math.abs(rawSteerIn) < Math.abs(this.filteredSteer) || rawSteerIn * this.filteredSteer < 0;
    const activeSteerRate = (isReleasingSteer ? 10.0 : 6.5) * smoothnessScale;
    this.filteredSteer = damp(this.filteredSteer, rawSteerIn, activeSteerRate, dt);

    const throttleRamp = rawThrottle >= this.filteredThrottle ? 7.5 + (1 - cfg.steeringSmoothness) * 8.0 : 18.0;
    const brakeRamp = rawBrake >= this.filteredBrake ? 8.5 + (1 - cfg.steeringSmoothness) * 8.0 : 20.0;
    this.filteredThrottle = damp(this.filteredThrottle, rawThrottle, throttleRamp, dt);
    this.filteredBrake = damp(this.filteredBrake, rawBrake, brakeRamp, dt);

    const throttle = this.filteredThrottle;
    const brake = this.filteredBrake;
    // Non-linear progressive steering curve near center for crisp lane precision on keyboard
    const steerCurveExp = 1.06 + cfg.steeringSmoothness * 0.30;
    const steerIn =
      Math.sign(this.filteredSteer) * Math.pow(Math.abs(this.filteredSteer), steerCurveExp);

    // 1. Decompose world 2D velocity into car local frame:
    // fwd = (sin yaw, cos yaw), left = (cos yaw, -sin yaw)
    const sinY = Math.sin(st.headingYaw);
    const cosY = Math.cos(st.headingYaw);
    let vLong = st.velX * sinY + st.velZ * cosY;
    let vLeft = st.velX * cosY - st.velZ * sinY;
    const prevVLong = vLong;

    const absLong = Math.abs(vLong);
    const mach = absLong / SPEED_OF_SOUND_MS;
    const hyperFactor = clamp((absLong - 95) / 250, 0, 1); // 0 in normal sports/drift zone, 1 above Mach 1

    const airborne = st.isAirborne;
    st.lastLandingImpact = Math.max(0, st.lastLandingImpact - dt * 2.5);

    // Track Danger-Sign ramp deck presence (0.35s grace window across launch lip for uncapped stunt flight!)
    if (this.track.mode === 'openworld') {
      const onRamp = isOnDangerSignRamp(st.position.x, st.position.z);
      if (onRamp && !st.isAirborne) {
        this.wasOnJumpRampTimer = 0.35;
      } else if (this.wasOnJumpRampTimer > 0) {
        this.wasOnJumpRampTimer = Math.max(0, this.wasOnJumpRampTimer - dt);
      }
    } else {
      this.wasOnJumpRampTimer = 0;
    }

    // Two-Zone Water Sensing (Emerald Lagoon, Crystal River & Coastal Beach Surf)
    const prevInWater = st.inWater;
    const waterSample =
      this.track.mode === 'openworld' && !st.isAirborne
        ? getOpenWorldWaterInfo(st.position.x, st.position.z)
        : { inWater: false, waterY: 0, depth: 0, isLagoon: false };
    st.waterDepth = waterSample.depth;
    st.inWater = waterSample.inWater && waterSample.depth >= 0.05;
    const isShallowWater = st.inWater && st.waterDepth <= 0.65;
    const isDeepWater = st.inWater && st.waterDepth > 0.80;

    if (!prevInWater && st.inWater && absLong * 3.6 > 40) {
      st.waterSplashImpulse = clamp((absLong * 3.6) / 140, 0.42, 1.0);
      st.cameraTrauma = Math.min(1, st.cameraTrauma + 0.22 * st.waterSplashImpulse);
      st.lastEvent = 'splash';
    }
    if (isDeepWater) {
      this.waterWaveTime += dt;
      st.waterBuoyancyTimer += dt;
      if (st.waterBuoyancyTimer >= 1.2) {
        // Smooth auto-rescue upright onto nearest dry road/shoreline moving gently forward!
        const spot = findNearestOpenWorldRoadSpot(st.position.x, st.position.z, st.headingYaw);
        st.position.x = spot.x;
        st.position.z = spot.z;
        st.headingYaw = spot.yaw;
        const rescueSpeed = 5.0; // ~18 km/h smooth forward roll
        st.velX = Math.sin(spot.yaw) * rescueSpeed;
        st.velZ = Math.cos(spot.yaw) * rescueSpeed;
        st.speedMs = rescueSpeed;
        st.speedKmh = rescueSpeed * 3.6;
        st.lateralVelMs = 0;
        st.yawVel = 0;
        st.driftAngle = 0;
        st.isDrifting = false;
        st.velY = 0;
        st.isAirborne = false;
        st.waterDepth = 0;
        st.inWater = false;
        st.waterBuoyancyTimer = 0;
        st.waterRescueFade = 1.0;
        st.lastEvent = 'water_rescue';
        this.solveGroundContactAndSuspension(dt, 0, 0, true);
        return;
      }
    } else {
      st.waterBuoyancyTimer = Math.max(0, st.waterBuoyancyTimer - dt * 2.5);
    }

    // 2. Progressive 3-Regime Longitudinal Powertrain (scaled smoothly by adjustable throttleResponse!)
    let driveAccel = 0;
    if (throttle > 0.02 && !airborne && !isDeepWater) {
      // Shallow water preserves strong low-gear torque so the McLaren powers out of Lagoon banks effortlessly!
      const shallowBankTorqueAssist = isShallowWater && absLong < 16 ? 1.22 : 1.0;
      if (absLong < 95 && !boost) {
        driveAccel = (25.4 + (absLong / 95) * 7.2) * cfg.throttleResponse * throttle * shallowBankTorqueAssist;
      } else {
        const growthRate = boost ? 0.92 : 0.36 * cfg.throttleResponse;
        const basePush = boost ? 68.0 : 32.0 * cfg.throttleResponse;
        const capTaper = clamp(1 - Math.pow(absLong / MAX_FORWARD_SPEED_MS, 6), 0, 1);
        driveAccel = (basePush + absLong * growthRate) * throttle * capTaper;
      }
    }

    // Subtle realistic aerodynamic drag + natural off-road rolling resistance + smooth shallow-water hydrodynamic drag
    const offroadDrag =
      !airborne && this.track.mode === 'openworld' && st.surfaceType !== 'asphalt'
        ? (st.surfaceType === 'sand' ? 0.044 : st.surfaceType === 'jungle' ? 0.032 : 0.026) * vLong
        : 0;
    const waterDragCoeff = computeWaterDragFactor(st.waterDepth);
    // Shallow water (0.05..0.65m) gently trims top speed by ~20-35% without bogging down at low speed!
    const waterHydroDrag = isDeepWater
      ? vLong * 3.8
      : st.inWater
        ? waterDragCoeff * (absLong > 10 ? 0.011 * vLong * absLong : 0.08 * vLong)
        : 0;
    const aeroDrag =
      (absLong < 120
        ? 0.00055 * vLong * absLong + (airborne ? 0.08 : 0.42) * Math.sign(vLong)
        : 0.000018 * vLong * Math.min(absLong, 300) + 0.42 * Math.sign(vLong)) +
      offroadDrag +
      waterHydroDrag;
    const slopeGravity = airborne ? 0 : -st.forward.y * 9.81 * (isShallowWater ? 0.25 : 0.48);

    // Forza Brake-Then-Reverse State Machine:
    // - Forward speed > 3.0 km/h: S / ArrowDown is 100% Foot Brake (never shifts into R!)
    // - Below 2.5 km/h with S held: brief 0.18s brake-stop pause before engaging Reverse (R)
    // - Reverse top speed strictly capped at 32 km/h with smooth grip
    if (this.inReverseGear) {
      if ((rawThrottle > 0.05 && vLong > -0.35) || vLong > 0.25) {
        this.inReverseGear = false;
        this.reverseHoldTimer = 0;
      }
    } else {
      if (vLong > REVERSE_FORWARD_BRAKE_ONLY_MS) {
        this.reverseHoldTimer = 0;
      } else if (
        Math.abs(vLong) < REVERSE_ENGAGE_MAX_MS &&
        rawBrake > 0.08 &&
        rawThrottle < 0.05 &&
        !airborne &&
        !isDeepWater
      ) {
        this.reverseHoldTimer += dt;
        if (this.reverseHoldTimer >= REVERSE_HOLD_PAUSE_SEC) {
          this.inReverseGear = true;
        }
      } else {
        this.reverseHoldTimer = 0;
      }
    }

    // Longitudinal acceleration + smooth progressive 4-wheel ABS carbon-ceramic braking
    let aLong = 0;
    if (airborne) {
      aLong = -aeroDrag;
    } else if (isDeepWater) {
      aLong = -waterHydroDrag;
    } else if (this.inReverseGear) {
      if (throttle > 0.05) {
        // Braking out of reverse back into 1st gear
        aLong = 28.0 * cfg.throttleResponse * throttle;
      } else if (brake > 0.05) {
        // Smooth Reverse acceleration capped strictly to 32 km/h
        const revTaper = clamp(1 - Math.pow(Math.abs(vLong) / Math.abs(MAX_REVERSE_SPEED_MS), 4), 0, 1);
        aLong = -9.6 * cfg.brakeResponse * brake * (0.2 + 0.8 * revTaper) - aeroDrag;
      } else {
        vLong = damp(vLong, 0, 5.5, dt);
      }
    } else if (vLong > 0.02) {
      const highSpdBrake = absLong > 110 ? (absLong - 110) * 2.2 : 0;
      const brakeDecel =
        (26.0 + Math.min(absLong, 110) * 0.68 + highSpdBrake) * brake * cfg.brakeResponse +
        (handbrake ? 11.5 : 0);
      aLong = driveAccel - brakeDecel - aeroDrag + slopeGravity;
    } else {
      if (throttle > 0.05) {
        aLong = driveAccel;
      } else if (brake > 0.05) {
        // Holding foot brake firmly at rest during 0.18s brake-stop pause
        vLong = 0;
        aLong = 0;
      } else {
        vLong = damp(vLong, 0, 8, dt);
      }
    }

    let nextVLong = vLong + aLong * dt;
    if (!this.inReverseGear) {
      // Never overshoot below 0 into negative reverse velocity while foot-braking in forward gears!
      if (vLong >= 0 && nextVLong < 0 && !airborne) {
        nextVLong = 0;
      }
      vLong = clamp(nextVLong, MAX_REVERSE_SPEED_MS, MAX_FORWARD_SPEED_MS);
    } else {
      if (throttle > 0.05 && nextVLong >= 0) {
        this.inReverseGear = false;
        this.reverseHoldTimer = 0;
      }
      vLong = clamp(nextVLong, MAX_REVERSE_SPEED_MS, MAX_FORWARD_SPEED_MS);
    }
    if (!airborne && Math.abs(vLong) < 0.08 && rawThrottle < 0.02 && rawBrake < 0.02 && Math.abs(vLeft) < 0.15) {
      vLong = 0;
      vLeft = 0;
      st.yawVel = 0;
    }

    const longG = clamp((vLong - prevVLong) / (dt * 9.81), -3.5, 3.5);

    // 3. Forza Horizon Simcade Drift & Handling Controller:
    //    - Foot-Brake (S/Down) + Steer = smooth 4-wheel ABS trail-braking (zero abrupt rear grip drop; mild 12-18° nose tuck >110 km/h over 300ms)
    //    - Handbrake (Space) + Steer OR brief throttle-lift then full W + Steer = progressive 250ms drift ramp into 20-44° sweet spot
    //    - 60% Self-Aligning Auto Counter-Steer Assist (>10° slip, >35 km/h) + 42-45° Spinout Cushion + Forward-Arc Throttle Pull!
    const preSlip = absLong > 3.0 ? Math.atan2(-vLeft, Math.max(absLong, 3.0)) : 0;
    const absPreSlip = Math.abs(preSlip);
    const speedKmhNow = absLong * 3.6;

    // Track brief throttle-lift window for intentional lift-then-floor power-over initiation in tight turns
    if (rawThrottle < 0.12 && absLong > 18) {
      this.throttleLiftTimer = Math.min(0.45, this.throttleLiftTimer + dt);
    } else if (rawThrottle > 0.72) {
      this.throttleLiftTimer = Math.max(0, this.throttleLiftTimer - dt * 1.4);
    } else {
      this.throttleLiftTimer = Math.max(0, this.throttleLiftTimer - dt * 2.5);
    }

    const steerRate = Math.abs(steerIn - this.prevSteerIn) / Math.max(dt, 0.002);
    if (
      !airborne &&
      absLong > 20 &&
      cfg.stabilityAssist < 0.55 &&
      steerRate > 7.5 &&
      Math.abs(this.prevSteerIn) > 0.55 &&
      steerIn * this.prevSteerIn < -0.2
    ) {
      this.scandiFlickTimer = 0.5;
    }
    this.prevSteerIn = steerIn;
    this.scandiFlickTimer = Math.max(0, this.scandiFlickTimer - dt);

    // Smooth 300ms exponential ramp for mild high-speed ABS trail-braking (>110 km/h) — NEVER snaps!
    const rawTrailBrake = !airborne && !handbrake && brake > 0.45 && Math.abs(steerIn) > 0.55 && speedKmhNow > 110;
    this.trailBrakeRamp = damp(this.trailBrakeRamp, rawTrailBrake ? 1 : 0, rawTrailBrake ? 3.4 : 7.5, dt);

    // Smooth 250ms ramp for primary drift initiators (Space handbrake, boost power-over, or lift+floor power-over)
    const liftPowerOver =
      !airborne && this.throttleLiftTimer > 0.06 && rawThrottle > 0.78 && Math.abs(steerIn) > 0.65 && absLong > 18;
    const boostPowerDrift = !airborne && boost && Math.abs(steerIn) > 0.78 && absLong > 24;
    const scandiDrift = !airborne && this.scandiFlickTimer > 0 && Math.abs(steerIn) > 0.5 && throttle > 0.45 && absLong > 18;
    const primaryDriftTrigger = !airborne && (handbrake || boostPowerDrift || scandiDrift || liftPowerOver);
    this.handbrakeDriftRamp = damp(
      this.handbrakeDriftRamp,
      primaryDriftTrigger ? 1 : 0,
      primaryDriftTrigger ? 4.4 : 5.5,
      dt
    );

    const isCounterSteering =
      absPreSlip > 0.13 && Math.abs(rawSteerIn) > 0.15 && Math.sign(rawSteerIn) === Math.sign(preSlip);
    const holdingSlide =
      !airborne &&
      absPreSlip > 0.16 &&
      absLong > 6 &&
      (handbrake || isCounterSteering || (throttle > 0.4 && Math.abs(steerIn) > 0.28));
    const driftRequested = !airborne && (primaryDriftTrigger || holdingSlide);

    // Speed-sensitive steering (32° / 0.56 rad at rest -> 6° / 0.10 rad at 320 km/h) + 60% Self-Aligning Auto Counter-Steer!
    const normalBaseSteer = computeSpeedSensitiveMaxSteer(
      speedKmhNow,
      cfg.steeringSensitivity,
      cfg.stabilityAssist
    );
    const baseMaxSteer = isCounterSteering
      ? 0.68
      : handbrake
        ? Math.max(normalBaseSteer, 0.52)
        : normalBaseSteer;
    const speedSteerScale = driftRequested
      ? 1 / (1 + Math.log1p(Math.max(0, mach)) * 0.56 + hyperFactor * 0.3)
      : 1 / (1 + Math.log1p(Math.max(0, mach)) * 1.18 + hyperFactor * 0.85);
    const maxSteerAngle = clamp(baseMaxSteer * speedSteerScale, 0.065, 0.68);

    // Auto Counter-Steer Assist: blends 60% self-aligning velocity alignment with player input when slip > 10° & speed > 35 km/h
    const autoCounterSteer =
      !airborne && !handbrake
        ? computeAutoCounterSteerAssist(preSlip, speedKmhNow, maxSteerAngle)
        : 0;
    const playerSteerAngle = (isCounterSteering ? rawSteerIn : steerIn) * maxSteerAngle;
    // Steering into turn pushes tail wider; releasing holds arc; counter-steering exits cleanly
    const targetSteer = clamp(
      playerSteerAngle + autoCounterSteer * (Math.abs(rawSteerIn) < 0.1 ? 0.92 : isCounterSteering ? 0.45 : 0.55),
      -maxSteerAngle,
      maxSteerAngle
    );
    const rackRate = isCounterSteering
      ? 16.5
      : handbrake
        ? 14.0
        : (rawSteerIn !== 0 ? 10.5 : 14.0) * smoothnessScale;
    st.steerAngle = damp(st.steerAngle, targetSteer, rackRate, dt);

    // Dynamic front/rear axle weight transfer (trail-braking loads front for crisp tuck-in without violent rear snap)
    const frontLoad = clamp(0.47 - longG * 0.075, 0.32, 0.66);
    const rearLoad = clamp(0.53 + longG * 0.075, 0.34, 0.68);

    // Progressive 42°–45° Spinout Cushion: prevents 180° spinout unless intentionally holding low-speed handbrake + full inner lock
    const holdingLowSpeedSpin = handbrake && speedKmhNow < 55 && Math.abs(rawSteerIn) > 0.85 && Math.sign(rawSteerIn) !== Math.sign(preSlip);
    const cushion = computeSpinoutCushion(absPreSlip, holdingLowSpeedSpin);

    // Progressive rear lateral grip target (NEVER binary!) — low-pass filtered at 6.0 * dt so rubber feels weighty on asphalt!
    const slipBreakaway = driftRequested
      ? clamp((absPreSlip - 0.15) / 0.34, 0, 1) * (0.36 + throttle * 0.26)
      : 0;
    const powerOversteer =
      driftRequested && throttle > 0.5 && absLong > 6 && (Math.abs(steerIn) > 0.25 || isCounterSteering || absPreSlip > 0.22)
        ? (boostPowerDrift || handbrake ? 0.56 : 0.44) * throttle
        : 0;
    const handbrakeLoss = handbrake
      ? 0.86
      : liftPowerOver || scandiDrift
        ? 0.48 * Math.max(0.5, this.handbrakeDriftRamp)
        : 0;
    // Foot-brake ABS trail-braking ONLY gently relaxes rear grip by max 14% over 300ms (silky 12-18° rotation, zero snap!)
    const absTrailRelax = this.trailBrakeRamp * 0.14;
    const targetRearGrip = clamp(
      1.0 - Math.max(handbrakeLoss, powerOversteer, slipBreakaway, absTrailRelax) + cushion.extraRearRestoring,
      0.16,
      1.25
    );
    // Low-pass filter lateral grip transitions (~6.0 * dt; crisp ~180ms progressive entry on handbrake)
    this.smoothRearGrip = damp(this.smoothRearGrip, targetRearGrip, handbrake ? 14.0 : 6.0, dt);
    const rearGripScale = this.smoothRearGrip;

    // Surface-reactive Open World terrain grip (zero tire forces when airborne or floating in deep water!)
    const surfaceGrip =
      airborne || isDeepWater
        ? 0.0
        : this.track.mode === 'openworld'
          ? st.surfaceType === 'asphalt'
            ? isShallowWater
              ? 0.84
              : 1.0
            : st.surfaceType === 'dirt'
              ? 0.82
              : st.surfaceType === 'jungle'
                ? 0.78
                : 0.72
          : 1.0;

    // Active Rear Wing Speed-Scaled Aero Downforce (0.018 * speedKmh^2 * wingFactor)
    const activeDownforce = airborne ? 0 : computeWingAeroDownforce(speedKmhNow, st.wingAngleDeg);
    const aeroGripBoost = 1.0 + clamp(activeDownforce / 1650, 0, 1.38);
    const maxFrontLatAcc = 24.5 * (frontLoad / 0.47) * aeroGripBoost * surfaceGrip;
    const rearAeroBias = handbrake
      ? 0.44
      : driftRequested
        ? 0.66
        : 1.18 + cfg.stabilityAssist * 0.10;
    const maxRearLatAcc =
      24.2 * (rearLoad / 0.53) * rearGripScale * aeroGripBoost * rearAeroBias * surfaceGrip;

    // Tire slip angles at front & rear contact patches
    const vSafe = Math.max(absLong, 4.0);
    const dirSign = vLong >= -0.2 ? 1 : -1;
    const vLatFront = vLeft + st.yawVel * FRONT_AXLE_DIST;
    const vLatRear = vLeft - st.yawVel * REAR_AXLE_DIST;

    const slipFront = Math.atan2(vLatFront, vSafe) - st.steerAngle * dirSign;
    const slipRear = Math.atan2(vLatRear, vSafe);

    // Pacejka peak-and-falloff curve: progressive front turn-in + planted rear stability
    const pacejkaFront = Math.atan(slipFront * 4.4) / (Math.PI * 0.5);
    const rearPeak = Math.atan(slipRear * (handbrake ? 2.1 : driftRequested ? 2.9 : 4.5)) / (Math.PI * 0.5);
    const rearFalloff = 1.0 - clamp((Math.abs(slipRear) - 0.22) * 0.40, 0, 0.26);
    const pacejkaRear = rearPeak * rearFalloff;

    const latAccFront = -maxFrontLatAcc * pacejkaFront;
    const latAccRear = -maxRearLatAcc * pacejkaRear;

    // Combine lateral forces & rotating-frame centripetal coupling
    const totalLatAcc = airborne || isDeepWater ? 0 : (latAccFront + latAccRear) * 0.56;
    if (!airborne && !isDeepWater) {
      vLeft += (totalLatAcc - vLong * st.yawVel) * dt;
      // Forward-arc throttle pull while drifting: holding W sweeps cleanly through wide corners at 100-160 km/h instead of stalling sideways!
      if (driftRequested && throttle > 0.35 && absPreSlip > 0.16 && absLong > 10 && absLong < 68) {
        const arcPull = Math.min(1, absPreSlip / 0.6) * throttle * 4.6;
        vLong += arcPull * dt;
      }
    }

    // Authentic yaw angular acceleration with polar inertia + smooth slew cap (zero violent twitchy snap!)
    const inertiaFactor = 0.88 + cfg.stabilityAssist * 0.16;
    let yawAccel =
      airborne || isDeepWater
        ? 0
        : (FRONT_AXLE_DIST * latAccFront - REAR_AXLE_DIST * latAccRear) / inertiaFactor;

    // Subtle silky trail-braking nose-tuck (max ~12-18°, heavily damped, zero snap impulse!)
    if (!airborne && !driftRequested && this.trailBrakeRamp > 0.05 && absPreSlip < 0.30) {
      const targetTrailSlip = steerIn * 0.24 * this.trailBrakeRamp;
      yawAccel += (targetTrailSlip - preSlip) * 2.2 * this.trailBrakeRamp;
    }

    // Forza RWD Drift Balance & Counter-Steer Assist:
    if (!airborne && !isDeepWater && driftRequested && absLong > 4.5) {
      if (isCounterSteering) {
        const throttleKick = (throttle - 0.42) * 3.8 * Math.sign(preSlip);
        const counterDamp = -st.yawVel * 4.6;
        yawAccel += throttleKick + counterDamp;
      } else {
        const targetSlipMag = handbrake ? 0.64 : 0.46;
        const desiredSlip = steerIn * targetSlipMag;
        const slipErr = desiredSlip - preSlip;
        yawAccel += slipErr * (handbrake ? 10.5 : 4.8);
        if (Math.abs(steerIn) > 0.4 && (absLong < 95 || handbrake)) {
          yawAccel += steerIn * (handbrake ? 3.0 : 1.55);
        }
      }
    }

    // Cap raw angular yaw acceleration so high-speed slides roll smoothly onto rubber
    const yawAccelCap = handbrake ? 16.5 : 11.5;
    yawAccel = clamp(yawAccel, -yawAccelCap, yawAccelCap);

    const yawDamp = airborne
      ? 0.85
      : isDeepWater
        ? 4.5
        : driftRequested
          ? (isCounterSteering ? 4.8 : 3.4) + cushion.extraYawDamp + Math.log1p(Math.max(0, mach)) * 1.4
          : 4.4 +
            cfg.stabilityAssist * 1.8 +
            this.trailBrakeRamp * 2.4 +
            cushion.extraYawDamp +
            hyperFactor * 5.2 +
            Math.log1p(Math.max(0, mach)) * 2.8;
    st.yawVel += yawAccel * dt;
    st.yawVel = damp(st.yawVel, 0, yawDamp, dt);

    // Neutral-Steer Angular Yaw Damping: stops fishtailing/pendulum oscillation cleanly when releasing A/D!
    if (!airborne && Math.abs(rawSteerIn) < 0.08) {
      const exitDamp = absPreSlip > 0.14 ? 7.2 : 6.0;
      st.yawVel *= Math.exp(-exitDamp * dt);
    }

    const sensYawScale = clamp(0.62 + cfg.steeringSensitivity * 0.45, 0.72, 1.32);
    const speedYawCalm = 1 + clamp(absLong / 105, 0, 1.3) * (0.42 + cfg.stabilityAssist * 0.48);
    const maxYawRate = driftRequested
      ? 2.85 / (1 + Math.log1p(Math.max(0, mach)) * 0.52)
      : ((1.55 + (1 - cfg.stabilityAssist) * 0.48) * sensYawScale) /
        (speedYawCalm + hyperFactor * 1.15 + Math.log1p(Math.max(0, mach)) * 0.85);
    st.yawVel = clamp(st.yawVel, -maxYawRate, maxYawRate);

    if (!airborne) {
      // Cushion deep slides around ~45°-52° (only deeper during intentional low-speed handbrake spin)
      const maxSlipTan = holdingLowSpeedSpin ? 1.35 : handbrake ? 1.12 : 0.96;
      if (absLong > 18) {
        const maxLatSpeed = absLong * maxSlipTan;
        vLeft = clamp(vLeft, -maxLatSpeed, maxLatSpeed);
      }
      // Forza Lateral Friction Damping (8.5 on asphalt, 4.2 on dirt/sand) + cushion restoring past 42°
      const effectiveSurface = this.track.mode === 'openworld' ? st.surfaceType : 'asphalt';
      const latDampBase = computeLateralGripDamping(
        effectiveSurface,
        driftRequested,
        handbrake,
        isCounterSteering
      );
      const latDamp =
        absLong < 3.5 && !handbrake
          ? 9.5
          : latDampBase +
            cushion.extraRearRestoring * 4.5 +
            (driftRequested ? 0 : hyperFactor * 4.5 + Math.log1p(Math.max(0, mach)) * 3.0);
      vLeft *= Math.exp(-latDamp * dt);
    }

    // Realistic tire scrub speed bleed during heavy sideways slides (gentle while counter-steering on throttle!)
    const rawSlipAngle = absLong > 2.5 ? Math.atan2(-vLeft, Math.max(absLong, 3.0)) : 0;
    const clampedSlip = clamp(rawSlipAngle, -1.28, 1.28);
    if (!airborne && Math.abs(clampedSlip) > 0.14 && absLong > 5) {
      const scrubFactor = handbrake ? 0.11 : isCounterSteering && throttle > 0.5 ? 0.045 : 0.075;
      vLong -= Math.sin(Math.abs(clampedSlip)) * absLong * scrubFactor * dt;
    }

    // Integrate heading and convert local (vLong, vLeft) back into world (velX, velZ)
    st.headingYaw = wrapAngle(st.headingYaw + st.yawVel * dt);
    if (!airborne) {
      const newSin = Math.sin(st.headingYaw);
      const newCos = Math.cos(st.headingYaw);
      st.velX = vLong * newSin + vLeft * newCos;
      st.velZ = vLong * newCos - vLeft * newSin;
    }

    // Integrate world position (Open World uses swept <=0.55m CCD steps below so fast cars never tunnel)
    const prevPosX = st.position.x;
    const prevPosZ = st.position.z;
    if (this.track.mode !== 'openworld') {
      st.position.x += st.velX * dt;
      st.position.z += st.velZ * dt;
    }

    const totalGroundSpeed = Math.hypot(st.velX, st.velZ);
    st.distanceTraveled += totalGroundSpeed * dt;
    st.speedMs = vLong;
    st.lateralVelMs = vLeft;
    st.accelMs2 = (vLong - prevVLong) / dt;
    st.speedKmh = totalGroundSpeed * 3.6;
    st.mach = totalGroundSpeed / SPEED_OF_SOUND_MS;
    if (st.speedKmh > st.topSpeedKmh) st.topSpeedKmh = st.speedKmh;

    // True visual slip angle, continuous driftIntensity (0..1), tireHeat (0..1), and drift scoring
    st.driftAngle = damp(st.driftAngle, airborne ? 0 : clampedSlip, 12, dt);
    const absDrift = Math.abs(st.driftAngle);
    const lateralSlideMag = Math.abs(vLeft);
    st.isDrifting =
      !this.inReverseGear &&
      !airborne &&
      !isDeepWater &&
      totalGroundSpeed > 6.5 &&
      (absDrift > 0.13 || (handbrake && lateralSlideMag > 2.2) || (handbrake && totalGroundSpeed > 18));

    const wheelspinIntensity =
      !this.inReverseGear && !airborne && !st.inWater
        ? Math.max(
            handbrake && totalGroundSpeed > 6 ? 0.85 : 0,
            throttle > 0.82 && totalGroundSpeed > 1.5 && totalGroundSpeed < 22 ? 0.72 : 0,
            brake > 0.72 && totalGroundSpeed > 28 ? 0.55 : 0
          )
        : 0;
    st.tireHeat = stepTireHeat(st.tireHeat, this.inReverseGear ? 0 : absDrift, wheelspinIntensity, airborne, st.inWater, dt);

    const slipFactor = clamp((absDrift - 0.08) / 0.30, 0, 1);
    const speedFactor = clamp((totalGroundSpeed - 5.5) / 26, 0, 1);
    const handbrakeBoost = !this.inReverseGear && handbrake && totalGroundSpeed > 6 ? 0.68 : 0;
    const rawIntensity = st.isDrifting
      ? clamp(Math.max(slipFactor, handbrakeBoost) * (0.48 + speedFactor * 0.52), 0.28, 1.0)
      : 0;
    st.driftIntensity = this.inReverseGear ? 0 : damp(st.driftIntensity, rawIntensity, st.isDrifting ? 14 : 7.5, dt);

    if (st.isDrifting) {
      st.driftScore += absDrift * Math.min(st.speedKmh, 2500) * dt * 0.78;
    }

    // 4. Seamless Floating-Origin World Wrapping (zero float precision loss even at Mach 100!)
    if (this.track.mode === 'freeroam') {
      const wx = wrapTileCoord(st.position.x, ARENA_TILE_SIZE);
      const wz = wrapTileCoord(st.position.z, ARENA_TILE_SIZE);
      if (wx.delta !== 0) {
        st.position.x = wx.wrapped;
        this.pendingWorldWrapX += wx.delta;
      }
      if (wz.delta !== 0) {
        st.position.z = wz.wrapped;
        this.pendingWorldWrapZ += wz.delta;
      }
    } else if (this.track.mode === 'straight') {
      const len = this.track.totalLength;
      if (st.position.z >= len || st.position.z < 0) {
        const shift = Math.floor(st.position.z / len) * len;
        st.position.z -= shift;
        this.pendingWorldWrapZ -= shift;
      }
    }

    // 5. Track Projection, Swept CCD Rounded Building/Tree/Shoreline Collisions (Open World) & Barrier Deflection
    if (this.track.mode === 'openworld') {
      const moveX = st.velX * dt;
      const moveZ = st.velZ * dt;
      const moveDist = Math.hypot(moveX, moveZ);
      const ccdSteps = clamp(Math.ceil(moveDist / 0.55), 1, 24);
      const stepDt = dt / ccdSteps;
      st.position.x = prevPosX;
      st.position.z = prevPosZ;

      for (let sweep = 0; sweep < ccdSteps; sweep++) {
        st.position.x += st.velX * stepDt;
        st.position.z += st.velZ * stepDt;

        // Iterate up to 3 passes so dense forest clusters & corner wedges resolve cleanly without snagging
        for (let colPass = 0; colPass < 3; colPass++) {
          const owCol = resolveOpenWorldCollision(st.position.x, st.position.z, 1.04, st.position.y);
          if (!owCol.hit) break;
          st.position.x = owCol.x;
          st.position.z = owCol.z;
          // Lock ground contact briefly so horizontal push-out across curbs/embankments NEVER spikes vertical lift!
          this.impactGroundLockTimer = Math.max(this.impactGroundLockTimer, 0.24);
          const isAirHit = st.isAirborne && st.altitudeAgl > 0.35;
          // If airborne and clipping a trunk/obstacle, guarantee downward gravity continues immediately (never hover/hang!)
          st.velY = isAirHit ? Math.min(st.velY, -3.2) : Math.min(st.velY, 0);
          this.smoothSlopeVelY = Math.min(this.smoothSlopeVelY, 0);
          const vn = st.velX * owCol.nx + st.velZ * owCol.nz;
          if (vn < 0) {
            // Low-restitution solid deflection (~0.10 bounce) + strict sky-launch suppression on crashes!
            const bounce = 1.1;
            st.velX -= owCol.nx * vn * bounce;
            st.velZ -= owCol.nz * vn * bounce;
            const damp = isAirHit
              ? owCol.kind === 'tree'
                ? 0.78
                : 0.72
              : owCol.kind === 'tree'
                ? 0.56
                : 0.66;
            st.velX *= damp;
            st.velZ *= damp;
          }
          // If descending nearly straight down onto a tree trunk, give a clean outward slide nudge so car never balances on top!
          if (isAirHit && owCol.kind === 'tree' && Math.hypot(st.velX, st.velZ) < 2.6) {
            st.velX += owCol.nx * 2.4;
            st.velZ += owCol.nz * 2.4;
          }
          if (vn < 0 || isAirHit) {
            const cSin = Math.sin(st.headingYaw);
            const cCos = Math.cos(st.headingYaw);
            st.speedMs = st.velX * cSin + st.velZ * cCos;
            st.lateralVelMs = st.velX * cCos - st.velZ * cSin;
            st.speedKmh = Math.hypot(st.velX, st.velZ) * 3.6;
            st.yawVel = clamp(st.yawVel * 0.28, -10, 10);
            if (vn < 0) {
              st.scrapeIntensity = clamp(Math.abs(vn) / 24, 0.28, 1.0);
              if (st.hitCooldown <= 0 && Math.abs(vn) > 5.5) {
                const strength = clamp(Math.abs(vn) / 38, 0.25, 1.0);
                st.collisionFlash = Math.max(st.collisionFlash, 0.56 * strength + 0.2);
                st.cameraTrauma = Math.min(1, st.cameraTrauma + 0.48 * strength + 0.18);
                st.hitCooldown = 0.28;
                st.lastEvent = 'barrier';
              }
            }
          }
        }
      }
      const owSample = sampleOpenWorld(st.position.x, st.position.z);
      st.biome = owSample.biome;
      st.surfaceType = owSample.surface;
    }

    const proj = this.track.projectWorld(st.position.x, st.position.z, st.s);
    st.s = proj.s;
    st.lateral = proj.lateral;

    if (this.track.mode !== 'freeroam' && this.track.mode !== 'openworld') {
      const maxCarLateral = this.track.barrierHalfWidth - 0.95;
      if (Math.abs(st.lateral) > maxCarLateral) {
        const side = Math.sign(st.lateral);
        const clampedLat = side * maxCarLateral;
        const clampedFrame = this.track.sampleAt(st.s, clampedLat, true);
        st.position.x = clampedFrame.point.x;
        st.position.z = clampedFrame.point.z;
        st.lateral = clampedLat;

        const roadYaw = Math.atan2(clampedFrame.forward.x, clampedFrame.forward.z);
        const yawErr = wrapAngle(st.headingYaw - roadYaw);
        const impactStrength = clamp(Math.abs(Math.sin(yawErr)) * (st.speedKmh / 140), 0.12, 1.0);

        const dampedSpeed = vLong * (1 - clamp(0.16 + impactStrength * 0.24, 0.16, 0.42) * clamp(dt * 12, 0.2, 1));
        st.headingYaw = wrapAngle(roadYaw + yawErr * 0.38);
        st.yawVel *= 0.25;
        const rSin = Math.sin(st.headingYaw);
        const rCos = Math.cos(st.headingYaw);
        st.velX = dampedSpeed * rSin;
        st.velZ = dampedSpeed * rCos;
        st.speedMs = dampedSpeed;
        st.lateralVelMs = 0;
        st.scrapeIntensity = clamp(st.speedKmh / 150, 0.2, 1.0);

        if (st.hitCooldown <= 0 && st.speedKmh > 28) {
          st.collisionFlash = Math.max(st.collisionFlash, 0.55 * impactStrength + 0.2);
          st.cameraTrauma = Math.min(1, st.cameraTrauma + 0.45 * impactStrength + 0.18);
          st.hitCooldown = 0.25;
          st.lastEvent = 'barrier';
        }
      }
    }

    // 6. Traffic Overtakes & Collision Slowdown
    this.resolveTrafficInteractions();

    // 7. Lap Crossing Detection (Circuit & Straight modes only; Freeroam & Open World are endless open play)
    if (this.track.mode !== 'freeroam' && this.track.mode !== 'openworld') {
      this.updateLapProgress();
    }

    // 8. Powertrain (8-Speed DCT + Hypersonic Mach Telemetry)
    this.updatePowertrain(dt, throttle);

    // 9. Wheel Spin, Thermal Carbon-Ceramic Brake Glow, Active Rear Wing (DRS / Airbrake)
    st.wheelSpinRad = (st.wheelSpinRad + (clamp(st.speedMs, -40, 260) / WHEEL_RADIUS) * dt) % (Math.PI * 200);

    const brakingEffort = st.speedMs > 3 ? clamp(brake + (handbrake ? 0.55 : 0), 0, 1) : 0;
    const heatGen = brakingEffort * (0.45 + Math.min(st.speedKmh, 1200) / 145) * 1.95;
    const airflowCool = 0.16 + (Math.min(st.speedKmh, 1200) / 320) * 0.34;
    st.brakeTemp = clamp(st.brakeTemp + (heatGen - st.brakeTemp * airflowCool) * dt, 0, 1);
    st.brakeLightIntensity = brake > 0.08 || handbrake ? 1.0 : 0.28;

    let targetWingAngle = 4;
    let targetWingLift = 0.16;
    if (brakingEffort > 0.25 && (st.speedKmh > 120 || (brakingEffort > 0.55 && st.speedKmh > 55))) {
      targetWingAngle = 28; // Active aerodynamic airbrake tilt!
      targetWingLift = 1.0;
    } else if (st.speedKmh > 220 && Math.abs(steerIn) < 0.22 && !st.isDrifting) {
      targetWingAngle = -6; // Streamlined low-drag DRS / Hypersonic flat wing
      targetWingLift = 0.58;
    } else if (st.speedKmh > 110) {
      targetWingAngle = 14 + Math.abs(steerIn) * 8;
      targetWingLift = 0.72;
    }
    st.wingAngleDeg = damp(st.wingAngleDeg, targetWingAngle, 8.5, dt);
    st.wingLift = damp(st.wingLift, targetWingLift, 7.0, dt);

    // 10. Real Lateral G-force body roll + 4-corner road contact & spring-damper suspension
    const lateralG = clamp(totalLatAcc / 9.81, -2.6, 2.6);
    this.solveGroundContactAndSuspension(dt, longG, lateralG, false);
  }

  /**
   * Samples exact road surface under all 4 individual wheels, aligns the chassis plane
   * to slope & banking, keeps tires glued to asphalt, and simulates real 4-corner
   * spring-damper compression over bumps and weight transfer.
   */
  public solveGroundContactAndSuspension(
    dt: number,
    longitudinalG: number,
    lateralG: number,
    snapImmediate: boolean
  ): void {
    const st = this.state;

    const flatFwdX = Math.sin(st.headingYaw);
    const flatFwdZ = Math.cos(st.headingYaw);
    const flatLeftX = Math.cos(st.headingYaw);
    const flatLeftZ = -Math.sin(st.headingYaw);

    const contactPts: Vec3[] = [];
    for (let i = 0; i < 4; i++) {
      const w = WHEEL_OFFSETS[i];
      const wx = st.position.x + flatLeftX * w.x + flatFwdX * w.z;
      const wz = st.position.z + flatLeftZ * w.x + flatFwdZ * w.z;
      const wProj = this.track.projectWorld(wx, wz, st.s);
      contactPts.push(wProj.frame.point);
      st.wheelSurfaceY[i] = wProj.frame.point.y;
    }

    const frontMid: Vec3 = {
      x: 0.5 * (contactPts[0].x + contactPts[1].x),
      y: 0.5 * (contactPts[0].y + contactPts[1].y),
      z: 0.5 * (contactPts[0].z + contactPts[1].z),
    };
    const rearMid: Vec3 = {
      x: 0.5 * (contactPts[2].x + contactPts[3].x),
      y: 0.5 * (contactPts[2].y + contactPts[3].y),
      z: 0.5 * (contactPts[2].z + contactPts[3].z),
    };
    const leftMid: Vec3 = {
      x: 0.5 * (contactPts[0].x + contactPts[2].x),
      y: 0.5 * (contactPts[0].y + contactPts[2].y),
      z: 0.5 * (contactPts[0].z + contactPts[2].z),
    };
    const rightMid: Vec3 = {
      x: 0.5 * (contactPts[1].x + contactPts[3].x),
      y: 0.5 * (contactPts[1].y + contactPts[3].y),
      z: 0.5 * (contactPts[1].z + contactPts[3].z),
    };

    const rawFwd = normalize3({
      x: frontMid.x - rearMid.x,
      y: frontMid.y - rearMid.y,
      z: frontMid.z - rearMid.z,
    });
    const rawLeft = normalize3({
      x: leftMid.x - rightMid.x,
      y: leftMid.y - rightMid.y,
      z: leftMid.z - rightMid.z,
    });
    let surfaceUp = normalize3(cross3(rawFwd, rawLeft));
    if (surfaceUp.y < 0) {
      surfaceUp = { x: -surfaceUp.x, y: -surfaceUp.y, z: -surfaceUp.z };
    }
    // Enforce strictly upward surface normal so steep seam triangles can NEVER flip or catapult the car
    if (surfaceUp.y < 0.35) {
      surfaceUp = normalize3({ x: surfaceUp.x * 0.5, y: Math.max(0.55, surfaceUp.y), z: surfaceUp.z * 0.5 });
    }

    const flatHeading: Vec3 = { x: flatFwdX, y: 0, z: flatFwdZ };
    const dotH = dot3(flatHeading, surfaceUp);
    const orthoFwd = normalize3({
      x: flatHeading.x - surfaceUp.x * dotH,
      y: flatHeading.y - surfaceUp.y * dotH,
      z: flatHeading.z - surfaceUp.z * dotH,
    });
    const orthoLeft = normalize3(cross3(surfaceUp, orthoFwd));

    const avgGroundY =
      0.25 * (contactPts[0].y + contactPts[1].y + contactPts[2].y + contactPts[3].y);
    // Raised slightly (+0.045m) so chassis bottom never snags flat road seams
    const targetGroundY =
      this.track.mode === 'openworld'
        ? Math.max(avgGroundY, this.track.projectWorld(st.position.x, st.position.z, st.s).frame.point.y) + 0.045
        : avgGroundY;
    st.groundY = targetGroundY;

    const groundSpeed = Math.hypot(st.velX, st.velZ);
    const speedKmh = groundSpeed * 3.6;

    // Deep-water Archimedes buoyancy float & wave pitch/roll bobbing (>0.80m depth in Lagoon/River)
    if (this.track.mode === 'openworld' && st.waterDepth > 0.80 && !st.isAirborne) {
      const wInfo = getOpenWorldWaterInfo(st.position.x, st.position.z);
      const floatY = wInfo.waterY - 0.30 + Math.sin(this.waterWaveTime * 3.8) * 0.11;
      st.position.y = damp(st.position.y, Math.max(targetGroundY, floatY), 6.5, dt);
      st.velY = 0;
      st.altitudeAgl = Math.max(0, st.position.y - targetGroundY);
      const wavePitch = Math.sin(this.waterWaveTime * 3.1) * 0.085;
      const waveRoll = Math.cos(this.waterWaveTime * 2.6) * 0.075;
      st.up = normalize3({ x: waveRoll, y: 1, z: -wavePitch });
      const projDot = dot3(flatHeading, st.up);
      st.forward = normalize3({
        x: flatHeading.x - st.up.x * projDot,
        y: flatHeading.y - st.up.y * projDot,
        z: flatHeading.z - st.up.z * projDot,
      });
      st.left = normalize3(cross3(st.up, st.forward));
      this.prevGroundY = targetGroundY;
      this.prevGroundValid = true;
      return;
    }

    if (snapImmediate || !this.prevGroundValid) {
      st.up = surfaceUp;
      st.forward = orthoFwd;
      st.left = orthoLeft;
      st.position.y = targetGroundY;
      st.velY = 0;
      st.isAirborne = false;
      st.airTimeSec = 0;
      st.altitudeAgl = 0;
      this.prevGroundY = targetGroundY;
      this.prevGroundValid = true;
      this.smoothSlopeVelY = 0;
      this.launchedFromRamp = false;
      this.prevSlopePitch = Math.asin(clamp(orthoFwd.y, -0.95, 0.95));
    } else {
      const safeDt = Math.max(dt, 0.001);
      const crashLocked = this.impactGroundLockTimer > 0 && !st.isAirborne;
      if (crashLocked) {
        this.prevGroundY = targetGroundY;
        this.smoothSlopeVelY = Math.min(this.smoothSlopeVelY, 0);
        st.velY = Math.min(st.velY, 0);
      }
      const rawGroundDelta = targetGroundY - this.prevGroundY;
      const isRampZone = this.wasOnJumpRampTimer > 0;
      // Reject unphysical single-substep upward ledges (> 0.65m) and cap climb velocity physically by speed
      const maxPhysClimbVel = isRampZone
        ? Math.min(24, Math.max(15, groundSpeed * 0.56))
        : Math.min(22, Math.max(10, groundSpeed * 0.44));
      const safeGroundDelta = !st.isAirborne && rawGroundDelta > 0.65 ? 0 : rawGroundDelta;
      const slopeVelFromStep = crashLocked
        ? 0
        : clamp(safeGroundDelta / safeDt, -18, maxPhysClimbVel);
      const slopeVelFromPitch = crashLocked ? 0 : orthoFwd.y * Math.max(0, st.speedMs);

      // Measure slope pitch change across crests so mild road ripples (<7°) stay sucked onto asphalt!
      const currSlopePitch = Math.asin(clamp(orthoFwd.y, -0.95, 0.95));
      const crestAngleDropRad = Math.max(0, this.prevSlopePitch - currSlopePitch);
      this.prevSlopePitch = damp(this.prevSlopePitch, currSlopePitch, 14, dt);

      let candidateVelY = crashLocked ? Math.min(st.velY, 0) : st.velY;
      const onGroundContact = !st.isAirborne && st.position.y <= targetGroundY + 0.025;
      if (onGroundContact) {
        const climbVel = Math.max(slopeVelFromStep, slopeVelFromPitch);
        if (!crashLocked && climbVel > 0.2 && groundSpeed > 6.0) {
          const blend = clamp(dt * 24, 0.15, 0.65);
          this.smoothSlopeVelY = Math.max(
            this.smoothSlopeVelY * (1 - blend) + climbVel * blend,
            climbVel * 0.94
          );
          candidateVelY = Math.max(candidateVelY, this.smoothSlopeVelY);
        } else {
          this.smoothSlopeVelY = crashLocked
            ? 0
            : damp(this.smoothSlopeVelY, Math.min(0, slopeVelFromStep * 0.25), 5.0, dt);
          if (slopeVelFromStep >= -1.5 || crashLocked) {
            candidateVelY = damp(candidateVelY, Math.max(slopeVelFromStep, this.smoothSlopeVelY), 10, dt);
          } else {
            candidateVelY = Math.max(candidateVelY, this.smoothSlopeVelY);
          }
        }
      }

      // Weighted Forza gravity:
      // - Natural hill hops: 23 m/s² rising / 26 m/s² falling (planted, heavy, realistic 1m-2.5m supercar hops!)
      // - Danger-Sign Stunt Ramps: hero launch gravity (13.8 rising / 16.0 falling) for huge cinematic jumps!
      const useRampPhysics = isRampZone || this.launchedFromRamp;
      const gravityNow = useRampPhysics
        ? candidateVelY >= 0
          ? 13.8
          : 16.0
        : candidateVelY >= 0
          ? 23.0
          : 26.0;

      // Suspension droop & crest adhesion:
      // - Mild slopes (<7° / 0.122 rad or <150 km/h): speed-squared aero suction keeps car glued to asphalt!
      // - Steep natural high-speed crests (>155 km/h with real climb momentum): weighted Forza hill hop!
      const steepNaturalCrest =
        this.track.mode === 'openworld' &&
        !useRampPhysics &&
        speedKmh > 155 &&
        (candidateVelY > 2.2 || crestAngleDropRad > 0.122);

      const currentAgl = Math.max(0, st.position.y - targetGroundY);
      const aeroSuctionAccel =
        !useRampPhysics && !steepNaturalCrest && !st.isAirborne && currentAgl < 0.6 && groundSpeed > 18
          ? clamp(0.0022 * groundSpeed * groundSpeed, 0, 14.0)
          : 0;

      let nextVelY = clamp(
        candidateVelY - (gravityNow + aeroSuctionAccel) * dt,
        -34,
        useRampPhysics ? 24 : 18
      );
      // Anti-sky-hang failsafe
      if (st.isAirborne && st.airTimeSec > 0.35 && groundSpeed < 2.2 && nextVelY > -5.5) {
        nextVelY = clamp(nextVelY - 14.0 * dt, -34, -2.5);
      }
      if (st.isAirborne && st.airTimeSec > 7.5) {
        nextVelY = Math.min(nextVelY, -18.0);
      }
      const predictedY = st.position.y + nextVelY * dt;
      const clearance = predictedY - targetGroundY;

      const canLiftOff =
        st.isAirborne ||
        (!crashLocked &&
          clearance > 0.0015 &&
          (useRampPhysics
            ? groundSpeed > 12 && (candidateVelY > 1.4 || targetGroundY < st.position.y - 0.15)
            : steepNaturalCrest && (candidateVelY > 2.2 || targetGroundY < st.position.y - 0.18)));

      if (canLiftOff && clearance > 0) {
        st.velY = nextVelY;
        st.position.y = predictedY;
        st.altitudeAgl = clearance;

        const airborneDroopThreshold = useRampPhysics ? 0.14 : 0.16;
        if (!st.isAirborne && clearance > airborneDroopThreshold) {
          st.isAirborne = true;
          st.airTimeSec = 0;
          this.launchedFromRamp = isRampZone;
          this.jumpOriginX = st.position.x;
          this.jumpOriginZ = st.position.z;
          // Preserve full heroic launch impulse on Danger-Sign ramps; damp excess crest hop velocity to realistic 4.5-6.5 m/s above slope!
          if (isRampZone) {
            st.velY = clamp(Math.max(st.velY, candidateVelY * 0.96), 8.0, 22.0);
          } else {
            const excessLaunch = clamp((candidateVelY - Math.max(0, slopeVelFromStep)) * 0.45, 4.5, 6.5);
            st.velY = clamp(Math.max(0, slopeVelFromStep) + excessLaunch, 4.5, 12.5);
          }
        }

        if (st.isAirborne) {
          st.airTimeSec += dt;
          const flightPitch = clamp(Math.atan2(st.velY, Math.max(14, groundSpeed)) * 0.88, -0.34, 0.38);
          const targetAirFwd = normalize3({
            x: flatFwdX * Math.cos(flightPitch),
            y: Math.sin(flightPitch),
            z: flatFwdZ * Math.cos(flightPitch),
          });
          const targetAirLeft = normalize3({ x: flatLeftX, y: 0, z: flatLeftZ });
          const targetAirUp = normalize3(cross3(targetAirFwd, targetAirLeft));

          st.up = normalize3({
            x: damp(st.up.x, targetAirUp.x, 3.2, dt),
            y: damp(st.up.y, targetAirUp.y, 3.2, dt),
            z: damp(st.up.z, targetAirUp.z, 3.2, dt),
          });
          const projDot = dot3(flatHeading, st.up);
          st.forward = normalize3({
            x: flatHeading.x - st.up.x * projDot,
            y: flatHeading.y - st.up.y * projDot,
            z: flatHeading.z - st.up.z * projDot,
          });
          st.left = normalize3(cross3(st.up, st.forward));
        } else {
          // Virtual suspension droop smoothly hugging mild road contour
          st.up = normalize3({
            x: damp(st.up.x, surfaceUp.x, 12, dt),
            y: damp(st.up.y, surfaceUp.y, 12, dt),
            z: damp(st.up.z, surfaceUp.z, 12, dt),
          });
          const projDot = dot3(flatHeading, st.up);
          st.forward = normalize3({
            x: flatHeading.x - st.up.x * projDot,
            y: flatHeading.y - st.up.y * projDot,
            z: flatHeading.z - st.up.z * projDot,
          });
          st.left = normalize3(cross3(st.up, st.forward));
        }
      } else {
        // Grounded or Touchdown from jump (restitution = 0.0 -> heavy planted coilover absorption, zero rubber bounce!)
        if (st.isAirborne) {
          const impactSpeed = Math.max(0, -nextVelY);
          const jumpDist = Math.hypot(st.position.x - this.jumpOriginX, st.position.z - this.jumpOriginZ);
          if (st.airTimeSec >= 0.16 && impactSpeed > 1.4) {
            st.lastAirTimeSec = st.airTimeSec;
            st.lastJumpDistanceM = jumpDist;
            st.lastLandingImpact = clamp(impactSpeed / 12.0, 0.20, 1.0);
            st.cameraTrauma = Math.min(1, st.cameraTrauma + clamp(impactSpeed * 0.055, 0.12, 0.65));
            st.lastEvent = 'landing';
            const landingImpulse = clamp(impactSpeed * 0.18, 0.1, 0.95);
            for (let i = 0; i < 4; i++) {
              st.suspensionVel[i] = clamp(st.suspensionVel[i] + landingImpulse, -1.2, 1.2);
            }
          }
          st.isAirborne = false;
          st.airTimeSec = 0;
          st.altitudeAgl = 0;
          st.velY = 0; // Zero vertical bounce restitution!
          this.smoothSlopeVelY = 0;
          this.launchedFromRamp = false;
        } else {
          st.altitudeAgl = 0;
          st.velY = clamp(Math.max(slopeVelFromStep, this.smoothSlopeVelY), -18, useRampPhysics ? 24 : 18);
        }
        st.position.y = targetGroundY;
        const followRate = this.track.mode === 'openworld' ? 16 : 24;
        st.up = normalize3({
          x: damp(st.up.x, surfaceUp.x, followRate, dt),
          y: damp(st.up.y, surfaceUp.y, followRate, dt),
          z: damp(st.up.z, surfaceUp.z, followRate, dt),
        });
        const projDot = dot3(flatHeading, st.up);
        st.forward = normalize3({
          x: flatHeading.x - st.up.x * projDot,
          y: flatHeading.y - st.up.y * projDot,
          z: flatHeading.z - st.up.z * projDot,
        });
        st.left = normalize3(cross3(st.up, st.forward));
      }
      this.prevGroundY = targetGroundY;
    }

    const springK = 68.0;
    const damperC = 11.4;
    const staticSag = 0.032;
    const speedActivity = clamp(Math.abs(st.speedMs) / 22.0, 0, 1.0);
    const roughAmp =
      st.surfaceType === 'asphalt'
        ? 0.0075
        : st.surfaceType === 'sand'
          ? 0.036
          : 0.028;

    let compSum = 0;
    for (let i = 0; i < 4; i++) {
      if (st.isAirborne) {
        // Real unloaded wheel suspension droop while flying through the air!
        st.suspensionCompression[i] = damp(st.suspensionCompression[i], 0, 11, dt);
        st.suspensionVel[i] = damp(st.suspensionVel[i], 0, 9.5, dt);
        st.wheelOffsetY[i] = damp(st.wheelOffsetY[i], -0.115, 11, dt);
        compSum += st.suspensionCompression[i];
        continue;
      }

      const w = WHEEL_OFFSETS[i];
      const planeY = avgGroundY + st.left.y * w.x + st.forward.y * w.z;
      // Subtle deterministic per-wheel asphalt seams & off-road terrain ripples for tactile suspension life
      const wx = contactPts[i].x;
      const wz = contactPts[i].z;
      const surfaceRipple =
        (Math.sin(wx * 0.62 + wz * 0.48) * 0.55 + Math.cos(wx * 1.45 - wz * 1.18) * 0.45) *
        roughAmp *
        speedActivity;
      const bumpDelta = contactPts[i].y - planeY + surfaceRipple;

      // Low Center of Mass (effective CoM offset -0.40m) + speed-scaled active wing downforce
      // stabilizes curb hits and high-G cornering without tipping or launching the chassis!
      const comRollFactor = 0.68; // -0.40m lowered CoM cuts roll moment arm cleanly
      const aeroSquat = clamp(computeWingAeroDownforce(st.speedKmh, st.wingAngleDeg) / 95000, 0, 0.022);
      const pitchTransfer = w.isFront ? -longitudinalG * 0.024 : longitudinalG * 0.024;
      const rollTransfer = (w.x > 0 ? -lateralG : lateralG) * 0.022 * comRollFactor;
      const targetComp = clamp(
        staticSag + aeroSquat + bumpDelta * 1.12 + pitchTransfer + rollTransfer,
        0,
        0.114
      );

      if (snapImmediate) {
        st.suspensionCompression[i] = targetComp;
        st.suspensionVel[i] = 0;
      } else {
        const error = targetComp - st.suspensionCompression[i];
        const force = error * springK - st.suspensionVel[i] * damperC;
        st.suspensionVel[i] += force * dt;
        st.suspensionCompression[i] = clamp(
          st.suspensionCompression[i] + st.suspensionVel[i] * dt,
          0,
          0.12
        );
      }

      st.wheelOffsetY[i] = clamp(bumpDelta * 1.15, -0.115, 0.115);
      compSum += st.suspensionCompression[i];
    }

    const avgComp = compSum * 0.25;
    const frontComp = 0.5 * (st.suspensionCompression[0] + st.suspensionCompression[1]);
    const rearComp = 0.5 * (st.suspensionCompression[2] + st.suspensionCompression[3]);
    const leftComp = 0.5 * (st.suspensionCompression[0] + st.suspensionCompression[2]);
    const rightComp = 0.5 * (st.suspensionCompression[1] + st.suspensionCompression[3]);

    st.bodyHeave = clamp(-(avgComp - staticSag) * 1.22, -0.125, 0.085);
    st.bodyPitch = clamp((frontComp - rearComp) * 0.54, -0.082, 0.082);
    st.bodyRoll = clamp((rightComp - leftComp) * 0.56, -0.075, 0.075);
  }

  private updatePowertrain(dt: number, throttle: number): void {
    const st = this.state;
    if (this.inReverseGear) {
      st.gear = -1;
      st.gearLabel = 'R';
      const targetRpm = 1750 + (Math.abs(st.speedMs) / Math.abs(MAX_REVERSE_SPEED_MS)) * 3800;
      st.rpm = damp(st.rpm, targetRpm, 10, dt);
      return;
    }

    if (st.mach >= 1.0) {
      st.gear = 9;
      st.gearLabel = `M${Math.min(100, Math.max(1, Math.round(st.mach)))}`;
      const machPulse = 7800 + Math.sin(st.mach * 1.4) * 450 + throttle * 400;
      st.rpm = damp(st.rpm, clamp(machPulse, 7200, 8700), 12, dt);
      return;
    }

    let gear = 1;
    for (let g = 1; g <= 8; g++) {
      if (st.speedMs > GEAR_MAX_SPEEDS[g] * 0.95 && g < 8) {
        gear = g + 1;
      }
    }
    // Powerband Gear Lock during drifts: prevent automatic upshift from bogging down mid-slide!
    if (st.isDrifting && Math.abs(st.driftAngle) > 0.18 && st.gear >= 2 && st.gear <= 6 && gear > st.gear) {
      gear = st.gear;
    }
    st.gear = gear;
    st.gearLabel = String(gear);

    const low = GEAR_MAX_SPEEDS[gear - 1] * 0.72;
    const high = GEAR_MAX_SPEEDS[gear];
    const ratio = clamp((st.speedMs - low) / Math.max(high - low, 8), 0, 1);
    const idleRpm = 1350 + throttle * 900;
    const driftPowerbandBoost = st.isDrifting ? 950 + throttle * 650 : 0;
    const targetRpm = clamp(
      idleRpm + ratio * (8500 - idleRpm) + driftPowerbandBoost,
      1250,
      8750
    );
    st.rpm = damp(st.rpm, targetRpm, 14, dt);
  }

  private updateTraffic(dt: number, activeDriving: boolean): void {
    if (this.track.mode === 'openworld') {
      for (const car of this.traffic) {
        const dir = car.dir ?? 1;
        if (car.axis === 'ring') {
          const rad = car.ringRadius ?? RING_ROAD_RADIUS;
          const ang = (car.ringAngle ?? 0) + (dir * car.speedMs * dt) / rad;
          car.ringAngle = ang;
          car.x = Math.cos(ang) * rad;
          car.z = Math.sin(ang) * rad;
          const ow = sampleOpenWorld(car.x, car.z);
          car.y = ow.y;
          const tx = -Math.sin(ang) * dir;
          const tz = Math.cos(ang) * dir;
          const dotN = tx * ow.normal.x + tz * ow.normal.z;
          const fwd = normalize3({
            x: tx - ow.normal.x * dotN,
            y: -ow.normal.y * dotN,
            z: tz - ow.normal.z * dotN,
          });
          const right = normalize3(cross3(fwd, ow.normal));
          car.frame.point.x = car.x;
          car.frame.point.y = car.y;
          car.frame.point.z = car.z;
          car.frame.forward = fwd;
          car.frame.right = right;
          car.frame.up = ow.normal;
        } else if (car.axis === 'x') {
          car.x = wrapTileCoord(car.x + dir * car.speedMs * dt, 310).wrapped;
          car.y = getOpenWorldDriveHeight(car.x, car.z);
          car.frame.point.x = car.x;
          car.frame.point.y = car.y;
        } else {
          car.z = wrapTileCoord(car.z + dir * car.speedMs * dt, 310).wrapped;
          car.y = getOpenWorldDriveHeight(car.x, car.z);
          car.frame.point.z = car.z;
          car.frame.point.y = car.y;
        }
      }
      return;
    }

    if (this.track.mode === 'freeroam') {
      for (const car of this.traffic) {
        const dir = car.dir ?? 1;
        if (car.axis === 'x') {
          car.x = wrapTileCoord(car.x + dir * car.speedMs * dt, ARENA_TILE_SIZE).wrapped;
          car.frame.point.x = car.x;
        } else {
          car.z = wrapTileCoord(car.z + dir * car.speedMs * dt, ARENA_TILE_SIZE).wrapped;
          car.frame.point.z = car.z;
        }
        car.s = this.track.wrapS(car.z + ARENA_TILE_SIZE * 0.5);
        car.lateral = -car.x;
      }
      return;
    }

    const len = this.track.totalLength;
    for (const car of this.traffic) {
      car.s = this.track.wrapS(car.s + car.speedMs * dt);
      const frame = this.track.sampleAt(car.s, car.lateral, false);
      car.frame = frame;
      car.x = frame.point.x;
      car.y = frame.point.y;
      car.z = frame.point.z;

      if (!activeDriving) continue;

      let deltaS = this.state.s - car.s;
      if (deltaS > len * 0.5) deltaS -= len;
      if (deltaS < -len * 0.5) deltaS += len;

      if (deltaS < -24) {
        car.passedByPlayer = false;
      } else if (!car.passedByPlayer && deltaS > 4.5 && deltaS < 36 && this.state.speedKmh > 70) {
        car.passedByPlayer = true;
        this.state.overtakes += 1;
        this.state.lastEvent = 'overtake';
      }
    }
  }

  private resolveTrafficInteractions(): void {
    const st = this.state;
    if (this.traffic.length === 0) return;

    // True 2D Oriented Bounding Box (OBB) collision for Open World & Freeroam:
    // NEVER bypassed by hitCooldown — solid trucks & cars ALWAYS separate & deflect!
    if (this.track.mode === 'freeroam' || this.track.mode === 'openworld') {
      const playerR = 1.12;
      for (const car of this.traffic) {
        // Ignore only if flying clearly over the truck roof during a big Danger-Sign jump!
        const isHeavyTruck = car.vehicleClass === 'semi' || car.vehicleClass === 'boxtruck';
        const truckRoofY = isHeavyTruck ? 4.2 : 1.75;
        if (st.position.y > car.y + truckRoofY) continue;

        const dx = st.position.x - car.x;
        const dz = st.position.z - car.z;
        const maxBroadR = car.halfLength + car.halfWidth + playerR + 1.5;
        if (dx * dx + dz * dz > maxBroadR * maxBroadR) continue;

        // Truck/car local orthonormal axes from its live road frame forward vector
        const rawFx = car.frame.forward.x;
        const rawFz = car.frame.forward.z;
        const fLen = Math.hypot(rawFx, rawFz);
        const fx = fLen > 1e-4 ? rawFx / fLen : 0;
        const fz = fLen > 1e-4 ? rawFz / fLen : 1;
        const rx = fz;
        const rz = -fx;

        const localF = dx * fx + dz * fz;
        const localR = dx * rx + dz * rz;

        const clampedF = clamp(localF, -car.halfLength, car.halfLength);
        const clampedR = clamp(localR, -car.halfWidth, car.halfWidth);

        const df = localF - clampedF;
        const dr = localR - clampedR;
        const distSq = df * df + dr * dr;

        if (distSq < playerR * playerR) {
          let localNx = 0;
          let localNz = 0;
          let pen = 0;
          if (distSq > 1e-6) {
            const dist = Math.sqrt(distSq);
            localNz = df / dist; // along forward
            localNx = dr / dist; // along right
            pen = playerR - dist;
          } else {
            // Center penetrated inside OBB: push out along minimum penetration face
            const penF = car.halfLength - Math.abs(localF) + playerR;
            const penR = car.halfWidth - Math.abs(localR) + playerR;
            if (penR <= penF) {
              localNx = localR >= 0 ? 1 : -1;
              localNz = 0;
              pen = penR;
            } else {
              localNx = 0;
              localNz = localF >= 0 ? 1 : -1;
              pen = penF;
            }
          }

          // Convert push-out normal back to world XZ
          const nx = localNz * fx + localNx * rx;
          const nz = localNz * fz + localNx * rz;
          st.position.x += nx * (pen + 0.06);
          st.position.z += nz * (pen + 0.06);
          this.impactGroundLockTimer = Math.max(this.impactGroundLockTimer, 0.24);
          st.velY = Math.min(st.velY, 0);
          this.smoothSlopeVelY = Math.min(this.smoothSlopeVelY, 0);

          // Heavy solid momentum transfer relative to moving truck/car velocity
          const carVx = fx * car.speedMs;
          const carVz = fz * car.speedMs;
          const relVn = (st.velX - carVx) * nx + (st.velZ - carVz) * nz;
          if (relVn < 0) {
            // Low-restitution solid momentum transfer (~0.10 bounce) + sky-launch suppression on truck/car crashes
            const restitution = 1.1;
            st.velX -= nx * relVn * restitution;
            st.velZ -= nz * relVn * restitution;
            st.velX = carVx + (st.velX - carVx) * (isHeavyTruck ? 0.56 : 0.66);
            st.velZ = carVz + (st.velZ - carVz) * (isHeavyTruck ? 0.56 : 0.66);
            const cSin = Math.sin(st.headingYaw);
            const cCos = Math.cos(st.headingYaw);
            st.speedMs = st.velX * cSin + st.velZ * cCos;
            st.lateralVelMs = st.velX * cCos - st.velZ * cSin;
            st.speedKmh = Math.hypot(st.velX, st.velZ) * 3.6;
            st.yawVel = clamp(st.yawVel * 0.25, -10, 10);
            st.driftAngle *= 0.25;
            st.scrapeIntensity = clamp(Math.abs(relVn) / 22, 0.35, 1.0);
          }

          if (st.hitCooldown <= 0) {
            st.collisionFlash = 0.85;
            st.cameraTrauma = Math.min(1, 0.55 + Math.min(Math.abs(relVn), 60) * 0.008);
            st.hitCooldown = 0.45;
            st.lastEvent = 'traffic';
          }
        }
      }
      return;
    }

    const len = this.track.totalLength;
    for (const car of this.traffic) {
      let ds = st.s - car.s;
      if (ds > len * 0.5) ds -= len;
      if (ds < -len * 0.5) ds += len;

      const dLat = st.lateral - car.lateral;
      const hitHalfLen = car.halfLength + 2.05;
      const hitHalfWid = car.halfWidth + 0.94;
      if (Math.abs(ds) < hitHalfLen && Math.abs(dLat) < hitHalfWid) {
        const relSpeed = Math.abs(st.speedMs - car.speedMs);
        const newSpeed = Math.max(car.speedMs * 0.65, st.speedMs * 0.52);
        const sinY = Math.sin(st.headingYaw);
        const cosY = Math.cos(st.headingYaw);
        st.velX = newSpeed * sinY;
        st.velZ = newSpeed * cosY;
        st.speedMs = newSpeed;
        st.lateralVelMs = 0;

        const pushSide = dLat >= 0 ? 1 : -1;
        const nudgedLat = clamp(
          st.lateral + pushSide * (car.halfWidth + 0.55),
          -(this.track.barrierHalfWidth - 1.0),
          this.track.barrierHalfWidth - 1.0
        );
        const f = this.track.sampleAt(st.s, nudgedLat, true);
        st.position.x = f.point.x;
        st.position.z = f.point.z;
        st.lateral = nudgedLat;
        st.driftAngle *= 0.25;

        if (st.hitCooldown <= 0) {
          st.collisionFlash = 0.85;
          st.cameraTrauma = Math.min(1, 0.55 + Math.min(relSpeed, 100) * 0.008);
          st.hitCooldown = 0.55;
          st.lastEvent = 'traffic';
        }
        break;
      }
    }
  }

  private updateLapProgress(): void {
    const st = this.state;
    const len = this.track.totalLength;
    const prev = this.prevTrackS;
    const curr = st.s;

    if (prev > len * 0.75 && curr < len * 0.25 && st.distanceTraveled > len * 0.5) {
      if (st.bestLapSec === null || st.lapTimeSec < st.bestLapSec) {
        st.bestLapSec = st.lapTimeSec;
      }
      if (st.lap >= st.totalLaps) {
        st.finished = true;
        st.lastEvent = 'finish';
      } else {
        st.lap += 1;
        st.lapTimeSec = 0;
        st.lastEvent = 'lap';
      }
    }
    this.prevTrackS = curr;
  }
}
