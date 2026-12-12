// the Stop build check advisory over the newest sessions.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseJson } from '../install/json-file.mts';
import { envOf, CORE_PLUGIN, hookProfile } from '../../stack/hooks/hook-prelude.mts';
import { variablesOf } from '../../stack/hooks/layout.mts';
import { TURN_CHECK_THRESHOLD, TURN_CHECK_WINDOW } from './constants.mts';
import { findSessionFiles } from './inventory-disk.mts';
import { readBlockLedger } from './ledgers.mts';
import { newDoneGate, tallyDoneGate } from './probes.mts';
import type { Dict, SettingsFile } from './types.mts';

// The two folders a project's block ledgers live in: the data root's statistics/ (2.8.0), then the docs root's, where a
// session's file not moved yet still sits.
export const blockDirsOf = (root: string, docsPath: unknown): string[] => [path.resolve(root, '.alfred', 'statistics', 'hook-blocks'),
  path.resolve(root, String(docsPath || '.alfred/docs'), 'hook-blocks')];
// One settings file as an object: a missing, unreadable or non-object file is {}.
const readSettings = (f: string): SettingsFile => { try { const d: SettingsFile = parseJson(fs.readFileSync(f, 'utf8')); return d && typeof d === 'object' ? d : {}; } catch { return {}; } };
// The `env` objects of a project's settings as the hooks layer them - local over project over account; junk is none.
export function settingsEnvsOf(root: string): Dict<unknown>[] {
  const account = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  return [path.join(root, '.claude', 'settings.local.json'), path.join(root, '.claude', 'settings.json'), path.join(account, 'settings.json')]
    .map((f) => { const env = readSettings(f).env; return env && typeof env === 'object' ? env : {}; });
}
// One stack setting (`DOCS_PATH`) as `envs` answer it: the first non-empty value, else undefined.
export const settingIn = (envs: Dict<unknown>[], suffix: string): unknown => envs.map((env) => envOf(env, suffix)).find((v) => v !== undefined && v !== '');
// `sessions`: a folder, walked, or a list of transcript files (one project of the usage scope).
// `launch`: whether this run's own env answers after the settings - the start project's, never another member's (3.12 #4).
export function turnCheckAdvice(sessions: string[] | string, projectRoot: string, exclude: { has(k: string): boolean } = new Map<string, unknown>(), { launch = true }: { launch?: boolean } = {}) {
  const root = path.resolve(projectRoot);
  const account = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  // The data and docs paths are settings keys: the hooks see local over project over account, so the same order answers
  // here; junk is no setting. TURN_CHECK is one of the stack's variables: the hooks' loader answers it (D4).
  const setting = (suffix: string): unknown => settingIn([...settingsEnvsOf(root), ...(launch ? [process.env] : [])], suffix);
  // Review finding 9: the strict hook profile runs the Stop build check whatever TURN_CHECK says, so it
  // is advised nothing. A hook reads the profile as CLAUDE_PLUGIN_OPTION_HOOK_PROFILE; the shell a command
  // body runs this from has no such variable, so the account settings' pluginConfigs answer after it: Claude Code reads
  // that key from user and managed settings only (code.claude.com/docs/en/settings-reference, 'pluginConfigs').
  const configs = readSettings(path.join(account, 'settings.json')).pluginConfigs;
  const stored = Object.entries(configs && typeof configs === 'object' ? configs : {})
    .filter(([id]) => id.split('@')[0] === CORE_PLUGIN).map(([, c]) => c && c.options && c.options.hook_profile).find((v): v is string => typeof v === 'string' && v !== '');
  const profile = hookProfile({ CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: process.env.CLAUDE_PLUGIN_OPTION_HOOK_PROFILE || stored || '' });
  const on = String(envOf(variablesOf(root, { env: process.env }).values, 'TURN_CHECK') || '').trim() === '1' || profile === 'strict';
  // 2.8.0: the ledgers live in the data root's statistics/ (stack/hooks/layout.mts); a session's file not moved there yet
  // is read from the pre-2.8.0 docs root
  const blockDirs = blockDirsOf(root, setting('DOCS_PATH'));
  const newest = (Array.isArray(sessions) ? sessions : findSessionFiles(sessions)).filter((f) => !exclude.has(path.basename(f, '.jsonl')))
    .map((f) => ({ f, at: fs.statSync(f).mtimeMs })).sort((a, b) => b.at - a.at).slice(0, TURN_CHECK_WINDOW).map((x) => x.f);
  const doneGate = newDoneGate();
  for (const f of newest) {
    const sid = path.basename(f, '.jsonl');
    const blockDir = blockDirs.find((d) => fs.existsSync(path.join(d, `${sid}.jsonl`))) || blockDirs[0];
    for (const d of readBlockLedger(blockDir, sid, f).doneGateRows || []) tallyDoneGate(doneGate, d, () => false);
  }
  const unchecked = doneGate.skillLoaded + doneGate.inContext + doneGate.missed;
  // minimal switches the build check off whatever TURN_CHECK says, so the key it would advise does nothing
  const advise = !on && profile !== 'minimal' && unchecked >= TURN_CHECK_THRESHOLD;
  const row = advise ? `turn-check: advise - ${unchecked} done claims over an edit had nothing run after it in the newest ${newest.length} sessions `
    + `(threshold ${TURN_CHECK_THRESHOLD} per ${TURN_CHECK_WINDOW}): set ALFRED_CODE_TURN_CHECK=1 to run the scoped build check at Stop` : null;
  return { sessions: newest.length, window: TURN_CHECK_WINDOW, threshold: TURN_CHECK_THRESHOLD, blockDir: blockDirs[0], doneGate, unchecked, on, profile, advise, row };
}
