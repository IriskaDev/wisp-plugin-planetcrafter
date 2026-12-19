# 编译流程

> 构建命令、产物路径、跨仓依赖安装与 6 项边界检查机制。

---

## 编译命令

| 命令 | 作用 |
|---|---|
| `npm run typecheck` | TypeScript 严格类型检查（`tsc --noEmit`） |
| `npm run build` | 编译 `src/` -> `dist/`，执行 `scripts/copy-plugin-assets.mjs` 导出 `dist/config-schema.json` |
| `npm run check:boundaries` | 单包 6 项架构边界、类型纪律、建造安全护栏与测试登记校验 |
| `npm run mod:build` | 调用 `scripts/build-mod.ps1` 构建 BepInEx C# 桥接 Mod（需本机 .NET SDK 与游戏引用 DLL） |
| `npm run mod:deploy` | 调用 `scripts/build-mod.ps1 -Deploy` 构建并部署 Mod 插件 DLL |

### `npm run build` 实际做什么

```text
npm run build
  ├─ tsc                                  # 编译 src/**/*.ts -> dist/
  └─ node scripts/copy-plugin-assets.mjs  # 校验并导出 dist/config-schema.json
```

---

## 产物路径

```text
wisp-plugin-planetcrafter/
├── package.json
├── tsconfig.json
├── dist/                         # gitignored，TS 构建产物
│   ├── index.js / index.d.ts
│   └── config-schema.json        # 从 src/config-schema.ts 校验并导出
└── mod/
    ├── bin/                      # gitignored，C# 构建输出
    └── obj/                      # gitignored，C# 中间文件
```

---

## 依赖安装

```powershell
# 先在同级 wisp 仓构建工作区公开包
cd ..\wisp
$env:NODE_ENV = "development"
npm ci
npm run build --workspaces --if-present

# 再安装并构建本插件仓
cd ..\wisp-plugin-planetcrafter
$env:NODE_ENV = "development"
npm ci
```

> 请勿在无关 PR 中改动 `dependencies` / `devDependencies` 导致 `package-lock.json` 与 `npm ci` 失配。

---

## 边界检查（6 项）

`scripts/check-boundaries.mjs` 强制校验：

1. `src/` 仅导入白名单包（`@deepseek-ai/cordis`、`@wisp/play-api`、`@wisp/plugin-api`）或相对/`node:` 路径，零内核内部源码直引（`../wisp/src`、`wisp-kernel`、`packages/`），零旧协议残留（`wisp-plugin/2`、`wisp-hsm/2`、`@wisp/plugin-sdk`）
2. `src/` 零 `as never` 且零 `: any` / `as any` / `<any>`
3. `src/` 纯 ESM，零 `require(` 调用
4. `package.json#wisp.pluginId === 'wisp-plugin-planetcrafter'` 且 `dist/config-schema.json` 通过 `compileSchema`
5. 建造安全护栏：`src/safety/build-policy.ts`（存在时）显式禁用 `LivingCompartment` / `Pod` / `Door` / `Wall` / `Biodome`；`src/tools.ts` 零拆除工具（`pc_deconstruct` / `pc_demolish`）
6. `tests/*.mjs` 下全部测试文件均已登记到 `scripts/run-tests.mjs`

### 什么时候跑

| 时机 | 必须 |
|---|---|
| 每次构建后与提交前 | ✅ |
| GitHub Actions CI | ✅ |
