// receipt-constants.mts - the named values of receipt-command.mts: the gates, the consent labels, the ledger's name and the patterns.
import type { Counts, Gate } from './receipt-types.mts';

export const GATE_FILE: Record<Gate, string> = { commit: 'COMMIT-GATE', push: 'PUSH-GATE' };
// The only consent that carries an open BLOCKER or MATERIAL, per gate; the ledger of the commits' open counts sits beside the receipts.
export const FINDINGS_LABEL: Record<Gate, string> = { commit: 'Commit with the findings named', push: 'Push with the findings named' };
export const LEDGER = 'COMMIT-FINDINGS';
export const NO_FINDINGS: Readonly<Counts> = { blocker: 0, material: 0 };
export const SHOWN_FILES = 8;
export const EXIT_CODE = { refused: 2 } as const;
export const GIT_MAX_BUFFER = 64 * 1024 * 1024;
export const SETTINGS_FILES = ['settings.local.json', 'settings.json'] as const;
export const UNTRACKED_PREFIX = 'untracked-at-start-';
// The folder a receipt and a session's record were written to before 2.8.0, under the docs root.
export const OLD_FLOW_DIR = 'flow';
export const MANIFESTS: readonly string[] = ['package.json', 'pom.xml', 'go.mod', 'Cargo.toml', 'pyproject.toml', 'build.gradle', 'build.gradle.kts'];
export const DOTNET_PROJECT = /\.(csproj|sln|fsproj|vbproj)$/i;
export const WORKSPACE_FOLDER = /^(apps|libs|packages|projects|services|modules)$/i;
export const WHOLE_SCOPE = /\b(workspace|whole\s+repo|entire\s+repo|monorepo|all\s+projects?)\b/i;
export const EMPTY_VERDICT = /^(no findings?|none|n\/a|clean|ok|0 findings?)\.?$/i;
export const CLAIMS_SECURITY = /\bsecurity\b/i;
export const NOT_RUN = /\bNOT RUN\b/i;
export const NONE = /^none$/i;
// A verdict's own ` - over <N> files`, dropped since the line ends with the commit's own count.
export const OWN_FILE_COUNT = /\s*-\s*over\s+\d+\s+files?\s*$/i;
export const USAGE = {
    write: 'usage: receipt.js commit|push --verified ... | --waived ... (or clear commit|push) - see the header',
    clear: 'usage: receipt.js clear commit|push',
} as const;
