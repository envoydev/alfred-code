// The core plugin's entry, composed from the placement, setup-plugin's own manifest and the stack's hooks block. Pure.
import { HOOK_PROFILES } from '../../stack/hooks/hook-prelude.mts';
import { BRAND } from '../install/brand.mts';
import { timeoutFor } from '../install/settings.mts';
import { CORE } from '../plugin-placement.mts';
import { KEYWORDS, LAYER_TABLE_HOOK, LAYER_TABLE_TIMEOUT_S, LIBRARY_STAMP_HOOK, LICENSE, ROUTER_SKILL, RUN_DIR_HOOK, TABLE_SCRIPTS } from './constants.mts';
import { launch, mergeHooks } from './hooks-block.mts';
import type { CoreEntry, CoreParts, HookCommand, HooksBlock } from './types.mts';

const REPOSITORY_URL = `https://github.com/${BRAND.slug}`;

const LAYER_TABLE: HookCommand = { type: 'command', ...launch(LAYER_TABLE_HOOK), timeout: LAYER_TABLE_TIMEOUT_S };

// The hooks no other entry has. They lead the stack hooks in each event they share.
function ownHooks(): HooksBlock
{
    // Both Bash gates fail closed: a crashed or stalled hook blocks the call, as settings-hook-table.mts BLOCK_ON_FAILURE says of the dispatchers. Their
    // bound is the shell dispatcher's, which runs beside them on every Bash call: under a shorter one a cold Windows start cancels them, and each
    // cancel would refuse a call the dispatcher lets through. The AskUserQuestion rows keep the default: a block there would stop the user's own answers.
    const bashGate = { timeout: timeoutFor('shell-guards.js', 'PreToolUse'), onFailure: 'block' };
    return {
        PreToolUse: [
            { matcher: 'AskUserQuestion', hooks: [LAYER_TABLE] },
            {
                matcher: 'Bash',
                hooks: [
                    // The walk's next step is judged too. Every walk step is a `node` call, so `if` keeps the spawn off every other shell command.
                    { type: 'command', if: 'Bash(node *)', ...launch(LAYER_TABLE_HOOK), ...bashGate },
                    // No `if`: the run-dir gate judges every Bash call that names `alfred-code.`.
                    { type: 'command', ...launch(RUN_DIR_HOOK), ...bashGate },
                ],
            },
        ],
        PostToolUse: [
            // The ask's own message is on disk only once the PreToolUse hooks finish, so the paste and banner checks run here.
            { matcher: 'AskUserQuestion', hooks: [LAYER_TABLE] },
            // One handler per table script, since the `if` field holds exactly one permission rule (code.claude.com/docs/en/hooks). The script's name
            // rides as a second argument, which the hook ignores: handlers equal in command and args could be merged whatever their `if`.
            { matcher: 'Bash', hooks: TABLE_SCRIPTS.map((script) => ({ type: 'command', if: `Bash(node *${script}.js*)`, ...launch(LAYER_TABLE_HOOK, [script]), timeout: LAYER_TABLE_TIMEOUT_S })) },
        ],
        // Library copies move only on /alfred-code:update, so a session on a newer stack says so at each fresh context: a startup, a /clear, a resume and a
        // fork. A compaction would show the user the line again.
        SessionStart: [{ matcher: 'startup|clear|resume|fork', hooks: [{ type: 'command', ...launch(LIBRARY_STAMP_HOOK), timeout: timeoutFor('library-stamp.js', 'SessionStart') }] }],
    };
}

export function composeCore({ place, setup, version, author, stackHooks }: CoreParts): CoreEntry
{
    const { skills, agents } = place.plugins[CORE];
    // setup-plugin's own plugin.json is the one list of the commands; the entry ships from the repo root, so each path is re-rooted there.
    const commands = (setup.commands ?? []).map((command) => `./setup-plugin/${String(command).replace(/^\.\//, '')}`);
    if (commands.length === 0) throw new Error('build-marketplace: setup-plugin/plugin.json lists no commands - the core entry would ship no guided walk');
    return {
        name: CORE,
        version,
        description: setup.description,
        author,
        homepage: REPOSITORY_URL,
        repository: REPOSITORY_URL,
        license: LICENSE,
        keywords: KEYWORDS,
        // One /config row for the whole hook set, per user (pluginConfigs lives in the account settings only). hook-prelude.mts reads it as
        // CLAUDE_PLUGIN_OPTION_HOOK_PROFILE; a project's ALFRED_CODE_HOOKS_OFF still wins. A plain string, NOT an `options` picker: a plugin that declares
        // `options` on any field does not load at all on Claude Code before v2.1.271 (code.claude.com/docs/en/plugins-reference), and the core carries
        // every guard. The prelude reads any value it does not know as standard, so the description names the ones it knows.
        userConfig: {
            hook_profile: {
                type: 'string',
                title: 'Hook profile',
                description: `Which Alfred Code hooks run - one of ${HOOK_PROFILES.join(', ')}: minimal keeps only the rm, secret and force-push guards; standard is the default set; strict adds the Stop build check. Any other value runs as standard. A project's ALFRED_CODE_HOOKS_OFF still switches a hook off.`,
                default: 'standard',
            },
        },
        commands,
        skills: [ROUTER_SKILL, ...skills.map((skill) => `./stack/skills/${skill}`)],
        ...(agents.length > 0 ? { agents: agents.map((agent) => `./stack/agents/${agent}.md`) } : {}),
        hooks: mergeHooks(ownHooks(), stackHooks),
    };
}

/** The text of meta/plugin-entries.json. */
export function serialize(entries: readonly CoreEntry[]): string
{
    return `${JSON.stringify({
        generatedBy: 'build-marketplace',
        note: 'Generated by scripts/build-marketplace.mts from meta/recommendations.json + meta/stack-graph.json. Do not edit by hand; run `npm run plugin-manifest`.',
        entries,
    }, null, 2)}\n`;
}
