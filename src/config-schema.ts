/**
 * `@wisp/plugin-planetcrafter` 插件配置（受限 JSON Schema 与解析逻辑）。
 *
 * 严格遵循 `@wisp/plugin-api` `compileSchema` 受限子集。
 */

import type { JsonSchema } from '@wisp/plugin-api';
import type { PcBridgeTransportFactory } from './connection/bridge-session.js';

export const DEFAULT_PC_VIEW_DISTANCE = 64;
export const DEFAULT_PC_SPEECH_MIN_INTERVAL_MS = 2000;
export const DEFAULT_PC_ACTION_TIMEOUT_MS = 30000;
export const DEFAULT_PC_BRIDGE_HEARTBEAT_MS = 2000;
export const DEFAULT_PC_LOW_OXYGEN_THRESHOLD = 35;
export const DEFAULT_PC_LOW_THIRST_THRESHOLD = 30;
export const DEFAULT_PC_LOW_HEALTH_THRESHOLD = 35;

/** 可序列化的插件 JSON 配置项（与 `dist/config-schema.json` 一一对应）。 */
export interface PcPluginJsonConfig {
  /** 默认感知视野半径（米，8–256，默认 64）。 */
  readonly defaultViewDistance?: number;
  /** 单实体在游戏聊天框发言最小间隔（毫秒，0–60000，默认 2000）。 */
  readonly speechMinIntervalMs?: number;
  /** 单次移动/采集/存取请求超时上限（毫秒，1000–300000，默认 30000）。 */
  readonly actionTimeoutMs?: number;
  /** BepInEx 桥接心跳间隔（毫秒，500–30000，默认 2000）。 */
  readonly bridgeHeartbeatMs?: number;
  /** 舱外低氧预警阈值（5–80，默认 35）。 */
  readonly lowOxygenThreshold?: number;
  /** 低水分/口渴预警阈值（5–80，默认 30）。 */
  readonly lowThirstThreshold?: number;
  /** 低血量预警阈值（5–80，默认 35）。 */
  readonly lowHealthThreshold?: number;
  /** 可选自主活动半径围栏（米，0 表示不限制，0–1000，默认 0）。 */
  readonly autonomyRadiusMeters?: number;
}

/** 运行时完整配置（支持测试或自定义宿主注入 `transportFactory`）。 */
export interface PcPluginConfig extends PcPluginJsonConfig {
  readonly transportFactory?: PcBridgeTransportFactory;
  readonly now?: () => number;
  readonly onIsolatedError?: (entityId: string, err: unknown, context: string) => void;
}

export interface ResolvedPcPluginConfig {
  readonly defaultViewDistance: number;
  readonly speechMinIntervalMs: number;
  readonly actionTimeoutMs: number;
  readonly bridgeHeartbeatMs: number;
  readonly lowOxygenThreshold: number;
  readonly lowThirstThreshold: number;
  readonly lowHealthThreshold: number;
  readonly autonomyRadiusMeters: number;
  readonly transportFactory?: PcBridgeTransportFactory;
  readonly now: () => number;
  readonly onIsolatedError?: (entityId: string, err: unknown, context: string) => void;
}

export const PC_PLUGIN_CONFIG_SCHEMA: JsonSchema = {
  type: 'object',
  title: 'Planet Crafter 插件配置',
  properties: {
    defaultViewDistance: {
      type: 'integer',
      minimum: 8,
      maximum: 256,
      default: DEFAULT_PC_VIEW_DISTANCE,
      description: '默认周边矿物、箱子与建筑感知半径（米）',
    },
    speechMinIntervalMs: {
      type: 'integer',
      minimum: 0,
      maximum: 60000,
      default: DEFAULT_PC_SPEECH_MIN_INTERVAL_MS,
      description: '游戏内聊天消息最小发送间隔（毫秒）',
    },
    actionTimeoutMs: {
      type: 'integer',
      minimum: 1000,
      maximum: 300000,
      default: DEFAULT_PC_ACTION_TIMEOUT_MS,
      description: '单次游戏操作请求超时上限（毫秒）',
    },
    bridgeHeartbeatMs: {
      type: 'integer',
      minimum: 500,
      maximum: 30000,
      default: DEFAULT_PC_BRIDGE_HEARTBEAT_MS,
      description: '本地 BepInEx 桥接健康检查间隔（毫秒）',
    },
    lowOxygenThreshold: {
      type: 'integer',
      minimum: 5,
      maximum: 80,
      default: DEFAULT_PC_LOW_OXYGEN_THRESHOLD,
      description: '舱外低氧气预警阈值',
    },
    lowThirstThreshold: {
      type: 'integer',
      minimum: 5,
      maximum: 80,
      default: DEFAULT_PC_LOW_THIRST_THRESHOLD,
      description: '低水分预警阈值',
    },
    lowHealthThreshold: {
      type: 'integer',
      minimum: 5,
      maximum: 80,
      default: DEFAULT_PC_LOW_HEALTH_THRESHOLD,
      description: '低生命值预警阈值',
    },
    autonomyRadiusMeters: {
      type: 'integer',
      minimum: 0,
      maximum: 1000,
      default: 0,
      description: '自主活动半径围栏（米，0 表示不限制）',
    },
  },
  additionalProperties: false,
};

export const configSchema = PC_PLUGIN_CONFIG_SCHEMA;

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  const n = Math.floor(val);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

export function resolvePcPluginConfig(raw?: PcPluginConfig): ResolvedPcPluginConfig {
  const cfg = raw ?? {};
  return {
    defaultViewDistance: clampInt(cfg.defaultViewDistance, DEFAULT_PC_VIEW_DISTANCE, 8, 256),
    speechMinIntervalMs: clampInt(cfg.speechMinIntervalMs, DEFAULT_PC_SPEECH_MIN_INTERVAL_MS, 0, 60000),
    actionTimeoutMs: clampInt(cfg.actionTimeoutMs, DEFAULT_PC_ACTION_TIMEOUT_MS, 1000, 300000),
    bridgeHeartbeatMs: clampInt(cfg.bridgeHeartbeatMs, DEFAULT_PC_BRIDGE_HEARTBEAT_MS, 500, 30000),
    lowOxygenThreshold: clampInt(cfg.lowOxygenThreshold, DEFAULT_PC_LOW_OXYGEN_THRESHOLD, 5, 80),
    lowThirstThreshold: clampInt(cfg.lowThirstThreshold, DEFAULT_PC_LOW_THIRST_THRESHOLD, 5, 80),
    lowHealthThreshold: clampInt(cfg.lowHealthThreshold, DEFAULT_PC_LOW_HEALTH_THRESHOLD, 5, 80),
    autonomyRadiusMeters: clampInt(cfg.autonomyRadiusMeters, 0, 0, 1000),
    ...(cfg.transportFactory !== undefined ? { transportFactory: cfg.transportFactory } : {}),
    now: typeof cfg.now === 'function' ? cfg.now : () => Date.now(),
    ...(cfg.onIsolatedError !== undefined ? { onIsolatedError: cfg.onIsolatedError } : {}),
  };
}
