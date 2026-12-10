// 断潮 · audio/audio.js
// 程序化 WebAudio 音效系统：合成音色、总线与混响、空间化播放及自适应音乐层。

// ============================================================================
// 常量与通用工具
// ============================================================================

const TWO_PI = Math.PI * 2;

/** Mulberry32 风格的可复现伪随机数生成器。 */
function createSeededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 1831565813) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a 字符串哈希，用于为每个音效派生稳定的随机种子。 */
function hashString(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function createBuffer(seconds, sampleRate) {
  return new Float32Array(Math.max(1, Math.round(seconds * sampleRate)));
}

function randomRange(random, min, max) {
  return min + (max - min) * random();
}

function midiToFrequency(note) {
  return 440 * Math.pow(2, (note - 69) / 12);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function smoothstep(edge0, edge1, value) {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** 将数值四舍五入到 1 / resolution 的精度。 */
function quantize(value, resolution) {
  return Math.round(value * resolution) / resolution;
}

// ============================================================================
// 缓冲、滤波与包络
// ============================================================================

function createWhiteNoise(seconds, sampleRate, random) {
  const buffer = createBuffer(seconds, sampleRate);
  for (let i = 0; i < buffer.length; i++) buffer[i] = random() * 2 - 1;
  return buffer;
}

/** 计算归一化的 RBJ 双二阶滤波器系数。 */
function designBiquadCoefficients(type, frequency, q, sampleRate) {
  const omega = (TWO_PI * Math.max(10, Math.min(frequency, sampleRate * 0.47))) / sampleRate;
  const cosOmega = Math.cos(omega);
  const sinOmega = Math.sin(omega);
  const alpha = sinOmega / (2 * q);
  let b0;
  let b1;
  let b2;
  const a0 = 1 + alpha;
  const a1 = -2 * cosOmega;
  const a2 = 1 - alpha;
  if (type === "lp") {
    b0 = (1 - cosOmega) / 2;
    b1 = 1 - cosOmega;
    b2 = b0;
  } else if (type === "hp") {
    b0 = (1 + cosOmega) / 2;
    b1 = -(1 + cosOmega);
    b2 = b0;
  } else {
    b0 = alpha;
    b1 = 0;
    b2 = -alpha;
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}

/** 用固定截止频率的双二阶滤波器原地处理缓冲。 */
function applyBiquad(buffer, type, frequency, q, sampleRate) {
  const [b0, b1, b2, a1, a2] = designBiquadCoefficients(type, frequency, q, sampleRate);
  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < buffer.length; i++) {
    const input = buffer[i];
    const output = b0 * input + z1;
    z1 = b1 * input - a1 * output + z2;
    z2 = b2 * input - a2 * output;
    buffer[i] = output;
  }
  return buffer;
}

/**
 * 用随时间变化的截止频率原地处理缓冲。
 * frequencyAt / qAt 可以是数值，也可以是 (progress) => number 的函数。
 * 多趟处理时滤波状态在趟与趟之间保留。
 */
function applyTimeVaryingBiquad(buffer, type, frequencyAt, qAt, sampleRate, passes = 1) {
  const length = buffer.length;
  let z1 = 0;
  let z2 = 0;
  for (let pass = 0; pass < passes; pass++) {
    let coefficients = null;
    for (let i = 0; i < length; i++) {
      if ((i & 31) === 0) {
        const progress = i / length;
        coefficients = designBiquadCoefficients(
          type,
          typeof frequencyAt === "function" ? frequencyAt(progress) : frequencyAt,
          typeof qAt === "function" ? qAt(progress) : qAt,
          sampleRate,
        );
      }
      const input = buffer[i];
      const output = coefficients[0] * input + z1;
      z1 = coefficients[1] * input - coefficients[3] * output + z2;
      z2 = coefficients[2] * input - coefficients[4] * output;
      if (pass === passes - 1) buffer[i] = output;
    }
  }
  return buffer;
}

/** 构造按幂曲线从 from 滑到 to 的截止频率函数。 */
function createExponentialFrequencyRamp(from, to, curve = 1) {
  return (progress) => from * Math.pow(to / from, Math.pow(progress, curve));
}

/** 按 (timeSeconds) => gain 的包络原地缩放缓冲。 */
function applyGainEnvelope(buffer, sampleRate, envelope) {
  for (let i = 0; i < buffer.length; i++) buffer[i] *= envelope(i / sampleRate);
  return buffer;
}

/** 指数衰减包络，可选起音淡入。 */
function createPluckEnvelope(decay, attack = 0) {
  return attack > 0
    ? (time) => (1 - Math.exp(-time / attack)) * Math.exp(-time / decay)
    : (time) => Math.exp(-time / decay);
}

/** 把 source 以线性增益叠加到 buffer 的 offsetSeconds 处。 */
function mixAt(buffer, source, offsetSeconds, gain, sampleRate) {
  const offset = Math.round(offsetSeconds * sampleRate);
  const end = Math.min(source.length, buffer.length - offset);
  for (let i = Math.max(0, -offset); i < end; i++) buffer[offset + i] += source[i] * gain;
  return buffer;
}

/** 把 source 以环形方式叠加到 buffer 的 offsetSeconds 处。 */
function mixAtWrapped(buffer, source, offsetSeconds, gain, sampleRate) {
  const length = buffer.length;
  let index = Math.round(offsetSeconds * sampleRate) % length;
  if (index < 0) index += length;
  for (let i = 0; i < source.length; i++) {
    buffer[index] += source[i] * gain;
    if (++index >= length) index = 0;
  }
  return buffer;
}

function peakAmplitude(buffer) {
  let peak = 0;
  for (let i = 0; i < buffer.length; i++) {
    const amplitude = Math.abs(buffer[i]);
    if (amplitude > peak) peak = amplitude;
  }
  return peak;
}

function scaleBuffer(buffer, gain) {
  for (let i = 0; i < buffer.length; i++) buffer[i] *= gain;
  return buffer;
}

/** 带归一化补偿的 tanh 软削波。 */
function softClipTanh(buffer, drive) {
  const normalization = 1 / Math.tanh(drive);
  for (let i = 0; i < buffer.length; i++) buffer[i] = Math.tanh(buffer[i] * drive) * normalization;
  return buffer;
}

/** 首尾淡入淡出；淡出使用平方曲线。 */
function applyFadeInOut(buffer, sampleRate, fadeInSeconds, fadeOutSeconds) {
  const fadeInSamples = Math.min(buffer.length >> 1, Math.round(fadeInSeconds * sampleRate));
  const fadeOutSamples = Math.min(buffer.length >> 1, Math.round(fadeOutSeconds * sampleRate));
  for (let i = 0; i < fadeInSamples; i++) buffer[i] *= i / fadeInSamples;
  for (let i = 0; i < fadeOutSamples; i++) {
    const gain = i / fadeOutSamples;
    buffer[buffer.length - 1 - i] *= gain * gain;
  }
  return buffer;
}

/** 带衰减包络的滤波噪声爆发，并归一化到峰值 1。 */
function createFilteredNoiseBurst(sampleRate, random, duration, decay, options = {}) {
  const noise = createWhiteNoise(duration, sampleRate, random);
  if (options.highpass) applyBiquad(noise, "hp", options.highpass, 0.707, sampleRate);
  if (options.lowpass) applyBiquad(noise, "lp", options.lowpass, 0.707, sampleRate);
  if (options.bandpass) applyBiquad(noise, "bp", options.bandpass, options.q || 1, sampleRate);
  applyGainEnvelope(noise, sampleRate, createPluckEnvelope(decay, options.attack || 0));
  const peak = peakAmplitude(noise);
  return peak > 0 ? scaleBuffer(noise, 1 / peak) : noise;
}

/** 频率与振幅都按指数包络衰减的正弦扫频音。 */
function createPitchSweepTone(
  sampleRate,
  duration,
  startFrequency,
  endFrequency,
  frequencyDecay,
  amplitudeDecay,
  attackTime = 6e-4,
) {
  const buffer = createBuffer(duration, sampleRate);
  let phase = 0;
  for (let i = 0; i < buffer.length; i++) {
    const time = i / sampleRate;
    phase +=
      (TWO_PI * (endFrequency + (startFrequency - endFrequency) * Math.exp(-time / frequencyDecay))) /
      sampleRate;
    buffer[i] = Math.sin(phase) * Math.exp(-time / amplitudeDecay) * (1 - Math.exp(-time / attackTime));
  }
  return buffer;
}

/** 从 startFrequency 指数滑到 endFrequency 的啁啾音。 */
function createSweptChirp(sampleRate, duration, startFrequency, endFrequency, windowed = true) {
  const buffer = createBuffer(duration, sampleRate);
  let phase = 0;
  const length = buffer.length;
  for (let i = 0; i < length; i++) {
    const progress = i / length;
    phase += (TWO_PI * startFrequency * Math.pow(endFrequency / startFrequency, progress)) / sampleRate;
    buffer[i] = Math.sin(phase) * (windowed ? Math.sin(Math.PI * progress) : 1);
  }
  return buffer;
}

/**
 * 用一组 [frequency, decay, amplitude] 模态叠加出衰减共振。
 * 传入 random 时会为每个模态加随机初相。
 */
function createInharmonicResonances(sampleRate, duration, partials, random) {
  const buffer = createBuffer(duration, sampleRate);
  for (const [frequency, decay, amplitude] of partials) {
    if (frequency > sampleRate * 0.46) continue;
    const omega = (TWO_PI * frequency) / sampleRate;
    const phaseOffset = random ? random() * TWO_PI : 0;
    const decayFactor = Math.exp(-1 / (decay * sampleRate));
    let gain = amplitude;
    for (let i = 0; i < buffer.length && ((buffer[i] += Math.sin(omega * i + phaseOffset) * gain), (gain *= decayFactor), !(gain < 1e-5)); i++);
  }
  const attackSamples = Math.min(buffer.length, Math.round(4e-4 * sampleRate));
  for (let i = 0; i < attackSamples; i++) buffer[i] *= i / attackSamples;
  return buffer;
}

/** 由一组随机短脉冲叠加成的噼啪 / 碎裂声。 */
function createCrackleBurst(sampleRate, random, duration, count, options = {}) {
  const buffer = createBuffer(duration, sampleRate);
  const start = options.from || 0;
  const falloff = options.fall || 1;
  for (let burst = 0; burst < count; burst++) {
    const position = start + (duration - start - 0.02) * Math.pow(random(), falloff);
    const offset = Math.round(position * sampleRate);
    const length = Math.round(
      randomRange(random, options.minLength || 0.001, options.maxLength || 0.004) * sampleRate,
    );
    const amplitude =
      randomRange(random, 0.2, 1) *
      (options.amplitudeFalloff ? Math.exp(-position / options.amplitudeFalloff) : 1);
    for (let i = 0; i < length && offset + i < buffer.length; i++)
      buffer[offset + i] += (random() * 2 - 1) * amplitude * Math.exp((-4 * i) / length);
  }
  if (options.highpass) applyBiquad(buffer, "hp", options.highpass, 0.707, sampleRate);
  if (options.lowpass) applyBiquad(buffer, "lp", options.lowpass, 0.707, sampleRate);
  if (options.bandpass) applyBiquad(buffer, "bp", options.bandpass, options.q || 1, sampleRate);
  return buffer;
}

/** 把缓冲尾部等功率交叉淡化进开头，得到无缝循环。 */
function crossfadeLoopTail(buffer, loopLength, equalPower) {
  const tailLength = buffer.length - loopLength;
  const output = new Float32Array(loopLength);
  output.set(buffer.subarray(0, loopLength));
  for (let i = 0; i < tailLength; i++) {
    const progress = (i + 0.5) / tailLength;
    const fadeIn = equalPower ? Math.sin((progress * Math.PI) / 2) : progress;
    const fadeOut = equalPower ? Math.cos((progress * Math.PI) / 2) : 1 - progress;
    output[i] = buffer[i] * fadeIn + buffer[loopLength + i] * fadeOut;
  }
  return output;
}

/** 生成一段滤波噪声，并与尾部交叉淡化形成循环。 */
function createLoopedNoise(sampleRate, seconds, random, filter, tailSeconds = 0.4) {
  const noise = createWhiteNoise(seconds + tailSeconds, sampleRate, random);
  filter(noise);
  return crossfadeLoopTail(noise, Math.round(sampleRate * seconds), true);
}

/** 把多个 [buffer, gain] 图层叠加成一条缓冲。 */
function sumLayers(length, ...layers) {
  const output = new Float32Array(length);
  for (const [buffer, gain] of layers)
    for (let i = 0; i < Math.min(length, buffer.length); i++) output[i] += buffer[i] * gain;
  return output;
}

// ============================================================================
// 武器音效
// ============================================================================

/** 步枪单发：枪口爆音、低频冲击、机械咔哒与尾音。 */
function createRifleShot(sampleRate, random, variant) {
  const pitch = [1, 0.955, 1.045, 0.985][variant & 3];
  const brightness = [1, 1.12, 0.9, 1.05][variant & 3];
  const buffer = createBuffer(0.32, sampleRate);

  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.012, 0.0011, { highpass: 2600 * brightness }),
    0,
    2.6,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.02, 0.003, { highpass: 1200, lowpass: 8e3 }),
    2e-4,
    1.2,
    sampleRate,
  );
  mixAt(
    buffer,
    createPitchSweepTone(sampleRate, 0.11, 160 * pitch, 45 * pitch, 0.024, 0.03, 0.003),
    0,
    0.62,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.22, 0.03, {
      highpass: 300 * pitch,
      lowpass: 2500 * pitch * brightness,
      attack: 0.0012,
    }),
    0,
    1.5,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.09, 0.016, {
      bandpass: 760 * pitch,
      q: 2.2,
      attack: 0.001,
    }),
    0,
    0.9,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.16, 0.04, { highpass: 4800 }),
    0.001,
    0.34,
    sampleRate,
  );

  const mechanismTime = 0.035 + (variant - 1.5) * 0.0015;
  mixAt(
    buffer,
    createInharmonicResonances(
      sampleRate,
      0.05,
      [
        [2150 * pitch, 0.007, 1],
        [3420 * pitch, 0.006, 0.7],
        [5230, 0.004, 0.5],
        [880 * pitch, 0.012, 0.5],
      ],
      random,
    ),
    mechanismTime,
    0.26,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.012, 0.002, { bandpass: 3100, q: 1.2 }),
    mechanismTime,
    0.3,
    sampleRate,
  );
  mixAt(
    buffer,
    createInharmonicResonances(
      sampleRate,
      0.05,
      [
        [1780 * pitch, 0.008, 1],
        [2890 * pitch, 0.006, 0.6],
        [640 * pitch, 0.02, 0.5],
      ],
      random,
    ),
    mechanismTime + 0.027,
    0.17,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.01, 0.002, { bandpass: 2400, q: 1.2 }),
    mechanismTime + 0.027,
    0.16,
    sampleRate,
  );
  mixAt(
    buffer,
    createInharmonicResonances(
      sampleRate,
      0.2,
      [
        [712 * pitch, 0.05, 1],
        [1466 * pitch, 0.03, 0.4],
      ],
      random,
    ),
    mechanismTime + 0.03,
    0.035,
    sampleRate,
  );

  return softClipTanh(scaleBuffer(buffer, 0.46), 1.5);
}

/** 室外步枪尾音：多次反射形成的混响尾巴。 */
function createRifleTailOut(sampleRate, random, variant) {
  const makeTail = (seed) => {
    const localRandom = createSeededRandom(seed);
    const buffer = createBuffer(1.55, sampleRate);
    const reflections = variant
      ? [
          [0.058, 0.5, 4200],
          [0.097, 0.4, 3300],
          [0.139, 0.28, 2500],
          [0.176, 0.2, 1900],
          [0.262, 0.1, 1300],
        ]
      : [
          [0.066, 0.52, 4600],
          [0.088, 0.34, 3600],
          [0.124, 0.3, 2700],
          [0.169, 0.22, 2e3],
          [0.231, 0.12, 1400],
        ];
    for (const [time, gain, cutoff] of reflections)
      mixAt(
        buffer,
        createFilteredNoiseBurst(sampleRate, localRandom, 0.09, 0.016, {
          highpass: 420,
          lowpass: cutoff,
        }),
        time + randomRange(localRandom, -0.004, 0.004),
        gain * randomRange(localRandom, 0.8, 1.1),
        sampleRate,
      );

    const body = createWhiteNoise(1.5, sampleRate, localRandom);
    applyTimeVaryingBiquad(
      body,
      "lp",
      createExponentialFrequencyRamp(3400, 380, 0.6),
      0.6,
      sampleRate,
    );
    applyBiquad(body, "hp", 130, 0.7, sampleRate);
    mixAt(
      buffer,
      applyGainEnvelope(body, sampleRate, createPluckEnvelope(0.3, 0.05)),
      0.03,
      0.55,
      sampleRate,
    );

    const low = createWhiteNoise(1.2, sampleRate, localRandom);
    applyBiquad(low, "lp", 150, 0.7, sampleRate);
    mixAt(
      buffer,
      applyGainEnvelope(low, sampleRate, createPluckEnvelope(0.26, 0.03)),
      0.02,
      0.9,
      sampleRate,
    );
    return buffer;
  };

  const seed = Math.floor(random() * 1e9);
  return [makeTail(seed), makeTail(seed + 77)];
}

/** 室内步枪尾音：带驻波共鸣与密集早期反射。 */
function* createRifleTailIn(sampleRate, random, variant) {
  const makeTail = function* (seed) {
    const localRandom = createSeededRandom(seed);
    const buffer = createBuffer(2.3, sampleRate);
    const air = createWhiteNoise(2.25, sampleRate, localRandom);
    applyTimeVaryingBiquad(
      air,
      "lp",
      createExponentialFrequencyRamp(2400, 260, 0.5),
      0.7,
      sampleRate,
    );
    mixAt(
      buffer,
      applyGainEnvelope(air, sampleRate, createPluckEnvelope(0.42, 0.012)),
      0.008,
      0.6,
      sampleRate,
    );

    for (const [frequency, gain] of [
      [54, 1],
      [81, 0.8],
      [117, 0.6],
      [163, 0.45],
      [228, 0.3],
    ]) {
      const mode = createWhiteNoise(2.2, sampleRate, localRandom);
      applyBiquad(mode, "bp", frequency * (variant ? 1.06 : 1), 9, sampleRate);
      mixAt(
        buffer,
        applyGainEnvelope(mode, sampleRate, createPluckEnvelope(0.5, 0.02)),
        0.01,
        gain * 2.4,
        sampleRate,
      );
      yield;
    }

    const spacing = variant ? 0.051 : 0.044;
    for (let reflection = 1; reflection < 9; reflection++)
      mixAt(
        buffer,
        createFilteredNoiseBurst(sampleRate, localRandom, 0.05, 0.009, {
          highpass: 500,
          lowpass: 3800 / (1 + reflection * 0.35),
        }),
        spacing * reflection + randomRange(localRandom, -0.003, 0.003),
        0.42 * Math.pow(0.74, reflection),
        sampleRate,
      );
    return buffer;
  };

  const seed = Math.floor(random() * 1e9);
  return [yield* makeTail(seed), yield* makeTail(seed + 131)];
}

/** 空仓击锤声。 */
function createRifleDry(sampleRate, random) {
  const buffer = createBuffer(0.13, sampleRate);
  mixAt(
    buffer,
    createInharmonicResonances(
      sampleRate,
      0.05,
      [
        [2840, 0.004, 1],
        [4130, 0.004, 0.7],
        [6320, 0.003, 0.5],
        [1210, 0.008, 0.4],
      ],
      random,
    ),
    0,
    0.7,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.006, 0.0012, { highpass: 2e3 }),
    0,
    0.6,
    sampleRate,
  );
  mixAt(
    buffer,
    createInharmonicResonances(
      sampleRate,
      0.08,
      [
        [930, 0.018, 1],
        [1870, 0.012, 0.5],
      ],
      random,
    ),
    0.016,
    0.16,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.004, 0.001, { highpass: 3e3 }),
    0.018,
    0.2,
    sampleRate,
  );
  return buffer;
}

/** 带通中心频率滑动、振幅周期性起伏的噪声段。 */
function createBandpassSweep(sampleRate, random, duration, startFrequency, endFrequency, modulationRate) {
  const noise = createWhiteNoise(duration, sampleRate, random);
  applyTimeVaryingBiquad(
    noise,
    "bp",
    createExponentialFrequencyRamp(startFrequency, endFrequency),
    1.6,
    sampleRate,
  );
  let modulation = 0.5;
  let modulationTarget = 0.5;
  const modulationInterval = Math.round(sampleRate / modulationRate);
  for (let i = 0; i < noise.length; i++) {
    if (i % modulationInterval === 0) modulationTarget = 0.25 + random() * 0.75;
    modulation += (modulationTarget - modulation) * 0.02;
    const progress = i / noise.length;
    noise[i] *= modulation * Math.sin(Math.PI * Math.pow(progress, 0.7));
  }
  return noise;
}

/** 弹匣拔出：金属摩擦与弹簧声。 */
function createMagazineOut(sampleRate, random) {
  const buffer = createBuffer(0.46, sampleRate);
  mixAt(
    buffer,
    createInharmonicResonances(
      sampleRate,
      0.03,
      [
        [3300, 0.004, 1],
        [5100, 0.003, 0.6],
      ],
      random,
    ),
    0.004,
    0.45,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.005, 0.001, { highpass: 2500 }),
    0.004,
    0.35,
    sampleRate,
  );
  mixAt(buffer, createBandpassSweep(sampleRate, random, 0.17, 1700, 3400, 190), 0.03, 0.5, sampleRate);
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.06, 0.012, { lowpass: 950 }),
    0.2,
    0.8,
    sampleRate,
  );
  mixAt(
    buffer,
    createInharmonicResonances(
      sampleRate,
      0.12,
      [
        [415, 0.03, 1],
        [1140, 0.018, 0.6],
        [2290, 0.01, 0.4],
        [3470, 0.006, 0.25],
      ],
      random,
    ),
    0.2,
    0.42,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.08, 0.02, { bandpass: 2600, q: 0.8 }),
    0.215,
    0.14,
    sampleRate,
  );
  return buffer;
}

/** 弹匣推入：滑动摩擦、锁定咔哒与弹簧回弹。 */
function createMagazineIn(sampleRate, random) {
  const buffer = createBuffer(0.5, sampleRate);
  mixAt(buffer, createBandpassSweep(sampleRate, random, 0.14, 1250, 2900, 240), 0, 0.55, sampleRate);
  mixAt(
    buffer,
    createInharmonicResonances(
      sampleRate,
      0.03,
      [
        [2600, 0.004, 1],
        [4300, 0.003, 0.5],
      ],
      random,
    ),
    0.05,
    0.2,
    sampleRate,
  );
  mixAt(buffer, createPitchSweepTone(sampleRate, 0.07, 190, 88, 0.02, 0.022), 0.15, 0.8, sampleRate);
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.05, 0.008, { lowpass: 1600 }),
    0.15,
    0.8,
    sampleRate,
  );
  mixAt(
    buffer,
    createInharmonicResonances(
      sampleRate,
      0.1,
      [
        [655, 0.024, 1],
        [1710, 0.014, 0.6],
        [3120, 0.008, 0.4],
      ],
      random,
    ),
    0.15,
    0.4,
    sampleRate,
  );
  mixAt(
    buffer,
    createInharmonicResonances(
      sampleRate,
      0.04,
      [
        [3650, 0.005, 1],
        [5600, 0.004, 0.6],
        [2100, 0.007, 0.5],
      ],
      random,
    ),
    0.187,
    0.42,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.005, 0.001, { highpass: 3e3 }),
    0.187,
    0.36,
    sampleRate,
  );
  return buffer;
}

/** 拉栓：金属滑动、定位咔哒与整段软削波。 */
function createBoltAction(sampleRate, random) {
  const buffer = createBuffer(0.38, sampleRate);
  mixAt(
    buffer,
    createInharmonicResonances(
      sampleRate,
      0.03,
      [
        [2900, 0.005, 1],
        [4600, 0.004, 0.6],
      ],
      random,
    ),
    0,
    0.3,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.03, 0.01, { bandpass: 2200, q: 0.8 }),
    0.004,
    0.25,
    sampleRate,
  );
  const lockTime = 0.03;
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.02, 0.004, { highpass: 1200 }),
    lockTime,
    1,
    sampleRate,
  );
  mixAt(buffer, createPitchSweepTone(sampleRate, 0.06, 230, 105, 0.012, 0.018), lockTime, 0.8, sampleRate);
  mixAt(
    buffer,
    createInharmonicResonances(
      sampleRate,
      0.15,
      [
        [1310, 0.03, 1],
        [2460, 0.024, 0.8],
        [3920, 0.016, 0.6],
        [5640, 0.01, 0.45],
        [7900, 0.006, 0.3],
      ],
      random,
    ),
    lockTime,
    0.36,
    sampleRate,
  );
  mixAt(
    buffer,
    createInharmonicResonances(
      sampleRate,
      0.3,
      [
        [722, 0.075, 1],
        [1451, 0.05, 0.35],
      ],
      random,
    ),
    lockTime + 0.002,
    0.1,
    sampleRate,
  );
  return softClipTanh(buffer, 1.3);
}

// ============================================================================
// 脚步、身体与移动
// ============================================================================

/** 弹壳落地后的多次弹跳。 */
function createShellBounce(sampleRate, random, variant) {
  const buffer = createBuffer(0.55, sampleRate);
  const pitch = [1, 1.09, 0.93][variant % 3];
  let offset = 0;
  let gain = 1;
  const bounceCount = 2 + (variant !== 1 ? 1 : 0);
  for (let bounce = 0; bounce < bounceCount; bounce++) {
    const bouncePitch = pitch * randomRange(random, 0.96, 1.05);
    mixAt(
      buffer,
      createInharmonicResonances(
        sampleRate,
        0.22,
        [
          [4180 * bouncePitch, randomRange(random, 0.03, 0.055), 1],
          [6830 * bouncePitch, 0.03, 0.7],
          [9760 * bouncePitch, 0.02, 0.5],
          [11900 * bouncePitch, 0.012, 0.3],
          [2470 * bouncePitch, 0.012, 0.3],
        ],
        random,
      ),
      offset,
      gain * 0.5,
      sampleRate,
    );
    mixAt(
      buffer,
      createFilteredNoiseBurst(sampleRate, random, 0.004, 8e-4, { highpass: 3500 }),
      offset,
      gain * 0.5,
      sampleRate,
    );
    offset += randomRange(random, 0.085, 0.15) * (bounce ? 0.75 : 1);
    gain *= randomRange(random, 0.45, 0.62);
  }
  return buffer;
}

/** 混凝土脚步：低频撞击、沙粒与高频细碎声。 */
function createConcreteStep(sampleRate, random, variant) {
  const buffer = createBuffer(0.3, sampleRate);
  const pitch = [1, 1.07, 0.94, 1.03][variant & 3];
  mixAt(
    buffer,
    createPitchSweepTone(sampleRate, 0.06, 112 * pitch, 58 * pitch, 0.018, 0.02, 0.002),
    0,
    0.75,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.06, 0.016, { lowpass: 720 * pitch }),
    0,
    0.9,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.1, 0.028, {
      bandpass: 2500 * pitch,
      q: 0.7,
      attack: 0.004,
    }),
    0.012,
    0.22,
    sampleRate,
  );
  const grit = createFilteredNoiseBurst(sampleRate, random, 0.2, 0.05, {
    highpass: 3800,
    attack: 0.01,
  });
  let grainGain = 1;
  for (let i = 0; i < grit.length; i++) {
    if (i % 70 === 0) grainGain = 0.3 + random() * 0.7;
    grit[i] *= grainGain;
  }
  mixAt(buffer, grit, 0.02, 0.16, sampleRate);
  return buffer;
}

/** 踩水：带通扫频的水花、气泡与低频落地。 */
function createWaterSplash(sampleRate, random, duration, scale) {
  const buffer = createBuffer(duration, sampleRate);
  const splash = createWhiteNoise(duration * 0.9, sampleRate, random);
  applyTimeVaryingBiquad(
    splash,
    "bp",
    createExponentialFrequencyRamp(1500, 520),
    0.8,
    sampleRate,
  );
  mixAt(
    buffer,
    applyGainEnvelope(splash, sampleRate, createPluckEnvelope(0.085 * scale, 0.007)),
    0,
    0.9,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, duration * 0.8, 0.07 * scale, {
      highpass: 3e3,
      attack: 0.012,
    }),
    0.01,
    0.25,
    sampleRate,
  );
  const bubbleCount = Math.round(5 * scale);
  for (let bubble = 0; bubble < bubbleCount; bubble++) {
    const frequency = randomRange(random, 500, 1700);
    mixAt(
      buffer,
      createSweptChirp(
        sampleRate,
        randomRange(random, 0.008, 0.02),
        frequency,
        frequency * randomRange(random, 1.3, 1.9),
      ),
      randomRange(random, 0.03, duration * 0.6),
      randomRange(random, 0.1, 0.3),
      sampleRate,
    );
  }
  return buffer;
}

/** 涉水脚步。 */
function createWaterStep(sampleRate, random, variant) {
  const buffer = createWaterSplash(sampleRate, random, 0.46, 1 + variant * 0.08);
  mixAt(
    buffer,
    createPitchSweepTone(sampleRate, 0.06, 100, 55, 0.02, 0.02, 0.002),
    0,
    0.5,
    sampleRate,
  );
  return buffer;
}

/** 金属脚步：短促敲击、低频共鸣与金属余响。 */
function createMetalStep(sampleRate, random, variant) {
  const buffer = createBuffer(0.38, sampleRate);
  const pitch = [1, 1.08, 0.92][variant % 3];
  mixAt(
    buffer,
    createPitchSweepTone(sampleRate, 0.06, 120, 62, 0.018, 0.02, 0.002),
    0,
    0.6,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.04, 0.008, { lowpass: 2400 }),
    0,
    0.6,
    sampleRate,
  );
  mixAt(
    buffer,
    createInharmonicResonances(
      sampleRate,
      0.36,
      [
        [178 * pitch, 0.09, 1],
        [412 * pitch, 0.075, 0.8],
        [733 * pitch, 0.06, 0.55],
        [1214 * pitch, 0.045, 0.4],
        [1958 * pitch, 0.03, 0.3],
        [3130 * pitch, 0.016, 0.18],
      ],
      random,
    ),
    0.001,
    0.3,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.08, 0.02, {
      bandpass: 3e3,
      q: 0.8,
      attack: 0.003,
    }),
    0.01,
    0.1,
    sampleRate,
  );
  return buffer;
}

/** 落地：低频冲击、沙粒与三段金属颤动。 */
function createLand(sampleRate, random) {
  const buffer = createBuffer(0.45, sampleRate);
  mixAt(
    buffer,
    createPitchSweepTone(sampleRate, 0.14, 124, 44, 0.03, 0.045, 0.002),
    0,
    1,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.14, 0.035, { lowpass: 520 }),
    0,
    1,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.2, 0.06, {
      bandpass: 1500,
      q: 0.7,
      attack: 0.01,
    }),
    0.01,
    0.16,
    sampleRate,
  );
  for (const offset of [0.022, 0.05, 0.088])
    mixAt(
      buffer,
      createFilteredNoiseBurst(sampleRate, random, 0.012, 0.003, {
        bandpass: randomRange(random, 2200, 4200),
        q: 2,
      }),
      offset,
      randomRange(random, 0.1, 0.22),
      sampleRate,
    );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.2, 0.05, {
      highpass: 3500,
      attack: 0.01,
    }),
    0.015,
    0.1,
    sampleRate,
  );
  return softClipTanh(buffer, 1.2);
}

/** 起跳：衣料摩擦与短促蹬地。 */
function createJump(sampleRate, random) {
  const buffer = createBuffer(0.26, sampleRate);
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.2, 0.05, {
      bandpass: 900,
      q: 0.7,
      attack: 0.02,
    }),
    0,
    0.6,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.1, 0.025, {
      bandpass: 2600,
      q: 0.8,
      attack: 0.004,
    }),
    0.005,
    0.35,
    sampleRate,
  );
  mixAt(buffer, createPitchSweepTone(sampleRate, 0.05, 95, 60, 0.02, 0.018, 0.003), 0, 0.4, sampleRate);
  return buffer;
}

/** 受伤：低频闷响、气声与高频刺痛。 */
function createHurt(sampleRate, random) {
  const buffer = createBuffer(0.5, sampleRate);
  mixAt(buffer, createPitchSweepTone(sampleRate, 0.25, 92, 38, 0.04, 0.06, 0.0015), 0, 1.1, sampleRate);
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.2, 0.04, { lowpass: 320 }),
    0,
    1.2,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.06, 0.01, { bandpass: 820, q: 1 }),
    0,
    0.55,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.03, 0.004, { highpass: 1800, lowpass: 5e3 }),
    0,
    0.2,
    sampleRate,
  );
  return softClipTanh(buffer, 1.6);
}

/** 耳鸣：高频持续音。 */
function createEarRing(sampleRate) {
  const buffer = createBuffer(2.4, sampleRate);
  for (let i = 0; i < buffer.length; i++) {
    const time = i / sampleRate;
    buffer[i] =
      (Math.sin(TWO_PI * 3150 * time) +
        0.7 * Math.sin(TWO_PI * 4013 * time + 1) +
        0.35 * Math.sin(TWO_PI * 5310 * time + 2)) *
      (1 - Math.exp(-time / 0.12)) *
      Math.exp(-time / 0.55);
  }
  return buffer;
}

// ============================================================================
// 撞击、弹着与流弹
// ============================================================================

/** 金属撞击：高频金属声与谐波余响。 */
function createMetalImpact(sampleRate, random, variant) {
  const buffer = createBuffer(0.5, sampleRate);
  const pitch = [640, 880, 745][variant % 3] * randomRange(random, 0.97, 1.03);
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.015, 0.003, { highpass: 1500 }),
    0,
    1,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.04, 0.008, { lowpass: 1800 }),
    0,
    0.6,
    sampleRate,
  );
  mixAt(
    buffer,
    createInharmonicResonances(
      sampleRate,
      0.48,
      [1, 1.58, 2.24, 2.92, 3.71, 4.93, 6.31, 8.1].map((partial, index) => [
        pitch * partial,
        0.13 / (1 + index * 0.55),
        1 / (1 + index * 0.5),
      ]),
      random,
    ),
    5e-4,
    0.42,
    sampleRate,
  );
  return buffer;
}

/** 混凝土撞击：低频闷响、碎屑与高频粉尘。 */
function createConcreteImpact(sampleRate, random, variant) {
  const buffer = createBuffer(0.36, sampleRate);
  const pitch = [1, 1.1, 0.9][variant % 3];
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.06, 0.013, { lowpass: 950 * pitch }),
    0,
    1.1,
    sampleRate,
  );
  mixAt(
    buffer,
    createPitchSweepTone(sampleRate, 0.05, 150 * pitch, 70, 0.012, 0.016),
    0,
    0.6,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.012, 0.002, { highpass: 2e3 }),
    0,
    0.6,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.12, 0.024, { bandpass: 3500 * pitch, q: 0.7 }),
    0.003,
    0.3,
    sampleRate,
  );
  mixAt(
    buffer,
    createCrackleBurst(sampleRate, random, 0.34, 16, {
      from: 0.03,
      fall: 1.8,
      highpass: 1800,
      amplitudeFalloff: 0.1,
    }),
    0,
    0.35,
    sampleRate,
  );
  return buffer;
}

/** 木质撞击：中频共鸣与短促碎裂。 */
function createWoodImpact(sampleRate, random, variant) {
  const buffer = createBuffer(0.26, sampleRate);
  const pitch = variant ? 1.14 : 1;
  mixAt(
    buffer,
    createInharmonicResonances(
      sampleRate,
      0.2,
      [
        [238 * pitch, 0.03, 1],
        [512 * pitch, 0.022, 0.8],
        [893 * pitch, 0.016, 0.6],
        [1410 * pitch, 0.01, 0.4],
      ],
      random,
    ),
    0,
    0.6,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.03, 0.006, { lowpass: 2100 }),
    0,
    0.8,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.01, 0.002, { highpass: 3e3 }),
    0,
    0.5,
    sampleRate,
  );
  mixAt(
    buffer,
    createCrackleBurst(sampleRate, random, 0.2, 6, {
      from: 0.01,
      fall: 2,
      bandpass: 2600,
      q: 1.5,
    }),
    0,
    0.3,
    sampleRate,
  );
  return buffer;
}

/** 水面撞击：水花加一声短促气泡哨音。 */
function createWaterImpact(sampleRate, random, variant) {
  const buffer = createWaterSplash(sampleRate, random, 0.5, 0.8 + variant * 0.2);
  mixAt(buffer, createSweptChirp(sampleRate, 0.035, 420, 1150), 0, 0.5, sampleRate);
  return buffer;
}

/** 命中敌人：高频冲击、低频共鸣与体液 / 装甲细节。 */
function createEnemyImpact(sampleRate, random, variant) {
  const buffer = createBuffer(0.3, sampleRate);
  const pitch = [1, 1.12, 0.9][variant % 3];
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.03, 0.007, { highpass: 4e3 }),
    0,
    0.9,
    sampleRate,
  );
  mixAt(
    buffer,
    createInharmonicResonances(
      sampleRate,
      0.12,
      [
        [2920 * pitch, 0.022, 1],
        [4730 * pitch, 0.018, 0.8],
        [7310 * pitch, 0.012, 0.6],
        [1180 * pitch, 0.03, 0.5],
      ],
      random,
    ),
    0,
    0.4,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.05, 0.012, { bandpass: 320 * pitch, q: 1.5 }),
    0,
    0.9,
    sampleRate,
  );
  const pulse = createWhiteNoise(0.06, sampleRate, random);
  applyBiquad(pulse, "bp", 2400, 1, sampleRate);
  for (let i = 0; i < pulse.length; i++) {
    const time = i / sampleRate;
    pulse[i] *= (Math.sin(TWO_PI * 118 * time) > 0.2 ? 1 : 0.1) * Math.exp(-time / 0.02);
  }
  mixAt(buffer, pulse, 0.004, 0.5, sampleRate);
  mixAt(
    buffer,
    createCrackleBurst(sampleRate, random, 0.28, 10, {
      from: 0.02,
      fall: 1.6,
      highpass: 5e3,
      amplitudeFalloff: 0.08,
    }),
    0,
    0.3,
    sampleRate,
  );
  return buffer;
}

/** 玻璃碎裂：高频碎片与随机飞溅。 */
function createGlassImpact(sampleRate, random) {
  const buffer = createBuffer(0.45, sampleRate);
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.01, 0.002, { highpass: 2500 }),
    0,
    1,
    sampleRate,
  );
  for (let shard = 0; shard < 9; shard++) {
    const frequency = randomRange(random, 3200, 9500);
    mixAt(
      buffer,
      createInharmonicResonances(
        sampleRate,
        0.1,
        [
          [frequency, randomRange(random, 0.01, 0.03), 1],
          [frequency * 1.47, 0.01, 0.5],
        ],
        random,
      ),
      Math.pow(random(), 2) * 0.3,
      randomRange(random, 0.1, 0.35),
      sampleRate,
    );
  }
  return buffer;
}

/** 子弹擦身而过的呼啸。 */
function createBulletWhiz(sampleRate, random, variant) {
  const buffer = createBuffer(0.3, sampleRate);
  const noise = createWhiteNoise(0.28, sampleRate, random);
  const topFrequency = [5200, 4300, 6100][variant % 3];
  const bottomFrequency = [1300, 1e3, 1700][variant % 3];
  applyTimeVaryingBiquad(
    noise,
    "bp",
    createExponentialFrequencyRamp(topFrequency, bottomFrequency, 0.8),
    3.5,
    sampleRate,
  );
  for (let i = 0; i < noise.length; i++) {
    const time = i / sampleRate;
    const bell = (time - 0.05) / (time < 0.05 ? 0.018 : 0.05);
    noise[i] *= Math.exp(-bell * bell);
  }
  mixAt(buffer, noise, 0, 1, sampleRate);
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.006, 8e-4, { highpass: 3e3 }),
    0.048,
    0.25,
    sampleRate,
  );
  const tail = createSweptChirp(sampleRate, 0.2, topFrequency * 0.5, bottomFrequency * 0.6);
  mixAt(buffer, tail, 0, 0.03, sampleRate);
  return buffer;
}

/** 跳弹：带多普勒感的滑动哨音。 */
function createRicochet(sampleRate, random, variant) {
  const buffer = createBuffer(0.75, sampleRate);
  const topFrequency = [3300, 2700, 3900][variant % 3];
  const bottomFrequency = [820, 1100, 700][variant % 3];
  let phase = 0;
  const noise = createWhiteNoise(0.75, sampleRate, random);
  for (let i = 0; i < buffer.length; i++) {
    const time = i / sampleRate;
    const frequency = bottomFrequency + (topFrequency - bottomFrequency) * Math.exp(-time / 0.16);
    const vibrato = 1 + 0.035 * Math.sin(TWO_PI * (18 + 30 * time) * time);
    phase += (TWO_PI * frequency * vibrato) / sampleRate;
    buffer[i] =
      (Math.sin(phase) + 0.3 * Math.sin(2 * phase)) *
      (1 - Math.exp(-time / 0.004)) *
      Math.exp(-time / 0.19);
  }
  applyTimeVaryingBiquad(
    noise,
    "bp",
    (progress) => bottomFrequency + (topFrequency - bottomFrequency) * Math.exp((-progress * 0.75) / 0.16),
    6,
    sampleRate,
  );
  mixAt(buffer, applyGainEnvelope(noise, sampleRate, createPluckEnvelope(0.15, 0.003)), 0, 1.6, sampleRate);
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.01, 0.002, { highpass: 2500 }),
    0,
    0.7,
    sampleRate,
  );
  return buffer;
}

// ============================================================================
// 敌人与战斗反馈
// ============================================================================

/** 鸥形敌人开火：机械尖啸与脉冲气流。 */
function createGullFire(sampleRate, random, variant) {
  const buffer = createBuffer(0.3, sampleRate);
  const pitchShift = variant ? 1.07 : 1;
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.008, 0.0012, { highpass: 3200 }),
    0,
    1.1,
    sampleRate,
  );

  const pulse = createBuffer(0.12, sampleRate);
  let phase = 0;
  for (let i = 0; i < pulse.length; i++) {
    const time = i / sampleRate;
    const frequency = (380 + 620 * Math.exp(-time / 0.018)) * pitchShift;
    phase += frequency / sampleRate;
    const saw = 2 * (phase - Math.floor(phase)) - 1;
    pulse[i] =
      (saw + 0.5 * Math.sign(Math.sin(TWO_PI * phase * 2.02))) * Math.exp(-time / 0.024);
  }
  applyBiquad(pulse, "bp", 1500 * pitchShift, 0.9, sampleRate);
  mixAt(buffer, pulse, 0, 1.5, sampleRate);

  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.08, 0.014, {
      bandpass: 2400 * pitchShift,
      q: 1.4,
    }),
    0,
    0.7,
    sampleRate,
  );
  mixAt(buffer, createPitchSweepTone(sampleRate, 0.05, 240, 120, 0.012, 0.014), 0, 0.5, sampleRate);
  mixAt(
    buffer,
    createInharmonicResonances(
      sampleRate,
      0.05,
      [
        [3400 * pitchShift, 0.006, 1],
        [5200, 0.005, 0.6],
        [1900, 0.008, 0.5],
      ],
      random,
    ),
    0.021,
    0.2,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.15, 0.04, { highpass: 6e3 }),
    0.002,
    0.1,
    sampleRate,
  );
  return softClipTanh(scaleBuffer(buffer, 0.6), 1.6);
}

/** 犬形敌人开火：低频咆哮、气流与金属机件声。 */
function createHoundFire(sampleRate, random, variant) {
  const buffer = createBuffer(0.48, sampleRate);
  const pitchShift = variant ? 0.94 : 1;
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.012, 0.002, { highpass: 1500, lowpass: 6e3 }),
    0,
    0.7,
    sampleRate,
  );
  mixAt(
    buffer,
    createPitchSweepTone(sampleRate, 0.3, 112 * pitchShift, 37 * pitchShift, 0.035, 0.07),
    0,
    1.4,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.3, 0.045, { highpass: 90, lowpass: 900 * pitchShift }),
    0,
    1.2,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.12, 0.024, { bandpass: 420 * pitchShift, q: 1.6 }),
    0,
    1.2,
    sampleRate,
  );
  mixAt(
    buffer,
    createInharmonicResonances(
      sampleRate,
      0.12,
      [
        [310 * pitchShift, 0.03, 1],
        [642 * pitchShift, 0.022, 0.7],
        [985 * pitchShift, 0.016, 0.5],
        [2200, 0.006, 0.3],
      ],
      random,
    ),
    0.055,
    0.3,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.02, 0.004, { bandpass: 1800, q: 1 }),
    0.055,
    0.25,
    sampleRate,
  );
  return softClipTanh(scaleBuffer(buffer, 0.42), 1.8);
}

/** 犬形敌人脚步：低频踏板与金属关节。 */
function createHoundStep(sampleRate, random, variant) {
  const buffer = createBuffer(0.42, sampleRate);
  const pitch = [1, 1.07, 0.93][variant % 3];
  mixAt(buffer, createSweptChirp(sampleRate, 0.035, 920 * pitch, 610 * pitch), 0, 0.06, sampleRate);
  const offset = 0.03;
  mixAt(
    buffer,
    createPitchSweepTone(sampleRate, 0.2, 84 * pitch, 41, 0.03, 0.05, 0.002),
    offset,
    1.1,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.12, 0.03, { lowpass: 360 }),
    offset,
    1.1,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.03, 0.006, { lowpass: 2600, highpass: 500 }),
    offset,
    0.4,
    sampleRate,
  );
  mixAt(
    buffer,
    createInharmonicResonances(
      sampleRate,
      0.12,
      [
        [522 * pitch, 0.026, 1],
        [1133 * pitch, 0.02, 0.7],
        [1871 * pitch, 0.014, 0.5],
        [3040 * pitch, 0.008, 0.3],
      ],
      random,
    ),
    offset,
    0.2,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.14, 0.04, { highpass: 3e3, attack: 0.006 }),
    offset + 0.01,
    0.06,
    sampleRate,
  );
  return softClipTanh(buffer, 1.5);
}

/** 鸥形敌人死亡：机械鸣叫衰减与残骸散落。 */
function createGullDie(sampleRate, random) {
  const buffer = createBuffer(1.5, sampleRate);
  const phases = [0, 0, 0, 0];
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.02, 0.004, { highpass: 2500 }),
    0,
    0.9,
    sampleRate,
  );
  const partialFrequencies = [184, 207, 233, 258];
  for (let i = 0; i < Math.round(1.1 * sampleRate); i++) {
    const time = i / sampleRate;
    const pitch = Math.pow(0.16, time / 1) * (1 + 0.06 * Math.sin(TWO_PI * (9 - 5 * time) * time));
    let sample = 0;
    for (let partial = 0; partial < 4; partial++) {
      phases[partial] += (TWO_PI * partialFrequencies[partial] * pitch) / sampleRate;
      sample +=
        Math.sin(phases[partial]) +
        0.5 * Math.sin(2 * phases[partial]) +
        0.3 * Math.sin(3 * phases[partial]);
    }
    const tremolo = 0.6 + 0.4 * Math.sign(Math.sin(TWO_PI * (26 - 16 * time) * time));
    buffer[i] +=
      sample * 0.16 * tremolo * Math.exp(-time / 0.55) * (1 - Math.exp(-time / 0.01));
  }
  const debris = createWhiteNoise(1, sampleRate, random);
  applyTimeVaryingBiquad(debris, "bp", createExponentialFrequencyRamp(3200, 500), 1, sampleRate);
  mixAt(
    buffer,
    applyGainEnvelope(debris, sampleRate, createPluckEnvelope(0.35, 0.01)),
    0,
    0.3,
    sampleRate,
  );
  const impactTime = 0.72;
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.2, 0.035, { lowpass: 3e3 }),
    impactTime,
    1,
    sampleRate,
  );
  mixAt(
    buffer,
    createPitchSweepTone(sampleRate, 0.12, 130, 55, 0.02, 0.035),
    impactTime,
    0.8,
    sampleRate,
  );
  mixAt(
    buffer,
    createInharmonicResonances(
      sampleRate,
      0.4,
      [
        [705, 0.07, 1],
        [1490, 0.05, 0.7],
        [2610, 0.035, 0.5],
        [4020, 0.02, 0.3],
      ],
      random,
    ),
    impactTime,
    0.28,
    sampleRate,
  );
  mixAt(
    buffer,
    createCrackleBurst(sampleRate, random, 0.7, 26, {
      from: 0.02,
      fall: 1.7,
      highpass: 1500,
      amplitudeFalloff: 0.2,
      maxLength: 0.008,
    }),
    impactTime,
    0.5,
    sampleRate,
  );
  mixAt(
    buffer,
    createInharmonicResonances(
      sampleRate,
      0.2,
      [
        [1900, 0.03, 1],
        [3350, 0.02, 0.6],
      ],
      random,
    ),
    impactTime + 0.19,
    0.14,
    sampleRate,
  );
  return softClipTanh(buffer, 1.4);
}

/** 犬形敌人死亡：伺服降速、机体撞击与金属散落。 */
function createHoundDie(sampleRate, random) {
  const buffer = createBuffer(1.9, sampleRate);
  let phase = 0;
  let subPhase = 0;
  const motor = createBuffer(1.3, sampleRate);
  for (let i = 0; i < motor.length; i++) {
    const time = i / sampleRate;
    const frequency = 30 + 112 * Math.pow(1 - time / 1.3, 1.6);
    phase += frequency / sampleRate;
    subPhase += (180 + 1050 * Math.exp(-time / 0.3)) / sampleRate;
    motor[i] =
      (2 * (phase - Math.floor(phase)) - 1) *
        (1 - Math.exp(-time / 0.02)) *
        Math.pow(1 - time / 1.3, 0.7) +
      Math.sin(TWO_PI * subPhase) * 0.25 * Math.exp(-time / 0.4);
  }
  applyTimeVaryingBiquad(motor, "lp", createExponentialFrequencyRamp(1100, 160), 2.5, sampleRate);
  mixAt(buffer, motor, 0, 0.55, sampleRate);
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.03, 0.006, { highpass: 2e3 }),
    0,
    0.5,
    sampleRate,
  );

  for (const [time, gain, pitch] of [
    [0.62, 1, 1],
    [0.84, 0.75, 1.22],
    [0.98, 0.5, 0.86],
    [1.17, 0.42, 1.4],
    [1.33, 0.22, 1.1],
  ]) {
    mixAt(
      buffer,
      createPitchSweepTone(sampleRate, 0.1, 105 * pitch, 48, 0.02, 0.035),
      time,
      gain * 0.9,
      sampleRate,
    );
    mixAt(
      buffer,
      createFilteredNoiseBurst(sampleRate, random, 0.08, 0.016, { lowpass: 2400 }),
      time,
      gain * 0.8,
      sampleRate,
    );
    mixAt(
      buffer,
      createInharmonicResonances(
        sampleRate,
        0.3,
        [
          [388 * pitch, 0.07, 1],
          [861 * pitch, 0.05, 0.7],
          [1540 * pitch, 0.035, 0.5],
          [2750 * pitch, 0.02, 0.35],
        ],
        random,
      ),
      time,
      gain * 0.3,
      sampleRate,
    );
  }

  mixAt(
    buffer,
    createCrackleBurst(sampleRate, random, 1, 22, {
      from: 0,
      fall: 1.2,
      highpass: 1800,
      amplitudeFalloff: 0.4,
      maxLength: 0.007,
    }),
    0.62,
    0.3,
    sampleRate,
  );
  return softClipTanh(scaleBuffer(buffer, 0.55), 1.5);
}

/** 敌人警戒：双音喇叭加金属失真。 */
function createAlert(sampleRate, random, variant) {
  const buffer = createBuffer(0.52, sampleRate);
  const frequency = variant ? 622 : 1320;
  const secondFrequency = frequency * 1.4142;
  let phase = 0;
  const addTone = (startTime, duration, toneFrequency, frequencyRise) => {
    const length = Math.round(duration * sampleRate);
    const offset = Math.round(startTime * sampleRate);
    for (let i = 0; i < length; i++) {
      const progress = i / length;
      const time = i / sampleRate;
      phase += (TWO_PI * toneFrequency * (1 + frequencyRise * progress)) / sampleRate;
      const value = Math.sin(phase + 1.6 * Math.sin(phase * 0.25) + 0.4 * Math.sin(TWO_PI * 71 * time));
      buffer[offset + i] +=
        Math.tanh(value * 2.2) * Math.min(1, i / (0.004 * sampleRate), (length - i) / (0.012 * sampleRate));
    }
  };
  addTone(0, 0.09, frequency, 0);
  addTone(0.12, 0.17, secondFrequency, -0.05);
  if (variant) addTone(0.3, 0.2, frequency * 0.5, 0.5);
  applyBiquad(buffer, "bp", variant ? 1100 : 2100, 0.6, sampleRate);
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.4, 0.2, { highpass: 4e3, attack: 0.02 }),
    0,
    0.03,
    sampleRate,
  );
  return buffer;
}

/** 敌人攻击预警：上滑锯齿与共振峰。 */
function createTelegraph(sampleRate, random, variant) {
  const buffer = createBuffer(0.6, sampleRate);
  const length = buffer.length;
  const split = 0.55;
  let phase = 0;
  let secondPhase = 0;
  for (let i = 0; i < length; i++) {
    const time = i / sampleRate;
    const ramp = Math.min(1, time / split);
    const envelope = Math.pow(ramp, 1.4) * (time < split ? 1 : Math.exp(-(time - split) / 0.008));
    if (variant) {
      phase += (170 + 380 * ramp * ramp) / sampleRate;
      secondPhase += (680 + 900 * ramp) / sampleRate;
      const saw = 2 * (phase - Math.floor(phase)) - 1;
      buffer[i] =
        (saw * (0.7 + 0.3 * Math.sin(TWO_PI * 38 * time)) + 0.35 * Math.sin(TWO_PI * secondPhase)) *
        envelope;
    } else {
      phase += (620 + 1900 * ramp * ramp * ramp) / sampleRate;
      secondPhase += ((1240 + 3800 * ramp * ramp * ramp) * 1.003) / sampleRate;
      buffer[i] =
        (Math.sin(TWO_PI * phase) +
          0.4 * Math.sin(TWO_PI * secondPhase) +
          0.25 * Math.sign(Math.sin(TWO_PI * phase * 0.5))) *
        envelope *
        (0.8 + 0.2 * Math.sin(TWO_PI * (20 + 60 * ramp) * time));
    }
  }
  applyBiquad(buffer, "lp", variant ? 2600 : 7e3, 0.7, sampleRate);
  applyBiquad(buffer, "hp", variant ? 120 : 400, 0.7, sampleRate);

  const popCount = variant ? 7 : 5;
  for (let pop = 0; pop < popCount; pop++) {
    const offset = split * Math.sqrt(pop / popCount);
    mixAt(
      buffer,
      createInharmonicResonances(
        sampleRate,
        0.03,
        [
          [variant ? 1500 : 3800, 0.004, 1],
          [variant ? 2600 : 6100, 0.003, 0.6],
        ],
        random,
      ),
      offset,
      0.12 + (0.2 * pop) / popCount,
      sampleRate,
    );
  }
  return buffer;
}

/** 爆炸：低频冲击、碎片与长尾噪声。 */
function createExplosion(sampleRate, random, variant) {
  const buffer = createBuffer(3, sampleRate);
  const pitchShift = variant ? 0.9 : 1;
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.03, 0.006, { highpass: 1500 }),
    0,
    1.8,
    sampleRate,
  );
  mixAt(
    buffer,
    createPitchSweepTone(sampleRate, 1.6, 96 * pitchShift, 27, 0.16, 0.36, 0.001),
    0,
    0.85,
    sampleRate,
  );
  const rumble = createWhiteNoise(1.6, sampleRate, random);
  applyTimeVaryingBiquad(
    rumble,
    "lp",
    createExponentialFrequencyRamp(2800, 260, 0.5),
    0.7,
    sampleRate,
  );
  mixAt(
    buffer,
    applyGainEnvelope(rumble, sampleRate, createPluckEnvelope(0.26, 0.002)),
    0,
    3.2,
    sampleRate,
  );
  const sub = createWhiteNoise(2.6, sampleRate, random);
  applyBiquad(sub, "lp", 120, 0.7, sampleRate);
  mixAt(buffer, applyGainEnvelope(sub, sampleRate, createPluckEnvelope(0.7, 0.03)), 0, 2.2, sampleRate);
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.5, 0.09, { bandpass: 520 * pitchShift, q: 1.2 }),
    0,
    1.3,
    sampleRate,
  );
  mixAt(
    buffer,
    createCrackleBurst(sampleRate, random, 2.5, 120, {
      from: 0.25,
      fall: 1.5,
      highpass: 1500,
      lowpass: 9e3,
      amplitudeFalloff: 0.8,
      maxLength: 0.01,
    }),
    0,
    0.5,
    sampleRate,
  );
  for (let shard = 0; shard < 7; shard++) {
    const frequency = randomRange(random, 900, 3600);
    mixAt(
      buffer,
      createInharmonicResonances(
        sampleRate,
        0.2,
        [
          [frequency, randomRange(random, 0.02, 0.06), 1],
          [frequency * 1.61, 0.02, 0.5],
        ],
        random,
      ),
      randomRange(random, 0.4, 1.9),
      randomRange(random, 0.03, 0.09),
      sampleRate,
    );
  }
  return softClipTanh(scaleBuffer(buffer, 0.36), 1.7);
}

/** 中继器被切断：电流爆裂、机械断电与低频下坠。 */
function createRelayCut(sampleRate, random) {
  const buffer = createBuffer(1.7, sampleRate);
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.01, 0.002, { highpass: 2500 }),
    0,
    1,
    sampleRate,
  );

  const staticNoise = createWhiteNoise(0.5, sampleRate, random);
  applyBiquad(staticNoise, "bp", 3e3, 0.8, sampleRate);
  let gate = 1;
  for (let i = 0; i < staticNoise.length; i++) {
    const time = i / sampleRate;
    if (i % 220 === 0) gate = random() < 0.55 + 0.4 * (1 - time / 0.5) ? 1 : 0;
    staticNoise[i] =
      (staticNoise[i] * (Math.sin(TWO_PI * 100 * time) > -0.2 ? 1 : 0.15) +
        0.35 * Math.sign(Math.sin(TWO_PI * 100 * time)) * (random() - 0.3)) *
      gate *
      Math.exp(-time / 0.3);
  }
  mixAt(buffer, staticNoise, 0.005, 0.8, sampleRate);

  const powerDown = createBuffer(1.25, sampleRate);
  let phase = 0;
  let secondPhase = 0;
  for (let i = 0; i < powerDown.length; i++) {
    const time = i / sampleRate;
    const frequency = Math.pow(0.22, time / 1.2);
    phase += (TWO_PI * 100 * frequency) / sampleRate;
    secondPhase += (TWO_PI * (150 + 1900 * Math.pow(1 - time / 1.25, 2.2))) / sampleRate;
    powerDown[i] =
      ((Math.sin(phase) +
        0.6 * Math.sin(2 * phase) +
        0.4 * Math.sin(3 * phase) +
        0.25 * Math.sin(5 * phase)) *
        0.5 +
        Math.sin(secondPhase) * 0.22) *
      Math.pow(1 - time / 1.25, 1.2) *
      (1 - Math.exp(-time / 0.03));
  }
  mixAt(buffer, powerDown, 0.4, 0.8, sampleRate);
  mixAt(
    buffer,
    createPitchSweepTone(sampleRate, 0.12, 140, 60, 0.03, 0.04),
    0.4,
    0.5,
    sampleRate,
  );
  return softClipTanh(buffer, 1.3);
}

// ============================================================================
// 环境与场景音效
// ============================================================================

/** 雷声：低频滚动与多团随机轰鸣。 */
function* createThunder(sampleRate, random, interior) {
  const buffer = createBuffer(6.5, sampleRate);
  const noise = createWhiteNoise(6.4, sampleRate, random);
  yield;
  applyTimeVaryingBiquad(
    noise,
    "lp",
    createExponentialFrequencyRamp(interior ? 520 : 380, 70, 0.6),
    0.7,
    sampleRate,
  );
  yield;
  const rumbles = [];
  for (let i = 0; i < 9; i++)
    rumbles.push([
      randomRange(random, 0.05, 3.6),
      randomRange(random, 0.12, 0.5),
      randomRange(random, 0.4, 1),
    ]);
  for (let i = 0; i < noise.length; i++) {
    const time = i / sampleRate;
    let energy = 0;
    for (const [center, width, amplitude] of rumbles) {
      const distance = (time - center) / width;
      energy += amplitude * Math.exp(-distance * distance);
    }
    noise[i] *= (0.25 + energy) * Math.exp(-time / 1.9) * (1 - Math.exp(-time / 0.05));
  }
  mixAt(buffer, noise, 0, 1, sampleRate);
  yield;

  const low = createWhiteNoise(6, sampleRate, random);
  applyBiquad(low, "bp", 48, 1.2, sampleRate);
  mixAt(
    buffer,
    applyGainEnvelope(low, sampleRate, createPluckEnvelope(2, 0.2)),
    0.05,
    3,
    sampleRate,
  );
  if (interior)
    mixAt(
      buffer,
      createFilteredNoiseBurst(sampleRate, random, 0.3, 0.06, { highpass: 300, lowpass: 2500 }),
      0.02,
      0.25,
      sampleRate,
    );
  return buffer;
}

/** 雾笛：低音铜管与丰富的奇次谐波。 */
function createFoghorn(sampleRate) {
  const buffer = createBuffer(5, sampleRate);
  const length = buffer.length;
  for (let i = 0; i < length; i++) {
    const time = i / sampleRate;
    const detune = 0.0025 * Math.sin(TWO_PI * 4.3 * time);
    const envelope =
      Math.min(1, time / 0.45) *
      Math.min(1, (5 - time) / 1.5) *
      (time < 3.2 ? 1 : Math.exp(-(time - 3.2) / 0.7));
    let sample = 0;
    for (let harmonic = 1; harmonic <= 7; harmonic++)
      sample +=
        Math.sin(TWO_PI * 92.5 * harmonic * time * (1 + detune) + harmonic) *
        FOGHORN_HARMONICS[harmonic];
    for (let harmonic = 1; harmonic <= 4; harmonic++)
      sample += 0.45 * Math.sin(TWO_PI * 138.6 * harmonic * time + harmonic * 2) * FOGHORN_HARMONICS[harmonic];
    buffer[i] = sample * envelope;
  }
  applyBiquad(buffer, "lp", 520, 0.7, sampleRate);
  return buffer;
}

/** 海鸥叫声：多次上滑哨音。 */
function createGullCry(sampleRate, random, variant) {
  const buffer = createBuffer(1.4, sampleRate);
  const callCount = variant ? 3 : 4;
  let offset = 0.02;
  for (let call = 0; call < callCount; call++) {
    const duration = randomRange(random, 0.17, 0.26) * (variant ? 1.4 : 1);
    const length = Math.round(duration * sampleRate);
    const start = Math.round(offset * sampleRate);
    const baseFrequency = (variant ? 1250 : 1550) * (1 - call * 0.04);
    let phase = 0;
    for (let i = 0; i < length && start + i < buffer.length; i++) {
      const progress = i / length;
      const frequency =
        baseFrequency * (1 + 0.55 * Math.sin(Math.PI * Math.pow(progress, 0.6)) - 0.25 * progress);
      phase += (TWO_PI * frequency) / sampleRate;
      const modulation = 1 + 0.3 * Math.sin((TWO_PI * 63 * i) / sampleRate);
      buffer[start + i] +=
        (Math.sin(phase) + 0.6 * Math.sin(2 * phase + 0.5) + 0.35 * Math.sin(3 * phase) + 0.15 * Math.sin(4 * phase)) *
        modulation *
        Math.pow(Math.sin(Math.PI * progress), 0.7) *
        (1 - call * 0.14);
    }
    offset += duration + randomRange(random, 0.05, 0.12);
  }
  applyBiquad(buffer, "lp", 4200, 0.7, sampleRate);
  return buffer;
}

/** 缆绳拍打桅杆：金属撞击与绳索颤动。 */
function createHalyard(sampleRate, random, variant) {
  const buffer = createBuffer(1.1, sampleRate);
  const pitch = variant ? 1.19 : 1;
  let offset = 0.01;
  const count = variant ? 3 : 4;
  for (let hit = 0; hit < count; hit++) {
    mixAt(
      buffer,
      createInharmonicResonances(
        sampleRate,
        0.5,
        [
          [2310 * pitch, randomRange(random, 0.06, 0.13), 1],
          [3740 * pitch, 0.07, 0.7],
          [5910 * pitch, 0.04, 0.5],
          [8130 * pitch, 0.025, 0.3],
          [1012 * pitch, 0.03, 0.3],
        ],
        random,
      ),
      offset,
      randomRange(random, 0.35, 1),
      sampleRate,
    );
    mixAt(
      buffer,
      createFilteredNoiseBurst(sampleRate, random, 0.004, 0.001, { highpass: 3e3 }),
      offset,
      0.3,
      sampleRate,
    );
    offset += randomRange(random, 0.09, 0.26);
  }
  return buffer;
}

/** 集装箱被风撞击：低频箱体共鸣的三次回响。 */
function createContainerBang(sampleRate, random) {
  const buffer = createBuffer(2.8, sampleRate);
  const body = createBuffer(2.2, sampleRate);
  mixAt(
    body,
    createInharmonicResonances(
      sampleRate,
      2.2,
      [
        [47, 0.7, 1],
        [77, 0.55, 0.9],
        [121, 0.4, 0.7],
        [163, 0.3, 0.5],
        [214, 0.22, 0.4],
        [330, 0.12, 0.25],
      ],
      random,
    ),
    0,
    0.5,
    sampleRate,
  );
  mixAt(
    body,
    createFilteredNoiseBurst(sampleRate, random, 0.5, 0.11, { lowpass: 420 }),
    0,
    1,
    sampleRate,
  );
  mixAt(buffer, body, 0, 1, sampleRate);
  mixAt(buffer, body, 0.36, 0.3, sampleRate);
  mixAt(buffer, body, 0.61, 0.12, sampleRate);
  return buffer;
}

/** UI 点击：短促的木质 / 金属点按。 */
function createUiClick(sampleRate, random) {
  const buffer = createBuffer(0.09, sampleRate);
  mixAt(
    buffer,
    createInharmonicResonances(
      sampleRate,
      0.08,
      [
        [1820, 0.009, 1],
        [2730, 0.007, 0.6],
        [640, 0.012, 0.5],
      ],
      random,
    ),
    0,
    1,
    sampleRate,
  );
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.004, 0.001, { highpass: 2500 }),
    0,
    0.5,
    sampleRate,
  );
  return buffer;
}

/** UI 悬停：极轻的高频咔哒。 */
function createUiHover(sampleRate, random) {
  const buffer = createBuffer(0.06, sampleRate);
  mixAt(
    buffer,
    createInharmonicResonances(
      sampleRate,
      0.05,
      [
        [3200, 0.008, 1],
        [4800, 0.005, 0.3],
      ],
      random,
    ),
    0,
    1,
    sampleRate,
  );
  return buffer;
}

// ============================================================================
// 目标、叙事提示音与音乐短句
// ============================================================================

/** 单个目标完成：柔和钟声与低音脉冲。 */
function* createObjectiveSting(sampleRate, random) {
  const buffer = createBuffer(2.8, sampleRate);
  [57, 62, 65, 69].forEach((note, index) => {
    mixAt(buffer, createBellTone(sampleRate, midiToFrequency(note), 1.6), index * 0.15, 0.45 + index * 0.08, sampleRate);
    mixAt(buffer, createKick(sampleRate, midiToFrequency(note), 1), index * 0.15, 0.3, sampleRate);
  });
  mixAt(
    buffer,
    createPitchSweepTone(sampleRate, 0.8, 73.4, 36.7, 0.1, 0.25, 0.002),
    0.45,
    0.7,
    sampleRate,
  );
  for (const note of [50, 57, 62, 64]) {
    mixAt(buffer, createBrassNote(sampleRate, midiToFrequency(note), 2.2), 0.45, 0.14, sampleRate);
    yield;
  }
  return buffer;
}

/** 全部目标完成：铜管堆叠与高音钟声。 */
function* createObjectiveAllSting(sampleRate) {
  const buffer = createBuffer(4.2, sampleRate);
  mixAt(buffer, createPitchSweepTone(sampleRate, 1, 73.4, 36.7, 0.1, 0.3, 0.002), 0, 0.9, sampleRate);
  mixAt(buffer, createPitchSweepTone(sampleRate, 1, 73.4, 36.7, 0.1, 0.3, 0.002), 0.6, 0.7, sampleRate);
  for (const note of [50, 57, 62, 65]) {
    mixAt(buffer, createBrassNote(sampleRate, midiToFrequency(note), 1.5), 0, 0.16, sampleRate);
    yield;
  }
  for (const note of [48, 55, 60, 64]) {
    mixAt(buffer, createBrassNote(sampleRate, midiToFrequency(note), 1.4), 0.6, 0.16, sampleRate);
    yield;
  }
  for (const note of [50, 57, 62, 65, 69]) {
    mixAt(buffer, createBrassNote(sampleRate, midiToFrequency(note), 2.9), 1.2, 0.17, sampleRate);
    yield;
  }
  [62, 65, 69, 74].forEach((note, index) =>
    mixAt(buffer, createBellTone(sampleRate, midiToFrequency(note), 2), 1.2 + index * 0.15, 0.4, sampleRate),
  );
  return buffer;
}

/** 撤离成功：宽厚铜管与上行钟声。 */
function* createCompleteSting(sampleRate) {
  const buffer = createBuffer(6, sampleRate);
  mixAt(buffer, createPitchSweepTone(sampleRate, 1.4, 73.4, 36.7, 0.15, 0.4, 0.003), 0, 0.9, sampleRate);
  for (const [note, gain] of [
    [38, 1],
    [50, 0.8],
    [57, 0.7],
    [62, 0.7],
    [66, 0.7],
    [69, 0.5],
  ]) {
    mixAt(buffer, createBrassNote(sampleRate, midiToFrequency(note), 5.6), 0, 0.14 * gain, sampleRate);
    yield;
  }
  [62, 66, 69, 74, 78, 81].forEach((note, index) => {
    mixAt(buffer, createBellTone(sampleRate, midiToFrequency(note), 3), 0.3 + index * 0.3, 0.42, sampleRate);
    mixAt(buffer, createBellTone(sampleRate, midiToFrequency(note), 3), 0.75 + index * 0.3, 0.12, sampleRate);
  });
  return buffer;
}

/** 玩家死亡：失谐锯齿下沉与低频轰鸣。 */
function createDeathSting(sampleRate, random) {
  const buffer = createBuffer(3.8, sampleRate);
  const length = buffer.length;
  const phases = [0, 0, 0];
  for (let i = 0; i < length; i++) {
    const time = i / sampleRate;
    const pitchDrop = Math.pow(2, -1.1 * Math.pow(time / 3.8, 0.7));
    let sample = 0;
    [73.42, 110, 146.83].forEach((frequency, index) => {
      phases[index] += (frequency * pitchDrop * (1 + index * 0.002)) / sampleRate;
      phases[index] -= Math.floor(phases[index]);
      sample += (2 * phases[index] - 1) * (index === 1 ? 0.6 : 1);
    });
    buffer[i] = sample * 0.3 * Math.pow(1 - time / 3.8, 1.3) * (1 - Math.exp(-time / 0.01));
  }
  applyTimeVaryingBiquad(buffer, "lp", createExponentialFrequencyRamp(1500, 110, 0.7), 1.2, sampleRate);
  mixAt(buffer, createPitchSweepTone(sampleRate, 1.2, 82, 30, 0.12, 0.35, 0.002), 0, 1, sampleRate);
  mixAt(
    buffer,
    createFilteredNoiseBurst(sampleRate, random, 0.3, 0.06, { lowpass: 300 }),
    0,
    0.8,
    sampleRate,
  );
  return buffer;
}

// ============================================================================
// 循环环境声
// ============================================================================

/** 鸥形无人机旋翼：四叶拍频与宽带气流。 */
function* createGullRotor(sampleRate, random) {
  const length = sampleRate * 2;
  const buffer = new Float32Array(length);
  const blades = [
    [184, 2.5],
    [207.5, 3.5],
    [233, 2],
    [258.5, 4.5],
  ];
  for (const [frequency, modulationFrequency] of blades) {
    const bladeFrequency = quantize(frequency, 2);
    const bladeModulation = quantize(modulationFrequency, 2);
    const phaseOffset = random() * TWO_PI;
    const modulationPhase = random() * TWO_PI;
    for (let i = 0; i < length; i++) {
      const time = i / sampleRate;
      const phase = TWO_PI * bladeFrequency * time + phaseOffset;
      buffer[i] +=
        (Math.sin(phase) +
          0.5 * Math.sin(2 * phase + 1) +
          0.3 * Math.sin(3 * phase + 2) +
          0.16 * Math.sin(4 * phase) +
          0.08 * Math.sin(6 * phase)) *
        (0.72 + 0.28 * Math.sin(TWO_PI * bladeModulation * time + modulationPhase)) *
        0.25;
    }
    yield;
  }

  const airflow = createLoopedNoise(
    sampleRate,
    2,
    random,
    (noise) => {
      applyBiquad(noise, "hp", 1100, 0.7, sampleRate);
      applyBiquad(noise, "lp", 5200, 0.7, sampleRate);
    },
    0.25,
  );
  const wobble = quantize(46, 2);
  for (let i = 0; i < length; i++)
    buffer[i] += airflow[i] * (0.55 + 0.45 * Math.sin((TWO_PI * wobble * i) / sampleRate)) * 0.5;
  return buffer;
}

/** 犬形无人机伺服：低频嗡鸣与机件摩擦。 */
function createHoundServo(sampleRate, random) {
  const length = sampleRate * 2;
  const buffer = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const time = i / sampleRate;
    const vibrato = 1.1 * Math.sin(TWO_PI * 0.5 * time) + 0.5 * Math.sin(TWO_PI * 1.5 * time + 1);
    const phase = TWO_PI * 310 * time + vibrato;
    const amplitude = 0.7 + 0.3 * Math.sin(TWO_PI * 1.5 * time);
    let sample = (Math.sin(phase) + 0.45 * Math.sin(2 * phase + vibrato) + 0.2 * Math.sin(4 * phase + 0.5)) * 0.3 * amplitude;
    const lowPhase = TWO_PI * 62 * time;
    sample +=
      (Math.sin(lowPhase) +
        0.5 * Math.sin(2 * lowPhase) +
        0.33 * Math.sin(3 * lowPhase) +
        0.2 * Math.sin(5 * lowPhase)) *
      0.28;
    buffer[i] = sample;
  }
  const hiss = createLoopedNoise(
    sampleRate,
    2,
    random,
    (noise) => {
      applyBiquad(noise, "hp", 2800, 0.7, sampleRate);
      applyBiquad(noise, "lp", 7e3, 0.7, sampleRate);
    },
    0.25,
  );
  for (let i = 0; i < length; i++)
    buffer[i] += hiss[i] * 0.12 * (0.6 + 0.4 * Math.sin((TWO_PI * 1.5 * i) / sampleRate + 2));
  return buffer;
}

/** 中继器嗡鸣：电源谐波与高频电感声。 */
function createRelayHum(sampleRate, random) {
  const length = sampleRate * 2;
  const buffer = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const time = i / sampleRate;
    const phase = TWO_PI * 50 * time;
    buffer[i] =
      (Math.sin(phase) * 0.5 +
        Math.sin(2 * phase + 0.4) +
        0.5 * Math.sin(3 * phase + 1) +
        0.3 * Math.sin(4 * phase) +
        0.22 * Math.sin(6 * phase + 2) +
        0.12 * Math.sin(10 * phase)) *
        0.3 *
        (0.9 + 0.1 * Math.sin(TWO_PI * 0.5 * time)) +
      Math.sin(TWO_PI * 4100 * time) * 0.012 * (0.6 + 0.4 * Math.sin(TWO_PI * 1 * time)) +
      Math.sin(TWO_PI * 1250 * time + 0.6 * Math.sin(TWO_PI * 2 * time)) * 0.02;
  }
  const whistle = createLoopedNoise(
    sampleRate,
    2,
    random,
    (noise) => applyBiquad(noise, "bp", 2100, 1.2, sampleRate),
    0.25,
  );
  for (let i = 0; i < length; i++)
    buffer[i] += whistle[i] * 0.16 * Math.pow(0.5 + 0.5 * Math.sin((TWO_PI * 100 * i) / sampleRate), 3);
  return buffer;
}

/** 雨声：滤波白噪声、低频雨幕与随机水滴。 */
function* createRainLoop(sampleRate, random) {
  const makeChannel = function* (localRandom) {
    const hiss = createLoopedNoise(
      sampleRate,
      6,
      localRandom,
      (noise) => {
        applyBiquad(noise, "hp", 900, 0.6, sampleRate);
        applyBiquad(noise, "lp", 8500, 0.6, sampleRate);
      },
    );
    yield;
    const rumble = createLoopedNoise(
      sampleRate,
      6,
      localRandom,
      (noise) => applyBiquad(noise, "bp", 420, 0.5, sampleRate),
    );
    const length = hiss.length;
    const mixed = sumLayers(length, [hiss, 0.5], [rumble, 0.75]);
    const droplets = new Float32Array(length);
    for (let drop = 0; drop < 1020; drop++) {
      let index = Math.floor(localRandom() * length);
      const dropLength = Math.round(randomRange(localRandom, 6e-4, 0.003) * sampleRate);
      const amplitude = Math.pow(localRandom(), 3) * 1.6 + 0.15;
      for (let i = 0; i < dropLength; i++) {
        droplets[index] += (localRandom() * 2 - 1) * amplitude * Math.exp((-5 * i) / dropLength);
        if (++index >= length) index = 0;
      }
    }
    yield;
    applyTimeVaryingBiquad(droplets, "hp", () => 2200, 0.7, sampleRate, 2);
    yield;
    for (let drop = 0; drop < 30; drop++) {
      const frequency = randomRange(localRandom, 700, 2100);
      mixAtWrapped(
        droplets,
        createSweptChirp(
          sampleRate,
          randomRange(localRandom, 0.008, 0.02),
          frequency,
          frequency * 1.7,
        ),
        localRandom() * 6,
        randomRange(localRandom, 0.08, 0.3),
        sampleRate,
      );
    }
    for (let i = 0; i < length; i++) mixed[i] += droplets[i] * 0.55;
    return mixed;
  };
  return [
    yield* makeChannel(createSeededRandom(Math.floor(random() * 1e9))),
    yield* makeChannel(createSeededRandom(Math.floor(random() * 1e9))),
  ];
}

/** 室内雨声：闷住的雨幕与远处敲击。 */
function* createRainInteriorLoop(sampleRate, random) {
  const makeChannel = function* (localRandom) {
    const rumble = createLoopedNoise(
      sampleRate,
      6,
      localRandom,
      (noise) => {
        applyBiquad(noise, "lp", 1300, 0.6, sampleRate);
        applyBiquad(noise, "hp", 110, 0.7, sampleRate);
      },
    );
    const length = rumble.length;
    const taps = new Float32Array(length);
    for (let i = 0; i < 1560; i++)
      taps[Math.floor(localRandom() * length)] += (localRandom() * 2 - 1) * (0.2 + Math.pow(localRandom(), 4) * 3);
    const mixed = sumLayers(length, [rumble, 0.8]);
    for (const [frequency, q, gain] of [
      [1820, 14, 1],
      [2740, 16, 0.8],
      [4150, 18, 0.6],
      [6200, 14, 0.35],
      [940, 8, 0.7],
    ]) {
      const band = Float32Array.from(taps);
      applyTimeVaryingBiquad(band, "bp", () => frequency, q, sampleRate, 2);
      for (let i = 0; i < length; i++) mixed[i] += band[i] * gain * 5;
      yield;
    }
    for (let i = 0; i < 4; i++) {
      const frequency = randomRange(localRandom, 900, 1600);
      mixAtWrapped(mixed, createSweptChirp(sampleRate, 0.014, frequency, frequency * 1.8), localRandom() * 6, 0.25, sampleRate);
    }
    return mixed;
  };
  return [
    yield* makeChannel(createSeededRandom(Math.floor(random() * 1e9))),
    yield* makeChannel(createSeededRandom(Math.floor(random() * 1e9))),
  ];
}

/** 风声：两条带宽缓慢游移的空气噪声。 */
function createWindLoop(sampleRate, random) {
  const low = createWhiteNoise(8.5, sampleRate, random);
  const high = Float32Array.from(low);
  applyTimeVaryingBiquad(
    low,
    "bp",
    (progress) => {
      const time = progress * 8.5;
      return 380 + 190 * Math.sin((TWO_PI * time) / 8) + 90 * Math.sin((TWO_PI * time) / 2.667 + 1);
    },
    1.3,
    sampleRate,
  );
  applyTimeVaryingBiquad(
    high,
    "bp",
    (progress) => {
      const time = progress * 8.5;
      return 1350 + 260 * Math.sin((TWO_PI * time) / 4 + 2);
    },
    9,
    sampleRate,
  );
  for (let i = 0; i < low.length; i++) {
    const time = i / sampleRate;
    low[i] =
      low[i] * (0.7 + 0.3 * Math.sin((TWO_PI * time) / 8 + 0.5)) +
      high[i] * 0.22 * Math.pow(0.5 + 0.5 * Math.sin((TWO_PI * time) / 4 + 1), 2);
  }
  return crossfadeLoopTail(low, sampleRate * 8, true);
}

/** 海浪：低通涌浪、拍岸冲击与泡沫嘶声。 */
function* createSeaLoop(sampleRate, random) {
  const body = createWhiteNoise(8.5, sampleRate, random);
  const foam = createWhiteNoise(8.5, sampleRate, random);
  const crash = createWhiteNoise(8.5, sampleRate, random);
  yield;
  applyBiquad(body, "lp", 1100, 0.6, sampleRate);
  applyBiquad(body, "hp", 70, 0.7, sampleRate);
  applyBiquad(foam, "hp", 2400, 0.7, sampleRate);
  applyBiquad(crash, "bp", 520, 1.2, sampleRate);
  yield;
  for (let i = 0; i < body.length; i++) {
    const time = i / sampleRate;
    const cycle = (time % 4) / 4;
    const swell = Math.pow(0.5 - 0.5 * Math.cos(TWO_PI * cycle), 1.5);
    const crashPeak = Math.exp(-Math.pow((cycle - 0.5) / 0.05, 2));
    const foamPeak = Math.exp(-Math.pow((cycle - 0.68) / 0.16, 2));
    const surge = 0.5 - 0.5 * Math.cos((TWO_PI * ((time + 1.3) % 2.667)) / 2.667);
    body[i] = body[i] * (0.3 + 0.7 * swell + 0.25 * surge) + crash[i] * crashPeak * 1.8 + foam[i] * foamPeak * 0.35;
  }
  return crossfadeLoopTail(body, sampleRate * 8, true);
}

/** 低音拨弦：三路轻微失谐的锯齿波。 */
function createBassPluck(sampleRate, frequency, sustain, attack, release, detune, random) {
  const length = Math.round((sustain + release) * sampleRate);
  const buffer = new Float32Array(length);
  const phases = [random(), random(), random()];
  const detunes = [1 - detune, 1, 1 + detune * 1.1];
  for (let i = 0; i < length; i++) {
    const time = i / sampleRate;
    let saw = 0;
    for (let voice = 0; voice < 3; voice++) {
      phases[voice] += (frequency * detunes[voice]) / sampleRate;
      phases[voice] -= Math.floor(phases[voice]);
      saw += 2 * phases[voice] - 1;
    }
    const envelope =
      time < sustain
        ? 1 - Math.exp(-time / attack)
        : (1 - Math.exp(-sustain / attack)) * Math.exp(-(time - sustain) / (release * 0.3));
    buffer[i] = saw * envelope * 0.33;
  }
  applyFadeInOut(buffer, sampleRate, 0, 0.1);
  return buffer;
}

/** 合成底鼓：下滑正弦与低通滤波的方波。 */
function createKick(sampleRate, frequency, velocity) {
  const length = Math.round(0.42 * sampleRate);
  const buffer = new Float32Array(length);
  let phase = 0;
  let subPhase = 0;
  let lowpass1 = 0;
  let lowpass2 = 0;
  let coefficient = 0;
  for (let i = 0; i < length; i++) {
    const time = i / sampleRate;
    phase += frequency / sampleRate;
    phase -= Math.floor(phase);
    subPhase += (frequency * 0.5) / sampleRate;
    subPhase -= Math.floor(subPhase);
    const raw = 2 * phase - 1 + 0.4 * (subPhase < 0.5 ? 1 : -1);
    if ((i & 15) === 0)
      coefficient = 1 - Math.exp((-TWO_PI * (300 + 2600 * velocity * Math.exp(-time / 0.06))) / sampleRate);
    lowpass1 += (raw - lowpass1) * coefficient;
    lowpass2 += (lowpass1 - lowpass2) * coefficient;
    buffer[i] = lowpass2 * Math.exp(-time / 0.1) * Math.min(1, i / 40);
  }
  return applyFadeInOut(buffer, sampleRate, 0, 0.03);
}

// ============================================================================
// 音乐层
// ============================================================================

/** 低音持续音：四个和弦的低音拨弦与缓慢低通扫频。 */
function* createMusicDrone(sampleRate, random) {
  const loopDuration = MUSIC_TIMING.bar * 8;
  const length = Math.round(loopDuration * sampleRate);
  const makeChannel = function* (localRandom) {
    const buffer = new Float32Array(length);
    for (let chordIndex = 0; chordIndex < 4; chordIndex++) {
      const chord = MUSIC_CHORDS[chordIndex];
      const offset = chordIndex * 4.8;
      for (const [semitone, gain] of [
        [0, 1],
        [7, 0.6],
        [12, 0.5],
        [chord.tones[1] + 12, 0.28],
      ]) {
        mixAtWrapped(
          buffer,
          createBassPluck(
            sampleRate,
            midiToFrequency(chord.root + semitone),
            4.6,
            1.3,
            1.8,
            0.0035,
            localRandom,
          ),
          offset - 0.5,
          gain * 0.3,
          sampleRate,
        );
        yield;
      }
    }
    mixAtWrapped(
      buffer,
      createBassPluck(sampleRate, midiToFrequency(26), loopDuration - 0.2, 2.5, 0.2, 0.002, localRandom),
      0.1,
      0.16,
      sampleRate,
    );
    yield;
    applyTimeVaryingBiquad(
      buffer,
      "lp",
      (progress) => 560 + 300 * Math.sin(TWO_PI * progress * 2) + 120 * Math.sin(TWO_PI * progress * 5 + 1),
      0.9,
      sampleRate,
      2,
    );
    yield;
    return buffer;
  };
  return [
    yield* makeChannel(createSeededRandom(Math.floor(random() * 1e9))),
    yield* makeChannel(createSeededRandom(Math.floor(random() * 1e9))),
  ];
}

/** 目标节奏层：16 分音符低音鼓与重音型。 */
function* createMusicOst(sampleRate) {
  const loopDuration = MUSIC_TIMING.bar * 8;
  const buffer = new Float32Array(Math.round(loopDuration * sampleRate));
  const pattern = [0, 0, 2, 0, 1, 0, 2, 0, 3, 0, 2, 0, 1, 0, 4, 2];
  const velocities = [1, 0.45, 0.7, 0.45, 0.85, 0.45, 0.7, 0.5, 1, 0.45, 0.7, 0.45, 0.85, 0.5, 0.8, 0.6];
  for (let step = 0; step < 128; step++) {
    const chord = MUSIC_CHORDS[(step >> 5) & 3];
    const patternIndex = step & 15;
    const note = createKick(
      sampleRate,
      midiToFrequency(chord.base + chord.tones[pattern[patternIndex]]),
      velocities[patternIndex],
    );
    mixAtWrapped(buffer, note, step * 0.15, 0.5 * (0.5 + 0.5 * velocities[patternIndex]), sampleRate);
    mixAtWrapped(buffer, note, step * 0.15 + 0.45, 0.14, sampleRate);
    if ((step & 7) === 7) yield;
  }
  return buffer;
}

/** 打击乐层：底鼓、低音与踩镲的组合节奏。 */
function* createMusicPerc(sampleRate, random) {
  const loopDuration = MUSIC_TIMING.bar * 4;
  const buffer = new Float32Array(Math.round(loopDuration * sampleRate));
  const makeDrum = () =>
    sumLayers(
      Math.round(0.9 * sampleRate),
      [createPitchSweepTone(sampleRate, 0.9, 74, 34, 0.07, 0.24, 0.002), 1],
      [createFilteredNoiseBurst(sampleRate, random, 0.4, 0.07, { lowpass: 240 }), 1.2],
      [createFilteredNoiseBurst(sampleRate, random, 0.05, 0.008, { bandpass: 1400, q: 0.8 }), 0.25],
    );
  const makeBass = (frequency) =>
    sumLayers(
      Math.round(0.5 * sampleRate),
      [createPitchSweepTone(sampleRate, 0.5, frequency, frequency * 0.55, 0.05, 0.12, 0.002), 1],
      [createFilteredNoiseBurst(sampleRate, random, 0.1, 0.02, { lowpass: 600 }), 0.5],
    );
  const makeHat = (accent) =>
    createFilteredNoiseBurst(sampleRate, random, 0.06, 0.008 + accent * 0.01, { highpass: 6500 });
  for (let bar = 0; bar < 4; bar++) {
    const offset = bar * 2.4;
    mixAtWrapped(buffer, makeDrum(), offset, 1, sampleRate);
    mixAtWrapped(buffer, makeBass(104), offset + 1.5, 0.55, sampleRate);
    if (bar % 2 === 1) mixAtWrapped(buffer, makeDrum(), offset + 2.1, 0.6, sampleRate);
    for (let hit = 0; hit < 16; hit++)
      mixAtWrapped(
        buffer,
        makeHat(hit % 4 === 2 ? 1 : 0),
        offset + hit * 0.15,
        hit % 4 === 2 ? 0.34 : hit % 2 ? 0.11 : 0.2,
        sampleRate,
      );
    yield;
  }
  for (const [step, note] of [
    [12, 120],
    [13, 104],
    [14, 88],
    [15, 74],
  ])
    mixAtWrapped(buffer, makeBass(note), 7.2 + step * 0.15, 0.6, sampleRate);
  return softClipTanh(buffer, 1.3);
}

/** 铜管音符：带颤音与包络的双锯齿波。 */
function createBrassNote(sampleRate, frequency, duration) {
  const length = Math.round(duration * sampleRate);
  const buffer = new Float32Array(length);
  let phase = 0;
  let detunedPhase = 0;
  let lowpassState = 0;
  let lowpassState2 = 0;
  let coefficients = null;
  for (let i = 0; i < length; i++) {
    const time = i / sampleRate;
    const progress = i / length;
    const swell = Math.pow(Math.sin(Math.PI * Math.pow(progress, 0.8)), 1.5);
    const vibrato = 1 + 0.004 * Math.sin(TWO_PI * 5.1 * time) * Math.min(1, time);
    phase += (frequency * vibrato) / sampleRate;
    phase -= Math.floor(phase);
    detunedPhase += (frequency * 1.004 * vibrato) / sampleRate;
    detunedPhase -= Math.floor(detunedPhase);
    if ((i & 31) === 0)
      coefficients = designBiquadCoefficients("lp", 240 + 1700 * swell * swell, 1.1, sampleRate);
    const input = 2 * phase - 1 + (2 * detunedPhase - 1);
    const output = coefficients[0] * input + lowpassState;
    lowpassState = coefficients[1] * input - coefficients[3] * output + lowpassState2;
    lowpassState2 = coefficients[2] * input - coefficients[4] * output;
    buffer[i] = output * swell * 0.5;
  }
  return buffer;
}

/** 铜管和弦序列：四个和弦的上行琶音。 */
function* createMusicBrass(sampleRate) {
  const loopDuration = MUSIC_TIMING.bar * 8;
  const buffer = new Float32Array(Math.round(loopDuration * sampleRate));
  for (let chordIndex = 0; chordIndex < 4; chordIndex++) {
    const chord = MUSIC_CHORDS[chordIndex];
    for (const [semitone, gain] of [
      [12, 1],
      [19, 0.7],
      [24 + chord.tones[1], 0.5],
      [24, 0.4],
    ]) {
      mixAtWrapped(
        buffer,
        createBrassNote(sampleRate, midiToFrequency(chord.root + semitone), 4.7),
        chordIndex * 4.8 + 0.05,
        gain * 0.3,
        sampleRate,
      );
      yield;
    }
  }
  return buffer;
}

/** 钟声：五个非谐分音的衰减叠加。 */
function createBellTone(sampleRate, frequency, decay) {
  const buffer = createInharmonicResonances(sampleRate, decay, [
    [frequency, decay * 0.3, 1],
    [frequency * 2.003, decay * 0.18, 0.4],
    [frequency * 3.01, decay * 0.1, 0.18],
    [frequency * 4.2, decay * 0.05, 0.1],
    [frequency * 0.5, decay * 0.3, 0.25],
  ]);
  const attackSamples = Math.round(0.006 * sampleRate);
  for (let i = 0; i < attackSamples; i++) buffer[i] *= i / attackSamples;
  return applyFadeInOut(buffer, sampleRate, 0, 0.2);
}

/** 音乐动机：两段钟声短句。 */
function* createMusicMotif(sampleRate) {
  const loopDuration = MUSIC_TIMING.bar * 8;
  const buffer = new Float32Array(Math.round(loopDuration * sampleRate));
  const addBell = (start, note, gain) => {
    const tone = createBellTone(sampleRate, midiToFrequency(note), 3.2);
    mixAtWrapped(buffer, tone, start, gain, sampleRate);
    mixAtWrapped(buffer, tone, start + 0.45, gain * 0.28, sampleRate);
    mixAtWrapped(buffer, tone, start + 0.9, gain * 0.1, sampleRate);
  };
  for (const [start, note] of [
    [0, 62],
    [0.9, 69],
    [1.8, 70],
    [3, 65],
  ]) {
    addBell(start, note, 0.5);
    yield;
  }
  for (const [start, note] of [
    [0, 62],
    [0.9, 69],
    [1.8, 72],
    [3, 67],
  ]) {
    addBell(9.6 + start, note, 0.42);
    yield;
  }
  return buffer;
}

// ============================================================================
// 混响脉冲响应
// ============================================================================

/** 室外混响：稀疏早期反射与宽尾。 */
function createOutdoorImpulseResponse(sampleRate, random) {
  const makeChannel = (localRandom, variant) => {
    const buffer = createBuffer(1.4, sampleRate);
    for (const [time, gain] of [
      [0.062, 0.55],
      [0.089, 0.42],
      [0.118, 0.36],
      [0.151, 0.26],
      [0.178, 0.2],
      [0.243, 0.1],
    ])
      mixAt(
        buffer,
        createFilteredNoiseBurst(sampleRate, localRandom, 0.01, 0.0018, {
          highpass: 700,
          lowpass: 5500,
        }),
        time * (variant ? 1.07 : 0.96) + randomRange(localRandom, 0, 0.006),
        gain * randomRange(localRandom, 0.6, 1.15),
        sampleRate,
      );
    const tail = createWhiteNoise(1.3, sampleRate, localRandom);
    applyBiquad(tail, "hp", 300, 0.7, sampleRate);
    applyTimeVaryingBiquad(
      tail,
      "lp",
      createExponentialFrequencyRamp(6e3, 900, 0.6),
      0.7,
      sampleRate,
    );
    mixAt(
      buffer,
      applyGainEnvelope(tail, sampleRate, createPluckEnvelope(0.27, 0.04)),
      0.04,
      0.045,
      sampleRate,
    );
    return buffer;
  };
  return [
    makeChannel(createSeededRandom(Math.floor(random() * 1e9)), 0),
    makeChannel(createSeededRandom(Math.floor(random() * 1e9)), 1),
  ];
}

/** 铁皮棚混响：密集早期反射与带通尾音。 */
function createShedImpulseResponse(sampleRate, random) {
  const makeChannel = (localRandom, variant) => {
    const buffer = createBuffer(2.2, sampleRate);
    const early = createWhiteNoise(2.18, sampleRate, localRandom);
    applyTimeVaryingBiquad(
      early,
      "lp",
      createExponentialFrequencyRamp(5200, 650, 0.5),
      0.7,
      sampleRate,
    );
    mixAt(
      buffer,
      applyGainEnvelope(early, sampleRate, createPluckEnvelope(0.33, 0.006)),
      0.012,
      0.3,
      sampleRate,
    );
    const body = createWhiteNoise(2.1, sampleRate, localRandom);
    applyBiquad(body, "lp", 260, 0.7, sampleRate);
    mixAt(
      buffer,
      applyGainEnvelope(body, sampleRate, createPluckEnvelope(0.4, 0.01)),
      0.012,
      0.5,
      sampleRate,
    );
    for (const [time, gain] of [
      [0.018, 0.7],
      [0.031, 0.55],
      [0.047, 0.45],
      [0.093, 0.3],
      [0.139, 0.2],
    ])
      mixAt(
        buffer,
        createFilteredNoiseBurst(sampleRate, localRandom, 0.008, 0.0015, { lowpass: 4500 }),
        time * (variant ? 1.09 : 0.95),
        gain,
        sampleRate,
      );
    return buffer;
  };
  return [
    makeChannel(createSeededRandom(Math.floor(random() * 1e9)), 0),
    makeChannel(createSeededRandom(Math.floor(random() * 1e9)), 1),
  ];
}

// ============================================================================
// 音效注册表与元数据
// ============================================================================

const SAMPLE_RATE_44K = 44100;
const SAMPLE_RATE_32K = 32000;
const SAMPLE_RATE_22K = 22050;

const MUSIC_TIMING = {
  bpm: 100,
  bar: 2.4,
  loopBars: 8,
  sr: SAMPLE_RATE_32K,
};

const MUSIC_CHORDS = [
  { root: 38, tones: [0, 3, 7, 12, 10], base: 50 },
  { root: 34, tones: [0, 4, 7, 12, 11], base: 46 },
  { root: 31, tones: [0, 3, 7, 12, 10], base: 43 },
  { root: 33, tones: [0, 5, 7, 12, 10], base: 45 },
];

/** 雾笛使用的谐波振幅（第 0 项占位）。 */
const FOGHORN_HARMONICS = [0, 1, 0.435, 0.268, 0.19, 0.145, 0.116, 0.097];

const SOUND_DEFINITIONS = {
  rifle_shot: {
    generator: createRifleShot,
    variants: 4,
    sampleRate: SAMPLE_RATE_44K,
    peak: 0.97,
    bus: "near",
    maxVoices: 5,
    priority: 9,
    preload: true,
  },
  rifle_tail_out: {
    generator: createRifleTailOut,
    variants: 2,
    sampleRate: SAMPLE_RATE_32K,
    peak: 0.5,
    bus: "dry",
    maxVoices: 3,
    priority: 8,
    preload: true,
  },
  rifle_tail_in: {
    generator: createRifleTailIn,
    variants: 2,
    sampleRate: SAMPLE_RATE_32K,
    peak: 0.62,
    bus: "dry",
    maxVoices: 3,
    priority: 8,
    preload: true,
  },
  rifle_dry: {
    generator: createRifleDry,
    variants: 1,
    sampleRate: SAMPLE_RATE_44K,
    peak: 0.5,
    bus: "near",
    maxVoices: 2,
    priority: 6,
    preload: true,
  },
  reload_magout: {
    generator: createMagazineOut,
    variants: 1,
    sampleRate: SAMPLE_RATE_44K,
    peak: 0.6,
    bus: "near",
    maxVoices: 2,
    priority: 6,
  },
  reload_magin: {
    generator: createMagazineIn,
    variants: 1,
    sampleRate: SAMPLE_RATE_44K,
    peak: 0.65,
    bus: "near",
    maxVoices: 2,
    priority: 6,
  },
  reload_bolt: {
    generator: createBoltAction,
    variants: 1,
    sampleRate: SAMPLE_RATE_44K,
    peak: 0.8,
    bus: "near",
    maxVoices: 2,
    priority: 6,
  },
  shell_bounce: {
    generator: createShellBounce,
    variants: 3,
    sampleRate: SAMPLE_RATE_44K,
    peak: 0.3,
    bus: "world",
    maxVoices: 4,
    priority: 1,
    refDistance: 2,
    rolloff: 1,
  },
  step_concrete: {
    generator: createConcreteStep,
    variants: 4,
    sampleRate: SAMPLE_RATE_32K,
    peak: 0.45,
    bus: "near",
    maxVoices: 3,
    priority: 3,
    preload: true,
  },
  step_water: {
    generator: createWaterStep,
    variants: 3,
    sampleRate: SAMPLE_RATE_32K,
    peak: 0.5,
    bus: "near",
    maxVoices: 3,
    priority: 3,
    preload: true,
  },
  step_metal: {
    generator: createMetalStep,
    variants: 3,
    sampleRate: SAMPLE_RATE_32K,
    peak: 0.5,
    bus: "near",
    maxVoices: 3,
    priority: 3,
    preload: true,
  },
  land: {
    generator: createLand,
    variants: 1,
    sampleRate: SAMPLE_RATE_32K,
    peak: 0.7,
    bus: "near",
    maxVoices: 2,
    priority: 4,
  },
  jump: {
    generator: createJump,
    variants: 1,
    sampleRate: SAMPLE_RATE_32K,
    peak: 0.35,
    bus: "near",
    maxVoices: 2,
    priority: 3,
  },
  hurt: {
    generator: createHurt,
    variants: 1,
    sampleRate: SAMPLE_RATE_32K,
    peak: 0.85,
    bus: "dry",
    maxVoices: 2,
    priority: 8,
  },
  ear_ring: {
    generator: createEarRing,
    variants: 1,
    sampleRate: SAMPLE_RATE_22K,
    peak: 0.2,
    bus: "dry",
    maxVoices: 1,
    priority: 5,
  },
  impact_metal: {
    generator: createMetalImpact,
    variants: 3,
    sampleRate: SAMPLE_RATE_44K,
    peak: 0.7,
    bus: "world",
    maxVoices: 4,
    priority: 4,
    refDistance: 4,
    rolloff: 0.7,
  },
  impact_concrete: {
    generator: createConcreteImpact,
    variants: 3,
    sampleRate: SAMPLE_RATE_44K,
    peak: 0.7,
    bus: "world",
    maxVoices: 4,
    priority: 4,
    refDistance: 4,
    rolloff: 0.7,
  },
  impact_wood: {
    generator: createWoodImpact,
    variants: 2,
    sampleRate: SAMPLE_RATE_44K,
    peak: 0.7,
    bus: "world",
    maxVoices: 3,
    priority: 4,
    refDistance: 4,
    rolloff: 0.7,
  },
  impact_water: {
    generator: createWaterImpact,
    variants: 2,
    sampleRate: SAMPLE_RATE_32K,
    peak: 0.6,
    bus: "world",
    maxVoices: 3,
    priority: 4,
    refDistance: 4,
    rolloff: 0.7,
  },
  impact_enemy: {
    generator: createEnemyImpact,
    variants: 3,
    sampleRate: SAMPLE_RATE_44K,
    peak: 0.75,
    bus: "world",
    maxVoices: 4,
    priority: 5,
    refDistance: 5,
    rolloff: 0.6,
  },
  impact_glass: {
    generator: createGlassImpact,
    variants: 1,
    sampleRate: SAMPLE_RATE_44K,
    peak: 0.6,
    bus: "world",
    maxVoices: 2,
    priority: 4,
    refDistance: 4,
    rolloff: 0.7,
  },
  whiz: {
    generator: createBulletWhiz,
    variants: 3,
    sampleRate: SAMPLE_RATE_44K,
    peak: 0.5,
    bus: "world",
    maxVoices: 3,
    priority: 5,
    refDistance: 2.5,
    rolloff: 0.6,
  },
  ricochet: {
    generator: createRicochet,
    variants: 3,
    sampleRate: SAMPLE_RATE_44K,
    peak: 0.4,
    bus: "world",
    maxVoices: 2,
    priority: 3,
    refDistance: 5,
    rolloff: 0.6,
  },
  gull_fire: {
    generator: createGullFire,
    variants: 2,
    sampleRate: SAMPLE_RATE_44K,
    peak: 0.85,
    bus: "world",
    maxVoices: 5,
    priority: 7,
    refDistance: 7,
    rolloff: 0.55,
  },
  hound_fire: {
    generator: createHoundFire,
    variants: 2,
    sampleRate: SAMPLE_RATE_44K,
    peak: 0.95,
    bus: "world",
    maxVoices: 5,
    priority: 7,
    refDistance: 8,
    rolloff: 0.5,
  },
  hound_step: {
    generator: createHoundStep,
    variants: 3,
    sampleRate: SAMPLE_RATE_32K,
    peak: 0.7,
    bus: "world",
    maxVoices: 4,
    priority: 3,
    refDistance: 5,
    rolloff: 0.8,
  },
  gull_die: {
    generator: createGullDie,
    variants: 1,
    sampleRate: SAMPLE_RATE_32K,
    peak: 0.85,
    bus: "world",
    maxVoices: 3,
    priority: 7,
    refDistance: 7,
    rolloff: 0.5,
  },
  hound_die: {
    generator: createHoundDie,
    variants: 1,
    sampleRate: SAMPLE_RATE_32K,
    peak: 0.9,
    bus: "world",
    maxVoices: 3,
    priority: 7,
    refDistance: 7,
    rolloff: 0.5,
  },
  telegraph: {
    generator: createTelegraph,
    variants: 2,
    sampleRate: SAMPLE_RATE_32K,
    peak: 0.42,
    bus: "world",
    maxVoices: 4,
    priority: 6,
    refDistance: 6,
    rolloff: 0.6,
  },
  alert: {
    generator: createAlert,
    variants: 2,
    sampleRate: SAMPLE_RATE_32K,
    peak: 0.5,
    bus: "world",
    maxVoices: 3,
    priority: 6,
    refDistance: 8,
    rolloff: 0.5,
  },
  explosion: {
    generator: createExplosion,
    variants: 2,
    sampleRate: SAMPLE_RATE_44K,
    peak: 0.97,
    bus: "world",
    maxVoices: 3,
    priority: 10,
    refDistance: 12,
    rolloff: 0.5,
  },
  relay_cut: {
    generator: createRelayCut,
    variants: 1,
    sampleRate: SAMPLE_RATE_32K,
    peak: 0.75,
    bus: "world",
    maxVoices: 2,
    priority: 8,
    refDistance: 6,
    rolloff: 0.5,
  },
  thunder: {
    generator: createThunder,
    variants: 2,
    sampleRate: SAMPLE_RATE_22K,
    peak: 0.8,
    bus: "dry",
    maxVoices: 2,
    priority: 6,
  },
  foghorn: {
    generator: createFoghorn,
    variants: 1,
    sampleRate: SAMPLE_RATE_22K,
    peak: 0.5,
    bus: "world",
    maxVoices: 1,
    priority: 2,
  },
  gull_cry: {
    generator: createGullCry,
    variants: 2,
    sampleRate: SAMPLE_RATE_22K,
    peak: 0.4,
    bus: "world",
    maxVoices: 2,
    priority: 1,
  },
  halyard: {
    generator: createHalyard,
    variants: 2,
    sampleRate: SAMPLE_RATE_32K,
    peak: 0.3,
    bus: "world",
    maxVoices: 2,
    priority: 1,
  },
  container_bang: {
    generator: createContainerBang,
    variants: 1,
    sampleRate: SAMPLE_RATE_22K,
    peak: 0.6,
    bus: "world",
    maxVoices: 1,
    priority: 2,
  },
  ui_click: {
    generator: createUiClick,
    variants: 1,
    sampleRate: SAMPLE_RATE_44K,
    peak: 0.3,
    bus: "dry",
    maxVoices: 2,
    priority: 9,
  },
  ui_hover: {
    generator: createUiHover,
    variants: 1,
    sampleRate: SAMPLE_RATE_44K,
    peak: 0.12,
    bus: "dry",
    maxVoices: 2,
    priority: 9,
  },
  objective: {
    generator: createObjectiveSting,
    variants: 1,
    sampleRate: SAMPLE_RATE_32K,
    peak: 0.6,
    bus: "music",
    maxVoices: 1,
    priority: 9,
  },
  objective_all: {
    generator: createObjectiveAllSting,
    variants: 1,
    sampleRate: SAMPLE_RATE_32K,
    peak: 0.65,
    bus: "music",
    maxVoices: 1,
    priority: 9,
  },
  complete: {
    generator: createCompleteSting,
    variants: 1,
    sampleRate: SAMPLE_RATE_32K,
    peak: 0.7,
    bus: "music",
    maxVoices: 1,
    priority: 9,
  },
  death: {
    generator: createDeathSting,
    variants: 1,
    sampleRate: SAMPLE_RATE_32K,
    peak: 0.75,
    bus: "music",
    maxVoices: 1,
    priority: 9,
  },
  gull_rotor: {
    generator: createGullRotor,
    variants: 1,
    sampleRate: SAMPLE_RATE_32K,
    peak: 0.6,
    loop: true,
    refDistance: 5,
    rolloff: 0.9,
  },
  hound_servo: {
    generator: createHoundServo,
    variants: 1,
    sampleRate: SAMPLE_RATE_32K,
    peak: 0.42,
    loop: true,
    refDistance: 4,
    rolloff: 1,
  },
  relay_hum: {
    generator: createRelayHum,
    variants: 1,
    sampleRate: SAMPLE_RATE_32K,
    peak: 0.4,
    loop: true,
    refDistance: 2.5,
    rolloff: 1.4,
  },
  rain: {
    generator: createRainLoop,
    variants: 1,
    sampleRate: SAMPLE_RATE_32K,
    peak: 0.5,
    loop: true,
  },
  rain_interior: {
    generator: createRainInteriorLoop,
    variants: 1,
    sampleRate: SAMPLE_RATE_32K,
    peak: 0.7,
    loop: true,
  },
  wind: {
    generator: createWindLoop,
    variants: 1,
    sampleRate: SAMPLE_RATE_22K,
    peak: 0.5,
    loop: true,
  },
  sea: {
    generator: createSeaLoop,
    variants: 1,
    sampleRate: SAMPLE_RATE_22K,
    peak: 0.5,
    loop: true,
    refDistance: 10,
    rolloff: 0.6,
  },
  music_drone: {
    generator: createMusicDrone,
    variants: 1,
    sampleRate: MUSIC_TIMING.sr,
    peak: 0.5,
    loop: true,
    music: true,
  },
  music_ost: {
    generator: createMusicOst,
    variants: 1,
    sampleRate: MUSIC_TIMING.sr,
    peak: 0.45,
    loop: true,
    music: true,
  },
  music_perc: {
    generator: createMusicPerc,
    variants: 1,
    sampleRate: MUSIC_TIMING.sr,
    peak: 0.7,
    loop: true,
    music: true,
  },
  music_brass: {
    generator: createMusicBrass,
    variants: 1,
    sampleRate: MUSIC_TIMING.sr,
    peak: 0.45,
    loop: true,
    music: true,
  },
  music_motif: {
    generator: createMusicMotif,
    variants: 1,
    sampleRate: MUSIC_TIMING.sr,
    peak: 0.45,
    loop: true,
    music: true,
  },
  ir_outdoor: {
    generator: createOutdoorImpulseResponse,
    variants: 1,
    sampleRate: SAMPLE_RATE_44K,
    peak: 0.9,
    impulseResponse: true,
  },
  ir_shed: {
    generator: createShedImpulseResponse,
    variants: 1,
    sampleRate: SAMPLE_RATE_44K,
    peak: 0.9,
    impulseResponse: true,
  },
};

/** 逻辑事件名到具体音效的别名。 */
const EVENT_SOUND_ALIASES = {
  step: "step_concrete",
  impact: "impact_concrete",
  hurt: "hurt",
  objective_done: "objective",
  extraction: "complete",
  enemy_alert: "alert",
};

/** 冲击表面到撞击音效的映射。 */
const IMPACT_SURFACE_SOUNDS = {
  metal: "impact_metal",
  concrete: "impact_concrete",
  wood: "impact_wood",
  water: "impact_water",
  glass: "impact_glass",
  dirt: "impact_concrete",
  rubber: "impact_wood",
};

/** 脚步表面到脚步音效的映射。 */
const FOOTSTEP_SURFACE_SOUNDS = {
  metal: "step_metal",
  water: "step_water",
  concrete: "step_concrete",
  wood: "step_concrete",
  dirt: "step_concrete",
  glass: "step_concrete",
  rubber: "step_concrete",
};

/** 尚未生成时需要立即重试的重要音效。 */
const RETRY_WHEN_MISSING = new Set([
  "thunder",
  "foghorn",
  "objective",
  "objective_all",
  "complete",
  "death",
  "explosion",
  "rifle_tail_in",
  "gull_die",
  "hound_die",
  "relay_cut",
  "container_bang",
  "ear_ring",
]);

/** 后台预生成的优先级顺序。 */
const PRELOAD_ORDER = [
  "ir_outdoor",
  "ir_shed",
  "rain",
  "whiz",
  "reload_magout",
  "reload_magin",
  "reload_bolt",
  "shell_bounce",
  "impact_concrete",
  "impact_metal",
  "land",
  "jump",
  "hurt",
  "music_drone",
  "wind",
  "music_motif",
  "impact_enemy",
  "impact_wood",
  "impact_water",
  "impact_glass",
  "ricochet",
  "gull_rotor",
  "hound_servo",
  "alert",
  "telegraph",
  "gull_fire",
  "hound_fire",
  "hound_step",
  "ui_click",
  "ui_hover",
  "sea",
  "rain_interior",
  "relay_hum",
  "gull_die",
  "hound_die",
  "explosion",
  "ear_ring",
  "death",
  "music_ost",
  "music_perc",
  "music_brass",
  "relay_cut",
  "objective",
  "thunder",
  "objective_all",
  "complete",
  "gull_cry",
  "halyard",
  "foghorn",
  "container_bang",
];

const MUSIC_LAYER_NAMES = ["music_drone", "music_ost", "music_perc", "music_brass", "music_motif"];

// ============================================================================
// 音效渲染与归一化
// ============================================================================

function isIterator(value) {
  return value && typeof value.next === "function";
}

/** 对生成的多通道缓冲做首尾淡化、峰值归一化与元数据包装。 */
function finalizeSoundBuffers(def, channels, sampleRate) {
  const channelList = Array.isArray(channels) ? channels : [channels];
  if (!def.loop)
    for (const channel of channelList)
      applyFadeInOut(
        channel,
        sampleRate,
        def.impulseResponse ? 0 : 3e-4,
        def.impulseResponse ? 0.05 : 0.012,
      );
  let peak = 0;
  for (const channel of channelList) peak = Math.max(peak, peakAmplitude(channel));
  const scale = peak > 0 ? def.peak / peak : 1;
  for (const channel of channelList) scaleBuffer(channel, scale);
  return {
    sampleRate,
    channels: channelList,
    loop: !!def.loop,
  };
}

/** 完整同步渲染某个音效变体。 */
function renderSoundDefinition(name, variant = 0, overrideSampleRate) {
  const def = SOUND_DEFINITIONS[name];
  if (!def) return null;
  const sampleRate = overrideSampleRate || def.sampleRate;
  const index = variant % def.variants;
  let generated = def.generator(sampleRate, createSeededRandom(hashString(name) + index * 7919), index);
  if (isIterator(generated)) {
    let step;
    do step = generated.next();
    while (!step.done);
    generated = step.value;
  }
  return finalizeSoundBuffers(def, generated, sampleRate);
}

/** 创建可逐步推进的音效渲染器，供后台队列分片执行。 */
function createIncrementalSoundRenderer(name, variant = 0, overrideSampleRate) {
  const def = SOUND_DEFINITIONS[name];
  if (!def) return null;
  const sampleRate = overrideSampleRate || def.sampleRate;
  const index = variant % def.variants;
  let generated = def.generator(sampleRate, createSeededRandom(hashString(name) + index * 7919), index);
  let result = null;
  return {
    step() {
      if (result) return result;
      if (isIterator(generated)) {
        const step = generated.next();
        if (!step.done) return null;
        generated = step.value;
      }
      return (result = finalizeSoundBuffers(def, generated, sampleRate));
    },
  };
}

/** WebAudio 不可用时的静默降级实现。 */
function createSilentAudioSystem() {
  const noop = () => {};
  const silentLoopHandle = {
    setPos: noop,
    setGain: noop,
    setPitch: noop,
    stop: noop,
  };
  return {
    silent: true,
    update: noop,
    resume: noop,
    play: noop,
    loop: () => silentLoopHandle,
    setIntensity: noop,
    setInterior: noop,
    setVolume: noop,
    setPaused: noop,
    debug: () => ({
      state: "none",
    }),
    names: Object.keys(SOUND_DEFINITIONS),
    ready: Promise.resolve(),
  };
}

// ============================================================================
// 音频系统
// ============================================================================

export class AudioSystem {
  /** 创建系统；WebAudio 不可用时退化为静默实现。 */
  static async create(host) {
    const AudioContextClass =
      typeof window !== "undefined" && (window.AudioContext || window.webkitAudioContext);
    let audioContext = null;
    try {
      if (AudioContextClass) audioContext = new AudioContextClass({ latencyHint: "interactive" });
    } catch {
      audioContext = null;
    }
    if (!audioContext) {
      console.warn("[audio] WebAudio unavailable — running silent");
      return createSilentAudioSystem();
    }
    return new AudioSystem(host, audioContext);
  }

  constructor(host, audioContext, options = {}) {
    this.host = host;
    this.ctx = audioContext;
    this.events = host.events;
    this.random = Math.random;
    this.offline = !!options.offline;
    this.buffers = this.offline ? options.buffers : new Map();
    this.pendingBufferCallbacks = new Map();
    this.generationMs = 0;
    this.bufferCount = 0;
    this.bootMs = 0;
    this.names = Object.keys(SOUND_DEFINITIONS).filter((name) => !SOUND_DEFINITIONS[name].impulseResponse);

    // ---- 初始渲染：标记为 preload 的音效同步生成，其余排入后台队列 ----
    this.preloadQueue = [];
    const scheduled = new Set();
    for (const name of [...PRELOAD_ORDER, ...Object.keys(SOUND_DEFINITIONS)]) {
      const def = SOUND_DEFINITIONS[name];
      if (!def || scheduled.has(name)) continue;
      scheduled.add(name);
      for (let variant = 0; variant < def.variants; variant++) {
        const key = name + "#" + variant;
        if (this.buffers.has(key)) continue;
        if (def.preload) this.renderSoundNow(name, variant);
        else this.preloadQueue.push({ name, variant, key, steps: null });
      }
    }
    this.bootMs = this.generationMs;

    this.ready = new Promise((resolve) => {
      this.resolveReady = resolve;
    });
    if (this.offline) this.resolveReady();
    else setTimeout(() => this.runPreloadQueue(), 120);

    this.deadLoopHandle = {
      setPos: () => {},
      setGain: () => {},
      setPitch: () => {},
      stop: () => {},
      alive: false,
    };
    this.activeLoops = new Set();
    this.autoEnemyLoops = new Set();
    this.autoLoopsBlocked = false;

    // ---- 主总线：混音 → 压缩 → 饱和 → 输出 ----
    this.mixer = this.createGain(1);
    this.compressor = this.ctx.createDynamicsCompressor();
    this.compressorGain = this.createGain(0.45);
    this.saturator = this.ctx.createWaveShaper();
    this.outputGain = this.createGain(0.9);

    this.compressor.threshold.value = -10;
    this.compressor.knee.value = 6;
    this.compressor.ratio.value = 6;
    this.compressor.attack.value = 0.002;
    this.compressor.release.value = 0.14;

    const saturationCurve = new Float32Array(2049);
    for (let i = 0; i < 2049; i++) {
      const value = ((i / 2048) * 2 - 1) * 2;
      const magnitude = Math.abs(value);
      saturationCurve[i] =
        Math.sign(value) * (magnitude <= 0.6 ? magnitude : 0.6 + 0.4 * Math.tanh((magnitude - 0.6) / 0.4));
    }
    this.saturator.curve = saturationCurve;
    try {
      this.saturator.oversample = "2x";
    } catch {}

    this.mixer.connect(this.compressor);
    this.compressor.connect(this.compressorGain);
    this.compressorGain.connect(this.saturator);
    this.saturator.connect(this.outputGain);
    this.outputGain.connect(this.ctx.destination);

    this.muffleFilter = this.ctx.createBiquadFilter();
    this.muffleFilter.type = "lowpass";
    this.muffleFilter.frequency.value = 2e4;
    this.muffleFilter.Q.value = 0.5;

    this.interiorGain = this.createGain(1);
    this.muffleFilter.connect(this.interiorGain);
    this.interiorGain.connect(this.mixer);

    this.buses = {
      world: this.createGain(1),
      near: this.createGain(0.95),
      amb: this.createGain(0.55),
      dry: this.createGain(1),
      music: this.createGain(0.62),
    };
    this.buses.world.connect(this.muffleFilter);
    this.buses.near.connect(this.muffleFilter);
    this.buses.amb.connect(this.muffleFilter);
    this.buses.dry.connect(this.mixer);

    this.musicBus = this.createGain(1);
    this.buses.music.connect(this.musicBus);
    this.musicBus.connect(this.mixer);

    // ---- 混响：室外 / 铁皮棚两条卷积发送 ----
    this.reverbSendBus = this.createGain(1);
    this.outdoorSend = this.createGain(1);
    this.interiorSend = this.createGain(0);
    this.outdoorConvolver = this.ctx.createConvolver();
    this.shedConvolver = this.ctx.createConvolver();
    this.outdoorReturn = this.createGain(0.75);
    this.shedReturn = this.createGain(0.95);
    this.worldReverbSend = this.createGain(0.9);
    this.nearReverbSend = this.createGain(0.32);
    this.musicReverbSend = this.createGain(0.2);

    this.buses.world.connect(this.worldReverbSend);
    this.worldReverbSend.connect(this.reverbSendBus);
    this.buses.near.connect(this.nearReverbSend);
    this.nearReverbSend.connect(this.reverbSendBus);
    this.reverbSendBus.connect(this.outdoorSend);
    this.reverbSendBus.connect(this.interiorSend);
    this.outdoorSend.connect(this.outdoorConvolver);
    this.interiorSend.connect(this.shedConvolver);
    this.outdoorConvolver.connect(this.outdoorReturn);
    this.shedConvolver.connect(this.shedReturn);
    this.outdoorReturn.connect(this.muffleFilter);
    this.shedReturn.connect(this.muffleFilter);
    this.buses.music.connect(this.musicReverbSend);
    this.musicReverbSend.connect(this.shedConvolver);
    this.whenBufferReady("ir_outdoor", 0, (buffer) => {
      this.outdoorConvolver.buffer = buffer;
    });
    this.whenBufferReady("ir_shed", 0, (buffer) => {
      this.shedConvolver.buffer = buffer;
    });

    // ---- 声音池 ----
    this.voicePools = { world: [], near: [], dry: [], music: [] };
    for (let i = 0; i < 22; i++) this.createVoicePool("world", true);
    for (let i = 0; i < 12; i++) this.createVoicePool("near", false);
    for (let i = 0; i < 8; i++) this.createVoicePool("dry", false);
    for (let i = 0; i < 3; i++) this.createVoicePool("music", false);

    // ---- 运行时状态 ----
    this.listenerPosition = { x: 0, y: 1.7, z: 0 };
    this.audioUnlocked = false;
    this.paused = false;
    this.volume = 0.9;
    this.gameState = (host.game && host.game.state) || "title";
    this.interiorTarget = 0;
    this.interiorAmount = 0;
    this.manualIntensity = 0;
    this.danger = 0;
    this.intensityLevel = 0;
    this.muffle = 0;
    this.musicDuck = 1;
    this.interiorGainScale = 1;
    this.ambienceGain = 0;
    this.lastShotTime = -9;
    this.lastTailTime = -9;
    this.rifleVariant = 0;
    this.lastImpactTime = -9;
    this.lastRicochetTime = -9;
    this.lastEarRingTime = -9;
    this.lastShellBounceTime = -9;
    this.lastAlertTime = -9;
    this.lastDeathStingTime = -9;
    this.lastWhizTime = -9;
    this.variantCounters = {};
    this.autoIntensity = true;
    this.trackedEnemies = new Map();
    this.enemyLoopTimer = 0;
    this.enemyScratch = [];
    this.objectiveLoops = [];
    this.music = { on: false, layers: {} };

    // ---- 常驻环境循环 ----
    this.ambienceLoops = {
      rain: this.loop("rain", { gain: 0, fade: 2 }),
      rainInterior: this.loop("rain_interior", { gain: 0, fade: 2 }),
      wind: this.loop("wind", { gain: 0, fade: 2 }),
      sea: this.loop("sea", { gain: 0, pos: [33, -1, 0], fade: 2, bus: "amb" }),
    };
    this.windLevel = 0.4;
    this.windTarget = 0.4;
    this.windTimer = 2;
    this.ambienceTimers = {
      fog: 14 + this.random() * 14,
      gull: 5 + this.random() * 8,
      hal: 4 + this.random() * 6,
      bang: 20 + this.random() * 25,
    };

    this.bindEventHandlers();

    if (typeof window !== "undefined" && !this.offline) {
      const unlock = () => {
        this.resume();
        if (this.isRunning())
          for (const eventName of ["pointerdown", "keydown", "touchend", "mousedown"])
            window.removeEventListener(eventName, unlock, true);
      };
      for (const eventName of ["pointerdown", "keydown", "touchend", "mousedown"])
        window.addEventListener(eventName, unlock, { capture: true, passive: true });
      document.addEventListener("visibilitychange", () => {
        try {
          if (document.hidden) this.ctx.suspend();
          else if (this.audioUnlocked) this.ctx.resume();
        } catch {}
      });
    }
  }

  // --------------------------------------------------------------------------
  // 缓冲生成与就绪通知
  // --------------------------------------------------------------------------

  createGain(value) {
    const gain = this.ctx.createGain();
    gain.gain.value = value;
    return gain;
  }

  isRunning() {
    return this.offline ? true : this.ctx.state === "running";
  }

  sampleRateFor(name) {
    return SOUND_DEFINITIONS[name].impulseResponse ? this.ctx.sampleRate : undefined;
  }

  /** 把渲染结果转换成 AudioBuffer 并通知等待者。 */
  storeBuffer(key, rendered) {
    const audioBuffer = this.ctx.createBuffer(
      rendered.channels.length,
      rendered.channels[0].length,
      rendered.sampleRate,
    );
    for (let channel = 0; channel < rendered.channels.length; channel++)
      audioBuffer.getChannelData(channel).set(rendered.channels[channel]);
    this.buffers.set(key, audioBuffer);
    this.bufferCount++;
    const callbacks = this.pendingBufferCallbacks.get(key);
    if (callbacks) {
      this.pendingBufferCallbacks.delete(key);
      for (const callback of callbacks) {
        try {
          callback(audioBuffer);
        } catch (error) {
          console.error("[audio] ready callback", error);
        }
      }
    }
    return audioBuffer;
  }

  /** 同步渲染一个变体并记录耗时。 */
  renderSoundNow(name, variant) {
    const startedAt = performance.now();
    const buffer = this.storeBuffer(name + "#" + variant, renderSoundDefinition(name, variant, this.sampleRateFor(name)));
    this.generationMs += performance.now() - startedAt;
    return buffer;
  }

  /** 分片推进后台渲染队列，每帧最多占用约 6ms。 */
  runPreloadQueue() {
    const startedAt = performance.now();
    while (this.preloadQueue.length) {
      const item = this.preloadQueue[0];
      if (this.buffers.has(item.key)) {
        this.preloadQueue.shift();
        continue;
      }
      if (!item.steps) item.steps = createIncrementalSoundRenderer(item.name, item.variant, this.sampleRateFor(item.name));
      let rendered = null;
      try {
        rendered = item.steps.step();
      } catch (error) {
        console.error("[audio] synthesis failed for " + item.key, error);
        this.preloadQueue.shift();
        continue;
      }
      if (rendered) {
        this.storeBuffer(item.key, rendered);
        this.preloadQueue.shift();
        this.handleBufferReady(item.name);
      }
      if (performance.now() - startedAt > 6) break;
    }
    this.generationMs += performance.now() - startedAt;
    if (this.preloadQueue.length) setTimeout(() => this.runPreloadQueue(), 12);
    else this.resolveReady();
  }

  /** 缓冲就绪时回调；若正在后台队列中则优先调度该变体。 */
  whenBufferReady(name, variant, callback) {
    const key = name + "#" + variant;
    const buffer = this.buffers.get(key);
    if (buffer) {
      callback(buffer);
      return;
    }
    if (!this.pendingBufferCallbacks.has(key)) this.pendingBufferCallbacks.set(key, []);
    this.pendingBufferCallbacks.get(key).push(callback);
    const index = this.preloadQueue.findIndex((item) => item.key === key);
    if (index > 0 && !this.preloadQueue[index].steps) {
      const [item] = this.preloadQueue.splice(index, 1);
      this.preloadQueue.splice(this.preloadQueue[0] && this.preloadQueue[0].steps ? 1 : 0, 0, item);
    }
  }

  // --------------------------------------------------------------------------
  // 空间化与声音池
  // --------------------------------------------------------------------------

  createPanner(useHRTF) {
    const panner = this.ctx.createPanner();
    panner.panningModel = useHRTF ? "HRTF" : "equalpower";
    panner.distanceModel = "inverse";
    panner.refDistance = 3;
    panner.rolloffFactor = 0.6;
    panner.maxDistance = 400;
    panner.coneInnerAngle = 360;
    return panner;
  }

  setPannerPosition(panner, x, y, z) {
    if (panner.positionX) {
      panner.positionX.value = x;
      panner.positionY.value = y;
      panner.positionZ.value = z;
    } else {
      panner.setPosition(x, y, z);
    }
  }

  createVoicePool(bus, spatial) {
    const voice = {
      gain: this.createGain(0),
      pan: null,
      source: null,
      end: 0,
      start: 0,
      name: "",
      priority: 0,
    };
    if (spatial) {
      voice.pan = this.createPanner(false);
      voice.gain.connect(voice.pan);
      voice.pan.connect(this.buses[bus]);
    } else {
      voice.gain.connect(this.buses[bus]);
    }
    this.voicePools[bus].push(voice);
  }

  /** 在新声音、空闲声音与可抢占声音之间做选择。 */
  selectVoice(voices, name, def, now) {
    let expired = null;
    let sameNameCount = 0;
    let oldestSameName = null;
    let lowestPriority = null;
    for (const voice of voices) {
      if (voice.end <= now) {
        if (!expired) expired = voice;
        continue;
      }
      if (voice.name === name) {
        sameNameCount++;
        if (!oldestSameName || voice.start < oldestSameName.start) oldestSameName = voice;
      }
      if (
        !lowestPriority ||
        voice.priority < lowestPriority.priority ||
        (voice.priority === lowestPriority.priority && voice.start < lowestPriority.start)
      )
        lowestPriority = voice;
    }
    if (sameNameCount >= (def.maxVoices || 4)) return oldestSameName;
    return expired || (lowestPriority && lowestPriority.priority <= def.priority ? lowestPriority : null);
  }

  // --------------------------------------------------------------------------
  // 一次性播放
  // --------------------------------------------------------------------------

  play(name, options) {
    options = options || {};
    name = EVENT_SOUND_ALIASES[name] || name;
    if (options.surface) {
      if (name === "impact_concrete") name = IMPACT_SURFACE_SOUNDS[options.surface] || name;
      else if (name === "step_concrete") name = FOOTSTEP_SURFACE_SOUNDS[options.surface] || name;
    }
    const def = SOUND_DEFINITIONS[name];
    if (!def || def.loop || def.impulseResponse || !this.isRunning()) return false;

    let variant = options.variant;
    if (variant == null) {
      variant = this.variantCounters[name] =
        ((this.variantCounters[name] || 0) + 1 + (def.variants > 2 && this.random() < 0.3 ? 1 : 0)) %
        def.variants;
    } else {
      variant %= def.variants;
    }

    let buffer = this.buffers.get(name + "#" + variant);
    if (!buffer) {
      if (RETRY_WHEN_MISSING.has(name)) {
        const requestedAt = this.ctx.currentTime;
        this.whenBufferReady(name, variant, () => {
          if (this.ctx.currentTime - requestedAt < 2.5)
            this.play(name, Object.assign({}, options, { variant }));
        });
        return false;
      }
      buffer = this.renderSoundNow(name, variant);
    }

    const now = this.ctx.currentTime;
    const position = options.pos;
    const spatial = !!position && def.bus === "world";
    const pool = spatial
      ? this.voicePools.world
      : this.voicePools[def.bus === "world" ? "near" : def.bus];
    const voice = this.selectVoice(pool, name, def, now);
    if (!voice) return false;

    let startTime = now + (options.delay || 0);
    const gainParam = voice.gain.gain;
    gainParam.cancelScheduledValues(now);
    if (voice.end > now && voice.source) {
      gainParam.setTargetAtTime(0, now, 0.004);
      try {
        voice.source.stop(now + 0.025);
      } catch {}
      startTime = Math.max(startTime, now + 0.025);
    }

    const jitter = options.jitter != null ? options.jitter : 0.035;
    const playbackRate = clamp((options.pitch || 1) * (1 + (this.random() * 2 - 1) * jitter), 0.25, 4);
    gainParam.setValueAtTime(
      (options.gain != null ? options.gain : 1) * (1 - this.random() * 0.08),
      startTime,
    );

    if (spatial) {
      const point = Array.isArray(position)
        ? { x: position[0], y: position[1], z: position[2] }
        : position;
      this.setPannerPosition(voice.pan, point.x || 0, point.y || 0, point.z || 0);
      voice.pan.refDistance = options.ref || def.refDistance || 3;
      voice.pan.rolloffFactor =
        options.roll != null ? options.roll : def.rolloff != null ? def.rolloff : 0.6;
    }

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = playbackRate;
    source.connect(voice.gain);
    source.onended = () => {
      try {
        source.disconnect();
      } catch {}
    };
    source.start(startTime);
    voice.source = source;
    voice.start = startTime;
    voice.end = startTime + buffer.duration / playbackRate + 0.03;
    voice.name = name;
    voice.priority = def.priority || 0;
    return true;
  }

  // --------------------------------------------------------------------------
  // 循环播放句柄
  // --------------------------------------------------------------------------

  loop(name, options) {
    options = options || {};
    const def = SOUND_DEFINITIONS[name];
    if (!def || !def.loop) return this.deadLoopHandle;
    const auto = (name === "gull_rotor" || name === "hound_servo") && !options._auto;
    if (auto && !options.hrtf) options = Object.assign({ hrtf: true }, options);

    const handle = {
      name,
      alive: true,
      volumeTarget: 1,
      volumeCurrent: 1,
      x: 0,
      y: 0,
      z: 0,
      gainTarget: options.gain != null ? options.gain : 1,
      gainCurrent: 0,
      pitchTarget: options.pitch || 1,
      pitchCurrent: options.pitch || 1,
      source: null,
      gain: this.createGain(0),
      pan: null,
      fadeRate: options.fade || 6,
    };

    let output = handle.gain;
    if (options.pos) {
      handle.pan = this.createPanner(!!options.hrtf);
      handle.pan.refDistance = options.ref || def.refDistance || 3;
      handle.pan.rolloffFactor =
        options.roll != null ? options.roll : def.rolloff != null ? def.rolloff : 0.6;
      handle.gain.connect(handle.pan);
      output = handle.pan;
    }
    output.connect(this.buses[options.bus || (options.pos ? "world" : def.music ? "music" : "amb")]);

    handle.setPos = (position) => {
      if (!position) return;
      if (Array.isArray(position)) {
        handle.x = position[0];
        handle.y = position[1];
        handle.z = position[2];
      } else {
        handle.x = position.x || 0;
        handle.y = position.y || 0;
        handle.z = position.z || 0;
      }
      if (handle.pan && Number.isFinite(handle.x + handle.y + handle.z))
        this.setPannerPosition(handle.pan, handle.x, handle.y, handle.z);
    };
    handle.setGain = (gain) => {
      handle.gainTarget = Math.max(0, +gain || 0);
    };
    handle.setPitch = (pitch) => {
      handle.pitchTarget = clamp(+pitch || 1, 0.25, 4);
    };
    handle.stop = (fade) => {
      if (!handle.alive) return;
      handle.alive = false;
      this.activeLoops.delete(handle);
      this.autoEnemyLoops.delete(handle);
      const fadeTime = fade ?? 0.18;
      const now = this.ctx.currentTime;
      try {
        handle.gain.gain.setValueAtTime(handle.gainCurrent, now);
        handle.gain.gain.linearRampToValueAtTime(0, now + fadeTime);
        if (handle.source) handle.source.stop(now + fadeTime + 0.03);
      } catch {}
      setTimeout(
        () => {
          try {
            if (handle.source) handle.source.disconnect();
            handle.gain.disconnect();
            if (handle.pan) handle.pan.disconnect();
          } catch {}
        },
        (fadeTime + 0.3) * 1e3,
      );
    };

    if (options.pos) handle.setPos(options.pos);

    this.whenBufferReady(name, 0, (buffer) => {
      if (!handle.alive) return;
      const source = this.ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.playbackRate.value = handle.pitchCurrent;
      source.connect(handle.gain);
      source.start(0, options.offset != null ? options.offset : this.random() * buffer.duration);
      handle.source = source;
    });

    this.activeLoops.add(handle);
    if (auto) {
      this.autoEnemyLoops.add(handle);
      if (!this.autoLoopsBlocked) {
        this.autoLoopsBlocked = true;
        for (const enemy of [...this.trackedEnemies.keys()]) this.releaseEnemyLoop(enemy);
      }
    }
    return handle;
  }

  // --------------------------------------------------------------------------
  // 自适应音乐层
  // --------------------------------------------------------------------------

  /** 所有音乐层缓冲就绪后，同步启动循环源。 */
  startMusicLayers() {
    if (this.music.on || !this.isRunning()) return;
    for (const name of MUSIC_LAYER_NAMES) if (!this.buffers.has(name + "#0")) return;
    const startTime = this.ctx.currentTime + 0.08;
    for (const name of MUSIC_LAYER_NAMES) {
      const gain = this.createGain(0);
      const source = this.ctx.createBufferSource();
      source.buffer = this.buffers.get(name + "#0");
      source.loop = true;
      source.connect(gain);
      gain.connect(this.buses.music);
      source.start(startTime);
      this.music.layers[name] = { gain, source, current: 0 };
    }
    this.music.on = true;
    this.music.startTime = startTime;
  }

  /** 不同游戏状态下的五条音乐层目标增益。 */
  musicMixForState(intensity) {
    if (this.gameState === "title") return [0.85, 0, 0, 0, 0.9];
    if (this.gameState === "intro") return [0.8, 0, 0, 0, 0.6];
    if (this.gameState === "dead") return [0.75, 0, 0, 0, 0];
    if (this.gameState === "complete") return [0.6, 0, 0, 0, 0.7];
    return [
      0.6 + 0.3 * intensity,
      smoothstep(0.05, 0.5, intensity) * 0.85,
      smoothstep(0.4, 0.8, intensity) * 0.95,
      smoothstep(0.62, 1, intensity) * 0.8,
      0,
    ];
  }

  /** 某个音乐层缓冲完成时尝试启动整套音乐。 */
  handleBufferReady(name) {
    const def = SOUND_DEFINITIONS[name];
    if (def && def.music) this.startMusicLayers();
  }

  // --------------------------------------------------------------------------
  // 环境声
  // --------------------------------------------------------------------------

  updateAmbience(dt, gainScale) {
    const interiorCompensation = 1 - 0.7 * this.interiorAmount;
    if ((this.ambienceTimers.fog -= dt) <= 0) {
      this.ambienceTimers.fog = 40 + this.random() * 30;
      const z = this.listenerPosition.z + (this.random() * 2 - 1) * 250;
      this.play("foghorn", {
        pos: [this.listenerPosition.x + 320, 8, z],
        ref: 400,
        gain: 0.34 * gainScale * interiorCompensation,
        pitch: this.random() < 0.3 ? 0.89 : 1,
        jitter: 0.01,
      });
    }
    if ((this.ambienceTimers.gull -= dt) <= 0) {
      this.ambienceTimers.gull = 9 + this.random() * 16;
      const angle = this.random() * 6.283;
      const radius = 35 + this.random() * 50;
      this.play("gull_cry", {
        pos: [
          this.listenerPosition.x + Math.cos(angle) * radius,
          14 + this.random() * 18,
          this.listenerPosition.z + Math.sin(angle) * radius,
        ],
        ref: radius,
        roll: 1,
        gain: (0.16 + this.random() * 0.16) * gainScale * interiorCompensation,
        jitter: 0.1,
      });
    }
    if ((this.ambienceTimers.hal -= dt) <= 0) {
      this.ambienceTimers.hal = 6 + this.random() * 11;
      this.play("halyard", {
        pos: [29 + this.random() * 8, 3 + this.random() * 6, -8 + this.random() * 32],
        ref: 16,
        roll: 0.5,
        gain: (0.3 + this.random() * 0.3) * gainScale * interiorCompensation,
        jitter: 0.08,
      });
    }
    if ((this.ambienceTimers.bang -= dt) <= 0) {
      this.ambienceTimers.bang = 28 + this.random() * 34;
      const angle = 1.6 + this.random() * 3.2;
      this.play("container_bang", {
        pos: [
          this.listenerPosition.x + Math.cos(angle) * 150,
          4,
          this.listenerPosition.z + Math.sin(angle) * 150,
        ],
        ref: 150,
        gain: (0.2 + this.random() * 0.16) * gainScale * interiorCompensation,
        jitter: 0.12,
      });
    }
  }

  // --------------------------------------------------------------------------
  // 敌人循环声
  // --------------------------------------------------------------------------

  trackEnemy(enemy) {
    if (
      !enemy ||
      this.autoLoopsBlocked ||
      this.trackedEnemies.has(enemy) ||
      enemy.alive === false
    )
      return;
    this.trackedEnemies.set(enemy, {
      handle: null,
      type: enemy.type === "hound" ? "hound" : "gull",
      lastX: enemy.pos ? enemy.pos.x : 0,
      lastY: enemy.pos ? enemy.pos.y : 0,
      lastZ: enemy.pos ? enemy.pos.z : 0,
      speed: 0,
      distance: 1e9,
      tune: 0.96 + this.random() * 0.1,
    });
  }

  releaseEnemyLoop(enemy) {
    const track = this.trackedEnemies.get(enemy);
    if (!track) return;
    if (track.handle) track.handle.stop(0.12);
    this.trackedEnemies.delete(enemy);
  }

  updateEnemyLoops(dt) {
    this.enemyLoopTimer -= dt;
    if (this.enemyLoopTimer <= 0 && this.autoLoopsBlocked) {
      this.enemyLoopTimer = 0.25;
      this.enemyScratch.length = 0;
      for (const handle of this.autoEnemyLoops) {
        handle.distance = Math.hypot(
          handle.x - this.listenerPosition.x,
          handle.y - this.listenerPosition.y,
          handle.z - this.listenerPosition.z,
        );
        this.enemyScratch.push(handle);
      }
      this.enemyScratch.sort((a, b) => a.distance - b.distance);
      for (let i = 0; i < this.enemyScratch.length; i++)
        this.enemyScratch[i].volumeTarget = i < 6 && this.enemyScratch[i].distance < 90 ? 1 : 0;
    }
    if (this.enemyLoopTimer <= 0) {
      this.enemyLoopTimer = 0.25;
      const enemies = this.host.enemies && this.host.enemies.list;
      if (Array.isArray(enemies))
        for (let i = 0; i < enemies.length; i++) {
          const enemy = enemies[i];
          if (enemy && enemy.alive !== false && !this.trackedEnemies.has(enemy))
            this.trackEnemy(enemy);
        }
      this.enemyScratch.length = 0;
      for (const [enemy, track] of this.trackedEnemies) {
        if (enemy.alive === false || (Array.isArray(enemies) && enemies.indexOf(enemy) < 0)) {
          this.releaseEnemyLoop(enemy);
          continue;
        }
        const position = enemy.pos;
        if (position) {
          track.distance = Math.hypot(
            position.x - this.listenerPosition.x,
            position.y - this.listenerPosition.y,
            position.z - this.listenerPosition.z,
          );
          this.enemyScratch.push(track);
        }
      }
      this.enemyScratch.sort((a, b) => a.distance - b.distance);
      for (let i = 0; i < this.enemyScratch.length; i++) {
        const track = this.enemyScratch[i];
        const wanted = i < 6 && track.distance < 90;
        if (wanted && !track.handle) {
          track.handle = this.loop(track.type === "gull" ? "gull_rotor" : "hound_servo", {
            pos: [track.lastX, track.lastY, track.lastZ],
            gain: 0,
            hrtf: true,
            fade: 5,
            _auto: true,
          });
        } else if (!wanted && track.handle) {
          track.handle.stop(0.25);
          track.handle = null;
        }
      }
    }
    for (const [enemy, track] of this.trackedEnemies) {
      const position = enemy.pos;
      if (!position) continue;
      if (dt > 0) {
        const speed =
          Math.hypot(position.x - track.lastX, position.y - track.lastY, position.z - track.lastZ) / dt;
        track.speed += (Math.min(speed, 30) - track.speed) * Math.min(1, dt * 5);
      }
      track.lastX = position.x;
      track.lastY = position.y;
      track.lastZ = position.z;
      if (!track.handle) continue;
      track.handle.setPos(position);
      if (track.type === "gull") {
        track.handle.setGain(1);
        track.handle.setPitch(
          track.tune * (0.94 + 0.3 * clamp(track.speed / 10, 0, 1)),
        );
      } else {
        const intensity = clamp(track.speed / 3, 0, 1);
        track.handle.setGain(0.3 + 0.5 * intensity);
        track.handle.setPitch(track.tune * (0.88 + 0.3 * intensity));
      }
    }
  }

  // --------------------------------------------------------------------------
  // 目标点继电器嗡鸣
  // --------------------------------------------------------------------------

  refreshObjectiveLoops() {
    for (const entry of this.objectiveLoops) entry.handle.stop(0.2);
    this.objectiveLoops = [];
    const objectives = this.host.level && this.host.level.objectives;
    if (!Array.isArray(objectives)) return;
    objectives.forEach((objective, index) => {
      if (!objective || !objective.pos) return;
      const position = {
        x: objective.pos.x,
        y: (objective.pos.y || 0) + 1.2,
        z: objective.pos.z,
      };
      this.objectiveLoops.push({
        id: objective.id,
        index,
        pos: position,
        handle: this.loop("relay_hum", {
          pos: [position.x, position.y, position.z],
          gain: 0.9,
        }),
      });
    });
  }

  cutObjectiveRelay(event) {
    event = event || {};
    let index = this.objectiveLoops.findIndex((entry) => event.id != null && entry.id === event.id);
    if (index < 0 && event.index != null)
      index = this.objectiveLoops.findIndex((entry) => entry.index === event.index);
    if (index >= 0) {
      const entry = this.objectiveLoops[index];
      entry.handle.stop(0.08);
      this.objectiveLoops.splice(index, 1);
      this.play("relay_cut", { pos: entry.pos, gain: 1 });
    } else {
      this.play("relay_cut", { gain: 0.8 });
    }
  }

  /** 事件坐标可能缺失或为向量对象，这里统一做安全判断。 */
  asVec3(value) {
    return value && typeof value.x === "number" ? value : null;
  }

  /** 室内外混合的枪声尾音。 */
  playRifleTail(gain) {
    const interior = this.interiorAmount;
    if (interior < 0.95)
      this.play("rifle_tail_out", { gain: gain * (1 - interior), jitter: 0.03 });
    if (interior > 0.05)
      this.play("rifle_tail_in", { gain: gain * interior, jitter: 0.03 });
    this.lastTailTime = this.ctx.currentTime;
  }

  // --------------------------------------------------------------------------
  // 游戏事件绑定
  // --------------------------------------------------------------------------

  bindEvent(eventName, handler) {
    if (!this.events || !this.events.on) return;
    this.events.on(eventName, (payload) => {
      try {
        handler(payload || {});
      } catch (error) {
        console.error("[audio] " + eventName, error);
      }
    });
  }

  bindEventHandlers() {
    this.bindEvent("weapon:fire", () => {
      this.rifleVariant = (this.rifleVariant + 1) & 3;
      this.play("rifle_shot", { variant: this.rifleVariant, gain: 1, jitter: 0.012 });
      const now = this.ctx.currentTime;
      this.lastShotTime = now;
      if (now - this.lastTailTime > 0.28) this.playRifleTail(1);
      this.musicDuck = Math.min(this.musicDuck, 0.55);
      if (this.danger > 0.3) this.danger = Math.min(1, this.danger + 0.015);
    });
    this.bindEvent("weapon:dry", () => this.play("rifle_dry", { gain: 0.9 }));
    this.bindEvent("weapon:reload", (payload) => {
      if (payload.phase === "magout") this.play("reload_magout");
      else if (payload.phase === "magin") this.play("reload_magin");
      else if (payload.phase === "bolt") this.play("reload_bolt");
      else if (payload.phase === "start") this.play("jump", { gain: 0.5, pitch: 1.3 });
    });
    this.bindEvent("weapon:melee", () => this.play("jump", { gain: 0.9, pitch: 1.2 }));
    this.bindEvent("shell:bounce", (payload) => {
      const now = this.ctx.currentTime;
      if (now - this.lastShellBounceTime < 0.04) return;
      this.lastShellBounceTime = now;
      if (payload.surface === "water") {
        this.play("impact_water", { pos: this.asVec3(payload.pos), gain: 0.25, pitch: 1.7 });
      } else {
        this.play("shell_bounce", {
          pos: this.asVec3(payload.pos),
          gain: payload.surface === "metal" ? 1 : 0.8,
          pitch: payload.surface === "metal" ? 1.12 : 1,
        });
      }
    });
    this.bindEvent("impact", (payload) => {
      const now = this.ctx.currentTime;
      if (now - this.lastImpactTime < 0.022) return;
      this.lastImpactTime = now;
      const point = this.asVec3(payload.point);
      const surface = payload.surface;
      if (payload.enemy) {
        this.play("impact_enemy", {
          pos: point,
          gain: payload.part === "weak" ? 1 : 0.85,
          pitch: payload.part === "weak" ? 1.25 : 1,
        });
        return;
      }
      if (
        payload.from === "enemy" &&
        point &&
        payload.dir &&
        typeof payload.dir.x === "number" &&
        now - this.lastWhizTime > 0.09
      ) {
        const direction = payload.dir;
        const lengthSquared =
          direction.x * direction.x + direction.y * direction.y + direction.z * direction.z || 1;
        const projection =
          ((this.listenerPosition.x - point.x) * direction.x +
            (this.listenerPosition.y - point.y) * direction.y +
            (this.listenerPosition.z - point.z) * direction.z) /
          lengthSquared;
        if (projection < -1.5) {
          const closestX = point.x + direction.x * projection;
          const closestY = point.y + direction.y * projection;
          const closestZ = point.z + direction.z * projection;
          const distance = Math.hypot(
            this.listenerPosition.x - closestX,
            this.listenerPosition.y - closestY,
            this.listenerPosition.z - closestZ,
          );
          if (distance < 3.2) {
            this.lastWhizTime = now;
            this.play("whiz", {
              pos: { x: closestX, y: closestY, z: closestZ },
              gain: clamp(1.15 - distance / 3.5, 0.3, 1),
              jitter: 0.1,
            });
          }
        }
      }
      this.play(IMPACT_SURFACE_SOUNDS[surface] || "impact_concrete", {
        pos: point,
        gain: payload.from === "enemy" ? 0.8 : 0.9,
        pitch: surface === "dirt" ? 0.8 : surface === "rubber" ? 0.7 : 1,
        jitter: 0.07,
      });
      if (
        now - this.lastRicochetTime > 0.22 &&
        ((surface === "metal" && this.random() < 0.24) ||
          (surface === "concrete" && this.random() < 0.07))
      ) {
        this.lastRicochetTime = now;
        this.play("ricochet", {
          pos: point,
          gain: 0.75,
          delay: 0.012,
          jitter: 0.12,
        });
      }
    });
    this.bindEvent("player:step", (payload) => {
      let surface = payload.surface || "concrete";
      try {
        if (
          payload.pos &&
          this.host.ground &&
          this.host.ground.isPuddle &&
          this.host.ground.isPuddle(payload.pos.x, payload.pos.z)
        )
          surface = "water";
      } catch {}
      this.play(FOOTSTEP_SURFACE_SOUNDS[surface] || "step_concrete", {
        gain: (payload.sprint ? 0.8 : 0.55) * (surface === "water" ? 0.9 : 1),
        pitch: (payload.sprint ? 1.05 : 1) * (surface === "wood" ? 1.18 : 1),
        jitter: 0.06,
      });
    });
    this.bindEvent("player:jump", () => this.play("jump", { gain: 0.8 }));
    this.bindEvent("player:land", (payload) => {
      const gain = clamp(0.35 + (Math.abs(payload.speed) || 4) / 10, 0.35, 1);
      this.play("land", { gain });
      if (payload.surface === "water" || payload.surface === "metal")
        this.play(FOOTSTEP_SURFACE_SOUNDS[payload.surface], { gain: gain * 0.8, pitch: 0.9 });
    });
    this.bindEvent("player:hit", (payload) => {
      const amount = +payload.amount || 10;
      const now = this.ctx.currentTime;
      this.play("hurt", { gain: clamp(0.5 + amount / 40, 0.5, 1), jitter: 0.08 });
      if (amount >= 6 && now - this.lastEarRingTime > 1.8) {
        this.lastEarRingTime = now;
        this.play("ear_ring", { gain: clamp(amount / 28, 0.3, 1), jitter: 0.02 });
      }
      this.muffle = Math.max(this.muffle, clamp(amount / 40, 0.2, 0.7));
      this.danger = Math.min(1, Math.max(this.danger, 0.6) + 0.15);
    });
    this.bindEvent("player:dead", () => {
      if (this.ctx.currentTime - this.lastDeathStingTime > 1) {
        this.lastDeathStingTime = this.ctx.currentTime;
        this.play("death", { gain: 1, jitter: 0 });
      }
      this.muffle = 1;
    });
    this.bindEvent("enemy:spawn", (payload) => this.trackEnemy(payload.enemy));
    this.bindEvent("enemy:alert", (payload) => {
      this.danger = Math.max(this.danger, 0.6);
      const now = this.ctx.currentTime;
      if (now - this.lastAlertTime < 0.12) return;
      this.lastAlertTime = now;
      const enemy = payload.enemy || {};
      this.play("alert", {
        pos: this.asVec3(enemy.pos) || this.asVec3(payload.pos),
        variant: enemy.type === "hound" ? 1 : 0,
        gain: 0.9,
      });
    });
    this.bindEvent("enemy:fire", (payload) => {
      const type = payload.type || (payload.enemy && payload.enemy.type);
      const position = this.asVec3(payload.pos) || (payload.enemy && this.asVec3(payload.enemy.pos));
      this.play(type === "hound" ? "hound_fire" : "gull_fire", {
        pos: position,
        gain: 1,
        jitter: 0.04,
      });
      this.danger = Math.min(1, Math.max(this.danger, 0.6) + 0.05);
    });
    this.bindEvent("enemy:step", (payload) => {
      if (payload.crash) {
        this.play("hound_step", { pos: this.asVec3(payload.pos), gain: 1, pitch: 0.72 });
        this.play("impact_metal", { pos: this.asVec3(payload.pos), gain: 0.8, pitch: 0.55 });
        return;
      }
      if (payload.type !== "gull")
        this.play("hound_step", {
          pos: this.asVec3(payload.pos),
          gain: clamp(0.6 + (+payload.speed || 2) * 0.1, 0.6, 1),
          jitter: 0.06,
        });
    });
    this.bindEvent("enemy:telegraph", (payload) => {
      const enemy = payload.enemy || {};
      const type = payload.type || enemy.type;
      const time = clamp(+payload.time || 0.55, 0.15, 1.5);
      this.play("telegraph", {
        pos: this.asVec3(payload.pos) || this.asVec3(enemy.pos),
        variant: type === "hound" ? 1 : 0,
        pitch: 0.55 / time,
        gain: payload.melee ? 0.7 : 1,
        jitter: 0,
      });
      this.danger = Math.max(this.danger, 0.6);
    });
    this.bindEvent("enemy:melee", (payload) => {
      const position = this.asVec3(payload.pos) || (payload.enemy && this.asVec3(payload.enemy.pos));
      this.play("hound_step", { pos: position, gain: 1, pitch: 0.8 });
      this.play("impact_metal", { pos: position, gain: 0.9, pitch: 0.7 });
      this.play("hurt", { gain: 0.6 });
    });
    this.bindEvent("enemy:killed", (payload) => {
      const enemy = payload.enemy;
      const type = payload.type || (enemy && enemy.type);
      const position = this.asVec3(payload.pos) || (enemy && this.asVec3(enemy.pos));
      if (enemy) this.releaseEnemyLoop(enemy);
      this.play(type === "hound" ? "hound_die" : "gull_die", {
        pos: position,
        gain: 1,
        jitter: 0.05,
      });
    });
    this.bindEvent("explosion", (payload) => {
      const size = clamp(+payload.size || 1, 0.3, 3);
      const position = this.asVec3(payload.pos);
      this.play("explosion", {
        pos: position,
        gain: clamp(0.6 + 0.25 * size, 0.5, 1.1),
        pitch: clamp(1.12 - 0.1 * size, 0.8, 1.15),
        jitter: 0.04,
      });
      if (position) {
        const distance = Math.hypot(
          position.x - this.listenerPosition.x,
          position.y - this.listenerPosition.y,
          position.z - this.listenerPosition.z,
        );
        this.muffle = Math.max(this.muffle, clamp(1 - (distance - 5) / 10, 0, 0.8));
      }
      this.danger = Math.max(this.danger, 0.6);
      this.musicDuck = Math.min(this.musicDuck, 0.4);
    });
    this.bindEvent("objective:done", (payload) => {
      this.cutObjectiveRelay(payload);
      this.play("objective", { delay: 0.35, gain: 1, jitter: 0 });
    });
    this.bindEvent("objective:all", () =>
      this.play("objective_all", { delay: 2.2, gain: 1, jitter: 0 }),
    );
    this.bindEvent("extraction:reached", () => this.triggerCompleteSting());
    this.bindEvent("thunder", (payload) => {
      const intensity = clamp(payload.intensity != null ? +payload.intensity : 0.6, 0.1, 1);
      this.play("thunder", {
        variant: intensity > 0.6 ? 1 : 0,
        delay: 0.5 + (1 - intensity) * 2 + this.random() * 0.6,
        gain: 0.35 + 0.65 * intensity,
        jitter: 0.1,
      });
    });
    this.bindEvent("ui:click", () => this.play("ui_click"));
    this.bindEvent("ui:hover", () => this.play("ui_hover"));
    this.bindEvent("game:state", (payload) => {
      const previous = this.gameState;
      this.gameState = payload.state || this.gameState;
      if (this.gameState === "playing" && previous !== "paused") {
        this.danger = 0;
        this.muffle = 0;
        this.refreshObjectiveLoops();
        for (const enemy of [...this.trackedEnemies.keys()])
          if (enemy.alive === false) this.releaseEnemyLoop(enemy);
      }
      if (this.gameState === "complete") this.triggerCompleteSting();
      if (this.gameState === "paused") this.paused = true;
      else if (previous === "paused") this.paused = false;
    });
  }

  triggerCompleteSting() {
    const now = this.ctx.currentTime;
    if (now - this.lastDeathStingTime <= 6) return;
    this.lastDeathStingTime = now;
    this.play("complete", { gain: 1, jitter: 0 });
  }

  // --------------------------------------------------------------------------
  // 生命周期与每帧更新
  // --------------------------------------------------------------------------

  resume() {
    this.audioUnlocked = true;
    if (this.ctx.state !== "running" && this.ctx.state !== "closed") {
      try {
        const promise = this.ctx.resume();
        if (promise && promise.catch) promise.catch(() => {});
      } catch {}
    }
  }

  /**
   * 每帧更新：监听者姿态、室内检测、总线增益、环境声、敌人循环声、
   * 音乐层混合以及所有循环声的平滑参数。
   */
  update(deltaTime) {
    deltaTime = Math.min(Math.max(+deltaTime || 0, 0), 0.25);
    const camera = this.host.camera;
    const listener = this.ctx.listener;
    if (camera && camera.matrixWorld) {
      const elements = camera.matrixWorld.elements;
      this.listenerPosition.x = elements[12];
      this.listenerPosition.y = elements[13];
      this.listenerPosition.z = elements[14];
      if (
        Number.isFinite(
          this.listenerPosition.x +
            this.listenerPosition.y +
            this.listenerPosition.z +
            elements[8] +
            elements[4],
        )
      ) {
        if (listener.positionX) {
          listener.positionX.value = this.listenerPosition.x;
          listener.positionY.value = this.listenerPosition.y;
          listener.positionZ.value = this.listenerPosition.z;
          listener.forwardX.value = -elements[8];
          listener.forwardY.value = -elements[9];
          listener.forwardZ.value = -elements[10];
          listener.upX.value = elements[4];
          listener.upY.value = elements[5];
          listener.upZ.value = elements[6];
        } else {
          listener.setPosition(
            this.listenerPosition.x,
            this.listenerPosition.y,
            this.listenerPosition.z,
          );
          listener.setOrientation(
            -elements[8],
            -elements[9],
            -elements[10],
            elements[4],
            elements[5],
            elements[6],
          );
        }
      }
    }

    const interiorBoxes = this.host.level && this.host.level.interiorBoxes;
    if (Array.isArray(interiorBoxes) && interiorBoxes.length) {
      let inside = 0;
      for (let i = 0; i < interiorBoxes.length; i++) {
        const box = interiorBoxes[i];
        if (
          box &&
          box.min &&
          box.max &&
          this.listenerPosition.x > box.min.x &&
          this.listenerPosition.x < box.max.x &&
          this.listenerPosition.y > box.min.y - 0.5 &&
          this.listenerPosition.y < box.max.y &&
          this.listenerPosition.z > box.min.z &&
          this.listenerPosition.z < box.max.z
        ) {
          inside = 1;
          break;
        }
      }
      this.interiorTarget = inside;
    }

    const smooth = (factor) => 1 - Math.exp(-deltaTime * factor);
    this.interiorAmount += (this.interiorTarget - this.interiorAmount) * smooth(3);
    this.outdoorSend.gain.value = 1 - 0.9 * this.interiorAmount;
    this.interiorSend.gain.value = this.interiorAmount;

    if (!this.isRunning()) return;

    this.startMusicLayers();
    const now = this.ctx.currentTime;
    if (this.lastShotTime > this.lastTailTime + 0.02 && now - this.lastShotTime > 0.1)
      this.playRifleTail(0.9);

    const active = this.gameState === "playing" || this.gameState === "intro";

    this.ambienceGain +=
      ((this.paused
        ? 0
        : this.gameState === "title"
          ? 0.6
          : this.gameState === "dead"
            ? 0.7
            : 1) -
        this.ambienceGain) *
      smooth(1.2);
    this.interiorGainScale +=
      ((this.paused ? 0 : 1) - this.interiorGainScale) * smooth(12);
    this.interiorGain.gain.value = this.interiorGainScale;

    this.muffle +=
      ((this.gameState === "dead" ? 0.85 : 0) - this.muffle) *
      smooth(this.gameState === "dead" ? 3 : 0.9);
    this.muffleFilter.frequency.value = 2e4 * Math.pow(0.03, clamp(this.muffle, 0, 1));
    this.outputGain.gain.value = this.volume;

    this.windTimer -= deltaTime;
    if (this.windTimer <= 0) {
      this.windTimer = 3 + this.random() * 6;
      this.windTarget = 0.12 + this.random() * 0.88;
    }
    this.windLevel += (this.windTarget - this.windLevel) * smooth(0.5);

    this.ambienceLoops.rain.setGain(
      this.ambienceGain * (1 - 0.93 * this.interiorAmount) * 0.95,
    );
    this.ambienceLoops.rainInterior.setGain(this.ambienceGain * this.interiorAmount * 0.95);
    this.ambienceLoops.wind.setGain(
      this.ambienceGain * (0.3 + 0.7 * this.windLevel) * (1 - 0.65 * this.interiorAmount) * 0.75,
    );
    this.ambienceLoops.wind.setPitch(0.9 + 0.25 * this.windLevel);
    this.ambienceLoops.sea.setGain(this.ambienceGain * (1 - 0.5 * this.interiorAmount) * 1);
    this.ambienceLoops.sea.setPos([33, -1, clamp(this.listenerPosition.z, -28, 26)]);

    if (
      !this.paused &&
      (active || this.gameState === "title" || this.gameState === "complete")
    )
      this.updateAmbience(deltaTime, this.gameState === "title" ? 0.7 : 1);
    if (!this.paused) this.updateEnemyLoops(deltaTime);
    this.danger = Math.max(
      0,
      this.danger - deltaTime * (this.trackedEnemies.size ? 0.045 : 0.14),
    );

    const intensityTarget =
      active || this.paused
        ? Math.max(
            this.manualIntensity,
            this.autoIntensity ? Math.max(0.15, this.danger) : 0,
          )
        : 0;
    this.intensityLevel += (intensityTarget - this.intensityLevel) * smooth(2);
    this.musicDuck += (1 - this.musicDuck) * smooth(3.5);
    this.musicBus.gain.value = this.musicDuck * (this.paused ? 0.45 : 1);

    if (this.music.on) {
      const mix = this.musicMixForState(this.intensityLevel);
      const factor = smooth(1 / 0.5);
      for (let i = 0; i < MUSIC_LAYER_NAMES.length; i++) {
        const layer = this.music.layers[MUSIC_LAYER_NAMES[i]];
        layer.current += (mix[i] - layer.current) * factor;
        layer.gain.gain.value = layer.current;
      }
    }

    for (const handle of this.activeLoops) {
      handle.volumeCurrent += (handle.volumeTarget - handle.volumeCurrent) * smooth(4);
      handle.gainCurrent +=
        (handle.gainTarget * handle.volumeCurrent - handle.gainCurrent) * smooth(handle.fadeRate);
      handle.gain.gain.value = handle.gainCurrent;
      if (handle.source && Math.abs(handle.pitchTarget - handle.pitchCurrent) > 1e-4) {
        handle.pitchCurrent += (handle.pitchTarget - handle.pitchCurrent) * smooth(8);
        handle.source.playbackRate.value = handle.pitchCurrent;
      }
    }
  }

  // --------------------------------------------------------------------------
  // 离线自检
  // --------------------------------------------------------------------------

  async selfTest(options) {
    options = options || {};
    await this.ready;
    const sampleRate = this.ctx.sampleRate;
    const seconds = options.seconds || 10;
    const offlineContext = new OfflineAudioContext(2, sampleRate * seconds, sampleRate);
    const handlers = new Map();
    const events = {
      on(eventName, handler) {
        if (!handlers.has(eventName)) handlers.set(eventName, []);
        handlers.get(eventName).push(handler);
      },
      emit(eventName, payload) {
        for (const handler of handlers.get(eventName) || []) handler(payload);
      },
    };
    const identityMatrix = new Float32Array(16);
    identityMatrix[0] = identityMatrix[5] = identityMatrix[10] = identityMatrix[15] = 1;
    identityMatrix[13] = 1.7;
    const enemies = [
      { type: "gull", alive: true, pos: { x: 6, y: 4, z: -9 } },
      { type: "hound", alive: true, pos: { x: -8, y: 0, z: -14 } },
      { type: "gull", alive: true, pos: { x: 0, y: 5, z: -30 } },
    ];
    const interiorBox = {
      min: { x: -99, y: -9, z: -99 },
      max: { x: 99, y: 99, z: 99 },
    };
    const testHost = {
      events,
      params: {},
      camera: { matrixWorld: { elements: identityMatrix } },
      enemies: { list: [] },
      level: {
        interiorBoxes: options.interior
          ? [interiorBox]
          : [{ min: { x: 500, y: 0, z: 500 }, max: { x: 501, y: 1, z: 501 } }],
        objectives: [{ id: "A", pos: { x: 4, y: 0, z: 3 } }],
      },
    };
    const system = new AudioSystem(testHost, offlineContext, {
      offline: true,
      buffers: this.buffers,
    });
    const step = 0.02;
    let steps = 0;
    const simulate = (stepIndex) => {
      const time = stepIndex * step;
      if (stepIndex === 0) events.emit("game:state", { state: "playing" });
      if (time < 3 && stepIndex % 23 === 0)
        events.emit("player:step", { surface: "concrete", sprint: false });
      if (stepIndex === 150) {
        for (const enemy of enemies) {
          testHost.enemies.list.push(enemy);
          events.emit("enemy:spawn", { enemy });
        }
        events.emit("enemy:alert", { enemy: enemies[0] });
        system.setIntensity(1);
      }
      if (time >= 3 && time < 6) {
        if (stepIndex % 4 === 0 && (time < 4.2 || time > 4.8)) {
          events.emit("weapon:fire", {});
          events.emit("impact", {
            point: { x: 4, y: 1, z: -12 },
            surface: stepIndex % 8 ? "metal" : "concrete",
            from: "player",
          });
          events.emit("shell:bounce", {
            pos: { x: 0.6, y: 0, z: 0.2 },
            surface: "concrete",
          });
        }
        if (stepIndex % 13 === 0)
          events.emit("enemy:fire", { enemy: enemies[0], pos: enemies[0].pos, type: "gull" });
        if (stepIndex % 17 === 0)
          events.emit("enemy:fire", { enemy: enemies[1], pos: enemies[1].pos, type: "hound" });
        if (stepIndex % 25 === 0)
          events.emit("enemy:step", { pos: enemies[1].pos, type: "hound" });
      }
      if (stepIndex === 300)
        events.emit("explosion", { pos: { x: 3, y: 0, z: -5 }, size: 1.5 });
      if (stepIndex === 350) events.emit("player:hit", { amount: 20 });
      if (stepIndex === 360) {
        enemies[0].alive = false;
        events.emit("enemy:killed", {
          enemy: enemies[0],
          pos: enemies[0].pos,
          type: "gull",
        });
      }
      if (stepIndex === 400) {
        events.emit("objective:done", { id: "A", index: 0, total: 3 });
        system.setIntensity(0.15);
      }
    };
    for (let stepIndex = 1; stepIndex * step < seconds - 0.01; stepIndex++)
      offlineContext.suspend(stepIndex * step).then(() => {
        simulate(stepIndex);
        system.update(step);
        steps++;
        offlineContext.resume();
      });
    simulate(0);
    system.update(step);
    const renderStart = performance.now();
    const rendered = await offlineContext.startRendering();
    const renderMs = performance.now() - renderStart;
    const report = {
      interior: !!options.interior,
      renderMs: Math.round(renderMs),
      steps,
      peak: 0,
      over: 0,
      nan: 0,
      rmsDb: [],
      inst: system.debug(),
    };
    const left = rendered.getChannelData(0);
    const right = rendered.getChannelData(1);
    const chunkLength = Math.round(sampleRate / 2);
    for (let chunk = 0; chunk * chunkLength < left.length; chunk++) {
      let energy = 0;
      for (
        let sampleIndex = chunk * chunkLength;
        sampleIndex < (chunk + 1) * chunkLength && sampleIndex < left.length;
        sampleIndex++
      ) {
        const leftSample = left[sampleIndex];
        const rightSample = right[sampleIndex];
        if (!(Math.abs(leftSample) < 1e9) || !(Math.abs(rightSample) < 1e9)) report.nan++;
        const amplitude = Math.max(Math.abs(leftSample), Math.abs(rightSample));
        if (amplitude > report.peak) report.peak = amplitude;
        if (amplitude >= 0.999) report.over++;
        energy += leftSample * leftSample + rightSample * rightSample;
      }
      report.rmsDb.push(+(10 * Math.log10(energy / (2 * chunkLength) + 1e-12)).toFixed(1));
    }
    report.peak = +report.peak.toFixed(3);
    return report;
  }

  // --------------------------------------------------------------------------
  // 公开控制接口
  // --------------------------------------------------------------------------

  setIntensity(value) {
    this.manualIntensity = clamp(+value || 0, 0, 1);
  }

  setInterior(value) {
    this.interiorTarget = clamp(+value || 0, 0, 1);
  }

  setVolume(value) {
    this.volume = clamp(+value, 0, 1);
    if (!Number.isFinite(this.volume)) this.volume = 0.9;
    this.outputGain.gain.value = this.volume;
  }

  setPaused(value) {
    this.paused = !!value;
  }

  get intensity() {
    return this.intensityLevel;
  }

  get interior() {
    return this.interiorAmount;
  }

  debug() {
    let voices = 0;
    const now = this.ctx.currentTime;
    for (const bus in this.voicePools)
      for (const voice of this.voicePools[bus]) if (voice.end > now) voices++;
    return {
      state: this.ctx.state,
      sampleRate: this.ctx.sampleRate,
      buffers: this.bufferCount,
      queued: this.preloadQueue.length,
      genMs: Math.round(this.generationMs),
      bootMs: Math.round(this.bootMs),
      voices,
      loops: this.activeLoops.size,
      tracked: this.trackedEnemies.size,
      music: this.music.on,
      intensity: +this.intensityLevel.toFixed(2),
      interior: +this.interiorAmount.toFixed(2),
      gameState: this.gameState,
      reverb: [!!this.outdoorConvolver.buffer, !!this.shedConvolver.buffer],
    };
  }
}
