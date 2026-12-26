// The named values of the variables command.
import { AGENTS_KEY } from '../../stack/hooks/layout-variables.mts';

export const COMMANDS = ['set', 'show', 'recommend', 'agents', 'env'] as const;
export const SCOPES = ['project', 'user', 'local'];
/** `docsIgnored`: the walk reads it as 'ask the user'. */
export const EXIT = Object.freeze({ ok: 0, refused: 1, usage: 2, docsIgnored: 3 });
export const PAIR_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;
/** The value of the docs versioning key that needs the docs tracked. */
export const GIT_VALUE = 'git';

export const USAGE = [
    'usage: node scripts/variables.js set --root <dir> [--scope project|user|local] [--track-docs | --anyway] KEY=value ...',
    `       node scripts/variables.js set --root <dir> ${AGENTS_KEY}=value --mine`,
    '       node scripts/variables.js show --root <dir>',
    '       node scripts/variables.js recommend --root <dir> [--scope project|user|local] [--child]',
    '       node scripts/variables.js agents --root <dir>',
    '       node scripts/variables.js env --root <dir> --catalog <environment.json> --migrations <migrations.json> [--for validate|configure]',
].join('\n');
