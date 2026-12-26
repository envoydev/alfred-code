#!/usr/bin/env node
// THE DATA ROOT'S GIT LINE - whether `.alfred/` (the data root) should be ignored by the repo, and the
// write on the user's answer. The root carries its own `.gitignore` (stack/mcp/data-root.mts dataIgnoreText), which
// re-includes itself and the docs folder so committed docs reach a teammate's clone - so git always lists the root
// as untracked (`?? .alfred/`). Where nothing under it is meant to be committed - the docs root sits elsewhere, or
// the docs are machine-local (ALFRED_CODE_DOCS_VERSIONING=local) - that line is noise, and the guided commands
// offer one ignore line for it (the user's report of 2026-10-06: '.alfred/ is not suggested to be added to git
// ignore or git exclude'). With `--local-child` (init's ask in a workspace child at `local` scope, which commits
// nothing it writes - the workspace spec, AC8) the root is offered whatever the docs mode, and a `.prettierignore` the
// run created is offered beside it; update and configure pass no flag, so their ask stays as it was.
// Read-only unless `--apply` names the home the user picked.
//
//   node scripts/git-hygiene.js --root <project> [--apply gitignore|exclude] [--local-child]
//
// Prints ONE line:
//   git-hygiene: offer <root>/<TAB><why>                  nothing under the root is committed or meant to be
//   git-hygiene: offer .prettierignore<TAB><why>          a second line, with --local-child only
//   git-hygiene: none (<why>)                             no repository, already ignored, or it holds committed docs
//   git-hygiene: applied <file>: /<root>/ [/.prettierignore]  the lines written (--apply), git now ignores them
//   git-hygiene: current <file>                           the line was already there
// Exit 0, or 1 on a usage error or a write that failed.
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { hygieneCommand } from './git-hygiene/command.mts';
export { OWN_COMMENT } from './git-hygiene/constants.mts';
export { applyIgnore, dataRootOffer, rewriteOwnLine, toolIgnoreOffer } from './git-hygiene/effects.mts';

const ENTRY_FILE = fileURLToPath(new URL('./git-hygiene.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

// The hook prelude puts a project's variables into process.env as it loads, so only the command's own process loads it.
async function start(): Promise<void>
{
    const { blockingStdio } = await import('../stack/hooks/hook-prelude.mts');
    blockingStdio();
    process.exitCode = hygieneCommand(process.argv.slice(2));
}

if (IS_MAIN) void start();
