// The docs layer: a moved doc's path followed in the files that name it.
import fs from 'node:fs';
import type { Log } from './docs-types.mts';
import { relPosix } from '../core/paths.mts';

// Each generated rule (`rules`) that names an old path takes the new one; the project's own instruction file is named, never
// rewritten (the split selection.respellRenamed keeps). `old` finds a spelled path and `movedTo` gives its new spelling,
// undefined where that doc did not move. `label` opens each line, `what` says what the count counts, `where` what the paths
// now lead to. Returns the rule files rewritten.
export function repointPaths({ projectRoot, rules = [], instructions = [], old, movedTo, label, what, where, log }: { projectRoot: string, rules?: string[] | undefined, instructions?: string[] | undefined, old: RegExp, movedTo: (spelled: string) => string | undefined, label: string, what: string, where: string, log: Log }): string[]
{
    const rel = (file: string): string => relPosix(projectRoot, file);
    const out: string[] = [];
    for (const file of rules)
    {
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        let n = 0;
        const next = text.replace(old, (spelled) => { const now = movedTo(spelled); if (now === undefined) return spelled; n += 1; return now; });
        if (!n) continue;
        try { fs.writeFileSync(file, next); }
        catch (err) { log(`  !! ${label}: ${rel(file)} names ${n} ${what} and could not be re-pointed (${(err as Error).message}) - re-run its capture`); continue; }
        out.push(rel(file));
        log(`  ${label}: ${rel(file)} - ${n} path(s) re-pointed to ${where}`);
    }
    for (const file of instructions)
    {
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        for (const spelled of new Set([...text.matchAll(old)].map((m) => m[0])))
        {
            const now = movedTo(spelled);
            if (now !== undefined) log(`  !! ${rel(file)} is yours and names ${spelled}, which moved to ${now} - re-point it by hand`);
        }
    }
    return out;
}
