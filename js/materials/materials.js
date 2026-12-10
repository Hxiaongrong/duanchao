// 断潮 · materials/materials.js
// 程序化 PBR 材质库、贴花/标签烘焙、物理碰撞世界与导航网格。

import * as THREE from "../vendor/three.module.js";
import { WORLD_BOUNDS } from "../core/config.js";
import {
  MATERIAL_GEN_COMMON_GLSL,
  MATERIAL_GEN_MAIN_GLSL,
  MATERIAL_GEN_VERTEX_GLSL,
  MATERIAL_SURFACE_FUNCTIONS,
  NORMAL_FROM_HEIGHT_FRAGMENT_GLSL,
  PAINTED_METAL_SURFACE_GLSL,
  TEXTURE_COPY_FRAGMENT_GLSL,
} from "../shaders/material-lib.js";
import {
  FALLBACK_MATERIAL_PRESET,
  MATERIAL_PRESETS,
  SURFACE_AO_PATCH,
  SURFACE_FRAGMENT_COMMON_PATCH,
  SURFACE_MAP_PATCH,
  SURFACE_METALNESS_PATCH,
  SURFACE_NORMAL_PATCH,
  SURFACE_ROUGHNESS_PATCH,
  TEXTURE_GENERATOR_CONFIGS,
  TRIPLANAR_VERTEX_COMMON_PATCH,
  TRIPLANAR_VERTEX_PROJECT_PATCH,
} from "../shaders/material-patches.js";

// ---------------------------------------------------------------------------
// 表面函数：注入材质生成着色器，输出颜色、透明度、高度、AO、粗糙度与金属度。
// 数值、随机种子与烘焙顺序保持与原实现一致。
// ---------------------------------------------------------------------------

MATERIAL_SURFACE_FUNCTIONS.asphalt = `
void surf(vec2 uv){
  vec4 a = vor(uv * 110.0, vec2(110.0), 1.0);
  vec4 b = vor(uv * 230.0 + 3.0, vec2(230.0), 2.0);
  float big = fbm(uv, vec2(3.0), 4, 5.0), mid = fbm(uv, vec2(24.0), 4, 6.0), fine = fbm(uv, vec2(300.0), 2, 7.0);
  float jag = fbm(uv, vec2(420.0), 2, 8.0) - 0.5;
  float sa = smoothstep(0.46, 0.3, a.x + jag * 0.3 - (a.y - a.x) * 0.2 + (1.0 - a.w) * 0.12) * step(a.z, 0.62);
  float sb = smoothstep(0.46, 0.3, b.x + jag * 0.2 + (1.0 - b.w) * 0.15) * step(b.z, 0.85);
  float h = max(sa * (0.45 + 0.55 * a.w), sb * 0.5 * (0.5 + 0.5 * b.w));
  h = h * 0.6 + fine * 0.3 + mid * 0.1;
  float wearK = smoothstep(0.3, 0.7, big);
  float stone = sat(max(sa, sb * 0.8));
  vec3 stA = mix(L(0.28, 0.28, 0.29), L(0.45, 0.43, 0.41), a.w); stA = mix(stA, L(0.42, 0.35, 0.28), step(0.9, a.z * 0.5 + a.w * 0.6));
  vec3 stB = mix(L(0.26, 0.26, 0.28), L(0.44, 0.43, 0.42), b.w);
  vec3 col = L(0.13, 0.13, 0.135) * (0.8 + 0.4 * mid);
  col = mix(col, stB, sb * 0.7 * (0.45 + 0.55 * wearK));
  col = mix(col, stA, sa * (0.5 + 0.45 * wearK));
  col *= 0.8 + 0.4 * big;
  float cn = fbm(uv + vec2(0.13, 0.4), vec2(2.0), 3, 9.0);
  float band = smoothstep(0.016, 0.009, abs(cn - 0.5) + (fbm(uv, vec2(70.0), 2, 13.0) - 0.5) * 0.008) * smoothstep(0.4, 0.6, fbm(uv, vec2(2.0), 2, 12.0));
  col = mix(col, L(0.075, 0.075, 0.08), band * 0.93);
  h = mix(h, 0.74 + fine * 0.05 + sa * 0.04, band * 0.88);
  float r = mix(0.93, 0.74, stone * (0.4 + 0.6 * wearK)); r = mix(r, 0.36, band);
  float oil = smoothstep(0.72, 0.86, fbm(uv + 0.5, vec2(5.0), 4, 14.0)); col *= 1.0 - oil * 0.45; r = mix(r, 0.5, oil * 0.6);
  emit(col, 1.0, h, mix(0.55, 1.0, smoothstep(0.0, 0.6, h)), r, 0.0);
}`;
MATERIAL_SURFACE_FUNCTIONS.concrete = `
void surf(vec2 uv){
  float big = fbm(uv, vec2(2.0), 5, 1.0), mid = fbm(uv, vec2(12.0), 5, 2.0), fine = fbm(uv, vec2(180.0), 3, 3.0);
  float form = fbm(uv, vec2(2.0, 7.0), 5, 4.0);
  vec4 po = vor(uv * 70.0, vec2(70.0), 5.0); float pore = step(po.z, 0.35) * smoothstep(0.16 * po.w + 0.03, 0.02, po.x);
  vec4 po2 = vor(uv * 260.0, vec2(260.0), 6.0); float pore2 = step(po2.z, 0.5) * smoothstep(0.3 * po2.w, 0.05, po2.x);
  vec2 wu = uv + (vec2(fbm(uv, vec2(6.0), 3, 7.0), fbm(uv, vec2(6.0), 3, 8.0)) - 0.5) * 0.12 + (vec2(fbm(uv, vec2(48.0), 3, 17.0), fbm(uv, vec2(48.0), 3, 18.0)) - 0.5) * 0.022;
  vec4 cr = vor(wu * 3.0, vec2(3.0), 9.0);
  float crack = smoothstep(0.0045, 0.0012, cr.y - cr.x) * smoothstep(0.45, 0.6, fbm(uv, vec2(3.0), 2, 10.0));
  float chip = smoothstep(0.83, 0.87, fbm(uv, vec2(7.0), 4, 11.0) + (fine - 0.5) * 0.08 + (mid - 0.5) * 0.06);
  vec4 ag = vor(uv * 140.0, vec2(140.0), 12.0); float stone = smoothstep(0.5, 0.3, ag.x) * step(ag.z, 0.6);
  vec2 dj = min(uv, 1.0 - uv); float jd = min(dj.x, dj.y);
  float joint = smoothstep(0.0022, 0.0012, jd), jstain = smoothstep(0.07, 0.0, jd + (mid - 0.5) * 0.04);
  float h = 0.6 + (mid - 0.5) * 0.25 + (fine - 0.5) * 0.12 + (form - 0.5) * 0.06;
  h -= pore * 0.35 + pore2 * 0.08 + crack * 0.2; h = mix(h, 0.42 + stone * 0.12 + fine * 0.08, chip); h = mix(h, 0.05, joint);
  vec3 col = L(0.53, 0.52, 0.49) * (0.72 + 0.4 * big + 0.22 * (mid - 0.5) + 0.08 * (form - 0.5));
  col *= mix(vec3(1.04, 1.0, 0.94), vec3(0.95, 1.0, 1.05), fbm(uv, vec2(3.0), 3, 13.0));
  float st = smoothstep(0.55, 0.8, fbm(uv, vec2(4.0), 5, 14.0)); col *= 1.0 - st * 0.3;
  float ef = smoothstep(0.66, 0.85, fbm(uv, vec2(5.0), 4, 15.0)) * sat(fine * 1.6 - 0.2); col = mix(col, L(0.68, 0.67, 0.64), ef * 0.22);
  col *= 1.0 - pore * 0.5 - pore2 * 0.2 - crack * 0.6;
  vec3 agc = mix(L(0.38, 0.37, 0.35), L(0.54, 0.52, 0.47), ag.w); agc = mix(agc, L(0.46, 0.41, 0.34), step(0.45, ag.z));
  col = mix(col, mix(L(0.4, 0.39, 0.37) * (0.8 + 0.4 * fine), agc, stone * 0.8), chip);
  col *= 1.0 - jstain * 0.25; col = mix(col, L(0.1, 0.1, 0.1), joint);
  float r = 0.82 + (mid - 0.5) * 0.2 - (form - 0.5) * 0.15; r = mix(r, 0.95, chip); r = mix(r, 0.62, st * 0.3);
  float ao = 1.0 - pore * 0.5 - crack * 0.5 - joint * 0.6 - chip * 0.15;
  float pa = smoothstep(0.40, 0.47, fbm(uv, vec2(9.0), 5, 16.0) + (mid - 0.5) * 0.2) * (1.0 - chip) * (1.0 - crack) * (1.0 - pore);
  emit(col, pa, h, ao, r, 0.0);
}`;
MATERIAL_SURFACE_FUNCTIONS.brick = `
void surf(vec2 uv){
  float rows = 24.0, cols = 8.0; float y = uv.y * rows; float row = floor(y); float x = uv.x * cols + 0.5 * mod(row, 2.0); float cl = floor(x);
  vec2 f = vec2(fract(x), fract(y)); vec3 id = h3(vec2(cl, row), vec2(cols, rows), 1.0);
  float ed = fbm(uv, vec2(60.0), 3, 2.0);
  vec2 d = min(f, 1.0 - f) * vec2(225.0, 75.0);
  float mort = 5.0 + (ed - 0.5) * 5.0; float dm = min(d.x, d.y); float brick = smoothstep(mort, mort + 3.0, dm);
  float fine = fbm(uv, vec2(200.0), 3, 3.0), mid = fbm(uv, vec2(30.0), 4, 4.0);
  vec3 c = mix(L(0.52, 0.27, 0.2), L(0.42, 0.2, 0.15), id.x); c = mix(c, L(0.3, 0.17, 0.15), smoothstep(0.75, 1.0, id.y)); c = mix(c, L(0.58, 0.38, 0.26), smoothstep(0.85, 1.0, id.z));
  c *= (0.8 + 0.4 * mid) * (0.9 + 0.2 * fine);
  float pit = smoothstep(0.7, 0.8, fbm(uv, vec2(90.0), 3, 5.0)); c *= 1.0 - pit * 0.35;
  vec3 mc = L(0.5, 0.48, 0.44) * (0.75 + 0.5 * fine);
  float soot = smoothstep(0.5, 0.8, fbm(uv, vec2(3.0), 4, 6.0));
  vec3 col = mix(mc, c, brick) * (1.0 - soot * 0.35);
  float ef = smoothstep(0.7, 0.85, fbm(uv, vec2(5.0), 4, 7.0)) * brick; col = mix(col, L(0.7, 0.68, 0.64), ef * 0.3);
  float h = mix(0.25 + fine * 0.1, 0.7 + (mid - 0.5) * 0.15 + (fine - 0.5) * 0.1 - pit * 0.2 + (id.x - 0.5) * 0.12, brick);
  emit(col, 1.0, h, mix(0.6, 1.0, brick) * (1.0 - pit * 0.3), mix(0.95, 0.86 + (mid - 0.5) * 0.15, brick), 0.0);
}`;
MATERIAL_SURFACE_FUNCTIONS.epoxy = `
void surf(vec2 uv){
  float big = fbm(uv, vec2(3.0), 5, 1.0), mid = fbm(uv, vec2(20.0), 4, 2.0), fine = fbm(uv, vec2(250.0), 2, 3.0), mott = fbm(uv, vec2(9.0), 5, 11.0);
  vec3 col = L(0.41, 0.445, 0.435) * (0.78 + 0.3 * big + 0.22 * (mott - 0.5));
  col *= mix(vec3(1.03, 1.0, 0.97), vec3(0.95, 1.0, 1.03), fbm(uv, vec2(2.0), 3, 19.0));
  vec4 ag = vor(uv * 180.0, vec2(180.0), 12.0); col *= 1.0 + (ag.w - 0.5) * 0.14 * smoothstep(0.5, 0.2, ag.x);
  float gloss = smoothstep(0.35, 0.62, fbm(uv, vec2(5.0), 5, 4.0));          // sealer still intact
  float lane = smoothstep(0.35, 0.65, fbm(uv, vec2(1.0, 3.0), 3, 13.0));     // traffic lanes worn matt
  float worn = sat(1.0 - gloss * 0.85 + lane * 0.45 - 0.15);
  float sc1 = scr(uv, 14.0, 5.0, 0.012, 0.5, 6.3, 0.7), sc2 = scr(uv, 40.0, 6.0, 0.02, 0.0, 6.3, 0.5);
  float t1 = abs(uv.y - 0.31 - 0.06 * sin(uv.x * TAU)), t2 = abs(uv.x - 0.62 - 0.09 * sin(uv.y * TAU + 1.0));
  float t3 = abs(uv.y - 0.74 - 0.1 * sin(uv.x * TAU * 2.0 + 2.0)), t4 = abs(uv.x - 0.2 - 0.05 * sin(uv.y * TAU + 4.0));
  float tread = 0.6 + 0.4 * sin((uv.x + uv.y) * TAU * 90.0);
  float tm = smoothstep(0.022, 0.016, t1) * smoothstep(0.35, 0.6, fbm(uv, vec2(8.0), 3, 7.0)) + smoothstep(0.02, 0.014, t2) * smoothstep(0.4, 0.65, fbm(uv, vec2(6.0), 3, 8.0))
           + smoothstep(0.026, 0.018, t3) * smoothstep(0.45, 0.7, fbm(uv, vec2(5.0), 3, 14.0)) + smoothstep(0.018, 0.012, t4) * smoothstep(0.4, 0.65, fbm(uv, vec2(7.0), 3, 15.0));
  tm = sat(tm * tread);
  col = mix(col, L(0.1, 0.1, 0.105), tm * 0.75);
  col *= 1.0 - worn * 0.1; col = mix(col, col * 1.25, sc1 * 0.4);
  float dirt = smoothstep(0.55, 0.85, fbm(uv, vec2(2.0), 4, 9.0)); col = mix(col, L(0.3, 0.29, 0.26), dirt * 0.3);
  float r = mix(0.1, 0.52, worn) + sc1 * 0.2 + sc2 * 0.15 + tm * 0.3 + dirt * 0.2 + (mid - 0.5) * 0.12 + (mott - 0.5) * 0.1;
  float h = 0.5 + (fine - 0.5) * 0.05 + (mid - 0.5) * 0.06 - sc1 * 0.2 - sc2 * 0.08 + tm * 0.05 + (gloss - 0.5) * 0.03;
  float chip = smoothstep(0.87, 0.9, fbm(uv, vec2(14.0), 5, 10.0) + (fine - 0.5) * 0.06); col = mix(col, L(0.44, 0.44, 0.43) * (0.75 + 0.5 * fine), chip); h -= chip * 0.3; r = mix(r, 0.85, chip);
  emit(col, 1.0, h, 1.0 - chip * 0.2, r, 0.0);
}`;
MATERIAL_SURFACE_FUNCTIONS.paint = `
void surf(vec2 uv){
  float chip, stain, run; paintDmg(uv, uP.x, chip, stain, run);
  float shade = 0.8, baseR = 0.40;
  ${PAINTED_METAL_SURFACE_GLSL}
  emit(nt, ta, h, ao, r, m);
}`;
MATERIAL_SURFACE_FUNCTIONS.hazard = `
void surf(vec2 uv){
  float chip, stain, run; paintDmg(uv, 1.4, chip, stain, run);
  float shade = 1.0, baseR = 0.5;
  ${PAINTED_METAL_SURFACE_GLSL}
  float s = fract((uv.x + uv.y) * 5.0);
  float yel = smoothstep(0.244, 0.256, abs(s - 0.5) + (fbm(uv, vec2(80.0), 2, 41.0) - 0.5) * 0.02);
  vec3 pc = mix(L(0.1, 0.1, 0.11), L(0.86, 0.66, 0.1), yel);
  emit(nt + pc * ta, 1.0, h, ao, r, m);
}`;
MATERIAL_SURFACE_FUNCTIONS.hull = `
void surf(vec2 uv){
  float ry = uv.y * 2.0; float row = floor(ry); float fy = fract(ry); float sx = fract(uv.x + 0.5 * mod(row, 2.0));
  float dh = min(fy, 1.0 - fy) * 2.0, dv = min(sx, 1.0 - sx) * 4.0; float dseam = min(dh, dv);
  float wn = fbm(uv, vec2(200.0), 2, 1.0);
  float bead = smoothstep(0.012, 0.004, dseam + (wn - 0.5) * 0.004);
  float ripple = 0.75 + 0.25 * sin((uv.x + uv.y) * TAU * 400.0);
  float dish = cos(uv.x * TAU * 8.0) * 0.5 + 0.5;
  float big = fbm(uv, vec2(2.0), 4, 2.0), mid = fbm(uv, vec2(14.0), 4, 3.0), fine = fbm(uv, vec2(220.0), 2, 4.0);
  float roller = fbm(uv, vec2(120.0, 30.0), 3, 5.0);
  float seamK = smoothstep(0.12, 0.0, dseam);
  float pit = fbm(uv, vec2(70.0), 4, 7.0);
  float rust = smoothstep(0.72, 0.79, fbm(uv, vec2(10.0), 5, 6.0) + seamK * 0.2);
  rust *= smoothstep(0.3, 0.5, pit + rust * 0.3);
  float streak = fbm(uv, vec2(110.0, 1.0), 3, 8.0);
  float wp = 0.0;
  for (int i = 1; i <= 4; i++){
    vec2 q = uv + vec2(0.0, float(i) * 0.03); float qy = fract(q.y * 2.0);
    float qs = smoothstep(0.02, 0.0, min(qy, 1.0 - qy) * 2.0); float qr = smoothstep(0.72, 0.79, fbm(q, vec2(10.0), 5, 6.0));
    wp = max(wp, max(qs * 0.7, qr) * (1.0 - float(i) / 5.0));
  }
  float weep = wp * smoothstep(0.4, 0.75, streak);
  float salt = smoothstep(0.6, 0.85, fbm(uv, vec2(3.0, 9.0), 4, 9.0));
  vec3 nt = vec3(0.0); float ta = 0.82 * (0.88 + 0.2 * (big - 0.5) + 0.14 * (mid - 0.5) + 0.08 * (roller - 0.5));
  OV(vec3(0.6), salt * 0.025 * (0.5 + roller));
  OV(L(0.45, 0.27, 0.14), weep * 0.7);
  OV(mix(L(0.25, 0.16, 0.11), L(0.5, 0.31, 0.17), pit), rust);
  float h = 0.5 + (roller - 0.5) * 0.05 + (fine - 0.5) * 0.03 + bead * 0.35 * ripple + (dish - 0.5) * 0.1 - rust * 0.08 * (1.0 - pit);
  float r = 0.5 + (mid - 0.5) * 0.15 + salt * 0.2; r = mix(r, 0.9, rust); r = mix(r, 0.7, weep * 0.5);
  emit(nt, ta, h, 1.0 - rust * 0.2 - smoothstep(0.03, 0.012, dseam) * (1.0 - bead) * 0.3, r, rust * 0.1);
}`;
MATERIAL_SURFACE_FUNCTIONS.galv = `
void surf(vec2 uv){
  vec2 wu = uv + (vec2(fbm(uv, vec2(8.0), 2, 1.0), fbm(uv, vec2(8.0), 2, 2.0)) - 0.5) * 0.03;
  vec4 a = vor(wu * 22.0, vec2(22.0), 3.0); vec4 b = vor(wu * 50.0 + 1.5, vec2(50.0), 4.0);
  float sp = mix(a.w, b.w, 0.35);
  float edge = smoothstep(0.0, 0.08, a.y - a.x);
  float big = fbm(uv, vec2(2.0), 4, 5.0), fine = fbm(uv, vec2(200.0), 2, 6.0), mid = fbm(uv, vec2(20.0), 4, 7.0);
  vec3 col = vec3(0.56, 0.58, 0.6) * (0.72 + 0.4 * sp) * (0.92 + 0.16 * big);
  float wr = smoothstep(0.55, 0.85, fbm(uv, vec2(6.0), 5, 8.0)) * (0.4 + 0.6 * fbm(uv, vec2(90.0), 3, 10.0));
  col = mix(col, L(0.74, 0.74, 0.72), wr * 0.4);
  float rs = rustMask(uv, vec2(9.0), 0.8, 9.0);
  col = mix(col, L(0.42, 0.27, 0.16) * (0.7 + 0.6 * fine), rs);
  float r = 0.3 + 0.28 * sp + (mid - 0.5) * 0.15 + wr * 0.3; r = mix(r, 0.9, rs);
  float h = 0.5 + (sp - 0.5) * 0.08 * edge + (fine - 0.5) * 0.04 + wr * 0.05 * fine - (1.0 - edge) * 0.03;
  emit(col, 1.0, h, 1.0, r, 1.0 - wr * 0.45 - rs * 0.9);
}`;
MATERIAL_SURFACE_FUNCTIONS.metal = `
void surf(vec2 uv){
  float big = fbm(uv, vec2(2.0), 5, 1.0), mid = fbm(uv, vec2(18.0), 4, 2.0), fine = fbm(uv, vec2(240.0), 2, 3.0);
  float smudge = fbm(uv, vec2(5.0, 7.0), 5, 4.0);
  float s1 = scr(uv, 9.0, 5.0, 0.006, 0.2, 6.3, 0.6), s2 = scr(uv, 30.0, 6.0, 0.012, 1.0, 6.3, 0.5), s3 = scr(uv, 70.0, 7.0, 0.03, 2.0, 6.3, 0.4);
  float sc = sat(max(s1, max(s2 * 0.8, s3 * 0.5)));
  float rust = rustMask(uv, vec2(12.0), 0.74, 8.0) * uP.x;
  float scale_ = smoothstep(0.4, 0.7, fbm(uv, vec2(7.0), 4, 10.0));
  vec3 nt = vec3(0.0); float ta = 0.95 * (0.85 + 0.2 * (big - 0.5) + 0.16 * (mid - 0.5)) * (1.0 - scale_ * 0.18);
  OV(vec3(0.55, 0.56, 0.58), sc * 0.3);
  OV(mix(L(0.27, 0.17, 0.12), L(0.5, 0.31, 0.17), fbm(uv, vec2(90.0), 3, 11.0)), rust);
  float r = 0.42 + (smudge - 0.5) * 0.3 + (mid - 0.5) * 0.1 - sc * 0.15 + scale_ * 0.08; r = mix(r, 0.9, rust);
  float h = 0.5 + (fine - 0.5) * 0.04 + (mid - 0.5) * 0.04 - sc * 0.12 + rust * 0.08 * fine;
  emit(nt, ta, h, 1.0 - rust * 0.2, r, 1.0 - rust * 0.85);
}`;
MATERIAL_SURFACE_FUNCTIONS.brushed = `
void surf(vec2 uv){
  float l1 = fbm(uv, vec2(2.0, 300.0), 3, 1.0), l2 = fbm(uv, vec2(6.0, 120.0), 3, 2.0), l3 = fbm(uv, vec2(1.0, 500.0), 2, 12.0);
  float big = fbm(uv, vec2(3.0), 4, 3.0), smudge = fbm(uv, vec2(6.0), 5, 4.0);
  float sc = scr(uv, 12.0, 5.0, 0.008, 0.6, 6.3, 0.4);
  float tar = smoothstep(0.45, 0.9, fbm(uv, vec2(5.0), 5, 6.0));
  vec3 nt = vec3(0.0); float ta = 0.95 * (0.82 + 0.16 * (l1 - 0.5) + 0.14 * (l2 - 0.5) + 0.1 * (big - 0.5)) * (1.0 - tar * 0.13);
  OV(vec3(0.7), sc * 0.2);
  float r = 0.3 + (l1 - 0.5) * 0.2 + (smudge - 0.5) * 0.2 + tar * 0.18 - sc * 0.08;
  float h = 0.5 + (l1 - 0.5) * 0.2 + (l3 - 0.5) * 0.2 + (l2 - 0.5) * 0.1 - sc * 0.2;
  emit(nt, ta, h, 1.0, r, 1.0);
}`;
MATERIAL_SURFACE_FUNCTIONS.rust = `
void surf(vec2 uv){
  vec2 wu = uv + (vec2(fbm(uv, vec2(5.0), 3, 1.0), fbm(uv, vec2(5.0), 3, 2.0)) - 0.5) * 0.08;
  float n = fbm(wu, vec2(6.0), 7, 3.0);
  float fl = fbm(wu, vec2(11.0), 6, 4.0);
  float tf = fract(fl * 4.0); float layer = floor(fl * 4.0) / 4.0 + smoothstep(0.0, 0.45, tf) * 0.25;
  float flakeEdge = smoothstep(0.1, 0.0, tf) * smoothstep(0.4, 0.6, fbm(uv, vec2(9.0), 3, 14.0));
  vec4 pv = vor(uv * 70.0, vec2(70.0), 5.0); float pit = step(pv.z, 0.5) * smoothstep(0.35 * pv.w + 0.05, 0.03, pv.x);
  vec4 pv2 = vor(uv * 190.0, vec2(190.0), 15.0); float speck = smoothstep(0.35, 0.1, pv2.x) * step(pv2.z, 0.4);
  float grain = fbm(uv, vec2(220.0), 3, 6.0);
  float scaleI = smoothstep(0.75, 0.8, fbm(wu, vec2(4.0), 5, 7.0) + (grain - 0.5) * 0.1);
  float h = 0.25 + layer * 0.4 + (n - 0.5) * 0.3 + (grain - 0.5) * 0.14 - pit * 0.2 + speck * 0.04;
  h = mix(h, 0.8 + (grain - 0.5) * 0.04, scaleI);
  float t = sat(layer * 0.5 + n * 0.55 + (grain - 0.5) * 0.35);
  vec3 c = mix(L(0.26, 0.17, 0.13), L(0.4, 0.25, 0.16), smoothstep(0.25, 0.6, t));
  float bloom = smoothstep(0.55, 0.85, fbm(uv, vec2(7.0), 5, 8.0));
  c = mix(c, L(0.55, 0.34, 0.17), bloom * (0.35 + 0.65 * smoothstep(0.4, 0.7, t)));
  c = mix(c, L(0.62, 0.45, 0.25), smoothstep(0.7, 0.95, fbm(uv, vec2(34.0), 4, 18.0)) * 0.4);
  c = mix(c, L(0.2, 0.14, 0.12), sat(flakeEdge * 0.6 + pit * 0.7));
  c *= (0.8 + 0.4 * grain) * (0.9 + 0.2 * speck);
  float streak = fbm(uv, vec2(60.0, 2.0), 3, 9.0); c = mix(c, L(0.5, 0.31, 0.17), smoothstep(0.55, 0.8, streak) * 0.2);
  c = mix(c, L(0.3, 0.3, 0.33) * (0.8 + 0.4 * grain), scaleI);
  float r = 0.9 + (grain - 0.5) * 0.15 - bloom * 0.06; r = mix(r, 0.55, scaleI);
  emit(c, 1.0, h, 1.0 - pit * 0.4 - flakeEdge * 0.25, r, scaleI * 0.35);
}`;
MATERIAL_SURFACE_FUNCTIONS.diamond = `
void surf(vec2 uv){
  vec2 p = uv * 12.0; vec2 i = floor(p); vec2 q = fract(p) - 0.5; float par = mod(i.x + i.y, 2.0);
  vec2 d = (par < 0.5 ? vec2(q.x + q.y, q.x - q.y) : vec2(q.x - q.y, q.x + q.y)) * 0.7071;
  float e = length(d * vec2(1.0 / 0.46, 1.0 / 0.13));
  float loz = smoothstep(1.0, 0.55, e), top = smoothstep(0.75, 0.4, e);
  float big = fbm(uv, vec2(2.0), 4, 1.0), mid = fbm(uv, vec2(16.0), 4, 2.0), fine = fbm(uv, vec2(200.0), 2, 3.0);
  float wear = smoothstep(0.3, 0.7, big);
  float grime = (1.0 - loz) * smoothstep(0.3, 0.65, fbm(uv, vec2(8.0), 4, 4.0));
  float sc = scr(uv, 20.0, 5.0, 0.02, 0.0, 6.3, 0.5);
  vec3 col = vec3(0.42, 0.43, 0.45) * (0.85 + 0.3 * (mid - 0.5));
  col = mix(col, vec3(0.68, 0.69, 0.7), top * (0.4 + 0.6 * wear));
  col = mix(col, L(0.22, 0.19, 0.16), grime * 0.8);
  float rust = smoothstep(0.7, 0.86, fbm(uv, vec2(10.0), 5, 6.0) + (fine - 0.5) * 0.12) * (1.0 - top) * (0.6 + 0.4 * fine); col = mix(col, L(0.42, 0.27, 0.16) * (0.7 + 0.6 * fine), rust);
  float r = 0.5 + (mid - 0.5) * 0.15; r = mix(r, 0.22, top * (0.4 + 0.6 * wear)); r = mix(r, 0.85, grime); r = mix(r, 0.9, rust); r -= sc * 0.1;
  float h = 0.2 + loz * 0.7 + (fine - 0.5) * 0.03 - sc * 0.03 * top;
  emit(col, 1.0, h, mix(1.0, 0.6, smoothstep(1.5, 1.0, e) * (1.0 - loz)), r, 1.0 - grime * 0.8 - rust * 0.9);
}`;
MATERIAL_SURFACE_FUNCTIONS.corrugated = `
void surf(vec2 uv){
  float w = uv.x * 10.0; float cz = 0.5 + 0.5 * cos(w * TAU);
  float big = fbm(uv, vec2(2.0), 4, 1.0), fine = fbm(uv, vec2(160.0, 480.0), 2, 3.0);
  float streak = fbm(uv, vec2(40.0, 1.0), 3, 6.0), streak2 = fbm(uv, vec2(10.0, 1.0), 3, 16.0);
  float lapV = smoothstep(0.004, 0.0015, abs(uv.y - 0.012) * 2.286);
  float lapZone = smoothstep(0.32, 0.0, (uv.y - 0.012) * 2.286) * step(0.012, uv.y);       // drip end of the upper sheet
  float fi = floor(w + 0.5); float onC = step(mod(fi, 5.0), 0.5);
  float fd = length(vec2((w - fi) / 10.0 * 0.762, (uv.y - 0.5) * 2.286));
  float fast = onC * smoothstep(0.008, 0.006, fd), washer = onC * smoothstep(0.014, 0.011, fd) * (1.0 - fast);
  float rg = fbm(uv, vec2(90.0, 270.0), 3, 15.0);
  float which = smoothstep(0.45, 0.7, fbm(uv, vec2(3.0, 1.0), 3, 5.0));
  float rust = smoothstep(0.5, 0.95, lapZone * which * (0.55 + 0.9 * streak) + (rg - 0.5) * 0.22) * (0.5 + 0.5 * rg);
  vec3 col = vec3(0.43, 0.47, 0.52) * (0.9 + 0.2 * (big - 0.5)) * (0.95 + 0.1 * (streak2 - 0.5));
  col = mix(col, vec3(0.6, 0.62, 0.64), smoothstep(0.6, 0.9, streak) * 0.12);
  float dirtV = (1.0 - cz) * smoothstep(0.4, 0.75, fbm(uv, vec2(3.0, 2.0), 4, 7.0)) * 0.5;
  col = mix(col, L(0.25, 0.24, 0.22), dirtV * 0.6);
  col = mix(col, mix(L(0.24, 0.16, 0.12), L(0.42, 0.28, 0.17), rg), rust);
  col = mix(col, vec3(0.5, 0.52, 0.54), fast); col *= 1.0 - washer * 0.4;
  col *= 1.0 - lapV * 0.5;
  float h = cz * 0.9 + (fine - 0.5) * 0.008 + fast * 0.05 - lapV * 0.03;
  float r = 0.5 + (streak2 - 0.5) * 0.14 + (big - 0.5) * 0.12; r = mix(r, 0.8, dirtV); r = mix(r, 0.92, rust);
  emit(col, 1.0, h, mix(0.72, 1.0, smoothstep(0.0, 0.6, cz)) * (1.0 - lapV * 0.4), r, 0.72 * (1.0 - rust * 0.9) * (1.0 - dirtV * 0.6));
}`;
MATERIAL_SURFACE_FUNCTIONS.chainlink = `
void surf(vec2 uv){
  float n = 7.0; float a = (uv.x + uv.y) * n, b = (uv.x - uv.y) * n;
  float da = abs(fract(a) - 0.5), db = abs(fract(b) - 0.5);
  float rw = 0.044;
  float over = mod(floor(a) + floor(b), 2.0) < 0.5 ? 1.0 : -1.0;
  float pa = sqrt(max(0.0, 1.0 - (da / rw) * (da / rw))), pb = sqrt(max(0.0, 1.0 - (db / rw) * (db / rw)));
  float za = over * cos((fract(b) - 0.5) * 3.14159), zb = -over * cos((fract(a) - 0.5) * 3.14159);
  float ha = da < rw ? 0.45 + 0.2 * za + 0.3 * pa : 0.0, hb = db < rw ? 0.45 + 0.2 * zb + 0.3 * pb : 0.0;
  float px = uTexel * n * 1.41421;
  float alpha = max(smoothstep(rw + px * 0.5, rw - px * 0.5, da), smoothstep(rw + px * 0.5, rw - px * 0.5, db));
  float fine = fbm(uv, vec2(120.0), 3, 1.0);
  vec3 col = vec3(0.6, 0.62, 0.64) * (0.8 + 0.3 * fine);
  float rust = smoothstep(0.62, 0.75, fbm(uv, vec2(9.0), 4, 3.0)); col = mix(col, L(0.42, 0.26, 0.15), rust * 0.8);
  emit(col, alpha, max(ha, hb), 1.0, mix(0.4 + 0.2 * fine, 0.9, rust), 1.0 - rust * 0.9);
}`;
MATERIAL_SURFACE_FUNCTIONS.gunmetal = `
void surf(vec2 uv){
  float fine = fbm(uv, vec2(160.0), 3, 1.0), mid = fbm(uv, vec2(12.0), 4, 2.0), big = fbm(uv, vec2(2.0), 4, 3.0);
  vec4 g = vor(uv * 200.0, vec2(200.0), 4.0);
  float wear = smoothstep(0.66, 0.92, fbm(uv, vec2(4.0), 5, 5.0) + (fine - 0.5) * 0.1) * uP.x;
  float s1 = scr(uv, 8.0, 6.0, 0.005, 0.3, 6.3, 0.3), s2 = scr(uv, 24.0, 7.0, 0.011, 1.2, 6.3, 0.32), s3 = scr(uv, 60.0, 8.0, 0.03, 0.0, 6.3, 0.3);
  float sc = sat(max(s1 * uP.x, max(s2 * 0.8, s3 * 0.6)));
  float bright = sat(wear * 0.22 + sc * (0.3 + 0.4 * uP.x));
  float oil = smoothstep(0.4, 0.75, fbm(uv, vec2(3.0, 5.0), 4, 9.0));
  vec3 nt = vec3(0.0); float ta = 0.9 * (0.8 + 0.25 * (mid - 0.5) + 0.2 * (g.w - 0.5) + 0.15 * (big - 0.5));
  OV(vec3(0.42, 0.42, 0.44), bright * 0.6);
  float r = 0.58 + (g.w - 0.5) * 0.12 + (mid - 0.5) * 0.1 - oil * 0.14 - wear * 0.14; r = mix(r, 0.3, bright * 0.8);
  float h = 0.5 + (g.x - 0.5) * 0.12 + (fine - 0.5) * 0.1 - sc * 0.25 - wear * 0.05;
  emit(nt, ta, h, 1.0 - sc * 0.1, r, mix(0.75, 1.0, bright));
}`;
MATERIAL_SURFACE_FUNCTIONS.polymer = `
void surf(vec2 uv){
  vec4 g = vor(uv * 40.0, vec2(40.0), 1.0); vec4 g2 = vor(uv * 90.0 + 0.5, vec2(90.0), 2.0);
  float fine = fbm(uv, vec2(120.0), 2, 3.0), big = fbm(uv, vec2(3.0), 4, 4.0);
  float stip = smoothstep(0.6, 0.1, g.x) * (0.5 + 0.5 * g.w) * 0.7 + smoothstep(0.6, 0.1, g2.x) * 0.3;
  float scuff = smoothstep(0.62, 0.8, fbm(uv, vec2(4.0), 5, 5.0));
  float sc = scr(uv, 10.0, 6.0, 0.01, 0.5, 6.3, 0.4);
  vec3 nt = vec3(0.0); float ta = 0.92 * (0.9 + 0.12 * (big - 0.5) + 0.08 * (fine - 0.5));
  OV(vec3(0.45), sc * 0.25 + scuff * 0.06);
  float h = 0.3 + stip * 0.6 * (1.0 - scuff * 0.6) + (fine - 0.5) * 0.05 - sc * 0.2;
  float r = 0.62 + (stip - 0.5) * 0.1 + (big - 0.5) * 0.1 - scuff * 0.22 + sc * 0.1;
  emit(nt, ta, h, 0.8 + 0.2 * stip, r, 0.0);
}`;
MATERIAL_SURFACE_FUNCTIONS.carbon = `
void surf(vec2 uv){
  vec2 p = uv * 12.0; vec2 i = floor(p), q = fract(p);
  float warpTop = step(mod(i.x - i.y + 400.0, 4.0), 1.5);
  float prof = warpTop > 0.5 ? sin(q.x * 3.14159) : sin(q.y * 3.14159);
  float fib = warpTop > 0.5 ? fbm(uv, vec2(240.0, 12.0), 2, 1.0) : fbm(uv, vec2(12.0, 240.0), 2, 5.0);
  float h = 0.35 + 0.5 * pow(prof, 0.6) + (fib - 0.5) * 0.12;
  vec3 col = vec3(0.035, 0.036, 0.04) * (0.7 + 0.6 * fib) * (warpTop > 0.5 ? 1.0 : 0.8);
  float big = fbm(uv, vec2(2.0), 3, 2.0);
  emit(col, 1.0, h, 0.6 + 0.4 * prof, 0.32 + (fib - 0.5) * 0.2 + (big - 0.5) * 0.1, 0.0);
}`;
MATERIAL_SURFACE_FUNCTIONS.fabric = `
void surf(vec2 uv){
  float f = 36.0; vec2 p = uv * f; vec2 i = floor(p), q = fract(p);
  float top = mod(i.x + i.y, 2.0);
  float pw = sin(q.x * 3.14159), pf = sin(q.y * 3.14159);
  float h = top > 0.5 ? pw * (0.6 + 0.4 * pf) : pf * (0.6 + 0.4 * pw) * 0.85;
  float fz = fbm(uv, vec2(150.0), 3, 1.0), big = fbm(uv, vec2(2.0), 4, 2.0);
  float thr = h3(vec2(top > 0.5 ? i.x : i.y, top), vec2(f), 3.0).x;
  float ta = 0.9 * (0.55 + 0.45 * h) * (0.85 + 0.2 * (thr - 0.5) + 0.2 * (fz - 0.5) + 0.2 * (big - 0.5));
  emit(vec3(0.0), ta, 0.2 + h * 0.7 + (fz - 0.5) * 0.15, 0.5 + 0.5 * h, 0.92, 0.0);
}`;
MATERIAL_SURFACE_FUNCTIONS.armor = `
void surf(vec2 uv){
  float chip, stain, run; paintDmg(uv, 0.5, chip, stain, run);
  float fine = fbm(uv, vec2(200.0), 2, 1.0), mid = fbm(uv, vec2(14.0), 4, 2.0), big = fbm(uv, vec2(2.0), 4, 3.0);
  float grime = smoothstep(0.45, 0.8, fbm(uv, vec2(3.0, 4.0), 5, 4.0)); float sc = scr(uv, 14.0, 5.0, 0.008, 0.4, 6.3, 0.5);
  float sub = smoothstep(0.5, 0.75, chip), prim = smoothstep(0.15, 0.4, chip) * (1.0 - sub);
  vec3 nt = vec3(0.0); float ta = 0.85 * (0.92 + 0.14 * (mid - 0.5) + 0.1 * (big - 0.5));
  OV(L(0.2, 0.18, 0.15), grime * 0.07 * (0.5 + fine));
  OV(vec3(0.55), sc * 0.3);
  OV(L(0.5, 0.5, 0.47), prim);
  float wv = fbm(uv, vec2(160.0, 8.0), 2, 6.0);
  OV(L(0.4, 0.38, 0.33) * (0.6 + 0.8 * wv), sub);
  float h = 0.6 + (fine - 0.5) * 0.04 + (mid - 0.5) * 0.03 - prim * 0.1 - sub * 0.25 - sc * 0.08;
  float r = 0.36 + (mid - 0.5) * 0.1 + grime * 0.1 + sc * 0.15; r = mix(r, 0.6, prim); r = mix(r, 0.75, sub);
  emit(nt, ta, h, 1.0 - sub * 0.2, r, 0.0);
}`;
MATERIAL_SURFACE_FUNCTIONS.wood = `
void surf(vec2 uv){
  vec4 kv = vor(uv * vec2(2.0, 4.0), vec2(2.0, 4.0), 1.0); float isK = step(kv.z, 0.3);
  float knot = isK * smoothstep(0.2, 0.0, length((kv.x) * vec2(1.0))), core = isK * smoothstep(0.05, 0.03, kv.x);
  float wob = fbm(uv, vec2(1.0, 3.0), 3, 2.0);
  float ring = fract(uv.y * 44.0 + (wob - 0.5) * 2.4 + knot * knot * 4.0 + (fbm(uv, vec2(4.0, 30.0), 2, 12.0) - 0.5) * 0.35);
  float late = smoothstep(0.5, 0.92, ring) * (1.0 - smoothstep(0.92, 1.0, ring));
  float fib = fbm(uv, vec2(3.0, 260.0), 3, 3.0), fib2 = fbm(uv, vec2(8.0, 90.0), 3, 4.0);
  float saw = 0.5 + 0.5 * sin((uv.x + 0.02 * sin(uv.y * TAU * 2.0)) * TAU * 240.0);
  float sawK = smoothstep(0.35, 0.7, fbm(uv, vec2(3.0), 3, 5.0));
  float grey = smoothstep(0.2, 0.68, fbm(uv, vec2(2.0, 3.0), 5, 6.0));
  float crack = smoothstep(0.84, 0.87, fbm(uv, vec2(2.0, 110.0), 3, 7.0)) * smoothstep(0.45, 0.65, fbm(uv, vec2(5.0, 3.0), 3, 8.0));
  vec3 early = L(0.58, 0.49, 0.38), lateC = L(0.36, 0.28, 0.2);
  float bigv = fbm(uv, vec2(1.0, 2.0), 3, 21.0);
  vec3 col = mix(early, lateC, late * 0.9) * (0.85 + 0.6 * (fib - 0.5) + 0.4 * (fib2 - 0.5)) * (0.78 + 0.44 * bigv);
  col = mix(col, lateC * 0.8, knot * 0.5); col = mix(col, L(0.28, 0.17, 0.09), core);
  col = mix(col, L(0.47, 0.465, 0.45) * (0.7 + 0.6 * fib) * (1.0 - late * 0.3), grey * 0.82);
  float dirt = smoothstep(0.55, 0.85, fbm(uv, vec2(4.0), 5, 9.0)); col *= 1.0 - dirt * 0.35;
  col *= 1.0 - crack * 0.55;
  float h = 0.5 + (fib - 0.5) * 0.4 + (late - 0.5) * 0.2 - (saw - 0.5) * 0.12 * sawK + (fib2 - 0.5) * 0.15 - crack * 0.3 + core * 0.05;
  emit(col, 1.0, h, 1.0 - crack * 0.5, 0.82 + (fib - 0.5) * 0.15 + grey * 0.08 - core * 0.15, 0.0);
}`;
MATERIAL_SURFACE_FUNCTIONS.plastic = `
void surf(vec2 uv){
  float fine = fbm(uv, vec2(220.0), 3, 1.0), mid = fbm(uv, vec2(14.0), 4, 2.0), big = fbm(uv, vec2(2.0), 4, 3.0);
  float scuff = smoothstep(0.55, 0.75, fbm(uv, vec2(5.0, 8.0), 5, 4.0));
  float s1 = scr(uv, 7.0, 5.0, 0.005, 0.2, 6.3, 0.35), s2 = scr(uv, 22.0, 6.0, 0.012, 1.0, 6.3, 0.3), s3 = scr(uv, 50.0, 7.0, 0.03, 2.0, 6.3, 0.25);
  float sc = sat(max(s1, max(s2 * 0.8, s3 * 0.5)));
  float dirt = smoothstep(0.5, 0.85, fbm(uv, vec2(3.0), 5, 8.0));
  vec3 nt = vec3(0.0); float ta = 0.9 * (0.92 + 0.1 * (mid - 0.5) + 0.1 * (big - 0.5));
  OV(vec3(0.6), sc * 0.22 + scuff * 0.03 * fine);
  OV(L(0.25, 0.22, 0.18), dirt * 0.4);
  float h = 0.5 + (fine - 0.5) * 0.12 + (mid - 0.5) * 0.04 - sc * 0.25;
  emit(nt, ta, h, 1.0, 0.42 + (fine - 0.5) * 0.08 + scuff * 0.2 + sc * 0.2 + dirt * 0.2, 0.0);
}`;
MATERIAL_SURFACE_FUNCTIONS.tarp = `
void surf(vec2 uv){
  vec2 wu = uv + (vec2(fbm(uv, vec2(2.0), 3, 1.0), fbm(uv, vec2(2.0), 3, 2.0)) - 0.5) * 0.12;
  float f1 = 1.0 - abs(gn(wu * vec2(2.0, 7.0), vec2(2.0, 7.0), 3.0)) * 2.4;        // long drape folds
  float f2 = 1.0 - abs(gn(wu * vec2(5.0, 13.0) + 2.0, vec2(5.0, 13.0), 4.0)) * 2.4; // finer wrinkles
  f1 = smoothstep(0.0, 1.0, sat(f1)); f2 = smoothstep(0.2, 1.0, sat(f2));
  float bill = fbm(wu, vec2(2.0, 3.0), 3, 5.0);
  float scrim = max(smoothstep(0.42, 0.5, abs(fract(uv.x * 200.0) - 0.5)), smoothstep(0.42, 0.5, abs(fract(uv.y * 200.0) - 0.5)));
  float fine = fbm(uv, vec2(240.0), 2, 6.0), mid = fbm(uv, vec2(14.0), 4, 7.0);
  float h = 0.25 + bill * 0.35 + f1 * 0.22 + f2 * 0.07 + scrim * 0.02 + (fine - 0.5) * 0.012;
  float dirt = smoothstep(0.5, 0.85, fbm(uv, vec2(4.0), 5, 8.0) + (0.5 - f1) * 0.08);
  vec3 nt = vec3(0.0); float ta = 0.9 * (0.88 + 0.14 * (mid - 0.5)) * (1.0 - scrim * 0.06);
  OV(vec3(0.5), smoothstep(0.85, 1.0, f1) * 0.03);
  OV(L(0.3, 0.27, 0.22), dirt * 0.3);
  emit(nt, ta, h, 0.9 + 0.1 * smoothstep(0.1, 0.7, f1), 0.48 + (mid - 0.5) * 0.15 + dirt * 0.25, 0.0);
}`;
MATERIAL_SURFACE_FUNCTIONS.cardboard = `
void surf(vec2 uv){
  float fl = 0.5 + 0.5 * cos(uv.y * TAU * 140.0);
  float fib = fbm(uv, vec2(40.0, 160.0), 3, 1.0), fine = fbm(uv, vec2(250.0), 2, 2.0), big = fbm(uv, vec2(2.0), 4, 3.0);
  float sn = fbm(uv, vec2(3.0), 5, 4.0); float damp = smoothstep(0.62, 0.72, sn); float tide = smoothstep(0.61, 0.64, sn) * (1.0 - smoothstep(0.64, 0.7, sn));
  float crease = smoothstep(0.012, 0.004, abs(fbm(uv, vec2(2.0), 2, 5.0) - 0.5)) * smoothstep(0.5, 0.7, fbm(uv, vec2(3.0), 2, 6.0));
  vec3 col = L(0.66, 0.52, 0.36) * (0.85 + 0.2 * (fib - 0.5) + 0.12 * (fine - 0.5) + 0.2 * (big - 0.5)) * (0.97 + 0.06 * fl);
  col *= (1.0 - damp * 0.3) * (1.0 - tide * 0.18); col = mix(col, col * 1.25, crease * 0.5);
  col *= 1.0 - smoothstep(0.8, 0.9, fbm(uv, vec2(120.0), 2, 7.0)) * 0.2;
  float h = 0.5 + (fl - 0.5) * 0.12 + (fib - 0.5) * 0.15 + (fine - 0.5) * 0.08 - crease * 0.3 + damp * 0.2 * (fbm(uv, vec2(20.0), 3, 8.0) - 0.5);
  emit(col, 1.0, h, 1.0 - crease * 0.3, 0.9 - damp * 0.2 + (fib - 0.5) * 0.1, 0.0);
}`;
MATERIAL_SURFACE_FUNCTIONS.rope = `
void surf(vec2 uv){
  float a = (uv.x + uv.y) * 4.0; float prof = sin(fract(a) * 3.14159);
  float fib = fbm(uv, vec2(60.0), 3, 1.0);
  float yarn = 0.5 + 0.5 * sin((uv.x - uv.y) * 4.0 * TAU * 5.0 + 2.0 * sin(a * TAU));
  float h = pow(prof, 0.7) * 0.8 + yarn * 0.1 + (fib - 0.5) * 0.15;
  vec3 col = L(0.66, 0.6, 0.46) * (0.6 + 0.4 * prof) * (0.85 + 0.3 * (fib - 0.5)) * (0.92 + 0.16 * yarn);
  float dirt = smoothstep(0.4, 0.8, fbm(uv, vec2(3.0), 4, 2.0)); col = mix(col, L(0.25, 0.22, 0.18), dirt * 0.5 * (1.0 - prof * 0.5));
  emit(col, 1.0, h, 0.45 + 0.55 * prof, 0.95, 0.0);
}`;
MATERIAL_SURFACE_FUNCTIONS.tire = `
void surf(vec2 uv){
  float sv = fract(uv.y + 0.5) - 0.5; float v = abs(sv) * 2.0; float u = uv.x;
  float zig = 0.03 * abs(fract(u * 10.0) - 0.5) * 2.0;
  float g1 = smoothstep(0.035, 0.02, abs(v - 0.36 - zig)), g0 = smoothstep(0.03, 0.018, abs(v - zig * 0.5));
  float lat = smoothstep(0.06, 0.03, abs(fract(u * 10.0 + v * 1.2 * sign(sv)) - 0.5)) * step(0.4, v) * step(v, 0.8);
  float sipe = smoothstep(0.012, 0.005, abs(fract(u * 20.0 + v * 0.8) - 0.5)) * step(0.05, v) * step(v, 0.33);
  float groove = sat(max(max(g0, g1), max(lat, sipe * 0.6)));
  float side = smoothstep(0.84, 0.9, v);
  float rib = (0.5 + 0.5 * cos(v * TAU * 14.0)) * side;
  float fine = fbm(uv, vec2(200.0, 120.0), 3, 1.0), mid = fbm(uv, vec2(10.0, 6.0), 4, 2.0);
  float h = (1.0 - groove) * (1.0 - side) * 0.8 + side * (0.35 + rib * 0.1) + (fine - 0.5) * 0.04;
  float dust = smoothstep(0.4, 0.75, fbm(uv, vec2(4.0, 3.0), 5, 3.0));
  vec3 col = vec3(0.022) * (0.8 + 0.5 * (mid - 0.5)); col = mix(col, L(0.22, 0.2, 0.17), dust * 0.25 + groove * (1.0 - side) * 0.2);
  emit(col, 1.0, h, 1.0 - groove * 0.5 * (1.0 - side), 0.85 + (fine - 0.5) * 0.1 - side * 0.1, 0.0);
}`;
MATERIAL_SURFACE_FUNCTIONS.glass = `
void surf(vec2 uv){
  float d = uP.x;
  float big = fbm(uv, vec2(2.0), 5, 1.0), mid = fbm(uv, vec2(12.0), 4, 2.0), fine = fbm(uv, vec2(200.0), 2, 3.0);
  float dust = sat(smoothstep(0.75 - 0.45 * d, 0.95 - 0.3 * d, big * 0.7 + mid * 0.3) + fine * 0.15 * d);
  float st2 = fbm(uv, vec2(120.0, 3.0), 2, 5.0);
  float trail = smoothstep(0.62, 0.72, fbm(uv, vec2(50.0, 1.0), 2, 4.0)) * smoothstep(0.3, 0.6, fbm(uv, vec2(50.0, 2.0), 2, 6.0));
  vec4 dv = vor(uv * 60.0, vec2(60.0), 7.0); float drop = step(dv.z, 0.45) * smoothstep(0.32 * dv.w + 0.06, 0.0, dv.x);
  vec4 dv2 = vor(uv * 150.0, vec2(150.0), 8.0); float drop2 = step(dv2.z, 0.5) * smoothstep(0.3 * dv2.w + 0.05, 0.0, dv2.x);
  dust *= 1.0 - trail * 0.7;
  vec3 col = mix(L(0.5, 0.6, 0.62) * 0.25, L(0.5, 0.47, 0.4), dust);
  float alpha = mix(0.16, 0.55 + 0.35 * d, dust) + drop * 0.08 + (st2 - 0.5) * 0.05 * d;
  float h = 0.3 + drop * 0.5 + drop2 * 0.15 + trail * 0.06 * st2;
  float r = mix(0.03, 0.55, dust); r = mix(r, 0.03, sat(drop * 2.0));
  emit(col, alpha, h, 1.0, r, 0.0);
}`;
MATERIAL_SURFACE_FUNCTIONS.water = `
void surf(vec2 uv){
  float a = fbm(uv, vec2(6.0, 10.0), 4, 1.0), b = fbm(uv + 0.3, vec2(20.0, 30.0), 3, 2.0);
  emit(L(0.1, 0.16, 0.18) * 0.5, 1.0, 0.5 + (a - 0.5) * 0.6 + (b - 0.5) * 0.2, 1.0, 0.06, 0.0);
}`;
// ---------------------------------------------------------------------------
// 贴花与标签烘焙：字体、调色板、画布工具。
// ---------------------------------------------------------------------------

const FONT_STENCIL =
  '"PingFang SC", "PingFang SC", "PingFang SC", Impact, "PingFang SC", Arial, sans-serif';
const FONT_SANS = '"PingFang SC", "PingFang SC", "PingFang SC", Arial, sans-serif';
const FONT_MONO = '"PingFang SC", "PingFang SC", Menlo, Consolas, monospace';

const STENCIL_COLORS = {
  white: [226, 223, 213],
  black: [24, 24, 26],
  yellow: [222, 172, 30],
  red: [168, 36, 28],
  navy: [24, 38, 58],
  orange: [206, 100, 30],
};

/** 绘制字母时保留横桥、不挖断的字符。 */
const NO_BRIDGE_GLYPHS = new Set(["I", "1", " ", "-", ".", "/", ":", ",", "'", "!", "\xB7"]);

function rgba(color, alpha = 1) {
  return `rgba(${color[0]},${color[1]},${color[2]},${alpha})`;
}

/** 与原始实现相同的确定性伪随机数生成器。 */
function createSeededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 1831565813) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a 字符串哈希，用于从贴花名派生随机种子。 */
function hashString(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function createCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/** 沿圆周绘制带随机抖动的闭合多边形，作为污渍/锈斑轮廓。 */
function drawBlobPath(ctx, centerX, centerY, radius, random, jitter = 0.35, segments = 9) {
  ctx.beginPath();
  for (let i = 0; i < segments; i++) {
    const angle = (i / segments) * Math.PI * 2;
    const r = radius * (1 - jitter + random() * jitter * 2);
    const x = centerX + Math.cos(angle) * r;
    const y = centerY + Math.sin(angle) * r;
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.closePath();
}

/** 用孔洞、划痕、噪点与晕染模拟掉漆和污损。 */
function applyDistress(ctx, width, height, density, random) {
  if (density <= 0) return;
  ctx.save();
  ctx.globalCompositeOperation = "destination-out";

  const blobCount = Math.floor((density * width * height) / 700);
  for (let i = 0; i < blobCount; i++) {
    const radius = Math.pow(random(), 3) * height * 0.09 + 0.6;
    ctx.globalAlpha = 0.45 + random() * 0.55;
    drawBlobPath(ctx, random() * width, random() * height, radius, random, 0.5, 7);
    ctx.fill();
  }

  ctx.lineCap = "round";
  for (let i = 0; i < density * 16; i++) {
    const x = random() * width;
    const y = random() * height;
    const angle = (random() - 0.5) * 0.7;
    const length = (0.1 + random() * 0.5) * width;
    ctx.globalAlpha = 0.5 + random() * 0.5;
    ctx.lineWidth = 0.5 + random() * random() * 3;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(angle) * length, y + Math.sin(angle) * length);
    ctx.stroke();
  }

  ctx.globalAlpha = 0.8;
  for (let i = 0; i < (density * width * height) / 60; i++) {
    ctx.fillRect(random() * width, random() * height, 1 + random(), 1 + random());
  }

  for (let i = 0; i < density * 6; i++) {
    const x = random() * width;
    const y = random() * height;
    const radius = (0.1 + random() * 0.25) * height;
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, "rgba(0,0,0," + (0.25 + random() * 0.4) + ")");
    gradient.addColorStop(1, "rgba(0,0,0,0)");
    ctx.globalAlpha = 1;
    ctx.fillStyle = gradient;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }
  ctx.restore();
}

function measureStencilWidth(ctx, text, size, font, weight, spacing) {
  ctx.font = `${weight} ${size}px ${font}`;
  let width = 0;
  for (let char of text) width += ctx.measureText(char).width + spacing;
  return width - spacing;
}

/** 绘制模板喷字；默认按字符挖出横向断桥。 */
function drawStencilText(ctx, text, x, y, size, color, options = {}) {
  const font = options.font === "sans" ? FONT_SANS : options.font === "mono" ? FONT_MONO : FONT_STENCIL;
  const weight = options.weight || 700;
  const spacing = options.spacing !== undefined ? options.spacing : size * 0.06;
  const bridges =
    options.font !== "sans" && options.font !== "mono" && options.bridges !== false;
  const textWidth = measureStencilWidth(ctx, text, size, font, weight, spacing);
  const scale =
    options.maxW && textWidth > options.maxW
      ? options.maxW / textWidth
      : options.fitW
        ? options.fitW / textWidth
        : 1;
  const canvas = createCanvas(Math.ceil(textWidth * scale) + 8, Math.ceil(size * 1.4));
  const textCtx = canvas.getContext("2d");
  textCtx.font = `${weight} ${size}px ${font}`;
  textCtx.textBaseline = "alphabetic";
  textCtx.fillStyle = color;
  textCtx.scale(scale, 1);

  let cursor = 4 / scale;
  const baseline = size * 1.08;
  for (let char of text) {
    const charWidth = textCtx.measureText(char).width;
    textCtx.fillText(char, cursor, baseline);
    if (bridges && !NO_BRIDGE_GLYPHS.has(char)) {
      textCtx.save();
      textCtx.globalCompositeOperation = "destination-out";
      textCtx.fillRect(cursor + charWidth * 0.5 - size * 0.032, 0, size * 0.064, size * 1.4);
      textCtx.restore();
    }
    cursor += charWidth + spacing;
  }

  const drawX =
    options.align === "center"
      ? x - (textWidth * scale) / 2
      : options.align === "right"
        ? x - textWidth * scale
        : x;
  ctx.drawImage(canvas, drawX - 4, y - baseline);
  return textWidth * scale;
}

// ---------------------------------------------------------------------------
// 贴花/标签库：按名称缓存材质，数字与标签按需生成纹理。
// ---------------------------------------------------------------------------

class DecalLibrary {
  constructor(ctx, anisotropy = 4) {
    this.ctx = ctx;
    this.anisotropy = anisotropy;
    this.cache = new Map();
    this.refreshCallbacks = [];
    this.estimatedBytes = 0;
    this.warnedNames = new Set();
    this.bakers = {
      hazard_flammable: () => this.bakeHazardFlammable(),
      hazard_voltage: () => this.bakeHazardVoltage(),
      hazard_general: () => this.bakeHazardGeneral(),
      arrow: () => this.bakeArrow(),
      no_entry: () => this.bakeNoEntry(),
      logo_a: () => this.bakeLogoA(),
      logo_b: () => this.bakeLogoB(),
      logo_c: () => this.bakeLogoC(),
      logo_d: () => this.bakeLogoD(),
      berth4: () => this.bakeBerth4(),
      caution_stripes: () => this.bakeCautionStripes(),
      grime_streak: () => this.bakeGrimeStreak(),
      rust_run: () => this.bakeRustRun(),
      oil_stain: () => this.bakeOilStain(),
      leak_stain: () => this.bakeLeakStain(),
      bullet_metal: () => this.bakeBulletMetal(),
      bullet_concrete: () => this.bakeBulletConcrete(),
      scorch: () => this.bakeScorch(),
      crack: () => this.bakeCrack(),
      graffiti_tag: () => this.bakeGraffitiTag(),
      csc_plate: () => this.bakeCscPlate(),
      numbers_0_9: () => this.bakeNumbers(),
    };
    this.names = Object.keys(this.bakers);
    this.installFontRefresh();
  }

  /** 把 Canvas 纹理包装成透明贴花材质。 */
  createDecalMaterial(canvas, options = {}) {
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = this.anisotropy;
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.estimatedBytes += canvas.width * canvas.height * 4 * 1.34;

    const material = new THREE.MeshStandardMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      roughness: options.rough !== undefined ? options.rough : 0.7,
      metalness: options.metal || 0,
      opacity: options.opacity !== undefined ? options.opacity : 1,
    });
    material.name = "decal";
    if (options.doubleSide) material.side = THREE.DoubleSide;
    return {
      material,
      aspect: canvas.width / canvas.height,
      texture,
    };
  }

  /** 通用烘焙流程：画布重绘回调 + 张贴花材质 + 字体就绪后的重绘。 */
  bakeCanvasTexture(name, width, height, painter, options = {}) {
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext("2d");
    const redraw = () => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      if (options.bleed) {
        ctx.fillStyle = rgba(options.bleed, 0.012);
        ctx.fillRect(0, 0, width, height);
      }
      painter(ctx, width, height, createSeededRandom(hashString(name) + 17));
    };
    redraw();

    const decal = this.createDecalMaterial(canvas, options);
    if (options.text) {
      this.refreshCallbacks.push(() => {
        redraw();
        decal.texture.needsUpdate = true;
      });
    }
    return decal;
  }

  /** 获得（或惰性烘焙）指定名称的贴花。 */
  decal(name) {
    const cacheKey = "d:" + name;
    const cached = this.cache.get(cacheKey);
    if (cached) return cached;

    const baker = this.bakers[name];
    let result;
    if (!baker) {
      if (!this.warnedNames.has(name)) {
        this.warnedNames.add(name);
        console.warn(`[mats] unknown decal "${name}"`);
      }
      result = this.decal("grime_streak");
    } else {
      const decal = baker();
      result = {
        material: decal.material,
        aspect: decal.aspect,
      };
      result.material.name = "decal_" + name;
    }
    this.cache.set(cacheKey, result);
    return result;
  }

  /** 使用数字图集中的单帧生成数字贴花。 */
  number(value) {
    const cacheKey = "n:" + value;
    const cached = this.cache.get(cacheKey);
    if (cached) return cached;

    const numbersMaterial = this.decal("numbers_0_9").material;
    const map = numbersMaterial.map.clone();
    map.repeat.set(0.1, 1);
    map.offset.set((Math.abs(value | 0) % 10) / 10, 0);
    map.needsUpdate = true;

    const material = numbersMaterial.clone();
    material.map = map;
    this.refreshCallbacks.push(() => {
      map.needsUpdate = true;
    });

    const result = {
      material,
      aspect: 0.5,
    };
    this.cache.set(cacheKey, result);
    return result;
  }

  /** 生成喷字标签；文本先转大写，再按宽度自适应缩放。 */
  label(text, options = {}) {
    text = String(text === undefined ? "" : text).toUpperCase() || " ";
    const colorName = STENCIL_COLORS[options.color] ? options.color : "white";
    const fontStyle = options.font === "sans" ? "sans" : "stencil";
    const distress = options.distress !== undefined ? +options.distress : 0.35;
    const cacheKey = `l:${text}|${colorName}|${fontStyle}|${distress}`;
    const cached = this.cache.get(cacheKey);
    if (cached) return cached;

    const baseSize = 128;
    const baseline = 100;
    const measureCtx = createCanvas(4, 4).getContext("2d");
    const font = fontStyle === "sans" ? FONT_SANS : FONT_STENCIL;
    const weight = fontStyle === "sans" ? 600 : 700;
    const spacing = baseline * 0.06;
    const textWidth = measureStencilWidth(measureCtx, text, baseline, font, weight, spacing);
    const scale = Math.min(1, 2e3 / (textWidth + 32));
    const canvasWidth = Math.max(48, Math.ceil((textWidth + 32) * scale));
    const canvasHeight = Math.ceil(baseSize * scale);

    const decal = this.bakeCanvasTexture(
      cacheKey,
      canvasWidth,
      canvasHeight,
      (ctx, width, height, random) => {
        ctx.save();
        ctx.scale(scale, scale);
        drawStencilText(ctx, text, 16, baseSize * 0.84, baseSize, rgba(STENCIL_COLORS[colorName]), {
          font: fontStyle,
          weight,
          spacing,
          fitW: textWidth,
        });
        ctx.restore();
        applyDistress(ctx, width, height, distress, random);
      },
      {
        bleed: STENCIL_COLORS[colorName],
        text: true,
        rough: 0.65,
      },
    );

    const result = {
      material: decal.material,
      aspect: decal.aspect,
    };
    result.material.name = "label";
    this.cache.set(cacheKey, result);
    return result;
  }

  /** 中文字体加载完成后重绘所有含文字的贴花，避免回退字体被烘焙进纹理。 */
  installFontRefresh() {
    try {
      if (typeof document !== "undefined" && document.fonts && document.fonts.load) {
        let pendingTimer = 0;
        const refresh = () => {
          pendingTimer = 0;
          for (let callback of this.refreshCallbacks) {
            try {
              callback();
            } catch {}
          }
        };
        for (let font of [
          '700 20px "PingFang SC"',
          '900 20px "PingFang SC"',
          '600 20px "PingFang SC"',
          '500 20px "PingFang SC"',
        ]) {
          document.fonts.load(font).then(
            (loaded) => {
              if (loaded && loaded.length && !pendingTimer) pendingTimer = setTimeout(refresh, 120);
            },
            () => {},
          );
        }
      }
    } catch {}
  }

  bytes() {
    return this.estimatedBytes;
  }

  // -------------------------------------------------------------------------
  // 通用图形：警示三角、品牌铭牌。
  // -------------------------------------------------------------------------

  drawHazardTriangle(ctx, width, height, fillColor) {
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(width / 2, height * 0.12);
    ctx.lineTo(width * 0.9, height * 0.84);
    ctx.lineTo(width * 0.1, height * 0.84);
    ctx.closePath();
    ctx.lineWidth = width * 0.11;
    ctx.strokeStyle = rgba(STENCIL_COLORS.black);
    ctx.stroke();
    ctx.fillStyle = fillColor;
    ctx.fill();
    ctx.lineWidth = width * 0.035;
    ctx.strokeStyle = rgba(STENCIL_COLORS.black);
    ctx.stroke();
  }

  drawLogoPlate(ctx, width, height, color, drawMark, title, subtitle, accent) {
    ctx.fillStyle = ctx.strokeStyle = rgba(color);
    const markSize = height;
    ctx.save();
    ctx.translate(markSize * 0.5, markSize * 0.5);
    drawMark(ctx, markSize * 0.38, rgba(accent || color));
    ctx.restore();
    drawStencilText(ctx, title, markSize * 1, height * 0.6, height * 0.42, rgba(color), {
      weight: 900,
      bridges: false,
      maxW: width - markSize * 1.05,
      spacing: height * 0.012,
    });
    ctx.fillStyle = rgba(accent || color);
    ctx.fillRect(markSize * 1, height * 0.67, width - markSize * 1.12, height * 0.022);
    drawStencilText(ctx, subtitle, markSize * 1, height * 0.84, height * 0.115, rgba(color), {
      font: "sans",
      weight: 600,
      spacing: height * 0.035,
      maxW: width - markSize * 1.1,
    });
  }

  // -------------------------------------------------------------------------
  // 贴花烘焙方法。
  // -------------------------------------------------------------------------

  bakeHazardFlammable() {
    return this.bakeCanvasTexture(
      "hazard_flammable",
      256,
      256,
      (ctx, width, height, random) => {
        ctx.save();
        ctx.translate(width / 2, height / 2);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = rgba(STENCIL_COLORS.red);
        ctx.fillRect(-86, -86, 172, 172);
        ctx.strokeStyle = rgba(STENCIL_COLORS.white);
        ctx.lineWidth = 5;
        ctx.strokeRect(-76, -76, 152, 152);
        ctx.restore();

        ctx.save();
        ctx.translate(width / 2, height / 2 - 8);
        ctx.fillStyle = rgba(STENCIL_COLORS.white);
        ctx.beginPath();
        ctx.moveTo(2, -64);
        ctx.bezierCurveTo(34, -28, 40, 6, 24, 28);
        ctx.bezierCurveTo(12, 44, -12, 44, -24, 28);
        ctx.bezierCurveTo(-40, 6, -20, -12, -15, -34);
        ctx.bezierCurveTo(-6, -28, 0, -44, 2, -64);
        ctx.fill();
        ctx.fillStyle = rgba(STENCIL_COLORS.red);
        ctx.beginPath();
        ctx.moveTo(1, -10);
        ctx.bezierCurveTo(15, 6, 15, 24, 0, 31);
        ctx.bezierCurveTo(-15, 24, -13, 8, 1, -10);
        ctx.fill();
        ctx.fillStyle = rgba(STENCIL_COLORS.white);
        ctx.fillRect(-34, 50, 68, 6);
        ctx.restore();

        drawStencilText(ctx, "3", width / 2, height * 0.9, 34, rgba(STENCIL_COLORS.white), {
          align: "center",
          weight: 900,
          bridges: false,
        });
        applyDistress(ctx, width, height, 0.3, random);
      },
      {
        bleed: STENCIL_COLORS.red,
        text: true,
      },
    );
  }

  bakeHazardVoltage() {
    return this.bakeCanvasTexture(
      "hazard_voltage",
      256,
      256,
      (ctx, width, height, random) => {
        this.drawHazardTriangle(ctx, width, height, rgba(STENCIL_COLORS.yellow));
        ctx.fillStyle = rgba(STENCIL_COLORS.black);
        ctx.save();
        ctx.translate(width / 2, height * 0.56);
        ctx.beginPath();
        [
          [12, -58],
          [-24, 4],
          [-3, 4],
          [-16, 50],
          [26, -14],
          [5, -14],
          [22, -58],
        ].forEach((point, index) =>
          index ? ctx.lineTo(point[0], point[1]) : ctx.moveTo(point[0], point[1]),
        );
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        applyDistress(ctx, width, height, 0.3, random);
      },
      {
        bleed: STENCIL_COLORS.yellow,
      },
    );
  }

  bakeHazardGeneral() {
    return this.bakeCanvasTexture(
      "hazard_general",
      256,
      256,
      (ctx, width, height, random) => {
        this.drawHazardTriangle(ctx, width, height, rgba(STENCIL_COLORS.yellow));
        ctx.fillStyle = rgba(STENCIL_COLORS.black);
        ctx.beginPath();
        ctx.moveTo(width / 2 - 13, height * 0.34);
        ctx.lineTo(width / 2 + 13, height * 0.34);
        ctx.lineTo(width / 2 + 7, height * 0.62);
        ctx.lineTo(width / 2 - 7, height * 0.62);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.arc(width / 2, height * 0.715, 11, 0, 7);
        ctx.fill();
        applyDistress(ctx, width, height, 0.3, random);
      },
      {
        bleed: STENCIL_COLORS.yellow,
      },
    );
  }

  bakeArrow() {
    return this.bakeCanvasTexture(
      "arrow",
      384,
      192,
      (ctx, width, height, random) => {
        ctx.fillStyle = rgba(STENCIL_COLORS.white);
        ctx.beginPath();
        [
          [20, 68],
          [226, 68],
          [226, 22],
          [364, 96],
          [226, 170],
          [226, 124],
          [20, 124],
        ].forEach((point, index) =>
          index ? ctx.lineTo(point[0], point[1]) : ctx.moveTo(point[0], point[1]),
        );
        ctx.closePath();
        ctx.fill();
        ctx.globalCompositeOperation = "destination-out";
        ctx.fillRect(118, 0, 9, height);
        ctx.fillRect(232, 0, 7, height);
        ctx.globalCompositeOperation = "source-over";
        applyDistress(ctx, width, height, 0.5, random);
      },
      {
        bleed: STENCIL_COLORS.white,
      },
    );
  }

  bakeNoEntry() {
    return this.bakeCanvasTexture(
      "no_entry",
      256,
      256,
      (ctx, width, height, random) => {
        ctx.fillStyle = rgba(STENCIL_COLORS.white);
        ctx.beginPath();
        ctx.arc(128, 128, 112, 0, 7);
        ctx.fill();
        ctx.fillStyle = rgba(STENCIL_COLORS.red);
        ctx.beginPath();
        ctx.arc(128, 128, 102, 0, 7);
        ctx.fill();
        ctx.fillStyle = rgba(STENCIL_COLORS.white);
        ctx.fillRect(52, 106, 152, 44);
        applyDistress(ctx, width, height, 0.3, random);
      },
      {
        bleed: STENCIL_COLORS.red,
      },
    );
  }

  bakeLogoA() {
    return this.bakeCanvasTexture(
      "logo_a",
      640,
      192,
      (ctx, width, height, random) => {
        this.drawLogoPlate(
          ctx,
          width,
          height,
          STENCIL_COLORS.white,
          (markCtx, markSize) => {
            markCtx.lineWidth = markSize * 0.13;
            markCtx.beginPath();
            markCtx.arc(0, 0, markSize * 0.92, 0.25 * Math.PI, 1.75 * Math.PI);
            markCtx.stroke();
            markCtx.beginPath();
            markCtx.moveTo(0, -markSize * 1.08);
            markCtx.lineTo(markSize * 0.26, 0);
            markCtx.lineTo(0, markSize * 0.62);
            markCtx.lineTo(-markSize * 0.26, 0);
            markCtx.closePath();
            markCtx.fill();
            markCtx.beginPath();
            markCtx.moveTo(markSize * 0.5, 0);
            markCtx.lineTo(markSize * 1.12, -markSize * 0.1);
            markCtx.lineTo(markSize * 1.12, markSize * 0.1);
            markCtx.closePath();
            markCtx.fill();
          },
          "北辰海运",
          "北极 · 大西洋 · 支线运输",
        );
        applyDistress(ctx, width, height, 0.35, random);
      },
      {
        bleed: STENCIL_COLORS.white,
        text: true,
      },
    );
  }

  bakeLogoB() {
    return this.bakeCanvasTexture(
      "logo_b",
      640,
      192,
      (ctx, width, height, random) => {
        this.drawLogoPlate(
          ctx,
          width,
          height,
          STENCIL_COLORS.white,
          (markCtx, markSize, accent) => {
            markCtx.fillStyle = accent;
            for (let i = 0; i < 2; i++) {
              const base = -markSize * 0.35 + i * markSize * 0.55;
              const wave = markSize * (0.3 - i * 0.06);
              markCtx.beginPath();
              markCtx.moveTo(-markSize * 1.05, base - markSize * 0.25);
              markCtx.quadraticCurveTo(-markSize * 0.3, base - markSize * 0.2, 0, base + markSize * 0.35);
              markCtx.quadraticCurveTo(markSize * 0.3, base - markSize * 0.2, markSize * 1.05, base - markSize * 0.25);
              markCtx.quadraticCurveTo(markSize * 0.35, base + wave * 0.2, 0, base + markSize * 0.35 + wave);
              markCtx.quadraticCurveTo(-markSize * 0.35, base + wave * 0.2, -markSize * 1.05, base - markSize * 0.25);
              markCtx.fill();
            }
          },
          "沧澜远洋",
          "集装箱运输",
          STENCIL_COLORS.orange,
        );
        applyDistress(ctx, width, height, 0.35, random);
      },
      {
        bleed: STENCIL_COLORS.white,
        text: true,
      },
    );
  }

  bakeLogoC() {
    return this.bakeCanvasTexture(
      "logo_c",
      640,
      192,
      (ctx, width, height, random) => {
        this.drawLogoPlate(
          ctx,
          width,
          height,
          STENCIL_COLORS.navy,
          (markCtx, markSize) => {
            markCtx.beginPath();
            markCtx.arc(0, markSize * 0.25, markSize * 0.55, Math.PI, 0);
            markCtx.closePath();
            markCtx.fill();
            markCtx.lineWidth = markSize * 0.1;
            markCtx.lineCap = "butt";
            for (let i = 0; i < 7; i++) {
              const angle = Math.PI + ((i + 0.5) / 7) * Math.PI;
              markCtx.beginPath();
              markCtx.moveTo(
                Math.cos(angle) * markSize * 0.7,
                markSize * 0.25 + Math.sin(angle) * markSize * 0.7,
              );
              markCtx.lineTo(
                Math.cos(angle) * markSize * 1.05,
                markSize * 0.25 + Math.sin(angle) * markSize * 1.05,
              );
              markCtx.stroke();
            }
            markCtx.fillRect(-markSize * 1.05, markSize * 0.42, markSize * 2.1, markSize * 0.13);
            markCtx.fillRect(-markSize * 0.8, markSize * 0.68, markSize * 1.6, markSize * 0.1);
          },
          "远星海运",
          "远洋 · 冷链 · 散货",
        );
        applyDistress(ctx, width, height, 0.35, random);
      },
      {
        bleed: STENCIL_COLORS.navy,
        text: true,
      },
    );
  }

  bakeLogoD() {
    return this.bakeCanvasTexture(
      "logo_d",
      640,
      192,
      (ctx, width, height, random) => {
        this.drawLogoPlate(
          ctx,
          width,
          height,
          STENCIL_COLORS.white,
          (markCtx, markSize, accent) => {
            markCtx.fillRect(-markSize, -markSize, markSize * 0.5, markSize * 2);
            markCtx.fillRect(markSize * 0.5, -markSize, markSize * 0.5, markSize * 2);
            markCtx.fillRect(-markSize, -markSize * 0.2, markSize * 2, markSize * 0.4);
            markCtx.fillStyle = accent;
            markCtx.fillRect(-markSize * 0.32, -markSize, markSize * 0.64, markSize * 0.5);
            markCtx.fillRect(-markSize * 0.32, markSize * 0.5, markSize * 0.64, markSize * 0.5);
          },
          "联合驳运",
          "多式联运",
          STENCIL_COLORS.yellow,
        );
        applyDistress(ctx, width, height, 0.35, random);
      },
      {
        bleed: STENCIL_COLORS.white,
        text: true,
      },
    );
  }
  bakeBerth4() {
    return this.bakeCanvasTexture(
      "berth4",
      640,
      224,
      (ctx, width, height, random) => {
        ctx.strokeStyle = rgba(STENCIL_COLORS.yellow);
        ctx.lineWidth = 12;
        ctx.strokeRect(14, 14, width - 28, height - 28);
        ctx.globalCompositeOperation = "destination-out";
        for (let x of [width * 0.25, width * 0.75]) ctx.fillRect(x - 6, 0, 12, height);
        ctx.globalCompositeOperation = "source-over";
        drawStencilText(ctx, "四号泊位", width / 2, height * 0.76, height * 0.66, rgba(STENCIL_COLORS.yellow), {
          align: "center",
          weight: 900,
          maxW: width - 80,
        });
        applyDistress(ctx, width, height, 0.55, random);
      },
      {
        bleed: STENCIL_COLORS.yellow,
        text: true,
      },
    );
  }

  bakeCautionStripes() {
    return this.bakeCanvasTexture(
      "caution_stripes",
      512,
      128,
      (ctx, width, height, random) => {
        ctx.fillStyle = rgba(STENCIL_COLORS.black);
        ctx.fillRect(0, 8, width, height - 16);
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 8, width, height - 16);
        ctx.clip();
        ctx.fillStyle = rgba(STENCIL_COLORS.yellow);
        for (let x = -height; x < width + height; x += 64) {
          ctx.beginPath();
          ctx.moveTo(x, height);
          ctx.lineTo(x + 32, height);
          ctx.lineTo(x + 32 + height, 0);
          ctx.lineTo(x + height, 0);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
        applyDistress(ctx, width, height, 0.5, random);
      },
      {
        bleed: STENCIL_COLORS.black,
      },
    );
  }

  bakeGrimeStreak() {
    return this.bakeCanvasTexture(
      "grime_streak",
      128,
      256,
      (ctx, width, height, random) => {
        for (let i = 0; i < 46; i++) {
          const x = width * (0.12 + 0.76 * (random() * 0.5 + random() * 0.5));
          const length = height * (0.25 + random() * 0.7);
          const streakWidth = 1.5 + random() * random() * 12;
          const alpha = 0.05 + random() * 0.16;
          const gradient = ctx.createLinearGradient(0, 0, 0, length);
          gradient.addColorStop(0, `rgba(26,23,19,${alpha})`);
          gradient.addColorStop(0.15, `rgba(26,23,19,${alpha * 1.3})`);
          gradient.addColorStop(1, "rgba(26,23,19,0)");
          ctx.fillStyle = gradient;
          ctx.fillRect(x - streakWidth / 2 + (random() - 0.5) * 2, 0, streakWidth, length);
        }
      },
      {
        rough: 0.85,
        bleed: [26, 23, 19],
      },
    );
  }

  bakeRustRun() {
    return this.bakeCanvasTexture(
      "rust_run",
      128,
      256,
      (ctx, width, height, random) => {
        for (let i = 0; i < 40; i++) {
          const x = width * (0.2 + 0.6 * (random() * 0.5 + random() * 0.5));
          const length = height * (0.2 + random() * 0.75);
          const streakWidth = 1.2 + random() * random() * 9;
          const alpha = 0.08 + random() * 0.22;
          const color = random() < 0.5 ? "118,52,18" : "150,78,26";
          const gradient = ctx.createLinearGradient(0, 8, 0, length);
          gradient.addColorStop(0, `rgba(${color},${alpha * 1.4})`);
          gradient.addColorStop(0.3, `rgba(${color},${alpha})`);
          gradient.addColorStop(1, `rgba(${color},0)`);
          ctx.fillStyle = gradient;
          ctx.fillRect(x - streakWidth / 2, 8, streakWidth, length);
        }
        for (let i = 0; i < 9; i++) {
          ctx.fillStyle = `rgba(${random() < 0.5 ? "70,30,14" : "104,44,16"},${0.5 + random() * 0.4})`;
          drawBlobPath(
            ctx,
            width * (0.3 + random() * 0.4),
            6 + random() * 12,
            3 + random() * 8,
            random,
            0.5,
            7,
          );
          ctx.fill();
        }
      },
      {
        rough: 0.9,
        bleed: [118, 52, 18],
      },
    );
  }

  bakeOilStain() {
    return this.bakeCanvasTexture(
      "oil_stain",
      256,
      256,
      (ctx, width, height, random) => {
        for (let i = 0; i < 26; i++) {
          const angle = random() * 7;
          const distance = Math.pow(random(), 1.5) * width * 0.26;
          const x = width / 2 + Math.cos(angle) * distance;
          const y = height / 2 + Math.sin(angle) * distance * 0.8;
          const radius = width * (0.06 + random() * 0.16);
          const gradient = ctx.createRadialGradient(x, y, radius * 0.2, x, y, radius);
          gradient.addColorStop(0, `rgba(10,10,11,${0.35 + random() * 0.3})`);
          gradient.addColorStop(0.75, "rgba(12,11,10,0.22)");
          gradient.addColorStop(1, "rgba(12,11,10,0)");
          ctx.fillStyle = gradient;
          ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
        }
        for (let i = 0; i < 30; i++) {
          ctx.fillStyle = `rgba(10,10,11,${0.3 + random() * 0.4})`;
          const angle = random() * 7;
          const distance = width * (0.25 + random() * 0.2);
          ctx.beginPath();
          ctx.arc(
            width / 2 + Math.cos(angle) * distance,
            height / 2 + Math.sin(angle) * distance,
            1 + random() * 4,
            0,
            7,
          );
          ctx.fill();
        }
      },
      {
        rough: 0.12,
        bleed: [10, 10, 11],
      },
    );
  }

  bakeLeakStain() {
    return this.bakeCanvasTexture(
      "leak_stain",
      192,
      256,
      (ctx, width, height, random) => {
        for (let i = 0; i < 18; i++) {
          const x = width * (0.3 + random() * 0.4);
          const y = height * (0.12 + random() * 0.2);
          const radius = width * (0.1 + random() * 0.2);
          const gradient = ctx.createRadialGradient(x, y, radius * 0.5, x, y, radius);
          gradient.addColorStop(0, "rgba(150,146,130,0.0)");
          gradient.addColorStop(0.8, `rgba(168,162,140,${0.18 + random() * 0.2})`);
          gradient.addColorStop(1, "rgba(168,162,140,0)");
          ctx.fillStyle = gradient;
          ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
        }
        for (let i = 0; i < 22; i++) {
          const x = width * (0.25 + 0.5 * random());
          const length = height * (0.3 + random() * 0.6);
          const streakWidth = 2 + random() * 9;
          const alpha = 0.08 + random() * 0.16;
          const color = random() < 0.6 ? "160,154,132" : "60,66,52";
          const gradient = ctx.createLinearGradient(0, height * 0.2, 0, height * 0.2 + length);
          gradient.addColorStop(0, `rgba(${color},${alpha})`);
          gradient.addColorStop(1, `rgba(${color},0)`);
          ctx.fillStyle = gradient;
          ctx.fillRect(x, height * 0.2, streakWidth, length);
        }
      },
      {
        rough: 0.8,
        bleed: [160, 154, 132],
      },
    );
  }
  bakeBulletMetal() {
    return this.bakeCanvasTexture(
      "bullet_metal",
      128,
      128,
      (ctx, width, height, random) => {
        ctx.fillStyle = "rgba(96,52,40,0.9)";
        drawBlobPath(ctx, 64, 64, 30, random, 0.4, 11);
        ctx.fill();
        ctx.fillStyle = "rgba(150,152,156,0.95)";
        drawBlobPath(ctx, 64, 64, 22, random, 0.3, 12);
        ctx.fill();
        ctx.strokeStyle = "rgba(205,207,210,0.9)";
        ctx.lineWidth = 1;
        for (let i = 0; i < 14; i++) {
          const angle = random() * 7;
          ctx.beginPath();
          ctx.moveTo(64 + Math.cos(angle) * 9, 64 + Math.sin(angle) * 9);
          ctx.lineTo(
            64 + Math.cos(angle) * (16 + random() * 10),
            64 + Math.sin(angle) * (16 + random() * 10),
          );
          ctx.stroke();
        }
        const gradient = ctx.createRadialGradient(64, 64, 2, 64, 64, 12);
        gradient.addColorStop(0, "rgba(4,4,5,1)");
        gradient.addColorStop(0.75, "rgba(10,10,12,1)");
        gradient.addColorStop(1, "rgba(70,72,76,0.9)");
        ctx.fillStyle = gradient;
        drawBlobPath(ctx, 64, 64, 12, random, 0.15, 12);
        ctx.fill();
        ctx.strokeStyle = "rgba(230,232,235,0.85)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(64, 64, 12.5, 3.6, 5.6);
        ctx.stroke();
      },
      {
        rough: 0.4,
        metal: 0.8,
        bleed: [96, 52, 40],
      },
    );
  }

  bakeBulletConcrete() {
    return this.bakeCanvasTexture(
      "bullet_concrete",
      128,
      128,
      (ctx, width, height, random) => {
        const gradient = ctx.createRadialGradient(64, 64, 20, 64, 64, 60);
        gradient.addColorStop(0, "rgba(176,172,162,0.5)");
        gradient.addColorStop(1, "rgba(176,172,162,0)");
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, width, height);
        ctx.fillStyle = "rgba(168,164,154,0.95)";
        drawBlobPath(ctx, 64, 64, 32, random, 0.35, 13);
        ctx.fill();
        ctx.fillStyle = "rgba(120,116,108,0.95)";
        drawBlobPath(ctx, 65, 66, 20, random, 0.35, 11);
        ctx.fill();
        ctx.strokeStyle = "rgba(40,38,36,0.8)";
        ctx.lineWidth = 1;
        for (let i = 0; i < 6; i++) {
          let angle = random() * 7;
          let x = 64 + Math.cos(angle) * 14;
          let y = 64 + Math.sin(angle) * 14;
          ctx.beginPath();
          ctx.moveTo(x, y);
          for (let segment = 0; segment < 5; segment++) {
            angle += (random() - 0.5) * 0.9;
            x += Math.cos(angle) * 8;
            y += Math.sin(angle) * 8;
            ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
        const holeGradient = ctx.createRadialGradient(64, 64, 1, 64, 64, 11);
        holeGradient.addColorStop(0, "rgba(18,17,16,1)");
        holeGradient.addColorStop(1, "rgba(60,58,54,0.95)");
        ctx.fillStyle = holeGradient;
        drawBlobPath(ctx, 64, 64, 10, random, 0.3, 9);
        ctx.fill();
        for (let i = 0; i < 40; i++) {
          ctx.fillStyle = `rgba(${random() < 0.5 ? "90,86,80" : "190,186,176"},0.8)`;
          const angle = random() * 7;
          const distance = 10 + random() * 24;
          ctx.fillRect(
            64 + Math.cos(angle) * distance,
            64 + Math.sin(angle) * distance,
            1 + random() * 2,
            1 + random() * 2,
          );
        }
      },
      {
        rough: 0.95,
        bleed: [168, 164, 154],
      },
    );
  }

  bakeScorch() {
    return this.bakeCanvasTexture(
      "scorch",
      256,
      256,
      (ctx, width, height, random) => {
        for (let i = 0; i < 40; i++) {
          const angle = random() * 7;
          const distance = Math.pow(random(), 1.2) * width * 0.3;
          const x = width / 2 + Math.cos(angle) * distance;
          const y = height / 2 + Math.sin(angle) * distance;
          const radius =
            width * (0.07 + random() * 0.15) * (1.2 - distance / (width * 0.4));
          const gradient = ctx.createRadialGradient(x, y, 0, x, y, Math.max(4, radius));
          gradient.addColorStop(0, `rgba(8,7,6,${0.3 + random() * 0.3})`);
          gradient.addColorStop(1, "rgba(8,7,6,0)");
          ctx.fillStyle = gradient;
          ctx.fillRect(0, 0, width, height);
        }
        ctx.strokeStyle = "rgba(8,7,6,0.25)";
        for (let i = 0; i < 50; i++) {
          const angle = random() * 7;
          const inner = width * 0.1;
          const outer = width * (0.25 + random() * 0.22);
          ctx.lineWidth = 1 + random() * 3;
          ctx.beginPath();
          ctx.moveTo(width / 2 + Math.cos(angle) * inner, height / 2 + Math.sin(angle) * inner);
          ctx.lineTo(width / 2 + Math.cos(angle) * outer, height / 2 + Math.sin(angle) * outer);
          ctx.stroke();
        }
      },
      {
        rough: 0.95,
        bleed: [8, 7, 6],
      },
    );
  }

  bakeCrack() {
    return this.bakeCanvasTexture(
      "crack",
      256,
      256,
      (ctx, width, height, random) => {
        ctx.lineCap = "round";
        ctx.lineJoin = "round";

        const branch = (x, y, angle, length, strokeWidth, depth) => {
          ctx.strokeStyle = `rgba(20,19,18,${0.6 + 0.35 * Math.min(1, strokeWidth / 2.5)})`;
          ctx.lineWidth = strokeWidth;
          ctx.beginPath();
          ctx.moveTo(x, y);
          const segments = Math.floor(length / 9);
          for (let i = 0; i < segments; i++) {
            angle += (random() - 0.5) * 0.8;
            x += Math.cos(angle) * 9;
            y += Math.sin(angle) * 9;
            ctx.lineTo(x, y);
            if (depth > 0 && random() < 0.22) {
              ctx.stroke();
              const direction = random() < 0.5 ? 1 : -1;
              const turn = direction * (0.5 + random() * 0.7);
              branch(x, y, angle + turn, length * (0.3 + random() * 0.3), strokeWidth * 0.6, depth - 1);
              ctx.strokeStyle = `rgba(20,19,18,${0.6 + 0.35 * Math.min(1, strokeWidth / 2.5)})`;
              ctx.lineWidth = strokeWidth;
              ctx.beginPath();
              ctx.moveTo(x, y);
            }
          }
          ctx.stroke();
        };

        branch(width * 0.5, height * 0.5, random() * 7, width * 0.42, 2.6, 3);
        branch(width * 0.5, height * 0.5, random() * 7 + 2, width * 0.4, 2.2, 3);
        branch(width * 0.5, height * 0.5, random() * 7 + 4, width * 0.36, 1.8, 2);
      },
      {
        rough: 0.95,
        bleed: [20, 19, 18],
      },
    );
  }

  bakeGraffitiTag() {
    const ink = "rgba(206,214,208,0.92)";
    const strokes = [
      [
        [40, 60],
        [36, 130],
        [48, 200],
        [70, 150],
        [44, 128],
        [80, 110],
        [104, 70],
      ],
      [
        [104, 70],
        [76, 140],
        [108, 190],
        [150, 200],
        [150, 110],
        [140, 60],
        [112, 84],
      ],
      [
        [168, 196],
        [172, 120],
        [186, 62],
        [200, 110],
        [226, 92],
        [214, 150],
        [236, 196],
      ],
      [
        [250, 76],
        [300, 60],
        [318, 66],
        [282, 110],
        [262, 178],
        [300, 200],
        [334, 176],
      ],
    ];

    return this.bakeCanvasTexture(
      "graffiti_tag",
      384,
      256,
      (ctx, width, height, random) => {
        ctx.lineCap = "round";
        ctx.lineJoin = "round";

        const strokePath = (points, lineWidth, color) => {
          ctx.strokeStyle = color;
          ctx.lineWidth = lineWidth;
          ctx.beginPath();
          ctx.moveTo(points[0][0], points[0][1]);
          for (let i = 1; i < points.length - 1; i += 2) {
            ctx.quadraticCurveTo(points[i][0], points[i][1], points[i + 1][0], points[i + 1][1]);
          }
          ctx.stroke();
        };

        for (let points of strokes) {
          strokePath(points, 12, "rgba(206,214,208,0.25)");
          strokePath(points, 7, ink);
        }
        strokePath(
          [
            [30, 222],
            [180, 236],
            [352, 206],
          ],
          5,
          ink,
        );
        strokePath(
          [
            [330, 40],
            [344, 30],
            [356, 44],
          ],
          5,
          ink,
        );

        for (let i = 0; i < 7; i++) {
          const x = 50 + random() * 290;
          const y = 150 + random() * 50;
          const length = 12 + random() * 46;
          const gradient = ctx.createLinearGradient(0, y, 0, y + length);
          gradient.addColorStop(0, ink);
          gradient.addColorStop(1, "rgba(206,214,208,0)");
          ctx.fillStyle = gradient;
          ctx.fillRect(x, y, 2 + random() * 2, length);
        }
        for (let i = 0; i < 260; i++) {
          ctx.fillStyle = `rgba(206,214,208,${random() * 0.5})`;
          ctx.fillRect(30 + random() * 330, 40 + random() * 190, 1.2, 1.2);
        }
        applyDistress(ctx, width, height, 0.25, random);
      },
      {
        rough: 0.6,
        bleed: [206, 214, 208],
      },
    );
  }
  bakeCscPlate() {
    return this.bakeCanvasTexture(
      "csc_plate",
      288,
      200,
      (ctx, width, height, random) => {
        const plateGradient = ctx.createLinearGradient(0, 0, width, height);
        plateGradient.addColorStop(0, "rgb(150,152,150)");
        plateGradient.addColorStop(0.5, "rgb(176,178,176)");
        plateGradient.addColorStop(1, "rgb(138,140,138)");
        ctx.fillStyle = plateGradient;
        ctx.beginPath();
        ctx.roundRect
          ? ctx.roundRect(3, 3, width - 6, height - 6, 8)
          : ctx.rect(3, 3, width - 6, height - 6);
        ctx.fill();
        ctx.strokeStyle = "rgba(40,42,44,0.8)";
        ctx.lineWidth = 2;
        ctx.strokeRect(11, 11, width - 22, height - 22);

        for (let [x, y] of [
          [20, 20],
          [width - 20, 20],
          [20, height - 20],
          [width - 20, height - 20],
        ]) {
          ctx.fillStyle = "rgb(96,98,98)";
          ctx.beginPath();
          ctx.arc(x, y, 5, 0, 7);
          ctx.fill();
          ctx.fillStyle = "rgba(230,232,232,0.7)";
          ctx.beginPath();
          ctx.arc(x - 1.2, y - 1.2, 2, 0, 7);
          ctx.fill();
        }

        const textColor = "rgba(28,30,32,0.92)";
        drawStencilText(ctx, "安全检验铭牌", width / 2, 46, 19, textColor, {
          font: "sans",
          weight: 600,
          align: "center",
          spacing: 1.5,
          maxW: width - 60,
        });
        [
          "检验编号 SL/PA-4207/19",
          "制造日期 2019年03月",
          "设备编号 SLTU 402719 6",
          "最大总重 30 480 千克",
          "堆码载荷 192 000 千克",
          "横向试验 150 千牛",
          "下次检验 2027年09月",
        ].forEach((line, index) => {
          drawStencilText(ctx, line, 30, 70 + index * 16.5, 11, textColor, {
            font: "mono",
            weight: 500,
            spacing: 0,
            maxW: width - 60,
          });
          ctx.fillStyle = "rgba(28,30,32,0.35)";
          ctx.fillRect(30, 73 + index * 16.5, width - 60, 1);
        });

        ctx.fillStyle = "rgba(60,40,24,0.25)";
        for (let i = 0; i < 30; i++) {
          drawBlobPath(ctx, random() * width, random() * height, 2 + random() * 9, random, 0.5, 7);
          ctx.fill();
        }
      },
      {
        rough: 0.45,
        metal: 0.75,
        text: true,
      },
    );
  }

  bakeNumbers() {
    return this.bakeCanvasTexture(
      "numbers_0_9",
      640,
      128,
      (ctx, width, height, random) => {
        for (let digit = 0; digit < 10; digit++) {
          drawStencilText(ctx, String(digit), digit * 64 + 32, height * 0.86, height * 0.92, rgba(STENCIL_COLORS.white), {
            align: "center",
            weight: 900,
            maxW: 54,
          });
        }
        applyDistress(ctx, width, height, 0.3, random);
      },
      {
        bleed: STENCIL_COLORS.white,
        text: true,
      },
    );
  }
}

/** 把生成的 uniform 与表面补丁注入 three.js 标准材质。 */
function applyMaterialPatch(shader, uniforms) {
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = shader.vertexShader
    .replace(
      "#include <common>",
      `#include <common>
` + TRIPLANAR_VERTEX_COMMON_PATCH,
    )
    .replace(
      "#include <project_vertex>",
      `#include <project_vertex>
` + TRIPLANAR_VERTEX_PROJECT_PATCH,
    );
  shader.fragmentShader = shader.fragmentShader
    .replace(
      "#include <common>",
      `#include <common>
` + SURFACE_FRAGMENT_COMMON_PATCH,
    )
    .replace("#include <map_fragment>", SURFACE_MAP_PATCH)
    .replace("#include <roughnessmap_fragment>", SURFACE_ROUGHNESS_PATCH)
    .replace("#include <metalnessmap_fragment>", SURFACE_METALNESS_PATCH)
    .replace("#include <normal_fragment_maps>", SURFACE_NORMAL_PATCH)
    .replace("#include <aomap_fragment>", SURFACE_AO_PATCH);
}
// ---------------------------------------------------------------------------
// 材质库：GPU 烘焙纹理集，再组装带湿滑/三平面参数的 MeshStandardMaterial。
// ---------------------------------------------------------------------------

export class MaterialsLibrary {
  static async create(ctx) {
    return new MaterialsLibrary(ctx);
  }

  /** 材质展示场景：按名称铺开材质球，检查 PBR 与湿滑效果。 */
  static showcase(ctx) {
    return showcaseMaterials(ctx);
  }

  constructor(ctx) {
    const renderer = ctx.renderer || (ctx.render && ctx.render.renderer);
    const params = ctx.params || {};
    const requestedTextureSize =
      +(params.tex || 0) || (ctx.quality && ctx.quality.tex) || 1024;

    this.ctx = ctx;
    this.renderer = renderer;
    this.params = params;
    this.requestedTextureSize = requestedTextureSize;
    this.maxTextureSize = Math.min(requestedTextureSize, 1024);
    this.maxAnisotropy = Math.min(
      8,
      renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1,
    );

    this.uniforms = {
      wet: {
        value: params.wet !== undefined ? +params.wet : 1,
      },
    };
    this.bakeStats = {
      sets: 0,
      bytes: 0,
      ms: 0,
    };

    this.quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.bakeScene = new THREE.Scene();
    this.quadMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quadMesh.frustumCulled = false;
    this.bakeScene.add(this.quadMesh);

    this.renderTargetCache = new Map();
    this.surfaceMaterialCache = new Map();
    this.textureSetCache = new Map();
    this.lastGenerationTime = 0;
    this.utilityMaterials = null;
    this.materialCache = new Map();
    this.warnedKeys = new Set();

    this.decalLibrary = new DecalLibrary(ctx, this.maxAnisotropy);
    this.decal = this.decalLibrary.decal.bind(this.decalLibrary);
    this.label = this.decalLibrary.label.bind(this.decalLibrary);
    this.number = this.decalLibrary.number.bind(this.decalLibrary);
    this.decalNames = this.decalLibrary.names;
    this.names = Object.keys(MATERIAL_PRESETS);
  }

  _createShaderMaterial(fragmentShader, uniforms) {
    return new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: MATERIAL_GEN_VERTEX_GLSL,
      fragmentShader,
      uniforms,
      depthTest: false,
      depthWrite: false,
    });
  }

  _ensureUtilityMaterials() {
    if (this.utilityMaterials) return this.utilityMaterials;
    this.utilityMaterials = {
      normal: this._createShaderMaterial(NORMAL_FROM_HEIGHT_FRAGMENT_GLSL, {
        tH: {
          value: null,
        },
        uK: {
          value: new THREE.Vector2(),
        },
        uTexel: {
          value: 0,
        },
      }),
      copy: this._createShaderMaterial(TEXTURE_COPY_FRAGMENT_GLSL, {
        tA: {
          value: null,
        },
        uSq: {
          value: 0,
        },
      }),
    };
    return this.utilityMaterials;
  }

  _renderToTarget(target, material) {
    this.quadMesh.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.bakeScene, this.quadCamera);
  }

  _createRenderTarget(size, srgb) {
    const target = new THREE.WebGLRenderTarget(size, size, {
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      anisotropy: this.maxAnisotropy,
      colorSpace: srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace,
    });
    this.bakeStats.bytes += size * size * 4 * 1.34;
    return target;
  }

  _resolveTextureSize(config) {
    let size = Math.round(this.maxTextureSize * config.size);
    if (config.hero && this.requestedTextureSize >= 2048) size = 2048;
    return Math.max(32, size);
  }

  /** 为一个表面生成反照率/ORM/法线三张纹理，并缓存整个纹理集。 */
  _generateTextureSet(setName) {
    const cached = this.textureSetCache.get(setName);
    if (cached) return cached;

    const config = TEXTURE_GENERATOR_CONFIGS[setName];
    const startTime = performance.now();
    const size = this._resolveTextureSize(config);
    const tile = Array.isArray(config.tile) ? config.tile : [config.tile, config.tile];

    let surfaceTarget = this.renderTargetCache.get(size);
    if (!surfaceTarget) {
      surfaceTarget = new THREE.WebGLRenderTarget(size, size, {
        count: 3,
        depthBuffer: false,
        generateMipmaps: false,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        wrapS: THREE.RepeatWrapping,
        wrapT: THREE.RepeatWrapping,
      });
      this.renderTargetCache.set(size, surfaceTarget);
    }

    let surfaceMaterial = this.surfaceMaterialCache.get(config.fn);
    if (!surfaceMaterial) {
      surfaceMaterial = this._createShaderMaterial(
        MATERIAL_GEN_COMMON_GLSL + MATERIAL_SURFACE_FUNCTIONS[config.fn] + MATERIAL_GEN_MAIN_GLSL,
        {
          uP: {
            value: new THREE.Vector4(),
          },
          uSeed: {
            value: 0,
          },
          uTexel: {
            value: 0,
          },
        },
      );
      this.surfaceMaterialCache.set(config.fn, surfaceMaterial);
    }

    const parameters = config.p || [];
    surfaceMaterial.uniforms.uP.value.set(
      parameters[0] || 0,
      parameters[1] || 0,
      parameters[2] || 0,
      parameters[3] || 0,
    );
    surfaceMaterial.uniforms.uSeed.value = config.seed || 0;
    surfaceMaterial.uniforms.uTexel.value = 1 / size;

    const utility = this._ensureUtilityMaterials();
    const previousTarget = this.renderer.getRenderTarget();
    const previousAutoClear = this.renderer.autoClear;
    const previousXrEnabled = this.renderer.xr.enabled;
    const previousShadowAutoUpdate = this.renderer.shadowMap.autoUpdate;

    this.renderer.autoClear = true;
    this.renderer.xr.enabled = false;
    this.renderer.shadowMap.autoUpdate = false;
    this._renderToTarget(surfaceTarget, surfaceMaterial);

    const albedoTarget = this._createRenderTarget(size, true);
    const ormTarget = this._createRenderTarget(size, false);
    const normalTarget = this._createRenderTarget(size, false);

    utility.copy.uniforms.tA.value = surfaceTarget.textures[0];
    utility.copy.uniforms.uSq.value = 1;
    this._renderToTarget(albedoTarget, utility.copy);
    utility.copy.uniforms.tA.value = surfaceTarget.textures[1];
    utility.copy.uniforms.uSq.value = 0;
    this._renderToTarget(ormTarget, utility.copy);

    utility.normal.uniforms.tH.value = surfaceTarget.textures[2];
    utility.normal.uniforms.uTexel.value = 1 / size;
    utility.normal.uniforms.uK.value.set(
      (config.bump * 0.001 * size) / tile[0],
      (config.bump * 0.001 * size) / tile[1],
    );
    this._renderToTarget(normalTarget, utility.normal);

    this.renderer.setRenderTarget(previousTarget);
    this.renderer.autoClear = previousAutoClear;
    this.renderer.xr.enabled = previousXrEnabled;
    this.renderer.shadowMap.autoUpdate = previousShadowAutoUpdate;

    for (let target of [albedoTarget, ormTarget, normalTarget]) {
      target.texture.repeat.set(1 / tile[0], 1 / tile[1]);
      target.texture.name = "sl_" + setName;
    }

    const textureSet = {
      key: setName,
      albedo: albedoTarget.texture,
      orm: ormTarget.texture,
      normal: normalTarget.texture,
      tile,
      size,
      targets: [albedoTarget, ormTarget, normalTarget],
    };
    this.textureSetCache.set(setName, textureSet);
    this.bakeStats.sets++;
    this.bakeStats.ms += performance.now() - startTime;
    this.lastGenerationTime = performance.now();
    return textureSet;
  }

  _disposeCachedResources() {
    for (let target of this.renderTargetCache.values()) target.dispose();
    this.renderTargetCache.clear();
    for (let material of this.surfaceMaterialCache.values()) material.dispose();
    this.surfaceMaterialCache.clear();
  }

  /** 取（或创建）指定预设的材质；未知预设回退到通用材质。 */
  get(name, options = {}) {
    const cacheKey =
      name +
      "|" +
      (options.vertexColors ? "v" : "") +
      (options.triplanar ? "t" + (options.scale || 1) : "") +
      (options.doubleSide ? "d" : "") +
      (options.interior ? "i" : "") +
      (options.color !== undefined ? "c" + options.color : "");
    const cached = this.materialCache.get(cacheKey);
    if (cached) return cached;

    let preset = MATERIAL_PRESETS[name];
    if (!preset) {
      if (!this.warnedKeys.has(name)) {
        this.warnedKeys.add(name);
        console.warn(`[mats] unknown material "${name}" — using fallback`);
      }
      preset = FALLBACK_MATERIAL_PRESET;
    }

    let textureSet;
    try {
      textureSet = this._generateTextureSet(preset.set);
    } catch (error) {
      if (!this.warnedKeys.has("gen:" + preset.set)) {
        this.warnedKeys.add("gen:" + preset.set);
        console.error(
          `[mats] texture set "${preset.set}" failed: ${(error && error.message) || error}`,
        );
      }
      const fallbackMaterial = new THREE.MeshStandardMaterial({
        color:
          options.color !== undefined ? options.color : preset.tint ? preset.color : 8421504,
        roughness: 0.6,
        metalness: 0,
        vertexColors: !!options.vertexColors,
      });
      fallbackMaterial.name = name;
      this.materialCache.set(cacheKey, fallbackMaterial);
      return fallbackMaterial;
    }

    const triplanar = !!options.triplanar;
    const useFx = !preset.transparent && !preset.alphaCut;
    const material = new THREE.MeshStandardMaterial({
      map: textureSet.albedo,
      normalMap: textureSet.normal,
      roughnessMap: textureSet.orm,
      metalnessMap: textureSet.orm,
      aoMap: textureSet.orm,
      color: options.color !== undefined ? options.color : preset.color,
      roughness: preset.rough,
      metalness: preset.metal,
      vertexColors: !!options.vertexColors,
    });
    material.normalScale.set(preset.nrm, preset.nrm);
    material.name = name;
    if (options.doubleSide || preset.side === 2) material.side = THREE.DoubleSide;
    if (preset.transparent) {
      material.transparent = true;
      material.depthWrite = false;
      material.envMapIntensity = 1.4;
    }
    if (preset.alphaCut) material.alphaTest = 0.5;
    material.defines = {
      ...material.defines,
      SL_TINT: preset.tint,
    };
    if (triplanar) material.defines.SL_TRIPLANAR = "";
    if (useFx) material.defines.SL_FX = "";
    if (preset.alphaCut && !triplanar) material.defines.SL_ACUT = "";

    const surfaceUniforms = {
      uSlWet: this.uniforms.wet,
      uSlWetP: {
        value: new THREE.Vector4(...preset.wet),
      },
      uSlMacro: {
        value: new THREE.Vector4(...preset.macro),
      },
      uSlUv: {
        value: new THREE.Vector3(
          1,
          1,
          triplanar ? (options.scale || 1) / textureSet.tile[0] : textureSet.size,
        ),
      },
      uSlX: {
        value: new THREE.Vector2(options.interior ? 0.12 : 1, 0),
      },
    };
    material.userData.sl = surfaceUniforms;
    material.userData.set = textureSet.key;
    material.userData.tile = textureSet.tile;
    if (options.interior) material.userData.interior = true;
    material.onBeforeCompile = (shader) => applyMaterialPatch(shader, surfaceUniforms);

    const programCacheKey =
      "sl2|" + preset.tint + (triplanar ? "t" : "") + (useFx ? "f" : "") + (preset.alphaCut ? "a" : "");
    material.customProgramCacheKey = () => programCacheKey;
    this.materialCache.set(cacheKey, material);
    return material;
  }

  /** 自发光材质，颜色按强度放大。 */
  emissive(color = 16777215, intensity = 4) {
    const cacheKey = "em|" + color + "|" + intensity;
    if (this.materialCache.has(cacheKey)) return this.materialCache.get(cacheKey);
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).multiplyScalar(intensity),
      toneMapped: true,
    });
    material.name = "emissive";
    this.materialCache.set(cacheKey, material);
    return material;
  }

  /** 定期回收闲置的烘焙目标；纹理会随材质缓存继续保留。 */
  update() {
    if (this.renderTargetCache.size && performance.now() - this.lastGenerationTime > 4e3) {
      this._disposeCachedResources();
    }
  }

  prewarm(names) {
    for (let name of names || Object.keys(MATERIAL_PRESETS)) this.get(name);
  }

  stats() {
    return {
      sets: this.bakeStats.sets,
      textureMB: +(this.bakeStats.bytes / 1048576).toFixed(1),
      genMs: +this.bakeStats.ms.toFixed(0),
      decalMB: +(this.decalLibrary.bytes() / 1048576).toFixed(1),
    };
  }

  tileOf(name) {
    const preset = MATERIAL_PRESETS[name];
    return preset ? TEXTURE_GENERATOR_CONFIGS[preset.set].tile : 1;
  }
}
// ---------------------------------------------------------------------------
// 材质展示场景：用于开发期预览所有预设与贴花。
// ---------------------------------------------------------------------------

/** 材质展示中改用三平面投影的预设。 */
const TRIPLANAR_PREVIEW_MATERIALS = new Set([
  "gunmetal",
  "anodized_black",
  "polymer_black",
  "polymer_tan",
  "rubber",
  "carbon",
  "glove_fabric",
  "armor_white",
  "armor_orange",
]);

function createWorldUvSphere(radius) {
  const geometry = new THREE.SphereGeometry(radius, 48, 32);
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * 2 * Math.PI * radius, uv.getY(i) * Math.PI * radius);
  }
  return geometry;
}

function createWorldUvPlane(width, height) {
  const geometry = new THREE.PlaneGeometry(width, height);
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * width, uv.getY(i) * height);
  }
  return geometry;
}

function showcaseMaterials(ctx) {
  const materials = ctx.mats;
  const group = new THREE.Group();
  ctx.scene.add(group);

  const only = ctx.params.only ? String(ctx.params.only).split(",").filter(Boolean) : null;
  const includeDecals = !only || only.includes("decals");
  const showcaseNames = only ? only.filter((name) => name !== "decals") : materials.names;
  const columns = only ? Math.max(1, showcaseNames.length) : 10;
  const columnSpacing = 1.9;
  const rowSpacing = 3.6;
  const sphereGeometry = createWorldUvSphere(0.42);
  const floorGeometry = createWorldUvPlane(1.5, 1.5);
  const groundGeometry = createWorldUvPlane(1.5, 1.5).rotateX(-Math.PI / 2);

  const addMesh = (geometry, material, x, y, z) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };

  showcaseNames.forEach((name, index) => {
    const x = ((index % columns) - (columns - 1) / 2) * columnSpacing;
    const z = -Math.floor(index / columns) * rowSpacing;
    const material = materials.get(
      name,
      name.startsWith("glass") || name === "chainlink"
        ? {
            doubleSide: true,
          }
        : {},
    );
    addMesh(floorGeometry, material, x, 0.76, z);
    addMesh(groundGeometry, material, x, 0.012, z + 1.1);
    addMesh(
      sphereGeometry,
      TRIPLANAR_PREVIEW_MATERIALS.has(name)
        ? materials.get(name, {
            triplanar: true,
          })
        : material,
      x,
      0.46,
      z + 1.25,
    );
  });

  let cameraPosition;
  let cameraTarget;
  const span = columns * columnSpacing;
  if (only && showcaseNames.length) {
    cameraPosition = [0.25 * span, 1.5, 2.6 + span * 0.42];
    cameraTarget = [0, 0.62, 0.5];
  } else {
    cameraPosition = [0, 9.5, 12];
    cameraTarget = [0, 0, -7];
  }

  if (includeDecals) {
    const panelX = only && !showcaseNames.length ? 0 : span / 2 + 5.5;
    const panelWidth = 8.4;
    const panelHeight = 3.3;
    addMesh(
      createWorldUvPlane(panelWidth, panelHeight),
      materials.get("paint_blue"),
      panelX,
      panelHeight / 2,
      -1,
    );
    const concretePanel = addMesh(
      createWorldUvPlane(panelWidth, panelHeight),
      materials.get("concrete"),
      panelX,
      panelHeight / 2,
      -1.01,
    );
    concretePanel.position.x += panelWidth;

    const decalNames = materials.decalNames;
    let cursor = -panelWidth / 2 + 0.25;
    let rowY = panelHeight - 0.75;
    const decalHeight = 0.62;

    const placeDecal = (decal, height) => {
      const width = height * decal.aspect;
      if (cursor + width > panelWidth * 1.5 - 0.2) return;
      if (cursor < panelWidth / 2 && cursor + width > panelWidth / 2 - 0.15) {
        cursor = panelWidth / 2 + 0.25;
      }
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), decal.material);
      mesh.position.set(panelX + cursor + width / 2, rowY + height / 2, -0.996);
      mesh.renderOrder = 2;
      group.add(mesh);
      cursor += width + 0.14;
    };

    [decalNames.slice(0, 9), decalNames.slice(9, 17), decalNames.slice(17)].forEach(
      (row, rowIndex) => {
        cursor = -panelWidth / 2 + 0.25;
        rowY = panelHeight - 0.75 - rowIndex * 0.78;
        row.forEach((name) => placeDecal(materials.decal(name), decalHeight));
      },
    );

    cursor = -panelWidth / 2 + 0.25;
    rowY = panelHeight - 0.75 - 3 * 0.78 - 0.05;
    placeDecal(
      materials.label("铁锚港区  B4-0271", {
        color: "white",
      }),
      0.3,
    );
    placeDecal(
      materials.label("最大总重 30480 千克", {
        color: "yellow",
        distress: 0.6,
      }),
      0.22,
    );
    placeDecal(
      materials.label("危险", {
        color: "red",
        distress: 0.2,
      }),
      0.3,
    );
    placeDecal(
      materials.label("请勿靠近", {
        color: "black",
        font: "sans",
      }),
      0.25,
    );
    placeDecal(materials.number(4), 0.3);
    placeDecal(materials.number(7), 0.3);

    if (only && !showcaseNames.length) {
      cameraPosition = [panelWidth / 2, 1.7, 7.2];
      cameraTarget = [panelWidth / 2, 1.6, -1];
    }
  }

  if (ctx.params.wet !== undefined) materials.uniforms.wet.value = +ctx.params.wet;
  console.log("[mats] " + JSON.stringify(materials.stats()));
  return {
    cam: cameraPosition,
    target: cameraTarget,
    update() {},
  };
}
// ---------------------------------------------------------------------------
// 物理与导航：轴对齐碰撞盒、胶囊体移动、射线检测与 A* 网格寻路。
// ---------------------------------------------------------------------------

const STEP_HEIGHT = 0.42;
const NAV_CELL_SIZE = 0.5;
const NAV_MIN_X = -40;
const NAV_MAX_X = 31;
const NAV_MIN_Z = -32;
const NAV_MAX_Z = 30;
const NAV_COLUMNS = Math.round((NAV_MAX_X - NAV_MIN_X) / NAV_CELL_SIZE);
const NAV_ROWS = Math.round((NAV_MAX_Z - NAV_MIN_Z) / NAV_CELL_SIZE);
const NAV_MARGIN = 0.5;

function toVector3(value) {
  return value.isVector3 ? value.clone() : new THREE.Vector3(value[0], value[1], value[2]);
}

/** 导航网格：懒重建的可走格、A* 寻路与视线检查。 */
class NavigationGrid {
  constructor(world) {
    this.world = world;
    this.cell = NAV_CELL_SIZE;
    this.width = NAV_COLUMNS;
    this.height = NAV_ROWS;
    this.blocked = new Uint8Array(NAV_COLUMNS * NAV_ROWS);
    this.dirty = true;
    this.gScore = new Float32Array(NAV_COLUMNS * NAV_ROWS);
    this.cameFrom = new Int32Array(NAV_COLUMNS * NAV_ROWS);
    this.openedStamp = new Uint32Array(NAV_COLUMNS * NAV_ROWS);
    this.closedStamp = new Uint32Array(NAV_COLUMNS * NAV_ROWS);
    this.searchId = 0;
    this.openNodes = [];
    this.openPriorities = [];
  }

  markDirty() {
    this.dirty = true;
  }

  _grid() {
    this.ensureBuilt();
    return {
      blocked: this.blocked,
      w: this.width,
      h: this.height,
      minX: NAV_MIN_X,
      minZ: NAV_MIN_Z,
      cell: this.cell,
    };
  }

  ensureBuilt() {
    if (this.dirty) this.rebuild();
  }

  /** 根据碰撞盒与港区边界重建可走格。 */
  rebuild() {
    this.blocked = new Uint8Array(this.width * this.height);
    this.dirty = false;

    for (let box of this.world.boxes) {
      if (box.noNav || box.bulletOnly || box.max.y < STEP_HEIGHT + 0.05 || box.min.y > 1.5) {
        continue;
      }
      const minCol = Math.max(
        0,
        Math.floor((box.min.x - NAV_MARGIN - NAV_MIN_X) / this.cell),
      );
      const maxCol = Math.min(
        this.width - 1,
        Math.floor((box.max.x + NAV_MARGIN - NAV_MIN_X) / this.cell),
      );
      const minRow = Math.max(
        0,
        Math.floor((box.min.z - NAV_MARGIN - NAV_MIN_Z) / this.cell),
      );
      const maxRow = Math.min(
        this.height - 1,
        Math.floor((box.max.z + NAV_MARGIN - NAV_MIN_Z) / this.cell),
      );
      for (let row = minRow; row <= maxRow; row++) {
        for (let col = minCol; col <= maxCol; col++) this.blocked[row * this.width + col] = 1;
      }
    }

    for (let row = 0; row < this.height; row++) {
      for (let col = 0; col < this.width; col++) {
        if (
          NAV_MIN_X + (col + 0.5) * this.cell > WORLD_BOUNDS.quayX - NAV_MARGIN ||
          col === 0 ||
          row === 0 ||
          col === this.width - 1 ||
          row === this.height - 1
        ) {
          this.blocked[row * this.width + col] = 1;
        }
      }
    }
  }

  indexOf(x, z) {
    const col = Math.floor((x - NAV_MIN_X) / this.cell);
    const row = Math.floor((z - NAV_MIN_Z) / this.cell);
    return col < 0 || row < 0 || col >= this.width || row >= this.height
      ? -1
      : row * this.width + col;
  }

  centerOf(index) {
    return new THREE.Vector3(
      NAV_MIN_X + ((index % this.width) + 0.5) * this.cell,
      0,
      NAV_MIN_Z + (Math.floor(index / this.width) + 0.5) * this.cell,
    );
  }

  /** 返回最近的可行走格；最多向外搜索 12 圈。 */
  nearestWalkable(x, z) {
    let col = Math.floor((x - NAV_MIN_X) / this.cell);
    let row = Math.floor((z - NAV_MIN_Z) / this.cell);
    col = Math.max(0, Math.min(this.width - 1, col));
    row = Math.max(0, Math.min(this.height - 1, row));
    if (!this.blocked[row * this.width + col]) return row * this.width + col;

    for (let radius = 1; radius <= 12; radius++) {
      let best = -1;
      let bestDistanceSq = 1e9;
      for (let rowOffset = -radius; rowOffset <= radius; rowOffset++) {
        for (let colOffset = -radius; colOffset <= radius; colOffset++) {
          if (Math.max(Math.abs(colOffset), Math.abs(rowOffset)) !== radius) continue;
          const nextCol = col + colOffset;
          const nextRow = row + rowOffset;
          if (nextCol < 0 || nextRow < 0 || nextCol >= this.width || nextRow >= this.height) {
            continue;
          }
          if (!this.blocked[nextRow * this.width + nextCol]) {
            const distanceSq = colOffset * colOffset + rowOffset * rowOffset;
            if (distanceSq < bestDistanceSq) {
              bestDistanceSq = distanceSq;
              best = nextRow * this.width + nextCol;
            }
          }
        }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  /** 两格之间是否无遮挡（Bresenham）。 */
  hasLine(fromIndex, toIndex) {
    let col = fromIndex % this.width;
    let row = Math.floor(fromIndex / this.width);
    const targetCol = toIndex % this.width;
    const targetRow = Math.floor(toIndex / this.width);
    const deltaCol = Math.abs(targetCol - col);
    const deltaRow = Math.abs(targetRow - row);
    const stepCol = col < targetCol ? 1 : -1;
    const stepRow = row < targetRow ? 1 : -1;
    let error = deltaCol - deltaRow;

    for (let i = 0; i < 600; i++) {
      if (this.blocked[row * this.width + col]) return false;
      if (col === targetCol && row === targetRow) return true;
      const doubledError = 2 * error;
      if (doubledError > -deltaRow && doubledError < deltaCol) {
        if (
          this.blocked[row * this.width + col + stepCol] ||
          this.blocked[(row + stepRow) * this.width + col]
        ) {
          return false;
        }
        error += deltaCol - deltaRow;
        col += stepCol;
        row += stepRow;
      } else if (doubledError > -deltaRow) {
        error -= deltaRow;
        col += stepCol;
      } else {
        error += deltaCol;
        row += stepRow;
      }
    }
    return false;
  }

  isWalkable(x, z) {
    this.ensureBuilt();
    const index = this.indexOf(x, z);
    return index >= 0 && !this.blocked[index];
  }

  findPath(from, to) {
    this.ensureBuilt();
    const start = this.nearestWalkable(from.x, from.z);
    const goal = this.nearestWalkable(to.x, to.z);
    if (start < 0 || goal < 0) return null;
    if (start === goal) return [new THREE.Vector3(to.x, 0, to.z)];

    const path = this.searchPath(start, goal);
    if (!path) return null;

    const waypoints = [];
    let current = 0;
    while (current < path.length - 1) {
      let next = current + 1;
      for (let candidate = path.length - 1; candidate > current + 1; candidate--) {
        if (this.hasLine(path[current], path[candidate])) {
          next = candidate;
          break;
        }
      }
      waypoints.push(this.centerOf(path[next]));
      current = next;
    }
    if (this.indexOf(to.x, to.z) === goal && waypoints.length) {
      waypoints[waypoints.length - 1].set(to.x, 0, to.z);
    }
    return waypoints;
  }

  randomPoint(center, radius) {
    this.ensureBuilt();
    for (let attempt = 0; attempt < 24; attempt++) {
      const angle = Math.random() * 6.2832;
      const distance = Math.sqrt(Math.random()) * radius;
      const x = center.x + Math.cos(angle) * distance;
      const z = center.z + Math.sin(angle) * distance;
      const index = this.indexOf(x, z);
      if (index >= 0 && !this.blocked[index]) return new THREE.Vector3(x, 0, z);
    }
    const fallback = this.nearestWalkable(center.x, center.z);
    return fallback >= 0
      ? this.centerOf(fallback)
      : new THREE.Vector3(center.x, 0, center.z);
  }

  clearLine(from, to) {
    this.ensureBuilt();
    const start = this.indexOf(from.x, from.z);
    const goal = this.indexOf(to.x, to.z);
    return start >= 0 && goal >= 0 && this.hasLine(start, goal);
  }

  pushOpenNode(node, priority) {
    let index = this.openNodes.length;
    this.openNodes.push(node);
    this.openPriorities.push(priority);
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (this.openPriorities[parent] <= priority) break;
      this.openNodes[index] = this.openNodes[parent];
      this.openPriorities[index] = this.openPriorities[parent];
      index = parent;
    }
    this.openNodes[index] = node;
    this.openPriorities[index] = priority;
  }

  popOpenNode() {
    const top = this.openNodes[0];
    const node = this.openNodes.pop();
    const priority = this.openPriorities.pop();
    const size = this.openNodes.length;
    if (size) {
      let index = 0;
      for (;;) {
        let child = 2 * index + 1;
        if (child >= size) break;
        if (
          child + 1 < size &&
          this.openPriorities[child + 1] < this.openPriorities[child]
        ) {
          child++;
        }
        if (this.openPriorities[child] >= priority) break;
        this.openNodes[index] = this.openNodes[child];
        this.openPriorities[index] = this.openPriorities[child];
        index = child;
      }
      this.openNodes[index] = node;
      this.openPriorities[index] = priority;
    }
    return top;
  }

  /** 八方向 A*，对角线不允许穿过墙角。 */
  searchPath(start, goal) {
    this.searchId++;
    this.openNodes.length = 0;
    this.openPriorities.length = 0;

    const goalCol = goal % this.width;
    const goalRow = Math.floor(goal / this.width);
    const heuristic = (node) => {
      const deltaCol = Math.abs((node % this.width) - goalCol);
      const deltaRow = Math.abs(Math.floor(node / this.width) - goalRow);
      return deltaCol + deltaRow + (1.4142 - 2) * Math.min(deltaCol, deltaRow);
    };

    this.gScore[start] = 0;
    this.openedStamp[start] = this.searchId;
    this.cameFrom[start] = -1;
    this.pushOpenNode(start, heuristic(start));

    let expanded = 0;
    while (this.openNodes.length) {
      const node = this.popOpenNode();
      if (node === goal) break;
      if (this.closedStamp[node] === this.searchId) continue;
      this.closedStamp[node] = this.searchId;
      if (++expanded > 9e3) return null;

      const col = node % this.width;
      const row = Math.floor(node / this.width);
      for (let rowOffset = -1; rowOffset <= 1; rowOffset++) {
        for (let colOffset = -1; colOffset <= 1; colOffset++) {
          if (!colOffset && !rowOffset) continue;
          const nextCol = col + colOffset;
          const nextRow = row + rowOffset;
          if (nextCol < 0 || nextRow < 0 || nextCol >= this.width || nextRow >= this.height) {
            continue;
          }
          const nextNode = nextRow * this.width + nextCol;
          if (
            this.blocked[nextNode] ||
            this.closedStamp[nextNode] === this.searchId ||
            (colOffset &&
              rowOffset &&
              (this.blocked[row * this.width + nextCol] ||
                this.blocked[nextRow * this.width + col]))
          ) {
            continue;
          }
          const nextCost = this.gScore[node] + (colOffset && rowOffset ? 1.4142 : 1);
          if (this.openedStamp[nextNode] !== this.searchId || nextCost < this.gScore[nextNode]) {
            this.gScore[nextNode] = nextCost;
            this.openedStamp[nextNode] = this.searchId;
            this.cameFrom[nextNode] = node;
            this.pushOpenNode(nextNode, nextCost + heuristic(nextNode));
          }
        }
      }
    }

    if (this.openedStamp[goal] !== this.searchId) return null;
    const path = [];
    for (let node = goal; node !== -1; node = this.cameFrom[node]) path.push(node);
    path.reverse();
    return path;
  }
}
// ---------------------------------------------------------------------------
// 物理世界：碰撞盒集合、射线查询与胶囊体推进。
// ---------------------------------------------------------------------------

export class PhysicsWorld {
  constructor(ctx) {
    this.ctx = ctx;
    this.boxes = [];
    this.bounds = {
      min: WORLD_BOUNDS.min.clone(),
      max: WORLD_BOUNDS.max.clone(),
    };
    this._lineDirection = new THREE.Vector3();
    this.navigation = new NavigationGrid(this);
    this.nav = {
      cell: this.navigation.cell,
      isWalkable: (x, z) => this.navigation.isWalkable(x, z),
      findPath: (from, to) => this.navigation.findPath(from, to),
      randomPoint: (center, radius) => this.navigation.randomPoint(center, radius),
      clearLine: (from, to) => this.navigation.clearLine(from, to),
      _grid: () => this.navigation._grid(),
    };
  }

  addBox(min, max, options = {}) {
    const minPoint = toVector3(min);
    const maxPoint = toVector3(max);
    const box = {
      min: new THREE.Vector3(
        Math.min(minPoint.x, maxPoint.x),
        Math.min(minPoint.y, maxPoint.y),
        Math.min(minPoint.z, maxPoint.z),
      ),
      max: new THREE.Vector3(
        Math.max(minPoint.x, maxPoint.x),
        Math.max(minPoint.y, maxPoint.y),
        Math.max(minPoint.z, maxPoint.z),
      ),
      surface: options.surface || "concrete",
      tag: options.tag || "",
      noNav: !!options.noNav,
      bulletOnly: !!options.bulletOnly,
      playerOnly: !!options.playerOnly,
    };
    this.boxes.push(box);
    this.navigation.markDirty();
    return box;
  }

  removeBox(box) {
    const index = this.boxes.indexOf(box);
    if (index >= 0) {
      this.boxes.splice(index, 1);
      this.navigation.markDirty();
    }
  }

  build() {
    this.navigation.rebuild();
  }

  raycast(origin, direction, maxDistance = 500) {
    let distance = maxDistance;
    let hitBox = null;
    let hitAxis = -1;
    let hitSign = 0;
    let planeKind = 0;

    const originX = origin.x;
    const originY = origin.y;
    const originZ = origin.z;
    const dirX = direction.x;
    const dirY = direction.y;
    const dirZ = direction.z;

    if (dirY < -1e-6) {
      const groundT = (WORLD_BOUNDS.groundY - originY) / dirY;
      if (groundT > 0 && groundT < distance) {
        if (originX + dirX * groundT <= WORLD_BOUNDS.quayX) {
          distance = groundT;
          planeKind = 1;
        } else {
          const waterT = (WORLD_BOUNDS.seaY - originY) / dirY;
          if (waterT > 0 && waterT < distance) {
            distance = waterT;
            planeKind = 2;
          }
        }
      }
    }

    const invX = dirX === 0 ? 1 / 0 : 1 / dirX;
    const invY = dirY === 0 ? 1 / 0 : 1 / dirY;
    const invZ = dirZ === 0 ? 1 / 0 : 1 / dirZ;

    for (let i = 0; i < this.boxes.length; i++) {
      const box = this.boxes[i];
      if (box.playerOnly) continue;

      let tMin = 0;
      let tMax = distance;
      let axis = -1;
      let sign = 0;

      if (dirX !== 0) {
        let near = (box.min.x - originX) * invX;
        let far = (box.max.x - originX) * invX;
        let slabSign = -1;
        if (near > far) {
          const swap = near;
          near = far;
          far = swap;
          slabSign = 1;
        }
        if (near > tMin) {
          tMin = near;
          axis = 0;
          sign = slabSign;
        }
        if (far < tMax) tMax = far;
        if (tMin > tMax) continue;
      } else if (originX < box.min.x || originX > box.max.x) {
        continue;
      }

      if (dirY !== 0) {
        let near = (box.min.y - originY) * invY;
        let far = (box.max.y - originY) * invY;
        let slabSign = -1;
        if (near > far) {
          const swap = near;
          near = far;
          far = swap;
          slabSign = 1;
        }
        if (near > tMin) {
          tMin = near;
          axis = 1;
          sign = slabSign;
        }
        if (far < tMax) tMax = far;
        if (tMin > tMax) continue;
      } else if (originY < box.min.y || originY > box.max.y) {
        continue;
      }

      if (dirZ !== 0) {
        let near = (box.min.z - originZ) * invZ;
        let far = (box.max.z - originZ) * invZ;
        let slabSign = -1;
        if (near > far) {
          const swap = near;
          near = far;
          far = swap;
          slabSign = 1;
        }
        if (near > tMin) {
          tMin = near;
          axis = 2;
          sign = slabSign;
        }
        if (far < tMax) tMax = far;
        if (tMin > tMax) continue;
      } else if (originZ < box.min.z || originZ > box.max.z) {
        continue;
      }

      if (axis < 0) continue;
      distance = tMin;
      hitBox = box;
      hitAxis = axis;
      hitSign = sign;
      planeKind = 0;
    }

    if (!hitBox && !planeKind) return null;

    const point = new THREE.Vector3(
      originX + dirX * distance,
      originY + dirY * distance,
      originZ + dirZ * distance,
    );

    if (planeKind) {
      return {
        dist: distance,
        point,
        normal: new THREE.Vector3(0, 1, 0),
        surface:
          planeKind === 2
            ? "water"
            : this.ctx.level && this.ctx.level.groundSurfaceAt
              ? this.ctx.level.groundSurfaceAt(point.x, point.z)
              : "concrete",
        box: null,
      };
    }

    const normal = new THREE.Vector3();
    normal.setComponent(hitAxis, hitSign);
    return {
      dist: distance,
      point,
      normal,
      surface: hitBox.surface,
      box: hitBox,
    };
  }

  lineOfSight(from, to) {
    this._lineDirection.subVectors(to, from);
    const length = this._lineDirection.length();
    if (length < 1e-4) return true;
    this._lineDirection.multiplyScalar(1 / length);
    return !this.raycast(from, this._lineDirection, length - 0.05);
  }

  groundHeight(x, z, maxHeight = 50) {
    let height = x <= WORLD_BOUNDS.quayX ? WORLD_BOUNDS.groundY : WORLD_BOUNDS.seaY;
    for (let i = 0; i < this.boxes.length; i++) {
      const box = this.boxes[i];
      if (box.bulletOnly) continue;
      if (
        x >= box.min.x &&
        x <= box.max.x &&
        z >= box.min.z &&
        z <= box.max.z &&
        box.max.y <= maxHeight &&
        box.max.y > height
      ) {
        height = box.max.y;
      }
    }
    return height;
  }

  /** 沿水平速度分步推进胶囊体，再做地面/天花板吸附。 */
  moveCapsule(position, velocity, dt, radius = 0.32, bodyHeight = 1.8, snapToGround = true) {
    const result = {
      onGround: false,
      hitWall: false,
      hitCeil: false,
      surface: "concrete",
    };

    const moveX = velocity.x * dt;
    const moveZ = velocity.z * dt;
    const steps = Math.max(1, Math.ceil(Math.hypot(moveX, moveZ) / (radius * 0.6)));
    const startY = position.y;

    for (let step = 0; step < steps; step++) {
      position.x += moveX / steps;
      position.z += moveZ / steps;

      for (let iteration = 0; iteration < 3; iteration++) {
        let collided = false;
        for (let i = 0; i < this.boxes.length; i++) {
          const box = this.boxes[i];
          if (
            box.bulletOnly ||
            box.max.y <= position.y + (snapToGround ? STEP_HEIGHT : 0.08) ||
            box.min.y >= position.y + bodyHeight
          ) {
            continue;
          }

          const closestX = Math.max(box.min.x, Math.min(box.max.x, position.x));
          const closestZ = Math.max(box.min.z, Math.min(box.max.z, position.z));
          let offsetX = position.x - closestX;
          let offsetZ = position.z - closestZ;
          const distanceSq = offsetX * offsetX + offsetZ * offsetZ;
          if (distanceSq >= radius * radius) continue;

          if (distanceSq > 1e-10) {
            const distance = Math.sqrt(distanceSq);
            const push = radius - distance;
            offsetX /= distance;
            offsetZ /= distance;
            position.x += offsetX * push;
            position.z += offsetZ * push;
            const along = velocity.x * offsetX + velocity.z * offsetZ;
            if (along < 0) {
              velocity.x -= offsetX * along;
              velocity.z -= offsetZ * along;
            }
          } else {
            const left = position.x - box.min.x;
            const right = box.max.x - position.x;
            const near = position.z - box.min.z;
            const far = box.max.z - position.z;
            const minPenetration = Math.min(left, right, near, far);
            if (minPenetration === left) {
              position.x = box.min.x - radius;
              if (velocity.x > 0) velocity.x = 0;
            } else if (minPenetration === right) {
              position.x = box.max.x + radius;
              if (velocity.x < 0) velocity.x = 0;
            } else if (minPenetration === near) {
              position.z = box.min.z - radius;
              if (velocity.z > 0) velocity.z = 0;
            } else {
              position.z = box.max.z + radius;
              if (velocity.z < 0) velocity.z = 0;
            }
          }
          collided = true;
          result.hitWall = true;
        }
        if (!collided) break;
      }
    }

    const targetY = position.y + velocity.y * dt;
    const groundProbeRadius = radius * 0.7;
    let groundY =
      position.x <= WORLD_BOUNDS.quayX + groundProbeRadius ? WORLD_BOUNDS.groundY : -50;
    let groundSurface = null;
    let ceilingY = 1 / 0;
    const stepClearance = startY + (snapToGround ? STEP_HEIGHT : 0.08) + 1e-4;

    for (let i = 0; i < this.boxes.length; i++) {
      const box = this.boxes[i];
      if (
        box.bulletOnly ||
        position.x + groundProbeRadius < box.min.x ||
        position.x - groundProbeRadius > box.max.x ||
        position.z + groundProbeRadius < box.min.z ||
        position.z - groundProbeRadius > box.max.z
      ) {
        continue;
      }
      if (box.max.y <= stepClearance && box.max.y > groundY) {
        groundY = box.max.y;
        groundSurface = box.surface;
      }
      if (box.min.y >= startY + bodyHeight - 0.05 && box.min.y < ceilingY) {
        ceilingY = box.min.y;
      }
    }

    if (velocity.y > 0 && targetY + bodyHeight > ceilingY) {
      position.y = ceilingY - bodyHeight;
      velocity.y = 0;
      result.hitCeil = true;
    } else if (targetY <= groundY) {
      position.y = groundY;
      if (velocity.y < 0) velocity.y = 0;
      result.onGround = true;
    } else if (snapToGround && velocity.y <= 0 && targetY - groundY < STEP_HEIGHT) {
      position.y = groundY;
      velocity.y = 0;
      result.onGround = true;
    } else {
      position.y = targetY;
    }

    if (result.onGround) {
      result.surface =
        groundSurface ||
        (this.ctx.level && this.ctx.level.groundSurfaceAt
          ? this.ctx.level.groundSurfaceAt(position.x, position.z)
          : "concrete");
    }
    return result;
  }
}



