// The note a seeded AGENTS.md logs: the reading floor and the files that switch it off, and the page section that lists
// the sessions which read CLAUDE.md only - never a claim that every session from some release reads AGENTS.md, which
// the memory page contradicts (a first session after an upgrade, a disabled built-in plugin).
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { seedAgentsMd } from '../scripts/install/seeds.mts';

test('seedAgentsMd: the AGENTS.md note points at the page section for the sessions that read CLAUDE.md only', (t) =>
{
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'install-seeds-note-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const sourceDir = path.join(root, 'source');
    const projectRoot = path.join(root, 'project');
    fs.mkdirSync(path.join(sourceDir, 'stack'), { recursive: true });
    fs.mkdirSync(projectRoot);
    fs.writeFileSync(path.join(sourceDir, 'stack', 'AGENTS.template.md'), '# __PROJECT_NAME__\n');
    const logs: string[] = [];
    assert.strictEqual(seedAgentsMd({ projectRoot, sourceDir, log: (line) => logs.push(line) }), true);
    const note = logs.find((line) => line.includes('reads AGENTS.md itself'));
    assert.ok(note, logs.join(' | '));
    assert.match(note, /code\.claude\.com\/docs\/en\/memory, 'When AGENTS\.md support is unavailable'/);
    assert.ok(!logs.some((line) => line.includes('every session')), logs.join(' | '));
});
