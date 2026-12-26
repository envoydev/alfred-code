import { createRequire } from 'node:module';
import type { Compiled, Fed, ForgeResult, Nouns, ShellCmd, ShellRead, ShellResults, ShellWord, Verb } from './forge-types.mts';
import { apiCallOf, baseName, branchSelector, changeFromArgs, classifyApi, flagValue, interpreterCalls, isFlag } from './forge-api.mts';
import { MERGE, READ, RELEASE, VERB_ORDER, WATCH, armedBy, bestVerb, conceptOf, rankOf, result, tokens } from './forge-vocab.mts';
const require = createRequire(import.meta.url);

// A CLI's argv read in CLI order: group words skipped, then the nouns, then the verb - `gh pr merge`, `az repos pr update`,
// `tea actions runs list`. A noun that is also a verb and ends the nouns is the verb (`az pipelines run`, `gh pr checks`).
// After a change noun a review or annotation noun is part of the object (`az repos pr reviewer add`, `glab mr note create`);
// so is a sub-group word right before a verb that publishes nothing (`az repos policy approver-count create`, `tea releases
// assets create`).
// The verb slot also reads the lexicon's `shellVerbs` - short aliases (`tea pulls m`) keyed by the object's class.
function classifyCli(c: Compiled, name: string, typed: string[]): ForgeResult | null {
  const argv = name === 'gh' || name === 'glab' ? repoFlagLast(typed) : typed;
  const lead: string[] = [];
  for (const a of argv) { if (isFlag(a)) break; lead.push(a); }
  let i = 0;
  let grouped = false;
  while (i < lead.length && c.groups.has(lead[i] as string)) { i++; grouped = true; }
  const nouns: string[] = [];
  const ofChange = () => nouns.some((n) => c.nounOf.get(n) === 'change');
  const shellNoun = (w: string) => { const cls = c.nounOf.get(w); return cls === 'change' || cls === 'release' || cls === 'pipeline' || (grouped && cls === 'ref') || ((cls === 'review' || cls === 'annotation') && ofChange()) ? cls : null; };
  while (i < lead.length && shellNoun(lead[i] as string)) nouns.push(lead[i++] as string);
  if (!nouns.length) return null;
  const objectClass = () => { const k = new Set(nouns.map((n) => c.nounOf.get(n))); return k.has('release') ? 'release' : k.has('ref') ? 'ref' : k.has('change') ? 'change' : 'pipeline'; };
  const alias = (w: string): Verb | null => { const own: Record<string, string[]> = ((c.lex.shellVerbs || {})[objectClass()]) || {}; const cls = VERB_ORDER.find((v) => (own[v] || []).includes(w)); return cls ? { cls, word: w } : null; };
  const exact = (w: string | undefined): boolean => !!w && (c.verbOf.has(w) || !!alias(w));
  // A sub-group names a sub-resource (a pipeline's variable, a release's asset), which never moves a ref: a skip never
  // lands on a merge or a push - `yarn run build git push` is a script's arguments.
  const publishes = (w: string): boolean => { const v = alias(w) || { cls: c.verbOf.get(w) }; return v.cls === 'merge' || v.cls === 'push'; };
  if (lead[i] && !exact(lead[i]) && !/^#?\d+$/.test(lead[i] as string) && exact(lead[i + 1]) && !publishes(lead[i + 1] as string)) i++;
  let verbWord: string | undefined = lead[i];
  let verb = verbWord ? alias(verbWord) || bestVerb(c, tokens(verbWord)) : null;
  if (!verb && nouns.length > 1 && c.verbOf.has(nouns[nouns.length - 1] as string)) { verbWord = nouns.pop(); verb = { cls: c.verbOf.get(verbWord as string) as string, word: verbWord as string }; }
  else if (!verb && nouns.length === 1 && c.verbOf.get(nouns[0] as string) === 'read' && !verbWord) { verb = { cls: 'read', word: nouns[0] as string }; }
  const classes: Nouns = {};
  for (const n of nouns) { const cls = c.nounOf.get(n); classes[cls as string] = n; }
  const object: Nouns = classes.release ? { release: classes.release } : classes.ref ? { ref: classes.ref }
    : classes.change ? { change: classes.change, review: classes.review, annotation: classes.annotation } : { pipeline: classes.pipeline };
  if (nouns.some((n) => c.nounOf.get(n) === 'pipeline') && !classes.release && !classes.ref && !classes.change) object.pipeline = classes.pipeline;
  const rest = argv.slice(lead.length);
  const flagWords = rest.filter(isFlag).map((f) => f.replace(/=.*$/, ''));
  const extra: Partial<ForgeResult> = { change: changeFromArgs(argv.slice(i + 1)), ref: flagValue(argv, ['--base', '--target-branch', '--branch', '--target']), head: flagValue(argv, ['--sha', '--match-head-commit']) };
  if (!extra.change) extra.branch = branchSelector(name, argv.slice(i + 1));
  const label = `${name} ${[...nouns, verbWord || ''].join(' ').trim()}`;
  if (!verb) {
    if (!verbWord || /^#?\d+$/.test(verbWord) || /[=/.:]/.test(verbWord) || /[A-Z]/.test(verbWord)) {
      if (classes.change && !classes.release) return result(flagWords.some((f) => c.watchFlags.has(f)) ? WATCH : READ, 'known', 'shell', `${label}: a bare change-request noun lists or shows`, extra);
      return null;
    }
    return classes.change ? result(MERGE, 'unknown', 'shell', `${label}: '${verbWord}' is no known verb for a change request`, extra) : null;
  }
  let cls = verb.cls;
  if (cls === 'read' || cls === 'watch') {
    if (cls === 'read' && flagWords.some((f) => c.watchFlags.has(f))) cls = 'watch';
  } else if (cls === 'create' || cls === 'write') {
    const flagSaysMerge = flagWords.some((f) => { const t = tokens(f); const v = bestVerb(c, [f.replace(/^-+/, ''), ...t]); return v && v.cls === 'merge'; });
    const valueSaysMerge = [...c.mergeFlags].some((f) => { const v = flagValue(argv, [f]); return v && !/\s/.test(v) && bestVerb(c, tokens(v))?.cls === 'merge'; });
    if (flagSaysMerge || valueSaysMerge) cls = 'merge';
  }
  const concept = conceptOf(cls, object, true);
  if (!concept) return null;
  // A release is read by its tag (the word after the verb, or --tag), never --target - that is the commit it tags.
  if (concept === RELEASE) extra.ref = flagValue(argv, ['--tag', '--tag-name']) || (lead[i + 1] && !/^#?\d+$/.test(lead[i + 1] as string) ? lead[i + 1] as string : null);
  if (concept === MERGE) {
    const off = (k: number) => /^(?:false|0|no|off)$/i.test((rest[k] as string).includes('=') ? (rest[k] as string).slice((rest[k] as string).indexOf('=') + 1) : String(rest[k + 1] || ''));
    if (rest.some((a, k) => isFlag(a) && armedBy(c, tokens(a.replace(/=.*$/, ''))) && !off(k))) extra.armed = true;
  }
  return result(concept, 'known', 'shell', `${label}${cls !== verb.cls ? ` (${cls} by its flags)` : ''}`, extra);
}
// The argv with a repo flag that stands before the first other flag moved to its end: 'gh pr -R o/r merge 3' reads as 'gh pr merge 3 -R o/r'.
function repoFlagLast(argv: string[]): string[] {
  const words: string[] = [], flags: string[] = [];
  let i = 0;
  for (; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === '-R' || a === '--repo') flags.push(a, ...argv.slice(++i, i + 1));
    else if (/^(?:-R.|--repo=)/.test(a)) flags.push(a);
    else if (isFlag(a)) break;
    else words.push(a);
  }
  return [...words, ...argv.slice(i), ...flags];
}
export function classifyShell(c: Compiled, raw: unknown, cwd?: string, pre?: ShellRead | null): ShellResults {
  let sw: typeof import('./shell-writes.mts');
  try { sw = require('./shell-writes.mts') as typeof import('./shell-writes.mts'); } catch { return []; }
  let read: ShellRead | null | undefined = pre;
  if (!read) { try { read = sw.gitText(String(raw || ''), cwd || process.cwd()); } catch { return []; } }
  const shellRead: ShellRead = read;
  const { command, parsed } = shellRead;
  let words: ShellWord[];
  try { words = sw.commandWords(command, parsed); } catch { return []; }
  const out: ShellResults = [];
  // Where each heredoc / here-string goes: the simple command whose redirect opens it. An interpreter reads one of its own
  // stage's, or one an earlier stage of its pipe passes on (`cat <<EOF | node`); a body any other command takes is text
  // (E-batch fn-4: `cat <<EOF > notes.md` beside a `node -e` scanned the notes as code).
  let fed: Fed[] | null = null;
  const fedTo = (cmd: ShellCmd | undefined, span: { at: number; end: number }): string[] => {
    if (!fed) {
      fed = [];
      const docs = new Map<unknown, string>();
      try { for (const h of sw.heredocsOf(command)) docs.set(h.index, command.slice(h.bodyStart, h.bodyEnd)); } catch { /* none */ }
      for (const k of (parsed && parsed.cmds) || []) for (const r of k.redirs || []) {
        if ((r.op === '<<' || r.op === '<<-') && docs.has(r.at)) fed.push({ cmd: k, at: r.at, text: docs.get(r.at) as string });
        else if (r.op === '<<<' && r.target && typeof r.target.s === 'number') fed.push({ cmd: k, at: r.at, text: command.slice(r.target.s, r.target.e) });
      }
    }
    // E-batch final review I1: one opened INSIDE the interpreter's own words (`python3 -c "$(cat <<'EOF' ... EOF)"`) is its
    // code too - the substitution's `cat` owns the redirect, the interpreter runs what it prints.
    const inside = (d: Fed) => span && typeof d.at === 'number' && d.at > span.at && d.at < span.end;
    return fed.filter((d) => d.cmd === cmd || (cmd && d.cmd.elem === cmd.elem && d.cmd.stage < cmd.stage) || inside(d)).map((d) => d.text);
  };
  const dirOf = (w: ShellWord): string => { try { return (shellRead.callDir && shellRead.callDir({ at: w.at, dirs: [] })) || cwd || process.cwd(); } catch { return cwd || process.cwd(); } };
  for (const w of words) {
    const name = baseName(w.name);
    const argv = (w.argv || []).map(String);
    const ws = w.cmd && w.cmd.words;
    const span = { at: w.at, end: ws && ws.length ? (ws[ws.length - 1] as { e: number }).e : command.length };
    let r: ForgeResult | null = null;
    const api = c.apiCommands.has(name) || name === 'gh' || name === 'glab' || name === 'tea' || name === 'az' ? apiCallOf(c, name, argv, dirOf(w)) : null;
    if (api && api.unread) r = result(MERGE, 'unknown', 'api', `${name} reads its options from ${api.unread}`);
    else if (api) r = classifyApi(c, api, 'api');
    else if (c.interpreters.has(name)) {
      const flagAt = argv.findIndex((a) => /^(?:-[A-Za-z]*[eEc]|-p|--eval|--print|-command)$/i.test(a));
      const code = [...(flagAt >= 0 && argv[flagAt + 1] ? [argv[flagAt + 1] as string] : []), ...fedTo(w.cmd, span)];
      r = code.flatMap((t) => interpreterCalls(c, t)).sort((a, b) => rankOf(b) - rankOf(a))[0] || null;
    } else if (name === 'git') {
      if (argv.length && c.nounOf.get(argv[0] as string) === 'change') r = classifyCli(c, name, argv);
    } else if (name !== 'sudo' && name !== 'env' && name !== 'xargs') r = classifyCli(c, name, argv);
    if (r) out.push({ ...r, ...span });
  }
  out.command = command;
  return out;
}
