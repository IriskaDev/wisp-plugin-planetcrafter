# Bug 排查修复

> 故障分类、排查顺序、日志约定与修复 SOP。

---

## 故障分类

| 类型 | 特征 | 排查重点 |
|---|---|---|
| **协议错** | 握手失败、方法不存在、JSON 字段缺失 | 对照 `docs/bridge-protocol.md`、`bridge-protocol.ts` 与 C# Mod 端 |
| **边界破裂** | `check:boundaries` 报错 | 非法依赖、`any`、`as never`、`require(`、拆除工具或漏登记测试 |
| **急停/状态残留** | 急停后仍写入、离场后工具未卸载、`resume` 自动重启动作 | `PcCharacterRuntime` 急停门禁与 `PcGameAdapter.#teardownBinding` |
| **Unity 主线程 / 反射问题** | Mod 侧卡死、空引用或游戏对象未找到 | `BepInEx/LogOutput.log`、主线程队列调度与游戏版本兼容性 |

---

## 排查顺序

```text
1. 边界     →  npm run check:boundaries
2. 类型     →  npm run typecheck
3. 构建     →  npm run build
4. 单测     →  node scripts/run-tests.mjs --filter=<SuiteID>
5. 全量离线 →  npm run test:offline
6. 实机     →  npm run test:live（需要 Planet Crafter + BepInEx Mod）
```

---

## 日志与取证

- 插件侧无外部日志框架，通过 `onIsolatedError` 回调隔离上报异常，避免单次回调错误拖垮会话。
- 测试失败时，`scripts/run-tests.mjs` 自动将完整日志落盘到 `tmp/fail-<id>.log`。
- Mod 侧日志位于游戏目录下 `BepInEx/LogOutput.log`。
- 排查关键信息应包含：`entityId`、`bodyId`、协议 `method`、`protocolVersion`、错误码及急停原因。

---

## Bug 修复 SOP

1. **复现**：优先在离线测试层（Mock `PcBridgeTransport`）写出最小复现用例；仅在涉及真实 Unity 行为时配合实机复现。
2. **定位**：确认问题位于 TS 插件侧、桥接协议契约还是 C# Mod 侧。
3. **最小修复**：不顺手重构无关模块，严禁为了绕过问题放松 `tsconfig.json` 或 `check:boundaries`。
4. **补充回归测试**：新增或扩展 `tests/pc-*.mjs`，并确保已在 `scripts/run-tests.mjs` 登记。
5. **四项本地门禁全绿**：
   ```powershell
   npm run typecheck; if ($LASTEXITCODE -eq 0) { npm run build }; if ($LASTEXITCODE -eq 0) { npm run check:boundaries }; if ($LASTEXITCODE -eq 0) { npm run test:offline }
   ```
6. **提 PR**：按 [`11-branch-commit.md`](11-branch-commit.md) 与 [`12-pull-request.md`](12-pull-request.md) 提交并记录根因与修法。

---

## 常见问题速查

| 现象 | 可能原因 | 处理 |
|---|---|---|
| 找不到 `@wisp/plugin-api` / `@wisp/play-api` | 同级 `../wisp` 未构建 | 先在 `../wisp` 执行 `npm ci` 与 workspace 构建 |
| `hello` 校验失败断开 | 插件与 Mod `protocolVersion` 不匹配 | 同步更新双端与 `docs/bridge-protocol.md` |
| `pc_gather` / `pc_move` 抛急停错误 | 当前处于 `kernel/halt` 状态 | 确认急停解除后再由上层重新发起新指令 |
| 离线测试提示 `dist` 过期 | 改了 `src/` 忘记构建 | 先跑 `npm run build` |
