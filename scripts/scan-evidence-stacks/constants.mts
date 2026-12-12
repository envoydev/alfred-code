// The stack list: the stack keys of `meta/recommendations.json` and what each one's marker looks like. This is the marker
// list's one home - `scan-evidence.js` prints the result, init and validate read it, and the default install selects on it.
// `setup-plugin/references/stack-detection.md` says in words what the code does.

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

// The .NET surfaces a project can serve: where every .NET project is a library, one of these is asked for.
export const DOTNET_STACKS: readonly string[] = [STACK.aspnet, STACK.wpf, STACK.winforms, STACK.windowsService, STACK.console];

// A framework stack carries the language rules itself, so the language seeds are left out beside it.
export const FRAMEWORK_STACKS: readonly string[] = [STACK.angular, STACK.ionic, STACK.extension];

// `kind` is `dotnetProjects`' word for a csproj (scan-evidence-command.mts); a test project is never its own stack.
export const KIND = {
    test: 'test',
    wpf: 'wpf',
    winforms: 'winforms',
    web: 'web',
    worker: 'worker',
    aspire: 'aspire-host',
    exe: 'exe',
    blazor: 'blazor',
    library: 'library',
} as const;
// A project of these kinds serves no surface of its own: a Blazor WebAssembly client needs a host, so it reads as a library did
// in the old marker list (no `OutputType`, no web SDK) and an all-such repo is asked.
export const LIBRARY_KINDS: readonly string[] = [KIND.library, KIND.blazor];
// A project of these kinds is an executable (console) unless a service marker or a UI kind came first.
export const EXECUTABLE_KINDS: readonly string[] = [KIND.exe, KIND.worker, KIND.aspire];
// A service host is read from the code only where no other kind has claimed the project.
export const SERVICE_SCAN_KINDS: readonly string[] = [KIND.exe, KIND.worker, KIND.library];

// A folder is a posix path from the scanned root; the root itself is `.`.
export const ROOT_DIR = '.';
export const PARENT_DIR = '..';
export const CSPROJ_SUFFIX = '.csproj';
export const CS_SUFFIX = '.cs';
export const WINDOWS_SERVICES = /Microsoft\.Extensions\.Hosting\.WindowsServices/i;
export const SERVICE_BASE = /:\s*(?:[\w.]+\.)?ServiceBase\b/;
export const EF_CORE = /Microsoft\.EntityFrameworkCore/i;
// The SDK a csproj names: the `<Project Sdk>` attribute, an `<Sdk Name>` element, or an `<Import Project="Sdk.props" Sdk>` tag.
export const PROJECT_SDK = /<Project[^>]*\bSdk="([^"]+)"/;
export const SDK_ELEMENT = /<Sdk\b[^>]*\bName="([^"]+)"/;
export const IMPORT_TAG = /<Import\b[^>]*>/g;
export const SDK_PROPS_PROJECT = /\bProject="Sdk\.props"/;
export const SDK_ATTR = /\bSdk="([^"]+)"/;
// A source file a csproj links in; a glob or a property is not expanded, so such a link is not read.
export const COMPILE_INCLUDE = /<Compile\b[^>]*\bInclude="([^"]+)"/g;
export const LINK_UNREAD = /[*?]|\$\(/;
export const BUILD_PROPS = 'Directory.Build.props';
export const MODEL_SNAPSHOT = /(^|\/)Migrations\/[^/]*ModelSnapshot\.cs$/;

export const ANGULAR_JSON = 'angular.json';
export const IONIC_CONFIG = 'ionic.config.json';
export const CAPACITOR_CONFIG = /^capacitor\.config\./;
export const EXTENSION_MANIFEST = 'manifest.json';
export const MANIFEST_VERSION = /"manifest_version"\s*:/;
export const EXTENSION_CONFIG = /^wxt\.config\./;
export const EXTENSION_PACKAGE = /"(wxt|@crxjs\/vite-plugin)"\s*:/;
// A package.json that names one of these belongs to a framework workspace, so a TypeScript folder with such a package is not its own surface.
export const FRAMEWORK_PACKAGE = /"(?:@angular\/[^"]*|@ionic\/[^"]*|wxt|@crxjs\/vite-plugin)"\s*:/;
export const DOCKERFILE = 'Dockerfile';
export const WORKFLOWS_PREFIX = '.github/workflows/';
export const TS_CONFIGS: readonly string[] = ['tsconfig.json', 'jsconfig.json'];
export const PACKAGE_JSON = 'package.json';
export const JS_SOURCE = /\.(js|mjs|cjs|jsx)$/;
export const CONFIG_FILE = /\.config\.[^/]*$/;

// The files whose text the detection reads, by basename.
export const TEXT_MANIFESTS: readonly string[] = [EXTENSION_MANIFEST];

// What the scan says of the stacks: the line, the none word, and the ask for an all-library .NET repo.
export const STACKS_LINE = 'stacks: ';
export const NONE_WORD = 'none';
// One line per stack, after the `stacks:` line: `stack at: <stack>=<folder>[,<folder>]`, the folders from the project root (`.` for the root).
export const STACK_AT_LINE = 'stack at: ';
export const LIBRARIES_ONLY_LINE = `!! scan-evidence: every .NET project here is a class library - ask which surface they serve (${DOTNET_STACKS.join(', ')}), none is detected`;

// The `stack at:` folder separator, and what makes a folder be written as a JSON string so the separator stays one (review-h4-r2 N2).
export const FOLDER_SEPARATOR = ',';
export const FOLDER_NEEDS_QUOTES = /[,"]/;
