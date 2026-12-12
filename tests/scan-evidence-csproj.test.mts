// The pure csproj readers of scan-evidence-stacks/csproj.mts: the SDK a project names, the sources it links, and which evidence a test project may feed.
import assert from 'node:assert/strict';
import test from 'node:test';
import { countsFor, linkedSources, sdkOf, testRelsOf } from '../scripts/scan-evidence-stacks/csproj.mts';

test('sdkOf reads the Project attribute, then an Sdk element, then an Sdk.props import', () =>
{
    assert.equal(sdkOf('<Project Sdk="Microsoft.NET.Sdk.Web">\n</Project>'), 'Microsoft.NET.Sdk.Web');
    assert.equal(sdkOf('<Project>\n<Sdk Name="Microsoft.NET.Sdk.Worker" />\n</Project>'), 'Microsoft.NET.Sdk.Worker');
    assert.equal(sdkOf('<Project>\n<Import Project="Sdk.props" Sdk="Microsoft.NET.Sdk.Web" />\n</Project>'), 'Microsoft.NET.Sdk.Web');
    assert.equal(sdkOf('<Project>\n<Import Sdk="Microsoft.NET.Sdk.Web" Project="Sdk.props" />\n</Project>'), 'Microsoft.NET.Sdk.Web', 'any attribute order');
    assert.equal(sdkOf('<Project Sdk="A.Sdk">\n<Import Project="Sdk.props" Sdk="B.Sdk" />\n</Project>'), 'A.Sdk', 'the Project attribute comes first');
    assert.equal(sdkOf('<Project>\n<Import Project="Sdk.props" />\n</Project>'), '', 'an import with no Sdk');
    assert.equal(sdkOf('<Project>\n<Import Project="common.props" Sdk="Not.Used" />\n</Project>'), '', 'an import of another file');
    assert.equal(sdkOf(''), '');
});

test('linkedSources keeps each readable .cs link, with forward slashes', () =>
{
    const text = [
        '<Compile Include="..\\Shared\\Service.cs" />',
        '<Compile Remove="Old.cs" />',
        '<Compile Include="Up/Other.CS" Link="Other.cs" />',
        '<Compile Include="..\\Shared\\*.cs" />',
        '<Compile Include="$(SharedDir)\\Service.cs" />',
        '<Compile Include="Data.json" />',
        '<Compile Include="" />',
    ].join('\n');
    assert.deepEqual(linkedSources(text), ['../Shared/Service.cs', 'Up/Other.CS']);
    assert.deepEqual(linkedSources(''), []);
});

test('countsFor rejects an entry that is not fed by tests when the manifest is a test project one', () =>
{
    const tests = new Set(['tests/A.Tests/A.Tests.csproj']);
    assert.equal(countsFor({ notFromTests: true }, 'tests/A.Tests/A.Tests.csproj', tests), false);
    assert.equal(countsFor({ notFromTests: true }, 'src/Api/Api.csproj', tests), true);
    assert.equal(countsFor({}, 'tests/A.Tests/A.Tests.csproj', tests), true, 'an entry with no flag counts every manifest');
});

test('testRelsOf lists test projects, and a props file only where every project at or below it is a test one', () =>
{
    const projects = [
        { rel: 'src/Api/Api.csproj', dir: 'src/Api', kind: 'web' },
        { rel: 'tests/One/One.csproj', dir: 'tests/One', kind: 'test' },
        { rel: 'tests/Two/Two.csproj', dir: 'tests/Two', kind: 'test' },
    ];
    const rels = testRelsOf(projects, ['Directory.Build.props', 'tests/Directory.Build.props', 'empty/Directory.Build.props']);
    assert.deepEqual([...rels].sort(), ['tests/Directory.Build.props', 'tests/One/One.csproj', 'tests/Two/Two.csproj']);
});
