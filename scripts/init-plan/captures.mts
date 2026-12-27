// The capture rows: which awareness parts run here, and the path each is read from.
import path from 'node:path';
import { isInside } from '../core/paths.mts';
import { CAPTURE, CAPTURES } from './constants.mts';
import type { Capture, CaptureRow, Inventory } from './types.mts';

/**
 * How the plan prints a path: from the project inside it, absolute outside it, and with forward slashes either way, since init
 * reads the plan through Bash, where a backslash is an escape.
 * @param pathApi - The path module of the platform the paths are from.
 */
export function shownPath(root: string, file: string, pathApi: typeof path = path): string
{
    const relative = pathApi.relative(root, file);
    return (isInside(root, file, pathApi) ? relative : file).split(pathApi.sep).join('/');
}

/** What the rows are judged from: the inventory, the docs folder, the bare-workspace verdict and two reads of the disk. */
interface CaptureFacts
{
    inv: Inventory;
    root: string;
    docs: string;
    /** A workspace root with no repository of its own: each child captures its own code. */
    isBareWorkspace: boolean;
    exists: (file: string) => boolean;
    /** The skill's SKILL.md, undefined where neither the project nor the plugin has it. */
    skillFile: (skill: string) => string | undefined;
}

function skipReason({ skill, seat }: Capture, { inv, isBareWorkspace }: CaptureFacts): string | null
{
    const isOff = (item: string): boolean => (inv.left_out || []).includes(item);
    if (!(inv.skills || []).includes(skill) || isOff(`skill ${skill}`)) return 'the skill is not installed';
    if (!seat) return null;
    if (isBareWorkspace) return 'a workspace root with no repository of its own - each child captures its own';
    if (isOff(`agent ${seat}`)) return `its seat ${seat} is switched off`;
    return (inv.agents || []).includes(seat) ? null : `its seat ${seat} is not installed`;
}

function captureRow(capture: Capture, facts: CaptureFacts): CaptureRow
{
    const { skill, topic } = capture;
    const skipped = skipReason(capture, facts);
    if (skipped) return { skill, topic, state: CAPTURE.skip, detail: skipped };
    const output = capture.output?.(facts.docs);
    if (output && facts.exists(path.join(facts.root, output))) return { skill, topic, state: CAPTURE.done, detail: `${output} exists` };
    const file = facts.skillFile(skill);
    return file === undefined
        ? { skill, topic, state: CAPTURE.skip, detail: 'its SKILL.md is in neither the project nor the plugin' }
        : { skill, topic, state: CAPTURE.run, detail: `read ${shownPath(facts.root, file)}` };
}

/** One row per capture part, in the order they run. */
export const captureRows = (facts: CaptureFacts): CaptureRow[] => CAPTURES.map((capture) => captureRow(capture, facts));
