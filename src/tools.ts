/**
 * Planet Crafter 实体级核心工具集（8 个 `pc_*` 工具 + `pc-world-view` 动态上下文）。
 */

import {
  defineTool,
  type EntityScope,
  type Json,
  type ToolDefinition,
} from '@wisp/plugin-api';
import type { PcCharacterRuntime } from './runtime/character-runtime.js';

export const PC_TOOL_NAMES = [
  'pc_observe',
  'pc_say',
  'pc_move',
  'pc_gather',
  'pc_storage',
  'pc_craft',
  'pc_stop',
  'pc_status',
] as const;

export type PcToolName = (typeof PC_TOOL_NAMES)[number];

export const PC_WORLD_VIEW_CONTEXT_NAME = 'pc-world-view';

function asObj(raw: Json): Record<string, Json> {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, Json>)
    : {};
}

export function createPcTools(runtime: PcCharacterRuntime): readonly ToolDefinition<Json, Json>[] {
  const pcObserve = defineTool<Json, Json>({
    name: 'pc_observe',
    description: '刷新并读取当前 Planet Crafter 世界的最新感知快照（体征、氧气、电网、Ti 与附近矿物/储物箱）',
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
    description: '在 Planet Crafter 游戏内公屏/气泡框向主人与同伴发言（默调用后结束本轮，除非 continueTurn=true）',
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
    description: '控制角色移动到指定三维坐标，或跟随主机/指定玩家同行',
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
      },
      required: ['mode'],
      additionalProperties: false,
    },
    async execute(args) {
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
      return await runtime.move({
        mode,
        ...(pos !== undefined ? { position: pos } : {}),
        ...(playerName !== undefined ? { playerName } : {}),
        ...(followDistance !== undefined ? { followDistance } : {}),
      });
    },
  });

  const pcGather = defineTool<Json, Json>({
    name: 'pc_gather',
    description: '在附近搜寻并拾取/采集指定类型的矿物或地面资源（如 iron / cobalt / silicon / titanium / ice）',
    mode: 'write',
    loops: ['main'],
    parameters: {
      type: 'object',
      properties: {
        itemId: {
          type: 'string',
          minLength: 1,
          maxLength: 64,
          description: '目标资源英文 ID，如 iron / cobalt / silicon / magnesium / titanium / ice',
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
      },
      required: ['itemId'],
      additionalProperties: false,
    },
    async execute(args) {
      const a = asObj(args);
      const itemId = typeof a['itemId'] === 'string' ? a['itemId'] : '';
      const count = typeof a['count'] === 'number' ? Math.floor(a['count']) : undefined;
      const maxDistance =
        typeof a['maxDistance'] === 'number' ? Math.floor(a['maxDistance']) : undefined;
      return await runtime.gather({
        itemId,
        ...(count !== undefined ? { count } : {}),
        ...(maxDistance !== undefined ? { maxDistance } : {}),
      });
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
          description: '物品 ID（store 留空可批量存入多余矿物）',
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
          description: '目标物品配方 ID',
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
    description: '查询当前桥接连接与角色体征/活跃行动的简要状态',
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

  return [pcObserve, pcSay, pcMove, pcGather, pcStorage, pcCraft, pcStop, pcStatus];
}

export function registerPcEntityTools(
  scope: EntityScope,
  runtime: PcCharacterRuntime,
): () => void {
  const disposers: (() => void)[] = [];

  for (const tool of createPcTools(runtime)) {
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
