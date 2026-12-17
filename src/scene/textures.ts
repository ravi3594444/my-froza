import * as THREE from 'three';

const ASPHALT_TEXTURE_URL = '/src/assets/images/tex_wet_asphalt_1797153328768.jpg';
const CLIFF_TEXTURE_URL = '/src/assets/images/tex_coastal_cliff_1797153329867.jpg';

export interface ProceduralTextureSet {
  carbonMap: THREE.CanvasTexture;
  carbonBump: THREE.CanvasTexture;
  asphaltMap: THREE.Texture;
  laneMarkings2Lane: THREE.CanvasTexture;
  laneMarkings3Lane: THREE.CanvasTexture;
  asphaltRoughness: THREE.CanvasTexture;
  asphaltBump: THREE.CanvasTexture;
  asphaltNormal: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  flareHalo: THREE.CanvasTexture;
  flareStreak: THREE.CanvasTexture;
  cliffMap: THREE.Texture;
  cliffBump: THREE.CanvasTexture;
  surfFoamMap: THREE.CanvasTexture;
  concreteWallMap: THREE.CanvasTexture;
  palmFrondMap: THREE.CanvasTexture;
  pineBoughMap: THREE.CanvasTexture;
  gantrySignCircuit: THREE.CanvasTexture;
  gantrySignStraight: THREE.CanvasTexture;
  chevronSignMap: THREE.CanvasTexture;
  freeroamGridMap: THREE.CanvasTexture;
  smokePuffMap: THREE.CanvasTexture;
  brakeDiscMap: THREE.CanvasTexture;
  startFinishMap: THREE.CanvasTexture;
  skylineFacadeMap: THREE.CanvasTexture;
  skylineEmissiveMap: THREE.CanvasTexture;
  skylineRoughnessMap: THREE.CanvasTexture;
  skylineMetalnessMap: THREE.CanvasTexture;
  semiRearDoorMap: THREE.CanvasTexture;
  groundDetailMap: THREE.CanvasTexture;
  jungleLeafMap: THREE.CanvasTexture;
  waterNormalMap: THREE.CanvasTexture;
  dispose: () => void;
}

function buildLaneOverlayCanvas(threeLane: boolean): HTMLCanvasElement {
  const laneW = 512;
  const laneH = 512;
  const canvas = document.createElement('canvas');
  canvas.width = laneW;
  canvas.height = laneH;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, laneW, laneH);

  // Very subtle wheel-track tonal darkening inside each lane (never creates hard brushed-metal streaks!)
  const drawLaneTireTracks = (center: number, trackHalfSpan: number) => {
    for (const offset of [-trackHalfSpan, trackHalfSpan]) {
      const cx = center + offset;
      const grad = ctx.createLinearGradient(cx - 28, 0, cx + 28, 0);
      grad.addColorStop(0, 'rgba(10, 11, 14, 0)');
      grad.addColorStop(0.5, 'rgba(10, 11, 14, 0.11)');
      grad.addColorStop(1, 'rgba(10, 11, 14, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(cx - 28, 0, 56, laneH);
    }
  };

  if (threeLane) {
    drawLaneTireTracks(laneW * 0.2, 24);
    drawLaneTireTracks(laneW * 0.5, 24);
    drawLaneTireTracks(laneW * 0.8, 24);
  } else {
    drawLaneTireTracks(laneW * 0.27, 30);
    drawLaneTireTracks(laneW * 0.73, 30);
  }

  // Grounded verge ambient-occlusion & warm roadside dust feathering along outer asphalt edges
  const leftDust = ctx.createLinearGradient(0, 0, 42, 0);
  leftDust.addColorStop(0, 'rgba(24, 22, 18, 0.56)');
  leftDust.addColorStop(0.35, 'rgba(84, 70, 52, 0.34)');
  leftDust.addColorStop(0.7, 'rgba(72, 62, 48, 0.12)');
  leftDust.addColorStop(1, 'rgba(72, 62, 48, 0)');
  ctx.fillStyle = leftDust;
  ctx.fillRect(0, 0, 42, laneH);

  const rightDust = ctx.createLinearGradient(laneW, 0, laneW - 42, 0);
  rightDust.addColorStop(0, 'rgba(24, 22, 18, 0.56)');
  rightDust.addColorStop(0.35, 'rgba(84, 70, 52, 0.34)');
  rightDust.addColorStop(0.7, 'rgba(72, 62, 48, 0.12)');
  rightDust.addColorStop(1, 'rgba(72, 62, 48, 0)');
  ctx.fillStyle = rightDust;
  ctx.fillRect(laneW - 42, 0, 42, laneH);

  // Weathered European mountain-pass solid off-white shoulder lines (stone-worn, never pure neon white)
  ctx.fillStyle = 'rgba(218, 210, 198, 0.80)';
  ctx.fillRect(26, 0, 8, laneH);
  ctx.fillRect(laneW - 34, 0, 8, laneH);

  if (threeLane) {
    // 3-lane Expressway: faded amber inner accent + weathered off-white dashed dividers
    ctx.fillStyle = 'rgba(222, 162, 58, 0.68)';
    ctx.fillRect(38, 0, 3, laneH);
    ctx.fillStyle = 'rgba(220, 214, 204, 0.78)';
    const dashH = 144;
    for (let y = 24; y < laneH; y += 256) {
      ctx.fillRect(Math.round(laneW * 0.355) - 3, y, 6, dashH);
      ctx.fillRect(Math.round(laneW * 0.645) - 3, y, 6, dashH);
    }
  } else {
    // 2-lane Alpine Pass: weathered warm off-white dashed centerline
    ctx.fillStyle = 'rgba(216, 208, 194, 0.68)';
    const dashH = 128;
    for (let y = 32; y < laneH; y += 256) {
      ctx.fillRect(laneW * 0.5 - 3, y, 6, dashH);
    }
  }

  // Realistic crushed-stone aggregate wear & tire scuffing through painted lines
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 820; i++) {
    const x = Math.abs((Math.sin(i * 41.3) * 43758.5) % 1) * laneW;
    const y = Math.abs((Math.sin(i * 93.7) * 19341.1) % 1) * laneH;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(0,0,0,0.34)' : 'rgba(0,0,0,0.20)';
    ctx.fillRect(x, y, 3.0, 2.2);
  }
  ctx.globalCompositeOperation = 'source-over';
  return canvas;
}

function buildHighwaySignTexture(
  title: string,
  subtitle: string,
  routeBadge: string
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  // Authentic California Interstate / Pacific Coast Highway reflective deep emerald green
  const bg = ctx.createLinearGradient(0, 0, 0, 256);
  bg.addColorStop(0, '#0a5c3d');
  bg.addColorStop(1, '#07452e');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1024, 256);

  // Subtle brushed reflective metal sheen lines
  ctx.fillStyle = 'rgba(255,255,255,0.035)';
  for (let y = 0; y < 256; y += 6) {
    ctx.fillRect(0, y, 1024, 2);
  }

  // Crisp reflective white outer border
  ctx.strokeStyle = '#f1f5f9';
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, 996, 228);

  // Highway 1 California Route Shield on left
  ctx.fillStyle = '#063d28';
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.roundRect(44, 48, 128, 156, 24);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#e2e8f0';
  ctx.font = 'bold 24px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('CA HWY', 108, 86);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 78px sans-serif';
  ctx.fillText(routeBadge, 108, 174);

  // Main highway title & subtitle (clamped with generous clearance before lane arrows)
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 48px sans-serif';
  ctx.fillText(title, 202, 116, 612);

  ctx.fillStyle = '#fde68a';
  ctx.font = '600 26px sans-serif';
  ctx.fillText(subtitle, 202, 170, 612);

  // Crisp downward lane arrows in dedicated right column
  ctx.fillStyle = '#ffffff';
  for (const ax of [868, 948]) {
    ctx.fillRect(ax - 6, 78, 12, 66);
    ctx.beginPath();
    ctx.moveTo(ax - 22, 134);
    ctx.lineTo(ax + 22, 134);
    ctx.lineTo(ax, 174);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createProceduralTextures(maxAnisotropy: number): ProceduralTextureSet {
  const created: THREE.Texture[] = [];
  const loader = new THREE.TextureLoader();

  // 1. 2x2 Twill Carbon Fiber (Albedo + Micro-Weave Bump)
  const carbonCanvas = document.createElement('canvas');
  carbonCanvas.width = 128;
  carbonCanvas.height = 128;
  const cctx = carbonCanvas.getContext('2d')!;
  cctx.fillStyle = '#121318';
  cctx.fillRect(0, 0, 128, 128);

  const carbonBumpCanvas = document.createElement('canvas');
  carbonBumpCanvas.width = 128;
  carbonBumpCanvas.height = 128;
  const cbctx = carbonBumpCanvas.getContext('2d')!;
  cbctx.fillStyle = '#606060';
  cbctx.fillRect(0, 0, 128, 128);

  const cell = 8;
  for (let y = 0; y < 128; y += cell) {
    for (let x = 0; x < 128; x += cell) {
      const idx = (x / cell + y / cell) % 4;
      const isWarp = idx < 2;
      const g = cctx.createLinearGradient(
        x,
        y,
        isWarp ? x + cell : x,
        isWarp ? y : y + cell
      );
      if (isWarp) {
        g.addColorStop(0, '#14161c');
        g.addColorStop(0.5, '#2b2e38');
        g.addColorStop(1, '#101218');
      } else {
        g.addColorStop(0, '#0d0f14');
        g.addColorStop(0.5, '#21242d');
        g.addColorStop(1, '#0b0c10');
      }
      cctx.fillStyle = g;
      cctx.fillRect(x, y, cell, cell);

      cbctx.fillStyle = isWarp ? '#b8b8b8' : '#4a4a4a';
      cbctx.fillRect(x + 1, y + 1, cell - 2, cell - 2);
    }
  }

  const carbonMap = new THREE.CanvasTexture(carbonCanvas);
  carbonMap.colorSpace = THREE.SRGBColorSpace;
  carbonMap.wrapS = carbonMap.wrapT = THREE.RepeatWrapping;
  carbonMap.repeat.set(16, 16);
  carbonMap.anisotropy = maxAnisotropy;
  created.push(carbonMap);

  const carbonBump = new THREE.CanvasTexture(carbonBumpCanvas);
  carbonBump.wrapS = carbonBump.wrapT = THREE.RepeatWrapping;
  carbonBump.repeat.set(16, 16);
  carbonBump.anisotropy = maxAnisotropy;
  created.push(carbonBump);

  // 2. Isotropic 1:1 Mineral Basalt Asphalt Albedo (512x512 seamless crushed-stone aggregate, ZERO longitudinal striping!)
  const asphSize = 512;
  const asphCanvas = document.createElement('canvas');
  asphCanvas.width = asphSize;
  asphCanvas.height = asphSize;
  const actx = asphCanvas.getContext('2d')!;
  const aImg = actx.createImageData(asphSize, asphSize);
  const smoothHeight = new Float32Array(asphSize * asphSize);

  for (let y = 0; y < asphSize; y++) {
    const ny = (y / asphSize) * Math.PI * 2;
    for (let x = 0; x < asphSize; x++) {
      const nx = (x / asphSize) * Math.PI * 2;
      // Gentle isotropic binder variation (equal X & Y frequency -> zero directional streaking!)
      const isoPatch =
        Math.sin(nx * 2 + Math.cos(ny * 2)) * 0.38 +
        Math.cos(ny * 3 - Math.sin(nx * 3)) * 0.34 +
        Math.sin((nx + ny) * 2) * 0.28;
      // Crisp fine crushed-stone mineral specks (1px & 2px isotropic)
      const h1 = Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1;
      const h2 = Math.abs(Math.sin((x >> 1) * 39.346 + (y >> 1) * 11.135) * 24634.6345) % 1;
      const speck = h1 > 0.92 ? 0.38 : h1 < 0.08 ? -0.26 : 0;
      const micro = h1 * 0.48 + h2 * 0.52 - 0.5 + speck * 0.45;

      // Authentic dark-charcoal crushed-basalt tarmac (RGB 52..84)
      const baseLum = 64 + isoPatch * 3.8 + micro * 20.0;
      const r = Math.max(38, Math.min(108, Math.round(baseLum * 1.005)));
      const g = Math.max(39, Math.min(108, Math.round(baseLum * 1.0)));
      const b = Math.max(41, Math.min(112, Math.round(baseLum * 1.018)));
      const idx = (y * asphSize + x) * 4;
      aImg.data[idx] = r;
      aImg.data[idx + 1] = g;
      aImg.data[idx + 2] = b;
      aImg.data[idx + 3] = 255;
      smoothHeight[y * asphSize + x] = 0.5 + isoPatch * 0.08 + micro * 0.28;
    }
  }
  actx.putImageData(aImg, 0, 0);

  const asphaltMap: THREE.Texture = new THREE.CanvasTexture(asphCanvas);
  asphaltMap.colorSpace = THREE.SRGBColorSpace;
  asphaltMap.wrapS = asphaltMap.wrapT = THREE.RepeatWrapping;
  asphaltMap.anisotropy = maxAnisotropy;
  created.push(asphaltMap);
  // Keep URL constant referenced cleanly for static bundlers
  void ASPHALT_TEXTURE_URL;

  // 2b. Crisp Alpha-Masked Highway Lane Markings (2-lane scenic & 3-lane expressway)
  const laneMarkings2Lane = new THREE.CanvasTexture(buildLaneOverlayCanvas(false));
  laneMarkings2Lane.colorSpace = THREE.SRGBColorSpace;
  laneMarkings2Lane.wrapS = laneMarkings2Lane.wrapT = THREE.RepeatWrapping;
  laneMarkings2Lane.anisotropy = maxAnisotropy;
  created.push(laneMarkings2Lane);

  const laneMarkings3Lane = new THREE.CanvasTexture(buildLaneOverlayCanvas(true));
  laneMarkings3Lane.colorSpace = THREE.SRGBColorSpace;
  laneMarkings3Lane.wrapS = laneMarkings3Lane.wrapT = THREE.RepeatWrapping;
  laneMarkings3Lane.anisotropy = maxAnisotropy;
  created.push(laneMarkings3Lane);

  // 2c. 1024x1024 Isotropic 1:1 World-Space Micro-Aggregate Asphalt Roughness + Normal Maps
  // Strictly isotropic crushed-basalt grain (NO longitudinal stripes baked into repeating tile!)
  // Macro road wear & gentle wheel-track polish are applied analytically in world space via roadAsphaltMat.
  const detailSize = 1024;
  const detailMask = detailSize - 1;
  const microHeight = new Float32Array(detailSize * detailSize);
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = detailSize;
  roughCanvas.height = detailSize;
  const rgctx = roughCanvas.getContext('2d')!;
  const rImg = rgctx.createImageData(detailSize, detailSize);

  const hash2i = (ix: number, iy: number): number => {
    let n = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) * (1 / 4294967296);
  };

  // Smooth tileable value-noise helper for organic pebble/bitumen pockets
  const smoothNoise = (fx: number, fy: number, period: number): number => {
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const ux = tx * tx * (3 - 2 * tx);
    const uy = ty * ty * (3 - 2 * ty);
    const ix0 = ((x0 % period) + period) % period;
    const iy0 = ((y0 % period) + period) % period;
    const ix1 = (ix0 + 1) % period;
    const iy1 = (iy0 + 1) % period;
    const a = hash2i(ix0, iy0);
    const b = hash2i(ix1, iy0);
    const c = hash2i(ix0, iy1);
    const d = hash2i(ix1, iy1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };

  for (let y = 0; y < detailSize; y++) {
    const v = y / detailSize;
    const yHalf = y >>> 1;
    const yQ = y >>> 2;
    const rowOff = y * detailSize;
    for (let x = 0; x < detailSize; x++) {
      const u = x / detailSize;

      // Multi-octave strictly isotropic crushed-basalt stone grain (1px grit + 2px chips + 4px pebble + 16px bitumen blotch)
      const g1 = hash2i(x, y);
      const g2 = hash2i(x >>> 1, yHalf);
      const g4 = hash2i(x >>> 2, yQ);
      const pebble = smoothNoise(u * 128, v * 128, 128);
      const blotch = smoothNoise(u * 16, v * 16, 16);
      const aggregate = g1 * 0.28 + g2 * 0.26 + g4 * 0.20 + pebble * 0.26;

      // Natural mineral tarmac roughness: 0.54 (polished stone chip tops) to 0.84 (porous bitumen pits)
      const rough = Math.max(
        0.50,
        Math.min(0.86, 0.67 + (aggregate - 0.5) * 0.24 + (blotch - 0.5) * 0.14)
      );
      const byte = Math.round(rough * 255);
      const idx = (rowOff + x) * 4;
      rImg.data[idx] = byte;
      rImg.data[idx + 1] = byte;
      rImg.data[idx + 2] = byte;
      rImg.data[idx + 3] = 255;

      // Isotropic stone micro-relief heightfield for crisp grazing-angle sun sparkle
      microHeight[rowOff + x] = 0.5 + (aggregate - 0.5) * 0.54 + (blotch - 0.5) * 0.08;
    }
  }
  rgctx.putImageData(rImg, 0, 0);

  const asphaltRoughness = new THREE.CanvasTexture(roughCanvas);
  asphaltRoughness.wrapS = asphaltRoughness.wrapT = THREE.RepeatWrapping;
  asphaltRoughness.anisotropy = maxAnisotropy;
  created.push(asphaltRoughness);

  // 2d. Crisp 1024x1024 Tangent-Space Asphalt Micro-Grain Normal Map (Sobel gradient over isotropic tileable heightfield)
  const normCanvas = document.createElement('canvas');
  normCanvas.width = detailSize;
  normCanvas.height = detailSize;
  const nctx = normCanvas.getContext('2d')!;
  const nImg = nctx.createImageData(detailSize, detailSize);
  const normalStrength = 1.85;
  for (let y = 0; y < detailSize; y++) {
    const ym = ((y - 1) & detailMask) * detailSize;
    const y0 = y * detailSize;
    const yp = ((y + 1) & detailMask) * detailSize;
    for (let x = 0; x < detailSize; x++) {
      const xm = (x - 1) & detailMask;
      const xp = (x + 1) & detailMask;
      const tl = microHeight[ym + xm];
      const t = microHeight[ym + x];
      const tr = microHeight[ym + xp];
      const l = microHeight[y0 + xm];
      const r = microHeight[y0 + xp];
      const bl = microHeight[yp + xm];
      const b = microHeight[yp + x];
      const br = microHeight[yp + xp];
      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * 0.25 * normalStrength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * 0.25 * normalStrength;
      const invLen = 1 / Math.hypot(-dx, -dy, 1.0);
      const nx = -dx * invLen;
      const ny = -dy * invLen;
      const nz = invLen;
      const i = (y0 + x) * 4;
      nImg.data[i] = Math.round((nx * 0.5 + 0.5) * 255);
      nImg.data[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      nImg.data[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      nImg.data[i + 3] = 255;
    }
  }
  nctx.putImageData(nImg, 0, 0);
  const asphaltNormal = new THREE.CanvasTexture(normCanvas);
  asphaltNormal.wrapS = asphaltNormal.wrapT = THREE.RepeatWrapping;
  asphaltNormal.anisotropy = maxAnisotropy;
  created.push(asphaltNormal);

  // 2e. Compact 256x256 Micro-Bump Map (retained for legacy fallback callers)
  const bumpSize = 256;
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = bumpSize;
  bumpCanvas.height = bumpSize;
  const bctx = bumpCanvas.getContext('2d')!;
  const imgData = bctx.createImageData(bumpSize, bumpSize);
  for (let y = 0; y < bumpSize; y++) {
    const sy = (y * 4) * detailSize;
    for (let x = 0; x < bumpSize; x++) {
      const h = microHeight[sy + x * 4];
      const v = Math.max(0, Math.min(255, Math.round(128 + (h - 0.5) * 160)));
      const i = (y * bumpSize + x) * 4;
      imgData.data[i] = v;
      imgData.data[i + 1] = v;
      imgData.data[i + 2] = v;
      imgData.data[i + 3] = 255;
    }
  }
  bctx.putImageData(imgData, 0, 0);
  const asphaltBump = new THREE.CanvasTexture(bumpCanvas);
  asphaltBump.wrapS = asphaltBump.wrapT = THREE.RepeatWrapping;
  asphaltBump.anisotropy = maxAnisotropy;
  created.push(asphaltBump);

  // 3. Sculpted Automotive Underbody, Splitter & 4-Tire Contact Shadow AO Map (256x512)
  const shCanvas = document.createElement('canvas');
  shCanvas.width = 256;
  shCanvas.height = 512;
  const sctx = shCanvas.getContext('2d')!;
  sctx.clearRect(0, 0, 256, 512);

  // Soft outer ambient-occlusion penumbra hugging the vehicle silhouette
  sctx.save();
  sctx.translate(128, 256);
  sctx.scale(1.0, 2.05);
  const outerGrad = sctx.createRadialGradient(0, 0, 38, 0, 0, 118);
  outerGrad.addColorStop(0.0, 'rgba(0,0,0,0.88)');
  outerGrad.addColorStop(0.55, 'rgba(0,0,0,0.62)');
  outerGrad.addColorStop(0.82, 'rgba(0,0,0,0.22)');
  outerGrad.addColorStop(1.0, 'rgba(0,0,0,0)');
  sctx.fillStyle = outerGrad;
  sctx.fillRect(-128, -128, 256, 256);
  sctx.restore();

  // Deep under-chassis flat-floor, front splitter & rear diffuser contact core
  const drawSoftEllipse = (cx: number, cy: number, rx: number, ry: number, alpha: number) => {
    sctx.save();
    sctx.translate(cx, cy);
    sctx.scale(rx, ry);
    const g = sctx.createRadialGradient(0, 0, 0.15, 0, 0, 1.0);
    g.addColorStop(0, `rgba(0,0,0,${alpha})`);
    g.addColorStop(0.65, `rgba(0,0,0,${(alpha * 0.65).toFixed(3)})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    sctx.fillStyle = g;
    sctx.beginPath();
    sctx.arc(0, 0, 1, 0, Math.PI * 2);
    sctx.fill();
    sctx.restore();
  };
  drawSoftEllipse(128, 256, 78, 198, 0.82); // Chassis belly
  drawSoftEllipse(128, 86, 76, 36, 0.72); // Front aero splitter lip
  drawSoftEllipse(128, 426, 78, 38, 0.76); // Rear diffuser & venturi tunnel
  // 4 high-contrast tire contact patches so wheels look physically pressed into asphalt
  drawSoftEllipse(56, 134, 24, 44, 0.94); // FL tire
  drawSoftEllipse(200, 134, 24, 44, 0.94); // FR tire
  drawSoftEllipse(54, 374, 28, 48, 0.95); // RL wide rear tire
  drawSoftEllipse(202, 374, 28, 48, 0.95); // RR wide rear tire

  const contactShadow = new THREE.CanvasTexture(shCanvas);
  contactShadow.anisotropy = maxAnisotropy;
  created.push(contactShadow);

  // 4. Golden-Hour Lens Flare Halo Sprite
  const fhCanvas = document.createElement('canvas');
  fhCanvas.width = 256;
  fhCanvas.height = 256;
  const fhctx = fhCanvas.getContext('2d')!;
  const fhGrad = fhctx.createRadialGradient(128, 128, 2, 128, 128, 126);
  fhGrad.addColorStop(0, 'rgba(255, 248, 224, 1)');
  fhGrad.addColorStop(0.18, 'rgba(255, 195, 110, 0.85)');
  fhGrad.addColorStop(0.45, 'rgba(255, 115, 50, 0.28)');
  fhGrad.addColorStop(0.75, 'rgba(180, 60, 110, 0.08)');
  fhGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  fhctx.fillStyle = fhGrad;
  fhctx.fillRect(0, 0, 256, 256);
  const flareHalo = new THREE.CanvasTexture(fhCanvas);
  flareHalo.colorSpace = THREE.SRGBColorSpace;
  created.push(flareHalo);

  // 5. Anamorphic Horizontal Lens Flare Streak
  const fsCanvas = document.createElement('canvas');
  fsCanvas.width = 256;
  fsCanvas.height = 64;
  const fsctx = fsCanvas.getContext('2d')!;
  const fsGrad = fsctx.createLinearGradient(0, 32, 256, 32);
  fsGrad.addColorStop(0, 'rgba(255,140,60,0)');
  fsGrad.addColorStop(0.35, 'rgba(255,170,95,0.35)');
  fsGrad.addColorStop(0.5, 'rgba(255,245,215,0.95)');
  fsGrad.addColorStop(0.65, 'rgba(255,170,95,0.35)');
  fsGrad.addColorStop(1, 'rgba(255,140,60,0)');
  fsctx.fillStyle = fsGrad;
  fsctx.fillRect(0, 26, 256, 12);
  const flareStreak = new THREE.CanvasTexture(fsCanvas);
  flareStreak.colorSpace = THREE.SRGBColorSpace;
  created.push(flareStreak);

  // 6. Photorealistic Coastal Basalt & Sandstone Cliff Rock Texture + Stratified Rock Micro-Bump
  const cliffMap = loader.load(CLIFF_TEXTURE_URL);
  cliffMap.colorSpace = THREE.SRGBColorSpace;
  cliffMap.wrapS = cliffMap.wrapT = THREE.RepeatWrapping;
  cliffMap.repeat.set(6, 4);
  cliffMap.anisotropy = maxAnisotropy;
  created.push(cliffMap);

  const cbCanvas = document.createElement('canvas');
  cbCanvas.width = 256;
  cbCanvas.height = 256;
  const clbCtx = cbCanvas.getContext('2d')!;
  const clbImg = clbCtx.createImageData(256, 256);
  for (let y = 0; y < 256; y++) {
    const ny = (y / 256) * Math.PI * 2;
    for (let x = 0; x < 256; x++) {
      const nx = (x / 256) * Math.PI * 2;
      // Layered sedimentary/basalt strata fissures + micro-grit
      const strata =
        Math.sin(ny * 7 + Math.sin(nx * 2) * 0.8) * 0.42 +
        Math.cos(ny * 15 + nx * 3) * 0.25 +
        Math.sin(nx * 11 - ny * 9) * 0.18;
      const grit = Math.sin(x * 1.9 + y * 2.7) * 0.15;
      const v = Math.max(0, Math.min(255, Math.round(128 + (strata + grit) * 95)));
      const idx = (y * 256 + x) * 4;
      clbImg.data[idx] = v;
      clbImg.data[idx + 1] = v;
      clbImg.data[idx + 2] = v;
      clbImg.data[idx + 3] = 255;
    }
  }
  clbCtx.putImageData(clbImg, 0, 0);
  const cliffBump = new THREE.CanvasTexture(cbCanvas);
  cliffBump.wrapS = cliffBump.wrapT = THREE.RepeatWrapping;
  cliffBump.repeat.set(6, 4);
  cliffBump.anisotropy = maxAnisotropy;
  created.push(cliffBump);

  // 7. Soft Breaking Surf Foam Ring around offshore coastal sea stacks
  const foamCanvas = document.createElement('canvas');
  foamCanvas.width = 128;
  foamCanvas.height = 128;
  const fctx = foamCanvas.getContext('2d')!;
  const foamGrad = fctx.createRadialGradient(64, 64, 24, 64, 64, 62);
  foamGrad.addColorStop(0, 'rgba(255, 244, 232, 0)');
  foamGrad.addColorStop(0.45, 'rgba(240, 236, 232, 0.55)');
  foamGrad.addColorStop(0.72, 'rgba(220, 224, 230, 0.26)');
  foamGrad.addColorStop(1, 'rgba(220, 224, 230, 0)');
  fctx.fillStyle = foamGrad;
  fctx.fillRect(0, 0, 128, 128);
  const surfFoamMap = new THREE.CanvasTexture(foamCanvas);
  surfFoamMap.colorSpace = THREE.SRGBColorSpace;
  created.push(surfFoamMap);

  // 8. Weathered Concrete Highway Retaining Wall & Jersey Barrier Texture
  const cwCanvas = document.createElement('canvas');
  cwCanvas.width = 256;
  cwCanvas.height = 256;
  const cwCtx = cwCanvas.getContext('2d')!;
  cwCtx.fillStyle = '#5c606b';
  cwCtx.fillRect(0, 0, 256, 256);
  // Concrete grain & subtle vertical coastal rain weathering streaks
  for (let i = 0; i < 2400; i++) {
    const x = Math.abs((Math.sin(i * 19.7) * 43758.5) % 1) * 256;
    const y = Math.abs((Math.sin(i * 63.1) * 19341.3) % 1) * 256;
    const tone = 72 + Math.floor(Math.abs(Math.sin(i * 4.3)) * 38);
    cwCtx.fillStyle = `rgb(${tone},${tone + 2},${tone + 5})`;
    cwCtx.fillRect(x, y, 2, 3);
  }
  for (let x = 0; x < 256; x += 64) {
    // Architectural panel expansion seams + subtle rain staining
    cwCtx.fillStyle = 'rgba(22, 24, 30, 0.55)';
    cwCtx.fillRect(x, 0, 3, 256);
    const stain = cwCtx.createLinearGradient(x + 4, 0, x + 4, 150);
    stain.addColorStop(0, 'rgba(28, 30, 36, 0.26)');
    stain.addColorStop(1, 'rgba(28, 30, 36, 0)');
    cwCtx.fillStyle = stain;
    cwCtx.fillRect(x + 4, 0, 18, 150);
  }
  // Darker base splash zone near asphalt
  const splash = cwCtx.createLinearGradient(0, 195, 0, 256);
  splash.addColorStop(0, 'rgba(18, 20, 26, 0)');
  splash.addColorStop(1, 'rgba(18, 20, 26, 0.55)');
  cwCtx.fillStyle = splash;
  cwCtx.fillRect(0, 195, 256, 61);

  const concreteWallMap = new THREE.CanvasTexture(cwCanvas);
  concreteWallMap.colorSpace = THREE.SRGBColorSpace;
  concreteWallMap.wrapS = concreteWallMap.wrapT = THREE.RepeatWrapping;
  concreteWallMap.anisotropy = maxAnisotropy;
  created.push(concreteWallMap);

  // 9. Crisp Alpha-Cutout California Coastal Palm Frond Texture (feathered leaflets, zero boxy silhouette)
  const pfCanvas = document.createElement('canvas');
  pfCanvas.width = 256;
  pfCanvas.height = 256;
  const pfCtx = pfCanvas.getContext('2d')!;
  pfCtx.clearRect(0, 0, 256, 256);

  // Central woody stem (rachis) running from bottom center (128, 252) to tip (128, 14)
  const stemGrad = pfCtx.createLinearGradient(128, 252, 128, 14);
  stemGrad.addColorStop(0, '#3a4a24');
  stemGrad.addColorStop(0.5, '#2d4b23');
  stemGrad.addColorStop(1, '#4c6a2c');
  pfCtx.strokeStyle = stemGrad;
  pfCtx.lineWidth = 7;
  pfCtx.lineCap = 'round';
  pfCtx.beginPath();
  pfCtx.moveTo(128, 252);
  pfCtx.lineTo(128, 18);
  pfCtx.stroke();

  // 28 paired sweeping feathered palm leaflets along both sides of the rachis
  for (let i = 0; i < 28; i++) {
    const t = i / 27;
    const y = 232 - t * 204;
    const span = Math.sin(Math.pow(t, 0.72) * Math.PI) * 112 + 12;
    for (const side of [-1, 1]) {
      const tipX = 128 + side * span;
      const tipY = y - 24 - (1 - t) * 14;
      const ctrlX = 128 + side * span * 0.52;
      const ctrlY = y - 18;

      const leafGrad = pfCtx.createLinearGradient(128, y, tipX, tipY);
      leafGrad.addColorStop(0, '#1f3b1e');
      leafGrad.addColorStop(0.6, '#2f5425');
      leafGrad.addColorStop(1, '#5d7a31');
      pfCtx.strokeStyle = leafGrad;
      pfCtx.lineWidth = 5.2 - t * 2.4;
      pfCtx.beginPath();
      pfCtx.moveTo(128, y);
      pfCtx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
      pfCtx.stroke();
    }
  }
  const palmFrondMap = new THREE.CanvasTexture(pfCanvas);
  palmFrondMap.colorSpace = THREE.SRGBColorSpace;
  palmFrondMap.anisotropy = maxAnisotropy;
  created.push(palmFrondMap);

  // 10. Crisp Alpha-Cutout Organic Monterey Cypress / Coastal Pine Needle Bough Cluster
  const pbCanvas = document.createElement('canvas');
  pbCanvas.width = 256;
  pbCanvas.height = 256;
  const pbCtx = pbCanvas.getContext('2d')!;
  pbCtx.clearRect(0, 0, 256, 256);

  // Layered irregular organic needle sub-clusters (replaces blocky dodecahedrons!)
  for (let k = 0; k < 58; k++) {
    const angle = k * 2.39996;
    const r = Math.sqrt(k / 58) * 90;
    const cx = 128 + Math.cos(angle) * r * 1.05;
    const cy = 128 + Math.sin(angle) * r * 0.85;
    const rad = 16 + ((k * 7) % 16);

    // Draw radial pine needle fan inside each cluster
    const light = 0.72 + (1 - cy / 256) * 0.45;
    const baseR = Math.round(34 * light);
    const baseG = Math.round(62 * light);
    const baseB = Math.round(42 * light);
    pbCtx.fillStyle = `rgb(${baseR},${baseG},${baseB})`;
    pbCtx.beginPath();
    pbCtx.arc(cx, cy, rad * 0.68, 0, Math.PI * 2);
    pbCtx.fill();

    pbCtx.strokeStyle = `rgb(${Math.min(255, baseR + 18)},${Math.min(255, baseG + 26)},${Math.min(255, baseB + 12)})`;
    pbCtx.lineWidth = 2.6;
    for (let n = 0; n < 10; n++) {
      const na = (n / 10) * Math.PI * 2 + k;
      pbCtx.beginPath();
      pbCtx.moveTo(cx, cy);
      pbCtx.lineTo(cx + Math.cos(na) * rad * 1.15, cy + Math.sin(na) * rad * 0.95);
      pbCtx.stroke();
    }
  }
  const pineBoughMap = new THREE.CanvasTexture(pbCanvas);
  pineBoughMap.colorSpace = THREE.SRGBColorSpace;
  pineBoughMap.anisotropy = maxAnisotropy;
  created.push(pineBoughMap);

  // 11. Authentic Pacific Coast Highway Overhead Gantry Signs
  const gantrySignCircuit = buildHighwaySignTexture(
    'PACIFIC COAST CIRCUIT',
    'BIG SUR CLIFFSIDE · 2.1 KM LOOP',
    '1'
  );
  gantrySignCircuit.anisotropy = maxAnisotropy;
  created.push(gantrySignCircuit);

  const gantrySignStraight = buildHighwaySignTexture(
    'SUNSET STRAIGHTWAY',
    'OPEN COASTAL EXPRESSWAY · NO CURVES',
    '1'
  );
  gantrySignStraight.anisotropy = maxAnisotropy;
  created.push(gantrySignStraight);

  // 12. Reflective Amber/Black Highway Curve Chevron Sign
  const chCanvas = document.createElement('canvas');
  chCanvas.width = 128;
  chCanvas.height = 160;
  const chCtx = chCanvas.getContext('2d')!;
  chCtx.fillStyle = '#f59e0b';
  chCtx.fillRect(0, 0, 128, 160);
  chCtx.strokeStyle = '#111318';
  chCtx.lineWidth = 8;
  chCtx.strokeRect(4, 4, 120, 152);
  chCtx.fillStyle = '#111318';
  chCtx.beginPath();
  chCtx.moveTo(32, 22);
  chCtx.lineTo(64, 22);
  chCtx.lineTo(100, 80);
  chCtx.lineTo(64, 138);
  chCtx.lineTo(32, 138);
  chCtx.lineTo(68, 80);
  chCtx.closePath();
  chCtx.fill();
  const chevronSignMap = new THREE.CanvasTexture(chCanvas);
  chevronSignMap.colorSpace = THREE.SRGBColorSpace;
  created.push(chevronSignMap);

  // 13. Seamless 80m x 80m Square Drift Arena Tarmac Grid Overlay (10x10 per 800m toroidal tile)
  const fgCanvas = document.createElement('canvas');
  fgCanvas.width = 512;
  fgCanvas.height = 512;
  const fgCtx = fgCanvas.getContext('2d')!;
  fgCtx.clearRect(0, 0, 512, 512);

  // Subtle dark rubber wear bands along the cross-avenues
  const hWear = fgCtx.createLinearGradient(0, 200, 0, 312);
  hWear.addColorStop(0, 'rgba(5, 7, 12, 0)');
  hWear.addColorStop(0.5, 'rgba(5, 7, 12, 0.24)');
  hWear.addColorStop(1, 'rgba(5, 7, 12, 0)');
  fgCtx.fillStyle = hWear;
  fgCtx.fillRect(0, 200, 512, 112);

  const vWear = fgCtx.createLinearGradient(200, 0, 312, 0);
  vWear.addColorStop(0, 'rgba(5, 7, 12, 0)');
  vWear.addColorStop(0.5, 'rgba(5, 7, 12, 0.24)');
  vWear.addColorStop(1, 'rgba(5, 7, 12, 0)');
  fgCtx.fillStyle = vWear;
  fgCtx.fillRect(200, 0, 112, 512);

  // Crisp square block perimeter lines (refined weathered white motorsport tarmac markings)
  fgCtx.fillStyle = 'rgba(226, 234, 246, 0.30)';
  fgCtx.fillRect(0, 0, 512, 2);
  fgCtx.fillRect(0, 510, 512, 2);
  fgCtx.fillRect(0, 0, 2, 512);
  fgCtx.fillRect(510, 0, 2, 512);

  // Subtle mid-block dashed lane dividers (cyan along N-S, sunset amber along E-W)
  fgCtx.fillStyle = 'rgba(46, 224, 255, 0.44)';
  for (let y = 18; y < 512; y += 64) {
    fgCtx.fillRect(255, y, 2, 26);
  }
  fgCtx.fillStyle = 'rgba(255, 146, 68, 0.40)';
  for (let x = 18; x < 512; x += 64) {
    fgCtx.fillRect(x, 255, 26, 2);
  }

  // Faint corner apex brackets & central drift reference ring
  fgCtx.strokeStyle = 'rgba(241, 245, 249, 0.22)';
  fgCtx.lineWidth = 3;
  fgCtx.beginPath();
  fgCtx.arc(256, 256, 94, 0, Math.PI * 2);
  fgCtx.stroke();

  fgCtx.strokeStyle = 'rgba(56, 226, 255, 0.34)';
  fgCtx.lineWidth = 4;
  for (const [cx, cy, dx, dy] of [
    [22, 22, 28, 28],
    [490, 22, -28, 28],
    [22, 490, 28, -28],
    [490, 490, -28, -28],
  ]) {
    fgCtx.beginPath();
    fgCtx.moveTo(cx + dx, cy);
    fgCtx.lineTo(cx, cy);
    fgCtx.lineTo(cx, cy + dy);
    fgCtx.stroke();
  }

  const freeroamGridMap = new THREE.CanvasTexture(fgCanvas);
  freeroamGridMap.colorSpace = THREE.SRGBColorSpace;
  freeroamGridMap.wrapS = freeroamGridMap.wrapT = THREE.RepeatWrapping;
  freeroamGridMap.anisotropy = maxAnisotropy;
  created.push(freeroamGridMap);

  // 14. True Pixel-Level Domain-Warped FBM Turbulent White Smoke Atlas (2x2 distinct ragged cloud tiles, ZERO circles/bubbles)
  const smCanvas = document.createElement('canvas');
  smCanvas.width = 256;
  smCanvas.height = 256;
  const smCtx = smCanvas.getContext('2d')!;
  const smImg = smCtx.createImageData(256, 256);
  const smData = smImg.data;

  const hash2 = (ix: number, iy: number, seed: number): number => {
    let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
    n = (n ^ (n >>> 13)) >>> 0;
    n = Math.imul(n, 1274126177) >>> 0;
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };

  const valueNoise2D = (x: number, y: number, seed: number): number => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const u = fx * fx * (3 - 2 * fx);
    const v = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy, seed);
    const b = hash2(ix + 1, iy, seed);
    const c = hash2(ix, iy + 1, seed);
    const d = hash2(ix + 1, iy + 1, seed);
    return (a + (b - a) * u) + ((c + (d - c) * u) - (a + (b - a) * u)) * v;
  };

  const fbm4 = (x: number, y: number, seed: number): number => {
    let sum = 0;
    let amp = 0.54;
    let freq = 1.0;
    let norm = 0;
    for (let o = 0; o < 4; o++) {
      sum += valueNoise2D(x * freq, y * freq, seed + o * 31) * amp;
      norm += amp;
      freq *= 2.08;
      amp *= 0.5;
    }
    return sum / norm;
  };

  const tileSize = 128;
  const tileSeeds = [11, 47, 89, 137];

  for (let ty = 0; ty < 2; ty++) {
    for (let tx = 0; tx < 2; tx++) {
      const seed = tileSeeds[ty * 2 + tx];
      const ox = tx * tileSize;
      const oy = ty * tileSize;

      for (let py = 0; py < tileSize; py++) {
        const ny = (py / (tileSize - 1)) * 2 - 1;
        for (let px = 0; px < tileSize; px++) {
          const nx = (px / (tileSize - 1)) * 2 - 1;

          // Domain-warped turbulent coordinates so the cloud curls organically with ragged wispy tendrils
          const qx = fbm4(nx * 2.1 + 3.1, ny * 2.1 + 1.7, seed) - 0.5;
          const qy = fbm4(nx * 2.1 + 7.4, ny * 2.1 + 5.2, seed + 17) - 0.5;
          const wx = nx * 2.4 + qx * 1.55;
          const wy = ny * 2.4 + qy * 1.55;

          const turb = fbm4(wx + 2.3, wy + 4.1, seed + 53);
          const fineWisp = fbm4(wx * 2.15 + 9.2, wy * 2.15 + 3.6, seed + 97);

          // Asymmetric torn silhouette falloff (heavily distorted by turbulence so it NEVER looks like a circle/bubble)
          const baseDist = Math.hypot(nx * 1.06, ny * 1.06);
          const edgeWarp = (turb - 0.48) * 0.64 + (fineWisp - 0.5) * 0.3;
          const d = baseDist - edgeWarp;

          // Hard-zero guarantee near tile border so zero box seams ever appear
          const borderDist = Math.max(Math.abs(nx), Math.abs(ny));
          const borderGuard = Math.max(0, Math.min(1, (0.95 - borderDist) / 0.22));

          // Dense opaque billowing smoke body with wispy ragged fractal edges
          const shape = Math.max(0, Math.min(1, (0.94 - d) / 0.72));
          const smoothShape = shape * shape * (3 - 2 * shape);
          const cloudDensity = smoothShape * (0.62 + turb * 0.54 + fineWisp * 0.24) * borderGuard;
          const alpha = Math.max(0, Math.min(1, Math.pow(cloudDensity, 0.8)));

          // Pure crisp white RGB with subtle internal billowing cloud-fold brightness (232..255)
          const foldShade = Math.max(
            0,
            Math.min(1, 0.55 + (turb - 0.35) * 0.65 - ny * 0.14 + (fineWisp - 0.5) * 0.25)
          );
          const lum = Math.round(230 + foldShade * 25);

          const idx = ((oy + py) * 256 + (ox + px)) * 4;
          smData[idx] = lum;
          smData[idx + 1] = lum;
          smData[idx + 2] = Math.min(255, lum + 2);
          smData[idx + 3] = Math.round(alpha * 255);
        }
      }
    }
  }
  smCtx.putImageData(smImg, 0, 0);

  const smokePuffMap = new THREE.CanvasTexture(smCanvas);
  smokePuffMap.colorSpace = THREE.SRGBColorSpace;
  smokePuffMap.minFilter = THREE.LinearMipmapLinearFilter;
  smokePuffMap.magFilter = THREE.LinearFilter;
  created.push(smokePuffMap);

  // 15. Cross-Drilled Carbon-Ceramic McLaren Akebono Brake Rotor Texture (radial brushed grooves + spiral vents)
  const bdCanvas = document.createElement('canvas');
  bdCanvas.width = 256;
  bdCanvas.height = 256;
  const bdCtx = bdCanvas.getContext('2d')!;
  bdCtx.fillStyle = '#1b1d22';
  bdCtx.fillRect(0, 0, 256, 256);

  // Swept metallic-carbon friction ring
  const rotorGrad = bdCtx.createRadialGradient(128, 128, 44, 128, 128, 122);
  rotorGrad.addColorStop(0, '#101216');
  rotorGrad.addColorStop(0.36, '#14171d');
  rotorGrad.addColorStop(0.41, '#4b4f58');
  rotorGrad.addColorStop(0.68, '#7a7f8a');
  rotorGrad.addColorStop(0.92, '#626772');
  rotorGrad.addColorStop(1, '#20232b');
  bdCtx.fillStyle = rotorGrad;
  bdCtx.beginPath();
  bdCtx.arc(128, 128, 122, 0, Math.PI * 2);
  bdCtx.fill();

  // Fine concentric thermal scoring rings
  for (let r = 54; r <= 116; r += 3) {
    bdCtx.strokeStyle = r % 6 === 0 ? 'rgba(255,255,255,0.14)' : 'rgba(10,12,16,0.28)';
    bdCtx.lineWidth = 1.2;
    bdCtx.beginPath();
    bdCtx.arc(128, 128, r, 0, Math.PI * 2);
    bdCtx.stroke();
  }

  // Spiral cross-drilled cooling perforations (authentic McLaren P1 GTR Akebono pattern)
  bdCtx.fillStyle = '#090a0e';
  const arms = 18;
  for (let a = 0; a < arms; a++) {
    const baseAngle = (a / arms) * Math.PI * 2;
    for (let h = 0; h < 4; h++) {
      const rr = 60 + h * 14.5;
      const ang = baseAngle + h * 0.085;
      const hx = 128 + Math.cos(ang) * rr;
      const hy = 128 + Math.sin(ang) * rr;
      bdCtx.beginPath();
      bdCtx.arc(hx, hy, 2.7, 0, Math.PI * 2);
      bdCtx.fill();
    }
  }

  // Dark anodized aluminum center rotor hat & mounting bobbins
  bdCtx.fillStyle = '#12141a';
  bdCtx.beginPath();
  bdCtx.arc(128, 128, 48, 0, Math.PI * 2);
  bdCtx.fill();
  bdCtx.strokeStyle = '#3b404c';
  bdCtx.lineWidth = 2;
  bdCtx.stroke();

  const brakeDiscMap = new THREE.CanvasTexture(bdCanvas);
  brakeDiscMap.colorSpace = THREE.SRGBColorSpace;
  brakeDiscMap.anisotropy = maxAnisotropy;
  created.push(brakeDiscMap);

  // 16. Weathered Motorsport Checkered Start / Finish Line Texture
  const sfCanvas = document.createElement('canvas');
  sfCanvas.width = 512;
  sfCanvas.height = 128;
  const sfCtx = sfCanvas.getContext('2d')!;
  sfCtx.clearRect(0, 0, 512, 128);

  // Crisp 2-row FIA/GT checkered racing strip flanked by thin motorsport border bars
  sfCtx.fillStyle = 'rgba(241, 245, 249, 0.85)';
  sfCtx.fillRect(0, 8, 512, 6);
  sfCtx.fillRect(0, 114, 512, 6);

  const cols = 16;
  const cellW = 512 / cols;
  const cellH = 44;
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < cols; col++) {
      const isWhite = (row + col) % 2 === 0;
      sfCtx.fillStyle = isWhite ? 'rgba(238, 242, 248, 0.86)' : 'rgba(14, 16, 22, 0.82)';
      sfCtx.fillRect(col * cellW, 20 + row * cellH, cellW, cellH);
    }
  }

  // Subtle dark rubber tire-track wear across the driving lanes so it sits naturally in the wet asphalt
  for (const laneCx of [136, 376]) {
    const wear = sfCtx.createLinearGradient(laneCx - 55, 0, laneCx + 55, 0);
    wear.addColorStop(0, 'rgba(10, 12, 18, 0)');
    wear.addColorStop(0.5, 'rgba(10, 12, 18, 0.34)');
    wear.addColorStop(1, 'rgba(10, 12, 18, 0)');
    sfCtx.fillStyle = wear;
    sfCtx.fillRect(laneCx - 55, 0, 110, 128);
  }

  const startFinishMap = new THREE.CanvasTexture(sfCanvas);
  startFinishMap.colorSpace = THREE.SRGBColorSpace;
  startFinishMap.anisotropy = maxAnisotropy;
  created.push(startFinishMap);

  // 17. Crisp 512x512 Architectural Curtain-Wall Glass & Concrete Skyscraper Facade + Paired Roughness & Metalness Maps
  // Window panes: roughness ~0.08, metalness ~0.85 for crisp PMREM sky mirror reflections;
  // Concrete spandrels, structural piers & mullions: matte roughness ~0.82..0.88, low metalness ~0.04..0.28!
  const facCanvas = document.createElement('canvas');
  facCanvas.width = 512;
  facCanvas.height = 512;
  const facCtx = facCanvas.getContext('2d')!;
  facCtx.fillStyle = '#1f2630'; // crisp dark anodized aluminum mullion frame
  facCtx.fillRect(0, 0, 512, 512);

  const emCanvas = document.createElement('canvas');
  emCanvas.width = 512;
  emCanvas.height = 512;
  const emCtx = emCanvas.getContext('2d')!;
  emCtx.fillStyle = '#000000';
  emCtx.fillRect(0, 0, 512, 512);

  const facRoughCanvas = document.createElement('canvas');
  facRoughCanvas.width = 512;
  facRoughCanvas.height = 512;
  const facRoughCtx = facRoughCanvas.getContext('2d')!;
  facRoughCtx.fillStyle = '#c4c4c4'; // matte anodized frame (~0.77 roughness)
  facRoughCtx.fillRect(0, 0, 512, 512);

  const facMetalCanvas = document.createElement('canvas');
  facMetalCanvas.width = 512;
  facMetalCanvas.height = 512;
  const facMetalCtx = facMetalCanvas.getContext('2d')!;
  facMetalCtx.fillStyle = '#383838'; // semi-metallic dark mullion (~0.22 metalness)
  facMetalCtx.fillRect(0, 0, 512, 512);

  const floors = 16;
  const bays = 8;
  const flH = 512 / floors;
  const bayW = 512 / bays;
  for (let r = 0; r < floors; r++) {
    const fy = r * flH;
    const isMechBand = r % 5 === 0;
    const spandrelH = flH * (isMechBand ? 0.38 : 0.30);

    // Structural architectural precast concrete / limestone spandrel band with bevel highlight & under-shadow
    const spGrad = facCtx.createLinearGradient(0, fy, 0, fy + spandrelH);
    if (isMechBand) {
      spGrad.addColorStop(0, '#969da6');
      spGrad.addColorStop(0.65, '#6e7682');
      spGrad.addColorStop(1, '#4c545f');
    } else {
      spGrad.addColorStop(0, '#68717e');
      spGrad.addColorStop(0.7, '#4c5460');
      spGrad.addColorStop(1, '#303742');
    }
    facCtx.fillStyle = spGrad;
    facCtx.fillRect(0, fy, 512, spandrelH);

    // Precast concrete spandrel: genuinely matte roughness (~0.84..0.88) & dielectric metalness (~0.04)
    facRoughCtx.fillStyle = isMechBand ? '#e0e0e0' : '#d6d6d6';
    facRoughCtx.fillRect(0, fy, 512, spandrelH);
    facMetalCtx.fillStyle = '#0a0a0a';
    facMetalCtx.fillRect(0, fy, 512, spandrelH);

    // Crisp recessed shadow lip beneath each floor slab
    facCtx.fillStyle = '#141920';
    facCtx.fillRect(0, fy + spandrelH, 512, 2.5);

    for (let c = 0; c < bays; c++) {
      const seed = Math.sin(r * 19.73 + c * 43.17) * 43758.5453;
      const rnd = seed - Math.floor(seed);
      const seed2 = Math.sin(r * 31.11 + c * 17.53) * 19283.21;
      const rnd2 = seed2 - Math.floor(seed2);

      const px = c * bayW + 4;
      const py = fy + spandrelH + 2.5;
      const pw = bayW - 8;
      const ph = flH - spandrelH - 4.5;

      // Sky-reflective tinted architectural curtain-wall glazing with subtle interior depth
      const g = facCtx.createLinearGradient(px, py, px + pw * 0.25, py + ph);
      if (rnd > 0.68) {
        g.addColorStop(0, '#7ea2c2');
        g.addColorStop(0.45, '#476582');
        g.addColorStop(0.75, '#2b4056');
        g.addColorStop(1, '#1e2e3f');
      } else if (rnd > 0.34) {
        g.addColorStop(0, '#688aa8');
        g.addColorStop(0.5, '#38526c');
        g.addColorStop(1, '#1e2e3f');
      } else {
        g.addColorStop(0, '#557491');
        g.addColorStop(0.55, '#2e445b');
        g.addColorStop(1, '#172330');
      }
      facCtx.fillStyle = g;
      facCtx.fillRect(px, py, pw, ph);

      // Subtle interior ceiling shadow inside the glazed office bay
      facCtx.fillStyle = 'rgba(12, 18, 26, 0.34)';
      facCtx.fillRect(px, py, pw, ph * 0.22);

      // Varied interior roller blinds & vertical architectural transoms
      if (rnd2 > 0.48 && rnd2 < 0.78) {
        const blindH = ph * (0.25 + (rnd2 - 0.48) * 1.1);
        facCtx.fillStyle = 'rgba(190, 188, 180, 0.28)';
        facCtx.fillRect(px + 1, py + 1, pw - 2, blindH);
      }
      // Subtle center sub-mullion bar
      facCtx.fillStyle = 'rgba(24, 30, 38, 0.76)';
      facCtx.fillRect(px + pw * 0.5 - 1, py, 2, ph);

      // Mirror-reflective window glass: roughness ~0.08 (18..24/255), metalness ~0.85 (212..224/255)
      // Slight per-pane variation catches realistic broken sky & sunset reflections across skyscraper faces!
      const glassRoughByte = Math.round((0.068 + rnd * 0.028) * 255);
      const glassMetalByte = Math.round((0.82 + rnd2 * 0.06) * 255);
      facRoughCtx.fillStyle = `rgb(${glassRoughByte},${glassRoughByte},${glassRoughByte})`;
      facRoughCtx.fillRect(px, py, pw, ph);
      facMetalCtx.fillStyle = `rgb(${glassMetalByte},${glassMetalByte},${glassMetalByte})`;
      facMetalCtx.fillRect(px, py, pw, ph);

      // Keep center sub-mullion matte anodized aluminum (roughness ~0.68, metalness ~0.26)
      facRoughCtx.fillStyle = '#adadad';
      facRoughCtx.fillRect(px + pw * 0.5 - 1, py, 2, ph);
      facMetalCtx.fillStyle = '#424242';
      facMetalCtx.fillRect(px + pw * 0.5 - 1, py, 2, ph);

      if (rnd > 0.56) {
        const warm = rnd > 0.74;
        const bright = 0.52 + ((rnd * 13.7) % 1) * 0.45;
        emCtx.fillStyle = warm
          ? `rgba(255, 212, 148, ${bright.toFixed(2)})`
          : `rgba(176, 224, 255, ${(bright * 0.90).toFixed(2)})`;
        emCtx.fillRect(px + 2, py + 2, pw - 4, ph - 4);
      }
    }
  }

  // Prominent vertical structural precast concrete column fins every 2 bays (matte concrete: roughness 0.86, metalness 0.04)
  for (let c = 0; c < bays; c += 2) {
    const colX = c * bayW;
    facCtx.fillStyle = '#77808c';
    facCtx.fillRect(colX, 0, 3.5, 512);
    facCtx.fillStyle = '#181e26';
    facCtx.fillRect(colX + 3.5, 0, 2, 512);
    facRoughCtx.fillStyle = '#dcdcdc';
    facRoughCtx.fillRect(colX, 0, 5.5, 512);
    facMetalCtx.fillStyle = '#0a0a0a';
    facMetalCtx.fillRect(colX, 0, 5.5, 512);
  }

  const skylineFacadeMap = new THREE.CanvasTexture(facCanvas);
  skylineFacadeMap.repeat.set(2.5, 4.5);
  skylineFacadeMap.colorSpace = THREE.SRGBColorSpace;
  skylineFacadeMap.wrapS = skylineFacadeMap.wrapT = THREE.RepeatWrapping;
  skylineFacadeMap.anisotropy = maxAnisotropy;
  created.push(skylineFacadeMap);

  const skylineEmissiveMap = new THREE.CanvasTexture(emCanvas);
  skylineEmissiveMap.repeat.set(2.5, 4.5);
  skylineEmissiveMap.colorSpace = THREE.SRGBColorSpace;
  skylineEmissiveMap.wrapS = skylineEmissiveMap.wrapT = THREE.RepeatWrapping;
  skylineEmissiveMap.anisotropy = maxAnisotropy;
  created.push(skylineEmissiveMap);

  const skylineRoughnessMap = new THREE.CanvasTexture(facRoughCanvas);
  skylineRoughnessMap.repeat.set(2.5, 4.5);
  skylineRoughnessMap.wrapS = skylineRoughnessMap.wrapT = THREE.RepeatWrapping;
  skylineRoughnessMap.anisotropy = maxAnisotropy;
  created.push(skylineRoughnessMap);

  const skylineMetalnessMap = new THREE.CanvasTexture(facMetalCanvas);
  skylineMetalnessMap.repeat.set(2.5, 4.5);
  skylineMetalnessMap.wrapS = skylineMetalnessMap.wrapT = THREE.RepeatWrapping;
  skylineMetalnessMap.anisotropy = maxAnisotropy;
  created.push(skylineMetalnessMap);

  // 18. Photorealistic 18-Wheeler Semi-Trailer Rear Swing Doors (locking bars, hinges, DOT red/white reflective tape & freight stencil)
  const srCanvas = document.createElement('canvas');
  srCanvas.width = 256;
  srCanvas.height = 256;
  const srCtx = srCanvas.getContext('2d')!;
  srCtx.fillStyle = '#e2e6ec';
  srCtx.fillRect(0, 0, 256, 256);

  // Subtle weathered metallic aluminum panel framing
  srCtx.strokeStyle = '#94a3b8';
  srCtx.lineWidth = 8;
  srCtx.strokeRect(4, 4, 248, 248);

  // Vertical swing-door center gasket seam
  srCtx.fillStyle = '#334155';
  srCtx.fillRect(126, 8, 4, 232);

  // 4 brushed stainless steel vertical cam-lock bars + latches
  for (const bx of [54, 102, 154, 202]) {
    srCtx.fillStyle = '#64748b';
    srCtx.fillRect(bx - 3, 14, 6, 218);
    srCtx.fillStyle = '#cbd5e1';
    srCtx.fillRect(bx - 1, 14, 2, 218);
    // Lock handle clasp
    srCtx.fillStyle = '#475569';
    srCtx.fillRect(bx - 6, 178, 12, 16);
  }

  // Side door hinges
  srCtx.fillStyle = '#475569';
  for (const hy of [38, 102, 166, 214]) {
    srCtx.fillRect(6, hy, 14, 8);
    srCtx.fillRect(236, hy, 14, 8);
  }

  // Pacific Freight header stencil
  srCtx.fillStyle = '#1e293b';
  srCtx.font = 'bold 17px Inter, sans-serif';
  srCtx.textAlign = 'center';
  srCtx.fillText('PACIFIC EXPRESS', 128, 56);
  srCtx.fillStyle = '#64748b';
  srCtx.font = 'bold 11px monospace';
  srCtx.fillText('HWY 1 LOGISTICS · UNIT 48', 128, 74);

  // Authentic US DOT Red & White alternating reflective conspicuity safety tape along lower sill
  for (let x = 10; x < 246; x += 24) {
    srCtx.fillStyle = ((x / 24) | 0) % 2 === 0 ? '#dc2626' : '#f8fafc';
    srCtx.fillRect(x, 230, 22, 12);
  }

  const semiRearDoorMap = new THREE.CanvasTexture(srCanvas);
  semiRearDoorMap.colorSpace = THREE.SRGBColorSpace;
  semiRearDoorMap.anisotropy = maxAnisotropy;
  created.push(semiRearDoorMap);

  // 19. Seamless Multi-Biome Ground Micro-Detail Texture (organic grass blades, fine pebbles, soil/rock grain — neutral brightness so vertex colors shine!)
  const gdCanvas = document.createElement('canvas');
  gdCanvas.width = 512;
  gdCanvas.height = 512;
  const gdCtx = gdCanvas.getContext('2d')!;
  gdCtx.fillStyle = '#dcdcdc';
  gdCtx.fillRect(0, 0, 512, 512);
  let gdSeed = 42191;
  const gdRand = () => {
    gdSeed = (gdSeed * 1664525 + 1013904223) >>> 0;
    return gdSeed / 4294967296;
  };
  // Soft organic soil & vegetation patches
  for (let i = 0; i < 420; i++) {
    const x = gdRand() * 512;
    const y = gdRand() * 512;
    const rad = 10 + gdRand() * 34;
    const shade = Math.round(158 + gdRand() * 94);
    const g = gdCtx.createRadialGradient(x, y, 1, x, y, rad);
    g.addColorStop(0, `rgba(${shade},${shade},${shade},0.42)`);
    g.addColorStop(1, `rgba(${shade},${shade},${shade},0)`);
    gdCtx.fillStyle = g;
    for (const ox of [-512, 0, 512]) {
      for (const oy of [-512, 0, 512]) {
        if (x + ox + rad < 0 || x + ox - rad > 512 || y + oy + rad < 0 || y + oy - rad > 512) continue;
        gdCtx.beginPath();
        gdCtx.arc(x + ox, y + oy, rad, 0, Math.PI * 2);
        gdCtx.fill();
      }
    }
  }
  // Organic grass-blade tufts, pebble chips & rocky earth striations
  for (let i = 0; i < 6800; i++) {
    const x = gdRand() * 512;
    const y = gdRand() * 512;
    const dark = gdRand() < 0.52;
    const v = dark ? Math.round(118 + gdRand() * 58) : Math.round(218 + gdRand() * 36);
    gdCtx.fillStyle = `rgba(${v},${v},${v},${dark ? 0.44 : 0.36})`;
    const w = 1 + gdRand() * 3.8;
    const h = 1 + gdRand() * 2.4;
    gdCtx.fillRect(x, y, w, h);
  }
  const groundDetailMap = new THREE.CanvasTexture(gdCanvas);
  groundDetailMap.colorSpace = THREE.SRGBColorSpace;
  groundDetailMap.wrapS = groundDetailMap.wrapT = THREE.RepeatWrapping;
  groundDetailMap.anisotropy = maxAnisotropy;
  created.push(groundDetailMap);

  // 20. Lush Tropical Leaf Canopy Texture (dappled broadleaf clusters for photorealistic rainforest trees!)
  const jlCanvas = document.createElement('canvas');
  jlCanvas.width = 256;
  jlCanvas.height = 256;
  const jlCtx = jlCanvas.getContext('2d')!;
  jlCtx.fillStyle = '#385d34';
  jlCtx.fillRect(0, 0, 256, 256);
  let jlSeed = 99123;
  const jlRand = () => {
    jlSeed = (jlSeed * 1664525 + 1013904223) >>> 0;
    return jlSeed / 4294967296;
  };
  // Layered shaded & sunlit tropical leaves across seamless tile
  for (let i = 0; i < 520; i++) {
    const x = jlRand() * 256;
    const y = jlRand() * 256;
    const ang = jlRand() * Math.PI * 2;
    const rx = 7 + jlRand() * 14;
    const ry = 3.5 + jlRand() * 6.5;
    const layer = i / 520;
    const r = Math.round(52 + layer * 72 + jlRand() * 24);
    const g = Math.round(92 + layer * 108 + jlRand() * 28);
    const b = Math.round(42 + layer * 44 + jlRand() * 16);
    jlCtx.fillStyle = `rgb(${r},${g},${b})`;
    for (const ox of [-256, 0, 256]) {
      for (const oy of [-256, 0, 256]) {
        const lx = x + ox;
        const ly = y + oy;
        if (lx + rx < 0 || lx - rx > 256 || ly + rx < 0 || ly - rx > 256) continue;
        jlCtx.save();
        jlCtx.translate(lx, ly);
        jlCtx.rotate(ang);
        jlCtx.beginPath();
        jlCtx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        jlCtx.fill();
        // Crisp leaf center vein highlight
        jlCtx.strokeStyle = `rgba(210,245,165,${0.12 + layer * 0.16})`;
        jlCtx.lineWidth = 0.8;
        jlCtx.beginPath();
        jlCtx.moveTo(-rx * 0.75, 0);
        jlCtx.lineTo(rx * 0.75, 0);
        jlCtx.stroke();
        jlCtx.restore();
      }
    }
  }
  const jungleLeafMap = new THREE.CanvasTexture(jlCanvas);
  jungleLeafMap.colorSpace = THREE.SRGBColorSpace;
  jungleLeafMap.wrapS = jungleLeafMap.wrapT = THREE.RepeatWrapping;
  jungleLeafMap.repeat.set(2.5, 2.5);
  jungleLeafMap.anisotropy = maxAnisotropy;
  created.push(jungleLeafMap);

  // 19. Seamless 512x512 Tangent-Space Water Capillary Ripple Normal Map (for Emerald Lagoon & Crystal River)
  const wSize = 512;
  const wMask = wSize - 1;
  const wHeight = new Float32Array(wSize * wSize);
  const waveDirs: Array<[number, number, number, number]> = [
    [2, 1, 0.34, 0.4],
    [-1, 3, 0.28, 1.9],
    [4, -3, 0.20, 3.1],
    [-5, -2, 0.16, 4.7],
    [7, 5, 0.11, 0.8],
    [-6, 8, 0.09, 2.5],
    [11, -7, 0.06, 5.2],
    [-9, -11, 0.05, 1.3],
  ];
  for (let y = 0; y < wSize; y++) {
    const ty = (y / wSize) * Math.PI * 2;
    const row = y * wSize;
    for (let x = 0; x < wSize; x++) {
      const tx = (x / wSize) * Math.PI * 2;
      let h = 0;
      for (let k = 0; k < waveDirs.length; k++) {
        const [kx, ky, amp, ph] = waveDirs[k];
        const s = Math.sin(tx * kx + ty * ky + ph);
        // Slightly sharper Gerstner-like ripple crests
        h += (s + 0.22 * s * s) * amp;
      }
      wHeight[row + x] = h;
    }
  }
  const wnCanvas = document.createElement('canvas');
  wnCanvas.width = wSize;
  wnCanvas.height = wSize;
  const wnCtx = wnCanvas.getContext('2d')!;
  const wnImg = wnCtx.createImageData(wSize, wSize);
  const wNormStr = 2.6;
  for (let y = 0; y < wSize; y++) {
    const ym = ((y - 1) & wMask) * wSize;
    const y0 = y * wSize;
    const yp = ((y + 1) & wMask) * wSize;
    for (let x = 0; x < wSize; x++) {
      const xm = (x - 1) & wMask;
      const xp = (x + 1) & wMask;
      const dx = (wHeight[y0 + xp] - wHeight[y0 + xm]) * wNormStr;
      const dy = (wHeight[yp + x] - wHeight[ym + x]) * wNormStr;
      const inv = 1 / Math.hypot(-dx, -dy, 1.0);
      const i = (y0 + x) * 4;
      wnImg.data[i] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
      wnImg.data[i + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      wnImg.data[i + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      wnImg.data[i + 3] = 255;
    }
  }
  wnCtx.putImageData(wnImg, 0, 0);
  const waterNormalMap = new THREE.CanvasTexture(wnCanvas);
  waterNormalMap.wrapS = waterNormalMap.wrapT = THREE.RepeatWrapping;
  waterNormalMap.anisotropy = maxAnisotropy;
  created.push(waterNormalMap);

  for (const t of created) {
    (t as THREE.Texture & { userData: Record<string, unknown> }).userData = {
      ...(t.userData || {}),
      __sharedResource: true,
    };
  }

  return {
    carbonMap,
    carbonBump,
    asphaltMap,
    laneMarkings2Lane,
    laneMarkings3Lane,
    asphaltRoughness,
    asphaltBump,
    asphaltNormal,
    contactShadow,
    flareHalo,
    flareStreak,
    cliffMap,
    cliffBump,
    surfFoamMap,
    concreteWallMap,
    palmFrondMap,
    pineBoughMap,
    gantrySignCircuit,
    gantrySignStraight,
    chevronSignMap,
    freeroamGridMap,
    smokePuffMap,
    brakeDiscMap,
    startFinishMap,
    skylineFacadeMap,
    skylineEmissiveMap,
    skylineRoughnessMap,
    skylineMetalnessMap,
    semiRearDoorMap,
    groundDetailMap,
    jungleLeafMap,
    waterNormalMap,
    dispose: () => {
      for (const t of created) t.dispose();
    },
  };
}
