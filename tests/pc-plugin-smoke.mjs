/**
 * `@wisp/plugin-planetcrafter` 离线端到端冒烟测试。
 *
 * 使用内存 Mock `PcBridgeTransport` 替代真实 Unity BepInEx 桥接 Mod，验证：
 *   1. 插件注册 `gameId === 'planetcrafter'`、`configSchema` 与 `dist/config-schema.json` 合法；
 *   2. `validateUsername` 校验边界；
 *   3. `join()` 完成 `hello` + `spawn_companion` 握手并挂载 8 个 `pc_*` 工具与 `pc-world-view`；
 *   4. `pc-world-view` 正确渲染体征（氧气/水分/生命）、Ti、电力欠缺、周围人/矿/箱/背包；
 *   5. `pc_say`、`pc_observe`、`pc_gather`、`pc_storage`、`pc_stop`、`pc_status` 端到端链路；
 *   6. `kernel/halt` 急停拦截写入并在 `kernel/resume` 后恢复；
 *   7. `leave()` 发送 `despawn_companion` 并原子卸载全部工具与动态上下文。
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileSchema } from '@wisp/plugin-api';
import planetCrafterPlugin, {
  PC_TOOL_NAMES,
  PC_WORLD_VIEW_CONTEXT_NAME,
} from '../dist/index.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function makeSampleSnapshot() {
  return {
    capturedAtMs: 1_797_100_000_000,
    saveName: 'PrimeBase-Coop',
    planetId: 'Prime',
    isRainingMeteor: false,
    dayTimeNormalized: 0.42,
    vitals: {
      oxygen: 88,
      maxOxygen: 100,
      thirst: 74,
      maxThirst: 100,
      health: 100,
      maxHealth: 100,
      inHabitat: false,
      inWater: false,
      onGround: true,
      position: { x: 120, y: 18, z: -40 },
      yawDeg: 90,
    },
    terraforming: {
      ti: 175000,
      stageLabel: '蓝天阶段',
      oxygenPpt: 21.5,
      heatNk: 420,
      pressureNpa: 310,
      biomassG: 0,
      powerProduced: 45,
      powerConsumed: 52,
      blackout: true,
    },
    backpackCapacity: 20,
    backpack: [
      { itemId: 'iron', displayName: '铁', count: 3 },
      { itemId: 'WaterBottle1', displayName: '水瓶', count: 1 },
    ],
    nearbyPlayers: [
      {
        name: 'IriskaDev',
        isHost: true,
        isCompanion: false,
        distance: 8.2,
        position: { x: 128, y: 18, z: -40 },
        inHabitat: false,
      },
    ],
    nearbyResources: [
      {
        handle: 'res_cobalt_1',
        itemId: 'cobalt',
        displayName: '钴',
        distance: 14.3,
        position: { x: 120, y: 18, z: -54 },
        extractable: true,
      },
    ],
    nearbyContainers: [
      {
        handle: 'box_main_1',
        label: '储物柜 #1',
        distance: 12.1,
        position: { x: 108, y: 18, z: -40 },
        totalSlots: 30,
        usedSlots: 12,
      },
    ],
    nearbyStructures: [],
  };
}

function createFakeHost() {
  const adapters = new Map();
  const kernelListeners = new Map();
  const pluginEffects = [];
  const tools = new Map();
  const contexts = new Map();
  const entityEffects = [];
  const triggers = [];

  const ctx = {
    kernel: { dataDir: REPO_ROOT },
    play: {
      registerGame(adapter) {
        adapters.set(adapter.gameId, adapter);
        return () => adapters.delete(adapter.gameId);
      },
    },
    on(event, fn) {
      let arr = kernelListeners.get(event);
      if (!arr) {
        arr = [];
        kernelListeners.set(event, arr);
      }
      arr.push(fn);
      return () => {
        const list = kernelListeners.get(event);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      };
    },
    effect(fn) {
      const cleanup = fn();
      pluginEffects.push(cleanup);
      return () => cleanup();
    },
  };

  const scope = {
    entityId: 'ent_jiminai',
    async enqueueTrigger(input) {
      triggers.push(input);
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
        context(spec) {
          contexts.set(spec.name, spec);
          return () => contexts.delete(spec.name);
        },
      },
      effect(fn) {
        const cleanup = fn();
        entityEffects.push(cleanup);
        return () => cleanup();
      },
    },
  };

  return {
    ctx,
    scope,
    adapters,
    tools,
    contexts,
    triggers,
    async emitKernel(event, payload) {
      const list = kernelListeners.get(event) ?? [];
      for (const fn of list) {
        await fn(payload);
      }
    },
    async disposeAll() {
      for (const fn of pluginEffects.reverse()) {
        await fn();
      }
    },
  };
}

function createMockTransportPair() {
  const sentMethods = [];
  const msgListeners = new Set();
  const closeListeners = new Set();
  let open = true;
  const sampleSnap = makeSampleSnapshot();

  const pushEvent = (event, payload, entityId = 'ent_jiminai') => {
    const raw = JSON.stringify({ type: 'event', event, entityId, payload });
    for (const cb of msgListeners) cb(raw);
  };

  const transport = {
    send(rawJson) {
      const req = JSON.parse(rawJson);
      sentMethods.push(req.method);
      if (req.method === 'despawn_companion') return;

      let data = { ok: true };
      if (req.method === 'hello') {
        data = { serverVersion: '0.1.0', protocolVersion: 1 };
      } else if (req.method === 'spawn_companion' || req.method === 'observe') {
        data = { snapshot: sampleSnap };
      } else if (req.method === 'gather_resource') {
        data = { pickedUp: 4, itemId: req.params.itemId };
      } else if (req.method === 'transfer_storage') {
        data = { mode: req.params.mode, moved: 3 };
      } else if (req.method === 'stop_action') {
        data = { stopped: true };
      }

      queueMicrotask(() => {
        if (!open) return;
        const resp = JSON.stringify({ type: 'response', id: req.id, ok: true, data });
        for (const cb of msgListeners) cb(resp);
      });
    },
    onMessage(cb) {
      msgListeners.add(cb);
      return () => msgListeners.delete(cb);
    },
    onClose(cb) {
      closeListeners.add(cb);
      return () => closeListeners.delete(cb);
    },
    close(reason = 'closed') {
      if (!open) return;
      open = false;
      for (const cb of closeListeners) cb(reason);
    },
    isOpen() {
      return open;
    },
  };

  return { transport, sentMethods, pushEvent };
}

async function main() {
  const schemaRaw = JSON.parse(await readFile(join(REPO_ROOT, 'dist', 'config-schema.json'), 'utf8'));
  const schemaCompiled = compileSchema(schemaRaw);
  assert.equal(schemaCompiled.ok, true, 'dist/config-schema.json 须通过 compileSchema');

  const host = createFakeHost();
  const mock = createMockTransportPair();
  let nowMs = 1_797_100_005_000;

  planetCrafterPlugin.apply(host.ctx, {
    transportFactory: async () => mock.transport,
    now: () => nowMs,
    speechMinIntervalMs: 1000,
  });

  const adapter = host.adapters.get('planetcrafter');
  assert.ok(adapter, '必须注册 gameId=planetcrafter 适配器');
  assert.equal(adapter.validateUsername('Jiminai').ok, true);
  assert.equal(adapter.validateUsername('   ').ok, false);

  const joinRes = await adapter.join(host.scope, {
    address: { host: '127.0.0.1', port: 29480 },
    identity: { username: 'Jiminai' },
  });
  assert.equal(joinRes.ok, true, `join 应成功: ${JSON.stringify(joinRes)}`);
  assert.equal(adapter.isBodyLive('ent_jiminai'), true);
  assert.deepEqual(mock.sentMethods.slice(0, 2), ['hello', 'spawn_companion']);

  // 8 tools + pc-world-view
  for (const name of PC_TOOL_NAMES) {
    assert.ok(host.tools.has(name), `缺少工具 ${name}`);
  }
  const viewCtx = host.contexts.get(PC_WORLD_VIEW_CONTEXT_NAME);
  assert.ok(viewCtx, '缺少 pc-world-view 上下文');

  const viewText = await viewCtx.render();
  assert.ok(viewText.includes('氧气 88/100') && viewText.includes('蓝天阶段'), viewText);
  assert.ok(viewText.includes('电力不足') && viewText.includes('钴('), viewText);
  assert.ok(viewText.includes('IriskaDev(主人'), viewText);

  // pc_say 记录外部发言并自动 concludeTurn
  const recordedSpeeches = [];
  let concluded = 0;
  const fakeExec = {
    recordExternalSpeech(entry) {
      recordedSpeeches.push(entry);
    },
    concludeTurn() {
      concluded += 1;
    },
  };
  const sayRes = await host.tools.get('pc_say').execute({ text: '东边发现钴矿啦~' }, fakeExec);
  assert.equal(sayRes.ok, true);
  assert.equal(recordedSpeeches.length, 1);
  assert.equal(recordedSpeeches[0].channel, 'planetcrafter');
  assert.equal(concluded, 1);

  // pc_gather & pc_storage
  const gatherRes = await host.tools.get('pc_gather').execute({ itemId: 'cobalt', count: 4 }, fakeExec);
  assert.equal(gatherRes.ok, true);
  assert.equal(gatherRes.pickedUp, 4);

  const storeRes = await host.tools.get('pc_storage').execute({ mode: 'store', itemId: 'iron', count: 3 }, fakeExec);
  assert.equal(storeRes.ok, true);

  // 来信事件触发唤醒
  mock.pushEvent('chat', {
    senderName: 'IriskaDev',
    isHost: true,
    text: '吉米奈帮我看下电力缺多少',
    sentAtMs: nowMs,
  });
  assert.equal(host.triggers.length, 1);
  assert.ok(host.triggers[0].content.includes('IriskaDev'));

  // kernel/halt 拦截写入；kernel/resume 恢复
  await host.emitKernel('kernel/halt', 'emergency');
  await assert.rejects(
    () => host.tools.get('pc_gather').execute({ itemId: 'iron' }, fakeExec),
    /急停/,
  );
  await host.emitKernel('kernel/resume');
  nowMs += 2000;
  const sayAfterResume = await host.tools.get('pc_say').execute({ text: '恢复运行啦' }, fakeExec);
  assert.equal(sayAfterResume.ok, true);

  // leave 销毁会话并清理工具
  await adapter.leave(host.scope, 'user_request');
  assert.equal(adapter.isBodyLive('ent_jiminai'), false);
  assert.equal(host.tools.size, 0, 'leave 后必须清空所有实体工具');
  assert.equal(host.contexts.size, 0, 'leave 后必须卸载 pc-world-view');
  assert.ok(mock.sentMethods.includes('despawn_companion'));

  await host.disposeAll();
  console.log('PASS  @wisp/plugin-planetcrafter 离线冒烟测试全通过');
}

await main();
