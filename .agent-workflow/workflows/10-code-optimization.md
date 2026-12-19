# 代码优化

> 质量门禁、边界守恒与重构注意事项。

---

## 质量检查手段

| 手段 | 命令 / 配置 | 作用 |
|---|---|---|
| TypeScript 严格模式 | `npm run typecheck` | 严格类型校验（含 `noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`） |
| 边界与安全门禁 | `npm run check:boundaries` | 6 项硬边界校验（白名单依赖、零 `any`/`as never`、纯 ESM、清单 Schema、建造安全护栏、测试全登记） |
| 离线回归 | `npm run test:offline` | 全部离线测试套件验证 |

---

## 优化与重构边界

- **严禁为了省事破坏边界**：禁止引入 `any`、`as never`、`require(` 或 `../wisp/src` 内部路径。
- **严禁放松安全护栏**：禁止移除建造策略对居住仓/房间结构的禁用项，禁止新增拆除工具。
- **保持显式错误处理**：桥接失败与超时须显式返回错误或上报 `onIsolatedError`，禁止静默吞异常。
- **小步快跑**：重构前先保证离线测试通过，每次提交保持 4 项门禁全绿。
- 技术债与延后改进统一记入 GitHub Issues（`gh issue create`）。
