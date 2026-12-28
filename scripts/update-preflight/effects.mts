// The update preflight's one place for the command line, the files it reads itself and the processes it starts.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { marketKey, stampFile as stampIn } from '../install/brand.mts';
import { ruleAt } from '../install/copy.mts';
import { readParsedOrNull } from '../install/json-file.mts';
import { parsePluginList } from '../install/plugins-command.mts';
import * as rt from '../install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import * as ws from '../install/workspace.mts';
import { COMPARE_FLAGS, EXIT, LISTING_TIMEOUT_MS, SHIPPED_HOOKS_RE, STACK_HOOK_RE } from './constants.mts';
import type { InstallPaths, ItemCategory } from './types.mts';

// The snapshot this script runs from.
export const SNAPSHOT_ROOT = path.join(import.meta.dirname, '..', '..');

/** The run's environment, the project's variables applied to it by the prelude the command loads first. */
export const env = process.env;

export function arg(name: string): string | undefined;
export function arg<F extends string | null>(name: string, fallback: F): string | F;
export function arg(name: string, fallback?: string | null): string | null | undefined
{
    const i = process.argv.indexOf(name);
    if (i < 0) return fallback;
    const value = process.argv[i + 1];
    if (value === undefined || value.startsWith('--'))
    {
        process.stderr.write(`update-preflight: ${name} takes a value\n`);
        process.exit(EXIT.noValue);
    }
    return value;
}
export const hasFlag = (name: string): boolean => process.argv.includes(name);

export const exists = (file: string): boolean => fs.existsSync(file);

export const readJson = <T,>(file: string): T | null => readParsedOrNull(file) as T | null;

// A file's text, or null with the reason it could not be read.
export function readText(file: string): { text: string; why: '' } | { text: null; why: string }
{
    try { return { text: fs.readFileSync(file, 'utf8'), why: '' }; }
    catch (err) { return { text: null, why: err instanceof Error && 'code' in err ? String(err.code) : String(err) }; }
}

export const print = (lines: readonly string[]): void => { for (const line of lines) console.log(line); };

// Where an install root keeps its files: an account dir holds the stamp and settings.json itself, a project root holds `.claude/`.
export function installPaths(root: string, stampArg?: string): InstallPaths
{
    // Global mode passes the ACCOUNT dir as the root, which holds the stamp and settings.json itself.
    // An account dir set through CLAUDE_CONFIG_DIR can have any name - it is recognised by holding the
    // stamp itself and no `.claude/` of its own.
    const accountDir = /^\.claude(-.+)?$/.test(path.basename(path.resolve(root)))
        || (!fs.existsSync(path.join(root, '.claude')) && Boolean(stampIn(root).read));
    const claudeDir = accountDir ? path.resolve(root) : path.join(root, '.claude');
    return { accountDir, claudeDir, stampFile: stampArg ?? (stampIn(claudeDir).read || stampIn(claudeDir).write) };
}

// The snapshot's stamp-compare.js over this install: its lines, its stderr passed on, its exit code (null: it did not run to an end).
export function runCompare(snapshot: string, stampFile: string): { out: string; status: number | null }
{
    const args = [path.join(snapshot, 'scripts', 'stamp-compare.js'), '--snapshot', snapshot, '--stamp', stampFile];
    for (const flag of COMPARE_FLAGS) { const value = arg(flag); if (value) args.push(flag, value); }
    const got = spawnSync(process.execPath, args, { encoding: 'utf8' });
    const out = String(got.stdout || '').replace(/\n$/, '');
    if (out) console.log(out);
    if (got.stderr) process.stderr.write(got.stderr);
    return { out, status: got.status };
}

// Whether an item's copy under its old name is on disk - what decides that the update carries a rename rather than offering it.
export function hasOldCopy(claudeDir: string, category: ItemCategory, name: string): boolean
{
    switch (category)
    {
        case 'skill': return fs.existsSync(path.join(claudeDir, 'skills', name, 'SKILL.md'));
        case 'agent': return fs.existsSync(path.join(claudeDir, 'agents', name, `${name}.md`)) || fs.existsSync(path.join(claudeDir, 'agents', `${name}.md`));
        case 'rule': return fs.existsSync(ruleAt(path.dirname(claudeDir), name));
        case 'hook': return fs.existsSync(path.join(claudeDir, 'hooks', `${name}.js`));
    }
}

const namesIn = (dir: string, keep: (name: string) => boolean): string[] => { try { return fs.readdirSync(dir).filter(keep); } catch { return []; } };

// The library items this project already holds as copies - a new rule whose closure pulls only
// these costs nothing to take.
export function libraryCopies(claudeDir: string): { skills: string[]; agents: string[] }
{
    return {
        skills: namesIn(path.join(claudeDir, 'skills'), (d) => fs.existsSync(path.join(claudeDir, 'skills', d, 'SKILL.md'))),
        agents: namesIn(path.join(claudeDir, 'agents'), (f) => f.endsWith('.md') || fs.existsSync(path.join(claudeDir, 'agents', f, `${f}.md`))).map((f) => f.replace(/\.md$/, '')),
    };
}

export const hasStackHooks = (claudeDir: string): boolean => namesIn(path.join(claudeDir, 'hooks'), (f) => STACK_HOOK_RE.test(f)).length > 0;

// The hooks the last release shipped, as the stamp lists them.
export const shippedHooks = (stampFile: string): string[] => (SHIPPED_HOOKS_RE.exec(readText(stampFile).text ?? '')?.[1] ?? '').split(',').filter(Boolean);

// The stack's rows of `claude plugin list --json`, or null when it cannot be read - a verdict on a
// listing nobody read would offer items the project already carries. `--listing <file>` stands in
// for the CLI (tests, or a listing the caller already captured). With no `--marketplace` the key is
// the one the installed core lives under - a 1.x install keeps its old key.
export function readListing(root: string)
{
    const file = arg('--listing');
    let text: string | null;
    if (file) text = readText(file).text;
    else
    {
        const got = rt.spawnCommand('claude', ['plugin', 'list', '--json'], { cwd: root, encoding: 'utf8', timeout: LISTING_TIMEOUT_MS });
        text = got.status === 0 ? String(got.stdout || '') : null;
    }
    try { JSON.parse(String(text)); } catch { return null; }
    // THIS project's rows and the account's, as the seed reads them: the listing also prints other
    // projects' project-scope rows, which may carry the other key.
    const ours = parsePluginList(text, root, { byMarketplace: true });
    return parsePluginList(text, root, { marketplace: arg('--marketplace') || marketKey({ listing: ours }) });
}

// R063 (burn-down 2026-11-04): the lines a linked child inherits - its parent's read-back (`--parent-plan`, else the
// installer's own read of the parent) minus this child's ignore lines - or none when it is no linked child or the read
// failed. An offer among them arrives whatever the answer, so its 'no' must be a --drop.
export function parentHeld(root: string, snapshot: string): Set<string>
{
    const parentPlan = arg('--parent-plan');
    try
    {
        const prepared = ws.prepare({ projectRoot: root, env,
            args: parentPlan ? { action: 'update', parentPlan } : { action: 'update' }, sourceDir: snapshot });
        if (!prepared || !prepared.on || !prepared.parentLines) return new Set();
        const ignored = new Set((prepared.ignores || []).map((i) => `${i.category} ${i.name}`));
        return new Set(prepared.parentLines.filter((line) => !ignored.has(line)));
    }
    catch { return new Set(); }
}
