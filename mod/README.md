# BepInEx C# 桥接 Mod（`WispPlanetCrafterBridge`）

本目录包含 **The Planet Crafter**（Unity `6000.3.27f2` / Mono / `netstandard2.1`）的 **BepInEx 5.4.23.5** C# 桥接插件工程，实现冻结的 **Protocol v1.1** 本地 WebSocket 服务（`ws://127.0.0.1:29480/wisp-pc-bridge`）。

## 运行环境（已验证）

- **游戏版本运行时**：Unity `6000.3.27f2`，MonoBleedingEdge（`Managed/Assembly-CSharp.dll`）
- **Mod 框架**：BepInEx `5.4.23.5`（已安装于 `D:\SteamLibrary\steamapps\common\The Planet Crafter`）
- **目标框架**：`netstandard2.1`（零 NuGet 依赖，直接引用 `BepInEx/core` 与 `Planet Crafter_Data/Managed`）

## 目录结构

| 文件 | 职责 |
|---|---|
| `WispPlanetCrafterBridge.csproj` | SDK 风格 C# 项目（`LangVersion 10.0`、`AllowUnsafeBlocks=false`） |
| `src/Plugin.cs` | BepInEx 插件入口、配置、Harmony 补丁、主线程派发器与 15 个方法路由 |
| `src/Protocol/BridgeMessages.cs` | Protocol v1.1 camelCase DTO 与 Envelope |
| `src/Net/LocalWebSocketServer.cs` | 零依赖 RFC 6455 多客户端 WebSocket 服务端 |
| `src/Game/CatalogAndBuildPolicy.cs` | 动态 `GroupsHandler` 目录搜索、中英文别名与户外建造安全护栏 |
| `src/Game/CompanionStore.cs` | 伙伴背包 ID / 皮肤持久化（`BepInEx/config/WispPlanetCrafterBridge.companions.json`） |
| `src/Game/ResourceLeaseTable.cs` | 30s TTL 资源采集互斥租约 |
| `src/Game/WorldSnapshotBuilder.cs` | 房主/伙伴体征、改造指数、电网、天气、资源/容器/建筑快照构建 |
| `src/Game/ChatBridge.cs` | 双向聊天挂钩（Harmony 拦截 `ReceiveChatMessageClientRpc`，反射注入 `UiWindowChat.OnTextReceived`） |
| `src/Companion/CompanionAvatarFactory.cs` | 安全克隆房主宇航服模型、剥离网络/输入脚本、头顶 3D 气泡与离线视觉相机（含胶囊回退） |
| `src/Companion/CompanionAgent.cs` | 伙伴 AI 导航、自动开门、异步采集/移动、储物/合成/建造/消耗品/动作、视觉抓帧、P1 生存避险 |

## 构建与部署

```powershell
# 仅构建 Release
powershell -ExecutionPolicy Bypass -File scripts/build-mod.ps1

# 构建并部署到游戏 BepInEx/plugins 目录
powershell -ExecutionPolicy Bypass -File scripts/build-mod.ps1 -Deploy

# 指定其他游戏目录
powershell -ExecutionPolicy Bypass -File scripts/build-mod.ps1 -Deploy -GameDir "E:\Games\The Planet Crafter"
```

部署产物路径：
`D:\SteamLibrary\steamapps\common\The Planet Crafter\BepInEx\plugins\WispPlanetCrafterBridge\WispPlanetCrafterBridge.dll`

## 配置项（`BepInEx/config/com.wisp.planetcrafter.bridge.cfg`）

- `Bridge.BindAddress`（默认 `127.0.0.1`）
- `Bridge.Port`（默认 `29480`）
- `Companion.BackpackSize`（默认 `24`）
