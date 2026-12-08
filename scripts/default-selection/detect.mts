import {
    ANGULAR_JSON, CAPACITOR_CONFIG, CONFIG_FILE, CSPROJ_SUFFIX, DOCKERFILE, EF_CORE, EXTENSION_CONFIG, EXTENSION_MANIFEST,
    EXTENSION_PACKAGE, FRAMEWORK_STACKS, IONIC_CONFIG, JS_SOURCE, MANIFEST_VERSION, MODEL_SNAPSHOT, OUTPUT_EXE, PACKAGE_JSON,
    SDK_WEB, SDK_WORKER, STACK, TS_CONFIGS, USE_WINFORMS, USE_WPF, WINDOWS_SERVICES, WORKFLOWS_PREFIX,
} from './constants.mts';
import type { ProjectFacts } from './types.mts';

const baseName = (rel: string): string => rel.slice(rel.lastIndexOf('/') + 1);

// One .NET project's stack, by its own content: a web, WPF, WinForms or service project, else an executable (console).
// A class library, a test project and a project that is none of those give nothing - a library is a surface of the app
// that references it, never its own stack.
function dotnetStackOf(text: string): string | null
{
    if (SDK_WEB.test(text)) return STACK.aspnet;
    if (USE_WPF.test(text)) return STACK.wpf;
    if (USE_WINFORMS.test(text)) return STACK.winforms;
    if (WINDOWS_SERVICES.test(text)) return STACK.windowsService;
    if (OUTPUT_EXE.test(text) || SDK_WORKER.test(text)) return STACK.console;
    return null;
}

function hasEntityFramework(facts: ProjectFacts): boolean
{
    if (facts.csprojs.some((project) => EF_CORE.test(project.text))) return true;
    return facts.csprojs.length > 0 && facts.files.some((rel) => MODEL_SNAPSHOT.test(rel));
}

function isBrowserExtension(facts: ProjectFacts): boolean
{
    if (facts.manifests.some((file) => baseName(file.rel) === EXTENSION_MANIFEST && MANIFEST_VERSION.test(file.text))) return true;
    if (facts.files.some((rel) => EXTENSION_CONFIG.test(baseName(rel)))) return true;
    return facts.packageJsons.some((file) => EXTENSION_PACKAGE.test(file.text));
}

function hasJavaScriptSource(facts: ProjectFacts): boolean
{
    return facts.files.some((rel) => JS_SOURCE.test(rel) && !CONFIG_FILE.test(baseName(rel)));
}

// The stacks a project's files show, by the marker list of `setup-plugin/references/stack-detection.md`. A framework stack
// claims its own surface, so the language stacks stay out beside one; `typescript` covers JavaScript too.
export function detectStacks(facts: ProjectFacts): string[]
{
    const found = new Set<string>();
    const names = new Set(facts.files.map(baseName));
    for (const project of facts.csprojs)
    {
        const stack = project.rel.endsWith(CSPROJ_SUFFIX) ? dotnetStackOf(project.text) : null;
        if (stack) found.add(stack);
    }
    if (hasEntityFramework(facts)) found.add(STACK.data);

    const ionic = names.has(IONIC_CONFIG) || [...names].some((name) => CAPACITOR_CONFIG.test(name));
    if (ionic) found.add(STACK.ionic);
    else if (names.has(ANGULAR_JSON)) found.add(STACK.angular);
    if (isBrowserExtension(facts)) found.add(STACK.extension);
    if (names.has(DOCKERFILE) || facts.files.some((rel) => rel.startsWith(WORKFLOWS_PREFIX))) found.add(STACK.devops);

    if (FRAMEWORK_STACKS.some((stack) => found.has(stack))) return [...found];
    if (TS_CONFIGS.some((name) => names.has(name))) found.add(STACK.typescript);
    else if (names.has(PACKAGE_JSON) && hasJavaScriptSource(facts)) found.add(STACK.javascript);
    return [...found];
}
