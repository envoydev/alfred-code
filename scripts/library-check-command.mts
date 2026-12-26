#!/usr/bin/env node
// What the project's LIBRARY copies look like against the stamp that wrote them and the stack
// that is running now. Read-only; validate and status paste its rows, the stale line is theirs too.
//
//   node scripts/library-check.js --project <root> [--source <dir>] [--config-dir <dir>] [--json]
//
//   drift   - the copy differs from the hash the stamp recorded: edited in the project
//   missing - the stamp lists it, the project has no copy
//   behind  - the running stack ships a different version of it: /alfred-code:update takes it
//   stale   - the stamp's release is older than the running stack's (plugins update themselves,
//             library copies only move on /alfred-code:update); a stamp from before 2.1.0 (no
//             `seats-route:`) under a stack at or past it also names the move - every skill into the
//             project, every seat a linked library copy - since until the update the house skills are not here
//   blocked - a skill set to 'off' or 'user-invocable-only' in skillOverrides that a rule copy still sends
//             the model to (a backticked name): that Skill call fails
//   native-rule-*, link-*, seat-deny-left, exclude-drift, agents-shared-repo - the project against the layered layout
//             (library-check/): a native rule file, a store link, a leftover seat deny, a child's excludes. Every row fails the
//             check but native-rule-unmarked and agents-shared-repo, which are notes: named, never counted.
//   unrecorded - (with --source) a skill folder the stamp does not record whose heading the stack has shipped
//             under that name: a copy made before the stamp recorded skills; /alfred-code:update takes it over
//
// T16 (R29): every scope's stamp and library copies live in the PROJECT - `--config-dir` names the
// account dir only for the shadow check below. `--scope` is gone - an install never puts either in
// the account dir, whatever scope it was made at.
//
// Exit 1 on any finding, 0 when clean - and 0 with 'no library stamp' when the stamp has no library
// lines (an older release, a project the stack never installed): nothing to check.
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { blockingStdio } from '../stack/hooks/hook-prelude.mts';
import { ageOf, blockedRows, copyRows, refusedSkills } from './library-check/copy-rows.mts';
import { copyFacts, isSkillName, layoutFacts, ruleTexts, seatsRouteOf, skillOverrides, sourceVersionOf, stampOf, unrecordedSkills, workspaceEnv } from './library-check/effects.mts';
import { layoutRows } from './library-check/layout-rows.mts';
import { findingsIn, reportLines } from './library-check/report.mts';
import type { CheckInput, CheckResult } from './library-check/types.mts';

const ENTRY_FILE = fileURLToPath(new URL('./library-check.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

export function check({ project, source, configDir }: CheckInput): CheckResult | null
{
    const { own, stamp } = stampOf(project);
    if (!stamp) return null;
    const overrides = skillOverrides(project);
    const sourceVersion = sourceVersionOf(source);
    const { facts, invalid } = copyFacts({ project, source, configDir, stamp });
    const refused = refusedSkills(overrides, isSkillName(project));
    return {
        version: stamp.version,
        sourceVersion,
        rows: copyRows(facts, overrides),
        invalid,
        ...ageOf({ version: stamp.version, sourceVersion, seatsRoute: seatsRouteOf(own) }),
        blocked: refused.length ? blockedRows(refused, ruleTexts(project, stamp)) : [],
        unrecorded: unrecordedSkills({ project, source, own, stamp }),
        layout: layoutRows(layoutFacts({ project, source, own, stamp, env: workspaceEnv(configDir) })),
    };
}

function main(argv: string[]): number
{
    const arg = (flag: string): string | null | undefined => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : null; };
    const project = path.resolve(arg('--project') || '.');
    const source = arg('--source');
    const configDir = arg('--config-dir');
    const res = check({ project, source: source ? path.resolve(source) : null, configDir });
    if (!res) { console.log('library: no library stamp - nothing to check'); return 0; }
    if (argv.includes('--json')) console.log(JSON.stringify(res));
    else for (const line of reportLines(res, configDir)) console.log(line);
    return findingsIn(res) ? 1 : 0;
}

if (IS_MAIN)
{
    blockingStdio();
    process.exit(main(process.argv.slice(2)));
}
