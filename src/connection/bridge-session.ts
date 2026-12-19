/**
 * Unity BepInEx 桥接会话层（本地 WebSocket 客户端 + 请求/响应匹配 + 断线清理）。
 *
 * 对应 `wisp-plugin-minecraft` 中的 `src/connection/bot-session.ts`。
 */

import type { Json } from '@wisp/plugin-api';
import {
  PC_BRIDGE_PROTOCOL_VERSION,
  PC_DEFAULT_BRIDGE_HOST,
  PC_DEFAULT_BRIDGE_PORT,
  type PcBridgeEventEnvelope,
  type PcBridgeEventName,
  type PcBridgeMethod,
  type PcBridgeRequestEnvelope,
  type PcBridgeResponseEnvelope,
  type PcSurvivalMode,
  type PcWorldSnapshot,
} from './bridge-protocol.js';

export interface PcBridgeAddressConfig {
  readonly host: string;
  readonly port: number;
}

export interface PcBridgeIdentityConfig {
  readonly username: string;
}

export interface PcBridgeTransport {
  send(rawJson: string): void;
  onMessage(cb: (rawJson: string) => void): () => void;
  onClose(cb: (reason: string) => void): () => void;
  close(reason?: string): void;
  isOpen(): boolean;
}

export type PcBridgeTransportFactory = (
  address: PcBridgeAddressConfig,
) => Promise<PcBridgeTransport>;

/** 基于 Node 24+ 原生 `WebSocket` 的默认本地桥接传输工厂（零第三方 WS 依赖）。 */
export function makeWebSocketTransportFactory(): PcBridgeTransportFactory {
  return async (address) => {
    const host = address.host.trim() || PC_DEFAULT_BRIDGE_HOST;
    const port =
      Number.isInteger(address.port) && address.port >= 1 && address.port <= 65535
        ? address.port
        : PC_DEFAULT_BRIDGE_PORT;
    const url = `ws://${host}:${port}/wisp-pc-bridge`;

    const wsCtor = Reflect.get(globalThis, 'WebSocket') as
      | (new (url: string) => {
          readyState: number;
          send(data: string): void;
          close(code?: number, reason?: string): void;
          addEventListener(type: string, listener: (ev: unknown) => void): void;
          removeEventListener(type: string, listener: (ev: unknown) => void): void;
        })
      | undefined;

    if (typeof wsCtor !== 'function') {
      throw new Error('当前 Node 运行时缺少全局 WebSocket 支持，请使用 Node >= 24');
    }

    const socket = new wsCtor(url);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`连接 Planet Crafter 桥接服务超时 (${url})`));
      }, 5000);

      const onOpen = (): void => {
        clearTimeout(timer);
        socket.removeEventListener('error', onError);
        resolve();
      };
      const onError = (): void => {
        clearTimeout(timer);
        socket.removeEventListener('open', onOpen);
        reject(
          new Error(
            `无法连接 Planet Crafter 本地桥接 Mod (${url})，请确认游戏已启动且 BepInEx 桥接 Mod 正在监听`,
          ),
        );
      };
      socket.addEventListener('open', onOpen);
      socket.addEventListener('error', onError);
    });

    return {
      send(rawJson: string): void {
        socket.send(rawJson);
      },
      onMessage(cb: (rawJson: string) => void): () => void {
        const listener = (ev: unknown): void => {
          const data =
            ev !== null && typeof ev === 'object' ? Reflect.get(ev, 'data') : undefined;
          if (typeof data === 'string') {
            cb(data);
          }
        };
        socket.addEventListener('message', listener);
        return () => socket.removeEventListener('message', listener);
      },
      onClose(cb: (reason: string) => void): () => void {
        const listener = (ev: unknown): void => {
          const rawReason =
            ev !== null && typeof ev === 'object' ? Reflect.get(ev, 'reason') : undefined;
          const reason = typeof rawReason === 'string' && rawReason.trim() !== '' ? rawReason : 'bridge_closed';
          cb(reason);
        };
        socket.addEventListener('close', listener);
        return () => socket.removeEventListener('close', listener);
      },
      close(reason?: string): void {
        try {
          socket.close(1000, reason?.slice(0, 120) ?? 'disconnect');
        } catch {
          /* ignore */
        }
      },
      isOpen(): boolean {
        return socket.readyState === 1;
      },
    };
  };
}

export function validatePcAddress(raw: Json): {
  readonly ok: true;
  readonly value: PcBridgeAddressConfig;
} | {
  readonly ok: false;
  readonly reason: string;
} {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: '地址格式须为对象 { host, port }' };
  }
  const rec = raw as Record<string, Json>;
  const hostRaw = rec['host'];
  const host = typeof hostRaw === 'string' ? hostRaw.trim() : '';
  if (host === '') {
    return { ok: false, reason: 'host 不能为空（本机填 127.0.0.1）' };
  }
  const portRaw = rec['port'];
  const port =
    typeof portRaw === 'number' && Number.isInteger(portRaw)
      ? portRaw
      : PC_DEFAULT_BRIDGE_PORT;
  if (port < 1 || port > 65535) {
    return { ok: false, reason: 'port 须在 1–65535 之间' };
  }
  return { ok: true, value: { host, port } };
}

interface PendingCall {
  readonly resolve: (data: Json | undefined) => void;
  readonly reject: (err: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

export type PcSessionEventHandler = (event: PcBridgeEventEnvelope) => void;
export type PcSessionLostHandler = (reason: string) => void;

export interface PcBridgeSessionOptions {
  readonly entityId: string;
  readonly username: string;
  readonly address: PcBridgeAddressConfig;
  readonly requestTimeoutMs: number;
  readonly transportFactory: PcBridgeTransportFactory;
  readonly skinIndex?: number;
  readonly survivalMode?: PcSurvivalMode;
  readonly onIsolatedError?: (err: unknown, context: string) => void;
}

/**
 * 单个伙伴在 Planet Crafter 世界内的桥接会话。
 */
export class PcBridgeSession {
  readonly #opts: PcBridgeSessionOptions;
  readonly #pending = new Map<string, PendingCall>();
  readonly #eventListeners = new Set<PcSessionEventHandler>();
  readonly #lostListeners = new Set<PcSessionLostHandler>();

  #transport: PcBridgeTransport | null = null;
  #offMessage: (() => void) | null = null;
  #offClose: (() => void) | null = null;
  #connected = false;
  #disposed = false;
  #reqSeq = 0;
  #latestSnapshot: PcWorldSnapshot | null = null;

  constructor(opts: PcBridgeSessionOptions) {
    this.#opts = opts;
  }

  get isLive(): boolean {
    return !this.#disposed && this.#connected && (this.#transport?.isOpen() ?? false);
  }

  get latestSnapshot(): PcWorldSnapshot | null {
    return this.#latestSnapshot;
  }

  onEvent(handler: PcSessionEventHandler): () => void {
    this.#eventListeners.add(handler);
    return () => this.#eventListeners.delete(handler);
  }

  onLost(handler: PcSessionLostHandler): () => void {
    this.#lostListeners.add(handler);
    return () => this.#lostListeners.delete(handler);
  }

  async connect(): Promise<PcWorldSnapshot | null> {
    if (this.#disposed) {
      throw new Error('PcBridgeSession 已销毁，不可重复连接');
    }
    const transport = await this.#opts.transportFactory(this.#opts.address);
    if (this.#disposed) {
      transport.close('session_disposed_during_connect');
      throw new Error('PcBridgeSession 已在建连期间销毁');
    }

    this.#transport = transport;
    this.#offMessage = transport.onMessage((raw) => this.#handleRawMessage(raw));
    this.#offClose = transport.onClose((reason) => this.#handleTransportClosed(reason));
    this.#connected = true;

    try {
      await this.request('hello', {
        protocolVersion: PC_BRIDGE_PROTOCOL_VERSION,
        pluginId: 'wisp-plugin-planetcrafter',
      });
      const spawnParams: Record<string, Json> = {
        username: this.#opts.username,
        ...(this.#opts.skinIndex !== undefined ? { skinIndex: this.#opts.skinIndex } : {}),
        ...(this.#opts.survivalMode !== undefined ? { survivalMode: this.#opts.survivalMode } : {}),
      };
      const spawnRes = await this.request('spawn_companion', spawnParams);
      if (
        spawnRes !== null &&
        spawnRes !== undefined &&
        typeof spawnRes === 'object' &&
        !Array.isArray(spawnRes)
      ) {
        const snapRaw = Reflect.get(spawnRes, 'snapshot');
        if (snapRaw !== null && snapRaw !== undefined && typeof snapRaw === 'object') {
          this.#latestSnapshot = snapRaw as unknown as PcWorldSnapshot;
        }
      }
      return this.#latestSnapshot;
    } catch (err) {
      await this.disconnect('handshake_failed');
      throw err;
    }
  }

  async request(
    method: PcBridgeMethod,
    params: Record<string, Json> = {},
    timeoutMs = this.#opts.requestTimeoutMs,
  ): Promise<Json | undefined> {
    if (!this.isLive || this.#transport === null) {
      throw new Error(`Planet Crafter 桥接未就绪（method=${method}）`);
    }

    const id = `pc_${++this.#reqSeq}`;
    const envelope: PcBridgeRequestEnvelope = {
      type: 'request',
      id,
      entityId: this.#opts.entityId,
      method,
      params,
    };

    return await new Promise<Json | undefined>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`桥接调用 ${method} 超时（>${timeoutMs}ms）`));
      }, timeoutMs);

      this.#pending.set(id, { resolve, reject, timer });
      try {
        this.#transport?.send(JSON.stringify(envelope));
      } catch (err) {
        clearTimeout(timer);
        this.#pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  async disconnect(reason = 'leave'): Promise<void> {
    if (this.#disposed) return;
    this.#disposed = true;

    const wasOpen = this.#connected && (this.#transport?.isOpen() ?? false);
    if (wasOpen && this.#transport !== null) {
      try {
        const envelope: PcBridgeRequestEnvelope = {
          type: 'request',
          id: `pc_${++this.#reqSeq}`,
          entityId: this.#opts.entityId,
          method: 'despawn_companion',
          params: { reason },
        };
        this.#transport.send(JSON.stringify(envelope));
      } catch {
        /* ignore */
      }
    }

    this.#connected = false;
    this.#rejectAllPending(new Error(`会话已断开: ${reason}`));
    this.#cleanupTransport(reason);
  }

  #cleanupTransport(reason: string): void {
    this.#offMessage?.();
    this.#offClose?.();
    this.#offMessage = null;
    this.#offClose = null;
    if (this.#transport !== null) {
      this.#transport.close(reason);
      this.#transport = null;
    }
  }

  #rejectAllPending(err: Error): void {
    for (const [id, pending] of this.#pending) {
      clearTimeout(pending.timer);
      pending.reject(err);
      this.#pending.delete(id);
    }
  }

  #handleRawMessage(rawJson: string): void {
    if (this.#disposed) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch (err) {
      this.#opts.onIsolatedError?.(err, 'bridge-json-parse');
      return;
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return;

    const type = Reflect.get(parsed, 'type');
    if (type === 'response') {
      const resp = parsed as PcBridgeResponseEnvelope;
      const pending = this.#pending.get(resp.id);
      if (pending === undefined) return;
      this.#pending.delete(resp.id);
      clearTimeout(pending.timer);
      if (resp.ok) {
        pending.resolve(resp.data);
      } else {
        const msg = resp.error?.message ?? resp.error?.code ?? 'bridge_error';
        pending.reject(new Error(msg));
      }
      return;
    }

    if (type === 'event') {
      const evt = parsed as PcBridgeEventEnvelope;
      if (evt.entityId !== undefined && evt.entityId !== this.#opts.entityId) {
        return;
      }
      if (evt.event === 'snapshot' && evt.payload !== null && typeof evt.payload === 'object') {
        this.#latestSnapshot = evt.payload as unknown as PcWorldSnapshot;
      }
      for (const listener of this.#eventListeners) {
        try {
          listener(evt);
        } catch (err) {
          this.#opts.onIsolatedError?.(err, `bridge-event:${evt.event}`);
        }
      }
    }
  }

  #handleTransportClosed(reason: string): void {
    if (this.#disposed) return;
    const wasConnected = this.#connected;
    this.#connected = false;
    this.#rejectAllPending(new Error(`连接已关闭: ${reason}`));
    this.#cleanupTransport(reason);
    if (wasConnected) {
      for (const listener of this.#lostListeners) {
        try {
          listener(reason);
        } catch (err) {
          this.#opts.onIsolatedError?.(err, 'bridge-lost-listener');
        }
      }
    }
  }
}

export type { PcBridgeEventName };
