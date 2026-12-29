# Python

Follow [verification](../verification.md).

## Inventory

Read `pyproject.toml`, `requirements`, tox/nox config, CI interpreter matrix, and existing lint/typecheck configuration (Ruff, Flake8, mypy, pyright). Inventory FastAPI routes, Django URLs, and CLI subcommands when present.

## Smoke path

Run pytest or unittest via the project's virtual environment or runner (for example `.venv/bin/python -m pytest -ra` or `python3 -m pytest -ra`). Smoke CLI `--help` plus one representative invocation.

## PBT / fuzz

Use Hypothesis or Atheris only when already installed. If not installed, report it as a gap. Do not add it.
