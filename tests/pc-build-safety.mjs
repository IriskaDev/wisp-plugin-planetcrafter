/**
 * `@wisp/plugin-planetcrafter` 建造安全护栏测试。
 *
 * 验证：
 *   1. 白名单目标（地基/平台/楼梯/风电/太阳能/储物箱/钻机/加热器/造氧管/合成站/信标/集水器/矿机等）均放行；
 *   2. 黑名单目标（LivingCompartment/Pod/Door/Window/Wall/Roof/Biodome/Corridor/Ladder/Room/GlassWall/GlassDoor/Dome 及中文别名）均被严格拦截；
 *   3. 中英文别名归一正确；
 *   4. 严格模式下运行时在发送到桥接之前直接拒绝，零 `build_structure` 报文出站；
 *   5. 未注册任何拆除/deconstruct 工具。
 */

import assert from 'node:assert/strict';
import planetCrafterPlugin, {
  PC_TOOL_NAMES,
  resolvePcItemAlias,
  validatePcBuildTarget,
} from '../dist/index.js';

// 1. 别名归一校验
assert.equal(resolvePcItemAlias('铁'), 'Iron');
assert.equal(resolvePcItemAlias('iron'), 'Iron');
assert.equal(resolvePcItemAlias('钴'), 'Cobalt');
assert.equal(resolvePcItemAlias('地基'), 'FoundationGrid');
assert.equal(resolvePcItemAlias('风力发电机'), 'WindTurbine1');
assert.equal(resolvePcItemAlias('wind turbine'), 'WindTurbine1');
assert.equal(resolvePcItemAlias('太阳能'), 'SolarPanel1');
assert.equal(resolvePcItemAlias('储物箱'), 'Container1');
assert.equal(resolvePcItemAlias('container'), 'Container1');
assert.equal(resolvePcItemAlias('chest'), 'Container1');
assert.equal(resolvePcItemAlias('钻机'), 'Drill0');
assert.equal(resolvePcItemAlias('加热器'), 'Heater1');
assert.equal(resolvePcItemAlias('造氧管'), 'Vegetube1');
assert.equal(resolvePcItemAlias('合成站'), 'CraftStation1');
assert.equal(resolvePcItemAlias('信标'), 'Beacon1');
assert.equal(resolvePcItemAlias('集水器'), 'WaterCollector1');
assert.equal(resolvePcItemAlias('矿机'), 'OreExtractor1');

// 2. 允许白名单校验
const allowedCases = [
  ['FoundationGrid', 'FoundationGrid', 'foundation'],
  ['地基', 'FoundationGrid', 'foundation'],
  ['Foundation', 'Foundation', 'foundation'],
  ['Floor', 'Floor', 'foundation'],
  ['Stairs', 'Stairs', 'foundation'],
  ['Platform', 'Platform', 'foundation'],
  ['FoundationAngle', 'FoundationAngle', 'foundation'],
  ['WindTurbine1', 'WindTurbine1', 'outdoor_facility'],
  ['风力发电机', 'WindTurbine1', 'outdoor_facility'],
  ['SolarPanel2', 'SolarPanel2', 'outdoor_facility'],
  ['太阳能', 'SolarPanel1', 'outdoor_facility'],
  ['NuclearReactor1', 'NuclearReactor1', 'outdoor_facility'],
  ['FusionGenerator1', 'FusionGenerator1', 'outdoor_facility'],
  ['Container1', 'Container1', 'outdoor_facility'],
  ['储物箱', 'Container1', 'outdoor_facility'],
  ['Chest1', 'Chest1', 'outdoor_facility'],
  ['Locker1', 'Locker1', 'outdoor_facility'],
  ['Drill0', 'Drill0', 'outdoor_facility'],
  ['钻机', 'Drill0', 'outdoor_facility'],
  ['Heater1', 'Heater1', 'outdoor_facility'],
  ['Vegetube1', 'Vegetube1', 'outdoor_facility'],
  ['CraftStation1', 'CraftStation1', 'outdoor_facility'],
  ['Beacon1', 'Beacon1', 'outdoor_facility'],
  ['WaterCollector1', 'WaterCollector1', 'outdoor_facility'],
  ['OreExtractor1', 'OreExtractor1', 'outdoor_facility'],
  ['Light1', 'Light1', 'outdoor_facility'],
];

for (const [input, expectedId, expectedCategory] of allowedCases) {
  const res = validatePcBuildTarget(input);
  assert.equal(res.ok, true, `应允许建造 ${input}, 实际: ${JSON.stringify(res)}`);
  assert.equal(res.resolvedItemId, expectedId);
  assert.equal(res.category, expectedCategory);
}

// 3. 严格拒绝黑名单与空值/未知目标
const deniedCases = [
  '',
  '   ',
  'Pod',
  'PodAngle',
  'LivingCompartment',
  'LivingCompartmentGlass',
  'living compartment',
  'Door',
  'Door1',
  'Window',
  'Wall',
  'Roof',
  'Biodome1',
  'Corridor1',
  'Ladder1',
  'Room1',
  'GlassWall',
  'GlassDoor',
  'Dome',
  '居住舱',
  '房子',
  '房屋',
  '墙',
  '门',
  '窗',
  '屋顶',
  '穹顶',
  '走廊',
  '梯子',
  'UnknownCustomHouse',
];

for (const input of deniedCases) {
  const res = validatePcBuildTarget(input);
  assert.equal(res.ok, false, `必须拒绝建造 "${input}"`);
  assert.ok(res.reason.length > 0, `拒绝原因不能为空 ("${input}")`);
}

// 4. 绝不包含任何拆除/拆解工具
for (const name of PC_TOOL_NAMES) {
  assert.ok(!/deconstruct|demolish|destroy|remove_structure/i.test(name), `不得存在拆除工具: ${name}`);
}

// 5. 运行时严格拦截：在发送桥接前直接拒绝
const sentRequests = [];
const adapters = new Map();
const tools = new Map();

const ctx = {
  kernel: { dataDir: process.cwd() },
  play: {
    registerGame(adapter) {
      adapters.set(adapter.gameId, adapter);
      return () => adapters.delete(adapter.gameId);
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

const scope = {
  entityId: 'ent_safety',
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

const msgListeners = new Set();
let open = true;
const mockTransport = {
  send(rawJson) {
    const req = JSON.parse(rawJson);
    sentRequests.push(req);
    if (req.method === 'despawn_companion') return;
    queueMicrotask(() => {
      if (!open) return;
      const data = req.method === 'build_structure' ? { built: true, itemId: req.params.itemId } : { ok: true };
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

planetCrafterPlugin.apply(ctx, {
  transportFactory: async () => mockTransport,
  buildGuardrailStrict: true,
});

const adapter = adapters.get('planetcrafter');
const joinRes = await adapter.join(scope, {
  address: { host: '127.0.0.1', port: 29480 },
  identity: { username: 'BuilderBot' },
});
assert.equal(joinRes.ok, true);

// 拒绝居住舱 -> 绝不发送 build_structure
const rejectRes = await tools.get('pc_build').execute({ itemId: '居住舱' }, {});
assert.equal(rejectRes.ok, false);
assert.equal(rejectRes.reason, 'build_policy_rejected');
assert.equal(
  sentRequests.filter((r) => r.method === 'build_structure').length,
  0,
  '拦截时绝不得向桥接发送 build_structure',
);

// 放行风力发电机 -> 归一为 WindTurbine1 并发送
const allowRes = await tools.get('pc_build').execute({ itemId: '风力发电机', position: { x: 1, y: 2, z: 3 } }, {});
assert.equal(allowRes.ok, true);
assert.equal(allowRes.resolvedItemId, 'WindTurbine1');
const buildCalls = sentRequests.filter((r) => r.method === 'build_structure');
assert.equal(buildCalls.length, 1);
assert.equal(buildCalls[0].params.itemId, 'WindTurbine1');

await adapter.leave(scope, 'done');
console.log('PASS  pc-build-safety 建造安全护栏与别名归一测试通过');
