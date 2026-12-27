// away-acts-lex.mts - the words, redirects and heredocs of a shell command, for the away judge. It reads a closed part of what bash
// and zsh read: a text outside it throws Unread, and the judge then stops. The commands the words make are away-acts-grammar.mts.
// A flat hook module by contract (HOOK_MODULES).

import type { ShellNode, ShellRedirect, ShellWord } from './away-acts-types.mts';

export class Unread extends Error {}
export const bail = (why: string): never => { throw new Unread(why); };

const DEPTH_MAX = 20;
export const META = ' \t\n;&|()<>';
export const NAME = /^[A-Za-z_]\w*/;
const SPECIAL_VAR = /^[0-9@*#?$!-]/;
const REDIRECT = /^(\d*)(<<<|<<-|<<|<>|<&|<\(|<|>>|>\||>&|>\(|>)|^()(&>>|&>)/;

interface Pending { redirect: ShellRedirect; delim: string; strip: boolean; quoted: boolean }
type Lit = (text: string, quoted: boolean) => void;

// The word as one plain unquoted text, else ''.
export const bareWord = (word: ShellWord | undefined): string =>
    word && word.every((seg) => seg.kind === 'lit' && !seg.quoted) ? word.map((seg) => (seg as { text: string }).text).join('') : '';

export abstract class Scanner
{
    protected at = 0;
    protected pending: Pending[] = [];
    protected readonly text: string;
    protected readonly depth: number;

    constructor(text: string, depth: number)
    {
        this.text = text;
        this.depth = depth;
        if (depth > DEPTH_MAX) bail('nested too deep');
    }

    // The commands of a `$(...)` from here to past its `)`, and those of a text of its own, as a backtick holds one.
    protected abstract substitution(): ShellNode;
    protected abstract another(text: string): ShellNode;

    // Blanks, line continuations and a comment; never a newline.
    protected blanks(): void
    {
        for (;;)
        {
            const c = this.text[this.at];
            if (c === ' ' || c === '\t') this.at += 1;
            else if (c === '\\' && this.text[this.at + 1] === '\n') this.at += 2;
            else if (c === '#') while (this.at < this.text.length && this.text[this.at] !== '\n') this.at += 1;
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
            const read = doc.strip ? line.replace(/^\t+/, '') : line;
            if (read === doc.delim) break;
            body.push(read);
        }
        const text = body.join('\n');
        // An unquoted body is expanded by the shell: a command in it runs, and a `$` gives it a value nobody typed.
        if (!doc.quoted && /\$\(|`/.test(text)) bail('a command in a heredoc');
        doc.redirect.body = text;
        doc.redirect.unread = !doc.quoted && text.includes('$');
    }

    // The next plain word, not consumed: the reserved words are read this way.
    protected peek(): string
    {
        let end = this.at;
        while (end < this.text.length && !META.includes(this.text[end] as string)) end += 1;
        const word = this.text.slice(this.at, end);
        return /['"\\$`]/.test(word) ? '' : word;
    }

    protected redirects(): ShellRedirect[]
    {
        const found: ShellRedirect[] = [];
        for (;;)
        {
            this.blanks();
            const one = this.redirect();
            if (one === undefined) return found;
            if (one) found.push(one);
        }
    }

    // undefined: no redirect stands here. null: one that opens no file, a copy of a stream.
    protected redirect(): ShellRedirect | null | undefined
    {
        const m = REDIRECT.exec(this.text.slice(this.at, this.at + 24));
        if (!m) return undefined;
        const op = (m[2] ?? m[4]) as string;
        if (op === '<>' || op === '<(' || op === '>(') bail('a redirect that is not read');
        this.at += m[0].length;
        this.blanks();
        const c = this.text[this.at];
        if (c === undefined || META.includes(c)) bail('a redirect with no target');
        const from = this.at;
        const word = this.word();
        if (op === '<<' || op === '<<-')
        {
            const typed = this.text.slice(from, this.at);
            const redirect: ShellRedirect = { op: 'heredoc', word: null, body: '', unread: false };
            this.pending.push({ redirect, delim: typed.replace(/['"\\]/g, ''), strip: op === '<<-', quoted: /['"\\]/.test(typed) });
            return redirect;
        }
        if (op === '<<<') return { op: 'herestring', word };
        if ((op === '>&' || op === '<&') && /^(?:\d+|-)$/.test(bareWord(word))) return null;
        if (op === '<&') bail('a redirect that is not read');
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
        for (;;)
        {
            const c = this.text[this.at];
            if (c === undefined || META.includes(c)) break;
            if (c === '\\')
            {
                const next = this.text[this.at + 1];
                this.at += 2;
                if (next !== '\n' && next !== undefined) lit(next, true);
            }
            else if (c === "'")
            {
                const close = this.text.indexOf("'", this.at + 1);
                if (close < 0) bail('an open quote');
                lit(this.text.slice(this.at + 1, close), true);
                this.at = close + 1;
            }
            else if (c === '"') this.double(segs, lit);
            else if (c === '$') this.dollar(segs, lit, false);
            else if (c === '`') this.backtick(segs, false);
            else if (c === '~' && this.at === start)
            {
                const next = this.text[this.at + 1];
                if (next !== undefined && next !== '/' && !META.includes(next)) bail('a ~name');
                segs.push({ kind: 'var', name: 'HOME', quoted: true });
                this.at += 1;
            }
            else { lit(c, false); this.at += 1; }
        }
        const first = segs[0];
        if (first && first.kind === 'lit' && !first.quoted && first.text.startsWith('=') && !['=', '==', '=~'].includes(first.text)) bail('a =name');
        // `{a,b}` and `{1..3}` make several words of one.
        if (segs.some((seg) => seg.kind === 'lit' && !seg.quoted && /\{[^}]*(?:,|\.\.)[^}]*\}/.test(seg.text))) bail('a brace expansion');
        return segs;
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
                const next = this.text[this.at + 1] ?? '';
                if (next === '\n') this.at += 2;
                else if (next && '$`"\\'.includes(next)) { lit(next, true); this.at += 2; }
                else { lit('\\', true); this.at += 1; }
            }
            else if (c === '$') this.dollar(segs, lit, true);
            else if (c === '`') this.backtick(segs, true);
            else { lit(c as string, true); this.at += 1; }
        }
    }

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
            const m = /^\$\{([A-Za-z_]\w*)(?::\?[^{}$`'"\\]*)?\}/.exec(this.text.slice(this.at)) ?? bail('a ${...} that is not read');
            segs.push({ kind: 'var', name: m[1] as string, quoted });
            this.at += m[0].length;
            return;
        }
        if (!quoted && (next === "'" || next === '"')) bail('a $ quote');
        const name = NAME.exec(this.text.slice(this.at + 1));
        if (name)
        {
            this.at += 1 + name[0].length;
            // zsh reads `$name:h` as a change of the value and `$name[1]` as a part of it, quotes or none.
            if (/^(?::[a-zA-Z&]|\[)/.test(this.text.slice(this.at, this.at + 2))) bail('a zsh form of a value');
            segs.push({ kind: 'var', name: name[0], quoted });
            return;
        }
        if (next && SPECIAL_VAR.test(next)) { segs.push({ kind: 'special', quoted }); this.at += 2; return; }
        if (next === '[') bail('arithmetic');
        lit('$', quoted);
        this.at += 1;
    }

    private backtick(segs: ShellWord, quoted: boolean): void
    {
        let close = this.at + 1;
        while (close < this.text.length && this.text[close] !== '`') close += this.text[close] === '\\' ? 2 : 1;
        if (close >= this.text.length) bail('an open backtick');
        segs.push({ kind: 'sub', body: this.another(this.text.slice(this.at + 1, close).replace(/\\([`\\$])/g, '$1')), quoted });
        this.at = close + 1;
    }
}
