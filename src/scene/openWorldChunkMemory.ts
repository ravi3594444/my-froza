import * as THREE from 'three';
import { applyForzaAtmosphericFog, ForzaAtmosphereUniforms } from './atmosphericFog';

const TEXTURE_KEYS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'bumpMap',
  'emissiveMap',
  'alphaMap',
  'aoMap',
] as const;

function isSharedResource(obj: { userData?: Record<string, unknown> } | null | undefined): boolean {
  return Boolean(obj?.userData && obj.userData.__sharedResource === true);
}

/**
 * Traverses an unloaded chunk THREE.Group and frees every chunk-owned BufferGeometry,
 * Material, and procedural CanvasTexture from GPU memory while protecting shared textures/materials.
 */
export function disposeChunkGroup(group: THREE.Group): void {
  const disposedGeos = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();
  const disposedTexs = new Set<THREE.Texture>();

  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;

    if (mesh.geometry && !disposedGeos.has(mesh.geometry) && !isSharedResource(mesh.geometry)) {
      disposedGeos.add(mesh.geometry);
      mesh.geometry.dispose();
    }

    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat || disposedMats.has(mat) || isSharedResource(mat)) continue;
      disposedMats.add(mat);

      const rec = mat as unknown as Record<string, unknown>;
      for (const key of TEXTURE_KEYS) {
        const tex = rec[key] as THREE.Texture | null | undefined;
        if (tex && !disposedTexs.has(tex) && !isSharedResource(tex)) {
          disposedTexs.add(tex);
          tex.dispose();
        }
      }
      mat.dispose();
    }
  });

  if (group.parent) {
    group.parent.remove(group);
  }
  group.clear();
}

/**
 * Applies volumetric Forza atmospheric shader fog to every built-in PBR material inside a newly streamed chunk.
 */
export function applyAtmosFogToGroup(
  group: THREE.Object3D,
  atmosUniforms: ForzaAtmosphereUniforms
): void {
  const visited = new Set<THREE.Material>();
  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (
        !m ||
        visited.has(m) ||
        !(m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshPhysicalMaterial) ||
        ('fog' in m && (m as { fog?: boolean }).fog === false)
      ) {
        continue;
      }
      visited.add(m);
      applyForzaAtmosphericFog(m, atmosUniforms);
    }
  });
}
