// The named values of the eval bundle (scripts/build-eval-bundle/): what each kind of bundle says of itself, and the folders it is made of.
import path from 'node:path';

export const REPO = path.resolve(import.meta.dirname, '..', '..');
export const CORE_FLAG = '--core';
export const USAGE = `usage: build-eval-bundle.js [${CORE_FLAG}] <out>`;

/** The description marks a folder as a bundle of this script, which a later run may wipe. */
export const DESCRIPTION = {
    full: 'Eval bundle: the alfred-code core plus the full library, for claude plugin eval only.',
    core: 'Eval bundle: the alfred-code core alone with its own eval cases, for claude plugin eval only.',
} as const;
export const PLUGIN_FILE = path.join('.claude-plugin', 'plugin.json');
export const BUNDLE_FOLDERS = ['skills', 'agents', 'commands', 'evals', '.claude-plugin'];
export const ROUTER_SKILL = 'alfred-code';

/** The trees the bundled bodies name under ${CLAUDE_PLUGIN_ROOT}, and what the scripts read, at the core's own relative paths. */
export const ROOT_TREES = ['scripts', 'meta', 'stack', path.join('setup-plugin', 'references')];
/** Left out of those trees: the library cases already travel as evals/. */
export const EVALS_TREE = path.join('meta', 'evals');

/** Where each bundle's cases stand, and the file that makes a folder there a case. */
export const CASES = {
    full: { folder: path.join('meta', 'evals', 'library'), file: 'case.yaml' },
    core: { folder: path.join('setup-plugin', 'evals'), file: 'prompt.md' },
} as const;
/** The folder `claude plugin eval` writes its results to: no case. */
export const RESULTS_FOLDER = 'results';
