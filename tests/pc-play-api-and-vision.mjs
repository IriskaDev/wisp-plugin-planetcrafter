/**
 * `@wisp/plugin-planetcrafter` Play API 全量联动、原生视觉附件、百科搜索与实体配置测试。
 */

import assert from 'node:assert/strict';
import planetCrafterPlugin, { PC_TOOL_NAMES } from '../dist/index.js';

function makeFakePlayContext() {
  const adapters = new Map();
  const stateReports = [];
  const stateClears = [];
  const actionLogs = [];
  const actionClears = [];
  const notes = new Map();

  const ctx = {
    kernel: { dataDir: process.cwd() },
    play: {
      registerGame(adapter) {
        adapters.set(adapter.gameId, adapter);
        return () => adapters.delete(adapter.gameId);
      },
      reportState(input) {
        stateReports.push(input);
      },
      clearState(input) {
        stateClears.push(input);
      },
      recordAction(input) {
        actionLogs.push(input);
      },
      clearActionLog(input) {
        actionClears.push(input);
      },
      async upsertWorldNote(input) {
        const entry = {
          key: input.key,
          value: input.value,
          updatedAt: '2026-12-19T12:00:00.000Z',
          updatedAtMs: 1_797_681_600_000,
          ...(input.pinned !== undefined ? { pinned: input.pinned } : {}),
          ...(input.tags !== undefined ? { tags: input.tags } : {}),
        };
        notes.set(input.key, entry);
        return entry;
      },
      async queryWorldNotes(input) {
        const filter = input.filter ?? {};
        let arr = Array.from(notes.values());
        if (filter.prefix) arr = arr.filter((n) => n.key.startsWith(filter.prefix));
        if (filter.tag) arr = arr.filter((n) => (n.tags ?? []).includes(filter.tag));
        if (filter.pinnedOnly) arr = arr.filter((n) => n.pinned === true);
        if (filter.query) arr = arr.filter((n) => n.value.includes(filter.query) || n.key.includes(filter.query));
        if (filter.limit) arr = arr.slice(0, filter.limit);
        return arr;
      },
      async removeWorldNote(input) {
        return notes.delete(input.key);
      },
    },
    on() {
      return () => {};
    },
    effect(fn) {
      const cleanup = fn();
      return () => cleanup();
    },
  };

  return { ctx, adapters, stateReports, stateClears, actionLogs, actionClears, notes };
}

function makeScope(entityId, tools) {
  return {
    entityId,
    async enqueueTrigger() {
      return { ok: true };
    },
    ctx: {
      tools: {
        register(tool) {
          tools.set(tool.name, tool);
          return () => tools.delete(tool.name);
        },
      },
      prompts: {
        context() {
          return () => {};
        },
      },
      effect(fn) {
        const cleanup = fn();
        return () => cleanup();
      },
    },
  };
}

// 场景 A：开启视觉 + Play API 全量联动 + 在线/离线 catalog 搜索 + entityConfig 透传
const fake = makeFakePlayContext();
const tools = new Map();
const scope = makeScope('ent_vision', tools);
const sentRequests = [];
let catalogFail = false;

const transport = {
  send(rawJson) {
    const req = JSON.parse(rawJson);
    sentRequests.push(req);
    if (req.method === 'despawn_companion') return;
    queueMicrotask(() => {
      if (req.method === 'query_catalog' && catalogFail) {
        const resp = JSON.stringify({
          type: 'response',
          id: req.id,
          ok: false,
          error: { code: 'not_supported', message: 'catalog offline' },
        });
        for (const cb of msgListeners) cb(resp);
        return;
      }

      let data = { ok: true };
      if (req.method === 'spawn_companion') {
        data = {
          snapshot: {
            capturedAtMs: 1000,
            saveName: 'VisionWorld',
            planetId: 'Prime',
            isRainingMeteor: false,
            dayTimeNormalized: 0.3,
            vitals: {
              oxygen: 80,
              maxOxygen: 100,
              thirst: 75,
              maxThirst: 100,
              health: 95,
              maxHealth: 100,
              damages: 5,
              maxDamages: 100,
              damagesType: 'none',
              inHabitat: false,
              inWater: false,
              onGround: true,
              position: { x: 1, y: 2, z: 3 },
              yawDeg: 0,
            },
            terraforming: {
              ti: 5000,
              stageLabel: '蓝天阶段',
              nextStageLabel: '云层',
              nextStageCompletion: 0.1,
              oxygenPpt: 1,
              heatNk: 2,
              pressureNpa: 3,
              biomassG: 0,
              powerProduced: 20,
              powerConsumed: 10,
              blackout: false,
            },
            backpackCapacity: 20,
            backpack: [],
            nearbyPlayers: [],
            nearbyResources: [],
            nearbyContainers: [],
            nearbyStructures: [],
          },
        };
      } else if (req.method === 'capture_vision') {
        data = {
          ok: true,
          mimeType: 'image/jpeg',
          base64: '/9j/4AAQSkZJRgABAQEASABIAAD/',
          width: 640,
          height: 360,
          mode: req.params.mode,
          altText: '基地东侧荒原视角',
        };
      } else if (req.method === 'query_catalog') {
        data = {
          query: req.params.query,
          entries: [
            {
              id: 'WindTurbine1',
              displayName: '风力发电机 T1',
              category: 'power',
              unlocked: true,
              powerDelta: 1.2,
              recipe: [{ itemId: 'Iron', displayName: '铁', count: 1 }],
            },
          ],
        };
      }
      const resp = JSON.stringify({ type: 'response', id: req.id, ok: true, data });
      for (const cb of msgListeners) cb(resp);
    });
  },
  onMessage(cb) {
    msgListeners.add(cb);
    return () => msgListeners.delete(cb);
  },
  onClose() {
    return () => {};
  },
  close() {},
  isOpen() {
    return true;
  },
};
const msgListeners = new Set();

planetCrafterPlugin.apply(fake.ctx, {
  transportFactory: async () => transport,
  visionEnabled: true,
  defaultSkinIndex: 1,
  survivalMode: 'assisted',
});

const adapter = fake.adapters.get('planetcrafter');
const joinRes = await adapter.join(scope, {
  address: { host: '127.0.0.1', port: 29480 },
  identity: { username: 'Jiminai' },
  entityConfig: { skinIndex: 7, survivalMode: 'realistic' },
});
assert.equal(joinRes.ok, true);

// spawn_companion 透传 entityConfig 的 skinIndex 与 survivalMode
const spawnReq = sentRequests.find((r) => r.method === 'spawn_companion');
assert.equal(spawnReq.params.skinIndex, 7);
assert.equal(spawnReq.params.survivalMode, 'realistic');

// reportState 已经触发
assert.ok(fake.stateReports.length >= 1, 'join 后应上报至少一次 PlayState');
assert.ok(fake.stateReports[0].slots.some((s) => s.slotId === 'vitals'));

// pc_note upsert / query / remove
const upRes = await tools.get('pc_note').execute(
  { action: 'upsert', key: 'ore/iridium-east', value: '东边洞穴大量铱矿', pinned: true, tags: ['ore', 'iridium'] },
  {},
);
assert.equal(upRes.ok, true);
const qRes = await tools.get('pc_note').execute({ action: 'query', prefix: 'ore/', pinnedOnly: true }, {});
assert.equal(qRes.ok, true);
assert.equal(qRes.count, 1);
assert.equal(qRes.entries[0].key, 'ore/iridium-east');
const rmRes = await tools.get('pc_note').execute({ action: 'remove', key: 'ore/iridium-east' }, {});
assert.equal(rmRes.ok, true);
assert.equal(rmRes.removed, true);

// pc_vision_look 通过 exec.attachImages 附带 JPEG
const attached = [];
const visionRes = await tools.get('pc_vision_look').execute(
  { mode: 'third_person', width: 640, height: 360 },
  {
    attachImages(imgs) {
      attached.push(...imgs);
    },
  },
);
assert.equal(visionRes.ok, true);
assert.equal(visionRes.attached, true);
assert.equal(attached.length, 1);
assert.equal(attached[0].type, 'image');
assert.equal(attached[0].mimeType, 'image/jpeg');
assert.equal(attached[0].base64, '/9j/4AAQSkZJRgABAQEASABIAAD/');

// playbook.search 实时目录命中
const liveSearch = await adapter.playbook.search('ent_vision', '风力发电机');
assert.ok(liveSearch && liveSearch.entries.length === 1);
assert.equal(liveSearch.entries[0].id, 'WindTurbine1');
assert.ok(liveSearch.note.includes('实时'));

// playbook.search 桥接失败时静默回落内置百科
catalogFail = true;
const fallbackSearch = await adapter.playbook.search('ent_vision', '钴');
assert.ok(fallbackSearch && fallbackSearch.entries.length >= 1);
assert.ok(fallbackSearch.entries.some((e) => e.id === 'mineral:cobalt'));
assert.ok(fallbackSearch.note.includes('离线百科'));

// recordAction & leave 清理
await tools.get('pc_use').execute({ action: 'pet' }, {});
assert.ok(fake.actionLogs.some((a) => a.activityName === 'use:pet'));

await adapter.leave(scope, 'done');
assert.equal(fake.stateClears.length, 1, 'leave 应调用 clearState');
assert.equal(fake.actionClears.length, 1, 'leave 应调用 clearActionLog');

// 场景 B：visionEnabled: false 时仅挂载 11 个核心工具（不含 pc_vision_look）
const fakeNoVis = makeFakePlayContext();
const noVisTools = new Map();
const noVisScope = makeScope('ent_novis', noVisTools);
planetCrafterPlugin.apply(fakeNoVis.ctx, {
  transportFactory: async () => transport,
  visionEnabled: false,
});
const noVisAdapter = fakeNoVis.adapters.get('planetcrafter');
await noVisAdapter.join(noVisScope, {
  address: { host: '127.0.0.1', port: 29480 },
  identity: { username: 'NoVisBot' },
});
assert.equal(noVisTools.size, 11, `visionEnabled=false 时应挂载 11 个工具，实际 ${noVisTools.size}`);
assert.equal(noVisTools.has('pc_vision_look'), false);
assert.equal(PC_TOOL_NAMES.length, 12);
await noVisAdapter.leave(noVisScope, 'done');

console.log('PASS  pc-play-api-and-vision Play API/视觉附件/百科/实体配置测试通过');
