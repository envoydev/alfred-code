// REMOVE-NESTED - the stack's own files out of an install that sits in a plain subfolder of the same git repository
// (workspace.js `remove-nested`; update offers it on a `nested:` row).
//
// The installer's `uninstall` is never run for this: the installer resolves the project root to the git TOP, so it would
// take out the repository's own install. Every step below takes the nested folder as the project root and `<folder>/.claude`
// as the claude dir, and touches only what that folder's OWN stamp records, at the hash it recorded:
//   a. its links             b. its stack copies (skills, seats, rules, ledgered files)   c. its generated rules
//   d. the stack's keys in its own settings.json and settings.local.json                 e. its mode block, only where
//   the mode file is its own (inside a repository Claude Code keeps that file at the top)  f. its stamp
//   g. the emptied folders .claude/{skills,agents,hooks,rules} and .claude
// Also the stamp's own rows in that folder: its `.mcp.json` entries (the file only, never a `claude mcp` call), its
// `mcp-denied` rows in its settings files, and its tool-ignore blocks.
// Nothing reaches outside the folder (2026-11-19 review): `check` refuses a folder whose `.claude`, `.alfred`, settings files,
// `.mcp.json` or ignore files are a link or resolve outside it, and every delete and write passes `nested-guard.mts`.
// Never touched: any `claude plugin` / `claude mcp` call, the account, git's info/exclude, a workspace record, the data
// root (`.alfred`, but for the store copies the stamp records), the instruction file, a copy edited since it was written,
// and any file the stamp does not record. A step that fails is a `!!` line, the others run, and the stamp stays then.
import fs from 'node:fs';
import path from 'node:path';
import * as copyModule from './copy.mts';
import * as linksModule from './links.mts';
import * as mcpModule from './mcp.mts';
import * as settingsModule from './settings.mts';
import * as stampModule from './stamp-command.mts';
import * as workspaceModule from './workspace.mts';
import { ENUMS } from './args.mts';
import * as guarding from './nested-guard.mts';
import { OUTSIDE_WHY } from './nested-constants.mts';
import * as modes from './modes.mts';
import * as toolIgnores from './tool-ignores.mts';
import * as uninstall from './uninstall-command.mts';
import * as runtime from './runtime.mts';
import { FOLDER_CURSOR, LOG as CURSOR_LOG } from './cursor-rules/constants.mts';
import { removeCursorRules } from './cursor-rules/effects.mts';
import { ownExcludeLines } from './cursor-rules/exclude.mts';

type Log = (line: string) => void;
type Exec = (bin: string, argv: string[], options: Record<string, unknown>) => string | Buffer;
// The ledger a stamp recorded; the guard's own type, with the two kinds this file reads. `check` has refused a stamp with no ledger by then.
type Ledger = Parameters<typeof guarding.ledgerWithout>[0] & { files?: Record<string, string>; mcp?: Record<string, string> };
interface LinkRow { path: string; kind: string; hash: string }
interface LibraryRead { skills: Record<string, string>; agents: Record<string, string>; rules: Record<string, string> }
interface Segments { why: string; parts?: undefined }
interface Named { why?: undefined; parts: string[] }
interface Refused { why: string; nested?: undefined; file?: undefined; rel?: undefined }
interface Checked { why?: undefined; nested: string; file: string; rel: string }
interface CheckOptions { root: string; rel: unknown; exec?: Exec | undefined }
interface RemoveOptions { nested: string; file: string; rel: string; sourceDir: string; shippedDeny: string[]; out: Log }
// The stack's CommonJS modules have inferred types that do not hold here: the members this file uses.
interface StampApi
{
    stampFiles(at: { projectRoot: string }): { read: string | null; write: string };
    readLedger(file: string): Ledger;
    readLibrary(file: string): LibraryRead | null;
    readLinks(file: string): LinkRow[];
    readToolIgnores(file: string): Record<string, string>;
    readCursorRules(file: string): Record<string, string>;
    readCreatedDirs(file: string): string[];
    readInstructionsFile(file: string): string;
    readStampScope(file: string): string;
    readMcpDenied(file: string): { scope: string; name: string }[];
}
interface LinksApi
{
    homeOf(projectRoot: string, kind: string, options: { write: boolean }): { dir: string };
    removeLinks(options: { projectRoot: string; record: LinkRow[]; log: Log }): void;
}
interface SettingsApi
{
    applyMcpDeny(options: { file: string; lift: string[]; log: Log; note: Log }): void;
    removeManagedSettings(options: { claudeDir: string; ledger: Ledger; shippedDeny: string[]; mcpRemoved: string[]; scope: string; skip: string[]; log: Log; note: Log }): void;
}
interface CopyApi { stampedDocsRoot(projectRoot: string): string | null }
interface McpApi { removeManagedMcp(options: { mcpFile: string; managed?: Record<string, string> | undefined; log: Log; note: Log }): { removed: string[] } }
interface WorkspaceApi { sameRepo(childRoot: string, parentRoot: string, options: { exec?: Exec | undefined }): boolean }

const stampLayer = stampModule as unknown as StampApi;
const links = linksModule as unknown as LinksApi;
const settings = settingsModule as unknown as SettingsApi;
const copy = copyModule as unknown as CopyApi;
const mcp = mcpModule as unknown as McpApi;
const workspace = workspaceModule as unknown as WorkspaceApi;

const PREFIX = 'remove-nested';
const STACK_FOLDERS = Object.freeze(['skills', 'agents', 'hooks', 'rules']);
const KEEP_INSTRUCTION_FILE = 'keep';
const LINE = Object.freeze({
    copyKept: /^\s+(\S+) (.+?): kept - (.+)$/,
    pathKept: /^\s+(\S+): kept(?: on your answer)? - (.+)$/,
    generatedKept: /^\s+kept: (\S+) - (.+)$/,
    linkKept: /^\s+\S+ kept: (\S+) - (.+)$/,
    markerKept: /^\s+hooks marker kept: (\S+) - (.+)$/,
    settingsKept: /^\s+(settings(?:\.local)?\.json)(?: env)?: (\S+) kept - (.+)$/,
    removed: /^\s+(?:skill|agent|rule|file|hook|mcp) removed: /,
    cursorRemoved: /^\s*cursor rule removed: /,
    cursorKept: /^\s*cursor rule kept: (\S+) - (.+)$/,
    // A developer's own agents value left on purpose (no literal, or a file that is not the run's to write) is kept, never an unfinished step.
    ownValueKept: /^\s+!! (settings\.local\.json) env: (ALFRED_CODE_AGENTS) kept - (.+)$/,
    problem: /^\s+!! /,
});

const LEFTOVER_CAP = 20;
const LEFTOVER_WHY = 'not in the stamp, or edited since - yours';
const DATA_ROOT_WHY = 'the data root stays: its docs, state and your own files';

const isDir = (p: string): boolean => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const isLink = (p: string): boolean => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };
const realOf = (p: string): string | null => { try { return fs.realpathSync.native(p); } catch { return null; } };
const toPosix = (p: string): string => p.split(path.sep).join('/');

// The refusal for a `--path` before any file is looked at, or the segments it names.
function segmentsOf(rel: unknown): Segments | Named
{
    if (typeof rel !== 'string' || !rel || rel.includes('\0')) return { why: '--path <rel> is required' };
    if (path.isAbsolute(rel) || path.win32.isAbsolute(rel) || rel.startsWith('/')) return { why: `--path ${rel} is absolute - name a folder below --root` };
    const parts = rel.split(/[\\/]/).filter((s) => s && s !== '.');
    if (parts.includes('..')) return { why: `--path ${rel} climbs out of --root` };
    return { parts };
}

// What stands in the way of removing `rel` below `root`: { why } or { nested, file, rel } - the real folder, its stamp and
// the rel as written. The checks, in order: the spelling, the folder is the root, no stamp, not the same git repository.
export function check({ root, rel, exec }: CheckOptions): Refused | Checked
{
    const named = segmentsOf(rel);
    if (named.parts === undefined) return { why: named.why };
    const rootReal = realOf(root);
    const shown = named.parts.join('/') || '.';
    if (!named.parts.length) return { why: `${rel} is the root itself - its install is removed by /alfred-code:uninstall, never here` };
    // The JavaScript let `path.join(null, ...)` throw this for a root that is not there.
    if (rootReal === null) throw new TypeError('The "path" argument must be of type string. Received null');
    const spelled = path.join(rootReal, ...named.parts);
    const nested = realOf(spelled);
    if (!nested || !isDir(nested)) return { why: `${shown} holds no Alfred install - no stamp there` };
    if (nested === rootReal) return { why: `${shown} is the root itself - its install is removed by /alfred-code:uninstall, never here` };
    if (nested !== spelled) return { why: `${shown} is ${toPosix(path.relative(rootReal, nested))} on disk, or outside --root - name the real folder below it` };
    const claudeDir = path.join(nested, '.claude');
    if (isLink(claudeDir)) return { why: `${shown}/.claude is a link to ${guarding.pointsAt(claudeDir)} - nothing is removed through one` };
    const file = stampLayer.stampFiles({ projectRoot: nested }).read;
    if (!file) return { why: `${shown} holds no Alfred install - no stamp there` };
    if (!workspace.sameRepo(nested, rootReal, { exec })) return { why: `${shown} is a project with its own git repository, or outside this one - run /alfred-code:update there` };
    if (!stampLayer.readLedger(file)) return { why: `${shown}'s stamp predates the install ledger, so what the stack wrote there cannot be told apart from your files - run /alfred-code:update there once` };
    const stampRel = toPosix(path.relative(nested, file));
    const reaches = guarding.refusal({ nested, rel: shown, extra: [stampRel, ...Object.keys(stampLayer.readToolIgnores(file))] });
    if (reaches) return { why: reaches };
    return { nested, file, rel: shown };
}

// One log collector per step: the kept lines it reports, the removals it counts, the problems it names.
function collector({ nested, rel }: { nested: string; rel: string }): { state: { kept: string[]; removed: number; problems: string[] }; log: (raw: unknown) => void } {
    const state: { kept: string[]; removed: number; problems: string[] } = { kept: [], removed: 0, problems: [] };
    const at = (p: string): string => `${rel}/${p.replace(/^\.\//, '')}`;
    const keep = (p: string, why: string): number => state.kept.push(`${PREFIX}: ${rel} kept ${at(p)} - ${why}`);
    const claude = (p: string): string => `.claude/${p}`;
    const log = (raw: unknown): void =>
    {
        const line = String(raw);
        let m: RegExpExecArray | null;
        if ((m = LINE.ownValueKept.exec(line))) keep(claude(m[1] ?? ''), `env.${m[2] ?? ''} ${m[3] ?? ''}`);
        else if (LINE.problem.test(line)) state.problems.push(line.replace(/^\s+!! /, ''));
        else if (LINE.removed.test(line) || LINE.cursorRemoved.test(line)) state.removed += 1;
        else if ((m = LINE.cursorKept.exec(line))) keep(m[1] ?? '', m[2] ?? '');
        else if ((m = LINE.settingsKept.exec(line))) keep(claude(m[1] ?? ''), `${m[2] ?? ''}: ${m[3] ?? ''}`);
        else if ((m = LINE.markerKept.exec(line))) keep(claude(`hooks/${m[1] ?? ''}`), m[2] ?? '');
        else if ((m = LINE.linkKept.exec(line))) keep(m[1] ?? '', m[2] ?? '');
        else if ((m = LINE.generatedKept.exec(line))) keep(m[1] ?? '', m[2] ?? '');
        else if ((m = LINE.copyKept.exec(line))) keep(keptPath(nested, m[1] ?? '', m[2] ?? ''), m[3] ?? '');
        else if ((m = LINE.pathKept.exec(line))) keep(m[1] ?? '', m[2] ?? '');
    };
    return { state, log };
}

// Where an item `uninstall.js` named as `<kind> <name>` sits in the nested folder, for the kept line.
function keptPath(nested: string, kind: string, name: string): string
{
    const table: Record<string, [string, ...string[]]> = {
        skill: [`.claude/skills/${name}`, `.alfred/stack/skills/${name}`],
        agent: [`.claude/agents/${name}.md`, `.claude/agents/${name}`, `.alfred/stack/agents/${name}`, `.alfred/stack/agents/${name}.md`],
        rule: [`.alfred/stack/rules/${name}.md`, `.claude/rules/${name}.md`],
        hook: [`.claude/hooks/${name}`],
        mcp: ['.mcp.json'],
        file: [`.claude/${name}`],
    };
    const candidates: [string, ...string[]] = table[kind] || [`.claude/${name}`];
    return candidates.find((p) => fs.existsSync(path.join(nested, ...p.split('/')))) || candidates[0];
}

// Every file still under `dir`, as paths below `base`; a link counts as one.
function filesUnder(dir: string, base: string): string[]
{
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
    catch { return []; }
    return entries.flatMap((d) => (d.isDirectory() && !d.isSymbolicLink() ? filesUnder(path.join(dir, d.name), base) : [toPosix(path.relative(base, path.join(dir, d.name)))]));
}

// The kept lines no step named: what is left in the nested `.claude`, the root files the stamp's rows reach (`extra`:
// `.mcp.json`, the tool-ignore files) and the data root.
function leftoverLines({ nested, rel, known, extra = [] }: { nested: string; rel: string; known: string[]; extra?: string[] }): string[]
{
    const mine = (p: string): string => `${PREFIX}: ${rel} kept ${rel}/${p} - ${LEFTOVER_WHY}`;
    const left = [...filesUnder(path.join(nested, '.claude'), nested), ...extra.filter((p) => fs.lstatSync(path.join(nested, p), { throwIfNoEntry: false }))].map(mine)
        .filter((line) => !known.some((k) => k.startsWith(`${line.slice(0, line.indexOf(' - '))} - `)));
    const shown = left.slice(0, LEFTOVER_CAP);
    if (left.length > shown.length) shown.push(`${PREFIX}: ${rel} kept ${left.length - shown.length} more file(s) under ${rel}/.claude - ${LEFTOVER_WHY}`);
    if (isDir(path.join(nested, '.alfred'))) shown.push(`${PREFIX}: ${rel} kept ${rel}/.alfred - ${DATA_ROOT_WHY}`);
    return shown;
}

function removeFile(file: string, log: Log): boolean
{
    try { fs.rmSync(file, { force: true }); return true; }
    catch (e) { log(`  !! ${path.basename(file)} could not be removed (${(e as NodeJS.ErrnoException).code || (e as Error).message})`); return false; }
}

const SETTINGS_FILES = Object.freeze(['settings.json', 'settings.local.json'] as const);

// True when nothing is at the path: absent, or a folder on the way is a file (ENOTDIR). Any other failure (EACCES) cannot say it is gone.
function fileIsGone(file: string): boolean
{
    try { return fs.lstatSync(file, { throwIfNoEntry: false }) === undefined; }
    catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOTDIR'; }
}

// The stack's own `.cursor/.gitignore` (byte for byte) and then `.cursor` itself, where the stamp says the stack made it and it is empty:
// the uninstall's agent-folder removal, for `.cursor` only. A link at `.cursor`, or a path the guard refuses, is left. The Cursor rule
// removal has taken `.cursor/rules` already; a folder that still holds files is left without a word.
function removeCursorFolder({ nested, created, canRemove, log, note }: { nested: string; created: string[]; canRemove: (target: string) => boolean; log: Log; note: Log }): void
{
    const folder = path.join(nested, FOLDER_CURSOR);
    if (isLink(folder) || !isDir(folder)) return;
    if (!canRemove(folder) || !canRemove(path.join(folder, '.gitignore'))) { log(CURSOR_LOG.keptOutside(FOLDER_CURSOR)); return; }
    uninstall.removeAgentFolders({ projectRoot: nested, claudeDir: path.join(nested, '.claude'), created, log, note, folders: [FOLDER_CURSOR] });
}

// Steps a-g over `nested`; `out(line)` prints. Returns the exit code: 0, or 1 when a step reported a problem.
export function removeNested({ nested, file, rel, sourceDir, shippedDeny, out }: RemoveOptions): number
{
    const claudeDir = path.join(nested, '.claude');
    const ledger = stampLayer.readLedger(file);
    const library = stampLayer.readLibrary(file) || {};
    const record = stampLayer.readLinks(file);
    const toolRecord = stampLayer.readToolIgnores(file);
    const instructionsKind = stampLayer.readInstructionsFile(file);
    const rawScope = stampLayer.readStampScope(file).toLowerCase();
    const scope = rawScope === 'global' ? 'user' : ENUMS.scope.values.includes(rawScope) ? rawScope : 'project';
    // Read before the steps: the generated-rules step needs the docs root the docs-root rule names, and a stack-copies step removes that rule.
    const docsPath = copy.stampedDocsRoot(nested) || '.alfred/docs';
    const home = (kind: string): string => links.homeOf(nested, kind, { write: false }).dir;
    const { state, log } = collector({ nested, rel });
    const guard = guarding.guardFor(nested);
    const failures = [];
    const step = (name: string, run: () => void): void =>
    {
        try { run(); }
        catch (e) { failures.push(`${PREFIX}: ${rel} - ${name} failed: ${(e as Error).message}`); }
    };
    const note = (m: string): number => failures.push(`${PREFIX}: ${rel} - ${m}`);
    const at = (name: string): string => path.join(nested, ...name.split('/'));
    // A file the removal would write that does not pass the guard is named and left; true when it may be touched.
    const mayWrite = (name: string): boolean =>
    {
        if (guard.canWrite(at(name))) return true;
        if (fs.lstatSync(at(name), { throwIfNoEntry: false })) log(`  kept: ${name} - ${OUTSIDE_WHY}`);
        return false;
    };

    let linksRemoved = 0;
    step('links', () =>
    {
        const mine = record.filter((e) => guard.canRemove(path.join(claudeDir, e.path)));
        record.filter((e) => !mine.includes(e)).forEach((e) => log(`  link kept: .claude/${e.path} - ${OUTSIDE_WHY}`));
        const before = mine.filter((e) => fs.lstatSync(path.join(claudeDir, e.path), { throwIfNoEntry: false }));
        links.removeLinks({ projectRoot: nested, record: mine, log });
        linksRemoved = before.filter((e) => !fs.lstatSync(path.join(claudeDir, e.path), { throwIfNoEntry: false })).length;
    });
    step('stack copies', () => uninstall.removeManagedFiles({
        claudeDir, skillsDir: home('skills'), agentsDir: home('agents'), library, files: ledger.files || {}, instructionsKind, seed: KEEP_INSTRUCTION_FILE, guard: guard.canRemove, log,
    }));
    step('generated rules', () =>
    {
        if (!guard.canEnter(path.join(claudeDir, 'rules'))) { log(`  kept: .claude/rules - ${OUTSIDE_WHY}`); return; }
        uninstall.removeGeneratedRules({ claudeDir, projectRoot: nested, sourceDir, docsPath, log });
    });
    const excludeLeft: string[] = [];
    step('cursor rules', () =>
    {
        const left = removeCursorRules({ projectRoot: nested, record: stampLayer.readCursorRules(file), created: stampLayer.readCreatedDirs(file), scope, rt: runtime, excludes: false, guard: guard.canRemove, log });
        if (left.failed) note('a Cursor rule file or its folder could not be removed');
        removeCursorFolder({ nested, created: left.created, canRemove: guard.canRemove, log, note });
        // Git's exclude file is the repository's, never this folder's: a local install's own lines are named, for the user to remove.
        if (scope !== 'local') return;
        for (const { name, line } of ownExcludeLines({ projectRoot: nested, rt: runtime }) ?? [])
            if (fileIsGone(path.join(nested, '.cursor', 'rules', `${name}.mdc`))) excludeLeft.push(`${PREFIX}: ${rel} ${CURSOR_LOG.excludeLeft(line)}`);
    });
    let mcpRemoved: string[] = [];
    step('mcp file', () =>
    {
        if (!Object.keys(ledger.mcp || {}).length || !mayWrite('.mcp.json')) return;
        mcpRemoved = mcp.removeManagedMcp({ mcpFile: at('.mcp.json'), managed: ledger.mcp, log, note }).removed;
    });
    step('mcp-denied rows', () =>
    {
        for (const where of ['local', 'project'])
        {
            const names = stampLayer.readMcpDenied(file).filter((e) => e.scope === where).map((e) => e.name);
            const name = SETTINGS_FILES[where === 'local' ? 1 : 0];
            if (names.length && mayWrite(`.claude/${name}`)) settings.applyMcpDeny({ file: path.join(claudeDir, name), lift: names, log, note });
        }
    });
    step('settings', () =>
    {
        const blocked = SETTINGS_FILES.filter((name) => !mayWrite(`.claude/${name}`) && fs.lstatSync(path.join(claudeDir, name), { throwIfNoEntry: false }));
        settings.removeManagedSettings({ claudeDir, ledger: guarding.ledgerWithout(ledger, blocked), shippedDeny, mcpRemoved, scope, skip: blocked, log, note });
    });
    step('tool ignores', () =>
    {
        const mine = Object.fromEntries(Object.entries(toolRecord).filter(([name]) => mayWrite(name)));
        toolIgnores.removeToolIgnores({ projectRoot: nested, record: mine, log, note });
    });
    step('mode block', () =>
    {
        // Inside a repository Claude Code keeps the mode file at the top: not this folder's, so it is never touched here.
        if (modes.ownsModeFile(nested) && mayWrite('.claude/settings.local.json')) modes.remove({ projectRoot: nested, log });
    });
    failures.push(...state.problems.map((p) => `${PREFIX}: ${rel} - ${p}`));
    // The stamp goes only when every step before it finished, so a re-run finishes what this one could not.
    // A path the guard skipped keeps the stamp too: a re-run finds what is left.
    const skipped = state.kept.filter((l) => l.endsWith(` - ${OUTSIDE_WHY}`)).length;
    if (!failures.length && !skipped && guard.canRemove(file)) removeFile(file, (l) => failures.push(`${PREFIX}: ${rel} -${l.replace(/^\s+!!/, '')}`));
    for (const failure of failures) out(`!! ${failure}`);
    if (failures.length && fs.existsSync(file)) out(`${PREFIX}: ${rel} kept ${rel}/.claude/${path.basename(file)} - a step above did not finish; run the removal again`);
    for (const folder of [...STACK_FOLDERS.map((f) => path.join(claudeDir, f)), claudeDir])
    {
        try { if (guard.canRemove(folder) && fs.readdirSync(folder).length === 0) fs.rmdirSync(folder); } catch { /* absent, or not empty: not ours to remove */ }
    }
    out(`${PREFIX}: ${rel} - ${state.removed + linksRemoved} stack file(s) removed`);
    state.kept.forEach((l) => out(l));
    excludeLeft.forEach((l) => out(l));
    const extra = [...(Object.keys(ledger.mcp || {}).length ? ['.mcp.json'] : []), ...Object.keys(toolRecord)];
    leftoverLines({ nested, rel, known: state.kept, extra }).forEach((l) => out(l));
    if (skipped) out(`${PREFIX}: not done ${rel} - ${skipped} path(s) ${OUTSIDE_WHY} were left; the stamp stays so a re-run finds them`);
    else out(`${PREFIX}: done ${rel}`);
    return failures.length || skipped ? 1 : 0;
}

