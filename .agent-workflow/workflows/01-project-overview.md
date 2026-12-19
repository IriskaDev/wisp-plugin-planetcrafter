# 项目说明

> 项目基本信息、技术栈、架构概览和核心依赖说明。

---

## 概述

**项目名称**：`wisp-plugin-planetcrafter`

**一句话简介**：`wisp` 的 The Planet Crafter 适配插件 —— 让 wisp 的 LLM 伙伴实体通过本地 BepInEx 桥接 Mod 进入星球改造世界，与玩家并肩探索、采矿、存箱、合成与建造基础室外设施。

**项目用途**：

wisp 内核通过同进程 Cordis 插件机制接入外部世界。本插件负责：

1. 通过本地 WebSocket（默认 `ws://127.0.0.1:29480/wisp-pc-bridge`）连接 Unity BepInEx C# 桥接 Mod（`mod/`）
2. 将游戏内体征、氧气、水分、生命、改造指数（Ti）、电网与周围玩家/矿物/储物箱翻译为有界的 `pc-world-view` 上下文
3. 执行内核下发的移动、跟随、采集、存取物资、合成与安全室外建造动作
4. 向内核推送聊天、体征警报、动作完成、死亡与主机退出等事件
5. 在本地提供生存反射（`survival-reflex`）与急停拦截（P0 `<20ms`）
6. 通过建造安全策略严格限制建造范围，且不暴露任何拆除能力

**不负责**（这些在 wisp 内核侧）：

- 人格、说话风格、记忆
- LLM 调用与高层决策
- 决定是否采纳来自外部的请求

**状态**：核心 TS 插件与离线冒烟测试已建立；Unity 6000.3.27f2 (Mono) BepInEx 5.4.23.5 C# 桥接 Mod（`mod/`）与扩展能力正在并行推进。

**设计依据**：`wisp` Cordis 微内核架构与单包插件契约（`@wisp/plugin-api`、`@wisp/play-api`），桥接协议见 [`docs/bridge-protocol.md`](../../docs/bridge-protocol.md)。

---

## 技术栈

| 项 | 值 | 说明 |
|---|---|---|
| 插件语言 | TypeScript 5.9.x | 严格模式，与 wisp 内核一致 |
| 运行时 | Node.js ≥ 24.0.0 | 与 wisp 内核一致 |
| 模块格式 | ESM（`"type": "module"`） | `src/` 严禁 `require(` |
| 包管理 | 单包 ESM（sibling `file:../wisp/packages/*`） | 通过 `peerDependencies` 对接 `@wisp/plugin-api` 与 `@wisp/play-api` |
| 游戏桥接端 | C# / BepInEx 5.4.23.5 | 目标游戏运行时为 Unity 6000.3.27f2 (Mono) |
| 通信协议 | 本地 WebSocket UTF-8 JSON（Protocol v1） | 默认监听 `ws://127.0.0.1:29480/wisp-pc-bridge` |

### TypeScript 严格选项

与 wisp 内核保持一致（见 `tsconfig.json`）：

```json
{
  "strict": true,
  "noUncheckedIndexedAccess": true,
  "noImplicitOverride": true,
  "noFallthroughCasesInSwitch": true,
  "exactOptionalPropertyTypes": true,
  "noPropertyAccessFromIndexSignature": true,
  "verbatimModuleSyntax": true
}
```

---

## 架构概览

```text
┌─────────────────────────────────────────────────────┐
│        wisp 内核（Cordis 宿主 + @wisp/play + loop）   │
└──────────────────────┬──────────────────────────────┘
                       │ ctx.play.registerGame()
┌──────────────────────▼──────────────────────────────┐
│          @wisp/plugin-planetcrafter（同进程 ESM）     │
│  adapter / tools / playbook / config-schema         │
│  runtime (character-runtime)                        │
│  reflex (survival-reflex) + perception (world-view) │
│  safety (build-policy，严禁居住仓/房间与零拆除)       │
│  connection (bridge-protocol / bridge-session)      │
└──────────────────────┬──────────────────────────────┘
                       │ WebSocket :29480 (JSON v1)
┌──────────────────────▼──────────────────────────────┐
│   Unity 6000.3.27f2 (Mono) + BepInEx 5.4.23.5 Mod   │
│   The Planet Crafter（mod/）                         │
└─────────────────────────────────────────────────────┘
```

**关键设计点**：

| # | 点 | 说明 |
|---|---|---|
| 1 | 契约解耦 | 仅依赖公开包 `@deepseek-ai/cordis` / `@wisp/plugin-api` / `@wisp/play-api`，严禁直引内核内部路径 |
| 2 | 四层优先级 | `P0 急停 > P1 本地生存反射 > P2 主动动作与任务 > P3 空闲` |
| 3 | P0 急停硬底线 | `<20ms` 清场并下发 `stop_action`，`kernel/resume` 绝不自动重启已中止动作 |
| 4 | 建造安全硬护栏 | 允许室外地基/平台/楼梯与基础室外设备/电力/储物；严禁居住仓/太空舱/房屋/墙/门/窗/屋顶/生物穹顶/走廊；零拆除 API |
| 5 | 双端隔离 | 插件侧不依赖 Unity DLL，通过 `PcBridgeTransport` 接口支持纯内存 Mock 离线测试 |

---

## 目录结构说明

```text
wisp-plugin-planetcrafter/
├── package.json                 单包 ESM 清单（file:../wisp/packages/*）
├── tsconfig.json                严格 TypeScript 配置
├── LICENSE
├── README.md
├── AGENTS.md
├── .github/                     GitHub Actions CI 与 PR 模板
├── .agent-workflow/             工作流、模块文档与任务模板
├── docs/
│   └── bridge-protocol.md       本地 WebSocket 桥接协议规范（Protocol v1）
├── mod/                         Unity BepInEx C# 桥接 Mod 工程目录
├── scripts/
│   ├── copy-plugin-assets.mjs   校验并导出 dist/config-schema.json
│   ├── check-boundaries.mjs     6 项架构边界与安全契约校验
│   └── run-tests.mjs            离线/实机分层测试编排器
├── src/
│   ├── index.ts                 Cordis 插件入口
│   ├── adapter.ts               PcGameAdapter（GameAdapter 实现）
│   ├── tools.ts                 pc_* 实体工具与 pc-world-view 上下文
│   ├── config-schema.ts         插件配置 Schema 与默认值解析
│   ├── playbook.ts              星球改造伴玩手册 Provider
│   ├── connection/              桥接协议类型与 WebSocket 会话管理
│   ├── perception/              PcWorldView 快照渲染与叙事摘要
│   ├── reflex/                  本地生存反射（氧气/水分/陨石警报）
│   └── runtime/                 PcCharacterRuntime 生命周期与动作调度
└── tests/
    └── pc-plugin-smoke.mjs      离线端到端冒烟测试
```

---

## 核心依赖

| 依赖名称 | 版本 | 用途 |
|---|---|---|
| `@deepseek-ai/cordis` | ^4.1.0 | 微内核插件运行时（peerDependency） |
| `@wisp/plugin-api` / `@wisp/play-api` | ^0.2.0 | Wisp 内核公开插件与游玩契约（peerDependency） |
| `typescript` | ^5.9.3 | 编译器（devDependency） |
| `@types/node` | ^22.10.2 | Node 类型定义（devDependency） |

**刻意不引入**：

- 零运行时 `dependencies`（纯标准库 + peerDependencies）
- 零 `../wisp/src` 内核内部源码引用
- 零第三方重型测试框架（纯 Node 测试脚本 + `scripts/run-tests.mjs`）

---

## 主要开发者

| 姓名/工号 | 负责模块 | 说明 |
|---|---|---|
| IriskaDev | 整体 | 仓库 owner |

> 依据：`git remote` 指向 `https://github.com/IriskaDev/wisp-plugin-planetcrafter.git`。

---

## 相关文件

| 文件 | 作用 |
|---|---|
| `README.md` | 插件概述、工具清单与快速开始 |
| `AGENTS.md` | Agent 与 GitHub 工作流入口 |
| `docs/bridge-protocol.md` | 本地 WebSocket 桥接协议规范（v1） |
| `mod/README.md` | BepInEx C# 桥接 Mod 开发目录说明 |
| `.agent-workflow/modules/plugin-sdk.md` | TS 插件运行时模块参考 |
| `.agent-workflow/modules/bepinex-bridge.md` | BepInEx C# 桥接 Mod 模块参考 |
