/**
 * `@wisp/plugin-planetcrafter` 异步动作、四维生存反射、急停不重启与双死亡模式测试。
 */

import assert from 'node:assert/strict';
import planetCrafterPlugin, { PcSurvivalReflex } from '../dist/index.js';

function makeSnapshot(overrides = {}) {
  return {
    capturedAtMs: 1_797_100_000_000,
    saveName: 'TestSave',
    planetId: 'Prime',
    isRainingMeteor: false,
    dayTimeNormalized: 0.5,
    vitals: {
      oxygen: 90,
      maxOxygen: 100,
      thirst: 90,
      maxThirst: 100,
      health: 90,
      maxHealth: 100,
      damages: 0,
      maxDamages: 100,
      damagesType: 'none',
      autoShelterActive: false,
      inHabitat: false,
      inWater: false,
      onGround: true,
      position: { x: 0, y: 10, z: 0 },
      yawDeg: 0,
      ...(overrides.vitals ?? {}),
    },
    terraforming: {
      ti: 1000,
      stageLabel: '荒芜地表',
      oxygenPpt: 0,
      heatNk: 0,
      pressureNpa: 0,
      biomassG: 0,
      powerProduced: 20,
      powerConsumed: 10,
      blackout: false,
      ...(overrides.terraforming ?? {}),
    },
    backpackCapacity: 20,
    backpack: [],
    nearbyPlayers: [],
    nearbyResources: [],
    nearbyContainers: [],
    nearbyStructures: [],
    ...(overrides.top ?? {}),
  };
}

// 1. 四维生存反射单元测试
const reflex = new PcSurvivalReflex({ lowOxygen: 35, lowThirst: 30, lowHealth: 35 });
const dmgSnap = makeSnapshot({
  vitals: { damages: 48, damagesType: 'toxic', autoShelterActive: true, oxygen: 25 },
  top: { isRainingMeteor: true },
});
const alerts = reflex.evaluate(dmgSnap, 1000);
const kinds = new Set(alerts.map((a) => a.kind));
assert.ok(kinds.has('low_oxygen'), '应触发 low_oxygen');
assert.ok(kinds.has('env_damage'), '应触发 env_damage (damages >= 40)');
assert.ok(kinds.has('meteor_rain'), '应触发 meteor_rain');
const viewLine = reflex.formatViewLine(dmgSnap);
assert.ok(viewLine.includes('正在自动回舱避险'), viewLine);
assert.ok(viewLine.includes('毒性环境(48)'), viewLine);
assert.ok(viewLine.includes('陨石雨'), viewLine);

// 雷电伤害文案校验
const lightningSnap = makeSnapshot({ vitals: { damages: 55, damagesType: 'lightning' } });
assert.ok(reflex.formatViewLine(lightningSnap).includes('雷电(55)'));

// 2. 异步 pc_move / pc_gather + action_progress + action_done + halt/resume 不自动重启 + assisted/realistic companion_died
async function runScenario(survivalMode) {
  const adapters = new Map();
  const kernelListeners = new Map();
  const tools = new Map();
  const triggers = [];
  const actionLogs = [];
  const stateReports = [];
  const lostEvents = [];
  const sentRequests = [];
  const msgListeners = new Set();
  let open = true;
  let nowMs = 1_797_100_000_000;

  const pushEvent = (event, payload, entityId = `ent_${survivalMode}`) => {
    const raw = JSON.stringify({ type: 'event', event, entityId, payload });
    for (const cb of msgListeners) cb(raw);
  };

  const transport = {
    send(rawJson) {
      const req = JSON.parse(rawJson);
      sentRequests.push(req);
      if (req.method === 'despawn_companion') return;
      let data = { ok: true };
      if (req.method === 'move_to' || req.method === 'gather_resource') {
        data = { accepted: true, status: 'running', actionId: `act_${req.method}` };
      } else if (req.method === 'stop_action') {
        data = { stopped: true };
      } else if (req.method === 'spawn_companion') {
        data = { snapshot: makeSnapshot() };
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
    onClose() {
      return () => {};
    },
    close() {
      open = false;
    },
    isOpen() {
      return open;
    },
  };

  const ctx = {
    kernel: { dataDir: process.cwd() },
    play: {
      registerGame(adapter) {
        adapters.set(adapter.gameId, adapter);
        return () => adapters.delete(adapter.gameId);
      },
      reportState(report) {
        stateReports.push(report);
      },
      clearState() {},
      recordAction(entry) {
        actionLogs.push(entry);
      },
      clearActionLog() {},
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

  const scope = {
    entityId: `ent_${survivalMode}`,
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

  planetCrafterPlugin.apply(ctx, {
    transportFactory: async () => transport,
    now: () => nowMs,
    survivalMode,
  });

  const adapter = adapters.get('planetcrafter');
  adapter.onBodyLost((entityId, kind, detail) => {
    lostEvents.push({ entityId, kind, detail });
  });

  const joinRes = await adapter.join(scope, {
    address: { host: '127.0.0.1', port: 29480 },
    identity: { username: `Bot_${survivalMode}` },
  });
  assert.equal(joinRes.ok, true);

  // 非阻塞 pc_gather（纯 observation 触发 -> 自动 silent concludeTurn）
  let silentConcluded = 0;
  const obsExec = {
    trigger: { sourceKind: 'observation', allowSilence: true },
    absorbedTriggers: [],
    concludeTurn(opts) {
      if (opts?.silent === true) silentConcluded += 1;
    },
  };
  const gatherRes = await tools.get('pc_gather').execute({ itemId: '铁', count: 3 }, obsExec);
  assert.equal(gatherRes.ok, true);
  assert.equal(gatherRes.status, 'running');
  assert.equal(gatherRes.nonBlocking, true);
  assert.equal(silentConcluded, 1, '纯观察触发的异步动作应自动 concludeTurn({ silent: true })');

  const gatherReq = sentRequests.find((r) => r.method === 'gather_resource');
  assert.equal(gatherReq.params.async, true);
  assert.equal(gatherReq.params.itemId, 'Iron');

  // action_progress 更新活跃状态
  pushEvent('action_progress', {
    method: 'gather_resource',
    actionId: 'act_gather_resource',
    status: 'running',
    message: '正在拾取铁矿',
    progress: '2/3',
  });
  const statusMid = await tools.get('pc_status').execute({}, {});
  assert.equal(statusMid.activeAction, '正在拾取铁矿');
  assert.equal(statusMid.activeActionProgress, '2/3');

  // action_done 清空活跃动作并记录动作日志 + 唤醒
  pushEvent('action_done', {
    method: 'gather_resource',
    actionId: 'act_gather_resource',
    ok: true,
    summary: '铁矿采集完成',
    pickedUp: 3,
    itemId: 'Iron',
  });
  const statusAfterDone = await tools.get('pc_status').execute({}, {});
  assert.equal(statusAfterDone.activeAction, null);
  assert.ok(triggers.some((t) => t.content.includes('铁矿采集完成')));
  assert.ok(actionLogs.some((a) => a.activityName === 'gather_resource' && a.outcome === 'completed'));

  // 异步 pc_move（external 聊天触发 -> 不得 silent conclude）
  let userSilent = 0;
  const moveRes = await tools.get('pc_move').execute(
    { mode: 'goto', position: { x: 25, y: 10, z: 30 } },
    {
      trigger: { sourceKind: 'external', allowSilence: true },
      concludeTurn(opts) {
        if (opts?.silent === true) userSilent += 1;
      },
    },
  );
  assert.equal(moveRes.status, 'running');
  assert.equal(userSilent, 0, 'external 触发不得自动静默结束');
  const moveReq = sentRequests.find((r) => r.method === 'move_to');
  assert.equal(moveReq.params.async, true);

  // kernel/halt 急停 + resume 不自动重启
  const reqCountBeforeHalt = sentRequests.length;
  for (const fn of kernelListeners.get('kernel/halt') ?? []) {
    await fn('test_halt');
  }
  assert.equal(adapter.getRuntime(`ent_${survivalMode}`).isHalted, true);
  assert.equal(adapter.getRuntime(`ent_${survivalMode}`).activeAction, null);
  assert.ok(sentRequests.slice(reqCountBeforeHalt).some((r) => r.method === 'stop_action'));

  await assert.rejects(
    () => tools.get('pc_move').execute({ mode: 'goto', position: { x: 1, y: 2, z: 3 } }, {}),
    /急停/,
  );

  const reqCountBeforeResume = sentRequests.length;
  for (const fn of kernelListeners.get('kernel/resume') ?? []) {
    await fn();
  }
  assert.equal(adapter.getRuntime(`ent_${survivalMode}`).isHalted, false);
  assert.equal(adapter.getRuntime(`ent_${survivalMode}`).activeAction, null, 'resume 不得自动重启被中止动作');
  assert.equal(sentRequests.length, reqCountBeforeResume, 'resume 不得重发旧 move_to');

  // companion_died 测试
  pushEvent('companion_died', { reason: 'oxygen_depleted' });
  await new Promise((r) => setTimeout(r, 20));

  if (survivalMode === 'assisted') {
    assert.equal(adapter.isBodyLive(`ent_${survivalMode}`), true, 'assisted 模式死亡应保留会话');
    assert.equal(lostEvents.length, 0);
    assert.ok(triggers.some((t) => t.content.includes('assisted')));
    await adapter.leave(scope, 'cleanup');
  } else {
    assert.equal(adapter.isBodyLive(`ent_${survivalMode}`), false, 'realistic 模式死亡应解绑会话');
    assert.equal(lostEvents.length, 1);
    assert.equal(lostEvents[0].kind, 'died');
  }
}

await runScenario('assisted');
await runScenario('realistic');

console.log('PASS  pc-async-actions-and-reflex 异步动作/四维反射/急停/双死亡模式测试通过');
