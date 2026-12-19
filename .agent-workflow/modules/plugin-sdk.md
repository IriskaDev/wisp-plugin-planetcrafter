# `@wisp/plugin-planetcrafter`：TS 插件运行时模块

> 源码：[`src/`](../../src/)
> 配置 Schema：[`dist/config-schema.json`](../../dist/config-schema.json)（构建时由 `scripts/copy-plugin-assets.mjs` 从 `src/config-schema.ts` 编译校验并输出）
> 桥接协议：[`docs/bridge-protocol.md`](../../docs/bridge-protocol.md)
> 设计与开发约定：[`AGENTS.md`](../../AGENTS.md)

## 是什么

把 The Planet Crafter 的伴玩能力、生存反射、急停屏障、建造安全策略与本地 WebSocket 桥接会话封装为标准同进程 **Cordis 插件**（`wisp-plugin-planetcrafter`），注册到 `wisp` 内核 `ctx.play` 并消费 `@wisp/play-api` 与 `@wisp/plugin-api` 公开契约。

`scripts/check-boundaries.mjs` 强制校验 6 项红线：白名单依赖与零旧协议、零 `any`/`as never`、纯 ESM（零 `require(`）、插件清单与 Schema 合法性、建造安全护栏与零拆除工具、以及 `tests/*.mjs` 全量登记。

## 目录职责

| 目录 / 文件 | 职责 | 关键纪律 |
|---|---|---|
| `src/index.ts` | Cordis 插件入口（`name` / `inject` / `configSchema` / `apply`） | 联动 `kernel/halt` 与 `kernel/resume`，卸载时调用 `disposeAll()` |
| `src/adapter.ts` | `PcGameAdapter` 实现 `GameAdapter`（`gameId = 'planetcrafter'`） | 地址/身份严格校验；`haltAll()` / `resumeAll()`；离场与断连原子清理 |
| `src/config-schema.ts` | 配置 Schema 与默认值解析 | 导出 `PC_PLUGIN_CONFIG_SCHEMA` 与 `resolvePcPluginConfig` |
| `src/tools.ts` | 8 个 `pc_*` 工具与 `pc-world-view` 动态上下文 | 严格 `loops: ['main']`；**严禁注册拆除工具**（`pc_deconstruct` / `pc_demolish`） |
| `src/playbook.ts` | Planet Crafter 伴玩操作手册 Provider | 挂载于 `PcGameAdapter.playbook` |
| `src/connection/bridge-protocol.ts` | 本地 WebSocket 桥接协议 v1 类型定义 | 默认端口 `29480`；须与 `docs/bridge-protocol.md` 同步 |
| `src/connection/bridge-session.ts` | `PcBridgeSession` 与 `PcBridgeTransport` 抽象 | 支持内存 Mock 注入；`hello` 版本校验；异常经 `onIsolatedError` 隔离 |
| `src/perception/world-view.ts` | 将 `PcWorldSnapshot` 渲染为有界中文世界视图 | 覆盖体征、氧气、水分、生命、Ti 阶段、电网欠缺、玩家/矿物/储物箱/背包 |
| `src/reflex/survival-reflex.ts` | P1 本地生存反射（低氧/缺水/陨石警报等） | 优先级高于 P2 主动动作，带节流防刷屏 |
| `src/runtime/character-runtime.ts` | 单实体运行协调器与急停门禁 | P0 急停 `<20ms` 清场并拦截写入；`resume` 绝不自动重启被中止动作 |
| `src/safety/build-policy.ts`（规划/并行合入） | 建造策略硬护栏 | 允许室外地基/平台/楼梯与基础室外设备/电力/储物；严禁 `LivingCompartment` / `Pod` / `Door` / `Wall` / `Biodome` 等居住结构 |

## 当前工具清单（`PC_TOOL_NAMES`）

| 工具名 | 模式 | 职责 |
|---|---|---|
| `pc_observe` | `read` | 刷新并读取最新世界快照 |
| `pc_say` | `write` | 在游戏内公屏/气泡框发言，记录外部发言并默认结束本轮 |
| `pc_move` | `write` | 坐标移动（`goto`）或跟随玩家（`follow`） |
| `pc_gather` | `write` | 搜寻并采集指定地面矿物资源 |
| `pc_storage` | `write` | 查看（`inspect`）、存入（`store`）或取出（`fetch`）储物箱物资 |
| `pc_craft` | `write` | 合成补给或基础物品 |
| `pc_stop` | `write` | 立即停止当前移动、跟随或采集任务 |
| `pc_status` | `read` | 查询桥接连接、体征与活跃行动摘要 |

## 离线测试

| ID | 脚本 | 覆盖范围 |
|---|---|---|
| `B0` | `scripts/check-boundaries.mjs` | 6 项架构边界与安全护栏 |
| `PC1` | `tests/pc-plugin-smoke.mjs` | 冒烟回归：握手、8 个工具、`pc-world-view`、事件回流、急停/恢复、离场卸载 |
