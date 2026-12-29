# Rust

Follow [verification](../verification.md).

## Inventory

Read `Cargo.toml` workspace members, features, toolchain pin, and existing lint configuration (`cargo clippy`, `[workspace.lints]`, CI checks). Inventory router registrations, `clap` subcommands, and the public API.

## Smoke path

Run `cargo test --locked --offline --workspace` when those flags match the project. Smoke each public entry under `tests/`.

## PBT / fuzz

Use `proptest` or `cargo-fuzz` only when already installed. If not installed, report it as a gap. Do not add it.
