import React from 'react';
import {
  ArrowRight,
  CarFront,
  Eye,
  Moon,
  Play,
  RotateCcw,
  Sun,
  Sunrise,
  Sunset,
  Trophy,
  Truck,
  User,
} from 'lucide-react';
import {
  GamePhase,
  RaceSummary,
  TimeOfDay,
  TrackMode,
  TrafficMode,
} from '../game/types';
import { formatLapTime } from './RacingHud';

interface StatusModalProps {
  phase: GamePhase;
  trackMode: TrackMode;
  timeOfDay: TimeOfDay;
  trafficMode: TrafficMode;
  summary: RaceSummary | null;
  onResume: () => void;
  onRestart: () => void;
  onNextChapter: () => void;
  onInspect: () => void;
  onSelectTrackMode: (mode: TrackMode) => void;
  onSetTimeOfDay: (tod: TimeOfDay) => void;
  onSetTrafficMode: (mode: TrafficMode) => void;
}

export const StatusModal: React.FC<StatusModalProps> = ({
  phase,
  trackMode,
  timeOfDay,
  trafficMode,
  summary,
  onResume,
  onRestart,
  onNextChapter,
  onInspect,
  onSelectTrackMode,
  onSetTimeOfDay,
  onSetTrafficMode,
}) => {
  if (phase !== 'paused' && phase !== 'gameover') return null;

  const isFinish = phase === 'gameover';
  const isChapterWin = Boolean(isFinish && summary?.chapterCompleted);

  return (
    <div className="fixed inset-0 z-30 bg-[#07080f]/75 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isFinish ? 'Session Complete' : 'Session Paused'}
        className="w-full max-w-md rounded-xl bg-[#0e111b] border border-white/15 p-6 shadow-2xl"
      >
        <div className="flex items-center gap-2 text-xs font-semibold tracking-[0.2em] uppercase text-amber-400">
          {isChapterWin && <Trophy className="w-4 h-4 text-emerald-400" />}
          <span>
            {isChapterWin
              ? 'Pacific Apex · Chapter Complete'
              : isFinish
                ? 'Checkered Flag · Run Complete'
                : 'Session Paused'}
          </span>
        </div>
        <h2 className="font-display text-3xl font-bold text-white mt-1">
          {isChapterWin
            ? summary?.chapterTitle ?? 'Chapter Cleared'
            : isFinish
              ? 'Coastal Run Complete'
              : 'Neon Coastline'}
        </h2>

        {isFinish && summary && (
          <div className="grid grid-cols-2 gap-3 mt-5">
            <div className="rounded-lg bg-white/5 border border-white/10 p-3">
              <div className="text-[11px] uppercase tracking-wider text-zinc-400">Total Time</div>
              <div className="font-telemetry text-xl font-bold text-white mt-0.5">
                {formatLapTime(summary.totalTimeSec)}
              </div>
            </div>
            <div className="rounded-lg bg-white/5 border border-white/10 p-3">
              <div className="text-[11px] uppercase tracking-wider text-zinc-400">Top Speed</div>
              <div className="font-telemetry text-xl font-bold text-cyan-300 mt-0.5">
                {summary.topSpeedKmh.toLocaleString()} km/h
              </div>
            </div>
            <div className="rounded-lg bg-white/5 border border-white/10 p-3">
              <div className="text-[11px] uppercase tracking-wider text-zinc-400">Drift Score</div>
              <div className="font-telemetry text-xl font-bold text-white mt-0.5">
                {summary.driftScore.toLocaleString()}
              </div>
            </div>
            <div className="rounded-lg bg-white/5 border border-white/10 p-3">
              <div className="text-[11px] uppercase tracking-wider text-zinc-400">Overtakes</div>
              <div className="font-telemetry text-xl font-bold text-amber-300 mt-0.5">
                {summary.overtakes}
              </div>
            </div>
          </div>
        )}

        {/* Live Time of Day Switcher */}
        <div className="mt-5">
          <div className="text-[11px] uppercase tracking-wider text-zinc-400 mb-2">
            Time of Day
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {(
              [
                { id: 'morning', label: 'Morning', icon: <Sunrise className="w-3.5 h-3.5" /> },
                { id: 'noon', label: 'Noon', icon: <Sun className="w-3.5 h-3.5" /> },
                { id: 'sunset', label: 'Sunset', icon: <Sunset className="w-3.5 h-3.5" /> },
                { id: 'night', label: 'Night', icon: <Moon className="w-3.5 h-3.5" /> },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onSetTimeOfDay(opt.id)}
                className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-semibold tracking-wide transition-colors cursor-pointer border ${
                  timeOfDay === opt.id
                    ? 'bg-sky-400/20 text-sky-100 border-sky-400/60'
                    : 'bg-white/5 text-zinc-300 border-white/10 hover:bg-white/10 hover:text-white'
                }`}
              >
                {opt.icon}
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Route Toggle */}
        <div className="mt-3.5">
          <div className="text-[11px] uppercase tracking-wider text-zinc-400 mb-2">
            Pacific Zone
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onSelectTrackMode('openworld')}
              className={`px-2.5 py-2 rounded-lg text-xs font-semibold tracking-wide transition-colors cursor-pointer border ${
                trackMode === 'openworld'
                  ? 'bg-emerald-400/22 text-emerald-100 border-emerald-400/65'
                  : 'bg-white/5 text-zinc-300 border-white/10 hover:bg-white/10 hover:text-white'
              }`}
            >
              Open World Island
            </button>
            <button
              type="button"
              onClick={() => onSelectTrackMode('circuit')}
              className={`px-2.5 py-2 rounded-lg text-xs font-semibold tracking-wide transition-colors cursor-pointer border ${
                trackMode === 'circuit'
                  ? 'bg-cyan-400/20 text-cyan-200 border-cyan-400/55'
                  : 'bg-white/5 text-zinc-300 border-white/10 hover:bg-white/10 hover:text-white'
              }`}
            >
              Coastal Circuit
            </button>
            <button
              type="button"
              onClick={() => onSelectTrackMode('straight')}
              className={`px-2.5 py-2 rounded-lg text-xs font-semibold tracking-wide transition-colors cursor-pointer border ${
                trackMode === 'straight'
                  ? 'bg-[#ff6b2b]/25 text-amber-200 border-[#ff6b2b]/65'
                  : 'bg-white/5 text-zinc-300 border-white/10 hover:bg-white/10 hover:text-white'
              }`}
            >
              Straight Hwy
            </button>
            <button
              type="button"
              onClick={() => onSelectTrackMode('freeroam')}
              className={`px-2.5 py-2 rounded-lg text-xs font-semibold tracking-wide transition-colors cursor-pointer border ${
                trackMode === 'freeroam'
                  ? 'bg-violet-500/25 text-violet-200 border-violet-400/65'
                  : 'bg-white/5 text-zinc-300 border-white/10 hover:bg-white/10 hover:text-white'
              }`}
            >
              Drift Park
            </button>
          </div>
        </div>

        {/* 3-Mode Traffic Toggle: Highway Trucks vs McLaren Rivals vs Solo */}
        <div className="mt-3.5">
          <div className="text-[11px] uppercase tracking-wider text-zinc-400 mb-2">
            Traffic & Competitors
          </div>
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => onSetTrafficMode('traffic')}
              className={`inline-flex items-center justify-center gap-1 px-2 py-2 rounded-lg text-xs font-semibold tracking-wide transition-colors cursor-pointer border ${
                trafficMode === 'traffic'
                  ? 'bg-amber-400/20 text-amber-100 border-amber-400/60'
                  : 'bg-white/5 text-zinc-300 border-white/10 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Truck className="w-3.5 h-3.5" />
              Trucks
            </button>
            <button
              type="button"
              onClick={() => onSetTrafficMode('rivals')}
              className={`inline-flex items-center justify-center gap-1 px-2 py-2 rounded-lg text-xs font-semibold tracking-wide transition-colors cursor-pointer border ${
                trafficMode === 'rivals'
                  ? 'bg-cyan-400/20 text-cyan-200 border-cyan-400/55'
                  : 'bg-white/5 text-zinc-300 border-white/10 hover:bg-white/10 hover:text-white'
              }`}
            >
              <CarFront className="w-3.5 h-3.5" />
              Rivals
            </button>
            <button
              type="button"
              onClick={() => onSetTrafficMode('solo')}
              className={`inline-flex items-center justify-center gap-1 px-2 py-2 rounded-lg text-xs font-semibold tracking-wide transition-colors cursor-pointer border ${
                trafficMode === 'solo'
                  ? 'bg-emerald-400/20 text-emerald-200 border-emerald-400/55'
                  : 'bg-white/5 text-zinc-300 border-white/10 hover:bg-white/10 hover:text-white'
              }`}
            >
              <User className="w-3.5 h-3.5" />
              Solo
            </button>
          </div>
        </div>

        <div className="mt-5 flex flex-col gap-2.5">
          {!isFinish ? (
            <button
              type="button"
              onClick={onResume}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-lg bg-[#ff6b2b] hover:bg-[#ff7e46] text-zinc-950 font-display font-bold text-sm tracking-wider uppercase cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current" />
              Resume Drive
            </button>
          ) : isChapterWin && summary?.hasNextChapter ? (
            <button
              type="button"
              data-start="true"
              onClick={onNextChapter}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-zinc-950 font-display font-bold text-sm tracking-wider uppercase cursor-pointer"
            >
              Next Chapter
              <ArrowRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              data-start="true"
              onClick={onRestart}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-lg bg-[#ff6b2b] hover:bg-[#ff7e46] text-zinc-950 font-display font-bold text-sm tracking-wider uppercase cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              Drive Again
            </button>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            {(!isFinish || (isChapterWin && summary?.hasNextChapter)) && (
              <button
                type="button"
                onClick={onRestart}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-white/8 hover:bg-white/14 text-zinc-100 font-display font-semibold text-xs tracking-wider uppercase cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Replay
              </button>
            )}
            <button
              type="button"
              onClick={onInspect}
              className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-white/8 hover:bg-white/14 text-zinc-100 font-display font-semibold text-xs tracking-wider uppercase cursor-pointer ${
                isFinish && !(isChapterWin && summary?.hasNextChapter) ? 'col-span-2' : ''
              }`}
            >
              <Eye className="w-3.5 h-3.5 text-cyan-400" />
              Showroom
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
