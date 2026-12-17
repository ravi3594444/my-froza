import { CoastalTrack } from './trackMath';
import { ControlInput, OpenWorldBiome, TrackMode, TrafficMode } from './types';
import { VehicleSimulation } from './vehiclePhysics';
import { packPoseIntoBuffer, POSE_STRIDE } from './physicsProtocol';

/**
 * Dedicated 400 Hz Off-Main-Thread Physics Web Worker.
 * Runs fixed-timestep Pacejka tire, suspension, airborne jump, and traffic simulation
 * completely isolated from browser GC/DOM jitter, streaming zero-copy Float64 pose buffers
 * back to the WebGL main thread via Transferable ArrayBuffers (100% iframe compatible!).
 */
const PHYSICS_HZ = 400;
const FIXED_DT = 1 / PHYSICS_HZ;

let track: CoastalTrack | null = null;
let sim: VehicleSimulation | null = null;
let activeDriving = false;
let currentInput: ControlInput = {
  throttle: 0,
  brake: 0,
  steer: 0,
  handbrake: false,
  boost: false,
};

let accumulatorSec = 0;
let lastNowMs = 0;
let loopTimer: ReturnType<typeof setInterval> | null = null;
let prevPose = new Float64Array(POSE_STRIDE);
let currPose = new Float64Array(POSE_STRIDE);

export type WorkerInboundMessage =
  | {
      type: 'init';
      trackMode: TrackMode;
      trafficMode: TrafficMode;
      biome?: OpenWorldBiome | null;
      activeDriving: boolean;
    }
  | { type: 'input'; input: ControlInput; activeDriving: boolean }
  | { type: 'setTrack'; trackMode: TrackMode; trafficMode: TrafficMode; biome?: OpenWorldBiome | null }
  | { type: 'setTrafficMode'; trafficMode: TrafficMode }
  | { type: 'teleportBiome'; biome: OpenWorldBiome }
  | { type: 'reset'; fullRestart: boolean }
  | { type: 'syncFromMain'; posX: number; posY: number; posZ: number; headingYaw: number; activeDriving: boolean };

function ensureLoopRunning(): void {
  if (loopTimer !== null) return;
  lastNowMs = performance.now();
  // 8ms interval (~125 Hz wakeups) executing exact 400 Hz (2.5ms) substeps cleanly without burning 100% CPU
  loopTimer = setInterval(() => {
    if (!sim) return;
    const now = performance.now();
    const elapsed = Math.min(0.05, Math.max(0.001, (now - lastNowMs) / 1000));
    lastNowMs = now;
    accumulatorSec += elapsed;

    let stepped = false;
    let substeps = 0;
    while (accumulatorSec >= FIXED_DT && substeps < 24) {
      if (substeps === 0) {
        packPoseIntoBuffer(sim.state, prevPose, 0);
      }
      sim.step(FIXED_DT, currentInput, activeDriving);
      accumulatorSec -= FIXED_DT;
      substeps++;
      stepped = true;
    }

    if (stepped) {
      packPoseIntoBuffer(sim.state, currPose, 0);
      // Send a transferable copy of [prevPose, currPose] so zero JSON serialization occurs
      const packet = new Float64Array(POSE_STRIDE * 2);
      packet.set(prevPose, 0);
      packet.set(currPose, POSE_STRIDE);
      (self as unknown as Worker).postMessage(
        {
          type: 'pose',
          buffer: packet.buffer,
          timestampMs: now,
          alphaHint: accumulatorSec / FIXED_DT,
        },
        [packet.buffer]
      );
    }
  }, 8);
}

self.onmessage = (ev: MessageEvent<WorkerInboundMessage>) => {
  const msg = ev.data;
  if (!msg) return;

  if (msg.type === 'init' || msg.type === 'setTrack') {
    track = new CoastalTrack(560, msg.trackMode);
    sim = new VehicleSimulation(track, 3, msg.trafficMode);
    if (msg.trackMode === 'openworld' && msg.biome) {
      sim.teleportToBiome(msg.biome);
    }
    if (msg.type === 'init') {
      activeDriving = msg.activeDriving;
    }
    packPoseIntoBuffer(sim.state, prevPose, 0);
    packPoseIntoBuffer(sim.state, currPose, 0);
    ensureLoopRunning();
    return;
  }

  if (!sim) return;

  switch (msg.type) {
    case 'input':
      currentInput = msg.input;
      activeDriving = msg.activeDriving;
      break;
    case 'setTrafficMode':
      sim.setTrafficMode(msg.trafficMode);
      break;
    case 'teleportBiome':
      sim.teleportToBiome(msg.biome);
      packPoseIntoBuffer(sim.state, prevPose, 0);
      packPoseIntoBuffer(sim.state, currPose, 0);
      break;
    case 'reset':
      if (msg.fullRestart) sim.resetToStart(3);
      else sim.resetOnTrack();
      packPoseIntoBuffer(sim.state, prevPose, 0);
      packPoseIntoBuffer(sim.state, currPose, 0);
      break;
    case 'syncFromMain':
      activeDriving = msg.activeDriving;
      break;
  }
};
