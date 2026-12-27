// `variables.js env`: one line per row of the environment catalog, each stating what the walks (configure step 8, validate
// step 8) used to make the model decide - ok, introduced, probed, workspace, no-seed, invalid, renamed-from, retired, leftover,
// mode, group-off, secret - then the keys the catalog does not list (retired, leftover, other). The values and sources are
// the ones `variables.js show` reads (`show`, `variablesOf`); a key `show` never reads is taken from the settings files in the
// same order. A secret is stated by presence alone, through the secret guard's own `--presence` call, never by value.
//
// This file is the module's public face; its parts live in variables-env/.
import path from 'node:path';
import * as layout from '../stack/hooks/layout.mts';
import { AGENTS_KEY } from '../stack/hooks/layout-variables.mts';
import { FOLDER, IGNORE_FILE } from './install/agent-folders/constants.mts';
import { isStackTextIn } from './install/agent-folders/plan.mts';
import { agentsView } from './install/agents-mine.mts';
import { agentsDataRoot, readAgents } from './install/agents-read.mts';
import { rootOf } from './install/variables.mts';
import { allowRow } from './variables-env/allow.mts';
import { ASKED_BY_AGENTS_ROW, ASKED_BY_EXPERIENCE_ASK, MODES, SECRET_KEY_PATTERN, STALE_CURSOR_NOTE } from './variables-env/constants.mts';
import { probeVersioning, readJson, spawnRunner } from './variables-env/effects.mts';
import { catalogRow, extraRows } from './variables-env/rows.mts';
import type { CatalogRow, Env, EnvReport, EnvRow, Migration, Runner } from './variables-env/types.mts';
import { valuesOf } from './variables-env/values.mts';
import { readTextOrNull } from './core/disk-reads.mts';

export { allowProblemDetail, withGuardFacts } from './variables-env/allow.mts';
export { ASKED_BY_AGENTS_ROW } from './variables-env/constants.mts';
export { spawnRunner } from './variables-env/effects.mts';
export { invalidReason } from './variables-env/validate.mts';
export type { EnvRow, Runner } from './variables-env/types.mts';

interface Place { root: string; env: Env }

// What the agents choice does to the rows: a row no walk asks about says why, a stale `.cursor/.gitignore` is a note, and the choice's own lines follow.
function agentsNotes(rows: EnvRow[], { root, env }: Place): string[]
{
    const where = { configDir: env.CLAUDE_CONFIG_DIR, dataRoot: agentsDataRoot(root) };
    // One read of the choice, the installer's (`readAgents`); a malformed value reads as both here and shows as the catalog's INVALID row.
    const agents = readAgents(root, where);
    for (const row of rows)
    {
        // Claude Code's own tuning: with Claude Code left out of ALFRED_CODE_AGENTS the configure walk asks no auto-compact question; the view reads the reason.
        if (!agents.claude && MODES[row.key]?.command === 'auto-compact') row.notServed = layout.CLAUDE_NOT_SERVED;
        // The agents choice has its own ask row in the configure walk (the installer writes the answer), so the catalog row asks nothing.
        if (row.key === AGENTS_KEY) row.notServed = ASKED_BY_AGENTS_ROW;
        // The two experience values too (setup-plugin/references/experience-ask.md).
        if (layout.EXPERIENCE_KEYS.includes(row.key)) row.notServed = ASKED_BY_EXPERIENCE_ASK;
    }
    // Cursor left out and a `.cursor/.gitignore` that is the stack's text byte for byte: an earlier run made it, and the update takes it away.
    const isStale = !agents.cursor && isStackTextIn(FOLDER.cursor, readTextOrNull(path.join(root, FOLDER.cursor, IGNORE_FILE)));
    return isStale ? [STALE_CURSOR_NOTE] : [];
}

// Every view of these rows prints the notes (validate, configure, the plain listing): the two agents lines, or a choice that
// cannot be known. The one line of a plain read is no note.
function choiceNotes(rows: EnvRow[], { root, env }: Place): string[]
{
    const view = agentsView(root, { configDir: env.CLAUDE_CONFIG_DIR, dataRoot: agentsDataRoot(root) });
    const { team } = view.shown;
    // Where the team's value is good a bad one is the developer's own: the offered write is theirs, never the team's file.
    if (team && team.error === '') for (const row of rows) if (row.key === AGENTS_KEY && row.state === 'invalid') row.fix = `${team.value} --mine`;
    return view.asBefore ? [] : view.lines;
}

export function envRows(opts: { root: string; catalog: string; migrations: string; env?: Env; run?: Runner }): EnvReport
{
    const root = path.resolve(opts.root);
    const env = opts.env ?? process.env;
    const run = opts.run ?? spawnRunner;
    const { env: catalog = [], secret_key_pattern: pattern = SECRET_KEY_PATTERN } = readJson(opts.catalog) as { secret_key_pattern?: string; env?: CatalogRow[] };
    const migrations = (readJson(opts.migrations).migrations ?? []) as Migration[];
    const values = valuesOf(root, catalog, new RegExp(pattern, 'i'), { env, run });
    const { notes } = layout.variablesOf(root, { env, dataRoot: rootOf(root) });

    const listed = catalog.map((row) => catalogRow(row, catalog, values, () => probeVersioning(root, run)));
    const agents = agentsNotes(listed, { root, env });
    const allow = allowRow(root, env, values.account);
    // An experience value is text about a person, and these rows are pasted elsewhere: every view gets its length alone. The row's state was read from the text above.
    const reported = listed.map((row) => (layout.EXPERIENCE_KEYS.includes(row.key) ? { ...row, value: layout.experienceShown(row.value) } : row));
    const rows = [...reported, ...extraRows(catalog, migrations, values), ...(allow.row ? [allow.row] : [])];
    return { rows, notes: [...notes, ...agents, ...allow.notes, ...choiceNotes(rows, { root, env })] };
}

// One tab-separated line per row, then the `variables:` notes as `show` prints them. A tab or line end in a field reads as a space.
export function formatEnv(r: EnvReport): string
{
    const flat = (s: string): string => s.replace(/[\t\r\n]+/g, ' ');
    const lines = r.rows.map((row) => [row.key, flat(row.detail ? `${row.state} ${row.detail}` : row.state), flat(row.value), row.source, row.ridesWith || '-', flat(row.what) || '-'].join('\t'));
    return [...lines, ...r.notes].join('\n');
}
