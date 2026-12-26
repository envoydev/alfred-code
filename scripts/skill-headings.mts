#!/usr/bin/env node
// Writes meta/skill-headings.json: per skill the stack ships, a hash of every SKILL.md heading (frontmatter `name` +
// `description`) it has shipped under that folder name - every state of `stack/skills/<name>/SKILL.md` and the older
// top-level `skills/<name>/SKILL.md` in git history, plus the working tree's. The installer's M3 test reads it to know
// an older stack copy from a project's own skill (scripts/install/skill-headings.mts). The headings of every skill and
// seat name no longer shipped go into one list, `gone`, with no key: the prune of a renamed or retired name reads it, and
// the old name stays out of shipped text (a heading carries its name inside the hash). Append-only: a hash already in the
// file stays, so a shallow clone never drops history it cannot see.
//
//   node scripts/skill-headings.mts [--root <repo>]      (npm run skill-headings)
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { write } from './skill-headings/effects.mts';

export { write };

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename)
{
    const flagAt = process.argv.indexOf('--root');
    const rootArg = flagAt === -1 ? path.join(import.meta.dirname, '..') : process.argv[flagAt + 1];
    if (rootArg === undefined) throw new Error('skill-headings: --root needs a path');
    const root = path.resolve(rootArg);
    const r = write(root);
    console.log(`${r.changed ? 'wrote' : 'unchanged'} ${path.relative(root, r.file)} - ${r.names} skill names, ${r.hashes} headings`);
}
