#!/usr/bin/env node
// update-preflight.js - everything /alfred-code:update needs to know BEFORE it runs the
// installer, in ONE call. It wraps stamp-compare.js and adds the two things the command
// used to compute by hand, in the model, in three more round trips:
//
//   - the migrations catalog's `detect` rules, EVALUATED here. They are purely declarative
//     (file_exists / settings_env_key / settings_env_value / settings_env_all / settings_hook_wired) and there was no runner, so the command read all of
//     meta/migrations.json into context - the maintainer `_comment` included - and hand-wrote
//     probes for each entry. Measured: four API round trips and a catalog dump for what is a
//     3-line existence check.
//   - the scope settings.json `env` KEY NAMES, as a before-state. The close-out asserted
//     'no key renamed, reset or newly seeded' with nothing to diff against; a name set taken
//     before the run makes that line a comparison instead of a claim. Names only - a VALUE
//     never leaves this script, so the credential in that file cannot reach a transcript.
//
// Output is the stamp-compare line contract, unchanged and first (so every existing branch
// still reads), then:
//
//   changed: skills=<n> agents=<n> rules=<n> hooks=<n> template=<yes|no>   (the RELEASE's delta)
//   changed-here: skills=<n> agents=<n> rules=<n> hooks=<n>                (the part of it THIS install carries)
//   changed-here: not counted (the compare stops at 300 files)             (instead, when the compare was cut at its cap)
//   validate: yes|no                        (the version delta spans more than one release)
//   policy-rev: current|none|stale installed=<hash|none> snapshot=<hash|none>
//   migration: <id>\t<detect kind>          (one line per DETECTED entry; none -> no lines)
//   migrations: none detected               (only when none fired)
//   new: <category> <name>\t<verdict>\t<entry|->[\t<take|leave>][\tenables=<csv>][\tcopies=<csv>][\tfrom=<old>][\twas-off][\tparent-held]
//                                           (one line per item the release ADDED or RENAMED,
//                                           classified by derive-state's classifyNew against THIS
//                                           install: arrives | renamed | offer | off | unknown;
//                                           'new: none' if none)
//   docs-move: offer <from> -> <to>\tmoves=<names>\tstack=<n>\town=<names|none> | none (<why>)
//                                           (a leftover ALFRED_CODE_DOCS_PATH the user set by hand - no release seeded
//                                           it and the ledger does not record it - holding the stack's docs: it moves
//                                           only on update's ask, `--docs-root-move move|keep`; a project install only)
//   instructions-file: <agents|claude> files=<none|agents|claude|both> answer=<agents|claude|none> local=<yes|no>
//            update=<ask-rename|ask|ask-local|record-claude|none>
//                                           (the instruction file's name: the install's, the files', the stamp's
//                                           answer, a CLAUDE.local.md, and what the update does - seeds.js
//                                           instructionsFileLine; a project install only)
//   env-keys: <comma-separated key names>   (or 'env-keys: none')
//   workspace: role-ask <case> <rel>        (the tree around the project changed since its role was answered: never,
//                                           above, rejoin, parent-gone or between - workspace.js roleAsk, whose
//                                           options `workspace.js role --when update` prints; a project install only)
//   unattended: on                          (only with ALFRED_CODE_UNATTENDED=1)
//
// Exit codes are stamp-compare's, passed through so the caller's branching is unchanged:
// 0 = compare done, 2 = no stamp, 3 = compare unreachable. A usage error is 1.
//
// `--offers` prints the place question's fact line and the name question's alone (no --snapshot, no compare): init's and
// configure's `--instructions-at` / `--instructions-file` asks, a project install only:
//   instructions: none | <claude|root|split> <file> ...   (the AGENTS.md / CLAUDE.md files at the root and in .claude/)
//   instructions-file: ...                  (the full read's line above)
//
// `--asks` prints the per-project ask lines alone (docs-move, instructions-file, instructions-both, workspace join - no
// --snapshot, no compare): the workspace cascade's plan, one call per project.
//
// `--log <installer-log>` is a SEPARATE post-install mode (no --snapshot needed): it reads the
// installer's own log - the command already captures it via the fixed `tee "$TMP/install.log"`
// form - and prints the RESTART/'!!' facts the update close-out used to judge from a raw grep
// dump in the model, one of two report rows the update.md BLOCKER measured missing 1-in-4/1-in-5:
//
//   restart: yes|no                         (a registration or plugin this run changed, a session on
//                                           another release of the stack's plugins, --hooks <n> above 0
//                                           unless those hooks are already live, or a moved docs root)
//   warn: <line>                            (one per '!!' fail-soft line; none printed if none)
//   renamed: <n> (<kind>=<n> ...) | none     (the installer's `renamed: <kind> <old> -> <new>` lines)
//   pruned: <n> (<kind>=<n> ...) - <kind> <name>, ...; ... | none   (its `<kind> pruned (...)` lines, by name)
//
// `--respell [--apply] [--root <install root>]` is update step 6's route for the old stack names the installer only
// NAMED in the project's own AGENTS.md / CLAUDE.md (its `!! <file> is yours and names <n> old stack name(s)` line).
// Run from the snapshot (or the one `--snapshot` names), it reads that snapshot's `renamed` map and its `renamedTopics`,
// and prints the edit as a plan, one block per line:
//
//   respell: <file>:<line>  <old> -> <new>[, <old> -> <new>]
//   - <the line as it reads>
//   + <the line re-spelled>
//   respell: <n> line(s) in <m> file(s) | respell: none
//
// `--apply` writes exactly those lines (one `respelled: <file> - <n> line(s)` each; a line edited since reads
// `not applied`). Nothing else in the file is touched (audit 2026-10-11, session b3f8193f: a hand `sed -i` splice).
//
// `--inventory <installed.json>` is configure step 1's table, rendered from the installer's own read-back (its
// `--plan-out` file) so the step's first block has one fixed shape and a closing line the plugin's layer-table gate
// proves the paste by (audit 2026-10-11, session a9e06780: the inventory stayed in a collapsed tool result and the
// step-1 ask said 'Installed set is shown above'):
//
//   | category | count | items |
//   |---|---|---|
//   | rules | <n> | <name>, ... |        (rules, agents, skills, hooks, plugins - always these five, in order)
//   total: <n> installed[, <n> switched off][, <n> plugin(s) parked]
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import jsonFile from './install/json-file.js';
import * as rt from './install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { isCore, rowOn, marketKey, stampFile as stampIn } from './install/brand.mts';

const require = createRequire(import.meta.url);
const { parseJson } = jsonFile;

interface HookGroup { hooks?: { command?: string; args?: string[] }[] }
interface Settings
{
    env?: Record<string, string>;
    permissions?: { deny?: string[] };
    hooks?: Record<string, HookGroup[]>;
}
interface Detect
{
    file_exists?: string;
    settings_env_key?: string;
    settings_env_value?: { key: string; equals: unknown };
    settings_env_all?: { keys?: string[]; equals: unknown };
    settings_hook_wired?: string;
}
interface Migration
{
    id?: string;
    detect?: Detect;
    why?: string;
    then?: string;
    remove?: string[];
    unwire_settings_hook?: string;
    rename_settings_env?: { from: string; to: string };
    remove_settings_env?: { key: string };
    clear_settings_env?: { key: string; when_value: string; to: string };
    fold_settings_env?: { key: string; when_value: string; into: string; entry: string };
    off_settings_env?: { key: string; when_value?: string[]; to: string; with?: string[] };
}
interface Inventory { [category: string]: unknown }
interface PluginRow { name: string; marketplace: string; version: string; scope: string; enabled: boolean }
interface Always { [kind: string]: string[] | undefined }
interface LibraryCopies { skills: string[]; agents: string[] }
interface Picked { skill: Set<string>; agent: Set<string> }
interface NewRow
{
    category: string;
    name: string;
    verdict: string;
    entry: string | null;
    recommend?: string;
    enables?: string[];
    copies?: string[];
    from?: string;
    oldOnDisk?: boolean;
    wasOff?: boolean;
}
interface ClassifyInput
{
    added: AddedItem[];
    noneBefore?: boolean;
    plugins?: string[] | null;
    parked?: string[];
    deny?: string[];
    hooksOff?: string;
    routes?: Routes | null | undefined;
    always?: Always | undefined;
    hasHooks?: boolean;
    copied?: LibraryCopies | null;
    picked?: Picked | null;
}
interface DeriveStateModule
{
    classifyNew(input: ClassifyInput): NewRow[];
    splitPick(entry: string): { name: string; home: string | null };
    stackSeat(spec: string): string | undefined;
}
interface PluginsModule
{
    parsePluginList(json: string | null, projectRoot: string, opts: { marketplace?: string; byMarketplace?: boolean; everyScope?: boolean }): PluginRow[];
    committedRoutesAt(input: { env: NodeJS.ProcessEnv; claudeDir: string; scope: string; ledgerEnv: unknown }): Routes;
    ledgerEnvOf(stampFile: string): unknown;
}
interface WorkspaceModule
{
    prepare(input: { projectRoot: string; env: NodeJS.ProcessEnv; args: { action: string; parentPlan: string | undefined }; sourceDir: string }): { on?: boolean; parentLines?: string[] | null; ignores?: { category: string; name: string }[] } | null;
    instructionsBothLine(state: string): string | null;
    instructionsBothState(input: { projectRoot: string; env: NodeJS.ProcessEnv; configDir: string; accountFile: string }): string;
    accountPaths(env: NodeJS.ProcessEnv): { configDir: string; accountFile: string };
    roleAsk(projectRoot: string, opts: { env: NodeJS.ProcessEnv; when: string }): { case: string; rel: string } | null;
}
interface NewItemInput { root: string; claudeDir: string; snapshot: string; settings: Settings | null | undefined; stampFile: string; compareLines: string[]; routes: Routes | null | undefined }
interface StampModule
{
    readLedger(file: string): { env?: Record<string, Record<string, string> | undefined> } | null;
    readStampScope(file: string): string | null;
    legacyUnstamped(root: string): boolean;
    readInstructionsAnswer(file: string): string | undefined;
    readSeatsRoute(file: string): string | null;
    readHooksRoute(file: string | null): string | null;
    readPicked(file: string): { skills: string[]; agents: string[] } | null;
}
interface DocsMovePlan
{
    state: string;
    handSet?: boolean;
    from: string;
    moves: string[];
    tracked: string[];
    untracked: string[];
    left: string[];
    why: string;
    keys: string[];
}
interface DocsModule
{
    docsMovePlan(input: { projectRoot: string; shared: unknown; personal: unknown; broken: unknown; scope: string; stamped: boolean; to: string; ledgered: string[] }): DocsMovePlan;
    docsMoveViews(input: { claudeDir: string }): { shared: unknown; personal: unknown; broken: unknown };
    completedKeys(docsBase: string, section: string, renames: unknown): string[];
    KEY_RENAMES: unknown;
}
interface RespellRow { file: string; line: number; before: string; after: string; names: [string, string][] }
interface SelectionModule
{
    respellOwnPlan(input: { projectRoot: string; renamed: Renamed; keys: string[]; keyFiles: string[] }): RespellRow[];
    foreignRefFiles(projectRoot: string, docsBase: string): string[];
    respellOwnApply(input: { projectRoot: string; plan: RespellRow[] }): { file: string; lines: number; stale: number[] }[];
}
interface LayoutModule
{
    variablesOf(root: string, opts: { env: Record<string, string>; layers: string; dataRoot: string }): { values: Record<string, string> };
}
interface CopyModule
{
    ruleAt(projectRoot: string, name: string): string;
    resolveDocsRoot(projectRoot: string): string;
}
interface ChangedItems { skills: Set<string>; agents: Set<string>; rules: Set<string>; hooks: Set<string>; template: boolean }
interface Routes { hooks?: unknown }
interface ChangedHereInput { claudeDir: string; stampFile: string; settings: Settings | null | undefined; routes: Routes | null | undefined }
type ItemCategory = 'skill' | 'agent' | 'rule' | 'hook';
type RenamedCategory = 'skill' | 'agent' | 'rule';
type Renamed = Record<string, Record<string, string> | undefined>;
interface AddedItem { category: ItemCategory; name: string; from?: string; oldOnDisk?: boolean }

function arg(name: string): string | undefined;
function arg<F extends string | null>(name: string, fallback: F): string | F;
function arg(name: string, fallback?: string | null): string | null | undefined
{
    const i = process.argv.indexOf(name);
    return i >= 0 ? process.argv[i + 1] : fallback;
}

function readJson<T>(file: string): T | null
{
    try { return parseJson(fs.readFileSync(file, 'utf8')); }
    catch { return null; }
}

// One migration entry's `detect` against the install root. Unknown kinds never fire - a
// catalog written by a newer release must not make an older preflight claim a detection.
const isEnvDetect = (entry: Migration | undefined): boolean => Object.keys((entry && entry.detect) || {}).some((k) => k.startsWith('settings_env_'));

function detects(entry: Migration | undefined, root: string, settings: Settings | null | undefined): boolean
{
    const d = (entry && entry.detect) || {};
    if (d.file_exists) return fs.existsSync(path.resolve(root, d.file_exists));
    if (d.settings_env_key) return !!(settings && settings.env && Object.prototype.hasOwnProperty.call(settings.env, d.settings_env_key));
    if (d.settings_env_value) return !!(settings && settings.env && String(settings.env[d.settings_env_value.key]) === String(d.settings_env_value.equals));
    if (d.settings_env_all)
    {
        const keys = d.settings_env_all.keys || [];
        const env = settings && settings.env;
        return !!(env && keys.length
            && keys.every((k) => Object.prototype.hasOwnProperty.call(env, k) && String(env[k]) === String(d.settings_env_all?.equals)));
    }
    if (d.settings_hook_wired)
    {
        const [file = '', matcher] = String(d.settings_hook_wired).split('::');
        const hooks = (settings && settings.hooks) || {};
        for (const [event, groups] of Object.entries(hooks))
        {
            if (matcher && event !== matcher) continue;
            for (const g of Array.isArray(groups) ? groups : [])
                for (const h of (g && g.hooks) || [])
                    if ([(h && h.command) || '', ...(h && Array.isArray(h.args) ? h.args : [])].join(' ').includes(file)) return true;
        }
        return false;
    }
    return false;
}

function detectKind(entry: Migration): string
{
    return Object.keys((entry && entry.detect) || {})[0] || 'unknown';
}

// The actionable fields of ONE fired entry, as `label, value` pairs. Only what the caller acts
// on: the reason it names in the report, the follow-up it prints, and the edits it applies.
function migrationFields(e: Migration): [string, string][]
{
    const out: [string, string][] = [];
    if (e.why) out.push(['why', e.why]);
    if (e.then) out.push(['then', e.then]);
    if (Array.isArray(e.remove) && e.remove.length) out.push(['remove', e.remove.join(', ')]);
    if (e.unwire_settings_hook) out.push(['unwire', e.unwire_settings_hook]);
    if (e.rename_settings_env) out.push(['env-rename', `${e.rename_settings_env.from} -> ${e.rename_settings_env.to}`]);
    if (e.remove_settings_env) out.push(['env-remove', e.remove_settings_env.key]);
    if (e.clear_settings_env) out.push(['env-reset', `${e.clear_settings_env.key}: ${e.clear_settings_env.when_value} -> ${e.clear_settings_env.to}`]);
    if (e.fold_settings_env) out.push(['env-fold', `${e.fold_settings_env.key}: ${e.fold_settings_env.when_value} -> ${e.fold_settings_env.into} += ${e.fold_settings_env.entry} (any other value goes)`]);
    if (e.off_settings_env) out.push(['env-off', `${e.off_settings_env.key}: ${[...(e.off_settings_env.when_value || []), 'absent'].join(' | ')} -> ${e.off_settings_env.to} (with ${(e.off_settings_env.with || []).join(', ')} at ${e.off_settings_env.to})`]);
    return out;
}

// The compare's stack-owned paths, bucketed by the install class they land in. The update
// close names what the release actually refreshed from THIS, not from the installer's log
// tail (which counts everything it copied - it re-copies every file on every run).
function changedItems(compareLines: string[]): ChangedItems
{
    const seen: ChangedItems = { skills: new Set(), agents: new Set(), rules: new Set(), hooks: new Set(), template: false };
    for (const line of compareLines)
    {
        const m = /^(modified|added|removed|renamed)\t([^\t]+)/.exec(line);
        if (!m) continue;
        const p = m[2] ?? '';
        // Distinct ITEMS, not files: a skill is its folder, so SKILL.md plus its references count once
        // (measured: skills=108 reported against 78 shipped).
        const item = /^stack\/(skills|agents|rules|hooks)\/([^/]+)/.exec(p);
        if (item) seen[item[1] as 'skills' | 'agents' | 'rules' | 'hooks'].add(item[2] ?? '');
        else if (/^stack\/(?:AGENTS|CLAUDE)\.template\.md$/.test(p)) seen.template = true;
    }
    return seen;
}

function changedClasses(compareLines: string[])
{
    const seen = changedItems(compareLines);
    return { skills: seen.skills.size, agents: seen.agents.size, rules: seen.rules.size, hooks: seen.hooks.size, template: seen.template };
}

// The release delta narrowed to what THIS install carries (audit 2026-10-11, session 5b9ce9c5: the close named
// 'changed: skills=10 agents=44' as this install's refresh while the installer copied 9 of the 10 skills and the
// install enabled 21 seats). A skill or rule counts when its copy is on disk; a seat when its copy is, or when it rides
// the core and no deny names it; a hook file when its copy is, or when the plugin route carries it and
// ALFRED_CODE_HOOKS_OFF does not name it. The capture suggestion keys on this half.
// A compare the API cut at its file cap lists only part of the release (stamp-compare.js prints the `TRUNCATED` line),
// so a count taken from it could read 0 for items past the cap. The line says it was not counted instead.
const TRUNCATED_LINE_RE = /^TRUNCATED\b/;
const NOT_COUNTED_LINE = 'changed-here: not counted (the compare stops at 300 files)';
function changedHere(compareLines: string[], { claudeDir, stampFile, settings, routes }: ChangedHereInput): string
{
    if (compareLines.some((line) => TRUNCATED_LINE_RE.test(line))) return NOT_COUNTED_LINE;
    const seen = changedItems(compareLines);
    const s: Settings = settings && typeof settings === 'object' ? settings : {};
    const env: Record<string, string> = s.env && typeof s.env === 'object' ? s.env : {};
    const { stackSeat } = require('./derive-state.js') as DeriveStateModule;
    const denied = new Set((s.permissions && Array.isArray(s.permissions.deny) ? s.permissions.deny : []).map(stackSeat).filter(Boolean));
    const stamp = require('./install/stamp.js') as StampModule;
    const seatsOnCore = [null, 'plugin'].includes(stamp.readSeatsRoute(stampFile));
    const hooksRoute = stamp.readHooksRoute(stampFile);
    const hooksOnPlugin = hooksRoute ? hooksRoute === 'plugin' : Boolean(routes && routes.hooks);
    const { hookDisabled } = require('../stack/hooks/hook-prelude.js') as typeof import('../stack/hooks/hook-prelude.js');
    const has = (...p: string[]) => fs.existsSync(path.join(claudeDir, ...p));
    const here = {
        skills: [...seen.skills].filter((n) => has('skills', n, 'SKILL.md')),
        agents: [...seen.agents].map((f) => f.replace(/\.md$/, '')).filter((n) => has('agents', n, `${n}.md`) || has('agents', `${n}.md`) || (seatsOnCore && !denied.has(n))),
        rules: [...seen.rules].filter((f) => has('rules', f) || fs.existsSync(path.join(path.dirname(claudeDir), '.alfred', 'stack', 'rules', f))),
        hooks: [...seen.hooks].filter((f) => has('hooks', f)
            || (hooksOnPlugin && /\.js$/.test(f) && !hookDisabled(f, { ALFRED_CODE_HOOKS_OFF: String(env.ALFRED_CODE_HOOKS_OFF || '') }))),
    };
    return `changed-here: skills=${here.skills.length} agents=${here.agents.length} rules=${here.rules.length} hooks=${here.hooks.length}`;
}

// Version-delta span, from the compare's own `version: <old> -> <new>` line - no second call,
// no re-derivation: the same string stamp-compare already printed. Major/minor moving is always
// multi-release; a patch-only move is multi-release past a single step.
function parseVersion(v: unknown): [number, number, number] | null
{
    const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(v || ''));
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function spansMultipleReleases(versionLine: string | undefined): boolean
{
    const m = /^version: (\S+) -> (\S+)$/.exec(versionLine || '');
    if (!m) return false;
    const a = parseVersion(m[1]);
    const b = parseVersion(m[2]);
    if (!a || !b) return false;
    if (a[0] !== b[0] || a[1] !== b[1]) return true;
    return (b[2] - a[2]) > 1;
}

// The items a release ADDED, from the compare's own lines: a skill is new when its SKILL.md is, a
// seat, rule or hook when its one file is. A file added inside an existing skill is no new item.
const ITEM_PATHS: [ItemCategory, RegExp][] = [
    ['skill', /^stack\/skills\/([^/]+)\/SKILL\.md$/],
    ['agent', /^stack\/agents\/([^/]+)\.md$/],
    ['rule', /^stack\/rules\/([^/]+)\.md$/],
    ['hook', /^stack\/hooks\/([^/]+)\.(js|mts)$/],
];
// A rename (`renamed\t<new>\t<- <old>`) keeps its old name as `from`, and whether the old COPY is
// on disk - that is what decides that the update carries it rather than offering it.
const OLD_COPY: Record<ItemCategory, (d: string, n: string) => string> = { skill: (d, n) => path.join(d, 'skills', n, 'SKILL.md'), agent: (d, n) => [path.join(d, 'agents', n, `${n}.md`), path.join(d, 'agents', `${n}.md`)].find((f) => fs.existsSync(f)) || path.join(d, 'agents', `${n}.md`),
    rule: (d, n) => (require('./install/copy.js') as CopyModule).ruleAt(path.dirname(d), n), hook: (d, n) => path.join(d, 'hooks', `${n}.js`) };
// A name the snapshot's `renamed` map (meta/stack-manifest.json) carries is the same item continuing
// even when the compare saw only an add - git reports a rewritten folder as added plus removed.
const RENAMED_KIND: Record<RenamedCategory, string> = { skill: 'skills', agent: 'agents', rule: 'rules' };
const ITEM_FILE: Record<RenamedCategory, (n: string) => string> = { skill: (n) => `stack/skills/${n}/SKILL.md`, agent: (n) => `stack/agents/${n}.md`, rule: (n) => `stack/rules/${n}.md` };
function addedItems(compareLines: string[], claudeDir: string, renamed: Renamed = {}): AddedItem[]
{
    // audit 2026-10-11, session b3f8193f: the compare API caps at 300 files (`TRUNCATED`), so the renames past the cap
    // never reached the ask - it named 26 renamed skill copies and the installer pruned 34. The snapshot's `renamed` map
    // is the installer's own source of truth, so every old name whose copy is on disk is a rename row whatever the
    // compare listed; the compare still decides the content delta.
    const fromMap = (Object.entries(RENAMED_KIND) as [RenamedCategory, string][]).flatMap(([category, kind]) => Object.entries(renamed[kind] || {})
        .filter(([from]) => fs.existsSync(OLD_COPY[category](claudeDir, from)))
        .map(([from, to]) => `renamed\t${ITEM_FILE[category](to)}\t<- ${ITEM_FILE[category](from)}`));
    compareLines = [...compareLines, ...fromMap];
    const out: AddedItem[] = [];
    for (const line of compareLines)
    {
        const m = /^(added|renamed)\t([^\t]+)(?:\t<- (.+))?$/.exec(line);
        if (!m) continue;
        for (const [category, re] of ITEM_PATHS)
        {
            const hit = re.exec(m[2] ?? '');
            if (!hit || out.some((o) => o.category === category && o.name === hit[1])) continue;
            const item: AddedItem = { category, name: hit[1] ?? '' };
            const old = m[3] ? re.exec(m[3]) : null;
            const mapped = Object.entries(renamed[RENAMED_KIND[category as RenamedCategory]] || {}).find(([, to]) => to === hit[1]);
            const from = old && old[1] !== hit[1] ? old[1] : mapped && mapped[0];
            if (from) { item.from = from; item.oldOnDisk = fs.existsSync(OLD_COPY[category](claudeDir, from)); }
            out.push(item);
        }
    }
    return out;
}

// The library items this project already holds as copies - a new rule whose closure pulls only
// these costs nothing to take.
function libraryCopies(claudeDir: string)
{
    const list = (dir: string, keep: (name: string) => boolean): string[] => { try { return fs.readdirSync(dir).filter(keep); } catch { return []; } };
    return {
        skills: list(path.join(claudeDir, 'skills'), (d) => fs.existsSync(path.join(claudeDir, 'skills', d, 'SKILL.md'))),
        agents: list(path.join(claudeDir, 'agents'), (f) => f.endsWith('.md') || fs.existsSync(path.join(claudeDir, 'agents', f, `${f}.md`))).map((f) => f.replace(/\.md$/, '')),
    };
}

// The stack's rows of `claude plugin list --json`, or null when it cannot be read - a verdict on a
// listing nobody read would offer items the project already carries. `--listing <file>` stands in
// for the CLI (tests, or a listing the caller already captured). With no `--marketplace` the key is
// the one the installed core lives under - a 1.x install keeps its old key.
function readListing(root: string, marketplace: string | undefined)
{
    const { parsePluginList } = require('./install/plugins.js') as PluginsModule;
    const file = arg('--listing');
    let text: string | null = null;
    if (file) { try { text = fs.readFileSync(file, 'utf8'); } catch { text = null; } }
    else
    {
        const r = rt.spawnCommand('claude', ['plugin', 'list', '--json'], { cwd: root, encoding: 'utf8', timeout: 60000 });
        text = r.status === 0 ? String(r.stdout || '') : null;
    }
    try { JSON.parse(String(text)); } catch { return null; }
    // THIS project's rows and the account's, as the seed reads them: the listing also prints other
    // projects' project-scope rows, which may carry the other key.
    const ours = parsePluginList(text, root, { byMarketplace: true });
    return parsePluginList(text, root, { marketplace: marketplace || marketKey({ listing: ours }) });
}

// M8 (Task 22 fix round 1): the stamp's picks by kind, bare names - null when it records none, so a
// renamed item is never judged declined on a stamp that could not say.
function pickedByKind(stampFile: string, splitPick: (entry: string) => { name: string })
{
    const picks = (require('./install/stamp.js') as StampModule).readPicked(stampFile);
    const names = (list: string[]) => new Set(list.map((e) => splitPick(e).name));
    return picks && { skill: names(picks.skills), agent: names(picks.agents) };
}

// R063 (burn-down 2026-11-04): the lines a linked child inherits - its parent's read-back (`--parent-plan`, else the
// installer's own read of the parent) minus this child's ignore lines - or none when it is no linked child or the read
// failed. An offer among them arrives whatever the answer, so its 'no' must be a --drop.
function parentHeld(root: string, snapshot: string): Set<string>
{
    let w = null;
    try
    {
        w = (require('./install/workspace.js') as WorkspaceModule).prepare({ projectRoot: root, env: process.env,
            args: { action: 'update', parentPlan: arg('--parent-plan') || undefined }, sourceDir: snapshot });
    }
    catch { return new Set(); }
    if (!w || !w.on || !w.parentLines) return new Set();
    const ignored = new Set((w.ignores || []).map((i) => `${i.category} ${i.name}`));
    return new Set(w.parentLines.filter((l) => !ignored.has(l)));
}

function newItemLines({ root, claudeDir, snapshot, settings, stampFile, compareLines, routes }: NewItemInput): string[]
{
    const { classifyNew, splitPick } = require('./derive-state.js') as DeriveStateModule;
    // Only what this release actually ships, BEFORE the listing is read: a path that names no item
    // (an engine, a README) must not cost a `claude plugin list` call.
    const found = addedItems(compareLines, claudeDir, (readJson<{ renamed?: Renamed }>(path.join(snapshot, 'meta', 'stack-manifest.json')) || {}).renamed || {});
    const shipped = new Set(classifyNew({ added: found, routes: {} }).map((r) => `${r.category} ${r.name}`));
    const added = found.filter((a) => shipped.has(`${a.category} ${a.name}`));
    if (!added.length) return ['new: none'];
    const listing = readListing(root, arg('--marketplace'));
    const s = settings && typeof settings === 'object' ? settings : {};
    const env = s.env && typeof s.env === 'object' ? s.env : {};
    const hooksDir = path.join(claudeDir, 'hooks');
    let hasHooks = false;
    try { hasHooks = fs.readdirSync(hooksDir).some((f) => /^(guard-|docs-session|memory-session|instrument-).*\.js$/.test(f)); } catch { hasHooks = false; }
    // The walk's None held across a release: every hook the LAST release shipped is switched off.
    const { hookDisabled } = require('../stack/hooks/hook-prelude.js') as typeof import('../stack/hooks/hook-prelude.js');
    const hooksOff = String(env.ALFRED_CODE_HOOKS_OFF || '');
    let shippedBefore: string[] = [];
    try { shippedBefore = ((/^shipped-hooks: (.*)$/m.exec(fs.readFileSync(stampFile, 'utf8')) || [])[1] || '').split(',').filter(Boolean); } catch { shippedBefore = []; }
    // The installer holds None only while the core that carries the hooks is enabled (it enables the
    // core regardless, and writes no hook none without it) - so the verdict holds it only then too.
    // Listed is enabled for the core: it is locked on, and the listing's flag can read false while
    // it runs (brand.mts rowOn, docs/plugin-cli-evidence.md S22).
    const coreOn = Boolean(listing && listing.some((r) => isCore(r.name) && rowOn(r)));
    const noneBefore = coreOn && shippedBefore.length > 0 && shippedBefore.every((h) => hookDisabled(h, { ALFRED_CODE_HOOKS_OFF: hooksOff }));
    const rows = classifyNew({
        added, noneBefore,
        plugins: listing && listing.filter(rowOn).map((r) => r.name),
        parked: listing ? listing.filter((r) => !rowOn(r)).map((r) => r.name) : [],
        deny: s.permissions && Array.isArray(s.permissions.deny) ? s.permissions.deny : [],
        hooksOff,
        routes,
        // The snapshot's always set; a snapshot without one leaves the derivation its own source's.
        always: ((readJson<{ always?: Always }>(path.join(snapshot, 'meta', 'recommendations.json')) || {}).always) || undefined,
        hasHooks,
        copied: libraryCopies(claudeDir),
        picked: pickedByKind(stampFile, splitPick),
    });
    if (!rows.length) return ['new: none'];
    const held = rows.some((r) => r.verdict === 'offer') ? parentHeld(root, snapshot) : new Set();
    const isHeld = (r: NewRow): boolean => r.verdict === 'offer' && held.has(`${r.category} ${r.name}`);
    // A parent-held offer arrives from the parent either way, so it is marked take: an unattended run's 'Take the
    // recommended' keeps it, and only a person's no ignores it here.
    return rows.map((r) => [
        `new: ${r.category} ${r.name}`, r.verdict, r.entry || '-',
        ...(isHeld(r) ? ['take'] : r.recommend ? [r.recommend] : []),
        ...(r.enables && r.enables.length ? [`enables=${r.enables.join(',')}`] : []),
        ...(r.copies && r.copies.length ? [`copies=${r.copies.map((c) => c.split(' ')[1]).join(',')}`] : []),
        ...(r.from ? [`from=${r.from}`] : []),
        ...(r.oldOnDisk ? ['old-on-disk'] : []),
        ...(r.wasOff ? ['was-off'] : []),
        ...(isHeld(r) ? ['parent-held'] : []),
    ].join('\t'));
}

// The policy-rev second VALIDATE trigger - was two greps the caller ran by hand and then
// re-confirmed 3 extra times in one audited run (~275k tokens): one printed row instead.
function policyRevLine(root: string, snapshot: string): string
{
    // The awareness doc first (the user's ruling of 2026-10-16); the rules it replaced are read too - the pre-2.1.6 name
    // among them - until the update this preflight precedes has moved them. The snapshot is the one this script runs
    // from, so its policy is always the merged skill's agents reference.
    let docs = '.alfred/docs';
    try { docs = (require('./install/copy.js') as CopyModule).resolveDocsRoot(root).replace(/[\\/]+$/, ''); } catch { /* the default root */ }
    const installedFile = [path.resolve(root, docs, 'awareness', 'AGENTS-AWARENESS.md'),
        ...['alfred-agent-awareness.md', 'baseline-project-agent-capabilities.md'].map((n) => path.join(root, '.claude', 'rules', n))]
        .find((f) => fs.existsSync(f)) || path.join(root, '.claude', 'rules', 'alfred-agent-awareness.md');
    const snapshotFile = path.join(snapshot, 'stack', 'skills', 'capture-awareness', 'references', 'agents.md');
    const readRev = (f: string) => { try { return (fs.readFileSync(f, 'utf8').match(/policy-rev: ([0-9a-f]+)/) || [])[1]; } catch { return undefined; } };
    if (!fs.existsSync(installedFile)) return 'policy-rev: none';
    const installed = readRev(installedFile);
    const snap = readRev(snapshotFile);
    if (installed && snap && installed === snap) return 'policy-rev: current';
    return `policy-rev: stale installed=${installed || 'none'} snapshot=${snap || 'none'}`;
}

// `--log` postcheck mode: the RESTART/'!!' facts read from the installer's own log, after it
// runs - no --snapshot needed, so this never re-hits the compare API.
//
// A session holds what it loaded at its start, so a restart is owed only for what this run CHANGED under it (audit
// 2026-10-10, session 229e2715). The summary's `mcps=<n>` is the selection's size, printed on every run, so it said
// restart on every update; a line that changed a registration or a plugin is the signal - a retired server's
// registration the update removed included. `--running <version>` names the release the session loaded (the RESOLVED line's
// `running=`; `?` or empty is no check - a shell `${CLAUDE_PLUGIN_ROOT}` reads '' there, 2026-11-10); a plugin root still
// reads its plugin.json. Another release than this
// snapshot's means its hooks, commands and server plugins are all older, and the same release means the hooks a
// plugin-route stamp names are already live, so step 2's `--hooks` delta owes nothing.
const SESSION_CHANGED = [
    /(?:^|\s)mcp \[(?:project|local|user)\]: /m, // a copy-route registration
    /(?:^|\s)mcp (?:repaired|pruned|removed): /m,
    /(?:^|\s)mcp refreshed \[/m,
    /(?:^|\s)plugin (?:install|enable|enabled|disabled|uninstalled|moved) \[/m,
    /(?:^|\s)plugin pruned \(/m,
    /(?:^|\s)renamed: plugin /m,
    /(?:^|\s)plugin [A-Za-z0-9_.-]+: (?:\S+ -> \S+$|.*\(installed this run\))/m,
];

// The installer's own rename and prune lines, counted and named (audit 2026-10-11, session b3f8193f: the close said
// 'Renamed: 35 skills' and 'the 26 old skill copies' from memory while the log held 34 of each - and neither the
// step-7 grep nor this mode carried a prune line). One `renamed:` and one `pruned:` row, pasted verbatim.
const RENAMED_LINE = /(?:^|\s)renamed: (skill|agent|rule|hook|mcp|plugin) (\S+) -> (\S+)/;
const PRUNED_LINE = /(?:^|\s)(skill|agent|rule|hook|mcp|plugin) pruned(?: \([^)]*\))?(?: \[[a-z]+\])?: (\S+)/;
function tallyLine(label: string, text: string, re: RegExp, named: boolean): string
{
    const byKind = new Map();
    for (const line of text.split('\n'))
    {
        const m = re.exec(line);
        if (!m) continue;
        const names = byKind.get(m[1]) || new Set();
        names.add(m[2]);
        byKind.set(m[1], names);
    }
    const total = [...byKind.values()].reduce((n, s) => n + s.size, 0);
    if (!total) return `${label}: none`;
    const kinds = [...byKind].map(([kind, names]) => `${kind}=${names.size}`).join(' ');
    return named ? `${label}: ${total} (${kinds}) - ${[...byKind].map(([kind, names]) => `${kind} ${[...names].join(', ')}`).join('; ')}` : `${label}: ${total} (${kinds})`;
}

function runLogMode(logFile: string): void
{
    const hooks = Number(arg('--hooks', '0')) || 0;
    let text = '';
    try { text = fs.readFileSync(logFile, 'utf8'); } catch { text = ''; }
    const warnLines = text.split('\n').filter(l => l.includes('!!'));
    for (const l of warnLines) console.log(`warn: ${l.trim()}`);
    console.log(tallyLine('renamed', text, RENAMED_LINE, false));
    console.log(tallyLine('pruned', text, PRUNED_LINE, true));
    const changed = SESSION_CHANGED.some((re) => re.test(text));
    const { versionTag } = require('./install/source.mts') as typeof import('./install/source.mts');
    const given = String(arg('--running') || '').trim();
    const running = !given || given === '?' ? '' : /^v?\d+\.\d+\.\d+/.test(given) ? `v${given.replace(/^v/, '')}` : versionTag(given);
    const snapshot = versionTag(path.join(import.meta.dirname, '..'));
    const otherRelease = Boolean(running && snapshot && running !== snapshot);
    const root = arg('--root', '.');
    const stamp = arg('--stamp', stampIn(path.join(root, '.claude')).read || stampIn(root).read);
    const hooksLive = Boolean(running) && running === snapshot && (require('./install/stamp.js') as StampModule).readHooksRoute(stamp) === 'plugin';
    // A moved docs root: the session's loaded alfred-docs-root rule still names the old one. A folder carried into
    // .alfred (fixed-root.mts): the session's hooks still write under it.
    const docsMoved = /docs root: moved /.test(text) || /^==> +data root: moved /m.test(text);
    console.log(`restart: ${(changed || otherRelease || (hooks > 0 && !hooksLive) || docsMoved) ? 'yes' : 'no'}`);
}

// The docs-move ask (docs.docsMovePlan `handSet`, the user's answer of 2026-10-20): only a hand-set root holding the
// stack's docs is offered - every other leftover root moves unasked, and a clash is the installer's to name.
// The data root this run reads, through the one reader: `.alfred`, or an older install's folder until the update moves it.
// The docs-move ask plans against that folder, where the docs sit now, and names `.alfred/docs`, where the run lands them.
const dataRootNow = (root: string, stampFile?: string) => (require('../stack/mcp/data-root.js') as typeof import('../stack/mcp/data-root.js')).dataRootOf({ projectDir: path.resolve(root), stampFile }).root;

function docsMoveLine({ root, claudeDir, stampFile }: { root: string; claudeDir: string; stampFile: string }): string
{
    const docs = require('./install/docs.js') as DocsModule;
    const stampLib = require('./install/stamp.js') as StampModule;
    const ledger = stampLib.readLedger(stampFile);
    const ledgered = Object.values((ledger && ledger.env) || {}).map((m) => m && m.ALFRED_CODE_DOCS_PATH).filter((v): v is string => Boolean(v));
    const p = docs.docsMovePlan({
        projectRoot: path.resolve(root), ...docs.docsMoveViews({ claudeDir }), scope: stampLib.readStampScope(stampFile) === 'local' ? 'local' : 'project',
        stamped: fs.existsSync(stampFile) || stampLib.legacyUnstamped(root), to: `${dataRootNow(root, stampFile)}/docs`, ledgered,
    });
    if (p.state === 'move' && p.handSet)
        return `docs-move: offer ${p.from} -> ${(require('../stack/mcp/data-root.js') as typeof import('../stack/mcp/data-root.js')).DATA_ROOT_DEFAULT}/docs\tmoves=${p.moves.join(',')}\tstack=${p.tracked.length + p.untracked.length}\town=${p.left.length ? p.left.join(',') : 'none'}`;
    if (p.state === 'move') return 'docs-move: none (the stack\'s own root - it moves unasked)';
    if (p.state === 'clash') return `docs-move: none (${p.why} - the update names the clash)`;
    return `docs-move: none (${p.state === 'none' && !p.keys.length ? 'no leftover ALFRED_CODE_DOCS_PATH' : p.why})`;
}

function runRespellMode(): void
{
    const root = path.resolve(arg('--root', '.'));
    const snapshot = path.resolve(arg('--snapshot', path.join(import.meta.dirname, '..')));
    // loadManifest's shape: the top-level renamedTopics rides as renamed.topics (spec 5.3), so a merged name's command
    // form shows its topic word in the plan the user approves
    const manifest = readJson<{ renamed?: Renamed; renamedTopics?: Record<string, string> }>(path.join(snapshot, 'meta', 'stack-manifest.json')) || {};
    const renamed: Renamed = { ...(manifest.renamed || {}), topics: { ...(manifest.renamedTopics || {}) } };
    const selection = require('./install/selection.js') as SelectionModule;
    const docs = require('./install/docs.js') as DocsModule;
    // The section keys this release renamed, each only once its doc sits at the new home alone (the update's own gate)
    const claudeDir = path.join(root, '.claude');
    const docsBase = path.resolve(root, dataRootNow(root), 'docs');
    const keys = docs.completedKeys(docsBase, 'awareness', docs.KEY_RENAMES);
    const plan = selection.respellOwnPlan({ projectRoot: root, renamed, keys, keyFiles: selection.foreignRefFiles(root, docsBase) });
    if (!plan.length) { console.log('respell: none'); return; }
    for (const row of plan)
    {
        console.log(`respell: ${row.file}:${row.line}  ${row.names.map(([o, n]) => `${o} -> ${n}`).join(', ')}`);
        console.log(`- ${row.before.replace(/\r$/, '')}`);
        console.log(`+ ${row.after.replace(/\r$/, '')}`);
    }
    console.log(`respell: ${plan.length} line(s) in ${new Set(plan.map((r) => r.file)).size} file(s)`);
    if (!process.argv.includes('--apply')) return;
    for (const done of selection.respellOwnApply({ projectRoot: root, plan }))
        console.log(`respelled: ${done.file} - ${done.lines} line(s)${done.stale.length ? ` (line ${done.stale.join(', ')} not applied - edited since)` : ''}`);
}

function runInventoryMode(file: string): void
{
    const inv = readJson<Inventory | unknown[]>(file);
    if (!inv || typeof inv !== 'object' || Array.isArray(inv)) { console.log(`inventory: ${file} could not be read - re-run the step-1 read-back`); process.exitCode = 1; return; }
    const list = (v: unknown): string[] => (Array.isArray(v) ? v : []).map((x) => (x && typeof x === 'object' ? `${x.name}${x.scope ? ` [${x.scope}]` : ''}` : String(x)));
    const rows: [string, string[]][] = ['rules', 'agents', 'skills', 'hooks', 'plugins'].map((c) => [c, list(inv[c])]);
    console.log('| category | count | items |');
    console.log('|---|---|---|');
    for (const [c, items] of rows) console.log(`| ${c} | ${items.length} | ${items.join(', ') || '-'} |`);
    const off = list(inv.left_out).length;
    const parked = list(inv.plugins_disabled).length;
    console.log(`total: ${rows.reduce((n, [, items]) => n + items.length, 0)} installed${off ? `, ${off} switched off` : ''}${parked ? `, ${parked} plugin(s) parked` : ''}`);
}

function main(): void
{
    const logFile = arg('--log');
    if (logFile) { runLogMode(logFile); return; }
    if (process.argv.includes('--respell')) { runRespellMode(); return; }
    const inventory = arg('--inventory');
    if (inventory) { runInventoryMode(inventory); return; }

    const snapshot = arg('--snapshot');
    const offerOnly = process.argv.includes('--offers');
    if (!snapshot && !offerOnly && !process.argv.includes('--asks'))
    {
        console.error('usage: update-preflight.js --snapshot <extracted-repo-dir> [--stamp <stamp-file>] [--root <install root>] [--settings <settings.json>] [--config-dir <account dir>] [--repo <owner/name>] [--fixture <compare.json>] [--listing <plugin-list.json>] [--marketplace <name>]\n       update-preflight.js --offers [--root <install root>] [--stamp <stamp-file>]\n       update-preflight.js --asks [--root <install root>] [--stamp <stamp-file>]\n       update-preflight.js --log <installer-log> [--hooks <n>] [--running <the session\'s version, or its plugin root>] [--root <install root>] [--stamp <stamp-file>]\n       update-preflight.js --respell [--apply] [--root <install root>] [--snapshot <dir>]\n       update-preflight.js --inventory <installed.json>');
        process.exit(1);
    }
    const root = arg('--root', '.');
    // Global mode passes the ACCOUNT dir as the root, which holds the stamp and settings.json itself.
    // An account dir set through CLAUDE_CONFIG_DIR can have any name - it is recognised by holding the
    // stamp itself and no `.claude/` of its own.
    const accountDir = /^\.claude(-.+)?$/.test(path.basename(path.resolve(root)))
        || (!fs.existsSync(path.join(root, '.claude')) && Boolean(stampIn(root).read));
    const claudeDir = accountDir ? path.resolve(root) : path.join(root, '.claude');
    const { readStampScope } = require('./install/stamp.js') as StampModule;
    const stampFile = arg('--stamp', stampIn(claudeDir).read || stampIn(claudeDir).write);
    // M4 (R54): the file this run WRITES is the before-state and what the migrations act on -
    // settings.local.json when the stamp says local (settings.js settingsTarget). The new-item
    // classification reads the off-state the way Claude Code lays the two files: env key by key with
    // the local file winning, deny combined (settings.js readBackSettings) - a local deny is off too.
    const settingsLib = require('./install/settings.js') as typeof import('./install/settings.js');
    const stampScope = readStampScope(stampFile);
    const settingsFile = arg('--settings', accountDir ? path.join(claudeDir, 'settings.json') : settingsLib.settingsTarget(claudeDir, stampScope === 'local' ? 'local' : 'project'));
    const layered = arg('--settings') || accountDir ? null : settingsLib.readBackSettings(claudeDir, 'local');
    // The workspace cascade's per-project asks (workspace.js plan), one child at a time - no compare, no network: the
    // release-added items are the root's one ask, which the children inherit.
    if (process.argv.includes('--asks'))
    {
        if (accountDir) return;
        const ws = require('./install/workspace.js') as WorkspaceModule;
        const seeds = require('./install/seeds.js') as typeof import('./install/seeds.js');
        console.log(docsMoveLine({ root, claudeDir, stampFile }));
        console.log(seeds.instructionsFileLine(path.resolve(root), (require('./install/stamp.js') as StampModule).readInstructionsAnswer(stampFile)));
        const both = ws.instructionsBothLine(ws.instructionsBothState({ projectRoot: path.resolve(root), env: process.env, ...ws.accountPaths(process.env) }));
        if (both) console.log(both);
        const ask = fs.existsSync(stampFile) ? ws.roleAsk(path.resolve(root), { env: process.env, when: 'update' }) : null;
        if (ask) console.log(`workspace: role-ask ${ask.case} ${ask.rel}`);
        return;
    }
    // init and configure read the instruction-file facts alone - no compare, no network.
    if (offerOnly)
    {
        if (!accountDir)
        {
            console.log((require('./install/seeds.js') as typeof import('./install/seeds.js')).instructionsLine(path.resolve(root)));
            console.log((require('./install/seeds.js') as typeof import('./install/seeds.js')).instructionsFileLine(path.resolve(root), (require('./install/stamp.js') as StampModule).readInstructionsAnswer(stampFile)));
        }
        return;
    }

    if (snapshot === undefined) return;
    const compareArgs = [path.join(snapshot, 'scripts', 'stamp-compare.js'), '--snapshot', snapshot, '--stamp', stampFile];
    for (const flag of ['--repo', '--fixture']) { const v = arg(flag); if (v) compareArgs.push(flag, v); }
    const res = spawnSync(process.execPath, compareArgs, { encoding: 'utf8' });
    const out = String(res.stdout || '').replace(/\n$/, '');
    if (out) console.log(out);
    if (res.stderr) process.stderr.write(res.stderr);

    const lines = out ? out.split('\n') : [];
    const c = changedClasses(lines);
    const settings = readJson<Settings>(settingsFile);
    // N6: the routes the installer will commit (plugins.js committedRoutesAt, C5) - a switch only
    // settings.local.json holds yields to settings.json below local scope. They sit in the project's
    // `.claude/`: the --settings file's own folder when one is named (a 1.x global install's is there).
    const settingsArg = arg('--settings');
    const routeDir = settingsArg ? path.dirname(path.resolve(settingsArg)) : accountDir ? path.resolve('.claude') : claudeDir;
    const pluginsLib = require('./install/plugins.js') as PluginsModule;
    // The stamp's ledger says which local route value the stack wrote (plugins.js, the skills key's read-back step 3);
    // it is read only where the stamp sits beside the folder the routes come from.
    const routes = pluginsLib.committedRoutesAt({
        env: process.env, claudeDir: routeDir, scope: stampScope === 'local' ? 'local' : 'project',
        ledgerEnv: path.resolve(routeDir) === path.resolve(claudeDir) ? pluginsLib.ledgerEnvOf(stampFile) : null,
    });
    console.log(`changed: skills=${c.skills} agents=${c.agents} rules=${c.rules} hooks=${c.hooks} template=${c.template ? 'yes' : 'no'}`);
    console.log(changedHere(lines, { claudeDir, stampFile, settings: layered || settings, routes }));
    console.log(`validate: ${spansMultipleReleases(lines.find(l => l.startsWith('version: '))) ? 'yes' : 'no'}`);
    console.log(policyRevLine(root, snapshot));

    const catalog = readJson<{ migrations?: Migration[] }>(path.join(snapshot, 'meta', 'migrations.json'));
    const entries = (catalog && catalog.migrations) || [];
    // R99: a project or user run migrates the STACK keys settings.local.json holds too (the writer's
    // overlay), so a migration fires on either file - on the local one for those keys alone.
    const localFile = path.join(claudeDir, 'settings.local.json');
    const localStack = settingsFile === localFile || arg('--settings') ? null
        : { env: Object.fromEntries(Object.entries((readJson<Settings>(localFile) || {}).env || {}).filter(([k]) => settingsLib.isStackKey(k))) };
    // Since 3.0.0 the stack's variables sit in <data root>/.variables (spec D5): an env detect on one of them reads the
    // project's own files through the hooks' loader too, so a key only .variables holds still fires its migration.
    const loaded = accountDir || arg('--settings') ? null
        : { env: (require('../stack/hooks/layout.js') as LayoutModule).variablesOf(path.resolve(root), { env: {}, layers: 'files', dataRoot: dataRootNow(root, stampFile) }).values };
    let fired = 0;
    for (const e of entries)
    {
        // A wiring or a deny may sit in either file since the local file is the stack's at every scope: a non-env detect
        // also reads the two laid together (settings.json alone first, so a wiring the local file's hooks shadow still fires).
        if (!detects(e, root, settings) && !(layered && !isEnvDetect(e) && detects(e, root, layered))
            && !(localStack && isEnvDetect(e) && detects(e, root, localStack))
            && !(loaded && isEnvDetect(e) && detects(e, root, loaded))) continue;
        fired += 1;
        console.log(`migration: ${e.id}\t${detectKind(e)}`);
        // Every field the caller ACTS on, for the entries that actually fired - so the catalog
        // itself never has to be opened. Reading 'that one entry by id' still pulled the file
        // into context (measured: 2,182 of a 5,180-char read was the maintainer `_comment`, 42%,
        // paid again on every update of every consuming project). An entry that did not fire
        // prints nothing, so the cost scales with what is true of THIS install.
        for (const [label, value] of migrationFields(e)) console.log(`  ${label}: ${value}`);
    }
    if (!fired) console.log('migrations: none detected');

    for (const l of newItemLines({ root, claudeDir, snapshot, settings: layered || settings, stampFile, compareLines: lines, routes })) console.log(l);

    if (!accountDir)
    {
        console.log(docsMoveLine({ root, claudeDir, stampFile }));
        console.log((require('./install/seeds.js') as typeof import('./install/seeds.js')).instructionsFileLine(path.resolve(root), (require('./install/stamp.js') as StampModule).readInstructionsAnswer(stampFile)));
        // D5 (workspace layering): a joined child with a CLAUDE.md on its path, asked once per account.
        const ws = require('./install/workspace.js') as WorkspaceModule;
        const both = ws.instructionsBothLine(ws.instructionsBothState({ projectRoot: path.resolve(root), env: process.env, ...ws.accountPaths(process.env) }));
        if (both) console.log(both);
        const ask = fs.existsSync(stampFile) ? ws.roleAsk(path.resolve(root), { env: process.env, when: 'update' }) : null;
        if (ask) console.log(`workspace: role-ask ${ask.case} ${ask.rel}`);
    }

    const keys = settings && settings.env ? Object.keys(settings.env).sort() : [];
    console.log(`env-keys: ${keys.length ? keys.join(',') : 'none'}`);
    // Nobody answers this run: the command answers its own asks by init's Unattended rule (references/init-bootstrap.md).
    if ((require('./init-plan-command.mts') as typeof import('./init-plan-command.mts')).isUnattended()) console.log('unattended: on');

    process.exit(typeof res.status === 'number' ? res.status : 3);
}

(require('../stack/hooks/hook-prelude.js') as typeof import('../stack/hooks/hook-prelude.js')).blockingStdio();
main();
