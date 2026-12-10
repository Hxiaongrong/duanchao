// 断潮 · props/props.js
// 港口与码头道具库：几何构建辅助、材质分桶构建器、道具注册表与展示布局。

import * as THREE from "../vendor/three.module.js";
import {
  boxGeometryWorldUv,
  applyTransform,
  tubeGeometryAlongCurve,
  mergeGeometryList,
  setVertexColors,
  shadowMesh,
  createRng,
  cylinderGeometryWorldUv,
} from "../core/config.js";

const PROP_SIZES = {
    container20: [6.06, 2.59, 2.44, "paint_red", "metal"],
    container40: [12.19, 2.59, 2.44, "paint_blue", "metal"],
    container40hc: [12.19, 2.9, 2.44, "paint_green", "metal"],
    jersey_barrier: [3, 0.81, 0.6, "concrete", "concrete"],
    light_mast: [0.5, 14, 0.5, "steel_galv", "metal"],
    fence_panel: [3, 2.4, 0.08, "chainlink", "metal"],
    guard_booth: [2.6, 2.7, 2.2, "paint_white", "metal"],
    gate_arm: [5, 1.1, 0.3, "hazard_stripes", "metal"],
    bollard_mooring: [0.7, 0.6, 0.7, "steel_dark", "metal"],
    bollard_post: [0.17, 1, 0.17, "paint_yellow", "metal"],
    relay_node: [1.2, 2.4, 0.8, "paint_grey", "metal"],
    shelf_rack: [2.7, 4.2, 1.1, "paint_orange", "metal"],
    stairs_metal: [3, 2.6, 1, "diamond_plate", "metal"],
    catwalk: [3, 1.1, 1.2, "diamond_plate", "metal"],
    reefer_unit: [0.5, 2.3, 2.3, "paint_white", "metal"],
    barrel: [0.6, 0.9, 0.6, "paint_blue", "metal"],
    pallet: [1.2, 0.144, 1, "wood_pallet", "wood"],
    pallet_stack: [1.2, 1.15, 1, "wood_pallet", "wood"],
    crate_wood: [1.1, 1, 0.9, "wood_pallet", "wood"],
    crate_stack: [1.2, 1.9, 1, "wood_pallet", "wood"],
    ibc_tote: [1.2, 1.16, 1, "plastic_grey", "metal"],
    forklift: [3.4, 2.2, 1.25, "paint_yellow", "metal"],
    cable_reel: [1.3, 1.3, 0.8, "wood_dark", "wood"],
    tire_stack: [0.8, 1, 0.8, "tire", "rubber"],
    dumpster: [1.9, 1.35, 1.1, "paint_green", "metal"],
    generator: [2.2, 1.4, 1, "paint_yellow", "metal"],
    jerry_can: [0.35, 0.47, 0.17, "paint_green", "metal"],
    traffic_cone: [0.36, 0.7, 0.36, "plastic_red", "rubber"],
    gas_cylinders: [0.9, 1.6, 0.5, "steel_dark", "metal"],
    tarp_cargo: [2.4, 1.5, 1.4, "tarp", "dirt"],
    sandbags: [2, 0.9, 0.6, "tarp", "dirt"],
    toolbox_cart: [0.9, 0.95, 0.5, "plastic_red", "metal"],
    floodlight_stand: [1, 2.2, 1, "paint_yellow", "metal"],
    cardboard_boxes: [1, 0.8, 0.8, "cardboard", "wood"],
    pipe_stack: [6, 0.9, 1.2, "steel_rust", "metal"],
    sign_post: [0.6, 2.4, 0.08, "paint_white", "metal"],
  },
  propBuilders = {};
function registerPropBuilder(name, builder) {
  propBuilders[name] = builder;
}
class PropsLibrary {
  /** 道具展示场景：按名称铺开全部道具。 */
  static showcase(ctx) {
    return showcaseProps(ctx);
  }

  constructor(ctx) {
    this.ctx = ctx;
  }
  names() {
    return Object.keys(PROP_SIZES);
  }
  has(name) {
    return !!PROP_SIZES[name];
  }
  build(name, options = {}) {
    if (propBuilders[name])
      try {
        const prop = propBuilders[name](this.ctx, options);
        if (prop) return ((prop.userData.prop = name), prop);
      } catch (error) {
        console.error(`[props] builder "${name}" threw`, error);
      }
    const size = PROP_SIZES[name] || [1, 1, 1, "concrete", "concrete"];
    PROP_SIZES[name] || console.warn(`[props] unknown prop "${name}"`);
    const group = new THREE.Group();
    return (
      group.add(shadowMesh(boxGeometryWorldUv(size[0], size[1], size[2], "bottom"), this.ctx.mats.get(size[3]))),
      (group.userData.colliders = [
        {
          min: [-size[0] / 2, 0, -size[2] / 2],
          max: [size[0] / 2, size[1], size[2] / 2],
          surface: size[4],
        },
      ]),
      (group.userData.size = [size[0], size[1], size[2]]),
      (group.userData.prop = name),
      group
    );
  }
}
function showcaseProps(ctx) {
  let names = ctx.params.names ? ctx.params.names.split(",") : Object.keys(PROP_SIZES),
    cursorX = 0,
    rowZ = 0,
    rowDepth = 0,
    totalWidth = 0;
  for (let name of names) {
    let prop = ctx.props.build(name, {
        seed: 7,
        doors: name.startsWith("container") ? 0.6 : 0,
      }),
      size = prop.userData.size || PROP_SIZES[name] || [1, 1, 1];
    (cursorX + size[0] > 26 && ((cursorX = 0), (rowZ += rowDepth + 1.5), (rowDepth = 0)),
      prop.position.set(cursorX + size[0] / 2, 0, rowZ),
      ctx.scene.add(prop),
      (cursorX += size[0] + 1),
      (rowDepth = Math.max(rowDepth, size[2])),
      (totalWidth = Math.max(totalWidth, cursorX)));
  }
  let halfWidth = Math.min(totalWidth, 26) / 2;
  return {
    cam: [halfWidth - 4, 2.2, rowZ + rowDepth + 6],
    target: [halfWidth, 1, rowZ / 2],
  };
}
// ---------------------------------------------------------------------------
// 随机数与噪声
// ---------------------------------------------------------------------------

function createSeedRandom(seed) {
  let e = ((seed | 0) * 2654435761) | 0;
  return () => {
    e = (e + 1831565813) | 0;
    let t = Math.imul(e ^ (e >>> 15), 1 | e);
    return (
      (t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t),
      ((t ^ (t >>> 14)) >>> 0) / 4294967296
    );
  };
}
function hash2D(x, y) {
  let t = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return t - Math.floor(t);
}
function valueNoise2D(x, y) {
  let t = Math.floor(x),
    n = Math.floor(y),
    s = x - t,
    o = y - n,
    r = s * s * (3 - 2 * s),
    a = o * o * (3 - 2 * o),
    l = hash2D(t, n),
    c = hash2D(t + 1, n),
    u = hash2D(t, n + 1),
    h = hash2D(t + 1, n + 1);
  return l + (c - l) * r + (u - l) * a + (l - c - u + h) * r * a;
}
var clampUnit = (value) => Math.max(0, Math.min(1, value)),
  smoothstepRange = (edge0, edge1, value) => {
    let n = clampUnit((value - edge0) / (edge1 - edge0));
    return n * n * (3 - 2 * n);
  },
  mixRgb = (from, targetColor, amount) => [from[0] + (targetColor[0] - from[0]) * amount, from[1] + (targetColor[1] - from[1]) * amount, from[2] + (targetColor[2] - from[2]) * amount];
// ---------------------------------------------------------------------------
// 基础几何：倒角盒、放样、棱条与圆角
// ---------------------------------------------------------------------------

function buildChamferedBoxSimple(width, height, depth, chamfer = 0.01, origin = "center") {
  chamfer = Math.max(5e-4, Math.min(chamfer, width / 2 - 1e-4, height / 2 - 1e-4, depth / 2 - 1e-4));
  let o = width / 2,
    r = height / 2,
    a = depth / 2,
    l = new Float32Array(72),
    c = new Float32Array(72),
    u = new Float32Array(48),
    h = (x, y, b, m) => ((x > 0 ? 1 : 0) + (y > 0 ? 2 : 0) + (b > 0 ? 4 : 0)) * 3 + m;
  for (let x of [-1, 1])
    for (let y of [-1, 1])
      for (let b of [-1, 1]) {
        let m = [
            [x * o, y * (r - chamfer), b * (a - chamfer)],
            [x * (o - chamfer), y * r, b * (a - chamfer)],
            [x * (o - chamfer), y * (r - chamfer), b * a],
          ],
          A = [
            [x, 0, 0],
            [0, y, 0],
            [0, 0, b],
          ];
        for (let _ = 0; _ < 3; _++) {
          let M = h(x, y, b, _);
          (l.set(m[_], M * 3),
            c.set(A[_], M * 3),
            _ === 0
              ? ((u[M * 2] = m[_][2]), (u[M * 2 + 1] = m[_][1]))
              : _ === 1
                ? ((u[M * 2] = m[_][0]), (u[M * 2 + 1] = m[_][2]))
                : ((u[M * 2] = m[_][0]), (u[M * 2 + 1] = m[_][1])));
        }
      }
  let f = [],
    p = (x, y, b) => {
      let m = l[x * 3],
        A = l[x * 3 + 1],
        _ = l[x * 3 + 2],
        M = l[y * 3] - m,
        E = l[y * 3 + 1] - A,
        w = l[y * 3 + 2] - _,
        S = l[b * 3] - m,
        z = l[b * 3 + 1] - A,
        H = l[b * 3 + 2] - _,
        O = E * H - w * z,
        q = w * S - M * H,
        U = M * z - E * S,
        T = m + (M + S) / 3,
        D = A + (E + z) / 3,
        C = _ + (w + H) / 3;
      O * T + q * D + U * C >= 0 ? f.push(x, y, b) : f.push(x, b, y);
    },
    d = (x, y, b, m) => {
      (p(x, y, b), p(x, b, m));
    },
    v = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
  for (let x of [-1, 1])
    (d(...v.map(([y, b]) => h(x, y, b, 0))),
      d(...v.map(([y, b]) => h(y, x, b, 1))),
      d(...v.map(([y, b]) => h(y, b, x, 2))));
  for (let x of [-1, 1])
    for (let y of [-1, 1])
      (d(h(-1, x, y, 1), h(1, x, y, 1), h(1, x, y, 2), h(-1, x, y, 2)),
        d(h(x, -1, y, 0), h(x, 1, y, 0), h(x, 1, y, 2), h(x, -1, y, 2)),
        d(h(x, y, -1, 0), h(x, y, 1, 0), h(x, y, 1, 1), h(x, y, -1, 1)));
  for (let x of [-1, 1])
    for (let y of [-1, 1]) for (let b of [-1, 1]) p(h(x, y, b, 0), h(x, y, b, 1), h(x, y, b, 2));
  let g = new THREE.BufferGeometry();
  return (
    g.setAttribute("position", new THREE.BufferAttribute(l, 3)),
    g.setAttribute("normal", new THREE.BufferAttribute(c, 3)),
    g.setAttribute("uv", new THREE.BufferAttribute(u, 2)),
    g.setIndex(f),
    origin === "bottom" && g.translate(0, height / 2, 0),
    g
  );
}
function orientTrianglesOutward(positions, stride, start, end, center, flip) {
  let r = 0;
  for (let a = start; a < end; a += 9) {
    let l = positions[a + 3] - positions[a],
      c = positions[a + 4] - positions[a + 1],
      u = positions[a + 5] - positions[a + 2],
      h = positions[a + 6] - positions[a],
      f = positions[a + 7] - positions[a + 1],
      p = positions[a + 8] - positions[a + 2],
      d = c * p - u * f,
      v = u * h - l * p,
      g = l * f - c * h;
    r +=
      d * ((positions[a] + positions[a + 3] + positions[a + 6]) / 3 - center[0]) +
      v * ((positions[a + 1] + positions[a + 4] + positions[a + 7]) / 3 - center[1]) +
      g * ((positions[a + 2] + positions[a + 5] + positions[a + 8]) / 3 - center[2]);
  }
  if (r < 0 != !!flip)
    for (let a = start; a < end; a += 9) {
      for (let c = 0; c < 3; c++) {
        let u = positions[a + 3 + c];
        ((positions[a + 3 + c] = positions[a + 6 + c]), (positions[a + 6 + c] = u));
      }
      let l = (a / 3) * 2;
      for (let c = 0; c < 2; c++) {
        let u = stride[l + 2 + c];
        ((stride[l + 2 + c] = stride[l + 4 + c]), (stride[l + 4 + c] = u));
      }
    }
}
function buildLoftSurface(profile, levels, project, { closed: closed = !1, center: center = null, inward: inward = !1, caps: caps = !1 } = {}) {
  let a = [],
    l = [],
    c = profile.length,
    u = closed ? c : c - 1,
    h = [0];
  for (let g = 0; g < u; g++) {
    let x = profile[g],
      y = profile[(g + 1) % c];
    h.push(h[g] + Math.hypot(y[0] - x[0], y[1] - x[1]));
  }
  for (let g = 0; g < levels.length - 1; g++) {
    let x = levels[g],
      y = levels[g + 1];
    for (let b = 0; b < u; b++) {
      let m = profile[b],
        A = profile[(b + 1) % c],
        _ = project(m[0], m[1], x, g),
        M = project(A[0], A[1], x, g),
        E = project(A[0], A[1], y, g + 1),
        w = project(m[0], m[1], y, g + 1);
      (a.push(..._, ...M, ...E, ..._, ...E, ...w),
        l.push(h[b], x, h[b + 1], x, h[b + 1], y, h[b], x, h[b + 1], y, h[b], y));
    }
  }
  let f = a.length,
    p = null,
    d = () => {
      if (center) return center;
      if (!p) {
        p = [0, 0, 0];
        for (let x = 0; x < f; x += 3) ((p[0] += a[x]), (p[1] += a[x + 1]), (p[2] += a[x + 2]));
        let g = 3 / f;
        ((p[0] *= g), (p[1] *= g), (p[2] *= g));
      }
      return p;
    };
  if ((orientTrianglesOutward(a, l, 0, f, d(), inward), caps && closed)) {
    let g = 0,
      x = 0;
    for (let y of profile) ((g += y[0]), (x += y[1]));
    ((g /= c), (x /= c));
    for (let y of [0, levels.length - 1]) {
      let b = a.length,
        m = levels[y],
        A = project(g, x, m, y);
      for (let _ = 0; _ < c; _++) {
        let M = profile[_],
          E = profile[(_ + 1) % c];
        (a.push(...A, ...project(M[0], M[1], m, y), ...project(E[0], E[1], m, y)),
          l.push(g, x, M[0], M[1], E[0], E[1]));
      }
      orientTrianglesOutward(a, l, b, a.length, d(), inward);
    }
  }
  let v = new THREE.BufferGeometry();
  return (
    v.setAttribute("position", new THREE.BufferAttribute(new Float32Array(a), 3)),
    v.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(l), 2)),
    v.computeVertexNormals(),
    v
  );
}
function sawtoothOffset(position, pitch, depth, flatWidth, rampWidth) {
  let o = position % pitch;
  o < 0 && (o += pitch);
  let r = pitch - flatWidth - 2 * rampWidth;
  return o <= flatWidth
    ? 0
    : o < flatWidth + rampWidth
      ? (-depth * (o - flatWidth)) / rampWidth
      : o <= flatWidth + rampWidth + r
        ? -depth
        : -depth * (1 - (o - flatWidth - rampWidth - r) / rampWidth);
}
function buildRibStations(start, end, pitch, depth, flatWidth, rampWidth, origin = start) {
  let a = pitch - flatWidth - 2 * rampWidth,
    l = [0, flatWidth, flatWidth + rampWidth, flatWidth + rampWidth + a],
    c = [start],
    u = Math.floor((start - origin) / pitch) - 1,
    h = Math.ceil((end - origin) / pitch) + 1;
  for (let f = u; f <= h; f++)
    for (let p of l) {
      let d = origin + f * pitch + p;
      d > start + 1e-4 && d < end - 1e-4 && c.push(d);
    }
  return (c.push(end), c.map((f) => [f, sawtoothOffset(f - origin, pitch, depth, flatWidth, rampWidth)]));
}
function buildRoundedRectCap(width, height, cornerSegments = 5) {
  let n = [],
    s = Math.min(width, height) / 2,
    o = width / 2 - s,
    r = height / 2 - s;
  for (let u = 0; u < 4; u++)
    for (let h = 0; h <= cornerSegments; h++) {
      let f = ((u + h / cornerSegments) * Math.PI) / 2;
      n.push([Math.cos(f) * s + (u === 0 || u === 3 ? o : -o), Math.sin(f) * s + (u < 2 ? r : -r)]);
    }
  let a = [],
    l = [];
  for (let u = 0; u < n.length; u++) {
    let h = n[u],
      f = n[(u + 1) % n.length];
    (a.push(0, 0, 0, h[0], h[1], 0, f[0], f[1], 0),
      l.push(0.5, 0.5, h[0] / width + 0.5, h[1] / height + 0.5, f[0] / width + 0.5, f[1] / height + 0.5));
  }
  let c = new THREE.BufferGeometry();
  return (
    c.setAttribute("position", new THREE.BufferAttribute(new Float32Array(a), 3)),
    c.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(l), 2)),
    c.computeVertexNormals(),
    c
  );
}
function buildPlane(width, height) {
  return new THREE.PlaneGeometry(width, height);
}
function buildPlaneScaledUv(width, height) {
  let t = new THREE.PlaneGeometry(width, height),
    n = t.attributes.uv;
  for (let s = 0; s < n.count; s++) n.setXY(s, n.getX(s) * width, n.getY(s) * height);
  return t;
}
function toFlatShaded(geometry) {
  let e = geometry.index ? geometry.toNonIndexed() : geometry;
  return (e.computeVertexNormals(), e);
}
function buildSphere(radius, widthSegments = 10, heightSegments = 6, phiLength = Math.PI * 2, phiStart = 0, thetaLength = Math.PI) {
  return new THREE.SphereGeometry(radius, widthSegments, heightSegments, 0, phiLength, phiStart, thetaLength);
}
function buildLathe(profile, segments = 16) {
  return new THREE.LatheGeometry(
    profile.map((t) => new THREE.Vector2(t[0], t[1])),
    segments,
  );
}
var scratchEuler = new THREE.Euler(),
  scratchQuaternion = new THREE.Quaternion(),
  scratchMatrix = new THREE.Matrix4(),
  scratchPosition = new THREE.Vector3(),
  UNIT_SCALE = new THREE.Vector3(1, 1, 1);
function applyLocalTransform(geometry, x = 0, y = 0, z = 0, rotation = null) {
  return (
    rotation ? (scratchEuler.set(rotation[0], rotation[1], rotation[2]), scratchQuaternion.setFromEuler(scratchEuler)) : scratchQuaternion.identity(),
    scratchPosition.set(x, y, z),
    scratchMatrix.compose(scratchPosition, scratchQuaternion, UNIT_SCALE),
    geometry.applyMatrix4(scratchMatrix),
    geometry
  );
}
function composeLocalMatrix(x = 0, y = 0, z = 0, rotation = null) {
  return (
    rotation ? (scratchEuler.set(rotation[0], rotation[1], rotation[2]), scratchQuaternion.setFromEuler(scratchEuler)) : scratchQuaternion.identity(),
    scratchPosition.set(x, y, z),
    new THREE.Matrix4().compose(scratchPosition, scratchQuaternion, UNIT_SCALE)
  );
}
// ---------------------------------------------------------------------------
// 材质分桶网格构建器
// ---------------------------------------------------------------------------

class PropMeshBuilder {
  constructor(ctx) {
    this.ctx = ctx;
    this.buckets = new Map();
    this.stack = [];
    this.activeMatrix = null;
    this.defaultColors = new Map();
  }
  material(name, options) {
    return this.ctx.mats.get(name, options);
  }
  pushTransform(matrix) {
    return (
      this.stack.push(this.activeMatrix),
      (this.activeMatrix = this.activeMatrix
        ? this.activeMatrix.clone().multiply(matrix)
        : matrix.clone()),
      this
    );
  }
  popTransform() {
    return ((this.activeMatrix = this.stack.pop()), this);
  }
  addGeometry(material, geometry, tint, noCast) {
    this.activeMatrix && geometry.applyMatrix4(this.activeMatrix);
    const color = tint || this.defaultColors.get(material);
    color && setVertexColors(geometry, color);
    let bucket = this.buckets.get(material);
    return (
      bucket ||
        ((bucket = { mat: material, geos: [], cast: !noCast }),
        this.buckets.set(material, bucket)),
      bucket.geos.push(geometry),
      geometry
    );
  }
  addBox(material, width, height, depth, x, y, z, options = {}) {
    return this.addGeometry(
      material,
      applyLocalTransform(
        options.r === 0
          ? boxGeometryWorldUv(width, height, depth)
          : buildChamferedBoxSimple(
              width,
              height,
              depth,
              options.r || Math.min(0.012, Math.min(width, height, depth) * 0.25),
            ),
        x,
        y,
        z,
        options.rot,
      ),
      options.col,
    );
  }
  addCylinder(material, topRadius, bottomRadius, height, x, y, z, options = {}) {
    let geometry = cylinderGeometryWorldUv(
      topRadius,
      bottomRadius,
      height,
      options.seg || 12,
      !!options.open,
    );
    return (
      options.flat && (geometry = toFlatShaded(geometry)),
      this.addGeometry(material, applyLocalTransform(geometry, x, y, z, options.rot), options.col)
    );
  }
  addTube(material, points, radius, options = {}) {
    return this.addGeometry(
      material,
      tubeGeometryAlongCurve(
        points,
        radius,
        options.seg || 6,
        !1,
        options.tension === void 0 ? 0.5 : options.tension,
      ),
      options.col,
    );
  }
  addBar(material, from, toPoint, radius, options = {}) {
    let delta = new THREE.Vector3(toPoint[0] - from[0], toPoint[1] - from[1], toPoint[2] - from[2]),
      length = delta.length(),
      geometry = cylinderGeometryWorldUv(
        options.r2 === void 0 ? radius : options.r2,
        radius,
        length,
        options.seg || 6,
        !options.caps,
      ),
      rotation = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        delta.normalize(),
      );
    return (
      geometry.applyMatrix4(
        new THREE.Matrix4().compose(
          new THREE.Vector3((from[0] + toPoint[0]) / 2, (from[1] + toPoint[1]) / 2, (from[2] + toPoint[2]) / 2),
          rotation,
          UNIT_SCALE,
        ),
      ),
      this.addGeometry(material, geometry, options.col)
    );
  }
  addBeam(material, from, toPoint, thickness, height, options = {}) {
    let delta = new THREE.Vector3(toPoint[0] - from[0], toPoint[1] - from[1], toPoint[2] - from[2]),
      length = delta.length(),
      geometry =
        options.r === 0
          ? boxGeometryWorldUv(thickness, length, height)
          : buildChamferedBoxSimple(
              thickness,
              length,
              height,
              options.r || Math.min(thickness, height) * 0.2,
            ),
      rotation = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        delta.normalize(),
      );
    return (
      options.twist &&
        rotation.multiply(
          new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), options.twist),
        ),
      geometry.applyMatrix4(
        new THREE.Matrix4().compose(
          new THREE.Vector3((from[0] + toPoint[0]) / 2, (from[1] + toPoint[1]) / 2, (from[2] + toPoint[2]) / 2),
          rotation,
          UNIT_SCALE,
        ),
      ),
      this.addGeometry(material, geometry, options.col)
    );
  }
  addDecal(decalInfo, height, x, y, z, rotation, width) {
    return this.addGeometry(
      decalInfo.material,
      applyLocalTransform(
        buildPlane(width || height * decalInfo.aspect, height),
        x,
        y,
        z,
        rotation,
      ),
      null,
      !0,
    );
  }
  buildParts() {
    let parts = [];
    for (let bucket of this.buckets.values())
      parts.push({
        mat: bucket.mat,
        geo: mergeGeometryList(bucket.geos),
        cast: bucket.cast,
      });
    return parts;
  }
  toGroup(materialOverrides) {
    return buildGroupFromParts(this.buildParts(), materialOverrides);
  }
};
// ---------------------------------------------------------------------------
// 网格合批与道具收尾
// ---------------------------------------------------------------------------

function buildGroupFromParts(parts, materialOverrides) {
  let t = new THREE.Group();
  for (let n of parts) {
    let s = new THREE.Mesh(n.geo, (materialOverrides && materialOverrides.get(n.mat)) || n.mat);
    ((s.castShadow = n.cast), (s.receiveShadow = !0), t.add(s));
  }
  return t;
}
function finishPropGroup(group, name, size, colliders) {
  return ((group.userData.size = size), (group.userData.colliders = colliders), (group.name = name), group);
}
var labelMaterialCache = new WeakMap();
function getLabelMaterial(ctx, text, options) {
  let n = labelMaterialCache.get(ctx.mats);
  n || ((n = new Map()), labelMaterialCache.set(ctx.mats, n));
  let s = "L|" + text + "|" + JSON.stringify(options || {});
  if (!n.has(s)) {
    let o;
    try {
      o = ctx.mats.label(text, options || {});
    } catch {
      o = null;
    }
    n.set(
      s,
      o && o.material
        ? o
        : {
            material: ctx.mats.get("paint_white"),
            aspect: Math.max(1, text.length * 0.6),
          },
    );
  }
  return n.get(s);
}
function getDecalMaterial(ctx, texture) {
  let t = labelMaterialCache.get(ctx.mats);
  t || ((t = new Map()), labelMaterialCache.set(ctx.mats, t));
  let n = "D|" + texture;
  if (!t.has(n)) {
    let s;
    try {
      s = ctx.mats.decal(texture);
    } catch {
      s = null;
    }
    t.set(
      n,
      s && s.material
        ? s
        : {
            material: ctx.mats.get("paint_white"),
            aspect: 1,
          },
    );
  }
  return t.get(n);
}
// ---------------------------------------------------------------------------
// 集装箱：尺寸规格与配色
// ---------------------------------------------------------------------------

var CONTAINER_WIDTH = 2.438,
  CONTAINER_SPECS = {
    container20: {
      type: "22G1",
      gross: "30,480",
      tare: "2,230",
      net: "28,250",
      cu: "33.2",
      def: "red",
    },
    container40: {
      type: "42G1",
      gross: "32,500",
      tare: "3,750",
      net: "28,750",
      cu: "67.7",
      def: "blue",
    },
    container40hc: {
      type: "45G1",
      gross: "32,500",
      tare: "3,940",
      net: "28,560",
      cu: "76.3",
      def: "green",
    },
  },
  CONTAINER_CODES = [
    "SLTU 482915 7",
    "HBMU 307144 2",
    "NRDU 665201 9",
    "OKTU 119873 4",
    "VSLU 850362 1",
    "TQLU 274590 6",
  ],
  CONTAINER_LOGOS = ["logo_a", "logo_b", "logo_c", "logo_d"],
  PAINT_COLOR_NAMES = ["red", "blue", "green", "yellow", "orange", "white", "grey", "teal"],
  CONTAINER_BODY = {
    body: !0,
  },
  CONTAINER_VARIANT_COUNT = 6,
  containerPartsCache = new Map(),
  CONTAINER_LOCK_LENGTH = 0.178,
  CONTAINER_LOCK_DEPTH = 0.118,
  CONTAINER_LOCK_WIDTH = 0.162,
  SIDE_CORRUGATION = {
    P: 0.278,
    d: 0.036,
    fo: 0.072,
    sl: 0.068,
  },
  FRONT_CORRUGATION = {
    P: 0.209,
    d: 0.02,
    fo: 0.09,
    sl: 0.03,
  },
  REAR_CORRUGATION = {
    P: 0.25,
    d: 0.042,
    fo: 0.07,
    sl: 0.06,
  };
// ---------------------------------------------------------------------------
// 集装箱：零件构建
// ---------------------------------------------------------------------------

function buildContainerParts(ctx, containerType, variant, doors, wear) {
  let length = PROP_SIZES[containerType][0],
    height = PROP_SIZES[containerType][1],
    spec = CONTAINER_SPECS[containerType],
    random = createSeedRandom(1e3 + variant * 77 + containerType.length * 13),
    builder = new PropMeshBuilder(ctx),
    steelGalv = builder.material("steel_galv"),
    woodPallet = builder.material("wood_pallet"),
    halfWidth = CONTAINER_WIDTH / 2,
    halfLength = length / 2,
    sideOffset = halfWidth - 0.012,
    ribStart = -halfLength + 0.085,
    ribEnd = halfLength - 0.135,
    bottomRailHeight = 0.167,
    topRailHeight = height - 0.06,
    dents = [],
    dentCount = Math.round((1 + random() * 2.4) * (0.4 + wear)),
    dentKeepouts = [
      [-halfLength * 0.75, -halfLength * 0.05],
      [halfLength - 2.2, halfLength],
    ];
  for (let $ = 0; $ < dentCount; $++) {
    let ue = random() < 0.5 ? 1 : -1,
      me = 0,
      ee = 0;
    do ((me = (random() * 2 - 1) * (halfLength - 0.9)), ee++);
    while (ee < 8 && dentKeepouts.some((B) => me > B[0] - 0.4 && me < B[1] + 0.4 && random() < 0.9));
    dents.push({
      side: ue,
      x: ue * me,
      y: 0.45 + random() * 1.3,
      r: 0.22 + random() * 0.3,
      depth: 0.025 + random() * 0.04,
    });
  }
  let scratches = [],
    scratchCount = Math.round((length / 2.2) * (0.5 + wear) * (0.6 + random()));
  for (let $ = 0; $ < scratchCount * 2; $++)
    scratches.push({
      side: $ % 2 ? 1 : -1,
      x: (random() * 2 - 1) * (halfLength - 0.3),
      w: 0.05 + random() * 0.12,
      k: 0.4 + random() * 0.6,
    });
  let baseColor = [0.5, 0.44, 0.38],
    stainColor = [0.62, 0.38, 0.24],
    noiseSeed = variant * 9.7,
    paintColor = ($, ue, me) => {
      let ee = 1 + (valueNoise2D($ * 0.9 + noiseSeed, ue * 1.7 + me * 0.4) - 0.5) * 0.16 * (0.5 + wear);
      ee *= 0.94 + 0.06 * valueNoise2D($ * 6.1 + me * 3.3, ue * 5 + noiseSeed);
      let B = [ee, ee, ee],
        P = smoothstepRange(0.62, 0.02, ue) * (0.45 + 0.5 * wear) * (0.75 + 0.5 * valueNoise2D($ * 2.3 + me, noiseSeed));
      return ((B = mixRgb(B, [baseColor[0] * ee, baseColor[1] * ee, baseColor[2] * ee], Math.min(1, P))), B);
    };
  builder.defaultColors.set(CONTAINER_BODY, paintColor);
  let dentDepthAt = ($, ue, me) => {
      let ee = 0;
      for (let B of dents)
        if (B.side === me) {
          let P = Math.hypot($ - B.x, (ue - B.y) * 0.9) / B.r;
          if (P < 1) {
            let V = 1 - P * P;
            ee += B.depth * V * V;
          }
        }
      return ee;
    },
    lockColor = [0.035, 0.035, 0.04];
  for (let $ of [-1, 1])
    for (let ue of [0, 1])
      for (let me of [-1, 1]) {
        let ee = $ * (halfLength - CONTAINER_LOCK_LENGTH / 2),
          B = ue ? height - CONTAINER_LOCK_DEPTH / 2 : CONTAINER_LOCK_DEPTH / 2,
          P = me * (halfWidth - CONTAINER_LOCK_WIDTH / 2);
        (builder.addBox(CONTAINER_BODY, CONTAINER_LOCK_LENGTH, CONTAINER_LOCK_DEPTH, CONTAINER_LOCK_WIDTH, ee, B, P, {
          r: 0.012,
        }),
          builder.addGeometry(
            CONTAINER_BODY,
            applyLocalTransform(buildRoundedRectCap(0.078, 0.052, 3), ee, B, me * (halfWidth + 0.0012), [0, me > 0 ? 0 : Math.PI, 0]),
            lockColor,
          ),
          builder.addGeometry(CONTAINER_BODY, applyLocalTransform(buildRoundedRectCap(0.064, 0.05, 3), $ * (halfLength + 0.0012), B, P, [0, ($ * Math.PI) / 2, 0]), lockColor),
          ue && builder.addGeometry(CONTAINER_BODY, applyLocalTransform(buildRoundedRectCap(0.124, 0.064, 3), ee, height + 0.0012, P, [-Math.PI / 2, 0, 0]), lockColor));
      }
  for (let $ of [-1, 1])
    (builder.addBox(CONTAINER_BODY, 0.085, height - 2 * CONTAINER_LOCK_DEPTH + 0.01, 0.15, -halfLength + 0.0465, height / 2, $ * (halfWidth - 0.079), {
      r: 0.014,
    }),
      builder.addBox(CONTAINER_BODY, 0.14, height - 2 * CONTAINER_LOCK_DEPTH + 0.01, 0.056, halfLength - 0.074, height / 2, $ * (halfWidth - 0.032), {
        r: 0.012,
      }),
      builder.addBox(CONTAINER_BODY, length - 0.2, 0.062, 0.062, -0.02, height - 0.031, $ * (halfWidth - 0.035), {
        r: 0.008,
      }),
      builder.addBox(CONTAINER_BODY, length - 0.2, 0.158, 0.05, -0.02, 0.012 + 0.079, $ * (halfWidth - 0.029), {
        r: 0.008,
      }));
  if (
    (builder.addBox(CONTAINER_BODY, 0.062, 0.062, CONTAINER_WIDTH - 0.2, -halfLength + 0.035, height - 0.031, 0, {
      r: 0.008,
    }),
    builder.addBox(CONTAINER_BODY, 0.05, 0.158, CONTAINER_WIDTH - 0.2, -halfLength + 0.029, 0.091, 0, {
      r: 0.008,
    }),
    builder.addBox(CONTAINER_BODY, 0.13, 0.12, CONTAINER_WIDTH - 0.12, halfLength - 0.072, height - 0.06, 0, {
      r: 0.01,
    }),
    builder.addBox(CONTAINER_BODY, 0.13, 0.158, CONTAINER_WIDTH - 0.12, halfLength - 0.072, 0.091, 0, {
      r: 0.01,
    }),
    builder.addBox(CONTAINER_BODY, 0.03, 0.012, CONTAINER_WIDTH - 0.4, halfLength - 0.012, height - 0.125, 0, {
      r: 0.003,
      rot: [0, 0, -0.5],
    }),
    containerType === "container20")
  )
    for (let $ of [-1, 1])
      for (let ue of [-1.025, 1.025]) {
        (builder.addGeometry(
          CONTAINER_BODY,
          applyLocalTransform(buildPlane(0.36, 0.112), ue, 0.075, $ * (halfWidth - 0.0035), [0, $ > 0 ? 0 : Math.PI, 0]),
          lockColor,
        ),
          builder.addBox(CONTAINER_BODY, 0.46, 0.018, 0.012, ue, 0.142, $ * (halfWidth - 0.002), {
            r: 0.003,
          }));
        for (let me of [-1, 1])
          builder.addBox(CONTAINER_BODY, 0.018, 0.13, 0.01, ue + me * 0.19, 0.078, $ * (halfWidth - 0.003), {
            r: 0.003,
          });
      }
  let ribProfile = [bottomRailHeight, 0.44, 1.25, height - 0.5, topRailHeight],
    ribStations = buildRibStations(ribStart, ribEnd, SIDE_CORRUGATION.P, SIDE_CORRUGATION.d, SIDE_CORRUGATION.fo, SIDE_CORRUGATION.sl, ribStart + 0.02);
  for (let $ of [-1, 1]) {
    let ue = buildLoftSurface(ribStations, ribProfile, (B, P, V) => [B, V, $ * (sideOffset + P - dentDepthAt(B, V, $))], {
      center: [0, height / 2, 0],
    });
    ue.computeVertexNormals();
    let me = ue.attributes.position,
      ee = new Float32Array(me.count * 3);
    for (let B = 0; B < me.count; B++) {
      let P = me.getX(B),
        V = me.getY(B),
        Y = me.getZ(B),
        L = paintColor(P, V, Y),
        Z = sideOffset - Math.abs(Y),
        J = smoothstepRange(0.008, 0.034, Z);
      L = [L[0] * (1 - 0.17 * J), L[1] * (1 - 0.18 * J), L[2] * (1 - 0.18 * J)];
      let oe = smoothstepRange(height - 0.75, topRailHeight, V);
      if (oe > 0) {
        for (let le of scratches)
          if (le.side === $) {
            let R = Math.abs(P - le.x) / le.w;
            R < 1 &&
              (L = mixRgb(
                L,
                [L[0] * stainColor[0], L[1] * stainColor[1], L[2] * stainColor[2]],
                oe * oe * le.k * (1 - R * R) * (0.45 + 0.55 * wear),
              ));
          }
      }
      let fe = dentDepthAt(P, V, $);
      (fe > 0.004 && (L = mixRgb(L, [L[0] * 0.66, L[1] * 0.46, L[2] * 0.36], Math.min(0.8, fe * 22))),
        (ee[B * 3] = L[0]),
        (ee[B * 3 + 1] = L[1]),
        (ee[B * 3 + 2] = L[2]));
    }
    (ue.setAttribute("color", new THREE.BufferAttribute(ee, 3)), builder.buckets.get(CONTAINER_BODY).geos.push(ue));
  }
  for (let $ of [-1, 1])
    for (let ue of length > 7 ? [-1, 1] : [1]) {
      let me = $ * ue * (halfLength - 0.62),
        ee = height - 0.165,
        B = $ * (sideOffset - 0.004);
      builder.addBox(CONTAINER_BODY, 0.24, 0.1, 0.03, me, ee, B, {
        r: 0.008,
      });
      for (let P = -1; P <= 1; P++)
        builder.addGeometry(
          CONTAINER_BODY,
          applyLocalTransform(buildPlane(0.18, 0.012), me, ee + P * 0.026, $ * (sideOffset + 0.0116), [0, $ > 0 ? 0 : Math.PI, 0]),
          lockColor,
        );
    }
  {
    let $ = buildRibStations(-halfWidth + 0.155, halfWidth - 0.155, REAR_CORRUGATION.P, REAR_CORRUGATION.d, REAR_CORRUGATION.fo, REAR_CORRUGATION.sl, -halfWidth + 0.155 + 0.03),
      ue = buildLoftSurface($, [bottomRailHeight, 1.25, topRailHeight], (ee, B, P) => [-(halfLength - 0.014 + B), P, ee], {
        center: [0, height / 2, 0],
      }),
      me = -(halfLength - 0.014);
    builder.addGeometry(CONTAINER_BODY, ue, (ee, B, P) => {
      let V = paintColor(ee, B, P),
        Y = smoothstepRange(0.008, 0.038, ee - me);
      return [V[0] * (1 - 0.17 * Y), V[1] * (1 - 0.18 * Y), V[2] * (1 - 0.18 * Y)];
    });
  }
  {
    let $ = buildRibStations(-halfLength + 0.07, halfLength - 0.13, FRONT_CORRUGATION.P, FRONT_CORRUGATION.d, FRONT_CORRUGATION.fo, FRONT_CORRUGATION.sl, -halfLength + 0.1),
      ue = height - 0.008,
      me = buildLoftSurface(
        $,
        length > 7 ? [-(halfWidth - 0.066), halfWidth - 0.066] : [-(halfWidth - 0.066), 0, halfWidth - 0.066],
        (ee, B, P) => [ee, ue + B + (Math.abs(P) < 0.01 ? 0.006 : 0), P],
        {
          center: [0, height / 2, 0],
        },
      );
    builder.addGeometry(CONTAINER_BODY, me, (ee, B, P) => {
      let V = 0.78 + 0.3 * valueNoise2D(ee * 0.8 + noiseSeed, P * 1.1),
        Y = smoothstepRange(0.004, 0.018, ue - B);
      return [V * (1 - 0.25 * Y), V * (1 - 0.3 * Y) * 0.97, V * (1 - 0.32 * Y) * 0.94];
    });
  }
  let hasVent = doors > 0.03,
    ventHeight = 0.172;
  if (hasVent) {
    let $ = (ee, B, P) => {
        let Y = (0.16 + 0.62 * smoothstepRange(-halfLength, halfLength, ee) * smoothstepRange(-halfLength, halfLength, ee)) * (0.8 + 0.2 * smoothstepRange(0.2, 1.4, B));
        return [Y, Y, Y];
      },
      ue = buildRibStations(ribStart, ribEnd, SIDE_CORRUGATION.P, SIDE_CORRUGATION.d, SIDE_CORRUGATION.fo, SIDE_CORRUGATION.sl, ribStart + 0.02);
    for (let ee of [-1, 1])
      builder.addGeometry(
        CONTAINER_BODY,
        buildLoftSurface(ue, [ventHeight, topRailHeight - 0.02], (B, P, V) => [B, V, ee * (sideOffset + P - 0.004)], {
          center: [0, height / 2, 0],
          inward: !0,
        }),
        $,
      );
    (builder.addGeometry(CONTAINER_BODY, applyLocalTransform(buildPlane(ribEnd - ribStart, 2 * sideOffset), (ribStart + ribEnd) / 2, topRailHeight - 0.03, 0, [Math.PI / 2, 0, 0]), $),
      builder.addGeometry(CONTAINER_BODY, applyLocalTransform(buildPlane(2 * sideOffset, topRailHeight - ventHeight), ribStart + 0.03, (ventHeight + topRailHeight) / 2, 0, [0, Math.PI / 2, 0]), $));
    let me = buildPlaneScaledUv(ribEnd - ribStart + 0.1, 2 * sideOffset - 0.02);
    (builder.addGeometry(woodPallet, applyLocalTransform(me, (ribStart + ribEnd) / 2 + 0.05, ventHeight, 0, [-Math.PI / 2, 0, 0]), (ee) => {
      let B = 0.3 + 0.6 * smoothstepRange(-halfLength, halfLength, ee) ** 2;
      return [B, B * 0.97, B * 0.93];
    }),
      builder.addBox(steelGalv, 0.05, 0.006, 2 * sideOffset - 0.1, halfLength - 0.11, ventHeight + 0.001, 0, {
        r: 0.002,
      }));
  }
  let doorBottom = 0.175,
    doorTop = height - 0.124,
    doorHeightSpan = doorTop - doorBottom,
    doorWidth = halfWidth - 0.058 - 0.004,
    doorCenterZ = halfLength - 0.066,
    doorPaint = ($, ue, me) => paintColor($, ue, me),
    doorColliders = [];
  for (let $ of [1, -1]) {
    let ue = doors * ($ > 0 ? 1 : 0.88) * THREE.MathUtils.degToRad($ > 0 ? 112 : 100),
      me = $ * (halfWidth - 0.058);
    builder.pushTransform(composeLocalMatrix(doorCenterZ, 0, me, [0, -$ * ue, 0]));
    let ee = (k) => -$ * k,
      B = (doorBottom + doorTop) / 2;
    builder.addBox(CONTAINER_BODY, 0.034, doorHeightSpan, doorWidth - 0.006, 0, B, ee(doorWidth / 2), {
      r: 0.008,
      col: doorPaint,
    });
    let P = containerType === "container40hc" ? 7 : 6,
      V = doorBottom + 0.085,
      Y = doorTop - 0.085,
      L = (Y - V) / P,
      Z = 0.019,
      J = 0.031,
      oe = [];
    for (let k = 0; k < P; k++) {
      let ce = V + k * L;
      oe.push([ce, Z], [ce + 0.022, Z], [ce + 0.05, J], [ce + L - 0.05, J], [ce + L - 0.022, Z]);
    }
    (oe.push([Y, Z]),
      builder.addGeometry(
        CONTAINER_BODY,
        buildLoftSurface(oe, [0.075, doorWidth - 0.085], (k, ce, ve) => [ce, k, ee(ve)], {
          center: [-1, B, ee(doorWidth / 2)],
        }),
        (k, ce, ve) => paintColor(k, ce, ve),
      ));
    let fe = (k) => V + (k + 0.5) * L,
      le = [0.05, 0.05, 0.05];
    (builder.addBox(CONTAINER_BODY, 0.022, doorHeightSpan + 0.012, 0.018, 0.004, B, ee(doorWidth + 0.001), {
      r: 0,
      col: le,
    }),
      builder.addBox(CONTAINER_BODY, 0.022, 0.016, doorWidth, 0.004, doorTop + 0.004, ee(doorWidth / 2), {
        r: 0,
        col: le,
      }),
      builder.addBox(CONTAINER_BODY, 0.022, 0.016, doorWidth, 0.004, doorBottom - 0.004, ee(doorWidth / 2), {
        r: 0,
        col: le,
      }));
    let R = containerType === "container40hc" ? 5 : 4;
    for (let k = 0; k < R; k++) {
      let ce = doorBottom + 0.16 + (k * (doorHeightSpan - 0.32)) / (R - 1);
      (builder.addBox(CONTAINER_BODY, 0.012, 0.062, 0.15, 0.021, ce, ee(0.085), {
        r: 0,
      }),
        builder.addCylinder(steelGalv, 0.013, 0.013, 0.086, 0.026, ce, ee(-0.002), {
          seg: 6,
          open: !0,
        }));
    }
    for (let k of [0.31, 0.83]) {
      builder.addCylinder(steelGalv, 0.0155, 0.0155, doorHeightSpan + 0.2, 0.052, B, ee(k), {
        seg: 7,
        open: !0,
      });
      for (let Te of [-1, 1])
        (builder.addGeometry(steelGalv, applyLocalTransform(boxGeometryWorldUv(0.03, 0.045, 0.085), 0.052 - 0.004, B + Te * (doorHeightSpan / 2 + 0.065), ee(k))),
          builder.addBox(CONTAINER_BODY, 0.03, 0.05, 0.075, 0.052 - 0.012, B + Te * (doorHeightSpan / 2 - 0.035), ee(k), {
            r: 0,
          }));
      for (let Te of [doorBottom + doorHeightSpan * 0.3, doorBottom + doorHeightSpan * 0.72])
        builder.addBox(CONTAINER_BODY, 0.026, 0.04, 0.07, 0.052 - 0.012, Te, ee(k), {
          r: 0,
        });
      let ve = 1.02 + (k > 0.5 ? 0 : 0.13),
        _e = k > 0.5 ? -1 : 1;
      (builder.addBox(steelGalv, 0.02, 0.05, 0.05, 0.052 + 0.008, ve, ee(k), {
        r: 0,
      }),
        builder.addBox(steelGalv, 0.011, 0.032, 0.36, 0.052 + 0.016, ve, ee(k + _e * 0.19), {
          r: 0.004,
        }),
        builder.addBox(CONTAINER_BODY, 0.03, 0.07, 0.05, 0.052 - 0.008, ve, ee(k + _e * 0.33), {
          r: 0,
        }),
        builder.addBox(steelGalv, 0.012, 0.085, 0.012, 0.052 + 0.012, ve + 0.005, ee(k + _e * 0.33), {
          r: 0,
        }));
    }
    let I = 0.031 + 0.0025,
      se = [0, Math.PI / 2, 0],
      ae = (k, ce, ve, _e, Te) => {
        let Pe = ce * k.aspect;
        (Te && Pe > Te && ((ce *= Te / Pe), (Pe = Te)),
          builder.addGeometry(k.material, applyLocalTransform(buildPlane(Pe, ce), I, ve, ee(_e), se), null, !0));
      };
    if ($ < 0) {
      (ae(
        getLabelMaterial(ctx, CONTAINER_CODES[variant % CONTAINER_CODES.length], {
          color: "white",
          font: "stencil",
          distress: 0.3,
        }),
        0.115,
        fe(P - 1),
        doorWidth / 2,
        doorWidth - 0.24,
      ),
        ae(
          getLabelMaterial(ctx, spec.type, {
            color: "white",
            font: "stencil",
            distress: 0.3,
          }),
          0.1,
          fe(P - 2),
          doorWidth / 2 + 0.2,
          0.4,
        ));
      let k = {
        color: "white",
        font: "sans",
        distress: 0.2,
      };
      (ae(getLabelMaterial(ctx, "最大总重 " + spec.gross + " 千克", k), 0.052, fe(P - 3) + 0.062, doorWidth / 2 - 0.01, 0.44),
        ae(
          getLabelMaterial(ctx, "皮重 " + spec.tare + " 千克  净重 " + spec.net + " 千克", k),
          0.045,
          fe(P - 3),
          doorWidth / 2 - 0.01,
          0.44,
        ),
        ae(getLabelMaterial(ctx, "容积 " + spec.cu + " 立方米", k), 0.045, fe(P - 3) - 0.062, doorWidth / 2 - 0.01, 0.44));
    } else
      (ae(getDecalMaterial(ctx, CONTAINER_LOGOS[variant % 4]), 0.2, fe(P - 1), doorWidth / 2, doorWidth - 0.36),
        ae(getDecalMaterial(ctx, "csc_plate"), 0.17, fe(1), doorWidth / 2 + 0.05, 0.36),
        containerType === "container40hc" && ae(getDecalMaterial(ctx, "caution_stripes"), 0.1, doorTop - 0.04, doorWidth / 2, doorWidth - 0.1));
    if ((builder.popTransform(), hasVent))
      for (let k = 0; k < 3; k++) {
        let ce = (doorWidth * k) / 3,
          ve = (doorWidth * (k + 1)) / 3,
          _e = [doorCenterZ + Math.sin(ue) * ce, me - $ * Math.cos(ue) * ce],
          Te = [doorCenterZ + Math.sin(ue) * ve, me - $ * Math.cos(ue) * ve];
        doorColliders.push({
          min: [Math.min(_e[0], Te[0]) - 0.03, doorBottom, Math.min(_e[1], Te[1]) - 0.03],
          max: [Math.max(_e[0], Te[0]) + 0.03, doorTop, Math.max(_e[1], Te[1]) + 0.03],
          surface: "metal",
        });
      }
  }
  for (let $ of [1, -1])
    for (let ue of [0.31, 0.83])
      for (let me of [-1, 1]) {
        let ee = $ * (halfWidth - 0.058) - $ * ue;
        builder.addGeometry(CONTAINER_BODY, applyLocalTransform(boxGeometryWorldUv(0.035, 0.05, 0.11), halfLength - 0.03, me > 0 ? height - 0.07 : 0.115, ee));
      }
  let placeSideDecal = ($, ue, me, ee, B, P) => {
      let V = B * $.aspect;
      P && V > P && ((B *= P / V), (V = P));
      let Y = me - V / 2,
        L = me + V / 2,
        Z = ue > 0 ? Y : -L,
        J = ue > 0 ? L : -Y,
        oe = buildRibStations(Math.max(ribStart, Z), Math.min(ribEnd, J), SIDE_CORRUGATION.P, SIDE_CORRUGATION.d, SIDE_CORRUGATION.fo, SIDE_CORRUGATION.sl, ribStart + 0.02),
        fe = ee - B / 2,
        le = ee + B / 2,
        R = buildLoftSurface(oe, [fe, le], (ae, k, ce) => [ae, ce, ue * (sideOffset + k + 0.003 - dentDepthAt(ae, ce, ue))], {
          center: [0, height / 2, 0],
        }),
        I = R.attributes.position,
        se = R.attributes.uv;
      for (let ae = 0; ae < I.count; ae++) {
        let k = (I.getX(ae) - Z) / (J - Z);
        se.setXY(ae, ue > 0 ? k : 1 - k, (I.getY(ae) - fe) / B);
      }
      return (builder.addGeometry($.material, R, null, !0), V);
    },
    containerCode = getLabelMaterial(ctx, CONTAINER_CODES[variant % CONTAINER_CODES.length], {
      color: "white",
      font: "stencil",
      distress: 0.3,
    }),
    containerTypeLabel = getLabelMaterial(ctx, spec.type, {
      color: "white",
      font: "stencil",
      distress: 0.3,
    }),
    containerLogo = getDecalMaterial(ctx, CONTAINER_LOGOS[variant % 4]);
  for (let $ of [-1, 1]) {
    let ue = Math.min(height * 0.4, 1.05),
      me = Math.min(ue * containerLogo.aspect, containerType === "container20" ? 2.2 : 3.4);
    placeSideDecal(containerLogo, $, containerType === "container20" ? -0.75 : -halfLength * 0.42, height * 0.52, me / containerLogo.aspect, me);
    let ee = Math.min(0.14 * containerCode.aspect, 1.9);
    placeSideDecal(containerCode, $, halfLength - 0.3 - ee / 2, height - 0.32, 0.14, 1.9);
    let B = Math.min(0.11 * containerTypeLabel.aspect, 0.6);
    placeSideDecal(containerTypeLabel, $, halfLength - 0.3 - B / 2, height - 0.52, 0.11, 0.6);
    let P = Math.round((1 + random() * 2) * (0.4 + wear) * (length > 7 ? 1.6 : 1));
    for (let V = 0; V < P; V++) {
      let Y = getDecalMaterial(ctx, random() < 0.6 ? "rust_run" : "grime_streak"),
        L = 0.5 + random() * 0.7,
        Z = Math.min(0.5, Math.max(0.16, L * Y.aspect));
      placeSideDecal(
        {
          material: Y.material,
          aspect: Z / L,
        },
        $,
        (random() * 2 - 1) * (halfLength - 0.6),
        topRailHeight - L / 2 - 0.005,
        L,
      );
    }
  }
  return (
    hasVent
      ? doorColliders.push(
          {
            min: [-halfLength, 0, -halfWidth],
            max: [halfLength, ventHeight, halfWidth],
            surface: "wood",
          },
          {
            min: [-halfLength, height - 0.09, -halfWidth],
            max: [halfLength, height, halfWidth],
            surface: "metal",
          },
          {
            min: [-halfLength, 0, -halfWidth],
            max: [halfLength, height, -halfWidth + 0.07],
            surface: "metal",
          },
          {
            min: [-halfLength, 0, halfWidth - 0.07],
            max: [halfLength, height, halfWidth],
            surface: "metal",
          },
          {
            min: [-halfLength, 0, -halfWidth],
            max: [-halfLength + 0.07, height, halfWidth],
            surface: "metal",
          },
        )
      : doorColliders.push({
          min: [-halfLength, 0, -halfWidth],
          max: [halfLength, height, halfWidth],
          surface: "metal",
        }),
    {
      parts: builder.buildParts(),
      colliders: doorColliders,
    }
  );
}
function buildContainer(ctx, containerType, options = {}) {
  let spec = CONTAINER_SPECS[containerType],
    seed = options.seed === void 0 ? 0 : Math.abs(Math.floor(options.seed)),
    variant = seed % CONTAINER_VARIANT_COUNT,
    doors = Math.round(THREE.MathUtils.clamp(options.doors || 0, 0, 1) * 10) / 10,
    wear = Math.round(THREE.MathUtils.clamp(options.wear === void 0 ? 0.5 : options.wear, 0, 1) * 2) / 2,
    cacheKey = containerType + "|" + variant + "|" + doors + "|" + wear,
    cache = containerPartsCache.get(ctx.mats);
  (cache || ((cache = new Map()), containerPartsCache.set(ctx.mats, cache)), cache.has(cacheKey) || cache.set(cacheKey, buildContainerParts(ctx, containerType, variant, doors, wear)));
  let cachedParts = cache.get(cacheKey),
    paintColor = options.color;
  PAINT_COLOR_NAMES.includes(paintColor) || (paintColor = options.seed === void 0 ? spec.def : PAINT_COLOR_NAMES[(seed * 7 + 3) % PAINT_COLOR_NAMES.length]);
  let group = buildGroupFromParts(
      cachedParts.parts,
      new Map([
        [
          CONTAINER_BODY,
          ctx.mats.get("paint_" + paintColor, {
            vertexColors: !0,
          }),
        ],
      ]),
    ),
    size = PROP_SIZES[containerType];
  return (
    (group.userData.color = paintColor),
    (group.userData.doors = doors),
    finishPropGroup(
      group,
      containerType,
      [size[0], size[1], size[2]],
      cachedParts.colliders.map((d) => ({
        min: d.min.slice(),
        max: d.max.slice(),
        surface: d.surface,
      })),
    )
  );
}
var propSize = (name) => PROP_SIZES[name].slice(0, 3),
  PI = Math.PI;
// ---------------------------------------------------------------------------
// 码头设施：护栏、灯杆、围栏、岗亭等
// ---------------------------------------------------------------------------

function createJerseyBarrier(ctx, options = {}) {
  let builder = new PropMeshBuilder(ctx),
    seed = options.seed | 0,
    random = createSeedRandom(seed + 11),
    noiseSeed = seed * 3.7,
    concrete = builder.material("concrete", {
      vertexColors: !0,
    }),
    profile = [
      [-0.3, 0],
      [0.3, 0],
      [0.3, 0.076],
      [0.127, 0.33],
      [0.1, 0.57],
      [0.077, 0.79],
      [0.06, 0.81],
      [-0.06, 0.81],
      [-0.077, 0.79],
      [-0.1, 0.57],
      [-0.127, 0.33],
      [-0.3, 0.076],
    ],
    l = [-1.5, -1.47];
  for (let f = -1.25; f <= 1.26; f += 0.25) l.push(f);
  l.push(1.47, 1.5);
  let c = [];
  for (let f = 0; f < 7; f++)
    c.push([(random() * 2 - 1) * 1.5, random() * 0.8, 0.08 + random() * 0.14, random() < 0.5 ? 1 : -1]);
  let u = buildLoftSurface(
    profile,
    l,
    (f, p, d) => {
      let v = Math.abs(d) > 1.49 ? 1 : 0;
      return [d, p - v * 0.022 * (p / 0.81), f * (1 - v * 0.09)];
    },
    {
      closed: !0,
      caps: !0,
    },
  );
  builder.addGeometry(concrete, u, (f, p, d) => {
    let v = 0.86 + 0.2 * valueNoise2D(f * 1.3 + noiseSeed, p * 3 + d * 2) + 0.08 * valueNoise2D(f * 7, p * 9 + noiseSeed),
      g = [v, v * 0.99, v * 0.97];
    g = mixRgb(g, [v * 0.5, v * 0.48, v * 0.44], smoothstepRange(0.3, 0, p) * 0.8);
    let x = smoothstepRange(0.55, 0.8, valueNoise2D(f * 4.5 + noiseSeed, 3.3)) * smoothstepRange(0.25, 0.8, p);
    g = mixRgb(g, [v * 0.62, v * 0.6, v * 0.56], x * 0.6);
    let y = smoothstepRange(0.6, 0.85, valueNoise2D(f * 2.1 + noiseSeed * 2, d * 3)) * smoothstepRange(0.2, 0.33, p) * smoothstepRange(0.62, 0.4, p);
    g = mixRgb(g, [0.22, 0.22, 0.22], y * 0.65);
    for (let b of c)
      if (Math.sign(d || 1) === b[3]) {
        let m = Math.hypot(f - b[0], p - b[1]) / b[2];
        m < 1 && (g = mixRgb(g, [1.12, 1.1, 1.05], (1 - m) * 0.7));
      }
    return (Math.abs(f) > 1.4 && (g = mixRgb(g, [1.08, 1.06, 1.02], 0.4 * valueNoise2D(p * 9, d * 9 + noiseSeed))), g);
  });
  let h = [0.05, 0.05, 0.05];
  for (let f of [-1, 1])
    for (let p of [-0.85, 0.85])
      (builder.addGeometry(concrete, applyLocalTransform(buildPlane(0.3, 0.058), p, 0.03, f * 0.3008, [0, f > 0 ? 0 : PI, 0]), h),
        builder.addBox(concrete, 0.34, 0.012, 0.012, p, 0.064, f * 0.3, {
          r: 0.003,
          col: [0.7, 0.7, 0.68],
        }));
  for (let f of [-0.9, 0.9])
    builder.addTube(
      builder.material("steel_rust"),
      [
        [f - 0.05, 0.8, 0],
        [f - 0.04, 0.85, 0],
        [f + 0.04, 0.85, 0],
        [f + 0.05, 0.8, 0],
      ],
      0.008,
      {
        seg: 5,
      },
    );
  if (options.stripe) {
    let f = builder.material("hazard_stripes");
    builder.addGeometry(f, applyLocalTransform(buildPlaneScaledUv(2.9, 0.118), 0, 0.8125, 0, [-PI / 2, 0, 0]));
    for (let p of [-1, 1])
      builder.addGeometry(f, applyLocalTransform(buildPlaneScaledUv(2.9, 0.2), 0, 0.68, p * 0.0905, [p > 0 ? -0.108 : 0.108, p > 0 ? 0 : PI, 0]));
  }
  return finishPropGroup(builder.toGroup(), "jersey_barrier", propSize("jersey_barrier"), [
    {
      min: [-1.5, 0, -0.3],
      max: [1.5, 0.33, 0.3],
      surface: "concrete",
    },
    {
      min: [-1.5, 0.33, -0.13],
      max: [1.5, 0.81, 0.13],
      surface: "concrete",
    },
  ]);
}
function buildFloodlightHead(builder, lampMaterial, frameMaterial, lensMaterial, x, y, z, tiltX, tiltZ) {
  (builder.pushTransform(composeLocalMatrix(x, y, z, [0, tiltX, 0])),
    builder.pushTransform(composeLocalMatrix(0, 0, 0, [0, 0, tiltZ])),
    builder.addBox(frameMaterial, 0.1, 0.34, 0.46, 0.09, 0, 0, {
      r: 0.014,
    }),
    builder.addGeometry(lensMaterial, applyLocalTransform(buildPlane(0.4, 0.28), 0.1415, 0, 0, [0, PI / 2, 0]), null, !0),
    builder.addBox(frameMaterial, 0.012, 0.018, 0.47, 0.146, 0.156, 0, {
      r: 0,
    }),
    builder.addBox(frameMaterial, 0.012, 0.018, 0.47, 0.146, -0.156, 0, {
      r: 0,
    }),
    builder.addBox(frameMaterial, 0.012, 0.33, 0.018, 0.146, 0, 0.222, {
      r: 0,
    }),
    builder.addBox(frameMaterial, 0.012, 0.33, 0.018, 0.146, 0, -0.222, {
      r: 0,
    }),
    builder.addBox(frameMaterial, 0.09, 0.008, 0.48, 0.17, 0.175, 0, {
      r: 0,
      rot: [0, 0, -0.12],
    }));
  for (let c = -3; c <= 3; c++) builder.addGeometry(frameMaterial, applyLocalTransform(boxGeometryWorldUv(0.045, 0.3, 0.008), 0.02, 0, c * 0.062));
  (builder.popTransform(),
    builder.addBox(lampMaterial, 0.03, 0.05, 0.56, 0.02, -0.02, 0, {
      r: 0.004,
    }));
  for (let c of [-1, 1])
    builder.addBox(lampMaterial, 0.1, 0.05, 0.012, 0.05, -0.02, c * 0.275, {
      r: 0,
      rot: [0, 0, tiltZ * 0.5],
    });
  builder.popTransform();
}
function createLightMast(ctx, options = {}) {
  let builder = new PropMeshBuilder(ctx),
    galv = builder.material("steel_galv"),
    concrete = builder.material("concrete", {
      vertexColors: !0,
    }),
    dark = builder.material("steel_dark"),
    emissive = ctx.mats.emissive(16769981, options.on === !1 ? 0.02 : 8);
  (builder.addBox(concrete, 0.8, 0.32, 0.8, 0, 0.16, 0, {
    r: 0.03,
    col: (x, y, b) => {
      let m = 0.62 + 0.36 * smoothstepRange(0, 0.3, y) + 0.1 * valueNoise2D(x * 5, b * 5);
      return [m, m, m * 0.97];
    },
  }),
    builder.addBox(galv, 0.5, 0.03, 0.5, 0, 0.335, 0, {
      r: 0.006,
    }));
  for (let x = 0; x < 8; x++) {
    let y = ((x + 0.5) * PI) / 4,
      b = Math.cos(y) * 0.215,
      m = Math.sin(y) * 0.215;
    (builder.addCylinder(galv, 0.014, 0.014, 0.1, b, 0.38, m, {
      seg: 6,
    }),
      builder.addCylinder(galv, 0.027, 0.027, 0.024, b, 0.362, m, {
        seg: 6,
        flat: !0,
      }));
  }
  let a = 0.35,
    l = 13.3,
    c = 0.168,
    u = 0.07,
    h = (x) => c + ((u - c) * (x - a)) / (l - a),
    f = [
      [a, 4.75, 0],
      [4.6, 9.15, 0.007],
      [9, l, 0.014],
    ];
  for (let [x, y, b] of f)
    builder.addCylinder(galv, h(y) + b, h(x) + b, y - x, 0, (x + y) / 2, 0, {
      seg: 8,
      flat: !0,
      open: !0,
      rot: [0, PI / 8, 0],
    });
  for (let x = 0; x < 4; x++) {
    let y = (x * PI) / 2;
    builder.addBox(galv, 0.012, 0.2, 0.12, Math.cos(y) * 0.2, 0.45, -Math.sin(y) * 0.2, {
      r: 0,
      rot: [0, y + PI / 2, 0],
    });
  }
  (builder.addCylinder(galv, 0.2, 0.2, 0.02, 0, 0.36, 0, {
    seg: 8,
    rot: [0, PI / 8, 0],
  }),
    builder.addCylinder(galv, 0.09, 0.09, 0.03, 0, l, 0, {
      seg: 8,
      rot: [0, PI / 8, 0],
    }));
  let p = h(1.05) * 0.924;
  (builder.addBox(galv, 0.13, 0.52, 0.012, 0, 1.05, p + 0.005, {
    r: 0.004,
  }),
    builder.addBox(dark, 0.03, 0.045, 0.012, 0.04, 1.05, p + 0.013, {
      r: 0.003,
    }),
    builder.addDecal(getDecalMaterial(ctx, "hazard_voltage"), 0.09, -0.01, 1.2, p + 0.0125, null),
    builder.addTube(
      dark,
      [
        [-0.3, 0.3, 0.28],
        [-0.3, 0.52, 0.28],
        [-0.24, 0.72, 0.2],
        [-0.1, 0.8, 0.1],
      ],
      0.024,
      {
        seg: 6,
      },
    ),
    builder.addCylinder(dark, 0.034, 0.034, 0.03, -0.3, 0.335, 0.28, {
      seg: 8,
    }),
    builder.addBar(galv, [0.1, 3, -0.13], [0.42, 3, -0.13], 0.012),
    builder.addBar(galv, [0.1, 3, 0.13], [0.42, 3, 0.13], 0.012),
    builder.addBar(galv, [0.42, 3, -0.16], [0.42, 3, 0.16], 0.012, {
      caps: !0,
    }),
    builder.addBar(galv, [0.42, 3, -0.13], [0.42, 3.09, -0.13], 0.012, {
      caps: !0,
    }),
    builder.addBar(galv, [0.42, 3, 0.13], [0.42, 3.09, 0.13], 0.012, {
      caps: !0,
    }),
    builder.addCylinder(galv, h(3) + 0.012, h(3) + 0.012, 0.05, 0, 3, 0, {
      seg: 8,
      rot: [0, PI / 8, 0],
    }));
  let d = 0;
  for (let x = 3.45; x < 12.9; x += 0.38, d++) {
    let y = d % 2 ? 1 : -1;
    builder.addBar(galv, [0, x, y * h(x) * 0.8], [0, x, y * (h(x) + 0.15)], 0.009, {
      seg: 5,
      caps: !0,
    });
  }
  let v = l + 0.12;
  (builder.addBox(galv, 0.1, 0.1, 1.9, 0, v, 0, {
    r: 0.012,
  }),
    builder.addBox(galv, 0.5, 0.07, 0.07, 0, v + 0.085, 0.55, {
      r: 0.01,
    }),
    builder.addBox(galv, 0.5, 0.07, 0.07, 0, v + 0.085, -0.55, {
      r: 0.01,
    }),
    builder.addBeam(galv, [0, l - 0.5, 0.08], [0, v - 0.03, 0.7], 0.04, 0.04),
    builder.addBeam(galv, [0, l - 0.5, -0.08], [0, v - 0.03, -0.7], 0.04, 0.04));
  for (let x of [-0.55, 0.55])
    (buildFloodlightHead(builder, galv, dark, emissive, 0.22, v - 0.14, x, 0, -0.62), buildFloodlightHead(builder, galv, dark, emissive, -0.22, v - 0.14, x, PI, -0.62));
  (builder.addBox(dark, 0.16, 0.2, 0.12, 0, l - 0.25, -0.14, {
    r: 0.01,
  }),
    builder.addBar(galv, [0, v, 0], [0, 14, 0], 0.012, {
      r2: 0.003,
      seg: 5,
      caps: !0,
    }));
  let g = builder.toGroup();
  g.userData.lamps = [];
  for (let x of [-0.55, 0.55])
    for (let y of [-1, 1])
      g.userData.lamps.push({
        pos: [y * 0.34, v - 0.22, x],
        dir: [y * 0.81, -0.58, 0],
        color: 16769981,
      });
  return finishPropGroup(g, "light_mast", propSize("light_mast"), [
    {
      min: [-0.4, 0, -0.4],
      max: [0.4, 0.32, 0.4],
      surface: "concrete",
    },
    {
      min: [-0.17, 0.32, -0.17],
      max: [0.17, 14, 0.17],
      surface: "metal",
    },
  ]);
}
function createFencePanel(ctx, options = {}) {
  let builder = new PropMeshBuilder(ctx),
    random = createSeedRandom((options.seed | 0) + 5),
    galv = builder.material("steel_galv"),
    concrete = builder.material("concrete", {
      vertexColors: !0,
    }),
    mesh = builder.material("chainlink", {
      doubleSide: !0,
    }),
    postMode = options.posts || "both",
    lean = options.lean === 1 ? 1 : -1,
    postPositions = postMode === "both" ? [-1.5, 1.5] : postMode === "left" ? [-1.5] : postMode === "right" ? [1.5] : [];
  for (let p of postPositions) {
    (builder.addBox(concrete, 0.32, 0.09, 0.32, p, 0.035, 0, {
      r: 0.02,
      col: (d, v) => {
        let g = 0.6 + 0.4 * smoothstepRange(0, 0.08, v);
        return [g, g, g];
      },
    }),
      builder.addCylinder(galv, 0.03, 0.03, 2.02, p, 1.05, 0, {
        seg: 8,
        open: !0,
      }),
      builder.addCylinder(galv, 0.05, 0.05, 0.012, p, 0.086, 0, {
        seg: 8,
      }),
      builder.addBar(galv, [p, 2.02, 0], [p, 2.4 - 0.02, lean * 0.36], 0.019, {
        seg: 6,
        caps: !0,
      }),
      builder.addCylinder(galv, 0.034, 0.034, 0.05, p, 2.03, 0, {
        seg: 8,
      }));
    for (let d of [0.2, 1.05, 1.9])
      builder.addCylinder(galv, 0.034, 0.034, 0.03, p, d, 0, {
        seg: 8,
        open: !0,
      });
  }
  builder.addBar(galv, [-1.5, 2, 0.036], [1.5, 2, 0.036], 0.021, {
    seg: 7,
  });
  for (let p of [0.09, 1.02])
    builder.addBar(galv, [-1.5, p, 0.012], [1.5, p, 0.012], 0.0035, {
      seg: 4,
    });
  (builder.addBox(galv, 0.008, 1.9, 0.02, -1.462, 1.03, 0.012, {
    r: 0,
  }),
    builder.addBox(galv, 0.008, 1.9, 0.02, 1.462, 1.03, 0.012, {
      r: 0,
    }));
  let u = new THREE.PlaneGeometry(2.92, 1.93, 6, 3),
    h = u.attributes.position,
    f = u.attributes.uv;
  for (let p = 0; p < h.count; p++) {
    let d = h.getX(p),
      v = h.getY(p);
    (f.setXY(p, d + 1.5, v + 1),
      h.setZ(
        p,
        0.012 + 0.02 * (valueNoise2D(d * 1.3 + (options.seed | 0), v * 1.5) - 0.5) * (1 - Math.abs(d) / 1.46),
      ));
  }
  (u.computeVertexNormals(), builder.addGeometry(mesh, applyLocalTransform(u, 0, 1.025, 0)));
  for (let p = 0; p < 3; p++) {
    let d = 0.3 + p * 0.33,
      v = 2.02 + d * 0.36,
      g = lean * d * 0.36;
    builder.addBar(galv, [-1.5, v, g], [1.5, v, g], 0.0032, {
      seg: 4,
    });
    for (let x = -1.42 + (p % 2) * 0.09; x < 1.45; x += 0.18)
      builder.addGeometry(galv, applyLocalTransform(boxGeometryWorldUv(0.004, 0.032, 0.004), x, v, g, [random() * 3, 0, 0.8 + random()]));
  }
  for (let p = 0; p < 5; p++) builder.addGeometry(galv, applyLocalTransform(boxGeometryWorldUv(0.012, 0.012, 0.03), -1.2 + p * 0.6, 2, 0.02));
  return finishPropGroup(builder.toGroup(), "fence_panel", propSize("fence_panel"), [
    {
      min: [-1.5, 0, -0.04],
      max: [1.5, 2.4, 0.04],
      surface: "metal",
    },
  ]);
}
function createGuardBooth(ctx, options = {}) {
  let builder = new PropMeshBuilder(ctx),
    seed = options.seed | 0,
    noiseSeed = seed * 1.3,
    width = 2.6,
    depth = 2.2,
    halfWidth = width / 2,
    halfDepth = depth / 2,
    paint = builder.material("paint_" + (["white", "grey", "teal"].includes(options.color) ? options.color : "white"), {
      vertexColors: !0,
    }),
    steelDark = builder.material("steel_dark"),
    galv = builder.material("steel_galv"),
    glass = builder.material("glass", {
      doubleSide: !0,
    }),
    wood = builder.material("wood_dark"),
    polymer = builder.material("polymer_black"),
    paintFn = (H, O, q) => {
      let U =
        (0.9 + 0.14 * valueNoise2D(H * 2 + noiseSeed, O * 2 + q)) *
        (0.6 + 0.4 * smoothstepRange(0.1, 0.7, O)) *
        (1 - 0.25 * smoothstepRange(2.25, 2.45, O));
      return [U, U * 0.985, U * 0.96];
    };
  builder.defaultColors.set(paint, paintFn);
  let g = 0.12,
    x = 1,
    y = 2.08,
    b = 2.42;
  builder.addBox(steelDark, width, 0.12, depth, 0, 0.06, 0, {
    r: 0.015,
  });
  for (let H of [-0.7, 0.7])
    builder.addBox(steelDark, width + 0.06, 0.06, 0.1, 0, 0.03, H, {
      r: 0.01,
    });
  for (let H of [-1, 1])
    for (let O of [-1, 1])
      builder.addBox(paint, 0.09, b - g, 0.09, H * (halfWidth - 0.045), (b + g) / 2, O * (halfDepth - 0.045), {
        r: 0.012,
      });
  let m = 0.3,
    A = 1.12,
    _ = (H, O) => {
      let q = O > 0 ? [[-halfWidth + 0.09, m - 0.04]] : [[-halfWidth + 0.09, halfWidth - 0.09]];
      for (let [U, T] of q) {
        (builder.addBox(paint, T - U, x - g, 0.05, (U + T) / 2, (x + g) / 2, H, {
          r: 0.006,
        }),
          builder.addBox(paint, T - U, 0.05, 0.075, (U + T) / 2, x + 0.01, H + O * 0.005, {
            r: 0.008,
          }),
          builder.addBox(glass, T - U, y - x - 0.03, 0.008, (U + T) / 2, (x + y) / 2 + 0.01, H, {
            r: 0,
          }));
        let D = T - U > 1.6 ? 2 : 1;
        for (let C = 1; C <= D; C++)
          builder.addBox(paint, 0.04, y - x, 0.05, U + ((T - U) * C) / (D + 1), (x + y) / 2, H, {
            r: 0.006,
          });
        for (let C = 1; C < 3; C++)
          builder.addBox(paint, 0.006, x - g - 0.04, 0.056, U + ((T - U) * C) / 3, (x + g) / 2, H, {
            r: 0,
          });
      }
      builder.addBox(paint, width - 0.18, b - y, 0.05, 0, (b + y) / 2, H, {
        r: 0.006,
      });
    };
  (_(halfDepth - 0.03, 1), _(-halfDepth + 0.03, -1));
  for (let H of [-1, 1]) {
    let O = H * (halfWidth - 0.03);
    (builder.addBox(paint, 0.05, x - g, depth - 0.18, O, (x + g) / 2, 0, {
      r: 0.006,
    }),
      builder.addBox(paint, 0.075, 0.05, depth - 0.18, O + H * 0.005, x + 0.01, 0, {
        r: 0.008,
      }),
      builder.addBox(glass, 0.008, y - x - 0.03, depth - 0.18, O, (x + y) / 2 + 0.01, 0, {
        r: 0,
      }),
      builder.addBox(paint, 0.05, y - x, 0.04, O, (x + y) / 2, 0, {
        r: 0.006,
      }),
      builder.addBox(paint, 0.05, b - y, depth - 0.18, O, (b + y) / 2, 0, {
        r: 0.006,
      }));
  }
  let M = halfDepth - 0.03;
  (builder.addBox(paint, 0.05, y - g, 0.07, m - 0.015, (y + g) / 2, M, {
    r: 0.006,
  }),
    builder.addBox(paint, 0.05, y - g, 0.07, A + 0.015, (y + g) / 2, M, {
      r: 0.006,
    }),
    builder.addBox(paint, halfWidth - 0.09 - A - 0.04, y - g, 0.05, (halfWidth - 0.09 + A + 0.04) / 2, (y + g) / 2, M, {
      r: 0.006,
    }));
  let E = A - m - 0.02,
    w = (m + A) / 2;
  (builder.addBox(paint, E, x - g - 0.01, 0.04, w, (x + g) / 2, M + 0.005, {
    r: 0.006,
  }),
    builder.addBox(paint, E, 0.07, 0.04, w, y - 0.04, M + 0.005, {
      r: 0.006,
    }));
  for (let H of [-1, 1])
    builder.addBox(paint, 0.07, y - x, 0.04, w + H * (E / 2 - 0.035), (x + y) / 2, M + 0.005, {
      r: 0.006,
    });
  (builder.addBox(glass, E - 0.12, y - x - 0.08, 0.008, w, (x + y) / 2 - 0.02, M + 0.005, {
    r: 0,
  }),
    builder.addBox(galv, E - 0.06, 0.22, 0.004, w, g + 0.14, M + 0.027, {
      r: 0,
    }),
    builder.addBox(galv, 0.03, 0.14, 0.02, m + 0.09, 1.05, M + 0.035, {
      r: 0.004,
    }),
    builder.addBar(galv, [m + 0.09, 1, M + 0.06], [m + 0.2, 1, M + 0.06], 0.009, {
      caps: !0,
    }));
  for (let H of [0.4, 1.75])
    builder.addCylinder(galv, 0.012, 0.012, 0.1, A + 0.002, H, M + 0.03, {
      seg: 6,
    });
  (builder.addBox(steelDark, 0.9, 0.03, 0.3, w, 0.105, halfDepth + 0.15, {
    r: 0.006,
  }),
    builder.addBox(paint, width + 0.36, 0.1, depth + 0.4, 0, b + 0.05, 0, {
      r: 0.02,
      col: (H, O, q) => {
        let U = 0.72 + 0.2 * valueNoise2D(H * 1.5, q * 1.5 + noiseSeed);
        return [U, U, U * 0.97];
      },
    }),
    builder.addBox(steelDark, width + 0.3, 0.03, depth + 0.34, 0, b + 0.112, 0, {
      r: 0.01,
    }));
  for (let H of [-1, 1])
    builder.addBox(galv, width + 0.36, 0.06, 0.08, 0, b - 0.005, H * (halfDepth + 0.2 + 0.03), {
      r: 0.012,
    });
  builder.addTube(
    galv,
    [
      [-halfWidth - 0.16, b - 0.03, halfDepth + 0.23],
      [-halfWidth - 0.1, b - 0.2, halfDepth + 0.1],
      [-halfWidth - 0.03, b - 0.4, halfDepth + 0.03],
      [-halfWidth - 0.03, 0.2, halfDepth + 0.03],
      [-halfWidth - 0.1, 0.06, halfDepth + 0.1],
    ],
    0.03,
    {
      seg: 6,
      tension: 0.2,
    },
  );
  let S = -halfWidth - 0.17;
  (builder.addBox(paint, 0.3, 0.52, 0.78, S, 0.62, -0.25, {
    r: 0.02,
  }),
    builder.addGeometry(paint, applyLocalTransform(buildRoundedRectCap(0.44, 0.44, 6), S - 0.151, 0.62, -0.14, [0, -PI / 2, 0]), [0.06, 0.06, 0.06]));
  for (let H = -3; H <= 3; H++)
    builder.addGeometry(
      steelDark,
      applyLocalTransform(
        boxGeometryWorldUv(0.006, 0.008, Math.sqrt(0.22 * 0.22 - (H * 0.06) ** 2) * 2),
        S - 0.154,
        0.62 + H * 0.06,
        -0.14,
      ),
    );
  builder.addCylinder(steelDark, 0.05, 0.05, 0.012, S - 0.156, 0.62, -0.14, {
    seg: 8,
    rot: [0, 0, PI / 2],
  });
  for (let H of [-0.55, 0.05])
    builder.addBeam(steelDark, [-halfWidth, 0.32, H], [S - 0.1, 0.34, H], 0.03, 0.03, {
      r: 0,
    });
  (builder.addTube(
    builder.material("rubber"),
    [
      [S + 0.05, 0.86, 0.14],
      [S + 0.06, 1, 0.2],
      [-halfWidth - 0.02, 1.25, 0.24],
      [-halfWidth - 0.02, 2.2, 0.24],
    ],
    0.014,
    {
      seg: 5,
    },
  ),
    builder.addGeometry(builder.material("floor_epoxy"), applyLocalTransform(buildPlaneScaledUv(width - 0.1, depth - 0.1), 0, 0.122, 0, [-PI / 2, 0, 0])),
    builder.addBox(wood, 0.6, 0.04, depth - 0.3, -halfWidth + 0.4, 0.76, 0, {
      r: 0.008,
    }));
  for (let H of [-0.85, 0.85])
    builder.addBox(steelDark, 0.5, 0.64, 0.03, -halfWidth + 0.4, 0.44, H, {
      r: 0.005,
    });
  (builder.addBox(polymer, 0.05, 0.32, 0.5, -halfWidth + 0.3, 1.02, -0.3, {
    r: 0.01,
    rot: [0, 0.25, 0],
  }),
    builder.addGeometry(
      ctx.mats.emissive(9418984, 1.6),
      applyLocalTransform(buildPlane(0.45, 0.27), -halfWidth + 0.3 + 0.027, 1.02, -0.3 - 0.007, [0, PI / 2 + 0.25, 0]),
      null,
      !0,
    ),
    builder.addBox(polymer, 0.05, 0.1, 0.06, -halfWidth + 0.28, 0.83, -0.3, {
      r: 0.008,
    }),
    builder.addBox(polymer, 0.18, 0.015, 0.22, -halfWidth + 0.28, 0.787, -0.3, {
      r: 0.004,
    }),
    builder.addBox(polymer, 0.14, 0.02, 0.42, -halfWidth + 0.52, 0.79, -0.25, {
      r: 0.004,
    }),
    builder.addBox(polymer, 0.46, 0.07, 0.46, -halfWidth + 1, 0.5, -0.2, {
      r: 0.02,
      rot: [0, 0.3, 0],
    }),
    builder.addBox(polymer, 0.07, 0.55, 0.42, -halfWidth + 1.22, 0.86, -0.13, {
      r: 0.02,
      rot: [0, 0.3, -0.12],
    }),
    builder.addCylinder(steelDark, 0.025, 0.025, 0.36, -halfWidth + 1, 0.3, -0.2, {
      seg: 6,
    }));
  for (let H = 0; H < 5; H++) {
    let O = H * PI * 0.4;
    builder.addBeam(
      steelDark,
      [-halfWidth + 1, 0.16, -0.2],
      [-halfWidth + 1 + Math.cos(O) * 0.26, 0.14, -0.2 + Math.sin(O) * 0.26],
      0.03,
      0.025,
      {
        r: 0,
      },
    );
  }
  (builder.addBox(steelDark, 0.2, 0.07, 0.1, w, y + 0.19, halfDepth + 0.03, {
    r: 0.012,
  }),
    builder.addGeometry(
      ctx.mats.emissive(16767398, options.on === !1 ? 0.02 : 5),
      applyLocalTransform(buildPlane(0.17, 0.05), w, y + 0.152, halfDepth + 0.035, [PI / 2, 0, 0]),
      null,
      !0,
    ),
    builder.addDecal(
      getLabelMaterial(ctx, "门禁控制", {
        color: "black",
        font: "stencil",
        distress: 0.2,
      }),
      0.1,
      -0.45,
      (b + y) / 2,
      halfDepth - 0.003,
      null,
      0.9,
    ),
    builder.addDecal(getDecalMaterial(ctx, "berth4"), 0.34, halfWidth - 0.003, 0.56, 0.3, [0, PI / 2, 0]),
    builder.addDecal(getDecalMaterial(ctx, "no_entry"), 0.2, w, 0.72, M + 0.0265, null),
    builder.addDecal(getDecalMaterial(ctx, "grime_streak"), 0.7, -0.6, 0.55, halfDepth - 0.003, null, 0.3),
    builder.addDecal(getDecalMaterial(ctx, "rust_run"), 0.6, -halfWidth + 0.003 - 0, 0.6, 0.55, [0, -PI / 2, 0], 0.25));
  let z = builder.toGroup();
  return (
    (z.userData.lamps = [
      {
        pos: [w, y + 0.14, halfDepth + 0.04],
        dir: [0, -1, 0.2],
        color: 16767398,
      },
    ]),
    finishPropGroup(z, "guard_booth", propSize("guard_booth"), [
      {
        min: [-halfWidth, 0, -halfDepth],
        max: [halfWidth, 2.54, halfDepth],
        surface: "metal",
      },
    ])
  );
}
function createGateArm(ctx, options = {}) {
  let builder = new PropMeshBuilder(ctx),
    open = THREE.MathUtils.clamp(options.open || 0, 0, 1),
    orangePaint = builder.material("paint_orange", {
      vertexColors: !0,
    }),
    whitePaint = builder.material("paint_white"),
    redPaint = builder.material("paint_red"),
    darkSteel = builder.material("steel_dark"),
    galv = builder.material("steel_galv"),
    yellowPaint = builder.material("paint_yellow"),
    postX = -2.5 + 0.19,
    armY = 0.92;
  (builder.addBox(builder.material("concrete"), 0.5, 0.06, 0.46, postX, 0.03, 0, {
    r: 0.015,
  }),
    builder.addBox(orangePaint, 0.36, 1, 0.3, postX, 0.56, 0, {
      r: 0.02,
      col: (y, b) => {
        let m = 0.6 + 0.4 * smoothstepRange(0.05, 0.5, b);
        return [m, m, m];
      },
    }),
    builder.addBox(darkSteel, 0.4, 0.04, 0.34, postX, 1.075, 0, {
      r: 0.012,
    }),
    builder.addBox(orangePaint, 0.3, 0.6, 0.012, postX, 0.5, 0.151, {
      r: 0.004,
      col: [0.9, 0.9, 0.9],
    }),
    builder.addCylinder(galv, 0.012, 0.012, 0.016, postX + 0.1, 0.5, 0.16, {
      seg: 6,
      rot: [PI / 2, 0, 0],
    }),
    builder.addDecal(getDecalMaterial(ctx, "hazard_general"), 0.14, postX, 0.9, 0.153, null),
    builder.addDecal(getDecalMaterial(ctx, "caution_stripes"), 0.08, postX, 0.12, 0.153, null, 0.34),
    builder.addCylinder(darkSteel, 0.03, 0.03, 0.05, postX, 1.12, 0, {
      seg: 8,
    }),
    builder.addGeometry(ctx.mats.emissive(16734750, 2.2), applyLocalTransform(cylinderGeometryWorldUv(0.026, 0.026, 0.045, 8), postX, 1.165, 0), null, !0),
    builder.pushTransform(composeLocalMatrix(postX, armY, 0, [0, 0, open * 1.48])),
    builder.addCylinder(darkSteel, 0.075, 0.075, 0.36, 0, 0, 0, {
      seg: 10,
      rot: [PI / 2, 0, 0],
    }));
  for (let y of [-1, 1])
    builder.addBox(darkSteel, 0.62, 0.11, 0.012, 0.05, 0, y * 0.175, {
      r: 0.004,
    });
  builder.addBox(darkSteel, 0.3, 0.16, 0.3, -0.33, -0.02, 0, {
    r: 0.02,
  });
  let f = 4.62,
    p = 0.12,
    d = 9,
    v = f / d;
  for (let y = 0; y < d; y++)
    builder.addBox(y % 2 ? whitePaint : redPaint, v + 0.001, 0.1 - y * 0.003, 0.05, p + v * (y + 0.5), 0, 0, {
      r: 0.008,
    });
  (builder.addBox(darkSteel, 0.03, 0.11, 0.06, p + f + 0.012, 0, 0, {
    r: 0.008,
  }),
    builder.addGeometry(
      ctx.mats.emissive(16722450, 1.5),
      applyLocalTransform(boxGeometryWorldUv(0.05, 0.03, 0.054), p + f - 0.5, 0.058, 0),
      null,
      !0,
    ),
    builder.popTransform());
  let g = 2.5 - 0.1;
  (builder.addBox(builder.material("concrete"), 0.3, 0.05, 0.3, g, 0.025, 0, {
    r: 0.012,
  }),
    builder.addCylinder(yellowPaint, 0.04, 0.04, 0.8, g, 0.45, 0, {
      seg: 8,
    }),
    builder.addBox(yellowPaint, 0.14, 0.02, 0.16, g, 0.855, 0, {
      r: 0.005,
    }));
  for (let y of [-1, 1])
    builder.addBox(yellowPaint, 0.14, 0.14, 0.014, g, 0.93, y * 0.073, {
      r: 0.004,
    });
  builder.addCylinder(galv, 0.07, 0.07, 0.01, g, 0.055, 0, {
    seg: 8,
  });
  let x = [
    {
      min: [postX - 0.2, 0, -0.17],
      max: [postX + 0.2, 1.1, 0.17],
      surface: "metal",
    },
    {
      min: [g - 0.07, 0, -0.08],
      max: [g + 0.07, 1, 0.08],
      surface: "metal",
    },
  ];
  return (
    open < 0.5 &&
      x.push({
        min: [postX, armY - 0.07, -0.04],
        max: [g, armY + 0.07, 0.04],
        surface: "metal",
      }),
    finishPropGroup(builder.toGroup(), "gate_arm", propSize("gate_arm"), x)
  );
}
function createMooringBollard(ctx, options = {}) {
  let builder = new PropMeshBuilder(ctx),
    noiseSeed = (options.seed | 0) * 2.1,
    darkSteel = builder.material("steel_dark", {
      vertexColors: !0,
    }),
    rust = builder.material("steel_rust"),
    rustTint = (a, l, c) => {
      let u = smoothstepRange(0.3, 0.4, l) * smoothstepRange(0.47, 0.4, l),
        h = 0.75 + 0.4 * valueNoise2D(a * 6 + noiseSeed, c * 6 + l * 4) + u * 0.9;
      return [h, h * 0.97, h * 0.93];
    };
  (builder.defaultColors.set(darkSteel, rustTint),
    builder.addCylinder(darkSteel, 0.34, 0.35, 0.045, 0, 0.0225, 0, {
      seg: 20,
    }),
    builder.addCylinder(rust, 0.37, 0.37, 0.006, 0, 0.003, 0, {
      seg: 20,
    }));
  for (let a = 0; a < 6; a++) {
    let l = (a * PI) / 3 + 0.3;
    (builder.addCylinder(rust, 0.026, 0.026, 0.03, Math.cos(l) * 0.285, 0.058, Math.sin(l) * 0.285, {
      seg: 6,
      flat: !0,
    }),
      builder.addCylinder(rust, 0.013, 0.013, 0.022, Math.cos(l) * 0.285, 0.08, Math.sin(l) * 0.285, {
        seg: 6,
      }));
  }
  (builder.addGeometry(
    darkSteel,
    buildLathe(
      [
        [0.25, 0.045],
        [0.21, 0.08],
        [0.165, 0.16],
        [0.145, 0.27],
        [0.15, 0.36],
        [0.17, 0.43],
        [0.19, 0.5],
        [0.17, 0.57],
        [0.1, 0.6],
        [0, 0.602],
      ],
      18,
    ),
  ),
    builder.addCylinder(darkSteel, 0.105, 0.115, 0.5, 0, 0.485, 0, {
      seg: 14,
      open: !0,
      rot: [0, 0, PI / 2],
    }));
  for (let a of [-1, 1]) {
    let l = buildSphere(0.108, 14, 8);
    (l.scale(0.55, 1, 1),
      builder.addGeometry(darkSteel, applyLocalTransform(l, a * 0.25, 0.485, 0)),
      builder.addCylinder(darkSteel, 0.125, 0.125, 0.03, a * 0.235, 0.485, 0, {
        seg: 14,
        rot: [0, 0, PI / 2],
      }));
  }
  return finishPropGroup(builder.toGroup(), "bollard_mooring", propSize("bollard_mooring"), [
    {
      min: [-0.3, 0, -0.22],
      max: [0.3, 0.6, 0.22],
      surface: "metal",
    },
  ]);
}
function createBollardPost(ctx, options = {}) {
  let builder = new PropMeshBuilder(ctx),
    noiseSeed = (options.seed | 0) * 1.7,
    yellowPaint = builder.material("paint_yellow", {
      vertexColors: !0,
    }),
    galv = builder.material("steel_galv"),
    radius = 0.083,
    isStripe = (u) => (u > 0.6 && u < 0.69) || (u > 0.78 && u < 0.87),
    bands = [0.012, 0.3, 0.6, 0.6001, 0.69, 0.6901, 0.78, 0.7801, 0.87, 0.8701, 0.955];
  for (let u = 0; u < bands.length - 1; u++) {
    let h = bands[u],
      f = bands[u + 1];
    if (f - h < 0.001) continue;
    let p = isStripe((h + f) / 2);
    builder.addCylinder(yellowPaint, radius, radius, f - h, 0, (h + f) / 2, 0, {
      seg: 14,
      open: !0,
      col: (d, v, g) => {
        if (p) return [0.05, 0.05, 0.05];
        let x = (0.55 + 0.45 * smoothstepRange(0, 0.35, v)) * (0.9 + 0.2 * valueNoise2D(d * 30 + noiseSeed, v * 6 + g * 30));
        return [x, x * 0.97, x * 0.9];
      },
    });
  }
  let c = buildSphere(radius, 14, 5, PI * 2, 0, PI / 2);
  (c.scale(1, 0.55, 1),
    builder.addGeometry(yellowPaint, applyLocalTransform(c, 0, 0.955, 0), [0.95, 0.93, 0.88]),
    builder.addCylinder(galv, 0.085, 0.085, 0.012, 0, 0.006, 0, {
      seg: 4,
      rot: [0, PI / 4, 0],
    }),
    builder.addBox(galv, 0.17, 0.012, 0.17, 0, 0.006, 0, {
      r: 0.004,
    }));
  for (let u of [-1, 1])
    for (let h of [-1, 1])
      builder.addCylinder(galv, 0.011, 0.011, 0.012, u * 0.066, 0.017, h * 0.066, {
        seg: 6,
      });
  return (
    builder.addCylinder(yellowPaint, radius + 0.006, radius + 0.006, 0.02, 0, 0.022, 0, {
      seg: 14,
      open: !0,
      col: [0.5, 0.48, 0.42],
    }),
    finishPropGroup(builder.toGroup(), "bollard_post", propSize("bollard_post"), [
      {
        min: [-0.085, 0, -0.085],
        max: [0.085, 1, 0.085],
        surface: "metal",
      },
    ])
  );
}
var SIGN_TEXTURES = ["hazard_general", "no_entry", "hazard_voltage", "berth4", "arrow", "hazard_flammable"],
  SIGN_LABELS = ["仅限授权人员", "禁止行人通行", "请穿反光服并佩戴安全帽", "自动作业车辆", "请勿靠近"];
function createSignPost(ctx, options = {}) {
  let builder = new PropMeshBuilder(ctx),
    seed = options.seed | 0,
    galv = builder.material("steel_galv"),
    aluminium = builder.material("aluminium"),
    whitePaint = builder.material("paint_white"),
    yellowPaint = builder.material("paint_yellow"),
    signKind = SIGN_TEXTURES.includes(options.sign) ? options.sign : SIGN_TEXTURES[seed % SIGN_TEXTURES.length];
  (builder.addBox(builder.material("concrete"), 0.3, 0.07, 0.3, 0, 0.03, 0, {
    r: 0.015,
  }),
    builder.addBox(galv, 0.05, 2.38, 0.05, 0, 1.2, 0, {
      r: 0.006,
    }),
    builder.addBox(galv, 0.058, 0.012, 0.058, 0, 2.395, 0, {
      r: 0.004,
    }),
    builder.addBox(galv, 0.13, 0.012, 0.13, 0, 0.07, 0, {
      r: 0.003,
    }));
  let leanAngle = ((seed % 5) - 2) * 0.006;
  (builder.pushTransform(composeLocalMatrix(0, 0, 0, [0, 0, leanAngle])),
    builder.addBox(aluminium, 0.6, 0.6, 0.004, 0, 2.02, 0.031, {
      r: 0.0015,
    }),
    builder.addBox(signKind.startsWith("hazard") ? yellowPaint : whitePaint, 0.58, 0.58, 0.002, 0, 2.02, 0.034, {
      r: 8e-4,
    }),
    builder.addDecal(getDecalMaterial(ctx, signKind), 0.5, 0, 2.02, 0.0362, null, 0.5),
    builder.addBox(aluminium, 0.6, 0.22, 0.004, 0, 1.56, 0.031, {
      r: 0.0015,
    }),
    builder.addBox(whitePaint, 0.58, 0.2, 0.002, 0, 1.56, 0.034, {
      r: 8e-4,
    }),
    builder.addDecal(
      getLabelMaterial(ctx, options.text || SIGN_LABELS[seed % SIGN_LABELS.length], {
        color: "black",
        font: "sans",
        distress: 0.15,
      }),
      0.07,
      0,
      1.56,
      0.0362,
      null,
      0.52,
    ));
  for (let u of [1.85, 2.2, 1.56])
    (builder.addBox(galv, 0.5, 0.03, 0.012, 0, u, 0.024, {
      r: 0,
    }),
      builder.addBox(galv, 0.09, 0.04, 0.07, 0, u, -0.002, {
        r: 0.004,
      }));
  for (let [u, h] of [
    [-0.26, 2.28],
    [0.26, 2.28],
    [-0.26, 1.76],
    [0.26, 1.76],
  ])
    builder.addCylinder(galv, 0.008, 0.008, 0.004, u, h, 0.0365, {
      seg: 6,
      rot: [PI / 2, 0, 0],
    });
  return (
    builder.popTransform(),
    finishPropGroup(builder.toGroup(), "sign_post", propSize("sign_post"), [
      {
        min: [-0.03, 0, -0.03],
        max: [0.03, 2.4, 0.03],
        surface: "metal",
      },
      {
        min: [-0.3, 1.44, 0.02],
        max: [0.3, 2.33, 0.04],
        surface: "metal",
        bulletOnly: !0,
      },
    ])
  );
}
function createFloodlightStand(ctx, options = {}) {
  let builder = new PropMeshBuilder(ctx),
    seed = options.seed | 0,
    random = createSeedRandom(seed + 3),
    yellowPaint = builder.material("paint_yellow"),
    darkSteel = builder.material("steel_dark"),
    aluminium = builder.material("aluminium"),
    rubber = builder.material("rubber"),
    emissive = ctx.mats.emissive(16773596, options.on === !1 ? 0.02 : 10);
  (builder.addCylinder(aluminium, 0.021, 0.021, 1.1, 0, 0.75, 0, {
    seg: 8,
    open: !0,
  }),
    builder.addCylinder(aluminium, 0.016, 0.016, 0.9, 0, 1.6, 0, {
      seg: 8,
      open: !0,
    }),
    builder.addCylinder(darkSteel, 0.03, 0.03, 0.06, 0, 1.3, 0, {
      seg: 8,
    }),
    builder.addBar(darkSteel, [0.03, 1.3, 0], [0.085, 1.3, 0], 0.008, {
      caps: !0,
    }),
    builder.addBox(darkSteel, 0.02, 0.03, 0.05, 0.09, 1.3, 0, {
      r: 0.005,
    }),
    builder.addCylinder(darkSteel, 0.032, 0.032, 0.07, 0, 0.82, 0, {
      seg: 8,
    }),
    builder.addCylinder(darkSteel, 0.03, 0.03, 0.05, 0, 0.36, 0, {
      seg: 8,
    }));
  for (let d = 0; d < 3; d++) {
    let v = (d * PI * 2) / 3 + 0.5,
      g = Math.cos(v),
      x = Math.sin(v);
    (builder.addBar(aluminium, [g * 0.035, 0.82, x * 0.035], [g * 0.5, 0.025, x * 0.5], 0.013, {
      seg: 6,
    }),
      builder.addBar(aluminium, [g * 0.03, 0.36, x * 0.03], [g * 0.3, 0.37, x * 0.3], 0.008, {
        seg: 5,
      }),
      builder.addGeometry(rubber, applyLocalTransform(buildSphere(0.028, 8, 5), g * 0.5, 0.02, x * 0.5)));
  }
  builder.addBox(darkSteel, 0.05, 0.04, 0.72, 0, 2.03, 0, {
    r: 0.008,
  });
  for (let d of [-1, 1]) {
    (builder.pushTransform(composeLocalMatrix(0.03, 2.03, d * 0.2, [0, d * -0.12, 0])),
      builder.pushTransform(composeLocalMatrix(0, 0, 0, [0, 0, -0.22])),
      builder.addBox(yellowPaint, 0.075, 0.24, 0.32, 0.06, 0.02, 0, {
        r: 0.012,
      }),
      builder.addGeometry(emissive, applyLocalTransform(buildPlane(0.28, 0.2), 0.0985, 0.02, 0, [0, PI / 2, 0]), null, !0),
      builder.addBox(darkSteel, 0.012, 0.25, 0.012, 0.1, 0.02, 0.157, {
        r: 0,
      }),
      builder.addBox(darkSteel, 0.012, 0.25, 0.012, 0.1, 0.02, -0.157, {
        r: 0,
      }),
      builder.addBox(darkSteel, 0.012, 0.012, 0.33, 0.1, 0.143, 0, {
        r: 0,
      }),
      builder.addBox(darkSteel, 0.012, 0.012, 0.33, 0.1, -0.103, 0, {
        r: 0,
      }));
    for (let v = -3; v <= 3; v++) builder.addGeometry(darkSteel, applyLocalTransform(boxGeometryWorldUv(0.035, 0.2, 0.006), 0.008, 0.02, v * 0.043));
    (builder.addTube(
      yellowPaint,
      [
        [0.05, 0.14, -0.1],
        [0.05, 0.2, -0.06],
        [0.05, 0.2, 0.06],
        [0.05, 0.14, 0.1],
      ],
      0.008,
      {
        seg: 5,
      },
    ),
      builder.popTransform(),
      builder.popTransform());
  }
  let u = random() * PI * 2,
    h = Math.cos(u),
    f = Math.sin(u);
  (builder.addTube(
    rubber,
    [
      [0, 2, 0.03],
      [-0.03, 1.7, 0.04],
      [0.035, 1.25, 0.02],
      [-0.03, 0.9, 0.03],
      [0.05, 0.5, 0.06],
      [0.12, 0.08, 0.1],
      [0.25, 0.012, 0.16],
      [0.3 + h * 0.3, 0.012, 0.2 + f * 0.3],
      [0.2 + h * 0.75 - f * 0.2, 0.012, 0.1 + f * 0.75 + h * 0.2],
      [h * 1.2, 0.012, f * 1.2],
    ],
    0.011,
    {
      seg: 5,
    },
  ),
    builder.addBox(yellowPaint, 0.09, 0.05, 0.06, h * 1.24, 0.026, f * 1.24, {
      r: 0.01,
      rot: [0, -u, 0],
    }));
  let p = builder.toGroup();
  return (
    (p.userData.lamps = [
      {
        pos: [0.14, 2.03, 0],
        dir: [0.976, -0.218, 0],
        color: 16773596,
      },
    ]),
    finishPropGroup(p, "floodlight_stand", propSize("floodlight_stand"), [
      {
        min: [-0.12, 0, -0.12],
        max: [0.12, 2.2, 0.12],
        surface: "metal",
      },
    ])
  );
}
var propSize = (name) => PROP_SIZES[name].slice(0, 3),
  PI = Math.PI;
function createMetalStairs(ctx, options = {}) {
  let builder = new PropMeshBuilder(ctx),
    diamondPlate = builder.material("diamond_plate"),
    darkSteel = builder.material("steel_dark"),
    yellowPaint = builder.material("paint_yellow"),
    galv = builder.material("steel_galv"),
    stepCount = 12,
    rise = 0.2,
    treadDepth = 0.2,
    startX = -1.5,
    stringerY = 0.5,
    topX = startX + stepCount * treadDepth,
    colliders = [];
  for (let g = 0; g < stepCount; g++) {
    let x = (g + 1) * rise,
      y = startX + g * treadDepth;
    (builder.addBox(diamondPlate, 0.25, 0.03, 0.9, y + 0.125, x - 0.015, 0, {
      r: 0.005,
    }),
      builder.addBox(yellowPaint, 0.035, 0.034, 0.9, y + 0.016, x - 0.015, 0, {
        r: 0.006,
      }));
    for (let b of [-1, 1])
      builder.addBox(darkSteel, 0.2, 0.05, 0.01, y + 0.13, x - 0.05, b * 0.452, {
        r: 0,
      });
    colliders.push({
      min: [y, 0, -stringerY],
      max: [y + treadDepth, x, stringerY],
      surface: "metal",
    });
  }
  for (let g of [-1, 1]) {
    (builder.addBeam(darkSteel, [startX + 0.07, 0.13, g * 0.465], [topX + 0.04, 2.5, g * 0.465], 0.24, 0.014, {
      r: 0.004,
    }),
      builder.addBox(galv, 0.3, 0.012, 0.12, startX + 0.06, 0.006, g * 0.465, {
        r: 0,
      }));
    for (let x of [-0.08, 0.1])
      builder.addCylinder(galv, 0.012, 0.012, 0.02, startX + 0.06 + x, 0.02, g * 0.5, {
        seg: 6,
      });
  }
  let d = (stepCount + 1) * rise;
  (builder.addBox(diamondPlate, 0.64, 0.035, 0.96, topX + 0.3, d - 0.0175, 0, {
    r: 0.005,
  }),
    builder.addBox(yellowPaint, 0.035, 0.038, 0.96, topX + 0.016, d - 0.0175, 0, {
      r: 0.006,
    }));
  for (let g of [-1, 1])
    builder.addBox(darkSteel, 0.66, 0.16, 0.06, topX + 0.3, d - 0.115, g * 0.47, {
      r: 0.008,
    });
  (builder.addBox(darkSteel, 0.06, 0.16, 0.96, 1.47, d - 0.115, 0, {
    r: 0.008,
  }),
    builder.addBox(darkSteel, 0.06, 0.12, 0.9, topX + 0.02, d - 0.1, 0, {
      r: 0.008,
    }));
  for (let g of [-1, 1])
    (builder.addBox(darkSteel, 0.08, d - 0.19, 0.08, 1.44, (d - 0.19) / 2, g * 0.45, {
      r: 0.008,
    }),
      builder.addBox(galv, 0.18, 0.012, 0.18, 1.44, 0.006, g * 0.45, {
        r: 0,
      }),
      builder.addBeam(darkSteel, [1.44, 1.5, g * 0.45], [topX + 0.1, d - 0.2, g * 0.45], 0.05, 0.05, {
        r: 0.006,
      }));
  (builder.addBeam(darkSteel, [1.44, 0.15, -0.42], [1.44, 2.2, 0.42], 0.045, 0.008, {
    r: 0,
  }),
    builder.addBeam(darkSteel, [1.44, 0.15, 0.42], [1.44, 2.2, -0.42], 0.045, 0.008, {
      r: 0,
    }),
    builder.addBox(darkSteel, 0.06, 0.06, 0.82, 1.44, 1.2, 0, {
      r: 0.006,
    }),
    colliders.push({
      min: [topX, d - 0.2, -stringerY],
      max: [1.5, d, stringerY],
      surface: "metal",
    }));
  for (let g of [-1, 1])
    colliders.push({
      min: [1.4, 0, g * 0.45 - 0.04],
      max: [1.48, d - 0.2, g * 0.45 + 0.04],
      surface: "metal",
    });
  let v = (g) => ((g - startX) / treadDepth) * rise + rise;
  for (let g of [-1, 1]) {
    let x = g * 0.485,
      y = [
        [startX + 0.1, v(startX + 0.1)],
        [startX + 0.9, v(startX + 0.9) - 0.1],
        [startX + 1.7, v(startX + 1.7) - 0.1],
        [topX + 0.03, d],
        [1.47, d],
      ];
    for (let [b, m] of y)
      (builder.addBar(yellowPaint, [b, m - 0.12, x], [b, m + 1, x], 0.019, {
        seg: 7,
      }),
        builder.addBox(darkSteel, 0.07, 0.1, 0.012, b, m - 0.1, x - g * 0.012, {
          r: 0,
        }));
    for (let b of [1, 0.52]) {
      let m = b === 1 ? 0.021 : 0.016;
      (builder.addBar(yellowPaint, [y[0][0], y[0][1] + b, x], [y[3][0], y[3][1] + b, x], m, {
        seg: 7,
      }),
        builder.addBar(yellowPaint, [y[3][0], y[3][1] + b, x], [y[4][0], y[4][1] + b, x], m, {
          seg: 7,
        }),
        builder.addGeometry(yellowPaint, applyLocalTransform(buildSphere(m * 1.05, 7, 5), y[3][0], y[3][1] + b, x)),
        builder.addGeometry(yellowPaint, applyLocalTransform(buildSphere(m * 1.05, 7, 5), y[0][0], y[0][1] + b, x)),
        builder.addGeometry(yellowPaint, applyLocalTransform(buildSphere(m * 1.05, 7, 5), y[4][0], y[4][1] + b, x)));
    }
    (builder.addBox(darkSteel, 0.6, 0.1, 0.008, topX + 0.3, d + 0.05, g * 0.476, {
      r: 0,
    }),
      colliders.push({
        min: [topX, d, x - 0.03],
        max: [1.5, d + 1.02, x + 0.03],
        surface: "metal",
      }));
  }
  return finishPropGroup(builder.toGroup(), "stairs_metal", propSize("stairs_metal"), colliders);
}
function createCatwalk(ctx, options = {}) {
  let builder = new PropMeshBuilder(ctx),
    darkSteel = builder.material("steel_dark"),
    yellowPaint = builder.material("paint_yellow"),
    galv = builder.material("steel_galv"),
    railMode = options.rails || "both",
    railSides = railMode === "both" ? [-1, 1] : railMode === "left" ? [-1] : railMode === "right" ? [1] : [],
    deckY = 0.05;
  for (let u = -0.51; u <= 0.511; u += 0.034) builder.addGeometry(galv, applyLocalTransform(boxGeometryWorldUv(2.98, 0.03, 0.004), 0, deckY - 0.015, u));
  for (let u = -1.45; u <= 1.451; u += 0.1) builder.addGeometry(galv, applyLocalTransform(boxGeometryWorldUv(0.006, 0.006, 1.04), u, deckY - 0.004, 0));
  for (let u of [-1, 1])
    (builder.addGeometry(galv, applyLocalTransform(boxGeometryWorldUv(2.99, 0.032, 0.005), 0, deckY - 0.016, u * 0.525)),
      builder.addGeometry(galv, applyLocalTransform(boxGeometryWorldUv(0.005, 0.032, 1.05), u * 1.493, deckY - 0.016, 0)));
  for (let u of [-1, 1])
    builder.addBox(darkSteel, 3, 0.18, 0.06, 0, deckY - 0.09, u * 0.565, {
      r: 0.008,
    });
  for (let u of [-1.45, -0.5, 0.5, 1.45])
    builder.addBox(darkSteel, 0.05, 0.1, 1.08, u, deckY - 0.085, 0, {
      r: 0.006,
    });
  let colliders = [
    {
      min: [-1.5, deckY - 0.08, -0.6],
      max: [1.5, deckY, 0.6],
      surface: "metal",
    },
  ];
  for (let u of railSides) {
    let h = u * 0.565;
    builder.addBox(darkSteel, 3, 0.1, 0.008, 0, deckY + 0.05, u * 0.535, {
      r: 0,
    });
    for (let f of [-1.42, 0, 1.42])
      (builder.addBox(yellowPaint, 0.045, 1.07, 0.045, f, deckY + 0.52, h, {
        r: 0.006,
      }),
        builder.addBox(darkSteel, 0.09, 0.012, 0.09, f, deckY + 0.006, h, {
          r: 0,
        }));
    (builder.addBar(yellowPaint, [-1.5, deckY + 1.05, h], [1.5, deckY + 1.05, h], 0.021, {
      seg: 7,
      caps: !0,
    }),
      builder.addBar(yellowPaint, [-1.5, deckY + 0.55, h], [1.5, deckY + 0.55, h], 0.016, {
        seg: 6,
        caps: !0,
      }),
      colliders.push({
        min: [-1.5, deckY, h - 0.035],
        max: [1.5, deckY + 1.05, h + 0.035],
        surface: "metal",
      }));
  }
  return finishPropGroup(builder.toGroup(), "catwalk", propSize("catwalk"), colliders);
}
function buildPalletDeck(builder, materials, offsetX, offsetY, offsetZ) {
  for (let o = -2; o <= 2; o++)
    builder.addGeometry(materials, applyLocalTransform(boxGeometryWorldUv(0.14 + (o === 0 ? 0.02 : 0), 0.022, 1), offsetX + o * 0.2525, offsetY + 0.133, offsetZ));
  for (let o of [-1, 0, 1]) builder.addGeometry(materials, applyLocalTransform(boxGeometryWorldUv(1.15, 0.022, 0.1), offsetX, offsetY + 0.111, offsetZ + o * 0.45));
  for (let o of [-1, 0, 1])
    for (let r of [-1, 0, 1])
      builder.addGeometry(materials, applyLocalTransform(boxGeometryWorldUv(0.14, 0.078, 0.1), offsetX + r * 0.505, offsetY + 0.061, offsetZ + o * 0.45));
  for (let o of [-1, 0, 1]) builder.addGeometry(materials, applyLocalTransform(boxGeometryWorldUv(1.15, 0.022, 0.1), offsetX, offsetY + 0.011, offsetZ + o * 0.45));
}
function fillShelfUnit(builder, materials, fillType, offsetX, offsetY, offsetZ, random) {
  buildPalletDeck(builder, materials.wood, offsetX, offsetY, offsetZ);
  let a = offsetY + 0.144;
  if (fillType === "cartons") {
    let l = 2 + Math.floor(random() * 2),
      c = 0.36;
    for (let u = 0; u < l; u++)
      for (let h of [-1, 1])
        for (let f of [-1, 1])
          (u === l - 1 && random() < 0.25) ||
            (builder.addBox(
              materials.card,
              0.53,
              c - 0.006,
              0.46,
              offsetX + h * 0.272 + (random() - 0.5) * 0.02,
              a + c * (u + 0.5),
              offsetZ + f * 0.237 + (random() - 0.5) * 0.02,
              {
                r: 0.008,
                rot: [0, (random() - 0.5) * 0.05, 0],
              },
            ),
            builder.addGeometry(
              materials.tape,
              applyLocalTransform(boxGeometryWorldUv(0.535, 0.002, 0.05), offsetX + h * 0.272, a + c * (u + 1) - 0.004, offsetZ + f * 0.237),
            ));
    for (let u of [-0.3, 0.3])
      (builder.addGeometry(materials.poly, applyLocalTransform(boxGeometryWorldUv(0.016, l * c + 0.004, 0.002), offsetX + u, a + (l * c) / 2, offsetZ + 0.475)),
        builder.addGeometry(materials.poly, applyLocalTransform(boxGeometryWorldUv(0.016, l * c + 0.004, 0.002), offsetX + u, a + (l * c) / 2, offsetZ - 0.475)));
  } else if (fillType === "wrapped") {
    let l = 0.9 + random() * 0.25;
    (builder.addBox(materials.card, 1.08, l, 0.92, offsetX, a + l / 2, offsetZ, {
      r: 0.012,
    }),
      builder.addBox(materials.wrap, 1.1, l + 0.012, 0.94, offsetX, a + l / 2 + 0.002, offsetZ, {
        r: 0.03,
      }));
    for (let c of [-1, 1])
      for (let u of [-1, 1])
        builder.addBox(materials.card, 0.05, l * 0.96, 0.05, offsetX + c * 0.535, a + l / 2, offsetZ + u * 0.455, {
          r: 0.004,
        });
    builder.addDecal(
      getLabelMaterial(builder.ctx, "批次 " + (1e3 + Math.floor(random() * 8999)), {
        color: "black",
        font: "sans",
        distress: 0.1,
      }),
      0.06,
      offsetX + 0.2,
      a + l * 0.7,
      offsetZ + 0.474,
      null,
      0.3,
    );
  } else if (fillType === "drums") {
    for (let l of [-1, 1])
      for (let c of [-1, 1]) {
        let u = offsetX + l * 0.285,
          h = offsetZ + c * 0.24,
          f = random() < 0.3 ? materials.drum2 : materials.drum;
        builder.addCylinder(f, 0.225, 0.225, 0.86, u, a + 0.43, h, {
          seg: 14,
          open: !0,
        });
        for (let p of [0.29, 0.58])
          builder.addCylinder(f, 0.233, 0.233, 0.022, u, a + p, h, {
            seg: 14,
            open: !0,
          });
        (builder.addCylinder(f, 0.232, 0.232, 0.02, u, a + 0.85, h, {
          seg: 14,
          open: !0,
        }),
          builder.addCylinder(f, 0.232, 0.232, 0.02, u, a + 0.01, h, {
            seg: 14,
            open: !0,
          }),
          builder.addGeometry(materials.dark, applyLocalTransform(buildRoundedRectCap(0.44, 0.44, 4), u, a + 0.845, h, [-PI / 2, 0, 0])),
          builder.addCylinder(materials.dark, 0.03, 0.03, 0.02, u + 0.13, a + 0.855, h, {
            seg: 6,
          }));
      }
    (builder.addGeometry(materials.poly, applyLocalTransform(boxGeometryWorldUv(1.04, 0.03, 0.002), offsetX, a + 0.6, offsetZ + 0.468)),
      builder.addGeometry(materials.poly, applyLocalTransform(boxGeometryWorldUv(1.04, 0.03, 0.002), offsetX, a + 0.6, offsetZ - 0.468)));
  } else if (fillType === "pallets") {
    let l = 2 + Math.floor(random() * 4);
    for (let c = 0; c < l; c++)
      buildPalletDeck(builder, materials.wood, offsetX + (random() - 0.5) * 0.04, a + c * 0.146, offsetZ + (random() - 0.5) * 0.04);
  }
}
function createShelfRack(ctx, options = {}) {
  let builder = new PropMeshBuilder(ctx),
    seed = options.seed | 0,
    random = createSeedRandom(seed + 21),
    bluePaint = builder.material("paint_blue", {
      vertexColors: !0,
    }),
    orangePaint = builder.material("paint_orange"),
    galv = builder.material("steel_galv"),
    materials = {
      wood: builder.material("wood_pallet"),
      card: builder.material("cardboard"),
      tape: builder.material("polymer_tan"),
      poly: builder.material("polymer_black"),
      wrap: builder.material("glass_dirty"),
      drum: builder.material("plastic_blue"),
      drum2: builder.material("paint_red"),
      dark: builder.material("steel_dark"),
    },
    rackHeight = 4.2,
    rackHalfWidth = 1.305,
    rackHalfDepth = 0.5,
    darkColor = [0.04, 0.04, 0.05];
  for (let v of [-1, 1]) {
    for (let x of [-1, 1]) {
      (builder.addBox(bluePaint, 0.09, rackHeight, 0.07, v * rackHalfWidth, rackHeight / 2, x * rackHalfDepth, {
        r: 0.008,
        col: (y, b) => {
          let m = 0.7 + 0.3 * smoothstepRange(0, 0.5, b);
          return [m, m, m];
        },
      }),
        builder.addBox(galv, 0.14, 0.01, 0.12, v * rackHalfWidth, 0.005, x * rackHalfDepth, {
          r: 0,
        }));
      for (let y of [-0.05, 0.05])
        builder.addCylinder(galv, 0.01, 0.01, 0.02, v * rackHalfWidth + y, 0.016, x * rackHalfDepth, {
          seg: 6,
        });
      for (let y = 0.12; y < rackHeight - 0.05; y += 0.1)
        for (let b of [-0.022, 0.022])
          builder.addGeometry(bluePaint, applyLocalTransform(buildPlane(0.014, 0.034), v * rackHalfWidth + b, y, x * (rackHalfDepth + 0.0356), [0, x > 0 ? 0 : PI, 0]), darkColor);
    }
    let g = [0.2, 1.1, 2, 2.9, 3.8];
    for (let x = 0; x < g.length; x++)
      (builder.addBox(bluePaint, 0.03, 0.03, 2 * rackHalfDepth - 0.07, v * rackHalfWidth, g[x], 0, {
        r: 0,
      }),
        x < g.length - 1 &&
          builder.addBeam(
            bluePaint,
            [v * rackHalfWidth, g[x], x % 2 ? rackHalfDepth - 0.04 : -rackHalfDepth + 0.04],
            [v * rackHalfWidth, g[x + 1], x % 2 ? -rackHalfDepth + 0.04 : rackHalfDepth - 0.04],
            0.03,
            0.03,
            {
              r: 0,
            },
          ));
    builder.addBox(builder.material("paint_yellow"), 0.14, 0.4, 0.02, v * rackHalfWidth, 0.2, rackHalfDepth + 0.06, {
      r: 0.006,
    });
  }
  let shelfHeights = [1.45, 2.86];
  for (let v of shelfHeights) {
    for (let g of [-1, 1]) {
      builder.addBox(orangePaint, 2 * rackHalfWidth - 0.09, 0.12, 0.05, 0, v, g * (rackHalfDepth + 0.01), {
        r: 0.008,
      });
      for (let x of [-1, 1])
        builder.addBox(orangePaint, 0.012, 0.2, 0.065, x * (rackHalfWidth - 0.051), v - 0.02, g * (rackHalfDepth + 0.005), {
          r: 0,
        });
    }
    for (let g of [-0.85, 0, 0.85]) builder.addGeometry(galv, applyLocalTransform(boxGeometryWorldUv(0.04, 0.025, 2 * rackHalfDepth), g, v + 0.045, 0));
    for (let g = -0.45; g <= 0.451; g += 0.1)
      builder.addGeometry(galv, applyLocalTransform(boxGeometryWorldUv(2 * rackHalfWidth - 0.1, 0.005, 0.005), 0, v + 0.062, g));
    for (let g = -1.2; g <= 1.201; g += 0.2)
      builder.addGeometry(galv, applyLocalTransform(boxGeometryWorldUv(0.005, 0.005, 2 * rackHalfDepth + 0.04), g, v + 0.066, 0));
  }
  (builder.addDecal(
    getLabelMaterial(ctx, "货位 " + String.fromCharCode(65 + (seed % 6)) + "-" + (10 + (seed % 40)), {
      color: "black",
      font: "sans",
      distress: 0.1,
    }),
    0.07,
    0,
    shelfHeights[0],
    rackHalfDepth + 0.0365,
    null,
    0.34,
  ),
    builder.addDecal(
      getLabelMaterial(ctx, "每层限重2000千克", {
        color: "black",
        font: "sans",
        distress: 0.1,
      }),
      0.045,
      0.6,
      shelfHeights[1],
      rackHalfDepth + 0.0365,
      null,
      0.5,
    ));
  let d = ["cartons", "wrapped", "drums", "cartons", "wrapped", "pallets", "none"];
  return (
    [0, shelfHeights[0] + 0.068, shelfHeights[1] + 0.068].forEach((v, g) => {
      for (let x of [-1, 1]) {
        let y = d[Math.floor(random() * d.length)];
        (g === 2 && y === "drums" && (y = "wrapped"),
          y !== "none" && fillShelfUnit(builder, materials, y, x * 0.615 + (random() - 0.5) * 0.03, v, (random() - 0.5) * 0.05, random));
      }
    }),
    finishPropGroup(builder.toGroup(), "shelf_rack", propSize("shelf_rack"), [
      {
        min: [-1.35, 0, -0.55],
        max: [1.35, 4.2, 0.55],
        surface: "metal",
      },
    ])
  );
}
function createReeferUnit(ctx, options = {}) {
  let builder = new PropMeshBuilder(ctx),
    seed = options.seed | 0,
    noiseSeed = seed * 2.3,
    whitePaint = builder.material("paint_white", {
      vertexColors: !0,
    }),
    darkSteel = builder.material("steel_dark"),
    galv = builder.material("steel_galv"),
    greyPaint = builder.material("paint_grey"),
    brass = builder.material("brass"),
    rubber = builder.material("rubber"),
    aluminium = builder.material("aluminium"),
    tint = (g, x, y) => {
      let b = (0.86 + 0.18 * valueNoise2D(y * 2 + noiseSeed, x * 2)) * (0.62 + 0.38 * smoothstepRange(0, 0.6, x));
      return [b, b * 0.985, b * 0.955];
    };
  builder.defaultColors.set(whitePaint, tint);
  let p = [0.05, 0.05, 0.055];
  options.flip || builder.pushTransform(composeLocalMatrix(0, 0, 0, [0, PI, 0]));
  let d = 0.13;
  builder.addBox(whitePaint, 0.38, 2.3, 2.3, -0.06, 1.15, 0, {
    r: 0.012,
  });
  for (let g of [-1, 1])
    builder.addBox(whitePaint, 0.12, 2.3, 0.09, 0.19, 1.15, g * 1.105, {
      r: 0.012,
    });
  (builder.addBox(whitePaint, 0.12, 0.09, 2.12, 0.19, 2.255, 0, {
    r: 0.012,
  }),
    builder.addBox(whitePaint, 0.12, 0.1, 2.12, 0.19, 0.05, 0, {
      r: 0.012,
    }),
    builder.addBox(whitePaint, 0.1, 0.06, 2.12, 0.18, 1.42, 0, {
      r: 0.01,
    }),
    builder.addBox(whitePaint, 0.1, 0.06, 2.12, 0.18, 0.9, 0, {
      r: 0.01,
    }));
  for (let g of [0.3, 0.9, 1.5, 2.1])
    for (let x of [-1, 1])
      builder.addCylinder(galv, 0.014, 0.014, 0.012, 0.255, g, x * 1.105, {
        seg: 6,
        rot: [0, 0, PI / 2],
      });
  for (let g of [-0.8, -0.3, 0.3, 0.8])
    for (let x of [0.05, 2.255])
      builder.addCylinder(galv, 0.014, 0.014, 0.012, 0.255, x, g, {
        seg: 6,
        rot: [0, 0, PI / 2],
      });
  for (let g of [-1, 1]) {
    let x = g * 0.53,
      y = 1.83;
    (builder.addGeometry(whitePaint, applyLocalTransform(buildRoundedRectCap(0.66, 0.66, 6), d + 0.004, y, x, [0, PI / 2, 0]), p),
      builder.addCylinder(whitePaint, 0.335, 0.345, 0.1, d + 0.05, y, x, {
        seg: 20,
        open: !0,
        rot: [0, 0, PI / 2],
      }),
      builder.addCylinder(whitePaint, 0.36, 0.36, 0.014, d + 0.006, y, x, {
        seg: 20,
        open: !0,
        rot: [0, 0, PI / 2],
      }));
    for (let b = 0; b < 3; b++)
      builder.addGeometry(darkSteel, applyLocalTransform(boxGeometryWorldUv(0.012, 0.6, 0.12), d + 0.04, y, x, [(b * PI) / 3 + g * 0.4, 0.5, 0]));
    builder.addCylinder(darkSteel, 0.07, 0.07, 0.06, d + 0.05, y, x, {
      seg: 10,
      rot: [0, 0, PI / 2],
    });
    for (let b = 0; b < 8; b++) {
      let m = (b * PI) / 4;
      builder.addGeometry(galv, applyLocalTransform(boxGeometryWorldUv(0.005, 0.66, 0.005), d + 0.098, y, x, [m, 0, 0]));
    }
    for (let b of [0.12, 0.22, 0.32])
      builder.addCylinder(galv, b, b, 0.006, d + 0.1, y, x, {
        seg: 20,
        open: !0,
        rot: [0, 0, PI / 2],
      });
  }
  builder.addDecal(
    getLabelMaterial(ctx, "海岳船用制冷", {
      color: "black",
      font: "sans",
      distress: 0.2,
    }),
    0.05,
    0.2505,
    2.255,
    0,
    [0, PI / 2, 0],
    1.2,
  );
  for (let g of [-1, 1]) {
    builder.addGeometry(whitePaint, applyLocalTransform(buildPlane(0.98, 0.44), d + 0.004, 1.16, g * 0.53, [0, PI / 2, 0]), p);
    for (let x = 0; x < 9; x++)
      builder.addBox(whitePaint, 0.06, 0.006, 0.98, d + 0.035, 0.965 + x * 0.049, g * 0.53, {
        r: 0,
        rot: [0, 0, -0.75],
      });
    builder.addBox(whitePaint, 0.05, 0.46, 0.03, d + 0.03, 1.16, g * 0.53, {
      r: 0.005,
    });
  }
  (builder.addGeometry(whitePaint, applyLocalTransform(buildPlane(1, 0.76), d + 0.004, 0.49, -0.53, [0, PI / 2, 0]), p),
    builder.addCylinder(darkSteel, 0.15, 0.15, 0.46, d + 0.1, 0.36, -0.58, {
      seg: 14,
      open: !0,
      rot: [PI / 2, 0, 0],
    }));
  for (let g of [-1, 1]) {
    let x = buildSphere(0.15, 14, 6);
    (x.scale(1, 1, 0.45), builder.addGeometry(darkSteel, applyLocalTransform(x, d + 0.1, 0.36, -0.58 + g * 0.23)));
  }
  (builder.addBox(darkSteel, 0.26, 0.03, 0.5, d + 0.1, 0.19, -0.58, {
    r: 0.006,
  }),
    builder.addCylinder(aluminium, 0.07, 0.07, 0.4, d + 0.07, 0.5, -0.17, {
      seg: 10,
    }),
    builder.addTube(
      brass,
      [
        [d + 0.1, 0.5, -0.5],
        [d + 0.1, 0.68, -0.5],
        [d + 0.08, 0.78, -0.4],
        [d + 0.08, 0.8, -0.2],
        [d + 0.07, 0.72, -0.17],
      ],
      0.012,
      {
        seg: 6,
      },
    ),
    builder.addTube(
      brass,
      [
        [d + 0.12, 0.42, -0.36],
        [d + 0.14, 0.6, -0.33],
        [d + 0.1, 0.84, -0.34],
        [d + 0.06, 0.88, -0.6],
        [d + 0.03, 0.88, -0.9],
      ],
      0.009,
      {
        seg: 6,
      },
    ),
    builder.addTube(
      brass,
      [
        [d + 0.1, 0.36, -0.82],
        [d + 0.1, 0.36, -0.93],
        [d + 0.06, 0.6, -0.96],
        [d + 0.04, 0.86, -0.96],
      ],
      0.012,
      {
        seg: 6,
      },
    ),
    builder.addBox(builder.material("paint_red"), 0.04, 0.05, 0.05, d + 0.12, 0.6, -0.33, {
      r: 0.008,
    }));
  let v = 0.55;
  (builder.addBox(greyPaint, 0.11, 0.56, 0.74, d + 0.055, 0.5, v, {
    r: 0.012,
  }),
    builder.addBox(greyPaint, 0.012, 0.5, 0.68, d + 0.114, 0.5, v, {
      r: 0.004,
    }),
    builder.addGeometry(darkSteel, applyLocalTransform(buildPlane(0.26, 0.11), d + 0.1215, 0.66, v - 0.1, [0, PI / 2, 0])),
    builder.addGeometry(
      ctx.mats.emissive(16757850, 2.4),
      applyLocalTransform(buildPlane(0.15, 0.05), d + 0.122, 0.665, v - 0.06, [0, PI / 2, 0]),
      null,
      !0,
    ),
    builder.addGeometry(
      ctx.mats.emissive(5832570, 3),
      applyLocalTransform(buildPlane(0.014, 0.014), d + 0.122, 0.66, v - 0.2, [0, PI / 2, 0]),
      null,
      !0,
    ));
  for (let g = 0; g < 4; g++)
    for (let x = 0; x < 2; x++)
      builder.addBox(darkSteel, 0.008, 0.03, 0.03, d + 0.122, 0.5 - x * 0.045, v - 0.04 - g * 0.045, {
        r: 0.003,
      });
  return (
    builder.addBox(builder.material("paint_red"), 0.03, 0.09, 0.03, d + 0.13, 0.42, v + 0.22, {
      r: 0.006,
    }),
    builder.addCylinder(galv, 0.012, 0.012, 0.1, d + 0.124, 0.5, v + 0.325, {
      seg: 6,
    }),
    builder.addDecal(getDecalMaterial(ctx, "hazard_voltage"), 0.11, d + 0.1215, 0.64, v + 0.2, [0, PI / 2, 0]),
    builder.addTube(
      rubber,
      [
        [d + 0.06, 0.78, v + 0.2],
        [d + 0.06, 0.95, v + 0.25],
        [d + 0.05, 1.4, v + 0.5],
        [d + 0.05, 1.5, v - 0],
      ],
      0.012,
      {
        seg: 5,
      },
    ),
    builder.addTube(
      rubber,
      [
        [d + 0.06, 0.78, v - 0.2],
        [d + 0.06, 0.92, v - 0.3],
        [d + 0.05, 0.93, -0.1],
      ],
      0.01,
      {
        seg: 5,
      },
    ),
    builder.addCylinder(galv, 0.022, 0.022, 0.04, d + 0.06, 0.2, v + 0.2, {
      seg: 8,
    }),
    builder.addTube(
      rubber,
      [
        [d + 0.06, 0.2, v + 0.2],
        [d + 0.08, 0.12, v + 0.1],
        [d + 0.1, 0.16, v - 0.15],
        [d + 0.1, 0.2, v - 0.3],
        [d + 0.1, 0.13, v - 0.36],
        [d + 0.09, 0.12, v - 0.1],
        [d + 0.09, 0.14, v + 0.05],
      ],
      0.016,
      {
        seg: 6,
      },
    ),
    builder.addBox(builder.material("paint_blue"), 0.07, 0.07, 0.12, d + 0.09, 0.14, v + 0.1, {
      r: 0.015,
    }),
    builder.addDecal(getDecalMaterial(ctx, "grime_streak"), 0.8, 0.2512, 0.5, -1.105, [0, PI / 2, 0], 0.08),
    options.flip || builder.popTransform(),
    finishPropGroup(builder.toGroup(), "reefer_unit", propSize("reefer_unit"), [
      {
        min: [-0.25, 0, -1.15],
        max: [0.25, 2.3, 1.15],
        surface: "metal",
      },
    ])
  );
}
var PI = Math.PI,
  BEACON_LIVE_COLOR = new THREE.Color(16752680),
  BEACON_CUT_COLOR = new THREE.Color(16721940),
  BEACON_CUTTING_COLOR = new THREE.Color(16767392);
function createRelayNode(ctx, options = {}) {
  let seed = options.seed | 0,
    noiseSeed = seed * 1.9,
    nodeId = options.id || options.label || "ABC"[seed % 3],
    bodyBuilder = new PropMeshBuilder(ctx),
    doorBuilder = new PropMeshBuilder(ctx),
    ledBuilder = new PropMeshBuilder(ctx),
    toolBuilder = new PropMeshBuilder(ctx),
    bodyMaterial = bodyBuilder.material("paint_grey", {
      vertexColors: !0,
    }),
    steelDark = bodyBuilder.material("steel_dark"),
    steelGalv = bodyBuilder.material("steel_galv"),
    aluminium = bodyBuilder.material("aluminium"),
    rubber = bodyBuilder.material("rubber"),
    concrete = bodyBuilder.material("concrete", {
      vertexColors: !0,
    }),
    paintBody = (le, R, I) => {
      let se = (0.88 + 0.2 * valueNoise2D(le * 3 + noiseSeed, R * 3 + I * 2)) * (0.6 + 0.4 * smoothstepRange(0.16, 0.7, R));
      return [se, se, se * 0.98];
    };
  (bodyBuilder.defaultColors.set(bodyMaterial, paintBody),
    doorBuilder.defaultColors.set(bodyMaterial, (le, R, I) => {
      let se = 0.9 + 0.14 * valueNoise2D(le * 4 + noiseSeed, R * 3);
      return [se, se, se];
    }));
  let lockColor = [0.035, 0.035, 0.04],
    emissiveChannel = {
      em: !0,
    };
  (bodyBuilder.addBox(concrete, 1.36, 0.16, 0.96, 0, 0.08, 0, {
    r: 0.025,
    col: (le, R, I) => {
      let se = 0.6 + 0.38 * smoothstepRange(0, 0.15, R) + 0.1 * valueNoise2D(le * 5, I * 5);
      return [se, se, se * 0.97];
    },
  }),
    bodyBuilder.addDecal(getDecalMaterial(ctx, "caution_stripes"), 0.1, 0, 0.085, 0.4815, null, 1.2));
  for (let le of [-1, 1])
    for (let R of [-1, 1])
      (bodyBuilder.addCylinder(steelGalv, 0.016, 0.016, 0.03, le * 0.44, 0.185, R * 0.36, {
        seg: 6,
      }),
        bodyBuilder.addBox(steelGalv, 0.1, 0.012, 0.1, le * 0.44, 0.166, R * 0.36, {
          r: 0,
        }));
  let panelMinX = -0.5,
    panelMaxX = 0.5,
    panelBottom = 0.18,
    panelTop = 1.62,
    panelBackZ = -0.3,
    panelFrontZ = 0.3,
    panelThickness = 0.025,
    panelCenterY = (panelBottom + panelTop) / 2,
    panelHeight = panelTop - panelBottom;
  bodyBuilder.addBox(bodyMaterial, 1, panelHeight, panelThickness, 0, panelCenterY, panelBackZ + panelThickness / 2, {
    r: 0.006,
  });
  for (let le of [-1, 1])
    bodyBuilder.addBox(bodyMaterial, panelThickness, panelHeight, 0.6, le * (0.5 - panelThickness / 2), panelCenterY, 0, {
      r: 0.006,
    });
  (bodyBuilder.addBox(bodyMaterial, 1, panelThickness, 0.6, 0, panelBottom + panelThickness / 2, 0, {
    r: 0.006,
  }),
    bodyBuilder.addBox(bodyMaterial, 1, panelThickness, 0.6, 0, panelTop - panelThickness / 2, 0, {
      r: 0.006,
    }),
    bodyBuilder.addBox(bodyMaterial, panelThickness, panelHeight, 0.58, 0, panelCenterY, 0, {
      r: 0.004,
    }),
    bodyBuilder.addBox(bodyMaterial, 1, 0.12, panelThickness, 0, panelTop - 0.06, panelFrontZ - panelThickness / 2, {
      r: 0.006,
    }),
    bodyBuilder.addBox(bodyMaterial, 1, 0.07, panelThickness, 0, panelBottom + 0.035, panelFrontZ - panelThickness / 2, {
      r: 0.006,
    }),
    bodyBuilder.addBox(steelDark, 1.04, 0.04, 0.64, 0, panelBottom - 0.01, 0, {
      r: 0.008,
    }),
    bodyBuilder.addBox(bodyMaterial, 1.12, 0.05, 0.74, 0, panelTop + 0.025, 0.01, {
      r: 0.012,
    }));
  for (let le of [-1, 1])
    bodyBuilder.addTube(
      steelGalv,
      [
        [le * 0.4 - 0.04, panelTop + 0.05, 0.2],
        [le * 0.4 - 0.03, panelTop + 0.1, 0.2],
        [le * 0.4 + 0.03, panelTop + 0.1, 0.2],
        [le * 0.4 + 0.04, panelTop + 0.05, 0.2],
      ],
      0.008,
      {
        seg: 5,
      },
    );
  let panelPaint = (le, R, I) => [0.16, 0.16, 0.17];
  (bodyBuilder.addGeometry(bodyMaterial, applyLocalTransform(buildPlane(0.45, panelHeight - 0.06), -0.25, panelCenterY, panelBackZ + panelThickness + 0.002), panelPaint),
    bodyBuilder.addGeometry(bodyMaterial, applyLocalTransform(buildPlane(0.55, panelHeight - 0.06), panelMinX + panelThickness + 0.002, panelCenterY, 0, [0, PI / 2, 0]), panelPaint),
    bodyBuilder.addGeometry(bodyMaterial, applyLocalTransform(buildPlane(0.55, panelHeight - 0.06), -panelThickness / 2 - 0.002, panelCenterY, 0, [0, -PI / 2, 0]), panelPaint));
  for (let le = 0; le < 5; le++) {
    let R = 0.42 + le * 0.22;
    (bodyBuilder.addBox(steelDark, 0.42, 0.17, 0.4, -0.25, R, -0.05, {
      r: 0.008,
    }),
      bodyBuilder.addBox(aluminium, 0.4, 0.02, 0.012, -0.25, R + 0.06, 0.152, {
        r: 0,
      }));
    for (let I = 0; I < 4; I++) ledBuilder.addGeometry(emissiveChannel, applyLocalTransform(buildPlane(0.012, 0.012), -0.41 + I * 0.035, R - 0.04, 0.1512));
    for (let I = 0; I < 3; I++)
      bodyBuilder.addGeometry(steelDark, applyLocalTransform(buildRoundedRectCap(0.03, 0.022, 2), -0.2 + I * 0.06, R - 0.03, 0.1512), lockColor);
  }
  let ledColors = [rubber, rubber, rubber];
  for (let le = 0; le < 4; le++)
    bodyBuilder.addTube(
      ledColors[le % 3],
      [
        [-0.2 + (le % 3) * 0.06, 0.39 + le * 0.22, 0.15],
        [-0.14 + (le % 3) * 0.05, 0.36 + le * 0.22, 0.24],
        [-0.07, 0.55 + le * 0.22, 0.22],
        [-0.2 + ((le + 1) % 3) * 0.06, 0.61 + le * 0.22, 0.15],
      ],
      0.007,
      {
        seg: 5,
      },
    );
  let lampHeight = 0.474,
    lampY = 1.3,
    lampRadius = 0.9,
    lampTint = (le, R, I) => {
      let se = R + lampHeight / 2,
        ae = 0;
      (le.addBox(bodyMaterial, lampHeight, lampY, 0.024, se, lampRadius, ae, {
        r: 0.006,
      }),
        le.addBox(bodyMaterial, lampHeight - 0.07, lampY - 0.07, 0.006, se, lampRadius, ae + 0.013, {
          r: 0.003,
        }));
      for (let ve of [lampRadius + 0.36, lampRadius - 0.4]) {
        le.addGeometry(bodyMaterial, applyLocalTransform(buildPlane(lampHeight - 0.14, 0.3), se, ve, ae + 0.0165), lockColor);
        for (let _e = 0; _e < 7; _e++)
          le.addBox(bodyMaterial, lampHeight - 0.13, 0.034, 0.005, se, ve - 0.125 + _e * 0.042, ae + 0.027, {
            r: 0,
            rot: [0.75, 0, 0],
          });
        (le.addBox(bodyMaterial, 0.02, 0.31, 0.02, se - (lampHeight - 0.13) / 2, ve, ae + 0.022, {
          r: 0.003,
        }),
          le.addBox(bodyMaterial, 0.02, 0.31, 0.02, se + (lampHeight - 0.13) / 2, ve, ae + 0.022, {
            r: 0.003,
          }));
      }
      let k = I ? R + 0.07 : R + lampHeight - 0.07;
      (le.addBox(steelDark, 0.045, 0.2, 0.02, k, lampRadius - 0.02, ae + 0.026, {
        r: 0.006,
      }),
        le.addBox(steelGalv, 0.028, 0.13, 0.018, k, lampRadius + 0, ae + 0.042, {
          r: 0.006,
        }),
        le.addCylinder(steelGalv, 0.012, 0.012, 0.012, k, lampRadius - 0.09, ae + 0.04, {
          seg: 8,
          rot: [PI / 2, 0, 0],
        }));
      let ce = I ? R + lampHeight : R;
      for (let ve of [lampRadius - 0.5, lampRadius, lampRadius + 0.5])
        le.addCylinder(steelGalv, 0.011, 0.011, 0.09, ce, ve, ae + 0.016, {
          seg: 6,
        });
    };
  (bodyBuilder.pushTransform(composeLocalMatrix(0, 0, panelFrontZ - 0.004)),
    lampTint(bodyBuilder, 0.013, !0),
    bodyBuilder.addDecal(
      getLabelMaterial(ctx, "中继 " + nodeId, {
        color: "yellow",
        font: "stencil",
        distress: 0.15,
      }),
      0.12,
      0.013 + lampHeight / 2,
      lampRadius + 0.02,
      0.018,
      null,
      lampHeight - 0.1,
    ),
    bodyBuilder.addDecal(
      getLabelMaterial(ctx, "港区主控上行链路", {
        color: "white",
        font: "sans",
        distress: 0.15,
      }),
      0.034,
      0.013 + lampHeight / 2,
      lampRadius - 0.1,
      0.018,
      null,
      lampHeight - 0.1,
    ),
    bodyBuilder.addDecal(getDecalMaterial(ctx, "hazard_voltage"), 0.13, 0.013 + lampHeight / 2 + 0.1, lampRadius + 0.14, 0.018, null),
    bodyBuilder.popTransform());
  let doorAnchor = [-0.487, 0, panelFrontZ - 0.004];
  (lampTint(doorBuilder, 0, !1),
    doorBuilder.addDecal(getDecalMaterial(ctx, "hazard_general"), 0.13, lampHeight / 2, lampRadius + 0.1, 0.018, null),
    doorBuilder.addBox(bodyMaterial, lampHeight - 0.1, 0.03, 0.014, lampHeight / 2, lampRadius + 0.55, -0.018, {
      r: 0.003,
    }),
    doorBuilder.addBox(bodyMaterial, lampHeight - 0.1, 0.03, 0.014, lampHeight / 2, lampRadius - 0.55, -0.018, {
      r: 0.003,
    }),
    doorBuilder.addBox(bodyMaterial, 0.03, 1.1, 0.014, 0.07, lampRadius, -0.018, {
      r: 0.003,
    }),
    doorBuilder.addBox(bodyMaterial, 0.03, 1.1, 0.014, lampHeight - 0.07, lampRadius, -0.018, {
      r: 0.003,
    }),
    doorBuilder.addBox(steelDark, 0.24, 0.3, 0.02, lampHeight / 2, lampRadius - 0.05, -0.02, {
      r: 0.004,
    }),
    doorBuilder.addGeometry(
      getLabelMaterial(ctx, "接线图 SLT-R4", {
        color: "white",
        font: "sans",
        distress: 0.1,
      }).material,
      applyLocalTransform(buildPlane(0.2, 0.03), lampHeight / 2, lampRadius + 0.03, -0.0305, [0, PI, 0]),
      null,
      !0,
    ));
  for (let le of [lampRadius + 0.36, lampRadius - 0.4])
    doorBuilder.addGeometry(bodyMaterial, applyLocalTransform(buildPlane(lampHeight - 0.14, 0.3), lampHeight / 2, le, -0.0125, [0, PI, 0]), lockColor);
  doorBuilder.addDecal(
    getLabelMaterial(ctx, "检修前请断电", {
      color: "white",
      font: "sans",
      distress: 0.15,
    }),
    0.03,
    lampHeight / 2,
    lampRadius - 0.03,
    0.018,
    null,
    lampHeight - 0.1,
  );
  for (let le of [-1, 1]) {
    bodyBuilder.addBox(aluminium, 0.012, 0.98, 0.5, le * 0.506, 1.06, 0, {
      r: 0.003,
    });
    for (let R = -6; R <= 6; R++) bodyBuilder.addGeometry(aluminium, applyLocalTransform(boxGeometryWorldUv(0.06, 0.94, 0.007), le * 0.54, 1.06, R * 0.038));
    bodyBuilder.addBox(bodyMaterial, 0.075, 0.03, 0.52, le * 0.54, 1.56, 0, {
      r: 0.006,
    });
  }
  for (let le = 0; le < 3; le++) {
    let R = -0.17 + le * 0.17,
      I = 0.44 - le * 0.02,
      se = 0.86 + le * 0.07;
    (bodyBuilder.addTube(
      rubber,
      [
        [0.5, I, R],
        [0.6, I, R],
        [0.72 + le * 0.04, I - 0.06, R],
        [se - 0.02, 0.16, R + 0.02],
        [se, -0.03, R + 0.02],
      ],
      0.04,
      {
        seg: 8,
        tension: 0.4,
      },
    ),
      bodyBuilder.addCylinder(steelGalv, 0.055, 0.055, 0.05, 0.515, I, R, {
        seg: 8,
        flat: !0,
        rot: [0, 0, PI / 2],
      }),
      bodyBuilder.addCylinder(steelGalv, 0.06, 0.066, 0.03, se, 0.015, R + 0.02, {
        seg: 8,
      }));
  }
  (bodyBuilder.addTube(
    rubber,
    [
      [-0.3, 0.35, panelBackZ],
      [-0.3, 0.33, panelBackZ - 0.1],
      [-0.34, 0.2, panelBackZ - 0.2],
      [-0.5, 0.165, panelBackZ - 0.3],
      [-0.9, 0.02, panelBackZ - 0.36],
      [-1.5, 0.018, panelBackZ - 0.2],
    ],
    0.022,
    {
      seg: 6,
    },
  ),
    bodyBuilder.addBox(steelDark, 0.3, 0.22, 0.1, 0.2, 0.75, panelBackZ - 0.05, {
      r: 0.012,
    }),
    bodyBuilder.addTube(
      rubber,
      [
        [0.2, 0.86, panelBackZ - 0.06],
        [0.2, 1.2, panelBackZ - 0.04],
        [-0.1, 1.55, panelBackZ - 0.03],
        [-0.3, 1.66, -0.16],
      ],
      0.012,
      {
        seg: 5,
      },
    ));
  let beaconX = -0.3,
    beaconZ = -0.14,
    beaconTop = panelTop + 0.05,
    beaconHeight = 2.5,
    beaconVertices = [0, 1, 2].map((le) => [
      beaconX + Math.cos(le * 2.094 + 0.52) * 0.085,
      beaconZ + Math.sin(le * 2.094 + 0.52) * 0.085,
    ]);
  bodyBuilder.addBox(steelGalv, 0.24, 0.012, 0.24, beaconX, beaconTop + 0.006, beaconZ, {
    r: 0,
  });
  for (let le = 0; le < 3; le++) {
    let R = beaconVertices[le],
      I = beaconVertices[(le + 1) % 3];
    bodyBuilder.addBar(steelGalv, [R[0], beaconTop, R[1]], [R[0], beaconHeight, R[1]], 0.011, {
      seg: 6,
    });
    let se = 5,
      ae = (beaconHeight - beaconTop) / se;
    for (let k = 0; k < se; k++)
      (bodyBuilder.addBar(steelGalv, [R[0], beaconTop + k * ae, R[1]], [I[0], beaconTop + (k + 1) * ae, I[1]], 0.005, {
        seg: 4,
      }),
        bodyBuilder.addBar(steelGalv, [R[0], beaconTop + (k + 1) * ae, R[1]], [I[0], beaconTop + (k + 1) * ae, I[1]], 0.005, {
          seg: 4,
        }));
  }
  (bodyBuilder.addCylinder(steelGalv, 0.11, 0.11, 0.014, beaconX, beaconHeight + 0.007, beaconZ, {
    seg: 10,
  }),
    bodyBuilder.addCylinder(steelDark, 0.05, 0.06, 0.1, beaconX, beaconHeight + 0.06, beaconZ, {
      seg: 10,
    }));
  let beaconPaint = (le, R, I) => {
    (bodyBuilder.addCylinder(steelDark, 0.016, 0.02, 0.07, le, panelTop + 0.085, R, {
      seg: 8,
    }),
      bodyBuilder.addCylinder(steelGalv, 0.011, 0.011, 0.06, le, panelTop + 0.15, R, {
        seg: 6,
      }),
      bodyBuilder.addBar(steelDark, [le, panelTop + 0.17, R], [le + 0.02, I, R - 0.015], 0.005, {
        r2: 0.0018,
        seg: 5,
        caps: !0,
      }));
  };
  (beaconPaint(0.4, -0.24, 3.15),
    beaconPaint(0.26, -0.24, 2.72),
    bodyBuilder.addCylinder(steelDark, 0.03, 0.03, 0.26, 0.42, panelTop + 0.18, 0.18, {
      seg: 8,
    }),
    bodyBuilder.addGeometry(steelDark, applyLocalTransform(buildSphere(0.03, 8, 4, PI * 2, 0, PI / 2), 0.42, panelTop + 0.31, 0.18)));
  let beaconGeometry = buildLathe(
    [
      [0, 0],
      [0.06, 0.006],
      [0.12, 0.024],
      [0.18, 0.054],
      [0.215, 0.078],
      [0.222, 0.078],
      [0.185, 0.05],
      [0.12, 0.016],
      [0.06, -0.003],
      [0, -0.01],
    ],
    18,
  );
  (beaconGeometry.computeVertexNormals(),
    toolBuilder.addGeometry(aluminium, applyLocalTransform(beaconGeometry, 0, 0.3, 0.02, [PI / 2 - 0.12, 0, 0])),
    toolBuilder.addCylinder(aluminium, 0.022, 0.03, 0.2, 0, 0.1, 0, {
      seg: 8,
    }),
    toolBuilder.addBox(aluminium, 0.07, 0.1, 0.06, 0, 0.26, -0.02, {
      r: 0.01,
    }));
  for (let le of [0.5, 2.6, 4.7])
    toolBuilder.addBar(aluminium, [Math.cos(le) * 0.2, 0.3 + Math.sin(le) * 0.2, 0.09], [0, 0.325, 0.25], 0.0045, {
      seg: 4,
    });
  toolBuilder.addCylinder(aluminium, 0.022, 0.016, 0.05, 0, 0.325, 0.25, {
    seg: 8,
    rot: [PI / 2, 0, 0],
  });
  let toolAnchor = [beaconX, beaconHeight + 0.11, beaconZ];
  (bodyBuilder.addBox(steelDark, 0.9, 0.07, 0.03, 0, panelTop - 0.06, panelFrontZ + 0.012, {
    r: 0.008,
  }),
    ledBuilder.addGeometry(emissiveChannel, applyLocalTransform(buildPlane(0.84, 0.036), 0, panelTop - 0.06, panelFrontZ + 0.0275)));
  for (let le = 1; le < 6; le++)
    bodyBuilder.addGeometry(steelDark, applyLocalTransform(boxGeometryWorldUv(0.008, 0.05, 0.006), -0.42 + le * 0.14, panelTop - 0.06, panelFrontZ + 0.028));
  (bodyBuilder.addBox(steelDark, 0.6, 0.06, 0.03, 0, panelTop - 0.06, panelBackZ - 0.012, {
    r: 0.008,
  }),
    ledBuilder.addGeometry(emissiveChannel, applyLocalTransform(buildPlane(0.54, 0.03), 0, panelTop - 0.06, panelBackZ - 0.0275, [0, PI, 0])));
  for (let le of [-1, 1])
    (bodyBuilder.addBox(steelDark, 0.03, 1.2, 0.03, le * 0.5, 0.86, panelFrontZ, {
      r: 0.008,
      rot: [0, PI / 4, 0],
    }),
      ledBuilder.addGeometry(
        emissiveChannel,
        applyLocalTransform(buildPlane(0.014, 1.14), le * 0.5, 0.86, panelFrontZ + 0.0215, [0, (le * PI) / 4, 0]).translate(
          le * 0.0152,
          0,
          0,
        ),
      ),
      ledBuilder.addGeometry(emissiveChannel, applyLocalTransform(buildPlane(0.014, 0.9), le * 0.5715, 1.06, 0.262, [0, (le * PI) / 2, 0])));
  for (let le of [-1, 1])
    (bodyBuilder.addBox(steelDark, 0.03, 0.06, 0.46, le * 0.587, panelTop - 0.01, 0, {
      r: 0.008,
    }),
      ledBuilder.addGeometry(emissiveChannel, applyLocalTransform(buildPlane(0.4, 0.032), le * 0.6025, panelTop - 0.01, 0, [0, (le * PI) / 2, 0])));
  (bodyBuilder.addCylinder(steelDark, 0.028, 0.028, 0.02, beaconX + 0.2, panelTop + 0.06, beaconZ, {
    seg: 8,
  }),
    bodyBuilder.addBar(steelGalv, [beaconX + 0.2, panelTop + 0.06, beaconZ], [beaconX + 0.2, 2.64, beaconZ], 0.009, {
      seg: 6,
    }),
    ledBuilder.addGeometry(emissiveChannel, applyLocalTransform(cylinderGeometryWorldUv(0.045, 0.045, 0.1, 10), beaconX + 0.2, 2.69, beaconZ)),
    bodyBuilder.addCylinder(steelDark, 0.05, 0.05, 0.014, beaconX + 0.2, 2.747, beaconZ, {
      seg: 10,
    }),
    bodyBuilder.addCylinder(steelDark, 0.05, 0.05, 0.014, beaconX + 0.2, 2.633, beaconZ, {
      seg: 10,
    }),
    bodyBuilder.addDecal(getDecalMaterial(ctx, "rust_run"), 0.5, 0.5135, 0.3, 0.2, [0, PI / 2, 0], 0.14),
    bodyBuilder.addDecal(getDecalMaterial(ctx, "grime_streak"), 0.6, -0.2, 1.2, panelBackZ - 0.001, [0, PI, 0], 0.2));
  let bodyGroup = bodyBuilder.toGroup(),
    dynamicGroup = new THREE.Group();
  ((dynamicGroup.userData.noMerge = !0), (dynamicGroup.name = "relay_dynamic"), bodyGroup.add(dynamicGroup));
  let emissiveMaterial = ctx.mats.emissive(16752680, 4);
  emissiveMaterial = emissiveMaterial.clone();
  let emissiveMesh = new THREE.Mesh(mergeGeometryList(ledBuilder.buckets.get(emissiveChannel).geos), emissiveMaterial);
  ((emissiveMesh.userData.noMerge = !0), dynamicGroup.add(emissiveMesh));
  let doorChildren = doorBuilder.toGroup().children.slice();
  for (let le of doorChildren) (le.position.set(doorAnchor[0], doorAnchor[1], doorAnchor[2]), (le.userData.noMerge = !0), dynamicGroup.add(le));
  let toolChildren = toolBuilder.toGroup().children.slice();
  for (let le of toolChildren) (le.position.set(toolAnchor[0], toolAnchor[1], toolAnchor[2]), (le.userData.noMerge = !0), dynamicGroup.add(le));
  let tempColor = new THREE.Color(),
    setEmissive = (le, R) => {
      if (emissiveMaterial.userData && typeof emissiveMaterial.userData.setEmissive == "function") {
        emissiveMaterial.userData.setEmissive(le, R);
        return;
      }
      emissiveMaterial.emissive && emissiveMaterial.emissive.isColor && emissiveMaterial.isMeshStandardMaterial
        ? (emissiveMaterial.emissive.copy(le), (emissiveMaterial.emissiveIntensity = R))
        : emissiveMaterial.uniforms &&
            emissiveMaterial.uniforms.color &&
            emissiveMaterial.uniforms.color.value &&
            emissiveMaterial.uniforms.color.value.isColor
          ? (emissiveMaterial.uniforms.color.value.copy(le).multiplyScalar(R),
            emissiveMaterial.uniforms.intensity && (emissiveMaterial.uniforms.intensity.value = 1))
          : emissiveMaterial.color && emissiveMaterial.color.isColor && emissiveMaterial.color.copy(le).multiplyScalar(R);
    },
    state = "live",
    time = (seed % 7) * 0.9,
    cutTimer = 0,
    rotationSpeed = 0.7,
    currentAngle = 0,
    angularVelocity = 0,
    targetAngle = 0,
    userData = bodyGroup.userData;
  if (
    ((userData.state = state),
    (userData.beacon = [beaconX + 0.2, 2.68, beaconZ]),
    (userData.interact = [0, 1, 0.75]),
    (userData.emissiveMaterial = emissiveMaterial),
    (userData.level = 0),
    (userData.setState = (le) => {
      (le !== "live" && le !== "cutting" && le !== "cut") ||
        (le !== state &&
          ((state = le),
          (userData.state = le),
          le === "cut" && ((cutTimer = 0), (targetAngle = 1.32), (angularVelocity = 2.5)),
          le === "live" && (targetAngle = 0)));
    }),
    (userData.update = (le) => {
      ((le = Math.min(le || 0, 0.1)), (time += le));
      let R = 0,
        I = BEACON_LIVE_COLOR,
        se = 0.7;
      if (state === "live") R = 5.5 + 3 * Math.sin(time * 2.2);
      else if (state === "cutting") {
        let ae = Math.sin(time * 2 * PI * 5.5) > 0;
        ((R = ae ? 9 : 0.5), (I = ae ? BEACON_CUTTING_COLOR : BEACON_LIVE_COLOR), (se = 2.6 + Math.sin(time * 9) * 1.5));
      } else if (((cutTimer += le), (I = BEACON_CUT_COLOR), (se = 0), cutTimer < 0.3)) R = 9;
      else if (cutTimer < 2.6) {
        let ae = 1 - (cutTimer - 0.3) / 2.3;
        R = 7 * ae * ae * (Math.sin(cutTimer * 37) * Math.sin(cutTimer * 13.3) > -0.2 ? 1 : 0.08);
      } else R = 0;
      if (
        ((userData.level = R),
        setEmissive(tempColor.copy(I), R),
        (rotationSpeed += (se - rotationSpeed) * Math.min(1, le * (state === "cut" ? 1.6 : 3))),
        Math.abs(rotationSpeed) > 0.001)
      )
        for (let ae of toolChildren) ae.rotateY(rotationSpeed * le);
      if (Math.abs(targetAngle - currentAngle) > 1e-4 || Math.abs(angularVelocity) > 0.001) {
        angularVelocity += (-(currentAngle - targetAngle) * 30 - angularVelocity * 3.2) * le;
        let ae = currentAngle + angularVelocity * le;
        (ae < 0 && ((ae = 0), (angularVelocity = Math.abs(angularVelocity) * 0.3)),
          ae > 1.9 && ((ae = 1.9), (angularVelocity = -Math.abs(angularVelocity) * 0.4)));
        let k = ae - currentAngle;
        currentAngle = ae;
        for (let ce of doorChildren) ce.rotateY(-k);
      }
    }),
    options.state === "cut")
  ) {
    userData.setState("cut");
    for (let le = 0; le < 80; le++) userData.update(0.05);
  } else
    (options.state === "cutting" && userData.setState("cutting"),
      userData.update(0),
      state === "live" && setEmissive(tempColor.copy(BEACON_LIVE_COLOR), 6));
  return finishPropGroup(bodyGroup, "relay_node", PROP_SIZES.relay_node.slice(0, 3), [
    {
      min: [-0.68, 0, -0.48],
      max: [0.68, 0.16, 0.48],
      surface: "concrete",
    },
    {
      min: [-0.57, 0.16, -0.32],
      max: [0.57, 1.67, 0.33],
      surface: "metal",
    },
    {
      min: [-0.42, 1.67, -0.26],
      max: [-0.18, 2.5, -0.02],
      surface: "metal",
      bulletOnly: !0,
    },
  ]);
}
for (const containerType of ["container20", "container40", "container40hc"])
  registerPropBuilder(containerType, (ctx, options) => buildContainer(ctx, containerType, options));
registerPropBuilder("jersey_barrier", createJerseyBarrier);
registerPropBuilder("light_mast", createLightMast);
registerPropBuilder("fence_panel", createFencePanel);
registerPropBuilder("guard_booth", createGuardBooth);
registerPropBuilder("gate_arm", createGateArm);
registerPropBuilder("bollard_mooring", createMooringBollard);
registerPropBuilder("bollard_post", createBollardPost);
registerPropBuilder("sign_post", createSignPost);
registerPropBuilder("floodlight_stand", createFloodlightStand);
registerPropBuilder("stairs_metal", createMetalStairs);
registerPropBuilder("catwalk", createCatwalk);
registerPropBuilder("shelf_rack", createShelfRack);
registerPropBuilder("reefer_unit", createReeferUnit);
registerPropBuilder("relay_node", createRelayNode);
var PI = Math.PI,
  HALF_PI = Math.PI / 2,
  clampRange = (value, min, max) => Math.min(max, Math.max(min, value));
function hash3D(x, y, z) {
  let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647);
  return ((n = Math.imul(n ^ (n >>> 13), 1274126177)), ((n ^ (n >>> 16)) >>> 0) / 4294967296);
}
function valueNoise3D(x, y = 0, z = 0) {
  let n = Math.floor(x),
    s = Math.floor(y),
    o = Math.floor(z),
    r = x - n,
    a = y - s,
    l = z - o;
  ((r = r * r * (3 - 2 * r)), (a = a * a * (3 - 2 * a)), (l = l * l * (3 - 2 * l)));
  let c = (u, h, f) => u + (h - u) * f;
  return c(
    c(c(hash3D(n, s, o), hash3D(n + 1, s, o), r), c(hash3D(n, s + 1, o), hash3D(n + 1, s + 1, o), r), a),
    c(
      c(hash3D(n, s, o + 1), hash3D(n + 1, s, o + 1), r),
      c(hash3D(n, s + 1, o + 1), hash3D(n + 1, s + 1, o + 1), r),
      a,
    ),
    l,
  );
}
function createBufferGeometryFromArrays(positions, normals, uvs, indices) {
  let s = new THREE.BufferGeometry();
  return (
    s.setAttribute("position", new THREE.BufferAttribute(new Float32Array(positions), 3)),
    normals && s.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(normals), 3)),
    s.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(uvs), 2)),
    indices && s.setIndex(indices),
    normals || s.computeVertexNormals(),
    s
  );
}
function buildRevolvedProfile(profile, segments = 16) {
  let t = profile.length,
    n = [],
    s = [],
    o = [],
    r = [],
    a = [],
    l = [],
    c = [],
    u = 0,
    h = 0;
  for (let f = 0; f < t; f++) {
    let p = 0,
      d = 0;
    if (f > 0) {
      let g = profile[f][0] - profile[f - 1][0],
        x = profile[f][1] - profile[f - 1][1],
        y = Math.hypot(g, x);
      y > 1e-6 && ((p += g / y), (d += x / y), (h += y));
    }
    if (f < t - 1) {
      let g = profile[f + 1][0] - profile[f][0],
        x = profile[f + 1][1] - profile[f][1],
        y = Math.hypot(g, x);
      y > 1e-6 && ((p += g / y), (d += x / y));
    }
    let v = Math.hypot(p, d) || 1;
    (a.push(d / v), l.push(-p / v), c.push(h), (u = Math.max(u, profile[f][0])));
  }
  for (let f = 0; f < t; f++)
    for (let p = 0; p <= segments; p++) {
      let d = (p / segments) * PI * 2,
        v = Math.cos(d),
        g = Math.sin(d);
      (n.push(profile[f][0] * v, profile[f][1], profile[f][0] * g),
        s.push(a[f] * v, l[f], a[f] * g),
        o.push((p / segments) * PI * 2 * u, c[f]));
    }
  for (let f = 0; f < t - 1; f++)
    if (!(Math.hypot(profile[f + 1][0] - profile[f][0], profile[f + 1][1] - profile[f][1]) < 1e-6))
      for (let p = 0; p < segments; p++) {
        let d = f * (segments + 1) + p,
          v = d + segments + 1,
          g = v + 1,
          x = d + 1;
        (profile[f][0] > 1e-6 && r.push(d, v, x), profile[f + 1][0] > 1e-6 && r.push(v, g, x));
      }
  return createBufferGeometryFromArrays(n, s, o, r);
}
function buildBeveledBox(width, height, depth, chamfer = 0.008, origin = "center") {
  let o = [width / 2, height / 2, depth / 2];
  chamfer = Math.min(chamfer, o[0] * 0.9, o[1] * 0.9, o[2] * 0.9);
  let r = [],
    a = [],
    l = [],
    c = [];
  for (let p = 0; p < 8; p++)
    for (let d = 0; d < 3; d++) {
      let v = [p & 1 ? 1 : -1, p & 2 ? 1 : -1, p & 4 ? 1 : -1],
        g = [0, 1, 2].map((x) => v[x] * (o[x] - (x !== d ? chamfer : 0)));
      (r.push(g[0], g[1], g[2]),
        a.push(d === 0 ? v[0] : 0, d === 1 ? v[1] : 0, d === 2 ? v[2] : 0),
        d === 0 ? l.push(g[2], g[1]) : d === 1 ? l.push(g[0], g[2]) : l.push(g[0], g[1]));
    }
  let u = (p, d) => p * 3 + d,
    h = (p, d, v, g, x, y) => {
      let b = r[d * 3] - r[p * 3],
        m = r[d * 3 + 1] - r[p * 3 + 1],
        A = r[d * 3 + 2] - r[p * 3 + 2],
        _ = r[v * 3] - r[p * 3],
        M = r[v * 3 + 1] - r[p * 3 + 1],
        E = r[v * 3 + 2] - r[p * 3 + 2];
      (m * E - A * M) * g + (A * _ - b * E) * x + (b * M - m * _) * y >= 0
        ? c.push(p, d, v)
        : c.push(p, v, d);
    };
  for (let p = 0; p < 3; p++) {
    let d = (p + 1) % 3,
      v = (p + 2) % 3;
    for (let g of [0, 1]) {
      let x = [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ].map(([b, m]) => (g << p) | (b << d) | (m << v)),
        y = [0, 0, 0];
      ((y[p] = g ? 1 : -1),
        h(u(x[0], p), u(x[1], p), u(x[2], p), ...y),
        h(u(x[0], p), u(x[2], p), u(x[3], p), ...y));
    }
    for (let g of [0, 1])
      for (let x of [0, 1]) {
        let y = (g << d) | (x << v),
          b = y | (1 << p),
          m = [0, 0, 0];
        ((m[d] = g ? 1 : -1),
          (m[v] = x ? 1 : -1),
          h(u(y, d), u(b, d), u(b, v), ...m),
          h(u(y, d), u(b, v), u(y, v), ...m));
      }
  }
  for (let p = 0; p < 8; p++)
    h(u(p, 0), u(p, 1), u(p, 2), p & 1 ? 1 : -1, p & 2 ? 1 : -1, p & 4 ? 1 : -1);
  let f = createBufferGeometryFromArrays(r, a, l, c);
  return (origin === "bottom" && f.translate(0, height / 2, 0), f);
}
function buildBeveledBoxUv(width, height, depth, chamfer = 0.03, widthSegments = 3, heightSegments = 3, depthSegments = 3, origin = "center") {
  let l = new THREE.BoxGeometry(width, height, depth, widthSegments, heightSegments, depthSegments),
    c = l.attributes.position,
    u = l.attributes.normal,
    h = l.attributes.uv,
    f = width / 2,
    p = height / 2,
    d = depth / 2;
  chamfer = Math.min(chamfer, f * 0.95, p * 0.95, d * 0.95);
  let v = (x, y, b) => {
      if (Math.abs(x) > y - 1e-6 || b < 3) return x;
      let m = (2 * y) / b;
      return (x * (y - chamfer)) / (y - m);
    },
    g = new THREE.Vector3();
  for (let x = 0; x < c.count; x++) {
    let y = v(c.getX(x), f, widthSegments),
      b = v(c.getY(x), p, heightSegments),
      m = v(c.getZ(x), d, depthSegments),
      A = clampRange(y, -(f - chamfer), f - chamfer),
      _ = clampRange(b, -(p - chamfer), p - chamfer),
      M = clampRange(m, -(d - chamfer), d - chamfer);
    (g.set(y - A, b - _, m - M),
      (Math.abs(y) > f - 1e-5 ? 1 : 0) +
        (Math.abs(b) > p - 1e-5 ? 1 : 0) +
        (Math.abs(m) > d - 1e-5 ? 1 : 0) >=
        2 &&
        g.lengthSq() > 1e-12 &&
        (g.normalize(),
        (y = A + g.x * chamfer),
        (b = _ + g.y * chamfer),
        (m = M + g.z * chamfer),
        u.setXYZ(x, g.x, g.y, g.z)),
      c.setXYZ(x, y, b, m));
    let w = Math.abs(u.getX(x)),
      S = Math.abs(u.getY(x)),
      z = Math.abs(u.getZ(x));
    w >= S && w >= z ? h.setXY(x, m, b) : S >= w && S >= z ? h.setXY(x, y, m) : h.setXY(x, y, b);
  }
  return (origin === "bottom" && l.translate(0, height / 2, 0), l);
}
function mutateGeometryPositions(geometry, mutate) {
  let t = geometry.attributes.position,
    n = new THREE.Vector3();
  for (let s = 0; s < t.count; s++)
    (n.fromBufferAttribute(t, s), mutate(n, s), t.setXYZ(s, n.x, n.y, n.z));
  return geometry;
}
function recomputeSmoothNormals(geometry) {
  let e = geometry.attributes.position,
    t = geometry.index,
    n = e.count,
    s = new Map(),
    o = (f) =>
      Math.round(e.getX(f) * 2e3) +
      "," +
      Math.round(e.getY(f) * 2e3) +
      "," +
      Math.round(e.getZ(f) * 2e3),
    r = new Array(n);
  for (let f = 0; f < n; f++) r[f] = o(f);
  let a = new THREE.Vector3(),
    l = new THREE.Vector3(),
    c = new THREE.Vector3(),
    u = t ? t.count : n;
  for (let f = 0; f < u; f += 3) {
    let p = t ? t.getX(f) : f,
      d = t ? t.getX(f + 1) : f + 1,
      v = t ? t.getX(f + 2) : f + 2;
    (a.fromBufferAttribute(e, p),
      l.fromBufferAttribute(e, d),
      c.fromBufferAttribute(e, v),
      l.sub(a),
      c.sub(a),
      l.cross(c));
    for (let g of [p, d, v]) {
      let x = s.get(r[g]);
      (x || ((x = [0, 0, 0]), s.set(r[g], x)), (x[0] += l.x), (x[1] += l.y), (x[2] += l.z));
    }
  }
  let h = new Float32Array(n * 3);
  for (let f = 0; f < n; f++) {
    let p = s.get(r[f]) || [0, 1, 0],
      d = Math.hypot(p[0], p[1], p[2]) || 1;
    ((h[f * 3] = p[0] / d), (h[f * 3 + 1] = p[1] / d), (h[f * 3 + 2] = p[2] / d));
  }
  return (geometry.setAttribute("normal", new THREE.BufferAttribute(h, 3)), geometry);
}
function invertGeometryFaces(geometry) {
  if (geometry.index) {
    let t = geometry.index.array;
    for (let n = 0; n < t.length; n += 3) {
      let s = t[n + 1];
      ((t[n + 1] = t[n + 2]), (t[n + 2] = s));
    }
  } else
    for (let t of Object.keys(geometry.attributes)) {
      let n = geometry.attributes[t],
        s = n.itemSize,
        o = n.array;
      for (let r = 0; r < n.count; r += 3)
        for (let a = 0; a < s; a++) {
          let l = o[(r + 1) * s + a];
          ((o[(r + 1) * s + a] = o[(r + 2) * s + a]), (o[(r + 2) * s + a] = l));
        }
    }
  let e = geometry.attributes.normal.array;
  for (let t = 0; t < e.length; t++) e[t] = -e[t];
  return geometry;
}
function deleteGeometryGroup(geometry, groupIndex) {
  let t = geometry.groups[groupIndex];
  if (!t) return geometry;
  let n = Array.from(geometry.index.array);
  (n.splice(t.start, t.count), geometry.setIndex(n));
  for (let s of geometry.groups) s.start > t.start && (s.start -= t.count);
  return ((t.count = 0), geometry);
}
var beamQuaternion = new THREE.Quaternion(),
  UP_DIRECTION = new THREE.Vector3(0, 1, 0),
  beamDirection = new THREE.Vector3(),
  beamMatrix = new THREE.Matrix4();
function buildCylinderBetween(from, toPoint, radius = 0.02, segments = 6, capped = !1, endRadius = radius) {
  beamDirection.set(toPoint[0] - from[0], toPoint[1] - from[1], toPoint[2] - from[2]);
  let r = beamDirection.length();
  beamDirection.normalize();
  let a = cylinderGeometryWorldUv(endRadius, radius, r, segments, !capped);
  return (
    beamQuaternion.setFromUnitVectors(UP_DIRECTION, beamDirection),
    beamMatrix.compose(
      new THREE.Vector3((from[0] + toPoint[0]) / 2, (from[1] + toPoint[1]) / 2, (from[2] + toPoint[2]) / 2),
      beamQuaternion,
      new THREE.Vector3(1, 1, 1),
    ),
    a.applyMatrix4(beamMatrix),
    a
  );
}
function buildExtrudedPrism(polygon, depth, { soft: soft = 0.6, caps: caps = !0 } = {}) {
  let s = polygon.length,
    o = [],
    r = [],
    a = [],
    l = [],
    c = depth / 2,
    u = [],
    h = 0,
    f = [0];
  for (let d = 0; d < s; d++) {
    let v = polygon[d],
      g = polygon[(d + 1) % s],
      x = g[0] - v[0],
      y = g[1] - v[1],
      b = Math.hypot(x, y) || 1;
    (u.push([y / b, -x / b]), (h += b), f.push(h));
  }
  let p = (d, v) => {
    let g = u[d],
      x = u[(v + s) % s];
    if (g[0] * x[0] + g[1] * x[1] > Math.cos(soft)) {
      let y = g[0] + x[0],
        b = g[1] + x[1],
        m = Math.hypot(y, b) || 1;
      return [y / m, b / m];
    }
    return g;
  };
  for (let d = 0; d < s; d++) {
    let v = polygon[d],
      g = polygon[(d + 1) % s],
      x = p(d, d - 1),
      y = p(d, d + 1),
      b = o.length / 3;
    (o.push(v[0], v[1], c, v[0], v[1], -c, g[0], g[1], -c, g[0], g[1], c),
      r.push(x[0], x[1], 0, x[0], x[1], 0, y[0], y[1], 0, y[0], y[1], 0),
      a.push(f[d], c, f[d], -c, f[d + 1], -c, f[d + 1], c),
      l.push(b, b + 1, b + 2, b, b + 2, b + 3));
  }
  if (caps) {
    let d = THREE.ShapeUtils.triangulateShape(
      polygon.map((v) => new THREE.Vector2(v[0], v[1])),
      [],
    );
    for (let v of [1, -1]) {
      let g = o.length / 3;
      for (let x of polygon) (o.push(x[0], x[1], v * c), r.push(0, 0, v), a.push(x[0], x[1]));
      for (let x of d)
        v > 0 ? l.push(g + x[0], g + x[1], g + x[2]) : l.push(g + x[0], g + x[2], g + x[1]);
    }
  }
  return createBufferGeometryFromArrays(o, r, a, l);
}
function buildRibbonStrip(points, halfWidth, closed = !0) {
  let n = points.length,
    s = [],
    o = [],
    r = [],
    a = 0,
    l = Math.hypot(halfWidth[0], halfWidth[1], halfWidth[2]) * 2;
  for (let p = 0; p < n; p++)
    (p && (a += Math.hypot(points[p][0] - points[p - 1][0], points[p][1] - points[p - 1][1], points[p][2] - points[p - 1][2])),
      s.push(
        points[p][0] - halfWidth[0],
        points[p][1] - halfWidth[1],
        points[p][2] - halfWidth[2],
        points[p][0] + halfWidth[0],
        points[p][1] + halfWidth[1],
        points[p][2] + halfWidth[2],
      ),
      o.push(a, 0, a, l));
  for (let p = 0; p < n - 1; p++) {
    let d = p * 2;
    r.push(d, d + 1, d + 3, d, d + 3, d + 2);
  }
  let c = createBufferGeometryFromArrays(s, null, o, r);
  if (!closed) return c;
  let u = c.clone(),
    h = u.index.array;
  for (let p = 0; p < h.length; p += 3) {
    let d = h[p + 1];
    ((h[p + 1] = h[p + 2]), (h[p + 2] = d));
  }
  let f = u.attributes.normal.array;
  for (let p = 0; p < f.length; p++) f[p] = -f[p];
  return mergeGeometryList([c, u]);
}
function buildDecalPlane(width, height) {
  return new THREE.PlaneGeometry(width, height);
}
function buildCurvedDecal(radius, width, height, segments = 4) {
  let s = [],
    o = [],
    r = [],
    a = [];
  for (let l = 0; l <= segments; l++) {
    let c = ((l / segments - 0.5) * width) / radius,
      u = Math.sin(c),
      h = Math.cos(c);
    (s.push(radius * u, -height / 2, radius * h, radius * u, height / 2, radius * h),
      o.push(u, 0, h, u, 0, h),
      r.push(l / segments, 0, l / segments, 1));
  }
  for (let l = 0; l < segments; l++) {
    let c = l * 2;
    a.push(c, c + 2, c + 3, c, c + 3, c + 1);
  }
  return createBufferGeometryFromArrays(s, o, r, a);
}
function buildTorusWorldUv(radius, tube, radialSegments = 6, tubularSegments = 12, arc = PI * 2) {
  let o = new THREE.TorusGeometry(radius, tube, radialSegments, tubularSegments, arc),
    r = o.attributes.uv;
  for (let a = 0; a < r.count; a++) r.setXY(a, r.getX(a) * arc * radius, r.getY(a) * 2 * PI * tube);
  return o;
}
function buildSphereWorldUv(radius, widthSegments = 8, heightSegments = 6) {
  let n = new THREE.SphereGeometry(radius, widthSegments, heightSegments),
    s = n.attributes.uv;
  for (let o = 0; o < s.count; o++) s.setXY(o, s.getX(o) * 2 * PI * radius, s.getY(o) * PI * radius);
  return n;
}
function applyVertexColorTint(geometry, tint) {
  let t = geometry.attributes.position.count,
    n = geometry.attributes.color;
  if (
    (n ||
      ((n = new THREE.BufferAttribute(new Float32Array(t * 3).fill(1), 3)),
      geometry.setAttribute("color", n)),
    tint === 1 || tint == null)
  )
    return geometry;
  let s = n.array;
  if (typeof tint == "function") {
    let l = geometry.attributes.position;
    for (let c = 0; c < t; c++) {
      let u = tint(l.getX(c), l.getY(c), l.getZ(c));
      typeof u == "number"
        ? ((s[c * 3] *= u), (s[c * 3 + 1] *= u), (s[c * 3 + 2] *= u))
        : ((s[c * 3] *= u[0]), (s[c * 3 + 1] *= u[1]), (s[c * 3 + 2] *= u[2]));
    }
    return geometry;
  }
  let o = typeof tint == "number" ? tint : tint[0],
    r = typeof tint == "number" ? tint : tint[1],
    a = typeof tint == "number" ? tint : tint[2];
  for (let l = 0; l < t; l++) ((s[l * 3] *= o), (s[l * 3 + 1] *= r), (s[l * 3 + 2] *= a));
  return geometry;
}
var PAINT_COLOR_ALIASES = {
  red: ["paint_red", 1],
  blue: ["paint_blue", 1],
  green: ["paint_green", 1],
  yellow: ["paint_yellow", 1],
  orange: ["paint_orange", 1],
  white: ["paint_white", 1],
  grey: ["paint_grey", 1],
  teal: ["paint_teal", 1],
  rust: ["steel_rust", 1],
  black: ["paint_grey", [0.2, 0.2, 0.22]],
  olive: ["paint_green", [0.75, 0.8, 0.45]],
};
function resolvePaintColor(color, fallback = "blue") {
  return PAINT_COLOR_ALIASES[color] || PAINT_COLOR_ALIASES[fallback];
}
var COMPOSE_MATRIX_SCRATCH = new THREE.Matrix4(),
  composeQuaternion = new THREE.Quaternion(),
  composeEuler = new THREE.Euler(),
  composePosition = new THREE.Vector3(),
  composeScale = new THREE.Vector3();
function composeTransformMatrix({ p: position = [0, 0, 0], r: rotation = [0, 0, 0], s: scale = 1 } = {}) {
  return (
    composeEuler.set(rotation[0], rotation[1], rotation[2]),
    composeQuaternion.setFromEuler(composeEuler),
    composePosition.set(position[0], position[1], position[2]),
    typeof scale == "number" ? composeScale.set(scale, scale, scale) : composeScale.set(scale[0], scale[1], scale[2]),
    new THREE.Matrix4().compose(composePosition, composeQuaternion, composeScale)
  );
}
// ---------------------------------------------------------------------------
// 带顶点色与污渍的装配式构建器
// ---------------------------------------------------------------------------

class PropAssemblyBuilder {
  constructor(ctx, name, seed = 1) {
    this.ctx = ctx;
    this.name = name;
    this.seed = Math.abs(seed | 0);
    this.rng = createRng((this.seed + 1) * 7919 + name.length * 131);
    this.buckets = new Map();
    this.stack = [new THREE.Matrix4()];
  }
  pushTransform(transform) {
    return (
      this.stack.push(this.stack[this.stack.length - 1].clone().multiply(composeTransformMatrix(transform))),
      this
    );
  }
  popTransform() {
    return (this.stack.pop(), this);
  }
  material(name, options) {
    return this.ctx.mats.get(name, {
      vertexColors: !0,
      ...(options || {}),
    });
  }
  addGeometry(material, geometry, transform, tint = 1, { raw = !1, cast = !0 } = {}) {
    let resolved = typeof material == "string" ? this.material(material) : material;
    (transform && applyTransform(geometry, transform),
      geometry.applyMatrix4(this.stack[this.stack.length - 1]),
      raw || applyVertexColorTint(geometry, tint));
    let key = resolved.uuid + (cast ? "c" : "n"),
      bucket = this.buckets.get(key);
    return (
      bucket ||
        ((bucket = { mat: resolved, geos: [], raw: raw, cast: cast }),
        this.buckets.set(key, bucket)),
      bucket.geos.push(geometry),
      this
    );
  }
  addDecal(decalInfo, height, transform, width) {
    return this.addGeometry(
      decalInfo.material,
      buildDecalPlane(width || height / (decalInfo.aspect || 1), height),
      transform,
      1,
      { raw: !0, cast: !1 },
    );
  }
  addLabel(text, options, width, height, transform) {
    let labelInfo = this.ctx.mats.label(text, options),
      labelWidth = Math.min(width, height * (labelInfo.aspect || 1));
    return this.addGeometry(
      labelInfo.material,
      buildDecalPlane(labelWidth, labelWidth / (labelInfo.aspect || 1)),
      transform,
      1,
      { raw: !0, cast: !1 },
    );
  }
  addCurvedDecal(decalInfo, radius, height, transform, width) {
    return this.addGeometry(
      decalInfo.material,
      buildCurvedDecal(radius, height, width || height / (decalInfo.aspect || 1)),
      transform,
      1,
      { raw: !0, cast: !1 },
    );
  }
  finish({ size, colliders, grime = 1, surface } = {}) {
    let group = new THREE.Group(),
      noiseSeed = this.seed * 3.71;
    for (let bucket of this.buckets.values()) {
      let geometry = mergeGeometryList(bucket.geos);
      if (!bucket.raw && grime > 0 && geometry.attributes.color) {
        let positions = geometry.attributes.position,
          normals = geometry.attributes.normal,
          colors = geometry.attributes.color.array;
        for (let vertex = 0; vertex < positions.count; vertex++) {
          let px = positions.getX(vertex),
            py = positions.getY(vertex),
            pz = positions.getZ(vertex),
            ny = normals.getY(vertex),
            broad = valueNoise3D(px * 1.9 + noiseSeed, py * 1.9, pz * 1.9 + 5.3),
            fine = valueNoise3D(px * 9 + 2.1, py * 9 + noiseSeed, pz * 9),
            shade =
              (0.82 + 0.18 * broad) *
              (0.92 + 0.08 * fine) *
              (0.76 + 0.24 * clampRange(ny * 0.6 + 0.62, 0, 1)),
            ground = clampRange(1 - py / 0.2, 0, 1);
          ((shade *= 1 - 0.42 * ground * ground * (0.55 + 0.45 * fine)),
            (shade = 1 + (shade - 1) * grime),
            (colors[vertex * 3] *= shade),
            (colors[vertex * 3 + 1] *= shade * (1 - 0.05 * ground * grime)),
            (colors[vertex * 3 + 2] *= shade * (1 - 0.12 * ground * grime)));
        }
      }
      let mesh = new THREE.Mesh(geometry, bucket.mat);
      ((mesh.castShadow = bucket.cast), (mesh.receiveShadow = !0), group.add(mesh));
    }
    let defaultSize = PROP_SIZES[this.name] || [1, 1, 1, "", "metal"],
      resolvedSize = size || [defaultSize[0], defaultSize[1], defaultSize[2]];
    return (
      (group.userData.size = resolvedSize),
      (group.userData.colliders = colliders || [
        {
          min: [-resolvedSize[0] / 2, 0, -resolvedSize[2] / 2],
          max: [resolvedSize[0] / 2, resolvedSize[1], resolvedSize[2] / 2],
          surface: surface || defaultSize[4],
        },
      ]),
      group
    );
  }
};
var cachedPropBuilds = new Map();
function buildCachedProp(key, build) {
  let t = cachedPropBuilds.get(key);
  return (t || ((t = build()), cachedPropBuilds.set(key, t)), t.clone(!0));
}
var smoothstepRange = (edge0, edge1, value) => {
  let n = clampRange((value - edge0) / (edge1 - edge0), 0, 1);
  return n * n * (3 - 2 * n);
};
function buildOffsetUvPlane(width, height, offsetU = 0, offsetV = 0) {
  let s = new THREE.PlaneGeometry(width, height),
    o = s.attributes.uv,
    r = s.attributes.position;
  for (let a = 0; a < o.count; a++) o.setXY(a, r.getX(a) + offsetU, r.getY(a) + offsetV);
  return s;
}
var FACE_ROTATIONS = {
  pz: [0, 0, 0],
  nz: [0, PI, 0],
  px: [0, HALF_PI, 0],
  nx: [0, -HALF_PI, 0],
};
// ---------------------------------------------------------------------------
// 工业货品几何辅助
// ---------------------------------------------------------------------------

function buildBarrelProfile(open) {
  let t = [
    [0, 0.016],
    [0.262, 0.016],
    [0.262, 0.016],
    [0.268, 0.002],
    [0.288, 0],
    [0.295, 0.008],
    [0.295, 0.022],
    [0.284, 0.034],
  ];
  for (let n of [0.305, 0.595])
    t.push(
      [0.283, n - 0.03],
      [0.291, n - 0.018],
      [0.297, n],
      [0.291, n + 0.018],
      [0.283, n + 0.03],
    );
  return (
    t.push([0.284, 0.866], [0.295, 0.878], [0.295, 0.892], [0.288, 0.9], [0.268, 0.898]),
    open
      ? t.push([0.268, 0.898], [0.272, 0.888], [0.272, 0.03], [0.272, 0.03], [0, 0.03])
      : t.push([0.262, 0.884], [0.262, 0.884], [0, 0.884]),
    t
  );
}
// ---------------------------------------------------------------------------
// 工业货品：桶、托盘、木箱、轮胎、气瓶等
// ---------------------------------------------------------------------------

function createBarrel(ctx, options, seed) {
  let builder = new PropAssemblyBuilder(ctx, "barrel", seed),
    rng = builder.rng,
    segments = 22,
    [paintColor, accentColor] = resolvePaintColor(options.color, "blue");
  options.lying &&
    builder.pushTransform({
      p: [-0.45, 0.297, 0],
      r: [0, 0, -HALF_PI],
    });
  let profile = buildRevolvedProfile(buildBarrelProfile(!!options.open), segments),
    rustSpots = [];
  for (let d = 0; d < 2 + (seed % 2); d++)
    rustSpots.push([rng() * PI * 2, rng.range(0.12, 0.78), rng.range(0.07, 0.13), rng.range(0.006, 0.014)]);
  (mutateGeometryPositions(profile, (d) => {
    let v = Math.hypot(d.x, d.z);
    if (v < 0.27) return;
    let g = Math.atan2(d.z, d.x);
    for (let x of rustSpots) {
      let y = Math.abs(g - x[0]) % (PI * 2);
      y > PI && (y = PI * 2 - y);
      let b = Math.hypot(y * 0.285, d.y - x[1]);
      if (b < x[2]) {
        let m = 1 - (x[3] * (0.5 + 0.5 * Math.cos((PI * b) / x[2]))) / v;
        ((d.x *= m), (d.z *= m));
      }
    }
  }),
    profile.computeVertexNormals());
  let u = profile.attributes.normal,
    h = profile.attributes.position.count / (segments + 1);
  for (let d = 0; d < h; d++) {
    let v = d * (segments + 1),
      g = v + segments,
      x = u.getX(v) + u.getX(g),
      y = u.getY(v) + u.getY(g),
      b = u.getZ(v) + u.getZ(g),
      m = Math.hypot(x, y, b) || 1;
    (u.setXYZ(v, x / m, y / m, b / m), u.setXYZ(g, x / m, y / m, b / m));
  }
  let f = seed * 2.37,
    p = options.color === "rust";
  return (
    builder.addGeometry(paintColor, profile, null, (d, v, g) => {
      let x = Math.hypot(d, g),
        y = Math.atan2(g, d);
      if (x < 0.27) {
        let w = v > 0.5 ? 0.62 + 0.3 * valueNoise3D(d * 9 + f, g * 9) : 0.6;
        return [w, w, w];
      }
      let b = Math.pow(valueNoise3D(y * 2.6 + f, 3.1), 2.2),
        m = v > 0.6 ? (0.88 - v) / 0.28 : v > 0.31 ? (0.6 - v) / 0.29 : (0.31 - v) / 0.31,
        A = 1 - 0.55 * b * (1 - 0.6 * clampRange(m, 0, 1)),
        M = (x > 0.289 ? 1 : 0) * (0.35 + 0.65 * valueNoise3D(y * 7 + f, v * 20)),
        E = [A * (1 - 0.25 * M), A * (1 - 0.42 * M), A * (1 - 0.55 * M)];
      return (typeof accentColor != "number" && ((E[0] *= accentColor[0]), (E[1] *= accentColor[1]), (E[2] *= accentColor[2])), E);
    }),
    options.open ||
      (builder.addGeometry(
        "steel_galv",
        cylinderGeometryWorldUv(0.036, 0.038, 0.016, 8),
        {
          p: [0.17, 0.891, 0.02],
        },
        0.8,
      ),
      builder.addGeometry(
        "steel_galv",
        cylinderGeometryWorldUv(0.017, 0.018, 0.014, 8),
        {
          p: [-0.16, 0.89, -0.08],
        },
        0.8,
      )),
    !p &&
      seed % 3 !== 2 &&
      builder.addCurvedDecal(ctx.mats.decal("hazard_flammable"), 0.2855, 0.15, {
        p: [0, 0.455, 0],
        r: [0, 0.9 + seed, 0],
      }),
    seed % 2 === 0 &&
      builder.addCurvedDecal(
        ctx.mats.label("UN 1202", {
          color: p || options.color === "white" || options.color === "yellow" ? "black" : "white",
          font: "stencil",
          distress: 0.5,
        }),
        0.2855,
        0.2,
        {
          p: [0, 0.74, 0],
          r: [0, 2.6 + seed, 0],
        },
      ),
    builder.finish(
      options.lying
        ? {
            size: [0.9, 0.6, 0.6],
          }
        : {},
    )
  );
}
function buildPallet(builder, rng, { broken: broken = !1, stamp: stamp = !0, bevel: bevel = !1 } = {}) {
  let makeBox = bevel ? (u, h, f) => buildBeveledBox(u, h, f, 0.004) : (u, h, f) => boxGeometryWorldUv(u, h, f),
    boardTint = () => {
      let u = rng.range(0.62, 1),
        h = rng.range(0.9, 1);
      return [u, u * (0.93 + 0.07 * h), u * (0.82 + 0.18 * h)];
    },
    jitter = (u = 0.003) => rng.range(-u, u);
  for (let [u, h] of [
    [-0.45, 0.1],
    [0, 0.145],
    [0.45, 0.1],
  ])
    builder.addGeometry(
      "wood_pallet",
      makeBox(1.2, 0.022, h),
      {
        p: [jitter(), 0.011, u + jitter()],
        r: [0, jitter(0.006), 0],
      },
      boardTint(),
    );
  let l = (u, h, f = 0.012) => [
    [-u / 2 + f, -h / 2],
    [u / 2 - f, -h / 2],
    [u / 2, -h / 2 + f],
    [u / 2, h / 2 - f],
    [u / 2 - f, h / 2],
    [-u / 2 + f, h / 2],
    [-u / 2, h / 2 - f],
    [-u / 2, -h / 2 + f],
  ];
  for (let u of [-0.5275, 0, 0.5275])
    for (let h of [-0.45, 0, 0.45])
      builder.addGeometry(
        "wood_pallet",
        buildExtrudedPrism(l(0.145, h === 0 ? 0.145 : 0.1), 0.078, {
          caps: !1,
          soft: 0,
        }),
        {
          p: [u + jitter(), 0.061, h + jitter()],
          r: [-HALF_PI, jitter(0.03), 0],
        },
        boardTint().map((f) => f * 0.8),
      );
  for (let u of [-0.5275, 0, 0.5275])
    builder.addGeometry(
      "wood_pallet",
      makeBox(0.145, 0.022, 1),
      {
        p: [u + jitter(), 0.111, jitter()],
        r: [0, jitter(0.006), 0],
      },
      boardTint(),
    );
  if (
    ([
      [-0.4275, 0.145],
      [-0.215, 0.1],
      [0, 0.145],
      [0.215, 0.1],
      [0.4275, 0.145],
    ].forEach(([u, h], f) => {
      (broken && f === 3) ||
        builder.addGeometry(
          "wood_pallet",
          makeBox(1.2, 0.022, h),
          {
            p: [jitter(), 0.133, u + jitter(0.006)],
            r: [jitter(0.004), jitter(0.008), 0],
          },
          boardTint(),
        );
    }),
    stamp)
  ) {
    let u = builder.ctx.mats.label("EUR", {
      color: "black",
      font: "sans",
      distress: 0.6,
    });
    (builder.addDecal(u, 0.085, {
      p: [-0.5275, 0.062, 0.5015],
    }),
      builder.addDecal(u, 0.085, {
        p: [0.5275, 0.062, -0.5015],
        r: [0, PI, 0],
      }));
  }
}
function createPalletProp(ctx, options, seed) {
  let builder = new PropAssemblyBuilder(ctx, "pallet", seed);
  return (
    buildPallet(builder, builder.rng, {
      broken: !!options.broken,
      bevel: !0,
    }),
    builder.finish()
  );
}
function createPalletStackProp(ctx, options) {
  let builder = new PropAssemblyBuilder(ctx, "pallet_stack", options.seed || 0),
    rng = builder.rng,
    count = clampRange(options.count | 0 || 8, 1, 12);
  for (let index = 0; index < count; index++) {
    let isTop = index === count - 1;
    (builder.pushTransform({
      p: [index ? rng.range(-0.028, 0.028) : 0, index * 0.144, index ? rng.range(-0.022, 0.022) : 0],
      r: [0, rng.range(-0.035, 0.035) + (rng() < 0.3 ? PI : 0) + (isTop ? rng.range(-0.06, 0.06) : 0), 0],
    }),
      buildPallet(builder, rng, {
        broken: !isTop && rng() < 0.2,
        stamp: index % 3 === 0,
        bevel: isTop,
      }),
      builder.popTransform());
  }
  return builder.finish({
    size: [1.2, count * 0.144, 1],
  });
}
function buildCrate(
  builder,
  width,
  height,
  depth,
  { detail: detail = !0, label: labelText = "易碎物品", code: code = "B4-117", skids: skids = !0 } = {},
) {
  let rng = builder.rng,
    ctx = builder.ctx,
    plankThickness = 0.022,
    plankWidth = 0.07,
    skidHeight = skids ? 0.07 : 0,
    bodyHeight = height - skidHeight,
    bodyCenterY = skidHeight + bodyHeight / 2,
    boardTint = (z = 1) => {
      let H = rng.range(0.7, 1) * z;
      return [H, H * rng.range(0.92, 1), H * rng.range(0.82, 0.95)];
    },
    makeBox = detail ? (z, H, O) => buildBeveledBox(z, H, O, 0.004) : (z, H, O) => boxGeometryWorldUv(z, H, O);
  if (skids)
    for (let z of [-(width / 2 - 0.13), 0, width / 2 - 0.13])
      builder.addGeometry(
        "wood_pallet",
        buildBeveledBox(0.09, skidHeight, depth - 0.02, 0.006),
        {
          p: [z, skidHeight / 2, 0],
        },
        boardTint(0.6),
      );
  builder.addGeometry(
    "wood_dark",
    boxGeometryWorldUv(width - 2 * plankThickness - 0.012, bodyHeight - plankThickness - 0.012, depth - 2 * plankThickness - 0.012),
    {
      p: [0, skidHeight + (bodyHeight - plankThickness - 0.012) / 2 + 0.002, 0],
    },
    0.25,
  );
  let x = Math.max(3, Math.round(bodyHeight / 0.125)),
    y = bodyHeight / x;
  for (let z = 0; z < x; z++) {
    let H = skidHeight + y * (z + 0.5);
    for (let [O, q, U] of [
      ["pz", width, depth / 2 - plankThickness],
      ["nz", width, depth / 2 - plankThickness],
      ["px", depth, width / 2 - plankThickness],
      ["nx", depth, width / 2 - plankThickness],
    ]) {
      let T = U - rng.range(0, 0.004),
        D = O === "pz" ? [0, H, T] : O === "nz" ? [0, H, -T] : O === "px" ? [T, H, 0] : [-T, H, 0];
      builder.addGeometry(
        "wood_pallet",
        buildOffsetUvPlane(q - 0.03, y - 0.005, rng() * 3, rng() * 3),
        {
          p: D,
          r: FACE_ROTATIONS[O],
        },
        boardTint(),
      );
    }
  }
  let b = Math.max(3, Math.round(depth / 0.13)),
    m = (depth - 0.02) / b;
  for (let z = 0; z < b; z++)
    builder.addGeometry(
      "wood_pallet",
      buildOffsetUvPlane(width - 0.03, m - 0.005, rng() * 3, rng() * 3),
      {
        p: [0, height - plankThickness - rng.range(0, 0.003), -depth / 2 + 0.01 + m * (z + 0.5)],
        r: [-HALF_PI, 0, 0],
      },
      boardTint(),
    );
  let A = Math.atan2(bodyHeight - 2 * plankWidth, width - 2 * plankWidth),
    _ = Math.hypot(width - 2 * plankWidth, bodyHeight - 2 * plankWidth);
  for (let z of [1, -1]) {
    let H = z * (depth / 2 - plankThickness / 2);
    (builder.addGeometry(
      "wood_pallet",
      makeBox(width, plankWidth, plankThickness),
      {
        p: [0, skidHeight + plankWidth / 2, H],
      },
      boardTint(0.85),
    ),
      builder.addGeometry(
        "wood_pallet",
        makeBox(width, plankWidth, plankThickness),
        {
          p: [0, height - plankWidth / 2, H],
        },
        boardTint(0.85),
      ));
    for (let U of [1, -1])
      builder.addGeometry(
        "wood_pallet",
        makeBox(plankWidth, bodyHeight - 2 * plankWidth, plankThickness),
        {
          p: [U * (width / 2 - plankWidth / 2), bodyCenterY, H],
        },
        boardTint(0.85),
      );
    detail &&
      builder.addGeometry(
        "wood_pallet",
        buildBeveledBox(_, plankWidth * 0.85, plankThickness * 0.8, 0.004),
        {
          p: [0, bodyCenterY, z * (depth / 2 - plankThickness * 0.6)],
          r: [0, 0, z * A],
        },
        boardTint(0.8),
      );
    let O = z * (width / 2 - plankThickness / 2),
      q = depth - 2 * plankThickness;
    for (let U of [1, -1])
      builder.addGeometry(
        "wood_pallet",
        makeBox(plankThickness, bodyHeight, plankWidth),
        {
          p: [O, bodyCenterY, U * (q / 2 - plankWidth / 2)],
        },
        boardTint(0.85),
      );
    (builder.addGeometry(
      "wood_pallet",
      makeBox(plankThickness, plankWidth, q - 2 * plankWidth),
      {
        p: [O, skidHeight + plankWidth / 2, 0],
      },
      boardTint(0.85),
    ),
      builder.addGeometry(
        "wood_pallet",
        makeBox(plankThickness, plankWidth, q - 2 * plankWidth),
        {
          p: [O, height - plankWidth / 2, 0],
        },
        boardTint(0.85),
      ),
      builder.addGeometry(
        "wood_pallet",
        makeBox(width, plankThickness, plankWidth),
        {
          p: [0, height - plankThickness / 2, z * (depth / 2 - plankWidth / 2)],
        },
        boardTint(0.85),
      ),
      builder.addGeometry(
        "wood_pallet",
        makeBox(plankWidth, plankThickness, depth - 2 * plankWidth),
        {
          p: [z * (width / 2 - plankWidth / 2), height - plankThickness / 2, 0],
        },
        boardTint(0.85),
      ));
  }
  detail &&
    builder.addGeometry(
      "wood_pallet",
      buildBeveledBox(plankWidth, plankThickness, depth - 2 * plankWidth, 0.004),
      {
        p: [0, height - plankThickness / 2, 0],
      },
      boardTint(0.85),
    );
  let M = 0.085,
    E = () => {
      let z = rng.range(0.55, 0.9);
      return [z, z * 0.9, z * 0.8];
    };
  for (let z of [1, -1])
    for (let H of [1, -1])
      for (let O of detail ? [1, 0] : [1]) {
        let q = O ? height - M / 2 : skidHeight + M / 2,
          U = E();
        (builder.addGeometry(
          "steel_galv",
          boxGeometryWorldUv(M, M, 0.003),
          {
            p: [z * (width / 2 - M / 2), q, H * (depth / 2 + 0.0015)],
          },
          U,
        ),
          builder.addGeometry(
            "steel_galv",
            boxGeometryWorldUv(0.003, M, M),
            {
              p: [z * (width / 2 + 0.0015), q, H * (depth / 2 - M / 2)],
            },
            U,
          ),
          O &&
            builder.addGeometry(
              "steel_galv",
              boxGeometryWorldUv(M, 0.003, M),
              {
                p: [z * (width / 2 - M / 2), height + 0.0015, H * (depth / 2 - M / 2)],
              },
              U,
            ));
      }
  let w = depth / 2 - plankThickness + 0.003,
    S = Math.min(0.11, bodyHeight * 0.15);
  (labelText &&
    (builder.addLabel(
      labelText,
      {
        color: "black",
        font: "stencil",
        distress: 0.25,
      },
      width * 0.4,
      S,
      {
        p: [-width * 0.2, height - plankWidth - S * 0.95, w],
      },
    ),
    builder.addLabel(
      labelText,
      {
        color: "black",
        font: "stencil",
        distress: 0.25,
      },
      width * 0.4,
      S,
      {
        p: [width * 0.2, height - plankWidth - S * 0.95, -w],
        r: [0, PI, 0],
      },
    ),
    builder.addDecal(ctx.mats.decal("arrow"), Math.min(0.14, bodyHeight * 0.2), {
      p: [width * 0.27, skidHeight + plankWidth + bodyHeight * 0.16, w],
      r: [0, 0, HALF_PI],
    })),
    code &&
      builder.addLabel(
        code,
        {
          color: "black",
          font: "stencil",
          distress: 0.3,
        },
        depth * 0.5,
        S * 0.9,
        {
          p: [width / 2 - plankThickness + 0.003, bodyCenterY + bodyHeight * 0.12, 0],
          r: FACE_ROTATIONS.px,
        },
      ),
    detail &&
      builder.addDecal(ctx.mats.decal("logo_b"), Math.min(0.2, bodyHeight * 0.25), {
        p: [-(width / 2 - plankThickness + 0.003), bodyCenterY - bodyHeight * 0.05, 0],
        r: FACE_ROTATIONS.nx,
      }));
}
function createCrateWoodProp(ctx, options) {
  let builder = new PropAssemblyBuilder(ctx, "crate_wood", options.seed || 0);
  return (
    buildCrate(builder, 1.1, 1, 0.9, {
      label:
        options.label === void 0 ? ["易碎物品", "此面向上", "保持干燥", "机械零件"][builder.seed % 4] : options.label,
      code: options.code || "B4-" + [117, 204, 318][builder.seed % 3],
    }),
    builder.finish()
  );
}
function createCrateStackProp(ctx, options) {
  let builder = new PropAssemblyBuilder(ctx, "crate_stack", options.seed || 0),
    rng = builder.rng;
  buildCrate(builder, 1.2, 0.95, 1, {
    label: "重物",
    code: "铁锚04" + (builder.seed % 2),
  });
  let topBox = {
    x: rng.range(-0.1, 0.02),
    z: rng.range(-0.05, 0.05),
    th: (rng() < 0.5 ? -1 : 1) * rng.range(0.1, 0.16),
    L: 0.86,
    W: 0.72,
  };
  (builder.pushTransform({
    p: [topBox.x, 0.95, topBox.z],
    r: [0, topBox.th, 0],
  }),
    buildCrate(builder, topBox.L, 0.6, topBox.W, {
      detail: !1,
      skids: !1,
      label: "易碎物品",
      code: "B4-204",
    }),
    builder.popTransform());
  let o = {
    x: topBox.x + rng.range(-0.05, 0.05),
    z: topBox.z + rng.range(-0.04, 0.04),
    th: rng.range(-0.12, 0.12),
  };
  (builder.pushTransform({
    p: [o.x, 1.55, o.z],
    r: [0, o.th, 0],
  }),
    buildCrate(builder, 0.55, 0.35, 0.45, {
      detail: !1,
      skids: !1,
      label: "",
      code: "",
    }),
    builder.popTransform());
  let r = (a, l, c, u, h) => {
    let f = (a - l.x - h * u * Math.sin(c)) / Math.cos(c);
    return l.z - f * Math.sin(c) + h * u * Math.cos(c);
  };
  for (let a of [-0.2, 0.17]) {
    let c = [],
      u = (h) => [
        [a, 0.09, h * 0.506],
        [a, 0.956, h * 0.506],
        [a, 1.556, r(a, topBox, topBox.th, topBox.W / 2, h) + h * 0.006],
        [a, 1.906, r(a, o, o.th, 0.225, h) + h * 0.006],
      ];
    (c.push(...u(1), ...u(-1).reverse()),
      builder.addGeometry("paint_orange", buildRibbonStrip(c, [0.02, 0, 0]), null, [1, 0.8, 0.5]),
      builder.addGeometry(
        "steel_worn",
        buildBeveledBox(0.06, 0.09, 0.025, 0.006),
        {
          p: [a, 0.62, 0.5 + 0.016],
        },
        0.8,
      ),
      builder.addGeometry(
        "steel_dark",
        buildCylinderBetween([a - 0.035, 0.66, 0.53], [a + 0.035, 0.66, 0.53], 0.008, 6, !0),
        null,
        0.8,
      ));
  }
  return builder.finish();
}
function createIbcToteProp(ctx, options) {
  let builder = new PropAssemblyBuilder(ctx, "ibc_tote", options.seed || 0),
    rng = builder.rng,
    tint = () => rng.range(0.75, 1);
  for (let y of [-0.44, 0, 0.44])
    builder.addGeometry(
      "steel_galv",
      boxGeometryWorldUv(1.2, 0.028, 0.1),
      {
        p: [0, 0.014, y],
      },
      tint(),
    );
  for (let y of [-0.54, 0, 0.54])
    for (let b of [-0.44, 0, 0.44])
      builder.addGeometry(
        "steel_galv",
        buildBeveledBox(0.12, 0.074, 0.1, 0.008),
        {
          p: [y, 0.065, b],
        },
        tint() * 0.85,
      );
  for (let y of [-0.48, 0.48])
    builder.addGeometry(
      "steel_galv",
      buildBeveledBox(1.2, 0.03, 0.04, 0.006),
      {
        p: [0, 0.115, y],
      },
      tint(),
    );
  for (let y of [-0.58, 0.58])
    builder.addGeometry(
      "steel_galv",
      buildBeveledBox(0.04, 0.03, 0.92, 0.006),
      {
        p: [y, 0.115, 0],
      },
      tint(),
    );
  builder.addGeometry(
    "steel_galv",
    boxGeometryWorldUv(1.12, 0.012, 0.92),
    {
      p: [0, 0.124, 0],
    },
    0.6,
  );
  let o = 1.1,
    r = 0.95,
    a = 0.9,
    l = 0.13 + r / 2,
    c = buildBeveledBoxUv(o, r, a, 0.07, 8, 6, 8);
  (mutateGeometryPositions(c, (y) => {
    let b = y.x / (o / 2),
      m = y.y / (r / 2),
      A = y.z / (a / 2),
      _ = Math.cos(HALF_PI * m) * Math.cos(HALF_PI * A),
      M = Math.cos(HALF_PI * b) * Math.cos(HALF_PI * A),
      E = Math.cos(HALF_PI * b) * Math.cos(HALF_PI * m);
    (Math.abs(b) > 0.9 &&
      (y.x += Math.sign(b) * (0.016 * _ + 0.004 * Math.abs(Math.sin((y.y * PI) / 0.22)) * _)),
      Math.abs(A) > 0.9 &&
        (y.z += Math.sign(A) * (0.016 * E + 0.004 * Math.abs(Math.sin((y.y * PI) / 0.22)) * E)),
      m > 0.9 && (y.y += 0.012 * M - 0.01 * Math.max(0, 1 - Math.hypot(y.x, y.z) / 0.3)));
  }),
    recomputeSmoothNormals(c));
  let u = 0.13 + r * rng.range(0.45, 0.8),
    h = builder.seed * 1.3,
    f = builder.material("plastic_grey", {
      color: 14278096,
    });
  (builder.addGeometry(
    f,
    c,
    {
      p: [0, l, 0],
    },
    (y, b, m) => {
      let A = smoothstepRange(u - 0.03, u + 0.03, b + 0.02 * valueNoise3D(y * 3 + h, m * 3)),
        _ = 0.9 + 0.1 * valueNoise3D(y * 6, b * 6 + h, m * 6);
      return [_ * (0.52 + 0.48 * A), _ * (0.6 + 0.4 * A), _ * (0.66 + 0.34 * A)];
    },
  ),
    builder.addGeometry(
      f,
      cylinderGeometryWorldUv(0.12, 0.125, 0.03, 14),
      {
        p: [0, 0.13 + r + 0.005, 0],
      },
      0.9,
    ),
    builder.addGeometry(
      "plastic_red",
      buildRevolvedProfile(
        [
          [0.105, 0],
          [0.105, 0.042],
          [0.105, 0.042],
          [0.09, 0.05],
          [0, 0.05],
        ],
        14,
      ),
      {
        p: [0, 0.13 + r + 0.015, 0],
      },
      0.9,
    ));
  for (let y = 0; y < 8; y++) {
    let b = (y * PI) / 4;
    builder.addGeometry(
      "plastic_red",
      boxGeometryWorldUv(0.012, 0.04, 0.02),
      {
        p: [Math.cos(b) * 0.108, 0.13 + r + 0.036, Math.sin(b) * 0.108],
        r: [0, -b, 0],
      },
      0.8,
    );
  }
  let p = 0.575,
    d = 0.475,
    v = 0.13,
    g = 1.1,
    x = 0.011;
  for (let y of [0.2, 0.42, 0.64, 0.86, g]) {
    let b = y === g ? 0.014 : x;
    for (let m of [1, -1])
      (builder.addGeometry("steel_galv", buildCylinderBetween([-p, y, m * d], [p, y, m * d], b, 5), null, tint()),
        builder.addGeometry("steel_galv", buildCylinderBetween([m * p, y, -d], [m * p, y, d], b, 5), null, tint()));
  }
  for (let y of [1, -1]) {
    for (let b = -0.46; b <= 0.461; b += 0.184)
      builder.addGeometry("steel_galv", buildCylinderBetween([b, v, y * (d - 0.012)], [b, g, y * (d - 0.012)], x, 5), null, tint());
    for (let b = -0.36; b <= 0.361; b += 0.18)
      builder.addGeometry("steel_galv", buildCylinderBetween([y * (p - 0.012), v, b], [y * (p - 0.012), g, b], x, 5), null, tint());
    builder.addGeometry("steel_galv", buildCylinderBetween([y * 0.28, g + 0.01, -d], [y * 0.28, g + 0.01, d], 0.013, 5), null, tint());
  }
  return (
    builder.addGeometry(
      "aluminium",
      buildBeveledBox(0.42, 0.3, 0.004, 0.0015),
      {
        p: [-0.1, 0.72, d + 0.014],
      },
      0.85,
    ),
    builder.addLabel(
      "储液箱 1000 升",
      {
        color: "black",
        font: "sans",
        distress: 0.2,
      },
      0.36,
      0.06,
      {
        p: [-0.1, 0.8, d + 0.0175],
      },
    ),
    builder.addDecal(ctx.mats.decal(["hazard_flammable", "hazard_general"][builder.seed % 2]), 0.15, {
      p: [-0.19, 0.67, d + 0.0175],
    }),
    builder.addDecal(ctx.mats.decal("numbers_0_9"), 0.2, {
      p: [0, 0.66, d + 0.0175],
    }),
    builder.addDecal(ctx.mats.decal("leak_stain"), 0.3, {
      p: [p + 0.004, 0.3, 0.02],
      r: FACE_ROTATIONS.px,
    }),
    builder.addGeometry("polymer_black", buildCylinderBetween([0.52, 0.2, 0], [0.575, 0.2, 0], 0.05, 10, !0), null, 1),
    builder.addGeometry("plastic_red", buildCylinderBetween([0.575, 0.2, 0], [0.598, 0.2, 0], 0.045, 10, !0), null, 0.9),
    builder.addGeometry(
      "plastic_red",
      buildBeveledBox(0.02, 0.022, 0.13, 0.005),
      {
        p: [0.55, 0.262, 0.02],
        r: [0, 0.4, 0],
      },
      0.9,
    ),
    builder.addGeometry("polymer_black", cylinderGeometryWorldUv(0.012, 0.012, 0.03, 6), {
      p: [0.55, 0.245, 0],
    }),
    builder.finish()
  );
}
// ---------------------------------------------------------------------------
// 线缆盘与轮胎几何
// ---------------------------------------------------------------------------

function buildCableReelCheeks(radius, segments, random, phase = 0) {
  let s = [],
    o = (2 * radius) / segments;
  for (let r = 0; r < segments; r++) {
    let a = -radius + r * o + 0.003,
      l = -radius + (r + 1) * o - 0.003,
      c = [a, (a + l) / 2, l],
      u = [],
      h = [],
      f = [],
      p = [],
      d = (y) => Math.sqrt(Math.max(0, radius * radius - y * y)),
      v = random() * 2,
      g = random() * 2;
    for (let y of c)
      (u.push(y, -d(y), 0, y, d(y), 0),
        h.push(0, 0, 1, 0, 0, 1),
        f.push(-d(y) + v, y + g, d(y) + v, y + g));
    p.push(0, 2, 3, 0, 3, 1, 2, 4, 5, 2, 5, 3);
    let x = new THREE.BufferGeometry();
    (x.setAttribute("position", new THREE.BufferAttribute(new Float32Array(u), 3)),
      x.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(h), 3)),
      x.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(f), 2)),
      x.setIndex(p),
      s.push(x));
  }
  return s;
}
function createCableReelProp(ctx, options) {
  let builder = new PropAssemblyBuilder(ctx, "cable_reel", options.seed || 0),
    rng = builder.rng,
    reelRadius = 0.65,
    reelLift = reelRadius,
    reelWidth = 0.4,
    flangeThickness = 0.045,
    tint = (y = 1) => {
      let b = rng.range(0.7, 1) * y;
      return [b, b * rng.range(0.93, 1), b * rng.range(0.85, 0.97)];
    },
    lean = rng.range(-0.5, 0.5);
  builder.pushTransform({
    p: [0, reelLift, 0],
    r: [0, 0, lean],
  });
  for (let y of [1, -1]) {
    for (let b of buildCableReelCheeks(reelRadius - 0.004, 9, rng))
      builder.addGeometry(
        "wood_dark",
        b,
        {
          p: [0, 0, y * (reelWidth + rng.range(0, 0.003))],
          r: [0, y > 0 ? 0 : PI, 0],
        },
        tint(),
      );
    for (let b of buildCableReelCheeks(reelRadius - 0.004, 9, rng))
      builder.addGeometry(
        "wood_dark",
        b,
        {
          p: [0, 0, y * (reelWidth - flangeThickness)],
          r: [0, y > 0 ? PI : 0, HALF_PI],
        },
        tint(0.8),
      );
    (builder.addGeometry(
      "wood_dark",
      cylinderGeometryWorldUv(reelRadius, reelRadius, flangeThickness, 24, !0),
      {
        p: [0, 0, y * (reelWidth - flangeThickness / 2)],
        r: [HALF_PI, 0, 0],
      },
      tint(0.75),
    ),
      builder.addGeometry(
        "steel_dark",
        cylinderGeometryWorldUv(0.105, 0.105, 0.008, 12),
        {
          p: [0, 0, y * (reelWidth + 0.006)],
          r: [HALF_PI, 0, 0],
        },
        0.9,
      ),
      builder.addGeometry(
        "polymer_black",
        cylinderGeometryWorldUv(0.04, 0.04, 0.004, 10),
        {
          p: [0, 0, y * (reelWidth + 0.0105)],
          r: [HALF_PI, 0, 0],
        },
        0.3,
      ));
    for (let b = 0; b < 6; b++) {
      let m = (b * PI) / 3 + 0.3;
      builder.addGeometry(
        "steel_galv",
        cylinderGeometryWorldUv(0.017, 0.017, 0.014, 6),
        {
          p: [Math.cos(m) * 0.3, Math.sin(m) * 0.3, y * (reelWidth + 0.006)],
          r: [HALF_PI, 0, 0],
        },
        rng.range(0.5, 0.9),
      );
    }
    (builder.addLabel(
      y > 0 ? "NYY-J 4x95 mm2  500 m" : "铁锚港区",
      {
        color: "white",
        font: "stencil",
        distress: 0.45,
      },
      0.7,
      0.085,
      {
        p: [0, 0.4, y * (reelWidth + 0.006)],
        r: [0, y > 0 ? 0 : PI, 0],
      },
    ),
      y > 0 &&
        builder.addDecal(ctx.mats.decal("arrow"), 0.2, {
          p: [0.36, -0.2, reelWidth + 0.006],
          r: [0, 0, -1.2],
        }));
  }
  let u = 16,
    h = reelWidth - flangeThickness,
    f = (2 * h) / u,
    p = 0.47,
    d = [];
  for (let y = 0; y <= u; y++)
    (d.push([p - 0.017, -h + y * f]), y < u && d.push([p, -h + (y + 0.5) * f]));
  let v = builder.seed * 0.7;
  (builder.addGeometry(
    "rubber",
    buildRevolvedProfile(d, 20),
    {
      r: [HALF_PI, 0, 0],
    },
    (y, b, m) => 0.7 + 0.5 * valueNoise3D(Math.atan2(b, y) * 2 + v, m * 30),
  ),
    builder.popTransform());
  let g = 0.2,
    x = [];
  for (let y = 1.9; y >= -0.25; y -= 0.36)
    x.push([Math.cos(y) * (p + 0.012), reelLift + Math.sin(y) * (p + 0.012), g + (1.9 - y) * 0.02]);
  (x.push(
    [0.53, 0.3, g + 0.05],
    [0.56, 0.08, g + 0.06],
    [0.5, 0.024, g + 0.02],
    [0.3, 0.022, g - 0.1],
    [0.05, 0.022, g - 0.02],
    [-0.2, 0.022, g + 0.06],
    [-0.38, 0.022, g - 0.05],
  ),
    builder.addGeometry("rubber", tubeGeometryAlongCurve(x, 0.02, 6, !1, 0.5), null, 0.9),
    builder.addGeometry(
      "brass",
      buildCylinderBetween([-0.38, 0.022, g - 0.05], [-0.41, 0.022, g - 0.07], 0.014, 6, !0),
      null,
      0.9,
    ));
  for (let y of [reelWidth - flangeThickness / 2, -(reelWidth - flangeThickness / 2)])
    (builder.addGeometry(
      "wood_pallet",
      buildExtrudedPrism(
        [
          [0.14, 0],
          [0.37, 0],
          [0.37, 0.1],
        ],
        0.1,
        {
          soft: 0,
        },
      ),
      {
        p: [0, 0, y],
      },
      tint(0.8),
    ),
      builder.addGeometry(
        "wood_pallet",
        buildExtrudedPrism(
          [
            [-0.37, 0],
            [-0.14, 0],
            [-0.37, 0.1],
          ],
          0.1,
          {
            soft: 0,
          },
        ),
        {
          p: [0, 0, y],
        },
        tint(0.8),
      ));
  return builder.finish();
}
function buildTireProfile(outerRadius, height, innerRadius, segments = 20) {
  let s = outerRadius - innerRadius,
    o = Math.min(0.011, s * 0.08),
    r = [
      [innerRadius, height * 0.18],
      [innerRadius + s * 0.45, height * 0.035],
      [outerRadius - s * 0.2, height * 0.02],
      [outerRadius - s * 0.06, height * 0.07],
      [outerRadius, height * 0.17],
      [outerRadius, height * 0.17],
      [outerRadius, height * 0.355],
      [outerRadius - o, height * 0.385],
      [outerRadius, height * 0.415],
      [outerRadius, height * 0.585],
      [outerRadius - o, height * 0.615],
      [outerRadius, height * 0.645],
      [outerRadius, height * 0.83],
      [outerRadius, height * 0.83],
      [outerRadius - s * 0.06, height * 0.93],
      [outerRadius - s * 0.2, height * 0.98],
      [innerRadius + s * 0.45, height * 0.965],
      [innerRadius, height * 0.82],
      [innerRadius, height * 0.82],
      [innerRadius, height * 0.18],
    ],
    a = buildRevolvedProfile(r, segments),
    l = a.attributes.uv,
    c = r.length,
    u = [0];
  for (let v = 1; v < c; v++)
    u.push(u[v - 1] + Math.hypot(r[v][0] - r[v - 1][0], r[v][1] - r[v - 1][1]));
  let h = (u[8] + u[9]) / 2,
    f = h - u[4],
    p = u[4] - u[0],
    d = Math.max(1, Math.round((2 * PI * outerRadius) / 0.5)) * 0.5;
  for (let v = 0; v < c; v++) {
    let g = v >= c - 2 ? -(f + p) : u[v] - h,
      x = Math.abs(g),
      y =
        Math.sign(g) * (x <= f + 1e-6 ? (x / f) * 0.126 : 0.126 + Math.min(1, (x - f) / p) * 0.022);
    for (let b = 0; b <= segments; b++) l.setXY(v * (segments + 1) + b, (b / segments) * d, y);
  }
  return a;
}
function createTireStackProp(ctx, options) {
  let builder = new PropAssemblyBuilder(ctx, "tire_stack", options.seed || 0),
    rng = builder.rng,
    count = clampRange(options.count | 0 || 4, 1, 5);
  for (let index = 0; index < count; index++) {
    let tireGeometry = buildTireProfile(0.39, 0.25, 0.215, count > 4 ? 16 : 20),
      transform = {
        p: [
          index ? rng.range(-0.022, 0.022) : 0,
          index * 0.25 - (index ? 0.004 : 0),
          index ? rng.range(-0.022, 0.022) : 0,
        ],
        r: [0, rng() * 6, 0],
      },
      tint = rng.range(0.75, 1),
      noiseSeed = index * 3.1;
    builder.addGeometry("tire", tireGeometry, transform, (u, h, f) => {
      let p = Math.hypot(u - transform.p[0], f - transform.p[2]);
      return tint * (p < 0.23 ? 0.5 : 0.8 + 0.2 * valueNoise3D(Math.atan2(f, u) * 3 + noiseSeed, p * 30));
    });
  }
  return builder.finish({
    size: [0.8, count * 0.25, 0.8],
  });
}
function createJerryCanProp(ctx, options, seed) {
  let builder = new PropAssemblyBuilder(ctx, "jerry_can", seed),
    [paintColor, accentColor] = resolvePaintColor(options.color, "olive"),
    canGeometry = buildBeveledBoxUv(0.336, 0.36, 0.156, 0.022, 3, 3, 3, "bottom"),
    deform = (x, y) => (y > 0.3 && x > 0.04 ? y - (x - 0.04) * 0.5 : y);
  (mutateGeometryPositions(canGeometry, (x) => {
    ((x.y = deform(x.x, x.y)),
      Math.abs(x.z) > 0.07 && Math.abs(x.x) < 0.14 && x.y > 0.04 && x.y < 0.3 && (x.z *= 1.02));
  }),
    canGeometry.computeVertexNormals(),
    builder.addGeometry(paintColor, canGeometry, null, accentColor),
    builder.addGeometry(
      paintColor,
      buildExtrudedPrism(
        [
          [-0.172, 0],
          [0.172, 0],
          [0.172, 0.297],
          [0.045, 0.364],
          [-0.172, 0.364],
        ],
        0.007,
        {
          soft: 0,
        },
      ),
      null,
      typeof accentColor == "number" ? 0.8 : accentColor.map((x) => x * 0.8),
    ));
  let l = 0.24,
    c = 0.2,
    u = -0.025,
    h = 0.165,
    f = Math.hypot(l, c) - 0.02,
    p = Math.atan2(c, l);
  for (let x of [1, -1]) {
    let y = x * 0.079;
    for (let b of [1, -1])
      builder.addGeometry(
        paintColor,
        buildBeveledBox(l, 0.016, 0.007, 0.003),
        {
          p: [u, h + (b * c) / 2, y],
        },
        accentColor,
      );
    for (let b of [1, -1])
      builder.addGeometry(
        paintColor,
        buildBeveledBox(0.016, c, 0.007, 0.003),
        {
          p: [u + (b * l) / 2, h, y],
        },
        accentColor,
      );
    for (let b of [1, -1])
      builder.addGeometry(
        paintColor,
        buildBeveledBox(f, 0.018, 0.008, 0.003),
        {
          p: [u, h, y],
          r: [0, 0, b * p],
        },
        accentColor,
      );
  }
  for (let x of [-0.042, 0, 0.042])
    builder.addGeometry(
      paintColor,
      tubeGeometryAlongCurve(
        [
          [-0.135, 0.35, x],
          [-0.125, 0.42, x],
          [-0.09, 0.44, x],
          [-0.02, 0.44, x],
          [0.01, 0.42, x],
          [0.02, 0.35, x],
        ],
        0.0105,
        5,
        !1,
        0.5,
      ),
      null,
      accentColor,
    );
  let d = [0.1, 0.33, 0],
    v = [0.42, 0.9, 0],
    g = (x) => [d[0] + v[0] * x, d[1] + v[1] * x, 0];
  return (
    builder.addGeometry(paintColor, buildCylinderBetween(g(-0.02), g(0.07), 0.03, 8, !0), null, accentColor),
    builder.addGeometry("steel_dark", buildCylinderBetween(g(0.07), g(0.1), 0.036, 8, !0), null, 0.9),
    builder.addGeometry(
      "steel_galv",
      buildBeveledBox(0.07, 0.008, 0.02, 0.002),
      {
        p: g(0.108),
        r: [0, 0, -0.44],
      },
      0.8,
    ),
    builder.addDecal(ctx.mats.decal("hazard_flammable"), 0.055, {
      p: [0.125, 0.25, 0.0795],
    }),
    builder.addDecal(ctx.mats.decal("hazard_flammable"), 0.055, {
      p: [-0.125, 0.25, -0.0795],
      r: [0, PI, 0],
    }),
    builder.finish()
  );
}
function createTrafficConeProp(ctx, options, seed) {
  let builder = new PropAssemblyBuilder(ctx, "traffic_cone", seed),
    rng = builder.rng,
    noiseSeed = seed * 4.1;
  options.lying &&
    (builder.pushTransform({
      p: [-0.34, 0.18, 0],
      r: [0, rng() * 6, 0],
    }),
    builder.pushTransform({
      r: [0, 0, -HALF_PI + 0.16],
    }));
  let profileRadius = (h) => 0.128 + ((0.031 - 0.128) * (h - 0.05)) / (0.685 - 0.05);
  builder.addGeometry("rubber", buildBeveledBox(0.36, 0.03, 0.36, 0.008, "bottom"), null, 0.9);
  let paintTint = (h, f, p) => {
      let d = valueNoise3D(Math.atan2(p, h) * 3 + noiseSeed, f * 14);
      return d > 0.68 ? 0.45 : 0.85 + 0.15 * d;
    },
    buildProfile = (h, f, p = [], d = []) => buildRevolvedProfile([...p, [profileRadius(h), h], [profileRadius(f), f], ...d], 16),
    redMaterial = builder.material("plastic_red", {
      color: 12734234,
    }),
    greyMaterial = builder.material("plastic_grey", {
      color: 13224386,
    });
  return (
    builder.addGeometry(
      redMaterial,
      buildProfile(0.05, 0.36, [
        [0.165, 0.03],
        [0.15, 0.04],
        [0.136, 0.05],
      ]),
      null,
      paintTint,
    ),
    builder.addGeometry(greyMaterial, buildProfile(0.36, 0.5), null, (h, f, p) => 0.85 * paintTint(h, f, p)),
    builder.addGeometry(redMaterial, buildProfile(0.5, 0.56), null, paintTint),
    builder.addGeometry(greyMaterial, buildProfile(0.56, 0.61), null, (h, f, p) => 0.85 * paintTint(h, f, p)),
    builder.addGeometry(
      redMaterial,
      buildProfile(
        0.61,
        0.685,
        [],
        [
          [0.028, 0.696],
          [0.018, 0.7],
          [0.018, 0.7],
          [0, 0.7],
        ],
      ),
      null,
      paintTint,
    ),
    options.lying && (builder.popTransform(), builder.popTransform()),
    builder.finish(
      options.lying
        ? {
            size: [0.72, 0.36, 0.36],
          }
        : {},
    )
  );
}
function createGasCylindersProp(ctx, options) {
  let builder = new PropAssemblyBuilder(ctx, "gas_cylinders", options.seed || 0),
    rng = builder.rng,
    ringCount = 12,
    tint = () => rng.range(0.6, 0.9);
  builder.addGeometry("diamond_plate", buildBeveledBox(0.9, 0.016, 0.5, 0.004, "bottom"), null, 0.8);
  for (let u of [-0.43, 0.43])
    (builder.addGeometry(
      "steel_dark",
      buildBeveledBox(0.04, 1.14, 0.04, 0.005),
      {
        p: [u, 0.585, -0.225],
      },
      tint(),
    ),
      builder.addGeometry(
        "steel_dark",
        buildBeveledBox(0.036, 0.036, 0.43, 0.005),
        {
          p: [u, 1.06, -0.01],
        },
        tint(),
      ),
      builder.addGeometry(
        "steel_dark",
        buildBeveledBox(0.036, 0.036, 0.43, 0.005),
        {
          p: [u, 0.3, -0.01],
        },
        tint(),
      ),
      builder.addGeometry(
        "steel_dark",
        buildBeveledBox(0.036, 0.32, 0.036, 0.005),
        {
          p: [u, 0.16, 0.19],
        },
        tint(),
      ),
      builder.addGeometry(
        "steel_galv",
        buildTorusWorldUv(0.016, 0.004, 4, 8),
        {
          p: [u - Math.sign(u) * 0, 1.06, 0.215],
          r: [0, HALF_PI, 0],
        },
        0.8,
      ));
  for (let u of [0.45, 1.06])
    builder.addGeometry(
      "steel_dark",
      buildBeveledBox(0.9, 0.04, 0.036, 0.005),
      {
        p: [0, u, -0.225],
      },
      tint(),
    );
  (builder.addGeometry(
    "paint_yellow",
    buildBeveledBox(0.3, 0.2, 0.004, 0.001),
    {
      p: [0, 0.76, -0.245],
    },
    0.9,
  ),
    builder.addDecal(ctx.mats.decal("hazard_flammable"), 0.15, {
      p: [0, 0.76, -0.2475],
      r: [0, PI, 0],
    }));
  let r = [
      ["paint_red", 1],
      ["paint_white", 1],
      ["paint_blue", 1],
      ["paint_yellow", 1],
      ["paint_grey", 0.5],
    ],
    a = [
      ["paint_grey", 0.75],
      ["paint_grey", 0.55],
      ["paint_red", [0.55, 0.4, 0.4]],
      ["paint_blue", 0.8],
    ];
  for (let u = 0; u < 3; u++) {
    let h = (u - 1) * 0.272,
      f = 1 - rng.range(0, 0.05),
      p = 0.115,
      d = r[(builder.seed + u * 2) % r.length],
      v = a[(builder.seed + u) % a.length],
      g = u * 5.3 + builder.seed,
      x = rng() * 6;
    (builder.pushTransform({
      p: [h, 0.016, 0.015 + rng.range(-0.01, 0.01)],
      r: [0, x, 0],
      s: [1, f, 1],
    }),
      builder.addGeometry(
        v[0],
        buildRevolvedProfile(
          [
            [0, 0.012],
            [0.095, 0.012],
            [0.095, 0.012],
            [0.1, 0],
            [0.111, 0],
            [p, 0.008],
            [p, 0.4],
            [p, 0.8],
            [p, 1.22],
          ],
          ringCount,
        ),
        null,
        (y, b, m) => {
          let A = valueNoise3D(Math.atan2(m, y) * 3 + g, b * 5),
            _ = A > 0.7 ? 0.55 : 1,
            M = typeof v[1] == "number" ? [v[1], v[1], v[1]] : v[1];
          return [M[0] * _, M[1] * _ * (A > 0.7 ? 0.85 : 1), M[2] * _ * (A > 0.7 ? 0.7 : 1)];
        },
      ),
      builder.addGeometry(
        d[0],
        buildRevolvedProfile(
          [
            [p, 1.22],
            [0.111, 1.285],
            [0.098, 1.34],
            [0.075, 1.385],
            [0.052, 1.41],
            [0.04, 1.42],
          ],
          ringCount,
        ),
        null,
        d[1],
      ),
      builder.addGeometry(
        "steel_dark",
        buildRevolvedProfile(
          [
            [0.04, 1.42],
            [0.057, 1.42],
            [0.057, 1.42],
            [0.057, 1.448],
            [0.057, 1.448],
            [0.05, 1.452],
            [0.053, 1.53],
            [0.046, 1.565],
            [0.026, 1.585],
            [0, 1.588],
          ],
          ringCount,
        ),
        null,
        0.8,
      ));
    for (let y of [0, PI])
      builder.addGeometry(
        "polymer_black",
        cylinderGeometryWorldUv(0.016, 0.016, 0.004, 6),
        {
          p: [Math.cos(y) * 0.052, 1.5, Math.sin(y) * 0.052],
          r: [0, -y, HALF_PI],
        },
        0.2,
      );
    (u !== 1 &&
      builder.addCurvedDecal(ctx.mats.decal(u ? "hazard_general" : "hazard_flammable"), p + 0.0015, 0.1, {
        p: [0, 1.08, 0],
        r: [0, rng.range(-0.5, 0.5) - x, 0],
      }),
      builder.addCurvedDecal(
        ctx.mats.label(["乙炔", "氧气", "氩气", "丙烷"][(builder.seed + u) % 4], {
          color: "white",
          font: "stencil",
          distress: 0.4,
        }),
        p + 0.0015,
        0.2,
        {
          p: [0, 0.86, 0],
          r: [0, rng.range(-0.4, 0.4) - x, 0],
        },
      ),
      builder.popTransform());
  }
  let l = 19,
    c = (u) => {
      let h = 0.215;
      for (let f = -1; f <= 1; f++) {
        let p = u - f * 0.272;
        Math.abs(p) < 0.115 && (h = Math.max(h, 0.015 + Math.sqrt(0.123 * 0.123 - p * p) + 0));
      }
      return Math.max(h, 0.1);
    };
  for (let u = 0; u < l; u++) {
    let h = u / (l - 1),
      f = -0.425 + 0.85 * h,
      p = Math.max(c(f), c(f - 0.03), c(f + 0.03)) + 0.004,
      d = 1.05 - 0.035 * Math.sin(PI * ((h * 3) % 1)) - 0.01;
    builder.addGeometry(
      "steel_galv",
      buildTorusWorldUv(0.017, 0.0045, 3, 6),
      {
        p: [f, d, p],
        r: [u % 2 ? HALF_PI : 0.15, 0, 0],
        s: [1.35, 1, 1],
      },
      rng.range(0.6, 0.95),
    );
  }
  return builder.finish();
}
function createPipeStackProp(ctx, options) {
  let builder = new PropAssemblyBuilder(ctx, "pipe_stack", options.seed || 0),
    rng = builder.rng,
    pipeRadius = 0.1365,
    pipeThickness = 0.012,
    skidHeight = 0.08,
    skidSegments = 14,
    tint = (h = 1) => {
      let f = rng.range(0.6, 0.95) * h;
      return [f, f * 0.95, f * 0.86];
    };
  for (let h of [-2.2, 0, 2.2]) {
    builder.addGeometry(
      "wood_dark",
      buildBeveledBox(0.11, skidHeight, 1.2, 0.008),
      {
        p: [h + rng.range(-0.1, 0.1), skidHeight / 2, 0],
        r: [0, rng.range(-0.03, 0.03), 0],
      },
      tint(),
    );
    for (let f of [1, -1])
      builder.addGeometry(
        "wood_pallet",
        buildExtrudedPrism(
          f > 0
            ? [
                [0, 0],
                [0.158, 0],
                [0.158, 0.1],
              ]
            : [
                [-0.158, 0],
                [0, 0],
                [-0.158, 0.1],
              ],
          0.1,
          {
            soft: 0,
          },
        ),
        {
          p: [h, skidHeight, f * 0.44],
          r: [0, -HALF_PI, 0],
        },
        tint(0.9),
      );
  }
  let c = [4, 3, 2],
    u = 2 * pipeRadius * Math.sin(PI / 3);
  c.forEach((h, f) => {
    for (let p = 0; p < h; p++) {
      let d = (p - (h - 1) / 2) * 2 * pipeRadius,
        v = skidHeight + pipeRadius + f * u,
        g = rng.range(5.78, 5.92),
        x = rng.range(-3, 3 - g) * 0.999 + 0,
        y = Math.max(-3, Math.min(3 - g, x)) + g / 2,
        b = rng() < 0.7 ? "steel_rust" : "steel_dark",
        m = rng() * 50,
        A = rng.range(0.75, 1),
        _ = new THREE.CylinderGeometry(pipeRadius, pipeRadius, g, skidSegments, 4, !0);
      {
        let w = _.attributes.uv,
          S = _.attributes.position;
        for (let z = 0; z < w.count; z++) w.setXY(z, w.getX(z) * 2 * PI * pipeRadius, S.getY(z));
      }
      let M = {
        p: [y, v, d],
        r: [rng() * 6, 0, HALF_PI],
      };
      builder.addGeometry(b, _, M, (w, S, z) => A * (0.75 + 0.35 * valueNoise3D(w * 1.3 + m, z * 9, S * 9)));
      let E = invertGeometryFaces(cylinderGeometryWorldUv(pipeRadius - pipeThickness, pipeRadius - pipeThickness, g - 0.002, skidSegments, !0));
      builder.addGeometry(
        "steel_rust",
        E,
        M,
        (w) =>
          0.16 +
          0.5 *
            smoothstepRange(g / 2 + Math.abs(y) - 0.9, g / 2 + Math.abs(y) + 0.2, Math.abs(w - y) + Math.abs(y)),
      );
      for (let w of [1, -1])
        builder.addGeometry(
          b,
          buildRevolvedProfile(
            w > 0
              ? [
                  [pipeRadius, 0],
                  [pipeRadius - pipeThickness, 0],
                ]
              : [
                  [pipeRadius - pipeThickness, 0],
                  [pipeRadius, 0],
                ],
            skidSegments,
          ),
          {
            p: [y + (w * g) / 2, v, d],
            r: [0, 0, -HALF_PI],
          },
          A * 1.1,
        );
    }
  });
  for (let h of [-1.35, 1.5]) {
    let p = 2 * pipeRadius,
      d = skidHeight + pipeRadius + 2 * u + pipeRadius + 0.004,
      v = [],
      g = [
        [-(1.5 * p + pipeRadius + 0.004), skidHeight + pipeRadius],
        [-(0.5 * p + pipeRadius * 0.5 + 0.004), skidHeight + pipeRadius + 2 * u + pipeRadius * 0.87],
        [-0.5 * p, d],
        [0.5 * p, d],
        [0.5 * p + pipeRadius * 0.5 + 0.004, skidHeight + pipeRadius + 2 * u + pipeRadius * 0.87],
        [1.5 * p + pipeRadius + 0.004, skidHeight + pipeRadius],
        [1.5 * p, skidHeight - 0.004],
        [-1.5 * p, skidHeight - 0.004],
        [-(1.5 * p + pipeRadius + 0.004), skidHeight + pipeRadius],
      ];
    for (let x of g) v.push([h, x[1], x[0]]);
    (builder.addGeometry("steel_dark", buildRibbonStrip(v, [0.016, 0, 0]), null, 0.7),
      builder.addGeometry(
        "steel_galv",
        buildBeveledBox(0.04, 0.012, 0.05, 0.003),
        {
          p: [h, d + 0.005, 0.03],
        },
        0.8,
      ));
  }
  return (
    builder.addCurvedDecal(
      ctx.mats.label("API 5L X52  273.1 x 12.5  HEAT 40719", {
        color: "white",
        font: "stencil",
        distress: 0.5,
      }),
      pipeRadius + 0.002,
      0.2,
      {
        p: [0.9, skidHeight + pipeRadius + 2 * u, pipeRadius],
        r: [-HALF_PI + 0.9, 0, HALF_PI],
      },
      1.6,
    ),
    builder.finish()
  );
}
// ---------------------------------------------------------------------------
// 工业、散货与车辆道具注册
// ---------------------------------------------------------------------------

function registerIndustrialProps(register) {
  (register("barrel", (ctx, options = {}) => {
    let n = Math.abs(options.seed | 0) % 4;
    return buildCachedProp(`barrel|${options.color}|${!!options.lying}|${!!options.open}|${n}`, () => createBarrel(ctx, options, n));
  }),
    register("pallet", (ctx, options = {}) => {
      let n = Math.abs(options.seed | 0) % 4;
      return buildCachedProp(`pallet|${!!options.broken}|${n}`, () => createPalletProp(ctx, options, n));
    }),
    register("pallet_stack", (ctx, options = {}) => createPalletStackProp(ctx, options)),
    register("crate_wood", (ctx, options = {}) => createCrateWoodProp(ctx, options)),
    register("crate_stack", (ctx, options = {}) => createCrateStackProp(ctx, options)),
    register("ibc_tote", (ctx, options = {}) => createIbcToteProp(ctx, options)),
    register("cable_reel", (ctx, options = {}) => createCableReelProp(ctx, options)),
    register("tire_stack", (ctx, options = {}) => createTireStackProp(ctx, options)),
    register("jerry_can", (ctx, options = {}) => {
      let n = Math.abs(options.seed | 0) % 2;
      return buildCachedProp(`jerry|${options.color}|${n}`, () => createJerryCanProp(ctx, options, n));
    }),
    register("traffic_cone", (ctx, options = {}) => {
      let n = Math.abs(options.seed | 0) % 3;
      return buildCachedProp(`cone|${!!options.lying}|${n}`, () => createTrafficConeProp(ctx, options, n));
    }),
    register("gas_cylinders", (ctx, options = {}) => createGasCylindersProp(ctx, options)),
    register("pipe_stack", (ctx, options = {}) => createPipeStackProp(ctx, options)));
}
var smoothstepRange = (edge0, edge1, value) => {
  let n = clampRange((value - edge0) / (edge1 - edge0), 0, 1);
  return n * n * (3 - 2 * n);
};
// ---------------------------------------------------------------------------
// 散货与纸箱
// ---------------------------------------------------------------------------

function createTarpCargoProp(ctx, options) {
  let builder = new PropAssemblyBuilder(ctx, "tarp_cargo", options.seed || 0),
    rng = builder.rng,
    s = builder.seed * 1.7,
    o = 0.144,
    r = [
      [-1.06, -0.12, -0.58, 0.58, rng.range(0.98, 1.12)],
      [-0.06, 1.06, -0.58, 0.12, rng.range(1.32, 1.42)],
      [0.02, 0.62, 0.16, 0.58, rng.range(0.72, 0.86)],
      [0.66, 1.06, 0.18, 0.56, rng.range(0.5, 0.62)],
    ];
  for (let N of [-0.6, 0.6])
    (builder.pushTransform({
      p: [N, 0, 0],
      r: [0, 0, 0],
    }),
      buildPallet(builder, rng, {
        stamp: !1,
      }),
      builder.popTransform());
  for (let N of r) {
    let Q = N[1] - N[0],
      K = N[3] - N[2],
      ie = N[4] - o,
      F = (N[0] + N[1]) / 2,
      X = (N[2] + N[3]) / 2,
      ne = rng.range(0.7, 0.95);
    (builder.addGeometry(
      "wood_pallet",
      buildBeveledBox(Q, ie, K, 0.006),
      {
        p: [F, o + ie / 2, X],
      },
      [ne, ne * 0.95, ne * 0.88],
    ),
      builder.addGeometry(
        "wood_pallet",
        boxGeometryWorldUv(Q + 0.012, 0.07, K + 0.012),
        {
          p: [F, o + 0.04, X],
        },
        ne * 0.75,
      ));
  }
  let a = 1.9,
    l = 22,
    c = 14,
    u = -1.125,
    h = 1.125,
    f = -0.645,
    p = 0.645,
    d = 5,
    v = (N, Q) => {
      let K = 0.3;
      for (let ie of r) {
        let F = Math.max(ie[0] - N, 0, N - ie[1]),
          X = Math.max(ie[2] - Q, 0, Q - ie[3]),
          ne = Math.hypot(F, X);
        K = Math.max(K, ie[4] - 0.95 * ne - 0.9 * ne * ne);
      }
      return (
        K +
        0.016 +
        0.022 * valueNoise3D(N * 5 + s, Q * 5) +
        0.008 * Math.sin(N * 23 + Q * 7 + s) +
        0.006 * Math.sin(Q * 31 - N * 5)
      );
    },
    g = [],
    x = [],
    y = [],
    b = (N, Q) => Q * (l + 1) + N;
  for (let N = 0; N <= c; N++)
    for (let Q = 0; Q <= l; Q++) {
      let K = u + ((h - u) * Q) / l,
        ie = f + ((p - f) * N) / c;
      (g.push(K, v(K, ie), ie), x.push(K * a, ie * a));
    }
  for (let N = 0; N < c; N++)
    for (let Q = 0; Q < l; Q++) {
      let K = b(Q, N),
        ie = b(Q + 1, N),
        F = b(Q + 1, N + 1),
        X = b(Q, N + 1);
      y.push(K, X, ie, ie, X, F);
    }
  let m = [];
  for (let N = 0; N < l; N++) m.push([N, 0, 0, -1]);
  for (let N = 0; N < c; N++) m.push([l, N, 1, 0]);
  for (let N = l; N > 0; N--) m.push([N, c, 0, 1]);
  for (let N = c; N > 0; N--) m.push([0, N, -1, 0]);
  let A = m.length,
    _ = (l + 1) * (c + 1),
    M = new Map(),
    E = rng() * A;
  m.forEach((N, Q) => {
    M.set(N[0] + "," + N[1], Q);
    let K = (N[0] === 0 || N[0] === l) && (N[1] === 0 || N[1] === c),
      ie = N[2],
      F = N[3];
    K && ((ie = N[0] === 0 ? -0.707 : 0.707), (F = N[1] === 0 ? -0.707 : 0.707));
    let X = b(N[0], N[1]),
      ne = g[X * 3],
      re = g[X * 3 + 1],
      $ = g[X * 3 + 2],
      ue = Math.abs(Q - E);
    ue = Math.min(ue, A - ue);
    let me =
        0.17 +
        0.07 * Math.sin(Q * 0.55 + s) +
        0.07 * valueNoise3D(Q * 0.31 + s, 2.2) +
        0.3 * Math.exp((-ue * ue) / 14),
      ee = rng() * 6;
    for (let B = 1; B <= d; B++) {
      let P = B / d,
        V = re + (me - re) * (0.25 * P + 0.75 * P * P) - (B === 1 ? 0.02 : 0),
        Y = (N[0] === 5 || N[0] === 16) && N[2] === 0 ? 0.035 * Math.sin(Math.PI * P) : 0,
        L =
          P * (0.04 * Math.sin(Q * 1.7 + ee * 0.2) + 0.028 * Math.sin(Q * 0.83 + 1.3 + s)) +
          0.02 * P * valueNoise3D(Q * 0.8, B * 0.9 + s) -
          Y,
        Z = (B === 1 ? 0.028 : 0.04 + 0.03 * P) + L + (K ? 0.012 * P : 0),
        J = clampRange(ne + ie * Z, -1.2, 1.2),
        oe = clampRange($ + F * Z, -0.7, 0.7),
        fe = re - V;
      (g.push(J, V, oe), x.push((ne + ie * (Z + fe)) * a, ($ + F * (Z + fe)) * a));
    }
  });
  let w = (N, Q) => (Q === 0 ? b(m[N][0], m[N][1]) : _ + N * d + (Q - 1));
  for (let N = 0; N < A; N++)
    for (let Q = 0; Q < d; Q++) {
      let K = (N + 1) % A,
        ie = w(N, Q),
        F = w(K, Q),
        X = w(K, Q + 1),
        ne = w(N, Q + 1);
      y.push(ie, F, ne, F, X, ne);
    }
  let S = new THREE.BufferGeometry();
  (S.setAttribute("position", new THREE.BufferAttribute(new Float32Array(g), 3)),
    S.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(x), 2)),
    S.setIndex(y),
    S.computeVertexNormals());
  let z = S.attributes.normal,
    H = S.attributes.position,
    O = (N, Q) => [H.getX(N) + z.getX(N) * Q, H.getY(N) + z.getY(N) * Q, H.getZ(N) + z.getZ(N) * Q],
    q = [];
  for (let N of [5, 16]) {
    let Q = [],
      K = M.get(N + ",0"),
      ie = M.get(N + "," + c);
    Q.push([H.getX(w(K, d)), 0.11, -0.52]);
    for (let F = d; F >= 1; F--) Q.push(O(w(K, F), 0.007));
    for (let F = 0; F <= c; F++) Q.push(O(b(N, F), 0.007));
    for (let F = 1; F <= d; F++) Q.push(O(w(ie, F), 0.007));
    (Q.push([H.getX(w(ie, d)), 0.11, 0.52]), q.push(Q));
  }
  let U = 6,
    T = [],
    D = M.get("0," + U),
    C = M.get(l + "," + U);
  T.push([-1.1, 0.1, H.getZ(w(D, d))]);
  for (let N = d; N >= 1; N -= 2) T.push(O(w(D, N), 0.012));
  for (let N = 0; N <= l; N += 2) T.push(O(b(N, U), 0.012));
  for (let N = 1; N <= d; N += 2) T.push(O(w(C, N), 0.012));
  (T.push([1.1, 0.1, H.getZ(w(C, d))]),
    builder.addGeometry(
      builder.material("tarp", {
        doubleSide: !0,
      }),
      S,
      null,
      (N, Q, K) => {
        let ie = valueNoise3D(N * 2.3 + s, Q * 2.3, K * 2.3),
          F = valueNoise3D(N * 11, Q * 11, K * 11 + s);
        return (0.72 + 0.28 * ie) * (0.9 + 0.1 * F) * (0.8 + 0.2 * smoothstepRange(0.15, 0.6, Q));
      },
    ));
  for (let N of q) {
    builder.addGeometry("paint_orange", buildRibbonStrip(N, [0.024, 0, 0]), null, [1, 0.82, 0.5]);
    let Q = N[N.length - 4];
    (builder.addGeometry(
      "steel_worn",
      buildBeveledBox(0.065, 0.1, 0.03, 0.006),
      {
        p: [Q[0], Q[1], Q[2] + 0.014],
        r: [0.25, 0, 0],
      },
      0.8,
    ),
      builder.addGeometry(
        "steel_dark",
        buildBeveledBox(0.02, 0.09, 0.012, 0.003),
        {
          p: [Q[0] + 0.03, Q[1] + 0.06, Q[2] + 0.04],
          r: [0.9, 0, 0],
        },
        0.8,
      ));
  }
  builder.addGeometry("rope", tubeGeometryAlongCurve(T, 0.009, 4, !1, 0.5), null, 0.85);
  let G = [2.4, 1.5, 1.4],
    j = Math.max(...r.map((N) => N[4])) + 0.04;
  return builder.finish({
    size: G,
    colliders: [
      {
        min: [-1.2, 0, -0.7],
        max: [1.2, j, 0.7],
        surface: "dirt",
      },
    ],
  });
}
// ---------------------------------------------------------------------------
// 沙袋与叉车车轮
// ---------------------------------------------------------------------------

function buildSandbagMesh(width, height, depth, random) {
  let s = deleteGeometryGroup(buildBeveledBoxUv(width, height, depth, Math.min(height * 0.46, 0.075), 3, 3, 3), 3),
    o = random() * 9,
    r = random.range(-0.05, 0.05),
    a = random.range(0.4, 1);
  return (
    mutateGeometryPositions(s, (l) => {
      let c = l.x / (width / 2),
        u = l.z / (depth / 2),
        h = l.y / (height / 2),
        f = 1 - 0.22 * Math.pow(Math.abs(c), 2.5);
      ((l.z *= f * (h < 0 ? 1.05 : 1)),
        (l.y = (l.y + height / 2) * (1 - 0.3 * Math.pow(Math.abs(c), 3)) - height / 2),
        h > 0 && (l.y += 0.016 * Math.cos(HALF_PI * c) * Math.cos(HALF_PI * u)),
        (l.y -= a * 0.018 * Math.abs(c) * Math.abs(c) * (h > -0.9 ? 1 : 0) + r * l.x * 0.3));
      let p = valueNoise3D(l.x * 9 + o, l.y * 9, l.z * 9 + o) - 0.5;
      ((l.x += p * 0.014), (l.z += p * 0.016), h > -0.9 && (l.y += p * 0.014));
    }),
    recomputeSmoothNormals(s)
  );
}
function createSandbagsProp(ctx, options) {
  let builder = new PropAssemblyBuilder(ctx, "sandbags", options.seed || 0),
    rng = builder.rng,
    random = 0.18,
    o = clampRange(options.courses | 0 || 5, 1, 7),
    r = builder.material(K3[0], K3[1]),
    a = (l, c, u, h) => {
      let f = random * rng.range(1.02, 1.12),
        p = rng() < 0.3 ? rng.range(0.55, 0.75) : rng.range(0.82, 1),
        d = rng() * 30,
        v = {
          p: [u[0] + rng.range(-0.012, 0.012), u[1] + f / 2 - 0.004, u[2] + rng.range(-0.012, 0.012)],
          r: [rng.range(-0.03, 0.03), h + rng.range(-0.06, 0.06), 0],
        };
      builder.addGeometry(r, buildSandbagMesh(l, f, c, rng), v, (g, x, y) => {
        let b = valueNoise3D(g * 7 + d, x * 7, y * 7);
        return [p * (0.85 + 0.15 * b), p * (0.84 + 0.15 * b), p * (0.8 + 0.16 * b)];
      });
      for (let g of [1, -1])
        builder.addGeometry(
          r,
          buildRibbonStrip(
            [
              [g * (l / 2 - 0.004), rng.range(-0.008, 0.008), -c * 0.27],
              [g * (l / 2 - 0.002), rng.range(-0.008, 0.008), c * 0.27],
            ],
            [g * 0.009, 0.001, 0],
          ),
          v,
          p * 0.9,
        );
    };
  for (let l = 0; l < o; l++) {
    let c = l * random,
      u = l === o - 1;
    if (l % 2 === 0)
      for (let h = 0; h < 3; h++)
        for (let f of [1, -1])
          (u && h === 2 && f === 1 && o > 2) || a(0.655, 0.3, [(h - 1) * 0.655, c, f * 0.148], 0);
    else
      for (let h = 0; h < 5; h++)
        (u && h === 0 && o > 2) || a(0.585, 0.385, [(h - 2) * 0.392, c, 0], HALF_PI);
  }
  return builder.finish({
    size: [2, o * random, 0.6],
    surface: "dirt",
  });
}
var K3 = [
  "glove_fabric",
  {
    color: 9207134,
  },
];
function addCardboardBox(
  builder,
  width,
  height,
  depth,
  transform,
  {
    crush: crush = 0,
    damp: damp = 0.3,
    open: open = !1,
    tape: tape = !0,
    label: labelText = "",
    arrow: arrow = !1,
    tint: tint = 1,
  } = {},
) {
  let rng = builder.rng,
    ctx = builder.ctx,
    noiseSeed = rng() * 40;
  builder.pushTransform(transform);
  let v = (_) => {
      if (!crush) return;
      let M = clampRange(_.y / height, 0, 1),
        E = M * M;
      ((_.y -=
        crush *
        height *
        0.32 *
        E *
        (0.55 + 0.45 * Math.cos(((PI * _.x) / width) * 0.9 + 0.5)) *
        (0.8 + 0.2 * Math.cos((PI * _.z) / depth))),
        (_.z *= 1 + 0.1 * crush * Math.sin(PI * M)),
        (_.x += 0.12 * crush * height * M + 0.02 * crush * Math.sin(PI * M) * Math.sign(_.x)));
    },
    g = buildBeveledBoxUv(width, height, depth, 0.007, 4, 5, 4, "bottom");
  (open && deleteGeometryGroup(g, 2), crush && (mutateGeometryPositions(g, v), recomputeSmoothNormals(g)));
  let x = damp * height,
    y = (_, M, E) => {
      let w = valueNoise3D(_ * 6 + noiseSeed, M * 3, E * 6 + noiseSeed),
        S = smoothstepRange(x - 0.03, x + 0.04, M + 0.08 * (w - 0.5)),
        z = (0.86 + 0.14 * valueNoise3D(_ * 13, M * 13 + noiseSeed, E * 13)) * tint;
      return [z * (0.5 + 0.5 * S), z * (0.47 + 0.53 * S), z * (0.42 + 0.58 * S)];
    };
  {
    let _ = g.attributes.position,
      M = new Float32Array(_.count * 3);
    for (let E = 0; E < _.count; E++) {
      let w = y(_.getX(E), _.getY(E), _.getZ(E));
      ((M[E * 3] = w[0]), (M[E * 3 + 1] = w[1]), (M[E * 3 + 2] = w[2]));
    }
    g.setAttribute("color", new THREE.BufferAttribute(M, 3));
  }
  builder.addGeometry("cardboard", g);
  let b = 0.0025;
  if (open) {
    let _ = Math.min(0.16, height * 0.6);
    builder.addGeometry(
      "cardboard",
      buildOffsetUvPlane(width - 0.012, depth - 0.012),
      {
        p: [0, height - _, 0],
        r: [-HALF_PI, 0, 0],
      },
      0.45 * tint,
    );
    for (let [E, w, S] of [
      [0, width, depth / 2],
      [PI, width, depth / 2],
      [HALF_PI, depth, width / 2],
      [-HALF_PI, depth, width / 2],
    ])
      builder.addGeometry(
        "cardboard",
        invertGeometryFaces(buildOffsetUvPlane(w - 0.012, _)),
        {
          p: [Math.sin(E) * (S - 0.006), height - _ / 2, Math.cos(E) * (S - 0.006)],
          r: [0, E, 0],
        },
        0.55 * tint,
      );
    let M = (E, w, S) => {
      let z = Math.sin(S),
        H = Math.cos(S);
      return [E, w, z, H];
    };
    for (let E of [1, -1]) {
      let w = rng.range(0.3, 1.9),
        S = depth / 2 - 0.01;
      builder.addGeometry(
        "cardboard",
        buildRibbonStrip(
          [
            [0, height, (E * depth) / 2],
            [0, height + Math.sin(w) * S * 0.5, E * (depth / 2 + Math.cos(w) * S * 0.5)],
            [0, height + Math.sin(w) * S, E * (depth / 2 + Math.cos(w) * S + 0.01)],
          ],
          [width / 2 - 0.004, 0, 0],
        ),
        null,
        0.9 * tint,
      );
    }
    for (let E of [1, -1]) {
      let w = rng.range(0.9, 2.3),
        S = depth / 2 - 0.02;
      builder.addGeometry(
        "cardboard",
        buildRibbonStrip(
          [
            [(E * width) / 2, height, 0],
            [E * (width / 2 + Math.cos(w) * S), height + Math.sin(w) * S, 0],
          ],
          [0, 0, depth / 2 - 0.004],
        ),
        null,
        0.82 * tint,
      );
    }
  } else if (tape) {
    let M = [];
    M.push([-width / 2 - b, height - 0.075, 0]);
    for (let w = 0; w <= 8; w++) M.push([(-0.5 + w / 8) * (width + 2 * b), height + b, 0]);
    M.push([width / 2 + b, height - 0.075, 0]);
    let E = new THREE.Vector3();
    for (let w of M)
      (E.set(w[0], w[1], w[2]), v(E), (w[0] = E.x), (w[1] = E.y + (crush ? 0.004 : 0)), (w[2] = E.z));
    builder.addGeometry("polymer_tan", buildRibbonStrip(M, [0, 0, 0.025], !1), null, 0.9);
  }
  let m = depth / 2 + b,
    A = Math.min(0.055, height * 0.2);
  if (
    (labelText &&
      !crush &&
      (builder.addLabel(
        labelText,
        {
          color: "black",
          font: "sans",
          distress: 0.3,
        },
        width * 0.6,
        A,
        {
          p: [-width * 0.1, height * 0.62, m],
        },
      ),
      builder.addGeometry(
        "paint_white",
        buildOffsetUvPlane(0.11, 0.075),
        {
          p: [width * 0.26, height * 0.3, m - 0.001],
        },
        0.9,
        {
          cast: !1,
        },
      ),
      builder.addDecal(ctx.mats.decal("numbers_0_9"), 0.095, {
        p: [width * 0.26, height * 0.3, m + 6e-4],
      })),
    arrow && !crush)
  )
    for (let _ of [1, -1])
      builder.addDecal(ctx.mats.decal("arrow"), Math.min(0.09, height * 0.3), {
        p: [_ * (width / 2 + b), height * 0.55, _ * depth * 0.2],
        r: [0, _ * HALF_PI, HALF_PI],
      });
  builder.popTransform();
}
function createCardboardBoxesProp(ctx, options) {
  let builder = new PropAssemblyBuilder(ctx, "cardboard_boxes", options.seed || 0),
    rng = builder.rng,
    s = () => rng.range(-0.015, 0.015),
    o = () => rng.range(0.82, 1);
  return (
    addCardboardBox(
      builder,
      0.5,
      0.38,
      0.44,
      {
        p: [-0.23 + s(), 0, -0.16 + s()],
        r: [0, rng.range(-0.05, 0.05), 0],
      },
      {
        damp: 0.45,
        label: "易碎物品",
        arrow: !0,
        tint: o(),
      },
    ),
    addCardboardBox(
      builder,
      0.42,
      0.33,
      0.4,
      {
        p: [0.26 + s(), 0, -0.17 + s()],
        r: [0, rng.range(-0.08, 0.08), 0],
      },
      {
        damp: 0.5,
        label: "保持干燥",
        tint: o(),
      },
    ),
    addCardboardBox(
      builder,
      0.46,
      0.28,
      0.4,
      {
        p: [-0.24 + s(), 0.38, -0.15 + s()],
        r: [0, rng.range(-0.2, 0.2), 0],
      },
      {
        crush: 1,
        damp: 0.75,
        tint: o() * 0.92,
      },
    ),
    addCardboardBox(
      builder,
      0.33,
      0.26,
      0.32,
      {
        p: [0.27 + s(), 0.33, -0.18 + s()],
        r: [0, rng.range(-0.3, 0.3), 0],
      },
      {
        open: !0,
        damp: 0.1,
        label: "",
        arrow: !0,
        tint: o(),
      },
    ),
    addCardboardBox(
      builder,
      0.3,
      0.16,
      0.24,
      {
        p: [-0.26 + s(), 0.565, -0.16 + s()],
        r: [0.03, rng.range(-0.5, 0.5), -0.09],
      },
      {
        damp: 0.2,
        label: "HX-2291",
        tint: o(),
      },
    ),
    addCardboardBox(
      builder,
      0.36,
      0.26,
      0.3,
      {
        p: [0.06 + s(), 0.105, 0.2],
        r: [0.62, rng.range(-0.25, 0.25), 0],
      },
      {
        damp: 0.9,
        crush: 0.25,
        tint: o() * 0.85,
      },
    ),
    builder.finish()
  );
}
function registerCargoProps(register) {
  (register("tarp_cargo", (ctx, options = {}) => createTarpCargoProp(ctx, options)),
    register("sandbags", (ctx, options = {}) => createSandbagsProp(ctx, options)),
    register("cardboard_boxes", (ctx, options = {}) => createCardboardBoxesProp(ctx, options)));
}
var beamBoxQuaternion = new THREE.Quaternion(),
  UP_DIRECTION = new THREE.Vector3(0, 1, 0),
  beamBoxDirection = new THREE.Vector3(),
  beamBoxMatrix = new THREE.Matrix4();
function buildBeamBetween(from, toPoint, width, height, chamfer = 0.006, box = !1) {
  beamBoxDirection.set(toPoint[0] - from[0], toPoint[1] - from[1], toPoint[2] - from[2]);
  let r = beamBoxDirection.length();
  beamBoxDirection.normalize();
  let a = box ? boxGeometryWorldUv(width, r, height) : buildBeveledBox(width, r, height, chamfer);
  return (
    beamBoxQuaternion.setFromUnitVectors(UP_DIRECTION, beamBoxDirection),
    beamBoxMatrix.compose(
      new THREE.Vector3((from[0] + toPoint[0]) / 2, (from[1] + toPoint[1]) / 2, (from[2] + toPoint[2]) / 2),
      beamBoxQuaternion,
      new THREE.Vector3(1, 1, 1),
    ),
    a.applyMatrix4(beamBoxMatrix),
    a
  );
}
var ensureCounterClockwise = (polygon) => {
  let e = 0;
  for (let t = 0; t < polygon.length; t++) {
    let n = polygon[t],
      s = polygon[(t + 1) % polygon.length];
    e += n[0] * s[1] - s[0] * n[1];
  }
  return e < 0 ? polygon.slice().reverse() : polygon;
};
function addForkliftWheel(builder, wheelX, tireRadius, tireWidth, centerY, side, hubRadius, segments, unused, random) {
  let u = buildTireProfile(tireRadius, tireWidth, hubRadius, segments);
  (builder.pushTransform({
    p: [wheelX, tireRadius, side > 0 ? centerY - tireWidth / 2 : -(centerY - tireWidth / 2)],
    r: [side > 0 ? HALF_PI : -HALF_PI, 0, 0],
  }),
    builder.pushTransform({
      r: [0, random() * 6, 0],
    }));
  let h = random() * 20;
  builder.addGeometry("tire", u, null, (p, d, v) => {
    let g = Math.hypot(p, v);
    return g < hubRadius + 0.01 ? 0.45 : 0.78 + 0.22 * valueNoise3D(Math.atan2(v, p) * 3 + h, g * 30);
  });
  let f = tireWidth * 0.8;
  (builder.addGeometry(
    "paint_yellow",
    buildRevolvedProfile(
      [
        [hubRadius + 0.006, f + 0.012],
        [hubRadius - 0.012, f + 0.016],
        [hubRadius - 0.03, f - 0.02],
        [hubRadius * 0.62, f - 0.05],
        [hubRadius * 0.5, f - 0.02],
        [hubRadius * 0.42, f - 0.012],
        [0, f - 0.012],
      ],
      14,
    ),
    null,
    (p, d, v) => (Math.hypot(p, v) > hubRadius * 0.7 ? [0.55, 0.5, 0.42] : [0.8, 0.78, 0.7]),
  ),
    builder.addGeometry(
      "steel_dark",
      buildRevolvedProfile(
        [
          [0, tireWidth * 0.2],
          [hubRadius + 0.004, tireWidth * 0.2],
        ],
        10,
      ),
      null,
      0.4,
    ),
    builder.addGeometry(
      "steel_dark",
      cylinderGeometryWorldUv(hubRadius * 0.2, hubRadius * 0.24, 0.035, 8),
      {
        p: [0, f, 0],
      },
      0.7,
    ));
  for (let p = 0; p < 6; p++) {
    let d = (p * PI) / 3;
    builder.addGeometry(
      "steel_galv",
      cylinderGeometryWorldUv(0.011, 0.012, 0.016, 6),
      {
        p: [Math.cos(d) * hubRadius * 0.33, f - 0.006, Math.sin(d) * hubRadius * 0.33],
      },
      random.range(0.5, 0.8),
    );
  }
  (builder.popTransform(), builder.popTransform());
}
// ---------------------------------------------------------------------------
// 车辆与作业设备
// ---------------------------------------------------------------------------

function createForkliftProp(ctx, options) {
  let builder = new PropAssemblyBuilder(ctx, "forklift", options.seed || 0),
    rng = builder.rng,
    forksUp = clampRange(+options.forksUp || 0, 0, 1),
    forkLift = forksUp * 1.5,
    halfLift = forkLift / 2,
    [paintColor, accentColor] = resolvePaintColor(options.color, "yellow"),
    tint = (K = 1) => (typeof accentColor == "number" ? accentColor * K : accentColor.map((ie) => ie * K)),
    steel = "steel_dark",
    randomTint = () => rng.range(0.68, 0.95),
    number = options.number || ["04", "07", "12", "22"][builder.seed % 4],
    frontWheelRadius = 0.33,
    frontWheelWidth = 0.23,
    frontWheelX = 0.22,
    frontWheelY = 0.47,
    rearWheelRadius = 0.27,
    rearWheelWidth = 0.18,
    rearWheelX = -1.1,
    rearWheelY = 0.46;
  for (let K of [1, -1])
    (addForkliftWheel(builder, frontWheelX, frontWheelRadius, frontWheelWidth, frontWheelY, K, 0.195, 24, 0, rng), addForkliftWheel(builder, rearWheelX, rearWheelRadius, rearWheelWidth, rearWheelY, K, 0.155, 20, 0, rng));
  (builder.addGeometry(steel, buildCylinderBetween([frontWheelX, frontWheelRadius, -0.4], [frontWheelX, frontWheelRadius, 0.4], 0.07, 8), null, 0.5),
    builder.addGeometry(
      steel,
      buildBeveledBox(0.12, 0.1, 0.78, 0.01),
      {
        p: [rearWheelX, rearWheelRadius, 0],
      },
      0.5,
    ),
    builder.addGeometry(
      steel,
      buildBeveledBox(1.95, 0.34, 0.68, 0.02),
      {
        p: [-0.425, 0.37, 0],
      },
      0.55,
    ));
  for (let K of [1, -1]) {
    (builder.addGeometry(
      paintColor,
      buildBeveledBox(0.6, 0.3, 0.17, 0.02),
      {
        p: [-0.47, 0.4, K * 0.42],
      },
      tint(0.92),
    ),
      builder.addGeometry(
        "diamond_plate",
        buildBeveledBox(0.3, 0.012, 0.16, 0.003),
        {
          p: [-0.32, 0.556, K * 0.42],
        },
        0.7,
      ),
      builder.addGeometry(
        steel,
        cylinderGeometryWorldUv(0.03, 0.03, 0.02, 8),
        {
          p: [-0.62, 0.56, K * 0.42],
        },
        0.6,
      ));
    let ie = [],
      F = frontWheelRadius + 0.035,
      X = frontWheelRadius + 0.06;
    for (let ne = 0; ne <= 7; ne++) {
      let re = 0.12 + ((PI - 0.5) * ne) / 7;
      ie.push([frontWheelX + Math.cos(re) * X, frontWheelRadius + Math.sin(re) * X]);
    }
    for (let ne = 7; ne >= 0; ne--) {
      let re = 0.12 + ((PI - 0.5) * ne) / 7;
      ie.push([frontWheelX + Math.cos(re) * F, frontWheelRadius + Math.sin(re) * F]);
    }
    builder.addGeometry(
      paintColor,
      buildExtrudedPrism(ie, 0.27, {
        soft: 0.7,
      }),
      {
        p: [0, 0, K * 0.475],
      },
      tint(0.95),
    );
  }
  builder.addGeometry(
    "diamond_plate",
    boxGeometryWorldUv(0.66, 0.016, 0.68),
    {
      p: [0.2, 0.548, 0],
    },
    0.6,
  );
  for (let K of [-0.12, 0.1])
    builder.addGeometry(
      "rubber",
      buildBeveledBox(0.1, 0.02, 0.07, 0.006),
      {
        p: [0.33, 0.6, K],
        r: [0, 0, 0.5],
      },
      0.8,
    );
  let A = buildBeveledBoxUv(0.62, 0.63, 1.12, 0.12, 3, 3, 3);
  (mutateGeometryPositions(A, (K) => {
    if (K.y > 0.1) {
      let ie = (K.y - 0.1) / 0.215;
      K.x += 0.03 * ie * (K.x < 0 ? 1 : 0);
    }
  }),
    builder.addGeometry(
      paintColor,
      recomputeSmoothNormals(A),
      {
        p: [-1.39, 0.915, 0],
      },
      tint(0.97),
    ),
    builder.addGeometry(
      paintColor,
      buildBeveledBox(0.56, 0.37, 0.64, 0.05),
      {
        p: [-1.4, 0.43, 0],
      },
      tint(0.85),
    ),
    builder.addGeometry(
      "hazard_stripes",
      buildBeveledBox(0.014, 0.085, 0.84, 0.004),
      {
        p: [-1.702, 0.77, 0],
      },
      0.95,
    ),
    builder.addLabel(
      number,
      {
        color: "black",
        font: "stencil",
        distress: 0.35,
      },
      0.4,
      0.2,
      {
        p: [-1.703, 0.96, 0],
        r: [0, -HALF_PI, 0],
      },
    ));
  for (let K of [1, -1])
    (builder.addGeometry(
      ctx.mats.emissive(16722450, 0.16),
      buildBeveledBox(0.012, 0.05, 0.11, 0.004),
      {
        p: [-1.69, 1.1, K * 0.37],
      },
      1,
      {
        raw: !0,
      },
    ),
      builder.addGeometry(
        steel,
        buildBeveledBox(0.016, 0.066, 0.126, 0.004),
        {
          p: [-1.684, 1.1, K * 0.37],
        },
        0.4,
      ),
      builder.addLabel(
        "铁锚",
        {
          color: "black",
          font: "sans",
          distress: 0.3,
        },
        0.42,
        0.085,
        {
          p: [-1.39, 0.99, K * 0.5625],
          r: [0, K > 0 ? 0 : PI, 0],
        },
      ),
      builder.addGeometry(
        steel,
        buildBeveledBox(0.06, 0.05, 0.02, 0.004),
        {
          p: [-1.67, 0.44, K * 0.05],
        },
        0.5,
      ));
  (builder.addGeometry(
    "steel_worn",
    cylinderGeometryWorldUv(0.02, 0.02, 0.13, 8),
    {
      p: [-1.68, 0.44, 0],
    },
    0.7,
  ),
    builder.addGeometry(
      paintColor,
      buildBeveledBox(0.98, 0.46, 0.94, 0.04),
      {
        p: [-0.59, 0.79, 0],
      },
      tint(),
    ));
  for (let K of [1, -1]) {
    (builder.addLabel(
      number,
      {
        color: "black",
        font: "stencil",
        distress: 0.35,
      },
      0.3,
      0.19,
      {
        p: [-0.84, 0.8, K * 0.4715],
        r: [0, K > 0 ? 0 : PI, 0],
      },
    ),
      builder.addGeometry(
        steel,
        boxGeometryWorldUv(0.34, 0.2, 0.004),
        {
          p: [-0.36, 0.8, K * 0.47],
        },
        0.2,
      ));
    for (let ie = 0; ie < 5; ie++)
      builder.addGeometry(
        paintColor,
        boxGeometryWorldUv(0.34, 0.03, 0.006),
        {
          p: [-0.36, 0.72 + ie * 0.04, K * 0.474],
          r: [K * 0.5, 0, 0],
        },
        tint(0.85),
      );
  }
  builder.addGeometry(
    steel,
    buildBeveledBox(0.4, 0.05, 0.4, 0.01),
    {
      p: [-0.54, 1.045, 0],
    },
    0.5,
  );
  let _ = buildBeveledBoxUv(0.46, 0.1, 0.46, 0.04, 3, 3, 3);
  (mutateGeometryPositions(_, (K) => {
    K.y > 0 && (K.y -= 0.018 * Math.cos(K.x * 5) * Math.cos(K.z * 5));
  }),
    builder.addGeometry(
      "rubber",
      recomputeSmoothNormals(_),
      {
        p: [-0.53, 1.115, 0],
      },
      1,
    ));
  let M = buildBeveledBoxUv(0.1, 0.5, 0.44, 0.04, 3, 4, 3);
  (mutateGeometryPositions(M, (K) => {
    K.x > 0 && (K.x -= 0.02 * Math.cos(K.z * 5.5));
  }),
    builder.addGeometry(
      "rubber",
      recomputeSmoothNormals(M),
      {
        p: [-0.8, 1.39, 0],
        r: [0, 0, 0.16],
      },
      1,
    ));
  for (let K of [1, -1])
    builder.addGeometry(steel, buildBeamBetween([-0.78, 1.08, K * 0.24], [-0.82, 1.3, K * 0.24], 0.03, 0.012, 0.004), null, 0.5);
  builder.addGeometry(
    paintColor,
    buildExtrudedPrism(
      [
        [0.2, 0.55],
        [0.54, 0.55],
        [0.54, 1],
        [0.46, 1.12],
        [0.3, 1.14],
        [0.21, 1.02],
      ],
      0.7,
      {
        soft: 0.5,
      },
    ),
    null,
    tint(),
  );
  let E = Math.atan2(0.12, 0.09);
  (builder.pushTransform({
    p: [0.253, 1.082, 0],
    r: [0, 0, E],
  }),
    builder.addGeometry(
      steel,
      buildBeveledBox(0.012, 0.13, 0.44, 0.004),
      {
        p: [-0.006, 0, 0],
      },
      0.45,
    ),
    builder.addGeometry(
      ctx.mats.emissive(9429168, 0.3),
      buildDecalPlane(0.09, 0.05),
      {
        p: [-0.0135, 0.01, 0.1],
        r: [0, -HALF_PI, 0],
      },
      1,
      {
        raw: !0,
        cast: !1,
      },
    ),
    builder.addDecal(ctx.mats.decal("csc_plate"), 0.09, {
      p: [-0.0135, 0, -0.12],
      r: [0, -HALF_PI, 0],
    }),
    builder.addGeometry(
      "plastic_red",
      cylinderGeometryWorldUv(0.016, 0.016, 0.02, 8),
      {
        p: [-0.02, 0, 0.19],
        r: [0, 0, HALF_PI],
      },
      0.9,
    ),
    builder.addGeometry(
      "steel_bare",
      cylinderGeometryWorldUv(0.009, 0.009, 0.02, 6),
      {
        p: [-0.018, -0.03, -0.01],
        r: [0, 0, HALF_PI],
      },
      0.9,
    ),
    builder.popTransform());
  let w = [0.3, 1.1, 0.04],
    S = [0.1, 1.31, 0.04];
  (builder.addGeometry(steel, buildCylinderBetween(w, S, 0.024, 8), null, 0.5),
    builder.pushTransform({
      p: S,
      r: [0, 0, Math.atan2(S[1] - w[1], S[0] - w[0])],
    }),
    builder.addGeometry(
      "rubber",
      buildTorusWorldUv(0.165, 0.014, 6, 18),
      {
        r: [0, HALF_PI, 0],
      },
      1,
    ));
  for (let K = 0; K < 3; K++) {
    let ie = (K * PI * 2) / 3 + 0.5;
    builder.addGeometry(steel, buildCylinderBetween([-0.01, 0, 0], [0, Math.cos(ie) * 0.16, Math.sin(ie) * 0.16], 0.009, 5), null, 0.5);
  }
  (builder.addGeometry(
    steel,
    cylinderGeometryWorldUv(0.035, 0.04, 0.03, 10),
    {
      p: [-0.005, 0, 0],
      r: [0, 0, HALF_PI],
    },
    0.5,
  ),
    builder.addGeometry(
      "rubber",
      cylinderGeometryWorldUv(0.016, 0.014, 0.045, 8),
      {
        p: [0.03, 0.16, 0.02],
        r: [0, 0, HALF_PI],
      },
      1,
    ),
    builder.popTransform());
  for (let K = 0; K < 3; K++) {
    let ie = -0.2 - K * 0.055,
      F = [0.33, 1.12, ie],
      X = [0.25 - K * 0.012, 1.3 - K * 0.01, ie - 0.01];
    (builder.addGeometry("steel_bare", buildCylinderBetween(F, X, 0.007, 5), null, 0.8),
      builder.addGeometry(
        "rubber",
        buildSphereWorldUv(0.02, 7, 5),
        {
          p: X,
        },
        1,
      ));
  }
  {
    let K = [0.3, 1.1, 0.27],
      ie = [0.2, 1.24, 0.29];
    (builder.addGeometry("steel_bare", buildCylinderBetween(K, ie, 0.008, 5), null, 0.8),
      builder.addGeometry(
        "plastic_red",
        cylinderGeometryWorldUv(0.016, 0.016, 0.07, 7),
        {
          p: ie,
          r: [0, 0, 0.6],
        },
        0.9,
      ));
  }
  let z = 2.045,
    H = [];
  for (let K of [1, -1]) {
    let ie = [0.47, 1.08, K * 0.4],
      F = [0.27, z, K * 0.46],
      X = [-1, 1, K * 0.44],
      ne = [-0.95, z, K * 0.46];
    (builder.addGeometry(steel, buildBeamBetween(ie, F, 0.06, 0.05, 0.01), null, randomTint()),
      builder.addGeometry(steel, buildBeamBetween(X, ne, 0.06, 0.05, 0.01), null, randomTint()),
      builder.addGeometry(steel, buildBeamBetween([0.3, z, K * 0.46], [-0.98, z, K * 0.46], 0.05, 0.06, 0.01), null, randomTint()),
      builder.addGeometry(
        steel,
        buildBeveledBox(0.09, 0.012, 0.08, 0.003),
        {
          p: [0.47, 1.085, K * 0.4],
        },
        0.5,
      ),
      builder.addGeometry(
        steel,
        buildBeveledBox(0.09, 0.012, 0.08, 0.003),
        {
          p: [-1, 1.024, K * 0.44],
        },
        0.5,
      ));
    let re = 0.36,
      $ = 1.66;
    (builder.addGeometry(
      steel,
      buildBeveledBoxUv(0.085, 0.1, 0.13, 0.02, 3, 3, 3),
      {
        p: [re + 0.045, $, K * 0.47],
      },
      0.45,
    ),
      builder.addGeometry(
        ctx.mats.emissive(16773330, 0.7),
        buildBeveledBox(0.006, 0.075, 0.105, 0.002),
        {
          p: [re + 0.089, $, K * 0.47],
        },
        1,
        {
          raw: !0,
        },
      ),
      builder.addGeometry(steel, buildCylinderBetween([0.385, 1.5, K * 0.42], [0.42, 1.52, K * 0.57], 0.008, 5), null, 0.5),
      builder.addGeometry(
        steel,
        buildBeveledBox(0.022, 0.17, 0.1, 0.006),
        {
          p: [0.42, 1.52, K * 0.573],
          r: [0, K * 0.25, 0],
        },
        0.5,
      ),
      builder.addGeometry(
        "steel_bare",
        boxGeometryWorldUv(0.002, 0.15, 0.084),
        {
          p: [0.408, 1.52, K * 0.57],
          r: [0, K * 0.25, 0],
        },
        1,
      ),
      H.push(
        {
          min: [-1.03, 1, K > 0 ? 0.41 : -0.5],
          max: [-0.92, z, K > 0 ? 0.5 : -0.41],
          surface: "metal",
        },
        {
          min: [0.24, 1.08, K > 0 ? 0.37 : -0.5],
          max: [0.5, z, K > 0 ? 0.5 : -0.37],
          surface: "metal",
        },
      ));
  }
  for (let K of [0.28, -0.96])
    builder.addGeometry(
      steel,
      buildBeveledBox(0.05, 0.06, 0.92, 0.01),
      {
        p: [K, z, 0],
      },
      randomTint(),
    );
  for (let K = 0; K < 8; K++)
    builder.addGeometry(
      steel,
      buildBeveledBox(0.03, 0.028, 0.9, 0.006),
      {
        p: [-0.83 + K * 0.139, z + 0.012, 0],
      },
      randomTint(),
    );
  (builder.addGeometry(
    steel,
    tubeGeometryAlongCurve(
      [
        [0.44, 1.2, 0.44],
        [0.47, 1.25, 0.49],
        [0.41, 1.55, 0.5],
        [0.36, 1.6, 0.455],
      ],
      0.011,
      5,
      !1,
      0.5,
    ),
    null,
    0.5,
  ),
    builder.addGeometry(
      steel,
      cylinderGeometryWorldUv(0.045, 0.05, 0.03, 10),
      {
        p: [-0.86, z + 0.045, 0.3],
      },
      0.5,
    ),
    builder.addGeometry(
      ctx.mats.emissive(16747026, 0.9),
      buildRevolvedProfile(
        [
          [0.04, 0],
          [0.04, 0.06],
          [0.03, 0.082],
          [0, 0.09],
        ],
        10,
      ),
      {
        p: [-0.86, z + 0.06, 0.3],
      },
      1,
      {
        raw: !0,
      },
    ));
  let O = -1.4,
    q = 1.23 + 0.05 + 0.155;
  for (let K of [-0.2, 0.2])
    (builder.addGeometry(
      steel,
      buildBeveledBox(0.3, 0.07, 0.04, 0.008),
      {
        p: [O, 1.262, K],
      },
      0.5,
    ),
      builder.addGeometry(
        steel,
        cylinderGeometryWorldUv(0.159, 0.159, 0.035, 16, !0),
        {
          p: [O, q, K],
          r: [HALF_PI, 0, 0],
        },
        0.35,
      ));
  (builder.addGeometry(
    "steel_galv",
    buildRevolvedProfile(
      [
        [0, -0.37],
        [0.08, -0.36],
        [0.132, -0.33],
        [0.155, -0.27],
        [0.155, 0.27],
        [0.132, 0.33],
        [0.08, 0.36],
        [0, 0.37],
      ],
      16,
    ),
    {
      p: [O, q, 0],
      r: [HALF_PI, 0, 0],
    },
    (K, ie, F) => 0.8 + 0.2 * valueNoise3D(K * 8, ie * 8, F * 8),
  ),
    builder.addGeometry(
      "steel_galv",
      cylinderGeometryWorldUv(0.09, 0.09, 0.07, 12, !0),
      {
        p: [O, q, 0.39],
        r: [HALF_PI, 0, 0],
      },
      0.7,
    ),
    builder.addGeometry(
      "steel_galv",
      cylinderGeometryWorldUv(0.02, 0.02, 0.05, 8),
      {
        p: [O, q, 0.39],
        r: [HALF_PI, 0, 0],
      },
      0.9,
    ),
    builder.addGeometry(
      "rubber",
      tubeGeometryAlongCurve(
        [
          [O, q, 0.41],
          [O + 0.05, q - 0.02, 0.46],
          [O + 0.2, q - 0.15, 0.44],
          [-1.07, 1.1, 0.38],
          [-1, 0.98, 0.36],
        ],
        0.012,
        5,
        !1,
        0.5,
      ),
      null,
      1,
    ),
    builder.pushTransform({
      p: [O, q, 0],
      r: [0, 0, 0.7],
    }),
    builder.addCurvedDecal(ctx.mats.decal("hazard_flammable"), 0.157, 0.12, {
      p: [0, 0, -0.05],
      r: [-HALF_PI, 0, 0],
    }),
    builder.addCurvedDecal(
      ctx.mats.label("液化气", {
        color: "red",
        font: "stencil",
        distress: 0.3,
      }),
      0.157,
      0.16,
      {
        p: [0, 0, 0.14],
        r: [-HALF_PI, 0, 0],
      },
    ),
    builder.popTransform());
  let U = 0.6,
    T = 0.73,
    D = 0.375,
    C = 0.08,
    G = 2.02;
  for (let K of [1, -1]) {
    let ie = K * D,
      F = [
        [U, ie],
        [T, ie],
        [T, ie - K * 0.065],
        [T - 0.014, ie - K * 0.065],
        [T - 0.014, ie - K * 0.014],
        [U + 0.014, ie - K * 0.014],
        [U + 0.014, ie - K * 0.065],
        [U, ie - K * 0.065],
      ];
    (builder.addGeometry(
      steel,
      buildExtrudedPrism(ensureCounterClockwise(F.map((P) => [P[0], -P[1]])), G - C, {
        soft: 0,
      }),
      {
        p: [0, (C + G) / 2, 0],
        r: [-HALF_PI, 0, 0],
      },
      randomTint(),
    ),
      builder.addGeometry(
        steel,
        buildBeveledBox(0.085, 1.86, 0.036, 0.006),
        {
          p: [0.665, 0.13 + halfLift + 0.93, K * 0.335],
        },
        randomTint() * 1.25,
      ),
      builder.addDecal(ctx.mats.decal("hazard_general"), 0.1, {
        p: [0.665, 1.3, K * (D + 0.002)],
        r: [0, K > 0 ? 0 : PI, 0],
      }));
    let X = [0.36, 0.66, K * 0.3],
      ne = [0.6, 0.86, K * 0.33],
      re = [0.5, 0.777, K * 0.317];
    (builder.addGeometry(steel, buildCylinderBetween(X, re, 0.034, 8, !0), null, 0.55),
      builder.addGeometry("steel_bare", buildCylinderBetween(re, ne, 0.018, 6), null, 1));
    let $ = K * 0.13,
      ue = 1.9 + halfLift,
      me = 0.055,
      ee = [
        [0.725, 0.5 + forkLift, $],
        [0.725, ue, $],
      ];
    for (let P = 0.5; P < PI; P += 0.55)
      ee.push([0.67 + Math.cos(P) * me, ue + Math.sin(P) * me, $]);
    ee.push([0.615, ue, $], [0.615, 1, $]);
    let B = 0;
    for (let P = 0; P < ee.length - 1; P++) {
      let V = ee[P],
        Y = ee[P + 1],
        L = Math.hypot(Y[0] - V[0], Y[1] - V[1]),
        Z = Math.max(1, Math.round(L / 0.058));
      for (let J = 0; J < Z; J++, B++) {
        let oe = J / Z,
          fe = (J + 0.86) / Z,
          le = (R) => [V[0] + (Y[0] - V[0]) * R, V[1] + (Y[1] - V[1]) * R, $];
        builder.addGeometry(
          "steel_worn",
          buildBeamBetween(le(oe), le(fe), 0.011, B % 2 ? 0.034 : 0.022, 0, !0),
          null,
          B % 2 ? 0.55 : 0.75,
        );
      }
    }
    builder.addGeometry(
      steel,
      cylinderGeometryWorldUv(me - 0.006, me - 0.006, 0.04, 12),
      {
        p: [0.67, ue, $],
        r: [HALF_PI, 0, 0],
      },
      0.7,
    );
  }
  (builder.addGeometry(
    steel,
    buildBeveledBox(0.04, 0.09, 0.78, 0.008),
    {
      p: [U - 0.012, 1.96, 0],
    },
    randomTint(),
  ),
    builder.addGeometry(
      steel,
      buildBeveledBox(0.04, 0.12, 0.78, 0.008),
      {
        p: [U - 0.012, 0.42, 0],
      },
      randomTint(),
    ),
    builder.addGeometry(
      steel,
      buildBeveledBox(0.07, 0.09, 0.66, 0.008),
      {
        p: [0.665, 1.99 + halfLift, 0],
      },
      randomTint(),
    ),
    builder.addGeometry(
      steel,
      cylinderGeometryWorldUv(0.048, 0.048, 1.15, 10),
      {
        p: [0.645, 0.72, 0],
      },
      0.6,
    ),
    builder.addGeometry(
      steel,
      cylinderGeometryWorldUv(0.055, 0.055, 0.05, 10),
      {
        p: [0.645, 1.3, 0],
      },
      0.5,
    ),
    builder.addGeometry(
      "steel_bare",
      cylinderGeometryWorldUv(0.027, 0.027, 0.64 + halfLift, 8, !0),
      {
        p: [0.645, 1.31 + (0.64 + halfLift) / 2, 0],
      },
      1,
    ),
    builder.addLabel(
      "最大载重2500千克",
      {
        color: "yellow",
        font: "stencil",
        distress: 0.3,
      },
      0.5,
      0.05,
      {
        p: [U - 0.033, 0.42, 0],
        r: [0, -HALF_PI, 0],
      },
    ));
  for (let K of [0.21, 0.245])
    builder.addGeometry(
      "rubber",
      tubeGeometryAlongCurve(
        [
          [0.6, 1.25, K],
          [0.59, 1.65 + halfLift * 0.6, K],
          [0.655, 1.86 + halfLift, K + 0.005],
          [0.735, 1.6 + halfLift * 1.2, K],
          [0.74, 0.56 + forkLift, K],
        ],
        0.011,
        5,
        !1,
        0.5,
      ),
      null,
      1,
    );
  builder.pushTransform({
    p: [0, forkLift, 0],
  });
  let j = 0.06;
  for (let K of [j + 0.12, j + 0.5])
    builder.addGeometry(
      steel,
      buildBeveledBox(0.04, 0.1, 1.02, 0.008),
      {
        p: [0.755, K, 0],
      },
      randomTint(),
    );
  builder.addGeometry(
    "hazard_stripes",
    boxGeometryWorldUv(0.003, 0.06, 0.4),
    {
      p: [0.7765, j + 0.5, 0],
    },
    0.9,
  );
  for (let K of [1, -1])
    (builder.addGeometry(
      steel,
      buildBeveledBox(0.03, 0.5, 0.06, 0.006),
      {
        p: [0.745, j + 0.31, K * 0.3],
      },
      randomTint(),
    ),
      builder.addGeometry(
        steel,
        buildBeveledBox(0.11, 0.36, 0.022, 0.005),
        {
          p: [0.685, j + 0.31, K * 0.305],
        },
        randomTint(),
      ),
      builder.addGeometry(
        steel,
        buildBeveledBox(0.03, 0.78, 0.04, 0.006),
        {
          p: [0.755, j + 0.94, K * 0.5],
        },
        randomTint(),
      ),
      builder.addGeometry(
        "steel_worn",
        cylinderGeometryWorldUv(0.04, 0.04, 0.03, 10),
        {
          p: [0.67, j + 0.2, K * 0.325],
          r: [HALF_PI, 0, 0],
        },
        0.7,
      ));
  (builder.addGeometry(
    steel,
    buildBeveledBox(0.03, 0.04, 1.04, 0.006),
    {
      p: [0.755, j + 1.33, 0],
    },
    randomTint(),
  ),
    builder.addGeometry(
      steel,
      buildBeveledBox(0.02, 0.03, 1, 0.004),
      {
        p: [0.755, j + 0.94, 0],
      },
      randomTint(),
    ));
  for (let K = -2; K <= 2; K++)
    builder.addGeometry(
      steel,
      buildBeveledBox(0.02, 0.76, 0.02, 0.004),
      {
        p: [0.755, j + 0.94, K * 0.165],
      },
      randomTint(),
    );
  let N = 0.035;
  for (let K of [1, -1]) {
    let ie = buildExtrudedPrism(
      [
        [0.777, N],
        [1.45, N],
        [1.7, N + 0.006],
        [1.7, N + 0.016],
        [0.87, N + 0.046],
        [0.826, N + 0.075],
        [0.822, N + 0.62],
        [0.777, N + 0.62],
      ],
      0.1,
      {
        soft: 0.45,
      },
    );
    (builder.addGeometry(
      "steel_worn",
      ie,
      {
        p: [0, 0, K * 0.26],
      },
      (F, X, ne) => {
        let re = clampRange((F - 0.8) / 0.9, 0, 1),
          $ = valueNoise3D(F * 14, ne * 30 + K);
        return (0.5 + 0.5 * re) * (0.8 + 0.2 * $);
      },
    ),
      builder.addGeometry(
        steel,
        buildBeveledBox(0.075, 0.05, 0.112, 0.006),
        {
          p: [0.772, j + 0.575, K * 0.26],
        },
        0.55,
      ),
      builder.addGeometry(
        steel,
        buildBeveledBox(0.03, 0.04, 0.112, 0.006),
        {
          p: [0.79, j + 0.07, K * 0.26],
        },
        0.55,
      ));
  }
  builder.popTransform();
  let Q = Math.max(2.2, 0.06 + forkLift + 1.36, 2.04 + halfLift);
  return builder.finish({
    size: [3.4, Q, 1.25],
    colliders: [
      {
        min: [-1.7, 0, -0.6],
        max: [0.58, 1.24, 0.6],
        surface: "metal",
      },
      {
        min: [-1.56, 1.24, -0.4],
        max: [-1.22, 1.6, 0.4],
        surface: "metal",
      },
      {
        min: [-0.88, 1.24, -0.24],
        max: [-0.7, 1.66, 0.24],
        surface: "rubber",
      },
      {
        min: [0.56, 0, -0.42],
        max: [0.78, 2.04 + halfLift, 0.42],
        surface: "metal",
      },
      {
        min: [0.72, forkLift, -0.53],
        max: [0.8, forkLift + 1.42, 0.53],
        surface: "metal",
      },
      {
        min: [0.8, forkLift, -0.33],
        max: [1.7, forkLift + 0.1, 0.33],
        surface: "metal",
      },
      {
        min: [-1.02, 2, -0.5],
        max: [0.32, 2.1, 0.5],
        surface: "metal",
      },
      ...H,
    ],
  });
}
function createGeneratorProp(ctx, options) {
  let builder = new PropAssemblyBuilder(ctx, "generator", options.seed || 0),
    rng = builder.rng,
    [paintColor, accentColor] = resolvePaintColor(options.color, "yellow"),
    tint = (m = 1) => (typeof accentColor == "number" ? accentColor * m : accentColor.map((A) => A * m)),
    steel = "steel_dark",
    bodyBottom = 0.46,
    bodyTop = 1.03,
    bodyMinZ = 0.3,
    bodyMaxZ = 1.16,
    bodyCenterZ = (bodyMinZ + bodyMaxZ) / 2;
  for (let m of [1, -1]) {
    builder.addGeometry(
      steel,
      buildBeveledBox(2.2, 0.14, 0.1, 0.012),
      {
        p: [0, 0.07, m * 0.4],
      },
      0.6,
    );
    for (let A of [-0.45, 0.45])
      builder.addGeometry(
        steel,
        boxGeometryWorldUv(0.22, 0.075, 0.004),
        {
          p: [A, 0.075, m * 0.451],
        },
        0.12,
      );
  }
  for (let m of [-0.85, 0, 0.85])
    builder.addGeometry(
      steel,
      boxGeometryWorldUv(0.1, 0.1, 0.72),
      {
        p: [m, 0.07, 0],
      },
      0.55,
    );
  (builder.addGeometry(
    steel,
    buildBeveledBox(2.1, 0.17, 0.94, 0.012),
    {
      p: [0, 0.215, 0],
    },
    0.8,
  ),
    builder.addGeometry(
      paintColor,
      buildBeveledBox(2.06, bodyMaxZ - bodyMinZ, bodyBottom * 2, 0.025),
      {
        p: [0, bodyCenterZ, 0],
      },
      tint(),
    ),
    builder.addGeometry(
      paintColor,
      buildBeveledBox(2.13, 0.045, 0.99, 0.014),
      {
        p: [0, bodyMaxZ + 0.02, 0],
      },
      tint(0.9),
    ));
  for (let m of [-0.52, 0.52])
    builder.addGeometry(
      paintColor,
      boxGeometryWorldUv(0.04, 0.012, 0.95),
      {
        p: [m, bodyMaxZ + 0.046, 0],
      },
      tint(0.85),
    );
  for (let m of [1, -1]) {
    let A = m > 0 ? 0 : PI;
    ([-0.66, 0, 0.66].forEach((_, M) => {
      (builder.addGeometry(
        paintColor,
        buildBeveledBox(0.62, 0.72, 0.012, 0.006),
        {
          p: [_, bodyCenterZ + 0.01, m * (bodyBottom + 0.004)],
        },
        tint(rng.range(0.9, 1)),
      ),
        builder.addGeometry(
          steel,
          boxGeometryWorldUv(0.03, 0.11, 0.016),
          {
            p: [_ + 0.27, bodyCenterZ, m * (bodyBottom + 0.012)],
          },
          0.6,
        ),
        builder.addGeometry(
          "steel_galv",
          boxGeometryWorldUv(0.012, 0.03, 0.006),
          {
            p: [_ + 0.27, bodyCenterZ + 0.03, m * (bodyBottom + 0.022)],
          },
          0.8,
        ));
      for (let E of [-0.25, 0.25])
        builder.addGeometry(
          "steel_galv",
          cylinderGeometryWorldUv(0.009, 0.009, 0.06, 5, !0),
          {
            p: [_ - 0.305, bodyCenterZ + E, m * (bodyBottom + 0.012)],
          },
          0.7,
        );
      if (M > 0) {
        let E = M === 2 ? 8 : 5,
          w = 0.42,
          S = M === 2 ? bodyCenterZ + 0.14 : bodyCenterZ - 0.16;
        builder.addGeometry(
          steel,
          boxGeometryWorldUv(w, E * 0.05, 0.004),
          {
            p: [_ - 0.03, S, m * (bodyBottom + 0.0105)],
          },
          0.12,
        );
        for (let z = 0; z < E; z++)
          builder.addGeometry(
            paintColor,
            boxGeometryWorldUv(w, 0.04, 0.005),
            {
              p: [_ - 0.03, S + (z - (E - 1) / 2) * 0.05, m * (bodyBottom + 0.018)],
              r: [m * 0.6, 0, 0],
            },
            tint(0.82),
          );
        M === 2 &&
          builder.addDecal(ctx.mats.decal("rust_run"), 0.3, {
            p: [_ - 0.03, S - 0.36, m * (bodyBottom + 0.011)],
            r: [0, A, 0],
          });
      }
    }),
      builder.addLabel(
        options.label || "GEN-0" + (1 + (builder.seed % 2)),
        {
          color: "black",
          font: "stencil",
          distress: 0.35,
        },
        0.5,
        0.13,
        {
          p: [-0.66 * m, bodyCenterZ + 0.17, m * (bodyBottom + 0.0108)],
          r: [0, A, 0],
        },
      ),
      builder.addDecal(ctx.mats.decal("hazard_voltage"), 0.15, {
        p: [-0.66 * m - m * 0.18, bodyCenterZ - 0.17, m * (bodyBottom + 0.0108)],
        r: [0, A, 0],
      }));
  }
  builder.addGeometry(
    steel,
    boxGeometryWorldUv(0.004, 0.66, 0.74),
    {
      p: [bodyTop + 0.001, bodyCenterZ, 0],
    },
    0.1,
  );
  for (let m = 0; m < 11; m++)
    builder.addGeometry(
      paintColor,
      boxGeometryWorldUv(0.006, 0.046, 0.74),
      {
        p: [bodyTop + 0.012, bodyCenterZ - 0.3 + m * 0.06, 0],
        r: [0, 0, -0.6],
      },
      tint(0.8),
    );
  for (let m of [1, -1])
    (builder.addGeometry(
      paintColor,
      boxGeometryWorldUv(0.03, 0.72, 0.03),
      {
        p: [bodyTop + 0.012, bodyCenterZ, m * 0.385],
      },
      tint(0.9),
    ),
      builder.addGeometry(
        paintColor,
        boxGeometryWorldUv(0.03, 0.03, 0.8),
        {
          p: [bodyTop + 0.012, bodyCenterZ + m * 0.345, 0],
        },
        tint(0.9),
      ));
  let p = -bodyTop - 0.004,
    d = 0.14;
  (builder.addGeometry(
    steel,
    buildBeveledBox(0.01, 0.44, 0.52, 0.004),
    {
      p: [p, 0.87, d],
    },
    0.45,
  ),
    builder.addGeometry(
      paintColor,
      buildBeveledBox(0.075, 0.014, 0.56, 0.004),
      {
        p: [p - 0.03, 1.1, d],
        r: [0, 0, 0.12],
      },
      tint(0.9),
    ));
  for (let m of [1, -1])
    builder.addGeometry(
      paintColor,
      boxGeometryWorldUv(0.06, 0.44, 0.012),
      {
        p: [p - 0.025, 0.87, d + m * 0.268],
      },
      tint(0.9),
    );
  let v = p - 0.0055,
    g = [0, -HALF_PI, 0];
  (builder.addGeometry(
    ctx.mats.emissive(8840104, 0.32),
    buildDecalPlane(0.13, 0.07),
    {
      p: [v - 0.001, 0.99, d - 0.12],
      r: g,
    },
    1,
    {
      raw: !0,
      cast: !1,
    },
  ),
    builder.addGeometry(
      steel,
      buildBeveledBox(0.008, 0.09, 0.15, 0.003),
      {
        p: [v + 0.003, 0.99, d - 0.12],
      },
      0.3,
    ),
    builder.addGeometry(
      "steel_galv",
      cylinderGeometryWorldUv(0.02, 0.02, 0.012, 10),
      {
        p: [v - 0.004, 1, d + 0.19],
        r: [0, 0, HALF_PI],
      },
      0.7,
    ),
    builder.addGeometry(
      ctx.mats.emissive(4063082, 3.2),
      cylinderGeometryWorldUv(0.013, 0.013, 0.014, 10),
      {
        p: [v - 0.009, 1, d + 0.19],
        r: [0, 0, HALF_PI],
      },
      1,
      {
        raw: !0,
      },
    ),
    builder.addGeometry(
      paintColor,
      cylinderGeometryWorldUv(0.042, 0.042, 0.006, 12),
      {
        p: [v - 0.003, 0.8, d + 0.17],
        r: [0, 0, HALF_PI],
      },
      1,
    ),
    builder.addGeometry(
      "plastic_red",
      buildRevolvedProfile(
        [
          [0, 0],
          [0.018, 0],
          [0.018, 0.018],
          [0.03, 0.02],
          [0.03, 0.034],
          [0.02, 0.042],
          [0, 0.044],
        ],
        10,
      ),
      {
        p: [v - 0.004, 0.8, d + 0.17],
        r: [0, 0, HALF_PI],
      },
      0.95,
    ));
  for (let m = 0; m < 3; m++) {
    let A = d - 0.2 + m * 0.105;
    (builder.addGeometry(
      "aluminium",
      cylinderGeometryWorldUv(0.04, 0.042, 0.012, 10),
      {
        p: [v - 0.004, 0.86, A],
        r: [0, 0, HALF_PI],
      },
      0.8,
    ),
      builder.addGeometry(
        "aluminium",
        cylinderGeometryWorldUv(0.034, 0.034, 0.002, 10),
        {
          p: [v - 0.0105, 0.86, A],
          r: [0, 0, HALF_PI],
        },
        1,
      ),
      builder.addGeometry(
        steel,
        boxGeometryWorldUv(0.002, 0.028, 0.004),
        {
          p: [v - 0.0125, 0.868, A + 0.005],
          r: [rng.range(-1, 1), 0, 0],
        },
        0.3,
      ));
  }
  for (let m = 0; m < 5; m++)
    builder.addGeometry(
      m === 0 ? "plastic_red" : steel,
      boxGeometryWorldUv(0.014, 0.04, 0.022),
      {
        p: [v - 0.006, 0.74, d - 0.2 + m * 0.03],
        r: [0, 0, rng() < 0.5 ? 0.25 : -0.25],
      },
      0.8,
    );
  (builder.addDecal(ctx.mats.decal("hazard_voltage"), 0.13, {
    p: [-bodyTop - 0.002, 0.95, -0.28],
    r: g,
  }),
    builder.addLabel(
      "危险",
      {
        color: "red",
        font: "stencil",
        distress: 0.3,
      },
      0.22,
      0.05,
      {
        p: [-bodyTop - 0.002, 0.82, -0.28],
        r: g,
      },
    ));
  let x = [
    ["plastic_red", 0.02],
    ["plastic_blue", 0.2],
    ["plastic_blue", -0.25],
  ];
  for (let [m, A] of x)
    (builder.addGeometry(
      steel,
      buildBeveledBox(0.02, 0.12, 0.1, 0.006),
      {
        p: [-bodyTop - 0.008, 0.5, A],
      },
      0.4,
    ),
      builder.addGeometry(m, buildCylinderBetween([-bodyTop - 0.01, 0.5, A], [-bodyTop - 0.06, 0.47, A], 0.036, 10, !0), null, 0.9));
  (builder.addGeometry(
    "plastic_blue",
    buildCylinderBetween([-bodyTop - 0.06, 0.47, 0.2], [-bodyTop - 0.068, 0.39, 0.2], 0.03, 8, !0, 0.02),
    null,
    0.85,
  ),
    builder.addGeometry(
      "rubber",
      tubeGeometryAlongCurve(
        [
          [-bodyTop - 0.066, 0.4, 0.2],
          [-bodyTop - 0.064, 0.25, 0.21],
          [-bodyTop - 0.05, 0.06, 0.26],
          [-bodyTop + 0.05, 0.016, 0.4],
          [-bodyTop + 0.3, 0.016, 0.478],
          [-0.35, 0.016, 0.486],
        ],
        0.014,
        5,
        !1,
        0.5,
      ),
      null,
      1,
    ));
  let y = bodyMaxZ + 0.0425;
  (builder.addGeometry(
    steel,
    buildBeveledBox(0.2, 0.012, 0.14, 0.004),
    {
      p: [0, y + 0.004, 0],
    },
    0.6,
  ),
    builder.addGeometry(
      "steel_galv",
      buildTorusWorldUv(0.045, 0.014, 5, 10),
      {
        p: [0, y + 0.058, 0],
      },
      0.7,
    ));
  let b = [0.72, y, 0.24];
  return (
    builder.addGeometry(
      "steel_rust",
      cylinderGeometryWorldUv(0.062, 0.066, 0.025, 12),
      {
        p: [b[0], y + 0.012, b[2]],
      },
      0.6,
    ),
    builder.addGeometry(
      "steel_rust",
      cylinderGeometryWorldUv(0.04, 0.04, 0.17, 12, !0),
      {
        p: [b[0], y + 0.085, b[2]],
      },
      (m, A) => 0.45 + 0.55 * clampRange((y + 0.17 - A) / 0.17, 0, 1),
    ),
    builder.addGeometry(
      "steel_rust",
      cylinderGeometryWorldUv(0.034, 0.034, 0.002, 10),
      {
        p: [b[0], y + 0.15, b[2]],
      },
      0.08,
    ),
    builder.addGeometry(
      "steel_rust",
      cylinderGeometryWorldUv(0.046, 0.046, 0.005, 12),
      {
        p: [b[0] - 0.012, y + 0.186, b[2]],
        r: [0, 0, 0.5],
      },
      0.6,
    ),
    builder.addDecal(ctx.mats.decal("scorch"), 0.3, {
      p: [b[0], y + 0.001, b[2]],
      r: [-HALF_PI, 0, 0],
    }),
    builder.addGeometry(steel, buildCylinderBetween([-0.72, 0.25, 0.46], [-0.72, 0.32, 0.5], 0.03, 8, !0), null, 0.6),
    builder.addGeometry("plastic_red", buildCylinderBetween([-0.72, 0.32, 0.5], [-0.72, 0.338, 0.51], 0.037, 10, !0), null, 0.9),
    builder.addDecal(ctx.mats.decal("hazard_flammable"), 0.11, {
      p: [-0.52, 0.215, 0.4712],
    }),
    builder.addLabel(
      "柴油",
      {
        color: "white",
        font: "stencil",
        distress: 0.4,
      },
      0.2,
      0.05,
      {
        p: [-0.34, 0.215, 0.4712],
      },
    ),
    builder.finish({
      colliders: [
        {
          min: [-1.1, 0, -0.5],
          max: [1.1, 1.21, 0.5],
          surface: "metal",
        },
      ],
    })
  );
}
function createDumpsterProp(ctx, options) {
  let builder = new PropAssemblyBuilder(ctx, "dumpster", options.seed || 0),
    rng = builder.rng,
    [paintColor, accentColor] = resolvePaintColor(options.color, "green"),
    tint = (M = 1) => (typeof accentColor == "number" ? accentColor * M : accentColor.map((E) => E * M)),
    bodyBottom = 0.89,
    bodyTop = 0.2,
    bodyMaxZ = 1.12,
    bodyMinZ = 0.3,
    lidHeight = 0.5,
    lidMinZ = -0.44,
    lidMaxZ = -0.5,
    shellThickness = 0.022,
    sideProfile = [
      [-lidHeight, bodyMaxZ],
      [-bodyMinZ, bodyTop],
      [-lidMinZ, bodyTop],
      [-lidMaxZ, bodyMaxZ],
      [-lidMaxZ - shellThickness, bodyMaxZ],
      [-lidMinZ - shellThickness * 0.8, bodyTop + shellThickness],
      [-bodyMinZ + shellThickness * 0.8, bodyTop + shellThickness],
      [-lidHeight + shellThickness, bodyMaxZ],
    ],
    g = builder.seed * 2.3;
  builder.addGeometry(
    paintColor,
    buildExtrudedPrism(sideProfile, bodyBottom * 2, {
      soft: 0,
    }),
    {
      r: [0, HALF_PI, 0],
    },
    (M, E, w) => {
      let S = Math.abs(w) < 0.4 && E > bodyTop + 0.01 && E < bodyMaxZ - 0.01 && Math.abs(M) < bodyBottom - 0.01;
      return tint(0.9 + 0.1 * valueNoise3D(M * 3 + g, E * 3));
    },
  );
  for (let M of [1, -1]) {
    (builder.addGeometry(
      paintColor,
      buildExtrudedPrism(
        [
          [-lidHeight, bodyMaxZ],
          [-bodyMinZ, bodyTop],
          [-lidMinZ, bodyTop],
          [-lidMaxZ, bodyMaxZ],
        ],
        shellThickness,
        {
          soft: 0,
        },
      ),
      {
        p: [M * (bodyBottom - shellThickness / 2), 0, 0],
        r: [0, HALF_PI, 0],
      },
      tint(0.95),
    ),
      builder.addGeometry(
        paintColor,
        buildBeveledBox(0.05, 0.045, lidHeight - lidMaxZ + 0.04, 0.008),
        {
          p: [M * bodyBottom, bodyMaxZ, 0],
        },
        tint(0.9),
      ));
    for (let E of [-0.22, 0.14])
      builder.addGeometry(
        paintColor,
        buildBeveledBox(0.03, 0.84, 0.05, 0.006),
        {
          p: [M * (bodyBottom + 0.012), 0.66, E],
        },
        tint(0.9),
      );
    (builder.addGeometry(
      paintColor,
      buildBeveledBox(0.035, 0.1, 0.84, 0.008),
      {
        p: [M * (bodyBottom + 0.014), 0.93, 0],
      },
      tint(0.85),
    ),
      builder.addGeometry(
        "steel_worn",
        buildCylinderBetween([M * (bodyBottom + 0.01), 0.93, 0.3], [M * (bodyBottom + 0.065), 0.93, 0.3], 0.03, 10, !0),
        null,
        0.7,
      ),
      builder.addGeometry(
        "steel_worn",
        cylinderGeometryWorldUv(0.042, 0.042, 0.008, 10),
        {
          p: [M * (bodyBottom + 0.064), 0.93, 0.3],
          r: [0, 0, HALF_PI],
        },
        0.6,
      ));
  }
  (builder.addGeometry(
    paintColor,
    buildBeveledBox(bodyBottom * 2 + 0.04, 0.045, 0.05, 0.008),
    {
      p: [0, bodyMaxZ, lidHeight],
    },
    tint(0.9),
  ),
    builder.addGeometry(
      paintColor,
      buildBeveledBox(bodyBottom * 2 + 0.04, 0.045, 0.05, 0.008),
      {
        p: [0, bodyMaxZ, lidMaxZ],
      },
      tint(0.9),
    ));
  let x = Math.atan2(lidHeight - bodyMinZ, bodyMaxZ - bodyTop),
    y = Math.atan2(lidMaxZ - lidMinZ, bodyMaxZ - bodyTop);
  for (let M of [-0.6, -0.2, 0.2, 0.6])
    (builder.addGeometry(
      paintColor,
      buildBeamBetween([M, bodyTop + 0.03, bodyMinZ + 0.022], [M, bodyMaxZ - 0.04, lidHeight + 0.012], 0.055, 0.03, 0.006),
      null,
      tint(0.9),
    ),
      builder.addGeometry(
        paintColor,
        buildBeamBetween([M, bodyTop + 0.03, lidMinZ - 0.016], [M, bodyMaxZ - 0.04, lidMaxZ - 0.012], 0.055, 0.03, 0.006),
        null,
        tint(0.9),
      ));
  builder.addGeometry(
    paintColor,
    buildBeamBetween(
      [-bodyBottom, bodyTop + 0.5, bodyMinZ + 0.022 + (0.5 * (lidHeight - bodyMinZ)) / (bodyMaxZ - bodyTop)],
      [bodyBottom, bodyTop + 0.5, bodyMinZ + 0.022 + (0.5 * (lidHeight - bodyMinZ)) / (bodyMaxZ - bodyTop)],
      0.03,
      0.06,
      0.006,
    ),
    {
      r: [0, 0, 0],
    },
    tint(0.88),
  );
  let b = (M) => bodyMinZ + ((M - bodyTop) * (lidHeight - bodyMinZ)) / (bodyMaxZ - bodyTop) + 0.003;
  (builder.addLabel(
    options.label || "四号泊位废物 " + (11 + (builder.seed % 2)),
    {
      color: "white",
      font: "stencil",
      distress: 0.5,
    },
    0.36,
    0.09,
    {
      p: [-0.4, 0.93, b(0.93)],
      r: [-x, 0, 0],
    },
  ),
    builder.addDecal(ctx.mats.decal("grime_streak"), 0.36, {
      p: [0.4, 0.82, b(0.82)],
      r: [-x, 0, 0],
    }),
    builder.addDecal(ctx.mats.decal("rust_run"), 0.3, {
      p: [0, 0.5, b(0.5)],
      r: [-x, 0, 0],
    }),
    builder.addDecal(ctx.mats.decal("logo_c"), 0.26, {
      p: [0.4, 0.42, b(0.42)],
      r: [-x, 0, 0],
    }),
    builder.addDecal(ctx.mats.decal("leak_stain"), 0.34, {
      p: [-0.4, 0.45, b(0.45)],
      r: [-x, 0, 0],
    }));
  let m = bodyMaxZ + 0.045,
    A = lidMaxZ - 0.02;
  builder.addGeometry("steel_galv", buildCylinderBetween([-bodyBottom - 0.02, m, A], [bodyBottom + 0.02, m, A], 0.013, 6, !0), null, 0.7);
  let _ = (M, E) => {
    builder.pushTransform({
      p: [M, m, A],
      r: [E, 0, 0],
    });
    let w = 1.07,
      S = buildBeveledBoxUv(0.885, 0.04, w, 0.016, 3, 3, 4);
    (mutateGeometryPositions(S, (H) => {
      H.y > 0 && (H.y += 0.018 * Math.cos((H.z / w) * PI) * Math.cos((H.x / 0.885) * PI));
    }),
      S.computeVertexNormals());
    let z = rng.range(0.75, 0.95);
    builder.addGeometry(
      "plastic_grey",
      S,
      {
        p: [0, 0.005, w / 2],
      },
      z,
    );
    for (let H of [-0.26, 0.26])
      builder.addGeometry(
        "plastic_grey",
        buildBeveledBox(0.07, 0.016, w - 0.16, 0.006),
        {
          p: [H, 0.036, w / 2],
        },
        z * 0.9,
      );
    builder.addGeometry(
      "plastic_grey",
      buildBeveledBox(0.3, 0.035, 0.05, 0.01),
      {
        p: [0, 0.02, w + 0.01],
      },
      z * 0.8,
    );
    for (let H of [-0.3, 0.3])
      builder.addGeometry(
        "plastic_grey",
        buildBeveledBox(0.08, 0.03, 0.09, 0.008),
        {
          p: [H, 0.005, 0.03],
        },
        z * 0.8,
      );
    builder.popTransform();
  };
  (_(-0.45, 0), _(0.45, HALF_PI + 0.07 + rng.range(0, 0.05)));
  for (let [M, E, w, S] of [
    [0.45, 0.93, 0.05, 1],
    [0.66, 0.9, -0.24, 0.8],
    [0.22, 0.86, -0.2, 0.85],
  ]) {
    let z = buildBeveledBoxUv(0.46 * S, 0.4 * S, 0.42 * S, 0.17 * S, 3, 3, 3),
      H = rng() * 20;
    (mutateGeometryPositions(z, (O) => {
      let q = valueNoise3D(O.x * 9 + H, O.y * 9, O.z * 9) - 0.5;
      ((O.x += q * 0.06), (O.z += q * 0.06), (O.y += q * 0.04));
    }),
      builder.addGeometry(
        "polymer_black",
        recomputeSmoothNormals(z),
        {
          p: [M, E, w],
          r: [rng() * 0.5, rng() * 6, 0],
        },
        0.8,
      ));
  }
  builder.addGeometry(
    "cardboard",
    buildRibbonStrip(
      [
        [0.2, 0.9, 0.2],
        [0.24, 1.14, 0.26],
        [0.3, 1.2, 0.33],
      ],
      [0.16, 0, -0.05],
    ),
    null,
    0.7,
  );
  for (let M of [-0.7, 0.7])
    for (let E of [-0.3, 0.17]) {
      (builder.pushTransform({
        p: [M, 0, E],
        r: [0, rng() * 6, 0],
      }),
        builder.addGeometry(
          "steel_galv",
          buildBeveledBox(0.13, 0.012, 0.11, 0.003),
          {
            p: [0, 0.194, 0],
          },
          0.7,
        ));
      for (let w of [1, -1])
        builder.addGeometry(
          "steel_galv",
          buildBeamBetween([0, 0.19, w * 0.034], [0.035, 0.08, w * 0.034], 0.05, 0.006, 0, !0),
          null,
          0.65,
        );
      (builder.addGeometry(
        "rubber",
        cylinderGeometryWorldUv(0.08, 0.08, 0.045, 14),
        {
          p: [0.035, 0.08, 0],
          r: [HALF_PI, 0, 0],
        },
        0.9,
      ),
        builder.addGeometry(
          "steel_galv",
          cylinderGeometryWorldUv(0.035, 0.035, 0.05, 8),
          {
            p: [0.035, 0.08, 0],
            r: [HALF_PI, 0, 0],
          },
          0.6,
        ),
        builder.popTransform());
    }
  return builder.finish({
    colliders: [
      {
        min: [-0.95, 0.05, -0.56],
        max: [0.95, 1.2, 0.55],
        surface: "metal",
      },
    ],
  });
}
function createToolboxCartProp(ctx, options) {
  let builder = new PropAssemblyBuilder(ctx, "toolbox_cart", options.seed || 0),
    rng = builder.rng,
    [paintColor, accentColor] = resolvePaintColor(options.color, "red"),
    tint = (y = 1) => (typeof accentColor == "number" ? accentColor * y : accentColor.map((b) => b * y)),
    bodyOffsetX = 0.04,
    bodyWidth = 0.74,
    bodyBottom = 0.125,
    bodyTop = 0.785,
    bodyHalfDepth = 0.23;
  (builder.addGeometry(
    paintColor,
    buildBeveledBox(bodyWidth, bodyTop - bodyBottom, bodyHalfDepth * 2, 0.012),
    {
      p: [bodyOffsetX, (bodyBottom + bodyTop) / 2, 0],
    },
    tint(),
  ),
    builder.addGeometry(
      "steel_dark",
      buildBeveledBox(bodyWidth + 0.01, 0.02, bodyHalfDepth * 2 + 0.01, 0.006),
      {
        p: [bodyOffsetX, bodyBottom + 0.004, 0],
      },
      0.5,
    ));
  let f = [0.075, 0.075, 0.1, 0.13, 0.19],
    p = 1 + (builder.seed % 3),
    d = bodyTop - 0.03;
  (f.forEach((y, b) => {
    let m = b === p ? 0.05 : rng() < 0.3 ? 0.004 : 0,
      A = d - y / 2;
    if (
      (builder.addGeometry(
        paintColor,
        buildBeveledBox(bodyWidth - 0.05, y - 0.01, 0.014, 0.004),
        {
          p: [bodyOffsetX, A, bodyHalfDepth + 0.005 + m],
        },
        tint(rng.range(0.9, 1)),
      ),
      builder.addGeometry(
        "aluminium",
        buildBeveledBox(bodyWidth - 0.09, 0.016, 0.016, 0.004),
        {
          p: [bodyOffsetX, A + y / 2 - 0.02, bodyHalfDepth + 0.019 + m],
        },
        0.85,
      ),
      m > 0.01)
    ) {
      (builder.addGeometry(
        "steel_dark",
        boxGeometryWorldUv(bodyWidth - 0.07, y - 0.02, m),
        {
          p: [bodyOffsetX, A, bodyHalfDepth + m / 2],
        },
        0.4,
      ),
        builder.addGeometry(
          "polymer_black",
          boxGeometryWorldUv(bodyWidth - 0.08, 0.004, m),
          {
            p: [bodyOffsetX, A + y / 2 - 0.012, bodyHalfDepth + m / 2],
          },
          0.3,
        ));
      for (let _ = 0; _ < 4; _++)
        builder.addGeometry(
          "steel_bare",
          buildCylinderBetween(
            [bodyOffsetX - 0.25 + _ * 0.15, A + y / 2 - 0.016, bodyHalfDepth + 0.008],
            [bodyOffsetX - 0.23 + _ * 0.15, A + y / 2 - 0.014, bodyHalfDepth + m - 0.012],
            0.007,
            5,
            !0,
          ),
          null,
          0.8,
        );
    }
    d -= y;
  }),
    builder.addGeometry(
      "steel_bare",
      cylinderGeometryWorldUv(0.011, 0.011, 0.008, 8),
      {
        p: [bodyOffsetX + bodyWidth / 2 - 0.06, bodyTop - 0.016, bodyHalfDepth + 0.004],
        r: [HALF_PI, 0, 0],
      },
      0.8,
    ),
    builder.addGeometry(
      "rubber",
      boxGeometryWorldUv(bodyWidth - 0.04, 0.006, bodyHalfDepth * 2 - 0.04),
      {
        p: [bodyOffsetX, bodyTop + 0.003, 0],
      },
      0.9,
    ),
    builder.addGeometry(
      paintColor,
      buildBeveledBox(bodyWidth, 0.03, 0.014, 0.004),
      {
        p: [bodyOffsetX, bodyTop + 0.013, -bodyHalfDepth + 0.007],
      },
      tint(0.95),
    ));
  for (let y of [1, -1])
    builder.addGeometry(
      paintColor,
      buildBeveledBox(0.014, 0.03, bodyHalfDepth * 2, 0.004),
      {
        p: [bodyOffsetX + y * (bodyWidth / 2 - 0.007), bodyTop + 0.013, 0],
      },
      tint(0.95),
    );
  builder.addGeometry(
    "aluminium",
    tubeGeometryAlongCurve(
      [
        [bodyOffsetX - bodyWidth / 2, 0.56, -0.17],
        [-0.41, 0.6, -0.17],
        [-0.435, 0.73, -0.17],
        [-0.435, 0.73, 0.17],
        [-0.41, 0.6, 0.17],
        [bodyOffsetX - bodyWidth / 2, 0.56, 0.17],
      ],
      0.012,
      6,
      !1,
      0.2,
    ),
    null,
    0.85,
  );
  for (let y of [1, -1])
    for (let b of [1, -1]) {
      (builder.pushTransform({
        p: [bodyOffsetX + y * (bodyWidth / 2 - 0.07), 0, b * (bodyHalfDepth - 0.06)],
        r: [0, y > 0 ? rng() * 6 : 0, 0],
      }),
        builder.addGeometry(
          "steel_galv",
          buildBeveledBox(0.08, 0.008, 0.07, 0.002),
          {
            p: [0, 0.119, 0],
          },
          0.7,
        ));
      for (let m of [1, -1])
        builder.addGeometry(
          "steel_galv",
          buildBeamBetween([0, 0.117, m * 0.022], [0.02, 0.05, m * 0.022], 0.035, 0.004, 0, !0),
          null,
          0.65,
        );
      (builder.addGeometry(
        "rubber",
        cylinderGeometryWorldUv(0.05, 0.05, 0.03, 12),
        {
          p: [0.02, 0.05, 0],
          r: [HALF_PI, 0, 0],
        },
        0.9,
      ),
        builder.addGeometry(
          "steel_galv",
          cylinderGeometryWorldUv(0.02, 0.02, 0.034, 6),
          {
            p: [0.02, 0.05, 0],
            r: [HALF_PI, 0, 0],
          },
          0.6,
        ),
        builder.popTransform());
    }
  (builder.addLabel(
    options.label || "检修 " + (1 + (builder.seed % 2)),
    {
      color: "white",
      font: "stencil",
      distress: 0.4,
    },
    0.3,
    0.07,
    {
      p: [bodyOffsetX + bodyWidth / 2 + 0.002, 0.6, 0],
      r: [0, HALF_PI, 0],
    },
  ),
    builder.addDecal(ctx.mats.decal("logo_d"), 0.2, {
      p: [bodyOffsetX + bodyWidth / 2 + 0.002, 0.42, 0],
      r: [0, HALF_PI, 0],
    }),
    builder.addDecal(ctx.mats.decal("grime_streak"), 0.3, {
      p: [bodyOffsetX, 0.45, -bodyHalfDepth - 0.002],
      r: [0, PI, 0],
    }));
  let v = bodyTop + 0.006;
  (builder.pushTransform({
    p: [bodyOffsetX - 0.18, v, 0.08],
    r: [0, 0.5, 0],
  }),
    builder.addGeometry(
      "steel_bare",
      buildBeveledBox(0.2, 0.006, 0.02, 0.002),
      {
        p: [0, 0.004, 0],
      },
      0.9,
    ),
    builder.addGeometry(
      "steel_bare",
      buildTorusWorldUv(0.016, 0.006, 4, 10),
      {
        p: [0.11, 0.005, 0],
        r: [HALF_PI, 0, 0],
      },
      0.9,
    ),
    builder.addGeometry(
      "steel_bare",
      buildTorusWorldUv(0.017, 0.006, 4, 7, PI * 1.4),
      {
        p: [-0.112, 0.005, 0],
        r: [HALF_PI, 0, 2.2],
      },
      0.9,
    ),
    builder.popTransform(),
    builder.pushTransform({
      p: [bodyOffsetX + 0.02, v, -0.1],
      r: [0, -0.3, 0],
    }),
    builder.addGeometry("wood_pallet", buildCylinderBetween([-0.14, 0.014, 0], [0.12, 0.016, 0], 0.012, 6, !0, 0.01), null, 0.9),
    builder.addGeometry(
      "steel_dark",
      buildBeveledBox(0.032, 0.03, 0.1, 0.006),
      {
        p: [0.125, 0.017, 0.005],
      },
      0.8,
    ),
    builder.popTransform(),
    builder.pushTransform({
      p: [bodyOffsetX + 0.2, v, 0.1],
      r: [0, 0.12, 0],
    }),
    builder.addGeometry(
      "polymer_black",
      buildBeveledBox(0.22, 0.014, 0.05, 0.004),
      {
        p: [0, 0.007, 0],
      },
      0.6,
    ));
  for (let y = 0; y < 6; y++)
    builder.addGeometry(
      "steel_bare",
      cylinderGeometryWorldUv(0.008 + y * 0.0014, 0.008 + y * 0.0014, 0.03, 8),
      {
        p: [-0.085 + y * 0.034, 0.029, 0],
      },
      0.9,
    );
  (builder.popTransform(),
    builder.addGeometry(
      "plastic_blue",
      cylinderGeometryWorldUv(0.032, 0.032, 0.13, 12),
      {
        p: [bodyOffsetX + 0.28, v + 0.065, -0.12],
      },
      0.9,
    ),
    builder.addGeometry(
      "steel_bare",
      buildRevolvedProfile(
        [
          [0.032, 0],
          [0.028, 0.012],
          [0.014, 0.018],
          [0.014, 0.018],
          [0.014, 0.03],
          [0, 0.03],
        ],
        10,
      ),
      {
        p: [bodyOffsetX + 0.28, v + 0.13, -0.12],
      },
      0.9,
    ),
    builder.addGeometry(
      "plastic_red",
      cylinderGeometryWorldUv(0.012, 0.012, 0.014, 8),
      {
        p: [bodyOffsetX + 0.28, v + 0.165, -0.12],
      },
      0.95,
    ),
    builder.addGeometry(
      "paint_yellow",
      buildCylinderBetween([bodyOffsetX - 0.3, v + 0.012, -0.13], [bodyOffsetX - 0.2, v + 0.012, -0.16], 0.014, 7, !0),
      null,
      0.9,
    ),
    builder.addGeometry(
      "steel_bare",
      buildCylinderBetween([bodyOffsetX - 0.2, v + 0.012, -0.16], [bodyOffsetX - 0.08, v + 0.01, -0.196], 0.004, 5, !0),
      null,
      0.9,
    ));
  let g = buildBeveledBoxUv(0.2, 0.02, 0.15, 0.009, 4, 3, 4),
    x = rng() * 9;
  return (
    mutateGeometryPositions(g, (y) => {
      ((y.y += 0.012 * valueNoise3D(y.x * 30 + x, y.z * 30) * (y.y > 0 ? 1 : 0)),
        (y.x += 0.012 * (valueNoise3D(y.z * 20, x) - 0.5)));
    }),
    builder.addGeometry(
      builder.material("glove_fabric", {
        color: 8203044,
      }),
      recomputeSmoothNormals(g),
      {
        p: [bodyOffsetX - 0.26, v + 0.01, 0.12],
        r: [0, 0.8, 0],
      },
      0.9,
    ),
    builder.finish()
  );
}
function registerVehicleProps(register) {
  (register("forklift", (ctx, options = {}) => createForkliftProp(ctx, options)),
    register("generator", (ctx, options = {}) => createGeneratorProp(ctx, options)),
    register("dumpster", (ctx, options = {}) => createDumpsterProp(ctx, options)),
    register("toolbox_cart", (ctx, options = {}) => createToolboxCartProp(ctx, options)));
}
export {
  PropsLibrary,
  registerCargoProps,
  registerIndustrialProps,
  registerPropBuilder,
  registerVehicleProps,
};
