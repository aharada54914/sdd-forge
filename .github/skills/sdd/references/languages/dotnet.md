# C# and .NET

Follow [verification](../verification.md).

## Inventory

Find `.sln`, `.csproj`, `global.json`, and TargetFrameworks. Inventory ASP.NET endpoints and CLI commands.

## Smoke path

Run `dotnet test --no-build` when the project already builds that way. Smoke each endpoint with `WebApplicationFactory` when that package is already present.

## PBT / fuzz

Use `FsCheck` only when already installed. If not installed, report it as a gap. Do not add it.
