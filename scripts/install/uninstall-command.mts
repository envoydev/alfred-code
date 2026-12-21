// UNINSTALL (R10) - the stack out of THIS project, and nothing of the user's with it.
//
// The ledger in the stamp (stamp.js `managed-*`, `library-*`) is the whole list: what the installer
// wrote here, each at the hash it wrote it with. Whatever the ledger does not name - a key, a hook, a
// server, a skill the user added - is theirs, and so is anything changed since the stack wrote it: kept,
// and said. A stamp from before the ledger names nothing exactly, so it is refused with the route to
// take (one update writes the ledger), rather than guessed at.
//
// The plugin rows follow the install's scope. At project and local scope the rows are this project's
// own, so they are uninstalled. A USER-scope row serves every project on the account - uninstalling it
// from here would take the stack out of all of them - so its commands are printed and never run
// (ruling). A third-party pick may be in use on its own, and the marketplace registration is the
// account's: both are printed the same way. The MCP copy route's registrations follow the same rule
// (review finding 7): a local-scope one is removed, a user-scope one printed. And since the user-scope
// core stays loaded, a user-scope uninstall keeps the seats denied here and ALFRED_CODE_HOOKS_OFF, so
// what the user switched off stays off (finding 8). A plugin listing that cannot be read is refused
// before any change (finding 3) - acted on as empty, it would remove no row and then drop the stamp.
//
// The order is plugins first (the hooks stop loading), then .mcp.json and the account-scope
// registrations, the settings entries, the copies, and the stamp LAST - only when nothing failed, so a
// re-run finishes what this one could not.
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { commonJsScope, ruleAt } from './copy.mts';
import { hashItem } from './library.mts';
import { locateSeed } from './seeds.mts';
import { entryHash } from './stamp-command.mts';
import { FOLDER, FOLDERS, IGNORE_FILE } from './agent-folders/constants.mts';
import { folderDir, isStackTextIn } from './agent-folders/plan.mts';
import { OUTSIDE_WHY } from './nested-constants.mts';

type Log = (line: string) => void;
type LedgerFiles = Record<string, string>;
interface Library { skills?: Record<string, string>; agents?: Record<string, string>; rules?: Record<string, string> }
interface PluginRow { name: string; marketplace: string; version?: string | undefined; scope?: string | undefined }
type ClaudeCli = (argv: string[], options: { quiet: boolean; expect: string }) => boolean;
interface ScopedRegistrations { state?: string; file?: string; servers: Record<string, unknown> }
// A thing the ledger names: its kind, its name, where it sits and the hash it was written with.
type ItemRow = [kind: string, name: string, at: string, hash: string];
interface SeedRow { row: string; at: string; held: string }
type StatusDeps = NonNullable<Parameters<typeof import('../../stack/hooks/session-status.mts').removeStatus>[1]>;
const require = createRequire(import.meta.url);
const ENTRY_FILE = fileURLToPath(new URL('./uninstall.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

const isMarker = (file: string): boolean => { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return Object.keys(j).length === 1 && j.type === 'commonjs'; } catch { return false; } };

// The instruction-file seeds the ledger records, each where it sits now: the `AGENTS.md` row under either name
// (locateSeed - review 2026-10-23: a rename the answer could not make), and a 2.1.6 install's `CLAUDE.md` row, the
// .claude/CLAUDE.md it seeded. One reading for the preview and the removal, so the question and the deletion agree.
function seedRows({ projectRoot, files = {}, instructionsKind = 'agents' }: { projectRoot: string; files?: LedgerFiles; instructionsKind?: string }): SeedRow[]
{
    const agentsHeld = files['AGENTS.md'];
    const claudeHeld = files['CLAUDE.md'];
    return [
        agentsHeld && { row: 'AGENTS.md', at: locateSeed(projectRoot, instructionsKind, agentsHeld), held: agentsHeld },
        claudeHeld && { row: 'CLAUDE.md', at: path.join(projectRoot, '.claude', 'CLAUDE.md'), held: claudeHeld },
    ].filter((row): row is SeedRow => Boolean(row));
}

// What an uninstall would do with each seed - read only, the preview /alfred-code:uninstall asks from (the user's ask of
// 2026-10-23): the seed's path from the project root, and `unedited` (still at its row's hash - removed only on
// `--instructions-seed remove`) or `edited` (the project's, kept); a row with no file at it is left out.
export function seedPlan({ projectRoot, files = {}, instructionsKind = 'agents' }: { projectRoot: string; files?: LedgerFiles; instructionsKind?: string }): { rel: string; state: string }[]
{
    return seedRows({ projectRoot, files, instructionsKind }).map(({ at, held }) =>
    {
        const have = hashItem(at);
        return { rel: path.relative(projectRoot, at).split(path.sep).join('/'), state: !have ? 'none' : have === held ? 'unedited' : 'edited' };
    }).filter((p) => p.state !== 'none');
}

// Every library copy (library-*) and every other copy (managed-files) whose hash still matches - but the instruction-file
// seed only on the user's `seed: 'remove'` answer: it is the one file the project reads as its own instructions, so the
// uninstall asks before it goes (2026-10-23).
export function removeManagedFiles({ claudeDir, skillsDir, agentsDir = path.join(claudeDir, 'agents'), library = {}, files = {}, instructionsKind = 'agents', seed = '', guard = () => true, log = () => {} }: { claudeDir: string; skillsDir: string; agentsDir?: string; library?: Library; files?: LedgerFiles; instructionsKind?: string; seed?: string; guard?: (at: string) => boolean; log?: Log }): void
{
    const seeds = new Map(seedRows({ projectRoot: path.dirname(claudeDir), files, instructionsKind }).map((r) => [r.row, r.at]));
    const items: ItemRow[] = [
        ...Object.entries(library.skills || {}).map(([n, h]): ItemRow => ['skill', n, path.join(skillsDir, n), h]),
        ...Object.entries(library.agents || {}).map(([n, h]): ItemRow => ['agent', n, path.join(agentsDir, n), h]),
        ...Object.entries(library.rules || {}).map(([n, h]): ItemRow => ['rule', n, ruleAt(path.dirname(claudeDir), n), h]),
        ...Object.entries(files).map(([rel, h]): ItemRow =>
        {
            const [kind = '', name = ''] = rel.includes('/') ? rel.split('/') : ['file', rel];
            // A seed's row is read where the seed sits (seedRows).
            const seeded = seeds.get(rel);
            const at = seeded !== undefined ? seeded : kind === 'skills' ? path.join(skillsDir, name) : kind === 'agents' ? path.join(agentsDir, name.replace(/\.md$/, '')) : path.join(claudeDir, ...rel.split('/'));
            return [kind.replace(/s$/, ''), name, at, h];
        }),
    ];
    // Review finding 4: whatever the stamp named, nothing outside its own .claude folder is ever removed -
    // the item must sit directly inside the folder of its kind (a skill directory, a seat or rule file). The one exception
    // is the seed at the project root - that exact file, at the hash the stack wrote.
    const home: Record<string, string | string[]> = { skill: skillsDir, agent: agentsDir, rule: [path.join(claudeDir, 'rules'), path.join(path.dirname(claudeDir), '.alfred', 'stack', 'rules')],
        hook: path.join(claudeDir, 'hooks'), file: claudeDir };
    const seedPaths = new Set([...seeds.values()].map((at) => path.resolve(at)));
    const isSeed = (label: string, at: string): boolean => label === 'file' && seedPaths.has(path.resolve(at));
    const inside = (label: string, at: string): boolean => Array.of<string>().concat(home[label] || []).some((d) => path.dirname(path.resolve(at)) === path.resolve(d)) || isSeed(label, at);
    for (const [label, name, folder, hash] of items)
    {
        // an agent the last install held as a flat `<name>.md` (before agents became folders) goes the same way
        const at = label === 'agent' && !fs.existsSync(folder) && fs.existsSync(`${folder}.md`) ? `${folder}.md` : folder;
        if (!inside(label, at)) { log(`  ${label} name skipped (${String(name).length} chars) - not an item inside its .claude folder`); continue; }
        if (!guard(at)) { log(`  ${label} ${name}: kept - ${OUTSIDE_WHY}`); continue; }   // remove-nested's guard: the item's real folder is not the project's own
        const have = hashItem(at);
        if (!have) continue;
        if (have !== hash) { log(`  ${label} ${name}: kept - changed since the stack wrote it, so it is yours`); continue; }
        if (isSeed(label, at) && seed !== 'remove')
        {
            const rel = path.relative(path.dirname(claudeDir), at).split(path.sep).join('/');
            log(seed === 'keep' ? `  ${rel}: kept on your answer - the instruction file the stack seeded, unedited`
                : `  ${rel}: kept - the instruction file the stack seeded, unedited; it goes only with --instructions-seed remove (/alfred-code:uninstall asks)`);
            continue;
        }
        fs.rmSync(at, { recursive: true, force: true });
        log(`  ${label} removed: ${name}`);
    }
    // The CommonJS marker the installer wrote beside its hook copies goes once nothing else is left there.
    // Review finding 14: it scopes EVERY .js in the folder, so while a file of the user's is left (their
    // own hook, or a stack copy they edited and so kept) it stays - taking it would break a CommonJS hook
    // in a "type": "module" project.
    const hooksDir = path.join(claudeDir, 'hooks');
    let left: string[] = [];
    try { left = fs.readdirSync(hooksDir).filter((f) => f !== 'package.json'); } catch { left = []; }
    if (!guard(path.join(hooksDir, 'package.json'))) log(`  hooks marker kept: package.json - ${OUTSIDE_WHY}`);
    else if (!left.length) commonJsScope({ dir: hooksDir, stackFiles: [], log });
    else if (isMarker(path.join(hooksDir, 'package.json'))) log(`  hooks marker kept: package.json - it scopes ${left.join(', ')}, left in .claude/hooks as yours`);
    const stackDirs = ['stack/rules', 'stack'].map((d) => path.join(path.dirname(claudeDir), '.alfred', d));
    for (const dir of [skillsDir, agentsDir, ...['skills', 'agents', 'rules', 'hooks'].map((d) => path.join(claudeDir, d)), ...stackDirs])
    {
        try { if (!fs.readdirSync(dir).length) fs.rmdirSync(dir); } catch { /* absent, or not ours to empty */ }
    }
}

// The stack's plugin rows (`rows`: every scope's, parsePluginList everyScope) at this install's scope. A
// dependency is refused while its dependent is installed, so a refusal is retried once the pass has
// taken everything else - as many passes as there are rows at most. A `foreign` name (plugins.foreignEntries) is the
// marketplace's own plugin, not the stack's, and is left installed.
export function removePlugins({ rows = [], market, scope, thirdParty = [], foreign = new Set(), cli, log = () => {}, note = () => {} }: { rows?: PluginRow[]; market: string; scope: string; thirdParty?: string[]; foreign?: { has(name: string): boolean }; cli: ClaudeCli; log?: Log; note?: Log }): { left: string[] }
{
    const ours = rows.filter((r) => r.marketplace === market && r.version && !foreign.has(r.name));
    let left: string[] = [];
    for (const r of ours)
    {
        const spec = `${r.name}@${r.marketplace}`;
        const at = r.scope || scope;
        if (at === scope && scope !== 'user') { if (!left.includes(spec)) left.push(spec); continue; }
        if (at === 'managed') log(`  ${spec} is installed at managed scope - your organization's managed settings own it, so it is not removed here; only an admin removes it`);
        else if (at === 'user') log(`  ${spec} is installed at user scope - every project on this account loads it, so it is not removed here: claude plugin uninstall ${spec} --scope user (or, for this project only: claude plugin disable ${spec} --scope project)`);
        else log(`  ${spec} is installed at ${at} scope, not this install's - not removed here: claude plugin uninstall ${spec} --scope ${at}`);
    }
    for (let pass = 0; pass < ours.length && left.length; pass++)
    {
        const next = left.filter((spec) =>
        {
            if (!cli(['plugin', 'uninstall', spec, '--scope', scope, '-y'], { quiet: true, expect: 'reported' })) return true;
            log(`  plugin uninstalled [${scope}]: ${spec}`);
            return false;
        });
        if (next.length === left.length) break;
        left = next;
    }
    for (const spec of left) note(`plugin uninstall failed: ${spec} - remove it by hand: claude plugin uninstall ${spec} --scope ${scope}`);
    for (const r of rows.filter((x) => thirdParty.includes(`${x.name}@${x.marketplace}`) && x.version))
        log(r.scope === 'managed'
            ? `  ${r.name}@${r.marketplace} (a third-party pick) is installed at managed scope - your organization's managed settings own it; only an admin removes it`
            : `  ${r.name}@${r.marketplace} (a third-party pick) is not removed - it may be in use on its own; if not: claude plugin uninstall ${r.name}@${r.marketplace} --scope ${r.scope || scope}`);
    return { left };
}

// Review finding 7: the MCP copy route's local- and user-scope registrations (the ledger's `mcpAt`), read
// from the account file (`readAt(scope)`, mcp.registrationsAt). A local one is this project's own, so it
// is removed through the CLI; a user-scope one serves every project on the account, so its command is
// printed and never run - the plugin rows' ruling. One changed since the stack registered it is the
// user's, kept and said. An account file that cannot be read removes nothing, and keeps the stamp.
export function removeScopedMcp({ mcpAt = {}, readAt, cli, log = () => {}, note = () => {} }: { mcpAt?: Record<string, Record<string, string>>; readAt(scope: string): ScopedRegistrations; cli: ClaudeCli; log?: Log; note?: Log }): void
{
    const printUser = (name: string): void => log(`  mcp ${name} is registered at user scope - every project on this account loads it, so it is not removed here: claude mcp remove ${name} -s user`);
    for (const scope of ['local', 'user'])
    {
        const managed = mcpAt[scope] || {};
        if (!Object.keys(managed).length) continue;
        const regs = readAt(scope);
        if (regs.state === 'unreadable')
        {
            if (scope === 'user') { Object.keys(managed).forEach(printUser); continue; }
            note(`${regs.file} could not be read - no local-scope registration of the stack's was removed (${Object.keys(managed).join(', ')}); fix the file and run uninstall again`);
            continue;
        }
        for (const [name, hash] of Object.entries(managed))
        {
            const entry = regs.servers[name];
            if (!entry) continue;
            if (entryHash(entry) !== hash) { log(`  mcp ${name}: kept - the ${scope}-scope registration changed since the stack registered it, so it is yours; if it should go: claude mcp remove ${name} -s ${scope}`); continue; }
            if (scope === 'user') { printUser(name); continue; }
            if (cli(['mcp', 'remove', name, '-s', 'local'], { quiet: true, expect: 'reported' })) log(`  mcp removed: ${name} (local scope)`);
            else note(`mcp remove failed: ${name} - remove it by hand: claude mcp remove ${name} -s local`);
        }
    }
}

// F26 (the 2026-10-28 workspace run): a rule a capture generated is no ledger row - the user may have edited it - so it
// outlived the uninstall and kept loading the docs it names. One that equals what its generator writes now goes; an
// edited one, one the generator would no longer write, and one no generator here can rebuild stay, each named.
// The one member of awareness-state-command.mts (the entry awareness-state.js loads) this file calls.
interface AwarenessState { composeAwarenessRule(options: { projectRoot: string; docs: string }): { text: string } }
export function removeGeneratedRules({ claudeDir, projectRoot, sourceDir, docsPath, log }: { claudeDir: string; projectRoot: string; sourceDir: string; docsPath: string; log: Log }): void
{
    const { GENERATED_FILES } = require('./selection.mts') as typeof import('./selection.mts');
    // The awareness rule of a root with a child carries the child-wins line; the record that says so may be gone by now.
    const { CHILD_WINS_LINE } = require('./native-rules-constants.mts') as typeof import('./native-rules-constants.mts');
    const norm = (text: unknown): string => String(text).replace(/\r\n/g, '\n').replace(`${CHILD_WINS_LINE}\n`, '').replace(/\n+$/, '\n');
    const generators: Record<string, () => string | string[] | null | undefined> = {
        // The retired marker's 3.3.0 text (the capture-awareness merge of 2026-10-29 took its doc-shapes section away),
        // so an unedited leftover still goes and an edited one is still named - and the text a 3.5.0 update re-spelled it
        // to on a project with no map (the 3.5.0 review, M4).
        'alfred-architecture': () => ['/capture-architecture', '/capture-awareness architecture'].map((by: string) => '---\ndescription: Project architecture capture marker - generated by ' // legacy
            + `${by}; edit via a re-run.\n---\n\nThe architecture docs are captured for this project - read them before a structural change.\n`),
        'alfred-awareness': () => (require(path.join(sourceDir, 'stack', 'skills', 'capture-awareness', 'scripts', 'awareness-state-command.mts')) as AwarenessState)
            .composeAwarenessRule({ projectRoot, docs: docsPath }).text,
    };
    const rulesDir = path.join(claudeDir, 'rules');
    for (const name of [...GENERATED_FILES].sort())
    {
        const file = path.join(rulesDir, `${name}.md`);
        let text: string;
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        if (!generators[name]) { log(`  kept: .claude/rules/${name}.md - no generator to compare it with`); continue; }
        const expected = generators[name]();
        if (expected === null || expected === undefined) log(`  kept: .claude/rules/${name}.md - its generator writes nothing here now`);
        else if (Array.of<string>().concat(expected).some((one) => norm(text) === norm(one))) { fs.rmSync(file, { force: true }); log(`  rule removed: ${name} (generated)`); }
        else log(`  kept: .claude/rules/${name}.md - edited since it was generated`);
    }
    // Emptied folders go, as removeManagedFiles leaves them (R10) - else an empty rules/ keeps .claude/ on disk.
    try { if (!fs.readdirSync(rulesDir).length) fs.rmdirSync(rulesDir); } catch { /* none, or the user's files are there */ }
}

// The session status files session-status.mts writes in every install: `<data root>/state/sessions/status/<id>.json` (the kept
// data root and the one the hook writes to, no exclude line covers them) and, from an older release, `.claude/session-inspector/status/<id>.json`
// under the project root and each folder its list names, with the exclude pair it added to the common git dir's
// `info/exclude` (audit 2026-11-03 SYS-03). That module owns every shape, so it takes them back; only the status files,
// folders it leaves empty and the pairs it added go - session-inspector's own files and the user's exclude lines stay.
export function removeSessionStatus({ projectRoot, dataRoot, log = () => {}, note = () => {}, deps = {} }: { projectRoot: string; dataRoot?: string | undefined; log?: Log; note?: Log; deps?: StatusDeps }): void
{
    let status: typeof import('../../stack/hooks/session-status.mts');
    try { status = require(path.join(import.meta.dirname, '..', '..', 'stack', 'hooks', 'session-status.mts')) as typeof import('../../stack/hooks/session-status.mts'); }
    catch (e) { note(`session status: not removed - the module could not be loaded (${(e as Error).message})`); return; }
    const got = status.removeStatus(projectRoot, { env: { CLAUDE_PROJECT_DIR: projectRoot }, uptime: () => 0, ...deps, ...(dataRoot && dataRoot !== '.alfred' ? { dataRoot } : {}) });
    const rel = (p: string): string => path.relative(projectRoot, p).split(path.sep).join('/');
    if (got.files) log(`  session status: ${got.files} file${got.files === 1 ? '' : 's'} removed${got.folders.length ? `, and the emptied ${got.folders.map(rel).join(', ')}` : ''}`);
    if (got.late) note(`session status: the exclude clean-up was cut short at the time limit (${got.late} folder${got.late === 1 ? '' : 's'} not reached) - run uninstall again to finish it`);
    if (got.lines) log(`  .git/info/exclude: ${got.lines} line${got.lines === 1 ? '' : 's'} the stack added removed (# alfred-code: session-inspector status files); your own lines stay`);
}

// The same take, run by the install and the update: the folders an older release wrote go at once, with the session
// start's 25 h guard - a root file younger than that may belong to a running session, so it stays for the next session
// start, which sweeps it. Fail-open: a load failure, a throw and a cut-short pass are log lines, never `note()` - a note
// counts a failure, and the installer's 'step(s) reported a failure' line then skips the whole cascade.
export function sweepSessionStatus({ projectRoot, dataRoot, log = () => {}, note = () => {}, deps = {} }: { projectRoot: string; dataRoot?: string | undefined; log?: Log; note?: Log; deps?: StatusDeps }): void
{
    try
    {
        let status: typeof import('../../stack/hooks/session-status.mts');
        try { status = require(path.join(import.meta.dirname, '..', '..', 'stack', 'hooks', 'session-status.mts')) as typeof import('../../stack/hooks/session-status.mts'); }
        catch (e) { log(`  session status: not swept - the module could not be loaded (${(e as Error).message}) - the next session start sweeps them`); return; }
        const got = status.removeStatus(projectRoot, { env: { CLAUDE_PROJECT_DIR: projectRoot }, uptime: () => 0, ...deps, ...(dataRoot && dataRoot !== '.alfred' ? { dataRoot } : {}) }, { rootMinAgeMs: status.SWEEP_ROOT_MIN_AGE_MS });
        const rel = (p: string): string => path.relative(projectRoot, p).split(path.sep).join('/');
        if (got.files) log(`  session status: ${got.files} old status file${got.files === 1 ? '' : 's'} removed from the old .claude/session-inspector/status folders${got.folders.length ? `, and the emptied ${got.folders.map(rel).join(', ')}` : ''}`);
        if (got.lines) log(`  .git/info/exclude: ${got.lines} line${got.lines === 1 ? '' : 's'} the stack added removed (# alfred-code: session-inspector status files); your own lines stay`);
        if (got.bases) log(`  session status: ${got.bases} old status folder${got.bases === 1 ? '' : 's'} kept - a file under 25 h old may belong to a running session; the next session start removes it`);
        if (got.late) log(`  session status: the exclude clean-up was cut short at the time limit (${got.late} folder${got.late === 1 ? '' : 's'} not reached) - run /alfred-code:update again to finish it`);
    }
    catch (e) { log(`  session status: not swept - ${(e as Error).message} - the next session start sweeps them`); }
}

// D8: each agent folder's `.gitignore` while it holds one of the stack's texts byte for byte (anything else is the project's),
// then `.cursor` itself when the stamp says the stack made it and nothing else is in it.
// `folders`: the ones to take, every agent folder unless a caller (remove-nested, for `.cursor`) names fewer.
// A `.gitignore`, or a `.cursor`, that cannot be removed (for `.cursor`, a reason other than 'not empty' or 'gone') goes to `note`, so the caller keeps its stamp.
export function removeAgentFolders({ projectRoot, claudeDir, created = [], log = () => {}, note = () => {}, folders = FOLDERS }: { projectRoot: string; claudeDir: string; created?: string[]; log?: Log; note?: Log; folders?: readonly string[] }): void
{
    for (const folder of folders)
    {
        const dir = folderDir(projectRoot, claudeDir, folder);
        // A link at the folder, or no folder, is left whole: nothing behind a link is read or removed. A look that fails reads as a no.
        let seen: fs.Stats | undefined;
        try { seen = fs.lstatSync(dir, { throwIfNoEntry: false }); } catch { continue; }
        if (seen === undefined || !seen.isDirectory()) continue;
        const file = path.join(dir, IGNORE_FILE);
        // The `.gitignore` is read only where it is a regular file: a link there is the project's, and so is what it points at.
        let have = null;
        try { if (fs.lstatSync(file).isFile()) have = fs.readFileSync(file, 'utf8'); } catch { /* none */ }
        if (isStackTextIn(folder, have))
        {
            // A folder that cannot be written keeps the file and reaches `note`, so the caller keeps its stamp.
            try
            {
                fs.rmSync(file, { force: true });
                log(`  ${folder}/${IGNORE_FILE} removed`);
            }
            catch (err) { note(`${folder}/${IGNORE_FILE} could not be removed (${(err as NodeJS.ErrnoException).code || (err as Error).message}) - remove it by hand`); }
        }
        if (folder === FOLDER.cursor && created.includes(folder))
            try { fs.rmdirSync(dir); log(`  ${folder} removed - the stack made it and it is empty`); }
            catch (err)
            {
                const code = (err as NodeJS.ErrnoException).code;
                if (code !== 'ENOTEMPTY' && code !== 'EEXIST' && code !== 'ENOENT') note(`${folder} could not be removed (${code || (err as Error).message})`);   // ENOTEMPTY, EEXIST: holds your files; ENOENT: gone
            }
    }
}

// `node uninstall.js seed <project root>` - seedPlan over the stamp's ledger, nothing written: one
// `instructions-seed: <path> unedited|edited` line per seed, or `instructions-seed: none` (no stamp, no ledger, no seed).
if (IS_MAIN)
{
    (require('../../stack/hooks/hook-prelude.mts') as typeof import('../../stack/hooks/hook-prelude.mts')).blockingStdio();
    const [cmd, root = '.'] = process.argv.slice(2);
    if (cmd !== 'seed') { process.stderr.write('usage: node uninstall.js seed <project root>\n'); process.exit(2); }
    const stamp = require('./stamp-command.mts') as typeof import('./stamp-command.mts');
    const projectRoot = path.resolve(root);
    const file = stamp.stampFiles({ projectRoot }).read;
    const ledger = file ? stamp.readLedger(file) : null;
    const plans = ledger ? seedPlan({ projectRoot, files: ledger.files || {}, instructionsKind: stamp.readInstructionsFile(file) }) : [];
    process.stdout.write(plans.length ? plans.map((p) => `instructions-seed: ${p.rel} ${p.state}\n`).join('') : 'instructions-seed: none\n');
}
