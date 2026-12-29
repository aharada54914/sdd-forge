# Ruby

Follow [verification](../verification.md).

## Inventory

Inspect `Gemfile.lock`, `.ruby-version`, and spec or test directories. Inventory routes with `rails routes` when Rails is already present.

## Smoke path

Run `bundle exec rspec` or the existing Minitest task. Smoke request specs for each in-scope route.

## PBT / fuzz

Use an installed property-based tool only when already installed. If not installed, report it as a gap. Do not add it.
