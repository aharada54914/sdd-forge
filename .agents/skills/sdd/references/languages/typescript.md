# JavaScript and TypeScript

Follow [verification](../verification.md).

## Inventory

Read `package.json` (including existing test, lint, and typecheck scripts such as ESLint, Biome, and `tsc`), the lockfile, `tsconfig`, and workspace layout. Inventory `exports`, `bin`, and HTTP routes when present.

## Smoke path

Run the package test script in single-run mode. Typecheck with the local `tsc --noEmit` when that script or binary already exists. Exercise the built export as a consumer.

## PBT / fuzz

Use `fast-check` or `Jazzer.js` only when already installed. If not installed, report it as a gap. Do not add it.
