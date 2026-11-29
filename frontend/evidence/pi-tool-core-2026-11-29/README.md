# Pi Restricted Tool Core Evidence

Date: 2026-11-29.

This evidence covers the isolated `pi-tool-v1` core only. It does not claim
that Pi tools are available in the production Run/API/UI.

## Verification

- `tests/test_pi_harness.py`: 12 passed.
- `tests/test_plan_suggestions.py`, project references and workflow regressions:
  163 passed.
- Full Python suite with the required Pi runtime: 1594 passed.
- Frontend: 2526 tests passed.
- Frontend TypeScript: `pnpm exec tsc --noEmit`.
- `git diff --check`: passed.

The core freezes selected UTF-8 regular files with no-follow descriptors and
serves only `read_selected_file` and literal `search_selected_text`. Tests
cover candidate and snapshot hashes, path traversal, symlinks, binary/UTF-8
errors, file and output bounds, duplicate tool IDs, unknown tools and budget
limits. Audit payloads contain hashes and safe status fields only.

The AI suggestion DTO and artifact now omit frozen source contents, validate
suggested file scope before artifact creation, recover active suggestion Runs
as unknown after restart, and exclude suggestion Runs from project reference
and workflow execution statistics.

## Primary activation

Commit `65ac088` is pushed to `origin/main`. The local backend was restarted
on port `4180` after a private backup. Bootstrap and project references remain
read-only and report the original 1 Project, 1 Task, 6 execution Runs,
1 Model, 18 Agents, 17 Calls, 6 Artifacts and 157 Events. `pi_tools_v1` is
intentionally absent from Bootstrap; the core is not enabled as a product
capability.
