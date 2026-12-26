// The docs layer, two folders that took another name: the usage audit's reports, and the superpowers/ plans and specs.
import fs from 'node:fs';
import path from 'node:path';
import { DATA_ROOT_DEFAULT } from '../../stack/mcp/data-root.mts';
import type { Log } from './docs-types.mts';
import { USAGE_REPORT_HOME, USAGE_REPORT_OLD } from './docs-constants.mts';
import { relPosix } from '../core/paths.mts';
import { docsBaseOf, rawHeld, slashed } from './docs-text.mts';
import { holdsRaw, moveKeepingHistory, rawStaysOut, removeIfOnly } from './docs-disk.mts';
import { moveDocsFolder } from './docs-old-homes.mts';
import { repointPaths } from './docs-repoint.mts';
import { escapeRegExp } from '../core/values.mts';
import { OS_LITTER } from '../../stack/hooks/docs-session-constants.mts';

// THE USAGE AUDIT'S FOLDER took a plain name in 2.1.7 (`alfred-code-usage-report/` -> `usage-report/`, the user's
// ruling of 2026-10-06) and left the docs root in 2.8.0 for the data root's `statistics/usage-report/` (machine-local,
// the user's ruling of 2026-10-20) - so the 2.1.6 folder goes straight there; the 2.7.0 one is migrateLayout's. Run AFTER
// the .gitignore step (alfred-code-layers.mts ignoreStep), so the data root's file is current. An audit copies whole session
// transcripts (code, file contents, possibly secrets) beside its reports: a folder holding a raw `.jsonl` moves only where
// git keeps it out at the new path (no repository, or the data root's own file), else it stays and one `!!` line names
// the fix. A session folder the new one already holds is never overwritten - it stays at the old name and is named.
// 'none' | 'moved' | 'merged' | 'held' (raw copies git would not keep out at the new name).
export function migrateUsageReport({ projectRoot, docsPath, dataPath, log = () => {} }: { projectRoot: string, docsPath?: string | null | undefined, dataPath?: string | null | undefined, log?: Log | undefined }): 'none' | 'moved' | 'merged' | 'held'
{
    const rel = (p: string): string => relPosix(projectRoot, p);
    const from = path.join(docsBaseOf(projectRoot, docsPath), USAGE_REPORT_OLD);
    const to = path.resolve(projectRoot, String(dataPath || DATA_ROOT_DEFAULT), ...USAGE_REPORT_HOME);
    try { if (!fs.statSync(from).isDirectory()) return 'none'; }
    catch { return 'none'; }
    if (holdsRaw(from) && !rawStaysOut(projectRoot, rel(to)))
    {
        log(`  !! docs migration (usage report): ${rel(from)}/ ${rawHeld(rel(from), rel(to))}`);
        return 'held';
    }
    return moveDocsFolder(projectRoot, rel(from), rel(to), 'usage report', log);
}

// THE `superpowers/` FOLDER goes in 2.2.2: the name was the superpowers plugin's, a pick the stack dropped in 2.0.0,
// and read as that plugin's folder (the user's ruling of 2026-10-06). EVERY folder in it moves up to the docs root
// (plans/, specs/ and whatever else a run wrote there), merged the moveDocsFolder way, and a loose file moves when the
// root lacks it; a clash stays at the old name, named, never overwritten. `superpowers/` goes once only OS litter is
// left. Returns { <entry>: 'moved' | 'merged' | 'kept' }, empty when there is no such folder.
export function migratePlans({ projectRoot, docsPath, rules = [], instructions = [], log = () => {} }: { projectRoot: string, docsPath?: string | null | undefined, rules?: string[] | undefined, instructions?: string[] | undefined, log?: Log | undefined }): Record<string, string>
{
    const base = docsBaseOf(projectRoot, docsPath);
    const results = movePlans(base, log);
    repointSuperpowers({ projectRoot, docsPath, base, rules, instructions, log });
    return results;
}

function movePlans(base: string, log: Log): Record<string, string>
{
    const old = path.join(base, 'superpowers');
    let entries;
    try { entries = fs.readdirSync(old, { withFileTypes: true }); }
    catch { return {}; }
    const results: Record<string, string> = {};
    for (const e of entries)
    {
        if (OS_LITTER.has(e.name)) continue;
        if (e.isDirectory()) { results[e.name] = moveDocsFolder(base, `superpowers/${e.name}`, e.name, 'superpowers', log); continue; }
        if (fs.existsSync(path.join(base, e.name)))
        {
            log(`  !! docs migration (superpowers): ${e.name} is already at the docs root - superpowers/${e.name} is left in place, nothing overwritten; compare and remove it by hand`);
            results[e.name] = 'kept';
            continue;
        }
        moveKeepingHistory(base, path.join(old, e.name), path.join(base, e.name));
        log(`  docs migration (superpowers): superpowers/${e.name} -> ${e.name}`);
        results[e.name] = 'moved';
    }
    // a clash keeps it
    if (removeIfOnly(old, OS_LITTER)) log('  docs migration (superpowers): superpowers/ removed - its folders now sit at the docs root');
    return results;
}

// The superpowers/ move's re-point, the repointDocs way (audit 2026-10-10 C23: a project's AGENTS.md still named
// `.alfred/docs/superpowers/` after the 2.2.2 move, and only the model's own grep found it). A mention of
// `<docs>/superpowers/<entry>` is stale once the entry sits at the docs root and not under superpowers/ - so a move an
// earlier run made heals too. A generated rule is rewritten; the project's own instruction file is named, never
// rewritten. Returns the rule files rewritten.
function repointSuperpowers({ projectRoot, docsPath, base, rules = [], instructions = [], log = () => {} }: { projectRoot: string, docsPath?: string | null | undefined, base: string, rules?: string[] | undefined, instructions?: string[] | undefined, log?: Log | undefined }): string[]
{
    const root = slashed(docsPath);
    if (!root) return [];
    const from = `${root}/superpowers/`;
    const old = new RegExp(`(?<![A-Za-z0-9_./-])${escapeRegExp(from)}[A-Za-z0-9][A-Za-z0-9._-]*`, 'g');
    const movedTo = (spelled: string): string | undefined =>
    {
        const entry = spelled.slice(from.length);
        return !fs.existsSync(path.join(base, 'superpowers', entry)) && fs.existsSync(path.join(base, entry)) ? `${root}/${entry}` : undefined;
    };
    return repointPaths({ projectRoot, rules, instructions, old, movedTo, label: 'docs migration (superpowers)', what: 'moved path(s)', where: 'the docs root', log });
}
