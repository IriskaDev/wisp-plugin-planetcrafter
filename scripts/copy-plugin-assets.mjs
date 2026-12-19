#!/usr/bin/env node
/**
 * 构建后资产校验脚本：
 *   导入编译后的 `dist/config-schema.js`，经 `@wisp/plugin-api` 的 `compileSchema`
 *   校验后写出 `dist/config-schema.json`（与 `package.json#wisp.configSchema` 对齐）。
 */

import { writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compileSchema } from '@wisp/plugin-api';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = join(REPO_ROOT, 'dist');

async function emitConfigSchema() {
  const schemaModUrl = pathToFileURL(join(DIST_DIR, 'config-schema.js')).href;
  const mod = await import(schemaModUrl);
  const schema = mod.PC_PLUGIN_CONFIG_SCHEMA ?? mod.configSchema;
  if (schema === undefined || schema === null || typeof schema !== 'object') {
    throw new Error('dist/config-schema.js 未导出 PC_PLUGIN_CONFIG_SCHEMA / configSchema');
  }

  const compiled = compileSchema(schema);
  if (!compiled.ok) {
    throw new Error(`Planet Crafter 插件配置 Schema 未通过校验：${compiled.message}`);
  }

  const targetPath = join(DIST_DIR, 'config-schema.json');
  await writeFile(targetPath, `${JSON.stringify(schema, null, 2)}\n`, 'utf8');
  return targetPath;
}

const schemaPath = await emitConfigSchema();
console.log(`[copy-plugin-assets] wrote ${schemaPath}`);
