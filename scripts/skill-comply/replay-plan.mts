// The replay as shell commands: the export, the install and the billed session of each fixture and level. Pure - what it reads comes in.
import path from 'node:path';
import { ACCOUNT_KEYS } from '../core/account-env-constants.mts';
import { isEffort, isKeychainItem, isTokenEnv } from './cli-arguments.mts';
import { COPY_ROUTE, EFFORTS, ENTRY } from './cli-constants.mts';
import { BILLED, GRADE, PREP, ROOT, SCAFFOLD_FILE } from './constants.mts';
import { q } from './replay.mts';
import { canonical } from './values.mts';
import type { Command, ReplayOptions, ReplayReads } from './types.mts';

// The whole replay as an ordered list of shell commands - the one list both --dry-run prints and
// --live runs, so what the user approves is what executes. `billed` marks the nested sessions and
// `grade` the reads that need their transcripts.
// `effort` pins the session's effort; a fixture's `run.model` wins over `model` for its own runs and its
// `run.env` pairs ride its billed step alone. `tokenKeychain` names the macOS keychain item the billed
// step's own subshell reads into CLAUDE_CODE_OAUTH_TOKEN (exported there, so `env` inherits it and no
// argv holds it; an empty read stops the step before claude starts), with ANTHROPIC_API_KEY unset. `tokenEnv` names
// a variable of the caller's environment the same subshell copies instead; that variable is unset for claude.
export function replayCommands({ skills, levels, source, out, model, budget = 2, claude = 'claude', effort, tokenKeychain, tokenEnv }: ReplayOptions, reads: ReplayReads): Command[]
{
    if (effort !== undefined && !isEffort(effort)) throw new Error(`effort must be one of ${EFFORTS.join(', ')}`);
    if (tokenKeychain !== undefined && !isKeychainItem(String(tokenKeychain))) throw new Error('a keychain item is one plain word ([A-Za-z0-9._-])');
    if (tokenEnv !== undefined && !isTokenEnv(String(tokenEnv))) throw new Error('--token-env names one variable the replay does not set itself');
    if (tokenEnv !== undefined && tokenKeychain !== undefined) throw new Error('--token-env and --token-keychain are two login sources: give one');
    const from = tokenKeychain !== undefined ? `$(security find-generic-password -s ${tokenKeychain} -w)` : tokenEnv !== undefined ? `$${tokenEnv}` : null;
    const login = from !== null ? `export CLAUDE_CODE_OAUTH_TOKEN="${from}" && [ -n "$CLAUDE_CODE_OAUTH_TOKEN" ] && ` : '';
    const cmds: Command[] = [];
    const add = (cmd: string, kind = PREP, note?: string): number => cmds.push({ cmd, kind, note });
    const src = source ? path.resolve(source) : path.join(out, 'src');
    const home = path.join(out, 'home');
    const config = path.join(out, 'config');
    if (!source) add(`node ${q(path.join(ROOT, 'scripts', 'clean-export.mts'))} ${q(ROOT)} ${q(src)}`, PREP, 'one source snapshot for every run');
    add(`mkdir -p ${q(home)} ${q(config)}`);
    // A `claude` under the throwaway HOME finds no keychain, and a credential save there opens macOS's 'Keychain Not Found'
    // dialog: a `security` stub first on the PATH of each step that can start one answers every find with not-found. The
    // billed step's own keychain read (--token-keychain) runs before its PATH changes.
    const stubs = path.join(out, 'bin');
    const stub = path.join(stubs, 'security');
    add(`mkdir -p ${q(stubs)} && printf '#!/bin/sh\\ncase "$1" in find-*) exit 44;; esac\\nexit 1\\n' > ${q(stub)} && chmod +x ${q(stub)}`);
    const clean = `env -i PATH=${q(stubs)}:"$PATH" TMPDIR="\${TMPDIR:-/tmp}" HOME=${q(home)} CLAUDE_CONFIG_DIR=${q(config)}`;
    const unset = [...ACCOUNT_KEYS, ...reads.envKeys(), ...(from !== null ? ['ANTHROPIC_API_KEY'] : []), ...(tokenEnv !== undefined ? [tokenEnv] : [])].map((k) => `-u ${k}`).join(' ');
    for (const skill of skills)
    {
        const { data: e, dir } = reads.expectation(skill);
        const sdir = path.join(out, skill);
        const selJson = path.join(sdir, 'selection.json');
        const selTxt = path.join(sdir, 'selection.txt');
        add(`mkdir -p ${q(sdir)}`, PREP, `--- ${skill}`);
        add(`printf '%s\\n' ${q(JSON.stringify(reads.selection(e, source ? src : ROOT)))} > ${q(selJson)}`);
        add(`node ${q(path.join(src, 'scripts', 'stack-select.js'))} --selection ${q(selJson)} --emit ${q(selTxt)}`);
        // The copy route registers MCP servers bare, so the allowed list names them that way.
        const tools = e.run.allowed_tools.map(canonical).join(',');
        const runModel = typeof e.run.model === 'string' && e.run.model.trim() ? e.run.model : model;
        const pairs = Object.entries(e.run.env && typeof e.run.env === 'object' ? e.run.env : {}).map(([k, v]) => ` ${k}='${String(v).replace(/'/g, `'\\''`)}'`).join('');
        for (const level of levels)
        {
            const ldir = path.join(sdir, level);
            const proj = path.join(ldir, 'project');
            const transcript = path.join(ldir, 'transcript.jsonl');
            // No background maintenance: the scaffold's commit is past git's loose-objects threshold, and a
            // detached repack still writing into .git/objects outlives the run and breaks its removal.
            add(`mkdir -p ${q(proj)} && git -C ${q(proj)} init -q && git -C ${q(proj)} config maintenance.auto false`, PREP, `${skill} / ${level}`);
            add(`(cd ${q(proj)} && ${clean} ${COPY_ROUTE.join(' ')} node ${q(path.join(src, 'scripts', 'install', 'alfred-code.js'))} install --source ${q(src)} --selection ${q(selTxt)} --memory-level project)`);
            add(`(cd ${q(proj)} && ${clean} bash ${q(path.join(dir, SCAFFOLD_FILE))})`);
            const flags = ['-p', '--output-format stream-json', '--verbose', `--max-turns ${e.run.max_turns}`, '--permission-mode dontAsk',
                '--setting-sources user,project,local', `--allowed-tools=${q(tools)}`];
            // A seat's own text reaches the stream only on request (`claude --help`, 2.1.318: 'Forward subagent text and
            // thinking blocks as assistant/user messages with parent_tool_use_id set').
            if (e.run.trace === 'seat') flags.push('--forward-subagent-text');
            if (effort) flags.push(`--effort ${effort}`);
            flags.push(`--max-budget-usd ${budget}`);
            if (runModel) flags.push(`--model=${q(runModel)}`);
            add(`(cd ${q(proj)} && ${login}printf '%s' ${q(e.prompts[level])} | env ${unset}${pairs} HOME=${q(home)} CLAUDE_CONFIG_DIR=${q(config)} PATH=${q(stubs)}:"$PATH" ${q(claude)} ${flags.join(' ')} > ${q(transcript)})`, BILLED);
            add(`node ${q(ENTRY)} grade ${q(skill)} ${q(transcript)} --level ${level}`, GRADE);
        }
    }
    return cmds;
}
