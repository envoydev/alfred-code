// The shell route: every command word of a call, read as a forge CLI's argv, an API call or an interpreter's code.
import { createRequire } from 'node:module';
import type { Compiled, Fed, ForgeResult, Nouns, ShellCmd, ShellRead, ShellResults, ShellWord, Verb } from './forge-types.mts';
import { apiCallOf, baseName, branchSelector, changeFromArgs, classifyApi, flagValue, interpreterCalls, isFlag } from './forge-api.mts';
import { CD_WORD, FORGE_PATH, MERGE, NUMBERED_WORD,NUMBER_RE, READ, RELEASE, VERB_ORDER, WATCH } from './forge-constants.mts';
import { armedBy, bestVerb, conceptOf, rankOf, result, tokens } from './forge-vocab.mts';
const require = createRequire(import.meta.url);

// The object of a CLI call and where its verb may stand: the group words skipped, then the nouns.
function objectOf(c: Compiled, lead: string[]): { nouns: string[], next: number } {
  let next = 0;
  while (next < lead.length && c.groups.has(lead[next] as string)) next++;
  const grouped = next > 0;
  const nouns: string[] = [];
  const isNoun = (word: string): boolean => {
    const cls = c.nounOf.get(word);
    if (cls === 'ref') return grouped;
    if (cls === 'review' || cls === 'annotation') return nouns.some((n) => c.nounOf.get(n) === 'change');
    return cls === 'change' || cls === 'release' || cls === 'pipeline';
  };
  while (next < lead.length && isNoun(lead[next] as string)) nouns.push(lead[next++] as string);
  return { nouns, next };
}
// A short alias of the lexicon's `shellVerbs`, read by the class of the object it follows.
function aliasOf(c: Compiled, nouns: string[], word: string): Verb | null {
  const classes = new Set(nouns.map((n) => c.nounOf.get(n)));
  const own: Record<string, string[]> = (c.lex.shellVerbs || {})[['release', 'ref', 'change'].find((cls) => classes.has(cls)) || 'pipeline'] || {};
  const cls = VERB_ORDER.find((v) => (own[v] || []).includes(word));
  return cls ? { cls, word } : null;
}
const isVerb = (c: Compiled, nouns: string[], word: string): boolean => c.verbOf.has(word) || !!aliasOf(c, nouns, word);
// 'pull' alone with no verb and no change number behind it is the program's own verb: it downloads ('docker pull nginx', 'git pull origin main').
const downloads = (c: Compiled, nouns: string[], word: string | undefined): boolean => nouns.length === 1 && nouns[0] === 'pull' && !!word && !isVerb(c, nouns, word) && !NUMBER_RE.test(word);
// Where the verb stands: past one sub-group word, which names a sub-resource (a pipeline's variable, a release's asset)
// and so never moves a ref. A skip never lands on a merge or a push - `yarn run build git push` is a script's arguments.
function verbSlot(c: Compiled, nouns: string[], lead: string[], next: number): number {
  const word = lead[next];
  const after = lead[next + 1];
  const exact = (w: string): boolean => isVerb(c, nouns, w);
  if (!word || !after || exact(word) || NUMBER_RE.test(word) || !exact(after)) return next;
  const cls = (aliasOf(c, nouns, after) || { cls: c.verbOf.get(after) }).cls;
  return cls === 'merge' || cls === 'push' ? next : next + 1;
}
// The verb of the slot's word; with none there, the last noun where that is a verb too (`az pipelines run`, `gh pr checks`).
function readVerb(c: Compiled, nouns: string[], word: string | undefined): { verb: Verb | null, word: string | undefined, nouns: string[] } {
  const verb = word ? aliasOf(c, nouns, word) || bestVerb(c, tokens(word)) : null;
  if (verb) return { verb, word, nouns };
  const last = nouns[nouns.length - 1] as string;
  const cls = c.verbOf.get(last);
  if (cls && nouns.length > 1) return { verb: { cls, word: last }, word: last, nouns: nouns.slice(0, -1) };
  return { verb: cls === 'read' && !word ? { cls, word: last } : null, word, nouns };
}
// Whether a create or a write is a merge by its flags: a flag that says so, or a merge flag's value.
function mergesByFlags(c: Compiled, argv: string[], flagWords: string[]): boolean {
  if (flagWords.some((f) => bestVerb(c, [f.replace(/^-+/, ''), ...tokens(f)])?.cls === 'merge')) return true;
  return [...c.mergeFlags].some((f) => { const v = flagValue(argv, [f]); return !!v && !/\s/.test(v) && bestVerb(c, tokens(v))?.cls === 'merge'; });
}
// Whether a merge is armed by a flag that is not switched off (`--auto=false`, `--auto-complete no`).
function armedByFlags(c: Compiled, rest: string[]): boolean {
  const off = (k: number): boolean => { const flag = rest[k] as string; return /^(?:false|0|no|off)$/i.test(flag.includes('=') ? flag.slice(flag.indexOf('=') + 1) : String(rest[k + 1] || '')); };
  return rest.some((a, k) => isFlag(a) && armedBy(c, tokens(a.replace(/=.*$/, ''))) && !off(k));
}
// A CLI's argv read in CLI order: group words skipped, then the nouns, then the verb - `gh pr merge`, `az repos pr update`,
// `tea actions runs list`. A noun that is also a verb and ends the nouns is the verb (`az pipelines run`, `gh pr checks`).
// After a change noun a review or annotation noun is part of the object (`az repos pr reviewer add`, `glab mr note create`);
// so is a sub-group word right before a verb that publishes nothing (`az repos policy approver-count create`, `tea releases
// assets create`).
// The verb slot also reads the lexicon's `shellVerbs` - short aliases (`tea pulls m`) keyed by the object's class.
function classifyCli(c: Compiled, name: string, typed: string[]): ForgeResult | null {
  const argv = name === 'gh' || name === 'glab' ? repoFlagLast(typed) : typed;
  const flagsAt = argv.findIndex((a) => isFlag(a));
  const lead = flagsAt < 0 ? argv : argv.slice(0, flagsAt);
  const object = objectOf(c, lead);
  // A number in any later word, or a merge flag, may name a change after all.
  const later = [...lead.slice(object.next + 1), ...argv.slice(lead.length)];
  const named = (): boolean => later.some((w) => NUMBERED_WORD.test(w)) || mergesByFlags(c, argv, later.filter(isFlag).map((f) => f.replace(/=.*$/, '')));
  if (!object.nouns.length || (downloads(c, object.nouns, lead[object.next]) && !named())) return null;
  const at = verbSlot(c, object.nouns, lead, object.next);
  const { verb, word, nouns } = readVerb(c, object.nouns, lead[at]);
  const classes: Nouns = {};
  for (const n of nouns) classes[c.nounOf.get(n) as string] = n;
  const rest = argv.slice(lead.length);
  const flagWords = rest.filter(isFlag).map((f) => f.replace(/=.*$/, ''));
  const watches = flagWords.some((f) => c.watchFlags.has(f));
  const extra: Partial<ForgeResult> = { change: changeFromArgs(argv.slice(at + 1)), ref: flagValue(argv, ['--base', '--target-branch', '--branch', '--target']), head: flagValue(argv, ['--sha', '--match-head-commit']) };
  if (!extra.change) extra.branch = branchSelector(name, argv.slice(at + 1));
  const label = `${name} ${[...nouns, word || ''].join(' ').trim()}`;
  if (!verb) {
    if (!classes.change) return null;
    if (word && !NUMBER_RE.test(word) && !/[=/.:A-Z]/.test(word)) return result(MERGE, 'unknown', 'shell', `${label}: '${word}' is no known verb for a change request`, extra);
    return classes.release ? null : result(watches ? WATCH : READ, 'known', 'shell', `${label}: a bare change-request noun lists or shows`, extra);
  }
  // The first flag alone says it: the call prints its help, or takes an armed merge back.
  // A later `--help=` or `--disable-auto=` takes it back.
  const takenBack = (flag: string): boolean => rest.some((a) => a.startsWith(`${flag}=`));
  if ((rest[0] === '--help' && !takenBack('--help')) || (rest.length === 1 && rest[0] === '-h')) return null;
  let cls = verb.cls;
  if (cls === 'merge' && name === 'gh' && rest[0] === '--disable-auto' && !takenBack('--disable-auto')) cls = 'annotate';
  if (cls === 'read' && watches) cls = 'watch';
  else if ((cls === 'create' || cls === 'write') && mergesByFlags(c, argv, flagWords)) cls = 'merge';
  const { release, ref, change, review, annotation, pipeline } = classes;
  const concept = conceptOf(cls, release ? { release } : ref ? { ref } : change ? { change, review, annotation } : { pipeline }, true);
  if (!concept) return null;
  // A release is read by its tag (the word after the verb, or --tag), never --target - that is the commit it tags.
  const tag = lead[at + 1];
  if (concept === RELEASE) extra.ref = flagValue(argv, ['--tag', '--tag-name']) || (tag && !NUMBER_RE.test(tag) ? tag : null);
  if (concept === MERGE && armedByFlags(c, rest)) extra.armed = true;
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
// Where each heredoc / here-string goes: the simple command whose redirect opens it. An interpreter reads one of its own
// stage's, or one an earlier stage of its pipe passes on (`cat <<EOF | node`); a body any other command takes is text
// (E-batch fn-4: `cat <<EOF > notes.md` beside a `node -e` scanned the notes as code).
function fedTexts(sw: typeof import('./shell-writes.mts'), { command, parsed }: ShellRead): Fed[] {
  const fed: Fed[] = [];
  const docs = new Map<unknown, string>();
  try { for (const h of sw.heredocsOf(command)) docs.set(h.index, command.slice(h.bodyStart, h.bodyEnd)); } catch { /* none */ }
  for (const k of (parsed && parsed.cmds) || []) for (const r of k.redirs || []) {
    if ((r.op === '<<' || r.op === '<<-') && docs.has(r.at)) fed.push({ cmd: k, at: r.at, text: docs.get(r.at) as string });
    else if (r.op === '<<<' && r.target && typeof r.target.s === 'number') fed.push({ cmd: k, at: r.at, text: command.slice(r.target.s, r.target.e) });
  }
  return fed;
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
  let fed: Fed[] | null = null;
  const fedTo = (cmd: ShellCmd | undefined, span: { at: number; end: number }): string[] => {
    fed ??= fedTexts(sw, shellRead);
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
    // `xargs` adds URLs nobody read: not every URL of this call is known to be on this machine
    if (api && w.chain.includes('xargs')) api.others = [...api.others || [], '$'];
    // a config that is not there is a download's own only where nothing in the text writes it, moves the shell or names a forge
    const unmade = api?.unmadeFile?.split(/[\\/]/).pop();
    const isUnmade = !!unmade && !w.chain.includes('xargs') && !FORGE_PATH.test(command) && !command.slice(0, w.at).includes(unmade)
      && !words.some((x) => x.at < w.at && CD_WORD.test(baseName(x.name)));
    if (api && api.unread) r = result(MERGE, 'unknown', 'api', `${name} reads its options from ${api.unread}`, isUnmade ? { isUnmade: true } : {});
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
