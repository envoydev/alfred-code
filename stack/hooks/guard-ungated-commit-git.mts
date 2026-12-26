// guard-ungated-commit-git.mts - the git reads of the commit gate: every read runs on the call's one budget (ctx.gitTimeout) and with a repository's own programs switched off
// (ctx.gitSafe). A read that fails throws; the caller says what a failure means. What the hook is for: see guard-ungated-commit-command.mts.
import fs from 'node:fs';
import { execFileSync, execSync } from 'node:child_process';
import path from 'node:path';
import type { GitRun } from './guard-ungated-commit-types.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';

// One git read, its words an argv and never a shell string; git's own stderr stays out of the hook's.
export function readGit(ctx: UngatedCommitContext, args: string[], { cwd = ctx.root, timeout = ctx.gitTimeout(), maxBuffer, input }: GitRun = {}): Buffer {
  return execFileSync(...ctx.gitSafe(args, {
    cwd, timeout, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'], ...(maxBuffer === undefined ? {} : { maxBuffer }), ...(input === undefined ? {} : { input }),
  }));
}

export const readGitText = (ctx: UngatedCommitContext, args: string[], run?: GitRun): string => readGit(ctx, args, run).toString('utf8');

// The diff and the receipt belong to the repo git runs in. When that is the project's own repo, the
// project dir stays the anchor: a subfolder cwd, or a project that is a subfolder of its repo, reads
// the receipt where the session writes it.
export const topOf = (ctx: UngatedCommitContext, dir: string) => {
  try { return fs.realpathSync.native(readGitText(ctx, ['rev-parse', '--show-toplevel'], { cwd: dir }).trim()); } catch { return null; }
};

// git's own stderr stays out of the hook's: the @{u} probes print `fatal: no upstream` on every
// first push, and the harness shows the model the hook's stderr as the denial reason.
export const git = (ctx: UngatedCommitContext, args: string) => execSync(`git -c core.fsmonitor=false ${args}`, { cwd: ctx.root, timeout: ctx.gitTimeout(), stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true }).toString().trim();

// The repository a folder is in, a linked worktree the same as its main one; '' where git cannot say.
export function repositoryOf(ctx: UngatedCommitContext, dir: string): string {
  try { return fs.realpathSync.native(path.resolve(dir, readGitText(ctx, ['rev-parse', '--git-common-dir'], { cwd: dir }).trim())); } catch { return ''; }
}

// The empty tree's id in this repository's object format (sha1 or sha256). Throws like `barBase`: the caller refuses the call as unmeasured.
export function emptyTree(ctx: UngatedCommitContext): string {
  return readGitText(ctx, ['hash-object', '-t', 'tree', '--stdin'], { input: '' }).trim();
}
