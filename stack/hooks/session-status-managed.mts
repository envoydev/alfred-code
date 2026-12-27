import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { Deps, DepsInput, Env, ManagedOptions } from './session-status-types.mts';
import { MANAGED_CONTROL_KEYS, MANAGED_DROPIN_DIR, MANAGED_MERGE, MDM_DIR, MDM_DOMAIN, POLICY_KEYS, POLICY_OFF_KEY, POLICY_OFF_VALUE, POLICY_TIMEOUT_MS, POLICY_VALUE, READER_PLUGIN_RE, REG_VALUE_RE, REMOTE_CACHE_MAX_MS, REMOTE_SETTINGS_FILE, SETTINGS_FILE } from './session-status-constants.mts';
import { depsOf, layoutOf, objectOf } from './session-status-base.mts';
// One settings file as an object, or null: a file that is missing, unreadable, not JSON or no plain object adds nothing.
function settingsOf(file: string): Record<string, unknown> | null {
  try { return objectOf(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return null; }
}
const enabledPluginsIn = (settings: Record<string, unknown> | null): Record<string, unknown> | null => objectOf(settings && settings.enabledPlugins);
// The settings files below the managed tier, lowest first: the user's, the project's and the local file Claude Code reads
// for the root.
function settingsLayers(root: string, env: Env, d: Deps): string[] {
  const account = env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  return [path.join(account, SETTINGS_FILE), path.join(root, '.claude', SETTINGS_FILE), layoutOf(d).modeFile(root)];
}
// The file tier: the managed file, then its drop-ins in name order, merged - a later file's `enabledPlugins` keys win.
// Null when no file holds a key.
function managedFileTier(managed: string): Record<string, unknown> | null {
  const dropDir = path.join(path.dirname(managed), MANAGED_DROPIN_DIR);
  let drops: string[] = [];
  try { drops = fs.readdirSync(dropDir).filter((n) => n.endsWith('.json') && !n.startsWith('.')).sort().map((n) => path.join(dropDir, n)); } catch { /* none */ }
  const merged: Record<string, unknown> = {};
  const plugins: Record<string, unknown> = {};
  for (const file of [managed, ...drops]) {
    const one = settingsOf(file);
    if (!one) continue;
    Object.assign(merged, one);
    Object.assign(plugins, enabledPluginsIn(one));
  }
  if (!Object.keys(merged).length) return null;
  return { ...merged, enabledPlugins: plugins };
}
// The server-managed cache, while it is under 24 hours old; null otherwise.
function remoteTier(env: Env, d: Deps): Record<string, unknown> | null {
  const file = path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), REMOTE_SETTINGS_FILE);
  let mtimeMs: number;
  try { mtimeMs = fs.statSync(file).mtimeMs; } catch { return null; }   // the clock is read only for a cache on disk
  if (d.clock() - mtimeMs > REMOTE_CACHE_MAX_MS) return null;
  return settingsOf(file);
}
const run = (d: Deps, cmd: string, argv: string[]): string => String((d.exec || execFileSync)(cmd, argv, { encoding: 'utf8', timeout: POLICY_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }));
// A `reg query <key> /v Settings` listing's JSON, or null.
export function registrySettings(listing: string): Record<string, unknown> | null {
  const m = REG_VALUE_RE.exec(listing);
  if (!m) return null;
  try { return objectOf(JSON.parse(m[1] as string)); } catch { return null; }
}
// reg ends with a status where the key is not there; a read with no status (a timeout, no start) said nothing, and `unread` names it.
function registryTier(d: Deps, key: string, unread?: string[]): Record<string, unknown> | null {
  try { return registrySettings(run(d, 'reg', ['query', key, '/v', POLICY_VALUE])); }
  catch (error) { if (typeof (error as { status?: unknown }).status !== 'number') unread?.push(key); return null; }
}
// The macOS MDM domain: the machine's profile, then the user's, read through plutil.
function mdmTier(d: Deps): Record<string, unknown> | null {
  let user = '';
  try { user = os.userInfo().username; } catch { /* a uid with no passwd entry: the machine profile alone */ }
  const files = [path.join(MDM_DIR, `${MDM_DOMAIN}.plist`), ...(user ? [path.join(MDM_DIR, user, `${MDM_DOMAIN}.plist`)] : [])];
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    try { const read = objectOf(JSON.parse(run(d, 'plutil', ['-convert', 'json', '-o', '-', file]))); if (read) return read; } catch { /* the next one */ }
  }
  return null;
}
// What the managed tier sets in `enabledPlugins` (code.claude.com/docs/en/managed-settings, 'How Claude Code combines
// managed sources'), from its sources highest first and the user-writable HKCU source apart. The merge key is read from
// the highest source that holds it or a policy key; first-wins takes the highest source holding a policy key (a key
// other than the control keys), HKCU last; merge applies every policy source, a higher one winning per key, and never
// HKCU.
export function managedPlugins(sources: ReadonlyArray<Record<string, unknown> | null>, user: Record<string, unknown> | null = null): Record<string, unknown> {
  const policyIn = (one: Record<string, unknown> | null): one is Record<string, unknown> => !!one && Object.keys(one).some((key) => !MANAGED_CONTROL_KEYS.has(key));
  const deciding = sources.find((one) => !!one && ('managedSourcesBehavior' in one || policyIn(one)));
  const policy = sources.filter(policyIn);
  if (deciding?.managedSourcesBehavior !== MANAGED_MERGE) {
    const first = policy[0] ?? (policyIn(user) ? user : null);
    return first ? { ...enabledPluginsIn(first) } : {};
  }
  const merged: Record<string, unknown> = {};
  for (const one of [...policy].reverse()) Object.assign(merged, enabledPluginsIn(one));
  return merged;
}
export function managedSources(env: Env, d: Deps, opts: ManagedOptions): { sources: Array<Record<string, unknown> | null>; user: Record<string, unknown> | null } {
  if (opts.managedFile) return { sources: [managedFileTier(opts.managedFile)], user: null };
  const policy = opts.policy === true;
  return {
    sources: [
      remoteTier(env, d),
      policy && process.platform === 'darwin' ? mdmTier(d) : null,
      policy && process.platform === 'win32' ? registryTier(d, POLICY_KEYS.machine, opts.unread) : null,
      managedFileTier(layoutOf(d).managedSettingsFile()),
    ],
    user: policy && process.platform === 'win32' ? registryTier(d, POLICY_KEYS.user, opts.unread) : null,
  };
}
// The options the plugin-list reader hands `managedSources`: the policy tiers go off when `env` holds the test switch and no
// exec was injected. A test that injects an exec keeps its reads, and any other value of the key reads as unset.
export function policyOpts(opts: ManagedOptions, env: Env, injected: boolean): ManagedOptions {
  if (injected || opts.policy !== true || env[POLICY_OFF_KEY] !== POLICY_OFF_VALUE) return opts;
  return { ...opts, policy: false };
}
// The `enabledPlugins` keys set to true: the user's, project and local files merged (a later one wins per key), then the
// managed tier on top - the one reader of the plugins a session loads: the status-file gate below and the installer's
// recommendations read it. Any failure reads as none.
export function enabledPluginKeys(root: string | null, env: Env | null | undefined, deps?: DepsInput | null, opts: ManagedOptions = {}): string[] {
  try {
    const d = depsOf(deps);
    const source = env && typeof env === 'object' ? env : d.env;
    if (!root || !d.layout) return [];
    const merged: Record<string, unknown> = {};
    for (const file of settingsLayers(root, source, d)) Object.assign(merged, enabledPluginsIn(settingsOf(file)));
    // The switch is the process's own env: the callers pass a session's env, which a test builds by hand.
    const tier = managedSources(source, d, policyOpts(opts, process.env, deps?.exec !== undefined));
    Object.assign(merged, managedPlugins(tier.sources, tier.user));
    return Object.keys(merged).filter((key) => merged[key] === true);
  } catch { return []; }
}
// Whether the mod that reads the status file is on: the merged `enabledPlugins` alone, nothing overrides it. Any failure
// reads as off - a write that cannot be justified is not made.
export function readerOn(root: string | null, env: Env | null | undefined, deps?: DepsInput | null): boolean {
  return enabledPluginKeys(root, env, deps).some((key) => READER_PLUGIN_RE.test(key));
}
