// 断潮 · backdrop/backdrop.js
// 港口远景（货轮、岸桥、小艇、天际线与海鸥）的程序化构建与动画。

import * as THREE from "../vendor/three.module.js";
import {
  boxGeometryWorldUv,
  chamferedBoxGeometry,
  cylinderGeometryWorldUv,
  mergeGeometryList,
  mergeGeometries,
  setVertexColors,
} from "../core/config.js";
const vec3 = (x, y, z) => new THREE.Vector3(x, y, z);
const toVector3 = (value) =>
  value.isVector3 ? value : new THREE.Vector3(value[0], value[1], value[2]);
const UP_AXIS = new THREE.Vector3(0, 1, 0);
const UNIT_SCALE = new THREE.Vector3(1, 1, 1);
const scratchQuaternion = new THREE.Quaternion();
const scratchMatrix = new THREE.Matrix4();

function hash3(x, y, z) {
  let value = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967295;
}

function valueNoise3(x, y, z) {
  let x0 = Math.floor(x),
    y0 = Math.floor(y),
    z0 = Math.floor(z),
    fx = x - x0,
    fy = y - y0,
    fz = z - z0;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  fz = fz * fz * (3 - 2 * fz);
  const mix = (a, b, t) => a + (b - a) * t;
  return mix(
    mix(
      mix(hash3(x0, y0, z0), hash3(x0 + 1, y0, z0), fx),
      mix(hash3(x0, y0 + 1, z0), hash3(x0 + 1, y0 + 1, z0), fx),
      fy,
    ),
    mix(
      mix(hash3(x0, y0, z0 + 1), hash3(x0 + 1, y0, z0 + 1), fx),
      mix(hash3(x0, y0 + 1, z0 + 1), hash3(x0 + 1, y0 + 1, z0 + 1), fx),
      fy,
    ),
    fz,
  );
}

function createSeededRandom(seed) {
  let state = seed >>> 0;
  return () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0), state / 4294967296);
}

const SCRATCH_COLOR = [1, 1, 1];
const DEFAULT_TINT = [1, 1, 1];

function weatheredTint(x, y, z, tint = DEFAULT_TINT, strength = 1) {
  const grime = valueNoise3(x * 0.31 + 11.3, y * 0.23 + 5.1, z * 0.31 + 3.7);
  const rust = valueNoise3(x * 1.7 + 40.2, 9.5, z * 1.7 + 17.9);
  const shade = 1 - strength * (0.3 - 0.36 * grime);
  let red = tint[0] * shade;
  let green = tint[1] * shade;
  let blue = tint[2] * shade;
  if (rust > 0.68) {
    const rustAmount =
      Math.min(1, (rust - 0.68) / 0.3) *
      0.6 *
      strength *
      (0.35 + 0.65 * valueNoise3(x * 0.9, y * 0.45, z * 0.9));
    red *= 1 + 0.45 * rustAmount;
    green *= 1 - 0.3 * rustAmount;
    blue *= 1 - 0.6 * rustAmount;
  }
  SCRATCH_COLOR[0] = red;
  SCRATCH_COLOR[1] = green;
  SCRATCH_COLOR[2] = blue;
  return SCRATCH_COLOR;
}

const vertexColorMaterials = new WeakSet();

function vertexColorMaterial(env, name, options = {}) {
  const material = env.mats.get(name, {
    vertexColors: true,
    ...options,
  });
  vertexColorMaterials.add(material);
  return material;
}

/** 按材质收集几何体，最后一次性合并成少量 Mesh。 */
class GeometryBatch {
  constructor() {
    this.batches = new Map();
    this.triangleCount = 0;
    this.remap = null;
    this.zOffset = 0;
    this.minSize = 0;
  }

  add(material, geometry, tint) {
    if (!geometry) return;
    if (Array.isArray(geometry)) {
      for (const entry of geometry) this.add(material, entry, tint);
      return;
    }
    if (this.remap) {
      const remapped = this.remap(material, tint);
      if (!remapped) return;
      if (this.minSize) {
        geometry.computeBoundingBox();
        const bounds = geometry.boundingBox;
        if (
          Math.max(
            bounds.max.x - bounds.min.x,
            bounds.max.y - bounds.min.y,
            bounds.max.z - bounds.min.z,
          ) < this.minSize
        ) {
          return;
        }
      }
      material = remapped[0];
      tint = remapped[1];
      if (this.zOffset) geometry.translate(0, 0, this.zOffset);
    }
    if (vertexColorMaterials.has(material) && !geometry.attributes.color) {
      setVertexColors(geometry, (x, y, z) =>
        weatheredTint(x, y, z, tint || DEFAULT_TINT),
      );
    }
    let batch = this.batches.get(material.uuid);
    if (!batch) {
      batch = {
        mat: material,
        geos: [],
      };
      this.batches.set(material.uuid, batch);
    }
    batch.geos.push(geometry);
    this.triangleCount +=
      (geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3;
  }

  build({ cast = true, recv = true } = {}) {
    const group = new THREE.Group();
    for (const batch of this.batches.values()) {
      const merged = mergeGeometryList(batch.geos);
      const mesh = new THREE.Mesh(merged, batch.mat);
      const skipShadow = batch.mat.isMeshBasicMaterial || batch.mat.transparent;
      mesh.castShadow = cast && !skipShadow;
      mesh.receiveShadow = recv && !skipShadow;
      group.add(mesh);
    }
    this.batches.clear();
    return group;
  }
}

function boxBetween(minX, minY, minZ, maxX, maxY, maxZ, chamfer = 0) {
  const width = Math.abs(maxX - minX);
  const height = Math.abs(maxY - minY);
  const depth = Math.abs(maxZ - minZ);
  const geometry =
    chamfer > 0
      ? chamferedBoxGeometry(width, height, depth, chamfer)
      : boxGeometryWorldUv(width, height, depth);
  geometry.translate((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
  return geometry;
}

function cylinderAlong(
  radiusTop,
  radiusBottom,
  height,
  axis,
  x,
  y,
  z,
  segments = 12,
  openEnded = false,
) {
  const geometry = cylinderGeometryWorldUv(
    radiusTop,
    radiusBottom,
    height,
    segments,
    openEnded,
  );
  if (axis === "x") geometry.rotateZ(Math.PI / 2);
  else if (axis === "z") geometry.rotateX(Math.PI / 2);
  geometry.translate(x, y, z);
  return geometry;
}

function tubeBetween(start, end, radius = 0.03, radialSegments = 5, openEnded = false) {
  start = toVector3(start);
  end = toVector3(end);
  const direction = new THREE.Vector3().subVectors(end, start);
  const length = direction.length();
  if (length < 1e-5) return null;
  const geometry = cylinderGeometryWorldUv(
    radius,
    radius,
    length,
    radialSegments,
    !openEnded,
  );
  scratchQuaternion.setFromUnitVectors(UP_AXIS, direction.multiplyScalar(1 / length));
  scratchMatrix.compose(
    new THREE.Vector3().addVectors(start, end).multiplyScalar(0.5),
    scratchQuaternion,
    UNIT_SCALE,
  );
  geometry.applyMatrix4(scratchMatrix);
  return geometry;
}

function beamBetween(start, end, width = 0.3, depth = 0.3, chamfer = 0) {
  start = toVector3(start);
  end = toVector3(end);
  const direction = new THREE.Vector3().subVectors(end, start);
  const length = direction.length();
  direction.multiplyScalar(1 / length);
  const side = new THREE.Vector3().crossVectors(direction, UP_AXIS);
  if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
  else side.normalize();
  const cross = new THREE.Vector3().crossVectors(side, direction);
  const geometry =
    chamfer > 0
      ? chamferedBoxGeometry(width, length, depth, chamfer)
      : boxGeometryWorldUv(width, length, depth);
  scratchMatrix
    .makeBasis(side, direction, cross)
    .setPosition(
      (start.x + end.x) / 2,
      (start.y + end.y) / 2,
      (start.z + end.z) / 2,
    );
  geometry.applyMatrix4(scratchMatrix);
  return geometry;
}

function tubeChain(points, radius = 0.03, radialSegments = 5) {
  const segments = [];
  for (let index = 0; index < points.length - 1; index++) {
    const segment = tubeBetween(points[index], points[index + 1], radius, radialSegments);
    if (segment) segments.push(segment);
  }
  return segments;
}

function saggingPoints(start, end, sag = 1, segments = 10) {
  start = toVector3(start);
  end = toVector3(end);
  const points = [];
  for (let index = 0; index <= segments; index++) {
    const t = index / segments;
    const point = new THREE.Vector3().lerpVectors(start, end, t);
    point.y -= sag * 4 * t * (1 - t);
    points.push(point);
  }
  return points;
}

function planeAt(width, height, x, y, z, rotationY = 0, rotationX = 0) {
  const geometry = new THREE.PlaneGeometry(width, height);
  if (rotationX) geometry.rotateX(rotationX);
  if (rotationY) geometry.rotateY(rotationY);
  geometry.translate(x, y, z);
  return geometry;
}

function addRailings(
  batch,
  material,
  points,
  {
    h: height = 1.1,
    post: postSpacing = 2.2,
    r: railRadius = 0.022,
    tint,
    mid: addMidRail = true,
  } = {},
) {
  points = points.map(toVector3);
  for (let index = 0; index < points.length - 1; index++) {
    const from = points[index];
    const to = points[index + 1];
    const distance = from.distanceTo(to);
    const postCount = Math.max(1, Math.round(distance / postSpacing));
    for (let post = index === 0 ? 0 : 1; post <= postCount; post++) {
      const base = new THREE.Vector3().lerpVectors(from, to, post / postCount);
      batch.add(
        material,
        tubeBetween(base, vec3(base.x, base.y + height, base.z), railRadius, 4),
        tint,
      );
    }
    batch.add(
      material,
      tubeBetween(
        vec3(from.x, from.y + height, from.z),
        vec3(to.x, to.y + height, to.z),
        railRadius * 1.15,
        5,
      ),
      tint,
    );
    if (addMidRail) {
      batch.add(
        material,
        tubeBetween(
          vec3(from.x, from.y + height * 0.5, from.z),
          vec3(to.x, to.y + height * 0.5, to.z),
          railRadius * 0.9,
          4,
        ),
        tint,
      );
    }
  }
}

/** 闪烁灯具：把同一材质的灯罩合并成一张网格。 */
class LampBuilder {
  constructor() {
    this.timeUniform = { value: 0 };
    const material = new THREE.MeshBasicMaterial({
      vertexColors: true,
      fog: false,
    });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.timeUniform;
      shader.vertexShader =
        `attribute vec3 blink;
uniform float uTime;
varying float vBlink;
` +
        shader.vertexShader.replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
 float bph = fract(uTime / max(blink.x, 0.001) + blink.y);
 vBlink = blink.x <= 0.0 ? 1.0 : mix(0.02, 1.0, smoothstep(0.0, 0.06, bph) * (1.0 - smoothstep(blink.z, blink.z + 0.12, bph)));`,
        );
      shader.fragmentShader =
        `varying float vBlink;
` +
        shader.fragmentShader.replace(
          "#include <color_fragment>",
          `#include <color_fragment>
 diffuseColor.rgb *= vBlink;`,
        );
    };
    material.customProgramCacheKey = () => "saltline-blink";
    this.material = material;
    this.geometries = [];
  }

  add(geometry, color, period = 0, phase = 0, window = 0.5) {
    if (!geometry) return;
    const source = geometry.index ? geometry.toNonIndexed() : geometry;
    const count = source.attributes.position.count;
    const colors = new Float32Array(count * 3);
    const blink = new Float32Array(count * 3);
    for (let index = 0; index < count; index++) {
      colors[index * 3] = color[0];
      colors[index * 3 + 1] = color[1];
      colors[index * 3 + 2] = color[2];
      blink[index * 3] = period;
      blink[index * 3 + 1] = phase;
      blink[index * 3 + 2] = window;
    }
    const merged = new THREE.BufferGeometry();
    merged.setAttribute("position", source.attributes.position);
    merged.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    merged.setAttribute("blink", new THREE.BufferAttribute(blink, 3));
    this.geometries.push(merged);
  }

  build() {
    if (!this.geometries.length) return null;
    const mesh = new THREE.Mesh(
      mergeGeometries(this.geometries.splice(0), false),
      this.material,
    );
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    return mesh;
  }
}

const octahedronAt = (x, y, z, size = 0.12) => {
  const geometry = new THREE.OctahedronGeometry(size, 0);
  geometry.translate(x, y, z);
  return geometry;
};

const CRANE_RAIL_X_A = 18.5;
const CRANE_RAIL_X_B = 28.5;
const CRANE_RAIL_HALF_Z = 5.4;
const CRANE_WALKWAY_Y = 21.2;
const CRANE_TOP_Y = 22.8;
const CRANE_BEAM_HALF_Z = 1.8;
const CRANE_SPAN_X_MIN = 12;
const CRANE_SPAN_X_MAX = 62;
const CRANE_CABIN_X = 41;

const PAINT_GREY_TINT = [0.82, 0.95, 1.12];
const PANEL_GREY_TINT = [0.6, 0.72, 0.86];
const PAINT_YELLOW_TINT = [1, 0.95, 0.85];
const PAINT_WHITE_TINT = [0.95, 0.96, 0.97];

function buildCrane(env, lamps, options = {}) {
  const intoBatch = !!options.into;
  const zOffset = options.dz || 0;
  const batch = options.into || new GeometryBatch();
  const lampSink = intoBatch
    ? {
        add(geometry, color, period, phase, window) {
          geometry.translate(0, 0, zOffset);
          lamps.add(geometry, color, period, phase, window);
        },
      }
    : lamps;
  const paintGrey = vertexColorMaterial(env, "paint_grey");
  const paintYellow = vertexColorMaterial(env, "paint_yellow");
  const paintWhite = vertexColorMaterial(env, "paint_white");
  const paintRed = vertexColorMaterial(env, "paint_red");
  const steelGalv = env.mats.get("steel_galv");
  const steelDark = env.mats.get("steel_dark");
  const hazardStripes = env.mats.get("hazard_stripes");
  const glass = env.mats.get("glass");
  const emissiveLight = env.mats.emissive(16769716, 6);
  const add = (material, geometry, tint) => batch.add(material, geometry, tint);
  const colliders = [];

  if (intoBatch) {
    const tintTable = new Map([
      [paintGrey.uuid, [0.2, 0.25, 0.31]],
      [paintYellow.uuid, [0.72, 0.52, 0.12]],
      [paintWhite.uuid, [0.78, 0.78, 0.76]],
      [paintRed.uuid, [0.5, 0.14, 0.1]],
      [steelGalv.uuid, [0.5, 0.52, 0.54]],
      [steelDark.uuid, [0.1, 0.1, 0.11]],
      [hazardStripes.uuid, [0.7, 0.5, 0.1]],
    ]);
    const targetMaterial = options.mat;
    batch.remap = (material, tint) => {
      const mappedTint = tintTable.get(material.uuid);
      return mappedTint
        ? [
            targetMaterial,
            tint
              ? [
                  mappedTint[0] * tint[0],
                  mappedTint[1] * tint[1],
                  mappedTint[2] * tint[2],
                ]
              : mappedTint,
          ]
        : null;
    };
    batch.zOffset = zOffset;
    batch.minSize = 2.6;
  }

  function addCraneLeg(railX, centerZ) {
    const outward = railX < 23.5 ? 1 : -1;
    for (const wheelZ of [-1.12, 1.12]) {
      const wheelCenter = centerZ + wheelZ;
      add(
        paintYellow,
        boxBetween(
          railX - 0.3,
          0.36,
          wheelCenter - 0.98,
          railX + 0.3,
          0.84,
          wheelCenter + 0.98,
          0.04,
        ),
        PAINT_YELLOW_TINT,
      );
      for (const axleZ of [-0.56, 0.56]) {
        add(
          steelDark,
          cylinderAlong(0.33, 0.33, 0.14, "x", railX, 0.33, wheelCenter + axleZ, 16),
        );
        add(
          steelDark,
          cylinderAlong(
            0.37,
            0.37,
            0.025,
            "x",
            railX - 0.085,
            0.33,
            wheelCenter + axleZ,
            16,
          ),
        );
        add(
          steelDark,
          cylinderAlong(
            0.37,
            0.37,
            0.025,
            "x",
            railX + 0.085,
            0.33,
            wheelCenter + axleZ,
            16,
          ),
        );
        add(
          steelGalv,
          cylinderAlong(0.11, 0.11, 0.7, "x", railX, 0.33, wheelCenter + axleZ, 8),
        );
      }
      add(
        steelDark,
        cylinderAlong(0.16, 0.16, 0.5, "z", railX + outward * 0.5, 0.6, wheelCenter, 10),
      );
      add(
        paintYellow,
        boxBetween(
          railX + outward * 0.3,
          0.42,
          wheelCenter - 0.56 - 0.16,
          railX + outward * 0.62,
          0.8,
          wheelCenter - 0.3,
          0.03,
        ),
        PAINT_YELLOW_TINT,
      );
    }
    add(steelDark, boxBetween(railX - 0.2, 0.1, centerZ - 0.22, railX + 0.2, 0.9, centerZ + 0.22, 0.03));
    add(
      paintGrey,
      boxBetween(railX - 0.34, 0.9, centerZ - 1.8, railX + 0.34, 1.42, centerZ + 1.8, 0.05),
      PAINT_GREY_TINT,
    );
    for (const pinZ of [-1.12, 0, 1.12]) {
      add(
        steelGalv,
        cylinderAlong(0.14, 0.14, 0.8, "x", railX, pinZ ? 1.08 : 1.22, centerZ + pinZ, 10),
      );
    }
    add(
      paintGrey,
      boxBetween(railX - 0.54, 1.42, centerZ - 0.54, railX + 0.54, 1.6, centerZ + 0.54, 0.03),
      PANEL_GREY_TINT,
    );
    for (const side of [-1, 1]) {
      const sideZ = centerZ + side * 2.1;
      add(
        paintYellow,
        boxBetween(railX - 0.16, 0.44, sideZ - 0.12, railX + 0.16, 0.8, sideZ + 0.12, 0.02),
        PAINT_YELLOW_TINT,
      );
      add(
        steelGalv,
        cylinderAlong(0.08, 0.08, 0.34, "z", railX, 0.62, sideZ + side * 0.28, 8),
      );
      add(
        steelDark,
        cylinderAlong(0.17, 0.15, 0.12, "z", railX, 0.62, sideZ + side * 0.5, 12),
      );
      add(
        hazardStripes,
        boxBetween(railX - 0.28, 0.04, sideZ + side * 0.13, railX + 0.28, 0.4, sideZ + side * 0.16),
      );
    }
    colliders.push({
      min: [railX - 0.5, 0, centerZ - 2.7],
      max: [railX + 0.5, 1.5, centerZ + 2.7],
    });
    colliders.push({
      min: [railX - 0.62, 0, centerZ - 0.62],
      max: [railX + 0.62, 24, centerZ + 0.62],
    });
  }

  const legHeights = [3.6, 7.6, 11.2, 12.5, 13.5, 17.2, 20.6, 23.8];
  for (const railX of [CRANE_RAIL_X_A, CRANE_RAIL_X_B]) {
    for (const centerZ of [-CRANE_RAIL_HALF_Z, CRANE_RAIL_HALF_Z]) {
      addCraneLeg(railX, centerZ);
      add(
        hazardStripes,
        boxBetween(railX - 0.6, 1.6, centerZ - 0.6, railX + 0.6, 3.6, centerZ + 0.6, 0.04),
      );
      for (let level = 0; level < legHeights.length - 1; level++) {
        add(
          paintGrey,
          boxBetween(
            railX - 0.6,
            legHeights[level],
            centerZ - 0.6,
            railX + 0.6,
            legHeights[level + 1],
            centerZ + 0.6,
            0.05,
          ),
          PAINT_GREY_TINT,
        );
        if (level === 0 || level === 1 || level === 5) {
          add(
            paintGrey,
            boxBetween(
              railX - 0.64,
              legHeights[level] - 0.05,
              centerZ - 0.64,
              railX + 0.64,
              legHeights[level] + 0.05,
              centerZ + 0.64,
            ),
            PANEL_GREY_TINT,
          );
        }
      }
    }
  }

  const voltageDecal = env.mats.decal("hazard_voltage");
  for (const z of [-CRANE_RAIL_HALF_Z, CRANE_RAIL_HALF_Z]) {
    const railX = CRANE_RAIL_X_A - 0.6;
    add(
      paintWhite,
      boxBetween(railX - 0.035, 1.72, z - 0.36, railX, 3.48, z + 0.36, 0.012),
      [0.62, 0.66, 0.7],
    );
    add(steelDark, boxBetween(railX - 0.05, 1.66, z - 0.42, railX - 0.005, 1.72, z + 0.42));
    add(steelDark, boxBetween(railX - 0.05, 3.48, z - 0.42, railX - 0.005, 3.54, z + 0.42));
    add(steelDark, boxBetween(railX - 0.05, 1.66, z - 0.42, railX - 0.005, 3.54, z - 0.36));
    add(steelDark, boxBetween(railX - 0.05, 1.66, z + 0.36, railX - 0.005, 3.54, z + 0.42));
    add(
      steelGalv,
      tubeBetween([railX - 0.08, 2.45, z + 0.26], [railX - 0.08, 2.75, z + 0.26], 0.014, 5),
    );
    for (const y of [2, 3.2]) {
      add(steelDark, boxBetween(railX - 0.06, y - 0.07, z - 0.37, railX - 0.03, y + 0.07, z - 0.33));
    }
    add(steelGalv, boxBetween(railX - 0.3, 1.5, z - 0.4, railX, 1.56, z + 0.4));
    add(steelGalv, boxBetween(railX - 0.3, 1, z - 0.4, railX - 0.02, 1.05, z + 0.4));
    add(voltageDecal.material, planeAt(0.3, 0.3, railX - 0.04, 3.1, z, -Math.PI / 2));
  }

  for (const railX of [CRANE_RAIL_X_A, CRANE_RAIL_X_B]) {
    add(
      paintGrey,
      boxBetween(
        railX - 0.45,
        3.6,
        -CRANE_RAIL_HALF_Z + 0.6,
        railX + 0.45,
        4.6,
        CRANE_RAIL_HALF_Z - 0.6,
        0.05,
      ),
      PAINT_GREY_TINT,
    );
    for (const z of [-2.4, 0, 2.4]) {
      add(paintGrey, boxBetween(railX - 0.48, 3.58, z - 0.03, railX + 0.48, 4.62, z + 0.03), PANEL_GREY_TINT);
    }
  }

  add(
    paintYellow,
    cylinderAlong(1.15, 1.15, 0.06, "x", CRANE_RAIL_X_A - 0.62, 5.85, -2.2, 24),
    PAINT_YELLOW_TINT,
  );
  add(
    paintYellow,
    cylinderAlong(1.15, 1.15, 0.06, "x", CRANE_RAIL_X_A - 1.02, 5.85, -2.2, 24),
    PAINT_YELLOW_TINT,
  );
  add(steelDark, cylinderAlong(0.7, 0.7, 0.36, "x", CRANE_RAIL_X_A - 0.82, 5.85, -2.2, 20));
  add(steelGalv, cylinderAlong(0.12, 0.12, 0.9, "x", CRANE_RAIL_X_A - 0.6, 5.85, -2.2, 8));
  add(
    paintGrey,
    boxBetween(CRANE_RAIL_X_A - 0.5, 4.6, -2.5, CRANE_RAIL_X_A + 0.3, 5.9, -1.9, 0.03),
    PANEL_GREY_TINT,
  );
  add(
    steelDark,
    tubeBetween(
      [CRANE_RAIL_X_A - 0.82, 4.75, -2.2 + 1],
      [CRANE_RAIL_X_A - 0.82, 0.02, -1.2 + 0.3],
      0.035,
      6,
    ),
  );
  add(steelGalv, boxBetween(CRANE_RAIL_X_A - 1, 0, -1.15, CRANE_RAIL_X_A - 0.64, 0.5, -0.65, 0.02));
  colliders.push({
    min: [CRANE_RAIL_X_A - 1, 0, -1.15],
    max: [CRANE_RAIL_X_A - 0.64, 0.5, -0.65],
  });
  add(
    paintWhite,
    boxBetween(CRANE_RAIL_X_A - 0.42, 4.6, 1, CRANE_RAIL_X_A + 0.42, 6.3, 3.6, 0.03),
    PAINT_WHITE_TINT,
  );
  for (const z of [1.65, 2.3, 2.95]) {
    add(steelDark, boxBetween(CRANE_RAIL_X_A - 0.44, 4.7, z - 0.01, CRANE_RAIL_X_A - 0.42, 6.2, z + 0.01));
  }
  add(steelGalv, boxBetween(CRANE_RAIL_X_A - 0.47, 5.6, 1.2, CRANE_RAIL_X_A - 0.42, 6.1, 1.55));

  for (const z of [-CRANE_RAIL_HALF_Z, CRANE_RAIL_HALF_Z]) {
    add(
      paintGrey,
      boxBetween(
        CRANE_RAIL_X_A + 0.6,
        12.5,
        z - 0.45,
        CRANE_RAIL_X_B - 0.6,
        13.5,
        z + 0.45,
        0.05,
      ),
      PAINT_GREY_TINT,
    );
    for (const x of [21, 23.5, 26]) {
      add(paintGrey, boxBetween(x - 0.03, 12.48, z - 0.48, x + 0.03, 13.52, z + 0.48), PANEL_GREY_TINT);
    }
    const side = Math.sign(z);
    add(
      paintGrey,
      beamBetween([CRANE_RAIL_X_A + 0.5, 9.6, z], [CRANE_RAIL_X_A + 3.4, 12.6, z], 0.4, 0.4, 0.03),
      PAINT_GREY_TINT,
    );
    add(
      paintGrey,
      beamBetween([CRANE_RAIL_X_B - 0.5, 9.6, z], [CRANE_RAIL_X_B - 3.4, 12.6, z], 0.4, 0.4, 0.03),
      PAINT_GREY_TINT,
    );
    for (const x of [CRANE_RAIL_X_A, CRANE_RAIL_X_B]) {
      add(
        paintGrey,
        beamBetween([x, 9.6, z - side * 0.5], [x, 12.6, z - side * 3.4], 0.4, 0.4, 0.03),
        PAINT_GREY_TINT,
      );
    }
    add(
      paintGrey,
      tubeBetween([CRANE_RAIL_X_B - 0.4, 13.7, z], [CRANE_RAIL_X_A + 0.4, 22.7, z], 0.2, 10),
      PAINT_GREY_TINT,
    );
    add(
      paintGrey,
      tubeBetween([CRANE_RAIL_X_A + 0.4, 13.7, z], [CRANE_RAIL_X_B - 0.4, 22.7, z], 0.2, 10),
      PAINT_GREY_TINT,
    );
    add(
      paintGrey,
      boxBetween(23.5 - 0.5, 17.7, z - 0.24, 23.5 + 0.5, 18.7, z + 0.24, 0.03),
      PANEL_GREY_TINT,
    );
    add(
      paintGrey,
      boxBetween(CRANE_RAIL_X_A + 0.6, 22.95, z - 0.35, CRANE_RAIL_X_B - 0.6, 23.7, z + 0.35, 0.04),
      PAINT_GREY_TINT,
    );
  }

  for (const railX of [CRANE_RAIL_X_A, CRANE_RAIL_X_B]) {
    add(
      paintGrey,
      boxBetween(
        railX - 0.45,
        12.5,
        -CRANE_RAIL_HALF_Z + 0.6,
        railX + 0.45,
        13.5,
        CRANE_RAIL_HALF_Z - 0.6,
        0.05,
      ),
      PAINT_GREY_TINT,
    );
    add(
      paintGrey,
      boxBetween(
        railX - 0.45,
        22.8,
        -CRANE_RAIL_HALF_Z + 0.6,
        railX + 0.45,
        23.8,
        CRANE_RAIL_HALF_Z - 0.6,
        0.05,
      ),
      PAINT_GREY_TINT,
    );
    for (const side of [-1, 1]) {
      add(
        paintGrey,
        beamBetween(
          [railX, 20.2, side * (CRANE_RAIL_HALF_Z - 0.5)],
          [railX, 22.8, side * (CRANE_BEAM_HALF_Z + 1.2)],
          0.36,
          0.36,
          0.03,
        ),
        PAINT_GREY_TINT,
      );
    }
  }

  add(
    steelGalv,
    boxBetween(CRANE_RAIL_X_A + 0.9, 13.5, 4.05, CRANE_RAIL_X_B - 0.9, 13.55, 4.95),
  );
  addRailings(
    batch,
    paintYellow,
    [
      [CRANE_RAIL_X_A + 0.9, 13.55, 4.08],
      [CRANE_RAIL_X_B - 0.9, 13.55, 4.08],
    ],
    { tint: PAINT_YELLOW_TINT },
  );
  add(
    steelGalv,
    boxBetween(CRANE_RAIL_X_A + 0.45, 13.45, -4.6, CRANE_RAIL_X_A + 1.25, 13.5, 4.05),
  );
  addRailings(
    batch,
    paintYellow,
    [
      [CRANE_RAIL_X_A + 1.22, 13.5, -4.6],
      [CRANE_RAIL_X_A + 1.22, 13.5, 4.05],
    ],
    { tint: PAINT_YELLOW_TINT },
  );

  const boomEndX = CRANE_RAIL_X_B + 1.3;
  for (const side of [-1, 1]) {
    const railZ = side * CRANE_BEAM_HALF_Z;
    const boomStations = [
      CRANE_SPAN_X_MIN,
      15.4,
      CRANE_RAIL_X_A,
      22,
      25.2,
      CRANE_RAIL_X_B,
      boomEndX - 0.15,
      boomEndX + 0.15,
      34.6,
      39.2,
      43.8,
      48.4,
      53,
      57.6,
      CRANE_SPAN_X_MAX,
    ];
    for (let index = 0; index < boomStations.length - 1; index++) {
      if (index === 6) continue;
      add(
        paintGrey,
        boxBetween(
          boomStations[index],
          CRANE_WALKWAY_Y,
          railZ - 0.45,
          boomStations[index + 1],
          CRANE_TOP_Y,
          railZ + 0.45,
          0.05,
        ),
        PAINT_GREY_TINT,
      );
      if (index > 0 && index !== 7) {
        add(
          paintGrey,
          boxBetween(
            boomStations[index] - 0.035,
            CRANE_WALKWAY_Y - 0.05,
            railZ - 0.5,
            boomStations[index] + 0.035,
            CRANE_TOP_Y + 0.05,
            railZ + 0.5,
          ),
          PANEL_GREY_TINT,
        );
      }
    }
    add(
      paintGrey,
      boxBetween(
        boomEndX - 0.7,
        CRANE_TOP_Y - 0.1,
        railZ - 0.52,
        boomEndX + 0.7,
        CRANE_TOP_Y + 0.55,
        railZ - 0.4,
        0.03,
      ),
      PANEL_GREY_TINT,
    );
    add(
      paintGrey,
      boxBetween(
        boomEndX - 0.7,
        CRANE_TOP_Y - 0.1,
        railZ + 0.4,
        boomEndX + 0.7,
        CRANE_TOP_Y + 0.55,
        railZ + 0.52,
        0.03,
      ),
      PANEL_GREY_TINT,
    );
    add(
      steelGalv,
      cylinderAlong(0.16, 0.16, 1.2, "z", boomEndX, CRANE_TOP_Y + 0.22, railZ, 12),
    );
    add(
      steelDark,
      boxBetween(
        CRANE_SPAN_X_MIN + 0.3,
        CRANE_TOP_Y,
        railZ - side * 0.32 - 0.05,
        CRANE_SPAN_X_MAX - 0.3,
        CRANE_TOP_Y + 0.09,
        railZ - side * 0.32 + 0.05,
      ),
    );
    const outerRailZ = railZ + side * 0.45;
    const innerRailZ = railZ + side * 1.35;
    add(
      steelGalv,
      boxBetween(
        CRANE_SPAN_X_MIN + 0.2,
        21.86,
        Math.min(outerRailZ, innerRailZ),
        CRANE_SPAN_X_MAX - 0.2,
        21.9,
        Math.max(outerRailZ, innerRailZ),
      ),
    );
    for (let x = CRANE_SPAN_X_MIN + 0.6; x < CRANE_SPAN_X_MAX; x += 2.45) {
      add(paintGrey, beamBetween([x, 21.84, outerRailZ], [x, 21.3, outerRailZ], 0.07, 0.07), PANEL_GREY_TINT);
      add(paintGrey, beamBetween([x, 21.82, innerRailZ], [x, 21.36, outerRailZ], 0.06, 0.08), PANEL_GREY_TINT);
    }
    addRailings(
      batch,
      paintYellow,
      [
        [CRANE_SPAN_X_MIN + 0.2, 21.9, innerRailZ - side * 0.03],
        [CRANE_SPAN_X_MAX - 0.2, 21.9, innerRailZ - side * 0.03],
      ],
      { post: 2.45, tint: PAINT_YELLOW_TINT },
    );
    add(
      paintYellow,
      boxBetween(
        CRANE_SPAN_X_MIN + 0.2,
        21.9,
        innerRailZ - side * 0.03 - 0.008,
        CRANE_SPAN_X_MAX - 0.2,
        22.02,
        innerRailZ - side * 0.03 + 0.008,
      ),
      PAINT_YELLOW_TINT,
    );
    for (const x of [44, 58]) {
      add(
        paintGrey,
        boxBetween(x - 0.18, CRANE_TOP_Y, railZ - 0.2, x + 0.18, CRANE_TOP_Y + 1.5, railZ + 0.2, 0.03),
        PAINT_GREY_TINT,
      );
    }
  }

  for (const x of [44, 58]) {
    add(
      paintGrey,
      boxBetween(
        x - 0.2,
        CRANE_TOP_Y + 1.2,
        -CRANE_BEAM_HALF_Z - 0.3,
        x + 0.2,
        CRANE_TOP_Y + 1.6,
        CRANE_BEAM_HALF_Z + 0.3,
        0.04,
      ),
      PAINT_GREY_TINT,
    );
  }
  for (const x of [CRANE_SPAN_X_MIN + 0.25, CRANE_SPAN_X_MAX - 0.25]) {
    add(
      paintGrey,
      boxBetween(
        x - 0.25,
        CRANE_WALKWAY_Y + 0.1,
        -CRANE_BEAM_HALF_Z + 0.45,
        x + 0.25,
        CRANE_TOP_Y - 0.1,
        CRANE_BEAM_HALF_Z - 0.45,
        0.05,
      ),
      PAINT_GREY_TINT,
    );
    const lightDirection = x < 30 ? 1 : -1;
    for (const z of [-0.8, 0.8]) {
      add(
        steelDark,
        cylinderAlong(0.14, 0.14, 0.4, "x", x + lightDirection * 0.45, 22, z, 10),
      );
    }
  }

  add(
    steelGalv,
    boxBetween(
      CRANE_SPAN_X_MAX - 0.1,
      21.86,
      -CRANE_BEAM_HALF_Z - 1.35,
      CRANE_SPAN_X_MAX + 0.9,
      21.9,
      CRANE_BEAM_HALF_Z + 1.35,
    ),
  );
  addRailings(
    batch,
    paintYellow,
    [
      [CRANE_SPAN_X_MAX - 0.1, 21.9, -CRANE_BEAM_HALF_Z - 1.32],
      [CRANE_SPAN_X_MAX + 0.87, 21.9, -CRANE_BEAM_HALF_Z - 1.32],
      [CRANE_SPAN_X_MAX + 0.87, 21.9, CRANE_BEAM_HALF_Z + 1.32],
      [CRANE_SPAN_X_MAX - 0.1, 21.9, CRANE_BEAM_HALF_Z + 1.32],
    ],
    { post: 1.4, tint: PAINT_YELLOW_TINT },
  );
  add(
    steelGalv,
    tubeBetween([CRANE_SPAN_X_MAX + 0.6, 21.9, 0], [CRANE_SPAN_X_MAX + 0.6, 25.2, 0], 0.035, 6),
  );
  add(
    steelGalv,
    tubeBetween(
      [CRANE_SPAN_X_MAX + 0.6, 24.8, -0.45],
      [CRANE_SPAN_X_MAX + 0.6, 24.8, 0.45],
      0.015,
      4,
    ),
  );
  lampSink.add(
    octahedronAt(CRANE_SPAN_X_MAX + 0.6, 25.32, 0, 0.13),
    [9, 0.5, 0.25],
    2.6,
    0.5,
    0.45,
  );
  add(
    steelDark,
    cylinderAlong(0.1, 0.12, 0.1, "y", CRANE_SPAN_X_MAX + 0.6, 25.2, 0, 8),
  );

  const apexX = 27.6;
  const apexY = 30;
  const apexHalfZ = 1.5;
  for (const side of [-1, 1]) {
    add(
      paintGrey,
      beamBetween(
        [CRANE_RAIL_X_B, 23.8, side * CRANE_RAIL_HALF_Z],
        [apexX, apexY, side * apexHalfZ],
        0.55,
        0.55,
        0.04,
      ),
      PAINT_GREY_TINT,
    );
    add(
      paintGrey,
      beamBetween(
        [CRANE_RAIL_X_A, 23.8, side * CRANE_RAIL_HALF_Z],
        [apexX, apexY, side * apexHalfZ],
        0.5,
        0.5,
        0.04,
      ),
      PAINT_GREY_TINT,
    );
    for (const [anchorX, cableRadius] of [
      [44, 0.1],
      [58, 0.1],
    ]) {
      const apexPoint = vec3(apexX + 0.3, apexY, side * apexHalfZ);
      const boomPoint = vec3(anchorX, CRANE_TOP_Y + 1.45, side * CRANE_BEAM_HALF_Z);
      add(paintGrey, tubeBetween(apexPoint, boomPoint, cableRadius, 8), PAINT_GREY_TINT);
      const cableMid = apexPoint.clone().lerp(boomPoint, 0.5);
      add(
        paintGrey,
        boxBetween(
          cableMid.x - 0.3,
          cableMid.y - 0.16,
          cableMid.z - 0.14,
          cableMid.x + 0.3,
          cableMid.y + 0.16,
          cableMid.z + 0.14,
          0.03,
        ),
        PANEL_GREY_TINT,
      );
    }
    add(
      steelDark,
      tubeBetween(
        [apexX + 0.2, apexY + 0.35, side * 0.9],
        [50, CRANE_TOP_Y + 0.2, side * 1],
        0.022,
        5,
      ),
    );
    add(
      steelDark,
      cylinderAlong(0.5, 0.5, 0.18, "z", apexX, apexY + 0.25, side * 0.9, 16),
    );
  }
  add(
    paintGrey,
    boxBetween(apexX - 0.45, apexY - 0.35, -apexHalfZ - 0.5, apexX + 0.45, apexY + 0.3, apexHalfZ + 0.5, 0.05),
    PAINT_GREY_TINT,
  );

  {
    const edgeFromRailB = (progress, sideSign) =>
      vec3(
        CRANE_RAIL_X_B + (apexX - CRANE_RAIL_X_B) * progress,
        23.8 + (apexY - 23.8) * progress,
        sideSign * (CRANE_RAIL_HALF_Z + (apexHalfZ - CRANE_RAIL_HALF_Z) * progress),
      );
    const edgeFromRailA = (progress, sideSign) =>
      vec3(
        CRANE_RAIL_X_A + (apexX - CRANE_RAIL_X_A) * progress,
        23.8 + (apexY - 23.8) * progress,
        sideSign * (CRANE_RAIL_HALF_Z + (apexHalfZ - CRANE_RAIL_HALF_Z) * progress),
      );
    add(
      paintGrey,
      beamBetween(edgeFromRailB(0.5, -1), edgeFromRailB(0.5, 1), 0.3, 0.3, 0.02),
      PAINT_GREY_TINT,
    );
    add(
      paintGrey,
      beamBetween(edgeFromRailA(0.55, -1), edgeFromRailA(0.55, 1), 0.3, 0.3, 0.02),
      PAINT_GREY_TINT,
    );
    add(
      paintGrey,
      tubeBetween(edgeFromRailA(0.55, -1), edgeFromRailB(0.5, -1), 0.09, 6),
      PAINT_GREY_TINT,
    );
    add(
      paintGrey,
      tubeBetween(edgeFromRailA(0.55, 1), edgeFromRailB(0.5, 1), 0.09, 6),
      PAINT_GREY_TINT,
    );
    const ladderStart = edgeFromRailB(0.02, 1);
    const ladderEnd = edgeFromRailB(0.97, 1);
    for (const zOffset of [-0.22, 0.22]) {
      add(
        steelGalv,
        tubeBetween(
          [ladderStart.x - 0.42, ladderStart.y, ladderStart.z + zOffset],
          [ladderEnd.x - 0.42, ladderEnd.y, ladderEnd.z + zOffset],
          0.02,
          4,
        ),
      );
    }
    for (let t = 0.03; t < 1; t += 0.045) {
      const rung = ladderStart.clone().lerp(ladderEnd, t);
      add(
        steelGalv,
        tubeBetween([rung.x - 0.42, rung.y, rung.z - 0.22], [rung.x - 0.42, rung.y, rung.z + 0.22], 0.012, 4),
      );
    }
  }

  add(
    paintGrey,
    boxBetween(CRANE_SPAN_X_MIN + 0.05, CRANE_TOP_Y, -3.6, CRANE_SPAN_X_MIN + 0.55, CRANE_TOP_Y + 0.4, 3.6, 0.04),
    PAINT_GREY_TINT,
  );
  for (const side of [-1, 1]) {
    add(
      paintGrey,
      boxBetween(
        CRANE_SPAN_X_MIN + 0.08,
        CRANE_TOP_Y + 0.4,
        side * 3.3 - 0.2,
        CRANE_SPAN_X_MIN + 0.52,
        CRANE_TOP_Y + 1,
        side * 3.3 + 0.2,
        0.03,
      ),
      PANEL_GREY_TINT,
    );
    add(
      paintGrey,
      tubeBetween(
        [apexX - 0.3, apexY, side * apexHalfZ],
        [CRANE_SPAN_X_MIN + 0.3, CRANE_TOP_Y + 0.8, side * 3.3],
        0.1,
        8,
      ),
      PAINT_GREY_TINT,
    );
    add(
      steelGalv,
      cylinderAlong(0.12, 0.12, 0.6, "z", CRANE_SPAN_X_MIN + 0.3, CRANE_TOP_Y + 0.8, side * 3.3, 10),
    );
  }
  add(
    steelGalv,
    boxBetween(apexX - 1, apexY + 0.3, -apexHalfZ - 0.6, apexX + 1, apexY + 0.34, apexHalfZ + 0.6),
  );
  addRailings(
    batch,
    paintYellow,
    [
      [apexX - 0.98, apexY + 0.34, -apexHalfZ - 0.58],
      [apexX + 0.98, apexY + 0.34, -apexHalfZ - 0.58],
      [apexX + 0.98, apexY + 0.34, apexHalfZ + 0.58],
      [apexX - 0.98, apexY + 0.34, apexHalfZ + 0.58],
      [apexX - 0.98, apexY + 0.34, -apexHalfZ - 0.58],
    ],
    { post: 1.2, tint: PAINT_YELLOW_TINT },
  );
  add(steelGalv, tubeBetween([apexX, apexY + 0.34, 0], [apexX, apexY + 2, 0], 0.045, 6));
  add(steelGalv, tubeBetween([apexX, apexY + 2, 0], [apexX, apexY + 3.6, 0], 0.016, 4));
  add(
    steelGalv,
    tubeBetween([apexX - 0.5, apexY + 1.5, 0], [apexX + 0.5, apexY + 1.5, 0], 0.018, 4),
  );
  for (const offset of [-0.5, 0.5]) {
    add(steelDark, cylinderAlong(0.1, 0.12, 0.1, "y", apexX + offset, apexY + 1.56, 0, 8));
    lampSink.add(octahedronAt(apexX + offset, apexY + 1.72, 0, 0.15), [10, 0.5, 0.25], 2.6, 0, 0.45);
  }

  const houseMinX = 20.4;
  const houseMaxX = 27.9;
  const houseBaseY = CRANE_TOP_Y;
  const houseTopY = 26;
  const houseHalfZ = 2.9;
  add(
    paintWhite,
    boxBetween(houseMinX, houseBaseY, -houseHalfZ, houseMaxX, houseTopY, houseHalfZ, 0.06),
    PAINT_WHITE_TINT,
  );
  add(
    paintGrey,
    boxBetween(
      houseMinX - 0.15,
      houseBaseY - 0.12,
      -houseHalfZ - 0.15,
      houseMaxX + 0.15,
      houseBaseY + 0.1,
      houseHalfZ + 0.15,
      0.03,
    ),
    PANEL_GREY_TINT,
  );
  add(
    steelGalv,
    boxBetween(
      houseMinX - 0.2,
      houseTopY,
      -houseHalfZ - 0.2,
      houseMaxX + 0.2,
      houseTopY + 0.12,
      houseHalfZ + 0.2,
      0.03,
    ),
  );
  for (let x = houseMinX + 1.3; x < houseMaxX; x += 1.3) {
    for (const side of [-1, 1]) {
      add(
        paintWhite,
        boxBetween(
          x - 0.02,
          houseBaseY + 0.1,
          side * houseHalfZ - 0.015,
          x + 0.02,
          houseTopY,
          side * houseHalfZ + 0.015,
        ),
        [0.7, 0.72, 0.74],
      );
    }
  }

  function addLouver(x, y, z, panelWidth, panelHeight, yaw) {
    const parts = [boxBetween(-panelWidth / 2, -panelHeight / 2, 0, panelWidth / 2, panelHeight / 2, 0.02)];
    const slatCount = Math.round(panelHeight / 0.12);
    for (let slat = 0; slat < slatCount; slat++) {
      const blade = boxBetween(-panelWidth / 2 + 0.03, -0.012, 0, panelWidth / 2 - 0.03, 0.012, 0.11);
      blade.rotateX(0.7);
      blade.translate(0, -panelHeight / 2 + (slat + 0.5) * (panelHeight / slatCount), 0.03);
      parts.push(blade);
    }
    for (const part of parts) {
      part.rotateY(yaw);
      part.translate(x, y, z);
    }
    add(steelDark, parts.shift());
    add(steelGalv, parts);
  }

  for (const side of [-1, 1]) {
    for (const x of [houseMinX + 1.4, houseMinX + 3.9, houseMinX + 6.1]) {
      addLouver(x, 24.5, side * (houseHalfZ + 0.005), 1.5, 1.3, side > 0 ? 0 : Math.PI);
    }
  }
  addLouver(houseMinX - 0.005, 23.75, -1.9, 1.4, 1.1, -Math.PI / 2);
  add(
    paintWhite,
    boxBetween(houseMinX - 0.03, houseBaseY + 0.15, 0.8, houseMinX, houseBaseY + 2.15, 1.7, 0.01),
    [0.6, 0.64, 0.68],
  );
  add(
    steelGalv,
    tubeBetween(
      [houseMinX - 0.06, houseBaseY + 1, 1.55],
      [houseMinX - 0.06, houseBaseY + 1.3, 1.55],
      0.014,
      5,
    ),
  );
  add(steelGalv, boxBetween(houseMinX - 0.9, houseBaseY + 0.05, 0.3, houseMinX, houseBaseY + 0.1, 2.2));
  addRailings(
    batch,
    paintYellow,
    [
      [houseMinX, houseBaseY + 0.1, 0.32],
      [houseMinX - 0.88, houseBaseY + 0.1, 0.32],
      [houseMinX - 0.88, houseBaseY + 0.1, 2.18],
      [houseMinX, houseBaseY + 0.1, 2.18],
    ],
    { post: 1, tint: PAINT_YELLOW_TINT },
  );

  const logoDecal = env.mats.decal("logo_a");
  add(
    logoDecal.material,
    planeAt(
      1.1 * Math.min(3, logoDecal.aspect || 1),
      1.1,
      houseMinX - 0.012,
      25.2,
      0,
      -Math.PI / 2,
    ),
  );
  addRailings(
    batch,
    paintYellow,
    [
      [houseMinX, houseTopY + 0.12, -houseHalfZ],
      [houseMaxX, houseTopY + 0.12, -houseHalfZ],
      [houseMaxX, houseTopY + 0.12, houseHalfZ],
      [houseMinX, houseTopY + 0.12, houseHalfZ],
      [houseMinX, houseTopY + 0.12, -houseHalfZ],
    ],
    { post: 1.95, tint: PAINT_YELLOW_TINT },
  );
  for (const x of [houseMinX + 1.9, houseMinX + 5.6]) {
    add(steelGalv, cylinderAlong(0.28, 0.28, 0.5, "y", x, houseTopY + 0.37, -1.2, 10));
    add(steelGalv, cylinderAlong(0.1, 0.5, 0.22, "y", x, houseTopY + 0.72, -1.2, 10));
  }
  add(
    steelDark,
    cylinderAlong(0.13, 0.13, 1.6, "y", houseMinX + 3.7, houseTopY + 0.9, 1.9, 8),
  );
  add(
    steelDark,
    cylinderAlong(0.2, 0.14, 0.2, "y", houseMinX + 3.7, houseTopY + 1.75, 1.9, 8),
  );
  add(
    paintWhite,
    boxBetween(
      houseMinX + 5.4,
      houseTopY + 0.12,
      0.4,
      houseMinX + 6.7,
      houseTopY + 0.85,
      1.8,
      0.03,
    ),
    [0.7, 0.72, 0.75],
  );
  add(
    steelGalv,
    tubeBetween(
      [houseMinX + 0.3, houseTopY + 0.12, 2.5],
      [houseMinX + 0.3, houseTopY + 1.9, 2.5],
      0.03,
      5,
    ),
  );
  lampSink.add(
    octahedronAt(houseMinX + 0.3, houseTopY + 2.02, 2.5, 0.13),
    [9, 0.5, 0.25],
    2.6,
    0.25,
    0.45,
  );

  const stairZNear = 6.15;
  const stairZMid = 6.97;
  const stairZFar = 7.8;
  const stairLeftX = [19.4, 20.6];
  const stairRightX = [26.4, 27.6];

  function addStairRun(startX, startY, endX, endY, zNear, zFar) {
    const rise = endY - startY;
    const rungCount = Math.max(2, Math.round(rise / 0.21));
    for (const z of [zNear + 0.03, zFar - 0.03]) {
      add(steelGalv, beamBetween([startX, startY - 0.12, z], [endX, endY - 0.12, z], 0.05, 0.24));
      add(
        paintYellow,
        tubeBetween([startX, startY + 1, z], [endX, endY + 1, z], 0.024, 5),
        PAINT_YELLOW_TINT,
      );
      add(
        paintYellow,
        tubeBetween([startX, startY + 0.5, z], [endX, endY + 0.5, z], 0.018, 4),
        PAINT_YELLOW_TINT,
      );
      for (let post = 0; post <= 4; post++) {
        const t = post / 4;
        const postX = startX + (endX - startX) * t;
        const postY = startY + rise * t;
        add(
          paintYellow,
          tubeBetween([postX, postY - 0.05, z], [postX, postY + 1, z], 0.02, 4),
          PAINT_YELLOW_TINT,
        );
      }
    }
    for (let rung = 1; rung <= rungCount; rung++) {
      const t = (rung - 0.5) / rungCount;
      const rungX = startX + (endX - startX) * t;
      const rungY = startY + rise * (rung / rungCount);
      add(
        steelGalv,
        boxBetween(rungX - 0.13, rungY - 0.03, zNear + 0.06, rungX + 0.13, rungY, zFar - 0.06),
      );
    }
  }

  function addLanding(startX, endX, y, direction) {
    add(steelGalv, boxBetween(startX, y - 0.05, stairZNear, endX, y, stairZFar));
    add(steelGalv, boxBetween(startX, y - 0.2, stairZNear, endX, y - 0.05, stairZNear + 0.06));
    add(steelGalv, boxBetween(startX, y - 0.2, stairZFar - 0.06, endX, y - 0.05, stairZFar));
    const railNearX = direction > 0 ? endX - 0.03 : startX + 0.03;
    const railFarX = direction > 0 ? startX : endX;
    addRailings(
      batch,
      paintYellow,
      [
        [railFarX, y, stairZFar - 0.03],
        [railNearX, y, stairZFar - 0.03],
        [railNearX, y, stairZNear + 0.03],
      ],
      { post: 0.9, tint: PAINT_YELLOW_TINT },
    );
  }

  const stairLevels = [3.6, 6.9, 10.2, 13.5, 16.8, 20.1];
  for (let level = 0; level < 5; level++) {
    if (level % 2 === 0) {
      addLanding(stairLeftX[0], stairLeftX[1], stairLevels[level], -1);
      addStairRun(
        stairLeftX[1],
        stairLevels[level],
        stairRightX[0],
        stairLevels[level + 1],
        stairZNear,
        stairZMid,
      );
    } else {
      addLanding(stairRightX[0], stairRightX[1], stairLevels[level], 1);
      addStairRun(
        stairRightX[0],
        stairLevels[level],
        stairLeftX[1],
        stairLevels[level + 1],
        stairZMid,
        stairZFar,
      );
    }
  }
  addLanding(stairRightX[0], stairRightX[1], stairLevels[5], 1);
  addStairRun(stairRightX[0], stairLevels[5], 23.4, 21.9, stairZMid, stairZFar);
  add(
    steelGalv,
    boxBetween(22.5, 21.85, CRANE_BEAM_HALF_Z + 1.35, 23.4, 21.9, stairZFar),
  );
  addRailings(
    batch,
    paintYellow,
    [
      [22.53, 21.9, CRANE_BEAM_HALF_Z + 1.4],
      [22.53, 21.9, stairZFar - 0.03],
      [23.37, 21.9, stairZFar - 0.03],
    ],
    { post: 1.3, tint: PAINT_YELLOW_TINT },
  );
  addRailings(
    batch,
    paintYellow,
    [
      [23.37, 21.9, CRANE_BEAM_HALF_Z + 1.4],
      [23.37, 21.9, stairZMid],
    ],
    { post: 1.3, tint: PAINT_YELLOW_TINT },
  );
  add(steelGalv, boxBetween(stairRightX[0], 13.45, 4.95, stairRightX[1], 13.5, stairZNear));

  for (const x of [stairLeftX[0], stairRightX[1]]) {
    for (const z of [stairZNear - 0.05, stairZFar + 0.05]) {
      add(paintGrey, boxBetween(x - 0.07, 3.3, z - 0.07, x + 0.07, 21.4, z + 0.07), PAINT_GREY_TINT);
    }
  }
  for (let level = 0; level < stairLevels.length; level++) {
    const y = stairLevels[level] - 0.25;
    add(
      paintGrey,
      boxBetween(stairLeftX[0], y - 0.06, stairZFar + 0, stairRightX[1], y + 0.06, stairZFar + 0.1),
      PANEL_GREY_TINT,
    );
    for (const x of [stairLeftX[0], stairRightX[1]]) {
      add(
        paintGrey,
        boxBetween(x - 0.05, y - 0.06, 5.9, x + 0.05, y + 0.06, stairZFar + 0.1),
        PANEL_GREY_TINT,
      );
    }
    if (level < stairLevels.length - 1) {
      const nextY = stairLevels[level + 1] - 0.25;
      add(
        paintGrey,
        tubeBetween([stairLeftX[0], y, stairZFar + 0.05], [stairRightX[1], nextY, stairZFar + 0.05], 0.03, 5),
        PAINT_GREY_TINT,
      );
      add(
        paintGrey,
        tubeBetween([stairRightX[1], y, stairZFar + 0.05], [stairLeftX[0], nextY, stairZFar + 0.05], 0.03, 5),
        PAINT_GREY_TINT,
      );
    }
  }

  {
    const railX = stairLeftX[0] - 0.05;
    const railZ = 7.35;
    for (const offset of [-0.22, 0.22]) {
      add(steelGalv, tubeBetween([railX, 0.05, railZ + offset], [railX, 4.75, railZ + offset], 0.022, 5));
    }
    for (let y = 0.3; y < 4.7; y += 0.3) {
      add(steelGalv, tubeBetween([railX, y, railZ - 0.22], [railX, y, railZ + 0.22], 0.012, 4));
    }
    const hoopPoints = (y) => {
      const points = [];
      for (let step = 0; step <= 8; step++) {
        const angle = (Math.PI * step) / 8;
        points.push(vec3(railX - Math.sin(angle) * 0.7, y, railZ - Math.cos(angle) * 0.36));
      }
      return points;
    };
    for (let y = 2.3; y <= 4.75; y += 0.6) {
      add(steelGalv, tubeChain(hoopPoints(y), 0.012, 4));
    }
    for (let step = 1; step < 8; step += 1.5) {
      const angle = (Math.PI * step) / 8;
      add(
        steelGalv,
        tubeBetween(
          [railX - Math.sin(angle) * 0.7, 2.3, railZ - Math.cos(angle) * 0.36],
          [railX - Math.sin(angle) * 0.7, 4.75, railZ - Math.cos(angle) * 0.36],
          0.01,
          4,
        ),
      );
    }
    colliders.push({
      min: [railX - 0.72, 0, railZ - 0.4],
      max: [railX + 0.05, 4.7, railZ + 0.4],
      bulletOnly: false,
    });
  }

  add(
    steelDark,
    boxBetween(13, 21.02, -CRANE_BEAM_HALF_Z - 0.95, CRANE_CABIN_X - 1.2, 21.12, -CRANE_BEAM_HALF_Z - 0.85),
  );
  for (let x = 13.5; x < CRANE_CABIN_X - 1.2; x += 3.3) {
    add(
      steelDark,
      boxBetween(x - 0.03, 21.1, -CRANE_BEAM_HALF_Z - 0.93, x + 0.03, 21.86, -CRANE_BEAM_HALF_Z - 0.87),
    );
  }
  {
    const spacing = (CRANE_CABIN_X - 1.6 - 13.6) / 15;
    for (let index = 0; index < 15; index++) {
      const x = 13.6 + index * spacing;
      const drop = 1.1 + 0.25 * Math.sin(index * 2.1);
      add(
        steelDark,
        boxBetween(x - 0.1, 20.9, -CRANE_BEAM_HALF_Z - 0.98, x + 0.1, 21.02, -CRANE_BEAM_HALF_Z - 0.82),
      );
      for (const zOffset of [-0.05, 0.05]) {
        const cable = [];
        for (let step = 0; step <= 7; step++) {
          const t = step / 7;
          cable.push(
            vec3(
              x + spacing * t,
              20.92 - drop * (1 - (2 * t - 1) ** 2),
              -CRANE_BEAM_HALF_Z - 0.9 + zOffset,
            ),
          );
        }
        add(steelDark, tubeChain(cable, 0.03, 4));
      }
    }
  }

  function addFloodlight(x, y, z, lightCount, axis = "z") {
    const span = lightCount * 0.46;
    if (axis === "z") {
      add(steelDark, boxBetween(x - 0.03, y, z - span / 2, x + 0.03, y + 0.06, z + span / 2));
    } else {
      add(steelDark, boxBetween(x - span / 2, y, z - 0.03, x + span / 2, y + 0.06, z + 0.03));
    }
    for (let index = 0; index < lightCount; index++) {
      const offset = (index - (lightCount - 1) / 2) * 0.46;
      const lightX = axis === "z" ? x : x + offset;
      const lightZ = axis === "z" ? z + offset : z;
      add(
        steelDark,
        boxBetween(lightX - 0.17, y - 0.2, lightZ - 0.17, lightX + 0.17, y, lightZ + 0.17, 0.02),
      );
      add(
        emissiveLight,
        boxBetween(lightX - 0.14, y - 0.215, lightZ - 0.14, lightX + 0.14, y - 0.2, lightZ + 0.14),
      );
    }
  }

  for (const x of [33, 47.5, 59.5]) {
    for (const side of [-1, 1]) {
      addFloodlight(x, 21.3, side * (CRANE_BEAM_HALF_Z + 1.3), 3, "x");
    }
  }
  for (const side of [-1, 1]) {
    addFloodlight(23.5, 12.28, side * (CRANE_RAIL_HALF_Z - 0.2), 4, "x");
    addFloodlight(15, 21.3, side * (CRANE_BEAM_HALF_Z + 1.3), 2, "x");
  }
  addFloodlight(CRANE_RAIL_X_B + 0.1, 12.28, 0, 3, "z");
  addFloodlight(CRANE_RAIL_X_A - 0.1, 12.28, 0, 3, "z");
  addFloodlight(apexX + 0.6, apexY - 0.55, 0, 3, "z");
  add(
    paintYellow,
    boxBetween(CRANE_CABIN_X - 2.3, 21.35, -1.25, CRANE_CABIN_X + 2.3, 22.2, 1.25, 0.06),
    PAINT_YELLOW_TINT,
  );
  add(
    paintYellow,
    boxBetween(CRANE_CABIN_X - 1.6, 20.7, -1.1, CRANE_CABIN_X + 1.6, 21.35, 1.1, 0.05),
    PAINT_YELLOW_TINT,
  );

  for (const offsetX of [-1.8, 1.8]) {
    for (const side of [-1, 1]) {
      add(
        steelDark,
        cylinderAlong(0.24, 0.24, 0.16, "z", CRANE_CABIN_X + offsetX, 22.42, side * 1.3, 12),
      );
      add(
        paintYellow,
        boxBetween(
          CRANE_CABIN_X + offsetX - 0.35,
          22.1,
          side * 1.3 - 0.14,
          CRANE_CABIN_X + offsetX + 0.35,
          22.5,
          side * 1.3 + 0.14,
          0.03,
        ),
        PAINT_YELLOW_TINT,
      );
    }
  }
  add(steelDark, cylinderAlong(0.42, 0.42, 1.5, "z", CRANE_CABIN_X - 0.9, 22.35, 0, 14));
  add(steelDark, cylinderAlong(0.42, 0.42, 1.5, "z", CRANE_CABIN_X + 0.9, 22.35, 0, 14));

  const controlMinX = CRANE_CABIN_X + 0.25;
  const controlMaxX = CRANE_CABIN_X + 2.65;
  const controlMinZ = 2.35;
  const controlMaxZ = 4.4;
  const controlBaseY = 18.3;
  const controlTopY = 20.7;
  for (const x of [controlMinX + 0.12, controlMaxX - 0.3]) {
    add(
      paintYellow,
      boxBetween(x - 0.12, 20.88, -1, x + 0.12, 21.16, controlMaxZ, 0.03),
      PAINT_YELLOW_TINT,
    );
    for (const z of [controlMinZ + 0.1, controlMaxZ - 0.1]) {
      add(
        paintYellow,
        boxBetween(x - 0.06, controlTopY, z - 0.06, x + 0.06, 20.9, z + 0.06),
        PAINT_YELLOW_TINT,
      );
    }
  }
  add(
    paintWhite,
    boxBetween(controlMinX, controlBaseY, controlMinZ, controlMaxX, controlBaseY + 0.14, controlMaxZ, 0.03),
    PAINT_WHITE_TINT,
  );
  add(
    paintWhite,
    boxBetween(
      controlMinX - 0.08,
      controlTopY - 0.02,
      controlMinZ - 0.08,
      controlMaxX + 0.12,
      controlTopY + 0.12,
      controlMaxZ + 0.08,
      0.03,
    ),
    PAINT_WHITE_TINT,
  );
  add(
    paintWhite,
    boxBetween(controlMinX, controlBaseY + 0.14, controlMinZ, controlMinX + 0.08, controlTopY, controlMaxZ),
    PAINT_WHITE_TINT,
  );
  for (const z of [controlMinZ, controlMaxZ - 0.06]) {
    add(
      paintWhite,
      boxBetween(controlMinX, controlBaseY + 0.14, z, controlMaxX - 0.5, controlBaseY + 0.95, z + 0.06),
      PAINT_WHITE_TINT,
    );
    add(
      glass,
      boxBetween(controlMinX + 0.08, controlBaseY + 0.95, z + 0.02, controlMaxX - 0.06, controlTopY, z + 0.04),
    );
    add(
      glass,
      boxBetween(controlMaxX - 0.5, controlBaseY + 0.14, z + 0.02, controlMaxX - 0.06, controlBaseY + 0.95, z + 0.04),
    );
  }
  for (const x of [controlMaxX - 0.06]) {
    for (const z of [controlMinZ, controlMaxZ - 0.06, (controlMinZ + controlMaxZ) / 2 - 0.03]) {
      add(
        paintWhite,
        boxBetween(x, controlBaseY + 0.14, z, x + 0.06, controlTopY, z + 0.06),
        PAINT_WHITE_TINT,
      );
    }
  }
  add(
    glass,
    boxBetween(controlMaxX - 0.04, controlBaseY + 0.14, controlMinZ + 0.06, controlMaxX - 0.02, controlTopY, controlMaxZ - 0.06),
  );
  add(
    glass,
    boxBetween(controlMaxX - 0.9, controlBaseY + 0.02, controlMinZ + 0.3, controlMaxX - 0.1, controlBaseY + 0.04, controlMaxZ - 0.3),
  );
  add(
    steelDark,
    boxBetween(controlMinX + 0.9, controlBaseY + 0.14, 3.1, controlMinX + 1.45, controlBaseY + 0.6, 3.65, 0.04),
  );
  add(
    steelDark,
    boxBetween(controlMinX + 0.82, controlBaseY + 0.6, 3.1, controlMinX + 0.96, controlBaseY + 1.35, 3.65, 0.04),
  );
  for (const z of [2.75, 4]) {
    add(
      steelDark,
      boxBetween(controlMinX + 1.2, controlBaseY + 0.14, z - 0.16, controlMinX + 1.75, controlBaseY + 0.85, z + 0.16, 0.03),
    );
    lampSink.add(
      boxBetween(controlMinX + 1.3, controlBaseY + 0.855, z - 0.1, controlMinX + 1.6, controlBaseY + 0.865, z + 0.1),
      [0.75, 0.5, 0.26],
      0,
    );
  }
  lampSink.add(
    boxBetween(controlMinX + 0.5, controlTopY - 0.045, 3, controlMinX + 1.5, controlTopY - 0.03, 3.2),
    [0.75, 0.5, 0.26],
    0,
  );
  addFloodlight(controlMaxX + 0.15, controlBaseY + 0.1, 3.37, 2, "z");
  add(
    steelGalv,
    boxBetween(controlMinX - 0.9, controlBaseY + 0.1, controlMinZ, controlMinX, controlBaseY + 0.14, controlMaxZ),
  );
  addRailings(
    batch,
    paintYellow,
    [
      [controlMinX, controlBaseY + 0.14, controlMinZ + 0.03],
      [controlMinX - 0.87, controlBaseY + 0.14, controlMinZ + 0.03],
      [controlMinX - 0.87, controlBaseY + 0.14, controlMaxZ - 0.03],
      [controlMinX, controlBaseY + 0.14, controlMaxZ - 0.03],
    ],
    { post: 1, tint: PAINT_YELLOW_TINT },
  );

  const craneLabel = env.mats.label("岸桥04号", {
    color: "white",
    font: "stencil",
    distress: 0.35,
  });
  const labelAspect = Math.max(1, craneLabel.aspect || 6);
  {
    const labelScale = Math.min(1.15, 8.6 / labelAspect);
    for (const side of [-1, 1]) {
      add(
        craneLabel.material,
        planeAt(
          labelScale * labelAspect,
          labelScale,
          36.9,
          22,
          side * (CRANE_BEAM_HALF_Z + 0.453),
          side > 0 ? 0 : Math.PI,
        ),
      );
    }
  }
  {
    const labelScale = Math.min(0.86, 9.4 / labelAspect);
    add(
      craneLabel.material,
      planeAt(labelScale * labelAspect, labelScale, CRANE_RAIL_X_A - 0.453, 13, 0, -Math.PI / 2),
    );
  }

  if (intoBatch) {
    batch.remap = null;
    batch.zOffset = 0;
    batch.minSize = 0;
    return null;
  }

  const craneRoot = batch.build({
    cast: true,
    recv: true,
  });
  craneRoot.name = "crane";
  const spreaderBatch = new GeometryBatch();
  const addSpreader = (material, geometry, tint) => spreaderBatch.add(material, geometry, tint);
  const ropeDrop = 8.3;
  for (const x of [-0.9, 0.9]) {
    for (const z of [-0.8, 0.8]) {
      addSpreader(steelDark, tubeBetween([x, 0, z], [x * 0.8, -ropeDrop, z * 0.7], 0.022, 5));
    }
  }
  addSpreader(
    paintYellow,
    boxBetween(-0.95, -ropeDrop - 0.55, -0.75, 0.95, -ropeDrop, 0.75, 0.05),
    PAINT_YELLOW_TINT,
  );
  for (const z of [-0.45, 0.45]) {
    addSpreader(steelDark, cylinderAlong(0.3, 0.3, 0.12, "z", 0, -ropeDrop + 0.12, z, 12));
  }
  const spreaderRailTopY = -ropeDrop - 0.55;
  const spreaderRailBottomY = spreaderRailTopY - 0.34;
  for (const x of [-0.6, 0.6]) {
    addSpreader(
      paintYellow,
      boxBetween(x - 0.16, spreaderRailBottomY, -6.02, x + 0.16, spreaderRailTopY, 6.02, 0.03),
      PAINT_YELLOW_TINT,
    );
  }
  for (const z of [-5.92, 5.92]) {
    addSpreader(
      paintYellow,
      boxBetween(-1.22, spreaderRailBottomY, z - 0.14, 1.22, spreaderRailTopY, z + 0.14, 0.03),
      PAINT_YELLOW_TINT,
    );
  }
  addSpreader(
    paintYellow,
    boxBetween(-0.9, spreaderRailBottomY - 0.02, -1.3, 0.9, spreaderRailTopY + 0.1, 1.3, 0.04),
    PAINT_YELLOW_TINT,
  );
  for (const x of [-1.2, 1.2]) {
    for (const z of [-6, 6]) {
      addSpreader(
        steelDark,
        boxBetween(
          x - 0.1,
          spreaderRailBottomY - 0.1,
          z - 0.1,
          x + 0.1,
          spreaderRailBottomY + 0.05,
          z + 0.1,
        ),
      );
      addSpreader(
        paintYellow,
        beamBetween(
          [x * 1.02, spreaderRailBottomY, z * 1.01],
          [x * 1.22, spreaderRailBottomY - 0.55, z * 1.04],
          0.28,
          0.03,
        ),
        PAINT_YELLOW_TINT,
      );
    }
  }
  const spreaderMidY = spreaderRailBottomY - 0.08;
  const spreaderBellyY = spreaderMidY - 2.59;
  const spreaderRedTint = [0.9, 0.82, 0.8];
  addSpreader(
    paintRed,
    boxBetween(-1.2, spreaderBellyY, -6.08, 1.2, spreaderMidY, 6.08, 0.03),
    spreaderRedTint,
  );
  for (const x of [-1.22, 1.22]) {
    for (let z = -5.7; z <= 5.71; z += 0.57) {
      addSpreader(
        paintRed,
        boxBetween(
          x - 0.02,
          spreaderBellyY + 0.16,
          z - 0.1,
          x + 0.02,
          spreaderMidY - 0.12,
          z + 0.1,
        ),
        spreaderRedTint,
      );
    }
  }
  for (const z of [-6.095, 6.095]) {
    for (const x of [-1.22, 1.22]) {
      addSpreader(
        paintRed,
        boxBetween(
          x - 0.08,
          spreaderBellyY,
          z - 0.08,
          x + 0.08,
          spreaderMidY,
          z + 0.08,
        ),
        [0.7, 0.62, 0.6],
      );
    }
  }
  for (const x of [-0.8, -0.3, 0.3, 0.8]) {
    addSpreader(
      steelDark,
      tubeBetween([x, spreaderBellyY + 0.08, 6.1], [x, spreaderMidY - 0.08, 6.1], 0.02, 5),
    );
  }
  const spreader = spreaderBatch.build({
    cast: true,
    recv: true,
  });
  spreader.position.set(CRANE_CABIN_X, 20.7, 0);
  spreader.userData.noMerge = true;
  spreader.name = "crane-spreader";
  craneRoot.add(spreader);
  return {
    root: craneRoot,
    spreader,
    colliders,
    tris: batch.triangleCount + spreaderBatch.triangleCount,
  };
}

function buildBuilding(
  batch,
  material,
  x,
  z,
  { s: scale = 1, up = false, tint = [0.3, 0.36, 0.44] } = {},
) {
  const geometries = [];
  const pushBox = (minX, minY, minZ, maxX, maxY, maxZ) => {
    geometries.push(boxBetween(minX, minY, minZ, maxX, maxY, maxZ));
  };
  for (const xOffset of [-5, 5]) {
    for (const zOffset of [-5.4, 5.4]) {
      pushBox(xOffset - 0.6, 0, zOffset - 0.6, xOffset + 0.6, 24, zOffset + 0.6);
    }
  }
  for (const zOffset of [-5.4, 5.4]) {
    pushBox(-5, 12.5, zOffset - 0.45, 5, 13.5, zOffset + 0.45);
    pushBox(-5, 23, zOffset - 0.4, 5, 23.8, zOffset + 0.4);
    geometries.push(beamBetween([-5, 13.5, zOffset], [5, 23, zOffset], 0.4, 0.4));
  }
  for (const xOffset of [-5, 5]) {
    pushBox(xOffset - 0.45, 12.5, -5.4, xOffset + 0.45, 13.5, 5.4);
    pushBox(xOffset - 0.45, 22.8, -5.4, xOffset + 0.45, 23.8, 5.4);
    pushBox(xOffset - 0.45, 3.6, -5.4, xOffset + 0.45, 4.6, 5.4);
  }
  pushBox(-11.5, 21.2, -2.3, 6.3, 22.8, 2.3);
  pushBox(-10.9, 22.8, -2.9, -3.1, 26, 2.9);
  for (const side of [-1, 1]) {
    geometries.push(beamBetween([5, 23.8, side * 5.4], [4.1, 30, side * 1.5], 0.6, 0.6));
    geometries.push(beamBetween([-5, 23.8, side * 5.4], [4.1, 30, side * 1.5], 0.5, 0.5));
  }
  pushBox(3.6, 29.6, -2, 4.6, 30.4, 2);
  if (up) {
    geometries.push(beamBetween([6.6, 22, 0], [10.5, 52, 0], 4.6, 1.6));
    geometries.push(beamBetween([4.1, 30, 0], [9.4, 44, 0], 0.3, 0.3));
  } else {
    pushBox(6.6, 21.2, -2.3, 38.5, 22.8, 2.3);
    geometries.push(beamBetween([4.1, 30, 0], [20.5, 24.3, 0], 0.3, 0.3));
    geometries.push(beamBetween([4.1, 30, 0], [34.5, 24.3, 0], 0.3, 0.3));
    pushBox(15, 18.3, 2.4, 19.5, 22.2, 4.4);
  }
  for (const geometry of geometries) {
    geometry.scale(scale, scale, scale);
    geometry.translate(x, 0, z);
    batch.add(material, geometry, tint);
  }
  return up ? [x + 10.5 * scale, 52.6 * scale, z] : [x + 4.1 * scale, 31 * scale, z];
}

const SHIP_X = 41;
const SHIP_HALF_BEAM = 8;
const SHIP_Z_ORIGIN = -9;
const SHIP_LENGTH = 63;
const SHIP_KEEL_Y = -4.4;
const SHIP_DECK_Y = 13;
const WATERLINE_Y = -1.6;

const smoothStepRange = (edge0, edge1, value) => {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

const deckRise = (station) =>
  1.7 * Math.pow(Math.max(0, 1 - station / 20), 2) +
  0.5 * Math.pow(Math.max(0, (station - (SHIP_LENGTH - 12)) / 12), 2);

const deckHeight = (station) => SHIP_DECK_Y + deckRise(station);

const bulwarkHeight = (station) =>
  1.15 *
  (1 -
    smoothStepRange(14.5, 18, station) +
    smoothStepRange(SHIP_LENGTH - 10.5, SHIP_LENGTH - 8, station));

const gunwaleHeight = (station) => deckHeight(station) + bulwarkHeight(station);
const SHIP_BOW_TOP_Y = gunwaleHeight(0);

function shipPoint(station, height, side) {
  const zShift = (SHIP_BOW_TOP_Y - height) * 0.22;
  const bowTaper = Math.max(0, 1 - station / 22);
  const z = SHIP_Z_ORIGIN - station - zShift * bowTaper;
  const heightRatio = Math.min(
    1,
    Math.max(0, (height - WATERLINE_Y) / (SHIP_DECK_Y - WATERLINE_Y)),
  );
  const beamLimit = 17 - 8.5 * Math.pow(heightRatio, 1.3);
  const normalizedStation = station / beamLimit;
  const taper =
    normalizedStation >= 1
      ? 1
      : Math.pow(Math.sin((normalizedStation * Math.PI) / 2), 0.72);
  let beam = 0.2 + (SHIP_HALF_BEAM - 0.2) * taper;
  const sternTaper = (station - (SHIP_LENGTH - 10)) / 10;
  if (sternTaper > 0) {
    beam *= 1 - 0.24 * sternTaper * sternTaper * (1 - 0.6 * heightRatio);
  }
  return new THREE.Vector3(SHIP_X + side * beam, height, z);
}

function shipNormal(station, height, side) {
  const alongStation = shipPoint(station + 0.05, height, side).sub(
    shipPoint(Math.max(0, station - 0.05), height, side),
  );
  const alongHeight = shipPoint(station, height + 0.05, side).sub(
    shipPoint(station, height - 0.05, side),
  );
  const normal = alongStation.cross(alongHeight).normalize();
  if (normal.x * side + normal.z * 0.25 < 0) normal.negate();
  return normal;
}

function hullPatch(
  startStation,
  endStation,
  startHeight,
  endHeight,
  side,
  offset = 0.012,
  segmentsAcross = 6,
  segmentsAlong = 1,
) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  for (let along = 0; along <= segmentsAlong; along++) {
    for (let across = 0; across <= segmentsAcross; across++) {
      const station =
        startStation + ((endStation - startStation) * across) / segmentsAcross;
      const height =
        startHeight + ((endHeight - startHeight) * along) / segmentsAlong;
      const normal = shipNormal(station, height, side);
      const point = shipPoint(station, height, side).addScaledVector(normal, offset);
      positions.push(point.x, point.y, point.z);
      normals.push(normal.x, normal.y, normal.z);
      uvs.push(
        side < 0 ? 1 - across / segmentsAcross : across / segmentsAcross,
        along / segmentsAlong,
      );
    }
  }
  const rowWidth = segmentsAcross + 1;
  for (let along = 0; along < segmentsAlong; along++) {
    for (let across = 0; across < segmentsAcross; across++) {
      const a = along * rowWidth + across;
      const b = a + 1;
      const c = a + rowWidth + 1;
      const d = a + rowWidth;
      if (side > 0) indices.push(a, b, c, a, c, d);
      else indices.push(a, c, b, a, d, c);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

/** 累积四边形顶点、法线、UV 与顶点色，最终生成一块几何体。 */
class MeshDataBuilder {
  constructor() {
    this.positions = [];
    this.normals = [];
    this.uvs = [];
    this.colors = [];
  }

  pushVertex(position, normal, u, v, color) {
    this.positions.push(position.x, position.y, position.z);
    this.normals.push(normal.x, normal.y, normal.z);
    this.uvs.push(u, v);
    this.colors.push(color[0], color[1], color[2]);
  }

  pushQuad(positions, normals, uvs, colors) {
    const edgeA = positions[1].clone().sub(positions[0]);
    const edgeB = positions[3].clone().sub(positions[0]);
    const order =
      edgeA.cross(edgeB).dot(normals[0]) >= 0
        ? [0, 1, 2, 0, 2, 3]
        : [0, 2, 1, 0, 3, 2];
    for (const index of order) {
      this.pushVertex(
        positions[index],
        normals[index],
        uvs[index][0],
        uvs[index][1],
        colors[index],
      );
    }
  }

  buildGeometry() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(this.positions, 3),
    );
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(this.colors, 3));
    return geometry;
  }
}

const hash2 = (x, y) => {
  let value = Math.imul(x + 31, 374761393) ^ Math.imul(y + 17, 668265263);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967295;
};

function buildShip(env, lamps) {
  const hullBatch = new GeometryBatch();
  const hullPaint = vertexColorMaterial(env, "hull_paint");
  const hullRed = vertexColorMaterial(env, "hull_red");
  const paintWhite = vertexColorMaterial(env, "paint_white");
  const steelDark = env.mats.get("steel_dark");
  const steelGalv = env.mats.get("steel_galv");
  const rope = env.mats.get("rope");
  const rubber = env.mats.get("rubber");
  const windowLightColor = [2.6, 1.75, 0.95];
  const addLamp = (geometry) => lamps.add(geometry, windowLightColor, 0);
  const add = (material, geometry, tint) => hullBatch.add(material, geometry, tint);
  const stations = [0, 0.35, 0.9, 1.8, 3, 4.5, 6, 8, 10, 12, 14.5, 17, 20];
  for (let station = 23; station < SHIP_LENGTH - 0.5; station += 3) {
    stations.push(station);
  }
  stations.push(SHIP_LENGTH);
  const sectionRatios = [0, 0.17, 0.34, 0.5, 0.66, 0.83, 1];
  const sectionHeightsAt = (station) => {
    const topHeight = deckHeight(station);
    const heights = [SHIP_KEEL_Y, -2.3, -0.4, 1];
    for (let index = 1; index < sectionRatios.length; index++) {
      heights.push(1 + (topHeight - 1) * sectionRatios[index]);
    }
    heights.push(gunwaleHeight(station));
    return heights;
  };
  const crossSectionSegments = 10;
  const lowerHullRows = 3;
  const lowerHullMesh = new MeshDataBuilder();
  const upperHullMesh = new MeshDataBuilder();
  const hullVertexColor = (point, row, isTopFace, brightness) => {
    const base = weatheredTint(point.x * 0.6, point.y, point.z * 0.6, undefined, 0.8);
    const color = [base[0] * brightness, base[1] * brightness, base[2] * brightness];
    if (row < lowerHullRows) {
      if (point.y < -0.2) {
        color[0] *= 0.55;
        color[1] *= 0.72;
        color[2] *= 0.55;
      } else if (isTopFace) {
        color[0] *= 1.12;
        color[1] *= 1;
        color[2] *= 0.92;
      }
    } else if (point.y < 1.1) {
      color[0] *= 1.7;
      color[1] *= 1.62;
      color[2] *= 1.45;
    }
    return color;
  };

  for (const side of [-1, 1]) {
    for (let stationIndex = 0; stationIndex < stations.length - 1; stationIndex++) {
      const startStation = stations[stationIndex];
      const endStation = stations[stationIndex + 1];
      const startHeights = sectionHeightsAt(startStation);
      const endHeights = sectionHeightsAt(endStation);
      for (let row = 0; row < crossSectionSegments; row++) {
        if (
          row === crossSectionSegments - 1 &&
          bulwarkHeight(startStation) < 0.02 &&
          bulwarkHeight(endStation) < 0.02
        ) {
          continue;
        }
        const brightness =
          (row < lowerHullRows ? 0.8 : 0.58) +
          0.36 * hash2(stationIndex * 7 + (side > 0 ? 100 : 0), row);
        const points = [
          shipPoint(startStation, startHeights[row], side),
          shipPoint(endStation, endHeights[row], side),
          shipPoint(endStation, endHeights[row + 1], side),
          shipPoint(startStation, startHeights[row + 1], side),
        ];
        const normals = [
          shipNormal(startStation, startHeights[row], side),
          shipNormal(endStation, endHeights[row], side),
          shipNormal(endStation, endHeights[row + 1], side),
          shipNormal(startStation, startHeights[row + 1], side),
        ];
        const uvs = [
          [startStation, startHeights[row]],
          [endStation, endHeights[row]],
          [endStation, endHeights[row + 1]],
          [startStation, startHeights[row + 1]],
        ];
        const colors = [
          hullVertexColor(points[0], row, false, brightness),
          hullVertexColor(points[1], row, false, brightness),
          hullVertexColor(points[2], row, true, brightness),
          hullVertexColor(points[3], row, true, brightness),
        ];
        if (startStation > 1.5 && row >= 2 && row < crossSectionSegments - 1) {
          const center = points[0]
            .clone()
            .add(points[1])
            .add(points[2])
            .add(points[3])
            .multiplyScalar(0.25);
          for (let vertex = 0; vertex < 4; vertex++) {
            normals[vertex]
              .addScaledVector(center.clone().sub(points[vertex]).normalize(), 0.075)
              .normalize();
          }
        }
        (row < lowerHullRows ? lowerHullMesh : upperHullMesh).pushQuad(
          points,
          normals,
          uvs,
          colors,
        );
      }
    }
  }

  {
    const sternHeights = sectionHeightsAt(0);
    const bowHeights = sectionHeightsAt(SHIP_LENGTH);
    const sternNormal = vec3(0, 0.2, 1).normalize();
    const bowNormal = vec3(0, 0, -1);
    const deckNormal = vec3(0, 1, 0);
    for (let row = 0; row < crossSectionSegments; row++) {
      const tint = row < lowerHullRows ? [0.8, 0.8, 0.8] : [0.9, 0.9, 0.9];
      (row < lowerHullRows ? lowerHullMesh : upperHullMesh).pushQuad(
        [
          shipPoint(0, sternHeights[row], -1),
          shipPoint(0, sternHeights[row], 1),
          shipPoint(0, sternHeights[row + 1], 1),
          shipPoint(0, sternHeights[row + 1], -1),
        ],
        [sternNormal, sternNormal, sternNormal, sternNormal],
        [
          [0, sternHeights[row]],
          [0.4, sternHeights[row]],
          [0.4, sternHeights[row + 1]],
          [0, sternHeights[row + 1]],
        ],
        [tint, tint, tint, tint],
      );
      (row < lowerHullRows ? lowerHullMesh : upperHullMesh).pushQuad(
        [
          shipPoint(SHIP_LENGTH, bowHeights[row], -1),
          shipPoint(SHIP_LENGTH, bowHeights[row], 1),
          shipPoint(SHIP_LENGTH, bowHeights[row + 1], 1),
          shipPoint(SHIP_LENGTH, bowHeights[row + 1], -1),
        ],
        [bowNormal, bowNormal, bowNormal, bowNormal],
        [
          [0, bowHeights[row]],
          [14, bowHeights[row]],
          [14, bowHeights[row + 1]],
          [0, bowHeights[row + 1]],
        ],
        [tint, tint, tint, tint],
      );
    }
    for (let stationIndex = 0; stationIndex < stations.length - 1; stationIndex++) {
      const startStation = stations[stationIndex];
      const endStation = stations[stationIndex + 1];
      const points = [
        shipPoint(startStation, deckHeight(startStation), -1),
        shipPoint(startStation, deckHeight(startStation), 1),
        shipPoint(endStation, deckHeight(endStation), 1),
        shipPoint(endStation, deckHeight(endStation), -1),
      ];
      const deckTint = [0.75, 0.72, 0.7];
      lowerHullMesh.pushQuad(
        points,
        [deckNormal, deckNormal, deckNormal, deckNormal],
        [
          [points[0].x, points[0].z],
          [points[1].x, points[1].z],
          [points[2].x, points[2].z],
          [points[3].x, points[3].z],
        ],
        [deckTint, deckTint, deckTint, deckTint],
      );
    }
  }
  add(hullRed, lowerHullMesh.buildGeometry());
  add(hullPaint, upperHullMesh.buildGeometry());

  {
    const deckEdgePoint = (station, height) =>
      shipPoint(station, height, -1).addScaledVector(
        shipNormal(station, height, -1),
        0.012,
      );
    const deckBeamTint = [1.05, 0.92, 0.8];
    for (let stationIndex = 2; stationIndex < stations.length - 1; stationIndex++) {
      const startHeights = sectionHeightsAt(stations[stationIndex]);
      const endHeights = sectionHeightsAt(stations[stationIndex + 1]);
      for (let row = 4; row <= 9; row++) {
        add(
          hullPaint,
          beamBetween(
            deckEdgePoint(stations[stationIndex], startHeights[row]),
            deckEdgePoint(stations[stationIndex + 1], endHeights[row]),
            0.03,
            0.045,
          ),
          deckBeamTint,
        );
      }
      for (let row = 3; row < 9; row++) {
        if ((stationIndex + row) % 2 === 0) {
          add(
            hullPaint,
            beamBetween(
              deckEdgePoint(stations[stationIndex], startHeights[row]),
              deckEdgePoint(stations[stationIndex], startHeights[row + 1]),
              0.035,
              0.03,
            ),
            deckBeamTint,
          );
        }
      }
    }
  }

  for (const side of [-1, 1]) {
    for (let stationIndex = 3; stationIndex < stations.length - 1; stationIndex++) {
      const surfacePoint = (station, height) =>
        shipPoint(station, height, side).addScaledVector(
          shipNormal(station, height, side),
          0.07,
        );
      add(
        hullPaint,
        beamBetween(
          surfacePoint(stations[stationIndex], 9.6),
          surfacePoint(stations[stationIndex + 1], 9.6),
          0.16,
          0.3,
        ),
        [0.55, 0.55, 0.55],
      );
      if (
        bulwarkHeight(stations[stationIndex]) > 0.6 &&
        bulwarkHeight(stations[stationIndex + 1]) > 0.6
      ) {
        add(
          steelDark,
          tubeBetween(
            shipPoint(
              stations[stationIndex],
              gunwaleHeight(stations[stationIndex]),
              side,
            ),
            shipPoint(
              stations[stationIndex + 1],
              gunwaleHeight(stations[stationIndex + 1]),
              side,
            ),
            0.07,
            6,
          ),
        );
      }
    }
    for (let stationIndex = 0; stationIndex < 3; stationIndex++) {
      add(
        steelDark,
        tubeBetween(
          shipPoint(
            stations[stationIndex],
            gunwaleHeight(stations[stationIndex]),
            side,
          ),
          shipPoint(
            stations[stationIndex + 1],
            gunwaleHeight(stations[stationIndex + 1]),
            side,
          ),
          0.07,
          6,
        ),
      );
    }
    const railingPoints = [];
    for (let station = 18; station <= SHIP_LENGTH - 10.4; station += 3) {
      railingPoints.push(
        shipPoint(station, deckHeight(station), side).add(vec3(-side * 0.12, 0, 0)),
      );
    }
    addRailings(hullBatch, steelDark, railingPoints, {
      h: 1.05,
      post: 1.5,
      r: 0.028,
    });
    const lifeboatStation = 4.6;
    const lifeboatHeight = deckHeight(lifeboatStation) - 2.3;
    const lifeboatPoint = shipPoint(lifeboatStation, lifeboatHeight, side);
    const lifeboatNormal = shipNormal(lifeboatStation, lifeboatHeight, side);
    add(
      steelDark,
      tubeBetween(
        lifeboatPoint.clone().addScaledVector(lifeboatNormal, -0.3),
        lifeboatPoint.clone().addScaledVector(lifeboatNormal, 0.22),
        0.5,
        12,
        true,
      ),
    );
    const offsetPoint = (station, height, offset) =>
      shipPoint(station, height, side).addScaledVector(
        shipNormal(station, height, side),
        offset,
      );
    add(
      steelDark,
      beamBetween(
        offsetPoint(lifeboatStation, lifeboatHeight - 0.1, 0.34),
        offsetPoint(lifeboatStation, lifeboatHeight - 2.3, 0.3),
        0.22,
        0.22,
        0.03,
      ),
    );
    add(
      steelDark,
      beamBetween(
        offsetPoint(lifeboatStation - 0.95, lifeboatHeight - 2.45, 0.34),
        offsetPoint(lifeboatStation + 0.95, lifeboatHeight - 2.45, 0.34),
        0.42,
        0.42,
        0.05,
      ),
    );
    for (const davitOffset of [-0.8, 0.8]) {
      add(
        steelDark,
        beamBetween(
          offsetPoint(lifeboatStation + davitOffset, lifeboatHeight - 2.4, 0.3),
          offsetPoint(
            lifeboatStation + davitOffset * 1.1,
            lifeboatHeight - 1.1,
            0.34,
          ),
          0.5,
          0.12,
          0.02,
        ),
      );
    }
  }

  const shipLabel = env.mats.label("夜鹭号", {
    color: "white",
    font: "sans",
    distress: 0.3,
  });
  {
    const labelWidth = Math.min(12, 1.7 * Math.max(2, shipLabel.aspect || 6));
    add(
      shipLabel.material,
      hullPatch(7.6, 7.6 + labelWidth, 10.25, 10.25 + 1.7, -1, 0.014, 10, 1),
    );
    add(
      shipLabel.material,
      hullPatch(7.6, 7.6 + labelWidth, 10.25, 10.25 + 1.7, 1, 0.014, 10, 1),
    );
  }

  const rustDecal = env.mats.decal("rust_run");
  add(
    rustDecal.material,
    hullPatch(
      4.6 - 0.8,
      4.6 + 0.8,
      deckHeight(4.6) - 9.5,
      deckHeight(4.6) - 2.6,
      -1,
      0.012,
      2,
      3,
    ),
  );
  for (let station = 21.5; station < SHIP_LENGTH - 11; station += 5.5) {
    const point = shipPoint(station, SHIP_DECK_Y - 0.45, -1);
    add(
      steelDark,
      boxBetween(
        point.x - 0.04,
        point.y - 0.09,
        point.z - 0.3,
        point.x + 0.01,
        point.y + 0.09,
        point.z + 0.3,
      ),
    );
    const rustHeight = 2.6 + 3.2 * hash2(Math.round(station * 10), 5);
    add(
      rustDecal.material,
      hullPatch(
        station - 0.45,
        station + 0.45,
        SHIP_DECK_Y - 0.5 - rustHeight,
        SHIP_DECK_Y - 0.5,
        -1,
        0.012,
        1,
        1,
      ),
    );
  }

  for (const station of [6.4, SHIP_LENGTH - 7]) {
    for (let row = 0; row < 9; row++) {
      const height = 1.6 + row * 0.62;
      add(
        paintWhite,
        hullPatch(
          station,
          station + (row % 2 ? 0.28 : 0.5),
          height,
          height + 0.13,
          -1,
          0.01,
          1,
          1,
        ),
        [1.1, 1.1, 1.05],
      );
    }
  }
  add(paintWhite, hullPatch(33, 33.9, 3.2, 3.3, -1, 0.01, 1, 1), [1.1, 1.1, 1.05]);
  add(paintWhite, hullPatch(33.4, 33.5, 2.4, 4.1, -1, 0.01, 1, 1), [1.1, 1.1, 1.05]);

  const aftDeckY = deckHeight(7);
  for (const side of [-1, 1]) {
    add(
      steelDark,
      cylinderAlong(
        0.55,
        0.55,
        0.9,
        "x",
        SHIP_X + side * 1.5,
        aftDeckY + 0.75,
        SHIP_Z_ORIGIN - 6.2,
        12,
      ),
    );
    add(
      steelDark,
      boxBetween(
        SHIP_X + side * 0.5,
        aftDeckY,
        SHIP_Z_ORIGIN - 6.9,
        SHIP_X + side * 2.6,
        aftDeckY + 0.5,
        SHIP_Z_ORIGIN - 5.5,
        0.04,
      ),
    );
    for (const offset of [0, 0.7]) {
      add(
        steelDark,
        cylinderAlong(
          0.16,
          0.16,
          0.7,
          "y",
          SHIP_X + side * 4.2,
          aftDeckY + 0.35,
          SHIP_Z_ORIGIN - 8.5 - offset,
          8,
        ),
      );
    }
  }

  const mastZ = SHIP_Z_ORIGIN - 10.5;
  const mastTopY = aftDeckY + 15;
  add(
    paintWhite,
    cylinderAlong(0.26, 0.42, 15, "y", SHIP_X, aftDeckY + 7.5, mastZ, 10),
    [0.85, 0.8, 0.7],
  );
  add(
    paintWhite,
    boxBetween(
      SHIP_X - 2.6,
      aftDeckY + 10,
      mastZ - 0.12,
      SHIP_X + 2.6,
      aftDeckY + 10.24,
      mastZ + 0.12,
    ),
    [0.85, 0.8, 0.7],
  );
  add(
    steelDark,
    tubeBetween([SHIP_X, mastTopY, mastZ], [SHIP_X, mastTopY + 2.4, mastZ], 0.03, 5),
  );
  for (const side of [-1, 1]) {
    add(
      steelDark,
      tubeBetween(
        [SHIP_X + side * 2.5, aftDeckY + 10.2, mastZ],
        [SHIP_X + side * 5.6, aftDeckY + 0.6, mastZ - 1.2],
        0.022,
        4,
      ),
    );
    add(
      steelDark,
      tubeBetween(
        [SHIP_X + side * 2.5, aftDeckY + 10.2, mastZ],
        [SHIP_X, mastTopY, mastZ],
        0.02,
        4,
      ),
    );
  }
  add(
    steelDark,
    tubeBetween(
      [SHIP_X, mastTopY, mastZ],
      [SHIP_X, gunwaleHeight(0) + 0.3, SHIP_Z_ORIGIN - 0.4],
      0.022,
      4,
    ),
  );
  add(
    steelDark,
    tubeBetween(
      [SHIP_X, gunwaleHeight(0), SHIP_Z_ORIGIN - 0.3],
      [SHIP_X, gunwaleHeight(0) + 2.6, SHIP_Z_ORIGIN - 0.15],
      0.03,
      5,
    ),
  );

  const armStart = vec3(SHIP_X, aftDeckY + 2.2, mastZ - 0.5);
  const armEnd = vec3(SHIP_X + 1.2, aftDeckY + 9.5, mastZ - 11.5);
  add(paintWhite, tubeBetween(armStart, armEnd, 0.2, 8, true), [0.85, 0.8, 0.7]);
  add(steelDark, tubeBetween(armEnd, [SHIP_X, mastTopY - 0.4, mastZ], 0.022, 4));
  add(
    steelDark,
    tubeBetween(armEnd, [armEnd.x, SHIP_DECK_Y + 4, armEnd.z], 0.018, 4),
  );
  add(
    steelDark,
    boxBetween(
      armEnd.x - 0.18,
      SHIP_DECK_Y + 3.4,
      armEnd.z - 0.18,
      armEnd.x + 0.18,
      SHIP_DECK_Y + 4,
      armEnd.z + 0.18,
      0.04,
    ),
  );
  lamps.add(octahedronAt(SHIP_X, mastTopY - 0.6, mastZ + 0.5, 0.14), [5, 4.6, 3.8], 0);

  const cabinColors = [
    [0.62, 0.17, 0.13],
    [0.17, 0.29, 0.5],
    [0.2, 0.42, 0.3],
    [0.78, 0.36, 0.12],
    [0.8, 0.62, 0.16],
    [0.82, 0.83, 0.8],
    [0.4, 0.43, 0.47],
    [0.16, 0.42, 0.45],
  ];
  [
    [-45.6, 12.19],
    [-32.7, 12.19],
    [-22.8, 6.06],
  ].forEach(([cabinZ, cabinWidth], cabinIndex) => {
    add(
      hullRed,
      boxBetween(
        SHIP_X - 7.7,
        SHIP_DECK_Y,
        cabinZ - cabinWidth / 2 - 0.2,
        SHIP_X + 7.7,
        SHIP_DECK_Y + 0.42,
        cabinZ + cabinWidth / 2 + 0.2,
        0.04,
      ),
      [0.6, 0.6, 0.62],
    );
    for (let column = 0; column < 6; column++) {
      const columnX = SHIP_X + (column - 2.5) * 2.52;
      const floorCount =
        cabinIndex === 2
          ? 2
          : 2 + (hash2(column * 3 + cabinIndex, 9) > 0.4 ? 1 : 0);
      for (let floor = 0; floor < floorCount; floor++) {
        const floorY = SHIP_DECK_Y + 0.44 + floor * 2.61;
        const windowColor =
          cabinColors[
            Math.floor(
              hash2(column * 5 + floor * 13 + cabinIndex * 29, 2) *
                cabinColors.length,
            )
          ];
        add(
          paintWhite,
          boxBetween(
            columnX - 1.22,
            floorY,
            cabinZ - cabinWidth / 2,
            columnX + 1.22,
            floorY + 2.59,
            cabinZ + cabinWidth / 2,
            0.035,
          ),
          windowColor,
        );
        if (column === 0) {
          for (
            let z = cabinZ - cabinWidth / 2 + 0.5;
            z < cabinZ + cabinWidth / 2 - 0.3;
            z += 0.58
          ) {
            add(
              paintWhite,
              boxBetween(
                columnX - 1.24,
                floorY + 0.15,
                z - 0.1,
                columnX - 1.21,
                floorY + 2.45,
                z + 0.1,
              ),
              windowColor,
            );
          }
        }
      }
    }
    for (const edgeZ of [
      cabinZ - cabinWidth / 2 - 0.45,
      cabinZ + cabinWidth / 2 + 0.45,
    ]) {
      for (let column = 0; column <= 6; column++) {
        add(
          steelDark,
          boxBetween(
            SHIP_X + (column - 3) * 2.52 - 0.05,
            SHIP_DECK_Y,
            edgeZ - 0.05,
            SHIP_X + (column - 3) * 2.52 + 0.05,
            SHIP_DECK_Y + 5.6,
            edgeZ + 0.05,
          ),
        );
      }
      for (const y of [SHIP_DECK_Y + 2.9, SHIP_DECK_Y + 5.6]) {
        add(
          steelDark,
          boxBetween(
            SHIP_X - 7.6,
            y - 0.05,
            edgeZ - 0.12,
            SHIP_X + 7.6,
            y + 0.05,
            edgeZ + 0.12,
          ),
        );
      }
    }
  });

  const superstructureTint = [0.92, 0.93, 0.92];
  const funnelZFront = -53;
  const funnelZBack = -66.5;
  [
    [7.2, 13, 15.9, 0],
    [6.7, 15.9, 18.7, 0.5],
    [6.3, 18.7, 21.5, 1],
    [6.5, 21.5, 24.4, 1.5],
  ].forEach(([halfWidth, yBottom, yTop, zInset], levelIndex) => {
    add(
      paintWhite,
      boxBetween(
        SHIP_X - halfWidth,
        yBottom,
        funnelZBack + zInset * 0.4,
        SHIP_X + halfWidth,
        yTop,
        funnelZFront - zInset,
        0.08,
      ),
      superstructureTint,
    );
    add(
      paintWhite,
      boxBetween(
        SHIP_X - halfWidth - 0.7,
        yTop - 0.06,
        funnelZBack + zInset * 0.4 - 0.3,
        SHIP_X + halfWidth + 0.7,
        yTop + 0.06,
        funnelZFront - zInset + 1,
      ),
      [0.7, 0.72, 0.72],
    );
    const railingY = yTop + 0.06;
    const innerX = SHIP_X - halfWidth - 0.67;
    const outerX = SHIP_X + halfWidth + 0.67;
    const frontRailZ = funnelZFront - zInset + 0.97;
    const backRailZ = funnelZBack + zInset * 0.4 - 0.27;
    addRailings(
      hullBatch,
      steelGalv,
      [
        [innerX, railingY, backRailZ],
        [innerX, railingY, frontRailZ],
        [outerX, railingY, frontRailZ],
        [outerX, railingY, backRailZ],
      ],
      {
        h: 1.05,
        post: 1.6,
        r: 0.026,
      },
    );
    if (levelIndex < 3) {
      for (
        let z = funnelZFront - zInset - 1.2, row = 0;
        z > funnelZBack + 1.5;
        z -= 1.45, row++
      ) {
        const isLit = hash2(row * 3 + levelIndex * 11, 4) > 0.8;
        for (const side of [-1, 1]) {
          const windowGeometry = boxBetween(
            SHIP_X + side * (halfWidth + 0.012) - 0.012,
            yBottom + 1.25,
            z - 0.33,
            SHIP_X + side * (halfWidth + 0.012) + 0.012,
            yBottom + 1.85,
            z + 0.33,
          );
          if (isLit && side < 0) addLamp(windowGeometry);
          else add(steelDark, windowGeometry);
        }
      }
    }
    if (levelIndex < 3) {
      for (
        let x = SHIP_X - halfWidth + 1, column = 0;
        x < SHIP_X + halfWidth - 0.6;
        x += 1.5, column++
      ) {
        const windowGeometry = boxBetween(
          x - 0.33,
          yBottom + 1.25,
          funnelZFront - zInset - 0.01,
          x + 0.33,
          yBottom + 1.85,
          funnelZFront - zInset + 0.014,
        );
        if (hash2(column + levelIndex * 7, 8) > 0.84) addLamp(windowGeometry);
        else add(steelDark, windowGeometry);
      }
    }
  });

  const bridgeY = 21.5;
  const bridgeZ = funnelZFront - 1.5;
  const bridgeHalfWidth = 6.5;
  add(
    steelDark,
    boxBetween(
      SHIP_X - bridgeHalfWidth + 0.2,
      bridgeY + 1.3,
      bridgeZ - 0.01,
      SHIP_X + bridgeHalfWidth - 0.2,
      bridgeY + 2.25,
      bridgeZ + 0.02,
    ),
  );
  for (
    let x = SHIP_X - bridgeHalfWidth + 0.75, windowIndex = 0;
    x < SHIP_X + bridgeHalfWidth - 0.4;
    x += 1.05, windowIndex++
  ) {
    if (hash2(windowIndex, 21) > 0.62) {
      addLamp(
        boxBetween(
          x - 0.44,
          bridgeY + 1.36,
          bridgeZ + 0.02,
          x + 0.44,
          bridgeY + 2.19,
          bridgeZ + 0.03,
        ),
      );
    }
    add(
      paintWhite,
      boxBetween(
        x + 0.48,
        bridgeY + 1.3,
        bridgeZ,
        x + 0.57,
        bridgeY + 2.25,
        bridgeZ + 0.04,
      ),
      superstructureTint,
    );
  }
  for (const side of [-1, 1]) {
    add(
      steelDark,
      boxBetween(
        SHIP_X + side * bridgeHalfWidth - 0.02,
        bridgeY + 1.3,
        bridgeZ - 5,
        SHIP_X + side * bridgeHalfWidth + 0.02,
        bridgeY + 2.25,
        bridgeZ - 0.2,
      ),
    );
    add(
      paintWhite,
      boxBetween(
        SHIP_X + side * 6.4,
        bridgeY - 0.12,
        bridgeZ - 3.4,
        SHIP_X + side * 8.3,
        bridgeY + 0.02,
        bridgeZ + 0.9,
        0.03,
      ),
      superstructureTint,
    );
    add(
      paintWhite,
      boxBetween(
        SHIP_X + side * 8.22,
        bridgeY,
        bridgeZ - 3.4,
        SHIP_X + side * 8.3,
        bridgeY + 1.1,
        bridgeZ + 0.9,
      ),
      superstructureTint,
    );
    add(
      paintWhite,
      boxBetween(
        SHIP_X + side * 6.5,
        bridgeY,
        bridgeZ + 0.82,
        SHIP_X + side * 8.3,
        bridgeY + 1.1,
        bridgeZ + 0.9,
      ),
      superstructureTint,
    );
    add(
      steelDark,
      beamBetween(
        [SHIP_X + side * 6.6, bridgeY - 2.6, bridgeZ - 1.2],
        [SHIP_X + side * 8.1, bridgeY - 0.1, bridgeZ - 1.2],
        0.12,
        0.12,
      ),
    );
    lamps.add(
      octahedronAt(SHIP_X + side * 8.25, bridgeY + 1.35, bridgeZ - 0.4, 0.13),
      side < 0 ? [0.3, 5, 1.6] : [6, 0.4, 0.3],
      0,
    );
  }
  addLamp(
    boxBetween(SHIP_X - 2.2, 24.42, bridgeZ + 0.6, SHIP_X - 1.6, 24.52, bridgeZ + 0.9),
  );
  addLamp(
    boxBetween(SHIP_X + 1.6, 24.42, bridgeZ + 0.6, SHIP_X + 2.2, 24.52, bridgeZ + 0.9),
  );

  const mastBase = vec3(SHIP_X, 24.46, -57.5);
  add(
    paintWhite,
    cylinderAlong(0.16, 0.28, 8.5, "y", mastBase.x, mastBase.y + 4.25, mastBase.z, 8),
    superstructureTint,
  );
  add(
    paintWhite,
    boxBetween(
      mastBase.x - 2.4,
      mastBase.y + 5.2,
      mastBase.z - 0.08,
      mastBase.x + 2.4,
      mastBase.y + 5.36,
      mastBase.z + 0.08,
    ),
    superstructureTint,
  );
  add(
    paintWhite,
    boxBetween(
      mastBase.x - 1.3,
      mastBase.y + 7.3,
      mastBase.z - 0.06,
      mastBase.x + 1.3,
      mastBase.y + 7.42,
      mastBase.z + 0.06,
    ),
    superstructureTint,
  );
  add(
    paintWhite,
    boxBetween(
      mastBase.x - 0.5,
      mastBase.y + 3.2,
      mastBase.z,
      mastBase.x + 0.5,
      mastBase.y + 3.3,
      mastBase.z + 1.2,
    ),
    superstructureTint,
  );
  for (const offset of [-2.3, -1.2, 1.2, 2.3]) {
    add(
      steelDark,
      tubeBetween(
        [mastBase.x + offset, mastBase.y + 5.36, mastBase.z],
        [
          mastBase.x + offset,
          mastBase.y + 5.36 + (Math.abs(offset) > 2 ? 3.2 : 1.2),
          mastBase.z,
        ],
        0.012,
        4,
      ),
    );
  }
  add(
    steelDark,
    tubeBetween(
      [mastBase.x, mastBase.y + 8.5, mastBase.z],
      [mastBase.x, mastBase.y + 10.8, mastBase.z],
      0.015,
      4,
    ),
  );
  for (const side of [-1, 1]) {
    add(
      steelDark,
      tubeBetween(
        [mastBase.x + side * 2.3, mastBase.y + 5.3, mastBase.z],
        [SHIP_X + side * 6, 24.5, funnelZBack + 2],
        0.014,
        4,
      ),
    );
  }
  lamps.add(
    octahedronAt(mastBase.x, mastBase.y + 8.7, mastBase.z + 0.3, 0.14),
    [5, 4.6, 3.8],
    0,
  );
  lamps.add(
    octahedronAt(mastBase.x, mastBase.y + 7.6, mastBase.z, 0.12),
    [8, 0.4, 0.25],
    3.4,
    0.6,
    0.4,
  );

  const funnelZ = -62.6;
  add(
    paintWhite,
    boxBetween(
      SHIP_X - 1.7,
      24.4,
      funnelZ - 2.3,
      SHIP_X + 1.7,
      29.3,
      funnelZ + 2.1,
      0.25,
    ),
    [0.2, 0.34, 0.5],
  );
  add(
    paintWhite,
    boxBetween(
      SHIP_X - 1.72,
      27.2,
      funnelZ - 2.32,
      SHIP_X + 1.72,
      28.1,
      funnelZ + 2.12,
      0.1,
    ),
    [0.9, 0.88, 0.8],
  );
  add(
    paintWhite,
    boxBetween(
      SHIP_X - 1.75,
      29.3,
      funnelZ - 2.35,
      SHIP_X + 1.75,
      30.3,
      funnelZ + 2.15,
      0.2,
    ),
    [0.07, 0.07, 0.08],
  );
  for (const offset of [-0.9, 0.5]) {
    add(
      steelDark,
      cylinderAlong(0.28, 0.28, 1.1, "y", SHIP_X, 30.7, funnelZ + offset, 10),
    );
  }
  const logoDecal = env.mats.decal("logo_b");
  add(
    logoDecal.material,
    planeAt(
      2.6,
      2.6 / Math.max(1, logoDecal.aspect || 1),
      SHIP_X - 1.705,
      26.1,
      funnelZ - 0.1,
      -Math.PI / 2,
    ),
  );

  {
    const lifeboatX = SHIP_X - 7.9;
    const lifeboatY = 17.5;
    const lifeboatZ = -61;
    const lifeboatTint = [1.25, 0.42, 0.1];
    const capsule = new THREE.CapsuleGeometry(1.15, 3.6, 4, 12);
    capsule.rotateX(Math.PI / 2);
    capsule.scale(0.95, 0.82, 1);
    capsule.translate(lifeboatX, lifeboatY, lifeboatZ);
    add(paintWhite, capsule, lifeboatTint);
    add(
      paintWhite,
      boxBetween(
        lifeboatX - 0.6,
        lifeboatY + 0.7,
        lifeboatZ - 1.2,
        lifeboatX + 0.6,
        lifeboatY + 1.25,
        lifeboatZ + 0.9,
        0.12,
      ),
      lifeboatTint,
    );
    for (const davitZ of [-2.1, 2.1]) {
      add(
        steelDark,
        beamBetween(
          [SHIP_X - 6.9, 15.9, lifeboatZ + davitZ],
          [lifeboatX - 0.2, lifeboatY + 2.3, lifeboatZ + davitZ],
          0.16,
          0.22,
        ),
      );
      add(
        steelDark,
        tubeBetween(
          [lifeboatX - 0.2, lifeboatY + 2.2, lifeboatZ + davitZ],
          [lifeboatX, lifeboatY + 0.9, lifeboatZ + davitZ * 0.8],
          0.02,
          4,
        ),
      );
    }
  }

  add(
    steelDark,
    tubeBetween(
      [SHIP_X, gunwaleHeight(SHIP_LENGTH), SHIP_Z_ORIGIN - SHIP_LENGTH + 0.4],
      [SHIP_X, gunwaleHeight(SHIP_LENGTH) + 3.4, SHIP_Z_ORIGIN - SHIP_LENGTH - 0.3],
      0.03,
      5,
    ),
  );
  lamps.add(
    octahedronAt(
      SHIP_X,
      gunwaleHeight(SHIP_LENGTH) + 0.6,
      SHIP_Z_ORIGIN - SHIP_LENGTH - 0.1,
      0.1,
    ),
    [4, 3.7, 3],
    0,
  );

  {
    const gangwayTop = vec3(32.55, 13, -51.5);
    const gangwayBottom = vec3(31.4, 1.25, -38.5);
    for (const offset of [-0.4, 0.4]) {
      add(
        steelGalv,
        beamBetween(
          [gangwayTop.x + offset, gangwayTop.y - 0.1, gangwayTop.z],
          [gangwayBottom.x + offset, gangwayBottom.y - 0.1, gangwayBottom.z],
          0.05,
          0.3,
        ),
      );
      add(
        steelGalv,
        tubeBetween(
          [gangwayTop.x + offset, gangwayTop.y + 1, gangwayTop.z],
          [gangwayBottom.x + offset, gangwayBottom.y + 1, gangwayBottom.z],
          0.025,
          5,
        ),
      );
      add(
        steelGalv,
        tubeBetween(
          [gangwayTop.x + offset, gangwayTop.y + 0.5, gangwayTop.z],
          [gangwayBottom.x + offset, gangwayBottom.y + 0.5, gangwayBottom.z],
          0.02,
          4,
        ),
      );
    }
    for (let step = 0; step <= 8; step++) {
      const point = gangwayTop.clone().lerp(gangwayBottom, step / 8);
      for (const offset of [-0.4, 0.4]) {
        add(
          steelGalv,
          tubeBetween(
            [point.x + offset, point.y - 0.1, point.z],
            [point.x + offset, point.y + 1, point.z],
            0.02,
            4,
          ),
        );
      }
    }
    for (let step = 1; step < 44; step++) {
      const point = gangwayTop.clone().lerp(gangwayBottom, step / 44);
      add(
        steelGalv,
        boxBetween(
          point.x - 0.38,
          point.y - 0.02,
          point.z - 0.12,
          point.x + 0.38,
          point.y,
          point.z + 0.12,
        ),
      );
    }
    add(steelGalv, boxBetween(31, 1.15, -38.5, 32, 1.2, -37.3));
    add(steelGalv, beamBetween([31.2, 1.2, -37.9], [29.2, 0.12, -37.9], 0.8, 0.06));
    addRailings(
      hullBatch,
      steelGalv,
      [
        [31, 1.2, -37.32],
        [32, 1.2, -37.32],
        [32, 1.2, -38.5],
      ],
      {
        post: 1.1,
      },
    );
    add(
      steelDark,
      tubeBetween(
        [gangwayTop.x, gangwayTop.y + 3.2, gangwayTop.z + 4],
        [gangwayBottom.x, gangwayBottom.y + 1.2, gangwayBottom.z + 0.3],
        0.014,
        4,
      ),
    );
    add(
      steelDark,
      beamBetween(
        [33.2, 13.2, gangwayTop.z + 4],
        [32.2, 16.4, gangwayTop.z + 4],
        0.14,
        0.14,
      ),
    );
  }

  const addLifeRing = (station, height, anchor, sag) => {
    const point = shipPoint(station, height, -1);
    point.x -= 0.1;
    add(rope, tubeChain(saggingPoints(point, anchor, sag, 12), 0.042, 5));
    const ringCenter = saggingPoints(point, anchor, sag, 12)[3];
    const ringDirection = saggingPoints(point, anchor, sag, 12)[4]
      .clone()
      .sub(ringCenter)
      .normalize();
    const ring = cylinderAlong(0.42, 0.42, 0.012, "y", 0, 0, 0, 12);
    ring.applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(vec3(0, 1, 0), ringDirection),
    );
    ring.translate(ringCenter.x, ringCenter.y, ringCenter.z);
    add(steelGalv, ring);
    add(
      steelDark,
      boxBetween(
        point.x - 0.12,
        point.y - 0.28,
        point.z - 0.35,
        point.x + 0.12,
        point.y + 0.28,
        point.z + 0.35,
        0.05,
      ),
    );
  };
  addLifeRing(4.4, deckHeight(4.4) + 0.55, vec3(29.2, 0.5, -12), 1.3);
  addLifeRing(4.9, deckHeight(4.9) + 0.55, vec3(29.2, 0.36, -12.1), 1.7);
  addLifeRing(1.6, deckHeight(1.6) + 0.6, vec3(29.2, 0.5, -2), 1.6);
  addLifeRing(2.2, deckHeight(2.2) + 0.6, vec3(29.2, 0.36, -2.1), 2.2);
  addLifeRing(
    SHIP_LENGTH - 5,
    deckHeight(SHIP_LENGTH - 5) + 0.6,
    vec3(29.2, 0.5, -82),
    1.6,
  );
  addLifeRing(
    SHIP_LENGTH - 9,
    deckHeight(SHIP_LENGTH - 9) + 0.6,
    vec3(29.2, 0.45, -58),
    1.2,
  );

  for (const z of [-82, -58]) {
    add(steelDark, cylinderAlong(0.2, 0.26, 0.55, "y", 29.2, 0.27, z, 10));
    add(steelDark, cylinderAlong(0.34, 0.3, 0.14, "y", 29.2, 0.6, z, 10));
  }
  for (const z of [-17.6, -37, -54]) {
    add(rubber, cylinderAlong(1.25, 1.25, 2.2, "z", 31.55, WATERLINE_Y + 0.35, z, 14));
    add(
      rubber,
      cylinderAlong(0.45, 1.25, 0.5, "z", 31.55, WATERLINE_Y + 0.35, z + 1.35, 14),
    );
    add(
      rubber,
      cylinderAlong(1.25, 0.45, 0.5, "z", 31.55, WATERLINE_Y + 0.35, z - 1.35, 14),
    );
    add(rope, tubeBetween([31.55, WATERLINE_Y + 1.6, z], [29.9, 0.1, z + 0.6], 0.03, 4));
  }

  const shipRoot = hullBatch.build({
    cast: true,
    recv: true,
  });
  shipRoot.name = "ship";
  const radarBatch = new GeometryBatch();
  radarBatch.add(
    paintWhite,
    boxBetween(-1.25, -0.07, -0.1, 1.25, 0.07, 0.1, 0.02),
    superstructureTint,
  );
  radarBatch.add(
    paintWhite,
    cylinderAlong(0.1, 0.12, 0.25, "y", 0, -0.18, 0, 8),
    superstructureTint,
  );
  const radar = radarBatch.build({
    cast: false,
  });
  radar.position.set(mastBase.x, mastBase.y + 3.62, mastBase.z + 0.8);
  radar.userData.noMerge = true;
  shipRoot.add(radar);
  const colliders = [
    {
      min: [33, -5, SHIP_Z_ORIGIN - SHIP_LENGTH],
      max: [49, 15, -17.5],
    },
    {
      min: [34.9, -5, -17.5],
      max: [47.1, 15.5, -13],
    },
    {
      min: [37.7, -5, -13],
      max: [44.3, 16, -9.3],
    },
    {
      min: [SHIP_X - 7.2, 13, funnelZBack],
      max: [SHIP_X + 7.2, 24.4, funnelZFront],
    },
  ];
  return {
    root: shipRoot,
    radar,
    colliders,
    tris: hullBatch.triangleCount,
    name: "夜鹭号",
  };
}

function buildBoat(env, lamps) {
  const boatBatch = new GeometryBatch();
  const plasticGrey = vertexColorMaterial(env, "plastic_grey");
  const paintOrange = vertexColorMaterial(env, "paint_orange");
  const polymerBlack = env.mats.get("polymer_black");
  const steelGalv = env.mats.get("steel_galv");
  const glass = env.mats.get("glass");
  const add = (material, geometry, tint) => boatBatch.add(material, geometry, tint);
  const plasticTint = [2, 2.02, 2.08];
  const ringTint = [0.5, 0.5, 0.52];
  const ropeTint = [1.9, 1.7, 1.2];
  const profile = [
    [-3.35, 0.5, 1.03],
    [-1.6, 0.5, 1.06],
    [0.5, 0.52, 1.05],
    [1.8, 0.58, 0.93],
    [2.75, 0.68, 0.6],
    [3.3, 0.78, 0.22],
  ];
  const curvePoints = [
    ...profile.map(([x, y, z]) => vec3(x, y, z)),
    vec3(3.43, 0.8, 0),
    ...profile
      .slice()
      .reverse()
      .map(([x, y, z]) => vec3(x, y, -z)),
  ];
  const curve = new THREE.CatmullRomCurve3(curvePoints, false, "centripetal");
  const hullTube = new THREE.TubeGeometry(curve, 60, 0.27, 12, false);
  {
    const uvAttribute = hullTube.attributes.uv;
    const length = curve.getLength();
    for (let index = 0; index < uvAttribute.count; index++) {
      uvAttribute.setXY(
        index,
        uvAttribute.getX(index) * length,
        uvAttribute.getY(index) * 1.7,
      );
    }
  }
  add(plasticGrey, hullTube, plasticTint);
  for (const side of [-1, 1]) {
    add(
      plasticGrey,
      cylinderAlong(0.07, 0.27, 0.42, "x", -3.56, 0.5, side * 1.03, 12),
      plasticTint,
    );
  }
  const ringCount = 11;
  const ringPoints = [];
  for (let index = 0; index < ringCount; index++) {
    const t = 0.04 + (0.92 * index) / (ringCount - 1);
    const point = curve.getPointAt(t);
    const tangent = curve.getTangentAt(t);
    const ring = new THREE.TorusGeometry(0.276, 0.016, 5, 14);
    ring.applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(vec3(0, 0, 1), tangent),
    );
    ring.translate(point.x, point.y, point.z);
    add(plasticGrey, ring, ringTint);
    const hangDirection = vec3(point.x, 0, point.z)
      .sub(vec3(Math.min(point.x, 2.2), 0, 0))
      .normalize();
    ringPoints.push(
      point.clone().addScaledVector(hangDirection, 0.2).add(vec3(0, 0.2, 0)),
    );
  }
  for (let index = 0; index < ringCount - 1; index++) {
    add(
      plasticGrey,
      tubeChain(
        saggingPoints(ringPoints[index], ringPoints[index + 1], 0.1, 4),
        0.012,
        4,
      ),
      ropeTint,
    );
  }

  const stationX = [-3.4, -2, -0.5, 1, 2, 2.8, 3.3];
  const halfBeam = [0.9, 0.93, 0.93, 0.85, 0.62, 0.34, 0.08];
  const deckY = [0.22, 0.22, 0.24, 0.3, 0.42, 0.56, 0.7];
  const keelY = [-0.3, -0.32, -0.33, -0.3, -0.15, 0.15, 0.62];
  const hullPositions = [];
  const pushHullTriangle = (a, b, c) => {
    const normal = b.clone().sub(a).cross(c.clone().sub(a));
    const center = a
      .clone()
      .add(b)
      .add(c)
      .multiplyScalar(1 / 3);
    const outward = vec3(0, center.y - 0.45, center.z);
    if (Math.abs(center.x) > 3.39) outward.set(center.x, 0, 0);
    if (normal.dot(outward) < 0) {
      hullPositions.push(a.x, a.y, a.z, c.x, c.y, c.z, b.x, b.y, b.z);
    } else {
      hullPositions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    }
  };
  for (const side of [-1, 1]) {
    for (let index = 0; index < stationX.length - 1; index++) {
      const keelStart = vec3(stationX[index], keelY[index], 0);
      const keelEnd = vec3(stationX[index + 1], keelY[index + 1], 0);
      const deckStart = vec3(stationX[index], deckY[index], side * halfBeam[index]);
      const deckEnd = vec3(
        stationX[index + 1],
        deckY[index + 1],
        side * halfBeam[index + 1],
      );
      const chineStart = vec3(
        stationX[index],
        0.5 + Math.max(0, deckY[index] - 0.22) * 0.6,
        side * (halfBeam[index] + 0.1),
      );
      const chineEnd = vec3(
        stationX[index + 1],
        0.5 + Math.max(0, deckY[index + 1] - 0.22) * 0.6,
        side * (halfBeam[index + 1] + 0.1),
      );
      pushHullTriangle(keelStart, keelEnd, deckEnd);
      pushHullTriangle(keelStart, deckEnd, deckStart);
      pushHullTriangle(deckStart, deckEnd, chineEnd);
      pushHullTriangle(deckStart, chineEnd, chineStart);
    }
    pushHullTriangle(
      vec3(-3.4, keelY[0], 0),
      vec3(-3.4, deckY[0], side * halfBeam[0]),
      vec3(-3.4, 0.78, side * (halfBeam[0] + 0.1)),
    );
    pushHullTriangle(
      vec3(-3.4, keelY[0], 0),
      vec3(-3.4, 0.78, side * (halfBeam[0] + 0.1)),
      vec3(-3.4, 0.78, 0),
    );
  }
  const hullGeometry = new THREE.BufferGeometry();
  hullGeometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(hullPositions, 3),
  );
  hullGeometry.computeVertexNormals();
  add(polymerBlack, hullGeometry);
  add(plasticGrey, boxBetween(-3.38, 0.2, -0.86, 2.1, 0.26, 0.86), ringTint);
  add(plasticGrey, boxBetween(2, 0.26, -0.62, 2.85, 0.56, 0.62, 0.05), ringTint);
  add(polymerBlack, boxBetween(-3.46, 0.1, -0.92, -3.34, 0.8, 0.92, 0.02));
  add(steelGalv, tubeBetween([3.2, 0.95, -0.12], [3.2, 0.95, 0.12], 0.02, 5));
  add(steelGalv, tubeBetween([3.2, 0.8, 0], [3.2, 0.95, 0], 0.018, 5));
  add(paintOrange, boxBetween(0.3, 0.26, -0.4, 1, 1.12, 0.4, 0.05), [1, 0.9, 0.85]);
  add(polymerBlack, beamBetween([0.28, 1.14, 0], [0.86, 1.3, 0], 0.76, 0.05));
  const windshield = boxBetween(-0.012, 0, -0.42, 0.012, 0.5, 0.42);
  windshield.rotateZ(0.42);
  windshield.translate(0.95, 1.2, 0);
  add(glass, windshield);
  for (const z of [-0.43, 0.43]) {
    add(
      steelGalv,
      tubeBetween(
        [0.95, 1.2, z],
        [0.95 - Math.sin(0.42) * 0.52, 1.2 + Math.cos(0.42) * 0.52, z],
        0.016,
        5,
      ),
    );
  }
  add(
    steelGalv,
    tubeBetween(
      [0.95 - Math.sin(0.42) * 0.52, 1.2 + Math.cos(0.42) * 0.52, -0.43],
      [0.95 - Math.sin(0.42) * 0.52, 1.2 + Math.cos(0.42) * 0.52, 0.43],
      0.016,
      5,
    ),
  );
  const wheel = new THREE.TorusGeometry(0.18, 0.017, 6, 18);
  wheel.rotateY(Math.PI / 2);
  wheel.rotateZ(-0.5);
  wheel.translate(0.2, 1.12, -0.12);
  add(polymerBlack, wheel);
  add(steelGalv, tubeBetween([0.2, 1.12, -0.12], [0.36, 1.03, -0.12], 0.02, 5));
  for (const angle of [0, 2.1, 4.2]) {
    add(
      steelGalv,
      tubeBetween(
        [0.2, 1.12, -0.12],
        [
          0.2 + Math.sin(-0.5) * Math.cos(angle) * -0.17,
          1.12 + Math.cos(-0.5) * Math.cos(angle) * 0.17,
          -0.12 + Math.sin(angle) * 0.17,
        ],
        0.01,
        4,
      ),
    );
  }
  add(polymerBlack, boxBetween(0.34, 1.16, 0.16, 0.5, 1.34, 0.3, 0.02));
  add(steelGalv, tubeBetween([0.42, 1.34, 0.23], [0.36, 1.48, 0.23], 0.012, 4));
  add(steelGalv, tubeBetween([0.35, 0.3, -0.46], [0.35, 1, -0.46], 0.02, 5));
  add(steelGalv, tubeBetween([0.35, 1, -0.46], [0.95, 1, -0.46], 0.02, 5));
  add(steelGalv, tubeBetween([0.35, 0.3, 0.46], [0.35, 1, 0.46], 0.02, 5));
  add(steelGalv, tubeBetween([0.35, 1, 0.46], [0.95, 1, 0.46], 0.02, 5));
  for (const x of [-0.75, -1.75]) {
    add(
      paintOrange,
      boxBetween(x - 0.28, 0.26, -0.2, x + 0.28, 0.82, 0.2, 0.05),
      [1, 0.9, 0.85],
    );
    add(polymerBlack, boxBetween(x - 0.3, 0.82, -0.22, x + 0.3, 0.93, 0.22, 0.04));
    add(
      polymerBlack,
      boxBetween(x - 0.34, 0.93, -0.2, x - 0.26, 1.2, 0.2, 0.03),
    );
    add(
      steelGalv,
      tubeBetween([x + 0.3, 0.6, -0.22], [x + 0.3, 1.02, 0], 0.014, 4),
    );
    add(
      steelGalv,
      tubeBetween([x + 0.3, 0.6, 0.22], [x + 0.3, 1.02, 0], 0.014, 4),
    );
  }
  add(paintOrange, boxBetween(-2.9, 0.26, -0.3, -2.45, 0.58, 0.3, 0.04), [1.1, 0.5, 0.4]);
  for (const side of [-1, 1]) {
    add(
      steelGalv,
      tubeBetween([-2.95, 0.55, side * 0.9], [-2.75, 2, side * 0.55], 0.03, 6),
    );
    add(
      steelGalv,
      tubeBetween([-2.3, 0.55, side * 0.9], [-2.75, 1.3, side * 0.7], 0.022, 5),
    );
  }
  add(steelGalv, tubeBetween([-2.75, 2, -0.55], [-2.75, 2, 0.55], 0.03, 6));
  add(steelGalv, boxBetween(-2.88, 2, -0.2, -2.62, 2.04, 0.2));
  add(polymerBlack, cylinderAlong(0.05, 0.06, 0.1, "y", -2.75, 2.09, 0, 8));
  add(polymerBlack, tubeBetween([-2.75, 2, 0.42], [-2.9, 3.7, 0.46], 0.011, 5));
  add(polymerBlack, cylinderAlong(0.16, 0.16, 0.07, "y", -2.75, 2.1, -0.36, 10));
  for (const z of [-0.36, 0.36]) {
    add(steelGalv, boxBetween(-3.6, 0.42, z - 0.16, -3.44, 0.78, z + 0.16, 0.02));
    add(
      polymerBlack,
      boxBetween(-4.1, 0.78, z - 0.23, -3.48, 1.4, z + 0.23, 0.09),
    );
    add(
      plasticGrey,
      boxBetween(-4.11, 1, z - 0.235, -3.47, 1.05, z + 0.235),
      [1.4, 1.4, 1.4],
    );
    add(
      polymerBlack,
      boxBetween(-3.92, -0.05, z - 0.085, -3.62, 0.8, z + 0.085, 0.03),
    );
    add(
      polymerBlack,
      boxBetween(-4.02, -0.52, z - 0.04, -3.6, -0.05, z + 0.04, 0.015),
    );
    add(polymerBlack, cylinderAlong(0.07, 0.03, 0.42, "x", -3.9, -0.3, z, 8));
  }
  for (const x of [-1.8, 0.4, 1.7]) {
    add(
      paintOrange,
      cylinderAlong(0.11, 0.11, 0.42, "y", x, 0.42, 1.36, 10),
      [1.2, 0.8, 0.7],
    );
    add(
      plasticGrey,
      tubeBetween([x, 0.63, 1.36], [x, 0.78, 1.12], 0.01, 4),
      ropeTint,
    );
  }
  const horn = new THREE.TorusGeometry(0.26, 0.07, 6, 16);
  horn.rotateY(Math.PI / 2);
  horn.translate(1.02, 0.72, 0);
  add(paintOrange, horn, [1.3, 0.6, 0.45]);

  const hullGroup = boatBatch.build({
    cast: true,
    recv: true,
  });
  lamps.add(octahedronAt(-2.75, 2.2, 0, 0.075), [1.2, 11, 3.2], 1.5, 0, 0.1);
  lamps.add(octahedronAt(-2.75, 2.2, 0, 0.074), [1.2, 11, 3.2], 1.5, 0.2, 0.08);
  const lampMesh = lamps.build();
  if (lampMesh) {
    lampMesh.frustumCulled = false;
    hullGroup.add(lampMesh);
  }
  const root = new THREE.Group();
  root.name = "boat";
  root.add(hullGroup);
  root.userData.noMerge = true;
  return {
    root,
    hullGrp: hullGroup,
    tris: boatBatch.triangleCount,
  };
}

const REFERENCE_COLOR = new THREE.Color(12172214);
const colorRatio = (color, intensity = 1) => {
  const parsed = new THREE.Color(color);
  return [
    (intensity * parsed.r) / REFERENCE_COLOR.r,
    (intensity * parsed.g) / REFERENCE_COLOR.g,
    (intensity * parsed.b) / REFERENCE_COLOR.b,
  ];
};
const WINDOW_TINTS = [
  8200729, 8200729, 6957596, 2047846, 2047846, 2307146, 2906692, 2906692, 11751962,
  9062946, 5922920, 5922920, 4146764, 2055523, 10121752, 8093308, 6962468, 6962468,
].map((color) => colorRatio(color));
const BUILDING_COLORS = [
  [0.6, 0.17, 0.13],
  [0.17, 0.29, 0.5],
  [0.2, 0.42, 0.3],
  [0.76, 0.35, 0.12],
  [0.78, 0.6, 0.16],
  [0.8, 0.81, 0.78],
  [0.4, 0.43, 0.47],
  [0.16, 0.42, 0.45],
  [0.55, 0.2, 0.15],
  [0.2, 0.3, 0.45],
];
const distanceFade = (x, z) =>
  1 - 0.6 * smoothStepRange(38, 160, Math.hypot(x + 5, z));

function buildSkyline(env, lamps) {
  const skylineBatch = new GeometryBatch();
  const paintWhite = vertexColorMaterial(env, "paint_white");
  const random = createSeededRandom(90417);
  const lampWarm = [5.5, 4.3, 2.9];
  const lampRed = [8, 0.45, 0.25];
  const scratchWindowColor = [0, 0, 0];

  const litWindowColor = (baseColor, x, y, z, brightness = 1) => {
    const facadeNoise = valueNoise3(x * 0.23 + 1.3, y * 0.31, z * 0.23 + 7.7);
    const litNoise = valueNoise3(x * 1.9 + 4.1, 2.2, z * 1.9 + 9.3);
    const fade =
      brightness *
      (0.56 + 0.52 * facadeNoise) *
      (0.62 + 0.38 * smoothStepRange(0, 5, y));
    let red = baseColor[0] * fade;
    let green = baseColor[1] * fade;
    let blue = baseColor[2] * fade;
    if (litNoise > 0.62) {
      const warm = Math.min(1, (litNoise - 0.62) / 0.3) * 0.55;
      red = red * (1 - warm) + 0.3 * warm * fade;
      green = green * (1 - warm) + 0.15 * warm * fade;
      blue = blue * (1 - warm) + 0.08 * warm * fade;
    }
    scratchWindowColor[0] = red;
    scratchWindowColor[1] = green;
    scratchWindowColor[2] = blue;
    return scratchWindowColor;
  };

  const addBuilding = (geometry, tint) => {
    if (!geometry) return;
    if (Array.isArray(geometry)) {
      for (const entry of geometry) addBuilding(entry, tint);
      return;
    }
    geometry.computeBoundingBox();
    const bounds = geometry.boundingBox;
    const centerX = (bounds.min.x + bounds.max.x) / 2;
    const centerZ = (bounds.min.z + bounds.max.z) / 2;
    if (centerX < 31) {
      const fade = distanceFade(centerX, centerZ);
      setVertexColors(geometry, (x, y, z) =>
        litWindowColor(tint, x, y, z, fade),
      );
      skylineBatch.add(paintWhite, geometry);
    } else {
      skylineBatch.add(paintWhite, geometry, tint);
    }
  };

  const facePositions = [];
  const faceNormals = [];
  const faceUvs = [];
  const faceColors = [];

  const pushFaceQuad = (vertices, normal, colors) => {
    const edgeA = [
      vertices[1][0] - vertices[0][0],
      vertices[1][1] - vertices[0][1],
      vertices[1][2] - vertices[0][2],
    ];
    const edgeB = [
      vertices[3][0] - vertices[0][0],
      vertices[3][1] - vertices[0][1],
      vertices[3][2] - vertices[0][2],
    ];
    const facingAway =
      (edgeA[1] * edgeB[2] - edgeA[2] * edgeB[1]) * normal[0] +
        (edgeA[2] * edgeB[0] - edgeA[0] * edgeB[2]) * normal[1] +
        (edgeA[0] * edgeB[1] - edgeA[1] * edgeB[0]) * normal[2] <
      0;
    const order = facingAway ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
    for (const index of order) {
      const vertex = vertices[index];
      facePositions.push(vertex[0], vertex[1], vertex[2]);
      faceNormals.push(normal[0], normal[1], normal[2]);
      faceColors.push(colors[index][0], colors[index][1], colors[index][2]);
      if (Math.abs(normal[0]) > 0.5) faceUvs.push(vertex[2], vertex[1]);
      else if (Math.abs(normal[1]) > 0.5) faceUvs.push(vertex[0], vertex[2]);
      else faceUvs.push(vertex[0], vertex[1]);
    }
  };

  const eastNormal = [0.866, -0.5, 0];
  const buildFaceColors = (baseColor, corners, brightness) =>
    corners.map((corner) =>
      litWindowColor(
        baseColor,
        corner[0],
        corner[1],
        corner[2],
        brightness,
      ).slice(),
    );

  function addFacade(
    xMin,
    yMin,
    zMin,
    xMax,
    yMax,
    zMax,
    baseColor,
    faces,
    brightness,
  ) {
    for (const face of faces) {
      let vertices;
      let normal;
      if (face === "E") {
        vertices = [
          [xMax, yMin, zMax],
          [xMax, yMin, zMin],
          [xMax, yMax, zMin],
          [xMax, yMax, zMax],
        ];
        normal = eastNormal;
      } else if (face === "W") {
        vertices = [
          [xMin, yMin, zMin],
          [xMin, yMin, zMax],
          [xMin, yMax, zMax],
          [xMin, yMax, zMin],
        ];
        normal = [-1, 0, 0];
      } else if (face === "S") {
        vertices = [
          [xMin, yMin, zMax],
          [xMax, yMin, zMax],
          [xMax, yMax, zMax],
          [xMin, yMax, zMax],
        ];
        normal = [0, 0, 1];
      } else if (face === "N") {
        vertices = [
          [xMax, yMin, zMin],
          [xMin, yMin, zMin],
          [xMin, yMax, zMin],
          [xMax, yMax, zMin],
        ];
        normal = [0, 0, -1];
      } else {
        vertices = [
          [xMin, yMax, zMax],
          [xMax, yMax, zMax],
          [xMax, yMax, zMin],
          [xMin, yMax, zMin],
        ];
        normal = [0, 1, 0];
      }
      const colors = buildFaceColors(
        baseColor,
        vertices,
        face === "T" ? brightness * 0.8 : face === "E" ? brightness * 0.92 : brightness,
      );
      if (yMin < 0.1 && face !== "T") {
        for (const index of [0, 1]) {
          colors[index][0] *= 0.62;
          colors[index][1] *= 0.62;
          colors[index][2] *= 0.62;
        }
      }
      pushFaceQuad(vertices, normal, colors);
    }
  }

  function addBuildingRow(
    buildingXs,
    zStart,
    zEnd,
    { faceZ = 0, ribs = false, doorRows = 0, west = false } = {},
  ) {
    const direction = Math.sign(zEnd - zStart);
    const rows = [];
    for (
      let z = zStart, slot = 1;
      direction > 0 ? z < zEnd : z > zEnd;
      z += direction * 2.62, slot++
    ) {
      if (slot % 8 >= 1 && slot % 8 <= 5) {
        rows.push({
          z,
          block: Math.floor(slot / 8),
          first: slot === 1,
        });
      }
    }
    const floorMatrix = rows.map((row) =>
      buildingXs.map((x) => {
        const noise = valueNoise3(x * 0.04 + 3, 0.5, row.z * 0.05 + 7);
        let floors = Math.round(0.2 + noise * 5.4 + (random() - 0.5) * 2.4);
        if (!row.first && random() < 0.07) floors = 0;
        return Math.max(row.first ? 2 : 0, Math.min(5, floors));
      }),
    );
    const floorsAt = (rowIndex, columnIndex) =>
      rowIndex >= 0 &&
      rowIndex < rows.length &&
      columnIndex >= 0 &&
      columnIndex < buildingXs.length
        ? floorMatrix[rowIndex][columnIndex]
        : 0;

    rows.forEach((row, rowIndex) =>
      buildingXs.forEach((x, columnIndex) => {
        const floorCount = floorMatrix[rowIndex][columnIndex];
        const z = row.z;
        const brightness = distanceFade(x, z);
        const detailed =
          Math.max(Math.abs(x + 5) - 40, Math.abs(z) - 30) < 55;
        const neighborsClose = (a, b) =>
          a >= 0 &&
          b >= 0 &&
          a < buildingXs.length &&
          b < buildingXs.length &&
          Math.abs(buildingXs[a] - buildingXs[b]) < 12.8;
        for (let floor = 0; floor < floorCount; floor++) {
          const windowTint =
            WINDOW_TINTS[Math.floor(random() * WINDOW_TINTS.length)];
          const windowBrightness = 0.6 + random() * 0.4;
          const floorColor = [
            windowTint[0] * windowBrightness,
            windowTint[1] * windowBrightness,
            windowTint[2] * windowBrightness,
          ];
          const jitter = (random() - 0.5) * 0.22;
          const floorY = floor * 2.6;
          const xMin = x - 6.095 + jitter;
          const xMax = x + 6.095 + jitter;
          const zMin = z - 1.22;
          const zMax = z + 1.22;
          let faces = floor === floorCount - 1 ? "T" : "";
          for (const side of faceZ ? [faceZ] : [-1, 1]) {
            const neighborRow = rowIndex + side * direction;
            if (
              !(
                neighborRow >= 0 &&
                neighborRow < rows.length &&
                rows[neighborRow].block === row.block &&
                Math.abs(rows[neighborRow].z - z) < 2.7
              ) ||
              floorsAt(neighborRow, columnIndex) <= floor
            ) {
              faces += side > 0 ? "S" : "N";
            }
          }
          const eastOpen =
            !(
              neighborsClose(columnIndex - 1, columnIndex) &&
              floorsAt(rowIndex, columnIndex - 1) > floor
            );
          const westOpen =
            !west &&
            !(
              neighborsClose(columnIndex + 1, columnIndex) &&
              floorsAt(rowIndex, columnIndex + 1) > floor
            );
          if (eastOpen) faces += "E";
          if (westOpen) faces += "W";
          addFacade(
            xMin,
            floorY,
            zMin,
            xMax,
            floorY + 2.59,
            zMax,
            floorColor,
            faces,
            brightness,
          );
          const darkFloorColor = [
            floorColor[0] * 0.45,
            floorColor[1] * 0.45,
            floorColor[2] * 0.45,
          ];
          const ribSides = row.first
            ? faceZ
              ? [faceZ]
              : [-direction]
            : columnIndex === 0 && west && Math.abs(z) < 42
              ? [-1, 1].filter((side) => faces.includes(side > 0 ? "S" : "N"))
              : [];
          if (ribs && detailed && ribSides.length) {
            for (const side of ribSides) {
              const frontZ = side > 0 ? zMax : zMin;
              const ribZ = frontZ + side * 0.04;
              const ribBottomY = floorY + 0.15;
              const ribTopY = floorY + 2.45;
              const ribColor = [
                floorColor[0] * 0.7,
                floorColor[1] * 0.7,
                floorColor[2] * 0.7,
              ];
              for (let ribX = xMin + 0.24; ribX < xMax - 0.3; ribX += 0.575) {
                let quad = [
                  [ribX, ribBottomY, frontZ],
                  [ribX + 0.07, ribBottomY, ribZ],
                  [ribX + 0.07, ribTopY, ribZ],
                  [ribX, ribTopY, frontZ],
                ];
                pushFaceQuad(
                  quad,
                  [-0.5, 0, side * 0.87],
                  buildFaceColors(ribColor, quad, brightness),
                );
                quad = [
                  [ribX + 0.07, ribBottomY, ribZ],
                  [ribX + 0.2, ribBottomY, ribZ],
                  [ribX + 0.2, ribTopY, ribZ],
                  [ribX + 0.07, ribTopY, ribZ],
                ];
                pushFaceQuad(
                  quad,
                  [0, 0, side],
                  buildFaceColors(floorColor, quad, brightness),
                );
                quad = [
                  [ribX + 0.2, ribBottomY, ribZ],
                  [ribX + 0.27, ribBottomY, frontZ],
                  [ribX + 0.27, ribTopY, frontZ],
                  [ribX + 0.2, ribTopY, ribZ],
                ];
                pushFaceQuad(
                  quad,
                  [0.42, -0.52, side * 0.74],
                  buildFaceColors(ribColor, quad, brightness),
                );
              }
              for (const [edgeY, otherY] of [
                [floorY, ribBottomY],
                [ribTopY, floorY + 2.59],
              ]) {
                const edgeZ = frontZ + side * 0.05;
                let quad = [
                  [xMin, edgeY, edgeZ],
                  [xMax, edgeY, edgeZ],
                  [xMax, otherY, edgeZ],
                  [xMin, otherY, edgeZ],
                ];
                pushFaceQuad(
                  quad,
                  [0, 0, side],
                  buildFaceColors(darkFloorColor, quad, brightness),
                );
                quad = [
                  [xMin, otherY, frontZ],
                  [xMax, otherY, frontZ],
                  [xMax, otherY, edgeZ],
                  [xMin, otherY, edgeZ],
                ];
                pushFaceQuad(
                  quad,
                  [0, edgeY === ribBottomY ? 1 : -1, 0],
                  buildFaceColors(darkFloorColor, quad, brightness),
                );
              }
            }
          }
          if (eastOpen && columnIndex === 0 && rowIndex < doorRows) {
            const doorOuterX = xMax + 0.03;
            const doorInnerX = xMax + 0.055;
            const doorBottomY = floorY + 0.02;
            const doorTopY = floorY + 2.57;
            const doorColor = [
              floorColor[0] * 0.55,
              floorColor[1] * 0.55,
              floorColor[2] * 0.55,
            ];
            const frameColor = [0.34, 0.35, 0.36];
            const glassColor = [0.05, 0.05, 0.055];
            const addDoorQuad = (atX, zNear, zFar, yStart, yEnd, tint) => {
              const quad = [
                [atX, yStart, zFar],
                [atX, yStart, zNear],
                [atX, yEnd, zNear],
                [atX, yEnd, zFar],
              ];
              const colors = buildFaceColors(tint, quad, brightness);
              if (floorY < 0.1 && yStart < 0.3) {
                for (const index of [0, 1]) {
                  colors[index][0] *= 0.62;
                  colors[index][1] *= 0.62;
                  colors[index][2] *= 0.62;
                }
              }
              pushFaceQuad(quad, eastNormal, colors);
            };
            addDoorQuad(
              doorOuterX,
              zMin,
              zMin + 0.13,
              doorBottomY,
              doorTopY,
              doorColor,
            );
            addDoorQuad(
              doorOuterX,
              zMax - 0.13,
              zMax,
              doorBottomY,
              doorTopY,
              doorColor,
            );
            addDoorQuad(
              doorOuterX,
              zMin + 0.13,
              zMax - 0.13,
              floorY,
              floorY + 0.15,
              doorColor,
            );
            addDoorQuad(
              doorOuterX,
              zMin + 0.13,
              zMax - 0.13,
              floorY + 2.44,
              floorY + 2.59,
              doorColor,
            );
            addDoorQuad(
              doorOuterX,
              z - 0.018,
              z + 0.018,
              floorY + 0.15,
              floorY + 2.44,
              glassColor,
            );
            for (const mullion of [-0.8, -0.32, 0.32, 0.8]) {
              addDoorQuad(
                doorInnerX,
                z + mullion - 0.024,
                z + mullion + 0.024,
                floorY + 0.1,
                floorY + 2.5,
                frameColor,
              );
              if (rowIndex < 8) {
                for (const panelY of [0.32, 2.2]) {
                  addDoorQuad(
                    doorInnerX + 0.01,
                    z + mullion - 0.07,
                    z + mullion + 0.07,
                    floorY + panelY,
                    floorY + panelY + 0.09,
                    frameColor,
                  );
                }
              }
            }
            if (rowIndex < 8) {
              for (const mullion of [-0.56, 0.56]) {
                addDoorQuad(
                  doorInnerX + 0.01,
                  z + mullion - 0.1,
                  z + mullion + 0.1,
                  floorY + 1.02,
                  floorY + 1.1,
                  frameColor,
                );
              }
            }
          }
        }
      }),
    );
  }

  const skylineXs = [-48.6, -61.2, -73.8, -90.5, -103.1, -115.7, -132, -144.6];
  const innerSkylineXs = [6.3, -6.3, -18.9, -31.5];
  addBuildingRow(skylineXs, -4.9, -112, {
    ribs: true,
    doorRows: 15,
    west: true,
  });
  addBuildingRow(skylineXs, 14.9, 112, {
    ribs: true,
    doorRows: 15,
    west: true,
  });
  addBuildingRow(innerSkylineXs, -36.4, -110, {
    faceZ: 1,
    ribs: true,
    doorRows: 12,
  });
  addBuildingRow(innerSkylineXs, 33.9, 110, {
    faceZ: -1,
    ribs: true,
    doorRows: 12,
  });
  {
    const faceGeometry = new THREE.BufferGeometry();
    faceGeometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(facePositions, 3),
    );
    faceGeometry.setAttribute(
      "normal",
      new THREE.Float32BufferAttribute(faceNormals, 3),
    );
    faceGeometry.setAttribute("uv", new THREE.Float32BufferAttribute(faceUvs, 2));
    faceGeometry.setAttribute(
      "color",
      new THREE.Float32BufferAttribute(faceColors, 3),
    );
    skylineBatch.add(paintWhite, faceGeometry);
  }

  const towerColorA = colorRatio(5922920, 0.85);
  const railDark = [0.1, 0.1, 0.11];
  const concreteTint = [0.36, 0.38, 0.4];
  const towerColorB = colorRatio(12159516, 0.5);
  const lightConcrete = [0.5, 0.5, 0.48];

  function addTower(x, z, color, roofOffset, roofDrop) {
    const towerColor = color;
    const towerBand = [towerColor[0] * 0.7, towerColor[1] * 0.7, towerColor[2] * 0.7];
    for (const side of [-1, 1]) {
      const rowZ = z + side * 9.5;
      for (const corner of [-1, 1]) {
        const columnX = x + corner * 7.5;
        addBuilding(
          boxBetween(columnX - 1.5, 0.05, rowZ - 0.28, columnX + 1.5, 0.8, rowZ + 0.28),
          railDark,
        );
        addBuilding(
          boxBetween(columnX - 0.36, 0.8, rowZ - 0.36, columnX + 0.36, 19.1, rowZ + 0.36),
          towerColor,
        );
        addBuilding(
          boxBetween(columnX - 0.4, 6.9, rowZ - 0.4, columnX + 0.4, 7, rowZ + 0.4),
          towerBand,
        );
        addBuilding(
          boxBetween(columnX - 0.4, 13, rowZ - 0.4, columnX + 0.4, 13.1, rowZ + 0.4),
          towerBand,
        );
        addBuilding(
          beamBetween(
            [columnX, 14.6, rowZ],
            [columnX - corner * 3.2, 19.1, rowZ],
            0.3,
            0.3,
          ),
          towerColor,
        );
      }
      addBuilding(
        boxBetween(x - 9.3, 0.8, rowZ - 0.4, x + 9.3, 1.7, rowZ + 0.4),
        towerColor,
      );
      addBuilding(
        boxBetween(x - 8, 19.1, rowZ - 0.45, x + 8, 20.2, rowZ + 0.45),
        towerColor,
      );
      addBuilding(
        boxBetween(x - 2.4, 1.7, rowZ - 0.5, x + 0.8, 3.9, rowZ + 0.5),
        lightConcrete,
      );
    }
    for (const side of [-1, 1]) {
      const railX = x + side * 3.3;
      const railStartZ = z - 9.5 - 5.6;
      const railEndZ = z + 9.5 + 5.6;
      addBuilding(
        boxBetween(railX - 0.45, 20.2, railStartZ, railX + 0.45, 21.9, railEndZ),
        towerColor,
      );
      for (let railZ = railStartZ + 4.4; railZ < railEndZ; railZ += 4.4) {
        addBuilding(
          boxBetween(
            railX - 0.48,
            20.15,
            railZ - 0.03,
            railX + 0.48,
            21.95,
            railZ + 0.03,
          ),
          towerBand,
        );
      }
      addBuilding(
        boxBetween(
          railX + side * 0.45,
          21,
          railStartZ,
          railX + side * 1.3,
          21.05,
          railEndZ,
        ),
        concreteTint,
      );
      addRailings(
        railingSink,
        null,
        [
          [railX + side * 1.27, 21.05, railStartZ],
          [railX + side * 1.27, 21.05, railEndZ],
        ],
        {
          post: 3.3,
          r: 0.035,
          mid: false,
          tint: towerColorB,
        },
      );
      addBuilding(
        tubeBetween(
          [railX, 20.2, z - 9.5 + 0.5],
          [railX, 20.2, z + 9.5 - 0.5],
          0.05,
          4,
        ),
        railDark,
      );
    }
    for (const capZ of [z - 9.5 - 5.4, z + 9.5 + 5.4]) {
      addBuilding(
        boxBetween(x - 3.3, 20.4, capZ - 0.25, x + 3.3, 21.7, capZ + 0.25),
        towerColor,
      );
    }
    const roofZ = z + roofOffset;
    addBuilding(
      boxBetween(x - 4, 21.9, roofZ - 2.3, x + 4, 22.5, roofZ + 2.3),
      towerColorB,
    );
    addBuilding(
      boxBetween(x - 2.6, 22.5, roofZ - 1.7, x + 1.4, 24.5, roofZ + 1.7),
      lightConcrete,
    );
    addBuilding(
      boxBetween(x + 1.8, 22.5, roofZ - 0.9, x + 3.4, 23.3, roofZ + 0.9),
      railDark,
    );
    addBuilding(
      boxBetween(x + 4.3, 17.2, roofZ - 1, x + 6.1, 19.5, roofZ + 1),
      lightConcrete,
    );
    addBuilding(
      boxBetween(
        x + 4.4,
        18.2,
        roofZ - 1.02,
        x + 6.12,
        19.2,
        roofZ + 1.02,
      ),
      [0.08, 0.1, 0.12],
    );
    for (const signOffset of [-0.9, 0.9]) {
      addBuilding(
        boxBetween(
          x + 4.9,
          19.5,
          roofZ + signOffset - 0.06,
          x + 5.05,
          21.9,
          roofZ + signOffset + 0.06,
        ),
        towerColorB,
      );
    }
    const roofTopY = 21.9 - roofDrop;
    for (const beamX of [-2.2, 2.2]) {
      for (const beamZ of [-0.8, 0.8]) {
        addBuilding(
          tubeBetween(
            [x + beamX, 21.9, roofZ + beamZ],
            [x + beamX, roofTopY, roofZ + beamZ],
            0.03,
            4,
          ),
          railDark,
        );
      }
    }
    addBuilding(
      boxBetween(
        x - 6.1,
        roofTopY - 0.4,
        roofZ - 1.22,
        x + 6.1,
        roofTopY,
        roofZ + 1.22,
      ),
      towerColorB,
    );
    addBuilding(
      boxBetween(
        x - 2.4,
        roofTopY,
        roofZ - 0.9,
        x + 2.4,
        roofTopY + 0.5,
        roofZ + 0.9,
      ),
      towerColorB,
    );
    {
      const stairX = x - 7.5 - 0.5;
      const stairZ = z - 9.5;
      let stairY = 1.7;
      for (let step = 0; step < 6; step++) {
        const stepStartZ = stairZ + (step % 2 ? 1.9 : -1.9);
        const stepEndZ = stairZ + (step % 2 ? -1.9 : 1.9);
        const stepTopY = Math.min(20.2, stairY + 3.1);
        addBuilding(
          beamBetween(
            [stairX, stairY, stepStartZ],
            [stairX, stepTopY, stepEndZ],
            0.6,
            0.07,
          ),
          concreteTint,
        );
        addBuilding(
          tubeBetween(
            [stairX - 0.3, stairY + 1, stepStartZ],
            [stairX - 0.3, stepTopY + 1, stepEndZ],
            0.03,
            4,
          ),
          towerColorB,
        );
        addBuilding(
          boxBetween(
            stairX - 0.35,
            stepTopY - 0.04,
            stepEndZ - 0.5,
            stairX + 0.35,
            stepTopY,
            stepEndZ + 0.5,
          ),
          concreteTint,
        );
        stairY = stepTopY;
      }
      for (const railOffset of [-2.4, 2.4]) {
        addBuilding(
          boxBetween(
            stairX - 0.3,
            1.7,
            stairZ + railOffset - 0.05,
            stairX - 0.2,
            20.2,
            stairZ + railOffset + 0.05,
          ),
          towerBand,
        );
      }
      addBuilding(
        cylinderAlong(1.25, 1.25, 0.5, "z", x + 7.5 + 1, 3.3, z + 9.5 + 0.9, 12),
        towerColorB,
      );
      addBuilding(
        cylinderAlong(0.5, 0.5, 0.6, "z", x + 7.5 + 1, 3.3, z + 9.5 + 0.9, 8),
        railDark,
      );
      for (const pipeOffset of [-0.2, 0.2]) {
        addBuilding(
          tubeBetween(
            [x + 7.5 + 0.45, 1.7, z - 9.5 + pipeOffset],
            [x + 7.5 + 0.45, 20.2, z - 9.5 + pipeOffset],
            0.022,
            4,
          ),
          concreteTint,
        );
      }
    }
    lamps.add(octahedronAt(x, 24.9, roofZ, 0.3), lampRed, 3.1, random(), 0.4);
    lamps.add(octahedronAt(x - 3.3, 20, z - 4, 0.24), lampWarm, 0);
    lamps.add(octahedronAt(x + 3.3, 20, z + 4, 0.24), lampWarm, 0);
  }

  const railingSink = {
    add: (_material, geometry, tint) => addBuilding(geometry, tint),
  };
  const towerColorC = colorRatio(6172444, 0.7);
  addTower(-61, -52.06, towerColorA, -3, 4.5);
  addTower(-61, 41.1, towerColorC, 5, 9);
  addTower(-103, -10.14, towerColorC, 2, 3);
  addTower(-6, -62.6, towerColorA, -6, 7);
  addTower(-12, 60.1, towerColorA, 4, 5);
  for (const [x, z, height] of [
    [-67.5, -22, 32],
    [-67.5, 31, 32],
    [-122, 4, 34],
    [-12.6, -53, 30],
    [-12.6, 51, 30],
    [-140, -84, 34],
    [-96, 96, 34],
    [0.2, -100, 30],
    [-52, -70, 28],
    [-55, 72, 28],
    [-84, -45, 34],
    [-84, 24, 34],
    [-25, -84, 30],
    [-28, 90, 30],
    [-120, 60, 34],
    [10.5, 49, 26],
  ]) {
    addBuilding(cylinderAlong(0.14, 0.3, height, "y", x, height / 2, z, 6), concreteTint);
    addBuilding(
      cylinderAlong(1.5, 1.5, 0.18, "y", x, height - 0.5, z, 8),
      railDark,
    );
    for (const [offsetX, offsetZ] of [
      [-1.4, 0],
      [1.4, 0],
      [0, -1.4],
      [0, 1.4],
    ]) {
      addBuilding(
        boxBetween(
          x + offsetX - 0.25,
          height - 0.95,
          z + offsetZ - 0.25,
          x + offsetX + 0.25,
          height - 0.6,
          z + offsetZ + 0.25,
        ),
        railDark,
      );
      lamps.add(
        octahedronAt(x + offsetX, height - 1.05, z + offsetZ, 0.2),
        lampWarm,
        0,
      );
    }
  }
  for (const [x, z, height] of [
    [-158, -30, 62],
    [-76, -128, 48],
    [-150, 104, 54],
  ]) {
    const corners = [
      [-1.1, -0.638],
      [1.1, -0.638],
      [0, 1.265],
    ];
    for (const [offsetX, offsetZ] of corners) {
      addBuilding(
        tubeBetween(
          [x + offsetX, 0, z + offsetZ],
          [x + offsetX * 0.3, height, z + offsetZ * 0.3],
          0.07,
          4,
        ),
        [0.42, 0.14, 0.1],
      );
    }
    for (let level = 3, band = 0; level < height; level += 6, band++) {
      for (let corner = 0; corner < 3; corner++) {
        const start = corners[corner];
        const end = corners[(corner + 1) % 3];
        const startScale = 1 - (0.7 * level) / height;
        const endScale = 1 - (0.7 * Math.min(height, level + 6)) / height;
        addBuilding(
          tubeBetween(
            [x + start[0] * startScale, level, z + start[1] * startScale],
            [
              x + end[0] * endScale,
              Math.min(height, level + 6),
              z + end[1] * endScale,
            ],
            0.04,
            3,
          ),
          band % 2 ? lightConcrete : [0.42, 0.14, 0.1],
        );
      }
    }
    for (const angle of [0.5, 2.6, 4.7]) {
      addBuilding(
        tubeBetween(
          [x, height * 0.72, z],
          [x + Math.cos(angle) * height * 0.5, 0, z + Math.sin(angle) * height * 0.5],
          0.025,
          3,
        ),
        railDark,
      );
    }
    addBuilding(tubeBetween([x, height, z], [x, height + 5, z], 0.04, 3), railDark);
    addBuilding(
      boxBetween(
        x - 0.9,
        height * 0.8,
        z - 0.25,
        x + 0.9,
        height * 0.8 + 1.6,
        z + 0.25,
      ),
      lightConcrete,
    );
    lamps.add(octahedronAt(x, height + 0.4, z, 0.35), lampRed, 2.4, random(), 0.45);
    lamps.add(octahedronAt(x, height * 0.55, z, 0.28), lampRed, 0);
  }
  for (const [x, z, length] of [
    [-178, -70, 90],
    [-182, 40, 110],
    [-60, -150, 70],
    [-70, 150, 80],
  ]) {
    const alongZ = Math.abs(z) > 120;
    const addOrientedBox = (offsetA, yMin, offsetB, endA, yMax, endB, tint) =>
      addBuilding(
        alongZ
          ? boxBetween(x + offsetA, yMin, z + offsetB, x + endA, yMax, z + endB)
          : boxBetween(x + offsetB, yMin, z + offsetA, x + endB, yMax, z + endA),
        tint,
      );
    addOrientedBox(-length / 2, 0, -16, length / 2, 9.5, 16, [0.2, 0.22, 0.24]);
    addOrientedBox(
      -length / 2,
      9.5,
      -16.4,
      length / 2,
      9.9,
      16.4,
      [0.12, 0.12, 0.13],
    );
    addOrientedBox(-length / 2, 9.9, -10, length / 2, 12.2, 10, [0.17, 0.18, 0.2]);
    addOrientedBox(
      -length / 2 + 4,
      12.2,
      -1.2,
      length / 2 - 4,
      13.3,
      1.2,
      [0.13, 0.13, 0.14],
    );
    for (let offset = -length / 2 + 6; offset < length / 2 - 5; offset += 12) {
      addOrientedBox(
        offset - 0.25,
        0,
        -16.2,
        offset + 0.25,
        9.5,
        16.2,
        [0.13, 0.14, 0.15],
      );
      if ((offset | 0) % 3 === 0) {
        addOrientedBox(
          offset + 2,
          0,
          -16.1,
          offset + 8,
          6.2,
          16.1,
          [0.06, 0.06, 0.07],
        );
      }
    }
  }
  buildCrane(env, lamps, { into: skylineBatch, mat: paintWhite, dz: 66 });
  [
    [-132, 1.15, true, [0.14, 0.17, 0.21]],
    [-186, 1.25, false, [0.14, 0.17, 0.21]],
    [-252, 1.35, true, [0.26, 0.12, 0.06]],
    [-336, 1.4, false, [0.26, 0.12, 0.06]],
    [128, 1.2, false, [0.14, 0.17, 0.21]],
    [182, 1.3, true, [0.24, 0.25, 0.27]],
    [250, 1.4, false, [0.24, 0.25, 0.27]],
    [330, 1.45, true, [0.26, 0.12, 0.06]],
  ].forEach(([z, scale, up, tint], index) => {
    const lampPosition = buildBuilding(skylineBatch, paintWhite, 23.5, z, {
      s: scale,
      up,
      tint,
    });
    lamps.add(
      octahedronAt(lampPosition[0], lampPosition[1], lampPosition[2], 0.45 * scale),
      lampRed,
      2.6 + (index % 3) * 0.35,
      index * 0.37,
      0.45,
    );
  });
  addBuilding(boxBetween(-230, -1.6, -384, 30, -0.12, 425), [0.24, 0.24, 0.25]);

  function addDistrictBlock(xMin, xMax, zStart, zEnd, baseY, color, splitRatio) {
    addBuilding(boxBetween(xMin, -1.6, zStart, xMax, baseY, zEnd), color);
    addBuilding(
      boxBetween(xMin, -1.6, zStart, xMax, 0.8, zEnd + 0.2),
      [0.42, 0.14, 0.1],
    );
    const depth = zEnd - zStart;
    const mallZ = zStart + depth * splitRatio;
    addBuilding(
      boxBetween(xMin + 2, baseY, mallZ - 7, xMax - 2, baseY + 17, mallZ + 7),
      [0.72, 0.73, 0.7],
    );
    addBuilding(
      boxBetween(
        (xMin + xMax) / 2 - 3,
        baseY + 17,
        mallZ - 5,
        (xMin + xMax) / 2 + 3,
        baseY + 24,
        mallZ + 1,
      ),
      [0.2, 0.3, 0.45],
    );
    for (let blockZ = zStart + 12; blockZ < zEnd - 12; blockZ += 13.2) {
      if (Math.abs(blockZ + 6 - mallZ) < 14) continue;
      const height = 2.6 * (2 + Math.floor(random() * 4));
      const westTint = BUILDING_COLORS[Math.floor(random() * BUILDING_COLORS.length)];
      addBuilding(
        boxBetween(
          xMin + 1,
          baseY,
          blockZ,
          (xMin + xMax) / 2 - 0.2,
          baseY + height,
          blockZ + 12.2,
        ),
        westTint,
      );
      const eastTint = BUILDING_COLORS[Math.floor(random() * BUILDING_COLORS.length)];
      addBuilding(
        boxBetween(
          (xMin + xMax) / 2 + 0.2,
          baseY,
          blockZ,
          xMax - 1,
          baseY + height - 2.6 * Math.floor(random() * 2),
          blockZ + 12.2,
        ),
        eastTint,
      );
    }
    lamps.add(
      octahedronAt((xMin + xMax) / 2, baseY + 26, mallZ, 0.4),
      [5, 4.6, 3.8],
      0,
    );
  }
  addDistrictBlock(34, 62, 140, 345, 11, [0.1, 0.13, 0.2], 0.78);
  addDistrictBlock(34, 58, -360, -205, 10, [0.2, 0.08, 0.07], 0.2);
  addDistrictBlock(470, 500, -190, -40, 9, [0.12, 0.14, 0.17], 0.8);
  addDistrictBlock(600, 626, 160, 300, 9, [0.16, 0.12, 0.1], 0.2);
  for (let z = 340; z > -66; z -= 12.5) {
    const x = 398 + Math.sin(z * 0.013) * 14 + (random() - 0.5) * 3;
    const geometry = boxBetween(
      -6 - random() * 2,
      -1.6,
      -7,
      6 + random() * 2,
      2.2 + random() * 1.2,
      7,
    );
    geometry.rotateY((random() - 0.5) * 0.5);
    geometry.translate(x, 0, z);
    addBuilding(geometry, [0.2, 0.21, 0.22]);
  }
  {
    addBuilding(cylinderAlong(5, 6, 3.6, "y", 399, 0.2, -72, 10), [0.3, 0.3, 0.3]);
    addBuilding(cylinderAlong(1.7, 2.3, 6, "y", 399, 5, -72, 10), [0.85, 0.85, 0.82]);
    addBuilding(cylinderAlong(1.5, 1.7, 4, "y", 399, 10, -72, 10), [0.62, 0.14, 0.1]);
    addBuilding(cylinderAlong(1.3, 1.5, 4, "y", 399, 14, -72, 10), [0.85, 0.85, 0.82]);
    addBuilding(cylinderAlong(2, 2, 0.3, "y", 399, 16.1, -72, 10), [0.3, 0.3, 0.32]);
    addBuilding(cylinderAlong(0.2, 1.3, 1.2, "y", 399, 18.9, -72, 8), [0.25, 0.25, 0.27]);
    for (let index = 0; index < 6; index++) {
      const angle = (index / 6) * 6.283;
      addBuilding(
        boxBetween(
          399 + Math.cos(angle) * 1.1 - 0.06,
          16.2,
          -72 + Math.sin(angle) * 1.1 - 0.06,
          399 + Math.cos(angle) * 1.1 + 0.06,
          18.3,
          -72 + Math.sin(angle) * 1.1 + 0.06,
        ),
        [0.25, 0.25, 0.27],
      );
    }
    lamps.add(octahedronAt(399, 17.25, -72, 0.85), [16, 15, 11], 6, 0, 0.09);
  }
  const HARBOR_OFFSET = 300;
  addBuilding(
    boxBetween(
      HARBOR_OFFSET - 330,
      -1.6,
      -520,
      HARBOR_OFFSET + 330,
      2.2,
      -430,
    ),
    [0.16, 0.17, 0.18],
  );
  for (const [x, z, width, height] of [
    [-150, -452, 17, 15],
    [-112, -458, 17, 15],
    [-76, -450, 13, 18],
    [20, -455, 20, 14],
    [64, -462, 20, 14],
    [104, -452, 14, 19],
    [136, -462, 14, 19],
    [210, -456, 22, 12],
  ]) {
    addBuilding(
      cylinderAlong(
        width,
        width,
        height,
        "y",
        HARBOR_OFFSET + x,
        2.2 + height / 2,
        z,
        14,
      ),
      [0.62, 0.63, 0.62],
    );
    addBuilding(
      cylinderAlong(
        width * 0.2,
        width,
        height * 0.12,
        "y",
        HARBOR_OFFSET + x,
        2.2 + height * 1.06,
        z,
        14,
      ),
      [0.52, 0.53, 0.53],
    );
  }
  for (const [x, z, height, radius] of [
    [-32, -470, 96, 3.2],
    [168, -475, 70, 2.6],
  ]) {
    addBuilding(
      cylinderAlong(
        radius * 0.62,
        radius,
        height,
        "y",
        HARBOR_OFFSET + x,
        2.2 + height / 2,
        z,
        10,
      ),
      [0.5, 0.5, 0.5],
    );
    for (const fraction of [0.82, 0.94]) {
      addBuilding(
        cylinderAlong(
          radius * 0.66,
          radius * 0.7,
          height * 0.05,
          "y",
          HARBOR_OFFSET + x,
          2.2 + height * fraction,
          z,
          10,
        ),
        [0.6, 0.15, 0.1],
      );
    }
    lamps.add(
      octahedronAt(HARBOR_OFFSET + x, 3.2 + height, z, 0.9),
      lampRed,
      2.2,
      random(),
      0.5,
    );
    lamps.add(
      octahedronAt(HARBOR_OFFSET + x + radius, 2.2 + height * 0.55, z, 0.7),
      lampRed,
      2.2,
      random(),
      0.5,
    );
  }
  for (const [x, z, width, height, depth] of [
    [-230, -455, 70, 16, 30],
    [-10, -445, 30, 22, 18],
    [0, -452, 8, 44, 8],
    [-18, -450, 5, 36, 5],
    [270, -450, 60, 12, 30],
    [150, -448, 26, 28, 14],
  ]) {
    addBuilding(
      boxBetween(
        HARBOR_OFFSET + x - width / 2,
        2.2,
        z - depth / 2,
        HARBOR_OFFSET + x + width / 2,
        2.2 + height,
        z + depth / 2,
      ),
      [0.34, 0.36, 0.38],
    );
  }
  for (let index = 0; index < 26; index++) {
    lamps.add(
      octahedronAt(
        HARBOR_OFFSET - 300 + random() * 600,
        6 + random() * 26,
        -436 + random() * 6,
        0.55,
      ),
      random() > 0.3 ? lampWarm : [3, 3.4, 3.8],
      0,
    );
  }
  const skylineRoot = skylineBatch.build({ cast: false, recv: false });
  skylineRoot.name = "skyline";
  return {
    root: skylineRoot,
    tris: skylineBatch.triangleCount,
  };
}
function buildGulls(env, timeUniform, count = 12) {
  const random = createSeededRandom(5521);
  const positions = [];
  const orbitParams = [];
  const wingParams = [];
  const wingVertices = [
    [0.15, 0, 0, 0],
    [-0.13, 0, 0, 0],
    [-0.24, 0, 0.8, 1],
    [0.15, 0, 0, 0],
    [-0.24, 0, -0.8, 1],
    [-0.13, 0, 0, 0],
  ];
  for (let index = 0; index < count; index++) {
    const orbitCenter =
      index % 3 === 0
        ? [54 + random() * 30, 9 + random() * 14, -4 + random() * 56]
        : [16 + random() * 26, 33 + random() * 12, -14 + random() * 28];
    const speed = 9 + random() * 16;
    const direction =
      (0.16 + random() * 0.16) * (random() > 0.5 ? 1 : -1);
    const phase = random() * 6.283;
    const flapRate = 5 + random() * 3;
    for (const vertex of wingVertices) {
      positions.push(vertex[0], vertex[1] - 60, vertex[2]);
      orbitParams.push(
        orbitCenter[0],
        orbitCenter[1],
        orbitCenter[2],
        speed,
      );
      wingParams.push(direction, phase, flapRate, vertex[3]);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setAttribute(
    "aOrbit",
    new THREE.Float32BufferAttribute(orbitParams, 4),
  );
  geometry.setAttribute(
    "aPar",
    new THREE.Float32BufferAttribute(wingParams, 4),
  );
  const material = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.2, 0.21, 0.23),
    side: THREE.DoubleSide,
    fog: false,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = timeUniform;
    shader.vertexShader =
      `attribute vec4 aOrbit;
attribute vec4 aPar;
uniform float uTime;
` +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `
      float ga = aPar.y + uTime * aPar.x;
      float gdir = sign(aPar.x);
      vec3 gfw = vec3(-sin(ga), 0.0, cos(ga)) * gdir;
      vec3 grt = vec3(gfw.z, 0.0, -gfw.x);
      vec3 gl = position + vec3(0.0, 60.0, 0.0);
      float glide = smoothstep(-0.2, 0.5, sin(uTime * 0.31 + aPar.y * 3.0));
      float gflap = sin(uTime * aPar.z + aPar.y * 7.0) * mix(0.12, 0.55, glide) + 0.18;
      gl.y += aPar.w * gflap * abs(gl.z);
      gl.z *= mix(1.0, 0.86, aPar.w * abs(gflap));
      vec3 gc = aOrbit.xyz + vec3(cos(ga), 0.0, sin(ga)) * aOrbit.w + vec3(0.0, sin(ga * 0.7 + aPar.y) * 2.2 + sin(uTime * 0.23 + aPar.y) * 1.5, 0.0);
      vec3 transformed = gc + gfw * gl.x + grt * gl.z + vec3(0.0, gl.y - 0.3 * gdir * gl.z, 0.0);`,
      );
  };
  material.customProgramCacheKey = () => "saltline-gulls";
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.name = "gulls";
  return mesh;
}

const SHOWCASE_KEYS = ["crane", "ship", "boat", "sky"];

class BackdropBuilder {
  static async create(context, options = {}) {
    const builder = new BackdropBuilder(context, options);
    builder.init();
    return builder;
  }

  /** 展示场景：只构建指定远景元素，供布局与材质调试。 */
  static showcase(context) {
    return showcase(context);
  }

  constructor(context, { only = null, showcase = false } = {}) {
    this.context = context;
    this.only = only;
    this.showcase = showcase;
    this.root = new THREE.Group();
    this.root.name = "backdrop";
    this.lampBuilder = new LampBuilder();
    this.boatBase = new THREE.Vector3(31.5, -1.6, 21);
    if (showcase) this.boatBase.set(24, 0.34, 15);
    this.boat = new THREE.Object3D();
    this.crane = null;
    this.ship = null;
    this.skyline = null;
    this.gulls = null;
    this.lamps = null;
    this.colliders = [];
    this.spreader = null;
    this.boatAssembly = null;
    this.craneAssembly = null;
    this.shipAssembly = null;
    this.skylineAssembly = null;
    this.extractionPoint = new THREE.Vector3(30, 0, 20);
    this.shipName = "夜鹭号";
    this.craneId = "岸桥04号";
    this.stats = { tris: 0, drawCalls: 0 };
    this.elapsed = 0;
    this.update = this.update.bind(this);
  }

  init() {
    this.buildBackdrop();
    this.registerColliders();
    this.computeStats();
    this.update(0);
    return this;
  }

  includes(name) {
    return !this.only || this.only === name;
  }

  buildBackdrop() {
    const context = this.context;
    const lampBuilder = this.lampBuilder;
    if (this.includes("boat")) {
      const boat = buildBoat(context, lampBuilder);
      this.boatAssembly = boat;
      this.boat = boat.root;
      boat.root.position.copy(this.boatBase);
      boat.root.rotation.y = -Math.PI / 2;
      this.root.add(boat.root);
      if (!this.showcase) {
        const ropeBatch = new GeometryBatch();
        const ropeMaterial = context.mats.get("rope");
        ropeBatch.add(
          ropeMaterial,
          tubeChain(
            saggingPoints(
              vec3(3.2, 0.95, 0.05),
              vec3(4.6, 2.12, 2.3),
              0.22,
              7,
            ),
            0.016,
            5,
          ),
        );
        ropeBatch.add(
          ropeMaterial,
          tubeChain(
            saggingPoints(
              vec3(-3.25, 0.82, 0.95),
              vec3(-4.6, 2.12, 2.3),
              0.2,
              7,
            ),
            0.016,
            5,
          ),
        );
        boat.root.add(
          ropeBatch.build({
            cast: false,
            recv: false,
          }),
        );
      }
    }
    if (this.includes("crane")) {
      const crane = buildCrane(context, lampBuilder);
      this.craneAssembly = crane;
      this.crane = crane.root;
      this.spreader = crane.spreader;
      this.root.add(crane.root);
    }
    if (this.includes("ship")) {
      const ship = buildShip(context, lampBuilder);
      this.shipAssembly = ship;
      this.ship = ship.root;
      this.root.add(ship.root);
    }
    if (this.includes("sky")) {
      const skyline = buildSkyline(context, lampBuilder);
      this.skylineAssembly = skyline;
      this.skyline = skyline.root;
      this.root.add(skyline.root);
    }
    if (this.includes("sky") || this.includes("crane")) {
      this.gulls = buildGulls(context, lampBuilder.timeUniform, 12);
      this.root.add(this.gulls);
    }
    const lampMesh = lampBuilder.build();
    if (lampMesh) {
      lampMesh.name = "backdrop-lamps";
      lampMesh.frustumCulled = false;
      this.lamps = lampMesh;
      this.root.add(lampMesh);
    }
    context.scene.add(this.root);
  }

  registerColliders() {
    const physics = this.context.physics;
    const register = (box, surface) => {
      if (!physics || !physics.addBox) return;
      this.colliders.push(
        physics.addBox(box.min, box.max, {
          surface,
          tag: "backdrop",
          noNav: !!box.noNav,
        }),
      );
    };
    if (this.craneAssembly) {
      for (const box of this.craneAssembly.colliders) register(box, "metal");
    }
    if (this.shipAssembly) {
      for (const box of this.shipAssembly.colliders) register(box, "metal");
    }
    if (this.boatAssembly && !this.showcase) {
      register(
        {
          min: [30.25, -1.7, 17.4],
          max: [32.8, -0.7, 24.6],
        },
        "rubber",
      );
    }
  }

  computeStats() {
    let triangles = 0;
    let drawCalls = 0;
    this.root.traverse((object) => {
      if (object.isMesh) {
        drawCalls++;
        const geometry = object.geometry;
        triangles +=
          (geometry.index
            ? geometry.index.count
            : geometry.attributes.position.count) / 3;
      }
    });
    this.stats = {
      tris: Math.round(triangles),
      drawCalls,
    };
  }

  update(deltaSeconds) {
    this.elapsed += deltaSeconds;
    const time = this.elapsed;
    this.lampBuilder.timeUniform.value = time;
    if (this.craneAssembly) {
      const spreader = this.craneAssembly.spreader;
      spreader.rotation.x =
        0.012 * Math.sin(time * 0.52) + 0.004 * Math.sin(time * 1.31 + 1);
      spreader.rotation.z = 0.009 * Math.sin(time * 0.41 + 1.1);
    }
    if (this.shipAssembly) {
      this.shipAssembly.radar.rotation.y = time * 1.9;
    }
    if (this.boatAssembly) {
      this.boatAssembly.root.position.y =
        this.boatBase.y +
        (this.showcase
          ? 0
          : 0.05 * Math.sin(time * 1.15) +
            0.025 * Math.sin(time * 2.3 + 1.3));
      this.boatAssembly.hullGrp.rotation.x =
        0.05 * Math.sin(time * 0.9 + 0.4) + 0.016 * Math.sin(time * 2.1);
      this.boatAssembly.hullGrp.rotation.z = 0.02 * Math.sin(time * 1.3 + 2);
    }
  }
}

function showcase(context) {
  const only =
    context.params && SHOWCASE_KEYS.includes(context.params.bshow)
      ? context.params.bshow
      : null;
  const builder = new BackdropBuilder(context, {
    only,
    showcase: true,
  }).init();
  console.log("[backdrop] " + JSON.stringify(builder.stats));
  const poses = {
    crane: {
      cam: [0, 1.7, 27],
      target: [33, 13, 0],
    },
    ship: {
      cam: [24, 1.7, -2],
      target: [38, 9, -24],
    },
    boat: {
      cam: [19.5, 1.7, 11.5],
      target: [24, 0.9, 15],
    },
    sky: {
      cam: [-32, 1.7, 6],
      target: [30, 9, 0],
    },
  };
  return {
    ...(poses[only] || poses.crane),
    update: (deltaSeconds) => builder.update(deltaSeconds),
  };
}

export { BackdropBuilder };

