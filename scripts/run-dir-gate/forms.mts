// Whether a Bash command is one of the walk's own narrow forms on its run dir. Pure: the caller gives the run dir, the
// project dir, the plugin root, the script allowlist and the marker path.
import { ANY_CONTROL_RE, SHELL, OP, KIND, QUOTE, FLAG, WORD, GREP_FLAGS, GREP_QUIET_FLAGS, RM_FLAGS, PIPEFAIL, ANCESTOR_TARGET_RE, PARENT_READ, PLUGIN_READ } from './constants.mts';
import { parse, type Command, type Element, type ShellList, type Token } from './shell.mts';
import { canon, resolveWord, isAbsoluteWord, ancestorOf, isUnder, isStrictlyUnder, sepOf, sameFolded } from './paths.mts';
import { makeState, resolveIn, isTarget, isRunDirFile, type GateContext, type GateState, type ModeShape } from './state.mts';
import { checkArgs, valueAfter, pinsSource, isNodeCall } from './args.mts';
import { withoutTokenPrefix } from './tokens.mts';
import type { Word } from './values.mts';

type PipelineElement = Extract<Element, { kind: typeof KIND.pipeline }>;

const wordAt = (words: readonly Token[], index: number): Token => words[index] as Token;
const onlyCommand = (element: PipelineElement): Command => element.commands[0] as Command;

const isScriptAt = (word: Word, relative: string, base: string, state: GateState): boolean => state.scripts.has(relative.toLowerCase()) && sameFolded(resolveIn(word, base, state) || '', `${state.repoDir}${sepOf(state.win)}${relative.split('/').join(sepOf(state.win))}`);

const isQuotedPattern = (word: Token): boolean => word.quote !== QUOTE.none && word.value !== '' && !word.value.startsWith(FLAG.dash) && !word.label;

function isMainForm(command: Command, base: string, state: GateState): boolean
{
    const [head, ...rest] = command.words as [Token, ...Token[]];
    if (head.quote !== QUOTE.none || command.words.some((word) => word.label)) return false;
    if (head.value === WORD.node) return isNodeCall(rest, base, state);
    if (head.value === WORD.cat) return rest.length > 0 && rest.every((word) => !word.value.startsWith(FLAG.dash) && isRunDirFile(word, base, state));
    if (head.value === WORD.head) return rest.length === 2 && SHELL.headCount.test(wordAt(rest, 0).value) && isRunDirFile(wordAt(rest, 1), base, state);
    if (head.value === WORD.grep) return rest.length === 3 && GREP_FLAGS.has(wordAt(rest, 0).value) && isQuotedPattern(wordAt(rest, 1)) && isRunDirFile(wordAt(rest, 2), base, state);
    return false;
}

function isRemoval(command: Command, base: string, state: GateState): boolean
{
    const [head, flags, dir, marker] = command.words as [Token, Token, Token, Token];
    if (command.words.length !== 4 || command.out || command.err || head.quote !== QUOTE.none || head.value !== WORD.rm || flags.value !== RM_FLAGS) return false;
    return sameFolded(resolveIn(dir, base, state) || '', state.runDir) && state.marker !== null && sameFolded(resolveIn(marker, base, state) || '', state.marker);
}

function isSink(command: Command, base: string, state: GateState): boolean
{
    if (command.out || command.err) return false;
    const [head, ...rest] = command.words as [Token, ...Token[]];
    if (head.quote !== QUOTE.none) return false;
    if (head.value === WORD.tee) return rest.length === 1 && isTarget(wordAt(rest, 0), base, state);
    if (head.value !== WORD.grep) return false;
    return rest.length === 1 ? isQuotedPattern(wordAt(rest, 0)) : rest.length === 2 && GREP_QUIET_FLAGS.has(wordAt(rest, 0).value) && isQuotedPattern(wordAt(rest, 1));
}

const hasLabel = (command: Command): boolean => command.words.some((word) => word.label) || Boolean(command.out && command.out.label);

function isPipeline(element: PipelineElement, base: string, state: GateState): boolean
{
    const [first, ...sinks] = element.commands as [Command, ...Command[]];
    if (element.commands.some(hasLabel)) return false;
    if (wordAt(first.words, 0).quote === QUOTE.none && wordAt(first.words, 0).value === WORD.rm) return element.commands.length === 1 && isRemoval(first, base, state);
    if (!isMainForm(first, base, state)) return false;
    if (sinks.length) return !first.out && sinks.every((sink) => isSink(sink, base, state));
    return !first.out || isTarget(first.out, base, state);
}

const isWords = (element: Element, words: readonly string[]): boolean => element.kind === KIND.pipeline && element.commands.length === 1
    && onlyCommand(element).words.map((word) => word.value).join(SHELL.space) === words.join(SHELL.space) && !onlyCommand(element).out && !onlyCommand(element).err;

// A `cd` element: null when the element is no `cd`, false for one the gate refuses, else where it goes. A child folder is
// `./<dir under cwd>`; a parent read goes up by `..` segments only, and then carries `ancestor`.
function isChangeDir(element: Element, state: GateState): { base: string; ancestor: boolean } | false | null
{
    if (element.kind !== KIND.pipeline || element.commands.length !== 1) return null;
    const command = onlyCommand(element);
    if (hasLabel(command) || command.out || command.err || command.words.length !== 2 || wordAt(command.words, 0).value !== WORD.cd) return null;
    const [, word] = command.words as [Token, Token];
    if (word.quote !== QUOTE.double) return false;
    if (ANCESTOR_TARGET_RE.test(word.value)) return { base: ancestorOf(word.value, state.cwd, state.win), ancestor: true };
    if (!word.value.startsWith(SHELL.childPrefix)) return false;
    const resolved = resolveWord(word.value, state.cwd, state.win);
    return resolved && isUnder(resolved, state.cwd, state.win) ? { base: resolved, ancestor: false } : false;
}

// The installer as a read of the parent: `update ... --installed-only --print-plan` over this run's snapshot, its read-back
// written under the run dir. Nothing else of the installer passes.
function isInstallerRead(command: Command, base: string, state: GateState): boolean
{
    const args = command.words.slice(2);
    if (wordAt(args, 0).value !== WORD.update || !pinsSource(args, base, state)) return false;
    if (!PARENT_READ.required.every((flag) => args.some((word) => word.value === flag))) return false;
    const planOut = valueAfter(args, PARENT_READ.planOut);
    if (!planOut || !isTarget(planOut, base, state)) return false;
    if (command.out && !isTarget(command.out, base, state)) return false;
    return checkArgs(state.scripts.get(PARENT_READ.installer) as Map<string, ModeShape>, args, base, state) !== null;
}

// The one command a parent read may run in the folder above: the scope read, or the installer as a read.
function isParentRead(element: Element, base: string, state: GateState): boolean
{
    if (element.kind !== KIND.pipeline || element.commands.length !== 1) return false;
    const command = onlyCommand(element);
    const [head, script, ...rest] = command.words as [Token, Token?, ...Token[]];
    if (hasLabel(command) || head.quote !== QUOTE.none || head.value !== WORD.node || !script) return false;
    if (isScriptAt(script, PARENT_READ.stamp, base, state))
        return rest.length === 2 && wordAt(rest, 0).value === WORD.scope && wordAt(rest, 1).value === WORD.here && !command.out && !command.err;
    return isScriptAt(script, PARENT_READ.installer, base, state) && rest.length > 0 && isInstallerRead(command, base, state);
}

function isGroup(list: ShellList, state: GateState): boolean
{
    const { elements, seps } = list;
    let base = state.cwd;
    let from = 0;
    const moved = isChangeDir(elements[0] as Element, state);
    if (moved === false) return false;
    if (moved)
    {
        if (elements.length < 2 || seps[0] !== OP.and) return false;
        if (moved.ancestor) return elements.length === 2 && isParentRead(elements[1] as Element, moved.base, state);
        base = moved.base;
        from = 1;
    }
    return elements.slice(from).every((element) => element.kind === KIND.pipeline && isPipeline(element, base, state));
}

function isEchoTail(element: Element): boolean
{
    if (element.kind !== KIND.pipeline || element.commands.length !== 1) return false;
    const { words, out, err } = onlyCommand(element);
    return !out && !err && words.length === 2 && wordAt(words, 0).quote === QUOTE.none && wordAt(words, 0).value === WORD.echo && Boolean(wordAt(words, 1).label);
}

export function approvesForms(call: unknown, ctx: GateContext | undefined): boolean
{
    if (typeof call !== 'string' || !ctx || typeof ctx.runDir !== 'string' || typeof ctx.cwd !== 'string' || typeof ctx.pluginRoot !== 'string') return false;
    const command = withoutTokenPrefix(call, ctx);
    if (command === null) return false;
    const text = command.replace(SHELL.trailingNewlines, '');
    if (!text || ANY_CONTROL_RE.test(text)) return false;
    const list = parse(text);
    if (!list) return false;
    const state = makeState(ctx);
    let { elements } = list;
    const { seps } = list;
    let first = 0;
    if (elements.length > 1 && isWords(elements[0] as Element, PIPEFAIL) && seps[0] === OP.semi) first = 1;
    if (elements.length - first > 1 && isEchoTail(elements[elements.length - 1] as Element) && seps[seps.length - 1] === OP.semi) elements = elements.slice(0, -1);
    const body = elements.slice(first);
    return body.length > 0 && body.every((element) => (element.kind === KIND.group ? isGroup(element.list, state) : isPipeline(element, state.cwd, state)));
}

// A `cat` of double-quoted `.md` files under the plugin's own `setup-plugin` folder, nothing else: no flag, no redirect, no second command. It names
// no run dir, so the verdict asks for it apart from `approvesForms`.
export function approvesPluginRead(command: unknown, ctx: GateContext | undefined): boolean
{
    if (typeof command !== 'string' || !ctx || typeof ctx.pluginRoot !== 'string' || ctx.pluginRoot === '') return false;
    const text = command.replace(SHELL.trailingNewlines, '');
    if (!text || ANY_CONTROL_RE.test(text)) return false;
    const list = parse(text);
    if (!list || list.elements.length !== 1) return false;
    const [element] = list.elements as [Element];
    if (element.kind !== KIND.pipeline || element.commands.length !== 1) return false;
    const { words, out, err } = onlyCommand(element);
    const [head, ...files] = words as [Token, ...Token[]];
    if (out || err || head.quote !== QUOTE.none || head.value !== WORD.cat || files.length === 0) return false;
    const win = SHELL.driveStart.test(ctx.pluginRoot);
    const folder = canon(`${ctx.pluginRoot}${sepOf(win)}${PLUGIN_READ.dir}`, win);
    return files.every((word) =>
    {
        if (word.quote !== QUOTE.double || word.label || word.value.startsWith(FLAG.dash) || !isAbsoluteWord(word.value, win)) return false;
        const file = resolveWord(word.value, folder, win);
        return Boolean(file) && isStrictlyUnder(file, folder, win) && (file as string).toLowerCase().endsWith(PLUGIN_READ.suffix);
    });
}
