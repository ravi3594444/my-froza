import { useCallback, useEffect, useRef, useState } from 'react';
import { RacingHud } from './components/RacingHud';
import { StatusModal } from './components/StatusModal';
import { TitleInspectOverlay } from './components/TitleInspectOverlay';
import { STORY_CHAPTERS } from './game/storyCampaign';
import {
  ControlInput,
  ControlPresetId,
  DEFAULT_CONTROL_SETTINGS,
  HudSnapshot,
  InspectState,
  OpenWorldBiome,
  PlayMode,
  RaceSummary,
  TimeOfDay,
  TrackMode,
  TrafficMode,
  VehicleControlSettings,
} from './game/types';
import { GameEngine } from './scene/GameEngine';

const FIRST_CH = STORY_CHAPTERS[0];

const INITIAL_HUD: HudSnapshot = {
  phase: 'title',
  playMode: 'story',
  trackMode: FIRST_CH.trackMode,
  timeOfDay: FIRST_CH.timeOfDay,
  trafficMode: FIRST_CH.trafficMode,
  cameraMode: 'chase',
  graphicsQuality: 'ultra',
  controlSettings: DEFAULT_CONTROL_SETTINGS,
  speedKmh: 0,
  mach: 0,
  boostActive: false,
  distanceKm: 0,
  rpm: 1350,
  gear: '1',
  throttle: 0,
  brake: 0,
  isDrifting: false,
  driftAngleDeg: 0,
  driftScore: 0,
  brakeTemp: 0,
  wingAngleDeg: 4,
  suspensionCompression: [0.02, 0.02, 0.02, 0.02],
  lap: 1,
  totalLaps: 3,
  lapTimeSec: 0,
  totalTimeSec: 0,
  bestLapSec: null,
  topSpeedKmh: 0,
  overtakes: 0,
  collisionFlash: 0,
  calloutText: null,
  calloutTone: 'cyan',
  playerX: 0,
  playerZ: 0,
  playerHeading: 0,
  biome: 'city',
  surfaceType: 'asphalt',
  altitudeM: 18,
  isAirborne: false,
  airTimeSec: 0,
  altitudeAglM: 0,
  headlightsOn: true,
  waterRescueFade: 0,
  skillChain: {
    active: false,
    points: 0,
    multiplier: 1,
    bankedTotal: 0,
    idleRatio: 0,
    recentLabel: null,
    status: 'idle',
    statusPoints: 0,
  },
  stuntBanner: null,
  duel: {
    promptAvailable: false,
    active: false,
    targetName: null,
    targetX: 0,
    targetZ: 0,
    distanceM: 0,
    timeLeftSec: 0,
    result: null,
  },
  trafficDots: [],
  trafficEnabled: FIRST_CH.trafficMode !== 'solo',
  audioEnabled: true,
  modelLoaded: false,
  loadProgress: 0,
  paintFinish: 'red',
  story: {
    chapterIndex: FIRST_CH.index,
    chapterCount: STORY_CHAPTERS.length,
    chapterCode: FIRST_CH.code,
    title: FIRST_CH.title,
    location: FIRST_CH.location,
    objectiveText: FIRST_CH.objectiveText,
    progressRatio: 0,
    progressLabel: '0/280 km/h · 0/1 lap',
    completed: false,
    radioSpeaker: null,
    radioLine: null,
    completedChapters: [],
  },
};

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const speedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);

  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [summary, setSummary] = useState<RaceSummary | null>(null);
  const [minimapPath, setMinimapPath] = useState<Array<{ x: number; z: number }>>([]);
  const [trackBounds, setTrackBounds] = useState({
    minX: -100,
    maxX: 500,
    minZ: -300,
    maxZ: 300,
  });
  const [inspectState, setInspectState] = useState<InspectState>({
    focus: 'overview',
    doorsOpen: false,
    wingDeployed: false,
    brakeGlowTest: false,
    paintFinish: 'red',
  });

  const syncMinimapFromEngine = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    setMinimapPath(engine.getMinimapPath());
    setTrackBounds(engine.getTrackBounds());
  }, []);

  // Mount Three.js WebGL engine ONCE in isolated ref container so React HUD updates never reset the canvas
  useEffect(() => {
    const mount = canvasMountRef.current;
    const speedCanvas = speedCanvasRef.current;
    if (!mount || !speedCanvas) return;

    const engine = new GameEngine(
      mount,
      speedCanvas,
      (snapshot) => setHud(snapshot),
      (raceSummary) => setSummary(raceSummary)
    );
    engineRef.current = engine;
    setMinimapPath(engine.getMinimapPath());
    setTrackBounds(engine.getTrackBounds());

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleStartDrive = useCallback(() => {
    setSummary(null);
    engineRef.current?.startDriving(true);
  }, []);

  const handleRestartRace = useCallback(() => {
    setSummary(null);
    engineRef.current?.startDriving(true);
  }, []);

  const handleSetPlayMode = useCallback(
    (mode: PlayMode) => {
      const engine = engineRef.current;
      if (!engine) return;
      setSummary(null);
      engine.setPlayMode(mode);
      syncMinimapFromEngine();
    },
    [syncMinimapFromEngine]
  );

  const handleSelectStoryChapter = useCallback(
    (index: number) => {
      const engine = engineRef.current;
      if (!engine) return;
      setSummary(null);
      engine.selectStoryChapter(index);
      syncMinimapFromEngine();
    },
    [syncMinimapFromEngine]
  );

  const handleLaunchStoryChapter = useCallback(
    (index: number) => {
      const engine = engineRef.current;
      if (!engine) return;
      setSummary(null);
      engine.launchStoryChapter(index);
      syncMinimapFromEngine();
    },
    [syncMinimapFromEngine]
  );

  const handleNextChapter = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const nextIdx = Math.min(STORY_CHAPTERS.length - 1, hud.story.chapterIndex + 1);
    setSummary(null);
    engine.launchStoryChapter(nextIdx);
    syncMinimapFromEngine();
  }, [hud.story.chapterIndex, syncMinimapFromEngine]);

  const handleEnterInspect = useCallback(() => {
    engineRef.current?.enterInspectMode();
  }, []);

  const handleUpdateInspect = useCallback((patch: Partial<InspectState>) => {
    setInspectState((prev) => ({ ...prev, ...patch }));
    engineRef.current?.setInspectState(patch);
  }, []);

  const handleCycleCamera = useCallback(() => {
    engineRef.current?.cycleCameraMode();
  }, []);

  const handleToggleGraphicsQuality = useCallback(() => {
    engineRef.current?.toggleGraphicsQuality();
  }, []);

  const handleUpdateControlSettings = useCallback((patch: Partial<VehicleControlSettings>) => {
    engineRef.current?.setControlSettings(patch);
  }, []);

  const handleApplyControlPreset = useCallback((preset: ControlPresetId) => {
    engineRef.current?.applyControlPreset(preset);
  }, []);

  const handleResetCar = useCallback(() => {
    engineRef.current?.resetCar(false);
  }, []);

  const handleToggleAudio = useCallback(() => {
    engineRef.current?.toggleAudio();
  }, []);

  const handleToggleHeadlights = useCallback(() => {
    engineRef.current?.toggleHeadlights();
  }, []);

  const handleStartRivalDuel = useCallback(() => {
    engineRef.current?.startRivalDuel();
  }, []);

  const handlePause = useCallback(() => {
    engineRef.current?.pauseGame();
  }, []);

  const handleResume = useCallback(() => {
    engineRef.current?.resumeGame();
  }, []);

  const handleTouchInput = useCallback((patch: Partial<ControlInput>) => {
    engineRef.current?.setTouchInput(patch);
  }, []);

  const handleSelectTrackMode = useCallback(
    (mode: TrackMode) => {
      const engine = engineRef.current;
      if (!engine) return;
      setSummary(null);
      engine.setTrackMode(mode);
      syncMinimapFromEngine();
    },
    [syncMinimapFromEngine]
  );

  const handleSetTimeOfDay = useCallback((tod: TimeOfDay) => {
    engineRef.current?.setTimeOfDay(tod);
  }, []);

  const handleCycleTimeOfDay = useCallback(() => {
    engineRef.current?.cycleTimeOfDay();
  }, []);

  const handleSetTrafficMode = useCallback((mode: TrafficMode) => {
    engineRef.current?.setTrafficMode(mode);
  }, []);

  const handleCycleTrafficMode = useCallback(() => {
    engineRef.current?.cycleTrafficMode();
  }, []);

  const handleTeleportBiome = useCallback((biome: OpenWorldBiome) => {
    engineRef.current?.teleportToBiome(biome);
  }, []);

  return (
    <main className="relative w-full h-full overflow-hidden bg-[#09080f]">
      {/* Isolated WebGL canvas mount container */}
      <div
        ref={canvasMountRef}
        className="absolute inset-0 w-full h-full"
        data-testid="webgl-viewport"
      />

      {/* Lightweight peripheral speed motion-blur & impact vignette overlay */}
      <canvas
        ref={speedCanvasRef}
        className="absolute inset-0 w-full h-full pointer-events-none z-10"
        aria-hidden="true"
      />

      {/* Title & Showroom Inspect UI */}
      <TitleInspectOverlay
        phase={hud.phase}
        playMode={hud.playMode}
        trackMode={hud.trackMode}
        timeOfDay={hud.timeOfDay}
        trafficMode={hud.trafficMode}
        story={hud.story}
        modelLoaded={hud.modelLoaded}
        loadProgress={hud.loadProgress}
        inspectState={{ ...inspectState, paintFinish: hud.paintFinish }}
        onStartDrive={handleStartDrive}
        onLaunchStoryChapter={handleLaunchStoryChapter}
        onSetPlayMode={handleSetPlayMode}
        onSelectStoryChapter={handleSelectStoryChapter}
        onEnterInspect={handleEnterInspect}
        onUpdateInspect={handleUpdateInspect}
        onSelectTrackMode={handleSelectTrackMode}
        onSetTimeOfDay={handleSetTimeOfDay}
        onSetTrafficMode={handleSetTrafficMode}
      />

      {/* Live Driving HUD */}
      <RacingHud
        hud={hud}
        minimapPath={minimapPath}
        trackBounds={trackBounds}
        onCycleCamera={handleCycleCamera}
        onToggleGraphicsQuality={handleToggleGraphicsQuality}
        onUpdateControlSettings={handleUpdateControlSettings}
        onApplyControlPreset={handleApplyControlPreset}
        onCycleTimeOfDay={handleCycleTimeOfDay}
        onCycleTrafficMode={handleCycleTrafficMode}
        onTeleportBiome={handleTeleportBiome}
        onResetCar={handleResetCar}
        onToggleAudio={handleToggleAudio}
        onToggleHeadlights={handleToggleHeadlights}
        onStartRivalDuel={handleStartRivalDuel}
        onEnterInspect={handleEnterInspect}
        onPause={handlePause}
        onTouchInput={handleTouchInput}
      />

      {/* Pause & Finish Modals */}
      <StatusModal
        phase={hud.phase}
        trackMode={hud.trackMode}
        timeOfDay={hud.timeOfDay}
        trafficMode={hud.trafficMode}
        summary={summary}
        onResume={handleResume}
        onRestart={handleRestartRace}
        onNextChapter={handleNextChapter}
        onInspect={handleEnterInspect}
        onSelectTrackMode={handleSelectTrackMode}
        onSetTimeOfDay={handleSetTimeOfDay}
        onSetTrafficMode={handleSetTrafficMode}
      />
    </main>
  );
}
