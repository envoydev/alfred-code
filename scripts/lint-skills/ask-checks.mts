// The ask templates: their form, the option that tells the user to type, and the count each file carries (check 61). Pure.
import { askBlocks } from '../ask-blocks.mts';
import { ASK_FLOW_TEMPLATES, SETUP_ASK_TEMPLATES, SETUP_SIZE_PINS } from './constants.mts';
import type { AskFile } from './types.mts';

export function lintSetupAskPresence(files: AskFile[]): string[]
{
    const findings: string[] = [];
    for (const [rel, max] of Object.entries(SETUP_SIZE_PINS))
    {
        const f = files.find((x) => x.file === rel);
        const bytes = f ? Buffer.byteLength(f.text, 'utf8') : 0;
        if (bytes > max) findings.push(`${rel.split('/').pop()} is ${bytes} bytes, past its pin of ${max} - a walk reads it in one cat; trim it, or move the new part into a reference of its own`);
    }
    for (const [rel, pinned] of Object.entries(SETUP_ASK_TEMPLATES))
    {
        const f = files.find((x) => x.file === rel);
        const n = f ? askBlocks(f.text).length : 0;
        if (n !== pinned) findings.push(`${rel}: carries ${n} \`ask\` template(s), pinned at ${pinned} - `
            + (n < pinned ? 'a layer ask went back to prose (check 61)' : 'a new ask raises the pin in SETUP_ASK_TEMPLATES (check 61)'));
    }
    return findings;
}

/** The form of every ask template in `files`. `otherRe` is the stop contract's own type-into-Other pattern, null where its line is gone. */
export function askTemplateFindings(files: AskFile[], otherRe: RegExp | null): string[]
{
    const findings: string[] = [];
    if (!otherRe) findings.push(`stack/hooks/guard-stop-contract-command.mts: no one-line \`const OTHER_RE = /.../;\` for check 61 to read - the ask templates' type-into-Other check cannot run`);
    for (const { file, text } of files)
    {
        for (const block of askBlocks(String(text)))
        {
            const question = block.question;
            const options = block.options;
            const where = `${file}: the ask '${question.slice(0, 60)}'`;
            if (!question || /^- '/.test(question)) findings.push(`${where} opens with no question line - the first line is the question`);
            if (options.length < 2) findings.push(`${where} has fewer than two options - an ask with one option is a statement`);
            const marks = options.map((o, i) => (o.recommended ? i : -1)).filter((i) => i >= 0);
            if (marks.length === 0) findings.push(`${where} has no option marked '(Recommended)' - mark exactly one, the move this stop's rule recommends`);
            else if (marks.length > 1) findings.push(`${where} has ${marks.length} options marked '(Recommended)' - exactly one carries the mark`);
            else if (marks[0] !== 0) findings.push(`${where}: the '(Recommended)' option is listed ${(marks[0] ?? 0) + 1}${['st', 'nd', 'rd'][marks[0] ?? 0] || 'th'} - list it first, where the approver's pick lands`);
            // the hook reads the label and the description, a line break between them; the template line carries both
            for (const { label, why } of otherRe ? options : [])
            {
                if (otherRe?.test(`${label}\n${why}`)) findings.push(`${where}: the option '${label}' tells the user to type into Other - a picked option returns only its label, so the stop contract denies the ask (guard-stop-contract-command.mts OTHER_RE); make it a label-only pick and ask for the detail in plain text after it`);
            }
        }
    }
    return findings;
}

// `texts` maps each flow skill to its SKILL.md text (undefined when the file is missing).
export function lintFlowAskPresence(texts: Record<string, string | undefined>): string[]
{
    const findings: string[] = [];
    for (const [d, pinned] of Object.entries(ASK_FLOW_TEMPLATES))
    {
        const n = askBlocks(String(texts[d] || '')).length;
        if (n !== pinned) findings.push(`stack/skills/${d}/SKILL.md: carries ${n} \`ask\` template(s), pinned at ${pinned} - `
            + (n < pinned ? 'a stop went back to prose (check 61)' : 'a new stop raises the pin in ASK_FLOW_TEMPLATES (check 61)'));
    }
    return findings;
}
