// The host's Node, the VM's shared folder and the Windows leg's paths.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WIN_STAGE } from './constants.mts';
import { compareVersions, versionParts } from './versions.mts';
import type { FindNodeSeams, VmInfo, Share } from './run-types.mts';
import { VM_ID_CHARS, VM_ROOT, VM_REPO, VM_GATE_DIR } from './run-constants.mts';

// The Node major the test workflow pins - the gate follows CI rather than repeating the number.
export function ciNodeMajor(ciYml: unknown): number | null
{
    const m = /node-version:\s*['"]?(\d+)/.exec(String(ciYml || ''));
    return m ? Number(m[1]) : null;
}

export function findNode(major: number | null, { current = process.execPath, version = process.version, env = process.env, home = os.homedir(), exists = fs.existsSync, list = safeList }: FindNodeSeams = {}): { bin: string; version: string; matches: boolean }
{
    const majorOf = (v: unknown) => versionParts(v)[0];
    if (!major || majorOf(version) === major) return { bin: current, version, matches: true };
    const found: { bin: string; version: string }[] = [];
    const nvm = env.NVM_DIR || path.join(home, '.nvm');
    for (const v of list(path.join(nvm, 'versions', 'node'))) if (majorOf(v) === major) found.push({ bin: path.join(nvm, 'versions', 'node', v, 'bin', 'node'), version: v });
    for (const prefix of ['/opt/homebrew/opt', '/usr/local/opt'])
    {
        const bin = path.join(prefix, `node@${major}`, 'bin', 'node');
        if (exists(bin)) found.push({ bin, version: `v${major}` });
    }
    const usable = found.filter(f => exists(f.bin)).sort((a, b) => compareVersions(b.version, a.version));
    const [newest] = usable;
    return newest ? { ...newest, matches: true } : { bin: current, version, matches: false };
}

export function safeList(dir: string): string[]
{
    try { return fs.readdirSync(dir); }
    catch { return []; }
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
