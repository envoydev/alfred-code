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
// 0 = compare done, 2 = no stamp, 3 = compare unreachable. A call that names no mode is 1; a flag with no value after it is 2,
// with `update-preflight: <flag> takes a value` on stderr and nothing on stdout.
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
//   retired-kept: <n> - <kind> <name>, ... | none   (a retired copy the stamp does not record, left as the project's own)
//   owed: <n>                               (how many `warn:` lines the close still has to name)
//
// A log that cannot be read prints one `warn:` line that says so, `unknown` for each count, `owed: 1` and `restart: yes`.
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
// The parts live in update-preflight/: this file is the entry, its modes and the order of the full read.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// Ahead of every module below: the prelude applies the project's variables to process.env as it loads.
import { blockingStdio } from '../stack/hooks/hook-prelude.mts';
import { variablesOf } from '../stack/hooks/layout.mts';
import { isUnattended } from './core/unattended.mts';
import { stampFile as stampIn } from './install/brand.mts';
import * as docsLib from './install/docs.mts';
import { committedRoutesAt, ledgerEnvOf } from './install/plugins-command.mts';
import * as selection from './install/selection.mts';
import * as settingsLib from './install/settings.mts';
import { versionTag } from './install/source.mts';
import * as stampLib from './install/stamp-command.mts';
import { changedClasses, changedHere, spansMultipleReleases } from './update-preflight/changes.mts';
import { COMPARE_NO_STAMP_EXIT, COMPARE_UNREACHABLE_EXIT, EXIT, NOT_COUNTED_CHANGED_LINE, TRUNCATED_LINE_RE, UNKNOWN_CHANGED_LINE, USAGE, VERSION_RE } from './update-preflight/constants.mts';
import { SNAPSHOT_ROOT, arg, exists, hasFlag, installPaths, print, readJson, readText, runCompare } from './update-preflight/effects.mts';
import { inventoryLines } from './update-preflight/inventory.mts';
import { logLines } from './update-preflight/log.mts';
import { migrationLines } from './update-preflight/migrations.mts';
import { newItemLines } from './update-preflight/new-item-read.mts';
import { agentsLines, askLines, dataRootNow, instructionsFacts, policyRevLine } from './update-preflight/project-lines.mts';
import type { DetectViews, Inventory, Migration, Renamed, Settings } from './update-preflight/types.mts';

// The thin entry a user's Node starts by path: the command runs only when it is the process's entry, never on an import.
const ENTRY_FILE = fileURLToPath(new URL('./update-preflight.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(ENTRY_FILE);

// `--log`: no --snapshot needed, so this never re-hits the compare API.
function printLog(file: string): void
{
    const given = String(arg('--running') || '').trim();
    const running = !given || given === '?' ? '' : VERSION_RE.test(given) ? `v${given.replace(/^v/, '')}` : versionTag(given);
    const root = arg('--root', '.');
    const stamp = arg('--stamp', stampIn(path.join(root, '.claude')).read || stampIn(root).read);
    print(logLines({
        ...readText(file), file, running, hooks: Number(arg('--hooks', '0')) || 0,
        snapshot: versionTag(SNAPSHOT_ROOT), pluginRoute: stampLib.readHooksRoute(stamp) === 'plugin',
    }));
}

function printRespell(): void
{
    const root = path.resolve(arg('--root', '.'));
    const snapshot = path.resolve(arg('--snapshot', SNAPSHOT_ROOT));
    // loadManifest's shape: the top-level renamedTopics rides as renamed.topics (spec 5.3), so a merged name's command
    // form shows its topic word in the plan the user approves
    const manifest = readJson<{ renamed?: Renamed; renamedTopics?: Record<string, string> }>(path.join(snapshot, 'meta', 'stack-manifest.json')) || {};
    const renamed: Renamed = { ...(manifest.renamed || {}), topics: { ...(manifest.renamedTopics || {}) } };
    // The section keys this release renamed, each only once its doc sits at the new home alone (the update's own gate)
    const docsBase = path.resolve(root, dataRootNow(root), 'docs');
    const keys = docsLib.completedKeys(docsBase, 'awareness', docsLib.KEY_RENAMES);
    const plan = selection.respellOwnPlan({ projectRoot: root, renamed, keys, keyFiles: selection.foreignRefFiles(root, docsBase) });
    if (!plan.length) { console.log('respell: none'); return; }
    print(plan.flatMap((row) => [
        `respell: ${row.file}:${row.line}  ${row.names.map(([old, now]) => `${old} -> ${now}`).join(', ')}`,
        `- ${row.before.replace(/\r$/, '')}`,
        `+ ${row.after.replace(/\r$/, '')}`,
    ]));
    console.log(`respell: ${plan.length} line(s) in ${new Set(plan.map((row) => row.file)).size} file(s)`);
    if (!hasFlag('--apply')) return;
    for (const done of selection.respellOwnApply({ projectRoot: root, plan }))
        console.log(`respelled: ${done.file} - ${done.lines} line(s)${done.stale.length ? ` (line ${done.stale.join(', ')} not applied - edited since)` : ''}`);
}

function printInventory(file: string): void
{
    const inventory = readJson<Inventory | unknown[]>(file);
    if (inventory && typeof inventory === 'object' && !Array.isArray(inventory)) { print(inventoryLines(inventory)); return; }
    console.log(`inventory: ${file} could not be read - re-run the step-1 read-back`);
    process.exitCode = 1;
}

interface Install { root: string; accountDir: boolean; claudeDir: string; stampFile: string }

// `--asks`: one child of the workspace cascade at a time (workspace.js plan) - no compare, no network: the release-added items
// are the root's one ask, which the children inherit. The snapshot here is this script's own repo, so a child's awareness
// file is read against the policy the cascade installs.
function printAsks(install: Install): void
{
    if (install.accountDir) return;
    print([...askLines(install), policyRevLine(install.root, SNAPSHOT_ROOT)]);
}

// The settings the full read judges by. M4 (R54): the file this run WRITES is the before-state and what the migrations act on -
// settings.local.json when the stamp says local (settings.mts settingsTarget). The new-item
// classification reads the off-state the way Claude Code lays the two files: env key by key with
// the local file winning, deny combined (settings.mts readBackSettings) - a local deny is off too.
function settingsViews({ root, accountDir, claudeDir, stampFile }: Install, isLocal: boolean): DetectViews
{
    const named = arg('--settings');
    const file = named ?? (accountDir ? path.join(claudeDir, 'settings.json') : settingsLib.settingsTarget(claudeDir, isLocal ? 'local' : 'project'));
    const localFile = path.join(claudeDir, 'settings.local.json');
    const ownFiles = !accountDir && !named;
    return {
        settings: readJson<Settings>(file),
        layered: ownFiles ? settingsLib.readBackSettings(claudeDir, 'local') : null,
        localStack: named || file === localFile ? null
            : { env: Object.fromEntries(Object.entries((readJson<Settings>(localFile) || {}).env || {}).filter(([key]) => settingsLib.isStackKey(key))) },
        // Since 3.0.0 the stack's variables sit in <data root>/variables.json (the old variables file before 3.29.0), read through the hooks' loader.
        loaded: ownFiles ? { env: variablesOf(path.resolve(root), { env: {}, layers: 'files', dataRoot: dataRootNow(root, stampFile) }).values } : null,
    };
}

// N6: the routes the installer will commit (install/plugins-command.mts committedRoutesAt, C5) - a switch only
// settings.local.json holds yields to settings.json below local scope. They sit in the project's
// `.claude/`: the --settings file's own folder when one is named (a 1.x global install's is there).
function routesOf({ accountDir, claudeDir, stampFile }: Install, isLocal: boolean): ReturnType<typeof committedRoutesAt>
{
    const named = arg('--settings');
    const routeDir = named ? path.dirname(path.resolve(named)) : accountDir ? path.resolve('.claude') : claudeDir;
    // The stamp's ledger says which local route value the stack wrote (install/plugins-command.mts, the skills key's
    // read-back step 3); it is read only where the stamp sits beside the folder the routes come from.
    return committedRoutesAt({
        env: process.env, claudeDir: routeDir, scope: isLocal ? 'local' : 'project',
        ledgerEnv: path.resolve(routeDir) === path.resolve(claudeDir) ? ledgerEnvOf(stampFile) : null,
    });
}

// The RELEASE's delta. A compare cut at the cap lists part of the release, so a count read from it would claim the rest is zero.
function changedLine(lines: string[], status: number | null): string
{
    if (status === COMPARE_NO_STAMP_EXIT) return UNKNOWN_CHANGED_LINE;
    if (lines.some((line) => TRUNCATED_LINE_RE.test(line))) return NOT_COUNTED_CHANGED_LINE;
    const seen = changedClasses(lines);
    return `changed: skills=${seen.skills} agents=${seen.agents} rules=${seen.rules} hooks=${seen.hooks} template=${seen.template ? 'yes' : 'no'}`;
}

// The full read, in the order of the contract above. Returns the compare's exit code.
function printFull(install: Install, snapshot: string): number
{
    const { root, accountDir, claudeDir, stampFile } = install;
    const compared = runCompare(snapshot, stampFile);
    const lines = compared.out ? compared.out.split('\n') : [];
    const isLocal = stampLib.readStampScope(stampFile) === 'local';
    const views = settingsViews(install, isLocal);
    const settings = views.layered || views.settings;
    const routes = routesOf(install, isLocal);
    print([
        changedLine(lines, compared.status),
        changedHere(lines, { claudeDir, stampFile, settings, routes }),
        `validate: ${spansMultipleReleases(lines.find((line) => line.startsWith('version: '))) ? 'yes' : 'no'}`,
        policyRevLine(root, snapshot),
    ]);
    const catalog = readJson<{ migrations?: Migration[] }>(path.join(snapshot, 'meta', 'migrations.json'));
    print(migrationLines(catalog?.migrations || [], views, (file) => exists(path.resolve(root, file))));
    print(newItemLines({ root, claudeDir, snapshot, settings, stampFile, compareLines: lines, routes }));
    if (!accountDir) print([...askLines(install), ...agentsLines(install)]);
    const keys = Object.keys(views.settings?.env || {}).sort();
    console.log(`env-keys: ${keys.length ? keys.join(',') : 'none'}`);
    // Nobody answers this run: the command answers its own asks by init's Unattended rule (references/init-bootstrap.md).
    if (isUnattended()) console.log('unattended: on');
    return compared.status ?? COMPARE_UNREACHABLE_EXIT;
}

function main(): void
{
    const logFile = arg('--log');
    if (logFile) { printLog(logFile); return; }
    if (hasFlag('--respell')) { printRespell(); return; }
    const inventory = arg('--inventory');
    if (inventory) { printInventory(inventory); return; }

    const snapshot = arg('--snapshot');
    const isAsks = hasFlag('--asks');
    const isOffers = hasFlag('--offers');
    if (!snapshot && !isAsks && !isOffers)
    {
        console.error(USAGE);
        process.exit(EXIT.usage);
    }
    const root = arg('--root', '.');
    const paths = installPaths(root);
    const install: Install = { root, ...paths, stampFile: arg('--stamp', paths.stampFile) };
    if (isAsks) printAsks(install);
    // init and configure read the instruction-file facts alone - no compare, no network.
    else if (isOffers) print(instructionsFacts(root, install.stampFile));
    else if (snapshot) process.exit(printFull(install, snapshot));
}

if (IS_MAIN)
{
    blockingStdio();
    main();
}
