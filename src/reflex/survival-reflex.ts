/**
 * Planet Crafter 四维生存反射检测器（低氧 / 低水 / 低血 / 环境伤害 / 基地断电 / 陨石雨预警）。
 */

import type { PcDamageType, PcWorldSnapshot } from '../connection/bridge-protocol.js';
import { DEFAULT_PC_ENV_DAMAGE_THRESHOLD } from '../config-schema.js';

export interface PcReflexThresholds {
  readonly lowOxygen: number;
  readonly lowThirst: number;
  readonly lowHealth: number;
  readonly envDamage?: number;
}

export type PcReflexAlertKind =
  | 'low_oxygen'
  | 'low_thirst'
  | 'low_health'
  | 'env_damage'
  | 'power_blackout'
  | 'meteor_rain';

export interface PcReflexAlert {
  readonly kind: PcReflexAlertKind;
  readonly summary: string;
}

function formatDamageTypeLabel(kind: PcDamageType | undefined): string {
  if (kind === 'toxic') return '毒性环境';
  if (kind === 'lightning') return '雷电';
  return '环境伤害';
}

export class PcSurvivalReflex {
  readonly #thresholds: PcReflexThresholds;
  readonly #envDamageThreshold: number;
  readonly #lastAlertAt = new Map<PcReflexAlertKind, number>();

  constructor(thresholds: PcReflexThresholds) {
    this.#thresholds = thresholds;
    this.#envDamageThreshold = thresholds.envDamage ?? DEFAULT_PC_ENV_DAMAGE_THRESHOLD;
  }

  evaluate(snap: PcWorldSnapshot, nowMs: number, cooldownMs = 20_000): readonly PcReflexAlert[] {
    const alerts: PcReflexAlert[] = [];
    const check = (
      kind: PcReflexAlertKind,
      active: boolean,
      summary: string,
    ): void => {
      if (!active) {
        this.#lastAlertAt.delete(kind);
        return;
      }
      const prev = this.#lastAlertAt.get(kind) ?? Number.NEGATIVE_INFINITY;
      if (nowMs - prev >= cooldownMs) {
        this.#lastAlertAt.set(kind, nowMs);
        alerts.push({ kind, summary });
      }
    };

    const v = snap.vitals;
    const damages = v.damages ?? 0;
    const dmgLabel = formatDamageTypeLabel(v.damagesType);
    const shelterNote = v.autoShelterActive === true ? '（正在自动回舱避险）' : '';

    check(
      'low_oxygen',
      !v.inHabitat && v.oxygen <= this.#thresholds.lowOxygen,
      `舱外氧气偏低（剩 ${Math.round(v.oxygen)}）${shelterNote}，建议尽快返回最近加压舱或使用氧气瓶`,
    );
    check(
      'low_thirst',
      v.thirst <= this.#thresholds.lowThirst,
      `口渴度偏低（剩 ${Math.round(v.thirst)}），需要喝水瓶补充水分`,
    );
    check(
      'low_health',
      v.health <= this.#thresholds.lowHealth,
      `生命值偏低（剩 ${Math.round(v.health)}）${shelterNote}，注意补充状态或回舱休整`,
    );
    check(
      'env_damage',
      damages >= this.#envDamageThreshold,
      `累计${dmgLabel}较高（${Math.round(damages)}/${Math.round(v.maxDamages ?? 100)}）${shelterNote}，请尽快进入加压舱或远离危险区域`,
    );
    check(
      'power_blackout',
      snap.terraforming.blackout || snap.terraforming.powerProduced < snap.terraforming.powerConsumed,
      '基地电力不足发生断电，需检查发电机并避免继续增加高耗能设备',
    );
    check(
      'meteor_rain',
      snap.isRainingMeteor,
      `正在发生陨石雨${shelterNote}，户外注意躲避落石并留意稀有掉落矿`,
    );

    return alerts;
  }

  formatViewLine(snap: PcWorldSnapshot): string | null {
    const v = snap.vitals;
    const issues: string[] = [];
    if (v.autoShelterActive === true) {
      issues.push('正在自动回舱避险');
    }
    if (!v.inHabitat && v.oxygen <= this.#thresholds.lowOxygen) {
      issues.push(`舱外低氧(${Math.round(v.oxygen)})`);
    }
    if (v.thirst <= this.#thresholds.lowThirst) {
      issues.push(`缺水(${Math.round(v.thirst)})`);
    }
    if (v.health <= this.#thresholds.lowHealth) {
      issues.push(`低血(${Math.round(v.health)})`);
    }
    const damages = v.damages ?? 0;
    if (damages >= this.#envDamageThreshold) {
      const dmgLabel = formatDamageTypeLabel(v.damagesType);
      issues.push(`${dmgLabel}(${Math.round(damages)})`);
    }
    if (snap.terraforming.blackout) {
      issues.push('基地停电');
    }
    if (snap.isRainingMeteor) {
      issues.push('陨石雨');
    }
    return issues.length > 0 ? `- 生存警示：${issues.join('｜')}` : null;
  }

  reset(): void {
    this.#lastAlertAt.clear();
  }
}
