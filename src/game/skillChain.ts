import { OPEN_WORLD_LANDMARKS, OPEN_WORLD_SPEED_TRAPS, OpenWorldSpeedTrap } from './openWorldMap';

export interface SkillChainSnapshot {
  active: boolean;
  points: number;
  multiplier: number;
  bankedTotal: number;
  idleRatio: number; // 1 = full time remaining, 0 = about to bank
  recentLabel: string | null;
  status: 'idle' | 'building' | 'banked' | 'broken';
  statusPoints: number;
}

export interface StuntBanner {
  kind: 'speed_trap' | 'danger_sign';
  title: string;
  valueLabel: string;
  stars: number; // 0..3
  isPersonalBest: boolean;
  timerSec: number;
}

export interface RivalDuelHud {
  promptAvailable: boolean;
  active: boolean;
  targetName: string | null;
  targetX: number;
  targetZ: number;
  distanceM: number;
  timeLeftSec: number;
  result: 'won' | 'lost' | null;
  resultTimerSec: number;
}

export interface StuntRecords {
  speedTraps: Record<string, { bestKmh: number; stars: number }>;
  dangerSigns: Record<string, { bestDistM: number; stars: number }>;
  bestSkillChain: number;
  duelsWon: number;
}

const STORAGE_KEY = 'neon_coastline_horizon_records_v1';

export function loadStuntRecords(): StuntRecords {
  const empty: StuntRecords = {
    speedTraps: {},
    dangerSigns: {},
    bestSkillChain: 0,
    duelsWon: 0,
  };
  if (typeof window === 'undefined' || !window.localStorage) return empty;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<StuntRecords>;
    return {
      speedTraps: parsed.speedTraps && typeof parsed.speedTraps === 'object' ? parsed.speedTraps : {},
      dangerSigns: parsed.dangerSigns && typeof parsed.dangerSigns === 'object' ? parsed.dangerSigns : {},
      bestSkillChain: typeof parsed.bestSkillChain === 'number' ? parsed.bestSkillChain : 0,
      duelsWon: typeof parsed.duelsWon === 'number' ? parsed.duelsWon : 0,
    };
  } catch {
    return empty;
  }
}

export function saveStuntRecords(records: StuntRecords): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  } catch {
    // Ignore storage quota errors
  }
}

export function computeSpeedTrapStars(speedKmh: number, trap: OpenWorldSpeedTrap): number {
  if (speedKmh >= trap.starSpeedsKmh[2]) return 3;
  if (speedKmh >= trap.starSpeedsKmh[1]) return 2;
  if (speedKmh >= trap.starSpeedsKmh[0]) return 1;
  return 0;
}

export function computeDangerSignStars(distanceM: number): number {
  if (distanceM >= 95) return 3;
  if (distanceM >= 60) return 2;
  if (distanceM >= 32) return 1;
  return 0;
}

export function pickRivalDuelTarget(carX: number, carZ: number): {
  name: string;
  x: number;
  z: number;
} {
  let best = OPEN_WORLD_LANDMARKS[0];
  let bestScore = -Infinity;
  for (const lm of OPEN_WORLD_LANDMARKS) {
    const dist = Math.hypot(lm.x - carX, lm.z - carZ);
    // Prefer exciting 280m..640m sprints across biomes
    const idealDelta = Math.abs(dist - 440);
    const score = dist < 170 ? -1000 + dist : 1000 - idealDelta;
    if (score > bestScore) {
      bestScore = score;
      best = lm;
    }
  }
  return { name: best.name, x: best.x, z: best.z };
}

export class HorizonSkillChainManager {
  public points = 0;
  public multiplier = 1;
  public bankedTotal = 0;
  public idleTimer = 0;
  public recentLabel: string | null = null;
  public status: 'idle' | 'building' | 'banked' | 'broken' = 'idle';
  public statusPoints = 0;
  public statusTimer = 0;

  public banner: StuntBanner | null = null;
  public records: StuntRecords;

  private readonly bankTimeoutSec = 3.0;
  private skillTicksForMult = 0;
  private ultimateSpeedAccum = 0;
  private driftAccum = 0;
  private lastAirLandAge = 99;
  private trapCooldowns = new Map<string, number>();

  // Rival Street Duel state
  public duel: RivalDuelHud = {
    promptAvailable: false,
    active: false,
    targetName: null,
    targetX: 0,
    targetZ: 0,
    distanceM: 0,
    timeLeftSec: 0,
    result: null,
    resultTimerSec: 0,
  };

  constructor(initialRecords?: StuntRecords) {
    this.records = initialRecords ?? loadStuntRecords();
  }

  public resetSession(): void {
    this.points = 0;
    this.multiplier = 1;
    this.idleTimer = 0;
    this.recentLabel = null;
    this.status = 'idle';
    this.statusPoints = 0;
    this.statusTimer = 0;
    this.skillTicksForMult = 0;
    this.ultimateSpeedAccum = 0;
    this.driftAccum = 0;
    this.lastAirLandAge = 99;
    this.banner = null;
    this.trapCooldowns.clear();
    this.duel.active = false;
    this.duel.result = null;
    this.duel.resultTimerSec = 0;
    this.duel.promptAvailable = false;
  }

  public addSkillEvent(label: string, pts: number, multStep = 0.45): void {
    if (pts <= 0) return;
    this.points += Math.round(pts);
    this.idleTimer = 0;
    this.recentLabel = label;
    this.status = 'building';
    this.statusTimer = 0;
    this.skillTicksForMult += multStep;
    while (this.skillTicksForMult >= 1.0 && this.multiplier < 10) {
      this.skillTicksForMult -= 1.0;
      this.multiplier = Math.min(10, this.multiplier + 1);
    }
  }

  public shatterOnCrash(): void {
    if (this.points <= 0) return;
    this.status = 'broken';
    this.statusPoints = this.points * this.multiplier;
    this.statusTimer = 2.0;
    this.recentLabel = 'SKILL CHAIN BROKEN';
    this.points = 0;
    this.multiplier = 1;
    this.idleTimer = 0;
    this.skillTicksForMult = 0;
  }

  public recordNearMiss(speedKmh: number): void {
    if (speedKmh < 140) return;
    const isUltimate = speedKmh >= 220;
    this.addSkillEvent(isUltimate ? 'ULTIMATE NEAR MISS' : 'NEAR MISS', isUltimate ? 750 : 450, 0.55);
  }

  public recordAirLanding(airTimeSec: number, jumpDistM: number, dangerSignId?: string): void {
    if (airTimeSec < 0.55) return;
    const isKangaroo = this.lastAirLandAge < 4.5;
    this.lastAirLandAge = 0;
    const pts = Math.round(280 + airTimeSec * 360 + jumpDistM * 5);
    this.addSkillEvent(isKangaroo ? 'KANGAROO' : airTimeSec > 1.3 ? 'ULTIMATE AIR' : 'GREAT AIR', pts, 0.75);

    if (dangerSignId && jumpDistM >= 25) {
      const stars = computeDangerSignStars(jumpDistM);
      const prev = this.records.dangerSigns[dangerSignId];
      const isPB = !prev || jumpDistM > prev.bestDistM;
      if (isPB) {
        this.records.dangerSigns[dangerSignId] = {
          bestDistM: Math.round(jumpDistM),
          stars: Math.max(stars, prev?.stars ?? 0),
        };
        saveStuntRecords(this.records);
      }
      this.banner = {
        kind: 'danger_sign',
        title: 'DANGER SIGN',
        valueLabel: `${Math.round(jumpDistM)} M`,
        stars,
        isPersonalBest: isPB,
        timerSec: 4.0,
      };
    }
  }

  public startRivalDuel(carX: number, carZ: number): boolean {
    if (this.duel.active) return false;
    const target = pickRivalDuelTarget(carX, carZ);
    const dist = Math.hypot(target.x - carX, target.z - carZ);
    this.duel = {
      promptAvailable: false,
      active: true,
      targetName: target.name,
      targetX: target.x,
      targetZ: target.z,
      distanceM: dist,
      timeLeftSec: 60.0,
      result: null,
      resultTimerSec: 0,
    };
    this.addSkillEvent('STREET DUEL', 500, 0.5);
    return true;
  }

  public step(params: {
    dt: number;
    activeDriving: boolean;
    speedKmh: number;
    isDrifting: boolean;
    driftAngleDeg: number;
    handbrake: boolean;
    isAirborne: boolean;
    carX: number;
    carZ: number;
    isOpenWorld: boolean;
    nearestRivalDistM: number;
  }): { speedTrapTriggered: OpenWorldSpeedTrap | null } {
    const dt = Math.min(params.dt, 0.05);
    this.lastAirLandAge = Math.min(99, this.lastAirLandAge + dt);

    if (this.banner) {
      this.banner.timerSec -= dt;
      if (this.banner.timerSec <= 0) {
        this.banner = null;
      }
    }

    if (this.statusTimer > 0) {
      this.statusTimer = Math.max(0, this.statusTimer - dt);
      if (this.statusTimer === 0 && (this.status === 'banked' || this.status === 'broken')) {
        this.status = 'idle';
        this.recentLabel = null;
      }
    }

    for (const [id, cd] of this.trapCooldowns.entries()) {
      const next = cd - dt;
      if (next <= 0) this.trapCooldowns.delete(id);
      else this.trapCooldowns.set(id, next);
    }

    let speedTrapTriggered: OpenWorldSpeedTrap | null = null;

    if (params.activeDriving) {
      // 1. Live Drift / E-Drift Skill Chain scoring
      if (params.isDrifting && !params.isAirborne && params.speedKmh > 35 && params.driftAngleDeg > 11) {
        const rate = 260 + Math.min(40, params.driftAngleDeg) * 14 + Math.min(200, params.speedKmh) * 1.6;
        this.driftAccum += rate * dt;
        if (this.driftAccum >= 65) {
          const chunk = Math.floor(this.driftAccum);
          this.driftAccum -= chunk;
          const label = params.handbrake || params.driftAngleDeg > 28 ? 'E-DRIFT' : 'DRIFT';
          this.addSkillEvent(label, chunk, 0.22);
        }
      } else {
        this.driftAccum = 0;
      }

      // 2. Ultimate Speed (>250 km/h)
      if (params.speedKmh >= 250 && !params.isAirborne) {
        this.ultimateSpeedAccum += dt;
        if (this.ultimateSpeedAccum >= 1.65) {
          this.ultimateSpeedAccum = 0;
          this.addSkillEvent('ULTIMATE SPEED', 350, 0.45);
        }
      } else {
        this.ultimateSpeedAccum = 0;
      }

      // 3. Horizon Speed Trap Gate Checks (Open World)
      if (params.isOpenWorld && params.speedKmh >= 90) {
        for (const trap of OPEN_WORLD_SPEED_TRAPS) {
          if (this.trapCooldowns.has(trap.id)) continue;
          const dx = params.carX - trap.x;
          const dz = params.carZ - trap.z;
          const halfGate = trap.gateWidth * 0.5 + 2.5;
          if (dx * dx + dz * dz < halfGate * halfGate) {
            this.trapCooldowns.set(trap.id, 10.0);
            speedTrapTriggered = trap;
            const speedRounded = Math.round(params.speedKmh);
            const stars = computeSpeedTrapStars(speedRounded, trap);
            const prev = this.records.speedTraps[trap.id];
            const isPB = !prev || speedRounded > prev.bestKmh;
            if (isPB) {
              this.records.speedTraps[trap.id] = {
                bestKmh: speedRounded,
                stars: Math.max(stars, prev?.stars ?? 0),
              };
              saveStuntRecords(this.records);
            }
            this.addSkillEvent('SPEED TRAP', 500 + stars * 400, 0.85);
            this.banner = {
              kind: 'speed_trap',
              title: trap.name.toUpperCase(),
              valueLabel: `${speedRounded} KM/H`,
              stars,
              isPersonalBest: isPB,
              timerSec: 4.2,
            };
            break;
          }
        }
      }

      // 4. Rival Street Duel prompt & active sprint countdown
      if (this.duel.active) {
        this.duel.promptAvailable = false;
        this.duel.timeLeftSec = Math.max(0, this.duel.timeLeftSec - dt);
        this.duel.distanceM = Math.hypot(
          this.duel.targetX - params.carX,
          this.duel.targetZ - params.carZ
        );
        if (this.duel.distanceM <= 28) {
          this.duel.active = false;
          this.duel.result = 'won';
          this.duel.resultTimerSec = 4.5;
          this.records.duelsWon += 1;
          saveStuntRecords(this.records);
          this.addSkillEvent('DUEL VICTORY', 2500, 2.0);
        } else if (this.duel.timeLeftSec <= 0) {
          this.duel.active = false;
          this.duel.result = 'lost';
          this.duel.resultTimerSec = 4.0;
        }
      } else {
        this.duel.promptAvailable = params.isOpenWorld && params.nearestRivalDistM <= 25;
        if (this.duel.resultTimerSec > 0) {
          this.duel.resultTimerSec = Math.max(0, this.duel.resultTimerSec - dt);
          if (this.duel.resultTimerSec === 0) {
            this.duel.result = null;
          }
        }
      }
    }

    // 5. Skill Chain idle banking after 3.0s
    if (this.points > 0) {
      this.idleTimer += dt;
      if (this.idleTimer >= this.bankTimeoutSec) {
        const total = this.points * this.multiplier;
        this.bankedTotal += total;
        if (total > this.records.bestSkillChain) {
          this.records.bestSkillChain = total;
          saveStuntRecords(this.records);
        }
        this.status = 'banked';
        this.statusPoints = total;
        this.statusTimer = 2.2;
        this.recentLabel = `BANKED +${total.toLocaleString()}`;
        this.points = 0;
        this.multiplier = 1;
        this.idleTimer = 0;
        this.skillTicksForMult = 0;
      }
    }

    return { speedTrapTriggered };
  }

  public getSnapshot(): SkillChainSnapshot {
    return {
      active: this.points > 0 || this.status === 'banked' || this.status === 'broken',
      points: this.points,
      multiplier: this.multiplier,
      bankedTotal: this.bankedTotal,
      idleRatio: this.points > 0 ? Math.max(0, 1 - this.idleTimer / this.bankTimeoutSec) : 0,
      recentLabel: this.recentLabel,
      status: this.status,
      statusPoints: this.statusPoints,
    };
  }
}
