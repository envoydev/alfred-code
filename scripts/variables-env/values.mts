// Where each key's value comes from: the files it may be held in, in the order a value is taken, and what a credential-shaped key shows.
import path from 'node:path';
import * as layout from '../../stack/hooks/layout.mts';
import * as variables from '../install/variables.mts';
import { accountSettings, presenceOf, settingsEnv } from './effects.mts';
import type { CatalogRow, Env, Held, Layer, Runner, Values } from './types.mts';

export const text = (value: unknown): string => (value === null || value === undefined ? '' : String(value));
export const holds = (layer: Layer, key: string): boolean => Object.hasOwn(layer.values, key);

export function valuesOf(root: string, catalog: CatalogRow[], secretKey: RegExp, { env, run }: { env: Env; run: Runner }): Values
{
    const claude = path.join(root, '.claude');
    const own = variables.fileOf(root, { env, dataRoot: variables.rootOf(root) });
    const account = accountSettings(env);
    const settingsLayer = (label: string, file: string): Layer => ({ label, file, values: settingsEnv(file) });
    const settings = [settingsLayer('settings.local.json', path.join(claude, 'settings.local.json')), settingsLayer('settings.json', path.join(claude, 'settings.json')), settingsLayer('account', account)];
    const [local, ...below] = settings;
    const layers = [...(local ? [local] : []), { label: 'own', file: own, values: layout.readVariables(own)?.values ?? {} }, ...below];
    const shown = new Map(variables.show(root, { env, catalog }).map((row) => [row.key, row]));

    // A key `show` never reads (the hook switch-offs, the auto-run mode): the settings files, then the launch env.
    const readOther = (key: string): Held | undefined =>
    {
        const at = settings.find((layer) => holds(layer, key));
        if (at) return { value: text(at.values[key]), source: at.label };
        const launched = env[key];
        return launched ? { value: launched, source: 'env' } : undefined;
    };
    const secretOf = (key: string): Held =>
    {
        const at = layers.find((layer) => holds(layer, key));
        return at ? { value: presenceOf(at.file, key, run), source: at.label } : { value: 'absent', source: 'default' };
    };
    const isSecret = (key: string): boolean => secretKey.test(key);
    return {
        layers, account, secretOf, isSecret,
        valueOf: (row) =>
        {
            const got = layout.VARIABLE_KEYS.includes(row.key) ? shown.get(row.key) : readOther(row.key);
            return got ? { value: text(got.value), source: got.source } : { value: text(row.default), source: 'default' };
        },
        heldIn: (layer, key) => (isSecret(key) ? secretOf(key) : { value: text(layer.values[key]), source: layer.label }),
    };
}
