// A workspace root hides from its own sessions what a child below it also loads: the child's copy of a skill the root links
// (a `skillOverrides` key `<child path>:<name>`) and the native rule file the root keeps for a set-aside child (a
// `claudeMdExcludes` glob). It reads the child stamps and the workspace records; the rules of what to hide are pure, in
// scripts/workspace-include/hide.mts. The rule globs are returned to `workspaceStep`, which syncs them with the other
// excludes. The skill keys are synced by `syncSkillKeys`, the last step of the root's run: after the stamp and after
// `refreshBelow` re-links the children, so they are read as the run leaves them. This file imports workspace.mts, so
// workspace.mts requires it only inside a function.
//
// Known limit: a child's own later run that adds a link leaves the root's key missing until the root's next run, since the
// root never runs from a child.

import fs from 'node:fs';
import path from 'node:path';
import * as ws from './workspace.mts';
import * as stamp from './stamp-command.mts';
import * as childKeep from './child-keep.mts';
import * as nativeRules from './native-rules.mts';
import { stackSkillsOf, relOnDisk } from './child-skills.mts';
import * as layout from '../../stack/hooks/layout.mts';
import { trimWant } from './children-only-read.mts';
import * as childrenOnly from './children-only-constants.mts';
import * as hide from '../workspace-include/hide.mts';
import * as brand from './brand.mts';
import * as settingsKeys from './settings-keys.mts';
import { readSettings } from './settings.mts';
import { KEY_PATH, OBJECT_PATH, SKILL_HIDDEN, SKILL_SHOWN, LAST_ROW } from './settings-keys-constants.mts';
import { RULES_DIR_PARTS } from './native-rules-constants.mts';

export type Log = (line: string) => void;
/** ledger rows, a key at the hash of its value */
export type Rows = Record<string, string>;
/** the installer run's context, as far as this file reads it */
export type Ctx = { projectRoot: string, claudeDir: string, env: NodeJS.ProcessEnv, configDir: string, source: { dir: string }, dataInfo: { root: string }, workspace?: { parent: unknown } | null | undefined, linkedSkills?: string[] | undefined, heldUnread?: unknown, held?: { keepOnly: string[] } | null | undefined, lists: { rules: string[] }, localBad?: boolean | undefined, log: Log, note: Log, report?: import('./settings-keys.mts').Report | null | undefined };
export type SkillKeys = { want: Record<string, string>, said: string[] };

const bare = (file: string): string => file.replace(/\.md$/, '');
// The native file the root keeps for a rule, when the stack wrote it: a file with no marker is the user's and is left loading.
const nativeFileOf = (projectRoot: string, name: string): string => path.join(projectRoot, ...RULES_DIR_PARTS, `${name}.md`);
function isStackFile(file: string): boolean
{
    try { return nativeRules.hasMarker(fs.readFileSync(file, 'utf8')); }
    catch { return false; }
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const skillNameOf = (key: string): string => key.slice(key.lastIndexOf(':') + 1);

// The `skillOverrides` object of the root's settings.local.json, or null where it cannot be read or is no object.
function fileOverrides(ctx: Ctx): Record<string, unknown> | null
{
    try
    {
        const { data } = readSettings(path.join(ctx.claudeDir, 'settings.local.json'));
        if (data.skillOverrides === undefined) return {};
        return isPlainObject(data.skillOverrides) ? data.skillOverrides : null;
    }
    catch { return null; }
}

// The trimmed names whose bare key is in effect: absent from the file, or `name-only` under the stack's row in `prior`. A bare
// key the user set (another value, or `name-only` with no row) is theirs, so the child's key stays hidden: the skill is never
// listed in full twice. A file that cannot be read puts none in effect.
function bareKeysInEffect(ctx: Ctx, names: string[], prior: Rows): Set<string>
{
    const over = names.length ? fileOverrides(ctx) : null;
    if (!over) return new Set();
    const nameOnlyHash = settingsKeys.valueRow(childrenOnly.NAME_ONLY);
    const ours = (name: string): boolean => prior[settingsKeys.keyRow(OBJECT_PATH.skillOverrides, name)] === nameOnlyHash;
    return new Set(names.filter((name) => !Object.hasOwn(over, name) || (over[name] === childrenOnly.NAME_ONLY && ours(name))));
}

// The trims the file holds under the stack's own rows.
function trimsHeld(ctx: Ctx, prior: Rows): Record<string, string>
{
    const nameOnlyHash = settingsKeys.valueRow(childrenOnly.NAME_ONLY);
    return Object.fromEntries(Object.entries(fileOverrides(ctx) ?? {})
        .filter(([name, value]) => value === childrenOnly.NAME_ONLY && prior[settingsKeys.keyRow(OBJECT_PATH.skillOverrides, name)] === nameOnlyHash)
        .map(([name]) => [name, childrenOnly.NAME_ONLY]));
}

// The `skillOverrides` keys of the running project: { want, said }. `want` holds `'<rel>:<name>'` at 'off' (at 'on' for a trimmed skill, below) for each skill a
// child below holds as the stack's that this run links into the root's own `.claude/skills` (`ctx.linkedSkills`, the names of
// the link step's want - a member pick the root links is one, a store item kept for a set-aside child alone is not), and
// `'<name>': 'name-only'` for each skill the root links only for its children (children-only-read.mts); `said` its `!!` lines.
// A child key whose skill is trimmed is wanted at 'on' while the root's bare key is in effect (`prior`, the ledger's rows of
// settings.local.json): measured, a `<rel>:<name>` key outranks the bare key for that copy, so a root session working in the
// child sees the child's copy in full (docs/workspace-layering-evidence.md, G5).
export function skillKeys(ctx: Ctx, { prior = {} }: { prior?: Rows } = {}): SkillKeys
{
    const top = fs.realpathSync.native(ctx.projectRoot);
    const { rows } = childKeep.recordsBelow(ctx.projectRoot, { env: ctx.env, dataRoot: ctx.dataInfo.root });
    const children = hide.belowRows(rows).map((row) => ({ rel: relOnDisk(top, row.root, row.rel), skills: stackSkillsOf(row.root) }));
    const hiddenKeys = hide.hiddenSkillKeys({ children, listed: ctx.linkedSkills || [] });
    let trims;
    // An unread variables file hides the trim switch: the trims an earlier run wrote stay, and none is added.
    if (ctx.heldUnread && layout.variablesOf(ctx.projectRoot, { env: { ...ctx.env, CLAUDE_CONFIG_DIR: ctx.configDir }, dataRoot: ctx.dataInfo.root }).from[childrenOnly.ROOT_SKILLS.key] !== 'settings.local.json')
        trims = { want: trimsHeld(ctx, prior), said: [] };
    else try { trims = trimWant(ctx); }
    catch (err) { trims = { want: {}, said: [childrenOnly.failureLine((err as Error).message)] }; }
    const shown = bareKeysInEffect(ctx, Object.keys(trims.want), prior);
    const hidden = Object.fromEntries(hiddenKeys.map((key) => [key, shown.has(skillNameOf(key)) ? SKILL_SHOWN : SKILL_HIDDEN]));
    return { want: { ...hidden, ...trims.want }, said: trims.said };
}

// { ruleGlobs: [glob], stays: [{ name, rel }] } for the running project. `ctx.lists` is the run's final set and
// `ctx.held.keepOnly` the lines it keeps for a set-aside child alone, both set before the workspace step.
export function wantedRules(ctx: Ctx): { ruleGlobs: string[], stays: { name: string, rel: string }[] }
{
    const { records } = childKeep.recordsBelow(ctx.projectRoot, { env: ctx.env, dataRoot: ctx.dataInfo.root });
    const kept = ctx.held ? hide.keptRuleNames(ctx.held.keepOnly, ctx.lists.rules.map(bare)).filter((name) => isStackFile(nativeFileOf(ctx.projectRoot, name))) : [];
    const shared = new Map<string, boolean>();
    const shares = (rel: string): boolean =>
    {
        const known = shared.get(rel);
        if (known !== undefined) return known;
        const same = ws.sameRepo(path.join(ctx.projectRoot, ...rel.split('/')), ctx.projectRoot);
        shared.set(rel, same);
        return same;
    };
    const verdicts = hide.ruleVerdicts({ rules: kept, keepers: hide.ruleKeepers(records), shares });
    const ruleGlobs = ws.excludeGlobs(verdicts.hide.map((name) => nativeFileOf(ctx.projectRoot, name)), process.platform);
    return { ruleGlobs, stays: verdicts.stays };
}

// The last step of a root's run (install or update, switch on, `--print-plan` never reaches it): brings the `skillOverrides`
// keys to what the children hold now, and re-renders the root's own `managed-settings` line from the stamp this run wrote,
// byte for byte through `stamp.settingsLine` (as refreshBelow does a child's). A failed stamp write puts the settings file
// back. An unusable local file gets no row. Returns { created } - true when the keys made settings.local.json.
export function syncSkillKeys(ctx: Ctx): { created: boolean }
{
    if (ctx.localBad) return { created: false };
    const file = path.join(ctx.claudeDir, 'settings.local.json');
    const stampFile = path.join(ctx.claudeDir, brand.BRAND.stamp);
    const ledger = stamp.readLedger(stampFile);
    if (!ledger) return { created: false };
    const settingsMap = ledger.settings || {};
    const prior = settingsMap['settings.local.json'] || {};
    const { want, said } = skillKeys(ctx, { prior });
    for (const line of said) ctx.log(`  ${line}`);
    if (!Object.keys(want).length && !Object.keys(prior).some((row) => KEY_PATH.test(row))) return { created: false };
    let before = null;
    try { before = fs.readFileSync(file); }
    catch (err) { if (!err || (err as NodeJS.ErrnoException).code !== 'ENOENT') { ctx.note(`settings.local.json could not be read (${err && (err as NodeJS.ErrnoException).code}) - its ${OBJECT_PATH.skillOverrides} keys are left as they are`); return { created: false }; } }
    const got = settingsKeys.syncKeys({ file, objectPath: OBJECT_PATH.skillOverrides, want, prior, log: ctx.log, note: ctx.note, report: ctx.report });
    if (got.refused) return { created: false };
    for (const name of Object.keys(want))
    {
        const row = settingsKeys.keyRow(OBJECT_PATH.skillOverrides, name);
        if (want[name] === childrenOnly.NAME_ONLY && Object.hasOwn(got.rows, row) && !Object.hasOwn(prior, row)) ctx.log(childrenOnly.trimLogLine(name));
    }
    const others = Object.fromEntries(Object.entries(prior).filter(([row]) => !KEY_PATH.test(row)));
    // The ledger's own order (alfred-code-ledger.mts ledgerOf): the other rows, the keys, then the memory row last.
    const { [LAST_ROW]: lastRow, ...beforeLast } = others;
    const local = { ...beforeLast, ...got.rows, ...(lastRow === undefined ? {} : { [LAST_ROW]: lastRow }) };
    const keysNow = (rows: Rows): string => Object.entries(rows).filter(([row]) => KEY_PATH.test(row)).map(([row, hash]) => `${row}=${hash}`).sort().join(',');
    if (!got.changed && keysNow(prior) === keysNow(got.rows)) return { created: false };
    const next: Record<string, Rows> = { ...settingsMap, 'settings.local.json': local };
    if (!Object.keys(local).length) delete next['settings.local.json'];
    try { stamp.markLine(stampFile, 'managed-settings', stamp.settingsLine(next)); }
    catch (err)
    {
        try { if (before === null) fs.rmSync(file, { force: true }); else fs.writeFileSync(file, before); }
        catch { /* the file stays as written; the next run reads it */ }
        ctx.note(`workspace: the ${OBJECT_PATH.skillOverrides} rows could not be recorded in the stamp (${(err as Error).message}) - the settings file is put back`);
        return { created: false };
    }
    return { created: got.created };
}
