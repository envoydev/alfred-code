// update-preflight-agents.test.mts - the `agents:` line of --snapshot in every state (T12 of agent-targets).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { run, scaffold } from './update-preflight-fixture.mts';

// `preflight({ variables, told })` lays a stamped project - `variables` the ALFRED_CODE_AGENTS value or null, `told` the
// stamp's told-tracked entries - runs --snapshot with no stack env, and returns stdout.
function preflight({ variables, told }: { variables: string | null; told: string[] }): string
{
    const stamp = `sha: aaa111\nversion: 0.2.60\n${told.length ? `told-tracked: ${told.join(',')}\n` : ''}`;
    const s = scaffold({ settings: { env: {} }, stamp });
    if (variables !== null)
    {
        fs.mkdirSync(path.join(s.install, '.alfred'), { recursive: true });
        fs.writeFileSync(path.join(s.install, '.alfred', '.variables'), `ALFRED_CODE_AGENTS=${variables}\n`);
    }
    const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: path.join(s.install, 'no-account') };
    for (const k of Object.keys(env)) if (k.startsWith('ALFRED_CODE_')) delete env[k];
    return run(['--snapshot', s.snap, '--root', s.install, '--fixture', s.fixtureFile], env).out;
}

const ROWS: [string | null, string[], RegExp][] = [
    [null,     [],               /^agents: absent, not asked$/m],
    [null,     ['agents-asked'], /^agents: absent, asked$/m],
    ['',       [],               /^agents: absent, not asked$/m],
    ['cursor', [],               /^agents: cursor \(saved\)$/m],
    ['cursor', ['agents-asked'], /^agents: cursor \(saved\)$/m],
    ['claude,cursor', [],        /^agents: claude,cursor \(saved\)$/m],
    ['vscode', [],               /^agents: absent, not asked\n!! ALFRED_CODE_AGENTS is 'vscode'/m],
    ['vscode', ['agents-asked'], /^agents: absent, asked\n!! ALFRED_CODE_AGENTS is 'vscode'/m],
    ['Cursor', ['x-other'],      /^agents: absent, not asked\n!! ALFRED_CODE_AGENTS is 'Cursor'/m],
];
test('preflight: the agents line in every state', () =>
{
    for (const [variables, told, want] of ROWS) assert.match(preflight({ variables, told }), want, JSON.stringify([variables, told]));
});

test('preflight: the agents line sits before env-keys, once', () =>
{
    const out = preflight({ variables: 'cursor', told: [] });
    assert.strictEqual(out.split('\n').filter((l) => l.startsWith('agents:')).length, 1, out);
    assert.ok(out.indexOf('\nagents: ') < out.indexOf('\nenv-keys: '), out);
});
