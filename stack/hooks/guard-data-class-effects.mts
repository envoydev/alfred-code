// guard-data-class-effects.mts - what the data-class guard touches outside itself: git, the files it judges, the clear list, the clock and the block ledger.
import { spawnSync } from 'child_process';
import fs from 'fs';
import { createRequire } from 'node:module';
import os from 'os';
import path from 'path';
import { insideRel, trackedArgv } from './guard-data-class-brief.mts';
import { DEFAULT_DATA_ROOT, GIT_FATAL_STATUS, GIT_MAX_BUFFER, GIT_READ_TIMEOUT_MS, HEAD_BYTES, HOOK_BLOCKS_DIR, HOOK_NAME, LIST_NAME, SESSION_STORES } from './guard-data-class-constants.mts';
import { parseSensitivePaths } from './guard-data-class-pii.mts';
import type { Ctx, GitResult, Outcome, Prelude, SensitiveLists, SessionStores } from './guard-data-class-types.mts';
const require = createRequire(import.meta.url);

// The data root's folder name: layout.mts's reading, else the default where an older copy route has no layout.mts.
function dataRootName(): string {
  try {
    return (require('./layout.mts') as typeof import('./layout.mts')).dataRoot();
  } catch {
    return DEFAULT_DATA_ROOT;
  }
}

export function listFileOf(root: string): string {
  return path.resolve(root, dataRootName(), LIST_NAME);
}

export function sessionStores(root: string): SessionStores {
  const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), SESSION_STORES.accountDir);
  return { configDir, root, dataRoot: dataRootName() };
}

export function readLists(listFile: string): SensitiveLists {
  try {
    return parseSensitivePaths(fs.readFileSync(listFile, 'utf8'));
  } catch {
    return parseSensitivePaths(null);
  }
}

export const elapsedMs = () => Math.round(process.uptime() * 1000);

export function runGit(argv: string[], cwd: string, timeout: number): GitResult {
  let result;
  try {
    // gitSafe sets windowsHide: true on every call.
    const [command, args, options] = (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).gitSafe(argv, { cwd, timeout, maxBuffer: GIT_MAX_BUFFER });
    const call: [string, string[], import('child_process').SpawnSyncOptionsWithStringEncoding] = [command, args, { ...options, encoding: 'utf8' }];
    result = spawnSync(...call);
  } catch {
    return { kind: 'fail', stdout: '' };
  }
  if (result.error) {
    const kinds: Record<string, GitResult['kind']> = { ETIMEDOUT: 'timeout', ENOENT: 'absent' };
    const code = 'code' in result.error && typeof result.error.code === 'string' ? result.error.code : '';
    return { kind: kinds[code] || 'fail', stdout: '' };
  }
  if (result.status === GIT_FATAL_STATUS) return { kind: 'norepo', stdout: '' };
  return { kind: 'done', status: result.status, stdout: result.stdout || '' };
}

export function isTracked(file: string): boolean {
  const result = runGit(trackedArgv(file), path.dirname(file), GIT_READ_TIMEOUT_MS);
  return result.kind === 'done' && result.status === 0;
}

export function readHead(file: string, size: number): string | undefined {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buffer = Buffer.alloc(Math.min(size, HEAD_BYTES));
    const count = fs.readSync(fd, buffer, 0, buffer.length, 0);
    // a UTF-16 mark at the start: Excel's 'Unicode Text' export
    const utf16 = count > 1 && buffer[0] === 0xff && buffer[1] === 0xfe;
    return buffer.subarray(0, count).toString(utf16 ? 'utf16le' : 'utf8');
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

export const realOf = (p: string): string => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return p;
  }
};

export function relativeTo(root: string, file: string): string | null {
  const direct = insideRel(root, file);
  if (direct !== null) return direct;
  const realRoot = realOf(root);
  const lexical = insideRel(realRoot, file);
  return lexical !== null ? lexical : insideRel(realRoot, realOf(file));
}

// The decision, class and run of the block just delivered; {} where the prelude holds no verdict.
function verdictFieldsOf(prelude: Prelude): object {
  try { return prelude.verdictFields(); } catch { return {}; }
}

// `detail.mode` is the judge's reading; `decision`, from the prelude, is what the call got: an outside query is 'deny' there and 'ask' here
// where a person can answer.
export function writeLedger(ctx: Ctx, outcome: Outcome) {
  const { payload } = ctx;
  try {
    let dir;
    try {
      dir = (require('./layout.mts') as typeof import('./layout.mts')).statsPath(ctx.root, [HOOK_BLOCKS_DIR]);
    } catch {
      dir = path.resolve(ctx.root, DEFAULT_DATA_ROOT, SESSION_STORES.statsDir, HOOK_BLOCKS_DIR);
    }
    fs.mkdirSync(dir, { recursive: true });
    const row = {
      ts: new Date().toISOString(),
      hook: `${HOOK_NAME}.js`,
      event: payload.hook_event_name || payload.tool_name || '',
      tool: payload.tool_name || '',
      agent: payload.agent_id || null,
      tool_use_id: payload.tool_use_id || null,
      reason: `data-class ${outcome.branch}`,
      detail: { branch: outcome.branch, mode: outcome.mode, base: outcome.base, counts: outcome.counts },
      ...verdictFieldsOf(ctx.prelude),
    };
    fs.appendFileSync(path.join(dir, `${String(payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), JSON.stringify(row) + '\n');
  } catch {
    /* a lost row is a lost measurement, never a changed verdict */
  }
}
