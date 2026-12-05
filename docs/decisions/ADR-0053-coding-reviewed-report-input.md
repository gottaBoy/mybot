# ADR-0053: Explicit Reviewed Research Reports In Coding Input

- Date: 2026-12-05, Asia/Tokyo
- Status: Implemented, verified and locally activated on2026-12-06, Asia/Tokyo
- Baseline: `50cb9f9`
- Scope: P2 of the goal-to-delivery design

Advertise `coding_report_references` and add optional `report_refs` to the existing
CodingConfig. Absent remains absent for legacy candidates, hashes and receipts.
Present null/empty/duplicate/extra fields fail closed. Accept one or two explicit
same-Task research reports, at most32KiB each/64KiB total. A reference binds
`id`, artifact-record `sha256`, `review_id` and `source_hash`.

Owner GET `/api/tasks/{task}/coding/reports?page=N` returns20 metadata records per
page, explicit totals and reasons for unavailable selection. It lists terminal
execution reports, including unaccepted or failed sources as disabled items.
Plan-suggestion artifacts and other artifact kinds are not reports. Coding
reports, copied reports and unsupported/corrupt provenance are not selectable.
GET does not read source files, probe tests, run recovery or call a provider.

Selection requires a successful known research Run, intact frozen model/job/
Agent/Call/result provenance and its current user `artifact.reviewed` acceptance
event. Support existing ordinary research, Pi tools, bounded workers and single/
group question workers through their existing validators. A chosen report does
not require acceptance of its unselected sibling and is not joint consensus.
Historical accepted direct reports remain explicitly selectable; no latest
replacement or implicit cross-Task prerequisite bodies are introduced.

Preview and prepare freeze the precise artifact record/body, separate body
SHA256, acceptance event identity/sequence/time and source request/mode/hash.
Prepare checks the exact preview; execution rechecks current Task gates and
selected report/body/review/source identities transactionally. The coding
Harness checks selected sources again before its first test/model step.
Applied original-ID receipts remain readable/idempotent despite later review
changes. Frozen Run history validates its own snapshots, not current acceptance.

Every coding call receives only the selected frozen reports, alongside existing
explicit code/goal/acceptance/test output. Unselected reports, Task messages,
prior conversations and prerequisite reports are absent. Reports are untrusted
context, never tool/command/path permission. Test profiles, original/checkpoint
source, writable files, new paths, model and round budgets retain their contracts.

The existing implementation dialog offers explicit report selection, displays
full selected bodies before fresh consent, and preserves dirty/navigation/
pending/unknown/original-ID guards. Capability withdrawal blocks new execution
but does not prevent checking/discarding an original preparation. The same Run
tree displays the frozen adopted reports and exact source links.
The dedicated report-handoff entry requires at least one selected report;
ordinary direct coding retains its optional, absent report input.

No schema migration, automatic execution, original-project write, dependency
installation, new runtime, arbitrary command or model call permission is added.
Validate actual research/review/coding model input and confined test/Diff output,
source drift and legacy hashes, recovery, malformed/unauthorized responses,
keyboard/focus, three styles/two modes and desktop/mobile production renders.
Deterministic provider evidence is separate from paid-model quality or user
delivery acceptance. P3 delivery integration and P4 orchestration remain separate.

## Delivered Evidence

Final backend2512 tests pass in780.33s, with one existing Starlette warning and
seven source/test hashes unchanged. Includes29 new report/source cases; an
independent4-case access check proves catalog GET never reads files, probes tests
or creates execution records. An earlier interactive full run received SIGTERM
midway and is not counted as complete. No source/test changes occurred during
the final journaled full run.

Final frontend122 files/3476 tests, typecheck and build pass. Production round07
passes7 flows/12 theme-size samples/13 PNGs, including required selection,
exact actual model inputs, lost prepare/original ID/fresh consent, review
revocation, confined fail/fix/pass and precise source/Diff navigation.
Four provider responses are deterministic fixtures. Source/build/verifier
hashes match; owned4199 exits. Round06 predates the required-selection addition
and does not replace the final source-bound evidence.

Historical local4180/5173 processes were already stopped. Fresh consistent
backup, Store-copy rehearsal and original-column/row comparison precede an
explicit local start. Backend1398528 and frontend process group1402357 serve
4180/5173. Repeated GET-only checks preserve all original records, six Run
projections, schema v1/ledger and the Task's unreviewed/historical uncertainty
observations. Task acceptance blockers and execution admission remain distinct;
a read-only diagnostic/navigation entry is not a new execution or lock release.

See [delivery](../CORE_CODING_REPORT_HANDOFF_2026-12-05.md) and
[browser evidence](../../frontend/evidence/coding-reports-2026-12-05/README.md).
Dates in evidence paths retain the batch's2026-12-05 start; final verification
and local activation occurred on2026-12-06 in Asia/Tokyo.
