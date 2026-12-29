# Java and Kotlin

Follow [verification](../verification.md).

## Inventory

Read `pom.xml` or `build.gradle.kts`, the wrapper version, JDK, and source sets. Inventory Spring mappings, OpenAPI, and modules.

## Smoke path

Run `mvn -o verify` or `gradle --offline check` with the pinned local toolchain when those tools already exist. Confirm the named test class actually ran.

## PBT / fuzz

Use `jqwik` only when already installed. If not installed, report it as a gap. Do not add it.
