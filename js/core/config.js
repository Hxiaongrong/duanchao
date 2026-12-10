// 断潮 · core/config.js
// 世界尺度、光照、画质预设，以及跨模块复用的数学与几何工具。

import * as THREE from "../vendor/three.module.js";

/** 港区可活动范围的包围盒（世界坐标）。 */
export const WORLD_BOUNDS = {
  min: new THREE.Vector3(-40, 0, -30),
  max: new THREE.Vector3(40, 30, 30),
  groundY: 0,
  seaY: -1.6,
  quayX: 30,
};

/** 主方向光（落日）参数。 */
export const SUN_LIGHT = {
  dir: new THREE.Vector3(0.916, 0.225, 0.331).normalize(),
  color: new THREE.Color(1, 0.72, 0.42),
  intensity: 9,
};

/** 天空穹顶与雾的颜色。 */
export const SKY_COLORS = {
  zenith: new THREE.Color(0.055, 0.085, 0.13),
  horizon: new THREE.Color(0.95, 0.55, 0.28),
  horizonAway: new THREE.Color(0.16, 0.22, 0.3),
  fog: new THREE.Color(0.42, 0.47, 0.52),
};

/** 玩家胶囊体与相机视野参数。 */
export const PLAYER_METRICS = {
  eye: 1.68,
  crouchEye: 1.05,
  radius: 0.32,
  height: 1.8,
  fov: 74,
  viewFov: 54,
};

/** three.js 渲染层：0 = 世界，1 = 第一人称武器。 */
export const LAYER_WORLD = 0;
export const LAYER_VIEWMODEL = 1;

/** 各画质档位对应的渲染预算。 */
export const QUALITY_PRESETS = {
  test: {
    name: "test",
    scale: 1,
    msaa: 0,
    shadow: 1024,
    tex: 256,
    volSteps: 10,
    ao: true,
    planar: 0.5,
    bloom: true,
    motionBlur: false,
    rain: 0.4,
  },
  low: {
    name: "low",
    scale: 0.7,
    msaa: 0,
    shadow: 2048,
    tex: 512,
    volSteps: 12,
    ao: false,
    planar: 0,
    bloom: true,
    motionBlur: false,
    rain: 0.5,
  },
  medium: {
    name: "medium",
    scale: 0.85,
    msaa: 2,
    shadow: 2048,
    tex: 1024,
    volSteps: 16,
    ao: true,
    planar: 0.5,
    bloom: true,
    motionBlur: false,
    rain: 0.8,
  },
  high: {
    name: "high",
    scale: 1,
    msaa: 4,
    shadow: 4096,
    tex: 1024,
    volSteps: 24,
    ao: true,
    planar: 0.5,
    bloom: true,
    motionBlur: true,
    rain: 1,
  },
  ultra: {
    name: "ultra",
    scale: 1,
    msaa: 4,
    shadow: 4096,
    tex: 2048,
    volSteps: 40,
    ao: true,
    planar: 1,
    bloom: true,
    motionBlur: true,
    rain: 1,
  },
};

/**
 * 解析画质档位：显式参数优先，其次根据设备与 GPU 型号自动降级。
 */
export function resolveQualityPreset(requested) {
  if (requested && QUALITY_PRESETS[requested]) {
    return { ...QUALITY_PRESETS[requested] };
  }

  const isMobile =
    /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) < 900);
  if (isMobile) {
    return { ...QUALITY_PRESETS.low };
  }

  let gpuName = "";
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
    if (gl) {
      const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
      gpuName = String(
        debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      );
      const loseContext = gl.getExtension("WEBGL_lose_context");
      if (loseContext) loseContext.loseContext();
    }
  } catch {
    // 探测失败时按高性能设备处理。
  }

  const isSoftwareOrWeakGpu =
    /SwiftShader|llvmpipe|Software|Mali|Adreno|PowerVR/i.test(gpuName) ||
    (/Intel/i.test(gpuName) && !/Arc/i.test(gpuName));
  return { ...(isSoftwareOrWeakGpu ? QUALITY_PRESETS.medium : QUALITY_PRESETS.high) };
}

/** 极简事件总线：on 返回取消订阅函数。 */
export function createEventBus() {
  const handlers = new Map();
  return {
    on(event, handler) {
      if (!handlers.has(event)) handlers.set(event, []);
      handlers.get(event).push(handler);
      return () => this.off(event, handler);
    },
    off(event, handler) {
      const list = handlers.get(event);
      if (!list) return;
      const index = list.indexOf(handler);
      if (index >= 0) list.splice(index, 1);
    },
    emit(event, payload) {
      const list = handlers.get(event);
      if (!list) return;
      for (let i = 0; i < list.length; i++) {
        try {
          list[i](payload);
        } catch (error) {
          console.error(`[events] handler for "${event}" threw`, error);
        }
      }
    },
  };
}

/** 可复现的 PRNG（mulberry32），附带 range/int/pick/sign/fork。 */
export function createRng(seed = 1337) {
  let state = seed >>> 0;
  const random = () => {
    state |= 0;
    state = (state + 1831565813) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  random.range = (min, max) => min + (max - min) * random();
  random.int = (min, max) => Math.floor(min + (max - min + 1) * random());
  random.pick = (array) => array[Math.floor(random() * array.length)];
  random.sign = () => (random() < 0.5 ? -1 : 1);
  random.fork = () => createRng(Math.floor(random() * 4294967296));
  return random;
}

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export const lerp = (from, to, t) => from + (to - from) * t;
export const clamp01 = (value) => Math.min(1, Math.max(0, value));
export const smoothstep = (edge0, edge1, x) => {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};
/** 帧率无关的指数趋近。 */
export const damp = (current, target, rate, dt) => target + (current - target) * Math.exp(-rate * dt);

export const noop = () => {};

/**
 * 各子系统的空实现，用于降级或 showcase 模式。
 * 接口与真实系统保持一致，调用方无需判空。
 */
export const stubSystems = {
  ground: () => ({
    stub: true,
    update: noop,
    wetnessAt: () => 0.5,
    isPuddle: () => false,
  }),
  backdrop: () => ({
    stub: true,
    update: noop,
  }),
  fx: () => ({
    stub: true,
    update: noop,
    muzzleFlash: noop,
    tracer: noop,
    impact: noop,
    sparks: noop,
    smoke: noop,
    explosion: noop,
    debris: noop,
    shell: noop,
    decal: noop,
    dust: noop,
    clear: noop,
    splash: noop,
    addEmitter: () => ({
      stop: noop,
      setPos: noop,
    }),
  }),
  audio: () => {
    const handle = {
      setPos: noop,
      setGain: noop,
      setPitch: noop,
      stop: noop,
    };
    return {
      stub: true,
      update: noop,
      resume: noop,
      play: noop,
      loop: () => handle,
      setIntensity: noop,
      setInterior: noop,
      setVolume: noop,
      setPaused: noop,
    };
  },
  weapon: () => ({
    stub: true,
    update: noop,
    reset: noop,
    setVisible: noop,
    ammo: 30,
    magSize: 30,
    reserve: 240,
    maxReserve: 300,
    state: "idle",
    name: "KR-7",
    ads: 0,
    spread: 0.01,
    addAmmo: () => 0,
  }),
  enemies: () => ({
    stub: true,
    list: [],
    update: noop,
    spawn: () => null,
    raycast: () => null,
    aliveCount: () => 0,
    clear: noop,
    alert: noop,
  }),
  pickups: () => ({
    stub: true,
    list: [],
    update: noop,
    clear: noop,
    spawnAmmo: () => null,
  }),
  hud: () => ({
    stub: true,
    update: noop,
    show: noop,
    setObjective: noop,
    message: noop,
    hitmarker: noop,
  }),
  mats: () => {
    const cache = new Map();
    return {
      stub: true,
      get: (name) => {
        if (!cache.has(name)) {
          cache.set(
            name,
            new THREE.MeshStandardMaterial({
              color: 7829367,
              roughness: 0.7,
            }),
          );
        }
        return cache.get(name);
      },
      emissive: (color = 16777215, intensity = 4) =>
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(color).multiplyScalar(intensity),
        }),
      names: [],
      decal: () => ({
        material: new THREE.MeshBasicMaterial({
          transparent: true,
          opacity: 0,
        }),
        aspect: 1,
      }),
      label: () => ({
        material: new THREE.MeshBasicMaterial({
          transparent: true,
          opacity: 0,
        }),
        aspect: 4,
      }),
      uniforms: {
        wet: {
          value: 1,
        },
      },
      update: noop,
    };
  },
};

/**
 * 合并多个 BufferGeometry，要求属性集合一致（等价于 three/examples 的 mergeGeometries）。
 */
export function mergeGeometries(geometries, useGroups = false) {
  const isIndexed = geometries[0].index !== null;
  const attributeNames = new Set(Object.keys(geometries[0].attributes));
  const morphNames = new Set(Object.keys(geometries[0].morphAttributes));
  const attributes = {};
  const morphAttributes = {};
  const morphTargetsRelative = geometries[0].morphTargetsRelative;
  const merged = new THREE.BufferGeometry();
  let groupOffset = 0;

  for (let geometryIndex = 0; geometryIndex < geometries.length; ++geometryIndex) {
    const geometry = geometries[geometryIndex];
    let attributeCount = 0;

    if (isIndexed !== (geometry.index !== null)) {
      console.error(
        "THREE.BufferGeometryUtils: .mergeGeometries() failed with geometry at index " +
          geometryIndex +
          ". All geometries must have compatible attributes; make sure index attribute exists among all geometries, or in none of them.",
      );
      return null;
    }

    for (const name in geometry.attributes) {
      if (!attributeNames.has(name)) {
        console.error(
          "THREE.BufferGeometryUtils: .mergeGeometries() failed with geometry at index " +
            geometryIndex +
            '. All geometries must have compatible attributes; make sure "' +
            name +
            '" attribute exists among all geometries, or in none of them.',
        );
        return null;
      }
      if (attributes[name] === undefined) attributes[name] = [];
      attributes[name].push(geometry.attributes[name]);
      attributeCount++;
    }

    if (attributeCount !== attributeNames.size) {
      console.error(
        "THREE.BufferGeometryUtils: .mergeGeometries() failed with geometry at index " +
          geometryIndex +
          ". Make sure all geometries have the same number of attributes.",
      );
      return null;
    }

    if (morphTargetsRelative !== geometry.morphTargetsRelative) {
      console.error(
        "THREE.BufferGeometryUtils: .mergeGeometries() failed with geometry at index " +
          geometryIndex +
          ". .morphTargetsRelative must be consistent throughout all geometries.",
      );
      return null;
    }

    for (const name in geometry.morphAttributes) {
      if (!morphNames.has(name)) {
        console.error(
          "THREE.BufferGeometryUtils: .mergeGeometries() failed with geometry at index " +
            geometryIndex +
            ".  .morphAttributes must be consistent throughout all geometries.",
        );
        return null;
      }
      if (morphAttributes[name] === undefined) morphAttributes[name] = [];
      morphAttributes[name].push(geometry.morphAttributes[name]);
    }

    if (useGroups) {
      let vertexCount;
      if (isIndexed) {
        vertexCount = geometry.index.count;
      } else if (geometry.attributes.position !== undefined) {
        vertexCount = geometry.attributes.position.count;
      } else {
        console.error(
          "THREE.BufferGeometryUtils: .mergeGeometries() failed with geometry at index " +
            geometryIndex +
            ". The geometry must have either an index or a position attribute",
        );
        return null;
      }
      merged.addGroup(groupOffset, vertexCount, geometryIndex);
      groupOffset += vertexCount;
    }
  }

  if (isIndexed) {
    let indexOffset = 0;
    const indices = [];
    for (let geometryIndex = 0; geometryIndex < geometries.length; ++geometryIndex) {
      const index = geometries[geometryIndex].index;
      for (let i = 0; i < index.count; ++i) indices.push(index.getX(i) + indexOffset);
      indexOffset += geometries[geometryIndex].attributes.position.count;
    }
    merged.setIndex(indices);
  }

  for (const name in attributes) {
    const mergedAttribute = mergeAttributes(attributes[name]);
    if (!mergedAttribute) {
      console.error(
        "THREE.BufferGeometryUtils: .mergeGeometries() failed while trying to merge the " +
          name +
          " attribute.",
      );
      return null;
    }
    merged.setAttribute(name, mergedAttribute);
  }

  for (const name in morphAttributes) {
    const targetCount = morphAttributes[name][0].length;
    if (targetCount === 0) break;
    merged.morphAttributes = merged.morphAttributes || {};
    merged.morphAttributes[name] = [];
    for (let targetIndex = 0; targetIndex < targetCount; ++targetIndex) {
      const targetList = [];
      for (let geometryIndex = 0; geometryIndex < morphAttributes[name].length; ++geometryIndex) {
        targetList.push(morphAttributes[name][geometryIndex][targetIndex]);
      }
      const mergedAttribute = mergeAttributes(targetList);
      if (!mergedAttribute) {
        console.error(
          "THREE.BufferGeometryUtils: .mergeGeometries() failed while trying to merge the " +
            name +
            " morphAttribute.",
        );
        return null;
      }
      merged.morphAttributes[name].push(mergedAttribute);
    }
  }

  return merged;
}

/** 合并一组 BufferAttribute（要求类型、itemSize、normalized、gpuType 一致）。 */
function mergeAttributes(attributes) {
  let ArrayType;
  let itemSize;
  let normalized;
  let gpuType = -1;
  let totalLength = 0;

  for (let i = 0; i < attributes.length; ++i) {
    const attribute = attributes[i];
    if (ArrayType === undefined) ArrayType = attribute.array.constructor;
    if (ArrayType !== attribute.array.constructor) {
      console.error(
        "THREE.BufferGeometryUtils: .mergeAttributes() failed. BufferAttribute.array must be of consistent array types across matching attributes.",
      );
      return null;
    }
    if (itemSize === undefined) itemSize = attribute.itemSize;
    if (itemSize !== attribute.itemSize) {
      console.error(
        "THREE.BufferGeometryUtils: .mergeAttributes() failed. BufferAttribute.itemSize must be consistent across matching attributes.",
      );
      return null;
    }
    if (normalized === undefined) normalized = attribute.normalized;
    if (normalized !== attribute.normalized) {
      console.error(
        "THREE.BufferGeometryUtils: .mergeAttributes() failed. BufferAttribute.normalized must be consistent across matching attributes.",
      );
      return null;
    }
    if (gpuType === -1) gpuType = attribute.gpuType;
    if (gpuType !== attribute.gpuType) {
      console.error(
        "THREE.BufferGeometryUtils: .mergeAttributes() failed. BufferAttribute.gpuType must be consistent across matching attributes.",
      );
      return null;
    }
    totalLength += attribute.count * itemSize;
  }

  const array = new ArrayType(totalLength);
  const result = new THREE.BufferAttribute(array, itemSize, normalized);
  let offset = 0;
  for (let i = 0; i < attributes.length; ++i) {
    const attribute = attributes[i];
    if (attribute.isInterleavedBufferAttribute) {
      const start = offset / itemSize;
      for (let j = 0, count = attribute.count; j < count; j++) {
        for (let component = 0; component < itemSize; component++) {
          const value = attribute.getComponent(j, component);
          result.setComponent(j + start, component, value);
        }
      }
    } else {
      array.set(attribute.array, offset);
    }
    offset += attribute.count * itemSize;
  }

  if (gpuType !== undefined) result.gpuType = gpuType;
  return result;
}

const scratchVector = new THREE.Vector3();

/**
 * 生成长方体，并把六个面的 UV 按世界尺度重映射，避免贴图拉伸。
 */
export function boxGeometryWorldUv(width, height, depth, origin = "center") {
  const geometry = new THREE.BoxGeometry(width, height, depth);
  const uv = geometry.attributes.uv;
  const position = geometry.attributes.position;
  const normal = geometry.attributes.normal;

  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(normal.getX(i));
    const ny = Math.abs(normal.getY(i));
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    if (nx > 0.5) uv.setXY(i, z, y);
    else if (ny > 0.5) uv.setXY(i, x, z);
    else uv.setXY(i, x, y);
  }

  if (origin === "bottom") geometry.translate(0, height / 2, 0);
  return geometry;
}

/**
 * 生成带倒角的长方体：把棱边顶点向内收，法线重算，UV 仍按世界尺度展开。
 */
export function chamferedBoxGeometry(width, height, depth, chamfer = 0.02, origin = "center") {
  chamfer = Math.min(chamfer, width / 2 - 1e-4, height / 2 - 1e-4, depth / 2 - 1e-4);

  const geometry = new THREE.BoxGeometry(width, height, depth, 3, 3, 3);
  const position = geometry.attributes.position;
  const normal = geometry.attributes.normal;
  const uv = geometry.attributes.uv;
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  const halfDepth = depth / 2;

  const insetIfOnSurface = (coordinate, halfSize) => {
    const magnitude = Math.abs(coordinate);
    const sign = Math.sign(coordinate);
    return magnitude > halfSize - 1e-5 ? sign * halfSize : sign * (halfSize - chamfer);
  };

  for (let i = 0; i < position.count; i++) {
    let x = insetIfOnSurface(position.getX(i), halfWidth);
    let y = insetIfOnSurface(position.getY(i), halfHeight);
    let z = insetIfOnSurface(position.getZ(i), halfDepth);

    const clampedX = Math.max(-(halfWidth - chamfer), Math.min(halfWidth - chamfer, x));
    const clampedY = Math.max(-(halfHeight - chamfer), Math.min(halfHeight - chamfer, y));
    const clampedZ = Math.max(-(halfDepth - chamfer), Math.min(halfDepth - chamfer, z));

    scratchVector.set(x - clampedX, y - clampedY, z - clampedZ);
    if (scratchVector.lengthSq() > 1e-10) {
      scratchVector.normalize();
      const originalNormalX = normal.getX(i);
      const originalNormalY = normal.getY(i);
      const originalNormalZ = normal.getZ(i);
      const surfacesTouched =
        (Math.abs(x) > halfWidth - 1e-5 ? 1 : 0) +
        (Math.abs(y) > halfHeight - 1e-5 ? 1 : 0) +
        (Math.abs(z) > halfDepth - 1e-5 ? 1 : 0);

      if (surfacesTouched >= 2) {
        x = clampedX + scratchVector.x * chamfer;
        y = clampedY + scratchVector.y * chamfer;
        z = clampedZ + scratchVector.z * chamfer;
        normal.setXYZ(i, scratchVector.x, scratchVector.y, scratchVector.z);
      } else {
        normal.setXYZ(i, originalNormalX, originalNormalY, originalNormalZ);
      }
    }

    position.setXYZ(i, x, y, z);

    const absNormalX = Math.abs(normal.getX(i));
    const absNormalY = Math.abs(normal.getY(i));
    const absNormalZ = Math.abs(normal.getZ(i));
    if (absNormalX >= absNormalY && absNormalX >= absNormalZ) uv.setXY(i, z, y);
    else if (absNormalY >= absNormalX && absNormalY >= absNormalZ) uv.setXY(i, x, z);
    else uv.setXY(i, x, y);
  }

  if (origin === "bottom") geometry.translate(0, height / 2, 0);
  return geometry;
}

/** 生成圆柱体，侧面 UV 按周长/高度展开（世界尺度）。 */
export function cylinderGeometryWorldUv(radiusTop, radiusBottom, height, segments = 16, openEnded = false, origin = "center") {
  const geometry = new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments, 1, openEnded);
  const uv = geometry.attributes.uv;
  const position = geometry.attributes.position;
  const normal = geometry.attributes.normal;
  const circumference = Math.PI * (radiusTop + radiusBottom);

  for (let i = 0; i < uv.count; i++) {
    if (Math.abs(normal.getY(i)) > 0.9) {
      uv.setXY(i, position.getX(i), position.getZ(i));
    } else {
      uv.setXY(i, uv.getX(i) * circumference, position.getY(i));
    }
  }

  if (origin === "bottom") geometry.translate(0, height / 2, 0);
  return geometry;
}

/** 沿折线生成管道几何体（用于线缆、软管等）。 */
export function tubeGeometryAlongCurve(points, radius = 0.03, radialSegments = 8, closed = false, tension = 0) {
  const controlPoints = points.map((point) =>
    point.isVector3 ? point : new THREE.Vector3(point[0], point[1], point[2]),
  );
  const curve = new THREE.CatmullRomCurve3(controlPoints, closed, "catmullrom", tension);
  const length = curve.getLength();
  const tubularSegments = Math.max(2, Math.ceil(length / Math.max(0.08, radius * 3)));
  const geometry = new THREE.TubeGeometry(curve, Math.min(tubularSegments, 400), radius, radialSegments, closed);
  const uv = geometry.attributes.uv;

  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * length, uv.getY(i) * Math.PI * 2 * radius);
  }

  return geometry;
}

const tmpMatrix = new THREE.Matrix4();
const tmpQuaternion = new THREE.Quaternion();
const tmpEuler = new THREE.Euler();
const tmpPosition = new THREE.Vector3();
const tmpScale = new THREE.Vector3();

/** 对几何体应用位移/旋转/缩放（就地修改并返回）。 */
export function applyTransform(geometry, { p: position = [0, 0, 0], r: rotation = [0, 0, 0], s: scale = 1 } = {}) {
  tmpEuler.set(rotation[0], rotation[1], rotation[2]);
  tmpQuaternion.setFromEuler(tmpEuler);
  tmpPosition.set(position[0], position[1], position[2]);
  if (typeof scale === "number") tmpScale.set(scale, scale, scale);
  else tmpScale.set(scale[0], scale[1], scale[2]);
  tmpMatrix.compose(tmpPosition, tmpQuaternion, tmpScale);
  geometry.applyMatrix4(tmpMatrix);
  return geometry;
}

/** 为几何体写入顶点色（颜色可以是常量或按顶点计算的函数）。 */
export function setVertexColors(geometry, color) {
  const position = geometry.attributes.position;
  const count = position.count;
  const colors = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    const value =
      typeof color === "function"
        ? color(position.getX(i), position.getY(i), position.getZ(i))
        : color;
    colors[i * 3] = value[0];
    colors[i * 3 + 1] = value[1];
    colors[i * 3 + 2] = value[2];
  }

  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/** 补齐 uv/normal，剥离多余属性，然后合并为一整块几何体。 */
export function mergeGeometryList(geometries) {
  const prepared = geometries
    .filter(Boolean)
    .map((geometry) => {
      if (!geometry.attributes.uv) {
        geometry.setAttribute(
          "uv",
          new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count * 2), 2),
        );
      }
      if (!geometry.attributes.normal) geometry.computeVertexNormals();
      return geometry;
    });

  if (!prepared.length) return new THREE.BufferGeometry();

  const needsColor = prepared.some((geometry) => geometry.attributes.color);
  const normalized = prepared.map((geometry) => {
    if (needsColor && !geometry.attributes.color) {
      const colors = new Float32Array(geometry.attributes.position.count * 3).fill(1);
      geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    }
    for (const name of Object.keys(geometry.attributes)) {
      if (!["position", "normal", "uv", "color"].includes(name)) geometry.deleteAttribute(name);
    }
    return geometry;
  });

  const allIndexed = normalized.every((geometry) => geometry.index);
  const noneIndexed = normalized.every((geometry) => !geometry.index);
  const compatible = allIndexed || noneIndexed
    ? normalized
    : normalized.map((geometry) => (geometry.index ? geometry.toNonIndexed() : geometry));

  return mergeGeometries(compatible, false) || new THREE.BufferGeometry();
}

/**
 * 把一个层级 Group 按材质合批：普通 Mesh 合并，蒙皮/实例化/多材质/标记 noMerge 的保留。
 */
export function flattenGroup(group, { castShadow: applyCast = true, receiveShadow: applyReceive = true } = {}) {
  group.updateMatrixWorld(true);
  const batches = new Map();
  const kept = [];

  group.traverse((object) => {
    if (!object.isMesh) return;

    const mesh = object;
    let hasNoMergeAncestor = false;
    for (let node = mesh; node; ) {
      if (node.userData && node.userData.noMerge) {
        hasNoMergeAncestor = true;
        break;
      }
      node = node.parent;
    }

    if (
      hasNoMergeAncestor ||
      mesh.isSkinnedMesh ||
      mesh.isInstancedMesh ||
      Array.isArray(mesh.material)
    ) {
      kept.push(mesh);
      return;
    }

    const key =
      mesh.material.uuid +
      (mesh.castShadow ? "c" : "n") +
      (mesh.receiveShadow ? "r" : "n") +
      ":" +
      mesh.layers.mask;

    if (!batches.has(key)) {
      batches.set(key, {
        mat: mesh.material,
        geos: [],
        cast: mesh.castShadow,
        recv: mesh.receiveShadow,
        layers: mesh.layers.mask,
      });
    }

    const geometry = mesh.geometry.clone();
    geometry.applyMatrix4(mesh.matrixWorld);
    batches.get(key).geos.push(geometry);
  });

  const result = new THREE.Group();
  for (const batch of batches.values()) {
    const mesh = new THREE.Mesh(mergeGeometryList(batch.geos), batch.mat);
    mesh.castShadow = batch.cast && applyCast;
    mesh.receiveShadow = batch.recv && applyReceive;
    mesh.layers.mask = batch.layers;
    result.add(mesh);
  }

  for (const mesh of kept) {
    mesh.updateMatrixWorld(true);
    const worldMatrix = mesh.matrixWorld.clone();
    result.add(mesh);
    mesh.matrix.copy(worldMatrix);
    mesh.matrix.decompose(mesh.position, mesh.quaternion, mesh.scale);
  }

  return result;
}

/** 创建同时投射/接收阴影的 Mesh。 */
export function shadowMesh(geometry, material, { cast = true, recv = true } = {}) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = cast;
  mesh.receiveShadow = recv;
  return mesh;
}
