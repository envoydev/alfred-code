// What the gate works out of a text or a record: CI's Node major, the VM's shared folder and the Windows leg's paths. Pure.
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { VM_GATE_DIR, VM_ID_CHARS, VM_REPO, VM_ROOT, WIN_STAGE } from './constants.mts';
import type { Share, VmInfo } from './types.mts';

// The Node major the test workflow pins - the gate follows CI rather than repeating the number.
export function ciNodeMajor(ciYml: unknown): number | null
{
    const m = /node-version:\s*['"]?(\d+)/.exec(String(ciYml || ''));
    return m ? Number(m[1]) : null;
}

// The first enabled read-write host shared folder of a `prlctl list -i -j` record. Parallels mounts
// host share <name> in the guest at \\Mac\<name>.
export function vmShare(info: VmInfo | null | undefined, home = os.homedir()): Share | null
{
    const hsf = info && info['Host Shared Folders'];
    if (!hsf || hsf.enabled === false) return null;
    for (const [name, f] of Object.entries(hsf))
    {
        if (!f || typeof f !== 'object' || f.enabled === false || f.mode !== 'rw' || !f.path) continue;
        const hostPath = f.path.replace(/^~(?=$|\/)/, home);
        return { name, hostPath, guestPath: `\\\\Mac\\${name}` };
    }
    return null;
}

// Where the Windows leg works and what it passes through the share - pure, so a test pins every path.
// `winId` is the run's id cut to VM_ID_CHARS: a hash of it, so two runs of one commit stay apart.
export function winPaths(id: unknown, share: Share)
{
    const winId = crypto.createHash('sha1').update(String(id)).digest('hex').slice(0, VM_ID_CHARS);
    const shareParts = [VM_ROOT, VM_REPO, `gate-${winId}`];
    return {
        winId,
        work: `${VM_GATE_DIR}\\${winId}`,
        leg: `${VM_GATE_DIR}\\${winId}\\${WIN_STAGE.folder}`,
        sweep: `${VM_GATE_DIR}\\*`,
        hostDir: path.join(share.hostPath, ...shareParts),
        guestDir: `${share.guestPath}\\${shareParts.join('\\')}`,
    };
}
