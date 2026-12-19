# `@wisp/plugin-planetcrafter`

`wisp` 的 **《星球工匠（The Planet Crafter）》** 同进程 Cordis 插件工程，工程结构与边界规范仿照 [`@wisp/plugin-minecraft`](../wisp-plugin-minecraft) 搭建，经 `ctx.play.registerGame()` 注册 `gameId: "planetcrafter"`。

> **当前工程状态（脚手架 + 协议闭环就绪）**：
> - Wisp 侧 Cordis 插件、`PcGameAdapter`、本地 WebSocket 协议客户端、生存反射、Playbook、`8` 个 `pc_*` 工具与 `pc-world-view` 视野上下文已全部实现并通过离线冒烟测试。
> - 游戏端 `BepInEx` 桥接 Mod（`mod/`）将在《Planet Crafter》游戏本体下载完成后，探测 `Assembly-CSharp.dll` 与 Unity/BepInEx 版本后再补全 C# 代码并编译。

---

## 为什么采用「单客户端 BepInEx 桥接 Mod」方案

与 Minecraft 拥有成熟的 `mineflayer` 纯协议客户端不同，《Planet Crafter》是 **Unity (Mono/.NET)** 游戏，没有独立的无头协议库；但如果多开 3 个 Unity 客户端会非常吃内存与显存。因此本工程采用**单机低开销桥接方案**：

```mermaid
flowchart LR
  Wisp["Wisp Core (Jiminai / DeepSeek)"] <-->|"Cordis 同进程"| Plugin["@wisp/plugin-planetcrafter"]
  Plugin <-->|"ws://127.0.0.1:29480/wisp-pc-bridge (JSON v1)"| Mod["BepInEx C# Bridge Mod"]
  Mod <-->|"Harmony / Unity Object API"| Game["The Planet Crafter (玩家主机存档)"]
```

- **你只开一个游戏客户端**，进入平时玩的那张存档即可；
- **由 `BepInEx` C# Mod** 在世界内为每名 AI 伙伴生成宇航员实体（复刻游戏联机玩家外观与动画），直接从游戏内存读取**氧气 / 水分 / 生命 / Ti 改造指数 / 基地供电 / 周边矿点 / 储物箱柜**，并暴露移动、跟人、拾矿、装箱与公屏说话接口；
- **Wisp 插件端** 保持与 `wisp-plugin-minecraft` 一致的开发习惯：严格 TypeScript、零核心源码直引、`kernel/halt` 急停隔离、`Tool-Only` 公屏渠道与按需 Playbook。

---

## 与 Minecraft 插件的核心对照

| 模块职责 | `wisp-plugin-minecraft` | `wisp-plugin-planetcrafter` |
|---|---|---|
| 插件入口与适配器 | `src/index.ts` / `McGameAdapter` | `src/index.ts` / `PcGameAdapter` |
| 游戏建连封装 | `src/connection/bot-session.ts`（Mineflayer） | `src/connection/bridge-session.ts`（Node 原生 WebSocket）+ `bridge-protocol.ts` |
| 世界视野上下文 | `mc-world-view` | `pc-world-view`（`src/perception/world-view.ts`） |
| 本地生存反射 | `src/reflex/`（火/溺水/窒息/苦力怕） | `src/reflex/survival-reflex.ts`（舱外低氧/低水分/低血/基地断电） |
| 实体运行时 | `src/runtime/character-runtime.ts` | `src/runtime/character-runtime.ts` |
| 游玩工具集 | 15 个核心 `mc_*` 工具 | 8 个核心 `pc_*` 工具（`src/tools.ts`） |
| 游玩手册 | `src/playbook.ts` | `src/playbook.ts` |
| 游戏端扩展 | 原版协议 + 可选伴生相机 Mod | `mod/` 下的 Unity BepInEx C# 桥接 Mod |

---

## 已实现的工具与感知视野

伙伴经 `join()` 接入世界后，自动在实体作用域内挂载以下工具与动态视野（离开、掉线、死亡或急停时原子卸载/冻结）：

| 工具名 | 模式 | 说明 |
|---|---|---|
| `pc_observe` | `read` | 主动刷新世界快照（体征、Ti、电力、周边玩家/矿物/储物箱、背包） |
| `pc_say` | `write` | 在游戏内聊天框/头顶气泡发言（自动限速并触发 `recordExternalSpeech`） |
| `pc_move` | `write` | 定点移动（`mode: "goto"`）或持续跟随主机/玩家（`mode: "follow"`） |
| `pc_gather` | `write` | 搜索并采集指定矿物（如 `iron`、`cobalt`、`silicon`、`titanium`、`ice`、`aluminum` 等） |
| `pc_storage` | `write` | 查看（`inspect`）、存入（`store`）或取出（`fetch`）附近储物箱/柜物资 |
| `pc_craft` | `write` | 在背包或工作台合成基础补给/道具 |
| `pc_stop` | `write` | 立即停止当前正在执行的移动/跟随/采集任务 |
| `pc_status` | `read` | 查看桥接在线状态、当前行动与简要体征 |

每轮对话开头注入 `pc-world-view` 动态视野，包含：
- **自身体征**：氧气、水分、生命、当前在加压舱内还是户外荒原、三维坐标；
- **行星改造与电网**：存档名、当前阶段（如蓝天 / 液态水 / 苔藓）、总 Ti、发电/耗电平衡与停电警报、陨石雨提示；
- **周围人员 / 可采矿物 / 储物箱 / 随身背包**：带方位词（东/西/南/北/脚边）和距离（米）。

---

## 目录结构

```text
wisp-plugin-planetcrafter/
├── docs/
│   └── bridge-protocol.md          # Wisp <-> Unity BepInEx Mod 通信协议说明书
├── mod/
│   └── README.md                   # C# BepInEx Mod 开发位置与游戏探测清单
├── scripts/
│   ├── copy-plugin-assets.mjs      # 校验并导出 dist/config-schema.json
│   └── check-boundaries.mjs        # 架构边界检查（零内核直引、零 as never）
├── src/
│   ├── index.ts                    # Cordis 插件入口与 kernel/halt 联动
│   ├── adapter.ts                  # PcGameAdapter（gameId = 'planetcrafter'）
│   ├── config-schema.ts            # 插件受限 JSON Schema 与配置解析
│   ├── playbook.ts                 # Planet Crafter 分层游玩手册
│   ├── tools.ts                    # 8 个 pc_* 工具与 pc-world-view 上下文
│   ├── connection/
│   │   ├── bridge-protocol.ts      # v1 协议消息与数据类型定义
│   │   └── bridge-session.ts       # WebSocket 会话、握手与超时管理
│   ├── perception/
│   │   └── world-view.ts           # pc-world-view 自然中文视野渲染
│   ├── reflex/
│   │   └── survival-reflex.ts      # 低氧 / 缺水 / 低血 / 停电告警检测
│   └── runtime/
│       └── character-runtime.ts    # 实体运行时状态机与急停拦截
└── tests/
    └── pc-plugin-smoke.mjs         # Mock 桥接端到端离线冒烟测试
```

---

## 安装依赖、构建与验证命令

```powershell
cd D:\workbench\wisp\plugins\wisp-plugin-planetcrafter

# 1. 安装开发依赖（依赖本地 ../wisp/packages/{play-api,plugin-api}）
$env:NODE_ENV='development'; npm install

# 2. 类型检查、编译并生成 dist/config-schema.json
npm run typecheck
npm run build

# 3. 架构边界检查 & 离线端到端冒烟测试
npm run check:boundaries
npm run test:offline
```

接入本地 Wisp（待未来想正式启用时）：

```powershell
cd D:\workbench\wisp\wisp
node dist/main.js plugin install ..\plugins\wisp-plugin-planetcrafter --data-dir $env:USERPROFILE\.wisp
```

世界入口地址格式（本机默认）：
```json
{
  "host": "127.0.0.1",
  "port": 29480
}
```

---

## 游戏下载完成后的下一步（TODO 路线图）

1. **M1 — 游戏目录侦察（游戏下好后第一步）**：
   - 检查游戏安装路径确认 Unity 版本、后端是 `Mono`（`Managed/Assembly-CSharp.dll`）还是 `IL2CPP`、推荐 `BepInEx 5.x` 还是 `6.x`；
   - 查看实际联机角色 Prefab 与核心管理类名称（如氧气/水分/供电/改造数值 `WorldUnitsHandler`、地面拾取 `ActionGrab` / `WorldObjectAssociated`、箱子 `InventoryAssociated`、聊天输入系统）。
2. **M2 — 编写 C# BepInEx Bridge Mod 骨架（`mod/`）**：
   - 启动本地 WebSocket 服务端监听 `127.0.0.1:29480/wisp-pc-bridge`；
   - 实现 `hello` / `observe` 与 1 秒节流 `snapshot` 推送，让吉米奈和 DeepSeek 能先「看见」你在玩什么、缺不缺电、周围有什么矿。
3. **M3 — 游戏内宇航员实体、移动拾矿与对话**：
   - 在世界里生成可见宇航员实体并接上 `pc_move` / `pc_gather` / `pc_storage` / `pc_say`，实现进屋跟跑、帮扫地表矿、整理储物箱与聊天。
4. **M4 — 进阶协作**：
   - 补齐 `pc_craft`、残骸/沉船探索提醒与基于改造阶段（Ti 解锁清单）的主动心愿单建议。
