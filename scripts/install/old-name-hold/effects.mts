// THE OLD-NAME HOLD (B4), the effects: gather the project's own text files and hand them to the pure scan. Text only,
// under MAX_FILE_BYTES each, at most `maxFiles` of them and `maxBytes` in all. A file is checked and dropped at once, so only
// the paths that name the old store stay in memory. Nothing here prints a file's text.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { MAX_SCAN_FILES, MAX_FILE_BYTES, MAX_SCAN_BYTES, NUL_PROBE_BYTES, NUL, MAX_LIST_BYTES, LIST_TIMEOUT_MS, STOPPED_CODES, EXTRA_FILES, SETTINGS_DIR, SETTINGS_FILE_PATTERN } from './constants.mts';
import { RUN_BOOKS } from '../../../stack/mcp/data-root.mts';
import { oldNameReferences, isInstallerFile } from './references.mts';
import type { ReadFile, ScanOptions, ScanResult, TrackedList } from './types.mts';

// A git that answers no list - no repository, no git - leaves nothing tracked to read. One stopped by its time or size
// limit does: the files it had not named yet may hold the old name.
function trackedFiles(projectRoot: string): TrackedList
{
    const r = spawnSync('git', ['ls-files', '-z'], { cwd: projectRoot, encoding: 'utf8', maxBuffer: MAX_LIST_BYTES, timeout: LIST_TIMEOUT_MS, windowsHide: true });
    const code = (r.error as NodeJS.ErrnoException | undefined)?.code;
    if (code !== undefined && STOPPED_CODES.includes(code)) return { files: [], cut: true };
    return { files: r.status === 0 ? r.stdout.split(NUL).filter(Boolean) : [], cut: false };
}

function settingsFiles(projectRoot: string): string[]
{
    try { return fs.readdirSync(path.join(projectRoot, SETTINGS_DIR)).filter((n) => SETTINGS_FILE_PATTERN.test(n)).map((n) => `${SETTINGS_DIR}/${n}`); }
    catch { return []; }
}

// -> { text, bytes } for a text file under the size cap, else null. A binary file is told by a NUL in its first
// NUL_PROBE_BYTES, so its body is never read.
function readText(projectRoot: string, rel: string): ReadFile | null
{
    const file = path.join(projectRoot, ...rel.split('/'));
    let fd: number | undefined;
    try
    {
        const stat = fs.lstatSync(file);
        if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return null;
        fd = fs.openSync(file, 'r');
        const probe = Buffer.alloc(Math.min(stat.size, NUL_PROBE_BYTES));
        fs.readSync(fd, probe, 0, probe.length, 0);
        if (probe.includes(0)) return null;
        return { text: fs.readFileSync(fd, 'utf8'), bytes: stat.size };
    }
    catch { return null; }
    finally { if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* nothing to close */ } } }
}

// -> { files: [relative paths that name the old store], capped }. `capped` is true when more than `maxFiles` readable files were
// found, their text passed `maxBytes`, or git was stopped before its list ended: the scan stopped short, so the rename waits.
// The stack's own files (`installed`, `RUN_BOOKS`) and the data root are skipped before they are read or counted.
export function scanOldNameReferences({ projectRoot, root, maxFiles = MAX_SCAN_FILES, maxBytes = MAX_SCAN_BYTES, installed }: ScanOptions): ScanResult
{
    const own = { runBooks: RUN_BOOKS, installed };
    const present = (rel: string): boolean => fs.existsSync(path.join(projectRoot, ...rel.split('/')));
    const tracked = trackedFiles(projectRoot);
    const all = [...new Set([...EXTRA_FILES.filter(present), ...settingsFiles(projectRoot), ...tracked.files])].filter((rel) => !isInstallerFile(root, rel, own));
    // Only a file actually read - text, under the size cap - counts toward `maxFiles` and `maxBytes`; capped means one more was left unread.
    const found = new Set<string>();
    let read = 0;
    let bytes = 0;
    let capped = tracked.cut;
    for (const rel of all)
    {
        const file = readText(projectRoot, rel);
        if (file === null) continue;
        if (read === maxFiles || bytes + file.bytes > maxBytes) { capped = true; break; }
        read += 1;
        bytes += file.bytes;
        for (const hit of oldNameReferences(root, [{ path: rel, text: file.text }], own)) found.add(hit);
    }
    return { files: [...found].sort(), capped };
}
