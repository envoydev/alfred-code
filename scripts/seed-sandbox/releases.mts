// The source trees a case installs from: an older release's, and a copy of this one with a line added.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as rt from '../install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { COPIED_PARTS, FLOOR_RANGE, POSIX_ONLY, ROOT } from './constants.mts';

// A copy of this tree's `parts` under `into`, with `appended` written at the end of the copy's `file` - the instrument of
// a case that replaces a module's own function, run from the copy. Not a load hook: on Node 22.18 and 24.0 a registered
// one breaks the `require` of an `.mts`.
export function appendedCopy(into: string, file: string, appended: string, parts: readonly string[] = COPIED_PARTS): string
{
    for (const part of parts) fs.cpSync(path.join(ROOT, part), path.join(into, part), { recursive: true });
    fs.appendFileSync(path.join(into, file), appended);
    return into;
}

// A release's own tree, for an update over an older install: one `git archive` of `tag` per test file, removed at exit;
// null where the checkout has no such tag (a shallow CI clone), which `skipWithout` turns into a skip.
const EXPORTS = new Map<string, string | null>();
export function releaseExport(tag: string): string | null
{
    if (EXPORTS.has(tag)) return EXPORTS.get(tag) ?? null;
    if (!EXPORTS.size) process.on('exit', () => { for (const dir of EXPORTS.values()) if (dir) fs.rmSync(dir, { recursive: true, force: true }); });
    let dir: string | null = null;
    try
    {
        rt.execCommand('git', ['rev-parse', '-q', '--verify', `refs/tags/${tag}`], { cwd: ROOT, stdio: 'ignore' });
        dir = fs.mkdtempSync(path.join(os.tmpdir(), `alfred-export-${tag}-`));
        const tar = path.join(dir, 'export.tar');
        rt.execCommand('git', ['archive', '--format=tar', '-o', tar, tag], { cwd: ROOT, stdio: 'ignore' });
        rt.execCommand('tar', ['-xf', tar, '-C', dir], { stdio: 'ignore' });
        fs.rmSync(tar, { force: true });
    }
    catch { if (dir) fs.rmSync(dir, { recursive: true, force: true }); dir = null; }
    EXPORTS.set(tag, dir);
    return dir;
}

// An older release's installer refuses a Node under that release's OWN floor (3.28.0 asks for 26.13.1, this tree for
// 22.18), so a case that installs it is skipped there, the floor named. Read from the export; a release with no floor runs.
export function floorSkip(tag: string, dir: string, running: string = process.versions.node): string | false
{
    let text: string;
    try { text = fs.readFileSync(path.join(dir, 'scripts', 'install', 'node-floor-constants.js'), 'utf8'); }
    catch { return false; }
    const floor = FLOOR_RANGE.exec(text)?.[1];
    return floor && running.localeCompare(floor, 'en', { numeric: true }) < 0 ? `${tag} needs Node ${floor} or newer` : false;
}

// The test options of a case that needs a release: skipped on Windows, without its tag and under its floor.
export function skipWithout(tag: string): { skip: string | false }
{
    const dir = releaseExport(tag);
    return { ...POSIX_ONLY, skip: POSIX_ONLY.skip || (dir ? floorSkip(tag, dir) : `no ${tag} tag in this checkout`) };
}
