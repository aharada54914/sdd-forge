# Web UI

Follow [verification](../verification.md).

## Inventory

Find Playwright or other browser config, frontend routes, HTML entry points, and existing lint/typecheck config (ESLint, Biome, `tsc`). Inventory the route table as the denominator for route coverage, reported separately from AC-derived journey coverage.

## Smoke path

Drive the actual screen with the existing browser harness. Check load errors and the primary control. A production build alone cannot confirm interaction.

## PBT / fuzz

Keep existing UI property tests only when already installed. If no browser or property harness is installed, report it as a gap. Do not add it.
