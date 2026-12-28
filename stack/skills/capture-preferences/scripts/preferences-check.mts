// preferences-check.mts - the `check` command: each entry's Check: run over the changed files or the tree.
import fs from 'node:fs';
import path from 'node:path';
import type { Check, CheckStep, FileRef, Hit, Section } from './preferences-types.mts';
import { LINE_CUT, MAX_FILE_BYTES } from './preferences-constants.mts';
import { measures, parseCheck, parseSections } from './preferences-parse.mts';
import { presentDocs } from './preferences-docs.mts';
import { allFiles, changedFiles, fileRefs } from './preferences-files.mts';

// A source file's text, or null for one that cannot be read, is past the size cap or is binary.
function sourceText(file: string): string | null
{
    try
    {
        if (fs.statSync(file).size > MAX_FILE_BYTES) return null;
        const text = fs.readFileSync(file, 'utf8');
        return text.includes('\0') ? null : text;
    }
    catch { return null; }
}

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
        const measured = measures(entry.check);
        for (const f of list.filter((x) => measured(x.rel)))
        {
            sourceText(f.abs)?.split(/\r?\n/).forEach((line, i) =>
            {
                if (re.test(line)) out.push({ id: entry.id, file: f.rel, line: i + 1, text: line.trim().slice(0, LINE_CUT) });
            });
        }
    }
    return out;
}

// What to do with each section of one doc. A violation - or a by-hand judgement - cites its entry by id: with none, or one
// another entry holds, there is nothing to cite, whichever kind the entry is.
function stepsOf(sections: Section[]): CheckStep[]
{
    const shared = new Set<string>();
    const steps: CheckStep[] = [];
    for (const { id, heading, fields } of sections)
    {
        if (!id) { steps.push({ kind: 'skipped', line: `${heading} - the heading names no entry id (\`## C1 - <title>\`, A1 or G1 by doc), so nothing is run` }); continue; }
        if (sections.filter((o) => o.id === id).length > 1)
        {
            if (!shared.has(id)) steps.push({ kind: 'skipped', line: `${id} - more than one entry holds this id, so nothing is run for any of them` });
            shared.add(id);
            continue;
        }
        if (fields.Check === undefined) { steps.push({ kind: 'by hand', id }); continue; }
        const check = parseCheck(fields.Check);
        if (!check) { steps.push({ kind: 'skipped', line: `${id} - the Check: is not regex \`<pattern>\` in \`<glob>\`, so nothing is run` }); continue; }
        try { new RegExp(check.regex); steps.push({ kind: 'run', id, check }); }
        catch (err) { steps.push({ kind: 'skipped', line: `${id} - the Check: regex does not compile (${(err as Error).message})` }); }
    }
    return steps;
}

export function check(projectRoot: string, { mode, area, base = null }: { mode: string; area: string | null; base?: string | null }): number
{
    const changed = mode === 'all' ? null : changedFiles(projectRoot, base);
    let files: FileRef[] | null = null;
    const scoped = new Set<string>();
    let checked = 0;
    let violations = 0;
    // An entry with no Check: is judged by the reader, never run: its id is named after the summary (the by-hand line),
    // so a clean summary is never read as every entry passing.
    const byHand: string[] = [];
    for (const step of presentDocs(projectRoot, area).filter((d) => !d.pushed).flatMap((d) => stepsOf(parseSections(d.text))))
    {
        if (step.kind === 'skipped') { console.log(`skipped: ${step.line}`); continue; }
        if (step.kind === 'by hand') { byHand.push(step.id); continue; }
        files ??= fileRefs(projectRoot, mode === 'all' ? allFiles(projectRoot) : changed?.files || []);
        const measured = measures(step.check);
        for (const f of files) if (measured(f.rel)) scoped.add(f.rel);
        const hits = runCheck([step], files);
        for (const h of hits) console.log(`violation: ${h.id} ${h.file}:${h.line} ${h.text}`);
        checked++;
        violations += hits.length;
    }
    console.log(`checked: ${checked} entries, ${violations} violations`);
    if (byHand.length) console.log(`by hand: ${byHand.length} entries carry no Check: - judge each against the change: ${byHand.join(', ')}`);
    // A --diff that reads no file an entry covers says why, so a clean run is never read as a pass (audit 2026-10-21
    // PF-18): outside git there is no diff, a base git cannot read gives none, and after a commit the diff against HEAD is empty.
    if (mode === 'all') return 0;
    if (!changed) console.log('note: not a git repo - use --all');
    else if (!changed.baseRead) console.log(`note: git cannot read '${base}' - only the untracked files were checked; name a commit or a branch git knows, or use --all`);
    else if (checked && !scoped.size)
        console.log(`note: no file changed since ${base || 'HEAD'} is in an entry's scope - after a commit, pass --diff <base> or --all`);
    return 0;
}
