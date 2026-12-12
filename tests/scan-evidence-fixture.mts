// The shared fixture of the scan-evidence suites (scan-evidence-*.test.mts): the script and catalog paths, the temp root, the signal tree and the scan runner.

import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const SCRIPT = path.join(import.meta.dirname, '..', 'scripts', 'scan-evidence.js');
export const CATALOG = path.join(import.meta.dirname, '..', 'meta', 'evidence.json');
export const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'evscan-suite-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

// One fixture tree exercising every signal kind, the skip-list, and the depth cap.
export function buildFixture(): string
{
    const root = fs.mkdtempSync(path.join(TMP, 'evscan-'));
    const put = (rel: string, text: string): void =>
    {
        const p = path.join(root, rel);
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, text);
    };
    put('src/Api/Api.csproj', `<Project Sdk="Microsoft.NET.Sdk.Web">
  <ItemGroup>
    <PackageReference Include="MassTransit" Version="8.0.0" />
    <PackageReference Include="Swashbuckle.AspNetCore" Version="6.5.0" />
  </ItemGroup>
</Project>`);
    put('Directory.Packages.props', `<Project>
  <ItemGroup>
    <PackageVersion Include="Npgsql" Version="8.0.0" />
    <PackageVersion Include="Aspire.Hosting" Version="9.0.0" />
  </ItemGroup>
</Project>`);
    // CPM: the version-less PackageReference is the usage signal the central pin corroborates
    put('src/Worker/Worker.csproj', `<Project Sdk="Microsoft.NET.Sdk">
  <ItemGroup>
    <PackageReference Include="Npgsql" />
  </ItemGroup>
</Project>`);
    put('src/Gen/Gen.csproj', `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><IsRoslynComponent>true</IsRoslynComponent></PropertyGroup>
</Project>`);
    put('web/package.json', JSON.stringify({ dependencies: { '@angular/material': '^17.0.0', '@angular/core': '^16.2.0' }, devDependencies: { '@playwright/test': '^1.40.0' } }));
    put('nx.json', '{}');
    // content signal: a regex over a catalog-named code file (not a manifest)
    put('src/Api/Program.cs', 'app.MapGet("/health", () => "ok");\n');
    // brownfield view controller - no [ApiController], the base class is the signal
    put('src/Web/HomeController.cs', 'public class HomeController : Controller\n{\n}\n');
    // clean-architecture layer naming - a file-existence signal
    put('src/Shop.Domain/Shop.Domain.csproj', '<Project Sdk="Microsoft.NET.Sdk"></Project>');
    // skip-list: a signal that exists ONLY under node_modules must not be found
    put('node_modules/somepkg/somepkg.csproj', '<PackageReference Include="BenchmarkDotNet" Version="0.13.0" />');
    // depth cap: a manifest buried deeper than the cap must not be found
    put('a/b/c/d/e/f/g/Deep.csproj', '<PackageReference Include="Grpc.AspNetCore" Version="2.60.0" />');
    return root;
}

export type Layer = Record<string, string>;
export type Found = { skills: Layer; mcps: Layer; plugins: Layer };

export function scan(root: string): Found
{
    const out = execFileSync(process.execPath, [SCRIPT, '--root', root, '--catalog', CATALOG], { encoding: 'utf8' });
    return JSON.parse(out).found;
}
