#!/usr/bin/env node
/**
 * 单包 Cordis 插件架构边界与安全契约检查（`@wisp/plugin-planetcrafter`）。
 *
 * 6 项强制校验：
 *   1. `src/` 仅导入白名单包（`@deepseek-ai/cordis` / `@wisp/play-api` / `@wisp/plugin-api`）或相对/`node:` 路径，
 *      零内核内部源码直引（`../wisp/src`、`wisp-kernel`、`packages/`）且零旧协议残留（`wisp-plugin/2`、`wisp-hsm/2`、`@wisp/plugin-sdk`）；
 *   2. `src/` 零 `as never` 且零 `: any` / `as any` / `<any>`；
 *   3. `src/` 纯 ESM（零 `require(` 调用）；
 *   4. `package.json#wisp.pluginId === 'wisp-plugin-planetcrafter'` 且 `dist/config-schema.json` 通过 `compileSchema`；
 *   5. 建造安全护栏：`src/safety/build-policy.ts`（若存在）必须显式禁用居住仓/房间类结构，
 *      且 `src/tools.ts` 不得注册拆除工具（`pc_deconstruct` / `pc_demolish`）；
 *   6. 测试登记检查：`tests/*.mjs` 下每个文件均已登记到 `scripts/run-tests.mjs`。
 *
 * 用法：node scripts/check-boundaries.mjs
 */

import { access, readFile, readdir } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileSchema } from '@wisp/plugin-api';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = join(REPO_ROOT, 'src');
const TESTS_DIR = join(REPO_ROOT, 'tests');

const ALLOWED_PACKAGES = new Set([
  '@deepseek-ai/cordis',
  '@wisp/play-api',
  '@wisp/plugin-api',
]);

const LEGACY_TOKENS = [
  'wisp-plugin/2',
  'wisp-hsm/2',
  '@wisp/plugin-sdk',
];

const FORBIDDEN_HOUSING_KEYWORDS = [
  'LivingCompartment',
  'Pod',
  'Door',
  'Wall',
  'Biodome',
];

const FORBIDDEN_DECONSTRUCT_TOOLS = [
  'pc_deconstruct',
  'pc_demolish',
];

let checks = 0;
let failures = 0;

function pass(name, detail = '') {
  checks += 1;
  console.log(`PASS  ${name}${detail === '' ? '' : ` — ${detail}`}`);
}

function fail(name, detail) {
  checks += 1;
  failures += 1;
  console.log(`FAIL  ${name} — ${detail}`);
}

async function exists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function collectFiles(dir, extensions, base = dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const out = [];
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === 'dist') continue;
      out.push(...(await collectFiles(full, extensions, base)));
    } else if (extensions.some((ext) => e.name.endsWith(ext))) {
      out.push({ path: full, rel: full.slice(base.length + 1).replace(/\\/g, '/') });
    }
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

function blankChar(ch) {
  return ch === '\n' || ch === '\r' ? ch : ' ';
}

/**
 * 轻量词法扫描：产出等长的 `commentStripped`（去注释，保留字面量）与 `masked`（去注释与字面量内容，
 * 保留模板 `${...}` 内表达式与换行符偏移）。
 */
function scanSource(source) {
  const len = source.length;
  const stripped = new Array(len);
  const masked = new Array(len);
  const templateBraceDepths = [];
  let depth = 0;

  const scanTemplateBody = (startIdx) => {
    let i = startIdx;
    while (i < len) {
      const c = source[i];
      if (c === '\\') {
        stripped[i] = c;
        masked[i] = ' ';
        i += 1;
        if (i < len) {
          stripped[i] = source[i];
          masked[i] = blankChar(source[i]);
          i += 1;
        }
        continue;
      }
      if (c === '`') {
        stripped[i] = '`';
        masked[i] = '`';
        i += 1;
        return i;
      }
      if (c === '$' && i + 1 < len && source[i + 1] === '{') {
        stripped[i] = '$';
        masked[i] = '$';
        i += 1;
        stripped[i] = '{';
        masked[i] = '{';
        i += 1;
        templateBraceDepths.push(depth);
        depth += 1;
        return i;
      }
      stripped[i] = c;
      masked[i] = blankChar(c);
      i += 1;
    }
    return i;
  };

  let i = 0;
  while (i < len) {
    const ch = source[i];
    const next = i + 1 < len ? source[i + 1] : '';

    if (ch === '/' && next === '/') {
      while (i < len && source[i] !== '\n') {
        const b = blankChar(source[i]);
        stripped[i] = b;
        masked[i] = b;
        i += 1;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      stripped[i] = ' ';
      masked[i] = ' ';
      i += 1;
      if (i < len) {
        stripped[i] = ' ';
        masked[i] = ' ';
        i += 1;
      }
      while (i < len) {
        const c = source[i];
        const n = i + 1 < len ? source[i + 1] : '';
        stripped[i] = blankChar(c);
        masked[i] = blankChar(c);
        i += 1;
        if (c === '*' && n === '/') {
          stripped[i] = ' ';
          masked[i] = ' ';
          i += 1;
          break;
        }
      }
      continue;
    }

    if (ch === "'" || ch === '"') {
      const quote = ch;
      stripped[i] = ch;
      masked[i] = ch;
      i += 1;
      while (i < len) {
        const c = source[i];
        if (c === '\\') {
          stripped[i] = c;
          masked[i] = ' ';
          i += 1;
          if (i < len) {
            stripped[i] = source[i];
            masked[i] = blankChar(source[i]);
            i += 1;
          }
          continue;
        }
        if (c === quote) {
          stripped[i] = c;
          masked[i] = c;
          i += 1;
          break;
        }
        stripped[i] = c;
        masked[i] = blankChar(c);
        i += 1;
      }
      continue;
    }

    if (ch === '`') {
      stripped[i] = '`';
      masked[i] = '`';
      i += 1;
      i = scanTemplateBody(i);
      continue;
    }

    if (
      ch === '}' &&
      templateBraceDepths.length > 0 &&
      templateBraceDepths[templateBraceDepths.length - 1] === depth - 1
    ) {
      depth -= 1;
      templateBraceDepths.pop();
      stripped[i] = '}';
      masked[i] = '}';
      i += 1;
      i = scanTemplateBody(i);
      continue;
    }

    if (ch === '{') depth += 1;
    else if (ch === '}') depth = Math.max(0, depth - 1);

    stripped[i] = ch;
    masked[i] = ch;
    i += 1;
  }

  return {
    commentStripped: stripped.join(''),
    masked: masked.join(''),
  };
}

function offsetToLine(source, offset) {
  let line = 1;
  for (let i = 0; i < offset && i < source.length; i += 1) {
    if (source[i] === '\n') line += 1;
  }
  return line;
}

function extractModuleSpecifiers(source) {
  const { commentStripped, masked } = scanSource(source);
  const specs = [];

  const readLiteralAt = (quoteIdx) => {
    const quote = commentStripped[quoteIdx];
    if (quote !== "'" && quote !== '"') return null;
    let end = quoteIdx + 1;
    while (end < commentStripped.length) {
      const c = commentStripped[end];
      if (c === '\\') {
        end += 2;
        continue;
      }
      if (c === quote) {
        return commentStripped.slice(quoteIdx + 1, end);
      }
      end += 1;
    }
    return null;
  };

  const patterns = [
    /\b(?:import|export)\b[^;{}]*?(?:\{[\s\S]*?\})?\s*\bfrom\s*(['"])/g,
    /(?:^|[;\n])\s*import\s*(['"])/g,
    /\bimport\s*\(\s*(['"])/g,
  ];

  const seen = new Set();
  for (const re of patterns) {
    let m;
    while ((m = re.exec(masked)) !== null) {
      const quoteIdx = m.index + m[0].length - 1;
      if (seen.has(quoteIdx)) continue;
      seen.add(quoteIdx);
      const spec = readLiteralAt(quoteIdx);
      if (spec !== null) {
        specs.push({ spec, line: offsetToLine(source, quoteIdx) });
      }
    }
  }

  return specs;
}

function barePackageName(spec) {
  if (spec.startsWith('@')) {
    const parts = spec.split('/');
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : spec;
  }
  const slash = spec.indexOf('/');
  return slash === -1 ? spec : spec.slice(0, slash);
}

async function main() {
  console.log('=== 边界检查（@wisp/plugin-planetcrafter 单包模式，6 项） ===\n');

  const tsFiles = await collectFiles(SRC_DIR, ['.ts']);
  if (tsFiles.length === 0) {
    fail('src/ 存在 TypeScript 源码', `${SRC_DIR} 下未找到 .ts 文件`);
    process.exit(1);
  }

  const fileRecords = await Promise.all(
    tsFiles.map(async (f) => {
      const content = await readFile(f.path, 'utf8');
      return { ...f, content, ...scanSource(content) };
    }),
  );

  // ---- 检查 1：白名单导入、零内核内部源码直引、零旧协议残留 ----
  {
    const srcRootPrefix = SRC_DIR.endsWith(sep) ? SRC_DIR : `${SRC_DIR}${sep}`;
    const errors = [];

    for (const f of fileRecords) {
      const lines = f.content.split(/\r?\n/);
      for (let i = 0; i < lines.length; i += 1) {
        for (const token of LEGACY_TOKENS) {
          if (lines[i].includes(token)) {
            errors.push(`src/${f.rel}:${i + 1} 旧协议残留 (${token})`);
          }
        }
      }

      const kernelRe = /\.\.\/wisp\/src|\bwisp-kernel\b|packages\//g;
      let km;
      while ((km = kernelRe.exec(f.commentStripped)) !== null) {
        errors.push(`src/${f.rel}:${offsetToLine(f.content, km.index)} 内核内部引用 (${km[0]})`);
      }

      for (const { spec, line } of extractModuleSpecifiers(f.content)) {
        if (spec.startsWith('node:')) continue;
        if (spec.startsWith('.')) {
          const resolved = resolve(dirname(f.path), spec);
          if (resolved !== SRC_DIR && !resolved.startsWith(srcRootPrefix)) {
            errors.push(`src/${f.rel}:${line} 相对路径越界出 src/ (${spec})`);
          }
          continue;
        }
        const pkgName = barePackageName(spec);
        if (!ALLOWED_PACKAGES.has(pkgName) || spec.includes('packages/') || spec.includes('/wisp/src')) {
          errors.push(`src/${f.rel}:${line} 未授权外部依赖 (${spec})`);
        }
      }
    }

    if (errors.length === 0) {
      pass(
        '1. 白名单导入、零内核内部引用、零旧协议残留',
        `扫描 ${fileRecords.length} 个 .ts 文件`,
      );
    } else {
      fail('1. 白名单导入、零内核内部引用、零旧协议残留', errors.slice(0, 8).join('; '));
    }
  }

  // ---- 检查 2：零 `as never` 且零 `: any` / `as any` / `<any>` ----
  {
    const errors = [];
    const asNeverRe = /\bas\s+never\b/g;
    const anyRe = /:\s*any\b|\bas\s+any\b|<\s*any\s*>/g;

    for (const f of fileRecords) {
      let m;
      asNeverRe.lastIndex = 0;
      while ((m = asNeverRe.exec(f.masked)) !== null) {
        errors.push(`src/${f.rel}:${offsetToLine(f.content, m.index)} (${m[0].trim()})`);
      }
      anyRe.lastIndex = 0;
      while ((m = anyRe.exec(f.masked)) !== null) {
        errors.push(`src/${f.rel}:${offsetToLine(f.content, m.index)} (${m[0].trim()})`);
      }
    }

    if (errors.length === 0) {
      pass('2. 零 `as never` 与零 `any` 类型逃逸', `扫描 ${fileRecords.length} 个 .ts 文件`);
    } else {
      fail('2. 零 `as never` 与零 `any` 类型逃逸', errors.slice(0, 8).join('; '));
    }
  }

  // ---- 检查 3：纯 ESM，零 `require(` 调用 ----
  {
    const errors = [];
    const requireRe = /\brequire\s*\(/g;

    for (const f of fileRecords) {
      let m;
      requireRe.lastIndex = 0;
      while ((m = requireRe.exec(f.masked)) !== null) {
        errors.push(`src/${f.rel}:${offsetToLine(f.content, m.index)} (require()`);
      }
    }

    if (errors.length === 0) {
      pass('3. src/ 纯 ESM（零 require( 调用）', `扫描 ${fileRecords.length} 个 .ts 文件`);
    } else {
      fail('3. src/ 纯 ESM（零 require( 调用）', errors.slice(0, 8).join('; '));
    }
  }

  // ---- 检查 4：package.json 清单与 dist/config-schema.json ----
  {
    const issues = [];
    const pkg = JSON.parse(await readFile(join(REPO_ROOT, 'package.json'), 'utf8'));

    if (pkg.type !== 'module') {
      issues.push(`type 应为 "module"，当前为 ${JSON.stringify(pkg.type)}`);
    }
    if (pkg.wisp?.pluginId !== 'wisp-plugin-planetcrafter') {
      issues.push(`wisp.pluginId 不匹配: ${JSON.stringify(pkg.wisp?.pluginId)}`);
    }
    const schemaPath = join(REPO_ROOT, 'dist', 'config-schema.json');
    try {
      const schemaRaw = JSON.parse(await readFile(schemaPath, 'utf8'));
      const compiled = compileSchema(schemaRaw);
      if (!compiled.ok) {
        issues.push(`dist/config-schema.json compileSchema 失败: ${compiled.message}`);
      }
    } catch (err) {
      issues.push(`无法读取 dist/config-schema.json（请先 npm run build）: ${err instanceof Error ? err.message : String(err)}`);
    }

    if (issues.length === 0) {
      pass(
        '4. package.json 清单与 dist/config-schema.json',
        `pluginId=${pkg.wisp.pluginId}, compileSchema=ok`,
      );
    } else {
      fail('4. package.json 清单与 dist/config-schema.json', issues.join('; '));
    }
  }

  // ---- 检查 5：建造安全护栏与零拆除工具 ----
  {
    const issues = [];
    const toolsPath = join(SRC_DIR, 'tools.ts');
    if (await exists(toolsPath)) {
      const toolsContent = await readFile(toolsPath, 'utf8');
      for (const toolName of FORBIDDEN_DECONSTRUCT_TOOLS) {
        if (toolsContent.includes(toolName)) {
          issues.push(`src/tools.ts 包含禁止的拆除工具标识: ${toolName}`);
        }
      }
    } else {
      issues.push('缺少 src/tools.ts');
    }

    const policyPath = join(SRC_DIR, 'safety', 'build-policy.ts');
    const policyExists = await exists(policyPath);
    if (policyExists) {
      const policyContent = await readFile(policyPath, 'utf8');
      const missingKeywords = FORBIDDEN_HOUSING_KEYWORDS.filter(
        (kw) => !policyContent.includes(kw),
      );
      if (missingKeywords.length > 0) {
        issues.push(
          `src/safety/build-policy.ts 缺少显式禁用结构关键字: ${missingKeywords.join(', ')}`,
        );
      }
      if (issues.length === 0) {
        pass(
          '5. 建造安全护栏与零拆除工具',
          `已校验 build-policy.ts 禁用 ${FORBIDDEN_HOUSING_KEYWORDS.join('/')}，tools.ts 无拆除工具`,
        );
      } else {
        fail('5. 建造安全护栏与零拆除工具', issues.join('; '));
      }
    } else if (issues.length === 0) {
      pass(
        '5. 建造安全护栏与零拆除工具',
        'tools.ts 无拆除工具；src/safety/build-policy.ts 尚未合入本分支（将在功能 PR 中激活强校验）',
      );
    } else {
      fail('5. 建造安全护栏与零拆除工具', issues.join('; '));
    }
  }

  // ---- 检查 6：tests/*.mjs 全量登记在 scripts/run-tests.mjs ----
  {
    const runnerPath = join(REPO_ROOT, 'scripts', 'run-tests.mjs');
    const testEntries = await readdir(TESTS_DIR, { withFileTypes: true });
    const testFiles = testEntries
      .filter((e) => e.isFile() && e.name.endsWith('.mjs'))
      .map((e) => `tests/${e.name}`)
      .sort();

    if (testFiles.length === 0) {
      fail('6. tests/*.mjs 测试登记检查', 'tests/ 下未找到 .mjs 测试文件');
    } else {
      const runnerSource = await readFile(runnerPath, 'utf8');
      const unregistered = testFiles.filter((rel) => !runnerSource.includes(rel));
      if (unregistered.length === 0) {
        pass(
          '6. tests/*.mjs 测试登记检查',
          `全部 ${testFiles.length} 个测试文件均已登记于 scripts/run-tests.mjs`,
        );
      } else {
        fail(
          '6. tests/*.mjs 测试登记检查',
          `以下测试文件未登记到 scripts/run-tests.mjs：${unregistered.join(', ')}`,
        );
      }
    }
  }

  console.log('');
  if (failures > 0) {
    console.error(`边界检查失败：${failures} / ${checks} 项`);
    process.exit(1);
  }
  console.log(`边界检查通过：${checks} / ${checks} 项`);
}

await main();
