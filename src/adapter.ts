/**
 * `PcGameAdapter`：`@wisp/play-api` `GameAdapter` 的 The Planet Crafter 同进程 Cordis 实现。
 *
 * 对标 `wisp-plugin-minecraft/src/adapter.ts`，经本地 BepInEx 桥接 Mod（WebSocket :29480）接入。
 */

import { randomUUID } from 'node:crypto';
import type { Context } from '@deepseek-ai/cordis';
import {
  compileSchema,
  validateValue,
  type EntityScope,
  type Json,
  type JsonSchema,
} from '@wisp/plugin-api';
import type {
  GameAdapter,
  GamePlaybookProvider,
  GameUsernameCheck,
  JoinBodyResult,
} from '@wisp/play-api';
import {
  resolvePcPluginConfig,
  type PcPluginConfig,
  type ResolvedPcPluginConfig,
} from './config-schema.js';
import { PC_DEFAULT_BRIDGE_PORT } from './connection/bridge-protocol.js';
import {
  makeWebSocketTransportFactory,
  PcBridgeSession,
  validatePcAddress,
  type PcBridgeTransportFactory,
} from './connection/bridge-session.js';
import { createPcPlaybookProvider } from './playbook.js';
import {
  PcCharacterRuntime,
  type PcCharacterObservation,
} from './runtime/character-runtime.js';
import { registerPcEntityTools } from './tools.js';

/** 共享桥接服务地址 Schema（绝不含 `writeOnly` 字段）。 */
export const PC_ADDRESS_SCHEMA: JsonSchema = {
  type: 'object',
  title: 'Planet Crafter 本地桥接地址',
  properties: {
    host: {
      type: 'string',
      minLength: 1,
      default: '127.0.0.1',
      description: '主机 IP 或主机名（本机一般填 127.0.0.1）',
    },
    port: {
      type: 'integer',
      minimum: 1,
      maximum: 65535,
      default: PC_DEFAULT_BRIDGE_PORT,
      description: 'BepInEx 桥接 Mod 监听端口（默认 29480）',
    },
  },
  required: ['host', 'port'],
  additionalProperties: false,
};

/** 实体私有身份 Schema（仅需角色名，首次入局自动沿用伙伴显示名）。 */
export const PC_IDENTITY_SCHEMA: JsonSchema = {
  type: 'object',
  title: 'Planet Crafter 宇航员代号',
  properties: {
    username: {
      type: 'string',
      minLength: 1,
      maxLength: 24,
      description: '游戏内显示的宇航员名称',
    },
  },
  required: ['username'],
  additionalProperties: false,
};

export const PC_USERNAME_RULE_HINT =
  '1–24 位非空名称，支持英文、数字、下划线与中文（不可含控制字符或首尾空白）';

const COMPILED_ADDRESS_SCHEMA = (() => {
  const res = compileSchema(PC_ADDRESS_SCHEMA);
  if (!res.ok) throw new Error(`PC_ADDRESS_SCHEMA invalid: ${res.message}`);
  return res.compiled;
})();

const COMPILED_IDENTITY_SCHEMA = (() => {
  const res = compileSchema(PC_IDENTITY_SCHEMA);
  if (!res.ok) throw new Error(`PC_IDENTITY_SCHEMA invalid: ${res.message}`);
  return res.compiled;
})();

interface ActiveEntityBinding {
  readonly entityId: string;
  readonly bodyId: string;
  readonly username: string;
  readonly runtime: PcCharacterRuntime;
  readonly disposeTools: () => void;
  readonly disposeScopeEffect: (() => Promise<void> | void) | null;
}

type BodyLostListener = (entityId: string, kind: 'lost' | 'died', detail: string) => void;

export class PcGameAdapter implements GameAdapter {
  readonly gameId = 'planetcrafter';
  readonly pluginId = 'wisp-plugin-planetcrafter';
  readonly displayName = 'Planet Crafter';
  readonly addressSchema: JsonSchema = PC_ADDRESS_SCHEMA;
  readonly identitySchema: JsonSchema = PC_IDENTITY_SCHEMA;
  readonly identityUsernameOnly = true;
  readonly usernameRuleHint = PC_USERNAME_RULE_HINT;
  readonly speechChannel = { channel: 'planetcrafter', toolName: 'pc_say' } as const;
  readonly playbook: GamePlaybookProvider = createPcPlaybookProvider();

  readonly #ctx: Context;
  readonly #config: ResolvedPcPluginConfig;
  readonly #transportFactory: PcBridgeTransportFactory;
  readonly #bindings = new Map<string, ActiveEntityBinding>();
  readonly #teardownPromises = new Map<string, Promise<void>>();
  readonly #bodyLostListeners = new Set<BodyLostListener>();

  #globalHalted = false;
  #globalHaltReason: string | null = null;
  #disposed = false;

  constructor(ctx: Context, rawConfig?: PcPluginConfig) {
    this.#ctx = ctx;
    this.#config = resolvePcPluginConfig(rawConfig);
    this.#transportFactory =
      this.#config.transportFactory ?? makeWebSocketTransportFactory();
  }

  validateUsername(username: string): GameUsernameCheck {
    if (typeof username !== 'string') {
      return { ok: false, reason: '宇航员名称须为字符串' };
    }
    const trimmed = username.trim();
    if (trimmed === '' || trimmed.length > 24 || /[\r\n\t\0]/.test(trimmed)) {
      return { ok: false, reason: PC_USERNAME_RULE_HINT };
    }
    return { ok: true };
  }

  async join(
    scope: EntityScope,
    input: {
      readonly address: Json;
      readonly identity: Json;
      readonly entityConfig?: Json;
    },
  ): Promise<JoinBodyResult> {
    if (this.#disposed) {
      return { ok: false, reason: 'adapter-disposed', detail: 'Planet Crafter 适配器已卸载' };
    }
    if (this.#globalHalted) {
      return {
        ok: false,
        reason: 'kernel-halted',
        detail: '内核处于急停状态，禁止建立游戏连接',
      };
    }

    const addrDiags = validateValue(COMPILED_ADDRESS_SCHEMA, input.address);
    if (addrDiags.length > 0) {
      return {
        ok: false,
        reason: 'address-invalid',
        detail: addrDiags.map((d) => `${d.path}: ${d.message}`).join('; '),
      };
    }
    const parsedAddr = validatePcAddress(input.address);
    if (!parsedAddr.ok) {
      return { ok: false, reason: 'address-invalid', detail: parsedAddr.reason };
    }

    const idDiags = validateValue(COMPILED_IDENTITY_SCHEMA, input.identity);
    if (idDiags.length > 0) {
      return {
        ok: false,
        reason: 'identity-invalid',
        detail: idDiags.map((d) => `${d.path}: ${d.message}`).join('; '),
      };
    }
    const rawUser = (input.identity as Record<string, Json>)['username'];
    const username = typeof rawUser === 'string' ? rawUser.trim() : '';
    const nameCheck = this.validateUsername(username);
    if (!nameCheck.ok) {
      return { ok: false, reason: 'identity-invalid', detail: nameCheck.reason };
    }

    while (this.#bindings.has(scope.entityId) || this.#teardownPromises.has(scope.entityId)) {
      if (this.#bindings.has(scope.entityId)) {
        await this.#teardownBinding(scope.entityId, null);
      } else {
        const pending = this.#teardownPromises.get(scope.entityId);
        if (pending !== undefined) await pending;
      }
    }

    const session = new PcBridgeSession({
      entityId: scope.entityId,
      username,
      address: parsedAddr.value,
      requestTimeoutMs: this.#config.actionTimeoutMs,
      transportFactory: this.#transportFactory,
      onIsolatedError: (err, context) => {
        this.#config.onIsolatedError?.(scope.entityId, err, context);
      },
    });

    try {
      await session.connect();
    } catch (err) {
      return {
        ok: false,
        reason: 'body-connect-failed',
        detail: err instanceof Error ? err.message : String(err),
      };
    }

    if (this.#disposed || this.#globalHalted) {
      await session.disconnect('halted_during_join').catch(() => {});
      return { ok: false, reason: 'kernel-halted', detail: '建连期间已进入急停' };
    }

    const bodyId = `pc-${scope.entityId}-${randomUUID().slice(0, 8)}`;
    const runtime = new PcCharacterRuntime({
      entityId: scope.entityId,
      username,
      session,
      config: this.#config,
      onObservation: (obs) => this.#forwardObservation(scope, obs),
      onBodyLost: (kind, detail) => {
        if (this.#bindings.get(scope.entityId)?.bodyId === bodyId) {
          void this.#teardownBinding(scope.entityId, { kind, detail });
        }
      },
    });

    const disposeTools = registerPcEntityTools(scope, runtime);
    let disposeScopeEffect: (() => Promise<void> | void) | null = null;
    if (typeof scope.ctx.effect === 'function') {
      try {
        disposeScopeEffect = scope.ctx.effect(
          () => async () => {
            if (this.#bindings.get(scope.entityId)?.bodyId === bodyId) {
              await this.#teardownBinding(scope.entityId, null);
            }
          },
          `wisp-plugin-planetcrafter:body:${bodyId}`,
        );
      } catch {
        disposeScopeEffect = null;
      }
    }

    this.#bindings.set(scope.entityId, {
      entityId: scope.entityId,
      bodyId,
      username,
      runtime,
      disposeTools,
      disposeScopeEffect,
    });

    return { ok: true, bodyId };
  }

  async leave(scope: EntityScope, _reason: string): Promise<void> {
    await this.#teardownBinding(scope.entityId, null);
  }

  isBodyLive(entityId: string): boolean {
    return this.#bindings.get(entityId)?.runtime.isLive ?? false;
  }

  onBodyLost(listener: BodyLostListener): () => void {
    this.#bodyLostListeners.add(listener);
    return () => this.#bodyLostListeners.delete(listener);
  }

  getRuntime(entityId: string): PcCharacterRuntime | undefined {
    return this.#bindings.get(entityId)?.runtime;
  }

  async haltAll(reason: string | null): Promise<void> {
    this.#globalHalted = true;
    this.#globalHaltReason = reason;
    const tasks: Promise<void>[] = [];
    for (const binding of this.#bindings.values()) {
      tasks.push(binding.runtime.halt(reason ?? 'kernel-halt'));
    }
    await Promise.all(tasks);
  }

  resumeAll(): void {
    this.#globalHalted = false;
    this.#globalHaltReason = null;
    for (const binding of this.#bindings.values()) {
      binding.runtime.resume();
    }
  }

  async disposeAll(): Promise<void> {
    if (this.#disposed) return;
    this.#disposed = true;
    const entityIds = Array.from(this.#bindings.keys());
    await Promise.all(entityIds.map((id) => this.#teardownBinding(id, null)));
    this.#bodyLostListeners.clear();
  }

  async #teardownBinding(
    entityId: string,
    lostReport: { readonly kind: 'lost' | 'died'; readonly detail: string } | null,
  ): Promise<void> {
    const existing = this.#teardownPromises.get(entityId);
    if (existing !== undefined) {
      await existing;
      return;
    }

    const binding = this.#bindings.get(entityId);
    if (binding === undefined) return;
    this.#bindings.delete(entityId);

    const job = (async () => {
      try {
        binding.disposeTools();
      } catch {
        /* ignore */
      }
      try {
        await binding.disposeScopeEffect?.();
      } catch {
        /* ignore */
      }
      await binding.runtime.dispose(lostReport?.detail ?? 'leave').catch(() => {});

      if (lostReport !== null && !this.#disposed) {
        for (const listener of this.#bodyLostListeners) {
          try {
            listener(entityId, lostReport.kind, lostReport.detail);
          } catch (err) {
            this.#config.onIsolatedError?.(entityId, err, 'adapter-body-lost');
          }
        }
      }
    })();

    this.#teardownPromises.set(entityId, job);
    try {
      await job;
    } finally {
      if (this.#teardownPromises.get(entityId) === job) {
        this.#teardownPromises.delete(entityId);
      }
    }
  }

  #forwardObservation(scope: EntityScope, obs: PcCharacterObservation): void {
    if (this.#disposed || this.#globalHalted) return;
    const sourceKind = obs.kind === 'chat' ? 'external' : 'observation';
    try {
      void scope
        .enqueueTrigger({
          sourceKind,
          ...(obs.sourceActor !== undefined ? { sourceActorId: obs.sourceActor } : {}),
          content: obs.summary,
          allowSilence: true,
          createdAtMs: Math.max(0, Math.trunc(obs.occurredAtMs)),
        })
        .catch((err) => {
          this.#config.onIsolatedError?.(scope.entityId, err, `enqueueTrigger:${obs.kind}`);
        });
    } catch (err) {
      this.#config.onIsolatedError?.(scope.entityId, err, `enqueueTrigger:sync:${obs.kind}`);
    }
  }
}
