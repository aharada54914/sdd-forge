# Ruby

Follow [verification](../verification.md).

## Inventory

Inspect `Gemfile.lock`, `.ruby-version`, spec or test directories, and existing lint/type tooling (RuboCop, StandardRB, Sorbet, Steep). Inventory routes with `rails routes` when Rails is already present.

## Smoke path

Run `bundle exec rspec` or the existing Minitest task. Smoke request specs for each in-scope route.

## PBT / fuzz

Use PropCheck or Rantly only when already installed in `Gemfile.lock`. If not installed, report it as a gap. Do not add it.
