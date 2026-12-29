# Swift

Follow [verification](../verification.md).

## Inventory

Read `Package.swift`, Xcode schemes, and deployment targets. Inventory screens, navigation destinations, and the public API.

## Smoke path

Run `swift test` or `xcodebuild test` on an available simulator. Smoke each screen with XCUITest when a simulator is available.

## PBT / fuzz

Use `SwiftCheck` only when already installed. If not installed, report it as a gap. Do not add it.
