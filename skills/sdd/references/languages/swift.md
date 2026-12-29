# Swift

Follow [verification](../verification.md).

## Inventory

Read `Package.swift`, Xcode schemes, deployment targets, test targets, and existing lint config (SwiftLint, swift-format). Inventory screens, navigation destinations, and the public API.

## Smoke path

Run `swift test` for SwiftPM packages (no simulator required). On macOS for Xcode app targets, run `xcodebuild test -scheme <scheme> -destination <destination>` and smoke each screen with XCUITest when a simulator is available.

## PBT / fuzz

Use `SwiftCheck` only when already installed. If not installed, report it as a gap. Do not add it.
