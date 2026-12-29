# Shell and PowerShell

Follow [verification](../verification.md).

## Inventory

Check shebangs, `.sh`, `.ps1`, required shell versions, CI invocations, and existing lint/test tooling (`shellcheck`, `PSScriptAnalyzer`, Bats, Pester). Inventory scripts and subcommands from `--help` output.

## Smoke path

Run Bats or Pester when already installed, in a scratch directory. Exercise success and failure paths with `bash` or `pwsh`.

## PBT / fuzz

Run property or fuzz checks only when a harness is already installed. If not installed, report it as a gap. Do not add it.
