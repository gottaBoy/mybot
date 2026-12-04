# ADR-0050: Coding And Research Recovery With Read-Only Diagnostics

- Date: 2026-12-04, Asia/Tokyo
- Status: Implemented, verified and locally activated; bounded C06 software scope closed
- Baseline: `cb8753a`
- Scope: remaining bounded C06 software delivery in the recovery roadmap

## Execution And Cleanup

Preserve current seven modes, schema v1, fixed unittest/pytest/node:test profiles,
budgets, permissions and immutable candidates/receipts. No dependency install,
new runtime, arbitrary commands, original-project writes or automatic replay.

Create new coding work/probe directories only beneath an owned700 scratch root
in the existing private data directory. Each container has an unguessable ID and
strict ownership marker; selected code lives in its own source subdirectory.
Normal exit removes it. Startup under the existing worker lock removes only
validated owned containers using descriptor-relative, symlink-resistant removal.
Unknown entries fail closed and remain untouched. Never scan/delete old /tmp
prefixes or other original/project directories. A symlink is never followed.

The trusted Python and Node launcher install Linux parent-death SIGKILL before
selected source can run and verify the expected parent after installing it.
Fixed confinement prevents selected code from disabling that protection.
Node still uses the same pinned runtime and explicitly rebuilt trusted addon;
no additional test permissions are granted. Cancellation/timeout still reap.
Reboot/process exit evidence is not hardware power-loss or external process
liveness certification.

Coding test result/validator status/event commit together. Each round's
Diff/incremental Diff/checkpoint commit together; the final passing report and
Run success commit together after cancellation admission. A report never
substitutes for actual test evidence. Partial earlier evidence remains partial.
Coding restart does not rerun tests or models. Untouched queued authorization
may start once; queued work with recorded execution evidence fails closed.

Generic restart ends unfinished pending/running Agents as interrupted and leaves
their successful output/usage intact. Ordinary research never automatically
resumes. Existing prepared recovery intents, original IDs, replay acknowledgement
and fresh consent remain authoritative. Actual process tests must show reuse of
completed steps into a separately authorized child without rewriting the source.

## Diagnostic Contract

Add an owner-only GET and offline command using a single read-only SQLite snapshot:
`/api/tasks/{task}/recovery-diagnostic?run_id=<id>` or `request_id=<id>`,
and `python -m workbench.database diagnose --database <file> --task-id <id>
--run-id <id>` (or `--request-id`).
Exactly one selector, strict bounded IDs, no extra/duplicate query fields.
A device cookie cannot inherit owner authority.

Return version1/task/run/request identity, recorded mode, actual persisted phase,
processing uncertainty, per-Call usage availability, metadata-only evidence,
original unresolved request IDs and explicit truncation. Prepared, authorized,
active, interrupted, missing evidence and terminal success remain distinct.
No prompts, file bodies, report content, secrets, speculative billing or inferred
process liveness. Missing metrics are unknown. Corrupt identities fail closed.
Diagnostics are observations, never execution/retry/acceptance permission or a lease.
They do not invoke Store initialization, recovery, providers or source snapshots.

The offline command and GET share the same reader. No frontend design or new
browser matrix is claimed; the API/CLI are the usable diagnostic surface.

## Acceptance

Validate all fixed profiles with actual confined tests, parent process death,
private scratch normal/startup cleanup and adversarial path/marker cases.
Exit coding/research processes at preparation/queue/claim/Call/test/Diff/
checkpoint/final commit and recovery commit boundaries. Preserve exact source
files, original candidates, partial artifacts, usage and unknown acknowledgements.
Keep previous100 worker/suggestion/Pi process cases passing. Test diagnostic
read-only/metadata/bounds/identity/auth/error behavior across all seven modes.

Freeze source, run final backend full regression and perform a fresh idle backup,
copy rehearsal, original-row comparison and graceful local activation. Original
primary Tasks/unknown gates remain; no paid model or demo Run.

Closing the bounded C06 software scope requires all roadmap acceptance evidence.
Real Providers/SDK loss, remote hosts/leases, physical devices, hardware power
loss and billing remain explicit unverified work in their own packages.

## Delivered Evidence

The final backend suite passes2458 tests in740.70s with one existing Starlette
warning. It includes67 new coding/research/scratch cases,27 new diagnostic cases,
and the unchanged100 worker/suggestion/Pi process cases. Three fixed profiles
run real confined tests; three parent-death cases show no running test after
host exit and restart removes only the owned private copy. Research retry uses
persisted preparation, fresh consent and replay acknowledgement and preserves
original evidence. Two earlier full runs were interrupted deliberately for
diagnostic error/history corrections and are not counted as full passes.

Eighteen implementation/test/build file digests match before/after the final
run, including the explicitly rebuilt pinned Node sandbox. No dependency was
installed. Diagnostic HTTP/CLI tests cover seven modes, metadata isolation,
authorization, strict selectors, bounded output, cross-object identities,
future schema refusal and503 versus409 read failures.

Primary4180 changes from idle PID3907969 to1159735 after a fresh consistent
backup, Store-copy rehearsal, original-column/row checks and graceful shutdown/
worker-lock release with identical command/cwd/environment. Two GET-only
checks preserve every original row, schema v1/ledger, six Run projections and
the historical Task blockers. The new diagnostic reads all six original Runs/
17 Calls without executing. Frontend5173 remains HTTP200; no frontend/browser
pass is claimed.

The [delivery record](../CORE_C06_SOFTWARE_DELIVERY_2026-12-04.md) maps all five
roadmap acceptance conditions to evidence and closes the defined single-host
C06 software package. Current remaining directory count is18, not19.
Real Provider/SDK loss, billing, remote/multiple executors and physical-device
certification remain explicitly unverified under C02/E03/V01/V02.
