# Planet Crafter 本地桥接协议规范（Protocol v1.1）

本协议定义了 **Wisp 插件端**（`src/connection/bridge-session.ts`）与 **Unity BepInEx C# Mod 端** 之间通过本地 WebSocket 通信的 camelCase JSON 消息格式。

- **默认监听地址**：`ws://127.0.0.1:29480/wisp-pc-bridge`
- **编码**：UTF-8 JSON 文本帧（每帧 1 条完整报文）
- **握手版本**：`protocolVersion: 1`（规范修订 `1.1`，向后兼容 v1 全部必填字段）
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

## 2. `PcWorldSnapshot` 扩展字段（v1.1 全部可选）

保留全部 v1 字段，并在以下位置新增可选字段：

- `vitals`:
  - `damages?: number`、`maxDamages?: number`、`damagesType?: 'none' | 'toxic' | 'lightning'`
  - `skinIndex?: number`（0–15）
  - `autoShelterActive?: boolean`（是否正在自动回舱避险）
- `terraforming`:
  - `nextStageLabel?: string | null`
  - `nextStageCompletion?: number | null`
  - `purification?: number | null`
  - `magneticStabilization?: number | null`
- 顶层：
  - `weatherLabel?: string | null`
  - `activeAction?: { kind, label, progress? } | null`

---

## 3. 15 个桥接方法清单（`method`）

1. **`hello`** — `{ protocolVersion: 1, pluginId: "wisp-plugin-planetcrafter" }`
   - 插件连接后的首条校验请求，版本不兼容即断开。
2. **`spawn_companion`** — `{ username, skinIndex?, survivalMode?: "assisted" | "realistic" }`
   - 在主线程安全帧生成（或复用）伙伴宇航员实体，建议响应附带首个 `{ snapshot }`。
3. **`despawn_companion`** — `{ reason }`
   - 伙伴离局或断连时销毁实体并释放引用。
4. **`observe`** — `{ radius? }`
   - 主动采样世界快照，返回 `{ snapshot }`。
5. **`say`** — `{ text }`
   - 在游戏内公屏/头顶气泡展示伙伴发言。
6. **`move_to`** — `{ position: { x, y, z }, async?: boolean }`
   - 移动至指定三维坐标。v1.1 默认 `async: true`，立即返回 `{ accepted: true, status: "running", actionId }`，后续经 `action_progress` / `action_done` 汇报（亦兼容同步返回）。
7. **`follow_player`** — `{ playerName?, followDistance? }`
   - 持续跟随主机或指定玩家同行。
8. **`gather_resource`** — `{ itemId, count?, maxDistance?, async?: boolean }`
   - 搜寻并拾取指定矿物进入伙伴背包。v1.1 默认 `async: true`（亦兼容同步 `{ pickedUp, itemId }` 返回）。
9. **`transfer_storage`** — `{ mode: "inspect" | "store" | "fetch", containerHandle?, itemId?, count? }`
   - 查看、存箱、取物。
10. **`craft_item`** — `{ itemId, count? }`
    - 使用背包或工作台配方合成物品。
11. **`build_structure`** — `{ itemId, position?, yawDeg?, snapToFoundation? }`
    - 放置户外地基或基础户外设施（插件侧强校验 `validatePcBuildTarget`，严禁房屋/居住舱/墙/门/窗/屋顶/穹顶/走廊/梯子）。
12. **`use_item`** — `{ action: "consume" | "pet" | "emote", itemId?, emoteIndex? }`
    - 消耗补给品（水瓶/氧气瓶/食物）、抚摸宠物或触发动作表情。
13. **`query_catalog`** — `{ query, limit?, unlockedOnly? }`
    - 实时查询游戏内蓝图/配方/矿物目录，返回 `{ query, entries: PcCatalogEntry[], source? }`。
14. **`capture_vision`** — `{ mode?: "first_person" | "third_person", width?, height?, yawOffsetDeg?, pitchDeg? }`
    - 抓拍第一/第三人称图像，返回 `{ ok, mimeType, base64, width?, height?, mode?, altText? }`。
15. **`stop_action`** — `{ reason? }`
    - `kernel/halt` 或 `pc_stop` 触发时立即终止寻路与采集动作。

---

## 4. 7 个事件推送清单（`event`）

| `event` | 触发时机 | `payload` 要点 |
|---|---|---|
| `snapshot` | 每 1s 左右或场景明显变化时 | 完整 `PcWorldSnapshot`（4 维体征/Ti/电网/天气/人/矿/箱/背包/活跃动作） |
| `chat` | 主机或同局角色发游戏消息 | `{ senderName, isHost, isCompanion?, text, sentAtMs }` |
| `vitals_alert` | 血氧/水分/环境伤害急跌或自动避险 | `{ kind, message, autoShelter? }` |
| `action_progress` | 异步移动/采矿过程进度汇报 | `{ method, actionId?, status, message, progress? }` |
| `action_done` | 异步移动/采矿/建造结束 | `{ method, actionId?, ok, reason?, summary?, pickedUp?, itemId?, built? }` |
| `companion_died` | 伙伴实体在世界内死亡 | `{ reason }`（`assisted` 模式保留会话，`realistic` 模式触发解绑） |
| `host_closing` | 主机退回主菜单或关闭游戏 | `{ reason }` |
