# C and C++

Follow [verification](../verification.md).

## Inventory

Find `CMakeLists.txt`, presets, `compile_commands.json`, or a Makefile, plus existing test targets and lint/static-analysis config (`clang-tidy`, `cppcheck`, or compiler warning flags). Inventory CLI options from `--help` and public headers.

## Smoke path

Build out of tree and run `ctest --output-on-failure --no-tests=error` (where supported) in the configured build directory, or run the existing Makefile `test`/`check` target. Exercise the binary with boundary-sized inputs.

## PBT / fuzz

Use libFuzzer only when existing fuzz configuration is already present. If not installed, report it as a gap. Do not add it.
