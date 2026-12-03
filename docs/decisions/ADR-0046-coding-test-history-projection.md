# ADR-0046: Coding Test Attempt History

- Date: 2026-12-02, America/Los_Angeles
- Status: Implemented, production-fixture verified and locally available
- Baseline: `3c2a4d2`
- Scope: read-only evidence visibility within the existing coding workflow

## Outcome And Authority

Show the actual baseline and each validation attempt directly in the Run
workspace. Include its recorded profile, test count, failure/error/skipped
counts, elapsed time, exit code and exact evidence action. The latest attempt
may be running, waiting for evidence or unavailable rather than passing.

This work reads the existing RunDetail only. It adds no model request, test
execution, file operation, dependency installation, endpoint or database
migration. File deletion and new runtime/build permissions remain unapproved
proposals. A document, backlog item or consent checkbox does not grant them.
Existing report decisions, Task acceptance, execution gates and immutable
candidates retain their contracts.

## Evidence Projection

Only coding-v1 Runs have this projection. Use the frozen CodingCandidate to
bind the profile, selected immutable test files and maximum implementation
rounds. An actual validator Agent must belong to the exact Run, have role
validator, key test-0..test-N and model identity system:<recorded-profile>.
Do not infer rounds from titles, visual stage positions or fabricated progress.
Add the existing backend Agent step_key to the client type as optional historical
metadata; an absent required identity cannot establish a test result.

Each test_result must bind to that exact Run/Agent/round with one artifact per
round. Parse the existing strict result/receipt and fixed argv test selection;
reject profile, file selection, identity, duplicate-round, status or sequence
contradictions. Preserve original order of selected tests and sort only the
bounded local attempts by round. At most four actual validators/results.
Never treat a malformed result as a successful empty history.

A validator can exist before its result is stored. Show pending/running or
awaiting evidence while the Run is active; terminal missing evidence remains
unavailable. No future row is synthesized from the configured call budget.
Receipt absence leaves test/count diagnostics unknown; zero is shown only
when actually recorded by a valid receipt. Timeout, output limit and unverified
runner/zero/all-skipped states remain distinct from an intact failing result.
Counts are per attempt; repeated execution is not a count of unique tests.
This projection is not independent attestation of untrusted test output.

## UI And Validation

Use one domain component with the project-owned table/button/badge wrappers
and existing semantic tokens. Keep horizontal overflow inside the table on
mobile, both modes and existing styles. Evidence actions only select an
existing exact Artifact in the same Run workspace. Guard a stale callback
after Run changes or a private-content clearing response. No write or model
call is implied by an evidence click.

Verify actual baseline failure -> repair failure -> passing tests, checkpoint
continuation and new baseline, active/missing/corrupt evidence, reordered
response rows, exact identity, profile/argv substitution, unknown counts,
read-only selection and stale callbacks. Use the existing owned coding fixture
with deterministic model text and real confined tests, plus production renders
on desktop/mobile and multiple applied themes. Retain failed rounds separately.

## Delivered Evidence And Limits

Frontend115 files /3306 tests, typecheck and production build pass; no backend
source or schema changed, so there is no claim of a newly run backend suite.
The final browser round09 passes six flows, twelve actual-style/mode/size
samples and twelve screenshots. It uses API-only fixture setup for real confined
tests in two Runs with three deterministic text responses. History reading and
evidence clicks issue zero POSTs. Synthetic read-response cases separately
cover running, missing, corrupt evidence and401 content clearing.

Desktop columns fit without horizontal scrolling. Mobile Tab enters the
Astryx-owned named scroll group and reaches a right-side evidence button,
automatically bringing it into view. Native ArrowRight behavior was unstable
under mobile automation and is not certified by this delivery. Initial
layout/focus problems and automation failures are retained as separate rounds.
Final source/build/verifier identities match before/after; port4198 closes.

Primary4180 PID3785175 and5173 PID1305022 are unchanged. The existing Vite
entry serves the new frontend module; desktop/mobile GET-only checks and
original-column/row comparison remain unchanged. No primary model/test/Run/
decision was started. Original formal Runs are research, so a primary fixture
was not inserted merely to make the history visible.

See [delivery record](../CORE_TEST_HISTORY_PLAN_2026-12-02.md) and
[round09 evidence](../../frontend/evidence/coding-test-history-2026-12-02/round-09/README.md).
This read-only projection does not complete C05/C07 or grant file deletion,
dependency installation, new runtimes or arbitrary commands.
