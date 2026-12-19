/**
 * Planet Crafter 建造安全护栏与中英文物品/建筑别名归一表。
 *
 * 严格策略：
 *   - 绝不允许建造居住舱/房屋壳体/墙/门/窗/屋顶/穹顶/走廊/梯子等结构（先查 DENY 列表）；
 *   - 仅允许户外地基/平台/楼梯与基础户外设施/发电/储物/机器（ALLOW 白名单）；
 *   - 不提供任何拆除/deconstruct 能力；
 *   - 未知或空目标一律拒绝并返回清晰的中文原因。
 */

export interface PcBuildValidationOk {
  readonly ok: true;
  readonly resolvedItemId: string;
  readonly category: 'foundation' | 'outdoor_facility';
}

export interface PcBuildValidationRejected {
  readonly ok: false;
  readonly resolvedItemId: string;
  readonly reason: string;
}

export type PcBuildValidationResult = PcBuildValidationOk | PcBuildValidationRejected;

/** 常见资源、补给与户外可建/禁建目标的中英文别名映射。 */
const PC_ITEM_ALIAS_MAP: Readonly<Record<string, string>> = {
  // 基础矿物与资源
  '铁': 'Iron',
  'iron': 'Iron',
  'iron ore': 'Iron',
  '钴': 'Cobalt',
  'cobalt': 'Cobalt',
  '钛': 'Titanium',
  'titanium': 'Titanium',
  '硅': 'Silicon',
  'silicon': 'Silicon',
  '镁': 'Magnesium',
  'magnesium': 'Magnesium',
  '冰': 'Ice',
  'ice': 'Ice',
  '铝': 'Aluminium',
  'aluminum': 'Aluminium',
  'aluminium': 'Aluminium',
  '铱': 'Iridium',
  'iridium': 'Iridium',
  '铀': 'Uranium',
  'uranium': 'Uranium',
  '锇': 'Osmium',
  'osmium': 'Osmium',
  '沸石': 'Zeolite',
  'zeolite': 'Zeolite',
  '超合金': 'Alloy',
  'super alloy': 'Alloy',
  'superalloy': 'Alloy',
  'alloy': 'Alloy',
  '硫': 'Sulfur',
  '硫磺': 'Sulfur',
  'sulfur': 'Sulfur',
  '脉冲星石英': 'PulsarQuartz',
  'pulsar quartz': 'PulsarQuartz',
  'pulsarquartz': 'PulsarQuartz',
  '火箭引擎': 'RocketEngine1',
  '电路板': 'CircuitBoard1',

  // 生存补给
  '水瓶': 'WaterBottle1',
  'water': 'WaterBottle1',
  'water bottle': 'WaterBottle1',
  'waterbottle1': 'WaterBottle1',
  '氧气瓶': 'OxygenCapsule1',
  'oxygen capsule': 'OxygenCapsule1',
  'oxygencapsule1': 'OxygenCapsule1',
  '太空食品': 'Astrofood',
  '口粮': 'Astrofood',
  'astrofood': 'Astrofood',
  '食物': 'Astrofood',

  // 允许建造：户外地基 / 平台 / 楼梯
  '地基': 'FoundationGrid',
  '地基网格': 'FoundationGrid',
  '平台': 'Platform',
  '户外平台': 'Platform',
  '地板': 'Floor',
  'foundation': 'Foundation',
  'foundationgrid': 'FoundationGrid',
  'foundation grid': 'FoundationGrid',
  'foundationangle': 'FoundationAngle',
  'floor': 'Floor',
  'platform': 'Platform',
  '楼梯': 'Stairs',
  '户外楼梯': 'Stairs',
  'stairs': 'Stairs',

  // 允许建造：基础户外设施 / 发电 / 储物 / 采集机器
  '风力发电机': 'WindTurbine1',
  '风电': 'WindTurbine1',
  'wind turbine': 'WindTurbine1',
  'windturbine': 'WindTurbine1',
  'windturbine1': 'WindTurbine1',
  '太阳能': 'SolarPanel1',
  '太阳能板': 'SolarPanel1',
  'solar': 'SolarPanel1',
  'solar panel': 'SolarPanel1',
  'solarpanel': 'SolarPanel1',
  'solarpanel1': 'SolarPanel1',
  '核反应堆': 'NuclearReactor1',
  'nuclear reactor': 'NuclearReactor1',
  '聚变发电机': 'FusionGenerator1',
  'fusion generator': 'FusionGenerator1',
  '储物箱': 'Container1',
  '箱子': 'Container1',
  'container': 'Container1',
  'chest': 'Container1',
  'container1': 'Container1',
  '储物柜': 'Locker1',
  'locker': 'Locker1',
  'locker1': 'Locker1',
  '钻机': 'Drill0',
  'drill': 'Drill0',
  'drill0': 'Drill0',
  '加热器': 'Heater1',
  'heater': 'Heater1',
  'heater1': 'Heater1',
  '造氧管': 'Vegetube1',
  '植物管': 'Vegetube1',
  'vegetube': 'Vegetube1',
  'vegetube1': 'Vegetube1',
  '合成站': 'CraftStation1',
  '工作台': 'CraftStation1',
  'craft station': 'CraftStation1',
  'craftstation': 'CraftStation1',
  'craftstation1': 'CraftStation1',
  '信标': 'Beacon1',
  'beacon': 'Beacon1',
  'beacon1': 'Beacon1',
  '集水器': 'WaterCollector1',
  'water collector': 'WaterCollector1',
  'watercollector': 'WaterCollector1',
  'watercollector1': 'WaterCollector1',
  '矿机': 'OreExtractor1',
  '采矿机': 'OreExtractor1',
  'ore extractor': 'OreExtractor1',
  'oreextractor': 'OreExtractor1',
  'oreextractor1': 'OreExtractor1',
  '灯': 'Light1',
  '照明灯': 'Light1',
  'light': 'Light1',

  // 严格禁止建造：房屋 / 居住舱壳体 / 墙 / 门 / 窗 / 屋顶 / 穹顶 / 走廊 / 梯子
  '居住舱': 'Pod',
  '生活舱': 'LivingCompartment',
  '房子': 'LivingCompartment',
  '房屋': 'LivingCompartment',
  '基地房': 'LivingCompartment',
  '房间': 'Room',
  'living compartment': 'LivingCompartment',
  'pod': 'Pod',
  'room': 'Room',
  '门': 'Door',
  'door': 'Door',
  '玻璃门': 'GlassDoor',
  'glass door': 'GlassDoor',
  '窗': 'Window',
  '窗户': 'Window',
  'window': 'Window',
  '墙': 'Wall',
  '墙壁': 'Wall',
  'wall': 'Wall',
  '玻璃墙': 'GlassWall',
  'glass wall': 'GlassWall',
  '屋顶': 'Roof',
  'roof': 'Roof',
  '穹顶': 'Biodome',
  '生态穹顶': 'Biodome',
  'biodome': 'Biodome',
  'dome': 'Dome',
  '走廊': 'Corridor',
  'corridor': 'Corridor',
  '梯子': 'Ladder',
  'ladder': 'Ladder',
};

/** 严格禁止的房屋/居住舱壳体前缀（优先校验，命中即拒）。 */
const PC_BUILD_DENY_PREFIXES: readonly string[] = [
  'Pod',
  'LivingCompartment',
  'Door',
  'Window',
  'Wall',
  'Roof',
  'Biodome',
  'Corridor',
  'Ladder',
  'Room',
  'GlassWall',
  'GlassDoor',
  'Dome',
];

/** 允许建造的户外地基/平台/楼梯精确或前缀白名单。 */
const PC_FOUNDATION_PREFIXES: readonly string[] = [
  'FoundationGrid',
  'FoundationAngle',
  'Foundation',
  'Floor',
  'Stairs',
  'Platform',
];

/** 允许建造的基础户外设施/发电/储物/机器前缀白名单。 */
const PC_OUTDOOR_FACILITY_PREFIXES: readonly string[] = [
  'WindTurbine',
  'SolarPanel',
  'NuclearReactor',
  'Container',
  'Chest',
  'Drill',
  'Heater',
  'Vegetube',
  'CraftStation',
  'Beacon',
  'WaterCollector',
  'OreExtractor',
  'FusionGenerator',
  'Locker',
  'Light',
];

function startsWithPrefixIgnoreCase(value: string, prefixes: readonly string[]): boolean {
  const lower = value.toLowerCase();
  return prefixes.some((prefix) => lower.startsWith(prefix.toLowerCase()));
}

/**
 * 将中英文别名、空格/大小写变体归一为 Planet Crafter 规范 Item/Group ID。
 * 未命中别名表时保留去首尾空白后的原始字符串。
 */
export function resolvePcItemAlias(itemId: string): string {
  const trimmed = itemId.trim();
  if (trimmed === '') return '';
  const directLower = trimmed.toLowerCase();
  const mapped = PC_ITEM_ALIAS_MAP[directLower] ?? PC_ITEM_ALIAS_MAP[trimmed];
  if (mapped !== undefined) return mapped;
  const compact = directLower.replace(/\s+/g, ' ');
  const compactMapped = PC_ITEM_ALIAS_MAP[compact];
  if (compactMapped !== undefined) return compactMapped;
  return trimmed;
}

/**
 * 校验建造目标是否满足「仅限户外地基与基础户外设施/发电/储物，严禁建房/居住舱壳体」护栏。
 */
export function validatePcBuildTarget(itemId: string): PcBuildValidationResult {
  const rawTrimmed = typeof itemId === 'string' ? itemId.trim() : '';
  if (rawTrimmed === '') {
    return {
      ok: false,
      resolvedItemId: '',
      reason: '建造目标 itemId 不能为空；请指定允许的户外地基或基础户外设施 ID',
    };
  }

  const resolved = resolvePcItemAlias(rawTrimmed);

  // 1. 先检查严格禁止列表（包括对原词与归一词的检查）
  if (
    startsWithPrefixIgnoreCase(resolved, PC_BUILD_DENY_PREFIXES) ||
    startsWithPrefixIgnoreCase(rawTrimmed, PC_BUILD_DENY_PREFIXES)
  ) {
    return {
      ok: false,
      resolvedItemId: resolved,
      reason: `安全护栏已拒绝建造「${rawTrimmed}」（归一 ID: ${resolved}）：禁止建造居住舱、房屋壳体、墙、门、窗、屋顶、穹顶、走廊或梯子，请交由主人亲自布局基地建筑`,
    };
  }

  // 2. 检查户外地基/平台白名单
  if (startsWithPrefixIgnoreCase(resolved, PC_FOUNDATION_PREFIXES)) {
    return { ok: true, resolvedItemId: resolved, category: 'foundation' };
  }

  // 3. 检查基础户外设施/发电/储物白名单
  if (startsWithPrefixIgnoreCase(resolved, PC_OUTDOOR_FACILITY_PREFIXES)) {
    return { ok: true, resolvedItemId: resolved, category: 'outdoor_facility' };
  }

  // 4. 默认拒绝未在白名单内的未知目标
  return {
    ok: false,
    resolvedItemId: resolved,
    reason: `安全护栏已拒绝建造「${rawTrimmed}」（归一 ID: ${resolved}）：该目标不在允许的户外地基/基础户外设施白名单内（仅允许地基、平台、楼梯、风电、太阳能、核/聚变发电、储物箱/柜、钻机、加热器、造氧管、合成站、信标、集水器、矿机与照明灯）`,
  };
}
