# 断潮 · 铁锚港区

第一人称战术射击（纯前端 / three.js）。源码按 ES Modules 分层组织，每个子系统封装为独立类，通过统一的 game context 组合；`game.html` 是可直接打开的单文件构建产物。

## 运行

```bash
# 直接游玩（单文件构建产物已提交）
open game.html

# 开发（ES Modules 需要 HTTP 服务）
npm run dev            # python3 -m http.server 8080，然后访问 http://localhost:8080/

# 重新构建单文件 game.html
npm install
npm run build
```

## 目录

```
index.html            开发入口（引用 css/ 与 js/main.js）
game.html             单文件构建产物（npm run build 生成）
build.mjs             esbuild 打包 + 内联 CSS/JS
css/
  base.css            设计令牌、页面骨架、启动画面
  hud.css             HUD、指南针、准星、字幕、触屏控件
  menu.css            标题 / 暂停 / 阵亡 / 设置 / 结算与动效偏好
js/
  main.js             GameApp（启动 / 主循环）/ Game（状态机 / 任务流程）
  core/
    config.js         世界常量、画质预设、事件总线、随机数、数学与几何工具
  world/world.js      WorldRenderer：天空穹顶、太阳阴影、后期处理管线
  materials/          MaterialsLibrary（程序化材质）/ PhysicsWorld（碰撞与射线）
  props/props.js      PropsLibrary：集装箱、围栏、叉车、货架等道具
  level/level.js      LevelBuilder：港区关卡布局（堆场 / 仓库 / 码头三处中继）
  backdrop/           BackdropBuilder：远景（船、吊机、天际线）
  ground/ground.js    GroundSystem：地面 / 海面 / 雨湿表面
  fx/fx.js            FxSystem：粒子、弹道拖尾、贴花、碎屑与弹壳
  audio/audio.js      AudioSystem：全程序化音频合成（枪声、脚步、环境、无线电）
  player/input.js     InputController：键鼠 / 触屏 / 手柄输入
  player/player.js    PlayerController（角色控制器）/ CombatSystem（命中判定与结算）
  weapon/weapon.js    WeaponSystem：武器视图模型、动画与弹道
  pickups/pickups.js  PickupSystem：击杀掉落、弹药箱拾取与备弹补充
  enemies/enemies.js  EnemyDirector：飞鸥 / 猎犬敌人 AI 与波次
  ui/ui.js            HudLayer / MenuLayer：HUD、菜单、设置、任务简报
  shaders/            GLSL：天空、后期、材质、地面、雨、粒子、武器
  vendor/             three.js r180 ESM
```

## 架构

- **系统类**：各子系统（渲染、关卡、道具、材质、地面、特效、音频、武器、敌人、UI、输入、玩家）以一个类为入口，构造时接收共享的 `ctx`（渲染器、场景、事件总线、随机数、物理世界等），对外暴露 `update(dt)` 等生命周期方法。
- **游戏流程**：`Game` 持有状态机（title / intro / playing / paused / dead / complete）、任务中继、波次调度与结算，主循环按固定顺序驱动各系统。
- **事件解耦**：`core/config.js` 的 `createEventBus` 提供 `on/off/emit`，玩家受击、敌人死亡、任务进度等通过事件通知 UI 与音频。
- **可复现随机**：`createRng(seed)` 提供 `range/int/pick/sign/fork`，关卡与特效使用独立随机流。
- **构建**：`build.mjs` 用 esbuild 打包 `js/main.js`，内联三份 CSS 与打包后的 JS，输出自包含的 `game.html`。
