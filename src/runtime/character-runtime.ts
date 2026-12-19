/**
 * Planet Crafter 实体级角色运行时（`PcCharacterRuntime`）。
 *
 * 对标 `wisp-plugin-minecraft` 的 `CharacterRuntime`，管理：
 *   - 桥接会话、快照订阅、四维生存反射与 `PlayState` 节流上报；
 *   - 异步非阻塞行动生命周期（`action_progress` / `action_done`）；
 *   - 建造安全护栏（`validatePcBuildTarget` 强拦截房屋/居住舱壳体）；
 *   - `kernel/halt` 急停屏障（`<20ms` 拦截世界写入并下发 `stop_action`，`resume()` 不自动重启旧动作）；
 *   - `assisted` / `realistic` 双模式 `companion_died` 处理；
 *   - 游戏内公屏限速发言与世界地标笔记桥接；
 *   - 12 个 `pc_*` 工具与 `pc-world-view` 的底层执行路由。
 */

import type { Json } from '@wisp/plugin-api';
import type {
  PlayActionKind,
  PlayActionOutcome,
  PlayActionSalience,
  PlayStateActivityInput,
  PlayStateSlotInput,
  PlayWorldNoteEntry,
  PlayWorldNoteQueryFilter,
} from '@wisp/play-api';
import type { ResolvedPcPluginConfig } from '../config-schema.js';
import type {
  PcActionDonePayload,
  PcActionProgressPayload,
  PcBridgeEventEnvelope,
  PcCatalogEntry,
  PcCatalogResult,
  PcIncomingChatPayload,
  PcSurvivalMode,
  PcUseAction,
  PcVisionCaptureResult,
  PcVitalsAlertPayload,
  PcWorldSnapshot,
} from '../connection/bridge-protocol.js';
import type { PcBridgeSession } from '../connection/bridge-session.js';
import { renderPcWorldView } from '../perception/world-view.js';
import { PcSurvivalReflex } from '../reflex/survival-reflex.js';
import { resolvePcItemAlias, validatePcBuildTarget } from '../safety/build-policy.js';

export interface PcCharacterObservation {
  readonly kind: 'chat' | 'reflex' | 'status';
  readonly summary: string;
  readonly sourceActor?: string;
  readonly occurredAtMs: number;
}

export interface PcLiveStateReport {
  readonly activity: PlayStateActivityInput | null;
  readonly slots: readonly PlayStateSlotInput[];
  readonly workingNotes?: readonly string[];
}

export interface PcActionRecord {
  readonly activityName: string;
  readonly kind: PlayActionKind;
  readonly summary: string;
  readonly collapseKey?: string;
  readonly errorSignature?: string;
  readonly count?: number;
  readonly outcome?: PlayActionOutcome;
  readonly salience?: PlayActionSalience;
  readonly occurredAtMs?: number;
}

export interface PcWorldNoteUpsertInput {
  readonly key: string;
  readonly value: string;
  readonly pinned?: boolean;
  readonly tags?: readonly string[];
}

export interface PcWorldNotesBridge {
  readonly isAvailable: boolean;
  upsert(input: PcWorldNoteUpsertInput): Promise<PlayWorldNoteEntry>;
  query(filter?: PlayWorldNoteQueryFilter): Promise<readonly PlayWorldNoteEntry[]>;
  remove(key: string): Promise<boolean>;
}

export interface PcCharacterRuntimeOptions {
  readonly entityId: string;
  readonly username: string;
  readonly session: PcBridgeSession;
  readonly config: ResolvedPcPluginConfig;
  readonly survivalMode?: PcSurvivalMode;
  readonly onObservation?: (obs: PcCharacterObservation) => void;
  readonly onBodyLost?: (kind: 'lost' | 'died', detail: string) => void;
  readonly onStateReport?: (report: PcLiveStateReport) => void;
  readonly onActionRecord?: (entry: PcActionRecord) => void;
  readonly worldNotes?: PcWorldNotesBridge;
}

const STATE_REPORT_MIN_INTERVAL_MS = 1_500;

function isPlainRecord(value: unknown): value is Record<string, Json> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function truncateText(text: string, maxLen: number): string {
  return text.length > maxLen ? `${text.slice(0, maxLen - 1)}…` : text;
}

function formatActionKind(method: string): PlayActionKind {
  if (method === 'gather_resource') return 'acquire';
  if (method === 'craft_item' || method === 'build_structure') return 'craft';
  if (method === 'move_to' || method === 'follow_player') return 'explore';
  if (method === 'transfer_storage') return 'task';
  if (method === 'use_item') return 'safety';
  return 'task';
}

function parseCatalogEntries(raw: unknown): PcCatalogEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: PcCatalogEntry[] = [];
  for (const item of raw) {
    if (!isPlainRecord(item)) continue;
    const id = typeof item['id'] === 'string' ? item['id'].trim() : '';
    const displayName =
      typeof item['displayName'] === 'string' && item['displayName'].trim() !== ''
        ? item['displayName'].trim()
        : id;
    if (id === '') continue;
    const recipeRaw = item['recipe'];
    const recipe = Array.isArray(recipeRaw)
      ? recipeRaw
          .filter(isPlainRecord)
          .map((r) => ({
            itemId: typeof r['itemId'] === 'string' ? r['itemId'] : '',
            displayName:
              typeof r['displayName'] === 'string'
                ? r['displayName']
                : typeof r['itemId'] === 'string'
                  ? r['itemId']
                  : '',
            count: typeof r['count'] === 'number' && Number.isFinite(r['count']) ? r['count'] : 1,
          }))
          .filter((r) => r.itemId !== '')
      : undefined;
    const craftableInRaw = item['craftableIn'];
    const craftableIn = Array.isArray(craftableInRaw)
      ? craftableInRaw.filter((c): c is string => typeof c === 'string' && c.trim() !== '')
      : undefined;
    out.push({
      id,
      displayName,
      ...(typeof item['kind'] === 'string' ? { kind: item['kind'] } : {}),
      ...(typeof item['category'] === 'string' ? { category: item['category'] } : {}),
      ...(typeof item['description'] === 'string' ? { description: item['description'] } : {}),
      ...(typeof item['unlocked'] === 'boolean' ? { unlocked: item['unlocked'] } : {}),
      ...(typeof item['allowedToBuild'] === 'boolean'
        ? { allowedToBuild: item['allowedToBuild'] }
        : {}),
      ...(craftableIn !== undefined && craftableIn.length > 0 ? { craftableIn } : {}),
      ...(typeof item['powerDelta'] === 'number' && Number.isFinite(item['powerDelta'])
        ? { powerDelta: item['powerDelta'] }
        : {}),
      ...(recipe !== undefined && recipe.length > 0 ? { recipe } : {}),
    });
  }
  return out;
}

export class PcCharacterRuntime {
  readonly #opts: PcCharacterRuntimeOptions;
  readonly #reflex: PcSurvivalReflex;
  readonly #survivalMode: PcSurvivalMode;
  readonly #unsubs: (() => void)[] = [];

  #halted = false;
  #haltReason: string | null = null;
  #disposed = false;
  #activeAction: string | null = null;
  #activeActionKind: string | null = null;
  #activeActionId: string | null = null;
  #activeActionProgress: string | null = null;
  #lastSpeechAtMs = Number.NEGATIVE_INFINITY;
  #lastStateReportAtMs = Number.NEGATIVE_INFINITY;
  #recentChatLine: string | null = null;

  constructor(opts: PcCharacterRuntimeOptions) {
    this.#opts = opts;
    this.#survivalMode = opts.survivalMode ?? opts.config.survivalMode;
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

    if (opts.session.latestSnapshot !== null) {
      this.#publishState(opts.session.latestSnapshot, true);
    }
  }

  get entityId(): string {
    return this.#opts.entityId;
  }

  get username(): string {
    return this.#opts.username;
  }

  get survivalMode(): PcSurvivalMode {
    return this.#survivalMode;
  }

  get isLive(): boolean {
    return !this.#disposed && this.#opts.session.isLive;
  }

  get isHalted(): boolean {
    return this.#halted;
  }

  get activeAction(): string | null {
    return this.#activeAction;
  }

  async halt(reason: string): Promise<void> {
    this.#halted = true;
    this.#haltReason = reason;
    const prevAction = this.#activeAction;
    this.#clearActiveAction();
    this.#publishState(this.#opts.session.latestSnapshot, true);
    if (prevAction !== null) {
      this.#opts.onActionRecord?.({
        activityName: 'halt',
        kind: 'safety',
        summary: `急停中止：${prevAction}（原因：${reason}）`,
        outcome: 'interrupted',
        salience: 'high',
        occurredAtMs: this.#opts.config.now(),
      });
    }
    if (this.#opts.session.isLive) {
      await this.#opts.session.request('stop_action', { reason }, 1_500).catch(() => {});
    }
  }

  resume(): void {
    this.#halted = false;
    this.#haltReason = null;
    // 急停恢复后绝不自动重启被中止的历史动作
    this.#clearActiveAction();
    this.#publishState(this.#opts.session.latestSnapshot, true);
  }

  renderWorldView(): string {
    const snap = this.#opts.session.latestSnapshot;
    const stateLabel = this.#formatRuntimeStateLabel();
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
      survivalMode: this.#survivalMode,
      activeAction: this.#activeAction,
      activeActionKind: this.#activeActionKind,
      activeActionId: this.#activeActionId,
      activeActionProgress: this.#activeActionProgress,
      hasSnapshot: snap !== null,
      ...(snap !== null
        ? {
            ti: snap.terraforming.ti,
            stage: snap.terraforming.stageLabel,
            inHabitat: snap.vitals.inHabitat,
            oxygen: snap.vitals.oxygen,
            thirst: snap.vitals.thirst,
            health: snap.vitals.health,
            ...(snap.vitals.damages !== undefined ? { damages: snap.vitals.damages } : {}),
            ...(snap.vitals.damagesType !== undefined ? { damagesType: snap.vitals.damagesType } : {}),
            ...(snap.vitals.autoShelterActive !== undefined
              ? { autoShelterActive: snap.vitals.autoShelterActive }
              : {}),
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
    if (snap !== null) {
      this.#publishState(snap, false);
    }
    return {
      ok: true,
      worldView: renderPcWorldView({
        username: this.#opts.username,
        runtimeStateLabel: this.#formatRuntimeStateLabel(),
        snapshot: snap,
        reflexSummaryLine: snap !== null ? this.#reflex.formatViewLine(snap) : null,
        recentChatLine: this.#recentChatLine,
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
      const label = `跟随 ${input.playerName ?? '主机'}`;
      this.#setActiveAction('follow_player', label, null);
      const res = await this.#opts.session.request('follow_player', {
        ...(input.playerName !== undefined ? { playerName: input.playerName } : {}),
        followDistance: input.followDistance ?? 4,
      });
      const normalized = this.#handleActionDispatchResponse('follow_player', label, res);
      this.#opts.onActionRecord?.({
        activityName: 'follow_player',
        kind: 'explore',
        summary: `开始${label}`,
        outcome: normalized['status'] === 'running' ? 'progress' : 'completed',
        salience: 'normal',
        occurredAtMs: this.#opts.config.now(),
      });
      return normalized;
    }
    if (input.position === undefined) {
      return { ok: false, reason: 'missing_position', message: 'goto 模式需要 position { x, y, z }' };
    }
    const label = `前往 (${Math.round(input.position.x)}, ${Math.round(input.position.y)}, ${Math.round(input.position.z)})`;
    this.#setActiveAction('move_to', label, null);
    const res = await this.#opts.session.request('move_to', {
      position: input.position,
      async: true,
    });
    const normalized = this.#handleActionDispatchResponse('move_to', label, res);
    this.#opts.onActionRecord?.({
      activityName: 'move_to',
      kind: 'explore',
      summary: `派发${label}`,
      outcome: normalized['status'] === 'running' ? 'progress' : 'completed',
      salience: 'normal',
      occurredAtMs: this.#opts.config.now(),
    });
    return normalized;
  }

  async gather(input: {
    readonly itemId: string;
    readonly count?: number;
    readonly maxDistance?: number;
  }): Promise<Record<string, Json>> {
    this.#ensureReadyNotHalted();
    const rawId = input.itemId.trim();
    if (rawId === '') {
      return { ok: false, reason: 'missing_item_id', message: '需要指定要采集的资源 itemId' };
    }
    const resolvedId = resolvePcItemAlias(rawId);
    const count = input.count ?? 4;
    const label = `采集 ${resolvedId}×${count}`;
    this.#setActiveAction('gather_resource', label, null);
    const res = await this.#opts.session.request('gather_resource', {
      itemId: resolvedId,
      count,
      maxDistance: input.maxDistance ?? this.#opts.config.defaultViewDistance,
      async: true,
    });
    const normalized = this.#handleActionDispatchResponse('gather_resource', label, res);
    this.#opts.onActionRecord?.({
      activityName: 'gather_resource',
      kind: 'acquire',
      summary:
        normalized['status'] === 'running'
          ? `派发异步${label}`
          : `完成${label}`,
      outcome: normalized['status'] === 'running' ? 'progress' : 'completed',
      salience: 'normal',
      occurredAtMs: this.#opts.config.now(),
    });
    return normalized;
  }

  async storage(input: {
    readonly mode: 'inspect' | 'store' | 'fetch';
    readonly containerHandle?: string;
    readonly itemId?: string;
    readonly count?: number;
  }): Promise<Record<string, Json>> {
    this.#ensureReadyNotHalted();
    const resolvedItemId =
      input.itemId !== undefined && input.itemId.trim() !== ''
        ? resolvePcItemAlias(input.itemId)
        : undefined;
    this.#setActiveAction('transfer_storage', `储物箱操作 (${input.mode})`, null);
    try {
      const res = await this.#opts.session.request('transfer_storage', {
        mode: input.mode,
        ...(input.containerHandle !== undefined ? { containerHandle: input.containerHandle } : {}),
        ...(resolvedItemId !== undefined ? { itemId: resolvedItemId } : {}),
        ...(input.count !== undefined ? { count: input.count } : {}),
      });
      this.#opts.onActionRecord?.({
        activityName: 'transfer_storage',
        kind: 'task',
        summary: `储物箱 ${input.mode}${resolvedItemId ? ` ${resolvedItemId}` : ''}`,
        outcome: 'completed',
        salience: 'normal',
        occurredAtMs: this.#opts.config.now(),
      });
      return this.#normalizeActionOutcome(res);
    } finally {
      this.#clearActiveAction();
      this.#publishState(this.#opts.session.latestSnapshot, true);
    }
  }

  async craft(input: {
    readonly itemId: string;
    readonly count?: number;
  }): Promise<Record<string, Json>> {
    this.#ensureReadyNotHalted();
    const rawId = input.itemId.trim();
    if (rawId === '') {
      return { ok: false, reason: 'missing_item_id', message: '需要指定配方物品 itemId' };
    }
    const resolvedId = resolvePcItemAlias(rawId);
    const count = input.count ?? 1;
    this.#setActiveAction('craft_item', `制作 ${resolvedId}×${count}`, null);
    try {
      const res = await this.#opts.session.request('craft_item', {
        itemId: resolvedId,
        count,
      });
      this.#opts.onActionRecord?.({
        activityName: 'craft_item',
        kind: 'craft',
        summary: `制作 ${resolvedId}×${count}`,
        outcome: 'completed',
        salience: 'normal',
        occurredAtMs: this.#opts.config.now(),
      });
      return this.#normalizeActionOutcome(res);
    } finally {
      this.#clearActiveAction();
      this.#publishState(this.#opts.session.latestSnapshot, true);
    }
  }

  async build(input: {
    readonly itemId: string;
    readonly position?: { readonly x: number; readonly y: number; readonly z: number };
    readonly yawDeg?: number;
    readonly snapToFoundation?: boolean;
  }): Promise<Record<string, Json>> {
    this.#ensureReadyNotHalted();
    const rawId = input.itemId.trim();
    let resolvedId = resolvePcItemAlias(rawId);

    if (this.#opts.config.buildGuardrailStrict) {
      const check = validatePcBuildTarget(rawId);
      if (!check.ok) {
        this.#opts.onActionRecord?.({
          activityName: 'build_structure',
          kind: 'safety',
          summary: `建造护栏拦截：${rawId}`,
          outcome: 'blocked',
          salience: 'normal',
          occurredAtMs: this.#opts.config.now(),
        });
        return {
          ok: false,
          reason: 'build_policy_rejected',
          resolvedItemId: check.resolvedItemId,
          message: check.reason,
        };
      }
      resolvedId = check.resolvedItemId;
    } else if (resolvedId === '') {
      return { ok: false, reason: 'missing_item_id', message: '需要指定建造目标 itemId' };
    }

    this.#setActiveAction('build_structure', `建造 ${resolvedId}`, null);
    try {
      const res = await this.#opts.session.request('build_structure', {
        itemId: resolvedId,
        ...(input.position !== undefined ? { position: input.position } : {}),
        ...(input.yawDeg !== undefined ? { yawDeg: input.yawDeg } : {}),
        ...(input.snapToFoundation !== undefined
          ? { snapToFoundation: input.snapToFoundation }
          : {}),
      });
      this.#opts.onActionRecord?.({
        activityName: 'build_structure',
        kind: 'craft',
        summary: `户外建造 ${resolvedId}`,
        outcome: 'completed',
        salience: 'normal',
        occurredAtMs: this.#opts.config.now(),
      });
      return {
        ...this.#normalizeActionOutcome(res),
        resolvedItemId: resolvedId,
      };
    } finally {
      this.#clearActiveAction();
      this.#publishState(this.#opts.session.latestSnapshot, true);
    }
  }

  async use(input: {
    readonly action: PcUseAction;
    readonly itemId?: string;
    readonly emoteIndex?: number;
  }): Promise<Record<string, Json>> {
    this.#ensureReadyNotHalted();
    const resolvedItemId =
      input.itemId !== undefined && input.itemId.trim() !== ''
        ? resolvePcItemAlias(input.itemId)
        : undefined;
    if (input.action === 'consume' && resolvedItemId === undefined) {
      return { ok: false, reason: 'missing_item_id', message: 'consume 模式需要指定补给 itemId' };
    }

    const params: Record<string, Json> = {
      action: input.action,
      ...(resolvedItemId !== undefined ? { itemId: resolvedItemId } : {}),
      ...(input.emoteIndex !== undefined ? { emoteIndex: input.emoteIndex } : {}),
    };
    const res = await this.#opts.session.request('use_item', params);
    this.#opts.onActionRecord?.({
      activityName: `use:${input.action}`,
      kind: input.action === 'consume' ? 'safety' : 'task',
      summary:
        input.action === 'consume'
          ? `使用补给 ${resolvedItemId ?? ''}`
          : input.action === 'pet'
            ? '抚摸宠物'
            : `播放动作表情 #${input.emoteIndex ?? 0}`,
      outcome: 'completed',
      salience: 'low',
      occurredAtMs: this.#opts.config.now(),
    });
    return this.#normalizeActionOutcome(res);
  }

  async captureVision(input: {
    readonly mode?: 'first_person' | 'third_person';
    readonly width?: number;
    readonly height?: number;
    readonly yawOffsetDeg?: number;
    readonly pitchDeg?: number;
  } = {}): Promise<
    | (PcVisionCaptureResult & { readonly ok: true })
    | { readonly ok: false; readonly reason: string; readonly message: string }
  > {
    this.#ensureReady();
    const res = await this.#opts.session.request('capture_vision', {
      mode: input.mode ?? 'first_person',
      ...(input.width !== undefined ? { width: input.width } : {}),
      ...(input.height !== undefined ? { height: input.height } : {}),
      ...(input.yawOffsetDeg !== undefined ? { yawOffsetDeg: input.yawOffsetDeg } : {}),
      ...(input.pitchDeg !== undefined ? { pitchDeg: input.pitchDeg } : {}),
    });
    if (!isPlainRecord(res)) {
      return { ok: false, reason: 'invalid_vision_response', message: '桥接返回的视觉结果格式无效' };
    }
    const base64 = typeof res['base64'] === 'string' ? res['base64'].trim() : '';
    if (res['ok'] === false || base64 === '') {
      return {
        ok: false,
        reason: typeof res['reason'] === 'string' ? res['reason'] : 'vision_unavailable',
        message:
          typeof res['message'] === 'string'
            ? res['message']
            : '当前无法抓拍游戏画面（请确认 Mod 端已启用视觉抓拍）',
      };
    }
    const mimeRaw = res['mimeType'];
    const mimeType: 'image/jpeg' | 'image/png' | 'image/webp' =
      mimeRaw === 'image/png' || mimeRaw === 'image/webp' ? mimeRaw : 'image/jpeg';
    const mode: 'first_person' | 'third_person' =
      res['mode'] === 'third_person' ? 'third_person' : 'first_person';
    return {
      ok: true,
      mimeType,
      base64,
      mode,
      ...(typeof res['width'] === 'number' ? { width: res['width'] } : {}),
      ...(typeof res['height'] === 'number' ? { height: res['height'] } : {}),
      ...(typeof res['altText'] === 'string'
        ? { altText: res['altText'] }
        : { altText: `Planet Crafter ${mode === 'first_person' ? '第一人称' : '第三人称'}实时画面` }),
      ...(typeof res['capturedAtMs'] === 'number' ? { capturedAtMs: res['capturedAtMs'] } : {}),
    };
  }

  async queryCatalog(
    query: string,
    limit = 6,
    unlockedOnly = false,
  ): Promise<PcCatalogResult | null> {
    if (!this.isLive) return null;
    const cleanQuery = query.trim();
    if (cleanQuery === '') return null;
    const res = await this.#opts.session.request('query_catalog', {
      query: cleanQuery,
      limit,
      unlockedOnly,
    });
    if (!isPlainRecord(res)) return null;
    const entries = parseCatalogEntries(res['entries']);
    return {
      query: typeof res['query'] === 'string' ? res['query'] : cleanQuery,
      entries,
      ...(typeof res['source'] === 'string' ? { source: res['source'] } : {}),
    };
  }

  async note(input: {
    readonly action: 'upsert' | 'query' | 'remove';
    readonly key?: string;
    readonly value?: string;
    readonly pinned?: boolean;
    readonly tags?: readonly string[];
    readonly prefix?: string;
    readonly tag?: string;
    readonly query?: string;
    readonly pinnedOnly?: boolean;
    readonly limit?: number;
  }): Promise<Record<string, Json>> {
    this.#ensureReady();
    const notes = this.#opts.worldNotes;
    if (notes === undefined || !notes.isAvailable) {
      return {
        ok: false,
        reason: 'notes_unavailable',
        message: '当前宿主未提供世界地标笔记服务（ctx.play worldNotes）',
      };
    }

    if (input.action === 'upsert') {
      const key = input.key?.trim() ?? '';
      const value = input.value?.trim() ?? '';
      if (key === '' || value === '') {
        return { ok: false, reason: 'missing_note_fields', message: 'upsert 需要非空 key 与 value' };
      }
      const entry = await notes.upsert({
        key,
        value,
        ...(input.pinned !== undefined ? { pinned: input.pinned } : {}),
        ...(input.tags !== undefined ? { tags: input.tags } : {}),
      });
      return {
        ok: true,
        action: 'upsert',
        entry: entry as unknown as Json,
      };
    }

    if (input.action === 'remove') {
      const key = input.key?.trim() ?? '';
      if (key === '') {
        return { ok: false, reason: 'missing_note_key', message: 'remove 需要指定 key' };
      }
      const removed = await notes.remove(key);
      return { ok: true, action: 'remove', key, removed };
    }

    const filter: PlayWorldNoteQueryFilter = {
      ...(input.prefix !== undefined ? { prefix: input.prefix } : {}),
      ...(input.tag !== undefined ? { tag: input.tag } : {}),
      ...(input.query !== undefined ? { query: input.query } : {}),
      ...(input.pinnedOnly !== undefined ? { pinnedOnly: input.pinnedOnly } : {}),
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
    };
    const entries = await notes.query(filter);
    return {
      ok: true,
      action: 'query',
      count: entries.length,
      entries: entries as unknown as Json,
    };
  }

  async stopAction(reason = 'manual_stop'): Promise<Record<string, Json>> {
    this.#ensureReady();
    this.#clearActiveAction();
    this.#publishState(this.#opts.session.latestSnapshot, true);
    const res = await this.#opts.session.request('stop_action', { reason });
    this.#opts.onActionRecord?.({
      activityName: 'stop_action',
      kind: 'safety',
      summary: `停止当前行动（${reason}）`,
      outcome: 'interrupted',
      salience: 'normal',
      occurredAtMs: this.#opts.config.now(),
    });
    return this.#normalizeActionOutcome(res);
  }

  async dispose(reason = 'dispose'): Promise<void> {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#clearActiveAction();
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

  #formatRuntimeStateLabel(): string {
    if (this.#halted) {
      return `已急停（${this.#haltReason ?? 'halt'}）`;
    }
    if (this.#activeAction !== null) {
      return this.#activeActionProgress !== null
        ? `执行中：${this.#activeAction}（${this.#activeActionProgress}）`
        : `执行中：${this.#activeAction}`;
    }
    return '空闲待命';
  }

  #setActiveAction(kind: string, label: string, actionId: string | null): void {
    this.#activeActionKind = kind;
    this.#activeAction = label;
    this.#activeActionId = actionId;
    this.#activeActionProgress = null;
    this.#publishState(this.#opts.session.latestSnapshot, true);
  }

  #clearActiveAction(): void {
    this.#activeActionKind = null;
    this.#activeAction = null;
    this.#activeActionId = null;
    this.#activeActionProgress = null;
  }

  #handleActionDispatchResponse(
    method: string,
    label: string,
    res: Json | undefined,
  ): Record<string, Json> {
    const normalized = this.#normalizeActionOutcome(res);
    const isAsyncRunning =
      normalized['accepted'] === true || normalized['status'] === 'running';
    if (isAsyncRunning) {
      const actionId =
        typeof normalized['actionId'] === 'string' ? normalized['actionId'] : null;
      this.#setActiveAction(method, label, actionId);
      return {
        ...normalized,
        status: 'running',
        nonBlocking: true,
      };
    }
    // 兼容同步返回（如 Mock 或即时完成）
    this.#clearActiveAction();
    this.#publishState(this.#opts.session.latestSnapshot, true);
    return normalized;
  }

  #publishState(snap: PcWorldSnapshot | null, force: boolean): void {
    if (this.#opts.onStateReport === undefined || this.#disposed) return;
    const nowMs = this.#opts.config.now();
    if (!force && nowMs - this.#lastStateReportAtMs < STATE_REPORT_MIN_INTERVAL_MS) {
      return;
    }
    this.#lastStateReportAtMs = nowMs;

    const slots: PlayStateSlotInput[] = [];
    if (snap !== null) {
      const v = snap.vitals;
      const dmgText =
        v.damages !== undefined
          ? `｜伤害 ${Math.round(v.damages)}/${Math.round(v.maxDamages ?? 100)}`
          : '';
      const shelterText = v.autoShelterActive === true ? '｜自动避险' : '';
      slots.push({
        slotId: 'vitals',
        title: '宇航员体征',
        text: truncateText(
          `氧气 ${Math.round(v.oxygen)}/${Math.round(v.maxOxygen)}｜水分 ${Math.round(v.thirst)}/${Math.round(v.maxThirst)}｜生命 ${Math.round(v.health)}/${Math.round(v.maxHealth)}${dmgText}${shelterText}`,
          190,
        ),
      });

      const tf = snap.terraforming;
      const nextText = tf.nextStageLabel
        ? `｜下阶段 ${tf.nextStageLabel}${
            tf.nextStageCompletion !== null && tf.nextStageCompletion !== undefined
              ? `(${Math.max(0, Math.min(100, Math.round(tf.nextStageCompletion >= 0 && tf.nextStageCompletion <= 1 ? tf.nextStageCompletion * 100 : tf.nextStageCompletion)))}%)`
              : ''
          }`
        : '';
      slots.push({
        slotId: 'terraforming',
        title: '行星改造',
        text: truncateText(
          `${tf.stageLabel}｜Ti ${tf.ti.toLocaleString('en-US')}${nextText}`,
          190,
        ),
      });

      const net = Math.round(tf.powerProduced - tf.powerConsumed);
      const powerStatus = tf.blackout || net < 0 ? `停电(缺口 ${Math.abs(net)})` : `富余 +${net}`;
      slots.push({
        slotId: 'power',
        title: '基地电网',
        text: truncateText(
          `发电 ${Math.round(tf.powerProduced)} / 耗电 ${Math.round(tf.powerConsumed)}｜${powerStatus}`,
          190,
        ),
      });
    }

    const activity: PlayStateActivityInput | null = this.#halted
      ? {
          name: 'halted',
          state: truncateText(this.#haltReason ?? 'halt', 44),
          scope: 'idle',
        }
      : this.#activeAction !== null
        ? {
            name: truncateText(this.#activeActionKind ?? 'action', 60),
            state: truncateText(
              this.#activeActionProgress !== null
                ? `${this.#activeAction} (${this.#activeActionProgress})`
                : this.#activeAction,
              46,
            ),
            scope: 'foreground',
          }
        : null;

    this.#opts.onStateReport({
      activity,
      slots,
    });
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
    if (isPlainRecord(res)) {
      const snap = Reflect.get(res, 'snapshot');
      if (snap !== null && snap !== undefined && typeof snap === 'object') {
        return snap as unknown as PcWorldSnapshot;
      }
    }
    return null;
  }

  #normalizeActionOutcome(res: Json | undefined): Record<string, Json> {
    if (isPlainRecord(res)) {
      return { ok: true, ...res };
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
      this.#publishState(snap, false);
      return;
    }

    if (evt.event === 'chat' && evt.payload !== null && typeof evt.payload === 'object') {
      const chat = evt.payload as unknown as PcIncomingChatPayload;
      if (typeof chat.senderName === 'string' && typeof chat.text === 'string') {
        if (chat.senderName.toLowerCase() === this.#opts.username.toLowerCase()) return;
        const roleTag = chat.isHost ? '主人' : chat.isCompanion === true ? '伙伴' : '玩家';
        this.#recentChatLine = `- 最近游戏消息：${chat.senderName}(${roleTag}) 说：「${chat.text}」`;
        this.#opts.onObservation?.({
          kind: 'chat',
          sourceActor: chat.senderName,
          summary: `[Planet Crafter 聊天] ${chat.senderName} 说：${chat.text}`,
          occurredAtMs: chat.sentAtMs || nowMs,
        });
      }
      return;
    }

    if (evt.event === 'vitals_alert' && isPlainRecord(evt.payload)) {
      const alert = evt.payload as unknown as PcVitalsAlertPayload;
      const msg = typeof alert.message === 'string' ? alert.message : '体征预警';
      const shelterNote = alert.autoShelter === true ? '（已启动自动回舱避险）' : '';
      this.#opts.onObservation?.({
        kind: 'reflex',
        summary: `[生存警报] ${msg}${shelterNote}`,
        occurredAtMs: nowMs,
      });
      return;
    }

    if (evt.event === 'action_progress' && isPlainRecord(evt.payload)) {
      const prog = evt.payload as unknown as PcActionProgressPayload;
      if (typeof prog.method === 'string' && prog.method.trim() !== '') {
        this.#activeActionKind = prog.method;
      }
      if (typeof prog.actionId === 'string' && prog.actionId.trim() !== '') {
        this.#activeActionId = prog.actionId;
      }
      if (typeof prog.message === 'string' && prog.message.trim() !== '') {
        this.#activeAction = prog.message.trim();
      }
      if (typeof prog.progress === 'string' && prog.progress.trim() !== '') {
        this.#activeActionProgress = prog.progress.trim();
      }
      this.#publishState(this.#opts.session.latestSnapshot, true);
      return;
    }

    if (evt.event === 'action_done') {
      const done = isPlainRecord(evt.payload)
        ? (evt.payload as unknown as PcActionDonePayload)
        : undefined;
      const method = typeof done?.method === 'string' ? done.method : this.#activeActionKind ?? 'action';
      const ok = done?.ok !== false;
      const detailParts: string[] = [];
      if (typeof done?.summary === 'string' && done.summary.trim() !== '') {
        detailParts.push(done.summary.trim());
      } else {
        detailParts.push(ok ? `已完成 ${method}` : `${method} 未完成`);
      }
      if (typeof done?.pickedUp === 'number') {
        detailParts.push(`拾取 ${done.pickedUp}${done.itemId ? ` ${done.itemId}` : ''}`);
      }
      if (!ok && typeof done?.reason === 'string' && done.reason.trim() !== '') {
        detailParts.push(`原因：${done.reason.trim()}`);
      }
      const summary = detailParts.join('｜');

      this.#clearActiveAction();
      this.#publishState(this.#opts.session.latestSnapshot, true);
      this.#opts.onActionRecord?.({
        activityName: method,
        kind: formatActionKind(method),
        summary,
        outcome: ok ? 'completed' : 'failed',
        salience: ok ? 'normal' : 'high',
        occurredAtMs: nowMs,
      });
      this.#opts.onObservation?.({
        kind: 'status',
        summary: `[行动结束] ${summary}`,
        occurredAtMs: nowMs,
      });
      return;
    }

    if (evt.event === 'companion_died') {
      this.#clearActiveAction();
      const detail =
        isPlainRecord(evt.payload)
          ? String(evt.payload['reason'] ?? 'vitals_depleted')
          : 'vitals_depleted';
      this.#opts.onActionRecord?.({
        activityName: 'companion_died',
        kind: 'safety',
        summary: `伙伴在世界内倒下（${detail}，模式：${this.#survivalMode}）`,
        outcome: 'failed',
        salience: 'critical',
        occurredAtMs: nowMs,
      });

      if (this.#survivalMode === 'assisted') {
        this.#publishState(this.#opts.session.latestSnapshot, true);
        this.#opts.onObservation?.({
          kind: 'reflex',
          summary: `[紧急状态] 宇航员刚刚倒下（${detail}），当前为 assisted 协助模式，会话已保留，等待回舱复位或补充状态`,
          occurredAtMs: nowMs,
        });
      } else {
        this.#opts.onBodyLost?.('died', detail);
      }
      return;
    }

    if (evt.event === 'host_closing') {
      this.#clearActiveAction();
      this.#opts.onBodyLost?.('lost', 'host_closing');
    }
  }
}
