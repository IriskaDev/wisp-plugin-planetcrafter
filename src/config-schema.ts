/**
 * `@wisp/plugin-planetcrafter` 插件配置与实体级配置（受限 JSON Schema 与解析逻辑）。
 *
 * 严格遵循 `@wisp/plugin-api` `compileSchema` 受限子集（绝不使用 `pattern`）。
 */

import type { JsonSchema } from '@wisp/plugin-api';
import type { PcSurvivalMode } from './connection/bridge-protocol.js';
import type { PcBridgeTransportFactory } from './connection/bridge-session.js';

export const DEFAULT_PC_VIEW_DISTANCE = 64;
export const DEFAULT_PC_SPEECH_MIN_INTERVAL_MS = 2000;
export const DEFAULT_PC_ACTION_TIMEOUT_MS = 30000;
export const DEFAULT_PC_BRIDGE_HEARTBEAT_MS = 2000;
export const DEFAULT_PC_LOW_OXYGEN_THRESHOLD = 35;
export const DEFAULT_PC_LOW_THIRST_THRESHOLD = 30;
export const DEFAULT_PC_LOW_HEALTH_THRESHOLD = 35;
export const DEFAULT_PC_ENV_DAMAGE_THRESHOLD = 40;
export const DEFAULT_PC_VISION_ENABLED = true;
export const DEFAULT_PC_SURVIVAL_MODE: PcSurvivalMode = 'assisted';
export const DEFAULT_PC_BUILD_GUARDRAIL_STRICT = true;
export const DEFAULT_PC_DEFAULT_SKIN_INDEX = 0;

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
  /** 是否挂载多模态视觉拍照工具 `pc_vision_look`（默认 true）。 */
  readonly visionEnabled?: boolean;
  /** 默认生存模式：`assisted`（协助/自动避险且死亡不强制掉线）或 `realistic`（拟真/死亡解绑）。 */
  readonly survivalMode?: PcSurvivalMode;
  /** 是否启用严格建造安全护栏（默认 true，禁止房屋/居住舱壳体）。 */
  readonly buildGuardrailStrict?: boolean;
  /** 默认宇航员皮肤索引（0–15，默认 0）。 */
  readonly defaultSkinIndex?: number;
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
  readonly visionEnabled: boolean;
  readonly survivalMode: PcSurvivalMode;
  readonly buildGuardrailStrict: boolean;
  readonly defaultSkinIndex: number;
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
    visionEnabled: {
      type: 'boolean',
      default: DEFAULT_PC_VISION_ENABLED,
      description: '是否启用游戏内视觉抓拍工具 pc_vision_look',
    },
    survivalMode: {
      type: 'string',
      enum: ['assisted', 'realistic'],
      default: DEFAULT_PC_SURVIVAL_MODE,
      description: '生存模式：assisted（协助/保留会话）或 realistic（拟真/死亡解绑）',
    },
    buildGuardrailStrict: {
      type: 'boolean',
      default: DEFAULT_PC_BUILD_GUARDRAIL_STRICT,
      description: '是否强制拦截居住舱/房屋壳体等非白名单建造请求',
    },
    defaultSkinIndex: {
      type: 'integer',
      minimum: 0,
      maximum: 15,
      default: DEFAULT_PC_DEFAULT_SKIN_INDEX,
      description: '默认宇航员外观皮肤索引（0–15）',
    },
  },
  additionalProperties: false,
};

/** 实体级游玩配置静态 Schema（供桌面端按伙伴配置外观与生存模式）。 */
export const PC_ENTITY_CONFIG_SCHEMA: JsonSchema = {
  type: 'object',
  title: 'Planet Crafter 伙伴个体配置',
  properties: {
    skinIndex: {
      type: 'integer',
      minimum: 0,
      maximum: 15,
      description: '宇航员外观皮肤索引（0–15，省略则沿用插件默认值）',
    },
    survivalMode: {
      type: 'string',
      enum: ['assisted', 'realistic'],
      description: '个体生存模式（assisted 协助避险 / realistic 拟真死亡解绑）',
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

export function resolvePcSurvivalMode(
  val: unknown,
  fallback: PcSurvivalMode = DEFAULT_PC_SURVIVAL_MODE,
): PcSurvivalMode {
  return val === 'realistic' || val === 'assisted' ? val : fallback;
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
    visionEnabled: typeof cfg.visionEnabled === 'boolean' ? cfg.visionEnabled : DEFAULT_PC_VISION_ENABLED,
    survivalMode: resolvePcSurvivalMode(cfg.survivalMode, DEFAULT_PC_SURVIVAL_MODE),
    buildGuardrailStrict:
      typeof cfg.buildGuardrailStrict === 'boolean'
        ? cfg.buildGuardrailStrict
        : DEFAULT_PC_BUILD_GUARDRAIL_STRICT,
    defaultSkinIndex: clampInt(cfg.defaultSkinIndex, DEFAULT_PC_DEFAULT_SKIN_INDEX, 0, 15),
    ...(cfg.transportFactory !== undefined ? { transportFactory: cfg.transportFactory } : {}),
    now: typeof cfg.now === 'function' ? cfg.now : () => Date.now(),
    ...(cfg.onIsolatedError !== undefined ? { onIsolatedError: cfg.onIsolatedError } : {}),
  };
}
