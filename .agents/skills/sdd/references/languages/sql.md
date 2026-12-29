# SQL

Follow [verification](../verification.md).

## Inventory

Identify migration order, dialect, engine version, and application role. Inventory tables, constraints, and `*.sql` migration files.

## Smoke path

On a disposable matching engine, migrate an empty schema and a previous schema. Check constraints, rollback, and row counts.

## PBT / fuzz

Use an installed property or fuzz tool only when already installed. If not installed, report it as a gap. Do not add it.
