// The security lens a review brief carries when its diff touches a guard, a hook or the installer. It lives in
// AGENTS.md (the 'Security lens' invariant), which every session in this repo loads, so the session that briefs a
// reviewer always holds it. The block is pinned here: its opening line, its two checks, the five roots and the paste.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const OPENING = 'Security lens - this diff touches a guard, a hook or the installer.';
const ROOTS = ['stack/hooks/', 'setup-plugin/hooks/', 'scripts/install/', 'scripts/run-dir-gate/', 'scripts/layer-table/'];
const agents = fs.readFileSync(path.join(ROOT, 'AGENTS.md'), 'utf8');
const flat = (s: string): string => s.replace(/\s+/g, ' ');

// The AGENTS.md bullet that opens with '**Security lens.**', up to the next top-level bullet.
function lensBullet(): string
{
    const m = /^- \*\*Security lens\.\*\*[\s\S]*?(?=^- \*\*)/m.exec(agents);
    assert.ok(m, 'AGENTS.md holds the Security lens bullet');
    return m[0];
}

// The fenced `text` blocks inside the bullet, their indent removed.
function textBlocks(bullet: string): string[]
{
    return [...bullet.matchAll(/^[ \t]*```text\r?\n([\s\S]*?)\r?\n[ \t]*```/gm)].map((m) => (m[1] ?? '').replace(/^[ \t]+/gm, ''));
}

test('the lens fires on exactly the guard, hook, installer, run-dir gate and layer-table roots, after a diff check', () =>
{
    const bullet = flat(lensBullet());
    assert.ok(bullet.includes('git diff --name-only'), 'the bullet names the diff check');
    for (const root of ROOTS) assert.ok(bullet.includes(`\`${root}\``), `the bullet names ${root}`);
    assert.ok(!bullet.includes('`stack/skills/`'), 'a skill-only diff gets no lens');
});

test('the bullet holds one lens block with its opening line and both checks', () =>
{
    const blocks = textBlocks(lensBullet());
    assert.strictEqual(blocks.length, 1, 'one fenced text block');
    const block = blocks[0] ?? '';
    assert.strictEqual(block.split(/\r?\n/)[0], OPENING);
    for (const part of ['fail-open', 'Critical', 'file kinds', 'git ls-files', 'whatever the code\'s comment says'])
    {
        assert.ok(flat(block).toLowerCase().includes(part.toLowerCase()), `the block names '${part}'`);
    }
});

test('the bullet says to paste the block verbatim into task and whole-branch review briefs', () =>
{
    const bullet = flat(lensBullet());
    assert.match(bullet, /paste[^.]*verbatim/i);
    assert.match(bullet, /task review/i);
    assert.match(bullet, /whole-branch review/i);
});
