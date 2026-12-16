// scripts/hook-env-scrub.mts - the env and the stray-write checks a hook run needs, with no test-runner import.
// hook-test-env.mts holds the suite containment (it hooks the test runner's `after`) and re-exports these, so a
// suite's imports stay as they were; scripts/session-surface imports them from here, so a tool that runs hooks for a
// person does not load the runner (audit 2026-12-04, S28-2).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const STACK_KEY = /^ALFRED_CODE_/;
export const SESSION_KEYS = ['CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_PLUGIN_ROOT', 'CLAUDE_PLUGIN_OPTION_HOOK_PROFILE', 'CLAUDE_PROJECT_DIR'];

// The docs roots a hook falls back to under a project dir of os.tmpdir(): the default and the old one - plus the
// RUNNER's own ledger: a hook spawned with no project dir and no cwd writes its block row under process.cwd(), the
// checkout itself (audit 2026-10-08: layer-table-gate.test.mts left 494 rows in the repo's nosession.jsonl unseen).
// Only the ledger folder is watched there, never the whole docs root, which a person edits while a suite runs. Since
// 2.8.0 the hooks' state and ledgers sit beside the docs root, in the data root's state/ and statistics/
// (stack/hooks/layout.mts) - the checkout's own ledger with them.
// The checkout's two hook-blocks ledger folders: the data root's (2.8.0+) and the docs root's (before it).
export const checkoutLedgers = (root: string): string[] => [path.join(root, '.alfred', 'statistics', 'hook-blocks'), path.join(root, '.alfred', 'docs', 'hook-blocks')];
export const strayRoots = (): string[] => [...['.alfred', '.claude'].map((d) => path.join(os.tmpdir(), d, 'docs')),
    ...['state', 'statistics'].map((d) => path.join(os.tmpdir(), '.alfred', d)),
    ...checkoutLedgers(process.cwd()),
    // the session status file (2026-10-29): a hook whose cwd is os.tmpdir() would publish under it
    path.join(os.tmpdir(), '.claude', 'session-inspector')];

// Every file under the stray roots written at or after `since` (ms), as paths.
export function strayWrites(since: number, roots: string[] = strayRoots()): string[]
{
    const out: string[] = [];
    const walk = (dir: string): void =>
    {
        let entries: fs.Dirent[] = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries)
        {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) walk(p);
            else { try { if (fs.statSync(p).mtimeMs >= since) out.push(p); } catch { /* gone */ } }
        }
    };
    for (const root of roots) walk(root);
    return out;
}

// A copy of `env` with none of the keys a runner's session hands down.
export function scrubbed(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv
{
    const out = { ...env };
    for (const k of Object.keys(out)) if (STACK_KEY.test(k) || SESSION_KEYS.includes(k)) delete out[k];
    return out;
}
