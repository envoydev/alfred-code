# Runtime versions around the floor

The SKILL.md body is written to the .NET 10 / C# 14 floor. These are the deltas at and around it - read them before assuming another runtime behaves the same way; nothing here changes the floor rules.

- **.NET 10 (the floor):** all of `ExecuteAsync` now runs on a background thread - the runtime wraps it in `Task.Run` inside `StartAsync`, so its synchronous prefix (the code before the first real `await`) no longer blocks other services from starting. The classic `await Task.Yield()` at the top of `ExecuteAsync` is no longer needed. If you *want* code to run synchronously during startup, that is now the wrong place - put it in the constructor, override `StartAsync` before calling `base.StartAsync`, or implement `IHostedLifecycleService`. Below the floor (.NET 8 / 9) the synchronous prefix still blocks startup - keep the `Task.Yield()` there.
- **.NET 11+:** `IHost.RunAsync`/`StopAsync` (and their synchronous forms) *throw* the captured `BackgroundService` exception instead of completing quietly when a worker fails under `StopHost`, so the process exits non-zero. On the .NET 10 floor you get only the log entry, so the explicit handling stands.
