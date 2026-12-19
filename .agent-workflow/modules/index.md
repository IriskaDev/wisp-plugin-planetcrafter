# 业务模块索引

> 按关键词匹配相关模块后按需加载对应正文，无需一次读完。每次新增或更新模块正文，必须同步更新本表。

## 模块索引表

| 模块ID | 模块名称 | 职责概述 | 状态 | 关键词（≤8个） | 文件链接 |
|---|---|---|---|---|---|
| plugin-sdk | TS 插件运行时 | Cordis 插件入口、`PcGameAdapter`、8 个 `pc_*` 工具、`pc-world-view`、生存反射、桥接会话与建造安全护栏 | 🟢 | plugin-sdk, adapter, tools, world-view, reflex, runtime, build-policy, bridge-session | [plugin-sdk.md](plugin-sdk.md) |
| bepinex-bridge | BepInEx C# 桥接 Mod | Unity 6000.3.27f2 (Mono) + BepInEx 5.4.23.5 游戏内插件、WebSocket 服务端、主线程调度与协议 v1 适配 | 🟡 | bepinex, unity, mono, websocket, harmony, main-thread, protocol-v1, companion | [bepinex-bridge.md](bepinex-bridge.md) |

## 维护规则

- 新增模块：在索引表追加一行（关键词英文逗号分隔，不超过 8 个）。
- 更新模块：同步更新「职责概述」「关键词」「状态」。
- 移除模块：保留索引行并将状态标为 🔴，备注“文件已移除”。

详见 [09-module-analysis.md](../workflows/09-module-analysis.md)。
