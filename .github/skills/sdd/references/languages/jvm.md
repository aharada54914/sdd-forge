# Java and Kotlin

Follow [verification](../verification.md).

## Inventory

Read `pom.xml`, `build.gradle`, or `build.gradle.kts`, wrapper scripts (`mvnw`/`gradlew`), JDK version, source sets, and existing lint/static-analysis plugins (Checkstyle, SpotBugs, ktlint, detekt). Inventory Spring mappings, OpenAPI specs, and modules.

## Smoke path

Prefer the project wrapper (`./mvnw -o verify` / `./gradlew --offline check`, or `mvnw.cmd` / `gradlew.bat` on Windows) over global `mvn`/`gradle` when local caches exist; if offline dependencies are missing, record `not-run` rather than a product failure. Confirm the named test class actually ran.

## PBT / fuzz

Use `jqwik` only when already installed. If not installed, report it as a gap. Do not add it.
