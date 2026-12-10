// 断潮 · player/player.js
// 第一人称玩家控制器（移动、跳跃、镜头、后坐力与受伤反馈）与战斗射线结算系统。

import * as THREE from "../vendor/three.module.js";
import {
  clamp01,
  PLAYER_METRICS,
  clamp,
  lerp,
  damp,
  WORLD_BOUNDS,
  smoothstep,
} from "../core/config.js";

/** 玩家移动与镜头手感参数。 */
const PLAYER_TUNING = {
  walk: 3.8,
  sprint: 6.4,
  crouch: 1.9,
  ads: 2.4,
  accelGround: 34,
  decelGround: 26,
  accelAir: 9,
  gravity: 21,
  jumpApex: 1,
  coyote: 0.12,
  jumpBuffer: 0.13,
  standHeight: PLAYER_METRICS.height,
  crouchHeight: 1.15,
  eyeRate: 11,
  stride: {
    walk: 1.55,
    sprint: 2.1,
    crouch: 1.05,
  },
  bobY: 0.024,
  bobX: 0.013,
  bobSprint: 1.9,
  bobAds: 0.22,
  rollStrafe: 0.02,
  landDip: 0.36,
  landDipMax: 0.2,
  fovSprint: 6,
  fovAds: 52,
  adsLook: 0.6,
  regenDelay: 4,
  regenRate: 25,
  recoilKeep: 0.35,
  recoilApply: 34,
  recoilRecover: 6.5,
  recoilHold: 0.09,
  shakeDecay: 1.7,
  shakePitch: 0.03,
  shakeYaw: 0.03,
  shakeRoll: 0.045,
  pitchLimit: 1.5,
};

/** 起跳初速度：由重力与跳跃顶点高度反推。 */
const JUMP_SPEED = Math.sqrt(2 * PLAYER_TUNING.gravity * PLAYER_TUNING.jumpApex);

/** 战斗结算复用的临时向量（与原实现一致，全局共享）。 */
const tempPosition = new THREE.Vector3();
const tempHit = new THREE.Vector3();

export class PlayerController {
  constructor(ctx) {
    this.ctx = ctx;
    this.camera = ctx.camera;
    this.emptyPost = {};

    // 公开状态
    this.pos = new THREE.Vector3();
    this.eye = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.forward = new THREE.Vector3(0, 0, -1);
    this.yaw = 0;
    this.pitch = 0;
    this.health = 100;
    this.maxHealth = 100;
    this.alive = true;
    this.onGround = true;
    this.sprinting = false;
    this.crouching = false;
    this.ads = 0;
    this.speed = 0;
    this.enabled = true;
    this.invulnerable = false;
    this.baseFov = PLAYER_METRICS.fov;
    this.hurtPulse = 0;
    this.lookScale = 1;
    this.lastSafe = new THREE.Vector3();
    this.tuning = PLAYER_TUNING;

    // 内部状态
    this.eyeHeight = PLAYER_METRICS.eye;
    this.capsuleHeight = PLAYER_TUNING.standHeight;
    this.coyoteTimer = 0;
    this.jumpBuffer = 0;
    this.wasOnGround = true;
    this.airborneTime = 0;
    this.fallSpeed = 0;
    this.bobPhase = 0;
    this.bobIntensity = 0;
    this.bobOffsetX = 0;
    this.bobOffsetY = 0;
    this.cameraRoll = 0;
    this.landDip = { x: 0, v: 0 };
    this.recoilPitch = 0;
    this.recoilYaw = 0;
    this.appliedRecoilPitch = 0;
    this.appliedRecoilYaw = 0;
    this.recoilHoldTimer = 0;
    this.shake = 0;
    this.shakeTime = 0;
    this.regenTimer = 99;
    this.hurtPulseInternal = 0;
    this.lowHealth = 0;
    this.deadTime = 0;
    this.currentFov = PLAYER_METRICS.fov;
    this.adsValue = 0;
    this.surface = "concrete";
    this.moveVelocity = new THREE.Vector3();
    this.lookEuler = new THREE.Euler(0, 0, 0, "YXZ");

    this.ctx.events.on("explosion", (payload) => {
      if (!payload || !payload.pos) return;
      const distance = this.eye.distanceTo(payload.pos);
      const size = payload.size || 1;
      const amount = clamp01(1 - distance / (14 + size * 10)) * (0.35 + 0.35 * size);
      if (amount > 0.01) this.addShake(amount);
    });
  }

  /** 后处理参数对象；渲染器尚未就绪时退化为空对象。 */
  getPost() {
    return (this.ctx.render && this.ctx.render.post) || this.emptyPost;
  }

  reset(spawn) {
    const start =
      spawn ||
      (this.ctx.level && this.ctx.level.playerStart) || {
        pos: new THREE.Vector3(),
        yaw: 0,
      };
    this.pos.copy(start.pos);
    this.yaw = start.yaw || 0;
    this.pitch = 0;
    this.vel.set(0, 0, 0);
    this.health = this.maxHealth;
    this.alive = true;
    this.onGround = true;
    this.sprinting = false;
    this.crouching = false;
    this.invulnerable = false;
    this.speed = 0;
    this.eyeHeight = PLAYER_METRICS.eye;
    this.capsuleHeight = PLAYER_TUNING.standHeight;
    this.coyoteTimer = 0;
    this.jumpBuffer = 0;
    this.wasOnGround = true;
    this.airborneTime = 0;
    this.fallSpeed = 0;
    this.bobPhase = 0;
    this.bobIntensity = 0;
    this.bobOffsetX = this.bobOffsetY = 0;
    this.cameraRoll = 0;
    this.landDip.x = this.landDip.v = 0;
    this.recoilPitch = this.recoilYaw = this.appliedRecoilPitch = this.appliedRecoilYaw = 0;
    this.recoilHoldTimer = 0;
    this.shake = 0;
    this.regenTimer = 99;
    this.hurtPulseInternal = 0;
    this.lowHealth = 0;
    this.deadTime = 0;
    this.hurtPulse = 0;
    this.lastSafe.copy(this.pos);

    const post = this.getPost();
    post.damage = 0;
    post.lowHealth = 0;
    post.ads = 0;
    this.updateCamera(0);
  }

  damage(amount, fromPos) {
    if (!this.alive || this.invulnerable || !(amount > 0)) return;
    this.health = Math.max(0, this.health - amount);
    this.regenTimer = 0;
    this.hurtPulseInternal = Math.min(1, this.hurtPulseInternal + 0.35 + amount / 40);
    this.addShake(0.22 + amount / 70);
    this.ctx.events.emit("player:hit", {
      amount,
      fromPos,
    });
    if (this.health <= 0) {
      this.alive = false;
      this.deadTime = 0;
      this.sprinting = false;
      this.ctx.events.emit("player:dead", {});
    }
  }

  heal(amount) {
    if (this.alive) this.health = Math.min(this.maxHealth, this.health + amount);
  }

  addRecoil(pitchDelta = 0, yawDelta = 0) {
    const keep = PLAYER_TUNING.recoilKeep;
    this.pitch = clamp(this.pitch + pitchDelta * keep, -PLAYER_TUNING.pitchLimit, PLAYER_TUNING.pitchLimit);
    this.yaw += yawDelta * keep;
    this.recoilPitch += pitchDelta * (1 - keep);
    this.recoilYaw += yawDelta * (1 - keep);
    this.recoilPitch = clamp(this.recoilPitch, -0.3, 0.3);
    this.recoilYaw = clamp(this.recoilYaw, -0.2, 0.2);
    this.recoilHoldTimer = PLAYER_TUNING.recoilHold;
  }

  addShake(amount = 0.3) {
    this.shake = Math.min(1, this.shake + amount);
  }

  setFov(fov) {
    this.baseFov = clamp(+fov || PLAYER_METRICS.fov, 55, 100);
  }

  /** 头顶是否还有空间站起（非蹲伏）。 */
  canStand() {
    const boxes = this.ctx.physics && this.ctx.physics.boxes;
    if (!boxes) return true;
    const radius = PLAYER_METRICS.radius * 0.9;
    const low = this.pos.y + PLAYER_TUNING.crouchHeight - 0.05;
    const high = this.pos.y + PLAYER_TUNING.standHeight;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      if (box.bulletOnly) continue;
      if (
        this.pos.x + radius < box.min.x ||
        this.pos.x - radius > box.max.x ||
        this.pos.z + radius < box.min.z ||
        this.pos.z - radius > box.max.z
      )
        continue;
      if (box.min.y < high && box.max.y > low) return false;
    }
    return true;
  }

  /** 当前脚下地表类型：水洼优先，其次物理返回值与关卡查询。 */
  getGroundSurface() {
    const x = this.pos.x;
    const z = this.pos.z;
    try {
      if (this.ctx.ground && this.ctx.ground.isPuddle && this.pos.y < 0.05 && this.ctx.ground.isPuddle(x, z))
        return "water";
    } catch {}
    if (this.surface && this.surface !== "concrete") return this.surface;
    try {
      return (
        (this.ctx.level && this.ctx.level.groundSurfaceAt && this.ctx.level.groundSurfaceAt(x, z)) ||
        this.surface ||
        "concrete"
      );
    } catch {
      return this.surface || "concrete";
    }
  }

  update(dt) {
    const input = this.ctx.input;
    const weapon = this.ctx.weapon || {};

    if (weapon.stub || typeof weapon.ads !== "number") {
      this.adsValue = damp(this.adsValue, this.enabled && input.ads ? 1 : 0, 14, dt);
      this.ads = this.adsValue;
    } else {
      this.ads = clamp01(weapon.ads);
    }

    if (!this.alive) {
      this.deadTime += dt;
      this.updateDead(dt);
      this.updateCamera(dt);
      this.updatePostEffects(dt);
      return;
    }

    const enabled = this.enabled;
    this.lookScale = lerp(1, PLAYER_TUNING.adsLook, this.ads);
    if (enabled) {
      this.yaw -= input.look.dx * this.lookScale;
      this.pitch = clamp(
        this.pitch - input.look.dy * this.lookScale,
        -PLAYER_TUNING.pitchLimit,
        PLAYER_TUNING.pitchLimit,
      );
      if (this.yaw > Math.PI * 4 || this.yaw < -Math.PI * 4) this.yaw %= Math.PI * 2;
    }

    if (enabled && input.crouch) this.crouching = true;
    else if (this.crouching && this.canStand()) this.crouching = false;
    this.capsuleHeight = this.crouching ? PLAYER_TUNING.crouchHeight : PLAYER_TUNING.standHeight;

    const moveInputX = enabled ? input.move.x : 0;
    const moveInputY = enabled ? input.move.y : 0;
    const hasMoveInput = moveInputX * moveInputX + moveInputY * moveInputY > 0.01;
    const wantsSprint =
      enabled &&
      input.sprint &&
      moveInputY > 0.55 &&
      Math.abs(moveInputX) < 0.6 &&
      !this.crouching &&
      this.ads < 0.35 &&
      !input.fire;

    this.sprinting =
      (wantsSprint && this.onGround && this.speed > PLAYER_TUNING.walk * 0.6) ||
      (wantsSprint && !this.onGround && this.sprinting);

    let targetSpeed = PLAYER_TUNING.walk;
    if (this.crouching) targetSpeed = PLAYER_TUNING.crouch;
    else if (wantsSprint) targetSpeed = PLAYER_TUNING.sprint;
    targetSpeed = lerp(targetSpeed, Math.min(targetSpeed, PLAYER_TUNING.ads), this.ads);
    if (moveInputY < 0) targetSpeed *= lerp(1, 0.82, -moveInputY);

    const sinYaw = Math.sin(this.yaw);
    const cosYaw = Math.cos(this.yaw);
    this.moveVelocity
      .set(moveInputX * cosYaw - moveInputY * sinYaw, 0, -moveInputX * sinYaw - moveInputY * cosYaw)
      .multiplyScalar(targetSpeed);

    const accel = this.onGround
      ? hasMoveInput
        ? PLAYER_TUNING.accelGround
        : PLAYER_TUNING.decelGround
      : hasMoveInput
        ? PLAYER_TUNING.accelAir
        : 0.6;
    let deltaX = this.moveVelocity.x - this.vel.x;
    let deltaZ = this.moveVelocity.z - this.vel.z;
    if (!this.onGround && !hasMoveInput) {
      deltaX = -this.vel.x;
      deltaZ = -this.vel.z;
    }
    const deltaLength = Math.hypot(deltaX, deltaZ);
    const maxDelta = accel * dt;
    if (deltaLength <= maxDelta || deltaLength < 1e-6) {
      if (this.onGround || hasMoveInput) {
        this.vel.x = this.moveVelocity.x;
        this.vel.z = this.moveVelocity.z;
      }
    } else {
      this.vel.x += (deltaX / deltaLength) * maxDelta;
      this.vel.z += (deltaZ / deltaLength) * maxDelta;
    }

    this.coyoteTimer = this.onGround ? PLAYER_TUNING.coyote : Math.max(0, this.coyoteTimer - dt);
    this.jumpBuffer =
      enabled && input.pressed("jump") ? PLAYER_TUNING.jumpBuffer : Math.max(0, this.jumpBuffer - dt);
    if (
      this.jumpBuffer > 0 &&
      this.coyoteTimer > 0 &&
      (!this.crouching || this.canStand())
    ) {
      this.vel.y = JUMP_SPEED;
      this.jumpBuffer = 0;
      this.coyoteTimer = 0;
      this.onGround = false;
      this.crouching = false;
      this.capsuleHeight = PLAYER_TUNING.standHeight;
      this.ctx.events.emit("player:jump", {
        pos: this.pos,
      });
    }

    this.vel.y -= PLAYER_TUNING.gravity * dt * 0.5;
    if (this.vel.y < -40) this.vel.y = -40;

    const impactVelocity = this.vel.y;
    const moveResult =
      this.ctx.physics.moveCapsule(
        this.pos,
        this.vel,
        dt,
        PLAYER_METRICS.radius,
        this.capsuleHeight,
        this.wasOnGround,
      ) || {};
    if (!moveResult.onGround) this.vel.y -= PLAYER_TUNING.gravity * dt * 0.5;

    const bounds = this.ctx.physics.bounds;
    if (bounds) {
      this.pos.x = clamp(this.pos.x, bounds.min.x + 0.4, bounds.max.x - 0.4);
      this.pos.z = clamp(this.pos.z, bounds.min.z + 0.4, bounds.max.z - 0.4);
    }

    this.onGround = !!moveResult.onGround;
    if (moveResult.surface) this.surface = moveResult.surface;

    if (this.onGround) {
      if (!this.wasOnGround && this.airborneTime > 0.12) {
        const landSpeed = Math.max(0, -impactVelocity, this.fallSpeed);
        this.landDip.v -= Math.min(landSpeed * PLAYER_TUNING.landDip, 3.2);
        if (landSpeed > 7.5) this.addShake(Math.min(0.5, (landSpeed - 7.5) * 0.06));
        this.ctx.events.emit("player:land", {
          speed: landSpeed,
          surface: this.getGroundSurface(),
          pos: this.pos,
        });
        if (landSpeed > 13) this.damage((landSpeed - 13) * 7, null);
        this.bobPhase = 0.35;
      }
      this.airborneTime = 0;
      this.fallSpeed = 0;
      if (this.pos.x <= WORLD_BOUNDS.quayX - 1.2 && this.pos.y > -0.5) this.lastSafe.copy(this.pos);
    } else {
      this.airborneTime += dt;
      this.fallSpeed = Math.max(this.fallSpeed, -this.vel.y);
    }

    this.wasOnGround = this.onGround;
    if (this.pos.y < WORLD_BOUNDS.seaY - 2.2) {
      this.pos.copy(this.lastSafe);
      this.vel.set(0, 0, 0);
      this.onGround = true;
      this.wasOnGround = true;
      this.shake = 0.6;
      this.yaw += Math.PI;
      this.damage(12, null);
      this.ctx.events.emit("player:rescued", {});
    }

    this.speed = Math.hypot(this.vel.x, this.vel.z);

    const stride = this.crouching
      ? PLAYER_TUNING.stride.crouch
      : this.sprinting
        ? PLAYER_TUNING.stride.sprint
        : PLAYER_TUNING.stride.walk;
    if (this.onGround && this.speed > 0.5) {
      const previousPhase = this.bobPhase;
      this.bobPhase += (this.speed * dt) / stride;
      if (Math.floor(this.bobPhase) > Math.floor(previousPhase)) {
        this.ctx.events.emit("player:step", {
          surface: this.getGroundSurface(),
          sprint: this.sprinting,
          pos: this.pos,
        });
      }
    } else if (this.onGround) {
      this.bobPhase = damp(this.bobPhase, Math.round(this.bobPhase), 8, dt);
    }

    const bobTarget = this.onGround
      ? clamp01(this.speed / PLAYER_TUNING.walk) *
        (this.sprinting ? PLAYER_TUNING.bobSprint : 1) *
        lerp(1, PLAYER_TUNING.bobAds, this.ads) *
        (this.crouching ? 0.7 : 1)
      : 0;
    this.bobIntensity = damp(this.bobIntensity, bobTarget, 9, dt);
    this.bobOffsetY = -Math.cos(this.bobPhase * Math.PI * 2) * PLAYER_TUNING.bobY * this.bobIntensity;
    this.bobOffsetX = Math.sin(this.bobPhase * Math.PI) * PLAYER_TUNING.bobX * this.bobIntensity;

    const strafeVelocity = this.vel.x * cosYaw - this.vel.z * sinYaw;
    this.cameraRoll = damp(
      this.cameraRoll,
      (-strafeVelocity / PLAYER_TUNING.sprint) * PLAYER_TUNING.rollStrafe * lerp(1, 0.4, this.ads),
      8,
      dt,
    );

    this.regenTimer += dt;
    if (this.regenTimer > PLAYER_TUNING.regenDelay && this.health < this.maxHealth) {
      this.health = Math.min(this.maxHealth, this.health + PLAYER_TUNING.regenRate * dt);
    }

    this.updateCamera(dt);
    this.updatePostEffects(dt);
  }

  /** 死亡后的惯性滑行与海面兜底，不再响应输入。 */
  updateDead(dt) {
    this.vel.x = damp(this.vel.x, 0, 5, dt);
    this.vel.z = damp(this.vel.z, 0, 5, dt);
    this.vel.y -= PLAYER_TUNING.gravity * dt;
    try {
      const moveResult = this.ctx.physics.moveCapsule(
        this.pos,
        this.vel,
        dt,
        PLAYER_METRICS.radius,
        0.6,
        this.wasOnGround,
      );
      this.wasOnGround = !!(moveResult && moveResult.onGround);
    } catch {}
    if (this.pos.y < WORLD_BOUNDS.seaY - 1) {
      this.pos.y = WORLD_BOUNDS.seaY - 1;
      this.vel.y = 0;
    }
    this.speed = 0;
    this.sprinting = false;
    this.bobIntensity = damp(this.bobIntensity, 0, 10, dt);
    this.bobOffsetX *= 0.9;
    this.bobOffsetY *= 0.9;
  }

  /** 计算视点、朝向、镜头抖动与 FOV。 */
  updateCamera(dt) {
    let targetEyeHeight = this.crouching ? PLAYER_METRICS.crouchEye : PLAYER_METRICS.eye;
    let deathRoll = 0;
    let deathPitchOffset = 0;

    if (this.alive) {
      if (dt > 0) this.eyeHeight = damp(this.eyeHeight, targetEyeHeight, PLAYER_TUNING.eyeRate, dt);
      else this.eyeHeight = targetEyeHeight;
    } else {
      const deathProgress = smoothstep(0, 0.85, this.deadTime);
      const deathSquared = deathProgress * deathProgress;
      targetEyeHeight = lerp(PLAYER_METRICS.eye, 0.22, deathSquared);
      this.eyeHeight = damp(this.eyeHeight, targetEyeHeight, 18, dt);
      deathRoll = 1.15 * deathSquared;
      deathPitchOffset = -0.25 * deathProgress + 0.12 * Math.sin(deathProgress * Math.PI);
    }

    if (dt > 0) {
      const springAccel = -this.landDip.x * 150 - this.landDip.v * 17;
      this.landDip.v += springAccel * dt;
      this.landDip.x += this.landDip.v * dt;
      this.landDip.x = clamp(this.landDip.x, -PLAYER_TUNING.landDipMax, 0.05);

      this.recoilHoldTimer -= dt;
      if (this.recoilHoldTimer <= 0) {
        this.recoilPitch = damp(this.recoilPitch, 0, PLAYER_TUNING.recoilRecover, dt);
        this.recoilYaw = damp(this.recoilYaw, 0, PLAYER_TUNING.recoilRecover, dt);
      }
      this.appliedRecoilPitch = damp(
        this.appliedRecoilPitch,
        this.recoilPitch,
        PLAYER_TUNING.recoilApply,
        dt,
      );
      this.appliedRecoilYaw = damp(this.appliedRecoilYaw, this.recoilYaw, PLAYER_TUNING.recoilApply, dt);

      this.shake = Math.max(0, this.shake - PLAYER_TUNING.shakeDecay * dt);
      this.shakeTime += dt;
    }

    const sinYaw = Math.sin(this.yaw);
    const cosYaw = Math.cos(this.yaw);
    this.eye.set(
      this.pos.x + this.bobOffsetX * cosYaw,
      this.pos.y + this.eyeHeight + this.bobOffsetY + this.landDip.x,
      this.pos.z - this.bobOffsetX * sinYaw,
    );

    const pitchWithRecoil = clamp(this.pitch + this.appliedRecoilPitch, -1.55, 1.55);
    const yawWithRecoil = this.yaw + this.appliedRecoilYaw;
    this.lookEuler.set(pitchWithRecoil, yawWithRecoil, 0, "YXZ");
    this.forward.set(0, 0, -1).applyEuler(this.lookEuler);

    const shakeSquared = this.shake * this.shake;
    const shakePhase = this.shakeTime;
    const shakePitch =
      shakeSquared *
      PLAYER_TUNING.shakePitch *
      (Math.sin(shakePhase * 43.1) + 0.6 * Math.sin(shakePhase * 71.7 + 1.3));
    const shakeYaw =
      shakeSquared *
      PLAYER_TUNING.shakeYaw *
      (Math.sin(shakePhase * 37.3 + 2.1) + 0.6 * Math.sin(shakePhase * 83.9));
    const shakeRoll =
      shakeSquared *
      PLAYER_TUNING.shakeRoll *
      (Math.sin(shakePhase * 29.7 + 0.7) + 0.5 * Math.sin(shakePhase * 61.3 + 4));

    this.camera.position.copy(this.eye);
    this.camera.rotation.set(
      pitchWithRecoil + shakePitch + deathPitchOffset + this.landDip.x * 0.12,
      yawWithRecoil + shakeYaw,
      this.cameraRoll + shakeRoll + deathRoll + this.bobOffsetX * 0.35,
      "YXZ",
    );

    if (!this.ctx.params || !this.ctx.params.fov) {
      const targetFov = lerp(
        this.baseFov + (this.sprinting ? PLAYER_TUNING.fovSprint : 0),
        PLAYER_TUNING.fovAds,
        this.ads,
      );
      this.currentFov =
        dt > 0
          ? damp(this.currentFov, targetFov, this.ads > 0.02 && this.ads < 0.98 ? 30 : 7, dt)
          : targetFov;
      if (Math.abs(this.camera.fov - this.currentFov) > 0.01) {
        this.camera.fov = this.currentFov;
        this.camera.updateProjectionMatrix();
      }
    }
  }

  /** 把受伤闪烁、低血量与 ADS 状态写回后处理参数。 */
  updatePostEffects(dt) {
    this.hurtPulseInternal = Math.max(0, this.hurtPulseInternal - dt * 1.9);
    this.hurtPulse = this.hurtPulseInternal;
    const targetLowHealth = this.alive ? smoothstep(0.55, 0.12, this.health / this.maxHealth) : 1;
    this.lowHealth = damp(this.lowHealth, targetLowHealth, 4, dt);
    const post = this.getPost();
    post.damage = this.hurtPulseInternal;
    post.lowHealth = this.lowHealth;
    post.ads = this.ads;
  }
}

export class CombatSystem {
  constructor(ctx) {
    this.ctx = ctx;
    this.stats = {
      shots: 0,
      hits: 0,
      kills: 0,
    };
    this.ctx.events.on("enemy:killed", () => {
      this.stats.kills++;
    });
  }

  reset() {
    this.stats.shots = this.stats.hits = this.stats.kills = 0;
  }

  playerShot(origin, dir, { damage = 28, range = 300, impulse = 1 } = {}) {
    this.stats.shots++;
    const hit = this.ctx.physics.raycast(origin, dir, range);
    const enemyHit = this.ctx.enemies.raycast(origin, dir, hit ? hit.dist : range);
    if (enemyHit) {
      this.stats.hits++;
      const partMultiplier = enemyHit.part === "weak" ? 2.2 : 1;
      const killed =
        enemyHit.enemy.damage(damage * partMultiplier, enemyHit.point, dir, enemyHit.part) === true;
      const impact = {
        point: enemyHit.point,
        normal: enemyHit.normal || dir.clone().negate(),
        dist: enemyHit.dist,
        surface: "enemy",
        enemy: enemyHit.enemy,
        part: enemyHit.part,
        dir,
        from: "player",
        killed,
      };
      this.ctx.events.emit("impact", impact);
      this.ctx.events.emit("player:hitEnemy", {
        enemy: enemyHit.enemy,
        part: enemyHit.part,
        killed,
        weak: enemyHit.part === "weak",
      });
      return impact;
    }
    if (hit) {
      const impact = {
        point: hit.point,
        normal: hit.normal,
        dist: hit.dist,
        surface: hit.surface,
        enemy: null,
        dir,
        from: "player",
      };
      this.ctx.events.emit("impact", impact);
      return impact;
    }
    return null;
  }

  enemyShot(origin, dir, { damage = 6, range = 200 } = {}) {
    const hit = this.ctx.physics.raycast(origin, dir, range);
    const maxDistance = hit ? hit.dist : range;
    const player = this.ctx.player;
    if (player && player.alive) {
      const aimPoint = tempPosition.copy(player.pos);
      aimPoint.y += 1;
      const distanceAlongRay = aimPoint.sub(origin).dot(dir);
      if (distanceAlongRay > 0 && distanceAlongRay < maxDistance) {
        tempHit.copy(origin).addScaledVector(dir, distanceAlongRay);
        const verticalOffset = Math.abs(tempHit.y - (player.pos.y + 0.95));
        if (
          Math.hypot(tempHit.x - player.pos.x, tempHit.z - player.pos.z) < 0.38 &&
          verticalOffset < 0.95
        ) {
          player.damage(damage, origin);
          return true;
        }
      }
    }
    if (hit) {
      this.ctx.events.emit("impact", {
        point: hit.point,
        normal: hit.normal,
        dist: hit.dist,
        surface: hit.surface,
        enemy: null,
        dir,
        from: "enemy",
      });
    }
    return false;
  }

  explode(center, radius = 5, damage = 80, source = "player") {
    for (const enemy of this.ctx.enemies.list) {
      if (!enemy.alive) continue;
      const distance = enemy.pos.distanceTo(center);
      if (
        distance < radius &&
        this.ctx.physics.lineOfSight(center, tempPosition.copy(enemy.pos).setY(enemy.pos.y + 0.5))
      ) {
        enemy.damage(
          damage * (1 - distance / radius),
          enemy.pos,
          tempHit.copy(enemy.pos).sub(center).normalize(),
          "body",
        );
      }
    }
    const player = this.ctx.player;
    if (player && player.alive) {
      const distance = tempPosition
        .copy(player.pos)
        .setY(player.pos.y + 1)
        .distanceTo(center);
      if (
        distance < radius &&
        this.ctx.physics.lineOfSight(center, tempPosition.copy(player.pos).setY(player.pos.y + 1))
      ) {
        player.damage(damage * 0.5 * (1 - distance / radius), center);
      }
    }
  }
}
