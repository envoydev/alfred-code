// `variables.js env`: one line per row of the environment catalog, each stating what the walks (configure step 8, validate
// step 8) used to make the model decide - ok, introduced, probed, workspace, no-seed, invalid, renamed-from, retired, leftover,
// mode, group-off, secret - then the keys the catalog does not list (retired, leftover, other). The values and sources are
// the ones `variables.js show` reads (`show`, `variablesOf`); a key `show` never reads is taken from the settings files in the
// same order. A secret is stated by presence alone, through the secret guard's own `--presence` call, never by value.
//
// `Runner` is the one seam for a child process: the CLI spawns it, a test hands in a stub.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as layout from '../stack/hooks/layout.mts';
import { real } from '../stack/hooks/guard-cross-project-write-base.mts';
import { keyEntry, pluginFacts, refusalContext } from '../stack/hooks/guard-cross-project-write-allow.mts';
import { expandTilde } from '../stack/hooks/guard-cross-project-write-helpers.mts';
import { inside, realish } from '../stack/hooks/guard-cross-project-write-roots.mts';
import { guardCrossProjectWriteState } from '../stack/hooks/guard-cross-project-write-state.mts';
import { nativePath, resolveOn } from '../stack/hooks/shell-writes-constants.mts';
import { variablesTrust } from '../stack/hooks/variables-trust.mts';
import { AGENTS_KEY, CURSOR_NOT_SERVED } from '../stack/hooks/layout-variables.mts';
import { agentsDataRoot, readAgents } from './install/agents-read.mts';
import { agentsView } from './install/agents-mine.mts';
import { FOLDER, IGNORE_FILE } from './install/agent-folders/constants.mts';
import { isStackTextIn } from './install/agent-folders/plan.mts';
import * as variables from './install/variables.mts';
import { BY_STACK_KEY } from './install/hooks-off-constants.mts';

export type Runner = (argv: string[], opts: { timeoutMs: number; cwd?: string }) => { status: number | null; stdout: string; stderr: string };

// Runs `node <argv>`; a child past its bound returns status null, any other failure to start status 1.
export const spawnRunner: Runner = (argv, opts) =>
{
    const got = spawnSync(process.execPath, argv, { ...(opts.cwd ? { cwd: opts.cwd } : {}), encoding: 'utf8', timeout: opts.timeoutMs, windowsHide: true });
    const timedOut = got.status === null && (got.signal !== null || (got.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT');
    if (timedOut) return { status: null, stdout: got.stdout ?? '', stderr: got.stderr ?? '' };
    if (got.error) return { status: 1, stdout: got.stdout ?? '', stderr: got.error.message };
    return { status: got.status, stdout: got.stdout ?? '', stderr: got.stderr ?? '' };
};

export type EnvState = 'ok' | 'introduced' | 'probed' | 'workspace' | 'no-seed' | 'invalid' | 'renamed-from' | 'retired' | 'leftover' | 'mode' | 'group-off' | 'secret' | 'other';
// `old` rides a renamed-from row: the old spelling with the value and source it is held at (presence only for a credential-shaped one),
// which `status` lists as its own row. `extra` marks a key the catalog does not list. `fix` is the catalog's default and `groupOff` its off value, for the views.
export interface EnvRow { key: string; state: EnvState; detail: string; value: string; source: string; ridesWith: string; what: string; notServed?: string; old?: { key: string; value: string; source: string }; extra?: true; fix?: string; groupOff?: string }

interface Validate { type?: string; values?: string[]; min?: number; max?: number; off?: string; follow?: string }
interface CatalogRow { key: string; default?: unknown; renamed_from?: string; seed?: boolean; list?: boolean; group_off?: string; asked_with?: string; secret?: boolean; what?: string; validate?: Validate }
interface Migration { why?: string; remove_settings_env?: { key: string }; fold_settings_env?: { key: string; when_value?: string; into?: string; entry?: string } }
type Env = NodeJS.ProcessEnv;

const PROBE_MS = 20_000;
const VERSIONING_KEY = 'ALFRED_CODE_DOCS_VERSIONING';
const LEFTOVER_KEYS = ['ALFRED_CODE_DOCS_PATH', 'ALFRED_CODE_DATA_PATH'];
export const ASKED_BY_AGENTS_ROW = 'asked by the agents row';
const MODE_COMMANDS: Record<string, string> = {
    ALFRED_CODE_AUTO_RUN: 'auto-run', ALFRED_CODE_AUTO_COMPACT: 'auto-compact', ALFRED_CODE_SCORING: 'scoring',
    ALFRED_CODE_SCORING_LEVEL: 'scoring', ALFRED_CODE_SCORING_ROUNDS: 'scoring', ALFRED_CODE_SCORING_END: 'scoring', ALFRED_CODE_SCORING_STALL: 'scoring', ALFRED_CODE_SCORING_FLOOR: 'scoring',
    ALFRED_CODE_GUARD_LEVEL: 'guard-level',
};
const STALE_CURSOR_NOTE = `!! agents: ${FOLDER.cursor}/${IGNORE_FILE} is the stack's and ${CURSOR_NOT_SERVED} - /alfred-code:update removes it`;
const GUARD = fileURLToPath(new URL('../stack/hooks/guard-secret-value.js', import.meta.url));

// A settings file's `env` object as the loader reads it (layout-variables.mts settingsEnv): a missing, garbage or env-less file is null, with no note.
function settingsEnv(file: string): Record<string, unknown> | null
{
    try
    {
        const data: unknown = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
        const env = data !== null && typeof data === 'object' ? (data as { env?: unknown }).env : null;
        return env !== null && typeof env === 'object' && !Array.isArray(env) ? (env as Record<string, unknown>) : null;
    }
    catch { return null; }
}

interface Layer { label: string; file: string; values: Record<string, unknown> }
const holds = (layer: Layer, key: string): boolean => Object.hasOwn(layer.values, key);
const text = (value: unknown): string => (value === null || value === undefined ? '' : String(value));

const readText = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const readJson = (file: string): Record<string, unknown> => JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;

// The first sentence of a catalog `what`, whole, on one line. An abbreviation (`e.g.`, `i.e.`) ends no sentence.
function clause(what: string | undefined): string
{
    const flat = (what ?? '').replace(/\s+/g, ' ').trim();
    const end = flat.search(/(?<!\be\.g|\bi\.e)\.(?=\s|$)/);
    return end === -1 ? flat : flat.slice(0, end);
}

const list = (items: string[]): string => (items.length > 1 ? `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}` : (items[0] ?? ''));

// The reason a held value fails the row's `validate` shape, or null. The row's `off` value always passes.
export function invalidReason(validate: Validate | undefined, value: string): string | null
{
    if (!validate?.type) return null;
    if (validate.off !== undefined && value === validate.off) return null;
    const whole = /^\d+$/.test(value);
    const n = Number(value);
    switch (validate.type)
    {
        case 'enum':
            return validate.values?.includes(value) ? null : `expected ${list(validate.values ?? [])}`;
        case 'percent':
            return whole && n >= (validate.min ?? 0) && n <= (validate.max ?? 100) ? null : `expected a percent from ${validate.min ?? 0} to ${validate.max ?? 100}`;
        case 'int':
            return whole && n >= (validate.min ?? 0) && n <= (validate.max ?? Infinity) ? null : `expected a whole number from ${validate.min ?? 0} to ${validate.max ?? 'any'}`;
        case 'tokens':
            return whole && n >= (validate.min ?? 0) ? null : `expected a whole number of tokens, ${validate.min ?? 0} or more`;
        case 'hours':
            return /^\d+(\.\d+)?$/.test(value) || (validate.follow !== undefined && value === validate.follow) ? null
                : `expected a number of hours, 0 or more${validate.follow ? `, or '${validate.follow}'` : ''}`;
        case 'csv':
        {
            if (!validate.values) return null;
            const bad = value.split(',').map((s) => s.trim()).filter((s) => s !== '' && !validate.values?.includes(s));
            return bad.length ? `expected a csv of ${list(validate.values)}` : null;
        }
        default:
            return null;
    }
}

// The probe the bodies run: `.claude/hooks/docs.js status`, its `mode:` line read as the versioning it would pick.
function probeVersioning(root: string, run: Runner): { state: EnvState; detail: string }
{
    const got = run([path.join(root, '.claude', 'hooks', 'docs.js'), 'status'], { timeoutMs: PROBE_MS, cwd: root });
    if (got.status === null) return { state: 'invalid', detail: 'probe timed out' };
    if (got.status !== 0) return { state: 'invalid', detail: `probe failed - ${got.stderr.trim().split(/\r?\n/)[0] || `exit ${got.status}`}` };
    const line = /^mode:\s*(\S+)\s*\((.*)\)\s*$/m.exec(got.stdout);
    const value = line?.[1] === 'git' ? 'git' : line?.[1] === 'overlay' ? 'local' : '';
    return value ? { state: 'probed', detail: `${value} - ${line?.[2] ?? ''}` } : { state: 'invalid', detail: 'probe failed - no readable mode line' };
}

// A secret key's presence: `set (N chars)`, `empty` or `absent`, never the value. A variables.json is read here (the secret guard's
// `--presence` reads dotenv lines); any other file goes through the guard.
function presenceOf(file: string, key: string, run: Runner): string
{
    if (path.basename(file) === layout.VARIABLES_FILE)
    {
        const got = layout.readVariables(file);
        if (!got || got.malformed) return 'unknown (presence read failed)';
        const held = got.values[key];
        return held === undefined ? 'absent' : held === '' ? 'empty' : `set (${held.length} chars)`;
    }
    const got = run([GUARD, '--presence', file, key], { timeoutMs: PROBE_MS });
    if (got.status !== 0) return got.status === null ? 'unknown (presence read timed out)' : 'unknown (presence read failed)';
    const found = new RegExp(`^${key}=(.*)$`, 'm').exec(got.stdout);
    return found ? (found[1] ?? '').replace(/\s*\(present, no value\)$/, '').trim() : 'absent';
}

// ---- AllowWriteOutside: the key's row, and the notes that say why an entry opens nothing or may still draw Claude Code's own ask ----
// The one clause both rows carry: the env key and the variables.json key are one merged list.
const ALLOW_WHAT = `folders outside the workspace opened without an ask - merged with ${layout.ALLOW_OUTSIDE_KEY} in variables.json`;
// The detail of an invalid key: the reader's own words, with ' - not read' added only where they do not already say it.
export function allowProblemDetail(problem: string | null): string
{
    if (problem === null) return 'variables.json could not be read';
    // Only the reader's two whole sentences stand as they are. A match anywhere else can sit inside a quoted item, which is the user's text.
    const own = problem === 'variables.json could not be read' || problem.endsWith(` is not read - the key is ${layout.ALLOW_OUTSIDE_KEY}`);
    return own ? problem : `${problem} - not read`;
}
// The real path of each `permissions.additionalDirectories` entry of the given settings files, resolved as the guard resolves an allowance (the cell holds
// the facts - call it inside withGuardFacts); a relative one is taken from the project root.
function additionalFolders(files: string[], root: string): string[]
{
    return files.flatMap((file) =>
    {
        try
        {
            const data: unknown = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\u{FEFF}/u, ''));
            const held = ((data as { permissions?: { additionalDirectories?: unknown } } | null)?.permissions?.additionalDirectories);
            return Array.isArray(held) ? held.filter((item): item is string => typeof item === 'string').map((item) => { const native = nativePath(expandTilde(item)); return realish(path.isAbsolute(native) ? native : path.resolve(root, native)); }) : [];
        }
        catch { return []; }
    });
}
// Runs `body` with the guard's cell holding what the guard's setup gives it for a session in `root` - the native-path and drive-anchor steps shell-writes.mts gives
// it, empty path memos, the root's real path, the plugin facts - and puts the cell back after. Status uses it to call keyEntry and refusalContext as the guard does.
// It lives here, not in the guard part: the guard loads shell-writes.mts on use and asks without it, so the guard part imports nothing the guard does not need.
const FACT_FIELDS = ['ROOT', 'nativePath', 'resolveOn', 'realishSeen', 'realExisting', 'linkHere', 'PLUGIN_TREES', 'PLUGIN_ROOT'] as const;
export function withGuardFacts<T>(root: string, body: () => T): T
{
    const cell = guardCrossProjectWriteState;
    const saved = FACT_FIELDS.map((field) => [field, cell[field]] as const);
    try
    {
        Object.assign(cell, { nativePath, resolveOn, realishSeen: new Map(), linkHere: new Map(), realExisting: new Map(), ROOT: real(root), PLUGIN_TREES: [], PLUGIN_ROOT: null });
        const facts = pluginFacts();
        Object.assign(cell, { PLUGIN_TREES: facts.trees, PLUGIN_ROOT: facts.root });
        return body();
    }
    finally { for (const [field, value] of saved) (cell as Record<string, unknown>)[field] = value; }
}
// The key's row, or null where the project holds no key (an empty list included). The state is the one the guard acts on: `variablesTrust` is its own call.
function allowRow(root: string, env: Env, accountSettings: string): { row: EnvRow | null; notes: string[] }
{
    const key = layout.allowOutsideOf(root, { env });
    if (key.problem === null && key.entries.length === 0) return { row: null, notes: [] };
    const base = { key: layout.ALLOW_OUTSIDE_KEY, value: key.entries.join(', '), source: 'own', ridesWith: '-', what: ALLOW_WHAT, extra: true as const };
    if (key.problem !== null || key.file === null) return { row: { ...base, state: 'invalid', detail: allowProblemDetail(key.problem) }, notes: [] };
    const trust = variablesTrust(key.file, { root });
    const ignored = { tracked: layout.ALLOW_OUTSIDE_TRACKED_NOTE, norepo: layout.ALLOW_OUTSIDE_NOREPO_NOTE, unknown: layout.ALLOW_OUTSIDE_GIT_UNKNOWN_NOTE, untracked: '' }[trust];
    const row: EnvRow = ignored ? { ...base, state: 'invalid', detail: ignored } : { ...base, state: 'other', detail: '' };
    // The guard's own resolve-and-refuse step (keyEntry), on the facts the guard's setup gives the cell: status can never call used an entry the guard refuses.
    const notes = withGuardFacts(root, () =>
    {
        let ctx: ReturnType<typeof refusalContext>;
        try { ctx = refusalContext(); }
        catch { return [`!! variables: ${layout.ALLOW_OUTSIDE_KEY} is not used - the home folder cannot be listed, so the guard cannot judge its entries`]; } // the guard opens nothing from the key then
        const covered = trust === 'untracked'
            ? additionalFolders([path.join(root, '.claude', 'settings.local.json'), path.join(root, '.claude', 'settings.json'), accountSettings], root) : [];
        return key.entries.flatMap((entry) =>
        {
            const one = keyEntry(entry, ctx);
            if ('why' in one) return [`!! variables: ${layout.ALLOW_OUTSIDE_KEY} entry ${entry} is not used - ${one.why}`];
            const hint = trust === 'untracked' && !covered.some((dir) => inside(one.real, dir));
            return hint ? [`-- variables: ${layout.ALLOW_OUTSIDE_KEY} entry ${entry} is not in permissions.additionalDirectories - Claude Code may still ask; add it in .claude/settings.local.json`] : [];
        });
    });
    return { row, notes };
}

export function envRows(opts: { root: string; catalog: string; migrations: string; env?: Env; run?: Runner }): { rows: EnvRow[]; notes: string[] }
{
    const root = path.resolve(opts.root);
    const env = opts.env ?? process.env;
    const run = opts.run ?? spawnRunner;
    const catalogFile = readJson(opts.catalog) as { secret_key_pattern?: string; env?: CatalogRow[] };
    const rows = catalogFile.env ?? [];
    const migrations = ((readJson(opts.migrations).migrations ?? []) as Migration[]);
    const secretKey = new RegExp(catalogFile.secret_key_pattern ?? '(TOKEN|SECRET|KEY|PASSWORD|PASSWD|DSN|CREDENTIAL|AUTH)$', 'i');

    const claude = path.join(root, '.claude');
    const own = variables.fileOf(root, { env, dataRoot: variables.rootOf(root) });
    const account = path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json');
    const layers: Layer[] = [
        { label: 'settings.local.json', file: path.join(claude, 'settings.local.json'), values: settingsEnv(path.join(claude, 'settings.local.json')) ?? {} },
        { label: 'own', file: own, values: layout.readVariables(own)?.values ?? {} },
        { label: 'settings.json', file: path.join(claude, 'settings.json'), values: settingsEnv(path.join(claude, 'settings.json')) ?? {} },
        { label: 'account', file: account, values: settingsEnv(account) ?? {} },
    ];
    const [local, , shared, acct] = layers as [Layer, Layer, Layer, Layer];

    const shown = new Map(variables.show(root, { env, catalog: rows }).map((r) => [r.key, r]));
    const { notes } = layout.variablesOf(root, { env, dataRoot: variables.rootOf(root) });

    // A key `show` never reads (the hook switch-offs, the auto-run mode): the settings files, then the launch env.
    const readOther = (key: string): { value: string; source: string } | null =>
    {
        for (const layer of [local, shared, acct]) if (holds(layer, key)) return { value: text(layer.values[key]), source: layer.label };
        const launched = env[key];
        return launched !== undefined && launched !== '' ? { value: launched, source: 'env' } : null;
    };
    const valueOf = (row: CatalogRow): { value: string; source: string } =>
    {
        const got = layout.VARIABLE_KEYS.includes(row.key) ? shown.get(row.key) : readOther(row.key);
        return got ? { value: text(got.value), source: got.source } : { value: text(row.default), source: 'default' };
    };
    const secretRow = (key: string): { value: string; source: string } =>
    {
        const at = layers.find((layer) => holds(layer, key));
        return at ? { value: presenceOf(at.file, key, run), source: at.label } : { value: 'absent', source: 'default' };
    };
    const byKey = new Map(rows.map((r) => [r.key, r]));
    // A `group_off` group is at its off value only when its owner and every non-mode row riding with it all sit there.
    const groupAtOff = (row: CatalogRow): boolean =>
    {
        const owner = row.group_off !== undefined ? row : row.asked_with ? byKey.get(row.asked_with) : undefined;
        if (owner?.group_off === undefined) return false;
        const members = [owner, ...rows.filter((r) => r.asked_with === owner.key && !MODE_COMMANDS[r.key])];
        return members.every((m) => valueOf(m).value === owner.group_off);
    };

    const out: EnvRow[] = rows.map((row) =>
    {
        const base = { key: row.key, ridesWith: row.asked_with ?? '-', what: clause(row.what),
            ...(row.default !== undefined ? { fix: text(row.default) } : {}), ...(row.group_off !== undefined ? { groupOff: row.group_off } : {}) };
        if (row.secret === true || secretKey.test(row.key)) return { ...base, state: 'secret', detail: '', ...secretRow(row.key) };
        const got = valueOf(row);
        const make = (state: EnvState, detail = ''): EnvRow => ({ ...base, state, detail, ...got });
        const mode = MODE_COMMANDS[row.key] && layout.MODE_KEYS.includes(row.key) ? `/alfred-code:mode:${MODE_COMMANDS[row.key]}` : '';
        const old = row.renamed_from && layers.some((layer) => holds(layer, row.renamed_from as string)) ? row.renamed_from : '';
        if (old)
        {
            // The old spelling may be credential-shaped: then the value shown is its presence, never what it holds.
            const layer = layers.find((l) => holds(l, old)) as Layer;
            const held = secretKey.test(old) ? secretRow(old) : got;
            const oldHeld = secretKey.test(old) ? secretRow(old) : { value: text(layer.values[old]), source: layer.label };
            return { ...make('renamed-from', mode ? `${old}; mode ${mode}` : old), ...held, old: { key: old, ...oldHeld } };
        }
        if (mode) return make('mode', mode);
        if (got.source !== 'default')
        {
            const why = invalidReason(row.validate, got.value);
            if (why) return make('invalid', why);
            if (groupAtOff(row)) return make('group-off');
            if (got.source.startsWith('from ')) return make('workspace', got.source.slice('from '.length));
            return make('ok');
        }
        if (row.seed === false) return make('no-seed');
        if (row.key === VERSIONING_KEY)
        {
            const probed = probeVersioning(root, run);
            return make(probed.state, probed.detail);
        }
        return make('introduced');
    });

    // Claude Code's own tuning: with Claude Code left out of ALFRED_CODE_AGENTS the configure walk asks no auto-compact question; the view reads the reason.
    // One read of the choice, the installer's (`readAgents`); a malformed value reads as both here and shows as the catalog's INVALID row.
    const agents = readAgents(root, { configDir: env.CLAUDE_CONFIG_DIR, dataRoot: agentsDataRoot(root) });
    if (!agents.claude) for (const row of out) if (MODE_COMMANDS[row.key] === 'auto-compact') row.notServed = layout.CLAUDE_NOT_SERVED;
    // The agents choice has its own ask row in the configure walk (the installer writes the answer), so the catalog row asks nothing.
    for (const row of out) if (row.key === AGENTS_KEY) row.notServed = ASKED_BY_AGENTS_ROW;
    // Cursor left out and a `.cursor/.gitignore` that is the stack's text byte for byte: an earlier run made it, and the update takes it away.
    if (!agents.cursor && isStackTextIn(FOLDER.cursor, readText(path.join(root, FOLDER.cursor, IGNORE_FILE)))) notes.push(STALE_CURSOR_NOTE);

    // The keys the catalog does not list (the installer's own hooks-off record is no row): a migration's retired key, a leftover path key, a credential-shaped key, or someone else's.
    const known = new Set<string>([...byKey.keys(), ...rows.flatMap((r) => (r.renamed_from ? [r.renamed_from] : [])), ...layout.VARIABLE_KEYS, ...Object.values(layout.OLD_KEYS), BY_STACK_KEY]);
    const extra = [...new Set(layers.flatMap((layer) => Object.keys(layer.values)))].filter((k) => /^ALFRED_CODE_[A-Za-z0-9_]+$/.test(k) && !known.has(k)).sort();
    for (const key of extra)
    {
        const layer = layers.find((l) => holds(l, key)) as Layer;
        const raw = text(layer.values[key]);
        // A credential-shaped key shows its presence in every state, never its value.
        const row = { key, ...(secretKey.test(key) ? secretRow(key) : { value: raw, source: layer.label }), ridesWith: '-', what: '-', extra: true as const };
        const drop = migrations.find((m) => m.remove_settings_env?.key === key || m.fold_settings_env?.key === key);
        if (LEFTOVER_KEYS.includes(key)) out.push({ ...row, state: 'leftover', detail: '/alfred-code:update' });
        else if (drop)
        {
            const fold = drop.fold_settings_env;
            const folded = fold?.key === key && String(fold.when_value) === raw ? `; fold ${fold.into}=${fold.entry}` : '';
            out.push({ ...row, state: 'retired', detail: `${drop.why ?? 'retired'}${folded}` });
        }
        else if (secretKey.test(key)) out.push({ ...row, state: 'secret', detail: '' });
        else out.push({ ...row, state: 'other', detail: '', ...(key === layout.ALLOW_OUTSIDE_ENV ? { what: ALLOW_WHAT } : {}) });
    }
    const allow = allowRow(root, env, account);
    if (allow.row) out.push(allow.row);
    notes.push(...allow.notes);
    // Every view of these rows prints the notes (validate, configure, the plain listing): the two agents lines, or a choice that
    // cannot be known. The one line of a plain read is no note.
    const view = agentsView(root, { configDir: env.CLAUDE_CONFIG_DIR, dataRoot: agentsDataRoot(root) });
    if (!view.asBefore) notes.push(...view.lines);
    // Where the team's value is good a bad one is the developer's own: the offered write is theirs, never the team's file.
    const team = view.shown.team;
    if (team && team.error === '')
    {
        for (const row of out) if (row.key === AGENTS_KEY && row.state === 'invalid') row.fix = `${team.value} --mine`;
    }
    return { rows: out, notes };
}

// One tab-separated line per row, then the `variables:` notes as `show` prints them. A tab or line end in a field reads as a space.
export function formatEnv(r: { rows: EnvRow[]; notes: string[] }): string
{
    const flat = (s: string): string => s.replace(/[\t\r\n]+/g, ' ');
    const lines = r.rows.map((row) => [row.key, flat(row.detail ? `${row.state} ${row.detail}` : row.state), flat(row.value), row.source, row.ridesWith || '-', flat(row.what) || '-'].join('\t'));
    return [...lines, ...r.notes].join('\n');
}
