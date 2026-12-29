# PHP

Follow [verification](../verification.md).

## Inventory

Inspect `composer.json`, `composer.lock`, `phpunit.xml`, and required extensions. Inventory routes with `php artisan route:list` or the Symfony route list when those tools already exist.

## Smoke path

Run `vendor/bin/phpunit` when it is already installed. Smoke each in-scope route against a disposable application.

## PBT / fuzz

Use an installed property-based tool only when already installed. If not installed, report it as a gap. Do not add it.
