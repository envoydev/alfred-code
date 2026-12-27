// away-acts-grammar.mts - a shell command as a tree of its lists, pipes, subshells, loops and branches, for the away judge. Every
// other shape - a group, `case`, a function, `[[` - throws Unread.
// A flat hook module by contract (HOOK_MODULES).

import { bail, bareWord, META, NAME, Scanner, type Count } from './away-acts-lex.mts';
import { SIMPLE_MAX } from './away-acts-lex-constants.mts';
import { RESERVED_WORDS } from './away-acts-shell-constants.mts';
import type { ShellNode, ShellRedirect, ShellWord } from './away-acts-types.mts';

const LIST_ENDS = new Set(['then', 'elif', 'else', 'fi', 'do', 'done', '}']);
const ASSIGNMENT = /^([A-Za-z_]\w*)=/;

class Reader extends Scanner
{
    whole(): ShellNode
    {
        const list = this.list();
        if (this.at < this.text.length || this.pending.length) bail('a text past the end');
        return list;
    }

    protected substitution(): ShellNode
    {
        const inner = new Reader(this.text, this.depth + 1, this.count);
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
            if (c === undefined || c === ')' || LIST_ENDS.has(this.peek())) break;
            const node = this.pipeline();
            this.blanks();
            const two = this.text.slice(this.at, this.at + 2);
            let op = '';
            if (two === '&&' || two === '||') { op = two; this.at += 2; }
            else if (this.text[this.at] === ';') { if (two === ';;' || two === ';&' || two === ';|') bail('a case'); op = ';'; this.at += 1; }
            else if (this.text[this.at] === '&') { if (two === '&|' || two === '&!') bail('a job'); op = '&'; this.at += 1; }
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
            if (this.text[this.at + 1] === '&') bail('a pipe of both streams');
            this.at += 1;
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
            return { kind: 'sub', body, redirects: this.none() };
        }
        const word = this.peek();
        // `{` before a blank is the group both shells read; `{a,b}` is a brace expansion, which no word takes.
        if (word === '{' && ' \t\n'.includes(this.text[this.at + 1] ?? '?'))
        {
            this.at += 1;
            const body = this.nested((r) => r.list());
            this.keyword('}');
            return { kind: 'group', body, redirects: this.none() };
        }
        if (word === 'for')return this.nested((r) => r.forLoop());
        if (word === 'while' || word === 'until') return this.nested((r) => r.whileLoop(word));
        if (word === 'if') return this.nested((r) => r.branches());
        // `export`, `[` and the like are commands; every other reserved word opens a shape that is not read.
        if (RESERVED_WORDS.has(word) && word !== 'export') bail(`${word} is not read`);
        return this.simple();
    }

    // What may follow a subshell or a loop: a copy of a stream or a throw away, which changes nothing.
    private none(): ShellRedirect[]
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

    // One level further in, over the same text.
    private nested<T>(read: (reader: Reader) => T): T
    {
        const inner = new Reader(this.text, this.depth + 1, this.count);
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
        return { kind: 'for', name, words, body, redirects: this.none(), text: this.text.slice(from, this.at) };
    }

    private whileLoop(word: string): ShellNode
    {
        this.at += word.length;
        const cond = this.list();
        this.keyword('do');
        const body = this.list();
        this.keyword('done');
        return { kind: 'while', cond, body, redirects: this.none() };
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
        return { kind: 'if', lists, redirects: this.none() };
    }

    private simple(): ShellNode
    {
        if (++this.count.commands > SIMPLE_MAX) bail('too many commands');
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
            if (!words.length && /^[A-Za-z_]\w*(?:\+=|\[)/.test(typed)) bail('a value changed in place');
            words.push(word);
        }
        if (!words.length && !assigns.length) bail('a command with no word');
        return { kind: 'cmd', assigns, words, redirects, text: this.text.slice(from, end) };
    }

    // The value of `name=value`: the word past its name and `=`, which were plain text.
    private assigned(word: ShellWord, skip: number): ShellWord
    {
        if (this.text[this.at] === '(') bail('an array');
        const first = word[0];
        if (!first || first.kind !== 'lit' || first.quoted) return bail('a name that is no plain text');
        const tail = first.text.slice(skip);
        return [...(tail ? [{ kind: 'lit' as const, text: tail, quoted: false }] : []), ...word.slice(1)];
    }
}

export const readShell = (command: string): ShellNode => new Reader(command, 0, { words: 0, commands: 0 }).whole();
