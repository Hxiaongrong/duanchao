// 断潮 · fx/fx.js
// 粒子、弹道拖尾、贴花、爆炸与烟雾等视觉效果系统。

import * as THREE from "../vendor/three.module.js";
import { SUN_LIGHT, chamferedBoxGeometry, SKY_COLORS } from "../core/config.js";
import {
  PARTICLE_ADDITIVE_FRAGMENT_GLSL,
  PARTICLE_TEXTURED_FRAGMENT_GLSL,
  PARTICLE_VERTEX_GLSL,
  TEMP_VECTOR2,
} from "../shaders/particles.js";

/** 平滑插值曲线。 */
function smoothStep(edgeStart, edgeEnd, value) {
  let ratio = (value - edgeStart) / (edgeEnd - edgeStart);
  ratio = ratio < 0 ? 0 : ratio > 1 ? 1 : ratio;
  return ratio * ratio * (3 - 2 * ratio);
}

/**
 * 基于置换表的值噪声生成器。
 * 噪声种子决定纹理细节，必须保持不变。
 */
function createNoiseGenerator(seed) {
  const values = new Float32Array(4096);
  let state = seed >>> 0;

  const random = () => {
    state |= 0;
    state = (state + 1831565813) | 0;
    let result = Math.imul(state ^ (state >>> 15), 1 | state);
    result = (result + Math.imul(result ^ (result >>> 7), 61 | result)) ^ result;
    return ((result ^ (result >>> 14)) >>> 0) / 4294967296;
  };

  for (let i = 0; i < 4096; i++) values[i] = random();

  const noise = (x, y) => {
    let xFloor = Math.floor(x);
    let yFloor = Math.floor(y);
    let xFraction = x - xFloor;
    let yFraction = y - yFloor;
    xFraction = xFraction * xFraction * (3 - 2 * xFraction);
    yFraction = yFraction * yFraction * (3 - 2 * yFraction);

    const x0 = xFloor & 63;
    const x1 = (xFloor + 1) & 63;
    const y0 = (yFloor & 63) * 64;
    const y1 = ((yFloor + 1) & 63) * 64;
    const value00 = values[y0 + x0];
    const value10 = values[y0 + x1];
    const value01 = values[y1 + x0];
    const value11 = values[y1 + x1];
    return (
      value00 +
      (value10 - value00) * xFraction +
      (value01 - value00 + (value00 - value10 - value01 + value11) * xFraction) * yFraction
    );
  };

  const fbm = (x, y, octaves = 4) => {
    let sum = 0;
    let amplitude = 0.5;
    let totalAmplitude = 0;
    for (let i = 0; i < octaves; i++) {
      sum += noise(x, y) * amplitude;
      totalAmplitude += amplitude;
      x = x * 2.03 + 17.1;
      y = y * 2.03 + 9.7;
      amplitude *= 0.5;
    }
    return sum / totalAmplitude;
  };

  return { noise, fbm, rnd: random };
}

const LIT_ATLAS_COLUMNS = 4;
const LIT_ATLAS_ROWS = 2;

/** 受光粒子图集：烟、火花、闪光、光柱等八种帧。 */
function createLitAtlasTexture(size = 128) {
  const atlasWidth = size * LIT_ATLAS_COLUMNS;
  const atlasHeight = size * LIT_ATLAS_ROWS;
  const pixels = new Uint8Array(atlasWidth * atlasHeight * 4);
  const noiseSource = createNoiseGenerator(9173);
  const heightField = new Float32Array(size * size);
  const alphaField = new Float32Array(size * size);
  const blueField = new Float32Array(size * size);

  for (let tile = 0; tile < LIT_ATLAS_COLUMNS * LIT_ATLAS_ROWS; tile++) {
    const tileX = tile % LIT_ATLAS_COLUMNS;
    const tileY = Math.floor(tile / LIT_ATLAS_COLUMNS);
    const seedX = tile * 13.37 + 3.1;
    const seedY = tile * 7.77 + 1.3;

    for (let row = 0; row < size; row++)
      for (let column = 0; column < size; column++) {
        const u = ((column + 0.5) / size) * 2 - 1;
        const v = ((row + 0.5) / size) * 2 - 1;
        const edgeFade = 1 - smoothStep(0.78, 0.98, Math.max(Math.abs(u), Math.abs(v)));
        let alpha;
        let blue;
        let height;

        if (tile === 6) {
          const vertical = v * 0.5 + 0.5;
          const thickness = 0.16 + 0.5 * vertical * vertical;
          const warp = (noiseSource.fbm(u * 2 + seedX, vertical * 2 + seedY, 3) - 0.5) * 0.25;
          const body = 1 - smoothStep(thickness * 0.3, thickness, Math.abs(u + warp * vertical));
          const detail = noiseSource.fbm(u * 9 + seedX, vertical * 2.2 + seedY, 4);
          const flameEdge =
            1 -
            smoothStep(
              0.55,
              0.95,
              vertical - (noiseSource.noise(u * 6 + seedX, 3.3) - 0.5) * 0.35,
            );
          const base = smoothStep(0, 0.12, vertical);
          alpha = body * flameEdge * base * smoothStep(0.22, 0.7, detail + 0.25 * (1 - vertical));
          blue = body * flameEdge;
          height = alpha * 0.5;
        } else {
          const beamTile = tile === 7;
          const distortion = beamTile ? 0.3 : 0.6;
          const warpX = (noiseSource.fbm(u * 1.4 + seedX, v * 1.4 + seedY, 3) - 0.5) * distortion;
          const warpY =
            (noiseSource.fbm(u * 1.4 + seedY + 5.2, v * 1.4 + seedX + 1.7, 3) - 0.5) * distortion;
          const warpedX = u + warpX;
          const warpedY = v + warpY;
          const radius = Math.sqrt(warpedX * warpedX + warpedY * warpedY);
          const distortionOffset =
            (noiseSource.fbm(warpedX * 2.2 + seedX, warpedY * 2.2 + seedY, 3) - 0.5) * 0.6;
          const falloff = 1 - smoothStep(0, beamTile ? 0.84 : 0.8, radius + distortionOffset);
          const detail = noiseSource.fbm(
            warpedX * 4.2 + seedX * 2,
            warpedY * 4.2 + seedY * 2,
            5,
          );
          const density = falloff * (beamTile ? 0.8 + 0.7 * detail : 0.25 + 1.5 * detail);
          alpha = smoothStep(beamTile ? 0.02 : 0.06, beamTile ? 0.7 : 0.95, density);
          blue = falloff;
          height =
            falloff * 0.55 +
            falloff *
              noiseSource.fbm(warpedX * 3.1 + seedX * 3, warpedY * 3.1 + seedY * 3, 3) *
              0.9;
        }

        const fieldIndex = row * size + column;
        alphaField[fieldIndex] = alpha * edgeFade;
        blueField[fieldIndex] = blue;
        heightField[fieldIndex] = height * edgeFade;
      }

    for (let row = 0; row < size; row++)
      for (let column = 0; column < size; column++) {
        const left = Math.max(0, column - 2);
        const right = Math.min(size - 1, column + 2);
        const top = Math.max(0, row - 2);
        const bottom = Math.min(size - 1, row + 2);
        const dx = ((heightField[row * size + right] - heightField[row * size + left]) * size) / 8;
        const dy = ((heightField[bottom * size + column] - heightField[top * size + column]) * size) / 8;
        const strength = 0.55;
        let normalX = -dx * strength;
        let normalY = -dy * strength;
        const inverseLength = 1 / Math.sqrt(normalX * normalX + normalY * normalY + 1);
        normalX *= inverseLength;
        normalY *= inverseLength;

        const pixelIndex = ((tileY * size + row) * atlasWidth + tileX * size + column) * 4;
        const fieldIndex = row * size + column;
        pixels[pixelIndex] = Math.round((normalX * 0.5 + 0.5) * 255);
        pixels[pixelIndex + 1] = Math.round((normalY * 0.5 + 0.5) * 255);
        pixels[pixelIndex + 2] = Math.min(255, blueField[fieldIndex] * 255);
        pixels[pixelIndex + 3] = Math.min(255, alphaField[fieldIndex] * 255);
      }
  }

  const texture = new THREE.DataTexture(
    pixels,
    atlasWidth,
    atlasHeight,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

const ADDITIVE_ATLAS_COLUMNS = 4;
const ADDITIVE_ATLAS_ROWS = 2;

const ATLAS_SOFT_DOT = 0;
const ATLAS_STREAK = 1;
const ATLAS_SPARK_A = 2;
const ATLAS_SPARK_B = 3;
const ATLAS_RING = 4;
const ATLAS_SMOKE = 5;
const ATLAS_FLASH = 6;
const ATLAS_BEAM = 7;

/** 加色粒子图集：软点、拖尾、火花、圆环、烟雾、闪光与光柱。 */
function createAdditiveAtlasTexture(size = 128) {
  const atlasWidth = size * ADDITIVE_ATLAS_COLUMNS;
  const atlasHeight = size * ADDITIVE_ATLAS_ROWS;
  const pixels = new Uint8Array(atlasWidth * atlasHeight * 4);
  const noiseSource = createNoiseGenerator(4441);

  const streakSets = [0, 1].map(() => {
    const rayCount = 7 + Math.floor(noiseSource.rnd() * 4);
    const rays = [];
    for (let i = 0; i < rayCount; i++) {
      rays.push({
        angle: (i / rayCount + (noiseSource.rnd() - 0.5) * 0.12) * Math.PI * 2,
        length: 0.35 + noiseSource.rnd() * 0.6,
        width: 0.018 + noiseSource.rnd() * 0.05,
        strength: 0.5 + noiseSource.rnd() * 0.5,
      });
    }
    return rays;
  });

  for (let tile = 0; tile < ADDITIVE_ATLAS_COLUMNS * ADDITIVE_ATLAS_ROWS; tile++) {
    const tileX = tile % ADDITIVE_ATLAS_COLUMNS;
    const tileY = Math.floor(tile / ADDITIVE_ATLAS_COLUMNS);

    for (let row = 0; row < size; row++)
      for (let column = 0; column < size; column++) {
        const u = ((column + 0.5) / size) * 2 - 1;
        const v = ((row + 0.5) / size) * 2 - 1;
        const radius = Math.sqrt(u * u + v * v);
        const edgeFade = 1 - smoothStep(0.86, 0.99, Math.max(Math.abs(u), Math.abs(v)));
        let intensity = 0;

        if (tile === ATLAS_SOFT_DOT) {
          const falloff = Math.max(0, 1 - radius);
          intensity = falloff * falloff * falloff * 0.75 + Math.exp(-radius * radius * 22) * 0.5;
        } else if (tile === ATLAS_STREAK) {
          const band = Math.pow(Math.max(0, 1 - u * u), 1.5);
          intensity = Math.exp(-(v * v) / (0.42 * 0.42)) * band;
        } else if (tile === ATLAS_SPARK_A || tile === ATLAS_SPARK_B) {
          const rays = streakSets[tile - ATLAS_SPARK_A];
          const angle = Math.atan2(v, u);
          for (const ray of rays) {
            let angularDelta = Math.abs(angle - ray.angle) % (Math.PI * 2);
            if (angularDelta > Math.PI) angularDelta = Math.PI * 2 - angularDelta;
            const perpendicular = Math.sin(Math.min(angularDelta, 1.5)) * radius;
            if (angularDelta < 1.5) {
              intensity +=
                ray.strength *
                Math.exp(
                  -(perpendicular * perpendicular) / (ray.width * ray.width * (0.4 + radius)),
                ) *
                Math.pow(Math.max(0, 1 - radius / ray.length), 1.4);
            }
          }
          intensity =
            intensity * (0.7 + 0.6 * noiseSource.fbm(u * 5 + tile * 9, v * 5, 3)) +
            Math.exp(-radius * radius * 70) * 1.2 +
            Math.max(0, 1 - radius * 2.2) * 0.06;
        } else if (tile === ATLAS_RING) {
          const angle = Math.atan2(v, u);
          const ringRadius =
            0.78 +
            (noiseSource.noise(Math.cos(angle) * 2 + 5, Math.sin(angle) * 2 + 5) - 0.5) * 0.04;
          intensity =
            Math.exp(-((radius - ringRadius) * (radius - ringRadius)) / (0.03 * 0.03)) *
              (0.6 + 0.4 * noiseSource.noise(Math.cos(angle) * 5 + 9, Math.sin(angle) * 5 + 9)) +
            0.05 * smoothStep(0.2, 0.78, radius) * (1 - smoothStep(0.78, 0.8, radius));
        } else if (tile === ATLAS_SMOKE) {
          const warpX = (noiseSource.fbm(u * 1.6 + 3.3, v * 1.6 + 8.1, 3) - 0.5) * 0.5;
          const warpY = (noiseSource.fbm(u * 1.6 + 7.7, v * 1.6 + 2.2, 3) - 0.5) * 0.5;
          const warpedX = u + warpX;
          const warpedY = v + warpY;
          const warpedRadius = Math.sqrt(warpedX * warpedX + warpedY * warpedY);
          const falloff = 1 - smoothStep(0, 0.84, warpedRadius);
          const detail = noiseSource.fbm(warpedX * 4 + 1.1, warpedY * 4 + 6.6, 5);
          intensity =
            smoothStep(0.04, 0.9, falloff * (0.3 + 1.4 * detail)) * (0.45 + 0.75 * falloff);
        } else if (tile === ATLAS_FLASH) {
          intensity = 1 - smoothStep(0.3, 0.62, radius);
        } else if (tile === ATLAS_BEAM) {
          const along = u * 0.5 + 0.5;
          const spread = 0.22 + 0.3 * along;
          let beam = Math.exp(-(v * v) / (spread * spread)) * Math.pow(along, 1.8);
          const cutoff = (u - 0.8) / 0.16;
          if (u > 0.8) beam *= Math.max(0, 1 - cutoff * cutoff);
          intensity = beam * 1.15;
        }

        intensity *= edgeFade;
        const grayscale = Math.max(0, Math.min(255, intensity * 255));
        const pixelIndex = ((tileY * size + row) * atlasWidth + tileX * size + column) * 4;
        pixels[pixelIndex] = pixels[pixelIndex + 1] = pixels[pixelIndex + 2] = grayscale;
        pixels[pixelIndex + 3] = 255;
      }
  }

  const texture = new THREE.DataTexture(
    pixels,
    atlasWidth,
    atlasHeight,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

const DECAL_ATLAS_COLUMNS = 4;
const DECAL_ATLAS_ROWS = 2;

const DECAL_FRAMES = {
  bullet_metal: [0, 1],
  bullet_concrete: [2, 3],
  bullet_wood: [4],
  scorch: [5],
  soot: [6],
  bullet_glass: [7],
};

/** 在地图画布上绘制贴花图集，同时产出反照率、ORM 与法线贴图。 */
function createDecalAtlas(size = 256) {
  const atlasWidth = size * DECAL_ATLAS_COLUMNS;
  const atlasHeight = size * DECAL_ATLAS_ROWS;
  const albedoCanvas = document.createElement("canvas");
  albedoCanvas.width = atlasWidth;
  albedoCanvas.height = atlasHeight;
  const maskCanvas = document.createElement("canvas");
  maskCanvas.width = atlasWidth;
  maskCanvas.height = atlasHeight;
  const ormCanvas = document.createElement("canvas");
  ormCanvas.width = atlasWidth;
  ormCanvas.height = atlasHeight;

  const albedo = albedoCanvas.getContext("2d");
  const mask = maskCanvas.getContext("2d");
  const orm = ormCanvas.getContext("2d", { willReadFrequently: true });
  orm.fillStyle = "rgb(128,128,128)";
  orm.fillRect(0, 0, atlasWidth, atlasHeight);

  const paintOrmRadial = (stops, radius) => {
    const gradient = orm.createRadialGradient(0, 0, 0, 0, 0, radius);
    for (const [offset, value] of stops) gradient.addColorStop(offset, `rgb(${value},${value},${value})`);
    orm.fillStyle = gradient;
    orm.beginPath();
    orm.arc(0, 0, radius, 0, Math.PI * 2);
    orm.fill();
  };

  const random = createNoiseGenerator(77123).rnd;
  mask.fillStyle = "rgb(0,235,0)";
  mask.fillRect(0, 0, atlasWidth, atlasHeight);

  const TAU = Math.PI * 2;

  const tracePetal = (context, radius, roughness, pointCount = 22, yScale = 1) => {
    context.beginPath();
    for (let i = 0; i < pointCount; i++) {
      const angle = (i / pointCount) * TAU;
      const pointRadius = radius * (1 + (random() - 0.5) * roughness);
      const x = Math.cos(angle) * pointRadius;
      const y = Math.sin(angle) * pointRadius * yScale;
      if (i) context.lineTo(x, y);
      else context.moveTo(x, y);
    }
    context.closePath();
  };

  const drawCrack = (
    context,
    angle,
    startRadius,
    endRadius,
    angularSpread,
    lineWidth,
    color,
  ) => {
    context.beginPath();
    let radius = startRadius;
    let currentAngle = angle;
    context.moveTo(Math.cos(currentAngle) * radius, Math.sin(currentAngle) * radius);
    const segmentCount = 5 + Math.floor(random() * 4);
    for (let i = 1; i <= segmentCount; i++) {
      radius = startRadius + ((endRadius - startRadius) * i) / segmentCount;
      currentAngle += (random() - 0.5) * angularSpread;
      context.lineTo(Math.cos(currentAngle) * radius, Math.sin(currentAngle) * radius);
    }
    context.strokeStyle = color;
    context.lineWidth = lineWidth;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.stroke();
  };

  const withTile = (tileIndex, paint) => {
    const centerX = ((tileIndex % DECAL_ATLAS_COLUMNS) + 0.5) * size;
    const centerY = (Math.floor(tileIndex / DECAL_ATLAS_COLUMNS) + 0.5) * size;
    const halfSize = size / 2;
    for (const context of [albedo, mask, orm]) {
      context.save();
      context.beginPath();
      context.rect(centerX - halfSize, centerY - halfSize, size, size);
      context.clip();
      context.translate(centerX, centerY);
    }
    paint(halfSize);
    albedo.restore();
    mask.restore();
    orm.restore();
  };

  const makeRadialGradient = (context, innerRadius, outerRadius, stops) => {
    const gradient = context.createRadialGradient(0, 0, innerRadius, 0, 0, outerRadius);
    for (const [offset, color] of stops) gradient.addColorStop(offset, color);
    return gradient;
  };

  for (const tileIndex of DECAL_FRAMES.bullet_metal)
    withTile(tileIndex, (halfSize) => {
      albedo.fillStyle = makeRadialGradient(albedo, halfSize * 0.1, halfSize * 0.6, [
        [0, "rgba(14,13,12,0.4)"],
        [0.5, "rgba(18,17,16,0.14)"],
        [1, "rgba(20,20,20,0)"],
      ]);
      albedo.fillRect(-halfSize, -halfSize, 2 * halfSize, 2 * halfSize);

      const crackCount = 6 + Math.floor(random() * 5);
      for (let i = 0; i < crackCount; i++) {
        const angle = random() * TAU;
        drawCrack(
          albedo,
          angle,
          halfSize * 0.2,
          halfSize * (0.38 + random() * 0.45),
          0.3,
          0.8 + random() * 1,
          "rgba(8,8,8,0.55)",
        );
      }

      const petalRadius = halfSize * (0.24 + random() * 0.08);
      const yScale = 0.7 + random() * 0.5;
      const rotation = random() * TAU;

      const drawPetal = (offsetX, offsetY, radius, angle, roughness, pointCount) => {
        for (const context of [albedo, mask]) {
          context.save();
          context.translate(offsetX, offsetY);
          context.rotate(angle);
        }

        const variations = [];
        for (let i = 0; i < pointCount; i++) variations.push(1 + (random() - 0.5) * roughness);

        const traceShape = (context, scale) => {
          context.beginPath();
          for (let i = 0; i < pointCount; i++) {
            const pointAngle = (i / pointCount) * TAU;
            const pointRadius = radius * variations[i] * scale;
            const x = Math.cos(pointAngle) * pointRadius;
            const y = Math.sin(pointAngle) * pointRadius * yScale;
            if (i) context.lineTo(x, y);
            else context.moveTo(x, y);
          }
          context.closePath();
        };

        traceShape(albedo, 1);
        albedo.lineJoin = "miter";
        albedo.strokeStyle = "rgba(92,54,36,0.95)";
        albedo.lineWidth = Math.max(1.5, radius * 0.14);
        albedo.stroke();

        const metalGray = 150 + Math.floor(random() * 50);
        traceShape(albedo, 1);
        albedo.fillStyle = makeRadialGradient(albedo, 0, radius * 1.2, [
          [0, `rgb(${metalGray - 30},${metalGray - 26},${metalGray - 20})`],
          [0.7, `rgb(${metalGray + 30},${metalGray + 33},${metalGray + 36})`],
          [1, `rgb(${metalGray},${metalGray + 3},${metalGray + 6})`],
        ]);
        albedo.fill();

        traceShape(mask, 1);
        mask.fillStyle = "rgb(0,85,255)";
        mask.fill();

        albedo.restore();
        mask.restore();
      };

      drawPetal(0, 0, petalRadius, rotation, 0.75, 11);

      const extraPetalCount = 2 + Math.floor(random() * 4);
      for (let i = 0; i < extraPetalCount; i++) {
        const angle = random() * TAU;
        const distance = petalRadius * (1 + random() * 0.7);
        drawPetal(
          Math.cos(angle) * distance,
          Math.sin(angle) * distance,
          petalRadius * (0.15 + random() * 0.3),
          random() * TAU,
          0.8,
          7,
        );
      }

      for (let i = 0; i < 9; i++) {
        const angle = random() * TAU;
        const innerRadius = petalRadius * 0.3;
        const outerRadius = petalRadius * (0.6 + random() * 0.3);
        albedo.beginPath();
        albedo.moveTo(Math.cos(angle) * innerRadius, Math.sin(angle) * innerRadius);
        albedo.lineTo(Math.cos(angle + 0.1) * outerRadius, Math.sin(angle + 0.1) * outerRadius);
        albedo.strokeStyle =
          random() < 0.5 ? "rgba(245,246,248,0.7)" : "rgba(70,72,76,0.5)";
        albedo.lineWidth = 0.8;
        albedo.stroke();
      }

      const coreRadius = halfSize * (0.1 + random() * 0.025);
      const coreRayCount = 8 + Math.floor(random() * 5);
      for (let i = 0; i < coreRayCount; i++) {
        if (random() < 0.15) continue;
        const angle = ((i + (random() - 0.5) * 0.6) / coreRayCount) * TAU;
        const outerRadius = coreRadius * (1.25 + random() * 0.9);
        const spread = 0.16 + random() * 0.16;
        const shade = 205 + Math.floor(random() * 50);
        albedo.beginPath();
        albedo.moveTo(
          Math.cos(angle - spread) * coreRadius * 0.9,
          Math.sin(angle - spread) * coreRadius * 0.9,
        );
        albedo.lineTo(Math.cos(angle) * outerRadius, Math.sin(angle) * outerRadius);
        albedo.lineTo(
          Math.cos(angle + spread) * coreRadius * 0.9,
          Math.sin(angle + spread) * coreRadius * 0.9,
        );
        albedo.closePath();
        albedo.fillStyle = `rgb(${shade},${shade},${Math.min(255, shade + 4)})`;
        albedo.fill();
        albedo.strokeStyle = "rgba(40,40,42,0.6)";
        albedo.lineWidth = 0.7;
        albedo.stroke();
      }

      mask.beginPath();
      mask.arc(0, 0, coreRadius * 1.8, 0, TAU);
      mask.fillStyle = "rgb(0,60,255)";
      mask.fill();

      tracePetal(albedo, coreRadius, 0.3, 11);
      albedo.fillStyle = makeRadialGradient(albedo, 0, coreRadius, [
        [0, "#000000"],
        [0.8, "#040404"],
        [1, "#141414"],
      ]);
      albedo.fill();

      paintOrmRadial(
        [
          [0, 0],
          [0.26, 10],
          [0.36, 240],
          [0.5, 200],
          [0.62, 100],
          [1, 128],
        ],
        coreRadius * 3.4,
      );

      tracePetal(mask, coreRadius, 0.1, 11);
      mask.fillStyle = "rgb(0,250,0)";
      mask.fill();
    });

  for (const tileIndex of DECAL_FRAMES.bullet_concrete)
    withTile(tileIndex, (halfSize) => {
      albedo.fillStyle = makeRadialGradient(albedo, halfSize * 0.2, halfSize * 0.9, [
        [0, "rgba(186,180,168,0.22)"],
        [0.6, "rgba(180,175,165,0.07)"],
        [1, "rgba(170,165,155,0)"],
      ]);
      albedo.fillRect(-halfSize, -halfSize, 2 * halfSize, 2 * halfSize);

      const crackCount = 4 + Math.floor(random() * 4);
      for (let i = 0; i < crackCount; i++) {
        const angle = random() * TAU;
        const outerRadius = halfSize * (0.5 + random() * 0.42);
        drawCrack(
          albedo,
          angle,
          halfSize * 0.25,
          outerRadius,
          0.35,
          1.3 + random() * 1.3,
          "rgba(20,19,18,0.75)",
        );
        if (random() < 0.5) {
          drawCrack(
            albedo,
            angle + (random() - 0.5) * 0.6,
            outerRadius * 0.7,
            outerRadius * 1.05,
            0.6,
            0.9,
            "rgba(20,19,18,0.5)",
          );
        }
      }

      const chipRadius = halfSize * (0.33 + random() * 0.09);
      const chipPointCount = 12;
      const chipVariations = [];
      for (let i = 0; i < chipPointCount; i++) chipVariations.push(1 + (random() - 0.5) * 0.6);

      const traceChip = (context, scale, offsetX, offsetY) => {
        context.beginPath();
        for (let i = 0; i < chipPointCount; i++) {
          const angle = (i / chipPointCount) * TAU;
          const pointRadius = chipRadius * chipVariations[i] * scale;
          const x = Math.cos(angle) * pointRadius + offsetX;
          const y = Math.sin(angle) * pointRadius + offsetY;
          if (i) context.lineTo(x, y);
          else context.moveTo(x, y);
        }
        context.closePath();
      };

      traceChip(albedo, 1.05, 1.5, 1.5);
      albedo.fillStyle = "rgba(22,21,20,0.8)";
      albedo.fill();

      traceChip(albedo, 1, 0, 0);
      albedo.fillStyle = makeRadialGradient(albedo, chipRadius * 0.1, chipRadius * 1.1, [
        [0, "#35332f"],
        [0.4, "#6f6b63"],
        [0.8, "#8f8b82"],
        [1, "#9a968c"],
      ]);
      albedo.fill();

      traceChip(albedo, 0.97, -1, -1);
      albedo.strokeStyle = "rgba(206,201,190,0.55)";
      albedo.lineWidth = 1.2;
      albedo.stroke();

      for (let i = 0; i < 6; i++) {
        const angle = random() * TAU;
        drawCrack(
          albedo,
          angle,
          chipRadius * 0.2,
          chipRadius * 0.9,
          0.5,
          1,
          "rgba(28,27,25,0.5)",
        );
      }

      for (let i = 0; i < 60; i++) {
        const angle = random() * TAU;
        const radius = Math.sqrt(random()) * chipRadius * 0.85;
        albedo.fillStyle =
          random() < 0.55 ? "rgba(36,34,32,0.6)" : "rgba(196,191,180,0.6)";
        albedo.beginPath();
        albedo.arc(Math.cos(angle) * radius, Math.sin(angle) * radius, 0.7 + random() * 2, 0, TAU);
        albedo.fill();
      }

      tracePetal(albedo, chipRadius * 0.3, 0.45, 9);
      albedo.fillStyle = makeRadialGradient(albedo, 0, chipRadius * 0.33, [
        [0, "#060606"],
        [0.7, "#161514"],
        [1, "#2c2a27"],
      ]);
      albedo.fill();

      paintOrmRadial(
        [
          [0, 0],
          [0.24, 20],
          [0.3, 70],
          [0.8, 112],
          [0.88, 150],
          [1, 128],
        ],
        chipRadius * 1.15,
      );

      for (let i = 0; i < 22; i++) {
        const angle = random() * TAU;
        const radius = chipRadius * (1.15 + random() * 1.3);
        albedo.fillStyle =
          random() < 0.5 ? "rgba(190,185,175,0.45)" : "rgba(30,29,27,0.45)";
        albedo.beginPath();
        albedo.arc(Math.cos(angle) * radius, Math.sin(angle) * radius, 0.6 + random() * 1.6, 0, TAU);
        albedo.fill();
      }
    });

  for (const tileIndex of DECAL_FRAMES.bullet_wood)
    withTile(tileIndex, (halfSize) => {
      tracePetal(albedo, halfSize * 0.27, 0.7, 11, 1.45);
      albedo.fillStyle = "rgba(206,182,140,0.85)";
      albedo.fill();

      for (let i = 0; i < 46; i++) {
        const offsetX = (random() - 0.5) * halfSize * 0.62;
        const halfLength =
          halfSize * (0.25 + random() * 0.6) * (1 - Math.abs(offsetX) / (halfSize * 0.4));
        const offsetY = (random() - 0.5) * halfSize * 0.2;
        albedo.beginPath();
        albedo.moveTo(offsetX, offsetY - halfLength);
        albedo.lineTo(offsetX + (random() - 0.5) * 5, offsetY + halfLength);
        albedo.strokeStyle =
          random() < 0.5 ? "rgba(236,216,172,0.85)" : "rgba(88,62,38,0.7)";
        albedo.lineWidth = 0.8 + random() * 2.2;
        albedo.stroke();
      }

      tracePetal(albedo, halfSize * 0.1, 0.5, 9, 1.1);
      albedo.fillStyle = makeRadialGradient(albedo, 0, halfSize * 0.12, [
        [0, "#050403"],
        [0.8, "#140f0a"],
        [1, "#3a2a1a"],
      ]);
      albedo.fill();

      paintOrmRadial(
        [
          [0, 0],
          [0.5, 30],
          [0.8, 140],
          [1, 128],
        ],
        halfSize * 0.17,
      );
    });

  for (const tileIndex of DECAL_FRAMES.scorch)
    withTile(tileIndex, (halfSize) => {
      albedo.fillStyle = makeRadialGradient(albedo, 0, halfSize * 0.98, [
        [0, "rgba(6,5,5,0.92)"],
        [0.3, "rgba(10,9,8,0.85)"],
        [0.55, "rgba(22,18,15,0.5)"],
        [0.8, "rgba(30,24,20,0.16)"],
        [1, "rgba(30,24,20,0)"],
      ]);
      albedo.fillRect(-halfSize, -halfSize, 2 * halfSize, 2 * halfSize);

      for (let i = 0; i < 90; i++) {
        const angle = random() * TAU;
        const innerRadius = halfSize * (0.1 + random() * 0.3);
        const outerRadius = halfSize * (0.5 + random() * 0.46);
        albedo.beginPath();
        albedo.moveTo(
          Math.cos(angle - 0.03) * innerRadius,
          Math.sin(angle - 0.03) * innerRadius,
        );
        albedo.lineTo(Math.cos(angle) * outerRadius, Math.sin(angle) * outerRadius);
        albedo.lineTo(
          Math.cos(angle + 0.03) * innerRadius,
          Math.sin(angle + 0.03) * innerRadius,
        );
        albedo.closePath();
        albedo.fillStyle = `rgba(8,7,6,${0.12 + random() * 0.3})`;
        albedo.fill();
      }

      for (let i = 0; i < 60; i++) {
        const angle = random() * TAU;
        const radius = halfSize * (0.15 + random() * 0.6);
        albedo.fillStyle = random() < 0.3 ? "rgba(150,140,128,0.25)" : "rgba(0,0,0,0.4)";
        albedo.beginPath();
        albedo.arc(Math.cos(angle) * radius, Math.sin(angle) * radius, 1 + random() * 4, 0, TAU);
        albedo.fill();
      }
    });

  for (const tileIndex of DECAL_FRAMES.soot)
    withTile(tileIndex, (halfSize) => {
      for (let i = 0; i < 14; i++) {
        const angle = random() * TAU;
        const offsetRadius = random() * halfSize * 0.3;
        const gradientRadius = halfSize * (0.15 + random() * 0.3);
        const x = Math.cos(angle) * offsetRadius;
        const y = Math.sin(angle) * offsetRadius;
        const gradient = albedo.createRadialGradient(x, y, 0, x, y, gradientRadius);
        gradient.addColorStop(0, "rgba(8,8,8,0.4)");
        gradient.addColorStop(1, "rgba(8,8,8,0)");
        albedo.fillStyle = gradient;
        albedo.fillRect(-halfSize, -halfSize, 2 * halfSize, 2 * halfSize);
      }

      tracePetal(albedo, halfSize * 0.1, 0.4, 12);
      albedo.fillStyle = "rgba(0,0,0,0.9)";
      albedo.fill();
    });

  for (const tileIndex of DECAL_FRAMES.bullet_glass)
    withTile(tileIndex, (halfSize) => {
      albedo.fillStyle = makeRadialGradient(albedo, 0, halfSize * 0.5, [
        [0, "rgba(235,240,242,0.55)"],
        [1, "rgba(235,240,242,0)"],
      ]);
      albedo.fillRect(-halfSize, -halfSize, 2 * halfSize, 2 * halfSize);

      for (let i = 0; i < 13; i++) {
        const angle = ((i + random() * 0.6) / 13) * TAU;
        drawCrack(
          albedo,
          angle,
          halfSize * 0.07,
          halfSize * (0.5 + random() * 0.45),
          0.12,
          0.9 + random(),
          "rgba(240,246,248,0.85)",
        );
      }

      for (let ring = 0; ring < 3; ring++) {
        const radius = halfSize * (0.2 + ring * 0.17 + random() * 0.05);
        for (let segment = 0; segment < 9; segment++) {
          if (random() < 0.45) continue;
          const angle = (segment / 9) * TAU;
          albedo.beginPath();
          albedo.arc(0, 0, radius, angle, angle + 0.5);
          albedo.strokeStyle = "rgba(240,246,248,0.6)";
          albedo.lineWidth = 1;
          albedo.stroke();
        }
      }

      tracePetal(albedo, halfSize * 0.07, 0.3, 10);
      albedo.fillStyle = "#060606";
      albedo.fill();
    });

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const ormTexture = new THREE.CanvasTexture(maskCanvas);
  ormTexture.colorSpace = THREE.NoColorSpace;

  const padding = 2 / size;
  const decalUv = (tileIndex) => {
    const column = tileIndex % DECAL_ATLAS_COLUMNS;
    const row = Math.floor(tileIndex / DECAL_ATLAS_COLUMNS);
    return [
      (column + padding) / DECAL_ATLAS_COLUMNS,
      1 - (row + 1 - padding) / DECAL_ATLAS_ROWS,
      (column + 1 - padding) / DECAL_ATLAS_COLUMNS,
      1 - (row + padding) / DECAL_ATLAS_ROWS,
    ];
  };

  let normalMap = null;
  try {
    const sourceImage = orm.getImageData(0, 0, atlasWidth, atlasHeight);
    const sourceData = sourceImage.data;
    if (sourceData && sourceData.length === atlasWidth * atlasHeight * 4) {
      const normalImage = orm.createImageData(atlasWidth, atlasHeight);
      const normalData = normalImage.data;
      const strength = 5 / 255;
      for (let y = 0; y < atlasHeight; y++) {
        const rowAbove = Math.max(0, y - 1) * atlasWidth;
        const rowBelow = Math.min(atlasHeight - 1, y + 1) * atlasWidth;
        for (let x = 0; x < atlasWidth; x++) {
          const left = Math.max(0, x - 1);
          const right = Math.min(atlasWidth - 1, x + 1);
          const dx = (sourceData[(y * atlasWidth + right) * 4] - sourceData[(y * atlasWidth + left) * 4]) * strength;
          const dy = (sourceData[(rowBelow + x) * 4] - sourceData[(rowAbove + x) * 4]) * strength;
          const inverseLength = 1 / Math.sqrt(dx * dx + dy * dy + 1);
          const index = (y * atlasWidth + x) * 4;
          normalData[index] = (-dx * inverseLength * 0.5 + 0.5) * 255;
          normalData[index + 1] = (dy * inverseLength * 0.5 + 0.5) * 255;
          normalData[index + 2] = (inverseLength * 0.5 + 0.5) * 255;
          normalData[index + 3] = 255;
        }
      }
      orm.putImageData(normalImage, 0, 0);
      normalMap = new THREE.CanvasTexture(ormCanvas);
      normalMap.colorSpace = THREE.NoColorSpace;
    }
  } catch {
    normalMap = null;
  }

  return {
    map,
    orm: ormTexture,
    nrm: normalMap,
    uv: decalUv,
  };
}

/** 实例化粒子批次：把每帧粒子写入 GPU 的动态实例缓冲。 */
class ParticleBatch {
  constructor(
    context,
    capacity,
    { lit, texture, columns, rows, renderOrder, sun, sunDir, ambientLow, ambientHigh },
  ) {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.BufferAttribute(
        new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]),
        3,
      ),
    );
    geometry.setIndex([0, 1, 2, 0, 2, 3]);

    const createInstanceAttribute = (name) => {
      const attribute = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
      attribute.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, attribute);
      return attribute;
    };

    const positionAttribute = createInstanceAttribute("aPos");
    const axisAttribute = createInstanceAttribute("aAxis");
    const colorAttribute = createInstanceAttribute("aCol");
    const miscAttribute = createInstanceAttribute("aMisc");
    geometry.instanceCount = 0;

    const uniforms = {
      uTex: { value: texture },
      uAtlas: { value: new THREE.Vector2(columns, rows) },
      uPx: { value: 0.001 },
      uDepth: { value: null },
      uRes: { value: new THREE.Vector2(1, 1) },
      uNearFar: { value: new THREE.Vector2(0.08, 900) },
      uSoft: { value: 0 },
    };
    if (lit) {
      Object.assign(uniforms, {
        uSun: { value: sun },
        uSunDir: { value: sunDir },
        uAmbLo: { value: ambientLow },
        uAmbHi: { value: ambientHigh },
      });
    }

    const material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: PARTICLE_VERTEX_GLSL,
      fragmentShader: lit ? PARTICLE_TEXTURED_FRAGMENT_GLSL : PARTICLE_ADDITIVE_FRAGMENT_GLSL,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      fog: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: lit ? THREE.OneMinusSrcAlphaFactor : THREE.OneFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
    });
    material.name = lit ? "fx_lit" : "fx_add";

    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = renderOrder;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.matrixAutoUpdate = false;
    mesh.name = material.name;
    mesh.onBeforeRender = (renderer, scene, camera) => {
      const renderTarget = renderer.getRenderTarget();
      let viewportHeight;
      if (renderTarget) viewportHeight = renderTarget.height;
      else {
        renderer.getDrawingBufferSize(TEMP_VECTOR2);
        viewportHeight = TEMP_VECTOR2.y;
      }

      const projectionElements = camera.projectionMatrix.elements;
      uniforms.uPx.value =
        2 / (Math.max(projectionElements[5], 0.001) * Math.max(viewportHeight, 1));

      const renderState = context.render;
      const depthTexture = renderState && renderState.depthTexture;
      if (
        depthTexture &&
        depthTexture.image &&
        camera === context.camera &&
        renderState.depthTextureIsLive !== true &&
        context.params.fxsoft !== "0"
      ) {
        uniforms.uDepth.value = depthTexture;
        uniforms.uSoft.value = 1;
        if (renderState.resolution && renderState.resolution.x > 0) {
          uniforms.uRes.value.set(renderState.resolution.x, renderState.resolution.y);
        } else {
          uniforms.uRes.value.set(
            depthTexture.image.width || 1,
            depthTexture.image.height || 1,
          );
        }
        uniforms.uNearFar.value.set(camera.near, camera.far);
      } else {
        uniforms.uDepth.value = null;
        uniforms.uSoft.value = 0;
      }
    };

    this.mesh = mesh;
    this.capacity = capacity;
    this.count = 0;
    this.positionArray = positionAttribute.array;
    this.axisArray = axisAttribute.array;
    this.colorArray = colorAttribute.array;
    this.miscArray = miscAttribute.array;
    this.attributes = [positionAttribute, axisAttribute, colorAttribute, miscAttribute];
    this.geometry = geometry;
  }

  begin() {
    this.count = 0;
  }

  push(
    x,
    y,
    z,
    size,
    axisX,
    axisY,
    axisZ,
    rotation,
    red,
    green,
    blue,
    alpha,
    frame,
    mode,
    age,
    shade,
  ) {
    const index = this.count;
    if (index >= this.capacity) return false;
    const offset = index * 4;

    this.positionArray[offset] = x;
    this.positionArray[offset + 1] = y;
    this.positionArray[offset + 2] = z;
    this.positionArray[offset + 3] = size;

    this.axisArray[offset] = axisX;
    this.axisArray[offset + 1] = axisY;
    this.axisArray[offset + 2] = axisZ;
    this.axisArray[offset + 3] = rotation;

    this.colorArray[offset] = red;
    this.colorArray[offset + 1] = green;
    this.colorArray[offset + 2] = blue;
    this.colorArray[offset + 3] = alpha;

    this.miscArray[offset] = frame;
    this.miscArray[offset + 1] = mode;
    this.miscArray[offset + 2] = age;
    this.miscArray[offset + 3] = shade;

    this.count = index + 1;
    return true;
  }

  end() {
    const count = this.count;
    this.geometry.instanceCount = count;
    this.mesh.visible = count > 0;
    if (!count) return;

    for (let i = 0; i < 4; i++) {
      const attribute = this.attributes[i];
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, count * 4);
      attribute.needsUpdate = true;
    }
  }
}

const BOUND_BOUNCE = 1;
const BOUND_KILL = 2;
const BOUND_STICK = 4;

/** CPU 端粒子池：环形分配、寿命更新、可选按距离排序。 */
class ParticlePool {
  constructor(capacity, sorted) {
    this.capacity = capacity;
    this.sorted = sorted;
    this.count = 0;
    this.freeCount = capacity;

    const createArray = () => new Float32Array(capacity);
    this.positionX = createArray();
    this.positionY = createArray();
    this.positionZ = createArray();
    this.velocityX = createArray();
    this.velocityY = createArray();
    this.velocityZ = createArray();
    this.age = createArray();
    this.lifetime = createArray();
    this.startSize = createArray();
    this.endSize = createArray();
    this.sizeCurve = createArray();
    this.rotation = createArray();
    this.rotationSpeed = createArray();
    this.colorR = createArray();
    this.colorG = createArray();
    this.colorB = createArray();
    this.alpha = createArray();
    this.drag = createArray();
    this.gravity = createArray();
    this.wind = createArray();
    this.turbulence = createArray();
    this.seed = createArray();
    this.fadeIn = createArray();
    this.fadeOut = createArray();
    this.stretch = createArray();
    this.shade = createArray();
    this.sortKey = createArray();
    this.groundY = createArray();
    this.frame = new Uint8Array(capacity);
    this.mode = new Uint8Array(capacity);
    this.bounds = new Uint8Array(capacity);
    this.colorRamp = new Uint8Array(capacity);
    this.order = new Uint16Array(capacity);
    this.freeIndices = new Uint16Array(capacity);

    for (let i = 0; i < capacity; i++) this.freeIndices[i] = capacity - 1 - i;
  }

  clear() {
    this.count = 0;
    this.freeCount = this.capacity;
    for (let i = 0; i < this.capacity; i++) this.freeIndices[i] = this.capacity - 1 - i;
  }

  emit(x, y, z, velocityX, velocityY, velocityZ, lifetime, startSize, endSize) {
    if (this.freeCount === 0) return -1;
    const index = this.freeIndices[--this.freeCount];
    this.order[this.count++] = index;

    this.positionX[index] = x;
    this.positionY[index] = y;
    this.positionZ[index] = z;
    this.velocityX[index] = velocityX;
    this.velocityY[index] = velocityY;
    this.velocityZ[index] = velocityZ;
    this.age[index] = -1;
    this.lifetime[index] = lifetime;
    this.startSize[index] = startSize;
    this.endSize[index] = endSize;
    this.sizeCurve[index] = 2;
    this.rotation[index] = 0;
    this.rotationSpeed[index] = 0;
    this.colorR[index] = 1;
    this.colorG[index] = 1;
    this.colorB[index] = 1;
    this.alpha[index] = 1;
    this.drag[index] = 0;
    this.gravity[index] = 0;
    this.wind[index] = 0;
    this.turbulence[index] = 0;
    this.seed[index] = Math.random() * 100;
    this.fadeIn[index] = 0;
    this.fadeOut[index] = 0.5;
    this.stretch[index] = 0.02;
    this.shade[index] = 1;
    this.sortKey[index] = 0;
    this.groundY[index] = 0;
    this.frame[index] = 0;
    this.mode[index] = 0;
    this.bounds[index] = 0;
    this.colorRamp[index] = 0;
    return index;
  }

  update(delta, batch, cameraPosition, wind, time) {
    const {
      positionX,
      positionY,
      positionZ,
      velocityX,
      velocityY,
      velocityZ,
      age,
      lifetime,
      order,
      bounds,
    } = this;
    const cameraX = cameraPosition.x;
    const cameraY = cameraPosition.y;
    const cameraZ = cameraPosition.z;
    let writeIndex = 0;
    const particleCount = this.count;

    for (let readIndex = 0; readIndex < particleCount; readIndex++) {
      const index = order[readIndex];
      if (age[index] < 0) {
        age[index] = 0;
      } else {
        age[index] += delta;
        if (age[index] >= lifetime[index]) {
          this.freeIndices[this.freeCount++] = index;
          continue;
        }

        const dragFactor = 1 - Math.exp(-this.drag[index] * delta);
        const windInfluence = this.wind[index];
        velocityX[index] += (wind.x * windInfluence - velocityX[index]) * dragFactor;
        velocityY[index] += (wind.y * windInfluence - velocityY[index]) * dragFactor;
        velocityZ[index] += (wind.z * windInfluence - velocityZ[index]) * dragFactor;
        velocityY[index] -= this.gravity[index] * delta;

        const turbulence = this.turbulence[index];
        if (turbulence > 0) {
          const seed = this.seed[index];
          velocityX[index] += Math.sin(positionY[index] * 2.3 + seed + time * 1.7) * turbulence * delta;
          velocityZ[index] += Math.cos(positionX[index] * 1.9 + seed * 1.3 + time * 1.3) * turbulence * delta;
          velocityY[index] +=
            Math.sin(positionZ[index] * 2.1 + seed * 0.7 + time * 2.1) * turbulence * 0.4 * delta;
        }

        positionX[index] += velocityX[index] * delta;
        positionY[index] += velocityY[index] * delta;
        positionZ[index] += velocityZ[index] * delta;
        this.rotation[index] += this.rotationSpeed[index] * delta;

        const boundsFlags = bounds[index];
        const groundLimit = this.groundY[index] + 0.012;
        if (boundsFlags && positionY[index] < groundLimit) {
          if (boundsFlags & BOUND_KILL) {
            this.freeIndices[this.freeCount++] = index;
            continue;
          }
          if (boundsFlags & BOUND_BOUNCE) {
            positionY[index] = groundLimit;
            if (velocityY[index] < 0) {
              velocityY[index] = -velocityY[index] * (0.25 + (this.seed[index] % 1) * 0.3);
              velocityX[index] *= 0.65;
              velocityZ[index] *= 0.65;
            }
          } else if (boundsFlags & BOUND_STICK) {
            positionY[index] = groundLimit;
            velocityX[index] = velocityY[index] = velocityZ[index] = 0;
          }
        }
      }

      if (this.sorted) {
        const offsetX = positionX[index] - cameraX;
        const offsetY = positionY[index] - cameraY;
        const offsetZ = positionZ[index] - cameraZ;
        this.sortKey[index] = offsetX * offsetX + offsetY * offsetY + offsetZ * offsetZ;
      }
      order[writeIndex++] = index;
    }

    this.count = writeIndex;

    if (this.sorted && writeIndex > 1) {
      const keys = this.sortKey;
      for (let i = 1; i < writeIndex; i++) {
        const index = order[i];
        const key = keys[index];
        let insertAt = i - 1;
        while (insertAt >= 0 && keys[order[insertAt]] < key) {
          order[insertAt + 1] = order[insertAt];
          insertAt--;
        }
        order[insertAt + 1] = index;
      }
    }

    for (let orderIndex = 0; orderIndex < writeIndex; orderIndex++) {
      const index = order[orderIndex];
      const progress = age[index] / lifetime[index];
      const fade = 1 - progress;
      const sizeProgress = 1 - Math.pow(fade, this.sizeCurve[index]);
      const size = this.startSize[index] + (this.endSize[index] - this.startSize[index]) * sizeProgress;

      let alpha = this.alpha[index];
      const fadeIn = this.fadeIn[index];
      const fadeOut = this.fadeOut[index];
      if (fadeIn > 0 && progress < fadeIn) alpha *= progress / fadeIn;
      if (progress > fadeOut) {
        const fadeRemaining = 1 - (progress - fadeOut) / (1 - fadeOut);
        alpha *= fadeRemaining * fadeRemaining * (3 - 2 * fadeRemaining);
      }

      let red = this.colorR[index];
      let green = this.colorG[index];
      let blue = this.colorB[index];
      const colorRamp = this.colorRamp[index];
      if (colorRamp === 1) {
        red *= Math.pow(fade, 0.5);
        green *= Math.pow(fade, 1.4);
        blue *= Math.pow(fade, 3);
      } else if (colorRamp === 2) {
        const rampValue = 1 - Math.pow(progress, 1.6);
        const rampScale = rampValue * Math.sqrt(rampValue);
        red *= rampScale;
        green *= (0.22 + 0.78 * Math.pow(rampValue, 1.3)) * rampScale;
        blue *= (0.04 + 0.96 * Math.pow(rampValue, 3.5)) * rampScale;
      } else if (colorRamp === 3) {
        const pulse = 0.55 + 0.45 * Math.sin(time * 17 + this.seed[index] * 9);
        red *= pulse;
        green *= pulse * (0.6 + 0.4 * fade);
        blue *= pulse * fade;
      }

      const mode = this.mode[index];
      let axisX = 0;
      let axisY = 1;
      let axisZ = 0;
      if (mode === 1) {
        const stretch = this.stretch[index];
        axisX = velocityX[index] * stretch;
        axisY = velocityY[index] * stretch;
        axisZ = velocityZ[index] * stretch;
      }

      if (
        !batch.push(
          positionX[index],
          positionY[index],
          positionZ[index],
          size,
          axisX,
          axisY,
          axisZ,
          this.rotation[index],
          red,
          green,
          blue,
          alpha,
          this.frame[index],
          mode,
          progress,
          this.shade[index],
        )
      ) {
        break;
      }
    }
  }
}

const TRACER_STATE_FIELDS = [
  "fromX",
  "fromY",
  "fromZ",
  "directionX",
  "directionY",
  "directionZ",
  "distance",
  "speed",
  "travel",
  "length",
  "width",
  "colorR",
  "colorG",
  "colorB",
];

/** 弹道拖尾池：每条拖尾由若干段加色面片组成。 */
class TracerPool {
  constructor(capacity = 48) {
    this.capacity = capacity;
    this.count = 0;
    const createArray = () => new Float32Array(capacity);
    this.fromX = createArray();
    this.fromY = createArray();
    this.fromZ = createArray();
    this.directionX = createArray();
    this.directionY = createArray();
    this.directionZ = createArray();
    this.distance = createArray();
    this.speed = createArray();
    this.travel = createArray();
    this.length = createArray();
    this.width = createArray();
    this.colorR = createArray();
    this.colorG = createArray();
    this.colorB = createArray();
    this.frames = new Uint8Array(capacity);
  }

  clear() {
    this.count = 0;
  }

  add(from, to, red, green, blue, speed, width) {
    let index = this.count;
    if (index >= this.capacity) index = 0;
    else this.count++;

    const deltaX = to.x - from.x;
    const deltaY = to.y - from.y;
    const deltaZ = to.z - from.z;
    const distance = Math.sqrt(deltaX * deltaX + deltaY * deltaY + deltaZ * deltaZ);

    if (distance < 0.001) {
      if (index === this.count - 1) this.count--;
      return;
    }

    this.fromX[index] = from.x;
    this.fromY[index] = from.y;
    this.fromZ[index] = from.z;
    this.directionX[index] = deltaX / distance;
    this.directionY[index] = deltaY / distance;
    this.directionZ[index] = deltaZ / distance;
    this.distance[index] = distance;
    this.speed[index] = speed;
    this.travel[index] = 0;
    this.length[index] = Math.min(Math.max(speed * 0.022, 2), 7);
    this.width[index] = width;
    this.colorR[index] = red;
    this.colorG[index] = green;
    this.colorB[index] = blue;
    this.frames[index] = 0;
  }

  update(delta, batch, headFrame, tailFrame) {
    let count = this.count;
    for (let index = 0; index < count; index++) {
      const speed = this.speed[index];
      const distance = this.distance[index];
      const length = this.length[index];

      if (this.frames[index] === 0) {
        this.travel[index] = Math.min(
          distance,
          speed * Math.max(delta, 0.008) * (0.35 + Math.random() * 0.4),
        );
      } else {
        this.travel[index] += speed * delta;
      }

      let headDistance = Math.min(this.travel[index], distance);
      let tailDistance = Math.max(0, this.travel[index] - length);

      if (tailDistance >= distance) {
        if (this.frames[index] >= 2) {
          count--;
          if (index !== count) {
            for (const field of TRACER_STATE_FIELDS) this[field][index] = this[field][count];
            this.frames[index] = this.frames[count];
          }
          index--;
          continue;
        }
        tailDistance = Math.max(0, distance - length * 0.5);
        headDistance = distance;
      }

      this.frames[index] = Math.min(250, this.frames[index] + 1);

      const centerDistance = (headDistance + tailDistance) * 0.5;
      const halfLength = Math.max(headDistance - tailDistance, 0.05);
      const directionX = this.directionX[index];
      const directionY = this.directionY[index];
      const directionZ = this.directionZ[index];
      const width = this.width[index];
      const centerX = this.fromX[index] + directionX * centerDistance;
      const centerY = this.fromY[index] + directionY * centerDistance;
      const centerZ = this.fromZ[index] + directionZ * centerDistance;
      const red = this.colorR[index];
      const green = this.colorG[index];
      const blue = this.colorB[index];

      batch.push(
        centerX,
        centerY,
        centerZ,
        width,
        directionX * halfLength,
        directionY * halfLength,
        directionZ * halfLength,
        0,
        red,
        green,
        blue,
        1,
        headFrame,
        1,
        0,
        5,
      );
      batch.push(
        centerX,
        centerY,
        centerZ,
        width * 6,
        directionX * halfLength * 1.05,
        directionY * halfLength * 1.05,
        directionZ * halfLength * 1.05,
        0,
        red * 0.04,
        green * 0.032,
        blue * 0.028,
        1,
        headFrame,
        1,
        0,
        28,
      );
      batch.push(
        this.fromX[index] + directionX * headDistance,
        this.fromY[index] + directionY * headDistance,
        this.fromZ[index] + directionZ * headDistance,
        width * 5,
        0,
        1,
        0,
        0,
        red * 0.2,
        green * 0.16,
        blue * 0.12,
        1,
        tailFrame,
        0,
        0,
        1,
      );
    }
    this.count = count;
  }
}

const tempMatrix = new THREE.Matrix4();
const tempQuaternion = new THREE.Quaternion();
const tempPosition = new THREE.Vector3();
const tempScale = new THREE.Vector3();

const tempAxis = new THREE.Vector3();

/** 把立方体顶点轻微扰动，得到不规则的碎屑几何体。 */
function createDebrisGeometry() {
  let geometry = new THREE.BoxGeometry(1, 1, 1, 2, 1, 2);
  const position = geometry.attributes.position;
  let seed = 1234.5;
  const pseudoRandom = () => {
    seed = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
    seed -= Math.floor(seed);
    return seed;
  };
  const cache = new Map();

  for (let vertex = 0; vertex < position.count; vertex++) {
    const key = `${position.getX(vertex).toFixed(3)},${position.getY(vertex).toFixed(3)},${position.getZ(vertex).toFixed(3)}`;
    let cached = cache.get(key);
    if (!cached) {
      let x = position.getX(vertex);
      let y = position.getY(vertex);
      let z = position.getZ(vertex);
      const cornerScale =
        Math.abs(x) > 0.49 && Math.abs(z) > 0.49 ? 0.72 + pseudoRandom() * 0.2 : 1;
      x = x * cornerScale + (pseudoRandom() - 0.5) * 0.14;
      z = z * cornerScale + (pseudoRandom() - 0.5) * 0.14;
      y = y * (0.8 + pseudoRandom() * 0.3) + (pseudoRandom() - 0.5) * 0.1;
      cached = [x, y, z];
      cache.set(key, cached);
    }
    position.setXYZ(vertex, cached[0], cached[1], cached[2]);
  }

  geometry = geometry.toNonIndexed();
  geometry.computeVertexNormals();
  return geometry;
}

/** 碎屑实例池：受重力、落地与淡出缩放影响。 */
class DebrisPool {
  constructor(context, capacity = 256) {
    this.context = context;
    this.capacity = capacity;
    this.nextIndex = 0;
    this.live = 0;

    const material = new THREE.MeshStandardMaterial({
      color: 16777215,
      roughness: 0.82,
      metalness: 0.05,
    });
    material.name = "fx_debris";

    const mesh = new THREE.InstancedMesh(createDebrisGeometry(), material, capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(
      new Float32Array(capacity * 3).fill(1),
      3,
    );
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.name = "fx_debris";
    this.mesh = mesh;

    const createArray = () => new Float32Array(capacity);
    this.positionX = createArray();
    this.positionY = createArray();
    this.positionZ = createArray();
    this.velocityX = createArray();
    this.velocityY = createArray();
    this.velocityZ = createArray();
    this.axisX = createArray();
    this.axisY = createArray();
    this.axisZ = createArray();
    this.angle = createArray();
    this.spin = createArray();
    this.scaleX = createArray();
    this.scaleY = createArray();
    this.scaleZ = createArray();
    this.age = createArray();
    this.lifetime = createArray();
    this.floor = createArray();
    this.state = new Uint8Array(capacity);

    tempMatrix.makeScale(0, 0, 0);
    for (let i = 0; i < capacity; i++) tempMatrix.toArray(mesh.instanceMatrix.array, i * 16);
    mesh.visible = false;
  }

  clear() {
    this.state.fill(0);
    tempMatrix.makeScale(0, 0, 0);
    for (let i = 0; i < this.capacity; i++) {
      tempMatrix.toArray(this.mesh.instanceMatrix.array, i * 16);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.live = 0;
    this.mesh.visible = false;
  }

  add(x, y, z, velocityX, velocityY, velocityZ, sizeX, sizeY, sizeZ, red, green, blue, lifetime, floor) {
    const index = this.nextIndex;
    this.nextIndex = (index + 1) % this.capacity;

    this.positionX[index] = x;
    this.positionY[index] = y;
    this.positionZ[index] = z;
    this.velocityX[index] = velocityX;
    this.velocityY[index] = velocityY;
    this.velocityZ[index] = velocityZ;

    const axisX = Math.random() - 0.5;
    const axisY = Math.random() - 0.5;
    const axisZ = Math.random() - 0.5;
    const axisLength = Math.hypot(axisX, axisY, axisZ) || 1;
    this.axisX[index] = axisX / axisLength;
    this.axisY[index] = axisY / axisLength;
    this.axisZ[index] = axisZ / axisLength;
    this.angle[index] = Math.random() * 6.28;
    this.spin[index] = (Math.random() - 0.5) * 50;
    this.scaleX[index] = sizeX;
    this.scaleY[index] = sizeY;
    this.scaleZ[index] = sizeZ;
    this.age[index] = 0;
    this.lifetime[index] = lifetime;
    this.floor[index] = floor;
    this.state[index] = 1;

    const colorArray = this.mesh.instanceColor.array;
    colorArray[index * 3] = red;
    colorArray[index * 3 + 1] = green;
    colorArray[index * 3 + 2] = blue;
    this.mesh.instanceColor.needsUpdate = true;
  }

  update(delta) {
    const state = this.state;
    const matrixArray = this.mesh.instanceMatrix.array;
    let live = 0;
    let changed = false;

    for (let index = 0; index < this.capacity; index++) {
      const currentState = state[index];
      if (!currentState) continue;

      this.age[index] += delta;
      const remaining = this.lifetime[index] - this.age[index];
      if (remaining <= 0) {
        state[index] = 0;
        tempMatrix.makeScale(0, 0, 0);
        tempMatrix.toArray(matrixArray, index * 16);
        changed = true;
        continue;
      }

      live++;
      if (currentState === 2 && remaining > 0.5) continue;

      if (currentState === 1) {
        this.velocityY[index] -= 9.81 * delta;
        this.positionX[index] += this.velocityX[index] * delta;
        this.positionY[index] += this.velocityY[index] * delta;
        this.positionZ[index] += this.velocityZ[index] * delta;
        this.angle[index] += this.spin[index] * delta;

        const floorLimit =
          this.floor[index] +
          Math.min(this.scaleX[index], this.scaleY[index], this.scaleZ[index]) * 0.5;
        if (this.positionY[index] < floorLimit && this.velocityY[index] < 0) {
          this.positionY[index] = floorLimit;
          if (this.velocityY[index] > -1.2) {
            state[index] = 2;
            this.velocityX[index] = this.velocityY[index] = this.velocityZ[index] = 0;
          } else {
            this.velocityY[index] = -this.velocityY[index] * 0.32;
            this.velocityX[index] *= 0.55;
            this.velocityZ[index] *= 0.55;
            this.spin[index] *= 0.5;
          }
        }
      }

      const fade = remaining < 0.5 ? remaining / 0.5 : 1;
      tempAxis.set(this.axisX[index], this.axisY[index], this.axisZ[index]);
      tempQuaternion.setFromAxisAngle(tempAxis, this.angle[index]);
      tempPosition.set(this.positionX[index], this.positionY[index], this.positionZ[index]);
      tempScale.set(
        this.scaleX[index] * fade,
        this.scaleY[index] * fade,
        this.scaleZ[index] * fade,
      );
      tempMatrix.compose(tempPosition, tempQuaternion, tempScale);
      tempMatrix.toArray(matrixArray, index * 16);
      changed = true;
    }

    this.live = live;
    this.mesh.visible = live > 0;
    if (changed) this.mesh.instanceMatrix.needsUpdate = true;
  }
}

const SHELL_PROFILE = [
  [0, 0],
  [0.006076, 0],
  [0.0062, 0.0012],
  [0.005083999999999999, 0.0022],
  [0.005083999999999999, 0.0034],
  [0.006013999999999999, 0.0046],
  [0.005889999999999999, 0.036399999999999995],
  [0.004092, 0.0416],
  [0.003968, 0.052],
  [0.003224, 0.052],
  [0.0031, 0.044719999999999996],
];

/** 弹壳的旋转轮廓。 */
function createShellGeometry() {
  const points = SHELL_PROFILE.map(
    ([radius, height]) => new THREE.Vector2(radius, height - 0.052 / 2),
  );
  const geometry = new THREE.LatheGeometry(points, 10);
  geometry.computeVertexNormals();
  return geometry;
}

const shellBouncePayload = {
  pos: new THREE.Vector3(),
  surface: "concrete",
};
const DOWN = new THREE.Vector3(0, -1, 0);
const shellRayOrigin = new THREE.Vector3();
const shellEuler = new THREE.Euler();

/** 弹壳实例池：抛壳、落地弹跳、静止与淡出。 */
class ShellPool {
  constructor(context, capacity = 60) {
    this.context = context;
    this.capacity = capacity;
    this.nextIndex = 0;

    let material;
    try {
      material = context.mats.get("brass");
    } catch {
      material = null;
    }
    if (!material || !material.isMaterial) {
      material = new THREE.MeshStandardMaterial({
        color: 11570492,
        roughness: 0.3,
        metalness: 1,
      });
    }

    const mesh = new THREE.InstancedMesh(createShellGeometry(), material, capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.name = "fx_shells";
    this.mesh = mesh;

    const createArray = () => new Float32Array(capacity);
    this.positionX = createArray();
    this.positionY = createArray();
    this.positionZ = createArray();
    this.velocityX = createArray();
    this.velocityY = createArray();
    this.velocityZ = createArray();
    this.quaternionX = createArray();
    this.quaternionY = createArray();
    this.quaternionZ = createArray();
    this.quaternionW = createArray().fill(1);
    this.angularX = createArray();
    this.angularY = createArray();
    this.angularZ = createArray();
    this.age = createArray();
    this.restTime = createArray();
    this.floor = createArray();
    this.state = new Uint8Array(capacity);
    this.bounces = new Uint8Array(capacity);

    tempMatrix.makeScale(0, 0, 0);
    for (let i = 0; i < capacity; i++) tempMatrix.toArray(mesh.instanceMatrix.array, i * 16);
    mesh.visible = false;
    this.surface = new Array(capacity).fill("concrete");
  }

  clear() {
    this.state.fill(0);
    tempMatrix.makeScale(0, 0, 0);
    for (let i = 0; i < this.capacity; i++) {
      tempMatrix.toArray(this.mesh.instanceMatrix.array, i * 16);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.visible = false;
  }

  findFloor(index) {
    const physics = this.context.physics;
    this.floor[index] = 0;
    this.surface[index] = "concrete";
    if (physics && physics.raycast) {
      shellRayOrigin.set(
        this.positionX[index],
        this.positionY[index] + 0.25,
        this.positionZ[index],
      );
      const hit = physics.raycast(shellRayOrigin, DOWN, 6);
      if (hit) {
        this.floor[index] = hit.point.y;
        this.surface[index] = hit.surface || "concrete";
      } else {
        this.floor[index] = -50;
      }
    }
  }

  add(position, velocity) {
    const index = this.nextIndex;
    this.nextIndex = (index + 1) % this.capacity;

    this.positionX[index] = position.x;
    this.positionY[index] = position.y;
    this.positionZ[index] = position.z;
    this.velocityX[index] = velocity.x;
    this.velocityY[index] = velocity.y;
    this.velocityZ[index] = velocity.z;

    shellEuler.set(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28);
    tempQuaternion.setFromEuler(shellEuler);
    this.quaternionX[index] = tempQuaternion.x;
    this.quaternionY[index] = tempQuaternion.y;
    this.quaternionZ[index] = tempQuaternion.z;
    this.quaternionW[index] = tempQuaternion.w;
    this.angularX[index] = (Math.random() - 0.5) * 40;
    this.angularY[index] = (Math.random() - 0.5) * 20;
    this.angularZ[index] = (Math.random() - 0.5) * 40;
    this.age[index] = 0;
    this.restTime[index] = 0;
    this.state[index] = 1;
    this.bounces[index] = 0;
    this.findFloor(index);
  }

  update(delta) {
    const state = this.state;
    const matrixArray = this.mesh.instanceMatrix.array;
    let live = 0;
    let changed = false;

    for (let index = 0; index < this.capacity; index++) {
      const currentState = state[index];
      if (!currentState) continue;

      live++;
      this.age[index] += delta;
      let scale = 1;

      if (currentState === 1) {
        this.velocityY[index] -= 9.81 * delta;
        this.positionX[index] += this.velocityX[index] * delta;
        this.positionY[index] += this.velocityY[index] * delta;
        this.positionZ[index] += this.velocityZ[index] * delta;

        const angularX = this.angularX[index];
        const angularY = this.angularY[index];
        const angularZ = this.angularZ[index];
        const quaternionX = this.quaternionX[index];
        const quaternionY = this.quaternionY[index];
        const quaternionZ = this.quaternionZ[index];
        const quaternionW = this.quaternionW[index];
        const halfDelta = 0.5 * delta;

        const nextX = quaternionX + halfDelta * (angularX * quaternionW + angularY * quaternionZ - angularZ * quaternionY);
        const nextY = quaternionY + halfDelta * (angularY * quaternionW + angularZ * quaternionX - angularX * quaternionZ);
        const nextZ = quaternionZ + halfDelta * (angularZ * quaternionW + angularX * quaternionY - angularY * quaternionX);
        const nextW = quaternionW - halfDelta * (angularX * quaternionX + angularY * quaternionY + angularZ * quaternionZ);
        const inverseLength = 1 / (Math.hypot(nextX, nextY, nextZ, nextW) || 1);
        this.quaternionX[index] = nextX * inverseLength;
        this.quaternionY[index] = nextY * inverseLength;
        this.quaternionZ[index] = nextZ * inverseLength;
        this.quaternionW[index] = nextW * inverseLength;

        const floorLimit = this.floor[index] + 0.0065;
        if (this.positionY[index] < floorLimit && this.velocityY[index] < 0) {
          this.positionY[index] = floorLimit;
          const bounceCount = this.bounces[index]++;
          if (bounceCount < 2) {
            shellBouncePayload.pos.set(
              this.positionX[index],
              this.positionY[index],
              this.positionZ[index],
            );
            shellBouncePayload.surface = this.surface[index];
            this.context.events.emit("shell:bounce", shellBouncePayload);
          }
          if (this.velocityY[index] > -0.9 || bounceCount >= 4) {
            state[index] = 2;
            this.velocityX[index] = this.velocityY[index] = this.velocityZ[index] = 0;
            shellEuler.set(Math.PI / 2, 0, Math.random() * 6.28, "ZXY");
            tempQuaternion.setFromEuler(shellEuler);
            this.quaternionX[index] = tempQuaternion.x;
            this.quaternionY[index] = tempQuaternion.y;
            this.quaternionZ[index] = tempQuaternion.z;
            this.quaternionW[index] = tempQuaternion.w;
          } else {
            this.velocityY[index] = -this.velocityY[index] * (0.32 + Math.random() * 0.16);
            this.velocityX[index] = this.velocityX[index] * 0.6 + (Math.random() - 0.5) * 0.6;
            this.velocityZ[index] = this.velocityZ[index] * 0.6 + (Math.random() - 0.5) * 0.6;
            this.angularX[index] = (Math.random() - 0.5) * 50;
            this.angularY[index] = (Math.random() - 0.5) * 30;
            this.angularZ[index] = (Math.random() - 0.5) * 50;
            if (bounceCount === 0) this.findFloor(index);
          }
        }
        if (this.age[index] > 8) state[index] = 2;
      } else {
        this.restTime[index] += delta;
        if (this.restTime[index] < 4 && this.restTime[index] > delta * 1.5) continue;
        if (this.restTime[index] >= 4.7) {
          state[index] = 0;
          tempMatrix.makeScale(0, 0, 0);
          tempMatrix.toArray(matrixArray, index * 16);
          changed = true;
          continue;
        }
        if (this.restTime[index] >= 4) scale = 1 - (this.restTime[index] - 4) / 0.7;
      }

      tempQuaternion.set(
        this.quaternionX[index],
        this.quaternionY[index],
        this.quaternionZ[index],
        this.quaternionW[index],
      );
      tempPosition.set(this.positionX[index], this.positionY[index], this.positionZ[index]);
      tempScale.set(scale, scale, scale);
      tempMatrix.compose(tempPosition, tempQuaternion, tempScale);
      tempMatrix.toArray(matrixArray, index * 16);
      changed = true;
    }

    this.mesh.visible = live > 0;
    if (changed) this.mesh.instanceMatrix.needsUpdate = true;
  }
}

const DECAL_SIZES = {
  bullet_metal: 0.25,
  bullet_concrete: 0.34,
  bullet_wood: 0.24,
  scorch: 2.4,
  soot: 0.3,
  bullet_glass: 0.3,
};
const DECAL_FADE_NEIGHBORS = 14;

/** 四边形贴花池：环形覆盖，写满后淡出最早的一批。 */
class DecalPool {
  constructor(context, capacity = 160) {
    this.capacity = capacity;
    this.nextIndex = 0;
    this.count = 0;
    this.atlas = createDecalAtlas(256);

    const geometry = new THREE.BufferGeometry();
    this.positionAttribute = new THREE.BufferAttribute(new Float32Array(capacity * 12), 3);
    this.positionAttribute.setUsage(THREE.DynamicDrawUsage);
    this.normalAttribute = new THREE.BufferAttribute(new Float32Array(capacity * 12), 3);
    this.normalAttribute.setUsage(THREE.DynamicDrawUsage);
    this.uvAttribute = new THREE.BufferAttribute(new Float32Array(capacity * 8), 2);
    this.uvAttribute.setUsage(THREE.DynamicDrawUsage);
    this.colorAttribute = new THREE.BufferAttribute(new Float32Array(capacity * 16), 4);
    this.colorAttribute.setUsage(THREE.DynamicDrawUsage);
    this.baseAlpha = new Float32Array(capacity);

    geometry.setAttribute("position", this.positionAttribute);
    geometry.setAttribute("normal", this.normalAttribute);
    geometry.setAttribute("uv", this.uvAttribute);
    geometry.setAttribute("color", this.colorAttribute);

    const indices = new Uint16Array(capacity * 6);
    for (let i = 0; i < capacity; i++) {
      const vertexStart = i * 4;
      const indexStart = i * 6;
      indices[indexStart] = vertexStart;
      indices[indexStart + 1] = vertexStart + 1;
      indices[indexStart + 2] = vertexStart + 2;
      indices[indexStart + 3] = vertexStart;
      indices[indexStart + 4] = vertexStart + 2;
      indices[indexStart + 5] = vertexStart + 3;
    }
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));

    const material = new THREE.MeshStandardMaterial({
      map: this.atlas.map,
      roughnessMap: this.atlas.orm,
      metalnessMap: this.atlas.orm,
      roughness: 1,
      metalness: 1,
      transparent: true,
      vertexColors: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    if (this.atlas.nrm) {
      material.normalMap = this.atlas.nrm;
      material.normalScale = new THREE.Vector2(1, 1);
    }
    material.name = "fx_decals";

    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.renderOrder = -5;
    mesh.matrixAutoUpdate = false;
    mesh.name = "fx_decals";
    mesh.visible = false;
    this.mesh = mesh;

    this.uvs = {};
    for (const surface in DECAL_FRAMES) {
      this.uvs[surface] = DECAL_FRAMES[surface].map((frame) => this.atlas.uv(frame));
    }
  }

  clear() {
    this.colorAttribute.array.fill(0);
    this.positionAttribute.array.fill(0);
    this.colorAttribute.needsUpdate = true;
    this.positionAttribute.needsUpdate = true;
    this.nextIndex = 0;
    this.count = 0;
    this.mesh.visible = false;
  }

  add(position, normal, surface, size, opacity = 1, alpha = 1) {
    const frames = this.uvs[surface] || this.uvs.bullet_concrete;
    const uvRect = frames[(Math.random() * frames.length) | 0];
    const decalScale = (size || DECAL_SIZES[surface] || 0.25) * (0.85 + Math.random() * 0.3) * 0.5;
    const index = this.nextIndex;
    this.nextIndex = (index + 1) % this.capacity;
    if (this.count < this.capacity) this.count++;

    const normalXUnnormalized = normal.x;
    const normalYUnnormalized = normal.y;
    const normalZUnnormalized = normal.z;
    const length = Math.hypot(normalXUnnormalized, normalYUnnormalized, normalZUnnormalized) || 1;
    const normalX = normalXUnnormalized / length;
    const normalY = normalYUnnormalized / length;
    const normalZ = normalZUnnormalized / length;

    let tangentX;
    let tangentY;
    let tangentZ;
    if (Math.abs(normalY) > 0.9) {
      tangentX = 1;
      tangentY = 0;
      tangentZ = 0;
    } else {
      tangentX = -normalZ;
      tangentY = 0;
      tangentZ = normalX;
    }
    const tangentDotNormal = tangentX * normalX + tangentY * normalY + tangentZ * normalZ;
    tangentX -= normalX * tangentDotNormal;
    tangentY -= normalY * tangentDotNormal;
    tangentZ -= normalZ * tangentDotNormal;
    const tangentLength = Math.hypot(tangentX, tangentY, tangentZ) || 1;
    tangentX /= tangentLength;
    tangentY /= tangentLength;
    tangentZ /= tangentLength;

    const bitangentX = normalY * tangentZ - normalZ * tangentY;
    const bitangentY = normalZ * tangentX - normalX * tangentZ;
    const bitangentZ = normalX * tangentY - normalY * tangentX;

    const rotation =
      surface === "bullet_wood" ? (Math.random() - 0.5) * 0.3 : Math.random() * 6.283;
    const cosRotation = Math.cos(rotation);
    const sinRotation = Math.sin(rotation);

    const cornerAX = (tangentX * cosRotation + bitangentX * sinRotation) * decalScale;
    const cornerAY = (tangentY * cosRotation + bitangentY * sinRotation) * decalScale;
    const cornerAZ = (tangentZ * cosRotation + bitangentZ * sinRotation) * decalScale;
    const cornerBX = (bitangentX * cosRotation - tangentX * sinRotation) * decalScale;
    const cornerBY = (bitangentY * cosRotation - tangentY * sinRotation) * decalScale;
    const cornerBZ = (bitangentZ * cosRotation - tangentZ * sinRotation) * decalScale;

    const offset = 0.004 + (index % 7) * 3e-4;
    const centerX = position.x + normalX * offset;
    const centerY = position.y + normalY * offset;
    const centerZ = position.z + normalZ * offset;

    const positions = this.positionAttribute.array;
    const normals = this.normalAttribute.array;
    const uvs = this.uvAttribute.array;
    const colors = this.colorAttribute.array;

    let positionOffset = index * 12;
    positions[positionOffset] = centerX - cornerAX - cornerBX;
    positions[positionOffset + 1] = centerY - cornerAY - cornerBY;
    positions[positionOffset + 2] = centerZ - cornerAZ - cornerBZ;
    positions[positionOffset + 3] = centerX + cornerAX - cornerBX;
    positions[positionOffset + 4] = centerY + cornerAY - cornerBY;
    positions[positionOffset + 5] = centerZ + cornerAZ - cornerBZ;
    positions[positionOffset + 6] = centerX + cornerAX + cornerBX;
    positions[positionOffset + 7] = centerY + cornerAY + cornerBY;
    positions[positionOffset + 8] = centerZ + cornerAZ + cornerBZ;
    positions[positionOffset + 9] = centerX - cornerAX + cornerBX;
    positions[positionOffset + 10] = centerY - cornerAY + cornerBY;
    positions[positionOffset + 11] = centerZ - cornerAZ + cornerBZ;

    for (let vertex = 0; vertex < 4; vertex++) {
      normals[positionOffset + vertex * 3] = normalX;
      normals[positionOffset + vertex * 3 + 1] = normalY;
      normals[positionOffset + vertex * 3 + 2] = normalZ;
    }

    positionOffset = index * 8;
    uvs[positionOffset] = uvRect[0];
    uvs[positionOffset + 1] = uvRect[1];
    uvs[positionOffset + 2] = uvRect[2];
    uvs[positionOffset + 3] = uvRect[1];
    uvs[positionOffset + 4] = uvRect[2];
    uvs[positionOffset + 5] = uvRect[3];
    uvs[positionOffset + 6] = uvRect[0];
    uvs[positionOffset + 7] = uvRect[3];

    positionOffset = index * 16;
    this.baseAlpha[index] = alpha;
    for (let vertex = 0; vertex < 4; vertex++) {
      colors[positionOffset + vertex * 4] = opacity;
      colors[positionOffset + vertex * 4 + 1] = opacity;
      colors[positionOffset + vertex * 4 + 2] = opacity;
      colors[positionOffset + vertex * 4 + 3] = alpha;
    }

    if (this.count >= this.capacity) {
      for (let i = 0; i < DECAL_FADE_NEIGHBORS; i++) {
        const neighbor = (this.nextIndex + i) % this.capacity;
        const fade = (this.baseAlpha[neighbor] * (i + 1)) / (DECAL_FADE_NEIGHBORS + 1);
        const colorOffset = neighbor * 16;
        colors[colorOffset + 3] =
          colors[colorOffset + 7] =
          colors[colorOffset + 11] =
          colors[colorOffset + 15] =
            fade;
      }
    }

    this.positionAttribute.needsUpdate = true;
    this.normalAttribute.needsUpdate = true;
    this.uvAttribute.needsUpdate = true;
    this.colorAttribute.needsUpdate = true;
    this.mesh.visible = true;
  }
}

const LIT_PARTICLE_CAPACITY = 1400;
const ADDITIVE_PARTICLE_CAPACITY = 3200;

const randomFloat = Math.random;
const randomBetween = (min, max) => min + (max - min) * Math.random();

const scratchNormal = new THREE.Vector3();
const scratchDirection = new THREE.Vector3();
const scratchReflection = new THREE.Vector3();
const randomVector = new THREE.Vector3();
const physicsProbe = new THREE.Vector3();
const effectPoint = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const scratchColor = new THREE.Color();
const scratchRgb = [1, 1, 1];

/** 把颜色对象、数组或分量转成可复用的 RGB 数组。 */
function toRgbArray(color, red, green, blue) {
  if (color == null) {
    scratchRgb[0] = red;
    scratchRgb[1] = green;
    scratchRgb[2] = blue;
  } else if (Array.isArray(color)) {
    scratchRgb[0] = color[0];
    scratchRgb[1] = color[1];
    scratchRgb[2] = color[2];
  } else if (color.isColor) {
    scratchRgb[0] = color.r;
    scratchRgb[1] = color.g;
    scratchRgb[2] = color.b;
  } else {
    scratchColor.set(color);
    scratchRgb[0] = scratchColor.r;
    scratchRgb[1] = scratchColor.g;
    scratchRgb[2] = scratchColor.b;
  }
  return scratchRgb;
}

/** 在球体内取随机点，并把结果投影到球面上。 */
function randomPointInSphere(center, radius, out) {
  const x = randomFloat() * 2 - 1;
  const y = randomFloat() * 2 - 1;
  const z = randomFloat() * 2 - 1;
  const length = Math.hypot(x, y, z) || 1;
  const scale = (radius * Math.cbrt(randomFloat())) / length;
  out.set(center.x + x * scale, center.y + y * scale, center.z + z * scale);
  const outLength = out.length();
  if (outLength < 1e-4) out.copy(center);
  else out.multiplyScalar(1 / outLength);
  return out;
}

/** 场景内的环境发射器槽位（蒸汽、余烬、火焰、滴漏等）。 */
class AmbientEmitter {
  constructor() {
    this.active = false;
    this.kind = "steam";
    this.position = new THREE.Vector3();
    this.accumulator = 0;
    this.secondaryAccumulator = 0;
    this.ttl = Infinity;
    this.scale = 1;
    this.shade = 1;
    this.age = 0;
    this.light = null;
    this.dropTimer = -1;
  }

  stop() {
    this.active = false;
    if (this.light) {
      this.light.release();
      this.light = null;
    }
  }

  setPos(position) {
    this.position.copy(position);
  }
}

/** 特效系统：粒子、拖尾、贴花、碎屑、弹壳与环境发射器的统一入口。 */
export class FxSystem {
  constructor(context) {
    this.context = context;
    const scene = context.scene || (context.render && context.render.scene);

    this.wind = new THREE.Vector3(-0.8, 0, 0.3);
    this.sunColor = new THREE.Vector3(
      SUN_LIGHT.color.r,
      SUN_LIGHT.color.g,
      SUN_LIGHT.color.b,
    ).multiplyScalar((SUN_LIGHT.intensity / Math.PI) * 0.9);
    this.ambientHigh = new THREE.Vector3(
      SKY_COLORS.zenith.r * 0.6 + SKY_COLORS.horizonAway.r * 0.5 + SKY_COLORS.fog.r * 0.25,
      SKY_COLORS.zenith.g * 0.6 + SKY_COLORS.horizonAway.g * 0.5 + SKY_COLORS.fog.g * 0.25,
      SKY_COLORS.zenith.b * 0.6 + SKY_COLORS.horizonAway.b * 0.5 + SKY_COLORS.fog.b * 0.25,
    );
    this.ambientLow = new THREE.Vector3(
      SKY_COLORS.horizonAway.r * 0.3 + SKY_COLORS.fog.r * 0.14,
      SKY_COLORS.horizonAway.g * 0.3 + SKY_COLORS.fog.g * 0.14,
      SKY_COLORS.horizonAway.b * 0.3 + SKY_COLORS.fog.b * 0.14,
    );

    this.litBatch = new ParticleBatch(context, LIT_PARTICLE_CAPACITY, {
      lit: true,
      texture: createLitAtlasTexture(128),
      columns: LIT_ATLAS_COLUMNS,
      rows: LIT_ATLAS_ROWS,
      renderOrder: 10,
      sun: this.sunColor,
      sunDir: SUN_LIGHT.dir.clone().normalize(),
      ambientLow: this.ambientLow,
      ambientHigh: this.ambientHigh,
    });
    this.additiveBatch = new ParticleBatch(context, ADDITIVE_PARTICLE_CAPACITY, {
      lit: false,
      texture: createAdditiveAtlasTexture(128),
      columns: ADDITIVE_ATLAS_COLUMNS,
      rows: ADDITIVE_ATLAS_ROWS,
      renderOrder: 20,
    });

    this.litParticles = new ParticlePool(LIT_PARTICLE_CAPACITY, true);
    this.additiveParticles = new ParticlePool(ADDITIVE_PARTICLE_CAPACITY - 160, false);
    this.tracerPool = new TracerPool(48);
    this.debrisPool = new DebrisPool(context, 256);
    this.shellPool = new ShellPool(context, 60);
    this.decalPool = new DecalPool(context, 160);

    this.root = new THREE.Group();
    this.root.name = "fx";
    this.root.add(
      this.decalPool.mesh,
      this.debrisPool.mesh,
      this.shellPool.mesh,
      this.litBatch.mesh,
      this.additiveBatch.mesh,
    );
    scene.add(this.root);

    this.effectTime = 0;
    this.lastLightFlashTime = -1;
    this.lastTracerTrailTime = -1;
    this.impactPoint = new THREE.Vector3();
    this.explosionPayload = {
      pos: new THREE.Vector3(),
      size: 1,
    };

    this.emitters = [];
    for (let i = 0; i < 24; i++) this.emitters.push(new AmbientEmitter());
    this.inertEmitter = {
      active: false,
      position: new THREE.Vector3(),
      stop() {},
      setPos() {},
    };

    const publicMethods = [
      "update",
      "clear",
      "muzzleFlash",
      "tracer",
      "impact",
      "sparks",
      "smoke",
      "dust",
      "explosion",
      "shell",
      "splash",
      "addEmitter",
      "debris",
      "decal",
      "stats",
    ];
    for (const method of publicMethods) this[method] = this[method].bind(this);

    context.events.on("impact", (event) => {
      if (!event || !event.point) return;
      this.impact(event.point, event.normal, event.surface, event.dir, event.enemy);
    });
    context.events.on("player:step", (event) => {
      const position = (event && event.pos) || (context.player && context.player.pos);
      if (!position) return;
      if ((event && event.surface === "water") || this._isPuddle(position.x, position.z)) {
        effectPoint.set(position.x, Math.max(0, position.y), position.z);
        this.splash(effectPoint, event && event.sprint ? 0.55 : 0.4);
      }
    });
    context.events.on("player:land", (event) => {
      const position = context.player && context.player.pos;
      if (!position) return;
      effectPoint.set(position.x, Math.max(0, position.y), position.z);
      if ((event && event.surface === "water") || this._isPuddle(position.x, position.z)) {
        this.splash(effectPoint, 0.9);
      } else if (event && event.speed > 5) {
        const shade = this._surfaceShade(effectPoint, UP);
        for (let i = 0; i < 6; i++) {
          const angle = randomFloat() * 6.283;
          this._emitSmokeParticle(
            effectPoint.x + Math.cos(angle) * 0.2,
            effectPoint.y + 0.08,
            effectPoint.z + Math.sin(angle) * 0.2,
            Math.cos(angle) * 1.6,
            0.3,
            Math.sin(angle) * 1.6,
            randomBetween(0.7, 1.2),
            0.15,
            randomBetween(0.5, 0.8),
            0.45,
            0.44,
            0.42,
            0.22,
            shade,
            3,
            0.1,
            0.8,
            -1,
          );
        }
      }
    });
  }

  static async create(context) {
    return new FxSystem(context);
  }

  /** 特效展示场景：粒子、拖尾与贴花的固定演示。 */
  static showcase(context) {
    return createFxShowcase(context);
  }

  _isPuddle(x, z) {
    try {
      return !!(
        this.context.ground &&
        this.context.ground.isPuddle &&
        this.context.ground.isPuddle(x, z)
      );
    } catch {
      return false;
    }
  }

  _getLightPool() {
    return this.context.render && this.context.render.lightPool;
  }

  _flashLight(position, color, intensity, distance, duration) {
    const lightPool = this._getLightPool();
    if (lightPool) lightPool.flash(position, color, intensity, distance, duration);
  }

  /** 采样表面是否被遮挡，返回亮度系数。 */
  _surfaceShade(point, normal) {
    const physics = this.context.physics;
    if (!physics || !physics.raycast) return 1;
    physicsProbe.copy(point);
    if (normal) physicsProbe.addScaledVector(normal, 0.08);
    physicsProbe.y += 0.03;
    let hit = null;
    try {
      hit = physics.raycast(physicsProbe, SUN_LIGHT.dir, 90);
    } catch {
      hit = null;
    }
    return hit ? 0.2 : 1;
  }

  /** 射线探测脚下地面高度。 */
  _floorHeight(point) {
    const physics = this.context.physics;
    if (!physics || !physics.raycast) return 0;
    physicsProbe.copy(point);
    physicsProbe.y += 0.1;
    let hit = null;
    try {
      hit = physics.raycast(physicsProbe, DOWN, 12);
    } catch {
      hit = null;
    }
    return hit ? hit.point.y : -50;
  }

  _emitSmokeParticle(
    x,
    y,
    z,
    velocityX,
    velocityY,
    velocityZ,
    lifetime,
    startSize,
    endSize,
    red,
    green,
    blue,
    alpha,
    shade,
    drag,
    gravity,
    wind,
    frame,
  ) {
    const index = this.litParticles.emit(
      x,
      y,
      z,
      velocityX,
      velocityY,
      velocityZ,
      lifetime,
      startSize,
      endSize,
    );
    if (index < 0) return -1;

    this.litParticles.colorR[index] = red;
    this.litParticles.colorG[index] = green;
    this.litParticles.colorB[index] = blue;
    this.litParticles.alpha[index] = alpha;
    this.litParticles.shade[index] = shade;
    this.litParticles.drag[index] = drag;
    this.litParticles.gravity[index] = -gravity;
    this.litParticles.wind[index] = wind;
    this.litParticles.turbulence[index] = 0.5;
    this.litParticles.rotation[index] = randomFloat() * 6.283;
    this.litParticles.rotationSpeed[index] = (randomFloat() - 0.5) * 1.2;
    this.litParticles.frame[index] = frame < 0 ? (randomFloat() * 6) | 0 : frame;
    this.litParticles.fadeIn[index] = 0.06;
    this.litParticles.fadeOut[index] = 0.3;
    this.litParticles.sizeCurve[index] = 2.5;
    return index;
  }

  _emitStreakParticle(x, y, z, velocityX, velocityY, velocityZ, lifetime, size, red, green, blue, bounds) {
    const index = this.additiveParticles.emit(
      x,
      y,
      z,
      velocityX,
      velocityY,
      velocityZ,
      lifetime,
      size,
      size * 0.5,
    );
    if (index < 0) return -1;

    this.additiveParticles.mode[index] = 1;
    this.additiveParticles.frame[index] = ATLAS_STREAK;
    this.additiveParticles.stretch[index] = 0.03;
    this.additiveParticles.gravity[index] = 9.81;
    this.additiveParticles.drag[index] = 0.9;
    this.additiveParticles.colorRamp[index] = 1;
    this.additiveParticles.colorR[index] = red * 0.6;
    this.additiveParticles.colorG[index] = green * 0.6;
    this.additiveParticles.colorB[index] = blue * 0.6;
    this.additiveParticles.fadeOut[index] = 0.55;
    this.additiveParticles.bounds[index] = bounds;
    this.additiveParticles.sizeCurve[index] = 1;
    return index;
  }

  _emitSparkBurst(
    origin,
    direction,
    count,
    speedMin,
    speedMax,
    spread,
    lifeMin,
    lifeMax,
    red,
    green,
    blue,
    bounds,
  ) {
    for (let i = 0; i < count; i++) {
      randomPointInSphere(direction, spread, randomVector);
      const speed = randomBetween(speedMin, speedMax) * (0.35 + 0.65 * randomFloat());
      this._emitStreakParticle(
        origin.x,
        origin.y,
        origin.z,
        randomVector.x * speed,
        randomVector.y * speed,
        randomVector.z * speed,
        randomBetween(lifeMin, lifeMax),
        randomBetween(0.01, 0.02),
        red * randomBetween(0.6, 1.2),
        green * randomBetween(0.6, 1.2),
        blue,
        bounds,
      );
    }
  }

  _emitGlowParticle(x, y, z, lifetime, startSize, endSize, red, green, blue, frame) {
    const index = this.additiveParticles.emit(
      x,
      y,
      z,
      0,
      0,
      0,
      lifetime,
      startSize,
      endSize,
    );
    if (index < 0) return -1;

    this.additiveParticles.frame[index] = frame;
    this.additiveParticles.colorR[index] = red;
    this.additiveParticles.colorG[index] = green;
    this.additiveParticles.colorB[index] = blue;
    this.additiveParticles.fadeOut[index] = 0.2;
    this.additiveParticles.rotation[index] = randomFloat() * 6.283;
    this.additiveParticles.sizeCurve[index] = 1.5;
    return index;
  }

  _emitSoftParticle(x, y, z, lifetime, startSize, endSize, red, green, blue) {
    const index = this.additiveParticles.emit(
      x,
      y,
      z,
      0,
      0,
      0,
      lifetime,
      startSize,
      endSize,
    );
    if (index < 0) return -1;

    this.additiveParticles.mode[index] = 2;
    this.additiveParticles.frame[index] = ATLAS_RING;
    this.additiveParticles.colorR[index] = red;
    this.additiveParticles.colorG[index] = green;
    this.additiveParticles.colorB[index] = blue;
    this.additiveParticles.fadeOut[index] = 0.15;
    this.additiveParticles.fadeIn[index] = 0.08;
    this.additiveParticles.sizeCurve[index] = 2.2;
    this.additiveParticles.rotation[index] = randomFloat() * 6.283;
    return index;
  }

  _emitDebrisBurst(
    origin,
    direction,
    count,
    speedMin,
    speedMax,
    sizeXMin,
    sizeXMax,
    sizeYMin,
    sizeYMax,
    sizeZMin,
    sizeZMax,
    red,
    green,
    blue,
    spread,
    floor,
  ) {
    for (let i = 0; i < count; i++) {
      randomPointInSphere(direction, spread, randomVector);
      const speed = randomBetween(speedMin, speedMax);
      const sizeScale = randomBetween(0.8, 1.15);
      this.debrisPool.add(
        origin.x + randomVector.x * 0.02,
        origin.y + randomVector.y * 0.02,
        origin.z + randomVector.z * 0.02,
        randomVector.x * speed,
        randomVector.y * speed + 0.8,
        randomVector.z * speed,
        randomBetween(sizeXMin, sizeXMax),
        randomBetween(sizeYMin, sizeYMax),
        randomBetween(sizeZMin, sizeZMax),
        red * sizeScale,
        green * sizeScale,
        blue * sizeScale,
        randomBetween(3.5, 6),
        floor,
      );
    }
  }

  sparks(point, direction = UP, count = 12) {
    scratchDirection.copy(direction || UP);
    if (scratchDirection.lengthSq() < 1e-6) scratchDirection.copy(UP);
    scratchDirection.normalize();

    this._emitSparkBurst(
      point,
      scratchDirection,
      count,
      5,
      18,
      0.6,
      0.15,
      0.5,
      36,
      22,
      9,
      BOUND_BOUNCE,
    );
    this._emitGlowParticle(point.x, point.y, point.z, 0.05, 0.2, 0.35, 10, 6.5, 3, ATLAS_SOFT_DOT);
  }

  smoke(point, options = {}) {
    const size = options.size || 1;
    const life = options.life || 2.5;
    const rise = options.rise === undefined ? 0.6 : options.rise;
    const color = toRgbArray(options.color, 0.32, 0.32, 0.33);
    const velocity = options.vel;
    const shade = this._surfaceShade(point, null);
    const count = options.count || 3;

    for (let i = 0; i < count; i++) {
      this._emitSmokeParticle(
        point.x + (randomFloat() - 0.5) * 0.2 * size,
        point.y + (randomFloat() - 0.5) * 0.2 * size,
        point.z + (randomFloat() - 0.5) * 0.2 * size,
        (velocity ? velocity.x : 0) + (randomFloat() - 0.5) * 0.4,
        (velocity ? velocity.y : 0) + randomFloat() * 0.3,
        (velocity ? velocity.z : 0) + (randomFloat() - 0.5) * 0.4,
        life * randomBetween(0.75, 1.2),
        size * 0.3,
        size * randomBetween(1, 1.5),
        color[0],
        color[1],
        color[2],
        options.alpha || 0.4,
        shade,
        1.2,
        rise,
        1,
        -1,
      );
    }
  }

  dust(point, direction = UP, scale = 1, red = 0.5, green = 0.48, blue = 0.45) {
    scratchDirection.copy(direction || UP);
    if (scratchDirection.lengthSq() < 1e-6) scratchDirection.copy(UP);
    scratchDirection.normalize();
    const shade = this._surfaceShade(point, scratchDirection);

    for (let i = 0; i < 8; i++) {
      randomPointInSphere(scratchDirection, 0.5, randomVector);
      const speed = randomBetween(1, 4.5) * scale;
      const colorScale = randomBetween(0.85, 1.1);
      this._emitSmokeParticle(
        point.x + scratchDirection.x * 0.03,
        point.y + scratchDirection.y * 0.03,
        point.z + scratchDirection.z * 0.03,
        randomVector.x * speed,
        randomVector.y * speed,
        randomVector.z * speed,
        randomBetween(0.5, 1.1),
        0.08 * scale,
        randomBetween(0.35, 0.7) * scale,
        red * colorScale,
        green * colorScale,
        blue * colorScale,
        0.9,
        shade,
        3.5,
        0.15,
        0.6,
        i < 3 ? 7 : -1,
      );
    }

    for (let i = 0; i < 2; i++) {
      this._emitSmokeParticle(
        point.x + scratchDirection.x * 0.15,
        point.y + scratchDirection.y * 0.15,
        point.z + scratchDirection.z * 0.15,
        scratchDirection.x * 0.5 + (randomFloat() - 0.5) * 0.3,
        scratchDirection.y * 0.5 + 0.1,
        scratchDirection.z * 0.5 + (randomFloat() - 0.5) * 0.3,
        randomBetween(2.2, 3.6),
        0.25 * scale,
        randomBetween(0.9, 1.5) * scale,
        red,
        green,
        blue,
        0.28,
        shade,
        1.5,
        0.1,
        1,
        -1,
      );
    }

    return shade;
  }

  splash(point, scale = 1) {
    const shade = this._surfaceShade(point, UP);
    const surfaceY = point.y;

    for (let i = 0; i < 5; i++) {
      const size = randomBetween(0.35, 0.6) * scale;
      const index = this._emitSmokeParticle(
        point.x + (randomFloat() - 0.5) * 0.08 * scale,
        surfaceY + 0.1 * scale,
        point.z + (randomFloat() - 0.5) * 0.08 * scale,
        (randomFloat() - 0.5) * 0.5,
        randomBetween(1.6, 2.8) * Math.sqrt(scale),
        (randomFloat() - 0.5) * 0.5,
        randomBetween(0.4, 0.65),
        size * 0.3,
        size,
        0.72,
        0.78,
        0.84,
        0.95,
        shade,
        0.5,
        -7,
        0,
        6,
      );
      if (index >= 0) {
        this.litParticles.rotation[index] = (randomFloat() - 0.5) * 0.3;
        this.litParticles.rotationSpeed[index] = 0;
        this.litParticles.turbulence[index] = 0;
        this.litParticles.sizeCurve[index] = 3;
        this.litParticles.fadeOut[index] = 0.4;
      }
    }

    for (let i = 0; i < 2; i++) {
      this._emitSmokeParticle(
        point.x,
        surfaceY + 0.15 * scale,
        point.z,
        (randomFloat() - 0.5) * 0.6,
        0.5,
        (randomFloat() - 0.5) * 0.6,
        randomBetween(0.7, 1.1),
        0.2 * scale,
        0.7 * scale,
        0.7,
        0.75,
        0.8,
        0.14,
        shade,
        2,
        0,
        0.8,
        -1,
      );
    }

    const red = 1.9 * shade + 0.35;
    const green = 1.5 * shade + 0.45;
    const blue = 1.05 * shade + 0.55;
    const sparkCount = Math.round(14 * Math.min(scale, 1.6));

    for (let i = 0; i < sparkCount; i++) {
      randomPointInSphere(UP, 0.75, randomVector);
      const speed = randomBetween(1.5, 4.8) * Math.sqrt(scale);
      const index = this.additiveParticles.emit(
        point.x,
        surfaceY + 0.03,
        point.z,
        randomVector.x * speed,
        Math.abs(randomVector.y) * speed,
        randomVector.z * speed,
        randomBetween(0.5, 1),
        randomBetween(0.012, 0.024),
        0.01,
      );
      if (index >= 0) {
        this.additiveParticles.mode[index] = 1;
        this.additiveParticles.frame[index] = ATLAS_FLASH;
        this.additiveParticles.stretch[index] = 0.012;
        this.additiveParticles.gravity[index] = 9.81;
        this.additiveParticles.drag[index] = 0.4;
        this.additiveParticles.colorR[index] = red;
        this.additiveParticles.colorG[index] = green;
        this.additiveParticles.colorB[index] = blue;
        this.additiveParticles.fadeOut[index] = 0.7;
        this.additiveParticles.bounds[index] = BOUND_KILL;
        this.additiveParticles.sizeCurve[index] = 1;
        this.additiveParticles.groundY[index] = surfaceY;
      }
    }

    this._emitSoftParticle(
      point.x,
      surfaceY + 0.012,
      point.z,
      0.9,
      0.12 * scale,
      1.5 * scale,
      0.3 * shade + 0.08,
      0.27 * shade + 0.09,
      0.22 * shade + 0.1,
    );
    const foamIndex = this._emitSoftParticle(
      point.x,
      surfaceY + 0.012,
      point.z,
      1.3,
      0.05 * scale,
      1 * scale,
      0.2 * shade + 0.05,
      0.18 * shade + 0.06,
      0.15 * shade + 0.07,
    );
    if (foamIndex >= 0) this.additiveParticles.fadeIn[foamIndex] = 0.35;
  }

  debris(point, options = {}) {
    let color;
    if (options.color !== undefined) {
      color = toRgbArray(options.color, 0.4, 0.4, 0.4);
    } else if (options.mat) {
      let material = null;
      try {
        material =
          typeof options.mat === "string" ? this.context.mats.get(options.mat) : options.mat;
      } catch {
        material = null;
      }
      color = toRgbArray(material && material.color ? material.color : null, 0.4, 0.4, 0.4);
    } else {
      color = toRgbArray(null, 0.4, 0.39, 0.37);
    }

    const red = color[0];
    const green = color[1];
    const blue = color[2];
    const size = options.size || 0.06;
    const speed = options.speed || 5;

    scratchDirection.copy(options.normal || UP).normalize();
    this._emitDebrisBurst(
      point,
      scratchDirection,
      Math.min(options.count || 6, 40),
      speed * 0.4,
      speed * 1.3,
      size * 0.4,
      size * 1.2,
      size * 0.3,
      size * 0.9,
      size * 0.4,
      size * 1.2,
      red,
      green,
      blue,
      options.spread || 1,
      this._floorHeight(point),
    );
  }

  impact(point, normal, surface, direction, enemy) {
    scratchNormal.copy(normal || UP);
    if (scratchNormal.lengthSq() < 1e-6) scratchNormal.copy(UP);
    scratchNormal.normalize();
    if (direction && direction.lengthSq() > 1e-6) {
      scratchDirection.copy(direction).normalize();
    } else {
      scratchDirection.copy(scratchNormal).negate();
    }
    scratchReflection
      .copy(scratchDirection)
      .addScaledVector(scratchNormal, -2 * scratchDirection.dot(scratchNormal))
      .normalize();

    const impactPosition = this.impactPoint.copy(point);
    if (enemy) surface = "enemy";
    if (
      surface !== "enemy" &&
      surface !== "water" &&
      scratchNormal.y > 0.7 &&
      this.context.ground &&
      this.context.ground.isPuddle
    ) {
      try {
        if (this.context.ground.isPuddle(impactPosition.x, impactPosition.z) && impactPosition.y < 0.08) {
          surface = "water";
        }
      } catch {}
    }

    const cameraPosition = this.context.camera
      ? this.context.camera.position
      : physicsProbe.set(0, 0, 0);
    const far = cameraPosition.distanceToSquared(impactPosition) > 3025;
    const distanceFactor = far ? 0.5 : 1;
    const normalX = scratchNormal.x;
    const normalY = scratchNormal.y;
    const normalZ = scratchNormal.z;

    switch (surface) {
      case "metal": {
        randomVector
          .copy(scratchReflection)
          .addScaledVector(scratchNormal, 0.6)
          .normalize();
        scratchDirection.copy(randomVector);
        this._emitSparkBurst(
          impactPosition,
          scratchDirection,
          Math.round(18 * distanceFactor),
          6,
          24,
          0.55,
          0.1,
          0.38,
          40,
          25,
          10.5,
          0,
        );
        this._emitSparkBurst(
          impactPosition,
          scratchDirection,
          2 + ((randomFloat() * 2) | 0),
          9,
          18,
          0.9,
          0.7,
          1.3,
          32,
          18,
          7,
          BOUND_BOUNCE,
        );
        this._emitGlowParticle(
          impactPosition.x + normalX * 0.03,
          impactPosition.y + normalY * 0.03,
          impactPosition.z + normalZ * 0.03,
          0.05,
          0.25,
          0.45,
          16,
          11,
          5.5,
          ATLAS_SOFT_DOT,
        );
        this._emitGlowParticle(
          impactPosition.x + normalX * 0.04,
          impactPosition.y + normalY * 0.04,
          impactPosition.z + normalZ * 0.04,
          0.04,
          0.35,
          0.5,
          9,
          6,
          2.6,
          ATLAS_SPARK_A + ((randomFloat() * 2) | 0),
        );
        if (this.effectTime - this.lastLightFlashTime > 0.09) {
          this.lastLightFlashTime = this.effectTime;
          physicsProbe.copy(impactPosition).addScaledVector(scratchNormal, 0.12);
          this._flashLight(physicsProbe, 16760944, 10, 5, 0.05);
        }

        const shade = this._surfaceShade(impactPosition, scratchNormal);
        for (let i = 0; i < 2; i++) {
          this._emitSmokeParticle(
            impactPosition.x + normalX * 0.04,
            impactPosition.y + normalY * 0.04,
            impactPosition.z + normalZ * 0.04,
            normalX * 0.8 + (randomFloat() - 0.5) * 0.5,
            normalY * 0.8 + 0.2,
            normalZ * 0.8 + (randomFloat() - 0.5) * 0.5,
            randomBetween(0.5, 0.9),
            0.06,
            randomBetween(0.3, 0.5),
            0.4,
            0.4,
            0.41,
            0.4,
            shade,
            2.5,
            0.3,
            0.8,
            -1,
          );
        }

        if (!far) {
          this._emitDebrisBurst(
            impactPosition,
            scratchNormal,
            2,
            1.5,
            4,
            0.012,
            0.03,
            0.003,
            0.005,
            0.01,
            0.025,
            0.2,
            0.21,
            0.23,
            0.8,
            this._floorHeight(impactPosition),
          );
        }
        this.decalPool.add(impactPosition, scratchNormal, "bullet_metal");
        break;
      }

      case "wood": {
        const strength = this.dust(impactPosition, scratchNormal, 0.75, 0.5, 0.42, 0.32);
        this._emitDebrisBurst(
          impactPosition,
          scratchNormal,
          far ? 3 : 7,
          2,
          6,
          0.004,
          0.009,
          0.03,
          0.1,
          0.004,
          0.012,
          0.62,
          0.5,
          0.33,
          0.7,
          this._floorHeight(impactPosition),
        );
        if (strength > 0.5 && randomFloat() < 0.3) {
          this._emitGlowParticle(
            impactPosition.x,
            impactPosition.y,
            impactPosition.z,
            0.04,
            0.1,
            0.2,
            3,
            2,
            1,
            ATLAS_SOFT_DOT,
          );
        }
        this.decalPool.add(impactPosition, scratchNormal, "bullet_wood");
        break;
      }

      case "water": {
        this.splash(impactPosition, 1);
        break;
      }

      case "rubber":
      case "dirt": {
        const shade = this._surfaceShade(impactPosition, scratchNormal);
        const isDirt = surface === "dirt";
        const red = isDirt ? 0.3 : 0.14;
        const green = isDirt ? 0.25 : 0.14;
        const blue = isDirt ? 0.19 : 0.14;
        for (let i = 0; i < 5; i++) {
          randomPointInSphere(scratchNormal, 0.6, randomVector);
          const speed = randomBetween(0.6, 2.6);
          this._emitSmokeParticle(
            impactPosition.x + normalX * 0.03,
            impactPosition.y + normalY * 0.03,
            impactPosition.z + normalZ * 0.03,
            randomVector.x * speed,
            randomVector.y * speed,
            randomVector.z * speed,
            randomBetween(0.5, 1),
            0.07,
            randomBetween(0.3, 0.55),
            red,
            green,
            blue,
            0.85,
            shade,
            3.5,
            0.1,
            0.6,
            i < 2 ? 7 : -1,
          );
        }
        this._emitDebrisBurst(
          impactPosition,
          scratchNormal,
          3,
          1.5,
          4,
          0.01,
          0.03,
          0.008,
          0.02,
          0.01,
          0.03,
          red * 0.8,
          green * 0.8,
          blue * 0.8,
          0.7,
          this._floorHeight(impactPosition),
        );
        this.decalPool.add(impactPosition, scratchNormal, "soot", 0.2, 1, 0.8);
        break;
      }

      case "glass": {
        for (let i = 0; i < 12; i++) {
          randomPointInSphere(scratchNormal, 0.9, randomVector);
          const speed = randomBetween(1.5, 6);
          const index = this.additiveParticles.emit(
            impactPosition.x,
            impactPosition.y,
            impactPosition.z,
            randomVector.x * speed,
            randomVector.y * speed,
            randomVector.z * speed,
            randomBetween(0.4, 0.9),
            randomBetween(0.012, 0.02),
            0.008,
          );
          if (index >= 0) {
            this.additiveParticles.mode[index] = 1;
            this.additiveParticles.frame[index] = ATLAS_FLASH;
            this.additiveParticles.stretch[index] = 0.01;
            this.additiveParticles.gravity[index] = 9.81;
            this.additiveParticles.colorR[index] = 2.6;
            this.additiveParticles.colorG[index] = 2.7;
            this.additiveParticles.colorB[index] = 2.8;
            this.additiveParticles.bounds[index] = BOUND_KILL;
            this.additiveParticles.colorRamp[index] = 3;
          }
        }
        this._emitDebrisBurst(
          impactPosition,
          scratchNormal,
          4,
          1.5,
          5,
          0.01,
          0.03,
          0.002,
          0.004,
          0.01,
          0.03,
          0.62,
          0.72,
          0.74,
          0.8,
          this._floorHeight(impactPosition),
        );
        this._emitSmokeParticle(
          impactPosition.x,
          impactPosition.y,
          impactPosition.z,
          normalX * 0.6,
          normalY * 0.6 + 0.2,
          normalZ * 0.6,
          0.6,
          0.08,
          0.4,
          0.75,
          0.8,
          0.82,
          0.2,
          this._surfaceShade(impactPosition, scratchNormal),
          2.5,
          0.2,
          0.8,
          -1,
        );
        this.decalPool.add(impactPosition, scratchNormal, "bullet_glass");
        break;
      }

      case "enemy": {
        randomVector
          .copy(scratchReflection)
          .addScaledVector(scratchNormal, 0.8)
          .normalize();
        scratchDirection.copy(randomVector);
        this._emitSparkBurst(
          impactPosition,
          scratchDirection,
          Math.round(13 * distanceFactor),
          5,
          20,
          0.9,
          0.12,
          0.45,
          42,
          29,
          14,
          0,
        );
        this._emitSparkBurst(
          impactPosition,
          scratchDirection,
          2,
          6,
          12,
          1,
          0.6,
          1.1,
          32,
          18,
          7,
          BOUND_BOUNCE,
        );
        this._emitGlowParticle(
          impactPosition.x,
          impactPosition.y,
          impactPosition.z,
          0.06,
          0.3,
          0.55,
          18,
          12,
          6,
          ATLAS_SOFT_DOT,
        );
        this._emitGlowParticle(
          impactPosition.x,
          impactPosition.y,
          impactPosition.z,
          0.04,
          0.3,
          0.45,
          8,
          5,
          2.4,
          ATLAS_SPARK_A + ((randomFloat() * 2) | 0),
        );
        if (this.effectTime - this.lastLightFlashTime > 0.09) {
          this.lastLightFlashTime = this.effectTime;
          this._flashLight(impactPosition, 16756832, 8, 4.5, 0.05);
        }

        const shade = this._surfaceShade(impactPosition, scratchNormal);
        for (let i = 0; i < 2; i++) {
          this._emitSmokeParticle(
            impactPosition.x,
            impactPosition.y,
            impactPosition.z,
            normalX * 0.5 + (randomFloat() - 0.5) * 0.4,
            normalY * 0.5 + 0.3,
            normalZ * 0.5 + (randomFloat() - 0.5) * 0.4,
            randomBetween(0.6, 1.1),
            0.06,
            randomBetween(0.3, 0.5),
            0.13,
            0.13,
            0.14,
            0.65,
            shade,
            2.2,
            0.5,
            0.9,
            -1,
          );
        }

        if (!far) {
          const dark = randomFloat() < 0.35;
          this._emitDebrisBurst(
            impactPosition,
            scratchNormal,
            3,
            2,
            6,
            0.012,
            0.035,
            0.004,
            0.008,
            0.012,
            0.03,
            0.6,
            dark ? 0.2 : 0.62,
            dark ? 0.05 : 0.64,
            0.8,
            this._floorHeight(impactPosition),
          );
        }
        break;
      }

      default: {
        this.dust(impactPosition, scratchNormal, 1, 0.52, 0.5, 0.47);
        this._emitDebrisBurst(
          impactPosition,
          scratchNormal,
          far ? 2 : 4,
          1.5,
          5.5,
          0.012,
          0.035,
          0.008,
          0.02,
          0.012,
          0.035,
          0.42,
          0.41,
          0.39,
          0.7,
          this._floorHeight(impactPosition),
        );
        randomVector
          .copy(scratchReflection)
          .addScaledVector(scratchNormal, 0.7)
          .normalize();
        scratchDirection.copy(randomVector);

        for (let i = 0; i < 4; i++) {
          randomPointInSphere(scratchDirection, 0.5, randomVector);
          const speed = randomBetween(3, 9);
          const index = this._emitSmokeParticle(
            impactPosition.x,
            impactPosition.y,
            impactPosition.z,
            randomVector.x * speed,
            randomVector.y * speed,
            randomVector.z * speed,
            randomBetween(0.25, 0.45),
            0.03,
            0.09,
            0.6,
            0.58,
            0.54,
            0.7,
            1,
            2,
            -6,
            0.2,
            7,
          );
          if (index >= 0) this.litParticles.turbulence[index] = 0;
        }

        if (randomFloat() < 0.3) {
          this._emitSparkBurst(
            impactPosition,
            scratchDirection,
            3,
            4,
            10,
            0.6,
            0.08,
            0.2,
            26,
            15,
            6,
            0,
          );
        }
        this.decalPool.add(impactPosition, scratchNormal, "bullet_concrete");
      }
    }
  }

  tracer(from, to, options = {}) {
    const color = toRgbArray(options.color, 1, 0.8, 0.46);
    const intensity = options.intensity || 16;
    this.tracerPool.add(
      from,
      to,
      color[0] * intensity,
      color[1] * intensity,
      color[2] * intensity,
      options.speed || 260,
      options.width || 0.024,
    );

    if (this.effectTime - this.lastTracerTrailTime > 0.07 && options.trail !== false) {
      this.lastTracerTrailTime = this.effectTime;
      randomVector.subVectors(to, from);
      const distance = randomVector.length();
      if (distance > 2) {
        randomVector.multiplyScalar(1 / distance);
        const trailCount = 5;
        const trailLength = Math.min(distance, 7);
        const shade = this._surfaceShade(from, null);
        for (let i = 0; i < trailCount; i++) {
          const along = 0.6 + ((i + randomFloat()) / trailCount) * (trailLength - 0.6);
          const index = this._emitSmokeParticle(
            from.x + randomVector.x * along,
            from.y + randomVector.y * along,
            from.z + randomVector.z * along,
            randomVector.x * 0.6,
            0.05,
            randomVector.z * 0.6,
            randomBetween(0.45, 0.8),
            0.04,
            randomBetween(0.12, 0.2),
            0.6,
            0.6,
            0.62,
            0.1,
            shade,
            2,
            0.1,
            0.7,
            -1,
          );
          if (index >= 0) this.litParticles.fadeIn[index] = 0.25;
        }
      }
    }
  }

  muzzleFlash(position, direction, options = {}) {
    const scale = options.scale || 1;
    scratchDirection.copy(direction || UP);
    if (scratchDirection.lengthSq() < 1e-6) scratchDirection.set(0, 0, -1);
    scratchDirection.normalize();

    const color = toRgbArray(options.color, 1, 0.68, 0.32);
    const x = position.x;
    const y = position.y;
    const z = position.z;
    const red = color[0];
    const green = color[1];
    const blue = color[2];

    this._emitGlowParticle(
      x + scratchDirection.x * 0.1 * scale,
      y + scratchDirection.y * 0.1 * scale,
      z + scratchDirection.z * 0.1 * scale,
      0.045,
      0.75 * scale,
      1.15 * scale,
      34 * red,
      34 * green,
      34 * blue,
      ATLAS_SPARK_A,
    );
    this._emitGlowParticle(
      x + scratchDirection.x * 0.14 * scale,
      y + scratchDirection.y * 0.14 * scale,
      z + scratchDirection.z * 0.14 * scale,
      0.035,
      0.5 * scale,
      0.85 * scale,
      22 * red,
      22 * green,
      22 * blue,
      ATLAS_SPARK_A + 1,
    );
    this._emitGlowParticle(
      x + scratchDirection.x * 0.05 * scale,
      y + scratchDirection.y * 0.05 * scale,
      z + scratchDirection.z * 0.05 * scale,
      0.045,
      0.13 * scale,
      0.2 * scale,
      22,
      22 * (green + 0.25),
      22 * (blue + 0.3),
      ATLAS_SOFT_DOT,
    );
    this._emitGlowParticle(
      x,
      y,
      z,
      0.05,
      0.8 * scale,
      1.1 * scale,
      0.4 * red,
      0.4 * green,
      0.4 * blue,
      ATLAS_SOFT_DOT,
    );

    const coreIndex = this.additiveParticles.emit(
      x + scratchDirection.x * 0.4 * scale,
      y + scratchDirection.y * 0.4 * scale,
      z + scratchDirection.z * 0.4 * scale,
      -scratchDirection.x,
      -scratchDirection.y,
      -scratchDirection.z,
      0.04,
      0.11 * scale,
      0.14 * scale,
    );
    if (coreIndex >= 0) {
      this.additiveParticles.mode[coreIndex] = 1;
      this.additiveParticles.frame[coreIndex] = ATLAS_BEAM;
      this.additiveParticles.stretch[coreIndex] = 0.9 * scale;
      this.additiveParticles.colorR[coreIndex] = 18 * red;
      this.additiveParticles.colorG[coreIndex] = 18 * green;
      this.additiveParticles.colorB[coreIndex] = 18 * blue;
      this.additiveParticles.fadeOut[coreIndex] = 0.3;
    }

    for (let i = 0; i < 3; i++) {
      randomPointInSphere(scratchDirection, 0.25, randomVector);
      const speed = randomBetween(8, 22);
      this._emitStreakParticle(
        x,
        y,
        z,
        randomVector.x * speed,
        randomVector.y * speed,
        randomVector.z * speed,
        randomBetween(0.08, 0.22),
        0.012,
        30,
        18,
        7,
        0,
      );
    }

    this._emitSmokeParticle(
      x + scratchDirection.x * 0.2,
      y + scratchDirection.y * 0.2,
      z + scratchDirection.z * 0.2,
      scratchDirection.x * 1.5,
      scratchDirection.y * 1.5 + 0.2,
      scratchDirection.z * 1.5,
      randomBetween(0.5, 0.9),
      0.08 * scale,
      0.45 * scale,
      0.5,
      0.5,
      0.52,
      0.16,
      1,
      3,
      0.3,
      0.8,
      -1,
    );

    physicsProbe.copy(position).addScaledVector(scratchDirection, 0.25);
    this._flashLight(physicsProbe, 16756832, 16 * scale, 7 * scale, 0.05);
  }

  shell(position, velocity) {
    this.shellPool.add(position, velocity);
  }

  decal(position, normal, surface = "bullet_concrete", size) {
    scratchNormal.copy(normal || UP);
    this.decalPool.add(position, scratchNormal, surface, size);
  }

  explosion(point, scale = 1) {
    const power = Math.max(0.4, Math.min(scale, 4));
    const x = point.x;
    const y = point.y;
    const z = point.z;
    const scaleRoot = Math.sqrt(power);
    const floorY = this._floorHeight(point);
    const onGround = y - floorY < 1.4 * power;
    const shade = this._surfaceShade(point, UP);

    physicsProbe.set(x, y + 0.4, z);
    this._flashLight(physicsProbe, 16769712, 320 * power, 10 + 9 * power, 0.08);
    this._flashLight(physicsProbe, 16747056, 55 * power, 8 + 6 * power, 0.45);

    const centerY = y + 0.35 * power;
    this._emitGlowParticle(
      x,
      centerY,
      z,
      0.055,
      1.5 * power,
      2.3 * power,
      16,
      13.5,
      9.5,
      ATLAS_SOFT_DOT,
    );
    this._emitGlowParticle(
      x,
      centerY,
      z,
      0.05,
      2.6 * power,
      4.2 * power,
      7,
      5,
      2.4,
      ATLAS_SPARK_A + ((randomFloat() * 2) | 0),
    );
    this._emitGlowParticle(
      x,
      centerY,
      z,
      0.3,
      3.5 * power,
      5.5 * power,
      0.35,
      0.2,
      0.08,
      ATLAS_SOFT_DOT,
    );

    const emberCount = Math.round(13 + 5 * power);
    for (let i = 0; i < emberCount; i++) {
      randomPointInSphere(UP, 1.6, randomVector);
      if (onGround && randomVector.y < -0.1) randomVector.y = -randomVector.y * 0.5;
      const speed = randomBetween(2.2, 7.5) * scaleRoot;
      const colorScale = randomBetween(0.7, 1.15);
      const index = this.litParticles.emit(
        x + randomVector.x * 0.3 * power,
        centerY + randomVector.y * 0.3 * power,
        z + randomVector.z * 0.3 * power,
        randomVector.x * speed,
        randomVector.y * speed + 1.4,
        randomVector.z * speed,
        randomBetween(0.55, 1.05),
        0.85 * power,
        randomBetween(1.8, 2.7) * power,
      );
      if (index >= 0) {
        this.litParticles.frame[index] = i % 4 === 0 ? 7 : (randomFloat() * 6) | 0;
        this.litParticles.colorRamp[index] = 2;
        this.litParticles.colorR[index] = 5.8 * colorScale;
        this.litParticles.colorG[index] = 2.4 * colorScale;
        this.litParticles.colorB[index] = 0.5 * colorScale;
        this.litParticles.alpha[index] = 0.96;
        this.litParticles.shade[index] = 2 + shade;
        this.litParticles.drag[index] = 4;
        this.litParticles.gravity[index] = -2.6;
        this.litParticles.wind[index] = 0.6;
        this.litParticles.turbulence[index] = 1.5;
        this.litParticles.rotation[index] = randomFloat() * 6.283;
        this.litParticles.rotationSpeed[index] = (randomFloat() - 0.5) * 2.5;
        this.litParticles.sizeCurve[index] = 3;
        this.litParticles.fadeIn[index] = 0;
        this.litParticles.fadeOut[index] = 0.6;
      }
    }

    for (let i = 0; i < 5; i++) {
      randomPointInSphere(UP, 1.4, randomVector);
      const speed = randomBetween(2, 5) * scaleRoot;
      const index = this.additiveParticles.emit(
        x + randomVector.x * 0.3 * power,
        centerY + randomVector.y * 0.3 * power,
        z + randomVector.z * 0.3 * power,
        randomVector.x * speed,
        Math.abs(randomVector.y) * speed + 1.2,
        randomVector.z * speed,
        randomBetween(0.3, 0.55),
        0.6 * power,
        randomBetween(1.2, 1.8) * power,
      );
      if (index >= 0) {
        this.additiveParticles.frame[index] = ATLAS_SMOKE;
        this.additiveParticles.colorRamp[index] = 2;
        this.additiveParticles.colorR[index] = 2.4;
        this.additiveParticles.colorG[index] = 1.1;
        this.additiveParticles.colorB[index] = 0.3;
        this.additiveParticles.drag[index] = 4;
        this.additiveParticles.gravity[index] = -2.5;
        this.additiveParticles.rotation[index] = randomFloat() * 6.283;
        this.additiveParticles.sizeCurve[index] = 3;
        this.additiveParticles.fadeOut[index] = 0.4;
      }
    }

    const debrisSmokeCount = Math.round(11 + 5 * power);
    for (let i = 0; i < debrisSmokeCount; i++) {
      const big = i % 2 === 0;
      randomPointInSphere(UP, 1.4, randomVector);
      if (onGround && randomVector.y < 0) randomVector.y = -randomVector.y * 0.4;
      const speed = (big ? randomBetween(4.5, 9) : randomBetween(1.5, 5)) * scaleRoot;
      const intensity = randomBetween(0.04, 0.1);
      const radialFactor = big ? 0.75 : 0.3;
      const index = this._emitSmokeParticle(
        x + randomVector.x * radialFactor * power,
        centerY + randomVector.y * radialFactor * power,
        z + randomVector.z * radialFactor * power,
        randomVector.x * speed,
        randomVector.y * speed + 0.8,
        randomVector.z * speed,
        randomBetween(2.8, 4.8),
        (big ? 0.8 : 1.2) * power,
        randomBetween(2.6, 4.2) * power,
        intensity,
        intensity * 0.95,
        intensity * 0.9,
        big ? 0.7 : 0.8,
        shade,
        3.4,
        randomBetween(0.8, 1.7),
        1,
        i % 3 === 0 ? 7 : -1,
      );
      if (index >= 0) {
        this.litParticles.fadeIn[index] = big ? 0.025 : 0.16;
        this.litParticles.fadeOut[index] = 0.35;
        this.litParticles.turbulence[index] = 1.2;
      }
    }

    this._activateEmitter(
      x,
      y + 0.3 * power,
      z,
      "smolder",
      1.3 + 0.3 * power,
      power,
      shade,
    );

    const sparkCount = Math.min(90, Math.round(34 * power));
    for (let i = 0; i < sparkCount; i++) {
      randomPointInSphere(UP, 1.5, randomVector);
      if (onGround && randomVector.y < 0) randomVector.y = -randomVector.y;
      const speed = randomBetween(6, 26) * scaleRoot;
      const index = this._emitStreakParticle(
        x,
        y + 0.05,
        z,
        randomVector.x * speed,
        randomVector.y * speed,
        randomVector.z * speed,
        randomBetween(0.5, 1.5),
        randomBetween(0.014, 0.028),
        40,
        23,
        8,
        BOUND_BOUNCE,
      );
      if (index >= 0) {
        this.additiveParticles.drag[index] = 1.4;
        this.additiveParticles.stretch[index] = 0.035;
      }
    }

    for (let i = 0; i < 10 * power; i++) {
      randomPointInSphere(UP, 1.2, randomVector);
      const speed = randomBetween(1, 5);
      const index = this.additiveParticles.emit(
        x,
        y + 0.3,
        z,
        randomVector.x * speed,
        Math.abs(randomVector.y) * speed + 1,
        randomVector.z * speed,
        randomBetween(1.4, 3),
        0.035,
        0.02,
      );
      if (index >= 0) {
        this.additiveParticles.frame[index] = ATLAS_SOFT_DOT;
        this.additiveParticles.colorRamp[index] = 3;
        this.additiveParticles.colorR[index] = 9;
        this.additiveParticles.colorG[index] = 4;
        this.additiveParticles.colorB[index] = 1;
        this.additiveParticles.drag[index] = 1.2;
        this.additiveParticles.gravity[index] = 0.6;
        this.additiveParticles.turbulence[index] = 3;
        this.additiveParticles.wind[index] = 1;
        this.additiveParticles.fadeOut[index] = 0.5;
      }
    }

    if (onGround) {
      const groundLevel = floorY + 0.015;
      this._emitSoftParticle(
        x,
        groundLevel,
        z,
        0.32,
        0.6 * power,
        9 * power,
        1.6,
        1.2,
        0.75,
      );

      const ringCount = Math.round(12 + 3 * power);
      for (let i = 0; i < ringCount; i++) {
        const angle = ((i + randomFloat()) / ringCount) * 6.283;
        const speed = randomBetween(5, 10) * scaleRoot;
        const dustColor = randomBetween(0.42, 0.55);
        const index = this._emitSmokeParticle(
          x + Math.cos(angle) * 0.4 * power,
          groundLevel + 0.2,
          z + Math.sin(angle) * 0.4 * power,
          Math.cos(angle) * speed,
          randomBetween(0.2, 0.9),
          Math.sin(angle) * speed,
          randomBetween(1.2, 2.2),
          0.4 * power,
          randomBetween(1.2, 1.9) * power,
          dustColor,
          dustColor * 0.96,
          dustColor * 0.9,
          0.26,
          shade,
          3,
          0.15,
          0.7,
          -1,
        );
        if (index >= 0) this.litParticles.fadeIn[index] = 0.1;
      }

      effectPoint.set(x, floorY, z);
      this.decalPool.add(effectPoint, UP, "scorch", 2.3 * power, 1, 0.92);
    }

    effectPoint.set(x, Math.max(y, floorY + 0.1), z);
    this._emitDebrisBurst(
      effectPoint,
      UP,
      Math.round(13 + 6 * power),
      4,
      13 * scaleRoot,
      0.04,
      0.13,
      0.025,
      0.08,
      0.04,
      0.13,
      0.07,
      0.066,
      0.062,
      1.1,
      floorY,
    );

    this.explosionPayload.pos.copy(point);
    this.explosionPayload.size = scale;
    this.context.events.emit("explosion", this.explosionPayload);
  }

  _activateEmitter(x, y, z, kind, ttl, scale, shade) {
    let emitter = null;
    for (let i = 0; i < this.emitters.length; i++) {
      if (!this.emitters[i].active) {
        emitter = this.emitters[i];
        break;
      }
    }
    if (!emitter) return this.inertEmitter;

    emitter.active = true;
    emitter.kind = kind;
    emitter.position.set(x, y, z);
    emitter.accumulator = 0;
    emitter.secondaryAccumulator = 0;
    emitter.ttl = ttl;
    emitter.scale = scale;
    emitter.age = 0;
    emitter.dropTimer = -1;
    emitter.shade = shade === undefined ? this._surfaceShade(emitter.position, null) : shade;

    if (kind === "fire") {
      const lightPool = this._getLightPool();
      emitter.light = lightPool && lightPool.acquire ? lightPool.acquire() : null;
      if (emitter.light) {
        emitter.light.light.color.set(16747066);
        emitter.light.light.distance = 9;
        emitter.light.light.position.set(x, y + 0.5, z);
      }
    }
    return emitter;
  }

  addEmitter(position, kind = "steam", options = {}) {
    return this._activateEmitter(
      position.x,
      position.y,
      position.z,
      kind,
      options.ttl || Infinity,
      options.scale || 1,
      undefined,
    );
  }

  _updateEmitters(delta) {
    for (let i = 0; i < this.emitters.length; i++) {
      const emitter = this.emitters[i];
      if (!emitter.active) continue;

      emitter.age += delta;
      if (emitter.age > emitter.ttl) {
        emitter.stop();
        continue;
      }

      const x = emitter.position.x;
      const y = emitter.position.y;
      const z = emitter.position.z;
      const scale = emitter.scale;

      if (emitter.kind === "steam") {
        for (emitter.accumulator += delta * 13; emitter.accumulator > 1; ) {
          emitter.accumulator -= 1;
          const index = this._emitSmokeParticle(
            x + (randomFloat() - 0.5) * 0.08,
            y,
            z + (randomFloat() - 0.5) * 0.08,
            (randomFloat() - 0.5) * 0.4,
            randomBetween(1.4, 2.4),
            (randomFloat() - 0.5) * 0.4,
            randomBetween(1.8, 3),
            0.12 * scale,
            randomBetween(0.8, 1.3) * scale,
            0.8,
            0.82,
            0.85,
            0.2,
            emitter.shade,
            1.3,
            0.5,
            1,
            -1,
          );
          if (index >= 0) {
            this.litParticles.fadeIn[index] = 0.12;
            this.litParticles.turbulence[index] = 0.9;
          }
        }
      } else if (emitter.kind === "smolder") {
        for (emitter.accumulator += delta * 9 * (1 - emitter.age / emitter.ttl); emitter.accumulator > 1; ) {
          emitter.accumulator -= 1;
          const gray = randomBetween(0.05, 0.11);
          const index = this._emitSmokeParticle(
            x + (randomFloat() - 0.5) * 0.5 * scale,
            y,
            z + (randomFloat() - 0.5) * 0.5 * scale,
            (randomFloat() - 0.5) * 0.6,
            randomBetween(1.2, 2.4),
            (randomFloat() - 0.5) * 0.6,
            randomBetween(2.4, 3.8),
            0.5 * scale,
            randomBetween(1.6, 2.6) * scale,
            gray,
            gray,
            gray,
            0.6,
            emitter.shade,
            1,
            0.9,
            1,
            -1,
          );
          if (index >= 0) {
            this.litParticles.fadeIn[index] = 0.12;
            this.litParticles.turbulence[index] = 1;
          }
        }
      } else if (emitter.kind === "embers") {
        for (emitter.accumulator += delta * 8; emitter.accumulator > 1; ) {
          emitter.accumulator -= 1;
          const index = this.additiveParticles.emit(
            x + (randomFloat() - 0.5) * 0.4 * scale,
            y,
            z + (randomFloat() - 0.5) * 0.4 * scale,
            (randomFloat() - 0.5) * 0.6,
            randomBetween(0.6, 1.8),
            (randomFloat() - 0.5) * 0.6,
            randomBetween(1.5, 3.2),
            randomBetween(0.02, 0.04),
            0.012,
          );
          if (index >= 0) {
            this.additiveParticles.frame[index] = ATLAS_SOFT_DOT;
            this.additiveParticles.colorRamp[index] = 3;
            this.additiveParticles.colorR[index] = 10;
            this.additiveParticles.colorG[index] = 4.2;
            this.additiveParticles.colorB[index] = 1;
            this.additiveParticles.drag[index] = 0.8;
            this.additiveParticles.gravity[index] = -0.5;
            this.additiveParticles.turbulence[index] = 3.5;
            this.additiveParticles.wind[index] = 1;
            this.additiveParticles.fadeOut[index] = 0.5;
          }
        }
      } else if (emitter.kind === "fire") {
        for (emitter.accumulator += delta * 24; emitter.accumulator > 1; ) {
          emitter.accumulator -= 1;
          const index = this.additiveParticles.emit(
            x + (randomFloat() - 0.5) * 0.3 * scale,
            y + 0.1 * scale,
            z + (randomFloat() - 0.5) * 0.3 * scale,
            (randomFloat() - 0.5) * 0.5,
            randomBetween(1.2, 2.6) * scale,
            (randomFloat() - 0.5) * 0.5,
            randomBetween(0.35, 0.65),
            0.45 * scale,
            randomBetween(0.2, 0.35) * scale,
          );
          if (index >= 0) {
            this.additiveParticles.frame[index] = ATLAS_SMOKE;
            this.additiveParticles.colorRamp[index] = 2;
            this.additiveParticles.colorR[index] = 9;
            this.additiveParticles.colorG[index] = 5.5;
            this.additiveParticles.colorB[index] = 2.2;
            this.additiveParticles.drag[index] = 1;
            this.additiveParticles.rotation[index] = randomFloat() * 6.283;
            this.additiveParticles.rotationSpeed[index] = (randomFloat() - 0.5) * 4;
            this.additiveParticles.fadeIn[index] = 0.12;
            this.additiveParticles.fadeOut[index] = 0.4;
            this.additiveParticles.wind[index] = 1;
            this.additiveParticles.turbulence[index] = 2;
          }
        }

        for (emitter.secondaryAccumulator += delta * 4; emitter.secondaryAccumulator > 1; ) {
          emitter.secondaryAccumulator -= 1;
          const gray = randomBetween(0.05, 0.1);
          const smokeIndex = this._emitSmokeParticle(
            x,
            y + 0.8 * scale,
            z,
            (randomFloat() - 0.5) * 0.4,
            randomBetween(1.2, 2),
            (randomFloat() - 0.5) * 0.4,
            randomBetween(2.2, 3.4),
            0.3 * scale,
            randomBetween(1.1, 1.8) * scale,
            gray,
            gray,
            gray,
            0.5,
            emitter.shade,
            0.9,
            0.8,
            1,
            -1,
          );
          if (smokeIndex >= 0) {
            this.litParticles.fadeIn[smokeIndex] = 0.2;
            this.litParticles.turbulence[smokeIndex] = 1;
          }

          const emberIndex = this.additiveParticles.emit(
            x + (randomFloat() - 0.5) * 0.3,
            y + 0.3,
            z + (randomFloat() - 0.5) * 0.3,
            randomFloat() - 0.5,
            randomBetween(1.5, 3),
            randomFloat() - 0.5,
            randomBetween(1, 2.2),
            0.03,
            0.012,
          );
          if (emberIndex >= 0) {
            this.additiveParticles.frame[emberIndex] = ATLAS_SOFT_DOT;
            this.additiveParticles.colorRamp[emberIndex] = 3;
            this.additiveParticles.colorR[emberIndex] = 10;
            this.additiveParticles.colorG[emberIndex] = 4.2;
            this.additiveParticles.colorB[emberIndex] = 1;
            this.additiveParticles.drag[emberIndex] = 0.8;
            this.additiveParticles.gravity[emberIndex] = -0.6;
            this.additiveParticles.turbulence[emberIndex] = 4;
            this.additiveParticles.wind[emberIndex] = 1;
          }
        }

        if (emitter.light) {
          emitter.light.light.intensity =
            (14 + 6 * Math.sin(emitter.age * 23) + 4 * Math.sin(emitter.age * 37.7)) * scale;
        }
      } else if (emitter.kind === "drip") {
        emitter.accumulator += delta * 1.6;
        if (emitter.dropTimer >= 0 && ((emitter.dropTimer -= delta), emitter.dropTimer < 0)) {
          const dripShade = emitter.shade;
          this._emitSoftParticle(
            x,
            0.014,
            z,
            0.8,
            0.05,
            0.55,
            0.4 * dripShade + 0.14,
            0.36 * dripShade + 0.16,
            0.3 * dripShade + 0.18,
          );
          for (let drop = 0; drop < 3; drop++) {
            randomPointInSphere(UP, 0.7, randomVector);
            const index = this.additiveParticles.emit(
              x,
              0.03,
              z,
              randomVector.x * 1.2,
              Math.abs(randomVector.y) * 1.6,
              randomVector.z * 1.2,
              0.35,
              0.012,
              0.008,
            );
            if (index >= 0) {
              this.additiveParticles.mode[index] = 1;
              this.additiveParticles.frame[index] = ATLAS_FLASH;
              this.additiveParticles.stretch[index] = 0.012;
              this.additiveParticles.gravity[index] = 9.81;
              this.additiveParticles.colorR[index] = 1.6 * dripShade + 0.3;
              this.additiveParticles.colorG[index] = 1.3 * dripShade + 0.4;
              this.additiveParticles.colorB[index] = 0.9 * dripShade + 0.5;
              this.additiveParticles.bounds[index] = BOUND_KILL;
            }
          }
        }

        for (; emitter.accumulator > 1; ) {
          emitter.accumulator -= 1 + randomFloat() * 0.6;
          const fallTime = Math.sqrt((2 * Math.max(y, 0.05)) / 9.81);
          const index = this.additiveParticles.emit(
            x,
            y,
            z,
            0,
            -0.2,
            0,
            fallTime + 0.05,
            0.014,
            0.014,
          );
          if (index >= 0) {
            this.additiveParticles.mode[index] = 1;
            this.additiveParticles.frame[index] = ATLAS_FLASH;
            this.additiveParticles.stretch[index] = 0.02;
            this.additiveParticles.gravity[index] = 9.81;
            this.additiveParticles.colorR[index] = 1.4 * emitter.shade + 0.4;
            this.additiveParticles.colorG[index] = 1.2 * emitter.shade + 0.5;
            this.additiveParticles.colorB[index] = 0.9 * emitter.shade + 0.6;
            this.additiveParticles.bounds[index] = BOUND_KILL;
            this.additiveParticles.fadeOut[index] = 0.98;
          }
          emitter.dropTimer = fallTime;
        }
      }
    }
  }

  update(delta) {
    if (!(delta > 0)) delta = 0;
    this.effectTime += delta;
    this._updateEmitters(delta);

    const cameraPosition = this.context.camera
      ? this.context.camera.position
      : physicsProbe.set(0, 0, 0);

    this.litBatch.begin();
    this.litParticles.update(delta, this.litBatch, cameraPosition, this.wind, this.effectTime);
    this.litBatch.end();

    this.additiveBatch.begin();
    this.additiveParticles.update(
      delta,
      this.additiveBatch,
      cameraPosition,
      this.wind,
      this.effectTime,
    );
    this.tracerPool.update(delta, this.additiveBatch, ATLAS_BEAM, ATLAS_SOFT_DOT);
    this.additiveBatch.end();

    this.debrisPool.update(delta);
    this.shellPool.update(delta);
  }

  clear() {
    this.litParticles.clear();
    this.additiveParticles.clear();
    this.tracerPool.clear();
    this.debrisPool.clear();
    this.shellPool.clear();
    this.decalPool.clear();
    for (const emitter of this.emitters) {
      if (emitter.active) emitter.stop();
    }
    this.litBatch.begin();
    this.litBatch.end();
    this.additiveBatch.begin();
    this.additiveBatch.end();
  }

  stats() {
    return {
      lit: this.litParticles.count,
      add: this.additiveParticles.count,
      tracers: this.tracerPool.count,
      debris: this.debrisPool.live,
      drawCalls: 5,
    };
  }
}

/** fx 展示场景：自动射击、爆炸与发射器演示。 */
function createFxShowcase(context) {
  const fx = context.fx;
  const mode = context.params.fxshow || "all";
  const group = new THREE.Group();

  const addProp = (geometry, materialName, x, y, z) => {
    const mesh = new THREE.Mesh(geometry, context.mats.get(materialName));
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };

  addProp(chamferedBoxGeometry(2.6, 2.2, 0.3, 0.02), "concrete", -3.2, 1.1, 0);
  addProp(chamferedBoxGeometry(2.2, 2, 0.08, 0.01), "paint_blue", 0, 1, 0);
  addProp(chamferedBoxGeometry(1.2, 1.2, 1.2, 0.015), "wood_pallet", 3.2, 0.6, 0);
  context.scene.add(group);
  context.physics.addBox([-4.5, 0, -0.15], [-1.9, 2.2, 0.15], { surface: "concrete" });
  context.physics.addBox([-1.1, 0, -0.04], [1.1, 2, 0.04], { surface: "metal" });
  context.physics.addBox([2.6, 0, -0.6], [3.8, 1.2, 0.6], { surface: "wood" });

  const vector = (x, y, z) => new THREE.Vector3(x, y, z);
  const leftMuzzle = vector(-6.5, 1.5, 7);
  const rightMuzzle = vector(6.5, 1.4, 7);
  const tracerMuzzle = vector(5.2, 1.3, 3.2);
  const shellOrigin = vector(-4.6, 1.35, 4.2);
  const shotTarget = vector(0, 0, 0);
  const shotDirection = vector(0, 0, 0);
  const effectPosition = vector(0, 0, 0);
  const up = vector(0, 1, 0);

  const impactPayload = {
    point: vector(0, 0, 0),
    normal: vector(0, 1, 0),
    surface: "concrete",
    dir: vector(0, 0, 0),
    enemy: null,
    from: "player",
  };

  const random = Math.random;
  let elapsedShowcaseTime = 0;
  let shotTypeIndex = 0;
  let shotParity = 0;
  let explosionSizeIndex = 0;
  let impactTimer = 0;
  let tracerTimer = 0.2;
  let shellTimer = 0;
  let explosionTimer = 3.4;
  let frozen = false;

  const impactEnabled = mode === "all" || mode === "impact";
  const explosionEnabled = mode === "all" || mode === "explosion";
  const tracerEnabled = mode === "all" || mode === "tracer";
  const explosionInterval = mode === "explosion" ? 2.4 : 3.5;
  if (mode === "explosion") explosionTimer = 0.6;

  if (impactEnabled) {
    fx.addEmitter(vector(-6.2, 0.05, -1.5), "steam");
    fx.addEmitter(vector(5.6, 0, 1.6), "fire");
    fx.addEmitter(vector(0.4, 2.6, 1.6), "drip");
  }

  function fireShot(typeIndex) {
    const from = shotParity++ % 2 ? rightMuzzle : leftMuzzle;
    impactPayload.enemy = null;
    impactPayload.from = "player";

    if (typeIndex === 5) {
      impactPayload.point.set(-1.5 + random() * 0.3, 2.5 + random() * 0.3, 0.8);
      impactPayload.normal.copy(from).sub(impactPayload.point).normalize();
      impactPayload.surface = "enemy";
      impactPayload.enemy = {};
      impactPayload.dir.copy(impactPayload.point).sub(from).normalize();
      fx.tracer(from, impactPayload.point);
      context.events.emit("impact", impactPayload);
      return;
    }

    if (typeIndex === 0) {
      shotTarget.set(-3.2 + (random() - 0.5) * 2, 0.4 + random() * 1.5, 0);
    } else if (typeIndex === 1 || typeIndex === 7) {
      shotTarget.set((random() - 0.5) * 1.8, 0.3 + random() * 1.5, 0);
    } else if (typeIndex === 2) {
      shotTarget.set(3.2 + (random() - 0.5) * 0.9, 0.2 + random() * 0.9, 0.6);
    } else if (typeIndex === 3) {
      shotTarget.set(-1.6 + (random() - 0.5) * 1.2, 0, 2.2 + random());
    } else if (typeIndex === 4) {
      shotTarget.set(1.5 + (random() - 0.5) * 0.8, 0, 2.6 + random() * 0.8);
    } else {
      shotTarget.set(3.4 + (random() - 0.5), 0, 2.4 + random() * 0.6);
    }

    shotDirection.copy(shotTarget).sub(from).normalize();
    const hit = context.physics.raycast(from, shotDirection, 100);
    if (hit) {
      impactPayload.point.copy(hit.point);
      impactPayload.normal.copy(hit.normal);
      impactPayload.dir.copy(shotDirection);
      impactPayload.surface =
        typeIndex === 4 ? "water" : typeIndex === 6 ? "dirt" : hit.surface;
      fx.tracer(from, impactPayload.point);
      context.events.emit("impact", impactPayload);
    }
  }

  const holdMode = context.params.fxhold;
  const muzzlePosition = vector(0, 1.3, 3);
  const muzzleDirection = vector(1, 0, 0);

  function updateShowcase(delta) {
    elapsedShowcaseTime += delta;

    if (holdMode === "muzzle") {
      fx.muzzleFlash(muzzlePosition, muzzleDirection, { scale: 1 });
      muzzlePosition.x = 2.5;
      muzzleDirection.set(-0.5, 0, 0.86);
      fx.muzzleFlash(muzzlePosition, muzzleDirection, { scale: 1.6 });
      muzzlePosition.x = 0;
      muzzleDirection.set(1, 0, 0);
    }

    if (impactEnabled) {
      for (impactTimer -= delta; impactTimer <= 0; ) {
        impactTimer += mode === "impact" ? 0.09 : 0.13;
        fireShot(shotTypeIndex++ % 8);
      }
    }

    if (tracerEnabled) {
      tracerTimer -= delta;
      if (tracerTimer <= 0) {
        tracerTimer += mode === "tracer" ? 0.16 : 0.45;
        effectPosition.set(-5 + random() * 3, 1.2 + random() * 0.8, 6 + random() * 2);
        shotDirection.copy(effectPosition).sub(tracerMuzzle).normalize();
        fx.muzzleFlash(tracerMuzzle, shotDirection, { scale: 1 });
        fx.tracer(tracerMuzzle, effectPosition, { color: 16730658, speed: 120 });
        if (mode === "tracer") {
          effectPosition.set(6, 1 + random() * 1.5, -6 - random() * 6);
          shotTarget.set(-7, 1.6, 6.5);
          fx.tracer(shotTarget, effectPosition, { speed: 200 });
        }
      }

      shellTimer -= delta;
      if (shellTimer <= 0) {
        shellTimer += 0.22;
        effectPosition.set(
          1.6 + random() * 0.8,
          1.6 + random() * 0.8,
          0.4 + (random() - 0.5) * 0.8,
        );
        fx.shell(shellOrigin, effectPosition);
      }
    }

    if (explosionEnabled && ((explosionTimer -= delta), explosionTimer <= 0)) {
      explosionTimer += explosionInterval;
      const size =
        +(context.params.fxsize || 0) || 1 + (explosionSizeIndex++ % 3);
      effectPosition.set(
        mode === "explosion" ? 0 : 7,
        0.25,
        mode === "explosion" ? 3.5 : -3.5,
      );
      fx.explosion(effectPosition, size);
    }
  }

  const originalUpdate = fx.update;
  fx.update = (delta) => {
    if (!frozen) originalUpdate(delta);
  };

  const originalSetShot = window.__setShot;
  if (originalSetShot) {
    window.__setShot = (shot) => {
      if (shot && shot.fxage !== undefined) {
        fx.clear();
        effectPosition.set(0, 0.25, 3.5);
        fx.explosion(effectPosition, +(shot.fxsize || 1.2));
        const age = +shot.fxage;
        for (let time = 0; time < age - 1e-6; time += 1 / 60) originalUpdate(1 / 60);
        originalUpdate(0);
        frozen = true;
      }
      originalSetShot(shot);
    };
  }

  let initialized = false;
  return {
    cam: mode === "explosion" ? [0, 2, 12.5] : [0.3, 1.6, 7.2],
    target: mode === "explosion" ? [0, 2.2, 3.5] : [0.2, 1, 0],
    update(delta) {
      if (!initialized) {
        initialized = true;
        const warmupDuration = +(context.params.fxt || 0);
        for (let time = 0; time < warmupDuration; time += 1 / 30) {
          updateShowcase(1 / 30);
          fx.update(1 / 30);
        }
      }
      if (!frozen) updateShowcase(delta);
    },
  };
}





