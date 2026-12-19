# 测试流程

> 测试组织方式、分层策略与运行编排。

---

## 测试框架

沿用 wisp 体系约定：**零第三方测试框架，纯 Node 脚本 + `node:assert/strict`**。

| 项 | 实现 |
|---|---|
| 运行器 | 直接由 Node 执行 `node <suite>.mjs` |
| 断言 | `node:assert/strict` |
| 编排器 | `scripts/run-tests.mjs`（离线并发 / 实机串行） |
| 失败取证 | 失败输出自动落盘至 `tmp/fail-<id>.log`（gitignored） |

---

## 运行方式

### 日常回归（默认 offline 层）

```powershell
npm test
# 等价于
npm run test:offline
# 等价于
node scripts/run-tests.mjs --layer=offline
```

### 实机联调（live 层，串行）

```powershell
npm run test:live
```

直连本地 `ws://127.0.0.1:29480/wisp-pc-bridge`，共享同一游戏存档，**必须串行执行**。若当前尚无已登记的 live 层测试套件，编排器会打印提示并干净退出（退出码 0）。

### 全量（offline + live）

```powershell
npm run test:all
```

先并发跑 offline 层，再串行跑 live 层。

### 编排器参数

| 参数 | 说明 |
|---|---|
| `--layer=offline\|live\|all` | 指定运行层，默认 `offline` |
| `--filter=A,B` | 只跑 id 命中（子串匹配，逗号分隔），如 `--filter=B0,PC1` |
| `--concurrency=N` | 离线层并发度，默认 `min(8, max(2, floor(cpus * 0.4)))`；`--concurrency=1` 退化为串行 |
| `--timeout=MS` | 单套件超时上限（毫秒），覆盖默认（offline 60s / live 120s） |
| `--list` | 只列出套件与分层，不执行（跳过 dist 新鲜度拦截） |
| `--help` | 显示帮助信息 |

---

## 测试分层与当前登记清单

| ID | 层 | 脚本 | 覆盖范围 |
|---|---|---|---|
| `B0` | `offline` | `scripts/check-boundaries.mjs` | 6 项架构边界、类型纪律、建造安全护栏与测试登记校验 |
| `PC1` | `offline` | `tests/pc-plugin-smoke.mjs` | 插件离线冒烟：握手、工具挂载、世界视图、急停、恢复与离场卸载 |

新增 `tests/*.mjs` 必须同步登记进 `scripts/run-tests.mjs` 的 `SUITES` 数组，否则 `check:boundaries` 第 6 项直接失败。

---

## `dist` / `src` 新鲜度硬拦

除 `--list` 外，`scripts/run-tests.mjs` 启动时会比对 `src/**/*.ts` 与 `dist/**/*.js` 以及 `src/config-schema.ts` 与 `dist/config-schema.json` 的修改时间。若 `dist/` 落后或缺失，立即拒绝给出测试结论并提示先执行 `npm run build`。

---

## 离线 Mock 策略

- 插件侧通过 `transportFactory`（`PcBridgeTransport` 接口）注入内存 Mock 传输层，模拟 `hello` / `spawn_companion` / `observe` / `gather_resource` / `transfer_storage` / `stop_action` 与服务端主动事件推送（`chat` / `vitals_alert` / `snapshot` / `host_closing`）。
- 离线套件不得监听真实本地端口，临时文件须使用 `mkdtemp` 隔离，确保并发执行零冲突。

---

## 必测场景要求

| 模块 / 能力 | 必测项 |
|---|---|
| 建连与握手 | `hello` 版本校验、非法地址/用户名拒绝、断连清理 |
| 工具与世界视图 | 全部 `pc_*` 工具注册/卸载、`pc-world-view` 体征/Ti/电网/矿/箱渲染 |
| P0 急停与恢复 | `kernel/halt` `<20ms` 清场并拦截写入；`kernel/resume` 不自动重启被中止动作 |
| 建造安全策略 | 拒绝居住仓/太空舱/墙/门/屋顶/生物穹顶/走廊；允许室外基础设施；无拆除 API |
| P1 生存反射 | 氧气/水分急跌与陨石警报触发与冷却 |
| 实机联调（live） | 真实游戏内连入、主线程安全帧生成伙伴、移动采集存箱与聊天回流 |
