# Go

Follow [verification](../verification.md).

## Inventory

Enumerate `go.work` modules, `go.mod` versions, and build tags. Inventory HTTP or gRPC registrations and `main` subcommands.

## Smoke path

Run `go test -count=1 ./...` per affected module. Smoke each endpoint with `httptest` when that package is already in use.

## PBT / fuzz

Use `go test -fuzz` or `rapid` only when already installed. If not installed, report it as a gap. Do not add it.
