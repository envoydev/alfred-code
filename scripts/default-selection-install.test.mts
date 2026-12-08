// The default install in the projects the stack detection and the evidence rows have to get right (default-selection/), and
// the installs that already hold something: a stamp with nothing under it, a legacy copy, a bare `update`.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { POSIX_ONLY } from './seed-sandbox.mts';
import { TS_PROJECT, agentsOf, cleanup, expected, manifest, run, sandbox, skillsOf } from './default-selection-sandbox.mts';

const WEB = '<Project Sdk="Microsoft.NET.Sdk.Web">\n<ItemGroup><PackageReference Include="Microsoft.EntityFrameworkCore.Sqlite" Version="9.0.0" /></ItemGroup>\n</Project>\n';
const XUNIT_V3 = '<Project Sdk="Microsoft.NET.Sdk">\n<PropertyGroup><OutputType>Exe</OutputType></PropertyGroup>\n<ItemGroup><PackageReference Include="xunit.v3" Version="1.0.0" /></ItemGroup>\n</Project>\n';
const LIBRARY = '<Project Sdk="Microsoft.NET.Sdk">\n<PropertyGroup><TargetFramework>net9.0</TargetFramework></PropertyGroup>\n</Project>\n';
const SCOPE = ['--scope', 'project'];

const wipe = (repo: string): void =>
{
    for (const dir of ['skills', 'agents', 'rules', 'hooks']) fs.rmSync(path.join(repo, '.claude', dir), { recursive: true, force: true });
    fs.rmSync(path.join(repo, '.alfred'), { recursive: true, force: true });
};

test('an ASP.NET project with an xunit v3 Exe test project gets aspnet and data, never console', POSIX_ONLY, () =>
{
    const box = sandbox({ 'src/Api/Api.csproj': WEB, 'tests/Api.Tests/Api.Tests.csproj': XUNIT_V3 });
    try
    {
        const out = run(box, ['install', ...SCOPE]);
        assert.ok(agentsOf(box.repo).includes('aspnet-implementer'));
        assert.ok(agentsOf(box.repo).includes('data-implementer'));
        assert.ok(!agentsOf(box.repo).includes('console-implementer'), 'a test project is no console app');
        assert.match(out, /selection: always \+ aspnet \+ data \+ evidence [^()]*\bsqlite\b/);
    }
    finally { cleanup(box); }
});

test('the evidence rows join the default: npm for a lockfile, sqlite for EF Core SQLite, postgres for a compose service', POSIX_ONLY, () =>
{
    const ts = sandbox({ ...TS_PROJECT, 'package-lock.json': '{}\n' });
    const compose = sandbox({ 'compose.yml': 'services:\n  db:\n    image: postgres:16\n' });
    try
    {
        const out = run(ts, ['install', ...SCOPE]);
        assert.deepEqual(skillsOf(ts.repo), [...expected(['typescript'], { skills: ['npm'] }).skills].sort());
        assert.ok(skillsOf(ts.repo).includes('npm'));
        assert.match(out, /selection: always \+ typescript \+ evidence npm \(/);
        run(compose, ['install', ...SCOPE]);
        assert.ok(skillsOf(compose.repo).includes('postgres'), 'a compose postgres service picks the postgres skill with no stack');
    }
    finally { cleanup(ts); cleanup(compose); }
});

test('a repo of .NET libraries only takes the baseline and says the surface is still to be asked', POSIX_ONLY, () =>
{
    const box = sandbox({ 'src/Lib/Lib.csproj': LIBRARY, 'tests/Lib.Tests/Lib.Tests.csproj': XUNIT_V3 });
    try
    {
        const out = run(box, ['install', ...SCOPE]);
        assert.deepEqual(skillsOf(box.repo), [...expected([]).skills].sort());
        assert.ok(!agentsOf(box.repo).includes('console-implementer'));
        assert.match(out, /selection: every \.NET project here is a class library, so no \.NET stack is picked - \/alfred-code:init asks which surface they serve/);
    }
    finally { cleanup(box); }
});

test('a plain install over a stamp with nothing installed takes the default and says so, --all named', POSIX_ONLY, () =>
{
    const box = sandbox(TS_PROJECT);
    try
    {
        run(box, ['install', ...SCOPE]);
        wipe(box.repo);
        assert.deepEqual(skillsOf(box.repo), []);
        const out = run(box, ['install', ...SCOPE]);
        assert.deepEqual(skillsOf(box.repo), [...expected(['typescript']).skills].sort());
        assert.match(out, /selection: this project holds a stamp but no install, so it takes the default for a new one \(--all installs the whole library\)/);
        assert.match(out, /selection: always \+ typescript \(/);
        assert.ok(!out.includes('selection: kept'), 'it keeps nothing, and does not say it does');
    }
    finally { cleanup(box); }
});

test('a bare update over a stamp with nothing installed takes the default too', POSIX_ONLY, () =>
{
    const box = sandbox(TS_PROJECT);
    try
    {
        run(box, ['install', ...SCOPE]);
        wipe(box.repo);
        const out = run(box, ['update', ...SCOPE]);
        assert.deepEqual(skillsOf(box.repo), [...expected(['typescript']).skills].sort());
        assert.match(out, /holds a stamp but no install/);
    }
    finally { cleanup(box); }
});

test('a bare update over a whole-library install keeps every skill', POSIX_ONLY, () =>
{
    const box = sandbox(TS_PROJECT);
    try
    {
        run(box, ['install', ...SCOPE, '--all']);
        const out = run(box, ['update', ...SCOPE]);
        assert.equal(skillsOf(box.repo).length, manifest.skills.length);
        assert.match(out, /selection: kept/);
    }
    finally { cleanup(box); }
});

test('a legacy copy with no stamp is read back as it is, never narrowed', POSIX_ONLY, () =>
{
    // Two of the three signatures of a record-less copy-route install (`legacySignature`): a stack hook file and a stack env key.
    const box = sandbox({
        ...TS_PROJECT,
        '.claude/hooks/guard-catastrophic-rm.js': '// legacy copy\n',
        '.claude/settings.json': '{ "env": { "ALFRED_CODE_DOCS_PATH": ".claude/docs" } }\n',
        '.claude/skills/dotnet/SKILL.md': '---\nname: dotnet\ndescription: a copy the old install made\n---\n',
    });
    try
    {
        const out = run(box, ['install', ...SCOPE]);
        assert.match(out, /selection: kept/);
        assert.ok(!/selection: always/.test(out), 'a legacy install takes no default');
        assert.ok(skillsOf(box.repo).includes('dotnet'), 'the copy it held stays');
    }
    finally { cleanup(box); }
});
