// The docs layer, section keys on disk: the files a renamed key is re-spelled in, and the ones that are only named.
import fs from 'node:fs';
import path from 'node:path';
import { reasonOf } from '../core/ignore-file.mts';
import * as rt from './runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { INSTRUCTION_FILES } from './seeds-constants.mts';
import type { Log, Homes, Keys, KeepFor } from './docs-types.mts';
import { AWARENESS, USER_DOC, WALK_ENTRIES_MAX, WATCH_FILE } from './docs-constants.mts';
import { relPosix } from '../core/paths.mts';
import { domains } from './docs-disk.mts';
import { SIBLING_DOC, keyHits, respellKeys, respellText } from './docs-keys.mts';

// Only a doc at its new home, with no copy left at an old one, takes the new key: the move is then complete.
export const completedKeys = (base: string, domain: string, homes: Record<string, Homes>): Keys => Object.entries(homes).filter(([key, olds]) => fs.existsSync(path.join(base, domain, `${key}.md`))
    && olds.every(([folder, old]) => !fs.existsSync(path.join(base, folder, `${old}.md`))));

// Each file the ids live in, re-spelled in place; the files rewritten, project-relative. `nameHeld`: name each
// first_read: line left as it was (only on the run that moved the docs, so a later run says nothing). `late` and
// `keep(file)` - a hit the file's own keep answers stays - are the pass after the move's (migrateArchitecture).
export function respellFiles(files: string[], keys: Keys, domain: string, { projectRoot, label, fix, log, strict = false, sub = false, late = false, keep = null, nameHeld = false }: { projectRoot: string, label: string, fix: string, log: Log, strict?: boolean | undefined, sub?: boolean | undefined, late?: boolean | undefined, keep?: KeepFor | null | undefined, nameHeld?: boolean | undefined }): string[]
{
    const out = [];
    const rel = (file: string): string => relPosix(projectRoot, file);
    for (const file of files)
    {
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        const held: [number, string | undefined][] = [];
        const opts = { strict, sub, late, ...(keep ? { keep: keep(file) } : {}) };
        const next = SIBLING_DOC.test(file) ? respellText(text, keys, domain, opts, held) : respellKeys(text, keys, domain, opts);
        if (nameHeld)
            for (const [n, sibling] of held)
                log(`  !! docs migration (${label}): ${rel(file)}:${n} first_read: is a path in ${sibling || 'the sibling repo'} - left as it is; re-run /capture-awareness related-projects once ${sibling || 'it'} updates`);
        if (next === text) continue;
        try { fs.writeFileSync(file, next); out.push(rel(file)); log(`  docs migration (${label}): ${rel(file)} - section ids re-spelled to the ${domain}/ file keys`); }
        catch (err) { log(`  !! docs migration (${label}): ${rel(file)} still names the old section ids (${reasonOf(err)}) - ${fix}`); }
    }
    return out;
}

// What the respell rewrites: the domains' watch.json and docs (root, references/, history/) - the awareness domain's
// included even before its watch.json exists - and the generated rules, but never USER-AWARENESS.md (the user's own
// notes, D10), the awareness rule (awarenessRule composes it whole right after) or the retired architecture marker it
// removes; plus every branch version's lane file
// under `.branches/<branch>/{,.base/,.conflict/}<domain>/<file key>/`.
export function respellTargets(base: string, rules: string[] = []): string[]
{
    const files = [];
    const list = (dir: string, test: (name: string) => boolean = (n) => n.endsWith('.md')): string[] => { try { return fs.readdirSync(dir).filter(test).sort().map((n) => path.join(dir, n)); } catch { return []; } };
    const names = [...new Set([...domains(base), ...(fs.existsSync(path.join(base, AWARENESS)) ? [AWARENESS] : [])])].sort();
    for (const name of names)
    {
        const dir = path.join(base, name);
        files.push(...list(dir, (n) => n === WATCH_FILE), ...list(dir).filter((f) => !(name === AWARENESS && path.basename(f) === USER_DOC)),
            ...list(path.join(dir, 'references')), ...list(path.join(dir, 'history')));
    }
    files.push(...rules.filter((f) => !['alfred-architecture.md', 'alfred-awareness.md'].includes(path.basename(f))));
    const branches = path.join(base, '.branches');
    const dirsOf = (dir: string): string[] => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name)); } catch { return []; } };
    const walk = (dir: string): string[] => [...list(dir), ...dirsOf(dir).flatMap(walk)];
    for (const branch of dirsOf(branches))
        for (const lane of [branch, path.join(branch, '.base'), path.join(branch, '.conflict')])
            for (const domain of dirsOf(lane).filter((d) => !path.basename(d).startsWith('.')))
                files.push(...walk(domain));
    return files;
}

// A ref in a file the stack does not own whose spelled name is a file beside that file or at the project root - a team's
// own root ARCHITECTURE.md or ORIENTATION.md - names THAT file, never the moved map (final review C1).
export const ownFileRef = (projectRoot: string, file: string): (spelled: string) => boolean => (spelled) => [path.dirname(file), projectRoot].some((dir) => fs.existsSync(path.join(dir, ...`${spelled}.md`.split('/'))));
// The pass after the move keeps a hit a file of that name answers - beside the citer, at the project root, at the docs root
// or in one of its folders (a team's own `ops/ARCHITECTURE.md`): only a ref no file answers is the old map's.
export const lateKeep = (projectRoot: string, base: string): KeepFor => (file) => (spelled) =>
{
    const rel = `${spelled}.md`.split('/');
    let dirs: string[] = [];
    try { dirs = fs.readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => path.join(base, e.name)); } catch { /* no docs root */ }
    return ownFileRef(projectRoot, file)(spelled) || [base, ...dirs].some((dir) => fs.existsSync(path.join(dir, ...rel)));
};
// The project's own files named like an old key's file (`docs/ARCHITECTURE.md`), outside the docs root, project-relative:
// a late hit one of them answers may be the team's link, so it is kept (the 3.5.1 review, I2). Git's list where there is
// one (tracked and untracked, ignores applied), else a walk of at most 20,000 entries past .git and node_modules.
export function sameNamedFiles(projectRoot: string, base: string, olds: string[]): string[]
{
    const names = new Set(olds.map((old) => `${old}.md`));
    const outside = (rel: string): boolean => { const abs = path.join(projectRoot, ...rel.split('/')); return abs !== base && !abs.startsWith(base + path.sep); };
    try
    {
        const out = rt.execCommand('git', ['-C', projectRoot, 'ls-files', '-z', '-co', '--exclude-standard', '--', ...[...names].map((n) => `:(glob)**/${n}`)],
            { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        return String(out).split('\0').filter((rel) => rel && names.has((rel.split('/').pop() as string)) && outside(rel)).sort();
    }
    catch { /* no git work tree here: walk it */ }
    const found: string[] = [];
    let budget = WALK_ENTRIES_MAX;
    const walk = (dir: string): void =>
    {
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries)
        {
            if (--budget < 0) return;
            const at = path.join(dir, e.name);
            if (e.isDirectory()) { if (!['.git', 'node_modules'].includes(e.name) && at !== base) walk(at); }
            else if (e.isFile() && names.has(e.name)) found.push(relPosix(projectRoot, at));
        }
    };
    walk(projectRoot);
    return found.sort();
}

// The files a section-key respell names and never rewrites: the project's AGENTS.md / CLAUDE.md and every .md under the
// docs root that is no domain doc, generated rule or branch version the update rewrites itself (respellTargets) -
// a plan, the work folders, the user's own USER-AWARENESS.md.
export function foreignRefFiles(projectRoot: string, docsBase: string): string[]
{
    const own = new Set(respellTargets(docsBase));
    const out: string[] = [];
    const walk = (dir: string) =>
    {
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)))
        {
            const at = path.join(dir, e.name);
            if (e.isDirectory()) { if (!(dir === docsBase && e.name === '.branches')) walk(at); }
            else if (e.isFile() && e.name.endsWith('.md') && !own.has(at)) out.push(at);
        }
    };
    walk(docsBase);
    return [...INSTRUCTION_FILES.map((file) => path.join(projectRoot, ...file.split('/'))), ...out];
}

// A file the stack does not own (the project's AGENTS.md / CLAUDE.md, a plan, the user's notes) is never rewritten: each
// line naming a renamed key is named once, for update-preflight.js --respell to plan (D5). Returns the lines named.
export function nameForeignRefs({ projectRoot, base, keys, label = 'awareness', late = false, keep = null, log = () => {} }: { projectRoot: string, base: string, keys: Keys, label?: string | undefined, late?: boolean | undefined, keep?: KeepFor | null | undefined, log?: Log | undefined }): string[]
{
    if (!keys.length) return [];
    const rel = (file: string): string => relPosix(projectRoot, file);
    const named: string[] = [];
    for (const file of foreignRefFiles(projectRoot, base))
    {
        let text;
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        text.split('\n').forEach((line, i) =>
        {
            const hits = keyHits(line, keys, late ? { late: true, paths: true, keep: (keep || lateKeep(projectRoot, base))(file) } : { strict: true, refsOnly: true, keep: ownFileRef(projectRoot, file) });
            if (!hits.length) return;
            named.push(`${rel(file)}:${i + 1}`);
            log(`  !! docs migration (${label}): ${rel(file)}:${i + 1} names ${hits.join(', ')} - plan it with update-preflight.js --respell`);
        });
    }
    return named;
}
