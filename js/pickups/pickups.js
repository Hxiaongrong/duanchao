// 断潮 · pickups/pickups.js
// 战场掉落：敌人死亡时按概率掉落弹药箱，靠近自动拾取并补充备弹。

import * as THREE from "../vendor/three.module.js";
import { WORLD_BOUNDS, clamp } from "../core/config.js";

const DROP_CHANCE = {
  gull: 0.65,
  hound: 0.85,
};
const DROP_AMOUNT = {
  gull: [12, 16],
  hound: [18, 24],
};
const LOW_AMMO_BONUS = 0.2;
const MAX_ACTIVE = 18;
const LIFETIME = 32;
const PICKUP_RADIUS = 1.35;
const PICKUP_HEIGHT = 1.8;
const GRAVITY = 14;
const BOUNCE_SPEED = 1.8;

/** 单个掉落物的运行时状态。 */
class AmmoPickup {
  constructor(group, ring, amount, x, y, z, groundY) {
    this.group = group;
    this.ring = ring;
    this.amount = amount;
    this.position = new THREE.Vector3(x, y, z);
    this.groundY = groundY;
    this.velocityY = 0;
    this.grounded = false;
    this.age = 0;
    this.phase = 0;
    this.remove = false;
  }
}

export class PickupSystem {
  constructor(ctx) {
    this.ctx = ctx;
    this.random = ctx.rng && ctx.rng.fork ? ctx.rng.fork() : Math.random;
    this.list = [];
    this.group = new THREE.Group();
    this.group.name = "pickups";
    ctx.scene.add(this.group);

    const mats = ctx.mats;
    this.materials = {
      body: mats.get("gunmetal", { triplanar: true }),
      band: mats.get("paint_yellow", { triplanar: true }),
      brass: mats.get("brass", { triplanar: true }),
      glow: mats.emissive(0xffb347, 2.2),
      ring: new THREE.MeshBasicMaterial({
        color: 0xffb347,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    };
    this.geometries = {
      body: new THREE.BoxGeometry(0.38, 0.22, 0.28),
      band: new THREE.BoxGeometry(0.39, 0.05, 0.29),
      bullet: new THREE.CylinderGeometry(0.016, 0.016, 0.085, 6),
      ring: new THREE.RingGeometry(0.3, 0.44, 24),
    };

    this.handleKilled = (event) => this.onEnemyKilled(event);
    ctx.events.on("enemy:killed", this.handleKilled);
  }

  onEnemyKilled(event) {
    if (!event || !event.pos || !this.ctx.weapon) return;
    const type = event.type === "hound" ? "hound" : "gull";
    const chance = DROP_CHANCE[type] + this.lowAmmoBonus();
    if (this.random() > chance) return;
    this.spawnAmmo(event.pos, type);
  }

  /** 备弹越少，掉落概率越高。 */
  lowAmmoBonus() {
    const weapon = this.ctx.weapon;
    const max = weapon.maxReserve || 300;
    const reserve = Math.max(0, Math.min(max, weapon.reserve || 0));
    return (1 - reserve / max) * LOW_AMMO_BONUS;
  }

  spawnAmmo(pos, type) {
    const amountRange = DROP_AMOUNT[type] || DROP_AMOUNT.gull;
    const amount =
      amountRange[0] + Math.floor(this.random() * (amountRange[1] - amountRange[0] + 1));

    const x = clamp(pos.x, WORLD_BOUNDS.min.x + 0.5, WORLD_BOUNDS.max.x - 0.5);
    const z = clamp(pos.z, WORLD_BOUNDS.min.z + 0.5, WORLD_BOUNDS.max.z - 0.5);
    // 只吸附到 1.8m 以下的落脚面，避免弹药掉到集装箱顶等无法到达的位置。
    const groundY = this.ctx.physics
      ? this.ctx.physics.groundHeight(x, z, 1.8)
      : WORLD_BOUNDS.groundY;
    const overWater = groundY <= WORLD_BOUNDS.seaY + 0.05;
    const restY = overWater ? WORLD_BOUNDS.seaY + 0.06 : groundY;
    const startY = clamp(pos.y, restY + 0.4, restY + 2.4);

    const group = this.buildVisual(overWater);
    group.position.set(x, startY, z);
    this.group.add(group);

    const pickup = new AmmoPickup(group, group.userData.ring, amount, x, startY, z, restY);
    pickup.phase = this.random() * Math.PI * 2;
    pickup.velocityY = -0.6;
    this.list.push(pickup);

    if (this.list.length > MAX_ACTIVE) {
      this.removePickup(this.list[0]);
    }
  }

  buildVisual(overWater) {
    const group = new THREE.Group();
    const body = new THREE.Mesh(this.geometries.body, this.materials.body);
    body.position.y = 0.13;
    body.castShadow = true;
    group.add(body);

    const band = new THREE.Mesh(this.geometries.band, this.materials.band);
    band.position.y = 0.14;
    group.add(band);

    // 箱盖上的发光条，远处也能辨认。
    const glow = new THREE.Mesh(this.geometries.bullet, this.materials.glow);
    glow.rotation.z = Math.PI / 2;
    glow.position.set(0, 0.255, 0.05);
    group.add(glow);

    const brassA = new THREE.Mesh(this.geometries.bullet, this.materials.brass);
    brassA.position.set(-0.08, 0.285, -0.07);
    group.add(brassA);
    const brassB = new THREE.Mesh(this.geometries.bullet, this.materials.brass);
    brassB.position.set(0.02, 0.285, -0.07);
    group.add(brassB);

    const ring = new THREE.Mesh(this.geometries.ring, this.materials.ring);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.05;
    ring.renderOrder = 2;
    ring.visible = !overWater;
    group.add(ring);
    group.userData.ring = ring;

    group.scale.setScalar(0.5);
    return group;
  }

  update(dt) {
    if (!this.list.length) return;
    const player = this.ctx.player;
    const weapon = this.ctx.weapon;
    const playerPos = player && player.pos;

    for (let index = this.list.length - 1; index >= 0; index--) {
      const pickup = this.list[index];
      pickup.age += dt;

      if (!pickup.grounded) {
        pickup.velocityY -= GRAVITY * dt;
        pickup.position.y += pickup.velocityY * dt;
        if (pickup.position.y <= pickup.groundY) {
          pickup.position.y = pickup.groundY;
          if (pickup.velocityY < -BOUNCE_SPEED) {
            pickup.velocityY = -pickup.velocityY * 0.32;
          } else {
            pickup.velocityY = 0;
            pickup.grounded = true;
          }
        }
      }

      const group = pickup.group;
      const bob = pickup.grounded
        ? Math.sin(pickup.age * 2.4 + pickup.phase) * 0.025
        : 0;
      group.position.set(
        pickup.position.x,
        pickup.position.y + bob,
        pickup.position.z,
      );
      group.rotation.y += dt * (pickup.grounded ? 1.4 : 0.4);
      if (group.scale.x < 1) {
        const next = Math.min(1, group.scale.x + dt * 4);
        group.scale.setScalar(next);
      }
      if (pickup.ring.visible) {
        const pulse = 1 + Math.sin(pickup.age * 3 + pickup.phase) * 0.08;
        pickup.ring.scale.setScalar(pulse);
      }

      if (pickup.age >= LIFETIME) {
        this.removePickup(pickup);
        continue;
      }

      if (weapon && playerPos && this.canPickup(pickup, playerPos)) {
        const added = typeof weapon.addAmmo === "function" ? weapon.addAmmo(pickup.amount) : 0;
        if (added > 0) {
          this.collect(pickup, added);
          this.removePickup(pickup);
        }
      }
    }
  }

  canPickup(pickup, playerPos) {
    const dx = playerPos.x - pickup.position.x;
    const dz = playerPos.z - pickup.position.z;
    const dy = playerPos.y - pickup.position.y;
    return dx * dx + dz * dz <= PICKUP_RADIUS * PICKUP_RADIUS && Math.abs(dy) <= PICKUP_HEIGHT;
  }

  collect(pickup, amount) {
    const { ctx } = this;
    if (ctx.hud && ctx.hud.message && ctx.game && ctx.game.state === "playing") {
      ctx.hud.message(`+${amount} 弹药`, 1.4);
    }
    if (ctx.audio && ctx.audio.play) {
      try {
        ctx.audio.play("shell_bounce", {
          pos: pickup.position,
          gain: 0.7,
          pitch: 1.35,
        });
      } catch {}
    }
    ctx.events.emit("ammo:pickup", { amount, pos: pickup.position });
  }

  removePickup(pickup) {
    const index = this.list.indexOf(pickup);
    if (index >= 0) this.list.splice(index, 1);
    this.group.remove(pickup.group);
  }

  clear() {
    for (const pickup of this.list) this.group.remove(pickup.group);
    this.list.length = 0;
  }
}
