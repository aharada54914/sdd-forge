# C# and .NET

Follow [verification](../verification.md).

## Inventory

Find `.sln`, `.csproj`, `global.json`, `Directory.Build.props`, and TargetFrameworks, plus existing test SDKs and lint/analyzer settings (Roslyn analyzers, `.editorconfig`, `dotnet format`). Inventory ASP.NET endpoints and CLI commands.

## Smoke path

Run `dotnet test` by default; use `dotnet test --no-build` only immediately after building the same change with the same configuration. Smoke each endpoint with `WebApplicationFactory` when that package is already present.

## PBT / fuzz

Use `FsCheck` only when already installed. If not installed, report it as a gap. Do not add it.
