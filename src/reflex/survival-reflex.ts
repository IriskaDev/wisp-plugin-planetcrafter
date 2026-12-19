/**
 * Planet Crafter 轻量级生存反射检测器（低氧 / 低水 / 低血 / 基地断电预警）。
 */

import type { PcWorldSnapshot } from '../connection/bridge-protocol.js';

export interface PcReflexThresholds {
  readonly lowOxygen: number;
  readonly lowThirst: number;
  readonly lowHealth: number;
}

export interface PcReflexAlert {
  readonly kind: 'low_oxygen' | 'low_thirst' | 'low_health' | 'power_blackout';
  readonly summary: string;
}

export class PcSurvivalReflex {
  readonly #thresholds: PcReflexThresholds;
  readonly #lastAlertAt = new Map<PcReflexAlert['kind'], number>();

  constructor(thresholds: PcReflexThresholds) {
    this.#thresholds = thresholds;
  }

  evaluate(snap: PcWorldSnapshot, nowMs: number, cooldownMs = 20_000): readonly PcReflexAlert[] {
    const alerts: PcReflexAlert[] = [];
    const check = (
      kind: PcReflexAlert['kind'],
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
    check(
      'low_oxygen',
      !v.inHabitat && v.oxygen <= this.#thresholds.lowOxygen,
      `舱外氧气偏低（剩 ${Math.round(v.oxygen)}），建议尽快返回最近加压舱或使用氧气瓶`,
    );
    check(
      'low_thirst',
      v.thirst <= this.#thresholds.lowThirst,
      `口渴度偏低（剩 ${Math.round(v.thirst)}），需要喝水瓶补充水分`,
    );
    check(
      'low_health',
      v.health <= this.#thresholds.lowHealth,
      `生命值偏低（剩 ${Math.round(v.health)}），注意补充状态或回舱休整`,
    );
    check(
      'power_blackout',
      snap.terraforming.blackout || snap.terraforming.powerProduced < snap.terraforming.powerConsumed,
      '基地电力不足发生断电，需检查发电机或拆除冗余高耗能设备',
    );

    return alerts;
  }

  formatViewLine(snap: PcWorldSnapshot): string | null {
    const v = snap.vitals;
    const issues: string[] = [];
    if (!v.inHabitat && v.oxygen <= this.#thresholds.lowOxygen) {
      issues.push(`舱外低氧(${Math.round(v.oxygen)})`);
    }
    if (v.thirst <= this.#thresholds.lowThirst) {
      issues.push(`缺水(${Math.round(v.thirst)})`);
    }
    if (v.health <= this.#thresholds.lowHealth) {
      issues.push(`低血(${Math.round(v.health)})`);
    }
    if (snap.terraforming.blackout) {
      issues.push('基地停电');
    }
    return issues.length > 0 ? `- 生存警示：${issues.join('｜')}` : null;
  }

  reset(): void {
    this.#lastAlertAt.clear();
  }
}
