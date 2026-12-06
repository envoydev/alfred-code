#!/usr/bin/env node
// What the project's LIBRARY copies look like against the stamp that wrote them and the stack
// that is running now. Read-only; validate and status paste its rows, the stale line is theirs too.
//
//   node scripts/library-check.js --project <root> [--source <dir>] [--config-dir <dir>] [--json]
//
//   drift   - the copy differs from the hash the stamp recorded: edited in the project
//   missing - the stamp lists it, the project has no copy
//   behind  - the running stack ships a different version of it: /alfred-code:update takes it
//   stale   - the stamp's release is older than the running stack's (plugins update themselves,
//             library copies only move on /alfred-code:update); a stamp from before 2.1.0 (no
//             `seats-route:`) under a stack at or past it also names the move - every skill into the
//             project, every seat a linked library copy - since until the update the house skills are not here
//   blocked - a skill set to 'off' or 'user-invocable-only' in skillOverrides that a rule copy still sends
//             the model to (a backticked name): that Skill call fails
//   native-rule-*, link-*, seat-deny-left, exclude-drift, agents-shared-repo - the project against the layered layout
//             (library-check/): a native rule file, a store link, a leftover seat deny, a child's excludes. Every row fails the
//             check but native-rule-unmarked and agents-shared-repo, which are notes: named, never counted.
//   unrecorded - (with --source) a skill folder the stamp does not record whose heading the stack has shipped
//             under that name: a copy made before the stamp recorded skills; /alfred-code:update takes it over
//
// T16 (R29): every scope's stamp and library copies live in the PROJECT - `--config-dir` names the
// account dir only for the shadow check below. `--scope` is gone - an install never puts either in
// the account dir, whatever scope it was made at.
//
// Exit 1 on any finding, 0 when clean - and 0 with 'no library stamp' when the stamp has no library
// lines (an older release, the shell twin, a project the stack never installed): nothing to check.
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as stampLib from './install/stamp-command.mts';
import { headingOf, headingHash, pastHeadings } from './install/skill-headings.mts';
import { stampFile } from './install/brand.mts';
import * as library from './install/library.mts';
import * as jsonFile from './install/json-file.mts';
import * as copy from './install/copy.mts';
import { layoutOf } from './library-check/effects.mts';
import { NOTE_ROWS } from './library-check/constants.mts';
import type { LayoutRow } from './library-check/layout-rows.mts';

const { readLibrary, readPicked, validItemName, readSeatsRoute } = stampLib;
const { hashItem, hashBuffer, renderSkillFile } = library as {
    hashItem(item: string, render?: ((rel: string, text: string) => string) | null): string | null;
    hashBuffer(name: string, buf: Buffer): string;
    renderSkillFile(rel: string, text: string): string;
};
const { parseJson } = jsonFile;
const { resolveDocsRoot } = copy;
const ruleAt = copy.ruleAt as (projectRoot: string, name: string) => string;
const require = createRequire(import.meta.url);
const ENTRY_FILE = fileURLToPath(new URL('./library-check.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

// alfred-docs-root.md is never byte-identical between the pristine SOURCE (which ships the
// `__DOCS_ROOT__` placeholder) and the PROJECT copy (which the installer substitutes the resolved
// path into, then hashes) - so a raw source-vs-stamp hash compare would read it as permanently
// 'behind'. Restore the placeholder's CURRENT resolved value into the source content before
// hashing, so the normalised comparison matches what an up-to-date copy actually holds.
// alfred-preferences.md names its docs by the same substituted root (2026-10-21).
const ROOTED_RULES = new Set(['alfred-docs-root', 'alfred-preferences']);

interface CheckInput
{
    project: string;
    source: string | null;
    configDir: string | null | undefined;
}
interface CheckRow
{
    kind: string;
    name: string;
    state: string;
    mode?: unknown;
    shadowedByAccount?: boolean;
}
interface BlockedRow
{
    skill: string;
    mode: unknown;
    rules: string[];
}
interface LibraryStamp
{
    version: string;
    skills: Record<string, string>;
    agents: Record<string, string>;
    rules: Record<string, string>;
    invalid: number;
}
interface CheckResult
{
    version: string;
    sourceVersion: unknown;
    rows: CheckRow[];
    invalid: number;
    stale: boolean;
    moved: boolean;
    blocked: BlockedRow[];
    unrecorded: string[];
    layout: LayoutRow[];
}

const readJson = (file: string): Record<string, unknown> => { try { return parseJson(fs.readFileSync(file, 'utf8')) || {}; } catch { return {}; } };
const newer = (a: unknown, b: unknown): boolean =>
{
    const pa = String(a).split('.').map(Number);
    const pb = String(b).split('.').map(Number);
    for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
    return false;
};

export function check({ project, source, configDir }: CheckInput): CheckResult | null
{
    const claudeDir = path.join(project, '.claude');
    const own = stampFile(claudeDir).read;
    const stamp: LibraryStamp | null = readLibrary(own);
    if (!stamp) return null;
    const overrides = (file: string): Record<string, unknown> => { const o = readJson(file).skillOverrides; return o && typeof o === 'object' ? o as Record<string, unknown> : {}; };
    const settings = overrides(path.join(project, '.claude', 'settings.json'));
    const local = overrides(path.join(project, '.claude', 'settings.local.json'));
    const sourceVersion = source ? (readJson(path.join(source, 'setup-plugin', '.claude-plugin', 'plugin.json')).version || '') : '';
    const rows: CheckRow[] = [];
    // Every kind is a project copy - no plugin ever carries a rule.
    const dirs = { skills: path.join(claudeDir, 'skills'), agents: path.join(project, '.claude', 'agents'), rules: path.join(project, '.claude', 'rules') };
    const docsRoot = resolveDocsRoot(project);
    // The pristine SOURCE hash for one item - normalised for alfred-docs-root.md, whose source
    // content never matches an up-to-date project copy byte for byte (see the constant's comment).
    // An item is compared as the installer wrote it: a skill's SKILL.md with the stamp path written back
    // (library.renderSkillFile), a single-file item with the docs root substituted.
    const upHash = (sourceDir: string, kind: 'skills' | 'agents' | 'rules', name: string): string | null =>
    {
        const srcFile = kind === 'skills' ? path.join(sourceDir, 'stack', 'skills', name) : path.join(sourceDir, 'stack', kind, `${name}.md`);
        if (kind === 'skills') return hashItem(srcFile, renderSkillFile);
        if (!(kind === 'rules' && ROOTED_RULES.has(name))) return hashItem(srcFile);
        let body: string;
        try { body = fs.readFileSync(srcFile, 'utf8'); } catch { return hashItem(srcFile); }
        return hashBuffer(`${name}.md`, Buffer.from(body.split('__DOCS_ROOT__').join(docsRoot)));
    };
    // A stamp is a project file a clone can fill with any text: a name is validated BEFORE it is joined,
    // hashed or printed (the N1 rule, stamp.js validItemName) - an invalid one is only counted, readLibrary's
    // own drop count included.
    let invalid = stamp.invalid || 0;
    for (const kind of ['skills', 'agents', 'rules'] as const)
        for (const [name, hash] of Object.entries(stamp[kind] || {}).sort())
        {
            if (!validItemName(name, dirs[kind])) { invalid += 1; continue; }
            // an agent is a folder; an older install's flat `<name>.md` still reads until an update moves it
            const agentAt = path.join(dirs.agents, name);
            const file = kind === 'skills' ? path.join(dirs.skills, name) : kind === 'rules' ? ruleAt(project, name) : fs.existsSync(agentAt) || !fs.existsSync(`${agentAt}.md`) ? agentAt : `${agentAt}.md`;
            const have = hashItem(file);
            let state = 'ok';
            if (!have) state = 'missing';
            else if (have !== hash) state = 'drift';
            else if (source)
            {
                const up = upHash(source, kind, name);
                if (up && up !== hash) state = 'behind';
            }
            const row: CheckRow = { kind: kind.slice(0, -1), name, state };
            if (kind === 'skills')
            {
                row.mode = local[name] || settings[name] || 'on';
                // I6 (R47, fix round 1): Claude Code runs a PERSONAL skill over a project one of the
                // same name - an account copy of this same skill silently overrides this project's own
                // library copy however clean everything else above reads. N1: a name the PROJECT stamp records is validated before it is ever joined against
                // the account skills/ dir - a corrupted or hand-edited stamp can never make this
                // check (or the printed rm -rf below) point outside it. configDir is checked for
                // truthiness FIRST - path.join throws on a null/undefined first argument, and most
                // callers pass no --config-dir at all.
                if (configDir)
                {
                    const acctSkillsDir = path.join(configDir, 'skills');
                    if (validItemName(name, acctSkillsDir))
                    {
                        let isDir = false;
                        try { isDir = fs.statSync(path.join(acctSkillsDir, name)).isDirectory(); } catch { isDir = false; }
                        if (isDir) row.shadowedByAccount = true;
                    }
                }
            }
            rows.push(row);
        }
    // M75 (2.1.5 audit): `skillOverrides` is the per-project lever for a locked skill, but a shipped rule
    // that still sends the model to that skill makes the call fail - 'off' and 'user-invocable-only' both
    // refuse a model Skill call ('name-only' only hides the description). A rule names a skill as a
    // backticked name; only the stamp's own rule copies are read, each name validated before it is joined.
    const REFUSED = new Set<unknown>(['off', 'user-invocable-only']);
    const refused = Object.entries({ ...settings, ...local })
        .filter(([name, mode]) => REFUSED.has(mode) && validItemName(name, dirs.skills))
        .sort(([a], [b]) => a.localeCompare(b));
    const blocked: BlockedRow[] = [];
    for (const [skill, mode] of refused)
    {
        const cite = new RegExp('`' + skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '`');
        const rules = Object.keys(stamp.rules || {}).sort().filter((name) =>
        {
            if (!validItemName(name, dirs.rules)) return false;
            try { return cite.test(fs.readFileSync(ruleAt(project, name), 'utf8')); } catch { return false; }
        });
        if (rules.length) blocked.push({ skill, mode, rules });
    }
    // A skill folder the stamp does not record whose heading the stack has shipped under that name (meta/skill-headings.json):
    // a copy made before the stamp recorded skills. Update takes it over (M3) - until then it is an older stack text the
    // model reads (2026-10-16: 14 and 28 such copies in two installs, ~700-char descriptions on every call).
    const unrecorded = [];
    if (source)
    {
        const past = pastHeadings(source);
        const held = new Set([...Object.keys(stamp.skills || {}), ...((readPicked(own) || {}).skills || []).map((e) => e.split('@')[0])]);
        let names: string[] = [];
        try { names = fs.readdirSync(dirs.skills).sort(); } catch { names = []; }
        for (const name of names)
        {
            // Only a name the stack still ships: a retired one's old copy is update's prune to report, not a take-over.
            if (held.has(name) || !past.has(name) || !validItemName(name, dirs.skills)
                || !fs.existsSync(path.join(source, 'stack', 'skills', name, 'SKILL.md'))) continue;
            let heading = null;
            try { heading = headingOf(fs.readFileSync(path.join(dirs.skills, name, 'SKILL.md'), 'utf8')); } catch { heading = null; }
            if (heading && past.get(name)?.has(headingHash(heading))) unrecorded.push(name);
        }
    }
    const stale = Boolean(sourceVersion && stamp.version && newer(sourceVersion, stamp.version));
    // The 2.1.0 move: a stamp from before it names no `seats-route:`.
    const moved = stale && !newer('2.1.0', sourceVersion) && newer('2.1.0', stamp.version) && !readSeatsRoute(own);
    // The workspace switch is read as the installer reads it: the launch env, the account named by --config-dir.
    const env = { CLAUDE_CONFIG_DIR: configDir || process.env.CLAUDE_CONFIG_DIR, ...(process.env.ALFRED_CODE_WORKSPACE !== undefined ? { ALFRED_CODE_WORKSPACE: process.env.ALFRED_CODE_WORKSPACE } : {}) };
    const layout = layoutOf({ project, source, own, stamp, env });
    return { version: stamp.version, sourceVersion, rows, invalid, stale, moved, blocked, unrecorded, layout };
}

function main(argv: string[]): number
{
    const arg = (flag: string): string | null | undefined => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : null; };
    const project = path.resolve(arg('--project') || '.');
    const source = arg('--source');
    const configDir = arg('--config-dir');
    const res = check({ project, source: source ? path.resolve(source) : null, configDir });
    if (!res) { console.log('library: no library stamp - nothing to check'); return 0; }
    const bad = res.rows.filter((r) => r.state !== 'ok');
    const shadowed = res.rows.filter((r) => r.shadowedByAccount);
    const notes = res.layout.filter((r) => NOTE_ROWS.has(r.row));
    const findings = bad.length + (res.stale ? 1 : 0) + shadowed.length + res.invalid + res.blocked.length + res.unrecorded.length + res.layout.length - notes.length;
    if (argv.includes('--json')) { console.log(JSON.stringify(res)); return findings ? 1 : 0; }
    if (res.stale) console.log(`stale stamp: the project copies are from ${res.version}, the stack is ${res.sourceVersion} - run /alfred-code:update${res.moved
        ? ' (2.1.0 moved every skill into the project, and every seat is now a library copy linked per pick, the core carries none - until the update runs here, the house skills are not copied and no seat is linked)' : ''}`);
    const say: Record<string, string> = { drift: 'edited in the project since update wrote it', missing: 'listed in the stamp, absent from the project', behind: 'the running stack ships a newer version' };
    for (const r of bad) console.log(`${r.state}: ${r.kind} ${r.name} - ${say[r.state]}`);
    for (const name of res.unrecorded) console.log(`unrecorded: skill ${name} - an older stack copy the stamp does not record; /alfred-code:update takes it over`);
    if (res.invalid) console.log(`invalid: ${res.invalid} stamp name(s) are not valid item names - skipped, never read`);
    for (const r of res.rows.filter((row) => row.mode && row.mode !== 'on')) console.log(`switched: skill ${r.name} is '${r.mode}' in skillOverrides`);
    for (const b of res.blocked)
        console.log(`blocked: skill ${b.skill} is '${b.mode}' in skillOverrides, but ${b.rules.map((r) => `${r}.md`).join(', ')} sends the model to it - `
            + `that Skill call fails; set it to 'name-only' (hides the description, keeps the call) or 'on', or drop the rule`);
    for (const r of shadowed)
        console.log(`shadowed: skill ${r.name} - an account copy at ${path.join(configDir ?? '', 'skills', r.name)} overrides this project's own `
            + `(Claude Code runs a personal skill over a project one of the same name) - once every project has updated, `
            + `remove it: rm -rf '${path.join(configDir ?? '', 'skills', r.name)}'`);
    for (const r of res.layout) console.log(`${r.row}: ${r.path} - ${r.why}`);
    const noted = notes.length ? `, ${notes.length} note(s) that fail nothing` : '';
    console.log(`${findings ? `library: ${findings} finding(s) over ${res.rows.length} copies` : `library: clean (${res.rows.length} copies)`}${noted}`);
    return findings ? 1 : 0;
}

if (IS_MAIN)
{
    (require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    process.exit(main(process.argv.slice(2)));
}
