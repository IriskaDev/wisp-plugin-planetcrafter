# @wisp/plugin-planetcrafter — Agent 指南

`wisp` 的 The Planet Crafter 同进程 Cordis 插件（单包 ESM、TypeScript 严格模式、经本地 Unity 6000.3.27f2 (Mono) BepInEx 5.4.23.5 C# 桥接 Mod `mod/` 通过 WebSocket 接入）。仓库：`https://github.com/IriskaDev/wisp-plugin-planetcrafter`，默认主干 `main`。

## 核心约束

- **环境与跨仓依赖**：需 Node.js `>= 24.0.0`。`devDependencies` 通过 `file:../wisp/packages/{play-api,plugin-api}` 引用内核公开契约，构建前须先完成 `wisp` 仓 workspace 包编译；若环境设了 `NODE_ENV=production`，`npm install` 前须覆盖为 `development`。C# 桥接 Mod（`mod/`）目标运行时为 Unity 6000.3.27f2 (Mono) + BepInEx 5.4.23.5，默认监听 `ws://127.0.0.1:29480/wisp-pc-bridge`。
- **TypeScript 严格模式**：开启 `strict`、`noUncheckedIndexedAccess`、`noImplicitOverride`、`noFallthroughCasesInSwitch`、`exactOptionalPropertyTypes`、`noPropertyAccessFromIndexSignature`、`verbatimModuleSyntax`；禁止 `any`、禁止 `as never`、`src/` 内禁止 `require(`（纯 ESM）。
- **单包边界与安全契约**（由 `npm run check:boundaries` 强制校验 6 项）：
  1. `src/` 仅允许白名单公开契约依赖（`@deepseek-ai/cordis`、`@wisp/play-api`、`@wisp/plugin-api`）、`node:*` 与 `src/` 内相对路径；**严禁直引内核内部源码**（`../wisp/src`、`wisp-kernel`、`packages/`）及旧协议残留（`wisp-plugin/2`、`wisp-hsm/2`、`@wisp/plugin-sdk`）。
  2. `src/` **严禁 `as never` 与 `: any` / `as any` / `<any>`**。
  3. `src/` 保持纯 ESM，**严禁 `require(` 调用**。
  4. `package.json#wisp.pluginId === 'wisp-plugin-planetcrafter'` 且 `dist/config-schema.json` 通过 `compileSchema`。
  5. **建造安全硬护栏**：`src/safety/build-policy.ts`（合入后）必须显式禁用居住仓/房间类结构；`src/tools.ts` 严禁注册拆除工具（`pc_deconstruct` / `pc_demolish`）。
  6. **测试全登记**：`tests/*.mjs` 下每个测试文件必须登记到 `scripts/run-tests.mjs`。
- **运行时安全底线**：
  - 优先级：`P0 急停 > P1 本地生存反射 > P2 主动动作与任务 > P3 空闲`。
  - **P0 急停须在 `<20ms` 内清场**并立即下发 `stop_action`；`kernel/resume` **绝不自动重启**被急停中止的动作。
  - **建造策略硬护栏**：允许室外地基/平台/楼梯及基础室外设备/电力/储物设施；**严禁**建造居住仓、太空舱、房屋、墙壁、门、窗、屋顶、生物穹顶、走廊（`LivingCompartment` / `Pod` / `Door` / `Wall` / `Biodome` 等）；**零拆除 API**（不提供 `pc_deconstruct` / `pc_demolish`）。
  - 未知世界变更结果须如实标注为未知/未确认，严禁伪造成功。
  - 离场、断连、死亡或插件卸载时必须原子清理全部 `pc_*` 工具、`pc-world-view` 动态上下文与传输监听器。

## 交付约定（GitHub 工作流）

当前为个人开源维护模式：从最新 `main` 切分支（`<type>/<slug>`），创建 PR 后自行核验并通过 GitHub Actions CI 即合入。

- **合入前本地必跑（4 项门禁）**：
  ```powershell
  npm run typecheck; if ($LASTEXITCODE -eq 0) { npm run build }; if ($LASTEXITCODE -eq 0) { npm run check:boundaries }; if ($LASTEXITCODE -eq 0) { npm run test:offline }
  ```
- **PR 流程**：`gh pr create --base main`（不强制指定审阅者）→ 自查与 CI 通过后 `gh pr merge --merge --delete-branch`（保留分支历史）。
- **自查与规范**：见 [`08-code-review.md`](.agent-workflow/workflows/08-code-review.md)、[`11-branch-commit.md`](.agent-workflow/workflows/11-branch-commit.md)（分支/Commit 唯一权威源）、[`12-pull-request.md`](.agent-workflow/workflows/12-pull-request.md)。

## 文档与工作流索引

- **核心文档**：项目说明与工具契约 [`README.md`](README.md) ｜ 本地桥接协议 [`docs/bridge-protocol.md`](docs/bridge-protocol.md) ｜ BepInEx Mod 目录说明 [`mod/README.md`](mod/README.md)
- **业务模块（按需加载）**：先查 [`.agent-workflow/modules/index.md`](.agent-workflow/modules/index.md) 按关键词定位（[`plugin-sdk.md`](.agent-workflow/modules/plugin-sdk.md) · [`bepinex-bridge.md`](.agent-workflow/modules/bepinex-bridge.md)）；更新模块后须同步索引表。
- **工作流程（按需查阅）**：
  - 概览与规范：[01 项目说明](.agent-workflow/workflows/01-project-overview.md) · [02 规则限制](.agent-workflow/workflows/02-rules-constraints.md)
  - 开发与验证：[03 开发](.agent-workflow/workflows/03-development-workflow.md) · [04 编译](.agent-workflow/workflows/04-build-process.md) · [05 测试](.agent-workflow/workflows/05-testing-process.md) · [07 Bug修复](.agent-workflow/workflows/07-bug-fixing.md) · [09 模块分析](.agent-workflow/workflows/09-module-analysis.md) · [10 代码优化](.agent-workflow/workflows/10-code-optimization.md)
  - 评审与发布：[08 代码Review](.agent-workflow/workflows/08-code-review.md) · [11 分支提交](.agent-workflow/workflows/11-branch-commit.md) · [12 PR提交](.agent-workflow/workflows/12-pull-request.md) · [13 CI/CD](.agent-workflow/workflows/13-ci-cd-pipeline.md) · [06 发布](.agent-workflow/workflows/06-release-process.md)

## 任务执行规约

用户发起任务单指令（`创建任务:` / `继续任务` / `查看进行中的任务` / `归档任务` / `废弃任务`）或处理长周期研发任务时，使用 [`.agent-workflow/tasks/`](.agent-workflow/tasks/tasks-guide.md)（模板见 [`.agent-workflow/templates/`](.agent-workflow/templates/)）：

- **存放与扫描**：进行中任务位于 `.agent-workflow/tasks/_active/<YYYYMMDD-slug>.md`（由 Agent 动态扫描，不在本文件维护静态表）；完成或废弃后移入 `_archive/<YYYY-MM>/`。
- **执行流程**：对齐需求与验收标准 → 创建任务单（`STATUS: PLANNING`）并等用户确认计划 → 确认后置为 `IN_PROGRESS`，按 Step List 逐步勾选并追加进度日志 → 恢复中断任务时读元数据、首个未勾选项与近 3 条日志并确认起点。
- **硬性约束**：
  - 用户确认计划前不得改为 `IN_PROGRESS`。
  - 进度日志仅追加，禁止批量补记或改写历史。
  - 遇阻塞置为 `BLOCKED`（风险表状态填 `跟进中`），解除后须先回 `IN_PROGRESS` 并标 `已解除`；禁止从 `BLOCKED` 直接跳到 `DONE`。
  - PR 未合入 `main` 前不得标记 `DONE`；标记 `DONE` 或 `ABANDONED`（须写明根因）后须立即移出 `_active/`。
