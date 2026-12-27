// away-acts-grammar.mts - a shell command as a tree of its lists, pipes, loops and branches, for the away judge. A `case`, a function
// and every other shape it does not read throws Unread.
// A flat hook module by contract (HOOK_MODULES).

import { bail, bareWord, META, NAME, Scanner } from './away-acts-lex.mts';
import type { Segment, ShellNode, ShellRedirect, ShellWord } from './away-acts-types.mts';

const KEYWORD_ENDS = new Set(['then', 'elif', 'else', 'fi', 'do', 'done', '}']);
const BAILED_WORDS = new Set(['case', 'select', 'function', 'coproc', 'time']);
const ASSIGNMENT = /^([A-Za-z_]\w*)=/;

class Reader extends Scanner
{
    whole(): ShellNode
    {
        const list = this.list();
        if (this.at < this.text.length || this.pending.length) bail('a text past the end');
        return list;
    }

    protected another(text: string): ShellNode { return new Reader(text, this.depth + 1).whole(); }

    protected substitution(): ShellNode
    {
        const inner = new Reader(this.text, this.depth + 1);
        inner.at = this.at;
        const body = inner.list();
        inner.closed(')');
        if (inner.pending.length) bail('a heredoc with no body');
        this.at = inner.at;
        return body;
    }

    private keyword(word: string): void
    {
        this.lines();
        if (this.peek() !== word) bail(`${word} expected`);
        this.at += word.length;
    }

    // Commands up to a `)`, a closing reserved word or the end.
    list(): ShellNode
    {
        const items: { node: ShellNode; op: string }[] = [];
        for (;;)
        {
            this.lines();
            const c = this.text[this.at];
            if (c === undefined || c === ')' || KEYWORD_ENDS.has(this.peek())) break;
            const node = this.pipeline();
            this.blanks();
            const two = this.text.slice(this.at, this.at + 2);
            let op = '';
            if (two === '&&' || two === '||') { op = two; this.at += 2; }
            else if (this.text[this.at] === ';') { if (two === ';;') bail('a case'); op = ';'; this.at += 1; }
            else if (this.text[this.at] === '&') { op = '&'; this.at += 1; }
            else if (this.text[this.at] === '\n') { op = ';'; this.newline(); }
            items.push({ node, op });
            if (!op) break;
            if (op === '&&' || op === '||') { this.lines(); if (this.at >= this.text.length) bail('an open list'); }
        }
        return { kind: 'list', items };
    }

    private pipeline(): ShellNode
    {
        this.blanks();
        // `!` and the keyword `time`, with `-p` or none, change nothing of what the pipeline runs.
        for (;;)
        {
            const word = this.peek();
            if (word !== '!' && word !== 'time') break;
            this.at += word.length;
            this.blanks();
            if (word !== 'time') continue;
            if (this.peek() === '-p') { this.at += 2; this.blanks(); }
            if (this.text[this.at] === '-') bail('a flag of time');
        }
        const stages = [this.command()];
        for (;;)
        {
            this.blanks();
            if (this.text[this.at] !== '|' || this.text[this.at + 1] === '|') break;
            this.at += this.text[this.at + 1] === '&' ? 2 : 1;
            this.lines();
            stages.push(this.command());
        }
        return stages.length === 1 ? (stages[0] as ShellNode) : { kind: 'pipe', stages };
    }

    private closed(c: string): void
    {
        this.lines();
        if (this.text[this.at] !== c) bail(`${c} expected`);
        this.at += 1;
    }

    private command(): ShellNode
    {
        this.blanks();
        if (this.text[this.at] === '(')
        {
            if (this.text[this.at + 1] === '(') bail('arithmetic');
            this.at += 1;
            const body = this.nested((r) => r.list());
            this.closed(')');
            return { kind: 'sub', body, redirects: this.redirects() };
        }
        const word = this.peek();
        if (BAILED_WORDS.has(word) || KEYWORD_ENDS.has(word)) bail(`${word} is not read`);
        if (word === '{')
        {
            this.at += 1;
            const body = this.nested((r) => r.list());
            this.keyword('}');
            return { kind: 'group', body, redirects: this.redirects() };
        }
        if (word === 'for') return this.nested((r) => r.forLoop());
        if (word === 'while' || word === 'until') return this.nested((r) => r.whileLoop(word));
        if (word === 'if') return this.nested((r) => r.branches());
        if (word === '[[') return this.test();
        return this.simple();
    }

    // One level further in, over the same text.
    private nested<T>(read: (reader: Reader) => T): T
    {
        const inner = new Reader(this.text, this.depth + 1);
        inner.at = this.at;
        inner.pending = this.pending;
        const out = read(inner);
        this.at = inner.at;
        return out;
    }

    private forLoop(): ShellNode
    {
        const from = this.at;
        this.at += 3;
        this.blanks();
        const name = bareWord(this.word());
        if (NAME.exec(name)?.[0] !== name) bail('a loop with no name');
        this.keyword('in');
        const words: ShellWord[] = [];
        for (;;)
        {
            this.blanks();
            const c = this.text[this.at];
            if (c === ';') { this.at += 1; break; }
            if (c === '\n') { this.newline(); break; }
            if (c === undefined || META.includes(c)) bail('a loop list');
            words.push(this.word());
        }
        this.keyword('do');
        const body = this.list();
        this.keyword('done');
        return { kind: 'for', name, words, body, redirects: this.redirects(), text: this.text.slice(from, this.at) };
    }

    private whileLoop(word: string): ShellNode
    {
        this.at += word.length;
        const cond = this.list();
        this.keyword('do');
        const body = this.list();
        this.keyword('done');
        return { kind: 'while', cond, body, redirects: this.redirects() };
    }

    private branches(): ShellNode
    {
        this.at += 2;
        const lists: ShellNode[] = [this.list()];
        this.keyword('then');
        lists.push(this.list());
        for (;;)
        {
            this.lines();
            const word = this.peek();
            if (word === 'elif') { this.at += 4; lists.push(this.list()); this.keyword('then'); lists.push(this.list()); }
            else if (word === 'else') { this.at += 4; lists.push(this.list()); }
            else break;
        }
        this.keyword('fi');
        return { kind: 'if', lists, redirects: this.redirects() };
    }

    // `[[ ... ]]`: its operators are words of one command, which the judge never takes for a plain read.
    private test(): ShellNode
    {
        const from = this.at;
        this.at += 2;
        const words: ShellWord[] = [[{ kind: 'lit', text: '[[', quoted: false }]];
        for (;;)
        {
            this.lines();
            const c = this.text[this.at] ?? bail('an open test');
            if (this.peek() === ']]') { this.at += 2; break; }
            if ('<>&|()'.includes(c)) { words.push([{ kind: 'lit', text: c, quoted: true }]); this.at += 1; continue; }
            if (c === ';') bail('a test');
            words.push(this.word());
        }
        return { kind: 'cmd', assigns: [], words, redirects: this.redirects(), text: this.text.slice(from, this.at) };
    }

    private simple(): ShellNode
    {
        const from = this.at;
        let end = from;
        const assigns: { name: string; value: ShellWord }[] = [];
        const words: ShellWord[] = [];
        const redirects: ShellRedirect[] = [];
        for (;;)
        {
            this.blanks();
            const redirect = this.redirect();
            if (redirect !== undefined) { if (redirect) redirects.push(redirect); end = this.at; continue; }
            const c = this.text[this.at];
            if (c === '(') bail('a ( after a word');
            if (c === undefined || META.includes(c)) break;
            const start = this.at;
            const word = this.word();
            end = this.at;
            const typed = this.text.slice(start, end);
            const set = words.length ? null : ASSIGNMENT.exec(typed);
            if (set) { assigns.push({ name: set[1] as string, value: this.assigned(word, set[0].length) }); continue; }
            // `name+=`, `name[..]=`: a value changed in place.
            if (!words.length && /^[A-Za-z_]\w*(?:\+=|\[[^\]]*\]\+?=)/.test(typed)) bail('a value changed in place');
            words.push(word);
        }
        if (!words.length && !assigns.length) bail('a command with no word');
        return { kind: 'cmd', assigns, words, redirects, text: this.text.slice(from, end) };
    }

    // The value of `name=value`; a `~` after the `=` is the home folder.
    private assigned(word: ShellWord, skip: number): ShellWord
    {
        if (this.text[this.at] === '(') bail('an array');
        // The name and its `=` were plain text, so the word opens with an unquoted piece that holds them.
        const tail = (word[0] as Extract<Segment, { kind: 'lit' }>).text.slice(skip);
        const value: ShellWord = [...(tail ? [{ kind: 'lit' as const, text: tail, quoted: false }] : []), ...word.slice(1)];
        const first = value[0];
        if (first && first.kind === 'lit' && !first.quoted && first.text.startsWith('~'))
        {
            if (!/^~(?:\/|$)/.test(first.text) || (first.text === '~' && value.length > 1)) bail('a ~name');
            value.splice(0, 1, { kind: 'var', name: 'HOME', quoted: true }, { kind: 'lit', text: first.text.slice(1), quoted: false });
        }
        return value;
    }
}

export const readShell = (command: string): ShellNode => new Reader(command, 0).whole();
