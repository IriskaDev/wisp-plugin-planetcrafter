/**
 * `@wisp/plugin-planetcrafter` 多伙伴同时在线隔离测试。
 *
 * 验证：
 *   1. `Jiminai` 与 `DeepSeek` 同时接入同一适配器，各自拥有独立工具集与上下文；
 *   2. 聊天广播正确路由，且不发生自我回声（Jiminai 发言仅唤醒 DeepSeek，反之亦然）；
 *   3. 全局 `kernel/halt` 同时急停两名伙伴，`kernel/resume` 同时恢复；
 *   4. 其中一名伙伴 `leave()` 不影响另一名伙伴保持在线与工具可用。
 */

import assert from 'node:assert/strict';
import planetCrafterPlugin from '../dist/index.js';

function createSharedMockBus() {
  const sessions = new Map();
  const sentByEntity = new Map();

  const factory = async () => {
    const msgListeners = new Set();
    const closeListeners = new Set();
    let boundEntityId = null;
    let open = true;

    const entry = {
      msgListeners,
      closeListeners,
      push(raw) {
        for (const cb of msgListeners) cb(raw);
      },
    };

    return {
      send(rawJson) {
        const req = JSON.parse(rawJson);
        if (boundEntityId === null && req.entityId) {
          boundEntityId = req.entityId;
          sessions.set(boundEntityId, entry);
          sentByEntity.set(boundEntityId, []);
        }
        if (boundEntityId !== null) {
          sentByEntity.get(boundEntityId).push(req);
        }
        if (req.method === 'despawn_companion') return;
        queueMicrotask(() => {
          if (!open) return;
          const resp = JSON.stringify({ type: 'response', id: req.id, ok: true, data: { ok: true } });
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
  };

  const broadcastEvent = (event, payload) => {
    const raw = JSON.stringify({ type: 'event', event, payload });
    for (const entry of sessions.values()) {
      entry.push(raw);
    }
  };

  return { factory, broadcastEvent, sentByEntity };
}

function makeEntityScope(entityId) {
  const tools = new Map();
  const contexts = new Map();
  const triggers = [];
  const scope = {
    entityId,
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
        return () => cleanup();
      },
    },
  };
  return { scope, tools, contexts, triggers };
}

const bus = createSharedMockBus();
const adapters = new Map();
const kernelListeners = new Map();

const ctx = {
  kernel: { dataDir: process.cwd() },
  play: {
    registerGame(adapter) {
      adapters.set(adapter.gameId, adapter);
      return () => adapters.delete(adapter.gameId);
    },
  },
  on(event, fn) {
    const list = kernelListeners.get(event) ?? [];
    list.push(fn);
    kernelListeners.set(event, list);
    return () => {};
  },
  effect(fn) {
    const cleanup = fn();
    return () => cleanup();
  },
};

planetCrafterPlugin.apply(ctx, { transportFactory: bus.factory });
const adapter = adapters.get('planetcrafter');

const jiminai = makeEntityScope('ent_jiminai');
const deepseek = makeEntityScope('ent_deepseek');

const jJoin = await adapter.join(jiminai.scope, {
  address: { host: '127.0.0.1', port: 29480 },
  identity: { username: 'Jiminai' },
});
const dJoin = await adapter.join(deepseek.scope, {
  address: { host: '127.0.0.1', port: 29480 },
  identity: { username: 'DeepSeek' },
});
assert.equal(jJoin.ok, true);
assert.equal(dJoin.ok, true);
assert.equal(adapter.isBodyLive('ent_jiminai'), true);
assert.equal(adapter.isBodyLive('ent_deepseek'), true);
assert.equal(jiminai.tools.size, 12);
assert.equal(deepseek.tools.size, 12);

// 聊天广播无自我回声
bus.broadcastEvent('chat', {
  senderName: 'Jiminai',
  isHost: false,
  isCompanion: true,
  text: '我去东边挖点钴矿',
  sentAtMs: 1_797_100_000_001,
});
assert.equal(jiminai.triggers.length, 0, 'Jiminai 不得收到自己的聊天回声');
assert.equal(deepseek.triggers.length, 1, 'DeepSeek 应收到 Jiminai 的聊天');
assert.ok(deepseek.triggers[0].content.includes('Jiminai'));

// 全局急停同时作用于两名伙伴
for (const fn of kernelListeners.get('kernel/halt') ?? []) {
  await fn('global_stop');
}
assert.equal(adapter.getRuntime('ent_jiminai').isHalted, true);
assert.equal(adapter.getRuntime('ent_deepseek').isHalted, true);
await assert.rejects(() => jiminai.tools.get('pc_say').execute({ text: 'test' }, {}), /急停/);
await assert.rejects(() => deepseek.tools.get('pc_say').execute({ text: 'test' }, {}), /急停/);

// 恢复
for (const fn of kernelListeners.get('kernel/resume') ?? []) {
  await fn();
}
assert.equal(adapter.getRuntime('ent_jiminai').isHalted, false);
assert.equal(adapter.getRuntime('ent_deepseek').isHalted, false);

// 其中一人离开，另一人保持在线与工具完整
await adapter.leave(jiminai.scope, 'bye');
assert.equal(adapter.isBodyLive('ent_jiminai'), false);
assert.equal(jiminai.tools.size, 0);
assert.equal(adapter.isBodyLive('ent_deepseek'), true);
assert.equal(deepseek.tools.size, 12);

const dSay = await deepseek.tools.get('pc_say').execute(
  { text: '我还在线哦' },
  { recordExternalSpeech() {}, concludeTurn() {} },
);
assert.equal(dSay.ok, true);

await adapter.leave(deepseek.scope, 'bye');
assert.equal(adapter.isBodyLive('ent_deepseek'), false);
console.log('PASS  pc-multi-companion 多伙伴隔离/无回声/全局急停测试通过');
