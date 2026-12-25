# Ionic + Capacitor version notes

The hub (`SKILL.md`) stays version-agnostic. This file is the orientation map for the two version axes the skill spans - **Ionic Framework** (the UI toolkit) and **Capacitor** (the native runtime), which version independently and must not be conflated. It carries the floors, the per-major deltas that actually bite, and where to fetch the full migration guide - fetch the linked guide live for the exhaustive list; this is the index, not a vendored changelog.

## Ionic Framework

Floor: Ionic 8 (Ionic 7 left support on 2025-04-17 - a v7 app takes the 7 -> 8 hop below first). Current: Ionic 9 (needs Angular 18-22; Ionic 8 supports Angular 16-20 - an Angular 21 or 22 workspace needs Ionic 9; the house floor is Angular 17+ either way). Prefer the 9 path.

- **Standalone entry point, per major** - Ionic 8: import UI components and `provideIonicAngular()` from `@ionic/angular/standalone`, because the bare `@ionic/angular` barrel pulls in lazy-loaded code that defeats tree-shaking. Ionic 9: standalone IS the default `@ionic/angular` entry and the lazy barrel moved to `@ionic/angular/lazy`. Resolve the path against the installed major via the documentation tools before the first import, never from recall. (Hub: Components and structure.)
- **Zoneless, per major** - Ionic 8 keeps Zone.js as a peer dependency and is not zoneless-compatible whatever Angular runs underneath: keep `zone.js` in the polyfills; signals are still fine in your own layer, they just do not make Ionic's components zoneless. Ionic 9 ships official zoneless support and Angular 21+ defaults to it, so a plain field set from an async callback no longer repaints on its own - state flows through signals (or `markForCheck()`), which the hub's signals-first rules already satisfy. (Hub: Change detection and zoneless.)
- **Shell change detection, per major** - Ionic 8's docs bar OnPush on any component hosting `IonRouterOutlet` or `IonNav`: it stops lifecycle hooks such as `ngOnInit` from firing and breaks async rendering. Ionic 9's docs narrow it: the `IonRouterOutlet` / `IonTabs` host and every component above it stay eager while pages keep state in plain fields, a page may be OnPush once its state is a signal or it calls `markForCheck()`, and an `IonNav` host is fine either way - its pages are checked as root views. (Hub: Change detection and zoneless.)

- **8 -> 9** (fetch <https://ionicframework.com/docs/updating/9-0>): Angular 16 and 17 dropped (18-22 supported); official zoneless support (Hub: Change detection and zoneless); browserslist floors raised (Chrome / Edge 89, Firefox 75, Safari / iOS 16); on Angular 22's OnPush default Ionic's own components are OnPush-ready and `ng update` migrates existing components to keep their prior behavior - the `IonRouterOutlet` / `IonTabs` shell stays `Eager` explicitly while pages keep state in plain fields (Hub: Change detection and zoneless).
- **7 -> 8** (fetch <https://ionicframework.com/docs/updating/8-0>):
  - Legacy form syntax removed - `label` / `fill` / `helperText` / `errorText` / `counter` live on `IonInput` / `IonTextarea` / `IonSelect`, never slotted in `IonItem`; the `legacy` property is gone. (Hub: Form controls.)
  - Dark mode: import the dark palette via `dark.always.css` / `dark.class.css` / `dark.system.css`; palettes target `:root`, not `body`. Light defaults now import from `core.css`.
  - Step tokens split: `--ion-color-step-N` became `--ion-background-color-step-N` + `--ion-text-color-step-N`.
  - `--ion-default-dynamic-font` renamed `--ion-dynamic-font` (Dynamic Type, on by default).
  - `IonPicker` is now the inline component; the old one is `IonPickerLegacy` (deprecated). `Nav.getLength()` returns a `Promise`. `IonBackButtonDelegate` import became `IonBackButton`.
- **6 -> 7** (fetch <https://ionicframework.com/docs/updating/7-0>): Angular 14+, and the old virtual-scroll component was removed - use Angular CDK virtual scroll (Hub: Large lists).

## Capacitor

Floor: Capacitor 8 (v7 left support on 2026-12-08). Current: Capacitor 9 (v8 gets critical fixes until 2027-05-30). Prefer the 9 path. A v6 or v7 project: upgrade first, `npx cap migrate` - majors cannot be skipped, so go 6 -> 7 -> 8 -> 9 in steps, the command automating most of each hop.

- **6 -> 7** (fetch <https://capacitorjs.com/docs/updating/7-0>): Node 20+, Xcode 16, iOS target 14, Android Studio Ladybug + JDK 21, Kotlin 1.9.25, minSdk 23 / targetSdk 35; removed `bundledWebRuntime` and `cordova.staticPlugins`.
- **7 -> 8** (fetch <https://capacitorjs.com/docs/updating/8-0>): Node 22+, Xcode 26, iOS target 15, Swift Package Manager is the default iOS dependency manager (CocoaPods via `--packagemanager CocoaPods`), Android Studio Otter + Kotlin 2.2.20, minSdk 24 / compile+target 36, edge-to-edge via the System Bars plugin + CSS `env()` (Hub: Components; `capacitor-release` owns the SPM iOS-build change).
- **8 -> 9** (fetch <https://capacitorjs.com/docs/updating/9-0>): Node 24+, Xcode 27, iOS target 16, Android Studio 2026.1.4 + AGP 9, minSdk 26 / compile+target 37. iOS boots from a SwiftUI `App` struct - `npx cap migrate` rewrites a project that still has the template shape and prints the manual steps for any other; from 8.4 or older, read the 8.5 guide first. `cap run` takes one `--url` in place of `-l` / `--host` / `--port`. Release builds run R8, so test a release build. System Bars no longer injects `--safe-area-inset-*` by default, so read `env(safe-area-inset-*)`. Target 37 needs the `ACCESS_LOCAL_NETWORK` permission, declared and requested at run time, to reach a device or dev server on the local network.
- Support policy - which majors are still maintained, the signal for when to raise the floor: <https://capacitorjs.com/docs/main/reference/support-policy>
