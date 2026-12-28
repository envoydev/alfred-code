// The named values of the skill-comply command line and of the replay it plans.
import path from 'node:path';
import { ROOT } from './constants.mts';

/** The entry a replay's own grade steps run. */
export const ENTRY = path.join(ROOT, 'scripts', 'skill-comply.mts');

export const EXIT = { failed: 1, usage: 2 } as const;

// The levels `--effort` takes: the CLI reference (https://code.claude.com/docs/en/cli-reference), read 2026-12-07;
// `claude --help` prints the installed version's list.
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultracode'];
/** One plain word: a keychain item's name. */
export const KEYCHAIN_ITEM = /^[A-Za-z0-9._-]+$/;
export const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The environment that installs the fixture on the full copy route. */
export const COPY_ROUTE = ['ALFRED_CODE_SKILLS_VIA_PLUGIN=false', 'ALFRED_CODE_HOOKS_VIA_PLUGIN=false', 'ALFRED_CODE_MCPS_VIA_PLUGIN=false'];
export const DEFAULT_BUDGET_USD = '2';
export const BUDGET = /^\d+(\.\d+)?$/;

/** The flags that take the word after them, and the ones that stand alone. */
export const VALUED_FLAGS = new Set(['--level', '--skill', '--source', '--out', '--model', '--max-budget-usd', '--claude', '--effort', '--token-keychain', '--token-env']);
export const BARE_FLAGS = new Set(['--json', '--dry-run', '--live']);

export const USAGE = `usage:
  skill-comply.mts check [<skill>...]
  skill-comply.mts grade <skill|expect.json> <transcript.jsonl> [--level explicit|plain|adverse] [--json]
  skill-comply.mts replay --dry-run [--skill a,b] [--level a,b] [--source <dir>] [--out <dir>] [--model <m>] [--effort <level>] [--max-budget-usd <n>] [--claude <bin>] [--token-keychain <item> | --token-env <NAME>]
  skill-comply.mts replay --live    (same flags - starts billed nested sessions)
  skill-comply.mts compare <before-out> <after-out> [--skill a,b] [--level a,b]`;
