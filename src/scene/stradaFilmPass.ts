import * as THREE from 'three';

/**
 * Strada Passo Sera film-developing & color-grading post-processing shader
 * (display-referred pass ported from Leonxlnx/Strada optics.js develop()):
 * - Warm sky, neutral paint, subtle cool shadow toe
 * - Natural restrained cinema saturation
 * - Subtle optical lens vignette
 * - Luminance-preserving highlight shoulder compression (preserves deep crimson LED taillights)
 * - Subtle blue-noise-style film dither eliminating twilight sky banding
 */
export const STRADA_FILM_SHADER = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uDusk: { value: 1.0 },
    uNight: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uDusk;
    uniform float uNight;
    varying vec2 vUv;

    float stradaLum(vec3 c) {
      return dot(c, vec3(0.2126, 0.7152, 0.0722));
    }

    float stradaNoise(vec2 p) {
      vec3 q = fract(vec3(p.xyx) * 0.1031);
      q += dot(q, q.yzx + 33.33);
      return fract((q.x + q.y) * q.z);
    }

    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 c = tex.rgb;
      float y = stradaLum(c);

      // Filmic contrast pivot + subtle cool shadow toe (exact Strada develop() feel)
      c = (c - 0.345) * 1.072 + 0.350;
      vec3 shadowToe = mix(vec3(0.008, 0.010, 0.015), vec3(0.005, 0.008, 0.014), uNight);
      c += shadowToe * (1.0 - smoothstep(0.07, 0.50, y));

      // Restrained photographic saturation (never neon/oversaturated)
      float sat = 0.945 + 0.058 * uDusk - 0.03 * uNight;
      c = mix(vec3(stradaLum(c)), c, sat);

      // Gentle optical cinema lens vignette
      vec2 centered = vUv - 0.5;
      float vig = dot(centered, centered);
      c *= 1.028 - 0.36 * vig;

      // Luminance-preserving highlight shoulder compression (smooths sky clouds without washing out red LEDs)
      float broad = stradaLum(c);
      float excess = max(0.0, broad - 0.755);
      float compressed = 0.311 * excess / (0.311 + excess * 0.771);
      c *= 1.0 - (excess - compressed) * 0.84 / max(0.001, broad);

      // Subtle anti-banding dither grain
      c += 0.0058 * (stradaNoise(gl_FragCoord.xy) - 0.5);

      gl_FragColor = vec4(max(c, vec3(0.0)), tex.a);
    }
  `,
};
