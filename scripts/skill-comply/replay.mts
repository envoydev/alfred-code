import fs from 'node:fs';
import path from 'node:path';
import * as rt from '../install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { ROOT } from './expectations.mts';
import { list } from './transcript.mts';
import type { Command, Expectation, PlanShape } from './types.mts';

// --- replay ---------------------------------------------------------------------------------------

export const q = (s: unknown): string => (/^[A-Za-z0-9_/.,:=@%+-]+$/.test(String(s)) ? String(s) : `'${String(s).replace(/'/g, `'\\''`)}'`);

// The catalog's keys, plus a retired key the hooks still read for the 2.x line - a leftover in the shell must not
// reach a replay either (ALFRED_CODE_DOCS_PATH, retired in 2.8.0; ALFRED_CODE_DATA_PATH, out of the catalog with the fixed root, an
// absolute value still kept by the hooks' reader).
const RETIRED_STILL_READ = ['ALFRED_CODE_DATA_PATH', 'ALFRED_CODE_DOCS_PATH'];
export function stackEnvKeys(file: string = path.join(ROOT, 'meta', 'environment.json')): string[]
{
    let keys: string[] = [];
    try { keys = JSON.parse(fs.readFileSync(file, 'utf8')).env.map((r: { key: string }) => r.key); }
    catch (err) { throw new Error('skill-comply: meta/environment.json cannot be read - the replay cannot unset the stack keys', { cause: err }); }
    return [...keys, ...RETIRED_STILL_READ.filter((k) => !keys.includes(k))];
}

// What an init walk would install for the fixture: the locked always-on set, the fixture's stack
// seeds, and whatever the flow names beyond them. Grading a skill in a project WITHOUT its baseline
// rules and servers would grade a stack no user runs. The seeds are the INSTALLED release's own
// (`root` - a handed --source), so an A/B arm on another release gets that release's walk, never
// this tree's.
export function replaySelection(e: Expectation, root = ROOT): Record<string, string[]>
{
    const recs: { always?: Record<string, unknown>; stacks?: Record<string, Record<string, unknown>> } = JSON.parse(fs.readFileSync(path.join(root, 'meta', 'recommendations.json'), 'utf8'));
    const parts = [recs.always || {}, ...list(e.run.stacks).map((s) => (recs.stacks || {})[s] || {}), e.run.selection || {}];
    const out: Record<string, string[]> = {};
    for (const p of parts)
        for (const [k, v] of Object.entries(p))
            if (Array.isArray(v)) out[k] = [...new Set([...(out[k] || []), ...v])];
    return out;
}

export function formatPlan(cmds: Command[], { skills, levels, budget }: PlanShape): string
{
    const billed = cmds.filter((c) => c.kind === 'billed').length;
    const out = ['#!/bin/bash',
        `# skill-comply replay: ${skills.length} skill(s) x ${levels.length} level(s) = ${billed} billed nested session(s), each capped at --max-budget-usd ${budget}.`,
        cmds.some((c) => c.kind === 'billed' && c.cmd.includes('export CLAUDE_CODE_OAUTH_TOKEN='))
            ? '# The billed steps run under the isolated CLAUDE_CONFIG_DIR below; each reads its login inside its own subshell, never printed.'
            : '# The billed steps run under the isolated CLAUDE_CONFIG_DIR below, which holds no login until you give it one.',
        'set -e'];
    for (const c of cmds)
    {
        if (c.note) out.push(`# ${c.note}`);
        if (c.kind === 'billed') out.push('# billed: one nested model session');
        if (c.kind === 'grade') out.push('# grade: reads the transcript the billed step wrote');
        out.push(c.cmd);
    }
    return out.join('\n') + '\n';
}

export function runLive(cmds: Command[], { timeoutMs = 900000 }: { timeoutMs?: number } = {}): void
{
    if (process.platform === 'win32') throw new Error('replay --live needs a POSIX shell');
    for (const c of cmds)
    {
        process.stderr.write(`skill-comply: ${c.kind}: ${c.cmd.slice(0, 160)}${c.cmd.length > 160 ? ' ...' : ''}\n`);
        const r = rt.spawnCommand('bash', ['-c', c.cmd], { stdio: 'inherit', timeout: c.kind === 'billed' ? timeoutMs : 600000 });
        const failed = r.status !== 0 || r.error;
        // A step killed by a signal has no status and no spawn error.
        const exit = r.status ?? (r.error as NodeJS.ErrnoException | undefined)?.code ?? (r.signal ? `killed by ${r.signal}` : 'unknown');
        if (failed && c.kind === 'prep') throw new Error(`a preparation step failed (exit ${exit}) - nothing after it ran`);
        if (failed) process.stderr.write(`skill-comply: ${c.kind} step exited ${exit} - recorded, continuing\n`);
    }
}

