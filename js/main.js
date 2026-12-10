// 断潮 · main.js
// 入口：应用启动、游戏流程状态机、主循环与调试钩子。

import * as THREE from "./vendor/three.module.js";
import { AudioSystem } from "./audio/audio.js";
import { BackdropBuilder } from "./backdrop/backdrop.js";
import {
  PLAYER_METRICS,
  clamp,
  clamp01,
  createEventBus,
  createRng,
  damp,
  resolveQualityPreset,
  shadowMesh,
  smoothstep,
  stubSystems,
} from "./core/config.js";
import { EnemyDirector } from "./enemies/enemies.js";
import { FxSystem } from "./fx/fx.js";
import { GroundSystem } from "./ground/ground.js";
import { LevelBuilder } from "./level/level.js";
import { MaterialsLibrary, PhysicsWorld } from "./materials/materials.js";
import { PickupSystem } from "./pickups/pickups.js";
import { InputController } from "./player/input.js";
import { CombatSystem, PlayerController } from "./player/player.js";
import { PropsLibrary } from "./props/props.js";
import { HudLayer, MenuLayer } from "./ui/ui.js";
import { WeaponSystem } from "./weapon/weapon.js";
import { WorldRenderer } from "./world/world.js";

// ---------------------------------------------------------------------------
// 关卡流程参数与文案
// ---------------------------------------------------------------------------

const GAME_FLOW = {
  introSeconds: 3.5,
  retryIntroSeconds: 1.3,
  interactRange: 2.2,
  interactFacing: 0.45,
  cutSeconds: 2.4,
  patrol: {
    gull: 2,
    hound: 1,
  },
  waves: [
    {
      gull: 3,
      hound: 1,
    },
    {
      gull: 3,
      hound: 2,
    },
    {
      gull: 4,
      hound: 3,
    },
  ],
  maxAlive: 9,
  spawnStagger: 0.85,
  spawnFar: 18,
  pursuitEvery: 7,
  pursuitMinAlive: 4,
  pursuitExtra: 5,
  titleSpeed: 1.15,
  titleFov: 50,
};

const COMPASS_DIRECTIONS = ["北方", "东北方", "东方", "东南方", "南方", "西南方", "西方", "西北方"];

const RADIO_LINES = {
  intro: "断潮队员，这里是指挥中心。港区主控已封锁泊位。切断堆场、仓库、码头的三处中继。",
  contact: "你已被发现！空中有机械飞鸥，地面有机械猎犬。消灭它们。",
  cut: [
    "第一处中继已断开。敌方已察觉，机械守卫正在赶来。",
    "第二处中继已断开。敌方正全力围攻，小心应对。",
  ],
  all: "三处中继全部断开！夜鹭号在码头南端的舷梯旁，快撤！",
  low: "伤势严重！找掩体躲避，稍作恢复。",
  done: "断潮队员已登船，港区封锁解除。干得漂亮！",
};

// ---------------------------------------------------------------------------
// 游戏流程状态机
// ---------------------------------------------------------------------------

/**
 * 一局游戏的状态机：标题镜头、任务简报、战斗、暂停、阵亡与撤离。
 * 通过 ctx 读写其它子系统，自身不持有渲染或物理资源。
 */
export class Game {
  constructor(context) {
    this.context = context;
    this.flow = GAME_FLOW;
    this.state = "title";
    this.stateTime = 0;

    this.run = {
      time: 0,
      retries: 0,
      relays: [],
      cut: 0,
      allCut: false,
      queue: [],
      waveHot: 0,
      alertT: 0,
      pursuitT: 0,
      pursuitLeft: 0,
      contactSaid: false,
      lowSaid: false,
      extractHint: 0,
      intensity: 0.15,
      used: new Map(),
    };

    this.introDuration = GAME_FLOW.introSeconds;
    this.introCardShown = false;
    this.introRadioSaid = false;
    this.pauseGuard = 0;
    this.lockWasActive = false;
    this.lastLookMode = "";
    this.lookHintTimer = 0.8;

    this.playerPosition = new THREE.Vector3();
    this.lookTarget = new THREE.Vector3();
    this.cameraPath = { pos: [], look: [], len: 1, t: 0 };
    this.post = (context.render && context.render.post) || {};
    this.baseSaturation = typeof this.post.saturation === "number" ? this.post.saturation : 1;

    this.menus = new MenuLayer(context, {
      deploy: () => {
        this.callSystem(context.audio, "resume");
        context.input.requestLock();
        this.beginRun({});
      },
      resume: () => {
        this.resumeFromPause();
      },
      restart: () => {
        this.restartRun();
      },
      retry: () => {
        this.restartRun();
      },
      redeploy: () => {
        this.callSystem(context.audio, "resume");
        context.input.requestLock();
        this.beginRun({ quick: true });
      },
    });
    this.menus.applySettings();

    this.bindEvents();
    this.buildCinematicPath();

    context.player.enabled = false;
    context.hud.show(false);
    this.callSystem(context.weapon, "setVisible", false);
    if (context.input.setGameplay) context.input.setGameplay(false);
    this.callSystem(context.audio, "setIntensity", 0.15);
    if (!context.params.shot && !context.params.autostart) this.menus.show("title");
  }

  get objectives() {
    return (this.context.level && this.context.level.objectives) || [];
  }

  get hud() {
    return this.context.hud;
  }

  get input() {
    return this.context.input;
  }

  get player() {
    return this.context.player;
  }

  get events() {
    return this.context.events;
  }

  /** 调用子系统的可选方法；单个系统出错不应打断整局流程。 */
  callSystem(system, method, ...args) {
    try {
      if (system && typeof system[method] === "function") return system[method](...args);
    } catch (error) {
      console.error(`[game] ${method} threw`, error);
    }
  }

  bindEvents() {
    const { context } = this;
    if (context.input.onModeChange) {
      context.input.onModeChange(() => this.refreshLookModeHint(false));
    }
    context.events.on("input:lock", (event) => {
      if (event.locked) {
        this.lockWasActive = true;
        this.refreshLookModeHint(false);
        return;
      }
      if (this.state === "playing" && this.lockWasActive) this.pause();
      this.lockWasActive = false;
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && this.state === "playing") this.pause();
    });
    addEventListener("keydown", (event) => {
      if (this.state !== "title" || this.menus.panelOpen) return;
      if (event.code !== "Enter" && event.code !== "NumpadEnter") return;
      if (event.target && event.target.tagName === "BUTTON") return;
      this.callSystem(context.audio, "resume");
      context.input.requestLock();
      this.beginRun({});
    });
    context.events.on("enemy:alert", () => {
      this.run.alertT = 10;
      if (this.state === "playing" && !this.run.contactSaid) {
        this.run.contactSaid = true;
        if (this.hud.radio) this.hud.radio(RADIO_LINES.contact, 3.2);
      }
    });
    context.events.on("player:hit", () => {
      this.run.alertT = Math.max(this.run.alertT, 8);
    });
    context.events.on("player:rescued", () => {
      if (this.state === "playing") this.hud.message("已从水中获救", 2.5);
    });
    context.events.on("player:dead", () => {
      if (this.state !== "playing" && this.state !== "paused") return;
      if (context.input.setGameplay) context.input.setGameplay(false);
      context.input.exitLock();
      if (this.hud.setPrompt) this.hud.setPrompt(null);
      this.hud.show(false);
      if (this.hud.clearRadio) this.hud.clearRadio();
      this.menus.setDead({
        time: this.run.time,
        relays: this.run.cut,
        total: this.run.relays.length,
      });
      this.setState("dead");
    });
  }

  setState(nextState) {
    const previous = this.state;
    if (nextState === previous) return;
    this.state = nextState;
    this.stateTime = 0;
    this.events.emit("game:state", { state: nextState, prev: previous });
  }

  // -- 标题镜头 -------------------------------------------------------------

  buildCinematicPath() {
    const level = this.context.level;
    const path = (level && level.cinematicPath) || [];
    const cameraPath = this.cameraPath;
    cameraPath.pos = path.map((node) => new THREE.Vector3(...node.pos));
    cameraPath.look = path.map((node) => new THREE.Vector3(...node.look));
    if (cameraPath.pos.length < 2) {
      const start = (level && level.playerStart && level.playerStart.pos) || new THREE.Vector3();
      cameraPath.pos = [
        new THREE.Vector3(start.x, 2.2, start.z),
        new THREE.Vector3(start.x + 8, 2, start.z),
      ];
      cameraPath.look = [
        new THREE.Vector3(start.x + 30, 2.5, start.z - 2),
        new THREE.Vector3(start.x + 40, 3, start.z - 2),
      ];
    }
    let length = 0;
    for (let index = 1; index < cameraPath.pos.length; index++) {
      length += cameraPath.pos[index].distanceTo(cameraPath.pos[index - 1]);
    }
    cameraPath.len = Math.max(length, 4);
  }

  /** Catmull-Rom 采样：沿镜头路径取位置或注视点。 */
  sampleCinematicPath(points, t, target) {
    const last = points.length - 1;
    const scaled = clamp(t, 0, 1) * last;
    const index = Math.min(last - 1, Math.floor(scaled));
    const local = scaled - index;
    const p0 = points[Math.max(0, index - 1)];
    const p1 = points[index];
    const p2 = points[index + 1];
    const p3 = points[Math.min(last, index + 2)];
    const t2 = local * local;
    const t3 = t2 * local;
    const spline = (a, b, c, d) =>
      0.5 *
      (2 * b +
        (-a + c) * local +
        (2 * a - 5 * b + 4 * c - d) * t2 +
        (-a + 3 * b - 3 * c + d) * t3);
    return target.set(
      spline(p0.x, p1.x, p2.x, p3.x),
      spline(p0.y, p1.y, p2.y, p3.y),
      spline(p0.z, p1.z, p2.z, p3.z),
    );
  }

  updateTitleCamera(delta) {
    const cameraPath = this.cameraPath;
    const cycleSeconds = Math.max(26, cameraPath.len / GAME_FLOW.titleSpeed);
    cameraPath.t += delta;
    if (cameraPath.t >= cycleSeconds) cameraPath.t = 0;
    const progress = cameraPath.t / cycleSeconds;
    const eased = progress * progress * (3 - 2 * progress) * 0.25 + progress * 0.75;
    const camera = this.context.camera;
    const now = this.context.time.t;
    const position = this.playerPosition;
    const look = this.lookTarget;
    this.sampleCinematicPath(cameraPath.pos, eased, position);
    this.sampleCinematicPath(cameraPath.look, eased, look);
    position.x += Math.sin(now * 0.31) * 0.05;
    position.y += Math.sin(now * 0.43 + 1.7) * 0.035;
    position.z += Math.sin(now * 0.27 + 0.6) * 0.05;
    look.y += Math.sin(now * 0.19) * 0.12;
    look.x += Math.sin(now * 0.13 + 2) * 0.2;
    camera.position.copy(position);
    camera.lookAt(look);
    camera.rotation.z += Math.sin(now * 0.21) * 0.006;
    if (!this.context.params.fov && Math.abs(camera.fov - GAME_FLOW.titleFov) > 0.01) {
      camera.fov = GAME_FLOW.titleFov;
      camera.updateProjectionMatrix();
    }
    this.post.fade = Math.max(
      1 - smoothstep(0, 1.8, cameraPath.t),
      smoothstep(cycleSeconds - 1.6, cycleSeconds, cameraPath.t),
    );
  }

  // -- 一局的重置与开始 ------------------------------------------------------

  resetRun() {
    const { context } = this;
    const run = this.run;
    this.callSystem(context.enemies, "clear");
    this.callSystem(context.pickups, "clear");
    this.callSystem(context.fx, "clear");
    this.callSystem(context.combat, "reset");
    this.callSystem(context.weapon, "reset");

    run.time = 0;
    run.cut = 0;
    run.allCut = false;
    run.queue.length = 0;
    run.waveHot = 0;
    run.alertT = 0;
    run.pursuitT = 0;
    run.pursuitLeft = 0;
    run.contactSaid = false;
    run.lowSaid = false;
    run.extractHint = 0;
    run.used.clear();

    run.relays = this.objectives.map((objective, index) => {
      const short = (
        /([a-z0-9])$/i.exec(String(objective.id || "")) || [0, String.fromCharCode(65 + index)]
      )[1].toUpperCase();
      this.setRelayVisual(objective, "live");
      return {
        o: objective,
        id: objective.id || "relay_" + index,
        short,
        t: 0,
        cut: false,
        cutting: false,
      };
    });

    context.player.reset(context.level.playerStart);
    if (this.hud.reset) this.hud.reset();
    this.post.saturation = this.baseSaturation;
    this.post.flash = 0;
    this.refreshMarkers();
    if (this.hud.setRelays) this.hud.setRelays(0, run.relays.length);
    this.spawnPatrols();
  }

  setRelayVisual(objective, state) {
    try {
      const userData = objective && objective.object && objective.object.userData;
      if (userData && typeof userData.setState === "function") userData.setState(state);
    } catch (error) {
      console.error("[game] relay setState threw", error);
    }
  }

  refreshMarkers() {
    if (!this.hud.setMarkers) return;
    const markers = this.run.relays
      .filter((relay) => !relay.cut)
      .map((relay) => ({
        id: relay.id,
        short: relay.short,
        label: relay.o.label || "中继 " + relay.short,
        pos: relay.o.pos,
        kind: "relay",
      }));
    if (this.run.allCut && this.context.level.extraction) {
      markers.push({
        id: "extract",
        short: "撤离",
        label: "撤离艇",
        pos: this.context.level.extraction.pos,
        kind: "extract",
      });
    }
    this.hud.setMarkers(markers);
  }

  beginRun({ skipIntro = false, quick = false, keepRetries = false } = {}) {
    const { context } = this;
    if (!keepRetries) this.run.retries = 0;
    this.menus.show("none");
    this.menus.locationCard(false);
    this.callSystem(context.audio, "setPaused", false);
    this.resetRun();
    this.callSystem(context.weapon, "setVisible", true);
    this.lockWasActive = false;
    if (skipIntro) {
      this.post.fade = 0;
      this.beginPlaying();
      return;
    }
    this.introDuration = quick ? GAME_FLOW.retryIntroSeconds : GAME_FLOW.introSeconds;
    this.introCardShown = quick;
    this.introRadioSaid = quick;
    context.player.enabled = false;
    if (context.input.setGameplay) context.input.setGameplay(false);
    this.hud.show(false);
    this.post.fade = 1;
    this.callSystem(context.audio, "setIntensity", 0.15);
    this.setState("intro");
  }

  beginPlaying() {
    const { context } = this;
    context.player.enabled = true;
    this.hud.show(true);
    if (context.input.setGameplay) context.input.setGameplay(true);
    this.hud.setObjective(this.objectiveText());
    this.setState("playing");
    this.refreshLookModeHint(true);
  }

  objectiveText() {
    if (this.run.allCut) return "前往撤离艇";
    const remaining = this.run.relays.length - this.run.cut;
    if (this.run.cut === 0) return "切断三处上行中继";
    if (remaining === 1) return "切断最后一处中继";
    return `切断剩余 ${remaining} 处中继`;
  }

  refreshLookModeHint(force) {
    const { context } = this;
    const mode = context.input.describeMode ? context.input.describeMode() : "";
    this.menus.setLookMode(mode);
    if (!force && mode === this.lastLookMode) return;
    this.lastLookMode = mode;
    if (this.state !== "playing") return;
    if (context.input.mode === "drag") {
      this.hud.message(mode, 7);
    } else if (
      context.input.mode === "lock" &&
      !context.input.locked &&
      !context.params.shot &&
      !context.params.autostart
    ) {
      this.hud.message(mode, 4);
    } else if (context.input.locked) {
      this.hud.message("", 0);
    }
  }

  pause() {
    if (this.state !== "playing") return;
    const { context } = this;
    if (context.input.setGameplay) context.input.setGameplay(false);
    context.input.exitLock();
    this.callSystem(context.audio, "setPaused", true);
    this.menus.setLookMode(
      context.input.mode === "drag"
        ? context.input.describeMode()
        : context.input.touch
          ? ""
          : "继续游戏后将重新捕获鼠标。",
    );
    this.hud.show(false);
    this.menus.show("paused");
    this.pauseGuard = 0.35;
    this.setState("paused");
  }

  resumeFromPause() {
    if (this.state !== "paused") return;
    const { context } = this;
    this.menus.show("none");
    this.callSystem(context.audio, "setPaused", false);
    this.hud.show(true);
    if (context.input.setGameplay) context.input.setGameplay(true);
    this.lockWasActive = false;
    context.input.requestLock();
    this.setState("playing");
    setTimeout(() => this.refreshLookModeHint(true), 700);
  }

  restartRun() {
    const { context } = this;
    this.callSystem(context.audio, "resume");
    context.input.requestLock();
    this.run.retries++;
    this.beginRun({ quick: true, keepRetries: true });
  }

  // -- 敌人波次 --------------------------------------------------------------

  spawnsForType(type) {
    const spawnType = type === "gull" ? "air" : "ground";
    const spawns = (this.context.level && this.context.level.enemySpawns) || [];
    const matching = spawns.filter((spawn) => spawn.type === spawnType);
    return matching.length ? matching : spawns;
  }

  chooseSpawnPoint(type, { minDist = GAME_FLOW.spawnFar, from = this.player.pos, preferHidden = true } = {}) {
    const { context } = this;
    const candidates = this.spawnsForType(type);
    let best = null;
    let bestScore = -1e9;
    for (const spawn of candidates) {
      const distance = Math.hypot(spawn.pos.x - from.x, spawn.pos.z - from.z);
      let score = context.rng() * 1.5;
      score +=
        distance >= minDist ? 2 + Math.min(1, (distance - minDist) / 30) * 0.5 : -(minDist - distance) / 4;
      if (preferHidden) {
        this.playerPosition.copy(spawn.pos);
        this.playerPosition.y += type === "gull" ? 0 : 1;
        let visible = true;
        try {
          visible = context.physics.lineOfSight(this.playerPosition, this.player.eye);
        } catch {}
        if (!visible) score += 2.5;
      }
      const usedAt = this.run.used.get(spawn);
      if (usedAt !== undefined && this.run.time - usedAt < 6) score -= 3;
      if (score > bestScore) {
        bestScore = score;
        best = spawn;
      }
    }
    const point = new THREE.Vector3();
    if (best) {
      this.run.used.set(best, this.run.time);
      point.copy(best.pos);
      const jitterX = (context.rng() - 0.5) * 2.4;
      const jitterZ = (context.rng() - 0.5) * 2.4;
      let walkable = type === "gull";
      try {
        if (!walkable) walkable = context.physics.nav.isWalkable(point.x + jitterX, point.z + jitterZ);
      } catch {
        walkable = false;
      }
      if (walkable) {
        point.x += jitterX;
        point.z += jitterZ;
      }
    } else {
      const angle = context.rng() * Math.PI * 2;
      point.set(
        clamp(from.x + Math.cos(angle) * 26, -34, 26),
        0,
        clamp(from.z + Math.sin(angle) * 26, -26, 24),
      );
    }
    if (type === "gull" && point.y < 2.5) point.y = 6 + context.rng() * 3;
    return point;
  }

  spawnEnemy(type, position, options) {
    try {
      return this.context.enemies.spawn(type, position, options);
    } catch (error) {
      console.error("[game] enemies.spawn threw", error);
      return null;
    }
  }

  spawnPatrols() {
    const start = (this.context.level.playerStart && this.context.level.playerStart.pos) || this.player.pos;
    for (const type of ["gull", "hound"]) {
      for (let index = 0; index < GAME_FLOW.patrol[type]; index++) {
        this.spawnEnemy(
          type,
          this.chooseSpawnPoint(type, { minDist: 32, from: start, preferHidden: true }),
          { state: "patrol" },
        );
      }
    }
  }

  countAlive() {
    try {
      const enemies = this.context.enemies;
      return enemies.aliveCount ? enemies.aliveCount() : enemies.list.filter((enemy) => enemy.alive).length;
    } catch {
      return 0;
    }
  }

  anyEnemyWithin(radius) {
    const enemies = (this.context.enemies && this.context.enemies.list) || [];
    const player = this.player;
    for (let index = 0; index < enemies.length; index++) {
      const enemy = enemies[index];
      if (
        enemy &&
        enemy.alive &&
        enemy.pos &&
        Math.hypot(enemy.pos.x - player.pos.x, enemy.pos.z - player.pos.z) < radius
      ) {
        return true;
      }
    }
    return false;
  }

  startWave(index) {
    const wave = GAME_FLOW.waves[Math.min(index, GAME_FLOW.waves.length - 1)];
    const types = [];
    for (let gull = 0; gull < wave.gull; gull++) types.push("gull");
    for (let hound = 0; hound < wave.hound; hound++) {
      types.splice(Math.min(types.length, 1 + hound * 2), 0, "hound");
    }
    let offsetX = 0;
    let offsetZ = 0;
    const player = this.player;
    types.forEach((type, order) => {
      const position = this.chooseSpawnPoint(type);
      offsetX += position.x - player.pos.x;
      offsetZ += position.z - player.pos.z;
      this.run.queue.push({
        type,
        pos: position,
        at: this.run.time + 1.6 + order * GAME_FLOW.spawnStagger,
      });
    });
    this.run.waveHot = 30;
    const bearing = ((Math.atan2(offsetX, -offsetZ) * 180) / Math.PI + 360) % 360;
    if (this.hud.warn) {
      this.hud.warn("发现敌情 · " + COMPASS_DIRECTIONS[Math.round(bearing / 45) % 8], 3.4);
    }
  }

  updateSpawnQueue(delta) {
    const run = this.run;
    const alive = this.countAlive();
    for (let index = 0; index < run.queue.length; index++) {
      const entry = run.queue[index];
      if (run.time < entry.at) continue;
      if (alive >= GAME_FLOW.maxAlive) {
        entry.at = run.time + 1;
        continue;
      }
      const spawned = this.spawnEnemy(entry.type, entry.pos, {
        state: "alert",
        target: this.player.pos,
      });
      if (!spawned && !this.context.enemies.stub) {
        entry.tries = (entry.tries || 0) + 1;
        if (entry.tries < 6) {
          entry.at = run.time + 1.5;
          continue;
        }
      }
      run.queue.splice(index, 1);
      this.callSystem(this.context.enemies, "alert", this.player.pos, 60);
      break;
    }
    if (!run.allCut) return;
    run.pursuitT -= delta;
    if (run.pursuitT <= 0 && run.pursuitLeft > 0 && !run.queue.length && alive < GAME_FLOW.pursuitMinAlive) {
      run.pursuitT = GAME_FLOW.pursuitEvery;
      run.pursuitLeft--;
      const type = this.context.rng() < 0.6 ? "gull" : "hound";
      run.queue.push({
        type,
        pos: this.chooseSpawnPoint(type),
        at: run.time + 0.5,
      });
    }
    if (run.pursuitT <= 0) {
      run.pursuitT = 4;
      this.callSystem(this.context.enemies, "alert", this.player.pos, 90);
    }
  }

  // -- 中继与撤离 ------------------------------------------------------------

  currentRelay() {
    let target = null;
    let nearest = GAME_FLOW.interactRange;
    const player = this.player;
    for (const relay of this.run.relays) {
      if (relay.cut) continue;
      const dx = relay.o.pos.x - player.pos.x;
      const dz = relay.o.pos.z - player.pos.z;
      const distance = Math.hypot(dx, dz);
      if (distance > nearest) continue;
      if (Math.abs((relay.o.pos.y || 0) - player.pos.y) > 2.5) continue;
      if (
        distance > 0.9 &&
        (dx * player.forward.x + dz * player.forward.z) /
          (distance * Math.max(0.2, Math.hypot(player.forward.x, player.forward.z))) <
          GAME_FLOW.interactFacing
      ) {
        continue;
      }
      target = relay;
      nearest = distance;
    }
    return target;
  }

  updateObjectives(delta) {
    const { context } = this;
    const player = this.player;
    const target = player.alive ? this.currentRelay() : null;
    for (const relay of this.run.relays) {
      if (relay.cut) continue;
      if (relay === target && context.input.down("interact")) {
        if (!relay.cutting) {
          relay.cutting = true;
          this.setRelayVisual(relay.o, "cutting");
        }
        relay.t += delta / GAME_FLOW.cutSeconds;
        context.events.emit("objective:progress", {
          id: relay.id,
          t: Math.min(1, relay.t),
        });
        if (relay.t >= 1) this.cutRelay(relay);
      } else if (relay.t > 0) {
        relay.t = Math.max(0, relay.t - delta * 1.6);
        if (relay.cutting) {
          relay.cutting = false;
          this.setRelayVisual(relay.o, "live");
          context.events.emit("objective:progress", { id: relay.id, t: 0 });
        }
      }
    }
    if (target && !target.cut) {
      if (this.hud.setPrompt) this.hud.setPrompt("切断中继 " + target.short, clamp01(target.t));
    } else if (this.hud.setPrompt) {
      this.hud.setPrompt(null);
    }

    const extraction = context.level.extraction;
    if (!extraction || !extraction.pos) return;
    const distance = Math.hypot(extraction.pos.x - player.pos.x, extraction.pos.z - player.pos.z);
    const atExtraction =
      distance < (extraction.radius || 2.5) && Math.abs(extraction.pos.y - player.pos.y) < 3.5;
    if (atExtraction && this.run.allCut && player.alive) {
      this.completeExtraction();
    } else if (atExtraction && !this.run.allCut && this.run.extractHint <= 0) {
      this.run.extractHint = 8;
      this.hud.message("中继尚未断开，撤离艇无法在火力下接应", 3.5);
    }
    this.run.extractHint = Math.max(0, this.run.extractHint - delta);
  }

  cutRelay(relay) {
    const run = this.run;
    const player = this.player;
    relay.cut = true;
    relay.cutting = false;
    relay.t = 1;
    run.cut++;
    this.setRelayVisual(relay.o, "cut");
    const total = run.relays.length;
    this.events.emit("objective:done", { id: relay.id, index: run.cut, total });
    if (this.hud.setRelays) this.hud.setRelays(run.cut, total);
    if (this.hud.setPrompt) this.hud.setPrompt(null);
    player.addShake(0.18);
    this.startWave(run.cut - 1);
    if (run.cut >= total) {
      run.allCut = true;
      run.pursuitLeft = GAME_FLOW.pursuitExtra;
      run.pursuitT = 12;
      this.events.emit("objective:all", {});
      if (this.hud.radio) this.hud.radio(RADIO_LINES.all, 4.5);
    } else if (this.hud.radio) {
      this.hud.radio(RADIO_LINES.cut[Math.min(run.cut - 1, RADIO_LINES.cut.length - 1)], 3.6);
    }
    this.hud.setObjective(this.objectiveText());
    this.refreshMarkers();
  }

  completeExtraction() {
    const { context } = this;
    const player = this.player;
    player.invulnerable = true;
    player.enabled = false;
    if (context.input.setGameplay) context.input.setGameplay(false);
    context.input.exitLock();
    if (this.hud.setPrompt) this.hud.setPrompt(null);
    this.hud.show(false);
    context.events.emit("extraction:reached", {});
    if (this.hud.clearRadio) this.hud.clearRadio();
    if (this.hud.radio) this.hud.radio(RADIO_LINES.done, 2.2);

    const stats = (context.combat && context.combat.stats) || { shots: 0, hits: 0, kills: 0 };
    const accuracy = stats.shots > 0 ? clamp(stats.hits / stats.shots, 0, 1) : null;
    const score =
      (this.run.time < 270 ? 2 : this.run.time < 400 ? 1 : 0) +
      (accuracy >= 0.5 ? 2 : accuracy >= 0.3 ? 1 : 0) +
      (this.run.retries === 0 ? 1 : 0);
    const rating = ["险象环生", "火力全开", "稳扎稳打", "干净利落", "精准果断", "完美突击"][score];
    this.menus.setDebrief({
      time: this.run.time,
      accuracy,
      kills: stats.kills || 0,
      retries: this.run.retries,
      rating,
    });
    this.setState("complete");
  }

  // -- 每帧更新 --------------------------------------------------------------

  update(delta) {
    this.stateTime += delta;
    const { context } = this;
    const player = this.player;
    switch (this.state) {
      case "title":
        this.updateTitleCamera(delta);
        return false;
      case "intro":
        this.post.fade = 1 - smoothstep(0.25, Math.min(this.introDuration, 2.6), this.stateTime);
        if (!this.introCardShown && this.stateTime > 0.5) {
          this.introCardShown = true;
          this.menus.locationCard(true);
        }
        if (!this.introRadioSaid && this.stateTime > 1.3) {
          this.introRadioSaid = true;
          if (this.hud.radio) this.hud.radio(RADIO_LINES.intro, 4.2);
        }
        if (
          this.stateTime > this.introDuration - 0.6 &&
          !this.hud.root?.classList.contains("on")
        ) {
          this.hud.show(true);
          this.hud.setObjective(this.objectiveText());
        }
        if (this.stateTime >= this.introDuration) {
          this.menus.locationCard(false);
          this.post.fade = 0;
          this.beginPlaying();
        }
        return true;
      case "playing": {
        this.run.time += delta;
        this.post.fade = damp(this.post.fade || 0, 0, 6, delta);
        if (this.pauseGuard > 0) this.pauseGuard -= delta;
        if (context.input.pressed("pause")) {
          this.pause();
          return false;
        }
        this.updateObjectives(delta);
        if (this.state !== "playing") return true;
        this.updateSpawnQueue(delta);
        this.run.alertT = Math.max(0, this.run.alertT - delta);
        this.run.waveHot = Math.max(0, this.run.waveHot - delta);
        const alive = this.countAlive();
        if (this.run.waveHot > 0 && alive === 0 && !this.run.queue.length && this.run.waveHot < 24) {
          this.run.waveHot = 0;
        }
        const intensity =
          this.run.allCut || this.run.queue.length || (this.run.waveHot > 0 && alive > 0)
            ? 1
            : this.run.alertT > 0 || (alive > 0 && this.anyEnemyWithin(26))
              ? 0.6
              : 0.15;
        if (intensity !== this.run.intensity) {
          this.run.intensity = intensity;
          this.callSystem(context.audio, "setIntensity", intensity);
        }
        if (
          context.input.mode === "lock" &&
          !context.input.locked &&
          !context.input.touch &&
          !context.params.shot &&
          !context.params.autostart
        ) {
          this.lookHintTimer -= delta;
          if (this.lookHintTimer <= 0) {
            this.lookHintTimer = 2;
            this.hud.message(context.input.describeMode(), 2.6);
          }
        } else {
          this.lookHintTimer = 0.8;
        }
        if (!this.run.lowSaid && player.alive && player.health < 30) {
          this.run.lowSaid = true;
          if (this.hud.radio) this.hud.radio(RADIO_LINES.low, 3);
        }
        return true;
      }
      case "paused":
        if (this.pauseGuard > 0) {
          this.pauseGuard -= delta;
        } else if (context.input.pressed("pause") && !this.menus.closePanel()) {
          this.resumeFromPause();
        }
        return false;
      case "dead":
        this.post.saturation = damp(this.post.saturation ?? 1, 0.12, 2.2, delta);
        this.post.fade = damp(this.post.fade || 0, 0.55, 1.4, delta);
        if (this.stateTime > 1.5 && this.menus.screen !== "dead") {
          this.menus.show("dead");
          this.callSystem(context.audio, "setIntensity", 0.15);
        }
        return true;
      case "complete":
        this.post.fade = damp(this.post.fade || 0, 0.72, 0.9, delta);
        this.post.saturation = damp(this.post.saturation ?? 1, this.baseSaturation * 0.7, 1, delta);
        if (this.stateTime > 3.3 && this.menus.screen !== "complete") {
          this.menus.show("complete");
          this.callSystem(context.audio, "setIntensity", 0.15);
        }
        return true;
    }
    return false;
  }

  // -- 对外接口 --------------------------------------------------------------

  start(options = {}) {
    this.beginRun({ skipIntro: !!options.skipIntro, quick: !!options.quick });
  }

  resume() {
    this.resumeFromPause();
  }

  debugCut() {
    const relay = this.run.relays.find((entry) => !entry.cut);
    if (relay) this.cutRelay(relay);
  }
}

// ---------------------------------------------------------------------------
// 启动与主循环
// ---------------------------------------------------------------------------

/** showcase 模式：只加载单个子系统的展示场景。 */
const SHOWCASES = {
  mats: MaterialsLibrary,
  level: LevelBuilder,
  backdrop: BackdropBuilder,
  ground: GroundSystem,
  fx: FxSystem,
  weapon: WeaponSystem,
  enemies: EnemyDirector,
  props: PropsLibrary,
  render: WorldRenderer,
};

window.__frames = 0;
window.__ready = false;
window.__fatal = null;
window.__errors = [];

const bootScreen = document.getElementById("boot");
const bootMessage = document.getElementById("boot-msg");
const bootFill = document.getElementById("boot-fill");

function reportFatal(message) {
  window.__fatal = String(message);
  console.error("[fatal] " + message);
  let panel = document.getElementById("fatal");
  if (!panel) {
    panel = document.createElement("div");
    panel.id = "fatal";
    document.getElementById("app").appendChild(panel);
  }
  panel.textContent = "断潮启动失败：" + message;
}

window.addEventListener("error", (event) => {
  window.__errors.push(String(event.message));
});

{
  const originalError = console.error.bind(console);
  console.error = (...args) => {
    try {
      window.__errors.push(
        args
          .map((value) => (value && value.stack) || String(value))
          .join(" ")
          .slice(0, 400),
      );
    } catch {}
    originalError(...args);
  };
}

function nextFrame() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** bench 模式：固定路径巡航并输出帧时间统计。 */
class BenchOverlay {
  constructor(app) {
    this.app = app;
    const context = app.context;
    this.element = document.createElement("pre");
    this.element.id = "bench";
    this.element.style.cssText =
      'position:absolute;left:12px;top:12px;z-index:90;margin:0;padding:10px 12px;font:12px/1.45 "PingFang SC",ui-monospace,monospace;color:#d8f0d0;background:rgba(0,0,0,.72);white-space:pre-wrap;max-width:min(560px,90vw);pointer-events:none';
    document.getElementById("app").appendChild(this.element);

    this.gpu = "unknown";
    try {
      const gl = context.renderer.getContext();
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      this.gpu = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    } catch {}

    const path =
      context.level.cinematicPath && context.level.cinematicPath.length >= 2
        ? context.level.cinematicPath
        : [
            { pos: [-32, 1.7, 6], look: [0, 2, 5] },
            { pos: [10, 1.7, 6], look: [30, 6, 0] },
          ];
    this.path = path;
    this.samples = [];
    this.elapsed = 0;
    this.lastReport = 0;
    this.loopSeconds = 30;
    this.fromPos = new THREE.Vector3();
    this.toPos = new THREE.Vector3();
    this.fromLook = new THREE.Vector3();
    this.toLook = new THREE.Vector3();
    if (context.player) context.player.enabled = false;

    context.bench = {
      frame: (delta) => this.frame(delta),
    };
  }

  frame(delta) {
    const context = this.app.context;
    this.elapsed += delta;
    const progress = ((this.elapsed / this.loopSeconds) % 1) * (this.path.length - 1);
    const index = Math.min(this.path.length - 2, Math.floor(progress));
    const local = progress - index;
    const eased = local * local * (3 - 2 * local);
    this.fromPos.fromArray(this.path[index].pos);
    this.toPos.fromArray(this.path[index + 1].pos);
    this.fromLook.fromArray(this.path[index].look);
    this.toLook.fromArray(this.path[index + 1].look);
    context.camera.position.lerpVectors(this.fromPos, this.toPos, eased);
    context.camera.lookAt(this.fromLook.lerp(this.toLook, eased));
    if (this.elapsed > 2) this.samples.push(delta * 1e3);
    if (this.samples.length > 3000) this.samples.shift();
    if (this.elapsed - this.lastReport > 1 && this.samples.length > 10) {
      this.lastReport = this.elapsed;
      const sorted = this.samples.slice().sort((a, b) => a - b);
      const average = sorted.reduce((sum, value) => sum + value, 0) / sorted.length;
      const p99 = sorted[Math.floor(sorted.length * 0.99)];
      const median = sorted[sorted.length >> 1];
      const stats = context.render.stats ? context.render.stats() : {};
      const size = context.renderer.getDrawingBufferSize(new THREE.Vector2());
      this.element.textContent = `断潮性能测试  t=${this.elapsed.toFixed(0)}s
GPU: ${this.gpu}
buffer ${size.x}x${size.y}  quality ${context.quality.name}  dpr ${window.devicePixelRatio}
frame ms avg ${average.toFixed(1)}  median ${median.toFixed(1)}  p99 ${p99.toFixed(1)}  => ${(1e3 / average).toFixed(0)} fps
stats ${JSON.stringify(stats)}
errors ${window.__errors.length}${
        window.__errors.length
          ? `
 - ` +
            window.__errors.slice(0, 6).join(`
 - `)
          : ""
      }`;
    }
  }
}

/** showcase 模式下替代输入控制器的空实现。 */
function createNullInput() {
  const noop = () => {};
  return {
    move: { x: 0, y: 0 },
    look: { dx: 0, dy: 0 },
    fire: false,
    ads: false,
    sprint: false,
    crouch: false,
    locked: false,
    touch: false,
    sensitivity: 1,
    down: () => false,
    pressed: () => false,
    update: noop,
    endFrame: noop,
    requestLock: noop,
    exitLock: noop,
  };
}

/** showcase 模式下替代玩家控制器的空实现。 */
function createStubPlayer() {
  return {
    pos: new THREE.Vector3(0, 0, 4),
    vel: new THREE.Vector3(),
    yaw: 0,
    pitch: 0,
    health: 100,
    maxHealth: 100,
    alive: true,
    onGround: true,
    sprinting: false,
    crouching: false,
    ads: 0,
    speed: 0,
    eye: new THREE.Vector3(0, PLAYER_METRICS.eye, 4),
    forward: new THREE.Vector3(0, 0, -1),
    enabled: false,
    reset() {},
    damage() {},
    heal() {},
    addRecoil() {},
    addShake() {},
    update() {},
  };
}

/** 启动流程：按依赖顺序装配各子系统，然后交给渲染循环。 */
export class GameApp {
  constructor() {
    const params = Object.fromEntries(new URLSearchParams(location.search));
    this.benchMode = !!params.bench || location.hash === "#bench";
    if (this.benchMode) {
      params.noaudio = "1";
      params.autostart = "1";
    }
    this.params = params;
    this.context = {
      THREE,
      params,
      events: createEventBus(),
      rng: createRng(+(params.seed || 4207)),
      time: { t: 0, dt: 0, frame: 0, real: 0 },
      quality: resolveQualityPreset(params.q || (params.shot ? "test" : "")),
    };
    window.__G = this.context;

    this.showcaseName = params.show && SHOWCASES[params.show] ? params.show : null;
    this.context.showcase = this.showcaseName;
    this.shotCamera = null;
    this.averageFrame = 0;
    this.lastFrameTime = performance.now();
    this.loopErrors = {};
    this.innerWetness = 1;

    window.__setShot = (options) => this.setShot(options);
  }

  setShot(options) {
    const context = this.context;
    if (options.cam) {
      const values = String(options.cam).split(",").map(Number);
      this.shotCamera = {
        pos: new THREE.Vector3(values[0], values[1], values[2]),
        look: new THREE.Vector3(values[3] ?? 0, values[4] ?? 1, values[5] ?? 0),
      };
    }
    if (options.cam === "") this.shotCamera = null;
    if (options.fov) {
      context.camera.fov = +options.fov;
      context.camera.updateProjectionMatrix();
    }
    if (options.exposure) context.render.exposure = +options.exposure;
  }

  async setBootStatus(message, progress) {
    if (bootMessage) bootMessage.textContent = message;
    if (bootFill) bootFill.style.width = Math.round(progress * 100) + "%";
    await nextFrame();
  }

  /** 加载单个模块；非关键模块失败时退回空实现。 */
  async loadModule(key, factory, required = false) {
    const started = performance.now();
    try {
      this.context[key] = await factory();
    } catch (error) {
      console.error(`[boot] module "${key}" failed: ${(error && error.stack) || error}`);
      if (required || !stubSystems[key]) throw error;
      this.context[key] = stubSystems[key]();
    }
    const elapsed = performance.now() - started;
    if (elapsed > 150) console.log(`[boot] ${key} ${elapsed.toFixed(0)}ms`);
  }

  async start() {
    await this.setBootStatus("正在启动渲染器", 0.04);
    await this.loadModule("render", () => WorldRenderer.create(this.context), true);
    const context = this.context;
    context.renderer = context.render.renderer;
    context.scene = context.render.scene;
    context.camera = context.render.camera;
    context.viewCamera = context.render.viewCamera;

    await this.setBootStatus("正在生成涂装、锈迹与雨水", 0.12);
    await this.loadModule("mats", () => MaterialsLibrary.create(this.context));
    context.physics = new PhysicsWorld(this.context);
    context.props = new PropsLibrary(this.context);
    context.input = this.showcaseName ? createNullInput() : new InputController(context);

    if (this.showcaseName) {
      await this.loadShowcase();
    } else {
      await this.loadGame();
    }

    await this.setBootStatus("正在准备首帧画面", 0.92);
    try {
      await context.render.onLevelReady();
    } catch (error) {
      console.error("[boot] render.onLevelReady failed: " + ((error && error.stack) || error));
    }

    window.__stats = () => ({
      ...(context.render.stats ? context.render.stats() : {}),
      fps: this.averageFrame ? +(1 / this.averageFrame).toFixed(1) : 0,
      state: context.game && context.game.state,
    });

    if (this.params.cam) this.setShot(this.params);
    if (this.params.fov) this.setShot({ fov: this.params.fov });
    if (!this.showcaseName && (this.params.shot || this.params.autostart)) {
      try {
        context.game.start({ skipIntro: true });
      } catch (error) {
        console.error("[boot] game.start failed", error);
      }
    }
    if (this.params.noweapon && context.weapon.setVisible) context.weapon.setVisible(false);
    if (this.benchMode) new BenchOverlay(this);

    await this.setBootStatus("准备就绪", 1);
    bootScreen.classList.add("done");
    setTimeout(() => {
      bootScreen.hidden = true;
    }, 700);

    this.startMainLoop();
  }

  async loadShowcase() {
    const context = this.context;
    const name = this.showcaseName;
    const groundPlane = shadowMesh(
      new THREE.PlaneGeometry(80, 80).rotateX(-Math.PI / 2),
      context.mats.get("concrete"),
      { cast: false },
    );
    context.scene.add(groundPlane);
    context.level = {
      stub: true,
      playerStart: { pos: new THREE.Vector3(0, 0, 4), yaw: 0 },
      objectives: [],
      enemySpawns: [],
      zones: [],
      interiorBoxes: [],
      cinematicPath: [],
      extraction: { pos: new THREE.Vector3(), radius: 2 },
      groundSurfaceAt: () => "concrete",
      update() {},
    };
    context.backdrop = stubSystems.backdrop();
    context.ground = stubSystems.ground();
    context.physics.build();
    if (name === "fx") {
      await this.loadModule("fx", () => FxSystem.create(context));
    } else {
      try {
        context.fx = await FxSystem.create(context);
      } catch {
        context.fx = stubSystems.fx();
      }
    }
    context.audio = stubSystems.audio();
    context.hud = stubSystems.hud();
    context.player = createStubPlayer();
    context.combat = new CombatSystem(context);
    context.weapon = stubSystems.weapon();
    context.enemies = stubSystems.enemies();
    context.game = {
      state: "showcase",
      update: () => false,
      start() {},
    };

    let showcaseInfo = null;
    try {
      showcaseInfo = await SHOWCASES[name].showcase(context);
    } catch (error) {
      reportFatal(`showcase "${name}" threw: ${(error && error.stack) || error}`);
    }
    context.showcaseInfo = showcaseInfo || {};
    if (showcaseInfo && showcaseInfo.cam) {
      this.setShot({ cam: [...showcaseInfo.cam, ...(showcaseInfo.target || [0, 1, 0])].join(",") });
    }
  }

  async loadGame() {
    const context = this.context;
    const params = this.params;
    await this.setBootStatus("正在布置集装箱", 0.34);
    await this.loadModule("level", () => LevelBuilder.create(context), true);
    await this.setBootStatus("正在架设起重机", 0.5);
    await this.loadModule("backdrop", () => BackdropBuilder.create(context));
    await this.setBootStatus("正在生成港区地面", 0.58);
    await this.loadModule("ground", () => GroundSystem.create(context));
    if (context.ground.stub) {
      const plane = shadowMesh(
        new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2),
        context.mats.get("asphalt"),
        { cast: false },
      );
      context.scene.add(plane);
    }
    context.physics.build();
    await this.setBootStatus("正在加载弹道与烟雾", 0.66);
    await this.loadModule("fx", () => FxSystem.create(context));
    await this.loadModule("audio", () =>
      params.noaudio ? stubSystems.audio() : AudioSystem.create(context),
    );
    context.player = new PlayerController(context);
    context.combat = new CombatSystem(context);
    await this.setBootStatus("正在检查制式步枪", 0.74);
    await this.loadModule("weapon", () => WeaponSystem.create(context));
    await this.loadModule("pickups", () => new PickupSystem(context));
    await this.setBootStatus("正在启动港区主控", 0.82);
    await this.loadModule("enemies", () => EnemyDirector.create(context));
    await this.loadModule("hud", () => new HudLayer(context));
    context.game = new Game(context);
  }

  updateSystem(name, delta) {
    const system = this.context[name];
    if (!system || !system.update) return;
    try {
      system.update(delta);
    } catch (error) {
      if (!this.loopErrors[name]) {
        this.loopErrors[name] = 1;
        console.error(`[loop] ${name}.update threw: ${(error && error.stack) || error}`);
      }
    }
  }

  startMainLoop() {
    const app = this;
    const context = this.context;
    let lastTime = performance.now();
    context.renderer.setAnimationLoop(() => {
      const now = performance.now();
      const rawDelta = (now - lastTime) / 1e3;
      lastTime = now;
      app.averageFrame = app.averageFrame ? app.averageFrame * 0.95 + rawDelta * 0.05 : rawDelta;
      let delta = Math.min(rawDelta, 0.05);
      if (context.params.dt) delta = +context.params.dt;
      context.time.dt = delta;
      context.time.t += delta;
      context.time.real = now / 1e3;
      context.time.frame++;

      app.updateSystem("input", delta);

      let simulate = false;
      try {
        simulate =
          context.game.update(delta) !== false &&
          context.game.state !== "title" &&
          context.game.state !== "paused";
      } catch (error) {
        if (!app.loopErrors.game) {
          app.loopErrors.game = 1;
          console.error("[loop] game.update threw: " + ((error && error.stack) || error));
        }
      }

      if (app.showcaseName) {
        if (context.showcaseInfo.update) {
          try {
            context.showcaseInfo.update(delta);
          } catch (error) {
            if (!app.loopErrors.sc) {
              app.loopErrors.sc = 1;
              console.error("[loop] showcase update threw: " + ((error && error.stack) || error));
            }
          }
        }
      } else if (simulate) {
        app.updateSystem("player", delta);
        app.updateSystem("weapon", delta);
        app.updateSystem("enemies", delta);
        app.updateSystem("pickups", delta);
      }

      if (
        context.weapon &&
        context.weapon.setWetness &&
        context.level &&
        context.level.interiorBoxes &&
        context.level.interiorBoxes[0]
      ) {
        const box = context.level.interiorBoxes[0];
        const camera = context.camera.position;
        const inside =
          camera.x > box.min.x &&
          camera.x < box.max.x &&
          camera.z > box.min.z &&
          camera.z < box.max.z &&
          camera.y < box.max.y;
        app.innerWetness +=
          ((inside ? 0.3 : 1) - app.innerWetness) * Math.min(1, delta * (inside ? 0.25 : 0.6));
        try {
          context.weapon.setWetness(app.innerWetness);
        } catch {}
      }

      if (context.game.state !== "paused") {
        app.updateSystem("fx", delta);
        app.updateSystem("ground", delta);
        app.updateSystem("level", delta);
        app.updateSystem("backdrop", delta);
        app.updateSystem("mats", delta);
      }
      app.updateSystem("audio", delta);
      app.updateSystem("hud", delta);

      if (app.shotCamera) {
        context.camera.position.copy(app.shotCamera.pos);
        context.camera.lookAt(app.shotCamera.look);
      }
      if (context.bench) context.bench.frame(rawDelta);

      try {
        context.render.frame(delta);
      } catch (error) {
        if (!app.loopErrors.render) {
          app.loopErrors.render = 1;
          console.error("[loop] render.frame threw: " + ((error && error.stack) || error));
        }
      }

      if (context.input.endFrame) context.input.endFrame();
      window.__frames++;
      if (window.__frames === 2) window.__ready = true;
    });
  }
}

new GameApp()
  .start()
  .catch((error) => reportFatal((error && error.stack) || error));
