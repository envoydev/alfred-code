// The hooks of an install: which run on an event, how each is started and what its answer says. Pure.
import {
    BLOCK_STATUS, DEFAULT_LOAD_POINT, INJECTING_EVENT, LOAD_POINT_OF, NAMES, NARROW_MATCHER, NARROW_NAMES, NODE_LINE, NODE_WORDS, NO_MATCHER, SAMPLE_PROMPTS,
    SAMPLE_SOURCES, SAMPLE_TOOLS, SCRIPT_NAME, SHELL_SIGNS, STOP_EVENT, TOOL_EVENT,
} from './constants.mts';
import type { Flag, Hook, HookSource, HookStart, Json, ProbeRun, Row } from './types.mts';

/**
 * Tells whether a hook's matcher takes a value, by the docs' three rules (hooks, the matcher table): `*`, empty or none match
 * all; only letters, digits, `_`, `-`, spaces, `,` and `|` is an exact name or a list split on `|` or `,`; anything else is an
 * UNANCHORED regex, and one that does not compile matches nothing. An event with no matcher support ignores the field.
 * @param matcher - The hook's `matcher`.
 * @param value - What the event fires on: a tool, a source or a seat.
 * @param event - The event, whose own rule may differ.
 * @returns True where the hook runs.
 */
export function matches(matcher: Json, value: string, event = ''): boolean
{
    if (NO_MATCHER.has(event) || matcher === undefined || matcher === null || matcher === '' || matcher === '*') return true;
    const m = String(matcher);
    const narrow = NARROW_MATCHER.has(event);
    if (narrow ? NARROW_NAMES.test(m) : NAMES.test(m)) return m.split(narrow ? /\|/ : /[|,]/).map((x) => x.trim()).includes(value);
    try { return new RegExp(m).test(value); } catch { return false; }
}

/** Lists every hook of the sources in their order, a malformed group left out. */
export function collectHooks(sources: readonly HookSource[]): Hook[]
{
    const out: Hook[] = [];
    for (const { owner, label, map, pluginRoot, pluginData } of sources)
        for (const [event, groups] of Object.entries(map || {}))
            for (const g of Array.isArray(groups) ? groups : [])
                for (const h of (g && Array.isArray(g.hooks) ? g.hooks : []))
                {
                    const args = Array.isArray(h.args) ? h.args.map(String) : null;
                    const script = SCRIPT_NAME.exec([h.command || '', ...(args || [])].join(' '));
                    out.push({ event, matcher: g.matcher, owner, label, type: h.type || 'command', command: h.command || '', args,
                        timeout: h.timeout, script: script ? (script[1] ?? '') : (h.type || 'command'), pluginRoot, pluginData });
                }
    return out;
}

/**
 * Tells how a hook is started, as Claude Code does it.
 * @param hook - The hook.
 * @param projectRoot - What `CLAUDE_PROJECT_DIR` stands for in its line.
 * @returns A plain `node "<script>" [args]` line starts node itself: on Windows a timeout kills only the shell, and the node
 * child it started holds the pipes open until it ends on its own (the gate's Windows leg, 2026-10-16). Exec form (`args` set)
 * starts its command with the args as the vector, no shell (code.claude.com/docs/en/hooks, 'Exec form and shell form'), and
 * `node` there is this node. Any other line is a shell line.
 */
export function startOf(hook: Hook, projectRoot: string): HookStart
{
    const fill = (text: unknown): string => String(text)
        .replace(/\$\{CLAUDE_PLUGIN_ROOT\}/g, hook.pluginRoot || '')
        .replace(/\$\{CLAUDE_PLUGIN_DATA\}/g, hook.pluginData || '')
        .replace(/\$\{?CLAUDE_PROJECT_DIR\}?/g, projectRoot);
    const command = fill(hook.command);
    if (Array.isArray(hook.args)) return { how: command === 'node' ? 'node' : 'command', command, args: hook.args.map(fill) };
    const line = command.trim();
    if (!NODE_LINE.test(line) || SHELL_SIGNS.test(command)) return { how: 'shell', command };
    return { how: 'node', command, args: [...line.slice('node'.length).matchAll(NODE_WORDS)].map((word) => word[1] ?? word[2] ?? '') };
}

/**
 * Reads what a hook answered.
 * @param stdout - Its output: the hook JSON, or text that is injected as it is.
 * @param stderr - Injected beside it on a blocking exit.
 * @param status - Its exit code.
 * @returns The text the session gets and the decision.
 */
export function answerOf(stdout: string, stderr: string, status: number | null): { context: string; decision: string }
{
    let context = '';
    let decision = '';
    try
    {
        const answer = JSON.parse(stdout);
        const specific = answer.hookSpecificOutput || {};
        context = [specific.additionalContext, answer.systemMessage].filter(Boolean).join('\n');
        decision = specific.permissionDecision || answer.decision || '';
    }
    catch { context = stdout; }
    return status === BLOCK_STATUS ? { decision: decision || 'block', context: [context, stderr].filter(Boolean).join('\n') } : { context, decision };
}

/** Flags each event two owners hook on the same tool or source. */
export function sharedEvents(hooks: readonly Hook[]): Flag[]
{
    const shared = new Map<string, string[]>();
    for (const event of new Set(hooks.map((h) => h.event)))
    {
        const samples = TOOL_EVENT.test(event) ? SAMPLE_TOOLS : SAMPLE_SOURCES[event] || [''];
        for (const v of samples)
        {
            const owners = [...new Set(hooks.filter((h) => h.event === event && matches(h.matcher, v, event)).map((h) => h.owner))];
            if (owners.length < 2) continue;
            const key = `${event}\0${owners.sort().join(', ')}`;
            shared.set(key, [...(shared.get(key) || []), v || '(every)']);
        }
    }
    return [...shared].map(([key, hits]) =>
    {
        const [event, owners] = key.split('\0');
        return { kind: 'shared-event', detail: `${event} ${hits.join('|')}: wired by ${owners} - all run in parallel, no order between them` };
    });
}

/** The runs the probe makes, in the order a session meets them; `seat` is the seat its dispatch names. */
export function probeRuns(seat: string, model: string | undefined): ProbeRun[]
{
    return [
        { event: 'SessionStart', value: 'startup', point: 'session-start', payload: { source: 'startup', model } },
        ...SAMPLE_PROMPTS.map((prompt) => ({ event: 'UserPromptSubmit', value: '', point: 'per-turn', payload: { prompt }, label: prompt })),
        { event: 'SubagentStart', value: seat, point: 'seat-dispatch', payload: { agent_type: seat, agent_id: 'surface-seat' } },
        { event: 'PreCompact', value: 'auto', point: 'compaction', payload: { trigger: 'auto', custom_instructions: '' } },
        { event: 'SessionStart', value: 'compact', point: 'compaction', payload: { source: 'compact', model } },
    ];
}

/** The row of a hook that did not run: what it may do on its event, and its timeout. */
export function hookRow(hook: Hook): Row
{
    const can = hook.event === 'PreToolUse' ? 'may deny' : INJECTING_EVENT.test(hook.event) ? 'may inject' : STOP_EVENT.test(hook.event) ? 'may block the stop' : 'may inject';
    const note = `${hook.event}${hook.matcher ? ` ${hook.matcher}` : ''} - ${can}, timeout ${hook.timeout || 'default'}`;
    return { loadPoint: LOAD_POINT_OF[hook.event] || DEFAULT_LOAD_POINT, owner: hook.owner, source: hook.script, chars: 0, note, hook: true };
}
