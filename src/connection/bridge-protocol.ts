/**
 * `@wisp/plugin-planetcrafter` <-> Unity BepInEx C# 桥接 Mod 协议定义（v1）。
 *
 * 所有通过本地 WebSocket 传输的 JSON 报文均使用本文件定义的类型契约，
 * 对应说明文档：`docs/bridge-protocol.md`。
 */

import type { Json } from '@wisp/plugin-api';

export const PC_BRIDGE_PROTOCOL_VERSION = 1 as const;

export const PC_DEFAULT_BRIDGE_HOST = '127.0.0.1';
export const PC_DEFAULT_BRIDGE_PORT = 29480;

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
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
  /** 偏航角（度或弧度由 Mod 统一，建议 0..360 度，正北=0/正东=90）。 */
  readonly yawDeg: number;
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
  | 'stop_action';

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
  readonly text: string;
  readonly sentAtMs: number;
}
