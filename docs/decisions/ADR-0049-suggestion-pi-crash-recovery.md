# ADR-0049: Plan Suggestion And Native Pi Crash Recovery

- Date: 2026-12-04, Asia/Tokyo
- Status: Implemented, process-verified and locally activated
- Baseline: `d333304`
- Scope: C06 plan-suggestion-v1 and pi-tools-v1

## Delivery Sequence

Complete recovery evidence for existing modes before adding new execution
authority. This slice covers plan suggestions and native Pi research. Isolated
coding/test-process cleanup and ordinary research continuation follow as separate
bounded work. A later read-only recovery diagnostic should explain persisted
phase, missing evidence and blocking original request IDs.

This does not close C06, introduce a new Harness, change schema v1, install
dependencies, call a paid Provider or grant filesystem/process permissions.
Original candidates, receipts, Task gates and completed historical evidence remain.

## Publication And Completion

Plan suggestions currently create an Artifact, bind it to a job and finish their
Run in separate transactions. Native Pi saves the report before Agent output
and Run success. A process exit can therefore expose a partial final result.

For new plan suggestions, atomically publish the validated Artifact, exact job
binding and successful Run. Preserve the already metered text-model Agent output
as a separate fact; that alone is not suggestion publication. For native Pi,
commit the final report, final Agent state/output and successful Run together.
Reuse transaction-aware Store operations and preserve existing event identities
and payloads. Engine must not complete these Runs a second time. Cancel admitted
first prevents final publication. Intermediate Pi text and tool results never
become reports. Suggestion success never publishes a Task plan or creates Tasks.

Do not synthesize missing reports from a completed Call or promote historical
partial results to success. Old partial Artifacts remain evidence, not proof of
complete execution or Task acceptance.

## Restart And Unknown

Prepared work stays prepared. Existing authorized queued work may start only
when untouched: no prior Call, claimed Agent or result evidence. A started Run
or one with Calls must not be replayed automatically or dispatch remaining Pi
steps after restart.

Terminate restarted live Calls and unfinished Agents in the same recovery
transaction, preserving recorded usage and original identities. Before-Call
interruptions are known terminal failures. Keep the existing conservative
processing-unknown rule for interrupted host progress after a Call; metered usage
is not evidence that all later work completed. Repeat recovery must not update
timestamps or append events again.

Plan-suggestion ambiguous Call failures use the existing bounded-worker
classification and set the existing outcome_unknown flag immediately. Explicit
known rejections and intact invalid model JSON are distinct from ambiguous
transport failures. Never clear an existing unknown flag. Exact repeated
suggestion execute may retain its existing idempotent control receipt; it does
not create a new Run or mean execution/cost success. No new public DTO is added.

Historical successful/failed Runs are not reclassified merely because an
Adapter's newer error classifier differs. Existing corrupt queued started work
is rejected rather than replayed.

## Verification

Use new owned temporary subprocess fixtures, preserving ADR-0048's worker
fixture and tests. Real ASGI HTTP, SQLite, Engine, text/native Model Ports and
fixed read/search tools run with deterministic injected Providers and a durable
fsync journal. No primary data or Provider credentials.

Exit at prepare, authorization, parent/Agent claim, Call start, Adapter entry,
metered response, Agent output, Artifact publication/binding and Run completion.
For Pi, include tool started, tool execution/completion and the second model
step; prove no tool or remaining step replay. Include final publication and
recovery transaction exits before/after commit, cancellation, unknown
cross-entry locks, immediate known/ambiguous model errors and repeated restart.
Distinguish durable Call starts from actual fixture Adapter entries.

Freeze source before the full backend suite. Retain failed fixture/product
rounds separately. This is not real Pi SDK process-loss, external network
delivery, hardware power-loss, multiple executors or billing certification.

## Local Availability

Activate only after tests, fresh private consistent backup/copy rehearsal,
original-column/row comparison and graceful old-process shutdown/lock release.
Reuse command/cwd/environment. Verify original schema/ledger, Run projections,
Task unknown gates and domain rows with GET-only primary reads. No frontend
change or new browser/build pass is claimed.

## Delivered Evidence

Both baseline subprocess counterexamples fail: a final Artifact is already
committed while restart marks its Run interrupted. After repair,93 relevant
tests pass in20.11s,45 new process tests pass in51.95s, and the final backend
suite passes2364 tests in642.43s with the existing Starlette warning only.
Six implementation/test digests match before/after the final suite. ADR-0048's
worker fixture and55 tests remain unchanged and are covered by that full run.

The process matrix verifies both modes' final commit/rollback, exact original
candidates/usage, no Task plan publication, native tools and second Call,
recovery transaction interruptions, known/ambiguous errors, cancellation,
forged queued work and direct claim rejection. Repeat restart changes neither
domain rows nor events nor the fsync Adapter journal. This remains a local
injected Provider fixture, not actual Pi SDK subprocess-loss certification.

Primary4180 changes from idle PID3705196 to3907969 after fresh private backup,
copy rehearsal and original-row checks. Two GET-only checks preserve every
original domain row, schema v1/ledger, six Run projections and the original
Task acceptance blockers. No primary model/test/candidate/Run/decision/migration
is created. Frontend5173 remains available; no frontend/browser build is claimed.

The [roadmap and delivery record](../CORE_RECOVERY_ROADMAP_2026-12-04.md) defines
C06 software acceptance and the remaining coding/research/diagnostic sequence.
