// What a hook takes from the machine: the temp roots, the one spawn shape for git, and the marker of an ask that timed out.
// A part of hook-prelude.mts.

import type { SpawnSyncOptions } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GIT_SAFE_CONFIG } from './hook-prelude-constants.mts';
import type { Env, GitSafeOptions } from './hook-prelude-types.mts';
import { envOf } from './hook-prelude-gates.mts';

// The temp roots a scratch write or a scratch commit lands under, realpathed: os.tmpdir(), and the harness's per-user
// scratch root /tmp/claude-<uid> with its macOS /private spelling (POSIX only). One home for guard-ungated-commit.js's
// scratch-commit rule and docs-session.js's scratch-write rule (usage audit 2026-11-03 U27-2).
export function tempRoots(): string[]
{
    const uid = typeof process.getuid === 'function' ? process.getuid() : null;
    const realOr = (p: string): string => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
    return [...new Set([os.tmpdir(), ...(uid != null ? [`/tmp/claude-${uid}`, `/private/tmp/claude-${uid}`] : [])].map(realOr))];
}
// GIT FROM A HOOK (audit 2026-10-20 H2) - the one spawn shape for every git a hook runs. A hook runs before the
// permission prompt, often in a repository the model only NAMED (a Read of a file in a sibling clone, a `cd` into a
// downloaded tree): a `core.fsmonitor` that repository's own config names is a program git starts on any status-like
// read, and an optional lock is a write. `gitSafe(argv, opts)` returns spawnSync / execFileSync's arguments with both
// switched off: `spawnSync(...gitSafe(['status'], { cwd }))`. The engines copied without this file (docs.js,
// history.js) spell the same two inline; a test sweeps every hook file for a git spawn that does neither.
// The options come back with their own type, so an `encoding` given selects execFileSync's string result.
export function gitSafe<O extends SpawnSyncOptions>(argv: string[], opts: O): [string, string[], Omit<O, 'env' | 'windowsHide'> & GitSafeOptions];
export function gitSafe(argv: string[]): [string, string[], GitSafeOptions];
export function gitSafe(argv: string[], opts: SpawnSyncOptions = {}): [string, string[], SpawnSyncOptions & GitSafeOptions]
{
    // windowsHide: a console window flashes on Windows without it
    return ['git', [...GIT_SAFE_CONFIG, ...argv], { ...opts, env: { ...(opts.env || process.env), GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true }];
}
export function askTimeoutMarker(sessionId: unknown, env: Env = process.env): string
{
    const part = String(sessionId || 'nosession').replace(/[^\w.-]/g, '_').slice(-80);
    return path.join(envOf(env, 'HOOK_LOG_DIR') || os.tmpdir(), `alfred-ask-timeout-${part}`);
}
