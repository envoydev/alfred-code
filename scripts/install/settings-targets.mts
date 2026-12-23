// Which settings file a run writes and the read-backs of the files.
import fs from 'node:fs';
import path from 'node:path';
import { parseJson } from './json-file.mts';
import * as variables from './variables.mts';
import { SettingsError, readSettings } from './settings-files.mts';
import type { Settings } from './settings-types.mts';
import { plain } from './settings-shape.mts';

// T16/R47 (I1): the ONE place that decides which file THIS run's own settings writes go to - a
// `local`-scope install's stack settings (and, per R47, its `autoMemoryEnabled` switch-off) are
// machine-personal, so they go to settings.local.json; every other scope keeps the shared file. Every
// write site names this helper instead of its own ternary, so the three call sites (writeSettings'
// own target, the memory import gate/switch-off, the --installed-only read-back) cannot drift apart.
export const settingsTarget = (claudeDir: string, scope: string): string => path.join(claudeDir, scope === 'local' ? 'settings.local.json' : 'settings.json');

// A link whose target sits in a folder that is not there: no write can land. A link to a file that exists, or one a write would
// create, is the user's own arrangement.
function dangles(file: string): boolean
{
    try { return !fs.existsSync(file) && !fs.existsSync(path.dirname(path.resolve(path.dirname(file), fs.readlinkSync(file)))); }
    catch { return false; } // no link there
}

/** The reason, and the advice, for a local settings file git tracks. */
export const TRACKED_LOCAL = 'tracked by git - git rm --cached it';

// '' when the stack may write the local settings file, else why not: a read error or a folder there, a parse or shape error,
// a file the repository owns, a file or nearest folder the run cannot write (Ruling 3).
export function localUnusable(file: string): string
{
    try { readSettings(file); } catch (e) { return e instanceof SettingsError && e.kind === 'unreadable' ? 'not writable' : 'not valid JSON'; }
    if (variables.tracked(file)) return TRACKED_LOCAL;
    if (dangles(file)) return 'a link into a folder that does not exist';
    let at = file;
    while (!fs.existsSync(at) && path.dirname(at) !== at) at = path.dirname(at);
    try { fs.accessSync(at, fs.constants.W_OK); return ''; } catch { return 'not writable'; }
}

// The settings files here that exist but do not parse - readBackSettings reads each as {} without a word, so a plan-out
// built on it would look like a set with nothing in it.
export function unreadableSettings(claudeDir: string): string[]
{
    return ['settings.json', 'settings.local.json'].filter((name) =>
    {
        let text;
        try { text = fs.readFileSync(path.join(claudeDir, name), 'utf8'); } catch { return false; }
        try { parseJson(text); return false; } catch { return true; }
    });
}

// What the read-backs read, fail-soft (an unreadable file reads as empty). At project and user scope, settings.json
// alone - the inherited view the writer's N6 rule and R98's docs root read (the stack's own rows sit in
// settings.local.json at every scope since mode v2 stage 2, and the read-back that sees them passes 'local'). At local
// scope settings.local.json is laid over settings.json (N5) for the two keys the read-back uses: `env` key by key with
// local winning, and `permissions.deny` combined. Every other key is the local file's whole where it has one -
// `permissions.allow` / `ask` / `additionalDirectories`, `enabledPlugins`, `hooks` included - so this is NOT the view
// Claude Code resolves, which combines every list across files: a caller that reads more than `env` and `deny` needs
// its own merge.
export function readBackSettings(claudeDir: string, scope: string): Settings
{
    const obj = (v: unknown): Record<string, unknown> => (plain(v) ? v : {});
    const read = (name: string): Record<string, unknown> => { try { return obj(parseJson(fs.readFileSync(path.join(claudeDir, name), 'utf8'))); } catch { return {}; } };
    if (scope !== 'local') return read('settings.json');
    const shared = read('settings.json');
    const local = read('settings.local.json');
    const deny = (s: Record<string, unknown>): string[] => (Array.isArray(obj(s.permissions).deny) ? (obj(s.permissions).deny as string[]) : []);
    return {
        ...shared, ...local,
        env: { ...obj(shared.env), ...obj(local.env) },
        permissions: { ...obj(shared.permissions), ...obj(local.permissions), deny: [...new Set([...deny(shared), ...deny(local)])] },
    };
}

// M1 (Task 22 fix round 1): the deny entries only settings.json holds - at local scope, what the read
// sees that this run never writes.
export function sharedOnlyDeny(claudeDir: string): string[]
{
    const deny = (name: string): string[] => { try { const d = parseJson(fs.readFileSync(path.join(claudeDir, name), 'utf8')); return Array.isArray(d.permissions.deny) ? d.permissions.deny : []; } catch { return []; } };
    const personal = new Set(deny('settings.local.json'));
    return deny('settings.json').filter((d) => !personal.has(d));
}
