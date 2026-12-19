/**
 * Planet Crafter 实体级核心工具集（11 个核心 `pc_*` 工具 + 1 个条件 `pc_vision_look` 视觉工具 + `pc-world-view` 动态上下文）。
 *
 * 约定：
 *   - 所有工具缺省仅对 `loops: ['main']` 可见；
 *   - 所有工具入参 Schema 严格符合 `@wisp/plugin-api` `compileSchema()` 受限子集；
 *   - `pc_build` 仅允许户外地基与基础户外设施/发电/储物，严禁建房/居住舱壳体；
 *   - 不提供任何拆除/拆解（deconstruct）工具；
 *   - `pc_move` / `pc_gather` 为非阻塞异步派发，纯观察/定时触发且未设 `continueTurn: true` 时自动 `concludeTurn({ silent: true })`。
 */

import {
  defineTool,
  type EntityScope,
  type Json,
  type ToolDefinition,
  type ToolExecContext,
} from '@wisp/plugin-api';
import type { PcCharacterRuntime } from './runtime/character-runtime.js';

/**
 * 兼容不同版本的 `@wisp/plugin-api`：新版内核在 `ToolExecContext` 上提供
 * 可选 `attachImages()` 供多模态工具附带临时图像；旧版缺失时优雅降级。
 */
interface PcToolImageAttachment {
  readonly type: 'image';
  readonly mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  readonly base64: string;
  readonly altText?: string;
}

interface PcImageCapableExec {
  readonly attachImages?: (images: readonly PcToolImageAttachment[]) => void;
}

function attachToolImageIfSupported(exec: ToolExecContext, image: PcToolImageAttachment): boolean {
  const candidate = exec as unknown as PcImageCapableExec;
  if (typeof candidate.attachImages !== 'function') {
    return false;
  }
  candidate.attachImages([image]);
  return true;
}

/** 11 个核心 `pc_*` 工具名称清单（顺序稳定）。 */
export const PC_CORE_TOOL_NAMES = [
  'pc_observe',
  'pc_say',
  'pc_move',
  'pc_gather',
  'pc_storage',
  'pc_craft',
  'pc_build',
  'pc_use',
  'pc_note',
  'pc_stop',
  'pc_status',
] as const;

/** 条件视觉工具名称清单（`config.visionEnabled !== false` 时挂载）。 */
export const PC_VISION_TOOL_NAMES = ['pc_vision_look'] as const;

/** 全部 12 个 `pc_*` 工具名称清单（11 核心 + 1 视觉）。 */
export const PC_TOOL_NAMES = [
  ...PC_CORE_TOOL_NAMES,
  ...PC_VISION_TOOL_NAMES,
] as const;

export type PcCoreToolName = (typeof PC_CORE_TOOL_NAMES)[number];
export type PcVisionToolName = (typeof PC_VISION_TOOL_NAMES)[number];
export type PcToolName = (typeof PC_TOOL_NAMES)[number];

export const PC_WORLD_VIEW_CONTEXT_NAME = 'pc-world-view';

function asObj(raw: Json): Record<string, Json> {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, Json>)
    : {};
}

function maybeConcludeSilentAutoTurn(
  exec: Partial<ToolExecContext> | undefined,
  args: Record<string, Json>,
  result: Record<string, Json>,
): void {
  if (args['continueTurn'] === true) return;
  if (result['ok'] !== true || result['status'] !== 'running') return;
  const trig = exec?.trigger;
  if (trig?.allowSilence !== true) return;
  if (trig.sourceKind !== 'observation' && trig.sourceKind !== 'schedule') return;
  const absorbed = exec?.absorbedTriggers ?? [];
  if (
    absorbed.some(
      (t) => t.sourceKind === 'ui-user' || t.sourceKind === 'external' || t.sourceKind === 'peer',
    )
  ) {
    return;
  }
  exec?.concludeTurn?.({ silent: true });
}

export interface CreatePcToolsOptions {
  readonly visionEnabled?: boolean;
}

export function createPcTools(
  runtime: PcCharacterRuntime,
  options: CreatePcToolsOptions = {},
): readonly ToolDefinition<Json, Json>[] {
  const visionEnabled = options.visionEnabled !== false;

  const pcObserve = defineTool<Json, Json>({
    name: 'pc_observe',
    description: '刷新并读取当前 Planet Crafter 世界的最新感知快照（四维体征、氧气、环境伤害、电网、Ti 与附近矿物/储物箱/设施）',
    mode: 'read',
    loops: ['main'],
    parameters: {
      type: 'object',
      properties: {
        radius: {
          type: 'integer',
          minimum: 8,
          maximum: 256,
          description: '可选扫描半径（米）',
        },
      },
      additionalProperties: false,
    },
    async execute(args) {
      const a = asObj(args);
      const radius =
        typeof a['radius'] === 'number' && Number.isFinite(a['radius'])
          ? Math.floor(a['radius'])
          : undefined;
      return await runtime.observe(radius);
    },
  });

  const pcSay = defineTool<Json, Json>({
    name: 'pc_say',
    description: '在 Planet Crafter 游戏内公屏/气泡框向主人与同伴发言（默认调用后结束本轮，除非 continueTurn=true）',
    mode: 'write',
    loops: ['main'],
    parameters: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          minLength: 1,
          maxLength: 240,
          description: '发送给游戏内角色的自然中文发言内容',
        },
        continueTurn: {
          type: 'boolean',
          description: '发言后是否还需在本回合继续调用其他工具（默认 false）',
        },
      },
      required: ['text'],
      additionalProperties: false,
    },
    async execute(args, exec) {
      const a = asObj(args);
      const text = typeof a['text'] === 'string' ? a['text'] : '';
      const continueTurn = a['continueTurn'] === true;
      const res = await runtime.say(text);
      if (res['ok'] === true && typeof res['text'] === 'string') {
        exec.recordExternalSpeech({ channel: 'planetcrafter', text: res['text'] });
        if (!continueTurn) {
          exec.concludeTurn();
        }
      }
      return res;
    },
  });

  const pcMove = defineTool<Json, Json>({
    name: 'pc_move',
    description: '控制角色移动到指定三维坐标（非阻塞异步派发），或跟随主机/指定玩家同行。异步任务结束后会通过 action_done 自动唤醒，无需轮询。',
    mode: 'write',
    loops: ['main'],
    parameters: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['goto', 'follow'],
          description: '行动模式：goto 前往坐标，follow 持续跟随玩家',
        },
        position: {
          type: 'object',
          properties: {
            x: { type: 'number' },
            y: { type: 'number' },
            z: { type: 'number' },
          },
          required: ['x', 'y', 'z'],
          additionalProperties: false,
          description: '目标坐标（mode="goto" 时必填）',
        },
        playerName: {
          type: 'string',
          minLength: 1,
          maxLength: 32,
          description: '目标玩家名（mode="follow" 可选，省略则跟随主机）',
        },
        followDistance: {
          type: 'number',
          minimum: 1,
          maximum: 20,
          description: '跟随保持距离（米，默认 4）',
        },
        continueTurn: {
          type: 'boolean',
          description: '异步派发后是否继续在本轮执行其他工具（默认 false）',
        },
      },
      required: ['mode'],
      additionalProperties: false,
    },
    async execute(args, exec) {
      const a = asObj(args);
      const mode = a['mode'] === 'follow' ? 'follow' : 'goto';
      const rawPos = asObj(a['position'] ?? null);
      const pos =
        typeof rawPos['x'] === 'number' &&
        typeof rawPos['y'] === 'number' &&
        typeof rawPos['z'] === 'number'
          ? { x: rawPos['x'], y: rawPos['y'], z: rawPos['z'] }
          : undefined;
      const playerName = typeof a['playerName'] === 'string' ? a['playerName'] : undefined;
      const followDistance =
        typeof a['followDistance'] === 'number' ? a['followDistance'] : undefined;
      const res = await runtime.move({
        mode,
        ...(pos !== undefined ? { position: pos } : {}),
        ...(playerName !== undefined ? { playerName } : {}),
        ...(followDistance !== undefined ? { followDistance } : {}),
      });
      maybeConcludeSilentAutoTurn(exec, a, res);
      return res;
    },
  });

  const pcGather = defineTool<Json, Json>({
    name: 'pc_gather',
    description: '在附近搜寻并拾取/采集指定类型的矿物或地面资源（非阻塞异步派发，支持中英文别名如 铁/Iron、钴/Cobalt、冰/Ice）。任务完成后通过 action_done 自动通知。',
    mode: 'write',
    loops: ['main'],
    parameters: {
      type: 'object',
      properties: {
        itemId: {
          type: 'string',
          minLength: 1,
          maxLength: 64,
          description: '目标资源 ID 或中文别名，如 铁/Iron、钴/Cobalt、硅/Silicon、镁/Magnesium、钛/Titanium、冰/Ice',
        },
        count: {
          type: 'integer',
          minimum: 1,
          maximum: 32,
          description: '目标采集数量（默认 4）',
        },
        maxDistance: {
          type: 'integer',
          minimum: 4,
          maximum: 256,
          description: '最大搜寻半径（米，默认沿用配置视距）',
        },
        continueTurn: {
          type: 'boolean',
          description: '异步派发后是否继续在本轮执行其他工具（默认 false）',
        },
      },
      required: ['itemId'],
      additionalProperties: false,
    },
    async execute(args, exec) {
      const a = asObj(args);
      const itemId = typeof a['itemId'] === 'string' ? a['itemId'] : '';
      const count = typeof a['count'] === 'number' ? Math.floor(a['count']) : undefined;
      const maxDistance =
        typeof a['maxDistance'] === 'number' ? Math.floor(a['maxDistance']) : undefined;
      const res = await runtime.gather({
        itemId,
        ...(count !== undefined ? { count } : {}),
        ...(maxDistance !== undefined ? { maxDistance } : {}),
      });
      maybeConcludeSilentAutoTurn(exec, a, res);
      return res;
    },
  });

  const pcStorage = defineTool<Json, Json>({
    name: 'pc_storage',
    description: '查看、存入或取出附近储物箱/储物柜的物资',
    mode: 'write',
    loops: ['main'],
    parameters: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['inspect', 'store', 'fetch'],
          description: 'inspect 查看箱内清单，store 存物入箱，fetch 从箱取物',
        },
        containerHandle: {
          type: 'string',
          minLength: 1,
          maxLength: 64,
          description: '可选目标容器句柄（省略则操作最近可用箱子）',
        },
        itemId: {
          type: 'string',
          minLength: 1,
          maxLength: 64,
          description: '物品 ID 或中文名（store 留空可批量存入多余矿物）',
        },
        count: {
          type: 'integer',
          minimum: 1,
          maximum: 64,
          description: '操作数量',
        },
      },
      required: ['mode'],
      additionalProperties: false,
    },
    async execute(args) {
      const a = asObj(args);
      const modeRaw = a['mode'];
      const mode = modeRaw === 'store' || modeRaw === 'fetch' ? modeRaw : 'inspect';
      const containerHandle =
        typeof a['containerHandle'] === 'string' ? a['containerHandle'] : undefined;
      const itemId = typeof a['itemId'] === 'string' ? a['itemId'] : undefined;
      const count = typeof a['count'] === 'number' ? Math.floor(a['count']) : undefined;
      return await runtime.storage({
        mode,
        ...(containerHandle !== undefined ? { containerHandle } : {}),
        ...(itemId !== undefined ? { itemId } : {}),
        ...(count !== undefined ? { count } : {}),
      });
    },
  });

  const pcCraft = defineTool<Json, Json>({
    name: 'pc_craft',
    description: '使用背包或附近工作台合成指定物品/补给（如氧气瓶/水瓶/基础装备）',
    mode: 'write',
    loops: ['main'],
    parameters: {
      type: 'object',
      properties: {
        itemId: {
          type: 'string',
          minLength: 1,
          maxLength: 64,
          description: '目标物品配方 ID 或中文别名',
        },
        count: {
          type: 'integer',
          minimum: 1,
          maximum: 16,
          description: '制作数量（默认 1）',
        },
      },
      required: ['itemId'],
      additionalProperties: false,
    },
    async execute(args) {
      const a = asObj(args);
      const itemId = typeof a['itemId'] === 'string' ? a['itemId'] : '';
      const count = typeof a['count'] === 'number' ? Math.floor(a['count']) : undefined;
      return await runtime.craft({
        itemId,
        ...(count !== undefined ? { count } : {}),
      });
    },
  });

  const pcBuild = defineTool<Json, Json>({
    name: 'pc_build',
    description:
      '仅用于放置户外地基/平台/楼梯与基础户外设施、发电、储物或机器（如地基 FoundationGrid、风力发电机 WindTurbine1、太阳能 SolarPanel1、储物箱 Container1、钻机 Drill0、加热器 Heater1、造氧管 Vegetube1、合成站 CraftStation1、信标 Beacon1、集水器 WaterCollector1、矿机 OreExtractor1、灯 Light1）。严格禁止建造房屋/居住舱/墙/门/窗/屋顶/穹顶/走廊/梯子；不提供拆除功能。',
    mode: 'write',
    loops: ['main'],
    parameters: {
      type: 'object',
      properties: {
        itemId: {
          type: 'string',
          minLength: 1,
          maxLength: 64,
          description: '允许建造的户外地基或基础户外设施 ID / 中文别名（严禁居住舱与房屋壳体）',
        },
        position: {
          type: 'object',
          properties: {
            x: { type: 'number' },
            y: { type: 'number' },
            z: { type: 'number' },
          },
          required: ['x', 'y', 'z'],
          additionalProperties: false,
          description: '可选放置坐标（省略则放在角色前方合适位置）',
        },
        yawDeg: {
          type: 'number',
          minimum: -360,
          maximum: 360,
          description: '可选朝向偏航角（度）',
        },
        snapToFoundation: {
          type: 'boolean',
          description: '是否尝试吸附附近地基网格（默认 true）',
        },
      },
      required: ['itemId'],
      additionalProperties: false,
    },
    async execute(args) {
      const a = asObj(args);
      const itemId = typeof a['itemId'] === 'string' ? a['itemId'] : '';
      const rawPos = asObj(a['position'] ?? null);
      const pos =
        typeof rawPos['x'] === 'number' &&
        typeof rawPos['y'] === 'number' &&
        typeof rawPos['z'] === 'number'
          ? { x: rawPos['x'], y: rawPos['y'], z: rawPos['z'] }
          : undefined;
      const yawDeg = typeof a['yawDeg'] === 'number' ? a['yawDeg'] : undefined;
      const snapToFoundation =
        typeof a['snapToFoundation'] === 'boolean' ? a['snapToFoundation'] : undefined;
      return await runtime.build({
        itemId,
        ...(pos !== undefined ? { position: pos } : {}),
        ...(yawDeg !== undefined ? { yawDeg } : {}),
        ...(snapToFoundation !== undefined ? { snapToFoundation } : {}),
      });
    },
  });

  const pcUse = defineTool<Json, Json>({
    name: 'pc_use',
    description: '使用随身补给品（consume：水瓶/氧气瓶/太空食品）、抚摸宠物（pet）或播放角色动作表情（emote）',
    mode: 'write',
    loops: ['main'],
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['consume', 'pet', 'emote'],
          description: '动作类别：consume 消耗补给，pet 抚摸宠物，emote 播放动作表情',
        },
        itemId: {
          type: 'string',
          minLength: 1,
          maxLength: 64,
          description: '补给品 ID 或中文名（consume 时必填，如 水瓶/WaterBottle1、氧气瓶/OxygenCapsule1、太空食品/Astrofood）',
        },
        emoteIndex: {
          type: 'integer',
          minimum: 0,
          maximum: 32,
          description: '表情动作编号（emote 时可选）',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    async execute(args) {
      const a = asObj(args);
      const rawAction = a['action'];
      const action = rawAction === 'pet' || rawAction === 'emote' ? rawAction : 'consume';
      const itemId = typeof a['itemId'] === 'string' ? a['itemId'] : undefined;
      const emoteIndex =
        typeof a['emoteIndex'] === 'number' && Number.isFinite(a['emoteIndex'])
          ? Math.floor(a['emoteIndex'])
          : undefined;
      return await runtime.use({
        action,
        ...(itemId !== undefined ? { itemId } : {}),
        ...(emoteIndex !== undefined ? { emoteIndex } : {}),
      });
    },
  });

  const pcNote = defineTool<Json, Json>({
    name: 'pc_note',
    description: '保存、查询或删除当前 Planet Crafter 存档的世界地标/矿点/储物箱笔记（持久化在 Play 服务中）',
    mode: 'write',
    loops: ['main'],
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['upsert', 'query', 'remove'],
          description: 'upsert 新增/更新笔记，query 查询笔记，remove 删除笔记',
        },
        key: {
          type: 'string',
          minLength: 1,
          maxLength: 64,
          description: '分层键名（如 ore/iridium-east 或 base/storage-iron），upsert/remove 必填',
        },
        value: {
          type: 'string',
          minLength: 1,
          maxLength: 240,
          description: '笔记内容（upsert 必填，建议含坐标/方向/特征）',
        },
        pinned: {
          type: 'boolean',
          description: '是否置顶该条笔记（upsert 可选）',
        },
        tags: {
          type: 'array',
          items: { type: 'string', minLength: 1, maxLength: 32 },
          description: '标签列表（upsert 可选，如 ["ore","iridium"]）',
        },
        prefix: {
          type: 'string',
          minLength: 1,
          maxLength: 64,
          description: '按前缀筛选（query 可选）',
        },
        tag: {
          type: 'string',
          minLength: 1,
          maxLength: 32,
          description: '按标签筛选（query 可选）',
        },
        query: {
          type: 'string',
          minLength: 1,
          maxLength: 64,
          description: '按关键词筛选（query 可选）',
        },
        pinnedOnly: {
          type: 'boolean',
          description: '仅返回置顶笔记（query 可选）',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 50,
          description: '最大返回条数（query 可选）',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    async execute(args) {
      const a = asObj(args);
      const rawAction = a['action'];
      const action = rawAction === 'upsert' || rawAction === 'remove' ? rawAction : 'query';
      const tagsRaw = a['tags'];
      const tags = Array.isArray(tagsRaw)
        ? tagsRaw.filter((t): t is string => typeof t === 'string' && t.trim() !== '')
        : undefined;
      return await runtime.note({
        action,
        ...(typeof a['key'] === 'string' ? { key: a['key'] } : {}),
        ...(typeof a['value'] === 'string' ? { value: a['value'] } : {}),
        ...(typeof a['pinned'] === 'boolean' ? { pinned: a['pinned'] } : {}),
        ...(tags !== undefined ? { tags } : {}),
        ...(typeof a['prefix'] === 'string' ? { prefix: a['prefix'] } : {}),
        ...(typeof a['tag'] === 'string' ? { tag: a['tag'] } : {}),
        ...(typeof a['query'] === 'string' ? { query: a['query'] } : {}),
        ...(typeof a['pinnedOnly'] === 'boolean' ? { pinnedOnly: a['pinnedOnly'] } : {}),
        ...(typeof a['limit'] === 'number' && Number.isFinite(a['limit'])
          ? { limit: Math.floor(a['limit']) }
          : {}),
      });
    },
  });

  const pcStop = defineTool<Json, Json>({
    name: 'pc_stop',
    description: '立即停止当前正在进行的移动、跟随或采集任务',
    mode: 'write',
    loops: ['main'],
    parameters: {
      type: 'object',
      properties: {
        reason: {
          type: 'string',
          maxLength: 64,
          description: '可选停止原因',
        },
      },
      additionalProperties: false,
    },
    async execute(args) {
      const a = asObj(args);
      const reason = typeof a['reason'] === 'string' ? a['reason'] : 'manual_stop';
      return await runtime.stopAction(reason);
    },
  });

  const pcStatus = defineTool<Json, Json>({
    name: 'pc_status',
    description: '查询当前桥接连接、生存模式与角色四维体征/活跃行动的简要状态',
    mode: 'read',
    loops: ['main'],
    parameters: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    async execute() {
      return runtime.status();
    },
  });

  const tools: ToolDefinition<Json, Json>[] = [
    pcObserve,
    pcSay,
    pcMove,
    pcGather,
    pcStorage,
    pcCraft,
    pcBuild,
    pcUse,
    pcNote,
    pcStop,
    pcStatus,
  ];

  if (visionEnabled) {
    const pcVisionLook = defineTool<Json, Json>({
      name: 'pc_vision_look',
      description: '抓拍当前宇航员的第一或第三人称游戏画面（以临时图片附件供本步视觉理解）',
      mode: 'read',
      loops: ['main'],
      parameters: {
        type: 'object',
        properties: {
          mode: {
            type: 'string',
            enum: ['first_person', 'third_person'],
            description: '视角模式（默认 first_person）',
          },
          width: {
            type: 'integer',
            minimum: 160,
            maximum: 1280,
            description: '可选画面宽度（像素）',
          },
          height: {
            type: 'integer',
            minimum: 120,
            maximum: 720,
            description: '可选画面高度（像素）',
          },
          yawOffsetDeg: {
            type: 'number',
            minimum: -180,
            maximum: 180,
            description: '可选水平视角偏移（度）',
          },
          pitchDeg: {
            type: 'number',
            minimum: -80,
            maximum: 80,
            description: '可选俯仰角（度）',
          },
        },
        additionalProperties: false,
      },
      async execute(args, exec) {
        const a = asObj(args);
        const mode = a['mode'] === 'third_person' ? 'third_person' : 'first_person';
        const res = await runtime.captureVision({
          mode,
          ...(typeof a['width'] === 'number' && Number.isFinite(a['width'])
            ? { width: Math.floor(a['width']) }
            : {}),
          ...(typeof a['height'] === 'number' && Number.isFinite(a['height'])
            ? { height: Math.floor(a['height']) }
            : {}),
          ...(typeof a['yawOffsetDeg'] === 'number' && Number.isFinite(a['yawOffsetDeg'])
            ? { yawOffsetDeg: a['yawOffsetDeg'] }
            : {}),
          ...(typeof a['pitchDeg'] === 'number' && Number.isFinite(a['pitchDeg'])
            ? { pitchDeg: a['pitchDeg'] }
            : {}),
        });
        if (!res.ok) {
          return {
            ok: false,
            reason: res.reason,
            message: res.message,
          };
        }
        const attached = attachToolImageIfSupported(exec, {
          type: 'image',
          mimeType: res.mimeType,
          base64: res.base64,
          ...(res.altText !== undefined ? { altText: res.altText } : {}),
        });
        return {
          ok: true,
          attached,
          mimeType: res.mimeType,
          mode: res.mode ?? mode,
          ...(res.width !== undefined ? { width: res.width } : {}),
          ...(res.height !== undefined ? { height: res.height } : {}),
          ...(res.altText !== undefined ? { altText: res.altText } : {}),
        };
      },
    });
    tools.push(pcVisionLook);
  }

  return tools;
}

export function registerPcEntityTools(
  scope: EntityScope,
  runtime: PcCharacterRuntime,
  options: CreatePcToolsOptions = {},
): () => void {
  const disposers: (() => void)[] = [];

  for (const tool of createPcTools(runtime, options)) {
    disposers.push(scope.ctx.tools.register(tool));
  }

  disposers.push(
    scope.ctx.prompts.context({
      name: PC_WORLD_VIEW_CONTEXT_NAME,
      order: 50,
      loops: ['main'],
      stepRefresh: 'turn-start-only',
      render: async () => {
        if (!runtime.isLive) return null;
        return `${runtime.renderWorldView()}\n- 发言渠道提醒：游戏内回应主人或同伴请调用 pc_say，桌面私聊请调用 ui_say。`;
      },
    }),
  );

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    for (let i = disposers.length - 1; i >= 0; i -= 1) {
      const fn = disposers[i];
      if (fn !== undefined) {
        try {
          fn();
        } catch {
          /* ignore */
        }
      }
    }
  };
}
