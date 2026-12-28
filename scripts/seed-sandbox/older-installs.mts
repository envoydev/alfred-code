// An installed sandbox project turned back into what an older release left.
import fs from 'node:fs';
import path from 'node:path';
import { DATA_ROOT_KEY } from '../core/file-names.mts';
import { valueHash } from '../install/stamp-command.mts';
import { STAMP_NAME, STORE_KINDS } from './constants.mts';

// An older install whose data sits under R (a custom root, retired for the fixed `.alfred`): this seed's own install
// with its folder renamed to R, the key in settings.json and the stamp's `data-root:` line and ledger row naming it -
// what a 3.10.0 run with a custom root left. The next run carries R into `.alfred`.
export function plantOlderRoot(repo: string, R = 'var/data'): string
{
    const to = path.join(repo, ...R.split('/'));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    // An older release kept its copies in `.claude`: each stored item goes back over its link, and the store goes.
    for (const kind of STORE_KINDS)
    {
        const store = path.join(repo, '.alfred', 'stack', kind);
        for (const n of fs.existsSync(store) ? fs.readdirSync(store) : [])
        {
            try { fs.unlinkSync(path.join(repo, '.claude', kind, n)); } catch { fs.mkdirSync(path.join(repo, '.claude', kind), { recursive: true }); }
            fs.renameSync(path.join(store, n), path.join(repo, '.claude', kind, n));
        }
    }
    fs.rmSync(path.join(repo, '.alfred', 'stack'), { recursive: true, force: true });
    fs.renameSync(path.join(repo, '.alfred'), to);
    const file = path.join(repo, '.claude', 'settings.json');
    const settings = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    settings.env = { ...(settings.env || {}), [DATA_ROOT_KEY]: R };
    fs.writeFileSync(file, JSON.stringify(settings, null, 2));
    const stampFile = path.join(repo, '.claude', STAMP_NAME);
    const lines = fs.readFileSync(stampFile, 'utf8').split('\n').filter((l) => !/^(data-root|links):/.test(l)).join('\n').replace(/\n*$/, '');
    fs.writeFileSync(stampFile, `${lines.replace(/settings\.json:ALFRED_CODE_DATA_PATH=[0-9a-f]{64}/, `settings.json:${DATA_ROOT_KEY}=${valueHash(R)}`)}\ndata-root: ${R}\n`);
    return to;
}

// A 3.10.0 project-scope install, from this tree's own: the stack's rows sat in settings.json and the stamp's ledger named
// that file. The local file is laid over settings.json and removed. Not for a project with member rows.
export function plantSharedInstall(repo: string): string
{
    const local = path.join(repo, '.claude', 'settings.local.json');
    const file = path.join(repo, '.claude', 'settings.json');
    const read = (f: string): Record<string, unknown> => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {});
    fs.writeFileSync(file, JSON.stringify({ ...read(file), ...read(local) }, null, 2));
    fs.rmSync(local, { force: true });
    const stampFile = path.join(repo, '.claude', STAMP_NAME);
    const text = fs.readFileSync(stampFile, 'utf8').split('\n')
        .map((l) => (/^managed-(env|deny|hooks|settings):/.test(l) ? l.split('settings.local.json:').join('settings.json:') : l)).join('\n');
    fs.writeFileSync(stampFile, text);
    return file;
}
