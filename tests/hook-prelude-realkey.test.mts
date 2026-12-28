import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { realLong } from '../scripts/test-paths.mts';

const SUITE = isolateHookSuite();
const require = createRequire(import.meta.url);

interface Prelude { leavesProject: (dir: string, project: string) => boolean }

const PRELUDE_SOURCE = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'hook-prelude.mts');
const PROJECT_FOLDER = 'proj';
const SPELLED_UPPER = PROJECT_FOLDER.toUpperCase();

// hook-prelude.mts and its parts alone in a folder, so the `require('./layout.mts')` of hook-prelude-layout.mts fails and realKey takes the no-layout fallback.
function preludeWithoutLayout()
{
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-nolayout-'));
    for (const file of fs.readdirSync(path.dirname(PRELUDE_SOURCE)).filter((f) => f === 'hook-prelude.mts' || f.startsWith('hook-prelude-') || f === 'quality-args.mts')) fs.copyFileSync(path.join(path.dirname(PRELUDE_SOURCE), file), path.join(folder, file));
    return { folder, prelude: require(path.join(folder, 'hook-prelude.mts')) as Prelude };
}

const caseInsensitiveDisk = (probe: string) => fs.existsSync(path.join(probe, SPELLED_UPPER));

test('the no-layout fallback folds case as the disk does: a case-different spelling of the project is inside', (t) =>
{
    const base = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-case-')));
    const { folder, prelude } = preludeWithoutLayout();
    t.after(() =>
    {
        fs.rmSync(base, { recursive: true, force: true });
        fs.rmSync(folder, { recursive: true, force: true });
    });
    const project = path.join(base, PROJECT_FOLDER);
    const inside = path.join(project, 'sub');
    fs.mkdirSync(inside, { recursive: true });
    if (!caseInsensitiveDisk(base))
    {
        t.skip('this disk is case-sensitive: a case-different spelling names another folder, so there is nothing to fold');
        return;
    }
    assert.strictEqual(prelude.leavesProject(inside, path.join(base, SPELLED_UPPER)), false, 'the project spelled in another case still holds the folder');
    assert.strictEqual(prelude.leavesProject(inside, project), false, 'the same spelling holds it too');
});

test('the no-layout fallback still reads a folder behind a link that leaves the project as outside', (t) =>
{
    const base = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'prelude-link-')));
    const { folder, prelude } = preludeWithoutLayout();
    t.after(() =>
    {
        fs.rmSync(base, { recursive: true, force: true });
        fs.rmSync(folder, { recursive: true, force: true });
    });
    const project = path.join(base, PROJECT_FOLDER);
    const elsewhere = path.join(base, 'elsewhere');
    fs.mkdirSync(project);
    fs.mkdirSync(elsewhere);
    try { fs.symlinkSync(elsewhere, path.join(project, 'sessions'), 'junction'); }
    catch { t.skip('this host cannot create a link'); return; }
    assert.strictEqual(prelude.leavesProject(path.join(project, 'sessions'), project), true);
});
