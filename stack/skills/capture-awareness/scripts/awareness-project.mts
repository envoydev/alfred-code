// awareness-project.mts - what the project's files say before the inventory: its docs root, its install stamp and the precheck.
import path from 'node:path';
import type { Precheck, PrecheckHit } from './awareness-types.mts';
import { DOCS_PATH_KEYS, GENERATED_RULE, GENERATED_RULES, STAMPS, WATCHED, WATCH_DEPTH } from './awareness-source-constants.mts';
import { readDir, readText, relTo, statOf } from './awareness-io.mts';
import { dataRoot } from './awareness-routing.mts';

// This script has no hook-prelude.mts to share, so it reads the settings itself.
export function docsRoot(projectRoot: string): { value: string; from: string }
{
    for (const key of DOCS_PATH_KEYS)
    {
        if (process.env[key]) return { value: process.env[key], from: `${key} in the environment` };
    }
    // A local-scope install writes the key into settings.local.json, which is read over settings.json (R99).
    for (const file of ['settings.local.json', 'settings.json'])
    {
        try
        {
            const env: Record<string, string> = (JSON.parse(readText(path.join(projectRoot, '.claude', file)) || '{}') || {}).env || {};
            for (const key of DOCS_PATH_KEYS)
            {
                if (env[key]) return { value: env[key], from: `${key} in .claude/${file} env` };
            }
        }
        catch { /* a malformed settings file is the next one's case, not a failure */ }
    }
    return { value: `${dataRoot(projectRoot)}/docs`, from: 'the data root\'s docs/' };
}

export function installStamp(projectRoot: string): string | null
{
    const text = STAMPS.map((f) => readText(path.join(projectRoot, f))).find((t) => t !== null) ?? null;
    if (text === null) return null;
    const pick = (k: string) => (new RegExp(`^${k}:\\s*(.+)$`, 'm').exec(text) || [])[1];
    const sha = (pick('sha') || '').trim();
    const version = (pick('version') || '').trim();
    if (!sha && !version) return null;
    return `${version || 'no version'}@${sha.slice(0, 7) || 'no sha'}`;
}

// The precheck the shell form could never make print empty: its `find ... -newer` listed the start
// DIRECTORIES, whose mtime moves on every child create or rename (the rule's own save included),
// and `head -3` then filled with those three directories and hid the real changed files. FILES
// only, the generated rules excluded, newest first, and a COUNT before the names.
export function precheck(projectRoot: string, rulePath: string): Precheck
{
    const ruleStat = statOf(rulePath);
    if (!ruleStat) return { first: true, hits: [] };
    const skipName = (n: string) => GENERATED_RULE.test(n) || GENERATED_RULES.has(n);
    const hits: PrecheckHit[] = [];
    const visit = (p: string, depth: number): void =>
    {
        const st = statOf(p);
        if (!st) return;
        if (st.isDirectory())
        {
            if (depth > WATCH_DEPTH) return;
            for (const e of readDir(p)) visit(path.join(p, e.name), depth + 1);
            return;
        }
        if (!st.isFile() || skipName(path.basename(p)) || path.resolve(p) === path.resolve(rulePath)) return;
        if (st.mtimeMs > ruleStat.mtimeMs) hits.push({ path: relTo(projectRoot, p), mtime: st.mtimeMs });
    };
    for (const src of WATCHED)
    {
        visit(path.join(projectRoot, src), 0);
    }
    hits.sort((a, b) => b.mtime - a.mtime);
    const captured = ((/^Captured:\s*(.+)$/m.exec(readText(rulePath) || '') || [])[1] || 'no Captured: line').trim();
    // Every update rewrites the stamp, a no-op one included, so a newer stamp alone said drift after each update and
    // the full compose that followed came out identical. When the stamp is the ONLY newer file, its revision is
    // compared with the one the rule's `Captured: <date> from <version>@<sha>` line recorded: the same revision is
    // no drift. A stamp with no revision, or a rule with no `from`, stays drift.
    const recorded = (/\bfrom\s+(\S+)\s*$/.exec(captured) || [])[1];
    const live = installStamp(projectRoot);
    if (hits.length && hits.every((h) => STAMPS.includes(h.path)) && live && recorded === live)
    {
        return { first: false, hits: [], captured, stampSame: live };
    }
    return { first: false, hits, captured };
}
