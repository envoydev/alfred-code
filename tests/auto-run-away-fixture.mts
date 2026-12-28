// One question under a saved presence word, judged by what the hook did with it. Every shape is made up.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { DECIDE, PARK_LEAD, TMP, answers, decision, live, reason, send, type Project, type Question } from './auto-run-asks-fixture.mts';
import { transcript } from './auto-run-fixture.mts';
import { AWAY_COMMIT_TEXT, HOLD_TEXT } from '../stack/hooks/guard-stop-contract-auto-ask-constants.mts';

export type Verdict = 'answered' | 'parked' | 'decided' | 'covered' | 'hold' | 'user' | 'shown';
export type Row = readonly [question: string, pick: string, expected: Verdict, description?: string];

let seq = 0;
function held(word: string): { p: Project; sid: string }
{
    const sid = `aw${++seq}`;
    const p = live(sid);
    fs.mkdirSync(path.join(p.root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(p.root, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_AUTO_RUN: '1', ...(word ? { ALFRED_CODE_AUTO_RUN_PRESENCE: word } : {}) } }));
    return { p, sid };
}
export const picked = (question: string, pick: string, description = 'd'): Question => ({ question, header: 'H', multiSelect: false,
    options: [{ label: `${pick} (Recommended)`, description }, { label: 'Something else', description: 'd' }] });
export function verdict(r: { stdout: string }): Verdict
{
    if (answers(r)) return 'answered';
    const text = reason(r);
    if (text.startsWith(PARK_LEAD)) return 'parked';
    if (text === DECIDE) return 'decided';
    if (text.startsWith(AWAY_COMMIT_TEXT)) return 'covered';
    if (text === HOLD_TEXT) return 'hold';
    if (text.includes('a step only the user can do')) return 'user';
    return decision(r) === undefined ? 'shown' : assert.fail(r.stdout);
}
export function ask(questions: Question[], word = 'away'): { r: { stdout: string }; p: Project; sid: string }
{
    const { p, sid } = held(word);
    return { r: send(p, sid, questions, transcript(TMP)), p, sid };
}
// every row is judged before the suite fails, so one run shows each wrong verdict
export function judge(rows: readonly Row[], word = 'away'): void
{
    const wrong: string[] = [];
    for (const [question, pick, expected, description] of rows)
    {
        const got = verdict(ask([picked(question, pick, description)], word).r);
        if (got !== expected) wrong.push(`${question} | ${pick}${description ? ` | D: ${description}` : ''}: ${got}, wants ${expected}`);
    }
    assert.deepStrictEqual(wrong, []);
}
