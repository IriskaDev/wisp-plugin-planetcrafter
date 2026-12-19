# CI/CD 流程（GitHub Actions）

> 流水线配置、跨仓构建顺序、本地预检与环境变量。

---

## 概述

本仓库使用 **GitHub Actions**（[`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)）在 `push main` 与 `pull_request -> main` 时自动拉取同级 `IriskaDev/wisp` 核心仓并运行类型检查、构建、6 项边界安全校验与全部离线测试套件。

| 环节 | 现状 |
|---|---|
| 自动构建 | ✅ GitHub Actions（`wisp` workspaces + 插件 `build`） |
| 类型检查 | ✅ GitHub Actions（`npm run typecheck`） |
| 边界与安全检查 | ✅ GitHub Actions（`npm run check:boundaries`，6 项） |
| 离线测试 | ✅ GitHub Actions（`npm run test:offline`） |
| C# 桥接 Mod 构建 | 本地脚本（`npm run mod:build` / `npm run mod:deploy`，依赖本地游戏 DLL） |
| 实机联调测试 | 手动本机执行（`npm run test:live`，需运行 Planet Crafter + BepInEx Mod） |

---

## 流水线阶段（`.github/workflows/ci.yml`）

运行环境：`ubuntu-latest` · Node.js `24` · `NODE_ENV=development`

```text
1. actions/checkout@v4 -> wisp (IriskaDev/wisp)
2. actions/checkout@v4 -> wisp-plugin-planetcrafter (当前仓库)
3. actions/setup-node@v4 (node-version: '24')
4. (cd wisp && npm ci && npm run build --workspaces --if-present)
5. (cd wisp-plugin-planetcrafter && npm ci)
6. npm run typecheck
7. npm run build
8. npm run check:boundaries
9. npm run test:offline
```

> 本插件在 `package.json` 的 `devDependencies` 中通过 `file:../wisp/packages/{play-api,plugin-api}` 引用内核公开 API 包，因此在 CI 与本地开发时均需将 `wisp` 与 `wisp-plugin-planetcrafter` 并排放置并先构建 `wisp` 工作区包。

---

## 本地预检命令（Windows PowerShell 5.1）

```powershell
$env:NODE_ENV = "development"
npm ci
npm run typecheck; if ($LASTEXITCODE -eq 0) { npm run build }; if ($LASTEXITCODE -eq 0) { npm run check:boundaries }; if ($LASTEXITCODE -eq 0) { npm run test:offline }
```

查看 GitHub Actions 运行状态：

```powershell
gh pr checks --watch
gh run list --limit 5
gh run view --log-failed
```

---

## 环境变量

| 变量 | 作用 | 默认值 |
|---|---|---|
| `NODE_ENV` | 控制 npm devDependencies 安装 | 需设 `development` |
| `WISP_PC_HOST` | 实机桥接主机（如脚本使用） | `127.0.0.1` |
| `WISP_PC_PORT` | 实机桥接端口（如脚本使用） | `29480` |
