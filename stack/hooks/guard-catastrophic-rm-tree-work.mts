// What a worktree holds that its removal would lose.
import path from 'node:path';
import { INDEX_BUFFER, REBUILT_DIR_RE, REBUILT_FILE_RE, SHOWN_MAX, UNREAD_ROW, UNSEEN_NAMED } from './guard-catastrophic-rm-constants.mts';
import { dataFiles, gitAt, isLinked, onDisk, realOf } from './guard-catastrophic-rm-effects.mts';

// The rows of one worktree that are work: an untracked link holds none.
export function workIn(dir: string): string[]
{
    try
    {
        return gitAt(dir)(['status', '--porcelain', '-z', '--untracked-files=normal']).split('\0')
            .filter((row) => row.length > 3 && !(row.startsWith('?? ') && isLinked(path.join(dir, row.slice(3).replace(/\/$/, '')))))
            .concat(unseenIn(dir));
    }
    catch { return [UNREAD_ROW]; }
}

// What the status does not show and a removal takes: ignored files, and the files git was told not to look at, in the
// worktree and in each initialised submodule, nested ones too. It throws where one cannot be read.
function unseen(dir: string, under: string): string[]
{
    // git answers for the folder above where a submodule's own `.git` is no repository.
    if (under && realOf(gitAt(dir)(['rev-parse', '--show-toplevel']).trim()) !== realOf(dir)) throw new Error('a submodule git cannot read');
    const ignored = gitAt(dir)(['status', '--porcelain', '-z', '--untracked-files=all', '--ignored=matching']).split('\0')
        .filter((row) => row.startsWith('!! ')).flatMap((row) => dataFiles(dir, row.slice(3)))
        .filter((name) => !REBUILT_DIR_RE.test(name) && !REBUILT_FILE_RE.test(name) && !isLinked(path.join(dir, name.replace(/\/$/, ''))));
    // `-v` tags an assume-unchanged file in lower case and a skip-worktree one 'S'; `-s` gives the mode, 160000 a submodule.
    const index = gitAt(dir, INDEX_BUFFER)(['ls-files', '-v', '-s', '-z']).split('\0').filter(Boolean)
        .map((row) => ({ tag: row.charAt(0), mode: row.slice(2, 8), name: row.slice(row.indexOf('\t') + 1) }));
    const hidden = index.filter((entry) => /[a-zS]/.test(entry.tag) && entry.mode !== '160000' && onDisk(path.join(dir, entry.name))).map((entry) => entry.name);
    const subs = new Set(index.filter((entry) => entry.mode === '160000' && onDisk(path.join(dir, entry.name, '.git'))).map((entry) => entry.name));
    return [...[...ignored, ...hidden].map((name) => under + name), ...[...subs].flatMap((sub) => unseen(path.join(dir, sub), `${under}${sub}/`))];
}

// A name as the ask shows it: a control or format character is spelled out, a long one keeps its end so the count still
// fits the prompt's sentence, and one that would end that sentence stands in backticks.
function shown(name: string): string
{
    const spelled = name.replace(/[\p{Cc}\p{Cf}\u2028\u2029`]/gu, (char) => `\\u{${(char.codePointAt(0) as number).toString(16)}}`);
    const cut = spelled.length > SHOWN_MAX ? `\u2026${spelled.slice(1 - SHOWN_MAX)}` : spelled;
    return /[.!?](?:\s|$)/.test(cut) ? `\`${cut}\`` : cut;
}

// One '!!' row, which no unasked route clears: up to three names and the true count.
function unseenIn(dir: string): string[]
{
    const found = unseen(dir, '');
    if (!found.length) return [];
    const named = found.slice(0, UNSEEN_NAMED).map(shown).join(', ');
    const kind = found.some((name) => name.endsWith('/')) ? 'entries' : found.length === 1 ? 'file' : 'files';
    const more = found.length - UNSEEN_NAMED;
    return [more > 0 ? `!! ${named} and ${more.toLocaleString('en-US')} more ignored or hidden ${kind}` : `!! ${named} (ignored or hidden)`];
}
