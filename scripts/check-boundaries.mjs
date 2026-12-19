#!/usr/bin/env node
/**
 * 架构边界校验（@wisp/plugin-planetcrafter 单包模式）：
 *   1. `src/` 仅导入白名单包且零内核内部源码直引；
 *   2. `src/` 零 `as never` 类型逃逸；
 *   3. `package.json#wisp` 清单与 `dist/config-schema.json` 合法且通过 `compileSchema`。
 */

import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileSchema } from '@wisp/plugin-api';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = join(REPO_ROOT, 'src');
const ALLOWED_PACKAGES = new Set(['@deepseek-ai/cordis', '@wisp/play-api', '@wisp/plugin-api']);

async function listTsFiles(dir) {
  const out = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      out.push(...(await listTsFiles(p)));
    } else if (e.isFile() && e.name.endsWith('.ts')) {
      out.push(p);
    }
  }
  return out;
}

const tsFiles = await listTsFiles(SRC_DIR);
const importErrors = [];
const asNeverErrors = [];
const IMPORT_RE = /^\s*(?:import|export)\s+(?:type\s+)?(?:[^'"`]+?\s+from\s+)?['"]([^'"]+)['"]/gm;

for (const file of tsFiles) {
  const content = await readFile(file, 'utf8');
  if (/\bas\s+never\b/.test(content)) {
    asNeverErrors.push(file);
  }
  IMPORT_RE.lastIndex = 0;
  let m;
  while ((m = IMPORT_RE.exec(content)) !== null) {
    const spec = m[1];
    if (spec.startsWith('.') || spec.startsWith('node:')) continue;
    const pkgName = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
    if (!ALLOWED_PACKAGES.has(pkgName) || spec.includes('packages/') || spec.includes('/wisp/src')) {
      importErrors.push(`${file} -> ${spec}`);
    }
  }
}

if (importErrors.length > 0) {
  throw new Error(`发现越权依赖引用:\n${importErrors.join('\n')}`);
}
if (asNeverErrors.length > 0) {
  throw new Error(`发现禁止的 \`as never\`:\n${asNeverErrors.join('\n')}`);
}

const pkg = JSON.parse(await readFile(join(REPO_ROOT, 'package.json'), 'utf8'));
if (pkg.wisp?.pluginId !== 'wisp-plugin-planetcrafter') {
  throw new Error(`package.json wisp.pluginId 不匹配: ${pkg.wisp?.pluginId}`);
}
const schemaRaw = JSON.parse(await readFile(join(REPO_ROOT, 'dist', 'config-schema.json'), 'utf8'));
const compiled = compileSchema(schemaRaw);
if (!compiled.ok) {
  throw new Error(`dist/config-schema.json 校验失败: ${compiled.message}`);
}

console.log(`PASS  src/ 扫描 ${tsFiles.length} 个文件：零越权引用、零 as never`);
console.log('PASS  package.json 清单与 dist/config-schema.json 校验通过');
