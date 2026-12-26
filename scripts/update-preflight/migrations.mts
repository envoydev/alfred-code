// The migrations catalog's `detect` rules, evaluated against one install: pure - the caller hands in the settings and whether a file exists.
import type { DetectViews, FileProbe, Migration, Settings } from './types.mts';

const holdsKey = (env: Record<string, unknown>, key: string): boolean => Object.hasOwn(env, key);
const isEnvDetect = (entry: Migration): boolean => Object.keys(entry.detect || {}).some((k) => k.startsWith('settings_env_'));
const detectKind = (entry: Migration): string => Object.keys(entry.detect || {})[0] || 'unknown';

// Whether a settings file wires a hook whose command names the rule's file, under the rule's event where it gives one (`<file>[::<event>]`).
function wiresHook(rule: string, settings: Settings | null): boolean
{
    const [file = '', event] = rule.split('::');
    return Object.entries((settings && settings.hooks) || {}).some(([name, groups]) => (!event || name === event)
        && (Array.isArray(groups) ? groups : []).some((group) => ((group && group.hooks) || [])
            .some((hook) => [(hook && hook.command) || '', ...(hook && Array.isArray(hook.args) ? hook.args : [])].join(' ').includes(file))));
}

// One entry's `detect` against the install root. Unknown kinds never fire - a
// catalog written by a newer release must not make an older preflight claim a detection.
function detects(entry: Migration, settings: Settings | null, fileExists: FileProbe): boolean
{
    const rule = entry.detect || {};
    const env = settings && settings.env;
    if (rule.file_exists) return fileExists(rule.file_exists);
    if (rule.settings_env_key) return Boolean(env && holdsKey(env, rule.settings_env_key));
    if (rule.settings_env_value) return Boolean(env && String(env[rule.settings_env_value.key]) === String(rule.settings_env_value.equals));
    if (rule.settings_env_all)
    {
        const { keys = [], equals } = rule.settings_env_all;
        return Boolean(env && keys.length && keys.every((key) => holdsKey(env, key) && String(env[key]) === String(equals)));
    }
    return rule.settings_hook_wired ? wiresHook(String(rule.settings_hook_wired), settings) : false;
}

// The actionable fields of ONE fired entry, as `label, value` pairs. Only what the caller acts
// on: the reason it names in the report, the follow-up it prints, and the edits it applies.
function migrationFields(e: Migration): [string, string][]
{
    const out: [string, string][] = [];
    if (e.why) out.push(['why', e.why]);
    if (e.then) out.push(['then', e.then]);
    if (Array.isArray(e.remove) && e.remove.length) out.push(['remove', e.remove.join(', ')]);
    if (e.unwire_settings_hook) out.push(['unwire', e.unwire_settings_hook]);
    if (e.rename_settings_env) out.push(['env-rename', `${e.rename_settings_env.from} -> ${e.rename_settings_env.to}`]);
    if (e.remove_settings_env) out.push(['env-remove', e.remove_settings_env.key]);
    if (e.clear_settings_env) out.push(['env-reset', `${e.clear_settings_env.key}: ${e.clear_settings_env.when_value} -> ${e.clear_settings_env.to}`]);
    if (e.fold_settings_env) out.push(['env-fold', `${e.fold_settings_env.key}: ${e.fold_settings_env.when_value} -> ${e.fold_settings_env.into} += ${e.fold_settings_env.entry} (any other value goes)`]);
    if (e.off_settings_env) out.push(['env-off', `${e.off_settings_env.key}: ${[...(e.off_settings_env.when_value || []), 'absent'].join(' | ')} -> ${e.off_settings_env.to} (with ${(e.off_settings_env.with || []).join(', ')} at ${e.off_settings_env.to})`]);
    return out;
}

function fires(entry: Migration, views: DetectViews, fileExists: FileProbe): boolean
{
    const more = isEnvDetect(entry) ? [views.localStack, views.loaded] : [views.layered];
    return [views.settings, ...more.filter((view) => view !== null)].some((view) => detects(entry, view, fileExists));
}

// The `migration:` lines: every field the caller ACTS on, for the entries that fired - so the catalog
// itself never has to be opened. Reading 'that one entry by id' still pulled the file
// into context (measured: 2,182 of a 5,180-char read was the maintainer `_comment`, 42%,
// paid again on every update of every consuming project). An entry that did not fire
// prints nothing, so the cost scales with what is true of THIS install.
export function migrationLines(entries: readonly Migration[], views: DetectViews, fileExists: FileProbe): string[]
{
    const lines = entries.filter((entry) => fires(entry, views, fileExists))
        .flatMap((entry) => [`migration: ${entry.id}\t${detectKind(entry)}`, ...migrationFields(entry).map(([label, value]) => `  ${label}: ${value}`)]);
    return lines.length ? lines : ['migrations: none detected'];
}
