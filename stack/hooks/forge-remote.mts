import { spawnSync } from 'node:child_process';
import type { LsRemote, LsRemoteOptions, UnseenHeadInput } from './forge-types.mts';


// ---- the remote, read with plain git -------------------------------------------------------------------------------
// Every forge speaks git, so the remote's refs are the one transport-neutral fact: `git ls-remote`, bounded so a dead
// network or a credential prompt never hangs a hook (a timed-out PreToolUse hook fails OPEN). No prompt of any kind: no
// terminal, no askpass program (git runs GIT_ASKPASS / core.askPass / SSH_ASKPASS with terminal prompts off - an editor's
// askpass pops a dialog; measured 2026-10-23, a 401 remote asked it for a username and a password), no interactive
// credential helper (`credential.interactive=false`, git 2.46+; GCM_INTERACTIVE for Git Credential Manager); a stored
// credential still answers. ssh in batch mode with a connect timeout - appended to the user's own GIT_SSH_COMMAND, and
// left alone when core.sshCommand carries their key setup (the spawn cap still bounds it).
const LS_REMOTE_MS = 6000;
export const gitOut = (cwd: string, args: string[], ms = 5000): string | null => {
  const r = spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd, timeout: ms, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true });
  return r.status === 0 ? String(r.stdout || '').trim() : null;
};
function networkEnv(cwd: string): NodeJS.ProcessEnv {
  // An empty GIT_ASKPASS ends git's whole askpass chain: core.askPass and SSH_ASKPASS are read only when it is unset.
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_ASKPASS: '', SSH_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never', GCM_INTERACTIVE: 'never' };
  const batch = '-o BatchMode=yes -o ConnectTimeout=5';
  if (env.GIT_SSH_COMMAND) env.GIT_SSH_COMMAND = `${env.GIT_SSH_COMMAND} ${batch}`;
  else if (!gitOut(cwd, ['config', 'core.sshCommand'])) env.GIT_SSH_COMMAND = `ssh ${batch}`;
  return env;
}
// The remote the current branch pushes to: its configured remote, else `origin`, else the only one; null when none.
export function remoteOf(cwd: string): string | null {
  const branch = gitOut(cwd, ['symbolic-ref', '--short', '-q', 'HEAD']);
  const own = branch && gitOut(cwd, ['config', `branch.${branch}.remote`]);
  if (own && own !== '.') return own;
  const all = (gitOut(cwd, ['remote']) || '').split('\n').filter(Boolean);
  return all.includes('origin') ? 'origin' : all.length === 1 ? all[0] as string : null;
}
// A git line over 160 characters keeps its END, where git says what went wrong (E-batch fn-2: a long path cut the
// reason before 'does not appear to be a git repository'): the text after its last ': ', else its last 160 characters.
const tailOf = (line: string): string => {
  if (line.length <= 160) return line;
  const after = line.slice(line.lastIndexOf(': ') + 2);
  return line.includes(': ') && after.length <= 160 ? after : `...${line.slice(-157)}`;
};
// { ok, refs: Map<ref, sha>, reason } - `patterns` narrows the listing (`--heads --tags` by default; a symref answer for HEAD
// when `symref` is set).
function lsRemote(cwd: string, remote: string | null | undefined, patterns: string[] | null = null, opts: LsRemoteOptions = {}): LsRemote {
  if (!remote) return { ok: false, refs: new Map(), reason: 'no remote' };
  // A remote from config that reads as an option (`--upload-pack=...`) is never handed to git.
  if (String(remote || '').startsWith('-')) return { ok: false, refs: new Map(), head: null, reason: 'a remote that reads as an option' };
  const args = ['-c', 'credential.interactive=false', 'ls-remote', ...(opts.symref ? ['--symref'] : []), ...(patterns ? [] : ['--heads', '--tags']), remote, ...(patterns || [])];
  const r = spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd, timeout: opts.timeout || LS_REMOTE_MS, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], env: networkEnv(cwd), windowsHide: true });
  if (r.error || r.status !== 0) {
    // git's first `fatal:` / `ssh:` line names the cause; the lines after it are advice ('and the repository exists').
    const lines = String(r.stderr || (r.error && r.error.message) || `git exited ${r.status}`).split('\n').map((l) => l.trim()).filter(Boolean);
    const cause = lines.find((l) => /^(?:fatal|error|ssh):/i.test(l)) || lines[0] || `git exited ${r.status}`;
    const why = r.error && (r.error as NodeJS.ErrnoException).code === 'ETIMEDOUT' ? `no answer within ${(opts.timeout || LS_REMOTE_MS) / 1000}s`
      : tailOf(cause.replace(/^fatal:\s*/i, ''));
    return { ok: false, refs: new Map(), reason: why };
  }
  const refs = new Map<string, string>();
  let head: string | null = null;
  for (const line of String(r.stdout || '').split('\n')) {
    const sym = /^ref: (\S+)\s+HEAD$/.exec(line);
    if (sym) { head = sym[1] as string; continue; }
    const m = /^([0-9a-f]{40,64})\s+(\S+)$/.exec(line);
    if (m && !(m[2] as string).endsWith('^{}')) refs.set(m[2] as string, m[1] as string);
  }
  return { ok: true, refs, head, reason: null };
}
// The head of change request `change` on the remote, by the ref each forge publishes it under - GitHub and Gitea
// refs/pull/<n>/head, GitLab refs/merge-requests/<n>/head. Azure publishes only refs/pull/<n>/merge, a merge commit and
// not the head, so it is not read. Null when no such ref (or no answer).
function changeHead(cwd: string, remote: string | null | undefined, change: unknown): string | null {
  if (!/^\d+$/.test(String(change || ''))) return null;
  const want = [`refs/pull/${change}/head`, `refs/merge-requests/${change}/head`];
  const r = lsRemote(cwd, remote, want);
  if (!r.ok) return null;
  for (const ref of want) if (r.refs.has(ref)) return r.refs.get(ref) as string;
  return null;
}
// R015: the head of the change a numberless merge lands, read from its branch. '@' is the current branch: its own remote
// (`branch.<b>.remote`, else the checkout's), and by `branch.<b>.merge` - a `gh pr checkout` / `glab mr checkout` branch
// (refs/pull/<n>/head, refs/merge-requests/<n>/head) is change <n>; one tracking its own name, or nothing, is that name's
// tip; one tracking another branch (`origin/main`), or anything else, has no change head to read - null, today's rule. A
// named branch reads its own config the same way, else the checkout's remote. R015's review: a push remote
// (`branch.<b>.pushRemote`, else `remote.pushDefault`) is read before `branch.<b>.remote` for the tip - gh finds the
// change through it, so a stale same-named branch on origin is no false block. A detached HEAD, a name git would not take
// or no answer: null.
const branchNameOk = (n: string): boolean => /^[A-Za-z0-9._/-]{1,200}$/.test(n) && !n.includes('..') && !n.startsWith('-') && !n.startsWith('/');
function tipOf(cwd: string, remote: string | null | undefined, name: string): string | null {
  if (!remote || !branchNameOk(name)) return null;
  const ref = `refs/heads/${name}`;
  const r = lsRemote(cwd, remote, [ref]);
  return r.ok && r.refs.has(ref) ? r.refs.get(ref) as string : null;
}
function branchHead(cwd: string, branch: unknown): string | null {
  const b = branch === '@' ? gitOut(cwd, ['symbolic-ref', '--short', '-q', 'HEAD']) : String(branch || '');
  if (!b || !branchNameOk(b)) return null;
  const own = gitOut(cwd, ['config', `branch.${b}.remote`]);
  const merge = gitOut(cwd, ['config', `branch.${b}.merge`]);
  const pr = /^refs\/(?:pull|merge-requests)\/(\d+)\/head$/.exec(merge || '');
  if (pr) return own === '.' ? null : changeHead(cwd, own || remoteOf(cwd), pr[1]);
  const push = gitOut(cwd, ['config', `branch.${b}.pushRemote`]) || gitOut(cwd, ['config', 'remote.pushDefault']);
  if (push) return push === '.' ? null : tipOf(cwd, push, b);
  if (own === '.') return null;
  if (merge && merge !== `refs/heads/${b}`) return null;
  return tipOf(cwd, own || remoteOf(cwd), b);
}
// How git reads a push's words (after `push`). `certain` when every option word is one git push knows by its full name
// (`git push -h`, its `--no-` forms too; a value-taking one skips its value), no word is one the shell rewrites first
// (SHELL_EXPANDS) and none names a program to run (`--exec`, `--receive-pack` - git runs it even on a dry run or with
// nothing ahead); an unknown option or an abbreviation is uncertain. `dry` when, so read, the last of `-n` / `--dry-run` /
// `--no-dry-run` makes it a dry run. The push gate lets out ungated only a CERTAIN dry run, and a push with nothing ahead
// only when its words are certain (the fourth review, 2026-11-05: `-on` is the push option 'n', `-n --no-dry-run` pushes,
// an abbreviated `--rep` / `--pu` eats the next word, `--end-of-options -nx` names a remote; the fifth: `-n $X` with
// X=--no-dry-run pushes; the sixth: `-n --exec=<program>` runs the program).
const SHELL_EXPANDS = /[$`{}*?[\]]/;
const PUSH_FLAGS = new Set(['--verbose', '--quiet', '--all', '--branches', '--mirror', '--delete', '--tags', '--porcelain', '--force',
  '--force-with-lease', '--force-if-includes', '--thin', '--set-upstream', '--progress', '--prune', '--verify', '--follow-tags',
  '--signed', '--atomic', '--ipv4', '--ipv6']);
const PUSH_VALUED = new Set(['--repo', '--push-option', '--recurse-submodules']);
function pushRead(argv: unknown[] | null | undefined): { certain: boolean; dry: boolean } {
  const words = (argv || []).map(String);
  const unsure = { certain: false, dry: false };
  if (words.some((w) => SHELL_EXPANDS.test(w))) return unsure;
  let dry = false;
  for (let k = 0; k < words.length; k++) {
    const w = words[k] as string;
    if (w === '--' || w === '--end-of-options') break;
    if (w.startsWith('--')) {
      const name = w.split('=')[0] as string;
      if (name === '--dry-run') { dry = true; continue; }
      if (name === '--no-dry-run') { dry = false; continue; }
      if (PUSH_VALUED.has(name)) { if (!w.includes('=')) k++; continue; }
      if (PUSH_FLAGS.has(name) || (name.startsWith('--no-') && PUSH_FLAGS.has(`--${name.slice(5)}`))) continue;
      return unsure;
    }
    if (!w.startsWith('-') || w.length < 2) continue;
    for (let c = 1; c < w.length; c++) {
      if (w[c] === 'n') { dry = true; continue; }
      if (w[c] === 'o') { if (c === w.length - 1) k++; break; }
      if (!'vqdfu46'.includes(w[c] as string)) return unsure;
    }
  }
  return { certain: true, dry };
}
export const pushDryRun = (argv: unknown[] | null | undefined): boolean => { const r = pushRead(argv); return r.certain && r.dry; };
export const pushPlain = (argv: unknown[] | null | undefined): boolean => pushRead(argv).certain;
// What git itself says a push would move - its own words run as `git push --dry-run --porcelain --no-verify` (no hook, no
// prompt, the network capped as lsRemote's): true when a ref would be created, updated, forced or deleted, false when every
// line is up to date or rejected, null when git gave no answer it can read (an error, a timeout) or the words could undo
// the dry run or run something (`--no-dry-run`, `--verify`, `--recurse-submodules`, `--signed`, an uncertain word).
export function pushWouldMove(argv: unknown[] | null | undefined, cwd: string): boolean | null {
  const words = (argv || []).map(String);
  if (!pushPlain(words) || words.some((w) => /^--(no-dry-run|verify|no-no-verify|recurse-submodules|signed)(=|$)/.test(w))) return null;
  // a push option moves no ref, and a remote that takes none fails the whole dry run on it (`-o ci.skip` to a local bare
  // repository): left out of the question
  const asked: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i] as string;
    if (w === '--' || w === '--end-of-options') { asked.push(...words.slice(i)); break; }
    if (w === '--push-option') { i++; continue; }
    if (w.startsWith('--push-option=')) continue;
    if (/^-[^-]/.test(w) && w.includes('o')) {
      const o = w.indexOf('o');
      if (o === w.length - 1) i++;
      if (o > 1) asked.push(w.slice(0, o));
      continue;
    }
    asked.push(w);
  }
  const r = spawnSync('git', ['-c', 'core.fsmonitor=false', 'push', '--dry-run', '--porcelain', '--no-verify', ...asked],
    { cwd, timeout: LS_REMOTE_MS, encoding: 'utf8', env: networkEnv(cwd), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  if (r.error) return null;
  const lines = String(r.stdout || '').split('\n').filter((l) => /^[ +\-*!=]\t/.test(l));
  if (!lines.length) return r.status === 0 ? false : null;
  return lines.some((l) => /^[ +\-*]\t/.test(l));
}
// Why a merge's head is NOT covered by the review a receipt names, or null when it is (or cannot be judged - no head:
// line in a waiver, no change ref, no network: the local-HEAD rule the receipt already passed stands). Covered: the head
// is the reviewed sha or an ancestor of it.
export function unseenHead({ cwd, change, sha, branch, receiptHead }: UnseenHeadInput): string | null {
  const h = String(receiptHead || '').toLowerCase();
  if (!/^[0-9a-f]{7,64}$/.test(h)) return null;
  const target = sha && /^[0-9a-f]{7,64}$/i.test(sha) ? String(sha).toLowerCase()
    : change ? changeHead(cwd, remoteOf(cwd), change) : branch ? branchHead(cwd, branch) : null;
  if (!target) return null;
  if (target.startsWith(h) || h.startsWith(target)) return null;
  const t7 = target.slice(0, 12), h7 = h.slice(0, 12);
  if (gitOut(cwd, ['cat-file', '-e', `${target}^{commit}`]) === null)
    return `the change's head ${t7} is not in this checkout, so the review at ${h7} never saw it - fetch the change, review its head and write head: again`;
  if (spawnSync('git', ['-c', 'core.fsmonitor=false', 'merge-base', '--is-ancestor', target, h], { cwd, timeout: 5000, stdio: 'ignore', windowsHide: true }).status === 0) return null;
  return `the change's head ${t7} carries commits the review at ${h7} never saw - review the change's head and write head: again`;
}
