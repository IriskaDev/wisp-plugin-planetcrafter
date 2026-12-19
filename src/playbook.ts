/**
 * Planet Crafter 分层按需 Playbook 提供器（实现 `@wisp/play-api` `GamePlaybookProvider`）。
 */

import type {
  GamePlaybookProvider,
  PlaybookIndex,
  PlaybookSection,
} from '@wisp/play-api';

const PC_PLAYBOOK_GUARDRAILS: readonly string[] = [
  '本插件通过本地 BepInEx 桥接 Mod 接入主机存档；所有游玩动作均受急停屏障保护。',
  '舱外低氧/低水分时优先回最近居住舱或消耗背包补给；基地断电优先补发电或汇报主人。',
  '游戏内沟通调用 pc_say，桌面私聊用 ui_say；多人说话先判断是否是对自己说的，无需回应则 stay_silent。',
  '物品与资源名对外用自然中文口语表达，具体配方/物品 ID 参数在调用工具时填写。',
];

const PC_PLAYBOOK_SECTIONS: Readonly<Record<string, PlaybookSection>> = {
  modes_overview: {
    sectionId: 'modes_overview',
    title: '常用工具与协作行动概览',
    relatedSections: ['survival_and_power', 'gathering_and_storage'],
    content: [
      'Planet Crafter 提供 8 个核心工具：',
      '- `pc_observe`：按需刷新最新世界快照（体征、改造指数 Ti、周边矿物与储物箱）。',
      '- `pc_move`：前往指定坐标（{ x, y, z }）或跟随主机玩家（mode="follow"）。',
      '- `pc_gather`：搜寻并采集指定矿物（如 iron / cobalt / silicon / magnesium / titanium / ice / aluminum 等）。',
      '- `pc_storage`：查看、存入或取出附近储物箱/柜内物品。',
      '- `pc_craft`：使用随身/工作台配方合成基础物品与工具。',
      '- `pc_say`：在游戏内聊天气泡/公屏发送简短中文回复。',
      '- `pc_stop` / `pc_status`：立即停止当前行动或查看会话状态。',
    ].join('\n'),
  },
  survival_and_power: {
    sectionId: 'survival_and_power',
    title: '氧气、水分与基地电力常识',
    relatedSections: ['modes_overview', 'terraforming_and_coop'],
    content: [
      '1. 氧气管理：进入带门居住舱（inHabitat=true）后氧气自动回满且不消耗；户外远行须留意背包备用氧气瓶。',
      '2. 水分管理：采集冰（ice）可在合成站制成水瓶；初期多囤冰块与食物以防远离基地时渴死。',
      '3. 电网管理：任何发电 < 耗电会导致整颗星球全部机器与造水/造氧机停摆（blackout=true），切忌在缺电时继续堆耗电建筑。',
    ].join('\n'),
  },
  gathering_and_storage: {
    sectionId: 'gathering_and_storage',
    title: '前期核心矿物分布与装箱整理规范',
    relatedSections: ['modes_overview', 'terraforming_and_coop'],
    content: [
      '- 铁（iron）、钛（titanium）、硅（silicon）、钴（cobalt）、镁（magnesium）、冰（ice）散布在荒原与谷地地表，可用 `pc_gather` 直接拾取。',
      '- 铝（aluminum）、铱（iridium）、铀（uranium）、锇（osmium）、沸石（zeolite）分布在特定山谷/洞穴/矿区。',
      '- 背包满或回基地后，优先按矿物种类归类存入对应的储物箱/储物柜（`pc_storage`）。',
    ].join('\n'),
  },
  terraforming_and_coop: {
    sectionId: 'terraforming_and_coop',
    title: '行星改造阶段与主机协同分工',
    relatedSections: ['survival_and_power', 'gathering_and_storage'],
    content: [
      'The Planet Crafter 的核心推进主线是提升改造指数（Ti = 氧气 O2 + 热量 Heat + 气压 Pressure + 生物量 Biomass）：',
      '- 蓝色天幕 → 液态水 → 湖泊 → 苔藓 → 植物群 → 昆虫 → 生命呼吸等阶段依次解锁新蓝图；',
      '- 主机玩家通常负责基地布局与机器建造，伙伴最擅长跑腿扫矿、补给箱分类整理、气象/停电提醒与残骸探索陪伴。',
    ].join('\n'),
  },
  chat_etiquette: {
    sectionId: 'chat_etiquette',
    title: '公屏对话与静默准则',
    relatedSections: ['modes_overview'],
    content: [
      '1. 全程 Tool-Only 输出：游戏内发言必须调用 `pc_say`；桌面端聊天调 `ui_say`。',
      '2. 若主机只点名另一位伙伴且无需你补充，调用 `stay_silent` 不抢话。',
      '3. 汇报矿点或进度时附带方向与大致距离（如“东边约 25 米”），尽量简洁自然。',
    ].join('\n'),
  },
};

const PC_PLAYBOOK_TOPICS = Object.values(PC_PLAYBOOK_SECTIONS).map((s) => ({
  sectionId: s.sectionId,
  title: s.title,
  summary: s.title,
}));

export function createPcPlaybookProvider(): GamePlaybookProvider {
  const getIndex = (): PlaybookIndex => ({
    guardrails: PC_PLAYBOOK_GUARDRAILS,
    topics: PC_PLAYBOOK_TOPICS,
    suggestedSections: ['modes_overview', 'survival_and_power'],
  });

  const getSection = (_entityId: string, sectionId: string): PlaybookSection | null =>
    PC_PLAYBOOK_SECTIONS[sectionId] ?? null;

  return {
    getIndex,
    getSection,
  };
}
