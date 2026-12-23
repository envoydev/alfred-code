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
//            update=<ask-rename|ask|ask-local|record-claude|agents-only|none>
//                                           (the instruction file's name: the install's, the files', the stamp's
//                                           answer, a CLAUDE.local.md, and what the update does - seeds.mts
//                                           instructionsFileLine; a project install only)
//   agents: <claude|cursor|claude,cursor> (saved) | absent, not asked | absent, asked | invalid, not asked | invalid, asked
//           | invalid, account (a team project with no team key: the bad value is in the account file, nothing is asked)
//           | unknown - <file> cannot be read (<reason>)
//            (the ALFRED_CODE_AGENTS value as the installer reads it - the workspace chain and the account settings.json too;
//            `asked` once the stamp's told-tracked lists `agents-asked`; a malformed value reads `invalid` and a
//            `!! <error> (in <file>)` line follows; `unknown` stands in place of the default where a file there cannot be read;
//            update asks only on `absent, not asked` and `invalid, not asked`, and the answer, `--agents`, repairs a bad team
//            value. In a team project where the developer holds a value the line is the team's, with `yours <value>`,
//            `yours invalid` or `yours unknown - <file> cannot be read (<reason>)` added; `--agents` does not repair a
//            developer's bad value, `--agents-mine` does. A `variables: <file> cannot be read (<reason>)` line follows a value
//            from settings.local.json outside a team project; a project install only)
//   env-keys: <comma-separated key names>   (or 'env-keys: none')
//   workspace: role-ask <case> <rel>        (the tree around the project changed since its role was answered: never,
//                                           above, rejoin, parent-gone or between - install/workspace.mts roleAsk, whose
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
// `--asks` prints the per-project ask lines alone (docs-move, instructions-file, instructions-both, workspace join, policy-rev - no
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
// `not applied`). Nothing else in the file is touched (audit 2026-10-11, session 5e550051: a hand `sed -i` splice).
//
// `--inventory <installed.json>` is configure step 1's table, rendered from the installer's own read-back (its
// `--plan-out` file) so the step's first block has one fixed shape and a closing line the plugin's layer-table gate
// proves the paste by (audit 2026-10-11, session 5e550055: the inventory stayed in a collapsed tool result and the
// step-1 ask said 'Installed set is shown above'):
//
//   | category | count | items |
//   |---|---|---|
//   | rules | <n> | <name>, ... |        (rules, agents, skills, hooks, plugins - always these five, in order)
//   total: <n> installed[, <n> switched off][, <n> plugin(s) parked]
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stampFile as stampIn } from './install/brand.mts';
// Ahead of every module below: the prelude applies the project's variables to process.env as it loads.
import { blockingStdio } from '../stack/hooks/hook-prelude.mts';
import { variablesOf } from '../stack/hooks/layout.mts';
import { DATA_ROOT_DEFAULT, dataRootOf } from '../stack/mcp/data-root.mts';
import { isUnattended } from './init-plan-command.mts';
import * as docsLib from './install/docs.mts';
import { committedRoutesAt, ledgerEnvOf } from './install/plugins-command.mts';
import * as seeds from './install/seeds.mts';
import * as selection from './install/selection.mts';
import * as settingsLib from './install/settings.mts';
import { versionTag } from './install/source.mts';
import * as stampLib from './install/stamp-command.mts';
import { AGENTS_ASKED, claudeServedAt, teamAgents } from './install/agents-read.mts';
import { agentsPlace, agentsShown, choiceUnknown, teamTracked } from './install/agents-mine.mts';
import * as ws from './install/workspace.mts';
import type { Migration, Settings, Renamed, Inventory } from './update-preflight-types.mts';
import { arg, readJson } from './update-preflight-io.mts';
import { policyRevLine, newItemLines } from './update-preflight-new.mts';
import { changedClasses, TRUNCATED_LINE_RE, NOT_COUNTED_CHANGED_LINE, UNKNOWN_CHANGED_LINE, COMPARE_NO_STAMP_EXIT, changedHere, spansMultipleReleases } from './update-preflight-changes.mts';


// The thin entry a user's Node starts by path: the command runs only when it is the process's entry, never on an import.
const ENTRY_FILE = fileURLToPath(new URL('./update-preflight.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(ENTRY_FILE);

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

// `--log` postcheck mode: the RESTART/'!!' facts read from the installer's own log, after it
// runs - no --snapshot needed, so this never re-hits the compare API.
//
// A session holds what it loaded at its start, so a restart is owed only for what this run CHANGED under it (audit
// 2026-10-10, session 5e550061). The summary's `mcps=<n>` is the selection's size, printed on every run, so it said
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

// The installer's own rename and prune lines, counted and named (audit 2026-10-11, session 5e550051: the close said
// 'Renamed: 35 skills' and 'the 26 old skill copies' from memory while the log held 34 of each - and neither the
// step-7 grep nor this mode carried a prune line). One `renamed:` and one `pruned:` row, pasted verbatim.
const RENAMED_LINE = /(?:^|\s)renamed: (skill|agent|rule|hook|mcp|plugin) (\S+) -> (\S+)/;
const PRUNED_LINE = /(?:^|\s)(skill|agent|rule|hook|mcp|plugin) pruned(?: \([^)]*\))?(?: \[[a-z]+\])?: (\S+)/;
// A retired copy the stamp does not record, kept as the project's own: the installer's `!! <kind> kept: <name> - retired upstream, but the stamp does not record it ...` line (alfred-code-copy.mts UNRECORDED_RETIRED).
const RETIRED_KEPT_LINE = /!! (skill|agent|rule|hook) kept: (\S+) - retired upstream, but the stamp does not record it/;
function retiredKeptLine(text: string): string
{
    const names = new Set<string>();
    for (const line of text.split('\n'))
    {
        const m = RETIRED_KEPT_LINE.exec(line);
        if (m) names.add(`${m[1]} ${m[2]}`);
    }
    return names.size ? `retired-kept: ${names.size} - ${[...names].join(', ')}` : 'retired-kept: none';
}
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
    console.log(retiredKeptLine(text));
    // Every `!!` line is a thing the user still has to act on: the close says so and does not call the run finished.
    console.log(`owed: ${warnLines.length}`);
    const changed = SESSION_CHANGED.some((re) => re.test(text));
    const given = String(arg('--running') || '').trim();
    const running = !given || given === '?' ? '' : /^v?\d+\.\d+\.\d+/.test(given) ? `v${given.replace(/^v/, '')}` : versionTag(given);
    const snapshot = versionTag(path.join(import.meta.dirname, '..'));
    const otherRelease = Boolean(running && snapshot && running !== snapshot);
    const root = arg('--root', '.');
    const stamp = arg('--stamp', stampIn(path.join(root, '.claude')).read || stampIn(root).read);
    const hooksLive = Boolean(running) && running === snapshot && stampLib.readHooksRoute(stamp) === 'plugin';
    // A moved docs root: the session's loaded alfred-docs-root rule still names the old one. A folder carried into
    // .alfred (fixed-root.mts): the session's hooks still write under it.
    const docsMoved = /docs root: moved /.test(text) || /^==> +data root: moved /m.test(text);
    console.log(`restart: ${(changed || otherRelease || (hooks > 0 && !hooksLive) || docsMoved) ? 'yes' : 'no'}`);
}

// The docs-move ask (docs.docsMovePlan `handSet`, the user's answer of 2026-10-20): only a hand-set root holding the
// stack's docs is offered - every other leftover root moves unasked, and a clash is the installer's to name.
// The data root this run reads, through the one reader: `.alfred`, or an older install's folder until the update moves it.
// The docs-move ask plans against that folder, where the docs sit now, and names `.alfred/docs`, where the run lands them.
const dataRootNow = (root: string, stampFile?: string) => dataRootOf({ projectDir: path.resolve(root), stampFile }).root;
// The agents gate of the name line, read as the installer reads it (`agents:` line below): never from an exported ALFRED_CODE_AGENTS.
// In a team project the name is the team's choice, so its value alone decides - never a developer's own or account value. A
// choice this run cannot know counts as served, so the line never says `update=agents-only` on it.
const claudeServed = (root: string, stampFile?: string): boolean =>
{
    const at = path.resolve(root);
    const where = { configDir: stampLib.accountDir(process.env), dataRoot: dataRootNow(root, stampFile) };
    if (choiceUnknown(at, where)) return true;
    return teamTracked(at, where.dataRoot) ? teamAgents(at, where).claude : claudeServedAt(at, where);
};

function docsMoveLine({ root, claudeDir, stampFile }: { root: string; claudeDir: string; stampFile: string }): string
{
    const ledger = stampLib.readLedger(stampFile);
    const ledgered = Object.values((ledger && ledger.env) || {}).map((m) => m && m.ALFRED_CODE_DOCS_PATH).filter((v): v is string => Boolean(v));
    const p = docsLib.docsMovePlan({
        projectRoot: path.resolve(root), ...docsLib.docsMoveViews({ claudeDir }), scope: stampLib.readStampScope(stampFile) === 'local' ? 'local' : 'project',
        stamped: fs.existsSync(stampFile) || stampLib.legacyUnstamped(root), to: `${dataRootNow(root, stampFile)}/docs`, ledgered,
    });
    if (p.state === 'move' && p.handSet)
        return `docs-move: offer ${p.from} -> ${DATA_ROOT_DEFAULT}/docs\tmoves=${p.moves.join(',')}\tstack=${p.tracked.length + p.untracked.length}\town=${p.left.length ? p.left.join(',') : 'none'}`;
    if (p.state === 'move') return 'docs-move: none (the stack\'s own root - it moves unasked)';
    if (p.state === 'clash') return `docs-move: none (${p.why} - the update names the clash)`;
    return `docs-move: none (${p.state === 'none' && !p.keys.length ? 'no leftover ALFRED_CODE_DOCS_PATH' : p.why})`;
}

/**
 * The `agents:` line: the saved value, or whether the guided ask has been put to this project (the stamp's `agents-asked` mark). In a
 * team project where the developer holds a value, or may (their file cannot be read), the line is the team's with `yours` added.
 */
function agentsLines({ root, stampFile }: { root: string; stampFile: string }): string
{
    const at = path.resolve(root);
    const o = { configDir: stampLib.accountDir(process.env), dataRoot: dataRootNow(root, stampFile) };
    const shown = agentsShown(at, o);
    const read = shown.team && (shown.mine || shown.mineUnread) ? shown.team : shown.full;
    const mine = shown.mineUnread || (shown.mine ? (shown.mine.error === '' ? shown.mine.value : 'invalid') : '');
    const yours = mine === '' ? '' : `yours ${mine}`;
    const after = yours === '' ? '' : ` (${yours})`;
    const bad = [read, shown.mine].flatMap((r) => (r && r.error !== '' ? [`!! ${r.error} (in ${agentsPlace(at, o.dataRoot, r)})`] : []));
    const notes = [...new Set([...bad, shown.note])].filter((line) => line !== '').map((line) => `\n${line}`).join('');
    if (shown.unread) return `agents: ${shown.unread}${after}${notes}`;
    if (read.saved && read.error === '') return `agents: ${read.value} (saved${yours === '' ? '' : `; ${yours}`})${notes}`;
    const state = read.error === '' ? 'absent' : 'invalid';
    // An invalid account value in a team project with no team key: the walk asks nothing about the team over it.
    if (shown.team && read.error !== '' && agentsPlace(at, o.dataRoot, read) === 'the account settings.json') return `agents: invalid, account${after}${notes}`;
    return `agents: ${state}, ${stampLib.readToldTracked(stampFile).includes(AGENTS_ASKED) ? 'asked' : 'not asked'}${after}${notes}`;
}

function runRespellMode(): void
{
    const root = path.resolve(arg('--root', '.'));
    const snapshot = path.resolve(arg('--snapshot', path.join(import.meta.dirname, '..')));
    // loadManifest's shape: the top-level renamedTopics rides as renamed.topics (spec 5.3), so a merged name's command
    // form shows its topic word in the plan the user approves
    const manifest = readJson<{ renamed?: Renamed; renamedTopics?: Record<string, string> }>(path.join(snapshot, 'meta', 'stack-manifest.json')) || {};
    const renamed: Renamed = { ...(manifest.renamed || {}), topics: { ...(manifest.renamedTopics || {}) } };
    // The section keys this release renamed, each only once its doc sits at the new home alone (the update's own gate)
    const claudeDir = path.join(root, '.claude');
    const docsBase = path.resolve(root, dataRootNow(root), 'docs');
    const keys = docsLib.completedKeys(docsBase, 'awareness', docsLib.KEY_RENAMES);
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

// Where an install root keeps its files: an account dir holds the stamp and settings.json itself, a project root holds `.claude/`.
function installPaths(root: string, stampArg?: string): { accountDir: boolean; claudeDir: string; stampFile: string }
{
    // Global mode passes the ACCOUNT dir as the root, which holds the stamp and settings.json itself.
    // An account dir set through CLAUDE_CONFIG_DIR can have any name - it is recognised by holding the
    // stamp itself and no `.claude/` of its own.
    const accountDir = /^\.claude(-.+)?$/.test(path.basename(path.resolve(root)))
        || (!fs.existsSync(path.join(root, '.claude')) && Boolean(stampIn(root).read));
    const claudeDir = accountDir ? path.resolve(root) : path.join(root, '.claude');
    return { accountDir, claudeDir, stampFile: stampArg ?? (stampIn(claudeDir).read || stampIn(claudeDir).write) };
}

/** The `instructions:` and `instructions-file:` lines of `--offers` - none for an account dir. `apply-plan plan` reads the same lines. */
export function instructionsFacts(root: string, stampArg?: string): string[]
{
    const { accountDir, stampFile } = installPaths(root, stampArg);
    if (accountDir) return [];
    return [seeds.instructionsLine(path.resolve(root)), seeds.instructionsFileLine(path.resolve(root), stampLib.readInstructionsAnswer(stampFile), claudeServed(root, stampFile))];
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
    const { accountDir, claudeDir, stampFile: stampDefault } = installPaths(root);
    const stampFile = arg('--stamp', stampDefault);
    // M4 (R54): the file this run WRITES is the before-state and what the migrations act on -
    // settings.local.json when the stamp says local (settings.mts settingsTarget). The new-item
    // classification reads the off-state the way Claude Code lays the two files: env key by key with
    // the local file winning, deny combined (settings.mts readBackSettings) - a local deny is off too.
    const stampScope = stampLib.readStampScope(stampFile);
    const settingsFile = arg('--settings', accountDir ? path.join(claudeDir, 'settings.json') : settingsLib.settingsTarget(claudeDir, stampScope === 'local' ? 'local' : 'project'));
    const layered = arg('--settings') || accountDir ? null : settingsLib.readBackSettings(claudeDir, 'local');
    // The workspace cascade's per-project asks (workspace.js plan), one child at a time - no compare, no network: the
    // release-added items are the root's one ask, which the children inherit.
    if (process.argv.includes('--asks'))
    {
        if (accountDir) return;
        console.log(docsMoveLine({ root, claudeDir, stampFile }));
        console.log(seeds.instructionsFileLine(path.resolve(root), stampLib.readInstructionsAnswer(stampFile), claudeServed(root, stampFile)));
        const both = ws.instructionsBothLine(ws.instructionsBothState({ projectRoot: path.resolve(root), env: process.env, ...ws.accountPaths(process.env) }));
        if (both) console.log(both);
        const ask = fs.existsSync(stampFile) ? ws.roleAsk(path.resolve(root), { env: process.env, when: 'update' }) : null;
        if (ask) console.log(`workspace: role-ask ${ask.case} ${ask.rel}`);
        // The snapshot here is this script's own repo, so a child's awareness file is read against the policy the cascade installs.
        console.log(policyRevLine(root, path.join(import.meta.dirname, '..')));
        return;
    }
    // init and configure read the instruction-file facts alone - no compare, no network.
    if (offerOnly)
    {
        for (const line of instructionsFacts(root, stampFile)) console.log(line);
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
    // N6: the routes the installer will commit (install/plugins-command.mts committedRoutesAt, C5) - a switch only
    // settings.local.json holds yields to settings.json below local scope. They sit in the project's
    // `.claude/`: the --settings file's own folder when one is named (a 1.x global install's is there).
    const settingsArg = arg('--settings');
    const routeDir = settingsArg ? path.dirname(path.resolve(settingsArg)) : accountDir ? path.resolve('.claude') : claudeDir;
    // The stamp's ledger says which local route value the stack wrote (install/plugins-command.mts, the skills key's
    // read-back step 3); it is read only where the stamp sits beside the folder the routes come from.
    const routes = committedRoutesAt({
        env: process.env, claudeDir: routeDir, scope: stampScope === 'local' ? 'local' : 'project',
        ledgerEnv: path.resolve(routeDir) === path.resolve(claudeDir) ? ledgerEnvOf(stampFile) : null,
    });
    // A compare cut at the cap lists part of the release, so a count read from it would claim the rest is zero.
    console.log(res.status === COMPARE_NO_STAMP_EXIT ? UNKNOWN_CHANGED_LINE : lines.some((line) => TRUNCATED_LINE_RE.test(line)) ? NOT_COUNTED_CHANGED_LINE
        : `changed: skills=${c.skills} agents=${c.agents} rules=${c.rules} hooks=${c.hooks} template=${c.template ? 'yes' : 'no'}`);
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
    // Since 3.0.0 the stack's variables sit in <data root>/variables.json (spec D5; the old variables file before 3.29.0): an
    // env detect on one of them reads the project's own files through the hooks' loader too, so a key only variables.json holds still fires its migration.
    const loaded = accountDir || arg('--settings') ? null
        : { env: variablesOf(path.resolve(root), { env: {}, layers: 'files', dataRoot: dataRootNow(root, stampFile) }).values };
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
        console.log(seeds.instructionsFileLine(path.resolve(root), stampLib.readInstructionsAnswer(stampFile), claudeServed(root, stampFile)));
        // D5 (workspace layering): a joined child with a CLAUDE.md on its path, asked once per account.
        const both = ws.instructionsBothLine(ws.instructionsBothState({ projectRoot: path.resolve(root), env: process.env, ...ws.accountPaths(process.env) }));
        if (both) console.log(both);
        const ask = fs.existsSync(stampFile) ? ws.roleAsk(path.resolve(root), { env: process.env, when: 'update' }) : null;
        if (ask) console.log(`workspace: role-ask ${ask.case} ${ask.rel}`);
        console.log(agentsLines({ root, stampFile }));
    }

    const keys = settings && settings.env ? Object.keys(settings.env).sort() : [];
    console.log(`env-keys: ${keys.length ? keys.join(',') : 'none'}`);
    // Nobody answers this run: the command answers its own asks by init's Unattended rule (references/init-bootstrap.md).
    if (isUnattended()) console.log('unattended: on');

    process.exit(typeof res.status === 'number' ? res.status : 3);
}

if (IS_MAIN)
{
    blockingStdio();
    main();
}
