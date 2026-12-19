# 发布流程

> 版本策略、构建打包与跨仓兼容性说明。

---

## 版本策略

| 项 | 值 |
|---|---|
| 包名 | `@wisp/plugin-planetcrafter` |
| 当前版本 | `0.1.0` |
| 兼容内核 | `engines.wisp: ^0.2.0`、`@wisp/plugin-api: ^0.2.0`、`@wisp/play-api: ^0.2.0` |
| 目标游戏与 Mod 运行时 | Unity 6000.3.27f2 (Mono) · BepInEx 5.4.23.5 |
| 桥接协议版本 | Protocol v1（见 [`docs/bridge-protocol.md`](../../docs/bridge-protocol.md)） |

### 与 `wisp` 的版本对齐

通过 `package.json` 的 `engines.wisp` 与 `peerDependencies` 约束语义化版本范围，由 `scripts/check-boundaries.mjs` 第 4 项校验 `wisp.pluginId` 与 `dist/config-schema.json` 完整性。

---

## 变更日志

**无独立 `CHANGELOG.md`。** 变更通过 GitHub PR 描述与符合规范的 git log（见 [`11-branch-commit.md`](11-branch-commit.md)）追踪。

---

## 发布检查清单

```powershell
npm run typecheck; if ($LASTEXITCODE -eq 0) { npm run build }; if ($LASTEXITCODE -eq 0) { npm run check:boundaries }; if ($LASTEXITCODE -eq 0) { npm run test:offline }; if ($LASTEXITCODE -eq 0) { npm pack --dry-run }
```

涉及 `mod/` 变更时额外确认：
- `npm run mod:build` 通过
- `docs/bridge-protocol.md` 的 `protocolVersion` 与插件端、Mod 端保持一致

所有检查通过后，方可在 GitHub 创建 Tag / Release。
