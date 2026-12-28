// The pre-push hook, on and off.
import path from 'node:path';
import { HOOKS_PATH } from './constants.mts';
import { git, tryGit } from './effects.mts';
import { namesIn } from '../core/disk-reads.mts';

// core.hooksPath may name the hooks folder relatively (what --install-hook writes) or by its absolute path (a hand-set
// or older spelling); both are the gate's own hook, so install keeps it and uninstall unsets it.
function ownsHooksPath(root: string, current: string): boolean
{
    return !!current && path.resolve(root, current) === path.resolve(root, HOOKS_PATH);
}

export function installHook(root: string): void
{
    const commonDir = path.resolve(root, git(root, ['rev-parse', '--git-common-dir']));
    const current = tryGit(root, ['config', '--get', 'core.hooksPath']);
    if (current && !ownsHooksPath(root, current)) throw new Error(`core.hooksPath is already '${current}' - not replacing it; call scripts/git-hooks/pre-push from there instead`);
    const own = namesIn(path.join(commonDir, 'hooks')).filter(f => !f.endsWith('.sample'));
    git(root, ['config', 'core.hooksPath', HOOKS_PATH]);
    console.log(`alfred-gate: pre-push hook on (core.hooksPath = ${HOOKS_PATH}) - every push runs the gate first; skip one with git push --no-verify`);
    if (own.length) console.log(`  note: ${own.join(', ')} in .git/hooks no longer run`);
    if (!tryGit(root, ['config', '--get', 'gate.windowsVm'])) console.log(`  the win leg needs: git config gate.windowsVm '<Parallels VM name>'`);
}

export function uninstallHook(root: string): void
{
    if (!ownsHooksPath(root, tryGit(root, ['config', '--get', 'core.hooksPath']))) { console.log('alfred-gate: the pre-push hook is not on'); return; }
    git(root, ['config', '--unset', 'core.hooksPath']);
    console.log('alfred-gate: pre-push hook off');
}
