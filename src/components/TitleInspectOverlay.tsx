import React, { useState } from 'react';
import {
  BookOpen,
  CarFront,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Eye,
  Flame,
  Moon,
  Play,
  Sparkles,
  Sun,
  Sunrise,
  Sunset,
  Truck,
  User,
  Wind,
} from 'lucide-react';
import { STORY_CHAPTERS } from '../game/storyCampaign';
import {
  GamePhase,
  InspectFocus,
  InspectState,
  PaintFinish,
  PlayMode,
  StoryMissionHud,
  TimeOfDay,
  TrackMode,
  TrafficMode,
} from '../game/types';

interface TitleInspectOverlayProps {
  phase: GamePhase;
  playMode: PlayMode;
  trackMode: TrackMode;
  timeOfDay: TimeOfDay;
  trafficMode: TrafficMode;
  story: StoryMissionHud;
  modelLoaded: boolean;
  loadProgress: number;
  inspectState: InspectState;
  onStartDrive: () => void;
  onLaunchStoryChapter: (index: number) => void;
  onSetPlayMode: (mode: PlayMode) => void;
  onSelectStoryChapter: (index: number) => void;
  onEnterInspect: () => void;
  onUpdateInspect: (patch: Partial<InspectState>) => void;
  onSelectTrackMode: (mode: TrackMode) => void;
  onSetTimeOfDay: (tod: TimeOfDay) => void;
  onSetTrafficMode: (mode: TrafficMode) => void;
}

const FOCUS_OPTIONS: Array<{ id: InspectFocus; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'carbon', label: 'Carbon Body' },
  { id: 'wing', label: 'Active Wing' },
  { id: 'doors', label: 'Dihedral Doors' },
  { id: 'brakes', label: 'Brake Discs' },
];

const FINISH_OPTIONS: Array<{ id: PaintFinish; label: string; swatch: string }> = [
  { id: 'red', label: 'Corsa Red', swatch: '#c81022' },
  { id: 'volcano', label: 'Volcano', swatch: '#ea580c' },
  { id: 'white', label: 'Glacier', swatch: '#ebeef4' },
  { id: 'cobalt', label: 'Cobalt', swatch: '#0c58c4' },
  { id: 'emerald', label: 'Racing Green', swatch: '#0a5836' },
  { id: 'amethyst', label: 'Amethyst', swatch: '#5b21b6' },
  { id: 'carbon', label: 'Carbon', swatch: '#272a34' },
];

const TIME_OPTIONS: Array<{ id: TimeOfDay; label: string; icon: React.ReactNode }> = [
  { id: 'morning', label: 'Morning', icon: <Sunrise className="w-3.5 h-3.5" /> },
  { id: 'noon', label: 'Noon', icon: <Sun className="w-3.5 h-3.5" /> },
  { id: 'sunset', label: 'Sunset', icon: <Sunset className="w-3.5 h-3.5" /> },
  { id: 'night', label: 'Night', icon: <Moon className="w-3.5 h-3.5" /> },
];

const TRACK_LABELS: Record<TrackMode, string> = {
  openworld: 'Open World Island',
  circuit: 'Coastal Circuit',
  straight: 'Straight Highway',
  freeroam: 'Drift Park',
};

const TRAFFIC_LABELS: Record<TrafficMode, string> = {
  traffic: 'Highway + Trucks',
  rivals: 'McLaren Rivals',
  solo: 'Solo Road',
};

const TOD_LABELS: Record<TimeOfDay, string> = {
  morning: 'Morning Sun',
  noon: 'Midday Noon',
  sunset: 'Golden Hour',
  night: 'Midnight',
};

export const TitleInspectOverlay: React.FC<TitleInspectOverlayProps> = ({
  phase,
  playMode,
  trackMode,
  timeOfDay,
  trafficMode,
  story,
  modelLoaded,
  loadProgress,
  inspectState,
  onStartDrive,
  onLaunchStoryChapter,
  onSetPlayMode,
  onSelectStoryChapter,
  onEnterInspect,
  onUpdateInspect,
  onSelectTrackMode,
  onSetTimeOfDay,
  onSetTrafficMode,
}) => {
  const [dockCollapsed, setDockCollapsed] = useState(false);

  if (phase !== 'title' && phase !== 'inspect') return null;

  if (phase === 'title') {
    const activeChapter = STORY_CHAPTERS[story.chapterIndex] ?? STORY_CHAPTERS[0];
    const completedSet = new Set(story.completedChapters);

    return (
      <div className="fixed inset-0 z-20 pointer-events-none flex flex-col justify-between p-5 sm:p-8">
        {/* Top-Left Forza Horizon / Gran Turismo Command Deck (leaves >65% of live 3D car & ocean open) */}
        <div className="w-full max-w-[446px] pointer-events-auto">
          {/* Brand Header */}
          <div className="flex items-center gap-3 mb-1.5">
            <svg
              width="36"
              height="18"
              viewBox="0 0 38 20"
              fill="none"
              aria-hidden="true"
              className="shrink-0 drop-shadow"
            >
              <path
                d="M2 16C9 4 21 1 36 3C26 6 20 11 16 17C12 13 7 13 2 16Z"
                fill="#ff6b2b"
              />
              <path
                d="M17 17C21 10 27 7 35 6C29 9 25 13 22 18L17 17Z"
                fill="#22e8ff"
              />
            </svg>
            <span className="text-[11px] font-semibold tracking-[0.22em] uppercase text-white/95 hud-text-shadow">
              McLaren P1 GTR · Pacific Apex Edition
            </span>
          </div>

          <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-white leading-[1.02] hud-text-shadow">
            Neon Coastline
          </h1>

          {/* Main Frosted Dark Glass Command Card (High-contrast over Morning Blue Sky AND Midnight Night!) */}
          <div className="mt-4 rounded-xl bg-[#090c14]/84 border border-white/15 shadow-2xl overflow-hidden">
            {/* 2-Tab Mode Switcher: Story Campaign vs Open World */}
            <div className="grid grid-cols-2 border-b border-white/10 bg-[#05070d]/70">
              <button
                type="button"
                data-playmode="story"
                aria-pressed={playMode === 'story'}
                onClick={() => onSetPlayMode('story')}
                className={`flex items-center justify-center gap-2 py-2.5 text-xs font-display font-bold tracking-[0.12em] uppercase transition-colors cursor-pointer ${
                  playMode === 'story'
                    ? 'bg-[#ff6b2b]/18 text-white border-b-2 border-[#ff6b2b]'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/5 border-b-2 border-transparent'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5 text-[#ff8b54]" />
                Story Campaign
              </button>
              <button
                type="button"
                data-playmode="freedrive"
                aria-pressed={playMode === 'freedrive'}
                onClick={() => onSetPlayMode('freedrive')}
                className={`flex items-center justify-center gap-2 py-2.5 text-xs font-display font-bold tracking-[0.12em] uppercase transition-colors cursor-pointer ${
                  playMode === 'freedrive'
                    ? 'bg-cyan-400/18 text-white border-b-2 border-cyan-400'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/5 border-b-2 border-transparent'
                }`}
              >
                <Compass className="w-3.5 h-3.5 text-cyan-400" />
                Open World
              </button>
            </div>

            <div className="p-4">
              {playMode === 'story' ? (
                <>
                  {/* Chapter Selector Rail (01 - 05) */}
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <span className="text-[10px] font-semibold tracking-[0.18em] uppercase text-zinc-400">
                      Pacific Apex Chapters
                    </span>
                    <span className="font-telemetry text-[11px] font-semibold text-emerald-300">
                      {story.completedChapters.length} / {STORY_CHAPTERS.length} Cleared
                    </span>
                  </div>

                  <div className="grid grid-cols-5 gap-1.5 mb-3.5">
                    {STORY_CHAPTERS.map((ch) => {
                      const active = ch.index === activeChapter.index;
                      const done = completedSet.has(ch.index);
                      return (
                        <button
                          key={ch.code}
                          type="button"
                          data-chapter={ch.index + 1}
                          aria-pressed={active}
                          onClick={() => onSelectStoryChapter(ch.index)}
                          className={`relative py-1.5 rounded-md font-telemetry text-xs font-bold transition-colors cursor-pointer border flex items-center justify-center gap-1 ${
                            active
                              ? 'bg-[#ff6b2b] text-zinc-950 border-[#ff8b54] shadow'
                              : done
                                ? 'bg-emerald-500/18 text-emerald-200 border-emerald-400/45 hover:bg-emerald-500/28'
                                : 'bg-white/6 text-zinc-300 border-white/10 hover:bg-white/12 hover:text-white'
                          }`}
                        >
                          <span>0{ch.index + 1}</span>
                          {done && <Check className="w-3 h-3 stroke-[2.8]" />}
                        </button>
                      );
                    })}
                  </div>

                  {/* Active Chapter Dossier */}
                  <div className="rounded-lg bg-white/[0.04] border border-white/10 p-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-telemetry text-[11px] font-bold tracking-wider uppercase text-[#ff8b54]">
                        {activeChapter.code}
                      </span>
                      <span className="text-[11px] text-zinc-400 truncate">
                        {activeChapter.location}
                      </span>
                    </div>

                    <div className="font-display text-xl font-bold text-white mt-0.5 leading-snug">
                      {activeChapter.title}
                    </div>

                    <p className="text-xs text-zinc-300 leading-relaxed mt-1.5">
                      {activeChapter.briefing}
                    </p>

                    {/* Environment Summary Strip */}
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] font-medium">
                      <span className="px-2 py-0.5 rounded bg-sky-400/15 border border-sky-400/35 text-sky-200">
                        {TOD_LABELS[activeChapter.timeOfDay]}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-white/8 border border-white/15 text-zinc-200">
                        {TRACK_LABELS[activeChapter.trackMode]}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-amber-400/15 border border-amber-400/35 text-amber-200">
                        {TRAFFIC_LABELS[activeChapter.trafficMode]}
                      </span>
                    </div>

                    <div className="mt-2.5 pt-2 border-t border-white/10 flex items-center justify-between gap-2 text-xs">
                      <span className="text-[10px] uppercase tracking-wider font-semibold text-zinc-400">
                        Objective
                      </span>
                      <span className="font-semibold text-cyan-300 text-right">
                        {activeChapter.objectiveText}
                      </span>
                    </div>
                  </div>
                </>
              ) : (
                <div className="space-y-3">
                  {/* Time of Day Selector */}
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-400 mb-1.5">
                      Time of Day
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {TIME_OPTIONS.map((opt) => {
                        const active = timeOfDay === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            data-tod={opt.id}
                            aria-pressed={active}
                            onClick={() => onSetTimeOfDay(opt.id)}
                            className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-xs font-semibold transition-colors cursor-pointer border ${
                              active
                                ? opt.id === 'morning'
                                  ? 'bg-sky-400/22 text-sky-100 border-sky-300/65'
                                  : opt.id === 'sunset'
                                    ? 'bg-amber-500/25 text-amber-100 border-amber-400/65'
                                    : 'bg-indigo-500/28 text-indigo-100 border-indigo-400/65'
                                : 'bg-white/6 text-zinc-300 border-white/10 hover:bg-white/12 hover:text-white'
                            }`}
                          >
                            {opt.icon}
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Open World Zone Selector */}
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-400 mb-1.5">
                      Pacific Zone
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(
                        [
                          { id: 'openworld', label: 'Open World Island', sub: 'City · Jungle · Terrain' },
                          { id: 'circuit', label: 'Coastal Circuit', sub: 'Cliffside Highway Loop' },
                          { id: 'straight', label: 'Straight Hwy', sub: 'Mach 100 Top-Speed Run' },
                          { id: 'freeroam', label: 'Drift Park', sub: 'Proving Ground Arena' },
                        ] as const
                      ).map((opt) => {
                        const active = trackMode === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            data-track={opt.id}
                            aria-pressed={active}
                            onClick={() => onSelectTrackMode(opt.id)}
                            className={`text-left py-1.5 px-2.5 rounded-md transition-colors cursor-pointer border ${
                              active
                                ? opt.id === 'openworld'
                                  ? 'bg-emerald-400/22 text-emerald-100 border-emerald-400/70'
                                  : 'bg-cyan-400/22 text-cyan-100 border-cyan-400/65'
                                : 'bg-white/6 text-zinc-300 border-white/10 hover:bg-white/12 hover:text-white'
                            }`}
                          >
                            <div className="text-xs font-semibold leading-tight whitespace-nowrap">
                              {opt.label}
                            </div>
                            <div className="text-[10px] text-zinc-400 leading-tight mt-0.5 truncate">
                              {opt.sub}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Highway Traffic / Semi-Trucks / Rivals / Solo Selector */}
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-400 mb-1.5">
                      Traffic & Competitors
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          {
                            id: 'traffic',
                            label: 'Trucks + Cars',
                            icon: <Truck className="w-3.5 h-3.5" />,
                          },
                          {
                            id: 'rivals',
                            label: 'Rivals',
                            icon: <CarFront className="w-3.5 h-3.5" />,
                          },
                          {
                            id: 'solo',
                            label: 'Solo',
                            icon: <User className="w-3.5 h-3.5" />,
                          },
                        ] as const
                      ).map((opt) => {
                        const active = trafficMode === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            data-traffic={opt.id}
                            aria-pressed={active}
                            onClick={() => onSetTrafficMode(opt.id)}
                            className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-xs font-semibold transition-colors cursor-pointer border whitespace-nowrap ${
                              active
                                ? opt.id === 'solo'
                                  ? 'bg-emerald-400/22 text-emerald-100 border-emerald-400/65'
                                  : opt.id === 'traffic'
                                    ? 'bg-amber-400/22 text-amber-100 border-amber-400/65'
                                    : 'bg-[#ff6b2b]/25 text-orange-100 border-[#ff6b2b]/65'
                                : 'bg-white/6 text-zinc-300 border-white/10 hover:bg-white/12 hover:text-white'
                            }`}
                          >
                            {opt.icon}
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* Paint Swatches Row */}
              <div className="mt-3.5 pt-3 border-t border-white/10 flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-zinc-400">
                  McLaren Finish
                </span>
                <div className="flex items-center gap-2">
                  {FINISH_OPTIONS.map((fin) => {
                    const active = inspectState.paintFinish === fin.id;
                    return (
                      <button
                        key={fin.id}
                        type="button"
                        title={fin.label}
                        aria-label={`Select ${fin.label} McLaren paint`}
                        onClick={() => onUpdateInspect({ paintFinish: fin.id })}
                        className={`w-5 h-5 rounded-full transition-transform cursor-pointer border-2 ${
                          active
                            ? 'border-white scale-115 shadow-lg'
                            : 'border-white/35 hover:border-white/80 hover:scale-105'
                        }`}
                        style={{ backgroundColor: fin.swatch }}
                      />
                    );
                  })}
                </div>
              </div>

              {/* Primary Action Buttons */}
              <div className="mt-4 flex items-center gap-2.5">
                <button
                  type="button"
                  data-start="true"
                  onClick={() => {
                    if (playMode === 'story') {
                      onLaunchStoryChapter(activeChapter.index);
                    } else {
                      onStartDrive();
                    }
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#ff6b2b] hover:bg-[#ff7d45] active:scale-[0.99] text-zinc-950 font-display font-bold text-sm tracking-wider uppercase transition-colors cursor-pointer shadow-lg whitespace-nowrap"
                >
                  <Play className="w-4 h-4 fill-current" />
                  {playMode === 'story' ? `Launch ${activeChapter.code}` : 'Drive Open World'}
                </button>

                <button
                  type="button"
                  onClick={onEnterInspect}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-white/8 hover:bg-white/14 border border-white/15 text-zinc-100 font-display font-semibold text-xs tracking-wider uppercase transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Eye className="w-4 h-4 text-cyan-400" />
                  Showroom
                </button>
              </div>
            </div>
          </div>

          {!modelLoaded && loadProgress < 100 && (
            <div className="mt-3 max-w-xs rounded-lg bg-[#090c14]/78 border border-white/12 px-3 py-2">
              <div className="flex justify-between text-xs text-zinc-200 mb-1">
                <span>Loading McLaren P1 GTR</span>
                <span className="font-telemetry">{loadProgress}%</span>
              </div>
              <div className="h-1 w-full bg-white/15 rounded-full overflow-hidden">
                <div
                  className="h-full bg-cyan-400 transition-all duration-150"
                  style={{ width: `${Math.max(8, loadProgress)}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Bottom Control Hint Bar */}
        <div className="flex justify-center">
          <div className="px-4 py-1.5 rounded-lg bg-[#090c14]/82 border border-white/12 text-center text-xs text-zinc-200 tracking-wide">
            WASD / Arrows Drive · Space Drift Smoke · Shift Mach Boost · N Morning/Sunset/Night · T Traffic/Trucks · C Camera · R Reset
          </div>
        </div>
      </div>
    );
  }

  // Showroom Inspect Mode: unobstructed center viewport + single collapsible bottom dock with Morning/Sunset/Night lighting
  return (
    <div className="fixed inset-0 z-20 pointer-events-none flex flex-col justify-between p-4 sm:p-6">
      <div className="flex items-center justify-between gap-4">
        <div className="pointer-events-auto rounded-lg bg-[#090c14]/78 border border-white/12 px-3.5 py-2">
          <div className="font-display text-base sm:text-lg font-bold text-white tracking-tight">
            McLaren P1 GTR Showroom
          </div>
          <div className="text-[11px] text-zinc-300">
            Drag to orbit · Scroll to zoom · Esc for menu
          </div>
        </div>

        <button
          type="button"
          data-start="true"
          onClick={onStartDrive}
          className="pointer-events-auto inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#ff6b2b] hover:bg-[#ff7d45] text-zinc-950 font-display font-bold text-xs sm:text-sm tracking-wider uppercase transition-colors cursor-pointer whitespace-nowrap shrink-0 shadow-lg"
        >
          <Play className="w-4 h-4 fill-current" />
          Drive Now
        </button>
      </div>

      {/* Unified Collapsible Bottom Control Dock */}
      <div className="flex flex-col items-center w-full">
        <button
          type="button"
          onClick={() => setDockCollapsed((c) => !c)}
          aria-expanded={!dockCollapsed}
          className="pointer-events-auto inline-flex items-center gap-1.5 px-3.5 py-1 rounded-t-lg bg-[#0c0e17]/92 border border-b-0 border-white/15 text-[11px] font-medium text-zinc-200 hover:text-white cursor-pointer"
        >
          {dockCollapsed ? (
            <>
              <ChevronUp className="w-3.5 h-3.5 text-cyan-400" />
              Show Controls
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5 text-cyan-400" />
              Hide Controls
            </>
          )}
        </button>

        {!dockCollapsed && (
          <div className="pointer-events-auto w-full max-w-[960px] rounded-xl bg-[#0c0e17]/92 border border-white/15 px-3.5 py-3 flex flex-col gap-2.5 shadow-2xl">
            {/* Row 1: Camera Focus Presets + Lighting Switcher */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {FOCUS_OPTIONS.map((opt) => {
                  const active = inspectState.focus === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        const autoPatch: Partial<InspectState> = { focus: opt.id };
                        if (opt.id === 'doors') autoPatch.doorsOpen = true;
                        if (opt.id === 'wing') autoPatch.wingDeployed = true;
                        if (opt.id === 'brakes') autoPatch.brakeGlowTest = true;
                        onUpdateInspect(autoPatch);
                      }}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-cyan-400/20 text-cyan-200 border border-cyan-400/50'
                          : 'bg-white/5 text-zinc-300 border border-transparent hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {/* Showroom Time of Day Lighting */}
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-zinc-400 mr-0.5">Sky</span>
                {TIME_OPTIONS.map((opt) => {
                  const active = timeOfDay === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onSetTimeOfDay(opt.id)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 border ${
                        active
                          ? 'bg-sky-400/20 text-white border-sky-400/55'
                          : 'bg-white/5 text-zinc-300 border-transparent hover:bg-white/10'
                      }`}
                    >
                      {opt.icon}
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Row 2: Live Articulated Mechanical Toggles + Paint Finishes */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  aria-pressed={inspectState.doorsOpen}
                  onClick={() =>
                    onUpdateInspect({
                      doorsOpen: !inspectState.doorsOpen,
                      focus: !inspectState.doorsOpen ? 'doors' : inspectState.focus,
                    })
                  }
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    inspectState.doorsOpen
                      ? 'bg-[#ff6b2b] text-zinc-950'
                      : 'bg-white/8 text-zinc-200 hover:bg-white/14'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {inspectState.doorsOpen ? 'Close Dihedral Doors' : 'Open Dihedral Doors'}
                </button>

                <button
                  type="button"
                  aria-pressed={inspectState.wingDeployed}
                  onClick={() =>
                    onUpdateInspect({
                      wingDeployed: !inspectState.wingDeployed,
                      focus: !inspectState.wingDeployed ? 'wing' : inspectState.focus,
                    })
                  }
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    inspectState.wingDeployed
                      ? 'bg-cyan-400 text-zinc-950'
                      : 'bg-white/8 text-zinc-200 hover:bg-white/14'
                  }`}
                >
                  <Wind className="w-3.5 h-3.5" />
                  {inspectState.wingDeployed ? 'Stow Active Wing' : 'Deploy Active Wing'}
                </button>

                <button
                  type="button"
                  aria-pressed={inspectState.brakeGlowTest}
                  onClick={() =>
                    onUpdateInspect({
                      brakeGlowTest: !inspectState.brakeGlowTest,
                      focus: !inspectState.brakeGlowTest ? 'brakes' : inspectState.focus,
                    })
                  }
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    inspectState.brakeGlowTest
                      ? 'bg-orange-500 text-zinc-950'
                      : 'bg-white/8 text-zinc-200 hover:bg-white/14'
                  }`}
                >
                  <Flame className="w-3.5 h-3.5" />
                  {inspectState.brakeGlowTest ? 'Cool Brake Discs' : 'Heat Brake Discs'}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {FINISH_OPTIONS.map((fin) => {
                  const active = inspectState.paintFinish === fin.id;
                  return (
                    <button
                      key={fin.id}
                      type="button"
                      title={fin.label}
                      aria-label={`Select ${fin.label} McLaren paint`}
                      onClick={() => onUpdateInspect({ paintFinish: fin.id })}
                      className={`w-5 h-5 rounded-full transition-transform cursor-pointer border-2 ${
                        active
                          ? 'border-white scale-115 shadow-lg'
                          : 'border-white/35 hover:border-white/80'
                      }`}
                      style={{ backgroundColor: fin.swatch }}
                    />
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
