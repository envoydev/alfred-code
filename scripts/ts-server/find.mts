import path from 'node:path';
import { PACKAGE_FILE } from '../core/file-names.mts';
import { SERVER_PACKAGE, TYPESCRIPT_PACKAGE, TSSERVER_FILE, SHIM_PACKAGES, STATE } from './constants.mts';
import type { TsServerSeams } from './types.mts';

// The server's package folder from its bin: up from the file the bin resolves to, else below npm's Windows shim.
// '' when neither holds it.
function serverPackageDir(bin: string, { realpath, readName }: Pick<TsServerSeams, 'realpath' | 'readName'>): string
{
    const start = realpath(bin) || bin;
    for (let dir = path.dirname(start); ; dir = path.dirname(dir))
    {
        if (readName(path.join(dir, PACKAGE_FILE)) === SERVER_PACKAGE) return dir;
        if (path.dirname(dir) === dir) break;
    }
    const shimSide = path.join(path.dirname(start), SHIM_PACKAGES, SERVER_PACKAGE);
    return readName(path.join(shimSide, PACKAGE_FILE)) === SERVER_PACKAGE ? shimSide : '';
}

// Whether the server can start: the TypeScript it resolves from its own package holds tsserver.js. 'unknown' when the
// package cannot be found, so an unusual install is never reported broken.
export function tsServerState(bin: string, seams: TsServerSeams): string
{
    if (!bin) return STATE.unknown;
    const pkg = serverPackageDir(bin, seams);
    if (!pkg) return STATE.unknown;
    const entry = seams.resolveFrom(TYPESCRIPT_PACKAGE, pkg);
    if (!entry) return STATE.missing;
    return seams.exists(path.join(path.dirname(entry), TSSERVER_FILE)) ? STATE.ok : STATE.missing;
}
