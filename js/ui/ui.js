// 断潮 · ui/ui.js

import * as THREE from "../vendor/three.module.js";
import { PLAYER_METRICS, QUALITY_PRESETS } from "../core/config.js";

// ---------------------------------------------------------------------------
// 模块级常量
// ---------------------------------------------------------------------------

/** 罗盘刻度带的像素密度：每度对应的像素数。 */
const PIXELS_PER_DEGREE = 4;
/** 罗盘刻度带的起始角度（含）。 */
const TAPE_START_DEGREES = -90;
/** 罗盘刻度带的结束角度（含）。 */
const TAPE_END_DEGREES = 450;
/** 每 45 度一个方位名。 */
const CARDINAL_LABELS = {
  0: "北",
  45: "东北",
  90: "东",
  135: "东南",
  180: "南",
  225: "西南",
  270: "西",
  315: "西北",
};
/** 交互进度环的周长（半径 19）。 */
const PROMPT_RING_CIRCUMFERENCE = 2 * Math.PI * 19;

/**
 * 创建一个带类名与内部 HTML 的元素。
 */
function createUiElement(tag, className, html) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (html != null) element.innerHTML = html;
  return element;
}

// ---------------------------------------------------------------------------
// HUD / 菜单层
// ---------------------------------------------------------------------------

export class HudLayer {
  constructor(context) {
    this.context = context;

    const uiRoot = document.getElementById("ui");
    this.root = createUiElement("div", "hud");
    this.root.setAttribute("aria-hidden", "true");

    // 罗盘刻度带
    this.compassEl = createUiElement("div", "h-compass");
    this.tapeEl = createUiElement("div", "h-tape");
    let tapeMarkup = "";
    for (let heading = TAPE_START_DEGREES; heading <= TAPE_END_DEGREES; heading += 5) {
      const offset = (heading - TAPE_START_DEGREES) * PIXELS_PER_DEGREE;
      const normalizedHeading = ((heading % 360) + 360) % 360;
      const isMajorTick = normalizedHeading % 45 === 0;
      const isMediumTick = normalizedHeading % 15 === 0;
      tapeMarkup += `<i class="${isMajorTick ? "mj" : isMediumTick ? "md" : "mn"}" style="left:${offset}px"></i>`;
      if (isMajorTick) {
        tapeMarkup += `<b class="${normalizedHeading % 90 === 0 ? "card" : "ic"}" style="left:${offset}px">${CARDINAL_LABELS[normalizedHeading]}</b>`;
      } else if (normalizedHeading % 15 === 0) {
        tapeMarkup += `<b class="num" style="left:${offset}px">${String(normalizedHeading).padStart(3, "0")}</b>`;
      }
    }
    this.tapeEl.innerHTML = tapeMarkup;

    const tapeWrap = createUiElement("div", "h-tape-wrap");
    tapeWrap.appendChild(this.tapeEl);
    this.cardMarksEl = createUiElement("div", "h-cmarks");
    this.headingEl = createUiElement("div", "h-heading", "000");
    this.compassEl.append(tapeWrap, createUiElement("i", "h-needle"), this.cardMarksEl, this.headingEl);

    // 任务目标
    this.objectiveEl = createUiElement(
      "div",
      "h-obj",
      '<div class="h-k">任务目标</div><div class="h-obj-t"></div><div class="h-relays"><span>中继</span><i></i><i></i><i></i><b>0/3</b></div>',
    );
    this.objectiveTextEl = this.objectiveEl.querySelector(".h-obj-t");
    this.relaysEl = this.objectiveEl.querySelector(".h-relays");
    this.relaysCountEl = this.relaysEl.querySelector("b");
    this.relayPips = [...this.relaysEl.querySelectorAll("i")];

    // 警告、准星与命中标记
    this.warnEl = createUiElement("div", "h-warn");
    this.crosshairEl = createUiElement(
      "div",
      "h-cross",
      '<i class="c-t"></i><i class="c-b"></i><i class="c-l"></i><i class="c-r"></i><i class="c-dot"></i>',
    );
    this.crosshairSegments = [...this.crosshairEl.querySelectorAll("i")];
    this.hitMarkerEl = createUiElement("div", "h-hit", "<i></i><i></i><i></i><i></i>");

    // 受击方向弧
    this.arcsEl = createUiElement("div", "h-arcs");
    this.arcs = [];
    for (let index = 0; index < 4; index++) {
      const arcEl = createUiElement(
        "div",
        "h-arc",
        '<svg viewBox="-100 -100 200 200"><path d="M -38 -84 A 92 92 0 0 1 38 -84" /><path class="tip" d="M -7 -97 L 0 -106 L 7 -97" /></svg>',
      );
      this.arcsEl.appendChild(arcEl);
      this.arcs.push({
        el: arcEl,
        life: 0,
        source: new THREE.Vector3(),
        opacity: -1,
        rotation: 1e9,
      });
    }

    // 交互提示
    this.promptEl = createUiElement(
      "div",
      "h-prompt",
      `<svg viewBox="-24 -24 48 48"><circle class="bg" r="19"/><circle class="fg" r="19" stroke-dasharray="${PROMPT_RING_CIRCUMFERENCE.toFixed(2)}" stroke-dashoffset="${PROMPT_RING_CIRCUMFERENCE.toFixed(2)}" transform="rotate(-90)"/></svg><span class="h-key">E</span><span class="h-plabel"></span>`,
    );
    this.promptRingEl = this.promptEl.querySelector(".fg");
    this.promptKeyEl = this.promptEl.querySelector(".h-key");
    this.promptLabelEl = this.promptEl.querySelector(".h-plabel");

    // 事件信息流与临时消息
    this.feedEl = createUiElement("div", "h-feed");
    this.messageEl = createUiElement("div", "h-msg");

    // 生命状态
    this.healthEl = createUiElement(
      "div",
      "h-health",
      '<div class="h-k">生命状态</div><div class="h-hp-row"><b class="h-hp-n">100</b><div class="h-hp-bar">' +
        "<i></i>".repeat(10) +
        "</div></div>",
    );
    this.healthValueEl = this.healthEl.querySelector(".h-hp-n");
    this.healthSegments = [...this.healthEl.querySelectorAll(".h-hp-bar i")];

    // 弹药与武器
    this.ammoEl = createUiElement(
      "div",
      "h-ammo",
      '<div class="h-cue"></div><div class="h-ammo-row"><b class="h-ammo-n">30</b><span class="h-ammo-r">120</span></div><div class="h-pips"></div><div class="h-wname"></div>',
    );
    this.ammoValueEl = this.ammoEl.querySelector(".h-ammo-n");
    this.reserveEl = this.ammoEl.querySelector(".h-ammo-r");
    this.pipsEl = this.ammoEl.querySelector(".h-pips");
    this.weaponNameEl = this.ammoEl.querySelector(".h-wname");
    this.cueEl = this.ammoEl.querySelector(".h-cue");
    this.markersWorldEl = createUiElement("div", "h-marks");

    this.root.append(
      this.markersWorldEl,
      this.compassEl,
      this.objectiveEl,
      this.warnEl,
      this.arcsEl,
      this.crosshairEl,
      this.hitMarkerEl,
      this.promptEl,
      this.feedEl,
      this.messageEl,
      this.healthEl,
      this.ammoEl,
    );
    uiRoot.appendChild(this.root);

    // 指挥中心通讯
    this.commsEl = createUiElement(
      "div",
      "comms",
      '<span class="comms-who">指挥中心</span><span class="comms-t"></span>',
    );
    this.commsEl.setAttribute("role", "status");
    this.commsEl.setAttribute("aria-live", "polite");
    this.commsTextEl = this.commsEl.querySelector(".comms-t");
    uiRoot.appendChild(this.commsEl);

    // 运行时状态
    this.visible = false;
    this.tapeWidth = 420;
    this.viewportWidth = innerWidth;
    this.viewportHeight = innerHeight;

    this.lastAmmo = -1;
    this.lastMag = -1;
    this.lastReserve = -1;
    this.lastWeaponName = null;
    this.lastCue = null;
    this.lastLowAmmo = null;
    this.lastHealth = -1;
    this.lastHealthSegments = -1;
    this.lastHurt = null;
    this.lastHeading = -1;
    this.lastTapeX = 1e9;
    this.lastCrosshairGap = -1;
    this.lastCrosshairVisible = null;
    this.lastPromptVisible = null;
    this.lastPromptText = null;
    this.lastPromptProgress = -1;
    this.lastPromptKey = null;
    this.lastMarkersVisible = null;
    this.lastRelaysDone = -1;
    this.lastRelaysTotal = -1;

    this.ammoPips = [];
    this.objectiveText = "";
    this.objectiveTypedChars = 0;
    this.objectiveTypeAccumulator = 0;

    this.radioQueue = [];
    this.activeRadio = null;
    this.radioTypedChars = 0;
    this.radioTypeAccumulator = 0;
    this.radioRemaining = 0;

    this.warnRemaining = 0;
    this.messageRemaining = 0;
    this.feedItems = [];
    this.markers = [];
    this.projectedPoint = new THREE.Vector3();
    this.lastKillFeed = null;
    this.lastKillFrame = -1;

    // 事件订阅
    addEventListener("resize", () => this.handleResize());
    this.context.events.on("player:hitEnemy", (payload) => this.handleEnemyHit(payload));
    this.context.events.on("enemy:killed", (payload) => this.handleEnemyKilled(payload));
    this.context.events.on("player:hit", (payload) => this.handlePlayerHit(payload));

    this.handleResize();
  }

  /** 处理窗口尺寸变化，重置依赖尺寸的缓存。 */
  handleResize() {
    this.viewportWidth = innerWidth;
    this.viewportHeight = innerHeight;
    this.tapeWidth = this.compassEl.clientWidth || Math.min(420, this.viewportWidth * 0.6);
    this.lastTapeX = 1e9;
    this.lastCrosshairGap = -1;
    for (const marker of this.markers) {
      marker.lastCompassX = 1e9;
      marker.lastWorldKey = "";
    }
  }

  /** 敌机受击：命中标记与弱点提示。 */
  handleEnemyHit(payload) {
    this.hitmarker(
      payload && payload.killed
        ? "kill"
        : payload && (payload.weak || payload.part === "weak")
          ? "weak"
          : "hit",
    );
    if (
      payload &&
      payload.killed &&
      payload.weak &&
      this.lastKillFeed &&
      this.lastKillFrame === this.context.time.frame &&
      !this.lastKillFeed.weak
    ) {
      this.lastKillFeed.weak = true;
      this.lastKillFeed.el.innerHTML += "<em>弱点命中</em>";
    }
  }

  /** 敌人被击杀：写入信息流。 */
  handleEnemyKilled(payload) {
    const enemyType = payload && (payload.type || (payload.enemy && payload.enemy.type));
    const enemyName =
      {
        gull: "机械飞鸥",
        hound: "机械猎犬",
      }[enemyType] || "机械守卫";
    this.lastKillFeed = this.feed(`<b>${enemyName}</b> 已摧毁`);
    this.lastKillFrame = this.context.time.frame;
  }

  /** 玩家受击：在受击方向上点亮一段弧。 */
  handlePlayerHit(payload) {
    if (!payload || !payload.fromPos) return;
    let arc = this.arcs[0];
    for (const candidate of this.arcs) {
      if (candidate.life <= 0) {
        arc = candidate;
        break;
      }
      if (candidate.life < arc.life) arc = candidate;
    }
    arc.source.copy(payload.fromPos);
    arc.life = 1.5;
    arc.max = 1.5;
  }

  /** 显示或隐藏整个 HUD。 */
  show(visible) {
    visible = !!visible;
    if (visible !== this.visible) {
      this.visible = visible;
      this.root.classList.toggle("on", visible);
      if (visible) this.handleResize();
    }
  }

  /** 更新任务目标文本（带打字机效果）。 */
  setObjective(text) {
    text = text || "";
    if (text === this.objectiveText) return;
    this.objectiveText = text;
    this.objectiveTypedChars = 0;
    this.objectiveTypeAccumulator = 0;
    this.objectiveTextEl.textContent = "";
    this.objectiveEl.classList.toggle("has", !!text);
    this.objectiveEl.classList.remove("flash");
    this.objectiveEl.offsetWidth;
    this.objectiveEl.classList.add("flash");
  }

  /** 更新中继进度。 */
  setRelays(done, total) {
    if (done === this.lastRelaysDone && total === this.lastRelaysTotal) return;
    if (total !== this.lastRelaysTotal) {
      this.relayPips.forEach((pip) => pip.remove());
      this.relayPips = [];
      for (let index = 0; index < total; index++) {
        const pip = document.createElement("i");
        this.relaysEl.insertBefore(pip, this.relaysCountEl);
        this.relayPips.push(pip);
      }
    }
    this.lastRelaysDone = done;
    this.lastRelaysTotal = total;
    this.relayPips.forEach((pip, index) => pip.classList.toggle("cut", index < done));
    this.relaysCountEl.textContent = `${done}/${total}`;
    this.relaysEl.classList.toggle("all", done >= total && total > 0);
  }

  /** 重建罗盘与世界中的目标标记。 */
  setMarkers(markerList) {
    for (const marker of this.markers) {
      marker.compassEl.remove();
      marker.worldEl.remove();
    }
    this.markers = (markerList || []).map((marker) => {
      const compassMarker = createUiElement(
        "div",
        "h-cm " + (marker.kind || "relay"),
        `<i></i><b>${marker.short || ""}</b><span></span>`,
      );
      const worldMarker = createUiElement(
        "div",
        "h-wm " + (marker.kind || "relay"),
        `<i></i><b>${marker.short || ""}</b><span></span>`,
      );
      this.cardMarksEl.appendChild(compassMarker);
      this.markersWorldEl.appendChild(worldMarker);
      return {
        ...marker,
        compassEl: compassMarker,
        worldEl: worldMarker,
        compassDistanceEl: compassMarker.querySelector("span"),
        worldDistanceEl: worldMarker.querySelector("span"),
        lastDistance: -1,
        lastCompassX: 1e9,
        lastWorldKey: "",
        visible: null,
      };
    });
  }

  /** 更新交互提示与进度环。 */
  setPrompt(label, progress = 0) {
    const active = !!label;
    if (active !== this.lastPromptVisible) {
      this.lastPromptVisible = active;
      this.promptEl.classList.toggle("on", active);
      if (this.context.input.setPrompt) this.context.input.setPrompt(active);
    }
    if (!active) return;

    const key = this.context.input.touch
      ? "交互"
      : this.context.input.gamepad && !this.context.input.locked
        ? "Y"
        : "E";
    if (key !== this.lastPromptKey) {
      this.lastPromptKey = key;
      this.promptKeyEl.textContent = key;
      this.promptKeyEl.classList.toggle("wide", key.length > 1);
    }

    const promptText = `按住 ${key} · ${label}`;
    if (promptText !== this.lastPromptText) {
      this.lastPromptText = promptText;
      this.promptLabelEl.textContent = promptText;
    }

    const roundedProgress = Math.round(progress * 200) / 200;
    if (roundedProgress !== this.lastPromptProgress) {
      this.lastPromptProgress = roundedProgress;
      this.promptRingEl.setAttribute(
        "stroke-dashoffset",
        (PROMPT_RING_CIRCUMFERENCE * (1 - roundedProgress)).toFixed(2),
      );
      this.promptEl.classList.toggle("busy", roundedProgress > 0);
    }
  }

  /** 排队一条指挥中心通讯。 */
  radio(text, seconds = 4.5) {
    if (text) {
      this.radioQueue.push({
        text,
        secs: seconds,
      });
    }
  }

  /** 清空通讯队列并隐藏通讯栏。 */
  clearRadio() {
    this.radioQueue.length = 0;
    this.activeRadio = null;
    this.commsEl.classList.remove("on");
  }

  /** 显示一条警告。 */
  warn(text, seconds = 3) {
    this.warnEl.textContent = text;
    this.warnRemaining = seconds;
    this.warnEl.classList.remove("on");
    this.warnEl.offsetWidth;
    this.warnEl.classList.add("on");
  }

  /** 显示一条临时消息。 */
  message(text, seconds = 3) {
    this.messageEl.textContent = text || "";
    this.messageRemaining = text ? seconds : 0;
    this.messageEl.classList.toggle("on", !!text);
  }

  /** 向信息流追加一条记录（最多保留 4 条）。 */
  feed(html) {
    const itemEl = createUiElement("div", "h-fl", html);
    this.feedEl.appendChild(itemEl);
    const item = {
      el: itemEl,
      life: 4.2,
      weak: false,
    };
    this.feedItems.push(item);
    while (this.feedItems.length > 4) this.feedItems.shift().el.remove();
    return item;
  }

  /** 播放命中标记动画。 */
  hitmarker(kind = "hit") {
    this.hitMarkerEl.className = "h-hit " + kind;
    const scale = kind === "weak" || kind === "kill" ? 1.5 : 1.15;
    try {
      this.hitMarkerEl.animate(
        [
          {
            opacity: 1,
            transform: `translate(-50%,-50%) scale(${scale})`,
          },
          {
            opacity: 1,
            transform: "translate(-50%,-50%) scale(1)",
            offset: 0.35,
          },
          {
            opacity: 0,
            transform: "translate(-50%,-50%) scale(0.92)",
          },
        ],
        {
          duration: kind === "kill" ? 420 : 240,
          easing: "ease-out",
        },
      );
    } catch {}
  }

  /** 重置临时状态。 */
  reset() {
    this.radioQueue.length = 0;
    this.activeRadio = null;
    this.commsEl.classList.remove("on");
    for (const item of this.feedItems) item.el.remove();
    this.feedItems.length = 0;
    for (const arc of this.arcs) arc.life = 0;
    this.warnRemaining = 0;
    this.warnEl.classList.remove("on");
    this.message("");
    this.setPrompt(null);
    this.setObjective("");
    this.lastHealth = -1;
  }

  /** 每帧刷新 HUD。 */
  update(dt) {
    this.updateRadio(dt);
    if (!this.visible) return;

    const player = this.context.player;
    const weapon = this.context.weapon || {};
    const camera = this.context.camera;
    const ads = player.ads || 0;

    // 罗盘
    let heading = ((-player.yaw * 180) / Math.PI) % 360;
    if (heading < 0) heading += 360;
    const tapeOffset =
      Math.round((this.tapeWidth / 2 - (heading - TAPE_START_DEGREES) * PIXELS_PER_DEGREE) * 2) / 2;
    if (tapeOffset !== this.lastTapeX) {
      this.lastTapeX = tapeOffset;
      this.tapeEl.style.transform = `translate3d(${tapeOffset}px,0,0)`;
    }
    const roundedHeading = Math.round(heading) % 360;
    if (roundedHeading !== this.lastHeading) {
      this.lastHeading = roundedHeading;
      this.headingEl.textContent = String(roundedHeading).padStart(3, "0");
    }

    // 世界中的目标标记
    const showMarkers = ads < 0.5;
    if (showMarkers !== this.lastMarkersVisible) {
      this.lastMarkersVisible = showMarkers;
      this.markersWorldEl.classList.toggle("off", !showMarkers);
    }
    if (this.markers.length) {
      camera.updateMatrixWorld();
      camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
      const horizontalRange = this.tapeWidth / 2 - 14;
      for (const marker of this.markers) {
        const deltaX = marker.pos.x - player.pos.x;
        const deltaZ = marker.pos.z - player.pos.z;
        const distance = Math.round(Math.hypot(deltaX, deltaZ));
        if (distance !== marker.lastDistance) {
          marker.lastDistance = distance;
          const distanceLabel = distance + "米";
          marker.compassDistanceEl.textContent = distanceLabel;
          marker.worldDistanceEl.textContent = distanceLabel;
        }

        let relativeAngle = (Math.atan2(deltaX, -deltaZ) * 180) / Math.PI - heading;
        relativeAngle = ((relativeAngle + 540) % 360) - 180;
        const compassX = Math.round(
          Math.max(-horizontalRange, Math.min(horizontalRange, relativeAngle * PIXELS_PER_DEGREE)),
        );
        if (compassX !== marker.lastCompassX) {
          marker.lastCompassX = compassX;
          marker.compassEl.style.transform = `translate3d(${compassX}px,0,0)`;
          marker.compassEl.classList.toggle("edge", Math.abs(compassX) >= horizontalRange);
        }

        this.projectedPoint
          .set(marker.pos.x, marker.pos.y + (marker.kind === "extract" ? 1.2 : 1.9), marker.pos.z)
          .project(camera);

        let offscreen = false;
        if (this.projectedPoint.z > 1) {
          offscreen = true;
          this.projectedPoint.x = -this.projectedPoint.x;
          this.projectedPoint.y = -this.projectedPoint.y;
        }
        if (
          offscreen ||
          Math.abs(this.projectedPoint.x) > 0.9 ||
          Math.abs(this.projectedPoint.y) > 0.82
        ) {
          offscreen = true;
          const overshoot = Math.max(
            Math.abs(this.projectedPoint.x) / 0.9,
            Math.abs(this.projectedPoint.y) / 0.82,
            0.001,
          );
          this.projectedPoint.x /= overshoot;
          this.projectedPoint.y /= overshoot;
          if (this.projectedPoint.z > 1) {
            const renormalize = Math.max(
              Math.abs(this.projectedPoint.x) / 0.9,
              Math.abs(this.projectedPoint.y) / 0.82,
            );
            if (renormalize < 0.999) {
              this.projectedPoint.x /= renormalize;
              this.projectedPoint.y /= renormalize;
            }
          }
        }

        const screenX = Math.round((this.projectedPoint.x * 0.5 + 0.5) * this.viewportWidth);
        const screenY = Math.round((-this.projectedPoint.y * 0.5 + 0.5) * this.viewportHeight);
        const nearCenter =
          !offscreen && Math.hypot(this.projectedPoint.x, this.projectedPoint.y * 0.6) < 0.16;
        const worldKey =
          screenX +
          "," +
          screenY +
          (offscreen ? "o" : "") +
          (distance < 3 ? "n" : "") +
          (nearCenter ? "d" : "");
        if (worldKey !== marker.lastWorldKey) {
          marker.lastWorldKey = worldKey;
          marker.worldEl.style.transform = `translate3d(${screenX}px,${screenY}px,0)`;
          marker.worldEl.classList.toggle("offscreen", offscreen);
          marker.worldEl.classList.toggle("near", distance < 3);
          marker.worldEl.classList.toggle("dim", nearCenter);
        }
      }
    }

    // 准星
    const crosshairVisible = ads <= 0.6 && player.alive && weapon.state !== "reloading_hidden";
    if (crosshairVisible !== this.lastCrosshairVisible) {
      this.lastCrosshairVisible = crosshairVisible;
      this.crosshairEl.classList.toggle("off", !crosshairVisible);
    }
    if (crosshairVisible) {
      const spread = typeof weapon.spread == "number" ? weapon.spread : 0.012;
      const halfFov = (camera.fov * Math.PI) / 360;
      let gap =
        (Math.tan(spread) / Math.tan(halfFov)) * (this.viewportHeight / 2) +
        4 +
        (player.sprinting ? 10 : 0);
      gap = Math.round(Math.max(4, Math.min(70, gap)) * 2) / 2;
      if (gap !== this.lastCrosshairGap) {
        this.lastCrosshairGap = gap;
        this.crosshairSegments[0].style.transform = `translate3d(-50%,${-gap}px,0) translateY(-100%)`;
        this.crosshairSegments[1].style.transform = `translate3d(-50%,${gap}px,0)`;
        this.crosshairSegments[2].style.transform = `translate3d(${-gap}px,-50%,0) translateX(-100%)`;
        this.crosshairSegments[3].style.transform = `translate3d(${gap}px,-50%,0)`;
      }
    }

    // 弹药
    const magazineSize = Math.max(1, Math.min(60, weapon.magSize | 0 || 30));
    const ammo = Math.max(0, weapon.ammo | 0);
    const reserve = Math.max(0, weapon.reserve | 0);
    if (magazineSize !== this.lastMag) {
      this.lastMag = magazineSize;
      this.pipsEl.innerHTML = "<i></i>".repeat(magazineSize);
      this.ammoPips = [...this.pipsEl.children];
      this.lastAmmo = -1;
    }
    if (ammo !== this.lastAmmo) {
      this.lastAmmo = ammo;
      this.ammoValueEl.textContent = String(ammo).padStart(2, "0");
      for (let index = 0; index < this.ammoPips.length; index++) {
        this.ammoPips[index].className = index < ammo ? "" : "off";
      }
    }
    if (reserve !== this.lastReserve) {
      this.lastReserve = reserve;
      this.reserveEl.textContent = String(reserve).padStart(3, "0");
    }
    if (weapon.name !== this.lastWeaponName) {
      this.lastWeaponName = weapon.name;
      this.weaponNameEl.textContent = weapon.name || "";
    }

    const lowAmmo = ammo <= Math.ceil(magazineSize * 0.27);
    const cue =
      weapon.state === "reloading"
        ? "换弹中"
        : ammo === 0
          ? reserve > 0
            ? this.context.input.touch
              ? "换弹"
              : "R · 换弹"
            : "弹药耗尽"
          : lowAmmo
            ? "弹药不足"
            : "";
    if (cue !== this.lastCue) {
      this.lastCue = cue;
      this.cueEl.textContent = cue;
      this.cueEl.className =
        "h-cue" +
        (cue ? " on" : "") +
        (ammo === 0 && weapon.state !== "reloading" ? " urgent" : "");
    }
    if (lowAmmo !== this.lastLowAmmo) {
      this.lastLowAmmo = lowAmmo;
      this.ammoEl.classList.toggle("low", lowAmmo);
    }

    // 生命状态
    const health = Math.max(0, Math.ceil(player.health));
    const hurt = player.health < player.maxHealth - 0.5;
    if (health !== this.lastHealth) {
      this.lastHealth = health;
      this.healthValueEl.textContent = String(health);
      const filledSegments = Math.ceil((health / player.maxHealth) * this.healthSegments.length);
      if (filledSegments !== this.lastHealthSegments) {
        this.lastHealthSegments = filledSegments;
        for (let index = 0; index < this.healthSegments.length; index++) {
          this.healthSegments[index].className = index < filledSegments ? "" : "off";
        }
        this.healthEl.classList.toggle("crit", filledSegments <= 3);
      }
    }
    if (hurt !== this.lastHurt) {
      this.lastHurt = hurt;
      this.healthEl.classList.toggle("on", hurt);
    }

    // 受击方向弧
    for (const arc of this.arcs) {
      if (arc.life <= 0) {
        if (arc.opacity !== 0) {
          arc.opacity = 0;
          arc.el.style.opacity = "0";
        }
        continue;
      }
      arc.life -= dt;
      const angle =
        Math.atan2(arc.source.x - player.pos.x, -(arc.source.z - player.pos.z)) + player.yaw;
      const angleDegrees = Math.round((angle * 180) / Math.PI);
      if (angleDegrees !== arc.rotation) {
        arc.rotation = angleDegrees;
        arc.el.style.transform = `translate(-50%,-50%) rotate(${angleDegrees}deg)`;
      }
      const opacity = Math.round(Math.min(1, Math.max(0, arc.life / 0.6)) * 20) / 20;
      if (opacity !== arc.opacity) {
        arc.opacity = opacity;
        arc.el.style.opacity = String(opacity);
      }
    }

    // 任务目标打字机
    if (this.objectiveTypedChars < this.objectiveText.length) {
      this.objectiveTypeAccumulator += dt * 46;
      const nextCount = Math.min(
        this.objectiveText.length,
        Math.floor(this.objectiveTypeAccumulator),
      );
      if (nextCount !== this.objectiveTypedChars) {
        this.objectiveTypedChars = nextCount;
        this.objectiveTextEl.textContent = this.objectiveText.slice(0, nextCount);
      }
    }

    // 警告与消息计时
    if (this.warnRemaining > 0) {
      this.warnRemaining -= dt;
      if (this.warnRemaining <= 0) this.warnEl.classList.remove("on");
    }
    if (this.messageRemaining > 0) {
      this.messageRemaining -= dt;
      if (this.messageRemaining <= 0) this.messageEl.classList.remove("on");
    }

    // 信息流条目生命周期
    for (let index = this.feedItems.length - 1; index >= 0; index--) {
      const item = this.feedItems[index];
      item.life -= dt;
      if (item.life <= 0) {
        item.el.remove();
        this.feedItems.splice(index, 1);
      } else if (item.life < 0.6 && !item.exiting) {
        item.exiting = true;
        item.el.classList.add("out");
      }
    }
  }

  /** 推进指挥中心通讯的打字机与停留计时。 */
  updateRadio(dt) {
    if (!this.activeRadio) {
      if (!this.radioQueue.length) return;
      this.activeRadio = this.radioQueue.shift();
      this.radioTypedChars = 0;
      this.radioTypeAccumulator = 0;
      this.radioRemaining = this.activeRadio.secs;
      this.commsTextEl.textContent = "";
      this.commsEl.classList.add("on");
      this.context.events.emit("radio:line", {
        text: this.activeRadio.text,
      });
    }

    const text = this.activeRadio.text;
    if (this.radioTypedChars < text.length) {
      this.radioTypeAccumulator += dt * 58;
      const nextCount = Math.min(text.length, Math.floor(this.radioTypeAccumulator));
      if (nextCount !== this.radioTypedChars) {
        this.radioTypedChars = nextCount;
        this.commsTextEl.textContent = text.slice(0, nextCount);
      }
    } else {
      this.radioRemaining -= dt;
      if (this.radioRemaining <= 0) {
        this.activeRadio = null;
        if (!this.radioQueue.length) this.commsEl.classList.remove("on");
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 标题 / 暂停 / 结算菜单
// ---------------------------------------------------------------------------

const SETTINGS_STORAGE_KEY = "saltline.settings.v1";
const DEFAULT_SETTINGS = {
  quality: "auto",
  sens: 1,
  invertY: false,
  volume: 0.8,
  fov: PLAYER_METRICS.fov,
};
const QUALITY_CHOICES = ["low", "medium", "high", "ultra"];
const QUALITY_LABELS = {
  low: "低",
  medium: "中",
  high: "高",
  ultra: "极高",
};

/** 从 localStorage 读取设置并做范围校验。 */
function loadStoredSettings() {
  const settings = {
    ...DEFAULT_SETTINGS,
  };
  try {
    const stored = JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY) || "null");
    if (stored && typeof stored == "object") {
      if (stored.quality === "auto" || QUALITY_CHOICES.includes(stored.quality)) {
        settings.quality = stored.quality;
      }
      if (Number.isFinite(stored.sens)) {
        settings.sens = Math.min(3, Math.max(0.2, stored.sens));
      }
      settings.invertY = !!stored.invertY;
      if (Number.isFinite(stored.volume)) {
        settings.volume = Math.min(1, Math.max(0, stored.volume));
      }
      if (Number.isFinite(stored.fov)) {
        settings.fov = Math.min(95, Math.max(60, stored.fov));
      }
    }
  } catch {}
  return settings;
}

/** 把设置写回 localStorage。 */
function saveSettings(settings) {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {}
}

/** 把秒数格式化为 mm:ss。 */
function formatClock(seconds) {
  seconds = Math.max(0, Math.floor(seconds));
  return (
    String(Math.floor(seconds / 60)).padStart(2, "0") +
    ":" +
    String(seconds % 60).padStart(2, "0")
  );
}

const DESKTOP_CONTROLS_HTML = `
  <dl class="keys">
    <div><dt>移动</dt><dd><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></dd></div>
    <div><dt>视角</dt><dd>鼠标</dd></div>
    <div><dt>开火</dt><dd>鼠标左键</dd></div>
    <div><dt>瞄准</dt><dd>鼠标右键</dd></div>
    <div><dt>换弹</dt><dd><kbd>R</kbd></dd></div>
    <div><dt>切断中继</dt><dd>按住 <kbd>E</kbd></dd></div>
    <div><dt>跳跃</dt><dd><kbd>Space</kbd></dd></div>
    <div><dt>冲刺</dt><dd><kbd>Shift</kbd></dd></div>
    <div><dt>蹲伏</dt><dd><kbd>C</kbd> 或 <kbd>Ctrl</kbd></dd></div>
    <div><dt>近战</dt><dd><kbd>F</kbd></dd></div>
    <div><dt>暂停</dt><dd><kbd>Esc</kbd> 或 <kbd>P</kbd></dd></div>
  </dl>`;

const TOUCH_CONTROLS_HTML = `
  <dl class="keys">
    <div><dt>移动</dt><dd>左手拇指在左侧任意位置滑动</dd></div>
    <div><dt>视角</dt><dd>在屏幕右侧拖动</dd></div>
    <div><dt>开火</dt><dd>按住“开火”，拖动跟踪目标</dd></div>
    <div><dt>瞄准</dt><dd>点击“瞄准”切换瞄准状态</dd></div>
    <div><dt>换弹</dt><dd>换弹</dd></div>
    <div><dt>跳跃</dt><dd>跳跃</dd></div>
    <div><dt>切断中继</dt><dd>靠近中继并按住“交互”</dd></div>
    <div><dt>冲刺</dt><dd>将摇杆推到最前方</dd></div>
  </dl>`;

export class MenuLayer {
  constructor(context, handlers) {
    this.context = context;
    this.handlers = handlers;
    this.settings = loadStoredSettings();
    this.currentScreen = "none";
    this.previousFocus = null;

    const uiRoot = document.getElementById("ui");
    this.root = document.createElement("div");
    this.root.className = "menu";
    this.root.dataset.screen = "none";
    this.root.innerHTML = `
    <div class="m-veil"></div>
    <div class="m-bars"><i></i><i></i></div>

    <section class="m-screen m-title" data-s="title" aria-label="断潮">
      <div class="m-title-main">
        <div class="m-eyebrow"><span class="m-tag">B4</span><span>断潮小队</span><span class="m-dim">铁锚港区 · 05:42</span></div>
        <h1 class="m-word">断潮<span class="m-subtitle">铁锚港</span></h1>
        <p class="m-premise">磁暴过后，港区调度 AI「灯塔」失控，封锁了四号泊位。切断三处中继，解除封锁，登上夜鹭号撤离。</p>
        <div class="m-actions">
          <button class="btn primary" data-act="deploy">开始行动</button>
          <button class="btn" data-act="settings">设置</button>
          <button class="btn" data-act="about">任务背景</button>
          <button class="btn m-only-narrow" data-act="controls">操作说明</button>
        </div>
        <p class="m-note">第一人称战术射击 · 开发体验版</p>
      </div>
      <aside class="m-legend" aria-label="操作速览">
        <div><span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> 移动</span><span><kbd>鼠标</kbd> 视角</span><span><kbd>左键</kbd> 开火</span><span><kbd>右键</kbd> 瞄准</span><span><kbd>R</kbd> 换弹</span></div>
        <div><span><kbd>E</kbd> 切断中继</span><span><kbd>Space</kbd> 跳跃</span><span><kbd>Shift</kbd> 冲刺</span><span><kbd>C</kbd> 蹲伏</span><span><kbd>Esc</kbd> 暂停</span></div>
        <div class="lg-touch"><em>触屏操作</em><span>左手拇指移动</span><span>右手拇指转动视角</span><span>屏幕按钮：开火 · 瞄准 · 换弹 · 跳跃</span></div>
      </aside>
    </section>

    <section class="m-screen m-card" data-s="paused" aria-label="已暂停">
      <div class="m-k">行动暂时中止</div>
      <h2 class="m-h">已暂停</h2>
      <p class="m-line" data-f="lookmode"></p>
      <div class="m-actions col">
        <button class="btn primary" data-act="resume">继续游戏</button>
        <button class="btn" data-act="settings">设置</button>
        <button class="btn" data-act="controls">操作说明</button>
        <button class="btn" data-act="restart">重新开始任务</button>
      </div>
    </section>

    <section class="m-screen m-card m-dead" data-s="dead" aria-label="信号中断">
      <div class="m-k">断潮队员倒下</div>
      <h2 class="m-h">信号中断</h2>
      <dl class="m-stats"><div><dt>生存时间</dt><dd data-f="dead-time">00:00</dd></div><div><dt>已切断中继</dt><dd data-f="dead-relays">0/3</dd></div></dl>
      <div class="m-actions col"><button class="btn primary" data-act="retry">重试</button></div>
    </section>

    <section class="m-screen m-card m-debrief" data-s="complete" aria-label="行动简报">
      <div class="m-k">四号泊位 · 行动简报</div>
      <h2 class="m-h">铁锚港区已解除封锁</h2>
      <div class="m-rating"><span>行动评级</span><b data-f="rating">干净利落</b></div>
      <dl class="m-stats">
        <div><dt>用时</dt><dd data-f="time">00:00</dd></div>
        <div><dt>命中率</dt><dd data-f="acc">0%</dd></div>
        <div><dt>摧毁机械</dt><dd data-f="kills">0</dd></div>
        <div><dt>重试次数</dt><dd data-f="retries">0</dd></div>
      </dl>
      <div class="m-actions col"><button class="btn primary" data-act="redeploy">再次出击</button></div>
    </section>

    <div class="panel" role="dialog" aria-modal="true" aria-label="设置与操作" tabindex="-1" hidden>
      <header class="panel-h">
        <div class="tabs" role="tablist">
          <button class="tab" role="tab" data-tab="settings" aria-selected="true">设置</button>
          <button class="tab" role="tab" data-tab="controls" aria-selected="false">操作说明</button>
        <button class="tab" role="tab" data-tab="about" aria-selected="false">任务背景</button>
        </div>
        <button class="btn small" data-act="close-panel">关闭</button>
      </header>
      <div class="panel-b about-copy" data-pane="about" hidden>
        <h3>断潮</h3>
        <p>2049 年，北海。全自动深水港「铁锚港」在一场磁暴后失去联络，港区调度 AI「灯塔」把所有自动机械锁死在警戒协议下，封锁了四号泊位。</p>
        <p>「断潮小队」的接应艇在港外失联，你是唯一还在场内的队员。指挥中心只剩一条断续的通讯链路，能为你标注三处中继的位置。</p>
        <p>切断堆场、仓库、码头的三处中继，让港区主控重新接管；然后赶到码头南端的舷梯，登上待命的撤离艇「夜鹭号」。</p>
        <p>港区里没有活人，只有还在执行旧指令的机械。别让它们把你留在铁锚港。</p>
      </div>
      <div class="panel-b" data-pane="settings">
        <div class="row"><label id="l-q">画面质量</label>
          <div class="seg" role="group" aria-labelledby="l-q">${QUALITY_CHOICES.map(
            (quality) =>
              `<button data-q="${quality}" aria-pressed="false">${QUALITY_LABELS[quality]}</button>`,
          ).join("")}</div></div>
        <div class="row"><label for="s-sens">鼠标灵敏度</label><div class="slider"><input id="s-sens" type="range" min="0.2" max="3" step="0.05"><output data-o="sens"></output></div></div>
        <div class="row"><label id="l-inv">反转垂直视角</label><button class="toggle" data-act="invert" aria-labelledby="l-inv" aria-pressed="false"><i></i><span>关闭</span></button></div>
        <div class="row"><label for="s-vol">主音量</label><div class="slider"><input id="s-vol" type="range" min="0" max="100" step="1"><output data-o="vol"></output></div></div>
        <div class="row"><label for="s-fov">视野范围</label><div class="slider"><input id="s-fov" type="range" min="60" max="95" step="1"><output data-o="fov"></output></div></div>
        <div class="row" data-row="fs"><label id="l-fs">显示模式</label><button class="btn small" data-act="fullscreen" aria-labelledby="l-fs fs-t"><span id="fs-t">进入全屏</span></button></div>
        <p class="panel-note" data-f="qnote"></p>
      </div>
      <div class="panel-b" data-pane="controls" hidden>
        <h3>键盘 · 鼠标</h3>${DESKTOP_CONTROLS_HTML}
        <p class="panel-note">若浏览器无法捕获鼠标，按住鼠标按钮并拖动以调整视角（左键同时开火，右键同时瞄准）。方向键或 <kbd>I</kbd><kbd>J</kbd><kbd>K</kbd><kbd>L</kbd> 转向，<kbd>Enter</kbd> 开火。</p>
        <h3>触屏操作</h3>${TOUCH_CONTROLS_HTML}
        <h3>手柄</h3>
        <p class="panel-note">摇杆移动与转动视角 · RT 开火 · LT 瞄准 · A 跳跃 · B 蹲伏 · X 换弹 · Y 切断中继 · L3 冲刺 · Start 暂停。</p>
      </div>
    </div>

    <div class="loc-card" aria-hidden="true"><i></i><b>铁锚港区 · 四号泊位 · 05:42</b><span>断潮小队 · 单兵行动，无人支援</span></div>
  `;
    uiRoot.appendChild(this.root);

    this.panel = this.query(".panel");
    this.locationCardEl = this.query(".loc-card");
    this.sensitivityInput = this.query("#s-sens");
    this.volumeInput = this.query("#s-vol");
    this.fovInput = this.query("#s-fov");

    // 全屏支持检测
    this.fullscreenRow = this.query('[data-row="fs"]');
    this.fullscreenLabel = this.query("#fs-t");
    this.fullscreenTarget = document.getElementById("app") || document.documentElement;
    const canFullscreen =
      this.fullscreenTarget &&
      (this.fullscreenTarget.requestFullscreen || this.fullscreenTarget.webkitRequestFullscreen) &&
      document.fullscreenEnabled !== false &&
      document.webkitFullscreenEnabled !== false;
    if (!canFullscreen) this.fullscreenRow.hidden = true;

    // 设置项事件
    this.sensitivityInput.addEventListener("input", () => {
      this.settings.sens = +this.sensitivityInput.value;
      this.applySettings("sens");
      this.syncSettingsUi();
      saveSettings(this.settings);
    });
    this.volumeInput.addEventListener("input", () => {
      this.settings.volume = +this.volumeInput.value / 100;
      this.applySettings("volume");
      this.syncSettingsUi();
      saveSettings(this.settings);
    });
    this.fovInput.addEventListener("input", () => {
      this.settings.fov = +this.fovInput.value;
      this.applySettings("fov");
      this.syncSettingsUi();
      saveSettings(this.settings);
    });

    document.addEventListener("fullscreenchange", () => this.updateFullscreenLabel());
    document.addEventListener("webkitfullscreenchange", () => this.updateFullscreenLabel());

    // 菜单交互
    this.root.addEventListener("click", (event) => this.handleClick(event));
    this.root.addEventListener("mouseover", (event) => this.handleMouseOver(event));
    this.root.addEventListener("keydown", (event) => this.handleKeyDown(event));

    this.syncSettingsUi();
  }

  /** 在菜单根节点内查询单个元素。 */
  query(selector) {
    return this.root.querySelector(selector);
  }

  /** 在菜单根节点内查询所有匹配元素。 */
  queryAll(selector) {
    return [...this.root.querySelectorAll(selector)];
  }

  /** 通过 data-f 名称查询字段。 */
  findField(name) {
    return this.root.querySelector(`[data-f="${name}"]`);
  }

  /** 应用设置到各子系统；changedKey 为空时应用全部。 */
  applySettings(changedKey) {
    const context = this.context;
    const settings = this.settings;

    if (!changedKey || changedKey === "sens") context.input.sensitivity = settings.sens;
    if (!changedKey || changedKey === "invertY") context.input.invertY = settings.invertY;
    if (!changedKey || changedKey === "volume") {
      try {
        if (context.audio && context.audio.setVolume) context.audio.setVolume(settings.volume);
      } catch (error) {
        console.error(error);
      }
    }
    if (!changedKey || changedKey === "fov") {
      if (context.player && context.player.setFov) context.player.setFov(settings.fov);
    }
    if (
      changedKey === "quality" ||
      (!changedKey &&
        settings.quality !== "auto" &&
        !context.params.shot &&
        !context.params.q &&
        settings.quality !== (context.quality && context.quality.name))
    ) {
      const preset = QUALITY_PRESETS[settings.quality];
      if (preset) {
        try {
          if (context.render && context.render.setQuality) {
            context.render.setQuality({
              ...preset,
            });
          } else {
            context.quality = {
              ...preset,
            };
          }
        } catch (error) {
          console.error("[game] setQuality failed", error);
        }
      }
    }
  }

  /** 把设置同步到菜单控件。 */
  syncSettingsUi() {
    const settings = this.settings;
    const activeQuality =
      settings.quality === "auto" ? this.context.quality && this.context.quality.name : settings.quality;
    for (const button of this.queryAll(".seg button")) {
      button.setAttribute("aria-pressed", String(button.dataset.q === activeQuality));
    }

    this.sensitivityInput.value = settings.sens;
    this.volumeInput.value = Math.round(settings.volume * 100);
    this.fovInput.value = settings.fov;
    this.query('[data-o="sens"]').textContent = settings.sens.toFixed(2) + "\xD7";
    this.query('[data-o="vol"]').textContent = Math.round(settings.volume * 100) + "%";
    this.query('[data-o="fov"]').textContent = Math.round(settings.fov) + "\xB0";

    const invertButton = this.query('[data-act="invert"]');
    invertButton.setAttribute("aria-pressed", String(settings.invertY));
    invertButton.querySelector("span").textContent = settings.invertY ? "开启" : "关闭";
    this.findField("qnote").textContent =
      settings.quality === "auto"
        ? `已根据设备自动选择画质（${QUALITY_LABELS[activeQuality] || "默认"}），运行不流畅时可降低画质。`
        : "画质设置立即生效；阴影和反射需要片刻重新生成。";
  }

  /** 当前全屏元素（兼容 webkit 前缀）。 */
  getFullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  /** 全屏不可用时更新按钮文案。 */
  fullscreenUnsupported() {
    this.fullscreenLabel.textContent = "当前环境不支持全屏";
  }

  /** 进入或退出全屏。 */
  toggleFullscreen() {
    try {
      if (this.getFullscreenElement()) {
        (document.exitFullscreen || document.webkitExitFullscreen).call(document);
        return;
      }
      const request = (
        this.fullscreenTarget.requestFullscreen || this.fullscreenTarget.webkitRequestFullscreen
      ).call(this.fullscreenTarget);
      if (request && request.catch) request.catch(this.fullscreenUnsupported.bind(this));
    } catch {
      this.fullscreenUnsupported();
    }
  }

  /** 根据当前全屏状态刷新按钮文案。 */
  updateFullscreenLabel() {
    this.fullscreenLabel.textContent = this.getFullscreenElement() ? "退出全屏" : "进入全屏";
  }

  /** 打开设置/操作/背景面板。 */
  openPanel(tab) {
    this.previousFocus = document.activeElement;
    this.panel.hidden = false;
    this.root.classList.add("panel-open");
    this.selectTab(tab || "settings");
    try {
      this.panel.focus({
        preventScroll: true,
      });
    } catch {}
  }

  /** 关闭面板；返回是否确实关闭了面板。 */
  closePanel() {
    if (this.panel.hidden) return false;
    this.panel.hidden = true;
    this.root.classList.remove("panel-open");
    if (this.previousFocus && this.previousFocus.focus && this.root.contains(this.previousFocus)) {
      this.previousFocus.focus();
    } else {
      this.focusPrimary();
    }
    return true;
  }

  /** 切换面板标签页。 */
  selectTab(tab) {
    for (const button of this.queryAll(".tab")) {
      button.setAttribute("aria-selected", String(button.dataset.tab === tab));
    }
    for (const pane of this.queryAll(".panel-b")) {
      pane.hidden = pane.dataset.pane !== tab;
    }
  }

  /** 聚焦当前界面的主按钮。 */
  focusPrimary() {
    const primary = this.root.querySelector(
      `.m-screen[data-s="${this.currentScreen}"] .btn.primary`,
    );
    if (primary) {
      try {
        primary.focus({
          preventScroll: true,
        });
      } catch {}
    }
  }

  /** 处理菜单内的点击。 */
  handleClick(event) {
    const button = event.target.closest("button");
    if (!button || !this.root.contains(button)) return;

    this.context.events.emit("ui:click", {});

    if (button.dataset.q) {
      this.settings.quality = button.dataset.q;
      this.applySettings("quality");
      this.syncSettingsUi();
      saveSettings(this.settings);
      return;
    }
    if (button.dataset.tab) {
      this.selectTab(button.dataset.tab);
      return;
    }

    const action = button.dataset.act;
    if (action === "about") {
      this.openPanel("about");
    } else if (action === "settings") {
      this.openPanel("settings");
    } else if (action === "controls") {
      this.openPanel("controls");
    } else if (action === "close-panel") {
      this.closePanel();
    } else if (action === "invert") {
      this.settings.invertY = !this.settings.invertY;
      this.applySettings("invertY");
      this.syncSettingsUi();
      saveSettings(this.settings);
    } else if (action === "fullscreen") {
      this.toggleFullscreen();
    } else if (action && this.handlers[action]) {
      this.handlers[action](event);
    }
  }

  /** 处理按钮悬停音效触发。 */
  handleMouseOver(event) {
    const button = event.target.closest("button");
    if (button && event.relatedTarget && !button.contains(event.relatedTarget)) {
      this.context.events.emit("ui:hover", {});
    }
  }

  /** 处理 Esc 关闭面板与 Tab 焦点循环。 */
  handleKeyDown(event) {
    if (event.code === "Escape" && !this.panel.hidden) {
      this.closePanel();
      event.stopPropagation();
      event.preventDefault();
    }
    if (event.code === "Tab" && !this.panel.hidden) {
      const focusable = [...this.panel.querySelectorAll("button, input")].filter(
        (element) => element.offsetParent !== null,
      );
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        last.focus();
        event.preventDefault();
      } else if (!event.shiftKey && document.activeElement === last) {
        first.focus();
        event.preventDefault();
      }
    }
  }

  /** 切换界面：title / paused / dead / complete / none。 */
  show(screen) {
    if (screen === this.currentScreen) return;
    this.currentScreen = screen;
    this.root.dataset.screen = screen;
    this.closePanel();
    this.root.classList.toggle("open", screen !== "none");
    if (screen !== "none") {
      this.syncSettingsUi();
      setTimeout(() => this.focusPrimary(), 30);
    } else if (document.activeElement && this.root.contains(document.activeElement)) {
      document.activeElement.blur();
    }
  }

  /** 显示或隐藏地点卡片。 */
  locationCard(visible) {
    this.locationCardEl.classList.toggle("on", !!visible);
  }

  /** 更新暂停界面的视角模式说明。 */
  setLookMode(text) {
    this.findField("lookmode").textContent = text || "";
  }

  /** 更新死亡结算数据。 */
  setDead({ time, relays, total }) {
    this.findField("dead-time").textContent = formatClock(time);
    this.findField("dead-relays").textContent = `${relays}/${total}`;
  }

  /** 更新通关简报数据。 */
  setDebrief({ time, accuracy, kills, retries, rating }) {
    this.findField("time").textContent = formatClock(time);
    this.findField("acc").textContent = accuracy == null ? "—" : Math.round(accuracy * 100) + "%";
    this.findField("kills").textContent = String(kills);
    this.findField("retries").textContent = String(retries);
    this.findField("rating").textContent = rating;
  }

  /** 格式化 mm:ss。 */
  fmtTime(seconds) {
    return formatClock(seconds);
  }

  get screen() {
    return this.currentScreen;
  }

  get panelOpen() {
    return !this.panel.hidden;
  }
}
