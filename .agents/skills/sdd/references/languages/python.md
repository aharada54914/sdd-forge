# Python

Follow [verification](../verification.md).

## Inventory

Read `pyproject.toml`, `requirements`, tox config, and the CI interpreter matrix. Inventory FastAPI routes, Django URLs, and CLI subcommands when present.

## Smoke path

Run `python -m pytest -ra` or unittest discovery with the project environment. Smoke CLI `--help` plus one representative invocation.

## PBT / fuzz

Use Hypothesis or Atheris only when already installed. If not installed, report it as a gap. Do not add it.
