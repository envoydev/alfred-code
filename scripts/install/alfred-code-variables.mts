// The installer command's variables steps: the old variables file becomes variables.json, then where this run keeps the stack's variables.
import fs from 'node:fs';
import path from 'node:path';
import * as copy from './copy.mts';
import * as docs from './docs.mts';
import * as workspace from './workspace.mts';
import * as variables from './variables.mts';
import { GIT_TIMEOUT_MS } from './variables-constants.mts';
import { convertVariables } from './variables-convert-step.mts';
import { renamedRows } from './variables-convert.mts';
import { normaliseValue } from './versioning/rank.mts';
import { KEY as DOCS_VERSIONING_KEY } from './versioning/constants.mts';
import { readJson } from './json-file.mts';
import * as layout from '../../stack/hooks/layout.mts';
import { rewriteOwnLine } from '../git-hygiene-command.mts';
import type { Ctx, CtxFor, EnvRow } from './alfred-code-types.mts';
import { relPosix } from '../core/paths.mts';

// This run's project is a child joined to a workspace (workspace.envPlan, set by variablesStep).
export const isLinkedChild = (ctx: Ctx): boolean => Boolean(ctx.childEnv && ctx.childEnv.linked);

// An earlier git-hygiene line becomes its pair, with the re-include of the variables file(s) the root holds (git-hygiene/effects.mts rewriteOwnLine).
// Returns why it could not and the file that failed (spelled from the project root, null where the error names none), else null (a caller that
// must not go on without the lines stops on it, and names that file). A file the writer refuses (a link, a read-only file) is a failure the same way:
// its lines are not written, so a caller that needs them stops. One refusal is no stop: a link at the project's own .gitignore, which git does not read,
// so its old line hides nothing and the missing re-include changes nothing (a linked info/exclude is read by git, and stops). Each refused file is
// noted once per run, whichever step asks first.
function rewriteOwnLines(ctx: Ctx, root: string): { why: string, file: string | null, op: 'read' | 'write' } | null
{
    const refused: { why: string, file: string | null, op: 'write' }[] = [];
    const left = (f: string, why: string, link: boolean): void =>
    {
        const rel = relPosix(ctx.projectRoot, f);
        if (!(link && f === path.join(ctx.projectRoot, '.gitignore'))) refused.push({ why, file: rel, op: 'write' });
        const told = ctx.ignoreRefusalsTold ??= new Set<string>();
        if (told.has(f)) return;
        told.add(f);
        ctx.note(`${rel}: the earlier ${root}/ ignore line was not rewritten (${why}) - it stays`);
    };
    try { for (const f of rewriteOwnLine({ projectRoot: ctx.projectRoot, root, onRefused: left })) ctx.log(`  variables: ${relPosix(ctx.projectRoot, f)} - the /${root}/ lines now ignore /${root}/* and re-include the variables file, so git tracks the stack's variables`); }
    catch (err)
    {
        ctx.note(`the earlier ${root}/ ignore line could not be rewritten (${(err as Error).message})`);
        const file = (err as { file?: unknown }).file;
        return { why: (err as Error).message, file: typeof file === 'string' ? relPosix(ctx.projectRoot, file) : null, op: (err as { op?: unknown }).op === 'read' ? 'read' : 'write' };
    }
    return refused[0] ?? null;
}

// The line a user adds to let git see the new variables file: where the rule that hides it lives decides the file and the spelling. `source` is
// the rule's file from the repository's top, so the target is spelled from the top too (`prefix`: the project's folder in the repo, '' at the top).
// Null where the prefix cannot be read (git missing, an error, a timeout after 5 s): the caller then gives no advice.
export function reincludeAdvice(ctx: Ctx, root: string, source: string | undefined): { line: string, file: string } | null
{
    let prefix = '';
    try { prefix = String(ctx.rt.execCommand('git', ['rev-parse', '--show-prefix'], { cwd: ctx.projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: GIT_TIMEOUT_MS })).trim(); }
    catch { return null; }
    const target = `${prefix}${root}/${layout.VARIABLES_FILE}`;
    const src = String(source || '').replace(/\\/g, '/');
    const dir = src === '.gitignore' ? '' : src.endsWith('/.gitignore') ? src.slice(0, -'/.gitignore'.length) : null;
    return { line: dir && target.startsWith(`${dir}/`) ? `!/${target.slice(dir.length + 1)}` : `!/${target}`, file: src || 'the .gitignore that holds the rule' };
}

// The ledger rows of keys the conversion renamed move to the new spelling, by the state on disk (renamedRows): the settings pass matches a row by its
// key, so a seed the stack wrote under the old name would else read as the user's own. It runs on any run that holds variables.json, so a stamp
// left behind by a crash or a failed rename is mended later, and a run with nothing to move changes nothing.
function moveRenamedRows(ctx: Ctx, json: string): void
{
    const rows = ctx.ledger?.env?.[layout.VARIABLES_LEDGER];
    const held = layout.readVariables(json);
    if (!rows || !held || held.malformed) return;
    for (const [next, old] of renamedRows(rows, held.values, layout.OLD_KEYS)) { rows[next] = rows[old] as string; delete rows[old]; }
}

// THE UPDATE STEP OF THE VARIABLES FILE'S MOVE (variables-json spec, 'The update step'), right before variablesStep: this checkout's old
// dotenv file becomes variables.json, or merges into the one beside it (variables-convert-step.mts), so variablesStep and every later pass see the converted file. At project and
// user scope git must see the new file, so the stack's re-include lines are written FIRST (rewriteOwnLine, then the data root's own
// .gitignore with both names while the old file stands) and `git check-ignore` decides. At those scopes the stack's own text always re-includes
// variables.json, so any ignored verdict - or a lines write that failed, or a git that cannot answer - leaves the old file for this run (fail
// closed) and the next run tries again. A main worktree's file is converted only by a run in that worktree: this looks at
// <project root>/<data root> alone. Skipped on --print-plan and uninstall.
export function convertVariablesStep(ctx: Ctx): void
{
    if (ctx.args.printPlan || ctx.args.action === 'uninstall') return;
    const root = ctx.dataInfo.root;
    const dataDir = path.join(ctx.projectRoot, ...root.split('/'));
    const isFile = (name: string): boolean => { try { return fs.statSync(path.join(dataDir, name)).isFile(); } catch { return false; } };
    const json = path.join(dataDir, layout.VARIABLES_FILE);
    // An old file with no variables.json beside it converts; one with a variables.json beside it (a teammate on 3.28.0 re-created it, or a crash fell
    // between the write and the rename) merges into it. Both run under the same guards, so a merge never moves the team's values into a file git hides.
    // A held file that gives no values: nothing converts into or out of it, and the ignore pre-write below would shape the
    // data root's file from a default.
    if (isFile(layout.OLD_VARIABLES_FILE) && !ctx.heldUnread)
    {
        // The pre-write's own lines wait: after a conversion or a merge the ignore pass rewrites the data root's file once more (the old re-include goes) and says it, so
        // a run that moved the file says it once; a run that did not says what the pre-write did.
        const pre: string[] = [];
        const done = convertible(ctx, root, pre)
            ? convertVariables({ dataDir, scope: ctx.args.scope as 'project' | 'user' | 'local', projectRoot: ctx.projectRoot, log: (line) => ctx.log(`  ${line}`), ledgerRows: ctx.ledger?.env?.[layout.VARIABLES_LEDGER] ?? {} })
            : null;
        if (done?.state !== 'converted' && done?.state !== 'merged') for (const line of pre) ctx.log(line);
    }
    if (isFile(layout.VARIABLES_FILE)) moveRenamedRows(ctx, json);
}

// Whether git will see variables.json once the old file is converted - the writes and the verdict of the update step's guard (project and user scope).
function convertible(ctx: Ctx, root: string, pre: string[]): boolean
{
    if (ctx.args.scope === 'local') return true;
    const say = (line: string): void => ctx.log(`  ${line}`);
    const target = `${root}/${layout.VARIABLES_FILE}`;
    let failed = rewriteOwnLines(ctx, root);
    ctx.childEnv = workspace.envPlan(ctx as unknown as CtxFor<typeof workspace.envPlan>);
    try { docs.ensureDataIgnore({ projectRoot: ctx.projectRoot, root, docsPath: ctx.docsRoot ?? copy.resolveDocsRoot(ctx.projectRoot, ctx.args.scope), mode: ctx.versioning.value as string, scope: ctx.args.scope, linkedChild: isLinkedChild(ctx), log: (line) => pre.push(line) }); }
    catch (err) { ctx.note(`${root}/.gitignore could not be written (${(err as Error).message}) - add !/${layout.VARIABLES_FILE} to it`); failed ??= { why: (err as Error).message, file: `${root}/.gitignore`, op: 'write' }; }
    if (failed !== null)
    {
        say(`!! variables: ${failed.file ?? 'the ignore lines'} could not be ${failed.op === 'read' ? 'read' : 'written'} (${failed.why}) - ${layout.OLD_VARIABLES_FILE} left; the next update tries again`);
        return false;
    }
    const verdict = variables.ignoreVerdict(ctx.projectRoot, root, target);
    if (verdict.unknown)
    {
        say(`!! variables: git could not say whether ${target} would be ignored (${verdict.reason || 'no reason given'}) - ${layout.OLD_VARIABLES_FILE} left; the next update tries again`);
        return false;
    }
    if (verdict.ignored)
    {
        const advice = reincludeAdvice(ctx, root, verdict.source);
        const by = verdict.source ? `${verdict.source}:${verdict.line}` : 'a git rule';
        say(`!! variables: ${target} is ignored by ${by} - ${advice ? `add ${advice.line} to ${advice.file}, then update` : `${layout.OLD_VARIABLES_FILE} left; re-include it there, then update`}`);
        return false;
    }
    return true;
}

// THE STACK'S VARIABLES (workspace roles and variables, D5 / D6), before the settings pass: where this run keeps them.
// At project and user scope git must track the variables file (`<data root>/variables.json`, or the old variables file of an
// unconverted install): an earlier git-hygiene line becomes its pair, then
// `git check-ignore -q` decides - ignored by any rule but the data root's own .gitignore (which ignoreStep re-includes
// the file in), the keys stay in settings.json and one line names the rule. At local scope the file stays under the data root's ignore, and
// one git tracks (a teammate's project-scope install committed it) is never written: its values count as set, and a flag
// that differs is named and not written. Sets ctx.variablesFile (null: no move) and ctx.variablesHeld (values the settings
// pass must not seed over), and the child's env plan (workspace-env.mts envPlan).
export function variablesStep(ctx: Ctx): void
{
    ctx.variablesFile = null;
    ctx.variablesHeld = null;
    ctx.childEnv = workspace.envPlan(ctx as unknown as CtxFor<typeof workspace.envPlan>);
    if (ctx.heldUnread) ctx.log(`  !! variables: ${ctx.dataInfo.root}/${ctx.heldUnread.name} cannot be read (${ctx.heldUnread.why}) - no variable is taken from the defaults this run; fix the file and update again`);
    const root = ctx.dataInfo.root;
    const file = variables.fileOf(ctx.projectRoot, { env: {}, dataRoot: root });
    const dataDir = path.dirname(file);
    const heldName = layout.variablesName(dataDir); // the file the values are in, for each message
    if (ctx.args.scope === 'local')
    {
        // A git that does not answer holds the file as the team's: a write over it is never made on a guess.
        const gitName = variables.heldNameByGit(dataDir, heldName); // the file git holds, a tracked one the tree lost included
        if (!gitName) { ctx.variablesFile = file; return; }
        const heldValues = variables.read(path.join(dataDir, gitName)).values;
        ctx.variablesHeld = heldValues;
        const now = layout.variablesOf(ctx.projectRoot, { env: { CLAUDE_CONFIG_DIR: ctx.configDir }, dataRoot: root }).values;
        const catalog: EnvRow[] = readJson(path.join(ctx.source.dir, 'meta', 'environment.json')).env || [];
        // The docs versioning is held only against the tracked file's own valid line: the file the team shares answers for a key it holds.
        const current = (key: string) => (key === DOCS_VERSIONING_KEY
            ? (normaliseValue(heldValues[key]) ?? ctx.args.docsVersioning)
            : (now[key] ?? String((catalog.find((r) => r.key === key) || {}).default ?? '')));
        const flagged: ['memory' | 'autoCompact' | 'docsVersioning', string, string | undefined][] = [['memory', 'ALFRED_CODE_MEMORY', ctx.args.memory], ['autoCompact', 'ALFRED_CODE_AUTO_COMPACT', ctx.args.autoCompact && (ctx.args.autoCompact === 'on' ? '1' : '0')],
            ['docsVersioning', 'ALFRED_CODE_DOCS_VERSIONING', ctx.args.docsVersioning]];
        for (const [flag, key, value] of flagged)
        {
            if (!value || value === current(key)) continue;
            ctx.log(`  !! variables: ${key} - ${gitName} is tracked here; change it with the team`);
            ctx.args[flag] = undefined;
            if (flag === 'autoCompact') ctx.compactHeld = true;   // the mode file is left as it is (modes.mts refresh)
        }
        return;
    }
    rewriteOwnLines(ctx, root);
    // The data root's own .gitignore is the stack's: the ignore pass after the settings writes re-includes the file there.
    const verdict = variables.ignoreVerdict(ctx.projectRoot, root, `${root}/${heldName}`);
    // Ignored by another rule, the keys stay in (or are seeded into) settings.json for the team (D6); a file already
    // there is this machine's own and reads over them, as a local-scope run left it.
    if (verdict.ignored && !verdict.own)
    {
        ctx.log(`  ${variables.ignoredLine(root, verdict, heldName)}`);
        return;
    }
    ctx.variablesFile = file;
}
