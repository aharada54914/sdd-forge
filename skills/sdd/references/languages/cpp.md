# C and C++

Follow [verification](../verification.md).

## Inventory

Find `CMakeLists.txt`, presets, `compile_commands.json`, or a Makefile. Inventory CLI options from `--help` and public headers.

## Smoke path

Build out of tree and run `ctest --output-on-failure` in the configured build directory. Exercise the binary with boundary-sized inputs.

## PBT / fuzz

Use libFuzzer only when existing fuzz configuration is already present. If not installed, report it as a gap. Do not add it.
