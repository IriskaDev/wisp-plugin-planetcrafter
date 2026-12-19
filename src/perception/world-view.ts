/**
 * `pc-world-view` 纯只读视野渲染器（Protocol v1.1）。
 *
 * 将 BepInEx Mod 推送的 `PcWorldSnapshot` 转为自然、精炼、确定性的中文状态上下文，
 * 供主循环每轮直接阅读，对齐 `wisp-plugin-minecraft` 的 `mc-world-view` 风格。
 */

import type { PcWorldSnapshot, Vec3 } from '../connection/bridge-protocol.js';

export function formatPcBearingCn(from: Vec3, to: Vec3): string {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  if (Math.hypot(dx, dz) < 0.75) return '脚边';
  const ew = Math.abs(dx) >= 0.4 * Math.abs(dz) ? (dx > 0 ? '东' : '西') : '';
  const ns = Math.abs(dz) >= 0.4 * Math.abs(dx) ? (dz > 0 ? '北' : '南') : '';
  return `${ew}${ns}` || '附近';
}

function fmtPct(cur: number, max: number): string {
  const safeMax = max > 0 ? max : 100;
  return `${Math.round(cur)}/${Math.round(safeMax)}`;
}

function formatCompletionPct(val: number): string {
  if (!Number.isFinite(val)) return '';
  const pct = val <= 1 && val >= 0 ? val * 100 : val;
  return `${Math.max(0, Math.min(100, Math.round(pct)))}%`;
}

const WEATHER_LABELS_CN: Readonly<Record<string, string>> = {
  clear: '晴朗',
  meteor_shower: '流星雨',
  storm: '风暴',
  rain: '降雨',
  overcast: '阴天',
};

function formatWeatherLabel(raw: string): string {
  const key = raw.trim().toLowerCase();
  return WEATHER_LABELS_CN[key] ?? raw;
}

export interface PcWorldViewInput {
  readonly username: string;
  readonly runtimeStateLabel: string;
  readonly snapshot: PcWorldSnapshot | null;
  readonly reflexSummaryLine?: string | null;
  readonly recentChatLine?: string | null;
}

export function renderPcWorldView(input: PcWorldViewInput): string {
  const snap = input.snapshot;
  const lines: string[] = [];
  lines.push(`### Planet Crafter 当前世界视野（宇航员：${input.username}）`);
  lines.push(`- 运行状态：${input.runtimeStateLabel}`);

  if (snap === null) {
    lines.push('- 当前感知：等待 BepInEx 桥接 Mod 推送首个世界快照...');
    return lines.join('\n');
  }

  const v = snap.vitals;
  const posText = `(${Math.round(v.position.x)}, ${Math.round(v.position.y)}, ${Math.round(v.position.z)})`;
  const envLabel = v.inHabitat
    ? '加压舱室内（不耗氧）'
    : v.inWater
      ? '户外水中'
      : '户外荒原';

  const dmgTypeTag =
    v.damagesType === 'toxic'
      ? '·毒性'
      : v.damagesType === 'lightning'
        ? '·雷电'
        : '';
  const dmgText =
    v.damages !== undefined
      ? `｜环境伤害 ${fmtPct(v.damages, v.maxDamages ?? 100)}${dmgTypeTag}`
      : '';
  const shelterTag = v.autoShelterActive === true ? '｜正在自动回舱避险' : '';

  lines.push(
    `- 自身体征：氧气 ${fmtPct(v.oxygen, v.maxOxygen)}｜水分 ${fmtPct(v.thirst, v.maxThirst)}｜生命 ${fmtPct(v.health, v.maxHealth)}${dmgText}${shelterTag}｜所处环境：${envLabel}｜坐标 ${posText}`,
  );

  const tf = snap.terraforming;
  const netPower = Math.round(tf.powerProduced - tf.powerConsumed);
  const powerState = tf.blackout || netPower < 0
    ? `电力不足（缺口 ${Math.abs(netPower)}，基地停电中）`
    : `供电充足（富余 +${netPower}）`;
  const nextStageTag =
    tf.nextStageLabel
      ? `｜下阶段：${tf.nextStageLabel}${
          tf.nextStageCompletion !== null && tf.nextStageCompletion !== undefined
            ? `(${formatCompletionPct(tf.nextStageCompletion)})`
            : ''
        }`
      : '';
  const weatherParts: string[] = [];
  if (snap.weatherLabel) weatherParts.push(formatWeatherLabel(snap.weatherLabel));
  if (snap.isRainingMeteor && !weatherParts.includes('流星雨')) {
    weatherParts.push('当前正发生陨石雨');
  }
  const weatherTag = weatherParts.length > 0 ? `｜天气：${weatherParts.join('、')}` : '';

  lines.push(
    `- 行星改造与电网：存档「${snap.saveName}」(${snap.planetId})｜阶段：${tf.stageLabel}${nextStageTag}｜Ti ${tf.ti.toLocaleString('en-US')}｜${powerState}${weatherTag}`,
  );

  if (snap.activeAction) {
    const progressText = snap.activeAction.progress ? `（${snap.activeAction.progress}）` : '';
    lines.push(`- 当前动作：${snap.activeAction.label}${progressText}`);
  }

  if (input.reflexSummaryLine) {
    lines.push(input.reflexSummaryLine);
  }

  if (snap.nearbyPlayers.length > 0) {
    const pText = snap.nearbyPlayers
      .slice(0, 6)
      .map((p) => {
        const tag = p.isHost ? '主人' : p.isCompanion ? '伙伴' : '玩家';
        const dir = formatPcBearingCn(v.position, p.position);
        const hab = p.inHabitat ? '舱内' : '户外';
        return `${p.name}(${tag}/${hab}/${dir}约${Math.round(p.distance)}m)`;
      })
      .join('、');
    lines.push(`- 周围人员：${pText}`);
  } else {
    lines.push('- 周围人员：视野内暂无其他人员');
  }

  if (snap.nearbyResources.length > 0) {
    const resText = snap.nearbyResources
      .slice(0, 8)
      .map((r) => `${r.displayName}(${formatPcBearingCn(v.position, r.position)}约${Math.round(r.distance)}m)`)
      .join('、');
    lines.push(`- 附近可采矿物/资源：${resText}`);
  } else {
    lines.push('- 附近可采矿物/资源：近距离暂无露头矿物');
  }

  if (snap.nearbyContainers.length > 0) {
    const boxText = snap.nearbyContainers
      .slice(0, 6)
      .map((c) => {
        const base = `${c.label}[${c.usedSlots}/${c.totalSlots}](${formatPcBearingCn(v.position, c.position)}约${Math.round(c.distance)}m)`;
        if (c.previewItems && c.previewItems.length > 0) {
          const preview = c.previewItems
            .slice(0, 3)
            .map((it) => `${it.displayName}×${it.count}`)
            .join('/');
          return `${base}<${preview}>`;
        }
        return base;
      })
      .join('、');
    lines.push(`- 附近储物箱/柜：${boxText}`);
  }

  if (snap.nearbyStructures.length > 0) {
    const strText = snap.nearbyStructures
      .slice(0, 6)
      .map((s) => `${s.label}(${formatPcBearingCn(v.position, s.position)}约${Math.round(s.distance)}m)`)
      .join('、');
    lines.push(`- 附近建筑/设施：${strText}`);
  }

  const invCount = snap.backpack.reduce((sum, item) => sum + item.count, 0);
  if (snap.backpack.length > 0) {
    const invSummary = snap.backpack
      .slice(0, 8)
      .map((i) => `${i.displayName}×${i.count}`)
      .join('、');
    lines.push(`- 随身背包（${invCount}/${snap.backpackCapacity} 格）：${invSummary}`);
  } else {
    lines.push(`- 随身背包：空（0/${snap.backpackCapacity} 格）`);
  }

  if (input.recentChatLine) {
    lines.push(input.recentChatLine);
  }

  return lines.join('\n');
}
