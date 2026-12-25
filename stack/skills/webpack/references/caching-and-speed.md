# Caching, transpilers, profiling

Loaded from the `webpack` skill when builds are slow or the cache misbehaves.

## Filesystem cache - the highest-leverage setting, and its pitfalls

```js
cache: {
  type: 'filesystem',
  cacheDirectory: path.resolve(__dirname, 'node_modules/.cache/webpack'),
  buildDependencies: { config: [__filename] },
},
```

- **Always set `config: [__filename]`** - webpack-cli adds the config file it loads by itself, but a build started through webpack's Node API gets no such entry, and there an edit to the config or a helper it requires serves a stale cache. Webpack follows the require graph from `__filename`, so a shared base config imported by each package's config is tracked automatically.
- The cache keys on the config's `name`, the mode and `cache.version` - the Node version or an environment variable your config reads does NOT invalidate anything until folded into `cache.version`/`cache.name`.
- **Monorepo trap**: `snapshot.managedPaths` treats all of node_modules as immutable, but linked workspace packages live there and DO change. Exclude your scope, and watch it:

```js
snapshot: { managedPaths: [/^(.+?[\\/]node_modules[\\/])(?!@myscope[\\/])/] },
watchOptions: { ignored: /node_modules\/(?!@myscope\/)/ },
```

## Transpiler ranking (speed multiples are largely vendor-reported - directional, not exact)

1. **swc-loader** (default): near-esbuild speed, mature integration, emits decorator metadata (`emitDecoratorMetadata`), which esbuild cannot, plugin support.
2. **esbuild-loader**: fastest; no `emitDecoratorMetadata`.
3. **babel-loader + preset-typescript**: only when existing Babel plugins force it. Helper hygiene: `@babel/plugin-transform-runtime` with `@babel/runtime` as an externalized dependency, never per-file inlined helpers; a library injects NO core-js polyfills - that's the consuming app's call.
4. **ts-loader**: the only loader that type-checks and emits declarations natively, and the slowest on rebuilds - `transpileOnly: true` + fork-ts-checker makes it competitive. For JS alongside TS under ts-loader: `allowJs: true` (swc/esbuild need nothing - they parse JS in the same rule).

All single-file transpilers require `isolatedModules`/`verbatimModuleSyntax` - which bar references to an ambient `const enum` and demand `export type` re-exports; that's a feature (source stays portable across transpilers).

`thread-loader` is deprecated, and ts-loader 10 fails behind it. From webpack 5.114 a rule's loaders run on webpack's own threads instead: `experiments.threads: true` plus `threads: true` on the rule, under the skill's tilde pin. Keep a loader that loads a native addon or changes process-global state on the main thread: webpack does not support it in a thread. Threads only pay for themselves on Babel/ts-loader-heavy builds - with swc/esbuild they usually ADD overhead, and their startup cost hurts small library builds.

## Profiling

- `webpack --profile --json > stats.json` into **Statoscope** (module maps, validation rules, build diffing) or webpack-bundle-analyzer.
- `stats: 'detailed'` / `optimizationBailout: true` - the why-was-this-not-tree-shaken answer.
- `speed-measure-webpack-plugin` wraps plugin internals and breaks with mini-css-extract-plugin and friends - scratch-config only, never the real build; treat its numbers as approximate.
- Minification benchmarks: swc minify lands within about 1% of Terser's gzip size, more often under it than over, at roughly 10x the speed or more (esbuild's gzip runs 3-14% over Terser's) - hence the skill's rule: the built-in Terser until minification dominates CI, then `swcMinify`. It is a static of the plugin webpack bundles: minimizer-webpack-plugin from 5.108, terser-webpack-plugin before it.
