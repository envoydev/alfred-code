// guard-stop-contract-state.mts - the files this hook keeps beside its log, the project root and the prelude, each reached in one place.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { Payload, Prelude } from './guard-stop-contract-types.mts';
import { codeOf } from './guard-stop-contract-io.mts';
import type { StopContractContext } from './guard-stop-contract-context.mts';
const require = createRequire(import.meta.url);

// Loaded where it is used: a copy with no prelude then throws inside the caller's own try, and the rest of the hook runs.
export const loadPrelude = (): Prelude => require('./hook-prelude.mts') as Prelude;

export const projectRoot = (ctx: StopContractContext): string => process.env.CLAUDE_PROJECT_DIR || ctx.payload.cwd || process.cwd();

/** the folder of the log and of every state file: HOOK_LOG_DIR, else the temp folder */
export const logDir = (ctx: StopContractContext): string => ctx.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir();

/** a payload's session as a file name holds it */
export const sessionName = (input: Payload): string => String(input.session_id || 'nosession').replace(/[^\w.-]/g, '_');
/** a path, or an id, as a file name holds it: its last 80 characters */
export const pathName = (value: unknown): string => String(value).replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
/** an id as a file name holds it, its dashes kept: its last 80 characters */
export const probeName = (value: unknown): string => String(value).replace(/[^a-zA-Z0-9-]/g, '_').slice(-80);

/** the marker of something logged once per session and `key` */
export const onceFile = (ctx: StopContractContext, kind: string, key: unknown, ending = 'probed'): string =>
  `${logDir(ctx)}/guard-stop-${kind}-${probeName(ctx.payload.session_id || 'nosession')}-${probeName(key)}.${ending}`;

/** True the first time `file` is asked for; a marker that cannot be written says so again, twice at most in a turn. */
export function firstTime(file: string): boolean {
  if (fs.existsSync(file)) return false;
  try { fs.writeFileSync(file, new Date().toISOString()); } catch { /* the caller logs or holds once more */ }
  return true;
}

/** Takes an exclusive marker: `file`, or its name under the temp folder where that place cannot be written. */
export function claimMarker(file: string): 'new' | 'taken' | 'unwritable' {
  for (const at of [file, path.join(os.tmpdir(), path.basename(file))]) {
    try { fs.writeFileSync(at, '', { flag: 'wx' }); return 'new'; } catch (e) { if (codeOf(e) === 'EEXIST') return 'taken'; }
  }
  return 'unwritable';
}

// The context at which this session last blocked an ask for carrying no fresh-session option.
// The FIRST block is what makes the choice informed; repeating it on every later ask only
// prints an error the user has already answered (reported from a real session sitting at ~203k
// per message, where every ask opened with the same red block). So the offer is re-required
// only when the context has grown by half again since the last block - 150k -> 225k -> 337k:
// still an escalation, but one that tracks the cost actually growing rather than the ask count.
export function lastBlockCtx(ctx: StopContractContext) {
  try {
    return parseInt(fs.readFileSync(blockStateFile(ctx), 'utf8'), 10) || 0;
  } catch {
    return 0;
  }
}

export function recordBlockCtx(ctx: StopContractContext, ctxTokens: number) {
  try { fs.writeFileSync(blockStateFile(ctx), String(ctxTokens)); } catch { /* never let state break the gate */ }
}

export function cycleMarkerFile(ctx: StopContractContext) { return blockStateFile(ctx).replace(/\.blocked$/, '.cycle'); }

export function readCycleMarker(ctx: StopContractContext) { try { return fs.readFileSync(cycleMarkerFile(ctx), 'utf8').trim(); } catch { return ''; } }

function blockStateFile(ctx: StopContractContext) {
  // the engine names it (fresh-session.mts stopOfferFile), so the tick hold reads the same record
  if (typeof ctx.fresh.stopOfferFile === 'function') return ctx.fresh.stopOfferFile(ctx.payload);
  return `${logDir(ctx)}/guard-stop-fresh-${pathName(ctx.payload.transcript_path || '')}.blocked`;
}
