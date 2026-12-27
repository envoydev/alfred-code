// The variables command's own arguments, read into one `Args`, or null for a call the usage answers.
import path from 'node:path';
import { INSTALL_SCOPES } from '../install/stamp-constants.mts';
import { VIEWS } from '../variables-env/view-constants.mts';
import { COMMANDS, PAIR_RE } from './constants.mts';
import type { Args, Command } from './types.mts';

const takesScope = (cmd: Command): boolean => cmd === 'set' || cmd === 'recommend';

// A flag that takes a value, written into `out`: false where this command has no such flag or the value is not one it takes.
function readValue(out: Args, flag: string, value: string): boolean
{
    if (flag === '--root') { out.root = path.resolve(value); return true; }
    if (flag === '--scope')
    {
        if (!takesScope(out.cmd) || !INSTALL_SCOPES.includes(value)) return false;
        out.scope = value;
        return true;
    }
    if (flag === '--from') { out.from = path.resolve(value); return true; }
    if (flag === '--catalog') { out.catalog = path.resolve(value); return true; }
    if (flag === '--migrations') { out.migrations = path.resolve(value); return true; }
    const view = VIEWS.find((name) => name === value);
    if (view === undefined) return false;
    out.view = view;
    return true;
}

// A word that stands alone: a pair, or a switch of this command.
function readWord(out: Args, word: string): boolean
{
    if (out.cmd === 'recommend' && word === '--child') { out.child = true; return true; }
    if (out.cmd === 'recommend' && word === '--experience') { out.experience = true; return true; }
    if (out.cmd !== 'set') return false;
    if (PAIR_RE.test(word)) out.pairs.push(word);
    else if (word === '--track-docs') out.trackDocs = true;
    else if (word === '--anyway') out.anyway = true;
    else if (word === '--mine') out.mine = true;
    else return false;
    return true;
}

export function parse(argv: readonly string[]): Args | null
{
    const [name, ...rest] = argv;
    const cmd = COMMANDS.find((known) => known === name);
    if (cmd === undefined) return null;
    const out: Args = { cmd, root: process.cwd(), scope: '', pairs: [], child: false, trackDocs: false, anyway: false, mine: false, from: '', experience: false, catalog: '', migrations: '', view: '' };
    const valued = ['--root', '--scope', ...(cmd === 'set' ? ['--from'] : []), ...(cmd === 'env' ? ['--catalog', '--migrations', '--for'] : [])];
    for (let i = 0; i < rest.length; i++)
    {
        const word = rest[i] ?? '';
        if (!valued.includes(word)) { if (!readWord(out, word)) return null; continue; }
        const value = rest[++i];
        if (value === undefined || value.startsWith('--') || !readValue(out, word, value)) return null;
    }
    if (cmd === 'env' && (!out.catalog || !out.migrations)) return null;
    if (out.trackDocs && out.anyway) return null;
    if (out.child && out.experience) return null;
    // A file stands alone: the words and switches of a typed set say nothing of it.
    if (out.from) return out.pairs.length || out.mine || out.trackDocs || out.anyway ? null : out;
    return cmd === 'set' && !out.pairs.length ? null : out;
}
