// guard-cross-write-deny-rules.test.mts - item 9 of the deferred-limits plan: a shell copy or move, and a filesystem-server write,
// into a folder an `Edit(...)` deny rule names ASKS (the deny rule stops only Claude's edit tools; under acceptEdits `cp` and `mv`
// run unasked). The Write / Edit route is left to Claude Code's own deny, so it is pinned as unchanged here.
// Each case builds its own workspace from this tree (a root and a joined child, so the child's .claude/settings.local.json holds the
// installer's own deny rows) and runs the guard alone inside it; each `test` below reads its own outcome.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { GUARD, git } from './cross-read-fixture.mts';
import { acct, at, join, scenario } from './install-workspace-fixture.mts';
import { askText, blockText, isolateHookSuite, scrubbed, verdictOf } from '../scripts/hook-test-env.mts';
import { POSIX_ONLY } from '../scripts/seed-sandbox.mts';
import { realLong } from '../scripts/test-paths.mts';
import { editDenyRule } from '../scripts/install/workspace-access.mts';
import * as layoutLib from '../stack/hooks/layout.mts';

// The suite's own temp root - TMPDIR, TEMP and TMP for the suite and every guard it spawns, removed after the run - by its long real name.
const TMP = realLong(isolateHookSuite({ ownTmp: true }).tmp);

// A bare project for a case that needs no workspace (item 10): a git repository whose .claude/settings.local.json holds no rule.
function project(): string {
  const dir = realLong(fs.mkdtempSync(path.join(TMP, 'proj-')));
  git(dir, 'init', '-q');
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude', 'settings.local.json'), '{}\n');
  return dir;
}

// Appends one deny row to <dir>/.claude/settings.local.json and keeps what the file holds (in a joined child, the installer's
// own rows). A missing file starts empty; a file that does not parse throws, so a case never overwrites its own garbage.
function writeDeny(dir: string, rule: string): void {
  const file = path.join(dir, '.claude', 'settings.local.json');
  const data: { permissions?: { deny?: string[] } } = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  data.permissions = { ...data.permissions, deny: [...(data.permissions?.deny ?? []), rule] };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

// Runs GUARD as <dir>'s hook: cwd and CLAUDE_PROJECT_DIR the project, session 'dr', and an account folder under TMP, so no real
// ~/.claude/settings.json is read. A workspace case passes `acct(work)` (the fixture's account folder and ALFRED_CODE_WORKSPACE) as env.
function runGuard(dir: string, payload: Record<string, unknown>, env: Record<string, string> = {}): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [GUARD], {
    cwd: dir, encoding: 'utf8',
    env: { ...scrubbed(), CLAUDE_PROJECT_DIR: dir, CLAUDE_CONFIG_DIR: path.join(TMP, 'acct'), ...env },
    input: JSON.stringify({ hook_event_name: 'PreToolUse', cwd: dir, session_id: 'dr', ...payload }),
  });
}

// The folder the guard under test runs from: its own hooks folder, as the guard reads it.
const OWN_HOOKS = realLong(path.dirname(GUARD));
const UID = typeof process.getuid === 'function' ? process.getuid() : null;
const RULE_SHAPE = /Edit\(/;
const LOCAL = '.claude/settings.local.json';

interface Ctx { work: string, root: string, child: string, env: Record<string, string> }
interface Outcome { run?: SpawnSyncReturns<string>, error?: unknown }
interface Case { name: string, posix?: boolean, darwin?: boolean, run: (c: Ctx) => SpawnSyncReturns<string> }

const bash = (command: string) => ({ tool_name: 'Bash', tool_input: { command } });
const fsTool = (tool: string, input: Record<string, unknown>) => ({ tool_name: `mcp__fs__${tool}`, tool_input: input });
const shown = (r: SpawnSyncReturns<string>) => `stdout: ${r.stdout} stderr: ${r.stderr}`;
const guardAt = (c: Ctx, payload: Record<string, unknown>) => runGuard(c.child, payload, c.env);
const localFile = (c: Ctx) => path.join(c.child, LOCAL);

// Runs `fn` with <file> holding `text` (null removes it), then puts the file back exactly as it was.
function withFile<T>(file: string, text: string | null, fn: () => T): T {
  const before = fs.existsSync(file) ? fs.readFileSync(file) : null;
  try {
    if (text === null) fs.rmSync(file, { force: true });
    else { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }
    return fn();
  } finally {
    if (before === null) fs.rmSync(file, { force: true });
    else fs.writeFileSync(file, before);
  }
}
const jsonOf = (file: string): Record<string, unknown> => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {});
const memoryOf = (c: Ctx): string => layoutLib.memoryDirsOf(c.root, { env: c.env })[0] as string;
const storeSkills = (c: Ctx): string => { const dir = path.join(c.root, '.alfred', 'stack', 'skills'); fs.mkdirSync(dir, { recursive: true }); return dir; };
function ensureLink(c: Ctx, name: string, target: string): void {
  const link = path.join(c.child, name);
  if (!fs.existsSync(link)) fs.symlinkSync(target, link, 'dir');
}

const CASES: Case[] = [
  { name: 'cp into the root\'s .claude/skills/<s>/', run: (c) => guardAt(c, bash(`cp x ${c.root}/.claude/skills/s/SKILL.md`)) },
  { name: 'mv into the same folder', run: (c) => guardAt(c, bash(`mv x ${c.root}/.claude/skills/s/SKILL.md`)) },
  { name: 'cp to the root\'s own source folder', run: (c) => guardAt(c, bash(`cp x ${c.root}/src/x.txt`)) },
  { name: 'target at the store root', run: (c) => guardAt(c, bash(`cp -r d ${c.root}/.alfred/stack`)) },
  { name: 'one folder in', run: (c) => guardAt(c, bash(`cp x ${c.root}/.alfred/stack/skills/x`)) },
  { name: 'a sibling outside', run: (c) => guardAt(c, bash(`cp x ${c.root}/.alfred/stack-other/x`)) },
  { name: 'the user\'s own deny row', run: (c) => withFile(localFile(c), fs.readFileSync(localFile(c), 'utf8'), () => {
    writeDeny(c.child, editDenyRule(path.join(c.root, 'private')));
    return guardAt(c, bash(`cp x ${c.root}/private/x`));
  }) },
  { name: 'darwin: the user\'s deny row, an absent folder spelled in another case', darwin: true, run: (c) => withFile(localFile(c), fs.readFileSync(localFile(c), 'utf8'), () => {
    writeDeny(c.child, editDenyRule(path.join(c.root, 'private')));
    return guardAt(c, bash(`cp x ${c.root}/PRIVATE/x`));
  }) },
  { name: 'a single-slash rule reads as an absolute folder', run: (c) => withFile(localFile(c), fs.readFileSync(localFile(c), 'utf8'), () => {
    writeDeny(c.child, `Edit(${c.root}/private/**)`);
    return guardAt(c, bash(`cp x ${c.root}/private/x`));
  }) },
  // an interpreter's path argument is judged only where the path exists, so each case plants its file
  { name: 'an interpreter path argument into the store', run: (c) => { fs.mkdirSync(`${c.root}/.claude/skills/s`, { recursive: true }); fs.writeFileSync(`${c.root}/.claude/skills/s/x`, ''); return guardAt(c, bash(`python3 s.py ${c.root}/.claude/skills/s/x`)); } },
  { name: 'an interpreter path argument beside the store', run: (c) => { fs.mkdirSync(`${c.root}/src`, { recursive: true }); fs.writeFileSync(`${c.root}/src/x.txt`, ''); return guardAt(c, bash(`python3 s.py ${c.root}/src/x.txt`)); } },
  // an absolute or `..` word that lands under a rule's folder asks whether or not the path exists: a script creates its output, so the new file is the common shape
  { name: 'an interpreter path argument naming a new file in the store', run: (c) => guardAt(c, bash(`python3 gen.py ${c.root}/.claude/skills/s/NEW.md`)) },
  { name: 'an interpreter path argument naming a new file in the store, spelled with ..', run: (c) => guardAt(c, bash(`python3 gen.py ${c.root}/src/../.claude/skills/s/NEW.md`)) },
  { name: 'an interpreter value flag naming a new file in the store', run: (c) => guardAt(c, bash(`python3 gen.py --out=${c.root}/.claude/skills/s/NEW.md`)) },
  { name: 'an interpreter path argument naming a new file beside the store', run: (c) => guardAt(c, bash(`python3 gen.py ${c.root}/src/NEW.txt`)) },
  { name: 'an interpreter code string naming the store', run: (c) => guardAt(c, bash(`python3 -c "print('${c.root}/.claude/skills/s/NEW.md')"`)) },
  // post-loop: a relative word after a cd out of the project or through a project link, the first word after -m, an attached -o<path>, and an unknown anchor
  { name: 'an interpreter relative new file after a cd to the workspace root', run: (c) => guardAt(c, bash(`cd ${c.root} && python3 gen.py .claude/skills/s/NEW.md`)) },
  { name: 'an interpreter relative new file through a project link into the store', posix: true, run: (c) => { ensureLink(c, 'lnk', storeSkills(c)); return guardAt(c, bash('python3 gen.py lnk/NEW.md')); } },
  { name: 'an interpreter module run with a new file in the store as its argument', run: (c) => guardAt(c, bash(`python3 -m tool ${c.root}/.claude/skills/s/NEW.md`)) },
  { name: 'an interpreter attached short value naming a new file in the store', run: (c) => guardAt(c, bash(`python3 gen.py -o${c.root}/.claude/skills/s/NEW.md`)) },
  { name: 'an interpreter new file in the store after a cd to an unassigned variable', run: (c) => guardAt(c, bash(`cd "$UNSET_DIR" && python3 gen.py ${c.root}/.claude/skills/s/NEW.md`)) },
  { name: 'an interpreter relative new file beside the store after a cd to the workspace root', run: (c) => guardAt(c, bash(`cd ${c.root} && python3 gen.py src/NEW.txt`)) },
  { name: 'an interpreter attached code string naming the store', run: (c) => guardAt(c, bash(`python3 -c'print("${c.root}/.claude/skills/s/NEW.md")'`)) },
  // NEW-5: the script an interpreter runs from the guards' own folder (the sensitive-data runner) is no write and passes where a rule names that folder -
  // a project that denies Edit on its installed hooks folder must not be asked for each run of the plugin's own runner. A path ARGUMENT into the folder,
  // and a script of any other denied folder, ask.
  { name: 'the script from the guards\' own folder, a rule naming that folder', run: (c) => withFile(localFile(c), fs.readFileSync(localFile(c), 'utf8'), () => {
    writeDeny(c.child, editDenyRule(OWN_HOOKS));
    return guardAt(c, bash(`node ${OWN_HOOKS}/guard-cross-project-write.js`));
  }) },
  { name: 'a path argument into the guards\' own folder, a rule naming that folder', run: (c) => withFile(localFile(c), fs.readFileSync(localFile(c), 'utf8'), () => {
    writeDeny(c.child, editDenyRule(OWN_HOOKS));
    return guardAt(c, bash(`node ${OWN_HOOKS}/guard-cross-project-write.js ${OWN_HOOKS}/layout.mts`));
  }) },
  // N7: the word after `-m <module>` is an argument, not the script: a NEW file in the hooks folder there asks, and so does an existing hook file
  { name: 'a module run with a new file in the guards\' own folder as its argument, a rule naming that folder', run: (c) => withFile(localFile(c), fs.readFileSync(localFile(c), 'utf8'), () => {
    writeDeny(c.child, editDenyRule(OWN_HOOKS));
    return guardAt(c, bash(`python3 -m tool ${OWN_HOOKS}/NEW.md`));
  }) },
  { name: 'a module run with an existing hook file as its argument, a rule naming that folder', run: (c) => withFile(localFile(c), fs.readFileSync(localFile(c), 'utf8'), () => {
    writeDeny(c.child, editDenyRule(OWN_HOOKS));
    return guardAt(c, bash(`python3 -m tool ${OWN_HOOKS}/layout.mts`));
  }) },
  { name: 'an attached module option with an existing hook file as its argument, a rule naming that folder', run: (c) => withFile(localFile(c), fs.readFileSync(localFile(c), 'utf8'), () => {
    writeDeny(c.child, editDenyRule(OWN_HOOKS));
    return guardAt(c, bash(`python3 -mtool ${OWN_HOOKS}/layout.mts`));
  }) },
  { name: 'a perl module option before the script from the guards\' own folder, a rule naming that folder', run: (c) => withFile(localFile(c), fs.readFileSync(localFile(c), 'utf8'), () => {
    writeDeny(c.child, editDenyRule(OWN_HOOKS));
    return guardAt(c, bash(`perl -mstrict ${OWN_HOOKS}/layout.mts`));
  }) },
  { name: 'a new script in the guards\' own folder, a rule naming that folder', run: (c) => withFile(localFile(c), fs.readFileSync(localFile(c), 'utf8'), () => {
    writeDeny(c.child, editDenyRule(OWN_HOOKS));
    return guardAt(c, bash(`node ${OWN_HOOKS}/NEW-script.js`));
  }) },
  { name: 'the script of another folder, a rule naming that folder', run: (c) => withFile(localFile(c), fs.readFileSync(localFile(c), 'utf8'), () => {
    fs.mkdirSync(path.join(c.root, 'private'), { recursive: true });
    fs.writeFileSync(path.join(c.root, 'private', 's.js'), '');
    writeDeny(c.child, editDenyRule(path.join(c.root, 'private')));
    return guardAt(c, bash(`node ${c.root}/private/s.js`));
  }) },
  // A rule naming a link's own path, read while that link is seeded as the place of one target: the cache must hold the folder the rule means, not the link's place.
  { name: 'rm of a link a rule names by its own path', posix: true, run: (c) => withFile(localFile(c), fs.readFileSync(localFile(c), 'utf8'), () => {
    fs.mkdirSync(path.join(c.root, 'private'), { recursive: true });
    fs.symlinkSync(path.join(c.root, 'private'), path.join(c.root, 'lnk2'), 'dir');
    writeDeny(c.child, editDenyRule(path.join(c.root, 'lnk2')));
    return guardAt(c, bash(`rm ${c.root}/lnk2`));
  }) },
  { name: 'rm of a link, then a cp into the folder a rule names by that link', posix: true, run: (c) => withFile(localFile(c), fs.readFileSync(localFile(c), 'utf8'), () => {
    fs.mkdirSync(path.join(c.root, 'private'), { recursive: true });
    fs.symlinkSync(path.join(c.root, 'private'), path.join(c.root, 'lnk2'), 'dir');
    writeDeny(c.child, editDenyRule(path.join(c.root, 'lnk2')));
    return guardAt(c, bash(`rm ${c.root}/lnk2; cp x ${c.root}/private/y`));
  }) },
  { name: 'filesystem-server write into the store', run: (c) => guardAt(c, fsTool('write_file', { path: `${c.root}/.claude/skills/s/SKILL.md`, content: 'x' })) },
  { name: 'filesystem-server move into the store', run: (c) => guardAt(c, fsTool('move_file', { source: `${c.child}/x`, destination: `${c.root}/.claude/skills/s/SKILL.md` })) },
  { name: 'Write tool into the store', run: (c) => guardAt(c, { tool_name: 'Write', tool_input: { file_path: `${c.root}/.claude/skills/s/SKILL.md`, content: 'x' } }) },
  { name: 'garbage, a write into a member root', run: (c) => withFile(localFile(c), 'not json', () => guardAt(c, bash(`cp x ${c.root}/src/x.txt`))) },
  { name: 'garbage, a scratchpad write', posix: true, run: (c) => withFile(localFile(c), 'not json', () => guardAt(c, bash(`cp x /tmp/claude-${UID}/xw/dr/x.txt`))) },
  // The scratchpad pair: the SAME unreadable settings file and the SAME two grants (the harness scratch root and a plain folder); only the
  // target differs. The scratch root is an allow root, so the write into it passes although a grant names it; the same write into the other
  // granted folder asks. Without the allow-root exclusion the first write would ask too.
  ...([['a scratchpad write', `/tmp/claude-${UID}/xw/dr/x.txt`], ['a write into the other granted folder', `${TMP}/granted/x`]] as const).map(([what, target]): Case => ({
    name: `garbage and two grants, ${what}`, posix: true, run: (c) => {
      const settings = path.join(c.child, '.claude', 'settings.json');
      const granted = { ...jsonOf(settings), permissions: { additionalDirectories: [`/tmp/claude-${UID}`, path.join(TMP, 'granted')] } };
      return withFile(settings, `${JSON.stringify(granted)}\n`, () => withFile(localFile(c), 'not json', () => guardAt(c, bash(`cp x ${target}`))));
    },
  })),
  { name: 'garbage, a write into a granted folder', run: (c) => {
    const settings = path.join(c.child, '.claude', 'settings.json');
    const granted = { ...jsonOf(settings), permissions: { additionalDirectories: [path.join(TMP, 'granted')] } };
    return withFile(settings, `${JSON.stringify(granted)}\n`, () => withFile(localFile(c), 'not json', () => guardAt(c, bash(`cp x ${TMP}/granted/x`))));
  } },
  { name: 'garbage, write inside the child', run: (c) => withFile(localFile(c), 'not json', () => guardAt(c, bash('cp x sub/y.txt'))) },
  { name: 'relative write through the child\'s own link', posix: true, run: (c) => {
    fs.mkdirSync(path.join(c.root, '.claude', 'skills', 'ln'), { recursive: true });
    fs.mkdirSync(path.join(c.child, '.claude', 'skills'), { recursive: true });
    fs.symlinkSync(path.join(c.root, '.claude', 'skills', 'ln'), path.join(c.child, '.claude', 'skills', 'ln'), 'dir');
    return guardAt(c, bash('cp x .claude/skills/ln/SKILL.md'));
  } },
  { name: 'relative write to a plain file in the child', run: (c) => {
    fs.mkdirSync(path.join(c.child, '.claude', 'skills', 'own'), { recursive: true });
    return guardAt(c, bash('cp x .claude/skills/own/SKILL.md'));
  } },
  { name: 'a write into a member\'s memory, absolute', run: (c) => guardAt(c, bash(`cp x ${memoryOf(c)}/note.md`)) },
  { name: 'a write into a member\'s memory, relative through a link', posix: true, run: (c) => {
    fs.mkdirSync(memoryOf(c), { recursive: true });
    fs.symlinkSync(memoryOf(c), path.join(c.child, 'mem'), 'dir');
    return guardAt(c, bash('cp x mem/note.md'));
  } },
  { name: 'empty file', run: (c) => withFile(localFile(c), '', () => guardAt(c, bash(`cp x ${c.root}/src/x.txt`))) },
  { name: 'whitespace-only file', run: (c) => withFile(localFile(c), '  \n', () => guardAt(c, bash(`cp x ${c.root}/src/x.txt`))) },
  { name: 'missing file', run: (c) => withFile(localFile(c), null, () => guardAt(c, bash(`cp x ${c.root}/.claude/skills/s/SKILL.md`))) },
  { name: 'missing file, the rule in the project settings.json', run: (c) => {
    const rule = editDenyRule(path.join(c.root, '.claude', 'skills'));
    return withFile(localFile(c), null, () => withFile(path.join(c.child, '.claude', 'settings.json'), JSON.stringify({ permissions: { deny: [rule] } }), () => guardAt(c, bash(`cp x ${c.root}/.claude/skills/s/SKILL.md`))));
  } },
  { name: 'missing file, the rule in the account settings.json', run: (c) => {
    const rule = editDenyRule(path.join(c.root, '.claude', 'skills'));
    return withFile(localFile(c), null, () => withFile(path.join(c.env.CLAUDE_CONFIG_DIR as string, 'settings.json'), JSON.stringify({ permissions: { deny: [rule] } }), () => guardAt(c, bash(`cp x ${c.root}/.claude/skills/s/SKILL.md`))));
  } },
  // A link of the child's own into a store or a member's memory: a command that only removes or replaces the LINK touches the link, not what it points at.
  { name: 'rm of a link into the store', posix: true, run: (c) => { ensureLink(c, 'lnk', storeSkills(c)); return guardAt(c, bash('rm lnk')); } },
  { name: 'rm -f of a link into the store', posix: true, run: (c) => { ensureLink(c, 'lnk', storeSkills(c)); return guardAt(c, bash('rm -f lnk')); } },
  { name: 'unlink of a link into the store', posix: true, run: (c) => { ensureLink(c, 'lnk', storeSkills(c)); return guardAt(c, bash('unlink lnk')); } },
  { name: 'ln -sfn replacing a link into the store', posix: true, run: (c) => { ensureLink(c, 'lnk', storeSkills(c)); return guardAt(c, bash(`ln -sfn ${storeSkills(c)} lnk`)); } },
  { name: 'ln -sf (no -n) through a link into the store', posix: true, run: (c) => { ensureLink(c, 'lnk', storeSkills(c)); return guardAt(c, bash(`ln -sf x lnk`)); } },
  { name: 'cp through the same link', posix: true, run: (c) => { ensureLink(c, 'lnk', storeSkills(c)); return guardAt(c, bash('cp x lnk/SKILL.md')); } },
  { name: 'rm of a link with a trailing slash follows it', posix: true, run: (c) => { ensureLink(c, 'lnk', storeSkills(c)); return guardAt(c, bash('rm -r lnk/')); } },
  { name: 'rm of a link to a member\'s memory', posix: true, run: (c) => { fs.mkdirSync(memoryOf(c), { recursive: true }); ensureLink(c, 'mem', memoryOf(c)); return guardAt(c, bash('rm mem')); } },
  { name: 'unlink by the absolute spelling of a link into the store', posix: true, run: (c) => { ensureLink(c, 'lnk', storeSkills(c)); return guardAt(c, bash(`unlink ${c.child}/lnk`)); } },
  // A link-only target (rm, unlink, ln -sfn) is judged where the link lives for THAT target only; a later write through the same link in the command is judged by its real path.
  ...([
    ['sfn then cp x lnk/', (c: Ctx) => `ln -sfn ${storeSkills(c)} lnk && cp x lnk/`],
    ['sfn then cp x lnk', (c: Ctx) => `ln -sfn ${storeSkills(c)} lnk && cp x lnk`],
    ['false && rm lnk; cp x lnk/', () => 'false && rm lnk; cp x lnk/'],
    ['false && unlink lnk; mv x lnk', () => 'false && unlink lnk; mv x lnk'],
    ['false && unlink abs; cp x abs', (c: Ctx) => `false && unlink ${c.child}/lnk; cp x ${c.child}/lnk`],
    ['sfn abs then cp x abs', (c: Ctx) => `ln -sfn ${storeSkills(c)} ${c.child}/lnk && cp x ${c.child}/lnk`],
    ['false && rm abs; cp x abs', (c: Ctx) => `false && rm ${c.child}/lnk; cp x ${c.child}/lnk`],
    ['false && rm abs; mv x abs', (c: Ctx) => `false && rm ${c.child}/lnk; mv x ${c.child}/lnk`],
  ] as Array<[string, (c: Ctx) => string]>).map(([name, command]): Case => ({ name: `chain: ${name}`, posix: true, run: (c) => { ensureLink(c, 'lnk', storeSkills(c)); return guardAt(c, bash(command(c))); } })),
  { name: 'chain: false && rm mem; cp x mem/', posix: true, run: (c) => { fs.mkdirSync(memoryOf(c), { recursive: true }); ensureLink(c, 'mem', memoryOf(c)); return guardAt(c, bash('false && rm mem; cp x mem/')); } },
  // The git write into a store (the widening of 2026-12-19): `git -C <dir> restore|checkout --|reset <paths>` writes the paths it names, so each path is judged beside its -C folder.
  { name: 'git -C root restore of a store path', run: (c) => guardAt(c, bash(`git -C ${c.root} restore .claude/skills/s/SKILL.md`)) },
  { name: 'git -C root checkout -- of a store path', run: (c) => guardAt(c, bash(`git -C ${c.root} checkout -- .claude/skills/s/SKILL.md`)) },
  { name: 'git -C root reset -- of a store path', run: (c) => guardAt(c, bash(`git -C ${c.root} reset -- .claude/skills/s/SKILL.md`)) },
  { name: 'git -C root reset HEAD of a store path', run: (c) => guardAt(c, bash(`git -C ${c.root} reset HEAD .claude/skills/s/SKILL.md`)) },
  { name: 'git -C root restore --source of a store path', run: (c) => guardAt(c, bash(`git -C ${c.root} restore --source HEAD~1 -- .claude/skills/s/SKILL.md`)) },
  { name: 'git -C a folder above the store, a relative store path', run: (c) => guardAt(c, bash(`git -C ${c.root}/.claude restore skills/s/SKILL.md`)) },
  { name: 'git -C the store itself, restore', run: (c) => guardAt(c, bash(`git -C ${c.root}/.claude/skills/s restore SKILL.md`)) },
  { name: 'git -C root restore of a source path', run: (c) => guardAt(c, bash(`git -C ${c.root} restore src/x.txt`)) },
  { name: 'git -C root restore of a store-named sibling', run: (c) => guardAt(c, bash(`git -C ${c.root} restore .alfred/stack-other/x`)) },
  { name: 'git -C root restore with the store path only a pathspec magic', run: (c) => guardAt(c, bash(`git -C ${c.root} restore ':(top).claude/skills/s/SKILL.md'`)) },
  { name: 'git -C the child restore of its own file', run: (c) => guardAt(c, bash(`git -C ${c.child} restore .claude/skills/own/SKILL.md`)) },
  { name: 'git -C . restore inside the child', run: (c) => guardAt(c, bash('git -C . restore sub/y.txt')) },
  { name: 'git restore inside the child', run: (c) => guardAt(c, bash('git restore sub/y.txt')) },
  { name: 'git -C root restore of a store path, the rule file missing', run: (c) => withFile(localFile(c), null, () => guardAt(c, bash(`git -C ${c.root} restore .claude/skills/s/SKILL.md`))) },
  { name: 'git -C root restore of a store path, garbage settings', run: (c) => withFile(localFile(c), 'not json', () => guardAt(c, bash(`git -C ${c.root} restore .claude/skills/s/SKILL.md`))) },
  { name: 'git -C root log of a store path', run: (c) => guardAt(c, bash(`git -C ${c.root} log -- .claude/skills/s/SKILL.md`)) },
  // Fix round 1: a pathspec that covers a store, a --work-tree base, and the no -C forms (a cd, an absolute path, a ../ path).
  { name: 'git -C root restore . covers the store', run: (c) => guardAt(c, bash(`git -C ${c.root} restore .`)) },
  { name: 'git -C root restore .claude covers the store', run: (c) => guardAt(c, bash(`git -C ${c.root} restore .claude`)) },
  { name: 'git -C root checkout -- . covers the store', run: (c) => guardAt(c, bash(`git -C ${c.root} checkout -- .`)) },
  { name: 'git -C root reset -- . covers the store', run: (c) => guardAt(c, bash(`git -C ${c.root} reset -- .`)) },
  { name: 'git -C root restore src has no store under it', run: (c) => guardAt(c, bash(`git -C ${c.root} restore src`)) },
  { name: 'git -C the child restore . stays inside the workspace', run: (c) => guardAt(c, bash(`git -C ${c.child} restore .`)) },
  { name: 'git --work-tree restore of a store path', run: (c) => guardAt(c, bash(`git --git-dir=${c.root}/.git --work-tree=${c.root} restore .claude/skills/s/SKILL.md`)) },
  { name: 'git --work-tree of a folder above the store, a relative path', run: (c) => guardAt(c, bash(`git --work-tree=${c.root}/.claude restore skills/s/SKILL.md`)) },
  { name: 'git -C with a relative --work-tree resolves it against the -C folder', run: (c) => guardAt(c, bash(`git -C ${c.root} --work-tree=.claude restore skills/s/SKILL.md`)) },
  { name: 'git --work-tree restore of a source path', run: (c) => guardAt(c, bash(`git --git-dir=${c.root}/.git --work-tree=${c.root} restore src/x.txt`)) },
  { name: 'cd root then git restore of a store path', run: (c) => guardAt(c, bash(`cd ${c.root} && git restore .claude/skills/s/SKILL.md`)) },
  { name: 'cd root then git restore src', run: (c) => guardAt(c, bash(`cd ${c.root} && git restore src/x.txt`)) },
  { name: 'git restore of an absolute store path', run: (c) => guardAt(c, bash(`git restore ${c.root}/.claude/skills/s/SKILL.md`)) },
  { name: 'git restore of a ../ store path', run: (c) => guardAt(c, bash('git restore ../.claude/skills/s/SKILL.md')) },
  // Shapes still left to the user's own deny: pinned as passing so a later change to them is a decision.
  { name: 'deferred: checkout of a store path with no --', run: (c) => guardAt(c, bash(`git -C ${c.root} checkout .claude/skills/s/SKILL.md`)) },
  { name: 'deferred: restore fed by --pathspec-from-file', run: (c) => guardAt(c, bash(`git -C ${c.root} restore --pathspec-from-file=list.txt`)) },
  { name: 'git rm of a store path', run: (c) => guardAt(c, bash(`git -C ${c.root} rm .claude/skills/s/SKILL.md`)) },
  // Final fix wave: a variable base, and the index-only forms (a reset, a restore --staged) that write no file.
  { name: 'a variable -C base', run: (c) => guardAt(c, bash(`R=${c.root}; git -C $R restore .claude/skills/s/SKILL.md`)) },
  { name: 'a quoted variable -C base', run: (c) => guardAt(c, bash(`R=${c.root}; git -C "$R" restore .claude/skills/s/SKILL.md`)) },
  { name: 'a variable --work-tree base', run: (c) => guardAt(c, bash(`W=${c.root}; git --work-tree=$W restore .claude/skills/s/SKILL.md`)) },
  { name: 'an unassigned variable -C base', run: (c) => guardAt(c, bash('git -C $UNSET_BASE restore .claude/skills/s/SKILL.md')) },
  { name: 'a variable base, a source path', run: (c) => guardAt(c, bash(`R=${c.root}; git -C $R restore src/x.txt`)) },
  { name: 'a variable base plus ..', run: (c) => guardAt(c, bash(`R=${c.root}/api; git -C $R restore ../.claude/skills/s/SKILL.md`)) },
  { name: 'git -C root reset -- of a store path writes the index only', run: (c) => guardAt(c, bash(`git -C ${c.root} reset -- .claude/skills/s/SKILL.md`)) },
  { name: 'git -C root reset HEAD of a store path writes the index only', run: (c) => guardAt(c, bash(`git -C ${c.root} reset HEAD .claude/skills/s/SKILL.md`)) },
  { name: 'git -C root reset -- . writes the index only', run: (c) => guardAt(c, bash(`git -C ${c.root} reset -- .`)) },
  { name: 'git -C root restore --staged of a store path writes the index only', run: (c) => guardAt(c, bash(`git -C ${c.root} restore --staged .claude/skills/s/SKILL.md`)) },
  { name: 'git -C root restore -S of a store path writes the index only', run: (c) => guardAt(c, bash(`git -C ${c.root} restore -S -- .claude/skills/s/SKILL.md`)) },
  { name: 'git -C root restore --staged --worktree of a store path writes the tree too', run: (c) => guardAt(c, bash(`git -C ${c.root} restore --staged --worktree .claude/skills/s/SKILL.md`)) },
  { name: 'git -C root restore -SW of a store path writes the tree too', run: (c) => guardAt(c, bash(`git -C ${c.root} restore -SW .claude/skills/s/SKILL.md`)) },
  { name: 'deferred: an unquoted glob pathspec', run: (c) => guardAt(c, bash(`git -C ${c.root} restore .claude/sk*`)) },
  { name: 'deferred: xargs git restore', run: (c) => guardAt(c, bash(`echo .claude/skills/s/SKILL.md | xargs git -C ${c.root} restore --`)) },
  { name: 'git mv of a store path', run: (c) => guardAt(c, bash(`git -C ${c.root} mv .claude/skills/s/SKILL.md .claude/skills/s/OLD.md`)) },
  { name: 'deferred: git clean of a store path', run: (c) => guardAt(c, bash(`git -C ${c.root} clean -f .claude/skills/s`)) },
  { name: 'deferred: git apply into a store path', run: (c) => guardAt(c, bash(`git -C ${c.root} apply --directory=.claude/skills/s x.patch`)) },
  { name: 'deferred: a GIT_WORK_TREE= prefix is no base', run: (c) => guardAt(c, bash(`GIT_WORK_TREE=${c.root} git restore .claude/skills/s/SKILL.md`)) },
  { name: 'deferred: git reset --hard writes the tree but names no path', run: (c) => guardAt(c, bash(`git -C ${c.root} reset --hard`)) },
  { name: 'deferred: git stash push of a store path', run: (c) => guardAt(c, bash(`git -C ${c.root} stash push -- .claude/skills/s/SKILL.md`)) },
  { name: 'granted ~ folder in the account settings, an unreadable project file', run: (c) => {
    const account = path.join(c.env.CLAUDE_CONFIG_DIR as string, 'settings.json');
    return withFile(account, JSON.stringify({ permissions: { additionalDirectories: ['~'] } }), () => withFile(localFile(c), 'not json', () => guardAt(c, bash(`cp x ${c.env.HOME}/elsewhere/x`))));
  } },
];

const cache = new Map<string, Outcome>();
// Each case builds its OWN sandbox (a root and a joined child, so the child's .claude/settings.local.json holds the installer's own
// deny rows) and runs alone in it, so no case reads what an earlier one left behind: the file passes in any order. A case that
// needs a second case's state builds it itself.
function outcomeOf(name: string): SpawnSyncReturns<string> {
  let o = cache.get(name);
  if (!o) {
    const k = CASES.find((c) => c.name === name);
    if (!k || (k.posix && process.platform === 'win32')) throw new Error(`no outcome for '${name}'`);
    o = runAlone(k);
    cache.set(name, o);
  }
  if (o.error) throw o.error;
  return o.run as SpawnSyncReturns<string>;
}
function runAlone(k: Case): Outcome {
  let got: Outcome = { error: new Error(`the sandbox never ran '${k.name}'`) };
  scenario([
    { at: '.', after: (work: string) => join(work, 'api') },
    { at: 'api', after: (work: string) => {
      const home = path.join(work, 'home');
      fs.mkdirSync(home, { recursive: true });
      const c: Ctx = { work, root: realLong(at(work, '.')), child: realLong(at(work, 'api')), env: { ...acct(work), HOME: home, USERPROFILE: home } };
      try { got = { run: k.run(c) }; } catch (error) { got = { error }; }
      return null;
    } },
  ]);
  return got;
}
const textOf = (r: SpawnSyncReturns<string>) => `${askText(r)}\n${blockText(r)}`;
function asks(name: string, ...mentions: Array<string | RegExp>): void {
  const r = outcomeOf(name);
  assert.strictEqual(verdictOf(r), 'ask', shown(r));
  const text = textOf(r);
  for (const m of mentions) assert.ok(typeof m === 'string' ? text.includes(m) : m.test(text), `${m} missing from: ${text}`);
}
function passes(name: string): void {
  const r = outcomeOf(name);
  assert.strictEqual(r.status, 0, shown(r));
  assert.strictEqual(r.stdout, '', shown(r));
}

test('cp into the root\'s store asks, naming the deny rule and the store', POSIX_ONLY, () => asks('cp into the root\'s .claude/skills/<s>/', RULE_SHAPE, '.claude/skills', 'keeps from Claude\'s edit tools'));
test('mv into the root\'s store asks, naming the rule', POSIX_ONLY, () => asks('mv into the same folder', RULE_SHAPE, 'keeps from Claude\'s edit tools'));
test('cp to the root\'s own source folder passes as today', POSIX_ONLY, () => passes('cp to the root\'s own source folder'));
test('a target at the store root asks', POSIX_ONLY, () => asks('target at the store root', RULE_SHAPE));
test('a target one folder in asks', POSIX_ONLY, () => asks('one folder in', RULE_SHAPE));
test('a sibling of the store passes as today', POSIX_ONLY, () => passes('a sibling outside'));
test('the user\'s own deny row asks too, naming that rule', POSIX_ONLY, () => asks('the user\'s own deny row', RULE_SHAPE, '/private/**'));
test('a filesystem-server write into the store asks, naming the rule', POSIX_ONLY, () => asks('filesystem-server write into the store', RULE_SHAPE, 'keeps from Claude\'s edit tools'));
test('a filesystem-server move into the store asks', POSIX_ONLY, () => asks('filesystem-server move into the store', RULE_SHAPE));
test('the Write tool into the store is left to Claude Code\'s own deny: exit 0, no output', POSIX_ONLY, () => passes('Write tool into the store'));
test('a garbage settings file: a write into a member root asks, naming the file', POSIX_ONLY, () => asks('garbage, a write into a member root', LOCAL, 'could not be read'));
test('a garbage settings file: a scratchpad write passes as today', POSIX_ONLY, () => passes('garbage, a scratchpad write'));
test('a garbage settings file: with the scratch root granted, a scratchpad write passes and a write into the other granted folder asks', POSIX_ONLY, () => {
  passes('garbage and two grants, a scratchpad write');
  asks('garbage and two grants, a write into the other granted folder', LOCAL, 'could not be read');
});
test('a garbage settings file: a write into a granted folder asks, naming the file', POSIX_ONLY, () => asks('garbage, a write into a granted folder', LOCAL, 'could not be read'));
test('a garbage settings file: a write inside the child passes', POSIX_ONLY, () => passes('garbage, write inside the child'));
test('a relative write through the child\'s own link into the store asks (Review Focus 6)', POSIX_ONLY, () => asks('relative write through the child\'s own link', RULE_SHAPE, '.claude/skills'));
test('a relative write to a plain file in the child passes', POSIX_ONLY, () => passes('relative write to a plain file in the child'));
test('a write into a member\'s memory keeps the memory refusal, absolute and through a link (Review Focus 7)', POSIX_ONLY, () => {
  for (const name of ['a write into a member\'s memory, absolute', 'a write into a member\'s memory, relative through a link']) {
    const r = outcomeOf(name);
    assert.ok(verdictOf(r) !== 0, `${name}: ${shown(r)}`);
    const text = textOf(r).replace(/\s+/g, ' ');
    assert.ok(text.includes('a workspace member\'s memory is read-only from a project below it'), `${name}: ${text}`);
    assert.ok(!text.includes('keeps from Claude\'s edit tools'), `${name}: ${text}`);
  }
});
test('an empty or whitespace-only settings file adds no rule and asks nothing (Review Focus 1)', POSIX_ONLY, () => { passes('empty file'); passes('whitespace-only file'); });
test('a missing settings file adds no rule', POSIX_ONLY, () => passes('missing file'));
test('a missing local file still reads the project settings.json rules', POSIX_ONLY, () => asks('missing file, the rule in the project settings.json', RULE_SHAPE));
test('a missing local file still reads the account settings.json rules', POSIX_ONLY, () => asks('missing file, the rule in the account settings.json', RULE_SHAPE));

// The git write into a store: the three shapes ask like cp and mv; the same commands inside the workspace and the reads ask nothing.
test('git -C <root> restore of a store path asks, naming the rule', POSIX_ONLY, () => asks('git -C root restore of a store path', RULE_SHAPE, 'keeps from Claude\'s edit tools'));
test('git -C <root> checkout -- of a store path asks', POSIX_ONLY, () => asks('git -C root checkout -- of a store path', RULE_SHAPE));
test('git -C <root> restore --source <rev> -- of a store path asks', POSIX_ONLY, () => asks('git -C root restore --source of a store path', RULE_SHAPE));
test('git -C a folder above the store with a relative store path asks', POSIX_ONLY, () => asks('git -C a folder above the store, a relative store path', RULE_SHAPE));
test('git -C the store itself asks', POSIX_ONLY, () => asks('git -C the store itself, restore', RULE_SHAPE));
test('git -C <root> restore of a source path passes as today', POSIX_ONLY, () => passes('git -C root restore of a source path'));
test('git -C <root> restore of a sibling of the store passes as today', POSIX_ONLY, () => passes('git -C root restore of a store-named sibling'));
test('a pathspec with magic is not read: it passes as today (deferred)', POSIX_ONLY, () => passes('git -C root restore with the store path only a pathspec magic'));
test('git writes inside the workspace ask nothing', POSIX_ONLY, () => { passes('git -C the child restore of its own file'); passes('git -C . restore inside the child'); passes('git restore inside the child'); });
test('git -C <root> restore of a store path asks nothing where the deny rule is absent', POSIX_ONLY, () => passes('git -C root restore of a store path, the rule file missing'));
test('git -C <root> restore of a store path with garbage settings keeps the present ask, naming the file', POSIX_ONLY, () => asks('git -C root restore of a store path, garbage settings', LOCAL, 'could not be read'));
test('a git read of a store path asks nothing', POSIX_ONLY, () => passes('git -C root log of a store path'));

// Fix round 1: a pathspec that covers the store asks, a --work-tree is the base of its paths, and the no -C forms are judged where they run.
test('a pathspec at or above the store asks: restore ., restore .claude, checkout -- .', POSIX_ONLY, () => {
  for (const name of ['git -C root restore . covers the store', 'git -C root restore .claude covers the store', 'git -C root checkout -- . covers the store']) asks(name, RULE_SHAPE);
});
test('a pathspec with no store under it asks nothing, and neither does . inside the child', POSIX_ONLY, () => { passes('git -C root restore src has no store under it'); passes('git -C the child restore . stays inside the workspace'); });
test('--work-tree is the base of the paths: it asks for a store path and resolves a relative value against -C', POSIX_ONLY, () => {
  for (const name of ['git --work-tree restore of a store path', 'git --work-tree of a folder above the store, a relative path', 'git -C with a relative --work-tree resolves it against the -C folder']) asks(name, RULE_SHAPE);
  passes('git --work-tree restore of a source path');
});
test('a git restore with no -C asks for a store path after a cd, as an absolute path and as a ../ path', POSIX_ONLY, () => {
  for (const name of ['cd root then git restore of a store path', 'git restore of an absolute store path', 'git restore of a ../ store path']) asks(name, RULE_SHAPE);
  passes('cd root then git restore src');
});
test('deferred shapes pass as today: a glob pathspec, xargs git restore, git stash push', POSIX_ONLY, () => {
  // an unquoted glob is the shell's to expand and no word here names the store; xargs takes its paths from the input; stash push saves and reverts the paths (not a restore)
  for (const name of ['deferred: an unquoted glob pathspec', 'deferred: xargs git restore', 'deferred: git stash push of a store path']) passes(name);
});
// `git rm` and the sources of `git mv` name their paths to the reader (post-loop pass NEW-7), so a store path there asks as a restore does.
test('git rm and git mv of a store path ask, naming the rule', POSIX_ONLY, () => {
  for (const name of ['git rm of a store path', 'git mv of a store path']) asks(name, RULE_SHAPE, 'keeps from Claude\'s edit tools');
});
// The other path-writing verbs name no path to the reader (clean, apply), a GIT_WORK_TREE= assignment before the call is no base, and a reset --hard / --keep /
// --merge rewrites the tree with no path to name: each passes as today, pinned so a later change to one is a decision.
test('deferred shapes pass as today: clean, apply, a GIT_WORK_TREE= prefix, reset --hard', POSIX_ONLY, () => {
  for (const name of ['deferred: git clean of a store path', 'deferred: git apply into a store path', 'deferred: a GIT_WORK_TREE= prefix is no base',
    'deferred: git reset --hard writes the tree but names no path']) passes(name);
});
test('deferred shapes pass as today: checkout with no --, --pathspec-from-file', POSIX_ONLY, () => {
  // checkout <path> with no -- cannot be told from a branch switch; --pathspec-from-file names its paths in a file
  for (const name of ['deferred: checkout of a store path with no --', 'deferred: restore fed by --pathspec-from-file']) passes(name);
});

// Final fix wave: a variable base is expanded like any other path; an unassigned one is left unjudged, as before.
test('a variable -C or --work-tree base asks for a store path, quoted or not', POSIX_ONLY, () => { for (const name of ['a variable -C base', 'a quoted variable -C base', 'a variable --work-tree base']) asks(name, RULE_SHAPE); });
// A `..` in a path that follows a variable base is kept as written: the guard normalises it after the variable is expanded.
test('a variable base plus .. out of it asks for a store path', POSIX_ONLY, () => asks('a variable base plus ..', RULE_SHAPE));
test('an unassigned variable base is not judged, and a variable base with a source path passes', POSIX_ONLY, () => { passes('an unassigned variable -C base'); passes('a variable base, a source path'); });
// A reset, and a restore with --staged and no --worktree, write the index only: no file changes, so no deny-rule ask (the user's ruling, final fix wave).
test('a reset and a restore --staged write the index only: they ask nothing', POSIX_ONLY, () => {
  for (const name of ['git -C root reset -- of a store path writes the index only', 'git -C root reset HEAD of a store path writes the index only', 'git -C root reset -- . writes the index only',
    'git -C root restore --staged of a store path writes the index only', 'git -C root restore -S of a store path writes the index only']) passes(name);
});
test('a restore with --staged and --worktree (or -SW) writes the tree and asks', POSIX_ONLY, () => { for (const name of ['git -C root restore --staged --worktree of a store path writes the tree too', 'git -C root restore -SW of a store path writes the tree too']) asks(name, RULE_SHAPE); });

// darwin: /tmp is a link to /private/tmp, and the installer writes a rule's path as given, unresolved. The rule names the /tmp
// spelling; the target is written by its real path. A second sandbox, made under /tmp itself.
test('darwin: a rule naming the unresolved /tmp path still asks for a cp by the real path', { skip: process.platform !== 'darwin' && 'darwin only' }, () => {
  const tmpdir = process.env.TMPDIR;
  process.env.TMPDIR = '/tmp';
  let result: SpawnSyncReturns<string> | undefined;
  try {
    scenario([
      { at: '.', after: (work: string) => join(work, 'api') },
      { at: 'api', after: (work: string) => {
        assert.ok(work.startsWith('/tmp/'), `the sandbox is not under /tmp: ${work}`);
        const home = path.join(work, 'home');
        fs.mkdirSync(home, { recursive: true });
        const child = path.join(at(work, 'api'));
        const settings = path.join(child, LOCAL);
        // only the unresolved rule: the installer's own rows may name the resolved path and would ask on their own
        fs.writeFileSync(settings, `${JSON.stringify({ permissions: { deny: [editDenyRule(path.join(at(work, '.'), '.claude', 'skills'))] } })}\n`);
        const root = realLong(at(work, '.'));
        result = runGuard(realLong(child), bash(`cp x ${root}/.claude/skills/s/SKILL.md`), { ...acct(work), HOME: home, USERPROFILE: home });
        return null;
      } },
    ]);
  } finally { if (tmpdir === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = tmpdir; }
  const r = result as SpawnSyncReturns<string>;
  assert.strictEqual(verdictOf(r), 'ask', shown(r));
  assert.ok(textOf(r).includes('keeps from Claude\'s edit tools'), textOf(r));
});

// The default macOS volume folds case, so a rule's folder written in another case is the same folder. An absent folder is never case-fixed by realish; the ask folds case for itself
// on darwin (more asks, never fewer; the allow checks keep their own fold).
test('darwin: a deny rule\'s folder spelled in another case still asks, where the folder is absent', { skip: process.platform !== 'darwin' && 'darwin only' }, () => asks('darwin: the user\'s deny row, an absent folder spelled in another case', RULE_SHAPE));

// Claude Code reads a single-slash rule as project-relative; the guard reads it as absolute on purpose (spec item 9): an extra ask, never a missed one. The installer writes `Edit(//...)` only.
test('a single-slash Edit rule is read as an absolute folder, so a write there asks', POSIX_ONLY, () => asks('a single-slash rule reads as an absolute folder', RULE_SHAPE, '/private/**'));

// The workspace chain is read member by member. A read that throws after some members were read keeps those members, so a write into one of them keeps the
// unreadable-settings ask; before, the catch kept the project alone. Run in this process: a throw cannot be made in a spawned guard from outside.
test('a workspace chain that throws after one member keeps the members read so far', POSIX_ONLY, async () => {
  const work = realLong(fs.mkdtempSync(path.join(TMP, 'chain-')));
  const { layout: seedLayout, join: seedJoin } = await import('./install-workspace-fixture.mts');
  seedLayout(work);
  seedJoin(work, 'api');
  fs.mkdirSync(path.join(at(work), '.claude'), { recursive: true });
  fs.writeFileSync(path.join(at(work), '.claude', 'alfred-code.stamp'), 'stamp\n'); // a parent counts only where an Alfred install is
  for (const name of ['aok', 'zboom']) { fs.mkdirSync(at(work, name), { recursive: true }); git(at(work, name), 'init', '-q'); seedJoin(work, name); }
  const reads = await import('../stack/hooks/guard-cross-project-write-reads.mts');
  const { guardCrossProjectWriteState: state } = await import('../stack/hooks/guard-cross-project-write-state.mts');
  const saved = { ...state };
  const env = process.env.ALFRED_CODE_WORKSPACE;
  const exists = fs.existsSync;
  process.env.ALFRED_CODE_WORKSPACE = '1';
  Object.assign(state, { ROOT: realLong(at(work, 'api')), workspaceRootList: undefined, realishSeen: new Map(), realExisting: new Map(), linkHere: new Map(), resolveOn: null, nativePath: (p: unknown) => String(p) });
  fs.existsSync = ((p: fs.PathLike) => { if (String(p).endsWith(`${path.sep}zboom`)) throw new Error('the third member cannot be read'); return exists(p); }) as typeof fs.existsSync;
  try {
    const roots = reads.workspaceRoots();
    assert.deepStrictEqual(roots, [state.ROOT, realLong(at(work, '.')), realLong(at(work, 'aok'))], roots.join(' | '));
  } finally {
    fs.existsSync = exists;
    if (env === undefined) delete process.env.ALFRED_CODE_WORKSPACE; else process.env.ALFRED_CODE_WORKSPACE = env;
    Object.assign(state, saved);
  }
});

// An interpreter's path argument is judged as a write (the existing ask); a path in a folder an Edit deny rule names asks with that rule's text, as a `cp` there does,
// even where the workspace would allow the path.
test('an interpreter path argument into a denied folder asks, naming the rule; one beside it passes', POSIX_ONLY, () => {
  asks('an interpreter path argument into the store', RULE_SHAPE, 'keeps from Claude\'s edit tools');
  passes('an interpreter path argument beside the store');
});

// The deny ask also judges an absolute, ~-rooted or `..` word that lands under a rule's folder when the path does not exist yet (a script creates its output);
// a word outside every rule, and the code a value option holds, pass.
test('an interpreter path argument naming a NEW file in a denied folder asks, however it is spelled; one beside it and a code string pass', POSIX_ONLY, () => {
  asks('an interpreter path argument naming a new file in the store', RULE_SHAPE, 'keeps from Claude\'s edit tools');
  asks('an interpreter path argument naming a new file in the store, spelled with ..', RULE_SHAPE, 'keeps from Claude\'s edit tools');
  asks('an interpreter value flag naming a new file in the store', RULE_SHAPE, 'keeps from Claude\'s edit tools');
  passes('an interpreter path argument naming a new file beside the store');
  passes('an interpreter code string naming the store');
});

// Post-loop pass (N1, N2, N5, N6): the deny ask judges every non-option word of an interpreter call, so a relative word that a cd or a project link moves under a rule's folder asks;
// the first word after `-m <module>` is a target, not the script; an attached `-o<path>` is read; and an unknown anchor still judges an absolute word, as cp does.
test('an interpreter new file in a denied folder asks however the call reaches it: after a cd, through a link, after -m, attached to -o, with an unknown anchor', POSIX_ONLY, () => {
  for (const name of ['an interpreter relative new file after a cd to the workspace root', 'an interpreter relative new file through a project link into the store',
    'an interpreter module run with a new file in the store as its argument', 'an interpreter attached short value naming a new file in the store',
    'an interpreter new file in the store after a cd to an unassigned variable']) asks(name, RULE_SHAPE, 'keeps from Claude\'s edit tools');
  passes('an interpreter relative new file beside the store after a cd to the workspace root');
  passes('an interpreter attached code string naming the store');
});

// NEW-5: the plugin's own runner passes where a deny rule names the hooks folder (the CI Windows leg of 2026-11-28 asked for it once: running the plugin's own scripts writes
// nothing); a path argument into that folder and a script of any other denied folder ask, naming the rule.
test('an interpreter script from the guards\' own folder passes under a deny rule for that folder; an argument into it and another folder\'s script ask', POSIX_ONLY, () => {
  passes('the script from the guards\' own folder, a rule naming that folder');
  // N11: perl's -m<name> loads a module and the script still follows it; only python's -m<name> runs a module
  passes('a perl module option before the script from the guards\' own folder, a rule naming that folder');
  asks('a path argument into the guards\' own folder, a rule naming that folder', RULE_SHAPE, 'keeps from Claude\'s edit tools');
  asks('the script of another folder, a rule naming that folder', RULE_SHAPE, 'keeps from Claude\'s edit tools');
  // N7: only an existing file run as the script is the runner; a module's argument and a script that does not exist are judged
  asks('a module run with a new file in the guards\' own folder as its argument, a rule naming that folder', RULE_SHAPE, 'keeps from Claude\'s edit tools');
  asks('a module run with an existing hook file as its argument, a rule naming that folder', RULE_SHAPE, 'keeps from Claude\'s edit tools');
  asks('an attached module option with an existing hook file as its argument, a rule naming that folder', RULE_SHAPE, 'keeps from Claude\'s edit tools');
  asks('a new script in the guards\' own folder, a rule naming that folder', RULE_SHAPE, 'keeps from Claude\'s edit tools');
});

test('rm of a link that a rule names by its own path passes: the rule means the folder the link leads to, the link is judged where it lives', POSIX_ONLY, () => passes('rm of a link a rule names by its own path'));
test('a rule that names a link by its own path still asks for a later cp into the folder the link leads to, in the same command', POSIX_ONLY, () => asks('rm of a link, then a cp into the folder a rule names by that link', RULE_SHAPE, '/ws/private, which'));

test('rm, rm -f and unlink of a child link into a store pass unasked (the link is judged where it lives)', POSIX_ONLY, () => {
  passes('rm of a link into the store'); passes('rm -f of a link into the store'); passes('unlink of a link into the store');
  passes('unlink by the absolute spelling of a link into the store');
});
test('ln -sfn that replaces a child link into a store passes unasked; ln -sf with no -n, which writes through the link, still asks', POSIX_ONLY, () => {
  passes('ln -sfn replacing a link into the store');
  asks('ln -sf (no -n) through a link into the store', RULE_SHAPE);
});
test('cp through the same link, and rm of it with a trailing slash, still ask', POSIX_ONLY, () => {
  asks('cp through the same link', RULE_SHAPE);
  asks('rm of a link with a trailing slash follows it', RULE_SHAPE);
});
test('rm of a child link into a member\'s memory is no memory refusal', POSIX_ONLY, () => passes('rm of a link to a member\'s memory'));
test('an unreadable project file plus a ~ grant in the account settings asks no deny-rule question for a write under HOME', POSIX_ONLY, () => {
  const r = outcomeOf('granted ~ folder in the account settings, an unreadable project file');
  assert.ok(!textOf(r).includes('could not be read'), textOf(r));
});

// A workspace whose root path holds a ')': the installer writes the rule's path as given, parentheses included.
test('a rule whose path holds a parenthesis still asks for a cp into the store', POSIX_ONLY, () => {
  const tmpdir = process.env.TMPDIR;
  const parent = path.join(TMP, 'dir (x)');
  fs.mkdirSync(parent, { recursive: true });
  process.env.TMPDIR = parent;
  let result: SpawnSyncReturns<string> | undefined;
  try {
    scenario([
      { at: '.', after: (work: string) => join(work, 'api') },
      { at: 'api', after: (work: string) => {
        assert.ok(work.includes('(x)'), `the sandbox path holds no parenthesis: ${work}`);
        const home = path.join(work, 'home');
        fs.mkdirSync(home, { recursive: true });
        const root = realLong(at(work, '.'));
        fs.mkdirSync(path.join(root, '.alfred', 'stack', 'skills'), { recursive: true });
        result = runGuard(realLong(at(work, 'api')), bash(`cp x '${root}/.alfred/stack/skills/x'`), { ...acct(work), HOME: home, USERPROFILE: home });
        return null;
      } },
    ]);
  } finally { if (tmpdir === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = tmpdir; }
  const r = result as SpawnSyncReturns<string>;
  assert.strictEqual(verdictOf(r), 'ask', shown(r));
  assert.ok(textOf(r).includes('keeps from Claude\'s edit tools'), textOf(r));
});

test('a link-only target earlier in a command never lends its location to a later write through the same link', POSIX_ONLY, () => {
  const names = ['sfn then cp x lnk/', 'sfn then cp x lnk', 'false && rm lnk; cp x lnk/', 'false && unlink lnk; mv x lnk', 'false && unlink abs; cp x abs', 'sfn abs then cp x abs', 'false && rm abs; cp x abs', 'false && rm abs; mv x abs'];
  const missed = names.filter((name) => verdictOf(outcomeOf(`chain: ${name}`)) !== 'ask');
  assert.deepStrictEqual(missed, [], 'these chains passed unasked');
  for (const name of names) asks(`chain: ${name}`, RULE_SHAPE, 'keeps from Claude\'s edit tools');
});
test('a link to a member\'s memory removed earlier in a command still meets the memory refusal for a later write through it', POSIX_ONLY, () => {
  const r = outcomeOf('chain: false && rm mem; cp x mem/');
  assert.ok(verdictOf(r) !== 0, shown(r));
  assert.ok(textOf(r).replace(/\s+/g, ' ').includes('a workspace member\'s memory is read-only from a project below it'), textOf(r));
});

// item 10 (win32 only): a store behind a junction. The write is judged at the store's real path, not at the junction's own path.
test('item 10: a write through a junction into a denied store is judged at the store\'s real path', { skip: process.platform !== 'win32' && 'win32 only' }, () => {
  const store = path.join(TMP, 'outside', '.alfred', 'stack', 'skills', 's');
  fs.mkdirSync(store, { recursive: true });
  const child = project();
  const rule = editDenyRule(path.join(TMP, 'outside', '.alfred', 'stack'), 'win32');
  writeDeny(child, rule);
  fs.mkdirSync(path.join(child, '.claude', 'skills'), { recursive: true });
  fs.symlinkSync(store, path.join(child, '.claude', 'skills', 's'), 'junction');
  const through = path.join(child, '.claude', 'skills', 's', 'SKILL.md');
  for (const payload of [fsTool('write_file', { path: through, content: 'x' }), bash(`cp x "${through.replace(/\\/g, '/')}"`)]) {
    const r = runGuard(child, payload);
    assert.strictEqual(verdictOf(r), 'ask', `${payload.tool_name}: ${shown(r)}`);
    assert.match(textOf(r), /keeps from Claude's edit tools/, payload.tool_name);
    assert.ok(textOf(r).replace(/\s+/g, ' ').includes(rule), `${payload.tool_name}: the ask does not name ${rule}: ${textOf(r)}`);
  }
});
