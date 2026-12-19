/**
 * `@wisp/plugin-planetcrafter` <-> Unity BepInEx C# 桥接 Mod 协议定义（Protocol v1.1）。
 *
 * 所有通过本地 WebSocket 传输的 JSON 报文均使用本文件定义的类型契约（camelCase），
 * 对应说明文档：`docs/bridge-protocol.md`。
 *
 * v1.1 保持对 v1 全部导出类型与字段的向后兼容，新增字段均为可选。
 */

import type { Json } from '@wisp/plugin-api';

export const PC_BRIDGE_PROTOCOL_VERSION = 1 as const;
export const PC_BRIDGE_PROTOCOL_SPEC = '1.1' as const;

export const PC_DEFAULT_BRIDGE_HOST = '127.0.0.1';
export const PC_DEFAULT_BRIDGE_PORT = 29480;

export type PcSurvivalMode = 'assisted' | 'realistic';

export type PcDamageType = 'none' | 'toxic' | 'lightning';

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** 当前正在执行的异步动作摘要。 */
export interface PcActiveActionSummary {
  readonly kind: string;
  readonly label: string;
  readonly progress?: string;
}

/** 伙伴实体体征与姿态快照。 */
export interface PcVitals {
  /** 氧气值（常见 0..100+，随氧气罐扩容）。 */
  readonly oxygen: number;
  readonly maxOxygen: number;
  /** 口渴值（0..100）。 */
  readonly thirst: number;
  readonly maxThirst: number;
  /** 生命值（0..100）。 */
  readonly health: number;
  readonly maxHealth: number;
  /** 当前是否处于加压舱室/室内（舱内不消耗氧气）。 */
  readonly inHabitat: boolean;
  readonly inWater: boolean;
  readonly onGround: boolean;
  readonly position: Vec3;
  /** 偏航角（0..360 度，正北=0/正东=90）。 */
  readonly yawDeg: number;
  /** v1.1: 环境伤害累计（如毒性大气/闪电，常见 0..100）。 */
  readonly damages?: number;
  readonly maxDamages?: number;
  readonly damagesType?: PcDamageType;
  /** v1.1: 伙伴外观皮肤索引（0..15）。 */
  readonly skinIndex?: number;
  /** v1.1: 是否正在自动回舱避险。 */
  readonly autoShelterActive?: boolean;
}

/** 行星改造指数与电网状态。 */
export interface PcTerraformingStats {
  /** 总体改造指数（Ti）。 */
  readonly ti: number;
  /** 当前改造阶段中文或原生标签（如 "荒芜地表" / "蓝天阶段" / "液态水" / "苔藓" 等）。 */
  readonly stageLabel: string;
  readonly oxygenPpt: number;
  readonly heatNk: number;
  readonly pressureNpa: number;
  readonly biomassG: number;
  /** 总发电量 (kW / Power)。 */
  readonly powerProduced: number;
  /** 总耗电量 (kW / Power)。 */
  readonly powerConsumed: number;
  /** 是否正处于全基地停电状态。 */
  readonly blackout: boolean;
  /** v1.1: 下一改造阶段标签。 */
  readonly nextStageLabel?: string | null;
  /** v1.1: 下一阶段完成度（0..100 或 0..1，按 Mod 端约定归一化）。 */
  readonly nextStageCompletion?: number | null;
  /** v1.1: 净化度指标（若该星球启用）。 */
  readonly purification?: number | null;
  /** v1.1: 磁稳指标（若该星球启用）。 */
  readonly magneticStabilization?: number | null;
}

export interface PcInventoryItem {
  readonly itemId: string;
  readonly displayName: string;
  readonly count: number;
}

export interface PcNearbyResource {
  readonly handle: string;
  readonly itemId: string;
  readonly displayName: string;
  readonly distance: number;
  readonly position: Vec3;
  readonly extractable: boolean;
}

export interface PcNearbyContainer {
  readonly handle: string;
  readonly label: string;
  readonly distance: number;
  readonly position: Vec3;
  readonly totalSlots: number;
  readonly usedSlots: number;
  readonly previewItems?: readonly PcInventoryItem[];
}

export interface PcNearbyPlayer {
  readonly name: string;
  readonly isHost: boolean;
  readonly isCompanion: boolean;
  readonly distance: number;
  readonly position: Vec3;
  readonly inHabitat: boolean;
}

export interface PcNearbyStructure {
  readonly handle: string;
  readonly groupId: string;
  readonly label: string;
  readonly distance: number;
  readonly position: Vec3;
}

/** Mod 定时或按需推送的完整世界感知快照。 */
export interface PcWorldSnapshot {
  readonly capturedAtMs: number;
  readonly saveName: string;
  readonly planetId: string;
  readonly isRainingMeteor: boolean;
  readonly dayTimeNormalized: number | null;
  readonly vitals: PcVitals;
  readonly terraforming: PcTerraformingStats;
  readonly backpackCapacity: number;
  readonly backpack: readonly PcInventoryItem[];
  readonly nearbyPlayers: readonly PcNearbyPlayer[];
  readonly nearbyResources: readonly PcNearbyResource[];
  readonly nearbyContainers: readonly PcNearbyContainer[];
  readonly nearbyStructures: readonly PcNearbyStructure[];
  /** v1.1: 当前天气/天象标签（如 "晴朗" / "沙尘暴" / "流星雨" / "酸雨"）。 */
  readonly weatherLabel?: string | null;
  /** v1.1: Mod 端当前正在执行的异步动作摘要。 */
  readonly activeAction?: PcActiveActionSummary | null;
}

// ---------------------------------------------------------------------------
// v1.1 Extended Method Result Types
// ---------------------------------------------------------------------------

/** 实时游戏目录/蓝图条目（`query_catalog`）。 */
export interface PcCatalogEntry {
  readonly id: string;
  readonly displayName: string;
  readonly kind?: string;
  readonly category?: string;
  readonly description?: string;
  readonly unlocked?: boolean;
  readonly allowedToBuild?: boolean;
  readonly craftableIn?: readonly string[];
  readonly recipe?: readonly PcInventoryItem[];
  readonly powerDelta?: number;
}

/** `query_catalog` 响应载荷。 */
export interface PcCatalogResult {
  readonly query: string;
  readonly entries: readonly PcCatalogEntry[];
  readonly source?: string;
}

/** `capture_vision` 响应载荷。 */
export interface PcVisionCaptureResult {
  readonly ok: boolean;
  readonly mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  readonly base64: string;
  readonly width?: number;
  readonly height?: number;
  readonly mode?: 'first_person' | 'third_person';
  readonly altText?: string;
  readonly capturedAtMs?: number;
}

/** `use_item` 动作类别。 */
export type PcUseAction = 'consume' | 'pet' | 'emote';

/** `build_structure` 载荷。 */
export interface PcBuildStructureParams {
  readonly itemId: string;
  readonly position?: Vec3;
  readonly yawDeg?: number;
  readonly snapToFoundation?: boolean;
}

// ---------------------------------------------------------------------------
// Wire Envelopes (Plugin <-> Unity BepInEx Bridge Mod)
// ---------------------------------------------------------------------------

export interface PcBridgeRequestEnvelope {
  readonly type: 'request';
  readonly id: string;
  readonly entityId: string;
  readonly method: PcBridgeMethod;
  readonly params: Record<string, Json>;
}

export interface PcBridgeResponseEnvelope {
  readonly type: 'response';
  readonly id: string;
  readonly ok: boolean;
  readonly data?: Json;
  readonly error?: {
    readonly code: string;
    readonly message: string;
  };
}

export interface PcBridgeEventEnvelope {
  readonly type: 'event';
  readonly event: PcBridgeEventName;
  readonly entityId?: string;
  readonly payload: Json;
}

export type PcBridgeWireMessage =
  | PcBridgeRequestEnvelope
  | PcBridgeResponseEnvelope
  | PcBridgeEventEnvelope;

/** Protocol v1.1 全部 15 个桥接方法。 */
export type PcBridgeMethod =
  | 'hello'
  | 'spawn_companion'
  | 'despawn_companion'
  | 'observe'
  | 'say'
  | 'move_to'
  | 'follow_player'
  | 'gather_resource'
  | 'transfer_storage'
  | 'craft_item'
  | 'build_structure'
  | 'use_item'
  | 'query_catalog'
  | 'capture_vision'
  | 'stop_action';

/** Protocol v1.1 全部 7 个服务端推送事件。 */
export type PcBridgeEventName =
  | 'snapshot'
  | 'chat'
  | 'vitals_alert'
  | 'action_progress'
  | 'action_done'
  | 'companion_died'
  | 'host_closing';

export interface PcIncomingChatPayload {
  readonly senderName: string;
  readonly isHost: boolean;
  readonly isCompanion?: boolean;
  readonly text: string;
  readonly sentAtMs: number;
}

export interface PcVitalsAlertPayload {
  readonly kind: string;
  readonly message: string;
  readonly autoShelter?: boolean;
}

export interface PcActionProgressPayload {
  readonly method: string;
  readonly actionId?: string;
  readonly status: string;
  readonly message: string;
  readonly progress?: string;
}

export interface PcActionDonePayload {
  readonly method: string;
  readonly actionId?: string;
  readonly ok: boolean;
  readonly reason?: string;
  readonly summary?: string;
  readonly pickedUp?: number;
  readonly itemId?: string;
  readonly built?: boolean;
}

export interface PcCompanionDiedPayload {
  readonly reason: string;
}

export interface PcHostClosingPayload {
  readonly reason: string;
}
