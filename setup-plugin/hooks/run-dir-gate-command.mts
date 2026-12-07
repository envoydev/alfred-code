#!/usr/bin/env node
'use strict';
// PreToolUse (Bash): inside a typed /alfred-code:init, update, configure or validate, approves the shipped resolve block and
// the walk's own narrow forms on this session's run dir, and denies a call that names another session's run dir - only on
// proof: a marker this user owns that names a dir holding this session's id. Everything else is silent, so Claude Code's own
// prompt stays. Lives in the PLUGIN beside the bodies it reads: the table is generated from setup-plugin/ (npm run protocol-blocks).
// It shares PreToolUse Bash with shell-guards.js (every shell guard in one process) and guard-layer-table.js (behind its
// `if: Bash(node *)`). Matching hooks run in parallel and the strictest answer wins - deny > defer > ask > allow, and a deny or
// ask permission rule is evaluated whatever a hook returns (code.claude.com/docs/en/hooks, read 2026-11-29) - so a guard's ask
// or deny, a layer-table ask and the user's own rules all outrank this allow: it lifts only Claude Code's default prompt. Cost:
// one node start on every Bash call, 30.3 ms cold p50 to the quick reject (audit 2026-11-29), beside the dispatcher's
// 58.7-209.9 ms (audit 2026-10-14), so a call's wall time stays the dispatcher's.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ENTRY_FILE = fileURLToPath(new URL('./run-dir-gate.js', import.meta.url));
type Effects = typeof import('../../scripts/run-dir-gate/effects.mts');
type HookPayload = Parameters<Effects['judge']>[0];
interface Prelude extends NonNullable<Parameters<Effects['emit']>[2]['prelude']>
{
    pluginWalkNow: (payload: HookPayload) => boolean;
    standDown: (hook: string, env: NodeJS.ProcessEnv, argv: string[], options: { setUp: boolean }) => boolean;
    cursorStandDown: (payload: HookPayload, file: string) => boolean;
    neverSetUp: () => boolean;
}
const require = createRequire(import.meta.url);
const ROOT = path.join(import.meta.dirname, '..', '..');
const PRELUDE = path.join(ROOT, 'stack', 'hooks', 'hook-prelude.mts');
const GATE = path.join(ROOT, 'scripts', 'run-dir-gate');

function main(): void
{
    let payload: HookPayload;
    try { payload = JSON.parse(fs.readFileSync(0, 'utf8') || '{}') || {}; } catch { return; }
    const { QUICK_REJECT, PLUGIN_READ_START_RE, TOOL } = require(path.join(GATE, 'constants.mts')) as typeof import('../../scripts/run-dir-gate/constants.mts');
    const command = payload.tool_input && payload.tool_input.command;
    if (payload.tool_name !== TOOL || typeof command !== 'string' || !(command.includes(QUICK_REJECT) || PLUGIN_READ_START_RE.test(command))) return;
    const prelude = require(PRELUDE) as Prelude;
    if (typeof prelude.pluginWalkNow !== 'function' || !prelude.pluginWalkNow(payload)) return;
    if (prelude.standDown('run-dir-gate', process.env, process.argv, { setUp: false })) return;
    if (prelude.cursorStandDown(payload, ENTRY_FILE)) return;
    const { judge, emit } = require(path.join(GATE, 'effects.mts')) as Effects;
    emit(judge(payload, process.env, ROOT), payload, { record: !prelude.neverSetUp(), env: process.env, prelude });
}

try { main(); } catch { /* fail-open */ }
