// The scan's reads and its two streams.
import fs from 'node:fs';
import path from 'node:path';
import type { CorpusFile, Registry } from './types.mts';

export const REPO = path.join(import.meta.dirname, '..', '..');

// The corpus: every rule and every skill body under a repo root, as repo-relative forward-slash paths
// (the spelling meta/shared-rules.json uses).
export function readCorpus(root: string): CorpusFile[]
{
    const files: string[] = [];
    const rulesDir = path.join(root, 'stack', 'rules');
    for (const name of fs.existsSync(rulesDir) ? fs.readdirSync(rulesDir).sort() : [])
        if (name.endsWith('.md')) files.push(`stack/rules/${name}`);
    const skillsDir = path.join(root, 'stack', 'skills');
    for (const name of fs.existsSync(skillsDir) ? fs.readdirSync(skillsDir).sort() : [])
        if (fs.existsSync(path.join(skillsDir, name, 'SKILL.md'))) files.push(`stack/skills/${name}/SKILL.md`);
    return files.map((rel) => ({ path: rel, text: fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8') }));
}

export const readRegistry = (root: string): Registry => JSON.parse(fs.readFileSync(path.join(root, 'meta', 'shared-rules.json'), 'utf8'));
export const say = (text: string): void => { process.stdout.write(text); };
export const complain = (text: string): void => { process.stderr.write(text); };
