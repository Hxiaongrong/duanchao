// 断潮 · enemies/enemies.js
// 程序化敌人系统：骨骼蒙皮、海鸥与猎犬 AI、波次调度、弹道与射线检测。

import * as THREE from "../vendor/three.module.js";
import {
  applyTransform,
  tubeGeometryAlongCurve,
  chamferedBoxGeometry,
  createRng,
  cylinderGeometryWorldUv,
  mergeGeometries,
} from "../core/config.js";
const HALF_PI = Math.PI / 2;

const SHELL_WHITE = [1.15, 1.15, 1.15];
const SHELL_PALE = [0.95, 0.96, 0.97];
const ACCENT_ORANGE = [1, 0.34, 0.08];
const DARK_PANEL = [0.1, 0.11, 0.12];
const RUBBER_BLACK = [0.035, 0.035, 0.038];
const ACCENT_YELLOW = [1, 0.7, 0.07];
const PURE_WHITE = [1, 1, 1];
const BRIGHT_STEEL = [2.4, 2.5, 2.6];
const GUNMETAL_GRAY = [0.45, 0.46, 0.48];
const CABLE_STEEL = [9, 9, 9.6];
const MUZZLE_GLOW = [5.5, 4, 1.6];

const CALM_LENS_COLOR = [8, 4, 0.7];
const COMBAT_LENS_COLOR = [14, 1, 0.35];

const UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);
const FORWARD_Z = new THREE.Vector3(0, 0, 1);

/** 生成倒角长方体（默认 8mm 倒角）。 */
const chamferBox = (width, height, depth, chamfer = 0.008) =>
  chamferedBoxGeometry(width, height, depth, chamfer);

/** 对几何体施加位移、旋转与缩放。 */
const place = (geometry, x, y, z, rotationX = 0, rotationY = 0, rotationZ = 0, scale = 1) =>
  applyTransform(geometry, {
    p: [x, y, z],
    r: [rotationX, rotationY, rotationZ],
    s: scale,
  });

/** 世界尺度 UV 的圆柱体，轴向 +Y。 */
const cylinder = (radiusTop, radiusBottom, height, segments = 12) =>
  cylinderGeometryWorldUv(radiusTop, radiusBottom, height, segments);

/** 轴向 +X 的圆柱体。 */
const cylinderAlongX = (radiusTop, radiusBottom, height, segments = 12) =>
  applyTransform(cylinderGeometryWorldUv(radiusTop, radiusBottom, height, segments), {
    r: [0, 0, -HALF_PI],
  });

/** 轴向 +Z 的圆柱体。 */
const cylinderAlongZ = (radiusTop, radiusBottom, height, segments = 12) =>
  applyTransform(cylinderGeometryWorldUv(radiusTop, radiusBottom, height, segments), {
    r: [HALF_PI, 0, 0],
  });

const pegX = (x, y, z) => place(cylinderAlongX(0.0075, 0.0075, 0.006, 6), x, y, z);
const pegY = (x, y, z) => place(cylinder(0.0075, 0.0075, 0.006, 6), x, y, z);
const pegZ = (x, y, z) => place(cylinderAlongZ(0.0075, 0.0075, 0.006, 6), x, y, z);

const tubeStart = new THREE.Vector3();
const tubeEnd = new THREE.Vector3();
const tubeDirection = new THREE.Vector3();
const tubeQuaternion = new THREE.Quaternion();
const tubeMidpoint = new THREE.Vector3();
const tubeMatrix = new THREE.Matrix4();
const UNIT_SCALE = new THREE.Vector3(1, 1, 1);

/** 在两点之间生成一段管道。 */
function tubeBetween(start, end, startRadius, endRadius = startRadius, segments = 8) {
  tubeStart.set(start[0], start[1], start[2]);
  tubeEnd.set(end[0], end[1], end[2]);
  const distance = tubeStart.distanceTo(tubeEnd);
  const geometry = cylinderGeometryWorldUv(endRadius, startRadius, distance, segments);
  tubeDirection.copy(tubeEnd).sub(tubeStart).normalize();
  tubeQuaternion.setFromUnitVectors(UP, tubeDirection);
  tubeMidpoint.copy(tubeStart).add(tubeEnd).multiplyScalar(0.5);
  tubeMatrix.compose(tubeMidpoint, tubeQuaternion, UNIT_SCALE);
  geometry.applyMatrix4(tubeMatrix);
  return geometry;
}

const scaledSphere = (radius, widthSegments = 14, heightSegments = 10, x = 1, y = 1, z = 1) => {
  const geometry = new THREE.SphereGeometry(radius, widthSegments, heightSegments);
  geometry.scale(x, y, z);
  return geometry;
};

/** 把角度差归一化到 (-PI, PI]。 */
const normalizeAngleDelta = (angle, reference) => {
  let delta = (angle - reference) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  else if (delta < -Math.PI) delta += Math.PI * 2;
  return delta;
};

const clampValue = (value, min, max) => (value < min ? min : value > max ? max : value);

/** 弹簧阻尼积分一步，返回新的位置。 */
function springStep(state, target, stiffness, damping, dt) {
  state.v += ((target - state.x) * stiffness - state.v * damping) * dt;
  state.x += state.v * dt;
  return state.x;
}

/** 骨架描述：记录骨骼层级、蒙皮槽位并合并几何体。 */
class EnemySkeleton {
  constructor() {
    this.bones = [];
    this.index = {};
    this.slots = {};
    this.order = [];
  }

  addBone(name, parentName, offsetX = 0, offsetY = 0, offsetZ = 0) {
    const parentBone = parentName ? this.bones[this.index[parentName]] : null;
    if (parentName && !parentBone) throw new Error("rig: unknown parent bone " + parentName);
    const bone = {
      name,
      parent: parentBone ? parentBone.index : -1,
      local: [offsetX, offsetY, offsetZ],
      world: [
        offsetX + (parentBone ? parentBone.world[0] : 0),
        offsetY + (parentBone ? parentBone.world[1] : 0),
        offsetZ + (parentBone ? parentBone.world[2] : 0),
      ],
      index: this.bones.length,
    };
    this.index[name] = bone.index;
    this.bones.push(bone);
    return bone;
  }

  add(slotName, boneName, geometry, tint = [1, 1, 1], shade = true) {
    const bone = this.bones[this.index[boneName]];
    if (!bone) throw new Error("rig: unknown bone " + boneName);

    if (!geometry.attributes.normal) geometry.computeVertexNormals();
    for (const attributeName of Object.keys(geometry.attributes)) {
      if (attributeName !== "position" && attributeName !== "normal" && attributeName !== "uv") {
        geometry.deleteAttribute(attributeName);
      }
    }

    const vertexCount = geometry.attributes.position.count;
    if (!geometry.attributes.uv) {
      geometry.setAttribute(
        "uv",
        new THREE.BufferAttribute(new Float32Array(vertexCount * 2), 2),
      );
    }
    geometry.translate(bone.world[0], bone.world[1], bone.world[2]);

    const colors = new Float32Array(vertexCount * 3);
    const skinIndices = new Uint16Array(vertexCount * 4);
    const skinWeights = new Float32Array(vertexCount * 4);
    const normals = geometry.attributes.normal;

    for (let vertexIndex = 0; vertexIndex < vertexCount; vertexIndex++) {
      const vertexShade = shade ? 0.74 + 0.26 * (normals.getY(vertexIndex) * 0.5 + 0.5) : 1;
      colors[vertexIndex * 3] = tint[0] * vertexShade;
      colors[vertexIndex * 3 + 1] = tint[1] * vertexShade;
      colors[vertexIndex * 3 + 2] = tint[2] * vertexShade;
      skinIndices[vertexIndex * 4] = bone.index;
      skinWeights[vertexIndex * 4] = 1;
    }

    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute("skinIndex", new THREE.BufferAttribute(skinIndices, 4));
    geometry.setAttribute("skinWeight", new THREE.BufferAttribute(skinWeights, 4));

    if (!this.slots[slotName]) {
      this.slots[slotName] = [];
      this.order.push(slotName);
    }
    this.slots[slotName].push(geometry);
    return this;
  }

  build(slotOrder) {
    const slotNames = (slotOrder || this.order).filter(
      (slotName) => this.slots[slotName] && this.slots[slotName].length,
    );

    const geometries = slotNames.map((slotName) => {
      const slotGeometries = this.slots[slotName];
      const normalized = slotGeometries.some((geometry) => !geometry.index)
        ? slotGeometries.map((geometry) => (geometry.index ? geometry.toNonIndexed() : geometry))
        : slotGeometries;
      const merged = mergeGeometries(normalized, false);
      return merged.index ? merged.toNonIndexed() : merged;
    });

    const geometry = mergeGeometries(geometries, true);
    geometry.computeBoundingSphere();
    geometry.computeBoundingBox();

    return {
      geometry,
      slots: slotNames,
      bones: this.bones,
      tris: geometry.attributes.position.count / 3,
    };
  }
}

/** 把骨架描述实例化为可渲染的 SkinnedMesh 层级。 */
function assembleRig(
  setup,
  materialMap,
  {
    castShadow = true,
    receiveShadow = true,
    radius = 1.5,
    center = [0, 0.5, 0],
    extra = null,
  } = {},
) {
  const threeBones = setup.bones.map((bone) => {
    const threeBone = new THREE.Bone();
    threeBone.name = bone.name;
    threeBone.position.set(bone.local[0], bone.local[1], bone.local[2]);
    return threeBone;
  });

  setup.bones.forEach((bone, boneIndex) => {
    if (bone.parent >= 0) threeBones[bone.parent].add(threeBones[boneIndex]);
  });

  const group = new THREE.Group();
  const mesh = new THREE.SkinnedMesh(
    setup.geometry,
    setup.slots.map((slotName) => materialMap[slotName]),
  );
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  group.add(mesh);
  setup.bones.forEach((bone, boneIndex) => {
    if (bone.parent < 0) mesh.add(threeBones[boneIndex]);
  });
  group.updateMatrixWorld(true);

  const skeleton = new THREE.Skeleton(threeBones);
  mesh.bind(skeleton);
  mesh.boundingSphere = new THREE.Sphere(
    new THREE.Vector3(center[0], center[1], center[2]),
    radius,
  );
  mesh.boundingBox = new THREE.Box3(
    new THREE.Vector3(center[0] - radius, center[1] - radius, center[2] - radius),
    new THREE.Vector3(center[0] + radius, center[1] + radius, center[2] + radius),
  );

  const bones = {};
  threeBones.forEach((bone) => {
    bones[bone.name] = bone;
  });

  const rig = {
    group,
    mesh,
    bones,
    skeleton,
    extraMesh: null,
  };

  if (extra) {
    const extraMesh = new THREE.SkinnedMesh(
      extra.def.geometry,
      extra.def.slots.map((slotName) => materialMap[slotName]),
    );
    extraMesh.castShadow = false;
    extraMesh.receiveShadow = false;
    extraMesh.renderOrder = 5;
    group.add(extraMesh);
    extraMesh.updateMatrixWorld(true);
    extraMesh.bind(skeleton, mesh.bindMatrix);
    extraMesh.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(center[0], center[1], center[2]),
      extra.radius || radius,
    );
    extraMesh.boundingBox = new THREE.Box3().setFromCenterAndSize(
      extraMesh.boundingSphere.center,
      new THREE.Vector3(1, 1, 1).multiplyScalar(2 * (extra.radius || radius)),
    );
    rig.extraMesh = extraMesh;
  }

  return rig;
}

/** 两段式腿部 IK：写入 abdomen/hip/knee 角度。 */
function solveLegIK(result, deltaX, deltaY, deltaZ, sideSign, hipOffset, thighLength, shinLength) {
  const horizontalSquared = deltaX * deltaX + deltaY * deltaY;
  const bendOffset = Math.sqrt(Math.max(horizontalSquared - hipOffset * hipOffset, 1e-6));

  result.abd = Math.atan2(deltaY, deltaX) - Math.atan2(-bendOffset, sideSign * hipOffset);
  if (result.abd > Math.PI) result.abd -= 2 * Math.PI;
  else if (result.abd < -Math.PI) result.abd += 2 * Math.PI;

  let reach = Math.hypot(bendOffset, deltaZ);
  const maxReach = (thighLength + shinLength) * 0.995;
  const minReach = Math.abs(thighLength - shinLength) + 0.03;
  result.reach = reach / (thighLength + shinLength);
  if (reach > maxReach) reach = maxReach;
  else if (reach < minReach) reach = minReach;

  const elevation = Math.atan2(deltaZ, bendOffset);
  const hipCos = (thighLength * thighLength + reach * reach - shinLength * shinLength) / (2 * thighLength * reach);
  const kneeCos = (thighLength * thighLength + shinLength * shinLength - reach * reach) / (2 * thighLength * shinLength);
  const hipAngle = Math.acos(hipCos < -1 ? -1 : hipCos > 1 ? 1 : hipCos);
  const kneeAngle = Math.acos(kneeCos < -1 ? -1 : kneeCos > 1 ? 1 : kneeCos);

  result.hip = hipAngle - elevation;
  result.knee = -(Math.PI - kneeAngle);
  return result;
}

/** 猎犬的骨架比例与足端参数。 */
const HOUND_RIG = {
  standHeight: 0.72,
  thighLength: 0.4,
  shinLength: 0.42,
  hipOffset: 0.075,
  hipOffsetX: 0.165,
  hipOffsetY: -0.01,
  hipOffsetZ: 0.4,
  footOffsetX: 0.275,
  footOffsetZ: [0.37, 0.37, -0.42, -0.42],
  legNames: ["FL", "FR", "RL", "RR"],
  sideSign: [1, -1, 1, -1],
  foreSign: [1, 1, -1, -1],
  muzzleOffset: [0, 0, 0.43],
  eyeOffset: [0, 0, 0.14],
  footRadius: 0.046,
};

/** 构建猎犬的蒙皮几何体。 */
function buildHoundSkin() {
  const config = HOUND_RIG;
  const skeleton = new EnemySkeleton();

  skeleton.addBone("root", null, 0, 0, 0);
  skeleton.addBone("body", "root", 0, config.standHeight, 0);
  skeleton.addBone("neck", "body", 0, 0.06, 0.49);
  skeleton.addBone("head", "neck", 0, 0.13, 0.12);
  skeleton.addBone("turret", "body", 0, 0.152, -0.03);
  skeleton.addBone("gun", "turret", 0, 0.095, 0.02);
  skeleton.addBone("antenna", "body", -0.105, 0.15, -0.46);
  skeleton.addBone("beacon", "body", 0.105, 0.2, -0.455);

  for (let legIndex = 0; legIndex < 4; legIndex++) {
    const legName = config.legNames[legIndex];
    const sideSign = config.sideSign[legIndex];
    skeleton.addBone(
      "abd" + legName,
      "body",
      sideSign * config.hipOffsetX,
      config.hipOffsetY,
      config.foreSign[legIndex] * config.hipOffsetZ,
    );
    skeleton.addBone("thigh" + legName, "abd" + legName, sideSign * config.hipOffset, 0, 0);
    skeleton.addBone("shin" + legName, "thigh" + legName, 0, -config.thighLength, 0);
  }

  const addPart = (slotName, boneName, geometry, tint, shade) =>
    skeleton.add(slotName, boneName, geometry, tint, shade);

  addPart("metal", "body", place(chamferBox(0.27, 0.2, 0.98, 0.02), 0, -0.01, 0), GUNMETAL_GRAY);
  addPart("shell", "body", place(chamferBox(0.35, 0.05, 0.3, 0.014), 0, 0.125, 0.33), SHELL_WHITE);
  addPart("shell", "body", place(chamferBox(0.35, 0.05, 0.36, 0.014), 0, 0.125, -0.012), SHELL_WHITE);
  addPart("shell", "body", place(chamferBox(0.1, 0.052, 0.36, 0.01), 0, 0.126, -0.012 + 0), SHELL_PALE);

  for (const xOffset of [-0.15, 0.15]) {
    for (const zOffset of [0.21, 0.45, -0.17, 0.145]) {
      addPart("metal", "body", pegY(xOffset, 0.152, zOffset), BRIGHT_STEEL);
    }
  }

  addPart("metal", "body", place(chamferBox(0.31, 0.03, 0.25, 0.006), 0, 0.112, -0.335), PURE_WHITE);
  for (let slatIndex = 0; slatIndex < 10; slatIndex++) {
    addPart(
      "metal",
      "body",
      place(chamferBox(0.007, 0.062, 0.225, 0.002), -0.126 + slatIndex * 0.028, 0.155, -0.335),
      BRIGHT_STEEL,
    );
  }
  addPart("metal", "body", place(chamferBox(0.3, 0.012, 0.02, 0.003), 0, 0.186, -0.24), GUNMETAL_GRAY);
  addPart("metal", "body", place(chamferBox(0.3, 0.012, 0.02, 0.003), 0, 0.186, -0.43), GUNMETAL_GRAY);

  for (const sideSign of [1, -1]) {
    addPart("shell", "body", place(chamferBox(0.032, 0.15, 0.31, 0.012), sideSign * 0.15, 0.022, -0.075), SHELL_WHITE);
    addPart("shell", "body", place(chamferBox(0.032, 0.15, 0.135, 0.012), sideSign * 0.15, 0.022, 0.1625), SHELL_PALE);
    addPart(
      "metal",
      "body",
      tubeGeometryAlongCurve(
        [
          [sideSign * 0.168, 0.06, 0.125],
          [sideSign * 0.182, 0.06, 0.135],
          [sideSign * 0.182, 0.06, 0.19],
          [sideSign * 0.168, 0.06, 0.2],
        ],
        0.005,
        5,
      ),
      BRIGHT_STEEL,
    );
    addPart("shell", "body", place(chamferBox(0.034, 0.016, 0.135, 0.004), sideSign * 0.151, -0.035, 0.1625), ACCENT_YELLOW);
    addPart("shell", "body", place(chamferBox(0.034, 0.042, 0.46, 0.008), sideSign * 0.151, -0.078, 0), ACCENT_ORANGE);
    addPart("shell", "body", place(chamferBox(0.028, 0.1, 0.11, 0.008), sideSign * 0.146, 0.01, 0.305), DARK_PANEL);

    for (let ventIndex = 0; ventIndex < 4; ventIndex++) {
      addPart(
        "metal",
        "body",
        place(chamferBox(0.004, 0.012, 0.085, 0.001), sideSign * 0.161, -0.02 + ventIndex * 0.022, 0.305),
        GUNMETAL_GRAY,
      );
    }

    for (const yOffset of [-0.035, 0.08]) {
      for (const zOffset of [-0.21, 0.06, 0.115, 0.21]) {
        addPart("metal", "body", pegX(sideSign * 0.167, yOffset, zOffset), BRIGHT_STEEL);
      }
    }

    addPart(
      "metal",
      "body",
      tubeGeometryAlongCurve(
        [
          [sideSign * 0.135, 0.148, -0.19],
          [sideSign * 0.135, 0.205, -0.16],
          [sideSign * 0.135, 0.212, 0],
          [sideSign * 0.135, 0.205, 0.43],
          [sideSign * 0.135, 0.148, 0.465],
        ],
        0.0105,
        6,
      ),
      BRIGHT_STEEL,
    );

    for (const zOffset of [0, 0.26]) {
      addPart("metal", "body", place(cylinder(0.008, 0.008, 0.06, 6), sideSign * 0.135, 0.178, zOffset), BRIGHT_STEEL);
    }

    addPart(
      "shell",
      "body",
      tubeGeometryAlongCurve(
        [
          [sideSign * 0.118, -0.105, -0.36],
          [sideSign * 0.132, -0.118, -0.2],
          [sideSign * 0.13, -0.112, 0.1],
          [sideSign * 0.118, -0.1, 0.36],
        ],
        0.009,
        5,
      ),
      RUBBER_BLACK,
    );
    addPart(
      "metal",
      "body",
      place(new THREE.TorusGeometry(0.02, 0.005, 5, 10), sideSign * 0.17, 0.085, -0.335, 0, HALF_PI, 0),
      BRIGHT_STEEL,
    );
  }

  addPart("shell", "body", place(chamferBox(0.3, 0.15, 0.075, 0.018), 0, -0.005, 0.505), ACCENT_ORANGE);
  addPart("shell", "body", place(chamferBox(0.2, 0.07, 0.02, 0.006), 0, 0.012, 0.545), DARK_PANEL);

  for (let toothIndex = 0; toothIndex < 6; toothIndex++) {
    addPart(
      "shell",
      "body",
      place(chamferBox(0.05, 0.034, 0.014, 0.003), -0.125 + toothIndex * 0.05, -0.098, 0.538, 0, 0, 0),
      toothIndex % 2 ? DARK_PANEL : ACCENT_YELLOW,
    );
  }

  for (const xOffset of [-0.115, 0.115]) {
    addPart("metal", "body", place(cylinderAlongZ(0.021, 0.021, 0.014, 10), xOffset, 0.012, 0.547), GUNMETAL_GRAY);
    addPart("glow", "body", place(cylinderAlongZ(0.015, 0.015, 0.004, 10), xOffset, 0.012, 0.556), [6.5, 4.6, 2.2], false);
  }

  addPart("metal", "body", place(chamferBox(0.24, 0.095, 0.56, 0.02), 0, -0.145, 0), PURE_WHITE);
  addPart("shell", "body", place(chamferBox(0.246, 0.03, 0.09, 0.006), 0, -0.14, 0.12), ACCENT_ORANGE);
  addPart("shell", "body", place(chamferBox(0.246, 0.03, 0.09, 0.006), 0, -0.14, -0.12), ACCENT_ORANGE);
  addPart("shell", "body", place(chamferBox(0.29, 0.15, 0.05, 0.014), 0, 0, -0.495), SHELL_WHITE);
  addPart("shell", "body", place(chamferBox(0.17, 0.05, 0.012, 0.004), 0, 0.03, -0.523), DARK_PANEL);
  addPart("glow", "body", place(chamferBox(0.13, 0.012, 0.004, 0.001), 0, 0.03, -0.531), [5, 0.3, 0.1], false);
  addPart("metal", "body", place(cylinderAlongZ(0.022, 0.022, 0.02, 10), 0.085, -0.035, -0.525), BRIGHT_STEEL);
  addPart(
    "metal",
    "body",
    place(new THREE.TorusGeometry(0.024, 0.006, 5, 10), -0.07, -0.05, -0.528, HALF_PI, 0, 0),
    BRIGHT_STEEL,
  );

  for (const xOffset of [-0.125, 0.125]) {
    for (const zOffset of [-0.055, 0.055]) {
      addPart("metal", "body", pegZ(xOffset, zOffset, -0.523), BRIGHT_STEEL);
    }
  }

  addPart(
    "shell",
    "body",
    tubeGeometryAlongCurve(
      [
        [0.09, 0.15, -0.2],
        [0.13, 0.2, -0.16],
        [0.12, 0.2, -0.08],
        [0.09, 0.165, -0.05],
      ],
      0.009,
      5,
    ),
    RUBBER_BLACK,
  );
  addPart("metal", "neck", tubeBetween([0, -0.02, -0.02], [0, 0.11, 0.1], 0.045, 0.036, 10), GUNMETAL_GRAY);

  for (let segmentIndex = 0; segmentIndex < 3; segmentIndex++) {
    const segmentT = 0.2 + segmentIndex * 0.28;
    addPart(
      "shell",
      "neck",
      tubeBetween(
        [0, -0.02 + 0.13 * segmentT - 0.008, -0.02 + 0.12 * segmentT - 0.0075],
        [0, -0.02 + 0.13 * segmentT + 0.008, -0.02 + 0.12 * segmentT + 0.0075],
        0.052,
        0.052,
        10,
      ),
      RUBBER_BLACK,
    );
  }

  addPart("shell", "neck", place(chamferBox(0.13, 0.05, 0.1, 0.012), 0, -0.01, -0.03), SHELL_WHITE);
  addPart(
    "shell",
    "neck",
    tubeGeometryAlongCurve(
      [
        [0.05, -0.02, -0.04],
        [0.07, 0.05, 0.02],
        [0.06, 0.11, 0.07],
        [0.045, 0.12, 0.1],
      ],
      0.007,
      5,
    ),
    RUBBER_BLACK,
  );
  addPart("shell", "head", place(chamferBox(0.19, 0.118, 0.25, 0.03), 0, 0, 0), SHELL_WHITE);
  addPart("shell", "head", place(chamferBox(0.168, 0.074, 0.03, 0.012), 0, -0.004, 0.118), DARK_PANEL);
  addPart("lens", "head", place(chamferBox(0.128, 0.024, 0.006, 0.002), 0, 0.006, 0.1345), [1, 1, 1], false);

  for (const xOffset of [-0.056, 0.056]) {
    addPart("metal", "head", place(cylinderAlongZ(0.015, 0.015, 0.012, 10), xOffset, -0.022, 0.132), GUNMETAL_GRAY);
    addPart("metal", "head", place(cylinderAlongZ(0.009, 0.009, 0.004, 8), xOffset, -0.022, 0.139), [0.1, 0.12, 0.2]);
  }

  addPart("shell", "head", place(chamferBox(0.062, 0.008, 0.2, 0.003), 0, 0.06, -0.005), ACCENT_ORANGE);
  addPart("metal", "head", place(cylinderAlongX(0.032, 0.032, 0.214, 12), 0, 0, -0.055), GUNMETAL_GRAY);
  for (const sideSign of [1, -1]) {
    addPart("shell", "head", place(cylinderAlongX(0.022, 0.022, 0.006, 10), sideSign * 0.108, 0, -0.055), ACCENT_ORANGE);
  }
  addPart("metal", "head", place(cylinder(0.036, 0.036, 0.026, 14), 0, 0.072, -0.05), GUNMETAL_GRAY);
  addPart("metal", "head", place(cylinder(0.037, 0.037, 0.006, 14), 0, 0.074, -0.05), [0.2, 0.3, 0.5]);
  addPart("metal", "head", place(chamferBox(0.12, 0.03, 0.13, 0.008), 0, -0.068, 0.02), PURE_WHITE);

  for (const xOffset of [-0.08, 0.08]) {
    for (const zOffset of [-0.09, 0.07]) {
      addPart("metal", "head", pegY(xOffset, 0.061, zOffset), BRIGHT_STEEL);
    }
  }

  addPart("metal", "turret", place(cylinder(0.105, 0.118, 0.034, 18), 0, 0, 0), GUNMETAL_GRAY);
  addPart("metal", "turret", place(chamferBox(0.18, 0.02, 0.16, 0.005), 0, 0.026, 0), PURE_WHITE);
  for (const sideSign of [1, -1]) {
    addPart("shell", "turret", place(chamferBox(0.028, 0.115, 0.15, 0.012), sideSign * 0.078, 0.085, 0.005), SHELL_WHITE);
    addPart("metal", "turret", place(cylinderAlongX(0.022, 0.022, 0.008, 10), sideSign * 0.094, 0.095, 0.02), BRIGHT_STEEL);
  }

  addPart("shell", "gun", place(chamferBox(0.108, 0.086, 0.21, 0.016), 0, 0, -0.012), SHELL_WHITE);
  addPart("shell", "gun", place(chamferBox(0.11, 0.02, 0.212, 0.006), 0, -0.022, -0.012), ACCENT_ORANGE);
  addPart("metal", "gun", place(cylinderAlongZ(0.035, 0.035, 0.11, 12), 0, 0, 0.145), GUNMETAL_GRAY);
  for (let ringIndex = 0; ringIndex < 4; ringIndex++) {
    addPart("metal", "gun", place(cylinderAlongZ(0.039, 0.039, 0.008, 12), 0, 0, 0.105 + ringIndex * 0.026), PURE_WHITE);
  }

  addPart("metal", "gun", place(cylinderAlongZ(0.022, 0.024, 0.3, 12), 0, 0, 0.25), PURE_WHITE);
  addPart("metal", "gun", place(cylinderAlongZ(0.036, 0.036, 0.06, 10), 0, 0, 0.395), GUNMETAL_GRAY);
  addPart("metal", "gun", place(chamferBox(0.08, 0.012, 0.025, 0.003), 0, 0, 0.395), [0.15, 0.15, 0.15]);
  addPart("metal", "gun", place(cylinderAlongX(0.056, 0.056, 0.06, 14), 0.084, -0.004, -0.045), GUNMETAL_GRAY);
  addPart("metal", "gun", place(cylinderAlongX(0.02, 0.02, 0.066, 8), 0.084, -0.004, -0.045), MUZZLE_GLOW);
  addPart("metal", "gun", place(chamferBox(0.036, 0.036, 0.095, 0.008), -0.03, 0.06, 0), GUNMETAL_GRAY);
  addPart("glow", "gun", place(cylinderAlongZ(0.011, 0.011, 0.003, 8), -0.03, 0.06, 0.049), [1.6, 0.12, 0.05], false);
  addPart(
    "shell",
    "gun",
    tubeGeometryAlongCurve(
      [
        [0.05, -0.03, -0.11],
        [0.06, -0.07, -0.13],
        [0.04, -0.09, -0.1],
      ],
      0.008,
      5,
    ),
    RUBBER_BLACK,
  );
  addPart("metal", "body", place(cylinder(0.022, 0.026, 0.05, 10), 0.105, 0.175, -0.455), GUNMETAL_GRAY);
  addPart("glow", "beacon", place(scaledSphere(0.02, 10, 6, 1, 1.25, 1), 0, 0.012, 0), [14, 5.5, 0.5], false);
  addPart("metal", "antenna", place(cylinder(0.011, 0.014, 0.05, 8), 0, 0.025, 0), GUNMETAL_GRAY);
  addPart("metal", "antenna", place(cylinder(0.0028, 0.005, 0.62, 5), 0, 0.36, 0), GUNMETAL_GRAY);
  addPart("shell", "antenna", place(scaledSphere(0.009, 6, 4), 0, 0.67, 0), ACCENT_ORANGE);

  for (let legIndex = 0; legIndex < 4; legIndex++) {
    const legName = config.legNames[legIndex];
    const sideSign = config.sideSign[legIndex];
    const abdomenBone = "abd" + legName;
    const thighBone = "thigh" + legName;
    const shinBone = "shin" + legName;

    addPart("metal", abdomenBone, place(cylinderAlongZ(0.06, 0.06, 0.17, 14), -sideSign * 0.02, 0, 0), GUNMETAL_GRAY);
    addPart("shell", abdomenBone, place(chamferBox(0.11, 0.05, 0.155, 0.014), sideSign * 0, 0.058, 0), SHELL_WHITE);
    addPart("metal", abdomenBone, place(cylinderAlongZ(0.03, 0.03, 0.18, 8), -sideSign * 0.02, 0, 0), BRIGHT_STEEL);
    addPart("shell", thighBone, place(cylinderAlongX(0.078, 0.078, 0.07, 18), 0, 0, 0), SHELL_WHITE);
    addPart("shell", thighBone, place(cylinderAlongX(0.081, 0.081, 0.016, 18), sideSign * 0.012, 0, 0), ACCENT_ORANGE);
    addPart("metal", thighBone, place(cylinderAlongX(0.048, 0.048, 0.082, 12), 0, 0, 0), GUNMETAL_GRAY);

    for (let boltIndex = 0; boltIndex < 5; boltIndex++) {
      const boltAngle = boltIndex * 1.2566;
      addPart(
        "metal",
        thighBone,
        pegX(sideSign * 0.039, Math.cos(boltAngle) * 0.062, Math.sin(boltAngle) * 0.062),
        BRIGHT_STEEL,
      );
    }

    addPart("shell", thighBone, place(chamferBox(0.062, config.thighLength - 0.07, 0.1, 0.022), 0, -config.thighLength * 0.5 - 0.005, 0.004), SHELL_WHITE);
    addPart("metal", thighBone, place(chamferBox(0.044, config.thighLength - 0.04, 0.06, 0.012), 0, -config.thighLength * 0.5, -0.035), GUNMETAL_GRAY);
    addPart("shell", thighBone, place(chamferBox(0.065, 0.045, 0.103, 0.01), 0, -0.145, 0.004), ACCENT_ORANGE);
    addPart("shell", thighBone, place(chamferBox(0.064, 0.012, 0.102, 0.004), 0, -0.26, 0.004), DARK_PANEL);
    addPart("metal", thighBone, tubeBetween([0, -0.06, -0.082], [0, -config.thighLength * 0.62, -0.078], 0.021, 0.021, 10), BRIGHT_STEEL);
    addPart("metal", thighBone, tubeBetween([0, -config.thighLength * 0.62, -0.078], [0, -config.thighLength + 0.025, -0.058], 0.009, 0.009, 6), CABLE_STEEL);
    addPart("metal", thighBone, place(chamferBox(0.05, 0.03, 0.035, 0.006), 0, -0.055, -0.07), PURE_WHITE);
    addPart(
      "shell",
      thighBone,
      tubeGeometryAlongCurve(
        [
          [sideSign * 0.036, -0.02, 0.05],
          [sideSign * 0.044, -0.13, 0.062],
          [sideSign * 0.042, -0.28, 0.058],
          [sideSign * 0.034, -config.thighLength + 0.03, 0.035],
        ],
        0.0065,
        5,
      ),
      RUBBER_BLACK,
    );
    addPart("metal", thighBone, place(cylinderAlongX(0.05, 0.05, 0.086, 14), 0, -config.thighLength, 0), GUNMETAL_GRAY);
    addPart("shell", thighBone, place(cylinderAlongX(0.036, 0.036, 0.092, 12), 0, -config.thighLength, 0), SHELL_PALE);
    addPart("metal", shinBone, place(cylinder(0.03, 0.021, config.shinLength - 0.08, 10), 0, -(config.shinLength - 0.08) / 2 - 0.01, 0), GUNMETAL_GRAY);
    addPart("shell", shinBone, place(chamferBox(0.052, 0.21, 0.04, 0.014), 0, -0.14, 0.02), SHELL_WHITE);
    addPart("shell", shinBone, place(chamferBox(0.054, 0.02, 0.042, 0.006), 0, -0.215, 0.02), ACCENT_ORANGE);
    addPart("metal", shinBone, place(chamferBox(0.03, 0.06, 0.05, 0.008), 0, -0.02, -0.03), PURE_WHITE);
    addPart("metal", shinBone, place(cylinder(0.024, 0.03, 0.03, 10), 0, -config.shinLength + 0.085, 0), BRIGHT_STEEL);
    addPart(
      "shell",
      shinBone,
      place(
        scaledSphere(config.footRadius + 0.002, 12, 8, 1, 0.86, 1.08),
        0,
        -config.shinLength + config.footRadius * 0.86,
        0.004,
      ),
      RUBBER_BLACK,
    );
  }

  return skeleton.build(["shell", "metal", "glow", "lens"]);
}

/** 海鸥的骨骼锚点。 */
const GULL_ANCHORS = {
  rotors: [
    [0.33, 0.035, 0.3],
    [-0.33, 0.035, 0.3],
    [0.33, 0.035, -0.3],
    [-0.33, 0.035, -0.3],
  ],
  gimbal: [0, -0.095, 0.275],
  ball: [0, -0.072, 0],
  gun: [0, -0.085, -0.1],
  muzzle: [0, -0.032, 0.27],
  lamp: [0, -0.066, 0.025],
};

/** 旋翼桨毂的旋转体轮廓。 */
function createRotorHubGeometry() {
  const profile = [
    [0.176, -0.036],
    [0.196, -0.032],
    [0.206, 0],
    [0.202, 0.03],
    [0.19, 0.04],
    [0.178, 0.032],
    [0.173, 0],
    [0.176, -0.036],
  ].map((point) => new THREE.Vector2(point[0], point[1]));
  return new THREE.LatheGeometry(profile, 28);
}

/** 构建海鸥的蒙皮几何体与附加的灯锥/桨盘。 */
function buildGullRig() {
  const anchors = GULL_ANCHORS;
  const bodySkeleton = new EnemySkeleton();
  const extraSkeleton = new EnemySkeleton();

  const addBonePair = (name, parentName, x, y, z) => {
    bodySkeleton.addBone(name, parentName, x, y, z);
    extraSkeleton.addBone(name, parentName, x, y, z);
  };

  addBonePair("root", null, 0, 0, 0);
  addBonePair("body", "root", 0, 0, 0);
  for (let rotorIndex = 0; rotorIndex < 4; rotorIndex++) {
    addBonePair(
      "rotor" + rotorIndex,
      "body",
      anchors.rotors[rotorIndex][0],
      anchors.rotors[rotorIndex][1],
      anchors.rotors[rotorIndex][2],
    );
  }
  addBonePair("gimbalYaw", "body", anchors.gimbal[0], anchors.gimbal[1], anchors.gimbal[2]);
  addBonePair("ball", "gimbalYaw", anchors.ball[0], anchors.ball[1], anchors.ball[2]);
  addBonePair("lamp", "ball", anchors.lamp[0], anchors.lamp[1], anchors.lamp[2]);
  addBonePair("gun", "body", anchors.gun[0], anchors.gun[1], anchors.gun[2]);
  addBonePair("strobeG", "body", 0, 0, 0);
  addBonePair("strobeR", "body", 0, 0, 0);
  addBonePair("strobeW", "body", 0, 0, 0);

  const addPart = (slotName, boneName, geometry, tint, shade) =>
    bodySkeleton.add(slotName, boneName, geometry, tint, shade);

  addPart("shell", "body", place(scaledSphere(1, 20, 12, 0.118, 0.074, 0.27), 0, 0.02, 0), SHELL_WHITE);
  addPart("shell", "body", place(cylinderGeometryWorldUv(1, 0.9, 1, 20), 0, 0.02, 0.165, HALF_PI, 0, 0, [0.094, 0.05, 0.06]), ACCENT_ORANGE);
  addPart("shell", "body", place(cylinderGeometryWorldUv(1, 1, 1, 20), 0, 0.02, -0.02, HALF_PI, 0, 0, [0.121, 0.012, 0.0765]), DARK_PANEL);
  addPart("shell", "body", place(chamferBox(0.118, 0.014, 0.2, 0.005), 0, 0.089, -0.03), SHELL_PALE);
  addPart("shell", "body", place(chamferBox(0.03, 0.006, 0.2, 0.002), 0, 0.0975, -0.03), ACCENT_ORANGE);

  for (const xOffset of [-0.05, 0.05]) {
    for (const zOffset of [-0.12, 0.06]) {
      addPart("metal", "body", pegY(xOffset, 0.097, zOffset), BRIGHT_STEEL);
    }
  }

  addPart("metal", "body", place(chamferBox(0.175, 0.06, 0.37, 0.016), 0, -0.035, -0.005), GUNMETAL_GRAY);
  addPart("metal", "body", place(chamferBox(0.12, 0.075, 0.11, 0.014), 0, 0.005, -0.265), PURE_WHITE);
  addPart("shell", "body", place(chamferBox(0.124, 0.02, 0.03, 0.005), 0, 0.03, -0.3), ACCENT_ORANGE);
  addPart("glow", "body", place(chamferBox(0.05, 0.006, 0.003, 0.001), 0, 0, -0.321), [0.3, 1.6, 0.4], false);

  for (const sideSign of [1, -1]) {
    for (let ventIndex = 0; ventIndex < 4; ventIndex++) {
      addPart(
        "metal",
        "body",
        place(chamferBox(0.004, 0.01, 0.06, 0.001), sideSign * 0.0885, -0.045 + ventIndex * 0.016, -0.06),
        [0.2, 0.2, 0.2],
      );
    }
    addPart(
      "metal",
      "body",
      tubeGeometryAlongCurve(
        [
          [sideSign * 0.075, -0.055, 0.13],
          [sideSign * 0.135, -0.175, 0.16],
          [sideSign * 0.135, -0.192, 0.11],
          [sideSign * 0.135, -0.192, -0.14],
          [sideSign * 0.135, -0.175, -0.19],
          [sideSign * 0.075, -0.055, -0.15],
        ],
        0.0085,
        6,
        false,
        0.5,
      ),
      BRIGHT_STEEL,
    );
    for (const zOffset of [0.07, -0.1]) {
      addPart("shell", "body", place(cylinderAlongZ(0.0135, 0.0135, 0.07, 8), sideSign * 0.135, -0.192, zOffset), RUBBER_BLACK);
    }
    addPart("metal", "body", tubeBetween([sideSign * 0.04, 0.07, -0.17], [sideSign * 0.085, 0.37, -0.27], 0.004, 0.002, 5), GUNMETAL_GRAY);
    addPart("metal", "body", place(cylinder(0.008, 0.01, 0.025, 6), sideSign * 0.04, 0.078, -0.17), BRIGHT_STEEL);
  }

  addPart("metal", "body", place(cylinder(0.007, 0.007, 0.04, 6), 0, 0.105, 0.1), BRIGHT_STEEL);
  addPart("shell", "body", place(cylinder(0.034, 0.036, 0.018, 14), 0, 0.132, 0.1), SHELL_WHITE);
  addPart("metal", "body", place(chamferBox(0.07, 0.03, 0.09, 0.008), 0, -0.075, 0.235), PURE_WHITE);

  const rotorHubGeometry = createRotorHubGeometry();
  for (let rotorIndex = 0; rotorIndex < 4; rotorIndex++) {
    const [rotorX, rotorY, rotorZ] = anchors.rotors[rotorIndex];
    const signX = Math.sign(rotorX);
    const signZ = Math.sign(rotorZ);

    addPart("metal", "body", tubeBetween([signX * 0.07, 0, signZ * 0.09], [rotorX, rotorY - 0.05, rotorZ], 0.017, 0.015, 8), GUNMETAL_GRAY);
    addPart(
      "shell",
      "body",
      place(chamferBox(0.07, 0.045, 0.07, 0.014), signX * 0.085, 0, signZ * 0.1, 0, signX * signZ * 0.74, 0),
      SHELL_WHITE,
    );
    addPart(
      "shell",
      "body",
      tubeGeometryAlongCurve(
        [
          [signX * 0.09, 0.02, signZ * 0.12],
          [signX * 0.18, 0.012, signZ * 0.19],
          [rotorX - signX * 0.05, rotorY - 0.03, rotorZ - signZ * 0.04],
        ],
        0.005,
        5,
      ),
      RUBBER_BLACK,
    );
    addPart("metal", "body", place(cylinder(0.04, 0.03, 0.075, 12), rotorX, rotorY - 0.05, rotorZ), GUNMETAL_GRAY);
    addPart("metal", "body", place(cylinder(0.042, 0.042, 0.012, 12), rotorX, rotorY - 0.02, rotorZ), BRIGHT_STEEL);
    addPart("shell", "body", place(rotorHubGeometry.clone(), rotorX, rotorY, rotorZ), SHELL_WHITE);
    addPart(
      "shell",
      "body",
      place(new THREE.TorusGeometry(0.196, 0.0085, 6, 28), rotorX, rotorY + 0.036, rotorZ, HALF_PI, 0, 0),
      ACCENT_ORANGE,
    );

    for (let spokeIndex = 0; spokeIndex < 3; spokeIndex++) {
      const spokeAngle = spokeIndex * 2.094 + 0.5 + rotorIndex;
      addPart(
        "metal",
        "body",
        place(
          chamferBox(0.145, 0.007, 0.016, 0.002),
          rotorX + Math.cos(spokeAngle) * 0.105,
          rotorY - 0.022,
          rotorZ - Math.sin(spokeAngle) * 0.105,
          0,
          spokeAngle,
          0,
        ),
        GUNMETAL_GRAY,
      );
    }

    for (let vaneIndex = -1; vaneIndex <= 1; vaneIndex++) {
      const vaneAngle = Math.atan2(signZ, signX) + vaneIndex * 0.2;
      addPart(
        "shell",
        "body",
        place(
          chamferBox(0.012, 0.05, 0.036, 0.003),
          rotorX + Math.cos(vaneAngle) * 0.205,
          rotorY,
          rotorZ + Math.sin(vaneAngle) * 0.205,
          0,
          -vaneAngle,
          0,
        ),
        vaneIndex === 0 ? DARK_PANEL : ACCENT_YELLOW,
      );
    }

    addPart("metal", "rotor" + rotorIndex, place(cylinder(0.017, 0.02, 0.03, 8), 0, -0.002, 0), BRIGHT_STEEL);
    addPart("metal", "rotor" + rotorIndex, place(chamferBox(0.158, 0.0035, 0.03, 0.001), 0.088, 0.008, 0, 0.22, 0, 0), GUNMETAL_GRAY);
    addPart("metal", "rotor" + rotorIndex, place(chamferBox(0.158, 0.0035, 0.03, 0.001), -0.088, 0.008, 0, -0.22, 0, 0), GUNMETAL_GRAY);
    addPart("shell", "rotor" + rotorIndex, place(chamferBox(0.02, 0.004, 0.031, 0.001), 0.158, 0.008, 0, 0.22, 0, 0), ACCENT_YELLOW);
    addPart("shell", "rotor" + rotorIndex, place(chamferBox(0.02, 0.004, 0.031, 0.001), -0.158, 0.008, 0, -0.22, 0, 0), ACCENT_YELLOW);

    const discGeometry = new THREE.RingGeometry(0.03, 0.168, 24, 1);
    discGeometry.rotateX(-HALF_PI);
    extraSkeleton.add("disc", "body", place(discGeometry, rotorX, rotorY + 0.008, rotorZ), [1, 1, 1], false);
  }

  addPart("glow", "strobeR", place(scaledSphere(0.012, 8, 6), 0.33 + 0.215, 0.035, 0.3), [10, 0.4, 0.2], false);
  addPart("glow", "strobeR", place(scaledSphere(0.012, 8, 6), 0.33 + 0.215, 0.035, -0.3), [10, 0.4, 0.2], false);
  addPart("glow", "strobeG", place(scaledSphere(0.012, 8, 6), -0.33 - 0.215, 0.035, 0.3), [0.3, 9, 1], false);
  addPart("glow", "strobeG", place(scaledSphere(0.012, 8, 6), -0.33 - 0.215, 0.035, -0.3), [0.3, 9, 1], false);
  addPart("glow", "strobeW", place(scaledSphere(0.011, 8, 6), 0, 0.05, -0.325), [9, 9, 9], false);
  addPart("metal", "gimbalYaw", place(cylinder(0.036, 0.036, 0.014, 12), 0, -0.004, 0), GUNMETAL_GRAY);
  addPart("metal", "gimbalYaw", place(chamferBox(0.156, 0.01, 0.03, 0.003), 0, -0.014, 0), PURE_WHITE);
  for (const sideSign of [1, -1]) {
    addPart("metal", "gimbalYaw", place(chamferBox(0.009, 0.075, 0.03, 0.003), sideSign * 0.0735, -0.05, 0), PURE_WHITE);
  }

  addPart("metal", "ball", place(scaledSphere(0.06, 18, 12), 0, 0, 0), GUNMETAL_GRAY);
  addPart("metal", "ball", place(cylinderAlongX(0.013, 0.013, 0.142, 8), 0, 0, 0), BRIGHT_STEEL);
  addPart("metal", "ball", place(cylinderAlongZ(0.031, 0.036, 0.03, 14), 0, 0.004, 0.048), PURE_WHITE);
  addPart("lens", "ball", place(cylinderAlongZ(0.025, 0.025, 0.004, 14), 0, 0.004, 0.0645), [1, 1, 1], false);
  addPart("metal", "ball", place(cylinderAlongZ(0.012, 0.012, 0.01, 8), 0.03, 0.036, 0.04), [0.1, 0.12, 0.2]);
  addPart(
    "metal",
    "ball",
    place(cylinderAlongZ(0.019, 0.023, 0.045, 10), anchors.lamp[0], anchors.lamp[1], anchors.lamp[2] - 0.022),
    GUNMETAL_GRAY,
  );
  addPart("glow", "lamp", place(cylinderAlongZ(0.016, 0.016, 0.003, 10), 0, 0, 0.001), [11, 9.8, 7.6], false);

  {
    const coneGeometry = new THREE.ConeGeometry(1.25, 9, 20, 6, true);
    coneGeometry.translate(0, -9 / 2, 0);
    coneGeometry.rotateX(-HALF_PI);
    extraSkeleton.add("cone", "lamp", coneGeometry, [1, 1, 1], false);
  }

  addPart("metal", "gun", place(chamferBox(0.05, 0.03, 0.05, 0.006), 0, 0.012, 0), PURE_WHITE);
  addPart("metal", "gun", place(cylinderAlongX(0.012, 0.012, 0.07, 8), 0, -0.005, 0), BRIGHT_STEEL);
  addPart("metal", "gun", place(chamferBox(0.052, 0.046, 0.13, 0.008), 0, -0.032, 0), PURE_WHITE);
  addPart("shell", "gun", place(chamferBox(0.054, 0.012, 0.05, 0.003), 0, -0.02, -0.03), ACCENT_ORANGE);
  for (const barrelOffset of [-0.014, 0.014]) {
    addPart("metal", "gun", place(cylinderAlongZ(0.0085, 0.0085, 0.2, 8), barrelOffset, -0.032, 0.16), GUNMETAL_GRAY);
    addPart("metal", "gun", place(cylinderAlongZ(0.012, 0.012, 0.03, 8), barrelOffset, -0.032, 0.255), PURE_WHITE);
  }
  addPart("metal", "gun", place(chamferBox(0.045, 0.012, 0.012, 0.002), 0, -0.032, 0.2), BRIGHT_STEEL);
  addPart("metal", "gun", place(chamferBox(0.03, 0.05, 0.05, 0.006), 0.04, -0.035, -0.02), GUNMETAL_GRAY);

  const bodyBuild = bodySkeleton.build(["shell", "metal", "glow", "lens"]);
  const extraBuild = extraSkeleton.build(["disc", "cone"]);
  bodyBuild.extra = extraBuild;
  return bodyBuild;
}

/** 海鸥的数值调校。 */
const GULL_TUNING = {
  hp: 45,
  boltDamage: 7,
  boltSpeed: 70,
  burst: 3,
  burstGap: 0.12,
  telegraph: 0.55,
  cooldown: [1.9, 3.3],
  rangeMin: 12,
  rangeMax: 25,
  altMin: 4,
  altMax: 8,
  maxSpeed: 8,
  patrolSpeed: 3,
  accel: 11,
  spreadFar: 0.065,
  spreadNear: 0.018,
  fireRange: 42,
  explodeRadius: 3,
  explodeDamage: 30,
};

/** 猎犬的数值调校。 */
const HOUND_TUNING = {
  hp: 140,
  shotDamage: 5,
  burst: 4,
  burstGap: 0.11,
  telegraph: 0.5,
  cooldown: [1.8, 3],
  runSpeed: 4.5,
  stalkSpeed: 2,
  patrolSpeed: 1.5,
  accel: 7,
  turnRate: 2.5,
  rangeMin: 8,
  rangeMax: 18,
  spreadFar: 0.12,
  spreadNear: 0.045,
  lungeRange: 3,
  lungeDamage: 15,
  lungeCooldown: 3.5,
  lungeSpeed: 9.5,
  replan: 0.6,
  smokeBelow: 0.4,
};

const gullAimVector = new THREE.Vector3();
const gullDirection = new THREE.Vector3();
const gullSteering = new THREE.Vector3();
const gullTargetPoint = new THREE.Vector3();

const houndFootPoint = new THREE.Vector3();
const houndCapsuleEnd = new THREE.Vector3();
const houndAimDirection = new THREE.Vector3();
const houndMuzzlePoint = new THREE.Vector3();
const houndTracerEnd = new THREE.Vector3();
const houndAimPoint = new THREE.Vector3();
const legIkResult = { abd: 0, hip: 0, knee: 0, reach: 0 };
const LEG_PAIRS = [
  [0, 3],
  [1, 2],
];

/** 海鸥：悬停、环绕、点射并在坠毁时爆炸。 */
class GullEnemy {
  constructor(director, rigDefinition, materials, poolIndex) {
    const ctx = director.ctx;
    const rng = director.rng;
    const lensMaterial = materials.lensBase.clone();
    const rig = assembleRig(
      rigDefinition,
      {
        shell: materials.shell,
        metal: materials.metal,
        glow: materials.glow,
        lens: lensMaterial,
        disc: materials.disc,
        cone: materials.cone,
      },
      {
        radius: 0.9,
        center: [0, 0, 0],
        extra: {
          def: rigDefinition.extra,
          radius: 10,
        },
      },
    );
    const bones = rig.bones;

    rig.group.rotation.order = "YXZ";
    rig.group.visible = false;

    const label = ctx.mats.label("G-" + String(poolIndex + 11), {
      color: "black",
      font: "stencil",
      distress: 0.35,
    });
    const labelWidth = 0.105;
    const labelHeight = Math.min(0.045, labelWidth / (label.aspect || 3));
    const labelGeometry = new THREE.PlaneGeometry(labelWidth, labelHeight);
    labelGeometry.rotateX(-Math.PI / 2);
    labelGeometry.rotateY(Math.PI);
    const labelMesh = new THREE.Mesh(labelGeometry, label.material);
    labelMesh.position.set(0, 0.0985, -0.085);
    labelMesh.castShadow = false;
    labelMesh.receiveShadow = true;
    bones.body.add(labelMesh);

    this.ctx = ctx;
    this.rng = rng;
    this.director = director;
    this.id = 0;
    this.type = "gull";
    this.pos = rig.group.position;
    this.alive = false;
    this.hp = GULL_TUNING.hp;
    this.active = false;
    this.rig = rig;
    this.lens = lensMaterial;
    this.vel = new THREE.Vector3();
    this.yaw = 0;
    this.pitch = 0;
    this.roll = 0;
    this.home = new THREE.Vector3();
    this.lastKnown = new THREE.Vector3();
    this.sensor = new THREE.Vector3();
    this.fwd = new THREE.Vector3(0, 0, 1);
    this.muzzle = new THREE.Vector3();
    this.mode = "patrol";
    this.los = false;
    this.seeT = 0;
    this.noSeeT = 0;
    this.senseT = 0;
    this.exposure = 0;
    this.modeT = 0;
    this.passive = false;
    this.hasToken = false;
    this.orbitA = 0;
    this.orbitDir = 1;
    this.orbitR = 16;
    this.alt = 6;
    this.hoverY = 0;
    this.phase = 0;
    this.ceil = 1e9;
    this.ceilT = 0;
    this.flipT = 0;
    this.avoid = new THREE.Vector3();
    this.atk = "idle";
    this.atkT = 0;
    this.cool = 1;
    this.shots = 0;
    this.smokeT = 0;
    this.feeler = 0;
    this.strobeT = 0;
    this.flare = 0;
    this.lensC = [CALM_LENS_COLOR[0], CALM_LENS_COLOR[1], CALM_LENS_COLOR[2]];
    this.dieT = 0;
    this.spin = 0;
    this.lostRotor = 0;
    this.gy = 0;
    this.gp = 0;
    this.loop = null;
    this.sweep = 0;
    this.thr = 1;
  }

  damage(amount, point, impulse, part) {
    if (!this.alive) return false;
    this.hp -= amount;
    this.ctx.events.emit("enemy:hit", {
      enemy: this,
      point,
      part: part || "body",
    });
    if (impulse) {
      this.vel.addScaledVector(impulse, Math.min(3, amount * 0.09));
      this.roll += (this.rng() - 0.5) * 0.5;
      this.pitch += (this.rng() - 0.5) * 0.4;
    }
    this.director.provoke(this);
    if (this.hp <= 0) {
      this.destroy(impulse);
      return true;
    }
    return false;
  }

  _activate(position, options = {}) {
    this.active = true;
    this.alive = true;
    this.hp = GULL_TUNING.hp;
    this.passive = !!options.passive;
    this.pos.copy(position);
    this.home.copy(position);
    this.vel.set(0, 0, 0);
    this.yaw = options.yaw ?? this.rng() * 6.283;
    this.pitch = this.roll = 0;
    this.mode = options.state === "alert" ? "investigate" : "patrol";
    this.modeT = 8;
    this.lastKnown.copy(
      options.target || (this.ctx.player ? this.ctx.player.pos : position),
    );
    this.los = false;
    this.seeT = this.noSeeT = 0;
    this.exposure = 0;
    this.senseT = this.rng() * 0.2;
    this.hasToken = false;
    this.orbitDir = this.rng() < 0.5 ? 1 : -1;
    this.orbitR =
      GULL_TUNING.rangeMin +
      2 +
      this.rng() * (GULL_TUNING.rangeMax - GULL_TUNING.rangeMin - 5);
    this.alt =
      options.hover ??
      GULL_TUNING.altMin + 0.8 + this.rng() * (GULL_TUNING.altMax - GULL_TUNING.altMin - 1.6);
    this.hoverFixed = options.hover != null;
    this.patrolR = options.patrolRadius ?? 4 + this.rng() * 5;
    this.phase = this.rng() * 6.283;
    this.orbitA = this.rng() * 6.283;
    this.ceil = 1e9;
    this.flipT = 3 + this.rng() * 4;
    this.atk = "idle";
    this.cool = 1 + this.rng() * 1.5;
    this.dieT = 0;
    this.spin = 0;
    this.lostRotor = -1;
    this.flare = 0;
    this.thr = 1;

    for (let rotorIndex = 0; rotorIndex < 4; rotorIndex++) {
      this.rig.bones["rotor" + rotorIndex].scale.setScalar(1);
    }
    this.rig.bones.lamp.scale.setScalar(1);
    this.rig.bones.body.rotation.set(0, 0, 0);
    this.rig.group.visible = true;
    this.rig.group.rotation.set(0, this.yaw, 0);

    if (this.ctx.audio && this.ctx.audio.loop && !this.loop) {
      try {
        this.loop = this.ctx.audio.loop("gull_rotor", {
          pos: this.pos,
          gain: 0.5,
        });
      } catch {
        this.loop = null;
      }
    }
  }

  _deactivate() {
    this.active = false;
    this.alive = false;
    this.rig.group.visible = false;
    this.director.releaseToken(this);
    if (this.loop) {
      try {
        this.loop.stop();
      } catch {}
      this.loop = null;
    }
  }

  _raycast(origin, direction, maxDistance, hit) {
    const offsetX = origin.x - this.pos.x;
    const offsetY = (origin.y - this.pos.y + 0.03) * 2.3;
    const offsetZ = origin.z - this.pos.z;
    const dirX = direction.x;
    const dirY = direction.y * 2.3;
    const dirZ = direction.z;
    const quadA = dirX * dirX + dirY * dirY + dirZ * dirZ;
    const quadB = offsetX * dirX + offsetY * dirY + offsetZ * dirZ;
    const quadC = offsetX * offsetX + offsetY * offsetY + offsetZ * offsetZ - 0.5 * 0.5;
    const discriminant = quadB * quadB - quadA * quadC;
    if (discriminant < 0) return false;
    const distance = (-quadB - Math.sqrt(discriminant)) / quadA;
    if (distance < 0 || distance > maxDistance || distance >= hit.dist) return false;
    hit.dist = distance;
    hit.part = "body";
    hit.enemy = this;
    hit.point.copy(origin).addScaledVector(direction, distance);
    hit.normal.copy(hit.point).sub(this.pos);
    hit.normal.y *= 2.3;
    hit.normal.normalize();
    return true;
  }

  _update(dt) {
    if (this.alive) this.updateAlive(dt);
    else this.updateWreck(dt);
  }

  destroy(impulse) {
    this.alive = false;
    this.director.releaseToken(this);
    this.dieT = 0;
    this.lostRotor = Math.floor(this.rng() * 4);
    this.rig.bones["rotor" + this.lostRotor].scale.setScalar(1e-4);

    const rotorPosition = GULL_ANCHORS.rotors[this.lostRotor];
    gullAimVector
      .set(rotorPosition[0], 0.05, rotorPosition[2])
      .applyAxisAngle(UP, this.yaw)
      .add(this.pos);

    this.ctx.fx.sparks(gullAimVector, UP, 14);
    this.ctx.fx.debris(gullAimVector, {
      count: 3,
    });
    this.ctx.fx.smoke(gullAimVector, {
      size: 0.5,
      life: 1,
    });

    this.spin = (this.rng() < 0.5 ? -1 : 1) * (5 + this.rng() * 3);
    this.vel.y += 1.5;
    if (impulse) this.vel.addScaledVector(impulse, 2.5);
    this.rig.bones.lamp.scale.setScalar(1e-4);
    this.rig.bones.strobeG.scale.setScalar(1e-4);
    this.rig.bones.strobeR.scale.setScalar(1e-4);
    this.rig.bones.strobeW.scale.setScalar(1e-4);
    this.lens.color.setRGB(0.3, 0.05, 0.02);
    this.ctx.events.emit("enemy:killed", {
      enemy: this,
      pos: this.pos,
      type: "gull",
    });
  }

  updateWreck(dt) {
    this.dieT += dt;
    this.vel.y -= 9.5 * dt;
    this.vel.x *= 1 - 0.4 * dt;
    this.vel.z *= 1 - 0.4 * dt;
    this.spin += Math.sign(this.spin) * 7 * dt;
    this.yaw += this.spin * dt;
    this.roll += this.spin * 0.35 * dt;
    this.pitch += 0.9 * dt;

    const speed = this.vel.length();
    const step = speed * dt;
    let landed = this.dieT > 5 || this.pos.y < -3;

    if (!landed && speed > 0.01) {
      gullDirection.copy(this.vel).multiplyScalar(1 / speed);
      const hit = this.ctx.physics.raycast(this.pos, gullDirection, step + 0.3);
      if (hit) {
        this.pos.copy(hit.point).addScaledVector(hit.normal, 0.2);
        landed = true;
      }
    }

    if (!landed) this.pos.addScaledVector(this.vel, dt);
    this.rig.group.rotation.set(this.pitch, this.yaw, this.roll);

    for (let rotorIndex = 0; rotorIndex < 4; rotorIndex++) {
      if (rotorIndex !== this.lostRotor) {
        this.rig.bones["rotor" + rotorIndex].rotation.y +=
          (rotorIndex % 3 === 0 ? 1 : -1) * 30 * Math.max(0.2, 1 - this.dieT * 0.5) * dt;
      }
    }

    this.smokeT -= dt;
    if (this.smokeT <= 0) {
      this.smokeT = 0.045;
      this.ctx.fx.smoke(this.pos, {
        size: 0.45,
        life: 1.3,
        color: 1381914,
        rise: 0.6,
      });
      if (this.rng() < 0.5) {
        gullAimVector.set(this.rng() - 0.5, this.rng(), this.rng() - 0.5).normalize();
        this.ctx.fx.sparks(this.pos, gullAimVector, 3);
      }
    }

    if (this.loop) {
      this.loop.setPos(this.pos);
      this.loop.setPitch(Math.max(0.4, 1.25 - this.dieT * 0.4));
      this.loop.setGain(0.5);
    }

    if (landed) {
      this.ctx.fx.explosion(this.pos, 1.2);
      if (this.ctx.combat && this.ctx.combat.explode) {
        this.ctx.combat.explode(
          this.pos,
          GULL_TUNING.explodeRadius,
          GULL_TUNING.explodeDamage,
          "enemy",
        );
      }
      this.director.retire(this);
    }
  }

  updateAlive(dt) {
    const player = this.ctx.player;
    const time = this.director.t;

    this.fwd.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    this.sensor
      .set(0, -0.17, 0.27)
      .applyAxisAngle(UP, this.yaw)
      .add(this.pos);

    this.director.think(this, dt, 0.4);

    const engaging = this.mode === "engage";
    const lowHealth = this.hp < GULL_TUNING.hp * 0.5;
    let maxSpeed = GULL_TUNING.patrolSpeed;
    let targetX;
    let targetY;
    let targetZ;

    if (engaging && player) {
      maxSpeed = GULL_TUNING.maxSpeed;
      const attacking = this.atk !== "idle";

      this.flipT -= dt;
      if (this.flipT <= 0) {
        this.flipT = 3 + this.rng() * 5;
        if (this.rng() < 0.6) this.orbitDir = -this.orbitDir;
        this.orbitR = clampValue(
          this.orbitR + (this.rng() - 0.5) * 6,
          GULL_TUNING.rangeMin + 1,
          GULL_TUNING.rangeMax - 2,
        );
      }

      if (this.noSeeT > 1.5) {
        targetX = this.lastKnown.x;
        targetZ = this.lastKnown.z;
        targetY = this.lastKnown.y + this.alt + 1;
        this.orbitA = Math.atan2(
          this.pos.z - this.lastKnown.z,
          this.pos.x - this.lastKnown.x,
        );
      } else {
        this.orbitA += ((this.orbitDir * (attacking ? 0.9 : 3.6)) / this.orbitR) * dt;
        targetX = player.pos.x + Math.cos(this.orbitA) * this.orbitR;
        targetZ = player.pos.z + Math.sin(this.orbitA) * this.orbitR;
        targetY = player.pos.y + this.alt;
      }
    } else if (this.mode === "investigate" || this.mode === "search") {
      maxSpeed = 5.5;
      this.orbitA += 0.5 * dt;
      targetX = this.lastKnown.x + Math.cos(this.orbitA) * 4.5;
      targetZ = this.lastKnown.z + Math.sin(this.orbitA) * 4.5;
      targetY = this.lastKnown.y + Math.min(this.alt, 5.5);
    } else {
      this.orbitA += 0.28 * dt * this.orbitDir;
      targetX = this.home.x + Math.cos(this.orbitA) * this.patrolR;
      targetZ = this.home.z + Math.sin(this.orbitA) * this.patrolR;
      targetY = this.hoverFixed ? this.alt : this.home.y;
    }

    if (targetY > this.ceil) targetY = this.ceil;
    if (!this.hoverFixed && targetY < 2.2) targetY = 2.2;

    gullSteering.set(
      (targetX - this.pos.x) * 2.2 - this.vel.x * 2.4,
      (targetY - this.pos.y) * 5 - this.vel.y * 3.6,
      (targetZ - this.pos.z) * 2.2 - this.vel.z * 2.4,
    );

    this.feeler = (this.feeler + 1) % 3;
    const horizontalSpeed = Math.hypot(this.vel.x, this.vel.z);

    if (this.feeler === 0 && horizontalSpeed > 0.6) {
      gullDirection.set(this.vel.x / horizontalSpeed, 0, this.vel.z / horizontalSpeed);
      const lookAhead = 2.2 + horizontalSpeed * 0.5;
      const hit = this.ctx.physics.raycast(this.pos, gullDirection, lookAhead);
      if (hit) {
        const proximity = 1 - hit.dist / lookAhead;
        this.avoid.copy(hit.normal).multiplyScalar(26 * proximity);
        this.avoid.y += 9 * proximity;
        if (proximity > 0.5) {
          this.orbitDir = -this.orbitDir;
          this.flipT = 2.5;
        }
      }
    } else if (this.feeler === 1) {
      const hit = this.ctx.physics.raycast(this.pos, DOWN, 2.4);
      if (hit && !this.hoverFixed) this.avoid.y += (2.4 - hit.dist) * 10;
    } else if (this.feeler === 2 && ((this.ceilT -= dt * 3), this.ceilT <= 0)) {
      this.ceilT = 0.35;
      const hit = this.ctx.physics.raycast(this.pos, UP, 4);
      this.ceil = hit ? this.pos.y + hit.dist - 1.3 : 1e9;
    }

    gullSteering.add(this.avoid);
    this.avoid.multiplyScalar(Math.exp(-6 * dt));

    if (lowHealth) {
      gullSteering.x += Math.sin(time * 7.3 + this.phase) * 5;
      gullSteering.z += Math.cos(time * 6.1 + this.phase) * 5;
      gullSteering.y += Math.sin(time * 9.7) * 3;
    }

    const steeringLength = gullSteering.length();
    if (steeringLength > GULL_TUNING.accel) {
      gullSteering.multiplyScalar(GULL_TUNING.accel / steeringLength);
    }
    this.vel.addScaledVector(gullSteering, dt);

    let speed = this.vel.length();
    if (speed > maxSpeed) {
      this.vel.multiplyScalar(maxSpeed / speed);
      speed = maxSpeed;
    }

    for (let axis = 0; axis < 3; axis++) {
      const component = axis === 0 ? this.vel.x : axis === 1 ? this.vel.y : this.vel.z;
      if (Math.abs(component) < 0.02) continue;
      const sign = component > 0 ? 1 : -1;
      const clearance = axis === 1 ? 0.35 : 0.62;
      gullDirection.set(axis === 0 ? sign : 0, axis === 1 ? sign : 0, axis === 2 ? sign : 0);
      const hit = this.ctx.physics.raycast(
        this.pos,
        gullDirection,
        Math.abs(component) * dt + clearance,
      );
      if (hit) {
        this.vel.setComponent(axis, -component * 0.25);
        this.avoid.setComponent(axis, this.avoid.getComponent(axis) - sign * 8);
        if (hit.dist < clearance) {
          this.pos.setComponent(
            axis,
            this.pos.getComponent(axis) - sign * (clearance - hit.dist),
          );
        }
      }
    }

    this.pos.addScaledVector(this.vel, dt);
    if (!this.hoverFixed) {
      const groundY =
        this.ctx.physics.groundHeight(this.pos.x, this.pos.z, this.pos.y + 0.5) + 1.1;
      if (this.pos.y < groundY) {
        this.pos.y = groundY;
        if (this.vel.y < 0) this.vel.y = 0;
      }
    }

    let desiredYaw = this.yaw;
    if (
      (engaging || this.mode === "search" || this.mode === "investigate") &&
      player
    ) {
      const facePoint = engaging && this.noSeeT < 1.5 ? player.pos : this.lastKnown;
      desiredYaw = Math.atan2(facePoint.x - this.pos.x, facePoint.z - this.pos.z);
    } else if (horizontalSpeed > 0.4) {
      desiredYaw = Math.atan2(this.vel.x, this.vel.z);
    }

    const yawDelta = normalizeAngleDelta(desiredYaw, this.yaw);
    this.yaw += clampValue(yawDelta, -3.2 * dt, 3.2 * dt);

    const cosYaw = Math.cos(this.yaw);
    const sinYaw = Math.sin(this.yaw);
    const localSteeringX = gullSteering.x * sinYaw + gullSteering.z * cosYaw;
    const localSteeringZ = gullSteering.x * cosYaw - gullSteering.z * sinYaw;
    let pitchTarget = clampValue(localSteeringX * 0.04, -0.42, 0.42);
    let rollTarget = clampValue(-localSteeringZ * 0.04, -0.42, 0.42);

    if (lowHealth) {
      pitchTarget += Math.sin(time * 11 + this.phase) * 0.1;
      rollTarget += Math.cos(time * 8.7 + this.phase * 2) * 0.13;
    }

    const smoothing = 1 - Math.exp(-7 * dt);
    this.pitch += (pitchTarget - this.pitch) * smoothing;
    this.roll += (rollTarget - this.roll) * smoothing;
    this.rig.group.rotation.set(this.pitch, this.yaw, this.roll);
    this.rig.bones.body.position.y =
      Math.sin(time * 2.1 + this.phase) * 0.045 +
      Math.sin(time * 3.7 + this.phase * 1.7) * 0.018;
    this.thr +=
      (1 +
        clampValue(gullSteering.y * 0.03, -0.25, 0.4) +
        horizontalSpeed * 0.02 -
        this.thr) *
      smoothing;

    const rotorSpin = 41 * this.thr * dt;
    this.rig.bones.rotor0.rotation.y += rotorSpin;
    this.rig.bones.rotor1.rotation.y -= rotorSpin * 1.03;
    this.rig.bones.rotor2.rotation.y -= rotorSpin * 0.98;
    this.rig.bones.rotor3.rotation.y += rotorSpin * 1.01;

    const strobePhase = (time * 0.9 + this.phase * 0.1) % 1;
    const strobeOn = strobePhase < 0.05 || (strobePhase > 0.13 && strobePhase < 0.18) ? 1 : 1e-4;
    this.rig.bones.strobeR.scale.setScalar(strobeOn);
    this.rig.bones.strobeG.scale.setScalar(strobeOn);
    this.rig.bones.strobeW.scale.setScalar(
      strobePhase > 0.5 && strobePhase < 0.56 ? 1 : 1e-4,
    );

    if (engaging && player) {
      gullTargetPoint.set(player.pos.x, player.pos.y + 1.1, player.pos.z);
    } else if (this.mode !== "patrol") {
      this.sweep += dt;
      gullTargetPoint.set(
        this.lastKnown.x + Math.sin(this.sweep * 0.9) * 3,
        this.lastKnown.y,
        this.lastKnown.z + Math.cos(this.sweep * 0.7) * 3,
      );
    } else {
      this.sweep += dt;
      const sweepYaw = this.yaw + Math.sin(this.sweep * 0.5 + this.phase) * 0.9;
      gullTargetPoint.set(
        this.pos.x + Math.sin(sweepYaw) * 5,
        this.pos.y - (this.hoverFixed ? 1.6 : 5),
        this.pos.z + Math.cos(sweepYaw) * 5,
      );
    }

    gullAimVector.copy(gullTargetPoint).sub(this.sensor);
    const aimLocalX = gullAimVector.x * cosYaw - gullAimVector.z * sinYaw;
    const aimLocalZ = gullAimVector.x * sinYaw + gullAimVector.z * cosYaw;
    const aimY = gullAimVector.y;
    const gimbalYawTarget = Math.atan2(aimLocalX, aimLocalZ);
    const gimbalPitchTarget = clampValue(
      Math.atan2(-aimY, Math.hypot(aimLocalX, aimLocalZ)),
      -0.5,
      1.5,
    );
    const gimbalSmoothing = 1 - Math.exp(-9 * dt);
    this.gy += normalizeAngleDelta(gimbalYawTarget, this.gy) * gimbalSmoothing;
    this.gp += (gimbalPitchTarget - this.gp) * gimbalSmoothing;
    this.rig.bones.gimbalYaw.rotation.y = this.gy;
    this.rig.bones.ball.rotation.x = this.gp - this.pitch;
    this.rig.bones.gun.rotation.x = clampValue(this.gp, -0.2, 1.3) - this.pitch;

    const lensTarget = engaging ? COMBAT_LENS_COLOR : CALM_LENS_COLOR;
    const lensBoost = 1 + this.flare * 3.2 + (engaging ? 0 : Math.sin(time * 3 + this.phase) * 0.15);
    for (let channel = 0; channel < 3; channel++) {
      this.lensC[channel] +=
        (lensTarget[channel] - this.lensC[channel]) * (1 - Math.exp(-8 * dt));
    }
    this.lens.color.setRGB(
      this.lensC[0] * lensBoost,
      this.lensC[1] * lensBoost,
      this.lensC[2] * lensBoost,
    );
    this.flare = Math.max(0, this.flare - dt * 1.5);
    this.muzzle.set(0, -0.12, 0.17).applyAxisAngle(UP, this.yaw).add(this.pos);
    this.cool -= dt;

    if (this.atk === "idle") {
      if (
        engaging &&
        this.los &&
        this.cool <= 0 &&
        player &&
        player.alive &&
        Math.abs(yawDelta) < 0.35 &&
        this.pos.distanceTo(player.pos) < GULL_TUNING.fireRange &&
        this.director.requestToken(this)
      ) {
        this.atk = "tele";
        this.atkT = GULL_TUNING.telegraph;
        this.ctx.events.emit("enemy:telegraph", {
          enemy: this,
          type: "gull",
          time: GULL_TUNING.telegraph,
          pos: this.pos,
        });
      }
    } else if (this.atk === "tele") {
      this.atkT -= dt;
      this.flare = Math.min(1, this.flare + dt * 4.5);
      if (engaging) {
        if (this.atkT <= 0) {
          this.atk = "burst";
          this.shots = GULL_TUNING.burst;
          this.atkT = 0;
          this.lead = 0.2 + this.rng() * 0.65;
        }
      } else {
        this.atk = "idle";
        this.director.releaseToken(this);
      }
    } else if (this.atk === "burst" && ((this.atkT -= dt), (this.flare = 1), this.atkT <= 0)) {
      this.atkT = GULL_TUNING.burstGap;
      this.shots--;
      if (player) {
        const distance = this.muzzle.distanceTo(player.pos);
        const travelTime = distance / GULL_TUNING.boltSpeed;
        gullTargetPoint.set(
          player.pos.x + player.vel.x * travelTime * this.lead,
          player.pos.y + 1.05,
          player.pos.z + player.vel.z * travelTime * this.lead,
        );
        gullDirection.copy(gullTargetPoint).sub(this.muzzle).normalize();
        const spread =
          (GULL_TUNING.spreadFar +
            (GULL_TUNING.spreadNear - GULL_TUNING.spreadFar) * this.exposure) *
          (1 + this.director.playerSpeed * 0.45) *
          (lowHealth ? 1.5 : 1);
        gullDirection.x += (this.rng() - 0.5) * 2 * spread;
        gullDirection.y += (this.rng() - 0.5) * 2 * spread;
        gullDirection.z += (this.rng() - 0.5) * 2 * spread;
        gullDirection.normalize();
        this.director.fireBolt(this.muzzle, gullDirection, this);
        this.ctx.fx.muzzleFlash(this.muzzle, gullDirection, {
          scale: 0.55,
        });
        this.ctx.events.emit("enemy:fire", {
          enemy: this,
          pos: this.muzzle,
          dir: gullDirection,
          type: "gull",
        });
        this.vel.addScaledVector(gullDirection, -0.35);
      }
      if (this.shots <= 0) {
        this.atk = "idle";
        this.cool =
          GULL_TUNING.cooldown[0] +
          this.rng() * (GULL_TUNING.cooldown[1] - GULL_TUNING.cooldown[0]);
        this.director.releaseToken(this);
      }
    }

    if (lowHealth) {
      this.smokeT -= dt;
      if (this.smokeT <= 0) {
        this.smokeT = 0.16;
        this.ctx.fx.smoke(this.pos, {
          size: 0.3,
          life: 1.1,
          color: 2500652,
          rise: 0.8,
        });
        if (this.rng() < 0.15) this.ctx.fx.sparks(this.pos, DOWN, 2);
      }
    }

    if (this.loop) {
      this.loop.setPos(this.pos);
      this.loop.setPitch(
        0.85 + this.thr * 0.2 + (lowHealth ? Math.sin(time * 13) * 0.05 : 0),
      );
    }
  }
}

/** 猎犬：寻路逼近、点射与近身扑咬。 */
class HoundEnemy {
  constructor(director, rigDefinition, materials, poolIndex) {
    const ctx = director.ctx;
    const rng = director.rng;
    const lensMaterial = materials.lensBase.clone();
    const rig = assembleRig(
      rigDefinition,
      {
        shell: materials.shell,
        metal: materials.metal,
        glow: materials.glow,
        lens: lensMaterial,
      },
      {
        radius: 1.5,
        center: [0, 0.6, 0],
      },
    );
    const bones = rig.bones;
    rig.group.visible = false;

    const abdomenBones = [];
    const thighBones = [];
    const shinBones = [];
    for (let legIndex = 0; legIndex < 4; legIndex++) {
      abdomenBones.push(bones["abd" + HOUND_RIG.legNames[legIndex]]);
      thighBones.push(bones["thigh" + HOUND_RIG.legNames[legIndex]]);
      shinBones.push(bones["shin" + HOUND_RIG.legNames[legIndex]]);
    }

    const label = ctx.mats.label("H-" + String(poolIndex + 3).padStart(2, "0"), {
      color: "black",
      font: "stencil",
      distress: 0.3,
    });
    const labelWidth = 0.2;
    const labelHeight = Math.min(0.085, labelWidth / (label.aspect || 3));
    const leftLabelGeometry = new THREE.PlaneGeometry(labelWidth, labelHeight);
    leftLabelGeometry.rotateY(Math.PI / 2);
    leftLabelGeometry.translate(0.1675, 0.03, -0.085);
    const rightLabelGeometry = new THREE.PlaneGeometry(labelWidth, labelHeight);
    rightLabelGeometry.rotateY(-Math.PI / 2);
    rightLabelGeometry.translate(-0.1675, 0.03, -0.085);
    const labelMesh = new THREE.Mesh(
      director.mergeSimple([leftLabelGeometry, rightLabelGeometry]),
      label.material,
    );
    labelMesh.castShadow = false;
    labelMesh.receiveShadow = true;
    bones.body.add(labelMesh);

    const feet = [0, 1, 2, 3].map(() => ({
      p: new THREE.Vector3(),
      from: new THREE.Vector3(),
      to: new THREE.Vector3(),
      slide: new THREE.Vector3(),
    }));

    this.ctx = ctx;
    this.rng = rng;
    this.director = director;
    this.abdomenBones = abdomenBones;
    this.thighBones = thighBones;
    this.shinBones = shinBones;
    this.id = 0;
    this.type = "hound";
    this.pos = rig.group.position;
    this.alive = false;
    this.hp = HOUND_TUNING.hp;
    this.active = false;
    this.rig = rig;
    this.lens = lensMaterial;
    this.feet = feet;
    this.yaw = 0;
    this.speed = 0;
    this.yawRate = 0;
    this.home = new THREE.Vector3();
    this.lastKnown = new THREE.Vector3();
    this.goal = new THREE.Vector3();
    this.firePos = new THREE.Vector3();
    this.firePlayer = new THREE.Vector3();
    this.sensor = new THREE.Vector3();
    this.fwd = new THREE.Vector3(0, 0, 1);
    this.muzzle = new THREE.Vector3();
    this.headPos = new THREE.Vector3();
    this.push = new THREE.Vector3();
    this.mode = "patrol";
    this.los = false;
    this.seeT = 0;
    this.noSeeT = 0;
    this.senseT = 0;
    this.exposure = 0;
    this.modeT = 0;
    this.passive = false;
    this.hasToken = false;
    this.es = "move";
    this.esT = 0;
    this.cool = 1;
    this.shots = 0;
    this.bursts = 0;
    this.lungeCd = 0;
    this.path = null;
    this.wp = 0;
    this.planT = 0;
    this.hasGoal = false;
    this.waitT = 0;
    this.moveT = 0;
    this.stuckT = 0;
    this.sw = -1;
    this.swT = 0;
    this.swDur = 0.2;
    this.lastPair = 1;
    this.idleT = 0;
    this.lift = 0.08;
    this.sY = { x: 0, v: 0 };
    this.sP = { x: 0, v: 0 };
    this.sR = { x: 0, v: 0 };
    this.sL = { x: 0, v: 0 };
    this.sA = { x: 0, v: 0 };
    this.sA2 = { x: 0, v: 0 };
    this.crouch = 0;
    this.tyaw = 0;
    this.tpitch = 0;
    this.hyaw = 0;
    this.hpitch = 0;
    this.flare = 0;
    this.lensC = [CALM_LENS_COLOR[0], CALM_LENS_COLOR[1], CALM_LENS_COLOR[2]];
    this.smokeT = 0;
    this.phase = 0;
    this.scan = 0;
    this.dieT = 0;
    this.vy = 0;
    this.dieRoll = 0;
    this.diePitch = 0;
    this.wreck = false;
    this.sink = 0;
    this.loop = null;
    this.prevSpeed = 0;
    this.maxSpeed = HOUND_TUNING.patrolSpeed;
  }

  damage(amount, point, impulse, part) {
    if (!this.alive) return false;
    this.hp -= amount;
    this.ctx.events.emit("enemy:hit", {
      enemy: this,
      point,
      part: part || "body",
    });
    if (impulse) {
      const cosYaw = Math.cos(this.yaw);
      const sinYaw = Math.sin(this.yaw);
      const reaction = Math.min(1.6, amount / 28);
      const localSide = impulse.x * sinYaw + impulse.z * cosYaw;
      const localForward = impulse.x * cosYaw - impulse.z * sinYaw;
      this.sL.v += localForward * 1.4 * reaction;
      this.sR.v += -localForward * 3.2 * reaction;
      this.sP.v += localSide * 2.4 * reaction * (part === "weak" ? 1.6 : 1);
      this.sY.v -= 0.5 * reaction;
    }
    this.director.provoke(this);
    if (this.hp <= 0) {
      this.destroy(impulse);
      return true;
    }
    return false;
  }

  _activate(position, options = {}) {
    this.active = true;
    this.alive = true;
    this.wreck = false;
    this.hp = HOUND_TUNING.hp;
    this.passive = !!options.passive;
    this.sink = 0;
    this.pos.copy(position);
    this.pos.y = this.ctx.physics.groundHeight(position.x, position.z, position.y + 1);
    this.home.copy(this.pos);
    this.yaw = options.yaw ?? this.rng() * 6.283;
    this.speed = 0;
    this.yawRate = 0;
    this.push.set(0, 0, 0);
    this.mode = options.state === "alert" ? "investigate" : "patrol";
    this.modeT = 10;
    this.modeSeen = this.mode;
    this.lastKnown.copy(
      options.target || (this.ctx.player ? this.ctx.player.pos : position),
    );
    this.los = false;
    this.seeT = this.noSeeT = 0;
    this.exposure = 0;
    this.senseT = this.rng() * 0.2;
    this.hasToken = false;
    this.patrolR = options.patrolRadius ?? 7;
    this.patrolLine = options.patrolLine || null;
    this.patrolI = 0;
    this.es = "move";
    this.cool = 0.6 + this.rng();
    this.lungeCd = 0.3;
    this.path = null;
    this.hasGoal = false;
    this.waitT = this.rng() * 1.5;
    this.planT = 0;
    this.sw = -1;
    this.idleT = 0;
    this.crouch = 0;
    this.feelT = 0;
    this.blocked = false;
    this.flare = 0;
    this.phase = this.rng() * 6.283;
    this.dieT = 0;
    this.tyaw = this.hyaw = 0;
    this.tpitch = this.hpitch = 0;

    for (const spring of [this.sY, this.sP, this.sR, this.sL, this.sA, this.sA2]) {
      spring.x = 0;
      spring.v = 0;
    }
    for (let legIndex = 0; legIndex < 4; legIndex++) {
      this.computeFootTarget(
        this.feet[legIndex].p,
        legIndex,
        this.pos.x,
        this.pos.z,
        this.yaw,
      );
    }

    this.rig.bones.neck.rotation.set(0, 0, 0);
    this.rig.bones.gun.rotation.set(0, 0, 0);
    this.rig.group.visible = true;
    this.poseSkeleton(0.016);

    if (this.ctx.audio && this.ctx.audio.loop && !this.loop) {
      try {
        this.loop = this.ctx.audio.loop("hound_servo", {
          pos: this.pos,
          gain: 0,
        });
      } catch {
        this.loop = null;
      }
    }
  }

  _deactivate() {
    this.active = false;
    this.alive = false;
    this.wreck = false;
    this.rig.group.visible = false;
    this.director.releaseToken(this);
    if (this.loop) {
      try {
        this.loop.stop();
      } catch {}
      this.loop = null;
    }
  }

  _raycast(origin, direction, maxDistance, hit) {
    let hitAny = false;

    if (
      raySphere(origin, direction, this.headPos, 0.155, maxDistance, hit)
    ) {
      hit.part = "weak";
      hit.enemy = this;
      hitAny = true;
    }

    const cosYaw = Math.cos(this.yaw);
    const sinYaw = Math.sin(this.yaw);
    const capsuleCenterY =
      this.pos.y + HOUND_RIG.standHeight + this.sY.x - this.crouch;

    houndFootPoint.set(
      this.pos.x - sinYaw * 0.45,
      capsuleCenterY + 0.03,
      this.pos.z - cosYaw * 0.45,
    );
    houndCapsuleEnd.set(
      this.pos.x + sinYaw * 0.47,
      capsuleCenterY + 0.03,
      this.pos.z + cosYaw * 0.47,
    );
    if (
      rayCapsule(
        origin,
        direction,
        houndFootPoint,
        houndCapsuleEnd,
        0.27,
        maxDistance,
        hit,
      )
    ) {
      hit.part = "body";
      hit.enemy = this;
      hitAny = true;
    }

    houndFootPoint.y = houndCapsuleEnd.y =
      this.pos.y + (capsuleCenterY - this.pos.y) * 0.45;
    if (
      rayCapsule(
        origin,
        direction,
        houndFootPoint,
        houndCapsuleEnd,
        0.25,
        maxDistance,
        hit,
      )
    ) {
      hit.part = "body";
      hit.enemy = this;
      hitAny = true;
    }

    return hitAny;
  }

  _update(dt) {
    if (this.alive) this.updateAlive(dt);
    else this.updateWreck(dt);
  }

  computeFootTarget(out, legIndex, baseX, baseZ, yaw) {
    const sideOffset = HOUND_RIG.sideSign[legIndex] * HOUND_RIG.footOffsetX;
    const foreOffset = HOUND_RIG.footOffsetZ[legIndex];
    const cosYaw = Math.cos(yaw);
    const sinYaw = Math.sin(yaw);
    out.set(
      baseX + sideOffset * cosYaw + foreOffset * sinYaw,
      0,
      baseZ - sideOffset * sinYaw + foreOffset * cosYaw,
    );
    return out;
  }

  setGoal(position, force) {
    if (!force && this.hasGoal && this.goal.distanceToSquared(position) < 0.25) return;
    this.goal.copy(position);
    this.hasGoal = true;
    this.planT = 0;
    this.stuckT = 0;
  }

  replanPath() {
    this.planT = HOUND_TUNING.replan + this.rng() * 0.15;
    let path = null;
    try {
      path = this.ctx.physics.nav.findPath(this.pos, this.goal);
    } catch {
      path = null;
    }
    this.path = path && path.length ? path : null;
    this.wp = 0;
    if (
      this.path &&
      this.path.length > 1 &&
      this.path[0].distanceToSquared(this.pos) < 0.36
    ) {
      this.wp = 1;
    }
  }

  steerTowardGoal(dt, speedLimit) {
    if (!this.hasGoal) {
      this.maxSpeed = 0;
      return true;
    }

    this.planT -= dt;
    if (this.planT <= 0) this.replanPath();

    let waypoint = this.goal;
    if (this.path) {
      while (
        this.wp < this.path.length - 1 &&
        Math.hypot(
          this.path[this.wp].x - this.pos.x,
          this.path[this.wp].z - this.pos.z,
        ) < 0.55
      ) {
        this.wp++;
      }
      waypoint = this.path[Math.min(this.wp, this.path.length - 1)];
    }

    const goalDx = this.goal.x - this.pos.x;
    const goalDz = this.goal.z - this.pos.z;
    const goalDistance = Math.hypot(goalDx, goalDz);
    if (goalDistance < 0.45) {
      this.hasGoal = false;
      this.maxSpeed = 0;
      return true;
    }

    const waypointDx = waypoint.x - this.pos.x;
    const waypointDz = waypoint.z - this.pos.z;
    this.wantYaw = Math.atan2(waypointDx, waypointDz);
    const yawError = Math.abs(normalizeAngleDelta(this.wantYaw, this.yaw));
    this.maxSpeed =
      yawError > 1.1
        ? 0
        : Math.min(speedLimit * (1 - yawError * 0.5), 0.4 + goalDistance * 2.6);
    return false;
  }

  chooseFirePosition() {
    const player = this.ctx.player;
    if (!player) return;

    let bestScore = Infinity;
    const playerEye = player.eye || player.pos;

    const considerCandidate = (candidate, bias) => {
      const playerDistance = Math.hypot(
        candidate.x - player.pos.x,
        candidate.z - player.pos.z,
      );
      if (
        playerDistance < HOUND_TUNING.rangeMin ||
        playerDistance > HOUND_TUNING.rangeMax ||
        (this.ctx.physics.nav.isWalkable &&
          !this.ctx.physics.nav.isWalkable(candidate.x, candidate.z))
      ) {
        return;
      }

      let score =
        Math.hypot(candidate.x - this.pos.x, candidate.z - this.pos.z) * 0.9 +
        bias +
        this.rng() * 3;

      const toPlayerX = candidate.x - player.pos.x;
      const toPlayerZ = candidate.z - player.pos.z;
      for (const other of this.director.list) {
        if (
          other === this ||
          !other.alive ||
          other.type !== "hound" ||
          other.mode !== "engage"
        ) {
          continue;
        }
        const otherPos = other.es === "move" ? other.firePos : other.pos;
        const otherToPlayerX = otherPos.x - player.pos.x;
        const otherToPlayerZ = otherPos.z - player.pos.z;
        const alignment =
          (toPlayerX * otherToPlayerX + toPlayerZ * otherToPlayerZ) /
          (Math.hypot(toPlayerX, toPlayerZ) *
            Math.hypot(otherToPlayerX, otherToPlayerZ) +
            1e-4);
        if (alignment > 0.86) score += (14 * (alignment - 0.86)) / 0.14;
        if (Math.hypot(candidate.x - otherPos.x, candidate.z - otherPos.z) < 3) {
          score += 16;
        }
      }

      if (score >= bestScore) return;
      houndAimPoint.set(candidate.x, candidate.y + 0.95, candidate.z);
      if (!this.ctx.physics.lineOfSight(houndAimPoint, playerEye)) score += 22;
      if (score < bestScore) {
        bestScore = score;
        this.firePos.set(candidate.x, candidate.y, candidate.z);
      }
    };

    const coverPoints = this.ctx.level && this.ctx.level.coverPoints;
    if (coverPoints) {
      for (let pointIndex = 0; pointIndex < coverPoints.length; pointIndex++) {
        considerCandidate(coverPoints[pointIndex], -2);
      }
    }
    for (let sampleIndex = 0; sampleIndex < 7; sampleIndex++) {
      const point = this.ctx.physics.nav.randomPoint(
        player.pos,
        HOUND_TUNING.rangeMax,
      );
      if (point) considerCandidate(point, 0);
    }

    const playerAngle = Math.atan2(
      this.pos.z - player.pos.z,
      this.pos.x - player.pos.x,
    );
    for (let sampleIndex = 0; sampleIndex < 5; sampleIndex++) {
      const angle = playerAngle + (this.rng() - 0.5) * 2.6;
      const distance =
        HOUND_TUNING.rangeMin +
        1 +
        this.rng() * (HOUND_TUNING.rangeMax - HOUND_TUNING.rangeMin - 2);
      houndMuzzlePoint.set(
        player.pos.x + Math.cos(angle) * distance,
        player.pos.y,
        player.pos.z + Math.sin(angle) * distance,
      );
      houndMuzzlePoint.y = this.ctx.physics.groundHeight(
        houndMuzzlePoint.x,
        houndMuzzlePoint.z,
        player.pos.y + 1,
      );
      considerCandidate(houndMuzzlePoint, 1);
    }

    if (bestScore === Infinity) this.firePos.copy(this.pos);
    this.firePlayer.copy(player.pos);
    this.setGoal(this.firePos, true);
    this.es = "move";
    this.esT = 0;
    this.moveT = 0;
    this.bursts = 0;
  }

  updateAlive(dt) {
    const player = this.ctx.player;
    const time = this.director.t;

    this.fwd.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    this.sensor.copy(this.headPos);
    this.director.think(this, dt, 0.55);

    if (this.mode !== this.modeSeen) {
      this.modeSeen = this.mode;
      this.hasGoal = false;
      this.path = null;
      this.waitT = 0;
      if (this.mode === "engage") {
        this.chooseFirePosition();
      } else if (this.es === "tele" || this.es === "burst") {
        this.director.releaseToken(this);
        this.es = "move";
      }
    }

    this.wantYaw = this.yaw;
    this.maxSpeed = 0;
    this.cool -= dt;
    this.lungeCd -= dt;

    let faceTarget = null;
    let headTarget = null;
    let crouchTarget = 0;
    let lunging = false;
    const playerDistance = player
      ? Math.hypot(player.pos.x - this.pos.x, player.pos.z - this.pos.z)
      : 1e9;

    if (this.mode === "patrol") {
      if (this.hasGoal) {
        if (this.steerTowardGoal(dt, HOUND_TUNING.patrolSpeed)) {
          this.waitT = 1.5 + this.rng() * 3;
        }
      } else {
        this.waitT -= dt;
        if (this.waitT <= 0) {
          if (this.patrolLine) {
            this.patrolI = (this.patrolI + 1) % this.patrolLine.length;
            this.setGoal(this.patrolLine[this.patrolI], true);
          } else {
            const point = this.ctx.physics.nav.randomPoint(
              this.home,
              this.patrolR,
            );
            if (point) this.setGoal(point, true);
            else this.waitT = 1;
          }
        }
      }
    } else if (this.mode === "investigate" || this.mode === "search") {
      headTarget = this.lastKnown;
      const distance = Math.hypot(
        this.lastKnown.x - this.pos.x,
        this.lastKnown.z - this.pos.z,
      );
      if (distance > 2.2) {
        this.setGoal(this.lastKnown);
        this.steerTowardGoal(
          dt,
          distance < 8 ? HOUND_TUNING.stalkSpeed : HOUND_TUNING.runSpeed,
        );
      } else {
        this.hasGoal = false;
        this.scan += dt;
        this.wantYaw = this.yaw + Math.sin(this.scan * 0.8) * 0.9;
        headTarget = null;
      }
    } else if (player) {
      faceTarget = player.pos;
      headTarget = player.pos;
      const targetYaw = Math.atan2(
        player.pos.x - this.pos.x,
        player.pos.z - this.pos.z,
      );

      if (
        (this.es === "move" || this.es === "aim" || this.es === "cool") &&
        playerDistance < HOUND_TUNING.lungeRange &&
        this.lungeCd <= 0 &&
        player.alive
      ) {
        this.es = "wind";
        this.esT = 0.28;
        this.director.releaseToken(this);
        this.ctx.events.emit("enemy:telegraph", {
          enemy: this,
          type: "hound",
          time: 0.28,
          pos: this.pos,
          melee: true,
        });
      }

      switch (this.es) {
        case "move": {
          this.moveT += dt;
          const arrived = this.steerTowardGoal(dt, HOUND_TUNING.runSpeed);
          const inFireRange =
            playerDistance > HOUND_TUNING.rangeMin - 1 &&
            playerDistance < HOUND_TUNING.rangeMax + 2;
          if (
            arrived ||
            (this.moveT > 1.4 &&
              this.los &&
              inFireRange &&
              this.rng() < dt * 0.7) ||
            this.moveT > 7
          ) {
            this.es = "aim";
            this.esT = 0;
            this.hasGoal = false;
          } else if (player.pos.distanceToSquared(this.firePlayer) > 49) {
            this.chooseFirePosition();
          }
          break;
        }
        case "aim":
        case "cool": {
          this.wantYaw = targetYaw;
          this.esT += dt;
          if (this.los) {
            if (
              playerDistance < HOUND_TUNING.rangeMin - 3 &&
              this.esT > 0.8
            ) {
              this.chooseFirePosition();
            } else if (
              this.cool <= 0 &&
              player.alive &&
              Math.abs(
                normalizeAngleDelta(targetYaw - this.yaw, this.tyaw),
              ) < 0.14 &&
              this.director.requestToken(this)
            ) {
              this.es = "tele";
              this.esT = HOUND_TUNING.telegraph;
              this.ctx.events.emit("enemy:telegraph", {
                enemy: this,
                type: "hound",
                time: HOUND_TUNING.telegraph,
                pos: this.pos,
              });
            }
          } else if (this.noSeeT > 1.1 || this.esT > 3) {
            this.chooseFirePosition();
          }
          break;
        }
        case "tele": {
          this.wantYaw = targetYaw;
          this.esT -= dt;
          this.flare = Math.min(1, this.flare + dt * 5);
          crouchTarget = 0.05;
          if (this.esT <= 0) {
            this.es = "burst";
            this.shots = HOUND_TUNING.burst;
            this.esT = 0;
          }
          break;
        }
        case "burst": {
          this.wantYaw = targetYaw;
          this.esT -= dt;
          this.flare = 1;
          crouchTarget = 0.05;
          if (this.esT <= 0) {
            this.esT = HOUND_TUNING.burstGap;
            this.shots--;
            this.fireAt(player);
          }
          if (this.shots <= 0) {
            this.director.releaseToken(this);
            this.cool =
              HOUND_TUNING.cooldown[0] +
              this.rng() * (HOUND_TUNING.cooldown[1] - HOUND_TUNING.cooldown[0]);
            this.bursts++;
            if (this.bursts >= 1 + (this.rng() < 0.4 ? 1 : 0)) {
              this.chooseFirePosition();
            } else {
              this.es = "cool";
              this.esT = 0;
            }
          }
          break;
        }
        case "wind": {
          this.wantYaw = targetYaw;
          this.esT -= dt;
          crouchTarget = 0.16;
          this.sP.v += 3 * dt;
          if (this.esT <= 0) {
            this.es = "lunge";
            this.esT = 0.36;
            this.speed = HOUND_TUNING.lungeSpeed;
            this.yaw = targetYaw;
          }
          break;
        }
        case "lunge": {
          lunging = true;
          this.esT -= dt;
          this.wantYaw = targetYaw;
          this.maxSpeed = HOUND_TUNING.lungeSpeed;
          this.speed = HOUND_TUNING.lungeSpeed;
          if (playerDistance < 1.35 && player.alive) {
            player.damage(HOUND_TUNING.lungeDamage, this.pos);
            this.ctx.events.emit("enemy:melee", {
              enemy: this,
              pos: this.pos,
            });
            this.esT = 0;
            this.sP.v -= 4;
          }
          if (this.esT <= 0) {
            this.es = "recover";
            this.esT = 0.55;
            this.lungeCd = HOUND_TUNING.lungeCooldown;
            this.speed *= 0.3;
          }
          break;
        }
        case "recover": {
          this.esT -= dt;
          this.wantYaw = targetYaw;
          if (this.esT <= 0) this.chooseFirePosition();
          break;
        }
      }
    }

    const yawError = normalizeAngleDelta(this.wantYaw, this.yaw);
    const desiredYawRate =
      clampValue(yawError * 6, -HOUND_TUNING.turnRate, HOUND_TUNING.turnRate) *
      (lunging ? 2 : 1);
    this.yawRate += (desiredYawRate - this.yawRate) * (1 - Math.exp(-10 * dt));
    this.yaw += this.yawRate * dt;

    const accel = this.maxSpeed > this.speed ? HOUND_TUNING.accel : -HOUND_TUNING.accel * 1.4;
    this.prevSpeed = this.speed;
    this.speed = lunging
      ? this.speed
      : clampValue(this.speed + accel * dt, 0, Math.max(this.maxSpeed, 0));
    if (!lunging && accel < 0 && this.speed < this.maxSpeed) {
      this.speed = this.maxSpeed;
    }

    const forwardX = Math.sin(this.yaw);
    const forwardZ = Math.cos(this.yaw);

    for (const other of this.director.list) {
      if (other === this || other.type !== "hound" || !other.active) continue;
      const offsetX = this.pos.x - other.pos.x;
      const offsetZ = this.pos.z - other.pos.z;
      const distance = Math.hypot(offsetX, offsetZ);
      if (distance < 1.7 && distance > 0.001) {
        const pushStrength = ((1.7 - distance) * 2.2) / distance;
        this.push.x += offsetX * pushStrength * dt * 6;
        this.push.z += offsetZ * pushStrength * dt * 6;
      }
    }

    if (player && !lunging && playerDistance < 1.25 && playerDistance > 0.001) {
      const pushStrength = ((1.25 - playerDistance) * 3) / playerDistance;
      this.push.x += (this.pos.x - player.pos.x) * pushStrength * dt * 6;
      this.push.z += (this.pos.z - player.pos.z) * pushStrength * dt * 6;
    }
    this.push.multiplyScalar(Math.exp(-5 * dt));

    let nextX = this.pos.x + (forwardX * this.speed + this.push.x) * dt;
    let nextZ = this.pos.z + (forwardZ * this.speed + this.push.z) * dt;
    const nav = this.ctx.physics.nav;

    this.feelT -= dt;
    if (this.feelT <= 0 && this.speed > 0.3) {
      this.feelT = 0.12;
      houndMuzzlePoint.set(this.pos.x, this.pos.y + 0.55, this.pos.z);
      houndAimDirection.set(forwardX, 0, forwardZ);
      const obstacle = this.ctx.physics.raycast(
        houndMuzzlePoint,
        houndAimDirection,
        0.75 + this.speed * 0.12,
      );
      this.blocked = !!obstacle;
    } else if (this.speed <= 0.3) {
      this.blocked = false;
    }

    if (
      (nav.isWalkable && !nav.isWalkable(nextX, nextZ)) ||
      (this.blocked && !lunging) ||
      (this.blocked && lunging && this.esT < 0.3)
    ) {
      if (this.blocked) {
        nextX = this.pos.x + this.push.x * dt;
        nextZ = this.pos.z + this.push.z * dt;
        this.yawRate += (this.phase > 3.14 ? 1 : -1) * 4 * dt;
      } else if (nav.isWalkable(nextX, this.pos.z)) {
        nextZ = this.pos.z;
      } else if (nav.isWalkable(this.pos.x, nextZ)) {
        nextX = this.pos.x;
      } else {
        nextX = this.pos.x;
        nextZ = this.pos.z;
      }
      this.speed *= 0.6;
      this.stuckT += dt;
      if (this.stuckT > 0.5) {
        this.stuckT = 0;
        this.planT = 0;
        if (this.mode === "engage" && this.es === "move") {
          this.chooseFirePosition();
        } else if (this.mode === "patrol") {
          this.hasGoal = false;
        }
      }
      this.pos.x = nextX;
      this.pos.z = nextZ;
      this.pos.y +=
        (this.ctx.physics.groundHeight(nextX, nextZ, this.pos.y + 0.6) -
          this.pos.y) *
        (1 - Math.exp(-12 * dt));
      this.updateLegs(dt);
      this.crouch += (crouchTarget - this.crouch) * (1 - Math.exp(-12 * dt));
    }

    const cosYaw = Math.cos(this.yaw);
    const sinYaw = Math.sin(this.yaw);
    let aimYawTarget = 0;
    let aimPitchTarget = 0;
    let lookYawTarget = 0;
    let lookPitchTarget = 0.05;
    const chestY =
      this.pos.y + HOUND_RIG.standHeight + this.sY.x - this.crouch;

    if (faceTarget) {
      const dx = faceTarget.x - this.pos.x;
      const dz = faceTarget.z - this.pos.z;
      const dy = faceTarget.y + 1 - (chestY + 0.25);
      aimYawTarget = Math.atan2(
        dx * cosYaw - dz * sinYaw,
        dx * sinYaw + dz * cosYaw,
      );
      aimPitchTarget = clampValue(
        Math.atan2(-dy, Math.hypot(dx, dz)),
        -0.9,
        0.35,
      );
    } else {
      this.scan += dt * 0.5;
      aimYawTarget = Math.sin(this.scan * 0.9 + this.phase) * 1.1;
    }

    if (headTarget) {
      const dx = headTarget.x - this.pos.x;
      const dz = headTarget.z - this.pos.z;
      const dy = headTarget.y + 1.2 - (chestY + 0.2);
      lookYawTarget = clampValue(
        Math.atan2(dx * cosYaw - dz * sinYaw, dx * sinYaw + dz * cosYaw),
        -1.2,
        1.2,
      );
      lookPitchTarget = clampValue(
        Math.atan2(-dy, Math.hypot(dx, dz)),
        -0.6,
        0.5,
      );
    } else {
      lookYawTarget =
        Math.sin(this.director.t * 0.7 + this.phase) * 0.5 +
        clampValue(this.yawRate * 0.25, -0.6, 0.6);
    }

    const maxTurnStep = clampValue(4.5 * dt, 0, 1);
    this.tyaw += clampValue(
      normalizeAngleDelta(aimYawTarget, this.tyaw),
      -maxTurnStep,
      maxTurnStep,
    );
    this.tpitch += (aimPitchTarget - this.tpitch) * (1 - Math.exp(-10 * dt));

    const headSmoothing = 1 - Math.exp(-7 * dt);
    this.hyaw += (lookYawTarget - this.hyaw) * headSmoothing;
    this.hpitch += (lookPitchTarget - this.hpitch) * headSmoothing;
    this.poseSkeleton(dt);

    const beaconPhase =
      (time * (this.mode === "patrol" ? 0.8 : 2.2) + this.phase) % 1;
    this.rig.bones.beacon.scale.setScalar(
      beaconPhase < 0.12 || (beaconPhase > 0.22 && beaconPhase < 0.3) ? 1 : 1e-4,
    );

    const lensTarget =
      this.mode === "engage" ? COMBAT_LENS_COLOR : CALM_LENS_COLOR;
    const lensBoost = 1 + this.flare * 3.5;
    for (let channel = 0; channel < 3; channel++) {
      this.lensC[channel] +=
        (lensTarget[channel] - this.lensC[channel]) * (1 - Math.exp(-8 * dt));
    }
    this.lens.color.setRGB(
      this.lensC[0] * lensBoost,
      this.lensC[1] * lensBoost,
      this.lensC[2] * lensBoost,
    );
    this.flare = Math.max(0, this.flare - dt * 2);

    if (this.hp < HOUND_TUNING.hp * HOUND_TUNING.smokeBelow) {
      this.smokeT -= dt;
      if (this.smokeT <= 0) {
        this.smokeT = 0.2;
        houndFootPoint.set(
          this.pos.x - forwardX * 0.3,
          chestY + 0.2,
          this.pos.z - forwardZ * 0.3,
        );
        this.ctx.fx.smoke(houndFootPoint, {
          size: 0.35,
          life: 1.3,
          color: 2303272,
          rise: 0.9,
        });
        if (this.rng() < 0.2) this.ctx.fx.sparks(houndFootPoint, UP, 3);
      }
    }

    if (this.loop) {
      this.loop.setPos(this.pos);
      this.loop.setGain(
        clampValue(
          0.12 + this.speed * 0.12 + Math.abs(this.yawRate) * 0.1,
          0,
          0.8,
        ),
      );
      this.loop.setPitch(0.8 + this.speed * 0.08);
    }
  }

  fireAt(player) {
    houndMuzzlePoint.setFromMatrixPosition(this.rig.bones.gun.matrixWorld);
    if (
      houndMuzzlePoint.lengthSq() < 1e-6 ||
      Math.abs(houndMuzzlePoint.x - this.pos.x) > 2
    ) {
      houndMuzzlePoint.set(
        this.pos.x,
        this.pos.y + HOUND_RIG.standHeight + 0.25,
        this.pos.z,
      );
    }
    houndAimPoint.set(player.pos.x, player.pos.y + 1, player.pos.z);
    houndAimDirection.copy(houndAimPoint).sub(houndMuzzlePoint).normalize();
    this.muzzle.copy(houndMuzzlePoint).addScaledVector(houndAimDirection, 0.43);

    const spread =
      (HOUND_TUNING.spreadFar +
        (HOUND_TUNING.spreadNear - HOUND_TUNING.spreadFar) * this.exposure) *
      (1 + this.director.playerSpeed * 0.3);
    houndAimDirection.x += (this.rng() - 0.5) * 2 * spread;
    houndAimDirection.y += (this.rng() - 0.5) * 2 * spread;
    houndAimDirection.z += (this.rng() - 0.5) * 2 * spread;
    houndAimDirection.normalize();

    const physicsHit = this.ctx.physics.raycast(
      this.muzzle,
      houndAimDirection,
      200,
    );
    const distance = this.ctx.combat.enemyShot(this.muzzle, houndAimDirection, {
      damage: HOUND_TUNING.shotDamage,
      range: 200,
    })
      ? this.muzzle.distanceTo(houndAimPoint)
      : physicsHit
        ? physicsHit.dist
        : 90;

    houndTracerEnd.copy(this.muzzle).addScaledVector(houndAimDirection, distance);
    this.ctx.fx.tracer(this.muzzle, houndTracerEnd, {
      color: 16760944,
      speed: 260,
      width: 0.035,
    });
    this.ctx.fx.muzzleFlash(this.muzzle, houndAimDirection, {
      scale: 0.9,
    });
    if (
      this.ctx.render &&
      this.ctx.render.lightPool &&
      this.ctx.render.lightPool.flash
    ) {
      this.ctx.render.lightPool.flash(this.muzzle, 16756832, 22, 7, 0.05);
    }
    this.ctx.events.emit("enemy:fire", {
      enemy: this,
      pos: this.muzzle,
      dir: houndAimDirection,
      type: "hound",
    });
    this.sP.v += 1.1;
    this.sY.v -= 0.25;
  }

  updateLegs(dt) {
    const moveX = Math.sin(this.yaw) * this.speed + this.push.x;
    const moveZ = Math.cos(this.yaw) * this.speed + this.push.z;
    const moving = this.speed > 0.15 || Math.abs(this.yawRate) > 0.25;

    if (this.sw < 0) {
      this.idleT = moving ? 0 : this.idleT + dt;
      const strideSpeed = this.speed + Math.abs(this.yawRate) * 0.5;
      const stepTime = clampValue(0.27 - strideSpeed * 0.026, 0.14, 0.27);
      let bestPair = -1;
      let bestReach = 0;

      for (let pairIndex = 0; pairIndex < 2; pairIndex++) {
        let pairReach = 0;
        for (const legIndex of LEG_PAIRS[pairIndex]) {
          this.computeFootTarget(
            houndFootPoint,
            legIndex,
            this.pos.x + moveX * stepTime,
            this.pos.z + moveZ * stepTime,
            this.yaw + this.yawRate * stepTime,
          );
          const reach = Math.hypot(
            houndFootPoint.x - this.feet[legIndex].p.x,
            houndFootPoint.z - this.feet[legIndex].p.z,
          );
          if (reach > pairReach) pairReach = reach;
        }
        if (pairIndex !== this.lastPair) pairReach *= 1.25;
        if (pairReach > bestReach) {
          bestReach = pairReach;
          bestPair = pairIndex;
        }
      }

      const stepThreshold = moving
        ? 0.09
        : this.idleT > 0.25
          ? 0.035
          : 1e9;
      if (bestPair >= 0 && bestReach > stepThreshold) {
        this.sw = bestPair;
        this.swT = 0;
        this.swDur = stepTime;
        this.lift = 0.065 + Math.min(0.09, strideSpeed * 0.02);
        for (const legIndex of LEG_PAIRS[bestPair]) {
          const foot = this.feet[legIndex];
          foot.from.copy(foot.p);
          this.computeFootTarget(
            foot.to,
            legIndex,
            this.pos.x + moveX * stepTime * 1.5,
            this.pos.z + moveZ * stepTime * 1.5,
            this.yaw + this.yawRate * stepTime * 1.5,
          );
          foot.to.y = this.ctx.physics.groundHeight(
            foot.to.x,
            foot.to.z,
            this.pos.y + 0.6,
          );
        }
      }
    } else {
      this.swT += dt / this.swDur;
      const progress = this.swT >= 1 ? 1 : this.swT;
      const eased = progress * progress * (3 - 2 * progress);
      for (const legIndex of LEG_PAIRS[this.sw]) {
        const foot = this.feet[legIndex];
        foot.p.lerpVectors(foot.from, foot.to, eased);
        foot.p.y += Math.sin(Math.PI * progress) * this.lift;
      }
      if (this.swT >= 1) {
        const firstFoot = this.feet[LEG_PAIRS[this.sw][0]];
        this.ctx.events.emit("enemy:step", {
          pos: firstFoot.p,
          type: "hound",
          enemy: this,
          speed: this.speed,
        });
        this.sY.v -= 0.12 + this.speed * 0.03;
        this.lastPair = this.sw;
        this.sw = -1;
      }
    }
  }

  poseSkeleton(dt) {
    const cosYaw = Math.cos(this.yaw);
    const sinYaw = Math.sin(this.yaw);
    const frontY = (this.feet[0].p.y + this.feet[1].p.y) * 0.5;
    const rearY = (this.feet[2].p.y + this.feet[3].p.y) * 0.5;
    const leftY = (this.feet[0].p.y + this.feet[2].p.y) * 0.5;
    const rightY = (this.feet[1].p.y + this.feet[3].p.y) * 0.5;
    const bodyHeight = (frontY + rearY) * 0.5 - this.pos.y;
    const acceleration = dt > 0 ? (this.speed - this.prevSpeed) / dt : 0;

    let pitchTarget =
      Math.atan2(rearY - frontY, 0.8) * 0.6 +
      clampValue(acceleration * 0.006, -0.07, 0.07);
    let rollTarget =
      Math.atan2(leftY - rightY, 0.55) * 0.6 +
      clampValue(this.yawRate * this.speed * 0.02, -0.12, 0.12);
    let liftTarget = bodyHeight * 0.45 - Math.min(0.05, this.speed * 0.011);

    if (!this.alive) {
      pitchTarget = this.diePitch;
      rollTarget = this.dieRoll;
      liftTarget = 0;
    }
    if (this.alive) {
      springStep(this.sY, liftTarget, 160, 17, dt);
      springStep(this.sP, pitchTarget, 130, 15, dt);
      springStep(this.sR, rollTarget, 130, 15, dt);
      springStep(this.sL, 0, 110, 13, dt);
    }

    const breathing = this.alive ? Math.sin(this.director.t * 1.7 + this.phase) * 0.004 : 0;
    const bodyLift = this.sL.x;
    const bodyY = HOUND_RIG.standHeight + this.sY.x - this.crouch + breathing;
    const bodyPitch = this.sP.x;
    const bodyRoll = this.sR.x;

    this.rig.group.rotation.y = this.yaw;
    this.rig.bones.body.position.set(bodyLift, bodyY, 0);
    this.rig.bones.body.rotation.set(bodyPitch, 0, bodyRoll);
    this.rig.bones.turret.rotation.y = this.tyaw;
    this.rig.bones.gun.rotation.x = this.tpitch - bodyPitch * 0.5;
    this.rig.bones.head.rotation.set(this.hpitch, this.hyaw, 0);
    springStep(this.sA, clampValue(-acceleration * 0.03 - bodyPitch, -0.6, 0.6), 60, 5, dt);
    springStep(this.sA2, clampValue(this.yawRate * 0.12 - bodyRoll, -0.6, 0.6), 60, 5, dt);
    this.rig.bones.antenna.rotation.set(this.sA.x, 0, this.sA2.x);

    const cosPitch = Math.cos(bodyPitch);
    const sinPitch = Math.sin(bodyPitch);
    const cosRoll = Math.cos(bodyRoll);
    const sinRoll = Math.sin(bodyRoll);

    for (let legIndex = 0; legIndex < 4; legIndex++) {
      const foot = this.feet[legIndex].p;
      const dx = foot.x - this.pos.x;
      const footHeight =
        foot.y + HOUND_RIG.footRadius * 0.6 - this.pos.y;
      const dz = foot.z - this.pos.z;
      const localX = dx * cosYaw - dz * sinYaw - bodyLift;
      const localY = footHeight - bodyY;
      const localZ = dx * sinYaw + dz * cosYaw;
      const pitchedX = localY * cosPitch + localZ * sinPitch;
      const pitchedZ = -localY * sinPitch + localZ * cosPitch;
      const rolledX = localX * cosRoll + pitchedX * sinRoll;
      const rolledZ = -localX * sinRoll + pitchedX * cosRoll;

      solveLegIK(
        legIkResult,
        rolledX - HOUND_RIG.sideSign[legIndex] * HOUND_RIG.hipOffsetX,
        rolledZ - HOUND_RIG.hipOffsetY,
        pitchedZ - HOUND_RIG.foreSign[legIndex] * HOUND_RIG.hipOffsetZ,
        HOUND_RIG.sideSign[legIndex],
        HOUND_RIG.hipOffset,
        HOUND_RIG.thighLength,
        HOUND_RIG.shinLength - HOUND_RIG.footRadius * 0.6,
      );
      this.abdomenBones[legIndex].rotation.z = legIkResult.abd;
      this.thighBones[legIndex].rotation.x = legIkResult.hip;
      this.shinBones[legIndex].rotation.x = legIkResult.knee;
    }

    this.rig.group.updateMatrixWorld(true);
    this.headPos.setFromMatrixPosition(this.rig.bones.head.matrixWorld);
  }

  destroy(impulse) {
    this.alive = false;
    this.director.releaseToken(this);
    this.dieT = 0;
    this.vy = 0;
    this.es = "move";
    this.rig.bones.beacon.scale.setScalar(1e-4);
    this.dieRoll = (this.rng() < 0.5 ? -1 : 1) * (0.25 + this.rng() * 0.3);
    this.diePitch = (this.rng() - 0.5) * 0.25;
    this.sR.v += this.dieRoll * 3;
    this.sP.v += (this.rng() - 0.5) * 2;

    for (let legIndex = 0; legIndex < 4; legIndex++) {
      const foot = this.feet[legIndex];
      if (this.sw >= 0) foot.p.y = this.pos.y;
      const yaw = this.yaw;
      const sideOffset =
        HOUND_RIG.sideSign[legIndex] * (0.16 + this.rng() * 0.2);
      const foreOffset =
        HOUND_RIG.foreSign[legIndex] * (0.05 + this.rng() * 0.22) +
        (this.rng() - 0.5) * 0.1;
      foot.slide.set(
        sideOffset * Math.cos(yaw) + foreOffset * Math.sin(yaw),
        0,
        -sideOffset * Math.sin(yaw) + foreOffset * Math.cos(yaw),
      );
    }

    this.sw = -1;
    this.speed *= 0.3;
    houndFootPoint.copy(this.headPos);
    this.ctx.fx.sparks(houndFootPoint, UP, 16);
    this.ctx.fx.debris(houndFootPoint, {
      count: 4,
    });
    this.ctx.events.emit("enemy:killed", {
      enemy: this,
      pos: this.pos,
      type: "hound",
    });
    this.director.addWreck(this);
  }

  updateWreck(dt) {
    if (this.sink > 0) {
      this.sink += dt;
      this.pos.y -= 0.22 * dt;
      if (this.sink > 3.2) this.director.retire(this);
      return;
    }

    this.dieT += dt;
    const elapsed = this.dieT;

    if (elapsed < 2.2) {
      const crashOffset = 0.215 - HOUND_RIG.standHeight;
      this.vy -= 9.8 * dt * (elapsed < 0.12 ? 0.3 : 1);
      this.sY.x += this.vy * dt;
      if (this.sY.x < crashOffset) {
        this.sY.x = crashOffset;
        if (this.vy < -1.2) {
          this.ctx.events.emit("enemy:step", {
            pos: this.pos,
            type: "hound",
            enemy: this,
            speed: 5,
            crash: true,
          });
          this.ctx.fx.dust(this.pos, UP);
        }
        this.vy = -this.vy * 0.22;
      }
      springStep(this.sP, this.diePitch, 60, 9, dt);
      springStep(this.sR, this.dieRoll, 60, 9, dt);
      springStep(this.sL, 0, 40, 8, dt);

      const slideDamping = Math.exp(-3.2 * dt);
      for (let legIndex = 0; legIndex < 4; legIndex++) {
        const foot = this.feet[legIndex];
        foot.p.x += foot.slide.x * (1 - slideDamping);
        foot.p.z += foot.slide.z * (1 - slideDamping);
        foot.slide.multiplyScalar(slideDamping);
      }

      this.pos.x += Math.sin(this.yaw) * this.speed * dt;
      this.pos.z += Math.cos(this.yaw) * this.speed * dt;
      this.speed *= Math.exp(-5 * dt);
      this.hpitch += (0.55 - this.hpitch) * (1 - Math.exp(-5 * dt));
      this.hyaw += (this.dieRoll - this.hyaw) * (1 - Math.exp(-3 * dt));
      this.tpitch += (0.3 - this.tpitch) * (1 - Math.exp(-4 * dt));

      const flicker =
        elapsed < 1.2
          ? Math.sin(elapsed * 60) > 0.2
            ? 1 - elapsed / 1.2
            : 0.05
          : 0.02;
      this.lens.color.setRGB(
        6 * flicker + 0.05,
        0.6 * flicker + 0.01,
        0.2 * flicker,
      );
      this.poseSkeleton(dt);
    }

    if (elapsed < 6.5) {
      this.smokeT -= dt;
      if (this.smokeT <= 0) {
        this.smokeT = elapsed < 2 ? 0.09 : 0.2;
        houndFootPoint.set(
          this.pos.x + (this.rng() - 0.5) * 0.4,
          this.pos.y + 0.42,
          this.pos.z + (this.rng() - 0.5) * 0.4,
        );
        this.ctx.fx.smoke(houndFootPoint, {
          size: 0.5 + this.rng() * 0.3,
          life: 1.8,
          color: 1513499,
          rise: 1.1,
        });
        if (elapsed < 4 && this.rng() < 0.55) {
          houndCapsuleEnd
            .set(this.rng() - 0.5, 1, this.rng() - 0.5)
            .normalize();
          this.ctx.fx.sparks(houndFootPoint, houndCapsuleEnd, elapsed < 1 ? 8 : 3);
        }
        if (elapsed < 3.5 && this.rng() < 0.4) {
          this.ctx.fx.smoke(houndFootPoint, {
            size: 0.22,
            life: 0.45,
            color: 16742946,
            rise: 1.6,
          });
        }
      }
    } else if (!this.wreck && ((this.wreck = true), this.loop)) {
      try {
        this.loop.stop();
      } catch {}
      this.loop = null;
    }

    if (this.loop) this.loop.setGain(Math.max(0, 0.4 - elapsed * 0.3));
  }
}

/** 全局敌人调校。 */
const ENEMY_TUNING = {
  gull: GULL_TUNING,
  hound: HOUND_TUNING,
  sightRange: 45,
  sightCone: 200,
  loseSight: 4,
  searchTime: 8,
  hearRadius: 45,
  maxTokens: 2,
  maxTokensCrowd: 3,
  tokenGap: 1.25,
  exposureUp: 0.1,
  exposureDown: 0.45,
  poolGulls: 10,
  poolHounds: 8,
  maxWrecks: 5,
  maxBolts: 32,
};

const SIGHT_CONE_COS = Math.cos(
  ((ENEMY_TUNING.sightCone / 2) * Math.PI) / 180,
);

const boltEndPoint = new THREE.Vector3();
const gullLightDirection = new THREE.Vector3();
const boltQuaternion = new THREE.Quaternion();
const boltMatrix = new THREE.Matrix4();
const boltScale = new THREE.Vector3(1, 1, 1);
const boltForwardAxis = new THREE.Vector3(0, 0, 1);
const playerCapsuleBottom = new THREE.Vector3();
const playerCapsuleTop = new THREE.Vector3();

/** 敌人系统总控：生成、调度、瞄准射线、弹道与残骸。 */
export class EnemyDirector {
  static async create(ctx) {
    const director = new EnemyDirector(ctx);
    await director.init();
    return director;
  }

  /** 敌人展示场景：固定镜头下巡逻、追击与射击。 */
  static showcase(ctx) {
    return showcaseEnemies(ctx);
  }

  /** 敌人数值调参表。 */
  static get TUNE() {
    return ENEMY_TUNING;
  }

  constructor(ctx) {
    this.ctx = ctx;
    this.rng = createRng(+((ctx.params && ctx.params.eseed) || 9001));
    this.list = [];
    this.wrecks = [];
    this.TUNE = ENEMY_TUNING;

    this.group = new THREE.Group();
    this.group.name = "enemies";
    ctx.scene.add(this.group);

    const glowSource = ctx.mats.emissive(16777215, 1);
    const glowMaterial =
      glowSource && glowSource.isMeshBasicMaterial
        ? glowSource.clone()
        : new THREE.MeshBasicMaterial();
    glowMaterial.color.setRGB(1, 1, 1);
    glowMaterial.vertexColors = true;
    glowMaterial.needsUpdate = true;

    const lensSource = ctx.mats.emissive(16752704, 6);
    const lensMaterial =
      lensSource && lensSource.isMeshBasicMaterial
        ? lensSource
        : new THREE.MeshBasicMaterial({
            color: 16752704,
          });
    const toneMapped =
      glowSource && glowSource.toneMapped !== undefined
        ? glowSource.toneMapped
        : true;

    this.materials = {
      shell: ctx.mats.get("armor_white", {
        triplanar: true,
        vertexColors: true,
      }),
      metal: ctx.mats.get("gunmetal", {
        triplanar: true,
        vertexColors: true,
      }),
      glow: glowMaterial,
      lensBase: lensMaterial,
      disc: new THREE.MeshBasicMaterial({
        color: 789775,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped,
      }),
      cone: new THREE.ShaderMaterial({
        uniforms: {
          uColor: {
            value: new THREE.Color(1, 0.9, 0.74),
          },
          uGain: {
            value: 0.085,
          },
        },
        vertexShader: `
        #include <common>
        #include <skinning_pars_vertex>
        varying float vT; varying vec3 vN; varying vec3 vV;
        void main() {
          #include <beginnormal_vertex>
          #include <skinbase_vertex>
          #include <skinnormal_vertex>
          #include <begin_vertex>
          #include <skinning_vertex>
          vec4 mv = modelViewMatrix * vec4(transformed, 1.0);
          vN = normalMatrix * objectNormal; vV = -mv.xyz; vT = 1.0 - uv.y;
          gl_Position = projectionMatrix * mv;
        }`,
        fragmentShader: `
        uniform vec3 uColor; uniform float uGain;
        varying float vT; varying vec3 vN; varying vec3 vV;
        void main() {
          float f = abs(dot(normalize(vN), normalize(vV)));
          f = f * f * (3.0 - 2.0 * f);
          float t = clamp(vT, 0.0, 1.0);
          float k = pow(1.0 - t, 1.7) * (0.35 + 0.65 * smoothstep(0.0, 0.06, t));
          gl_FragColor = vec4(uColor * (uGain * f * k), 1.0);
        }`,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      }),
    };

    this.t = 0;
    this.playerSpeed = 0;
    this.tokens = 0;
    this.tokenT = -9;
    this.lastType = "";
    this.wantT = {
      gull: -9,
      hound: -9,
    };

    this.idCounter = 1;
    this.weaponCooldown = 0;
    this.lightAcquired = false;
    this.light = null;
    this.lightTimer = 0;
    this.lightPoint = new THREE.Vector3();
    this.lightStrength = 0;
  }

  async init() {
    const gullRig = buildGullRig();
    const houndRig = buildHoundSkin();

    this.gulls = [];
    this.hounds = [];
    for (let poolIndex = 0; poolIndex < ENEMY_TUNING.poolGulls; poolIndex++) {
      const enemy = new GullEnemy(this, gullRig, this.materials, poolIndex);
      this.gulls.push(enemy);
      this.group.add(enemy.rig.group);
    }
    for (let poolIndex = 0; poolIndex < ENEMY_TUNING.poolHounds; poolIndex++) {
      const enemy = new HoundEnemy(this, houndRig, this.materials, poolIndex);
      this.hounds.push(enemy);
      this.group.add(enemy.rig.group);
    }

    this.bolts = [];
    for (let boltIndex = 0; boltIndex < ENEMY_TUNING.maxBolts; boltIndex++) {
      this.bolts.push({
        on: false,
        life: 0,
        len: 0,
        pos: new THREE.Vector3(),
        dir: new THREE.Vector3(),
        from: new THREE.Vector3(),
      });
    }

    const boltGeometry = new THREE.CylinderGeometry(0.016, 0.03, 1, 6, 1);
    boltGeometry.rotateX(Math.PI / 2);
    boltGeometry.translate(0, 0, -0.5);
    const boltSource = this.ctx.mats.emissive(16738858, 14);
    const boltMaterial =
      boltSource && boltSource.isMeshBasicMaterial
        ? boltSource
        : new THREE.MeshBasicMaterial({
            color: new THREE.Color(16738858).multiplyScalar(14),
          });
    this.boltMesh = new THREE.InstancedMesh(
      boltGeometry,
      boltMaterial,
      ENEMY_TUNING.maxBolts,
    );
    this.boltMesh.frustumCulled = false;
    this.boltMesh.castShadow = false;
    this.boltMesh.receiveShadow = false;
    this.boltMesh.count = 0;
    this.boltMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.boltMesh);

    this.hit = {
      point: new THREE.Vector3(),
      normal: new THREE.Vector3(),
      dist: 0,
      surface: "concrete",
      enemy: null,
      part: null,
      dir: new THREE.Vector3(),
      from: "enemy",
    };

    this.debug = {
      ctx: this,
      gulls: this.gulls,
      hounds: this.hounds,
      wrecks: this.wrecks,
      bolts: this.bolts,
      mats: this.materials,
      tris: {
        gull: gullRig.tris + gullRig.extra.tris,
        hound: houndRig.tris,
      },
    };

    this.ctx.events.on("weapon:fire", (payload) => {
      if (this.weaponCooldown > 0) return;
      this.weaponCooldown = 0.3;
      const origin =
        (payload && (payload.origin || payload.muzzle)) ||
        (this.ctx.player && this.ctx.player.pos);
      if (origin) this.alert(origin, ENEMY_TUNING.hearRadius);
    });
    this.ctx.events.on("explosion", (payload) => {
      if (payload && payload.pos) this.alert(payload.pos, 30);
    });
    this.ctx.events.on("game:state", (payload) => {
      if (payload && payload.state === "title") this.clear();
    });
  }

  mergeSimple(geometries) {
    return mergeGeometries(geometries, false);
  }

  requestToken(enemy) {
    if (enemy.hasToken) return true;
    let aliveEnemies = 0;
    for (const other of this.list) if (other.alive) aliveEnemies++;
    const tokenLimit =
      aliveEnemies > 5 ? ENEMY_TUNING.maxTokensCrowd : ENEMY_TUNING.maxTokens;
    const sinceToken = this.t - this.tokenT;
    const otherType = enemy.type === "gull" ? "hound" : "gull";
    const typeStarved =
      this.lastType === enemy.type &&
      this.t - this.wantT[otherType] < 0.5 &&
      sinceToken < ENEMY_TUNING.tokenGap * 2.2;
    if (
      this.tokens >= tokenLimit ||
      sinceToken < ENEMY_TUNING.tokenGap ||
      typeStarved
    ) {
      this.wantT[enemy.type] = this.t;
      return false;
    }
    this.tokens++;
    this.tokenT = this.t;
    this.lastType = enemy.type;
    enemy.hasToken = true;
    return true;
  }

  releaseToken(enemy) {
    if (!enemy.hasToken) return;
    enemy.hasToken = false;
    this.tokens = Math.max(0, this.tokens - 1);
  }

  think(enemy, dt, sightPersistence) {
    const player = this.ctx.player;
    if (enemy.passive || !player) {
      enemy.los = false;
      return;
    }

    enemy.senseT -= dt;
    if (enemy.senseT <= 0) {
      enemy.senseT = 0.11 + this.rng() * 0.08;
      let visible = false;
      if (player.alive !== false) {
        const target = player.eye || player.pos;
        const offsetX = target.x - enemy.sensor.x;
        const offsetY = target.y - enemy.sensor.y;
        const offsetZ = target.z - enemy.sensor.z;
        const distance = Math.hypot(offsetX, offsetY, offsetZ);
        if (distance < ENEMY_TUNING.sightRange) {
          const horizontalDistance = Math.hypot(offsetX, offsetZ) || 1e-4;
          const facing =
            (offsetX * enemy.fwd.x + offsetZ * enemy.fwd.z) / horizontalDistance;
          if (
            enemy.mode === "engage" ||
            facing > SIGHT_CONE_COS ||
            distance < 3.5
          ) {
            visible = this.ctx.physics.lineOfSight(enemy.sensor, target);
          }
        }
      }
      enemy.los = visible;
    }

    if (enemy.los) {
      enemy.seeT += dt;
      enemy.noSeeT = 0;
      enemy.lastKnown.copy(player.pos);
      enemy.exposure = Math.min(
        1,
        enemy.exposure + dt * ENEMY_TUNING.exposureUp,
      );
    } else {
      enemy.noSeeT += dt;
      enemy.seeT = Math.max(0, enemy.seeT - dt * 0.6);
      enemy.exposure = Math.max(
        0,
        enemy.exposure - dt * ENEMY_TUNING.exposureDown,
      );
    }

    if (enemy.mode === "engage") {
      if (enemy.noSeeT > ENEMY_TUNING.loseSight || player.alive === false) {
        enemy.mode = "search";
        enemy.modeT = ENEMY_TUNING.searchTime + this.rng() * 3;
        this.releaseToken(enemy);
      }
    } else if (enemy.los && enemy.seeT > (enemy.mode === "patrol" ? sightPersistence : sightPersistence * 0.45)) {
      enemy.mode = "engage";
      enemy.noSeeT = 0;
      this.ctx.events.emit("enemy:alert", {
        enemy,
      });
      this.rally(enemy.pos, 18, player.pos, enemy);
    } else if (enemy.mode !== "patrol") {
      enemy.modeT -= dt;
      if (enemy.modeT <= 0) {
        enemy.mode = "patrol";
        enemy.home.x = enemy.pos.x;
        enemy.home.z = enemy.pos.z;
      }
    }
  }

  rally(center, radius, targetPosition, source) {
    for (const other of this.list) {
      if (
        other === source ||
        !other.alive ||
        other.passive ||
        other.mode === "engage" ||
        other.pos.distanceToSquared(center) > radius * radius
      ) {
        continue;
      }
      other.lastKnown.copy(targetPosition);
      other.mode = "investigate";
      other.modeT = 9 + this.rng() * 4;
    }
  }

  provoke(enemy) {
    const player = this.ctx.player;
    if (!player || enemy.passive || !enemy.alive) return;
    if (enemy.mode !== "engage") {
      enemy.lastKnown.copy(player.pos);
      enemy.mode = "investigate";
      enemy.modeT = 10;
      enemy.seeT = 1;
      enemy.senseT = 0;
    }
    this.rally(enemy.pos, 20, player.pos, enemy);
  }

  fireBolt(position, direction) {
    let bolt = null;
    for (let boltIndex = 0; boltIndex < this.bolts.length; boltIndex++) {
      if (!this.bolts[boltIndex].on) {
        bolt = this.bolts[boltIndex];
        break;
      }
    }
    if (!bolt) return;
    bolt.on = true;
    bolt.life = 1.3;
    bolt.pos.copy(position);
    bolt.dir.copy(direction);
    bolt.from.copy(position);
    bolt.len = 0;
  }

  addWreck(enemy) {
    this.wrecks.push(enemy);
    while (this.wrecks.length > ENEMY_TUNING.maxWrecks) {
      const evicted = this.wrecks.shift();
      if (evicted.active) evicted.sink = 0.001;
    }
  }

  retire(enemy) {
    enemy._deactivate();
    let index = this.list.indexOf(enemy);
    if (index >= 0) this.list.splice(index, 1);
    index = this.wrecks.indexOf(enemy);
    if (index >= 0) this.wrecks.splice(index, 1);
  }

  spawn(type, position, options = {}) {
    const pool =
      type === "gull" ? this.gulls : type === "hound" ? this.hounds : null;
    if (!pool) return null;

    let enemy = null;
    for (const candidate of pool) {
      if (!candidate.active) {
        enemy = candidate;
        break;
      }
    }
    if (!enemy && type === "hound" && this.wrecks.length) {
      const wreck = this.wrecks[0];
      this.retire(wreck);
      enemy = wreck;
    }
    if (!enemy) return null;

    enemy.id = this.idCounter++;
    this.list.push(enemy);
    enemy._activate(position, options);
    this.ctx.events.emit("enemy:spawn", {
      enemy,
    });
    return enemy;
  }

  raycast(origin, direction, range = 300) {
    let hit = null;
    for (let enemyIndex = 0; enemyIndex < this.list.length; enemyIndex++) {
      const enemy = this.list[enemyIndex];
      if (!enemy.alive) continue;
      const offsetX = enemy.pos.x - origin.x;
      const offsetY =
        enemy.pos.y + (enemy.type === "hound" ? 0.6 : 0) - origin.y;
      const offsetZ = enemy.pos.z - origin.z;
      const projected = offsetX * direction.x + offsetY * direction.y + offsetZ * direction.z;
      if (projected < -1.5 || projected > range + 1.5) continue;
      if (
        offsetX * offsetX + offsetY * offsetY + offsetZ * offsetZ - projected * projected >
        1.7
      ) {
        continue;
      }
      if (!hit) {
        hit = {
          dist: 1 / 0,
          point: new THREE.Vector3(),
          normal: new THREE.Vector3(),
          enemy: null,
          part: "body",
        };
      }
      enemy._raycast(origin, direction, range, hit);
    }
    return hit && hit.enemy ? hit : null;
  }

  aliveCount() {
    let count = 0;
    for (const enemy of this.list) if (enemy.alive) count++;
    return count;
  }

  clear() {
    for (const gull of this.gulls) if (gull.active) gull._deactivate();
    for (const hound of this.hounds) if (hound.active) hound._deactivate();
    this.list.length = 0;
    this.wrecks.length = 0;
    this.tokens = 0;
    for (const bolt of this.bolts) bolt.on = false;
    this.boltMesh.count = 0;
    if (this.light && this.light.light) this.light.light.intensity = 0;
  }

  alert(center, radius = 40) {
    for (const enemy of this.list) {
      if (
        !enemy.alive ||
        enemy.passive ||
        enemy.mode === "engage" ||
        enemy.pos.distanceToSquared(center) > radius * radius
      ) {
        continue;
      }
      enemy.lastKnown.copy(center);
      enemy.lastKnown.y = Math.max(0, center.y - 1.6);
      if (enemy.mode === "patrol") {
        this.ctx.events.emit("enemy:alert", {
          enemy,
          noise: true,
        });
      }
      enemy.mode = "investigate";
      enemy.modeT = 9 + this.rng() * 4;
    }
  }

  update(dt) {
    if (dt <= 0) return;
    if (dt > 0.05) dt = 0.05;
    this.t += dt;
    this.weaponCooldown -= dt;

    const player = this.ctx.player;
    if (player) {
      const speed = player.vel
        ? Math.hypot(player.vel.x, player.vel.z)
        : player.speed || 0;
      this.playerSpeed += (speed - this.playerSpeed) * (1 - Math.exp(-6 * dt));
    }
    for (let enemyIndex = this.list.length - 1; enemyIndex >= 0; enemyIndex--) {
      this.list[enemyIndex]._update(dt);
    }
    this.updateBolts(dt);
    this.updateGullLight(dt);
  }

  updateBolts(dt) {
    const player = this.ctx.player;
    let visibleBolts = 0;
    for (let boltIndex = 0; boltIndex < this.bolts.length; boltIndex++) {
      const bolt = this.bolts[boltIndex];
      if (!bolt.on) continue;

      const step = ENEMY_TUNING.gull.boltSpeed * dt;
      bolt.life -= dt;
      const physicsHit = this.ctx.physics.raycast(bolt.pos, bolt.dir, step);
      const distance = physicsHit ? physicsHit.dist : step;

      let hitPlayer = false;
      if (player && player.alive !== false) {
        boltEndPoint.copy(bolt.pos).addScaledVector(bolt.dir, distance);
        playerCapsuleBottom.set(player.pos.x, player.pos.y + 0.35, player.pos.z);
        playerCapsuleTop.set(
          player.pos.x,
          player.pos.y + (player.crouching ? 1 : 1.5),
          player.pos.z,
        );
        if (
          segmentSegmentDistanceSquared(
            bolt.pos,
            boltEndPoint,
            playerCapsuleBottom,
            playerCapsuleTop,
          ) <
          0.36 * 0.36
        ) {
          hitPlayer = true;
        }
      }

      if (hitPlayer) {
        player.damage(ENEMY_TUNING.gull.boltDamage, bolt.from);
        bolt.on = false;
        continue;
      }

      if (physicsHit) {
        const hit = this.hit;
        hit.point.copy(physicsHit.point);
        hit.normal.copy(physicsHit.normal);
        hit.dist = physicsHit.dist;
        hit.surface = physicsHit.surface;
        hit.dir.copy(bolt.dir);
        this.ctx.events.emit("impact", hit);
        bolt.on = false;
        continue;
      }

      if (bolt.life <= 0) {
        bolt.on = false;
        continue;
      }

      bolt.pos.addScaledVector(bolt.dir, step);
      bolt.len = Math.min(1.5, bolt.len + step);
      boltQuaternion.setFromUnitVectors(boltForwardAxis, bolt.dir);
      boltScale.set(1, 1, Math.max(0.2, bolt.len));
      boltMatrix.compose(bolt.pos, boltQuaternion, boltScale);
      this.boltMesh.setMatrixAt(visibleBolts++, boltMatrix);
    }

    if (visibleBolts || this.boltMesh.count) {
      this.boltMesh.count = visibleBolts;
      this.boltMesh.instanceMatrix.needsUpdate = true;
    }
  }

  updateGullLight(dt) {
    if (!this.lightAcquired) {
      this.lightAcquired = true;
      try {
        this.light =
          this.ctx.render &&
          this.ctx.render.lightPool &&
          this.ctx.render.lightPool.acquire
            ? this.ctx.render.lightPool.acquire()
            : null;
      } catch {
        this.light = null;
      }
      if (this.light && this.light.light) {
        this.light.light.color.setRGB(1, 0.9, 0.75);
        this.light.light.distance = 9;
      }
    }
    if (!this.light || !this.light.light) return;

    let closestGull = null;
    let closestDistance = 3600;
    const camera = this.ctx.camera ? this.ctx.camera.position : null;
    for (const enemy of this.list) {
      if (enemy.type !== "gull" || !enemy.alive) continue;
      const distance = camera ? enemy.pos.distanceToSquared(camera) : 0;
      if (distance < closestDistance) {
        closestDistance = distance;
        closestGull = enemy;
      }
    }

    let intensity = 0;
    if (closestGull) {
      this.lightTimer -= dt;
      if (this.lightTimer <= 0) {
        this.lightTimer = 0.1;
        const angle = closestGull.yaw + closestGull.gy;
        const cosPitch = Math.cos(closestGull.gp);
        gullLightDirection
          .set(
            Math.sin(angle) * cosPitch,
            -Math.sin(closestGull.gp),
            Math.cos(angle) * cosPitch,
          )
          .normalize();
        const hit = this.ctx.physics.raycast(
          closestGull.sensor,
          gullLightDirection,
          14,
        );
        this.lightPoint
          .copy(closestGull.sensor)
          .addScaledVector(gullLightDirection, (hit ? hit.dist : 8) - 0.6);
        this.lightStrength = hit ? 1 : 0.3;
      }
      intensity = 26 * this.lightStrength;
      this.light.light.position.lerp(
        this.lightPoint,
        1 - Math.exp(-12 * dt),
      );
    }
    this.light.light.intensity +=
      (intensity - this.light.light.intensity) * (1 - Math.exp(-8 * dt));
  }
}

const segmentStart = new THREE.Vector3();
const segmentEnd = new THREE.Vector3();
const segmentOffset = new THREE.Vector3();

function segmentSegmentDistanceSquared(a0, a1, b0, b1) {
  segmentStart.copy(a1).sub(a0);
  segmentEnd.copy(b1).sub(b0);
  segmentOffset.copy(a0).sub(b0);
  const startLengthSq = segmentStart.dot(segmentStart);
  const endLengthSq = segmentEnd.dot(segmentEnd);
  const endOffset = segmentEnd.dot(segmentOffset);
  let startParam;
  let endParam;
  if (startLengthSq <= 1e-9 && endLengthSq <= 1e-9) {
    return segmentOffset.dot(segmentOffset);
  }
  if (startLengthSq <= 1e-9) {
    startParam = 0;
    endParam = Math.min(1, Math.max(0, endOffset / endLengthSq));
  } else {
    const startOffset = segmentStart.dot(segmentOffset);
    if (endLengthSq <= 1e-9) {
      endParam = 0;
      startParam = Math.min(1, Math.max(0, -startOffset / startLengthSq));
    } else {
      const cross = segmentStart.dot(segmentEnd);
      const denominator = startLengthSq * endLengthSq - cross * cross;
      startParam =
        denominator > 1e-9
          ? Math.min(
              1,
              Math.max(
                0,
                (cross * endOffset - startOffset * endLengthSq) / denominator,
              ),
            )
          : 0;
      endParam = (cross * startParam + endOffset) / endLengthSq;
      if (endParam < 0) {
        endParam = 0;
        startParam = Math.min(
          1,
          Math.max(0, -startOffset / startLengthSq),
        );
      } else if (endParam > 1) {
        endParam = 1;
        startParam = Math.min(
          1,
          Math.max(0, (cross - startOffset) / startLengthSq),
        );
      }
    }
  }
  const dx =
    segmentOffset.x + segmentStart.x * startParam - segmentEnd.x * endParam;
  const dy =
    segmentOffset.y + segmentStart.y * startParam - segmentEnd.y * endParam;
  const dz =
    segmentOffset.z + segmentStart.z * startParam - segmentEnd.z * endParam;
  return dx * dx + dy * dy + dz * dz;
}

const rayOffset = new THREE.Vector3();
const rayCapsuleStart = new THREE.Vector3();
const rayCapsuleProjection = new THREE.Vector3();

function raySphere(origin, direction, center, radius, maxDistance, hit) {
  const offsetX = origin.x - center.x;
  const offsetY = origin.y - center.y;
  const offsetZ = origin.z - center.z;
  const projected =
    offsetX * direction.x + offsetY * direction.y + offsetZ * direction.z;
  const distanceSq =
    offsetX * offsetX + offsetY * offsetY + offsetZ * offsetZ - radius * radius;
  const discriminant = projected * projected - distanceSq;
  if (discriminant < 0) return false;
  const distance = -projected - Math.sqrt(discriminant);
  if (distance < 0 || distance > maxDistance || distance >= hit.dist) {
    return false;
  }
  hit.dist = distance;
  hit.point.copy(origin).addScaledVector(direction, distance);
  hit.normal.copy(hit.point).sub(center).normalize();
  return true;
}

function rayCapsule(
  origin,
  direction,
  capsuleStart,
  capsuleEnd,
  radius,
  maxDistance,
  hit,
) {
  rayOffset.copy(capsuleEnd).sub(capsuleStart);
  rayCapsuleStart.copy(origin).sub(capsuleStart);
  const heightSq = rayOffset.dot(rayOffset);
  const directionProjection = rayOffset.dot(direction);
  const alongAxis = rayOffset.dot(rayCapsuleStart);
  const rayProjection = direction.dot(rayCapsuleStart);
  const denominator = heightSq - directionProjection * directionProjection;
  let axisParam =
    denominator > 1e-8
      ? (alongAxis - directionProjection * rayProjection) / denominator
      : 0;
  axisParam = axisParam < 0 ? 0 : axisParam > 1 ? 1 : axisParam;
  rayCapsuleProjection
    .copy(capsuleStart)
    .addScaledVector(rayOffset, axisParam);
  return raySphere(
    origin,
    direction,
    rayCapsuleProjection,
    radius,
    maxDistance,
    hit,
  );
}

/** 展示台：按 epreshow 模式摆放敌人并预演。 */
async function showcaseEnemies(ctx) {
  const enemies = await EnemyDirector.create(ctx);
  ctx.enemies = enemies;

  const makeVector = (x, y, z) => new THREE.Vector3(x, y, z);
  const mode = ctx.params.eshow || "both";
  let cam = [3, 1.45, 3.9];
  let target = [0.5, 0.95, 0];
  let prewarmSeconds = 2.6;

  if (mode === "gull") {
    enemies.spawn("gull", makeVector(0, 1.6, 0), {
      passive: true,
      hover: 1.6,
      patrolRadius: 0.02,
      yaw: 0.7,
    });
    cam = [1.25, 1.95, 1.45];
    target = [0, 1.52, 0];
    prewarmSeconds = 1.2;
  } else if (mode === "hound") {
    enemies.spawn("hound", makeVector(0, 0, 0), {
      passive: true,
      yaw: 0.9,
      patrolLine: [makeVector(1.6, 0, 1.3), makeVector(-1.6, 0, -1.3)],
    });
    cam = [2.1, 1, 2.3];
    target = [0.5, 0.62, 0.4];
    prewarmSeconds = 1.25;
  } else if (mode === "fight") {
    enemies.spawn("hound", makeVector(-7, 0, -9), {
      state: "alert",
    });
    enemies.spawn("hound", makeVector(8, 0, -7), {
      state: "alert",
    });
    enemies.spawn("hound", makeVector(0, 0, -14), {
      state: "alert",
    });
    enemies.spawn("gull", makeVector(-5, 6, -13), {
      state: "alert",
    });
    enemies.spawn("gull", makeVector(9, 6, -11), {
      state: "alert",
    });
    cam = [5, 2.6, 10];
    target = [0, 2.2, -5];
    prewarmSeconds = 7;
  } else if (mode === "dead") {
    const hound = enemies.spawn("hound", makeVector(0, 0, 0), {
      passive: true,
      yaw: 0.8,
    });
    const gull = enemies.spawn("gull", makeVector(-1.6, 3.4, -0.5), {
      passive: true,
      hover: 3.4,
      patrolRadius: 0.02,
    });
    enemies.spawn("hound", makeVector(2.2, 0, -1.6), {
      passive: true,
      yaw: -0.6,
      patrolLine: [makeVector(2.2, 0, -1.6), makeVector(3.4, 0, -3)],
    });
    for (let frame = 0; frame < 30; frame++) enemies.update(1 / 60);
    hound.damage(999, hound.pos, makeVector(0.6, 0, -0.8), "body");
    for (let frame = 0; frame < 110; frame++) enemies.update(1 / 60);
    gull.damage(999, gull.pos, makeVector(0, 0, 1), "body");
    cam = [2.6, 1.3, 3.2];
    target = [0, 0.5, 0];
    prewarmSeconds = 0.42;
  } else {
    enemies.spawn("gull", makeVector(-0.9, 2.2, -0.2), {
      passive: true,
      hover: 2.2,
      patrolRadius: 0.25,
      yaw: 0.5,
    });
    enemies.spawn("hound", makeVector(0.2, 0, 0.6), {
      passive: true,
      yaw: 1.2,
      patrolLine: [makeVector(2.6, 0, 1.2), makeVector(-1.8, 0, 0.2)],
    });
  }

  if (ctx.params.epre != null) prewarmSeconds = +ctx.params.epre;
  for (
    let frame = 0, count = Math.round(prewarmSeconds * 60);
    frame < count;
    frame++
  ) {
    enemies.update(1 / 60);
  }

  const freeze = !!ctx.params.efreeze;
  return {
    cam,
    target,
    update(dt) {
      if (!freeze) enemies.update(dt);
    },
  };
}

