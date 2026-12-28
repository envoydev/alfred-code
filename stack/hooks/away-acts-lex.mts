// away-acts-lex.mts - the words, redirects and heredocs of a shell command, for the away judge. It knows a small part of what bash
// and zsh read and takes no other text: everything outside that part throws Unread, and the judge then stops. A form is added here
// only where both shells read it as this file does. The commands the words make are away-acts-grammar.mts.
// A flat hook module by contract (HOOK_MODULES).

import {
    BARE_CHARS,COMMENT_TEXT, DELIMITER, DEPTH_MAX, DOUBLE_ESCAPES, FIND_ESCAPES, LONE_WORD, REDIRECT, WORD_CHARS_MAX, WORDS_MAX,
} from './away-acts-lex-constants.mts';
import type { ShellNode, ShellRedirect, ShellWord } from './away-acts-types.mts';

export class Unread extends Error {}
export const bail = (why: string): never => { throw new Unread(why); };

export const META = ' \t\n;&|()<>';
export const NAME = /^[A-Za-z_]\w*/;
export interface Count { words: number; commands: number }

interface Pending { redirect: ShellRedirect; delim: string; strip: boolean; quoted: boolean }
type Lit = (text: string, quoted: boolean) => void;

// The word as one plain unquoted text, else ''.
export const bareWord = (word: ShellWord | undefined): string =>
    word && word.every((seg) => seg.kind === 'lit' && !seg.quoted) ? word.map((seg) => (seg as { text: string }).text).join('') : '';

export abstract class Scanner
{
    protected at = 0;
    protected pending: Pending[] = [];
    protected substituted = false;          // inside a `$(...)`, where the shells end a heredoc each in its own way
    protected readonly text: string;
    protected readonly depth: number;
    protected readonly count: Count;

    constructor(text: string, depth: number, count: Count)
    {
        this.text = text;
        this.depth = depth;
        this.count = count;
        if (depth > DEPTH_MAX) bail('nested too deep');
    }

    // The commands of a `$(...)` from here to past its `)`.
    protected abstract substitution(): ShellNode;

    private ends(at: number): boolean { const c = this.text[at]; return c === undefined || META.includes(c); }

    // Blanks and a comment after one; never a newline.
    protected blanks(): void
    {
        for (;;)
        {
            const c = this.text[this.at];
            if (c === ' ' || c === '\t') this.at += 1;
            // A line that goes on: the backslash after a blank and before a line end is a blank, where no comment follows it.
            else if (c === '\\' && this.text[this.at + 1] === '\n' && ' \t'.includes(this.text[this.at - 1] ?? '?') && !this.pending.length
                && !/^[ \t]*#/.test(this.text.slice(this.at + 2, this.at + 300))) this.at += 2;
            else if (c === '#' && (!this.at || ' \t\n'.includes(this.text[this.at - 1] as string)))
            {
                const end = this.text.indexOf('\n', this.at);
                const comment = this.text.slice(this.at, end < 0 ? this.text.length : end);
                if (!COMMENT_TEXT.test(comment)) bail('a comment with a character that is not read');
                this.at += comment.length;
            }
            else return;
        }
    }

    protected newline(): void
    {
        this.at += 1;
        for (const doc of this.pending.splice(0)) this.heredoc(doc);
    }

    protected lines(): void
    {
        for (;;)
        {
            this.blanks();
            if (this.text[this.at] !== '\n') return;
            this.newline();
        }
    }

    private heredoc(doc: Pending): void
    {
        const body: string[] = [];
        for (;;)
        {
            if (this.at >= this.text.length) bail('a heredoc with no end');
            const end = this.text.indexOf('\n', this.at);
            const line = this.text.slice(this.at, end < 0 ? this.text.length : end);
            this.at = end < 0 ? this.text.length : end + 1;
            if ((doc.strip ? line.replace(/^\t+/, '') : line) === doc.delim) break;
            body.push(line);
        }
        const text = body.join('\n');
        // The shell reads an unquoted body: a backslash joins lines, a `$` or a backquote fills something in.
        if (!doc.quoted && /[\\$`]/.test(text)) bail('a body the shell reads');
        doc.redirect.body = text;
    }

    // The next plain word, not consumed: the reserved words are read this way.
    protected peek(): string
    {
        let end = this.at;
        while (end < this.text.length && end - this.at <= 16 && !META.includes(this.text[end] as string)) end += 1;
        const word = this.text.slice(this.at, end);
        return /['"\\$`]/.test(word) ? '' : word;
    }

    // undefined: no redirect stands here. null: one that opens no file, a copy of a stream.
    protected redirect(): ShellRedirect | null | undefined
    {
        const ahead = this.text.slice(this.at, this.at + 8);
        // zsh reads `<1-9>` as a glob of numbers.
        if (/^<\d*-\d*>/.test(this.text.slice(this.at, this.at + 40))) bail('a glob of numbers');
        const op = REDIRECT.exec(ahead)?.[0];
        if (op === undefined) return /^(?:\d+[<>]|[<>]|&>)/.test(ahead) ? bail('a redirect that is not read') : undefined;
        this.at += op.length;
        if (op === '2>&1' || op === '>&2') return this.ends(this.at) ? null : bail('a redirect that is not read');
        // What may follow an operator and make it another: `>|`, `>&`, `>!`, `<>`, `<(`, `<<-`, `&>>`.
        if ('|&(<>!-'.includes(this.text[this.at] ?? '')) bail('a redirect that is not read');
        while (this.text[this.at] === ' ' || this.text[this.at] === '\t') this.at += 1;
        if (this.ends(this.at)) bail('a redirect with no target');
        const from = this.at;
        const word = this.word();
        if (op === '<<')
        {
            const typed = this.text.slice(from, this.at);
            if (this.substituted) bail('a heredoc inside $(...)');
            if (!DELIMITER.test(typed)) bail('a heredoc delimiter that is not read');
            const redirect: ShellRedirect = { op: 'heredoc', word: null, body: '' };
            this.pending.push({ redirect, delim: typed.replace(/['"]/g, ''), strip: false, quoted: /['"]/.test(typed) });
            return redirect;
        }
        if (op === '<<<') return { op: 'herestring', word };
        const first = word[0];
        if (first && first.kind === 'lit' && !first.quoted && first.text.startsWith('!')) bail('a target that opens with !');
        if (word.some((seg) => seg.kind === 'lit' && !seg.quoted && /[*?]/.test(seg.text))) bail('a glob as a target');
        return { op: op === '<' ? 'read' : 'write', word };
    }

    protected word(): ShellWord
    {
        const segs: ShellWord = [];
        const lit: Lit = (text, quoted) =>
        {
            const last = segs[segs.length - 1];
            if (last && last.kind === 'lit' && last.quoted === quoted) last.text += text;
            else segs.push({ kind: 'lit', text, quoted });
        };
        const start = this.at;
        if (++this.count.words > WORDS_MAX) bail('too many words');
        const lone = LONE_WORD.exec(this.text.slice(start, start + 3))?.[0];
        if (lone) { this.at += lone.length; return [{ kind: 'lit', text: lone, quoted: false }]; }
        for (;;)
        {
            const c = this.text[this.at];
            if (c === undefined || META.includes(c)) break;
            if (this.at - start > WORD_CHARS_MAX) bail('a word too long');
            if (c === "'")
            {
                const close = this.text.indexOf("'", this.at + 1);
                if (close < 0) bail('an open quote');
                lit(this.text.slice(this.at + 1, close), true);
                this.at = close + 1;
            }
            else if (c === '"') this.double(segs, lit);
            else if (c === '$') this.dollar(segs, lit, false);
            else if (c === '~') this.tilde(segs, lit, start);
            else if (c === '\\')
            {
                // `\(`, `\)`, `\;` and `\!` as whole words are what `find` takes.
                const next = this.text[this.at + 1] ?? '';
                if (this.at !== start || !FIND_ESCAPES.includes(next) || !this.ends(this.at + 2)) bail('a backslash');
                lit(next, true);
                this.at += 2;
            }
            else if (BARE_CHARS.test(c) || c === '*' || c === '?') { lit(c, false); this.at += 1; }
            else bail('a character that is not read');
        }
        if (this.at - start > WORD_CHARS_MAX) bail('a word too long');
        const first = segs[0];
        // zsh reads `=name` as the path of a command.
        if (first && first.kind === 'lit' && !first.quoted && first.text.startsWith('=') && !(segs.length === 1 && first.text === '=')) bail('a =name');
        return segs;
    }

    // `~` or `~/` at the start of a word is the home folder. After a `=` or a `:` one shell may read it so and another not; anywhere
    // else it is itself.
    private tilde(segs: ShellWord, lit: Lit, start: number): void
    {
        if (this.at === start)
        {
            if (!this.ends(this.at + 1) && this.text[this.at + 1] !== '/') bail('a ~name');
            segs.push({ kind: 'var', name: 'HOME', quoted: true });
        }
        else if ('=:'.includes(this.text[this.at - 1] as string)) bail('a ~ a shell may fill in');
        else lit('~', false);
        this.at += 1;
    }

    private double(segs: ShellWord, lit: Lit): void
    {
        this.at += 1;
        lit('', true);
        for (;;)
        {
            const c = this.text[this.at];
            if (c === undefined) bail('an open quote');
            if (c === '"') { this.at += 1; return; }
            if (c === '\\')
            {
                if (DOUBLE_ESCAPES.includes(this.text[this.at + 1] ?? '\n')) bail('a backslash that changes what follows');
                lit('\\', true);
                this.at += 1;
            }
            else if (c === '$') this.dollar(segs, lit, true);
            else if (c === '`') bail('a backquote');
            else { lit(c as string, true); this.at += 1; }
        }
    }

    // `$name`, `${name}` and `$(...)`; every other form of `$` is another thing in one of the shells.
    private dollar(segs: ShellWord, lit: Lit, quoted: boolean): void
    {
        const next = this.text[this.at + 1] ?? '';
        if (next === '(')
        {
            if (this.text[this.at + 2] === '(') bail('arithmetic');
            this.at += 2;
            segs.push({ kind: 'sub', body: this.substitution(), quoted });
            return;
        }
        if (next === '{')
        {
            const m = /^\$\{([A-Za-z_]\w*)\}/.exec(this.text.slice(this.at, this.at + 300)) ?? bail('a ${...} that is not read');
            segs.push({ kind: 'var', name: m[1] as string, quoted });
            this.at += m[0].length;
            return;
        }
        // `$?` is the last exit code, a number; a name character after it would read on as another word than the text shows.
        const name = next === '?' && !/\w/.test(this.text[this.at + 2] ?? '') ? '?'
            : NAME.exec(this.text.slice(this.at + 1, this.at + 300))?.[0] ?? bail('a $ that is not read');
        this.at += 1 + name.length;
        // zsh reads `$name:h` as a change of the value and `$name[1]` as a part of it, quotes or none.
        if (/^(?::[a-zA-Z&]|\[)/.test(this.text.slice(this.at, this.at + 2))) bail('a zsh form of a value');
        segs.push(name === '?' ? { kind: 'status', quoted } : { kind: 'var', name, quoted });
    }
}
