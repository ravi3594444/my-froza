import { PaintFinish, TimeOfDay, TrackMode, TrafficMode } from './types';

export interface StoryChapter {
  index: number;
  code: string;
  title: string;
  location: string;
  briefing: string;
  objectiveText: string;
  trackMode: TrackMode;
  timeOfDay: TimeOfDay;
  trafficMode: TrafficMode;
  recommendedPaint?: PaintFinish;
  speaker: string;
  introLine: string;
  midLine: string;
  completeLine: string;
  targetLaps?: number;
  targetTopSpeedKmh?: number;
  targetOvertakes?: number;
  targetDriftScore?: number;
  targetMach?: number;
}

export interface StoryProgressMetrics {
  completedLaps: number;
  topSpeedKmh: number;
  maxMach: number;
  overtakes: number;
  driftScore: number;
}

export interface StoryEvaluation {
  progressRatio: number;
  progressLabel: string;
  completed: boolean;
}

export const STORY_CHAPTERS: ReadonlyArray<StoryChapter> = [
  {
    index: 0,
    code: 'CH 01',
    title: 'First Light',
    location: 'Big Sur · Pacific Coast Circuit',
    briefing:
      'Morning mist is lifting off Highway 1. Warm the Pirelli slicks, break 280 km/h along the ocean cliff, and post a clean coastal lap.',
    objectiveText: 'Reach 280 km/h & complete 1 lap',
    trackMode: 'circuit',
    timeOfDay: 'morning',
    trafficMode: 'solo',
    speaker: 'ELENA · RACE ENGINEER',
    introLine: 'Sunrise on Highway 1. Tires are cold—build speed through the sweepers and lock in one clean lap.',
    midLine: 'Pace is electric—280 km/h cleared! Bring the P1 GTR across the checkered strip.',
    completeLine: 'Clean shakedown! Telemetry is green across all four corners. Freight corridor opens next.',
    targetLaps: 1,
    targetTopSpeedKmh: 280,
  },
  {
    index: 1,
    code: 'CH 02',
    title: 'Heavy Haul Weave',
    location: 'Hwy 1 · Morning Freight Straightway',
    briefing:
      'Pacific freight rigs and coastal commuters are rolling down the expressway. Slice cleanly past 5 semi-trucks and highway cars at speed.',
    objectiveText: 'Thread past 5 trucks & highway cars',
    trackMode: 'straight',
    timeOfDay: 'morning',
    trafficMode: 'traffic',
    speaker: 'ELENA · RACE ENGINEER',
    introLine: '18-wheelers own the right lanes this morning. Read the gaps, commit early, and clear 5 vehicles.',
    midLine: 'Smooth lane change past that rig—keep your momentum clean, almost there!',
    completeLine: 'Surgical traffic run! Five clean passes through heavy haulers without losing flow.',
    targetOvertakes: 5,
  },
  {
    index: 2,
    code: 'CH 03',
    title: 'White Smoke Syndicate',
    location: 'Golden Hour · Coastal Proving Ground',
    briefing:
      'The sun is dropping over the Pacific Proving Ground. Hold Space to break rear traction and chain 2,200 drift points through billowing white tire smoke.',
    objectiveText: 'Score 2,200 Drift Points in Proving Ground',
    trackMode: 'freeroam',
    timeOfDay: 'sunset',
    trafficMode: 'solo',
    speaker: 'ELENA · RACE ENGINEER',
    introLine: 'Open tarmac, golden hour light. Pitch the rear with Space, counter-steer, and stack 2,200 drift points.',
    midLine: 'Huge angle—the whole proving ground is whiteout smoke! Push to 2,200!',
    completeLine: 'Unbelievable car control! Tires are shredded—time to meet the Midnight Rivals.',
    targetDriftScore: 2200,
  },
  {
    index: 3,
    code: 'CH 04',
    title: 'Midnight Apex',
    location: 'Starlit Pacific · Coastal Circuit',
    briefing:
      'Night falls across Big Sur and a full grid of rival McLaren P1 GTRs is hunting the circuit. Pass 3 rivals under the floodlights and finish a lap.',
    objectiveText: 'Overtake 3 McLaren rivals & complete 1 lap',
    trackMode: 'circuit',
    timeOfDay: 'night',
    trafficMode: 'rivals',
    speaker: 'ELENA · RACE ENGINEER',
    introLine: 'Headlights blazing under the stars. Hunt down 3 rival McLarens and take the checkered flag.',
    midLine: 'Rivals cleared! Keep the carbon brakes glowing into the final hairpin and cross the line.',
    completeLine: 'Midnight Circuit conquered! One final run remains—unrestricted Mach Horizon.',
    targetLaps: 1,
    targetOvertakes: 3,
  },
  {
    index: 4,
    code: 'CH 05',
    title: 'Mach Horizon',
    location: 'Midnight · Pacific Freight Expressway',
    briefing:
      'Unseal the hybrid afterburner on the midnight expressway. Hold Shift to shatter Mach 3.0 while threading past 5 highway rigs and cars.',
    objectiveText: 'Break Mach 3.0 & log 5 highway overtakes',
    trackMode: 'straight',
    timeOfDay: 'night',
    trafficMode: 'traffic',
    speaker: 'ELENA · RACE ENGINEER',
    introLine: 'Limiters off. Hold Shift for Mach Boost, tear through Mach 3.0, and slice past 5 midnight rigs!',
    midLine: 'Sonic boom confirmed! Keep eyes down-range through the tail-light trails!',
    completeLine: 'PACIFIC APEX CHAMPION! You just rewrote the Highway 1 legend at hypersonic speed.',
    targetMach: 3.0,
    targetOvertakes: 5,
  },
];

const STORAGE_STORY_KEY = 'neon_coastline_pacific_apex_completed_v1';

export function loadCompletedChapters(): number[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(STORAGE_STORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((n) => Number(n))
      .filter((n) => Number.isInteger(n) && n >= 0 && n < STORY_CHAPTERS.length);
  } catch {
    return [];
  }
}

export function saveCompletedChapter(index: number): number[] {
  const set = new Set(loadCompletedChapters());
  if (index >= 0 && index < STORY_CHAPTERS.length) {
    set.add(index);
  }
  const arr = Array.from(set).sort((a, b) => a - b);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_STORY_KEY, JSON.stringify(arr));
    }
  } catch {
    // ignore storage quota / sandbox restrictions
  }
  return arr;
}

export function evaluateStoryChapter(
  chapter: StoryChapter,
  metrics: StoryProgressMetrics
): StoryEvaluation {
  const parts: number[] = [];
  const labels: string[] = [];

  if (chapter.targetTopSpeedKmh) {
    const r = Math.min(1, metrics.topSpeedKmh / chapter.targetTopSpeedKmh);
    parts.push(r);
    labels.push(`${Math.min(Math.round(metrics.topSpeedKmh), chapter.targetTopSpeedKmh)}/${chapter.targetTopSpeedKmh} km/h`);
  }
  if (chapter.targetMach) {
    const r = Math.min(1, metrics.maxMach / chapter.targetMach);
    parts.push(r);
    labels.push(`M${Math.min(metrics.maxMach, chapter.targetMach).toFixed(1)}/M${chapter.targetMach.toFixed(1)}`);
  }
  if (chapter.targetOvertakes) {
    const r = Math.min(1, metrics.overtakes / chapter.targetOvertakes);
    parts.push(r);
    labels.push(`${Math.min(metrics.overtakes, chapter.targetOvertakes)}/${chapter.targetOvertakes} passes`);
  }
  if (chapter.targetDriftScore) {
    const r = Math.min(1, metrics.driftScore / chapter.targetDriftScore);
    parts.push(r);
    labels.push(`${Math.min(Math.round(metrics.driftScore), chapter.targetDriftScore).toLocaleString()}/${chapter.targetDriftScore.toLocaleString()} pts`);
  }
  if (chapter.targetLaps) {
    const r = Math.min(1, metrics.completedLaps / chapter.targetLaps);
    parts.push(r);
    labels.push(`${Math.min(metrics.completedLaps, chapter.targetLaps)}/${chapter.targetLaps} lap`);
  }

  const ratio =
    parts.length > 0 ? parts.reduce((acc, v) => acc + v, 0) / parts.length : 1;
  const completed = parts.every((v) => v >= 1);

  return {
    progressRatio: Math.max(0, Math.min(1, ratio)),
    progressLabel: labels.join(' · '),
    completed,
  };
}
