// THE D8 A/B FIXTURES - the tracked builder the billed D8 A/B of 2026-11-03 stands on.
// `scripts/profile-fixture.mts` writes only a stack's marker files; this lays a task's real code over a profile-fixture
// project: a shared base (`common/angular`, `common/dotnet`), then the task's own `files/`. A task's `reference/` (one
// correct answer) is laid only by `check` and shown to the grader - never by `build`.
//
//   node scripts/d8-ab-fixtures.mts list
//   node scripts/d8-ab-fixtures.mts check <id> [--cache <dir>]
//   node scripts/d8-ab-fixtures.mts build <id> <workdir> --export <dir> [--cache <dir>]
//
// `check` needs no stack install and no `claude`: in a temp dir it proves the base suite green except the acceptance
// test, which is red, then the reference green with the acceptance count passed, and the size trigger present. `build`
// installs the stack from an export (profile-fixture), lays the task, installs dependencies through the shared caches
// under <cache> (never the user's own npm or NuGet folders) and commits the result as the run's base.
import crypto from 'node:crypto';
import { blockingStdio } from '../stack/hooks/hook-prelude.mts';
import { fixturesCommand } from './d8-ab-fixtures/command.mts';

blockingStdio();
process.exitCode = fixturesCommand(process.argv.slice(2));
