#!/usr/bin/env node
// Copied into each repo as .claude/kit/scoring-next.mjs by claude-kit's sync - edit it in claude-kit, never here.
//
// Tells the refining-plans loop what to do after a saved round, so the model never counts rounds or stalls itself:
//
//   node .claude/kit/scoring-next.mjs <scores file> --ceiling <n> --closable <n> [--first <round>] [--round-limit <n>] [--bought <n>]
//
// It reads the draft's scores file, which must be a `.json` under `.alfred-mods/scores/` of the project (the git top-level of the working
// folder), and the kit settings (passScore, scoringEnd, scoringRounds, scoringStall, autoRun - old names too), and prints
// one line: `<decision> - rounds <used>/<cap>` in rounds mode, `<decision> - stall <k>/<n>` in level mode. The decision is
// revise, pass, pass-with-fixes or `stopped <reason> <action>`; scoring-decide.mjs, beside this file, says when. --ceiling and
// --closable are the points the newest round could reach and could still close (needed in rounds mode). --first is the
// first round number of this run in the file (the file's first round without it); only rounds from it on count.
// --round-limit is a caller's own limit and --bought the rounds the user's 'one more round' answers added - both rounds
// mode only. Exits 0 with the line, or 1 with the reason on stderr; the skill then decides by its text. It writes nothing.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCORES_EXTENSION, SCORES_FOLDER, SCORING_END, SCORING_NEXT_PREFIX, SETTING, SETTINGS_EXIT, SWITCH } from './constants.mjs';
import { resolveKitSettings } from './kit-settings.mjs';
import { decide, parseArguments, parseRounds, roundsOfRun } from './scoring-decide.mjs';

// The folder the script may work in: the git top-level of the working folder, else the working folder, as a real path.
function projectRoot(cwd)
{
    const git = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' });
    const top = git.status === 0 && git.stdout.trim() !== '' ? git.stdout.trim() : cwd;
    return fs.realpathSync.native(top);
}

// The real path of the scores file: a `.json` file under SCORES_FOLDER of the root, no `..` in what was typed, and a link
// followed to where it lands. Throws a short message.
function checkedScoresPath(argument, root, cwd)
{
    const folder = SCORES_FOLDER.join('/');
    if (argument.split(/[\\/]/).includes('..')) throw new Error(`${argument} has a .. segment`);
    if (!argument.endsWith(SCORES_EXTENSION)) throw new Error(`${argument} is not a ${SCORES_EXTENSION} file`);
    let real;
    try { real = fs.realpathSync.native(path.resolve(cwd, argument)); }
    catch { throw new Error(`${argument} does not exist`); }
    const parts = path.relative(root, real).split(path.sep);
    const isInside = parts.length > SCORES_FOLDER.length && SCORES_FOLDER.every((name, position) => parts[position] === name);
    if (!isInside) throw new Error(`${argument} is outside ${folder}`);
    if (!fs.statSync(real).isFile()) throw new Error(`${argument} is not a file`);
    return real;
}

// The settings the decision reads, as numbers and a boolean, from the kit's file (or the variables and defaults).
function loadSettings(root)
{
    const resolved = resolveKitSettings(process.env, root);
    const value = (name) => resolved[name].value;
    return {
        passScore: Number(value(SETTING.passScore)),
        scoringRounds: Number(value(SETTING.scoringRounds)),
        scoringEnd: value(SETTING.scoringEnd),
        scoringStall: Number(value(SETTING.scoringStall)),
        autoRun: value(SETTING.autoRun) === SWITCH.on,
    };
}

function main(argv)
{
    const cwd = fs.realpathSync.native(process.cwd());
    const root = projectRoot(cwd);
    const settings = loadSettings(root);
    const { scoresFile, ceiling, closable, first, roundLimit, bought } = parseArguments(argv, settings.scoringEnd === SCORING_END.rounds);
    const scoresPath = checkedScoresPath(scoresFile, root, cwd);
    const rounds = roundsOfRun(parseRounds(fs.readFileSync(scoresPath, 'utf8'), scoresFile), first);
    console.log(decide({ rounds, settings, ceiling, closable, roundLimit, bought }).line);
}

function isMainModule()
{
    try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); }
    catch { return false; }
}

if (isMainModule())
{
    try { main(process.argv.slice(2)); }
    catch (error)
    {
        console.error(`${SCORING_NEXT_PREFIX} ${error.message}`);
        process.exitCode = SETTINGS_EXIT.failed;
    }
}
