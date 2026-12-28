import path from 'node:path';
import { isInside, relPosix } from '../core/paths.mts';
import { readCapped } from '../core/text-files.mts';
import { PACKAGE_FILE } from '../core/file-names.mts';
import { CSPROJ_SUFFIX, CS_SUFFIX, EF_CORE, KIND, SERVICE_BASE, SERVICE_SCAN_KINDS, TEXT_MANIFESTS, WINDOWS_SERVICES } from './constants.mts';
import { linkedSources } from './csproj.mts';
import { dirOf, isUnder } from './folders.mts';
import type { DotnetProject, DotnetRow, StackFacts, TextFile } from './types.mts';

function textOf(root: string, files: readonly string[], wanted: (file: string) => boolean): TextFile[]
{
    const out: TextFile[] = [];
    for (const file of files.filter(wanted))
    {
        const text = readCapped(file);
        if (text !== null) out.push({ rel: relPosix(root, file), text });
    }
    return out;
}

// A `ServiceBase` inheritor in a .cs file of the project's own folder (a project nested below it owns its folder), else in a
// source the csproj links in with `<Compile Include>`. A link is read only inside the scanned root.
function inheritsServiceBase(root: string, row: DotnetRow, rows: readonly DotnetRow[], files: readonly string[], projectText: string): boolean
{
    const nested = rows.filter((other) => other.dir !== row.dir && isUnder(other.dir, row.dir)).map((other) => other.dir);
    const own = files.some((file) =>
    {
        const rel = relPosix(root, file);
        const dir = dirOf(rel);
        if (!rel.endsWith(CS_SUFFIX) || !isUnder(dir, row.dir) || nested.some((other) => isUnder(dir, other))) return false;
        const text = readCapped(file);
        return text !== null && SERVICE_BASE.test(text);
    });
    return own || linkedSources(projectText).some((link) =>
    {
        const abs = path.resolve(root, row.dir, link);
        if (!isInside(root, abs)) return false;
        const text = readCapped(abs);
        return text !== null && SERVICE_BASE.test(text);
    });
}

// One .NET project with the markers its own files carry: an EF Core reference, a WindowsServices reference or a service host.
function dotnetFacts(root: string, row: DotnetRow, rows: readonly DotnetRow[], files: readonly string[]): DotnetProject
{
    const text = readCapped(path.join(root, row.rel)) ?? '';
    const service = WINDOWS_SERVICES.test(text) || (SERVICE_SCAN_KINDS.includes(row.kind) && inheritsServiceBase(root, row, rows, files, text));
    return { rel: row.rel, dir: row.dir, kind: row.kind, efCore: EF_CORE.test(text), windowsService: service && row.kind !== KIND.test };
}

// What the detection reads of a project: the scan's own walk (it skips the tool and build folders), the .NET projects the scan
// already classified (`dotnetProjects`), and the text of the files whose content decides a stack. An unreadable file is left out.
export function readStackFacts(root: string, files: readonly string[], dotnet: readonly DotnetRow[]): StackFacts
{
    return {
        files: files.map((file) => relPosix(root, file)),
        dotnet: dotnet.filter((row) => row.rel.endsWith(CSPROJ_SUFFIX)).map((row, _at, rows) => dotnetFacts(root, row, rows, files)),
        manifests: textOf(root, files, (file) => TEXT_MANIFESTS.includes(path.basename(file))),
        packageJsons: textOf(root, files, (file) => path.basename(file) === PACKAGE_FILE),
    };
}
