// Helpers the auto-run suites share: an AUTO stamp and a run marker written into a throwaway project, an interactive
// transcript whose newest typed row is old enough for the user to read as away, a dirty scratch repo, and the spawn of
// one hook entry. Moved here from auto-mode.test.mts and guard-commit-gate.test.mts, whose cases import them; synthetic
// data only.
import { spawnSync } from 'node:child_process';
import type { SpawnSyncOptionsWithStringEncoding, SpawnSyncReturns } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { legacyBlock } from '../scripts/hook-test-env.mts';

const require = createRequire(import.meta.url);
const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');

export type Row = Record<string, unknown>;
export interface HookRun { status: number | null; stdout: string; stderr: string }
export type Git = (...a: string[]) => SpawnSyncReturns<string>;
type RunOpts = Omit<SpawnSyncOptionsWithStringEncoding, 'encoding'>;

// One counter for the transcript files and the message ids in them.
let n = 0;
export const nextId = (): number => ++n;

// An interactive transcript in `dir`: the first message's context, then the newest one's.
export function transcript(dir: string, rows: Row[] = [], model = 'claude-opus-5-5', ctx = 30000): string
{
    const p = path.join(dir, `t-${++n}.jsonl`);
    // 11 minutes old: past AWAY_AFTER_MS, so the user reads as away and a live stamp still answers (task 9); a case of a user who
    // is present ages its own rows (typedAgo). The prelude loads here, not at import: a suite pins its cwd and config dir first.
    const { AWAY_AFTER_MS } = require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts');
    const at = new Date(Date.now() - AWAY_AFTER_MS - 60000).toISOString();
    const base: Row[] = [
        // The typed turns a live AUTO stamp is proven by (audit 2026-10-30 HK-03, hook-prelude.mts autoStampVerified): the
        // user's mode command, in the harness's tagged shape, and the hand-written waiver's words.
        { type: 'user', entrypoint: 'cli', timestamp: at, message: { role: 'user', content: '<command-message>alfred-code:mode:auto-run</command-message>\n<command-name>/alfred-code:mode:auto-run</command-name>\n<command-args>on</command-args>' } },
        { type: 'user', entrypoint: 'cli', timestamp: at, message: { role: 'user', content: [{ type: 'text', text: 'take every recommendation' }] } },
        { type: 'user', entrypoint: 'cli', timestamp: at, message: { role: 'user', content: [{ type: 'text', text: 'go' }] } },
        { type: 'assistant', entrypoint: 'cli', timestamp: at, message: { id: `m${++n}`, model, role: 'assistant', content: [{ type: 'text', text: 'ok' }], usage: { cache_creation_input_tokens: 20000 } } },
        { type: 'assistant', entrypoint: 'cli', timestamp: at, message: { id: `m${++n}`, model, role: 'assistant', content: [{ type: 'text', text: 'ok' }], usage: { cache_read_input_tokens: ctx } } },
    ];
    fs.writeFileSync(p, [...base, ...rows].map((r) => JSON.stringify(r)).join('\n') + '\n');
    return p;
}

// The stamp a typed /alfred-code:mode:auto-run command leaves, naming its session.
export const autoStamp = (p: { gate: string }, sid: string, extra = ''): void => fs.writeFileSync(p.gate, `AUTO - "/alfred-code:mode:auto-run on"\nsession: ${sid}\nskill: alfred-code:mode:auto-run\ntranscript-size: 0\n${extra}`);
// The run marker (stack-modes spec section 2): open while a run in auto-run goes; the Stop hold and the dispatch guard read it.
export const marker = (p: { root: string }, sid: string): string => path.join(p.root, '.alfred', 'state', 'sessions', `AUTO-RUN-${sid}`);
export const openRun = (p: { root: string }, sid: string, skill = 'loop-code-quality'): void =>
{
    fs.mkdirSync(path.dirname(marker(p, sid)), { recursive: true });
    fs.writeFileSync(marker(p, sid), `skill: ${skill}\nprompt: 0123456789ab\nat: ${new Date().toISOString()}\n`);
};

export const forty = (): string => Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n');

// A dirty repo, no remote - for the COMMIT-GATE cases (mirrors guard-hooks.test.mts's scratchRepo).
export function scratchRepo(ext = 'txt'): string
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-repo-'));
    const git: Git = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
    git('init', '-q');
    git('config', 'user.email', 't@example.com');
    git('config', 'user.name', 'test');
    fs.writeFileSync(path.join(dir, `a.${ext}`), 'seed\n');
    git('add', '-A'); git('commit', '-qm', 'seed');
    for (const f of ['a', 'b', 'c']) fs.writeFileSync(path.join(dir, `${f}.${ext}`), forty());
    return dir;
}

// A block is an ask or a deny now (guards ask, D3); `legacyBlock` reads it as the exit 2 with the reason on stderr these cases were written for.
export const runIn = (hook: string, payload: Record<string, unknown>, opts: RunOpts): HookRun =>
    legacyBlock(spawnSync(process.execPath, [path.join(HOOKS, hook)], { input: JSON.stringify(payload), encoding: 'utf8', ...opts }));
