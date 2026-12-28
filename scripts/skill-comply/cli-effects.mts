// What the skill-comply command line reads: the transcripts, the handed stack source, the clock and the temp folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadExpectation } from './effects.mts';
import { grade } from './graders.mts';
import type { ArmGrades, GradeResult } from './types.mts';

export const readTranscript = (file: string): string => fs.readFileSync(file, 'utf8');

// One arm's grades from a replay --out dir; a missing or empty transcript is no grade.
export function gradeArm(dir: string, skills: string[], levels: string[]): ArmGrades
{
    const grades: ArmGrades = {};
    for (const skill of skills)
    {
        const exp = loadExpectation(skill).data;
        for (const level of levels)
        {
            const f = path.join(dir, skill, level, 'transcript.jsonl');
            let r: GradeResult | null = null;
            if (fs.existsSync(f)) r = grade(exp, fs.readFileSync(f, 'utf8'), { level });
            grades[`${skill}/${level}`] = r && r.events > 0 ? r : null;
        }
    }
    return grades;
}

/** A folder of its own under the temp folder, named by the time. */
export const freshOut = (): string => path.join(os.tmpdir(), `skill-comply-${new Date().toISOString().replace(/[:.]/g, '-')}`);
