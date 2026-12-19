# 规则限制

> 代码规范、边界约束、建造安全护栏、命名约定和禁止事项。

---

## 代码规范

### 格式约定

| 项 | 约定 |
|---|---|
| 缩进 | 2 空格 |
| 引号 | 单引号 |
| 分号 | 有 |
| 文件编码 | UTF-8 |
| 文件命名 | kebab-case（`bridge-session.ts`） |
| 类命名 | PascalCase（`PcGameAdapter`） |
| 接口命名 | PascalCase，不加 `I` 前缀（`GameAdapter`） |
| 私有字段 | `#` 前缀 |

### 文件头注释

每个模块文件顶部用 `/** */` 说明职责与关键安全纪律。

---

## 边界约束（本仓核心红线）

由 `scripts/check-boundaries.mjs` 强制校验全部 **6 项**：

| # | 检查项 | 规则 |
|---|---|---|
| 1 | 白名单依赖与零旧协议 | `src/` 仅导入 `@deepseek-ai/cordis`、`@wisp/play-api`、`@wisp/plugin-api`、`node:*` 与 `src/` 内相对路径；严禁引用 `../wisp/src`、`wisp-kernel`、`packages/` 及旧协议令牌 `wisp-plugin/2`、`wisp-hsm/2`、`@wisp/plugin-sdk` |
| 2 | 零类型逃逸 | `src/` 严禁 `as never` 以及 `: any` / `as any` / `<any>` |
| 3 | 纯 ESM | `src/` 严禁 `require(` 调用 |
| 4 | 插件清单与 Schema | `package.json#wisp.pluginId === 'wisp-plugin-planetcrafter'` 且 `dist/config-schema.json` 通过 `compileSchema` |
| 5 | 建造安全硬护栏 | `src/safety/build-policy.ts`（存在时）必须显式禁用 `LivingCompartment` / `Pod` / `Door` / `Wall` / `Biodome`；`src/tools.ts` 严禁注册拆除工具 `pc_deconstruct` / `pc_demolish` |
| 6 | 测试全量登记 | `tests/*.mjs` 下每个文件必须登记在 `scripts/run-tests.mjs` 中 |

### 契约对齐

公开游玩与插件契约来自同级 `wisp` 仓工作区包 `@wisp/play-api` 与 `@wisp/plugin-api`：

- 通过 `package.json` 的 `devDependencies`（`file:../wisp/packages/*`）与 `peerDependencies` 对接
- 严禁跨仓直接引入 `../wisp/src`

---

## 建造策略硬护栏（Planet Crafter 专属）

| 类别 | 策略 |
|---|---|
| 室外地基、平台、楼梯 | ✅ 允许 |
| 基础室外设备、发电/电力设施、室外储物柜 | ✅ 允许 |
| 居住仓（`LivingCompartment`）、太空舱（`Pod`）、房屋、墙壁（`Wall`）、门（`Door`）、窗、屋顶、生物穹顶（`Biodome`）、走廊 | ❌ **硬性禁止** |
| 拆除 / 拆解结构工具（`pc_deconstruct` / `pc_demolish`） | ❌ **零拆除 API，永不提供** |

---

## 命名约定

### 测试文件命名

```text
tests/pc-<模块或特性>.mjs
```

新增后必须在 `scripts/run-tests.mjs` 的 `SUITES` 数组中登记（否则 `check:boundaries` 第 6 项失败）。

### 工具命名

全部面向 LLM 暴露的 Planet Crafter 工具统一使用 `pc_` 前缀（如 `pc_observe`、`pc_say`、`pc_move`、`pc_gather`、`pc_storage`、`pc_craft`、`pc_stop`、`pc_status`），全部入参须符合 `@wisp/plugin-api` `compileSchema` 规范。

---

## 禁止事项

### 架构级禁止

| # | 禁止 | 原因 |
|---|---|---|
| 1 | `src/` 引用 `../wisp/src`、`wisp-kernel`、`packages/` | 破坏微内核插件解耦 |
| 2 | 在插件或 Mod 中暴露拆除 API | 防止误拆玩家基地与核心设备 |
| 3 | 允许自动建造居住仓/房间类结构 | 守住室外辅助建造边界 |
| 4 | 在 `kernel/resume` 时自动重启被急停中止的动作 | 违背 P0 安全底线 |
| 5 | 未知世界变更结果伪造成功 | 必须如实上报未知/失败状态 |
| 6 | 断连/离场时残留工具、上下文或 WebSocket 监听器 | 防止幽灵状态与跨会话污染 |

### 代码级禁止

| # | 禁止 | 替代 |
|---|---|---|
| 1 | `: any` / `as any` / `<any>` | `unknown` + 运行时类型收窄 |
| 2 | `as never` | 真实类型建模或显式校验 |
| 3 | `src/` 中使用 `require(` | 纯 ESM `import` |
| 4 | 吞掉桥接协议异常或静默返回成功 | 显式错误码 + `onIsolatedError` 隔离上报 |

---

## 安全底线

| 场景 | 底线行为 |
|---|---|
| `kernel/halt` / `pc_stop`（P0） | `<20ms` 清场、拦截所有写入、立即发送 `stop_action` |
| `kernel/resume` | 仅解除急停门禁，**绝不自动重启**被中止的动作 |
| 氧气/水分急跌或陨石伤害（P1） | 本地生存反射及时警报并优先避险 |
| `host_closing` / 连接断开 | 立即原子卸载工具与 `pc-world-view`，并上报 `onBodyLost` |
| 非法桥接协议版本 | `hello` 校验失败立即断开，拒绝继续交互 |
