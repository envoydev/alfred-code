// `workspace.js account-instructions`: D5's account key - check, apply, decline or remove - recorded in each named project's stamp.
import * as stamp from '../install/stamp-command.mts';
import { SHA256_HEX } from '../install/stamp-constants.mts';
import * as ws from '../install/workspace.mts';
import { ERROR_PREFIX, EXIT } from '../workspace-include/constants.mts';
import { Exit, arg, args, bad, has } from './arguments.mts';
import { ACCOUNT_MODES } from './constants.mts';
import { env, exists } from './effects.mts';
import type { Out } from './types.mts';
import { nativeRealPath } from '../core/disk-reads.mts';

export function accountInstructions(out: Out): void
{
    const roots = args('--root');
    const [first] = roots;
    if (first === undefined) throw bad('--root <dir> is required');
    for (const r of roots) if (!exists(r)) throw bad(`--root ${r} does not exist`);
    const real = roots.map(nativeRealPath);
    const modes = ACCOUNT_MODES.filter(has);
    if (modes.length !== 1) throw bad('account-instructions takes one of --check, --apply, --decline or --remove');
    const { configDir, accountFile } = ws.accountPaths(env);
    const stamps = real.map((root) => ({ root, file: stamp.stampFiles({ projectRoot: root }).read }));
    // markLine over each named stamp; a stamp it cannot change is named, the rest still written.
    const markAll = (key: string, value: string | null) =>
    {
        let marked = 0;
        for (const s of stamps)
        {
            if (s.file && stamp.markLine(s.file, key, value)) marked += 1;
            else if (value !== null && (!s.file || !exists(s.file))) out(`${ERROR_PREFIX}no stamp in ${s.root} - not recorded there`);
        }
        return marked;
    };
    const row = (hash: string) => `settings.json:${ws.INSTRUCTION_KEY}=${hash}`;
    if (modes[0] === '--check')
    {
        out(`instructions-both: ${ws.instructionsBothState({ projectRoot: nativeRealPath(first), env, configDir, accountFile })}`);
        return;
    }
    if (modes[0] === '--decline')
    {
        out(`instructions-both: declined - recorded in ${markAll('instructions-both', 'declined')} stamp(s)`);
        return;
    }
    if (modes[0] === '--apply')
    {
        const r = ws.applyAccountInstructions({ configDir });
        if (!r.written)
        {
            // Already set is the user's value or an earlier run's - recorded by whichever stamp wrote it, never claimed here.
            if (r.why === 'already set') { out('instructions-both: set - already in the account, not recorded as the stack\'s'); return; }
            throw new Exit(EXIT.failed, `${ERROR_PREFIX}the account key was not written - ${r.why}`);
        }
        out(`instructions-both: set - recorded in ${markAll('managed-account', row(r.hash))} stamp(s)`);
        return;
    }
    // --hash: the key's hash where no stamp records it any more (a finished uninstall prints it).
    const given = arg('--hash');
    if (given !== undefined && !SHA256_HEX.test(given)) throw bad('--hash takes the 64-character sha256 the uninstall printed');
    const held = given || stamps.map((s) => ((((s.file && stamp.readLedger(s.file)) || {}).account || {})['settings.json'] || {})[ws.INSTRUCTION_KEY]).find(Boolean);
    if (!held)
    {
        out('instructions-both: no named stamp records the account key - nothing removed');
        return;
    }
    const r = ws.removeAccountInstructions({ configDir, hash: held });
    if (!r.removed && /not valid JSON|could not be written/.test(r.why ?? '')) throw new Exit(EXIT.failed, `${ERROR_PREFIX}the account key was not removed - ${r.why}`);
    // Removed, already gone or changed since (the user's now): either way no stamp records it any more.
    markAll('managed-account', null);
    out(r.removed ? 'instructions-both: removed' : `instructions-both: not removed - ${r.why}`);
}
