// The throwaway projects the default-selection suites install into: a git repo with the given files, the recording `claude`
// stub and an isolated HOME, so a run reads and writes nothing of the user's.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as rt from './install/runtime.mts';
import { computeClosure } from './stack-select-command.mts';
import type { Graph, Picks } from './stack-select-command.mts';
import { layStubs, scrubStackEnv } from './seed-sandbox.mts';

export const ROOT = path.join(import.meta.dirname, '..');
export const SEED = path.join(ROOT, 'scripts', 'install', 'alfred-code.js');
export const recs = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'recommendations.json'), 'utf8')) as { always: Picks; stacks: Record<string, Picks> };
export const graph = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'stack-graph.json'), 'utf8')) as Graph;
export const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'stack-manifest.json'), 'utf8')) as { skills: string[]; agents: string[] };
export const OLD_TAGS = ['v3.21.1', 'v3.22.0'];
const SKIPPED = /(^|\/)(state|statistics)(\/|$)|\.stamp$|\.lock$/;

export const TSCONFIG = '{ "compilerOptions": { "strict": true } }\n';
export const TS_PROJECT = { 'package.json': '{ "name": "demo" }\n', 'tsconfig.json': TSCONFIG, 'src/index.ts': 'export const answer = 42;\n' };

// What init's walk would keep for the baseline and the given stacks, closed over the graph: the expected set of a default install.
export function expected(stacks: string[], extra: Picks = {}): { skills: string[]; agents: string[] }
{
    const raw: Picks = {};
    for (const layer of ['skills', 'agents', 'rules', 'plugins', 'hooks'] as const)
        raw[layer] = [...new Set([recs.always[layer] ?? [], ...stacks.map((s) => recs.stacks[s]?.[layer] ?? []), extra[layer] ?? []].flat())];
    const closure = computeClosure(graph, raw);
    return { skills: closure.skills, agents: closure.agents };
}

export interface Sandbox { work: string; repo: string; env: NodeJS.ProcessEnv }

export function sandbox(files: Record<string, string>): Sandbox
{
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'default-selection-'));
    const repo = path.join(work, 'repo');
    fs.mkdirSync(repo);
    rt.spawnCommand('git', ['init', '-q', repo], { stdio: 'ignore' });
    for (const [rel, text] of Object.entries(files))
    {
        fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
        fs.writeFileSync(path.join(repo, rel), text);
    }
    const bin = path.join(work, 'bin');
    fs.mkdirSync(bin);
    layStubs(bin, false);
    fs.writeFileSync(path.join(work, 'plugins.json'), '[]');
    const env = { ...scrubStackEnv({ ...process.env }), HOME: work, CLAUDE_CONFIG_DIR: path.join(work, 'acct'), PATH: bin + path.delimiter + process.env.PATH,
        CLAUDE_STUB_LOG: path.join(work, 'claude-calls.log'), CLAUDE_STUB_PLUGINS: path.join(work, 'plugins.json'), ALFRED_CODE_MEMORY_WARM: '0' };
    return { work, repo, env };
}

export const run = (box: Sandbox, args: string[], { seed = SEED, source = ROOT } = {}): string =>
    execFileSync(process.execPath, [seed, ...args, '--source', source], { cwd: box.repo, env: box.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

export const skillsOf = (repo: string): string[] =>
{
    const dir = path.join(repo, '.claude', 'skills');
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => fs.existsSync(path.join(dir, name, 'SKILL.md'))).sort() : [];
};
export const agentsOf = (repo: string): string[] =>
{
    const dir = path.join(repo, '.claude', 'agents');
    return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
};

export function snapshot(repo: string): Map<string, string>
{
    const files = new Map<string, string>();
    const walk = (dir: string): void =>
    {
        for (const entry of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : [])
        {
            const at = path.join(dir, entry.name);
            const rel = path.relative(repo, at).split(path.sep).join('/');
            if (SKIPPED.test(rel)) continue;
            if (entry.isSymbolicLink()) files.set(rel, `link ${fs.readlinkSync(at)}`);
            else if (entry.isDirectory()) walk(at);
            else files.set(rel, crypto.createHash('sha256').update(fs.readFileSync(at)).digest('hex'));
        }
    };
    for (const top of ['.claude', '.alfred']) walk(path.join(repo, top));
    return files;
}

export const cleanup = (box: Sandbox): void => fs.rmSync(box.work, { recursive: true, force: true });

