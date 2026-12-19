# BepInEx C# 桥接 Mod 模块（`mod/`）

> 目录：[`mod/`](../../mod/)
> 目录说明：[`mod/README.md`](../../mod/README.md)
> 协议规范：[`docs/bridge-protocol.md`](../../docs/bridge-protocol.md)

## 是什么

运行在 **The Planet Crafter** 游戏进程内的 BepInEx C# 桥接插件，负责在本地开启 WebSocket 服务（默认 `ws://127.0.0.1:29480/wisp-pc-bridge`），把 Wisp 插件端的 JSON 协议 v1 请求安全调度到 Unity 主线程执行，并将世界快照与游戏事件实时推送回插件端。

## 目标运行环境

| 项 | 目标值 |
|---|---|
| 游戏引擎 | Unity `6000.3.27f2`（Mono） |
| Mod 框架 | BepInEx `5.4.23.5` |
| 通信地址 | `ws://127.0.0.1:29480/wisp-pc-bridge` |
| 协议版本 | Protocol v1（UTF-8 JSON 文本帧） |
| 构建脚本 | `npm run mod:build` / `npm run mod:deploy`（调用 `scripts/build-mod.ps1`） |

## 关键职责与安全纪律

1. **主线程安全调度**：WebSocket I/O 线程严禁直接调用 Unity `GameObject` / `Transform` / `UI` API，所有游戏状态读写必须通过主线程队列在安全帧执行。
2. **协议严格校验**：首包 `hello` 必须校验 `protocolVersion === 1` 与 `pluginId === "wisp-plugin-planetcrafter"`，不匹配立即断开。
3. **实体生命周期隔离**：支持 `spawn_companion` / `despawn_companion`；主机退回主菜单或关闭游戏时主动广播 `host_closing`。
4. **建造安全与零拆除**：严禁向协议端暴露任何拆除/拆解方法；建造请求不得创建居住仓、太空舱、房屋、墙壁、门、窗、屋顶、生物穹顶或走廊。
5. **急停优先级**：收到 `stop_action` 时立即清空寻路、移动与采集协程/任务状态。

## 协议方法对照

- `hello`：协议版本与插件标识握手
- `spawn_companion` / `despawn_companion`：伙伴宇航员实体生成与销毁
- `observe`：主动采样 `PcWorldSnapshot`
- `say`：游戏内聊天栏/头顶气泡展示伙伴发言
- `move_to` / `follow_player`：移动与跟随控制
- `gather_resource`：搜寻并拾取地表矿物
- `transfer_storage`：储物箱查看、存入与取出
- `craft_item`：合成物品
- `stop_action`：急停中断当前行动
