// 断潮 · player/input.js

const KEY_BINDINGS = {
  KeyW: "forward",
  KeyS: "back",
  KeyA: "left",
  KeyD: "right",
  Space: "jump",
  ShiftLeft: "sprint",
  ShiftRight: "sprint",
  KeyC: "crouch",
  ControlLeft: "crouch",
  ControlRight: "crouch",
  KeyR: "reload",
  KeyE: "interact",
  KeyF: "melee",
  KeyV: "melee",
  Escape: "pause",
  KeyP: "pause",
  KeyQ: "alt",
  Enter: "fire",
  NumpadEnter: "fire",
  ArrowLeft: "turnL",
  ArrowRight: "turnR",
  ArrowUp: "turnU",
  ArrowDown: "turnD",
  KeyJ: "turnL",
  KeyL: "turnR",
  KeyI: "turnU",
  KeyK: "turnD",
};

const MOUSE_LOOK_SENSITIVITY = 0.0021;
const TOUCH_LOOK_SENSITIVITY = 0.0052;
const KEY_TURN_RATE = 2.1;
const GAMEPAD_LOOK_RATE = 3;
const TOUCH_STICK_RADIUS = 58;

// 游戏未激活时仍可响应的动作
const ALWAYS_ACTIVE_ACTIONS = {
  pause: 1,
};

const GAMEPAD_BUTTON_ACTIONS = {
  0: "jump",
  1: "crouch",
  2: "reload",
  3: "interact",
  5: "melee",
  6: "ads",
  7: "fire",
  9: "pause",
  10: "sprint",
  11: "melee",
};

function normalizeAxis(value) {
  const magnitude = Math.abs(value);
  return magnitude < 0.16 ? 0 : (Math.sign(value) * (magnitude - 0.16)) / 0.84;
}

function mouseActionForButton(button) {
  return button === 0 ? "fire" : button === 2 ? "ads" : button === 1 ? "melee" : null;
}

export class InputController {
  constructor(ctx) {
    this.ctx = ctx;
    this.viewElement = (ctx.renderer && ctx.renderer.domElement) || document.getElementById("view");
    this.uiElement = document.getElementById("ui");

    // 输入源与内部状态
    this.activeActions = new Set();
    this.pressedActions = new Set();
    this.sources = {
      key: new Set(),
      mouse: new Set(),
      touch: new Set(),
      pad: new Set(),
    };
    this.gameplayActive = false;
    this.lockEverAcquired = false;
    this.lockRequestTime = 0;
    this.lockFailureCount = 0;
    this.mouseButtonMask = 0;
    this.modeListeners = [];

    // 对外状态
    this.move = {
      x: 0,
      y: 0,
    };
    this.look = {
      dx: 0,
      dy: 0,
    };
    this.fire = false;
    this.ads = false;
    this.sprint = false;
    this.crouch = false;
    this.locked = false;
    this.touch = false;
    this.gamepad = false;
    this.sensitivity = 1;
    this.invertY = false;
    this.mode = "lock";

    // 拖拽视角
    this.pointerX = 0.5;
    this.pointerY = 0.5;
    this.dragActive = false;

    // 触屏控件
    this.touchControls = null;
    this.lastTouchTime = 0;
    this.touchAdsToggle = false;
    this.stickTouchId = -1;
    this.stickOriginX = 0;
    this.stickOriginY = 0;
    this.stickMoveX = 0;
    this.stickMoveY = 0;
    this.lookTouchId = -1;
    this.lookTouchX = 0;
    this.lookTouchY = 0;
    this.fireTouchId = -1;
    this.fireTouchX = 0;
    this.fireTouchY = 0;

    // 手柄
    this.gamepadSupported = typeof navigator !== "undefined" && !!navigator.getGamepads;
    this.gamepadMoveX = 0;
    this.gamepadMoveY = 0;

    this.bindEvents();
  }

  // ---------- 对外接口 ----------

  down(action) {
    return this.activeActions.has(action) && (this.gameplayActive || ALWAYS_ACTIVE_ACTIONS[action] === 1);
  }

  pressed(action) {
    return this.pressedActions.has(action) && (this.gameplayActive || ALWAYS_ACTIVE_ACTIONS[action] === 1);
  }

  update(delta) {
    this.pollGamepad(delta);

    if (this.lockRequestTime && performance.now() - this.lockRequestTime > 1200 && !this.locked) {
      this.handlePointerLockFailure();
    }

    if (this.mode === "drag" && this.gameplayActive && this.dragActive && !this.locked) {
      const edgeX =
        this.pointerX < 0.12
          ? -(0.12 - this.pointerX) / 0.12
          : this.pointerX > 0.88
            ? (this.pointerX - 0.88) / 0.12
            : 0;
      const edgeY =
        this.pointerY < 0.1
          ? -(0.1 - this.pointerY) / 0.1
          : this.pointerY > 0.9
            ? (this.pointerY - 0.9) / 0.1
            : 0;
      this.look.dx += edgeX * 2.4 * delta * this.sensitivity;
      this.look.dy += edgeY * 1.2 * delta * this.sensitivity * (this.invertY ? -1 : 1);
    }

    let moveX = 0;
    let moveY = 0;
    let sprinting = false;

    if (this.gameplayActive) {
      moveX = (this.activeActions.has("right") ? 1 : 0) - (this.activeActions.has("left") ? 1 : 0);
      moveY = (this.activeActions.has("forward") ? 1 : 0) - (this.activeActions.has("back") ? 1 : 0);
      sprinting = this.activeActions.has("sprint");

      if (this.stickTouchId >= 0) {
        moveX += this.stickMoveX;
        moveY += this.stickMoveY;
        if (Math.hypot(this.stickMoveX, this.stickMoveY) > 0.93 && this.stickMoveY > 0.8) {
          sprinting = true;
        }
      }

      moveX += this.gamepadMoveX;
      moveY += this.gamepadMoveY;

      const magnitude = Math.hypot(moveX, moveY);
      if (magnitude > 1) {
        moveX /= magnitude;
        moveY /= magnitude;
      }

      const turnX = (this.activeActions.has("turnR") ? 1 : 0) - (this.activeActions.has("turnL") ? 1 : 0);
      const turnY = (this.activeActions.has("turnD") ? 1 : 0) - (this.activeActions.has("turnU") ? 1 : 0);
      if (turnX) {
        this.look.dx += turnX * KEY_TURN_RATE * delta;
      }
      if (turnY) {
        this.look.dy += turnY * KEY_TURN_RATE * 0.6 * delta;
      }
    }

    this.move.x = moveX;
    this.move.y = moveY;
    this.fire = this.gameplayActive && this.activeActions.has("fire");
    this.ads = this.gameplayActive && (this.activeActions.has("ads") || this.touchAdsToggle);
    this.sprint = this.gameplayActive && sprinting;
    this.crouch = this.gameplayActive && this.activeActions.has("crouch");
  }

  endFrame() {
    this.pressedActions.clear();
    this.look.dx = 0;
    this.look.dy = 0;
  }

  requestLock() {
    if (this.touch || this.locked) return;
    if (!this.viewElement.requestPointerLock) {
      this.handlePointerLockFailure();
      return;
    }
    try {
      this.lockRequestTime = performance.now();
      const request = this.viewElement.requestPointerLock();
      if (request && request.catch) {
        request.catch(() => this.handlePointerLockFailure());
      }
    } catch {
      this.handlePointerLockFailure();
    }
    try {
      this.viewElement.focus({
        preventScroll: true,
      });
    } catch {}
  }

  exitLock() {
    try {
      if (document.pointerLockElement) {
        document.exitPointerLock();
      }
    } catch {}
  }

  setGameplay(active) {
    active = !!active;
    if (active === this.gameplayActive) return;
    this.gameplayActive = active;
    if (!active) {
      this.clearInputs();
    }
    if (this.touchControls) {
      this.touchControls.root.classList.toggle("on", active && this.touch);
    }
  }

  setPrompt(visible) {
    if (this.touchControls) {
      this.touchControls.btn.interact.classList.toggle("on", !!visible);
    }
  }

  onModeChange(callback) {
    this.modeListeners.push(callback);
  }

  describeMode() {
    if (this.mode === "touch") return "触屏操作已启用";
    if (this.mode === "drag") {
      return "鼠标捕获不可用：移动鼠标调整视角，停在屏幕边缘持续转向；点击开火；方向键或 IJKL 也可转向";
    }
    if (this.locked) return "鼠标已捕获，按 Esc 释放";
    return "点击游戏画面以捕获鼠标";
  }

  // ---------- 内部实现 ----------

  bindEvents() {
    window.addEventListener("keydown", (event) => this.handleKeyDown(event));
    window.addEventListener("keyup", (event) => {
      this.setSourceAction("key", KEY_BINDINGS[event.code], false);
    });
    window.addEventListener("blur", () => {
      this.clearInputs();
    });

    this.viewElement.addEventListener("mousedown", (event) => this.handleMouseDown(event));
    window.addEventListener("mouseup", (event) => this.handleMouseUp(event));
    window.addEventListener("contextmenu", (event) => {
      if (event.target === this.viewElement || this.gameplayActive) {
        event.preventDefault();
      }
    });
    window.addEventListener("mousemove", (event) => this.handleMouseMove(event));
    document.addEventListener("pointerlockchange", () => this.handlePointerLockChange());
    document.addEventListener("pointerlockerror", () => this.handlePointerLockFailure());
    document.addEventListener("mouseleave", () => {
      this.dragActive = false;
    });

    window.addEventListener(
      "touchstart",
      () => {
        this.lastTouchTime = performance.now();
        this.enableTouch();
      },
      {
        passive: true,
        capture: true,
      },
    );
    this.viewElement.addEventListener(
      "touchstart",
      (event) => this.handleTouchStart(event),
      {
        passive: false,
      },
    );
    this.viewElement.addEventListener(
      "touchmove",
      (event) => this.handleTouchMove(event),
      {
        passive: false,
      },
    );
    this.viewElement.addEventListener(
      "touchend",
      (event) => this.handleTouchEnd(event),
      {
        passive: false,
      },
    );
    this.viewElement.addEventListener(
      "touchcancel",
      (event) => this.handleTouchEnd(event),
      {
        passive: false,
      },
    );
  }

  setMode(mode) {
    if (this.mode === mode) return;
    this.mode = mode;
    for (const listener of this.modeListeners) {
      try {
        listener(mode);
      } catch (error) {
        console.error(error);
      }
    }
  }

  setSourceAction(source, action, active) {
    if (!action) return;
    const sourceActions = this.sources[source];
    if (active) {
      if (sourceActions.has(action)) return;
      sourceActions.add(action);
      if (!this.activeActions.has(action)) {
        this.activeActions.add(action);
        this.pressedActions.add(action);
      }
    } else {
      if (!sourceActions.delete(action)) return;
      if (
        !this.sources.key.has(action) &&
        !this.sources.mouse.has(action) &&
        !this.sources.touch.has(action) &&
        !this.sources.pad.has(action)
      ) {
        this.activeActions.delete(action);
      }
    }
  }

  clearInputs() {
    for (const source in this.sources) {
      this.sources[source].clear();
    }
    this.activeActions.clear();
    this.mouseButtonMask = 0;
    this.touchAdsToggle = false;
    if (this.touchControls) {
      this.touchControls.btn.ads.classList.remove("active");
      this.resetStick();
      this.lookTouchId = -1;
      this.fireTouchId = -1;
    }
  }

  // ---------- 键鼠 ----------

  handleKeyDown(event) {
    const action = KEY_BINDINGS[event.code];
    if (!action) return;
    const target = event.target;
    const isTextInput =
      target && (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA");
    const isButtonActivation =
      target &&
      target.tagName === "BUTTON" &&
      (event.code === "Space" || event.code === "Enter" || event.code === "NumpadEnter");
    if (isTextInput || isButtonActivation) return;
    if (
      this.gameplayActive &&
      (event.code === "Space" || event.code.startsWith("Arrow") || event.code === "ControlLeft")
    ) {
      event.preventDefault();
    }
    if (!event.repeat) {
      this.setSourceAction("key", action, true);
    }
  }

  handleMouseDown(event) {
    if (this.touch && performance.now() - this.lastTouchTime < 800) return;
    if (!this.gameplayActive) return;
    if (!this.locked && this.mode === "lock") {
      this.requestLock();
      event.preventDefault();
      return;
    }
    this.mouseButtonMask |= 1 << event.button;
    this.setSourceAction("mouse", mouseActionForButton(event.button), true);
    event.preventDefault();
  }

  handleMouseUp(event) {
    this.mouseButtonMask &= ~(1 << event.button);
    this.setSourceAction("mouse", mouseActionForButton(event.button), false);
  }

  handleMouseMove(event) {
    if (!this.gameplayActive) return;
    if (this.mode === "drag") {
      this.pointerX = event.clientX / Math.max(1, window.innerWidth);
      this.pointerY = event.clientY / Math.max(1, window.innerHeight);
      this.dragActive = true;
    }
    if (!this.locked && this.mode !== "drag") return;
    const movementX = event.movementX || 0;
    const movementY = event.movementY || 0;
    if (Math.abs(movementX) > 400 || Math.abs(movementY) > 400) return;
    this.look.dx += movementX * MOUSE_LOOK_SENSITIVITY * this.sensitivity;
    this.look.dy += movementY * MOUSE_LOOK_SENSITIVITY * this.sensitivity * (this.invertY ? -1 : 1);
  }

  handlePointerLockChange() {
    this.locked = document.pointerLockElement === this.viewElement;
    if (this.locked) {
      this.lockEverAcquired = true;
      this.lockRequestTime = 0;
      this.lockFailureCount = 0;
      if (!this.touch) {
        this.setMode("lock");
      }
    } else {
      this.sources.mouse.clear();
      this.activeActions.delete("fire");
      this.activeActions.delete("ads");
      for (const action of this.sources.key) {
        this.activeActions.add(action);
      }
      this.mouseButtonMask = 0;
    }
    this.ctx.events.emit("input:lock", {
      locked: this.locked,
    });
  }

  handlePointerLockFailure() {
    this.lockRequestTime = 0;
    if (this.locked || this.touch) return;
    this.lockFailureCount++;
    if (!this.lockEverAcquired) {
      this.setMode("drag");
    }
  }

  // ---------- 触屏 ----------

  createTouchControls() {
    const root = document.createElement("div");
    root.className = "touch";
    root.innerHTML =
      '<div class="t-stick"><i class="t-ring"></i><i class="t-nub"></i></div><button class="t-btn t-fire" data-a="fire" aria-label="开火"><span>开火</span></button><button class="t-btn t-ads" data-a="ads" aria-label="瞄准"><span>瞄准</span></button><button class="t-btn t-reload" data-a="reload" aria-label="换弹"><span>换弹</span></button><button class="t-btn t-jump" data-a="jump" aria-label="跳跃"><span>跳跃</span></button><button class="t-btn t-interact" data-a="interact" aria-label="Interact"><span>交互</span></button><button class="t-btn t-pause" data-a="pause" aria-label="暂停"><span>暂停</span></button>';
    this.uiElement.appendChild(root);

    const query = (selector) => root.querySelector(selector);
    const controls = {
      root,
      stick: query(".t-stick"),
      nub: query(".t-nub"),
      btn: {
        fire: query(".t-fire"),
        ads: query(".t-ads"),
        reload: query(".t-reload"),
        jump: query(".t-jump"),
        interact: query(".t-interact"),
        pause: query(".t-pause"),
      },
    };

    for (const name in controls.btn) {
      const button = controls.btn[name];
      button.addEventListener(
        "touchstart",
        (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.lastTouchTime = performance.now();
          const touch = event.changedTouches[0];
          if (name === "ads") {
            this.touchAdsToggle = !this.touchAdsToggle;
            button.classList.toggle("active", this.touchAdsToggle);
            return;
          }
          if (name === "fire") {
            this.fireTouchId = touch.identifier;
            this.fireTouchX = touch.clientX;
            this.fireTouchY = touch.clientY;
          }
          button.classList.add("active");
          this.setSourceAction("touch", name, true);
        },
        {
          passive: false,
        },
      );

      const handleEnd = (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (name === "ads") return;
        if (name === "fire") {
          let matched = false;
          for (const touch of event.changedTouches) {
            if (touch.identifier === this.fireTouchId) {
              matched = true;
            }
          }
          if (!matched) return;
          this.fireTouchId = -1;
        }
        button.classList.remove("active");
        this.setSourceAction("touch", name, false);
      };

      button.addEventListener("touchend", handleEnd, {
        passive: false,
      });
      button.addEventListener("touchcancel", handleEnd, {
        passive: false,
      });
      button.addEventListener(
        "touchmove",
        (event) => {
          event.preventDefault();
          if (name !== "fire") return;
          for (const touch of event.changedTouches) {
            if (touch.identifier === this.fireTouchId) {
              this.applyTouchLook(touch.clientX - this.fireTouchX, touch.clientY - this.fireTouchY);
              this.fireTouchX = touch.clientX;
              this.fireTouchY = touch.clientY;
            }
          }
        },
        {
          passive: false,
        },
      );
      button.addEventListener("contextmenu", (event) => event.preventDefault());
    }

    return controls;
  }

  applyTouchLook(dx, dy) {
    this.look.dx += dx * TOUCH_LOOK_SENSITIVITY * this.sensitivity;
    this.look.dy += dy * TOUCH_LOOK_SENSITIVITY * this.sensitivity * (this.invertY ? -1 : 1);
  }

  enableTouch() {
    if (this.touch) return;
    this.touch = true;
    this.exitLock();
    if (!this.touchControls) {
      this.touchControls = this.createTouchControls();
    }
    this.touchControls.root.classList.toggle("on", this.gameplayActive);
    document.documentElement.classList.add("is-touch");
    this.setMode("touch");
  }

  resetStick() {
    this.stickTouchId = -1;
    this.stickMoveX = 0;
    this.stickMoveY = 0;
    if (this.touchControls) {
      this.touchControls.stick.classList.remove("on");
    }
  }

  handleTouchStart(event) {
    event.preventDefault();
    if (!this.gameplayActive) return;
    for (const touch of event.changedTouches) {
      if (touch.clientX < window.innerWidth * 0.45 && this.stickTouchId < 0) {
        this.stickTouchId = touch.identifier;
        this.stickOriginX = touch.clientX;
        this.stickOriginY = touch.clientY;
        this.stickMoveX = 0;
        this.stickMoveY = 0;
        if (this.touchControls) {
          this.touchControls.stick.style.transform = `translate3d(${this.stickOriginX}px,${this.stickOriginY}px,0)`;
          this.touchControls.nub.style.transform = "translate3d(0,0,0)";
          this.touchControls.stick.classList.add("on");
        }
      } else if (this.lookTouchId < 0) {
        this.lookTouchId = touch.identifier;
        this.lookTouchX = touch.clientX;
        this.lookTouchY = touch.clientY;
      }
    }
  }

  handleTouchMove(event) {
    event.preventDefault();
    if (!this.gameplayActive) return;
    for (const touch of event.changedTouches) {
      if (touch.identifier === this.stickTouchId) {
        let dx = touch.clientX - this.stickOriginX;
        let dy = touch.clientY - this.stickOriginY;
        const distance = Math.hypot(dx, dy);
        if (distance > TOUCH_STICK_RADIUS) {
          dx *= TOUCH_STICK_RADIUS / distance;
          dy *= TOUCH_STICK_RADIUS / distance;
        }
        this.stickMoveX = dx / TOUCH_STICK_RADIUS;
        this.stickMoveY = -dy / TOUCH_STICK_RADIUS;
        if (this.touchControls) {
          this.touchControls.nub.style.transform = `translate3d(${dx.toFixed(1)}px,${dy.toFixed(1)}px,0)`;
        }
      } else if (touch.identifier === this.lookTouchId) {
        this.applyTouchLook(touch.clientX - this.lookTouchX, touch.clientY - this.lookTouchY);
        this.lookTouchX = touch.clientX;
        this.lookTouchY = touch.clientY;
      }
    }
  }

  handleTouchEnd(event) {
    for (const touch of event.changedTouches) {
      if (touch.identifier === this.stickTouchId) {
        this.resetStick();
      } else if (touch.identifier === this.lookTouchId) {
        this.lookTouchId = -1;
      }
    }
  }

  // ---------- 手柄 ----------

  pollGamepad(delta) {
    this.gamepadMoveX = 0;
    this.gamepadMoveY = 0;
    if (!this.gamepadSupported) return;

    let pads;
    try {
      pads = navigator.getGamepads();
    } catch {
      this.gamepadSupported = false;
      return;
    }

    let pad = null;
    for (let index = 0; pads && index < pads.length; index++) {
      if (pads[index] && pads[index].connected && pads[index].mapping === "standard") {
        pad = pads[index];
        break;
      }
    }

    if (!pad) {
      if (this.gamepad) {
        this.gamepad = false;
        this.sources.pad.clear();
      }
      return;
    }

    this.gamepad = true;
    this.gamepadMoveX = normalizeAxis(pad.axes[0] || 0);
    this.gamepadMoveY = -normalizeAxis(pad.axes[1] || 0);

    const lookX = normalizeAxis(pad.axes[2] || 0);
    const lookY = normalizeAxis(pad.axes[3] || 0);
    if (this.gameplayActive) {
      this.look.dx += lookX * Math.abs(lookX) * GAMEPAD_LOOK_RATE * delta * this.sensitivity;
      this.look.dy +=
        lookY * Math.abs(lookY) * GAMEPAD_LOOK_RATE * 0.7 * delta * this.sensitivity * (this.invertY ? -1 : 1);
    }

    for (const buttonIndex in GAMEPAD_BUTTON_ACTIONS) {
      const button = pad.buttons[buttonIndex];
      this.setSourceAction(
        "pad",
        GAMEPAD_BUTTON_ACTIONS[buttonIndex],
        !!button && (button.pressed || button.value > 0.4),
      );
    }
  }
}

