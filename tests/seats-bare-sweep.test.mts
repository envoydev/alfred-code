// A seat is a library copy linked as `.claude/agents/<name>` since the seats left the core plugin, so its dispatch
// name is bare: `alfred-code:<seat>` is no dispatch target. Readers keep accepting the prefix (old transcripts carry
// it); no shipped text WRITES it.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const SWEPT_DIRS = ['stack', 'setup-plugin'];
const SKIPPED_FOLDERS = new Set(['node_modules', '.git']);
const TEXT_EXTENSIONS = new Set(['.md', '.js', '.mts', '.json', '.txt', '.yml', '.yaml', '.html', '.ps1', '.sh']);
// A comment line of a reader: it says which spelling the code still accepts, so it may name the prefixed form.
const READER_COMMENT_FILES = new Map([
    ['stack/hooks/preferences-session-command.mts', 'reads the stack seat an agent type names; its comments say the prefix is still accepted'],
    ['stack/hooks/preferences-session-push.mts', 'a part of preferences-session-command.mts: same reader, same comment'],
    ['stack/hooks/preferences-session-seats.mts', 'a part of preferences-session-command.mts: same reader, same comment'],
    ['stack/hooks/guard-unapproved-dispatch-command.mts', 'judges both spellings of a dispatch; its comments say so'],
    ['stack/skills/capture-awareness/scripts/awareness-inventory.mts', 'reads deny rows an earlier release wrote in the prefixed spelling'],
]);
const COMMENT_LINE = /^\s*\/\//;
// The literal placeholder a body writes when it names no seat: `alfred-code:<seat>`, `alfred-code:<name>`, `alfred-code:<stack>-verifier`.
const PLACEHOLDER = /alfred-code:(?:<(?:seat|name)>|<stack>-[a-z-]+)/;
// Each exemption names why: a record of past spellings, or a reader that must accept the prefix. A reader matches
// the prefix with a pattern and names no seat, so none is listed today; add one here with its reason, never a folder.
const EXEMPT = new Map([
    ['setup-plugin/references/update-history.md', 'records the spellings past releases used'],
]);

interface ManifestAgent { file: string }
const shippedSeats = (): string[] => (JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'stack-manifest.json'), 'utf8')) as { agents: ManifestAgent[] })
    .agents.map((row) => row.file.replace(/\.md$/, ''));

function* filesUnder(dir: string): Generator<string>
{
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }))
    {
        if (SKIPPED_FOLDERS.has(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) yield* filesUnder(full);
        else if (TEXT_EXTENSIONS.has(path.extname(entry.name))) yield full;
    }
}

test('no shipped body spells alfred-code:<seat>', () =>
{
    const seats = shippedSeats();
    assert.ok(seats.length > 40, 'the manifest lists the shipped seats');
    const spelled = new RegExp(`alfred-code:(?:${seats.join('|')})(?![\\w-])`);
    const hits: string[] = [];
    for (const dir of SWEPT_DIRS)
        for (const file of filesUnder(path.join(ROOT, dir)))
        {
            const rel = path.relative(ROOT, file).split(path.sep).join('/');
            if (EXEMPT.has(rel)) continue;
            fs.readFileSync(file, 'utf8').split('\n').forEach((line, n) =>
            {
                if (spelled.test(line)) hits.push(`${rel}:${n + 1}`);
            });
        }
    assert.deepStrictEqual(hits, [], 'a seat is named bare - the plugin carries none');
});

test('no shipped body writes the placeholder alfred-code:<seat> either', () =>
{
    const hits: string[] = [];
    for (const dir of SWEPT_DIRS)
        for (const file of filesUnder(path.join(ROOT, dir)))
        {
            const rel = path.relative(ROOT, file).split(path.sep).join('/');
            if (EXEMPT.has(rel)) continue;
            const readerComments = READER_COMMENT_FILES.has(rel);
            fs.readFileSync(file, 'utf8').split('\n').forEach((line, n) =>
            {
                if (!PLACEHOLDER.test(line)) return;
                if (readerComments && COMMENT_LINE.test(line)) return;
                hits.push(`${rel}:${n + 1}`);
            });
        }
    assert.deepStrictEqual(hits, [], 'a placeholder for a seat is bare too - the plugin carries none');
});
