// The folder trees the secret-chain tests read: one stamped project per entry, each with its own record, store and
// settings file.
import fs from 'node:fs';
import path from 'node:path';
import { putWorkspace } from './workspace-fixture.mts';

// One folder of a tree: its workspace record, its store's text (or bytes) written as `storeName` (default .secrets)
// under `data` (default .alfred), and its settings.local.json text.
export interface SecretFolder
{
    record?: Parameters<typeof putWorkspace>[1];
    store?: string | Buffer;
    storeName?: string;
    data?: string;
    local?: string;
}

// Lays `spec` out in a new folder under `parent` and returns the real path of one of its folders. `prepare` runs on each
// folder after its stamp, for a test that puts more beside it.
export function secretTree(parent: string, spec: Record<string, SecretFolder>, prepare: (dir: string) => void = () => {}): (rel?: string) => string
{
    const top = fs.mkdtempSync(path.join(parent, 't-'));
    for (const [rel, o] of Object.entries(spec))
    {
        const dir = path.join(top, ...rel.split('/'));
        const data = path.join(dir, ...(o.data || '.alfred').split('/'));
        fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
        fs.writeFileSync(path.join(dir, '.claude', 'alfred-code.stamp'), 'sha: x\n');
        prepare(dir);
        fs.mkdirSync(data, { recursive: true });
        if (o.record !== undefined) putWorkspace(dir, o.record, { dataRoot: o.data || '.alfred' });
        if (o.store !== undefined) fs.writeFileSync(path.join(data, o.storeName || '.secrets'), o.store);
        if (o.local !== undefined) fs.writeFileSync(path.join(dir, '.claude', 'settings.local.json'), o.local);
    }
    return (rel = '.') => fs.realpathSync.native(path.join(top, ...rel.split('/')));
}
