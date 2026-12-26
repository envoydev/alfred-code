// The rows of `variables.js env`: one per catalog key, then one per key the catalog does not list.
import * as layout from '../../stack/hooks/layout.mts';
import { BY_STACK_KEY } from '../install/hooks-off-constants.mts';
import { KEY as DOCS_VERSIONING_KEY } from '../install/versioning/constants.mts';
import { ALLOW_WHAT, FROM_WORKSPACE, LEFTOVER_KEYS, MODES, STACK_KEY_RE, UPDATE_COMMAND } from './constants.mts';
import { firstSentence, invalidReason } from './validate.mts';
import { holds, text } from './values.mts';
import type { CatalogRow, EnvRow, EnvState, Migration, Values } from './types.mts';


// Whether a `group_off` group is at its off value: only when its owner and every non-mode row riding with it all sit there.
function groupAtOff(row: CatalogRow, catalog: CatalogRow[], values: Values): boolean
{
    const owner = row.group_off !== undefined ? row : catalog.find((other) => row.asked_with && other.key === row.asked_with);
    if (owner?.group_off === undefined) return false;
    return [owner, ...catalog.filter((other) => other.asked_with === owner.key && !MODES[other.key])].every((member) => values.valueOf(member).value === owner.group_off);
}

// One catalog row. `probe` picks the docs versioning a project with no value would get.
export function catalogRow(row: CatalogRow, catalog: CatalogRow[], values: Values, probe: () => { state: EnvState; detail: string }): EnvRow
{
    const base = { key: row.key, ridesWith: row.asked_with ?? '-', what: firstSentence(row.what),
        ...(row.default !== undefined ? { fix: text(row.default) } : {}), ...(row.group_off !== undefined ? { groupOff: row.group_off } : {}) };
    if (row.secret === true || values.isSecret(row.key)) return { ...base, state: 'secret', detail: '', ...values.secretOf(row.key) };
    const got = values.valueOf(row);
    const make = (state: EnvState, detail = ''): EnvRow => ({ ...base, state, detail, ...got });
    const mode = MODES[row.key] && layout.MODE_KEYS.includes(row.key) ? `/alfred-code:mode:${MODES[row.key]?.command}` : '';
    const old = row.renamed_from;
    const oldLayer = old ? values.layers.find((layer) => holds(layer, old)) : undefined;
    if (old && oldLayer)
    {
        // The old spelling may be credential-shaped: then the value shown is its presence, never what it holds.
        const held = values.heldIn(oldLayer, old);
        return { ...make('renamed-from', mode ? `${old}; mode ${mode}` : old), ...(values.isSecret(old) ? held : {}), old: { key: old, ...held } };
    }
    if (mode) return make('mode', mode);
    if (got.source !== 'default')
    {
        const why = invalidReason(row.validate, got.value);
        if (why) return make('invalid', why);
        if (groupAtOff(row, catalog, values)) return make('group-off');
        return got.source.startsWith(FROM_WORKSPACE) ? make('workspace', got.source.slice(FROM_WORKSPACE.length)) : make('ok');
    }
    if (row.seed === false) return make('no-seed');
    if (row.key !== DOCS_VERSIONING_KEY) return make('introduced');
    const probed = probe();
    return make(probed.state, probed.detail);
}

// The state of a key the catalog does not list: a leftover path key, a migration's retired key, a credential-shaped key, or someone else's.
function extraState(key: string, raw: string, migrations: Migration[], values: Values): Pick<EnvRow, 'state' | 'detail'>
{
    if (LEFTOVER_KEYS.includes(key)) return { state: 'leftover', detail: UPDATE_COMMAND };
    const drop = migrations.find((m) => m.remove_settings_env?.key === key || m.fold_settings_env?.key === key);
    if (!drop) return { state: values.isSecret(key) ? 'secret' : 'other', detail: '' };
    const fold = drop.fold_settings_env;
    const folded = fold?.key === key && String(fold.when_value) === raw ? `; fold ${fold.into}=${fold.entry}` : '';
    return { state: 'retired', detail: `${drop.why ?? 'retired'}${folded}` };
}

// The keys the catalog does not list; the installer's own hooks-off record is no row.
export function extraRows(catalog: CatalogRow[], migrations: Migration[], values: Values): EnvRow[]
{
    const known = new Set<string>([...catalog.flatMap((row) => [row.key, ...(row.renamed_from ? [row.renamed_from] : [])]), ...layout.VARIABLE_KEYS, ...Object.values(layout.OLD_KEYS), BY_STACK_KEY]);
    const first = new Map(values.layers.toReversed().flatMap((layer) => Object.keys(layer.values).map((key) => [key, layer] as const)));
    return [...first].filter(([key]) => STACK_KEY_RE.test(key) && !known.has(key)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, layer]) =>
    {
        const { state, detail } = extraState(key, text(layer.values[key]), migrations, values);
        return { key, ...values.heldIn(layer, key), ridesWith: '-', what: state === 'other' && key === layout.ALLOW_OUTSIDE_ENV ? ALLOW_WHAT : '-', extra: true, state, detail };
    });
}
