/**
 * Planet Crafter 实体级角色运行时（`PcCharacterRuntime`）。
 *
 * 对标 `wisp-plugin-minecraft` 的 `CharacterRuntime`，管理：
 *   - 桥接会话、快照订阅与生存反射；
 *   - `kernel/halt` 急停屏障（`<20ms` 拦截世界写入并下发 `stop_action`）；
 *   - 游戏内公屏限速发言；
 *   - 8 个 `pc_*` 工具与 `pc-world-view` 的底层执行路由。
 */

import type { Json } from '@wisp/plugin-api';
import type { ResolvedPcPluginConfig } from '../config-schema.js';
import type {
  PcBridgeEventEnvelope,
  PcIncomingChatPayload,
  PcWorldSnapshot,
} from '../connection/bridge-protocol.js';
import type { PcBridgeSession } from '../connection/bridge-session.js';
import { renderPcWorldView } from '../perception/world-view.js';
import { PcSurvivalReflex } from '../reflex/survival-reflex.js';

export interface PcCharacterObservation {
  readonly kind: 'chat' | 'reflex' | 'status';
  readonly summary: string;
  readonly sourceActor?: string;
  readonly occurredAtMs: number;
}

export interface PcCharacterRuntimeOptions {
  readonly entityId: string;
  readonly username: string;
  readonly session: PcBridgeSession;
  readonly config: ResolvedPcPluginConfig;
  readonly onObservation?: (obs: PcCharacterObservation) => void;
  readonly onBodyLost?: (kind: 'lost' | 'died', detail: string) => void;
}

export class PcCharacterRuntime {
  readonly #opts: PcCharacterRuntimeOptions;
  readonly #reflex: PcSurvivalReflex;
  readonly #unsubs: (() => void)[] = [];

  #halted = false;
  #haltReason: string | null = null;
  #disposed = false;
  #activeAction: string | null = null;
  #lastSpeechAtMs = Number.NEGATIVE_INFINITY;
  #recentChatLine: string | null = null;

  constructor(opts: PcCharacterRuntimeOptions) {
    this.#opts = opts;
    this.#reflex = new PcSurvivalReflex({
      lowOxygen: opts.config.lowOxygenThreshold,
      lowThirst: opts.config.lowThirstThreshold,
      lowHealth: opts.config.lowHealthThreshold,
    });

    this.#unsubs.push(
      opts.session.onEvent((evt) => this.#handleBridgeEvent(evt)),
      opts.session.onLost((reason) => {
        if (!this.#disposed) {
          this.#opts.onBodyLost?.('lost', reason);
        }
      }),
    );
  }

  get entityId(): string {
    return this.#opts.entityId;
  }

  get username(): string {
    return this.#opts.username;
  }

  get isLive(): boolean {
    return !this.#disposed && this.#opts.session.isLive;
  }

  get isHalted(): boolean {
    return this.#halted;
  }

  async halt(reason: string): Promise<void> {
    this.#halted = true;
    this.#haltReason = reason;
    this.#activeAction = null;
    if (this.#opts.session.isLive) {
      await this.#opts.session.request('stop_action', { reason }, 2_000).catch(() => {});
    }
  }

  resume(): void {
    this.#halted = false;
    this.#haltReason = null;
  }

  renderWorldView(): string {
    const snap = this.#opts.session.latestSnapshot;
    const stateLabel = this.#halted
      ? `已急停（${this.#haltReason ?? 'halt'}）`
      : this.#activeAction !== null
        ? `执行中：${this.#activeAction}`
        : '空闲待命';
    const reflexLine = snap !== null ? this.#reflex.formatViewLine(snap) : null;
    return renderPcWorldView({
      username: this.#opts.username,
      runtimeStateLabel: stateLabel,
      snapshot: snap,
      reflexSummaryLine: reflexLine,
      recentChatLine: this.#recentChatLine,
    });
  }

  status(): Record<string, Json> {
    const snap = this.#opts.session.latestSnapshot;
    return {
      ok: true,
      live: this.isLive,
      halted: this.#halted,
      haltReason: this.#haltReason,
      activeAction: this.#activeAction,
      hasSnapshot: snap !== null,
      ...(snap !== null
        ? {
            ti: snap.terraforming.ti,
            stage: snap.terraforming.stageLabel,
            inHabitat: snap.vitals.inHabitat,
            oxygen: snap.vitals.oxygen,
            thirst: snap.vitals.thirst,
            health: snap.vitals.health,
          }
        : {}),
    };
  }

  async observe(radius?: number): Promise<Record<string, Json>> {
    this.#ensureReady();
    const res = await this.#opts.session.request('observe', {
      radius: radius ?? this.#opts.config.defaultViewDistance,
    });
    const snap = this.#extractSnapshotFromResult(res) ?? this.#opts.session.latestSnapshot;
    return {
      ok: true,
      worldView: renderPcWorldView({
        username: this.#opts.username,
        runtimeStateLabel: this.#activeAction !== null ? `执行中：${this.#activeAction}` : '空闲待命',
        snapshot: snap,
        reflexSummaryLine: snap !== null ? this.#reflex.formatViewLine(snap) : null,
      }),
      snapshot: (snap ?? null) as unknown as Json,
    };
  }

  async say(text: string): Promise<Record<string, Json>> {
    this.#ensureReadyNotHalted();
    const clean = text.trim().slice(0, 240);
    if (clean === '') {
      return { ok: false, reason: 'empty_text', message: '发言内容不能为空' };
    }
    const nowMs = this.#opts.config.now();
    const elapsed = nowMs - this.#lastSpeechAtMs;
    if (elapsed < this.#opts.config.speechMinIntervalMs) {
      return {
        ok: false,
        reason: 'rate_limited',
        retryAfterMs: this.#opts.config.speechMinIntervalMs - elapsed,
      };
    }
    await this.#opts.session.request('say', { text: clean });
    this.#lastSpeechAtMs = nowMs;
    return { ok: true, text: clean };
  }

  async move(input: {
    readonly mode: 'goto' | 'follow';
    readonly position?: { readonly x: number; readonly y: number; readonly z: number };
    readonly playerName?: string;
    readonly followDistance?: number;
  }): Promise<Record<string, Json>> {
    this.#ensureReadyNotHalted();
    if (input.mode === 'follow') {
      this.#activeAction = `跟随 ${input.playerName ?? '主机'}`;
      const res = await this.#opts.session.request('follow_player', {
        ...(input.playerName !== undefined ? { playerName: input.playerName } : {}),
        followDistance: input.followDistance ?? 4,
      });
      return this.#normalizeActionOutcome(res);
    }
    if (input.position === undefined) {
      return { ok: false, reason: 'missing_position', message: 'goto 模式需要 position { x, y, z }' };
    }
    this.#activeAction = `前往 (${Math.round(input.position.x)}, ${Math.round(input.position.y)}, ${Math.round(input.position.z)})`;
    const res = await this.#opts.session.request('move_to', {
      position: input.position,
    });
    return this.#normalizeActionOutcome(res);
  }

  async gather(input: {
    readonly itemId: string;
    readonly count?: number;
    readonly maxDistance?: number;
  }): Promise<Record<string, Json>> {
    this.#ensureReadyNotHalted();
    const cleanId = input.itemId.trim();
    if (cleanId === '') {
      return { ok: false, reason: 'missing_item_id', message: '需要指定要采集的资源 itemId' };
    }
    this.#activeAction = `采集 ${cleanId}`;
    const res = await this.#opts.session.request('gather_resource', {
      itemId: cleanId,
      count: input.count ?? 4,
      maxDistance: input.maxDistance ?? this.#opts.config.defaultViewDistance,
    });
    return this.#normalizeActionOutcome(res);
  }

  async storage(input: {
    readonly mode: 'inspect' | 'store' | 'fetch';
    readonly containerHandle?: string;
    readonly itemId?: string;
    readonly count?: number;
  }): Promise<Record<string, Json>> {
    this.#ensureReadyNotHalted();
    this.#activeAction = `储物箱操作 (${input.mode})`;
    const res = await this.#opts.session.request('transfer_storage', {
      mode: input.mode,
      ...(input.containerHandle !== undefined ? { containerHandle: input.containerHandle } : {}),
      ...(input.itemId !== undefined ? { itemId: input.itemId } : {}),
      ...(input.count !== undefined ? { count: input.count } : {}),
    });
    this.#activeAction = null;
    return this.#normalizeActionOutcome(res);
  }

  async craft(input: {
    readonly itemId: string;
    readonly count?: number;
  }): Promise<Record<string, Json>> {
    this.#ensureReadyNotHalted();
    const cleanId = input.itemId.trim();
    if (cleanId === '') {
      return { ok: false, reason: 'missing_item_id', message: '需要指定配方物品 itemId' };
    }
    this.#activeAction = `制作 ${cleanId}`;
    const res = await this.#opts.session.request('craft_item', {
      itemId: cleanId,
      count: input.count ?? 1,
    });
    this.#activeAction = null;
    return this.#normalizeActionOutcome(res);
  }

  async stopAction(reason = 'manual_stop'): Promise<Record<string, Json>> {
    this.#ensureReady();
    this.#activeAction = null;
    const res = await this.#opts.session.request('stop_action', { reason });
    return this.#normalizeActionOutcome(res);
  }

  async dispose(reason = 'dispose'): Promise<void> {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#activeAction = null;
    for (const unsub of this.#unsubs) {
      try {
        unsub();
      } catch {
        /* ignore */
      }
    }
    this.#unsubs.length = 0;
    this.#reflex.reset();
    await this.#opts.session.disconnect(reason);
  }

  #ensureReady(): void {
    if (this.#disposed || !this.#opts.session.isLive) {
      throw new Error('当前未连接到 Planet Crafter 世界');
    }
  }

  #ensureReadyNotHalted(): void {
    this.#ensureReady();
    if (this.#halted) {
      throw new Error(`已触发急停（${this.#haltReason ?? 'halt'}），禁止执行世界动作`);
    }
  }

  #extractSnapshotFromResult(res: Json | undefined): PcWorldSnapshot | null {
    if (res !== null && res !== undefined && typeof res === 'object' && !Array.isArray(res)) {
      const snap = Reflect.get(res, 'snapshot');
      if (snap !== null && snap !== undefined && typeof snap === 'object') {
        return snap as unknown as PcWorldSnapshot;
      }
    }
    return null;
  }

  #normalizeActionOutcome(res: Json | undefined): Record<string, Json> {
    if (res !== null && res !== undefined && typeof res === 'object' && !Array.isArray(res)) {
      return { ok: true, ...(res as Record<string, Json>) };
    }
    return { ok: true, result: res ?? null };
  }

  #handleBridgeEvent(evt: PcBridgeEventEnvelope): void {
    if (this.#disposed) return;
    const nowMs = this.#opts.config.now();

    if (evt.event === 'snapshot' && evt.payload !== null && typeof evt.payload === 'object') {
      const snap = evt.payload as unknown as PcWorldSnapshot;
      const alerts = this.#reflex.evaluate(snap, nowMs);
      for (const alert of alerts) {
        this.#opts.onObservation?.({
          kind: 'reflex',
          summary: alert.summary,
          occurredAtMs: nowMs,
        });
      }
      return;
    }

    if (evt.event === 'chat' && evt.payload !== null && typeof evt.payload === 'object') {
      const chat = evt.payload as unknown as PcIncomingChatPayload;
      if (typeof chat.senderName === 'string' && typeof chat.text === 'string') {
        if (chat.senderName.toLowerCase() === this.#opts.username.toLowerCase()) return;
        this.#recentChatLine = `- 最近游戏消息：${chat.senderName} 说：「${chat.text}」`;
        this.#opts.onObservation?.({
          kind: 'chat',
          sourceActor: chat.senderName,
          summary: `[Planet Crafter 聊天] ${chat.senderName} 说：${chat.text}`,
          occurredAtMs: chat.sentAtMs || nowMs,
        });
      }
      return;
    }

    if (evt.event === 'action_done') {
      this.#activeAction = null;
      return;
    }

    if (evt.event === 'companion_died') {
      this.#activeAction = null;
      const detail =
        evt.payload !== null && typeof evt.payload === 'object' && !Array.isArray(evt.payload)
          ? String((evt.payload as Record<string, Json>)['reason'] ?? 'vitals_depleted')
          : 'vitals_depleted';
      this.#opts.onBodyLost?.('died', detail);
      return;
    }

    if (evt.event === 'host_closing') {
      this.#activeAction = null;
      this.#opts.onBodyLost?.('lost', 'host_closing');
    }
  }
}
