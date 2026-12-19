#!/usr/bin/env node
/**
 * 测试编排（workflows/05-testing-process.md）。
 *
 * 按层（layer）跑测试套件；任一失败即整体失败。
 * 新增 `tests/*.mjs` 必须登记到下面的 `SUITES` 数组（`check-boundaries.mjs` 第 6 项强制校验）。
 *
 * 分层：
 *   - `offline`：不依赖游戏进程与 BepInEx 桥接 Mod，走并发池
 *   - `live`：直连本地 `ws://127.0.0.1:29480/wisp-pc-bridge`，共享同一存档，必须串行
 *
 * 用法：
 *   node scripts/run-tests.mjs                        # 默认 --layer=offline
 *   node scripts/run-tests.mjs --layer=live           # 实机套件（串行）
 *   node scripts/run-tests.mjs --layer=all            # 全部套件（先离线并发，再实机串行）
 *   node scripts/run-tests.mjs --filter=B0,PC1        # 只跑 id 命中的（逗号分隔，子串匹配）
 *   node scripts/run-tests.mjs --concurrency=1        # 离线层退化为串行（定位竞态用）
 *   node scripts/run-tests.mjs --timeout=90000        # 覆盖单套件超时上限（毫秒）
 *   node scripts/run-tests.mjs --list                 # 只列出套件与分层，不执行
 */

import { spawn, spawnSync } from 'node:child_process';
import { cpus } from 'node:os';
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const LAYERS = ['offline', 'live', 'all'];
const DEFAULT_OFFLINE_TIMEOUT_MS = 60_000;
const DEFAULT_LIVE_TIMEOUT_MS = 120_000;
const MAX_STREAM_CHARS = 2 * 1024 * 1024;

function defaultConcurrency() {
  return Math.min(8, Math.max(2, Math.floor(cpus().length * 0.4)));
}

function parseArgs(argv) {
  const opts = {
    layer: 'offline',
    filter: null,
    concurrency: defaultConcurrency(),
    timeout: null,
    list: false,
    help: false,
  };

  for (const raw of argv) {
    if (raw === '--list') {
      opts.list = true;
      continue;
    }
    if (raw === '--help' || raw === '-h') {
      opts.help = true;
      continue;
    }
    if (!raw.startsWith('--')) {
      throw new Error(`未知的位置参数：${raw}（本编排器只认 --key=value 形式）`);
    }

    const eq = raw.indexOf('=');
    if (eq === -1) throw new Error(`参数缺少取值：${raw}（应写成 --key=value）`);

    const key = raw.slice(2, eq);
    const value = raw.slice(eq + 1);

    switch (key) {
      case 'layer': {
        if (!LAYERS.includes(value)) {
          throw new Error(`--layer 只能是 ${LAYERS.join(' | ')}，收到：${value}`);
        }
        opts.layer = value;
        break;
      }
      case 'filter': {
        const ids = value
          .split(',')
          .map((x) => x.trim())
          .filter((x) => x !== '');
        if (ids.length === 0) throw new Error('--filter 至少要给一个 id');
        opts.filter = ids;
        break;
      }
      case 'concurrency': {
        const n = Number(value);
        if (!Number.isInteger(n) || n < 1) {
          throw new Error(`--concurrency 必须是 >=1 的整数，收到：${value}`);
        }
        opts.concurrency = n;
        break;
      }
      case 'timeout': {
        const n = Number(value);
        if (!Number.isFinite(n) || n <= 0) {
          throw new Error(`--timeout 必须是正数（毫秒），收到：${value}`);
        }
        opts.timeout = n;
        break;
      }
      default:
        throw new Error(`未知参数：--${key}`);
    }
  }

  return opts;
}

const HELP = `测试编排（scripts/run-tests.mjs）

  --layer=offline|live|all   跑哪一层，默认 offline
  --filter=A,B               只跑 id 命中（子串匹配，逗号分隔）
  --concurrency=N            离线层并发度，默认 min(8, max(2, floor(cpus*0.4)))
                             本机 ${cpus().length} 核 -> ${defaultConcurrency()}；--concurrency=1 退化为串行
  --timeout=MS               单套件超时上限，覆盖默认（离线 60s / 实机 120s）
  --list                     列出套件与分层后退出
  --help                     显示本帮助`;

let OPTS;
try {
  OPTS = parseArgs(process.argv.slice(2));
} catch (err) {
  console.error(`参数错误：${err.message}\n`);
  console.error(HELP);
  process.exit(2);
}

if (OPTS.help) {
  console.log(HELP);
  process.exit(0);
}

/** 测试套件清单。新增 `tests/*.mjs` 必须登记到这里。 */
const SUITES = [
  // ---- 离线层（不依赖真实 Planet Crafter 进程或 BepInEx Mod）----
  { id: 'B0', layer: 'offline', script: 'scripts/check-boundaries.mjs', title: '6 项架构边界、类型纪律、建造安全护栏与测试登记校验' },
  { id: 'PC1', layer: 'offline', script: 'tests/pc-plugin-smoke.mjs', title: 'Planet Crafter 插件离线冒烟：握手、工具挂载、世界视图、急停与离场卸载' },
  { id: 'PC2', layer: 'offline', script: 'tests/pc-build-safety.mjs', title: '户外建造白名单与禁建房/无拆除硬护栏校验' },
  { id: 'PC3', layer: 'offline', script: 'tests/pc-async-actions-and-reflex.mjs', title: '非阻塞移动/采矿、4 指标生存反射、急停与 assisted/realistic 死亡语义' },
  { id: 'PC4', layer: 'offline', script: 'tests/pc-play-api-and-vision.mjs', title: 'Play API 状态槽/动作日志/笔记、原生真视觉 attachImages 与动态目录搜索' },
  { id: 'PC5', layer: 'offline', script: 'tests/pc-multi-companion.mjs', title: '双伙伴同局并发接入、聊天防回声与单伙伴离局隔离' },

  // ---- 实机层（串行直连本地 ws://127.0.0.1:29480/wisp-pc-bridge）----
  // 后续实机联调脚本将按 L1/L2/... 登记于此。
];

/** 找出「src 比 dist 新」或关键构建产物缺失的情况。 */
function findStaleDist(repoRoot) {
  const stale = [];
  const srcDir = join(repoRoot, 'src');
  const distDir = join(repoRoot, 'dist');

  let newestSrcTs = 0;
  let newestSrcTsFile = '';

  const walkSrc = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = join(dir, e.name);
      if (e.isDirectory()) {
        walkSrc(full);
      } else if (e.name.endsWith('.ts') && !e.name.endsWith('.d.ts')) {
        const m = statSync(full).mtimeMs;
        if (m > newestSrcTs) {
          newestSrcTs = m;
          newestSrcTsFile = full;
        }
      }
    }
  };
  walkSrc(srcDir);

  let newestDistJs = 0;
  const walkDist = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = join(dir, e.name);
      if (e.isDirectory()) {
        walkDist(full);
      } else if (e.name.endsWith('.js')) {
        const m = statSync(full).mtimeMs;
        if (m > newestDistJs) newestDistJs = m;
      }
    }
  };
  walkDist(distDir);

  if (newestSrcTs > 0 && (newestDistJs === 0 || newestSrcTs > newestDistJs + 1000)) {
    stale.push(
      `src/*.ts 更新于 ${new Date(newestSrcTs).toISOString()}，` +
        `dist/*.js 更新于 ${newestDistJs === 0 ? '(缺失)' : new Date(newestDistJs).toISOString()}` +
        `\n      最新源文件: ${newestSrcTsFile}`,
    );
  }

  const schemaSrcPath = join(srcDir, 'config-schema.ts');
  const schemaDistPath = join(distDir, 'config-schema.json');
  try {
    const distSchemaMtime = statSync(schemaDistPath).mtimeMs;
    const srcSchemaMtime = statSync(schemaSrcPath).mtimeMs;
    if (srcSchemaMtime > distSchemaMtime + 1000) {
      stale.push(
        `src/config-schema.ts (${new Date(srcSchemaMtime).toISOString()}) 新于 dist/config-schema.json (${new Date(distSchemaMtime).toISOString()})`,
      );
    }
  } catch {
    stale.push('缺少构建产物 dist/config-schema.json');
  }

  return stale;
}

function enforceFreshDist() {
  const stale = findStaleDist(REPO_ROOT);
  if (stale.length === 0) return;

  console.error('\n!! dist 与 src 不同步，拒绝给出测试结论 !!');
  for (const s of stale.slice(0, 10)) console.error(`   ${s}`);
  if (stale.length > 10) console.error(`   ...还有 ${stale.length - 10} 项`);
  console.error('\n先跑: npm run build\n');
  process.exit(1);
}

function timeoutFor(suite) {
  if (OPTS.timeout !== null) return OPTS.timeout;
  return suite.layer === 'live' ? DEFAULT_LIVE_TIMEOUT_MS : DEFAULT_OFFLINE_TIMEOUT_MS;
}

function killTree(child) {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') {
    try {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
    } catch {
      try {
        child.kill('SIGKILL');
      } catch {
        // already exited
      }
    }
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      // already exited
    }
  }
}

function runSuite(suite) {
  return new Promise((resolvePromise) => {
    const t0 = Date.now();
    const limitMs = timeoutFor(suite);
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;

    const child = spawn(process.execPath, [join(REPO_ROOT, suite.script)], {
      cwd: REPO_ROOT,
      env: { ...process.env, NODE_ENV: 'development' },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      if (stdout.length < MAX_STREAM_CHARS) stdout += d;
    });
    child.stderr.on('data', (d) => {
      if (stderr.length < MAX_STREAM_CHARS) stderr += d;
    });

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, limitMs);

    const finish = (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);

      const elapsedMs = Date.now() - t0;
      const exit = timedOut ? 124 : (code ?? 1);

      console.log(`\n--- ${suite.id}     [${suite.layer}]     ${suite.title}`);
      for (const line of `${stdout}${stderr}`.split('\n')) {
        if (line.trim() === '') continue;
        console.log(`    ${line}`);
      }

      if (exit !== 0) {
        try {
          mkdirSync(join(REPO_ROOT, 'tmp'), { recursive: true });
          const header =
            `suite: ${suite.id}\nscript: ${suite.script}\ntitle: ${suite.title}\n` +
            `layer: ${suite.layer}\nexit: ${exit}\nsignal: ${signal ?? 'none'}\n` +
            `elapsedMs: ${elapsedMs}\ntimeoutMs: ${timedOut ? limitMs : 'none'}\n` +
            (timedOut ? `timedOut: true（超过 ${limitMs}ms 被强杀）\n` : '');
          writeFileSync(
            join(REPO_ROOT, 'tmp', `fail-${suite.id}.log`),
            `${header}\n===== stdout =====\n${stdout}\n===== stderr =====\n${stderr}\n`,
            'utf8',
          );
          console.log(`    [失败输出已落盘] tmp/fail-${suite.id}.log`);
        } catch {
          // ignore persistence failure
        }
      }

      const order = SUITES.indexOf(suite);
      console.log(`    exit=${exit}  ${elapsedMs}ms${timedOut ? `  [TIMEOUT > ${limitMs}ms]` : ''}`);

      resolvePromise({
        order,
        id: suite.id,
        layer: suite.layer,
        exit,
        elapsedMs,
        timedOut,
        signal: signal ?? null,
        script: suite.script,
        title: suite.title,
        stdout,
        stderr,
      });
    };

    child.on('error', (err) => {
      stderr += `\n[spawn 失败] ${String(err)}\n`;
      finish(1, null);
    });
    child.on('close', (code, signal) => finish(code, signal));
  });
}

async function runPool(suites, concurrency, runner) {
  const results = new Array(suites.length);
  let cursor = 0;

  const worker = async () => {
    for (;;) {
      const slot = cursor;
      cursor += 1;
      if (slot >= suites.length) return;
      results[slot] = await runner(suites[slot]);
    }
  };

  const width = Math.max(1, Math.min(concurrency, suites.length));
  await Promise.all(Array.from({ length: width }, worker));
  return results;
}

const startedAt = new Date();
console.log(`测试开始 ${startedAt.toISOString()}`);
console.log(`Node ${process.version}`);
console.log(`仓库 ${REPO_ROOT}\n`);

const selected = SUITES.filter((s) => {
  if (OPTS.layer !== 'all' && s.layer !== OPTS.layer) return false;
  if (OPTS.filter !== null && !OPTS.filter.some((f) => s.id.includes(f))) return false;
  return true;
});

if (OPTS.list) {
  console.log(`套件清单（layer=${OPTS.layer}，共 ${selected.length} 个）\n`);
  for (const s of selected) {
    console.log(`  ${s.id.padEnd(8)} ${s.layer.padEnd(8)} ${s.script}`);
    console.log(`  ${''.padEnd(8)} ${s.title}`);
  }
  process.exit(0);
}

if (selected.length === 0) {
  if (OPTS.layer === 'live' && OPTS.filter === null) {
    console.log('当前尚无已登记的 live 层测试套件（跳过执行）。');
    process.exit(0);
  }
  console.error(
    `没有匹配的套件（--layer=${OPTS.layer}${OPTS.filter === null ? '' : ` --filter=${OPTS.filter.join(',')}`}）`,
  );
  process.exit(2);
}

enforceFreshDist();

const wallStart = Date.now();
const offlineSuites = selected.filter((s) => s.layer === 'offline');
const liveSuites = selected.filter((s) => s.layer === 'live');

console.log(`层：${OPTS.layer}    套件：${selected.length} 个`);
if (offlineSuites.length > 0) {
  console.log(
    `离线 ${offlineSuites.length} 个，并发 ${Math.min(OPTS.concurrency, offlineSuites.length)}（--concurrency=${OPTS.concurrency}）`,
  );
}
if (liveSuites.length > 0) {
  console.log(`实机 ${liveSuites.length} 个，串行`);
} else if (OPTS.layer === 'all') {
  console.log('实机 0 个（当前尚无已登记的 live 层测试套件）');
}

const results = [];
if (offlineSuites.length > 0) {
  results.push(...(await runPool(offlineSuites, OPTS.concurrency, runSuite)));
}
if (liveSuites.length > 0) {
  results.push(...(await runPool(liveSuites, 1, runSuite)));
}

const wallMs = Date.now() - wallStart;
results.sort((a, b) => a.order - b.order);

console.log('\n' + '='.repeat(70));
const failed = results.filter((r) => r.exit !== 0);
const timedOutCount = results.filter((r) => r.timedOut).length;

console.log(`汇总：${results.length} 个套件，失败 ${failed.length} 个`);
for (const r of results) {
  const status = r.exit === 0 ? 'PASS' : 'FAIL';
  const mark = r.timedOut ? '  [TIMEOUT]' : '';
  console.log(`  ${r.id.padEnd(8)} ${r.layer.padEnd(8)} exit=${r.exit}  ${status}  ${r.elapsedMs}ms${mark}`);
}

if (failed.length > 0) {
  console.log('');
  console.log('-'.repeat(70));
  console.log('失败详情：');
  for (const r of failed) {
    console.log('');
    console.log(`  [${r.id}] ${r.title}`);
    console.log(`  脚本：${r.script}`);
    if (r.timedOut) console.log('  原因：执行超时被强杀');
    if (r.signal !== null) console.log(`  信号：${r.signal}`);
    const tail = `${r.stdout}\n${r.stderr}`.trim().split(/\r?\n/).slice(-25);
    if (tail.length > 0 && tail.join('').trim() !== '') {
      console.log('  输出尾部：');
      for (const line of tail) console.log(`    ${line}`);
    }
  }
  console.log('-'.repeat(70));
}

const sumMs = results.reduce((acc, r) => acc + r.elapsedMs, 0);
console.log('-'.repeat(70));
console.log(`累计耗时（串行等价）：${(sumMs / 1000).toFixed(1)}s`);
console.log(`墙钟总耗时：${(wallMs / 1000).toFixed(1)}s`);
if (timedOutCount > 0) console.log(`超时被强杀：${timedOutCount} 个`);

console.log('='.repeat(70));
if (failed.length > 0) {
  console.log(`结论：失败 ${failed.length} 个套件`);
  process.exit(1);
}
console.log('结论：全部通过');
