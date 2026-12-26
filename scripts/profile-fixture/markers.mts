// The marker files of each profile: the project a fixture starts from.
import type { Files } from './types.mts';

const pkg = (scripts: Record<string, string>, deps: Record<string, string> = {}): string => `${JSON.stringify({ name: 'fixture', version: '1.0.0', private: true, scripts, dependencies: deps }, null, 2)}\n`;
const csproj = (sdk: string, props = '', items = ''): string => `<Project Sdk="${sdk}">\n  <PropertyGroup>\n    <TargetFramework>net9.0</TargetFramework>\n${props ? `    ${props}\n` : ''}  </PropertyGroup>\n${items ? `  <ItemGroup>\n    ${items}\n  </ItemGroup>\n` : ''}</Project>\n`;
const TSCONFIG = '{ "compilerOptions": { "strict": true, "target": "ES2022" } }\n';
const PROGRAM = 'Console.WriteLine("fixture");\n';
const ANGULAR: Files = {
    'package.json': pkg({ build: 'ng build', test: 'ng test' }, { '@angular/core': '^20.0.0' }),
    'angular.json': '{ "version": 1, "projects": { "fixture": { "projectType": "application", "root": "" } } }\n',
    'tsconfig.json': TSCONFIG,
    'src/app/app.component.ts': "import { Component } from '@angular/core';\n\n@Component({ selector: 'app-root', template: '' })\nexport class AppComponent {}\n",
};
// The least each stack's detection (init-install.md step 3) needs to read the project as that stack.
export const MARKERS: Record<string, Files> = {
    bare: { 'README.md': '# Fixture\n\nA project with no stack marker.\n' },
    typescript: { 'package.json': pkg({ build: 'tsc', test: 'node --test' }), 'tsconfig.json': TSCONFIG, 'src/index.ts': 'export const answer = 42;\n' },
    javascript: { 'package.json': pkg({ test: 'node --test' }), 'src/index.js': "'use strict';\nmodule.exports = { answer: 42 };\n" },
    'web-angular': ANGULAR,
    'ionic-angular': { ...ANGULAR, 'ionic.config.json': '{ "name": "fixture", "type": "angular" }\n', 'capacitor.config.ts': "export default { appId: 'dev.fixture', appName: 'fixture', webDir: 'www' };\n" },
    'browser-extension': { 'package.json': pkg({ build: 'tsc', test: 'node --test' }), 'tsconfig.json': TSCONFIG, 'manifest.json': '{ "manifest_version": 3, "name": "fixture", "version": "1.0.0" }\n', 'src/background.ts': 'export {};\n' },
    aspnet: { 'src/Api/Api.csproj': csproj('Microsoft.NET.Sdk.Web'), 'src/Api/Program.cs': 'var app = WebApplication.CreateBuilder(args).Build();\napp.Run();\n' },
    console: { 'src/App/App.csproj': csproj('Microsoft.NET.Sdk', '<OutputType>Exe</OutputType>'), 'src/App/Program.cs': PROGRAM },
    'windows-service': { 'src/Svc/Svc.csproj': csproj('Microsoft.NET.Sdk.Worker', '<OutputType>Exe</OutputType>', '<PackageReference Include="Microsoft.Extensions.Hosting.WindowsServices" Version="9.0.0" />'), 'src/Svc/Program.cs': PROGRAM },
    wpf: { 'src/Desk/Desk.csproj': csproj('Microsoft.NET.Sdk', '<OutputType>WinExe</OutputType><UseWPF>true</UseWPF>'), 'src/Desk/App.xaml': '<Application x:Class="Desk.App" />\n' },
    winforms: { 'src/Forms/Forms.csproj': csproj('Microsoft.NET.Sdk', '<OutputType>WinExe</OutputType><UseWindowsForms>true</UseWindowsForms>'), 'src/Forms/Program.cs': PROGRAM },
    data: { 'src/Data/Data.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n  <ItemGroup>\n    <PackageReference Include="Microsoft.EntityFrameworkCore.SqlServer" Version="10.0.0" />\n  </ItemGroup>\n</Project>\n', 'src/Data/Migrations/AppDbContextModelSnapshot.cs': '// EF Core model snapshot\n', 'db/schema.sql': 'CREATE TABLE item (id INTEGER PRIMARY KEY, name TEXT NOT NULL);\n' },
    devops: { Dockerfile: 'FROM node:22-alpine\n', '.github/workflows/ci.yml': 'name: ci\non: push\njobs: {}\n' },
};
