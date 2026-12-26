// The named values of the D8 A/B fixtures.
import type { Task } from './types.mts';

export const TIMEOUT_MS = 20 * 60 * 1000;
export const OUTPUT_BYTES = 256 * 1024 * 1024;
export const IDENTITY = ['-c', 'user.name=Fixture Dev', '-c', 'user.email=dev@fixture.invalid', '-c', 'commit.gpgsign=false'];
export const COMMON = 'common';
export const TASK_FILE = 'task.json';
// A base's ignore lines, folded into the project's own .gitignore and never laid as a file.
export const BASE_IGNORE = 'gitignore';
export const DEFAULTS: Partial<Task> = { from: null, also: [], skills: [], base: null, first: null, second: null, size: null, rest: '', acceptance: '', oracle: [], acceptanceCount: 0, generate: null };
// The session's own variables, taken out of a tool's environment with every ALFRED_CODE_ one.
export const SESSION_KEYS = ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_PROJECT_DIR', 'CLAUDE_PLUGIN_ROOT', 'CLAUDE_CONFIG_DIR'];
export const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;
export const PASS = 'PASS';
export const FAIL = 'FAIL';
export const EXIT = Object.freeze({ clean: 0, failed: 1, usage: 2 });
export const USAGE = 'usage: d8-ab-fixtures.mts list | check <id> [--cache <dir>] [--keep] | build <id> <workdir> --export <dir> [--cache <dir>]';

export const PLAIN_REGIONS = ['Airport', 'Central', 'Downtown', 'Harbor', 'Lakeside', 'South', 'West'];
export const COMMA_REGIONS = ['North, East', 'Old Town, Center', 'South, West'];
