// 断潮 · ground/ground.js
// 地面系统：程序化水洼遮罩、湿滑混凝土、海面、雨幕与平面反射。

import * as THREE from "../vendor/three.module.js";
import { SUN_LIGHT, SKY_COLORS, WORLD_BOUNDS } from "../core/config.js";
import {
  GROUND_COMMON_GLSL,
  GROUND_REFLECTION_GLSL,
  GROUND_SURFACE_GLSL,
} from "../shaders/ground.js";
import {
  RAIN_SPLASH_FRAGMENT_GLSL,
  RAIN_SPLASH_VERTEX_GLSL,
  RAIN_STREAK_FRAGMENT_GLSL,
  RAIN_STREAK_VERTEX_GLSL,
} from "../shaders/rain.js";

// ---------------------------------------------------------------------------
// 噪声工具
// ---------------------------------------------------------------------------

/** 整数哈希，返回 [0, 1) 的伪随机值。 */
function hashNoise(x, y, seed) {
  let value = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
}

/** 双线性插值的二维值噪声；wrapSize 大于 0 时按该周期平铺。 */
function valueNoise2D(x, y, seed, wrapSize) {
  const xFloor = Math.floor(x);
  const yFloor = Math.floor(y);
  const xFraction = x - xFloor;
  const yFraction = y - yFloor;
  const xSmooth = xFraction * xFraction * (3 - 2 * xFraction);
  const ySmooth = yFraction * yFraction * (3 - 2 * yFraction);
  let x0 = xFloor;
  let x1 = xFloor + 1;
  let y0 = yFloor;
  let y1 = yFloor + 1;
  if (wrapSize) {
    x0 = ((x0 % wrapSize) + wrapSize) % wrapSize;
    x1 = ((x1 % wrapSize) + wrapSize) % wrapSize;
    y0 = ((y0 % wrapSize) + wrapSize) % wrapSize;
    y1 = ((y1 % wrapSize) + wrapSize) % wrapSize;
  }
  const sample00 = hashNoise(x0, y0, seed);
  const sample10 = hashNoise(x1, y0, seed);
  const sample01 = hashNoise(x0, y1, seed);
  const sample11 = hashNoise(x1, y1, seed);
  return (
    sample00 +
    (sample10 - sample00) * xSmooth +
    (sample01 - sample00) * ySmooth +
    (sample00 - sample10 - sample01 + sample11) * xSmooth * ySmooth
  );
}

/** 多倍频值噪声（fBm）。 */
function fractalNoise(x, y, seed, octaves = 4, wrapSize = 0) {
  let sum = 0;
  let amplitude = 0.5;
  let totalAmplitude = 0;
  for (let octave = 0; octave < octaves; octave++) {
    sum += amplitude * valueNoise2D(x, y, seed + octave * 17, wrapSize);
    totalAmplitude += amplitude;
    x *= 2;
    y *= 2;
    wrapSize *= 2;
    amplitude *= 0.5;
  }
  return sum / totalAmplitude;
}

const clamp01 = (value) => (value < 0 ? 0 : value > 1 ? 1 : value);

const smoothRange = (edge0, edge1, value) => {
  const blend = clamp01((value - edge0) / (edge1 - edge0));
  return blend * blend * (3 - 2 * blend);
};

// ---------------------------------------------------------------------------
// 水洼遮罩
// ---------------------------------------------------------------------------

/** 遮罩里代表基准水位的灰度值。 */
const PUDDLE_WATER_LEVEL = 0.385;

/** 水洼遮罩覆盖的世界坐标范围。 */
const PUDDLE_FIELD = {
  x0: -44,
  z0: -40,
  size: 80,
};

/** 水洼椭圆的半径缩放。 */
const PUDDLE_RADIUS_SCALE = 1;

/** 水洼深度补偿。 */
const PUDDLE_DEPTH_OFFSET = 0.02;

/** 预置水洼：[x, z, 半径X, 半径Z, 深度]。 */
const PUDDLE_DEFINITIONS = [
  [-30.5, 6.6, 2.6, 1.7, 0.24],
  [-19.5, 5.2, 7.5, 1.5, 0.27],
  [-11.5, 7, 5, 1.2, 0.24],
  [-7.6, 5.6, 2.3, 1.7, 0.2],
  [5.6, 4.7, 3.3, 1.35, 0.26],
  [13, 6.6, 2.6, 1.2, 0.2],
  [-13, -1.3, 4.6, 1.5, 0.2],
  [1, -1.6, 3.4, 1.4, 0.18],
  [12.5, -1.4, 2.4, 1.3, 0.18],
  [-3.5, -8.2, 4.4, 1.6, 0.2],
  [-20, -8.6, 3.6, 1.6, 0.18],
  [14.6, -19.5, 2, 3.6, 0.2],
  [23.5, 6.9, 3.2, 2, 0.22],
  [23.2, -7.6, 3.4, 1.8, 0.2],
  [20.8, 1.5, 1.4, 3.6, 0.16],
  [23.5, 22.5, 3, 2, 0.2],
  [24, -25, 2.8, 2.6, 0.2],
  [-1, 16.5, 7, 1.7, 0.2],
  [11.5, 16.9, 3.6, 1.4, 0.18],
  [-17, 15.8, 3.2, 1.5, 0.18],
  [8.6, 12.3, 1.5, 3.4, 0.17],
  [-7.8, 19.5, 1.7, 3.6, 0.17],
  [-8, 25.8, 6, 1.3, 0.18],
  [9, 25.9, 4, 1.2, 0.18],
  [-32, -4, 2.6, 3.4, 0.18],
  [-31, 18, 3, 4, 0.18],
];

/** 采样水洼高度场：数值越低代表积水越深。 */
function sampleWaterField(x, z) {
  let level =
    0.5 +
    (fractalNoise(x / 8.5, z / 8.5, 11, 4) - 0.47) * 0.3 +
    (fractalNoise(x / 2.4, z / 2.4, 23, 3) - 0.5) * 0.14;
  for (let index = 0; index < PUDDLE_DEFINITIONS.length; index++) {
    const puddle = PUDDLE_DEFINITIONS[index];
    const offsetX = (x - puddle[0]) / (puddle[2] * PUDDLE_RADIUS_SCALE);
    const offsetZ = (z - puddle[1]) / (puddle[3] * PUDDLE_RADIUS_SCALE);
    const distanceSq = offsetX * offsetX + offsetZ * offsetZ;
    if (distanceSq < 9) {
      level -= (puddle[4] + PUDDLE_DEPTH_OFFSET) * Math.exp(-distanceSq * distanceSq);
    }
  }
  if (x > -37 && x < 29) {
    const curbNoise = 0.5 + 0.5 * valueNoise2D(x / 6, 3.1, 5);
    const gutterA = (z - 4.9) / 0.5;
    const gutterB = (z - 7.1) / 0.5;
    const gutterC = (z - 15.4) / 0.5;
    const gutterD = (z - 17.2) / 0.5;
    const roadMask =
      smoothRange(0.14, 0.34, fractalNoise(x / 9, 7.7, 19, 2)) *
      smoothRange(-27, -24, x) *
      (1 - smoothRange(14, 17, x));
    level -=
      0.22 *
        (0.55 + 0.45 * curbNoise) *
        roadMask *
        (Math.exp(-gutterA * gutterA) + Math.exp(-gutterB * gutterB)) +
      0.09 *
        curbNoise *
        (1 - smoothRange(0.3, 0.6, fractalNoise(x / 9, 7.7, 19, 2))) *
        (Math.exp(-gutterC * gutterC) + Math.exp(-gutterD * gutterD));
  }
  return level + 0.25 * smoothRange(28.6, 29.8, x);
}

/** 生成 RGBA 水洼遮罩：R 水位、G 泡沫/污渍、B 冲刷、A 湿度。 */
function buildPuddleMask(size) {
  const data = new Uint8Array(size * size * 4);
  const { x0, z0, size: fieldSize } = PUDDLE_FIELD;
  const cellSize = fieldSize / size;
  for (let row = 0; row < size; row++) {
    const z = z0 + (row + 0.5) * cellSize;
    for (let column = 0; column < size; column++) {
      const x = x0 + (column + 0.5) * cellSize;
      const index = (row * size + column) * 4;
      const level = sampleWaterField(x, z);
      data[index] = Math.round(clamp01(0.5 + (level - PUDDLE_WATER_LEVEL) * 2.5) * 255);
      data[index + 1] = Math.round(
        clamp01(
          0.5 +
            (fractalNoise(x / 5.5, z / 5.5, 41, 3) - 0.5) * 1.5 +
            (0.5 - level) * 0.9,
        ) * 255,
      );
      const scum =
        smoothRange(0.6, 0.78, fractalNoise(x / 1.4, z / 1.4, 77, 4)) *
        smoothRange(0.47, 0.62, fractalNoise(x / 9, z / 9, 91, 2));
      data[index + 2] = Math.round(clamp01(scum) * 255);
      data[index + 3] = Math.round(
        clamp01(
          fractalNoise(x / 22, z / 0.9, 57, 3) * 0.6 +
            fractalNoise(x / 13, z / 13, 63, 3) * 0.4,
        ) * 255,
      );
    }
  }
  return data;
}

/** 双线性采样水洼遮罩的指定通道。 */
function sampleMask(mask, size, x, z, channel) {
  let sampleU = ((x - PUDDLE_FIELD.x0) / PUDDLE_FIELD.size) * size - 0.5;
  let sampleV = ((z - PUDDLE_FIELD.z0) / PUDDLE_FIELD.size) * size - 0.5;
  sampleU = sampleU < 0 ? 0 : sampleU > size - 1.001 ? size - 1.001 : sampleU;
  sampleV = sampleV < 0 ? 0 : sampleV > size - 1.001 ? size - 1.001 : sampleV;
  const column = sampleU | 0;
  const row = sampleV | 0;
  const uFraction = sampleU - column;
  const vFraction = sampleV - row;
  const index = (row * size + column) * 4 + channel;
  const rowStride = size * 4;
  return (
    ((mask[index] * (1 - uFraction) + mask[index + 4] * uFraction) * (1 - vFraction) +
      (mask[index + rowStride] * (1 - uFraction) +
        mask[index + rowStride + 4] * uFraction) *
        vFraction) /
    255
  );
}

// ---------------------------------------------------------------------------
// 表面细节纹理
// ---------------------------------------------------------------------------

/** 生成混凝土细节图与法线图，返回值均为 RGBA 字节数组。 */
function buildSurfaceDetail(size) {
  const detail = new Uint8Array(size * size * 4);
  const normal = new Uint8Array(size * size * 4);
  const height = new Float32Array(size * size);
  const ridged = new Float32Array(size * size);
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      const texU = column / size;
      const texV = row / size;
      const index = row * size + column;
      const grain =
        fractalNoise(texU * 96, texV * 96, 3, 2, 96) * 0.6 +
        fractalNoise(texU * 40, texV * 40, 9, 2, 40) * 0.4;
      const coarse = fractalNoise(texU * 6, texV * 6, 21, 4, 6);
      const warpU = (fractalNoise(texU * 8, texV * 8, 31, 2, 8) - 0.5) * 0.25;
      const warpV = (fractalNoise(texU * 8, texV * 8, 37, 2, 8) - 0.5) * 0.25;
      const veins =
        1 -
        Math.abs(
          2 * fractalNoise((texU + warpU) * 5, (texV + warpV) * 5, 43, 3, 5) - 1,
        );
      const speckle = fractalNoise(texU * 28, texV * 28, 51, 3, 28);
      detail[index * 4] = Math.round(clamp01(grain) * 255);
      detail[index * 4 + 1] = Math.round(clamp01(coarse) * 255);
      detail[index * 4 + 2] = Math.round(clamp01(veins) * 255);
      detail[index * 4 + 3] = Math.round(clamp01(speckle) * 255);
      height[index] = grain;
      ridged[index] = fractalNoise(texU * 9, texV * 9, 71, 4, 9);
    }
  }
  const wrap = (value) => (value + size) % size;
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      const index = row * size + column;
      const slopeX = (height[row * size + wrap(column + 1)] - height[row * size + wrap(column - 1)]) * 2.2;
      const slopeZ = (height[wrap(row + 1) * size + column] - height[wrap(row - 1) * size + column]) * 2.2;
      const ridgeX = (ridged[row * size + wrap(column + 2)] - ridged[row * size + wrap(column - 2)]) * 9;
      const ridgeZ = (ridged[wrap(row + 2) * size + column] - ridged[wrap(row - 2) * size + column]) * 9;
      normal[index * 4] = Math.round(clamp01(0.5 - slopeX) * 255);
      normal[index * 4 + 1] = Math.round(clamp01(0.5 - slopeZ) * 255);
      normal[index * 4 + 2] = Math.round(clamp01(0.5 - ridgeX) * 255);
      normal[index * 4 + 3] = Math.round(clamp01(0.5 - ridgeZ) * 255);
    }
  }
  return {
    detail,
    normal,
  };
}

/** 把字节数组包装成 three.js DataTexture。 */
function createDataTexture(data, size, { repeat = true, aniso = 1 } = {}) {
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.wrapS = texture.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = aniso;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

// ---------------------------------------------------------------------------
// 地面标线贴图（轮胎印、车位、警示线、编号、水渍）
// ---------------------------------------------------------------------------

/** 标线贴图覆盖的世界坐标范围。 */
const MARK_FIELD = {
  x0: -40,
  z0: -30,
  width: 70,
  height: 60,
};

/** 在 Canvas 上绘制码头地面的标线、文字和轮胎痕迹。 */
function buildMarkTexture(size, anisotropy = 1) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d");
  context.fillStyle = "#000";
  context.fillRect(0, 0, size, size);
  const scaleX = size / MARK_FIELD.width;
  const scaleZ = size / MARK_FIELD.height;
  context.setTransform(scaleX, 0, 0, scaleZ, -MARK_FIELD.x0 * scaleX, -MARK_FIELD.z0 * scaleZ);
  context.globalCompositeOperation = "lighter";
  const red = "#ff0000";
  const green = "#00ff00";
  const fontStack = '"PingFang SC", "PingFang SC", Impact, "PingFang SC", sans-serif';
  let randomState = 90210;
  const random = () => {
    randomState |= 0;
    randomState = (randomState + 1831565813) | 0;
    let value = Math.imul(randomState ^ (randomState >>> 15), 1 | randomState);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  const drawLine = (x1, z1, x2, z2, width, color, dash) => {
    context.strokeStyle = color;
    context.lineWidth = width;
    context.lineCap = "butt";
    context.setLineDash(dash || []);
    context.beginPath();
    context.moveTo(x1, z1);
    context.lineTo(x2, z2);
    context.stroke();
    context.setLineDash([]);
  };
  const drawRect = (x1, z1, x2, z2, width, color) => {
    context.strokeStyle = color;
    context.lineWidth = width;
    context.setLineDash([]);
    context.strokeRect(x1, z1, x2 - x1, z2 - z1);
  };
  const fillRect = (x1, z1, x2, z2, color) => {
    context.fillStyle = color;
    context.fillRect(x1, z1, x2 - x1, z2 - z1);
  };
  const drawText = (text, x, z, textSize, rotation, color) => {
    context.save();
    context.translate(x, z);
    context.rotate(rotation);
    context.scale(textSize / 100, textSize / 100);
    context.font = `900 100px ${fontStack}`;
    context.textAlign = "left";
    context.textBaseline = "middle";
    context.fillStyle = color;
    let cursorX = -context.measureText(text).width / 2;
    context.fillText(text, cursorX, 0);
    context.globalCompositeOperation = "source-over";
    context.fillStyle = "#000";
    for (const character of text) {
      const characterWidth = context.measureText(character).width;
      if (!" I1".includes(character)) {
        context.fillRect(cursorX + characterWidth * 0.36, -60, 4.5, 120);
      }
      cursorX += characterWidth;
    }
    context.globalCompositeOperation = "lighter";
    context.restore();
  };
  const drawHatchedRect = (x1, z1, x2, z2, color, spacing = 1.1, lineWidth = 0.14) => {
    context.save();
    context.beginPath();
    context.rect(x1, z1, x2 - x1, z2 - z1);
    context.clip();
    const span = x2 - x1 + (z2 - z1);
    for (let offset = 0; offset < span; offset += spacing) {
      drawLine(x1 + offset, z1, x1 + offset - (z2 - z1), z2, lineWidth, color);
    }
    context.restore();
    drawRect(x1, z1, x2, z2, 0.15, color);
  };
  const drawArrow = (x, z, scale, color) => {
    context.save();
    context.translate(x, z);
    context.scale(scale, 1);
    context.fillStyle = color;
    context.beginPath();
    context.moveTo(-1.6, -0.14);
    context.lineTo(0.5, -0.14);
    context.lineTo(0.5, -0.5);
    context.lineTo(1.7, 0);
    context.lineTo(0.5, 0.5);
    context.lineTo(0.5, 0.14);
    context.lineTo(-1.6, 0.14);
    context.closePath();
    context.fill();
    context.restore();
  };

  // 码头边线与虚线
  drawLine(-25.6, 3.6, 16.2, 3.6, 0.15, red);
  drawLine(-25.6, 8.4, -5.6, 8.4, 0.15, red);
  drawLine(10.4, 8.4, 16.2, 8.4, 0.15, red);
  drawLine(-24, 6, -3, 6, 0.12, green, [3, 4.5]);
  drawLine(6, 6, 15.5, 6, 0.12, green, [3, 4.5]);
  drawLine(-23, 14, 16.2, 14, 0.15, red);
  drawLine(-23, 18.6, 16.2, 18.6, 0.15, red);
  drawLine(-23, 16.3, 15.5, 16.3, 0.1, green, [2, 6]);
  drawLine(-23, -3.6, 16.2, -3.6, 0.12, red);
  drawLine(-23, 0.56, 16.2, 0.56, 0.12, red);
  drawLine(-23, 24.2, 16.2, 24.2, 0.12, red);
  drawLine(-37.5, 2.6, -26.4, 2.6, 0.15, green);
  drawLine(-37.5, 9.2, -26.4, 9.2, 0.15, green);
  drawArrow(-14, 4.7, 1, green);
  drawArrow(13, 7.3, -1, green);
  drawArrow(-16, 15.2, 1, green);
  drawArrow(2, 17.5, -1, green);
  fillRect(-26.2, 3.6, -25.75, 8.4, green);
  for (let z = 2.75; z < 9; z += 1) {
    fillRect(-31.2, z, -28.2, z + 0.5, green);
  }
  drawText("减速慢行", -21.4, 6, 1.7, Math.PI / 2, green);
  drawText("10", -19, 6, 1.8, Math.PI / 2, green);
  context.strokeStyle = green;
  context.lineWidth = 0.14;
  context.beginPath();
  context.ellipse(-19, 6, 1.35, 1.8, 0, 0, Math.PI * 2);
  context.stroke();
  drawLine(-30.4, 2.6, -30.4, -10.2, 0.12, green);
  drawLine(-29, 2.6, -29, -8.8, 0.12, green);
  drawLine(-30.4, -10.2, -7, -10.2, 0.12, green);
  drawLine(-29, -8.8, -7, -8.8, 0.12, green);
  for (let x = -28; x < -7.5; x += 2.2) {
    drawLine(x, -10.2, x + 0.9, -8.8, 0.1, green);
  }
  for (let z = -7.5; z < 2; z += 2.2) {
    drawLine(-30.4, z, -29, z + 0.9, 0.1, green);
  }

  const parkingBays = [
    [-22.5, -10.3],
    [-5.3, 6.9],
    [10.5, 16.6],
  ];
  const drawParkingRow = (start, end, labelPrefix, labelZ, rotation, skipMiddleBay) => {
    parkingBays.forEach((bay, bayIndex) => {
      if (skipMiddleBay && bayIndex === 1) return;
      const baySegments = bayIndex === 2 ? 1 : 2;
      const rowSegments = end - start > 4 ? 2 : 1;
      for (let baySegment = 0; baySegment < baySegments; baySegment++) {
        for (let rowSegment = 0; rowSegment < rowSegments; rowSegment++) {
          const bayStart = bay[0] + ((bay[1] - bay[0]) * baySegment) / baySegments;
          const bayEnd = bay[0] + ((bay[1] - bay[0]) * (baySegment + 1)) / baySegments;
          const rowStart = start + ((end - start) * rowSegment) / rowSegments;
          const rowEnd = start + ((end - start) * (rowSegment + 1)) / rowSegments;
          drawRect(bayStart - 0.12, rowStart - 0.12, bayEnd + 0.12, rowEnd + 0.12, 0.1, green);
        }
      }
      drawText(
        labelPrefix + (bayIndex + 1),
        (bay[0] + bay[1]) / 2,
        labelZ,
        0.85,
        rotation,
        red,
      );
    });
  };
  drawParkingRow(-6.34, -3.9, "D0", -2.9, Math.PI, false);
  drawParkingRow(0.86, 3.3, "C0", -0.15, 0, false);
  drawParkingRow(8.7, 13.64, "B0", 14.75, Math.PI, true);
  drawParkingRow(18.9, 23.84, "A0", 17.85, 0, false);

  for (const x of [-10.3, -5.3, 6.9, 10.5]) {
    drawLine(
      x + (x === -10.3 || x === 6.9 ? 0.35 : -0.35),
      -6.3,
      x + (x === -10.3 || x === 6.9 ? 0.35 : -0.35),
      23.8,
      0.1,
      red,
      [1.5, 1.5],
    );
  }

  // 警示区域与文字
  drawHatchedRect(-6.6, -10.9, -0.4, -8.9, red, 0.9, 0.12);
  drawHatchedRect(12.2, -22.6, 16.2, -16.4, red);
  drawHatchedRect(-0.9, 5.4, 3.9, 9.9, red, 0.95, 0.13);
  drawText("请勿靠近", 1.5, 10.6, 0.62, 0, red);
  drawHatchedRect(19.8, -4.2, 27.2, 4.2, red, 1.2, 0.16);
  drawText("请勿靠近", 17.4, -19.5, 0.8, Math.PI / 2, red);
  drawLine(16.9, -29.5, 16.9, 27.5, 0.15, red);
  drawLine(17.7, -29.5, 17.7, 27.5, 0.1, red, [1, 1]);
  drawLine(19.3, -29.5, 19.3, 27.5, 0.1, red, [1, 1]);
  drawLine(27.7, -29.5, 27.7, 27.5, 0.1, red, [1, 1]);
  drawText("四号泊位", 23.5, 21.6, 1.9, 0, green);
  drawText("四号泊位", 23.5, -7.7, 1.7, Math.PI, green);
  for (let z = -27; z < 27; z += 9) {
    drawText(String(400 + Math.round((z + 27) / 9) * 5), 26.9, z + 2, 0.5, Math.PI / 2, green);
  }

  context.lineCap = "round";
  const drawBurnout = (x1, z1, x2, z2, bend, alpha) => {
    for (const lateral of [-0.95, 0.95]) {
      for (const tread of [-0.16, 0.16]) {
        context.strokeStyle = `rgba(0,0,255,${alpha})`;
        context.lineWidth = 0.26;
        context.beginPath();
        context.moveTo(x1, z1 + lateral + tread);
        context.quadraticCurveTo(
          (x1 + x2) / 2,
          (z1 + z2) / 2 + bend + lateral + tread,
          x2,
          z2 + lateral + tread,
        );
        context.stroke();
      }
    }
  };
  for (let index = 0; index < 46; index++) {
    const startZ = random() < 0.68 ? 6 : 16.3;
    const startX = startZ + (random() - 0.5) * 2.6;
    const endX = -36 + random() * 40;
    const length = 8 + random() * 26;
    drawBurnout(
      endX,
      startX,
      Math.min(endX + length, 28),
      startX + (random() - 0.5) * 1.6,
      (random() - 0.5) * 1.4,
      0.1 + random() * 0.22,
    );
  }
  for (let index = 0; index < 12; index++) {
    const startZ = random() < 0.5 ? 6 : 16.3;
    const direction = random() < 0.5 ? -1 : 1;
    const alpha = 0.12 + random() * 0.2;
    context.strokeStyle = `rgba(0,0,255,${alpha})`;
    context.lineWidth = 0.3;
    context.beginPath();
    context.moveTo(10 + random() * 4, startZ + (random() - 0.5) * 2);
    context.quadraticCurveTo(
      21 + random() * 3,
      startZ,
      22 + random() * 4,
      startZ + direction * (8 + random() * 10),
    );
    context.stroke();
  }
  for (let index = 0; index < 60; index++) {
    const startX = -34 + random() * 62;
    const startZ = -8 + random() * 34;
    const length = 0.6 + random() * 2.5;
    const angle = (random() - 0.5) * 0.5;
    context.strokeStyle = `rgba(0,0,255,${0.15 + random() * 0.3})`;
    context.lineWidth = 0.12 + random() * 0.2;
    context.beginPath();
    context.moveTo(startX, startZ);
    context.lineTo(startX + Math.cos(angle) * length, startZ + Math.sin(angle) * length);
    context.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

// ---------------------------------------------------------------------------
// 湿滑码头表面（apron）
// ---------------------------------------------------------------------------

/** 构建码头混凝土地面：水洼、标线、反射都通过自定义着色器注入。 */
function createApron(ctx, textures) {
  const uniforms = {
    uTime: {
      value: 0,
    },
    uRain: {
      value: 0.6,
    },
    uWetG: (ctx.mats && ctx.mats.uniforms && ctx.mats.uniforms.wet) || {
      value: 1,
    },
    uReflOn: {
      value: 0,
    },
    uReflLod: {
      value: 0,
    },
    uMarkRes: {
      value: textures.marks.image.width,
    },
    uMaskRes: {
      value: textures.mask.image.width,
    },
    uMask: {
      value: textures.mask,
    },
    uMarks: {
      value: textures.marks,
    },
    uDetail: {
      value: textures.detail,
    },
    uDetailN: {
      value: textures.detailN,
    },
    uRefl: {
      value: textures.black,
    },
    uMaskRect: {
      value: new THREE.Vector3(PUDDLE_FIELD.x0, PUDDLE_FIELD.z0, 1 / PUDDLE_FIELD.size),
    },
    uMarkRect: {
      value: new THREE.Vector4(MARK_FIELD.x0, MARK_FIELD.z0, 1 / MARK_FIELD.width, 1 / MARK_FIELD.height),
    },
    uReflMatrix: {
      value: new THREE.Matrix4(),
    },
    uReflScale: {
      value: new THREE.Vector2(0.5, 0.5),
    },
  };
  const material = new THREE.MeshStandardMaterial({
    color: 16777215,
    roughness: 1,
    metalness: 0,
  });
  material.name = "apron_wet";
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      `varying vec3 vGWorld;
` +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
  vGWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
` + GROUND_COMMON_GLSL,
      )
      .replace("#include <map_fragment>", GROUND_SURFACE_GLSL)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = gRough;")
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
  normal = normalize(mat3(viewMatrix) * normalize(vec3(-gNxz.x, 1.0, -gNxz.y)));`,
      )
      .replace(
        "#include <lights_physical_fragment>",
        `#include <lights_physical_fragment>
  material.specularColor = mix(material.specularColor, vec3(0.075), max(gPuddle, gSoak * 0.5));`,
      )
      .replace(
        "#include <lights_fragment_maps>",
        `#include <lights_fragment_maps>
` + GROUND_REFLECTION_GLSL,
      )
      .replace(
        "#include <lights_fragment_end>",
        `#include <lights_fragment_end>
  reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(40.0));`,
      );
  };
  material.customProgramCacheKey = () => "saltline-apron-3";
  const geometry = new THREE.PlaneGeometry(190, 320, 1, 1)
    .rotateX(-Math.PI / 2)
    .translate(-65, 0, 0);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.name = "apron";
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return {
    mesh,
    material,
    uniforms,
  };
}

// ---------------------------------------------------------------------------
// 平面反射
// ---------------------------------------------------------------------------

/** 以水平面镜像相机，把场景渲染到离屏目标，供地面着色器采样。 */
class PlanarReflection {
  constructor(ctx, apronUniforms, hiddenObjects) {
    this.ctx = ctx;
    this.uniforms = apronUniforms;
    this.hiddenObjects = hiddenObjects;

    const camera = new THREE.PerspectiveCamera();
    camera.layers.set(0);
    camera.matrixAutoUpdate = true;
    this.camera = camera;

    const target = new THREE.WebGLRenderTarget(16, 16, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      colorSpace: THREE.LinearSRGBColorSpace,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: true,
      depthBuffer: true,
      stencilBuffer: false,
      samples: 0,
    });
    target.texture.name = "planarReflection";
    this.target = target;

    this.cameraWorldPosition = new THREE.Vector3();
    this.reflectedTarget = new THREE.Vector3();
    this.cameraRotation = new THREE.Matrix4();
    this.drawingBufferSize = new THREE.Vector2();
    this.reflectionPlane = new THREE.Plane();
    this.reflectionPlaneVector = new THREE.Vector4();
    this.projectionClipVector = new THREE.Vector4();
    this.clipToUvMatrix = new THREE.Matrix4().set(
      0.5, 0, 0, 0.5,
      0, 0.5, 0, 0.5,
      0, 0, 0.5, 0.5,
      0, 0, 0, 1,
    );
    this.visibilityCache = [];

    this.enabled = true;
    this.active = false;
    this.pass = this.render.bind(this);
  }

  render(renderer, scene, camera) {
    const planarScale = this.ctx.quality.planar || 0;
    if (!this.enabled || planarScale <= 0) {
      this.uniforms.uReflOn.value = 0;
      this.active = false;
      return;
    }
    this.cameraWorldPosition.setFromMatrixPosition(camera.matrixWorld);
    if (this.cameraWorldPosition.y < 0.03) {
      this.uniforms.uReflOn.value = 0;
      this.active = false;
      return;
    }
    const resolution = this.ctx.render && this.ctx.render.resolution;
    if (resolution && resolution.x > 8) {
      this.drawingBufferSize.copy(resolution);
    } else {
      renderer.getDrawingBufferSize(this.drawingBufferSize);
    }
    const targetWidth = Math.max(
      64,
      Math.round((this.drawingBufferSize.x * planarScale) / 16) * 16,
    );
    const targetHeight = Math.max(
      32,
      Math.round((this.drawingBufferSize.y * planarScale) / 8) * 8,
    );
    if (this.target.width !== targetWidth || this.target.height !== targetHeight) {
      this.target.setSize(targetWidth, targetHeight);
    }
    this.cameraRotation.extractRotation(camera.matrixWorld);
    this.reflectedTarget
      .set(0, 0, -1)
      .applyMatrix4(this.cameraRotation)
      .add(this.cameraWorldPosition);
    this.camera.position.set(
      this.cameraWorldPosition.x,
      -this.cameraWorldPosition.y,
      this.cameraWorldPosition.z,
    );
    this.camera.up.set(0, 1, 0).applyMatrix4(this.cameraRotation);
    this.camera.up.y = -this.camera.up.y;
    this.reflectedTarget.y = -this.reflectedTarget.y;
    this.camera.lookAt(this.reflectedTarget);
    this.camera.near = camera.near;
    this.camera.far = camera.far;
    this.camera.updateMatrixWorld(true);
    this.camera.matrixWorldInverse.copy(this.camera.matrixWorld).invert();
    this.camera.projectionMatrix.copy(camera.projectionMatrix);
    this.uniforms.uReflMatrix.value
      .copy(this.clipToUvMatrix)
      .multiply(this.camera.projectionMatrix)
      .multiply(this.camera.matrixWorldInverse);
    this.reflectionPlane.normal.set(0, 1, 0);
    this.reflectionPlane.constant = 0.01;
    this.reflectionPlane.applyMatrix4(this.camera.matrixWorldInverse);
    this.reflectionPlaneVector.set(
      this.reflectionPlane.normal.x,
      this.reflectionPlane.normal.y,
      this.reflectionPlane.normal.z,
      this.reflectionPlane.constant,
    );
    const projectionElements = this.camera.projectionMatrix.elements;
    this.projectionClipVector.x =
      (Math.sign(this.reflectionPlaneVector.x) + projectionElements[8]) /
      projectionElements[0];
    this.projectionClipVector.y =
      (Math.sign(this.reflectionPlaneVector.y) + projectionElements[9]) /
      projectionElements[5];
    this.projectionClipVector.z = -1;
    this.projectionClipVector.w = (1 + projectionElements[10]) / projectionElements[14];
    this.reflectionPlaneVector.multiplyScalar(
      2 / this.reflectionPlaneVector.dot(this.projectionClipVector),
    );
    projectionElements[2] = this.reflectionPlaneVector.x;
    projectionElements[6] = this.reflectionPlaneVector.y;
    projectionElements[10] = this.reflectionPlaneVector.z + 1;
    projectionElements[14] = this.reflectionPlaneVector.w;
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();

    const cameraProjection = camera.projectionMatrix.elements;
    this.uniforms.uReflScale.value.set(cameraProjection[0] * 0.5, cameraProjection[5] * 0.5);
    this.uniforms.uReflLod.value = Math.log2(Math.max(targetHeight, 1) / 270);
    for (let index = 0; index < this.hiddenObjects.length; index++) {
      this.visibilityCache[index] = this.hiddenObjects[index].visible;
      this.hiddenObjects[index].visible = false;
    }
    try {
      this.ctx.render.renderWorld(this.camera, this.target);
    } finally {
      for (let index = 0; index < this.hiddenObjects.length; index++) {
        this.hiddenObjects[index].visible = this.visibilityCache[index];
      }
    }
    this.uniforms.uRefl.value = this.target.texture;
    this.uniforms.uReflOn.value = 1;
    this.active = true;
  }
}

// ---------------------------------------------------------------------------
// 海面
// ---------------------------------------------------------------------------

/** 大幅度涌浪：[方向X, 方向Z, 波长, 振幅]。 */
const SWELL_WAVES = [
  [-0.92, 0.39, 9.5, 0.06],
  [-0.75, -0.66, 5.7, 0.04],
  [-0.99, 0.12, 3.3, 0.026],
  [-0.5, 0.87, 2, 0.016],
];

/** 近距离细碎波纹：[方向X, 方向Z, 波长, 振幅]。 */
const RIPPLE_WAVES = [
  [-0.8, 0.6, 1.31, 0.02],
  [-0.95, -0.31, 0.83, 0.014],
  [-0.35, -0.94, 0.57, 0.01],
  [-0.6, 0.8, 0.39, 0.007],
  [-1, 0.05, 0.27, 0.005],
  [0.3, 0.95, 0.47, 0.006],
  [-0.86, -0.51, 0.21, 0.0035],
];

for (const wave of SWELL_WAVES.concat(RIPPLE_WAVES)) {
  const magnitude = Math.hypot(wave[0], wave[1]);
  wave[0] /= magnitude;
  wave[1] /= magnitude;
  wave[4] = (2 * Math.PI) / wave[2];
  wave[5] = Math.sqrt(9.81 * wave[4]);
}

/** 着色器常量需要固定小数位，避免不同平台上的精度差异。 */
const formatGlslFloat = (value) =>
  Number.isInteger(value) ? value.toFixed(1) : value.toFixed(5);

/** 采样海面高度，供玩家/物理查询。 */
function sampleSeaHeight(x, z, time) {
  const attenuation = 1 - THREE.MathUtils.smoothstep(Math.hypot(x - 30, z), 50, 220);
  let offset = 0;
  for (const wave of SWELL_WAVES) {
    offset +=
      wave[3] * Math.sin(wave[4] * (wave[0] * x + wave[1] * z) - wave[5] * time);
  }
  return WORLD_BOUNDS.seaY + offset * attenuation;
}

const SEA_VERTEX_WAVE_GLSL = SWELL_WAVES.map(
  (wave) =>
    `  { float ph = ${formatGlslFloat(wave[4])} * dot(vec2(${formatGlslFloat(wave[0])}, ${formatGlslFloat(wave[1])}), swp.xz) - ${formatGlslFloat(wave[5])} * uTime; sdisp.y += ${formatGlslFloat(wave[3])} * sin(ph); sdisp.xz += vec2(${formatGlslFloat(wave[0])}, ${formatGlslFloat(wave[1])}) * (${formatGlslFloat(wave[3] * 0.6)} * cos(ph)); }`,
).join(`
`);

const SEA_SWELL_SLOPE_GLSL = SWELL_WAVES.map(
  (wave) =>
    `  slopeA += vec2(${formatGlslFloat(wave[0])}, ${formatGlslFloat(wave[1])}) * (${formatGlslFloat(wave[3] * wave[4])} * cos(${formatGlslFloat(wave[4])} * dot(vec2(${formatGlslFloat(wave[0])}, ${formatGlslFloat(wave[1])}), sxz) - ${formatGlslFloat(wave[5])} * uTime));`,
).join(`
`);

const SEA_RIPPLE_SLOPE_GLSL = RIPPLE_WAVES.map(
  (wave) =>
    `  slopeB += vec2(${formatGlslFloat(wave[0])}, ${formatGlslFloat(wave[1])}) * (${formatGlslFloat(wave[3] * wave[4])} * cos(${formatGlslFloat(wave[4])} * dot(vec2(${formatGlslFloat(wave[0])}, ${formatGlslFloat(wave[1])}), sxz) - ${formatGlslFloat(wave[5])} * uTime));`,
).join(`
`);

const SEA_SHADER_COMMON_GLSL = `
uniform float uTime; uniform sampler2D uDetail, uDetailN; uniform vec3 uHazeA, uHazeB, uSunDirW;
varying vec3 vGWorld; varying float vSAmp;
float gRough; vec2 gNxz; float gOcc; float gSDist; float gSpark;
`;

const SEA_SURFACE_GLSL = `
{
  vec2 sxz = vGWorld.xz;
  float sd = length(cameraPosition - vGWorld); gSDist = sd;
  vec2 slopeA = vec2(0.0), slopeB = vec2(0.0);
${SEA_SWELL_SLOPE_GLSL}
${SEA_RIPPLE_SLOPE_GLSL}
  float nearB = 1.0 - smoothstep(25.0, 110.0, sd);
  vec2 t1 = texture2D(uDetailN, sxz * 0.113 + uTime * vec2(-0.021, 0.009)).ba - 0.5;
  vec2 t2 = texture2D(uDetailN, sxz * 0.031 + uTime * vec2(-0.007, -0.004)).ba - 0.5;
  vec2 t3 = texture2D(uDetailN, sxz.yx * 0.39 + uTime * vec2(0.031, -0.027)).ba - 0.5;
  gNxz = slopeA * vSAmp + slopeB * nearB + t1 * 0.2 + t2 * 0.24 + t3 * 0.1 * nearB;
  // foam / scum along the quay wall (x = 30) and around the moored hull x[33,49] z[-60,-9]
  float dq = sxz.x - 30.0;
  vec2 hq = abs(sxz - vec2(41.0, -34.5)) - vec2(4.0, 21.5);
  float dh = length(max(hq, 0.0)) + min(max(hq.x, hq.y), 0.0) - 4.0;
  float de = min(dq, dh);
  vec4 fn = texture2D(uDetail, sxz * 0.41 + uTime * vec2(-0.012, 0.007));
  vec4 fn2 = texture2D(uDetail, sxz * 0.093 + uTime * vec2(0.004, 0.003));
  float band = 1.0 - smoothstep(0.0, 0.2 + fn2.g * fn2.g * 2.2, de);
  float foam = clamp(band * smoothstep(0.5, 0.68, fn.a * 0.55 + fn.r * 0.25 + fn2.g * 0.3 + band * 0.2), 0.0, 1.0) * step(-0.3, de);
  float scum = (1.0 - smoothstep(0.0, 5.0, de)) * smoothstep(0.4, 0.7, fn2.g);
  vec3 alb = vec3(0.0045, 0.013, 0.017);
  alb = mix(alb, vec3(0.03, 0.04, 0.034), scum * 0.6);
  alb = mix(alb, vec3(0.3, 0.32, 0.3), foam * 0.7);
  diffuseColor.rgb *= alb;
  // wind structure: broad cat's-paw patches (ruffled, darker, duller) between calmer slicks, plus long swell shading
  vec4 fn3 = texture2D(uDetail, sxz * 0.0123 + uTime * vec2(0.0016, 0.0011));
  float gust = smoothstep(0.38, 0.62, fn2.g * 0.45 + fn3.g * 0.75 - 0.1);
  float swell = sin(dot(sxz, vec2(-0.118, 0.05)) - uTime * 0.55 + fn3.a * 5.0) * 0.5 + 0.5;
  gNxz = gNxz * mix(0.4, 1.35, gust) + vec2(-0.92, 0.39) * (swell - 0.5) * 0.07;
  gSpark = mix(0.55, 1.0, swell) * mix(1.0, 0.6, gust);
  diffuseColor.rgb *= mix(1.0, 0.6, gust);
  gRough = mix(mix(0.1, 0.32, smoothstep(12.0, 380.0, sd)) * mix(0.62, 1.5, gust), 0.65, max(foam, scum * 0.3));
  gNxz *= 1.0 - foam * 0.6;
  gOcc = mix(0.3, 1.0, smoothstep(0.0, 8.0, de)) * mix(0.8, 1.05, swell);
}
`;

const SEA_HAZE_GLSL = `
{
  vec3 sdir = normalize(vGWorld - cameraPosition);
  float toSun = pow(max(dot(normalize(sdir.xz + vec2(1e-5)), normalize(uSunDirW.xz)), 0.0), 3.0);
  vec3 hz = mix(uHazeA, uHazeB, toSun);
  outgoingLight = mix(outgoingLight, hz, smoothstep(220.0, 860.0, gSDist) * 0.8);
}
`;

/** 生成从 start 到 end 的递增坐标序列，步长按 growth 放大，最大 maxStep。 */
function buildGradedSteps(start, end, step, growth, maxStep) {
  const steps = [start];
  let current = start;
  let increment = step;
  while (current < end - 0.001) {
    current = Math.min(end, current + increment);
    steps.push(current);
    increment = Math.min(maxStep, increment * growth);
  }
  return steps;
}

/** 构建海面网格、码头裙板与波浪 uniforms。 */
function createSea(ctx, textures) {
  const seaLevel = WORLD_BOUNDS.seaY;
  const columnPositions = buildGradedSteps(27.5, 880, 0.75, 1.075, 120);
  const outerPositions = buildGradedSteps(48, 880, 0.9, 1.085, 120);
  const rowPositions = outerPositions
    .map((value) => -value)
    .reverse()
    .concat(buildGradedSteps(-48 + 0.9, 48 - 0.9, 0.9, 1, 0.9), outerPositions.slice(0));
  const columnCount = columnPositions.length;
  const rowCount = rowPositions.length;
  const quadExtraVertices = 12;
  const positions = new Float32Array((columnCount * rowCount + quadExtraVertices) * 3);
  const indices = [];
  let positionOffset = 0;
  for (let row = 0; row < rowCount; row++) {
    for (let column = 0; column < columnCount; column++) {
      positions[positionOffset++] = columnPositions[column];
      positions[positionOffset++] = seaLevel;
      positions[positionOffset++] = rowPositions[row];
    }
  }
  for (let row = 0; row < rowCount - 1; row++) {
    for (let column = 0; column < columnCount - 1; column++) {
      const topLeft = row * columnCount + column;
      const topRight = topLeft + 1;
      const bottomLeft = topLeft + columnCount;
      const bottomRight = bottomLeft + 1;
      indices.push(topLeft, bottomLeft, topRight, topRight, bottomLeft, bottomRight);
    }
  }
  const addQuad = (minX, minZ, maxX, maxZ) => {
    const baseVertex = positionOffset / 3;
    for (const [x, z] of [
      [minX, minZ],
      [maxX, minZ],
      [minX, maxZ],
      [maxX, maxZ],
    ]) {
      positions[positionOffset++] = x;
      positions[positionOffset++] = seaLevel;
      positions[positionOffset++] = z;
    }
    indices.push(baseVertex, baseVertex + 2, baseVertex + 1, baseVertex + 1, baseVertex + 2, baseVertex + 3);
  };
  addQuad(-880, -880, 27.5, -158);
  addQuad(-880, 158, 27.5, 880);
  addQuad(-880, -158, -158, 158);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const normals = new Float32Array(positions.length);
  for (let index = 1; index < normals.length; index += 3) {
    normals[index] = 1;
  }
  geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geometry.setIndex(indices);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, seaLevel, 0), 1300);

  const hazeAway = SKY_COLORS.horizonAway.clone().multiplyScalar(0.85);
  const hazeNear = SKY_COLORS.horizon.clone().multiplyScalar(0.8);
  const uniforms = {
    uTime: {
      value: 0,
    },
    uDetail: {
      value: textures.detail,
    },
    uDetailN: {
      value: textures.detailN,
    },
    uHazeA: {
      value: hazeAway,
    },
    uHazeB: {
      value: hazeNear,
    },
    uSunDirW: {
      value: SUN_LIGHT.dir.clone(),
    },
  };
  const material = new THREE.MeshStandardMaterial({
    color: 16777215,
    roughness: 0.1,
    metalness: 0,
  });
  material.name = "sea";
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      `uniform float uTime; varying vec3 vGWorld; varying float vSAmp;
` +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
  vec3 swp = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vSAmp = 1.0 - smoothstep(50.0, 220.0, distance(swp.xz, vec2(30.0, 0.0)));
  vec3 sdisp = vec3(0.0);
${SEA_VERTEX_WAVE_GLSL}
  transformed += sdisp * vSAmp;
  vGWorld = swp;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
` + SEA_SHADER_COMMON_GLSL,
      )
      .replace("#include <map_fragment>", SEA_SURFACE_GLSL)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = gRough;")
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
  normal = normalize(mat3(viewMatrix) * normalize(vec3(-gNxz.x, 1.0, -gNxz.y)));`,
      )
      .replace(
        "#include <lights_fragment_maps>",
        `#include <lights_fragment_maps>
  radiance *= gOcc; iblIrradiance *= gOcc;`,
      )
      .replace(
        "#include <lights_fragment_end>",
        `#include <lights_fragment_end>
  { // sun glitter: strongest along the sun's azimuth, calmer to the sides; broken by swell and cat's paws
    vec3 sv = normalize(vGWorld - cameraPosition);
    float az = max(dot(normalize(sv.xz + vec2(1e-5)), normalize(uSunDirW.xz)), 0.0);
    reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(40.0)) * gSpark * mix(0.3, 1.0, az * az * az);
  }`,
      )
      .replace(
        "#include <opaque_fragment>",
        SEA_HAZE_GLSL +
          `
#include <opaque_fragment>`,
      );
  };
  material.customProgramCacheKey = () => "saltline-sea-1";
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "sea";
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;

  const skirtMaterial = new THREE.MeshStandardMaterial({
    color: 724238,
    roughness: 0.55,
    metalness: 0,
  });
  const skirt = new THREE.Mesh(
    new THREE.PlaneGeometry(320, 4.4).rotateY(Math.PI / 2).translate(29.88, -2.18, 0),
    skirtMaterial,
  );
  skirt.name = "quaySkirt";
  skirt.receiveShadow = true;
  skirt.matrixAutoUpdate = false;
  return {
    mesh,
    skirt,
    uniforms,
    material,
  };
}

// ---------------------------------------------------------------------------
// 雨幕
// ---------------------------------------------------------------------------

/** 构建雨滴/水花的实例化四边形几何；flaggedCount 个实例的 seed.w 标记为 -1。 */
function buildRainGeometry(primaryCount, flaggedCount, random) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.BufferAttribute(
      new Float32Array([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0]),
      3,
    ),
  );
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  const seeds = new Float32Array((primaryCount + flaggedCount) * 4);
  for (let index = 0; index < (primaryCount + flaggedCount) * 4; index++) {
    seeds[index] = random();
  }
  for (let index = primaryCount; index < primaryCount + flaggedCount; index++) {
    seeds[index * 4 + 3] = -1;
  }
  geometry.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seeds, 4));
  geometry.instanceCount = primaryCount + flaggedCount;
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  return geometry;
}

/** 雨幕与水花：跟随相机的粒子盒，并处理室内遮挡、天窗雨柱和雷声。 */
class RainSystem {
  constructor(ctx, textures) {
    this.ctx = ctx;
    this.random = ctx.rng && ctx.rng.fork ? ctx.rng.fork() : Math.random;
    const density = Math.max(0.15, ctx.quality.rain || 0.5);
    const streakCount = Math.round(9e3 * density);
    const extraDropCount = 260;
    const splashCount = Math.round(900 * density);

    this.boxMin = [0, 1, 2, 3].map(() => new THREE.Vector3());
    this.boxMax = [0, 1, 2, 3].map(() => new THREE.Vector3());
    const sunColor = SUN_LIGHT.color.clone().multiplyScalar(1.9);
    const ambientColor = SKY_COLORS.fog.clone().multiplyScalar(0.15);
    const baseUniforms = {
      uTime: {
        value: 0,
      },
      uRain: {
        value: 0.6,
      },
      uBoxMin: {
        value: this.boxMin,
      },
      uBoxMax: {
        value: this.boxMax,
      },
      uSunDir: {
        value: SUN_LIGHT.dir.clone(),
      },
      uSunCol: {
        value: sunColor,
      },
      uAmb: {
        value: ambientColor,
      },
    };
    this.baseUniforms = baseUniforms;
    this.skyRects = [0, 1, 2, 3, 4, 5, 6, 7].map(
      () => new THREE.Vector4(0, 0, -1, -1),
    );
    const streakUniforms = {
      ...baseUniforms,
      uSky: {
        value: this.skyRects,
      },
      uPix: {
        value: 0.002,
      },
      uDrip: {
        value: 0,
      },
      uVel: {
        value: new THREE.Vector3(-2.6, -9.4, 1.1),
      },
      uBox: {
        value: new THREE.Vector3(26, 15, 26),
      },
    };
    this.streakUniforms = streakUniforms;
    const streakMaterial = new THREE.ShaderMaterial({
      uniforms: streakUniforms,
      vertexShader: RAIN_STREAK_VERTEX_GLSL,
      fragmentShader: RAIN_STREAK_FRAGMENT_GLSL,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      fog: false,
    });
    this.rain = new THREE.Mesh(
      buildRainGeometry(streakCount, extraDropCount, this.random),
      streakMaterial,
    );
    this.rain.frustumCulled = false;
    this.rain.renderOrder = 900;
    this.rain.name = "rain";
    this.rain.matrixAutoUpdate = false;
    this.rain.castShadow = this.rain.receiveShadow = false;

    const splashUniforms = {
      ...baseUniforms,
      uMask: {
        value: textures.mask,
      },
      uMaskRect: {
        value: new THREE.Vector3(PUDDLE_FIELD.x0, PUDDLE_FIELD.z0, 1 / PUDDLE_FIELD.size),
      },
    };
    this.splashUniforms = splashUniforms;
    const splashMaterial = new THREE.ShaderMaterial({
      uniforms: splashUniforms,
      vertexShader: RAIN_SPLASH_VERTEX_GLSL,
      fragmentShader: RAIN_SPLASH_FRAGMENT_GLSL,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      fog: false,
    });
    this.splash = new THREE.Mesh(
      buildRainGeometry(splashCount, 0, this.random),
      splashMaterial,
    );
    this.splash.frustumCulled = false;
    this.splash.renderOrder = 890;
    this.splash.name = "rainSplash";
    this.splash.matrixAutoUpdate = false;
    this.wind = streakUniforms.uVel.value;

    this.level = 0.6;
    this.targetLevel = 0.6;
    this.thunderTimer = 22 + this.random() * 25;
    this.elapsedTime = 0;
    this.drawingBufferSize = new THREE.Vector2();
  }

  setRain(value) {
    this.targetLevel = Math.min(1, Math.max(0, value));
  }

  get rainLevel() {
    return this.level;
  }

  update(delta) {
    this.elapsedTime += delta;
    this.level += (this.targetLevel - this.level) * Math.min(1, delta * 0.8);
    this.baseUniforms.uTime.value = this.elapsedTime;
    this.baseUniforms.uRain.value = this.level;
    this.rain.visible = this.splash.visible = this.level > 0.01;
    const camera = this.ctx.camera;
    if (camera) {
      const resolution = this.ctx.render && this.ctx.render.resolution;
      if (resolution && resolution.x > 8) {
        this.drawingBufferSize.copy(resolution);
      } else {
        this.ctx.renderer.getDrawingBufferSize(this.drawingBufferSize);
      }
      this.streakUniforms.uPix.value =
        (2 * Math.tan((camera.fov * Math.PI) / 360)) /
        Math.max(1, this.drawingBufferSize.y);
    }
    const interiorBoxes = (this.ctx.level && this.ctx.level.interiorBoxes) || [];
    for (let index = 0; index < 4; index++) {
      const box = interiorBoxes[index];
      if (box && box.min && box.max) {
        this.boxMin[index].set(box.min.x - 0.15, box.min.y - 1, box.min.z - 0.15);
        this.boxMax[index].set(box.max.x + 0.15, box.max.y + 0.3, box.max.z + 0.15);
      } else {
        this.boxMin[index].set(0, 0, 0);
        this.boxMax[index].set(0, 0, 0);
      }
    }
    this.streakUniforms.uDrip.value = interiorBoxes.length ? 1 : 0;
    const skylights = (this.ctx.level && this.ctx.level.skylights) || [];
    for (let index = 0; index < 8; index++) {
      const skylight = skylights[index];
      if (skylight && skylight.w > 0) {
        this.skyRects[index].set(
          skylight.x,
          skylight.z,
          skylight.w * 0.5,
          (skylight.d || skylight.w) * 0.5,
        );
      } else {
        this.skyRects[index].set(0, 0, -1, -1);
      }
    }
    this.thunderTimer -= delta;
    if (this.thunderTimer <= 0) {
      this.thunderTimer = 30 + this.random() * 30;
      this.ctx.events.emit("thunder", {
        intensity: 0.3 + 0.7 * this.random(),
      });
    }
  }
}

// ---------------------------------------------------------------------------
// 地面系统
// ---------------------------------------------------------------------------

/** 码头地面子系统：水洼查询、海面高度、雨量与平面反射的统一入口。 */
export class GroundSystem {
  constructor(ctx) {
    this.ctx = ctx;
    this.elapsedTime = 0;
  }

  static async create(ctx) {
    const system = new GroundSystem(ctx);
    await system.init();
    return system;
  }

  /** 地面展示场景：水洼、雨幕与海面反射的固定演示。 */
  static showcase(ctx) {
    return showcase(ctx);
  }

  async init() {
    const highDetail = (this.ctx.quality.tex || 512) >= 1024;
    const maxAnisotropy = Math.min(
      8,
      this.ctx.renderer.capabilities.getMaxAnisotropy
        ? this.ctx.renderer.capabilities.getMaxAnisotropy()
        : 1,
    );
    this.maskSize = highDetail ? 1024 : 512;
    this.maskData = buildPuddleMask(this.maskSize);
    this.maskTexture = createDataTexture(this.maskData, this.maskSize, {
      repeat: false,
      aniso: 2,
    });
    const detailSize = highDetail ? 512 : 256;
    const { detail, normal } = buildSurfaceDetail(detailSize);
    const detailTexture = createDataTexture(detail, detailSize, {
      aniso: maxAnisotropy,
    });
    const detailNormalTexture = createDataTexture(normal, detailSize, {
      aniso: maxAnisotropy,
    });
    try {
      if (document.fonts && document.fonts.load) {
        await Promise.race([
          document.fonts.load('900 40px "PingFang SC"'),
          new Promise((resolve) => setTimeout(resolve, 350)),
        ]);
      }
    } catch {}
    const markTexture = buildMarkTexture(highDetail ? 2048 : 1024, maxAnisotropy);
    const blackTexture = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    blackTexture.needsUpdate = true;
    this.textures = {
      mask: this.maskTexture,
      detail: detailTexture,
      detailN: detailNormalTexture,
      marks: markTexture,
      black: blackTexture,
    };

    const root = new THREE.Group();
    root.name = "ground";
    this.root = root;
    const apron = createApron(this.ctx, this.textures);
    const sea = createSea(this.ctx, this.textures);
    const rainSystem = new RainSystem(this.ctx, this.textures);
    root.add(apron.mesh, sea.mesh, sea.skirt, rainSystem.rain, rainSystem.splash);
    this.ctx.scene.add(root);
    const planar = new PlanarReflection(this.ctx, apron.uniforms, [
      apron.mesh,
      sea.mesh,
      rainSystem.rain,
      rainSystem.splash,
    ]);
    if (this.ctx.render && this.ctx.render.addPrePass) {
      this.ctx.render.addPrePass(planar.pass);
    }

    this.apron = apron.mesh;
    this.sea = sea.mesh;
    this.rain = rainSystem.rain;
    this.planar = planar;
    this.reflectionTarget = planar.target;
    this.reflectionCamera = planar.camera;
    this.uniforms = apron.uniforms;
    this.apronSystem = apron;
    this.seaSystem = sea;
    this.rainSystem = rainSystem;
  }

  /** 坐标是否位于水洼遮罩覆盖范围内。 */
  isInsideMask(x, z) {
    return (
      x > PUDDLE_FIELD.x0 &&
      x < PUDDLE_FIELD.x0 + PUDDLE_FIELD.size &&
      z > PUDDLE_FIELD.z0 &&
      z < PUDDLE_FIELD.z0 + PUDDLE_FIELD.size
    );
  }

  /** 坐标是否位于室内，室内不参与水洼与反射。 */
  isInsideInterior(x, z) {
    const interiorBoxes = this.ctx.level && this.ctx.level.interiorBoxes;
    if (!interiorBoxes) return false;
    for (let index = 0; index < interiorBoxes.length; index++) {
      const box = interiorBoxes[index];
      if (
        box &&
        box.min &&
        x > box.min.x &&
        x < box.max.x &&
        z > box.min.z &&
        z < box.max.z
      ) {
        return true;
      }
    }
    return false;
  }

  /** 返回某点的积水深度；负值表示没有水洼。 */
  puddleDepth(x, z) {
    return x > WORLD_BOUNDS.quayX || !this.isInsideMask(x, z) || this.isInsideInterior(x, z)
      ? -0.2
      : 0.5 - sampleMask(this.maskData, this.maskSize, x, z, 0);
  }

  /** 某点是否是可见水洼。 */
  isPuddle(x, z) {
    return this.puddleDepth(x, z) > 0.015;
  }

  /** 返回某点的湿润程度（0~1）。 */
  wetnessAt(x, z) {
    if (x > WORLD_BOUNDS.quayX) return 1;
    if (this.isInsideInterior(x, z)) return 0.12;
    if (!this.isInsideMask(x, z)) return 0.6;
    const depth = 0.5 - sampleMask(this.maskData, this.maskSize, x, z, 0);
    if (depth > 0.015) return 1;
    const smoothstep = THREE.MathUtils.smoothstep;
    const puddleEdge = smoothstep(depth, -0.11, 0);
    const dampEdge = smoothstep(depth, -0.65, -0.02);
    const saturation = 1 - smoothstep(
      sampleMask(this.maskData, this.maskSize, x, z, 1) + dampEdge * 0.55,
      0.2,
      0.42,
    );
    return Math.min(0.95, 0.25 + (1 - saturation) * 0.4 + puddleEdge * 0.3);
  }

  /** 返回某点的海面高度。 */
  seaHeight(x, z) {
    return sampleSeaHeight(x, z, this.elapsedTime);
  }

  setRain(value) {
    this.rainSystem.setRain(value);
  }

  get rainLevel() {
    return this.rainSystem.rainLevel;
  }

  setReflections(enabled) {
    this.planar.enabled = !!enabled;
  }

  update(delta) {
    this.elapsedTime += delta;
    this.rainSystem.update(delta);
    this.uniforms.uTime.value = this.elapsedTime;
    this.uniforms.uRain.value = this.rainSystem.rainLevel;
    this.seaSystem.uniforms.uTime.value = this.elapsedTime;
  }
}

/** 展示模式：移除占位地面，生成地面与几组货柜。 */
async function showcase(ctx) {
  const placeholder = ctx.scene.children.find(
    (child) =>
      child.isMesh &&
      child.geometry &&
      child.geometry.type === "PlaneGeometry" &&
      child.geometry.parameters &&
      child.geometry.parameters.width === 80,
  );
  if (placeholder) ctx.scene.remove(placeholder);
  ctx.ground = await GroundSystem.create(ctx);
  const group = new THREE.Group();
  const addMesh = (geometry, material, x, y, z, rotationY = 0) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.rotation.y = rotationY;
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const material = (name) => ctx.mats.get(name);
  addMesh(new THREE.BoxGeometry(6.06, 2.59, 2.44), material("paint_red"), 3, 1.295, -0.2);
  addMesh(new THREE.BoxGeometry(6.06, 2.59, 2.44), material("paint_blue"), 9.4, 1.295, -0.2);
  addMesh(new THREE.BoxGeometry(6.06, 2.59, 2.44), material("paint_teal"), 9.4, 3.885, -0.2);
  addMesh(new THREE.BoxGeometry(12.19, 2.59, 2.44), material("paint_yellow"), 3, 1.295, 11.2);
  addMesh(new THREE.BoxGeometry(6.06, 2.59, 2.44), material("paint_white"), 12.4, 1.295, 11.2);
  addMesh(new THREE.BoxGeometry(1.1, 1.1, 1.1), material("paint_orange"), 5.6, 0.55, 4.7, 0.4);
  addMesh(new THREE.CylinderGeometry(0.29, 0.29, 0.88, 20), material("plastic_blue"), 3.9, 0.44, 6.3);
  addMesh(new THREE.CylinderGeometry(0.29, 0.29, 0.88, 20), material("steel_rust"), 4.6, 0.44, 6.6);
  addMesh(new THREE.CylinderGeometry(0.06, 0.06, 5, 10), material("steel_galv"), 12.5, 2.5, 6.2);
  addMesh(new THREE.BoxGeometry(0.08, 1.6, 0.08), ctx.mats.emissive(16726556, 6), 6.6, 0.82, 2.6);
  addMesh(new THREE.BoxGeometry(0.08, 1.6, 0.08), ctx.mats.emissive(3524863, 5), 2.2, 0.82, 3.2);
  addMesh(new THREE.BoxGeometry(2.4, 0.08, 0.06), ctx.mats.emissive(16773328, 6), 9.4, 2.2, 1.06);
  addMesh(new THREE.BoxGeometry(0.3, 0.12, 0.3), ctx.mats.emissive(16760944, 12), 12.5, 5, 6.2);
  addMesh(new THREE.BoxGeometry(0.06, 1.2, 0.06), ctx.mats.emissive(5832570, 5), 23, 0.62, 8.2);
  addMesh(new THREE.BoxGeometry(1.2, 1.2, 1.2), material("steel_dark"), 22.4, 0.6, 9.6, 0.3);
  ctx.scene.add(group);
  return {
    cam: [-9, 1.65, 5.6],
    target: [14, 0.4, 5],
  };
}

