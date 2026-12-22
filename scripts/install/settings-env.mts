// The env pass: renames, retirements, folds and the seeds.
import type { Env, Migrations, Log, CatalogRow, Decision, DocsPathStep, Chain, Landing, HooksOffMergeInputs } from './settings-types.mts';
import { mergeHooksOff } from './hooks-off-merge.mts';
import { csvEntryKey, addCsvEntry } from './settings-csv.mts';
export { csvEntryKey, addCsvEntry } from './settings-csv.mts';
import { BY_STACK_KEY, HOOKS_OFF_KEY, REMOVED_LINE } from './hooks-off-constants.mts';
import type { FileState } from './hooks-off-types.mts';
import { AGENTS_KEY, AGENTS_VALUES, shownAgents } from '../../stack/hooks/layout-variables.mts';
import { AGENTS_MINE_REMOVE } from './agents-mine.mts';

const RENAME_CHAIN_MAX = 8;
// The name a key ends on after every rename in `renameTo`.
export function finalName(renameTo: Map<string, string>, key: string): string
{
    let k = key;
    for (let i = 0; i < RENAME_CHAIN_MAX; i++) { const next = renameTo.get(k); if (next === undefined) break; k = next; }
    return k;
}

// Steps 1 and 1b of the env pass, in place: the value moves to the new key, then the old key goes.
export function renameEnv(env: Env, migrations: Migrations, log: Log, label: string = 'settings.json'): boolean
{
    let changed = false;
    // The log names what happened to the old key: its value moved, or it went because the new key
    // already holds one (which wins) or it held nothing to move.
    const move = (oldKey: string, newKey: string): void =>
    {
        let what = `renamed to ${newKey}`;
        if (newKey in env) what = `dropped - ${newKey} is already set and wins`;
        else if (env[oldKey] === '') what = 'dropped - it was empty';
        else env[newKey] = env[oldKey];
        delete env[oldKey];
        changed = true;
        log(`  ${label} env: ${oldKey} ${what}`);
    };
    // 1. RENAMES - value first, then drop the old key.
    for (const [oldKey, newKey] of migrations.renames || []) if (oldKey in env) move(oldKey, newKey);
    return changed;
}

// The env keys the stack owns - what R99 reads from and writes to settings.local.json.
export const isStackKey = (key: string): boolean => key.startsWith('ALFRED_CODE_');
// The key `--seats-route` writes (alfred-code-command.mts, plugins-command.mts pluginRoutes reads it).
export const ROUTE_KEY = 'ALFRED_CODE_SKILLS_VIA_PLUGIN';

// Steps 2 and 3 of the env pass, in place, over the keys `only` admits. `stackWrote(label, key, value)` answers from the
// install ledger whether the stack wrote that value there; with none given (no ledger) the value match alone decides.
// `labelOf(key)` names the file a line is said of - the one the value lands in (a moved key's is variables.json, applyEnv's
// seedAt); the ledger is still asked by `label`, the file the pass reads.
export function retireAndReseed(env: Env, migrations: Migrations, log: Log, label: string, only: (key: string) => boolean = () => true, stackWrote: ((label: string, key: string, value: unknown) => boolean) | null = null, labelOf: (key: string) => string = () => label): boolean
{
    let changed = false;
    // 2. RETIREMENTS - unconditional, or only while the value is still the stack's own old seed.
    for (const [key, onlyWhen] of migrations.retired || [])
        if (only(key) && key in env && (onlyWhen === null || onlyWhen === undefined || env[key] === onlyWhen))
        {
            delete env[key];
            changed = true;
            log(`  ${labelOf(key)} env: ${key} removed (${onlyWhen === null || onlyWhen === undefined ? 'retired - nothing reads it' : `the old stack seed ${onlyWhen} - the default applies`})`);
        }

    // 3. BAD SEEDS - corrected only while the key still holds the wrong default AND the stack wrote it there: a value the user
    // typed is theirs even when it equals an old seed (2026-10-16 matrix: a hand-set ALFRED_CODE_CONTEXT_WINDOW_FOR_200K of
    // 150000 was reset to 180000 on every update).
    for (const [key, badSeed, to] of migrations.reseed || [])
        if (only(key) && env[key] === badSeed && (!stackWrote || stackWrote(label, key, badSeed))) { env[key] = to; changed = true; log(`  ${labelOf(key)} env: ${key} reset to ${to} (the old stack seed ${badSeed === '' ? 'empty' : badSeed})`); }
    return changed;
}

// Step 2b, before the reseed sees an old seed: a key that follows others to off (`off_settings_env` - the DEFAULT, once the
// three window tiers are all `0`, item 12 of 2026-10-21) takes their off value while it is a stack seed the stack wrote, or
// absent where `absentOk` says nothing else holds it. A value the user typed stays.
function offWithTiers(env: Env, migrations: Migrations, log: Log, label: string, { only = () => true, stackWrote = null, absentOk = () => false, labelOf = () => label }: { only?: (key: string) => boolean, stackWrote?: ((label: string, key: string, value: unknown) => boolean) | null, absentOk?: (key: string) => boolean, labelOf?: (key: string) => string } = {}): boolean
{
    let changed = false;
    for (const [key, withKeys, seeds, to] of migrations.offWith || [])
    {
        if (!only(key) || !withKeys.every((k) => env[k] === to) || env[key] === to) continue;
        const was = env[key];
        if (was === undefined ? !absentOk(key) : !(seeds.includes(was) && (!stackWrote || stackWrote(label, key, was)))) continue;
        env[key] = to;
        changed = true;
        log(`  ${labelOf(key)} env: ${key} set to ${to} (${was === undefined ? 'absent' : `the stack seed ${was}`}; the three tiers are ${to}, so the offers stay off)`);
    }
    return changed;
}

// Step 1b, after the renames: a retired on/off key folds into a csv (`fold_settings_env` - the env audit of 2026-10-21 moved
// seven switches into ALFRED_CODE_HOOKS_OFF as `<hook>:<part>` or a hook name). At its off value it becomes the entry, at
// any other it was the seed's 'on' and just goes. The csv is made where it is missing, from `baseCsv` (the value beneath an
// overlay) when given; `alsoInto` is an overlay csv that shadows this file's, which must carry the entry too.
function foldEnv(env: Env, migrations: Migrations, log: Log, label: string, { baseCsv = null, alsoInto = null, alsoLabel = '' }: { baseCsv?: unknown, alsoInto?: Env | null, alsoLabel?: string } = {}): boolean
{
    let changed = false;
    for (const [key, into, entry, offValue] of migrations.folds || [])
    {
        if (!Object.hasOwn(env, key)) continue;
        const was = String(env[key]).trim();
        delete env[key];
        changed = true;
        if (was !== offValue)
        {
            log(`  ${label} env: ${key} removed (on - ${entry.includes(':') ? 'the part' : 'the hook'} runs unless ${into} names ${entry})`);
            continue;
        }
        const now = addCsvEntry(Object.hasOwn(env, into) ? env[into] : (baseCsv || ''), entry);
        if (now !== env[into]) env[into] = now;
        log(`  ${label} env: ${key} folded into ${into} as ${entry}`);
        if (alsoInto && Object.hasOwn(alsoInto, into))
        {
            const there = addCsvEntry(alsoInto[into], entry);
            if (there !== alsoInto[into]) { alsoInto[into] = there; log(`  ${alsoLabel} env: ${into} carries ${entry} too (it shadows ${label}'s)`); }
        }
    }
    return changed;
}

// A hook a release renamed (manifest `renamed.hooks`) stays off under its new name: an off-list entry naming the old
// hook or part is re-spelled in place. True when the list changed.
export function respellHooksOff(env: Env, renamedHooks: Record<string, string>, log: Log, label: string): boolean
{
    const was = env.ALFRED_CODE_HOOKS_OFF;
    if (typeof was !== 'string' || !was.trim()) return false;
    const now = was.split(',').map((h) => { const bare = csvEntryKey(h); return Object.hasOwn(renamedHooks, bare) ? renamedHooks[bare] : h; }).join(',');
    if (now === was) return false;
    env.ALFRED_CODE_HOOKS_OFF = now;
    log(`  ${label} env: ALFRED_CODE_HOOKS_OFF = ${now} (a renamed hook re-spelled)`);
    return true;
}

// The hooks copy route with the core on: ALFRED_CODE_HOOKS_OFF is this run's derived names beside the ones the user typed, and the
// record key holds the stack's own (hooks-off-merge.mts decides; this writes). True when the file changed.
function applyHooksOffMerge(env: Env, beneath: Env, { rows, hashOf, ...rest }: HooksOffMergeInputs, log: Log, label: string): boolean
{
    const stateOf = (source: Env, row: string | null): FileState =>
    {
        const stored = Object.hasOwn(source, HOOKS_OFF_KEY) ? source[HOOKS_OFF_KEY] : undefined;
        return { stored, byStack: Object.hasOwn(source, BY_STACK_KEY) ? source[BY_STACK_KEY] : undefined, ledgerHash: row, storedHash: typeof stored === 'string' ? hashOf(stored) : null };
    };
    const result = mergeHooksOff({ ...rest, local: stateOf(env, rows.local), beneath: stateOf(beneath, rows.beneath) });
    for (const line of result.kept) log(`  ${label} env: ${line}`);
    let changed = false;
    if (result.remove)
    {
        if (!Object.hasOwn(env, HOOKS_OFF_KEY) && !Object.hasOwn(env, BY_STACK_KEY)) return false;
        delete env[HOOKS_OFF_KEY];
        delete env[BY_STACK_KEY];
        log(`  ${label} env: ${REMOVED_LINE}`);
        return true;
    }
    if (!result.write) return false;
    const { value, byStack } = result.write;
    if (env[HOOKS_OFF_KEY] !== value)
    {
        env[HOOKS_OFF_KEY] = value;
        changed = true;
        log(`  ${label} env: ${HOOKS_OFF_KEY} = ${value || '(empty - every hook runs)'}`);
    }
    if (byStack === null ? Object.hasOwn(env, BY_STACK_KEY) : env[BY_STACK_KEY] !== byStack)
    {
        if (byStack === null) delete env[BY_STACK_KEY]; else env[BY_STACK_KEY] = byStack;
        changed = true;
        log(`  ${label} env: ${BY_STACK_KEY} ${byStack === null ? 'removed' : `= ${byStack || '(empty)'}`}`);
    }
    return changed;
}

// `inherited` (N6): the env of a file Claude Code lays THIS file over - settings.json beneath a
// local-scope run's settings.local.json. A key it holds, under any spelling the renames carry, counts as
// present for every absent-only seed below: a default here would hide the user's value there. Renames,
// retirements and decisions still act on this file alone.
// `overlay` (R99, Task 18b fix round 2): the env of the file Claude Code lays OVER this one - a project
// or user run's settings.local.json. A stack key it holds is the value that applies, so the migrations
// run over its stack keys too, a key it holds counts as present for every seed (a copy here would be
// shadowed), and every decision below lands in it, where it takes effect - never in this file, where
// it would look applied and change nothing. The caller writes the overlay back to its own file.
// C6 (R101 N7): the absent-only SEEDS are the exception - they fill THIS file against itself (and the
// file beneath), because it is what every teammate reads; the runner's own value still wins over it.
// `seeds` (a joined child, workspace.mts envPlan): the keys a seed may fill - the workspace hands a child the rest (D4 step
// 5), and a decision this run took (a flag, the hooks walk's answer) is written whatever it says. `seedLabel` names the
// file a seed is said to land in (writeSettings moves the stack's variables into variables.json).
export function applyEnv(env: Env, { catalog, migrations, docsVersioning, docsPath, autoCompact = null, memory = null, agents = null, agentsMine = null, agentsTeam = false, hooksOff, hooksAnswered, hooksOffInputs = null, renamedHooks = {},
    inherited, overlay, log, label = 'settings.json', overlayLabel = 'settings.local.json', stackWrote = null, seeds = null, seedLabel = null, chain = null }: { catalog: CatalogRow[], migrations: Migrations, docsVersioning?: Decision | null | undefined, docsPath?: DocsPathStep | null | undefined, autoCompact?: Decision | null | undefined, memory?: Decision | null | undefined, agents?: Decision | null | undefined, agentsMine?: string | null | undefined, agentsTeam?: boolean | undefined, hooksOff?: string[] | undefined, hooksAnswered?: boolean | undefined, hooksOffInputs?: HooksOffMergeInputs | null | undefined, renamedHooks?: Record<string, string> | undefined, inherited?: Env | null | undefined, overlay?: Env | null | undefined, log: Log, label?: string | undefined, overlayLabel?: string | undefined, stackWrote?: ((label: string, key: string, value: unknown) => boolean) | null | undefined, seeds?: ((key: string) => boolean) | null | undefined, seedLabel?: ((key: string) => string) | null | undefined, chain?: Chain | null | undefined }): boolean
{
    // Where a seed is said to land: a moved key goes to variables.json (writeSettings' split), the rest to this file.
    const seedAt = (key: string): string => (seedLabel ? seedLabel(key) : label);
    let changed = renameEnv(env, migrations, log, label);
    const beneath = inherited && typeof inherited === 'object' && !Array.isArray(inherited) ? { ...inherited } : {};
    renameEnv(beneath, migrations, () => {});
    const held = overlay && typeof overlay === 'object' && !Array.isArray(overlay) ? overlay : null;
    if (held)
    {
        renameEnv(held, migrations, log, overlayLabel);
        foldEnv(held, migrations, log, overlayLabel, { baseCsv: env.ALFRED_CODE_HOOKS_OFF ?? beneath.ALFRED_CODE_HOOKS_OFF ?? '' });
        offWithTiers(held, migrations, log, overlayLabel, { only: isStackKey, stackWrote });
        retireAndReseed(held, migrations, log, overlayLabel, isStackKey, stackWrote);
    }
    const heldHere = (key: string): boolean => held !== null && isStackKey(key) && key in held;
    const present = (key: string): boolean => key in env || key in beneath;
    // Where a decision about `key` lands: the overlay when it holds the key, else this file.
    // A decision's line names the file the value lands in: a moved key's is variables.json (seedLabel), as its seed line says.
    // In a team project the overlay's agents value is one developer's own (3g), so --agents, the team's answer, never lands on it.
    const at = (key: string): Landing => (held !== null && isStackKey(key) && key in held && !(agentsTeam && key === AGENTS_KEY) ? { into: held, lab: overlayLabel, mine: false } : { into: env, lab: seedAt(key), mine: true });
    // This file and the overlay, each with its label and whether a change here marks this file changed.
    const files: [Env, string, boolean][] = held ? [[env, label, true], [held, overlayLabel, false]] : [[env, label, true]];

    if (foldEnv(env, migrations, log, label, { alsoInto: held, alsoLabel: overlayLabel })) changed = true;
    // A line names the file the value lands in (seedAt): a moved key's is variables.json, the settings file only reads it.
    if (offWithTiers(env, migrations, log, label, { stackWrote, absentOk: (key) => !present(key) && !(held && key in held), labelOf: seedAt })) changed = true;
    if (retireAndReseed(env, migrations, log, label, undefined, stackWrote, seedAt)) changed = true;

    // 3b. THE DOCS ROOT (alfred-code-layers.mts docsRootStep): ALFRED_CODE_DOCS_PATH is retired in 2.8.0 - the docs root is
    // <data root>/docs. A key the docs step cleared (the docs moved, or nothing was left to move) goes from this file and
    // the overlay; a clash keeps it (`keep`, which the ledger pass honours too).
    if (docsPath && docsPath.remove)
        for (const [into, lab, mine] of files)
        {
            if (!Object.hasOwn(into, 'ALFRED_CODE_DOCS_PATH')) continue;
            log(`  ${lab} env: ALFRED_CODE_DOCS_PATH '${into.ALFRED_CODE_DOCS_PATH}' removed (${docsPath.why})`);
            delete into.ALFRED_CODE_DOCS_PATH;
            if (mine) changed = true;
        }

    // F10 (the 2026-10-28 workspace run): a linked child (`chain`, the members' values) given the value the workspace
    // already hands it writes nothing - an own copy would freeze it against a later change at the root. A key no member
    // sets is handed the catalog default, which the hooks read then; an `ignore env` key is the child's own (seeded below).
    const fromChain = (key: string, flag: string, value: string): boolean =>
    {
        if (!chain || (chain.ignored || []).includes(key)) return false;
        const handed = Object.hasOwn(chain.values, key) ? chain.values[key] : String((catalog.find((r) => r.key === key) || {}).default ?? '');
        if (handed !== value) return false;
        const { into, lab, mine } = at(key);
        if (Object.hasOwn(into, key)) { delete into[key]; if (mine) changed = true; }
        log(`  ${lab} env: ${key} '${value}' comes from the workspace - nothing written (the --${flag} answer equals it)`);
        return true;
    };

    // 3d. COMPACT INSTEAD OF A FRESH SESSION (`--auto-compact on|off`, setup's screen-B answer): `on` writes `1` over a
    // value already there, `off` takes the key out (a `1` included) - nothing seeds it since mode commands v2, and the mode
    // file's own key is writeModes's (modes.mts refresh).
    if (autoCompact && autoCompact.value === '0')
    {
        const { into, lab, mine } = at('ALFRED_CODE_AUTO_COMPACT');
        const old = into.ALFRED_CODE_AUTO_COMPACT;
        if (old !== undefined) { delete into.ALFRED_CODE_AUTO_COMPACT; if (mine) changed = true; }
        log(`  ${lab} env: ALFRED_CODE_AUTO_COMPACT ${old === undefined ? 'absent, unchanged' : `'${old}' removed`} (--auto-compact off)`);
    }
    else if (autoCompact && autoCompact.value && !fromChain('ALFRED_CODE_AUTO_COMPACT', 'auto-compact', autoCompact.value))
    {
        const { into, lab, mine } = at('ALFRED_CODE_AUTO_COMPACT');
        const old = into.ALFRED_CODE_AUTO_COMPACT;
        if (old !== autoCompact.value) { into.ALFRED_CODE_AUTO_COMPACT = autoCompact.value; if (mine) changed = true; }
        log(`  ${lab} env: ALFRED_CODE_AUTO_COMPACT ${old === undefined ? 'absent' : `'${old}'`} -> '${autoCompact.value}'`
            + ` (--auto-compact${old === autoCompact.value ? ', unchanged' : ''})`);
    }

    // 3e. WHICH MEMORY (`--memory default|docs|custom`, init's and configure's answer), written over a value already there like
    // 3d; without the flag the absent-only seed below writes `default`. writeSettings' memory pass reads the value this leaves.
    if (memory && memory.value && !fromChain('ALFRED_CODE_MEMORY', 'memory', memory.value))
    {
        const { into, lab, mine } = at('ALFRED_CODE_MEMORY');
        const old = into.ALFRED_CODE_MEMORY;
        if (old !== memory.value) { into.ALFRED_CODE_MEMORY = memory.value; if (mine) changed = true; }
        log(`  ${lab} env: ALFRED_CODE_MEMORY ${old === undefined ? 'absent' : `'${old}'`} -> '${memory.value}'`
            + ` (--memory${old === memory.value ? ', unchanged' : ''})`);
    }

    // 3f. WHICH AGENTS (`--agents claude|cursor|claude,cursor`, the guided commands' answer), written over a value already there like
    // 3e; the catalog row seeds nothing, so without the flag an absent key stays absent and reads both.
    if (agents && agents.value && !fromChain('ALFRED_CODE_AGENTS', 'agents', agents.value))
    {
        const { into, lab, mine } = at('ALFRED_CODE_AGENTS');
        const old = into.ALFRED_CODE_AGENTS;
        if (old !== agents.value) { into.ALFRED_CODE_AGENTS = agents.value; if (mine) changed = true; }
        log(`  ${lab} env: ALFRED_CODE_AGENTS ${old === undefined ? 'absent' : `'${old}'`} -> '${agents.value}'`
            + ` (--agents${old === agents.value ? ', unchanged' : ''})`);
    }

    // 3g. ONE DEVELOPER'S OWN CHOICE (`--agents-mine`, a team project): into the overlay where the run set one aside (project and
    // user scope), else this file - settings.local.json at local scope. `team` takes out one of the three literals alone.
    if (agentsMine)
    {
        const into = held ?? env;
        const old = into[AGENTS_KEY];
        const where = `${label} env: ${AGENTS_KEY}`;
        if (agentsMine !== AGENTS_MINE_REMOVE)
        {
            if (old !== agentsMine)
            {
                into[AGENTS_KEY] = agentsMine;
                changed = true;
                log(`  ${where} ${old === undefined ? 'absent' : shownAgents(String(old))} -> '${agentsMine}' (--agents-mine)`);
            }
        }
        else if (old === undefined || old === null || old === '') log('agents: no choice of yours is held here - nothing removed');
        else if (AGENTS_VALUES.includes(String(old)))
        {
            delete into[AGENTS_KEY];
            changed = true;
            log(`  ${where} '${old}' removed (--agents-mine team) - the team's value serves you again`);
        }
        else log(`  !! ${where} kept - (${String(old).length} chars) is not one of claude, cursor, claude,cursor, so it is yours`);
    }

    // 4. SEEDS - absent-only, from the catalog, which is the one list. `seeds` narrows them: a joined child seeds only what
    // it owns (workspace roles and variables, D5) - the chain hands it the rest.
    for (const row of catalog)
    {
        if (row.written) continue;                       // step 5 owns these
        if (row.seed === false) continue;                // never written: the launch env or a hand-set value only
        if (seeds && !seeds(row.key)) continue;
        if (row.key === 'ALFRED_CODE_MEMORY' && memory && memory.value && !heldHere(row.key)) continue;                  // decided above
        if (row.key === 'ALFRED_CODE_DOCS_VERSIONING') continue;   // a decision, below
        if (row.key === 'ALFRED_CODE_HOOKS_OFF') continue;         // answered-wins, below
        if (present(row.key)) continue;
        env[row.key] = row.default;
        changed = true;
        log(`  ${seedAt(row.key)} env: ${row.key} seeded (${row.default === '' ? 'empty' : row.default})`);
    }

    // The docs versioning DECISION. `--docs-versioning` writes over a value already there; without
    // it the caller's seed rule answers, and only when the key is absent.
    if (docsVersioning && docsVersioning.value)
    {
        const { into, lab, mine } = at('ALFRED_CODE_DOCS_VERSIONING');
        const old = into.ALFRED_CODE_DOCS_VERSIONING;
        if (old !== docsVersioning.value) { into.ALFRED_CODE_DOCS_VERSIONING = docsVersioning.value; if (mine) changed = true; }
        log(`  ${lab} env: ALFRED_CODE_DOCS_VERSIONING ${old === undefined ? 'absent' : `'${old}'`} -> '${docsVersioning.value}'`
            + ` (${docsVersioning.why || '--docs-versioning'}${old === docsVersioning.value ? ', unchanged' : ''})`);
    }
    // A project outside any git repository seeds none (`noRepo`): the installer reads its docs versioning as `local` from the layout, and only a chosen value chains to a child.
    // D3: a linked child seeds the key only for a firm answer the workspace's value does not give (`chain` is that value);
    // otherwise the chain answers it, and the stack's seed would only shadow a later change at the workspace.
    else if (!present('ALFRED_CODE_DOCS_VERSIONING') && docsVersioning && docsVersioning.seed
        && !docsVersioning.noRepo && (docsVersioning.chain === undefined || (docsVersioning.firm && docsVersioning.seed !== docsVersioning.chain)))
    {
        env.ALFRED_CODE_DOCS_VERSIONING = docsVersioning.seed;
        changed = true;
        log(`  ${seedAt('ALFRED_CODE_DOCS_VERSIONING')} env: ALFRED_CODE_DOCS_VERSIONING seeded (${docsVersioning.seed})`);
    }

    // ALFRED_CODE_HOOKS_OFF: a walk that answered the hooks layer THIS run wins over the stored
    // value - the one exception to absent-only, because the user is looking at the question. The walk answers HOOKS, so a
    // stored `<hook>:<part>` entry (a part switched off, hook-prelude.mts partOff) is no part of its answer and is kept.
    if (hooksOffInputs)
    {
        if (applyHooksOffMerge(env, beneath, hooksOffInputs, log, label)) changed = true;
    }
    else if (hooksAnswered)
    {
        const { into, lab, mine } = at('ALFRED_CODE_HOOKS_OFF');
        // The stored list is the one that applies: this file's, else the one beneath (a user's off-list an older release
        // left in settings.json stays there, changed since) - an answer equal to it writes no shadowing copy.
        const own = Object.hasOwn(into, 'ALFRED_CODE_HOOKS_OFF');
        const stored = own ? into.ALFRED_CODE_HOOKS_OFF : beneath.ALFRED_CODE_HOOKS_OFF;
        const parts = String(stored || '').split(',').map((x) => x.trim()).filter((x) => x.indexOf(':') > 0).map((x) => renamedHooks[csvEntryKey(x)] || x);
        const off = parts.reduce(addCsvEntry, (hooksOff || []).join(','));
        if (!own && typeof stored === 'string' && stored === off) { /* applies already from the file beneath */ }
        else if (into.ALFRED_CODE_HOOKS_OFF !== off)
        { into.ALFRED_CODE_HOOKS_OFF = off; if (mine) changed = true; log(`  ${lab} env: ALFRED_CODE_HOOKS_OFF = ${off || '(empty - every hook runs)'}`); }
    }
    else
    {
        // A hook a release renamed (manifest `renamed.hooks`) stays off under its new name: the stored list is re-spelled
        // in each file that holds it, or the prelude no longer matches it and the hook the user switched off runs again.
        for (const [into, lab, mine] of files)
            if (respellHooksOff(into, renamedHooks, log, lab) && mine) changed = true;
        if (!present('ALFRED_CODE_HOOKS_OFF'))
        {
            env.ALFRED_CODE_HOOKS_OFF = '';
            changed = true;
            log(`  ${label} env: ALFRED_CODE_HOOKS_OFF seeded (empty - every hook runs)`);
        }
    }

    return changed;
}
