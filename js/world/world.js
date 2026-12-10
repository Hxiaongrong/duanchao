// 断潮 · world/world.js
// 世界渲染器：主渲染、天空穹顶、软阴影池、后期处理管线与自适应画质。

import * as THREE from "../vendor/three.module.js";
import {
  boxGeometryWorldUv,
  SUN_LIGHT,
  PLAYER_METRICS,
  QUALITY_PRESETS,
  shadowMesh,
  chamferedBoxGeometry,
  SKY_COLORS,
  LAYER_WORLD,
  LAYER_VIEWMODEL,
} from "../core/config.js";
import {
  BILATERAL_BLUR_FRAGMENT_GLSL,
  BLOOM_STREAK_FRAGMENT_GLSL,
  COMPOSITE_FRAGMENT_GLSL,
  DEPTH_COPY_FRAGMENT_GLSL,
  DEPTH_LINEARIZE_FRAGMENT_GLSL,
  DOWNSAMPLE_FRAGMENT_GLSL,
  EYE_ADAPTATION_FRAGMENT_GLSL,
  FINAL_FRAGMENT_GLSL,
  FULLSCREEN_VERTEX_GLSL,
  GRADE_FRAGMENT_GLSL,
  LENS_DIRT_FRAGMENT_GLSL,
  MOTION_BLUR_FRAGMENT_GLSL,
  POST_SHADER_TAG,
  SSAO_FRAGMENT_GLSL,
  UPSAMPLE_FRAGMENT_GLSL,
  VOLUMETRIC_LIGHT_FRAGMENT_GLSL,
} from "../shaders/post.js";
import { SKY_FRAGMENT_GLSL, SKY_VERTEX_GLSL } from "../shaders/sky.js";

const ENVIRONMENT_INTENSITY = 2;
const INTERIOR_ENVIRONMENT_INTENSITY = 1;
const SOFT_SHADOW_SHADER_TAG = "// SALTLINE_SHADOW";
const BLOOM_LEVEL_COUNT = 6;
const SHADOW_MAP_PADDING = 1;

// 软阴影 chunk 的原始副本；首次安装时抓取，回退时恢复。
let originalShadowChunk = null;

/** 生成 256×256 的可平铺噪声纹理（镜头污渍、雾效抖动）。 */
function createNoiseTexture() {
  const pixels = new Uint8Array(256 * 256 * 4);
  let seed = 2654435769;
  const random = () => {
    seed ^= seed << 13;
    seed >>>= 0;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    seed >>>= 0;
    return seed / 4294967296;
  };
  for (let pixel = 0; pixel < 256 * 256; pixel++) {
    pixels[pixel * 4] = random() * 256;
    pixels[pixel * 4 + 1] = random() * 256;
    pixels[pixel * 4 + 2] = random() * 256;
    pixels[pixel * 4 + 3] = 255;
  }
  const texture = new THREE.DataTexture(
    pixels,
    256,
    256,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** 天空穹顶着色器的 uniform 集合。 */
function createSkyUniforms(noiseTexture) {
  return {
    tNoise: { value: noiseTexture },
    uTime: { value: 0 },
    uEnv: { value: 0 },
    uFlash: { value: 0 },
    uFlashDir: { value: new THREE.Vector3(-0.5, 0.5, -0.7).normalize() },
    uSunDir: { value: SUN_LIGHT.dir.clone() },
    uZen: { value: SKY_COLORS.zenith.clone() },
    uHor: { value: SKY_COLORS.horizon.clone() },
    uHorAway: { value: SKY_COLORS.horizonAway.clone() },
    uSunCol: { value: SUN_LIGHT.color.clone() },
  };
}

/** 反向朝内的天空盒穹顶。 */
class SkyDome {
  constructor(noiseTexture) {
    this.material = new THREE.ShaderMaterial({
      name: "saltline-sky",
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      fog: false,
      toneMapped: false,
      uniforms: createSkyUniforms(noiseTexture),
      vertexShader: SKY_VERTEX_GLSL,
      fragmentShader: SKY_FRAGMENT_GLSL,
    });
    this.geometry = new THREE.BoxGeometry(2, 2, 2);
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = "sky";
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1e3;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.matrixAutoUpdate = false;
  }
}

/** 把天空穹顶烘焙成环境贴图。 */
function captureSkyEnvironment(renderer, skyDome) {
  const generator = new THREE.PMREMGenerator(renderer);
  const environmentMaterial = skyDome.material.clone();
  environmentMaterial.uniforms.tNoise.value = skyDome.material.uniforms.tNoise.value;
  environmentMaterial.uniforms.uEnv.value = 1;
  const environmentScene = new THREE.Scene();
  const environmentMesh = new THREE.Mesh(skyDome.geometry, environmentMaterial);
  environmentMesh.frustumCulled = false;
  environmentScene.add(environmentMesh);
  const renderTarget = generator.fromScene(environmentScene, 0, 0.1, 100);
  environmentMaterial.dispose();
  generator.dispose();
  return renderTarget;
}

/** 让太阳的阴影相机恰好包住近、远两个包围盒。 */
function fitShadowFrustum(light, nearMin, nearMax, farMin, farMax) {
  const sunDirection = SUN_LIGHT.dir.clone().normalize();
  const center = nearMin.clone().add(nearMax).multiplyScalar(0.5);
  light.target.position.copy(center);
  light.position.copy(center).addScaledVector(sunDirection, 200);
  light.updateMatrixWorld(true);
  light.target.updateMatrixWorld(true);

  const viewMatrix = new THREE.Matrix4().lookAt(
    light.position,
    center,
    new THREE.Vector3(0, 1, 0),
  );
  viewMatrix.setPosition(light.position);
  viewMatrix.invert();

  const corner = new THREE.Vector3();
  let minX = 1 / 0;
  let maxX = -1 / 0;
  let minY = 1 / 0;
  let maxY = -1 / 0;
  let minDepth = 1 / 0;
  let maxDepth = -1 / 0;

  const forEachCorner = (min, max, visit) => {
    for (let cornerIndex = 0; cornerIndex < 8; cornerIndex++) {
      corner
        .set(
          cornerIndex & 1 ? max.x : min.x,
          cornerIndex & 2 ? max.y : min.y,
          cornerIndex & 4 ? max.z : min.z,
        )
        .applyMatrix4(viewMatrix);
      visit(corner);
    }
  };

  forEachCorner(nearMin, nearMax, (point) => {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
    minDepth = Math.min(minDepth, -point.z);
    maxDepth = Math.max(maxDepth, -point.z);
  });
  forEachCorner(farMin, farMax, (point) => {
    minDepth = Math.min(minDepth, -point.z);
  });

  const shadowCamera = light.shadow.camera;
  shadowCamera.left = minX - SHADOW_MAP_PADDING;
  shadowCamera.right = maxX + SHADOW_MAP_PADDING;
  shadowCamera.bottom = minY - SHADOW_MAP_PADDING;
  shadowCamera.top = maxY + SHADOW_MAP_PADDING;
  shadowCamera.near = Math.max(1, minDepth - 4);
  shadowCamera.far = maxDepth + 4;
  shadowCamera.updateProjectionMatrix();
  return {
    width: shadowCamera.right - shadowCamera.left,
    height: shadowCamera.top - shadowCamera.bottom,
    depth: shadowCamera.far - shadowCamera.near,
  };
}

/** 用 Vogel 盘 + 接收面深度偏移替换 three.js 的 PCF getShadow。 */
function installSoftShadowShader(frustum, { taps = 16, searchTaps = 8 } = {}) {
  const stockChunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  if (originalShadowChunk === null) originalShadowChunk = stockChunk;
  const chunk = originalShadowChunk;
  const getShadowIndex = chunk.indexOf("float getShadow(");
  const cubeToUvIndex = chunk.indexOf("vec2 cubeToUV");
  let insertionIndex = chunk.lastIndexOf("// cubeToUV()", cubeToUvIndex);
  if (insertionIndex < getShadowIndex) insertionIndex = cubeToUvIndex;
  if (getShadowIndex < 0 || cubeToUvIndex < 0 || cubeToUvIndex < getShadowIndex) {
    console.warn(
      "[render] soft shadows: unexpected Three shader chunk layout, keeping stock PCF",
    );
    return false;
  }

  const replacement = `
	${SOFT_SHADOW_SHADER_TAG}
	const vec2 SL_FRUSTUM = vec2( ${frustum.width.toFixed(3)}, ${frustum.height.toFixed(3)} );   // metres across the shadow map
	const float SL_DEPTH = ${frustum.depth.toFixed(3)};                                       // metres across the depth range
	float slIGN( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) ); }
	vec2 slVogel( int i, int n, float phi ) {
		float r = sqrt( ( float( i ) + 0.5 ) / float( n ) );
		float th = float( i ) * 2.39996323 + phi;
		return r * vec2( cos( th ), sin( th ) );
	}
	float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
		shadowCoord.xyz /= shadowCoord.w;
		vec3 sc = shadowCoord.xyz;
		vec3 dx = dFdx( sc ), dy = dFdy( sc );
		bool inFrustum = sc.x >= 0.0 && sc.x <= 1.0 && sc.y >= 0.0 && sc.y <= 1.0;
		if ( ! ( inFrustum && sc.z <= 1.0 ) ) return 1.0;
		// receiver plane depth bias: depth gradient of the receiver in shadow-map uv space
		float det = dx.x * dy.y - dx.y * dy.x;
		vec2 dz = vec2( 0.0 );
		if ( abs( det ) > 1e-12 ) dz = vec2( dy.y * dx.z - dx.y * dy.z, dx.x * dy.z - dy.x * dx.z ) / det;
		vec2 texel = 1.0 / shadowMapSize;
		float maxSlope = 0.0030 / max( texel.x, texel.y );      // never bias more than ~0.6 m per kernel
		dz = clamp( dz, vec2( - maxSlope ), vec2( maxSlope ) );
		float zr = sc.z + shadowBias - ( abs( dz.x ) * texel.x + abs( dz.y ) * texel.y ) * 0.35;
		float phi = slIGN( gl_FragCoord.xy ) * 6.2831853;
		// --- blocker search ---
		vec2 searchR = ( 0.55 * shadowRadius ) / SL_FRUSTUM;     // metres -> uv
		float blk = 0.0, nb = 0.0;
		for ( int i = 0; i < ${searchTaps}; i ++ ) {
			vec2 o = slVogel( i, ${searchTaps}, phi ) * searchR;
			float d = unpackRGBAToDepth( texture2D( shadowMap, sc.xy + o ) );
			float z = zr + dot( o, dz );
			if ( d < z ) { blk += d; nb += 1.0; }
		}
		if ( nb < 0.5 ) return 1.0;
		float avg = blk / nb;
		// --- penumbra: grows with blocker distance (sun half-angle scaled up for look) ---
		float distM = max( zr - avg, 0.0 ) * SL_DEPTH;
		float penM = clamp( distM * 0.022 * shadowRadius, 0.012 * shadowRadius, 0.60 * shadowRadius );
		vec2 filtR = max( vec2( penM ) / SL_FRUSTUM, texel * 1.25 );
		float lit = 0.0;
		for ( int i = 0; i < ${taps}; i ++ ) {
			vec2 o = slVogel( i, ${taps}, phi + 1.7 ) * filtR;
			float d = unpackRGBAToDepth( texture2D( shadowMap, sc.xy + o ) );
			lit += step( zr + dot( o, dz ), d );
		}
		lit /= float( ${taps} );
		// fade to lit at the very edge of the map so the frustum border never shows
		vec2 e = min( sc.xy, 1.0 - sc.xy );
		lit = mix( 1.0, lit, smoothstep( 0.0, 0.02, min( e.x, e.y ) ) );
		return mix( 1.0, lit, shadowIntensity );
	}

	`;
  THREE.ShaderChunk.shadowmap_pars_fragment =
    chunk.slice(0, getShadowIndex) + replacement + chunk.slice(insertionIndex);
  return true;
}

/** 恢复原始阴影 chunk。 */
function restoreShadowChunk() {
  if (originalShadowChunk !== null) {
    THREE.ShaderChunk.shadowmap_pars_fragment = originalShadowChunk;
  }
}

/** 输出前把后期参数夹到 0..1。 */
function clampPostValue(value) {
  return value > 0 ? (value < 1 ? value : 1) : 0;
}

/**
 * 后期处理管线：全屏 pass 材质、渲染目标、泛光链、自适应曝光与尺寸管理。
 */
class PostPipeline {
  constructor(renderer, ctx, { noiseTex }) {
    this.renderer = renderer;
    this.ctx = ctx;
    this.noiseTex = noiseTex;

    this.halfFloatType = THREE.HalfFloatType;
    this.unsignedByteType = THREE.UnsignedByteType;
    this.linearFilter = THREE.LinearFilter;
    this.nearestFilter = THREE.NearestFilter;

    this.materials = [];
    this.bloomLevels = BLOOM_LEVEL_COUNT;
    this.adaptIndex = 0;
    this.adaptFrameCount = 0;
    this.dirtRendered = false;
    this.hasPreviousFrame = false;
    this.adaptReadBuffer = new Uint16Array(4);

    this.size = { w: 4, h: 4, hw: 2, hh: 2 };

    this.TUNE = {
      volSunScale: 0.85,
      volAmbient: 0.2,
      volSigma: 0.0034,
      volMaxDist: 170,
      volFarHaze: 0.42,
      volInteriorDust: 6,
      aoRadius: 0.9,
      aoIntensity: 1.6,
      aoStrength: 0.95,
      bloom: 0.065,
      bloomMix: 0.62,
      dirt: 0.1,
      streak: 0.03,
      streakThreshold: 2.2,
      flare: 0.16,
      key: 0.12,
      minExposure: 0.6,
      maxExposure: 2,
      adaptTau: 1.5,
      agxMix: 0.25,
      ca: 0.0013,
      vignette: 0.3,
      grain: 0.02,
      sharpen: 0.3,
      lookPower: 1.18,
      lookSat: 1.22,
    };

    try {
      this.floatColorBuffer = !!renderer.extensions.has("EXT_color_buffer_float");
    } catch {
      this.floatColorBuffer = false;
    }

    // 全屏三角形与正交相机。
    const quadGeometry = new THREE.BufferGeometry();
    quadGeometry.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
    );
    quadGeometry.setAttribute(
      "uv",
      new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2),
    );
    this.quad = new THREE.Mesh(quadGeometry, null);
    this.quad.frustumCulled = false;
    this.fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quadGeometry = quadGeometry;

    this.rt = {
      scene: this.createRenderTarget(this.halfFloatType, this.linearFilter),
      motion: this.createRenderTarget(this.halfFloatType, this.linearFilter),
      ldr: this.createRenderTarget(this.unsignedByteType, this.linearFilter),
      depthHalf: this.floatColorBuffer
        ? this.createRenderTarget(THREE.FloatType, this.nearestFilter, {
            format: THREE.RedFormat,
          })
        : this.createRenderTarget(this.halfFloatType, this.nearestFilter),
      aoA: this.createRenderTarget(this.unsignedByteType, this.nearestFilter),
      aoB: this.createRenderTarget(this.unsignedByteType, this.nearestFilter),
      volA: this.createRenderTarget(this.halfFloatType, this.nearestFilter),
      volB: this.createRenderTarget(this.halfFloatType, this.nearestFilter),
      down: [],
      up: [],
      streakA: this.createRenderTarget(this.halfFloatType, this.linearFilter),
      streakB: this.createRenderTarget(this.halfFloatType, this.linearFilter),
      adapt: [
        this.createRenderTarget(this.halfFloatType, this.nearestFilter),
        this.createRenderTarget(this.halfFloatType, this.nearestFilter),
      ],
      dirt: this.createRenderTarget(this.unsignedByteType, this.linearFilter),
      depthCopy: null,
    };
    for (let level = 0; level < this.bloomLevels; level++) {
      this.rt.down.push(this.createRenderTarget(this.halfFloatType, this.linearFilter));
    }
    for (let level = 0; level < this.bloomLevels - 1; level++) {
      this.rt.up.push(this.createRenderTarget(this.halfFloatType, this.linearFilter));
    }
    this.rt.adapt[0].setSize(1, 1);
    this.rt.adapt[1].setSize(1, 1);
    this.rt.dirt.setSize(512, 288);

    this.exposureUniforms = {
      tAdapt: { value: null },
      uExposure: { value: 1 },
      uKey: { value: this.TUNE.key },
      uMinE: { value: this.TUNE.minExposure },
      uMaxE: { value: this.TUNE.maxExposure },
      uAuto: { value: 1 },
    };

    this.depthCopyMaterial = this.createMaterial(
      "depthcopy",
      DEPTH_COPY_FRAGMENT_GLSL,
      {
        tDepth: { value: null },
      },
      {
        depthTest: true,
        depthWrite: true,
        depthFunc: THREE.AlwaysDepth,
        colorWrite: false,
      },
    );
    this.depthLinearizeMaterial = this.createMaterial("depthhalf", DEPTH_LINEARIZE_FRAGMENT_GLSL, {
      tDepth: { value: null },
      uNear: { value: 0.08 },
      uFar: { value: 900 },
    });
    this.aoMaterial = this.createMaterial(
      "ao",
      SSAO_FRAGMENT_GLSL,
      {
        tDepthHalf: { value: this.rt.depthHalf.texture },
        uTanHalf: { value: new THREE.Vector2() },
        uTexel: { value: new THREE.Vector2() },
        uRadius: { value: this.TUNE.aoRadius },
        uIntensity: { value: this.TUNE.aoIntensity },
        uAspect: { value: 1 },
      },
      {
        defines: {
          AO_TAPS: 12,
        },
      },
    );
    this.volMaterial = this.createMaterial(
      "vol",
      VOLUMETRIC_LIGHT_FRAGMENT_GLSL,
      {
        tDepthHalf: { value: this.rt.depthHalf.texture },
        tShadow: { value: null },
        uShadowMatrix: { value: new THREE.Matrix4() },
        uCamWorld: { value: new THREE.Matrix4() },
        uCamPos: { value: new THREE.Vector3() },
        uSunRad: { value: new THREE.Vector3() },
        uAmb: { value: new THREE.Vector3() },
        uTanHalf: { value: new THREE.Vector2() },
        uHasShadow: { value: 0 },
        uMaxDist: { value: this.TUNE.volMaxDist },
        uSigma: { value: this.TUNE.volSigma },
        uFarZ: { value: 900 },
        uFarHaze: { value: this.TUNE.volFarHaze },
        uFlicker: { value: 0 },
        uBoxDust: { value: 0 },
        uBoxMin: { value: new THREE.Vector3(1e6, 1e6, 1e6) },
        uBoxMax: { value: new THREE.Vector3(-1e6, -1e6, -1e6) },
        ...this.createSkyLightUniforms(),
      },
      {
        defines: {
          VOL_STEPS: 16,
        },
      },
    );
    this.blurAoMaterial = this.createMaterial(
      "blur-ao",
      BILATERAL_BLUR_FRAGMENT_GLSL,
      {
        tSrc: { value: null },
        tDepthHalf: { value: this.rt.depthHalf.texture },
        uDir: { value: new THREE.Vector2() },
      },
      {
        defines: {
          BLUR_TOL: "0.04",
        },
      },
    );
    this.blurVolMaterial = this.createMaterial(
      "blur-vol",
      BILATERAL_BLUR_FRAGMENT_GLSL,
      {
        tSrc: { value: null },
        tDepthHalf: { value: this.rt.depthHalf.texture },
        uDir: { value: new THREE.Vector2() },
      },
      {
        defines: {
          BLUR_TOL: "0.30",
        },
      },
    );
    this.compositeMaterial = this.createMaterial("composite", COMPOSITE_FRAGMENT_GLSL, {
      tColor: { value: null },
      tDepth: { value: null },
      tDepthHalf: { value: this.rt.depthHalf.texture },
      tAO: { value: this.rt.aoA.texture },
      tVol: { value: this.rt.volA.texture },
      uHalfRes: { value: new THREE.Vector2() },
      uNear: { value: 0.08 },
      uFar: { value: 900 },
      uAoOn: { value: 1 },
      uVolOn: { value: 1 },
      uAoStrength: { value: this.TUNE.aoStrength },
      ...this.exposureUniforms,
    });
    this.motionBlurMaterial = this.createMaterial("motion", MOTION_BLUR_FRAGMENT_GLSL, {
      tColor: { value: this.rt.scene.texture },
      tDepth: { value: null },
      uInvViewProj: { value: new THREE.Matrix4() },
      uPrevViewProj: { value: new THREE.Matrix4() },
      uShutter: { value: 0.5 },
      uRes: { value: new THREE.Vector2() },
    });
    this.downsampleMaterial = this.createMaterial("down", DOWNSAMPLE_FRAGMENT_GLSL, {
      tSrc: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uFirst: { value: 0 },
    });
    this.upsampleMaterial = this.createMaterial("up", UPSAMPLE_FRAGMENT_GLSL, {
      tLow: { value: null },
      tHigh: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uMix: { value: this.TUNE.bloomMix },
    });
    this.streakMaterial = this.createMaterial("streak", BLOOM_STREAK_FRAGMENT_GLSL, {
      tSrc: { value: null },
      uDir: { value: new THREE.Vector2() },
      uThreshold: { value: 0 },
      ...this.exposureUniforms,
    });
    this.adaptMaterial = this.createMaterial("adapt", EYE_ADAPTATION_FRAGMENT_GLSL, {
      tPrev: { value: null },
      tLum: { value: null },
      tDepth: { value: null },
      uSunUv: { value: new THREE.Vector2(0.5, 0.5) },
      uSunOn: { value: 0 },
      uRate: { value: 1 },
      uVisRate: { value: 1 },
      uAspect: { value: 1 },
    });
    this.dirtMaterial = this.createMaterial("dirt", LENS_DIRT_FRAGMENT_GLSL, {
      tNoise: { value: noiseTex },
      uAspect: { value: 16 / 9 },
    });
    this.gradeMaterial = this.createMaterial(
      "grade",
      GRADE_FRAGMENT_GLSL,
      {
        tScene: { value: null },
        tBloom: { value: this.rt.up[0].texture },
        tBlur: { value: this.rt.down[1].texture },
        tStreak: { value: this.rt.streakB.texture },
        tDirt: { value: this.rt.dirt.texture },
        ...this.exposureUniforms,
        uSunCol: { value: SUN_LIGHT.color.clone() },
        uSunUv: { value: new THREE.Vector2(0.5, 0.5) },
        uTime: { value: 0 },
        uAspect: { value: 1 },
        uBloom: { value: this.TUNE.bloom },
        uDirt: { value: this.TUNE.dirt },
        uStreak: { value: this.TUNE.streak },
        uFlare: { value: this.TUNE.flare },
        uCA: { value: this.TUNE.ca },
        uVignette: { value: this.TUNE.vignette },
        uDamage: { value: 0 },
        uLowHealth: { value: 0 },
        uAds: { value: 0 },
        uFlash: { value: 0 },
        uFade: { value: 0 },
        uSaturation: { value: 1 },
        uSunOn: { value: 0 },
        uThunder: { value: 0 },
        uAgxMix: { value: this.TUNE.agxMix },
      },
      {
        defines: {
          LOOK_POWER: this.TUNE.lookPower.toFixed(3),
          LOOK_SAT: this.TUNE.lookSat.toFixed(3),
        },
      },
    );
    this.finalMaterial = this.createMaterial("final", FINAL_FRAGMENT_GLSL, {
      tSrc: { value: this.rt.ldr.texture },
      uTexel: { value: new THREE.Vector2() },
      uTime: { value: 0 },
      uGrain: { value: this.TUNE.grain },
      uSharpen: { value: this.TUNE.sharpen },
      uFxaa: { value: 1 },
    });

    this.currentViewProjection = new THREE.Matrix4();
    this.previousViewProjection = new THREE.Matrix4();
    this.temporaryMatrix = new THREE.Matrix4();
    this.projectedSunPosition = new THREE.Vector3();
    this.temporaryVector = new THREE.Vector3();

    this.autoExposure = true;
  }

  /** 体积光所需的一组天空/太阳光照 uniform。 */
  createSkyLightUniforms() {
    return {
      uSunDir: { value: SUN_LIGHT.dir.clone() },
      uZen: { value: SKY_COLORS.zenith.clone() },
      uHor: { value: SKY_COLORS.horizon.clone() },
      uHorAway: { value: SKY_COLORS.horizonAway.clone() },
      uSunCol: { value: SUN_LIGHT.color.clone() },
    };
  }

  /** 当前画质档位。 */
  getQuality() {
    return this.ctx.quality;
  }

  /** 注册并返回一个全屏 pass 材质。 */
  createMaterial(name, fragmentSource, uniforms, extra = {}) {
    const material = new THREE.ShaderMaterial({
      name: "post-" + name,
      vertexShader: FULLSCREEN_VERTEX_GLSL,
      fragmentShader: `${POST_SHADER_TAG} ${name}
${fragmentSource}`,
      uniforms,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      toneMapped: false,
      ...extra,
    });
    this.materials.push(material);
    return material;
  }

  /** 创建离屏渲染目标。 */
  createRenderTarget(
    type = this.halfFloatType,
    filter = this.linearFilter,
    extra = {},
  ) {
    const target = new THREE.WebGLRenderTarget(4, 4, {
      type,
      format: THREE.RGBAFormat,
      minFilter: filter,
      magFilter: filter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
      ...extra,
    });
    target.texture.generateMipmaps = false;
    return target;
  }

  /** 用全屏三角形执行一次 pass。 */
  pass(material, renderTarget) {
    this.quad.material = material;
    this.renderer.setRenderTarget(renderTarget);
    this.renderer.render(this.quad, this.fsCam);
  }

  /** 体积光与 AO 的采样数随画质档位更新。 */
  applyQuality() {
    const quality = this.getQuality();
    const volumeSteps = Math.max(6, quality.volSteps | 0);
    const aoTaps =
      quality.name === "test" || quality.name === "low"
        ? 8
        : quality.name === "ultra"
          ? 16
          : 12;
    if (this.volMaterial.defines.VOL_STEPS !== volumeSteps) {
      this.volMaterial.defines.VOL_STEPS = volumeSteps;
      this.volMaterial.needsUpdate = true;
    }
    if (this.aoMaterial.defines.AO_TAPS !== aoTaps) {
      this.aoMaterial.defines.AO_TAPS = aoTaps;
      this.aoMaterial.needsUpdate = true;
    }
  }

  /** 按输出尺寸重建所有渲染目标。 */
  resize(width, height) {
    width = Math.max(8, width | 0);
    height = Math.max(8, height | 0);
    this.size.w = width;
    this.size.h = height;
    this.size.hw = Math.max(4, Math.ceil(width / 2));
    this.size.hh = Math.max(4, Math.ceil(height / 2));

    this.rt.scene.setSize(width, height);
    this.rt.motion.setSize(width, height);
    this.rt.ldr.setSize(width, height);

    if (this.rt.depthCopy) {
      this.rt.depthCopy.setSize(width, height);
      const depthImage = this.rt.depthCopy.depthTexture.image;
      if (depthImage.width !== width || depthImage.height !== height) {
        depthImage.width = width;
        depthImage.height = height;
        this.rt.depthCopy.depthTexture.needsUpdate = true;
      }
    }

    for (const target of [
      this.rt.depthHalf,
      this.rt.aoA,
      this.rt.aoB,
      this.rt.volA,
      this.rt.volB,
    ]) {
      target.setSize(this.size.hw, this.size.hh);
    }

    let levelWidth = this.size.hw;
    let levelHeight = this.size.hh;
    for (let level = 0; level < this.bloomLevels; level++) {
      this.rt.down[level].setSize(levelWidth, levelHeight);
      if (level < this.bloomLevels - 1) {
        this.rt.up[level].setSize(levelWidth, levelHeight);
      }
      levelWidth = Math.max(2, levelWidth >> 1);
      levelHeight = Math.max(2, levelHeight >> 1);
    }

    this.rt.streakA.setSize(this.rt.down[2].width, this.rt.down[2].height);
    this.rt.streakB.setSize(this.rt.down[2].width, this.rt.down[2].height);
    this.hasPreviousFrame = false;
    this.applyQuality();
  }

  /** 按需创建带深度纹理的拷贝目标，并返回深度纹理。 */
  ensureDepthCopy() {
    if (!this.rt.depthCopy) {
      const depthTexture = new THREE.DepthTexture(this.size.w, this.size.h);
      depthTexture.type = THREE.UnsignedIntType;
      depthTexture.minFilter = depthTexture.magFilter = this.nearestFilter;
      this.rt.depthCopy = new THREE.WebGLRenderTarget(this.size.w, this.size.h, {
        type: this.unsignedByteType,
        format: THREE.RGBAFormat,
        minFilter: this.nearestFilter,
        magFilter: this.nearestFilter,
        depthBuffer: true,
        stencilBuffer: false,
        depthTexture,
        generateMipmaps: false,
      });
      this.renderer.setRenderTarget(this.rt.depthCopy);
      this.renderer.setClearColor(0, 1);
      this.renderer.clear(true, true, false);
      this.renderer.setRenderTarget(null);
    }
    return this.rt.depthCopy.depthTexture;
  }

  /** 把主渲染的深度复制到可采样目标。 */
  copyDepth(depthTexture) {
    if (this.rt.depthCopy) {
      this.depthCopyMaterial.uniforms.tDepth.value = depthTexture;
      this.pass(this.depthCopyMaterial, this.rt.depthCopy);
    }
  }

  /** 执行完整后期链：深度、AO、体积光、合成、运动模糊、泛光、调色、最终输出。 */
  run({ hdr, camera, sun, dt, post, exposure, time, fast, thunder }) {
    const quality = this.getQuality();
    const projectionElements = camera.projectionMatrix.elements;
    const tanHalfX = 1 / projectionElements[0];
    const tanHalfY = 1 / projectionElements[5];
    const aspect = tanHalfX / tanHalfY;
    const sceneDepth = hdr.depthTexture;

    this.exposureUniforms.tAdapt.value = this.rt.adapt[this.adaptIndex].texture;
    this.exposureUniforms.uExposure.value = exposure;
    this.exposureUniforms.uAuto.value = this.autoExposure ? 1 : 0;
    this.exposureUniforms.uKey.value = this.TUNE.key;
    this.exposureUniforms.uMinE.value = this.TUNE.minExposure;
    this.exposureUniforms.uMaxE.value = this.TUNE.maxExposure;

    if (!this.dirtRendered) {
      this.dirtMaterial.uniforms.uAspect.value = 16 / 9;
      this.pass(this.dirtMaterial, this.rt.dirt);
      this.dirtRendered = true;
    }

    this.depthLinearizeMaterial.uniforms.tDepth.value = sceneDepth;
    this.depthLinearizeMaterial.uniforms.uNear.value = camera.near;
    this.depthLinearizeMaterial.uniforms.uFar.value = camera.far;
    this.pass(this.depthLinearizeMaterial, this.rt.depthHalf);

    const halfTexelX = 1 / this.size.hw;
    const halfTexelY = 1 / this.size.hh;
    const aoEnabled = !!quality.ao;
    if (aoEnabled) {
      this.aoMaterial.uniforms.uTanHalf.value.set(tanHalfX, tanHalfY);
      this.aoMaterial.uniforms.uTexel.value.set(halfTexelX, halfTexelY);
      this.aoMaterial.uniforms.uAspect.value = aspect;
      this.pass(this.aoMaterial, this.rt.aoA);
      this.blurAoMaterial.uniforms.tSrc.value = this.rt.aoA.texture;
      this.blurAoMaterial.uniforms.uDir.value.set(halfTexelX, 0);
      this.pass(this.blurAoMaterial, this.rt.aoB);
      this.blurAoMaterial.uniforms.tSrc.value = this.rt.aoB.texture;
      this.blurAoMaterial.uniforms.uDir.value.set(0, halfTexelY);
      this.pass(this.blurAoMaterial, this.rt.aoA);
    }

    const volumeEnabled = (quality.volSteps | 0) > 0;
    if (volumeEnabled) {
      const uniforms = this.volMaterial.uniforms;
      const interiorBox =
        this.ctx.level && this.ctx.level.interiorBoxes && this.ctx.level.interiorBoxes[0];
      if (interiorBox) {
        uniforms.uBoxMin.value.copy(interiorBox.min);
        uniforms.uBoxMax.value.copy(interiorBox.max);
        uniforms.uBoxDust.value = this.TUNE.volInteriorDust;
      } else {
        uniforms.uBoxDust.value = 0;
      }
      const shadowMapTexture = sun.shadow && sun.shadow.map ? sun.shadow.map.texture : null;
      uniforms.tShadow.value = shadowMapTexture;
      uniforms.uHasShadow.value = shadowMapTexture ? 1 : 0;
      if (shadowMapTexture) uniforms.uShadowMatrix.value.copy(sun.shadow.matrix);
      uniforms.uCamWorld.value.copy(camera.matrixWorld);
      uniforms.uCamPos.value.setFromMatrixPosition(camera.matrixWorld);
      uniforms.uTanHalf.value.set(tanHalfX, tanHalfY);
      uniforms.uFarZ.value = camera.far;
      const sunRadiance = sun.intensity * this.TUNE.volSunScale;
      uniforms.uSunRad.value.set(
        sun.color.r * sunRadiance,
        sun.color.g * sunRadiance,
        sun.color.b * sunRadiance,
      );
      const ambient = this.TUNE.volAmbient * (1 + thunder * 1.5);
      uniforms.uAmb.value.set(
        SKY_COLORS.fog.r * ambient,
        SKY_COLORS.fog.g * ambient,
        SKY_COLORS.fog.b * ambient,
      );
      this.pass(this.volMaterial, this.rt.volA);
      this.blurVolMaterial.uniforms.tSrc.value = this.rt.volA.texture;
      this.blurVolMaterial.uniforms.uDir.value.set(halfTexelX, 0);
      this.pass(this.blurVolMaterial, this.rt.volB);
      this.blurVolMaterial.uniforms.tSrc.value = this.rt.volB.texture;
      this.blurVolMaterial.uniforms.uDir.value.set(0, halfTexelY);
      this.pass(this.blurVolMaterial, this.rt.volA);
    }

    {
      const uniforms = this.compositeMaterial.uniforms;
      uniforms.tColor.value = hdr.texture;
      uniforms.tDepth.value = sceneDepth;
      uniforms.uHalfRes.value.set(this.size.hw, this.size.hh);
      uniforms.uNear.value = camera.near;
      uniforms.uFar.value = camera.far;
      uniforms.uAoOn.value = aoEnabled ? 1 : 0;
      uniforms.uVolOn.value = volumeEnabled ? 1 : 0;
      this.pass(this.compositeMaterial, this.rt.scene);
    }

    let colorTexture = this.rt.scene.texture;
    this.currentViewProjection.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
    if (quality.motionBlur && this.hasPreviousFrame && dt > 0) {
      const uniforms = this.motionBlurMaterial.uniforms;
      uniforms.tDepth.value = sceneDepth;
      uniforms.uInvViewProj.value.copy(
        this.temporaryMatrix.copy(this.currentViewProjection).invert(),
      );
      uniforms.uPrevViewProj.value.copy(this.previousViewProjection);
      uniforms.uShutter.value = Math.min(0.5, 1 / 190 / Math.max(dt, 0.001));
      uniforms.uRes.value.set(this.size.w, this.size.h);
      this.pass(this.motionBlurMaterial, this.rt.motion);
      colorTexture = this.rt.motion.texture;
    }
    this.previousViewProjection.copy(this.currentViewProjection);
    this.hasPreviousFrame = true;

    if (quality.bloom) {
      let source = colorTexture;
      let sourceWidth = this.size.w;
      let sourceHeight = this.size.h;
      for (let level = 0; level < this.bloomLevels; level++) {
        this.downsampleMaterial.uniforms.tSrc.value = source;
        this.downsampleMaterial.uniforms.uTexel.value.set(1 / sourceWidth, 1 / sourceHeight);
        this.downsampleMaterial.uniforms.uFirst.value = level === 0 ? 1 : 0;
        this.pass(this.downsampleMaterial, this.rt.down[level]);
        source = this.rt.down[level].texture;
        sourceWidth = this.rt.down[level].width;
        sourceHeight = this.rt.down[level].height;
      }
      let lowTarget = this.rt.down[this.bloomLevels - 1];
      for (let level = this.bloomLevels - 2; level >= 0; level--) {
        this.upsampleMaterial.uniforms.tLow.value = lowTarget.texture;
        this.upsampleMaterial.uniforms.tHigh.value = this.rt.down[level].texture;
        this.upsampleMaterial.uniforms.uTexel.value.set(
          1 / lowTarget.width,
          1 / lowTarget.height,
        );
        this.pass(this.upsampleMaterial, this.rt.up[level]);
        lowTarget = this.rt.up[level];
      }
      const streakTexel = 1 / this.rt.streakA.width;
      this.streakMaterial.uniforms.tSrc.value = this.rt.down[2].texture;
      this.streakMaterial.uniforms.uDir.value.set(streakTexel * 1.5, 0);
      this.streakMaterial.uniforms.uThreshold.value = this.TUNE.streakThreshold;
      this.pass(this.streakMaterial, this.rt.streakA);
      this.streakMaterial.uniforms.tSrc.value = this.rt.streakA.texture;
      this.streakMaterial.uniforms.uDir.value.set(streakTexel * 5, 0);
      this.streakMaterial.uniforms.uThreshold.value = 0;
      this.pass(this.streakMaterial, this.rt.streakB);
    }

    this.projectedSunPosition
      .copy(SUN_LIGHT.dir)
      .multiplyScalar(500)
      .add(this.temporaryVector.setFromMatrixPosition(camera.matrixWorld))
      .project(camera);
    camera.getWorldDirection(this.temporaryVector);
    const sunVisible = this.temporaryVector.dot(SUN_LIGHT.dir) > 0.05;
    const maxScreenCoordinate = Math.max(
      Math.abs(this.projectedSunPosition.x),
      Math.abs(this.projectedSunPosition.y),
    );
    const sunOn = sunVisible
      ? 1 - Math.min(1, Math.max(0, (maxScreenCoordinate - 1) / 0.3))
      : 0;
    const sunUvX = this.projectedSunPosition.x * 0.5 + 0.5;
    const sunUvY = this.projectedSunPosition.y * 0.5 + 0.5;

    {
      const uniforms = this.adaptMaterial.uniforms;
      const previousTarget = this.rt.adapt[this.adaptIndex];
      const nextTarget = this.rt.adapt[1 - this.adaptIndex];
      uniforms.tPrev.value = previousTarget.texture;
      uniforms.tLum.value = quality.bloom
        ? this.rt.down[this.bloomLevels - 1].texture
        : colorTexture;
      uniforms.tDepth.value = sceneDepth;
      uniforms.uSunUv.value.set(sunUvX, sunUvY);
      uniforms.uSunOn.value = sunOn;
      uniforms.uAspect.value = aspect;
      const instant = this.adaptFrameCount < 2 || fast;
      uniforms.uRate.value = instant
        ? this.adaptFrameCount < 2
          ? 1
          : 0.6
        : 1 - Math.exp(-dt / this.TUNE.adaptTau);
      uniforms.uVisRate.value = instant ? 1 : 1 - Math.exp(-dt / 0.12);
      this.pass(this.adaptMaterial, nextTarget);
      this.adaptIndex = 1 - this.adaptIndex;
      this.adaptFrameCount++;
    }

    {
      const uniforms = this.gradeMaterial.uniforms;
      uniforms.tScene.value = colorTexture;
      this.exposureUniforms.tAdapt.value = this.rt.adapt[this.adaptIndex].texture;
      uniforms.uSunUv.value.set(sunUvX, sunUvY);
      uniforms.uSunOn.value = sunOn;
      uniforms.uAspect.value = aspect;
      uniforms.uTime.value = time;
      uniforms.uBloom.value = quality.bloom ? this.TUNE.bloom : 0;
      uniforms.uDirt.value = quality.bloom ? this.TUNE.dirt : 0;
      uniforms.uStreak.value = quality.bloom ? this.TUNE.streak : 0;
      uniforms.uFlare.value = this.TUNE.flare;
      uniforms.uAgxMix.value = this.TUNE.agxMix;
      uniforms.uCA.value = this.TUNE.ca;
      uniforms.uVignette.value = this.TUNE.vignette;
      uniforms.uDamage.value = clampPostValue(post.damage);
      uniforms.uLowHealth.value = clampPostValue(post.lowHealth);
      uniforms.uAds.value = clampPostValue(post.ads);
      uniforms.uFlash.value = clampPostValue(post.flash);
      uniforms.uFade.value = clampPostValue(post.fade);
      uniforms.uSaturation.value = Number.isFinite(post.saturation) ? post.saturation : 1;
      this.pass(this.gradeMaterial, this.rt.ldr);
    }

    {
      const uniforms = this.finalMaterial.uniforms;
      uniforms.uTexel.value.set(1 / this.size.w, 1 / this.size.h);
      uniforms.uTime.value = time;
      uniforms.uGrain.value = this.TUNE.grain;
      uniforms.uSharpen.value = this.TUNE.sharpen;
      this.pass(this.finalMaterial, null);
    }
  }

  /** 读取 1×1 自适应曝光结果，供调试面板使用。 */
  readAdapt() {
    try {
      this.renderer.readRenderTargetPixels(
        this.rt.adapt[this.adaptIndex],
        0,
        0,
        1,
        1,
        this.adaptReadBuffer,
      );
      const luminance = THREE.DataUtils.fromHalfFloat(this.adaptReadBuffer[0]);
      const auto = Math.min(
        this.TUNE.maxExposure,
        Math.max(
          this.TUNE.minExposure,
          Math.pow(this.TUNE.key / Math.max(luminance, 1e-4), 0.85),
        ),
      );
      return {
        lum: +luminance.toFixed(4),
        auto: +auto.toFixed(3),
        sunVis: +THREE.DataUtils.fromHalfFloat(this.adaptReadBuffer[1]).toFixed(2),
      };
    } catch {
      return null;
    }
  }

  /** 释放所有材质与渲染目标。 */
  dispose() {
    for (const material of this.materials) material.dispose();
    const targets = [
      this.rt.scene,
      this.rt.motion,
      this.rt.ldr,
      this.rt.depthHalf,
      this.rt.aoA,
      this.rt.aoB,
      this.rt.volA,
      this.rt.volB,
      this.rt.streakA,
      this.rt.streakB,
      this.rt.dirt,
      ...this.rt.down,
      ...this.rt.up,
      ...this.rt.adapt,
    ];
    if (this.rt.depthCopy) targets.push(this.rt.depthCopy);
    for (const target of targets) target.dispose();
  }
}

/**
 * 世界渲染器。管理主场景、阴影、天空、环境探针、后期管线与动态分辨率。
 */
export class WorldRenderer {
  static async create(ctx) {
    const world = new WorldRenderer();
    await world.init(ctx);
    return world;
  }

  /** 渲染展示场景：切换后期阶段查看画面。 */
  static showcase(ctx) {
    return createShowcase(ctx);
  }

  async init(ctx) {
    this.ctx = ctx;
    this.params = ctx.params || {};
    this.canvas = document.getElementById("view");

    const renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      powerPreference: "high-performance",
      alpha: false,
      depth: true,
      stencil: false,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.toneMappingExposure = 1;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.autoClear = false;
    renderer.info.autoReset = false;
    renderer.setClearColor(0, 1);
    this.renderer = renderer;
    this.gl = renderer.getContext();
    this.shaderErrors = { post: false, shadow: false, sky: false, other: 0 };

    renderer.debug.onShaderError = (glContext, program, vertexShader, fragmentShader) => {
      let source = "";
      let log = "";
      try {
        source = glContext.getShaderSource(fragmentShader) || "";
        log =
          (glContext.getShaderInfoLog(fragmentShader) || "") +
          " " +
          (glContext.getShaderInfoLog(vertexShader) || "") +
          " " +
          (glContext.getProgramInfoLog(program) || "");
      } catch {}
      let label = "material";
      if (source.includes(POST_SHADER_TAG)) {
        this.shaderErrors.post = true;
        label = "post pass " + (source.match(/SALTLINE_POST (\S+)/) || [])[1];
      } else if (source.includes("SALTLINE_SKY")) {
        this.shaderErrors.sky = true;
        label = "sky";
      } else if (source.includes(SOFT_SHADOW_SHADER_TAG)) {
        this.shaderErrors.shadow = true;
        label = "material (soft shadow chunk active)";
      } else {
        this.shaderErrors.other++;
      }
      console.error(`[render] shader error in ${label}: ${log.trim().slice(0, 700)}`);
    };

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(PLAYER_METRICS.fov, 16 / 9, 0.08, 900);
    camera.layers.set(LAYER_WORLD);
    camera.rotation.order = "YXZ";
    scene.add(camera);
    const viewCamera = new THREE.PerspectiveCamera(PLAYER_METRICS.viewFov, 16 / 9, 0.01, 10);
    viewCamera.layers.set(LAYER_VIEWMODEL);

    this.scene = scene;
    this.camera = camera;
    this.viewCamera = viewCamera;

    this.noiseTexture = createNoiseTexture();
    this.skyDome = new SkyDome(this.noiseTexture);
    scene.add(this.skyDome.mesh);

    const sun = new THREE.DirectionalLight(SUN_LIGHT.color, SUN_LIGHT.intensity);
    sun.name = "sun";
    sun.castShadow = true;
    this.sun = sun;
    this.shadowFrustum = fitShadowFrustum(
      sun,
      new THREE.Vector3(-41, -0.2, -33),
      new THREE.Vector3(37, 32, 31),
      new THREE.Vector3(-41, -3, -64),
      new THREE.Vector3(72, 36, 34),
    );
    const shadowMapSize = this.getShadowMapSize();
    sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
    sun.shadow.bias = -12e-5;
    sun.shadow.normalBias = 0.02;
    sun.shadow.radius = 1;
    sun.shadow.autoUpdate = true;
    scene.add(sun, sun.target);

    this.softShadowsEnabled = false;
    try {
      this.softShadowsEnabled = installSoftShadowShader(this.shadowFrustum, {
        taps: ctx.quality.name === "low" ? 10 : 16,
        searchTaps: 8,
      });
    } catch (error) {
      console.warn("[render] soft shadows unavailable: " + error);
    }

    const lightPoolLights = [];
    for (let index = 0; index < 6; index++) {
      const light = new THREE.PointLight(16777215, 0, 12, 2);
      light.userData = {
        busy: false,
        ttl: 0,
        dur: 0,
        peak: 0,
        persistent: false,
      };
      scene.add(light);
      lightPoolLights.push(light);
    }
    this.lightPool = {
      flash(position, color = 16763008, intensity = 30, distance = 10, ttl = 0.06) {
        const light =
          lightPoolLights.find((candidate) => !candidate.userData.busy) ||
          lightPoolLights
            .filter((candidate) => !candidate.userData.persistent)
            .sort((left, right) => left.userData.ttl - right.userData.ttl)[0];
        if (!light) return;
        light.position.copy(position);
        light.color.set(color);
        light.distance = distance;
        light.intensity = intensity;
        Object.assign(light.userData, {
          busy: true,
          ttl,
          dur: ttl,
          peak: intensity,
          persistent: false,
        });
      },
      acquire() {
        const light = lightPoolLights.find((candidate) => !candidate.userData.busy);
        if (!light) return null;
        light.userData.busy = true;
        light.userData.persistent = true;
        light.intensity = 0;
        return {
          light,
          release() {
            light.userData.busy = false;
            light.userData.persistent = false;
            light.intensity = 0;
          },
        };
      },
      update(delta) {
        for (const light of lightPoolLights) {
          const state = light.userData;
          if (state.busy && !state.persistent) {
            state.ttl -= delta;
            if (state.ttl <= 0) {
              state.busy = false;
              light.intensity = 0;
            } else {
              light.intensity = state.peak * (state.ttl / state.dur);
            }
          }
        }
      },
    };

    this.envRenderTarget = null;
    try {
      this.envRenderTarget = captureSkyEnvironment(renderer, this.skyDome);
      scene.environment = this.envRenderTarget.texture;
      scene.environmentIntensity = ENVIRONMENT_INTENSITY;
    } catch (error) {
      console.error("[render] environment capture failed: " + ((error && error.stack) || error));
    }

    this.hdrDepthTexture = new THREE.DepthTexture(4, 4);
    this.hdrDepthTexture.type = THREE.UnsignedIntType;
    this.hdrDepthTexture.minFilter = this.hdrDepthTexture.magFilter = THREE.NearestFilter;
    this.hdrTarget = new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      depthTexture: this.hdrDepthTexture,
      samples: ctx.quality.msaa | 0,
      generateMipmaps: false,
    });

    this.postPipeline = null;
    this._advanced = this.params.post !== "0";
    if (this.params.ao === "0") ctx.quality.ao = false;
    if (this.params.vol === "0") ctx.quality.volSteps = 0;
    if (this.params.bloom === "0") ctx.quality.bloom = false;
    if (this.params.mb === "1") ctx.quality.motionBlur = true;
    if (this._advanced) {
      try {
        this.postPipeline = new PostPipeline(renderer, ctx, {
          noiseTex: this.noiseTexture,
        });
      } catch (error) {
        this._advanced = false;
        console.error(
          "[render] post chain failed to initialise, using forward fallback: " +
            ((error && error.stack) || error),
        );
      }
    }

    this.captureMode = !!(this.params.shot || this.params.show);
    this.depthCopyRequested = false;
    this.thunder = { t: 99, power: 0, value: 0 };

    if (ctx.events && ctx.events.on) {
      ctx.events.on("thunder", (event) => {
        this.thunder.t = 0;
        this.thunder.power = Math.min(1, (event && event.intensity) || 0.6);
        const angle = Math.PI * (0.55 + Math.random() * 0.9);
        this.skyDome.material.uniforms.uFlashDir.value
          .set(
            Math.cos(angle),
            0.35 + Math.random() * 0.3,
            Math.sin(angle) * (Math.random() < 0.5 ? -1 : 1),
          )
          .normalize();
      });
    }

    this.dynamicResolution = {
      scale: 1,
      enabled: !(this.params.shot || this.params.show || this.params.dynres === "0"),
      acc: 0,
      n: 0,
      settle: 3.5,
      upWait: 4,
      upDelay: 4,
    };

    this.prePasses = [];
    this.reportedErrors = {};
    this.renderStats = { calls: 0, tris: 0 };
    this.frameCount = 0;
    this.lastFrameTime = 0;
    this.interiorProbe = null;

    // 兼容原返回对象的公开字段。
    this.sky = this.skyDome.mesh;
    this.sunDir = SUN_LIGHT.dir.clone();
    this.post = {
      damage: 0,
      lowHealth: 0,
      ads: 0,
      flash: 0,
      fade: 0,
      saturation: 1,
      focusDist: 0,
      shake: 0,
      wet: 1,
    };
    this.exposure = 1;
    this.env = this.envRenderTarget ? this.envRenderTarget.texture : null;
    this.interiorEnv = null;
    this.resolution = new THREE.Vector2(4, 4);
    this.depthTextureIsLive = false;
    this.tune = this.postPipeline ? this.postPipeline.TUNE : {};

    this.captureInteriorProbe = this.captureInteriorProbe.bind(this);
    this.resize();
    window.addEventListener("resize", () => this.resize());

    // 自检：渲染一个临时方块，验证高级管线与软阴影着色器。
    try {
      const testMaterial = new THREE.MeshStandardMaterial({ color: 8421504 });
      const testMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), testMaterial);
      testMesh.castShadow = testMesh.receiveShadow = true;
      testMesh.position.set(0, 0.5, -3);
      scene.add(testMesh);
      const renderOnce = () => {
        this.syncViewCamera();
        if (this._advanced) this.renderAdvanced(0.016);
        else this.renderForward();
      };
      try {
        renderOnce();
      } catch (error) {
        if (this._advanced) {
          this._advanced = false;
          console.error(
            "[render] advanced pipeline failed its self test, using forward fallback: " +
              ((error && error.message) || error),
          );
        }
      }

      if (this.shaderErrors.shadow && this.softShadowsEnabled) {
        restoreShadowChunk();
        this.softShadowsEnabled = false;
        this.shaderErrors.shadow = false;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        sun.shadow.radius = 2;
        testMaterial.dispose();
        testMesh.material = new THREE.MeshStandardMaterial({ color: 8421505 });
        console.warn("[render] soft shadow chunk rejected by the driver, using stock PCF");
        try {
          renderOnce();
        } catch {
          this._advanced = false;
        }
      }

      if (this.shaderErrors.sky) console.error("[render] sky shader failed to compile");
      scene.remove(testMesh);
      testMesh.geometry.dispose();
      testMaterial.dispose();
      testMesh.material.dispose();
      if (!this._advanced) {
        try {
          this.gl.depthRange(0, 1);
          renderer.setRenderTarget(null);
        } catch {}
        this.resize();
      }
      this.frameCount = 0;
    } catch (error) {
      console.error("[render] self test threw: " + ((error && error.stack) || error));
    }

    return this;
  }

  get advanced() {
    return this._advanced;
  }

  get autoExposure() {
    return this.postPipeline ? this.postPipeline.autoExposure : false;
  }

  set autoExposure(value) {
    if (this.postPipeline) this.postPipeline.autoExposure = !!value;
  }

  get depthTexture() {
    if (!this.postPipeline) return null;
    this.depthCopyRequested = true;
    try {
      return this.postPipeline.ensureDepthCopy();
    } catch {
      return null;
    }
  }

  /** 注册每帧渲染前执行的回调。 */
  addPrePass(prePass) {
    this.prePasses.push(prePass);
  }

  /** 让外部系统在指定 render target 上渲染世界（不改变全局渲染状态）。 */
  renderWorld(camera, renderTarget) {
    const previousTarget = this.renderer.getRenderTarget();
    const previousShadowNeedsUpdate = this.renderer.shadowMap.needsUpdate;
    const previousToneMapping = this.renderer.toneMapping;
    const previousExposure = this.renderer.toneMappingExposure;
    const previousLayerMask = camera.layers.mask;
    camera.layers.disable(LAYER_VIEWMODEL);
    this.renderer.shadowMap.needsUpdate = false;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.toneMappingExposure = 1;
    try {
      this.renderer.setRenderTarget(renderTarget);
      this.renderer.clear();
      this.renderer.render(this.scene, camera);
    } finally {
      camera.layers.mask = previousLayerMask;
      this.renderer.setRenderTarget(previousTarget);
      this.renderer.shadowMap.needsUpdate = previousShadowNeedsUpdate;
      this.renderer.toneMapping = previousToneMapping;
      this.renderer.toneMappingExposure = previousExposure;
    }
  }

  /** 关卡就绪后重新烘焙阴影、捕获室内探针并预编译着色器。 */
  async onLevelReady() {
    this.renderer.shadowMap.needsUpdate = true;
    try {
      this.captureInteriorProbe();
    } catch (error) {
      console.error("[render] interior probe failed: " + ((error && error.stack) || error));
    }
    try {
      if (this._advanced) this.renderer.setRenderTarget(this.hdrTarget);
      await this.renderer.compileAsync(this.scene, this.camera);
      if (this.interiorEnv) {
        const previousEnvironment = this.scene.environment;
        this.scene.environment = this.interiorEnv;
        try {
          this.renderer.compile(this.scene, this.viewCamera);
        } finally {
          this.scene.environment = previousEnvironment;
        }
      }
    } catch {}
    this.renderer.setRenderTarget(null);
    this.dynamicResolution.settle = 3.5;
    this.dynamicResolution.acc = 0;
    this.dynamicResolution.n = 0;
  }

  /** 切换画质档位：阴影贴图尺寸、MSAA 与后期采样数。 */
  setQuality(quality) {
    this.ctx.quality = quality;
    const shadowMapSize = this.getShadowMapSize();
    if (this.sun.shadow.mapSize.x !== shadowMapSize) {
      this.sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
      if (this.sun.shadow.map) {
        this.sun.shadow.map.dispose();
        this.sun.shadow.map = null;
      }
    }
    const samples = quality.msaa | 0;
    if (this.hdrTarget.samples !== samples) {
      this.hdrTarget.samples = samples;
      this.hdrTarget.dispose();
    }
    if (this.postPipeline) this.postPipeline.applyQuality();
    this.resize();
  }

  /** 计算受显卡上限约束的阴影贴图边长。 */
  getShadowMapSize() {
    return Math.min(
      this.ctx.quality.shadow || 2048,
      this.renderer.capabilities.maxTextureSize,
    );
  }

  /** 依据画布尺寸、像素比、画质缩放与动态分辨率重建渲染目标。 */
  resize() {
    const width = Math.max(2, this.canvas.clientWidth || window.innerWidth);
    const height = Math.max(2, this.canvas.clientHeight || window.innerHeight);
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const qualityScale = this.ctx.quality.scale || 1;

    if (this._advanced) {
      this.renderer.setPixelRatio(pixelRatio);
      this.renderer.setSize(width, height, false);
      let scale = qualityScale * this.dynamicResolution.scale;
      const pixelBudget =
        {
          low: 1e6,
          medium: 15e5,
          high: 23e5,
          ultra: 37e5,
        }[this.ctx.quality.name] || 23e5;
      const pixels = width * pixelRatio * height * pixelRatio * scale * scale;
      if (pixels > pixelBudget) scale *= Math.sqrt(pixelBudget / pixels);

      const renderWidth = Math.max(16, Math.round(width * pixelRatio * scale));
      const renderHeight = Math.max(16, Math.round(height * pixelRatio * scale));
      this.hdrTarget.setSize(renderWidth, renderHeight);
      if (
        this.hdrDepthTexture.image.width !== renderWidth ||
        this.hdrDepthTexture.image.height !== renderHeight
      ) {
        this.hdrDepthTexture.image.width = renderWidth;
        this.hdrDepthTexture.image.height = renderHeight;
        this.hdrDepthTexture.needsUpdate = true;
      }
      if (this.postPipeline) this.postPipeline.resize(renderWidth, renderHeight);
      this.resolution.set(renderWidth, renderHeight);
    } else {
      this.renderer.setPixelRatio(pixelRatio * qualityScale);
      this.renderer.setSize(width, height, false);
      this.resolution.set(
        Math.round(width * pixelRatio * qualityScale),
        Math.round(height * pixelRatio * qualityScale),
      );
    }

    this.camera.aspect = this.viewCamera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.viewCamera.updateProjectionMatrix();
  }

  /** 每帧入口：动态分辨率、雷暴闪、pre-pass、主渲染与统计。 */
  frame(delta) {
    const now = performance.now();
    if (this.lastFrameTime) this.updateDynamicResolution(now - this.lastFrameTime);
    this.lastFrameTime = now;
    this.frameCount++;
    this.renderer.info.reset();
    this.lightPool.update(delta);

    const time = this.ctx.time ? this.ctx.time.t : this.frameCount / 60;
    this.skyDome.material.uniforms.uTime.value = time;
    this.thunder.t += delta;
    this.thunder.value =
      this.thunder.t < 0.9
        ? this.thunder.power *
          Math.exp(-this.thunder.t * 5) *
          (0.55 +
            0.45 * Math.sin(this.thunder.t * 47) * Math.sin(this.thunder.t * 13 + 1)) *
          0.35
        : 0;
    this.skyDome.material.uniforms.uFlash.value = Math.max(0, this.thunder.value);
    this.syncViewCamera();

    for (const prePass of this.prePasses) {
      try {
        prePass(this.renderer, this.scene, this.camera);
      } catch (error) {
        this.reportOnce("pre", "[render] pre-pass threw: " + ((error && error.stack) || error));
      }
    }

    if (this._advanced) {
      try {
        this.renderAdvanced(delta);
      } catch (error) {
        this._advanced = false;
        try {
          this.gl.depthRange(0, 1);
          this.renderer.setRenderTarget(null);
        } catch {}
        console.error(
          "[render] advanced pipeline disabled, falling back to forward rendering: " +
            ((error && error.stack) || error),
        );
        this.resize();
      }
    }
    if (!this._advanced) this.renderForward();

    this.renderStats = {
      calls: this.renderer.info.render.calls,
      tris: this.renderer.info.render.triangles,
    };
  }

  /** 返回渲染统计快照。 */
  stats() {
    const info = this.renderer.info;
    return {
      calls: this.renderStats.calls,
      tris: this.renderStats.tris,
      geos: info.memory.geometries,
      tex: info.memory.textures,
      programs: info.programs ? info.programs.length : 0,
      res: [this.resolution.x, this.resolution.y],
      scale: this.dynamicResolution.scale,
      advanced: this._advanced,
      softShadows: this.softShadowsEnabled,
      adapt: this.postPipeline && this.params.shot ? this.postPipeline.readAdapt() : void 0,
    };
  }

  /** 只输出一次同键错误。 */
  reportOnce(key, message) {
    if (!this.reportedErrors[key]) {
      this.reportedErrors[key] = 1;
      console.error(message);
    }
  }

  /** 把主相机矩阵同步到第一人称武器相机。 */
  syncViewCamera() {
    this.camera.updateMatrixWorld(true);
    this.viewCamera.matrixAutoUpdate = false;
    this.viewCamera.matrixWorldAutoUpdate = false;
    this.viewCamera.matrixWorld.copy(this.camera.matrixWorld);
    this.viewCamera.matrixWorldInverse.copy(this.viewCamera.matrixWorld).invert();
  }

  /** 前向渲染回退路径（无后期管线）。 */
  renderForward() {
    if (this.renderer.toneMapping !== THREE.ACESFilmicToneMapping) {
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    }
    this.renderer.toneMappingExposure =
      0.6 * this.exposure * (1 - Math.min(1, Math.max(0, this.post.fade)));
    this.renderer.setRenderTarget(null);
    this.renderer.clear();
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.render(this.scene, this.camera);
    this.renderer.clearDepth();
    this.renderer.render(this.scene, this.viewCamera);
  }

  /** 高级渲染路径：HDR 主渲染 + 武器层 + 后期链。 */
  renderAdvanced(delta) {
    if (this.renderer.toneMapping !== THREE.NoToneMapping) {
      this.renderer.toneMapping = THREE.NoToneMapping;
    }
    this.renderer.toneMappingExposure = 1;
    this.renderer.setRenderTarget(this.hdrTarget);
    this.renderer.clear(true, true, false);
    if (
      this.ctx.quality.name === "ultra" ||
      this.params.shot ||
      (this.frameCount & 1) === 0 ||
      !this.sun.shadow.map
    ) {
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.renderer.render(this.scene, this.camera);
    if (this.depthCopyRequested) {
      this.postPipeline.copyDepth(this.hdrDepthTexture);
      this.renderer.setRenderTarget(this.hdrTarget);
    }
    this.gl.depthRange(0, 0.05);
    const previousEnvironmentIntensity = this.scene.environmentIntensity;
    const previousEnvironment = this.scene.environment;
    const interiorBox =
      this.interiorEnv &&
      this.ctx.level &&
      this.ctx.level.interiorBoxes &&
      this.ctx.level.interiorBoxes[0];
    const insideInterior = !!(
      interiorBox &&
      interiorBox.min &&
      this.camera.position.x > interiorBox.min.x &&
      this.camera.position.x < interiorBox.max.x &&
      this.camera.position.z > interiorBox.min.z &&
      this.camera.position.z < interiorBox.max.z &&
      this.camera.position.y < interiorBox.max.y
    );
    if (insideInterior) this.scene.environment = this.interiorEnv;
    this.scene.environmentIntensity =
      previousEnvironmentIntensity *
      (insideInterior ? INTERIOR_ENVIRONMENT_INTENSITY / ENVIRONMENT_INTENSITY : 1) *
      (this.viewFill || 1.35);
    try {
      this.renderer.render(this.scene, this.viewCamera);
    } finally {
      this.gl.depthRange(0, 1);
      this.scene.environmentIntensity = previousEnvironmentIntensity;
      this.scene.environment = previousEnvironment;
    }

    this.postPipeline.run({
      hdr: this.hdrTarget,
      camera: this.camera,
      sun: this.sun,
      dt: delta,
      post: this.post,
      exposure: this.exposure,
      time: this.ctx.time ? this.ctx.time.t : this.frameCount / 60,
      fast: this.captureMode,
      thunder: this.thunder.value,
    });
    this.renderer.setRenderTarget(null);
    if (this.shaderErrors.post) {
      throw new Error("a post shader failed to compile");
    }
  }

  /** 基于平均帧时间缩放内部渲染分辨率，必要时自动降档。 */
  updateDynamicResolution(frameMs) {
    const state = this.dynamicResolution;
    if (!state.enabled || !this._advanced || frameMs > 1500) return;

    state.settle -= frameMs / 1e3;
    state.upWait -= frameMs / 1e3;
    if (state.settle > 0) {
      state.acc = 0;
      state.n = 0;
      return;
    }

    state.acc += frameMs;
    state.n++;
    if (state.n < 45 && state.acc < 900) return;

    const average = state.acc / state.n;
    state.acc = 0;
    state.n = 0;
    let scale = state.scale;
    if (average > 21.5 && scale > 0.6) {
      scale = average > 45 ? 0.6 : Math.max(0.6, scale - (average > 30 ? 0.2 : 0.1));
      state.upDelay = Math.min(60, state.upDelay * 2);
      state.upWait = state.upDelay;
    } else if (average < 17.4 && scale < 1 && state.upWait <= 0) {
      scale = Math.min(1, scale + 0.1);
      state.upWait = 2;
    } else if (average < 17.4 && scale >= 1) {
      state.upDelay = 4;
    }
    scale = Math.round(scale * 10) / 10;

    if (scale <= 0.6 && average > 26) {
      state.floorHits = (state.floorHits || 0) + 1;
      const nextQuality = {
        ultra: "high",
        high: "medium",
        medium: "low",
      }[this.ctx.quality.name];
      if (state.floorHits >= 2 && nextQuality && QUALITY_PRESETS[nextQuality]) {
        state.floorHits = 0;
        state.scale = 0.8;
        state.settle = 2;
        state.upDelay = 4;
        console.log(
          "[render] frame time " +
            average.toFixed(0) +
            " ms at minimum scale: dropping quality to " +
            nextQuality,
        );
        try {
          this.setQuality({ ...QUALITY_PRESETS[nextQuality] });
          this.ctx.events.emit("quality:auto", { name: nextQuality });
        } catch {}
        return;
      }
    } else {
      state.floorHits = 0;
    }

    if (scale !== state.scale) {
      state.scale = scale;
      state.settle = 1;
      this.resize();
    }
  }

  /** 在首个室内包围盒处捕获 cubemap 并烘焙室内环境贴图。 */
  captureInteriorProbe() {
    const boxes = this.ctx.level && this.ctx.level.interiorBoxes;
    if (!boxes || !boxes.length) return;
    const box = boxes[0];
    const centerX = (box.min.x + box.max.x) / 2;
    const centerZ = (box.min.z + box.max.z) / 2;
    const centerY = box.min.y + Math.min(2.4, (box.max.y - box.min.y) * 0.4);

    if (!this.interiorProbe) {
      const cubeTarget = new THREE.WebGLCubeRenderTarget(128, {
        type: THREE.HalfFloatType,
        generateMipmaps: false,
      });
      this.interiorProbe = {
        cubeRT: cubeTarget,
        cam: new THREE.CubeCamera(0.15, 300, cubeTarget),
        pmrem: new THREE.PMREMGenerator(this.renderer),
        out: null,
      };
      this.interiorProbe.cam.layers.set(LAYER_WORLD);
    }
    this.interiorProbe.cam.position.set(centerX, centerY, centerZ);
    this.interiorProbe.cam.updateMatrixWorld(true);

    const previousToneMapping = this.renderer.toneMapping;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.skyDome.material.uniforms.uEnv.value = 1;
    this.renderer.shadowMap.needsUpdate = true;
    try {
      this.interiorProbe.cam.update(this.renderer, this.scene);
    } finally {
      this.skyDome.material.uniforms.uEnv.value = 0;
      this.renderer.toneMapping = previousToneMapping;
      this.renderer.setRenderTarget(null);
    }
    if (this.interiorProbe.out) this.interiorProbe.out.dispose();
    this.interiorProbe.out = this.interiorProbe.pmrem.fromCubemap(
      this.interiorProbe.cubeRT.texture,
    );
    this.interiorEnv = this.interiorProbe.out.texture;

    let assigned = 0;
    const seen = new Set();
    this.scene.traverse((object) => {
      const objectMaterials = object.material
        ? Array.isArray(object.material)
          ? object.material
          : [object.material]
        : null;
      if (!objectMaterials) return;
      for (const material of objectMaterials) {
        if (
          !material ||
          seen.has(material) ||
          !material.userData ||
          material.userData.interior !== true ||
          !("envMap" in material)
        ) {
          continue;
        }
        seen.add(material);
        material.envMap = this.interiorEnv;
        if (!material.userData.keepEnvIntensity) {
          material.envMapIntensity = INTERIOR_ENVIRONMENT_INTENSITY;
        }
        material.needsUpdate = true;
        assigned++;
      }
    });
    if (assigned) {
      console.log(`[render] interior probe assigned to ${assigned} material(s)`);
    }
  }
}

/** 展示场景：用于素材/光照预览。 */
function createShowcase(ctx) {
  const group = new THREE.Group();
  group.name = "render-showcase";
  const addToGroup = (object) => {
    group.add(object);
    return object;
  };

  const sphereGeometry = new THREE.SphereGeometry(0.42, 48, 24);
  for (let row = 0; row < 2; row++) {
    for (let column = 0; column < 7; column++) {
      const material = new THREE.MeshStandardMaterial({
        color: row ? 12170408 : 8006172,
        roughness: 0.06 + column * 0.15,
        metalness: row ? 1 : 0,
      });
      const mesh = new THREE.Mesh(sphereGeometry, material);
      mesh.position.set(-3.6 + column * 1.2, 0.42 + row * 1.05, row * -1.1);
      mesh.castShadow = mesh.receiveShadow = true;
      addToGroup(mesh);
    }
  }

  const boxes = [
    ["paint_orange", -5.2, 1.4, 1.3, 1.2, 2.2],
    ["steel_worn", 4.6, 1, 0.9, 1, 1.6],
    ["paint_teal", 5.6, 0.6, 2.4, 0.9, 3.6],
    ["concrete", -2.2, 0.5, 0.5, 2.6, 3.2],
  ];
  for (const [materialName, positionX, width, height, depth, positionZ] of boxes) {
    const mesh = shadowMesh(
      chamferedBoxGeometry(width, height, depth, 0.03, "bottom"),
      ctx.mats.get(materialName),
    );
    mesh.position.set(positionX, 0, positionZ);
    mesh.rotation.y = positionX * 0.2;
    addToGroup(mesh);
  }

  for (let index = 0; index < 5; index++) {
    const mesh = shadowMesh(
      chamferedBoxGeometry(0.5, 0.5, 0.5, 0.02, "bottom"),
      ctx.mats.get("wood_pallet"),
    );
    mesh.position.set(0.5 + index * 0.52, 0, 3.4 + (index % 2) * 0.04);
    addToGroup(mesh);
  }
  {
    const mesh = shadowMesh(
      chamferedBoxGeometry(0.5, 0.5, 0.5, 0.02, "bottom"),
      ctx.mats.get("wood_pallet"),
    );
    mesh.position.set(1.3, 0.5, 3.42);
    mesh.rotation.y = 0.3;
    addToGroup(mesh);
  }

  const concreteMaterial = ctx.mats.get("concrete_dirty");
  const wallX = 9;
  const wallHeight = 7.5;
  const wallSegments = [
    [-14, -5.2],
    [-4.7, -1.6],
    [-1.1, 1.9],
    [2.4, 5.6],
    [6.3, 14],
  ];
  for (const [near, far] of wallSegments) {
    const mesh = shadowMesh(
      boxGeometryWorldUv(0.4, wallHeight, far - near, "bottom"),
      concreteMaterial,
    );
    mesh.position.set(wallX, 0, (near + far) / 2);
    addToGroup(mesh);
  }
  {
    const mesh = shadowMesh(
      boxGeometryWorldUv(0.4, 1.2, 28, "bottom"),
      concreteMaterial,
    );
    mesh.position.set(wallX, wallHeight, 0);
    addToGroup(mesh);
  }

  const steelFrames = [
    [-12, 0, -9, 6, 4, 0.3],
    [-12, 0, -3, 6, 4, 0.3],
    [-15, 0, -6, 0.3, 4, 6.3],
    [-12, 4, -6, 6.6, 0.3, 6.6],
  ];
  for (const [x, y, z, width, height, depth] of steelFrames) {
    const mesh = shadowMesh(
      boxGeometryWorldUv(width, height, depth, "bottom"),
      ctx.mats.get("steel_dark"),
    );
    mesh.position.set(x, y, z);
    addToGroup(mesh);
  }
  {
    const mesh = new THREE.Mesh(
      boxGeometryWorldUv(2.4, 0.06, 0.06),
      ctx.mats.emissive(16756832, 14),
    );
    mesh.position.set(-12, 3.6, -6);
    addToGroup(mesh);
  }
  {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.06, 12, 8),
      ctx.mats.emissive(16726560, 30),
    );
    mesh.position.set(4.6, 1.02, 1.6);
    addToGroup(mesh);
  }

  ctx.scene.add(group);
  return {
    cam: [-8.5, 1.7, 4.2],
    target: [3, 1.5, 0.4],
    update: () => {
      const post = ctx.render.post;
      const phase = Math.round(ctx.camera.position.y * 1e3) % 10;
      post.damage = phase === 1 ? 0.8 : 0;
      post.lowHealth = phase === 2 ? 0.85 : 0;
      post.ads = phase === 3 ? 1 : 0;
      post.flash = phase === 4 ? 0.35 : 0;
      post.fade = phase === 5 ? 0.5 : 0;
    },
  };
}

