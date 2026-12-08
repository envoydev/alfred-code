// The default selection: the stack keys of `meta/recommendations.json`, and what each one's marker file looks like.
// The marker list's one home for people is `setup-plugin/references/stack-detection.md`; these are its rules in code.

export const STACK = {
    aspnet: 'aspnet',
    wpf: 'wpf',
    winforms: 'winforms',
    windowsService: 'windows-service',
    console: 'console',
    data: 'data',
    angular: 'web-angular',
    ionic: 'ionic-angular',
    extension: 'browser-extension',
    devops: 'devops',
    typescript: 'typescript',
    javascript: 'javascript',
} as const;

// A framework stack carries the language rules itself, so the language seeds are left out beside it.
export const FRAMEWORK_STACKS: readonly string[] = [STACK.angular, STACK.ionic, STACK.extension];

export const CSPROJ_SUFFIX = '.csproj';
export const SDK_WEB = /<Project\b[^>]*\bSdk="Microsoft\.NET\.Sdk\.Web"/i;
export const SDK_WORKER = /<Project\b[^>]*\bSdk="Microsoft\.NET\.Sdk\.Worker"/i;
export const OUTPUT_EXE = /<OutputType>\s*Exe\s*<\/OutputType>/i;
export const USE_WPF = /<UseWPF>\s*true\s*<\/UseWPF>/i;
export const USE_WINFORMS = /<UseWindowsForms>\s*true\s*<\/UseWindowsForms>/i;
export const WINDOWS_SERVICES = /Microsoft\.Extensions\.Hosting\.WindowsServices/i;
export const EF_CORE = /Microsoft\.EntityFrameworkCore\./i;
export const MODEL_SNAPSHOT = /(^|\/)Migrations\/[^/]*ModelSnapshot\.cs$/;

export const ANGULAR_JSON = 'angular.json';
export const IONIC_CONFIG = 'ionic.config.json';
export const CAPACITOR_CONFIG = /^capacitor\.config\./;
export const EXTENSION_MANIFEST = 'manifest.json';
export const MANIFEST_VERSION = /"manifest_version"\s*:/;
export const EXTENSION_CONFIG = /^wxt\.config\./;
export const EXTENSION_PACKAGE = /"(wxt|@crxjs\/vite-plugin)"\s*:/;
export const DOCKERFILE = 'Dockerfile';
export const WORKFLOWS_PREFIX = '.github/workflows/';
export const TS_CONFIGS: readonly string[] = ['tsconfig.json', 'jsconfig.json'];
export const PACKAGE_JSON = 'package.json';
export const JS_SOURCE = /\.(js|mjs|cjs|jsx)$/;
export const CONFIG_FILE = /\.config\.[^/]*$/;

// The files whose text the detection reads, by basename.
export const TEXT_MANIFESTS: readonly string[] = [EXTENSION_MANIFEST];

export const RECS_FILE = 'recommendations.json';
export const GRAPH_FILE = 'stack-graph.json';
export const ALWAYS_KEY = 'always';
export const PICK_LAYERS = ['skills', 'agents', 'rules', 'hooks', 'plugins', 'mcps'] as const;
export const LINE_OF_LAYER: Record<(typeof PICK_LAYERS)[number], string> = {
    skills: 'skill', agents: 'agent', rules: 'rule', hooks: 'hook', plugins: 'plugin', mcps: 'mcp',
};

export const KEEP_EXISTING_LINE = 'selection: kept - this project already holds an install, so it is refreshed as it is and never widened (--all installs the whole library)';
export const NO_RECOMMENDATIONS_LINE = "selection: the snapshot's recommendations could not be read - installing the whole library";
export const WHOLE_LIBRARY_HINT = '--all installs the whole library';
export const BASELINE_WORD = 'always';
