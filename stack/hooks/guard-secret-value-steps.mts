// guard-secret-value-steps.mts - the lifted nested functions of main and the runs of its masker and --with-sensitive branches (Rule L of the file-splits plan, task H4).
// Each function takes the context of one main call first; the parts hold no state of their own (the command file is imported afresh per run).
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pathMod from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import vm from 'node:vm';
import { guardSecretValueState } from './guard-secret-value-state.mts';
import type { LedgerDetail, ParsedShell, Payload, ToolResponse, ValueSource, Wanted } from './guard-secret-value-types.mts';
import { ENTRY_FILE } from './guard-secret-value-base.mts';
import { WITHHELD, WITHHELD_FAILED, WITHHELD_UNSEEN, appendRow, commandNames, maskText, pathFragments, spentMs, valuesOf } from './guard-secret-value-collect.mts';
import { filesNamed, keysOf, meansUnled, onlyLists, printedWords, unledNames, wantedName } from './guard-secret-value-named.mts';
import { shellEntries, spelledCds } from './guard-secret-value-scan.mts';
import { accountDir, candidatePaths, realOf } from './guard-secret-value-paths.mts';
import { MASK_MIN, OUTPUT_MASK_MIN, dataRootRel, denyStores, secretChain, sensitiveChain, sensitiveFile } from './guard-secret-value-stores.mts';
import { KEY_FILE, SECRET_KEY_RE, STORE_VALUE_MIN, baseOf, holdsCredential, isPlaceholder, isSampleValue, unnumbered } from './guard-secret-value-words.mts';
import type { SecretValueContext } from './guard-secret-value-context.mts';
const require = createRequire(import.meta.url);

// the --with-sensitive mode of main: the command line runs with the project's values in its environment, each printed as <KEY>
export function withSensitiveRun(ctx: SecretValueContext, words: string[]): void {
  const quote = (w: string) => (process.platform === 'win32' ? (/[\s"&|<>^]/.test(w) ? `"${w.replace(/"/g, '\\"')}"` : w) : (/^[\w@%+=:,./-]+$/.test(w) ? w : `'${w.replace(/'/g, `'\\''`)}'`));
  const line = words.length === 1 ? (words[0] as string) : words.map(quote).join(' ');
  // the workspace chain's values, nearest first (release 2, AC20) - a parent's value is masked like the project's own
  const chain = sensitiveChain(process.cwd());
  const values = chain.values;
  if (!Object.keys(chain.files).length) process.stderr.write(`# with-sensitive: ${sensitiveFile()} not found - the command runs without it\n`);
  const keys = Object.keys(values);
  const masks = Object.entries(values).filter(([, v]) => v.length >= MASK_MIN).sort((a, b) => b[1].length - a[1].length);
  const chainReader = secretChain();
  const maskLine = chainReader ? chainReader.masker(values, MASK_MIN) : (s: string) => masks.reduce((acc, [k, v]) => acc.split(v).join(`<${k}>`), s);
  const sources = Object.keys(chain.files).map((rel) => ([rel, keys.filter((k) => chain.from[k] === rel)] as [string, string[]])).filter(([, ks]) => ks.length);
  if (sources.length === 1 && (sources[0] as [string, string[]])[0] === '.') process.stderr.write(`# with-sensitive: ${keys.length} value(s) from ${chain.files['.']} in the environment (${keys.join(', ')}), each shown as <KEY> in this output\n`);
  else if (sources.length) {
    const shown = (f: string) => pathMod.relative(realOf(process.cwd()), realOf(f)).split(pathMod.sep).join('/');
    process.stderr.write(`# with-sensitive: ${keys.length} value(s) in the environment (${sources.map(([rel, ks]) => `${shown(chain.files[rel] as string)}: ${ks.join(', ')}`).join('; ')}), each shown as <KEY> in this output\n`);
  }
  const child = spawn(line, { shell: true, env: { ...process.env, ...values }, stdio: ['inherit', 'pipe', 'pipe'], windowsHide: true });
  const pipe = (from: import('stream').Readable, to: NodeJS.WritableStream): () => void => {
    const decoder = new StringDecoder('utf8');
    let carry = '';
    from.on('data', (chunk) => {
      const text = carry + decoder.write(chunk);
      const cut = text.lastIndexOf('\n');
      carry = cut < 0 ? text : text.slice(cut + 1);
      if (cut >= 0) to.write(maskLine(text.slice(0, cut + 1)));
    });
    return () => { const tail = carry + decoder.end(); if (tail) to.write(maskLine(tail)); };
  };
  const flushOut = pipe(child.stdout, process.stdout);
  const flushErr = pipe(child.stderr, process.stderr);
  child.on('error', (err) => { process.stderr.write(`# with-sensitive: could not start the command - ${err.message}\n`); process.exit(1); });
  child.on('close', (code, signal) => { flushOut(); flushErr(); process.exitCode = signal ? 1 : (code ?? 0); });
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => { try { child.kill(signal as NodeJS.Signals); } catch { /* gone */ } });
}

function ledgerRow(ctx: SecretValueContext, mode: string, detail: LedgerDetail) {
  if (guardSecretValueState.unsetRepo) return;
  if (typeof guardSecretValueState.payload.permission_mode === 'string' && guardSecretValueState.payload.permission_mode) detail = { ...detail, permissionMode: guardSecretValueState.payload.permission_mode };
  appendRow(() => ({
    ts: new Date().toISOString(), hook: pathMod.basename(ENTRY_FILE), event: guardSecretValueState.payload.hook_event_name || guardSecretValueState.payload.tool_name || '',
    tool: guardSecretValueState.payload.tool_name || '', agent: guardSecretValueState.payload.agent_id || null, tool_use_id: guardSecretValueState.payload.tool_use_id || null,
    mode, reason: `${mode}: ${detail.branch || detail.kind}`, detail, ...(ctx.onCursor ? { host: 'cursor' } : {}),
  }));
}

// A word that moves the shell. Where a command holds one, the folders it reads from are part of the answer, so a failure
// to follow them goes up and the output is withheld.
const MOVES_SHELL = /(?:^|[\s;&|(){}<>`"'=!\\])(?:cd|chdir|pushd|popd|sl|set-location|push-location|pop-location)(?=$|[\s;&|()<>{}`"'])/i;
const SCRIPT_DEPTH = 3;   // how deep nested scripts are read
// a heredoc whose opener line names one of these may hand its body to a shell
const BODY_SHELL = /(?:^|[\s;&|(){}<>`"'=/\\])(?:(?:ba|z|da|k|c|tc|fi)?sh|pwsh|powershell|ssh|su|sudo|source|eval|\$\{?SHELL\}?)(?:\.exe)?(?=$|[\s;&|()<>`"'])/i;
// The search for a file no word leads to: how long it may list folders and read files, and what it leaves of the masker's time
const UNLED_LIST_MS = 1000;
const UNLED_READ_MS = 1800;
const UNLED_SPARE_MS = 1500;
const WITHHELD_UNREAD = 'The command ran. Check the files it changed before you run it again. output withheld: the search for a file this command prints ran out of time. Do not repeat the command for its output: print what you need alone, with the folder written out.';
const PARTIAL_NOTE ='# credential guard: the search for the credential files this command names stopped at its limit - a value from a file it did not read may be printed.\n';

const isDir = (d: string) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } };

// The text with each heredoc body that is data blanked, its length kept: a body a shell may run stays, and so does each
// substitution the shell expands inside an unquoted one.
function withoutData(text: string): string {
  const shell = guardSecretValueState.shellWrites;
  const docs = shell.heredocsOf(text);
  const data = docs.filter((h) => !BODY_SHELL.test(text.slice(h.lineStart, h.lineEnd)));
  if (!data.length) return text;
  const out = shell.blankHeredocs(text, data).split('');
  for (const h of data) {
    if (shell.heredocVerbatim(text, h)) continue;
    const body = text.slice(h.bodyStart, h.bodyEnd);
    for (const { from, to } of shell.heredocSubstitutions(body)) {
      for (let i = h.bodyStart + Math.max(0, from - (body[from - 1] === '`' ? 1 : 2)); i <= h.bodyStart + to && i < h.bodyEnd; i++) out[i] = text[i] as string;
    }
  }
  return out.join('');
}

// Adds to `dirs` each folder a `cd` of the command leads to, the scripts it hands a shell included, and to `wanted` the
// credential names the command holds, where a folder cannot be told. No program is started and no file is read.
function cdFolders(command: string, cwd: string, project: string, dirs: (string | null)[], wanted: Map<string, Wanted>): void {
  const shell = guardSecretValueState.shellWrites;
  const queue = [{ text: command, from: cwd, depth: 0 }];
  const lost: Set<string> = new Set(); // the texts holding a `cd` whose folder cannot be told
  for (const { text, from, depth } of queue) { // the scripts found join the list being read
    const read = withoutData(text);
    const P = shell.parseShell(read) as ParsedShell;
    const cds = spelledCds(P, from, project);
    for (const c of cds) {
      const to = shell.anchorAt(cds, c.index + 1, from);
      if (to !== null && isDir(to)) dirs.push(to);
      else lost.add(text);
    }
    // A blanked body may still run a step later, so its folders are looked in too. One found only there is never lost:
    // a body adds folders and withholds nothing.
    if (read !== text) {
      const all = spelledCds(shell.parseShell(text) as ParsedShell, from, project);
      for (const c of all) {
        const to = shell.anchorAt(all, c.index + 1, from);
        if (to !== null && isDir(to)) dirs.push(to);
      }
    }
    if (P.tooDeep) throw new Error('the command nests deeper than the reader follows');
    const run = shell.newRun({});
    const scripts = shell.carriedScripts(text, { cwd: from, files: false, run });
    if (run.budget.over() || run.unread.some((u) => u.why.startsWith('the reader failed'))) throw new Error('a script of the command stayed unread');
    if (scripts.length && depth >= SCRIPT_DEPTH) throw new Error('scripts are nested deeper than they are read');
    for (const s of scripts) queue.push({ text: s.text, from: s.cwd || from, depth: depth + 1 });
  }
  // the whole command's names, wherever they stand: a variable set before the `cd` still names the file after it
  if (!lost.size) return;
  for (const text of lost.add(command)) for (const word of commandNames(text)) { const w = wantedName(word); if (w) wanted.set(`${w.open} ${w.name}`, w); }
}

// { values: Map<value, { key, source, file }>, files: the files read, unseen: a file it names could not be looked for,
// partial: the search for a file no word leads to stopped at a limit }.
// `every` is false for the observe-only branches, where a named dotenv's PORT is no exposure.
function collectValues(ctx: SecretValueContext, p: Payload, every: boolean = true): { values: Map<string, ValueSource>, files: string[], unseen: boolean, partial: boolean, unread: boolean } {
  const values: Map<string, ValueSource> = new Map();
  const files: Set<string> = new Set();
  const cwd = typeof p.cwd === 'string' && p.cwd ? p.cwd : process.cwd();
  const project = process.env.CLAUDE_PROJECT_DIR || cwd;
  const command = String((p.tool_input || {}).command || '');
  const add = (key: string, value: string, source: string, file: string | null, all?: boolean, any: boolean = false) => {
    // an every-value read (a named dotenv or config) keeps a value whatever it looks like; a store value under a
    // credential-named key (A3) keeps 2 characters or more
    if ((value.length < (any ? STORE_VALUE_MIN : OUTPUT_MASK_MIN)) || isPlaceholder(value) || (!all && isSampleValue(key, value))) return;
    for (const v of new Set([value, JSON.stringify(value).slice(1, -1)])) if (!values.has(v)) values.set(v, { key, source, file: file ? baseOf(file) : null });
  };
  // true where the file is there to be read
  const take = (file: string, all: boolean, source: string): boolean => {
    let id;
    try { if (spentMs() > ctx.MASK_BUDGET_MS || !fs.statSync(file).isFile()) return false; id = `${realOf(file)}\n${all}`; } catch { return false; }
    if (files.has(id)) return true;
    files.add(id);
    for (const { key, value, any } of valuesOf(file, { every: all })) add(key, value, source, file, all, any);
    return true;
  };
  // 1. the files the command names, at the cwd, the project, each directory it names and each directory a cd leaves
  const dirs: (string | null)[] = [cwd, project];
  const wanted: Map<string, Wanted> = new Map();
  // a failure on a command that stays put leaves the cwd and the project, which are where it reads
  try { cdFolders(command, cwd, project, dirs, wanted); } catch (e) { if (every && MOVES_SHELL.test(command)) throw e; }
  const moved = new Set(dirs.slice(2) as string[]);
  // a word that cannot be read may name the file, so the replacement path withholds
  const pathsOf = (f: string) => { try { return candidatePaths(f); } catch (e) { if (every) throw e; return []; } };
  const named = [...new Set(pathFragments(command).flatMap(pathsOf))];
  const room = dirs.length + 14; // the folders the command names, beside every one it moves to
  for (const n of named) for (const d of [cwd, project]) { const at = pathMod.resolve(d, n); if (dirs.length < room && isDir(at)) dirs.push(at); }
  const present = (d: string | null): d is string => Boolean(d);
  const dirList = [...new Set(dirs.filter(present))];
  const read = (n: string) => (pathMod.isAbsolute(n) ? [''] : dirList).map((d) => take(pathMod.resolve(d, n), every, 'named')).includes(true);
  for (const n of named) read(n);
  // a name no word leads to: a variable or a glob in the path, a folder the program is given, a file a finder finds
  let unled = every ? unledNames(commandNames(command.replace(/\$env:\w+/gi, '$')), command, dirList, moved, read) : [];
  // the command's steps, parsed only where a search is in question
  const steps = unled.length ? shellEntries(command, cwd) : [];
  if (onlyLists(steps, command)) unled = [];
  const started = Date.now();
  const late = (limit: number) => Date.now() - started > limit || spentMs() > ctx.MASK_BUDGET_MS - UNLED_SPARE_MS;
  const walked = filesNamed(project, [...wanted.values()], unled, () => late(UNLED_LIST_MS));
  for (const file of walked.lost ?? []) take(file, every, 'named');
  let partial = walked.partial && unled.length > 0;
  let timedOut = walked.timedOut && unled.length > 0;
  const fresh: string[] = []; // what the search read that the words had not led to
  for (const file of walked.unled) {
    if (late(UNLED_READ_MS)) { partial = true; timedOut = true; break; }
    const before = files.size;
    take(file, every, 'named');
    if (files.size > before) fresh.push(file);
  }
  // Its time ended it before a file this command prints was read: that output is not passed on. Steps that could not be
  // read count as printing.
  let unread = false;
  if (timedOut) {
    const printed = keysOf((steps.length ? printedWords(steps) : [command]).flatMap(commandNames));
    unread = unled.some((u) => printed.has(u.key) && !fresh.some((file) => meansUnled(file, u)));
  }
  // 2. the well-known files, 3. the stores and the key file, 4. credential-named variables
  const base: Record<string, string> = { home: guardSecretValueState.HOME, config: accountDir(), project };
  for (const row of ctx.WELL_KNOWN) {
    let rels = [row.rel];
    if (row.rel === '.env*') { try { rels = fs.readdirSync(project).filter((n) => /^\.env/i.test(n)); } catch { rels = []; } }
    if (base[row.at]) for (const rel of rels) take(pathMod.resolve(base[row.at] as string, rel), Boolean(row.kind), row.kind ? 'store' : 'well-known');
  }
  let stores: string[] = [];
  try { stores = denyStores().map((s) => s.file); } catch { /* no chain reader */ }
  for (const f of stores.concat([project, cwd].flatMap((d) => [d, pathMod.resolve(d, dataRootRel())]).concat(guardSecretValueState.HOME, accountDir()).filter(Boolean).map((d) => pathMod.join(d, KEY_FILE)))) take(f, true, 'store');
  for (const [k, v] of Object.entries(process.env)) if (SECRET_KEY_RE.test(unnumbered(k)) && holdsCredential(k, v)) add(k, v as string, 'env', null);
  return { values, files: [...files], unseen: walked.lost === null, partial, unread };
}

// The hook has 10 s, and one Claude Code kills there leaves the output as printed. So the read and the line pass run
// under a hard time limit: it stops a loop or one regex call where it stands, and no catch inside can swallow it.
const OUT_OF_TIME = 'ERR_SCRIPT_EXECUTION_TIMEOUT';
function withinBudget<T>(ctx: SecretValueContext, run: () => T): T {
  const left = Math.floor(ctx.MASK_BUDGET_MS - spentMs());
  if (left < 1) throw Object.assign(new Error('the masker ran out of time'), { code: OUT_OF_TIME });
  return vm.runInNewContext('run()', { run }, { timeout: left }) as T;
}

// the output masker of main: the PostToolUse and PostToolUseFailure branch
export function postRun(ctx: SecretValueContext): void {
  const res = guardSecretValueState.payload.tool_response as ToolResponse;
  const shaped = Boolean(res) && typeof res === 'object' && typeof res.stdout === 'string' && typeof res.stderr === 'string';
  const uniq = (list: unknown[]) => [...new Set(list.filter(Boolean))];
  let files = 0;
  const done: () => never = () => { const ms = spentMs(); if (ms > ctx.MASK_SLOW_MS) ledgerRow(ctx, 'probe', { kind: 'mask-slow', ms, files }); process.exit(0); };
  const observe = (text: string) => {
    const got = collectValues(ctx, guardSecretValueState.payload, false);
    files = got.files.length;
    const { hits } = maskText(text, got.values);
    if (hits.length) ledgerRow(ctx, 'probe', { kind: 'exposure', keys: uniq(hits.map((h) => h.key)).slice(0, 8), count: hits.length, files: uniq(hits.map((h) => h.file)) });
    done();
  };
  if (ctx.onCursor) {
    // the second tool name is taken here alone: the shell route's names are decision 17's
    if (ctx.posted && /^(?:Bash|Shell)$/.test(guardSecretValueState.payload.tool_name as string)) observe(shaped ? `${res.stdout}\n${res.stderr}` : String(typeof res === 'string' ? res : guardSecretValueState.payload.tool_output || ''));
    done();
  }
  if (guardSecretValueState.payload.tool_name !== 'Bash') done();
  if (!ctx.posted) { if (typeof guardSecretValueState.payload.error === 'string') observe(guardSecretValueState.payload.error); done(); }
  // The web-command guard's clipboard row rides this process: a row of its own would add a node start to every Bash call. What a
  // clipboard reader printed is kept as a page, state only; PowerShell results never reach here, the known miss.
  try { withinBudget(ctx, () => (require(pathMod.join(import.meta.dirname, 'guard-web-command-command.mts')) as typeof import('./guard-web-command-command.mts')).clipboardFromMasker(guardSecretValueState.payload as never)); } catch { /* the web-command files are absent, or the time ran out: the masking below then withholds */ }
  if (res && res.isImage === true) done();
  if (!shaped) {
    const type = res === null ? 'null' : Array.isArray(res) ? 'array' : typeof res;
    ledgerRow(ctx, 'probe', { kind: 'mask-shape', type, keys: type === 'object' ? Object.keys(res).slice(0, 12) : [] });
    done();
  }
  if (!res.stdout && !res.stderr) done();
  const answer = (stdout: string, stderr: string) => process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: { ...res, stdout, stderr } } }));
  // A throw here would exit 1, and a failed PostToolUse hook leaves the result as it was - unmasked. It withholds the
  // output instead, as the time budget does (audit 2026-11-19 B6-S1); the row names the error's class, never its text.
  const withhold = (why: string = WITHHELD) => { ledgerRow(ctx, 'probe', { kind: 'mask-withheld' }); answer(why, ''); done(); };
  let masked: [ReturnType<typeof maskText>, ReturnType<typeof maskText>] | 'unseen' | 'unread' | null = null;
  let partial = false;
  try {
    masked = withinBudget(ctx, () => {
      const got = collectValues(ctx, guardSecretValueState.payload);
      files = got.files.length;
      // the values are partial past the budget, so nothing is masked from them
      if (spentMs() > ctx.MASK_BUDGET_MS) return null;
      if (got.unseen) return 'unseen';
      if (got.unread) return 'unread';
      partial = got.partial;
      return [maskText(res.stdout, got.values), maskText(res.stderr, got.values)];
    });
  } catch (e) {
    if ((e as { code?: unknown } | null)?.code === OUT_OF_TIME) withhold();
    ledgerRow(ctx, 'probe', { kind: 'mask-error', error: String((e && (e as { name?: unknown }).name) || 'Error').slice(0, 40) });
    answer(WITHHELD_FAILED, '');
    done();
  }
  if (!masked) withhold();
  if (masked === 'unseen') withhold(WITHHELD_UNSEEN);
  if (masked === 'unread') withhold(WITHHELD_UNREAD);
  const [out, err] = masked as [ReturnType<typeof maskText>, ReturnType<typeof maskText>];
  const count = out.count + err.count;
  const notes: string[] = [];
  if (count) {
    const hits = out.hits.concat(err.hits);
    ledgerRow(ctx, 'mask', { branch: 'output', count, sources: uniq(hits.map((h) => h.source).concat(count > hits.length ? ['shape'] : [])), files: uniq(hits.map((h) => h.file)), ms: spentMs() });
    notes.push(`# credential guard: ${count} credential value(s) in this output shown as <set (N chars)>. Presence of one key: node "${ENTRY_FILE}" --presence <file> KEY\n`);
  }
  if (partial) notes.push(PARTIAL_NOTE);
  // the masker answers only when it masked something, or has that line to add
  if (notes.length) answer(out.text, `${err.text}${err.text && !err.text.endsWith('\n') ? '\n' : ''}${notes.join('')}`);
  done();
}
