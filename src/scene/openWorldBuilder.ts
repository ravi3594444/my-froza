import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  CITY_DECK_Y,
  clearChunkTreeColliders,
  getLagoonWaterInfo,
  getOpenWorldBiome,
  getOpenWorldRoadProximity,
  getOpenWorldTerrainHeight,
  getOpenWorldVisualTerrainY,
  getWaterSurfaceY,
  highlandPassZ,
  isNearOpenWorldJumpRampCorridor,
  junglePassX,
  LAGOON_CENTER_X,
  LAGOON_CENTER_Z,
  LAGOON_RX,
  LAGOON_RZ,
  LAGOON_WATER_Y,
  OPEN_WORLD_BUILDINGS,
  OPEN_WORLD_JUMP_RAMPS,
  OPEN_WORLD_MESH_HALF_SIZE,
  OPEN_WORLD_ROAD_LIFT,
  OPEN_WORLD_SPEED_TRAPS,
  OpenWorldTreeCollider,
  RING_ROAD_RADIUS,
  RIVER_Z_MAX,
  RIVER_Z_MIN,
  riverCenterX,
  sampleOpenWorld,
  setChunkTreeColliders,
  setOpenWorldTreeColliders,
  westJunglePassZ,
} from '../game/openWorldMap';
import { SpatialChunkStreamer } from '../game/openWorldStreamer';
import { ForzaAtmosphereUniforms } from './atmosphericFog';
import { applyAtmosFogToGroup, disposeChunkGroup } from './openWorldChunkMemory';
import {
  STRADA_ROAD_MIRROR_COMMON_GLSL,
  StradaRoadMirrorUniforms,
} from './stradaRoadMirror';
import { ProceduralTextureSet } from './textures';

/**
 * Builds an AAA Forza-style botanical foliage canopy BufferGeometry composed of angled leaf-cluster cards
 * with transferred outward spherical vertex normals (smooth continuous sunlight shading + organic lacy leaf edges!).
 */
function createBotanicalCanopyGeo(radius: number, height: number, cardCount = 14): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const rand = seededRand(Math.round(radius * 913 + height * 417 + cardCount * 31));
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const e = new THREE.Euler();

  let vertOffset = 0;
  for (let i = 0; i < cardCount; i++) {
    const phi = (i / cardCount) * Math.PI * 2 + (rand() - 0.5) * 0.45;
    const layer = i < cardCount * 0.65 ? 0 : 1;
    const rDist = layer === 0 ? radius * (0.28 + rand() * 0.36) : radius * (0.08 + rand() * 0.25);
    const cx = Math.cos(phi) * rDist;
    const cz = Math.sin(phi) * rDist;
    const cy = layer === 0 ? (rand() - 0.32) * height * 0.48 : height * (0.22 + rand() * 0.28);

    const cardW = radius * (0.88 + rand() * 0.36);
    const cardH = cardW * (0.82 + rand() * 0.22);
    // Clamped tilt prevents leaf cards from turning edge-on into flat vertical stripes
    e.set((rand() - 0.5) * 0.36, phi + (rand() - 0.5) * 0.65, (rand() - 0.5) * 0.28);

    const corners: Array<[number, number, number, number]> = [
      [-0.5 * cardW, -0.5 * cardH, 0, 0],
      [0.5 * cardW, -0.5 * cardH, 1, 0],
      [0.5 * cardW, 0.5 * cardH, 1, 1],
      [-0.5 * cardW, 0.5 * cardH, 0, 1],
    ];
    for (const [lx, ly, u, uvY] of corners) {
      v.set(lx, ly, 0).applyEuler(e);
      v.x += cx;
      v.y += cy;
      v.z += cz;
      positions.push(v.x, v.y, v.z);
      // Outward spherical canopy normal bent cleanly outward & upward so sunlit crowns look lush and volumetric
      n.set(v.x * 1.15, Math.max(0.24 * height, v.y + height * 0.62), v.z * 1.15).normalize();
      normals.push(n.x, n.y, n.z);
      uvs.push(u, uvY);
    }
    indices.push(
      vertOffset,
      vertOffset + 1,
      vertOffset + 2,
      vertOffset,
      vertOffset + 2,
      vertOffset + 3
    );
    vertOffset += 4;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Generates a tileable 256x256 RGBA seamless value-noise DataTexture so terrain & highway shaders
 * replace ~18 expensive per-pixel procedural hash calls with 2-3 hardware bilinear texture fetches.
 * R = smooth macro noise, G = mid-frequency organic noise, B = fine mineral grit, A = horizontal strata.
 */
function createSeamlessNoiseTexture(): THREE.DataTexture {
  const S = 256;
  const data = new Uint8Array(S * S * 4);
  const rand = seededRand(99417);
  const makeGrid = (n: number) => {
    const g = new Float32Array(n * n);
    for (let i = 0; i < g.length; i++) g[i] = rand();
    return g;
  };
  const g8 = makeGrid(8);
  const g24 = makeGrid(24);
  const g64 = makeGrid(64);
  const gStrata = makeGrid(16);

  const sampleTile = (grid: Float32Array, n: number, u: number, v: number) => {
    const x = u * n;
    const y = v * n;
    const x0 = Math.floor(x) % n;
    const y0 = Math.floor(y) % n;
    const x1 = (x0 + 1) % n;
    const y1 = (y0 + 1) % n;
    const fx = x - Math.floor(x);
    const fy = y - Math.floor(y);
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = grid[y0 * n + x0];
    const b = grid[y0 * n + x1];
    const c = grid[y1 * n + x0];
    const d = grid[y1 * n + x1];
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };

  for (let y = 0; y < S; y++) {
    const v = y / S;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const r = sampleTile(g8, 8, u, v) * 0.68 + sampleTile(g24, 24, u, v) * 0.32;
      const g = sampleTile(g24, 24, u, v) * 0.62 + sampleTile(g64, 64, u, v) * 0.38;
      const b = sampleTile(g64, 64, u, v) * 0.55 + rand() * 0.45;
      const a = sampleTile(gStrata, 16, u * 0.5, v) * 0.72 + sampleTile(g24, 24, u, v) * 0.28;
      const idx = (y * S + x) * 4;
      data[idx] = Math.max(0, Math.min(255, Math.round(r * 255)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(g * 255)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(b * 255)));
      data[idx + 3] = Math.max(0, Math.min(255, Math.round(a * 255)));
    }
  }

  const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  tex.userData = { __sharedResource: true };
  return tex;
}

/**
 * Generates a warm fissured oak/cedar tree bark texture with sunlit grey-brown ridges,
 * deep bark furrows, and subtle mossy lichen streaks near the root flare (no pitch-black sticks!).
 */
function createTreeBarkTexture(): THREE.CanvasTexture {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d');
  if (ctx) {
    const rand = seededRand(44201);
    ctx.fillStyle = '#6f5c4c';
    ctx.fillRect(0, 0, S, S);

    // Vertical fibrous bark ridges & dark furrows
    for (let i = 0; i < 420; i++) {
      const x = rand() * S;
      const y = rand() * S;
      const w = 1.4 + rand() * 5.2;
      const h = 18 + rand() * 72;
      const isHighlight = rand() > 0.44;
      if (isHighlight) {
        const lum = 104 + Math.floor(rand() * 44);
        ctx.fillStyle = `rgba(${lum}, ${Math.floor(lum * 0.87)}, ${Math.floor(lum * 0.74)}, 0.44)`;
      } else {
        const lum = 44 + Math.floor(rand() * 28);
        ctx.fillStyle = `rgba(${lum}, ${Math.floor(lum * 0.82)}, ${Math.floor(lum * 0.68)}, 0.56)`;
      }
      ctx.fillRect(x, y, w, h);
    }

    // Subtle horizontal lenticel knots & warm mossy patches
    for (let i = 0; i < 85; i++) {
      const x = rand() * S;
      const y = rand() * S;
      const r = 4 + rand() * 14;
      ctx.fillStyle = rand() > 0.35 ? 'rgba(92, 108, 66, 0.22)' : 'rgba(136, 122, 102, 0.24)';
      ctx.beginPath();
      ctx.ellipse(x, y, r * 0.65, r * 1.4, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 3);
  tex.anisotropy = 4;
  tex.userData = { __sharedResource: true };
  return tex;
}

/**
 * Builds a tapered organic curved tree branch/bole tube along a CatmullRomCurve3 spline
 * with optional flared lobed root buttress near t = 0 and arc-length bark UVs.
 */
function buildTaperedSplineTube(
  points: THREE.Vector3[],
  rStart: number,
  rEnd: number,
  radialSegs: number,
  tubularSegs: number,
  rootFlareAmp = 0,
  lobeCount = 5
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(tubularSegs, false);
  const arcLen = Math.max(0.5, curve.getLength());

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const pt = new THREE.Vector3();
  const vPos = new THREE.Vector3();

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    curve.getPointAt(t, pt);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    const baseR = rStart + (rEnd - rStart) * Math.pow(t, 0.85);
    const flareFactor =
      rootFlareAmp > 0 && t < 0.26
        ? 1.0 + Math.pow((0.26 - t) / 0.26, 2.0) * rootFlareAmp
        : 1.0;

    for (let j = 0; j <= radialSegs; j++) {
      const u = j / radialSegs;
      const theta = u * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      const rootLobe =
        rootFlareAmp > 0 && t < 0.28
          ? 1.0 + Math.sin(theta * lobeCount + t * 2.4) * 0.18 * ((0.28 - t) / 0.28)
          : 1.0 + Math.sin(theta * 3.0 + t * 5.0) * 0.04;
      const r = baseR * flareFactor * rootLobe;
      vPos.copy(pt).addScaledVector(N, cosT * r).addScaledVector(B, sinT * r);
      positions.push(vPos.x, vPos.y, vPos.z);
      uvs.push(u * 2.0, t * (arcLen * 0.45));
    }
  }

  const ringStride = radialSegs + 1;
  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * ringStride + j;
      const b = (i + 1) * ringStride + j;
      const c = (i + 1) * ringStride + (j + 1);
      const d = i * ringStride + (j + 1);
      indices.push(a, d, b, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Merges multiple trunk/bough BufferGeometries into 1 lightweight non-indexed geometry
 * with grounded soil-to-bark contact AO at the root collar and soft under-canopy crown shade.
 */
function mergeSculptedBarkParts(parts: THREE.BufferGeometry[], crownShadeStartY: number): THREE.BufferGeometry {
  let totalVerts = 0;
  const nonIndexed = parts.map((g) => {
    const ni = g.index ? g.toNonIndexed() : g;
    totalVerts += ni.attributes.position.count;
    return ni;
  });
  const posArr = new Float32Array(totalVerts * 3);
  const normArr = new Float32Array(totalVerts * 3);
  const uvArr = new Float32Array(totalVerts * 2);
  const colArr = new Float32Array(totalVerts * 3);
  let off = 0;
  for (const g of nonIndexed) {
    const p = g.attributes.position.array as Float32Array;
    const n = g.attributes.normal.array as Float32Array;
    const u = g.attributes.uv.array as Float32Array;
    const vCount = g.attributes.position.count;
    posArr.set(p, off * 3);
    normArr.set(n, off * 3);
    uvArr.set(u, off * 2);
    for (let i = 0; i < vCount; i++) {
      const vy = p[i * 3 + 1];
      const baseAo = Math.min(1.0, Math.max(0.0, (vy + 0.8) / 2.8));
      const rootDark = 0.42 + 0.58 * Math.pow(baseAo, 0.72);
      const crownShade = vy > crownShadeStartY ? 1.0 - Math.min(0.24, (vy - crownShadeStartY) * 0.065) : 1.0;
      const ao = rootDark * crownShade;
      colArr[(off + i) * 3] = ao * (0.94 + 0.06 * baseAo);
      colArr[(off + i) * 3 + 1] = ao * (0.98 + 0.02 * baseAo);
      colArr[(off + i) * 3 + 2] = ao * (0.90 + 0.10 * baseAo);
    }
    off += vCount;
    g.dispose();
  }
  for (const p of parts) p.dispose();

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
  merged.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Builds an organic multi-segment curved woodland tree trunk with 5-lobed flared roots,
 * sinuous S-curve bole, and 3 tapered secondary branches + 2 tertiary forks (1 instanced draw call).
 */
function createSculptedTreeTrunkGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [
    // Primary curved sinuous bole with 5-lobed root buttress flare
    buildTaperedSplineTube(
      [
        new THREE.Vector3(0, -1.1, 0),
        new THREE.Vector3(0.06, 0.9, -0.04),
        new THREE.Vector3(0.28, 3.6, 0.12),
        new THREE.Vector3(0.14, 6.4, -0.06),
        new THREE.Vector3(-0.08, 8.7, 0.08),
      ],
      0.48,
      0.16,
      8,
      8,
      0.66,
      5
    ),
    // Sweeping secondary bough A
    buildTaperedSplineTube(
      [
        new THREE.Vector3(0.18, 5.4, -0.02),
        new THREE.Vector3(1.15, 6.7, 0.34),
        new THREE.Vector3(2.35, 8.2, 0.72),
        new THREE.Vector3(3.15, 9.1, 0.95),
      ],
      0.22,
      0.065,
      6,
      5
    ),
    // Counter-balanced secondary bough B
    buildTaperedSplineTube(
      [
        new THREE.Vector3(0.12, 6.0, -0.05),
        new THREE.Vector3(-0.88, 7.2, -0.48),
        new THREE.Vector3(-1.95, 8.6, -1.05),
        new THREE.Vector3(-2.65, 9.5, -1.35),
      ],
      0.20,
      0.06,
      6,
      5
    ),
    // Forward-reaching bough C
    buildTaperedSplineTube(
      [
        new THREE.Vector3(0.04, 6.9, 0.02),
        new THREE.Vector3(0.32, 8.1, -1.02),
        new THREE.Vector3(0.75, 9.4, -2.05),
      ],
      0.16,
      0.055,
      5,
      4
    ),
    // Tertiary fork off bough A
    buildTaperedSplineTube(
      [
        new THREE.Vector3(1.35, 6.95, 0.40),
        new THREE.Vector3(1.55, 8.35, -0.28),
        new THREE.Vector3(1.92, 9.55, -0.68),
      ],
      0.11,
      0.04,
      5,
      3
    ),
  ];
  return mergeSculptedBarkParts(parts, 6.6);
}

/**
 * Builds an authentic gnarled Japanese Sakura cherry trunk with flared root collar,
 * graceful sweeping primary arch, and 3 overarching curved boughs (single merged draw call).
 */
function createSakuraSplineTrunkGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [
    // Gnarled leaning primary Sakura bole
    buildTaperedSplineTube(
      [
        new THREE.Vector3(0, -1.0, 0),
        new THREE.Vector3(0.18, 0.85, 0.04),
        new THREE.Vector3(0.68, 2.85, 0.14),
        new THREE.Vector3(1.22, 4.95, 0.08),
        new THREE.Vector3(1.95, 6.45, 0.24),
      ],
      0.56,
      0.18,
      8,
      8,
      0.62,
      5
    ),
    // Main overarching roadside cherry bough reaching gracefully across the promenade
    buildTaperedSplineTube(
      [
        new THREE.Vector3(0.96, 4.15, 0.10),
        new THREE.Vector3(2.25, 5.55, 0.36),
        new THREE.Vector3(3.75, 6.45, 0.54),
        new THREE.Vector3(4.95, 6.85, 0.42),
      ],
      0.26,
      0.075,
      6,
      6
    ),
    // Counter-balance sweeping back-left bough
    buildTaperedSplineTube(
      [
        new THREE.Vector3(0.84, 3.85, 0.08),
        new THREE.Vector3(-0.32, 5.15, -0.58),
        new THREE.Vector3(-1.55, 6.35, -1.18),
        new THREE.Vector3(-2.45, 7.15, -1.42),
      ],
      0.22,
      0.065,
      6,
      5
    ),
    // Upward crown bough supporting the upper blossom layer
    buildTaperedSplineTube(
      [
        new THREE.Vector3(1.38, 5.35, 0.12),
        new THREE.Vector3(1.15, 6.95, -0.55),
        new THREE.Vector3(0.65, 8.35, -0.95),
      ],
      0.17,
      0.06,
      5,
      4
    ),
    // Secondary overhanging lateral fork
    buildTaperedSplineTube(
      [
        new THREE.Vector3(2.45, 5.72, 0.38),
        new THREE.Vector3(3.15, 6.75, -0.55),
        new THREE.Vector3(3.85, 7.35, -1.22),
      ],
      0.13,
      0.05,
      5,
      4
    ),
  ];
  return mergeSculptedBarkParts(parts, 5.2);
}

/**
 * Builds a sculpted compact urban street-tree trunk with root flare and 3 forked crown limbs
 * for Downtown sidewalk planters.
 */
function createTownTreeTrunkGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [
    buildTaperedSplineTube(
      [
        new THREE.Vector3(0, -0.25, 0),
        new THREE.Vector3(0.05, 1.15, 0.03),
        new THREE.Vector3(0.14, 2.55, -0.04),
        new THREE.Vector3(0.08, 3.85, 0.05),
      ],
      0.27,
      0.12,
      7,
      6,
      0.42,
      4
    ),
    buildTaperedSplineTube(
      [
        new THREE.Vector3(0.11, 2.75, -0.02),
        new THREE.Vector3(0.78, 3.65, 0.32),
        new THREE.Vector3(1.38, 4.45, 0.56),
      ],
      0.12,
      0.045,
      5,
      4
    ),
    buildTaperedSplineTube(
      [
        new THREE.Vector3(0.10, 2.95, -0.02),
        new THREE.Vector3(-0.66, 3.82, -0.34),
        new THREE.Vector3(-1.24, 4.55, -0.62),
      ],
      0.11,
      0.042,
      5,
      4
    ),
    buildTaperedSplineTube(
      [
        new THREE.Vector3(0.09, 3.25, 0.02),
        new THREE.Vector3(0.18, 4.15, -0.78),
        new THREE.Vector3(0.35, 4.82, -1.32),
      ],
      0.10,
      0.04,
      5,
      3
    ),
  ];
  return mergeSculptedBarkParts(parts, 3.2);
}

/**
 * Creates a matching RGBADepthPacking MeshDepthMaterial with alphaTest cutout and matching
 * wind-sway vertex displacement so InstancedMesh foliage casts crisp dappled shadows onto asphalt & car roofs!
 */
function createFoliageDepthMat(
  map: THREE.Texture,
  alphaTest: number,
  windTimeUniform: { value: number },
  mode: 'sakura' | 'townSakura' | 'canopy' | 'palm'
): THREE.MeshDepthMaterial {
  const depthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map,
    alphaTest,
    side: THREE.DoubleSide,
  });
  if (mode === 'palm') {
    return depthMat;
  }
  depthMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windTimeUniform;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      uniform float uWindTime;`
    );
    if (mode === 'sakura') {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float sPhase = 0.0;
        #ifdef USE_INSTANCING
          sPhase = instanceMatrix[3].x * 0.17 + instanceMatrix[3].z * 0.21;
        #endif
        float flex = clamp((transformed.y + 2.1) * 0.24, 0.0, 1.15);
        float gust = sin(uWindTime * 1.45 + sPhase + transformed.y * 0.35) * 0.34
                   + sin(uWindTime * 2.65 + sPhase * 1.7 + transformed.x * 0.7) * 0.12;
        float crossGust = cos(uWindTime * 1.15 + sPhase * 1.25 + transformed.z * 0.4) * 0.26;
        float flutter = sin(uWindTime * 4.8 + position.x * 2.4 + position.z * 2.1 + sPhase * 2.3) * 0.085;
        transformed.x += (gust + flutter) * flex;
        transformed.y += sin(uWindTime * 2.9 + sPhase + position.x * 1.3) * 0.075 * flex;
        transformed.z += (crossGust + flutter * 0.72) * flex;`
      );
    } else if (mode === 'townSakura') {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float sPhase = 0.0;
        #ifdef USE_INSTANCING
          sPhase = instanceMatrix[3].x * 0.27 + instanceMatrix[3].z * 0.31;
        #endif
        float swayAmp = clamp((transformed.y + 1.8) * 0.24, 0.0, 1.15);
        float gustX = sin(uWindTime * 1.65 + sPhase + transformed.y * 0.45) * 0.32
                    + sin(uWindTime * 3.1 + sPhase * 1.7 + transformed.x * 0.6) * 0.11;
        float gustZ = cos(uWindTime * 1.35 + sPhase * 1.2 + transformed.z * 0.45) * 0.24;
        float flutter = sin(uWindTime * 5.6 + position.x * 2.9 + position.z * 2.4 + sPhase * 2.2) * 0.085;
        transformed.x += (gustX + flutter) * swayAmp;
        transformed.y += sin(uWindTime * 3.4 + sPhase + position.x * 1.5) * 0.07 * swayAmp;
        transformed.z += (gustZ + flutter * 0.7) * swayAmp;`
      );
    } else {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float instPhase = 0.0;
        #ifdef USE_INSTANCING
          instPhase = instanceMatrix[3].x * 0.19 + instanceMatrix[3].z * 0.23;
        #endif
        float crownFlex = clamp((transformed.y + 2.0) * 0.24, 0.0, 1.18);
        float primarySway = sin(uWindTime * 1.55 + instPhase + transformed.y * 0.42) * 0.36
                          + sin(uWindTime * 2.75 + instPhase * 1.6 + transformed.x * 0.55) * 0.12;
        float crossSway = cos(uWindTime * 1.22 + instPhase * 1.17 + transformed.z * 0.4) * 0.28;
        float leafFlutter = sin(uWindTime * 5.2 + position.x * 2.6 + position.z * 2.3 + instPhase * 2.1) * 0.095;
        transformed.x += (primarySway + leafFlutter) * crownFlex;
        transformed.y += sin(uWindTime * 3.1 + instPhase + position.z * 1.4) * 0.08 * crownFlex;
        transformed.z += (crossSway + leafFlutter * 0.75) * crownFlex;`
      );
    }
  };
  return depthMat;
}

/**
 * Builds a ground-hugging, low mounded hemispherical botanical bush geometry (8 overlapping domed cards)
 * rooted flush into the earth so roadside shrubs look dense, lush, and organically grounded (never floating tree crowns!).
 */
function createBushClusterGeo(radius = 2.45, height = 1.75, cardCount = 8): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const rand = seededRand(91423);

  const tmpCenter = new THREE.Vector3();
  const tmpRight = new THREE.Vector3();
  const tmpUp = new THREE.Vector3();
  const tmpPt = new THREE.Vector3();
  const tmpNorm = new THREE.Vector3();
  const euler = new THREE.Euler();
  const quat = new THREE.Quaternion();
  let vertCursor = 0;

  for (let i = 0; i < cardCount; i++) {
    const isTopCap = i >= cardCount - 2;
    const azimuth = (i / Math.max(1, cardCount - 2)) * Math.PI * 2 + (rand() - 0.5) * 0.35;
    const radial = isTopCap ? radius * 0.16 : radius * (0.28 + rand() * 0.24);
    const cy = isTopCap ? height * (0.58 + rand() * 0.14) : height * (0.34 + rand() * 0.22);

    tmpCenter.set(Math.cos(azimuth) * radial, cy, Math.sin(azimuth) * radial);

    const cardW = radius * (isTopCap ? 1.38 : 1.18 + rand() * 0.28);
    const cardH = height * (isTopCap ? 1.05 : 1.02 + rand() * 0.22);

    if (isTopCap) {
      euler.set(Math.PI * 0.42 + (rand() - 0.5) * 0.22, azimuth + rand() * 1.4, (rand() - 0.5) * 0.3, 'YXZ');
    } else {
      euler.set((rand() - 0.5) * 0.42 - 0.18, azimuth + Math.PI * 0.5 + (rand() - 0.5) * 0.35, (rand() - 0.5) * 0.24, 'YXZ');
    }
    quat.setFromEuler(euler);
    tmpRight.set(1, 0, 0).applyQuaternion(quat);
    tmpUp.set(0, 1, 0).applyQuaternion(quat);

    const hw = cardW * 0.5;
    const hh = cardH * 0.5;
    const corners: Array<[number, number, number, number]> = [
      [-hw, -hh, 0, 0],
      [hw, -hh, 1, 0],
      [hw, hh, 1, 1],
      [-hw, hh, 0, 1],
    ];

    for (const [lx, ly, u, v] of corners) {
      tmpPt
        .copy(tmpCenter)
        .addScaledVector(tmpRight, lx)
        .addScaledVector(tmpUp, ly);
      // Root bottom vertices firmly near earth so bushes never float above embankments
      if (tmpPt.y < -0.18) tmpPt.y = -0.18;
      positions.push(tmpPt.x, tmpPt.y, tmpPt.z);

      // Dome-transferred smooth outward/upward spherical normal for lush sunlit shrub volume
      tmpNorm
        .set(
          tmpPt.x / Math.max(0.4, radius),
          Math.max(0.36, (tmpPt.y + 0.45) / Math.max(0.4, height)),
          tmpPt.z / Math.max(0.4, radius)
        )
        .normalize();
      normals.push(tmpNorm.x, tmpNorm.y, tmpNorm.z);
      uvs.push(u, v);
    }

    indices.push(
      vertCursor,
      vertCursor + 1,
      vertCursor + 2,
      vertCursor,
      vertCursor + 2,
      vertCursor + 3
    );
    vertCursor += 4;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Generates a photorealistic 512x512 Forza-grade botanical foliage sprig texture:
 * gnarled branching dark woody twigs + 1,600+ micro 5-petal sakura blossoms or serrated leaves
 * with 3-tier internal ambient occlusion shading (deep dark inner core -> rich midtone -> sunlit tips)
 * and airy natural sky gaps so real sunlight filters through the boughs!
 */
function createBotanicalClusterTexture(kind: 'sakura' | 'leaf'): THREE.CanvasTexture {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, S, S);
    const rand = seededRand(kind === 'sakura' ? 51823 : 89217);

    // 1. Recursive gnarled dark woody branches & fine twigs (visible peeking through blossoms like Forza Horizon 6!)
    const drawTwig = (x: number, y: number, ang: number, len: number, width: number, depth: number) => {
      if (depth <= 0 || len < 12) return;
      const midX = x + Math.cos(ang + (rand() - 0.5) * 0.25) * (len * 0.52);
      const midY = y + Math.sin(ang + (rand() - 0.5) * 0.25) * (len * 0.52);
      const endX = x + Math.cos(ang) * len;
      const endY = y + Math.sin(ang) * len;
      ctx.strokeStyle =
        kind === 'sakura'
          ? depth >= 3
            ? 'rgba(42, 26, 25, 0.96)'
            : 'rgba(58, 36, 34, 0.9)'
          : depth >= 3
            ? 'rgba(38, 30, 22, 0.94)'
            : 'rgba(52, 42, 30, 0.86)';
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(midX, midY, endX, endY);
      ctx.stroke();

      const splits = depth >= 3 ? 3 : 2;
      for (let s = 0; s < splits; s++) {
        const spread = (s - (splits - 1) * 0.5) * (0.62 + rand() * 0.28) + (rand() - 0.5) * 0.22;
        const startFrac = 0.52 + rand() * 0.45;
        const sx = x + (endX - x) * startFrac;
        const sy = y + (endY - y) * startFrac;
        drawTwig(sx, sy, ang + spread, len * (0.62 + rand() * 0.16), width * 0.62, depth - 1);
      }
    };

    // 5 primary gnarled limbs radiating outward with realistic asymmetric silhouette
    const limbCount = kind === 'sakura' ? 6 : 5;
    for (let b = 0; b < limbCount; b++) {
      const ang = (b / limbCount) * Math.PI * 2 + (rand() - 0.5) * 0.35;
      drawTwig(S * 0.5, S * 0.54, ang, 82 + rand() * 34, kind === 'sakura' ? 6.5 : 5.5, 3);
    }

    // Generate organic cluster anchor points around the branch network so foliage forms airy lacy sprays (not a solid disc!)
    const subClusters: Array<{ x: number; y: number; r: number; depth: number }> = [];
    const clusterCount = kind === 'sakura' ? 38 : 34;
    for (let k = 0; k < clusterCount; k++) {
      const ang = rand() * Math.PI * 2;
      const dist = Math.pow(rand(), 0.72) * 168;
      const cx = S * 0.5 + Math.cos(ang) * dist;
      const cy = S * 0.5 + Math.sin(ang) * dist;
      if (Math.hypot(cx - S * 0.5, cy - S * 0.5) > 192) continue;
      subClusters.push({
        x: cx,
        y: cy,
        r: 22 + rand() * 34,
        depth: dist / 185, // 0 = shadowed inner core, 1 = sunlit airy outer tips
      });
    }

    // 2. Paint 1,700+ delicate micro-blossoms / finely veined leaves in 3 lighting depth passes!
    const totalItems = kind === 'sakura' ? 1850 : 1550;
    for (let pass = 0; pass < 3; pass++) {
      // pass 0 = deep shadow core, pass 1 = mid-canopy foliage, pass 2 = sunlit outer highlights
      const passCount = Math.floor(totalItems * (pass === 0 ? 0.36 : pass === 1 ? 0.42 : 0.22));
      for (let i = 0; i < passCount; i++) {
        const cl = subClusters[Math.floor(rand() * subClusters.length)];
        const a = rand() * Math.PI * 2;
        const rr = Math.pow(rand(), 0.65) * cl.r;
        const x = cl.x + Math.cos(a) * rr;
        const y = cl.y + Math.sin(a) * rr;
        const edgeDist = Math.hypot(x - S * 0.5, y - S * 0.5);
        if (edgeDist > 236) continue;

        if (kind === 'sakura') {
          // Tiny realistic 5-petal cherry blossoms (2.6..5.4px petals!) with deep inner shadow -> soft pink -> sunlit blush white
          const petalLen = (pass === 2 ? 3.0 : 2.6) + rand() * 2.5;
          const petalWid = petalLen * 0.58;
          const rot = rand() * Math.PI * 2;

          let fill: string;
          if (pass === 0) {
            fill =
              rand() < 0.55
                ? 'rgba(148, 84, 112, 0.94)'
                : 'rgba(176, 108, 138, 0.92)';
          } else if (pass === 1) {
            fill =
              rand() < 0.52
                ? 'rgba(238, 174, 202, 0.95)'
                : rand() < 0.85
                  ? 'rgba(248, 204, 224, 0.94)'
                  : 'rgba(218, 140, 176, 0.93)';
          } else {
            fill =
              rand() < 0.65
                ? 'rgba(255, 244, 249, 0.96)'
                : 'rgba(255, 224, 238, 0.95)';
          }
          ctx.fillStyle = fill;

          // Draw 4-5 dainty overlapping petals around blossom center
          const petals = pass === 2 ? 5 : 4;
          for (let p = 0; p < petals; p++) {
            const pa = rot + (p / petals) * Math.PI * 2;
            const px = x + Math.cos(pa) * petalLen * 0.55;
            const py = y + Math.sin(pa) * petalLen * 0.55;
            ctx.beginPath();
            ctx.ellipse(px, py, petalLen * 0.56, petalWid * 0.48, pa, 0, Math.PI * 2);
            ctx.fill();
          }
          // Subtle deep crimson blossom eye on sunlit blossoms
          if (pass >= 1 && rand() < 0.45) {
            ctx.fillStyle = 'rgba(155, 58, 94, 0.72)';
            ctx.fillRect(x - 0.9, y - 0.9, 1.8, 1.8);
          }
        } else {
          // Bold, lush Forza Horizon compound tropical/woodland foliage leaves (rich deep emerald shadows -> vibrant sunlit olive, zero chalky confetti!)
          const leafLen = (pass === 0 ? 11.5 : pass === 1 ? 10.5 : 8.5) + rand() * 8.5;
          const leafWid = leafLen * (0.44 + rand() * 0.20);
          const rot = rand() * Math.PI * 2;
          let rCol: number;
          let gCol: number;
          let bCol: number;
          if (pass === 0) {
            // Deep lush shadowed rainforest core (#10240d .. #1d3a15)
            rCol = 16 + Math.floor(rand() * 14);
            gCol = 36 + Math.floor(rand() * 24);
            bCol = 12 + Math.floor(rand() * 10);
          } else if (pass === 1) {
            // Rich saturated chlorophyll mid-canopy (#245218 .. #3f7824)
            rCol = 36 + Math.floor(rand() * 28);
            gCol = 78 + Math.floor(rand() * 38);
            bCol = 20 + Math.floor(rand() * 18);
          } else {
            // Warm sunlit emerald / olive crown highlights (#588c28 .. #7ca836)
            rCol = 82 + Math.floor(rand() * 40);
            gCol = 126 + Math.floor(rand() * 44);
            bCol = 32 + Math.floor(rand() * 22);
          }
          ctx.fillStyle = `rgba(${rCol}, ${gCol}, ${bCol}, 0.98)`;

          const cosR = Math.cos(rot);
          const sinR = Math.sin(rot);
          const tipX = x + cosR * leafLen;
          const tipY = y + sinR * leafLen;
          const baseX = x - cosR * leafLen * 0.52;
          const baseY = y - sinR * leafLen * 0.52;
          const perpX = -sinR * leafWid;
          const perpY = cosR * leafWid;

          ctx.beginPath();
          ctx.moveTo(baseX, baseY);
          ctx.quadraticCurveTo(x + perpX, y + perpY, tipX, tipY);
          ctx.quadraticCurveTo(x - perpX, y - perpY, baseX, baseY);
          ctx.closePath();
          ctx.fill();

          // Subtle midrib vein highlight on sunlit outer leaves for organic botanical readability
          if (pass >= 1 && leafLen > 12) {
            ctx.strokeStyle = `rgba(${Math.min(255, rCol + 26)}, ${Math.min(255, gCol + 34)}, ${Math.min(255, bCol + 14)}, 0.42)`;
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.moveTo(baseX, baseY);
            ctx.lineTo(tipX, tipY);
            ctx.stroke();
          }
        }
      }
    }

    // 3. Re-etch crisp fine dark foreground twig tips peeking subtly between blossoms
    ctx.strokeStyle = kind === 'sakura' ? 'rgba(46, 28, 28, 0.72)' : 'rgba(38, 30, 22, 0.58)';
    ctx.lineWidth = 2.0;
    for (let t = 0; t < 10; t++) {
      const ang = rand() * Math.PI * 2;
      const r0 = 24 + rand() * 75;
      const r1 = r0 + 28 + rand() * 48;
      ctx.beginPath();
      ctx.moveTo(S * 0.5 + Math.cos(ang) * r0, S * 0.5 + Math.sin(ang) * r0);
      ctx.lineTo(S * 0.5 + Math.cos(ang + 0.14) * r1, S * 0.5 + Math.sin(ang + 0.14) * r1);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Generates a realistic corrugated galvanized steel W-beam highway guardrail texture
 * (weathered brushed zinc + deep horizontal double-wave steel ribs + bolts, matching Forza Horizon!).
 */
function createCorrugatedGuardrailTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (ctx) {
    // Horizontal W-beam double-ridge profile shading (top lip -> dark upper trough -> bright center crest -> dark lower trough -> bottom lip)
    const grad = ctx.createLinearGradient(0, 0, 0, 128);
    grad.addColorStop(0.0, '#6a727b');
    grad.addColorStop(0.14, '#aeb7c0');
    grad.addColorStop(0.32, '#535b64');
    grad.addColorStop(0.5, '#bcc4cd');
    grad.addColorStop(0.68, '#4e565f');
    grad.addColorStop(0.86, '#9fa8b2');
    grad.addColorStop(1.0, '#454c54');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 128);

    // Subtle brushed zinc grain & road-grime weathering along lower flange
    const rand = seededRand(81421);
    for (let i = 0; i < 650; i++) {
      const y = rand() * 128;
      const dark = y > 96 ? 0.22 : 0.09;
      ctx.fillStyle = rand() < 0.5 ? `rgba(28,32,38,${dark})` : `rgba(225,232,240,0.08)`;
      ctx.fillRect(rand() * 256, y, 8 + rand() * 28, 1.5);
    }
    // Splice seam & galvanized hex bolts every 128px
    for (const bx of [64, 192]) {
      ctx.fillStyle = 'rgba(34, 38, 44, 0.55)';
      ctx.fillRect(bx - 1, 0, 2, 128);
      for (const by of [32, 64, 96]) {
        ctx.fillStyle = '#3b4148';
        ctx.beginPath();
        ctx.arc(bx + 7, by, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#c8d0d8';
        ctx.beginPath();
        ctx.arc(bx + 6.4, by - 0.6, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Generates an architectural limestone-and-glass ground-floor skyscraper lobby facade texture
 * (replacing flat matte black boxes with warm lit storefronts, granite columns & brushed steel mullions).
 */
function createCityLobbyTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (ctx) {
    // Brushed architectural charcoal granite base
    ctx.fillStyle = '#474e59';
    ctx.fillRect(0, 0, 256, 128);

    // Tall recessed lobby glass bays with warm sunlit reflections & steel transoms
    const bays = 4;
    const bayW = 256 / bays;
    for (let i = 0; i < bays; i++) {
      const x0 = i * bayW + 9;
      const w = bayW - 18;
      const g = ctx.createLinearGradient(x0, 14, x0, 118);
      g.addColorStop(0.0, '#6c8096');
      g.addColorStop(0.42, '#425161');
      g.addColorStop(0.74, '#7a6f5e');
      g.addColorStop(1.0, '#2c333d');
      ctx.fillStyle = g;
      ctx.fillRect(x0, 14, w, 102);

      // Subtle warm interior ceiling light strip
      ctx.fillStyle = 'rgba(255, 224, 178, 0.45)';
      ctx.fillRect(x0 + 4, 22, w - 8, 5);

      // Brushed aluminum horizontal mullion bar
      ctx.fillStyle = '#7e8896';
      ctx.fillRect(x0, 56, w, 3);
      ctx.fillRect(x0 + w * 0.5 - 1, 14, 2, 102);
    }

    // Pale limestone top cornice & granite plinth
    ctx.fillStyle = '#7c838d';
    ctx.fillRect(0, 0, 256, 12);
    ctx.fillStyle = '#343a44';
    ctx.fillRect(0, 116, 256, 12);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(2, 1);
  tex.anisotropy = 4;
  return tex;
}

/**
 * Generates a rich 512x256 Forza Horizon 6 coastal-Japanese ground-floor storefront arcade texture:
 * warm cedar timber koushi slats, glowing cafe/motorsport display windows, recessed doorways & stone plinth.
 */
function createForzaTownStorefrontTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx) {
    // Warm limestone/plaster streetwall base
    ctx.fillStyle = '#c8beae';
    ctx.fillRect(0, 0, 512, 256);

    // Subtle plaster grain
    const rand = seededRand(41207);
    for (let i = 0; i < 900; i++) {
      const s = 172 + Math.floor(rand() * 38);
      ctx.fillStyle = `rgba(${s}, ${s - 6}, ${s - 14}, 0.22)`;
      ctx.fillRect(rand() * 512, rand() * 256, 2 + rand() * 6, 2 + rand() * 4);
    }

    // Dark basalt stone kickplate with subtle ashlar stone block joints & upper timber cornice fascia
    ctx.fillStyle = '#383c44';
    ctx.fillRect(0, 224, 512, 32);
    ctx.strokeStyle = 'rgba(18, 20, 24, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, 240);
    ctx.lineTo(512, 240);
    for (let sx = 0; sx < 512; sx += 32) {
      ctx.moveTo(sx, 224);
      ctx.lineTo(sx, 240);
      ctx.moveTo(sx + 16, 240);
      ctx.lineTo(sx + 16, 256);
    }
    ctx.stroke();

    ctx.fillStyle = '#47362a';
    ctx.fillRect(0, 0, 512, 26);
    ctx.fillStyle = '#6c513c';
    ctx.fillRect(0, 26, 512, 7);

    // 4 bustling boutique/cafe/garage shop bays
    const shopAccents = ['#9e342d', '#24476b', '#b8762d', '#2e5d4b'];
    const shopLabels = ['CAFE', 'MOTOR', 'RAMEN', 'APEX'];
    for (let b = 0; b < 4; b++) {
      const x0 = b * 128 + 10;
      const w = 108;

      // Dark cedar timber surround frame + subtle wall pilaster shadow
      ctx.fillStyle = 'rgba(28, 24, 20, 0.32)';
      ctx.fillRect(x0 - 8, 34, 4, 190);
      ctx.fillStyle = '#34261e';
      ctx.fillRect(x0 - 4, 38, w + 8, 186);

      // Painted fascia signboard header above window with crisp trim highlight
      ctx.fillStyle = shopAccents[b];
      ctx.fillRect(x0, 42, w, 24);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.fillRect(x0, 42, w, 3);
      ctx.fillStyle = '#f8f3e6';
      ctx.font = 'bold 14px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(shopLabels[b], x0 + w * 0.5, 59);

      // Warm illuminated cafe/shop display window with interior counter silhouette & glass glint
      const g = ctx.createLinearGradient(x0, 70, x0, 214);
      g.addColorStop(0.0, '#4d443b');
      g.addColorStop(0.30, '#d4a062');
      g.addColorStop(0.66, '#7a5c3d');
      g.addColorStop(1.0, '#26211e');
      ctx.fillStyle = g;
      ctx.fillRect(x0 + 4, 70, w - 8, 148);

      // Interior counter / seating silhouette at bottom third
      ctx.fillStyle = 'rgba(24, 20, 18, 0.56)';
      ctx.fillRect(x0 + 4, 174, w - 8, 44);

      // Warm glowing interior pendant globes
      for (let p = 0; p < 3; p++) {
        const px = x0 + 22 + p * 32;
        const glow = ctx.createRadialGradient(px, 94, 2, px, 94, 18);
        glow.addColorStop(0, 'rgba(255, 244, 210, 0.95)');
        glow.addColorStop(0.45, 'rgba(255, 198, 122, 0.45)');
        glow.addColorStop(1, 'rgba(255, 180, 90, 0.0)');
        ctx.fillStyle = glow;
        ctx.fillRect(px - 18, 76, 36, 36);
      }

      // Diagonal daylight sky specular reflection sheen across storefront glazing
      ctx.fillStyle = 'rgba(204, 228, 248, 0.14)';
      ctx.beginPath();
      ctx.moveTo(x0 + 14, 70);
      ctx.lineTo(x0 + 52, 70);
      ctx.lineTo(x0 + 26, 214);
      ctx.lineTo(x0 + 4, 214);
      ctx.closePath();
      ctx.fill();

      // Traditional vertical Japanese koushi timber lattice bars on side panel
      ctx.fillStyle = '#4e392a';
      for (let lx = x0 + 6; lx < x0 + 30; lx += 5) {
        ctx.fillRect(lx, 70, 2, 148);
      }
      // Crisp horizontal transom & doorway mullion
      ctx.fillStyle = '#261f1a';
      ctx.fillRect(x0 + 4, 118, w - 8, 4);
      ctx.fillRect(x0 + 66, 70, 4, 148);
    }

    // Grounded cast shadow from overhanging awnings & street cornice
    const awningShadow = ctx.createLinearGradient(0, 32, 0, 74);
    awningShadow.addColorStop(0, 'rgba(14, 12, 10, 0.46)');
    awningShadow.addColorStop(1, 'rgba(14, 12, 10, 0.0)');
    ctx.fillStyle = awningShadow;
    ctx.fillRect(0, 32, 512, 42);

    // Subtle dark ambient-occlusion & urban grime/splash gradient along bottom ~1.2m where building meets sidewalk
    const baseAoGrad = ctx.createLinearGradient(0, 206, 0, 256);
    baseAoGrad.addColorStop(0.0, 'rgba(16, 15, 13, 0.0)');
    baseAoGrad.addColorStop(0.45, 'rgba(18, 17, 15, 0.24)');
    baseAoGrad.addColorStop(0.82, 'rgba(14, 13, 11, 0.48)');
    baseAoGrad.addColorStop(1.0, 'rgba(10, 9, 8, 0.68)');
    ctx.fillStyle = baseAoGrad;
    ctx.fillRect(0, 206, 512, 50);
    for (let s = 0; s < 140; s++) {
      const sx = rand() * 512;
      const sh = 10 + rand() * 26;
      ctx.fillStyle = `rgba(18, 16, 13, ${(0.08 + rand() * 0.14).toFixed(2)})`;
      ctx.fillRect(sx, 256 - sh, 1.5 + rand() * 3.5, sh);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(2, 1);
  tex.anisotropy = 4;
  return tex;
}

/**
 * Generates a warm multi-story Forza coastal town plaster & balcony facade
 * (+ matching night-window emissive map, mirror-glass roughnessMap & metalnessMap).
 */
function createForzaMidriseFacadeTextures(): {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  metalnessMap: THREE.CanvasTexture;
} {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const e = document.createElement('canvas');
  e.width = 512;
  e.height = 512;
  const rm = document.createElement('canvas');
  rm.width = 512;
  rm.height = 512;
  const mm = document.createElement('canvas');
  mm.width = 512;
  mm.height = 512;
  const ctx = c.getContext('2d');
  const eCtx = e.getContext('2d');
  const rCtx = rm.getContext('2d');
  const mCtx = mm.getContext('2d');
  if (ctx && eCtx && rCtx && mCtx) {
    // Warm sunlit coastal plaster/limestone base (tinted per building via setColorAt!)
    ctx.fillStyle = '#ddd4c4';
    ctx.fillRect(0, 0, 512, 512);
    eCtx.fillStyle = '#000000';
    eCtx.fillRect(0, 0, 512, 512);
    // Matte stucco/plaster roughness (~0.88) & dielectric metalness (~0.02)
    rCtx.fillStyle = '#e0e0e0';
    rCtx.fillRect(0, 0, 512, 512);
    mCtx.fillStyle = '#060606';
    mCtx.fillRect(0, 0, 512, 512);

    const rand = seededRand(71829);
    for (let i = 0; i < 1800; i++) {
      const shade = 186 + Math.floor(rand() * 38);
      ctx.fillStyle = `rgba(${shade}, ${shade - 5}, ${shade - 12}, 0.22)`;
      ctx.fillRect(rand() * 512, rand() * 512, 3 + rand() * 8, 2 + rand() * 6);
    }

    const floors = 6;
    const cols = 4;
    const floorH = 512 / floors;
    const colW = 512 / cols;

    // Subtle vertical architectural concrete pilaster piers between bays
    for (let col = 0; col < cols; col++) {
      const px = col * colW;
      ctx.fillStyle = 'rgba(255, 252, 246, 0.22)';
      ctx.fillRect(px, 0, 6, 512);
      ctx.fillStyle = 'rgba(42, 38, 34, 0.20)';
      ctx.fillRect(px + 6, 0, 3, 512);
    }

    for (let f = 0; f < floors; f++) {
      const fy = f * floorH;
      // Architectural floor slab, bevel top highlight & crisp under-slab overhang shadow
      ctx.fillStyle = '#c4baa8';
      ctx.fillRect(0, fy + floorH - 11, 512, 11);
      ctx.fillStyle = 'rgba(255, 250, 240, 0.35)';
      ctx.fillRect(0, fy + floorH - 11, 512, 2);
      const slabShadow = ctx.createLinearGradient(0, fy, 0, fy + 10);
      slabShadow.addColorStop(0, 'rgba(28, 26, 24, 0.34)');
      slabShadow.addColorStop(1, 'rgba(28, 26, 24, 0.0)');
      ctx.fillStyle = slabShadow;
      ctx.fillRect(0, fy, 512, 10);

      for (let col = 0; col < cols; col++) {
        const wx = col * colW + 17;
        const ww = colW - 34;
        const wy = fy + 13;
        const wh = floorH - 26;

        // Deep recessed window reveal & upper lintel cast shadow
        ctx.fillStyle = '#383430';
        ctx.fillRect(wx - 4, wy - 4, ww + 8, wh + 6);
        ctx.fillStyle = '#25221f';
        ctx.fillRect(wx - 2, wy - 3, ww + 4, 6);

        const isLit = rand() < 0.52;
        const g = ctx.createLinearGradient(wx, wy, wx + ww * 0.2, wy + wh);
        if (isLit) {
          g.addColorStop(0.0, '#6a849e');
          g.addColorStop(0.45, '#b49a78');
          g.addColorStop(1.0, '#444140');
        } else {
          g.addColorStop(0.0, '#607a94');
          g.addColorStop(0.55, '#384a5e');
          g.addColorStop(1.0, '#1e2733');
        }
        ctx.fillStyle = g;
        ctx.fillRect(wx, wy, ww, wh);

        // Mirror-glossy glass ONLY inside window panes (roughness ~0.08, metalness ~0.85) so PMREM sky gleams!
        rCtx.fillStyle = '#151515';
        rCtx.fillRect(wx, wy, ww, wh);
        mCtx.fillStyle = '#d9d9d9';
        mCtx.fillRect(wx, wy, ww, wh);

        // Timber/aluminum window mullions stay matte/semi-metallic
        ctx.fillStyle = '#34302c';
        ctx.fillRect(wx + ww * 0.5 - 1.5, wy, 3, wh);
        ctx.fillRect(wx, wy + wh * 0.35, ww, 2);
        rCtx.fillStyle = '#b4b4b4';
        rCtx.fillRect(wx + ww * 0.5 - 1.5, wy, 3, wh);
        rCtx.fillRect(wx, wy + wh * 0.35, ww, 2);
        mCtx.fillStyle = '#262626';
        mCtx.fillRect(wx + ww * 0.5 - 1.5, wy, 3, wh);
        mCtx.fillRect(wx, wy + wh * 0.35, ww, 2);

        // Concrete balcony railing & vertical balusters (matte concrete)
        ctx.fillStyle = '#5c564e';
        ctx.fillRect(wx - 7, wy + wh - 15, ww + 14, 3);
        ctx.fillRect(wx - 7, wy + wh - 4, ww + 14, 3);
        for (let bx = wx - 5; bx <= wx + ww + 5; bx += 9) {
          ctx.fillRect(bx, wy + wh - 15, 2, 13);
        }
        rCtx.fillStyle = '#d4d4d4';
        rCtx.fillRect(wx - 7, wy + wh - 15, ww + 14, 15);
        mCtx.fillStyle = '#0c0c0c';
        mCtx.fillRect(wx - 7, wy + wh - 15, ww + 14, 15);

        // Wall-mounted white AC condenser box with dark fan grille on ~35% of coastal balconies
        if (rand() < 0.35) {
          const acX = wx + ww - 16;
          const acY = wy + wh - 16;
          ctx.fillStyle = 'rgba(24, 22, 20, 0.38)';
          ctx.fillRect(acX + 2, acY + 2, 15, 11);
          ctx.fillStyle = '#d4d8dc';
          ctx.fillRect(acX, acY, 15, 11);
          ctx.fillStyle = '#2d333b';
          ctx.beginPath();
          ctx.arc(acX + 5.5, acY + 5.5, 3.6, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#8b949e';
          ctx.fillRect(acX + 11, acY + 2, 2.5, 7);
          rCtx.fillStyle = '#c8c8c8';
          rCtx.fillRect(acX, acY, 15, 11);
          mCtx.fillStyle = '#1a1a1a';
          mCtx.fillRect(acX, acY, 15, 11);
        }

        if (isLit) {
          eCtx.fillStyle = rand() < 0.65 ? '#ffcf86' : '#ffe8be';
          eCtx.fillRect(wx + 3, wy + 3, ww - 6, wh - 16);
        }
      }
    }

    // Grounded dark AO splash seam along bottom band where facade meets podium/sidewalk ledge
    const midBaseAo = ctx.createLinearGradient(0, 466, 0, 512);
    midBaseAo.addColorStop(0.0, 'rgba(18, 17, 15, 0.0)');
    midBaseAo.addColorStop(0.65, 'rgba(16, 15, 13, 0.28)');
    midBaseAo.addColorStop(1.0, 'rgba(12, 11, 10, 0.48)');
    ctx.fillStyle = midBaseAo;
    ctx.fillRect(0, 466, 512, 46);
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1.5, 1.5);
  map.anisotropy = 4;

  const emissiveMap = new THREE.CanvasTexture(e);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.wrapS = THREE.RepeatWrapping;
  emissiveMap.wrapT = THREE.RepeatWrapping;
  emissiveMap.repeat.set(1.5, 1.5);

  const roughnessMap = new THREE.CanvasTexture(rm);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(1.5, 1.5);
  roughnessMap.anisotropy = 4;

  const metalnessMap = new THREE.CanvasTexture(mm);
  metalnessMap.wrapS = THREE.RepeatWrapping;
  metalnessMap.wrapT = THREE.RepeatWrapping;
  metalnessMap.repeat.set(1.5, 1.5);
  metalnessMap.anisotropy = 4;
  return { map, emissiveMap, roughnessMap, metalnessMap };
}

/**
 * Generates an architectural brushed-concrete Downtown sidewalk paving slab texture
 * with crisp expansion joints, subtle aggregate grain, and curb-side tactile paving strip.
 */
function createSidewalkTileTexture(): THREE.CanvasTexture {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#a6a49d';
    ctx.fillRect(0, 0, S, S);
    const rand = seededRand(61209);
    for (let i = 0; i < 2400; i++) {
      const lum = 136 + Math.floor(rand() * 48);
      ctx.fillStyle = `rgba(${lum}, ${lum - 2}, ${lum - 6}, 0.28)`;
      ctx.fillRect(rand() * S, rand() * S, 1.5 + rand() * 3.5, 1.5 + rand() * 3.5);
    }
    // Crisp concrete slab grid joints (2x4 paving tiles)
    ctx.strokeStyle = 'rgba(46, 48, 52, 0.52)';
    ctx.lineWidth = 2;
    for (let x = 0; x <= S; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, S);
      ctx.stroke();
    }
    for (let y = 0; y <= S; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(S, y);
      ctx.stroke();
    }
    // Subtle light bevel along slab joints
    ctx.strokeStyle = 'rgba(235, 232, 224, 0.28)';
    ctx.lineWidth = 1;
    for (let y = 2; y < S; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(S, y);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Generates a realistic architectural cast-iron slotted urban tree grate texture
 * with radial ventilation slots, bolted perimeter frame, and circular trunk opening.
 */
function createMetalTreeGrateTexture(): THREE.CanvasTexture {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d');
  if (ctx) {
    // Deep damp mulch soil visible beneath iron slots
    ctx.fillStyle = '#1b1713';
    ctx.fillRect(0, 0, S, S);

    // Outer cast-iron frame border
    ctx.strokeStyle = '#383e46';
    ctx.lineWidth = 18;
    ctx.strokeRect(9, 9, S - 18, S - 18);

    // Inner cross-ribs & concentric square iron bars
    ctx.strokeStyle = '#3f4650';
    ctx.lineWidth = 7;
    for (let k = 26; k <= S - 26; k += 18) {
      ctx.beginPath();
      ctx.moveTo(14, k);
      ctx.lineTo(S - 14, k);
      ctx.stroke();
    }
    ctx.strokeStyle = '#343a42';
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.moveTo(S * 0.5, 10);
    ctx.lineTo(S * 0.5, S - 10);
    ctx.moveTo(10, S * 0.5);
    ctx.lineTo(S - 10, S * 0.5);
    ctx.moveTo(16, 16);
    ctx.lineTo(S - 16, S - 16);
    ctx.moveTo(S - 16, 16);
    ctx.lineTo(16, S - 16);
    ctx.stroke();

    // Central circular trunk cutout & raised cast-iron collar ring
    ctx.fillStyle = '#201a14';
    ctx.beginPath();
    ctx.arc(S * 0.5, S * 0.5, 42, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#4a525d';
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.arc(S * 0.5, S * 0.5, 45, 0, Math.PI * 2);
    ctx.stroke();

    // Subtle metallic sheen & brushed iron bevel
    ctx.strokeStyle = 'rgba(180, 194, 210, 0.22)';
    ctx.lineWidth = 2;
    ctx.strokeRect(16, 16, S - 32, S - 32);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Generates weathered granite/concrete 3D curbstone blocks with vertical expansion joints
 * and subtle gutter road-grime shading along the lower face.
 */
function createCurbstoneTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, 64);
    grad.addColorStop(0.0, '#c2bfb6');
    grad.addColorStop(0.32, '#a8a69e');
    grad.addColorStop(0.78, '#7d7c77');
    grad.addColorStop(1.0, '#4f504e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 64);
    const rand = seededRand(83917);
    for (let i = 0; i < 620; i++) {
      const s = 92 + Math.floor(rand() * 78);
      ctx.fillStyle = `rgba(${s},${s},${s - 4},0.26)`;
      ctx.fillRect(rand() * 256, rand() * 64, 2 + rand() * 4, 1.5 + rand() * 3);
    }
    // Curbstone block expansion seams every 64px
    for (let x = 0; x < 256; x += 64) {
      ctx.fillStyle = 'rgba(34, 36, 40, 0.65)';
      ctx.fillRect(x, 0, 3, 64);
      ctx.fillStyle = 'rgba(230, 228, 222, 0.28)';
      ctx.fillRect(x + 3, 0, 2, 64);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Generates crisp woven striped canvas fabric for town storefront awnings (tinted per instance via setColorAt).
 */
function createAwningStripeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (ctx) {
    for (let x = 0; x < 128; x += 16) {
      ctx.fillStyle = (x / 16) % 2 === 0 ? '#ffffff' : '#d6d2ca';
      ctx.fillRect(x, 0, 16, 64);
    }
    // Subtle lower scalloped valance shadow
    ctx.fillStyle = 'rgba(28, 24, 22, 0.22)';
    ctx.fillRect(0, 54, 128, 10);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(3, 1);
  return tex;
}

/**
 * Generates a Forza Horizon coastal festival overhead boulevard banner texture.
 */
function createFestivalArchBannerTexture(title: string, subtitle: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 96;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createLinearGradient(0, 0, 512, 0);
    g.addColorStop(0.0, '#222833');
    g.addColorStop(0.5, '#2f3542');
    g.addColorStop(1.0, '#222833');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 96);

    // Warm Japanese-coastal vermilion & gold accent stripes
    ctx.fillStyle = '#d9483b';
    ctx.fillRect(0, 0, 512, 8);
    ctx.fillStyle = '#e8b058';
    ctx.fillRect(0, 88, 512, 8);

    ctx.fillStyle = '#faf6ee';
    ctx.font = '800 30px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(title, 256, 46);

    ctx.fillStyle = '#e8b058';
    ctx.font = '700 15px sans-serif';
    ctx.fillText(subtitle, 256, 72);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Generates an alpha-cutout Forza Horizon sunlit roadside wild-grass & shrub tuft texture.
 */
function createWildGrassTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 256, 256);
    const rand = seededRand(61239);
    // 120 finely tapered, gracefully curved Forza-style meadow grass blades
    for (let i = 0; i < 120; i++) {
      const bx = 26 + rand() * 204;
      const h = 72 + rand() * 158;
      const lean = (rand() - 0.5) * 92;
      const baseHalfW = 1.6 + rand() * 2.2;
      const tipX = bx + lean;
      const tipY = 252 - h;
      const ctrlX = bx + lean * 0.42;
      const ctrlY = 252 - h * 0.58;

      const g = ctx.createLinearGradient(bx, 252, tipX, tipY);
      g.addColorStop(0, '#2a3f1d');
      g.addColorStop(0.52, '#5f7e32');
      g.addColorStop(1, '#c8c46a');

      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(bx - baseHalfW, 254);
      ctx.quadraticCurveTo(ctrlX - baseHalfW * 0.45, ctrlY, tipX, tipY);
      ctx.quadraticCurveTo(ctrlX + baseHalfW * 0.45, ctrlY, bx + baseHalfW, 254);
      ctx.closePath();
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export interface OpenWorldWaterUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uTime: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uFogColor: { value: THREE.Color };
  uFogDensity: { value: number };
  uSkyLow: { value: THREE.Color };
  uSkyHigh: { value: THREE.Color };
  uSunSpec: { value: THREE.Color };
  uSpecStrength: { value: number };
  uNightMix: { value: number };
  uOriginOffset: { value: THREE.Vector3 };
  uWaterNormalMap: { value: THREE.Texture };
}

export interface OpenWorldPetalUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uTime: { value: number };
  uNightMix: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uCarPos: { value: THREE.Vector3 };
  uCarSpeed: { value: number };
}

export interface OpenWorldVisualHandles {
  lighthouseBeacon: THREE.Object3D | null;
  getLighthouseBeacon: () => THREE.Object3D | null;
  waterUniforms: OpenWorldWaterUniforms;
  floatingYacht: THREE.Object3D | null;
  getFloatingYacht: () => THREE.Object3D | null;
  petalUniforms: OpenWorldPetalUniforms | null;
  originOffsetUniform: { value: THREE.Vector3 };
  windTimeUniform: { value: number };
  updateStreaming: (
    camX: number,
    camZ: number,
    camFwdX: number,
    camFwdZ: number,
    carX: number,
    carZ: number,
    onChunkLoaded?: (chunk: THREE.Group) => void,
    onChunkDisposed?: (chunk: THREE.Group) => void
  ) => void;
  disposeStreamer: () => void;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Builds an engineered 5-vertex-wide highway ribbon:
 *   [OuterLeftShoulderSkirt (-0.65m)] — [LeftEdge] — [Center] — [RightEdge] — [OuterRightShoulderSkirt (-0.65m)]
 * Road deck sits at exact getOpenWorldTerrainHeight(x, z) + OPEN_WORLD_ROAD_LIFT (100% locked to vehiclePhysics!),
 * while the beveled shoulder skirts drop seamlessly into the -0.42m depressed terrain trough so ZERO
 * terrain triangles can ever poke through the asphalt on curved hills!
 */
function createRoadRibbonMesh(
  points: Array<{ x: number; z: number }>,
  halfWidth: number,
  closed: boolean,
  asphaltMat: THREE.MeshStandardMaterial,
  laneMat: THREE.MeshStandardMaterial,
  shoulderMat: THREE.MeshStandardMaterial,
  yLift = OPEN_WORLD_ROAD_LIFT
): THREE.Group {
  const grp = new THREE.Group();
  const count = closed ? points.length + 1 : points.length;

  const roadPos: number[] = [];
  const roadNorm: number[] = [];
  const roadUv: number[] = [];
  const roadEdge: number[] = [];
  const roadIdx: number[] = [];

  const lanePos: number[] = [];
  const laneNorm: number[] = [];
  const laneUv: number[] = [];

  const skirtPos: number[] = [];
  const skirtNorm: number[] = [];
  const skirtUv: number[] = [];
  const skirtIdx: number[] = [];

  let accumDist = 0;
  const skirtOut = halfWidth + 3.45;
  const skirtDrop = 0.56;
  const TILE_METERS = 2.0; // Exact 1:1 world-space 2m x 2m micro-aggregate asphalt tiling (zero streaks!)

  for (let i = 0; i < count; i++) {
    const p = points[i % points.length];
    const pPrev = points[(i - 1 + points.length) % points.length];
    const pNext = points[(i + 1) % points.length];

    if (i > 0) {
      const prev = points[(i - 1) % points.length];
      accumDist += Math.hypot(p.x - prev.x, p.z - prev.z);
    }

    let tx: number;
    let tz: number;
    if (!closed && i === 0) {
      tx = pNext.x - p.x;
      tz = pNext.z - p.z;
    } else if (!closed && i === count - 1) {
      tx = p.x - pPrev.x;
      tz = p.z - pPrev.z;
    } else {
      tx = pNext.x - pPrev.x;
      tz = pNext.z - pPrev.z;
    }
    const tLen = Math.hypot(tx, tz) || 1;
    tx /= tLen;
    tz /= tLen;

    // Right perpendicular vector in XZ
    const rx = -tz;
    const rz = tx;

    const lx = p.x - rx * halfWidth;
    const lz = p.z - rz * halfWidth;
    const rxp = p.x + rx * halfWidth;
    const rzp = p.z + rz * halfWidth;

    const olx = p.x - rx * skirtOut;
    const olz = p.z - rz * skirtOut;
    const orx = p.x + rx * skirtOut;
    const orz = p.z + rz * skirtOut;

    const yL = getOpenWorldTerrainHeight(lx, lz) + yLift;
    const yC = getOpenWorldTerrainHeight(p.x, p.z) + yLift;
    const yR = getOpenWorldTerrainHeight(rxp, rzp) + yLift;
    const yOL = Math.min(yL - 0.14, getOpenWorldTerrainHeight(olx, olz) + 0.04);
    const yOR = Math.min(yR - 0.14, getOpenWorldTerrainHeight(orx, orz) + 0.04);
    const nC = sampleOpenWorld(p.x, p.z).normal;

    const vAsph = accumDist / TILE_METERS;
    const uHalf = halfWidth / TILE_METERS;
    const vSkirt = accumDist / 8.0;
    const vLane = accumDist / 18.0;

    // 3-vertex asphalt deck (L — C — R) with exact 1:1 world-space UVs & dedicated aRoadEdge attribute
    roadPos.push(lx, yL, lz, p.x, yC, p.z, rxp, yR, rzp);
    roadNorm.push(nC.x, nC.y, nC.z, nC.x, nC.y, nC.z, nC.x, nC.y, nC.z);
    roadUv.push(-uHalf, vAsph, 0, vAsph, uHalf, vAsph);
    roadEdge.push(1.0, 0.0, 1.0);

    const laneLift = 0.022;
    lanePos.push(lx, yL + laneLift, lz, p.x, yC + laneLift, p.z, rxp, yR + laneLift, rzp);
    laneNorm.push(nC.x, nC.y, nC.z, nC.x, nC.y, nC.z, nC.x, nC.y, nC.z);
    laneUv.push(0, vLane, 0.5, vLane, 1, vLane);

    // Left & Right feathered gravel/dirt shoulder skirts:
    // U = 0.0 at inner asphalt overlap edge (-0.35m tucked slightly under asphalt) -> U = 1.0 at outer terrain edge!
    const ilx = p.x - rx * (halfWidth - 0.35);
    const ilz = p.z - rz * (halfWidth - 0.35);
    const irx = p.x + rx * (halfWidth - 0.35);
    const irz = p.z + rz * (halfWidth - 0.35);
    skirtPos.push(
      olx, Math.max(yL - skirtDrop, yOL), olz,
      ilx, yL - 0.015, ilz,
      irx, yR - 0.015, irz,
      orx, Math.max(yR - skirtDrop, yOR), orz
    );
    skirtNorm.push(
      -rx * 0.32, 0.94, -rz * 0.32,
      nC.x, nC.y, nC.z,
      nC.x, nC.y, nC.z,
      rx * 0.32, 0.94, rz * 0.32
    );
    skirtUv.push(1, vSkirt, 0, vSkirt, 0, vSkirt, 1, vSkirt);

    if (i < count - 1) {
      const a0 = i * 3;
      const a1 = a0 + 1;
      const a2 = a0 + 2;
      const b0 = a0 + 3;
      const b1 = a0 + 4;
      const b2 = a0 + 5;
      // Positive +Y upward winding across both halves
      roadIdx.push(a0, a1, b0, a1, b1, b0);
      roadIdx.push(a1, a2, b1, a2, b2, b1);

      const s0 = i * 4;
      const s1 = s0 + 1;
      const s2 = s0 + 2;
      const s3 = s0 + 3;
      const t0 = s0 + 4;
      const t1 = s0 + 5;
      const t2 = s0 + 6;
      const t3 = s0 + 7;
      skirtIdx.push(s0, s1, t0, s1, t1, t0);
      skirtIdx.push(s2, s3, t2, s3, t3, t2);
    }
  }

  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
  roadGeo.setAttribute('normal', new THREE.Float32BufferAttribute(roadNorm, 3));
  roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUv, 2));
  roadGeo.setAttribute('aRoadEdge', new THREE.Float32BufferAttribute(roadEdge, 1));
  roadGeo.setIndex(roadIdx);
  const roadMesh = new THREE.Mesh(roadGeo, asphaltMat);
  roadMesh.receiveShadow = true;
  grp.add(roadMesh);

  const laneGeo = new THREE.BufferGeometry();
  laneGeo.setAttribute('position', new THREE.Float32BufferAttribute(lanePos, 3));
  laneGeo.setAttribute('normal', new THREE.Float32BufferAttribute(laneNorm, 3));
  laneGeo.setAttribute('uv', new THREE.Float32BufferAttribute(laneUv, 2));
  laneGeo.setIndex(roadIdx);
  const laneMesh = new THREE.Mesh(laneGeo, laneMat);
  laneMesh.receiveShadow = true;
  grp.add(laneMesh);

  const skirtGeo = new THREE.BufferGeometry();
  skirtGeo.setAttribute('position', new THREE.Float32BufferAttribute(skirtPos, 3));
  skirtGeo.setAttribute('normal', new THREE.Float32BufferAttribute(skirtNorm, 3));
  skirtGeo.setAttribute('uv', new THREE.Float32BufferAttribute(skirtUv, 2));
  skirtGeo.setIndex(skirtIdx);
  const skirtMesh = new THREE.Mesh(skirtGeo, shoulderMat);
  skirtMesh.receiveShadow = true;
  grp.add(skirtMesh);

  return grp;
}

/**
 * Builds Forza Horizon 6-style Galvanized Steel W-Beam Highway Guardrails + Steel Posts
 * along curved mountain passes and scenic waterfront shoulders (grounded cleanly outside asphalt).
 */
function buildHighwayGuardrails(
  parent: THREE.Group,
  curves: Array<{ points: Array<{ x: number; z: number }>; halfWidth: number; skipBridge?: boolean }>,
  railTex: THREE.CanvasTexture,
  isSoftwareGl: boolean
): void {
  const railMat = new THREE.MeshStandardMaterial({
    color: 0xa4adb8,
    map: railTex,
    bumpMap: railTex,
    bumpScale: 0.08,
    metalness: 0.56,
    roughness: 0.48,
    envMapIntensity: 0.62,
  });
  const postMat = new THREE.MeshStandardMaterial({
    color: 0x525a64,
    metalness: 0.58,
    roughness: 0.56,
  });
  const reflectorMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });

  const segItems: Array<{ x: number; y: number; z: number; yaw: number; pitch: number; len: number }> = [];
  const postItems: Array<{ x: number; y: number; z: number; yaw: number }> = [];

  for (const curve of curves) {
    const pts = curve.points;
    const offsetOut = curve.halfWidth + 0.55;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      const mx = (p0.x + p1.x) * 0.5;
      const mz = (p0.z + p1.z) * 0.5;
      // Leave bridge span clean for its architectural glass parapets
      if (curve.skipBridge && mx > 158 && mx < 226) continue;
      // Leave downtown intersections clear
      if (Math.abs(mx) < 156 && Math.abs(mz) < 156 && Math.abs(mx - 115) > 22) continue;

      const dx = p1.x - p0.x;
      const dz = p1.z - p0.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.2) continue;
      const tx = dx / len;
      const tz = dz / len;
      const rx = -tz;
      const rz = tx;
      const yaw = Math.atan2(dx, dz);

      for (const side of [-1, 1]) {
        const ax = p0.x + rx * side * offsetOut;
        const az = p0.z + rz * side * offsetOut;
        const bx = p1.x + rx * side * offsetOut;
        const bz = p1.z + rz * side * offsetOut;
        const ay = getOpenWorldTerrainHeight(ax, az) + OPEN_WORLD_ROAD_LIFT;
        const by = getOpenWorldTerrainHeight(bx, bz) + OPEN_WORLD_ROAD_LIFT;
        const pitch = -Math.atan2(by - ay, len);
        segItems.push({
          x: (ax + bx) * 0.5,
          y: (ay + by) * 0.5 + 0.64,
          z: (az + bz) * 0.5,
          yaw,
          pitch,
          len: len + 0.14,
        });
        if (i % 2 === 0) {
          postItems.push({ x: ax, y: ay + 0.34, z: az, yaw });
        }
      }
    }
  }

  const dummy = new THREE.Object3D();
  if (segItems.length > 0) {
    const railGeo = new THREE.BoxGeometry(0.11, 0.34, 1.0);
    const railMesh = new THREE.InstancedMesh(railGeo, railMat, segItems.length);
    for (let i = 0; i < segItems.length; i++) {
      const s = segItems[i];
      dummy.position.set(s.x, s.y, s.z);
      dummy.rotation.set(s.pitch, s.yaw, 0, 'YXZ');
      dummy.scale.set(1, 1, s.len);
      dummy.updateMatrix();
      railMesh.setMatrixAt(i, dummy.matrix);
    }
    railMesh.castShadow = !isSoftwareGl;
    railMesh.receiveShadow = !isSoftwareGl;
    railMesh.instanceMatrix.needsUpdate = true;
    railMesh.computeBoundingSphere();
    parent.add(railMesh);
  }

  if (postItems.length > 0) {
    const postGeo = new THREE.BoxGeometry(0.12, 0.92, 0.12);
    const reflGeo = new THREE.BoxGeometry(0.14, 0.12, 0.08);
    const postMesh = new THREE.InstancedMesh(postGeo, postMat, postItems.length);
    const reflMesh = new THREE.InstancedMesh(reflGeo, reflectorMat, postItems.length);
    for (let i = 0; i < postItems.length; i++) {
      const p = postItems[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      postMesh.setMatrixAt(i, dummy.matrix);

      dummy.position.set(p.x, p.y + 0.44, p.z);
      dummy.updateMatrix();
      reflMesh.setMatrixAt(i, dummy.matrix);
    }
    postMesh.castShadow = !isSoftwareGl;
    postMesh.receiveShadow = !isSoftwareGl;
    postMesh.instanceMatrix.needsUpdate = true;
    postMesh.computeBoundingSphere();
    reflMesh.instanceMatrix.needsUpdate = true;
    reflMesh.computeBoundingSphere();
    parent.add(postMesh, reflMesh);
  }
}

/**
 * Builds Forza Horizon 6 Japan-inspired Sakura Cherry Blossom Trees lining the Lagoon Waterfront
 * Promenade & Highland Pass, plus gently drifting sunlit pink cherry petals in the air!
 */
function buildSakuraBlossomsAndPetals(
  parent: THREE.Group,
  textures: ProceduralTextureSet,
  isSoftwareGl: boolean,
  windTimeUniform: { value: number },
  railTex: THREE.CanvasTexture,
  treeColliders: OpenWorldTreeCollider[] | null,
  sunDirUniform: { value: THREE.Vector3 },
  sharedPetalUniforms?: OpenWorldPetalUniforms,
  cachedBlossomTex?: THREE.CanvasTexture,
  cachedBlossomMat?: THREE.MeshStandardMaterial,
  cachedBarkTex?: THREE.CanvasTexture,
  cachedSakuraDepthMat?: THREE.MeshDepthMaterial,
  cachedSakuraTrunkGeo?: THREE.BufferGeometry
): { petalUniforms: OpenWorldPetalUniforms; blossomMat: THREE.MeshStandardMaterial } {
  const sakuraSpots: Array<{
    x: number;
    y: number;
    z: number;
    scale: number;
    yaw: number;
    overhangX: number;
    overhangZ: number;
  }> = [];

  // 1. Forza Horizon 6 Sakura Cherry Blossom Tunnel along Lagoon Waterfront Promenade (x = 115, z = 120..204)
  for (let z = 120; z <= 204; z += 12) {
    // West embankment (right side looking North) — gnarled trees leaning East (+X) right over the asphalt!
    const lx = 103.6 + Math.sin(z * 0.21) * 0.7;
    sakuraSpots.push({
      x: lx,
      y: Math.max(CITY_DECK_Y + 0.4, getOpenWorldTerrainHeight(lx, z)),
      z,
      scale: 1.06 + ((z * 7) % 5) * 0.06,
      yaw: 0.08 + Math.sin(z * 0.37) * 0.26,
      overhangX: 4.4,
      overhangZ: Math.sin(z * 0.31) * 1.1,
    });
    // East lakeside bank (left side looking North, skip timber pier boardwalk opening z = 150..173)
    if (z < 150 || z > 173) {
      const rx = 125.6 + Math.cos(z * 0.19) * 0.45;
      sakuraSpots.push({
        x: rx,
        y: CITY_DECK_Y + 0.05,
        z: z + 4.5,
        scale: 1.04 + ((z * 11) % 5) * 0.05,
        yaw: Math.PI + Math.cos(z * 0.29) * 0.25,
        overhangX: -4.5,
        overhangZ: Math.cos(z * 0.27) * 1.0,
      });
    }
  }

  // 1b. Two-Ring 28-Tree Panoramic Sakura Hillside Grove framing the Emerald Lagoon far shoreline!
  for (let ring = 0; ring < 2; ring++) {
    const count = ring === 0 ? 16 : 12;
    const extraR = ring === 0 ? 10.5 : 23.5;
    for (let i = 0; i < count; i++) {
      const ang = -0.45 + (i / (count - 1)) * 2.45 + ring * 0.09;
      const lx = LAGOON_CENTER_X + Math.cos(ang) * (LAGOON_RX + extraR + (i % 3) * 3.2);
      const lz = LAGOON_CENTER_Z + Math.sin(ang) * (LAGOON_RZ + extraR * 0.92 + ((i + 1) % 3) * 3.0);
      const w = getLagoonWaterInfo(lx, lz);
      const road = getOpenWorldRoadProximity(lx, lz);
      if ((!w.inWater || w.depth < 0.06) && road.dist > road.halfWidth + 4.6) {
        const sy = getOpenWorldTerrainHeight(lx, lz);
        if (sy > 13.4) {
          sakuraSpots.push({
            x: lx,
            y: sy,
            z: lz,
            scale: 1.12 + (i % 4) * 0.12 + ring * 0.1,
            yaw: ang + 1.25,
            overhangX: -Math.cos(ang) * 2.2,
            overhangZ: -Math.sin(ang) * 2.2,
          });
        }
      }
    }
  }

  // 2. Scenic Sakura Grove along Highland Pass western approach & Crystal River overlook!
  for (let x = 148; x <= 295; x += 19) {
    if (x > 160 && x < 224) continue; // Keep bridge clear
    const cz = highlandPassZ(x);
    for (const side of [-1, 1]) {
      const sz = cz + side * 13.6;
      const w = getLagoonWaterInfo(x, sz);
      if (w.inWater && w.depth > 0.12) continue;
      const sy = getOpenWorldTerrainHeight(x, sz);
      if (sy > 13.5) {
        sakuraSpots.push({
          x,
          y: sy,
          z: sz,
          scale: 1.02 + ((x * 5) % 4) * 0.09,
          yaw: side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5,
          overhangX: 0,
          overhangZ: -side * 3.2,
        });
      }
    }
  }

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  // Organic gnarled multi-segment spline Sakura bark skeleton (flared roots + curved bole + 3 arching boughs in 1 draw call!)
  const trunkGeo = cachedSakuraTrunkGeo ?? createSakuraSplineTrunkGeo();

  const barkMat = new THREE.MeshStandardMaterial({
    color: 0xb29e8d,
    vertexColors: true,
    map: cachedBarkTex ?? textures.cliffMap,
    bumpMap: textures.cliffBump,
    bumpScale: 0.24,
    roughness: 0.90,
    metalness: 0.02,
  });

  // Photorealistic 512px Alpha-Cutout Sakura Cherry Blossom Canopy (reuses cached texture/material for zero chunk-load stutter!)
  const blossomTex = cachedBlossomTex ?? createBotanicalClusterTexture('sakura');
  const blossomGeo = createBotanicalCanopyGeo(6.2, 5.1, 10);
  let blossomMat: THREE.MeshStandardMaterial;
  if (cachedBlossomMat) {
    blossomMat = cachedBlossomMat;
  } else {
    blossomMat = new THREE.MeshStandardMaterial({
      color: 0xf6eef2,
      map: blossomTex,
      alphaTest: 0.4,
      side: THREE.DoubleSide,
      roughness: 0.84,
      metalness: 0.0,
      envMapIntensity: 0.35,
    });
    blossomMat.onBeforeCompile = (shader) => {
      shader.uniforms.uWindTime = windTimeUniform;
      shader.uniforms.uSunDir = sunDirUniform;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uWindTime;
          varying float vCrownAo;
          varying vec3 vSakuraWorldPos;
          varying vec3 vSakuraWorldNormal;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float sPhase = 0.0;
          #ifdef USE_INSTANCING
            sPhase = instanceMatrix[3].x * 0.17 + instanceMatrix[3].z * 0.21;
          #endif
          vCrownAo = clamp((transformed.y + 2.6) / 5.4, 0.0, 1.0);
          float flex = clamp((transformed.y + 2.1) * 0.24, 0.0, 1.15);
          // Primary coastal breeze sway + secondary gust + high-frequency blossom sprig flutter
          float gust = sin(uWindTime * 1.45 + sPhase + transformed.y * 0.35) * 0.34
                     + sin(uWindTime * 2.65 + sPhase * 1.7 + transformed.x * 0.7) * 0.12;
          float crossGust = cos(uWindTime * 1.15 + sPhase * 1.25 + transformed.z * 0.4) * 0.26;
          float flutter = sin(uWindTime * 4.8 + position.x * 2.4 + position.z * 2.1 + sPhase * 2.3) * 0.085;
          transformed.x += (gust + flutter) * flex;
          transformed.y += sin(uWindTime * 2.9 + sPhase + position.x * 1.3) * 0.075 * flex;
          transformed.z += (crossGust + flutter * 0.7) * flex;`
        )
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
          vec4 sWp = vec4(transformed, 1.0);
          vec3 sWn = objectNormal;
          #ifdef USE_INSTANCING
            sWp = instanceMatrix * sWp;
            sWn = mat3(instanceMatrix) * sWn;
          #endif
          vSakuraWorldPos = (modelMatrix * sWp).xyz;
          vSakuraWorldNormal = normalize(mat3(modelMatrix) * sWn);`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform vec3 uSunDir;
          varying float vCrownAo;
          varying vec3 vSakuraWorldPos;
          varying vec3 vSakuraWorldNormal;`
        )
        .replace(
          '#include <normal_fragment_begin>',
          `#include <normal_fragment_begin>
          // Keep outward/upward spherical canopy normal on both sides of DoubleSide leaf cards
          normal = normalize( vNormal );
          nonPerturbedNormal = normal;`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float sSunElev = smoothstep(-0.04, 0.22, uSunDir.y);
          float sSunWrap = clamp((dot(normalize(vSakuraWorldNormal), uSunDir) + 0.52) / 1.52, 0.0, 1.0);
          float aoShade = mix(0.36, 1.02, vCrownAo) * mix(1.0, 0.78 + 0.28 * sSunWrap, sSunElev);
          diffuseColor.rgb *= aoShade;`
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          // Restrained natural sun-backlit petal translucency (never glows like neon at dusk/night)
          float sSunElev2 = smoothstep(-0.04, 0.22, uSunDir.y);
          vec3 sViewDir = normalize(vSakuraWorldPos - cameraPosition);
          float sBacklit = pow(max(dot(sViewDir, uSunDir), 0.0), 3.4);
          float sSunWrap2 = clamp((dot(normalize(vSakuraWorldNormal), uSunDir) + 0.55) / 1.55, 0.0, 1.0);
          vec3 sSssCol = mix(diffuseColor.rgb, vec3(0.95, 0.80, 0.74), 0.32);
          totalEmissiveRadiance += sSssCol * sSunElev2 * (0.025 * sSunWrap2 + 0.03 * vCrownAo + 0.16 * sBacklit * (0.35 + 0.65 * vCrownAo));`
        );
    };
  }

  const sTrunks = new THREE.InstancedMesh(trunkGeo, barkMat, sakuraSpots.length);
  // 2 fuller overlapping blossom crowns with alpha-tested customDepthMaterial cast dappled cherry shadows onto asphalt & car roof!
  const sCanopyA = new THREE.InstancedMesh(blossomGeo, blossomMat, sakuraSpots.length);
  const sCanopyB = new THREE.InstancedMesh(blossomGeo, blossomMat, sakuraSpots.length);
  const sakuraDepthMat =
    cachedSakuraDepthMat ?? createFoliageDepthMat(blossomTex, 0.4, windTimeUniform, 'sakura');
  sCanopyA.customDepthMaterial = sakuraDepthMat;
  sCanopyB.customDepthMaterial = sakuraDepthMat;

  const sakuraPalette = [0xf8dae8, 0xf2bdd6, 0xfff0f6, 0xebb0cc, 0xf9e2ec, 0xf3cbe0];
  for (let i = 0; i < sakuraSpots.length; i++) {
    const s = sakuraSpots[i];
    if (treeColliders) {
      treeColliders.push({
        x: s.x,
        z: s.z,
        radius: 0.58 * s.scale,
        baseY: s.y,
        height: 6.7 * s.scale,
      });
    }

    // Natural organic trunk lean variety (±7°) while keeping root collar anchored at exact collider XZ
    const leanX = Math.sin(i * 2.13 + s.z * 0.11) * 0.11;
    const leanZ = Math.cos(i * 1.71 + s.x * 0.09) * 0.11;
    dummy.position.set(s.x, s.y, s.z);
    dummy.rotation.set(leanX, s.yaw, leanZ, 'YXZ');
    dummy.scale.setScalar(s.scale);
    dummy.updateMatrix();
    sTrunks.setMatrixAt(i, dummy.matrix);

    // 1. Low overarching main canopy reaching gracefully across the road to form the Sakura Tunnel
    dummy.position.set(
      s.x + s.overhangX * s.scale,
      s.y + 6.9 * s.scale,
      s.z + s.overhangZ * s.scale
    );
    dummy.rotation.set(0, s.yaw + 0.35, 0);
    dummy.scale.set(s.scale * 1.42, s.scale * 1.05, s.scale * 1.32);
    dummy.updateMatrix();
    sCanopyA.setMatrixAt(i, dummy.matrix);
    sCanopyA.setColorAt(i, color.setHex(sakuraPalette[i % sakuraPalette.length]));

    // 2. Wide sunlit upper blossom crown for lush silhouette layering against the blue sky
    dummy.position.set(
      s.x + s.overhangX * 0.48 * s.scale - Math.cos(s.yaw) * 1.05 * s.scale,
      s.y + 9.0 * s.scale,
      s.z + s.overhangZ * 0.48 * s.scale + Math.sin(s.yaw) * 1.05 * s.scale
    );
    dummy.rotation.set(0, s.yaw + 1.85, 0);
    dummy.scale.set(s.scale * 1.18, s.scale * 0.98, s.scale * 1.14);
    dummy.updateMatrix();
    sCanopyB.setMatrixAt(i, dummy.matrix);
    sCanopyB.setColorAt(i, color.setHex(sakuraPalette[(i + 2) % sakuraPalette.length]));
  }
  if (!isSoftwareGl) {
    sTrunks.castShadow = true;
    sTrunks.receiveShadow = true;
    sCanopyA.castShadow = true;
    sCanopyB.castShadow = true;
  }
  for (const m of [sTrunks, sCanopyA, sCanopyB]) {
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.computeBoundingSphere();
    parent.add(m);
  }

  // 2a. Forza Horizon 6 Mossy Stone Retaining Wall + Iron Top Fence (West shoulder x = 104.8) & Galvanized W-Beam Lakeside Guardrail (East shoulder x = 124.4)
  const wallCanvas = document.createElement('canvas');
  wallCanvas.width = 256;
  wallCanvas.height = 128;
  const wCtx = wallCanvas.getContext('2d');
  if (wCtx) {
    // Weathered Japanese stone embankment blocks with damp dark-green moss overhang
    wCtx.fillStyle = '#504e49';
    wCtx.fillRect(0, 0, 256, 128);
    const wRand = seededRand(44192);
    for (let i = 0; i < 720; i++) {
      const shade = 52 + Math.floor(wRand() * 48);
      wCtx.fillStyle = `rgba(${shade}, ${shade - 2}, ${shade - 6}, 0.34)`;
      wCtx.fillRect(wRand() * 256, wRand() * 128, 3 + wRand() * 11, 2 + wRand() * 8);
    }
    // Expansion joints & masonry block lines
    wCtx.strokeStyle = 'rgba(32, 30, 28, 0.55)';
    wCtx.lineWidth = 2;
    for (let x = 0; x <= 256; x += 64) {
      wCtx.beginPath();
      wCtx.moveTo(x, 0);
      wCtx.lineTo(x, 128);
      wCtx.stroke();
    }
    wCtx.beginPath();
    wCtx.moveTo(0, 64);
    wCtx.lineTo(256, 64);
    wCtx.stroke();
    // Lush dark green moss overhanging the top 32px of the stone wall (matches Forza Horizon 6 reference!)
    for (let m = 0; m < 160; m++) {
      const mx = wRand() * 256;
      const my = wRand() * 34;
      wCtx.fillStyle =
        wRand() < 0.55 ? 'rgba(54, 78, 38, 0.72)' : 'rgba(78, 102, 46, 0.62)';
      wCtx.beginPath();
      wCtx.ellipse(mx, my, 4 + wRand() * 9, 3 + wRand() * 7, 0, 0, Math.PI * 2);
      wCtx.fill();
    }
  }
  const wallTex = new THREE.CanvasTexture(wallCanvas);
  wallTex.colorSpace = THREE.SRGBColorSpace;
  wallTex.wrapS = THREE.RepeatWrapping;
  wallTex.wrapT = THREE.ClampToEdgeWrapping;
  wallTex.repeat.set(16, 1);

  const stoneWallMat = new THREE.MeshStandardMaterial({
    map: wallTex,
    bumpMap: textures.cliffBump,
    bumpScale: 0.24,
    roughness: 0.92,
    metalness: 0.04,
  });
  const westWall = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.75, 84), stoneWallMat);
  westWall.position.set(104.7, CITY_DECK_Y + 1.22, 160);
  westWall.castShadow = !isSoftwareGl;
  westWall.receiveShadow = !isSoftwareGl;
  parent.add(westWall);

  // Mossy earth cap on top of the retaining wall
  const mossCapMat = new THREE.MeshStandardMaterial({
    color: 0x4b6334,
    bumpMap: textures.groundDetailMap,
    bumpScale: 0.2,
    roughness: 0.95,
  });
  const mossCap = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.28, 84.2), mossCapMat);
  mossCap.position.set(104.65, CITY_DECK_Y + 2.66, 160);
  mossCap.castShadow = !isSoftwareGl;
  mossCap.receiveShadow = !isSoftwareGl;
  parent.add(mossCap);

  // Corrugated Galvanized Steel W-Beam rail & posts (authentic weathered steel, zero flat white glare!)
  const lakesideRailTex = railTex.clone();
  lakesideRailTex.repeat.set(9, 1);
  lakesideRailTex.needsUpdate = true;
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0xa4adb8,
    map: lakesideRailTex,
    bumpMap: lakesideRailTex,
    bumpScale: 0.08,
    roughness: 0.48,
    metalness: 0.56,
    envMapIntensity: 0.62,
  });
  const postMat = new THREE.MeshStandardMaterial({
    color: 0x525a64,
    roughness: 0.56,
    metalness: 0.6,
  });

  // Top iron safety fence along the mossy retaining wall
  const fenceTopRail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 82), postMat);
  fenceTopRail.position.set(104.9, CITY_DECK_Y + 3.85, 160);
  fenceTopRail.castShadow = !isSoftwareGl;
  parent.add(fenceTopRail);
  const fenceMidRail = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.06, 82), postMat);
  fenceMidRail.position.set(104.9, CITY_DECK_Y + 3.3, 160);
  fenceMidRail.castShadow = !isSoftwareGl;
  parent.add(fenceMidRail);

  const fencePostGeo = new THREE.BoxGeometry(0.08, 1.25, 0.08);
  const fencePosts = new THREE.InstancedMesh(fencePostGeo, postMat, 22);
  for (let p = 0; p < 22; p++) {
    dummy.position.set(104.9, CITY_DECK_Y + 3.32, 120 + p * 3.8);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    fencePosts.setMatrixAt(p, dummy.matrix);
  }
  fencePosts.castShadow = !isSoftwareGl;
  fencePosts.instanceMatrix.needsUpdate = true;
  parent.add(fencePosts);

  // East lakeside galvanized steel W-beam highway guardrail (two segments, leaving clean boardwalk opening for the pier z = 153..171)
  for (const [zStart, zEnd] of [
    [118, 153],
    [171, 204],
  ]) {
    const len = zEnd - zStart;
    const zMid = (zStart + zEnd) * 0.5;
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.36, len), steelMat);
    beam.position.set(124.5, CITY_DECK_Y + OPEN_WORLD_ROAD_LIFT + 0.66, zMid);
    beam.castShadow = !isSoftwareGl;
    beam.receiveShadow = !isSoftwareGl;
    parent.add(beam);

    const postCount = Math.max(2, Math.floor(len / 3.4) + 1);
    const guardPostGeo = new THREE.BoxGeometry(0.11, 0.92, 0.11);
    const guardPosts = new THREE.InstancedMesh(guardPostGeo, postMat, postCount);
    for (let k = 0; k < postCount; k++) {
      const pz = zStart + (k / (postCount - 1)) * len;
      dummy.position.set(124.64, CITY_DECK_Y + OPEN_WORLD_ROAD_LIFT + 0.44, pz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      guardPosts.setMatrixAt(k, dummy.matrix);
    }
    guardPosts.castShadow = !isSoftwareGl;
    guardPosts.receiveShadow = !isSoftwareGl;
    guardPosts.instanceMatrix.needsUpdate = true;
    parent.add(guardPosts);
  }

  // 2b. Photorealistic Forza Horizon 6 Windswept Sakura Micro-Petal Shoulder Drifts (1024px fine petal confetti!)
  const fallenCanvas = document.createElement('canvas');
  fallenCanvas.width = 1024;
  fallenCanvas.height = 1024;
  const fCtx = fallenCanvas.getContext('2d');
  if (fCtx) {
    fCtx.clearRect(0, 0, 1024, 1024);
    const fRand = seededRand(77213);
    // Soft pink curb-side petal accumulation wash along outer 18% shoulders
    const leftDrift = fCtx.createLinearGradient(0, 0, 210, 0);
    leftDrift.addColorStop(0, 'rgba(246, 208, 226, 0.52)');
    leftDrift.addColorStop(0.55, 'rgba(246, 208, 226, 0.18)');
    leftDrift.addColorStop(1, 'rgba(246, 208, 226, 0.0)');
    fCtx.fillStyle = leftDrift;
    fCtx.fillRect(0, 0, 210, 1024);

    const rightDrift = fCtx.createLinearGradient(1024, 0, 814, 0);
    rightDrift.addColorStop(0, 'rgba(246, 208, 226, 0.52)');
    rightDrift.addColorStop(0.55, 'rgba(246, 208, 226, 0.18)');
    rightDrift.addColorStop(1, 'rgba(246, 208, 226, 0.0)');
    fCtx.fillStyle = rightDrift;
    fCtx.fillRect(814, 0, 210, 1024);

    // 7,500 tiny individual micro-petals arranged in organic wind-swept streaks (zero huge polka dots!)
    for (let k = 0; k < 7500; k++) {
      const fx = fRand() * 1024;
      const fy = fRand() * 1024;
      const edgeBias = Math.abs(fx - 512) / 512;
      const windWave = 0.5 + 0.5 * Math.sin(fy * 0.022 + fx * 0.012);
      const prob = 0.05 + Math.pow(edgeBias, 1.9) * 0.88 + windWave * edgeBias * 0.22;
      if (fRand() > prob) continue;
      const tone = fRand();
      fCtx.fillStyle =
        tone < 0.42
          ? 'rgba(255, 224, 238, 0.88)'
          : tone < 0.78
            ? 'rgba(255, 245, 250, 0.82)'
            : 'rgba(232, 168, 198, 0.8)';
      const rx = 1.2 + fRand() * 1.9;
      const ry = 0.7 + fRand() * 1.1;
      fCtx.beginPath();
      fCtx.ellipse(fx, fy, rx, ry, fRand() * Math.PI, 0, Math.PI * 2);
      fCtx.fill();
    }
  }
  const fallenTex = new THREE.CanvasTexture(fallenCanvas);
  fallenTex.colorSpace = THREE.SRGBColorSpace;
  fallenTex.wrapS = THREE.RepeatWrapping;
  fallenTex.wrapT = THREE.RepeatWrapping;
  fallenTex.repeat.set(1, 6);
  fallenTex.anisotropy = 4;
  const fallenMat = new THREE.MeshStandardMaterial({
    map: fallenTex,
    transparent: true,
    depthWrite: false,
    roughness: 0.88,
    polygonOffset: true,
    polygonOffsetFactor: -5,
    polygonOffsetUnits: -5,
  });
  const fallenGeo = new THREE.PlaneGeometry(18.2, 88);
  fallenGeo.rotateX(-Math.PI / 2);
  const fallenCarpet = new THREE.Mesh(fallenGeo, fallenMat);
  fallenCarpet.position.set(115, CITY_DECK_Y + OPEN_WORLD_ROAD_LIFT + 0.018, 160);
  fallenCarpet.receiveShadow = !isSoftwareGl;
  parent.add(fallenCarpet);

  // 3. GPU-Instanced 3D Cupped Tumbling Sakura Petals (2,200 3D petals swirling in wind & car slipstream!)
  const petalCount = 2200;
  // Build a delicate curved, heart-notched 3D sakura petal mesh (6 vertices, 4 triangles)
  const petalBaseGeo = new THREE.BufferGeometry();
  const petalVerts = new Float32Array([
    0.0, 0.0, -0.055,      // 0: petal base stem
    -0.052, 0.012, -0.005, // 1: left mid curve
    0.052, 0.012, -0.005,  // 2: right mid curve
    -0.036, 0.004, 0.055,  // 3: left tip lobe
    0.0, 0.009, 0.038,     // 4: delicate center sakura notch
    0.036, 0.004, 0.055,   // 5: right tip lobe
  ]);
  const petalUvs = new Float32Array([
    0.5, 0.0,
    0.0, 0.45,
    1.0, 0.45,
    0.15, 1.0,
    0.5, 0.82,
    0.85, 1.0,
  ]);
  petalBaseGeo.setAttribute('position', new THREE.BufferAttribute(petalVerts, 3));
  petalBaseGeo.setAttribute('uv', new THREE.BufferAttribute(petalUvs, 2));
  petalBaseGeo.setIndex([0, 1, 2, 1, 3, 4, 1, 4, 2, 2, 4, 5]);
  petalBaseGeo.computeVertexNormals();

  const pOrigin = new Float32Array(petalCount * 3);
  const pSeed = new Float32Array(petalCount * 4);
  const rand = seededRand(90210);
  for (let i = 0; i < petalCount; i++) {
    let px: number;
    let pz: number;
    const zone = i / petalCount;
    if (zone < 0.56) {
      // Sakura Lagoon Promenade & lakeside canopy tunnel (densest foreground shower!)
      px = 92 + rand() * 58;
      pz = 108 + rand() * 108;
    } else if (zone < 0.78) {
      // Downtown Pacific Bay Sakura Boulevard & Town Plazas
      if (rand() < 0.55) {
        px = (rand() - 0.5) * 44;
        pz = -125 + rand() * 250;
      } else {
        px = -125 + rand() * 250;
        pz = (rand() - 0.5) * 44;
      }
    } else {
      // Highland Blossom Pass & Crystal River overlook
      px = 140 + rand() * 165;
      pz = highlandPassZ(px) + (rand() - 0.5) * 46;
    }
    const baseY = getOpenWorldTerrainHeight(px, pz) + 0.4;
    pOrigin[i * 3] = px;
    pOrigin[i * 3 + 1] = baseY + 1.2 + rand() * 12.0;
    pOrigin[i * 3 + 2] = pz;
    pSeed[i * 4] = rand() * Math.PI * 2;     // phase
    pSeed[i * 4 + 1] = 0.55 + rand() * 0.9;  // fall speed
    pSeed[i * 4 + 2] = 0.8 + rand() * 1.4;   // drift amp
    pSeed[i * 4 + 3] = 0.85 + rand() * 0.95; // petal size scale
  }

  petalBaseGeo.setAttribute('aOrigin', new THREE.InstancedBufferAttribute(pOrigin, 3));
  petalBaseGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(pSeed, 4));

  const petalUniforms: OpenWorldPetalUniforms = sharedPetalUniforms ?? {
    uTime: { value: 0 },
    uNightMix: { value: 0 },
    uSunDir: { value: sunDirUniform.value.clone() },
    uCarPos: { value: new THREE.Vector3(115, 16, 155) },
    uCarSpeed: { value: 0 },
  };
  const petalMat = new THREE.ShaderMaterial({
    uniforms: petalUniforms,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    vertexShader: `
      attribute vec3 aOrigin;
      attribute vec4 aSeed;
      uniform float uTime;
      uniform vec3 uCarPos;
      uniform float uCarSpeed;
      varying vec2 vUv;
      varying float vShade;
      varying float vDistFade;

      mat3 rotEuler(float ax, float ay, float az) {
        float cx = cos(ax), sx = sin(ax);
        float cy = cos(ay), sy = sin(ay);
        float cz = cos(az), sz = sin(az);
        return mat3(
          cy*cz, -cy*sz, sy,
          sx*sy*cz + cx*sz, -sx*sy*sz + cx*cz, -sx*cy,
          -cx*sy*cz + sx*sz, cx*sy*sz + sx*cz, cx*cy
        );
      }

      void main() {
        vUv = uv;
        float phase = aSeed.x;
        float speed = aSeed.y;
        float amp = aSeed.z;
        float sc = aSeed.w;
        float t = uTime * speed + phase;

        // Looping graceful descent from overhanging boughs down to road level
        float cycleH = 12.2;
        float drop = mod(uTime * 0.92 * speed + phase * 3.1, cycleH);
        vec3 wp = aOrigin;
        wp.y = aOrigin.y - drop + 1.4;
        wp.x += sin(t * 0.85) * 2.8 * amp + cos(t * 0.37 + phase) * 1.6;
        wp.z += cos(t * 0.72) * 2.4 * amp + sin(t * 0.41 + phase * 1.3) * 1.4;

        // Aerodynamic slipstream wake swirl as the McLaren rockets past
        vec3 fromCar = wp - uCarPos;
        float carDist = length(fromCar);
        float wakeMask = smoothstep(20.0, 2.2, carDist) * clamp(uCarSpeed / 32.0, 0.0, 1.4);
        if (wakeMask > 0.001) {
          float swirlAng = uTime * 7.5 + phase * 3.0;
          vec3 radial = normalize(vec3(fromCar.x, 0.0, fromCar.z) + vec3(0.001));
          vec3 tangent = vec3(-radial.z, 0.0, radial.x);
          wp += (radial * 2.2 + tangent * (1.8 * sin(swirlAng))) * wakeMask;
          wp.y += (1.9 + 1.2 * cos(swirlAng)) * wakeMask;
        }

        // Tumbling 3D flutter rotation
        float rx = t * 2.6 + wakeMask * 6.0;
        float ry = t * 1.9 + phase * 1.7;
        float rz = sin(t * 2.2 + phase) * 1.4;
        vec3 localPos = rotEuler(rx, ry, rz) * (position * (1.35 * sc));

        vec4 worldPos = modelMatrix * vec4(wp + localPos, 1.0);
        float camDist = length(worldPos.xyz - cameraPosition);
        vDistFade = smoothstep(140.0, 52.0, camDist) * smoothstep(0.6, 2.2, camDist);
        vShade = 0.55 + 0.45 * abs(sin(rx * 0.85 + ry * 0.45));
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform float uNightMix;
      varying vec2 vUv;
      varying float vShade;
      varying float vDistFade;

      void main() {
        if (vDistFade < 0.02) discard;
        // Delicate rose base to sunlit ivory-blush petal tip gradient
        vec3 roseBase = vec3(0.95, 0.56, 0.74);
        vec3 softPink = vec3(1.0, 0.80, 0.89);
        vec3 ivoryTip = vec3(1.0, 0.96, 0.98);
        vec3 dayCol = mix(roseBase, mix(softPink, ivoryTip, vShade), smoothstep(0.05, 0.85, vUv.y));
        vec3 col = mix(dayCol, vec3(0.76, 0.66, 0.86), uNightMix);
        float alpha = mix(0.94, 0.52, uNightMix) * vDistFade;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const petalsMesh = new THREE.InstancedMesh(petalBaseGeo, petalMat, petalCount);
  const identMat = new THREE.Matrix4();
  for (let i = 0; i < petalCount; i++) {
    petalsMesh.setMatrixAt(i, identMat);
  }
  petalsMesh.instanceMatrix.needsUpdate = true;
  petalsMesh.frustumCulled = false;
  petalsMesh.renderOrder = 4;
  parent.add(petalsMesh);

  return { petalUniforms, blossomMat };
}

function createPortalBannerTexture(title: string, subtitle: string, badge: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#0c4f3b';
    ctx.fillRect(0, 0, 512, 128);
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, 496, 112);

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(26, 26, 68, 76);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 16px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('PAC', 60, 48);
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText(badge, 60, 86);

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.font = '800 32px sans-serif';
    ctx.fillText(title, 112, 62);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '700 17px sans-serif';
    ctx.fillText(subtitle, 112, 94);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Builds the GTA 6-grade GLSL Crystal Emerald Lagoon Pond & Winding River Surface:
 * - True analytic water depth per vertex (Beer-Lambert shallow turquoise -> deep emerald-teal)
 * - Dual-layer animated sunlit underwater caustics dancing on the visible sandy bottom
 * - Multi-octave flowing river current ripples & wind glints
 * - Physically-based Fresnel sky/sun/moon/neon city reflections
 * - Animated lacy white shoreline foam + smooth shoreline feathering (zero hard water edge!)
 */
function buildCrystalLagoonAndRiver(
  parent: THREE.Group,
  isSoftwareGl: boolean,
  waterNormalMap: THREE.Texture
): OpenWorldWaterUniforms {
  const xMin = 84;
  const xMax = 248;
  const zMin = RIVER_Z_MIN - 14;
  const zMax = LAGOON_CENTER_Z + 66;
  const segX = isSoftwareGl ? 76 : 112;
  const segZ = isSoftwareGl ? 136 : 196;

  const waterPos: number[] = [];
  const waterDepth: number[] = [];
  const waterFlow: number[] = [];
  const waterIdx: number[] = [];

  const gridCols = segX + 1;

  for (let iz = 0; iz <= segZ; iz++) {
    const vz = zMin + (iz / segZ) * (zMax - zMin);
    const wY = getWaterSurfaceY(vz);
    for (let ix = 0; ix <= segX; ix++) {
      const vx = xMin + (ix / segX) * (xMax - xMin);
      const info = getLagoonWaterInfo(vx, vz);
      // Compute raw depth ignoring bridge deck so crystal water flows continuously UNDER the bridge!
      const rawDepth = wY - info.bedY;
      // River current flows faster south of Lagoon (z < 140), calmer gentle swirl inside Lagoon Pond
      const riverFactor = clamp((155 - vz) / 45, 0, 1);
      waterPos.push(vx, wY, vz);
      waterDepth.push(rawDepth);
      waterFlow.push(riverFactor);
    }
  }

  // Only emit triangles that touch water (keeps GPU fragment work tight & ultra-smooth!)
  for (let iz = 0; iz < segZ; iz++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iz * gridCols + ix;
      const b = a + 1;
      const c = a + gridCols;
      const d = c + 1;
      const maxD = Math.max(waterDepth[a], waterDepth[b], waterDepth[c], waterDepth[d]);
      if (maxD > -0.35) {
        // Upward +Y winding
        waterIdx.push(a, c, b, b, c, d);
      }
    }
  }

  const waterGeo = new THREE.BufferGeometry();
  waterGeo.setAttribute('position', new THREE.Float32BufferAttribute(waterPos, 3));
  waterGeo.setAttribute('aDepth', new THREE.Float32BufferAttribute(waterDepth, 1));
  waterGeo.setAttribute('aFlow', new THREE.Float32BufferAttribute(waterFlow, 1));
  waterGeo.setIndex(waterIdx);
  waterGeo.computeBoundingSphere();

  const waterUniforms: OpenWorldWaterUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(-0.24, 0.43, 0.87).normalize() },
    uFogColor: { value: new THREE.Color(0x9ec5e4) },
    uFogDensity: { value: 0.00046 },
    uSkyLow: { value: new THREE.Color(0xbce2ff) },
    uSkyHigh: { value: new THREE.Color(0x2a76d4) },
    uSunSpec: { value: new THREE.Color(0xfff9e6) },
    uSpecStrength: { value: 1.15 },
    uNightMix: { value: 0.0 },
    uOriginOffset: { value: new THREE.Vector3(0, 0, 0) },
    uWaterNormalMap: { value: waterNormalMap },
  };

  const waterMat = new THREE.ShaderMaterial({
    uniforms: waterUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    vertexShader: `
      attribute float aDepth;
      attribute float aFlow;
      varying vec3 vWorldPos;
      varying float vDepth;
      varying float vFlow;
      uniform float uTime;

      void main() {
        vDepth = aDepth;
        vFlow = aFlow;
        vec3 p = position;
        // Subtle physical surface wave swell damped smoothly at shoreline
        float shoreDamp = smoothstep(0.0, 0.65, aDepth);
        float swell = sin(p.x * 0.24 + uTime * 1.45) * cos(p.z * 0.21 + uTime * (1.2 + aFlow * 1.1)) * 0.045;
        p.y += swell * shoreDamp;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      varying vec3 vWorldPos;
      varying float vDepth;
      varying float vFlow;
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform vec3 uSkyLow;
      uniform vec3 uSkyHigh;
      uniform vec3 uSunSpec;
      uniform float uSpecStrength;
      uniform float uNightMix;
      uniform vec3 uOriginOffset;
      uniform sampler2D uWaterNormalMap;

      // Crisp procedural caustic web network (shallow crystal lagoon look!)
      float causticPattern(vec2 uv, float t) {
        vec2 p = uv;
        float c1 = sin(p.x * 1.9 + sin(p.y * 1.6 + t * 1.15)) + cos(p.y * 2.1 + cos(p.x * 1.5 - t * 0.95));
        float c2 = sin((p.x + p.y) * 1.45 - t * 1.35) + cos((p.x - p.y) * 1.65 + t * 1.05);
        float web = 1.0 - smoothstep(0.0, 0.85, abs(c1 * 0.52 + c2 * 0.48));
        return pow(clamp(web, 0.0, 1.0), 2.2);
      }

      void main() {
        if (vDepth <= 0.004) discard;

        vec2 p = (vWorldPos + uOriginOffset).xz;
        // Downstream river flow offset (+Z -> -Z)
        vec2 flowP = p + vec2(0.0, uTime * (0.65 + vFlow * 2.35));

        // Dual-scrolling normal-mapped capillary wave ripples + fine micro-glitter octave
        vec2 nUv1 = flowP * 0.072 + vec2(uTime * 0.022, uTime * 0.036);
        vec2 nUv2 = p * 0.128 + vec2(-uTime * 0.031, uTime * 0.019);
        vec2 nUv3 = flowP * 0.27 + vec2(uTime * 0.045, -uTime * 0.034);
        vec3 nm1 = texture2D(uWaterNormalMap, nUv1).rgb * 2.0 - 1.0;
        vec3 nm2 = texture2D(uWaterNormalMap, nUv2).rgb * 2.0 - 1.0;
        vec3 nm3 = texture2D(uWaterNormalMap, nUv3).rgb * 2.0 - 1.0;
        float rippleCalm = smoothstep(0.02, 0.35, vDepth);
        vec2 ripXZ = (nm1.xy * 0.52 + nm2.xy * 0.38 + nm3.xy * 0.24) * (0.28 + 0.14 * vFlow) * (0.38 + 0.62 * rippleCalm);
        vec3 N = normalize(vec3(ripXZ.x, 1.0, ripXZ.y));

        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndotv = max(dot(N, V), 0.0);
        // Physically calibrated Schlick Fresnel for clear water (F0 = 0.02 -> crisp glancing sky mirror!)
        float fresnel = 0.02 + 0.98 * pow(1.0 - ndotv, 5.0);

        // Beer-Lambert depth-based tropical Emerald Lagoon color absorption
        float dNorm = clamp(vDepth / 3.8, 0.0, 1.0);
        vec3 wetSandTint = mix(vec3(0.42, 0.44, 0.36), vec3(0.08, 0.14, 0.18), uNightMix);
        vec3 shallowAqua = mix(vec3(0.11, 0.72, 0.70), vec3(0.04, 0.26, 0.34), uNightMix);
        vec3 midEmerald = mix(vec3(0.035, 0.46, 0.50), vec3(0.02, 0.15, 0.25), uNightMix);
        vec3 deepTeal = mix(vec3(0.014, 0.20, 0.31), vec3(0.01, 0.06, 0.14), uNightMix);

        vec3 waterBody = mix(shallowAqua, midEmerald, smoothstep(0.08, 0.48, dNorm));
        waterBody = mix(waterBody, deepTeal, smoothstep(0.45, 0.95, dNorm));

        // Animated underwater sunlit caustics visible through crystal-clear shallows!
        float caust = causticPattern(flowP * 0.32 + N.xz * 1.8, uTime * 0.9);
        float caustMask = exp(-vDepth * 0.72) * (1.0 - uNightMix * 0.78);
        vec3 causticLight = vec3(0.62, 0.98, 0.92) * caust * caustMask * 0.58;
        vec3 refracted = mix(wetSandTint, waterBody, smoothstep(0.02, 0.52, dNorm)) + causticLight;

        // Physically-based sky dome & sun-glow reflection using reflected ray elevation
        vec3 R = reflect(-V, N);
        float reflElev = clamp(R.y * 1.45, 0.0, 1.0);
        vec3 skyRefl = mix(uSkyLow, uSkyHigh, pow(reflElev, 0.65));
        float sunReflGlow = pow(max(dot(normalize(R), normalize(uSunDir)), 0.0), 14.0);
        skyRefl += uSunSpec * sunReflGlow * 0.38 * (1.0 - uNightMix * 0.7);
        // Subtle warm/cyan Downtown skyline reflection shimmer on night water
        float neonBands = (0.5 + 0.5 * sin(p.x * 0.16 + N.x * 9.0)) * (0.5 + 0.5 * cos(p.y * 0.12 + N.z * 9.0));
        skyRefl += mix(vec3(0.0, 0.55, 0.75), vec3(0.95, 0.48, 0.16), neonBands) * uNightMix * 0.34 * fresnel;

        vec3 col = mix(refracted, skyRefl, clamp(fresnel * 0.92 + 0.06, 0.0, 0.94));

        // Crisp sun/moon sparkle highlights & micro-glitter on normal-mapped wave crests
        vec3 L = normalize(uSunDir);
        vec3 H = normalize(L + V);
        float specSharp = pow(max(dot(N, H), 0.0), 260.0);
        float specBroad = pow(max(dot(N, H), 0.0), 36.0);
        col += uSunSpec * specSharp * 2.9 * uSpecStrength;
        col += uSunSpec * specBroad * 0.34 * uSpecStrength;

        // Multi-band lacy animated shoreline foam & gentle lapping wavelets along Emerald Lagoon banks
        float lapWave = sin(vDepth * 17.0 - uTime * 2.3 + nm1.x * 3.8 + nm2.y * 2.6) * 0.5 + 0.5;
        float foamNoise = clamp(0.5 + 0.5 * nm3.x + 0.35 * nm2.y, 0.0, 1.0);
        float innerFoam = (1.0 - smoothstep(0.015, 0.16, vDepth)) * (0.65 + 0.35 * foamNoise);
        float outerLace = (1.0 - smoothstep(0.08, 0.48, vDepth)) * smoothstep(0.42, 0.86, lapWave * foamNoise);
        float riverRapidFoam = vFlow * smoothstep(0.52, 0.88, foamNoise + abs(nm1.x) * 0.5) * 0.24;
        float totalFoam = clamp(innerFoam * 0.85 + outerLace * 0.65 + riverRapidFoam, 0.0, 0.88);
        vec3 foamCol = mix(vec3(0.95, 0.98, 1.0), vec3(0.45, 0.65, 0.78), uNightMix);
        col = mix(col, foamCol, totalFoam);

        // Smooth wet-sand-to-water shoreline feathering
        float alpha = clamp(smoothstep(0.0, 0.18, vDepth) * (0.48 + 0.50 * smoothstep(0.10, 1.45, vDepth) + fresnel * 0.26 + totalFoam * 0.36), 0.0, 0.97);

        // Distance atmospheric fog integration
        float dist = length(cameraPosition - vWorldPos);
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.renderOrder = 2;
  parent.add(waterMesh);

  return waterUniforms;
}

/**
 * Builds the Architectural White-Concrete Arched Crystal River Bridge (x = 160..224)
 * carrying East Highland Pass smoothly over the turquoise Crystal River!
 */
function buildCrystalRiverBridge(
  parent: THREE.Group,
  textures: ProceduralTextureSet,
  registerGlowMat: (nightHex: number, dayHex?: number, sunsetHex?: number) => THREE.MeshBasicMaterial
): void {
  const concreteMat = new THREE.MeshStandardMaterial({
    color: 0xe6ebf2,
    map: textures.concreteWallMap,
    roughness: 0.68,
    metalness: 0.08,
  });
  const pierMat = new THREE.MeshStandardMaterial({
    color: 0xb6c0cc,
    map: textures.concreteWallMap,
    roughness: 0.84,
    metalness: 0.06,
  });
  const cableMat = new THREE.MeshStandardMaterial({
    color: 0xdbe4ef,
    roughness: 0.28,
    metalness: 0.82,
  });
  const glassRailMat = new THREE.MeshStandardMaterial({
    color: 0x7dd3fc,
    transparent: true,
    opacity: 0.38,
    roughness: 0.14,
    metalness: 0.45,
  });
  const accentGlowMat = registerGlowMat(0x22e8ff, 0x94a3b8, 0x38bdf8);

  const xStart = 162;
  const xEnd = 222;
  const steps = 22;
  const halfDeck = 9.4;

  // Build bridge girder underside, glass guardrails, twin parabolic white arches & vertical hanger cables
  const leftArchPts: THREE.Vector3[] = [];
  const rightArchPts: THREE.Vector3[] = [];

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = xStart + (xEnd - xStart) * t;
    const z = highlandPassZ(x);
    const y = getOpenWorldTerrainHeight(x, z) + OPEN_WORLD_ROAD_LIFT;

    const dzdx = (highlandPassZ(x + 1.5) - highlandPassZ(x - 1.5)) / 3.0;
    const tLen = Math.hypot(1, dzdx) || 1;
    const rx = -dzdx / tLen;
    const rz = 1 / tLen;

    const archLift = Math.sin(t * Math.PI) * 9.8;
    leftArchPts.push(new THREE.Vector3(x - rx * halfDeck, y + archLift, z - rz * halfDeck));
    rightArchPts.push(new THREE.Vector3(x + rx * halfDeck, y + archLift, z + rz * halfDeck));

    // Segmental concrete bridge box-girder & side parapets
    if (i < steps) {
      const xNext = xStart + (xEnd - xStart) * ((i + 1) / steps);
      const zNext = highlandPassZ(xNext);
      const yNext = getOpenWorldTerrainHeight(xNext, zNext) + OPEN_WORLD_ROAD_LIFT;
      const mx = (x + xNext) * 0.5;
      const mz = (z + zNext) * 0.5;
      const my = (y + yNext) * 0.5;
      const segLen = Math.hypot(xNext - x, zNext - z) + 0.35;
      const yaw = Math.atan2(xNext - x, zNext - z);

      const deckSlab = new THREE.Mesh(new THREE.BoxGeometry(halfDeck * 2 + 1.4, 1.35, segLen), concreteMat);
      deckSlab.position.set(mx, my - 0.72, mz);
      deckSlab.rotation.y = yaw;
      parent.add(deckSlab);

      for (const side of [-1, 1]) {
        const px = mx + rx * side * (halfDeck + 0.3);
        const pz = mz + rz * side * (halfDeck + 0.3);
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.05, segLen), glassRailMat);
        rail.position.set(px, my + 0.52, pz);
        rail.rotation.y = yaw;
        parent.add(rail);

        const glow = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, segLen), accentGlowMat);
        glow.position.set(px, my + 1.08, pz);
        glow.rotation.y = yaw;
        parent.add(glow);
      }
    }

    // Vertical stainless-steel hanger cables from arch down to deck
    if (i >= 2 && i <= steps - 2 && i % 2 === 0) {
      const hCable = Math.max(0.5, archLift);
      const cGeo = new THREE.CylinderGeometry(0.08, 0.08, hCable, 6);
      for (const side of [-1, 1]) {
        const cable = new THREE.Mesh(cGeo, cableMat);
        cable.position.set(x + rx * side * halfDeck, y + hCable * 0.5, z + rz * side * halfDeck);
        parent.add(cable);
      }
    }

    // Concrete piers grounded deeply into the riverbed at quarter-spans
    if (i === 4 || i === 11 || i === 18) {
      const pierH = y - 8.0;
      const pierGeo = new THREE.CylinderGeometry(0.95, 1.35, pierH, 10);
      for (const side of [-1, 1]) {
        const pier = new THREE.Mesh(pierGeo, pierMat);
        pier.position.set(x + rx * side * (halfDeck - 1.6), 8.0 + pierH * 0.5, z + rz * side * (halfDeck - 1.6));
        parent.add(pier);
      }
    }
  }

  // Sweeping twin parabolic bridge arches + overhead cross-bracing
  const leftCurve = new THREE.CatmullRomCurve3(leftArchPts);
  const rightCurve = new THREE.CatmullRomCurve3(rightArchPts);
  const leftArch = new THREE.Mesh(new THREE.TubeGeometry(leftCurve, 32, 0.58, 8, false), concreteMat);
  const rightArch = new THREE.Mesh(new THREE.TubeGeometry(rightCurve, 32, 0.58, 8, false), concreteMat);
  parent.add(leftArch, rightArch);

  for (const t of [0.28, 0.5, 0.72]) {
    const pL = leftCurve.getPoint(t);
    const pR = rightCurve.getPoint(t);
    const mid = pL.clone().add(pR).multiplyScalar(0.5);
    const span = pL.distanceTo(pR);
    const brace = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, span, 8), concreteMat);
    brace.position.copy(mid);
    brace.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      pR.clone().sub(pL).normalize()
    );
    parent.add(brace);
  }
}

/**
 * Builds the GTA 6-style Lakeside Wooden Boardwalk Pier, Moored Luxury Speedboat,
 * Floating Emerald Lily Pads with Lotus Blossoms, and Smooth Riverbank Stones!
 */
function buildLagoonWaterfrontDetails(
  parent: THREE.Group,
  registerGlowMat: (nightHex: number, dayHex?: number, sunsetHex?: number) => THREE.MeshBasicMaterial
): THREE.Object3D {
  const timberMat = new THREE.MeshStandardMaterial({
    color: 0x8b6240,
    roughness: 0.88,
    metalness: 0.04,
  });
  const pilingMat = new THREE.MeshStandardMaterial({
    color: 0x543c29,
    roughness: 0.94,
  });
  const lanternMat = registerGlowMat(0xffd58a, 0xe2e8f0, 0xffc66d);

  // 1. Lakeside Timber Boardwalk Pier jutting East into the crystal turquoise Lagoon (z = 162, x = 114..144)
  const pierGroup = new THREE.Group();
  const deckY = LAGOON_WATER_Y + 0.95;
  const deckMesh = new THREE.Mesh(new THREE.BoxGeometry(28, 0.28, 4.4), timberMat);
  deckMesh.position.set(128, deckY, 162);
  pierGroup.add(deckMesh);

  // T-Head floating dock platform at the end of the pier
  const headMesh = new THREE.Mesh(new THREE.BoxGeometry(6.5, 0.34, 11.2), timberMat);
  headMesh.position.set(143.5, deckY - 0.06, 162);
  pierGroup.add(headMesh);

  // Timber pilings anchored into sandy lagoon bed + warm dock bollard lights
  const pilingGeo = new THREE.CylinderGeometry(0.19, 0.22, 5.8, 8);
  const bollardLampGeo = new THREE.CylinderGeometry(0.14, 0.14, 0.26, 8);
  for (let px = 116; px <= 144; px += 4.6) {
    for (const side of [-1, 1]) {
      const pz = 162 + side * (px > 140 ? 4.8 : 1.9);
      const piling = new THREE.Mesh(pilingGeo, pilingMat);
      piling.position.set(px, deckY - 1.75, pz);
      pierGroup.add(piling);

      if (px > 118) {
        const lamp = new THREE.Mesh(bollardLampGeo, lanternMat);
        lamp.position.set(px, deckY + 1.25, pz);
        pierGroup.add(lamp);
      }
    }
  }
  parent.add(pierGroup);

  // 2. Moored Luxury White & Turquoise Vice-City Sport Speedboat gently bobbing beside the Lagoon Pier!
  const yacht = new THREE.Group();
  yacht.position.set(150.5, LAGOON_WATER_Y + 0.12, 167.5);
  yacht.rotation.y = -0.35;

  const hullMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.22, metalness: 0.18 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: 0x06b6d4, roughness: 0.25, metalness: 0.35 });
  const deckWoodMat = new THREE.MeshStandardMaterial({ color: 0xb68655, roughness: 0.72 });
  const windshieldMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.12,
    metalness: 0.75,
  });

  const hullMain = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.15, 8.8), hullMat);
  hullMain.position.y = 0.28;
  const bowCone = new THREE.Mesh(new THREE.ConeGeometry(1.62, 3.4, 4), hullMat);
  bowCone.rotation.x = Math.PI * 0.5;
  bowCone.rotation.y = Math.PI * 0.25;
  bowCone.scale.set(1.0, 0.58, 1.0);
  bowCone.position.set(0, 0.36, 6.0);
  const hullStripe = new THREE.Mesh(new THREE.BoxGeometry(3.26, 0.24, 8.6), stripeMat);
  hullStripe.position.y = 0.52;
  const teakDeck = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.12, 7.2), deckWoodMat);
  teakDeck.position.set(0, 0.88, -0.3);
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.82, 3.2), hullMat);
  cabin.position.set(0, 1.26, 0.95);
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(2.25, 0.58, 1.2), windshieldMat);
  windshield.position.set(0, 1.56, 2.1);
  windshield.rotation.x = -0.45;
  const navLight = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 8), lanternMat);
  navLight.position.set(0, 1.98, 0.6);

  yacht.add(hullMain, bowCone, hullStripe, teakDeck, cabin, windshield, navLight);
  parent.add(yacht);

  // 3. Floating Emerald Lily Pads + Soft Pink/White Lotus Blossoms in the calm sunlit Lagoon Coves!
  const lilySpots: Array<{ x: number; z: number; s: number; hasFlower: boolean }> = [];
  const rand = seededRand(55129);
  for (let i = 0; i < 64; i++) {
    const ang = rand() * Math.PI * 2;
    const rad = 32 + rand() * 24;
    const lx = LAGOON_CENTER_X + Math.cos(ang) * rad;
    const lz = LAGOON_CENTER_Z + Math.sin(ang) * rad * 0.82;
    const info = getLagoonWaterInfo(lx, lz);
    if (info.inWater && info.depth > 0.28 && info.depth < 2.2) {
      lilySpots.push({ x: lx, z: lz, s: 0.45 + rand() * 0.55, hasFlower: rand() < 0.34 });
    }
  }

  const dummy = new THREE.Object3D();
  if (lilySpots.length > 0) {
    const padGeo = new THREE.CircleGeometry(0.85, 12, 0.15, Math.PI * 1.85);
    padGeo.rotateX(-Math.PI / 2);
    const padMat = new THREE.MeshStandardMaterial({
      color: 0x2b7a3d,
      roughness: 0.65,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    const pads = new THREE.InstancedMesh(padGeo, padMat, lilySpots.length);

    const flowerSpots = lilySpots.filter((l) => l.hasFlower);
    const flowerGeo = new THREE.DodecahedronGeometry(0.24, 0);
    const flowerMat = new THREE.MeshStandardMaterial({
      color: 0xf9a8d4,
      roughness: 0.55,
      emissive: new THREE.Color(0x831843),
      emissiveIntensity: 0.15,
    });
    const flowers = new THREE.InstancedMesh(flowerGeo, flowerMat, Math.max(1, flowerSpots.length));

    let fIdx = 0;
    for (let i = 0; i < lilySpots.length; i++) {
      const l = lilySpots[i];
      dummy.position.set(l.x, LAGOON_WATER_Y + 0.04, l.z);
      dummy.rotation.set(0, i * 1.37, 0);
      dummy.scale.setScalar(l.s);
      dummy.updateMatrix();
      pads.setMatrixAt(i, dummy.matrix);
      if (l.hasFlower) {
        dummy.position.set(l.x, LAGOON_WATER_Y + 0.14, l.z);
        dummy.scale.set(l.s, l.s * 0.72, l.s);
        dummy.updateMatrix();
        flowers.setMatrixAt(fIdx++, dummy.matrix);
      }
    }
    pads.instanceMatrix.needsUpdate = true;
    pads.computeBoundingSphere();
    parent.add(pads);
    if (fIdx > 0) {
      flowers.count = fIdx;
      flowers.instanceMatrix.needsUpdate = true;
      flowers.computeBoundingSphere();
      parent.add(flowers);
    }
  }

  return yacht;
}

export function buildOpenWorldIsland(
  parent: THREE.Group,
  textures: ProceduralTextureSet,
  isSoftwareGl: boolean,
  registerGlowMat: (nightHex: number, dayHex?: number, sunsetHex?: number) => THREE.MeshBasicMaterial,
  registerFacadeMat: (mat: THREE.MeshStandardMaterial) => THREE.MeshStandardMaterial,
  registerRoadMat: (mat: THREE.MeshStandardMaterial) => THREE.MeshStandardMaterial,
  atmosUniforms?: ForzaAtmosphereUniforms,
  roadMirrorUniforms?: StradaRoadMirrorUniforms,
  roadMeshesOut?: THREE.Object3D[]
): OpenWorldVisualHandles {
  const sunDirUniform = atmosUniforms
    ? atmosUniforms.uAtmosSunDir
    : { value: new THREE.Vector3(-0.36, 0.28, 0.89).normalize() };
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  // 1. High-Resolution Carved Multi-Biome 3D Island Terrain Mesh (1 single draw call!)
  // Uses getOpenWorldVisualTerrainY so terrain is cleanly depressed -0.42m beneath paved roads -> ZERO road overlap!
  const gridSegs = isSoftwareGl ? 144 : 176;
  const terrainSize = OPEN_WORLD_MESH_HALF_SIZE * 2;
  const terrainGeo = new THREE.PlaneGeometry(terrainSize, terrainSize, gridSegs, gridSegs);
  terrainGeo.rotateX(-Math.PI / 2);

  const posAttr = terrainGeo.attributes.position;
  const uvAttr = terrainGeo.attributes.uv;
  const vertColors = new Float32Array(posAttr.count * 3);

  // Photorealistic desaturated Forza Horizon 6 mountain/forest earth palette (zero cartoon neon green!)
  const cCityConcrete = new THREE.Color(0x52565c);
  const cCityPark = new THREE.Color(0x3a4829);
  const cJungleMoss = new THREE.Color(0x213018);
  const cJungleLush = new THREE.Color(0x324220);
  const cJungleSoil = new THREE.Color(0x2a241a);
  const cJungleBasalt = new THREE.Color(0x343735);
  const cHighlandGrass = new THREE.Color(0x4c522d);
  const cHighlandOchre = new THREE.Color(0x5e442c);
  const cHighlandRock = new THREE.Color(0x4a4d4a);
  // Warm sunlit golden beach sand (#dfc192) & warm wet tidal sand
  const cBeachSand = new THREE.Color(0xdfc192);
  const cWetSand = new THREE.Color(0x947652);
  const cLagoonSand = new THREE.Color(0xdcc698);
  const cRiverBedDeep = new THREE.Color(0x3d645e);
  const cRoadBed = new THREE.Color(0x35373a);
  const tmpCol = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const vx = posAttr.getX(i);
    const vz = posAttr.getZ(i);
    const visY = getOpenWorldVisualTerrainY(vx, vz);
    const s = sampleOpenWorld(vx, vz);
    const water = getLagoonWaterInfo(vx, vz);
    posAttr.setY(i, visY);
    uvAttr.setXY(i, vx * 0.11, vz * 0.11);

    const slope = clamp(1 - s.normal.y, 0, 1);
    const macroNoise = 0.5 + 0.5 * Math.sin(vx * 0.036 + Math.cos(vz * 0.025)) * Math.cos(vz * 0.033);
    const fineNoise = 0.5 + 0.5 * Math.sin(vx * 0.145 + vz * 0.09) * Math.cos(vz * 0.135 - vx * 0.07);
    const noise = macroNoise * 0.62 + fineNoise * 0.38;

    if (water.depth > 0.0) {
      tmpCol.copy(cLagoonSand).lerp(cRiverBedDeep, clamp(water.depth / 3.8, 0, 0.85));
    } else if (s.biome === 'lagoon' && visY < water.waterY + 1.45) {
      const aboveWater = Math.max(0, visY - water.waterY);
      const wetT = clamp(aboveWater / 1.45, 0, 1);
      // Darkened wet glistening bank within 0.6m of the water edge transitioning smoothly to dry sand & lush turf
      const wetBankDarken = aboveWater < 0.62 ? 0.56 + 0.44 * (aboveWater / 0.62) : 1.0;
      tmpCol
        .copy(cWetSand)
        .multiplyScalar(wetBankDarken)
        .lerp(cLagoonSand, wetT * 0.62)
        .lerp(cJungleLush, Math.max(0, wetT - 0.5) * 1.35);
    } else if (visY < 2.2) {
      const wetShoreDarken = visY < 0.65 ? 0.58 + 0.42 * (Math.max(0, visY) / 0.65) : 1.0;
      tmpCol.copy(cWetSand).multiplyScalar(wetShoreDarken).lerp(cBeachSand, clamp(visY / 2.2, 0, 1));
    } else if (visY < 8.0 && (s.biome === 'coast' || Math.hypot(vx, vz) > 430)) {
      tmpCol.copy(cBeachSand).lerp(cHighlandGrass, clamp((visY - 4.2) / 4.2, 0, 0.58));
    } else if (s.biome === 'city') {
      tmpCol.copy(cCityConcrete).lerp(cCityPark, noise * 0.32);
    } else if (s.biome === 'jungle' || s.biome === 'lagoon') {
      tmpCol.copy(cJungleMoss).lerp(cJungleLush, noise * 0.85);
      // Damp dark topsoil patches & warm golden dry-meadow clumps
      if (macroNoise < 0.35) {
        tmpCol.lerp(cJungleSoil, (0.35 - macroNoise) * 1.4);
      }
      if (fineNoise > 0.58) {
        tmpCol.lerp(cHighlandGrass, (fineNoise - 0.58) * 0.85);
      }
      if (slope > 0.22) {
        tmpCol.lerp(cJungleBasalt, clamp((slope - 0.22) * 3.8, 0, 0.85));
      }
    } else if (s.biome === 'highlands') {
      tmpCol.copy(cHighlandGrass).lerp(cHighlandOchre, clamp((visY - 22) / 24, 0, 0.72));
      tmpCol.lerp(cJungleMoss, (1 - macroNoise) * 0.42);
      if (slope > 0.20) {
        tmpCol.lerp(cHighlandRock, clamp((slope - 0.20) * 3.6, 0, 0.85));
      }
    } else {
      tmpCol.copy(cBeachSand).lerp(cCityPark, clamp((visY - 6.0) / 11.0, 0, 0.72));
    }

    // Crushed gravel & dark earth verge hugging every highway shoulder (matches Forza Horizon 6 road verges!)
    const roadProx = getOpenWorldRoadProximity(vx, vz);
    const vergeBand =
      1.0 - smoothstep(roadProx.halfWidth + 0.5, roadProx.halfWidth + 7.5, roadProx.dist);
    if (vergeBand > 0.01 && !water.isBridgeDeck && water.depth <= 0) {
      tmpCol.lerp(cJungleSoil, vergeBand * 0.62);
    }
    if (s.roadMask > 0.12 && !water.isBridgeDeck) {
      tmpCol.lerp(cRoadBed, s.roadMask * 0.85);
    }

    vertColors[i * 3] = tmpCol.r;
    vertColors[i * 3 + 1] = tmpCol.g;
    vertColors[i * 3 + 2] = tmpCol.b;
  }
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(vertColors, 3));
  terrainGeo.computeVertexNormals();

  const terrainMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    map: textures.groundDetailMap,
    bumpMap: textures.cliffBump,
    bumpScale: 0.16,
    roughness: 0.94,
    metalness: 0.02,
  });

  // Shared GPU uniforms & hardware-sampled seamless noise LUT (replaces ~18 per-pixel GLSL hashes!)
  const originOffsetUniform = { value: new THREE.Vector3(0, 0, 0) };
  const windTimeUniform = { value: 0 };
  const sharedNoiseTex = createSeamlessNoiseTexture();
  const sharedBarkTex = createTreeBarkTexture();

  // Forza Horizon GPU Multi-Scale World-Space PBR Terrain Splatting Shader
  // Includes Golden Coast wind-rippled sand + quartz sparkle, Highland steep cliff strata normals, and Lagoon wet-sand shoreline
  terrainMat.onBeforeCompile = (shader) => {
    shader.uniforms.uOriginOffset = originOffsetUniform;
    shader.uniforms.uNoiseTex = { value: sharedNoiseTex };
    shader.uniforms.uSunDir = sunDirUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uOriginOffset;
        varying vec3 vTerrainWorldPos;
        varying vec3 vTerrainWorldNormal;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz + uOriginOffset;
        vTerrainWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uNoiseTex;
        uniform vec3 uSunDir;
        varying vec3 vTerrainWorldPos;
        varying vec3 vTerrainWorldNormal;
        float fhHeightBlend(float mask, float heightA, float heightB, float sharpness) {
          float wA = (1.0 - mask) + heightA * 0.45;
          float wB = mask + heightB * 0.45;
          float ma = max(wA, wB) - sharpness;
          float bA = max(wA - ma, 0.0);
          float bB = max(wB - ma, 0.0);
          return bB / max(bA + bB, 0.0001);
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 wp = vTerrainWorldPos.xz;
        vec2 wpRot = vec2(wp.x * 0.866 - wp.y * 0.5, wp.x * 0.5 + wp.y * 0.866);
        vec4 nMacro = texture2D(uNoiseTex, wp * 0.0058);
        vec4 nDetail = texture2D(uNoiseTex, wpRot * 0.028 + nMacro.rg * 0.14);
        vec4 nFine = texture2D(uNoiseTex, wp * 0.145);
        vec4 nSlope = texture2D(uNoiseTex, vec2(wpRot.x * 0.018, vTerrainWorldPos.y * 0.095));

        float macroF = nMacro.r * 0.65 + nDetail.r * 0.35;
        float midF = nDetail.g;
        float pebbleF = nDetail.b * 0.62 + nMacro.b * 0.38;
        float slopeAmt = clamp(1.0 - vTerrainWorldNormal.y, 0.0, 1.0);

        vec3 darkLoam = vec3(0.088, 0.072, 0.048);
        vec3 alpineMoss = vec3(0.118, 0.198, 0.064);
        float rockStrata = nSlope.a;
        float fineErosion = nSlope.b;
        float strataBands = 0.5 + 0.5 * sin(vTerrainWorldPos.y * 2.1 + nMacro.r * 5.2 + nDetail.g * 2.0);
        vec3 cliffStone = mix(vec3(0.135, 0.140, 0.138), vec3(0.275, 0.252, 0.218), strataBands * 0.65 + rockStrata * 0.35)
                        * (0.76 + 0.42 * fineErosion);

        // Forza Horizon Jungle warm golden-ochre / terracotta stratified earthen embankments
        float jungleZone = smoothstep(138.0, 178.0, wp.y) * (1.0 - smoothstep(75.0, 148.0, wp.x));
        vec3 jungleOchre = mix(vec3(0.24, 0.145, 0.068), vec3(0.45, 0.30, 0.148), rockStrata * 0.65 + fineErosion * 0.35);
        vec3 jungleMoss = vec3(0.088, 0.18, 0.048);

        // Golden Coast warm sunlit beach sand (#dfc192 sunlit / #b5936b shadow) with dual-scale wind ripples
        float coastZone = max(
          1.0 - smoothstep(-145.0, -75.0, wp.y),
          smoothstep(415.0, 465.0, length(wp))
        );
        float sandMask = coastZone * (1.0 - smoothstep(6.2, 12.2, vTerrainWorldPos.y)) * smoothstep(-0.5, 1.8, vTerrainWorldPos.y);

        float loamMask = smoothstep(0.52, 0.84, midF) * (1.0 - smoothstep(14.5, 16.5, vTerrainWorldPos.y) * 0.35) * (1.0 - sandMask);
        float meadowMask = smoothstep(0.38, 0.76, macroF) * smoothstep(10.0, 18.0, vTerrainWorldPos.y) * (1.0 - sandMask);
        float cliffMask = smoothstep(0.16, 0.40, slopeAmt) * (1.0 - sandMask * 0.65);

        float loamBlend = fhHeightBlend(loamMask * 0.56, pebbleF, 1.0 - midF, 0.18);
        float meadowBlend = fhHeightBlend(meadowMask * 0.56, pebbleF * 0.8, macroF, 0.20);
        float cliffBlend = fhHeightBlend(cliffMask * 0.88, pebbleF * 0.7, rockStrata, 0.13);

        vec3 slopeMatCol = mix(cliffStone, jungleOchre, jungleZone);
        vec3 mossCol = mix(alpineMoss, jungleMoss, jungleZone);

        diffuseColor.rgb = mix(diffuseColor.rgb, darkLoam, loamBlend * 0.46);
        diffuseColor.rgb = mix(diffuseColor.rgb, mossCol, meadowBlend * 0.56);
        diffuseColor.rgb = mix(diffuseColor.rgb, slopeMatCol, cliffBlend * (0.78 + jungleZone * 0.14));
        diffuseColor.rgb *= (0.84 + 0.32 * pebbleF);

        if (sandMask > 0.01) {
          float rippleBroad = 0.5 + 0.5 * sin(wp.x * 0.78 + wp.y * 0.42 + nMacro.r * 5.0);
          float rippleFine = 0.5 + 0.5 * sin(wpRot.x * 3.4 + wpRot.y * 1.1 + nDetail.g * 3.2);
          float sunFacing = clamp(dot(normalize(vTerrainWorldNormal), normalize(uSunDir)) * 0.5 + 0.5, 0.0, 1.0);
          // Physically converted sRGB -> linear for #dfc192 (sunlit golden sand) & #b5936b (warm sand shadow)
          vec3 sandSunlit = vec3(0.735, 0.532, 0.285);
          vec3 sandShadow = vec3(0.460, 0.292, 0.148);
          float sandLitMix = clamp(sunFacing * 0.62 + rippleBroad * 0.24 + rippleFine * 0.14, 0.0, 1.0);
          vec3 goldenSand = mix(sandShadow, sandSunlit, sandLitMix) * (0.93 + 0.14 * nFine.r);
          // Warm wet coastal tide band near y = 0..1.7m
          float oceanWet = 1.0 - smoothstep(0.15, 1.85, vTerrainWorldPos.y);
          goldenSand = mix(goldenSand, vec3(0.30, 0.21, 0.12), oceanWet * 0.48);
          diffuseColor.rgb = mix(diffuseColor.rgb, goldenSand, sandMask * 0.88);
        }

        if (jungleZone > 0.01) {
          vec2 canopyUv = vec2(wp.x * 0.0095 + wp.y * 0.0052, wp.y * 0.0082 - wp.x * 0.0036);
          vec4 nCan = texture2D(uNoiseTex, canopyUv);
          float sunShaft = smoothstep(0.34, 0.72, nCan.r * 0.62 + nCan.g * 0.38);
          diffuseColor.rgb *= mix(1.0, mix(0.52, 1.10, sunShaft), jungleZone * 0.82);
        }

        // Damp darkened wet-sand band transitioning cleanly along Emerald Lagoon shoreline
        float lagMask = smoothstep(104.0, 126.0, wp.x) * (1.0 - smoothstep(232.0, 250.0, wp.x))
                      * smoothstep(88.0, 112.0, wp.y) * (1.0 - smoothstep(218.0, 238.0, wp.y));
        float wetElev = vTerrainWorldPos.y - ${LAGOON_WATER_Y.toFixed(2)};
        float wetShore = lagMask * (1.0 - smoothstep(0.06, 0.82, wetElev)) * smoothstep(-0.65, -0.05, wetElev);
        vec3 wetSandCol = vec3(0.24, 0.20, 0.14) * (0.85 + 0.28 * pebbleF);
        diffuseColor.rgb = mix(diffuseColor.rgb, wetSandCol, wetShore * 0.68);`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          // Multi-scale procedural wind-rippled sand & Highland rock cliff normal relief!
          vec2 nWp = vTerrainWorldPos.xz;
          float nSlopeAmt = clamp(1.0 - vTerrainWorldNormal.y, 0.0, 1.0);
          float nCoast = max(1.0 - smoothstep(-145.0, -75.0, nWp.y), smoothstep(415.0, 465.0, length(nWp)));
          float nSand = nCoast * (1.0 - smoothstep(6.2, 12.2, vTerrainWorldPos.y)) * smoothstep(-0.5, 1.8, vTerrainWorldPos.y);
          float nCliff = smoothstep(0.16, 0.42, nSlopeAmt) * (1.0 - nSand * 0.65);

          vec3 perturb = vec3(0.0);
          if (nSand > 0.02) {
            vec4 nS = texture2D(uNoiseTex, nWp * 0.032);
            float rip1 = cos(nWp.x * 0.78 + nWp.y * 0.42 + nS.r * 5.0) * 0.14;
            float rip2 = cos(nWp.x * 3.2 - nWp.y * 1.4 + nS.g * 3.5) * 0.11;
            perturb += vec3(rip1 + rip2, (rip1 - rip2) * 0.55, 0.0) * nSand;
          }
          if (nCliff > 0.02) {
            vec4 nR = texture2D(uNoiseTex, vec2(nWp.x * 0.055 + nWp.y * 0.045, vTerrainWorldPos.y * 0.24));
            float ledge = cos(vTerrainWorldPos.y * 2.1 + nR.r * 5.0) * 0.28;
            perturb += vec3((nR.r - 0.5) * 0.42, ledge + (nR.g - 0.5) * 0.36, 0.0) * nCliff;
          }
          normal = normalize(normal + perturb);
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        vec2 rWp = vTerrainWorldPos.xz;
        float lagMaskR = smoothstep(104.0, 126.0, rWp.x) * (1.0 - smoothstep(232.0, 250.0, rWp.x))
                       * smoothstep(88.0, 112.0, rWp.y) * (1.0 - smoothstep(218.0, 238.0, rWp.y));
        float wetElevR = vTerrainWorldPos.y - ${LAGOON_WATER_Y.toFixed(2)};
        float wetShoreR = lagMaskR * (1.0 - smoothstep(0.02, 0.62, wetElevR)) * smoothstep(-0.5, -0.05, wetElevR);

        float coastR = max(1.0 - smoothstep(-145.0, -75.0, rWp.y), smoothstep(415.0, 465.0, length(rWp)));
        float sandR = coastR * (1.0 - smoothstep(6.2, 12.2, vTerrainWorldPos.y)) * smoothstep(-0.5, 1.8, vTerrainWorldPos.y);
        float oceanWetR = coastR * (1.0 - smoothstep(0.15, 1.75, vTerrainWorldPos.y));
        float quartzGlint = smoothstep(0.74, 0.94, texture2D(uNoiseTex, rWp * 0.46).b) * sandR;

        float baseRough = clamp(roughnessFactor, 0.88, 0.98);
        baseRough = mix(baseRough, 0.54, quartzGlint * 0.62);
        baseRough = mix(baseRough, 0.32, oceanWetR * 0.78);
        roughnessFactor = mix(baseRough, 0.26, wetShoreR * 0.85);`
      );
  };

  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.receiveShadow = !isSoftwareGl;
  parent.add(terrainMesh);

  // 1b. GTA 6-Quality GLSL Crystal Emerald Lagoon Pond & Winding River (normal-mapped Fresnel water surface)
  const waterUniforms = buildCrystalLagoonAndRiver(parent, isSoftwareGl, textures.waterNormalMap);
  let activeFloatingYacht: THREE.Object3D | null = null;
  let activeLighthouseBeacon: THREE.Object3D | null = null;
  const streamer = new SpatialChunkStreamer<THREE.Group>();
  let chunkLoadedHook: ((chunk: THREE.Group) => void) | undefined;
  let chunkDisposedHook: ((chunk: THREE.Group) => void) | undefined;
  const sharedPetalUniforms: OpenWorldPetalUniforms = {
    uTime: { value: 0 },
    uNightMix: { value: 0 },
    uSunDir: { value: sunDirUniform.value.clone() },
    uCarPos: { value: new THREE.Vector3(115, 16, 155) },
    uCarSpeed: { value: 0 },
  };

  // 1c. 5 Horizon-Style Danger-Sign Stunt Ramps (100% matched to openWorldMap.ts launch profile & colliders!)
  // Dressed up visually with steel side guard-trusses, festival orange/yellow hazard skirts,
  // animated emissive LED chevron strips up the launch deck, and tall festival flag banners + warm flare lights!
  {
    const rampDeckCanvas = document.createElement('canvas');
    rampDeckCanvas.width = 256;
    rampDeckCanvas.height = 512;
    const rCtx = rampDeckCanvas.getContext('2d');
    if (rCtx) {
      rCtx.fillStyle = '#333840';
      rCtx.fillRect(0, 0, 256, 512);
      const rRand = seededRand(88103);
      for (let i = 0; i < 2400; i++) {
        const s = 38 + Math.floor(rRand() * 34);
        rCtx.fillStyle = `rgba(${s},${s + 1},${s + 3},0.34)`;
        rCtx.fillRect(rRand() * 256, rRand() * 512, 2 + rRand() * 4, 2 + rRand() * 5);
      }
      // Steel expansion plate seams across deck
      rCtx.fillStyle = 'rgba(20, 23, 28, 0.65)';
      for (let sy = 64; sy < 512; sy += 88) {
        rCtx.fillRect(0, sy, 256, 4);
      }
      // Realistic dark rubber tire launch tracks
      rCtx.fillStyle = 'rgba(16, 18, 22, 0.42)';
      rCtx.fillRect(58, 0, 34, 512);
      rCtx.fillRect(164, 0, 34, 512);

      // High-contrast Horizon orange/amber outer edge guide bands
      rCtx.fillStyle = '#f59e0b';
      rCtx.fillRect(8, 0, 10, 512);
      rCtx.fillRect(238, 0, 10, 512);
      rCtx.fillStyle = '#181c22';
      for (let y = 0; y < 512; y += 32) {
        rCtx.fillRect(8, y, 10, 14);
        rCtx.fillRect(238, y, 10, 14);
      }

      // Crisp painted motorsport chevrons along launch deck
      for (let cy = 62; cy <= 440; cy += 74) {
        rCtx.strokeStyle = cy < 180 ? 'rgba(255, 138, 28, 0.85)' : 'rgba(248, 224, 152, 0.72)';
        rCtx.lineWidth = 10;
        rCtx.beginPath();
        rCtx.moveTo(62, cy + 28);
        rCtx.lineTo(128, cy - 12);
        rCtx.lineTo(194, cy + 28);
        rCtx.stroke();
      }
    }
    const rampDeckTex = new THREE.CanvasTexture(rampDeckCanvas);
    rampDeckTex.colorSpace = THREE.SRGBColorSpace;
    rampDeckTex.anisotropy = 4;

    // High-contrast festival orange/yellow diagonal hazard side skirt texture
    const hazardCanvas = document.createElement('canvas');
    hazardCanvas.width = 512;
    hazardCanvas.height = 128;
    const hCtx = hazardCanvas.getContext('2d');
    if (hCtx) {
      hCtx.fillStyle = '#232830';
      hCtx.fillRect(0, 0, 512, 128);
      // Top steel structural flange
      hCtx.fillStyle = '#47505c';
      hCtx.fillRect(0, 0, 512, 18);
      // High-contrast diagonal festival orange & solar yellow hazard band
      hCtx.save();
      hCtx.beginPath();
      hCtx.rect(0, 18, 512, 54);
      hCtx.clip();
      hCtx.fillStyle = '#f59e0b';
      hCtx.fillRect(0, 18, 512, 54);
      for (let sx = -128; sx < 640; sx += 52) {
        hCtx.fillStyle = '#1d222a';
        hCtx.beginPath();
        hCtx.moveTo(sx, 72);
        hCtx.lineTo(sx + 22, 72);
        hCtx.lineTo(sx + 48, 18);
        hCtx.lineTo(sx + 26, 18);
        hCtx.closePath();
        hCtx.fill();
      }
      hCtx.restore();
      // Accent festival vermilion trim stripe
      hCtx.fillStyle = '#f9531e';
      hCtx.fillRect(0, 72, 512, 10);
      // Lower corrugated dark steel skirt with rivets
      hCtx.fillStyle = '#2b313b';
      hCtx.fillRect(0, 82, 512, 46);
      hCtx.fillStyle = 'rgba(255,255,255,0.12)';
      for (let rx = 16; rx < 512; rx += 32) {
        hCtx.fillRect(rx, 82, 3, 46);
      }
    }
    const rampHazardTex = new THREE.CanvasTexture(hazardCanvas);
    rampHazardTex.wrapS = THREE.RepeatWrapping;
    rampHazardTex.wrapT = THREE.ClampToEdgeWrapping;
    rampHazardTex.colorSpace = THREE.SRGBColorSpace;
    rampHazardTex.anisotropy = 4;

    // Festival flag banner texture (bold Horizon diagonal chevron & coral/gold styling)
    const flagCanvas = document.createElement('canvas');
    flagCanvas.width = 128;
    flagCanvas.height = 256;
    const fCtx = flagCanvas.getContext('2d');
    if (fCtx) {
      const grad = fCtx.createLinearGradient(0, 0, 0, 256);
      grad.addColorStop(0, '#ff4d1c');
      grad.addColorStop(0.55, '#f97316');
      grad.addColorStop(1, '#facc15');
      fCtx.fillStyle = grad;
      fCtx.fillRect(0, 0, 128, 256);
      // Crisp white chevron graphic
      fCtx.strokeStyle = '#ffffff';
      fCtx.lineWidth = 14;
      for (let cy = 62; cy <= 198; cy += 64) {
        fCtx.beginPath();
        fCtx.moveTo(22, cy + 22);
        fCtx.lineTo(64, cy - 16);
        fCtx.lineTo(106, cy + 22);
        fCtx.stroke();
      }
      fCtx.fillStyle = '#181c22';
      fCtx.fillRect(0, 0, 128, 16);
      fCtx.fillRect(0, 240, 128, 16);
    }
    const flagTex = new THREE.CanvasTexture(flagCanvas);
    flagTex.colorSpace = THREE.SRGBColorSpace;

    const rampDeckMat = new THREE.MeshStandardMaterial({
      map: rampDeckTex,
      bumpMap: textures.asphaltBump,
      bumpScale: 0.025,
      roughness: 0.84,
      metalness: 0.18,
      side: THREE.DoubleSide,
    });
    const rampSideMat = new THREE.MeshStandardMaterial({
      map: rampHazardTex,
      roughness: 0.62,
      metalness: 0.34,
      side: THREE.DoubleSide,
    });
    const pylonMat = new THREE.MeshStandardMaterial({
      color: 0x262c36,
      roughness: 0.44,
      metalness: 0.74,
    });
    const rampRailMat = new THREE.MeshStandardMaterial({
      color: 0xb0b8c4,
      roughness: 0.38,
      metalness: 0.76,
    });
    const flagBannerMat = new THREE.MeshStandardMaterial({
      map: flagTex,
      roughness: 0.68,
      metalness: 0.06,
      side: THREE.DoubleSide,
    });
    flagBannerMat.onBeforeCompile = (shader) => {
      shader.uniforms.uWindTime = windTimeUniform;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nuniform float uWindTime;`)
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float fWave = sin(uWindTime * 4.8 + position.y * 2.4 + position.z * 3.1) * 0.09 * smoothstep(-0.55, 0.55, position.z);
          transformed.x += fWave;`
        );
    };

    // Animated Emissive LED Chevron Strip Shader running up the launch deck (pulses smoothly toward the lip!)
    const rampLedMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: windTimeUniform,
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          // vUv.y goes 1.0 (approach) -> 0.0 (launch lip); animate chevrons racing upward toward launch!
          float centeredX = abs(vUv.x - 0.5) * 2.0; // 0 at center, 1 at edge
          // Side LED runner rails + central animated chevron arrows
          float sideRail = smoothstep(0.84, 0.90, centeredX) * (1.0 - smoothstep(0.95, 0.99, centeredX));
          float railChase = 0.55 + 0.45 * sin((1.0 - vUv.y) * 24.0 - uTime * 9.5);

          float chevPhase = fract((1.0 - vUv.y) * 6.0 - centeredX * 1.15 - uTime * 1.85);
          float chevBar = smoothstep(0.10, 0.24, chevPhase) * (1.0 - smoothstep(0.32, 0.46, chevPhase));
          float chevMask = smoothstep(0.68, 0.42, centeredX) * smoothstep(0.02, 0.14, centeredX);
          float chevPulse = 0.65 + 0.35 * sin((1.0 - vUv.y) * 12.0 - uTime * 6.5);

          float intensity = chevBar * chevMask * chevPulse * 2.2 + sideRail * railChase * 1.5;
          if (intensity < 0.04) discard;
          // Deep festival orange -> blazing solar yellow near launch lip!
          vec3 col = mix(vec3(1.0, 0.36, 0.05), vec3(1.0, 0.86, 0.22), clamp(1.0 - vUv.y, 0.0, 1.0));
          gl_FragColor = vec4(col * intensity, clamp(intensity * 0.72, 0.0, 0.92));
        }
      `,
    });

    // Warm glowing HDR flare lamp housings + soft flare halos atop launch posts
    const flareLampMat = new THREE.MeshStandardMaterial({
      color: 0x1a0800,
      emissive: new THREE.Color(0xff6a12),
      emissiveIntensity: 6.5,
      roughness: 0.15,
      metalness: 0.1,
    });
    const flareHaloMat = new THREE.SpriteMaterial({
      map: textures.flareHalo,
      color: 0xff8c2a,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    for (const r of OPEN_WORLD_JUMP_RAMPS) {
      const rampGroup = new THREE.Group();
      const fx = Math.sin(r.yaw);
      const fz = Math.cos(r.yaw);
      const rx = Math.cos(r.yaw);
      const rz = -Math.sin(r.yaw);

      const segs = 14;
      const halfL = r.length * 0.5;
      const halfW = r.width * 0.5;
      const dPos: number[] = [];
      const dUv: number[] = [];
      const dIdx: number[] = [];
      const ledPos: number[] = [];

      const rampWorldPt = (across: number, along: number) => {
        const wx = r.x + rx * across + fx * along;
        const wz = r.z + rz * across + fz * along;
        const roadY = getOpenWorldTerrainHeight(wx, wz) + OPEN_WORLD_ROAD_LIFT;
        return { wx, wz, roadY };
      };

      // Concave top launch deck contoured to EXACT underlying road slope + Math.pow(t, 1.38) * r.height!
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const along = -halfL + t * r.length;
        const lift = Math.pow(t, 1.38) * r.height + 0.04;
        const leftPt = rampWorldPt(-halfW, along);
        const rightPt = rampWorldPt(halfW, along);
        dPos.push(
          leftPt.wx, leftPt.roadY + lift, leftPt.wz,
          rightPt.wx, rightPt.roadY + lift, rightPt.wz
        );
        ledPos.push(
          leftPt.wx, leftPt.roadY + lift + 0.028, leftPt.wz,
          rightPt.wx, rightPt.roadY + lift + 0.028, rightPt.wz
        );
        dUv.push(0, 1 - t, 1, 1 - t);
        if (i < segs) {
          const b = i * 2;
          dIdx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
        }
      }
      const deckGeo = new THREE.BufferGeometry();
      deckGeo.setAttribute('position', new THREE.Float32BufferAttribute(dPos, 3));
      deckGeo.setAttribute('uv', new THREE.Float32BufferAttribute(dUv, 2));
      deckGeo.setIndex(dIdx);
      deckGeo.computeVertexNormals();
      const deckMesh = new THREE.Mesh(deckGeo, rampDeckMat);
      deckMesh.receiveShadow = !isSoftwareGl;
      deckMesh.castShadow = !isSoftwareGl;
      rampGroup.add(deckMesh);

      // Animated emissive LED chevron overlay flush on launch deck
      const ledGeo = new THREE.BufferGeometry();
      ledGeo.setAttribute('position', new THREE.Float32BufferAttribute(ledPos, 3));
      ledGeo.setAttribute('uv', new THREE.Float32BufferAttribute(dUv, 2));
      ledGeo.setIndex(dIdx);
      const ledMesh = new THREE.Mesh(ledGeo, rampLedMat);
      ledMesh.renderOrder = 3;
      rampGroup.add(ledMesh);

      // High-contrast orange/yellow hazard side skirts + 3D steel side guard-trusses!
      const sPos: number[] = [];
      const sUv: number[] = [];
      const sIdx: number[] = [];
      for (const side of [-1, 1]) {
        const across = side * halfW;
        const baseOff = sPos.length / 3;
        for (let i = 0; i <= segs; i++) {
          const t = i / segs;
          const along = -halfL + t * r.length;
          const lift = Math.pow(t, 1.38) * r.height + 0.04;
          const pt = rampWorldPt(across, along);
          sPos.push(pt.wx, pt.roadY - 2.2, pt.wz, pt.wx, pt.roadY + lift, pt.wz);
          sUv.push(t * 3.0, 0, t * 3.0, 1);
          if (i < segs) {
            const k = baseOff + i * 2;
            if (side > 0) sIdx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
            else sIdx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
          }
        }

        // 3D Steel Side Guard-Truss (top handrail chord, lower deck chord, vertical posts & diagonal bracing!)
        const trussAcross = side * (halfW + 0.14);
        const postCount = 6;
        const postTopPts: THREE.Vector3[] = [];
        const postBotPts: THREE.Vector3[] = [];
        for (let p = 0; p <= postCount; p++) {
          const t = 0.12 + (p / postCount) * 0.88;
          const along = -halfL + t * r.length;
          const lift = Math.pow(t, 1.38) * r.height + 0.04;
          const pt = rampWorldPt(trussAcross, along);
          const trussH = 0.65 + t * 0.45;
          const botV = new THREE.Vector3(pt.wx, pt.roadY + lift + 0.05, pt.wz);
          const topV = new THREE.Vector3(pt.wx, pt.roadY + lift + trussH, pt.wz);
          postBotPts.push(botV);
          postTopPts.push(topV);

          const post = new THREE.Mesh(new THREE.BoxGeometry(0.11, trussH, 0.11), pylonMat);
          post.position.set(pt.wx, pt.roadY + lift + trussH * 0.5 + 0.04, pt.wz);
          post.rotation.y = r.yaw;
          post.castShadow = !isSoftwareGl;
          rampGroup.add(post);
        }

        const addStrut = (a: THREE.Vector3, b: THREE.Vector3, thick: number, mat: THREE.Material) => {
          const len = a.distanceTo(b);
          if (len < 0.05) return;
          const beam = new THREE.Mesh(new THREE.BoxGeometry(thick, thick, len), mat);
          beam.position.copy(a).add(b).multiplyScalar(0.5);
          beam.lookAt(b);
          beam.castShadow = !isSoftwareGl;
          rampGroup.add(beam);
        };
        for (let p = 0; p < postCount; p++) {
          addStrut(postTopPts[p], postTopPts[p + 1], 0.12, rampRailMat); // Top truss rail
          addStrut(postBotPts[p], postBotPts[p + 1], 0.10, rampRailMat); // Lower deck rail
          // Alternating X/Warren diagonal truss web brace
          if (p % 2 === 0) addStrut(postBotPts[p], postTopPts[p + 1], 0.07, rampRailMat);
          else addStrut(postTopPts[p], postBotPts[p + 1], 0.07, rampRailMat);
        }
      }
      // Back wall at launch lip along = +halfL
      const backLeft = rampWorldPt(-halfW, halfL);
      const backRight = rampWorldPt(halfW, halfL);
      const backOff = sPos.length / 3;
      sPos.push(
        backLeft.wx, backLeft.roadY - 2.2, backLeft.wz,
        backRight.wx, backRight.roadY - 2.2, backRight.wz,
        backLeft.wx, backLeft.roadY + r.height + 0.04, backLeft.wz,
        backRight.wx, backRight.roadY + r.height + 0.04, backRight.wz
      );
      sUv.push(0, 0, 2, 0, 0, 1, 2, 1);
      sIdx.push(backOff, backOff + 1, backOff + 2, backOff + 1, backOff + 3, backOff + 2);
      const sideGeo = new THREE.BufferGeometry();
      sideGeo.setAttribute('position', new THREE.Float32BufferAttribute(sPos, 3));
      sideGeo.setAttribute('uv', new THREE.Float32BufferAttribute(sUv, 2));
      sideGeo.setIndex(sIdx);
      sideGeo.computeVertexNormals();
      const sideMesh = new THREE.Mesh(sideGeo, rampSideMat);
      sideMesh.castShadow = !isSoftwareGl;
      sideMesh.receiveShadow = !isSoftwareGl;
      rampGroup.add(sideMesh);

      // Tall steel festival launch posts, fluttering Horizon banners & warm glowing flare lights!
      for (const side of [-1, 1]) {
        const pt = rampWorldPt(side * (halfW + 0.72), halfL - 0.25);
        const poleH = r.height + 7.2;
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, poleH, 8), pylonMat);
        pole.position.set(pt.wx, pt.roadY + poleH * 0.5 - 0.5, pt.wz);
        pole.castShadow = !isSoftwareGl;
        rampGroup.add(pole);

        // Tall vibrant festival banner fluttering off the launch pylon
        const bannerPt = rampWorldPt(side * (halfW + 0.72), halfL - 0.85);
        const bannerGeo = new THREE.PlaneGeometry(0.1, 3.6, 1, 6);
        bannerGeo.rotateY(Math.PI * 0.5);
        // Replace thin strip with full 1.15m wide subdivided vertical festival flag
        bannerGeo.dispose();
        const flagGeo = new THREE.PlaneGeometry(1.15, 3.6, 4, 8);
        flagGeo.rotateY(Math.PI * 0.5);
        const banner = new THREE.Mesh(flagGeo, flagBannerMat);
        banner.position.set(bannerPt.wx, pt.roadY + r.height + 4.35, bannerPt.wz);
        banner.rotation.y = r.yaw;
        banner.castShadow = !isSoftwareGl;
        rampGroup.add(banner);

        // Warm glowing Danger-Sign flare light beacon perched atop each launch post!
        const flareY = pt.roadY + poleH - 0.45;
        const flareBulb = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), flareLampMat);
        flareBulb.position.set(pt.wx, flareY, pt.wz);
        rampGroup.add(flareBulb);

        const flareSprite = new THREE.Sprite(flareHaloMat);
        flareSprite.position.set(pt.wx, flareY, pt.wz);
        flareSprite.scale.set(3.2, 3.2, 1);
        rampGroup.add(flareSprite);
      }

      parent.add(rampGroup);
    }
  }

  // 2. Engineered 5-Vertex Paved Asphalt Boulevard Grid, Scenic Passes & Perimeter Ring Highway (Strada Weathered Damp Tarmac)
  const roadAsphaltMat = registerRoadMat(
    new THREE.MeshStandardMaterial({
      color: 0x4b4a50,
      map: textures.asphaltMap,
      normalMap: textures.asphaltNormal,
      normalScale: new THREE.Vector2(0.82, 0.82),
      roughnessMap: textures.asphaltRoughness,
      roughness: 0.90,
      metalness: 0.05,
      envMapIntensity: 1.12,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );
  // Strada-grade World-Space Weathered Damp Tarmac Shader:
  // real-time planar mirror reflections + analytical car contact shadow AO + red taillight streaks + quartz micro-sparkle
  roadAsphaltMat.onBeforeCompile = (shader) => {
    shader.uniforms.uOriginOffset = originOffsetUniform;
    shader.uniforms.uNoiseTex = { value: sharedNoiseTex };
    if (roadMirrorUniforms) {
      shader.uniforms.uMirrorMap = roadMirrorUniforms.uMirrorMap;
      shader.uniforms.uMirrorVP = roadMirrorUniforms.uMirrorVP;
      shader.uniforms.uMirrorStrength = roadMirrorUniforms.uMirrorStrength;
      shader.uniforms.uCarWorldPos = roadMirrorUniforms.uCarWorldPos;
      shader.uniforms.uCarWorldFwd = roadMirrorUniforms.uCarWorldFwd;
      shader.uniforms.uCarBrake = roadMirrorUniforms.uCarBrake;
      shader.uniforms.uCarHeadlights = roadMirrorUniforms.uCarHeadlights;
      shader.uniforms.uDampness = roadMirrorUniforms.uDampness;
      shader.uniforms.uRoadSunDir = roadMirrorUniforms.uRoadSunDir;
      shader.uniforms.uRoadKeyLight = roadMirrorUniforms.uRoadKeyLight;
    }
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aRoadEdge;
        uniform vec3 uOriginOffset;
        varying vec3 vRoadWorldPos;
        varying vec3 vRoadScenePos;
        varying float vRoadEdge;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 roadSceneLocal = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vRoadScenePos = roadSceneLocal;
        vRoadWorldPos = roadSceneLocal + uOriginOffset;
        vRoadEdge = aRoadEdge;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uNoiseTex;
        varying vec3 vRoadWorldPos;
        varying float vRoadEdge;
        ${roadMirrorUniforms ? STRADA_ROAD_MIRROR_COMMON_GLSL : ''}`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 rwp = vRoadWorldPos.xz;
        vec4 rMacro = texture2D(uNoiseTex, rwp * 0.0052);
        vec4 rMid = texture2D(uNoiseTex, rwp * 0.024 + rMacro.rg * 0.18);
        vec4 rGrit = texture2D(uNoiseTex, rwp * 0.18);
        float macroWear = rMacro.r * 0.55 + rMid.g * 0.45;
        float fineGrit = rGrit.b;
        diffuseColor.rgb *= (0.80 + 0.22 * macroWear) * (0.91 + 0.16 * fineGrit);

        // Broad cohesive velvety damp reflection zones (no high-frequency patchy blotches)
        vec4 rBroad = texture2D(uNoiseTex, rwp * 0.0028);
        vec4 rSweep = texture2D(uNoiseTex, rwp * 0.0095 + rBroad.rg * 0.22);
        float dampField = rBroad.g * 0.68 + rSweep.b * 0.32;
        float dampPool = smoothstep(0.42, 0.76, dampField) * (1.0 - smoothstep(0.84, 0.98, vRoadEdge));
        diffuseColor.rgb *= mix(1.0, 0.84, dampPool);

        // Subtle longitudinal dual wheel-track rubber wear
        float wheelTrack = exp(-pow((vRoadEdge - 0.44) / 0.16, 2.0));
        diffuseColor.rgb *= mix(1.0, 0.89, wheelTrack * 0.72);

        // Hairline weathered tar-crack & asphalt patch seams
        float tarSeam = (1.0 - smoothstep(0.0, 0.026, abs(rMid.r - 0.50))) * smoothstep(0.48, 0.74, rMacro.b);
        diffuseColor.rgb *= mix(1.0, 0.68, tarSeam * 0.55);

        // Grounded curb/gutter ambient occlusion + warm autumn fallen-leaf & gravel flecks along road shoulder
        float gutterAo = smoothstep(0.80, 1.0, vRoadEdge);
        diffuseColor.rgb *= mix(1.0, 0.66, gutterAo * 0.74);
        float ruralRoadMask = smoothstep(138.0, 166.0, max(abs(rwp.x), abs(rwp.y)));
        float dustEdge = smoothstep(0.85, 1.0, vRoadEdge + (rMacro.g - 0.5) * 0.09) * ruralRoadMask;
        float leafFleck = smoothstep(0.77, 0.91, rGrit.r) * smoothstep(0.78, 0.98, vRoadEdge);
        vec3 roadDustCol = vec3(0.20, 0.17, 0.14) * (0.85 + 0.30 * fineGrit);
        vec3 autumnLeafCol = vec3(0.42, 0.26, 0.08);
        diffuseColor.rgb = mix(diffuseColor.rgb, roadDustCol, dustEdge * 0.46);
        diffuseColor.rgb = mix(diffuseColor.rgb, autumnLeafCol, leafFleck * 0.55);

        float jungleCorridor = smoothstep(142.0, 180.0, rwp.y) * (1.0 - smoothstep(75.0, 148.0, rwp.x));
        if (jungleCorridor > 0.01) {
          vec2 cUv = vec2(rwp.x * 0.0095 + rwp.y * 0.0052, rwp.y * 0.0082 - rwp.x * 0.0036);
          vec4 rCan = texture2D(uNoiseTex, cUv);
          float sunMask = smoothstep(0.34, 0.72, rCan.r * 0.62 + rCan.g * 0.38);
          diffuseColor.rgb *= mix(1.0, mix(0.50, 1.06, sunMask), jungleCorridor * 0.82);
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        // Strada velvety satin damp-asphalt roughness: unified reflection gradient without polka-dot patches
        vec2 rwpR = vRoadWorldPos.xz;
        vec4 rBroadR = texture2D(uNoiseTex, rwpR * 0.0028);
        vec4 rSweepR = texture2D(uNoiseTex, rwpR * 0.0095 + rBroadR.rg * 0.22);
        vec4 rMicroR = texture2D(uNoiseTex, rwpR * 0.085);
        float dampF = rBroadR.g * 0.68 + rSweepR.b * 0.32;
        float dampMask = smoothstep(0.36, 0.78, dampF) * (1.0 - smoothstep(0.84, 0.98, vRoadEdge));
        float wheelPolish = exp(-pow((vRoadEdge - 0.44) / 0.17, 2.0)) * 0.11;
        float dryRough = clamp(
          0.62 + (rBroadR.r - 0.5) * 0.14 + (rMicroR.b - 0.5) * 0.08 + smoothstep(0.80, 1.0, vRoadEdge) * 0.20 - wheelPolish,
          0.46,
          0.88
        );
        roughnessFactor = mix(dryRough, 0.36, dampMask * 0.78);`
      )
      .replace(
        '#include <opaque_fragment>',
        `#include <opaque_fragment>
        ${
          roadMirrorUniforms
            ? `{
          vec3 sViewVec = cameraPosition - vRoadScenePos;
          float sDist = length(sViewVec);
          vec3 sV = sViewVec / max(sDist, 0.0001);
          vec2 sWp = vRoadWorldPos.xz;
          vec4 sBroad = texture2D(uNoiseTex, sWp * 0.0028);
          vec4 sSweep = texture2D(uNoiseTex, sWp * 0.0095 + sBroad.rg * 0.22);
          vec4 sFine = texture2D(uNoiseTex, sWp * 0.16);
          float sShoulder = smoothstep(0.82, 0.98, vRoadEdge);
          float sWater = sBroad.g * 0.66 + sSweep.b * 0.34;
          float sPuddle = smoothstep(0.58, 0.80, sWater) * uDampness * (1.0 - sShoulder);
          float sMoisture = uDampness * clamp(0.28 + sWater * 0.52, 0.0, 1.0) * (1.0 - sShoulder * 0.65);

          // Real-time planar mirror reflection of clouds, mountains, guardrails, trees & McLaren
          if (uMirrorStrength > 0.01 && sDist < 220.0) {
            vec4 mClip = uMirrorVP * vec4(vRoadScenePos, 1.0);
            if (mClip.w > 0.05) {
              vec2 mUv = (mClip.xy / mClip.w) * 0.5 + 0.5;
              vec2 mBump = (sFine.rg - 0.5) * 0.018 + (sSweep.rb - 0.5) * 0.008;
              float mDistort = mix(1.0, 0.24, sPuddle) * (0.45 + 0.55 * (1.0 - smoothstep(8.0, 150.0, sDist)));
              vec2 mSampleUv = mUv + mBump * mDistort;
              float mValid = smoothstep(0.0, 0.045, min(min(mSampleUv.x, mSampleUv.y), min(1.0 - mSampleUv.x, 1.0 - mSampleUv.y)));
              float mLod = clamp(0.35 + roughnessFactor * 3.2 - sPuddle * 1.15, 0.25, 3.8);
              vec3 mEnv = textureLod(uMirrorMap, clamp(mSampleUv, 0.002, 0.998), mLod).rgb;
              float sFres = pow(1.0 - clamp(sV.y, 0.0, 1.0), 3.16);
              float sRefl = ((0.036 + sFres * 0.34) * sMoisture + (0.28 + 0.36 * sFres) * sPuddle + 0.025 * sFres);
              sRefl *= mValid * uMirrorStrength * (1.0 - 0.62 * sShoulder) * (1.0 - smoothstep(75.0, 210.0, sDist));
              gl_FragColor.rgb = mix(gl_FragColor.rgb, mEnv * 1.06, clamp(sRefl, 0.0, 0.68));
            }
          }

          // Strada 3-lobe wet-asphalt specular + fine quartz aggregate micro-sparkle
          vec3 sN = normalize(vec3((sFine.r - 0.5) * 0.14, 1.0, (sFine.g - 0.5) * 0.14));
          vec3 sH = normalize(sV + normalize(uRoadSunDir));
          float sNH = max(dot(sN, sH), 0.0);
          float sSpec = 0.055 * pow(sNH, 53.0) + sMoisture * 0.19 * pow(sNH, 284.0) + sPuddle * 1.05 * pow(sNH, 1180.0);
          float sQuartz = smoothstep(0.64, 0.90, sFine.b) * (1.0 - 0.82 * sPuddle);
          float sSparkle = pow(sNH, 114.0) * sQuartz * 0.22;
          gl_FragColor.rgb += uRoadKeyLight * (sSpec + sSparkle) * smoothstep(0.03, 0.18, uRoadSunDir.y);

          // Analytical car contact shadow AO + sun-projected silhouette + wet red taillight road streak
          float sCarAo = 1.0;
          vec3 sLocal = stradaCarLocalLight(
            vRoadWorldPos,
            uCarWorldPos,
            uCarWorldFwd,
            uRoadSunDir,
            uCarBrake,
            uCarHeadlights,
            sFine.b - 0.5,
            sCarAo
          );
          gl_FragColor.rgb = gl_FragColor.rgb * sCarAo + sLocal * (0.34 + 0.48 * sMoisture + 0.32 * sPuddle);
        }`
            : ''
        }`
      );
  };
  const roadLaneMat = new THREE.MeshStandardMaterial({
    map: textures.laneMarkings2Lane,
    transparent: true,
    alphaTest: 0.04,
    roughness: 0.84,
    metalness: 0.02,
    envMapIntensity: 0.14,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const roadShoulderMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.groundDetailMap,
    bumpMap: textures.cliffBump,
    bumpScale: 0.18,
    roughness: 0.96,
    metalness: 0.01,
    envMapIntensity: 0.08,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  // World-space noise feathered dirt/gravel-to-grass verge shader (breaks up the sharp road-to-terrain seam!)
  roadShoulderMat.onBeforeCompile = (shader) => {
    shader.uniforms.uOriginOffset = originOffsetUniform;
    shader.uniforms.uNoiseTex = { value: sharedNoiseTex };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uOriginOffset;
        varying vec3 vShoulderWorldPos;
        varying float vShoulderOut;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vShoulderWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz + uOriginOffset;
        vShoulderOut = clamp(uv.x, 0.0, 1.0);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uNoiseTex;
        varying vec3 vShoulderWorldPos;
        varying float vShoulderOut;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 swp = vShoulderWorldPos.xz;
        vec4 snMacro = texture2D(uNoiseTex, swp * 0.018);
        vec4 snFine = texture2D(uNoiseTex, swp * 0.14 + snMacro.rg * 0.25);
        float grit = snFine.b * 0.65 + snMacro.b * 0.35;
        float raggedOut = clamp(vShoulderOut + (snMacro.r - 0.5) * 0.34 + (snFine.g - 0.5) * 0.18, 0.0, 1.0);

        // Physically calibrated linear RGB: dark crushed gravel next to tarmac -> rich compacted earth -> deep verge grass
        vec3 crushedGravel = vec3(0.115, 0.105, 0.088) * (0.74 + 0.48 * grit);
        vec3 warmEarth = vec3(0.095, 0.072, 0.044) * (0.78 + 0.42 * snFine.g);
        vec3 vergeGrass = vec3(0.048, 0.088, 0.026) * (0.80 + 0.38 * snMacro.g);
        vec3 vergeCol = mix(crushedGravel, warmEarth, smoothstep(0.14, 0.54, raggedOut));
        vergeCol = mix(vergeCol, vergeGrass, smoothstep(0.50, 0.88, raggedOut));
        diffuseColor.rgb *= vergeCol * 1.65;

        // Soft organic noise-perturbed alpha fade at outer edge so no hard straight border ever appears
        float edgeAlpha = 1.0 - smoothstep(0.54, 0.98, raggedOut);
        diffuseColor.a *= edgeAlpha;
        if (diffuseColor.a < 0.03) discard;`
      );
  };

  const makeLinePts = (x0: number, z0: number, x1: number, z1: number, segs: number) => {
    const arr: Array<{ x: number; z: number }> = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      arr.push({ x: x0 + (x1 - x0) * t, z: z0 + (z1 - z0) * t });
    }
    return arr;
  };

  const addRoadRibbon = (ribbon: THREE.Group) => {
    parent.add(ribbon);
    roadMeshesOut?.push(ribbon);
  };

  // Downtown North-South Boulevards (East Ave extends smoothly North to the Emerald Lagoon Waterfront!)
  addRoadRibbon(createRoadRibbonMesh(makeLinePts(0, -345, 0, 154, 58), 10.8, false, roadAsphaltMat, roadLaneMat, roadShoulderMat));
  addRoadRibbon(createRoadRibbonMesh(makeLinePts(-115, -155, -115, 165, 34), 8.6, false, roadAsphaltMat, roadLaneMat, roadShoulderMat));
  addRoadRibbon(createRoadRibbonMesh(makeLinePts(115, -155, 115, 202, 42), 9.0, false, roadAsphaltMat, roadLaneMat, roadShoulderMat));

  // Downtown East-West Crossways
  addRoadRibbon(createRoadRibbonMesh(makeLinePts(-152, 0, 152, 0, 34), 10.2, false, roadAsphaltMat, roadLaneMat, roadShoulderMat));
  addRoadRibbon(createRoadRibbonMesh(makeLinePts(-155, 115, 155, 115, 34), 8.6, false, roadAsphaltMat, roadLaneMat, roadShoulderMat));
  addRoadRibbon(createRoadRibbonMesh(makeLinePts(-155, -115, 155, -115, 34), 8.6, false, roadAsphaltMat, roadLaneMat, roadShoulderMat));

  // Curved North Emerald Jungle Canyon Highway (z = 148..415)
  const junglePts: Array<{ x: number; z: number }> = [];
  for (let i = 0; i <= 60; i++) {
    const z = 148 + (i / 60) * (414 - 148);
    junglePts.push({ x: junglePassX(z), z });
  }
  addRoadRibbon(createRoadRibbonMesh(junglePts, 8.8, false, roadAsphaltMat, roadLaneMat, roadShoulderMat));

  // Curved East Highland Canyon Ridge Pass + Crystal River Bridge (x = 148..415)
  const highlandPts: Array<{ x: number; z: number }> = [];
  for (let i = 0; i <= 64; i++) {
    const x = 148 + (i / 64) * (414 - 148);
    highlandPts.push({ x, z: highlandPassZ(x) });
  }
  addRoadRibbon(createRoadRibbonMesh(highlandPts, 8.8, false, roadAsphaltMat, roadLaneMat, roadShoulderMat));

  // Architectural Arched Crystal River Bridge framing the Highland Pass river crossing!
  buildCrystalRiverBridge(parent, textures, registerGlowMat);

  // Curved West Rainforest Connector (x = -148..-415)
  const westPts: Array<{ x: number; z: number }> = [];
  for (let i = 0; i <= 52; i++) {
    const x = -148 - (i / 52) * (414 - 148);
    westPts.push({ x, z: westJunglePassZ(x) });
  }
  addRoadRibbon(createRoadRibbonMesh(westPts, 8.4, false, roadAsphaltMat, roadLaneMat, roadShoulderMat));

  // Scenic 360-Degree Island Perimeter Ring Highway
  const ringPts: Array<{ x: number; z: number }> = [];
  const ringSegs = 152;
  for (let i = 0; i < ringSegs; i++) {
    const ang = (i / ringSegs) * Math.PI * 2;
    ringPts.push({ x: Math.cos(ang) * RING_ROAD_RADIUS, z: Math.sin(ang) * RING_ROAD_RADIUS });
  }
  addRoadRibbon(createRoadRibbonMesh(ringPts, 9.2, true, roadAsphaltMat, roadLaneMat, roadShoulderMat));

  // Shared corrugated galvanized steel W-beam texture (protected from chunk disposal)
  // Clear static collider registry at startup; every streamed chunk registers & clears its own 1:1 colliders!
  const guardrailTex = createCorrugatedGuardrailTexture();
  (guardrailTex as THREE.Texture & { userData: Record<string, unknown> }).userData = {
    ...(guardrailTex.userData || {}),
    __sharedResource: true,
  };
  setOpenWorldTreeColliders([]);

  // Forza Horizon Galvanized Steel W-Beam Highway Guardrails along steep mountain & coastal cliff passes
  // (Wild Jungle Canyon Pass uses natural earthen ochre embankments, grassy verges & lush rainforest ferns directly!)
  buildHighwayGuardrails(
    parent,
    [
      { points: highlandPts, halfWidth: 8.8, skipBridge: true },
      { points: westPts, halfWidth: 8.4 },
    ],
    guardrailTex,
    isSoftwareGl
  );

  // Hoisted shared procedural textures, compiled foliage shaders & geometries:
  // eliminates 200-500ms canvas repaint + GLSL shader-recompile stutters when biome chunks stream in!
  const sharedDisposableAssets: Array<{ dispose: () => void }> = [];
  const markShared = <T extends { userData?: Record<string, unknown>; dispose: () => void }>(res: T): T => {
    res.userData = { ...(res.userData || {}), __sharedResource: true };
    sharedDisposableAssets.push(res);
    return res;
  };

  sharedDisposableAssets.push(sharedNoiseTex, sharedBarkTex, guardrailTex);
  const sharedSakuraTex = markShared(createBotanicalClusterTexture('sakura'));
  const sharedLeafTex = markShared(createBotanicalClusterTexture('leaf'));
  const sharedWildGrassTex = markShared(createWildGrassTexture());
  const sharedTownStorefrontTex = markShared(createForzaTownStorefrontTexture());
  const sharedTownMidriseTex = createForzaMidriseFacadeTextures();
  sharedTownMidriseTex.map.repeat.set(2, 2);
  sharedTownMidriseTex.emissiveMap.repeat.set(2, 2);
  sharedTownMidriseTex.roughnessMap.repeat.set(2, 2);
  sharedTownMidriseTex.metalnessMap.repeat.set(2, 2);
  markShared(sharedTownMidriseTex.map);
  markShared(sharedTownMidriseTex.emissiveMap);
  markShared(sharedTownMidriseTex.roughnessMap);
  markShared(sharedTownMidriseTex.metalnessMap);
  const sharedTownAwningTex = markShared(createAwningStripeTexture());
  const sharedSidewalkTex = markShared(createSidewalkTileTexture());
  const sharedCurbTex = markShared(createCurbstoneTexture());
  const sharedTreeGrateTex = markShared(createMetalTreeGrateTexture());

  const sharedLagoonSakuraMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0xf6eef2,
      map: sharedSakuraTex,
      alphaTest: 0.4,
      side: THREE.DoubleSide,
      roughness: 0.84,
      metalness: 0.0,
      envMapIntensity: 0.42,
    })
  );
  sharedLagoonSakuraMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windTimeUniform;
    shader.uniforms.uSunDir = sunDirUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWindTime;
        varying float vCrownAo;
        varying vec3 vSakuraWorldPos;
        varying vec3 vSakuraWorldNormal;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float sPhase = 0.0;
        #ifdef USE_INSTANCING
          sPhase = instanceMatrix[3].x * 0.17 + instanceMatrix[3].z * 0.21;
        #endif
        vCrownAo = clamp((transformed.y + 2.6) / 5.4, 0.0, 1.0);
        float flex = clamp((transformed.y + 2.1) * 0.24, 0.0, 1.15);
        float gust = sin(uWindTime * 1.45 + sPhase + transformed.y * 0.35) * 0.34
                   + sin(uWindTime * 2.65 + sPhase * 1.7 + transformed.x * 0.7) * 0.12;
        float crossGust = cos(uWindTime * 1.15 + sPhase * 1.25 + transformed.z * 0.4) * 0.26;
        float flutter = sin(uWindTime * 4.8 + position.x * 2.4 + position.z * 2.1 + sPhase * 2.3) * 0.085;
        transformed.x += (gust + flutter) * flex;
        transformed.y += sin(uWindTime * 2.9 + sPhase + position.x * 1.3) * 0.075 * flex;
        transformed.z += (crossGust + flutter * 0.72) * flex;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 skWp = vec4(transformed, 1.0);
        vec3 skWn = objectNormal;
        #ifdef USE_INSTANCING
          skWp = instanceMatrix * skWp;
          skWn = mat3(instanceMatrix) * skWn;
        #endif
        vSakuraWorldPos = (modelMatrix * skWp).xyz;
        vSakuraWorldNormal = normalize(mat3(modelMatrix) * skWn);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        varying float vCrownAo;
        varying vec3 vSakuraWorldPos;
        varying vec3 vSakuraWorldNormal;`
      )
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        // Preserve outward/upward spherical canopy normal on both sides of DoubleSide leaf cards
        normal = normalize( vNormal );
        nonPerturbedNormal = normal;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float sSunElev = smoothstep(-0.04, 0.22, uSunDir.y);
        float sSunWrap = clamp((dot(normalize(vSakuraWorldNormal), uSunDir) + 0.52) / 1.52, 0.0, 1.0);
        float aoShade = mix(0.38, 1.02, vCrownAo) * mix(1.0, 0.78 + 0.28 * sSunWrap, sSunElev);
        diffuseColor.rgb *= aoShade;`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float sSunElev2 = smoothstep(-0.04, 0.22, uSunDir.y);
        vec3 sViewDir = normalize(vSakuraWorldPos - cameraPosition);
        float sBacklit = pow(max(dot(sViewDir, uSunDir), 0.0), 3.4);
        float sSunWrap2 = clamp((dot(normalize(vSakuraWorldNormal), uSunDir) + 0.55) / 1.55, 0.0, 1.0);
        vec3 sSssCol = mix(diffuseColor.rgb, vec3(0.95, 0.80, 0.74), 0.32);
        totalEmissiveRadiance += sSssCol * sSunElev2 * (0.025 * sSunWrap2 + 0.03 * vCrownAo + 0.15 * sBacklit * (0.35 + 0.65 * vCrownAo));`
      );
  };

  const sharedTownSakuraMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: sharedSakuraTex,
      alphaTest: 0.36,
      side: THREE.DoubleSide,
      roughness: 0.86,
      metalness: 0.0,
      envMapIntensity: 0.38,
    })
  );
  sharedTownSakuraMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windTimeUniform;
    shader.uniforms.uSunDir = sunDirUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWindTime;
        varying float vCrownAo;
        varying vec3 vSakuraWorldPos;
        varying vec3 vSakuraWorldNormal;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float sPhase = 0.0;
        #ifdef USE_INSTANCING
          sPhase = instanceMatrix[3].x * 0.27 + instanceMatrix[3].z * 0.31;
        #endif
        vCrownAo = clamp((transformed.y + 2.4) / 4.8, 0.0, 1.0);
        float swayAmp = clamp((transformed.y + 1.8) * 0.24, 0.0, 1.15);
        float gustX = sin(uWindTime * 1.65 + sPhase + transformed.y * 0.45) * 0.32
                    + sin(uWindTime * 3.1 + sPhase * 1.7 + transformed.x * 0.6) * 0.11;
        float gustZ = cos(uWindTime * 1.35 + sPhase * 1.2 + transformed.z * 0.45) * 0.24;
        float flutter = sin(uWindTime * 5.6 + position.x * 2.9 + position.z * 2.4 + sPhase * 2.2) * 0.085;
        transformed.x += (gustX + flutter) * swayAmp;
        transformed.y += sin(uWindTime * 3.4 + sPhase + position.x * 1.5) * 0.07 * swayAmp;
        transformed.z += (gustZ + flutter * 0.7) * swayAmp;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 skWp = vec4(transformed, 1.0);
        vec3 skWn = objectNormal;
        #ifdef USE_INSTANCING
          skWp = instanceMatrix * skWp;
          skWn = mat3(instanceMatrix) * skWn;
        #endif
        vSakuraWorldPos = (modelMatrix * skWp).xyz;
        vSakuraWorldNormal = normalize(mat3(modelMatrix) * skWn);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        varying float vCrownAo;
        varying vec3 vSakuraWorldPos;
        varying vec3 vSakuraWorldNormal;`
      )
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        normal = normalize( vNormal );
        nonPerturbedNormal = normal;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float sSunElev = smoothstep(-0.04, 0.22, uSunDir.y);
        float sSunWrap = clamp((dot(normalize(vSakuraWorldNormal), uSunDir) + 0.52) / 1.52, 0.0, 1.0);
        diffuseColor.rgb *= mix(0.38, 1.02, vCrownAo) * mix(1.0, 0.78 + 0.28 * sSunWrap, sSunElev);`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float sSunElev2 = smoothstep(-0.04, 0.22, uSunDir.y);
        vec3 sViewDir = normalize(vSakuraWorldPos - cameraPosition);
        float sBacklit = pow(max(dot(sViewDir, uSunDir), 0.0), 3.4);
        float sSunWrap2 = clamp((dot(normalize(vSakuraWorldNormal), uSunDir) + 0.55) / 1.55, 0.0, 1.0);
        vec3 sSssCol = mix(diffuseColor.rgb, vec3(0.95, 0.80, 0.74), 0.32);
        totalEmissiveRadiance += sSssCol * sSunElev2 * (0.025 * sSunWrap2 + 0.03 * vCrownAo + 0.15 * sBacklit * (0.35 + 0.65 * vCrownAo));`
      );
  };

  const sharedSakuraDepthMat = markShared(
    createFoliageDepthMat(sharedSakuraTex, 0.4, windTimeUniform, 'sakura')
  );
  const sharedTownSakuraDepthMat = markShared(
    createFoliageDepthMat(sharedSakuraTex, 0.4, windTimeUniform, 'townSakura')
  );
  const sharedSakuraTrunkGeo = markShared(createSakuraSplineTrunkGeo());
  const sharedTownTrunkGeo = markShared(createTownTreeTrunkGeo());

  // STREAMED CHUNK 1: Sakura Lagoon Promenade, Hillside Blossom Grove, 2,200 3D Petals, Pier, Yacht & Lily Pads
  streamer.registerChunk({
    id: 'chunk_lagoon_sakura',
    cx: 135,
    cz: 155,
    radius: 155,
    loadDist: 235,
    unloadDist: 300,
    build: () => {
      const chunkGroup = new THREE.Group();
      chunkGroup.name = 'chunk_lagoon_sakura';
      const sakuraColliders: OpenWorldTreeCollider[] = [];
      activeFloatingYacht = buildLagoonWaterfrontDetails(chunkGroup, registerGlowMat);
      buildSakuraBlossomsAndPetals(
        chunkGroup,
        textures,
        isSoftwareGl,
        windTimeUniform,
        guardrailTex,
        sakuraColliders,
        sunDirUniform,
        sharedPetalUniforms,
        sharedSakuraTex,
        sharedLagoonSakuraMat,
        sharedBarkTex,
        sharedSakuraDepthMat,
        sharedSakuraTrunkGeo
      );
      setChunkTreeColliders('chunk_lagoon_sakura', sakuraColliders);
      if (atmosUniforms) applyAtmosFogToGroup(chunkGroup, atmosUniforms);
      parent.add(chunkGroup);
      chunkLoadedHook?.(chunkGroup);
      return chunkGroup;
    },
    dispose: (chunkGroup) => {
      clearChunkTreeColliders('chunk_lagoon_sakura');
      activeFloatingYacht = null;
      chunkDisposedHook?.(chunkGroup);
      disposeChunkGroup(chunkGroup);
    },
  });

  // Protect shared roadAsphaltMat from chunk disposal since South Harbor Drift Plaza reuses it
  (roadAsphaltMat as THREE.Material & { userData: Record<string, unknown> }).userData = {
    ...(roadAsphaltMat.userData || {}),
    __sharedResource: true,
  };

  // STREAMED CHUNK 2: Full Layered Forza Horizon 6 Coastal-Japanese Downtown Town (Buildings, Awnings, Lanterns, Arches, Street Trees, Crosswalks & Streetlamps)
  const buildDowntownCityChunk = (cityParent: THREE.Group) => {
  // Crisp White Downtown Intersection Zebra Crosswalks
  const stripeGeo = new THREE.PlaneGeometry(0.85, 4.2);
  stripeGeo.rotateX(-Math.PI / 2);
  const stripeMat = new THREE.MeshStandardMaterial({
    color: 0xe8edf5,
    roughness: 0.72,
    polygonOffset: true,
    polygonOffsetFactor: -5,
  });
  const intersections: Array<[number, number]> = [
    [0, 0],
    [0, 115],
    [0, -115],
    [115, 0],
    [-115, 0],
    [115, 115],
  ];
  const stripesPerCross = 8;
  const crosswalkMesh = new THREE.InstancedMesh(
    stripeGeo,
    stripeMat,
    intersections.length * 4 * stripesPerCross
  );
  let cwIdx = 0;
  for (const [ix, iz] of intersections) {
    const iy = getOpenWorldTerrainHeight(ix, iz) + OPEN_WORLD_ROAD_LIFT + 0.03;
    for (const side of [-1, 1]) {
      for (let k = 0; k < stripesPerCross; k++) {
        const off = -6.3 + k * 1.8;
        dummy.position.set(ix + off, iy, iz + side * 12.2);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        crosswalkMesh.setMatrixAt(cwIdx++, dummy.matrix);

        dummy.position.set(ix + side * 12.2, iy, iz + off);
        dummy.rotation.set(0, Math.PI * 0.5, 0);
        dummy.updateMatrix();
        crosswalkMesh.setMatrixAt(cwIdx++, dummy.matrix);
      }
    }
  }
  crosswalkMesh.receiveShadow = !isSoftwareGl;
  crosswalkMesh.instanceMatrix.needsUpdate = true;
  crosswalkMesh.computeBoundingSphere();
  cityParent.add(crosswalkMesh);

  // 3a. Instanced Raised 3D Concrete Curbs + Paved Architectural Sidewalk Strips lining Downtown City Boulevards
  // (Breaks up the sharp black-road-to-green-grass seam cleanly while leaving all 3D colliders untouched!)
  {
    const curbTex = sharedCurbTex.clone();
    curbTex.repeat.set(3.5, 1);
    curbTex.needsUpdate = true;
    const curbMat = new THREE.MeshStandardMaterial({
      color: 0xd0cec6,
      map: curbTex,
      roughness: 0.86,
      metalness: 0.04,
      envMapIntensity: 0.25,
    });
    const sidewalkTex = sharedSidewalkTex.clone();
    sidewalkTex.repeat.set(1.5, 3.2);
    sidewalkTex.needsUpdate = true;
    const sidewalkMat = new THREE.MeshStandardMaterial({
      color: 0xc8c5bc,
      map: sidewalkTex,
      bumpMap: textures.cliffBump,
      bumpScale: 0.05,
      roughness: 0.90,
      metalness: 0.02,
      envMapIntensity: 0.22,
    });

    interface StripSeg {
      x: number;
      y: number;
      z: number;
      sx: number;
      sz: number;
    }
    const curbSegs: StripSeg[] = [];
    const sidewalkSegs: StripSeg[] = [];
    const cityIntersections: Array<[number, number, number]> = [
      [0, 0, 15.2],
      [0, 115, 14.5],
      [0, -115, 14.5],
      [115, 0, 14.5],
      [-115, 0, 14.5],
      [115, 115, 14.5],
      [-115, 115, 14.5],
      [115, -115, 14.5],
      [-115, -115, 14.5],
    ];
    const hitsCityIntersection = (x: number, z: number, pad = 0): boolean => {
      for (const [ix, iz, halfClear] of cityIntersections) {
        if (Math.abs(x - ix) < halfClear + pad && Math.abs(z - iz) < halfClear + pad) {
          return true;
        }
      }
      return false;
    };

    const segStep = 10.0;
    const curbWidth = 0.42;
    const sidewalkWidth = 5.4;

    // North-South Downtown boulevards (x = 0, ±115)
    const nsRoads: Array<{ cx: number; halfW: number; zMin: number; zMax: number }> = [
      { cx: 0, halfW: 10.8, zMin: -148, zMax: 148 },
      { cx: -115, halfW: 8.6, zMin: -148, zMax: 148 },
      { cx: 115, halfW: 9.0, zMin: -148, zMax: 148 },
    ];
    for (const r of nsRoads) {
      for (let z = r.zMin; z < r.zMax; z += segStep) {
        const zMid = z + segStep * 0.5;
        if (hitsCityIntersection(r.cx, zMid, 1.5)) continue;
        for (const side of [-1, 1]) {
          const curbX = r.cx + side * (r.halfW + curbWidth * 0.5);
          const swX = r.cx + side * (r.halfW + curbWidth + sidewalkWidth * 0.5);
          if (isNearOpenWorldJumpRampCorridor(curbX, zMid, 3.0, 12)) continue;
          const roadY = getOpenWorldTerrainHeight(curbX, zMid) + OPEN_WORLD_ROAD_LIFT;
          curbSegs.push({ x: curbX, y: roadY + 0.08, z: zMid, sx: curbWidth, sz: segStep + 0.08 });
          sidewalkSegs.push({ x: swX, y: roadY + 0.06, z: zMid, sx: sidewalkWidth, sz: segStep + 0.08 });
        }
      }
    }

    // East-West Downtown crossways (z = 0, ±115)
    const ewRoads: Array<{ cz: number; halfW: number; xMin: number; xMax: number }> = [
      { cz: 0, halfW: 10.2, xMin: -148, xMax: 148 },
      { cz: -115, halfW: 8.6, xMin: -148, xMax: 148 },
      { cz: 115, halfW: 8.6, xMin: -148, xMax: 148 },
    ];
    for (const r of ewRoads) {
      for (let x = r.xMin; x < r.xMax; x += segStep) {
        const xMid = x + segStep * 0.5;
        if (hitsCityIntersection(xMid, r.cz, 1.5)) continue;
        for (const side of [-1, 1]) {
          const curbZ = r.cz + side * (r.halfW + curbWidth * 0.5);
          const swZ = r.cz + side * (r.halfW + curbWidth + sidewalkWidth * 0.5);
          if (isNearOpenWorldJumpRampCorridor(xMid, curbZ, 3.0, 12)) continue;
          const roadY = getOpenWorldTerrainHeight(xMid, curbZ) + OPEN_WORLD_ROAD_LIFT;
          curbSegs.push({ x: xMid, y: roadY + 0.08, z: curbZ, sx: segStep + 0.08, sz: curbWidth });
          sidewalkSegs.push({ x: xMid, y: roadY + 0.06, z: swZ, sx: segStep + 0.08, sz: sidewalkWidth });
        }
      }
    }

    const curbGeo = new THREE.BoxGeometry(1, 0.24, 1);
    const swGeo = new THREE.BoxGeometry(1, 0.20, 1);
    const curbInst = new THREE.InstancedMesh(curbGeo, curbMat, Math.max(1, curbSegs.length));
    const swInst = new THREE.InstancedMesh(swGeo, sidewalkMat, Math.max(1, sidewalkSegs.length));
    curbInst.count = curbSegs.length;
    swInst.count = sidewalkSegs.length;

    for (let i = 0; i < curbSegs.length; i++) {
      const s = curbSegs[i];
      dummy.position.set(s.x, s.y, s.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(s.sx, 1, s.sz);
      dummy.updateMatrix();
      curbInst.setMatrixAt(i, dummy.matrix);
    }
    for (let i = 0; i < sidewalkSegs.length; i++) {
      const s = sidewalkSegs[i];
      dummy.position.set(s.x, s.y, s.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(s.sx, 1, s.sz);
      dummy.updateMatrix();
      swInst.setMatrixAt(i, dummy.matrix);
    }
    curbInst.castShadow = !isSoftwareGl;
    curbInst.receiveShadow = !isSoftwareGl;
    swInst.receiveShadow = !isSoftwareGl;
    curbInst.instanceMatrix.needsUpdate = true;
    swInst.instanceMatrix.needsUpdate = true;
    curbInst.computeBoundingSphere();
    swInst.computeBoundingSphere();
    cityParent.add(curbInst, swInst);
  }

  // Reuse cached backlit swaying Sakura canopy material & town facade textures (zero chunk-load repaint or shader recompile!)
  const sharedSakuraBlossomMat = sharedTownSakuraMat;
  const storefrontTex = sharedTownStorefrontTex;
  const midriseTex = sharedTownMidriseTex;
  const awningTex = sharedTownAwningTex;

  const storefrontMat = registerFacadeMat(
    new THREE.MeshStandardMaterial({
      color: 0xeae2d4,
      map: storefrontTex,
      emissive: new THREE.Color(0xffca7a),
      emissiveMap: storefrontTex,
      emissiveIntensity: 0.18,
      roughness: 0.62,
      metalness: 0.18,
      envMapIntensity: 0.55,
    })
  );
  const midriseMat = registerFacadeMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: midriseTex.map,
      roughnessMap: midriseTex.roughnessMap,
      metalnessMap: midriseTex.metalnessMap,
      emissive: new THREE.Color(0xffdfa8),
      emissiveMap: midriseTex.emissiveMap,
      emissiveIntensity: 0.0,
      roughness: 1.0,
      metalness: 1.0,
      envMapIntensity: 1.35,
    })
  );
  const glassFacadeMat = registerFacadeMat(
    new THREE.MeshStandardMaterial({
      color: 0xdce8f4,
      map: textures.skylineFacadeMap,
      roughnessMap: textures.skylineRoughnessMap,
      metalnessMap: textures.skylineMetalnessMap,
      emissive: new THREE.Color(0xfff1d6),
      emissiveMap: textures.skylineEmissiveMap,
      emissiveIntensity: 0.0,
      roughness: 1.0,
      metalness: 1.0,
      envMapIntensity: 1.75,
    })
  );
  const ceramicRoofMat = new THREE.MeshStandardMaterial({
    color: 0x2c333f,
    bumpMap: textures.cliffBump,
    bumpScale: 0.12,
    roughness: 0.72,
    metalness: 0.22,
  });
  const cedarTrimMat = new THREE.MeshStandardMaterial({
    color: 0x5c3e2b,
    roughness: 0.84,
    metalness: 0.05,
  });
  const awningMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: awningTex,
    roughness: 0.86,
    metalness: 0.02,
  });
  const rooftopSteelMat = new THREE.MeshStandardMaterial({
    color: 0x3b434f,
    roughness: 0.50,
    metalness: 0.62,
    envMapIntensity: 0.85,
  });
  const parapetConcreteMat = new THREE.MeshStandardMaterial({
    color: 0xa6a298,
    map: textures.concreteWallMap,
    roughness: 0.86,
    metalness: 0.04,
  });
  const roofMembraneMat = new THREE.MeshStandardMaterial({
    color: 0x3a3f46,
    roughness: 0.92,
    metalness: 0.04,
  });
  const hvacUnitMat = new THREE.MeshStandardMaterial({
    color: 0x9aa4af,
    roughness: 0.44,
    metalness: 0.56,
    envMapIntensity: 0.9,
  });
  const warmSignMat = registerGlowMat(0xffa94d, 0xd8883c, 0xffaa4c);
  const crimsonSignMat = registerGlowMat(0xff5268, 0xb83842, 0xe84858);
  const jadeSignMat = registerGlowMat(0x38d9c8, 0x2c8a86, 0x3ac2b4);
  const beaconRedMat = registerGlowMat(0xff2a3b, 0x9e343d, 0xff404e);

  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  // 4-sided hipped/pitched Japanese ceramic roof pyramid (rotated 45° so edges align cleanly with building faces)
  const hipRoofGeo = new THREE.ConeGeometry(Math.SQRT1_2, 1, 4);
  hipRoofGeo.rotateY(Math.PI * 0.25);
  const unitSpire = new THREE.CylinderGeometry(0.16, 0.48, 1, 6);
  const unitBeacon = new THREE.SphereGeometry(0.5, 8, 8);

  const bCount = OPEN_WORLD_BUILDINGS.length;
  const podiumMesh = new THREE.InstancedMesh(unitBox, storefrontMat, bCount);
  const lowerEaveMesh = new THREE.InstancedMesh(unitBox, ceramicRoofMat, bCount);
  const midriseShaftMesh = new THREE.InstancedMesh(unitBox, midriseMat, bCount);
  const glassShaftMesh = new THREE.InstancedMesh(unitBox, glassFacadeMat, bCount);
  const crownMesh = new THREE.InstancedMesh(unitBox, glassFacadeMat, bCount);
  const pitchedRoofMesh = new THREE.InstancedMesh(hipRoofGeo, ceramicRoofMat, bCount);
  // Modern flat parapet roofline system (4 perimeter parapet walls + recessed dark roof slab + HVAC/penthouse boxes)
  const parapetWallMesh = new THREE.InstancedMesh(unitBox, parapetConcreteMat, bCount * 4);
  const flatRoofSlabMesh = new THREE.InstancedMesh(unitBox, roofMembraneMat, bCount);
  const hvacMesh = new THREE.InstancedMesh(unitBox, hvacUnitMat, bCount * 3);
  const mechMesh = new THREE.InstancedMesh(unitBox, rooftopSteelMat, bCount * 2);
  const spireMesh = new THREE.InstancedMesh(unitSpire, rooftopSteelMat, bCount);
  const beaconMesh = new THREE.InstancedMesh(unitBeacon, beaconRedMat, bCount);

  // Projecting shop awnings (2 faces per building) + illuminated vertical street-facing shop signboards
  const awningMesh = new THREE.InstancedMesh(unitBox, awningMat, bCount * 2);
  const signFrameMesh = new THREE.InstancedMesh(unitBox, cedarTrimMat, bCount * 2);
  const signWarmMesh = new THREE.InstancedMesh(unitBox, warmSignMat, bCount);
  const signCrimsonMesh = new THREE.InstancedMesh(unitBox, crimsonSignMat, bCount);
  const signJadeMesh = new THREE.InstancedMesh(unitBox, jadeSignMat, bCount);

  const townPlasterPalette = [0xc9beae, 0xbeb2a0, 0xb1a494, 0xbbb7ae, 0xb4a28e, 0xc3b7a4, 0xa8a399];
  const awningPalette = [0xa8322c, 0x244a72, 0xc27a2c, 0x2b614b, 0x8f3a46, 0x3b5875];
  const glassPalette = [0xb8cce0, 0xa8bed4, 0xc2d2e2, 0x9eb6cc];

  let awIdx = 0;
  let sfIdx = 0;
  let midriseCount = 0;
  let glassCount = 0;
  let crownCount = 0;
  let pitchedCount = 0;
  let parapetCount = 0;
  let flatRoofCount = 0;
  let hvacCount = 0;
  let mechCount = 0;
  let spireCount = 0;
  let beaconCount = 0;
  let signWarmCount = 0;
  let signCrimsonCount = 0;
  let signJadeCount = 0;

  for (let i = 0; i < bCount; i++) {
    const b = OPEN_WORLD_BUILDINGS[i];
    const nearMainBoulevard = Math.abs(b.x) < 62 || Math.abs(b.z) < 62;
    const isTownShophouse = b.height <= 46 || (nearMainBoulevard && i % 3 !== 0);
    const effectiveH = isTownShophouse ? Math.min(b.height, 20 + (i % 4) * 5.5) : b.height;
    const podiumH = isTownShophouse ? 6.2 : Math.min(9.5, effectiveH * 0.2);
    const shaftH = Math.max(6, effectiveH - podiumH);
    const crownH = !isTownShophouse && (b.style === 'stepped' || b.style === 'spire') ? Math.max(8, shaftH * 0.24) : 0;
    const mainH = shaftH - crownH;

    // 1. Warm timber & glass ground-floor storefront arcade
    dummy.position.set(b.x, b.baseY + podiumH * 0.5 - 1.2, b.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(b.width, podiumH + 2.4, b.depth);
    dummy.updateMatrix();
    podiumMesh.setMatrixAt(i, dummy.matrix);

    // 2. Overhanging dark-ceramic tiled arcade eave framing the ground-floor shops
    dummy.position.set(b.x, b.baseY + podiumH + 0.35, b.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(b.width + 1.45, 0.72, b.depth + 1.45);
    dummy.updateMatrix();
    lowerEaveMesh.setMatrixAt(i, dummy.matrix);

    // 3. Projecting sloped striped fabric awnings along X and Z street faces
    const signDirX = b.x >= 0 ? -1 : 1;
    const signDirZ = b.z >= 0 ? -1 : 1;
    const awColor = awningPalette[i % awningPalette.length];

    dummy.position.set(b.x + signDirX * (b.width * 0.5 + 0.65), b.baseY + 4.35, b.z);
    dummy.rotation.set(0, 0, signDirX * -0.28);
    dummy.scale.set(1.55, 0.16, b.depth * 0.84);
    dummy.updateMatrix();
    awningMesh.setMatrixAt(awIdx, dummy.matrix);
    awningMesh.setColorAt(awIdx, color.setHex(awColor));
    awIdx++;

    dummy.position.set(b.x, b.baseY + 4.35, b.z + signDirZ * (b.depth * 0.5 + 0.65));
    dummy.rotation.set(signDirZ * 0.28, 0, 0);
    dummy.scale.set(b.width * 0.84, 0.16, 1.55);
    dummy.updateMatrix();
    awningMesh.setMatrixAt(awIdx, dummy.matrix);
    awningMesh.setColorAt(awIdx, color.setHex(awningPalette[(i + 2) % awningPalette.length]));
    awIdx++;

    // 4. Upper building stories (tightly packed instance arrays — zero dead 0.0001-scale submissions!)
    dummy.rotation.set(0, 0, 0);
    if (isTownShophouse) {
      dummy.position.set(b.x, b.baseY + podiumH + mainH * 0.5, b.z);
      dummy.scale.set(b.width * 0.94, mainH, b.depth * 0.94);
      dummy.updateMatrix();
      midriseShaftMesh.setMatrixAt(midriseCount, dummy.matrix);
      midriseShaftMesh.setColorAt(midriseCount, color.setHex(townPlasterPalette[i % townPlasterPalette.length]));
      midriseCount++;

      // Varied Downtown roofline: ~half traditional Japanese hip roofs, ~half modern flat parapet + HVAC/penthouse boxes!
      if (i % 2 === 0) {
        const roofH = 3.6 + (i % 3) * 1.05;
        dummy.position.set(b.x, b.baseY + effectiveH + roofH * 0.5 - 0.15, b.z);
        dummy.scale.set(b.width * 1.12, roofH, b.depth * 1.12);
        dummy.updateMatrix();
        pitchedRoofMesh.setMatrixAt(pitchedCount++, dummy.matrix);
      } else {
        const rw = b.width * 0.96;
        const rd = b.depth * 0.96;
        const roofY = b.baseY + effectiveH;
        const parapetH = 1.15;
        const pThick = 0.52;

        // Recessed dark membrane roof deck
        dummy.position.set(b.x, roofY + 0.12, b.z);
        dummy.scale.set(rw - pThick, 0.24, rd - pThick);
        dummy.updateMatrix();
        flatRoofSlabMesh.setMatrixAt(flatRoofCount++, dummy.matrix);

        // 4 raised concrete parapet perimeter walls
        dummy.position.set(b.x, roofY + parapetH * 0.5, b.z - rd * 0.5 + pThick * 0.5);
        dummy.scale.set(rw, parapetH, pThick);
        dummy.updateMatrix();
        parapetWallMesh.setMatrixAt(parapetCount++, dummy.matrix);

        dummy.position.set(b.x, roofY + parapetH * 0.5, b.z + rd * 0.5 - pThick * 0.5);
        dummy.scale.set(rw, parapetH, pThick);
        dummy.updateMatrix();
        parapetWallMesh.setMatrixAt(parapetCount++, dummy.matrix);

        dummy.position.set(b.x - rw * 0.5 + pThick * 0.5, roofY + parapetH * 0.5, b.z);
        dummy.scale.set(pThick, parapetH, rd - pThick * 2);
        dummy.updateMatrix();
        parapetWallMesh.setMatrixAt(parapetCount++, dummy.matrix);

        dummy.position.set(b.x + rw * 0.5 - pThick * 0.5, roofY + parapetH * 0.5, b.z);
        dummy.scale.set(pThick, parapetH, rd - pThick * 2);
        dummy.updateMatrix();
        parapetWallMesh.setMatrixAt(parapetCount++, dummy.matrix);

        // Rooftop mechanical stairwell penthouse bulkhead
        const phW = Math.min(5.2, rw * 0.34);
        const phD = Math.min(4.8, rd * 0.32);
        const phH = 2.2 + (i % 3) * 0.55;
        dummy.position.set(b.x - rw * 0.18, roofY + phH * 0.5 + 0.2, b.z - rd * 0.14);
        dummy.scale.set(phW, phH, phD);
        dummy.updateMatrix();
        mechMesh.setMatrixAt(mechCount++, dummy.matrix);

        // Twin galvanized HVAC rooftop chiller units
        dummy.position.set(b.x + rw * 0.20, roofY + 0.85, b.z + rd * 0.14);
        dummy.scale.set(Math.min(2.6, rw * 0.20), 1.35, Math.min(2.2, rd * 0.18));
        dummy.updateMatrix();
        hvacMesh.setMatrixAt(hvacCount++, dummy.matrix);

        dummy.position.set(b.x + rw * 0.20, roofY + 0.72, b.z - rd * 0.18);
        dummy.scale.set(Math.min(2.0, rw * 0.16), 1.1, Math.min(1.8, rd * 0.15));
        dummy.updateMatrix();
        hvacMesh.setMatrixAt(hvacCount++, dummy.matrix);
      }
    } else {
      dummy.position.set(b.x, b.baseY + podiumH + mainH * 0.5, b.z);
      dummy.scale.set(b.width * 0.9, mainH, b.depth * 0.9);
      dummy.updateMatrix();
      glassShaftMesh.setMatrixAt(glassCount, dummy.matrix);
      glassShaftMesh.setColorAt(glassCount, color.setHex(glassPalette[i % glassPalette.length]));
      glassCount++;

      if (crownH > 0) {
        dummy.position.set(b.x, b.baseY + podiumH + mainH + crownH * 0.5, b.z);
        dummy.scale.set(b.width * 0.72, crownH, b.depth * 0.72);
        dummy.updateMatrix();
        crownMesh.setMatrixAt(crownCount, dummy.matrix);
        crownMesh.setColorAt(crownCount, color.setHex(glassPalette[(i + 1) % glassPalette.length]));
        crownCount++;
      }

      const topY = b.baseY + effectiveH;
      dummy.position.set(b.x, topY + 1.6, b.z);
      dummy.scale.set(b.width * 0.48, 3.2, b.depth * 0.48);
      dummy.updateMatrix();
      mechMesh.setMatrixAt(mechCount++, dummy.matrix);

      if (b.style === 'spire') {
        const spireH = 16;
        dummy.position.set(b.x, topY + 3.2 + spireH * 0.5, b.z);
        dummy.scale.set(1, spireH, 1);
        dummy.updateMatrix();
        spireMesh.setMatrixAt(spireCount++, dummy.matrix);

        dummy.position.set(b.x, topY + 3.2 + spireH + 0.4, b.z);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        beaconMesh.setMatrixAt(beaconCount++, dummy.matrix);
      }
    }

    // 5. Glowing Vertical Street-Facing Shop Signboards (Kanban blades protruding onto the boulevard)
    const signH = Math.min(7.8, Math.max(4.2, shaftH * 0.45));
    const signY = b.baseY + podiumH + 1.4 + signH * 0.5;
    const faceX = Math.abs(b.x) < Math.abs(b.z);
    const sx = faceX ? b.x + signDirX * (b.width * 0.5 + 0.85) : b.x + signDirX * (b.width * 0.34);
    const sz = faceX ? b.z + signDirZ * (b.depth * 0.34) : b.z + signDirZ * (b.depth * 0.5 + 0.85);
    const sw = faceX ? 1.05 : 0.32;
    const sd = faceX ? 0.32 : 1.05;

    dummy.position.set(sx, signY, sz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(sw + 0.16, signH + 0.24, sd + 0.16);
    dummy.updateMatrix();
    signFrameMesh.setMatrixAt(sfIdx++, dummy.matrix);

    dummy.position.set(
      faceX ? b.x + signDirX * (b.width * 0.5 + 0.72) : b.x - signDirX * (b.width * 0.32),
      b.baseY + podiumH + 2.6,
      faceX ? b.z - signDirZ * (b.depth * 0.32) : b.z + signDirZ * (b.depth * 0.5 + 0.72)
    );
    dummy.scale.set(sw * 0.85 + 0.12, 3.6, sd * 0.85 + 0.12);
    dummy.updateMatrix();
    signFrameMesh.setMatrixAt(sfIdx++, dummy.matrix);

    const signBucket = i % 3;
    dummy.position.set(sx, signY, sz);
    dummy.scale.set(sw, signH, sd);
    dummy.updateMatrix();
    if (signBucket === 0) signWarmMesh.setMatrixAt(signWarmCount++, dummy.matrix);
    else if (signBucket === 1) signCrimsonMesh.setMatrixAt(signCrimsonCount++, dummy.matrix);
    else signJadeMesh.setMatrixAt(signJadeCount++, dummy.matrix);
  }

  // Exact packed instance counts eliminate wasted zero-scale vertex & shadow-pass draws
  midriseShaftMesh.count = midriseCount;
  glassShaftMesh.count = glassCount;
  crownMesh.count = crownCount;
  pitchedRoofMesh.count = pitchedCount;
  parapetWallMesh.count = parapetCount;
  flatRoofSlabMesh.count = flatRoofCount;
  hvacMesh.count = hvacCount;
  mechMesh.count = mechCount;
  spireMesh.count = spireCount;
  beaconMesh.count = beaconCount;
  awningMesh.count = awIdx;
  signFrameMesh.count = sfIdx;
  signWarmMesh.count = signWarmCount;
  signCrimsonMesh.count = signCrimsonCount;
  signJadeMesh.count = signJadeCount;

  for (const m of [
    podiumMesh,
    midriseShaftMesh,
    glassShaftMesh,
    crownMesh,
    pitchedRoofMesh,
    parapetWallMesh,
    hvacMesh,
    mechMesh,
  ]) {
    m.castShadow = !isSoftwareGl;
    m.receiveShadow = !isSoftwareGl;
  }
  flatRoofSlabMesh.receiveShadow = !isSoftwareGl;
  lowerEaveMesh.castShadow = false;
  lowerEaveMesh.receiveShadow = !isSoftwareGl;

  for (const m of [
    podiumMesh,
    lowerEaveMesh,
    midriseShaftMesh,
    glassShaftMesh,
    crownMesh,
    pitchedRoofMesh,
    parapetWallMesh,
    flatRoofSlabMesh,
    hvacMesh,
    mechMesh,
    spireMesh,
    beaconMesh,
    awningMesh,
    signFrameMesh,
    signWarmMesh,
    signCrimsonMesh,
    signJadeMesh,
  ]) {
    m.visible = m.count > 0;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.computeBoundingSphere();
    cityParent.add(m);
  }

  // 3b. Forza Coastal Town Street Life: Festival Boulevard Archways, Hanging Warm Lanterns, Granite Sidewalk Planters & Blooming Street Trees!
  {
    const archSteelMat = new THREE.MeshStandardMaterial({
      color: 0x262c36,
      roughness: 0.46,
      metalness: 0.7,
    });
    const lanternGlowMat = registerGlowMat(0xffc966, 0xffe29a, 0xffbe55);
    const lanternCapMat = new THREE.MeshStandardMaterial({ color: 0x241d1a, roughness: 0.72 });
    const bollardMat = new THREE.MeshStandardMaterial({
      color: 0x2b313a,
      roughness: 0.44,
      metalness: 0.74,
    });

    // Two Iconic Forza Pacific Bay Festival Archways spanning Pacific Blvd (z = -58 & z = +58, clearance = 8.6m!)
    const archConfigs: Array<{ z: number; title: string; sub: string }> = [
      { z: -58, title: 'PACIFIC BAY', sub: 'HORIZON COASTAL DISTRICT' },
      { z: 58, title: 'SAKURA PROMENADE', sub: 'DOWNTOWN  •  EMERALD LAGOON' },
    ];
    for (const ac of archConfigs) {
      const ay = getOpenWorldTerrainHeight(0, ac.z) + OPEN_WORLD_ROAD_LIFT;
      const archGroup = new THREE.Group();

      // Twin tapered architectural steel & cedar truss columns outside curbs (x = ±12.8)
      for (const side of [-1, 1]) {
        const col = new THREE.Mesh(new THREE.BoxGeometry(0.65, 10.6, 0.75), archSteelMat);
        col.position.set(side * 12.8, ay + 5.1, ac.z);
        col.castShadow = !isSoftwareGl;
        col.receiveShadow = !isSoftwareGl;
        archGroup.add(col);
        const timberTrim = new THREE.Mesh(new THREE.BoxGeometry(0.76, 8.8, 0.24), cedarTrimMat);
        timberTrim.position.set(side * 12.8, ay + 4.4, ac.z);
        timberTrim.castShadow = !isSoftwareGl;
        archGroup.add(timberTrim);
      }
      // Overhead twin crossbeam + rich Forza coastal festival banner board
      const topBeam = new THREE.Mesh(new THREE.BoxGeometry(26.8, 0.55, 0.65), archSteelMat);
      topBeam.position.set(0, ay + 10.2, ac.z);
      topBeam.castShadow = !isSoftwareGl;
      archGroup.add(topBeam);

      const bannerTex = createFestivalArchBannerTexture(ac.title, ac.sub);
      const bannerMat = new THREE.MeshStandardMaterial({
        map: bannerTex,
        roughness: 0.58,
        metalness: 0.14,
      });
      const bannerBoard = new THREE.Mesh(new THREE.BoxGeometry(21.4, 2.05, 0.24), bannerMat);
      bannerBoard.position.set(0, ay + 9.4, ac.z);
      bannerBoard.castShadow = !isSoftwareGl;
      archGroup.add(bannerBoard);

      // Hanging warm festival lanterns across the underside of the archway!
      for (let lx = -9.6; lx <= 9.6; lx += 2.4) {
        const drop = 0.25 + (1 - Math.abs(lx) / 10.5) * 0.42;
        const orb = new THREE.Mesh(new THREE.SphereGeometry(0.26, 8, 8), lanternGlowMat);
        orb.scale.set(0.88, 1.28, 0.88);
        orb.position.set(lx, ay + 8.15 - drop, ac.z);
        archGroup.add(orb);
      }
      cityParent.add(archGroup);
    }

    // Warm Hanging Sidewalk Chochin Lanterns + Granite Street Planters + Blooming Town Sakura Trees + Sidewalk Bollards
    const planterSpots: Array<{ x: number; z: number; isSakura: boolean }> = [];
    const lanternSpots: Array<{ x: number; z: number }> = [];
    const bollardSpots: Array<{ x: number; z: number }> = [];

    for (let z = -126; z <= 126; z += 18) {
      if (Math.abs(z) < 22 || Math.abs(Math.abs(z) - 58) < 10 || Math.abs(Math.abs(z) - 115) < 16) continue;
      for (const side of [-1, 1]) {
        planterSpots.push({ x: side * 14.3, z, isSakura: ((Math.abs(z) / 18) | 0) % 2 === 0 });
        lanternSpots.push({ x: side * 12.6, z: z + 7 });
        bollardSpots.push({ x: side * 11.4, z: z - 4 });
        bollardSpots.push({ x: side * 11.4, z: z + 4 });
      }
    }
    for (let x = -124; x <= 124; x += 22) {
      if (Math.abs(x) < 22 || Math.abs(Math.abs(x) - 115) < 16) continue;
      for (const side of [-1, 1]) {
        planterSpots.push({ x, z: side * 14.3, isSakura: ((Math.abs(x) / 22) | 0) % 2 === 1 });
        lanternSpots.push({ x: x + 8, z: side * 12.6 });
      }
    }

    // 3D Raised Concrete Planter Curb Rims + Cast-Iron Slotted Metal Tree Grates + Sculpted Multi-Branch Street Trees!
    const planterCurbMat = new THREE.MeshStandardMaterial({
      color: 0xbcb8ae,
      map: sharedCurbTex,
      roughness: 0.84,
      metalness: 0.04,
      envMapIntensity: 0.28,
    });
    const treeGrateMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: sharedTreeGrateTex,
      roughness: 0.48,
      metalness: 0.72,
      envMapIntensity: 0.75,
    });
    const planterRimMesh = new THREE.InstancedMesh(unitBox, planterCurbMat, planterSpots.length * 4);
    const treeGrateGeo = new THREE.BoxGeometry(2.04, 0.06, 2.04);
    const treeGrateMesh = new THREE.InstancedMesh(treeGrateGeo, treeGrateMat, planterSpots.length);

    const townBarkMat = new THREE.MeshStandardMaterial({
      color: 0x9c8b7a,
      vertexColors: true,
      map: sharedBarkTex,
      bumpMap: textures.cliffBump,
      bumpScale: 0.2,
      roughness: 0.92,
      metalness: 0.02,
    });
    const townTrunkMesh = new THREE.InstancedMesh(sharedTownTrunkGeo, townBarkMat, planterSpots.length);

    // Reuse the shared swaying backlit sakura botanical canopy material + matching dappled customDepthMaterial!
    const townCrownGeo = createBotanicalCanopyGeo(3.7, 3.3, 7);
    const townCrownMesh = new THREE.InstancedMesh(townCrownGeo, sharedSakuraBlossomMat, planterSpots.length);
    townCrownMesh.customDepthMaterial = sharedTownSakuraDepthMat;

    let rimIdx = 0;
    const rimSize = 2.48;
    const rimThick = 0.24;
    const rimH = 0.34;
    for (let i = 0; i < planterSpots.length; i++) {
      const ps = planterSpots[i];
      const py = getOpenWorldTerrainHeight(ps.x, ps.z) + OPEN_WORLD_ROAD_LIFT + 0.14;

      // 4 raised concrete curb rim walls framing the recessed cast-iron tree grate
      dummy.rotation.set(0, 0, 0);
      dummy.position.set(ps.x, py + rimH * 0.5, ps.z - rimSize * 0.5 + rimThick * 0.5);
      dummy.scale.set(rimSize, rimH, rimThick);
      dummy.updateMatrix();
      planterRimMesh.setMatrixAt(rimIdx++, dummy.matrix);

      dummy.position.set(ps.x, py + rimH * 0.5, ps.z + rimSize * 0.5 - rimThick * 0.5);
      dummy.scale.set(rimSize, rimH, rimThick);
      dummy.updateMatrix();
      planterRimMesh.setMatrixAt(rimIdx++, dummy.matrix);

      dummy.position.set(ps.x - rimSize * 0.5 + rimThick * 0.5, py + rimH * 0.5, ps.z);
      dummy.scale.set(rimThick, rimH, rimSize - rimThick * 2);
      dummy.updateMatrix();
      planterRimMesh.setMatrixAt(rimIdx++, dummy.matrix);

      dummy.position.set(ps.x + rimSize * 0.5 - rimThick * 0.5, py + rimH * 0.5, ps.z);
      dummy.scale.set(rimThick, rimH, rimSize - rimThick * 2);
      dummy.updateMatrix();
      planterRimMesh.setMatrixAt(rimIdx++, dummy.matrix);

      // Slotted cast-iron square metal tree grate seated cleanly inside the raised concrete rim
      dummy.position.set(ps.x, py + 0.18, ps.z);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      treeGrateMesh.setMatrixAt(i, dummy.matrix);

      const sc = 0.92 + (i % 4) * 0.09;
      const leanX = Math.sin(i * 1.9 + ps.z * 0.1) * 0.08;
      const leanZ = Math.cos(i * 2.2 + ps.x * 0.1) * 0.08;
      dummy.position.set(ps.x, py + 0.22, ps.z);
      dummy.rotation.set(leanX, i * 1.15, leanZ, 'YXZ');
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      townTrunkMesh.setMatrixAt(i, dummy.matrix);

      dummy.position.set(ps.x, py + 0.22 + 4.25 * sc, ps.z);
      dummy.rotation.set(0, i * 1.75, 0);
      dummy.scale.set(sc * 1.15, sc * 0.95, sc * 1.15);
      dummy.updateMatrix();
      townCrownMesh.setMatrixAt(i, dummy.matrix);
      townCrownMesh.setColorAt(
        i,
        color.setHex(ps.isSakura ? (i % 4 === 0 ? 0xffd8ea : 0xf6c2dc) : i % 3 === 0 ? 0xd98a3c : 0x5c803b)
      );
    }

    // Hanging Sidewalk Lantern Posts
    const lPostGeo = new THREE.CylinderGeometry(0.06, 0.09, 4.6, 6);
    lPostGeo.translate(0, 2.3, 0);
    const lOrbGeo = new THREE.SphereGeometry(0.24, 8, 8);
    const lCapGeo = new THREE.CylinderGeometry(0.18, 0.22, 0.08, 8);
    const lPostMesh = new THREE.InstancedMesh(lPostGeo, bollardMat, lanternSpots.length);
    const lOrbMesh = new THREE.InstancedMesh(lOrbGeo, lanternGlowMat, lanternSpots.length);
    const lCapMesh = new THREE.InstancedMesh(lCapGeo, lanternCapMat, lanternSpots.length);

    for (let i = 0; i < lanternSpots.length; i++) {
      const ls = lanternSpots[i];
      const ly = getOpenWorldTerrainHeight(ls.x, ls.z) + OPEN_WORLD_ROAD_LIFT;
      dummy.position.set(ls.x, ly, ls.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      lPostMesh.setMatrixAt(i, dummy.matrix);

      dummy.position.set(ls.x, ly + 4.55, ls.z);
      dummy.scale.set(0.88, 1.35, 0.88);
      dummy.updateMatrix();
      lOrbMesh.setMatrixAt(i, dummy.matrix);

      dummy.position.set(ls.x, ly + 4.88, ls.z);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      lCapMesh.setMatrixAt(i, dummy.matrix);
    }

    // Cast-iron sidewalk bollards
    const bollardGeo = new THREE.CylinderGeometry(0.09, 0.11, 0.92, 8);
    bollardGeo.translate(0, 0.46, 0);
    const bollardMesh = new THREE.InstancedMesh(bollardGeo, bollardMat, bollardSpots.length);
    for (let i = 0; i < bollardSpots.length; i++) {
      const bs = bollardSpots[i];
      const by = getOpenWorldTerrainHeight(bs.x, bs.z) + OPEN_WORLD_ROAD_LIFT;
      dummy.position.set(bs.x, by, bs.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      bollardMesh.setMatrixAt(i, dummy.matrix);
    }

    if (!isSoftwareGl) {
      planterRimMesh.castShadow = true;
      planterRimMesh.receiveShadow = true;
      treeGrateMesh.receiveShadow = true;
      townTrunkMesh.castShadow = true;
      townTrunkMesh.receiveShadow = true;
      townCrownMesh.castShadow = true;
      lPostMesh.castShadow = true;
      bollardMesh.castShadow = true;
    }

    for (const m of [
      planterRimMesh,
      treeGrateMesh,
      townTrunkMesh,
      townCrownMesh,
      lPostMesh,
      lOrbMesh,
      lCapMesh,
      bollardMesh,
    ]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      m.computeBoundingSphere();
      cityParent.add(m);
    }
  }

  // 4. Downtown Boulevard Cantilevered Streetlamps + Major Crosswalk Intersection Traffic-Light Poles
  const lampLocs: Array<{ x: number; z: number; yaw: number }> = [];
  for (let z = -140; z <= 144; z += 26) {
    if (Math.abs(z) < 17 || Math.abs(Math.abs(z) - 115) < 16) continue;
    lampLocs.push({ x: -12.6, z, yaw: Math.PI * 0.5 });
    lampLocs.push({ x: 12.6, z, yaw: -Math.PI * 0.5 });
  }
  for (let x = -140; x <= 140; x += 28) {
    if (Math.abs(x) < 18 || Math.abs(Math.abs(x) - 115) < 16) continue;
    lampLocs.push({ x, z: -12.0, yaw: 0 });
    lampLocs.push({ x, z: 12.0, yaw: Math.PI });
  }

  const lampSteelMat = new THREE.MeshStandardMaterial({
    color: 0x2e3644,
    metalness: 0.74,
    roughness: 0.34,
    envMapIntensity: 0.85,
  });
  const lampHeadMat = new THREE.MeshStandardMaterial({
    color: 0x1e2228,
    emissive: new THREE.Color(0xffcf82),
    emissiveIntensity: 2.3,
    roughness: 0.25,
    metalness: 0.2,
  });
  const poleGeo = new THREE.CylinderGeometry(0.10, 0.16, 8.2, 6);
  const armGeo = new THREE.BoxGeometry(0.14, 0.14, 2.8);
  const headGeo = new THREE.BoxGeometry(0.42, 0.12, 1.02);

  const poles = new THREE.InstancedMesh(poleGeo, lampSteelMat, lampLocs.length);
  const arms = new THREE.InstancedMesh(armGeo, lampSteelMat, lampLocs.length);
  const heads = new THREE.InstancedMesh(headGeo, lampHeadMat, lampLocs.length);

  for (let i = 0; i < lampLocs.length; i++) {
    const l = lampLocs[i];
    const ly = getOpenWorldTerrainHeight(l.x, l.z) + OPEN_WORLD_ROAD_LIFT;
    dummy.position.set(l.x, ly + 4.1, l.z);
    dummy.rotation.set(0, l.yaw, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    poles.setMatrixAt(i, dummy.matrix);

    const dx = Math.sin(l.yaw) * 1.3;
    const dz = Math.cos(l.yaw) * 1.3;
    dummy.position.set(l.x + dx, ly + 8.15, l.z + dz);
    dummy.updateMatrix();
    arms.setMatrixAt(i, dummy.matrix);

    dummy.position.set(l.x + dx * 1.7, ly + 8.02, l.z + dz * 1.7);
    dummy.updateMatrix();
    heads.setMatrixAt(i, dummy.matrix);
  }
  poles.castShadow = !isSoftwareGl;
  poles.receiveShadow = !isSoftwareGl;
  arms.castShadow = !isSoftwareGl;
  for (const m of [poles, arms, heads]) {
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
    cityParent.add(m);
  }

  // 4a. Zero-Lag Additive Warm-Amber Streetlight Ground Pools + Vibrant Neon Storefront Signs (Night Festival!)
  {
    const poolGeo = new THREE.PlaneGeometry(14.5, 14.5);
    poolGeo.rotateX(-Math.PI / 2);
    const poolMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      uniforms: {
        uNightMix: waterUniforms.uNightMix,
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uNightMix;
        varying vec2 vUv;
        void main() {
          float strength = smoothstep(0.15, 0.95, uNightMix);
          if (strength <= 0.01) discard;
          vec2 c = vUv * 2.0 - 1.0;
          float r2 = dot(c, c);
          if (r2 > 1.0) discard;
          float falloff = pow(1.0 - r2, 2.0);
          vec3 col = vec3(1.0, 0.62, 0.20) * falloff * 0.72 * strength;
          gl_FragColor = vec4(col, falloff * 0.72 * strength);
        }
      `,
    });
    const poolMesh = new THREE.InstancedMesh(poolGeo, poolMat, lampLocs.length);
    for (let i = 0; i < lampLocs.length; i++) {
      const l = lampLocs[i];
      const dx = Math.sin(l.yaw) * 3.1;
      const dz = Math.cos(l.yaw) * 3.1;
      const px = l.x + dx;
      const pz = l.z + dz;
      const py = getOpenWorldTerrainHeight(px, pz) + OPEN_WORLD_ROAD_LIFT + 0.075;
      dummy.position.set(px, py, pz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poolMesh.setMatrixAt(i, dummy.matrix);
    }
    poolMesh.instanceMatrix.needsUpdate = true;
    poolMesh.computeBoundingSphere();
    poolMesh.renderOrder = 3;
    cityParent.add(poolMesh);

    // Vibrant HDR Neon Storefront Signs along Downtown boulevards (magenta, cyan, warm amber — zero PointLights!)
    const neonColors = [0xff1e9c, 0x00eeff, 0xff7b1c];
    const signGeo = new THREE.BoxGeometry(0.16, 0.92, 4.4);
    for (let cIdx = 0; cIdx < neonColors.length; cIdx++) {
      const signMat = new THREE.MeshStandardMaterial({
        color: 0x090b10,
        emissive: new THREE.Color(neonColors[cIdx]),
        emissiveIntensity: 3.4,
        roughness: 0.22,
        metalness: 0.15,
      });
      registerFacadeMat(signMat);
      const signSpots: Array<{ x: number; y: number; z: number; yaw: number }> = [];
      for (let i = cIdx; i < lampLocs.length; i += neonColors.length) {
        const l = lampLocs[i];
        const outX = -Math.sin(l.yaw) * 3.8;
        const outZ = -Math.cos(l.yaw) * 3.8;
        const sx = l.x + outX;
        const sz = l.z + outZ;
        const sy = getOpenWorldTerrainHeight(sx, sz) + OPEN_WORLD_ROAD_LIFT + 4.35;
        signSpots.push({ x: sx, y: sy, z: sz, yaw: l.yaw });
      }
      if (signSpots.length > 0) {
        const signInst = new THREE.InstancedMesh(signGeo, signMat, signSpots.length);
        for (let j = 0; j < signSpots.length; j++) {
          const sp = signSpots[j];
          dummy.position.set(sp.x, sp.y, sp.z);
          dummy.rotation.set(0, sp.yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          signInst.setMatrixAt(j, dummy.matrix);
        }
        signInst.instanceMatrix.needsUpdate = true;
        signInst.computeBoundingSphere();
        cityParent.add(signInst);
      }
    }
  }

  // 4b. Cantilevered Intersection Traffic-Light Poles at all major Downtown crosswalk intersections
  {
    const signalHousingMat = new THREE.MeshStandardMaterial({
      color: 0x1b1f25,
      roughness: 0.42,
      metalness: 0.52,
    });
    const greenLensMat = new THREE.MeshStandardMaterial({
      color: 0x04120a,
      emissive: new THREE.Color(0x00ff78),
      emissiveIntensity: 3.4,
      roughness: 0.2,
    });
    const amberLensMat = new THREE.MeshStandardMaterial({
      color: 0x120a00,
      emissive: new THREE.Color(0xffaa00),
      emissiveIntensity: 2.6,
      roughness: 0.2,
    });
    const redLensMat = new THREE.MeshStandardMaterial({
      color: 0x140202,
      emissive: new THREE.Color(0xff1428),
      emissiveIntensity: 3.4,
      roughness: 0.2,
    });

    interface SignalPoleSpec {
      x: number;
      z: number;
      armYaw: number;
      isGreen: boolean;
    }
    const signalSpecs: SignalPoleSpec[] = [];
    const majorCrossings: Array<[number, number, number]> = [
      [0, 0, 13.4],
      [0, 115, 12.6],
      [0, -115, 12.6],
      [115, 0, 12.6],
      [-115, 0, 12.6],
      [115, 115, 12.4],
      [-115, 115, 12.4],
      [115, -115, 12.4],
      [-115, -115, 12.4],
    ];
    for (const [ix, iz, off] of majorCrossings) {
      // 2 opposing cantilevered mast poles per intersection (arms overhang approaching lanes cleanly at y = 6.9m)
      signalSpecs.push({ x: ix + off, z: iz + off, armYaw: -Math.PI * 0.5, isGreen: true });
      signalSpecs.push({ x: ix - off, z: iz - off, armYaw: Math.PI * 0.5, isGreen: true });
      signalSpecs.push({ x: ix + off, z: iz - off, armYaw: 0, isGreen: false });
      signalSpecs.push({ x: ix - off, z: iz + off, armYaw: Math.PI, isGreen: false });
    }

    const sCount = signalSpecs.length;
    const tlPoleGeo = new THREE.CylinderGeometry(0.14, 0.21, 7.6, 8);
    const tlArmGeo = new THREE.CylinderGeometry(0.08, 0.13, 6.8, 6);
    tlArmGeo.rotateX(Math.PI * 0.5);
    const tlBoxGeo = new THREE.BoxGeometry(0.46, 1.32, 0.38);
    const tlLensGeo = new THREE.SphereGeometry(0.13, 8, 8);

    const tlPoles = new THREE.InstancedMesh(tlPoleGeo, lampSteelMat, sCount);
    const tlArms = new THREE.InstancedMesh(tlArmGeo, lampSteelMat, sCount);
    const tlBoxes = new THREE.InstancedMesh(tlBoxGeo, signalHousingMat, sCount * 2);
    const tlGreen = new THREE.InstancedMesh(tlLensGeo, greenLensMat, sCount * 2);
    const tlRed = new THREE.InstancedMesh(tlLensGeo, redLensMat, sCount * 2);
    const tlAmber = new THREE.InstancedMesh(tlLensGeo, amberLensMat, sCount);

    let boxIdx = 0;
    let greenIdx = 0;
    let redIdx = 0;
    let amberIdx = 0;

    for (let i = 0; i < sCount; i++) {
      const sp = signalSpecs[i];
      const sy = getOpenWorldTerrainHeight(sp.x, sp.z) + OPEN_WORLD_ROAD_LIFT;
      dummy.position.set(sp.x, sy + 3.8, sp.z);
      dummy.rotation.set(0, sp.armYaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      tlPoles.setMatrixAt(i, dummy.matrix);

      const dirX = Math.sin(sp.armYaw);
      const dirZ = Math.cos(sp.armYaw);
      dummy.position.set(sp.x + dirX * 3.3, sy + 7.15, sp.z + dirZ * 3.3);
      dummy.rotation.set(0, sp.armYaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      tlArms.setMatrixAt(i, dummy.matrix);

      // Twin hanging 3-light signal heads mounted along the cantilever arm
      for (const distAlong of [3.2, 5.7]) {
        const bx = sp.x + dirX * distAlong;
        const bz = sp.z + dirZ * distAlong;
        const by = sy + 6.42;
        dummy.position.set(bx, by, bz);
        dummy.rotation.set(0, sp.armYaw, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        tlBoxes.setMatrixAt(boxIdx++, dummy.matrix);

        if (sp.isGreen) {
          dummy.position.set(bx, by - 0.36, bz);
          dummy.updateMatrix();
          tlGreen.setMatrixAt(greenIdx++, dummy.matrix);
        } else {
          dummy.position.set(bx, by + 0.36, bz);
          dummy.updateMatrix();
          tlRed.setMatrixAt(redIdx++, dummy.matrix);
        }
      }
      // Subtle amber pedestrian/caution lens on mast
      if (i % 2 === 0) {
        dummy.position.set(sp.x + dirX * 1.2, sy + 6.42, sp.z + dirZ * 1.2);
        dummy.rotation.set(0, sp.armYaw, 0);
        dummy.scale.setScalar(0.82);
        dummy.updateMatrix();
        tlAmber.setMatrixAt(amberIdx++, dummy.matrix);
      }
    }

    tlBoxes.count = boxIdx;
    tlGreen.count = greenIdx;
    tlRed.count = redIdx;
    tlAmber.count = amberIdx;

    tlPoles.castShadow = !isSoftwareGl;
    tlPoles.receiveShadow = !isSoftwareGl;
    tlArms.castShadow = !isSoftwareGl;
    tlBoxes.castShadow = !isSoftwareGl;

    for (const m of [tlPoles, tlArms, tlBoxes, tlGreen, tlRed, tlAmber]) {
      m.visible = m.count > 0;
      m.instanceMatrix.needsUpdate = true;
      m.computeBoundingSphere();
      cityParent.add(m);
    }
  }
  }; // end buildDowntownCityChunk

  streamer.registerChunk({
    id: 'chunk_city_town',
    cx: 0,
    cz: 0,
    radius: 165,
    loadDist: 235,
    unloadDist: 300,
    build: () => {
      const chunkGroup = new THREE.Group();
      chunkGroup.name = 'chunk_city_town';
      buildDowntownCityChunk(chunkGroup);
      if (atmosUniforms) applyAtmosFogToGroup(chunkGroup, atmosUniforms);
      parent.add(chunkGroup);
      chunkLoadedHook?.(chunkGroup);
      return chunkGroup;
    },
    dispose: (chunkGroup) => {
      chunkDisposedHook?.(chunkGroup);
      disposeChunkGroup(chunkGroup);
    },
  });

  const portalSteelMat = new THREE.MeshStandardMaterial({
    color: 0x384152,
    metalness: 0.72,
    roughness: 0.34,
  });
  const portalJadeMat = registerGlowMat(0x38d9c8, 0x2c8a86, 0x3ac2b4);

  const portals: Array<{ x: number; z: number; yaw: number; title: string; sub: string; badge: string }> = [
    { x: 0, z: 30, yaw: 0, title: 'EMERALD JUNGLE PASS', sub: 'NORTH CANYON · LAGOON & HIGHLANDS', badge: 'N1' },
    { x: 0, z: 162, yaw: 0, title: 'RAINFOREST CANYON', sub: 'WINDING TERRAIN · WATCH CLIFFS', badge: 'J2' },
    { x: 152, z: 0, yaw: Math.PI * 0.5, title: 'CRYSTAL RIVER BRIDGE', sub: 'HIGHLAND PEAKS · WATERFRONT OVERLOOK', badge: 'E3' },
    { x: 0, z: -158, yaw: Math.PI, title: 'GOLDEN COAST HARBOR', sub: 'OCEAN ESPLANADE · DRIFT PLAZA', badge: 'S4' },
  ];
  for (const pt of portals) {
    const py = getOpenWorldTerrainHeight(pt.x, pt.z);
    const pg = new THREE.Group();
    pg.position.set(pt.x, py, pt.z);
    pg.rotation.y = pt.yaw;

    const span = 24.5;
    const h = 10.6;
    const leftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.75, h, 0.9), portalSteelMat);
    leftLeg.position.set(-span * 0.5, h * 0.5, 0);
    const rightLeg = leftLeg.clone();
    rightLeg.position.x = span * 0.5;
    const truss = new THREE.Mesh(new THREE.BoxGeometry(span + 1.2, 0.55, 0.8), portalSteelMat);
    truss.position.set(0, h - 0.5, 0);

    const signTex = createPortalBannerTexture(pt.title, pt.sub, pt.badge);
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex,
      roughness: 0.48,
      metalness: 0.1,
    });
    const signBoardFront = new THREE.Mesh(new THREE.BoxGeometry(13.8, 3.2, 0.22), signMat);
    signBoardFront.position.set(0, h - 0.5, -0.56);
    const signBoardBack = new THREE.Mesh(new THREE.BoxGeometry(13.8, 3.2, 0.22), signMat);
    signBoardBack.position.set(0, h - 0.5, 0.56);

    const trimLine = new THREE.Mesh(new THREE.BoxGeometry(span - 0.5, 0.14, 0.9), portalJadeMat);
    trimLine.position.set(0, h - 2.32, 0);

    pg.add(leftLeg, rightLeg, truss, signBoardFront, signBoardBack, trimLine);
    parent.add(pg);
  }

  // 5. Lush Tropical Rainforest Trees (with procedural jungleLeafMap!), Overhanging Lagoon Palms, Ferns & River Stones
  const rand = seededRand(847291);
  const jungleTrees: Array<{ x: number; y: number; z: number; scale: number; yaw: number; hue: number }> = [];
  const palmSpots: Array<{ x: number; y: number; z: number; scale: number; yaw: number }> = [];
  const fernSpots: Array<{ x: number; y: number; z: number; scale: number; yaw: number }> = [];
  const boulderSpots: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; yaw: number; isHighland: boolean }> = [];

  for (let attempt = 0; attempt < 1300; attempt++) {
    const x = (rand() - 0.5) * 980;
    const z = (rand() - 0.5) * 980;
    const r = Math.hypot(x, z);
    if (r > 468) continue;

    const biome = getOpenWorldBiome(x, z);
    if (biome === 'city') continue;

    const water = getLagoonWaterInfo(x, z);
    if (water.inWater && water.depth > 0.15) continue; // Keep trees out of deep water!

    const road = getOpenWorldRoadProximity(x, z);
    if (road.dist < road.halfWidth + 5.8) continue;
    if (isNearOpenWorldJumpRampCorridor(x, z)) continue;

    const y = Math.min(getOpenWorldTerrainHeight(x, z), getOpenWorldVisualTerrainY(x, z));
    if (y < 3.6) continue;

    if (biome === 'jungle') {
      const roll = rand();
      if (roll < 0.55 && jungleTrees.length < 240) {
        jungleTrees.push({
          x,
          y,
          z,
          scale: 0.88 + rand() * 0.72,
          yaw: rand() * Math.PI * 2,
          hue: 0.27 + rand() * 0.08,
        });
      } else if (roll < 0.78 && palmSpots.length < 150) {
        palmSpots.push({ x, y, z, scale: 0.92 + rand() * 0.48, yaw: rand() * Math.PI * 2 });
      } else if (fernSpots.length < 210) {
        fernSpots.push({ x, y, z, scale: 0.85 + rand() * 0.65, yaw: rand() * Math.PI * 2 });
      }
    } else if (biome === 'lagoon') {
      // Lush Vice City palm groves, ferns & smooth mossy river rocks ringing the Crystal Lagoon & River!
      const roll = rand();
      if (roll < 0.45 && palmSpots.length < 175) {
        palmSpots.push({
          x,
          y,
          z,
          scale: 0.95 + rand() * 0.42,
          yaw: Math.atan2(LAGOON_CENTER_Z - z, LAGOON_CENTER_X - x), // Gently lean toward water!
        });
      } else if (roll < 0.78 && fernSpots.length < 220) {
        fernSpots.push({ x, y, z, scale: 0.9 + rand() * 0.55, yaw: rand() * Math.PI * 2 });
      } else if (boulderSpots.length < 105) {
        boulderSpots.push({
          x,
          y,
          z,
          sx: 1.4 + rand() * 2.4,
          sy: 0.8 + rand() * 1.4,
          sz: 1.4 + rand() * 2.4,
          yaw: rand() * Math.PI * 2,
          isHighland: false,
        });
      }
    } else if (biome === 'coast') {
      if (palmSpots.length < 185 && y > 4.2 && rand() < 0.55) {
        palmSpots.push({ x, y, z, scale: 0.92 + rand() * 0.36, yaw: rand() * Math.PI * 2 });
      }
    } else if (biome === 'highlands') {
      if (boulderSpots.length < 110 && road.dist > road.halfWidth + 12.0 && rand() < 0.4) {
        boulderSpots.push({
          x,
          y,
          z,
          sx: 2.0 + rand() * 4.4,
          sy: 1.4 + rand() * 3.4,
          sz: 2.0 + rand() * 4.4,
          yaw: rand() * Math.PI * 2,
          isHighland: true,
        });
      } else if (jungleTrees.length < 280 && rand() < 0.24 && y < 42) {
        // Forza Horizon 6 sunlit Autumn-Gold, Amber & Warm Olive Highland trees!
        jungleTrees.push({
          x,
          y,
          z,
          scale: 0.72 + rand() * 0.52,
          yaw: rand() * Math.PI * 2,
          hue: rand() < 0.58 ? 0.065 + rand() * 0.075 : 0.22 + rand() * 0.06,
        });
      }
    }
  }

  // Curated overhanging tropical palms & reeds right around the Emerald Lagoon Pond & Crystal Riverbanks!
  for (let i = 0; i < 24; i++) {
    const ang = (i / 24) * Math.PI * 2;
    const px = LAGOON_CENTER_X + Math.cos(ang) * 70;
    const pz = LAGOON_CENTER_Z + Math.sin(ang) * 59;
    const road = getOpenWorldRoadProximity(px, pz);
    if (road.dist < road.halfWidth + 4.5) continue;
    const py = getOpenWorldTerrainHeight(px, pz);
    if (py > LAGOON_WATER_Y + 0.15) {
      palmSpots.push({
        x: px,
        y: py,
        z: pz,
        scale: 1.04 + (i % 3) * 0.12,
        yaw: Math.atan2(LAGOON_CENTER_Z - pz, LAGOON_CENTER_X - px),
      });
      fernSpots.push({
        x: px - Math.cos(ang) * 4.5,
        y: getOpenWorldTerrainHeight(px - Math.cos(ang) * 4.5, pz - Math.sin(ang) * 4.5),
        z: pz - Math.sin(ang) * 4.5,
        scale: 1.15,
        yaw: ang,
      });
    }
  }
  for (let z = -180; z <= 120; z += 26) {
    const rcx = riverCenterX(z);
    for (const side of [-1, 1]) {
      const px = rcx + side * 23.5;
      const road = getOpenWorldRoadProximity(px, z);
      if (road.dist < road.halfWidth + 5.5) continue;
      const py = getOpenWorldTerrainHeight(px, z);
      if (py > getWaterSurfaceY(z) + 0.2) {
        palmSpots.push({
          x: px,
          y: py,
          z,
          scale: 0.98 + ((Math.abs(z) % 4) * 0.08),
          yaw: side > 0 ? Math.PI : 0,
        });
      }
    }
  }

  // Iconic palms lining Golden Coast Esplanade
  for (let z = -310; z <= -168; z += 26) {
    for (const side of [-1, 1]) {
      const px = side * 15.5;
      palmSpots.push({ x: px, y: getOpenWorldTerrainHeight(px, z), z, scale: 1.05, yaw: side > 0 ? 0.4 : 3.5 });
    }
  }

  // Dense towering Forza Horizon 5 rainforest cathedral trees, overhanging palms & tropical ferns flanking Jungle Canyon Pass!
  for (let z = 162; z <= 394; z += 11) {
    const cx = junglePassX(z);
    for (const side of [-1, 1]) {
      // Primary towering rainforest giant framing the upper road tunnel
      const tx = cx + side * (13.4 + (z % 5) * 0.9);
      if (!isNearOpenWorldJumpRampCorridor(tx, z, 4.5, 24)) {
        const ty = Math.min(getOpenWorldTerrainHeight(tx, z), getOpenWorldVisualTerrainY(tx, z));
        jungleTrees.push({
          x: tx,
          y: ty,
          z,
          scale: 1.24 + ((z * 13) % 10) * 0.052,
          yaw: (z * 0.37 + side * 0.9) % (Math.PI * 2),
          hue: 0.26 + ((z % 5) * 0.014),
        });
      }
      // Second dense deep-forest backing tier up the embankment crest
      if (z % 22 === 0) {
        const tx2 = cx + side * (22.0 + (z % 7));
        if (!isNearOpenWorldJumpRampCorridor(tx2, z + 4, 4.5, 24)) {
          jungleTrees.push({
            x: tx2,
            y: Math.min(getOpenWorldTerrainHeight(tx2, z + 4), getOpenWorldVisualTerrainY(tx2, z + 4)),
            z: z + 4,
            scale: 1.38 + ((z * 7) % 8) * 0.06,
            yaw: (z * 0.61) % (Math.PI * 2),
            hue: 0.25 + ((z % 4) * 0.015),
          });
        }
      }
      // Mid-story arching tropical palms & tree-ferns right on the embankment slopes
      if (z % 22 === 0 || (side < 0 && z % 22 === 11)) {
        const px = cx + side * (11.4 + (z % 3) * 0.7);
        if (!isNearOpenWorldJumpRampCorridor(px, z, 4.5, 24)) {
          palmSpots.push({
            x: px,
            y: Math.min(getOpenWorldTerrainHeight(px, z), getOpenWorldVisualTerrainY(px, z)),
            z,
            scale: 0.95 + ((z % 4) * 0.08),
            yaw: side > 0 ? 2.85 : -0.25,
          });
        }
      }
      // Lush broad-leaf jungle ferns spilling over the grassy road verge & ochre bank base
      const fx = cx + side * (10.4 + (z % 3) * 0.55);
      fernSpots.push({
        x: fx,
        y: Math.min(getOpenWorldTerrainHeight(fx, z), getOpenWorldVisualTerrainY(fx, z)),
        z,
        scale: 1.28 + (z % 3) * 0.14,
        yaw: z * 0.7 + side,
      });
    }
  }

  // Urban boulevard trees lining Downtown Pacific Blvd sidewalks (adds vibrant architectural street canopy!)
  for (let z = -126; z <= 126; z += 28) {
    if (Math.abs(z) < 18 || Math.abs(Math.abs(z) - 115) < 18) continue;
    for (const side of [-1, 1]) {
      const tx = side * 15.2;
      if (isNearOpenWorldJumpRampCorridor(tx, z, 4.5, 24)) continue;
      const ty = Math.min(getOpenWorldTerrainHeight(tx, z), getOpenWorldVisualTerrainY(tx, z));
      jungleTrees.push({
        x: tx,
        y: ty,
        z,
        scale: 0.72 + ((Math.abs(z) % 5) * 0.03),
        yaw: (z * 0.51 + side) % (Math.PI * 2),
        hue: 0.25 + ((Math.abs(z) % 4) * 0.014),
      });
    }
  }

  // Dense mountain forest across Emerald Jungle & Highland ridges (z = 190..400, x = -220..290) so hills never look bare!
  const hillRand = seededRand(55813);
  for (let i = 0; i < 235; i++) {
    const isLagoonBackdrop = i < 72;
    const hx = isLagoonBackdrop ? 55 + hillRand() * 225 : -205 + hillRand() * 340;
    const hz = isLagoonBackdrop ? 215 + hillRand() * 110 : 185 + hillRand() * 210;
    const w = getLagoonWaterInfo(hx, hz);
    const road = getOpenWorldRoadProximity(hx, hz);
    if ((!w.inWater || w.depth < 0.05) && road.dist > road.halfWidth + 4.8 && !isNearOpenWorldJumpRampCorridor(hx, hz)) {
      const hy = Math.min(getOpenWorldTerrainHeight(hx, hz), getOpenWorldVisualTerrainY(hx, hz));
      if (hy > 14.0) {
        jungleTrees.push({
          x: hx,
          y: hy,
          z: hz,
          scale: 0.94 + hillRand() * 0.72,
          yaw: hillRand() * Math.PI * 2,
          hue: hillRand() < 0.14 ? 0.09 + hillRand() * 0.04 : 0.22 + hillRand() * 0.08,
        });
      }
    }
  }

  // Pre-partition woodland colliders strictly by chunk Z-band with true 3D baseY & height
  // so unloaded chunks NEVER create invisible walls and airborne cars flying OVER trees/boulders sail cleanly overhead!
  const buildWoodlandCollidersForBand = (zMin: number, zMax: number): OpenWorldTreeCollider[] => {
    const out: OpenWorldTreeCollider[] = [];
    for (let i = 0; i < jungleTrees.length; i++) {
      const t = jungleTrees[i];
      if (t.z >= zMin && t.z < zMax) {
        out.push({
          x: t.x,
          z: t.z,
          radius: 0.42 * t.scale,
          baseY: t.y,
          height: 8.6 * t.scale,
        });
      }
    }
    for (let i = 0; i < palmSpots.length; i++) {
      const p = palmSpots[i];
      if (p.z >= zMin && p.z < zMax) {
        out.push({
          x: p.x,
          z: p.z,
          radius: 0.34 * p.scale,
          baseY: p.y,
          height: 9.8 * p.scale,
        });
      }
    }
    for (let i = 0; i < boulderSpots.length; i++) {
      const b = boulderSpots[i];
      if (b.z >= zMin && b.z < zMax) {
        // Tight sculpted rock radius + exact boulder height (flying over a low boulder NEVER hits an invisible sky pillar!)
        out.push({
          x: b.x,
          z: b.z,
          radius: Math.min(b.sx, b.sz) * 0.56,
          baseY: b.y,
          height: Math.max(0.8, b.sy * 0.92),
        });
      }
    }
    return out;
  };
  const northWoodlandColliders = buildWoodlandCollidersForBand(-15, 9999);
  const southWoodlandColliders = buildWoodlandCollidersForBand(-9999, -15);

  const allJungleTrees = jungleTrees;
  const allPalmSpots = palmSpots;
  const allFernSpots = fernSpots;
  const allBoulderSpots = boulderSpots;

  // Hoisted shared sculpted woodland trunk (flared root buttress + forked boughs + grounded root AO in 1 draw call!)
  const sharedTreeTrunkGeo = markShared(createSculptedTreeTrunkGeo());
  const sharedTreeTrunkMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0xb2a290,
      vertexColors: true,
      map: sharedBarkTex,
      bumpMap: textures.cliffBump,
      bumpScale: 0.24,
      roughness: 0.94,
      metalness: 0.02,
    })
  );

  // Optimized 9 + 7 card canopies + dedicated ground-hugging hemispherical mounded bush cluster!
  const sharedCanopyLowerGeo = markShared(createBotanicalCanopyGeo(7.1, 6.2, 9));
  const sharedCanopyUpperGeo = markShared(createBotanicalCanopyGeo(5.8, 5.2, 7));
  const sharedBushGeo = markShared(createBushClusterGeo(2.55, 1.85, 8));
  const sharedBushMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0xd0e2b6,
      map: sharedLeafTex,
      alphaTest: 0.34,
      side: THREE.DoubleSide,
      roughness: 0.88,
      metalness: 0.0,
      envMapIntensity: 0.32,
    })
  );
  sharedBushMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windTimeUniform;
    shader.uniforms.uSunDir = sunDirUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWindTime;
        varying float vBushAo;
        varying vec3 vBushWorldPos;
        varying vec3 vBushWorldNormal;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float bPhase = 0.0;
        #ifdef USE_INSTANCING
          bPhase = instanceMatrix[3].x * 0.29 + instanceMatrix[3].z * 0.33;
        #endif
        vBushAo = clamp((transformed.y + 0.12) / 1.9, 0.0, 1.0);
        float bFlex = vBushAo * vBushAo;
        float bSway = sin(uWindTime * 2.1 + bPhase + transformed.x * 0.7) * 0.12
                    + sin(uWindTime * 4.4 + bPhase * 1.9 + transformed.z * 1.4) * 0.04;
        transformed.x += bSway * bFlex;
        transformed.z += cos(uWindTime * 1.8 + bPhase * 1.3) * 0.09 * bFlex;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 bWp = vec4(transformed, 1.0);
        vec3 bWn = objectNormal;
        #ifdef USE_INSTANCING
          bWp = instanceMatrix * bWp;
          bWn = mat3(instanceMatrix) * bWn;
        #endif
        vBushWorldPos = (modelMatrix * bWp).xyz;
        vBushWorldNormal = normalize(mat3(modelMatrix) * bWn);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        varying float vBushAo;
        varying vec3 vBushWorldPos;
        varying vec3 vBushWorldNormal;`
      )
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        // Preserve spherical outward/upward normal on both sides of DoubleSide bush cards
        normal = normalize( vNormal );
        nonPerturbedNormal = normal;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Rich soil-contact AO darkening near earth rising into sunlit wrap-lit leafy crowns
        float bSunElev = smoothstep(-0.04, 0.22, uSunDir.y);
        float bSunWrap = clamp((dot(normalize(vBushWorldNormal), uSunDir) + 0.58) / 1.58, 0.0, 1.0);
        diffuseColor.rgb *= mix(0.42, 1.06, vBushAo) * mix(1.0, 0.84 + 0.24 * bSunWrap, bSunElev);`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float bSunElev2 = smoothstep(-0.04, 0.22, uSunDir.y);
        vec3 bViewDir = normalize(vBushWorldPos - cameraPosition);
        float bBacklit = pow(max(dot(bViewDir, uSunDir), 0.0), 4.0);
        float bWrapRim = clamp((dot(normalize(vBushWorldNormal), uSunDir) + 0.52) / 1.52, 0.0, 1.0);
        // Deep linear chlorophyll-gold subsurface tint (stays lush green without ACES cream blowout)
        vec3 bWarmSss = diffuseColor.rgb * vec3(1.02, 1.32, 0.26) + vec3(0.04, 0.10, 0.01);
        totalEmissiveRadiance += bWarmSss * bSunElev2 * ((0.035 * bWrapRim + 0.14 * bBacklit) * (0.28 + 0.72 * vBushAo));`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        // Suppress flat-billboard dielectric Fresnel grazing glare when looking into low sun
        reflectedLight.directSpecular *= 0.06;
        reflectedLight.indirectSpecular *= 0.14;`
      );
  };
  const sharedCanopyMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0xcde0b4,
      map: sharedLeafTex,
      alphaTest: 0.36,
      side: THREE.DoubleSide,
      roughness: 0.88,
      metalness: 0.0,
      envMapIntensity: 0.34,
    })
  );
  // GPU Vertex-Shader Multi-Octave Wind Sway + Un-Flipped Spherical Normals + Sunlit Wrap & Backlit Translucency
  sharedCanopyMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windTimeUniform;
    shader.uniforms.uSunDir = sunDirUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWindTime;
        varying float vLeafAo;
        varying vec3 vLeafWorldPos;
        varying vec3 vLeafWorldNormal;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float instPhase = 0.0;
        #ifdef USE_INSTANCING
          instPhase = instanceMatrix[3].x * 0.19 + instanceMatrix[3].z * 0.23;
        #endif
        vLeafAo = clamp((transformed.y + 2.8) / 5.6, 0.0, 1.0);
        float crownFlex = clamp((transformed.y + 2.0) * 0.24, 0.0, 1.18);
        float primarySway = sin(uWindTime * 1.55 + instPhase + transformed.y * 0.42) * 0.36
                          + sin(uWindTime * 2.75 + instPhase * 1.6 + transformed.x * 0.55) * 0.12;
        float crossSway = cos(uWindTime * 1.22 + instPhase * 1.17 + transformed.z * 0.4) * 0.28;
        float leafFlutter = sin(uWindTime * 5.2 + position.x * 2.6 + position.z * 2.3 + instPhase * 2.1) * 0.095;
        transformed.x += (primarySway + leafFlutter) * crownFlex;
        transformed.y += sin(uWindTime * 3.1 + instPhase + position.z * 1.4) * 0.08 * crownFlex;
        transformed.z += (crossSway + leafFlutter * 0.75) * crownFlex;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 lWp = vec4(transformed, 1.0);
        vec3 lWn = objectNormal;
        #ifdef USE_INSTANCING
          lWp = instanceMatrix * lWp;
          lWn = mat3(instanceMatrix) * lWn;
        #endif
        vLeafWorldPos = (modelMatrix * lWp).xyz;
        vLeafWorldNormal = normalize(mat3(modelMatrix) * lWn);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        varying float vLeafAo;
        varying vec3 vLeafWorldPos;
        varying vec3 vLeafWorldNormal;`
      )
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        // Keep bent outward/upward spherical canopy normals on both sides of DoubleSide leaf cards!
        normal = normalize( vNormal );
        nonPerturbedNormal = normal;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Lush sunlit canopy volume: cool-shaded inner core rising into warm sun-wrapped outer foliage
        float lSunElev = smoothstep(-0.04, 0.22, uSunDir.y);
        float lSunWrap = clamp((dot(normalize(vLeafWorldNormal), uSunDir) + 0.58) / 1.58, 0.0, 1.0);
        diffuseColor.rgb *= mix(0.44, 1.06, vLeafAo) * mix(1.0, 0.82 + 0.26 * lSunWrap, lSunElev);`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // Warm sun-backlit chlorophyll translucency in linear color space (lush emerald-gold glow, never washed-out cream)
        float lSunElev2 = smoothstep(-0.04, 0.22, uSunDir.y);
        vec3 lViewDir = normalize(vLeafWorldPos - cameraPosition);
        float lBacklit = pow(max(dot(lViewDir, uSunDir), 0.0), 4.0);
        float lWrapGlow = clamp((dot(normalize(vLeafWorldNormal), uSunDir) + 0.52) / 1.52, 0.0, 1.0);
        vec3 lWarmTint = diffuseColor.rgb * vec3(1.04, 1.36, 0.24) + vec3(0.04, 0.11, 0.01);
        totalEmissiveRadiance += lWarmTint * lSunElev2 * ((0.04 * lWrapGlow + 0.16 * lBacklit) * (0.30 + 0.70 * vLeafAo));`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        // Prevent upward-bent spherical canopy cards from catching harsh white grazing sun specular
        reflectedLight.directSpecular *= 0.06;
        reflectedLight.indirectSpecular *= 0.14;`
      );
  };

  // Shared Wild Grass 3-plane star-crossed tuft geometry & sunlit wind-sway material
  const sharedGrassGeo = markShared(new THREE.BufferGeometry());
  {
    const gPos: number[] = [];
    const gNorm: number[] = [];
    const gUv: number[] = [];
    const gIdx: number[] = [];
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI + 0.28;
      const hw = 1.22;
      const h = 1.12;
      const dx = Math.cos(a) * hw;
      const dz = Math.sin(a) * hw;
      const nx = -Math.sin(a) * 0.28;
      const nz = Math.cos(a) * 0.28;
      const base = k * 4;
      gPos.push(-dx, -0.08, -dz, dx, -0.08, dz, dx, h, dz, -dx, h, -dz);
      gNorm.push(nx, 0.96, nz, nx, 0.96, nz, nx, 0.96, nz, nx, 0.96, nz);
      gUv.push(0, 0, 1, 0, 1, 1, 0, 1);
      gIdx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    sharedGrassGeo.setAttribute('position', new THREE.Float32BufferAttribute(gPos, 3));
    sharedGrassGeo.setAttribute('normal', new THREE.Float32BufferAttribute(gNorm, 3));
    sharedGrassGeo.setAttribute('uv', new THREE.Float32BufferAttribute(gUv, 2));
    sharedGrassGeo.setIndex(gIdx);
  }
  const sharedGrassMat = markShared(
    new THREE.MeshStandardMaterial({
      map: sharedWildGrassTex,
      alphaTest: 0.30,
      side: THREE.DoubleSide,
      roughness: 0.88,
      metalness: 0.0,
      envMapIntensity: 0.30,
    })
  );
  sharedGrassMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windTimeUniform;
    shader.uniforms.uSunDir = sunDirUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWindTime;
        varying float vGrassTip;
        varying vec3 vGrassWorldPos;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float gPhase = 0.0;
        #ifdef USE_INSTANCING
          gPhase = instanceMatrix[3].x * 0.42 + instanceMatrix[3].z * 0.37;
        #endif
        vGrassTip = uv.y;
        float tipFlex = uv.y * uv.y;
        transformed.x += sin(uWindTime * 2.6 + gPhase) * 0.22 * tipFlex;
        transformed.z += cos(uWindTime * 2.1 + gPhase * 1.3) * 0.14 * tipFlex;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 gWp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          gWp = instanceMatrix * gWp;
        #endif
        vGrassWorldPos = (modelMatrix * gWp).xyz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        varying float vGrassTip;
        varying vec3 vGrassWorldPos;`
      )
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        normal = normalize( vNormal );
        nonPerturbedNormal = normal;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Grounded dark soil contact at grass roots rising to rich sunlit green tips
        diffuseColor.rgb *= mix(0.46, 1.02, vGrassTip);`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float gSunElev = smoothstep(-0.04, 0.22, uSunDir.y);
        vec3 gViewDir = normalize(vGrassWorldPos - cameraPosition);
        float gBacklit = pow(max(dot(gViewDir, uSunDir), 0.0), 3.8);
        vec3 gWarmTint = diffuseColor.rgb * vec3(1.02, 1.32, 0.24) + vec3(0.04, 0.09, 0.01);
        totalEmissiveRadiance += gWarmTint * gSunElev * (0.14 * gBacklit * vGrassTip);`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        // Prevent upward grass blade normals from catching pale grazing sun mirror glare
        reflectedLight.directSpecular *= 0.06;
        reflectedLight.indirectSpecular *= 0.14;`
      );
  };

  // Shared Palm Trunk, Fibrous Crown Husk, Lush Arched Frond & Chiseled Faceted Boulder geometries/materials
  const sharedPalmTrunkGeo = markShared(new THREE.CylinderGeometry(0.18, 0.38, 11.4, 8, 6));
  {
    const ptPos = sharedPalmTrunkGeo.attributes.position;
    for (let v = 0; v < ptPos.count; v++) {
      const vy = Math.max(0, ptPos.getY(v) + 5.7);
      const tNorm = Math.min(1, vy / 11.4);
      const bend = Math.pow(tNorm, 1.85) * 1.35;
      // Subtle coconut palm ring-scar swell near crown and root flare at base
      const ringRib = 1.0 + Math.sin(tNorm * Math.PI * 16) * 0.045 + Math.pow(1 - tNorm, 3.0) * 0.25;
      ptPos.setX(v, ptPos.getX(v) * ringRib + bend);
      ptPos.setZ(v, ptPos.getZ(v) * ringRib);
      ptPos.setY(v, vy - 1.2);
    }
    sharedPalmTrunkGeo.computeVertexNormals();
    sharedPalmTrunkGeo.computeBoundingSphere();
  }
  const sharedPalmTrunkMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0x98836e,
      map: sharedBarkTex,
      bumpMap: textures.cliffBump,
      bumpScale: 0.16,
      roughness: 0.92,
    })
  );
  // Thick fibrous palm crown husk + coconut cluster collar right beneath the fronds
  const sharedPalmHuskGeo = markShared(
    (() => {
      const parts: THREE.BufferGeometry[] = [];
      const collar = new THREE.CylinderGeometry(0.46, 0.25, 0.95, 9, 2);
      collar.translate(0, -0.25, 0);
      parts.push(collar);
      const crownBulb = new THREE.SphereGeometry(0.48, 9, 7);
      crownBulb.scale(1.05, 0.85, 1.05);
      crownBulb.translate(0, 0.12, 0);
      parts.push(crownBulb);
      for (let c = 0; c < 4; c++) {
        const ang = (c / 4) * Math.PI * 2 + 0.35;
        const nut = new THREE.SphereGeometry(0.18, 6, 5);
        nut.scale(0.95, 1.18, 0.95);
        nut.translate(Math.cos(ang) * 0.34, -0.26, Math.sin(ang) * 0.34);
        parts.push(nut);
      }
      const merged = mergeGeometries(parts, false);
      for (const p of parts) p.dispose();
      return merged ?? new THREE.SphereGeometry(0.48, 8, 6);
    })()
  );
  const sharedPalmHuskMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0x5c4632,
      map: sharedBarkTex,
      bumpMap: textures.cliffBump,
      bumpScale: 0.18,
      roughness: 0.95,
      metalness: 0.0,
    })
  );

  const sharedPalmFrondGeo = markShared(new THREE.PlaneGeometry(2.05, 4.75, 2, 6));
  {
    const fp = sharedPalmFrondGeo.attributes.position;
    const fn = sharedPalmFrondGeo.attributes.normal;
    const tmpN = new THREE.Vector3();
    for (let v = 0; v < fp.count; v++) {
      const u = (fp.getY(v) + 2.375) / 4.75;
      const xRaw = fp.getX(v);
      // Graceful tapered frond width & arched spine + V-fold across midrib
      const widthEnv = Math.sin(Math.pow(u, 0.65) * Math.PI) * 1.08 + 0.12 * (1 - u);
      const xShaped = xRaw * widthEnv;
      const zOut = u * 4.45;
      const yArch = Math.sin(u * Math.PI * 0.80) * 1.38 - Math.pow(u, 2.2) * 1.92 - Math.abs(xShaped) * 0.22;
      fp.setXYZ(v, xShaped, yArch, zOut);
      // Outward/upward arched frond normal so palm crowns glow warmly in sunlight
      tmpN.set(xShaped * 0.38, 0.88, 0.34 * u).normalize();
      fn.setXYZ(v, tmpN.x, tmpN.y, tmpN.z);
    }
  }
  const sharedPalmFrondMat = markShared(
    new THREE.MeshStandardMaterial({
      map: textures.palmFrondMap,
      alphaTest: 0.34,
      side: THREE.DoubleSide,
      roughness: 0.80,
      metalness: 0.0,
      envMapIntensity: 0.38,
    })
  );
  sharedPalmFrondMat.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = sunDirUniform;
    shader.uniforms.uWindTime = windTimeUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWindTime;
        varying vec3 vPalmWorldPos;
        varying vec3 vPalmWorldNormal;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float pPhase = 0.0;
        #ifdef USE_INSTANCING
          pPhase = instanceMatrix[3].x * 0.27 + instanceMatrix[3].z * 0.23;
        #endif
        float tipWeight = clamp(position.z / 4.45, 0.0, 1.0);
        transformed.y += sin(uWindTime * 1.9 + pPhase) * 0.18 * tipWeight * tipWeight;
        transformed.x += cos(uWindTime * 1.5 + pPhase * 1.2) * 0.14 * tipWeight * tipWeight;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 pWp = vec4(transformed, 1.0);
        vec3 pWn = objectNormal;
        #ifdef USE_INSTANCING
          pWp = instanceMatrix * pWp;
          pWn = mat3(instanceMatrix) * pWn;
        #endif
        vPalmWorldPos = (modelMatrix * pWp).xyz;
        vPalmWorldNormal = normalize(mat3(modelMatrix) * pWn);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        varying vec3 vPalmWorldPos;
        varying vec3 vPalmWorldNormal;`
      )
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        normal = normalize( vNormal );
        nonPerturbedNormal = normal;`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float pSunElev = smoothstep(-0.04, 0.22, uSunDir.y);
        vec3 pViewDir = normalize(vPalmWorldPos - cameraPosition);
        float pBacklit = pow(max(dot(pViewDir, uSunDir), 0.0), 3.8);
        float pWrap = clamp((dot(normalize(vPalmWorldNormal), uSunDir) + 0.52) / 1.52, 0.0, 1.0);
        vec3 pWarmTint = diffuseColor.rgb * vec3(1.02, 1.32, 0.26) + vec3(0.04, 0.10, 0.01);
        totalEmissiveRadiance += pWarmTint * pSunElev * (0.04 * pWrap + 0.15 * pBacklit);`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        reflectedLight.directSpecular *= 0.08;
        reflectedLight.indirectSpecular *= 0.16;`
      );
  };

  // Multi-faceted sharp chiseled rock geometry (non-indexed flat normals + angular geological planes!)
  const sharedBoulderGeo = markShared(
    (() => {
      const base = new THREE.IcosahedronGeometry(1.0, 2);
      const bp = base.attributes.position;
      for (let v = 0; v < bp.count; v++) {
        const vx = bp.getX(v);
        const vy = bp.getY(v);
        const vz = bp.getZ(v);
        // Angular stratified rock bevels & ridge fractures (chiseled granite/sandstone, never smooth blobs!)
        const planeCut = Math.abs(Math.sin(vx * 3.1 + vz * 2.4)) * 0.18 + Math.abs(Math.cos(vy * 3.8 - vx * 1.9)) * 0.14;
        const strataStep = Math.sin(vy * 6.5 + vx * 1.8) * 0.07;
        const radial = 0.78 + planeCut + strataStep;
        let ny = vy * (0.68 + 0.24 * Math.abs(Math.cos(vx * 2.3 + vz * 1.7)));
        // Flatten embedded base slightly so boulders seat solidly into the ground
        if (ny < -0.24) ny = -0.24 + (ny + 0.24) * 0.35;
        bp.setXYZ(v, vx * radial, ny, vz * radial);
      }
      // Convert to non-indexed so every triangle facet gets razor-sharp chiseled crease normals!
      const faceted = base.toNonIndexed();
      base.dispose();
      faceted.computeVertexNormals();
      faceted.computeBoundingSphere();
      return faceted;
    })()
  );
  const sharedBoulderMat = markShared(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.groundDetailMap,
      bumpMap: textures.cliffBump,
      bumpScale: 0.34,
      roughness: 0.94,
      metalness: 0.03,
    })
  );
  sharedBoulderMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying float vRockLocalY;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvRockLocalY = position.y;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vRockLocalY;`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Ground contact ambient-occlusion darkening at rock base + subtle warm mineral top weathering
        float baseAo = smoothstep(-0.42, 0.28, vRockLocalY);
        diffuseColor.rgb *= mix(0.42, 1.06, baseAo);`
      );
  };

  const sharedCanopyDepthMat = markShared(
    createFoliageDepthMat(sharedLeafTex, 0.4, windTimeUniform, 'canopy')
  );
  const sharedPalmDepthMat = markShared(
    createFoliageDepthMat(textures.palmFrondMap, 0.4, windTimeUniform, 'palm')
  );

  const buildWoodlandRegionChunk = (woodParent: THREE.Group, zMin: number, zMax: number) => {
    const inBand = (z: number) => z >= zMin && z < zMax;
    const jungleTrees = allJungleTrees.filter((t) => inBand(t.z));
    const palmSpots = allPalmSpots.filter((p) => inBand(p.z));
    const fernSpots = allFernSpots.filter((f) => inBand(f.z));
    const boulderSpots = allBoulderSpots.filter((b) => inBand(b.z));

  // A) Photorealistic Forza Horizon Multi-Tier Mountain Woodland & Rainforest Trees (curved spline trunks + dappled shadows!)
  const canopyUpperGeo = sharedCanopyUpperGeo;
  const canopyMat = sharedCanopyMat;

  const jtTrunks = new THREE.InstancedMesh(sharedTreeTrunkGeo, sharedTreeTrunkMat, Math.max(1, jungleTrees.length));
  const jtLower = new THREE.InstancedMesh(sharedCanopyLowerGeo, canopyMat, Math.max(1, jungleTrees.length));
  const jtUpper = new THREE.InstancedMesh(canopyUpperGeo, canopyMat, Math.max(1, jungleTrees.length));
  jtLower.customDepthMaterial = sharedCanopyDepthMat;
  jtUpper.customDepthMaterial = sharedCanopyDepthMat;
  jtTrunks.count = jungleTrees.length;
  jtLower.count = jungleTrees.length;
  jtUpper.count = jungleTrees.length;

  for (let i = 0; i < jungleTrees.length; i++) {
    const t = jungleTrees[i];

    // Natural organic trunk lean variety (±8°) while root base stays centered on exact collider XZ
    const leanX = Math.sin(i * 1.91 + t.z * 0.13) * 0.135;
    const leanZ = Math.cos(i * 2.37 + t.x * 0.11) * 0.135;
    dummy.position.set(t.x, t.y, t.z);
    dummy.rotation.set(leanX, t.yaw, leanZ, 'YXZ');
    dummy.scale.setScalar(t.scale);
    dummy.updateMatrix();
    jtTrunks.setMatrixAt(i, dummy.matrix);

    const isAutumn = t.hue < 0.16;
    const natHue = isAutumn ? t.hue : 0.25 + (t.hue % 0.065); // Deep rich Forza rainforest emerald-olive spectrum

    // 1. Deep shadowed lower/mid foliage canopy mass
    dummy.position.set(
      t.x - Math.cos(t.yaw) * 0.7 * t.scale,
      t.y + 6.4 * t.scale,
      t.z - Math.sin(t.yaw) * 0.7 * t.scale
    );
    dummy.rotation.set(0, t.yaw, 0);
    dummy.scale.set(t.scale * 1.28, t.scale * 1.08, t.scale * 1.24);
    dummy.updateMatrix();
    jtLower.setMatrixAt(i, dummy.matrix);
    jtLower.setColorAt(
      i,
      color.setHSL(natHue, isAutumn ? 0.68 : 0.62, isAutumn ? 0.34 + (i % 3) * 0.025 : 0.30 + (i % 4) * 0.03)
    );

    // 2. Sunlit emerald-olive / autumn emergent upper crown
    dummy.position.set(
      t.x + Math.cos(t.yaw) * 0.75 * t.scale,
      t.y + 10.0 * t.scale,
      t.z + Math.sin(t.yaw) * 0.75 * t.scale
    );
    dummy.rotation.set(0, t.yaw + 2.1, 0);
    dummy.scale.set(t.scale * 1.08, t.scale * 1.02, t.scale * 1.06);
    dummy.updateMatrix();
    jtUpper.setMatrixAt(i, dummy.matrix);
    jtUpper.setColorAt(
      i,
      color.setHSL(
        Math.max(0.03, natHue - 0.02),
        isAutumn ? 0.74 : 0.64,
        isAutumn ? 0.44 + (i % 3) * 0.025 : 0.38 + (i % 3) * 0.03
      )
    );
  }
  if (!isSoftwareGl) {
    // Full trunk + alpha-tested dappled foliage shadows onto asphalt & car roof!
    jtTrunks.castShadow = true;
    jtTrunks.receiveShadow = true;
    jtLower.castShadow = true;
    jtUpper.castShadow = true;
  }
  for (const m of [jtTrunks, jtLower, jtUpper]) {
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.computeBoundingSphere();
    woodParent.add(m);
  }

  // A1b) Forza Horizon 6 Continuous Ground-Hugging Roadside & Hillside Dense Leafy Shrub Banks!
  const shrubSpots: Array<{ x: number; y: number; z: number; sx: number; sy: number; yaw: number; hue: number }> = [];
  const shRand = seededRand(48219);
  for (let z = 148; z <= 402; z += 3.8) {
    const cx = junglePassX(z);
    for (const side of [-1, 1]) {
      for (let tier = 0; tier < 2; tier++) {
        const bx = cx + side * (tier === 0 ? 10.6 + shRand() * 4.4 : 16.0 + shRand() * 11.2);
        const by = getOpenWorldTerrainHeight(bx, z);
        if (by > 12) {
          shrubSpots.push({
            x: bx,
            y: by + 0.04,
            z: z + (shRand() - 0.5) * 2.4,
            sx: 0.72 + shRand() * 0.56,
            sy: 0.64 + shRand() * 0.48,
            yaw: shRand() * Math.PI * 2,
            hue: 0.22 + shRand() * 0.07,
          });
        }
      }
    }
  }
  for (let x = 148; x <= 398; x += 4.4) {
    if (x > 160 && x < 224) continue;
    const cz = highlandPassZ(x);
    for (const side of [-1, 1]) {
      const bz = cz + side * (10.6 + shRand() * 5.4);
      const w = getLagoonWaterInfo(x, bz);
      if (w.inWater && w.depth > 0.08) continue;
      const by = getOpenWorldTerrainHeight(x, bz);
      if (by > 12) {
        shrubSpots.push({
          x,
          y: by + 0.04,
          z: bz,
          sx: 0.68 + shRand() * 0.52,
          sy: 0.56 + shRand() * 0.42,
          yaw: shRand() * Math.PI * 2,
          hue: shRand() < 0.22 ? 0.11 + shRand() * 0.04 : 0.21 + shRand() * 0.06,
        });
      }
    }
  }
  const filteredShrubSpots = shrubSpots.filter((sh) => inBand(sh.z));
  if (filteredShrubSpots.length > 0) {
    const shrubMesh = new THREE.InstancedMesh(sharedBushGeo, sharedBushMat, filteredShrubSpots.length);
    for (let i = 0; i < filteredShrubSpots.length; i++) {
      const sh = filteredShrubSpots[i];
      dummy.position.set(sh.x, sh.y, sh.z);
      dummy.rotation.set(0, sh.yaw, 0);
      dummy.scale.set(sh.sx, sh.sy, sh.sx);
      dummy.updateMatrix();
      shrubMesh.setMatrixAt(i, dummy.matrix);
      shrubMesh.setColorAt(i, color.setHSL(sh.hue + 0.02, 0.58, 0.34 + (i % 4) * 0.032));
    }
    shrubMesh.instanceMatrix.needsUpdate = true;
    if (shrubMesh.instanceColor) shrubMesh.instanceColor.needsUpdate = true;
    shrubMesh.computeBoundingSphere();
    woodParent.add(shrubMesh);
  }

  // A2) Forza Horizon Dense Sunlit Roadside Wild-Grass, Meadow Reeds & Natural Olive/Dune Sea-Oats!
  const grassSpots: Array<{
    x: number;
    y: number;
    z: number;
    scale: number;
    yaw: number;
    warm: boolean;
    coastal?: boolean;
  }> = [];
  const gRand = seededRand(31907);
  // 1. East Highland Pass verges
  for (let x = 148; x <= 398; x += 2.2) {
    if (x > 160 && x < 224) continue;
    const cz = highlandPassZ(x);
    for (const side of [-1, 1]) {
      for (let tier = 0; tier < 2; tier++) {
        const gz = cz + side * (tier === 0 ? 9.2 + gRand() * 2.2 : 11.4 + gRand() * 4.4);
        const w = getLagoonWaterInfo(x, gz);
        if (w.inWater && w.depth > 0.08) continue;
        const gy = getOpenWorldTerrainHeight(x, gz);
        if (gy > 12) {
          grassSpots.push({
            x: x + (gRand() - 0.5) * 1.2,
            y: gy,
            z: gz,
            scale: (tier === 0 ? 0.68 : 0.92) + gRand() * 0.68,
            yaw: gRand() * Math.PI,
            warm: gRand() < 0.65,
          });
        }
      }
    }
  }
  // 2. North Jungle Canyon Pass verges (dense edge tufts right along feathered gravel shoulder!)
  for (let z = 148; z <= 406; z += 2.1) {
    const cx = junglePassX(z);
    for (const side of [-1, 1]) {
      for (let tier = 0; tier < 2; tier++) {
        const gx = cx + side * (tier === 0 ? 9.2 + gRand() * 2.6 : 12.6 + gRand() * 8.5);
        const gy = getOpenWorldTerrainHeight(gx, z);
        if (gy > 10) {
          grassSpots.push({
            x: gx,
            y: gy,
            z: z + (gRand() - 0.5) * 1.6,
            scale: (tier === 0 ? 0.72 : 0.95) + gRand() * 0.74,
            yaw: gRand() * Math.PI,
            warm: gRand() < 0.25,
          });
        }
      }
    }
  }
  // 3. West Rainforest Connector highway verges (x = -148..-406)
  for (let x = -148; x >= -406; x -= 2.6) {
    const cz = westJunglePassZ(x);
    for (const side of [-1, 1]) {
      const gz = cz + side * (8.9 + gRand() * 3.8);
      const gy = getOpenWorldTerrainHeight(x, gz);
      if (gy > 7.5) {
        grassSpots.push({
          x: x + (gRand() - 0.5) * 1.4,
          y: gy,
          z: gz,
          scale: 0.72 + gRand() * 0.68,
          yaw: gRand() * Math.PI,
          warm: gRand() < 0.35,
        });
      }
    }
  }
  // 4. South Golden Coast Esplanade & Organic Dune Sea-Oats Scrub Clusters (warm olive/golden dune grass!)
  for (let z = -158; z >= -305; z -= 2.4) {
    for (const side of [-1, 1]) {
      for (let c = 0; c < 2; c++) {
        const gx = side * (11.2 + c * 4.5 + gRand() * 5.2);
        const gz = z + (gRand() - 0.5) * 2.2;
        const gy = getOpenWorldTerrainHeight(gx, gz);
        if (gy > 3.6) {
          grassSpots.push({
            x: gx,
            y: gy,
            z: gz,
            scale: (c === 0 ? 0.46 : 0.62) + gRand() * 0.42,
            yaw: gRand() * Math.PI,
            warm: true,
            coastal: true,
          });
        }
      }
    }
  }
  // Organic clustered dune sea-oats scattered across Golden Coast sand dunes so tufts never look isolated!
  for (let cl = 0; cl < 42; cl++) {
    const baseX = (gRand() - 0.5) * 440;
    const baseZ = -175 - gRand() * 195;
    const roadBase = getOpenWorldRoadProximity(baseX, baseZ);
    if (roadBase.dist < roadBase.halfWidth + 4.0) continue;
    const tuftsInCluster = 3 + Math.floor(gRand() * 4);
    for (let t = 0; t < tuftsInCluster; t++) {
      const gx = baseX + (gRand() - 0.5) * 5.6;
      const gz = baseZ + (gRand() - 0.5) * 5.6;
      const gy = getOpenWorldTerrainHeight(gx, gz);
      const rProx = getOpenWorldRoadProximity(gx, gz);
      if (gy > 2.4 && gy < 11.5 && rProx.dist > rProx.halfWidth + 2.2 && !isNearOpenWorldJumpRampCorridor(gx, gz, 3.0, 10)) {
        grassSpots.push({
          x: gx,
          y: gy,
          z: gz,
          scale: 0.38 + gRand() * 0.48,
          yaw: gRand() * Math.PI,
          warm: true,
          coastal: true,
        });
      }
    }
  }
  // 5. 360-Degree Perimeter Ring Highway shoulders (breaks up every rural island road seam!)
  for (let i = 0; i < 360; i++) {
    const ang = (i / 360) * Math.PI * 2;
    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);
    for (const side of [-1, 1]) {
      const rOff = RING_ROAD_RADIUS + side * (9.8 + gRand() * 3.4);
      const gx = cosA * rOff;
      const gz = sinA * rOff;
      const w = getLagoonWaterInfo(gx, gz);
      if (w.inWater && w.depth > 0.05) continue;
      const gy = getOpenWorldTerrainHeight(gx, gz);
      if (gy > 4.2) {
        const isCoast = gz < -105 || gy < 8.5;
        grassSpots.push({
          x: gx,
          y: gy,
          z: gz,
          scale: (isCoast ? 0.52 : 0.72) + gRand() * (isCoast ? 0.44 : 0.65),
          yaw: gRand() * Math.PI,
          warm: isCoast || gz < 60 ? gRand() < 0.75 : gRand() < 0.32,
          coastal: isCoast,
        });
      }
    }
  }
  // 6. Emerald Lagoon shoreline meadow reeds
  for (let i = 0; i < 128; i++) {
    const ang = (i / 128) * Math.PI * 2;
    const gx = LAGOON_CENTER_X + Math.cos(ang) * (LAGOON_RX + 3.8 + gRand() * 12.0);
    const gz = LAGOON_CENTER_Z + Math.sin(ang) * (LAGOON_RZ + 3.5 + gRand() * 11.5);
    const w = getLagoonWaterInfo(gx, gz);
    const road = getOpenWorldRoadProximity(gx, gz);
    if ((!w.inWater || w.depth < 0.06) && road.dist > road.halfWidth + 1.2) {
      const gy = getOpenWorldTerrainHeight(gx, gz);
      grassSpots.push({ x: gx, y: gy, z: gz, scale: 0.88 + gRand() * 0.75, yaw: gRand() * Math.PI, warm: false });
    }
  }

  const filteredGrassSpots = grassSpots.filter((g) => inBand(g.z));
  if (filteredGrassSpots.length > 0) {
    const grassMesh = new THREE.InstancedMesh(sharedGrassGeo, sharedGrassMat, filteredGrassSpots.length);
    const coastalDunePalette = [0xc2ae6e, 0xad9d5e, 0x919454, 0x83884c];
    for (let i = 0; i < filteredGrassSpots.length; i++) {
      const g = filteredGrassSpots[i];
      dummy.position.set(g.x, g.y, g.z);
      dummy.rotation.set(0, g.yaw, 0);
      dummy.scale.set(g.scale, g.scale * (g.coastal ? 0.76 : 0.92), g.scale);
      dummy.updateMatrix();
      grassMesh.setMatrixAt(i, dummy.matrix);
      grassMesh.setColorAt(
        i,
        color.setHex(
          g.coastal
            ? coastalDunePalette[i % coastalDunePalette.length]
            : g.warm
              ? i % 2 === 0
                ? 0xbba964
                : 0x9fa356
              : i % 2 === 0
                ? 0x8ea854
                : 0x729246
        )
      );
    }
    grassMesh.instanceMatrix.needsUpdate = true;
    if (grassMesh.instanceColor) grassMesh.instanceColor.needsUpdate = true;
    grassMesh.computeBoundingSphere();
    woodParent.add(grassMesh);
  }

  // B) Lush Multi-Tier Curved Tropical Palms (13 overlapping arched/drooping fronds + thick fibrous crown husk!)
  const FRONDS_PER_PALM = 13;
  if (palmSpots.length > 0) {
    const palmTrunks = new THREE.InstancedMesh(sharedPalmTrunkGeo, sharedPalmTrunkMat, palmSpots.length);
    const palmHusks = new THREE.InstancedMesh(sharedPalmHuskGeo, sharedPalmHuskMat, palmSpots.length);
    const palmFronds = new THREE.InstancedMesh(sharedPalmFrondGeo, sharedPalmFrondMat, palmSpots.length * FRONDS_PER_PALM);
    let pfIdx = 0;
    for (let i = 0; i < palmSpots.length; i++) {
      const p = palmSpots[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.quaternion.setFromEuler(new THREE.Euler(0, p.yaw, 0));
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      palmTrunks.setMatrixAt(i, dummy.matrix);

      const tipX = p.x + Math.cos(p.yaw) * 1.35 * p.scale;
      const tipZ = p.z - Math.sin(p.yaw) * 1.35 * p.scale;
      const tipY = p.y + 10.15 * p.scale;

      // Thick fibrous crown husk + coconut cluster right at the trunk apex
      dummy.position.set(tipX, tipY - 0.14 * p.scale, tipZ);
      dummy.quaternion.setFromEuler(new THREE.Euler(0, p.yaw, 0));
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      palmHusks.setMatrixAt(i, dummy.matrix);

      // 3 overlapping tiers: 4 lower drooping fronds, 5 mid sweeping crown fronds, 4 upper upright sunlit shoots
      for (let k = 0; k < FRONDS_PER_PALM; k++) {
        let fYaw: number;
        let pitch: number;
        let fScale: number;
        let roll: number;
        let hue: number;
        let sat: number;
        let light: number;
        if (k < 4) {
          // Lower aged drooping fronds
          fYaw = (k / 4) * Math.PI * 2 + i * 0.51 + 0.2;
          pitch = 0.34 + (k % 2) * 0.11;
          fScale = p.scale * (0.94 + (k % 2) * 0.08);
          roll = ((k % 2) * 2 - 1) * 0.12;
          hue = 0.21 + (k % 2) * 0.02;
          sat = 0.44;
          light = 0.34 + (k % 2) * 0.04;
        } else if (k < 9) {
          // Mid full lush sweeping crown
          const m = k - 4;
          fYaw = (m / 5) * Math.PI * 2 + i * 0.67 + 0.55;
          pitch = 0.02 + (m % 3) * 0.06;
          fScale = p.scale * (1.06 + (m % 2) * 0.09);
          roll = ((m % 2) * 2 - 1) * 0.08;
          hue = 0.25 + (m % 3) * 0.015;
          sat = 0.54;
          light = 0.44 + (m % 2) * 0.06;
        } else {
          // Upper sunlit upright crown shoots
          const u = k - 9;
          fYaw = (u / 4) * Math.PI * 2 + i * 0.83 + 0.9;
          pitch = -0.34 + (u % 2) * 0.10;
          fScale = p.scale * (0.76 + (u % 2) * 0.08);
          roll = ((u % 2) * 2 - 1) * 0.06;
          hue = 0.27 + (u % 2) * 0.015;
          sat = 0.58;
          light = 0.52 + (u % 2) * 0.06;
        }
        dummy.position.set(tipX, tipY + (k >= 9 ? 0.14 : k < 4 ? -0.14 : 0.02) * p.scale, tipZ);
        dummy.quaternion.setFromEuler(new THREE.Euler(pitch, fYaw, roll, 'YXZ'));
        dummy.scale.setScalar(fScale);
        dummy.updateMatrix();
        palmFronds.setMatrixAt(pfIdx, dummy.matrix);
        palmFronds.setColorAt(pfIdx, color.setHSL(hue, sat, light));
        pfIdx++;
      }
    }
    if (!isSoftwareGl) {
      palmTrunks.castShadow = true;
      palmTrunks.receiveShadow = true;
      palmHusks.castShadow = true;
      palmHusks.receiveShadow = true;
      palmFronds.castShadow = true;
      palmFronds.customDepthMaterial = sharedPalmDepthMat;
    }
    for (const m of [palmTrunks, palmHusks, palmFronds]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      m.computeBoundingSphere();
      woodParent.add(m);
    }
  }

  // C) Lush Ground-Level Tropical Jungle & Riverbank Fern Clusters
  const fernTotal = fernSpots.length * 4;
  if (fernTotal > 0) {
    const ferns = new THREE.InstancedMesh(sharedPalmFrondGeo, sharedPalmFrondMat, fernTotal);
    let fernIdx = 0;
    for (let i = 0; i < fernSpots.length; i++) {
      const f = fernSpots[i];
      for (let k = 0; k < 4; k++) {
        dummy.position.set(f.x, f.y + 0.15, f.z);
        dummy.quaternion.setFromEuler(new THREE.Euler(-0.32, f.yaw + (k * Math.PI) * 0.5, 0, 'YXZ'));
        dummy.scale.setScalar(f.scale * 0.65);
        dummy.updateMatrix();
        ferns.setMatrixAt(fernIdx, dummy.matrix);
        ferns.setColorAt(fernIdx, color.setHSL(0.29 + (k % 2) * 0.02, 0.52, 0.52));
        fernIdx++;
      }
    }
    ferns.instanceMatrix.needsUpdate = true;
    if (ferns.instanceColor) ferns.instanceColor.needsUpdate = true;
    ferns.computeBoundingSphere();
    woodParent.add(ferns);
  }

  // D) Multi-Faceted Chiseled Highland Sandstone & Mossy Riverbank Rock Outcrops (with contact AO & cast shadows!)
  if (boulderSpots.length > 0) {
    const boulders = new THREE.InstancedMesh(sharedBoulderGeo, sharedBoulderMat, boulderSpots.length);
    for (let i = 0; i < boulderSpots.length; i++) {
      const b = boulderSpots[i];
      dummy.position.set(b.x, b.y + b.sy * 0.08, b.z);
      dummy.rotation.set(0.1 * (i % 3), b.yaw, 0.08 * ((i + 1) % 3));
      dummy.scale.set(b.sx, b.sy, b.sz);
      dummy.updateMatrix();
      boulders.setMatrixAt(i, dummy.matrix);
      boulders.setColorAt(
        i,
        b.isHighland
          ? color.setHSL(0.065 + (i % 4) * 0.012, 0.28, 0.38 + (i % 3) * 0.045)
          : color.setHSL(0.38, 0.14, 0.36 + (i % 3) * 0.04)
      );
    }
    if (!isSoftwareGl) {
      boulders.castShadow = true;
      boulders.receiveShadow = true;
    }
    boulders.instanceMatrix.needsUpdate = true;
    if (boulders.instanceColor) boulders.instanceColor.needsUpdate = true;
    boulders.computeBoundingSphere();
    woodParent.add(boulders);
  }
  }; // end buildWoodlandRegionChunk

  // STREAMED CHUNK 3 & 4: Northern Jungle/Highland Woodland & Southern Coast/Highland Woodland
  // Bounding spheres cover the full half-island so trees/boulders NEVER pop out while driving inside them,
  // and colliders register/clear strictly in lockstep with build/dispose so zero invisible walls exist!
  streamer.registerChunk({
    id: 'chunk_woodland_north',
    cx: 0,
    cz: 215,
    radius: 420,
    loadDist: 165,
    unloadDist: 235,
    build: () => {
      const chunkGroup = new THREE.Group();
      chunkGroup.name = 'chunk_woodland_north';
      buildWoodlandRegionChunk(chunkGroup, -15, 9999);
      setChunkTreeColliders('chunk_woodland_north', northWoodlandColliders);
      if (atmosUniforms) applyAtmosFogToGroup(chunkGroup, atmosUniforms);
      parent.add(chunkGroup);
      chunkLoadedHook?.(chunkGroup);
      return chunkGroup;
    },
    dispose: (chunkGroup) => {
      clearChunkTreeColliders('chunk_woodland_north');
      chunkDisposedHook?.(chunkGroup);
      disposeChunkGroup(chunkGroup);
    },
  });

  streamer.registerChunk({
    id: 'chunk_woodland_south',
    cx: 0,
    cz: -215,
    radius: 420,
    loadDist: 165,
    unloadDist: 235,
    build: () => {
      const chunkGroup = new THREE.Group();
      chunkGroup.name = 'chunk_woodland_south';
      buildWoodlandRegionChunk(chunkGroup, -9999, -15);
      setChunkTreeColliders('chunk_woodland_south', southWoodlandColliders);
      if (atmosUniforms) applyAtmosFogToGroup(chunkGroup, atmosUniforms);
      parent.add(chunkGroup);
      chunkLoadedHook?.(chunkGroup);
      return chunkGroup;
    },
    dispose: (chunkGroup) => {
      clearChunkTreeColliders('chunk_woodland_south');
      chunkDisposedHook?.(chunkGroup);
      disposeChunkGroup(chunkGroup);
    },
  });

  // STREAMED CHUNK 5: South Harbor Coastal Drift Arena Plaza & Iconic South-West Lighthouse Landmark
  streamer.registerChunk({
    id: 'chunk_coast_harbor',
    cx: -75,
    cz: -335,
    radius: 155,
    loadDist: 225,
    unloadDist: 290,
    build: () => {
      const chunkGroup = new THREE.Group();
      chunkGroup.name = 'chunk_coast_harbor';

      const harborY = getOpenWorldTerrainHeight(0, -325);
      const harborGeo = new THREE.CircleGeometry(52, 44);
      harborGeo.rotateX(-Math.PI / 2);
      const harborMesh = new THREE.Mesh(harborGeo, roadAsphaltMat);
      harborMesh.position.set(0, harborY + OPEN_WORLD_ROAD_LIFT, -325);
      chunkGroup.add(harborMesh);

      const driftRingGeo = new THREE.RingGeometry(24, 25.4, 48);
      driftRingGeo.rotateX(-Math.PI / 2);
      const driftRingMesh = new THREE.Mesh(
        driftRingGeo,
        registerGlowMat(0x22e8ff, 0xe2e8f0, 0x22d3ee)
      );
      driftRingMesh.position.set(0, harborY + OPEN_WORLD_ROAD_LIFT + 0.028, -325);
      chunkGroup.add(driftRingMesh);

      const lhX = -152;
      const lhZ = -345;
      const lhY = Math.max(4.5, getOpenWorldTerrainHeight(lhX, lhZ));
      const lhGroup = new THREE.Group();
      lhGroup.position.set(lhX, lhY, lhZ);

      const lhRock = new THREE.Mesh(
        new THREE.DodecahedronGeometry(9.5, 1),
        new THREE.MeshStandardMaterial({ color: 0x52575e, roughness: 0.96 })
      );
      lhRock.scale.set(1.2, 0.45, 1.1);
      lhRock.position.y = 1.2;
      const lhWhite = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.55 });
      const lhRed = new THREE.MeshStandardMaterial({ color: 0xc81e2b, roughness: 0.5 });
      const lhBase = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.9, 10, 12), lhWhite);
      lhBase.position.y = 8;
      const lhBand = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 2.1, 6.5, 12), lhRed);
      lhBand.position.y = 16.2;
      const lhTop = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.75, 5.5, 12), lhWhite);
      lhTop.position.y = 22.2;
      const lhCap = new THREE.Mesh(new THREE.ConeGeometry(2.0, 2.6, 12), lhRed);
      lhCap.position.y = 28.4;

      const lhBeacon = new THREE.Group();
      lhBeacon.position.y = 26.0;
      const lantern = new THREE.Mesh(
        new THREE.CylinderGeometry(1.3, 1.3, 2.2, 10),
        new THREE.MeshBasicMaterial({ color: 0xfff3c4 })
      );
      lhBeacon.add(lantern);
      lhGroup.add(lhRock, lhBase, lhBand, lhTop, lhCap, lhBeacon);
      chunkGroup.add(lhGroup);

      activeLighthouseBeacon = lhBeacon;
      if (atmosUniforms) applyAtmosFogToGroup(chunkGroup, atmosUniforms);
      parent.add(chunkGroup);
      chunkLoadedHook?.(chunkGroup);
      return chunkGroup;
    },
    dispose: (chunkGroup) => {
      activeLighthouseBeacon = null;
      chunkDisposedHook?.(chunkGroup);
      disposeChunkGroup(chunkGroup);
    },
  });

  // 7. 360-Degree Layered Distant Forza Horizon Alpine Mountain Range Ring (gives dramatic misty valley depth on every horizon!)
  {
    const radSegs = 220;
    const ringSteps = 10;
    const innerR = 710;
    const outerR = 1160;
    const mPos: number[] = [];
    const mCol: number[] = [];
    const mIdx: number[] = [];
    const cFoot = new THREE.Color(0x283230);
    const cRidge = new THREE.Color(0x3a434f);
    const cPeak = new THREE.Color(0x7c8a98);
    const cWork = new THREE.Color();

    for (let r = 0; r <= ringSteps; r++) {
      const rt = r / ringSteps;
      const radius = innerR + (outerR - innerR) * rt;
      // Sharp alpine ridge profile: rises steeply to dramatic serrated crests around rt ~0.46
      const envelope = Math.pow(Math.sin(rt * Math.PI), 0.78);
      for (let a = 0; a <= radSegs; a++) {
        const theta = (a / radSegs) * Math.PI * 2;
        const x = Math.cos(theta) * radius;
        const z = Math.sin(theta) * radius;
        // Open Pacific horizon channel directly South while tall jagged alpine massifs flank left, right, West, North & East!
        const southBayOpening = 1.0 - 0.46 * Math.pow(Math.max(0, -Math.sin(theta)), 3.2);
        // Ridged multifractal Dolomite/Passo delle Aquile serrated alpine crags
        const ridge1 = Math.pow(1.0 - Math.abs(Math.sin(theta * 3.5 + 0.45)), 1.75);
        const ridge2 = Math.pow(1.0 - Math.abs(Math.sin(theta * 8.5 - 1.15 + rt * 1.4)), 2.1);
        const ridge3 = Math.pow(1.0 - Math.abs(Math.cos(theta * 19.0 + rt * 3.6)), 2.3);
        const spire = Math.pow(1.0 - Math.abs(Math.sin(theta * 33.0 - rt * 5.2)), 2.4);
        const ridgeNoise = 0.24 + 0.56 * ridge1 + 0.34 * ridge2 + 0.20 * ridge3 + 0.11 * spire;
        const crestH = (36 + 158 * Math.max(0.14, ridgeNoise)) * envelope * southBayOpening - 8.5;
        mPos.push(x, crestH, z);

        const hNorm = clamp((crestH + 4) / 180, 0, 1);
        cWork.copy(cFoot).lerp(cRidge, smoothstep(0.14, 0.58, hNorm)).lerp(cPeak, smoothstep(0.58, 1.0, hNorm));
        mCol.push(cWork.r, cWork.g, cWork.b);
      }
    }

    const stride = radSegs + 1;
    for (let r = 0; r < ringSteps; r++) {
      for (let a = 0; a < radSegs; a++) {
        const i0 = r * stride + a;
        const i1 = i0 + 1;
        const i2 = (r + 1) * stride + a;
        const i3 = i2 + 1;
        mIdx.push(i0, i2, i1, i1, i2, i3);
      }
    }

    const mountainGeo = new THREE.BufferGeometry();
    mountainGeo.setAttribute('position', new THREE.Float32BufferAttribute(mPos, 3));
    mountainGeo.setAttribute('color', new THREE.Float32BufferAttribute(mCol, 3));
    mountainGeo.setIndex(mIdx);
    mountainGeo.computeVertexNormals();
    const mountainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.0,
      fog: true,
    });
    // Strada Passo delle Aquile sculpted slate crags & crisp snow-capped alpine peaks!
    mountainMat.onBeforeCompile = (shader) => {
      shader.uniforms.uNoiseTex = { value: sharedNoiseTex };
      shader.uniforms.uSunDir = sunDirUniform;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vMtnPos;
          varying vec3 vMtnNormal;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vMtnPos = position;
          vMtnNormal = normalize(objectNormal);`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform sampler2D uNoiseTex;
          uniform vec3 uSunDir;
          varying vec3 vMtnPos;
          varying vec3 vMtnNormal;`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          vec4 mN1 = texture2D(uNoiseTex, vec2(vMtnPos.x * 0.0052 + vMtnPos.z * 0.0044, vMtnPos.y * 0.024));
          vec4 mN2 = texture2D(uNoiseTex, vec2(vMtnPos.x * 0.016 - vMtnPos.z * 0.013, vMtnPos.y * 0.062));
          float ridgeCrease = abs(mN1.r * 2.0 - 1.0) * 0.62 + mN2.g * 0.38;
          float rockyStrata = smoothstep(0.24, 0.76, ridgeCrease);
          float mSlope = clamp(1.0 - vMtnNormal.y, 0.0, 1.0);
          float sunSide = clamp(dot(normalize(vMtnNormal), normalize(uSunDir)) * 0.5 + 0.5, 0.0, 1.0);

          // Sculpted dark alpine granite/slate crags with cool twilight valley shadows
          vec3 slateRock = mix(vec3(0.11, 0.125, 0.155), vec3(0.29, 0.295, 0.32), rockyStrata * 0.68 + sunSide * 0.32);
          vec3 cleftShadow = vec3(0.08, 0.095, 0.13);
          vec3 mountainCol = mix(diffuseColor.rgb * 0.66, slateRock, clamp(mSlope * 1.15, 0.22, 0.88));
          mountainCol = mix(cleftShadow, mountainCol, 0.54 + 0.46 * ridgeCrease);

          // Crisp Dolomite snowpack clinging to alpine ridges, couloirs & upper faces
          float snowAlt = smoothstep(38.0, 82.0, vMtnPos.y + ridgeCrease * 34.0 - mN2.b * 14.0);
          float snowSlope = smoothstep(0.84, 0.20, mSlope);
          float snowMask = clamp(snowAlt * snowSlope, 0.0, 1.0);
          vec3 snowCol = mix(vec3(0.56, 0.62, 0.74), vec3(0.98, 0.94, 0.90), smoothstep(0.25, 0.80, sunSide));
          diffuseColor.rgb = mix(mountainCol, snowCol, snowMask * 0.94);`
        );
    };
    const mountainRing = new THREE.Mesh(mountainGeo, mountainMat);
    mountainRing.frustumCulled = false;
    parent.add(mountainRing);
  }

  // =================================================================================================
  // NIGHT FESTIVAL BIOME ACCENTS (ZERO EXTRA POINT LIGHTS) + 4 HORIZON SPEED TRAP CAMERA GATES
  // =================================================================================================
  {
    const festDummy = new THREE.Object3D();

    // 1. Golden Coast Flickering Beach Bonfires (crossed driftwood + animated HDR flame + warm sand glow decal + embers)
    const bonfireCoords: Array<[number, number]> = [
      [-232, -248],
      [-172, -304],
      [-108, -354],
      [-278, -190],
      [-48, -378],
    ];
    const logMat = new THREE.MeshStandardMaterial({ color: 0x3b281c, roughness: 0.92, metalness: 0.02 });
    const logGeo = new THREE.CylinderGeometry(0.11, 0.14, 1.85, 6);
    logGeo.rotateZ(Math.PI * 0.44);
    const fireConeGeo = new THREE.ConeGeometry(0.68, 2.05, 8, 4, true);
    fireConeGeo.translate(0, 1.02, 0);
    const fireMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: windTimeUniform,
        uNightMix: waterUniforms.uNightMix,
      },
      vertexShader: `
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec3 p = position;
          float sway = sin(uTime * 9.5 + p.y * 4.2 + position.x * 6.0) * 0.14 * uv.y;
          p.x += sway;
          p.z += cos(uTime * 8.2 + p.y * 3.8) * 0.11 * uv.y;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uNightMix;
        varying vec2 vUv;
        void main() {
          float flick = 0.78 + 0.22 * sin(uTime * 19.0 + vUv.y * 8.0) * cos(uTime * 13.0);
          float alpha = smoothstep(0.0, 0.18, vUv.y) * pow(1.0 - vUv.y, 1.25) * flick;
          vec3 core = vec3(1.0, 0.92, 0.55) * 2.4;
          vec3 outer = vec3(1.0, 0.34, 0.04) * 2.2;
          vec3 col = mix(core, outer, smoothstep(0.12, 0.78, vUv.y)) * (0.85 + uNightMix * 0.65);
          gl_FragColor = vec4(col, clamp(alpha * 0.92, 0.0, 1.0));
        }
      `,
    });
    const bonfireGlowGeo = new THREE.PlaneGeometry(14.0, 14.0);
    bonfireGlowGeo.rotateX(-Math.PI / 2);
    const bonfireGlowMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: windTimeUniform,
        uNightMix: waterUniforms.uNightMix,
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uNightMix;
        varying vec2 vUv;
        void main() {
          vec2 c = vUv * 2.0 - 1.0;
          float r2 = dot(c, c);
          if (r2 > 1.0) discard;
          float flick = 0.85 + 0.15 * sin(uTime * 14.0);
          float glow = pow(1.0 - r2, 2.3) * flick * (0.16 + uNightMix * 0.54);
          gl_FragColor = vec4(vec3(1.0, 0.44, 0.10) * glow * 1.4, glow);
        }
      `,
    });

    const emberPos: number[] = [];
    const emberPhase: number[] = [];
    for (const [bx, bz] of bonfireCoords) {
      const by = getOpenWorldVisualTerrainY(bx, bz);
      if (by < 0.8) continue;
      const bg = new THREE.Group();
      bg.position.set(bx, by, bz);
      for (let l = 0; l < 4; l++) {
        const log = new THREE.Mesh(logGeo, logMat);
        log.position.y = 0.24;
        log.rotation.y = (l / 4) * Math.PI + 0.25;
        bg.add(log);
      }
      const flame = new THREE.Mesh(fireConeGeo, fireMat);
      flame.position.y = 0.12;
      bg.add(flame);
      const glow = new THREE.Mesh(bonfireGlowGeo, bonfireGlowMat);
      glow.position.y = 0.08;
      glow.renderOrder = 3;
      bg.add(glow);
      parent.add(bg);

      for (let e = 0; e < 14; e++) {
        emberPos.push(bx + (Math.random() - 0.5) * 1.1, by + 0.4, bz + (Math.random() - 0.5) * 1.1);
        emberPhase.push(Math.random() * 6.28);
      }
    }

    // Drifting Bonfire Embers + Bioluminescent Jungle/Lagoon Fireflies (1 shared THREE.Points draw call!)
    const fireflyPos: number[] = [...emberPos];
    const fireflyMeta: number[] = [];
    for (let i = 0; i < emberPhase.length; i++) {
      fireflyMeta.push(emberPhase[i], 1.0); // type 1 = bonfire ember
    }
    const fireflyCount = isSoftwareGl ? 60 : 150;
    for (let i = 0; i < fireflyCount; i++) {
      // Scatter fireflies around Jungle & Emerald Lagoon groves
      const inLagoon = i % 2 === 0;
      const fx = inLagoon
        ? LAGOON_CENTER_X + (Math.random() - 0.5) * 185
        : -210 + (Math.random() - 0.5) * 230;
      const fz = inLagoon
        ? LAGOON_CENTER_Z + (Math.random() - 0.5) * 185
        : 165 + (Math.random() - 0.5) * 230;
      const fy = Math.max(LAGOON_WATER_Y + 0.8, getOpenWorldVisualTerrainY(fx, fz)) + 1.2 + Math.random() * 4.5;
      fireflyPos.push(fx, fy, fz);
      fireflyMeta.push(Math.random() * 6.28, 0.0); // type 0 = forest/lagoon firefly
    }

    const ffGeo = new THREE.BufferGeometry();
    ffGeo.setAttribute('position', new THREE.Float32BufferAttribute(fireflyPos, 3));
    ffGeo.setAttribute('aMeta', new THREE.Float32BufferAttribute(fireflyMeta, 2));
    const ffMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: windTimeUniform,
        uNightMix: waterUniforms.uNightMix,
      },
      vertexShader: `
        uniform float uTime;
        uniform float uNightMix;
        attribute vec2 aMeta;
        varying float vType;
        varying float vPulse;
        void main() {
          vType = aMeta.y;
          float ph = aMeta.x;
          vec3 p = position;
          if (vType > 0.5) {
            // Rising beach bonfire embers
            float cyc = fract(uTime * 0.42 + ph * 0.16);
            p.y += cyc * 6.2;
            p.x += sin(uTime * 2.4 + ph) * 0.65 * cyc;
            p.z += cos(uTime * 2.1 + ph) * 0.65 * cyc;
            vPulse = (1.0 - cyc) * (0.4 + uNightMix * 0.8);
          } else {
            // Drifting bioluminescent Jungle / Lagoon fireflies (visible at Sunset & Night)
            p.x += sin(uTime * 0.85 + ph) * 1.9;
            p.y += sin(uTime * 1.35 + ph * 1.7) * 0.75;
            p.z += cos(uTime * 0.75 + ph * 1.2) * 1.9;
            vPulse = (0.35 + 0.65 * pow(0.5 + 0.5 * sin(uTime * 2.6 + ph * 3.0), 2.0)) * smoothstep(0.15, 0.85, uNightMix);
          }
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float dist = max(6.0, -mv.z);
          gl_PointSize = clamp((vType > 0.5 ? 24.0 : 32.0) / (dist * 0.08 + 1.0), 1.5, 11.0) * step(0.02, vPulse);
        }
      `,
      fragmentShader: `
        varying float vType;
        varying float vPulse;
        void main() {
          if (vPulse <= 0.02) discard;
          vec2 c = gl_PointCoord * 2.0 - 1.0;
          float r2 = dot(c, c);
          if (r2 > 1.0) discard;
          float glow = exp(-r2 * 4.5) * vPulse;
          vec3 col = vType > 0.5 ? vec3(1.0, 0.58, 0.12) * 2.4 : vec3(0.42, 1.0, 0.72) * 2.2;
          gl_FragColor = vec4(col, clamp(glow, 0.0, 1.0));
        }
      `,
    });
    const fireflyPoints = new THREE.Points(ffGeo, ffMat);
    fireflyPoints.frustumCulled = false;
    fireflyPoints.renderOrder = 6;
    parent.add(fireflyPoints);

    // 2. Reflective Roadside Cat's-Eye Lane Studs & Curve Reflectors every ~12m across all winding roads (3 InstancedMeshes!)
    const studGeo = new THREE.BoxGeometry(0.22, 0.14, 0.34);
    const makeCatEyeMat = (baseHex: number, emissiveRgb: [number, number, number]) => {
      const m = new THREE.MeshStandardMaterial({
        color: baseHex,
        emissive: new THREE.Color(emissiveRgb[0], emissiveRgb[1], emissiveRgb[2]),
        emissiveIntensity: 4.0,
        roughness: 0.18,
      });
      // Registered with facadeMaterials: 0.0 in Morning/Noon, 0.65 Sunset, 3.25 * RGB(>1.25) = 4.0+ HDR bloom at Night!
      registerFacadeMat(m);
      return m;
    };
    const amberStudMat = makeCatEyeMat(0x2a2010, [1.30, 0.84, 0.14]);
    const whiteStudMat = makeCatEyeMat(0x252b34, [1.22, 1.28, 1.38]);
    const redStudMat = makeCatEyeMat(0x2c0e12, [1.40, 0.14, 0.18]);

    interface StudPose {
      x: number;
      y: number;
      z: number;
      yaw: number;
    }
    const amberPoses: StudPose[] = [];
    const whitePoses: StudPose[] = [];
    const redPoses: StudPose[] = [];

    const pushPolylineStuds = (
      sampleFn: (t: number) => { x: number; z: number },
      tMin: number,
      tMax: number,
      halfWidth: number
    ) => {
      let accDist = 0;
      let prev = sampleFn(tMin);
      const stepT = 2.0;
      const dirSign = tMax >= tMin ? 1 : -1;
      const totalSteps = Math.ceil(Math.abs(tMax - tMin) / stepT);
      for (let s = 1; s <= totalSteps; s++) {
        const t = tMin + dirSign * Math.min(Math.abs(tMax - tMin), s * stepT);
        const cur = sampleFn(t);
        const dx = cur.x - prev.x;
        const dz = cur.z - prev.z;
        const segLen = Math.hypot(dx, dz);
        accDist += segLen;
        if (accDist >= 12.0 && segLen > 0.01) {
          accDist = 0;
          const tx = dx / segLen;
          const tz = dz / segLen;
          // Right normal in XZ
          const nx = -tz;
          const nz = tx;
          const yaw = Math.atan2(tx, tz);
          // Curvature estimate to mark sharp outer bends with red reflectors
          const ahead = sampleFn(t + dirSign * 6.0);
          const behind = sampleFn(t - dirSign * 6.0);
          const d2x = ahead.x - 2 * cur.x + behind.x;
          const d2z = ahead.z - 2 * cur.z + behind.z;
          const curveSigned = d2x * nx + d2z * nz;
          for (const side of [-1, 1]) {
            const sx = cur.x + nx * (side * halfWidth);
            const sz = cur.z + nz * (side * halfWidth);
            const sy = getOpenWorldTerrainHeight(sx, sz) + OPEN_WORLD_ROAD_LIFT + 0.08;
            const pose: StudPose = { x: sx, y: sy, z: sz, yaw };
            // Outer edge of sharp curve gets crimson warning reflector; otherwise amber left / white right
            if (Math.abs(curveSigned) > 0.55 && curveSigned * side < 0) {
              redPoses.push(pose);
            } else if (side < 0) {
              amberPoses.push(pose);
            } else {
              whitePoses.push(pose);
            }
          }
        }
        prev = cur;
      }
    };

    // Winding North Jungle Canyon Pass, East Highland Ridge Pass, and West Jungle Trail (every 12m!)
    pushPolylineStuds((z) => ({ x: junglePassX(z), z }), 150, 404, 8.6);
    pushPolylineStuds((x) => ({ x, z: highlandPassZ(x) }), 150, 404, 8.6);
    pushPolylineStuds((x) => ({ x, z: westJunglePassZ(x) }), -150, -404, 8.2);

    // Scenic 360-degree Ring Road perimeter (~2576m / 216 = 11.9m spacing!)
    const ringStudCount = 216;
    for (let i = 0; i < ringStudCount; i++) {
      const ang = (i / ringStudCount) * Math.PI * 2;
      const cx = Math.cos(ang) * RING_ROAD_RADIUS;
      const cz = Math.sin(ang) * RING_ROAD_RADIUS;
      const rx = Math.cos(ang);
      const rz = Math.sin(ang);
      for (const side of [-1, 1]) {
        const sx = cx + rx * (side * 8.9);
        const sz = cz + rz * (side * 8.9);
        const sy = getOpenWorldTerrainHeight(sx, sz) + OPEN_WORLD_ROAD_LIFT + 0.08;
        const pose: StudPose = { x: sx, y: sy, z: sz, yaw: -ang };
        if (side > 0) {
          amberPoses.push(pose);
        } else {
          whitePoses.push(pose);
        }
      }
    }

    const buildStudMesh = (poses: StudPose[], mat: THREE.MeshStandardMaterial) => {
      if (poses.length === 0) return;
      const mesh = new THREE.InstancedMesh(studGeo, mat, poses.length);
      for (let i = 0; i < poses.length; i++) {
        const p = poses[i];
        festDummy.position.set(p.x, p.y, p.z);
        festDummy.rotation.set(0, p.yaw, 0);
        festDummy.scale.set(1, 1, 1);
        festDummy.updateMatrix();
        mesh.setMatrixAt(i, festDummy.matrix);
      }
      mesh.count = poses.length;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      parent.add(mesh);
    };
    buildStudMesh(amberPoses, amberStudMat);
    buildStudMesh(whitePoses, whiteStudMat);
    buildStudMesh(redPoses, redStudMat);

    // 3. Four Horizon Speed Trap Camera Gate Gantries at OPEN_WORLD_SPEED_TRAPS!
    const gateSteelMat = new THREE.MeshStandardMaterial({
      color: 0x1b212c,
      roughness: 0.36,
      metalness: 0.72,
    });
    const gateCyanMat = new THREE.MeshStandardMaterial({
      color: 0x051822,
      emissive: new THREE.Color(0x00e5ff),
      emissiveIntensity: 3.8,
      roughness: 0.15,
    });
    const gateAmberMat = new THREE.MeshStandardMaterial({
      color: 0x1a0c02,
      emissive: new THREE.Color(0xff6b2b),
      emissiveIntensity: 4.2,
      roughness: 0.15,
    });
    for (const trap of OPEN_WORLD_SPEED_TRAPS) {
      const ty = getOpenWorldTerrainHeight(trap.x, trap.z) + OPEN_WORLD_ROAD_LIFT;
      const gate = new THREE.Group();
      gate.position.set(trap.x, ty, trap.z);
      gate.rotation.y = trap.yaw;

      const halfSpan = trap.gateWidth * 0.5 + 0.9;
      for (const side of [-1, 1]) {
        const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.68, 7.6, 0.86), gateSteelMat);
        pylon.position.set(side * halfSpan, 3.8, 0);
        pylon.castShadow = !isSoftwareGl;
        gate.add(pylon);

        const strip = new THREE.Mesh(new THREE.BoxGeometry(0.14, 6.2, 0.92), gateCyanMat);
        strip.position.set(side * (halfSpan - 0.32), 3.7, 0);
        gate.add(strip);
      }
      // Overhead twin radar beam + glowing Horizon Speed Trap LED bar + camera pods
      const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(halfSpan * 2 + 1.2, 0.82, 0.96), gateSteelMat);
      crossBeam.position.set(0, 7.55, 0);
      crossBeam.castShadow = !isSoftwareGl;
      gate.add(crossBeam);

      const topLed = new THREE.Mesh(new THREE.BoxGeometry(halfSpan * 1.72, 0.24, 1.02), gateAmberMat);
      topLed.position.set(0, 7.55, 0);
      gate.add(topLed);

      for (const camX of [-2.4, 2.4]) {
        const pod = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.42, 0.72), gateSteelMat);
        pod.position.set(camX, 7.05, 0.2);
        const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.12, 10), gateCyanMat);
        lens.rotation.x = Math.PI * 0.5;
        lens.position.set(camX, 7.05, 0.56);
        gate.add(pod, lens);
      }

      parent.add(gate);
    }
  }

  return {
    lighthouseBeacon: null,
    getLighthouseBeacon: () => activeLighthouseBeacon,
    waterUniforms,
    floatingYacht: null,
    getFloatingYacht: () => activeFloatingYacht,
    petalUniforms: sharedPetalUniforms,
    originOffsetUniform,
    windTimeUniform,
    updateStreaming: (
      camX,
      camZ,
      camFwdX,
      camFwdZ,
      carX,
      carZ,
      onChunkLoaded,
      onChunkDisposed
    ) => {
      chunkLoadedHook = onChunkLoaded;
      chunkDisposedHook = onChunkDisposed;
      streamer.update(camX, camZ, camFwdX, camFwdZ, carX, carZ);
    },
    disposeStreamer: () => {
      streamer.disposeAll();
      setOpenWorldTreeColliders([]);
      for (const asset of sharedDisposableAssets) {
        asset.dispose();
      }
      sharedDisposableAssets.length = 0;
    },
  };
}
