/**
 * `@wisp/plugin-planetcrafter` — The Planet Crafter 同进程 Cordis 插件入口。
 *
 * 导出标准 Cordis 插件契约（`name` / `inject` / `configSchema` / `apply` 与 default 导出），
 * 通过 `ctx.play.registerGame()` 注册 `PcGameAdapter`，并监听 `kernel/halt` 与 `kernel/resume`。
 */

import '@wisp/plugin-api';
import '@wisp/play-api';
import type { Context } from '@deepseek-ai/cordis';
import {
  PcGameAdapter,
  PC_ADDRESS_SCHEMA,
  PC_IDENTITY_SCHEMA,
  PC_USERNAME_RULE_HINT,
} from './adapter.js';
import {
  PC_ENTITY_CONFIG_SCHEMA,
  PC_PLUGIN_CONFIG_SCHEMA,
  configSchema,
  resolvePcPluginConfig,
  resolvePcSurvivalMode,
  type PcPluginConfig,
  type PcPluginJsonConfig,
  type ResolvedPcPluginConfig,
} from './config-schema.js';
import { createPcPlaybookProvider, type PcCatalogRuntimeLookup } from './playbook.js';
import {
  PC_CORE_TOOL_NAMES,
  PC_TOOL_NAMES,
  PC_VISION_TOOL_NAMES,
  PC_WORLD_VIEW_CONTEXT_NAME,
  createPcTools,
  registerPcEntityTools,
  type CreatePcToolsOptions,
  type PcCoreToolName,
  type PcToolName,
  type PcVisionToolName,
} from './tools.js';

export const name = 'wisp-plugin-planetcrafter';

export const inject = ['kernel', 'entities', 'tools', 'prompts', 'play'] as const;

export {
  PC_PLUGIN_CONFIG_SCHEMA,
  PC_ENTITY_CONFIG_SCHEMA,
  configSchema,
  resolvePcPluginConfig,
  resolvePcSurvivalMode,
  type PcPluginConfig,
  type PcPluginJsonConfig,
  type ResolvedPcPluginConfig,
};

export {
  PcGameAdapter,
  PC_ADDRESS_SCHEMA,
  PC_IDENTITY_SCHEMA,
  PC_USERNAME_RULE_HINT,
};

export { createPcPlaybookProvider, type PcCatalogRuntimeLookup };

export {
  PC_CORE_TOOL_NAMES,
  PC_VISION_TOOL_NAMES,
  PC_TOOL_NAMES,
  PC_WORLD_VIEW_CONTEXT_NAME,
  createPcTools,
  registerPcEntityTools,
  type CreatePcToolsOptions,
  type PcCoreToolName,
  type PcVisionToolName,
  type PcToolName,
};

export * from './connection/bridge-protocol.js';
export * from './connection/bridge-session.js';
export * from './perception/world-view.js';
export * from './reflex/survival-reflex.js';
export * from './runtime/character-runtime.js';
export * from './safety/build-policy.js';

export function apply(ctx: Context, config?: PcPluginConfig): void {
  const adapter = new PcGameAdapter(ctx, config);
  const unregisterGame = ctx.play.registerGame(adapter);

  const offHalt = ctx.on('kernel/halt', async (reason) => {
    await adapter.haltAll(reason);
  });

  const offResume = ctx.on('kernel/resume', () => {
    adapter.resumeAll();
  });

  ctx.effect(
    () => async () => {
      offHalt();
      offResume();
      unregisterGame();
      await adapter.disposeAll();
    },
    'wisp-plugin-planetcrafter:lifecycle',
  );
}

const planetCrafterPlugin = {
  name,
  inject: [...inject] as string[],
  configSchema,
  apply,
};

export default planetCrafterPlugin;
