import fs from 'node:fs';
import path from 'node:path';
import { CSPROJ_SUFFIX, CS_SUFFIX, EF_CORE, KIND, PACKAGE_JSON, SERVICE_BASE, SERVICE_SCAN_KINDS, TEXT_MANIFESTS, WINDOWS_SERVICES } from './constants.mts';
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

// A `ServiceBase` inheritor in a .cs file under the project's folder.
function inheritsServiceBase(root: string, row: DotnetRow, files: readonly string[]): boolean
{
    const under = row.dir === '.' ? '' : `${row.dir}/`;
    return files.some((file) =>
    {
        if (!file.endsWith(CS_SUFFIX) || !posix(root, file).startsWith(under)) return false;
        const text = readText(file);
        return text !== null && SERVICE_BASE.test(text);
    });
}

// One .NET project with the markers its own files carry: an EF Core reference, a WindowsServices reference or a service host.
function dotnetFacts(root: string, row: DotnetRow, files: readonly string[]): DotnetProject
{
    const text = readText(path.join(root, row.rel)) ?? '';
    const service = WINDOWS_SERVICES.test(text) || (SERVICE_SCAN_KINDS.includes(row.kind) && inheritsServiceBase(root, row, files));
    return { rel: row.rel, dir: row.dir, kind: row.kind, efCore: EF_CORE.test(text), windowsService: service && row.kind !== KIND.test };
}

// What the detection reads of a project: the scan's own walk (it skips the tool and build folders), the .NET projects the scan
// already classified (`dotnetProjects`), and the text of the files whose content decides a stack. An unreadable file is left out.
export function readStackFacts(root: string, files: readonly string[], dotnet: readonly DotnetRow[]): StackFacts
{
    return {
        files: files.map((file) => posix(root, file)),
        dotnet: dotnet.filter((row) => row.rel.endsWith(CSPROJ_SUFFIX)).map((row) => dotnetFacts(root, row, files)),
        manifests: textOf(root, files, (file) => TEXT_MANIFESTS.includes(path.basename(file))),
        packageJsons: textOf(root, files, (file) => path.basename(file) === PACKAGE_JSON),
    };
}
