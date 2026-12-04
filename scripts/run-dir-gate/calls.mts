// The commands the four typed walks run, read from their bodies: which files a walk reaches, and the shell commands those files
// hold. The table generator and the body test share this one reader. Pure: the caller hands the texts in.
import { BODY, WALKS, SKIPPED_REFERENCES, REFERENCE_NAME, INLINE_SKILL, COLLECT, NOT_CALLS, SHELL_LANGS, FENCE_RE, INLINE_CODE_RE, LINE_BREAK_RE, RESOLVE_LINE } from './constants.mts';

export interface Block
{
    lang: string;
    body: string;
}
export interface WalkCommand
{
    file: string;
    text: string;
    resolve: boolean;
}

// The skill files a text has the model follow inline from the snapshot, as the paths below the run dir's repo.
export const inlineSkillsIn = (text: unknown): string[] => [...String(text).matchAll(INLINE_SKILL.namePattern)].map((match) => match[1] as string);

// A skill's text as the walk runs it: `<stack>` is the run dir's repo.
export const stackText = (text: unknown): string => String(text).replaceAll(INLINE_SKILL.stackToken, INLINE_SKILL.stackValue);

// The files a walk reaches from its command file through the `references/<name>.md` names its bodies write: a Set of paths.
// `texts` is a Map path -> text; a name with no file in it is not followed.
export function reachableFiles(walk: string, texts: ReadonlyMap<string, string>): Set<string>
{
    const start = `${BODY.commands}/${walk}.md`;
    const seen = new Set<string>([start]);
    const queue: string[] = [start];
    while (queue.length)
    {
        const file = queue.shift() as string;
        for (const skill of inlineSkillsIn(texts.get(file) || '')) if (texts.has(skill)) seen.add(skill);
        for (const match of String(texts.get(file) || '').matchAll(REFERENCE_NAME))
        {
            const name = match[1] as string;
            const next = `${BODY.references}/${name}`;
            if (SKIPPED_REFERENCES.has(name) || seen.has(next) || !texts.has(next)) continue;
            seen.add(next);
            queue.push(next);
        }
    }
    return seen;
}

// Every file any of the four walks reaches and the texts hold, sorted.
export const walkFilesOf = (texts: ReadonlyMap<string, string>): string[] => [...new Set(WALKS.flatMap((walk) => [...reachableFiles(walk, texts)]))].filter((file) => texts.has(file)).sort();

// Each 'in ONE Bash `cat`' sentence is a call that reads the plugin-root paths named before it in the same paragraph or item.
export function proseReads(text: string): string[]
{
    const reads: string[] = [];
    for (const match of text.matchAll(COLLECT.proseCat))
    {
        const before = text.slice(Math.max(0, match.index - COLLECT.proseWindow), match.index);
        const cut = before.split(COLLECT.paragraphBreak).pop() as string;
        const paths = [...new Set((cut.match(COLLECT.pluginPath) || []).map((found) => found.replace(COLLECT.trailingPunctuation, '')))];
        if (paths.length) reads.push(`cat ${paths.map((found) => `"${found}"`).join(' ')}`);
    }
    return reads;
}

// The commands of one body: the resolve block whole, each other fenced shell line, each inline span that reads as a command,
// and each prose `cat` read. `blocks` are the body's fenced blocks ({ lang, body }).
export function commandsOf(file: string, text: string, blocks: readonly Block[]): WalkCommand[]
{
    const found: WalkCommand[] = [];
    for (const block of blocks)
    {
        if (!SHELL_LANGS.has(block.lang)) continue;
        if (block.body.includes(RESOLVE_LINE)) { found.push({ file, text: block.body, resolve: true }); continue; }
        for (const line of block.body.split('\n')) if (line.trim() && !COLLECT.commentLine.test(line)) found.push({ file, text: line.trim(), resolve: false });
    }
    for (const span of text.replace(FENCE_RE, '').matchAll(INLINE_CODE_RE))
    {
        const flat = (span[1] as string).replace(LINE_BREAK_RE, ' ').trim();
        if (COLLECT.appended.test(flat)) found.push({ file, text: `${COLLECT.appendBase} ${flat}`, resolve: false });
        else if (COLLECT.commandSpan.test(flat) && !COLLECT.scriptPlaceholder.test(flat)) found.push({ file, text: flat, resolve: false });
    }
    for (const read of proseReads(text)) found.push({ file, text: read, resolve: false });
    return found;
}

export const isNotCall = (command: WalkCommand): boolean => NOT_CALLS.some((entry) => command.file.endsWith(entry.file) && command.text.startsWith(entry.prefix));
