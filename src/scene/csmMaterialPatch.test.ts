import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  CsmLike,
  detachCsmFromMaterials,
  patchMaterialForCsm,
} from './csmMaterialPatch';
import {
  applyForzaAtmosphericFog,
  createForzaAtmosphereUniforms,
} from './atmosphericFog';

function createMockCsm(cascades: number): CsmLike {
  const shaders = new Map<
    THREE.Material,
    THREE.WebGLProgramParametersWithUniforms | null
  >();
  return {
    cascades,
    shaders,
    setupMaterial(material: THREE.Material) {
      material.defines = material.defines || {};
      material.defines.USE_CSM = 1;
      material.defines.CSM_CASCADES = cascades;
      material.onBeforeCompile = (shader) => {
        shader.uniforms.CSM_cascades = { value: [] };
        shader.uniforms.cameraNear = { value: 0.1 };
        shader.uniforms.shadowFar = { value: 350 };
        shaders.set(material, shader);
      };
      shaders.set(material, null);
    },
    remove() {
      // no-op for unit test
    },
    dispose() {
      shaders.forEach((shader, material) => {
        // Mirror Three.js CSM.dispose() exact behavior
        delete (material as { onBeforeCompile?: unknown }).onBeforeCompile;
        if (material.defines) {
          delete material.defines.USE_CSM;
          delete material.defines.CSM_CASCADES;
          delete material.defines.CSM_FADE;
        }
        if (shader !== null) {
          delete shader.uniforms.CSM_cascades;
          delete shader.uniforms.cameraNear;
          delete shader.uniforms.shadowFar;
        }
        material.needsUpdate = true;
      });
      shaders.clear();
    },
  };
}

function makeFakeShader(): THREE.WebGLProgramParametersWithUniforms {
  return {
    uniforms: {},
    vertexShader: '#include <common>\n#include <project_vertex>',
    fragmentShader: '#include <common>\n#include <fog_fragment>',
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
}

test('distinct onBeforeCompile materials never collide on customProgramCacheKey under CSM', () => {
  const terrainMat = new THREE.MeshStandardMaterial();
  terrainMat.onBeforeCompile = (shader) => {
    shader.uniforms.uNoiseTex = { value: 'noise' };
  };

  const canopyMat = new THREE.MeshStandardMaterial();
  canopyMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = { value: 0 };
  };

  const csm = createMockCsm(3);
  patchMaterialForCsm(terrainMat, csm, 1);
  patchMaterialForCsm(canopyMat, csm, 1);

  assert.notEqual(
    terrainMat.customProgramCacheKey(),
    canopyMat.customProgramCacheKey(),
    'Materials with distinct onBeforeCompile callbacks must not share a WebGLProgram cache key'
  );
});

test('identical onBeforeCompile callbacks share the same customProgramCacheKey under fog and CSM', () => {
  const sharedWindCompile = (shader: THREE.WebGLProgramParametersWithUniforms) => {
    shader.uniforms.uWindTime = { value: 0 };
  };
  const atmos = createForzaAtmosphereUniforms('sunset', new THREE.Vector3(0.4, 0.3, 0.8));

  const matA = new THREE.MeshStandardMaterial();
  const matB = new THREE.MeshStandardMaterial();
  matA.onBeforeCompile = sharedWindCompile;
  matB.onBeforeCompile = sharedWindCompile;

  applyForzaAtmosphericFog(matA, atmos);
  applyForzaAtmosphericFog(matB, atmos);

  assert.equal(matA.customProgramCacheKey(), matB.customProgramCacheKey());

  const csm = createMockCsm(3);
  patchMaterialForCsm(matA, csm, 1);
  patchMaterialForCsm(matB, csm, 1);

  assert.equal(matA.customProgramCacheKey(), matB.customProgramCacheKey());
});

test('replacing CSM with same cascade count forces a new programCacheKey and re-populates CSM uniforms', () => {
  const carPaintMat = new THREE.MeshPhysicalMaterial();
  const fakeRenderer = {} as THREE.WebGLRenderer;

  const csm1 = createMockCsm(3);
  patchMaterialForCsm(carPaintMat, csm1, 1);
  const key1 = carPaintMat.customProgramCacheKey();

  const shader1 = makeFakeShader();
  carPaintMat.onBeforeCompile(shader1, fakeRenderer);
  assert.ok(shader1.uniforms.CSM_cascades !== undefined);
  assert.ok(shader1.uniforms.cameraNear !== undefined);
  assert.ok(shader1.uniforms.shadowFar !== undefined);

  // Simulate setTrackMode() disposing CSM 1 and initializing CSM 2 with the SAME 3 cascades
  detachCsmFromMaterials(csm1, 2);
  const detachedKey = carPaintMat.customProgramCacheKey();
  assert.notEqual(detachedKey, key1, 'Detached key must differ from disposed CSM program key');
  assert.equal(shader1.uniforms.CSM_cascades, undefined);

  const csm2 = createMockCsm(3);
  patchMaterialForCsm(carPaintMat, csm2, 3);
  const key2 = carPaintMat.customProgramCacheKey();

  assert.notEqual(
    key2,
    key1,
    'Re-initialized CSM with same cascade count must produce a distinct programCacheKey to avoid stale uniform crash'
  );

  const shader2 = makeFakeShader();
  carPaintMat.onBeforeCompile(shader2, fakeRenderer);
  assert.ok(shader2.uniforms.CSM_cascades !== undefined);
  assert.ok(shader2.uniforms.cameraNear !== undefined);
  assert.ok(shader2.uniforms.shadowFar !== undefined);
});

test('detachCsmFromMaterials restores pre-CSM atmospheric fog and custom onBeforeCompile hooks', () => {
  const atmos = createForzaAtmosphereUniforms('night', new THREE.Vector3(0.2, 0.5, 0.8));
  const roadMat = new THREE.MeshStandardMaterial();
  roadMat.onBeforeCompile = (shader) => {
    shader.uniforms.uRoadWetness = { value: 0.7 };
  };
  applyForzaAtmosphericFog(roadMat, atmos);

  const csm = createMockCsm(3);
  patchMaterialForCsm(roadMat, csm, 1);

  const fakeRenderer = {} as THREE.WebGLRenderer;
  const shaderWithCsm = makeFakeShader();
  roadMat.onBeforeCompile(shaderWithCsm, fakeRenderer);
  assert.ok(shaderWithCsm.uniforms.uRoadWetness !== undefined);
  assert.ok(shaderWithCsm.uniforms.uAtmosHorizonColor !== undefined);
  assert.ok(shaderWithCsm.uniforms.CSM_cascades !== undefined);

  detachCsmFromMaterials(csm, 2);
  assert.equal(roadMat.defines?.USE_CSM, undefined);

  const shaderAfterDetach = makeFakeShader();
  roadMat.onBeforeCompile(shaderAfterDetach, fakeRenderer);
  assert.ok(shaderAfterDetach.uniforms.uRoadWetness !== undefined);
  assert.ok(shaderAfterDetach.uniforms.uAtmosHorizonColor !== undefined);
  assert.equal(shaderAfterDetach.uniforms.CSM_cascades, undefined);
});

test('patchMaterialForCsm ignores unlit materials such as ShaderMaterial and MeshBasicMaterial', () => {
  const csm = createMockCsm(3);
  const basic = new THREE.MeshBasicMaterial();
  const custom = new THREE.ShaderMaterial();

  assert.equal(patchMaterialForCsm(basic, csm, 1), false);
  assert.equal(patchMaterialForCsm(custom, csm, 1), false);
  assert.equal(csm.shaders.size, 0);
});
