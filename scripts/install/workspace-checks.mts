// The exclude check.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as layout from '../../stack/hooks/layout.mts';
import { readJson } from './json-file.mts';
import * as runtime from './runtime.mts';
import type { Env, CheckLoadsOptions, CheckLoadsResult } from './workspace-types.mts';
import { readWorkspace, realOf, realKey, relPosix } from './workspace-record.mts';
import { stampedAncestors, chainExcludes } from './workspace-excludes.mts';
import { INSTRUCTION_IDS, accountPaths, accountValue, isObj } from './workspace-account.mts';

// ------------------------------------------------------------------ the exclude check (spec 3)

// The managed settings file and its drop-in folder sit in one system directory per OS
// (https://code.claude.com/docs/en/managed-settings, 'Deploy a managed settings file'); layout.mts holds the one
// definition, which the hooks read too. An MDM profile, an HKLM value or a server-managed policy is no file here; an
// auth key one of them sets is the residual the no-credentials line still catches.
export const managedSettingsFile = layout.managedSettingsFile;

// The process gets these names from the caller's env and nothing else (the probes' method,
// docs/workspace-layering-evidence.md); CLAUDE_CONFIG_DIR, HOME and USERPROFILE are the throwaway ones.
const PROBE_ENV = ['PATH', 'TMPDIR', 'SystemRoot', 'TEMP', 'TMP', 'APPDATA', 'LOCALAPPDATA'];
const AUTH_KEYS = ['apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport'];
const AUTH_ENV = /^(ANTHROPIC_(API_KEY|AUTH_TOKEN|BASE_URL)|CLAUDE_CODE_(OAUTH_TOKEN|USE_BEDROCK|USE_VERTEX|USE_FOUNDRY)|AWS_\w+|GOOGLE_APPLICATION_CREDENTIALS)$/;
// The debug-log strings the probes recorded verbatim (Claude Code 2.1.309 / 2.1.310).
const NO_CREDENTIALS = 'Skipped: no usable OAuth, WIF, or API key';
// The default mode names what it loaded as one ', '-separated list; with the account's instructionFiles key set (both
// files) it names no file, only how many the scan kept after the excludes.
const AGENTS_LOADED = /AGENTS\.md loaded: (.+?)\s*$/gm;
const AGENTS_FOUND = /\(cc-plugin-agents-md\): AGENTS\.md, \.claude[\\/]AGENTS\.md found (\d+) of \d+ directories/;
// A logged-out `claude` under a throwaway HOME on macOS opens the 'Keychain Not Found' dialog on the user's screen, and
// its 'Reset To Defaults' can replace a keychain: a `security` that answers 'not found' goes first on the probe's PATH.
const KEYCHAIN_STUB = '#!/bin/sh\ncase "$1" in find-*) exit 44;; esac\nexit 1\n';

// Every AGENTS.md and .claude/AGENTS.md on disk in the project's folder and each folder above it, the filesystem root
// left out - the folders the built-in plugin scans (2.1.310 logged 9 of them for a project 10 folders deep).
function agentsOnDisk(root: string): string[]
{
    const out = [];
    for (let dir = root; path.dirname(dir) !== dir; dir = path.dirname(dir))
    {
        for (const rel of ['AGENTS.md', path.join('.claude', 'AGENTS.md')])
        {
            const p = path.join(dir, rel);
            try { if (fs.statSync(p).isFile()) out.push(p); }
            catch { /* none here */ }
        }
    }
    return out;
}

// The first settings layer the probe reads that could authenticate before a line is checked, as '<file> sets <key>'.
function authLayer(projectRoot: string, managedFile: string): string | null
{
    const dropIns = path.join(path.dirname(managedFile), 'managed-settings.d');
    let drops: string[] = [];
    try { drops = fs.readdirSync(dropIns).filter((n) => n.endsWith('.json')).sort().map((n) => path.join(dropIns, n)); }
    catch { /* no drop-in folder */ }
    const files = [path.join(projectRoot, '.claude', 'settings.json'), path.join(projectRoot, '.claude', 'settings.local.json'), managedFile, ...drops];
    for (const file of files)
    {
        const data = readJson(file);
        if (!isObj(data)) continue;
        const label = relPosix(projectRoot, file).startsWith('..') ? file : relPosix(projectRoot, file);
        const key = AUTH_KEYS.find((k) => data[k] !== undefined && data[k] !== null && data[k] !== '');
        if (key) return `${label} sets ${key}`;
        const envKey = isObj(data.env) ? Object.keys(data.env).find((k) => AUTH_ENV.test(k)) : null;
        if (envKey) return `${label} sets env.${envKey}`;
    }
    return null;
}

const pickEnv = (env: Env, name: string): string | undefined =>
{
    const key = process.platform === 'win32' ? Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase()) : name;
    return key !== undefined ? env[key] : undefined;
};

const PROBE_REMOVE = Object.freeze({ recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

// One logged-out `claude -p hi` in the project: every loaded file an ancestor's excludes cover, and every ancestor seed
// AGENTS.md the built-in plugin's debug line names, is a miss. Never inside a session - it costs one CLI start.
export function checkLoads({ projectRoot, env = process.env, configDir, claudeBin = 'claude', rt = runtime, now = () => new Date(), managedFile = managedSettingsFile(), platform = process.platform, rmTree = fs.rmSync }: CheckLoadsOptions = ({} as CheckLoadsOptions)): CheckLoadsResult
{
    const root = realOf(projectRoot);
    let last: CheckLoadsResult | null = null;
    const finish = (result: CheckLoadsResult) =>
    {
        last = result;
        const file = readWorkspace(root, { env }).file;
        if (file)
        {
            try
            {
                fs.mkdirSync(path.join(path.dirname(file), 'state'), { recursive: true });
                fs.writeFileSync(path.join(path.dirname(file), 'state', 'workspace-check.json'), `${JSON.stringify({ at: now().toISOString(), state: result.state, misses: result.misses })}\n`);
            }
            catch { /* the record is a convenience for status; the result stands without it */ }
        }
        return result;
    };
    const ancestors = stampedAncestors(root, { env });
    if (!ancestors.length) return finish({ state: 'skipped', misses: [], why: 'no installed folder above this project' });
    const skip = authLayer(root, managedFile);
    if (skip) return finish({ state: 'skipped', misses: [], why: skip });
    const ignores = readWorkspace(root, { env }).view.ignores;
    // A folder row (D16's rules entry, or an `ignore instructions` folder) is keyed without its trailing separator.
    const excluded = new Map(chainExcludes(ancestors, root, ignores).map((p) => p.replace(/(.)[\\/]+$/, '$1')).map((p) => [realKey(p), realOf(p)]));
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alfred-check-loads-'));
    try
    {
        const home = path.join(tmp, 'home');
        const events = path.join(tmp, 'events');
        for (const dir of [home, events, path.join(tmp, 'acct')]) fs.mkdirSync(dir, { recursive: true });
        // One file per event: two hooks appending to one file at once both failed on Windows (the probes).
        const hook = path.join(tmp, 'hook.js');
        fs.writeFileSync(hook, `let s = '';\nprocess.stdin.on('data', (d) => { s += d; }).on('end', () => require('node:fs').writeFileSync(require('node:path').join(${JSON.stringify(events)}, \`\${Date.now()}-\${process.pid}-\${Math.random().toString(36).slice(2)}.json\`), s));\n`);
        const settings: Record<string, unknown> = { hooks: { InstructionsLoaded: [{ hooks: [{ type: 'command', command: `"${process.execPath}" "${hook}"` }] }] } };
        // The account's AGENTS.md setting, that key alone: the probe loads AGENTS.md the way the user's sessions do.
        const held = accountValue(configDir || accountPaths(env).configDir);
        const entry = held.data && isObj(held.data.pluginConfigs) ? held.data.pluginConfigs[INSTRUCTION_IDS[0]] : undefined;
        if (entry !== undefined) settings.pluginConfigs = { [INSTRUCTION_IDS[0]]: entry };
        const settingsFile = path.join(tmp, 'hooks.json');
        fs.writeFileSync(settingsFile, JSON.stringify(settings));
        const log = path.join(tmp, 'run.log');
        const probeEnv: Record<string, string> = { CLAUDE_CONFIG_DIR: path.join(tmp, 'acct'), HOME: home, USERPROFILE: home };
        for (const name of PROBE_ENV) { const v = pickEnv(env, name); if (v !== undefined) probeEnv[name] = v; }
        if (platform === 'darwin')
        {
            const bin = path.join(tmp, 'bin');
            fs.mkdirSync(bin);
            fs.writeFileSync(path.join(bin, 'security'), KEYCHAIN_STUB, { mode: 0o755 });
            probeEnv.PATH = probeEnv.PATH ? `${bin}${path.delimiter}${probeEnv.PATH}` : bin;
        }
        const r = rt.spawnCommand(claudeBin, ['-p', 'hi', '--debug', '--debug-file', log, '--settings', settingsFile], { cwd: root, env: probeEnv, encoding: 'utf8', stdio: 'pipe', timeout: 90000 });
        let text;
        try { text = fs.readFileSync(log, 'utf8'); }
        catch { return finish({ state: 'error', misses: [], why: r.error ? `claude did not start (${r.error.message})` : 'the probe wrote no debug log' }); }
        if (!text.includes(NO_CREDENTIALS)) return finish({ state: 'authenticated', misses: [] });
        const loaded = [];
        for (const name of fs.readdirSync(events).sort())
        {
            try { const p = JSON.parse(fs.readFileSync(path.join(events, name), 'utf8')).file_path; if (typeof p === 'string') loaded.push(p); }
            catch { /* a half-written event file names nothing */ }
        }
        let listed = false;
        for (const m of text.matchAll(AGENTS_LOADED)) { listed = true; loaded.push(...(m[1] as string).split(/, (?=[\\/]|[A-Za-z]:[\\/])/)); }
        const found = listed || !settings.pluginConfigs ? null : AGENTS_FOUND.exec(text);
        if (found)
        {
            // The keyed mode only (a CLAUDE.md silences the default mode's scan, measured): more kept than the files the
            // excludes leave means the excluded ones load. Which of them, the log cannot say - every one is named, and one
            // update writes them all.
            const onDisk = agentsOnDisk(root);
            const shut = onDisk.filter((p) => excluded.has(realKey(p)));
            if (Number(found[1]) > onDisk.length - shut.length) loaded.push(...shut);
        }
        // An excluded path itself, by its own spelling; a file below an excluded folder, by the file's.
        const missOf = (p: string) => { const k = realKey(p); return excluded.get(k) || ([...excluded.keys()].some((e) => k.startsWith(`${e}/`)) ? realOf(p) : null); };
        const misses = ([...new Set(loaded.map(missOf).filter(Boolean))] as string[]);
        return finish({ state: misses.length ? 'misses' : 'clean', misses });
    }
    finally
    {
        // Windows keeps a probe folder locked a moment after claude exits: retry, then keep the result and name the folder.
        try { rmTree(tmp, PROBE_REMOVE); }
        catch (error) { if (last) (last as CheckLoadsResult).left = `check-loads: probe folder left at ${tmp} - ${(error as NodeJS.ErrnoException).code ?? 'unknown'}`; }
    }
}
