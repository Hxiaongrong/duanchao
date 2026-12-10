// 断潮 · level/level.js
// 港口关卡：堆场、仓库、码头、外围闸门的几何、碰撞、导航与更新数据。

import * as THREE from "../vendor/three.module.js";
import {
  boxGeometryWorldUv,
  flattenGroup,
  tubeGeometryAlongCurve,
  shadowMesh,
  chamferedBoxGeometry,
  cylinderGeometryWorldUv,
} from "../core/config.js";
import {
  registerCargoProps,
  registerIndustrialProps,
  registerPropBuilder,
  registerVehicleProps,
} from "../props/props.js";

// 注册关卡用到的道具构建器。
registerIndustrialProps(registerPropBuilder);
registerCargoProps(registerPropBuilder);
registerVehicleProps(registerPropBuilder);

const NON_COLLIDING_PROPS = new Set(["traffic_cone", "jerry_can"]);

// 集装箱尺寸到道具名、高度和长度的映射。
const CONTAINER_PROP_BY_LENGTH = {
  20: "container20",
  40: "container40",
  hc: "container40hc",
};
const CONTAINER_HEIGHT_BY_PROP = {
  container20: 2.59,
  container40: 2.59,
  container40hc: 2.9,
};
const CONTAINER_LENGTH_BY_PROP = {
  container20: 6.06,
  container40: 12.19,
  container40hc: 12.19,
};

// 标签图集的边距。
const LABEL_ATLAS_PADDING = 4;

class LabelAtlasBuilder {
  static build(root, options) {
    return new LabelAtlasBuilder(root, options).buildAtlas();
  }

  constructor(root, { scale = 0.5, maxWidth = 2048 } = {}) {
    this.root = root;
    this.scale = scale;
    this.maxWidth = maxWidth;
    this.materialsToMeshes = new Map();
    this.entries = [];
    this.atlasWidth = 0;
    this.atlasHeight = 0;
  }

  emptyResult() {
    return {
      count: 0,
      material: null,
      update() {},
    };
  }

  buildAtlas() {
    if (typeof document === "undefined") return this.emptyResult();
    this.collectMaterials();
    if (this.materialsToMeshes.size < 2) return this.emptyResult();
    this.prepareEntries();
    this.layoutEntries();
    if (this.atlasHeight > 4096) return this.emptyResult();

    const canvas = document.createElement("canvas");
    canvas.width = this.atlasWidth;
    canvas.height = this.atlasHeight;
    const context = canvas.getContext("2d");
    const paintAtlas = () => {
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.globalAlpha = 1;
      context.globalCompositeOperation = "source-over";
      context.clearRect(0, 0, this.atlasWidth, this.atlasHeight);
      for (const entry of this.entries) {
        context.drawImage(
          entry.image,
          entry.x - LABEL_ATLAS_PADDING,
          entry.y - LABEL_ATLAS_PADDING,
          entry.width + 2 * LABEL_ATLAS_PADDING,
          entry.height + 2 * LABEL_ATLAS_PADDING,
        );
        context.clearRect(entry.x, entry.y, entry.width, entry.height);
        context.drawImage(entry.image, entry.x, entry.y, entry.width, entry.height);
        entry.version = entry.material.map.version;
      }
    };
    paintAtlas();

    const sourceMaterial = this.entries[0].material;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = sourceMaterial.map.colorSpace;
    texture.anisotropy = sourceMaterial.map.anisotropy;
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;

    const atlasMaterial = sourceMaterial.clone();
    atlasMaterial.map = texture;
    atlasMaterial.name = "label_atlas";

    const geometryCache = new Map();
    for (const entry of this.entries) {
      const u0 = entry.x / this.atlasWidth;
      const u1 = (entry.x + entry.width) / this.atlasWidth;
      const v1 = 1 - entry.y / this.atlasHeight;
      const v0 = 1 - (entry.y + entry.height) / this.atlasHeight;
      for (const mesh of this.materialsToMeshes.get(entry.material)) {
        const cacheKey = mesh.geometry.uuid + "|" + entry.material.uuid;
        let geometry = geometryCache.get(cacheKey);
        if (!geometry) {
          geometry = mesh.geometry.clone();
          const uv = geometry.attributes.uv;
          if (uv) {
            for (let index = 0; index < uv.count; index++) {
              uv.setXY(
                index,
                u0 + THREE.MathUtils.clamp(uv.getX(index), 0, 1) * (u1 - u0),
                v0 + THREE.MathUtils.clamp(uv.getY(index), 0, 1) * (v1 - v0),
              );
            }
            uv.needsUpdate = true;
          }
          geometryCache.set(cacheKey, geometry);
        }
        mesh.geometry = geometry;
        mesh.material = atlasMaterial;
      }
    }

    let elapsed = 0;
    return {
      count: this.entries.length,
      material: atlasMaterial,
      size: [this.atlasWidth, this.atlasHeight],
      update: (delta) => {
        if (elapsed > 8) return;
        elapsed += delta;
        for (const entry of this.entries) {
          if (entry.material.map.version !== entry.version) {
            paintAtlas();
            texture.needsUpdate = true;
            break;
          }
        }
      },
    };
  }

  collectMaterials() {
    this.root.traverse((node) => {
      if (!node.isMesh || Array.isArray(node.material)) return;
      const material = node.material;
      if (!material || material.name !== "label" || !material.map || !material.map.image || !material.map.image.width) {
        return;
      }
      let ancestor = node;
      let skip = false;
      while (ancestor) {
        if (ancestor.userData && ancestor.userData.noMerge) {
          skip = true;
          break;
        }
        ancestor = ancestor.parent;
      }
      if (skip) return;
      if (!this.materialsToMeshes.has(material)) this.materialsToMeshes.set(material, []);
      this.materialsToMeshes.get(material).push(node);
    });
  }

  prepareEntries() {
    this.entries = [...this.materialsToMeshes.keys()].map((material) => {
      const image = material.map.image;
      return {
        material,
        image,
        width: Math.max(4, Math.ceil(image.width * this.scale)),
        height: Math.max(4, Math.ceil(image.height * this.scale)),
      };
    });
    this.entries.sort((a, b) => b.height - a.height || b.width - a.width);
  }

  layoutEntries() {
    let cursorX = 0;
    let cursorY = 0;
    let rowHeight = 0;
    for (const entry of this.entries) {
      const limitedWidth = Math.min(entry.width, this.maxWidth - 2 * LABEL_ATLAS_PADDING);
      if (limitedWidth < entry.width) {
        entry.height = Math.max(4, Math.round((entry.height * limitedWidth) / entry.width));
        entry.width = limitedWidth;
      }
      if (cursorX + entry.width + 2 * LABEL_ATLAS_PADDING > this.maxWidth) {
        cursorX = 0;
        cursorY += rowHeight;
        rowHeight = 0;
      }
      entry.x = cursorX + LABEL_ATLAS_PADDING;
      entry.y = cursorY + LABEL_ATLAS_PADDING;
      cursorX += entry.width + 2 * LABEL_ATLAS_PADDING;
      rowHeight = Math.max(rowHeight, entry.height + 2 * LABEL_ATLAS_PADDING);
    }
    this.atlasWidth = this.maxWidth;
    this.atlasHeight = THREE.MathUtils.ceilPowerOfTwo(Math.max(16, cursorY + rowHeight));
  }
}

// 关卡场景构建器：统一管理静态/动态根节点、材质、碰撞、道具与随机数。
class LevelSceneBuilder {
  constructor(ctx) {
    this.ctx = ctx;
    this.staticRoot = new THREE.Group();
    this.staticRoot.name = "level-static";
    this.dynamicRoot = new THREE.Group();
    this.dynamicRoot.name = "level-dynamic";
    this.metalRects = [];
    this.updaters = [];
    this.placed = [];
    this.rng = ctx.rng && ctx.rng.fork ? ctx.rng.fork() : Math.random;
    this.boundsScratch = new THREE.Box3();
  }

  randomRange(min, max) {
    return min + (max - min) * this.rng();
  }

  getMaterial(name, options) {
    return this.ctx.mats.get(name, options);
  }

  getInteriorMaterial(name, options) {
    return this.ctx.mats.get(name, {
      interior: true,
      ...(options || {}),
    });
  }

  resolveMaterial(material) {
    return typeof material === "string" ? this.getMaterial(material) : material;
  }

  addMesh(mesh, material, options = {}) {
    const rendered = shadowMesh(mesh, this.resolveMaterial(material), {
      cast: options.castShadow !== false,
      recv: options.receiveShadow !== false,
    });
    if (options.position) {
      rendered.position.set(options.position[0], options.position[1], options.position[2]);
    }
    if (options.rotation) {
      rendered.rotation.set(options.rotation[0] || 0, options.rotation[1] || 0, options.rotation[2] || 0);
    }
    (options.parent || this.staticRoot).add(rendered);
    return rendered;
  }

  addBox(material, width, height, depth, x, y, z, options = {}) {
    const geometry = options.bevel
      ? chamferedBoxGeometry(width, height, depth, options.bevel)
      : boxGeometryWorldUv(width, height, depth);
    return this.addMesh(geometry, material, {
      ...options,
      position: [x, y, z],
    });
  }

  addSlab(material, minX, minY, minZ, maxX, maxY, maxZ, options = {}) {
    return this.addBox(
      material,
      Math.abs(maxX - minX),
      Math.abs(maxY - minY),
      Math.abs(maxZ - minZ),
      (minX + maxX) / 2,
      (minY + maxY) / 2,
      (minZ + maxZ) / 2,
      options,
    );
  }

  addCylinder(material, radius, height, x, y, z, options = {}) {
    const geometry = cylinderGeometryWorldUv(
      options.radiusTop ?? radius,
      radius,
      height,
      options.segments || 12,
      !!options.openEnded,
    );
    const rotation =
      options.axis === "x"
        ? [0, 0, Math.PI / 2]
        : options.axis === "z"
          ? [Math.PI / 2, 0, 0]
          : options.rotation || [0, 0, 0];
    return this.addMesh(geometry, material, {
      ...options,
      position: [x, y, z],
      rotation,
    });
  }

  addTube(material, points, radius = 0.03, options = {}) {
    return this.addMesh(
      tubeGeometryAlongCurve(points, radius, options.radialSegments || 6, false, options.tension ?? 0.5),
      material,
      options,
    );
  }

  addRod(material, from, to, radius = 0.015, options = {}) {
    const start = new THREE.Vector3(...from);
    const end = new THREE.Vector3(...to);
    const length = start.distanceTo(end);
    const geometry = cylinderGeometryWorldUv(radius, radius, length, options.segments || 6);
    const rod = this.addMesh(geometry, material, options);
    rod.position.copy(start).add(end).multiplyScalar(0.5);
    rod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.sub(start).normalize());
    return rod;
  }

  addIBeam(
    material,
    axis,
    length,
    x,
    y,
    z,
    {
      depth = 0.4,
      width = 0.2,
      flangeThickness = 0.02,
      webThickness = 0.012,
      depthAxis = null,
      rotation = null,
    } = {},
  ) {
    const group = new THREE.Group();
    group.position.set(x, y, z);
    if (rotation) {
      group.rotation.set(rotation[0] || 0, rotation[1] || 0, rotation[2] || 0);
    }
    const resolvedDepthAxis = depthAxis || (axis === "y" ? "z" : "y");
    const widthAxis = ["x", "y", "z"].find(
      (candidate) => candidate !== axis && candidate !== resolvedDepthAxis,
    );
    const point = (axialPosition, depthPosition, widthPosition) => {
      const result = {};
      result[axis] = axialPosition;
      result[resolvedDepthAxis] = depthPosition;
      result[widthAxis] = widthPosition;
      return [result.x, result.y, result.z];
    };
    const depthOffset = (offset) => {
      const result = { x: 0, y: 0, z: 0 };
      result[resolvedDepthAxis] = offset;
      return [result.x, result.y, result.z];
    };
    const resolvedMaterial = this.resolveMaterial(material);
    for (const side of [-1, 1]) {
      this.addMesh(boxGeometryWorldUv(...point(length, flangeThickness, width)), resolvedMaterial, {
        parent: group,
        position: depthOffset(side * (depth / 2 - flangeThickness / 2)),
      });
    }
    this.addMesh(
      boxGeometryWorldUv(...point(length, depth - 2 * flangeThickness, webThickness)),
      resolvedMaterial,
      { parent: group },
    );
    this.staticRoot.add(group);
    return group;
  }

  addQuad(material, width, height, x, y, z, orientation = "z+", roll = 0) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.position.set(x, y, z);
    if (orientation === "z-") {
      mesh.rotation.y = Math.PI;
    } else if (orientation === "x+") {
      mesh.rotation.y = Math.PI / 2;
    } else if (orientation === "x-") {
      mesh.rotation.y = -Math.PI / 2;
    } else if (orientation === "y+") {
      mesh.rotation.x = -Math.PI / 2;
      mesh.rotation.z = roll;
    }
    this.staticRoot.add(mesh);
    return mesh;
  }

  addDecal(name, size, x, y, z, orientation, roll) {
    try {
      const decal = this.ctx.mats.decal(name);
      if (!decal || !decal.material) return null;
      return this.addQuad(decal.material, size, size / (decal.aspect || 1), x, y, z, orientation, roll);
    } catch {
      return null;
    }
  }

  addLabel(text, size, x, y, z, orientation, options) {
    try {
      const label = this.ctx.mats.label(text, options || {});
      if (!label || !label.material) return null;
      return this.addQuad(label.material, size * (label.aspect || 4), size, x, y, z, orientation);
    } catch {
      return null;
    }
  }

  addCollider(minX, minY, minZ, maxX, maxY, maxZ, surface = "concrete", options = {}) {
    return this.ctx.physics.addBox([minX, minY, minZ], [maxX, maxY, maxZ], {
      surface,
      ...options,
    });
  }

  addPropColliders(object, yaw, options = {}) {
    const sourceColliders = object.userData.colliders || [];
    const rotated = Math.abs(Math.sin(2 * yaw)) > 0.2;
    for (const originalCollider of sourceColliders) {
      let colliders = [originalCollider];
      if (rotated) {
        const sizeX = originalCollider.max[0] - originalCollider.min[0];
        const sizeZ = originalCollider.max[2] - originalCollider.min[2];
        const splitAxis = sizeX >= sizeZ ? 0 : 2;
        const longSide = Math.max(sizeX, sizeZ);
        const shortSide = Math.max(0.25, Math.min(sizeX, sizeZ));
        const pieces = Math.min(10, Math.max(1, Math.round(longSide / shortSide)));
        if (pieces > 1) {
          colliders = [];
          for (let index = 0; index < pieces; index++) {
            const min = originalCollider.min.slice();
            const max = originalCollider.max.slice();
            min[splitAxis] = originalCollider.min[splitAxis] + (longSide * index) / pieces;
            max[splitAxis] = originalCollider.min[splitAxis] + (longSide * (index + 1)) / pieces;
            colliders.push({
              min,
              max,
              surface: originalCollider.surface,
            });
          }
        }
      }
      for (const collider of colliders) {
        this.boundsScratch.min.set(collider.min[0], collider.min[1], collider.min[2]);
        this.boundsScratch.max.set(collider.max[0], collider.max[1], collider.max[2]);
        this.boundsScratch.applyMatrix4(object.matrixWorld);
        if (
          !(
            this.boundsScratch.max.y - this.boundsScratch.min.y < 0.2 &&
            this.boundsScratch.max.y < 0.3
          )
        ) {
          if (rotated) {
            const insetX = (this.boundsScratch.max.x - this.boundsScratch.min.x) * 0.07;
            const insetZ = (this.boundsScratch.max.z - this.boundsScratch.min.z) * 0.07;
            this.boundsScratch.min.x += insetX;
            this.boundsScratch.max.x -= insetX;
            this.boundsScratch.min.z += insetZ;
            this.boundsScratch.max.z -= insetZ;
          }
          this.ctx.physics.addBox(this.boundsScratch.min, this.boundsScratch.max, {
            surface: collider.surface || originalCollider.surface || "metal",
            ...(options.colliderOptions || {}),
          });
        }
      }
    }
  }

  placeProp(type, x, z, yaw = 0, options = {}, y = 0, placementOptions = {}) {
    const prop = this.ctx.props.build(type, options);
    prop.position.set(x, y, z);
    prop.rotation.y = yaw;
    (placementOptions.dynamic ? this.dynamicRoot : this.staticRoot).add(prop);
    prop.updateMatrixWorld(true);
    if (!placementOptions.skipCollision && !NON_COLLIDING_PROPS.has(type)) {
      this.addPropColliders(prop, yaw, placementOptions);
    }
    if (typeof prop.userData.update === "function") {
      this.updaters.push((delta) => prop.userData.update(delta));
    }
    this.placed.push({
      name: type,
      x,
      y,
      z,
      yaw,
    });
    return prop;
  }

  addStairs(x, z, yaw = 0, y = 0, options = {}) {
    const stairs = this.placeProp("stairs_metal", x, z, yaw, options, y);
    const alongX = Math.abs(Math.cos(yaw)) > 0.5;
    this.metalRects.push(
      alongX ? [x - 1.5, z - 0.5, x + 1.5, z + 0.5] : [x - 0.5, z - 1.5, x + 0.5, z + 1.5],
    );
    return stairs;
  }

  addCatwalk(x, z, yaw = 0, y = 0, options = {}, rails = [true, true]) {
    const railMode = rails[0] && rails[1] ? "both" : rails[0] ? "left" : rails[1] ? "right" : "none";
    const catwalk = this.placeProp(
      "catwalk",
      x,
      z,
      yaw,
      {
        ...options,
        rails: railMode,
      },
      y,
    );
    const alongX = Math.abs(Math.cos(yaw)) > 0.5;
    const halfX = alongX ? 1.5 : 0.6;
    const halfZ = alongX ? 0.6 : 1.5;
    this.metalRects.push([x - halfX, z - halfZ, x + halfX, z + halfZ]);
    return catwalk;
  }

  stackContainers(x, z, layers, yaw = 0, jitter = 1) {
    let topY = 0;
    const objects = [];
    for (let index = 0; index < layers.length; index++) {
      const [size, color, layerOptions = {}] = layers[index];
      const propName = CONTAINER_PROP_BY_LENGTH[size];
      const offsetX = (layerOptions.dx || 0) + (index ? this.randomRange(-0.05, 0.05) * jitter : 0);
      const offsetZ = (layerOptions.dz || 0) + (index ? this.randomRange(-0.04, 0.04) * jitter : 0);
      const itemYaw =
        yaw + this.randomRange(-1, 1) * 0.022 * jitter * (index ? 0.6 : 1) + (layerOptions.flip ? Math.PI : 0);
      const container = this.placeProp(
        propName,
        x + offsetX,
        z + offsetZ,
        itemYaw,
        {
          color,
          seed: Math.floor(this.randomRange(1, 99999)),
          wear: layerOptions.wear ?? this.randomRange(0.2, 0.85),
          doors: layerOptions.doors || 0,
        },
        topY,
      );
      const length = CONTAINER_LENGTH_BY_PROP[propName];
      const height = CONTAINER_HEIGHT_BY_PROP[propName];
      const alongX = Math.abs(Math.cos(yaw)) > 0.5;
      const halfX = (alongX ? length : 2.44) / 2;
      const halfZ = (alongX ? 2.44 : length) / 2;
      this.metalRects.push([
        x + offsetX - halfX,
        z + offsetZ - halfZ,
        x + offsetX + halfX,
        z + offsetZ + halfZ,
      ]);
      if (layerOptions.reefer) {
        const unitOffset = -(length / 2 + 0.2);
        const cosYaw = Math.cos(itemYaw);
        const sinYaw = Math.sin(itemYaw);
        this.placeProp(
          "reefer_unit",
          x + offsetX + unitOffset * cosYaw,
          z + offsetZ - unitOffset * sinYaw,
          itemYaw,
          {
            seed: index + 3,
          },
          topY + 0.14,
        );
      }
      objects.push(container);
      topY += height;
    }
    return {
      top: topY,
      objs: objects,
    };
  }

  isMetal(x, z) {
    for (const rect of this.metalRects) {
      if (x >= rect[0] && x <= rect[2] && z >= rect[1] && z <= rect[3]) return true;
    }
    return false;
  }
}

// ---------------------------------------------------------------------------
// 仓库区域常量
// ---------------------------------------------------------------------------
const SHED_BOUNDS = {
  X0: -16,
  X1: 12,
  Z0: -28,
  Z1: -11,
  EAVE: 7,
  RIDGE: 9.5,
  ZR: -19.5,
  FLOOR: 0.03,
};
const SHED_BAY_STOPS = [-16, -11.1, -6.2, -0.8, 5.6, 12];
const SHED_SIDE_ROOM = {
  x0: -6,
  x1: -1,
  h: 5,
};
const SHED_REAR_ROOM = {
  z0: -22,
  z1: -17,
  h: 4.5,
};
const SKYLIGHT_OPENINGS = [
  ["S", 1, 4],
  ["S", 2, 5],
  ["S", 1, 11],
  ["S", 2, 15],
  ["S", 3, 8],
  ["N", 2, 7],
  ["N", 1, 13],
  ["N", 3, 17],
];
const ROOF_SEGMENT_STOPS = [-0.04, 0.25, 0.5, 0.75, 1];
const ROOF_PANEL_COLUMNS = 20;
const SHED_RAILING_BOTTOM = 5.45;
const SHED_RAILING_TOP = 6.8;

// 仓库：主体钢结构、屋顶采光带、办公室与吊扇。
class ShedBuilder {
  constructor(scene) {
    this.scene = scene;
    this.fan = null;
    this.lights = [];
    this.skylights = [];
    this.relayPos = null;
  }

  update(delta) {
    this.fan.rotation.x += delta * 1.7;
  }

  build() {
    const scene = this.scene;
    const { X0, X1, Z0, Z1, EAVE, RIDGE, ZR, FLOOR } = SHED_BOUNDS;
    const halfDepth = (Z1 - Z0) / 2;
    const rise = RIDGE - EAVE;
    const slopeAngle = Math.atan2(rise, halfDepth);
    const slopeLength = Math.hypot(halfDepth, rise);
    const roofHeightAt = (position) => EAVE + rise * (1 - Math.abs(position - ZR) / halfDepth);
    const exteriorRoofMaterial = scene.getMaterial("corrugated_roof");
    const interiorRoofMaterial = scene.getInteriorMaterial("corrugated_roof");
    const exteriorConcreteMaterial = scene.getMaterial("concrete");
    const interiorPaintedConcreteMaterial = scene.getInteriorMaterial("concrete_painted");
    const interiorGreyPaintMaterial = scene.getInteriorMaterial("paint_grey");
    const interiorGalvanizedMaterial = scene.getInteriorMaterial("steel_galv");
    const exteriorGalvanizedMaterial = scene.getMaterial("steel_galv");
    const interiorDarkSteelMaterial = scene.getInteriorMaterial("steel_dark");
    const WALL_THICKNESS = 0.25;

    scene.addSlab(
      scene.getInteriorMaterial("floor_epoxy"),
      X0,
      -0.25,
      Z0,
      X1,
      FLOOR,
      Z1,
      { castShadow: false },
    );
    scene.addCollider(X0, -0.5, Z0, X1, FLOOR, Z1, "concrete");
    scene.addSlab(
      exteriorConcreteMaterial,
      SHED_SIDE_ROOM.x0 - 0.4,
      -0.2,
      Z1,
      SHED_SIDE_ROOM.x1 + 0.4,
      0.02,
      Z1 + 1.4,
      { castShadow: false },
    );
    scene.addSlab(
      exteriorConcreteMaterial,
      X1,
      -0.2,
      SHED_REAR_ROOM.z0 - 0.4,
      X1 + 1.4,
      0.02,
      SHED_REAR_ROOM.z1 + 0.4,
      { castShadow: false },
    );

    const buildWallAlongX = (zPlane, normalSign, xStart, xEnd, yStart, yEnd) => {
      if (xEnd - xStart < 0.02 || yEnd - yStart < 0.02) return;
      const exteriorFace = zPlane;
      const interiorFace = zPlane - normalSign * WALL_THICKNESS;
      if (yStart < 1.2) {
        const midFace = zPlane - normalSign * WALL_THICKNESS * 0.5;
        scene.addSlab(
          exteriorConcreteMaterial,
          xStart,
          FLOOR - 0.2,
          Math.min(exteriorFace, midFace),
          xEnd,
          Math.min(1.2, yEnd),
          Math.max(exteriorFace, midFace),
          { bevel: 0.015 },
        );
        scene.addSlab(
          interiorPaintedConcreteMaterial,
          xStart,
          FLOOR - 0.2,
          Math.min(midFace, interiorFace),
          xEnd,
          Math.min(1.2, yEnd),
          Math.max(midFace, interiorFace),
          { bevel: 0.015 },
        );
      }
      const panelBottom = Math.max(yStart, 1.2);
      if (yEnd <= panelBottom) return;
      scene.addSlab(
        exteriorRoofMaterial,
        xStart,
        panelBottom - 0.03,
        Math.min(exteriorFace + normalSign * 0.02, exteriorFace + normalSign * 0.06),
        xEnd,
        yEnd,
        Math.max(exteriorFace + normalSign * 0.02, exteriorFace + normalSign * 0.06),
      );
      scene.addSlab(
        interiorRoofMaterial,
        xStart,
        panelBottom,
        Math.min(exteriorFace - normalSign * 0.1, exteriorFace - normalSign * 0.13),
        xEnd,
        yEnd,
        Math.max(exteriorFace - normalSign * 0.1, exteriorFace - normalSign * 0.13),
      );
    };

    const buildWallAlongZ = (xPlane, normalSign, zStart, zEnd, yStart, yEnd) => {
      if (zEnd - zStart < 0.02 || yEnd - yStart < 0.02) return;
      const exteriorFace = xPlane;
      const interiorFace = xPlane - normalSign * WALL_THICKNESS;
      if (yStart < 1.2) {
        const midFace = xPlane - normalSign * WALL_THICKNESS * 0.5;
        scene.addSlab(
          exteriorConcreteMaterial,
          Math.min(exteriorFace, midFace),
          FLOOR - 0.2,
          zStart,
          Math.max(exteriorFace, midFace),
          Math.min(1.2, yEnd),
          zEnd,
          { bevel: 0.015 },
        );
        scene.addSlab(
          interiorPaintedConcreteMaterial,
          Math.min(midFace, interiorFace),
          FLOOR - 0.2,
          zStart,
          Math.max(midFace, interiorFace),
          Math.min(1.2, yEnd),
          zEnd,
          { bevel: 0.015 },
        );
      }
      const panelBottom = Math.max(yStart, 1.2);
      if (yEnd <= panelBottom) return;
      scene.addSlab(
        exteriorRoofMaterial,
        Math.min(exteriorFace + normalSign * 0.02, exteriorFace + normalSign * 0.06),
        panelBottom - 0.03,
        zStart,
        Math.max(exteriorFace + normalSign * 0.02, exteriorFace + normalSign * 0.06),
        yEnd,
        zEnd,
      );
      scene.addSlab(
        interiorRoofMaterial,
        Math.min(exteriorFace - normalSign * 0.1, exteriorFace - normalSign * 0.13),
        panelBottom,
        zStart,
        Math.max(exteriorFace - normalSign * 0.1, exteriorFace - normalSign * 0.13),
        yEnd,
        zEnd,
      );
    };

    const buildRailingAlongX = (
      zPlane,
      normalSign,
      xStart,
      xEnd,
      yStart,
      yEnd,
      tilt = 0.25,
      spacing = 0.45,
      postSize = 0.26,
    ) => {
      const barCount = Math.max(1, Math.floor((yEnd - yStart - 0.1) / spacing));
      for (let index = 0; index <= barCount; index++) {
        const barY = yStart + 0.08 + ((yEnd - yStart - 0.16) * index) / barCount;
        scene.addBox(
          exteriorGalvanizedMaterial,
          xEnd - xStart,
          0.018,
          postSize,
          (xStart + xEnd) / 2,
          barY,
          zPlane - normalSign * 0.06,
          { rotation: [normalSign * tilt, 0, 0] },
        );
      }
      for (const postX of [xStart + 0.03, xEnd - 0.03, (xStart + xEnd) / 2]) {
        scene.addSlab(
          exteriorGalvanizedMaterial,
          postX - 0.03,
          yStart,
          zPlane - normalSign * 0.2,
          postX + 0.03,
          yEnd,
          zPlane + normalSign * 0.06,
        );
      }
      scene.addSlab(
        exteriorGalvanizedMaterial,
        xStart,
        yStart - 0.05,
        zPlane - normalSign * 0.2,
        xEnd,
        yStart,
        zPlane + normalSign * 0.07,
      );
      scene.addSlab(
        exteriorGalvanizedMaterial,
        xStart,
        yEnd,
        zPlane - normalSign * 0.2,
        xEnd,
        yEnd + 0.05,
        zPlane + normalSign * 0.07,
      );
    };

    const buildRailingAlongZ = (
      xPlane,
      normalSign,
      zStart,
      zEnd,
      yStart,
      yEnd,
      tilt = 0.5,
      spacing = 0.45,
      postSize = 0.26,
    ) => {
      const barCount = Math.max(1, Math.floor((yEnd - yStart - 0.1) / spacing));
      for (let index = 0; index <= barCount; index++) {
        const barY = yStart + 0.08 + ((yEnd - yStart - 0.16) * index) / barCount;
        scene.addBox(
          exteriorGalvanizedMaterial,
          postSize,
          0.018,
          zEnd - zStart,
          xPlane - normalSign * 0.06,
          barY,
          (zStart + zEnd) / 2,
          { rotation: [0, 0, -normalSign * tilt] },
        );
      }
      for (const postZ of [zStart + 0.03, zEnd - 0.03, (zStart + zEnd) / 2]) {
        scene.addSlab(
          exteriorGalvanizedMaterial,
          xPlane - normalSign * 0.2,
          yStart,
          postZ - 0.03,
          xPlane + normalSign * 0.06,
          yEnd,
          postZ + 0.03,
        );
      }
      scene.addSlab(
        exteriorGalvanizedMaterial,
        xPlane - normalSign * 0.2,
        yStart - 0.05,
        zStart,
        xPlane + normalSign * 0.07,
        yStart,
        zEnd,
      );
      scene.addSlab(
        exteriorGalvanizedMaterial,
        xPlane - normalSign * 0.2,
        yEnd,
        zStart,
        xPlane + normalSign * 0.07,
        yEnd + 0.05,
        zEnd,
      );
    };

    for (let bayIndex = 0; bayIndex < SHED_BAY_STOPS.length - 1; bayIndex++) {
      const bayStart = SHED_BAY_STOPS[bayIndex];
      const bayEnd = SHED_BAY_STOPS[bayIndex + 1];
      if (bayIndex === 2) {
        buildWallAlongX(Z1, 1, bayStart, SHED_SIDE_ROOM.x0, 0, EAVE);
        buildWallAlongX(Z1, 1, SHED_SIDE_ROOM.x1, bayEnd, 0, EAVE);
        buildWallAlongX(Z1, 1, SHED_SIDE_ROOM.x0, SHED_SIDE_ROOM.x1, SHED_SIDE_ROOM.h, EAVE);
      } else {
        buildWallAlongX(Z1, 1, bayStart, bayEnd, 0, SHED_RAILING_BOTTOM - 0.05);
        buildWallAlongX(Z1, 1, bayStart, bayEnd, SHED_RAILING_TOP + 0.05, EAVE);
        buildRailingAlongX(
          Z1,
          1,
          bayStart + 0.15,
          bayEnd - 0.15,
          SHED_RAILING_BOTTOM,
          SHED_RAILING_TOP,
        );
      }
    }
    buildWallAlongX(Z0, -1, X0, X1, 0, EAVE);
    scene.addSlab(
      scene.getInteriorMaterial("paint_grey"),
      6.2,
      FLOOR,
      Z0 + WALL_THICKNESS,
      7.2,
      2.1,
      Z0 + WALL_THICKNESS + 0.04,
    );
    scene.addSlab(
      scene.getMaterial("paint_grey"),
      6.2,
      0,
      Z0 - 0.09,
      7.2,
      2.1,
      Z0 - 0.05,
    );
    buildWallAlongZ(X0, -1, Z0, Z1, 0, EAVE);
    buildWallAlongZ(X1, 1, Z0, SHED_REAR_ROOM.z0, 0, SHED_RAILING_BOTTOM - 0.05);

    const doorOpening = {
      z0: -15.55,
      z1: -13.35,
      y0: 3.3,
    };
    buildWallAlongZ(X1, 1, SHED_REAR_ROOM.z1, doorOpening.z0, 0, SHED_RAILING_BOTTOM - 0.05);
    buildWallAlongZ(X1, 1, doorOpening.z1, Z1, 0, SHED_RAILING_BOTTOM - 0.05);
    buildWallAlongZ(X1, 1, doorOpening.z0, doorOpening.z1, 0, doorOpening.y0);
    scene.addBox(
      exteriorRoofMaterial,
      0.03,
      1.5,
      1.05,
      X1 + 0.2,
      doorOpening.y0 - 0.55,
      doorOpening.z0 + 0.5,
      { rotation: [0.25, 0.1, -0.22] },
    );
    scene.addBox(
      exteriorRoofMaterial,
      1,
      0.03,
      2,
      X1 + 1.3,
      0.05,
      doorOpening.z0 + 1.6,
      { rotation: [0.02, 0.5, 0.03] },
    );
    for (const doorZ of [doorOpening.z0, doorOpening.z1]) {
      scene.addSlab(
        interiorGalvanizedMaterial,
        X1 - 0.16,
        doorOpening.y0,
        doorZ - 0.03,
        X1 - 0.1,
        SHED_RAILING_BOTTOM - 0.05,
        doorZ + 0.03,
      );
    }
    buildWallAlongZ(
      X1,
      1,
      SHED_REAR_ROOM.z0,
      SHED_REAR_ROOM.z1,
      SHED_REAR_ROOM.h,
      SHED_RAILING_BOTTOM - 0.05,
    );
    buildWallAlongZ(X1, 1, Z0, Z1, SHED_RAILING_TOP + 0.05, EAVE);
    for (const [railingStart, railingEnd] of [
      [Z0 + 0.3, -22.45],
      [-22.15, -16.85],
      [-16.55, Z1 - 0.3],
    ]) {
      buildRailingAlongZ(
        X1,
        1,
        railingStart,
        railingEnd,
        SHED_RAILING_BOTTOM,
        SHED_RAILING_TOP,
      );
    }

    const fanOpening = {
      y: 8.02,
      radius: 0.56,
    };
    const buildGableEnd = (xPlane, normalSign, hasFanHole) => {
      const addGableShell = (depth, material, offset) => {
        const shape = new THREE.Shape();
        shape.moveTo(-(Z1 + 0.05), EAVE - 0.02);
        shape.lineTo(-ZR, RIDGE);
        shape.lineTo(-(Z0 - 0.05), EAVE - 0.02);
        shape.closePath();
        if (hasFanHole) {
          const hole = new THREE.Path();
          hole.absarc(-ZR, fanOpening.y, fanOpening.radius, 0, Math.PI * 2, true);
          shape.holes.push(hole);
        }
        const geometry = new THREE.ExtrudeGeometry(shape, {
          depth,
          bevelEnabled: false,
          curveSegments: 20,
        });
        geometry.rotateY(Math.PI / 2);
        geometry.translate(xPlane + offset, 0, 0);
        scene.addMesh(geometry, material);
      };
      addGableShell(0.04, exteriorRoofMaterial, normalSign > 0 ? 0.02 : -0.06);
      addGableShell(0.03, interiorRoofMaterial, normalSign > 0 ? -0.13 : 0.1);
    };
    buildGableEnd(X1, 1, true);
    buildGableEnd(X0, -1, false);

    scene.addCollider(X0, 0, Z1 - WALL_THICKNESS, SHED_SIDE_ROOM.x0, EAVE, Z1 + 0.06, "metal");
    scene.addCollider(SHED_SIDE_ROOM.x1, 0, Z1 - WALL_THICKNESS, X1, EAVE, Z1 + 0.06, "metal");
    scene.addCollider(
      SHED_SIDE_ROOM.x0,
      SHED_SIDE_ROOM.h - 0.5,
      Z1 - 0.6,
      SHED_SIDE_ROOM.x1,
      EAVE,
      Z1 + 0.06,
      "metal",
    );
    scene.addCollider(X0, 0, Z0 - 0.06, X1, EAVE, Z0 + WALL_THICKNESS, "metal");
    scene.addCollider(X0 - 0.06, 0, Z0, X0 + WALL_THICKNESS, RIDGE, Z1, "metal");
    scene.addCollider(X1 - WALL_THICKNESS, 0, Z0, X1 + 0.06, RIDGE, SHED_REAR_ROOM.z0, "metal");
    scene.addCollider(X1 - WALL_THICKNESS, 0, SHED_REAR_ROOM.z1, X1 + 0.06, RIDGE, -15.55, "metal");
    scene.addCollider(X1 - WALL_THICKNESS, 0, -13.35, X1 + 0.06, RIDGE, Z1, "metal");
    scene.addCollider(X1 - WALL_THICKNESS, 0, -15.55, X1 + 0.06, 3.3, -13.35, "metal");
    scene.addCollider(X1 - WALL_THICKNESS, 5.4, -15.55, X1 + 0.06, RIDGE, -13.35, "metal");
    scene.addCollider(
      X1 - WALL_THICKNESS,
      SHED_REAR_ROOM.h,
      SHED_REAR_ROOM.z0,
      X1 + 0.06,
      RIDGE,
      SHED_REAR_ROOM.z1,
      "metal",
    );

    const skylights = [];
    const roofPanelWidth = (X1 - X0 + 0.6) / ROOF_PANEL_COLUMNS;
    const roofStartX = X0 - 0.3;
    for (const sideName of ["S", "N"]) {
      const sideSign = sideName === "S" ? 1 : -1;
      const panelRotation = [sideSign * slopeAngle, 0, 0];
      const slopeCos = Math.cos(slopeAngle);
      const slopeSin = sideSign * Math.sin(slopeAngle);
      for (let segmentIndex = 0; segmentIndex < 4; segmentIndex++) {
        const startFraction = ROOF_SEGMENT_STOPS[segmentIndex];
        const endFraction = ROOF_SEGMENT_STOPS[segmentIndex + 1];
        const midFraction = (startFraction + endFraction) / 2;
        const panelDepth = (endFraction - startFraction) * slopeLength;
        const panelZ = ZR + sideSign * halfDepth * (1 - midFraction);
        const panelY = EAVE + rise * midFraction;
        let panelIndex = 0;
        while (panelIndex < ROOF_PANEL_COLUMNS) {
          if (
            SKYLIGHT_OPENINGS.some(
              (opening) =>
                opening[0] === sideName &&
                opening[1] === segmentIndex &&
                opening[2] === panelIndex,
            )
          ) {
            panelIndex++;
            continue;
          }
          let endPanel = panelIndex;
          while (
            endPanel + 1 < ROOF_PANEL_COLUMNS &&
            !SKYLIGHT_OPENINGS.some(
              (opening) =>
                opening[0] === sideName &&
                opening[1] === segmentIndex &&
                opening[2] === endPanel + 1,
            )
          ) {
            endPanel++;
          }
          const panelXStart = roofStartX + panelIndex * roofPanelWidth;
          const panelXEnd = roofStartX + (endPanel + 1) * roofPanelWidth;
          const panelXMid = (panelXStart + panelXEnd) / 2;
          scene.addBox(
            exteriorRoofMaterial,
            panelXEnd - panelXStart,
            0.04,
            panelDepth + 0.02,
            panelXMid,
            panelY + slopeCos * 0.03,
            panelZ + slopeSin * 0.03,
            { rotation: panelRotation },
          );
          scene.addBox(
            interiorRoofMaterial,
            panelXEnd - panelXStart,
            0.02,
            panelDepth + 0.02,
            panelXMid,
            panelY - slopeCos * 0.02,
            panelZ - slopeSin * 0.02,
            { rotation: panelRotation },
          );
          const roofZStart = ZR + sideSign * halfDepth * (1 - startFraction);
          const roofZEnd = ZR + sideSign * halfDepth * (1 - endFraction);
          scene.addCollider(
            Math.max(panelXStart, X0 - 0.3),
            EAVE + rise * Math.max(0, startFraction) - 0.05,
            Math.min(roofZStart, roofZEnd),
            panelXEnd,
            EAVE + rise * endFraction + 0.08,
            Math.max(roofZStart, roofZEnd),
            "metal",
            { noNav: true },
          );
          panelIndex = endPanel + 1;
        }
      }
      for (const opening of SKYLIGHT_OPENINGS) {
        if (opening[0] !== sideName) continue;
        const segmentIndex = opening[1];
        const panelIndex = opening[2];
        const startFraction = ROOF_SEGMENT_STOPS[segmentIndex];
        const endFraction = ROOF_SEGMENT_STOPS[segmentIndex + 1];
        const panelX = roofStartX + panelIndex * roofPanelWidth;
        const midFraction = (startFraction + endFraction) / 2;
        const panelZ = ZR + sideSign * halfDepth * (1 - midFraction);
        const panelY = EAVE + rise * midFraction;
        skylights.push({
          x: panelX + roofPanelWidth / 2,
          y: panelY,
          z: panelZ,
          w: roofPanelWidth,
          d: (endFraction - startFraction) * halfDepth,
        });
        scene.addDecal(
          "leak_stain",
          1.9,
          panelX + roofPanelWidth / 2 + 0.2,
          FLOOR + 0.004,
          panelZ,
          "y+",
          panelIndex * 1.7,
        );
        scene.addBox(
          interiorGalvanizedMaterial,
          0.05,
          0.05,
          (endFraction - startFraction) * slopeLength,
          panelX + 0.02,
          panelY - slopeCos * 0.06,
          panelZ - slopeSin * 0.06,
          { rotation: panelRotation },
        );
        scene.addBox(
          interiorGalvanizedMaterial,
          0.05,
          0.05,
          (endFraction - startFraction) * slopeLength,
          panelX + roofPanelWidth - 0.02,
          panelY - slopeCos * 0.06,
          panelZ - slopeSin * 0.06,
          { rotation: panelRotation },
        );
      }
      for (const fraction of [0.03, 0.2, 0.37, 0.54, 0.71, 0.88, 0.985]) {
        const purlinZ = ZR + sideSign * halfDepth * (1 - fraction);
        const purlinY = EAVE + rise * fraction;
        scene.addBox(
          interiorGalvanizedMaterial,
          X1 - X0 - 0.3,
          0.17,
          0.06,
          (X0 + X1) / 2,
          purlinY - slopeCos * 0.13,
          purlinZ - slopeSin * 0.13,
          { rotation: panelRotation },
        );
      }
      const gutterZ = ZR + sideSign * (halfDepth + 0.38);
      scene.addSlab(
        exteriorGalvanizedMaterial,
        X0 - 0.3,
        EAVE - 0.22,
        Math.min(gutterZ, gutterZ + sideSign * 0.16),
        X1 + 0.3,
        EAVE - 0.08,
        Math.max(gutterZ, gutterZ + sideSign * 0.16),
      );
      scene.addSlab(
        exteriorGalvanizedMaterial,
        X0 - 0.3,
        EAVE - 0.22,
        Math.min(gutterZ - sideSign * 0.05, gutterZ + sideSign * 0.21),
        X1 + 0.3,
        EAVE - 0.19,
        Math.max(gutterZ - sideSign * 0.05, gutterZ + sideSign * 0.21),
      );
      for (let bayIndex = 0; bayIndex < SHED_BAY_STOPS.length; bayIndex++) {
        if (sideName === "S" && (bayIndex === 2 || bayIndex === 3)) continue;
        const downpipeX = Math.min(X1 - 0.5, Math.max(X0 + 0.5, SHED_BAY_STOPS[bayIndex])) + 0.42;
        const downpipeZ = ZR + sideSign * (halfDepth + 0.13);
        scene.addCylinder(
          exteriorGalvanizedMaterial,
          0.055,
          EAVE - 0.4,
          downpipeX,
          (EAVE - 0.4) / 2 + 0.2,
          downpipeZ,
          { segments: 8 },
        );
        scene.addRod(
          exteriorGalvanizedMaterial,
          [downpipeX, EAVE - 0.2, downpipeZ],
          [downpipeX, EAVE - 0.12, gutterZ + sideSign * 0.08],
          0.05,
        );
        for (const bracketY of [1.6, 3.6, 5.6]) {
          scene.addBox(
            exteriorGalvanizedMaterial,
            0.16,
            0.04,
            0.14,
            downpipeX,
            bracketY,
            downpipeZ - sideSign * 0.02,
          );
        }
        scene.addRod(
          exteriorGalvanizedMaterial,
          [downpipeX, 0.2, downpipeZ],
          [downpipeX + 0.02, 0.06, downpipeZ + sideSign * 0.22],
          0.055,
        );
      }
    }
    for (const sideSign of [-1, 1]) {
      scene.addBox(
        exteriorGalvanizedMaterial,
        X1 - X0 + 0.7,
        0.03,
        0.34,
        (X0 + X1) / 2,
        RIDGE + 0.03,
        ZR + sideSign * 0.15,
        { rotation: [sideSign * slopeAngle, 0, 0] },
      );
    }
    for (const ridgeX of [X0 - 0.31, X1 + 0.31]) {
      for (const sideSign of [-1, 1]) {
        scene.addBox(
          exteriorGalvanizedMaterial,
          0.04,
          0.22,
          slopeLength + 0.4,
          ridgeX,
          (EAVE + RIDGE) / 2 - 0.05,
          ZR + sideSign * (halfDepth / 2 + 0.1),
          { rotation: [sideSign * slopeAngle, 0, 0] },
        );
      }
    }

    const columnZPositions = [Z1 - WALL_THICKNESS - 0.24, Z0 + WALL_THICKNESS + 0.24];
    for (let bayIndex = 0; bayIndex < SHED_BAY_STOPS.length; bayIndex++) {
      const columnX =
        bayIndex === 0
          ? X0 + WALL_THICKNESS + 0.12
          : bayIndex === SHED_BAY_STOPS.length - 1
            ? X1 - WALL_THICKNESS - 0.12
            : SHED_BAY_STOPS[bayIndex];
      for (const columnZ of columnZPositions) {
        scene.addIBeam(
          interiorGreyPaintMaterial,
          "y",
          EAVE - 0.35,
          columnX,
          FLOOR + (EAVE - 0.35) / 2,
          columnZ,
          {
            depth: 0.46,
            width: 0.22,
            depthAxis: "z",
          },
        );
        scene.addBox(
          interiorDarkSteelMaterial,
          0.36,
          0.03,
          0.62,
          columnX,
          FLOOR + 0.015,
          columnZ,
        );
        scene.addCollider(
          columnX - 0.12,
          0,
          columnZ - 0.24,
          columnX + 0.12,
          EAVE,
          columnZ + 0.24,
          "metal",
        );
      }
      for (const sideSign of [1, -1]) {
        const roofBeamZ = ZR + (sideSign * halfDepth) / 2 - sideSign * 0.14;
        const roofBeamY = EAVE + rise / 2 - 0.42;
        scene.addIBeam(
          interiorGreyPaintMaterial,
          "z",
          slopeLength - 0.5,
          columnX,
          roofBeamY,
          roofBeamZ,
          {
            depth: 0.4,
            width: 0.2,
            depthAxis: "y",
            rotation: [sideSign * slopeAngle, 0, 0],
          },
        );
        scene.addBox(
          interiorGreyPaintMaterial,
          0.014,
          0.5,
          1.5,
          columnX,
          EAVE - 0.55,
          ZR + sideSign * (halfDepth - WALL_THICKNESS - 0.9),
          { rotation: [sideSign * (slopeAngle + 0.22), 0, 0] },
        );
        scene.addBox(
          interiorGreyPaintMaterial,
          0.2,
          0.02,
          1.55,
          columnX,
          EAVE - 0.82,
          ZR + sideSign * (halfDepth - WALL_THICKNESS - 0.95),
          { rotation: [sideSign * (slopeAngle + 0.42), 0, 0] },
        );
      }
      scene.addBox(interiorGreyPaintMaterial, 0.22, 0.5, 0.03, columnX, RIDGE - 0.55, ZR);
    }
    for (const braceX of [X0 + WALL_THICKNESS + 0.12, X1 - WALL_THICKNESS - 0.12]) {
      for (const braceZ of [-22.3, -16.7]) {
        const braceBottom = roofHeightAt(braceZ) - 0.55;
        scene.addIBeam(
          interiorGreyPaintMaterial,
          "y",
          braceBottom,
          braceX,
          FLOOR + braceBottom / 2,
          braceZ,
          {
            depth: 0.3,
            width: 0.18,
            depthAxis: "x",
          },
        );
        scene.addCollider(
          braceX - 0.16,
          0,
          braceZ - 0.1,
          braceX + 0.16,
          braceBottom,
          braceZ + 0.1,
          "metal",
        );
      }
    }
    for (const crossBeamZ of columnZPositions) {
      const sideSign = crossBeamZ > ZR ? 1 : -1;
      for (const beamY of [2.3, 3.7, 5.15]) {
        if (sideSign > 0) {
          scene.addSlab(
            interiorGalvanizedMaterial,
            X0 + 0.3,
            beamY - 0.08,
            Z1 - 0.2,
            SHED_SIDE_ROOM.x0 - 0.2,
            beamY + 0.08,
            Z1 - 0.14,
          );
          scene.addSlab(
            interiorGalvanizedMaterial,
            SHED_SIDE_ROOM.x1 + 0.2,
            beamY - 0.08,
            Z1 - 0.2,
            X1 - 0.3,
            beamY + 0.08,
            Z1 - 0.14,
          );
        } else {
          scene.addSlab(
            interiorGalvanizedMaterial,
            X0 + 0.3,
            beamY - 0.08,
            Z0 + 0.14,
            X1 - 0.3,
            beamY + 0.08,
            Z0 + 0.2,
          );
        }
      }
      scene.addBox(
        interiorGreyPaintMaterial,
        X1 - X0 - 0.6,
        0.14,
        0.14,
        (X0 + X1) / 2,
        EAVE - 0.25,
        crossBeamZ,
      );
    }
    for (const wallBeamX of [X0 + 0.17, X1 - 0.17]) {
      for (const beamY of [2.3, 3.7, 5.15]) {
        if (wallBeamX > 0) {
          scene.addSlab(
            interiorGalvanizedMaterial,
            wallBeamX - 0.03,
            beamY - 0.08,
            Z0 + 0.3,
            wallBeamX + 0.03,
            beamY + 0.08,
            SHED_REAR_ROOM.z0 - 0.2,
          );
          scene.addSlab(
            interiorGalvanizedMaterial,
            wallBeamX - 0.03,
            beamY - 0.08,
            SHED_REAR_ROOM.z1 + 0.2,
            wallBeamX + 0.03,
            beamY + 0.08,
            Z1 - 0.3,
          );
        } else {
          scene.addSlab(
            interiorGalvanizedMaterial,
            wallBeamX - 0.03,
            beamY - 0.08,
            Z0 + 0.3,
            wallBeamX + 0.03,
            beamY + 0.08,
            Z1 - 0.3,
          );
        }
      }
    }
    for (const [braceStartX, braceEndX] of [
      [SHED_BAY_STOPS[0] + 0.4, SHED_BAY_STOPS[1]],
      [SHED_BAY_STOPS[4], SHED_BAY_STOPS[5] - 0.4],
    ]) {
      for (const braceZ of columnZPositions) {
        scene.addRod(
          interiorGalvanizedMaterial,
          [braceStartX, 1.35, braceZ],
          [braceEndX, 5.3, braceZ],
          0.016,
        );
        scene.addRod(
          interiorGalvanizedMaterial,
          [braceEndX, 1.35, braceZ + 0.04],
          [braceStartX, 5.3, braceZ + 0.04],
          0.016,
        );
      }
      for (const sideSign of [1, -1]) {
        const roofZ = ZR + sideSign * (halfDepth - 0.6);
        const heightOffset = -0.3;
        scene.addRod(
          interiorGalvanizedMaterial,
          [braceStartX, EAVE + heightOffset + 0.1, roofZ],
          [braceEndX, RIDGE + heightOffset - 0.1, ZR + sideSign * 0.3],
          0.014,
        );
        scene.addRod(
          interiorGalvanizedMaterial,
          [braceEndX, EAVE + heightOffset + 0.1, roofZ],
          [braceStartX, RIDGE + heightOffset - 0.1, ZR + sideSign * 0.3],
          0.014,
        );
      }
    }

    {
      const roomWallZ = Z1 - WALL_THICKNESS;
      for (const wallX of [SHED_SIDE_ROOM.x0 - 0.07, SHED_SIDE_ROOM.x1 + 0.07]) {
        scene.addSlab(
          interiorDarkSteelMaterial,
          wallX - 0.07,
          FLOOR,
          roomWallZ - 0.16,
          wallX + 0.07,
          SHED_SIDE_ROOM.h + 0.75,
          Z1 + 0.07,
        );
        scene.addSlab(
          scene.getMaterial("hazard_stripes"),
          wallX - 0.11,
          FLOOR,
          roomWallZ - 0.2,
          wallX + 0.11,
          1.3,
          Z1 + 0.1,
          { bevel: 0.01 },
        );
      }
      scene.addSlab(
        interiorDarkSteelMaterial,
        SHED_SIDE_ROOM.x0 - 0.2,
        SHED_SIDE_ROOM.h,
        roomWallZ - 0.1,
        SHED_SIDE_ROOM.x1 + 0.2,
        SHED_SIDE_ROOM.h + 0.14,
        Z1 + 0.08,
      );
      scene.addSlab(
        interiorGalvanizedMaterial,
        SHED_SIDE_ROOM.x0 - 0.25,
        SHED_SIDE_ROOM.h + 0.78,
        roomWallZ - 0.72,
        SHED_SIDE_ROOM.x1 + 0.25,
        SHED_SIDE_ROOM.h + 0.81,
        roomWallZ,
      );
      scene.addSlab(
        interiorGalvanizedMaterial,
        SHED_SIDE_ROOM.x0 - 0.25,
        SHED_SIDE_ROOM.h + 0.3,
        roomWallZ - 0.72,
        SHED_SIDE_ROOM.x1 + 0.25,
        SHED_SIDE_ROOM.h + 0.81,
        roomWallZ - 0.69,
      );
      for (const wallX of [SHED_SIDE_ROOM.x0 - 0.24, SHED_SIDE_ROOM.x1 + 0.24]) {
        scene.addSlab(
          interiorGalvanizedMaterial,
          wallX - 0.012,
          SHED_SIDE_ROOM.h + 0.05,
          roomWallZ - 0.72,
          wallX + 0.012,
          SHED_SIDE_ROOM.h + 0.81,
          roomWallZ,
        );
      }
      scene.addCylinder(
        interiorRoofMaterial,
        0.3,
        SHED_SIDE_ROOM.x1 - SHED_SIDE_ROOM.x0 + 0.3,
        (SHED_SIDE_ROOM.x0 + SHED_SIDE_ROOM.x1) / 2,
        SHED_SIDE_ROOM.h + 0.44,
        roomWallZ - 0.36,
        { axis: "x", segments: 18 },
      );
      scene.addCylinder(
        interiorDarkSteelMaterial,
        0.05,
        SHED_SIDE_ROOM.x1 - SHED_SIDE_ROOM.x0 + 0.46,
        (SHED_SIDE_ROOM.x0 + SHED_SIDE_ROOM.x1) / 2,
        SHED_SIDE_ROOM.h + 0.44,
        roomWallZ - 0.36,
        { axis: "x", segments: 8 },
      );
      scene.addSlab(
        interiorRoofMaterial,
        SHED_SIDE_ROOM.x0 + 0.02,
        SHED_SIDE_ROOM.h - 0.42,
        roomWallZ - 0.09,
        SHED_SIDE_ROOM.x1 - 0.02,
        SHED_SIDE_ROOM.h + 0.42,
        roomWallZ - 0.06,
      );
      scene.addSlab(
        scene.getMaterial("hazard_stripes"),
        SHED_SIDE_ROOM.x0 + 0.02,
        SHED_SIDE_ROOM.h - 0.52,
        roomWallZ - 0.12,
        SHED_SIDE_ROOM.x1 - 0.02,
        SHED_SIDE_ROOM.h - 0.42,
        roomWallZ - 0.03,
      );
      scene.addSlab(
        interiorDarkSteelMaterial,
        SHED_SIDE_ROOM.x1 + 0.28,
        SHED_SIDE_ROOM.h + 0.2,
        roomWallZ - 0.6,
        SHED_SIDE_ROOM.x1 + 0.7,
        SHED_SIDE_ROOM.h + 0.7,
        roomWallZ - 0.15,
        { bevel: 0.02 },
      );
      scene.addRod(
        interiorDarkSteelMaterial,
        [SHED_SIDE_ROOM.x1 + 0.5, SHED_SIDE_ROOM.h + 0.2, roomWallZ - 0.3],
        [SHED_SIDE_ROOM.x1 + 0.5, 1.2, roomWallZ - 0.3],
        0.008,
      );
      for (const postX of [SHED_SIDE_ROOM.x0 - 0.45, SHED_SIDE_ROOM.x1 + 0.45]) {
        scene.placeProp("bollard_post", postX, Z1 + 0.55, 0, { seed: 5 });
      }
    }

    {
      const rackX = X1 + 0.12;
      const rackStartZ = SHED_REAR_ROOM.z0 - 0.25;
      const rackEndZ = rackStartZ - 5.1;
      scene.addSlab(
        exteriorRoofMaterial,
        rackX,
        0.12,
        rackEndZ,
        rackX + 0.05,
        SHED_REAR_ROOM.h + 0.1,
        rackStartZ,
      );
      for (const rackZ of [rackEndZ, rackStartZ, (rackEndZ + rackStartZ) / 2]) {
        scene.addSlab(
          exteriorGalvanizedMaterial,
          rackX - 0.02,
          0.1,
          rackZ - 0.05,
          rackX + 0.09,
          SHED_REAR_ROOM.h + 0.12,
          rackZ + 0.05,
        );
      }
      for (const rackY of [0.14, SHED_REAR_ROOM.h + 0.08, SHED_REAR_ROOM.h * 0.5]) {
        scene.addSlab(
          exteriorGalvanizedMaterial,
          rackX - 0.02,
          rackY - 0.05,
          rackEndZ,
          rackX + 0.09,
          rackY + 0.05,
          rackStartZ,
        );
      }
      scene.addRod(
        exteriorGalvanizedMaterial,
        [rackX + 0.02, 0.2, rackEndZ + 0.1],
        [rackX + 0.02, SHED_REAR_ROOM.h, (rackEndZ + rackStartZ) / 2],
        0.02,
      );
      scene.addRod(
        exteriorGalvanizedMaterial,
        [rackX + 0.02, 0.2, rackStartZ - 0.1],
        [rackX + 0.02, SHED_REAR_ROOM.h, (rackEndZ + rackStartZ) / 2],
        0.02,
      );
      scene.addSlab(
        interiorDarkSteelMaterial,
        rackX - 0.04,
        SHED_REAR_ROOM.h + 0.16,
        rackEndZ - 0.2,
        rackX + 0.12,
        SHED_REAR_ROOM.h + 0.3,
        SHED_REAR_ROOM.z1 + 0.3,
      );
      scene.addSlab(
        interiorDarkSteelMaterial,
        X1 - WALL_THICKNESS - 0.02,
        FLOOR,
        SHED_REAR_ROOM.z0 - 0.12,
        X1 + 0.08,
        SHED_REAR_ROOM.h + 0.1,
        SHED_REAR_ROOM.z0,
      );
      scene.addSlab(
        interiorDarkSteelMaterial,
        X1 - WALL_THICKNESS - 0.02,
        FLOOR,
        SHED_REAR_ROOM.z1,
        X1 + 0.08,
        SHED_REAR_ROOM.h + 0.1,
        SHED_REAR_ROOM.z1 + 0.12,
      );
      scene.addSlab(
        interiorDarkSteelMaterial,
        X1 - WALL_THICKNESS - 0.02,
        SHED_REAR_ROOM.h,
        SHED_REAR_ROOM.z0 - 0.12,
        X1 + 0.08,
        SHED_REAR_ROOM.h + 0.12,
        SHED_REAR_ROOM.z1 + 0.12,
      );
      for (const stripeZ of [SHED_REAR_ROOM.z0 - 0.06, SHED_REAR_ROOM.z1 + 0.06]) {
        scene.addSlab(
          scene.getMaterial("hazard_stripes"),
          X1 - WALL_THICKNESS - 0.05,
          FLOOR,
          stripeZ - 0.1,
          X1 + 0.1,
          1.3,
          stripeZ + 0.1,
          { bevel: 0.01 },
        );
      }
      scene.addCollider(
        rackX - 0.05,
        0,
        rackEndZ,
        rackX + 0.12,
        SHED_REAR_ROOM.h + 0.3,
        rackStartZ,
        "metal",
      );
      scene.placeProp("bollard_post", X1 + 0.6, SHED_REAR_ROOM.z0 - 0.4, 0, { seed: 6 });
    }

    const fan = new THREE.Group();
    fan.position.set(X1 - 0.05, fanOpening.y, ZR);
    fan.userData.noMerge = true;
    {
      const innerRingGeometry = new THREE.TorusGeometry(fanOpening.radius + 0.02, 0.05, 8, 28);
      innerRingGeometry.rotateY(Math.PI / 2);
      scene.addMesh(innerRingGeometry, exteriorGalvanizedMaterial, {
        position: [X1 + 0.04, fanOpening.y, ZR],
      });
      const outerRingGeometry = new THREE.TorusGeometry(fanOpening.radius + 0.02, 0.035, 6, 28);
      outerRingGeometry.rotateY(Math.PI / 2);
      scene.addMesh(outerRingGeometry, interiorGalvanizedMaterial, {
        position: [X1 - 0.16, fanOpening.y, ZR],
      });
      for (const angle of [0.4, 0.4 + Math.PI / 2]) {
        scene.addRod(
          exteriorGalvanizedMaterial,
          [
            X1 + 0.1,
            fanOpening.y - Math.sin(angle) * fanOpening.radius,
            ZR - Math.cos(angle) * fanOpening.radius,
          ],
          [
            X1 + 0.1,
            fanOpening.y + Math.sin(angle) * fanOpening.radius,
            ZR + Math.cos(angle) * fanOpening.radius,
          ],
          0.012,
        );
      }
      for (const angle of [0, (Math.PI * 2) / 3, (Math.PI * 4) / 3]) {
        scene.addRod(
          interiorGalvanizedMaterial,
          [
            X1 - 0.18,
            fanOpening.y + Math.sin(angle) * fanOpening.radius,
            ZR + Math.cos(angle) * fanOpening.radius,
          ],
          [X1 - 0.18, fanOpening.y, ZR],
          0.014,
        );
      }
      scene.addCylinder(interiorDarkSteelMaterial, 0.13, 0.26, X1 - 0.22, fanOpening.y, ZR, {
        axis: "x",
        segments: 12,
      });
      const bladeMaterial = scene.getInteriorMaterial("steel_worn");
      for (let bladeIndex = 0; bladeIndex < 5; bladeIndex++) {
        const bladeGeometry = boxGeometryWorldUv(0.012, 0.42, 0.2);
        bladeGeometry.rotateY(0.5);
        bladeGeometry.translate(0, 0.3, 0);
        bladeGeometry.rotateX((bladeIndex / 5) * Math.PI * 2);
        const blade = new THREE.Mesh(bladeGeometry, bladeMaterial);
        blade.castShadow = true;
        blade.receiveShadow = true;
        fan.add(blade);
      }
      const hub = new THREE.Mesh(
        cylinderGeometryWorldUv(0.1, 0.1, 0.1, 12).rotateZ(Math.PI / 2),
        interiorDarkSteelMaterial,
      );
      hub.castShadow = true;
      fan.add(hub);
      scene.dynamicRoot.add(fan);
    }
    this.fan = fan;

    const emissiveMaterial = scene.ctx.mats.emissive(16757864, 7);
    const aluminiumMaterial = scene.getInteriorMaterial("aluminium");
    const lightPositions = [];
    for (const lightZ of [-15.4, -23.6]) {
      for (const lightX of [-13.6, -8.5, -3.5, 2.6, 8.6]) {
        if (lightZ < -20 && lightX < -10) continue;
        lightPositions.push([lightX, lightZ]);
      }
    }
    for (const [lightX, lightZ] of lightPositions) {
      const ceilingY = roofHeightAt(lightZ) - 0.3;
      const lampY = 6.05;
      scene.addRod(
        interiorDarkSteelMaterial,
        [lightX, ceilingY, lightZ],
        [lightX, lampY + 0.3, lightZ],
        0.012,
        { castShadow: false },
      );
      scene.addCylinder(aluminiumMaterial, 0.33, 0.3, lightX, lampY + 0.15, lightZ, {
        radiusTop: 0.09,
        segments: 14,
      });
      scene.addCylinder(interiorDarkSteelMaterial, 0.09, 0.14, lightX, lampY + 0.37, lightZ, {
        segments: 10,
      });
      scene.addCylinder(emissiveMaterial, 0.24, 0.02, lightX, lampY + 0.02, lightZ, {
        segments: 14,
        castShadow: false,
        receiveShadow: false,
      });
    }
    this.lights = [];
    for (const [lightX, lightZ] of [
      [-8.5, -15.4],
      [2.6, -15.4],
      [-3.5, -23.6],
      [8.6, -23.6],
    ]) {
      const light = new THREE.PointLight(16761994, 34, 13, 2);
      light.position.set(lightX, 5.75, lightZ);
      light.castShadow = false;
      scene.dynamicRoot.add(light);
      this.lights.push(light);
    }

    {
      const consoleXStart = X0 + WALL_THICKNESS + 0.02;
      const consoleXEnd = -10.25;
      const consoleZStart = Z0 + WALL_THICKNESS + 0.02;
      const consoleZEnd = -23.75;
      scene.addSlab(
        scene.getInteriorMaterial("diamond_plate"),
        consoleXStart,
        2.6 - 0.1,
        consoleZStart,
        consoleXEnd,
        2.6,
        consoleZEnd,
      );
      for (const supportX of [consoleXStart + 0.1, -13, consoleXEnd - 0.08]) {
        scene.addSlab(
          interiorGreyPaintMaterial,
          supportX - 0.07,
          2.6 - 0.3,
          consoleZStart,
          supportX + 0.07,
          2.6 - 0.1,
          consoleZEnd,
        );
      }
      for (const [postX, postZ] of [
        [consoleXEnd - 0.08, consoleZEnd - 0.08],
        [consoleXEnd - 0.08, consoleZStart + 0.3],
        [-13, consoleZEnd - 0.08],
      ]) {
        scene.addBox(
          interiorGreyPaintMaterial,
          0.14,
          2.6 - 0.1,
          0.14,
          postX,
          (2.6 - 0.1) / 2,
          postZ,
          { bevel: 0.01 },
        );
        scene.addCollider(
          postX - 0.08,
          0,
          postZ - 0.08,
          postX + 0.08,
          2.6,
          postZ + 0.08,
          "metal",
          { noNav: true },
        );
      }
      const whitePaintMaterial = scene.getInteriorMaterial("paint_white");
      const dirtyGlassMaterial = scene.getMaterial("glass_dirty");
      const windowXStart = consoleXStart + 0.05;
      const windowXEnd = consoleXEnd - 0.05;
      const windowZStart = consoleZStart + 0.05;
      const windowZEnd = consoleZEnd - 0.05;
      const windowTop = 5;
      const addWindowPanel = (yStart, yEnd, material, frame = 0.07) => {
        scene.addSlab(material, windowXStart, yStart, windowZEnd - frame, windowXEnd, yEnd, windowZEnd);
        scene.addSlab(material, windowXEnd - frame, yStart, windowZStart, windowXEnd, yEnd, windowZEnd - frame);
      };
      addWindowPanel(2.6, 3.5, whitePaintMaterial);
      addWindowPanel(4.45, windowTop, whitePaintMaterial);
      addWindowPanel(3.5, 4.45, dirtyGlassMaterial, 0.02);
      for (const frameX of [windowXStart + 0.04, -14.2, -12.9, -11.75, windowXEnd - 0.04]) {
        scene.addSlab(
          whitePaintMaterial,
          frameX - 0.04,
          3.5,
          windowZEnd - 0.07,
          frameX + 0.04,
          4.45,
          windowZEnd,
        );
      }
      for (const frameZ of [windowZStart + 0.04, -26.3, -25, windowZEnd - 0.04]) {
        scene.addSlab(
          whitePaintMaterial,
          windowXEnd - 0.07,
          3.5,
          frameZ - 0.04,
          windowXEnd,
          4.45,
          frameZ + 0.04,
        );
      }
      scene.addSlab(
        scene.getInteriorMaterial("paint_grey"),
        -11.65,
        2.6,
        windowZEnd - 0.01,
        -10.75,
        4.6,
        windowZEnd + 0.03,
      );
      scene.addSlab(
        whitePaintMaterial,
        windowXStart,
        windowTop,
        windowZStart,
        windowXEnd + 0.1,
        windowTop + 0.08,
        windowZEnd + 0.1,
      );
      scene.addSlab(
        scene.getInteriorMaterial("wood_dark"),
        windowXStart + 0.2,
        3.3,
        windowZStart + 0.3,
        windowXEnd - 0.3,
        3.36,
        windowZStart + 1,
      );
      scene.addSlab(
        interiorDarkSteelMaterial,
        -13.4,
        3.36,
        windowZStart + 0.5,
        -12.7,
        3.8,
        windowZStart + 0.56,
      );
      scene.addBox(
        scene.ctx.mats.emissive(13624063, 2.4),
        1.2,
        0.04,
        0.14,
        -13,
        windowTop - 0.05,
        -25.8,
        { castShadow: false, receiveShadow: false },
      );
      scene.addBox(
        scene.ctx.mats.emissive(10473727, 1.6),
        0.6,
        0.36,
        0.01,
        -13.05,
        3.6,
        windowZStart + 0.59,
        { castShadow: false, receiveShadow: false },
      );
      scene.addCollider(
        windowXStart,
        2.6 - 0.12,
        windowZStart,
        windowXEnd,
        windowTop + 0.08,
        windowZEnd,
        "metal",
        { noNav: true },
      );
      scene.addCollider(
        consoleXStart,
        2.6 - 0.12,
        consoleZStart,
        consoleXEnd,
        2.6,
        consoleZEnd,
        "metal",
        { noNav: true },
      );

      const catwalkZ = consoleZEnd + 0.6;
      scene.addCatwalk(-14.25, catwalkZ, 0, 2.6 - 0.05, { seed: 2 }, [false, true]);
      scene.addCatwalk(-11.25, catwalkZ, 0, 2.6 - 0.05, { seed: 3 }, [false, true]);
      for (const postX of [-15.6, -12.75, -9.85]) {
        scene.addBox(
          interiorGreyPaintMaterial,
          0.1,
          2.6 - 0.12,
          0.1,
          postX,
          (2.6 - 0.12) / 2,
          catwalkZ + 0.5,
          { bevel: 0.01 },
        );
      }
      scene.addSlab(
        interiorGreyPaintMaterial,
        -15.75,
        2.6 - 0.26,
        catwalkZ + 0.44,
        -9.75,
        2.6 - 0.12,
        catwalkZ + 0.56,
      );
      scene.addStairs(-8.25, catwalkZ, Math.PI, 0, { seed: 4 });
      scene.metalRects.push([consoleXStart, consoleZStart, -6.7, catwalkZ + 0.6]);
    }

    {
      const shelfFrontZ = Z1 - WALL_THICKNESS - 0.05;
      const shelfBackZ = shelfFrontZ - 0.75;
      scene.addSlab(
        scene.getInteriorMaterial("wood_dark"),
        1.6,
        0.88,
        shelfBackZ,
        5,
        0.94,
        shelfFrontZ,
        { bevel: 0.012 },
      );
      for (const legX of [1.6 + 0.06, 5 - 0.06, (1.6 + 5) / 2]) {
        for (const legZ of [shelfBackZ + 0.06, shelfFrontZ - 0.06]) {
          scene.addBox(interiorDarkSteelMaterial, 0.05, 0.86, 0.05, legX, FLOOR + 0.43, legZ);
        }
      }
      scene.addSlab(
        interiorDarkSteelMaterial,
        1.6 + 0.04,
        0.2,
        shelfBackZ + 0.06,
        5 - 0.04,
        0.23,
        shelfFrontZ - 0.04,
      );
      scene.addSlab(
        scene.getInteriorMaterial("paint_grey"),
        1.6 + 0.1,
        0.55,
        shelfBackZ + 0.04,
        1.6 + 1.3,
        0.86,
        shelfFrontZ - 0.05,
        { bevel: 0.01 },
      );
      scene.addSlab(
        scene.getInteriorMaterial("wood_pallet"),
        1.6,
        1.25,
        shelfFrontZ - 0.02,
        5,
        2.3,
        shelfFrontZ + 0.01,
      );
      for (let index = 0; index < 7; index++) {
        scene.addRod(
          interiorGalvanizedMaterial,
          [1.6 + 0.3 + index * 0.42, 1.5 + (index % 3) * 0.12, shelfFrontZ - 0.04],
          [1.6 + 0.3 + index * 0.42, 2.05 + (index % 2) * 0.1, shelfFrontZ - 0.04],
          0.012 + (index % 2) * 0.006,
          { castShadow: false },
        );
      }
      scene.addBox(
        interiorDarkSteelMaterial,
        0.16,
        0.14,
        0.3,
        5 - 0.5,
        1.01,
        shelfBackZ + 0.2,
        { bevel: 0.015 },
      );
      scene.addBox(interiorGalvanizedMaterial, 0.03, 0.03, 0.34, 5 - 0.5, 1.1, shelfBackZ + 0.12);
      scene.addBox(
        scene.getInteriorMaterial("paint_red"),
        0.45,
        0.22,
        0.24,
        1.6 + 1.9,
        1.05,
        shelfBackZ + 0.35,
        { bevel: 0.02, rotation: [0, 0.3, 0] },
      );
      scene.addSlab(interiorDarkSteelMaterial, 1.6, 2.5, shelfFrontZ - 0.3, 5, 2.53, shelfFrontZ);
      scene.addBox(
        scene.ctx.mats.emissive(16773328, 3),
        5 - 1.6 - 0.4,
        0.03,
        0.1,
        (1.6 + 5) / 2,
        2.48,
        shelfFrontZ - 0.18,
        { castShadow: false, receiveShadow: false },
      );
      scene.addCollider(1.6, 0, shelfBackZ, 5, 0.94, shelfFrontZ, "wood");
    }

    {
      for (const sideSign of [-1, 1]) {
        const frameX = -11.6 + (sideSign * 2.6) / 2;
        scene.addRod(
          scene.getInteriorMaterial("paint_yellow"),
          [frameX, FLOOR, -17.6 - 0.9],
          [frameX, 3.3, -17.6],
          0.045,
        );
        scene.addRod(
          scene.getInteriorMaterial("paint_yellow"),
          [frameX, FLOOR, -17.6 + 0.9],
          [frameX, 3.3, -17.6],
          0.045,
        );
        scene.addRod(
          scene.getInteriorMaterial("paint_yellow"),
          [frameX, 1, -17.6 - 0.62],
          [frameX, 1, -17.6 + 0.62],
          0.03,
        );
        for (const anchorZ of [-17.6 - 0.9, -17.6 + 0.9]) {
          scene.addCylinder(interiorDarkSteelMaterial, 0.07, 0.1, frameX, FLOOR + 0.05, anchorZ, {
            axis: "x",
            segments: 8,
          });
        }
      }
      scene.addIBeam(
        scene.getInteriorMaterial("paint_yellow"),
        "x",
        2.6 + 0.5,
        -11.6,
        3.3 + 0.1,
        -17.6,
        { depth: 0.22, width: 0.14 },
      );
      scene.addBox(
        interiorDarkSteelMaterial,
        0.3,
        0.26,
        0.24,
        -11.6 + 0.2,
        3.3 - 0.14,
        -17.6,
        { bevel: 0.02 },
      );
      scene.addRod(
        interiorGalvanizedMaterial,
        [-11.6 + 0.2, 3.3 - 0.26, -17.6],
        [-11.6 + 0.2, 1.75, -17.6],
        0.012,
      );
      scene.addRod(
        interiorGalvanizedMaterial,
        [-11.6 + 0.32, 3.3 - 0.26, -17.6],
        [-11.6 + 0.34, 2.2, -17.6 + 0.02],
        0.008,
      );
      scene.addBox(
        interiorDarkSteelMaterial,
        0.85,
        0.5,
        0.55,
        -11.6 + 0.2,
        1.42,
        -17.6,
        { bevel: 0.03, rotation: [0, 0.2, 0.05] },
      );
      scene.addBox(
        scene.getInteriorMaterial("steel_worn"),
        0.7,
        0.16,
        0.42,
        -11.6 + 0.2,
        1.74,
        -17.6,
        { bevel: 0.02, rotation: [0, 0.2, 0.05] },
      );
      scene.addCylinder(
        scene.getInteriorMaterial("steel_bare"),
        0.16,
        0.12,
        -11.6 - 0.28,
        1.4,
        -17.6 - 0.08,
        { axis: "x", segments: 12 },
      );
      scene.addCollider(
        -11.6 - 2.6 / 2 - 0.1,
        0,
        -17.6 - 0.35,
        -11.6 + 2.6 / 2 + 0.1,
        1.9,
        -17.6 + 0.35,
        "metal",
      );
    }

    const quarterTurn = Math.PI / 2;
    const placeProp = (type, x, z, yaw, options, y = FLOOR, placementOptions) =>
      scene.placeProp(type, x, z, yaw, options, y, placementOptions);
    for (const rackX of [-8.4, -5.6, -2.8, 2.8, 5.6, 8.4]) {
      placeProp("shelf_rack", rackX, Z0 + WALL_THICKNESS + 0.62, 0, {
        seed: Math.round(rackX * 7 + 90),
      });
    }
    for (const rackX of [2.8, 5.6, 8.4]) {
      placeProp("shelf_rack", rackX, -23.45, 0, {
        seed: Math.round(rackX * 5 + 40),
      });
    }
    placeProp("pallet_stack", 0, -26.9, 0.1, { seed: 3 });
    placeProp("cardboard_boxes", -0.05, -26.9, 0.5, { seed: 4 }, FLOOR + 1.15, {
      skipCollision: true,
    });
    placeProp("crate_stack", 2.9, -15.9, 0.12, { seed: 11 });
    placeProp("crate_wood", 4.15, -16.3, -0.25, { seed: 12 });
    placeProp("pallet_stack", 2, -17.3, 1.45, { seed: 13 });
    placeProp("ibc_tote", 6.9, -19.6, 0.1, { seed: 14 });
    placeProp("barrel", 7.9, -18.5, 0, { seed: 15, color: "blue" });
    placeProp("barrel", 6, -18.4, 0.6, { seed: 16, color: "red" });
    placeProp("ibc_tote", -7.6, -16.4, -0.08, { seed: 17 });
    placeProp("barrel", -8.6, -15.3, 0, { seed: 18 });
    placeProp("barrel", -7.9, -15, 0.9, { seed: 19, color: "yellow" });
    placeProp("sandbags", 10.2, -16.4, quarterTurn + 0.05, { seed: 20 });
    placeProp("forklift", 8.3, -13.9, 2.75, { seed: 21 });
    placeProp("toolbox_cart", 6, -12.2, 0.15, { seed: 22 });
    placeProp("gas_cylinders", 10.9, -11.9, 0, { seed: 23 });
    placeProp("tarp_cargo", -13.2, -13.2, 0.12, { seed: 24 });
    placeProp("tire_stack", -15, -15.6, 0, { seed: 25 });
    placeProp("tire_stack", -14.9, -16.6, 0.4, { seed: 26 });
    placeProp("cardboard_boxes", -14.6, -26.6, 0.2, { seed: 27 });
    placeProp("crate_wood", -12.4, -26.9, -0.1, { seed: 28 });
    placeProp("barrel", -10.9, -27, 0, { seed: 29, color: "green" });
    placeProp("crate_wood", -14.7, -24.6, 0.3, { seed: 30 });
    placeProp("jerry_can", -9.3, -12, 0.4, { seed: 31 });
    placeProp("jerry_can", -9.7, -12.1, 1.2, { seed: 32 });
    placeProp("pallet", 10.6, -13.6, 0.2, { seed: 33 });
    placeProp("cardboard_boxes", 10.6, -13.6, 0.3, { seed: 34 }, 0.17);
    placeProp("traffic_cone", -6.6, -12.2, 0, { seed: 35 });
    placeProp("traffic_cone", -0.4, -12.3, 0, { seed: 36 });
    scene.addTube(
      scene.getInteriorMaterial("rubber"),
      [
        [1.7, 0.9, -11.9],
        [1.4, 0.4, -12.3],
        [1.2, 0.06, -13.2],
        [2.4, 0.055, -14],
        [1, 0.055, -14.9],
        [-0.8, 0.055, -14.4],
        [-1.6, 0.055, -15.6],
      ],
      0.018,
      { castShadow: false },
    );
    scene.addSlab(interiorDarkSteelMaterial, 7.2, FLOOR, -14.6, 8.4, FLOOR + 0.04, -13.6);
    scene.addDecal("oil_stain", 2.2, 7.6, FLOOR + 0.004, -15.2, "y+", 0.6);
    scene.addDecal("oil_stain", 1.6, -3.8, FLOOR + 0.004, -13.6, "y+", 2.1);
    scene.addDecal("hazard_voltage", 0.5, -1.25, 1.9, Z1 - WALL_THICKNESS - 0.142, "z-");
    scene.addDecal("caution_stripes", 2.4, -3.5, FLOOR + 0.004, -11.9, "y+", 0);
    this.skylights = skylights;
    this.relayPos = new THREE.Vector3(-2, FLOOR, -19.5);
    return this;
  }
}

// ---------------------------------------------------------------------------
// 码头道具与小型构建函数
// ---------------------------------------------------------------------------
function createPlacedGroup(scene, x, z, yaw, y = 0) {
  const group = new THREE.Group();
  group.position.set(x, y, z);
  group.rotation.y = yaw;
  scene.staticRoot.add(group);
  return group;
}

function addBoxMesh(scene, parent, material, width, height, depth, x, y, z, chamfer = 0, rotation = null) {
  const geometry = chamfer
    ? chamferedBoxGeometry(width, height, depth, chamfer)
    : boxGeometryWorldUv(width, height, depth);
  const mesh = shadowMesh(geometry, scene.resolveMaterial(material));
  mesh.position.set(x, y, z);
  if (rotation) {
    mesh.rotation.set(rotation[0], rotation[1], rotation[2]);
  }
  parent.add(mesh);
  return mesh;
}

function addCylinderMesh(scene, parent, material, radius, height, x, y, z, rotation = null, segments = 8) {
  const geometry = cylinderGeometryWorldUv(radius, radius, height, segments);
  const mesh = shadowMesh(geometry, scene.resolveMaterial(material));
  mesh.position.set(x, y, z);
  if (rotation) {
    mesh.rotation.set(rotation[0], rotation[1], rotation[2]);
  }
  parent.add(mesh);
  return mesh;
}

function addRotatedFootprintCollider(scene, x, z, yaw, width, depth, height, surface = "metal", y = 0) {
  const cosYaw = Math.abs(Math.cos(yaw));
  const sinYaw = Math.abs(Math.sin(yaw));
  const rotationScale = Math.abs(Math.sin(2 * yaw)) > 0.2 ? 0.9 : 1;
  const halfWidth = ((width * cosYaw + depth * sinYaw) / 2) * rotationScale;
  const halfDepth = ((width * sinYaw + depth * cosYaw) / 2) * rotationScale;
  scene.addCollider(x - halfWidth, y, z - halfDepth, x + halfWidth, y + height, z + halfDepth, surface);
}

function buildChainlinkGate(scene, x, z, yaw = 0, paint = "paint_blue", seed = 1) {
  const group = createPlacedGroup(scene, x, z, yaw);
  const width = 2.2;
  const depth = 1.2;
  const height = 1.25;
  const paintMaterial = scene.getMaterial(paint);
  const darkSteelMaterial = scene.getMaterial("steel_dark");
  addBoxMesh(scene, group, darkSteelMaterial, width, 0.05, depth, 0, 0.13, 0);
  for (const side of [-1, 1]) {
    addBoxMesh(scene, group, paintMaterial, 0.1, 0.1, depth, side * (width / 2 - 0.25), 0.05, 0);
  }
  for (const sideX of [-1, 1]) {
    for (const sideZ of [-1, 1]) {
      addBoxMesh(
        scene,
        group,
        paintMaterial,
        0.07,
        height - 0.1,
        0.07,
        sideX * (width / 2 - 0.035),
        0.1 + (height - 0.1) / 2,
        sideZ * (depth / 2 - 0.035),
        0.008,
      );
    }
  }
  for (const side of [-1, 1]) {
    addBoxMesh(
      scene,
      group,
      paintMaterial,
      width,
      0.06,
      0.06,
      0,
      height - 0.03,
      side * (depth / 2 - 0.03),
      0.008,
    );
    addBoxMesh(scene, group, paintMaterial, width, 0.05, 0.05, 0, 0.62, side * (depth / 2 - 0.03));
    addBoxMesh(
      scene,
      group,
      scene.getMaterial("chainlink"),
      width - 0.14,
      height - 0.25,
      0.012,
      0,
      0.15 + (height - 0.25) / 2,
      side * (depth / 2 - 0.035),
    );
  }
  for (const side of [-1, 1]) {
    addBoxMesh(
      scene,
      group,
      paintMaterial,
      0.06,
      0.06,
      depth,
      side * (width / 2 - 0.03),
      height - 0.03,
      0,
      0.008,
    );
    addBoxMesh(
      scene,
      group,
      scene.getMaterial("chainlink"),
      0.012,
      height - 0.25,
      depth - 0.14,
      side * (width / 2 - 0.035),
      0.15 + (height - 0.25) / 2,
      0,
    );
  }
  const wornSteelMaterial = scene.getMaterial("steel_worn");
  const rustSteelMaterial = scene.getMaterial("steel_rust");
  for (let index = 0; index < 14; index++) {
    const wear = (index * 0.618 + seed * 0.37) % 1;
    const scatter = (index * 0.414 + seed * 0.11) % 1;
    const patchSize = 1.5 + scatter * 0.9;
    addCylinderMesh(
      scene,
      group,
      index % 3 ? wornSteelMaterial : rustSteelMaterial,
      0.014,
      patchSize,
      -width / 2 + 0.25 + wear * (width - 0.9),
      0.16 + (patchSize / 2) * 0.96,
      -depth / 2 + 0.2 + scatter * (depth - 0.4),
      [0.1 * (scatter - 0.5), 0, 0.28 * (wear - 0.3)],
      5,
    );
  }
  for (let index = 0; index < 6; index++) {
    const scatter = (index * 0.37 + seed * 0.2) % 1;
    addCylinderMesh(
      scene,
      group,
      rustSteelMaterial,
      0.035,
      0.42,
      width / 2 - 0.45 + (scatter - 0.5) * 0.3,
      0.22 + index * 0.05,
      (scatter - 0.5) * 0.7,
      [Math.PI / 2 + scatter, scatter * 3, 0.2],
      6,
    );
  }
  addRotatedFootprintCollider(scene, x, z, yaw, width, depth, height, "metal");
  return group;
}

function buildChainlinkBarrier(scene, x, z, yaw = 0, paint = "paint_red") {
  const group = createPlacedGroup(scene, x, z, yaw);
  const width = 1.1;
  const depth = 0.8;
  const height = 0.75;
  const paintMaterial = scene.getMaterial(paint);
  for (const side of [-1, 1]) {
    addBoxMesh(scene, group, paintMaterial, 0.09, 0.1, depth, side * 0.36, 0.05, 0);
  }
  addBoxMesh(scene, group, paintMaterial, width, 0.04, depth, 0, 0.12, 0);
  for (const side of [-1, 1]) {
    addBoxMesh(
      scene,
      group,
      paintMaterial,
      width,
      height - 0.1,
      0.03,
      0,
      0.1 + (height - 0.1) / 2,
      side * (depth / 2 - 0.015),
      0.006,
    );
  }
  for (const side of [-1, 1]) {
    addBoxMesh(
      scene,
      group,
      paintMaterial,
      0.03,
      height - 0.1,
      depth,
      side * (width / 2 - 0.015),
      0.1 + (height - 0.1) / 2,
      0,
      0.006,
    );
  }
  for (const sideX of [-1, 1]) {
    for (const sideZ of [-1, 1]) {
      addBoxMesh(
        scene,
        group,
        paintMaterial,
        0.06,
        height,
        0.06,
        sideX * (width / 2 - 0.02),
        height / 2,
        sideZ * (depth / 2 - 0.02),
        0.01,
      );
    }
  }
  addBoxMesh(
    scene,
    group,
    scene.getMaterial("steel_dark"),
    width - 0.08,
    0.04,
    depth - 0.08,
    0,
    height - 0.22,
    0,
  );
  const wornSteelMaterial = scene.getMaterial("steel_worn");
  for (let index = 0; index < 12; index++) {
    const wear = (index * 0.618) % 1;
    const scatter = (index * 0.37) % 1;
    addBoxMesh(
      scene,
      group,
      wornSteelMaterial,
      0.16,
      0.11,
      0.1,
      (wear - 0.5) * (width - 0.3),
      height - 0.16 + (index % 3) * 0.03,
      (scatter - 0.5) * (depth - 0.25),
      0.012,
      [scatter, wear * 3, wear],
    );
  }
  addRotatedFootprintCollider(scene, x, z, yaw, width, depth, height, "metal");
  return group;
}

function buildPipeBundle(scene, x, z, yaw = 0, count = 9) {
  const group = createPlacedGroup(scene, x, z, yaw);
  const wornSteelMaterial = scene.getMaterial("steel_worn");
  const rustSteelMaterial = scene.getMaterial("steel_rust");
  for (const side of [-1.1, 1.1]) {
    addBoxMesh(scene, group, "wood_dark", 0.1, 0.08, 0.7, side, 0.04, 0, 0.008);
  }
  for (let index = 0; index < count; index++) {
    const layer = index < 5 ? 0 : 1;
    const row = layer ? index - 5 : index;
    addCylinderMesh(
      scene,
      group,
      index % 2 ? wornSteelMaterial : rustSteelMaterial,
      0.016,
      3.4 + (index % 3) * 0.12,
      ((index % 3) - 1) * 0.06,
      0.1 + layer * 0.03,
      (row - (layer ? 1.5 : 2)) * 0.045 + layer * 0.02,
      [0, 0.01 * (index - 4), Math.PI / 2],
      5,
    );
  }
  for (let index = 0; index < count; index += 3) {
    addBoxMesh(scene, group, rustSteelMaterial, 0.07, 0.05, 0.03, 1.72, 0.11, (index - 4) * 0.02);
  }
  return group;
}

function buildWheelChock(scene, x, z, yaw = 0) {
  const group = createPlacedGroup(scene, x, z, yaw);
  const shape = new THREE.Shape();
  shape.moveTo(-0.16, 0);
  shape.lineTo(0.16, 0);
  shape.lineTo(0.16, 0.05);
  shape.lineTo(-0.1, 0.19);
  shape.lineTo(-0.16, 0.19);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.2,
    bevelEnabled: false,
  });
  geometry.translate(0, 0, -0.1);
  group.add(shadowMesh(geometry, scene.getMaterial("rubber")));
  addBoxMesh(scene, group, "paint_yellow", 0.012, 0.16, 0.18, -0.166, 0.1, 0);
  return group;
}

function buildLaneSign(scene, x, z, text, orientation = "x-", height = 3.2) {
  const alongX = orientation[0] === "x";
  scene.addCylinder("steel_galv", 0.045, height, x, height / 2, z, { segments: 8 });
  scene.addBox("steel_dark", 0.3, 0.02, 0.3, x, 0.01, z);
  const width = 1.1;
  const panelHeight = 0.62;
  const thickness = 0.03;
  scene.addBox(
    "paint_yellow",
    alongX ? thickness : width,
    panelHeight,
    alongX ? width : thickness,
    x,
    height - panelHeight / 2 - 0.05,
    z,
    { bevel: 0.01 },
  );
  const sideSign = orientation[1] === "+" ? 1 : -1;
  const labelX = alongX ? x + sideSign * (thickness / 2 + 0.003) : x;
  const labelZ = alongX ? z : z + sideSign * (thickness / 2 + 0.003);
  scene.addLabel(text, 0.4, labelX, height - panelHeight / 2 - 0.05, labelZ, orientation, {
    color: "black",
    font: "stencil",
    distress: 0.35,
  });
  scene.addCollider(x - 0.06, 0, z - 0.06, x + 0.06, height, z + 0.06, "metal", {
    noNav: true,
  });
}

function buildFlatbedTrailer(scene, x, z, count = 2, alongX = true, angleOffset = 0.02) {
  const paintCycle = ["paint_grey", "paint_teal", "paint_grey", "steel_rust"];
  for (let index = 0; index < count; index++) {
    const group = createPlacedGroup(
      scene,
      x + (index ? 0.12 * Math.sin(index * 2.1) : 0),
      z + (index ? 0.18 * Math.cos(index * 1.7) : 0),
      (alongX ? Math.PI / 2 : 0) + angleOffset * (index % 2 ? -1 : 1.3),
      0,
    );
    const deckY = 0.1 + index * (0.5 + 0.1);
    for (const crossX of [-3.6, 0, 3.6]) {
      addBoxMesh(scene, group, "wood_dark", 0.14, 0.1, 4.2 - 0.2, crossX, deckY - 0.1 / 2, 0, 0.01);
    }
    const deckMaterial = scene.getMaterial(paintCycle[index % paintCycle.length]);
    addBoxMesh(
      scene,
      group,
      deckMaterial,
      10.4,
      0.5 - 0.08,
      4.2,
      0,
      deckY + (0.5 - 0.08) / 2,
      0,
      0.03,
    );
    addBoxMesh(
      scene,
      group,
      deckMaterial,
      10.4 - 0.5,
      0.08,
      4.2 - 0.5,
      0,
      deckY + 0.5 - 0.04,
      0,
      0.02,
    );
    for (const ribZ of [-1.4, -0.7, 0, 0.7, 1.4]) {
      addBoxMesh(scene, group, deckMaterial, 10.4 - 0.9, 0.05, 0.09, 0, deckY + 0.5 + 0.02, ribZ, 0.01);
    }
    for (const sideX of [-1, 1]) {
      for (const sideZ of [-1, 1]) {
        addBoxMesh(
          scene,
          group,
          "steel_dark",
          0.32,
          0.12,
          0.32,
          sideX * (10.4 / 2 - 0.35),
          deckY + 0.5 - 0.02,
          sideZ * (4.2 / 2 - 0.35),
          0.02,
        );
        addBoxMesh(
          scene,
          group,
          "paint_yellow",
          0.5,
          0.5 - 0.1,
          0.02,
          sideX * (10.4 / 2 - 0.5),
          deckY + (0.5 - 0.08) / 2,
          sideZ * (4.2 / 2 + 0.006),
        );
      }
    }
    for (const side of [-1, 1]) {
      addBoxMesh(
        scene,
        group,
        "rubber",
        0.04,
        0.12,
        4.2 - 0.4,
        side * (10.4 / 2 + 0.01),
        deckY + 0.1,
        0,
      );
    }
  }
  const totalHeight = 0.1 + count * (0.5 + 0.1);
  const halfX = (alongX ? 4.2 : 10.4) / 2 + 0.05;
  const halfZ = (alongX ? 10.4 : 4.2) / 2 + 0.05;
  scene.addCollider(x - halfX, 0, z - halfZ, x + halfX, totalHeight, z + halfZ, "metal");
  scene.metalRects.push([x - halfX, z - halfZ, x + halfX, z + halfZ]);
  return totalHeight;
}

function buildCableRun(scene, points, radius = 0.025, material = "rubber", fixedY = null) {
  const tubePoints = [];
  for (let index = 0; index < points.length; index++) {
    const point = points[index];
    tubePoints.push([
      point[0],
      point.length > 2 ? point[2] : (fixedY ?? radius * 0.9),
      point[1],
    ]);
    if (index < points.length - 1) {
      const next = points[index + 1];
      const deltaX = next[0] - point[0];
      const deltaZ = next[1] - point[1];
      const distance = Math.hypot(deltaX, deltaZ);
      if (distance > 2.2 && point.length < 3 && next.length < 3) {
        const subdivisions = Math.floor(distance / 1.6);
        for (let step = 1; step < subdivisions; step++) {
          const fraction = step / subdivisions;
          const sag = Math.sin((index * 3.1 + step) * 2.3) * Math.min(0.28, distance * 0.04);
          tubePoints.push([
            point[0] + deltaX * fraction - (deltaZ / distance) * sag,
            fixedY ?? radius * 0.9,
            point[1] + deltaZ * fraction + (deltaX / distance) * sag,
          ]);
        }
      }
    }
  }
  return scene.addTube(material, tubePoints, radius, {
    radialSegments: 6,
    castShadow: false,
  });
}

function buildUtilityPost(scene, x, z, yaw = 0) {
  const group = createPlacedGroup(scene, x, z, yaw);
  addBoxMesh(scene, group, "concrete", 0.7, 0.12, 0.5, 0, 0.06, 0, 0.015);
  addBoxMesh(scene, group, "paint_grey", 0.55, 0.9, 0.3, 0, 0.57, 0, 0.015);
  addBoxMesh(scene, group, "steel_dark", 0.5, 0.03, 0.34, 0, 1.03, 0);
  addBoxMesh(scene, group, "hazard_stripes", 0.3, 0.12, 0.01, 0, 0.8, 0.156);
  addRotatedFootprintCollider(scene, x, z, yaw, 0.7, 0.5, 1.05, "metal");
  return group;
}

// ---------------------------------------------------------------------------
// 码头区域
// ---------------------------------------------------------------------------
const QUAY_BOUNDS = {
  X: 30,
  LADDER_Z: 20,
  RAILS: [18.5, 28.5],
  Z0: -30,
  Z1: 28,
};

class QuayAreaBuilder {
  constructor(scene) {
    this.scene = scene;
    this.relayPos = null;
    this.extraction = null;
  }

  build() {
    const scene = this.scene;
    const { X, LADDER_Z, Z0, Z1 } = QUAY_BOUNDS;
    const concreteMaterial = scene.getMaterial("concrete");
    const dirtyConcreteMaterial = scene.getMaterial("concrete_dirty");
    const wornSteelMaterial = scene.getMaterial("steel_worn");
    const darkSteelMaterial = scene.getMaterial("steel_dark");
    const galvanizedMaterial = scene.getMaterial("steel_galv");
    const yellowPaintMaterial = scene.getMaterial("paint_yellow");
    const ladderZStart = LADDER_Z - 0.42;
    const ladderZEnd = LADDER_Z + 0.42;

    for (const [sectionStart, sectionEnd] of [
      [Z0 - 1, ladderZStart],
      [ladderZEnd, Z1 + 1],
    ]) {
      scene.addSlab(concreteMaterial, X - 0.65, -0.7, sectionStart, X, 0.028, sectionEnd, {
        bevel: 0.03,
      });
      scene.addSlab(wornSteelMaterial, X - 0.07, -0.16, sectionStart, X + 0.022, 0.036, sectionEnd, {
        bevel: 0.012,
      });
      scene.addSlab(yellowPaintMaterial, X - 0.66, 0, sectionStart, X - 0.5, 0.032, sectionEnd);
      scene.addSlab(dirtyConcreteMaterial, X - 0.55, -4.2, sectionStart, X - 0.02, -0.7, sectionEnd);
    }
    scene.addSlab(concreteMaterial, X - 0.65, -0.7, ladderZStart, X - 0.38, 0.028, ladderZEnd);
    scene.addSlab(dirtyConcreteMaterial, X - 0.55, -4.2, ladderZStart, X - 0.38, -0.7, ladderZEnd);
    for (const capZ of [ladderZStart, ladderZEnd]) {
      scene.addSlab(wornSteelMaterial, X - 0.38, -0.16, capZ - 0.02, X + 0.02, 0.034, capZ + 0.02);
    }
    for (let rustZ = Z0 + 4; rustZ < Z1; rustZ += 6) {
      if (Math.abs(rustZ - LADDER_Z) < 1) continue;
      scene.addSlab(darkSteelMaterial, X - 0.03, -4.2, rustZ - 0.02, X - 0.012, -0.2, rustZ + 0.02, {
        castShadow: false,
      });
      scene.addDecal("rust_run", 0.7, X - 0.015, -1.3, rustZ + 1.4, "x+");
    }
    scene.addCollider(X - 0.65, -4.2, Z0 - 1, X, 0.028, Z1 + 1, "concrete", {
      noNav: true,
    });
    scene.addCollider(X + 0.03, -5, Z0 - 2, X + 0.7, 8, Z1 + 2, "concrete", {
      playerOnly: true,
    });

    {
      const ladderX = X - 0.12;
      for (const sideSign of [-1, 1]) {
        const railZ = LADDER_Z + sideSign * 0.26;
        scene.addTube(
          scene.getMaterial("paint_yellow"),
          [
            [ladderX, -3.9, railZ],
            [ladderX, 0.2, railZ],
            [ladderX, 0.95, railZ],
            [ladderX - 0.12, 1.12, railZ],
            [ladderX - 0.5, 1.12, railZ],
            [ladderX - 0.62, 0.95, railZ],
            [ladderX - 0.62, 0.03, railZ],
          ],
          0.024,
          { radialSegments: 7, tension: 0.2 },
        );
        scene.addBox(darkSteelMaterial, 0.12, 0.012, 0.12, ladderX - 0.62, 0.034, railZ);
      }
      for (let rungY = -3.7; rungY < 0; rungY += 0.3) {
        scene.addRod(
          galvanizedMaterial,
          [ladderX, rungY, LADDER_Z - 0.26],
          [ladderX, rungY, LADDER_Z + 0.26],
          0.014,
          { segments: 6 },
        );
      }
      for (const rungY of [-3, -1.6, -0.3]) {
        for (const sideSign of [-1, 1]) {
          scene.addRod(
            galvanizedMaterial,
            [ladderX, rungY, LADDER_Z + sideSign * 0.26],
            [X - 0.38, rungY, LADDER_Z + sideSign * 0.26],
            0.012,
          );
        }
      }
      for (const [bollardZ] of [
        [LADDER_Z - 2.6],
        [LADDER_Z - 0.9],
        [LADDER_Z + 0.9],
        [LADDER_Z + 2.6],
      ]) {
        scene.addCylinder(yellowPaintMaterial, 0.032, 1.05, X - 0.82, 0.525, bollardZ, {
          segments: 8,
        });
        scene.addCylinder(darkSteelMaterial, 0.09, 0.02, X - 0.82, 0.01, bollardZ, {
          segments: 10,
        });
        scene.addCylinder(darkSteelMaterial, 0.045, 0.03, X - 0.82, 1.06, bollardZ, {
          segments: 8,
        });
      }
      for (const [railStart, railEnd] of [
        [LADDER_Z - 2.6, LADDER_Z - 0.9],
        [LADDER_Z + 0.9, LADDER_Z + 2.6],
      ]) {
        for (const railY of [0.98, 0.55]) {
          scene.addTube(
            galvanizedMaterial,
            [
              [X - 0.82, railY, railStart],
              [X - 0.82, railY - 0.1, (railStart + railEnd) / 2 - 0.3],
              [X - 0.82, railY - 0.12, (railStart + railEnd) / 2 + 0.3],
              [X - 0.82, railY, railEnd],
            ],
            0.012,
            { radialSegments: 5 },
          );
        }
      }
      scene.addLabel("四号登船点", 0.2, X - 1.3, 0.006, LADDER_Z - 1.4, "y+", {
        color: "yellow",
        font: "stencil",
        distress: 0.4,
      });
    }

    const tireGeometry = new THREE.TorusGeometry(0.4, 0.16, 8, 16);
    tireGeometry.rotateY(Math.PI / 2);
    for (let tireZ = Z0 + 2.5, tireIndex = 0; tireZ < Z1; tireZ += 5, tireIndex++) {
      if (Math.abs(tireZ - LADDER_Z) < 2) continue;
      scene.addSlab(
        scene.getMaterial("wood_dark"),
        X,
        -3.9,
        tireZ - 0.16,
        X + 0.2,
        -0.25,
        tireZ + 0.16,
        { bevel: 0.02 },
      );
      scene.addSlab(darkSteelMaterial, X - 0.01, -0.5, tireZ - 0.2, X + 0.215, -0.42, tireZ + 0.2);
      scene.addSlab(darkSteelMaterial, X - 0.01, -2.4, tireZ - 0.2, X + 0.215, -2.32, tireZ + 0.2);
      const fenderZ = tireZ + 2.4;
      if (Math.abs(fenderZ - LADDER_Z) < 1.6 || fenderZ > Z1 - 0.5) continue;
      const fenderY = -0.85 - (tireIndex % 3) * 0.18;
      scene.addMesh(tireGeometry.clone(), scene.getMaterial("tire"), {
        position: [X + 0.17, fenderY, fenderZ],
      });
      if (tireIndex % 2) {
        scene.addMesh(tireGeometry.clone(), scene.getMaterial("tire"), {
          position: [X + 0.17, fenderY - 0.86, fenderZ + 0.05],
        });
      }
      for (const sideSign of [-1, 1]) {
        scene.addRod(
          galvanizedMaterial,
          [X - 0.02, 0.02, fenderZ + sideSign * 0.3],
          [X + 0.17, fenderY + 0.36, fenderZ + sideSign * 0.16],
          0.011,
          { segments: 5 },
        );
      }
      scene.addBox(darkSteelMaterial, 0.1, 0.03, 0.8, X - 0.06, 0.04, fenderZ);
    }

    const mooringZPositions = [-22, -12, -2, 9, 16.4, 25.6];
    for (const mooringZ of mooringZPositions) {
      scene.placeProp("bollard_mooring", 29.2, mooringZ, 0, {
        seed: Math.round(mooringZ + 40),
      });
    }
    {
      const blockedRanges = [
        ...mooringZPositions.map((position) => [position - 1.1, position + 1.1]),
        [LADDER_Z - 3, LADDER_Z + 3],
      ].sort((a, b) => a[0] - b[0]);
      let cursor = Z0 + 0.3;
      for (const [rangeStart, rangeEnd] of [...blockedRanges, [Z1 - 0.3, Z1]]) {
        if (rangeStart - cursor > 1) {
          scene.addSlab(
            yellowPaintMaterial,
            X - 0.4,
            0.12,
            cursor,
            X - 0.2,
            0.3,
            rangeStart,
            { bevel: 0.02 },
          );
          for (let markingZ = cursor + 0.3; markingZ < rangeStart; markingZ += 1.6) {
            scene.addBox(
              darkSteelMaterial,
              X - 0.42,
              0.028,
              markingZ - 0.12,
              X - 0.18,
              0.12,
              markingZ + 0.12,
            );
          }
        }
        cursor = Math.max(cursor, rangeEnd);
      }
    }

    for (const railX of QUAY_BOUNDS.RAILS) {
      scene.addSlab(darkSteelMaterial, railX - 0.19, 0, Z0 + 0.4, railX + 0.19, 0.007, Z1 - 0.4, {
        castShadow: false,
      });
      scene.addSlab(
        scene.getMaterial("steel_rust"),
        railX - 0.075,
        0,
        Z0 + 0.4,
        railX + 0.075,
        0.018,
        Z1 - 0.4,
        { castShadow: false },
      );
      scene.addSlab(
        wornSteelMaterial,
        railX - 0.037,
        0,
        Z0 + 0.4,
        railX + 0.037,
        0.034,
        Z1 - 0.4,
        { bevel: 0.008, castShadow: false },
      );
      for (let sleeperZ = Z0 + 0.8; sleeperZ < Z1 - 0.5; sleeperZ += 0.9) {
        for (const sideSign of [-1, 1]) {
          scene.addBox(
            darkSteelMaterial,
            0.07,
            0.022,
            0.1,
            railX + sideSign * 0.115,
            0.012,
            sleeperZ,
            { castShadow: false },
          );
        }
      }
      for (const [bufferZ, sideSign] of [
        [Z0 + 0.75, 1],
        [Z1 - 0.75, -1],
      ]) {
        scene.addSlab(yellowPaintMaterial, railX - 0.28, 0, bufferZ - 0.3, railX + 0.28, 0.75, bufferZ + 0.3, {
          bevel: 0.03,
        });
        scene.addSlab(
          scene.getMaterial("rubber"),
          railX - 0.16,
          0.3,
          bufferZ + sideSign * 0.3,
          railX + 0.16,
          0.62,
          bufferZ + sideSign * 0.42,
          { bevel: 0.03 },
        );
        scene.addSlab(darkSteelMaterial, railX - 0.34, 0, bufferZ - 0.38, railX + 0.34, 0.04, bufferZ + 0.38);
        scene.addCollider(railX - 0.28, 0, bufferZ - 0.36, railX + 0.28, 0.75, bufferZ + 0.36, "metal");
      }
    }

    buildFlatbedTrailer(scene, 23.3, -15.4, 2, true, 0.02);
    buildFlatbedTrailer(scene, 23.7, 14.4, 2, true, -0.025);
    scene.placeProp("jersey_barrier", 20.5, -4.7, Math.PI / 2 + 0.12, { seed: 31 });
    scene.placeProp("jersey_barrier", 25.3, 3.1, -0.2, { seed: 32 });
    buildChainlinkGate(scene, 25.7, -3.3, 0.08, "paint_blue", 2);
    scene.placeProp("sandbags", 20.6, 3, 1.25, { seed: 33 });
    scene.placeProp("barrel", 26.5, -1.7, 0, { seed: 34, color: "red" });
    scene.placeProp("barrel", 26.9, -1.05, 0.5, { seed: 35 });
    buildChainlinkBarrier(scene, 20.55, 1.35, 0.12);
    scene.placeProp("traffic_cone", 22, -1.9, 0, { seed: 36 });
    scene.placeProp("traffic_cone", 24.2, 1.7, 0, { seed: 37 });
    scene.stackContainers(23.2, -28.6, [
      [20, "white", { reefer: true }],
      [20, "white", { reefer: true }],
    ]);
    scene.stackContainers(23, -25.95, [[20, "grey", { reefer: true }]]);
    scene.placeProp("generator", 15, -26.6, 0.06, { seed: 41 });
    scene.placeProp("floodlight_stand", 16.4, -23.6, 0.3, { seed: 42 });
    buildCableRun(
      scene,
      [
        [16.1, -26.6],
        [18, -27.6],
        [19.2, -27.2],
        [19.6, -26.4],
      ],
      0.028,
    );
    buildCableRun(
      scene,
      [
        [15.6, -26],
        [16.2, -24.6],
        [16.4, -23.9],
      ],
      0.018,
    );
    buildChainlinkGate(scene, 27, -18.1, Math.PI / 2 + 0.05, "paint_orange", 5);
    scene.placeProp("tire_stack", 24.1, -9.5, 0, { seed: 43 });
    scene.placeProp("tire_stack", 25.05, -9.6, 0.5, { seed: 44 });
    scene.placeProp("cable_reel", 14.3, -12.9, 0.4, { seed: 45 });
    scene.placeProp("cable_reel", 15.6, -14.3, 1.9, { seed: 46 });
    scene.placeProp("pallet_stack", 20.3, -9.3, 0.1, { seed: 47 });
    scene.placeProp("crate_wood", 19.9, -22.6, 0.3, { seed: 48 });
    scene.placeProp("barrel", 12.75, -23.3, 0, { seed: 49, color: "blue" });
    scene.placeProp("barrel", 12.9, -24.1, 0, { seed: 50, color: "blue" });
    scene.placeProp("light_mast", 26.6, -28.7, 0, { seed: 51 });
    scene.placeProp("light_mast", 26.6, 26.7, 0, { seed: 52 });
    buildChainlinkGate(scene, 20.6, 22.4, 0.04, "paint_blue", 7);
    buildChainlinkGate(scene, 20.7, 24.2, -0.06, "paint_orange", 9);
    buildChainlinkBarrier(scene, 26.6, 5.5, 0.1);
    buildChainlinkBarrier(scene, 26.7, 6.45, -0.15, "paint_blue");
    scene.placeProp("crate_stack", 26.4, 23.6, 0.2, { seed: 53 });
    scene.placeProp("ibc_tote", 22.6, 26.3, 0.05, { seed: 54 });
    scene.placeProp("pallet_stack", 24, 26.2, 0.2, { seed: 55 });
    scene.placeProp("barrel", 22.6, 20.3, 0, { seed: 56, color: "yellow" });
    scene.placeProp("barrel", 23.4, 20.4, 0, { seed: 57 });
    scene.placeProp("tarp_cargo", 20.3, 12.6, Math.PI / 2, { seed: 59 });
    buildPipeBundle(scene, 19.6, 17.5, Math.PI / 2 + 0.05);
    buildWheelChock(scene, 19.6, 10.4, 0.4);
    buildWheelChock(scene, 20.5, 16.1, -2.6);
    scene.placeProp("traffic_cone", 28.2, 18.2, 0, { seed: 60 });
    scene.placeProp("traffic_cone", 28.3, 21.8, 0, { seed: 61 });
    buildCableRun(
      scene,
      [
        [28.9, 6.2],
        [28.6, 9.5],
        [28.95, 13],
        [28.7, 16.6],
        [28.3, 17.4],
        [28.6, 17.9],
        [28.9, 17.3],
      ],
      0.022,
    );

    this.relayPos = new THREE.Vector3(23, 0, 0);
    this.extraction = new THREE.Vector3(29, 0, LADDER_Z);
    return this;
  }
}

// ---------------------------------------------------------------------------
// 集装箱堆场
// ---------------------------------------------------------------------------
const QUARTER_TURN = Math.PI / 2;
const FORKLIFT_FORK_HEIGHT = 0.535;

class ContainerYardBuilder {
  constructor(scene) {
    this.scene = scene;
  }

  addSaggingCable(from, to, sag, radius = 0.018) {
    const points = [];
    for (let index = 0; index <= 8; index++) {
      const fraction = index / 8;
      points.push([
        from[0] + (to[0] - from[0]) * fraction,
        from[1] + (to[1] - from[1]) * fraction - sag * 4 * fraction * (1 - fraction),
        from[2] + (to[2] - from[2]) * fraction,
      ]);
    }
    this.scene.addTube("rubber", points, radius, {
      radialSegments: 5,
      tension: 0.5,
    });
  }

  build() {
    const scene = this.scene;

    // 主要箱区
    scene.stackContainers(-19.45, -5.12, [
      [20, "green"],
      [20, "grey"],
      [20, "orange"],
    ]);
    scene.stackContainers(-13.3, -5.12, [
      [
        20,
        "white",
        {
          reefer: true,
          flip: true,
        },
      ],
    ]);
    scene.stackContainers(3.7, -5.12, [
      [
        20,
        "blue",
        {
          doors: 0.8,
          flip: true,
        },
      ],
      [20, "white"],
    ]);
    scene.stackContainers(13.53, -5.12, [
      [20, "teal"],
      [20, "grey"],
    ]);
    scene.stackContainers(-19.45, 2.08, [[20, "blue"]]);
    scene.stackContainers(-13.35, 2.08, [[20, "red"]]);
    scene.stackContainers(0.8, 2.08, [
      [40, "orange"],
      [40, "teal"],
      [
        20,
        "blue",
        {
          dx: 3,
        },
      ],
    ]);
    scene.stackContainers(12.3, 2.08, [
      [20, "red"],
      [20, "yellow"],
    ]);
    scene.stackContainers(-21.1, 9.92, [[20, "yellow"]], 0, 0.3);
    scene.stackContainers(
      -13.6,
      9.92,
      [
        [20, "green"],
        [20, "blue"],
        [20, "orange"],
      ],
      0,
      0.3,
    );
    scene.stackContainers(
      -21.6,
      12.42,
      [
        [20, "red"],
        [20, "white"],
        [20, "teal"],
      ],
      0,
      0.3,
    );
    scene.stackContainers(
      -15.4,
      12.42,
      [
        [
          20,
          "grey",
          {
            doors: 0.6,
          },
        ],
      ],
      0,
      0.3,
    );
    scene.stackContainers(4.43, 12.42, [[20, "blue"]], 0, 0);
    scene.stackContainers(13.53, 12.42, [[20, "green"]], 0, 0);
    scene.addStairs(-0.1, 12.42, 0, 0, {
      seed: 9,
    });
    scene.addCatwalk(8.98, 12.42, 0, 2.54, {
      seed: 10,
    });

    for (const railX of [7.6, 10.36]) {
      for (const railZ of [11.86, 12.98]) {
        scene.addRod("steel_galv", [railX, 0, railZ], [railX, 2.5, railZ], 0.035);
      }
    }

    scene.placeProp(
      "sandbags",
      15.95,
      12.42,
      QUARTER_TURN,
      {
        seed: 61,
      },
      2.59,
    );
    scene.placeProp(
      "crate_wood",
      14.3,
      11.75,
      0.1,
      {
        seed: 62,
      },
      2.59,
    );
    scene.placeProp(
      "sandbags",
      2.3,
      11.75,
      0,
      {
        seed: 63,
      },
      2.59,
    );

    // 后排箱区
    scene.stackContainers(-16.4, 20.12, [
      [40, "grey"],
      [40, "green"],
    ]);
    scene.stackContainers(-2.25, 20.12, [[20, "red"]]);
    scene.stackContainers(3.85, 20.12, [
      [20, "white"],
      [20, "blue"],
    ]);
    scene.stackContainers(13.53, 20.12, [
      [20, "orange"],
      [20, "teal"],
      [20, "red"],
    ]);
    scene.stackContainers(-16.4, 22.62, [
      ["hc", "teal"],
      [40, "yellow"],
      [40, "blue"],
    ]);
    scene.stackContainers(0.8, 22.62, [
      [40, "green"],
      ["hc", "orange"],
    ]);
    scene.stackContainers(13.53, 22.62, [
      [
        20,
        "grey",
        {
          doors: 0.4,
        },
      ],
    ]);
    scene.stackContainers(
      -22.6,
      -19.2,
      [
        [40, "red"],
        [40, "white"],
      ],
      QUARTER_TURN,
    );
    scene.stackContainers(
      -30.2,
      -18.4,
      [
        [
          20,
          "yellow",
          {
            doors: 0.5,
          },
        ],
      ],
      0.35,
      0,
    );
    scene.stackContainers(-31.2, 24.7, [
      [40, "teal"],
      [40, "orange"],
    ]);

    for (const [lightX, lightZ] of [
      [-23.4, 0.5],
      [-23.4, 21.4],
      [17, -8.7],
      [17, 18.6],
      [-20.6, -11.6],
    ]) {
      scene.placeProp("light_mast", lightX, lightZ, 0, {
        seed: Math.round(lightX * 3 + lightZ),
      });
    }

    this.addSaggingCable([-23.4, 12.4, 0.5], [-20.6, 12.4, -11.6], 1.3);
    this.addSaggingCable([-20.6, 11.8, -11.6], [-16.2, 7.25, -11.4], 0.9);
    this.addSaggingCable([-23.4, 12, 0.5], [-27.6, 12.2, -0.9], 0.5);
    this.addSaggingCable([17, 12.4, -8.7], [12.3, 7.3, -11.3], 1);

    buildPipeBundle(scene, -20.9, 8.3, 0.02);
    buildWheelChock(scene, -18.6, 3.75, 1.7);
    buildWheelChock(scene, 0.4, 13.3, 0.3);
    scene.placeProp("barrel", -19.6, 3.85, 0, {
      seed: 1,
      color: "blue",
    });
    scene.placeProp("barrel", -18.9, 3.95, 0.7, {
      seed: 2,
      color: "blue",
    });
    scene.placeProp("pallet_stack", -17.4, 4, 0.08, {
      seed: 3,
    });
    scene.placeProp("crate_stack", -14.3, 8.05, 0.04, {
      seed: 4,
    });
    scene.placeProp("ibc_tote", -12.95, 7.95, -0.05, {
      seed: 5,
    });

    // 叉车与货叉上的货物
    {
      const forwardX = Math.cos(-0.22);
      const forwardZ = -Math.sin(-0.22);
      scene.placeProp("forklift", -8.6, 4.5, -0.22, {
        seed: 6,
        forksUp: 0.3,
      });
      const loadX = -8.6 + forwardX * 1.42;
      const loadZ = 4.5 + forwardZ * 1.42;
      scene.placeProp(
        "pallet",
        loadX,
        loadZ,
        -0.22,
        {
          seed: 7,
        },
        FORKLIFT_FORK_HEIGHT,
        {
          skipCollision: true,
        },
      );
      scene.placeProp(
        "crate_wood",
        loadX,
        loadZ,
        -0.22 + 0.05,
        {
          seed: 8,
        },
        FORKLIFT_FORK_HEIGHT + 0.144,
        {
          skipCollision: true,
        },
      );
      scene.addCollider(
        loadX - 0.62,
        FORKLIFT_FORK_HEIGHT - 0.1,
        loadZ - 0.62,
        loadX + 0.62,
        FORKLIFT_FORK_HEIGHT + 1.15,
        loadZ + 0.62,
        "wood",
      );
      buildWheelChock(scene, -8.6 - 1, 4.5 + 0.78, 0.2);
      buildWheelChock(scene, -11.9, 3.6, 2.4);
    }

    // 中部通道杂物
    scene.placeProp("jersey_barrier", -2.9, 5.3, 0.12, {
      seed: 11,
    });
    scene.placeProp("jersey_barrier", 5.6, 5, -0.1, {
      seed: 12,
    });
    scene.placeProp("sandbags", -1.7, 9.7, 0.5, {
      seed: 13,
    });
    scene.placeProp("ibc_tote", 5.9, 8.9, 0.1, {
      seed: 14,
    });
    scene.placeProp("ibc_tote", 5.95, 10.05, -0.05, {
      seed: 15,
    });
    scene.placeProp("barrel", 4.9, 9.7, 0, {
      seed: 16,
      color: "red",
    });
    scene.placeProp("crate_stack", -3.9, 10.5, 0.1, {
      seed: 17,
    });
    scene.placeProp("crate_wood", -3.8, 9.35, -0.2, {
      seed: 18,
    });
    scene.placeProp("pallet_stack", -4.4, 11.8, 0.02, {
      seed: 19,
    });
    scene.placeProp("cable_reel", 4.2, 10.5, 0.3, {
      seed: 20,
    });
    scene.placeProp("tarp_cargo", 12.9, 10, 0.04, {
      seed: 21,
    });
    scene.placeProp("jersey_barrier", 11.6, 3.95, 0.03, {
      seed: 81,
    });
    scene.placeProp("ibc_tote", 15.2, 10.2, 0.1, {
      seed: 82,
    });

    for (const [coneX, coneZ] of [
      [0.2, 6.3],
      [2.9, 6.4],
      [2.9, 8.8],
      [0.1, 8.7],
    ]) {
      scene.placeProp("traffic_cone", coneX, coneZ, 0, {
        seed: Math.round(coneX * 9 + coneZ * 5),
      });
    }

    // 前场通道
    buildChainlinkBarrier(scene, -9.55, 9.3, 0.04);
    buildPipeBundle(scene, -7.6, 11.9, QUARTER_TURN + 0.06);
    buildChainlinkBarrier(scene, 9.9, 12.9, QUARTER_TURN, "paint_blue");
    scene.placeProp("sign_post", -4.8, 3.72, QUARTER_TURN, {
      seed: 22,
      sign: "hazard_voltage",
    });
    buildUtilityPost(scene, 0.9, 3.62, 0);
    buildCableRun(
      scene,
      [
        [0.9, 3.9],
        [1.2, 5.2],
        [0.8, 6.2],
        [1.5, 7.1],
      ],
      0.03,
    );
    scene.placeProp("tarp_cargo", -13.5, -3.1, 0.05, {
      seed: 23,
    });
    scene.placeProp("pallet_stack", -20.6, -0.1, 0.2, {
      seed: 24,
    });
    scene.placeProp("tire_stack", -9.6, 0.2, 0, {
      seed: 25,
    });
    scene.placeProp("barrel", 4.5, 0.35, 0, {
      seed: 26,
      color: "yellow",
    });
    scene.placeProp("barrel", 5.2, 0.3, 0.4, {
      seed: 27,
    });
    scene.placeProp("jersey_barrier", 12.2, 0.4, 0.03, {
      seed: 28,
    });
    scene.placeProp("crate_wood", 11.2, -3.3, 0.3, {
      seed: 29,
    });
    scene.placeProp("cardboard_boxes", -2, 0.3, 0.2, {
      seed: 30,
    });
    buildChainlinkGate(scene, -4.2, -3.2, 0.03, "paint_orange", 3);
    scene.placeProp("jersey_barrier", -0.9, -7.5, 0.1, {
      seed: 31,
    });
    scene.placeProp("sandbags", -6.7, -7.8, -0.1, {
      seed: 32,
    });
    scene.placeProp("dumpster", -12.3, -7.05, 0, {
      seed: 33,
    });
    scene.placeProp("gas_cylinders", 9.6, -10.45, 0, {
      seed: 34,
    });
    scene.placeProp("pallet_stack", 1.2, -9.9, 0.1, {
      seed: 35,
    });
    scene.placeProp("barrel", 2.2, -10.3, 0, {
      seed: 36,
      color: "green",
    });
    scene.placeProp("cable_reel", -18.2, -8, 0.2, {
      seed: 37,
    });
    scene.placeProp("traffic_cone", -6.5, -9.9, 0, {
      seed: 38,
    });
    scene.placeProp("traffic_cone", -0.5, -9.9, 0, {
      seed: 39,
    });
    buildCableRun(
      scene,
      [
        [4.6, -10.9, 0.5],
        [4.7, -10.6, 0.05],
        [4.2, -9.2],
        [1, -8.4],
        [-2.6, -9.1],
        [-4.6, -6.4],
        [-5.9, -5.9],
      ],
      0.024,
    );

    // 后排与侧边堆场
    scene.placeProp("pipe_stack", -16, 14.4, 0, {
      seed: 41,
    });
    scene.placeProp("crate_stack", -10.95, 18.25, 0.06, {
      seed: 42,
    });
    scene.placeProp("barrel", -3, 18.35, 0, {
      seed: 43,
      color: "blue",
    });
    scene.placeProp("dumpster", 4.2, 14.55, 0.02, {
      seed: 44,
    });
    scene.placeProp("tire_stack", 10.95, 18.3, 0, {
      seed: 45,
    });
    scene.placeProp("ibc_tote", 12, 18.25, 0, {
      seed: 46,
    });
    scene.placeProp("pallet_stack", -12.3, 18.2, 0.1, {
      seed: 47,
    });
    scene.placeProp("tarp_cargo", -20.5, 18.05, 0.03, {
      seed: 48,
    });
    scene.placeProp("jersey_barrier", 0.6, 15.5, 0.12, {
      seed: 49,
    });
    scene.placeProp("tire_stack", -8, 26.9, 0, {
      seed: 51,
    });
    scene.placeProp("pallet_stack", 8.7, 27, 0.3, {
      seed: 52,
    });
    scene.placeProp("crate_wood", -2, 27, 0.2, {
      seed: 53,
    });
    scene.placeProp("barrel", 11.2, 27.1, 0, {
      seed: 54,
    });
    scene.placeProp("cardboard_boxes", -21, 26.9, 0.4, {
      seed: 55,
    });
    buildChainlinkBarrier(scene, 16, 26.9, 0.1);
    scene.placeProp("pipe_stack", -30.5, -27, 0.03, {
      seed: 56,
    });
    scene.placeProp("pipe_stack", -30.2, -25.4, -0.02, {
      seed: 57,
    });
    scene.placeProp("dumpster", -17, -14, QUARTER_TURN, {
      seed: 58,
    });
    scene.placeProp("tarp_cargo", -27.5, -11.6, 0.3, {
      seed: 59,
    });
    scene.placeProp("tarp_cargo", -29.9, -11, -0.2, {
      seed: 60,
    });
    scene.placeProp("cable_reel", -34.6, -22.5, 1, {
      seed: 64,
    });
    scene.placeProp("tire_stack", -25.4, -26.9, 0, {
      seed: 65,
    });
    scene.placeProp("gas_cylinders", -16.9, -20.4, QUARTER_TURN, {
      seed: 66,
    });
    scene.placeProp("crate_stack", -34.8, -13.5, 0.2, {
      seed: 67,
    });
    scene.placeProp("barrel", -33.6, -13, 0, {
      seed: 68,
    });
    buildChainlinkGate(scene, -36.6, -26, QUARTER_TURN, "paint_blue", 4);
    scene.placeProp("generator", -34.2, 14.2, 0.15, {
      seed: 71,
    });
    scene.placeProp("floodlight_stand", -31.4, 12.7, 0.55, {
      seed: 72,
    });
    buildCableRun(
      scene,
      [
        [-33.2, 14],
        [-32.4, 13.2],
        [-31.6, 12.9],
      ],
      0.02,
    );
    scene.placeProp("tire_stack", -36.6, 17.2, 0, {
      seed: 73,
    });
    scene.placeProp("tire_stack", -36.5, 18.3, 0.6, {
      seed: 74,
    });
    scene.placeProp("dumpster", -36.4, 21, QUARTER_TURN, {
      seed: 75,
    });
    scene.placeProp("pallet_stack", -27.8, 16.6, 0.4, {
      seed: 76,
    });
    scene.placeProp("jerry_can", -33, 15.2, 0.4, {
      seed: 77,
    });
    scene.placeProp("jerry_can", -33.3, 15.35, 1.9, {
      seed: 78,
    });
    scene.placeProp("crate_wood", -28.6, 20.6, 0.1, {
      seed: 79,
    });
    scene.placeProp("ibc_tote", -26.6, 21.2, 0, {
      seed: 80,
    });

    // 通道标识与墙面标记
    buildLaneSign(scene, -22.9, -3.62, "一号通道", "x-");
    buildLaneSign(scene, -22.95, 3.62, "二号通道", "x-");
    buildLaneSign(scene, -25, 14, "三号通道", "x-");
    buildLaneSign(scene, 16.9, 9.5, "二号通道", "x+");
    scene.addLabel("四号泊位维修车间", 0.55, 4.2, 4.3, SHED_BOUNDS.Z1 + 0.064, "z+", {
      color: "white",
      font: "stencil",
      distress: 0.45,
    });
    scene.addDecal("berth4", 3.2, -12, 3.4, SHED_BOUNDS.Z1 + 0.064, "z+");
    scene.addDecal("rust_run", 1, 9, 3.2, SHED_BOUNDS.Z1 + 0.064, "z+");
    scene.addDecal("grime_streak", 1.2, -14, 3.9, SHED_BOUNDS.Z1 + 0.064, "z+");

    return this;
  }
}

// ---------------------------------------------------------------------------
// 外围围栏与闸门
// ---------------------------------------------------------------------------
const PERIMETER_BOUNDS = {
  X0: -38,
  X1: 30,
  Z0: -30,
  Z1: 28,
  GATE_Z0: 2,
  GATE_Z1: 8,
};

class PerimeterFenceBuilder {
  constructor(scene) {
    this.scene = scene;
  }

  addFenceLine(fromX, fromZ, toX, toZ, seed) {
    const scene = this.scene;
    const length = Math.hypot(toX - fromX, toZ - fromZ);
    const panelCount = Math.max(1, Math.round(length / 3.35));
    const spacing = length / (panelCount * 3);
    const alongX = Math.abs(toX - fromX) > Math.abs(toZ - fromZ);
    for (let index = 0; index < panelCount; index++) {
      const fraction = (index + 0.5) / panelCount;
      const panel = scene.placeProp(
        "fence_panel",
        fromX + (toX - fromX) * fraction,
        fromZ + (toZ - fromZ) * fraction,
        alongX ? 0 : QUARTER_TURN,
        {
          seed: seed + index,
          posts: index === panelCount - 1 ? "both" : "left",
        },
        0,
        {
          skipCollision: true,
        },
      );
      panel.scale.x = spacing;
    }
    scene.addCollider(
      Math.min(fromX, toX) - 0.05,
      0,
      Math.min(fromZ, toZ) - 0.05,
      Math.max(fromX, toX) + 0.05,
      2.4,
      Math.max(fromZ, toZ) + 0.05,
      "metal",
    );
    scene.addCollider(
      Math.min(fromX, toX) - 0.3,
      0,
      Math.min(fromZ, toZ) - 0.3,
      Math.max(fromX, toX) + 0.3,
      7,
      Math.max(fromZ, toZ) + 0.3,
      "metal",
      {
        playerOnly: true,
      },
    );
  }

  build() {
    const scene = this.scene;
    const { X0, X1, Z0, Z1, GATE_Z0, GATE_Z1 } = PERIMETER_BOUNDS;

    this.addFenceLine(X0, Z0, X1, Z0, 100);
    this.addFenceLine(X0, Z1, X1, Z1, 200);
    this.addFenceLine(X0, Z0, X0, GATE_Z0, 300);
    this.addFenceLine(X0, GATE_Z1, X0, Z1, 400);

    for (const gateZ of [GATE_Z0 - 0.1, GATE_Z1 + 0.1]) {
      scene.addBox("steel_dark", 0.22, 3.4, 0.22, X0, 1.7, gateZ, {
        bevel: 0.02,
      });
      scene.addBox("hazard_stripes", 0.26, 1.2, 0.26, X0, 0.6, gateZ, {
        bevel: 0.02,
      });
      scene.addCollider(X0 - 0.13, 0, gateZ - 0.13, X0 + 0.13, 3.4, gateZ + 0.13, "metal");
    }

    {
      const gateCenterZ = GATE_Z1 + 3.3;
      const gateX = X0 + 0.28;
      scene.addBox("chainlink", 0.012, 2.1, 6, gateX, 1.25, gateCenterZ);
      for (const postZ of [gateCenterZ - 3, gateCenterZ, gateCenterZ + 3]) {
        scene.addBox("steel_galv", 0.06, 2.2, 0.06, gateX, 1.25, postZ);
      }
      for (const railY of [0.18, 2.32, 1.25]) {
        scene.addBox("steel_galv", 0.06, 0.06, 6.06, gateX, railY, gateCenterZ);
      }
      scene.addRod("steel_galv", [gateX, 0.2, gateCenterZ - 3], [gateX, 2.3, gateCenterZ], 0.018);
      scene.addRod("steel_galv", [gateX, 0.2, gateCenterZ + 3], [gateX, 2.3, gateCenterZ], 0.018);
      scene.addSlab(
        "steel_dark",
        gateX - 0.05,
        0,
        GATE_Z0 - 0.3,
        gateX + 0.05,
        0.03,
        gateCenterZ + 3.2,
        {
          castShadow: false,
        },
      );
      for (const wheelZ of [gateCenterZ - 2.4, gateCenterZ + 2.4]) {
        scene.addCylinder("rubber", 0.09, 0.05, gateX, 0.1, wheelZ, {
          axis: "x",
          segments: 10,
        });
      }
    }

    scene.addCollider(X0 - 0.4, 0, GATE_Z0, X0 - 0.1, 7, GATE_Z1, "metal", {
      playerOnly: true,
    });
    scene.placeProp("guard_booth", -35.2, 0.35, 0, {
      seed: 1,
    });
    scene.placeProp("gate_arm", -36.3, 5, QUARTER_TURN, {
      seed: 2,
    });

    for (const [postX, postZ] of [
      [-37, 1.75],
      [-34.4, 2.3],
      [-37, 8.3],
      [-35.6, 8.9],
      [-34.4, 9.9],
      [-33.5, -1.1],
    ]) {
      scene.placeProp("bollard_post", postX, postZ, 0, {
        seed: Math.round(postX * 11 + postZ * 7),
      });
    }

    scene.placeProp("jersey_barrier", -34.7, 3.75, QUARTER_TURN + 0.08, {
      seed: 3,
    });
    scene.placeProp("jersey_barrier", -33.3, 8.3, QUARTER_TURN - 0.06, {
      seed: 4,
    });
    scene.placeProp("jersey_barrier", -30.6, 10.4, 0.03, {
      seed: 5,
    });
    scene.placeProp("jersey_barrier", -27.3, 1.45, 0.05, {
      seed: 6,
    });
    scene.placeProp("jersey_barrier", -32.2, 1.45, -0.04, {
      seed: 7,
    });
    scene.placeProp("sign_post", -33.2, 9.6, QUARTER_TURN, {
      seed: 8,
      sign: "no_entry",
    });
    scene.placeProp("sign_post", -25.3, 1.1, QUARTER_TURN, {
      seed: 9,
      sign: "berth4",
    });
    scene.placeProp("sign_post", -36.6, -1.6, QUARTER_TURN, {
      seed: 10,
      sign: "hazard_general",
    });

    for (const [coneX, coneZ] of [
      [-34.6, 5.6],
      [-28.3, 2],
      [-33.2, 6.5],
      [-26.6, 9.8],
      [-31.8, 9.9],
    ]) {
      scene.placeProp("traffic_cone", coneX, coneZ, 0, {
        seed: Math.round(coneX * 5 + coneZ * 3),
      });
    }

    scene.placeProp("light_mast", -27.6, -0.9, 0, {
      seed: 11,
    });
    scene.placeProp("light_mast", -36.3, 12.4, 0, {
      seed: 12,
    });
    scene.placeProp("barrel", -33.9, 2, 0, {
      seed: 13,
      color: "yellow",
    });
    scene.placeProp("pallet_stack", -36.4, 10.3, 0.2, {
      seed: 14,
    });
    scene.addDecal("no_entry", 0.7, X0 + 0.34, 1.5, GATE_Z1 + 3.3, "x+");
    scene.addDecal("arrow", 2.2, -30.5, 0.006, 6, "y+", 0);

    return this;
  }
}

// ---------------------------------------------------------------------------
// 关卡装配
// ---------------------------------------------------------------------------
function vec3(x, y, z) {
  return new THREE.Vector3(x, y, z);
}

function hasNoMergeAncestor(node, root) {
  for (; node && node !== root; ) {
    if (node.userData && node.userData.noMerge) return true;
    node = node.parent;
  }
  return false;
}

function countMeshes(root) {
  let count = 0;
  root.traverse((node) => {
    if (node.isMesh) count++;
  });
  return count;
}

export class LevelBuilder {
  /** 关卡展示场景：固定机位环视堆场与码头。 */
  static showcase(ctx) {
    return createShowcase(ctx);
  }

  constructor(ctx) {
    this.ctx = ctx;
    this.root = new THREE.Group();
    this.root.name = "level";
    ctx.scene.add(this.root);

    this.sceneBuilder = new LevelSceneBuilder(ctx);
    this.yard = new ContainerYardBuilder(this.sceneBuilder);
    this.perimeter = new PerimeterFenceBuilder(this.sceneBuilder);
    this.shed = new ShedBuilder(this.sceneBuilder);
    this.quay = new QuayAreaBuilder(this.sceneBuilder);

    this.labelAtlas = {
      count: 0,
      update() {},
    };
    this.mergedRoot = null;
    this.triangleCount = 0;
    this.updateErrorReported = false;
    this.relayNodes = [];

    this.playerStart = null;
    this.objectives = [];
    this.extraction = null;
    this.enemySpawns = [];
    this.zones = [];
    this.interiorBoxes = [];
    this.cinematicPath = [];
    this.coverPoints = [];
    this.skylights = [];
    this.shedLights = [];
    this.vantage = null;
    this.stats = null;
    this.placed = [];
  }

  static async create(ctx) {
    const builder = new LevelBuilder(ctx);
    builder.build();
    return builder;
  }

  build() {
    const ctx = this.ctx;
    const scene = this.sceneBuilder;

    // 先铺堆场与外围，再搭建仓库和码头。
    this.yard.build();
    this.perimeter.build();
    this.shed.build();
    this.quay.build();

    const relayA = scene.placeProp(
      "relay_node",
      1.5,
      7.5,
      0.35,
      {
        seed: 1,
      },
      0,
    );
    const relayB = scene.placeProp(
      "relay_node",
      this.shed.relayPos.x,
      this.shed.relayPos.z,
      QUARTER_TURN * 0.9,
      {
        seed: 2,
      },
      SHED_BOUNDS.FLOOR,
    );
    const relayC = scene.placeProp(
      "relay_node",
      this.quay.relayPos.x,
      this.quay.relayPos.z,
      -0.2,
      {
        seed: 3,
      },
      0,
    );
    this.relayNodes = [relayA, relayB, relayC];

    buildCableRun(
      scene,
      [
        [-2, -27.5, 1.2],
        [-2, -27.55, 0.08],
        [-1.4, -25.6],
        [-2.4, -23],
        [-1.9, -20.3],
      ],
      0.03,
      scene.getInteriorMaterial("rubber"),
      SHED_BOUNDS.FLOOR + 0.028,
    );
    buildUtilityPost(scene, 20.4, -7.3, 0.2);
    buildCableRun(
      scene,
      [
        [20.5, -7],
        [21.4, -4.9],
        [22.4, -2.6],
        [22.9, -0.7],
      ],
      0.03,
    );
    scene.staticRoot.updateMatrixWorld(true);

    // 把标记为 noMerge 的对象移到动态根节点。
    const detached = [];
    scene.staticRoot.traverse((node) => {
      if (
        node.userData &&
        node.userData.noMerge &&
        !(node.parent && hasNoMergeAncestor(node.parent, scene.staticRoot))
      ) {
        detached.push(node);
      }
    });
    for (const node of detached) {
      scene.dynamicRoot.attach(node);
    }

    // 合并使用相同材质的顶点色变体，减少绘制调用。
    const materials = new Set();
    scene.staticRoot.traverse((node) => {
      if (node.isMesh && !Array.isArray(node.material)) materials.add(node.material);
    });
    const materialRemap = new Map();
    for (const material of materials) {
      if (
        !material.isMeshStandardMaterial ||
        material.vertexColors ||
        material.transparent ||
        !material.name ||
        !(ctx.mats.names || []).includes(material.name)
      ) {
        continue;
      }
      try {
        const interiorOptions =
          material.userData && material.userData.interior
            ? {
                interior: true,
              }
            : {};
        if (ctx.mats.get(material.name, interiorOptions) !== material) continue;
        const vertexColorMaterial = ctx.mats.get(material.name, {
          ...interiorOptions,
          vertexColors: true,
        });
        if (vertexColorMaterial !== material && materials.has(vertexColorMaterial)) {
          materialRemap.set(material, vertexColorMaterial);
        }
      } catch {
        // 材质注册表不可用时保持原材质。
      }
    }
    scene.staticRoot.traverse((node) => {
      if (!node.isMesh || Array.isArray(node.material)) return;
      const replacement = materialRemap.get(node.material);
      if (replacement) node.material = replacement;
      const casts = !node.material.transparent && !node.material.isMeshBasicMaterial;
      node.castShadow = casts;
      node.receiveShadow = !node.material.isMeshBasicMaterial;
    });

    try {
      this.labelAtlas = LabelAtlasBuilder.build(scene.staticRoot);
    } catch (error) {
      console.error("[level] label atlas failed", error);
    }

    const mergedRoot = flattenGroup(scene.staticRoot);
    mergedRoot.name = "level-merged";
    this.root.add(mergedRoot);
    this.root.add(scene.dynamicRoot);
    this.mergedRoot = mergedRoot;

    for (const relay of [relayA, relayB, relayC]) {
      for (let index = relay.children.length - 1; index >= 0; index--) {
        relay.remove(relay.children[index]);
      }
      scene.dynamicRoot.add(relay);
    }

    let triangleCount = 0;
    mergedRoot.traverse((node) => {
      if (node.isMesh) {
        const geometry = node.geometry;
        triangleCount +=
          (geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3;
      }
    });
    this.triangleCount = triangleCount;

    this.playerStart = {
      pos: vec3(-32, 0, 6),
      yaw: -QUARTER_TURN,
    };
    this.objectives = [
      {
        id: "relay_a",
        label: "甲号中继 · 堆场",
        zone: "yard",
        pos: vec3(1.5, 0, 7.5),
        object: relayA,
      },
      {
        id: "relay_b",
        label: "乙号中继 · 仓库",
        zone: "shed",
        pos: vec3(this.shed.relayPos.x, SHED_BOUNDS.FLOOR, this.shed.relayPos.z),
        object: relayB,
      },
      {
        id: "relay_c",
        label: "丙号中继 · 码头",
        zone: "quay",
        pos: vec3(this.quay.relayPos.x, 0, this.quay.relayPos.z),
        object: relayC,
      },
    ];

    this.enemySpawns = [
      this.createGroundSpawn(-19, -1.4, "yard"),
      this.createGroundSpawn(3.5, -1.6, "yard"),
      this.createGroundSpawn(14.2, 16.4, "yard"),
      this.createGroundSpawn(-3.2, 16.6, "yard"),
      this.createGroundSpawn(-16, 26, "yard"),
      this.createGroundSpawn(6, 26, "yard"),
      this.createGroundSpawn(4.2, -5.12, "yard"),
      this.createGroundSpawn(-7.8, 21.4, "yard"),
      this.createGroundSpawn(-11.3, 12.5, "yard"),
      this.createGroundSpawn(17.5, 22.2, "yard"),
      this.createAirSpawn(10, 11, 23.5, "yard"),
      this.createAirSpawn(2, 11, 21.5, "yard"),
      this.createAirSpawn(13, 9, 11, "yard"),
      this.createAirSpawn(-4, 12.5, -4.5, "yard"),
      this.createAirSpawn(9, 10, 1.5, "yard"),
      this.createAirSpawn(-10, 12, 24.5, "yard"),
      this.createGroundSpawn(-12.4, -24.8, "shed"),
      this.createGroundSpawn(9.6, -25.3, "shed"),
      this.createGroundSpawn(-13.4, -19.6, "shed"),
      this.createGroundSpawn(4.6, -13.8, "shed"),
      this.createGroundSpawn(-21, -27.2, "shed"),
      this.createGroundSpawn(-18.6, -22, "shed"),
      this.createGroundSpawn(13.6, -24, "shed"),
      this.createGroundSpawn(-26.6, -15, "shed"),
      this.createAirSpawn(-8, 5.4, -20.5, "shed"),
      this.createAirSpawn(5, 5.2, -18, "shed"),
      this.createAirSpawn(-20, 10.5, -20, "shed"),
      this.createAirSpawn(14.5, 10, -22, "shed"),
      this.createAirSpawn(-2, 12.5, -8.5, "shed"),
      this.createGroundSpawn(27.7, -24.2, "quay"),
      this.createGroundSpawn(18.3, -25.4, "quay"),
      this.createGroundSpawn(27.2, -12.6, "quay"),
      this.createGroundSpawn(20.2, 14, "quay"),
      this.createGroundSpawn(23.4, 23.2, "quay"),
      this.createGroundSpawn(18, 24.4, "quay"),
      this.createGroundSpawn(27.4, 11.6, "quay"),
      this.createAirSpawn(36, 9, 4, "quay"),
      this.createAirSpawn(38, 11, -6, "quay"),
      this.createAirSpawn(35, 8.5, 16, "quay"),
      this.createAirSpawn(24, 12.5, 10.5, "quay"),
      this.createAirSpawn(33.5, 10, 24.5, "quay"),
      this.createAirSpawn(22, 13, -14, "quay"),
    ];

    this.zones = [
      {
        name: "gate",
        min: [-40, -30],
        max: [-24, 30],
      },
      {
        name: "yard",
        min: [-24, -10],
        max: [16, 30],
      },
      {
        name: "shed",
        min: [-24, -30],
        max: [16, -10],
      },
      {
        name: "quay",
        min: [16, -30],
        max: [40, 30],
      },
    ];

    this.interiorBoxes = [
      {
        min: vec3(SHED_BOUNDS.X0, 0, SHED_BOUNDS.Z0),
        max: vec3(SHED_BOUNDS.X1, SHED_BOUNDS.RIDGE, SHED_BOUNDS.Z1),
      },
    ];

    this.cinematicPath = [
      {
        pos: [-34, 1.6, 6.2],
        look: [-12, 2.6, 6.6],
      },
      {
        pos: [-20, 1.3, 5.6],
        look: [0, 2.2, 7],
      },
      {
        pos: [-6.2, 2.1, 7.9],
        look: [2, 1.6, 7.6],
      },
      {
        pos: [-6.6, 2.5, 0.4],
        look: [-4, 2.6, -12],
      },
      {
        pos: [-4.4, 1.9, -8.6],
        look: [-2.4, 2.8, -19.5],
      },
      {
        pos: [-3.2, 2.2, -15],
        look: [-2, 2.2, -20.5],
      },
      {
        pos: [4.2, 2.6, -19.6],
        look: [12, 3.2, -19.5],
      },
      {
        pos: [15, 2, -19.5],
        look: [24, 3.5, -6],
      },
      {
        pos: [20.2, 1.7, -9],
        look: [23, 1.6, 0],
      },
      {
        pos: [25.9, 1.8, 1.5],
        look: [27.5, 1.2, 12],
      },
      {
        pos: [27.3, 1.8, 12],
        look: [29.6, 0.4, 20],
      },
      {
        pos: [28.4, 1.9, 17.2],
        look: [31.5, -0.8, 21],
      },
    ];

    this.coverPoints = [
      vec3(-33.9, 0, 3.8),
      vec3(-27.3, 0, 2.3),
      vec3(-19.2, 0, 4.7),
      vec3(-17.4, 0, 4.9),
      vec3(-12.5, 0, 7.2),
      vec3(-9.3, 0, 6.4),
      vec3(-6.3, 0, 7.3),
      vec3(-2.9, 0, 6.1),
      vec3(-2.9, 0, 4.5),
      vec3(5.6, 0, 5.8),
      vec3(5.6, 0, 4.2),
      vec3(-2.2, 0, 10.4),
      vec3(5, 0, 8.9),
      vec3(-4.8, 0, 10.6),
      vec3(7.5, 0, 7.7),
      vec3(9.2, 0, 4.4),
      vec3(-1, 0, 13.6),
      vec3(-13.5, 0, -1.5),
      vec3(-9.6, 0, -0.7),
      vec3(7.8, 0, -1.5),
      vec3(-4.2, 0, -2.2),
      vec3(-0.9, 0, -6.7),
      vec3(-6.7, 0, -7),
      vec3(1.2, 0, -8.9),
      vec3(-8.1, 0, 15.4),
      vec3(0.6, 0, 16.9),
      vec3(4.2, 0, 15.7),
      vec3(-16, 0, 15.6),
      vec3(12, 0, 17.2),
      vec3(2.9, 0, -17),
      vec3(4.2, 0, -15.3),
      vec3(6.9, 0, -20.6),
      vec3(-7.6, 0, -17.4),
      vec3(-8.3, 0, -14.3),
      vec3(9.6, 0, -21.9),
      vec3(-13.2, 0, -14.4),
      vec3(-11.6, 0, -18.6),
      vec3(0, 0, -25.8),
      vec3(-12.4, 0, -25.8),
      vec3(21.4, 0, -4.7),
      vec3(25.3, 0, 3.9),
      vec3(25.7, 0, -4.4),
      vec3(20.2, 0, -15.4),
      vec3(26.4, 0, -15.4),
      vec3(20.6, 0, 14.4),
      vec3(26.8, 0, 14.4),
      vec3(20.6, 0, 21.2),
      vec3(27.4, 0, 22.4),
      vec3(19.6, 0, -21.4),
      vec3(27, 0, -16.2),
      vec3(25.6, 0, 6),
      vec3(13.5, 2.59, 12.4),
      vec3(4.4, 2.59, 12.4),
      vec3(12.9, 0, 8.8),
      vec3(11.6, 0, 4.9),
    ];

    this.coverPoints.forEach((position) => this.snapToWalkable(position));
    this.enemySpawns.forEach((spawn) => {
      if (spawn.type === "ground") this.snapToWalkable(spawn.pos);
    });

    this.extraction = {
      pos: this.quay.extraction.clone(),
      radius: 2.5,
    };
    this.skylights = this.shed.skylights;
    this.shedLights = this.shed.lights;
    this.vantage = {
      stairsFoot: vec3(-2.2, 0, 12.4),
      roof: vec3(13.5, 2.59, 12.4),
    };
    this.placed = scene.placed;
    this.stats = {
      labelsAtlased: this.labelAtlas.count,
      containers: scene.placed.filter((entry) => entry.name.startsWith("container")).length,
      props: scene.placed.length,
      tris: Math.round(triangleCount),
      meshes: mergedRoot.children.length + countMeshes(scene.dynamicRoot),
    };

    return this;
  }

  createGroundSpawn(x, z, zone) {
    return {
      pos: vec3(x, 0, z),
      zone,
      type: "ground",
    };
  }

  createAirSpawn(x, y, z, zone) {
    return {
      pos: vec3(x, y, z),
      zone,
      type: "air",
    };
  }

  snapToWalkable(position) {
    const nav = this.ctx.physics.nav;
    if (!nav || !nav.isWalkable || position.y > 0.2 || nav.isWalkable(position.x, position.z)) {
      return;
    }
    for (const radius of [0.5, 1, 1.5, 2]) {
      for (let direction = 0; direction < 8; direction++) {
        const x = position.x + Math.cos(direction * 0.7854) * radius;
        const z = position.z + Math.sin(direction * 0.7854) * radius;
        if (nav.isWalkable(x, z)) {
          position.x = x;
          position.z = z;
          return;
        }
      }
    }
  }

  groundSurfaceAt(x, z) {
    return this.sceneBuilder.isMetal(x, z) ? "metal" : "concrete";
  }

  update(delta) {
    this.shed.update(delta);
    this.labelAtlas.update(delta);
    const updaters = this.sceneBuilder.updaters;
    for (let index = 0; index < updaters.length; index++) {
      try {
        updaters[index](delta);
      } catch (error) {
        if (!this.updateErrorReported) {
          this.updateErrorReported = true;
          console.error("[level] prop update threw", error);
        }
      }
    }
  }
}

async function createShowcase(ctx) {
  const level = await LevelBuilder.create(ctx);
  return {
    cam: [-32, 1.7, 6],
    target: [0, 2.4, 6.4],
    update: (delta) => level.update(delta),
  };
}





