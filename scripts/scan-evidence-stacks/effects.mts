import fs from 'node:fs';
import path from 'node:path';
import { CSPROJ_SUFFIX, CS_SUFFIX, EF_CORE, KIND, PACKAGE_JSON, PARENT_DIR, ROOT_DIR, SERVICE_BASE, SERVICE_SCAN_KINDS, TEXT_MANIFESTS, WINDOWS_SERVICES } from './constants.mts';
import { linkedSources } from './csproj.mts';
import type { DotnetProject, DotnetRow, StackFacts, TextFile } from './types.mts';

const MAX_BYTES = 512 * 1024;
const posix = (root: string, file: string): string => path.relative(root, file).split(path.sep).join('/');

function readText(file: string): string | null
{
    try
    {
        if (fs.statSync(file).size > MAX_BYTES) return null;
        return fs.readFileSync(file, 'utf8');
    }
    catch { return null; }
}

function textOf(root: string, files: readonly string[], wanted: (file: string) => boolean): TextFile[]
{
    const out: TextFile[] = [];
    for (const file of files.filter(wanted))
    {
        const text = readText(file);
        if (text !== null) out.push({ rel: posix(root, file), text });
    }
    return out;
}

const isUnder = (dir: string, base: string): boolean => base === ROOT_DIR || dir === base || dir.startsWith(`${base}/`);

// A `ServiceBase` inheritor in a .cs file of the project's own folder (a project nested below it owns its folder), else in a
// source the csproj links in with `<Compile Include>`. A link is read only inside the scanned root.
function inheritsServiceBase(root: string, row: DotnetRow, rows: readonly DotnetRow[], files: readonly string[], projectText: string): boolean
{
    const nested = rows.filter((other) => other.dir !== row.dir && isUnder(other.dir, row.dir)).map((other) => other.dir);
    const own = files.some((file) =>
    {
        const rel = posix(root, file);
        const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : ROOT_DIR;
        if (!rel.endsWith(CS_SUFFIX) || !isUnder(dir, row.dir) || nested.some((other) => isUnder(dir, other))) return false;
        const text = readText(file);
        return text !== null && SERVICE_BASE.test(text);
    });
    return own || linkedSources(projectText).some((link) =>
    {
        const abs = path.resolve(root, row.dir, link);
        const inside = path.relative(root, abs);
        if (inside === PARENT_DIR || inside.startsWith(`${PARENT_DIR}${path.sep}`) || path.isAbsolute(inside)) return false;
        const text = readText(abs);
        return text !== null && SERVICE_BASE.test(text);
    });
}

// One .NET project with the markers its own files carry: an EF Core reference, a WindowsServices reference or a service host.
function dotnetFacts(root: string, row: DotnetRow, rows: readonly DotnetRow[], files: readonly string[]): DotnetProject
{
    const text = readText(path.join(root, row.rel)) ?? '';
    const service = WINDOWS_SERVICES.test(text) || (SERVICE_SCAN_KINDS.includes(row.kind) && inheritsServiceBase(root, row, rows, files, text));
    return { rel: row.rel, dir: row.dir, kind: row.kind, efCore: EF_CORE.test(text), windowsService: service && row.kind !== KIND.test };
}

// What the detection reads of a project: the scan's own walk (it skips the tool and build folders), the .NET projects the scan
// already classified (`dotnetProjects`), and the text of the files whose content decides a stack. An unreadable file is left out.
export function readStackFacts(root: string, files: readonly string[], dotnet: readonly DotnetRow[]): StackFacts
{
    return {
        files: files.map((file) => posix(root, file)),
        dotnet: dotnet.filter((row) => row.rel.endsWith(CSPROJ_SUFFIX)).map((row, _at, rows) => dotnetFacts(root, row, rows, files)),
        manifests: textOf(root, files, (file) => TEXT_MANIFESTS.includes(path.basename(file))),
        packageJsons: textOf(root, files, (file) => path.basename(file) === PACKAGE_JSON),
    };
}
