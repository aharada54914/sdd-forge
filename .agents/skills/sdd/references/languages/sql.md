# SQL

Follow [verification](../verification.md).

## Inventory

Identify migration order, dialect, engine version, application role, and existing SQL lint/test tooling (SQLFluff, pgTAP, schema check scripts). Inventory tables, constraints, and `*.sql` migration files.

## Smoke path

On a disposable matching engine, migrate an empty schema and a previous schema. Check constraints, rollback, and row counts.

## PBT / fuzz

Use pgTAP or a SQL property/fuzz harness only when already installed. If not installed, report it as a gap. Do not add it.
