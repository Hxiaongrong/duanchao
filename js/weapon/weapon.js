// 断潮 · weapon/weapon.js
// 第一人称武器系统：PAC-9 视图模型、动画状态机、后坐力、换弹与弹道。

import * as THREE from "../vendor/three.module.js";
import {
  tubeGeometryAlongCurve,
  clamp01,
  mergeGeometryList,
  SUN_LIGHT,
  chamferedBoxGeometry,
  clamp,
  lerp,
  SKY_COLORS,
  damp,
  LAYER_WORLD,
  LAYER_VIEWMODEL,
} from "../core/config.js";
import {
  RAIN_UNIFORM,
  VIEWMODEL_NORMAL_PATCH,
  VIEWMODEL_SURFACE_PATCH,
  VIEWMODEL_VERTEX_PATCH,
} from "../shaders/viewmodel.js";

const Vector3 = THREE.Vector3;
const Quaternion = THREE.Quaternion;
const Matrix4 = THREE.Matrix4;

// ---------------------------------------------------------------------------
// 确定性噪声与顶点色
// ---------------------------------------------------------------------------

/** 确定性三维哈希，返回 [0, 1)。 */
const hash3 = (x, y, z) => {
  const value = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return value - Math.floor(value);
};

/** 外表面判定：三个法线分量都远离轴向。 */
const isOuterFace = (x, y, z) => Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) < 0.95;

/** 侧壁判定：法线 z 分量位于倒角与正面之间。 */
const isSideFace = (x, y, z) => {
  const absZ = Math.abs(z);
  return absZ > 0.15 && absZ < 0.95;
};

/** 给几何体写入带确定性抖动的顶点色，可按遮罩叠加高频凸起。 */
function applyVertexNoise(geometry, color, bumpAmount = 0, bumpMask = null) {
  const position = geometry.attributes.position;
  const normal = geometry.attributes.normal;
  const count = position.count;
  const colors = new Float32Array(count * 3);

  for (let index = 0; index < count; index++) {
    const x = position.getX(index);
    const y = position.getY(index);
    const z = position.getZ(index);
    let shade = 0.9 + 0.2 * hash3(Math.round(x * 70), Math.round(y * 70), Math.round(z * 70));

    if (bumpAmount > 0 && bumpMask && bumpMask(normal.getX(index), normal.getY(index), normal.getZ(index))) {
      const noise = hash3(Math.round(x * 300), Math.round(y * 300), Math.round(z * 300));
      const ridge = Math.max(0, noise - 0.84) / 0.16;
      shade *= 1 + bumpAmount * 1.6 * ridge * ridge;
    }

    colors[index * 3] = color[0] * shade;
    colors[index * 3 + 1] = color[1] * shade;
    colors[index * 3 + 2] = color[2] * shade;
  }

  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geometry;
}

const scratchEuler = new THREE.Euler();
const scratchMatrix = new THREE.Matrix4();

/** 倒角盒体，带顶点色、可选倒角噪声与欧拉旋转。 */
function createChamferedBoxPart(
  width,
  height,
  depth,
  chamfer,
  offsetX,
  offsetY,
  offsetZ,
  color,
  bumpAmount = 0,
  rotation = null,
) {
  const geometry = chamferedBoxGeometry(width, height, depth, chamfer);
  applyVertexNoise(geometry, color, bumpAmount, isOuterFace);

  if (rotation) {
    scratchEuler.set(rotation[0], rotation[1], rotation[2]);
    geometry.applyMatrix4(scratchMatrix.makeRotationFromEuler(scratchEuler));
  }

  geometry.translate(offsetX, offsetY, -offsetZ);
  return geometry;
}

// ---------------------------------------------------------------------------
// 2D 轮廓挤出
// ---------------------------------------------------------------------------

/** 把二维折线（可带孔洞）转成 THREE.Shape。 */
function createPolygonShape(points, holes) {
  const shape = new THREE.Shape();
  points.forEach((point, index) => {
    if (index) shape.lineTo(point[0], point[1]);
    else shape.moveTo(point[0], point[1]);
  });
  shape.closePath();

  if (holes) {
    for (const hole of holes) {
      shape.holes.push(new THREE.Path(hole.map((point) => new THREE.Vector2(point[0], point[1]))));
    }
  }
  return shape;
}

/** 沿厚度方向挤出二维轮廓。 */
function extrudePolygon(points, depth, bevel, holes) {
  return new THREE.ExtrudeGeometry(createPolygonShape(points, holes), {
    depth: Math.max(1e-4, depth - 2 * bevel),
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 1,
    steps: 1,
    curveSegments: 6,
  });
}

/** 修正挤出体侧壁法线，避免倒角处的斜向法线。 */
function fixExtrudedSideNormals(geometry) {
  geometry.computeBoundingBox();
  const minZ = geometry.boundingBox.min.z;
  const maxZ = geometry.boundingBox.max.z;
  const position = geometry.attributes.position;
  const normal = geometry.attributes.normal;

  for (let index = 0; index < position.count; index++) {
    const normalZ = normal.getZ(index);
    const absNormalZ = Math.abs(normalZ);
    if (absNormalZ < 0.15 || absNormalZ > 0.95) continue;

    const z = position.getZ(index);
    if (Math.abs(z - minZ) < 1e-6 || Math.abs(z - maxZ) < 1e-6) {
      normal.setXYZ(index, 0, 0, Math.sign(normalZ));
    } else {
      const length = Math.hypot(normal.getX(index), normal.getY(index)) || 1;
      normal.setXYZ(index, normal.getX(index) / length, normal.getY(index) / length, 0);
    }
  }
  return geometry;
}

/** 轮廓位于 XY 平面、沿 Z 挤出后绕 Y 轴旋转 90° 的零件。 */
function createExtrudedPanelFromX(points, startZ, endZ, bevel, color, bumpAmount = 0, holes = null) {
  const geometry = extrudePolygon(points, endZ - startZ, bevel, holes);
  applyVertexNoise(geometry, color, bumpAmount, isSideFace);
  fixExtrudedSideNormals(geometry);
  geometry.translate(0, 0, startZ + bevel);
  geometry.rotateY(Math.PI / 2);
  return geometry;
}

/** 轮廓沿 Z 挤出的零件。 */
function createExtrudedPanelFromZ(points, startZ, endZ, bevel, color, bumpAmount = 0, holes = null) {
  const geometry = extrudePolygon(points, endZ - startZ, bevel, holes);
  applyVertexNoise(geometry, color, bumpAmount, isSideFace);
  fixExtrudedSideNormals(geometry);
  geometry.translate(0, 0, -endZ + bevel);
  return geometry;
}

// ---------------------------------------------------------------------------
// 旋转体与胶囊截面
// ---------------------------------------------------------------------------

/** 把 (半径, 轴向位置) 轮廓绕 Z 轴旋转成曲面。 */
function revolveProfile(profile, radialSegments, color, bumpAmount = 0, offsetX = 0, offsetY = 0, colorFunction = null) {
  const positions = [];
  const normals = [];
  const colors = [];
  const indices = [];
  let ringOffset = 0;

  for (let pointIndex = 0; pointIndex < profile.length - 1; pointIndex++) {
    const [startRadius, startZ] = profile[pointIndex];
    const [endRadius, endZ] = profile[pointIndex + 1];
    const deltaRadius = endRadius - startRadius;
    const deltaZ = endZ - startZ;
    const length = Math.hypot(deltaRadius, deltaZ);
    if (length < 1e-7) continue;

    const normalZ = deltaZ / length;
    const normalRadius = -deltaRadius / length;
    const sharpCorner = Math.abs(normalZ) > 0.25 && Math.abs(normalRadius) > 0.25;

    for (let segment = 0; segment <= radialSegments; segment++) {
      const angle = (segment / radialSegments) * Math.PI * 2;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);

      for (const useEnd of [false, true]) {
        const radius = useEnd ? endRadius : startRadius;
        const z = useEnd ? endZ : startZ;
        positions.push(offsetX + radius * cos, offsetY + radius * sin, -z);
        normals.push(normalZ * cos, normalZ * sin, -normalRadius);

        let shade = 0.9 + 0.2 * hash3(Math.round(z * 150), Math.round(angle * 3), pointIndex);
        if (sharpCorner && bumpAmount > 0) {
          const noise = hash3(segment * 7.1, pointIndex * 3.3, z * 100);
          const ridge = Math.max(0, noise - 0.84) / 0.16;
          shade *= 1 + bumpAmount * 1.6 * ridge * ridge;
        }

        const baseColor = colorFunction ? colorFunction(radius, z, color) : color;
        colors.push(baseColor[0] * shade, baseColor[1] * shade, baseColor[2] * shade);
      }
    }

    for (let segment = 0; segment < radialSegments; segment++) {
      const current = ringOffset + segment * 2;
      const next = current + 2;
      const currentPair = current + 1;
      const nextPair = current + 3;
      indices.push(current, currentPair, next, next, currentPair, nextPair);
    }

    ringOffset += (radialSegments + 1) * 2;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array((positions.length / 3) * 2), 2));
  geometry.setIndex(indices);
  return geometry;
}

/** 圆角矩形（跑道形）截面的短柱。 */
function createStadiumBar(width, height, x, y, depth, color, segments = 12, bumpAmount = 0) {
  const cornerRadius = Math.min(width * 0.25, height * 0.25);
  const halfHeight = height / 2;

  const geometry = revolveProfile(
    [
      [0, -halfHeight],
      [width - cornerRadius, -halfHeight],
      [width, -halfHeight + cornerRadius],
      [width, halfHeight - cornerRadius],
      [width - cornerRadius, halfHeight],
      [0, halfHeight],
    ],
    segments,
    color,
    bumpAmount,
  );

  geometry.rotateY(Math.PI / 2);
  geometry.translate(x, y, -depth);
  return geometry;
}

/** 跑道形孔洞的采样点。 */
function stadiumRingPoints(centerX, centerY, width, height, segments = 4) {
  const points = [];
  const radius = height / 2;
  const straightHalf = width / 2 - radius;

  for (let index = 0; index <= segments; index++) {
    const angle = -Math.PI / 2 + (index / segments) * Math.PI;
    points.push([centerX + straightHalf + Math.cos(angle) * radius, centerY + Math.sin(angle) * radius]);
  }

  for (let index = 0; index <= segments; index++) {
    const angle = Math.PI / 2 + (index / segments) * Math.PI;
    points.push([centerX - straightHalf + Math.cos(angle) * radius, centerY + Math.sin(angle) * radius]);
  }

  return points;
}

const roundedRectPoints = (x0, y0, x1, y1, radius) => [
  [x0 + radius, y0],
  [x1 - radius, y0],
  [x1, y0 + radius],
  [x1, y1 - radius],
  [x1 - radius, y1],
  [x0 + radius, y1],
  [x0, y1 - radius],
  [x0, y0 + radius],
];

// ---------------------------------------------------------------------------
// 枪械尺寸与几何
// ---------------------------------------------------------------------------

const GUN_SPEC = {
  name: "九式突击步枪",
  muzzle: [0, 0, -0.531],
  eject: [0.023, 0.004, -0.028],
  sightY: 0.069,
  lensF: 0.0285,
  window: [
    [-0.016, 0.057],
    [0.016, 0.057],
    [0.016, 0.0772],
    [0.0122, 0.081],
    [-0.0122, 0.081],
    [-0.016, 0.0772],
  ],
  magPos: [0, -0.02, -0.0665],
  boltTravel: 0.062,
  railTop: 0.0435,
  grip: [0, -0.1, 0.073],
  handguard: [0, 0, -0.255],
  handguardR: 0.021,
  handlePos: [-0.026, 0.007, -0.078],
  squeeze: 0.86,
};

/** 构造 PAC-9 的全部几何块，按材质分组返回。 */
function buildWeaponGeometry() {
  const receiverColor = [1, 1, 1];
  const gunColor = [1, 1, 1];
  const steelColor = [5.5, 5.5, 5.7];
  const darkMetalColor = [0.4, 0.4, 0.42];
  const polyColor = [1, 1, 1];
  const blackColor = [0.022, 0.022, 0.023];
  const anoParts = [];
  const gunParts = [];
  const polyParts = [];
  const boltParts = [];
  const magParts = [];
  const roundParts = [];
  const plainParts = [];
  const radialSegments = 9;
  const detailSegments = 5;
  const clothBump = 0.6;

  const receiverProfile = [
    [-0.1, -0.02],
    [0.1, -0.02],
    [0.1, 0.027],
    [0.093, 0.034],
    [-0.088, 0.034],
    [-0.1, 0.024],
  ];

  anoParts.push(
    createExtrudedPanelFromX(receiverProfile, 0, 0.0205, 0.0014, receiverColor, radialSegments, [
      roundedRectPoints(-0.012, -0.01, 0.06, 0.012, 0.003),
    ]),
  );
  anoParts.push(
    createExtrudedPanelFromX(receiverProfile, -0.0205, 0, 0.0014, receiverColor, radialSegments, [
      stadiumRingPoints(0.032, 0.007, 0.112, 0.0075, 4),
    ]),
  );
  gunParts.push(createChamferedBoxPart(0.004, 0.036, 0.19, 5e-4, -0.0135, 0.006, 0, darkMetalColor));
  gunParts.push(createChamferedBoxPart(0.004, 0.012, 0.19, 5e-4, 0.0145, 0.022, 0, darkMetalColor));
  gunParts.push(createChamferedBoxPart(0.004, 0.008, 0.19, 5e-4, 0.0145, -0.014, 0, darkMetalColor));
  gunParts.push(
    revolveProfile(
      [
        [0, 0.058],
        [0.0128, 0.058],
        [0.0128, 0.099],
        [0, 0.099],
      ],
      16,
      [0.8, 0.8, 0.82],
    ),
  );
  anoParts.push(
    createChamferedBoxPart(0.009, 0.02, 0.018, 0.003, 0.0225, 0.004, -0.026, receiverColor, radialSegments, [
      0, -0.35, 0,
    ]),
  );
  anoParts.push(
    revolveProfile(
      [
        [0, -0.086],
        [0.0062, -0.086],
        [0.0072, -0.084],
        [0.0072, -0.06],
        [0.0045, -0.057],
        [0, -0.057],
      ],
      12,
      receiverColor,
      radialSegments,
      0.0215,
      0.012,
    ),
  );
  gunParts.push(
    revolveProfile(
      [
        [0, -0.094],
        [0.0048, -0.094],
        [0.0055, -0.092],
        [0.0055, -0.086],
        [0, -0.086],
      ],
      12,
      steelColor,
      0,
      0.0215,
      0.012,
    ),
  );
  anoParts.push(createChamferedBoxPart(0.004, 0.012, 0.05, 0.0015, -0.0212, -0.006, -0.055, receiverColor, radialSegments));
  anoParts.push(createChamferedBoxPart(0.004, 0.006, 0.15, 0.0015, -0.0212, 0.0215, 0.012, receiverColor, radialSegments));
  anoParts.push(createChamferedBoxPart(0.003, 0.01, 0.03, 0.001, 0.0212, 0.022, 0.075, receiverColor, radialSegments));
  anoParts.push(
    createExtrudedPanelFromZ(
      [
        [-0.0078, 0.0335],
        [0.0078, 0.0335],
        [0.0106, 0.0402],
        [-0.0106, 0.0402],
      ],
      -0.096,
      0.397,
      5e-4,
      receiverColor,
      0,
    ),
  );

  const railProfile = [
    [-0.0102, 0.0398],
    [0.0102, 0.0398],
    [0.0106, 0.0408],
    [0.0084, 0.0435],
    [-0.0084, 0.0435],
    [-0.0106, 0.0408],
  ];
  for (let index = 0; index < 49; index++) {
    const z = -0.094 + index * 0.01;
    anoParts.push(createExtrudedPanelFromZ(railProfile, z, z + 0.0048, 8e-4, receiverColor, radialSegments));
  }

  const lowerProfile = [
    [-0.1, -0.021],
    [0.099, -0.021],
    [0.101, -0.03],
    [0.098, -0.088],
    [0.036, -0.082],
    [0.031, -0.058],
    [-0.03, -0.058],
    [-0.04, -0.066],
    [-0.078, -0.055],
    [-0.1, -0.044],
  ];

  polyParts.push(createExtrudedPanelFromX(lowerProfile, -0.019, 0.019, 0.0014, polyColor, clothBump));
  polyParts.push(
    createChamferedBoxPart(0.043, 0.01, 0.066, 0.002, 0, -0.0835, 0.0668, polyColor, clothBump, [-0.095, 0, 0]),
  );
  polyParts.push(createChamferedBoxPart(0.0405, 0.052, 0.005, 8e-4, 0, -0.052, 0.0975, polyColor, clothBump));
  polyParts.push(createChamferedBoxPart(0.0405, 0.04, 0.005, 8e-4, 0, -0.048, 0.0345, polyColor, clothBump));
  gunParts.push(createStadiumBar(0.0038, 0.0396, 0, -0.031, -0.086, steelColor, 12));
  gunParts.push(createStadiumBar(0.0038, 0.0396, 0, -0.029, 0.087, steelColor, 12));
  gunParts.push(createStadiumBar(0.0022, 0.0392, 0, -0.04, -0.012, steelColor, 8));
  gunParts.push(createStadiumBar(0.0022, 0.0392, 0, -0.032, -0.032, steelColor, 8));

  for (const side of [-1, 1]) {
    gunParts.push(createStadiumBar(0.0068, 0.004, side * 0.0205, -0.036, -0.048, gunColor, 14, detailSegments));
    gunParts.push(
      createChamferedBoxPart(
        0.004,
        0.006,
        0.024,
        0.0015,
        side * 0.0228,
        -0.036,
        -0.036,
        gunColor,
        detailSegments,
        [0.5, 0, 0],
      ),
    );
  }

  gunParts.push(createChamferedBoxPart(0.0045, 0.024, 0.013, 0.0015, -0.0212, -0.03, 0.022, gunColor, detailSegments));
  for (let index = 0; index < 4; index++) {
    gunParts.push(
      createChamferedBoxPart(
        0.0012,
        0.002,
        0.012,
        5e-4,
        -0.0238,
        -0.021 - index * 0.0045,
        0.022,
        gunColor,
        detailSegments,
      ),
    );
  }

  gunParts.push(createStadiumBar(0.0058, 0.005, 0.0205, -0.042, 0.016, gunColor, 12, detailSegments));
  polyParts.push(createChamferedBoxPart(0.004, 0.004, 0.026, 8e-4, 0.0205, -0.051, 0.016, polyColor, clothBump));
  polyParts.push(createChamferedBoxPart(0.004, 0.02, 0.004, 8e-4, 0.0205, -0.043, 0.027, polyColor, clothBump));
  polyParts.push(
    createExtrudedPanelFromX(
      [
        [0.033, -0.056],
        [0.033, -0.093],
        [0.024, -0.1005],
        [-0.031, -0.1005],
        [-0.041, -0.09],
        [-0.041, -0.06],
      ],
      -0.0085,
      0.0085,
      8e-4,
      polyColor,
      clothBump,
      [
        [
          [0.028, -0.059],
          [0.028, -0.091],
          [0.022, -0.096],
          [-0.029, -0.096],
          [-0.036, -0.088],
          [-0.036, -0.061],
        ],
      ],
    ),
  );
  gunParts.push(
    createExtrudedPanelFromX(
      [
        [-0.006, -0.057],
        [0.004, -0.057],
        [0.003, -0.069],
        [0.0065, -0.079],
        [0.01, -0.086],
        [0.0065, -0.088],
        [0.001, -0.081],
        [-0.004, -0.07],
      ],
      -0.0032,
      0.0032,
      8e-4,
      steelColor,
      0,
    ),
  );
  polyParts.push(
    createExtrudedPanelFromX(
      [
        [-0.038, -0.05],
        [-0.045, -0.074],
        [-0.049, -0.086],
        [-0.049, -0.1],
        [-0.054, -0.112],
        [-0.057, -0.13],
        [-0.064, -0.158],
        [-0.11, -0.152],
        [-0.102, -0.112],
        [-0.096, -0.082],
        [-0.095, -0.064],
        [-0.103, -0.046],
        [-0.08, -0.044],
      ],
      -0.0165,
      0.0165,
      0.005,
      polyColor,
      clothBump,
    ),
  );

  for (let index = 0; index < 9; index++) {
    const z = -0.078 - index * 0.0082;
    const y = -0.073 + (z + 0.078) * 0.26;
    polyParts.push(createChamferedBoxPart(0.0345, 0.0028, 0.03, 0.001, 0, z, y, polyColor, clothBump, [-0.25, 0, 0]));
  }
  for (let index = 0; index < 7; index++) {
    const z = -0.078 - index * 0.01;
    const y = -0.098 + (z + 0.078) * 0.14;
    polyParts.push(createChamferedBoxPart(0.022, 0.0045, 0.006, 0.0015, 0, z, y, polyColor, clothBump, [-0.14, 0, 0]));
  }

  polyParts.push(createChamferedBoxPart(0.035, 0.006, 0.05, 0.002, 0, -0.157, -0.087, polyColor, clothBump, [0.13, 0, 0]));
  gunParts.push(createStadiumBar(0.003, 0.034, 0, -0.15, -0.085, steelColor, 8));

  const handguardRadius = GUN_SPEC.handguardR;
  const halfThickness = 0.00885;
  const innerRadius = 0.0028;
  const handguardStart = 0.101;
  const handguardEnd = 0.398;
  const handguardProfile = [
    [handguardStart, -halfThickness],
    [handguardEnd, -halfThickness],
    [handguardEnd, halfThickness],
    [handguardStart, halfThickness],
  ];

  for (let sector = 0; sector < 8; sector++) {
    const holes = [];
    if (sector === 0 || sector === 4 || sector === 6) {
      for (let holeIndex = 0; holeIndex < 6; holeIndex++) {
        holes.push(stadiumRingPoints(0.13 + holeIndex * 0.047, 0, 0.032, 0.007, 4));
      }
    } else if (sector !== 2) {
      for (let holeIndex = 0; holeIndex < 10; holeIndex++) {
        const z = 0.124 + holeIndex * 0.027;
        if (!(sector === 3 && z > 0.3)) holes.push(stadiumRingPoints(z, 0, 0.013, 0.0052, 3));
      }
    }

    const panel = createExtrudedPanelFromX(
      handguardProfile,
      handguardRadius - innerRadius,
      handguardRadius,
      9e-4,
      receiverColor,
      radialSegments,
      holes,
    );
    panel.rotateZ((sector * Math.PI) / 4);
    anoParts.push(panel);

    const ribAngle = ((sector + 0.5) * Math.PI) / 4;
    anoParts.push(
      revolveProfile(
        [
          [0, handguardStart],
          [0.003, handguardStart],
          [0.003, handguardEnd],
          [0, handguardEnd],
        ],
        8,
        receiverColor,
        0,
        Math.cos(ribAngle) * 0.0197,
        Math.sin(ribAngle) * 0.0197,
      ),
    );
  }

  anoParts.push(
    createExtrudedPanelFromZ(
      [
        [-0.0088, 0.02],
        [0.0088, 0.02],
        [0.0106, 0.029],
        [0.0082, 0.0338],
        [-0.0082, 0.0338],
        [-0.0106, 0.029],
      ],
      0.1012,
      0.3978,
      0.0012,
      receiverColor,
      radialSegments,
    ),
  );
  anoParts.push(
    revolveProfile(
      [
        [0.016, 0.096],
        [0.0238, 0.096],
        [0.0243, 0.0966],
        [0.0243, 0.106],
        [0.0232, 0.1075],
        [0.016, 0.1075],
      ],
      24,
      receiverColor,
      radialSegments,
    ),
  );
  anoParts.push(
    revolveProfile(
      [
        [0.018, 0.3985],
        [0.0224, 0.3985],
        [0.0224, 0.4003],
        [0.0218, 0.401],
        [0.018, 0.401],
        [0.018, 0.3985],
      ],
      8,
      receiverColor,
      radialSegments,
    ),
  );

  for (const side of [-1, 1]) {
    for (const z of [0.112, 0.126]) {
      gunParts.push(createStadiumBar(0.0024, 0.0024, side * 0.0212, -0.004, z, steelColor, 10));
    }
  }

  for (const z of [0.115, 0.215, 0.3, 0.385]) {
    for (const side of [-1, 1]) {
      gunParts.push(
        revolveProfile(
          [
            [0, -8e-4],
            [0.0017, -8e-4],
            [0.002, -4e-4],
            [0.002, 6e-4],
            [0, 6e-4],
          ],
          8,
          steelColor,
          0,
          0,
          0,
        )
          .rotateX(Math.PI / 2)
          .translate(side * 0.0098, 0.0312, -z),
      );
    }
  }

  {
    const topRailParts = [
      createExtrudedPanelFromZ(
        [
          [-0.0078, 0.0206],
          [0.0078, 0.0206],
          [0.0106, 0.0242],
          [-0.0106, 0.0242],
        ],
        0.318,
        0.396,
        5e-4,
        receiverColor,
        0,
      ),
    ];
    for (let index = 0; index < 8; index++) {
      const z = 0.319 + index * 0.01;
      topRailParts.push(
        createExtrudedPanelFromZ(
          railProfile.map((point) => [point[0], point[1] - 0.016]),
          z,
          z + 0.0048,
          5e-4,
          receiverColor,
          radialSegments,
        ),
      );
    }
    for (const part of topRailParts) {
      part.rotateZ(Math.PI / 4);
      anoParts.push(part);
    }
  }

  {
    const bottomRailParts = [];
    for (let index = 0; index < 4; index++) {
      const z = 0.352 + index * 0.01;
      bottomRailParts.push(
        createExtrudedPanelFromZ(
          railProfile.map((point) => [point[0], point[1] - 0.016]),
          z,
          z + 0.0048,
          5e-4,
          receiverColor,
          radialSegments,
        ),
      );
    }
    bottomRailParts.push(
      createExtrudedPanelFromZ(
        [
          [-0.0078, 0.0206],
          [0.0078, 0.0206],
          [0.0106, 0.0242],
          [-0.0106, 0.0242],
        ],
        0.35,
        0.392,
        5e-4,
        receiverColor,
        0,
      ),
    );
    for (const part of bottomRailParts) {
      part.rotateZ(Math.PI);
      anoParts.push(part);
    }
  }

  polyParts.push(
    createExtrudedPanelFromX(
      [
        [0.35, -0.026],
        [0.392, -0.026],
        [0.388, -0.036],
        [0.372, -0.05],
        [0.362, -0.05],
        [0.354, -0.036],
      ],
      -0.011,
      0.011,
      0.003,
      polyColor,
      clothBump,
    ),
  );
  polyParts.push(
    createExtrudedPanelFromX(
      [
        [0.2395, -0.0215],
        [0.2725, -0.0215],
        [0.2725, -0.03],
        [0.27, -0.092],
        [0.2665, -0.0965],
        [0.2455, -0.0975],
        [0.242, -0.093],
        [0.2395, -0.03],
      ],
      -0.014,
      0.014,
      0.0045,
      polyColor,
      clothBump,
    ),
  );

  for (let index = 0; index < 6; index++) {
    polyParts.push(
      createChamferedBoxPart(
        0.0292,
        0.0022,
        0.0315,
        8e-4,
        0,
        -0.04 - index * 0.0085,
        0.256 - index * 3e-4,
        polyColor,
        clothBump,
      ),
    );
  }

  polyParts.push(createChamferedBoxPart(0.03, 0.005, 0.04, 0.0015, 0, -0.024, 0.256, polyColor, clothBump));
  gunParts.push(createStadiumBar(0.003, 0.031, 0, -0.025, 0.256, steelColor, 10));
  gunParts.push(
    revolveProfile(
      [
        [0.0115, 0.095],
        [0.0115, 0.15],
        [0.0095, 0.153],
        [0.0095, 0.285],
        [0.009, 0.288],
        [0.009, 0.322],
        [0.0086, 0.326],
        [0.0086, 0.435],
        [0.0092, 0.437],
        [0.0092, 0.453],
        [0.0075, 0.455],
        [0.0075, 0.461],
      ],
      20,
      gunColor,
      detailSegments,
    ),
  );
  gunParts.push(
    revolveProfile(
      [
        [0.0092, 0.286],
        [0.0135, 0.286],
        [0.0142, 0.2875],
        [0.0142, 0.3165],
        [0.0135, 0.318],
        [0.0092, 0.318],
      ],
      16,
      gunColor,
      detailSegments,
    ),
  );
  gunParts.push(createChamferedBoxPart(0.014, 0.009, 0.03, 0.002, 0, 0.0145, 0.302, gunColor, detailSegments));
  gunParts.push(
    revolveProfile(
      [
        [0, 0.1],
        [0.0026, 0.1],
        [0.0026, 0.3],
        [0, 0.3],
      ],
      8,
      steelColor,
      0,
      0,
      0.0172,
    ),
  );
  gunParts.push(createStadiumBar(0.002, 0.0145, 0, 0.012, 0.308, steelColor, 6));
  gunParts.push(
    revolveProfile(
      [
        [0.0075, 0.459],
        [0.0108, 0.459],
        [0.0116, 0.4605],
        [0.0116, 0.477],
        [0.011, 0.478],
        [0.0052, 0.478],
      ],
      20,
      gunColor,
      detailSegments,
    ),
  );
  gunParts.push(
    revolveProfile(
      [
        [0.0052, 0.477],
        [0.0052, 0.517],
      ],
      12,
      darkMetalColor,
    ),
  );

  for (const z of [0.4865, 0.4965, 0.5065]) {
    gunParts.push(
      revolveProfile(
        [
          [0.0052, z - 0.0019],
          [0.011, z - 0.0019],
          [0.0116, z - 0.0012],
          [0.0116, z + 0.0012],
          [0.011, z + 0.0019],
          [0.0052, z + 0.0019],
        ],
        20,
        gunColor,
        detailSegments,
      ),
    );
  }

  gunParts.push(
    revolveProfile(
      [
        [0.0052, 0.5145],
        [0.011, 0.5145],
        [0.0116, 0.5155],
        [0.0116, 0.527],
        [0.0102, 0.5305],
        [0.0048, 0.5305],
        [0.0036, 0.526],
        [0.0036, 0.495],
      ],
      20,
      gunColor,
      detailSegments,
      0,
      0,
      (radius, z, baseColor) => (radius < 0.0047 ? [0.25, 0.25, 0.25] : baseColor),
    ),
  );

  for (const side of [-1, 1]) {
    gunParts.push(createChamferedBoxPart(0.0125, 0.0042, 0.042, 0.0012, 0, side * 0.0096, 0.496, gunColor, detailSegments));
  }
  for (let index = 0; index < 3; index++) {
    gunParts.push(createStadiumBar(0.0016, 0.0236, 0, 0, 0.4675 + index * 0.0035, darkMetalColor, 6));
  }

  anoParts.push(
    revolveProfile(
      [
        [0, -0.292],
        [0.0142, -0.292],
        [0.0148, -0.2905],
        [0.0148, -0.1],
      ],
      20,
      receiverColor,
      radialSegments,
    ),
  );
  anoParts.push(
    revolveProfile(
      [
        [0.0148, -0.122],
        [0.0185, -0.122],
        [0.0195, -0.1205],
        [0.0195, -0.1115],
        [0.0185, -0.11],
        [0.0148, -0.11],
      ],
      12,
      receiverColor,
      radialSegments * 1.5,
    ),
  );

  {
    const magazineReleaseProfile = [
      [-0.019, -0.024],
      [0.019, -0.024],
      [0.021, -0.018],
      [0.021, 0.018],
      [0.016, 0.024],
      [-0.016, 0.024],
      [-0.021, 0.018],
      [-0.021, 0.006],
      [-0.036, 0.004],
      [-0.04, -0.002],
      [-0.04, -0.014],
      [-0.034, -0.02],
      [-0.021, -0.02],
    ];
    const magazineReleaseHole = [
      [-0.025, -0.014],
      [-0.025, -0.002],
      [-0.033, -5e-4],
      [-0.036, -0.004],
      [-0.036, -0.012],
      [-0.032, -0.016],
    ];
    gunParts.push(
      createExtrudedPanelFromZ(
        magazineReleaseProfile,
        -0.1095,
        -0.1045,
        8e-4,
        [1.6, 1.6, 1.65],
        detailSegments,
        [magazineReleaseHole],
      ),
    );
  }

  polyParts.push(
    createExtrudedPanelFromX(
      [
        [-0.146, 0.024],
        [-0.3, 0.024],
        [-0.331, 0.014],
        [-0.334, -0.086],
        [-0.318, -0.101],
        [-0.29, -0.096],
        [-0.232, -0.04],
        [-0.146, -0.024],
      ],
      -0.019,
      0.019,
      0.004,
      polyColor,
      clothBump,
      [
        [
          [-0.262, -0.036],
          [-0.306, -0.036],
          [-0.306, -0.074],
          [-0.292, -0.074],
        ],
      ],
    ),
  );
  polyParts.push(createChamferedBoxPart(0.033, 0.016, 0.118, 0.006, 0, 0.031, -0.232, polyColor, clothBump));

  for (const z of [-0.196, -0.268]) {
    gunParts.push(createStadiumBar(0.0032, 0.035, 0, 0.03, z, steelColor, 8));
  }

  polyParts.push(createChamferedBoxPart(0.012, 0.012, 0.04, 0.003, 0, -0.033, -0.19, polyColor, clothBump, [0.2, 0, 0]));
  plainParts.push(createChamferedBoxPart(0.037, 0.12, 0.011, 0.004, 0, -0.04, -0.3395, blackColor, 0));
  for (let index = 0; index < 9; index++) {
    plainParts.push(createChamferedBoxPart(0.031, 0.004, 0.003, 0.001, 0, 0.004 - index * 0.011, -0.3455, blackColor, 0));
  }
  for (const side of [-1, 1]) {
    gunParts.push(createStadiumBar(0.0065, 0.003, side * 0.0195, -0.06, -0.318, steelColor, 12));
  }

  // 瞄具
  const sightHeight = GUN_SPEC.sightY;
  const sightWindow = GUN_SPEC.window;
  const lensColor = [0.012, 0.012, 0.013];

  anoParts.push(createChamferedBoxPart(0.03, 0.0092, 0.04, 0.0016, 0, 0.048, 0.021, receiverColor, radialSegments));
  anoParts.push(createChamferedBoxPart(0.0045, 0.0085, 0.034, 0.001, -0.0162, 0.0452, 0.021, receiverColor, radialSegments));

  for (const z of [0.009, 0.033]) {
    gunParts.push(createStadiumBar(0.004, 0.0042, -0.02, 0.0452, z, steelColor, 6));
    gunParts.push(createStadiumBar(0.003, 0.0022, 0.016, 0.0452, z, steelColor, 10));
  }

  const sightHousingProfile = [
    [-0.0192, 0.0525],
    [0.0192, 0.0525],
    [0.0192, 0.0788],
    [0.0138, 0.0842],
    [-0.0138, 0.0842],
    [-0.0192, 0.0788],
  ];
  anoParts.push(
    createExtrudedPanelFromZ(sightHousingProfile, 0.008, 0.034, 0.001, receiverColor, radialSegments, [sightWindow]),
  );
  plainParts.push(
    createExtrudedPanelFromZ(
      sightWindow.map((point) => [point[0] * 1.004, (point[1] - sightHeight) * 1.004 + sightHeight]),
      0.0078,
      0.0342,
      0,
      lensColor,
      0,
      [sightWindow.map((point) => [point[0] * 0.982, (point[1] - sightHeight) * 0.982 + sightHeight])],
    ),
  );

  const sightOuterProfile = [
    [-0.0204, 0.06],
    [-0.0204, 0.0792],
    [-0.0143, 0.0854],
    [0.0143, 0.0854],
    [0.0204, 0.0792],
    [0.0204, 0.06],
    [0.0193, 0.06],
    [0.0193, 0.0788],
    [0.0138, 0.0843],
    [-0.0138, 0.0843],
    [-0.0193, 0.0788],
    [-0.0193, 0.06],
  ];
  anoParts.push(createExtrudedPanelFromZ(sightOuterProfile, 0.029, 0.038, 3e-4, receiverColor, radialSegments));
  gunParts.push(
    revolveProfile(
      [
        [0, -0.006],
        [0.0052, -0.006],
        [0.0058, -0.0054],
        [0.0058, 0.0036],
        [0.0052, 0.0042],
        [0, 0.0042],
      ],
      14,
      gunColor,
      detailSegments,
      0,
      0,
    )
      .rotateY(Math.PI / 2)
      .translate(0.0222, 0.0625, -0.021),
  );

  for (const z of [0.0165, 0.0245]) {
    plainParts.push(createChamferedBoxPart(0.0022, 0.0055, 0.0055, 9e-4, -0.0196, 0.064, z, blackColor, 0));
  }
  for (const z of [0.012, 0.03]) {
    for (const side of [-1, 1]) {
      gunParts.push(createStadiumBar(0.0016, 0.0012, side * 0.0195, 0.0555, z, steelColor, 8));
    }
  }
  plainParts.push(createChamferedBoxPart(0.009, 0.0026, 0.006, 6e-4, 0, 0.058, 0.0115, lensColor));

  for (const [x, y] of [
    [0.0128, 0.0548],
    [-0.0128, 0.0548],
  ]) {
    gunParts.push(
      revolveProfile(
        [
          [0, -6e-4],
          [0.0019, -6e-4],
          [0.0022, -2e-4],
          [0.0022, 7e-4],
          [0, 7e-4],
        ],
        10,
        steelColor,
        0,
        x,
        y,
      )
        .translate(0, 0, -0.008 + 1e-4)
        .rotateY(0),
    );
  }

  gunParts.push(
    revolveProfile(
      [
        [0, -0.001],
        [0.0026, -0.001],
        [0.003, -5e-4],
        [0.003, 0.0012],
        [0, 0.0012],
      ],
      12,
      steelColor,
      0,
      0,
      0,
    )
      .rotateX(Math.PI / 2)
      .translate(0.009, 0.0842, -0.014),
  );
  plainParts.push(createChamferedBoxPart(0.0012, 2e-4, 0.0044, 5e-5, 0.009, 0.0855, 0.014, lensColor));
  plainParts.push(
    createExtrudedPanelFromZ(
      sightWindow,
      0.0304,
      0.0318,
      0,
      lensColor,
      0,
      [sightWindow.map((point) => [point[0] * 0.955, (point[1] - sightHeight) * 0.955 + sightHeight])],
    ),
  );

  for (const [z, direction] of [
    [-0.03, 1],
    [0.372, -1],
  ]) {
    gunParts.push(createChamferedBoxPart(0.021, 0.0075, 0.03, 0.0015, 0, 0.0472, z, gunColor, detailSegments));
    gunParts.push(createChamferedBoxPart(0.0125, 0.004, 0.036, 0.001, 0, 0.0527, z + direction * 0.004, gunColor, detailSegments));
    gunParts.push(createStadiumBar(0.0028, 0.024, 0, 0.0505, z - direction * 0.013, gunColor, 8));
    gunParts.push(createChamferedBoxPart(0.004, 0.006, 0.006, 0.001, direction * 0.0125, 0.0475, z, gunColor, detailSegments));
    gunParts.push(createStadiumBar(0.0042, 0.0045, -0.0125, 0.0475, z + 0.006, steelColor, 8));
  }

  gunParts.push(
    revolveProfile(
      [
        [0.0016, -0.0012],
        [0.0034, -0.0012],
        [0.0038, -8e-4],
        [0.0038, 8e-4],
        [0.0034, 0.0012],
        [0.0016, 0.0012],
        [0.0016, -0.0012],
      ],
      12,
      gunColor,
      detailSegments,
      0,
      0,
    )
      .rotateX(Math.PI / 2)
      .translate(0, 0.0553, 0.016),
  );
  gunParts.push(createStadiumBar(0.0048, 0.005, 0.015, 0.049, -0.036, gunColor, 12, detailSegments));

  for (let index = 0; index < 6; index++) {
    gunParts.push(
      createChamferedBoxPart(
        0.0044,
        0.001,
        0.001,
        3e-4,
        0.015,
        0.049 + Math.sin(index * 1.047) * 0.0046,
        -0.036 + Math.cos(index * 1.047) * 0.0046,
        gunColor,
        detailSegments,
      ),
    );
  }

  anoParts.push(createChamferedBoxPart(0.016, 0.005, 0.02, 0.0012, 0, 0.0355, -0.098, receiverColor, radialSegments));
  gunParts.push(createChamferedBoxPart(0.01, 0.003, 0.008, 8e-4, 0, 0.0392, -0.0985, gunColor, detailSegments));
  for (let index = 0; index < 4; index++) {
    gunParts.push(createChamferedBoxPart(0.0092, 8e-4, 0.001, 3e-4, 0, 0.0409, -0.0958 - index * 0.0018, gunColor, detailSegments));
  }

  const triggerGuardOffsetX = -0.0267;
  const triggerGuardOffsetY = 0.0267;
  gunParts.push(
    revolveProfile(
      [
        [0, 0.308],
        [0.0095, 0.308],
        [0.0108, 0.3095],
        [0.0108, 0.322],
        [0.0118, 0.323],
        [0.0118, 0.378],
        [0.0128, 0.38],
        [0.0142, 0.382],
        [0.0142, 0.404],
        [0.0136, 0.406],
        [0.0142, 0.408],
        [0.0142, 0.412],
        [0.0128, 0.4135],
        [0.0118, 0.4135],
        [0.0112, 0.409],
      ],
      18,
      gunColor,
      detailSegments,
      triggerGuardOffsetX,
      triggerGuardOffsetY,
    ),
  );
  gunParts.push(
    revolveProfile(
      [
        [0.0112, 0.409],
        [0, 0.409],
      ],
      18,
      [0.35, 0.4, 0.45],
      0,
      triggerGuardOffsetX,
      triggerGuardOffsetY,
    ),
  );

  for (let index = 0; index < 5; index++) {
    gunParts.push(
      revolveProfile(
        [
          [0.0118, 0.33 + index * 0.008],
          [0.0124, 0.3305 + index * 0.008],
          [0.0124, 0.3335 + index * 0.008],
          [0.0118, 0.334 + index * 0.008],
        ],
        18,
        gunColor,
        detailSegments,
        triggerGuardOffsetX,
        triggerGuardOffsetY,
      ),
    );
  }

  {
    const trigger = createChamferedBoxPart(0.02, 0.008, 0.04, 0.0012, 0, 0.028, 0.352, gunColor, detailSegments);
    trigger.rotateZ(Math.PI / 4);
    gunParts.push(trigger);
  }
  {
    const triggerPin = createStadiumBar(0.004, 0.006, 0.0135, 0.028, 0.352, steelColor, 8);
    triggerPin.rotateZ(Math.PI / 4);
    gunParts.push(triggerPin);
  }

  plainParts.push(createChamferedBoxPart(0.0185, 0.0065, 0.07, 0.0025, 0, 0.0468, 0.214, blackColor, 0));
  for (let index = 0; index < 6; index++) {
    plainParts.push(createChamferedBoxPart(0.014, 0.0012, 0.004, 5e-4, 0, 0.0503, 0.192 + index * 0.009, blackColor, 0));
  }

  const gasTube = tubeGeometryAlongCurve(
    [
      [triggerGuardOffsetX, triggerGuardOffsetY, -0.308],
      [triggerGuardOffsetX - 0.001, triggerGuardOffsetY + 0.002, -0.296],
      [-0.0265, 0.0235, -0.284],
      [-0.0255, 0.0215, -0.272],
      [-0.0235, 0.027, -0.262],
      [-0.016, 0.04, -0.256],
      [-0.007, 0.0465, -0.252],
      [-0.002, 0.047, -0.247],
    ],
    0.0018,
    6,
  );
  applyVertexNoise(gasTube, blackColor, 0);
  plainParts.push(gasTube);

  for (const position of [
    [-0.0262, 0.0228, 0.28],
    [-0.0242, 0.0255, 0.265],
  ]) {
    const gasBlock = createChamferedBoxPart(0.0065, 0.0026, 0.0035, 8e-4, 0, 0, 0, [0.03, 0.03, 0.03], 0);
    gasBlock.rotateZ(Math.PI / 4);
    gasBlock.translate(position[0], position[1], -position[2]);
    plainParts.push(gasBlock);
  }

  boltParts.push(
    revolveProfile(
      [
        [0, -0.058],
        [0.0118, -0.058],
        [0.0124, -0.057],
        [0.0124, -0.01],
        [0.0116, -0.008],
        [0.0116, -0.002],
        [0.0124, 0],
        [0.0124, 0.046],
        [0.0105, 0.048],
        [0.0105, 0.056],
        [0.0062, 0.056],
        [0.0062, 0.06],
        [0, 0.06],
      ],
      16,
      [7, 7, 7.2],
      0,
      0,
      0.001,
    ),
  );
  for (let index = 0; index < 5; index++) {
    boltParts.push(
      createChamferedBoxPart(
        0.0015,
        0.008,
        0.003,
        5e-4,
        0.0122,
        0.001,
        0.01 + index * 0.007,
        [1.2, 1.2, 1.2],
        0,
      ),
    );
  }
  boltParts.push(createChamferedBoxPart(0.012, 0.0055, 0.014, 0.0015, -0.0165, 0.007, 0.078, gunColor, detailSegments));
  {
    const chargingHandle = revolveProfile(
      [
        [0, -0.009],
        [0.0045, -0.009],
        [0.0056, -0.0078],
        [0.0056, -0.003],
        [0.0048, -0.002],
        [0.0048, 0.002],
        [0.0056, 0.003],
        [0.0056, 0.0078],
        [0.0045, 0.009],
        [0, 0.009],
      ],
      12,
      gunColor,
      detailSegments,
    );
    chargingHandle.rotateY(Math.PI / 2);
    chargingHandle.translate(-0.031, 0.007, -0.078);
    boltParts.push(chargingHandle);
  }

  // 弹匣
  const magazineCurveCenter = (z) => 1.5 * Math.pow(Math.max(0, z - 0.07), 2);
  const magazineCurveSlope = (z) => 3 * Math.max(0, z - 0.07);
  const magColor = [1, 1, 1];
  const magazineOutline = [];
  const magazineLength = 0.212;
  const magazineSteps = 12;

  for (let step = 0; step <= magazineSteps; step++) {
    const z = -0.004 + ((magazineLength + 0.004) * step) / magazineSteps;
    magazineOutline.push([magazineCurveCenter(z) + 0.0298, -z]);
  }
  for (let step = magazineSteps; step >= 0; step--) {
    const z = -0.004 + ((magazineLength + 0.004) * step) / magazineSteps;
    magazineOutline.push([magazineCurveCenter(z) - 0.0298, -z]);
  }

  magParts.push(createExtrudedPanelFromX(magazineOutline, -0.0113, 0.0113, 0.002, magColor, 0.25));
  for (let index = 0; index < 8; index++) {
    const z = 0.082 + index * 0.0155;
    magParts.push(
      createChamferedBoxPart(
        0.0246,
        0.0058,
        0.05,
        0.0016,
        0,
        -z,
        magazineCurveCenter(z),
        magColor,
        0.3,
        [Math.atan(magazineCurveSlope(z)), 0, 0],
      ),
    );
  }
  for (let index = 0; index < 10; index++) {
    const z = 0.078 + index * 0.013;
    magParts.push(
      createChamferedBoxPart(
        0.012,
        0.011,
        0.004,
        0.001,
        0,
        -z,
        magazineCurveCenter(z) + 0.0302,
        magColor,
        0.3,
        [Math.atan(magazineCurveSlope(z)), 0, 0],
      ),
    );
  }
  magParts.push(
    createChamferedBoxPart(
      0.027,
      0.009,
      0.068,
      0.003,
      0,
      -magazineLength - 0.003,
      magazineCurveCenter(magazineLength) + 0.001,
      magColor,
      0.3,
      [Math.atan(magazineCurveSlope(magazineLength)), 0, 0],
    ),
  );
  magParts.push(
    createChamferedBoxPart(
      0.01,
      0.004,
      0.012,
      0.001,
      0,
      -magazineLength - 0.008,
      magazineCurveCenter(magazineLength) - 0.01,
      [0.6, 0.6, 0.6],
      0,
      [Math.atan(magazineCurveSlope(magazineLength)), 0, 0],
    ),
  );
  magParts.push(createChamferedBoxPart(0.003, 0.006, 0.04, 0.001, -0.0085, 0.0045, 0.004, magColor, 0.3));
  magParts.push(createChamferedBoxPart(0.003, 0.006, 0.04, 0.001, 0.0085, 0.0045, 0.004, magColor, 0.3));

  // 子弹
  const bulletColor = [1.25, 0.72, 0.5];
  roundParts.push(
    revolveProfile(
      [
        [0, -0.02],
        [0.004, -0.02],
        [0.0047, -0.019],
        [0.0047, 0.01],
        [0.0034, 0.014],
        [0.0034, 0.018],
      ],
      12,
      [1, 1, 1],
      0,
      0.002,
      0.0062,
    ),
  );
  roundParts.push(
    revolveProfile(
      [
        [0.003, 0.018],
        [0.0029, 0.024],
        [0.0022, 0.03],
        [0.001, 0.0345],
        [0, 0.0352],
      ],
      12,
      bulletColor,
      0,
      0.002,
      0.0062,
    ),
  );
  roundParts.push(
    revolveProfile(
      [
        [0, -0.02],
        [0.004, -0.02],
        [0.0047, -0.019],
        [0.0047, 0.01],
      ],
      10,
      [0.8, 0.8, 0.8],
      0,
      -0.003,
      5e-4,
    ),
  );

  const geometries = {
    ano: mergeGeometryList(anoParts),
    gun: mergeGeometryList(gunParts),
    poly: mergeGeometryList(polyParts),
    plain: mergeGeometryList(plainParts),
    bolt: mergeGeometryList(boltParts),
    mag: mergeGeometryList(magParts),
    round: mergeGeometryList(roundParts),
  };

  for (const key of ["ano", "gun", "poly", "plain", "bolt"]) {
    const position = geometries[key].attributes.position;
    for (let index = 0; index < position.count; index++) {
      if (position.getZ(index) > -0.1002 && position.getY(index) < 0.0341) {
        position.setX(index, position.getX(index) * GUN_SPEC.squeeze);
      }
    }
  }
  for (const key in geometries) geometries[key].computeBoundingSphere();

  return geometries;
}

/** 几何体三角形数量。 */
const triangleCount = (geometry) => (geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3;

// ---------------------------------------------------------------------------
// 手套/手臂几何：环形网格、参数化面片与手指
// ---------------------------------------------------------------------------

const GLOVE_PRIMARY = [31, 21.5, 12.5];
const GLOVE_PAD = [5.6, 5.3, 5];
const GLOVE_GUARD = [3.2, 3.1, 3];
const GLOVE_FINGERTIP = [12.5, 10, 7.6];
const GLOVE_BASE = [16, 11, 6.6];
const GLOVE_EDGE = [3, 2.6, 2.2];
const GLOVE_STITCH = [36, 27, 16];
const SLEEVE_FABRIC = [20, 14, 8.4];
const SLEEVE_PANEL = [4.8, 4.5, 4.2];
const GLOVE_PULL_TAB = [30, 9.5, 2.2];
const SLEEVE_END = [5, 6.9, 9];
const GLOVE_STRAP_EDGE = [30, 9.5, 2.2];
const GLOVE_STRAP = [26, 26, 25];

const scratchVector = new Vector3();
const HAND_FORWARD = new Vector3(0, 0, -1);

/** 平滑阶跃，用于动画曲线。 */
const smoothStep = (edge0, edge1, value) => {
  const blend = clamp01((value - edge0) / (edge1 - edge0));
  return blend * blend * (3 - 2 * blend);
};

/** 保留符号的幂函数。 */
const signedPower = (value, exponent) => Math.sign(value) * Math.pow(Math.abs(value), exponent);

/** 确定性一维哈希。 */
const hash01 = (value) => {
  const result = Math.sin(value * 127.1 + 311.7) * 43758.5453;
  return result - Math.floor(result);
};

/** 按环组织顶点与颜色的网格构建器。 */
class RingMeshBuilder {
  constructor(segments) {
    this.segmentCount = segments;
    this.positions = [];
    this.colors = [];
    this.weldRings = [];
  }

  pushVertex(point, color, shade = 1) {
    this.positions.push(point.x, point.y, point.z);
    this.colors.push(color[0] * shade, color[1] * shade, color[2] * shade);
  }

  ringCount() {
    return this.positions.length / 3 / this.segmentCount;
  }

  markCollapse() {
    this.weldRings.push(this.ringCount() - 1);
  }

  buildGeometry(flip = false) {
    const segments = this.segmentCount;
    const rings = this.ringCount();
    const indices = [];

    for (let ring = 0; ring < rings - 1; ring++) {
      for (let segment = 0; segment < segments; segment++) {
        const current = ring * segments + segment;
        const next = ring * segments + ((segment + 1) % segments);
        const currentNextRing = current + segments;
        const nextNextRing = next + segments;
        if (flip) indices.push(current, next, currentNextRing, next, nextNextRing, currentNextRing);
        else indices.push(current, currentNextRing, next, next, currentNextRing, nextNextRing);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setAttribute(
      "uv",
      new THREE.Float32BufferAttribute(new Float32Array((this.positions.length / 3) * 2), 2),
    );
    geometry.setIndex(indices);
    geometry.computeVertexNormals();

    const normal = geometry.attributes.normal;
    for (const weldRing of this.weldRings) {
      let sumX = 0;
      let sumY = 0;
      let sumZ = 0;
      for (let segment = 0; segment < segments; segment++) {
        sumX += normal.getX(weldRing * segments + segment);
        sumY += normal.getY(weldRing * segments + segment);
        sumZ += normal.getZ(weldRing * segments + segment);
      }
      const length = Math.hypot(sumX, sumY, sumZ) || 1;
      for (let segment = 0; segment < segments; segment++) {
        normal.setXYZ(weldRing * segments + segment, sumX / length, sumY / length, sumZ / length);
      }
    }

    return geometry;
  }
}

/** 用两个参数方向的采样点构造参数化网格。 */
function buildSurfaceGrid(uValues, vValues, sample) {
  const positions = [];
  const colors = [];
  const indices = [];
  const uCount = uValues.length;
  const vCount = vValues.length;

  for (let vIndex = 0; vIndex < vCount; vIndex++) {
    for (let uIndex = 0; uIndex < uCount; uIndex++) {
      const color = sample(uValues[uIndex], vValues[vIndex], scratchVector);
      positions.push(scratchVector.x, scratchVector.y, scratchVector.z);
      colors.push(color[0], color[1], color[2]);
    }
  }

  for (let vIndex = 0; vIndex < vCount - 1; vIndex++) {
    for (let uIndex = 0; uIndex < uCount - 1; uIndex++) {
      const current = vIndex * uCount + uIndex;
      const right = current + 1;
      const below = current + uCount;
      const diagonal = below + 1;
      indices.push(current, right, below, right, diagonal, below);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array((positions.length / 3) * 2), 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

const GRID_STEPS = [-1, -0.9, -0.5, 0, 0.5, 0.9, 1];

/** 边缘处的明暗/厚度衰减。 */
const edgeShade = (value) => (Math.abs(value) > 0.95 ? -1 : Math.abs(value) > 0.8 ? 0.82 : 1);

/** 沿参数化表面生成一条织物带（手套的护条、缝线、拉环等）。 */
function buildFabricStrip(
  centerX,
  centerY,
  halfWidthX,
  halfHeightY,
  thickness,
  color,
  heightFunction,
  orientationFunction = null,
  flip = false,
  uSamples = GRID_STEPS,
  vSamples = GRID_STEPS,
) {
  return buildSurfaceGrid(uSamples, vSamples, (u, v, point) => {
    const x = centerX + u * halfWidthX;
    const y = centerY + (flip ? v : -v) * halfHeightY;
    const edge = Math.min(edgeShade(u), edgeShade(v));
    const height = heightFunction(x, y) + (edge < 0 ? -0.0022 : thickness * edge);
    point.set(x, flip ? -height : height, y);
    if (orientationFunction) orientationFunction(point);

    const baseColor = typeof color === "function" ? color(u, v) : color;
    const shade = edge < 0 ? 0.5 : edge < 1 ? 0.8 : 1;
    return [baseColor[0] * shade, baseColor[1] * shade, baseColor[2] * shade];
  });
}

const FINGER_SPECS = [
  {
    base: [-0.031, 0, -0.094],
    len: [0.044, 0.026, 0.022],
    rad: [0.0096, 0.009, 0.0083, 0.0076],
  },
  {
    base: [-0.0105, 0.001, -0.099],
    len: [0.049, 0.03, 0.023],
    rad: [0.0097, 0.0091, 0.0084, 0.0077],
  },
  {
    base: [0.0105, 0, -0.095],
    len: [0.045, 0.028, 0.022],
    rad: [0.0094, 0.0088, 0.0081, 0.0074],
  },
  {
    base: [0.03, -0.002, -0.086],
    len: [0.035, 0.021, 0.02],
    rad: [0.0084, 0.0078, 0.0072, 0.0066],
  },
];

const RING_ANGLES = [12, 34, 44, 68, 90, 112, 136, 146, 168, 192, 220, 245, 270, 295, 320, 348].map(
  (degrees) => (degrees * Math.PI) / 180,
);
const RING_SEGMENT_COUNT = RING_ANGLES.length;
const PAD_OFFSET = 0.0012;
const STRIP_T_VALUES = [0.14, 0.22, 0.27, 0.73, 0.78, 0.88];
const DEFAULT_BUMP = [0.1, 0.17, 0.1];

/** 根据关节朝向与半径生成手指管状几何。 */
function buildFingerGeometry(spec) {
  const builder = new RingMeshBuilder(RING_SEGMENT_COUNT);
  const { base, qs: orientations, len: lengths, rad: radii } = spec;
  const pads = spec.pads || [1, 1, 0];
  const patchJoint = spec.patchJ ?? 1;
  const bump = spec.bump || DEFAULT_BUMP;
  const tipWidth = spec.tipW || 1;
  const tipHeight = spec.tipH || 1;
  const joints = [];
  const directions = [];
  const cursor = base.clone();

  for (let segment = 0; segment < 3; segment++) {
    joints.push(cursor.clone());
    directions.push(HAND_FORWARD.clone().applyQuaternion(orientations[segment + 1]));
    cursor.addScaledVector(directions[segment], lengths[segment]);
  }

  const rootDirection = HAND_FORWARD.clone().applyQuaternion(orientations[0]);
  const directionAt = (segment) => (segment ? directions[segment - 1] : rootDirection);
  const bisectors = [0, 1, 2].map((segment) =>
    new Vector3().addVectors(directionAt(segment), directions[segment]).normalize(),
  );
  const projection = (point, segment) =>
    (point.x - joints[segment].x) * bisectors[segment].x +
    (point.y - joints[segment].y) * bisectors[segment].y +
    (point.z - joints[segment].z) * bisectors[segment].z;
  const pushBack = (point, segment) => {
    const amount = projection(point, segment);
    if (amount > 0) {
      point.addScaledVector(directionAt(segment), -amount / directionAt(segment).dot(bisectors[segment]));
    }
  };
  const pushForward = (point, segment) => {
    const amount = projection(point, segment);
    if (amount < 0) {
      point.addScaledVector(directions[segment], -amount / directions[segment].dot(bisectors[segment]));
    }
  };

  const localPoint = new Vector3();
  const blendedOrientation = new Quaternion();

  const emitRing = (orientation, center, radius, options) => {
    const dorsalScale = options.kD || 1;
    const palmarScale = options.kP || 1;
    const ambient = options.ao || 1;

    for (let ring = 0; ring < RING_SEGMENT_COUNT; ring++) {
      const cos = Math.cos(RING_ANGLES[ring]);
      const sin = Math.sin(RING_ANGLES[ring]);
      const upper = ring >= 1 && ring <= 7;
      const core = ring >= 2 && ring <= 6;
      let x = radius * cos;
      let y =
        sin > 0
          ? radius * 0.96 * sin * (core ? dorsalScale : 1 + (dorsalScale - 1) * 0.4)
          : radius * 0.98 * sin * palmarScale;

      if (options.pad && core) {
        x += cos * PAD_OFFSET;
        y += sin * PAD_OFFSET;
      }
      x *= options.wx || 1;
      y *= options.wy || 1;

      localPoint.set(x, y, 0).applyQuaternion(orientation).add(center);
      if (options.a >= 0) pushBack(localPoint, options.a);
      if (options.b >= 0) pushForward(localPoint, options.b);

      let ringColor = upper ? GLOVE_PRIMARY : ring >= 10 && ring <= 14 ? GLOVE_FINGERTIP : GLOVE_BASE;
      let shade = ambient;

      if (options.pad && core) ringColor = GLOVE_PAD;
      else if (options.patch && core) {
        ringColor = GLOVE_BASE;
        shade *= 0.9;
      }
      if ((options.pad && upper && !core) || (options.edge && upper)) ringColor = GLOVE_EDGE;
      if (options.saddle && ring >= 8) {
        ringColor = GLOVE_FINGERTIP;
        shade *= 0.9;
      }
      if (options.stitch && upper) {
        ringColor = GLOVE_STITCH;
        shade *= 0.8;
      }
      if (ring === 0 || ring === 8 || ring === 9 || ring === 15) shade *= 0.72;
      if (ring >= 9) shade *= options.aoP || 1;

      builder.pushVertex(localPoint, ringColor, shade);
    }
  };

  emitRing(
    orientations[0],
    scratchVector.copy(joints[0]).addScaledVector(rootDirection, -(spec.rootBack || 0.012) - 0.002),
    1e-5,
    { a: 0, b: -1, ao: spec.rootAo || 0.5 },
  );
  builder.markCollapse();
  emitRing(
    orientations[0],
    scratchVector.copy(joints[0]).addScaledVector(rootDirection, -(spec.rootBack || 0.012)),
    radii[0] * (spec.rootK || 1),
    { a: 0, b: -1, ao: spec.rootAo || 0.5, saddle: spec.saddle },
  );

  for (let segment = 0; segment < 3; segment++) {
    for (let sub = 0; sub < 4; sub++) {
      const weight = sub / 3;
      blendedOrientation.slerpQuaternions(orientations[segment], orientations[segment + 1], weight);
      emitRing(
        blendedOrientation,
        scratchVector
          .copy(joints[segment])
          .addScaledVector(sub < 2 ? directionAt(segment) : directions[segment], (sub - 1.5) * 4e-4),
        radii[segment],
        {
          a: weight < 0.5 ? segment : -1,
          b: weight < 0.5 ? -1 : segment,
          kD: 1 + bump[segment] * (sub === 0 || sub === 3 ? 0.55 : 1),
          patch: segment === patchJoint,
          saddle: spec.saddle && segment < 2,
          wx: segment === 2 ? 1 + (tipWidth - 1) * 0.5 : 1,
          wy: segment === 2 ? 1 + (tipHeight - 1) * 0.5 : 1,
          ao: segment === 0 && !spec.rootAo ? 0.62 + 0.1 * sub : 1,
          aoP: sub === 1 || sub === 2 ? 0.55 : 0.8,
        },
      );
    }

    if (segment < 2) {
      for (let stripIndex = 0; stripIndex < STRIP_T_VALUES.length; stripIndex++) {
        const stripPosition = STRIP_T_VALUES[stripIndex];
        const radius =
          (radii[segment] + (radii[segment + 1] - radii[segment]) * stripPosition) *
          (1 - 0.06 * Math.sin(Math.PI * stripPosition));
        emitRing(
          orientations[segment + 1],
          scratchVector
            .copy(joints[segment])
            .addScaledVector(directions[segment], lengths[segment] * stripPosition),
          radius,
          {
            a: segment + 1,
            b: segment,
            pad: pads[segment] && (stripIndex === 2 || stripIndex === 3),
            edge: pads[segment] && (stripIndex === 1 || stripIndex === 4),
            saddle: spec.saddle && segment === 0,
            ao: segment === 0 && !spec.rootAo ? 0.86 + 0.14 * smoothStep(0, 0.5, stripPosition) : 1,
          },
        );
      }
    } else {
      const tipRadius = radii[3];
      const tipStart = lengths[2] - tipRadius;
      emitRing(
        orientations[3],
        scratchVector.copy(joints[2]).addScaledVector(directions[2], lengths[2] * 0.2),
        radii[2] * 0.97,
        { a: -1, b: 2, stitch: 1, wx: tipWidth, wy: tipHeight },
      );
      emitRing(
        orientations[3],
        scratchVector.copy(joints[2]).addScaledVector(directions[2], lengths[2] * 0.42),
        (radii[2] + tipRadius) * 0.5,
        { a: -1, b: 2, kP: 1.08, wx: tipWidth, wy: tipHeight },
      );
      for (const angle of [0, 0.6, 1.05, 1.36]) {
        emitRing(
          orientations[3],
          scratchVector
            .copy(joints[2])
            .addScaledVector(directions[2], tipStart + tipRadius * 1.08 * Math.sin(angle)),
          tipRadius * Math.cos(angle),
          { a: -1, b: -1, kP: 1.06, wx: tipWidth, wy: tipHeight },
        );
      }
      emitRing(
        orientations[3],
        scratchVector.copy(joints[2]).addScaledVector(directions[2], tipStart + tipRadius * 1.08),
        1e-5,
        { a: -1, b: -1 },
      );
      builder.markCollapse();
    }
  }

  return builder.buildGeometry();
}

const yawQuaternion = (angle) => new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), angle);
const pitchQuaternion = (angle) => new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), angle);

/** 用一组关节角度构造手指。 */
function buildFingerFromPose(spec, pose) {
  const orientations = [yawQuaternion(pose[3] || 0)];
  for (let index = 0; index < 3; index++) {
    orientations.push(orientations[index].clone().multiply(pitchQuaternion(-pose[index])));
  }
  return buildFingerGeometry({
    base: new Vector3(spec.base[0], spec.base[1], spec.base[2]),
    qs: orientations,
    len: spec.len,
    rad: spec.rad,
  });
}

/** 由前向轴与上方向构造朝向四元数。 */
function lookRotation(direction, up) {
  const forward = direction.clone().negate();
  const right = new Vector3().crossVectors(up, forward);
  if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
  right.normalize();
  const orthogonalUp = new Vector3().crossVectors(forward, right);
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(right, orthogonalUp, forward));
}

/** 由三节指骨方向构造拇指。 */
function buildThumbGeometry(thumbDirections) {
  const normalized = thumbDirections.map((direction) => new Vector3(direction[0], direction[1], direction[2]).normalize());
  const upHint = new Vector3(-0.72, 0.69, 0);
  const orientations = [];
  const spread = normalized[2].clone().sub(normalized[0]);
  if (spread.length() > 0.12) {
    upHint.multiplyScalar(0.25).addScaledVector(spread.normalize(), -1);
  }

  for (let index = 0; index < 3; index++) {
    orientations.push(lookRotation(normalized[index], upHint));
  }
  orientations.unshift(orientations[0].clone());

  return buildFingerGeometry({
    base: new Vector3(-0.028, -0.007, -0.014),
    qs: orientations,
    len: [0.044, 0.031, 0.026],
    rad: [0.0165, 0.0118, 0.011, 0.01],
    pads: [0, 1, 0],
    patchJ: 2,
    bump: [0, 0.2, 0.2],
    tipW: 1.12,
    tipH: 0.86,
    saddle: 1,
    rootBack: 0.01,
    rootK: 0.72,
    rootAo: 0.9,
  });
}

// ---------------------------------------------------------------------------
// 手掌与手腕
// ---------------------------------------------------------------------------

const PALM_DEPTH = 0.006;
const palmCenterZ = (along) => -0.0975 + 0.0125 * Math.pow((along + 0.008) / 0.04, 2);
const palmBackZ = (along) => palmCenterZ(along) + 0.006;
const palmHalfWidth = (along) => 0.029 + 0.014 * smoothStep(0.05, 0.85, along);
const palmHalfHeight = (along) => 0.0185 - 0.0065 * smoothStep(0.1, 1, along);
const palmBottomHalfHeight = (along) =>
  0.0185 + 0.003 * Math.sin(Math.PI * clamp01(along * 1.6)) - 0.0055 * smoothStep(0.3, 1, along);

/** 手掌上表面在 (x, z) 处的高度。 */
function palmTopSurfaceY(x, z) {
  const along = clamp01((PALM_DEPTH - z) / (PALM_DEPTH - palmBackZ(x)));
  const normalized = Math.min(0.999, Math.abs(x / palmHalfWidth(along)));
  return palmHalfHeight(along) * Math.pow(1 - Math.pow(normalized, 2.5), 0.4);
}

/** 手掌下表面在 (x, z) 处的高度。 */
function palmBottomSurfaceY(x, z) {
  const along = clamp01((PALM_DEPTH - z) / (PALM_DEPTH - palmBackZ(x)));
  const halfWidth = palmHalfWidth(along);
  const normalized = Math.min(0.999, Math.abs(x / halfWidth));
  return (
    palmBottomHalfHeight(along) *
    Math.pow(1 - Math.pow(normalized, 2.5), 0.4) *
    (1 + 0.14 * Math.max(0, x / halfWidth) * Math.sin(Math.PI * along))
  );
}

/** 手掌截面环。 */
function buildPalmGeometry() {
  const builder = new RingMeshBuilder(24);
  const point = new Vector3();
  const sections = [
    [0, 0, 1, 1],
    [0.1, 0, 1, 1],
    [0.22, 0, 1, 1],
    [0.36, 0, 1, 1],
    [0.5, 0, 1, 1],
    [0.64, 0, 1, 1],
    [0.77, 0, 1, 1],
    [0.89, 0, 1, 1],
    [1, 0, 1, 1],
    [1, -0.005, 0.8, 1],
    [1, -0.009, 0.45, 0.985],
    [1, -0.0105, 0.04, 0.97],
  ];

  for (const [along, offset, verticalScale, widthScale] of sections) {
    const halfWidth = palmHalfWidth(along) * widthScale;
    const topHeight = palmHalfHeight(along) * verticalScale;
    const bottomHeight = palmBottomHalfHeight(along) * verticalScale;

    for (let segment = 0; segment < 24; segment++) {
      const angle = ((segment + 0.5) / 24) * Math.PI * 2;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const x = halfWidth * signedPower(cos, 0.8);
      const y =
        sin >= 0
          ? topHeight * signedPower(sin, 0.8)
          : bottomHeight * signedPower(sin, 0.8) * (1 + 0.14 * Math.max(0, x / halfWidth) * Math.sin(Math.PI * along));

      point.set(x, y, PALM_DEPTH + (palmBackZ(x) - PALM_DEPTH) * along + offset);

      let color = sin > 0.3 ? GLOVE_PRIMARY : sin < -0.3 ? GLOVE_FINGERTIP : GLOVE_BASE;
      let shade = 1;
      if (along === 0.1 && sin > 0.3) {
        color = GLOVE_STITCH;
        shade = 0.75;
      }
      if (offset < 0) {
        color = GLOVE_BASE;
        shade = 0.7 + offset * 30;
      }
      if (sin < -0.3) shade *= 0.82 + 0.18 * Math.abs(cos);

      builder.pushVertex(point, color, shade);
    }
  }

  return builder.buildGeometry();
}

/** 拇指与食指之间的蹼。 */
function buildWebGeometry(direction) {
  const builder = new RingMeshBuilder(12);
  const point = new Vector3();
  const start = new Vector3();
  const end = new Vector3();
  const axis = new Vector3();
  const binormal = new Vector3();
  const side = new Vector3(direction.x, direction.y, direction.z - 1).normalize();
  const samples = [-0.12, 0, 0.2, 0.4, 0.6, 0.78, 0.9];

  for (let sampleIndex = 0; sampleIndex < samples.length; sampleIndex++) {
    const along = samples[sampleIndex];
    const cap = sampleIndex === 0 || sampleIndex === samples.length - 1;

    start.set(-0.028, -0.007, -0.014).addScaledVector(direction, 0.044 * along);
    end.set(-0.03, -0.003, -0.022 - 0.06 * along);
    axis.subVectors(start, end);

    const halfLength = axis.length() * 0.5 + 0.005;
    axis.normalize();
    binormal.crossVectors(axis, side).normalize();

    const halfThickness = cap ? 1e-5 : 0.0085 * (1 - 0.55 * along);
    const halfHeight = cap ? 1e-5 : halfLength * (1 - 0.3 * along * along);

    for (let segment = 0; segment < 12; segment++) {
      const angle = ((segment + 0.5) / 12) * Math.PI * 2;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      point
        .copy(start)
        .add(end)
        .multiplyScalar(0.5)
        .addScaledVector(axis, cos * halfHeight)
        .addScaledVector(binormal, sin * halfThickness);

      const underside = binormal.y * sin < 0;
      builder.pushVertex(point, underside ? GLOVE_FINGERTIP : GLOVE_PRIMARY, underside ? 0.85 : 0.92);
    }

    if (cap) builder.markCollapse();
  }

  const geometry = builder.buildGeometry();
  const position = geometry.attributes.position;
  const indices = geometry.index.array;
  let winding = 0;

  for (let index = 0; index < indices.length; index += 3) {
    start.fromBufferAttribute(position, indices[index]);
    end.fromBufferAttribute(position, indices[index + 1]);
    point.fromBufferAttribute(position, indices[index + 2]);
    winding += start.dot(end.cross(point));
  }

  if (winding < 0) {
    for (let index = 0; index < indices.length; index += 3) {
      const swap = indices[index + 1];
      indices[index + 1] = indices[index + 2];
      indices[index + 2] = swap;
    }
    geometry.computeVertexNormals();
  }

  return geometry;
}

/** 沿 X 轴镜像几何体并翻转三角形绕序。 */
function mirrorGeometryX(geometry) {
  geometry.scale(-1, 1, 1);
  if (!geometry.index) {
    const count = geometry.attributes.position.count;
    const indices = new Uint32Array(count);
    for (let index = 0; index < count; index++) indices[index] = index;
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  }

  const indices = geometry.index.array;
  for (let index = 0; index < indices.length; index += 3) {
    const swap = indices[index + 1];
    indices[index + 1] = indices[index + 2];
    indices[index + 2] = swap;
  }
  return geometry;
}

/** 构造一只手（手掌、护条、四指、拇指、袖口）。 */
function buildHandGeometry(options) {
  const parts = [];
  const debugParts = options.debugParts || null;
  const addPart = (name, geometry) => {
    parts.push(geometry);
    if (debugParts) debugParts.push([name, geometry]);
    return geometry;
  };

  addPart("palm", buildPalmGeometry());

  {
    const uSamples = [];
    for (let index = 0; index <= 30; index++) uSamples.push(-1 + index / 15);

    addPart(
      "guard",
      buildSurfaceGrid(uSamples, [-1, -0.9, -0.5, 0, 0.5, 0.9, 1], (u, v, point) => {
        const x = -5e-4 + u * 0.0405;
        const z = palmCenterZ(x) + 0.0045 - v * 0.011;
        const edge = Math.min(edgeShade(u), edgeShade(v));
        let bump = 0;

        for (let finger = 0; finger < 4; finger++) {
          const distance = (x - FINGER_SPECS[finger].base[0]) / 0.0058;
          bump += (finger === 3 ? 0.8 : 1) * Math.exp(-distance * distance);
        }
        bump = Math.min(1, bump) * (1 - 0.55 * v * v);

        point.set(
          x,
          palmTopSurfaceY(x, z) +
            (edge < 0 ? (v > 0.95 ? -0.008 : -0.003) : (0.0016 + 0.006 * bump) * edge),
          z,
        );

        const shade = edge < 0 ? 0.6 : 0.85 + 1.3 * bump;
        return [GLOVE_GUARD[0] * shade, GLOVE_GUARD[1] * shade, GLOVE_GUARD[2] * shade];
      }),
    );
  }

  for (let finger = 0; finger < 3; finger++) {
    addPart(
      "bar",
      buildFabricStrip(0.001, -0.034 - finger * 0.015, 0.023 + finger * 0.0025, 0.0052, 0.0019, GLOVE_PAD, palmTopSurfaceY),
    );
  }

  addPart(
    "seam",
    buildFabricStrip(
      0,
      -0.0225,
      0.027,
      0.0013,
      9e-4,
      GLOVE_STITCH.map((channel) => channel * 0.8),
      palmTopSurfaceY,
      null,
      false,
      GRID_STEPS,
      [-1, 0, 1].map((value) => value * 0.9),
    ),
  );
  addPart("heelPad", buildFabricStrip(0.013, -0.03, 0.0135, 0.017, 0.0017, GLOVE_PAD, palmBottomSurfaceY, null, true));

  const indexGeometries = [];
  for (let finger = 0; finger < 4; finger++) {
    if (finger === 0 && options.indexPoses) {
      for (const pose of options.indexPoses) indexGeometries.push(buildFingerFromPose(FINGER_SPECS[0], pose));
      continue;
    }
    addPart(`finger${finger}`, buildFingerFromPose(FINGER_SPECS[finger], options.fingers[finger]));
  }

  addPart("thumb", buildThumbGeometry(options.thumb));
  addPart(
    "web",
    buildWebGeometry(new Vector3(options.thumb[0][0], options.thumb[0][1], options.thumb[0][2]).normalize()),
  );

  const forearmDirection = new Vector3(options.forearm[0], options.forearm[1], options.forearm[2]).normalize();
  const sleeveReach = options.sleeve || 0.36;
  const sleevePivot = 0.022;
  const forearmQuaternion = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), forearmDirection);
  const identityQuaternion = new Quaternion();
  const sleeveRotation = new Quaternion();
  const bendAtWrist = (point) => {
    sleeveRotation.slerpQuaternions(identityQuaternion, forearmQuaternion, smoothStep(0.002, 0.042, point.z));
    point.z -= sleevePivot;
    point.applyQuaternion(sleeveRotation);
    point.z += sleevePivot;
    return point;
  };

  {
    const builder = new RingMeshBuilder(24);
    const point = new Vector3();
    const cuffSections = [
      [-0.0085, -0.0015, SLEEVE_PANEL, 0.6],
      [-0.009, 0.0022, SLEEVE_PANEL, 1.3],
      [-0.006, 0.0026, SLEEVE_PANEL, 1.3],
      [-0.0052, 0.002, SLEEVE_FABRIC, 0.75],
      [0.004, 0.0014, SLEEVE_FABRIC, 1],
      [0.011, 0.0016, SLEEVE_FABRIC, 0.7],
      [0.0122, 0.003, SLEEVE_PANEL, 1.2],
      [0.0305, 0.0032, SLEEVE_PANEL, 1.2],
      [0.0317, 0.0018, SLEEVE_FABRIC, 0.7],
      [0.04, 0.002, SLEEVE_FABRIC, 1],
      [0.054, 0.0024, SLEEVE_FABRIC, 1],
      [0.058, 0.0026, GLOVE_STITCH, 0.7],
      [0.058, -0.004, SLEEVE_FABRIC, 0.4],
    ];

    for (const [z, offset, color, shade] of cuffSections) {
      for (let segment = 0; segment < 24; segment++) {
        const angle = ((segment + 0.5) / 24) * Math.PI * 2;
        const sin = Math.sin(angle);
        builder.pushVertex(
          bendAtWrist(
            point.set(
              (0.0296 + offset) * signedPower(Math.cos(angle), 0.8),
              (sin >= 0 ? 0.0185 + offset : 0.0204 + offset) * signedPower(sin, 0.8),
              z,
            ),
          ),
          color,
          shade,
        );
      }
    }
    addPart("cuff", builder.buildGeometry(true));
  }

  addPart(
    "strapTab",
    buildFabricStrip(
      0.009,
      0.0215,
      0.0135,
      0.0076,
      0.0017,
      (u) => (u > 0.55 ? GLOVE_STITCH.map((channel) => channel * 0.75) : [9, 9, 9.6]),
      (x) => 0.0217 * Math.pow(1 - Math.pow(Math.min(0.999, Math.abs(x / 0.0328)), 2.5), 0.4),
      bendAtWrist,
    ),
  );
  addPart(
    "pullTab",
    buildFabricStrip(0.003, 0.004, 0.0065, 0.0115, 0.0022, GLOVE_PULL_TAB, () => 0.022, bendAtWrist, true),
  );

  {
    const angles = [];
    for (let step = 0; step < 24; step++) {
      angles.push(step * 15);
      if (step === 4 || step === 16) angles.push(step * 15 + 11.5);
      if (step === 5 || step === 17) angles.push(step * 15 + 3.5);
    }
    angles.sort((a, b) => a - b);

    const angleCount = angles.length;
    const seamAngleIndex = angles.indexOf(75);
    const strapAngleIndex = angles.indexOf(255);
    const builder = new RingMeshBuilder(angleCount);
    const point = new Vector3();
    const sleeveLength = 0.04 + sleeveReach;
    const sections = [
      [0.0415, 0],
      [0.04, 1],
      [0.044, 2],
      [0.049, 3],
      [0.055, 3],
      [0.061, 3],
      [0.0655, 4],
      [0.0685, 5],
    ];
    const patchEdges = [0.1415, 0.143, 0.157, 0.1582, 0.1662, 0.1674, 0.181, 0.1825];
    const extraZ = patchEdges.slice();
    const subdivisions = Math.ceil((sleeveLength - 0.074) / 0.0052);

    for (let step = 0; step <= subdivisions; step++) {
      const z = 0.074 + ((sleeveLength - 0.074) * step) / subdivisions;
      if (!patchEdges.some((edge) => Math.abs(edge - z) < 0.0016)) extraZ.push(z);
    }
    extraZ.sort((a, b) => a - b);
    for (const z of extraZ) sections.push([z, 6]);

    let vertexOrdinal = 0;
    for (const [z, type] of sections) {
      for (let angleIndex = 0; angleIndex < angleCount; angleIndex++) {
        const angle = (angles[angleIndex] * Math.PI) / 180;
        let radius;
        let shade = 1;
        let color = SLEEVE_END;

        if (type === 0) {
          radius = 0.0292;
          shade = 0.4;
        } else if (type === 1) {
          radius = 0.0372;
          shade = 1.15;
        } else if (type === 2) {
          radius = 0.0377;
          shade = 1.1;
        } else if (type === 3) {
          const ripple = Math.cos(angle * 12);
          radius = 0.0368 + 0.0012 * ripple;
          shade = 0.62 + 0.26 * ripple;
        } else if (type === 4) {
          radius = 0.0356;
          shade = 0.55;
        } else if (type === 5) {
          radius = 0.038;
          shade = 0.9;
        } else {
          const along = (z - 0.0685) / (sleeveLength - 0.0685);
          const ridge = 0.0048 * Math.exp(-Math.pow((along - 0.13) / 0.11, 2));
          const secondary = 0.0048 * smoothStep(0.62, 0.85, along);
          const wrinkleA =
            Math.pow(
              Math.abs(
                Math.sin((Math.PI * z) / 0.027 + 1.7 * Math.sin(angle + 0.5) + 0.8 * Math.sin(2 * angle + 1.3)),
              ),
              0.6,
            ) *
              2 -
            1.25;
          const wrinkleB =
            Math.pow(
              Math.abs(
                Math.sin((Math.PI * z) / 0.034 + 1.9 * Math.sin(angle - 0.8) + 0.7 * Math.sin(2 * angle)),
              ),
              0.6,
            ) *
              2 -
            1.25;
          const fold = Math.sin(z * 40 + 2 * Math.sin(angle * 2 + 1)) + 0.6 * Math.sin(3 * angle + z * 25);

          radius =
            0.0405 +
            0.012 * Math.pow(along, 0.85) +
            0.0025 * Math.exp(-Math.pow((z - 0.082) / 0.012, 2)) +
            ridge * wrinkleA +
            secondary * wrinkleB +
            0.0016 * fold;
          shade = 0.78 + 0.26 * smoothStep(-1.1, 0.5, (ridge * wrinkleA + secondary * wrinkleB) / (ridge + secondary + 8e-4)) + 0.04 * fold;

          const noise = hash01(vertexOrdinal);
          if (z > 0.1575 && z < 0.167) {
            color = GLOVE_STRAP;
            shade *= 0.85 + 0.25 * noise;
          } else if (z > 0.1425 && z < 0.1815) {
            color = GLOVE_STRAP_EDGE;
            shade *= 0.78 + 0.3 * noise;
          }
        }

        if (type > 0) {
          if (angleIndex === seamAngleIndex || angleIndex === strapAngleIndex) {
            radius += 0.0019;
            shade *= 1.3;
          } else if (Math.abs(angleIndex - seamAngleIndex) === 1 || Math.abs(angleIndex - strapAngleIndex) === 1) {
            shade *= 0.52;
          }
        }

        point.set(Math.cos(angle) * radius, Math.sin(angle) * radius * 0.84, z);
        builder.pushVertex(point, color, shade);
        vertexOrdinal++;
      }
    }

    for (let angleIndex = 0; angleIndex < angleCount; angleIndex++) {
      builder.pushVertex(point.set(0, 0, sleeveLength + 0.006), SLEEVE_END, 0.3);
    }
    builder.markCollapse();

    const sleeve = builder.buildGeometry(true);
    sleeve.applyMatrix4(
      new Matrix4()
        .makeTranslation(0, 0, sleevePivot)
        .multiply(new Matrix4().makeRotationFromQuaternion(forearmQuaternion))
        .multiply(new Matrix4().makeTranslation(0, 0, -sleevePivot)),
    );
    addPart("sleeve", sleeve);
  }

  const result = {
    fabric: mergeGeometryList(parts),
    rubber: null,
    index: indexGeometries.length ? indexGeometries : null,
    knuckle: FINGER_SPECS[0].base.slice(),
  };

  if (options.mirror) {
    mirrorGeometryX(result.fabric);
    if (result.index) result.index.forEach(mirrorGeometryX);
    result.knuckle[0] *= -1;
  }

  return result;
}

// ---------------------------------------------------------------------------
// 枪身贴花（程序化 canvas 纹理）
// ---------------------------------------------------------------------------

const MARKING_RECTS = {
  model: [8, 8, 330, 84],
  maker: [8, 100, 560, 40],
  cal: [8, 146, 560, 40],
  prop: [8, 192, 700, 40],
  safe: [8, 240, 90, 34],
  semi: [110, 240, 90, 34],
  auto: [212, 240, 90, 34],
  rack: [8, 290, 300, 110],
  warn: [330, 290, 420, 110],
  optic: [580, 8, 300, 60],
  light: [580, 76, 300, 60],
  dots: [320, 240, 60, 34],
  r2: [8, 420, 56, 40],
  r4: [72, 420, 56, 40],
  r6: [136, 420, 56, 40],
  r8: [200, 420, 56, 40],
  r10: [264, 420, 56, 40],
  r12: [328, 420, 56, 40],
};

const MARKING_CANVAS_WIDTH = 1024;
const MARKING_CANVAS_HEIGHT = 512;

/** 生成枪身铭文/贴纸的 canvas 纹理。 */
function createMarkingTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = MARKING_CANVAS_WIDTH;
  canvas.height = MARKING_CANVAS_HEIGHT;
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, MARKING_CANVAS_WIDTH, MARKING_CANVAS_HEIGHT);
  context.textBaseline = "middle";

  const drawText = (label, text, font, fill, align = "left") => {
    const [x, y, width, height] = MARKING_RECTS[label];
    context.font = font;
    context.fillStyle = fill;
    context.textAlign = align;
    context.fillText(text, align === "left" ? x + 2 : x + width / 2, y + height / 2 + 1, width - 4);
  };

  const sansFont = '"PingFang SC", "PingFang SC", Arial, sans-serif';
  const monoFont = '"PingFang SC", "PingFang SC", monospace';
  const displayFont = '"PingFang SC", "PingFang SC", Impact, sans-serif';
  const inkColor = "rgba(196,198,194,0.92)";

  drawText("model", "PAC-9", `700 78px ${displayFont}`, inkColor);
  drawText("maker", "港区军械库 · 制式装备", `600 30px ${sansFont}`, inkColor);
  drawText("cal", "CAL 5.8\xD740   SN PA-004217", `500 27px ${monoFont}`, inkColor);
  drawText("prop", "港务局装备 · 四号泊位武器库", `600 28px ${sansFont}`, inkColor);
  drawText("safe", "S", `700 30px ${sansFont}`, inkColor, "center");
  drawText("semi", "1", `700 30px ${sansFont}`, inkColor, "center");
  drawText("auto", "A", `700 30px ${sansFont}`, "rgba(205,60,40,0.95)", "center");
  drawText("rack", "B4-07", `800 104px ${displayFont}`, "rgba(214,206,170,0.9)", "center");

  for (const distance of [2, 4, 6, 8, 10, 12]) {
    drawText(`r${distance}`, `T${distance}`, `600 30px ${monoFont}`, "rgba(190,192,188,0.85)", "center");
  }

  drawText("optic", "HX-2 反射瞄具", `700 44px ${sansFont}`, inkColor, "center");
  drawText("light", "900 LM  IPX8", `600 40px ${sansFont}`, inkColor, "center");

  {
    const [x, y] = MARKING_RECTS.warn;
    context.fillStyle = inkColor;
    context.textAlign = "left";
    context.font = `600 24px ${sansFont}`;
    ["警告：存放前必须清空弹膛", "仅限授权突击队员使用", "港务安全规程 44/7"].forEach((line, index) => {
      context.fillText(line, x + 2, y + 20 + index * 34);
    });
  }

  {
    const [x, y, , height] = MARKING_RECTS.dots;
    context.fillStyle = inkColor;
    context.beginPath();
    context.arc(x + 12, y + height / 2, 7, 0, 7);
    context.fill();
    context.fillStyle = "rgba(205,60,40,0.95)";
    context.beginPath();
    context.arc(x + 40, y + height / 2, 7, 0, 7);
    context.fill();
  }

  context.globalCompositeOperation = "destination-out";
  let randomState = 7;
  const nextRandom = () => {
    randomState = (randomState * 16807) % 2147483647;
    return randomState / 2147483647;
  };

  for (let speck = 0; speck < 2600; speck++) {
    context.fillStyle = `rgba(0,0,0,${0.25 + nextRandom() * 0.6})`;
    const size = nextRandom() < 0.9 ? 1 + nextRandom() * 1.5 : 2 + nextRandom() * 5;
    context.fillRect(nextRandom() * MARKING_CANVAS_WIDTH, nextRandom() * MARKING_CANVAS_HEIGHT, size, size * (0.4 + nextRandom()));
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  return texture;
}

/** 把贴花四边形拼成一块带纹理的网格。 */
function createMarkingMesh(decals) {
  const positions = [];
  const uvs = [];
  const normals = [];
  const indices = [];

  for (const [label, centerX, centerY, centerZ, height, side, rotation = 0] of decals) {
    const [rectX, rectY, rectWidth, rectHeight] = MARKING_RECTS[label];
    const width = (height * rectWidth) / rectHeight;
    const uMin = rectX / MARKING_CANVAS_WIDTH;
    const uMax = (rectX + rectWidth) / MARKING_CANVAS_WIDTH;
    const vMax = 1 - rectY / MARKING_CANVAS_HEIGHT;
    const vMin = 1 - (rectY + rectHeight) / MARKING_CANVAS_HEIGHT;
    const baseIndex = positions.length / 3;
    let quad;

    if (side === "L") {
      quad = [
        [centerX, centerY - height / 2, -(centerZ + width / 2)],
        [centerX, centerY - height / 2, -(centerZ - width / 2)],
        [centerX, centerY + height / 2, -(centerZ - width / 2)],
        [centerX, centerY + height / 2, -(centerZ + width / 2)],
      ];
    } else if (side === "R") {
      quad = [
        [centerX, centerY - height / 2, -(centerZ - width / 2)],
        [centerX, centerY - height / 2, -(centerZ + width / 2)],
        [centerX, centerY + height / 2, -(centerZ + width / 2)],
        [centerX, centerY + height / 2, -(centerZ - width / 2)],
      ];
    } else {
      quad = [
        [centerX - width / 2, centerY, -(centerZ - height / 2)],
        [centerX + width / 2, centerY, -(centerZ - height / 2)],
        [centerX + width / 2, centerY, -(centerZ + height / 2)],
        [centerX - width / 2, centerY, -(centerZ + height / 2)],
      ];
    }

    if (rotation) {
      const cos = Math.cos(rotation);
      const sin = Math.sin(rotation);
      const pivotY = centerY;
      const pivotZ = -centerZ;
      for (const vertex of quad) {
        const offsetY = vertex[1] - pivotY;
        const offsetZ = vertex[2] - pivotZ;
        vertex[1] = pivotY + offsetY * cos - offsetZ * sin;
        vertex[2] = pivotZ + offsetY * sin + offsetZ * cos;
      }
    }

    for (const vertex of quad) positions.push(vertex[0], vertex[1], vertex[2]);
    uvs.push(uMin, vMin, uMax, vMin, uMax, vMax, uMin, vMax);

    const normal = side === "L" ? [-1, 0, 0] : side === "R" ? [1, 0, 0] : [0, 1, 0];
    for (let corner = 0; corner < 4; corner++) normals.push(normal[0], normal[1], normal[2]);
    indices.push(baseIndex, baseIndex + 1, baseIndex + 2, baseIndex, baseIndex + 2, baseIndex + 3);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(indices);

  const material = new THREE.MeshStandardMaterial({
    map: createMarkingTexture(),
    transparent: true,
    roughness: 0.62,
    metalness: 0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 2;
  return mesh;
}

// ---------------------------------------------------------------------------
// 镜片与枪口火焰
// ---------------------------------------------------------------------------

/** 反射式瞄具的玻璃镜片（自定义着色器）。 */
function createLensMesh(windowPoints, depth) {
  const shape = new THREE.Shape();
  windowPoints.forEach((point, index) => {
    if (index) shape.lineTo(point[0], point[1]);
    else shape.moveTo(point[0], point[1]);
  });
  shape.closePath();

  const geometry = new THREE.ShapeGeometry(shape);
  geometry.translate(0, 0, -depth);

  {
    let minX = 1e9;
    let maxX = -1e9;
    let minY = 1e9;
    let maxY = -1e9;
    for (const point of windowPoints) {
      minX = Math.min(minX, point[0]);
      maxX = Math.max(maxX, point[0]);
      minY = Math.min(minY, point[1]);
      maxY = Math.max(maxY, point[1]);
    }
    const position = geometry.attributes.position;
    const uv = geometry.attributes.uv;
    for (let index = 0; index < position.count; index++) {
      uv.setXY(index, (position.getX(index) - minX) / (maxX - minX), (position.getY(index) - minY) / (maxY - minY));
    }
  }

  const material = new THREE.ShaderMaterial({
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uBright: {
        value: 7,
      },
      uSun: {
        value: SUN_LIGHT.dir.clone(),
      },
      uSunCol: {
        value: SUN_LIGHT.color.clone(),
      },
      uZen: {
        value: SKY_COLORS.zenith.clone(),
      },
      uHor: {
        value: SKY_COLORS.horizonAway.clone(),
      },
      uTilt: {
        value: 0.1,
      },
    },
    vertexShader: `
      varying vec3 vView, vFwd, vRight, vUp, vWPos, vWN; varying vec2 vUv;
      uniform float uTilt;
      void main(){
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0); vView = mv.xyz;
        vFwd = (modelViewMatrix * vec4(0.0, 0.0, -1.0, 0.0)).xyz; vRight = (modelViewMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz; vUp = (modelViewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
        vWPos = (modelMatrix * vec4(position, 1.0)).xyz;
        vWN = normalize(mat3(modelMatrix) * normalize(vec3(0.0, -uTilt, 1.0)));   // real sights tilt the glass a few degrees
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying vec3 vView, vFwd, vRight, vUp, vWPos, vWN; varying vec2 vUv;
      uniform float uBright; uniform vec3 uSun, uSunCol, uZen, uHor;
      void main(){
        vec3 d = normalize(vView), fw = normalize(vFwd);
        float k = max(dot(d, fw), 1e-3);
        vec2 a = vec2(dot(d, normalize(vRight)), dot(d, normalize(vUp))) / k;      // tangent of the angle off the bore axis
        float r = length(a), px = max(fwidth(r), 1e-5);
        float dotR = max(0.0011, px * 0.9), ringW = max(0.00045, px * 0.6);
        float dotI = 1.0 - smoothstep(dotR - px, dotR + px, r);
        float ring = 1.0 - smoothstep(ringW - px * 0.5, ringW + px, abs(r - 0.0128));
        float ang = atan(a.y, a.x);
        float tick = (1.0 - smoothstep(0.0, px * 1.2 + 0.0004, min(abs(a.x), abs(a.y)))) * step(0.0128, r) * (1.0 - smoothstep(0.0165, 0.0175, r));
        float ret = clamp(dotI + ring * 0.8 + tick * 0.8, 0.0, 1.0);
        // faint halo so the bloom has something to hold on to
        ret += 0.05 * exp(-r * r / 0.00002);
        vec3 retCol = vec3(1.0, 0.11, 0.045) * ret * uBright;
        // coated glass: sky/sun reflection through a ruby-teal dichroic coating, stronger at grazing angles
        vec3 wv = normalize(vWPos - cameraPosition); vec3 n = normalize(vWN); if (dot(n, wv) > 0.0) n = -n;
        vec3 rf = reflect(wv, n);
        float fres = pow(1.0 - abs(dot(wv, n)), 3.0);
        vec3 sky = mix(uHor, uZen, clamp(rf.y * 1.4 + 0.2, 0.0, 1.0));
        float sd = max(dot(rf, uSun), 0.0);
        sky += uSunCol * (pow(sd, 6.0) * 0.6 + pow(sd, 90.0) * 6.0);
        // blue -> amber dichroic coating across the glass, a soft diagonal sheen band, and a thin dark edge
        float band = smoothstep(0.25, 0.5, vUv.x * 0.6 + vUv.y) * (1.0 - smoothstep(0.62, 0.95, vUv.x * 0.6 + vUv.y));
        vec3 coat = mix(vec3(0.30, 0.50, 0.95), vec3(1.0, 0.62, 0.28), clamp(fres * 2.2 + vUv.y * 0.75 - 0.15, 0.0, 1.0));
        vec2 e = abs(vUv - 0.5) * 2.0; float edge = smoothstep(0.90, 1.0, max(e.x, e.y));
        float refl = 0.12 + 0.60 * fres + 0.07 * band;
        // faint emitter glow that stays visible off-axis (what you see of a powered sight from the hip)
        vec2 eg = (vUv - vec2(0.5, 0.16)) * vec2(1.0, 1.6); retCol += vec3(1.0, 0.10, 0.04) * 0.20 * exp(-dot(eg, eg) * 60.0) * (1.0 - smoothstep(0.985, 0.9995, k));
        vec3 col = (sky * 1.5 + vec3(0.03, 0.035, 0.045)) * coat * refl * (1.0 - edge) + retCol;
        float alpha = clamp(0.20 + 0.32 * fres + 0.05 * band + 0.6 * edge, 0.0, 0.94);
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 5;
  return mesh;
}

/** 枪口火焰/热浪网格。 */
function createMuzzleFlashMesh() {
  const positions = [];
  const uvs = [];
  const types = [];
  const indices = [];

  const addQuad = (a, b, c, d, type) => {
    const baseIndex = positions.length / 3;
    for (const vertex of [a, b, c, d]) positions.push(vertex[0], vertex[1], vertex[2]);
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    for (let corner = 0; corner < 4; corner++) types.push(type);
    indices.push(baseIndex, baseIndex + 1, baseIndex + 2, baseIndex, baseIndex + 2, baseIndex + 3);
  };

  addQuad([-0.13, -0.13, -0.03], [0.13, -0.13, -0.03], [0.13, 0.13, -0.03], [-0.13, 0.13, -0.03], 0);
  addQuad(
    [-0.13 * 0.7, -0.13 * 0.7, -0.09],
    [0.13 * 0.7, -0.13 * 0.7, -0.09],
    [0.13 * 0.7, 0.13 * 0.7, -0.09],
    [-0.13 * 0.7, 0.13 * 0.7, -0.09],
    0,
  );

  const radius = 0.065;
  const length = 0.34;
  addQuad([-radius, 0, 0.01], [radius, 0, 0.01], [radius, 0, -length], [-radius, 0, -length], 1);
  addQuad([0, -radius, 0.01], [0, radius, 0.01], [0, radius, -length], [0, -radius, -length], 1);

  const width = 0.17;
  const halfHeight = 0.05;
  const offset = 0.035;
  addQuad([-width, -halfHeight, offset], [width, -halfHeight, offset], [width, halfHeight, offset], [-width, halfHeight, offset], 2);
  addQuad([-width, 0, offset + halfHeight], [width, 0, offset + halfHeight], [width, 0, offset - halfHeight], [-width, 0, offset - halfHeight], 2);
  addQuad([-0.05, -0.05, -0.01], [0.05, -0.05, -0.01], [0.05, 0.05, -0.01], [-0.05, 0.05, -0.01], 3);
  addQuad([-0.03, -0.03, 0.02], [0.03, -0.03, 0.02], [0.03, 0.03, 0.02], [-0.03, 0.03, 0.02], 4);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("aType", new THREE.Float32BufferAttribute(types, 1));
  geometry.setIndex(indices);

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uSeed: {
        value: 0,
      },
      uInt: {
        value: 0,
      },
      uHeat: {
        value: 0,
      },
      uJet: {
        value: 1,
      },
    },
    vertexShader: `attribute float aType; varying vec2 vUv; varying float vType;
      void main(){ vUv = uv; vType = aType; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `varying vec2 vUv; varying float vType; uniform float uSeed, uInt, uHeat, uJet;
      float h1(float n){ return fract(sin(n * 127.1 + uSeed * 311.7) * 43758.5453); }
      void main(){
        vec2 p = vUv * 2.0 - 1.0; float r = length(p), a = atan(p.y, p.x); float I = 0.0; vec3 tintc = vec3(1.0, 0.50, 0.16);
        if (vType < 0.5) {
          float n1 = 3.0 + floor(h1(1.0) * 3.0), n2 = 5.0 + floor(h1(2.0) * 4.0);
          float pet = pow(abs(cos(a * n1 * 0.5 + h1(3.0) * 6.283)), 5.0) * (0.55 + 0.45 * h1(4.0));
          pet += pow(abs(cos(a * n2 * 0.5 + h1(5.0) * 6.283)), 14.0) * 0.55;
          float reach = 0.35 + 0.65 * pet;
          I = (0.25 + pet) * smoothstep(reach, reach * 0.15, r) * (0.75 + 0.25 * sin(r * 26.0 + h1(6.0) * 20.0));
        } else if (vType < 1.5) {
          float y = vUv.y, x = p.x * (1.0 + 0.5 * sin(y * 17.0 + h1(7.0) * 30.0) * y);
          float wdt = mix(0.20, 0.75, smoothstep(0.0, 0.35, y)) * (1.0 - y * 0.75);
          I = exp(-x * x / (wdt * wdt * 0.35)) * pow(1.0 - y, 1.4) * (0.7 + 0.3 * sin(y * 31.0 + h1(8.0) * 9.0)) * 0.9;
        } else if (vType < 2.5) {
          float u = abs(p.x), len = 0.55 + 0.45 * h1(9.0 + step(0.0, p.x));
          float wv = p.y * (1.0 + u * 3.0) + 0.12 * sin(u * 14.0 + h1(10.0) * 20.0) * u;
          I = exp(-wv * wv * 22.0) * smoothstep(len, 0.06, u) * smoothstep(0.02, 0.10, u) * 0.85 * uJet;
        } else if (vType < 3.5) {
          I = exp(-r * r * 5.0) * 2.4 * smoothstep(1.0, 0.6, r); tintc = vec3(1.0, 0.82, 0.58);
        } else {
          gl_FragColor = vec4(vec3(1.0, 0.28, 0.06) * exp(-r * r * 4.0) * smoothstep(1.0, 0.5, r) * uHeat, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          return;
        }
        vec3 col = mix(tintc, vec3(1.0, 0.90, 0.70), clamp(I * I * 0.7, 0.0, 1.0)) * I * uInt;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 10;
  mesh.frustumCulled = false;
  return mesh;
}

/** 给视图模型材质注入雨滴/表面细节着色器补丁。 */
function patchViewmodelMaterial(material, kind) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uKind = {
      value: kind,
    };
    shader.uniforms.uRain = RAIN_UNIFORM;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vObjP; varying vec3 vWNrm; varying vec3 vONrm;`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
vObjP = position; vONrm = normal; vWNrm = normalize(mat3(modelMatrix) * normal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
` + VIEWMODEL_VERTEX_PATCH,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
` + VIEWMODEL_SURFACE_PATCH,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
` + VIEWMODEL_NORMAL_PATCH,
      );
  };
  material.customProgramCacheKey = () => "pac9-detail-" + kind;
  return material;
}

// ---------------------------------------------------------------------------
// 动画参数、弹簧与视角模型
// ---------------------------------------------------------------------------

const MAGAZINE_SIZE = 30;
const RESERVE_AMMO = 240;
const MAX_RESERVE_AMMO = 300;
const ROUNDS_PER_MINUTE = 720;
const DAMAGE = 26;
const RANGE = 300;

const HIP_POSE = {
  p: [0.118, -0.122, -0.275],
  r: [0.034, 0.085, -0.03],
};
const ADS_POSE = {
  p: [0, -GUN_SPEC.sightY, -0.135],
  r: [0, 0, 0],
};
const SPRINT_POSE = {
  p: [-0.035, 0.004, 0.03],
  r: [-0.04, 0.62, 0.26],
};
const RELOAD_POSE = {
  p: [-0.03, 0.1, -0.02],
  r: [0.46, 0.22, -0.8],
};

const RELOAD_TIME = 2.1;
const EMPTY_RELOAD_TIME = 2.72;

/** 五次平滑插值，用于准星/视图模型的阻尼曲线。 */
const smootherStep01 = (value) => {
  const progress = clamp01(value);
  return progress * progress * progress * (progress * (6 * progress - 15) + 10);
};

/** 单轴弹簧，按固定子步长积分。 */
class SpringAxis {
  constructor(stiffness, damping) {
    this.position = 0;
    this.velocity = 0;
    this.stiffness = stiffness;
    this.damping = damping;
  }

  reset() {
    this.position = 0;
    this.velocity = 0;
  }

  update(target, dt) {
    const steps = dt > 0.012 ? Math.ceil(dt / 0.008) : 1;
    const step = dt / steps;
    for (let index = 0; index < steps; index++) {
      this.velocity += ((target - this.position) * this.stiffness - this.velocity * this.damping) * step;
      this.position += this.velocity * step;
    }
    return this.position;
  }
}

const eulerQuaternion = (x, y, z, order = "XYZ") => new Quaternion().setFromEuler(new THREE.Euler(x, y, z, order));

const MATERIAL_SCALES = {
  anodized_black: 2,
  gunmetal: 2,
  brass: 4,
  glove_fabric: 3,
  rubber: 4,
};

/** 视图模型：枪身、瞄具、弹匣、手臂与全部静态网格。 */
class ViewModelRig {
  constructor(ctx) {
    this.ctx = ctx;
    this.root = new THREE.Group();
    this.root.name = "viewmodel-pac9";
    this.geometry = buildWeaponGeometry();

    this.anodisedMaterial = this.createMaterial(
      new THREE.Color(0.0085, 0.009, 0.0105),
      0.4,
      0.45,
      "pac9_anodised",
      0,
    );
    this.matteMaterial = this.createMaterial(16777215, 0.92, 0, "pac9_matte");
    this.phosphateMaterial = this.createMaterial(
      new THREE.Color(0.016, 0.016, 0.0165),
      0.5,
      0.7,
      "pac9_phosphate",
      1,
    );
    this.polymerMaterial = this.createMaterial(
      new THREE.Color(0.0125, 0.0128, 0.0135),
      0.62,
      0,
      "pac9_polymer",
      2,
    );
    this.tanPolymerMaterial = this.createMaterial(
      new THREE.Color(0.105, 0.08, 0.05),
      0.62,
      0,
      "pac9_polymer_tan",
      2,
    );

    this.root.add(
      this.makeMesh(this.geometry.ano, this.anodisedMaterial),
      this.makeMesh(this.geometry.gun, this.phosphateMaterial),
      this.makeMesh(this.geometry.poly, this.polymerMaterial),
      this.makeMesh(this.geometry.plain, this.matteMaterial),
    );

    this.boltMesh = this.makeMesh(this.geometry.bolt, this.phosphateMaterial);
    this.root.add(this.boltMesh);

    this.magazineGroup = new THREE.Group();
    this.magazineRestPosition = new Vector3().fromArray(GUN_SPEC.magPos);
    this.magazineGroup.position.copy(this.magazineRestPosition);
    this.roundMesh = this.makeMesh(this.geometry.round, this.materialFor("brass"));
    this.magazineGroup.add(this.makeMesh(this.geometry.mag, this.tanPolymerMaterial), this.roundMesh);
    this.root.add(this.magazineGroup);

    this.markingsMesh = null;
    this.lensMesh = null;
    this.muzzleFlash = null;

    try {
      this.markingsMesh = createMarkingMesh([
        ["model", -0.0168, -0.0315, 0.064, 0.0095, "L"],
        ["maker", -0.0168, -0.042, 0.064, 0.003, "L"],
        ["cal", -0.0168, -0.0465, 0.064, 0.0028, "L"],
        ["prop", -0.0168, -0.071, 0.066, 0.0026, "L"],
        ["auto", -0.0168, -0.027, -0.0335, 0.0036, "L"],
        ["semi", -0.0168, -0.0262, -0.049, 0.0036, "L"],
        ["safe", -0.0168, -0.0362, -0.062, 0.0036, "L"],
        ["rack", -0.0168, -0.004, -0.205, 0.02, "L"],
        ["warn", -0.0181, -0.01, 0.03, 0.0062, "L"],
        ["optic", -0.0195, 0.0735, 0.021, 0.0024, "L"],
        ["model", 0.0168, -0.0315, 0.068, 0.0095, "R"],
        ["warn", 0.0168, -0.066, 0.066, 0.0075, "R"],
        ["rack", 0.0168, -0.004, -0.205, 0.02, "R"],
        ["auto", 0.0168, -0.027, -0.0335, 0.0036, "R"],
        ["safe", 0.0168, -0.0362, -0.062, 0.0036, "R"],
        ["optic", 0.0195, 0.0735, 0.021, 0.0024, "R"],
        ["cal", 0.0181, 0.0245, -0.055, 0.0026, "R"],
        ["r2", 0, 0.04365, -0.0816, 0.003, "T"],
        ["r4", 0, 0.04365, -0.0616, 0.003, "T"],
        ["r6", 0, 0.04365, 0.0584, 0.003, "T"],
        ["r8", 0, 0.04365, 0.0784, 0.003, "T"],
        ["r10", 0, 0.04365, 0.0984, 0.003, "T"],
        ["r12", 0, 0.04365, 0.1184, 0.003, "T"],
      ]);
      this.markingsMesh.castShadow = false;
      this.markingsMesh.receiveShadow = true;
      this.markingsMesh.frustumCulled = false;
      this.root.add(this.markingsMesh);
    } catch (error) {
      console.warn("[weapon] markings skipped: " + error);
    }

    this.lensMesh = createLensMesh(
      GUN_SPEC.window.map((point) => [point[0] * 1.01, (point[1] - GUN_SPEC.sightY) * 1.01 + GUN_SPEC.sightY]),
      GUN_SPEC.lensF + 0.0025,
    );
    this.lensMesh.frustumCulled = false;
    this.root.add(this.lensMesh);

    this.muzzleFlash = createMuzzleFlashMesh();
    this.muzzleFlash.position.fromArray(GUN_SPEC.muzzle);
    this.muzzleFlash.visible = false;
    this.root.add(this.muzzleFlash);

    this.buildHands();
    this.root.traverse((object) => object.layers.set(LAYER_VIEWMODEL));
    this.ctx.camera.add(this.root);

    this.info = this.measure();
  }

  createMaterial(color, roughness, metalness, name, kind = null) {
    const material = new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness,
      vertexColors: true,
    });
    material.name = name;
    if (kind !== null) patchViewmodelMaterial(material, kind);
    return material;
  }

  materialFor(name) {
    return this.ctx.mats.get(name, {
      triplanar: true,
      vertexColors: true,
      scale: MATERIAL_SCALES[name] || 1,
    });
  }

  makeMesh(geometry, material) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    return mesh;
  }

  /** 把世界方向转换到某一手部的局部空间。 */
  toLocalDirection(handQuaternion, direction, mirrorX = false) {
    const local = new Vector3(direction[0], direction[1], direction[2])
      .normalize()
      .applyQuaternion(handQuaternion.clone().invert());
    if (mirrorX) local.x *= -1;
    return [local.x, local.y, local.z];
  }

  createHandPose(handQuaternion, worldPosition, pivot = new Vector3(0, -0.015, -0.055)) {
    return {
      quaternion: handQuaternion.clone(),
      position: new Vector3(worldPosition[0], worldPosition[1], worldPosition[2]).sub(
        pivot.clone().applyQuaternion(handQuaternion),
      ),
    };
  }

  offsetHandPose(basePose, x, y, z, orientation = null) {
    return {
      quaternion: orientation ? orientation.clone() : basePose.quaternion.clone(),
      position: basePose.position.clone().add(new Vector3(x, y, z)),
    };
  }

  buildHands() {
    this.gloveMaterial = this.materialFor("glove_fabric");

    const leftHandQuaternion = eulerQuaternion(-0.24, 0, 0).multiply(eulerQuaternion(0, 0, -Math.PI / 2));
    this.leftHandGeometry = buildHandGeometry({
      mirror: false,
      fingers: [null, [0.62, 1.72, 0.8, 0], [0.68, 1.7, 0.8, -0.03], [0.74, 1.66, 0.8, -0.09]],
      indexPoses: [
        [0.1, 0.16, 0.1, 0.05],
        [0.46, 1.15, 0.5, 0],
      ],
      thumb: [
        this.toLocalDirection(leftHandQuaternion, [-0.85, 0.05, -0.5]),
        this.toLocalDirection(leftHandQuaternion, [-0.6, -0.05, -0.8]),
        this.toLocalDirection(leftHandQuaternion, [-0.05, -0.2, -0.97]),
      ],
      forearm: this.toLocalDirection(leftHandQuaternion, [0.27, -0.44, 0.86]),
      sleeve: 0.34,
    });

    this.leftHandGroup = new THREE.Group();
    this.leftHandGroup.quaternion.copy(leftHandQuaternion);
    this.leftHandGroup.position
      .fromArray(GUN_SPEC.grip)
      .sub(new Vector3(0.006, -0.031, -0.085).applyQuaternion(leftHandQuaternion));
    this.leftHandGroup.add(this.makeMesh(this.leftHandGeometry.fabric, this.gloveMaterial));

    this.indexMesh = this.makeMesh(this.leftHandGeometry.index[0].clone(), this.gloveMaterial);
    this.indexStartAttributes = this.leftHandGeometry.index[0].attributes;
    this.indexEndAttributes = this.leftHandGeometry.index[1].attributes;
    this.lastIndexBlend = -1;
    this.leftHandGroup.add(this.indexMesh);
    this.root.add(this.leftHandGroup);

    const rightHandQuaternion = eulerQuaternion(0, 0, Math.PI / 2).multiply(eulerQuaternion(0.06, 0, 0));
    this.rightHandGeometry = buildHandGeometry({
      mirror: true,
      fingers: [
        [1.27, 1.42, 0.75, 0.02],
        [1.3, 1.45, 0.75, 0],
        [1.3, 1.45, 0.75, -0.02],
        [1.33, 1.45, 0.75, -0.05],
      ],
      thumb: [
        this.toLocalDirection(rightHandQuaternion, [0, 0.25, -0.97], true),
        this.toLocalDirection(rightHandQuaternion, [0.05, 0.1, -0.99], true),
        this.toLocalDirection(rightHandQuaternion, [0, 0, -1], true),
      ],
      forearm: this.toLocalDirection(rightHandQuaternion, [-0.5, -0.35, 0.79], true),
      sleeve: 0.34,
    });

    this.rightHandGroup = new THREE.Group();
    this.rightHandGroup.add(this.makeMesh(this.rightHandGeometry.fabric, this.gloveMaterial));
    this.root.add(this.rightHandGroup);

    const reloadOrientation = eulerQuaternion(0, 0, Math.PI / 2).multiply(eulerQuaternion(0.12, 0, 0));
    const reloadBase = this.createHandPose(reloadOrientation, [-0.0135, -0.15, -0.0745]);
    const reloadLow = this.offsetHandPose(reloadBase, -0.035, -0.02, 0.01);
    const reloadTilted = this.offsetHandPose(
      reloadBase,
      -0.06,
      -0.3,
      0.13,
      reloadOrientation.clone().multiply(eulerQuaternion(-0.5, 0, 0.25)),
    );
    const reloadMid = this.offsetHandPose(reloadBase, 0, -0.035, 0.004);
    const reloadHigh = this.offsetHandPose(reloadBase, -0.004, -0.06, 0);
    const reloadTop = this.offsetHandPose(reloadBase, 0, -0.012, 0);

    const boltHandleOrientation = eulerQuaternion(-0.6, 0, 0).multiply(
      new Quaternion().setFromRotationMatrix(
        new Matrix4().makeBasis(new Vector3(0, 0, 1), new Vector3(-1, 0, 0), new Vector3(0, -1, 0)),
      ),
    );
    const boltHandlePose = this.createHandPose(
      boltHandleOrientation,
      [GUN_SPEC.handlePos[0] - 0.004, GUN_SPEC.handlePos[1], GUN_SPEC.handlePos[2]],
      new Vector3(0, -0.024, -0.118),
    );
    const boltPulledPose = this.offsetHandPose(boltHandlePose, 0, 0, GUN_SPEC.boltTravel);

    this.rightHandRestPose = this.createHandPose(rightHandQuaternion, [-0.015, -0.062, -0.236]);
    this.reloadPoseTrack = [
      [0, this.rightHandRestPose],
      [0.1, this.rightHandRestPose],
      [0.36, reloadLow],
      [0.44, reloadBase],
      [0.5, reloadBase],
      [0.8, reloadTilted],
      [0.98, reloadTilted],
      [1.28, reloadMid],
      [1.35, reloadBase],
      [1.45, reloadHigh],
      [1.52, reloadTop],
      [1.62, reloadBase],
      [1.7, reloadLow],
      [2.02, this.rightHandRestPose],
      [9, this.rightHandRestPose],
    ];
    this.emptyReloadPoseTrack = [
      ...this.reloadPoseTrack.slice(0, 12),
      [1.7, reloadLow],
      [1.96, boltHandlePose],
      [2.02, boltHandlePose],
      [2.14, boltPulledPose],
      [2.19, boltPulledPose],
      [2.26, boltHandlePose],
      [2.36, boltHandlePose],
      [2.66, this.rightHandRestPose],
      [9, this.rightHandRestPose],
    ];
    this.reloadHandBasePose = reloadBase;
    this.reloadHandOrientationInverse = reloadOrientation.clone().invert();

    this.rightHandGroup.position.copy(this.rightHandRestPose.position);
    this.rightHandGroup.quaternion.copy(this.rightHandRestPose.quaternion);

    this.handPosition = new Vector3();
    this.handQuaternion = new Quaternion();
  }

  /** 左手食指在两个姿态之间的插值。 */
  setIndexBlend(value) {
    if (Math.abs(value - this.lastIndexBlend) < 0.004) return;
    this.lastIndexBlend = value;

    const targetPosition = this.indexMesh.geometry.attributes.position;
    const targetNormal = this.indexMesh.geometry.attributes.normal;
    const startPosition = this.indexStartAttributes.position.array;
    const endPosition = this.indexEndAttributes.position.array;
    const startNormal = this.indexStartAttributes.normal.array;
    const endNormal = this.indexEndAttributes.normal.array;

    for (let index = 0; index < startPosition.length; index++) {
      targetPosition.array[index] = startPosition[index] + (endPosition[index] - startPosition[index]) * value;
      targetNormal.array[index] = startNormal[index] + (endNormal[index] - startNormal[index]) * value;
    }
    targetPosition.needsUpdate = true;
    targetNormal.needsUpdate = true;
  }

  /** 视图模型局部坐标 -> 相机世界坐标。 */
  projectToWorld(pointArray, out) {
    this.root.updateMatrix();
    out.fromArray(pointArray).applyMatrix4(this.root.matrix);
    const camera = this.ctx.camera;
    const fovScale = Math.tan((camera.fov * Math.PI) / 360) / Math.tan((this.ctx.viewCamera.fov * Math.PI) / 360);
    out.x *= fovScale;
    out.y *= fovScale;
    return out.applyQuaternion(camera.quaternion).add(camera.position);
  }

  muzzleWorld(out = new Vector3()) {
    return this.projectToWorld(GUN_SPEC.muzzle, out);
  }

  measure() {
    const triangleTotal =
      Object.values(this.geometry).reduce((sum, geometry) => sum + triangleCount(geometry), 0) +
      triangleCount(this.leftHandGeometry.fabric) +
      triangleCount(this.leftHandGeometry.index[0]) +
      triangleCount(this.rightHandGeometry.fabric) +
      (this.markingsMesh ? triangleCount(this.markingsMesh.geometry) : 0) +
      2;

    let meshCount = 0;
    this.root.traverse((object) => {
      if (object.isMesh) meshCount++;
    });

    console.log(
      `[weapon] ${GUN_SPEC.name}: ${Math.round(triangleTotal)} tris, ${meshCount} meshes (flash only while firing)`,
    );
    return {
      tris: Math.round(triangleTotal),
      meshes: meshCount,
    };
  }
}

// ---------------------------------------------------------------------------
// 动画状态机
// ---------------------------------------------------------------------------

/** 视图模型动画、后坐力、换弹、待机检查与散布。 */
class WeaponAnimator {
  constructor(weapon) {
    this.weapon = weapon;
    this.rig = weapon.rig;
    this.ctx = weapon.ctx;
    this.random = weapon.random;

    this.elapsed = 0;
    this.cooldown = 0;
    this.prevFire = false;
    this.dryDone = false;
    this.autoReload = -1;
    this.reload = null;
    this.burst = 0;
    this.lastShot = -9;
    this.bloom = 0;
    this.heat = 0;
    this.smoke = 0;
    this.smokeTick = 0;
    this.adsLin = 0;
    this.adsE = 0;
    this.sprintT = 0;
    this.reloadW = 0;
    this.rackW = 0;
    this.bobPhase = 0;
    this.bobAmt = 0;
    this.finger = 0;
    this.boltT = 9;
    this.boltLocked = false;
    this.flashT = 0;
    this.flashDur = 0.05;
    this.recPhase = 0;
    this.wasGround = true;
    this.lastVy = 0;
    this.spreadS = 0.0125;
    this.idleT = 0;
    this.inspect = -1;

    this.kickBack = new SpringAxis(520, 30);
    this.kickPitch = new SpringAxis(380, 26);
    this.kickYaw = new SpringAxis(300, 22);
    this.kickRoll = new SpringAxis(300, 20);
    this.swayYaw = new SpringAxis(110, 15);
    this.swayPitch = new SpringAxis(110, 15);
    this.jumpYaw = new SpringAxis(140, 13);
    this.jumpPitch = new SpringAxis(140, 13);
    this.bump = new SpringAxis(600, 30);
    this.allSprings = [
      this.kickBack,
      this.kickPitch,
      this.kickYaw,
      this.kickRoll,
      this.swayYaw,
      this.swayPitch,
      this.jumpYaw,
      this.jumpPitch,
      this.bump,
    ];

    this.magazineQuaternion = new Quaternion();
    this.smokeMuzzle = new Vector3();
  }

  reset() {
    this.cooldown = 0;
    this.prevFire = false;
    this.dryDone = false;
    this.autoReload = -1;
    this.reload = null;
    this.burst = 0;
    this.lastShot = -9;
    this.bloom = 0;
    this.heat = 0;
    this.smoke = 0;
    this.adsLin = 0;
    this.adsE = 0;
    this.sprintT = 0;
    this.reloadW = 0;
    this.boltT = 9;
    this.boltLocked = false;
    this.flashT = 0;
    this.idleT = 0;
    this.inspect = -1;

    for (const spring of this.allSprings) spring.reset();
  }

  snap() {
    this.adsLin = this.ctx.input.ads ? 1 : 0;
    for (const spring of this.allSprings) spring.reset();
    this.sprintT = this.ctx.player.sprinting ? 1 : 0;
  }

  /** 在关键姿态轨道上按时间取位置与朝向。 */
  samplePoseTrack(track, time) {
    let index = 0;
    while (index < track.length - 2 && time > track[index + 1][0]) index++;

    const from = track[index];
    const to = track[index + 1];
    const blend = smootherStep01((time - from[0]) / Math.max(1e-4, to[0] - from[0]));
    this.rig.handPosition.copy(from[1].position).lerp(to[1].position, blend);
    this.rig.handQuaternion.copy(from[1].quaternion).slerp(to[1].quaternion, blend);
  }

  update(dt) {
    const weapon = this.weapon;
    const ctx = this.ctx;
    const rig = this.rig;
    const player = ctx.player;
    const input = ctx.input;

    if (!player || !input || !player.alive) {
      this.prevFire = false;
      if (rig.muzzleFlash) rig.muzzleFlash.visible = false;
      return;
    }

    this.elapsed += dt;
    const firing = !!input.fire && rig.root.visible && !weapon.debug.noFire;
    this.prevFire = firing;
    if (!firing) this.dryDone = false;

    const sprinting = !!player.sprinting && !firing && !input.ads && !this.reload;
    this.sprintT = damp(this.sprintT, sprinting ? 1 : 0, 9, dt);

    if (input.pressed && input.pressed("reload")) weapon.reloadNow();
    if (this.autoReload >= 0) {
      this.autoReload -= dt;
      if (this.autoReload < 0) weapon.reloadNow();
    }

    let boltProgress = 0;

    if (weapon.debug.reloadT != null && !this.reload) {
      this.reload = {
        elapsed: 0,
        duration: weapon.debug.empty ? EMPTY_RELOAD_TIME : RELOAD_TIME,
        empty: weapon.debug.empty,
        milestones: {},
      };
    }

    if (this.reload) {
      const reload = this.reload;
      if (weapon.debug.reloadT != null) reload.elapsed = weapon.debug.reloadT;
      else reload.elapsed += dt;
      const time = reload.elapsed;

      const emitPhase = (phase, threshold) => {
        if (time >= threshold && !reload.milestones[phase]) {
          reload.milestones[phase] = 1;
          ctx.events.emit("weapon:reload", {
            phase,
            empty: reload.empty,
          });
          return true;
        }
        return false;
      };

      if (emitPhase("magout", 0.47)) this.bump.velocity -= 0.25;
      if (time > 0.86 && !reload.milestones.fresh) {
        reload.milestones.fresh = 1;
        rig.roundMesh.visible = true;
      }
      if (emitPhase("magin", 1.345)) {
        this.bump.velocity += 0.55;
        const transferred = Math.min(weapon.magSize - weapon.ammo, weapon.reserve);
        weapon.ammo += transferred;
        weapon.reserve -= transferred;
        if (!reload.empty) this.boltLocked = false;
      }
      if (time >= 1.5 && !reload.milestones.tap) {
        reload.milestones.tap = 1;
        this.bump.velocity += 0.4;
      }

      if (reload.empty) {
        if (time >= 2.02) {
          boltProgress =
            time < 2.14
              ? smootherStep01((time - 2.02) / (2.14 - 2.02))
              : time < 2.19
                ? 1
                : Math.max(0, 1 - (time - 2.19) / 0.035);
        }
        if (emitPhase("bolt", 2.19)) {
          this.boltLocked = false;
          this.bump.velocity += 0.3;
          this.kickBack.velocity -= 0.5;
        }
      }

      this.samplePoseTrack(reload.empty ? rig.emptyReloadPoseTrack : rig.reloadPoseTrack, time);
      rig.rightHandGroup.position.copy(rig.handPosition);
      rig.rightHandGroup.quaternion.copy(rig.handQuaternion);

      if (time >= 0.47 && time < 1.345) {
        this.magazineQuaternion.copy(rig.handQuaternion).multiply(rig.reloadHandOrientationInverse);
        rig.magazineGroup.quaternion.copy(this.magazineQuaternion);
        rig.magazineGroup.position
          .copy(rig.magazineRestPosition)
          .sub(rig.reloadHandBasePose.position)
          .applyQuaternion(this.magazineQuaternion)
          .add(rig.handPosition);
      } else {
        rig.magazineGroup.quaternion.identity();
        rig.magazineGroup.position.copy(rig.magazineRestPosition);
      }

      const reloadIn = smootherStep01(time / 0.3);
      const reloadOut = 1 - smootherStep01((time - (reload.duration - 0.46)) / 0.4);
      this.reloadW = Math.min(reloadIn, reloadOut);
      this.rackW = reload.empty ? smootherStep01((time - 1.62) / 0.3) * reloadOut : 0;

      if (time >= reload.duration && weapon.debug.reloadT == null) {
        this.reload = null;
        this.reloadW = 0;
        this.rackW = 0;
        ctx.events.emit("weapon:reload", {
          phase: "done",
        });
        rig.rightHandGroup.position.copy(rig.rightHandRestPose.position);
        rig.rightHandGroup.quaternion.copy(rig.rightHandRestPose.quaternion);
      }
    }

    this.cooldown -= dt;
    const canFire = !this.reload && this.sprintT < 0.45;

    if (firing && canFire) {
      if (weapon.ammo > 0) {
        let shots = 0;
        while (this.cooldown <= 0 && weapon.ammo > 0 && shots < 3) {
          weapon.ballistics.fire();
          this.cooldown += 60 / ROUNDS_PER_MINUTE;
          shots++;
        }
      } else if (!this.dryDone) {
        this.dryDone = true;
        ctx.events.emit("weapon:dry", {});
        this.bump.velocity -= 0.08;
        if (weapon.reserve > 0) this.autoReload = 0.32;
      }
    }

    if (this.cooldown < 0) this.cooldown = Math.max(this.cooldown, -0.001);
    if (this.elapsed - this.lastShot > 0.24) {
      if (this.burst > 0) this.recPhase = this.random() * 6.28;
      this.burst = 0;
    }
    this.bloom = Math.max(0, this.bloom - dt * 1.5);
    if (
      this.elapsed - this.lastShot > 0.11 &&
      this.elapsed - this.lastShot < 0.11 + dt * 1.5 &&
      this.heat > 0.4
    ) {
      this.smoke = Math.min(1.6, this.heat * 1.3);
    }
    if (this.smoke > 0) {
      this.smoke -= dt;
      this.smokeTick -= dt;
      if (this.smokeTick <= 0 && ctx.fx && ctx.fx.smoke) {
        this.smokeTick = 0.085;
        weapon.muzzleWorld(this.smokeMuzzle);
        ctx.fx.smoke(this.smokeMuzzle, {
          size: 0.1 + this.smoke * 0.06,
          life: 1.3,
          rise: 0.5,
          count: 1,
          alpha: 0.22,
        });
      }
    }
    this.heat = Math.max(0, this.heat - dt * 0.2);

    const adsHeld = !!input.ads && !this.reload && this.sprintT < 0.35;
    this.adsLin = clamp(this.adsLin + (adsHeld ? dt : -dt) / 0.18, 0, 1);
    this.adsE = smootherStep01(this.adsLin);
    weapon.ads = this.adsE;

    const speed = player.speed || 0;
    const speedFactor = clamp01(speed / 6);
    const targetSpread =
      lerp(0.0125, 0.0012, this.adsE) +
      speedFactor * lerp(0.013, 0.004, this.adsE) +
      this.bloom * lerp(0.0065, 0.0022, this.adsE) +
      (player.onGround === false ? 0.022 : 0) -
      (player.crouching ? 0.002 * (1 - this.adsE) : 0);
    this.spreadS = damp(this.spreadS, targetSpread, 18, dt);
    weapon.spread = this.spreadS;

    const moving =
      firing ||
      !!input.ads ||
      !!this.reload ||
      speed > 0.2 ||
      (input.look && Math.abs(input.look.dx) + Math.abs(input.look.dy) > 0.002) ||
      this.sprintT > 0.1;

    if (moving) {
      this.idleT = 0;
      if (this.inspect >= 0) this.inspect = Math.max(this.inspect, 2.9);
    } else {
      this.idleT += dt;
    }
    if (this.inspect < 0 && this.idleT > 24) this.inspect = 0;

    let inspectLift = 0;
    let inspectTwist = 0;
    let inspectDrop = 0;
    if (this.inspect >= 0) {
      const inspectTime = (this.inspect += dt);
      inspectLift = smootherStep01(inspectTime / 0.5) * (1 - smootherStep01((inspectTime - 1.4) / 0.5));
      inspectTwist = smootherStep01((inspectTime - 1.5) / 0.5) * (1 - smootherStep01((inspectTime - 2.8) / 0.5));
      inspectDrop = smootherStep01(inspectTime / 0.5) * (1 - smootherStep01((inspectTime - 2.9) / 0.5));
      if (inspectTime > 3.5) {
        this.inspect = -1;
        this.idleT = 0;
      }
    }

    weapon.state = this.reload
      ? "reloading"
      : this.inspect >= 0
        ? "inspect"
        : this.sprintT > 0.5
          ? "sprinting"
          : this.elapsed - this.lastShot < 0.14
            ? "firing"
            : "idle";

    this.boltT += dt;
    const boltCycle = 0.072;
    let boltOffset = this.boltT < boltCycle ? Math.sin((Math.PI * this.boltT) / boltCycle) : 0;
    if (this.boltLocked && this.boltT > boltCycle * 0.5) boltOffset = Math.max(boltOffset, 0.86);
    rig.boltMesh.position.z = GUN_SPEC.boltTravel * Math.max(boltOffset * 0.95, boltProgress);
    this.finger = damp(this.finger, (firing && canFire) || weapon.debug.flash ? 1 : 0, 30, dt);
    rig.setIndexBlend(this.finger);

    const flashUniforms = rig.muzzleFlash.material.uniforms;
    if (weapon.debug.flash) {
      this.flashT = this.flashDur = 0.05;
      flashUniforms.uSeed.value = 3.7;
    }
    this.flashT -= dt;
    flashUniforms.uInt.value = this.flashT > 0 ? 9.5 * Math.sqrt(Math.max(0, this.flashT / this.flashDur)) : 0;
    flashUniforms.uHeat.value = clamp01((this.heat - 0.45) / 0.8) * 2.2;
    rig.muzzleFlash.visible = flashUniforms.uInt.value > 0 || flashUniforms.uHeat.value > 0.02;
    if (weapon.debug.freeze) return;

    const grounded = player.onGround !== false;
    const verticalVelocity = player.vel ? player.vel.y : 0;
    this.bobAmt = damp(this.bobAmt, grounded ? clamp01(speed / 3.6) : 0, 8, dt);
    this.bobPhase += dt * (speed > 0.3 && grounded ? 5.2 + speed * 1.55 : 0);

    const phase = this.bobPhase;
    const bobScale = this.bobAmt * lerp(1, 0.12, this.adsE) * (1 + this.sprintT * 1.4);
    const bobX = Math.sin(phase) * 0.006 * bobScale;
    const bobY =
      (Math.sin(2 * phase) * 0.0042 - Math.pow(0.5 + 0.5 * Math.cos(2 * phase + 0.6), 4) * 0.0048) *
      bobScale;
    const breathScale = lerp(1, 0.3, this.adsE);
    const now = this.elapsed;
    const swayScale = lerp(1, 0.4, this.adsE);

    this.swayYaw.velocity += clamp(input.look ? input.look.dx : 0, -0.2, 0.2) * 3.2 * swayScale;
    this.swayPitch.velocity += clamp(input.look ? input.look.dy : 0, -0.2, 0.2) * 2.6 * swayScale;
    this.swayYaw.update(0, dt);
    this.swayPitch.update(0, dt);
    this.swayYaw.position = clamp(this.swayYaw.position, -0.09, 0.09);
    this.swayPitch.position = clamp(this.swayPitch.position, -0.07, 0.07);

    if (this.wasGround && !grounded && verticalVelocity > 1) {
      this.jumpYaw.velocity -= 0.22;
      this.jumpPitch.velocity += 0.7;
    }
    if (!this.wasGround && grounded) {
      const landing = clamp(-this.lastVy * 0.06, 0, 0.6);
      this.jumpYaw.velocity -= landing;
      this.jumpPitch.velocity -= landing * 3.2;
      this.kickRoll.velocity += (this.random() - 0.5) * landing * 2;
    }
    this.wasGround = grounded;
    if (!grounded) this.lastVy = verticalVelocity;

    this.jumpYaw.update(grounded ? 0 : clamp(-verticalVelocity * 0.0045, -0.02, 0.024), dt);
    this.jumpPitch.update(grounded ? 0 : clamp(verticalVelocity * 0.012, -0.06, 0.06), dt);
    this.kickBack.update(0, dt);
    this.kickPitch.update(0, dt);
    this.kickYaw.update(0, dt);
    this.kickRoll.update(0, dt);
    this.bump.update(0, dt);

    const moveX = input.move ? input.move.x : 0;
    const moveY = input.move ? input.move.y : 0;
    const hipWeight = 1 - this.adsE;
    const adsWeight = this.adsE;
    const sprintWeight = this.sprintT;
    const reloadWeight = this.reloadW;
    const rackWeight = this.rackW;

    const positionX =
      lerp(HIP_POSE.p[0], ADS_POSE.p[0], adsWeight) +
      SPRINT_POSE.p[0] * sprintWeight +
      RELOAD_POSE.p[0] * reloadWeight +
      bobX +
      Math.sin(now * 0.85 + 1) * 0.0012 * breathScale -
      this.swayYaw.position * 0.06 -
      moveX * 0.004 * hipWeight -
      0.035 * inspectDrop;
    const positionY =
      lerp(HIP_POSE.p[1], ADS_POSE.p[1], adsWeight) +
      SPRINT_POSE.p[1] * sprintWeight +
      RELOAD_POSE.p[1] * reloadWeight +
      bobY +
      Math.sin(now * 1.7) * 0.0016 * breathScale +
      this.swayPitch.position * 0.05 +
      this.jumpYaw.position +
      this.bump.position * 0.6 +
      0.045 * inspectDrop;
    const positionZ =
      lerp(HIP_POSE.p[2], ADS_POSE.p[2], adsWeight) +
      SPRINT_POSE.p[2] * sprintWeight +
      RELOAD_POSE.p[2] * reloadWeight +
      this.kickBack.position * 0.55 +
      moveY * 0.004 * hipWeight * (1 - sprintWeight);
    const rotationX =
      HIP_POSE.r[0] * hipWeight +
      SPRINT_POSE.r[0] * sprintWeight +
      RELOAD_POSE.r[0] * reloadWeight -
      0.16 * rackWeight +
      Math.sin(now * 1.7 + 0.8) * 0.0035 * breathScale +
      Math.sin(2 * phase + 0.5) * 0.008 * bobScale +
      this.swayPitch.position +
      this.jumpPitch.position +
      this.kickPitch.position +
      this.bump.position * 1.5 +
      0.3 * inspectDrop;
    const rotationY =
      HIP_POSE.r[1] * hipWeight +
      SPRINT_POSE.r[1] * sprintWeight +
      RELOAD_POSE.r[1] * reloadWeight +
      Math.sin(now * 0.6) * 0.002 * breathScale +
      Math.sin(phase) * 0.01 * bobScale +
      this.swayYaw.position +
      this.kickYaw.position +
      0.18 * inspectDrop +
      0.25 * inspectTwist;
    const rotationZ =
      HIP_POSE.r[2] * hipWeight +
      SPRINT_POSE.r[2] * sprintWeight +
      RELOAD_POSE.r[2] * reloadWeight +
      0.62 * rackWeight +
      Math.sin(phase) * 0.014 * bobScale +
      this.swayYaw.position * 0.7 -
      moveX * 0.035 * hipWeight +
      this.kickRoll.position -
      0.75 * inspectLift +
      0.55 * inspectTwist +
      Math.sin(now * 0.5) * 0.004 * breathScale;

    rig.root.position.set(positionX, positionY, positionZ);
    rig.root.rotation.set(rotationX, rotationY, rotationZ, "YXZ");
  }
}

// ---------------------------------------------------------------------------
// 开火与弹道
// ---------------------------------------------------------------------------

/** 单发开火：射线、命中特效、抛壳、后坐力与枪口火焰。 */
class Ballistics {
  constructor(weapon) {
    this.weapon = weapon;
    this.ctx = weapon.ctx;
    this.rig = weapon.rig;
    this.animator = weapon.animator;
    this.random = weapon.random;

    this.origin = new Vector3();
    this.direction = new Vector3();
    this.impact = new Vector3();
    this.muzzle = new Vector3();
    this.shellSpawn = new Vector3();
    this.shellVelocity = new Vector3();
  }

  fire() {
    const player = this.ctx.player;
    const camera = this.ctx.camera;
    this.weapon.ammo--;
    this.animator.burst++;
    this.animator.lastShot = this.animator.elapsed;
    this.animator.heat = Math.min(1.3, this.animator.heat + 0.05);

    const spread = this.weapon.spread;
    const angle = this.random() * Math.PI * 2;
    const radius = Math.tan(spread) * Math.sqrt(this.random());
    this.direction
      .set(Math.cos(angle) * radius, Math.sin(angle) * radius, -1)
      .normalize()
      .applyQuaternion(camera.quaternion);
    this.origin.copy(player.eye || camera.position);

    let hit = null;
    try {
      hit = this.ctx.combat.playerShot(this.origin, this.direction, {
        damage: DAMAGE,
        range: RANGE,
      });
    } catch {}
    if (hit && hit.point) this.impact.copy(hit.point);
    else this.impact.copy(this.origin).addScaledVector(this.direction, RANGE);
    this.weapon.muzzleWorld(this.muzzle);

    const fx = this.ctx.fx;
    if (fx) {
      if (fx.tracer) fx.tracer(this.muzzle, this.impact);
      if (fx.shell) {
        this.rig.projectToWorld(GUN_SPEC.eject, this.shellSpawn);
        this.shellVelocity
          .set(2 + this.random() * 1.2, 1.2 + this.random() * 0.8, 0.5 - this.random() * 0.6)
          .applyQuaternion(camera.quaternion);
        if (player.vel) this.shellVelocity.add(player.vel);
        fx.shell(this.shellSpawn, this.shellVelocity);
      }
    }
    if (this.ctx.render && this.ctx.render.lightPool) {
      this.ctx.render.lightPool.flash(this.muzzle, 16756832, 45, 9, 0.05);
    }
    this.ctx.events.emit("weapon:fire", {
      origin: this.origin,
      dir: this.direction,
      muzzle: this.muzzle,
      ads: this.animator.adsE,
    });

    const recoil = lerp(1, 0.55, this.animator.adsE) * (player.crouching ? 0.85 : 1);
    const shotIndex = this.animator.burst;
    const torqueScale = shotIndex <= 9 ? 1 : 0.38;
    const torque =
      (shotIndex < 4
        ? (this.random() - 0.5) * 0.0022
        : Math.sin(shotIndex * 0.57 + this.animator.recPhase) * 0.0042 + (this.random() - 0.5) * 0.002) *
      recoil;
    if (player.addRecoil) {
      player.addRecoil(0.0068 * torqueScale * recoil * (0.85 + this.random() * 0.3), torque);
    }
    if (player.addShake) player.addShake(0.12 * recoil);
    this.animator.kickBack.velocity += 1.5 * lerp(1, 0.6, this.animator.adsE);
    this.animator.kickPitch.velocity += 1.5 * recoil;
    this.animator.kickYaw.velocity += (this.random() - 0.5) * 1 * recoil;
    this.animator.kickRoll.velocity += (this.random() - 0.5) * 1.8 * recoil;
    this.animator.bloom = Math.min(1, this.animator.bloom + 0.17);
    this.animator.flashT = this.animator.flashDur = 0.036 + this.random() * 0.02;

    const flashUniforms = this.rig.muzzleFlash.material.uniforms;
    flashUniforms.uSeed.value = this.random() * 100;
    flashUniforms.uJet.value = 0.6 + this.random() * 0.6;
    this.rig.muzzleFlash.rotation.z = (this.random() - 0.5) * 0.4;
    const flashScale = (0.8 + this.random() * 0.5) * lerp(1, 0.62, this.animator.adsE);
    this.rig.muzzleFlash.scale.set(flashScale, flashScale, flashScale * (0.8 + this.random() * 0.5));

    this.animator.boltT = 0;
    if (this.weapon.ammo <= 0) {
      this.animator.boltLocked = true;
      this.rig.roundMesh.visible = false;
    }
  }
}

// ---------------------------------------------------------------------------
// 武器系统
// ---------------------------------------------------------------------------

export class WeaponSystem {
  constructor(ctx) {
    this.ctx = ctx;
    this.name = GUN_SPEC.name;
    this.ammo = MAGAZINE_SIZE;
    this.magSize = MAGAZINE_SIZE;
    this.reserve = RESERVE_AMMO;
    this.maxReserve = MAX_RESERVE_AMMO;
    this.state = "idle";
    this.ads = 0;
    this.spread = 0.0125;
    this.damage = DAMAGE;
    this.rpm = ROUNDS_PER_MINUTE;
    this.random = ctx.rng && ctx.rng.fork ? ctx.rng.fork() : Math.random;

    this.rig = new ViewModelRig(ctx);
    this.root = this.rig.root;
    this.debug = {
      freeze: false,
      reloadT: null,
      empty: false,
      flash: false,
      noFire: false,
    };
    this.info = this.rig.info;

    this.animator = new WeaponAnimator(this);
    this.ballistics = new Ballistics(this);
    this.reset();
  }

  static async create(ctx) {
    return new WeaponSystem(ctx);
  }

  static async showcase(ctx) {
    return showcase(ctx);
  }

  update(dt) {
    this.animator.update(dt);
  }

  reset() {
    this.ammo = MAGAZINE_SIZE;
    this.reserve = RESERVE_AMMO;
    this.state = "idle";
    this.ads = 0;
    this.animator.reset();

    this.rig.roundMesh.visible = true;
    this.rig.magazineGroup.visible = true;
    this.rig.magazineGroup.position.copy(this.rig.magazineRestPosition);
    this.rig.magazineGroup.quaternion.identity();
    this.rig.rightHandGroup.position.copy(this.rig.rightHandRestPose.position);
    this.rig.rightHandGroup.quaternion.copy(this.rig.rightHandRestPose.quaternion);
  }

  setVisible(visible) {
    this.root.visible = !!visible;
  }

  setWetness(value) {
    RAIN_UNIFORM.value = Math.max(0, Math.min(1, +value || 0));
  }

  addAmmo(amount) {
    const space = Math.max(0, this.maxReserve - this.reserve);
    const added = Math.min(space, Math.max(0, Math.floor(amount) || 0));
    this.reserve += added;
    return added;
  }

  muzzleWorld(out = new Vector3()) {
    return this.rig.muzzleWorld(out);
  }

  reloadNow() {
    if (this.animator.reload || this.ammo >= this.magSize || this.reserve <= 0) return false;
    const empty = this.ammo <= 0;
    this.animator.reload = {
      elapsed: 0,
      duration: empty ? EMPTY_RELOAD_TIME : RELOAD_TIME,
      empty,
      milestones: {},
    };
    this.animator.autoReload = -1;
    this.ctx.events.emit("weapon:reload", {
      phase: "start",
      empty,
    });
    return true;
  }

  snap() {
    this.animator.snap();
  }
}


// ---------------------------------------------------------------------------
// 展示模式
// ---------------------------------------------------------------------------

async function showcase(ctx) {
  const weapon = await WeaponSystem.create(ctx);
  ctx.weapon = weapon;
  const root = weapon.root;
  const cameraStart = new Vector3(0, 1.68, 4);
  const lookDirections = {
    south: [0.28, -0.01, 1],
    east: [1, 0, 0.25],
    north: [-0.2, -0.01, -1],
    west: [-1, 0, 0.1],
    nw: [-0.75, -0.01, -0.65],
  };
  const shots = {
    side: [Math.PI, [1.12, 1.3, 0.11], [0, 1.235, 0.11], 30],
    right: [0, [1.12, 1.3, -0.11], [0, 1.235, -0.11], 30],
    top: [Math.PI * 0.86, [0.62, 1.8, -0.42], [0, 1.24, 0.12], 32],
    hands: [Math.PI, [0.4, 1.4, 0.02], [0.02, 1.215, 0.25], 30],
    rhand: [0, [0.36, 1.22, 0.27], [0.03, 1.16, 0.09], 30],
    muzzle: [Math.PI, [0.26, 1.37, 0.98], [0, 1.262, 0.44], 30],
    optic: [Math.PI, [0.2, 1.4, -0.26], [0, 1.31, 0.02], 30],
    lower: [Math.PI, [0.34, 1.26, 0.04], [0, 1.2, 0.03], 30],
  };
  const setShotHook = window.__setShot;
  let currentPose = null;

  function applyPose(name, options = {}) {
    currentPose = name;
    const shot = shots[name];
    const input = ctx.input;
    const player = ctx.player;

    input.ads = false;
    input.fire = false;
    player.sprinting = false;
    player.speed = 0;
    weapon.debug.reloadT = null;
    weapon.debug.flash = false;
    weapon.debug.empty = false;
    weapon.debug.freeze = !!shot;
    weapon.reset();

    let cameraPosition;
    let target;
    let fov;

    if (shot) {
      ctx.scene.add(root);
      root.position.set(0, 1.25, 0);
      root.rotation.set(0, shot[0], 0, "YXZ");
      root.traverse((object) => object.layers.set(LAYER_WORLD));
      cameraPosition = shot[1];
      target = shot[2];
      fov = shot[3];
      if (options.wt != null) {
        weapon.debug.reloadT = +options.wt;
        weapon.debug.empty = !!options.wempty;
      }
    } else {
      ctx.camera.add(root);
      root.traverse((object) => object.layers.set(LAYER_VIEWMODEL));
      const look = lookDirections[options.wlook] || lookDirections.south;
      cameraPosition = [cameraStart.x, cameraStart.y, cameraStart.z];
      target = [
        cameraStart.x + look[0] * 50,
        cameraStart.y + look[1] * 50,
        cameraStart.z + look[2] * 50,
      ];
      fov = 74;
      if (name === "ads") {
        input.ads = true;
        fov = 52;
      }
      if (name === "sprint") {
        player.sprinting = true;
        player.speed = 6;
      }
      if (name === "fire") {
        weapon.debug.flash = true;
        if (options.wads) {
          input.ads = true;
          fov = 52;
        }
      }
      if (name === "reload" || name === "empty") {
        weapon.debug.reloadT = options.wt != null ? +options.wt : 0.62;
        weapon.debug.empty = name === "empty";
      }
      if (name === "empty") weapon.ammo = 0;
    }

    weapon.snap();
    weapon.update(0.016);
    weapon.snap();
    if (setShotHook) {
      setShotHook({
        cam: options.cam || [...cameraPosition, ...target].join(","),
        fov: options.fov || fov,
        exposure: options.exposure,
      });
    }

    return {
      cam: cameraPosition,
      target,
    };
  }

  window.__setShot = (options) => {
    if (options && options.wpose) applyPose(options.wpose, options);
    else if (setShotHook) setShotHook(options);
  };

  const initial = applyPose(ctx.params.wpose || "hip", ctx.params);
  return {
    cam: initial.cam,
    target: initial.target,
    update(dt) {
      weapon.update(dt);
      if (currentPose === "fire") weapon.debug.flash = true;
    },
  };
}



