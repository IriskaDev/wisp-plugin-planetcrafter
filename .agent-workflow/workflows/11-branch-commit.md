# 分支提交

> 分支命名规范、Commit message 规范、提交前检查。

> 📌 **本文件是分支命名与 Commit 规范的唯一权威来源**，其余流程均引用本文件。

---

## 分支命名

### 格式

```text
<type>/<slug>
```

| type | 用途 | 例 |
|---|---|---|
| `feat/` | 新功能 | `feat/ts-plugin-v2`、`feat/bepinex-bridge-mod` |
| `fix/` | 缺陷修复 | `fix/halt-race`、`fix/bridge-reconnect` |
| `docs/` | 纯文档 | `docs/bridge-protocol` |
| `refactor/` | 重构 | `refactor/world-view` |
| `chore/` | 构建/工作流/CI | `chore/workflow-and-ci` |

**slug 规则**：小写英文 kebab-case，简短描述做什么，全名不超过 50 字符。

### 从哪切

```powershell
git checkout main
git pull
git checkout -b chore/workflow-and-ci
```

---

## Commit Message

### 格式

```text
<type>: <简短描述>

<可选正文>
```

### type 取值

`feat` / `fix` / `docs` / `refactor` / `chore` / `test`

### 写作要求

| 项 | 要求 |
|---|---|
| 语言 | 中文为主，技术名词保留英文 |
| 标题 | ≤ 50 字，末尾不加句号 |
| 信息量 | 说清改了什么，不写「优化」「调整」 |
| 正文 | 有取舍、影响面大、涉及协议或安全边界改动时必写 |

### 本仓特别要求

涉及核心契约、桥接协议或安全护栏的改动，正文必须说明：
1. 是否修改了 `docs/bridge-protocol.md` 或 `@wisp/plugin-api` / `@wisp/play-api` 兼容版本
2. `npm run check:boundaries`（6 项）是否全部通过
3. 是否保持建造安全硬护栏（严禁居住仓/房间结构与零拆除 API）

---

## 提交前检查

### 必跑清单（Windows PowerShell 5.1）

```powershell
npm run typecheck; if ($LASTEXITCODE -eq 0) { npm run build }; if ($LASTEXITCODE -eq 0) { npm run check:boundaries }; if ($LASTEXITCODE -eq 0) { npm run test:offline }
```

四条全过（退出码均为 0）。

### 检查项

| # | 检查 | 怎么查 |
|---|---|---|
| 1 | 类型通过 | `npm run typecheck` |
| 2 | 能否编译 | `npm run build` |
| 3 | **边界未破（6 项）** | `npm run check:boundaries` |
| 4 | 全量离线测试 | `npm run test:offline` |
| 5 | 无构建/临时产物入库 | `git status`（不提交 `node_modules/`、`dist/`、`tmp/`、`mod/bin/`、`mod/obj/`） |

---

## 提交与推送

```powershell
git status
git diff
git add <具体文件>
git commit -m "chore: 建立 Planet Crafter 插件工作流、CI 与 6 项边界校验"
git push -u origin chore/workflow-and-ci
```

### 关于 git 忽略

- `node_modules/`、`dist/`、`*.tsbuildinfo`、`.local-data/`、`tmp/` 已在 `.gitignore` 中忽略
- `mod/bin/`、`mod/obj/`、`mod/.local/`、`BepInEx/` 已在 `.gitignore` 中忽略

### 分支与合入规范

`main` 通过 GitHub Pull Request 合入，合入前需通过本地 4 项门禁与 GitHub Actions CI。
