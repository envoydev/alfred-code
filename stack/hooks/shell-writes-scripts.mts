// shell-writes-scripts.mts - the files a command writes a script into (writtenScripts).
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import path from 'node:path';
import type { Cmd, Heredoc, Parsed, Run, Tok } from './shell-writes-types.mts';
import { bodyOf, dequote, isVar } from './shell-writes-quote.mts';
import { heredocOwners, wordsAfter } from './shell-writes-interp.mts';
import { isDir, normPath, readScript } from './shell-writes-effects.mts';
import { echoOut, printfOut } from './shell-writes-print.mts';

// The files this command writes a script into, keyed by absolute path, each with where it is written, so only a run
// after the write reads it: a heredoc into a redirect or a `tee` on its own line or at the end of its pipe; an `echo`,
// `printf` or `cat` redirected to it; a `tee` fed by such a stage; a `cp` / `mv` / `install` of another script (a
// directory destination takes the source's name). `>>` / `tee -a` add to what the file already holds.
export function writtenScripts(P: Parsed, raw: string, heredocs: Heredoc[], anchor: (at: number) => string | null, run: Run): Map<string, { at: number; text: string }> {
  const out = new Map<string, { at: number; text: string }>();
  const owners = heredocOwners(P, heredocs);
  const docOf = new Map();
  for (const h of heredocs) { const cmd = owners.get(h.index); if (cmd && !docOf.has(cmd)) docOf.set(cmd, h); }
  const absOf = (word: string, at: number): string | null => {
    const base = anchor(at);
    const p = normPath(word);
    if (isVar(p) || (!path.isAbsolute(p) && base === null)) return null;
    return path.resolve(base || '/', p);
  };
  const current = (abs: string): string => (out.has(abs) ? (out.get(abs) as { at: number; text: string }).text : (((readScript(run, abs) || {}) as { text?: string }).text || ''));
  const put = (word: string, at: number, text: string, append?: boolean): void => {
    const abs = absOf(word, at);
    if (!abs || typeof text !== 'string') return;
    out.set(abs, { at, text: (append ? current(abs) : '') + text });
  };
  const readOf = (word: string, at: number): string | null => { const abs = absOf(word, at); return abs ? current(abs) : null; };
  // what one simple command prints to its stdout, when the text alone says: echo, printf, cat of files or a heredoc
  const printed = (cmd: Cmd): string | null => {
    const c = cmd.cands[0];
    if (!c) return null;
    const at = (cmd.words[c.at] as Tok).s;
    if (c.name === 'echo') return echoOut(wordsAfter(raw, cmd, c));
    if (c.name === 'printf') return printfOut(wordsAfter(raw, cmd, c));
    if (c.name === 'cat') {
      const files = c.argv.filter((a) => a && !a.startsWith('-'));
      const h = docOf.get(cmd);
      if (!files.length) return h ? bodyOf(raw, h) : null;
      let text = '';
      for (const f of files) { const t = readOf(f, at); if (t === null) return null; text += t; }
      return text;
    }
    return null;
  };
  for (const el of P.elems) {
    const stages = el.cmds;
    for (let i = 0; i < stages.length; i++) {
      const cmd = stages[i] as Cmd;
      const c = cmd.cands[0];
      const at = c ? (cmd.words[c.at] as Tok).s : (cmd.redirs[0] ? cmd.redirs[0].at : el.from);
      const h = docOf.get(cmd);
      // a redirect of this stage's own output into a file
      for (const r of cmd.redirs) {
        if (!(r.op === '>' || r.op === '>>' || r.op === '>|') || !r.target) continue;
        const text = h && (!c || c.name === 'cat' || !['echo', 'printf'].includes(c.name)) && !(c && c.name === 'cat' && c.argv.some((a) => !a.startsWith('-')))
          ? bodyOf(raw, h) : printed(cmd);
        if (text !== null && text !== undefined) put(dequote(r.target.raw), r.at, text, r.op === '>>');
      }
      if (c && c.name === 'tee') {
        let feed = h ? bodyOf(raw, h) : null;
        for (let j = i - 1; feed === null && j >= 0 && i - j <= 16; j--) {
          const prev = (stages[j] as Cmd).cands[0];
          if (prev && (prev.name === 'tee' || (prev.name === 'cat' && !prev.argv.some((a) => !a.startsWith('-')) && !docOf.get(stages[j])))) continue;
          feed = printed(stages[j] as Cmd);
          if (feed === null && docOf.get(stages[j])) feed = bodyOf(raw, docOf.get(stages[j]));
          break;
        }
        const append = c.argv.some((a) => a === '-a' || a === '--append');
        if (feed !== null) for (const a of c.argv) if (a && !a.startsWith('-')) put(a, at, feed, append);
      }
      if (c && (c.name === 'cp' || c.name === 'mv' || c.name === 'install')) {
        const args = c.argv.filter((a) => a && !a.startsWith('-'));
        if (args.length >= 2) {
          const dest = args[args.length - 1] as string;
          const destAbs = absOf(dest, at);
          let toDir;
          for (const src of args.slice(0, -1)) {
            const text = destAbs ? readOf(src, at) : null;
            if (!text || !destAbs) continue; // only a script copied somewhere can run from there
            if (toDir === undefined) toDir = dest.endsWith('/') || isDir(run, destAbs);
            const target = toDir ? path.join(destAbs, path.basename(normPath(src))) : destAbs;
            out.set(target, { at, text });
          }
        }
      }
    }
  }
  return out;
}
