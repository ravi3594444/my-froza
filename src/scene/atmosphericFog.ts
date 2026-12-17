import * as THREE from 'three';
import { TimeOfDay } from '../game/types';
import { getCompileFunctionId, getOwnCustomProgramCacheKey } from './csmMaterialPatch';

export interface ForzaAtmospherePreset {
  horizonColor: number;
  valleyColor: number;
  sunScatterColor: number;
  density: number;
  heightFalloff: number;
  valleyStrength: number;
  sunScatterStrength: number;
  baseHeight: number;
}

export const FORZA_ATMOSPHERE_FOG_PRESETS: Record<TimeOfDay, ForzaAtmospherePreset> = {
  morning: {
    // Crisp alpine morning aerial perspective
    horizonColor: 0xc2ccd6,
    valleyColor: 0xd0d4d6,
    sunScatterColor: 0xf0c994,
    density: 0.00132,
    heightFalloff: 0.032,
    valleyStrength: 0.52,
    sunScatterStrength: 0.56,
    baseHeight: 4.0,
  },
  noon: {
    // Clean high-altitude alpine daylight distance fade
    horizonColor: 0xbdcddc,
    valleyColor: 0xcddae6,
    sunScatterColor: 0xf5e8c8,
    density: 0.00112,
    heightFalloff: 0.034,
    valleyStrength: 0.40,
    sunScatterStrength: 0.30,
    baseHeight: 4.0,
  },
  sunset: {
    // Strada Passo Sera luminous smoky twilight alpine mist + warm apricot-gold sun scattering
    horizonColor: 0xb29a90,
    valleyColor: 0xc2aa9e,
    sunScatterColor: 0xf4b67c,
    density: 0.00142,
    heightFalloff: 0.026,
    valleyStrength: 0.60,
    sunScatterStrength: 0.68,
    baseHeight: 5.0,
  },
  night: {
    // Deep twilight navy marine mist matching night sky horizon
    horizonColor: 0x162440,
    valleyColor: 0x1e3052,
    sunScatterColor: 0x567ab8,
    density: 0.00168,
    heightFalloff: 0.034,
    valleyStrength: 0.48,
    sunScatterStrength: 0.30,
    baseHeight: 4.0,
  },
};

export interface ForzaAtmosphereUniforms {
  uAtmosHorizonColor: { value: THREE.Color };
  uAtmosValleyColor: { value: THREE.Color };
  uAtmosSunColor: { value: THREE.Color };
  uAtmosSunDir: { value: THREE.Vector3 };
  uAtmosDensity: { value: number };
  uAtmosHeightFalloff: { value: number };
  uAtmosValleyStrength: { value: number };
  uAtmosSunScatter: { value: number };
  uAtmosBaseHeight: { value: number };
}

export function createForzaAtmosphereUniforms(
  tod: TimeOfDay,
  sunDir: THREE.Vector3
): ForzaAtmosphereUniforms {
  const p = FORZA_ATMOSPHERE_FOG_PRESETS[tod];
  return {
    uAtmosHorizonColor: { value: new THREE.Color(p.horizonColor) },
    uAtmosValleyColor: { value: new THREE.Color(p.valleyColor) },
    uAtmosSunColor: { value: new THREE.Color(p.sunScatterColor) },
    uAtmosSunDir: { value: sunDir.clone().normalize() },
    uAtmosDensity: { value: p.density },
    uAtmosHeightFalloff: { value: p.heightFalloff },
    uAtmosValleyStrength: { value: p.valleyStrength },
    uAtmosSunScatter: { value: p.sunScatterStrength },
    uAtmosBaseHeight: { value: p.baseHeight },
  };
}

export function updateForzaAtmosphereUniforms(
  uniforms: ForzaAtmosphereUniforms,
  tod: TimeOfDay,
  sunDir: THREE.Vector3,
  densityScale = 1.0
): void {
  const p = FORZA_ATMOSPHERE_FOG_PRESETS[tod];
  uniforms.uAtmosHorizonColor.value.setHex(p.horizonColor);
  uniforms.uAtmosValleyColor.value.setHex(p.valleyColor);
  uniforms.uAtmosSunColor.value.setHex(p.sunScatterColor);
  uniforms.uAtmosSunDir.value.copy(sunDir).normalize();
  uniforms.uAtmosDensity.value = p.density * densityScale;
  uniforms.uAtmosHeightFalloff.value = p.heightFalloff;
  uniforms.uAtmosValleyStrength.value = p.valleyStrength;
  uniforms.uAtmosSunScatter.value = p.sunScatterStrength;
  uniforms.uAtmosBaseHeight.value = p.baseHeight;
}

/**
 * Injects volumetric height-based valley mist + directional Mie golden sun scattering
 * into any Three.js built-in PBR material while safely preserving existing onBeforeCompile hooks.
 */
export function applyForzaAtmosphericFog<T extends THREE.Material>(
  material: T,
  atmos: ForzaAtmosphereUniforms
): T {
  const mat = material as THREE.Material & {
    userData: Record<string, unknown>;
    customProgramCacheKey?: () => string;
  };
  if (mat.userData.__forzaAtmosFogApplied) {
    return material;
  }
  mat.userData.__forzaAtmosFogApplied = true;

  const prevCompile = mat.onBeforeCompile;
  const hasCustomPrevCompile =
    typeof prevCompile === 'function' &&
    prevCompile !== THREE.Material.prototype.onBeforeCompile;
  const ownPrevCacheKey = getOwnCustomProgramCacheKey(mat);
  const customCompileSig = getCompileFunctionId(hasCustomPrevCompile ? prevCompile : null);

  mat.customProgramCacheKey = () => {
    const base = ownPrevCacheKey ? ownPrevCacheKey.call(mat) : '';
    return `${base}|${customCompileSig}|forzaAtmosFogV1`;
  };

  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) {
      prevCompile.call(mat, shader, renderer);
    }

    shader.uniforms.uAtmosHorizonColor = atmos.uAtmosHorizonColor;
    shader.uniforms.uAtmosValleyColor = atmos.uAtmosValleyColor;
    shader.uniforms.uAtmosSunColor = atmos.uAtmosSunColor;
    shader.uniforms.uAtmosSunDir = atmos.uAtmosSunDir;
    shader.uniforms.uAtmosDensity = atmos.uAtmosDensity;
    shader.uniforms.uAtmosHeightFalloff = atmos.uAtmosHeightFalloff;
    shader.uniforms.uAtmosValleyStrength = atmos.uAtmosValleyStrength;
    shader.uniforms.uAtmosSunScatter = atmos.uAtmosSunScatter;
    shader.uniforms.uAtmosBaseHeight = atmos.uAtmosBaseHeight;

    if (!shader.vertexShader.includes('vAtmosWorldPos')) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
        varying vec3 vAtmosWorldPos;`
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 forzaAtmosWp = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          forzaAtmosWp = instanceMatrix * forzaAtmosWp;
        #endif
        forzaAtmosWp = modelMatrix * forzaAtmosWp;
        vAtmosWorldPos = forzaAtmosWp.xyz;`
      );
    }

    if (!shader.fragmentShader.includes('uAtmosHorizonColor')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
        varying vec3 vAtmosWorldPos;
        uniform vec3 uAtmosHorizonColor;
        uniform vec3 uAtmosValleyColor;
        uniform vec3 uAtmosSunColor;
        uniform vec3 uAtmosSunDir;
        uniform float uAtmosDensity;
        uniform float uAtmosHeightFalloff;
        uniform float uAtmosValleyStrength;
        uniform float uAtmosSunScatter;
        uniform float uAtmosBaseHeight;`
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <fog_fragment>',
        `#ifdef USE_FOG
          vec3 forzaAtmosVec = vAtmosWorldPos - cameraPosition;
          float forzaAtmosDist = length(forzaAtmosVec);
          vec3 forzaAtmosViewDir = forzaAtmosVec / max(forzaAtmosDist, 0.0001);

          // Single-exp height-modulated valley mist + aerial perspective
          float forzaAvgH = 0.5 * (max(cameraPosition.y - uAtmosBaseHeight, 0.0) + max(vAtmosWorldPos.y - uAtmosBaseHeight, 0.0));
          float forzaHeightBand = exp(-forzaAvgH * uAtmosHeightFalloff);
          float forzaEffDensity = uAtmosDensity * (1.0 + forzaHeightBand * uAtmosValleyStrength * 1.45);
          float forzaNearMask = smoothstep(14.0, 56.0, forzaAtmosDist);
          float forzaTotalFog = clamp((1.0 - exp(-forzaAtmosDist * forzaEffDensity)) * forzaNearMask, 0.0, 0.94);

          // Physically inspired Mie golden sun in-scattering
          float forzaSunDot = max(dot(forzaAtmosViewDir, uAtmosSunDir), 0.0);
          float forzaMie = pow(forzaSunDot, 3.2) * 0.72 + pow(forzaSunDot, 11.0) * 0.52;
          float forzaSunGlow = forzaMie * uAtmosSunScatter * smoothstep(26.0, 220.0, forzaAtmosDist);

          vec3 forzaFogCol = mix(uAtmosHorizonColor, uAtmosValleyColor, clamp(forzaHeightBand * 0.72, 0.0, 1.0));
          forzaFogCol += uAtmosSunColor * forzaSunGlow;

          gl_FragColor.rgb = mix(gl_FragColor.rgb, forzaFogCol, forzaTotalFog);
        #endif`
      );
    }
  };

  return material;
}
