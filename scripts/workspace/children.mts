import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as ws from '../install/workspace.mts';
import { parseArgs } from '../install/args.mts';
import { BRAND } from '../install/brand.mts';
import { arg, bad, codeOf, env, has, isUsageError } from './verbs.mts';
import type { Out } from './verbs.mts';

// Each ask line plan prints, and the installer flag that answers it.
const ANSWER_FLAGS = ['--docs-root-move', '--docs-root-leave', '--instructions-file', '--instructions-at', '--add'];
const projectRel = (rel: string) => rel === '.' || (/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(rel) && rel.split('/').every((p) => p !== '.' && p !== '..'));

export const isStringList = (list: unknown): list is string[] => Array.isArray(list) && list.every((v) => typeof v === 'string');

// [flag, value, ...] checked as the installer checks it; the line that refuses it, or null.
export function answersRefused(list: unknown)
{
    if (!isStringList(list) || list.length % 2) return 'is not <flag> <value> pairs';
    for (const [i, flag] of list.entries()) if (i % 2 === 0 && !ANSWER_FLAGS.includes(flag)) return `hold ${flag} - not an answer the cascade passes`;
    // As the cascade passes them: after --installed-only, which an --add needs.
    try { parseArgs(['update', '--installed-only', ...list]); }
    catch (e) { if (isUsageError(e) && e.usage) return e.message; throw e; }
    return null;
}

export function readAnswers(file: string, { absentOk }: { absentOk: boolean }): Record<string, unknown>
{
    let text;
    try { text = fs.readFileSync(file, 'utf8'); }
    catch (e) { if (absentOk && codeOf(e) === 'ENOENT') return {}; throw bad(`the answers file ${file} could not be read`); }
    let data;
    try { data = JSON.parse(text); }
    catch { throw bad(`the answers file ${file} does not parse - left as it is`); }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw bad(`the answers file ${file} is not a { "<project>": [...] } map - left as it is`);
    return data;
}

// `--hold` is the user's 'No, only this project', kept as the top project's entry: written at the ask, so the cascade call
// after this project's own run is one line on either answer.
export const HOLD = 'hold';

export function answer(out: Out)
{
    const file = arg('--file');
    if (has('--hold'))
    {
        if (!file) throw bad('answer --hold takes --file <json>');
        const data = readAnswers(file, { absentOk: true });
        data['.'] = HOLD;
        const tmp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
        fs.renameSync(tmp, file);
        out('answer: . hold - the cascade runs nothing below');
        return;
    }
    const rel = arg('--project');
    if (!file || !rel) throw bad('answer takes --file <json> --project <rel> -- <flag> <value>...');
    if (!projectRel(rel)) throw bad(`--project ${rel} is not a path inside the top project`);
    const at = process.argv.indexOf('--');
    const given = at < 0 ? [] : process.argv.slice(at + 1);
    if (!given.length) throw bad('answer takes at least one <flag> <value> after --');
    const refusedGiven = answersRefused(given);
    if (refusedGiven) throw bad(`the answer ${refusedGiven}`);
    const data = readAnswers(file, { absentOk: true });
    const prior = data[rel];
    const merged: unknown[] = Array.isArray(prior) ? [...prior] : [];
    for (let i = 0; i < given.length; i += 2)
    {
        const [flag, value] = [given[i], given[i + 1]];
        // Each --add is its own item; any other flag holds one value, the newest.
        const held = flag === '--add' ? merged.findIndex((v, j) => j % 2 === 0 && v === flag && merged[j + 1] === value) : merged.findIndex((v, j) => j % 2 === 0 && v === flag);
        if (held < 0) merged.push(flag, value);
        else merged[held + 1] = value;
    }
    const refused = answersRefused(merged);
    if (refused) throw bad(`the answers for ${rel} would ${refused} - the file is left as it was`);
    data[rel] = merged;
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
    fs.renameSync(tmp, file);
    out(`answer: ${rel} ${merged.join(' ')}`);
}

// What a run changed: every file under .claude/ and the workspace file, by path, size and sha256 - the stamp read
// without its two run times, which every run rewrites.
export function treeHash(root: string)
{
    const rows: string[] = [];
    const add = (file: string, label: string) =>
    {
        let body;
        try { body = fs.readFileSync(file); }
        catch { return; }
        if (path.basename(file) === BRAND.stamp) body = Buffer.from(String(body).replace(/^installed(?:-ms)?:.*$/gm, ''));
        rows.push(`${label} ${body.length} ${crypto.createHash('sha256').update(body).digest('hex')}`);
    };
    const walk = (dir: string, rel: string): void =>
    {
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
        catch { return; }
        for (const e of entries.sort((a, b) => a.name.localeCompare(b.name)))
        {
            const p = path.join(dir, e.name);
            if (e.isDirectory() && !e.isSymbolicLink()) walk(p, `${rel}/${e.name}`);
            else add(p, `${rel}/${e.name}`);
        }
    };
    walk(path.join(root, '.claude'), '.claude');
    const own = ws.readWorkspace(root, { env }).file;
    if (own) add(own, path.basename(own));
    return rows.join('\n');
}

export const FAILED_LINE = /^(?:==>)?\s*\d+ step\(s\) reported a failure above/m;
// The update's own !! reasons, then why the run itself stopped, as the cascade prints them.
export function failureLines(run: { error?: Error | undefined; status: number | null }, said: string): string[]
{
    const why = said.split('\n').filter((line) => /^==>\s+!! /.test(line)).map((line) => `  ${line.replace(/^==>\s+/, '')}`);
    if (run.error) why.push(`  !! ${run.error.message}`);
    else if (run.status !== 0) why.push(`  !! the run exited ${run.status}`);
    return why;
}
