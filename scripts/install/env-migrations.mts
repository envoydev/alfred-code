// meta/migrations.json keeps one entry per retirement, with the settings-env change inside it
// (rename / remove / clear / off / fold). applyEnv takes the five flat lists; this is the one translation.
interface MigrationEntry
{
    rename_settings_env?: { from: string; to: string };
    remove_settings_env?: { key: string; when_value?: string };
    clear_settings_env?: { key: string; when_value: string; to: string };
    off_settings_env?: { key: string; with: string[]; when_value: string[]; to: string };
    fold_settings_env?: { key: string; into: string; entry: string; when_value: string };
}

export interface EnvMigrations
{
    renames: [string, string][];
    retired: [string, string | null][];
    reseed: [string, string, string][];
    offWith: [string, string[], string[], string][];
    folds: [string, string, string, string][];
}

export function envMigrations(file?: { migrations?: MigrationEntry[] } | null): EnvMigrations
{
    const out: EnvMigrations = { renames: [], retired: [], reseed: [], offWith: [], folds: [] };
    for (const e of (file && file.migrations) || [])
    {
        if (e.rename_settings_env) out.renames.push([e.rename_settings_env.from, e.rename_settings_env.to]);
        if (e.remove_settings_env) out.retired.push([e.remove_settings_env.key, e.remove_settings_env.when_value ?? null]);
        if (e.clear_settings_env) out.reseed.push([e.clear_settings_env.key, e.clear_settings_env.when_value, e.clear_settings_env.to]);
        if (e.off_settings_env) out.offWith.push([e.off_settings_env.key, e.off_settings_env.with, e.off_settings_env.when_value, e.off_settings_env.to]);
        if (e.fold_settings_env) out.folds.push([e.fold_settings_env.key, e.fold_settings_env.into, e.fold_settings_env.entry, e.fold_settings_env.when_value]);
    }
    return out;
}
