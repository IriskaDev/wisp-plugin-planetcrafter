# 代码 Review

> 评审规则、自查清单与关注点。

---

## 本仓的评审规则

与 `IriskaDev/wisp` 一致（个人开源维护模式）：

**创建 PR 后自行核验并通过 GitHub Actions CI 即合入，不强制指定审阅者。**

- 使用 `gh pr create --base main` 创建 PR，不强制指定审阅者
- 使用 `gh pr merge --merge --delete-branch` 合入 `main`（保留分支历史）
- 合入前本地必须通过 4 项门禁：
  ```powershell
  npm run typecheck; if ($LASTEXITCODE -eq 0) { npm run build }; if ($LASTEXITCODE -eq 0) { npm run check:boundaries }; if ($LASTEXITCODE -eq 0) { npm run test:offline }
  ```

---

## 自查清单

### 边界与类型（第一优先）

| # | 检查项 |
|---|---|
| 1 | `npm run check:boundaries` 6 项全过 |
| 2 | `src/` 仅导入白名单公开包（`@deepseek-ai/cordis`、`@wisp/play-api`、`@wisp/plugin-api`）、`node:*` 与 `src/` 内相对路径 |
| 3 | `src/` 零内核内部直引（`../wisp/src`、`wisp-kernel`、`packages/`）与零旧协议残留 |
| 4 | `src/` 零 `as never`、零 `: any` / `as any` / `<any>`、零 `require(` |
| 5 | 新增 `tests/*.mjs` 已登记在 `scripts/run-tests.mjs` |

### 安全底线与运行时纪律

| # | 检查项 |
|---|---|
| 1 | P0 `kernel/halt` / `pc_stop` 在 `<20ms` 内清场并下发 `stop_action` |
| 2 | `kernel/resume` 绝不自动重启被急停中止的动作 |
| 3 | 建造策略严格禁止居住仓/太空舱/房屋/墙/门/窗/屋顶/生物穹顶/走廊（`LivingCompartment` / `Pod` / `Door` / `Wall` / `Biodome` 等） |
| 4 | 不存在任何拆除工具或 API（`pc_deconstruct` / `pc_demolish`） |
| 5 | 离场、断连、死亡或插件卸载时原子清理全部 `pc_*` 工具与 `pc-world-view` |
| 6 | 未知世界变更结果如实上报，不伪造成功 |

### 协议与文档一致性

| # | 检查项 |
|---|---|
| 1 | 修改 `src/connection/bridge-protocol.ts` 时已同步 `docs/bridge-protocol.md` |
| 2 | 修改 `mod/` C# 桥接 Mod 时已完成对应构建/联调说明 |
| 3 | 模块职责变更已同步 `.agent-workflow/modules/*.md` 与 `index.md` |

---

## 重点关注反模式

1. **假成功**：桥接请求发出但未收到 Mod 响应或发生超时，不得当作已执行成功。
2. **急停泄漏**：异步回调在 `await` 返回后未复查急停状态或会话存活状态，导致急停后继续下发动作。
3. **跨实体串扰**：多个伙伴实体共享同一会话时未按 `entityId` 隔离路由或事件推送。
4. **建造越界**：新增建造能力绕过建造策略白/黑名单检查，或偷偷暴露拆除命令。
5. **Unity 线程越界（`mod/`）**：在 WebSocket 接收线程直接访问 Unity `GameObject` / `Transform` / UI 组件，必须投递到主线程安全帧执行。

---

## PR 描述要求

使用 [`.github/PULL_REQUEST_TEMPLATE.md`](../../.github/PULL_REQUEST_TEMPLATE.md) 中的固定结构，写清「改了什么」「为什么这么改」「怎么验证的」「影响面」「关联」。
