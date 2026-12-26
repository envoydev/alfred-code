// installer-managed - update overwrites local edits; put project policy in a separate hook file.
//
// rules-session-members.mts - what a workspace root's start says of its members: the index that opens part 1, and on Cursor each
// member's own rules.
import path from 'node:path';
import { INSTRUCTION_FILES, MEMBER_CHARS, MEMBER_HEAD, MEMBER_LINES, MEMBER_MORE, RULE_FILES } from './rules-session-constants.mts';
import { isDir, isFile, mdFiles, posixRelative } from './rules-session-files.mts';
import { layoutModule, rulesFor, workspaceFile } from './rules-session-holders.mts';
import type { Rule } from './rules-session-types.mts';

// The child folders of a workspace root's record that are folders and whose own record points back at this root (hop rule N1),
// the ignored ones out; [] when there is none or the workspace switch is 0. Never throws.
function memberChildren(project: string, env: NodeJS.ProcessEnv = process.env): string[]
{
    try
    {
        const layout = layoutModule();
        const file = workspaceFile();
        if (!layout.workspaceOn({ env, projectRoot: project })) return [];
        const read = file.readRecord(path.join(project, layout.dataRootOf(project, { env })));
        const view = file.viewOf(read.state === 'ok' ? read.record : file.emptyRecord());
        const pointsBack = (child: string) => { const first = layout.workspaceChain(path.join(project, child), { env }).members[0]; return !!first && layout.pathKey(first.root) === layout.pathKey(project); };
        return view.children.filter((c) => isDir(path.join(project, c)) && pointsBack(c));
    }
    catch { return []; }
}

// The members index of a workspace root: one line a child (memberChildren), naming the instruction file and the count of
// rule files under it; '' when there is no such child. Never throws.
export function memberIndex(project: string, env: NodeJS.ProcessEnv = process.env): string
{
    const lines = memberChildren(project, env).map((c) =>
    {
        const instructions = INSTRUCTION_FILES.map((f) => [c, ...f].join('/')).find((rel) => isFile(path.join(project, rel)));
        const rules = mdFiles(path.join(project, c, ...RULE_FILES)).length;
        const count = rules === 1 ? '1 file' : `${rules} files`;
        return `- ${c}: instructions ${instructions || 'none'}; rules ${rules ? `${count} under ${[c, ...RULE_FILES].join('/')}` : 'none'}`;
    });
    if (!lines.length) return '';
    const text = (shown: number) => [MEMBER_HEAD, ...lines.slice(0, shown), ...(shown < lines.length ? [MEMBER_MORE(lines.length - shown)] : [])].join('\n');
    let shown = Math.min(lines.length, MEMBER_LINES);
    while (shown > 0 && text(shown).length > MEMBER_CHARS) shown -= 1;
    return text(shown);
}

// Each child's own store rules, always-on and path rules both, named from the project's folder, each under the binding line
// and, where the project holds a rule of the name (`held`, sent or stood down for its .mdc copy), the replaces note: what a Cursor start sends of a member,
// since Cursor has no touch event to carry it.
export function memberRules(project: string, env: NodeJS.ProcessEnv = process.env, held: string[] = []): Rule[]
{
    return memberChildren(project, env).flatMap((child) =>
    {
        const root = path.join(project, child);
        const own = rulesFor(root, env, { host: 'cursor' });
        return [...own.always, ...own.scoped].filter((r) => r.root === root).map((r) => ({ ...r, rel: posixRelative(project, r.file),
            lines: [`Rules and data of ${child}. Binding for work under ${child}, in addition to the workspace's rules.`],
            ...(held.includes(r.name) ? { note: `replaces the workspace's rule of this name for files under ${child}` } : {}) }));
    });
}
