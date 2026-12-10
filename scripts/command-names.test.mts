// A bare `/init`, `/configure` or `/update` in a shipped text names no single command: Claude Code's own `/init` is the
// CLAUDE.md command, `/update` lands on its `/update-config`, and `/configure` lists both alfred-code's and alfred-mods'
// command, with Enter taking whichever ranks first (measured on Claude Code 2.1.340, both plugins installed). The
// plugins keep their names, so every shipped text spells the plugin: `/alfred-code:configure`.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const SKIPPED_FOLDERS = new Set(['node_modules', '.git']);
// A file this test reads as text: the shipped skills, hooks, commands, docs and manifests.
const TEXT_FILE = /\.(?:md|mts|ts|js|mjs|cjs|json|html|txt|sh|ps1|yml|yaml)$/;
const DOCS_FOLDER = 'docs';
// One row per place a shipped text lives: the files it reads, whether it stops at the top level, and the paths it leaves out.
interface ScanRoot { entry: string, files: RegExp, topOnly?: boolean, skip?: RegExp }
const SHIPPED_ROOTS: ScanRoot[] = [
    { entry: 'stack', files: TEXT_FILE },
    { entry: 'setup-plugin', files: TEXT_FILE },
    { entry: 'README.md', files: TEXT_FILE },
    // The docs pages: Markdown anywhere, and the HTML pages at the top level (the browser inventory is the user's page).
    { entry: DOCS_FOLDER, files: /\.md$/ },
    { entry: DOCS_FOLDER, files: /\.html$/, topOnly: true },
    // The installer prints user-facing text from scripts/: its own tests and the top fixtures folder are not shipped text.
    { entry: 'scripts', files: TEXT_FILE, skip: /(?:\.test\.[^/\\]+$|^scripts[/\\]fixtures(?:[/\\]|$))/ },
];
// `/name` used as a command. Written after a word character, a colon, a slash, a dot, a dash, a tilde, a dollar sign or a
// closing bracket it is a path segment, a URL part or a namespaced name (`scripts/update`, `https://x/update`,
// `/alfred-code:update` has no slash before `update`). A dash, a word character, a slash or a dot and a letter after it make a
// longer name (`/update-config`, `/init-install`, `/update/x`, `/init.md`).
const BARE_COMMAND = /(?<![\w:/.\-~$}\])\\])\/(init|configure|update)(?![\w\-/]|\.\w)/g;

interface BareUse { line: number, use: string }
// The one line that teaches the rule by naming the bare forms: it says what a bare name reaches, it does not run one.
// A code comment of the usage analyzer is the same: it names Claude Code's own built-in `/init` as an example of a harness prompt command.
const TEACHING_LINES = [
    { file: 'README.md', includes: 'and then a bare `/init`, `/configure` or `/update` reaches only one of the two.' },
    { file: 'scripts/analyze-usage/inventory-use.mts', includes: "// `/init`, `/review` - a harness prompt command expands like a plugin command; only a stack item is graded." },
];

// A teaching row names its file with forward slashes, so a Windows path (`scripts\\x.mts`) is read with them too.
function taught(relative: string, lineText: string): boolean
{
    const name = relative.split('\\').join('/');
    return TEACHING_LINES.some((row) => row.file === name && lineText.includes(row.includes));
}

function bareUses(text: string): BareUse[]
{
    const uses: BareUse[] = [];
    text.split('\n').forEach((lineText, index) =>
    {
        for (const match of lineText.matchAll(BARE_COMMAND)) uses.push({ line: index + 1, use: match[0] });
    });
    return uses;
}

function shippedFiles(root: string, roots: ScanRoot[] = SHIPPED_ROOTS): string[]
{
    const files: string[] = [];
    for (const { entry, files: wanted, topOnly, skip } of roots)
    {
        const visit = (absolute: string, top: boolean): void =>
        {
            if (skip?.test(path.relative(root, absolute))) return;
            const stat = fs.statSync(absolute);
            if (stat.isFile())
            {
                if (wanted.test(absolute)) files.push(absolute);
                return;
            }
            if (topOnly && !top) return;
            for (const name of fs.readdirSync(absolute))
                if (!SKIPPED_FOLDERS.has(name)) visit(path.join(absolute, name), false);
        };
        const absolute = path.join(root, entry);
        if (fs.existsSync(absolute)) visit(absolute, true);
    }
    return files.filter((file) => !file.startsWith(path.join(root, DOCS_FOLDER, 'superpowers') + path.sep));
}

test('command names: a bare /init, /configure or /update is found, wherever the line puts it', () =>
{
    assert.deepEqual(bareUses('Run /configure to set it up.'), [{ line: 1, use: '/configure' }]);
    assert.deepEqual(bareUses('first line\nthen `/update`, then (/init) and /update.'), [
        { line: 2, use: '/update' }, { line: 2, use: '/init' }, { line: 2, use: '/update' },
    ]);
    assert.deepEqual(bareUses('/init'), [{ line: 1, use: '/init' }]);
});

test('command names: a namespaced name, a URL, a path segment and /update-config pass', () =>
{
    const clean = [
        'Run /alfred-code:init, then /alfred-mods:configure and /alfred-code:update.',
        'See https://example.com/update and https://example.com/docs/configure.',
        'The folder scripts/install/update and ./init and ../configure and ~/update.',
        'Claude Code has /update-config, and the walk reads references/init-install.md.',
        'A path /update/x and a file /init.md and ${HOME}/configure.',
    ];
    for (const text of clean) assert.deepEqual(bareUses(text), [], text);
});

// The scan takes its roots, so a synthetic tree shows what it reads: the installer's scripts and the HTML pages at the top of docs/.
test('command names: the scan reads scripts/ and the top-level docs/*.html, and leaves out tests, the top fixtures folder and docs/superpowers', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'command-names-'));
    try
    {
        const put = (relative: string, text: string): void => { fs.mkdirSync(path.dirname(path.join(dir, relative)), { recursive: true }); fs.writeFileSync(path.join(dir, relative), text); };
        put('scripts/install/say.mts', "console.log('Run /init to start.');\n");
        put('scripts/install/say.test.mts', "console.log('Run /init to start.');\n");
        put('scripts/fixtures/sample.mts', "console.log('Run /init to start.');\n");
        put('scripts/install/fixtures/say.mts', "console.log('Run /init to start.');\n");
        put('docs/page.html', '<p>Run /init to start.</p>\n');
        put('docs/deeper/page.html', '<p>Run /init to start.</p>\n');
        put('docs/superpowers/plan.md', 'Run /init to start.\n');
        put('docs/note.md', 'Run /alfred-code:init to start.\n');
        const files = shippedFiles(dir).map((file) => path.relative(dir, file).split(path.sep).join('/')).sort();
        assert.deepEqual(files, ['docs/note.md', 'docs/page.html', 'scripts/install/fixtures/say.mts', 'scripts/install/say.mts']);
        const found = shippedFiles(dir).flatMap((file) => bareUses(fs.readFileSync(file, 'utf8')).map(({ use }) => `${path.relative(dir, file).split(path.sep).join('/')} ${use}`)).sort();
        assert.deepEqual(found, ['docs/page.html /init', 'scripts/install/fixtures/say.mts /init', 'scripts/install/say.mts /init']);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('command names: no shipped text names a bare /init, /configure or /update', () =>
{
    const files = shippedFiles(ROOT);
    assert.ok(files.length > 100, `only ${files.length} shipped files were read`);
    const found = files.flatMap((file) =>
    {
        const relative = path.relative(ROOT, file);
        const lines = fs.readFileSync(file, 'utf8').split('\n');
        return bareUses(lines.join('\n')).filter(({ line }) => !taught(relative, lines[line - 1] ?? '')).map(({ line, use }) => `${relative}:${line} ${use}`);
    });
    assert.deepEqual(found, [], `name the plugin: /alfred-code:<name>\n${found.join('\n')}`);
});

test('command names: a teaching line matches on a Windows path as on a POSIX one', () =>
{
    const row = TEACHING_LINES[1];
    assert.ok(row, 'the usage analyzer teaching row');
    assert.ok(taught(row.file, row.includes));
    assert.ok(taught(row.file.split('/').join('\\'), row.includes));
    assert.ok(!taught(row.file.split('/').join('\\'), 'another line'));
});

test('command names: each teaching line is still in its file, so the list cannot rot', () =>
{
    for (const row of TEACHING_LINES)
        assert.ok(fs.readFileSync(path.join(ROOT, row.file), 'utf8').includes(row.includes), `${row.file} no longer holds: ${row.includes}`);
});
