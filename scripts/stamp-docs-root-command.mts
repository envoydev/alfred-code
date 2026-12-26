#!/usr/bin/env node
// Stamp the deployed alfred-docs-root.md rule with the CURRENT docs root: <data root>/docs (`.alfred`, or the folder an older
// install named until an update moves it), or a leftover ALFRED_CODE_DOCS_PATH an update has not cleared yet
// (2.8.0 retired it). Handles both the fresh copy (the
// __DOCS_ROOT__ placeholder) and a previously stamped value - so the guided commands can re-stamp
// after an env change without re-running the installer (the installers stamp fresh copies with
// their own embedded logic; this script is the between-runs re-stamp).
//
// Usage: node stamp-docs-root.js [project-root]        (default: cwd - rules/ + settings.json under <root>/.claude)
//        node stamp-docs-root.js --claude-dir <dir>    (a global install: the account dir itself, e.g. ~/.claude-work)
//        node stamp-docs-root.js [project-root] --reprobe-versioning <value-this-run-seeded>
//                                                   (re-probe the docs-versioning mode at the path the file now
//                                                    holds; refused unless the file still holds that value)
//        node stamp-docs-root.js [project-root] --seed-versioning
//                                                   (ALFRED_CODE_DOCS_VERSIONING absent -> write probeVersioning's
//                                                    answer for the docs root the file holds; present -> untouched.
//                                                    Project root only - a global install is skipped with a message.)
// Exit 0 always - a missing rule file or unreadable settings is a fail-soft no-op with a message.

import fs, { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { envOf } from '../stack/hooks/hook-prelude.mts';
import { dataRootOf } from '../stack/mcp/data-root.mts';
import { stampFile } from './install/brand.mts';
import * as copy from './install/copy.mts';
import { parseJson } from './install/json-file.mts';
import { hashItem } from './install/library.mts';
import { CLAUDE_DIR_FLAG, LIBRARY_RULES, REPROBE_FLAG, RULE_FILE, RULE_HASH, SEED_FLAG, STAMP_RE } from './stamp-docs-root/constants.mts';
import { reprobeVersioning, seedVersioning } from './stamp-docs-root/versioning.mts';

const ENTRY_FILE = fileURLToPath(new URL('./stamp-docs-root.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

// The docs root when none is handed: a leftover docs key in the folder's own settings.json (a global install's account
// dir holds it directly), else `<the data root>/docs` by the one reader, over the project the folder is in.
function resolveDocsRoot(claudeDir: string): string
{
    let env: Record<string, string | undefined> = {};
    try { env = parseJson(fs.readFileSync(path.join(claudeDir, 'settings.json'), 'utf8')).env || {}; } catch { /* no value here */ }
    return envOf(env, 'DOCS_PATH') || `${dataRootOf({ projectDir: path.dirname(claudeDir) }).root}/docs`;
}

// The installer hashes alfred-docs-root.md AFTER it substitutes the placeholder (R29) - this
// script does the SAME substitution again, later, so a re-stamp here is the same kind of rewrite
// and must re-record the same hash, or the very next library check reads the rule as drift for a
// change this script's own protocol asked for. Owns exactly one key: a sibling rule's recorded
// hash, and everything else in the stamp, is left untouched. A 1.x install's stamp keeps its old
// name until the next update writes the new one; read whichever exists, same as every other reader.
function restampLibraryHash(claudeDir: string, ruleFile: string): void
{
    const target = stampFile(claudeDir).read;
    if (!target) return;
    let text: string;
    try { text = fs.readFileSync(target, 'utf8'); } catch { return; }
    const line = LIBRARY_RULES.exec(text);
    const recorded = line?.[1];
    if (!line || recorded === undefined || !RULE_HASH.test(recorded)) return;
    const hash = hashItem(ruleFile);
    if (!hash) return;
    const updated = recorded.replace(RULE_HASH, `$1alfred-docs-root=${hash}`);
    if (updated === recorded) return;
    fs.writeFileSync(target, text.replace(line[0], `library-rules: ${updated}`));
}

// claudeDir holds rules/ + settings.json: <project>/.claude for a project install, the account dir
// (~/.claude, or CLAUDE_CONFIG_DIR) for a 1.x global one. `value` is the root a project run resolved at
// its scope; the account-dir mode reads that dir's settings.json alone.
function stampDir(claudeDir: string, value?: string): void
{
    const inStore = path.join(path.dirname(claudeDir), '.alfred', 'stack', 'rules', RULE_FILE);   // workspace stage 4c's store
    const ruleFile = fs.existsSync(inStore) ? inStore : path.join(claudeDir, 'rules', RULE_FILE);
    if (!fs.existsSync(ruleFile))
    {
        console.log(`stamp-docs-root: no ${ruleFile} - nothing to stamp`);
        return;
    }
    const docsRoot = value || resolveDocsRoot(claudeDir);
    const text = fs.readFileSync(ruleFile, 'utf8');
    if (!STAMP_RE.test(text))
    {
        console.log(`stamp-docs-root: no stamp line in ${ruleFile} - left unchanged (env value still wins at session start)`);
        return;
    }
    fs.writeFileSync(ruleFile, text.replace(STAMP_RE, `$1${docsRoot}$2`));
    console.log(`stamp-docs-root: stamped '${docsRoot}' into ${ruleFile}`);
    restampLibraryHash(claudeDir, ruleFile);
}

// `--claude-dir <dir>` stamps that account dir; else the project root's .claude is stamped, and a versioning flag reads or seeds its decision.
function main(argv: string[]): void
{
    const claudeDirAt = argv.indexOf(CLAUDE_DIR_FLAG);
    const reprobeAt = argv.indexOf(REPROBE_FLAG);
    // The word after a flag is that flag's VALUE, never the positional project root - both value-taking flags do this;
    // --seed-versioning takes none, so it never claims the next word.
    const values = new Set([claudeDirAt + 1, reprobeAt + 1].filter(k => k > 0));
    const root = path.resolve(argv.find((a, k) => !a.startsWith('--') && !values.has(k)) || '.');
    const claudeDir = claudeDirAt >= 0 ? argv[claudeDirAt + 1] : undefined;
    if (claudeDir) stampDir(path.resolve(claudeDir));
    else stampDir(path.join(root, '.claude'), copy.resolveDocsRoot(root));
    // A global install has no project repo to probe, and its docs root is not a path in one.
    const skipped = (flag: string): void => console.log(`stamp-docs-root: ${flag} needs a project root - skipped for a global install`);
    if (reprobeAt >= 0)
    {
        if (claudeDir) skipped(REPROBE_FLAG);
        else reprobeVersioning(root, argv[reprobeAt + 1]);
    }
    if (argv.includes(SEED_FLAG))
    {
        if (claudeDir) skipped(SEED_FLAG);
        else seedVersioning(root);
    }
}

if (IS_MAIN) main(process.argv.slice(2));
