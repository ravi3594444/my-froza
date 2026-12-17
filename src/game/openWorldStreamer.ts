export interface SpatialChunkDescriptor<T> {
  id: string;
  cx: number;
  cz: number;
  radius: number;
  loadDist: number;
  unloadDist: number;
  build: () => T;
  dispose: (instance: T) => void;
}

interface ManagedChunk<T> {
  desc: SpatialChunkDescriptor<T>;
  instance: T | null;
}

export interface StreamerStats {
  loadedIds: string[];
  unloadedIds: string[];
  totalBuilds: number;
  totalDisposals: number;
}

/**
 * Pure spatial visibility & directional view-cone chunk streamer.
 * Loads nearby and ahead-of-camera biome prop chunks on demand, and genuinely unloads
 * & frees GPU memory for distant or behind-the-camera chunks with hysteresis to avoid thrashing.
 */
export class SpatialChunkStreamer<T> {
  private readonly chunks: Array<ManagedChunk<T>> = [];
  private totalBuilds = 0;
  private totalDisposals = 0;

  public registerChunk(desc: SpatialChunkDescriptor<T>): void {
    this.chunks.push({ desc, instance: null });
  }

  public update(
    camX: number,
    camZ: number,
    camFwdX: number,
    camFwdZ: number,
    carX: number,
    carZ: number
  ): { loaded: string[]; unloaded: string[] } {
    const fwdLen = Math.hypot(camFwdX, camFwdZ);
    const fx = fwdLen > 1e-4 ? camFwdX / fwdLen : 0;
    const fz = fwdLen > 1e-4 ? camFwdZ / fwdLen : 1;

    const newlyLoaded: string[] = [];
    const newlyUnloaded: string[] = [];

    for (let i = 0; i < this.chunks.length; i++) {
      const entry = this.chunks[i];
      const d = entry.desc;

      // Distance from car/camera to nearest boundary of the chunk
      const dxCar = d.cx - carX;
      const dzCar = d.cz - carZ;
      const centerDistCar = Math.hypot(dxCar, dzCar);
      const edgeDistCar = Math.max(0, centerDistCar - d.radius);

      const dxCam = d.cx - camX;
      const dzCam = d.cz - camZ;
      const centerDistCam = Math.hypot(dxCam, dzCam);
      const edgeDistCam = Math.max(0, centerDistCam - d.radius);

      const edgeDist = Math.min(edgeDistCar, edgeDistCam);

      // Directional view alignment: chunks ahead of camera stream in earlier; chunks well behind unload sooner
      const viewDot =
        centerDistCam > 1e-3 ? (dxCam * fx + dzCam * fz) / centerDistCam : 1;

      const isAhead = viewDot > 0.15;
      const isBehind = viewDot < -0.25;

      // Keep immediate surroundings (< 130m from chunk edge) always loaded so 180-deg drifts never flicker
      const keepCloseRadius = 130;
      const effectiveLoadDist = isAhead
        ? d.loadDist + 85
        : isBehind
          ? Math.max(keepCloseRadius, d.loadDist - 85)
          : d.loadDist;
      const effectiveUnloadDist = isAhead
        ? d.unloadDist + 95
        : isBehind
          ? Math.max(keepCloseRadius + 30, d.unloadDist - 95)
          : d.unloadDist;

      if (entry.instance === null) {
        if (edgeDist <= effectiveLoadDist) {
          entry.instance = d.build();
          this.totalBuilds++;
          newlyLoaded.push(d.id);
        }
      } else {
        if (edgeDist > effectiveUnloadDist) {
          d.dispose(entry.instance);
          entry.instance = null;
          this.totalDisposals++;
          newlyUnloaded.push(d.id);
        }
      }
    }

    return { loaded: newlyLoaded, unloaded: newlyUnloaded };
  }

  public getStats(): StreamerStats {
    const loadedIds: string[] = [];
    const unloadedIds: string[] = [];
    for (const entry of this.chunks) {
      if (entry.instance !== null) loadedIds.push(entry.desc.id);
      else unloadedIds.push(entry.desc.id);
    }
    return {
      loadedIds,
      unloadedIds,
      totalBuilds: this.totalBuilds,
      totalDisposals: this.totalDisposals,
    };
  }

  public disposeAll(): void {
    for (const entry of this.chunks) {
      if (entry.instance !== null) {
        entry.desc.dispose(entry.instance);
        entry.instance = null;
        this.totalDisposals++;
      }
    }
  }
}
