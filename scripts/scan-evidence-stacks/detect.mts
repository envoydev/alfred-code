import {
    ANGULAR_JSON, CAPACITOR_CONFIG, CONFIG_FILE, DOCKERFILE, DOTNET_STACKS, EXECUTABLE_KINDS, EXTENSION_CONFIG, EXTENSION_MANIFEST,
    EXTENSION_PACKAGE, FRAMEWORK_STACKS, IONIC_CONFIG, JS_SOURCE, KIND, MANIFEST_VERSION, MODEL_SNAPSHOT, PACKAGE_JSON, STACK, TS_CONFIGS,
    WORKFLOWS_PREFIX,
} from './constants.mts';
import type { DotnetProject, StackFacts, StackReport } from './types.mts';

const baseName = (rel: string): string => rel.slice(rel.lastIndexOf('/') + 1);

// One .NET project's stack, by the kind `dotnetProjects` gives it: a web, WPF, WinForms or service project, else an
// executable (console). A class library, a test project (an xunit v3 one is an Exe too) and any other project give nothing -
// a library is a surface of the app that references it, never its own stack.
function dotnetStackOf(project: DotnetProject): string | null
{
    if (project.kind === KIND.test) return null;
    if (project.kind === KIND.wpf) return STACK.wpf;
    if (project.kind === KIND.winforms) return STACK.winforms;
    if (project.kind === KIND.web) return STACK.aspnet;
    if (project.windowsService) return STACK.windowsService;
    return EXECUTABLE_KINDS.includes(project.kind) ? STACK.console : null;
}

function hasEntityFramework(facts: StackFacts): boolean
{
    if (facts.dotnet.some((project) => project.efCore)) return true;
    return facts.dotnet.length > 0 && facts.files.some((rel) => MODEL_SNAPSHOT.test(rel));
}

function isBrowserExtension(facts: StackFacts): boolean
{
    if (facts.manifests.some((file) => baseName(file.rel) === EXTENSION_MANIFEST && MANIFEST_VERSION.test(file.text))) return true;
    if (facts.files.some((rel) => EXTENSION_CONFIG.test(baseName(rel)))) return true;
    return facts.packageJsons.some((file) => EXTENSION_PACKAGE.test(file.text));
}

function hasJavaScriptSource(facts: StackFacts): boolean
{
    return facts.files.some((rel) => JS_SOURCE.test(rel) && !CONFIG_FILE.test(baseName(rel)));
}

// Every .NET project is a class library (test projects aside): the repo says no surface, so the user is asked.
function onlyLibraries(facts: StackFacts): boolean
{
    const own = facts.dotnet.filter((project) => project.kind !== KIND.test);
    return own.length > 0 && own.every((project) => project.kind === KIND.library && !project.windowsService);
}

// The stacks a project's files show. A framework stack claims its own surface, so the language stacks stay out beside one;
// `typescript` covers JavaScript too.
export function detectStacks(facts: StackFacts): StackReport
{
    const found = new Set<string>();
    const names = new Set(facts.files.map(baseName));
    for (const project of facts.dotnet)
    {
        const stack = dotnetStackOf(project);
        if (stack) found.add(stack);
    }
    const dotnetLibrariesOnly = onlyLibraries(facts);
    if (hasEntityFramework(facts)) found.add(STACK.data);

    const ionic = names.has(IONIC_CONFIG) || [...names].some((name) => CAPACITOR_CONFIG.test(name));
    if (ionic) found.add(STACK.ionic);
    else if (names.has(ANGULAR_JSON)) found.add(STACK.angular);
    if (isBrowserExtension(facts)) found.add(STACK.extension);
    if (names.has(DOCKERFILE) || facts.files.some((rel) => rel.startsWith(WORKFLOWS_PREFIX))) found.add(STACK.devops);

    if (!FRAMEWORK_STACKS.some((stack) => found.has(stack)))
    {
        if (TS_CONFIGS.some((name) => names.has(name))) found.add(STACK.typescript);
        else if (names.has(PACKAGE_JSON) && hasJavaScriptSource(facts)) found.add(STACK.javascript);
    }
    return { stacks: [...found], dotnetLibrariesOnly };
}

// The reports of several scanned roots (a project and its included children) as one: the stacks of each in order, once.
export function mergeReports(reports: readonly StackReport[]): StackReport
{
    const stacks = [...new Set(reports.flatMap((report) => report.stacks))];
    const dotnetLibrariesOnly = reports.some((report) => report.dotnetLibrariesOnly) && !stacks.some((stack) => DOTNET_STACKS.includes(stack));
    return { stacks, dotnetLibrariesOnly };
}
