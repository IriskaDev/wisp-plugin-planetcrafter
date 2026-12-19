/**
 * Planet Crafter 分层按需 Playbook 提供器与离线/在线百科检索（实现 `@wisp/play-api` `GamePlaybookProvider`）。
 */

import {
  PLAY_PLAYBOOK_SEARCH_MAX_ENTRIES,
  type GamePlaybookProvider,
  type PlaybookIndex,
  type PlaybookSearchEntry,
  type PlaybookSearchResult,
  type PlaybookSection,
} from '@wisp/play-api';
import type { PcCatalogResult } from './connection/bridge-protocol.js';

export type PcCatalogRuntimeLookup = (
  entityId: string,
) =>
  | {
      readonly isLive: boolean;
      queryCatalog(
        query: string,
        limit?: number,
        unlockedOnly?: boolean,
      ): Promise<PcCatalogResult | null>;
    }
  | undefined;

const PC_PLAYBOOK_GUARDRAILS: readonly string[] = [
  '本插件通过本地 BepInEx 桥接 Mod 接入主机存档；所有游玩动作均受急停屏障保护。',
  '建造红线：pc_build 仅允许户外地基/平台/楼梯与基础户外设施（发电/储物/钻机/加热器/造氧管/合成站/信标/集水器/矿机/灯），严禁建造居住舱/房屋/墙/门/窗/屋顶/穹顶/走廊/梯子，且不提供任何拆除功能。',
  '四维生存：舱外低氧、缺水、低血或环境伤害（毒性/雷电）偏高时优先回舱或调用 pc_use 消耗补给；基地停电优先汇报或补充户外发电。',
  '异步行动：pc_move 与 pc_gather 为非阻塞派发，派发后可静默等待 action_done 通知，不要连续轮询。',
  '游戏内沟通调用 pc_say，桌面私聊用 ui_say；多人说话先判断是否是对自己说的，无需回应则 stay_silent。',
  '物品与资源名对外用自然中文口语表达，具体配方/物品 ID 参数在调用工具时填写；可用 pc_note 记录矿点与基地地标。',
];

const PC_PLAYBOOK_SECTIONS: Readonly<Record<string, PlaybookSection>> = {
  modes_overview: {
    sectionId: 'modes_overview',
    title: '常用工具与协作行动概览（12 工具）',
    relatedSections: ['survival_and_power', 'outdoor_building_rules', 'gathering_and_storage'],
    content: [
      'Planet Crafter 提供 11 个核心工具 + 1 个条件视觉工具：',
      '- `pc_observe`：按需刷新最新世界快照（四维体征、Ti 与下阶段进度、天气、周边矿物/储物箱/设施）。',
      '- `pc_move`（非阻塞）：前往指定坐标（`{ x, y, z }`）或跟随主机玩家（`mode="follow"`）。',
      '- `pc_gather`（非阻塞）：搜寻并采集指定矿物（支持中文/英文别名，如 铁/iron、钴/cobalt）。',
      '- `pc_storage`：查看、存入或取出附近储物箱/柜内物品。',
      '- `pc_craft`：使用随身/工作台配方合成补给与基础道具。',
      '- `pc_build`：仅放置户外地基与基础户外设施/发电/储物/机器（严禁建房/居住舱壳体）。',
      '- `pc_use`：消耗水瓶/氧气瓶/食物（`consume`）、抚摸宠物（`pet`）或播放动作表情（`emote`）。',
      '- `pc_note`：保存、查询或删除当前存档的世界地标/矿点/箱柜笔记。',
      '- `pc_say`：在游戏内聊天气泡/公屏发送简短中文回复。',
      '- `pc_stop` / `pc_status`：立即停止当前行动或查看会话状态。',
      '- `pc_vision_look`（启用视觉时挂载）：抓拍第一/第三人称画面观察周围地形与建筑。',
    ].join('\n'),
  },
  outdoor_building_rules: {
    sectionId: 'outdoor_building_rules',
    title: '户外建造安全边界',
    relatedSections: ['modes_overview', 'survival_and_power'],
    content: [
      '允许建造（白名单）：',
      '- 地基与平台：`FoundationGrid`、`Foundation`、`Floor`、`Platform`、`Stairs`、`FoundationAngle`。',
      '- 基础户外设施/发电/储物：`WindTurbine*`、`SolarPanel*`、`NuclearReactor*`、`FusionGenerator*`、`Container*`、`Locker*`、`Chest*`、`Drill*`、`Heater*`、`Vegetube*`、`CraftStation*`、`Beacon*`、`WaterCollector*`、`OreExtractor*`、`Light*`。',
      '严格禁止建造（先查黑名单，命中直接拒绝）：',
      '- `Pod*`、`LivingCompartment*`、`Room*`、`Door*`、`GlassDoor*`、`Wall*`、`GlassWall*`、`Window*`、`Roof*`、`Biodome*`、`Dome*`、`Corridor*`、`Ladder*`。',
      '- 本插件**不提供任何拆除/拆解（deconstruct）工具**，基地建筑布局与改造请始终交由主人决定。',
    ].join('\n'),
  },
  survival_and_power: {
    sectionId: 'survival_and_power',
    title: '四维生存指标与基地电力常识',
    relatedSections: ['modes_overview', 'terraforming_and_coop'],
    content: [
      '1. 氧气管理：进入带门居住舱（`inHabitat=true`）后氧气自动回满且不消耗；户外低氧可调 `pc_use(action="consume", itemId="OxygenCapsule1")`。',
      '2. 水分管理：采集冰（`Ice`）可在合成站制成水瓶（`WaterBottle1`）；口渴偏低及时饮用。',
      '3. 生命与环境伤害：毒性大气或雷电会累计 `damages`（`damagesType`）；触发自动回舱避险（`autoShelterActive=true`）时勿强行外出远行。',
      '4. 电网管理：任何发电 < 耗电会导致全星球机器与造水/造氧停摆（`blackout=true`），缺电时优先补风电/太阳能并提醒主人。',
    ].join('\n'),
  },
  gathering_and_storage: {
    sectionId: 'gathering_and_storage',
    title: '前期核心矿物分布、装箱与地标笔记',
    relatedSections: ['modes_overview', 'terraforming_and_coop'],
    content: [
      '- 铁（Iron）、钛（Titanium）、硅（Silicon）、钴（Cobalt）、镁（Magnesium）、冰（Ice）散布在荒原与谷地地表，可用 `pc_gather` 直接拾取。',
      '- 铝（Aluminium）、铱（Iridium）、铀（Uranium）、锇（Osmium）、硫（Sulfur）、沸石（Zeolite）分布在特定山谷/洞穴/矿区。',
      '- 发现高价值矿脉或常用储物箱时，使用 `pc_note(action="upsert", key="ore/iridium-east", value="...")` 记录位置，便于后续快速回访。',
    ].join('\n'),
  },
  terraforming_and_coop: {
    sectionId: 'terraforming_and_coop',
    title: '行星改造阶段与主机协同分工',
    relatedSections: ['modes_overview', 'survival_and_power', 'outdoor_building_rules'],
    content: [
      'The Planet Crafter 的核心推进主线是提升改造指数（Ti = 氧气 O2 + 热量 Heat + 气压 Pressure + 生物量 Biomass）：',
      '- 荒芜地表 → 蓝天 → 云层 → 雨水 → 液态水 → 湖泊 → 苔藓 → 植物群 → 树木 → 昆虫 → 呼吸大气 等阶段依次解锁新蓝图；',
      '- 主机玩家负责居住舱与基地结构布局，伙伴负责跑腿扫矿、补给箱整理、户外发电扩建、气象/停电提醒、视觉侦察与地标记录。',
    ].join('\n'),
  },
  chat_etiquette: {
    sectionId: 'chat_etiquette',
    title: '公屏对话、动作互动与静默准则',
    relatedSections: ['modes_overview'],
    content: [
      '1. 全程 Tool-Only 输出：游戏内发言必须调用 `pc_say`；桌面端聊天调 `ui_say`。',
      '2. 若主机只点名另一位伙伴且无需你补充，调用 `stay_silent` 不抢话。',
      '3. 汇报矿点或进度时附带方向与大致距离（如“东边约 25 米”），适时用 `pc_use(action="emote")` 增加互动感。',
      '4. 派发异步移动/采集后，若是自动观察触发且无需额外播报，可静默等待 `action_done` 唤醒。',
    ].join('\n'),
  },
};

const PC_PLAYBOOK_TOPICS = Object.values(PC_PLAYBOOK_SECTIONS).map((s) => ({
  sectionId: s.sectionId,
  title: s.title,
  summary: s.title,
}));

interface StaticWikiRecord {
  readonly id: string;
  readonly title: string;
  readonly keywords: readonly string[];
  readonly summary: string;
  readonly content: string;
  readonly relatedSections: readonly string[];
}

const STATIC_PC_ENCYCLOPEDIA: readonly StaticWikiRecord[] = [
  {
    id: 'mineral:iron',
    title: '铁 (Iron)',
    keywords: ['iron', '铁', '矿', '地基', 'foundation'],
    summary: '最基础通用金属，广泛分布于初始荒原与几乎所有地形。',
    content: '用途：地基、储物箱、风力发电机、钻机、加热器等核心前期建筑必用材料。建议随时储备 1 整箱。',
    relatedSections: ['gathering_and_storage'],
  },
  {
    id: 'mineral:cobalt',
    title: '钴 (Cobalt)',
    keywords: ['cobalt', '钴', '氧气瓶', 'oxygen'],
    summary: '蓝色矿石，合成氧气瓶与太阳能发电设施的核心材料。',
    content: '常见配方：氧气瓶（Cobalt×2）｜太阳能板 T1（Iron + Titanium + Silicon + Cobalt×2）。',
    relatedSections: ['survival_and_power', 'gathering_and_storage'],
  },
  {
    id: 'mineral:titanium',
    title: '钛 (Titanium)',
    keywords: ['titanium', '钛', '钻机', 'drill', 'container'],
    summary: '高强度基础金属，地表随处可见。',
    content: '常见配方：钻机、加热器、造氧管、背包升级、氧气罐扩容均大量需求钛。',
    relatedSections: ['gathering_and_storage'],
  },
  {
    id: 'mineral:silicon',
    title: '硅 (Silicon)',
    keywords: ['silicon', '硅', '芯片', 'solar', '太阳能'],
    summary: '深灰/晶体状基础矿石，电子元件与太阳能板必用。',
    content: '常见配方：太阳能板、合成站、信标、加热器、通信天线等。',
    relatedSections: ['gathering_and_storage'],
  },
  {
    id: 'mineral:magnesium',
    title: '镁 (Magnesium)',
    keywords: ['magnesium', '镁', 'vegetube', '造氧管'],
    summary: '灰白色基础矿物，多用于造氧管、背包与基础设备。',
    content: '常见配方：造氧管 T1（Iron + Ice + Magnesium）｜硅与镁配合打造早期生存装备。',
    relatedSections: ['gathering_and_storage'],
  },
  {
    id: 'mineral:ice',
    title: '冰 (Ice)',
    keywords: ['ice', '冰', '水瓶', 'water', '水分', '口渴'],
    summary: '前期唯一稳定淡水来源，液态水阶段前务必多囤。',
    content: '常见配方：水瓶（Ice×1）｜造氧管 T1。若星球升温至液态水阶段，户外冰块会逐步融化，需尽早建集水器。',
    relatedSections: ['survival_and_power'],
  },
  {
    id: 'mineral:aluminium',
    title: '铝 (Aluminium)',
    keywords: ['aluminium', 'aluminum', '铝', '合金', 'alloy'],
    summary: '中前期关键稀有金属，多见于铝山丘/灰色尖柱谷地。',
    content: '用途：超合金、高阶背包、大储物柜、T2/T3 发电机与矿机核心原料。',
    relatedSections: ['gathering_and_storage'],
  },
  {
    id: 'mineral:iridium',
    title: '铱 (Iridium)',
    keywords: ['iridium', '铱', '加热器', 'heater', 'rod'],
    summary: '发光赤红色矿物，分布于铱洞穴及陨石雨掉落。',
    content: '用途：合成铱棒（Iridium×9），打造高阶加热器、核电配套与火箭引擎。',
    relatedSections: ['gathering_and_storage'],
  },
  {
    id: 'mineral:uranium',
    title: '铀 (Uranium)',
    keywords: ['uranium', '铀', '核反应堆', 'nuclear', '电力'],
    summary: '绿色发光稀有矿，核反应堆能源核心。',
    content: '用途：合成铀棒（Uranium×9），用于 NuclearReactor 解决中期基地断电瓶颈。',
    relatedSections: ['survival_and_power'],
  },
  {
    id: 'mineral:osmium',
    title: '锇 (Osmium)',
    keywords: ['osmium', '锇', '矿机', 'ore extractor'],
    summary: '蓝白色高阶矿石，多藏于需融冰后开放的洞穴中。',
    content: '用途：矿机（OreExtractor）、T2/T3 高阶设施与聚变设备核心原料。',
    relatedSections: ['gathering_and_storage'],
  },
  {
    id: 'mineral:sulfur',
    title: '硫 (Sulfur)',
    keywords: ['sulfur', '硫', '硫磺', '炸药', '肥料'],
    summary: '黄色晶体矿物，常见于硫磺峡谷与洞穴。',
    content: '用途：肥料、炸药、生物量与中期化合配方必备。',
    relatedSections: ['gathering_and_storage'],
  },
  {
    id: 'mineral:zeolite',
    title: '沸石 (Zeolite)',
    keywords: ['zeolite', '沸石', '净化', '生物量'],
    summary: '白色珊瑚状高阶矿，苔藓阶段后常见于洞穴与巨树附近。',
    content: '用途：净化器、树种扩散器、高阶造氧与脉冲星石英合成。',
    relatedSections: ['terraforming_and_coop'],
  },
  {
    id: 'mineral:alloy',
    title: '超合金 (Super Alloy)',
    keywords: ['alloy', 'super alloy', '超合金', '合金'],
    summary: '由 6 种基础矿 + 铝合成的高强度复合金属。',
    content: '合成：Iron + Titanium + Silicon + Cobalt + Magnesium + Aluminium → Super Alloy。大量用于高阶机器与发电。',
    relatedSections: ['outdoor_building_rules'],
  },
  {
    id: 'recipe:power_wind',
    title: '风力发电机 T1 (WindTurbine1)',
    keywords: ['wind', 'turbine', 'windturbine1', '风力发电机', '风电', '电力', 'power', '发电'],
    summary: '前期最便宜的稳定电力来源，可户外直接放置。',
    content: '配方：Iron×1（提供基础电力 +1.2 kW，可被 pc_build 安全建造）。',
    relatedSections: ['outdoor_building_rules', 'survival_and_power'],
  },
  {
    id: 'recipe:power_solar',
    title: '太阳能板 T1 (SolarPanel1)',
    keywords: ['solar', 'solarpanel1', '太阳能', '太阳能板', '电力', 'power', '发电'],
    summary: '高效户外发电设施，可解决早期停电问题。',
    content: '配方：Cobalt×2 + Iron×1 + Magnesium×1 + Silicon×1（可被 pc_build 安全建造）。',
    relatedSections: ['outdoor_building_rules', 'survival_and_power'],
  },
  {
    id: 'recipe:storage_container',
    title: '储物箱 (Container1)',
    keywords: ['container', 'container1', 'chest', '储物箱', '箱子', '整理'],
    summary: '基础收纳箱，可放置于基地外地基或平台。',
    content: '配方：Iron×1（可被 pc_build 安全建造）。配合 pc_storage 可实现矿物分类归档。',
    relatedSections: ['outdoor_building_rules', 'gathering_and_storage'],
  },
  {
    id: 'recipe:foundation',
    title: '地基网格 (FoundationGrid)',
    keywords: ['foundation', 'foundationgrid', '地基', '平台', '楼梯'],
    summary: '户外平整平台与设备阵列铺设基础。',
    content: '配方：Iron×1。pc_build 允许建造地基、平台与楼梯，但严禁建造居住舱/墙/门/窗/屋顶/穹顶。',
    relatedSections: ['outdoor_building_rules'],
  },
  {
    id: 'recipe:supplies',
    title: '氧气瓶 / 水瓶 / 太空食品',
    keywords: ['waterbottle1', 'oxygencapsule1', 'astrofood', '水瓶', '氧气瓶', '太空食品', '食物', '口粮', '补给'],
    summary: '随身生存消耗品，可用 pc_use(action="consume", itemId=...) 使用。',
    content: 'WaterBottle1（Ice×1）回复水分；OxygenCapsule1（Cobalt×2）回复氧气；Astrofood 回复生命/饥饿状态。',
    relatedSections: ['survival_and_power'],
  },
  {
    id: 'terraforming:stages',
    title: '行星改造阶段 (Terraforming Stages)',
    keywords: ['ti', 'terraforming', 'stage', '阶段', '蓝天', '液态水', '苔藓', '湖泊', '改造'],
    summary: '总 Ti = O2 + Heat + Pressure + Biomass，推动星球生态演进。',
    content: '主要阶段依次为：荒芜地表 → 蓝天 → 云层 → 雨水 → 液态水 → 湖泊 → 苔藓 → 植物群 → 树木 → 昆虫 → 呼吸大气。',
    relatedSections: ['terraforming_and_coop'],
  },
];

function searchStaticEncyclopedia(query: string): PlaybookSearchEntry[] {
  const normalized = query.trim().toLowerCase();
  if (normalized === '') return [];
  const tokens = normalized.split(/[\s,，、/]+/).filter((t) => t.length > 0);
  const scored: { entry: PlaybookSearchEntry; score: number }[] = [];

  for (const rec of STATIC_PC_ENCYCLOPEDIA) {
    let score = 0;
    const haystack = `${rec.id} ${rec.title} ${rec.summary} ${rec.content} ${rec.keywords.join(' ')}`.toLowerCase();
    for (const token of tokens) {
      if (rec.keywords.some((k) => k.toLowerCase() === token)) {
        score += 10;
      } else if (rec.title.toLowerCase().includes(token) || rec.id.toLowerCase().includes(token)) {
        score += 6;
      } else if (haystack.includes(token)) {
        score += 2;
      }
    }
    if (score > 0) {
      scored.push({
        score,
        entry: {
          id: rec.id,
          title: rec.title,
          summary: rec.summary,
          content: rec.content,
          relatedSections: rec.relatedSections,
        },
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, PLAY_PLAYBOOK_SEARCH_MAX_ENTRIES).map((s) => s.entry);
}

export function createPcPlaybookProvider(
  getRuntime?: PcCatalogRuntimeLookup,
): GamePlaybookProvider {
  const getIndex = (): PlaybookIndex => ({
    guardrails: PC_PLAYBOOK_GUARDRAILS,
    topics: PC_PLAYBOOK_TOPICS,
    suggestedSections: ['modes_overview', 'survival_and_power', 'outdoor_building_rules'],
  });

  const getSection = (_entityId: string, sectionId: string): PlaybookSection | null =>
    PC_PLAYBOOK_SECTIONS[sectionId] ?? null;

  const search = async (entityId: string, query: string): Promise<PlaybookSearchResult | null> => {
    const cleanQuery = query.trim();
    if (cleanQuery === '') return null;

    const runtime = getRuntime?.(entityId);
    if (runtime !== undefined && runtime.isLive) {
      try {
        const live = await runtime.queryCatalog(cleanQuery, PLAY_PLAYBOOK_SEARCH_MAX_ENTRIES);
        if (live !== null && live.entries.length > 0) {
          const entries: PlaybookSearchEntry[] = live.entries
            .slice(0, PLAY_PLAYBOOK_SEARCH_MAX_ENTRIES)
            .map((e) => {
              const parts: string[] = [];
              if (e.category) parts.push(`分类：${e.category}`);
              if (e.unlocked !== undefined) parts.push(e.unlocked ? '已解锁' : '未解锁');
              if (e.powerDelta !== undefined) parts.push(`电力 ${e.powerDelta >= 0 ? '+' : ''}${e.powerDelta}`);
              if (e.recipe && e.recipe.length > 0) {
                parts.push(
                  `配方：${e.recipe.map((r) => `${r.displayName}×${r.count}`).join(' + ')}`,
                );
              }
              if (e.description) parts.push(e.description);
              const content = parts.length > 0 ? parts.join('｜') : undefined;
              return {
                id: e.id,
                title: e.displayName,
                summary:
                  e.description ??
                  (e.unlocked !== undefined
                    ? `${e.unlocked ? '已解锁' : '未解锁'}物品/蓝图 (${e.id})`
                    : e.id),
                ...(content !== undefined ? { content } : {}),
              };
            });
          return {
            query: cleanQuery,
            entries,
            note: '数据来源：游戏内实时蓝图目录（query_catalog）',
          };
        }
      } catch {
        // 桥接不支持或查询失败时静默回落至内置离线百科
      }
    }

    const staticEntries = searchStaticEncyclopedia(cleanQuery);
    return {
      query: cleanQuery,
      entries: staticEntries,
      note:
        staticEntries.length > 0
          ? '数据来源：内置 Planet Crafter 离线百科（当前未连接实时目录或无实时命中）'
          : '内置百科未找到匹配条目，可尝试中英文矿物/设备名称（如 铁/iron、风力发电机、储物箱、水瓶）',
    };
  };

  return {
    getIndex,
    getSection,
    search,
  };
}
