# BepInEx C# 桥接 Mod 开发目录（`mod/`）

本目录预留给 **The Planet Crafter 游戏内 BepInEx C# 插件工程**（`.csproj` + Harmony Patches + 本地 WebSocket Server）。

## 游戏下载完成后第一步要确认的 5 件事

游戏下载完毕后，先只读检查游戏安装目录与 `The Planet Crafter_Data/Managed/Assembly-CSharp.dll`，确认以下信息即可动手写第一版 C# Mod：

1. **运行时类型**：确认是 `Mono` 还是 `IL2CPP`（有 `Managed/Assembly-CSharp.dll` 即为 Mono，直接用 BepInEx 5.x 最稳）。
2. **Unity 版本**：决定 `net472` / `netstandard2.1` 目标框架与本地 `System.Net.WebSockets` / `HttpListener` 可用性。
3. **联机玩家视觉表现**：找到原版联机他人玩家实体使用的 Prefab / 宇航服动画控制器，用来复用生成吉米奈与 DeepSeek 的可见角色模型。
4. **感知类反射与 API**：核对游戏内置的：
   - 玩家位置与体征管理器
   - 改造指数（`WorldUnitsHandler`：O2 / Heat / Pressure / Biomass / Ti）与电网读数
   - 地表可拾取矿石与可建储物箱（`InventoryAssociated` / `WorldObject`）组件类名
5. **聊天通道挂钩**：确定原版多人联机聊天框 UI 组件，让 Mod 能把玩家说的话推给 Wisp、并把伙伴 `pc_say` 的话显示在游戏聊天记录和头顶气泡里。
