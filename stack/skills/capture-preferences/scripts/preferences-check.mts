// preferences-check.mts - the `check` command: each entry's Check: run over the changed files or the tree.
import fs from 'node:fs';
import path from 'node:path';
import type { Check, FileRef, Hit } from './preferences-types.mts';
import { LINE_CUT, MAX_FILE_BYTES } from './preferences-constants.mts';
import { globRe, parseCheck, parseSections } from './preferences-parse.mts';
import { presentDocs } from './preferences-docs.mts';
import { changedFiles, fileList } from './preferences-files.mts';

// The entries' checks over `files` ({ rel, abs }, or a path relative to the current directory). An entry with no
// compilable check is passed over here; `check` names it.
export function runCheck(entries: { id: string | null; check: Check | null }[], files: (string | FileRef)[]): Hit[]
{
    const list = files.map((f) => (typeof f === 'string' ? { rel: f.split(path.sep).join('/'), abs: path.resolve(f) } : f));
    const out: Hit[] = [];
    for (const entry of entries)
    {
        if (!entry.check) continue;
        let re: RegExp;
        try { re = new RegExp(entry.check.regex); } catch { continue; }
        const include = entry.check.include.map(globRe);
        const exclude = entry.check.exclude.map(globRe);
        for (const f of list)
        {
            if (!include.some((g) => g.test(f.rel)) || exclude.some((g) => g.test(f.rel))) continue;
            let text: string;
            try { if (fs.statSync(f.abs).size > MAX_FILE_BYTES) continue; text = fs.readFileSync(f.abs, 'utf8'); } catch { continue; }
            if (text.includes('\0')) continue;
            text.split(/\r?\n/).forEach((line, i) =>
            {
                if (re.test(line)) out.push({ id: entry.id, file: f.rel, line: i + 1, text: line.trim().slice(0, LINE_CUT) });
            });
        }
    }
    return out;
}

export function check(projectRoot: string, { mode, area, base = null }: { mode: string; area: string | null; base?: string | null }): number
{
    let files: FileRef[] | null = null;
    // A --diff that reads no file an entry covers says why, so a clean run is never read as a pass (audit 2026-10-21
    // PF-18): after a commit the diff against HEAD is empty, and outside git there is none.
    const noGit = mode !== 'all' && changedFiles(projectRoot, base) === null;
    const scoped = new Set<string>();
    let checked = 0;
    let violations = 0;
    // An entry with no Check: is judged by the reader, never run: its id is named after the summary (the by-hand line),
    // so a clean summary is never read as every entry passing.
    const byHand: string[] = [];
    for (const d of presentDocs(projectRoot, area).filter((x) => !x.pushed))
    {
        const sections = parseSections(d.text);
        const shared = new Set<string | null>();
        for (const s of sections)
        {
            // a violation - or a by-hand judgement - cites its entry by id: with none, or one another entry holds, there
            // is nothing to cite, whichever kind the entry is
            if (!s.id) { console.log(`skipped: ${s.heading} - the heading names no entry id (\`## C1 - <title>\`, A1 or G1 by doc), so nothing is run`); continue; }
            if (sections.filter((o) => o.id === s.id).length > 1)
            {
                if (!shared.has(s.id)) console.log(`skipped: ${s.id} - more than one entry holds this id, so nothing is run for any of them`);
                shared.add(s.id);
                continue;
            }
            if (s.fields.Check === undefined) { byHand.push(s.id); continue; }
            const id = s.id;
            const parsed = parseCheck(s.fields.Check);
            if (!parsed) { console.log(`skipped: ${id} - the Check: is not regex \`<pattern>\` in \`<glob>\`, so nothing is run`); continue; }
            try { new RegExp(parsed.regex); }
            catch (err) { console.log(`skipped: ${id} - the Check: regex does not compile (${(err as Error).message})`); continue; }
            files = files || fileList(projectRoot, mode, base);
            const include = parsed.include.map(globRe);
            const exclude = parsed.exclude.map(globRe);
            for (const f of files) if (include.some((g) => g.test(f.rel)) && !exclude.some((g) => g.test(f.rel))) scoped.add(f.rel);
            const hits = runCheck([{ id, check: parsed }], files);
            for (const h of hits) console.log(`violation: ${h.id} ${h.file}:${h.line} ${h.text}`);
            checked++;
            violations += hits.length;
        }
    }
    console.log(`checked: ${checked} entries, ${violations} violations`);
    if (byHand.length) console.log(`by hand: ${byHand.length} entries carry no Check: - judge each against the change: ${byHand.join(', ')}`);
    if (noGit) console.log('note: not a git repo - use --all');
    else if (mode !== 'all' && checked && !scoped.size)
        console.log(`note: no file changed since ${base || 'HEAD'} is in an entry's scope - after a commit, pass --diff <base> or --all`);
    return 0;
}
