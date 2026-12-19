<!-- TASK_ID: {YYYYMMDD-task-slug} -->
<!-- TASK_TYPE: feature -->
<!-- STATUS: PLANNING -->
<!-- CREATED: {YYYY-MM-DD} -->
<!-- LAST_UPDATED: {YYYY-MM-DD HH:MM} -->
<!-- OWNER: {负责人} -->
<!-- BRANCH: {feat/xxx} -->
<!-- RELATED_WORKFLOWS: 03,04,05,08,11,12 -->

# {任务标题}

> 一句话描述本次要交付什么功能。

---

## 1. 需求理解

> 由 Agent 在「接到任务」阶段填写，与用户对齐目标。

- **背景 / 起源**：{为什么要做这件事}
- **目标用户 / 调用方**：{谁会用到}
- **核心交付物**：{工具、协议方法、能力清单}
- **不做范围（Out of Scope）**：{明确不做什么，避免范围蔓延}
- **验收标准**：{可量化的完成定义}
- **关联资料**：GitHub Issue / 协议文档 / 设计说明链接

---

## 2. 影响范围分析

> 在动手前必须填写完整，便于 Agent 中断恢复时快速重建上下文。

- **涉及模块**（参考 `modules/`）：
  - `plugin-sdk` — {如何变更}
  - `bepinex-bridge` — {如何变更（如适用）}
- **涉及文件 / 路径**：
  - `src/...`
  - `tests/pc-...mjs`
- **涉及协议 / 工具 / 数据结构**：{新增 / 修改 / 删除}
- **安全护栏影响**：{是否影响 P0 急停、建造禁用列表、零拆除约束}
- **兼容性影响**：{是否影响 `@wisp/plugin-api` / `@wisp/play-api` 或 `docs/bridge-protocol.md`}

---

## 3. 实施计划（Step List）

> 每完成一步勾选一项；中断恢复时从首个未勾选项继续。

- [ ] 3.1 阅读现有相关代码（参考 `modules/` 与 `workflows/03-development-workflow.md`）
- [ ] 3.2 设计方案 / 协议 / 接口定义
- [ ] 3.3 实现核心逻辑
- [ ] 3.4 编写离线测试并登记至 `scripts/run-tests.mjs`
- [ ] 3.5 本地四项门禁通过（`typecheck` / `build` / `check:boundaries` / `test:offline`）
- [ ] 3.6 如涉及 `mod/`，验证构建与游戏内联调
- [ ] 3.7 自检 + 代码 Review（参考 `workflows/08-code-review.md`）
- [ ] 3.8 更新模块文档与协议文档（如适用）
- [ ] 3.9 提交分支（参考 `workflows/11-branch-commit.md`）
- [ ] 3.10 创建 PR（参考 `workflows/12-pull-request.md`）
- [ ] 3.11 CI 通过、合入 `main`、归档任务文件

---

## 4. 关键决策记录

| # | 决策点 | 选项 | 选择 | 原因 | 时间 |
|:-:|-------|-----|-----|-----|------|
| 1 | - | - | - | - | - |

---

## 5. 进度日志（Append-Only）

> 只追加、不删改。每次会话开始与结束、每次完成步骤、每次遇到阻塞都追加一条。

- `{YYYY-MM-DD HH:MM}` 创建任务，完成需求理解

---

## 6. 风险与阻塞

> 「状态」列标准词汇：`跟进中`（阻塞中，待解除）/ `已解除`（阻塞已解除，记录留档）。

| 风险 / 阻塞点 | 影响 | 应对方案 | 状态 |
|-------------|-----|--------|------|
| - | - | - | - |

---

## 7. 验收清单

- [ ] 所有 Step 已勾选完成
- [ ] `npm run typecheck`、`npm run build`、`npm run check:boundaries`（6 项）、`npm run test:offline` 全绿
- [ ] 建造安全护栏与 P0 急停底线未退化
- [ ] 模块文档与 `modules/index.md` 已同步（如适用）
- [ ] PR 已合入 `main`
- [ ] 任务文件已从 `_active/` 移入 `_archive/{YYYY-MM}/`

---

<!-- TASK_HINTS:
  - STATUS 流转：PLANNING -> IN_PROGRESS -> (BLOCKED) -> DONE / ABANDONED
  - 每完成一个 Step 必须：勾选 checkbox + 追加进度日志 + 更新 LAST_UPDATED
  - 遇阻塞置为 BLOCKED 并在「风险与阻塞」记录原因；解除后先回 IN_PROGRESS
  - PR 未合入 main 前不得标 DONE
-->
