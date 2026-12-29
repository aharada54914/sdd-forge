# Shell and PowerShell

Follow [verification](../verification.md).

## Inventory

Check shebangs, `.sh`, `.ps1`, required shell versions, and CI invocation. Inventory scripts and subcommands from `--help` output.

## Smoke path

Run Bats or Pester when already installed, in a scratch directory. Exercise success and failure paths with `bash` or `pwsh`.

## PBT / fuzz

Property and fuzz checks apply only when a tool is already installed. If not installed, report it as a gap. Do not add it.
