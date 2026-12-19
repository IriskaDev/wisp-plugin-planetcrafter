# Planet Crafter 本地桥接协议规范（Protocol v1）

本协议定义了 **Wisp 插件端**（`src/connection/bridge-session.ts`）与 **Unity BepInEx C# Mod 端** 之间通过本地 WebSocket 通信的 JSON 消息格式。

- **默认监听地址**：`ws://127.0.0.1:29480/wisp-pc-bridge`
- **编码**：UTF-8 JSON 文本帧（每帧 1 条完整报文）
- **类型定义源文件**：[`src/connection/bridge-protocol.ts`](../src/connection/bridge-protocol.ts)

---

## 1. 三种基础报文信封

### 请求（Wisp → Mod）
```json
{
  "type": "request",
  "id": "pc_1",
  "entityId": "ent_xxxx",
  "method": "observe",
  "params": { "radius": 64 }
}
```

### 响应（Mod → Wisp）
```json
{
  "type": "response",
  "id": "pc_1",
  "ok": true,
  "data": { "snapshot": { "...": "..." } }
}
```
失败时返回：
```json
{
  "type": "response",
  "id": "pc_1",
  "ok": false,
  "error": { "code": "not_in_world", "message": "主机尚未进入游戏存档" }
}
```

### 服务端主动推送事件（Mod → Wisp）
```json
{
  "type": "event",
  "event": "snapshot",
  "entityId": "ent_xxxx",
  "payload": { "...": "..." }
}
```
> 若事件属于全服广播（例如 `host_closing`），可省略 `entityId`。

---

## 2. 生命周期与方法清单（`method`）

1. **`hello`**：插件连接后的首条校验请求
   - 入参：`{ "protocolVersion": 1, "pluginId": "wisp-plugin-planetcrafter" }`
   - 失败即断开，防止 Mod 与插件版本不兼容。
2. **`spawn_companion`**：在主线程安全帧在主机附近生成（或复用）伙伴宇航员实体
   - 入参：`{ "username": "Jiminai" }`
   - 返回建议附带首个 `{ "snapshot": PcWorldSnapshot }`。
3. **`despawn_companion`**：伙伴离局或断连时销毁实体并释放引用
   - 入参：`{ "reason": "leave" }`
4. **`observe`**：主动采样世界快照
   - 入参：`{ "radius": 64 }`
   - 返回：`{ "snapshot": PcWorldSnapshot }`
5. **`say`**：在游戏内公屏/头顶气泡展示伙伴发言
   - 入参：`{ "text": "东边山坡有好多钴，我去捡一些~" }`
6. **`move_to` / `follow_player`**：控制宇航员行走或贴近主机
   - `move_to`：`{ "position": { "x": 100, "y": 15, "z": 240 } }`
   - `follow_player`：`{ "playerName": "IriskaDev", "followDistance": 4 }`
7. **`gather_resource`**：在地面搜寻并拾取指定矿物进入伙伴虚拟/本地背包
   - 入参：`{ "itemId": "cobalt", "count": 4, "maxDistance": 64 }`
8. **`transfer_storage`**：查看、存箱、取物
   - 入参：`{ "mode": "inspect" | "store" | "fetch", "containerHandle"?: "...", "itemId"?: "...", "count"?: 4 }`
9. **`craft_item`**：合成物品
   - 入参：`{ "itemId": "WaterBottle1", "count": 1 }`
10. **`stop_action`**：`kernel/halt` 或 `pc_stop` 触发时，立即停下寻路与采集动作
    - 入参：`{ "reason": "manual_stop" }`

---

## 3. 事件推送清单（`event`）

| `event` | 触发时机 | `payload` 要点 |
|---|---|---|
| `snapshot` | 每 1s 左右或场景明显变化时 | 完整 `PcWorldSnapshot`（体征/Ti/电网/人/矿/箱/背包） |
| `chat` | 主机或同局角色发游戏消息 | `{ senderName, isHost, text, sentAtMs }` |
| `vitals_alert` | 血氧急跌或受陨石伤害 | `{ kind, message }` |
| `action_done` | 异步移动或采矿结束 | `{ method, ok, reason? }` |
| `companion_died` | 伙伴实体在世界内死亡 | `{ reason }` |
| `host_closing` | 主机退回主菜单或关闭游戏 | `{ reason }` |
