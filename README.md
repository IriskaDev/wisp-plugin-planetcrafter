# `@wisp/plugin-planetcrafter`

`wisp` 的 **《星球工匠（The Planet Crafter）》** 同进程 Cordis 插件工程，工程结构与边界规范对齐 [`@wisp/plugin-minecraft`](../wisp-plugin-minecraft)，经 `ctx.play.registerGame()` 注册 `gameId: "planetcrafter"`。

> **当前工程状态（v0.2.0 / Protocol v1.1 就绪）**：
> - Wisp 侧 Cordis 插件、`PcGameAdapter`、本地 WebSocket 协议客户端（15 个方法 / 7 类事件）、建造安全护栏、四维生存反射、异步非阻塞动作状态机、原生视觉附件、`@wisp/play-api` 全量联动（`reportState` / `recordAction` / `worldNotes` / `entityConfigSchema` / `playbook.search`）、`11` 个核心工具 + `1` 个条件视觉工具（共 `12` 个工具）与 `pc-world-view` 动态视野已全部实现并通过 5 组离线集成测试。
> - 游戏端 `BepInEx 5.4.23.5`（Unity `6000.3.27f2`）C# 桥接 Mod 位于 `mod/` 目录。

---

## 为什么采用「单客户端 BepInEx 桥接 Mod」方案

与 Minecraft 拥有成熟的 `mineflayer` 纯协议客户端不同，《Planet Crafter》是 **Unity (Mono/.NET)** 游戏，没有独立的无头协议库；多开多个 Unity 客户端会消耗大量内存与显存。因此本工程采用**单机低开销桥接方案**：

```mermaid
flowchart LR
  Wisp["Wisp Core (Jiminai / DeepSeek)"] <-->|"Cordis 同进程 + @wisp/play-api"| Plugin["@wisp/plugin-planetcrafter"]
  Plugin <-->|"ws://127.0.0.1:29480/wisp-pc-bridge (Protocol v1.1)"| Mod["BepInEx 5.4.23.5 C# Bridge Mod"]
  Mod <-->|"Harmony / Unity Object API"| Game["The Planet Crafter (Unity 6000.3.27f2)"]
```

- **你只需开启一个游戏客户端**，进入平时游玩的存档即可；
- **由 `BepInEx` C# Mod** 在世界内为每名 AI 伙伴生成宇航员实体，从游戏内存读取**氧气 / 水分 / 生命 / 环境伤害 / 自动回舱避险 / Ti 改造指数与下阶段进度 / 天气 / 基地供电 / 周边矿点 / 储物箱柜 / 附近建筑**，并暴露移动、跟人、拾矿、装箱、合成、安全户外建造、消耗/表情、实时蓝图检索、画面抓拍与公屏对话接口；
- **Wisp 插件端** 保持与 `wisp-plugin-minecraft` 一致的标准：严格 TypeScript（`exactOptionalPropertyTypes` / 零 `any` / 零 `as never` / 零内核内部源码直引）、`kernel/halt` 急停隔离（恢复后不自动重启旧动作）、`Tool-Only` 公屏渠道与分层按需 Playbook。

---

## 与 Minecraft 插件的核心对照

| 模块职责 | `wisp-plugin-minecraft` | `wisp-plugin-planetcrafter` |
|---|---|---|
| 插件入口与适配器 | `src/index.ts` / `McGameAdapter` | `src/index.ts` / `PcGameAdapter` |
| 游戏建连封装 | `src/connection/bot-session.ts`（Mineflayer） | `src/connection/bridge-session.ts`（Node 原生 WebSocket）+ `bridge-protocol.ts`（v1.1） |
| 建造安全护栏 | 蓝图与区域校验 | `src/safety/build-policy.ts`（白名单户外设施，严禁建房/居住舱壳体，无拆除工具） |
| 世界视野上下文 | `mc-world-view` | `pc-world-view`（`src/perception/world-view.ts`） |
| 本地生存反射 | `src/reflex/`（火/溺水/窒息/苦力怕） | `src/reflex/survival-reflex.ts`（四维：低氧/缺水/低血/环境伤害 + 停电 + 陨石雨） |
| 实体运行时 | `src/runtime/character-runtime.ts` | `src/runtime/character-runtime.ts`（异步动作 / `PlayState` / `ActionLog` / `WorldNotes`） |
| 游玩工具集 | 核心 `mc_*` 工具 + 可选视觉 | `11` 核心 + `1` 条件视觉 = `12` 个 `pc_*` 工具（`src/tools.ts`） |
| 游玩手册与百科 | `src/playbook.ts` | `src/playbook.ts`（在线 `query_catalog` + 内置离线百科回落） |
| 游戏端扩展 | 原版协议 + 可选伴生相机 Mod | `mod/` 下的 Unity BepInEx 5.4.23.5 C# 桥接 Mod |

---

## 已实现的 12 个工具与感知视野

伙伴经 `join()` 接入世界后，自动在实体作用域内挂载以下工具与 `pc-world-view` 动态视野（离开、掉线、`realistic` 模式死亡或急停时原子卸载/冻结）：

| 工具名 | 模式 | 说明 |
|---|---|---|
| `pc_observe` | `read` | 主动刷新世界快照（四维体征、Ti 与下阶段进度、天气、电力、周边玩家/矿物/箱柜/设施、背包） |
| `pc_say` | `write` | 在游戏内聊天框/头顶气泡发言（自动限速、记录 `recordExternalSpeech`，默认 `concludeTurn()`） |
| `pc_move` | `write` | 非阻塞定点移动（`mode: "goto"`，`async: true`）或持续跟随玩家（`mode: "follow"`） |
| `pc_gather` | `write` | 非阻塞搜索并采集指定矿物（支持中文/英文别名，如 `铁`/`Iron`、`钴`/`Cobalt`） |
| `pc_storage` | `write` | 查看（`inspect`）、存入（`store`）或取出（`fetch`）附近储物箱/柜物资 |
| `pc_craft` | `write` | 在背包或工作台合成基础补给/道具 |
| `pc_build` | `write` | **仅限**放置户外地基/平台/楼梯与基础户外设施/发电/储物/机器；**严禁**建造房屋/居住舱/墙/门/窗/屋顶/穹顶/走廊/梯子（无拆除工具） |
| `pc_use` | `write` | 使用随身补给（`consume`：水瓶/氧气瓶/太空食品）、抚摸宠物（`pet`）或播放表情（`emote`） |
| `pc_note` | `write` | 持久化增删改查当前存档的世界地标/矿点/箱柜笔记（联动 `ctx.play.*WorldNote`） |
| `pc_stop` | `write` | 立即停止当前正在执行的移动、跟随或采集任务 |
| `pc_status` | `read` | 查看桥接在线状态、生存模式、活跃行动与四维体征简要状态 |
| `pc_vision_look` | `read` | （条件挂载：`visionEnabled !== false`）抓拍第一/第三人称画面并通过 `exec.attachImages` 附带临时图像 |

每轮对话开头注入 `pc-world-view` 动态视野，包含：
- **自身体征**：氧气、水分、生命、环境伤害（含毒性/雷电类型）、自动回舱避险提示、舱内/户外环境与三维坐标；
- **行星改造、天气与电网**：存档名、阶段、下一阶段与完成度 %、总 Ti、发电/耗电平衡与停电警报、天气标签与陨石雨提示、当前异步动作进度；
- **周围人员 / 可采矿物 / 储物箱（含物品预览）/ 附近建筑设施 / 随身背包**：带方位词（东/西/南/北/脚边）和距离（米）。

---

## 插件配置与伙伴个体配置

### 插件配置（`dist/config-schema.json`）
- `defaultViewDistance`（默认 `64`）
- `speechMinIntervalMs`（默认 `2000`）
- `actionTimeoutMs`（默认 `30000`）
- `bridgeHeartbeatMs`（默认 `2000`）
- `lowOxygenThreshold`（默认 `35`）、`lowThirstThreshold`（默认 `30`）、`lowHealthThreshold`（默认 `35`）
- `autonomyRadiusMeters`（默认 `0` 不限制）
- `visionEnabled`（默认 `true`，设为 `false` 时不挂载 `pc_vision_look`）
- `survivalMode`（`'assisted'` | `'realistic'`，默认 `'assisted'`；协助模式死亡保留会话并告警，拟真模式触发 `onBodyLost('died')` 解绑）
- `buildGuardrailStrict`（默认 `true`，在请求出站前严格校验建造白名单/黑名单）
- `defaultSkinIndex`（`0`–`15`，默认 `0`）

### 伙伴个体配置（`PC_ENTITY_CONFIG_SCHEMA`）
支持按伙伴在桌面端独立覆盖：
- `skinIndex`（`0`–`15`）：宇航员皮肤索引
- `survivalMode`（`'assisted'` | `'realistic'`）：个体生存模式

---

## 目录结构

```text
wisp-plugin-planetcrafter/
├── docs/
│   └── bridge-protocol.md              # Wisp <-> Unity BepInEx Mod Protocol v1.1 规范
├── mod/                                # BepInEx 5.4.23.5 C# 桥接 Mod 源码与部署说明
├── scripts/
│   ├── copy-plugin-assets.mjs          # 校验并导出 dist/config-schema.json
│   └── check-boundaries.mjs            # 架构边界检查（零内核直引、零 as never）
├── src/
│   ├── index.ts                        # Cordis 插件入口与 kernel/halt 联动
│   ├── adapter.ts                      # PcGameAdapter（gameId = 'planetcrafter'）
│   ├── config-schema.ts                # 插件 & 实体级受限 JSON Schema 与解析
│   ├── playbook.ts                     # 分层游玩手册 + 实时目录/离线百科检索
│   ├── tools.ts                        # 11 核心 + 1 条件视觉工具与 pc-world-view
│   ├── connection/
│   │   ├── bridge-protocol.ts          # Protocol v1.1 类型与报文契约
│   │   └── bridge-session.ts           # WebSocket 会话、握手与超时管理
│   ├── perception/
│   │   └── world-view.ts               # pc-world-view 自然中文视野渲染
│   ├── reflex/
│   │   └── survival-reflex.ts          # 四维体征 / 停电 / 陨石雨告警检测
│   ├── safety/
│   │   └── build-policy.ts             # 建造安全护栏与中英文物品别名归一
│   └── runtime/
│       └── character-runtime.ts        # 实体运行时状态机、异步动作与急停屏障
└── tests/
    ├── pc-plugin-smoke.mjs             # 冒烟测试（v1.1 / 12 工具全生命周期）
    ├── pc-build-safety.mjs             # 建造安全护栏、别名归一与无拆除工具测试
    ├── pc-async-actions-and-reflex.mjs # 异步派发、四维反射、急停不重启与双死亡模式测试
    ├── pc-play-api-and-vision.mjs      # Play API 全量联动、视觉附件、百科搜索与实体配置测试
    └── pc-multi-companion.mjs          # 多伙伴同时在线、无自回声与全局急停测试
```

---

## BepInEx 5.4.23.5（Unity 6000.3.27f2）安装与部署指南

1. 确认游戏版本与运行环境为 **The Planet Crafter（Unity `6000.3.27f2`，Mono 后端）**；
2. 下载并解压 **BepInEx `5.4.23.5`（x64）** 到游戏根目录（使 `winhttp.dll`、`doorstop_config.ini` 与 `BepInEx/` 目录与 `Planet Crafter.exe` 同级）；
3. 启动一次游戏至主菜单后关闭，让 BepInEx 生成 `BepInEx/plugins/` 与配置文件；
4. 构建并将 `mod/` 产出的桥接 DLL 放入 `<Planet Crafter>\BepInEx\plugins\WispPlanetCrafterBridge\`；
5. 启动游戏并加载主机存档，桥接 Mod 默认监听 `ws://127.0.0.1:29480/wisp-pc-bridge`；
6. 在 Wisp 中添加并连接游戏入口地址：
   ```json
   {
     "host": "127.0.0.1",
     "port": 29480
   }
   ```

---

## 构建与离线验证命令（Windows PowerShell 5.1）

```powershell
cd D:\workbench\wisp\plugins\wisp-plugin-planetcrafter

# 1. 安装开发依赖（依赖本地 ../wisp/packages/{play-api,plugin-api}）
$env:NODE_ENV='development'; npm install

# 2. 类型检查、编译构建、架构边界检查
npm run typecheck; if ($LASTEXITCODE -eq 0) { npm run build }; if ($LASTEXITCODE -eq 0) { npm run check:boundaries }

# 3. 运行全部 5 组离线测试
foreach ($t in @(
  'tests/pc-plugin-smoke.mjs',
  'tests/pc-build-safety.mjs',
  'tests/pc-async-actions-and-reflex.mjs',
  'tests/pc-play-api-and-vision.mjs',
  'tests/pc-multi-companion.mjs'
)) {
  Write-Host "RUN $t"
  node $t
  if ($LASTEXITCODE -ne 0) { throw "FAIL $t" }
}
```

安装至本地 Wisp：

```powershell
cd D:\workbench\wisp\wisp
node dist/main.js plugin install ..\plugins\wisp-plugin-planetcrafter --data-dir $env:USERPROFILE\.wisp
```
