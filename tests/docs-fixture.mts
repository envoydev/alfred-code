// tests/docs-fixture.mts - throwaway git repos holding architecture docs, for the docs engine and hook tests.
import { spawnSync } from 'node:child_process';
import type { SpawnSyncReturns } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { emptyAccount } from '../scripts/hook-test-env.mts';
import * as rt from '../scripts/install/runtime.mts';  // R105: every external command through the one Windows-safe spawn

export const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');

interface RepoOptions { tracked?: boolean; files?: Record<string, string>; docs?: Record<string, string>; docsPath?: string }
type EnvExtra = Record<string, string | undefined>;
export interface Repo
{
  root: string;
  git: (...args: string[]) => string;
  write: (rel: string, text: string) => void;
  cli: (args: string[], input?: string, extra?: EnvExtra) => SpawnSyncReturns<string>;
  hook: (payload: unknown, extra?: EnvExtra) => SpawnSyncReturns<string>;
  read: (rel: string) => string;
  exists: (rel: string) => boolean;
  rm: () => void;
}

export function repo({ tracked = false, files = {}, docs = {}, docsPath = '.claude/docs' }: RepoOptions = {}): Repo {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'docs-engine-')));
  const git = (...args: string[]): string => {
    // 64MB: on Windows autocrlf warns once per file on stderr, and 7,000 files (the 1MB ls-files case) passed the
    // default 1MB buffer - git was killed and the fixture threw on warnings alone.
    const r = rt.spawnCommand('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const write = (rel: string, text: string): void => {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  };
  git('init', '-q', '-b', 'develop');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 'test');
  git('config', 'commit.gpgsign', 'false');
  // The engine's own ledger is machine-local in BOTH modes: committed, it would be modified in every session and
  // `git switch` would refuse to leave the branch. Since 2.8.0 it sits in the data root's statistics/ (the hooks'
  // state beside it, in state/); the docs-root spelling stays for an older engine copy.
  write('.gitignore', `${docsPath}/docs-log.jsonl\n.alfred/statistics/\n.alfred/state/\n${tracked ? '' : `${docsPath}/\n`}`); // the pre-2.8.0 ledger first
  for (const [rel, text] of Object.entries(files)) write(rel, text);
  for (const [rel, text] of Object.entries(docs)) write(path.join(docsPath, 'architecture', rel), text);
  git('add', '-A');
  git('commit', '-qm', 'seed');
  // ALFRED_CODE_DOCS_VERSIONING is scrubbed like the legacy docs-path spelling: this runner may itself sit in a
  // session whose settings.json declares a mode, and a fixture must exercise the mode the CASE hands it. The 1.x
  // spelling too, since the engine reads it after the new one (B-M6). CLAUDE_CONFIG_DIR is an empty account, so no hook run reads
  // the machine's real one; a case's `extra` can still name its own.
  const env = (extra: EnvExtra): NodeJS.ProcessEnv => ({ ...process.env, CLAUDE_CONFIG_DIR: emptyAccount(), CLAUDE_PROJECT_DIR: root, ALFRED_CODE_DOCS_PATH: docsPath, ALFRED_CODE_DOCS_VERSIONING: '', ...extra });
  const cli = (args: string[], input?: string, extra: EnvExtra = {}): SpawnSyncReturns<string> => spawnSync(process.execPath, [path.join(HOOKS, 'docs.js'), ...args], { cwd: root, input, encoding: 'utf8', env: env(extra) });
  // A hook run that threw writes 'docs-session: <message>' to stderr and nothing to stdout, which reads as silence: it
  // throws here, so no case that expects silence passes on a crash.
  const hook = (payload: unknown, extra: EnvExtra = {}): SpawnSyncReturns<string> =>
  {
    const out = spawnSync(process.execPath, [path.join(HOOKS, 'docs-session.js')], { cwd: root, input: JSON.stringify(payload), encoding: 'utf8', env: env(extra) });
    if (/^docs-session: /m.test(out.stderr)) throw new Error(`the docs session hook threw: ${out.stderr}`);
    return out;
  };
  return {
    root, git, write, cli, hook,
    read: (rel: string): string => fs.readFileSync(path.join(root, rel), 'utf8'),
    exists: (rel: string): boolean => fs.existsSync(path.join(root, rel)),
    rm: (): void => fs.rmSync(root, { recursive: true, force: true }),
  };
}

export const section = (id: string, covers: string | undefined, body: string): string => `## ${id.replace(/-/g, ' ')}\n<!-- id: ${id} -->\n${covers ? `<!-- covers: ${covers} -->\n` : ''}${body}\n`;
