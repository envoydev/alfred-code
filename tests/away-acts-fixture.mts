// TEST HELPER (not shipped): the made-up project, transcripts and calls the away-act suites share. A suite calls
// isolateHookSuite({ ownTmp: true }) itself, then `world()` before its first case.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { realLong } from '../scripts/test-paths.mts';

export const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
export const RUN = 'ALFRED_CODE_AUTO_RUN';
export const WHO = 'ALFRED_CODE_AUTO_RUN_PRESENCE';
const MINUTE = 60000;

export interface World
{
    tmp: string;
    transcript(rows: object[]): string;
    OLD(): string;
    NEW(): string;
    project(env: Record<string, string> | null): string;
}

export const typedRow = (minutes: number, content: string = 'carry on'): object =>
    ({ type: 'user', entrypoint: 'cli', timestamp: new Date(Date.now() - minutes * MINUTE).toISOString(), message: { role: 'user', content } });
export const saved = (word?: string, run: string = '1'): Record<string, string> => ({ [RUN]: run, ...(word ? { [WHO]: word } : {}) });

export function world(prefix: string): World
{
    const tmp = realLong(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
    process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(tmp, 'acct-'));
    for (const key of ['CLAUDE_PROJECT_DIR', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_PLUGIN_ROOT']) delete process.env[key];
    // With no project dir the prelude reads the project the cwd sits in: run from a temp dir, so this checkout's switches decide nothing.
    process.chdir(tmp);
    let seq = 0;
    const transcript = (rows: object[]): string =>
    {
        const file = path.join(tmp, `t-${++seq}.jsonl`);
        fs.writeFileSync(file, `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
        return file;
    };
    return {
        tmp, transcript,
        OLD: () => transcript([typedRow(11)]),
        NEW: () => transcript([typedRow(1)]),
        project: (env) =>
        {
            const root = fs.mkdtempSync(path.join(tmp, 'proj-'));
            if (env)
            {
                fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
                fs.writeFileSync(path.join(root, '.claude', 'settings.local.json'), JSON.stringify({ env }));
            }
            return root;
        },
    };
}
