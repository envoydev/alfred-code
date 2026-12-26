// The variables file's old name, in code and in docs (checks 74 and 74b). The patterns and the exemptions stand in constants-patterns.mts. Pure.
import { COMMENT_LINE, OLD_VARIABLES_BACKUP, OLD_VARIABLES_DOCS_OUT, OLD_VARIABLES_DOCS_RECORD, OLD_VARIABLES_DOCS_SCOPE, OLD_VARIABLES_EXEMPT, OLD_VARIABLES_NAME, OLD_VARIABLES_PHRASE, OLD_VARIABLES_SCAFFOLD, OLD_VARIABLES_SCAFFOLD_LINE, UPDATE_HISTORY, UPDATE_HISTORY_ENTRY, UPDATE_HISTORY_ENTRY_SHAPES } from './constants-patterns.mts';
import type { TextFile } from './types.mts';

// 74. The variables file is variables.json; its old name is defined in layout-variables-json.mts as OLD_VARIABLES_FILE
// and OLD_VARIABLES_LEDGER (layout-variables.mts re-exports them), and a string, template, regex or comment elsewhere
// in code that spells the old name sends a reader to a file the update renamed. Each exemption holds for one file and one
// full line shape: the two definitions in layout-variables-json.mts and the ledger label stamp-ledger.mts defines itself
// (the session hooks load it standalone), and the backup literal in its one home: the constant in variables-convert.mts
// (data-root.mts reads that constant). A line of code that names the backup anywhere else is judged as it stands. On a
// comment line (a trimmed line opening with //, /* or *; a # is a private class field in these file kinds) the backup
// name, with its optional number, is stripped first, so a comment may name the backup but not the old file beside it. A test is out of scope; the docs
// twin is check 74b.
// This file and constants-patterns.mts spell the old name in no line, so they need no exemption and a stray name there
// is judged like any other.
export function lintOldVariablesName(files: TextFile[]): string[]
{
    const out: string[] = [];
    for (const { file, text } of files)
    {
        if (!/^(?:stack|scripts|setup-plugin\/hooks)\//.test(file) || !/\.(?:mts|[cm]?js)$/.test(file)) continue;
        const exempt = Object.hasOwn(OLD_VARIABLES_EXEMPT, file) ? OLD_VARIABLES_EXEMPT[file] : undefined;
        String(text).split('\n').forEach((line, i) =>
        {
            if (!OLD_VARIABLES_NAME.test(line)) return;
            if (exempt?.test(line.replace(/\r$/, ''))) return;
            if (COMMENT_LINE.test(line) && !OLD_VARIABLES_NAME.test(line.replace(OLD_VARIABLES_BACKUP, ' '))) return;
            out.push(`${file}:${i + 1} names the old variables file - use VARIABLES_FILE / OLD_VARIABLES_FILE from layout-variables.mts (check 74)`);
        });
    }
    return out;
}

// 74b. The docs twin of check 74: a tracked .md, .json, .html or .sh file that names the old variables file sends a
// reader to a file the update renamed. The same name pattern, built from DOT_OLD. Out of scope: tests/, the machine-local
// docs/superpowers/ folder and the two old-state fixture folders (an old install's stub and the frozen command bodies,
// which the goldens cite by line number). Records name the old file on purpose and pass: docs/*-evidence.md,
// docs/workspace-layering-matrix.md, and in the update history every line before the 3.29.0 heading. Inside that entry
// only its own line shapes pass (the both-files bullet's lead and the rollback command); any other line there is judged,
// and a history with no such heading is one finding, since the Records could not be told from the entry. One more
// exemption: a bench scaffold under meta/skill-comply/ names the old file in one line, OLD=<path>, because the before
// arm of a bench is an older release that still reads it. Two shapes are stripped from every line before it is matched,
// so a stray name on the same line still fails: the phrase a walk uses where the update converts the file, and the
// backup name with its optional number.
export function lintOldVariablesDocs(files: TextFile[]): string[]
{
    const out: string[] = [];
    for (const { file, text } of files)
    {
        if (!OLD_VARIABLES_DOCS_SCOPE.test(file) || OLD_VARIABLES_DOCS_OUT.test(file) || OLD_VARIABLES_DOCS_RECORD.test(file)) continue;
        const lines = String(text).split('\n').map((l) => l.replace(/\r$/, ''));
        // the history: a line before the 3.29.0 heading is a Record; inside the entry only its own shapes pass
        let recordTo = 0;
        let entryTo = 0;
        if (file === UPDATE_HISTORY)
        {
            const at = lines.indexOf(UPDATE_HISTORY_ENTRY);
            if (at < 0)
            {
                out.push(`${file} has no '${UPDATE_HISTORY_ENTRY}' heading - check 74b cannot tell the Records from the 3.29.0 entry`);
                continue;
            }
            const next = lines.findIndex((l, i) => i > at && /^## /.test(l));
            recordTo = at;
            entryTo = next < 0 ? lines.length : next;
        }
        const scaffold = OLD_VARIABLES_SCAFFOLD.test(file);
        lines.forEach((line, i) =>
        {
            if (i < recordTo || (scaffold && OLD_VARIABLES_SCAFFOLD_LINE.test(line))) return;
            const own = i < entryTo ? UPDATE_HISTORY_ENTRY_SHAPES.reduce((l, re) => l.replace(re, ' '), line) : line;
            const bare = own.replace(OLD_VARIABLES_PHRASE, ' ').replace(OLD_VARIABLES_BACKUP, ' ');
            if (OLD_VARIABLES_NAME.test(bare)) out.push(`${file}:${i + 1} names the old variables file - use variables.json (check 74b)`);
        });
    }
    return out;
}
