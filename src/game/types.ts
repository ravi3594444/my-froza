export type GamePhase = 'title' | 'inspect' | 'playing' | 'paused' | 'gameover';

export type TrackMode = 'circuit' | 'straight' | 'freeroam' | 'openworld';

export type OpenWorldBiome = 'city' | 'jungle' | 'lagoon' | 'highlands' | 'coast';

export type SurfaceType = 'asphalt' | 'jungle' | 'dirt' | 'sand';

export type TimeOfDay = 'morning' | 'noon' | 'sunset' | 'night';

export type TrafficMode = 'traffic' | 'rivals' | 'solo';

export type PlayMode = 'story' | 'freedrive';

export type TrafficVehicleClass = 'mclaren' | 'semi' | 'boxtruck' | 'suv' | 'sedan';

export type DriveCameraMode = 'chase' | 'cockpit' | 'hood';

export type GraphicsQuality = 'ultra' | 'high' | 'auto';

export type ControlPresetId = 'smooth' | 'balanced' | 'sharp';

export interface VehicleControlSettings {
  steeringSensitivity: number; // 0.35..1.35
  steeringSmoothness: number; // 0.25..1.0
  throttleResponse: number; // 0.45..1.25
  brakeResponse: number; // 0.45..1.25
  stabilityAssist: number; // 0.0..1.0
}

export const CONTROL_PRESETS: Record<ControlPresetId, VehicleControlSettings> = {
  smooth: {
    steeringSensitivity: 0.55,
    steeringSmoothness: 0.85,
    throttleResponse: 0.65,
    brakeResponse: 0.65,
    stabilityAssist: 0.9,
  },
  balanced: {
    steeringSensitivity: 0.72,
    steeringSmoothness: 0.68,
    throttleResponse: 0.78,
    brakeResponse: 0.74,
    stabilityAssist: 0.75,
  },
  sharp: {
    steeringSensitivity: 1.05,
    steeringSmoothness: 0.35,
    throttleResponse: 1.05,
    brakeResponse: 1.0,
    stabilityAssist: 0.35,
  },
};

export const DEFAULT_CONTROL_SETTINGS: VehicleControlSettings = {
  ...CONTROL_PRESETS.balanced,
};

export type InspectFocus = 'overview' | 'carbon' | 'wing' | 'doors' | 'brakes';

export type PaintFinish =
  | 'red'
  | 'volcano'
  | 'white'
  | 'cobalt'
  | 'emerald'
  | 'amethyst'
  | 'carbon';

export interface InspectState {
  focus: InspectFocus;
  doorsOpen: boolean;
  wingDeployed: boolean;
  brakeGlowTest: boolean;
  paintFinish: PaintFinish;
}

export interface TrafficDot {
  x: number;
  z: number;
  lane: number;
  vehicleClass?: TrafficVehicleClass;
}

export interface StoryMissionHud {
  chapterIndex: number;
  chapterCount: number;
  chapterCode: string;
  title: string;
  location: string;
  objectiveText: string;
  progressRatio: number; // 0..1
  progressLabel: string;
  completed: boolean;
  radioSpeaker: string | null;
  radioLine: string | null;
  completedChapters: number[];
}

export interface HudSnapshot {
  phase: GamePhase;
  playMode: PlayMode;
  trackMode: TrackMode;
  timeOfDay: TimeOfDay;
  trafficMode: TrafficMode;
  cameraMode: DriveCameraMode;
  graphicsQuality: GraphicsQuality;
  controlSettings: VehicleControlSettings;
  speedKmh: number;
  mach: number;
  rpm: number;
  gear: string;
  throttle: number;
  brake: number;
  boostActive: boolean;
  isDrifting: boolean;
  driftAngleDeg: number;
  driftScore: number;
  brakeTemp: number;
  wingAngleDeg: number;
  suspensionCompression: [number, number, number, number];
  lap: number;
  totalLaps: number;
  lapTimeSec: number;
  totalTimeSec: number;
  bestLapSec: number | null;
  topSpeedKmh: number;
  distanceKm: number;
  overtakes: number;
  collisionFlash: number;
  playerX: number;
  playerZ: number;
  playerHeading: number;
  trafficDots: TrafficDot[];
  trafficEnabled: boolean;
  audioEnabled: boolean;
  modelLoaded: boolean;
  loadProgress: number;
  paintFinish: PaintFinish;
  calloutText: string | null;
  calloutTone: 'cyan' | 'amber' | 'violet' | 'emerald';
  biome: OpenWorldBiome;
  surfaceType: SurfaceType;
  altitudeM: number;
  isAirborne: boolean;
  airTimeSec: number;
  altitudeAglM: number;
  headlightsOn: boolean;
  waterRescueFade: number;
  skillChain: {
    active: boolean;
    points: number;
    multiplier: number;
    bankedTotal: number;
    idleRatio: number;
    recentLabel: string | null;
    status: 'idle' | 'building' | 'banked' | 'broken';
    statusPoints: number;
  };
  stuntBanner: {
    kind: 'speed_trap' | 'danger_sign';
    title: string;
    valueLabel: string;
    stars: number;
    isPersonalBest: boolean;
  } | null;
  duel: {
    promptAvailable: boolean;
    active: boolean;
    targetName: string | null;
    targetX: number;
    targetZ: number;
    distanceM: number;
    timeLeftSec: number;
    result: 'won' | 'lost' | null;
  };
  story: StoryMissionHud;
}

export interface RaceSummary {
  totalTimeSec: number;
  bestLapSec: number;
  topSpeedKmh: number;
  overtakes: number;
  driftScore: number;
  chapterCompleted?: boolean;
  chapterTitle?: string;
  chapterIndex?: number;
  hasNextChapter?: boolean;
}

export interface ControlInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (right) .. +1 (left)
  handbrake: boolean;
  boost?: boolean;
}
