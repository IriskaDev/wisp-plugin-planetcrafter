# 模块分析

> 如何拆解单包插件与 C# 桥接 Mod 模块，并同步更新 `.agent-workflow/modules/` 文档与索引。

---

## 模块划分

本仓按职责维护模块文档于 [`.agent-workflow/modules/`](../modules/)，并通过 [`.agent-workflow/modules/index.md`](../modules/index.md) 索引：

| 文档 | 覆盖目录 / 职责 |
|---|---|
| `plugin-sdk.md` | `src/` 下 Cordis 插件入口、`PcGameAdapter`、工具集、世界视图、生存反射、运行时、桥接会话与建造安全护栏 |
| `bepinex-bridge.md` | `mod/` 下 Unity 6000.3.27f2 (Mono) + BepInEx 5.4.23.5 C# 桥接 Mod、主线程调度、WebSocket 服务与协议对接 |

---

## 触发指令

| 指令 | 行为 |
|---|---|
| `分析 <模块>` | 分析指定模块并更新对应文档 |
| `分析所有业务模块` | 全量核对 `.agent-workflow/modules/` 与源码一致性 |

---

## 维护纪律

- 每次变更工具清单、桥接协议、建造安全策略或模块公开接口时，须同步更新 `.agent-workflow/modules/*.md` 与 `index.md`。
- 若变更涉及 `@wisp/plugin-api` / `@wisp/play-api` 契约交互，须同时核对上游 `wisp` 仓公开接口定义。
