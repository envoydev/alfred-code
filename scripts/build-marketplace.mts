#!/usr/bin/env node
// Generates the core plugin's MANIFEST from the computed placement. Nothing here creates a folder: the manifest sits at
// the repo root and lists the skill folders and agent files the core ships, which is the shape spike S9 proved
// (docs/plugin-migration-evidence.md). `stack/` stays the one home per piece.
//
//   node scripts/build-marketplace.mts --write             regenerate meta/plugin-entries.json
//   node scripts/build-marketplace.mts --check             exit 1 when that file is stale
//   node scripts/build-marketplace.mts --write-manifest    write the core entry as .claude-plugin/plugin.json
//   node scripts/build-marketplace.mts --hooks-entry       print the core's hooks block (lint 48)
//
// THE CATALOG LEFT THIS REPO (2026-11-14): the `envoydev` marketplace is served from envoydev/plugins-marketplaces,
// which lists the core from this repo by its GitHub source. So the core is no longer a marketplace ENTRY sharing the
// root (`source: './'`, `strict: false`) but a plugin whose own .claude-plugin/plugin.json is its manifest - the same
// fields, less the catalog's (`source`, `strict`, `category`, `tags`, which the catalog repo carries). The plugin cache
// is still the whole repo, so every `${CLAUDE_PLUGIN_ROOT}/...` path and the installer's snapshot read are unchanged.
//
// The CORE entry is generated too, from Phase 3 on. It used to ship from `./setup-plugin`, whose
// own .claude-plugin/plugin.json was its manifest; its seats live under stack/, outside that folder,
// and a `../` path out of a plugin root is undocumented (Phase 2 ruling R1 refused to build on it). At
// `source: './'` nothing under setup-plugin/ is auto-discovered, so the entry carries every path
// explicitly - the guided-walk commands, the router skill and every seat (2.1.0: no stack skill rides
// a plugin, each is a project copy) - plus the layer-table hook INLINE that plugin.json used to
// declare. Dropping it on the way across would be a silent behaviour change.
//
// From 2.0.0 the core also carries EVERY stack hook inline (user ruling 'Fold into core in 2.0.0'):
// there is no separate hooks entry, so a project that has the core has the guards.
import fs, { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import * as pluginPlacement from './plugin-placement.mts';
import type { Recs } from './plugin-placement.mts';
import type { Graph } from './stack-select-command.mts';
import * as installSettings from './install/settings.mts';
import { loadManifest } from './install/manifest.mts';
import * as hookPrelude from '../stack/hooks/hook-prelude.mts';
import * as shellGuards from '../stack/hooks/shell-guards-command.mts';
import * as fileGuards from '../stack/hooks/file-guards-command.mts';
import * as historySession from '../stack/hooks/history-session-command.mts';
import { BRAND } from './install/brand.mts';

const { placement, CORE } = pluginPlacement;
const { timeoutFor, asyncFor, onFailureFor } = installSettings;
const { HOOK_PROFILES } = hookPrelude;
const { wiringRows } = shellGuards;

interface Author { name: string; url: string }
interface SetupManifest { version?: string; commands?: unknown[]; description?: string }
interface HookCommand { type?: string; if?: string; command: string; args?: string[]; timeout?: number; async?: boolean; onFailure?: string | undefined }
interface HookGroup { matcher?: string; hooks: HookCommand[] }
type HooksBlock = Record<string, HookGroup[]>;
interface Wiring { file: string; event: string; matcher?: string; args?: string[] }
interface BuildOptions
{
    placement?: ReturnType<typeof placement>;
    version?: string;
    author?: Author;
    setupManifest?: string;
    sourceDir?: string;
    wirings?: Wiring[];
    graph?: Graph | undefined;
    recs?: Recs | undefined;
}
export interface CoreEntry
{
    name: string;
    version: string;
    description: string | undefined;
    author: Author;
    homepage: string;
    repository: string;
    license: string;
    keywords: string[];
    userConfig: { hook_profile: { type: string; title: string; description: string; default: string } };
    commands: string[];
    skills: string[];
    agents?: string[];
    hooks: HooksBlock;
}

const REPO = path.resolve(import.meta.dirname, '..');
export const ENTRIES_FILE = path.join(REPO, 'meta/plugin-entries.json');
export const MANIFEST = path.join(REPO, '.claude-plugin/plugin.json');

function readJson<T>(file: string, what: string): T
{
    let raw;
    try { raw = fs.readFileSync(file, 'utf8'); }
    catch (err) { throw new Error(`${what}: cannot read ${file} - ${err instanceof Error ? err.message : String(err)}`); }
    try { return JSON.parse(raw); }
    catch (err) { throw new Error(`${what}: ${file} is not valid JSON - ${err instanceof Error ? err.message : String(err)}`); }
}

// The release version: setup-plugin's plugin.json is where the release workflow reads it, so the root manifest
// carries the same number (lint 21 holds them equal).
function manifestVersion(options: BuildOptions = {}): string
{
    const setup = readJson<SetupManifest>(options.setupManifest || SETUP_MANIFEST, 'setup-plugin/plugin.json');
    return setup.version || '0.0.0';
}

// Every plugin hook runs in EXEC form: `node` itself, the script under the plugin root its first argument
// (code.claude.com/docs/en/hooks, 'Exec form and shell form', Claude Code 2.1.139+). No shell reads it, so the path
// needs no quoting and Windows starts one process per hook instead of three - Git Bash's launcher, bash, then node -
// measured on Windows 11 with Claude Code 2.1.318: 343-413 ms a hook against 381-486 ms in shell form, six of each
// run together. Through `node` because a bare script path needs the exec bit, which git carries into the plugin
// cache verbatim (five hooks committed 100644 died 'permission denied'), and a shebang Windows never honours.
const launch = (file: string, args?: readonly string[]): { command: string; args: string[] } => ({ command: 'node', args: [`\${CLAUDE_PLUGIN_ROOT}/${file}`, ...(args || [])] });

// The guided-walk COMMANDS and the router SKILL, the two things no other entry has. Read from
// setup-plugin's own plugin.json so one list stays the source of the command set, and re-rooted at
// the repo root the entry now ships from.
const SETUP_MANIFEST = path.join(REPO, 'setup-plugin/.claude-plugin/plugin.json');

export function coreEntry(options: BuildOptions = {}): CoreEntry
{
    const place = options.placement || placement(options);
    const plug = place.plugins[CORE];
    const setup = readJson<SetupManifest>(options.setupManifest || SETUP_MANIFEST, 'setup-plugin/plugin.json');
    const commands = (setup.commands || []).map(c => `./setup-plugin/${String(c).replace(/^\.\//, '')}`);
    if (!commands.length) throw new Error('build-marketplace: setup-plugin/plugin.json lists no commands - the core entry would ship no guided walk');
    const entry: CoreEntry = {
        name: CORE,
        version: options.version || manifestVersion(options),
        description: setup.description,
        author: options.author || { name: 'envoydev', url: 'https://github.com/envoydev' },
        homepage: `https://github.com/${BRAND.slug}`,
        repository: `https://github.com/${BRAND.slug}`,
        license: 'MIT',
        keywords: ['setup', 'installer', 'skills', 'agents', 'hooks', 'bootstrap'],
        // One /config row for the whole hook set, per user (pluginConfigs lives in the account settings
        // only). hook-prelude.mts reads it as CLAUDE_PLUGIN_OPTION_HOOK_PROFILE; a project's
        // ALFRED_CODE_HOOKS_OFF still wins. A plain string, NOT an `options` picker: a plugin declaring
        // `options` on any field does not load at all on Claude Code before v2.1.271
        // (code.claude.com/docs/en/plugins-reference), and the core carries every guard. The prelude reads
        // any value it does not know as standard, so the description names the three it knows.
        userConfig: {
            hook_profile: {
                type: 'string',
                title: 'Hook profile',
                description: `Which Alfred Code hooks run - one of ${HOOK_PROFILES.join(', ')}: minimal keeps only the rm, secret and force-push guards; standard is the default set; strict adds the Stop build check. Any other value runs as standard. A project's ALFRED_CODE_HOOKS_OFF still switches a hook off.`,
                default: 'standard',
            },
        },
        commands,
        skills: ['./setup-plugin/skills/alfred-code'].concat(plug.skills.map(s => `./stack/skills/${s}`)),
        ...(plug.agents.length ? { agents: plug.agents.map(a => `./stack/agents/${a}.md`) } : {}),
        // The layer-table guard used to be auto-discovered from setup-plugin/hooks/hooks.json. At
        // the root it is not, so it is declared inline - the shape Phase 2 proved for the
        // stack hooks, which follow it in the same block.
        hooks: mergeHooks({
            PreToolUse: [{
                matcher: 'AskUserQuestion',
                hooks: [{ type: 'command', ...launch('setup-plugin/hooks/guard-layer-table.js'), timeout: 10 }],
            }, {
                // 2026-10-21: the walk's next step is judged too (a layer table with no answered ask after it). Every
                // walk step is a `node` call, so `if` keeps the spawn off every other shell command (code.claude.com/
                // docs/en/hooks, 'if': each subcommand is checked); the hook leaves at once on a non-walk node call.
                matcher: 'Bash',
                // 2026-12-09 (the user's pick): both Bash gates fail closed - a crashed or stalled hook blocks the call, as
                // settings-hook-table.mts BLOCK_ON_FAILURE says of the dispatchers. The AskUserQuestion rows keep the default: a slow
                // hook there would stop the user's own answers. Their bound is the shell dispatcher's, which runs beside them on
                // every Bash call: a 10 s row was measured cancelled at about 44 s on a cold Windows start, and with the block
                // each cancel refused a call that the dispatcher's 100 s let through (final review, 2026-12-09).
                hooks: [{ type: 'command', if: 'Bash(node *)', ...launch('setup-plugin/hooks/guard-layer-table.js'), timeout: timeoutFor('shell-guards.js', 'PreToolUse'), onFailure: 'block' },
                    // 2026-11-20: the run-dir gate approves the resolve block and the walk's run-dir forms, and denies another
                    // session's run dir on proof. No `if`: it judges every Bash call that names `alfred-code.`.
                    { type: 'command', ...launch('setup-plugin/hooks/run-dir-gate.js'), timeout: timeoutFor('shell-guards.js', 'PreToolUse'), onFailure: 'block' }],
            }],
            // F4 (2026-10-28): the ask's own message is on disk only once the PreToolUse hooks finish, so the paste and
            // banner checks run here and void an unpasted answer through updatedToolOutput.
            PostToolUse: [{
                matcher: 'AskUserQuestion',
                hooks: [{ type: 'command', ...launch('setup-plugin/hooks/guard-layer-table.js'), timeout: 10 }],
            }, {
                // 2026-11-10: a decision table is printed for the user under the call that made it (systemMessage). One
                // handler per table script: 'The `if` field holds exactly one permission rule ... define a separate hook
                // handler for each' (code.claude.com/docs/en/hooks), so no other node call spawns it. The set matches
                // the hook's own TABLE_SCRIPT line (build-marketplace.test.mts). The script's name rides as a second arg, which
                // the hook ignores: five handlers equal in command and args could be merged whatever their `if` (final review).
                matcher: 'Bash',
                hooks: ['stack-select', 'workspace', 'plugin-settings', 'audit-install', 'update-preflight'].map((script) =>
                    ({ type: 'command', if: `Bash(node *${script}.js*)`, ...launch('setup-plugin/hooks/guard-layer-table.js', [script]), timeout: 10 })),
            }],
            // Library copies move only on /alfred-code:update, so a session on a newer stack says
            // so at each fresh context - a startup, a /clear and a resume (loading audit 2026-10-21 G12: a cleared
            // or resumed session never carried it), a fork (its own session id - code.claude.com/docs/en/hooks lists `fork`
            // as a SessionStart source; audit 2026-10-30 HK-24) - and not at a compaction, which would show the user the line again.
            SessionStart: [{
                matcher: 'startup|clear|resume|fork',
                hooks: [{ type: 'command', ...launch('setup-plugin/hooks/library-stamp.js'), timeout: timeoutFor('library-stamp.js', 'SessionStart') }],
            }],
        }, hooksBlock(options.wirings || parseHookWirings(options.sourceDir))),
    };
    return entry;
}

// THE ONE MERGE of two hooks blocks: per event, `first`'s groups lead, and a matcher both carry is
// one group with `first`'s hooks ahead - the grouping hooksBlock keeps, so the entry stays readable.
// Neither input is mutated.
export function mergeHooks(first: HooksBlock | undefined, second?: HooksBlock): HooksBlock
{
    const out: HooksBlock = {};
    for (const block of [first, second])
        for (const [event, groups] of Object.entries(block || {}))
        {
            const list = out[event] || (out[event] = []);
            for (const g of groups)
            {
                const same = list.find((h) => String(h.matcher) === String(g.matcher));
                if (same) same.hooks.push(...g.hooks);
                else list.push({ ...g, hooks: [...g.hooks] });
            }
        }
    return out;
}

export function buildEntries(options: BuildOptions = {}): CoreEntry[]
{
    const place = options.placement || placement(options);
    const version = options.version || manifestVersion(options);
    const author = options.author || { name: 'envoydev', url: 'https://github.com/envoydev' };
    // One entry: the core. Every other skill and agent is LIBRARY - listed by no entry, copied into
    // a project per pick (plugin-placement.mts says why).
    return [coreEntry({ ...options, placement: place, version, author })];
}

export function serialize(entries: CoreEntry[]): string
{
    return JSON.stringify({
        generatedBy: 'build-marketplace',
        note: 'Generated by scripts/build-marketplace.mts from meta/recommendations.json + meta/stack-graph.json. Do not edit by hand; run `npm run plugin-manifest`.',
        entries,
    }, null, 2) + '\n';
}

// ---------------------------------------------------------------------------------------------
// The stack hooks the core carries. The wiring table has ONE home - the `hooks` list in
// meta/stack-manifest.json (hand-edited since Phase 7b deleted the twins that used to generate it),
// where each row renders to `file::matcher::args` and a matcher starting with `@` names its own
// event (`@Stop`, `@SessionStart:compact`) instead of PreToolUse. Reading that list rather than
// retyping it is what keeps the plugin wiring and the settings.json wiring from drifting - both the
// seed (scripts/install/manifest.mts) and this generator read the same file - and the lint fails
// when the generated entry goes stale.
//
// The hooks are declared INLINE in the core entry, not through a `hooks/hooks.json` at the shared
// root: spike S9 assert (c) measured that a shared root is auto-discovered by every entry over it,
// and the Phase 1 and Phase 2 spikes measured that an inline block gives each entry its own hooks,
// fired once, for all six event types the stack uses.

// The rules-session rows for Cursor's start parts 2 to 5: the plugin entry leaves them out, the copy route keeps them.
export const CURSOR_ONLY_PARTS = /^rules-session\.js --part [2-5]$/;

export function parseHookWirings(sourceDir?: string): Wiring[]
{
    const { catalogs } = loadManifest(sourceDir || REPO);
    if (!catalogs.hooks.length) throw new Error('build-marketplace: meta/stack-manifest.json hooks[] is empty - the wiring table moved');
    // The shell guards' rows fold into ONE shell-guards.js row: one process per shell call, not eight - and the
    // file guards' into ONE file-guards.js row (2.1.5 M3): one process per file-tool call, not three - and the turn
    // check's Stop row into history-session's (2026-10-16): one process per turn fewer.
    const rows = historySession.wiringRows(fileGuards.wiringRows(wiringRows(catalogs.hooks)));
    const out: Wiring[] = [];
    for (const line of rows)
    {
        const [file_ = '', rawMatcher, rawArgs] = line.split('::');
        const wiring: Wiring = { file: file_, event: 'PreToolUse' };
        if (rawMatcher && rawMatcher.startsWith('@'))
        {
            const [event = '', matcher] = rawMatcher.slice(1).split(':');
            wiring.event = event;
            if (matcher) wiring.matcher = matcher;
        }
        else
        {
            wiring.event = 'PreToolUse';
            if (rawMatcher) wiring.matcher = rawMatcher;
        }
        const args = String(rawArgs || '').trim();
        if (args) wiring.args = args.split(/\s+/);
        // The Cursor-only rule parts stay in the copy route's rows: a Claude Code start exits at once on them, and each
        // wasted node spawn counts against the start budget (the plugin loads its rules natively).
        if (CURSOR_ONLY_PARTS.test(`${wiring.file} ${args}`)) continue;
        out.push(wiring);
    }
    if (!out.length) throw new Error('build-marketplace: the manifest hooks[] parsed to nothing');
    return out;
}

export function hooksBlock(wirings?: Wiring[]): HooksBlock
{
    const block: HooksBlock = {};
    for (const w of wirings || parseHookWirings())
    {
        const list = block[w.event] || (block[w.event] = []);
        let group = list.find(b => String(b.matcher) === String(w.matcher));
        if (!group)
        {
            group = w.matcher === undefined ? { hooks: [] } : { matcher: w.matcher, hooks: [] };
            list.push(group);
        }
        // A side-effect hook runs async, off the call's path (settings.mts asyncFor). Its env gate stays inside the hook:
        // the copy route's `[ ... ] ||` shell test fails under PowerShell, the shell form's runner where Git Bash is
        // absent (code.claude.com/docs/en/hooks, 'Exec form and shell form'), and every other plugin hook runs there.
        // The shell-guard dispatcher blocks the call when it fails to judge it (settings.mts onFailureFor, audit HK07).
        group.hooks.push({ type: 'command', ...launch(`stack/hooks/${w.file}`, w.args), timeout: timeoutFor(w.file, w.event), ...(asyncFor(w.file, w.event) ? { async: true } : {}),
            ...(onFailureFor(w.file, w.event) ? { onFailure: onFailureFor(w.file, w.event) } : {}) });
    }
    return block;
}

function main(argv: string[]): number
{
    const arg = (flag: string): string | undefined =>
    {
        const i = argv.indexOf(flag);
        return i >= 0 && argv[i + 1] ? argv[i + 1] : undefined;
    };
    const fileArg = (flag: string): string =>
    {
        const value = arg(flag);
        if (value === undefined) throw new Error(`build-marketplace: ${flag} needs a file after it`);
        return path.resolve(value);
    };
    const entriesFile = path.resolve(arg('--entries') ?? ENTRIES_FILE);
    const options: BuildOptions = {};
    if (argv.includes('--graph')) options.graph = readJson(fileArg('--graph'), 'stack-graph');
    if (argv.includes('--recs')) options.recs = readJson(fileArg('--recs'), 'recommendations');

    const place = placement(options);
    const entries = buildEntries({ ...options, placement: place });

    // The core's whole hooks block - its own two plus every stack wiring - which is what lint check
    // 48 compares with the live core. Printed, never written: --write-manifest writes the core.
    if (argv.includes('--hooks-entry'))
    {
        console.log(JSON.stringify(entries.find((e) => e.name === CORE)?.hooks, null, 2));
        return 0;
    }

    const wanted = serialize(entries);
    if (argv.includes('--check'))
    {
        let have = null;
        try { have = fs.readFileSync(entriesFile, 'utf8'); } catch { /* absent counts as stale */ }
        if (have === wanted) { console.log(`plugin entries current: ${entries.length} entries`); return 0; }
        console.error(`plugin entries are STALE: ${path.relative(REPO, entriesFile)} - run \`npm run plugin-manifest\``);
        return 1;
    }
    if (argv.includes('--write-manifest'))
    {
        const file = path.resolve(arg('--manifest-file') ?? MANIFEST);
        const after = JSON.stringify(entries.find((e) => e.name === CORE), null, 2) + '\n';
        let before = null;
        try { before = fs.readFileSync(file, 'utf8'); } catch { /* absent: written below */ }
        if (before === after) { console.log(`plugin manifest current: ${path.relative(REPO, file)}`); return 0; }
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, after);
        console.log(`plugin manifest written -> ${path.relative(REPO, file)}`);
        return 0;
    }
    if (argv.includes('--write'))
    {
        fs.writeFileSync(entriesFile, wanted);
        console.log(`plugin entries written: ${entries.length} entries -> ${path.relative(REPO, entriesFile)}`);
        return 0;
    }
    console.error('usage: build-marketplace.mts --write | --write-manifest | --check | --hooks-entry');
    return 1;
}

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename)
{
    hookPrelude.blockingStdio();
    try { process.exit(main(process.argv.slice(2))); }
    catch (err) { console.error(String((err instanceof Error ? err.message : undefined) || err)); process.exit(1); }
}
