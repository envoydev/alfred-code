// The named values of the seeded sandbox.
import path from 'node:path';

export const ROOT = path.join(import.meta.dirname, '..', '..');
export const SEED = path.join(ROOT, 'scripts', 'install', 'alfred-code.js');
export const POSIX_ONLY = { skip: process.platform === 'win32' && 'the case writes its own sh stub, which Windows cannot start' };

export const COPIED_PARTS: readonly string[] = ['.claude-plugin', 'meta', 'scripts', 'setup-plugin', 'stack', 'package.json'];

// The tools a run must not reach: each answers 'no' unless a case hands in its own.
export const REFUSED_TOOLS = ['uvx', 'npx', 'npm', 'curl'];
// uv's own cut-off variable changes what the copy route registers (M24) - a case sets it through `env`. So do the SDK paths
// mobile-control's notes read, the shell's over a settings file's - and GitHub's ubuntu and macOS runner images set ANDROID_HOME
// and JAVA_HOME (the 2.4.0 release CI: a settings-file case read the runner's SDK).
export const MACHINE_KEYS: readonly string[] = ['UV_EXCLUDE_NEWER', 'ANDROID_HOME', 'ANDROID_SDK_ROOT', 'JAVA_HOME'];

export const FLOOR_RANGE = /NODE_FLOOR_RANGE = '>=(\d+\.\d+\.\d+)'/;
export const STORE_KINDS = ['skills', 'agents', 'rules'];
export const STAMP_NAME = 'alfred-code.stamp';
export const DATA_PATH_KEY = 'ALFRED_CODE_DATA_PATH';
