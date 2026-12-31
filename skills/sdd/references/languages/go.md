# Go

Follow [verification](../verification.md).

## Inventory

Enumerate `go.work` modules, `go.mod` versions, build tags, and existing lint/vet configuration (`go vet`, `golangci-lint`, `staticcheck`, CI commands). Inventory HTTP or gRPC registrations and `main` subcommands.

## Smoke path

Run `go test -count=1 ./...` per affected module. Smoke each HTTP handler with the standard library `httptest` package.

## PBT / fuzz

`go test -fuzz` is built into Go 1.18+; run existing `Fuzz*` targets only when already present (for example `go test -fuzz='^FuzzParse$' -fuzztime=10s ./pkg/parser`). Use `rapid` only when already installed in `go.mod`. If no fuzz target or property library is present, report it as a gap. Do not add it.
