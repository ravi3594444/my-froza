import * as THREE from 'three';

type CompileFn = (
  shader: THREE.WebGLProgramParametersWithUniforms,
  renderer: THREE.WebGLRenderer
) => void;

export interface CsmLike {
  cascades: number;
  shaders: Map<unknown, unknown>;
  setupMaterial(material: THREE.Material): void;
  remove(): void;
  dispose(): void;
}

const compileFnIds = new WeakMap<Function, number>();
let nextCompileFnId = 1;

/**
 * Assigns a stable, collision-free short ID to any custom onBeforeCompile callback.
 * Identical callback references share the same ID so Three.js still deduplicates GPU programs,
 * while distinct callbacks never collide after being wrapped by fog or CSM closures.
 */
export function getCompileFunctionId(fn: unknown): string {
  if (typeof fn !== 'function' || fn === THREE.Material.prototype.onBeforeCompile) {
    return 'std';
  }
  let id = compileFnIds.get(fn);
  if (id === undefined) {
    id = nextCompileFnId++;
    compileFnIds.set(fn, id);
  }
  return `c${id}`;
}

/**
 * Returns a material's customProgramCacheKey ONLY if it is a custom override and NOT
 * THREE.Material.prototype.customProgramCacheKey (which evaluates `this.onBeforeCompile.toString()`,
 * causing every closure-wrapped material to return an identical cache key).
 */
export function getOwnCustomProgramCacheKey(mat: THREE.Material): (() => string) | null {
  if (
    typeof mat.customProgramCacheKey === 'function' &&
    mat.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey
  ) {
    return mat.customProgramCacheKey;
  }
  return null;
}

export function isCsmLitMaterial(mat: THREE.Material | null | undefined): mat is THREE.Material {
  if (!mat) return false;
  return Boolean(
    (mat as THREE.MeshStandardMaterial).isMeshStandardMaterial ||
      (mat as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial ||
      (mat as THREE.MeshLambertMaterial).isMeshLambertMaterial ||
      (mat as THREE.MeshPhongMaterial).isMeshPhongMaterial
  );
}

/**
 * Patches a single lit PBR material to participate in the active CSM instance while:
 * 1) Preserving any existing custom onBeforeCompile hook (terrain splatting, wind sway, fog).
 * 2) Never colliding on customProgramCacheKey across different onBeforeCompile materials.
 * 3) Including `csmGeneration` in the cache key so replacing/disposing CSM never reuses a
 *    stale WebGLProgram whose CSM uniforms were deleted by the previous CSM.dispose() call.
 */
export function patchMaterialForCsm(
  mat: THREE.Material,
  csm: CsmLike,
  csmGeneration: number
): boolean {
  if (!isCsmLitMaterial(mat) || mat.userData.__csmInstance === csm) {
    return false;
  }

  if (!mat.userData.__csmBaseSaved) {
    mat.userData.__csmBaseSaved = true;
    const prevCompile = mat.onBeforeCompile;
    const hasCustomCompile =
      typeof prevCompile === 'function' &&
      prevCompile !== THREE.Material.prototype.onBeforeCompile;
    const ownCacheKey = getOwnCustomProgramCacheKey(mat);
    mat.userData.__csmBaseCompile = hasCustomCompile ? prevCompile : null;
    mat.userData.__csmBaseCacheKey = ownCacheKey;
    mat.userData.__csmBaseCompileSig = ownCacheKey
      ? ''
      : getCompileFunctionId(hasCustomCompile ? prevCompile : null);
  }

  const baseCompile = mat.userData.__csmBaseCompile as CompileFn | null;
  const baseCompileSig = (mat.userData.__csmBaseCompileSig as string | undefined) ?? '';
  const baseCacheKey = mat.userData.__csmBaseCacheKey as (() => string) | null;

  mat.userData.__csmInstance = csm;
  csm.setupMaterial(mat);
  const csmCompile = mat.onBeforeCompile;

  if (baseCompile) {
    mat.onBeforeCompile = (shader, renderer) => {
      baseCompile.call(mat, shader, renderer);
      csmCompile.call(mat, shader, renderer);
    };
  }

  const cascades = csm.cascades;
  mat.customProgramCacheKey = () => {
    const base = baseCacheKey ? baseCacheKey.call(mat) : baseCompileSig;
    return `${base}|csm${cascades}_g${csmGeneration}`;
  };
  mat.needsUpdate = true;
  return true;
}

/**
 * Cleanly detaches a CSM instance from every material it tracked, restores any pre-CSM
 * onBeforeCompile hook, and bumps each material's customProgramCacheKey so Three.js never
 * reuses a cached program whose CSM uniforms were deleted by `csm.dispose()`.
 */
export function detachCsmFromMaterials(csm: CsmLike, detachGeneration: number): void {
  const trackedMaterials = Array.from(csm.shaders.keys());
  csm.remove();
  csm.dispose();

  for (const rawMat of trackedMaterials) {
    const mat = rawMat as THREE.Material | null | undefined;
    if (!mat || !mat.userData) continue;
    mat.userData.__csmInstance = null;
    const baseCompile = (mat.userData.__csmBaseCompile as CompileFn | null | undefined) ?? null;
    const baseCompileSig = (mat.userData.__csmBaseCompileSig as string | undefined) ?? 'std';
    const baseCacheKey =
      (mat.userData.__csmBaseCacheKey as (() => string) | null | undefined) ?? null;

    mat.onBeforeCompile = baseCompile ?? THREE.Material.prototype.onBeforeCompile;
    mat.customProgramCacheKey = () => {
      const base = baseCacheKey ? baseCacheKey.call(mat) : baseCompileSig;
      return `${base}|nocsm_g${detachGeneration}`;
    };
    mat.needsUpdate = true;
  }
}
