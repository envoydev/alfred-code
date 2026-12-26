// What each csproj of a project is: its kind, its target frameworks and the file it starts from. Pure - the texts come through
// the `FileSource` a caller hands in.
import path from 'node:path';
import { relPosix } from '../core/paths.mts';
import { BUILD_PROPS, CSPROJ_SUFFIX, KIND, ROOT_DIR } from '../scan-evidence-stacks/constants.mts';
import { sdkOf } from '../scan-evidence-stacks/csproj.mts';
import { ASPIRE_SDK, BLAZOR_SDK, DOTNET_ENTRIES, EXE_OUTPUT, REFERENCE_NAME, RUNNABLE_KINDS, TARGET_FRAMEWORKS, TEST_PACKAGE, TEST_SDK, WEB_SDK, WORKER_SDK } from './constants.mts';
import type { FileSource, ScannedProject } from './types.mts';

const isOn = (text: string, property: string): boolean => new RegExp(`<${property}>\\s*true\\s*<`, 'i').test(text);

function kindOf(text: string): string
{
    const sdk = sdkOf(text);
    const packages = [...text.matchAll(REFERENCE_NAME)].map(match => match[1] ?? '');
    if (isOn(text, 'IsTestProject') || TEST_SDK.test(sdk) || packages.some(name => TEST_PACKAGE.test(name))) return KIND.test;
    if (isOn(text, 'IsAspireHost') || ASPIRE_SDK.test(text)) return KIND.aspire;
    if (isOn(text, 'UseWPF')) return KIND.wpf;
    if (isOn(text, 'UseWindowsForms')) return KIND.winforms;
    if (WEB_SDK.test(sdk)) return KIND.web;
    if (WORKER_SDK.test(sdk)) return KIND.worker;
    if (BLAZOR_SDK.test(sdk)) return KIND.blazor;
    return EXE_OUTPUT.test(text) ? KIND.exe : KIND.library;
}

/**
 * Classifies every csproj among the walked files.
 * @param root - The scanned root, which each `rel` and `dir` starts from.
 * @param files - The walked files, as absolute paths.
 * @param source - The reader of their texts.
 * @returns One row per csproj, in file order; a project that names no framework takes the one of the `Directory.Build.props` files.
 */
export function dotnetProjects(root: string, files: readonly string[], source: FileSource): ScannedProject[]
{
    const props = files.filter(file => path.basename(file) === BUILD_PROPS).map(file => source.read(file)).filter(Boolean).join('\n');
    const inherited = TARGET_FRAMEWORKS.exec(props);
    return files.filter(file => file.endsWith(CSPROJ_SUFFIX)).map(file =>
    {
        const text = source.read(file) || '';
        const kind = kindOf(text);
        const tfms = ((TARGET_FRAMEWORKS.exec(text) || inherited)?.[1] ?? '').split(';').map(name => name.trim()).filter(Boolean);
        const runnable = kind !== KIND.test && (EXE_OUTPUT.test(text) || RUNNABLE_KINDS.includes(kind));
        const entry = runnable ? DOTNET_ENTRIES.map(name => path.join(path.dirname(file), name)).find(candidate => source.exists(candidate)) : undefined;
        return { rel: relPosix(root, file), dir: relPosix(root, path.dirname(file)) || ROOT_DIR, kind, tfms, runnable, entry: entry ? relPosix(root, entry) : null };
    });
}
