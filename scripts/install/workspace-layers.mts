// Where a project's variable values can come from beside its own file: the settings layers the loader reads after it, and the
// stamp's rows that tell a stack seed from a value the user typed.
import path from 'node:path';
import * as layout from '../../stack/hooks/layout.mts';
import { readJson } from './json-file.mts';
import * as stamp from './stamp-command.mts';
import { accountDir } from '../core/account-dir.mts';
import { isPlainObject } from '../core/values.mts';
import type { Env } from './workspace-types.mts';

// The layers the loader reads after the own file and before the members (layout-variables.mts ownLayers' order): the first holding a
// value would answer once the own line left. Each is a [name, env object] pair; read through the loader's own `valueIn`.
export function heldLayers(projectRoot: string, env: Env): [string, Record<string, unknown>][]
{
    const envIn = (f: string): Record<string, unknown> => { const e = (readJson(f) || {}).env; return isPlainObject(e) ? e : {}; };
    return [['settings.json', envIn(path.join(projectRoot, '.claude', 'settings.json'))], ['account settings',
        envIn(path.join(accountDir(env), 'settings.json'))], ['the run\'s environment', layout.launchEnv(env)]];
}

// The first of those layers that holds `key`, as [name, value], else undefined. A settings file that cannot be read reads
// as empty, as the loader reads it. The one read both the installer's ranking and the remover use.
export function layerHolding(projectRoot: string, key: string, { env = process.env }: { env?: Env } = {}): [string, unknown] | undefined
{
    return heldLayers(projectRoot, env).map(([name, e]): [string, unknown] => [name, layout.valueIn(e, key)]).find(([, v]) => v !== undefined);
}

// The stamp ledger's rows for the project's variables file: env name -> the hash of the value the stack wrote there. {} with no
// stamp, no ledger or no such rows.
export function variablesRows(projectRoot: string): Record<string, string>
{
    const file = stamp.stampFiles({ projectRoot }).read;
    return ((file && stamp.readLedger(file)) || {}).env?.[layout.VARIABLES_LEDGER] || {};
}
