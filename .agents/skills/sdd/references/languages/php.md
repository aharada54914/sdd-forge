# PHP

Follow [verification](../verification.md).

## Inventory

Inspect `composer.json`, `composer.lock`, `phpunit.xml`, required extensions, and existing lint/type tooling (PHPStan, Psalm, PHP_CodeSniffer). Inventory routes with `php artisan route:list` or the Symfony route list when those tools already exist.

## Smoke path

Run `vendor/bin/phpunit` when it is already installed. Smoke each in-scope route against a disposable application.

## PBT / fuzz

Use Eris or another property-based test tool only when already installed in `composer.json`. If not installed, report it as a gap. Do not add it.
