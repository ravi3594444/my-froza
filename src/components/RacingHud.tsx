import React, { useEffect, useMemo, useState } from 'react';
import {
  Camera,
  CarFront,
  Eye,
  Flag,
  Lightbulb,
  Moon,
  Navigation,
  Pause,
  Radio,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Star,
  Sun,
  Sunrise,
  Sunset,
  Truck,
  User,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  LAGOON_CENTER_X,
  LAGOON_CENTER_Z,
  LAGOON_RX,
  LAGOON_RZ,
  OPEN_WORLD_JUMP_RAMPS,
  riverCenterX,
} from '../game/openWorldMap';
import {
  CONTROL_PRESETS,
  ControlInput,
  ControlPresetId,
  DEFAULT_CONTROL_SETTINGS,
  DriveCameraMode,
  HudSnapshot,
  OpenWorldBiome,
  SurfaceType,
  TimeOfDay,
  TrafficMode,
  VehicleControlSettings,
} from '../game/types';

interface RacingHudProps {
  hud: HudSnapshot;
  minimapPath: Array<{ x: number; z: number }>;
  trackBounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  onCycleCamera: () => void;
  onToggleGraphicsQuality: () => void;
  onUpdateControlSettings: (patch: Partial<VehicleControlSettings>) => void;
  onApplyControlPreset: (preset: ControlPresetId) => void;
  onCycleTimeOfDay: () => void;
  onCycleTrafficMode: () => void;
  onTeleportBiome: (biome: OpenWorldBiome) => void;
  onResetCar: () => void;
  onToggleAudio: () => void;
  onToggleHeadlights: () => void;
  onStartRivalDuel: () => void;
  onEnterInspect: () => void;
  onPause: () => void;
  onTouchInput: (patch: Partial<ControlInput>) => void;
}

export function formatLapTime(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const secs = Math.floor(rem);
  const tenths = Math.floor((rem - secs) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

const CAMERA_LABEL: Record<DriveCameraMode, string> = {
  chase: 'Chase',
  cockpit: 'Cockpit',
  hood: 'Hood',
};

const TOD_LABEL: Record<TimeOfDay, string> = {
  morning: 'Morning',
  noon: 'Noon',
  sunset: 'Sunset',
  night: 'Night',
};

const TRAFFIC_LABEL: Record<TrafficMode, string> = {
  traffic: 'Trucks',
  rivals: 'Rivals',
  solo: 'Solo',
};

const BIOME_DISPLAY: Record<
  OpenWorldBiome,
  { name: string; accentClass: string; short: string; key: string }
> = {
  city: { name: 'Downtown City', accentClass: 'text-cyan-300', short: 'City', key: '1' },
  jungle: { name: 'Emerald Jungle', accentClass: 'text-emerald-300', short: 'Jungle', key: '2' },
  lagoon: { name: 'Emerald Lagoon', accentClass: 'text-teal-200', short: 'Lagoon', key: '3' },
  highlands: { name: 'Highland Terrain', accentClass: 'text-amber-300', short: 'Terrain', key: '4' },
  coast: { name: 'Golden Coast', accentClass: 'text-sky-300', short: 'Coast', key: '5' },
};

const SURFACE_DISPLAY: Record<SurfaceType, string> = {
  asphalt: 'ASPHALT',
  jungle: 'MOUNTAIN PASS',
  dirt: 'GRAVEL',
  sand: 'COAST SAND',
};

// Forza Horizon 6 Tachometer geometry helper (0..10 RPM from 135° clockwise to 372° -> 237° sweep)
const TACH_CX = 104;
const TACH_CY = 94;
const TACH_R = 72;
const TACH_START_DEG = 136; // bottom-left (0 RPM)
const TACH_SWEEP_DEG = 232; // clockwise sweep ending around 8° (10 RPM) leaving bottom-right open for speed

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number
): string {
  const start = polarToCartesian(cx, cy, r, startDeg);
  const end = polarToCartesian(cx, cy, r, endDeg);
  const largeArc = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

// Precompute static Forza tachometer tick marks & numeric labels (0..10) once
const TACH_MAJOR_TICKS = Array.from({ length: 11 }, (_, idx) => {
  const t = idx / 10;
  const deg = TACH_START_DEG + t * TACH_SWEEP_DEG;
  const outer = polarToCartesian(TACH_CX, TACH_CY, TACH_R - 1, deg);
  const inner = polarToCartesian(TACH_CX, TACH_CY, TACH_R - 9.5, deg);
  const label = polarToCartesian(TACH_CX, TACH_CY, TACH_R - 18.5, deg);
  return { idx, deg, outer, inner, label, isRedline: idx >= 8 };
});

const TACH_MINOR_TICKS = Array.from({ length: 41 }, (_, idx) => {
  if (idx % 4 === 0) return null;
  const t = idx / 40;
  const deg = TACH_START_DEG + t * TACH_SWEEP_DEG;
  const outer = polarToCartesian(TACH_CX, TACH_CY, TACH_R - 1, deg);
  const inner = polarToCartesian(TACH_CX, TACH_CY, TACH_R - 5.5, deg);
  return { idx, outer, inner, isRedline: t >= 0.8 };
}).filter(Boolean) as Array<{
  idx: number;
  outer: { x: number; y: number };
  inner: { x: number; y: number };
  isRedline: boolean;
}>;

const TACH_FULL_ARC = describeArc(
  TACH_CX,
  TACH_CY,
  TACH_R,
  TACH_START_DEG,
  TACH_START_DEG + TACH_SWEEP_DEG
);
const TACH_REDLINE_ARC = describeArc(
  TACH_CX,
  TACH_CY,
  TACH_R,
  TACH_START_DEG + 0.8 * TACH_SWEEP_DEG,
  TACH_START_DEG + TACH_SWEEP_DEG
);

export const RacingHud: React.FC<RacingHudProps> = ({
  hud,
  minimapPath,
  trackBounds,
  onCycleCamera,
  onToggleGraphicsQuality,
  onUpdateControlSettings,
  onApplyControlPreset,
  onCycleTimeOfDay,
  onCycleTrafficMode,
  onTeleportBiome,
  onResetCar,
  onToggleAudio,
  onToggleHeadlights,
  onStartRivalDuel,
  onEnterInspect,
  onPause,
  onTouchInput,
}) => {
  const [controlsOpen, setControlsOpen] = useState(false);

  useEffect(() => {
    if (hud.phase !== 'playing') {
      setControlsOpen(false);
    }
  }, [hud.phase]);

  const activePreset = useMemo<ControlPresetId | 'custom'>(() => {
    const c = hud.controlSettings;
    const match = (p: VehicleControlSettings) =>
      Math.abs(c.steeringSensitivity - p.steeringSensitivity) < 0.015 &&
      Math.abs(c.steeringSmoothness - p.steeringSmoothness) < 0.015 &&
      Math.abs(c.throttleResponse - p.throttleResponse) < 0.015 &&
      Math.abs(c.brakeResponse - p.brakeResponse) < 0.015 &&
      Math.abs(c.stabilityAssist - p.stabilityAssist) < 0.015;
    if (match(CONTROL_PRESETS.smooth)) return 'smooth';
    if (match(CONTROL_PRESETS.balanced)) return 'balanced';
    if (match(CONTROL_PRESETS.sharp)) return 'sharp';
    return 'custom';
  }, [hud.controlSettings]);

  const mapProject = useMemo(() => {
    const pad = 12;
    const size = 148;
    const isStraight = hud.trackMode === 'straight';
    const isFreeroam = hud.trackMode === 'freeroam';
    const isOpenWorld = hud.trackMode === 'openworld';
    const spanX = Math.max(1, trackBounds.maxX - trackBounds.minX);
    const spanZ = Math.max(1, trackBounds.maxZ - trackBounds.minZ);
    const scale = (size - pad * 2) / Math.max(spanX, spanZ);
    const offX = (size - spanX * scale) * 0.5;
    const offY = (size - spanZ * scale) * 0.5;

    const toXY = (wx: number, wz: number) => {
      if (isStraight) {
        const laneX = Math.max(44, Math.min(size - 44, size * 0.5 - wx * 1.8));
        const y = size - (pad + ((wz - trackBounds.minZ) / spanZ) * (size - pad * 2));
        return { x: laneX, y };
      }
      if (isOpenWorld) {
        // North (+Z) is UP, East (+X) is RIGHT on the Open World Island radar
        return {
          x: offX + (wx - trackBounds.minX) * scale,
          y: size - (offY + (wz - trackBounds.minZ) * scale),
        };
      }
      return {
        x: size - (offX + (wx - trackBounds.minX) * scale),
        y: size - (offY + (wz - trackBounds.minZ) * scale),
      };
    };

    const rawPath = minimapPath
      .map((p, idx) => {
        const pt = toXY(p.x, p.z);
        return `${idx === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
      })
      .join(' ');
    const d = isStraight ? rawPath : `${rawPath} Z`;

    const startPt =
      minimapPath.length > 0 ? toXY(minimapPath[0].x, minimapPath[0].z) : { x: 74, y: 74 };

    let riverPath = '';
    if (isOpenWorld) {
      const rPts: string[] = [];
      for (let z = 162; z >= -240; z -= 22) {
        const pt = toXY(riverCenterX(z), z);
        rPts.push(`${rPts.length === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`);
      }
      riverPath = rPts.join(' ');
    }
    const lagoonCenterPt = toXY(LAGOON_CENTER_X, LAGOON_CENTER_Z);
    const lagoonRxPx = LAGOON_RX * scale;
    const lagoonRyPx = LAGOON_RZ * scale;

    const rampPts = isOpenWorld
      ? OPEN_WORLD_JUMP_RAMPS.map((r) => ({ id: r.id, ...toXY(r.x, r.z) }))
      : [];

    return {
      size,
      pad,
      d,
      riverPath,
      lagoonCenterPt,
      lagoonRxPx,
      lagoonRyPx,
      rampPts,
      toXY,
      startPt,
      isStraight,
      isFreeroam,
      isOpenWorld,
    };
  }, [minimapPath, trackBounds, hud.trackMode]);

  if (hud.phase !== 'playing') return null;

  const playerPt = mapProject.toXY(hud.playerX, hud.playerZ);
  // Heading arrow rotation in SVG degrees (0° = North/+Z pointing up, +90° = East/+X pointing right)
  const arrowRotDeg = mapProject.isOpenWorld
    ? (hud.playerHeading * 180) / Math.PI
    : -(hud.playerHeading * 180) / Math.PI;

  const rpmRatio = Math.max(0, Math.min(1, hud.rpm / 9600));
  const needleDeg = TACH_START_DEG + rpmRatio * TACH_SWEEP_DEG;
  const needleInner = polarToCartesian(TACH_CX, TACH_CY, 26, needleDeg);
  const needleTip = polarToCartesian(TACH_CX, TACH_CY, TACH_R - 4, needleDeg);
  const liveSweepArc =
    rpmRatio > 0.015
      ? describeArc(
          TACH_CX,
          TACH_CY,
          TACH_R,
          TACH_START_DEG,
          TACH_START_DEG + rpmRatio * TACH_SWEEP_DEG
        )
      : '';

  const brakePct = Math.round(hud.brakeTemp * 100);
  const absActive = brakePct > 38;
  const tcrActive = hud.isDrifting || hud.driftAngleDeg >= 10;
  const lcActive = hud.boostActive || hud.mach >= 1.0;

  // Forza Horizon 6 ghosted leading zeros for 3-digit speedometer (e.g. "00" dimmed + "0" white)
  const rawSpeed = Math.max(0, Math.round(hud.speedKmh));
  let ghostZeros = '';
  let activeDigits = rawSpeed.toLocaleString();
  if (rawSpeed < 1000) {
    const padded = String(rawSpeed).padStart(3, '0');
    const firstNonZero = padded.search(/[1-9]/);
    if (firstNonZero === -1) {
      ghostZeros = '00';
      activeDigits = '0';
    } else {
      ghostZeros = padded.slice(0, firstNonZero);
      activeDigits = padded.slice(firstNonZero);
    }
  }

  return (
    <div
      className="fixed inset-0 z-20 pointer-events-none flex flex-col justify-between p-4 sm:p-6"
      data-testid="racing-hud"
    >
      {/* TOP BAR: Clean open Forza Horizon sky · Left minimal objective · Center airtime/callouts · Right ultra-slim controls */}
      <div className="flex items-start justify-between gap-4">
        {/* Top-Left: Unobstructed in Open World; frameless Forza objective line in Story or Lap timer in Circuit/Straight */}
        <div className="flex flex-col gap-1.5 max-w-[300px]">
          {hud.playMode === 'story' ? (
            <div
              className="flex flex-col gap-1 drop-shadow-[0_2px_6px_rgba(0,0,0,0.92)]"
              data-testid="story-objective"
            >
              <div className="flex items-center gap-2 text-xs sm:text-[13px] font-semibold text-white">
                <span className="inline-block w-2.5 h-2.5 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)] shrink-0" />
                <span>{hud.story.objectiveText}</span>
              </div>
              <div className="flex items-center gap-2 pl-4.5">
                <div className="h-[3px] w-36 rounded-full bg-white/25 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-[#ff2468] to-amber-300 transition-all duration-200"
                    style={{ width: `${Math.max(4, Math.round(hud.story.progressRatio * 100))}%` }}
                  />
                </div>
                <span className="font-telemetry text-[10px] font-semibold text-white/85 uppercase tracking-wider">
                  {hud.story.progressLabel}
                </span>
              </div>
            </div>
          ) : hud.trackMode !== 'openworld' ? (
            <div className="flex flex-col drop-shadow-[0_2px_8px_rgba(0,0,0,0.92)]">
              <div className="flex items-baseline gap-2.5">
                <span className="font-display italic text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                  {hud.trackMode === 'freeroam'
                    ? `${hud.distanceKm.toFixed(1)} KM`
                    : `${hud.lap} / ${hud.totalLaps}`}
                </span>
                <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-white/80">
                  {hud.trackMode === 'freeroam'
                    ? 'Drift Park'
                    : hud.trackMode === 'straight'
                      ? 'Run'
                      : 'Lap'}
                </span>
              </div>
              <div
                className="font-telemetry text-xs font-semibold text-white/90 flex items-center gap-3 mt-0.5"
                data-testid="lap-timer"
              >
                <span>
                  {hud.trackMode === 'freeroam'
                    ? `DRIFT ${hud.driftScore.toLocaleString()}`
                    : formatLapTime(hud.lapTimeSec)}
                </span>
                {hud.trackMode !== 'freeroam' && (
                  <span className="text-white/70">
                    BEST {hud.bestLapSec !== null ? formatLapTime(hud.bestLapSec) : '--:--.-'}
                  </span>
                )}
              </div>
            </div>
          ) : null}
        </div>

        {/* Top-Center: Horizon Live Skill Chain, 1-3 Star Speed Trap / Danger Sign Banner, Rival Duel & Callouts */}
        <div className="hidden sm:flex flex-col items-center gap-2 pt-0.5 max-w-md">
          {/* Active Horizon Live Skill Chain Multiplier Banner */}
          {hud.skillChain.active && (
            <div
              className="flex flex-col items-center drop-shadow-[0_3px_14px_rgba(0,0,0,0.92)]"
              data-testid="skill-chain"
            >
              <div className="flex items-baseline gap-2.5">
                <span
                  className={`font-display italic text-xl sm:text-2xl font-black tracking-tight ${
                    hud.skillChain.status === 'broken'
                      ? 'text-rose-400'
                      : hud.skillChain.status === 'banked'
                        ? 'text-emerald-300'
                        : 'text-white'
                  }`}
                >
                  {hud.skillChain.status === 'building'
                    ? hud.skillChain.points.toLocaleString()
                    : hud.skillChain.statusPoints.toLocaleString()}
                </span>
                {hud.skillChain.status === 'building' && (
                  <span className="font-display italic text-lg sm:text-xl font-black text-amber-300">
                    ×{hud.skillChain.multiplier}
                  </span>
                )}
              </div>
              {hud.skillChain.recentLabel && (
                <div
                  className={`text-[10.5px] font-extrabold uppercase tracking-[0.2em] ${
                    hud.skillChain.status === 'broken'
                      ? 'text-rose-300'
                      : hud.skillChain.status === 'banked'
                        ? 'text-emerald-300'
                        : 'text-cyan-200'
                  }`}
                >
                  {hud.skillChain.recentLabel}
                </div>
              )}
              {hud.skillChain.status === 'building' && (
                <div className="mt-1 h-[3px] w-36 bg-white/20 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-amber-300 via-orange-400 to-cyan-300 transition-all duration-75"
                    style={{ width: `${Math.round(hud.skillChain.idleRatio * 100)}%` }}
                  />
                </div>
              )}
            </div>
          )}

          {/* 1-3 Star Speed Trap / Danger Sign Stunt Flash Banner */}
          {hud.stuntBanner && (
            <div
              className="bg-black/68 border-l-2 border-l-amber-400 border-y border-r border-white/15 px-4 py-1.5 flex items-center gap-3 shadow-xl"
              data-testid="stunt-banner"
            >
              <div className="flex flex-col">
                <span className="text-[9.5px] font-bold uppercase tracking-[0.18em] text-cyan-300">
                  {hud.stuntBanner.title}
                </span>
                <div className="flex items-baseline gap-2">
                  <span className="font-display italic text-lg font-black text-white">
                    {hud.stuntBanner.valueLabel}
                  </span>
                  {hud.stuntBanner.isPersonalBest && (
                    <span className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-amber-300">
                      NEW PB
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-0.5">
                {[1, 2, 3].map((n) => (
                  <Star
                    key={n}
                    className={`w-3.5 h-3.5 ${
                      n <= hud.stuntBanner!.stars
                        ? 'text-amber-300 fill-amber-300'
                        : 'text-white/25'
                    }`}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Rival Street Duel Active Sprint HUD or 1-Button [E] Prompt */}
          {hud.duel.active ? (
            <div
              className="bg-black/64 border-l-2 border-l-cyan-400 border-y border-r border-white/15 px-4 py-1.5 flex items-center gap-3 shadow-xl"
              data-testid="rival-duel-hud"
            >
              <Flag className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
              <div className="flex items-baseline gap-2.5 text-xs font-bold uppercase tracking-wider text-white">
                <span className="text-cyan-200">{hud.duel.targetName}</span>
                <span className="font-telemetry text-amber-300">{hud.duel.distanceM}m</span>
                <span className="font-telemetry text-white/85">
                  {hud.duel.timeLeftSec.toFixed(1)}s
                </span>
              </div>
            </div>
          ) : hud.duel.result ? (
            <div
              className={`bg-black/68 border px-4 py-1 font-display italic text-xs sm:text-sm font-extrabold uppercase tracking-[0.16em] ${
                hud.duel.result === 'won'
                  ? 'border-emerald-400/80 text-emerald-200'
                  : 'border-rose-400/80 text-rose-200'
              }`}
            >
              {hud.duel.result === 'won' ? 'STREET DUEL VICTORY · +2,500' : 'STREET DUEL EXPIRED'}
            </div>
          ) : hud.duel.promptAvailable ? (
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onStartRivalDuel();
              }}
              className="pointer-events-auto bg-black/68 hover:bg-black/84 border border-cyan-300/75 px-3.5 py-1 flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.14em] text-white cursor-pointer shadow-lg transition-colors"
              data-testid="rival-duel-prompt"
            >
              <span className="bg-cyan-400 text-zinc-950 px-1.5 py-0.5 text-[10px] font-black">
                E
              </span>
              <span>START RIVAL STREET DUEL</span>
            </button>
          ) : null}

          {hud.isAirborne && (
            <div
              className="bg-black/58 border-l-2 border-l-[#ff2468] border-y border-r border-white/15 px-4 py-1 font-display italic text-xs sm:text-sm font-extrabold tracking-[0.14em] uppercase text-white shadow-[0_4px_20px_rgba(255,36,104,0.32)] whitespace-nowrap"
              data-testid="airtime-badge"
            >
              <span className="text-[#ff4580]">AIRTIME</span>{' '}
              <span>{hud.airTimeSec.toFixed(1)}s</span>
              <span className="text-white/50 mx-1.5">·</span>
              <span className="text-amber-300">{hud.altitudeAglM.toFixed(1)}m</span>
            </div>
          )}

          {hud.calloutText && !hud.stuntBanner && (
            <div
              className={`bg-black/58 border-l-2 border-y border-r border-white/15 px-4 py-1 font-display italic text-xs sm:text-sm font-extrabold tracking-[0.14em] uppercase whitespace-nowrap shadow-lg ${
                hud.calloutTone === 'emerald'
                  ? 'border-l-emerald-400 text-emerald-200'
                  : hud.calloutTone === 'amber'
                    ? 'border-l-amber-400 text-amber-200'
                    : hud.calloutTone === 'violet'
                      ? 'border-l-[#ff2468] text-pink-200'
                      : 'border-l-cyan-400 text-cyan-100'
              }`}
              data-testid="race-callout"
            >
              {hud.calloutText}
            </div>
          )}

          {hud.story.radioLine && (
            <div
              className="bg-black/58 border-l-2 border-l-[#ff2468] px-3.5 py-1.5 shadow-xl max-w-sm"
              data-testid="crew-radio"
            >
              <div className="flex items-center gap-1.5 text-[10px] font-bold tracking-[0.16em] uppercase text-pink-300">
                <Radio className="w-3 h-3" />
                {hud.story.radioSpeaker ?? 'RACE ENGINEER'}
              </div>
              <div className="text-xs text-white/95 leading-snug mt-0.5">
                “{hud.story.radioLine}”
              </div>
            </div>
          )}
        </div>

        {/* Top-Right: Ultra-Minimal Translucent Forza Action Controls (No bulky boxes!) */}
        <div className="flex items-center gap-1.5 pointer-events-auto">
          <button
            type="button"
            tabIndex={-1}
            aria-label={`Time of Day: ${TOD_LABEL[hud.timeOfDay]} (Press N to switch)`}
            title="Switch Morning / Noon / Sunset / Night (N)"
            onClick={(e) => {
              e.currentTarget.blur();
              onCycleTimeOfDay();
            }}
            className="h-8 px-2.5 rounded-full bg-black/38 hover:bg-black/62 border border-white/20 text-white/95 inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wide cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            data-testid="tod-btn"
          >
            {hud.timeOfDay === 'morning' ? (
              <Sunrise className="w-3.5 h-3.5 text-amber-200" />
            ) : hud.timeOfDay === 'noon' ? (
              <Sun className="w-3.5 h-3.5 text-yellow-200" />
            ) : hud.timeOfDay === 'sunset' ? (
              <Sunset className="w-3.5 h-3.5 text-amber-400" />
            ) : (
              <Moon className="w-3.5 h-3.5 text-indigo-300" />
            )}
            <span className="hidden md:inline">{TOD_LABEL[hud.timeOfDay]}</span>
          </button>

          <button
            type="button"
            tabIndex={-1}
            aria-label={`Traffic Mode: ${TRAFFIC_LABEL[hud.trafficMode]} (Press T to switch)`}
            title="Switch Highway Trucks / McLaren Rivals / Solo (T)"
            onClick={(e) => {
              e.currentTarget.blur();
              onCycleTrafficMode();
            }}
            className="h-8 px-2.5 rounded-full bg-black/38 hover:bg-black/62 border border-white/20 text-white/95 inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wide cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            data-testid="traffic-btn"
          >
            {hud.trafficMode === 'traffic' ? (
              <Truck className="w-3.5 h-3.5 text-amber-300" />
            ) : hud.trafficMode === 'rivals' ? (
              <CarFront className="w-3.5 h-3.5 text-[#ff5c8a]" />
            ) : (
              <User className="w-3.5 h-3.5 text-emerald-300" />
            )}
            <span className="hidden sm:inline">{TRAFFIC_LABEL[hud.trafficMode]}</span>
          </button>

          <button
            type="button"
            tabIndex={-1}
            aria-label={`Switch Camera (${CAMERA_LABEL[hud.cameraMode]})`}
            title="Camera View (C)"
            onClick={(e) => {
              e.currentTarget.blur();
              onCycleCamera();
            }}
            className="h-8 px-2.5 rounded-full bg-black/38 hover:bg-black/62 border border-white/20 text-white/95 inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wide cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            data-testid="camera-btn"
          >
            <Camera className="w-3.5 h-3.5 text-cyan-300" />
            <span className="hidden sm:inline">{CAMERA_LABEL[hud.cameraMode]}</span>
          </button>

          <button
            type="button"
            tabIndex={-1}
            aria-label={`Graphics Quality: ${
              hud.graphicsQuality === 'ultra'
                ? 'Ultra'
                : hud.graphicsQuality === 'high'
                  ? 'High'
                  : 'Auto'
            }`}
            title="Switch Graphics Quality (Ultra / High / Auto)"
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleGraphicsQuality();
            }}
            className="h-8 px-2.5 rounded-full bg-black/38 hover:bg-black/62 border border-white/20 text-white/95 inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wide cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            data-testid="graphics-btn"
          >
            <Sparkles
              className={`w-3.5 h-3.5 ${
                hud.graphicsQuality === 'ultra'
                  ? 'text-fuchsia-300'
                  : hud.graphicsQuality === 'high'
                    ? 'text-emerald-300'
                    : 'text-amber-300'
              }`}
            />
            <span className="hidden sm:inline">
              {hud.graphicsQuality === 'ultra'
                ? 'Ultra'
                : hud.graphicsQuality === 'high'
                  ? 'High'
                  : 'Auto'}
            </span>
          </button>

          <button
            type="button"
            tabIndex={-1}
            aria-label="Vehicle Control Tuning"
            aria-expanded={controlsOpen}
            title="Adjust Steering, Throttle, Brake & Stability"
            onClick={(e) => {
              e.currentTarget.blur();
              setControlsOpen((prev) => !prev);
            }}
            className={`h-8 px-2.5 rounded-full border inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wide cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
              controlsOpen
                ? 'bg-cyan-500/28 border-cyan-300/75 text-cyan-100'
                : 'bg-black/38 hover:bg-black/62 border-white/20 text-white/95'
            }`}
            data-testid="controls-btn"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-300" />
            <span className="hidden sm:inline">Controls</span>
          </button>

          <button
            type="button"
            tabIndex={-1}
            aria-label={hud.headlightsOn ? 'Headlights On (Press H to toggle)' : 'Headlights Off (Press H to toggle)'}
            title="Toggle High-Beam Headlights (H / L)"
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleHeadlights();
            }}
            className={`w-8 h-8 rounded-full border inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors ${
              hud.headlightsOn
                ? 'bg-cyan-500/24 border-cyan-300/65 text-cyan-200'
                : 'bg-black/38 hover:bg-black/62 border-white/20 text-white/60'
            }`}
            data-testid="headlights-btn"
          >
            <Lightbulb className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            tabIndex={-1}
            aria-label={hud.audioEnabled ? 'Mute Engine Sound' : 'Unmute Engine Sound'}
            title="Toggle Engine Audio (M)"
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleAudio();
            }}
            className="w-8 h-8 rounded-full bg-black/38 hover:bg-black/62 border border-white/20 text-white/95 inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors"
          >
            {hud.audioEnabled ? (
              <Volume2 className="w-3.5 h-3.5 text-amber-300" />
            ) : (
              <VolumeX className="w-3.5 h-3.5 text-white/50" />
            )}
          </button>

          <button
            type="button"
            tabIndex={-1}
            aria-label="Reset Car to Road"
            title="Reset Car (R)"
            onClick={(e) => {
              e.currentTarget.blur();
              onResetCar();
            }}
            className="w-8 h-8 rounded-full bg-black/38 hover:bg-black/62 border border-white/20 text-white/95 inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors"
            data-testid="reset-btn"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            tabIndex={-1}
            aria-label="Inspect Car in Showroom"
            title="Showroom Inspect (I)"
            onClick={(e) => {
              e.currentTarget.blur();
              onEnterInspect();
            }}
            className="w-8 h-8 rounded-full bg-black/38 hover:bg-black/62 border border-white/20 text-white/95 inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors"
          >
            <Eye className="w-3.5 h-3.5 text-cyan-200" />
          </button>

          <button
            type="button"
            tabIndex={-1}
            aria-label="Pause Race"
            title="Pause (P / Esc)"
            onClick={(e) => {
              e.currentTarget.blur();
              onPause();
            }}
            className="w-8 h-8 rounded-full bg-black/38 hover:bg-black/62 border border-white/20 text-white/95 inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors"
          >
            <Pause className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Collapsible Live Vehicle Handling & Control Tuning Popover (Top-Right) */}
      {controlsOpen && (
        <div
          className="fixed top-16 sm:top-18 right-4 sm:right-6 z-30 w-[292px] rounded-xl bg-zinc-950/86 backdrop-blur-md border border-white/18 shadow-[0_18px_48px_rgba(0,0,0,0.65)] p-3.5 pointer-events-auto text-white"
          data-testid="controls-panel"
        >
          <div className="flex items-center justify-between mb-2.5">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-300" />
              <span className="font-display italic text-xs font-extrabold uppercase tracking-[0.14em] text-white">
                Vehicle Controls
              </span>
            </div>
            <button
              type="button"
              tabIndex={-1}
              aria-label="Close Vehicle Controls"
              onClick={(e) => {
                e.currentTarget.blur();
                setControlsOpen(false);
              }}
              className="w-6 h-6 rounded-md hover:bg-white/12 text-white/70 hover:text-white inline-flex items-center justify-center cursor-pointer transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* 1-Click Handling Presets */}
          <div className="grid grid-cols-3 gap-1.5 mb-3">
            {(
              [
                { id: 'smooth', label: 'Smooth' },
                { id: 'balanced', label: 'Balanced' },
                { id: 'sharp', label: 'Sharp' },
              ] as const
            ).map((p) => {
              const isSelected = activePreset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  tabIndex={-1}
                  data-preset-btn={p.id}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onApplyControlPreset(p.id);
                  }}
                  className={`py-1.5 rounded-lg text-[11px] font-bold tracking-wide transition-colors cursor-pointer border ${
                    isSelected
                      ? 'bg-cyan-400/25 border-cyan-300/80 text-cyan-100'
                      : 'bg-white/6 hover:bg-white/12 border-white/14 text-white/80'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          {/* 5 Live Fine-Tuning Sliders */}
          <div className="flex flex-col gap-2.5">
            {(
              [
                {
                  key: 'steeringSensitivity',
                  label: 'Steering Sensitivity',
                  min: 0.35,
                  max: 1.35,
                  step: 0.05,
                  value: hud.controlSettings.steeringSensitivity,
                },
                {
                  key: 'steeringSmoothness',
                  label: 'Steering Smoothness',
                  min: 0.25,
                  max: 1.0,
                  step: 0.05,
                  value: hud.controlSettings.steeringSmoothness,
                },
                {
                  key: 'throttleResponse',
                  label: 'Throttle Power',
                  min: 0.45,
                  max: 1.25,
                  step: 0.05,
                  value: hud.controlSettings.throttleResponse,
                },
                {
                  key: 'brakeResponse',
                  label: 'Brake Strength',
                  min: 0.45,
                  max: 1.25,
                  step: 0.05,
                  value: hud.controlSettings.brakeResponse,
                },
                {
                  key: 'stabilityAssist',
                  label: 'Stability Assist',
                  min: 0.0,
                  max: 1.0,
                  step: 0.05,
                  value: hud.controlSettings.stabilityAssist,
                },
              ] as const
            ).map((s) => (
              <label key={s.key} className="flex flex-col gap-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-white/85 font-medium">{s.label}</span>
                  <span className="font-telemetry text-cyan-300 font-bold">
                    {Math.round(s.value * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={s.min}
                  max={s.max}
                  step={s.step}
                  value={s.value}
                  aria-label={s.label}
                  data-slider={s.key}
                  onChange={(e) => {
                    onUpdateControlSettings({ [s.key]: parseFloat(e.target.value) });
                  }}
                  onPointerUp={(e) => e.currentTarget.blur()}
                  className="w-full h-1.5 rounded-full accent-cyan-400 cursor-pointer bg-white/15"
                />
              </label>
            ))}
          </div>

          <div className="flex items-center justify-between mt-3 pt-2.5 border-t border-white/12">
            <span className="text-[10px] text-white/55">Saved automatically</span>
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onUpdateControlSettings({ ...DEFAULT_CONTROL_SETTINGS });
              }}
              className="text-[10.5px] font-semibold text-white/80 hover:text-cyan-200 cursor-pointer transition-colors"
            >
              Reset Defaults
            </button>
          </div>
        </div>
      )}

      {/* BOTTOM BAR: Exact Forza Horizon 6 Composition — Circular Minimap Bottom-Left · Frameless Circular Tachometer Bottom-Right */}
      <div className="flex flex-col gap-2">
        <div className="flex items-end justify-between gap-4">
          {/* BOTTOM-LEFT: Forza Horizon 6 Frameless Circular Radar Minimap + Slim Biome Shortcuts */}
          <div className="flex flex-col items-start gap-1.5">
            {/* Floating distance & biome header directly above circular minimap (matching Forza's "2.5 MI" pin!) */}
            {hud.trackMode === 'openworld' && (
              <div className="flex items-center gap-2 pl-1.5 drop-shadow-[0_1.5px_5px_rgba(0,0,0,0.95)]">
                <span className="inline-flex items-center gap-1 font-telemetry text-xs font-bold text-white" data-testid="lap-timer">
                  <Navigation className="w-3 h-3 text-cyan-300 fill-cyan-300/30" />
                  {hud.distanceKm.toFixed(1)} KM
                </span>
                <span className="text-white/40 text-[10px]">·</span>
                <span
                  className={`text-[10.5px] font-bold tracking-[0.12em] uppercase ${BIOME_DISPLAY[hud.biome].accentClass}`}
                  data-testid="biome-label"
                >
                  {BIOME_DISPLAY[hud.biome].name}
                </span>
                {hud.driftScore > 0 && (
                  <>
                    <span className="text-white/40 text-[10px]">·</span>
                    <span className="font-telemetry text-[10.5px] font-semibold text-amber-300">
                      DRIFT {hud.driftScore.toLocaleString()}
                    </span>
                  </>
                )}
              </div>
            )}

            {/* Circular Translucent Forza Horizon 6 Minimap */}
            <div
              className="relative w-[144px] h-[144px] sm:w-[158px] sm:h-[158px] rounded-full border border-white/40 bg-black/32 shadow-[0_8px_28px_rgba(0,0,0,0.48)] overflow-hidden"
              aria-label="Forza Open World Circular Minimap"
              data-testid="minimap"
            >
              <svg
                width="100%"
                height="100%"
                viewBox={`0 0 ${mapProject.size} ${mapProject.size}`}
                className="block"
              >
                <defs>
                  <clipPath id="fh-minimap-clip">
                    <circle
                      cx={mapProject.size * 0.5}
                      cy={mapProject.size * 0.5}
                      r={mapProject.size * 0.48}
                    />
                  </clipPath>
                </defs>

                <g clipPath="url(#fh-minimap-clip)">
                  {mapProject.isOpenWorld ? (
                    <>
                      {/* Subtle Island contour silhouette */}
                      <circle
                        cx={mapProject.size * 0.5}
                        cy={mapProject.size * 0.5}
                        r={mapProject.size * 0.44}
                        fill="rgba(255,255,255,0.06)"
                        stroke="rgba(255,255,255,0.18)"
                        strokeWidth="1"
                      />
                      {/* Downtown city street block tint */}
                      <rect
                        x={mapProject.toXY(-165, 165).x}
                        y={mapProject.toXY(-165, 165).y}
                        width={mapProject.toXY(165, -165).x - mapProject.toXY(-165, 165).x}
                        height={mapProject.toXY(165, -165).y - mapProject.toXY(-165, 165).y}
                        rx="3"
                        fill="rgba(255,255,255,0.08)"
                      />
                      {/* Crystal River & Emerald Lagoon water */}
                      <path
                        d={mapProject.riverPath}
                        fill="none"
                        stroke="#22d3ee"
                        strokeOpacity="0.45"
                        strokeWidth="3.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <ellipse
                        cx={mapProject.lagoonCenterPt.x}
                        cy={mapProject.lagoonCenterPt.y}
                        rx={mapProject.lagoonRxPx}
                        ry={mapProject.lagoonRyPx}
                        fill="rgba(34,211,238,0.34)"
                        stroke="rgba(165,243,252,0.55)"
                        strokeWidth="0.9"
                      />

                      {/* Forza Clean White/Silver Secondary Road Grid */}
                      {[-115, 115].map((off) => (
                        <g key={off}>
                          <line
                            x1={mapProject.toXY(off, 165).x}
                            y1={mapProject.toXY(off, 165).y}
                            x2={mapProject.toXY(off, -165).x}
                            y2={mapProject.toXY(off, -165).y}
                            stroke="rgba(255,255,255,0.32)"
                            strokeWidth="1.2"
                          />
                          <line
                            x1={mapProject.toXY(-165, off).x}
                            y1={mapProject.toXY(-165, off).y}
                            x2={mapProject.toXY(165, off).x}
                            y2={mapProject.toXY(165, off).y}
                            stroke="rgba(255,255,255,0.32)"
                            strokeWidth="1.2"
                          />
                        </g>
                      ))}

                      {/* Major Cross-Island Highways (crisp Forza white ribbons) */}
                      <line
                        x1={mapProject.toXY(0, 410).x}
                        y1={mapProject.toXY(0, 410).y}
                        x2={mapProject.toXY(0, -410).x}
                        y2={mapProject.toXY(0, -410).y}
                        stroke="rgba(255,255,255,0.78)"
                        strokeWidth="2.8"
                        strokeLinecap="round"
                      />
                      <line
                        x1={mapProject.toXY(-410, 0).x}
                        y1={mapProject.toXY(-410, 0).y}
                        x2={mapProject.toXY(410, 0).x}
                        y2={mapProject.toXY(410, 0).y}
                        stroke="rgba(255,255,255,0.78)"
                        strokeWidth="2.8"
                        strokeLinecap="round"
                      />

                      {/* Scenic Perimeter Highway with Forza Cyan GPS Route Accent */}
                      <path
                        d={mapProject.d}
                        fill="none"
                        stroke="rgba(255,255,255,0.52)"
                        strokeWidth="3.4"
                        strokeLinejoin="round"
                      />
                      <path
                        d={mapProject.d}
                        fill="none"
                        stroke="#22e8ff"
                        strokeOpacity="0.88"
                        strokeWidth="1.6"
                        strokeLinejoin="round"
                      />

                      {/* 5 Danger-Sign Jump Ramp Markers (magenta-pink diamonds) */}
                      {mapProject.rampPts.map((rp) => (
                        <polygon
                          key={rp.id}
                          points={`${rp.x},${rp.y - 3.2} ${rp.x + 2.8},${rp.y} ${rp.x},${rp.y + 3.2} ${rp.x - 2.8},${rp.y}`}
                          fill="#ff2468"
                          stroke="#ffffff"
                          strokeWidth="0.65"
                        />
                      ))}
                    </>
                  ) : mapProject.isFreeroam ? (
                    <>
                      <rect
                        x={mapProject.pad + 6}
                        y={mapProject.pad + 6}
                        width={mapProject.size - (mapProject.pad + 6) * 2}
                        height={mapProject.size - (mapProject.pad + 6) * 2}
                        rx="6"
                        fill="rgba(255,255,255,0.06)"
                        stroke="rgba(34,232,255,0.45)"
                        strokeWidth="1.4"
                      />
                      <line
                        x1={mapProject.size * 0.5}
                        y1={mapProject.pad + 6}
                        x2={mapProject.size * 0.5}
                        y2={mapProject.size - mapProject.pad - 6}
                        stroke="rgba(255,255,255,0.28)"
                        strokeWidth="1.2"
                      />
                      <line
                        x1={mapProject.pad + 6}
                        y1={mapProject.size * 0.5}
                        x2={mapProject.size - mapProject.pad - 6}
                        y2={mapProject.size * 0.5}
                        stroke="rgba(255,255,255,0.28)"
                        strokeWidth="1.2"
                      />
                    </>
                  ) : (
                    <>
                      <path
                        d={mapProject.d}
                        fill="none"
                        stroke="rgba(255,255,255,0.55)"
                        strokeWidth={mapProject.isStraight ? '11' : '5.5'}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <path
                        d={mapProject.d}
                        fill="none"
                        stroke="#22e8ff"
                        strokeOpacity="0.9"
                        strokeWidth="2.1"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <circle
                        cx={mapProject.startPt.x}
                        cy={mapProject.startPt.y}
                        r="3"
                        fill="#ffffff"
                      />
                    </>
                  )}

                  {/* Live Traffic & Rival Dots */}
                  {hud.trafficDots.map((t, i) => {
                    const tp = mapProject.toXY(t.x, t.z);
                    if (t.vehicleClass === 'semi' || t.vehicleClass === 'boxtruck') {
                      return (
                        <rect
                          key={i}
                          x={tp.x - 2}
                          y={tp.y - 2.6}
                          width="4"
                          height="5.2"
                          rx="0.8"
                          fill="#fbbf24"
                          stroke="rgba(0,0,0,0.65)"
                          strokeWidth="0.6"
                        />
                      );
                    }
                    return (
                      <circle
                        key={i}
                        cx={tp.x}
                        cy={tp.y}
                        r="2.2"
                        fill={t.vehicleClass === 'mclaren' ? '#38bdf8' : 'rgba(255,255,255,0.85)'}
                      />
                    );
                  })}

                  {/* Active Rival Street Duel Checkpoint Waypoint */}
                  {hud.duel.active && (
                    <circle
                      cx={mapProject.toXY(hud.duel.targetX, hud.duel.targetZ).x}
                      cy={mapProject.toXY(hud.duel.targetX, hud.duel.targetZ).y}
                      r="4.5"
                      fill="#00eeff"
                      stroke="#ffffff"
                      strokeWidth="1.4"
                    />
                  )}

                  {/* Forza Horizon 6 Directional Orange-and-White Player Arrow */}
                  <g
                    transform={`translate(${playerPt.x.toFixed(1)}, ${playerPt.y.toFixed(1)}) rotate(${arrowRotDeg.toFixed(1)})`}
                  >
                    <polygon
                      points="0,-7.2 5.4,5.4 0,2.8 -5.4,5.4"
                      fill="#ff6a2b"
                      stroke="#ffffff"
                      strokeWidth="1.35"
                      strokeLinejoin="round"
                    />
                  </g>
                </g>

                {/* Crisp Forza North ("N") Compass Indicator on top rim */}
                <text
                  x={mapProject.size * 0.5}
                  y="11.5"
                  textAnchor="middle"
                  fill="rgba(255,255,255,0.88)"
                  fontSize="8.5"
                  fontWeight="800"
                  letterSpacing="0.06em"
                >
                  N
                </text>
              </svg>
            </div>

            {/* Slim Forza-style Keycap Fast-Travel Bar right beneath circular minimap (mirrors "[C] ANNA · [LINK] [V]") */}
            {hud.trackMode === 'openworld' && (
              <div
                className="pointer-events-auto flex items-center gap-1"
                data-testid="biome-fast-travel"
              >
                {(
                  [
                    { id: 'city', label: 'City', key: '1' },
                    { id: 'jungle', label: 'Jungle', key: '2' },
                    { id: 'lagoon', label: 'Lagoon', key: '3' },
                    { id: 'highlands', label: 'Terrain', key: '4' },
                    { id: 'coast', label: 'Coast', key: '5' },
                  ] as const
                ).map((b) => {
                  const active = hud.biome === b.id;
                  return (
                    <button
                      key={b.id}
                      type="button"
                      tabIndex={-1}
                      title={`Fast-Travel to ${b.label} (Key ${b.key})`}
                      data-biome-btn={b.id}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onTeleportBiome(b.id);
                      }}
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold tracking-wide cursor-pointer transition-colors border ${
                        active
                          ? 'bg-white/92 text-zinc-950 border-white shadow'
                          : 'bg-black/48 text-white/88 border-white/22 hover:bg-black/72 hover:text-white'
                      }`}
                    >
                      <span
                        className={`font-telemetry text-[9px] font-bold px-1 rounded-xs ${
                          active ? 'bg-zinc-900 text-white' : 'bg-white/20 text-white'
                        }`}
                      >
                        {b.key}
                      </span>
                      <span>{b.label}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Ultra-subtle floating surface / altitude / controls hint (desktop only, no dark box!) */}
            <div className="hidden lg:flex items-center gap-2 pl-1 text-[10px] font-medium tracking-wide text-white/75 drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)]">
              <span>
                {hud.trackMode === 'openworld'
                  ? `${SURFACE_DISPLAY[hud.surfaceType]} · ALT ${hud.altitudeM}m`
                  : `${TOD_LABEL[hud.timeOfDay]} · ${TRAFFIC_LABEL[hud.trafficMode]}`}
              </span>
              <span className="text-white/40">·</span>
              <span>WASD Drive · Space Drift · Shift Boost · H Lights · R Reset</span>
            </div>
            {/* Smooth deep-water rescue fade transition overlay */}
            {hud.waterRescueFade > 0.02 && (
              <div
                className="fixed inset-0 z-40 pointer-events-none bg-[#041422] transition-opacity duration-75"
                style={{ opacity: Math.min(0.88, hud.waterRescueFade * 0.88) }}
                aria-hidden="true"
              />
            )}
          </div>

          {/* BOTTOM-RIGHT: Exact Forza Horizon 6 Frameless Circular Tachometer & Ghosted-Zero Italic Speedometer */}
          <div className="relative flex flex-col items-end shrink-0 select-none">
            <div className="relative w-[204px] h-[168px] sm:w-[224px] sm:h-[184px] drop-shadow-[0_3px_12px_rgba(0,0,0,0.88)]">
              <svg
                width="224"
                height="184"
                viewBox="0 0 224 184"
                aria-hidden="true"
                className="w-full h-full overflow-visible"
              >
                <defs>
                  {/* Soft translucent radial scrim behind the circular dial (zero rectangular box!) */}
                  <radialGradient id="fh-tach-bg" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stopColor="rgba(6, 10, 18, 0.44)" />
                    <stop offset="78%" stopColor="rgba(6, 10, 18, 0.26)" />
                    <stop offset="100%" stopColor="rgba(6, 10, 18, 0.0)" />
                  </radialGradient>
                </defs>

                {/* Translucent Circular Gauge Backdrop */}
                <circle cx={TACH_CX} cy={TACH_CY} r={TACH_R + 7} fill="url(#fh-tach-bg)" />

                {/* Fine Outer Horizon Rim Arc */}
                <path
                  d={TACH_FULL_ARC}
                  fill="none"
                  stroke="rgba(255,255,255,0.42)"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />

                {/* Live Swept RPM Accent Track */}
                {liveSweepArc && (
                  <path
                    d={liveSweepArc}
                    fill="none"
                    stroke={rpmRatio > 0.8 ? '#ff2468' : 'rgba(255,255,255,0.85)'}
                    strokeWidth="2.8"
                    strokeLinecap="round"
                  />
                )}

                {/* Forza Horizon Signature Hot-Pink/Magenta Redline Arc (8..10) */}
                <path
                  d={TACH_REDLINE_ARC}
                  fill="none"
                  stroke="#ff2468"
                  strokeOpacity="0.35"
                  strokeWidth="6.5"
                  strokeLinecap="round"
                />
                <path
                  d={TACH_REDLINE_ARC}
                  fill="none"
                  stroke="#ff2468"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                />

                {/* Minor RPM Tick Marks */}
                {TACH_MINOR_TICKS.map((tk) => (
                  <line
                    key={tk.idx}
                    x1={tk.inner.x}
                    y1={tk.inner.y}
                    x2={tk.outer.x}
                    y2={tk.outer.y}
                    stroke={tk.isRedline ? '#ff407d' : 'rgba(255,255,255,0.52)'}
                    strokeWidth="1"
                  />
                ))}

                {/* Major RPM Tick Marks & 0..10 Numerals */}
                {TACH_MAJOR_TICKS.map((tk) => (
                  <g key={tk.idx}>
                    <line
                      x1={tk.inner.x}
                      y1={tk.inner.y}
                      x2={tk.outer.x}
                      y2={tk.outer.y}
                      stroke={tk.isRedline ? '#ff2468' : 'rgba(255,255,255,0.92)'}
                      strokeWidth="1.8"
                    />
                    <text
                      x={tk.label.x}
                      y={tk.label.y + 3.2}
                      textAnchor="middle"
                      fill={tk.isRedline ? '#ff5c8f' : 'rgba(255,255,255,0.84)'}
                      fontSize="9.5"
                      fontWeight="700"
                      fontStyle="italic"
                    >
                      {tk.idx}
                    </text>
                  </g>
                ))}

                {/* Inner Semicircular Assist Indicators: LC · TCR · ABS (Exact Forza Horizon 6 detail!) */}
                <g opacity="0.92">
                  <text
                    x={TACH_CX - 28}
                    y={TACH_CY - 22}
                    textAnchor="middle"
                    fill={lcActive ? '#38bdf8' : 'rgba(255,255,255,0.36)'}
                    fontSize="7.5"
                    fontWeight="800"
                    letterSpacing="0.08em"
                  >
                    LC
                  </text>
                  <text
                    x={TACH_CX}
                    y={TACH_CY - 30}
                    textAnchor="middle"
                    fill={tcrActive ? '#fbbf24' : 'rgba(255,255,255,0.36)'}
                    fontSize="7.5"
                    fontWeight="800"
                    letterSpacing="0.08em"
                  >
                    TCR
                  </text>
                  <text
                    x={TACH_CX + 28}
                    y={TACH_CY - 22}
                    textAnchor="middle"
                    fill={absActive ? '#fb7185' : 'rgba(255,255,255,0.36)'}
                    fontSize="7.5"
                    fontWeight="800"
                    letterSpacing="0.08em"
                  >
                    ABS
                  </text>
                </g>

                {/* Razor-Sharp Rotating White Tachometer Needle */}
                <line
                  x1={needleInner.x}
                  y1={needleInner.y}
                  x2={needleTip.x}
                  y2={needleTip.y}
                  stroke="#ffffff"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                />

                {/* Centered Forza Circular Gear Ring */}
                <circle
                  cx={TACH_CX}
                  cy={TACH_CY}
                  r="17"
                  fill="rgba(8, 12, 20, 0.56)"
                  stroke={
                    hud.gear === 'R'
                      ? '#f87171'
                      : rpmRatio > 0.85
                        ? '#ff2468'
                        : 'rgba(255,255,255,0.72)'
                  }
                  strokeWidth="1.5"
                />
                <text
                  x={TACH_CX}
                  y={TACH_CY + 6}
                  textAnchor="middle"
                  fill={hud.gear === 'R' ? '#fca5a5' : '#ffffff'}
                  fontSize="17"
                  fontWeight="800"
                  fontFamily="var(--font-display), sans-serif"
                >
                  {hud.gear}
                </text>
              </svg>

              {/* Nestled Lower-Right Forza Horizon 6 Italic Speed Readout with Ghosted Leading Zeros */}
              <div className="absolute right-0 bottom-1.5 flex flex-col items-end pointer-events-none">
                <span className="text-[11px] font-bold italic tracking-[0.14em] uppercase text-white/88 leading-none mb-0.5 pr-0.5">
                  KM/H
                </span>
                <div
                  className={`font-display italic font-black leading-[0.88] tracking-tight font-telemetry whitespace-nowrap ${
                    rawSpeed >= 10000
                      ? 'text-[30px] sm:text-[34px]'
                      : rawSpeed >= 1000
                        ? 'text-[36px] sm:text-[42px]'
                        : 'text-[46px] sm:text-[54px]'
                  }`}
                  data-testid="speed-readout"
                >
                  {ghostZeros && <span className="text-white/28">{ghostZeros}</span>}
                  <span className="text-white">{activeDigits}</span>
                </div>
              </div>
            </div>

            {/* Frameless Micro-Status & Active Aero Line Directly Below Dial */}
            <div className="flex items-center justify-end gap-2.5 pr-1 text-[10px] font-telemetry font-bold tracking-[0.12em] uppercase drop-shadow-[0_1px_5px_rgba(0,0,0,0.95)]">
              <span
                className={
                  hud.mach >= 1.0
                    ? 'text-cyan-300'
                    : hud.isDrifting
                      ? 'text-amber-300'
                      : hud.boostActive
                        ? 'text-pink-300'
                        : 'text-white/80'
                }
                data-testid="mach-readout"
              >
                {hud.mach >= 1.0
                  ? `MACH ${hud.mach.toFixed(1)}`
                  : hud.isDrifting
                    ? `DRIFT ${hud.driftAngleDeg}°`
                    : hud.boostActive
                      ? 'IPAS BOOST'
                      : 'P1 GTR'}
              </span>
              <span className="text-white/35">·</span>
              <span className="text-white/75">WING {hud.wingAngleDeg}°</span>
              <span className="text-white/35">·</span>
              <span className={brakePct > 35 ? 'text-rose-400' : 'text-white/75'}>
                BRK {brakePct}%
              </span>
            </div>
          </div>
        </div>

        {/* Touch Pedals: STRICTLY touchscreen devices only (pointer:coarse) — NEVER clutters desktop! */}
        <div className="hidden [@media(pointer:coarse)]:flex items-end justify-between w-full pointer-events-auto pt-1">
          <div className="flex items-center gap-2">
            <button
              type="button"
              tabIndex={-1}
              aria-label="Steer Left"
              onPointerDown={() => onTouchInput({ steer: 1 })}
              onPointerUp={() => onTouchInput({ steer: 0 })}
              onPointerLeave={() => onTouchInput({ steer: 0 })}
              onPointerCancel={() => onTouchInput({ steer: 0 })}
              className="w-13 h-13 rounded-full bg-black/55 active:bg-cyan-500/40 border border-white/25 text-white font-display text-lg font-bold flex items-center justify-center"
            >
              ◀
            </button>
            <button
              type="button"
              tabIndex={-1}
              aria-label="Steer Right"
              onPointerDown={() => onTouchInput({ steer: -1 })}
              onPointerUp={() => onTouchInput({ steer: 0 })}
              onPointerLeave={() => onTouchInput({ steer: 0 })}
              onPointerCancel={() => onTouchInput({ steer: 0 })}
              className="w-13 h-13 rounded-full bg-black/55 active:bg-cyan-500/40 border border-white/25 text-white font-display text-lg font-bold flex items-center justify-center"
            >
              ▶
            </button>
          </div>

          <div className="flex items-end gap-1.5">
            <button
              type="button"
              tabIndex={-1}
              aria-label="Drift Handbrake"
              onPointerDown={() => onTouchInput({ handbrake: true })}
              onPointerUp={() => onTouchInput({ handbrake: false })}
              onPointerLeave={() => onTouchInput({ handbrake: false })}
              onPointerCancel={() => onTouchInput({ handbrake: false })}
              className="h-12 px-3 rounded-full bg-black/55 active:bg-cyan-500/45 border border-cyan-300/45 text-cyan-200 font-display text-[11px] font-bold uppercase whitespace-nowrap"
            >
              Drift
            </button>
            <button
              type="button"
              tabIndex={-1}
              aria-label="Brake"
              onPointerDown={() => onTouchInput({ brake: 1 })}
              onPointerUp={() => onTouchInput({ brake: 0 })}
              onPointerLeave={() => onTouchInput({ brake: 0 })}
              onPointerCancel={() => onTouchInput({ brake: 0 })}
              className="h-12 px-3 rounded-full bg-black/55 active:bg-rose-500/45 border border-rose-400/45 text-rose-200 font-display text-[11px] font-bold uppercase whitespace-nowrap"
            >
              Brk
            </button>
            <button
              type="button"
              tabIndex={-1}
              aria-label="Mach 100 Boost"
              onPointerDown={() => onTouchInput({ boost: true, throttle: 1 })}
              onPointerUp={() => onTouchInput({ boost: false, throttle: 0 })}
              onPointerLeave={() => onTouchInput({ boost: false, throttle: 0 })}
              onPointerCancel={() => onTouchInput({ boost: false, throttle: 0 })}
              className="h-12 px-2.5 rounded-full bg-[#ff2468]/70 active:bg-[#ff2468] border border-pink-300/50 text-white font-display text-[11px] font-bold uppercase whitespace-nowrap"
            >
              Mach
            </button>
            <button
              type="button"
              tabIndex={-1}
              aria-label="Accelerate"
              onPointerDown={() => onTouchInput({ throttle: 1 })}
              onPointerUp={() => onTouchInput({ throttle: 0 })}
              onPointerLeave={() => onTouchInput({ throttle: 0 })}
              onPointerCancel={() => onTouchInput({ throttle: 0 })}
              className="h-14 px-4 rounded-full bg-white/90 active:bg-white text-zinc-950 font-display text-xs font-extrabold uppercase whitespace-nowrap"
            >
              Gas
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
