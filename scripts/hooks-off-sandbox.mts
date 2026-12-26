// The end-to-end helpers the ALFRED_CODE_HOOKS_OFF suites share: the settings files of a seeded project, the hooks the
// stack ships, and a selection text that wires all of them but the ones a case leaves out.
import fs from 'node:fs';
import path from 'node:path';
import { readJsonOrNull } from './core/disk-reads.mts';
import { BY_STACK_KEY } from './install/hooks-off-constants.mts';
import { hookName, loadManifest } from './install/manifest.mts';
import { run, sandbox } from './default-selection-sandbox.mts';
import { HOOKS_OFF_KEY } from '../stack/hooks/layout-variables-constants.mts';

export const OFF_KEY = HOOKS_OFF_KEY;
export const BY_KEY = BY_STACK_KEY;

export const TYPED = 'docs-session';
export const STACK_OFF = 'guard-read-whole-file';
export const PART = 'guard-ungated-commit:push';

export const SELECTION = 'agent aspnet-implementer\nrule markdown-docs\n';
export const PLUGINS = JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true, scope: 'user' }]);
export const COPY_ROUTE = { ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false' };

const ROOT = path.join(import.meta.dirname, '..');

// A settings file: the keys the suites read.
export interface SettingsFile { env?: Record<string, string>; hooks?: unknown; permissions?: { allow?: string[] }; [key: string]: unknown }

export const readJson = (file: string): SettingsFile | null => readJsonOrNull(file) as SettingsFile | null;
export const localFile = (repo: string): string => path.join(repo, '.claude', 'settings.local.json');
export const sharedFile = (repo: string): string => path.join(repo, '.claude', 'settings.json');
export const hookFile = (repo: string, name: string): string => path.join(repo, '.claude', 'hooks', `${name}.js`);
export const wiresHook = (repo: string, name: string): boolean => JSON.stringify((readJson(localFile(repo)) || {}).hooks || {}).includes(`/.claude/hooks/${name}.js`);

// Sets `env[key]` in a settings file, making the folder and keeping the rest of the file.
export function writeKey(file: string, value: string, key: string = OFF_KEY): void
{
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const data = readJson(file) || {};
    data.env = { ...(data.env || {}), [key]: value };
    fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

export const keyAt = (file: string, key: string = OFF_KEY): string | undefined => ((readJson(file) || {}).env || {})[key];
export const hasKey = (file: string, key: string): boolean => Object.hasOwn((readJson(file) || {}).env || {}, key);

// The bare names of the hooks the release ships.
const shippedHooks = (): string[] => loadManifest(ROOT).catalogs.hooks.map(hookName);

// `base` plus one `hook <name>` line for each shipped hook not in `leaveOut`.
export const selectionWiring = (base: string, leaveOut: string[]): string =>
    `${base}${[...new Set(shippedHooks())].filter((name) => !leaveOut.includes(name)).map((name) => `hook ${name}\n`).join('')}`;

// An install with no --selection, in a throwaway project that `prepare` sets up: the default pick, the value the run left and its log.
export function bareInstall(prepare: (repo: string) => void, env: Record<string, string>): { local: string | undefined; record: string | undefined; out: string }
{
    const box = sandbox({});
    try
    {
        fs.writeFileSync(path.join(box.work, 'plugins.json'), PLUGINS);
        Object.assign(box.env, env);
        prepare(box.repo);
        const out = run(box, ['install', '--scope', 'project']);
        return { local: keyAt(localFile(box.repo)), record: keyAt(localFile(box.repo), BY_KEY), out };
    }
    finally { fs.rmSync(box.work, { recursive: true, force: true }); }
}
