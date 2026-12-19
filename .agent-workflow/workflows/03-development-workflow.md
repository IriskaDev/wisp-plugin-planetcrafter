# 开发流程

> 本地开发环境、跨仓安装、日常循环与调试方式。

---

## 环境准备

### 前置要求

| 项 | 要求 | 检查 |
|---|---|---|
| Node.js | ≥ 24.0.0 | `node --version` |
| npm | 随 Node | `npm --version` |
| .NET SDK | 8.0+（仅构建 `mod/` 时需要） | `dotnet --version` |
| 游戏环境 | The Planet Crafter（Unity 6000.3.27f2 Mono + BepInEx 5.4.23.5） | 仅实机联调需要 |

### 首次安装（需与 `wisp` 核心仓并排放置）

```powershell
# 假设工作目录下并排克隆了 wisp 与 wisp-plugin-planetcrafter
cd ..\wisp
$env:NODE_ENV = "development"
npm ci
npm run build --workspaces --if-present

cd ..\wisp-plugin-planetcrafter
$env:NODE_ENV = "development"
npm ci
```

> `package.json` 的 `devDependencies` 通过 `file:../wisp/packages/{play-api,plugin-api}` 引用内核公开契约包，因此构建前须先完成 `..\wisp` 工作区构建。

---

## 日常开发循环

### 常用命令

| 命令 | 作用 |
|---|---|
| `npm run typecheck` | TypeScript 严格类型检查 |
| `npm run build` | 编译 `src/` -> `dist/`，校验并导出 `dist/config-schema.json` |
| `npm run check:boundaries` | 6 项架构边界、类型纪律、建造安全护栏与测试登记校验 |
| `npm run test:offline` | 离线测试层全量回归（无需游戏进程） |
| `npm run test:live` | 实机层联调（串行，需本地运行带 BepInEx Mod 的游戏） |
| `npm run test:all` | 全部测试层（先离线并发，再实机串行） |
| `npm run mod:build` | 调用 `scripts/build-mod.ps1` 构建 BepInEx C# 桥接 Mod |
| `npm run mod:deploy` | 调用 `scripts/build-mod.ps1 -Deploy` 构建并部署 Mod 至游戏目录 |

### 典型循环（Windows PowerShell 5.1）

```powershell
npm run typecheck; if ($LASTEXITCODE -eq 0) { npm run build }; if ($LASTEXITCODE -eq 0) { npm run check:boundaries }; if ($LASTEXITCODE -eq 0) { npm run test:offline }
```

---

## 调试方式

### 离线调试（无需启动游戏）

通过 `PcBridgeTransport` 接口注入内存 Mock 传输层，验证握手、世界视图、工具链路、急停与断连清理：

```powershell
node scripts/run-tests.mjs --filter=PC1
node scripts/run-tests.mjs --list
```

### 实机联调（需要 Planet Crafter + BepInEx Mod）

1. 构建并部署 C# 桥接 Mod：`npm run mod:deploy`
2. 启动 The Planet Crafter 并进入存档，确认本地监听 `ws://127.0.0.1:29480/wisp-pc-bridge`
3. 运行实机测试套件：`npm run test:live`

### 常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| 找不到 `@wisp/plugin-api` / `@wisp/play-api` | 同级 `../wisp` 未安装或未编译 | 先在 `../wisp` 执行 `npm ci` 与 workspace 构建 |
| `dist 与 src 不同步` | 改了 `src/` 忘记 `npm run build` | 先跑 `npm run build` 再跑 `npm run test:offline` |
| `check:boundaries` 失败 | 引入非法依赖、`any`、`as never`、`require(`、拆除工具或漏登记测试 | 按脚本报错行号与项号逐条修复 |
| 连不上 `:29480` | 游戏未进入存档或 BepInEx Mod 未加载 | 检查游戏内 `BepInEx/LogOutput.log` 与端口占用 |

---

## 代码组织要求

1. **协议同步**：修改 `src/connection/bridge-protocol.ts` 的方法/事件时，必须同步更新 [`docs/bridge-protocol.md`](../../docs/bridge-protocol.md) 与 C# Mod 端协议实现。
2. **工具安全**：新增 `pc_*` 工具时，必须使用 `defineTool` 与严格 JSON Schema，严禁加入任何拆除工具。
3. **测试登记**：新增 `tests/pc-*.mjs` 必须同步登记进 `scripts/run-tests.mjs` 的 `SUITES`。
